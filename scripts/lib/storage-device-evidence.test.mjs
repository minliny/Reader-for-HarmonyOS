import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { portableSpawnSync, resolveHarmonyTool } from './harmony-toolchain.mjs';
import { collectStorageDeviceEvidence, pruneOldStorageDeployments, resolveStorageDeploymentRoot } from './storage-device-evidence.mjs';
import { installedStorageIdentity } from './storage-deployment-admission.mjs';

const bundleName = 'io.reader.minliny';
const uid = 20020064;
const target = '127.0.0.1:5555';
const hash = value => createHash('sha256').update(value).digest('hex');
const result = (stdout, stderr = '', status = 0) => ({ stdout, stderr, status });
const refusal = '[Fail][E003001] Invalid bundle name: io.reader.minliny\r\n';

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), 'reader-storage-device-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function fixtureEnv(t, key, value) {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
}

function prepareToolInputs(t, { python = process.execPath, binary = 'unexecuted test inspector', useCargoConfig = false } = {}) {
  const cache = temporaryDirectory(t);
  if (useCargoConfig) {
    fixtureEnv(t, 'CARGO_TARGET_DIR', undefined);
    fixtureEnv(t, 'CARGO_BUILD_TARGET_DIR', cache);
  } else fixtureEnv(t, 'CARGO_TARGET_DIR', cache);
  fixtureEnv(t, 'READER_PYTHON', python);

  const candidate = {
    coreInputFingerprint: hash('fixture Core inputs'),
    contractSha256: hash('fixture storage contract'),
  };
  const inspector = join(cache, 'storage-inspector');
  const examples = join(cache, 'debug/examples');
  mkdirSync(inspector);
  mkdirSync(examples, { recursive: true });

  const snapshot = JSON.stringify({
    fingerprint: candidate.coreInputFingerprint,
    files: [{ path: 'storage/storage-contract.v1.json', sha256: candidate.contractSha256 }],
  });
  const inspectorPath = join(examples, 'storage_inspect');
  writeFileSync(inspectorPath, binary, { mode: 0o700 });
  writeFileSync(join(inspector, 'core-input-snapshot.json'), snapshot);
  writeFileSync(join(inspector, 'identity.json'), JSON.stringify({
    format: 'reader.storage-inspector-build', version: 1, platform: process.platform, arch: process.arch, host: `${process.platform}-${process.arch}`,
    binarySha256: hash(binary), binaryBytes: Buffer.byteLength(binary), snapshotSha256: hash(snapshot), ...candidate,
  }));
  return { candidate, inspectorPath };
}

function checkedResult(command, output) {
  const sentinel = /READER_STORAGE_OK_[a-f0-9]{32}/.exec(command)?.[0];
  assert.ok(sentinel, 'checked command must carry a fresh sentinel');
  return result(`${output}\n${sentinel}\n`);
}

function collectorFixture(t, { access, files, transfer, mode = 'install', targetKind, vmLocation, noLaunch, queryOther, applicationInfo, toolInputs }) {
  const calls = [];
  const { candidate, inspectorPath } = prepareToolInputs(t, toolInputs);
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
      if (args[2] === 'file') {
        assert.deepEqual(args.slice(0, -2), ['-t', target, 'file', 'recv', '-b', bundleName]);
        calls.push('storage transfer');
        return transfer(args.at(-2), args.at(-1));
      }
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
  return { context, calls, inspectorPath };
}

test('storage deployment root resolves linked worktrees and honors an explicit override', t => {
  const root = temporaryDirectory(t);
  const main = join(root, 'Harmony 主仓');
  const linked = join(root, 'Harmony worktree');
  const gitdir = join(main, '.git', 'worktrees', 'linked');
  mkdirSync(gitdir, { recursive: true });
  mkdirSync(linked);
  const shared = join(main, '.reader-local', 'storage-deployment');
  const local = join(linked, '.reader-local', 'storage-deployment');
  assert.equal(resolveStorageDeploymentRoot(main, {}), shared);
  assert.equal(resolveStorageDeploymentRoot(linked, {}), local);
  for (const path of [gitdir, relative(linked, gitdir)]) {
    writeFileSync(join(linked, '.git'), `gitdir: ${path}\r\n`);
    assert.equal(resolveStorageDeploymentRoot(linked, {}), shared);
  }
  assert.equal(resolveStorageDeploymentRoot(linked, { READER_STORAGE_DEPLOYMENT_DIR: root }), root);
  writeFileSync(join(linked, '.git'), 'gitdir: ../elsewhere\n');
  assert.equal(resolveStorageDeploymentRoot(linked, {}), local);
});

