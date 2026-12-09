import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  abiStorageIdentityPath,
  parseConnectedTargets,
  resolveStorageBootstrapIdentityPath,
} from '../hap-pipeline.mjs';
import {
  buildDeploymentOutcome,
  capturePreLaunchWatermark,
  installDeployment,
  preverifyManifestAsync,
  resolveManifestPath,
  seedPreverifiedManifest,
  verifyDeviceStartupAdmission,
  verifyManifest,
} from '../hap-pipeline/deploy-and-verify.mjs';
import { APP_IDENTITY_SCHEMA } from './app-build-identity.mjs';
import { assertInstallReceipt } from './hap-mainline-provenance.mjs';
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
      verified: { directory: join(tmpdir(), 'run'), manifest: { runId: 'run-1', expectedVersion: null } },
      targetKind: 'vm',
      targetRef: 'ref123',
      artifactPath: join(tmpdir(), 'run', 'entry-default-signed.hap'),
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
  installDeployment(new Map([['--target', '127.0.0.1:5555'], ['--target-kind', 'vm']]), ports);
  assert.equal(fastGuardCalls, 1);
  assert.equal(fileRecordCalls, 0);
  for (const key of ['preflightMs', 'verifyManifestMs', 'readinessMs', 'installedMetadataMs',
      'storageAdmissionMs', 'dataRecheckMs', 'hdcInstallMs', 'postInstallMs', 'launchMs', 'startupVerifyMs', 'totalMs']) {
    assert.equal(Number.isFinite(receipt.timingsMs[key]), true, `missing ${key}`);
    assert.equal(Number.isFinite(logged.timingsMs[key]), true, `missing logged ${key}`);
  }
});

