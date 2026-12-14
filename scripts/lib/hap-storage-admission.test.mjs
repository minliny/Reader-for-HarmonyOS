import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveReaderCoreRoot } from './workspace-repositories.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  deploymentSigningRoute,
  assertInstalledDeploymentIdentity,
  hdcRouteEvidence,
  resolveHdcServer,
} from '../hap-pipeline.mjs';
import {
  installDeployment,
  resolveDeployment,
  verifyDeviceStartupAdmission,
} from '../hap-pipeline/deploy-and-verify.mjs';
import { embeddedStorageCompatibility } from './hap-storage-admission.mjs';
import {
  collectStorageAdmission,
  installedStorageIdentity,
  releaseStorageAdmission,
  revalidateStorageAdmission,
  storageAdmissionAllowed,
} from './storage-deployment-admission.mjs';
import { collectStorageDeviceEvidence } from './storage-device-evidence.mjs';
import { readinessQueryOutput } from './hap-delivery-evidence.mjs';

const bundleName = 'io.reader.minliny';
const uid = 20020064;
const hash = 'a'.repeat(64);
const compatible = { sqliteMaxUserVersion: 47, sqliteStorageSourceSha256: hash };
const requiredOption = (options, key) => { assert.ok(options.has(key)); return options.get(key); };
const fail = message => { throw new Error(message); };

test('only one complete compiled marker establishes candidate storage compatibility', () => {
  const marker = Buffer.from(`READER_SQLITE_COMPAT_V1:47:${hash}\0`);
  assert.deepEqual(embeddedStorageCompatibility(Buffer.concat([Buffer.from([0x7f, 0, 0]), marker])), compatible);
  assert.equal(embeddedStorageCompatibility(Buffer.concat([marker, marker])), null);
  assert.equal(embeddedStorageCompatibility(marker.subarray(0, -1)), null);
  assert.equal(embeddedStorageCompatibility(Buffer.from(`READER_SQLITE_COMPAT_V1:0:${hash}\0`)), null);
});

test('post-install UID and ABI must be established before any launch', () => {
  const before = { bundlePresent: true, uid, cpuAbi: 'x86_64' };
  const after = { ...before, appProvisionType: 'debug', appIdSha256: hash };
  const artifact = { signature: { status: 'signed', verified: true, profileType: 'debug', appIdSha256: hash } };
  const args = { before, after, artifact, candidateAbi: 'x86_64', targetKind: 'vm' };
  assert.doesNotThrow(() => assertInstalledDeploymentIdentity(args));
  for (const badUid of [undefined, null, uid + 1, 0]) {
    assert.throws(() => assertInstalledDeploymentIdentity({ ...args, after: { ...after, uid: badUid } }), /UID/);
  }
  assert.throws(() => assertInstalledDeploymentIdentity({ ...args, before: { ...before, uid: undefined } }), /UID/);
  assert.throws(() => assertInstalledDeploymentIdentity({ ...args, after: { ...after, cpuAbi: 'arm64-v8a' } }), /ABI/);
  assert.throws(() => assertInstalledDeploymentIdentity({ ...args, after: { ...after, appIdSha256: 'b'.repeat(64) } }), /signing identity/);
  assert.throws(() => assertInstalledDeploymentIdentity({ ...args, expectedVersion: { versionName: '0.2.0', versionCode: 1000000 } }), /system version/);
});