test('an ext4 linked worktree uses the same WSL default as its main checkout on a mounted drive', { skip: process.platform === 'win32' }, t => {
  const worktree = temporaryDirectory(t);
  const main = `/mnt/c/${randomUUID()}/Reader-for-HarmonyOS`;
  const env = { WSL_DISTRO_NAME: 'Fixture' };
  writeFileSync(join(worktree, '.git'), `gitdir: ${main}/.git/worktrees/linked\n`);
  const shared = join(homedir(), '.local', 'share', 'reader-storage-deployment');
  assert.equal(resolveStorageDeploymentRoot(main, env, 'linux'), shared);
  assert.equal(resolveStorageDeploymentRoot(worktree, env, 'linux'), shared);
  assert.equal(resolveStorageDeploymentRoot(worktree, { ...env, READER_STORAGE_DEPLOYMENT_DIR: worktree }, 'linux'), worktree);
});

test('a mounted WSL linked worktree retains its drive fallback when the main checkout is on ext4', { skip: process.platform === 'win32' }, t => {
  const main = temporaryDirectory(t);
  const worktree = `/mnt/c/${randomUUID()}/Reader-for-HarmonyOS`;
  const gitFile = join(worktree, '.git');
  const { lstatSync, readFileSync } = fs;
  const statMock = t.mock.method(fs, 'lstatSync', (path, ...options) =>
    path === gitFile ? { isFile: () => true } : lstatSync(path, ...options));
  const readMock = t.mock.method(fs, 'readFileSync', (path, ...options) =>
    path === gitFile ? `gitdir: ${join(main, '.git', 'worktrees', 'linked')}\n` : readFileSync(path, ...options));
  syncBuiltinESMExports();
  try {
    const env = { WSL_DISTRO_NAME: 'Fixture' };
    assert.equal(resolveStorageDeploymentRoot(main, env, 'linux'), join(main, '.reader-local', 'storage-deployment'));
    assert.equal(resolveStorageDeploymentRoot(worktree, env, 'linux'), join(homedir(), '.local', 'share', 'reader-storage-deployment'));
  } finally {
    statMock.mock.restore();
    readMock.mock.restore();
    syncBuiltinESMExports();
  }
});

function retentionFixture(root, sequence, {
  completed, staging = false, invalid = false, owned = !completed || staging, truncated = false,
} = {}) {
  const id = randomUUID();
  const path = join(root, `${staging ? '.capture-' : ''}${id}`);
  mkdirSync(join(path, 'raw'), { recursive: true });
  mkdirSync(join(path, 'analysis'));
  const rawDatabase = String(sequence);
  writeFileSync(join(path, 'raw', 'reader-core.sqlite3'), rawDatabase);
  if (owned) writeFileSync(join(path, 'capture.json'), JSON.stringify({
    format: 'reader.storage-capture-owner', version: 1, id, bundleName,
  }));
  const time = new Date(sequence * 1000);
  if (completed) {
    const snapshot = join(path, 'snapshot.json');
    const logicalSha256 = hash(rawDatabase);
    writeFileSync(join(path, 'backup.json'), JSON.stringify({
      format: 'reader.storage-snapshot', version: 1, quickCheck: 'ok', logical: { sha256: logicalSha256 },
      rawFiles: [{ name: 'reader-core.sqlite3', bytes: Buffer.byteLength(rawDatabase), sha256: hash(rawDatabase) }],
    }));
    writeFileSync(snapshot, JSON.stringify({
      format: 'reader.storage-device-snapshot', version: 1, binding: { bundleName },
      logicalSha256: invalid ? 'unbound' : logicalSha256,
    }));
    utimesSync(snapshot, time, time);
  }
  if (truncated) writeFileSync(join(path, 'snapshot.json'), '{"format":"reader.storage-device-');
  utimesSync(path, time, time);
  return path;
}