test('installDeployment runs default device-self-admission without external DB pull and emits receipt accepted by assertInstallReceipt', () => {
  let receipt;
  let released = 0;
  let revalidated = 0;
  let verifyStartupCalls = 0;
  const sig = {
    status: 'signed',
    verified: true,
    certificateSha256: '1'.repeat(64),
    profileType: 'debug',
    appIdSha256: '2'.repeat(64),
    appIdentifierSha256: '3'.repeat(64),
  };
  const appHash = '4'.repeat(64);
  const expectedVersion = {
    schema: APP_IDENTITY_SCHEMA,
    versionName: '1.2.3',
    versionCode: 123,
    channel: 'DEV',
    contentId: appHash.slice(0, 12),
    appContentHash: appHash,
    appBuildId: `1.2.3.DEV.${appHash.slice(0, 12)}`,
  };
  const installedPost = {
    bundlePresent: true,
    bundleName: 'io.reader.minliny',
    uid: 20020064,
    updateTime: 1700000000000,
    cpuAbi: 'x86_64',
    appSignType: 'debug',
    appProvisionType: 'debug',
    appIdSha256: '2'.repeat(64),
    appIdentifierSha256: '3'.repeat(64),
    versionName: '1.2.3',
    versionCode: 123,
    appVersion: expectedVersion,
  };
  const artifact = {
    kind: 'signed',
    sha256: 'a'.repeat(64),
    bytes: 100,
    embeddedCoreNapi: { sha256: 'b'.repeat(64) },
    storageCapability: { coreBuildId: 'c'.repeat(64) },
    signature: sig,
  };
  const ports = {
    requiredOption: (map, key) => map.get(key),
    targetReference: () => 'ref123',
    LOCK_ROOT: tmpdir(),
    acquireLock: () => {},
    resolveDeployment: () => ({
      route: { allowed: true },
      backupStorage: false,
      verified: { directory: join(tmpdir(), 'run'), manifest: { runId: 'run-2', expectedVersion } },
      targetKind: 'vm',
      targetRef: 'ref123',
      artifactPath: join(tmpdir(), 'run', 'entry-default-signed.hap'),
      artifact,
      assertArtifactUnchanged: () => {},
      timingsMs: { preflightMs: 1, verifyManifestMs: 2, readinessMs: 3, installedMetadataMs: 4, storageAdmissionMs: 0 },
      installed: { bundlePresent: true, uid: 20020064, cpuAbi: 'x86_64' },
      candidateAbi: 'x86_64',
      hdc: '/hdc',
      target: '127.0.0.1:5555',
      hdcRoute: { serverKey: '192.168.1.10:8710', vmLocation: 'remote' },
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
    installedMetadata: () => installedPost,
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
  installDeployment(new Map([['--target', '127.0.0.1:5555'], ['--target-kind', 'vm']]), ports);
  assert.equal(revalidated, 0);
  assert.equal(released, 0);
  assert.equal(verifyStartupCalls, 1);
  assert.equal(receipt.dataPolicy, 'preserve');
  assert.equal(receipt.storageAdmission.mode, 'device-self-admission');
  assert.equal(receipt.storageAdmission.status, 'PASS');
  assert.equal(receipt.dataRecheck.mode, 'device-self-admission');
  assert.equal(receipt.runtimeReady, 'PASS');
  assert.equal(receipt.dataPreserved, 'NOT_VERIFIED_EXTERNAL_BACKUP');
  assert.equal(receipt.evidenceBoundary.dataPreserved, 'NOT_VERIFIED_EXTERNAL_BACKUP');
  assert.equal(receipt.timingsMs.storageAdmissionMs, 0);
  assert.equal(Number.isFinite(receipt.timingsMs.startupVerifyMs), true);
  assertInstallReceipt({
    receipt,
    manifest: { runId: 'run-2', expectedVersion },
    artifact,
    observed: {
      targetKind: 'vm',
      targetRef: 'ref123',
      hdcServer: '192.168.1.10:8710',
      vmLocation: 'remote',
      installed: installedPost,
    },
  });
  assert.throws(() => assertInstallReceipt({
    receipt: { ...receipt, install: 'PASS', status: 'FAIL' },
    manifest: { runId: 'run-2', expectedVersion },
    artifact,
    observed: {
      targetKind: 'vm',
      targetRef: 'ref123',
      hdcServer: '192.168.1.10:8710',
      vmLocation: 'remote',
      installed: installedPost,
    },
  }), /does not bind this target and signed HAP/);
});

test('preverify cache and pre-install byte check reject in-place same-size HAP mutations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-same-size-hap-'));
  try {
    const manifestPath = join(dir, 'manifest.json');
    const hapPath = join(dir, 'entry-default-signed.hap');
    const originalHap = Buffer.from('HAP_ORIGINAL_BYTES_001');
    const writeSnapshot = (fileName, files) => {
      const h = createHash('sha256');
      for (const rec of files) {
        h.update(JSON.stringify(rec));
        h.update('\n');
      }
      const fingerprint = h.digest('hex');
      writeFileSync(join(dir, fileName), JSON.stringify({ schemaVersion: 1, fingerprint, files }));
      return { snapshot: fileName, fingerprint, fileCount: files.length };
    };
    const buildInputs = writeSnapshot('source-snapshot.json', [
      { path: 'entry/src/main/ets/pages/Index.ets', type: 'file', bytes: 1, sha256: 'e'.repeat(64) },
    ]);
    const controllerInputs = writeSnapshot('controller-snapshot.json', [
      { path: 'scripts/hap-pipeline.mjs', type: 'file', bytes: 1, sha256: 'f'.repeat(64) },
    ]);
    const workspaceContractInputs = writeSnapshot('workspace-contract-snapshot.json', [
      { path: 'HAP_BUILD_SYSTEM.md', type: 'file', bytes: 1, sha256: 'd'.repeat(64) },
    ]);
    const manifestObj = {
      schemaVersion: 2,
      name: 'reader-harmonyos-hap-run',
      runId: 'run-same-size',
      buildClass: 'iteration',
      abi: 'x86_64',
      source: { buildInputs },
      gates: { controllerInputs, workspaceContractInputs, harmonyContracts: 'PASS' },
      artifacts: [{ kind: 'signed', path: 'entry-default-signed.hap', bytes: originalHap.length, sha256: createHash('sha256').update(originalHap).digest('hex') }],
    };
    writeFileSync(hapPath, originalHap);
    writeFileSync(manifestPath, JSON.stringify(manifestObj));

    const verified = {
      directory: dir,
      manifest: manifestObj,
      artifacts: [{ kind: 'signed', path: 'entry-default-signed.hap', bytes: originalHap.length, sha256: manifestObj.artifacts[0].sha256 }],
    };
    seedPreverifiedManifest(manifestPath, verified);

    // Cache hit works when neither manifest nor HAP changed.
    let inspectorCalls = 0;
    const cachedHit = await preverifyManifestAsync(manifestPath, async () => {
      inspectorCalls += 1;
      throw new Error('inspector should not run on cache hit');
    });
    assert.equal(cachedHit, verified);
    assert.equal(inspectorCalls, 0);

    // Re-seed and overwrite HAP in place with exact same byte length.
    seedPreverifiedManifest(manifestPath, verified);
    const mutatedHap = Buffer.from('HAP_MUTATED__BYTES_002');
    assert.equal(mutatedHap.length, originalHap.length);
    writeFileSync(hapPath, mutatedHap);

    await assert.rejects(
      () => preverifyManifestAsync(manifestPath, async () => {
        inspectorCalls += 1;
        throw new Error('cache bypassed after same-size HAP overwrite');
      }),
      /cache bypassed after same-size HAP overwrite/,
    );
    assert.equal(inspectorCalls, 1);

    // Sync verifyManifest must also reject cached hit after same-size manifest overwrite.
    writeFileSync(hapPath, originalHap);
    seedPreverifiedManifest(manifestPath, verified);
    const originalManifestBytes = readFileSync(manifestPath, 'utf8');
    const mutatedManifestBytes = originalManifestBytes.replace('run-same-size', 'run-same-mut8');
    assert.equal(Buffer.byteLength(mutatedManifestBytes), Buffer.byteLength(originalManifestBytes));
    writeFileSync(manifestPath, mutatedManifestBytes);
    assert.throws(
      () => verifyManifest(manifestPath, () => {
        throw new Error('sync verifyManifest bypassed stale cache');
      }),
      /sync verifyManifest bypassed stale cache/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyDeviceStartupAdmission requires bootstrap, core identity, and runtimePublished from the same PID', () => {
  const buildId = 'a'.repeat(64);
  const bootstrapLine = pid => `12-03 00:00:01.000  ${pid}  ${pid} I A005244/Reader: Storage bootstrap identity: ${JSON.stringify({ schemaVersion: 1, buildId, contractSha256: 'b'.repeat(64), coreInputFingerprint: 'c'.repeat(64), matched: true })}`;
  const coreLine = pid => `12-03 00:00:01.050  ${pid}  ${pid} I A005244/Reader: Core build identity: ${JSON.stringify({ schemaVersion: 1, buildId, sqliteUserVersion: 48 })}`;
  const readyLine = pid => `12-03 00:00:01.060  ${pid}  ${pid} I A005244/Reader: READER_STARTUP ${JSON.stringify({ stage: 'startup.runtime-published', status: 'ready' })}`;

  // Split across Process A (1001) and Process B (1002): must NOT merge into PASS.
  let poll = 0;
  assert.throws(() => verifyDeviceStartupAdmission({
    target: '127.0.0.1:5555',
    expectedCoreBuildId: buildId,
    timeoutMs: 40,
    intervalMs: 5,
    runHdc: args => {
      const cmd = args.at(-1);
      if (cmd.startsWith('pidof ')) {
        poll += 1;
        return { status: 0, stdout: poll === 1 ? '1001\n' : '1002\n' };
      }
      if (cmd.includes('-P 1001')) return { status: 0, stdout: bootstrapLine(1001) };
      return { status: 0, stdout: `${coreLine(1002)}\n${readyLine(1002)}` };
    },
  }), /pid=1002, bootstrap=false, core=true, runtimePublished=true/);

  // Same PID missing runtimePublished must NOT PASS.
  assert.throws(() => verifyDeviceStartupAdmission({
    target: '127.0.0.1:5555',
    expectedCoreBuildId: buildId,
    timeoutMs: 30,
    intervalMs: 5,
    runHdc: args => args.at(-1).startsWith('pidof ')
      ? { status: 0, stdout: '2001\n' }
      : { status: 0, stdout: `${bootstrapLine(2001)}\n${coreLine(2001)}` },
  }), /pid=2001, bootstrap=true, core=true, runtimePublished=false/);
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

test('preverifyManifestAsync and verifyManifest detect companion file tampering even when manifest.json and HAP bytes are unchanged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-companion-cache-test-'));
  try {
    const hapPath = join(dir, 'entry-default-signed.hap');
    const manifestPath = join(dir, 'manifest.json');
    const initialHap = Buffer.from('HAP-PAYLOAD-AAA');
    const writeSnapshot = (fileName, files) => {
      const h = createHash('sha256');
      for (const rec of files) {
        h.update(JSON.stringify(rec));
        h.update('\n');
      }
      const fingerprint = h.digest('hex');
      writeFileSync(join(dir, fileName), JSON.stringify({ schemaVersion: 1, fingerprint, files }));
      return { snapshot: fileName, fingerprint, fileCount: files.length };
    };
    const writeFileWithDigest = (relPath, text) => {
      const full = join(dir, relPath);
      mkdirSync(join(full, '..'), { recursive: true });
      const buf = Buffer.from(text, 'utf8');
      writeFileSync(full, buf);
      return { path: relPath, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
    };
    const storageContract = writeFileWithDigest('iteration-storage-contract.v1.json', '{"contract":"A"}\n');
    const hapSha = createHash('sha256').update(initialHap).digest('hex');
    const vendoredNativeSha = '9'.repeat(64);
    const embeddedNativeSha = '8'.repeat(64);
    const provInput = writeFileWithDigest(
      'iteration-entry-default-signed-provenance.json',
      JSON.stringify({
        name: 'reader-harmonyos-build-provenance',
        abi: 'x86_64',
        core: { buildIdentity: { rustProfile: 'release' }, buildEvidence: { values: { ohos_arch: 'x86_64', target: 'x86_64-unknown-linux-ohos' } } },
        hap: { path: 'entry-default-signed.hap', sha256: hapSha, embeddedNative: { path: 'libs/x86_64/libreader_core_napi.so', sha256: embeddedNativeSha } },
        napi: { nativeInput: { sha256: vendoredNativeSha } },
      }),
    );
    const moduleProfile = writeFileWithDigest(
      'module-build-profile.json',
      JSON.stringify({ buildOption: { externalNativeOptions: { abiFilters: ['x86_64'] } } }),
    );
    const initialSelection = '{"schemaVersion":1,"source":["test-a.mjs"],"integration":[],"pending":[]}\n';
    const selectionRec = writeFileWithDigest('contracts/selection.json', initialSelection);
    const testALogRec = writeFileWithDigest('contracts/logs/test-a.mjs.log', 'PASS test-a\n');
    const buildInputs = writeSnapshot('source-snapshot.json', [
      { path: 'entry/src/main/ets/pages/Index.ets', type: 'file', bytes: 1, sha256: 'e'.repeat(64) },
    ]);
    const controllerInputs = writeSnapshot('controller-snapshot.json', [
      { path: 'scripts/hap-pipeline.mjs', type: 'file', bytes: 1, sha256: 'f'.repeat(64) },
      { path: 'tools/test-a.mjs', type: 'file', bytes: 1, sha256: '6'.repeat(64) },
      { path: 'tools/hap-contract-evidence-policy.json', type: 'file', bytes: 1, sha256: '7'.repeat(64) },
      { path: 'tools/contract-test-tiers.json', type: 'file', bytes: selectionRec.bytes, sha256: selectionRec.sha256 },
    ]);
    const workspaceContractInputs = writeSnapshot('workspace-contract-snapshot.json', [
      { path: 'HAP_BUILD_SYSTEM.md', type: 'file', bytes: 1, sha256: 'd'.repeat(64) },
    ]);
    const contractToolchainInputs = writeSnapshot('contract-toolchain-snapshot.json', []);
    const contractsEvidence = writeFileWithDigest(
      'contracts/results.json',
      JSON.stringify({
        schemaVersion: 1,
        name: 'reader-harmony-contract-results',
        tier: 'full',
        scope: 'full',
        workers: 1,
        timeoutMs: 1000,
        killGraceMs: 100,
        cancelled: false,
        treeSettled: true,
        treeRecoveryBlocked: false,
        scopeExpired: false,
        unrun: [],
        millisecondsTotal: 1,
        pipelineGateMilliseconds: 1,
        scopeTimeoutMs: null,
        selected: ['test-a.mjs'],
        omitted: [],
        inventory: ['test-a.mjs'],
        inputs: { source: buildInputs, controller: controllerInputs, workspace: workspaceContractInputs, toolchain: contractToolchainInputs },
        selection: selectionRec,
        results: [{
          name: 'test-a.mjs',
          treeSettled: true,
          status: 0,
          signal: null,
          error: null,
          timedOut: false,
          scopeTimedOut: false,
          termination: [],
          milliseconds: 1,
          wallMilliseconds: 1,
          log: testALogRec,
        }],
      }),
    );
    const manifestObj = {
      schemaVersion: 2,
      name: 'reader-harmonyos-hap-run',
      runId: 'run-companion-1',
      buildClass: 'iteration',
      acceptanceEligible: false,
      abi: 'x86_64',
      source: { buildInputs, vendoredCoreNapi: { path: 'entry/libs/x86_64/libreader_core_napi.so', sha256: vendoredNativeSha } },
      effectiveModuleProfile: moduleProfile,
      nativeProvenance: ['iteration-entry-default-signed-provenance.json'],
      nativeProvenanceInputs: [provInput],
      gates: {
        controllerInputs,
        workspaceContractInputs,
        contractToolchainInputs,
        harmonyContracts: 'PASS',
        contracts: {
          scope: 'full',
          selectedStatus: 'PASS',
          fullSuite: 'PASS',
          inventoryCount: 1,
          selected: ['test-a.mjs'],
          omitted: [],
          evidence: contractsEvidence,
        },
      },
      artifacts: [{
        kind: 'signed',
        path: 'entry-default-signed.hap',
        bytes: initialHap.length,
        sha256: hapSha,
        storageContract,
      }],
    };
    writeFileSync(hapPath, initialHap);
    writeFileSync(manifestPath, JSON.stringify(manifestObj));

    let inspectCalls = 0;
    const cachedVerified = {
      path: manifestPath,
      directory: dir,
      manifest: manifestObj,
      artifacts: manifestObj.artifacts,
    };
    seedPreverifiedManifest(manifestPath, cachedVerified);

    const hit = await preverifyManifestAsync(manifestPath, async () => {
      inspectCalls += 1;
      throw new Error('should not inspect untouched companion');
    });
    assert.equal(hit.manifest.runId, 'run-companion-1');
    assert.equal(inspectCalls, 0);

    // Mutate contracts/selection.json in place (same byte length): preverifyManifestAsync cache must miss!
    writeFileSync(join(dir, 'contracts/selection.json'), '{"schemaVersion":1,"source":["test-b.mjs"],"integration":[],"pending":[]}\n');
    await assert.rejects(
      () => preverifyManifestAsync(manifestPath, async () => {
        inspectCalls += 1;
        throw new Error('inspector-called-after-selection-tamper');
      }),
      /contract evidence file identity mismatch/,
    );

    // Restore selection.json, re-seed, and mutate nativeProvenanceInputs in place (same byte length): cache must miss!
    writeFileSync(join(dir, 'contracts/selection.json'), initialSelection);
    seedPreverifiedManifest(manifestPath, cachedVerified);
    writeFileSync(join(dir, 'iteration-entry-default-signed-provenance.json'), Buffer.from(readFileSync(join(dir, 'iteration-entry-default-signed-provenance.json'), 'utf8').replace('"x86_64"', '"arm64a"')));
    await assert.rejects(
      () => preverifyManifestAsync(manifestPath, async () => {
        throw new Error('inspector-called-after-provenance-tamper');
      }),
      /inspector-called-after-provenance-tamper/,
    );

    // Restore provenance, re-seed, and mutate storageContract in place (same byte length): cache must miss and reach inspector!
    writeFileSync(join(dir, 'iteration-entry-default-signed-provenance.json'), JSON.stringify({
      name: 'reader-harmonyos-build-provenance',
      abi: 'x86_64',
      core: { buildIdentity: { rustProfile: 'release' }, buildEvidence: { values: { ohos_arch: 'x86_64', target: 'x86_64-unknown-linux-ohos' } } },
      hap: { path: 'entry-default-signed.hap', sha256: hapSha, embeddedNative: { path: 'libs/x86_64/libreader_core_napi.so', sha256: embeddedNativeSha } },
      napi: { nativeInput: { sha256: vendoredNativeSha } },
    }));
    seedPreverifiedManifest(manifestPath, cachedVerified);
    writeFileSync(join(dir, 'iteration-storage-contract.v1.json'), '{"contract":"B"}\n');
    await assert.rejects(
      () => preverifyManifestAsync(manifestPath, async () => {
        throw new Error('inspector-called-after-storage-contract-tamper');
      }),
      /inspector-called-after-storage-contract-tamper/,
    );

    // Restore storageContract, re-seed, and mutate companion source-snapshot.json in place (true same byte length): cache must invalidate!
    writeFileSync(join(dir, 'iteration-storage-contract.v1.json'), '{"contract":"A"}\n');
    seedPreverifiedManifest(manifestPath, cachedVerified);
    const snapshotBefore = readFileSync(join(dir, 'source-snapshot.json'), 'utf8');
    const snapshotTampered = snapshotBefore.replace('e'.repeat(64), '9'.repeat(64));
    assert.equal(Buffer.byteLength(snapshotTampered), Buffer.byteLength(snapshotBefore));
    writeFileSync(join(dir, 'source-snapshot.json'), snapshotTampered);
    await assert.rejects(
      () => preverifyManifestAsync(manifestPath, async () => {
        throw new Error('inspector-unexpectedly-called');
      }),
      /source snapshot identity mismatch/,
    );

    // R02 TOCTOU: if manifest.json changes in place while async inspector is pending, preverifyManifestAsync
    // must NOT bind the mutated manifest identity to the old verified result in cache.
    writeFileSync(join(dir, 'source-snapshot.json'), snapshotBefore);
    const { storageContract: _omittedStorageContract, ...artifactBase } = manifestObj.artifacts[0];
    const tamperManifestObj = {
      ...manifestObj,
      artifacts: [{
        ...artifactBase,
        embeddedCoreNapi: { path: 'libs/x86_64/libreader_core_napi.so', sha256: embeddedNativeSha },
      }],
    };
    const manifestBeforeTamper = JSON.stringify(tamperManifestObj);
    const manifestDuringInspect = manifestBeforeTamper.replace('run-companion-1', 'run-companion-2');
    assert.equal(Buffer.byteLength(manifestDuringInspect), Buffer.byteLength(manifestBeforeTamper));
    writeFileSync(manifestPath, manifestBeforeTamper);
    let tamperCalls = 0;
    const staleResult = await preverifyManifestAsync(manifestPath, async (artifactPath, kind, relPath, reqRes, abi) => {
      tamperCalls += 1;
      if (tamperCalls === 1) {
        writeFileSync(manifestPath, manifestDuringInspect);
      }
      return {
        kind,
        path: relPath,
        bytes: initialHap.length,
        sha256: hapSha,
        abi,
        embeddedCoreNapi: { path: 'libs/x86_64/libreader_core_napi.so', sha256: embeddedNativeSha },
        requiredResources: reqRes,
      };
    });
    assert.equal(staleResult.manifest.runId, 'run-companion-1');
    const refreshed = await preverifyManifestAsync(manifestPath, async (artifactPath, kind, relPath, reqRes, abi) => {
      tamperCalls += 1;
      return {
        kind,
        path: relPath,
        bytes: initialHap.length,
        sha256: hapSha,
        abi,
        embeddedCoreNapi: { path: 'libs/x86_64/libreader_core_napi.so', sha256: embeddedNativeSha },
        requiredResources: reqRes,
      };
    });
    assert.equal(tamperCalls, 2);
    assert.equal(refreshed.manifest.runId, 'run-companion-2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('capturePreLaunchWatermark fails closed on hilog error and verifyDeviceStartupAdmission blocks stale markers on surviving or recycled PIDs', () => {
  const buildId = 'd'.repeat(64);
  const pid = 3001;
  const bootstrapLine = `12-03 00:00:01.000  ${pid}  ${pid} I A005244/Reader: Storage bootstrap identity: ${JSON.stringify({ schemaVersion: 1, buildId, matched: true })}`;
  const coreLine = `12-03 00:00:01.050  ${pid}  ${pid} I A005244/Reader: Core build identity: ${JSON.stringify({ schemaVersion: 1, buildId, sqliteUserVersion: 48 })}`;
  const readyLine = `12-03 00:00:01.060  ${pid}  ${pid} I A005244/Reader: READER_STARTUP ${JSON.stringify({ stage: 'startup.runtime-published', status: 'ready' })}`;
  const preLaunchLogs = `${bootstrapLine}\n${coreLine}\n${readyLine}\n`;

  // Fail closed when hilog fails instead of returning an empty watermark.
  assert.throws(() => capturePreLaunchWatermark({
    target: '127.0.0.1:5555',
    runHdc: () => ({ status: 1, stdout: '', stderr: 'hilog failed' }),
  }), /Failed to capture pre-launch hilog watermark/);

  const watermark = capturePreLaunchWatermark({
    target: '127.0.0.1:5555',
    runHdc: () => ({ status: 0, stdout: preLaunchLogs }),
  });

  // Only pre-launch logs exist -> must time out and FAIL (works identically for surviving and killed-then-recycled PIDs).
  assert.throws(() => verifyDeviceStartupAdmission({
    target: '127.0.0.1:5555',
    expectedCoreBuildId: buildId,
    timeoutMs: 30,
    intervalMs: 5,
    priorLogLineCounts: watermark.priorLogLineCounts,
    runHdc: args => args.at(-1).startsWith('pidof ')
      ? { status: 0, stdout: `${pid}\n` }
      : { status: 0, stdout: preLaunchLogs },
  }), /bootstrap=false, core=false, runtimePublished=false/);

  // Duplicate fresh lines after launch DO admit cleanly.
  const admitted = verifyDeviceStartupAdmission({
    target: '127.0.0.1:5555',
    expectedCoreBuildId: buildId,
    timeoutMs: 50,
    intervalMs: 5,
    priorLogLineCounts: watermark.priorLogLineCounts,
    runHdc: args => args.at(-1).startsWith('pidof ')
      ? { status: 0, stdout: `${pid}\n` }
      : { status: 0, stdout: `${preLaunchLogs}${preLaunchLogs}` },
  });
  assert.equal(admitted.status, 'PASS');
  assert.equal(admitted.pid, pid);
});

test('buildDeploymentOutcome reports FAIL when external backup recheck fails or runtimeReady fails', () => {
  const failedBackup = buildDeploymentOutcome({
    launch: 'PASS',
    useExternalBackup: true,
    dataRecheck: { status: 'FAIL' },
    storageAdmission: { mode: 'external-backup' },
  });
  assert.equal(failedBackup.overallStatus, 'FAIL');
  assert.equal(failedBackup.dataPreserved, false);
  assert.equal(failedBackup.dataPreservedStatus, 'FAIL');
  assert.equal(failedBackup.evidenceBoundary.dataPreserved, 'FAIL');

  const failedRuntime = buildDeploymentOutcome({
    launch: 'PASS',
    useExternalBackup: false,
    dataRecheck: { status: 'NOT_RUN_DEVICE_SELF_ADMISSION' },
    storageAdmission: { mode: 'device-self-admission', runtimePublished: false },
  });
  assert.equal(failedRuntime.overallStatus, 'FAIL');
  assert.equal(failedRuntime.runtimeReady, 'FAIL');
  assert.equal(failedRuntime.evidenceBoundary.installAndLaunch, 'FAIL');
  assert.equal(failedRuntime.evidenceBoundary.dataPreserved, 'NOT_VERIFIED_EXTERNAL_BACKUP');
});

test('resolveManifestPath forwards (abi, artifactRoot) to latestPublishedSignedHap', t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-resolve-manifest-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const writeRun = (runId, abi, finishedAt) => {
    const dir = join(root, runId);
    mkdirSync(dir, { recursive: true });
    const manifestPath = join(dir, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify({
      schemaVersion: 2,
      name: 'reader-harmonyos-hap-run',
      runId,
      abi,
      finishedAt,
      artifacts: [{ kind: 'signed', path: 'entry-default-signed.hap' }],
    }));
    return manifestPath;
  };
  const expectedX86 = writeRun('run-x86', 'x86_64', '2026-12-09T02:00:00Z');
  writeRun('run-arm-old', 'arm64-v8a', '2026-12-09T01:00:00Z');
  const expectedArm = writeRun('run-arm-new', 'arm64-v8a', '2026-12-09T03:00:00Z');

  assert.equal(resolveManifestPath('latest', 'arm64-v8a', root), expectedArm);
  assert.equal(resolveManifestPath('latest', 'x86_64', root), expectedX86);
  const previousAbi = process.env.READER_HARMONY_ABI;
  delete process.env.READER_HARMONY_ABI;
  try {
    assert.equal(resolveManifestPath(undefined, undefined, root), expectedArm);
    process.env.READER_HARMONY_ABI = 'x86_64';
    assert.equal(resolveManifestPath('latest', undefined, root), expectedX86);
  } finally {
    if (previousAbi !== undefined) process.env.READER_HARMONY_ABI = previousAbi;
    else delete process.env.READER_HARMONY_ABI;
  }
});