test('actual deployment resolution never reads live headers or logs and revalidates the bound source', () => {
  const contractBytes = readFileSync(resolve(resolveReaderCoreRoot(), 'storage/storage-contract.v1.json'));
  const candidateSha256 = '1'.repeat(64), nativeSha256 = '2'.repeat(64);
  const artifact = {
    kind: 'signed',
    sha256: candidateSha256,
    path: 'signed.hap',
    embeddedCoreNapi: { sha256: nativeSha256 },
    storageCapability: {
      hapSha256: candidateSha256,
      nativeSha256,
      coreBuildId: '3'.repeat(64),
      coreInputFingerprint: '4'.repeat(64),
      contract: JSON.parse(contractBytes),
      contractSha256: createHash('sha256').update(contractBytes).digest('hex'),
    },
    signature: { status: 'signed', verified: true, profileType: 'debug', appIdSha256: hash },
  };
  let installed = {
    bundlePresent: true,
    uid,
    cpuAbi: 'x86_64',
    updateTime: 1794210000000,
    appProvisionType: 'debug',
    appIdSha256: hash,
  };
  const target = 'synthetic-target', serverKey = '192.168.1.10:8710';
  const readiness = { status: 'PASS', bootIdSha256: '1'.repeat(64) };
  let layout = {
    schemaVersion: 47,
    layoutId: 'reader-sqlite-47-remote',
    schemaCookie: 452,
    schemaFingerprint: '78ec3da13ad542c869b6825e4c008ddffe8310edf0fc268ceb80f0e42203d28b',
    dataFormatGeneration: 1,
    directoryPolicyId: 'reader-directory-visible-content-v2',
    syncEpochOwner: 'none',
  };
  let databaseSha256 = 'd'.repeat(64);
  let collections = 0, rechecks = 0, releases = 0, metadataReads = 0, transportQueries = 0, manifestAbi = 'x86_64';
  const options = new Map([
    ['--manifest', '/synthetic/manifest.json'],
    ['--artifact', 'signed'],
    ['--target', target],
    ['--target-kind', 'vm'],
    ['--vm-location', 'remote'],
  ]);
  const collect = context => {
    collections++;
    assert.equal(context.target, target);
    assert.equal(context.serverKey, serverKey);
    assert.equal(context.vmLocation, 'remote');
    assert.equal(context.noLaunch, options.get('--no-launch') === true);
    assert.equal(context.candidate, artifact.storageCapability);
    const binding = {
      target,
      serverKey,
      bootIdSha256: readiness.bootIdSha256,
      bundleName,
      installedIdentitySha256: installedStorageIdentity(context.installed),
    };
    const facts = () => ({
      binding,
      barrier: {
        kind: 'stopped-application-uid-and-frozen-files',
        held: context.mode === 'install',
        tokenSha256: hash,
      },
      snapshot: {
        databaseSha256,
        walSha256: 'e'.repeat(64),
        manifestSha256: '8'.repeat(64),
        backupReceiptSha256: '9'.repeat(64),
      },
      layout,
      requiresMigration: false,
      explicitMigration: null,
    });
    return {
      facts: facts(),
      revalidate: () => {
        rechecks++;
        assert.deepEqual(context.observeReadiness(), readiness);
        return { ...facts(), binding: { ...binding, installedIdentitySha256: installedStorageIdentity(context.observeInstalled()) } };
      },
      release: () => { releases++; },
    };
  };
  const ports = {
    requiredOption,
    fail,
    verifyManifest: () => ({ artifacts: [artifact], directory: '/synthetic', manifest: { abi: manifestAbi } }),
    resolve,
    hdcBinary: () => '/synthetic/hdc',
    captureFileIdentity: () => ({ sha256: artifact.sha256, bytes: artifact.bytes, key: 'synthetic' }),
    matchesFileIdentity: () => true,
    assertTargetConnected: (hdc, actualTarget, actualServer) => {
      assert.deepEqual([hdc, actualTarget, actualServer], ['/synthetic/hdc', target, serverKey]);
    },
    runTargetHdc: () => { transportQueries++; throw new Error('no direct header or log queries'); },
    BUNDLE_NAME: bundleName,
    process: { env: {} },
    resolveHdcServer,
    targetReadiness: () => readiness,
    readinessQueryOutput,
    option: (o, key) => o.get(key),
    installedMetadata: () => { metadataReads++; return structuredClone(installed); },
    deploymentSigningRoute,
    installedStorageIdentity,
    storageAdmissionAllowed,
    collectStorageDeviceEvidence,
    targetReference: () => '0123456789ab',
    collectStorageAdmission: (context, collector) => {
      assert.equal(collector, collectStorageDeviceEvidence);
      return collectStorageAdmission(context, collect);
    },
  };
  const resolveActual = (opts, mode) => resolveDeployment(opts, mode, ports);
  const inspected = resolveActual(options);
  assert.equal(inspected.route.allowed, true, inspected.route.reason);
  assert.equal(inspected.storageAdmission.status, 'OBSERVED');
  assert.throws(() => revalidateStorageAdmission(inspected.storageAdmission), /untrusted/);
  releaseStorageAdmission(inspected.storageAdmission);

  // Default install without --backup-storage skips external host DB pull.
  const defaultInstall = resolveActual(options, 'install');
  assert.equal(defaultInstall.route.allowed, true, defaultInstall.route.reason);
  assert.equal(defaultInstall.storageAdmission, undefined);
  assert.equal(defaultInstall.backupStorage, false);
  assert.equal(collections, 1);

  options.set('--backup-storage', true);
  options.set('--storage-transition', '/synthetic/proof.json');
  assert.throws(() => resolveActual(options, 'install'), /requires live storage admission/);
  assert.equal(collections, 1);
  assert.equal(metadataReads, 2);
  options.delete('--storage-transition');

  const admitted = resolveActual(options, 'install');
  assert.equal(admitted.route.allowed, true);
  assert.equal(admitted.storageAdmission.status, 'READY');
  assert.deepEqual(admitted.storageAdmission.storageLayout, layout);
  assert.equal(revalidateStorageAdmission(admitted.storageAdmission).status, 'PASS');
  releaseStorageAdmission(admitted.storageAdmission);

  const changedFiles = resolveActual(options, 'install').storageAdmission;
  databaseSha256 = '9'.repeat(64);
  assert.throws(() => revalidateStorageAdmission(changedFiles), /storage facts changed/);
  releaseStorageAdmission(changedFiles);

  const changedIdentity = resolveActual(options, 'install').storageAdmission;
  installed = { ...installed, uid: uid + 1 };
  assert.throws(() => revalidateStorageAdmission(changedIdentity), /installed identity changed/);
  releaseStorageAdmission(changedIdentity);
  assert.equal(rechecks, 3);
  assert.equal(releases, 4);

  manifestAbi = undefined;
  const legacyAbi = resolveActual(options, 'install');
  assert.equal(legacyAbi.candidateAbi, 'arm64-v8a');
  assert.equal(legacyAbi.route.reason, 'installed-abi-or-uid-does-not-match-candidate');
  assert.equal(collections, 4);
  assert.equal(transportQueries, 0);

  manifestAbi = 'x86_64';
  const contract = artifact.storageCapability.contract;
  for (const schemaVersion of [48, 49, 50]) {
    const spec = [...contract.layouts, ...contract.migrations.remoteUpgrade.sourceLayouts]
      .find(candidate => candidate.schemaVersion === schemaVersion);
    assert.ok(spec, `Core contract must declare Library${schemaVersion}`);
    layout = { ...layout, schemaVersion, layoutId: spec.layoutId, schemaFingerprint: spec.schemaProfileSha256 };
    const deployment = resolveActual(options, 'install');
    assert.equal(deployment.route.allowed, true, deployment.route.reason);
    assert.deepEqual(deployment.storageAdmission.storageLayout, layout);
    assert.equal(deployment.storageAdmission.migration, null);
    assert.equal(revalidateStorageAdmission(deployment.storageAdmission).status, 'PASS');
    releaseStorageAdmission(deployment.storageAdmission);
  }
  layout = { ...layout, schemaFingerprint: 'f'.repeat(64) };
  const unrecognized = resolveActual(options, 'install');
  assert.deepEqual(unrecognized.route, {
    allowed: false,
    reason: 'observed storage layout does not match the candidate schema profile',
  });
});

