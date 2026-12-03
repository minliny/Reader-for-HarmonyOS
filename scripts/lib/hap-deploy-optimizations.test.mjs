import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  abiStorageIdentityPath,
  parseConnectedTargets,
  resolveStorageBootstrapIdentityPath,
} from '../hap-pipeline.mjs';
import { targetReadiness } from './hap-delivery-evidence.mjs';

test('parseConnectedTargets extracts uniquely connected targets across transports', () => {
  const listing = [
    '127.0.0.1:5555\t\tTCP\tConnected\tlocalhost\thdc',
    'COM3\t\tUART\tReady\tunknown...\thdc',
    '9990001\tUSB\tOffline\thost',
    '9990002\tUSB\tConnected\thost',
  ].join('\n');
  assert.deepEqual(parseConnectedTargets(listing), ['127.0.0.1:5555', '9990002']);
  assert.deepEqual(parseConnectedTargets('[Empty]'), []);
});

test('parseConnectedTargets drops duplicate target rows instead of guessing', () => {
  const listing = [
    '127.0.0.1:5555\tTCP\tConnected\tlocalhost\thdc',
    '127.0.0.1:5555\tTCP\tConnected\tlocalhost\thdc',
  ].join('\n');
  assert.deepEqual(parseConnectedTargets(listing), []);
});

test('targetReadiness uses batched queries for guest-only VM readiness', () => {
  const batches = [];
  let singleQueries = 0;
  let tick = 1_000_000;
  const responses = {
    'param get bootevent.boot.completed': 'true',
    'cat /proc/sys/kernel/random/boot_id': '11111111-2222-4333-8444-555555555555',
    'pidof com.ohos.sceneboard': '4321',
    'cat /proc/uptime': '125.4 98.1',
  };
  const result = targetReadiness({
    targetKind: 'vm',
    query: () => {
      singleQueries += 1;
      throw new Error('sequential query should not run when queryBatch is supplied');
    },
    queryBatch: commands => {
      batches.push(commands);
      return commands.map(command => responses[command]);
    },
    now: () => tick,
    monotonicNow: () => tick,
    wait: () => { tick += 2100; },
  });
  assert.equal(result.status, 'PASS');
  assert.equal(result.evidenceScope, 'guest-only');
  assert.equal(singleQueries, 0);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[0], [
    'param get bootevent.boot.completed',
    'cat /proc/sys/kernel/random/boot_id',
    'pidof com.ohos.sceneboard',
    'cat /proc/uptime',
  ]);
  assert.deepEqual(batches[1], [
    'param get bootevent.boot.completed',
    'cat /proc/sys/kernel/random/boot_id',
    'pidof com.ohos.sceneboard',
  ]);
});

