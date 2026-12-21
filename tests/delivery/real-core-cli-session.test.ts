import assert from 'node:assert/strict';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { channel as diagnosticsChannel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setInterval } from 'node:timers/promises';
import { ReaderCoreRequestError } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { resolveReaderCoreRoot } from '../../scripts/lib/workspace-repositories.mjs';
import { createRealCoreCliRuntime, type RealCoreCliRuntimeOptions } from '../helpers/real-core-cli-runtime.ts';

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
    const retired = await runtime.request('runtime.cancel', { requestId: ping1.requestId });
    assert.equal(retired.data['cancelled'], false);
    const status = (await runtime.request('runtime.status', {})).data;
    assert.deepEqual(status['activeRequestIds'], []);
    assert.equal(status['activeRequestCount'], 0);
    assert.equal(status['shuttingDown'], false);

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

test('real Core promotes Library47, Library48 and Library49 in place and retains user data', async (t) => {
  const core = pathToFileURL(`${resolveReaderCoreRoot()}/`);
  const exact47 = await readFile(new URL('crates/reader-storage/tests/fixtures/library47-schema.sql', core), 'utf8');
  const migrationSql = await Promise.all([48, 49].map(version => readFile(new URL(
    `crates/reader-storage-sqlite/src/sqlite_backend/library${version}_upgrade.sql`, core), 'utf8')));
  const libraryId = '1'.repeat(32);

  for (const version of [47, 48, 49]) {
    await t.test(`Library${version} to Library51`, async (t) => {
      const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-library51-'));
      t.after(() => rm(dataDirectory, { recursive: true, force: true }));
      const databasePath = join(dataDirectory, 'reader-core.sqlite3');
      // The new Core always creates Library51. Build each predecessor from
      // Core's exact synthetic schema and DDL, then read facts only through RPC.
      const fixture = new DatabaseSync(databasePath);
      try {
        fixture.exec(exact47);
        fixture.prepare('INSERT INTO library_identity_meta (id, library_id) VALUES (1, ?)').run(libraryId);
        fixture.prepare('INSERT INTO library_identity_authority (id, restore_nonce) VALUES (1, ?)').run('2'.repeat(32));
        fixture.exec("INSERT INTO bookmarks (time, book_name, content) VALUES (42, 'Saved book', 'Saved annotation')");
        for (const sql of migrationSql.slice(0, version - 47)) fixture.exec(sql);
        fixture.exec(`PRAGMA user_version=${version}`);
      } finally {
        fixture.close();
      }
      const before = await stat(databasePath);
      const cli = await createRealCoreCliRuntime({ dataDirectory });
      try {
        const { data: info } = await cli.request('core.info');
        assert.equal(info['sqliteUserVersion'], 51);
        assert.equal((info['storageFormat'] as { format: string }).format, 'library51');
        const after = await stat(databasePath);
        assert.deepEqual([after.dev, after.ino], [before.dev, before.ino]);
        assert.equal((await cli.readLibraryBackupIdentity())?.libraryId, libraryId);
        const { data } = await cli.request('bookmark.list');
        const bookmarks = data['bookmarks'] as { time: number; bookName: string; content: string }[];
        assert.deepEqual(bookmarks.map(({ time, bookName, content }) => ({ time, bookName, content })), [
          { time: 42, bookName: 'Saved book', content: 'Saved annotation' },
        ]);
      } finally {
        await cli.close();
      }
    });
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
      assert.equal(error.message, 'storage operation failed');
      assert.equal(error.event.error.details?.['category'], 'STORAGE_FAILURE');
      assert.equal(error.event.error.details?.['storageReason'], 'STORAGE_OPERATION_FAILED');
      const diagnostic = JSON.stringify(error.event.error);
      assert.doesNotMatch(diagnostic, /file is not a database/i);
      assert.ok(!diagnostic.includes(dataDirectory));
      return true;
    });
    assert.equal(await readFile(path, 'utf8'), corrupt);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

async function writeFakeReaderCli(directory: string, name: string, source: string[]): Promise<string> {
  const cliPath = join(directory, name);
  const scriptPath = join(directory, name + '.mjs');
  await writeFile(scriptPath, source.join('\n'));
  await writeFile(cliPath, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(scriptPath)} "$@"\n`);
  await chmod(cliPath, 0o755);
  return cliPath;
}

test('shared reader-cli stays bound to verified checkout bytes across runtime and backup calls', { skip: process.platform === 'win32' }, async t => {
  const target = await mkdtemp(join(tmpdir(), 'reader-cli-shared-target-'));
  const keys = ['CARGO_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR', 'READER_CORE_CLI', 'READER_CLI_BIN', 'READER_CLI_SKIP_FRESHNESS', 'TMPDIR'];
  const previous = keys.map(key => [key, process.env[key]] as const);
  t.after(async () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(target, { recursive: true, force: true });
  });
  for (const key of keys) delete process.env[key];
  process.env.CARGO_TARGET_DIR = target;

  const debug = join(target, 'debug');
  const work = join(target, 'build');
  const deps = join(work, 'debug', 'deps');
  const snapshots = join(target, 'snapshots');
  const sharedCli = join(debug, 'reader-cli');
  const checkoutCli = join(deps, 'reader_cli-aabbcc');
  process.env.CARGO_BUILD_BUILD_DIR = work;
  process.env.TMPDIR = snapshots;
  await mkdir(debug);
  await mkdir(deps, { recursive: true });
  await mkdir(snapshots);
  const coreCommit = readCoreHeadCommit();
  const otherCommit = (coreCommit.startsWith('0') ? '1' : '0').repeat(coreCommit.length);
  const writeCli = (gitCommit: string, libraryId: string) => {
    const source = [
      'import { createInterface } from "node:readline";',
      'if (process.argv[1] === "--library-backup-identity") {',
      `  console.log(${JSON.stringify(JSON.stringify({ schemaVersion: 1, libraryId, writerInstanceId: 'writer' }))});`,
      '  process.exit(0);',
      '}',
      `const info = ${JSON.stringify({ type: 'result', protocolVersion: 1, data: { buildIdentity: { gitCommit } } })};`,
      'for await (const line of createInterface({ input: process.stdin })) {',
      '  const { requestId } = JSON.parse(line);',
      '  process.stdout.write(JSON.stringify({ ...info, requestId }) + "\\n");',
      '}',
    ].join('\n');
    return writeFile(sharedCli, `#!/bin/sh\nexec ${shellQuote(process.execPath)} --input-type=module -e ${shellQuote(source)} -- "$@"\n`, { mode: 0o755 });
  };
  const options = { dataDirectory: join(target, 'data') };
  const expectedIdentity = { libraryId: 'current1', writerInstanceId: 'writer' };
  await writeCli(coreCommit, expectedIdentity.libraryId);
  await copyFile(sharedCli, checkoutCli);
  const runtime = await createRealCoreCliRuntime(options);
  try {
    assert.equal((await readdir(snapshots)).length, 1);
    await writeCli(coreCommit, 'foreign1');
    assert.equal((await stat(sharedCli)).size, (await stat(checkoutCli)).size);
    assert.deepEqual(await runtime.readLibraryBackupIdentity(), expectedIdentity);
    await assert.rejects(createRealCoreCliRuntime(options), /does not match a current Reader-Core build artifact/);
  } finally { await runtime.close(); }
  assert.deepEqual(await readdir(snapshots), []);
  assert.deepEqual(await runtime.readLibraryBackupIdentity(), expectedIdentity);
  assert.deepEqual(await readdir(snapshots), []);

  await writeCli(otherCommit, 'foreign1');
  await copyFile(sharedCli, checkoutCli);
  await assert.rejects(createRealCoreCliRuntime(options), new RegExp(`reports Core commit ${otherCommit}, expected ${coreCommit}`));
  await assert.rejects(runtime.readLibraryBackupIdentity(), /verified reader-cli build artifact changed/);
  assert.deepEqual(await readdir(snapshots), []);
  process.env.READER_CLI_SKIP_FRESHNESS = '1';
  await (await createRealCoreCliRuntime(options)).close();
});