test('actual install checks UID before start and revalidates before writing', () => {
  function invoke({ changedUid = false, noLaunch = false, staleBeforeReplacement = false, failedRecoveryPublication = false } = {}) {
    const calls = [], before = { bundlePresent: true, uid, cpuAbi: 'x86_64' };
    const target = 'synthetic-target', serverKey = '192.168.1.10:8710';
    const artifact = {
      kind: 'signed',
      sha256: '1'.repeat(64),
      bytes: 50,
      signature: { status: 'signed', verified: true, profileType: 'debug', appIdSha256: hash },
    };
    const storageAdmission = Object.freeze({ status: 'READY', candidateSha256: artifact.sha256 });
    const dataRecheck = { status: 'PASS', candidateSha256: artifact.sha256 };
    const storageCandidateBinding = { status: 'CANDIDATE_BOUND', actualNativeIdentity: 'OPEN' };
    const options = new Map([['--target', 'synthetic-target'], ['--target-kind', 'vm']]);
    if (noLaunch) options.set('--no-launch', true);
    const revalidate = () => { calls.push('revalidate'); if (staleBeforeReplacement) throw new Error('stale source'); };
    const resolved = {
      route: { allowed: true },
      artifact,
      installed: before,
      targetKind: 'vm',
      targetRef: 'fake',
      artifactPath: '/synthetic/signed.hap',
      candidateAbi: 'x86_64',
      hdc: '/synthetic/hdc',
      target,
      hdcRoute: { serverKey, vmLocation: 'remote' },
      storageAdmission,
      readiness: { status: 'PASS' },
      verified: { directory: '/synthetic', manifest: { abi: 'x86_64', runId: 'synthetic' } },
    };
    let receipt;
    const ports = {
      requiredOption,
      fail,
      targetReference: () => 'fake',
      LOCK_ROOT: '/synthetic',
      join,
      resolve,
      acquireLock: () => calls.push('lock'),
      resolveDeployment: (_options, mode) => {
        assert.equal(mode, 'install');
        return resolved;
      },
      writeJson: (_path, value) => {
        if (value.name === 'reader-harmonyos-deployment-receipt') {
          calls.push('write-receipt');
          receipt = value;
        }
      },
      fileRecord: path => {
        assert.equal(path, resolved.artifactPath);
        return { sha256: artifact.sha256, bytes: artifact.bytes };
      },
      revalidateStorageAdmission: session => {
        assert.equal(session, storageAdmission);
        revalidate();
        return dataRecheck;
      },
      recordInstalledStorageCandidate: (session, installed) => {
        assert.equal(session, storageAdmission);
        assert.equal(installed.uid, uid);
        calls.push('bind');
        return storageCandidateBinding;
      },
      releaseStorageAdmission: (session, options) => {
        assert.equal(session, storageAdmission);
        calls.push('release');
        if (failedRecoveryPublication && options?.requireRecovery) throw new Error('could not publish retained storage evidence');
      },
      hdcRouteEvidence,
      runTargetHdc: (hdc, actualTarget, serverOrArgs, currentArgs) => {
        assert.deepEqual([hdc, actualTarget], [resolved.hdc, target]);
        assert.equal(serverOrArgs, serverKey);
        const argv = currentArgs;
        if (argv[2] === 'install') {
          assert.deepEqual(argv, ['-t', target, 'install', '-r', resolved.artifactPath]);
          calls.push('install');
          return { status: 0, stdout: 'install bundle successfully' };
        }
        assert.deepEqual(argv, ['-t', target, 'shell', `aa start -a EntryAbility -b ${bundleName} -m entry`]);
        calls.push('start');
        return { status: 0, stdout: 'start ability successfully' };
      },
      installedMetadata: () => ({ ...before, uid: changedUid ? uid + 1 : uid, appProvisionType: 'debug', appIdSha256: hash }),
      deploymentSigningRoute,
      assertInstalledDeploymentIdentity,
      BUNDLE_NAME: bundleName,
      timestampId: () => 'synthetic',
      rmSync: () => calls.push('cleanup'),
      console: { log: () => {} },
    };
    let error;
    try { installDeployment(options, ports); } catch (caught) { error = caught; }
    return { calls, error, receipt, storageAdmission, dataRecheck, storageCandidateBinding };
  }
  const changed = invoke({ changedUid: true });
  assert.match(changed.error?.message ?? '', /UID/);
  assert.deepEqual(changed.calls, ['lock', 'revalidate', 'install', 'release', 'cleanup']);
  const ok = invoke();
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.calls, ['lock', 'revalidate', 'install', 'bind', 'start', 'release', 'write-receipt', 'cleanup', 'cleanup']);
  assert.equal(ok.receipt.storageAdmission, ok.storageAdmission);
  assert.equal(ok.receipt.dataRecheck, ok.dataRecheck);
  assert.equal(ok.receipt.storageCandidateBinding, ok.storageCandidateBinding);
  const publicationFailure = invoke({ failedRecoveryPublication: true });
  assert.match(publicationFailure.error?.message ?? '', /could not publish retained storage evidence/);
  assert.equal(publicationFailure.receipt, undefined);
  assert.deepEqual(publicationFailure.calls, ['lock', 'revalidate', 'install', 'bind', 'start', 'release', 'cleanup']);
  const noLaunch = invoke({ noLaunch: true });
  assert.equal(noLaunch.error, undefined);
  assert.equal(noLaunch.receipt.launch, 'NOT_RUN');
  assert.ok(!noLaunch.calls.includes('start'));
  const stale = invoke({ staleBeforeReplacement: true });
  assert.match(stale.error?.message ?? '', /stale source/);
  assert.deepEqual(stale.calls, ['lock', 'revalidate', 'release', 'cleanup']);
});