test('storage retention counts abandoned recognized staging directories and preserves unrecognized evidence', t => {
  const root = temporaryDirectory(t);
  fixtureEnv(t, 'READER_HDC_LEASE_ROOT', temporaryDirectory(t));
  fixtureEnv(t, 'READER_STORAGE_DEPLOYMENT_KEEP_RUNS', undefined);
  const completed = [1, 2, 3].map(sequence => retentionFixture(root, sequence, { completed: true, staging: sequence !== 2 }));
  const incomplete = [1, 2, 3].map(sequence => retentionFixture(root, sequence, { staging: sequence !== 2, truncated: sequence !== 2 }));
  const unrelated = retentionFixture(root, 4);
  writeFileSync(join(unrelated, 'raw', 'other-data'), 'keep');
  const malformed = retentionFixture(root, 4, { completed: true, staging: true, invalid: true });
  const unowned = retentionFixture(root, 4, { owned: false });
  const protectedRuns = [unrelated, malformed, unowned];
  pruneOldStorageDeployments(root);
  assert.deepEqual(readdirSync(root).sort(), [...completed.slice(1), ...incomplete.slice(1), ...protectedRuns].map(path => basename(path)).sort());
  for (const path of completed.slice(1)) {
    const expected = ['backup.json', 'raw', 'snapshot.json'];
    if (basename(path).startsWith('.capture-')) expected.splice(1, 0, 'capture.json');
    assert.deepEqual(readdirSync(path).sort(), expected);
    assert.equal(readFileSync(join(path, 'raw', 'reader-core.sqlite3'), 'utf8'), String(completed.indexOf(path) + 1));
  }
  for (const path of [...incomplete.slice(1), ...protectedRuns]) assert.ok(existsSync(join(path, 'analysis')));

  process.env.READER_STORAGE_DEPLOYMENT_KEEP_RUNS = '1';
  pruneOldStorageDeployments(root);
  assert.deepEqual(readdirSync(root).sort(), [completed[2], incomplete[2], ...protectedRuns].map(path => basename(path)).sort());
});

function hdcLeaseFixture(root, binding) {
  const path = join(root, `${hash(binding.serverKey).slice(0, 12)}.lock`);
  mkdirSync(path);
  writeFileSync(join(path, 'owner.json'), JSON.stringify({
    ...binding, pid: process.pid, token: randomUUID(), purpose: 'bounded-storage-deployment',
  }));
  return path;
}

test('a same-size replacement in legacy raw recovery stays outside the completed quota', t => {
  const root = temporaryDirectory(t);
  fixtureEnv(t, 'READER_HDC_LEASE_ROOT', temporaryDirectory(t));
  const legacy = [1, 2, 3, 4].map(sequence => retentionFixture(root, sequence, { completed: true }));
  const changed = legacy[3];
  const database = join(changed, 'raw', 'reader-core.sqlite3');
  writeFileSync(database, 'X');
  pruneOldStorageDeployments(root, { keepRuns: 2 });
  assert.deepEqual(readdirSync(root).sort(), legacy.slice(1).map(path => basename(path)).sort());
  assert.ok(!existsSync(join(legacy[1], 'analysis')));
  assert.ok(!existsSync(join(legacy[2], 'analysis')));
  assert.ok(existsSync(join(changed, 'analysis')));
  assert.equal(readFileSync(database, 'utf8'), 'X');
});

test('owned captures interrupted before raw initialization count as incomplete', t => {
  const root = temporaryDirectory(t);
  fixtureEnv(t, 'READER_HDC_LEASE_ROOT', temporaryDirectory(t));
  const stages = [1, 2, 3, 4, 5, 6].map(sequence => {
    const id = randomUUID();
    const path = join(root, `.capture-${id}`);
    mkdirSync(path);
    const owner = JSON.stringify({
      format: 'reader.storage-capture-owner', version: 1, id: sequence === 4 ? randomUUID() : id, bundleName,
    });
    writeFileSync(join(path, 'capture.json'), sequence === 6 ? owner.slice(0, -1) : owner);
    if (sequence === 5) writeFileSync(join(path, 'foreign-file'), 'keep');
    const time = new Date(sequence * 1000);
    utimesSync(path, time, time);
    return path;
  });
  pruneOldStorageDeployments(root, { keepRuns: 2 });
  assert.deepEqual(readdirSync(root).sort(), stages.slice(1).map(path => basename(path)).sort());
});