async function assertStartupFailure(
  options: RealCoreCliRuntimeOptions,
  verify: (error: unknown) => boolean,
): Promise<void> {
  const spawnedProcess = diagnosticsChannel('child_process');
  let closed: Promise<[number | null, NodeJS.Signals | null]> | undefined;
  const observeChild = (payload: unknown) => {
    const child = (payload as { process: ChildProcess }).process;
    // Node publishes before assigning spawnfile. The microtask still precedes
    // the child's asynchronous close event.
    queueMicrotask(() => {
      if (child.spawnfile !== options.cliPath) return;
      closed = new Promise((resolve) => child.once('close', (code, signal) => resolve([code, signal])));
    });
  };
  spawnedProcess.subscribe(observeChild);
  try {
    await assert.rejects(createRealCoreCliRuntime(options), verify);
    assert.ok(closed, 'observed the exact fixture process');
    assert.deepEqual(await closed, [2, null]);
  } finally {
    spawnedProcess.unsubscribe(observeChild);
  }
}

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
      const launches = join(dir, 'launches.ndjson');
      try {
        const legacyCli = await writeFakeReaderCli(dir, 'legacy-reader-cli', [
          'import { appendFileSync } from "node:fs";',
          'const args = process.argv.slice(2);',
          `appendFileSync(${JSON.stringify(launches)}, JSON.stringify({ pid: process.pid, args }) + "\\n");`,
          'if (args[0] !== "--session-ndjson") process.exit(91);',
          `process.${stream}.write(${JSON.stringify(diagnostic[stream] + '\n')});`,
          'process.exitCode = 2;',
        ]);

        await assertStartupFailure({
          dataDirectory: dir,
          cliPath: legacyCli,
          // Exercise the case where the old process exits before the first stdin write.
          beforeDispatch: stream === 'stderr' ? () => waitForCliExit(launches, fixture.signal) : undefined,
        }, (error: unknown) => {
          assert.ok(error instanceof Error);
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

async function waitForCliExit(launches: string, signal: AbortSignal): Promise<void> {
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

function structuredStartupFailure(requestId: number, message = 'fixture could not initialize Core storage') {
  const event = {
    type: 'error',
    protocolVersion: 1,
    requestId,
    error: {
      code: 'INTERNAL',
      message,
      retryable: false,
      details: { reason: 'fixtureInitFailed' },
    },
  };
  return {
    name: `structured stdout error for request ${requestId}`,
    event,
    diagnostics: `writeSync(1, ${JSON.stringify(JSON.stringify(event) + '\n')});`,
    verify(error: unknown) {
      assert.ok(error instanceof ReaderCoreRequestError, String(error));
      assert.deepEqual(error.event, event);
      assert.equal(error.reason, 'fixtureInitFailed');
      return true;
    },
  };
}

const versionDiagnostic = 'unknown CLI option: --session-ndjson';
const startupFailures = [
  structuredStartupFailure(0),
  {
    name: 'version diagnostic on stderr',
    diagnostics: `writeSync(2, ${JSON.stringify(versionDiagnostic + '\n')});`,
    verify(error: unknown) {
      assert.ok(error instanceof Error);
      assert.match(error.message, /reader-cli version is incompatible/);
      assert.match(error.message, /code=2\b/);
      assert.ok(error.message.includes(versionDiagnostic), error.message);
      assert.doesNotMatch(error.message, /write EPIPE|ERR_STREAM_DESTROYED/);
      return true;
    },
  },
];

test('a CLI that writes a startup diagnostic and immediately exits preserves its diagnostic', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-cli-exit-before-request-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const failure of startupFailures) {
    await t.test(failure.name, { timeout: 15_000 }, async () => {
      const cliPath = await writeFakeReaderCli(dir, 'instant-cli', [
        'import { writeSync } from "node:fs";',
        failure.diagnostics,
        'process.exit(2);',
      ]);
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await assertStartupFailure({ dataDirectory: dir, cliPath }, failure.verify);
      }
    });
  }
});

test('a structured error for core.info survives the CLI exiting before dispatch', { timeout: 5000 }, async (t) => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-cli-exit-before-dispatch-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const launches = join(dataDirectory, 'launches.ndjson');
  const failure = structuredStartupFailure(1);
  const cliPath = await writeFakeReaderCli(dataDirectory, 'exit-before-dispatch-cli', [
    'import { writeFileSync, writeSync } from "node:fs";',
    `writeFileSync(${JSON.stringify(launches)}, JSON.stringify({ pid: process.pid }) + "\\n");`,
    failure.diagnostics,
    'process.exit(2);',
  ]);
  await assertStartupFailure({
    dataDirectory,
    cliPath,
    beforeDispatch: () => waitForCliExit(launches, t.signal),
  }, failure.verify);
});