test('verifyDeviceStartupAdmission admits matching bootstrap and Core hilog markers and rejects recovery failure', () => {
  const buildId = 'a'.repeat(64);
  const ok = verifyDeviceStartupAdmission({
    target: '127.0.0.1:5555',
    bundleName,
    expectedCoreBuildId: buildId,
    timeoutMs: 1000,
    intervalMs: 10,
    runHdc: args => {
      if (args.at(-1) === `pidof ${bundleName}`) return { status: 0, stdout: '4567\n' };
      return {
        status: 0,
        stdout: [
          `12-03 00:00:01.000  4567  4567 I A005244/Reader: Storage bootstrap identity: ${JSON.stringify({ schemaVersion: 1, buildId, contractSha256: 'b'.repeat(64), coreInputFingerprint: 'c'.repeat(64), matched: true })}`,
          `12-03 00:00:01.050  4567  4567 I A005244/Reader: Core build identity: ${JSON.stringify({ schemaVersion: 1, buildId, sqliteUserVersion: 47 })}`,
          `12-03 00:00:01.060  4567  4567 I A005244/Reader: READER_STARTUP ${JSON.stringify({ stage: 'startup.runtime-published', status: 'ready' })}`,
        ].join('\n'),
      };
    },
  });
  assert.equal(ok.status, 'PASS');
  assert.equal(ok.pid, 4567);
  assert.equal(ok.bootstrapIdentityMatched, true);
  assert.equal(ok.sqliteUserVersion, 47);
  assert.equal(ok.runtimePublished, true);

  assert.throws(() => verifyDeviceStartupAdmission({
    target: '127.0.0.1:5555',
    bundleName,
    expectedCoreBuildId: buildId,
    timeoutMs: 1000,
    intervalMs: 10,
    runHdc: args => {
      if (args.at(-1) === `pidof ${bundleName}`) return { status: 0, stdout: '4568\n' };
      return {
        status: 0,
        stdout: '12-03 00:00:02.000  4568  4568 E A005244/Reader: Core or confirmed restore recovery failed summary=code=INTERNAL category=none cause=native-sqlite-open field=none detail=blocked',
      };
    },
  }), /device startup storage admission failed after install without touching user data/);
});

