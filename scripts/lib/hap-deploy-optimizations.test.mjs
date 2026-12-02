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
  const start = source.indexOf('function installDeployment(');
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
  const install = new Function(...Object.keys(ports), `return (${source.slice(start)});`)(...Object.values(ports));
  install(new Map([['--target', '127.0.0.1:5555'], ['--target-kind', 'vm']]));
  assert.equal(fastGuardCalls, 1);
  assert.equal(fileRecordCalls, 0);
  for (const key of ['preflightMs', 'verifyManifestMs', 'readinessMs', 'installedMetadataMs',
      'storageAdmissionMs', 'dataRecheckMs', 'hdcInstallMs', 'postInstallMs', 'launchMs', 'totalMs']) {
    assert.equal(Number.isFinite(receipt.timingsMs[key]), true, `missing ${key}`);
    assert.equal(Number.isFinite(logged.timingsMs[key]), true, `missing logged ${key}`);
  }
});
