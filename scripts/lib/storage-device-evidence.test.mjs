import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectStorageDeviceEvidence } from './storage-device-evidence.mjs';

const bundleName = 'io.reader.minliny';
const uid = 20020064;
const target = '127.0.0.1:5555';
const hash = value => createHash('sha256').update(value).digest('hex');
const result = (stdout, stderr = '', status = 0) => ({ stdout, stderr, status });
const refusal = '[Fail][E003001] Invalid bundle name: io.reader.minliny\r\n';

function prepareToolInputs(t) {
  const cache = mkdtempSync(join(tmpdir(), 'reader-storage-device-test-'));
  const previousTarget = process.env.CARGO_TARGET_DIR;
  const previousPython = process.env.READER_PYTHON;
  process.env.CARGO_TARGET_DIR = cache;
  process.env.READER_PYTHON = process.execPath;
  t.after(() => {
    if (previousTarget === undefined) delete process.env.CARGO_TARGET_DIR;
    else process.env.CARGO_TARGET_DIR = previousTarget;
    if (previousPython === undefined) delete process.env.READER_PYTHON;
    else process.env.READER_PYTHON = previousPython;
    rmSync(cache, { recursive: true, force: true });
  });

  const candidate = {
    coreInputFingerprint: hash('fixture Core inputs'),
    contractSha256: hash('fixture storage contract'),
  };
  const inspector = join(cache, 'storage-inspector');
  const examples = join(cache, 'debug/examples');
  mkdirSync(inspector);
  mkdirSync(examples, { recursive: true });

  // The collector verifies these bytes before device access. No local
  // inspector is executed by these tests.
  const binary = 'unexecuted test inspector';
  const snapshot = JSON.stringify({
    fingerprint: candidate.coreInputFingerprint,
    files: [{ path: 'storage/storage-contract.v1.json', sha256: candidate.contractSha256 }],
  });
  writeFileSync(join(examples, 'storage_inspect'), binary);
  writeFileSync(join(inspector, 'core-input-snapshot.json'), snapshot);
  writeFileSync(join(inspector, 'identity.json'), JSON.stringify({
    format: 'reader.storage-inspector-build', version: 1, platform: process.platform, arch: process.arch, host: `${process.platform}-${process.arch}`,
    binarySha256: hash(binary), binaryBytes: Buffer.byteLength(binary), snapshotSha256: hash(snapshot), ...candidate,
  }));
  return candidate;
}

function checkedResult(command, output) {
  const sentinel = /READER_STORAGE_OK_[a-f0-9]{32}/.exec(command)?.[0];
  assert.ok(sentinel, 'checked command must carry a fresh sentinel');
  return result(`${output}\n${sentinel}\n`);
}

function collectorFixture(t, { access, files, mode = 'install' }) {
  const calls = [];
  const candidate = prepareToolInputs(t);
  const context = {
    bundleName, target, candidate, mode, installed: { bundlePresent: true },
    query(command) {
      if (command === `bm dump -n ${bundleName}`) {
        calls.push('bundle metadata');
        return result(JSON.stringify({ name: bundleName, applicationInfo: { uid } }));
      }
      if (command === `aa force-stop ${bundleName}`) {
        calls.push('force-stop');
        return result('force stop process successfully.\n');
      }
      assert.match(command, /^set -e; ps -A -o UID,PID,PPID,NAME;/);
      calls.push('UID inventory');
      return checkedResult(command, 'UID PID PPID NAME\n0 1 0 init\n');
    },
    runHdc(args) {
      assert.deepEqual(args.slice(0, -1), ['-t', target, 'shell', '-b', bundleName]);
      const command = args.at(-1);
      if (command.startsWith('set -e; true;')) {
        calls.push('sandbox preflight');
        return access(command);
      }
      assert.match(command, /^set -e; test -d /);
      calls.push('storage files');
      return files(command);
    },
  };
  return { context, calls };
}

function denyAtPreflight(t, access, files = access) {
  const { context, calls } = collectorFixture(t, { access, files });
  assert.throws(() => collectStorageDeviceEvidence(context), {
    code: 'E003001',
    message: 'official bundle sandbox access preflight failed (HDC E003001)',
  });
  assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight']);
}

test('client exit zero with the observed HDC sandbox refusal stops before app force-stop', t => {
  denyAtPreflight(t, () => result(refusal));
});

test('a structured refusal on stderr exposes only the HDC code and operation', t => {
  denyAtPreflight(t, () => result('', '[Fail][E003001] private diagnostic detail\r\n', 1));
});

test('a refusal cannot be accepted even if stdout also contains a success sentinel', t => {
  denyAtPreflight(t, command => checkedResult(command, refusal));
});

test('an unconfirmed sandbox preflight cannot reach app force-stop', t => {
  const denied = () => result('unexpected sandbox output\n');
  const { context, calls } = collectorFixture(t, { access: denied, files: denied });
  assert.throws(() => collectStorageDeviceEvidence(context), {
    message: 'official bundle sandbox access preflight did not return its success sentinel',
  });
  assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight']);
});

test('the guarded no-op preflight rejects unexpected output before app force-stop', t => {
  const { context, calls } = collectorFixture(t, {
    access: command => checkedResult(command, 'unexpected sandbox output'), files: () => result(refusal),
  });
  assert.throws(() => collectStorageDeviceEvidence(context), {
    message: 'official bundle sandbox access preflight returned unexpected output',
  });
  assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight']);
});

test('a verified preflight retains the stopped UID fence before the storage file observation', t => {
  const { context, calls } = collectorFixture(t, {
    access: command => checkedResult(command, ''), files: () => result(refusal),
  });
  assert.throws(() => collectStorageDeviceEvidence(context), {
    code: 'E003001',
    message: 'official sandbox storage file observation failed (HDC E003001)',
  });
  assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight', 'force-stop', 'UID inventory', 'storage files']);
});