async function closedStdinCli(t: TestContext, diagnostics?: string) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-cli-closed-stdin-'));
  const pidPath = join(dataDirectory, 'cli.pid');
  const control = createServer();
  let channel: Socket | undefined;
  t.after(async () => {
    channel?.destroy();
    await new Promise<void>((resolve) => control.close(() => resolve()));
    await rm(dataDirectory, { recursive: true, force: true });
  });
  control.listen(0, '127.0.0.1');
  await once(control, 'listening', { signal: t.signal });
  const address = control.address();
  assert.ok(address && typeof address === 'object');

  const cliPath = await writeFakeReaderCli(dataDirectory, 'closed-stdin', [
    'import { closeSync, writeFileSync, writeSync } from "node:fs";',
    'import { connect } from "node:net";',
    'closeSync(0);',
    `writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));`,
    diagnostics === undefined ? 'process.on("SIGTERM", () => {});' : '',
    `const control = connect(${address.port}, "127.0.0.1");`,
    ...(diagnostics === undefined ? [] : [
      'control.once("data", () => {',
      diagnostics,
      '  control.destroy();',
      '  process.exit(2);',
      '});',
    ]),
  ]);
  const ready = once(control, 'connection', { signal: t.signal });
  return {
    pidPath,
    options: {
      dataDirectory,
      cliPath,
      beforeDispatch: async () => {
        [channel] = await ready as [Socket];
        // The connection confirms fd 0 was closed. On the next turn the
        // fixture can emit after the helper has attempted its stdin write.
        if (diagnostics !== undefined) setImmediate(() => channel?.write('emit'));
      },
    },
  };
}

