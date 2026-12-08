import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectStorageDeviceEvidence } from './storage-device-evidence.mjs';
import { installedStorageIdentity } from './storage-deployment-admission.mjs';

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

function collectorFixture(t, { access, files, mode = 'install', targetKind, vmLocation, noLaunch, queryOther, applicationInfo }) {
  const calls = [];
  const candidate = prepareToolInputs(t);
  const installed = { bundlePresent: true, uid };
  const initialReadiness = {
    status: 'PASS', bootCompleted: true, sceneBoardStable: true, bootIdentitySource: 'kernel-boot-id',
    bootIdSha256: hash('guest boot'), sceneBoardPidSha256: hash('SceneBoard PID'), evidenceScope: 'guest-only',
  };
  const context = {
    bundleName, target, candidate, mode, targetKind, vmLocation, noLaunch, installed, initialReadiness,
    installedIdentitySha256: installedStorageIdentity(installed),
    observeInstalled: () => installed,
    observeReadiness: () => initialReadiness,
    query(command) {
      if (command === `bm dump -n ${bundleName}`) {
        calls.push('bundle metadata');
        return result(JSON.stringify({
          name: bundleName, applicationInfo: { uid, debug: true, enabled: true, appProvisionType: 'debug', ...applicationInfo },
        }));
      }
      const other = queryOther?.(command, calls);
      if (other) return other;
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
    targetKind: 'vm', vmLocation: 'remote',
    access: command => checkedResult(command, ''), files: () => result(refusal),
  });
  assert.throws(() => collectStorageDeviceEvidence(context), {
    code: 'E003001',
    message: 'official sandbox storage file observation failed (HDC E003001)',
  });
  assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight', 'force-stop', 'UID inventory', 'storage files']);
});

const mountRoot = '/mnt/debug/100/debug_hap';
const missingMountLog = `12-04 22:29:39.353   923  2780 F C02d13/HDC_LOG: [CheckBundlePath:52] debug path ${mountRoot}/ not found`;

function remoteRecoveryFixture(t, { recoveryAccess = () => result(refusal), logs, mountOutput, pathOutput, launchOutput, running, unframedLog, ...options } = {}) {
  const { context, calls } = collectorFixture(t, {
    targetKind: 'vm', vmLocation: 'remote',
    access: command => calls.includes('start installed Reader') ? recoveryAccess(command) : result(refusal),
    files: () => result(refusal),
    queryOther(command, calls) {
      if (command.includes('hilog -x -T HDC_LOG')) {
        const alreadyRead = calls.includes('HDC daemon log');
        calls.push('HDC daemon log');
        const output = logs ? logs(alreadyRead) : alreadyRead ? missingMountLog : '';
        return unframedLog ? result(output) : checkedResult(command, output);
      }
      if (command.startsWith('set -e; mount;')) {
        calls.push('mount table');
        return checkedResult(command, mountOutput ?? '/dev/block/vdd on /data type ext4 (rw,seclabel)');
      }
      const checkedRoot = /^ls -ld '(\/mnt\/debug\/\d+\/debug_hap)'$/.exec(command)?.[1];
      if (checkedRoot) {
        calls.push('mount root');
        return pathOutput ?? result(`ls: ${checkedRoot}: No such file or directory\n`);
      }
      if (command === `aa start -a EntryAbility -b ${bundleName} -m entry`) {
        calls.push('start installed Reader');
        return launchOutput ?? result('start ability successfully.\n');
      }
      if (running && command.startsWith('set -e; ps -A -o UID,PID,PPID,NAME;')) {
        calls.push('UID inventory');
        return checkedResult(command, `UID PID PPID NAME\n${uid} 15994 137 ${bundleName}\n`);
      }
    },
    ...options,
  });
  return { context, calls };
}

test('remote install starts Reader once for a confirmed missing mount before using a fresh storage fence', t => {
  const { context, calls } = remoteRecoveryFixture(t, { recoveryAccess: command => checkedResult(command, '') });
  assert.throws(() => collectStorageDeviceEvidence(context), {
    code: 'E003001',
    message: 'official sandbox storage file observation failed (HDC E003001)',
  });
  const start = calls.indexOf('start installed Reader');
  assert.ok(start > calls.indexOf('mount root'));
  assert.ok(calls.slice(0, start).includes('UID inventory'));
  assert.equal(calls.filter(call => call === 'start installed Reader').length, 1);
  assert.deepEqual(calls.slice(start), ['start installed Reader', 'sandbox preflight', 'force-stop', 'UID inventory', 'storage files']);
});

