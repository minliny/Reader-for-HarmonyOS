import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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

test('createRealCoreCliRuntime falls back to single-shot --json when legacy CLI rejects --session-ndjson', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-cli-fallback-test-'));
  const legacyCli = join(dir, 'legacy-reader-cli');
  const legacyScriptPath = join(dir, 'legacy-reader-cli.mjs');
  const scriptBody = [
    'const args = process.argv.slice(2);',
    'if (args.includes("--session-ndjson")) {',
    '  process.stdout.write(JSON.stringify({',
    '    type: "error",',
    '    protocolVersion: 1,',
    '    requestId: 0,',
    '    error: { code: "INVALID_MESSAGE", message: "unknown CLI option: --session-ndjson" },',
    '  }) + "\\n");',
    '  process.exit(2);',
    '}',
    'const jsonIdx = args.indexOf("--json");',
    'const cmd = JSON.parse(args[jsonIdx + 1]);',
    'const data = cmd.method === "core.info" ? { capabilities: ["runtime.ping"] } : { echoMethod: cmd.method, n: cmd.params?.n ?? 0 };',
    'process.stdout.write(JSON.stringify({ type: "result", protocolVersion: 1, requestId: cmd.requestId, data }) + "\\n");',
  ].join('\n');
  const shEsc = (v: string) => "'" + v.replace(/'/g, "'\\''") + "'";
  const wrapper = `#!/bin/sh\nexec ${shEsc(process.execPath)} ${shEsc(legacyScriptPath)} "$@"\n`;
  await writeFile(legacyScriptPath, scriptBody, 'utf8');
  await writeFile(legacyCli, wrapper, 'utf8');
  await chmod(legacyCli, 0o755);

  const runtime = await createRealCoreCliRuntime({
    dataDirectory: dir,
    cliPath: legacyCli,
    // Deliberately yield asynchronously before session.request writes stdin so startup exit race is also covered.
    beforeDispatch: async () => {
      await new Promise((r) => setTimeout(r, 25));
    },
  });
  try {
    assert.equal(runtime.transportMode, 'single-shot');
    assert.equal(runtime.sessionPid, undefined);
    assert.equal(runtime.supportsCoreCapability('runtime.ping'), true);
    const res = await runtime.request('runtime.ping', { n: 42 });
    assert.equal(res.data['echoMethod'], 'runtime.ping');
    assert.equal(res.data['n'], 42);
  } finally {
    await runtime.close();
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