test('a CLI that closes stdin keeps its startup diagnostics ahead of the pipe error', async (t) => {
  const requestFailure = structuredStartupFailure(1, versionDiagnostic);
  const invalidEvent = JSON.stringify({ ...requestFailure.event, protocolVersion: 2 });
  const nonzeroExit = {
    name: 'nonzero exit without a protocol event',
    diagnostics: 'writeSync(2, "fixture startup failed without a valid event\\n");',
    verify(error: unknown) {
      assert.ok(error instanceof Error);
      assert.ok(!(error instanceof ReaderCoreRequestError));
      assert.match(error.message, /code=2\b/);
      assert.match(error.message, /^reader-cli session exited unexpectedly/);
      assert.match(error.message, /fixture startup failed without a valid event/);
      assert.doesNotMatch(error.message, /write EPIPE|ERR_STREAM_DESTROYED/);
      return true;
    },
  };
  const failures = [
    ...startupFailures,
    requestFailure,
    nonzeroExit,
    {
      ...nonzeroExit,
      name: 'nonzero exit after an invalid event for core.info',
      diagnostics: `writeSync(1, ${JSON.stringify(invalidEvent + '\n')});\n${nonzeroExit.diagnostics}`,
    },
  ];
  for (const failure of failures) {
    await t.test(failure.name, { timeout: 5000 }, async (fixture) => {
      const { options } = await closedStdinCli(fixture, failure.diagnostics);
      await assertStartupFailure(options, failure.verify);
    });
  }
});