test('an active legacy HDC lease keeps markerless storage intact until the holder releases', t => {
  const root = temporaryDirectory(t);
  const leases = temporaryDirectory(t);
  fixtureEnv(t, 'READER_HDC_LEASE_ROOT', leases);
  const staged = retentionFixture(root, 1, { completed: true });
  const local = { serverKey: '127.0.0.1:8710', target };
  const other = { serverKey: '127.0.0.2:8710', target };
  hdcLeaseFixture(leases, local);
  const otherLease = hdcLeaseFixture(leases, other);
  pruneOldStorageDeployments(root, { keepRuns: 2, lease: local });
  assert.ok(existsSync(join(staged, 'analysis')));
  rmSync(otherLease, { recursive: true });
  pruneOldStorageDeployments(root, { keepRuns: 2, lease: local });
  assert.deepEqual(readdirSync(staged).sort(), ['backup.json', 'raw', 'snapshot.json']);
});

test('invalid storage retention configuration fails before touching the device', t => {
  const { context, calls } = collectorFixture(t, {});
  fixtureEnv(t, 'READER_STORAGE_DEPLOYMENT_KEEP_RUNS', undefined);
  for (const invalid of ['', '0', '-1', '1.5', 'hello', '9007199254740992']) {
    process.env.READER_STORAGE_DEPLOYMENT_KEEP_RUNS = invalid;
    assert.throws(() => collectStorageDeviceEvidence(context), /READER_STORAGE_DEPLOYMENT_KEEP_RUNS must be a positive integer/);
  }
  assert.deepEqual(calls, []);
});

const databaseName = 'reader-core.sqlite3';
const rawNames = [databaseName, `${databaseName}-wal`, `${databaseName}-shm`, 'storage-meta.json'];

