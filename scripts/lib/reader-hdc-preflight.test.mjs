import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const preflight = fileURLToPath(new URL('../../tools/reader-hdc-preflight.mjs', import.meta.url));
const target = '192.168.1.42:38379';
const confirmation = 'Confirm the device actually attaches to this server; a LAN target is not a local-server device by default.';
const fixtureOptions = { skip: process.platform === 'win32' && 'HDC fixture uses a POSIX executable' };

async function localServerFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'reader-hdc-preflight-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const server = createServer(socket => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  const serverKey = `127.0.0.1:${server.address().port}`;

  const hdc = join(root, 'hdc');
  writeFileSync(hdc, `#!/bin/sh
case "$*" in
  "-p -s $FIXTURE_SERVER checkserver") printf '%s\\n' 'server running' ;;
  "-p -s $FIXTURE_SERVER list targets -v") printf '%s\\n' "$FIXTURE_TARGETS" ;;
  *) printf '%s\\n' "Unexpected HDC arguments: $*" >&2; exit 64 ;;
esac
`, { mode: 0o700 });

  return listing => new Promise((resolve, reject) => {
    execFile(process.execPath, [preflight, '--hdc', hdc, '--target', target, '--server-key', serverKey, '--json'], {
      timeout: 20_000,
      env: { ...process.env, READER_HDC_LEASE_ROOT: join(root, 'leases'),
        FIXTURE_SERVER: serverKey, FIXTURE_TARGETS: listing },
    }, (error, stdout, stderr) => {
      if (stderr || (error && !Number.isInteger(error.code))) {
        reject(error ?? new Error(stderr));
        return;
      }
      try {
        resolve({ code: error?.code ?? 0, report: JSON.parse(stdout) });
      } catch (parseError) {
        reject(parseError);
      }
    });
  });
}

test('local HDC server with a connected LAN target is ready', fixtureOptions, async t => {
  const run = await localServerFixture(t);
  const { code, report } = await run(`${target} TCP Connected`);
  assert.equal(code, 0);
  assert.equal(report.result, 'READY');
  assert.equal(report.targetState, 'connected');
  const consistency = report.steps.find(step => step.id === 'consistency');
  assert.equal(consistency?.severity, 'note');
  assert.match(consistency.detail, /connected to local server/);
  assert.deepEqual(report.next, []);
});

test('local HDC server still warns when the exact LAN target is absent or offline', fixtureOptions, async t => {
  const run = await localServerFixture(t);
  const cases = [
    ['absent', '192.168.1.42:38380 TCP Connected'],
    ['offline', `${target} TCP Offline`],
  ];
  for (const [state, listing] of cases) {
    const { code, report } = await run(listing);
    assert.equal(code, 1, state);
    assert.equal(report.result, 'NEEDS_ACTION', state);
    assert.equal(report.targetState, state);
    const consistency = report.steps.find(step => step.id === 'consistency');
    assert.equal(consistency?.severity, 'warn', state);
    assert.equal(consistency.action, confirmation, state);
    assert.ok(report.next.includes(confirmation), state);
  }
});