test('a CLI that closes stdin and ignores SIGTERM does not block startup failure', { timeout: 5000 }, async (t) => {
  const { options, pidPath } = await closedStdinCli(t);
  await assert.rejects(createRealCoreCliRuntime(options), (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /reader-cli stdin (?:write failed|error)/);
    assert.match(error.message, /EPIPE|ERR_STREAM_DESTROYED/);
    return true;
  });
  const pid = Number(await readFile(pidPath, 'utf8'));
  assert.ok(Number.isInteger(pid) && pid > 0);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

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

function readCoreHeadCommit(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: resolveReaderCoreRoot(),
    encoding: 'utf8',
  }).trim();
}

function buildTaggedFakeCliSource(options: {
  tag: string;
  coreInfoData?: unknown;
  coreInfoProtocolVersion?: number;
  rpcProtocolVersion?: number;
  legacyRejection?: string;
}): string[] {
  if (options.legacyRejection !== undefined) {
    return [
      `process.stderr.write(${JSON.stringify(options.legacyRejection + '\n')});`,
      'process.exit(2);',
    ];
  }
  const coreInfoProtocolVersion = options.coreInfoProtocolVersion ?? 1;
  const rpcProtocolVersion = options.rpcProtocolVersion ?? 1;
  return [
    'import { createInterface } from "node:readline";',
    'if (process.argv[1] === "--library-backup-identity") {',
    `  console.log(${JSON.stringify(JSON.stringify({ schemaVersion: 1, libraryId: options.tag, writerInstanceId: 'writer' }))});`,
    '  process.exit(0);',
    '}',
    'for await (const line of createInterface({ input: process.stdin })) {',
    '  const req = JSON.parse(line);',
    '  if (req.method === "core.info") {',
    `    process.stdout.write(JSON.stringify({ type: "result", protocolVersion: ${coreInfoProtocolVersion}, requestId: req.requestId, data: ${JSON.stringify(options.coreInfoData ?? {})} }) + "\\n");`,
    '  } else {',
    `    process.stdout.write(JSON.stringify({ type: "result", protocolVersion: ${rpcProtocolVersion}, requestId: req.requestId, data: { tag: ${JSON.stringify(options.tag)} } }) + "\\n");`,
    '  }',
    '}',
  ];
}

async function writeExecutableCliScript(cliPath: string, sourceLines: string[]): Promise<void> {
  const source = sourceLines.join('\n');
  await writeFile(
    cliPath,
    `#!/bin/sh\nexec ${shellQuote(process.execPath)} --input-type=module -e ${shellQuote(source)} -- "$@"\n`,
    { mode: 0o755 },
  );
  await chmod(cliPath, 0o755);
}