test('remote install keeps the error when only stale, ambiguous or contradicted mount evidence exists', async t => {
  const cases = [
    ['only a stale daemon entry', { logs: () => missingMountLog }],
    ['another account reports a missing root while Reader is mounted', {
      logs: alreadyRead => alreadyRead ? missingMountLog.replace('/100/', '/101/') : '',
      mountOutput: `/mnt/debugtmp/100/debug_hap/${bundleName} on ${mountRoot}/${bundleName} type sharefs (rw,nodev)`,
      launchOutput: result('unexpected launch output'),
    }],
    ['two different account roots in fresh daemon entries', {
      logs: alreadyRead => alreadyRead ? `${missingMountLog}\n${missingMountLog.replace('/100/', '/101/')}` : '',
    }],
    ['the bundle is mounted', { mountOutput: `/mnt/debugtmp/100/debug_hap/${bundleName} on ${mountRoot}/${bundleName} type sharefs (rw,nodev)` }],
    ['the path query is denied', { pathOutput: result('', `ls: ${mountRoot}: Permission denied\n`, 1) }],
  ];
  for (const [description, options] of cases) await t.test(description, t => {
    const { context, calls } = remoteRecoveryFixture(t, options);
    assert.throws(() => collectStorageDeviceEvidence(context), { code: 'E003001' });
    assert.equal(calls.includes('start installed Reader'), false);
    assert.equal(calls.includes('force-stop'), false);
    assert.equal(calls.includes('storage files'), false);
  });
});

test('sandbox recovery respects device scope, bundle state, and no-launch installs', async t => {
  const cases = [
    ['local VM', { vmLocation: 'local' }],
    ['physical device', { targetKind: 'physical', vmLocation: undefined }],
    ['disabled bundle', { applicationInfo: { enabled: false } }],
    ['no-launch install', { noLaunch: true }],
  ];
  for (const [description, options] of cases) await t.test(description, t => {
    const { context, calls } = remoteRecoveryFixture(t, options);
    assert.throws(() => collectStorageDeviceEvidence(context), { code: 'E003001' });
    assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight']);
  });
});

test('an unconfirmed HDC log read cannot establish that a mount refusal is new', t => {
  const { context, calls } = remoteRecoveryFixture(t, { unframedLog: true });
  assert.throws(() => collectStorageDeviceEvidence(context), /remote VM HDC daemon log did not return its success sentinel/);
  assert.deepEqual(calls, ['bundle metadata', 'sandbox preflight', 'HDC daemon log']);
});

test('a remote storage inspection and an already running Reader never launch or stop the app', async t => {
  const cases = [
    ['read-only inspection', { mode: 'inspect' }, /official sandbox storage file observation failed/],
    ['running Reader', { running: true }, /application UID still has a writer process/],
  ];
  for (const [description, options, message] of cases) await t.test(description, t => {
    const { context, calls } = remoteRecoveryFixture(t, options);
    assert.throws(() => collectStorageDeviceEvidence(context), message);
    assert.equal(calls.includes('start installed Reader'), false);
    assert.equal(calls.includes('force-stop'), false);
  });
});

test('remote install stops before storage access when old Reader does not acknowledge startup', t => {
  const { context, calls } = remoteRecoveryFixture(t, { launchOutput: result('unexpected launch output') });
  assert.throws(() => collectStorageDeviceEvidence(context), /start of installed Reader was not acknowledged/);
  assert.equal(calls.at(-1), 'start installed Reader');
});

test('remote install stops if the installed Reader identity changes during sandbox recovery', t => {
  const { context, calls } = remoteRecoveryFixture(t, { recoveryAccess: command => checkedResult(command, '') });
  context.observeInstalled = () => calls.includes('start installed Reader')
    ? { ...context.installed, updateTime: 1796394996000 } : context.installed;
  assert.throws(() => collectStorageDeviceEvidence(context), /installed application changed during storage admission/);
  assert.deepEqual(calls.slice(calls.indexOf('start installed Reader')), ['start installed Reader', 'sandbox preflight']);
});

test('remote install bounds sandbox rechecks and stops if the mount stays unavailable after one startup', t => {
  const { context, calls } = remoteRecoveryFixture(t);
  assert.throws(() => collectStorageDeviceEvidence(context), {
    code: 'E003001', message: 'remote VM debug sandbox is still unavailable after starting installed Reader',
  });
  assert.deepEqual(calls.slice(calls.indexOf('start installed Reader')), ['start installed Reader', 'sandbox preflight', 'sandbox preflight']);
});