test('resolveStorageBootstrapIdentityPath prefers per-ABI identity and falls back to rawfile', () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-abi-identity-'));
  try {
    const rawfile = join(root, 'entry/src/main/resources/rawfile/reader-core-storage-identity.v1.json');
    mkdirSync(join(root, 'entry/src/main/resources/rawfile'), { recursive: true });
    writeFileSync(rawfile, '{"version":1,"buildId":"raw"}\n');
    assert.equal(resolveStorageBootstrapIdentityPath('x86_64', root), rawfile);

    const perAbi = abiStorageIdentityPath('x86_64', root);
    mkdirSync(join(root, '.reader-local/native-identities/x86_64'), { recursive: true });
    writeFileSync(perAbi, '{"version":1,"buildId":"x86_64"}\n');
    assert.equal(resolveStorageBootstrapIdentityPath('x86_64', root), perAbi);
    assert.equal(resolveStorageBootstrapIdentityPath('arm64-v8a', root), rawfile);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('installDeployment records timingsMs breakdown and uses assertArtifactUnchanged fast path', () => {
    const source = readFileSync(new URL('../hap-pipeline/deploy-and-verify.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('export function installDeployment(');
  assert.ok(start >= 0);
  let receipt;
  let logged;
  let fastGuardCalls = 0;
  let fileRecordCalls = 0;
  const ports = {
    requiredOption: (map, key) => map.get(key),
    targetReference: () => 'ref123',
    LOCK_ROOT: tmpdir(),
    acquireLock: () => {},
    resolveDeployment: () => ({
      route: { allowed: true },
      verified: { directory: '/tmp/run', manifest: { runId: 'run-1', expectedVersion: null } },
      targetKind: 'vm',
      targetRef: 'ref123',
      artifactPath: '/tmp/run/entry-default-signed.hap',
      artifact: { kind: 'signed', sha256: 'a'.repeat(64), bytes: 100, signature: { status: 'signed', verified: true } },
      assertArtifactUnchanged: () => { fastGuardCalls += 1; },
      timingsMs: { preflightMs: 12, verifyManifestMs: 34, readinessMs: 56, installedMetadataMs: 7, storageAdmissionMs: 89 },
      installed: { bundlePresent: true, uid: 2001001, cpuAbi: 'x86_64' },
      candidateAbi: 'x86_64',
      hdc: '/hdc',
      target: '127.0.0.1:5555',
      hdcRoute: { serverKey: '192.168.1.10:8710', vmLocation: 'remote' },
      readiness: { status: 'PASS' },
      storageAdmission: { status: 'READY' },
    }),
    fail: msg => { throw new Error(msg); },
    writeJson: (path, obj) => { if (path.endsWith('.json') && obj.name === 'reader-harmonyos-deployment-receipt') receipt = obj; },
    fileRecord: () => { fileRecordCalls += 1; return { sha256: 'a'.repeat(64), bytes: 100 }; },
    revalidateStorageAdmission: () => ({ status: 'PASS' }),
    runTargetHdc: (_hdc, _target, _srv, argv) => argv.includes('install')
      ? { status: 0, stdout: 'install bundle successfully' }
      : { status: 0, stdout: 'start ability successfully' },
    installedMetadata: () => ({ bundlePresent: true, uid: 2001001, cpuAbi: 'x86_64' }),
    assertInstalledDeploymentIdentity: () => {},
    recordInstalledStorageCandidate: () => ({ status: 'PASS' }),
    BUNDLE_NAME: 'io.reader.minliny',
    hdcRouteEvidence: route => ({ hdcServer: route.serverKey, vmLocation: route.vmLocation }),
    timestampId: () => 'ts1',
    rmSync: () => {},
    releaseStorageAdmission: () => {},
    join,
    resolve: (dir, file) => `${dir}/${file}`,
    console: { log: value => { logged = JSON.parse(value); } },
  };
  const install = new Function(...Object.keys(ports), `return (${source.slice(start).replace(/^export\s+/, '')});`)(...Object.values(ports));
  install(new Map([['--target', '127.0.0.1:5555'], ['--target-kind', 'vm']]));
    assert.equal(fastGuardCalls, 1);
  assert.equal(fileRecordCalls, 0);
  for (const key of ['preflightMs', 'verifyManifestMs', 'readinessMs', 'installedMetadataMs',
      'storageAdmissionMs', 'dataRecheckMs', 'hdcInstallMs', 'postInstallMs', 'launchMs', 'startupVerifyMs', 'totalMs']) {
    assert.equal(Number.isFinite(receipt.timingsMs[key]), true, `missing ${key}`);
    assert.equal(Number.isFinite(logged.timingsMs[key]), true, `missing logged ${key}`);
  }
});

test('installDeployment runs default device-self-admission without external DB pull', () => {
  const source = readFileSync(new URL('../hap-pipeline/deploy-and-verify.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('export function installDeployment(') >= 0
    ? source.indexOf('export function installDeployment(')
    : source.indexOf('function installDeployment(');
  assert.ok(start >= 0);
  let receipt;
  let released = 0;
  let revalidated = 0;
  let verifyStartupCalls = 0;
  const ports = {
    requiredOption: (map, key) => map.get(key),
    targetReference: () => 'ref123',
    LOCK_ROOT: tmpdir(),
    acquireLock: () => {},
    resolveDeployment: () => ({
      route: { allowed: true },
      backupStorage: false,
      verified: { directory: '/tmp/run', manifest: { runId: 'run-2', expectedVersion: null } },
      targetKind: 'vm',
      targetRef: 'ref123',
      artifactPath: '/tmp/run/entry-default-signed.hap',
      artifact: { kind: 'signed', sha256: 'a'.repeat(64), bytes: 100,
        embeddedCoreNapi: { sha256: 'b'.repeat(64) },
        storageCapability: { coreBuildId: 'c'.repeat(64) },
        signature: { status: 'signed', verified: true } },
      assertArtifactUnchanged: () => {},
      timingsMs: { preflightMs: 1, verifyManifestMs: 2, readinessMs: 3, installedMetadataMs: 4, storageAdmissionMs: 0 },
      installed: { bundlePresent: true, uid: 20020064, cpuAbi: 'x86_64' },
      candidateAbi: 'x86_64',
      hdc: '/hdc',
      target: '127.0.0.1:5555',
      hdcRoute: { serverKey: '127.0.0.1:8710', vmLocation: 'local' },
      readiness: { status: 'PASS' },
      storageAdmission: undefined,
      runHdc: () => ({ status: 0, stdout: '' }),
    }),
    fail: msg => { throw new Error(msg); },
    writeJson: (path, obj) => { if (path.endsWith('.json') && obj.name === 'reader-harmonyos-deployment-receipt') receipt = obj; },
    fileRecord: () => ({ sha256: 'a'.repeat(64), bytes: 100 }),
    revalidateStorageAdmission: () => { revalidated += 1; return { status: 'PASS' }; },
    verifyDeviceStartupAdmission: ({ expectedCoreBuildId }) => {
      verifyStartupCalls += 1;
      assert.equal(expectedCoreBuildId, 'c'.repeat(64));
      return { status: 'PASS', pid: 4321, bootstrapIdentityMatched: true, sqliteUserVersion: 47, runtimePublished: true, elapsedMs: 120 };
    },
    runTargetHdc: (_hdc, _target, _srv, argv) => argv.includes('install')
      ? { status: 0, stdout: 'install bundle successfully' }
      : { status: 0, stdout: 'start ability successfully' },
    installedMetadata: () => ({ bundlePresent: true, uid: 20020064, cpuAbi: 'x86_64' }),
    assertInstalledDeploymentIdentity: () => {},
    recordInstalledStorageCandidate: () => ({ status: 'PASS' }),
    BUNDLE_NAME: 'io.reader.minliny',
    hdcRouteEvidence: route => ({ hdcServer: route.serverKey, vmLocation: route.vmLocation }),
    timestampId: () => 'ts2',
    rmSync: () => {},
    releaseStorageAdmission: () => { released += 1; },
    join,
    resolve: (dir, file) => `${dir}/${file}`,
    console: { log: () => {} },
  };
  const body = source.slice(start).replace(/^export\s+/, '');
  const install = new Function(...Object.keys(ports), `return (${body});`)(...Object.values(ports));
  install(new Map([['--target', '127.0.0.1:5555'], ['--target-kind', 'vm']]));
  assert.equal(revalidated, 0);
  assert.equal(released, 0);
  assert.equal(verifyStartupCalls, 1);
  assert.equal(receipt.storageAdmission.mode, 'device-self-admission');
  assert.equal(receipt.storageAdmission.status, 'PASS');
  assert.equal(receipt.dataRecheck.mode, 'device-self-admission');
  assert.equal(receipt.timingsMs.storageAdmissionMs, 0);
  assert.equal(Number.isFinite(receipt.timingsMs.startupVerifyMs), true);
});

test('targetReadiness uses 250ms wait for steady local VM and preserves 2000ms wait for guest-only or cold VM', () => {
  const vmLogDir = mkdtempSync(join(tmpdir(), 'reader-steady-vm-log-'));
  try {
    const vmLog = join(vmLogDir, 'Emulator.log');
    writeFileSync(vmLog, 'booting...\nGuest OS Boot Completed!!\nsteady\n', 'utf8');
    const steadyBatches = [];
    const responses = {
      'param get bootevent.boot.completed': 'true',
      'cat /proc/sys/kernel/random/boot_id': '11111111-2222-4333-8444-555555555555',
      'pidof com.ohos.sceneboard': '4321',
      'cat /proc/uptime': '125.4 98.1',
    };
    const steadyStarted = Date.now();
    const steadyResult = targetReadiness({
      targetKind: 'vm',
      vmLog,
      query: () => { throw new Error('expected queryBatch'); },
      queryBatch: commands => {
        steadyBatches.push(commands);
        return commands.map(command => responses[command]);
      },
    });
    const steadyElapsed = Date.now() - steadyStarted;
    assert.equal(steadyResult.status, 'PASS');
    assert.equal(steadyBatches.length, 2);
    assert.ok(steadyElapsed < 1000, `expected steady local VM readiness < 1000ms, got ${steadyElapsed}ms`);

    // Cold local VM (uptime < 60) must keep the 2000ms observation wait.
    let coldTick = 2_000_000;
    const coldStarted = Date.now();
    const coldResult = targetReadiness({
      targetKind: 'vm',
      vmLog,
      query: () => { throw new Error('expected queryBatch'); },
      queryBatch: commands => commands.map(command =>
        command === 'cat /proc/uptime' ? '15.0 10.0' : responses[command]),
      monotonicNow: () => (Date.now() - coldStarted) + coldTick,
    });
    const coldElapsed = Date.now() - coldStarted;
    assert.equal(coldResult.status, 'PASS');
    assert.ok(coldElapsed >= 1900, `expected cold VM readiness >= 1900ms, got ${coldElapsed}ms`);
  } finally {
    rmSync(vmLogDir, { recursive: true, force: true });
  }
});