test('CLI resolution precedence, external CLI policy, stale managed mtime, missing buildIdentity, and same-path wrong-version rejections', { skip: process.platform === 'win32' }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'reader-cli-e62-'));
  const keys = ['CARGO_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR', 'READER_CORE_CLI', 'READER_CLI_BIN', 'READER_CLI_SKIP_FRESHNESS', 'TMPDIR'];
  const previous = keys.map(key => [key, process.env[key]] as const);
  t.after(async () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  for (const key of keys) delete process.env[key];

  const target = join(root, 'target');
  const work = join(root, 'build');
  const deps = join(work, 'debug', 'deps');
  const snapshots = join(root, 'snapshots');
  const externalDir = join(root, 'external');
  const dataDirectory = join(root, 'data');
  await mkdir(join(target, 'debug'), { recursive: true });
  await mkdir(deps, { recursive: true });
  await mkdir(snapshots, { recursive: true });
  await mkdir(externalDir, { recursive: true });
  await mkdir(dataDirectory, { recursive: true });

  process.env.CARGO_TARGET_DIR = target;
  process.env.CARGO_BUILD_BUILD_DIR = work;
  process.env.TMPDIR = snapshots;

  const coreCommit = readCoreHeadCommit();
  const otherCommit = (coreCommit.startsWith('0') ? '1' : '0').repeat(coreCommit.length);
  const managedCli = join(target, 'debug', 'reader-cli');
  const checkoutCli = join(deps, 'reader_cli-aabbcc');
  const optCli = join(externalDir, 'opt-cli');
  const envCoreCli = join(externalDir, 'env-core-cli');
  const envBinCli = join(externalDir, 'env-bin-cli');

  const validData = (tag: string) => ({
    buildIdentity: { gitCommit: coreCommit },
    capabilities: [`cap.${tag}`],
  });

  await writeExecutableCliScript(managedCli, buildTaggedFakeCliSource({ tag: 'managed', coreInfoData: validData('managed') }));
  await copyFile(managedCli, checkoutCli);
  await writeExecutableCliScript(optCli, buildTaggedFakeCliSource({ tag: 'options', coreInfoData: validData('options') }));
  await writeExecutableCliScript(envCoreCli, buildTaggedFakeCliSource({ tag: 'READER_CORE_CLI', coreInfoData: validData('READER_CORE_CLI') }));
  await writeExecutableCliScript(envBinCli, buildTaggedFakeCliSource({ tag: 'READER_CLI_BIN', coreInfoData: validData('READER_CLI_BIN') }));

  // 1. Precedence: options.cliPath > READER_CORE_CLI > READER_CLI_BIN > default managed path.
  process.env.READER_CORE_CLI = envCoreCli;
  process.env.READER_CLI_BIN = envBinCli;
  {
    const rt = await createRealCoreCliRuntime({ dataDirectory, cliPath: optCli });
    try {
      assert.equal(rt.cliPath, optCli);
      assert.equal(rt.supportsCoreCapability('cap.options'), true);
      assert.equal((await rt.request('runtime.ping')).data['tag'], 'options');
      assert.deepEqual(await rt.readLibraryBackupIdentity(), { libraryId: 'options', writerInstanceId: 'writer' });
      assert.deepEqual(await readdir(snapshots), [], 'external CLI skips deps/ snapshot locking');
    } finally {
      await rt.close();
    }
  }
  {
    const rt = await createRealCoreCliRuntime({ dataDirectory });
    try {
      assert.equal(rt.cliPath, envCoreCli);
      assert.equal((await rt.request('runtime.ping')).data['tag'], 'READER_CORE_CLI');
    } finally {
      await rt.close();
    }
  }
  delete process.env.READER_CORE_CLI;
  {
    const rt = await createRealCoreCliRuntime({ dataDirectory });
    try {
      assert.equal(rt.cliPath, envBinCli);
      assert.equal((await rt.request('runtime.ping')).data['tag'], 'READER_CLI_BIN');
    } finally {
      await rt.close();
    }
  }
  delete process.env.READER_CLI_BIN;
  {
    const rt = await createRealCoreCliRuntime({ dataDirectory });
    try {
      assert.equal(rt.cliPath, managedCli);
      assert.equal((await rt.request('runtime.ping')).data['tag'], 'managed');
    } finally {
      await rt.close();
    }
  }

  // 2. Default managed path stale source mtime rejection (latestSourceMs > cliMtimeMs + 1).
  const staleDate = new Date(86_400_000);
  await utimes(managedCli, staleDate, staleDate);
  await assert.rejects(createRealCoreCliRuntime({ dataDirectory }), /is older than Reader-Core sources/);
  await writeExecutableCliScript(managedCli, buildTaggedFakeCliSource({ tag: 'managed', coreInfoData: validData('managed') }));
  await copyFile(managedCli, checkoutCli);

  // 3. Missing / malformed buildIdentity rejection on core.info (both managed and external).
  const malformedPayloads = [
    {},
    { buildIdentity: null },
    { buildIdentity: ['not-an-object'] },
    { buildIdentity: { gitCommit: 12345 } },
    { buildIdentity: { gitCommit: '   ' } },
  ];
  for (const payload of malformedPayloads) {
    await writeExecutableCliScript(optCli, buildTaggedFakeCliSource({ tag: 'external', coreInfoData: payload }));
    await assert.rejects(
      createRealCoreCliRuntime({ dataDirectory, cliPath: optCli }),
      new RegExp(`reports Core commit \\(missing\\), expected ${coreCommit}`),
    );
    await writeExecutableCliScript(managedCli, buildTaggedFakeCliSource({ tag: 'managed', coreInfoData: payload }));
    await copyFile(managedCli, checkoutCli);
    await assert.rejects(
      createRealCoreCliRuntime({ dataDirectory }),
      new RegExp(`reports Core commit \\(missing\\), expected ${coreCommit}`),
    );
  }

  // 4. Same-path wrong-version negative cases across both external and managed paths:
  //    wrong gitCommit, legacy --session-ndjson unsupported, and protocolVersion: 2 on result.
  const wrongCommitPattern = new RegExp(`reports Core commit ${otherCommit}, expected ${coreCommit}`);
  for (const targetKind of ['external', 'managed'] as const) {
    const targetPath = targetKind === 'external' ? optCli : managedCli;
    const openOpts = targetKind === 'external' ? { dataDirectory, cliPath: optCli } : { dataDirectory };
    const syncManagedArtifact = async () => {
      if (targetKind === 'managed') await copyFile(managedCli, checkoutCli);
    };

    // Baseline valid binary at this exact path before in-place swap.
    await writeExecutableCliScript(targetPath, buildTaggedFakeCliSource({ tag: targetKind, coreInfoData: validData(targetKind) }));
    await syncManagedArtifact();
    await (await createRealCoreCliRuntime(openOpts)).close();

    // Swap same path to wrong gitCommit.
    await writeExecutableCliScript(targetPath, buildTaggedFakeCliSource({
      tag: targetKind,
      coreInfoData: { buildIdentity: { gitCommit: otherCommit } },
    }));
    await syncManagedArtifact();
    await assert.rejects(createRealCoreCliRuntime(openOpts), wrongCommitPattern);

    // Swap same path to legacy binary rejecting --session-ndjson.
    await writeExecutableCliScript(targetPath, buildTaggedFakeCliSource({
      tag: targetKind,
      legacyRejection: 'unknown CLI option: --session-ndjson',
    }));
    await syncManagedArtifact();
    await assert.rejects(createRealCoreCliRuntime(openOpts), /reader-cli version is incompatible/);

    // Swap same path to protocolVersion: 2 on core.info result envelope.
    await writeExecutableCliScript(targetPath, buildTaggedFakeCliSource({
      tag: targetKind,
      coreInfoData: validData(targetKind),
      coreInfoProtocolVersion: 2,
    }));
    await syncManagedArtifact();
    await assert.rejects(createRealCoreCliRuntime(openOpts), /reader-cli session emitted invalid result/);

    // Swap same path to protocolVersion: 2 on a subsequent RPC result envelope after core.info succeeds.
    await writeExecutableCliScript(targetPath, buildTaggedFakeCliSource({
      tag: targetKind,
      coreInfoData: validData(targetKind),
      rpcProtocolVersion: 2,
    }));
    await syncManagedArtifact();
    const rt = await createRealCoreCliRuntime(openOpts);
    try {
      await assert.rejects(rt.request('runtime.ping'), /reader-cli session emitted invalid result/);
    } finally {
      await rt.close();
    }
  }
});