test('verifyDeviceStartupAdmission accepts physical 3-segment bundle-scoped hilog tags and rejects foreign bundles', () => {
  const buildId = 'a'.repeat(64);
  const ok = verifyDeviceStartupAdmission({
    target: '192.0.2.10:38379',
    bundleName,
    expectedCoreBuildId: buildId,
    timeoutMs: 1000,
    intervalMs: 10,
    runHdc: args => {
      if (args.at(-1) === `pidof ${bundleName}`) return { status: 0, stdout: '1239\n' };
      return {
        status: 0,
        stdout: [
          `12-13 10:49:38.212  1239  1239 I A05244/${bundleName}/Reader: Storage bootstrap identity: ${JSON.stringify({ schemaVersion: 1, buildId, contractSha256: 'b'.repeat(64), coreInputFingerprint: 'c'.repeat(64), matched: true })}`,
          `12-13 10:49:38.306  1239  1239 I A05244/${bundleName}/Reader: Core build identity: ${JSON.stringify({ schemaVersion: 1, buildId, sqliteUserVersion: 50 })}`,
          `12-13 10:49:38.308  1239  1239 I A05244/${bundleName}/Reader: READER_STARTUP ${JSON.stringify({ stage: 'startup.runtime-published', status: 'ready' })}`,
        ].join('\n'),
      };
    },
  });
  assert.equal(ok.status, 'PASS');
  assert.equal(ok.pid, 1239);
  assert.equal(ok.bootstrapIdentityMatched, true);
  assert.equal(ok.sqliteUserVersion, 50);
  assert.equal(ok.runtimePublished, true);

  assert.throws(() => verifyDeviceStartupAdmission({
    target: '192.0.2.10:38379',
    bundleName,
    expectedCoreBuildId: buildId,
    timeoutMs: 1000,
    intervalMs: 10,
    runHdc: args => {
      if (args.at(-1) === `pidof ${bundleName}`) return { status: 0, stdout: '1240\n' };
      return {
        status: 0,
        stdout: `12-13 10:49:39.000  1240  1240 E A05244/${bundleName}/Reader: Core or confirmed restore recovery failed summary=code=INTERNAL`,
      };
    },
  }), /device startup storage admission failed after install without touching user data/);

  assert.throws(() => verifyDeviceStartupAdmission({
    target: '192.0.2.10:38379',
    bundleName,
    expectedCoreBuildId: buildId,
    timeoutMs: 40,
    intervalMs: 5,
    runHdc: args => {
      if (args.at(-1) === `pidof ${bundleName}`) return { status: 0, stdout: '1241\n' };
      return {
        status: 0,
        stdout: [
          `12-13 10:49:38.212  1241  1241 I A05244/com.other.app/Reader: Storage bootstrap identity: ${JSON.stringify({ schemaVersion: 1, buildId, contractSha256: 'b'.repeat(64), coreInputFingerprint: 'c'.repeat(64), matched: true })}`,
          `12-13 10:49:38.306  1241  1241 I A05244/com.other.app/Reader: Core build identity: ${JSON.stringify({ schemaVersion: 1, buildId, sqliteUserVersion: 50 })}`,
          `12-13 10:49:38.308  1241  1241 I A05244/com.other.app/Reader: READER_STARTUP ${JSON.stringify({ stage: 'startup.runtime-published', status: 'ready' })}`,
        ].join('\n'),
      };
    },
  }), /pid=1241, bootstrap=false, core=false, runtimePublished=false/);
});