function runPython(python, args) {
  const result = portableSpawnSync(python, args, { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function sqliteStorageFixture(t) {
  const python = resolveHarmonyTool('python');
  const root = temporaryDirectory(t);
  const raw = join(root, 'raw');
  mkdirSync(raw);
  runPython(python, ['-c', `
from pathlib import Path
from shutil import copyfile
import sqlite3
import sys

source, raw = map(Path, sys.argv[1:])
database = sqlite3.connect(source)
try:
    database.execute("PRAGMA journal_mode=WAL")
    database.execute("CREATE TABLE books (title TEXT)")
    database.execute("INSERT INTO books VALUES ('Committed in WAL')")
    database.commit()
    for suffix in ("", "-wal", "-shm"):
        part = source.with_name(source.name + suffix)
        copyfile(part, raw / part.name)
finally:
    database.close()
`, join(root, databaseName), raw]);
  writeFileSync(join(raw, 'storage-meta.json'), '{"fixture":true}\n');
  const files = new Map(rawNames.map(name => [name, readFileSync(join(raw, name))]));
  return { python, root, raw, files };
}

test('SQLite snapshot removes working copies and preserves the raw DB, WAL, SHM and sidecar bytes', t => {
  const { python, root, raw, files } = sqliteStorageFixture(t);
  const analysis = join(root, 'analysis');
  const script = fileURLToPath(new URL('./storage-snapshot.py', import.meta.url));
  const receipt = JSON.parse(runPython(python, [script, raw, analysis]));
  const admission = join(analysis, 'admission');
  assert.equal(receipt.quickCheck, 'ok');
  assert.deepEqual(readdirSync(analysis), ['admission']);
  assert.equal(receipt.logical.sha256, hash(readFileSync(join(admission, databaseName))));
  assert.deepEqual(readFileSync(join(admission, 'storage-meta.json')), files.get('storage-meta.json'));
  assert.equal(runPython(python, ['-c',
    "import sqlite3, sys; print(sqlite3.connect(sys.argv[1]).execute('SELECT title FROM books').fetchone()[0])",
    join(admission, databaseName)]), 'Committed in WAL');
  for (const [name, contents] of files) assert.deepEqual(readFileSync(join(raw, name)), contents);
});

function capturedStorageFixture(t, duringTransfer) {
  const { python, root, raw, files } = sqliteStorageFixture(t);
  const deploymentRoot = join(root, 'deployments');
  const leases = temporaryDirectory(t);
  fixtureEnv(t, 'READER_STORAGE_DEPLOYMENT_DIR', deploymentRoot);
  fixtureEnv(t, 'READER_STORAGE_DEPLOYMENT_KEEP_RUNS', undefined);
  fixtureEnv(t, 'READER_HDC_LEASE_ROOT', leases);
  const observation = { format: 'reader.storage-observation', version: 1, admitted: true,
    admission: { freshStorage: false, requiresMigration: false, layout: {}, explicitMigration: null, observedDataFormatGeneration: 1 } };
  const binary = `#!/bin/sh
set -eu
analysis=\${1%/*}
case "$0" in "\${analysis%/*}"/*) exit 96 ;; esac
test -f "$1/reader-core.sqlite3"
test -f "$1/storage-meta.json"
printf '%s\\n' '${JSON.stringify(observation)}'
`;
  const deviceRoot = 'data/storage/el2/base/haps/entry/files/reader-core';
  const observationLines = [
    ...[...files].map(([name, contents]) => `${hash(contents)}  ${deviceRoot}/${name}`),
    `MISSING ${databaseName}-journal`,
  ].join('\n');
  const { context, inspectorPath } = collectorFixture(t, {
    toolInputs: { python, binary, useCargoConfig: true },
    access: command => checkedResult(command, ''),
    files: command => checkedResult(command, observationLines),
    transfer(source, destination) {
      duringTransfer?.(inspectorPath);
      assert.equal(source, `${deviceRoot}/${basename(destination)}`);
      const staging = join(destination, '..', '..');
      assert.deepEqual(JSON.parse(readFileSync(join(staging, 'capture.json'), 'utf8')), {
        format: 'reader.storage-capture-owner', version: 1,
        id: basename(staging).slice('.capture-'.length), bundleName,
      });
      copyFileSync(join(raw, basename(source)), destination);
      return result('FileTransfer finish, File count = 1\n');
    },
  });
  const collector = collectStorageDeviceEvidence(context);
  const directory = collector.recovery.directory;
  return { collector, deploymentRoot, directory, staging: join(deploymentRoot, `.capture-${basename(directory)}`), files, leases };
}

test('the collector executes the verified inspector despite replacement in the configured shared target', { skip: process.platform === 'win32' }, t => {
  let replaced = false;
  const { collector, directory, staging } = capturedStorageFixture(t, inspectorPath => {
    writeFileSync(inspectorPath, '#!/bin/sh\nexit 99\n');
    replaced = true;
  });
  assert.ok(replaced);
  assert.equal(existsSync(join(staging, 'analysis', 'storage_inspect')), false);
  collector.release({ requireRecovery: true });
  assert.equal(existsSync(join(directory, 'analysis')), false);
});

test('release keeps the current unchanged recovery bytes and enforces the cap even with newer history', { skip: process.platform === 'win32' }, t => {
  const { collector, deploymentRoot, directory, staging, files, leases } = capturedStorageFixture(t);
  assert.equal(existsSync(directory), false);
  assert.ok(existsSync(join(staging, 'analysis', 'admission', databaseName)));
  const history = [60, 120].map(offset => retentionFixture(deploymentRoot, Date.now() / 1000 + offset, { completed: true }));
  const active = hdcLeaseFixture(leases, { serverKey: '127.0.0.2:8710', target });
  pruneOldStorageDeployments(deploymentRoot);
  assert.deepEqual(collector.revalidate(), collector.facts);
  rmSync(active, { recursive: true });
  collector.release({ requireRecovery: true });
  collector.release();
  assert.equal(existsSync(staging), false);
  assert.deepEqual(readdirSync(deploymentRoot).sort(), [basename(directory), basename(history[1])].sort());
  assert.deepEqual(readdirSync(directory).sort(), ['backup.json', 'capture.json', 'raw', 'snapshot.json']);
  assert.equal(hash(readFileSync(join(directory, 'backup.json'))), collector.facts.snapshot.backupReceiptSha256);
  assert.equal(hash(readFileSync(join(directory, 'snapshot.json'))), collector.facts.snapshot.manifestSha256);
  for (const [name, contents] of files) assert.deepEqual(readFileSync(join(directory, 'raw', name)), contents);
  assert.throws(() => collector.revalidate(), /storage collector was released/);
});

test('publication failure reports the retained private staging path and keeps raw recovery bytes', { skip: process.platform === 'win32' }, t => {
  const { collector, directory, staging, files } = capturedStorageFixture(t);
  mkdirSync(directory);
  writeFileSync(join(directory, 'foreign-file'), 'preserve');
  assert.throws(() => collector.release({ requireRecovery: true }), error =>
    error.message.startsWith(`could not publish retained storage evidence; available at ${staging}:`));
  assert.deepEqual(readdirSync(staging).sort(), ['backup.json', 'capture.json', 'raw', 'snapshot.json']);
  for (const [name, contents] of files) assert.deepEqual(readFileSync(join(staging, 'raw', name)), contents);
  assert.equal(readFileSync(join(directory, 'foreign-file'), 'utf8'), 'preserve');
});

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
