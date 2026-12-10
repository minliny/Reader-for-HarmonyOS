import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setInterval } from 'node:timers/promises';
import { ReaderCoreRequestError } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';

test('createRealCoreCliRuntime reuses one --session-ndjson process across RPCs and errors', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-cli-session-test-'));
  const runtime = await createRealCoreCliRuntime({
    dataDirectory,
    ErrorClass: ReaderCoreRequestError as never,
  });
  try {
    assert.equal(runtime.transportMode, 'session-ndjson');
    const initialPid = runtime.sessionPid;
    assert.equal(typeof initialPid, 'number');
    assert.ok((initialPid ?? 0) > 0);

    const ping1 = await runtime.request('runtime.ping', {});
    assert.equal(ping1.type, 'result');
    assert.equal(runtime.sessionPid, initialPid);

    const opId = '12345678-1234-4234-8123-123456789abc/1';
    const applied = await runtime.request('rules.mutation.apply', {
      operationId: opId,
      sequence: 1,
      mutation: {
        method: 'dict-rule.put',
        params: {
          name: 'Session Reuse Rule',
          urlRule: 'https://example.test/dict',
        },
      },
    });
    assert.equal(applied.data['outcome'], 'applied');
    assert.equal(runtime.sessionPid, initialPid);

    const queried = await runtime.request('rules.mutation.query', { operationId: opId });
    assert.equal(
      (queried.data['head'] as Record<string, unknown>)['operationId'],
      opId,
    );
    assert.equal(runtime.sessionPid, initialPid);

    await assert.rejects(
      runtime.request('nonexistent.session.method', {}),
      (err: unknown) => err instanceof ReaderCoreRequestError,
    );
    assert.equal(runtime.sessionPid, initialPid);

    const ping2 = await runtime.request('runtime.ping', {});
    assert.equal(ping2.type, 'result');
    assert.equal(runtime.sessionPid, initialPid);
  } finally {
    await runtime.close();
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test('readLibraryBackupIdentity distinguishes absent, legacy, and corrupt storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-cli-backup-identity-'));
  const dataDirectory = join(root, 'library');
  try {
    const runtime = await createRealCoreCliRuntime({ dataDirectory });
    await runtime.close();
    await rm(dataDirectory, { recursive: true });

    assert.equal(await runtime.readLibraryBackupIdentity(), undefined);
    await assert.rejects(stat(dataDirectory), { code: 'ENOENT' });
    await mkdir(dataDirectory);
    assert.equal(await runtime.readLibraryBackupIdentity(), undefined);
    assert.deepEqual(await readdir(dataDirectory), []);

    const path = join(dataDirectory, 'reader-core.sqlite3');
    // SQLite opens an existing zero-byte file as an empty schema-version-zero database.
    await writeFile(path, '');
    await assert.rejects(runtime.readLibraryBackupIdentity(), (error: unknown) => {
      assert.ok(error instanceof ReaderCoreRequestError);
      assert.equal(error.event.error.code, 'INVALID_PARAMS');
      assert.equal(error.reason, 'libraryBackupIdentityRequiresMigration');
      assert.equal(error.message, 'library backup identity requires current storage');
      return true;
    });
    assert.equal((await readFile(path)).length, 0);

    const corrupt = 'not a SQLite database';
    await writeFile(path, corrupt);
    await assert.rejects(runtime.readLibraryBackupIdentity(), (error: unknown) => {
      assert.ok(error instanceof ReaderCoreRequestError);
      assert.equal(error.event.error.code, 'INTERNAL');
      assert.match(error.message, /storage admission failed:.*file is not a database/);
      return true;
    });
    assert.equal(await readFile(path, 'utf8'), corrupt);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('createRealCoreCliRuntime rejects a legacy CLI without spawning a single-shot process', async (t) => {
  const rejection = 'unknown CLI option: --session-ndjson';
  const diagnostic = {
    stdout: JSON.stringify({
      type: 'error',
      protocolVersion: 1,
      requestId: 0,
      error: { code: 'INVALID_MESSAGE', message: rejection },
    }),
    stderr: rejection,
  };

  for (const stream of ['stdout', 'stderr'] as const) {
    await t.test(stream, { timeout: 5000 }, async (fixture) => {
      const dir = await mkdtemp(join(tmpdir(), 'reader-cli-incompatible-'));
      const legacyCli = join(dir, 'legacy-reader-cli');
      const scriptPath = join(dir, 'legacy-reader-cli.mjs');
      const launches = join(dir, 'launches.ndjson');
      try {
        await writeFile(scriptPath, [
          'import { appendFileSync } from "node:fs";',
          'const args = process.argv.slice(2);',
          `appendFileSync(${JSON.stringify(launches)}, JSON.stringify({ pid: process.pid, args }) + "\\n");`,
          'if (args[0] !== "--session-ndjson") process.exit(91);',
          `process.${stream}.write(${JSON.stringify(diagnostic[stream] + '\n')});`,
          'process.exitCode = 2;',
        ].join('\n'));
        const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
        await writeFile(legacyCli, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(scriptPath)} "$@"\n`);
        await chmod(legacyCli, 0o755);

        await assert.rejects(async () => {
          const runtime = await createRealCoreCliRuntime({
            dataDirectory: dir,
            cliPath: legacyCli,
            // Exercise the case where the old process exits before the first stdin write.
            beforeDispatch: stream === 'stderr' ? () => waitForLegacyExit(launches, fixture.signal) : undefined,
          });
          await runtime.close();
        }, (error: Error) => {
          assert.match(error.message, /reader-cli version is incompatible/);
          assert.match(error.message, /code=2\b/);
          assert.ok(error.message.includes(rejection), error.message);
          return true;
        });
        const calls = (await readFile(launches, 'utf8')).trim().split('\n').map((line) => JSON.parse(line).args);
        assert.deepEqual(calls, [['--session-ndjson', '--config-json', JSON.stringify({ dataDirectory: dir })]]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
});

async function waitForLegacyExit(launches: string, signal: AbortSignal): Promise<void> {
  for await (const _ of setInterval(10, undefined, { signal })) {
    const log = await readFile(launches, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (!log.endsWith('\n')) continue;
    const { pid } = JSON.parse(log.trim());
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return;
      throw error;
    }
  }
}

test('a supported reader-cli preserves a Core initialization error even when the path names the session flag', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-cli-bad-directory-'));
  try {
    const blocker = join(dir, 'invalid--session-ndjson');
    await writeFile(blocker, '');
    await assert.rejects(
      createRealCoreCliRuntime({ dataDirectory: join(blocker, 'data') }),
      (error: unknown) => {
        assert.ok(error instanceof ReaderCoreRequestError);
        assert.equal(error.event.error.code, 'INTERNAL');
        assert.match(error.message, /failed to create Core data directory/);
        return true;
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('createRealCoreCliRuntime closes spawned session if initialization fails before returning', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-cli-init-fail-'));
  try {
    await assert.rejects(
      createRealCoreCliRuntime({
        dataDirectory: dir,
        beforeDispatch: () => {
          throw new Error('injected startup failure');
        },
      }),
      /injected startup failure/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
