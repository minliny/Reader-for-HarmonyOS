import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as pipeline from '../hap-pipeline.mjs';
import { verifyManifestWithInspector } from '../hap-pipeline/deploy-and-verify.mjs';
import { APP_IDENTITY_SCHEMA, appContentHash, canonicalAppJson } from './app-build-identity.mjs';
import { storageBootstrapIdentityBytes } from './storage-delivery-contract.mjs';
import { coreModuleUrl, resolveReaderCoreRoot } from './workspace-repositories.mjs';

const { coreBuildSnapshot } = await import(coreModuleUrl('scripts/build-input-snapshot.mjs'));
const { createStorageBuildContract } = await import(coreModuleUrl('scripts/storage-build-contract.mjs'));

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const CORE_ROOT = resolveReaderCoreRoot({ repoRoot: REPO_ROOT });
const PIPELINE_ENTRY = join(REPO_ROOT, 'scripts/hap-pipeline.mjs');
const REQUIRED_RESOURCES = JSON.parse(
  readFileSync(join(REPO_ROOT, 'scripts/lib/hap-required-resources.json'), 'utf8'),
).paths;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const writeFile = (path, content, mode = 0o644) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode });
};

function writeJson(path, value, mode = 0o644) {
  writeFile(path, JSON.stringify(value, null, 2) + '\n', mode);
}

function writeSnapshot(dir, fileName, files) {
  const hash = createHash('sha256');
  for (const rec of files) {
    hash.update(JSON.stringify(rec));
    hash.update('\n');
  }
  const fingerprint = hash.digest('hex');
  writeJson(join(dir, fileName), { schemaVersion: 1, fingerprint, files });
  return { snapshot: fileName, fingerprint, fileCount: files.length };
}

function makeManifestFixture(dir, {
  buildClass = 'iteration',
  buildMode = 'debug',
  includeBuildModeField = true,
  commandBuildMode = buildMode,
  rawBuildCommand,
  identityBuildMode = buildMode,
  channel = 'DEV',
  coreProfile = 'release',
  rustProfile = coreProfile,
  signingProfileType = 'debug',
  abi = 'arm64-v8a',
} = {}) {
  const nativeBytes = Buffer.from(`synthetic-native-${abi}`);
  const nativeSha = sha256(nativeBytes);
  const vendoredNativePath = `entry/libs/${abi}/libreader_core_napi.so`;
  const contractSource = readFileSync(join(CORE_ROOT, 'storage/storage-contract.v1.json'), 'utf8');
  const coreIdentityBytes = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    gitCommit: '4'.repeat(40),
    gitDirty: false,
    rustProfile,
    buildId: '1'.repeat(64),
    cargoLockSha256: '6'.repeat(64),
    protocolSha256: '7'.repeat(64),
  }));
  const coreInputSnapshot = {
    schemaVersion: 1,
    fingerprint: '2'.repeat(64),
    files: [{ path: 'storage/storage-contract.v1.json', type: 'file', sha256: sha256(Buffer.from(contractSource)) }],
  };
  const storageBuildCompanion = createStorageBuildContract({
    contractSource,
    identityBytes: coreIdentityBytes,
    coreInputSnapshot,
    nativeBytes,
  });
  const bootstrapBytes = storageBootstrapIdentityBytes(storageBuildCompanion);
  const kinds = buildClass === 'acceptance' ? ['signed', 'unsigned'] : ['signed'];
  const artifactEntries = [];
  const provNames = [];
  const provRecords = [];
  const hapRecords = new Map();
  for (const kind of kinds) {
    const name = `entry-default-${kind}.hap`;
    const bytes = Buffer.from(`synthetic-${kind}-hap-${buildMode}-${coreProfile}-${channel}`);
    const digest = sha256(bytes);
    hapRecords.set(name, { bytes, digest });
    writeFile(join(dir, name), bytes);
    const storageFileName = `${kind}-storage-contract.v1.json`;
    const storageBytes = Buffer.from(JSON.stringify({
      format: 'reader.storage-delivery-contract',
      version: 1,
      build: storageBuildCompanion,
      hapSha256: digest,
      embeddedNativeSha256: nativeSha,
      nativePackaging: {
        arguments: ['--strip-all'],
        output: { bytes: nativeBytes.length, sha256: nativeSha },
      },
    }));
    writeFile(join(dir, storageFileName), storageBytes);
    const storageRecord = { path: storageFileName, bytes: storageBytes.length, sha256: sha256(storageBytes) };
    const provName = `${buildClass}-entry-default-${kind}-provenance.json`;
    const provObj = {
      name: 'reader-harmonyos-build-provenance',
      abi,
      core: {
        buildIdentity: { rustProfile },
        buildEvidence: {
          values: {
            ohos_arch: abi,
            target: abi === 'arm64-v8a' ? 'aarch64-unknown-linux-ohos' : 'x86_64-unknown-linux-ohos',
          },
        },
      },
      hap: {
        path: name,
        sha256: digest,
        embeddedNative: { path: `libs/${abi}/libreader_core_napi.so`, sha256: nativeSha },
      },
      napi: { nativeInput: { sha256: nativeSha } },
    };
    const provBytes = Buffer.from(JSON.stringify(provObj));
    writeFile(join(dir, provName), provBytes);
    provNames.push(provName);
    provRecords.push({ path: provName, bytes: provBytes.length, sha256: sha256(provBytes) });
    artifactEntries.push({
      kind,
      name,
      bytes: bytes.length,
      sha256: digest,
      storageRecord,
      signature: kind === 'signed'
        ? { status: 'signed', verified: true, profileType: signingProfileType }
        : { status: 'unsigned', verified: false, profileType: 'none' },
    });
  }

  const policyBytes = readFileSync(join(REPO_ROOT, 'tools/hap-contract-evidence-policy.json'));
  const policyPath = 'contracts/policy.json';
  writeFile(join(dir, policyPath), policyBytes);
  const policyRecord = { path: policyPath, bytes: policyBytes.length, sha256: sha256(policyBytes) };

  const controllerFiles = [
    { path: 'scripts/hap-pipeline.mjs', type: 'file', bytes: 1, sha256: 'a'.repeat(64) },
    { path: 'scripts/lib/app-build-identity.mjs', type: 'file', bytes: 1, sha256: 'b'.repeat(64) },
    { path: 'scripts/lib/hap-delivery-evidence.mjs', type: 'file', bytes: 1, sha256: 'c'.repeat(64) },
    { path: 'tools/hap-contract-evidence-policy.json', type: 'file', bytes: policyBytes.length, sha256: policyRecord.sha256 },
  ].sort((a, b) => a.path.localeCompare(b.path));
  const buildInputs = writeSnapshot(dir, 'source-snapshot.json', [
    { path: 'entry/src/main/ets/pages/Index.ets', type: 'file', bytes: 1, sha256: 'd'.repeat(64) },
  ]);
  const controllerInputs = writeSnapshot(dir, 'controller-snapshot.json', controllerFiles);
  const workspaceContractInputs = writeSnapshot(dir, 'workspace-contract-snapshot.json', [
    { path: 'HAP_BUILD_SYSTEM.md', type: 'file', bytes: 1, sha256: 'e'.repeat(64) },
  ]);
  const contractToolchainInputs = writeSnapshot(dir, 'contract-toolchain-snapshot.json', []);

  const moduleProfileBytes = Buffer.from(JSON.stringify({ buildOption: { externalNativeOptions: { abiFilters: [abi] } } }));
  writeFile(join(dir, 'module-build-profile.json'), moduleProfileBytes);
  const effectiveModuleProfile = { path: 'module-build-profile.json', bytes: moduleProfileBytes.length, sha256: sha256(moduleProfileBytes) };

  const toolchain = {
    hvigor: '6.0.0',
    hvigorPlugin: '6.0.0',
    node: process.version,
    nativeCompiler: 'clang fixture',
    java: 'java fixture',
    sdk: {
      ets: { apiVersion: '26', version: '6.0.0' },
      native: { apiVersion: '26', version: '6.0.0' },
      toolchains: { apiVersion: '26', version: '6.0.0' },
    },
  };
  const identityFiles = [
    { path: 'entry/src/main/ets/pages/Index.ets', encoding: 'bytes', bytes: 1, sha256: 'd'.repeat(64) },
  ];
  const buildIdentityInputs = { abi, buildMode: identityBuildMode, product: 'default', toolchain };
  const appContentHashValue = appContentHash(identityFiles, buildIdentityInputs);
  const appBuildId = `0.2.0.${channel}.${appContentHashValue.slice(0, 12)}`;
  const versionCode = channel === 'DEV' ? 10 : 11;
  const ledger = {
    schemaVersion: 1,
    productVersion: '0.2.0',
    versionCode,
    developmentChannel: 'DEV',
    releases: channel === 'DEV' ? [] : [{
      versionName: '0.2.0',
      versionCode,
      channel,
      appContentHash: appContentHashValue,
      appBuildId,
    }],
  };
  const expectedVersion = {
    schema: APP_IDENTITY_SCHEMA,
    versionName: '0.2.0',
    versionCode,
    channel,
    contentId: appContentHashValue.slice(0, 12),
    appContentHash: appContentHashValue,
    appBuildId,
  };
  const appSnapshotBytes = Buffer.from(JSON.stringify({
    schema: APP_IDENTITY_SCHEMA,
    appContentHash: appContentHashValue,
    buildIdentityInputs,
    files: identityFiles,
  }));
  const ledgerBytes = Buffer.from(canonicalAppJson(ledger) + '\n');
  writeFile(join(dir, 'app-content-snapshot.json'), appSnapshotBytes);
  writeFile(join(dir, 'app-release-ledger.json'), ledgerBytes);

  const requiredResources = [{
    path: 'resources/rawfile/reader-core-storage-identity.v1.json',
    bytes: bootstrapBytes.length,
    sha256: sha256(bootstrapBytes),
  }];
  const buildCommand = rawBuildCommand ??
    `hvigorw assembleHap --mode module -p product=default -p module=entry@default${commandBuildMode !== undefined ? ` -p buildMode=${commandBuildMode}` : ''} --no-daemon --no-incremental`;
  const manifest = {
    schemaVersion: 2,
    deliveryEvidenceVersion: 1,
    storageEvidenceVersion: 1,
    appIdentitySchema: APP_IDENTITY_SCHEMA,
    expectedVersion,
    appContentInputs: { path: 'app-content-snapshot.json', bytes: appSnapshotBytes.length, sha256: sha256(appSnapshotBytes) },
    appReleaseLedger: { path: 'app-release-ledger.json', bytes: ledgerBytes.length, sha256: sha256(ledgerBytes) },
    name: 'reader-harmonyos-hap-run',
    abi,
    effectiveModuleProfile,
    nativeProvenance: provNames,
    nativeProvenanceInputs: provRecords,
    runId: 'run-build-mode',
    buildClass,
    incremental: false,
    coreProfile,
    ...(includeBuildModeField ? { buildMode } : {}),
    requiredResourceProfile: 'full',
    acceptanceEligible: false,
    source: {
      harmony: { commit: '3'.repeat(40), mainCommit: '3'.repeat(40), dirty: false, status: [] },
      core: { commit: '4'.repeat(40), mainCommit: '4'.repeat(40), dirty: false, status: [] },
      buildInputs,
      effectiveBuildProfile: { mode: 'local', bytes: 1, sha256: '5'.repeat(64), secretMaterialArchived: false },
      vendoredCoreNapi: { path: vendoredNativePath, bytes: nativeBytes.length, sha256: nativeSha },
    },
    gates: {
      coreDevelopment: { status: 'NOT_RUN' },
      requiredResourceBytes: 'PASS',
      harmonyContracts: 'NOT_RUN',
      contracts: {
        scope: 'none',
        selectedStatus: 'NOT_RUN',
        fullSuite: 'NOT_RUN',
        selected: [],
        omitted: [],
        inventoryCount: 0,
        policy: policyRecord,
      },
      contractToolchainInputs,
      controllerInputs,
      workspaceContractInputs,
      arktsTypeCheck: 'PASS',
      nonIncrementalBuild: 'PASS',
      bundledSourceBytes: 'PASS',
    },
    toolchain: { packageManager: 'pnpm@10.28.2', hvigorw: 'hvigorw', hvigorVersion: '6.0.0', buildCommand },
    artifacts: artifactEntries.map(entry => ({
      kind: entry.kind,
      path: entry.name,
      bytes: entry.bytes,
      sha256: entry.sha256,
      signature: entry.signature,
      appVersion: expectedVersion,
      nativeEntries: [
        `libs/${abi}/libc++_shared.so`,
        `libs/${abi}/libreader_bookturn_napi.so`,
        `libs/${abi}/libreader_core_napi.so`,
      ],
      embeddedCoreNapi: { path: `libs/${abi}/libreader_core_napi.so`, bytes: nativeBytes.length, sha256: nativeSha },
      requiredResources,
      storageContract: entry.storageRecord,
    })),
  };
  const manifestPath = join(dir, 'manifest.json');
  writeJson(manifestPath, manifest);
  const inspector = (_path, kind, name, resources, actualAbi, version) => {
    const rec = hapRecords.get(name);
    return {
      kind,
      path: name,
      bytes: rec.bytes.length,
      sha256: rec.digest,
      signature: kind === 'signed'
        ? { status: 'signed', verified: true, profileType: signingProfileType }
        : { status: 'unsigned', verified: false, profileType: 'none' },
      appVersion: version,
      nativeEntries: manifest.artifacts[0].nativeEntries,
      embeddedCoreNapi: { path: `libs/${actualAbi}/libreader_core_napi.so`, bytes: nativeBytes.length, sha256: nativeSha },
      requiredResources: resources,
    };
  };
  return { manifestPath, inspector };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, raw] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + data.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function gitCommitAll(dir) {
  execFileSync('git', ['-C', dir, 'init', '-b', 'main'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'fixture@example.invalid'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Fixture'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'add', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-m', 'fixture'], { stdio: 'ignore' });
  return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

function createFakePipelineWorkspace(t) {
  const ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'reader-hap-build-mode-ws-')));
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  const host = join(ws, 'Reader-for-HarmonyOS');
  const core = join(ws, 'Reader-Core');
  const tools = join(ws, 'tools');
  const sdk = join(ws, 'sdk');
  const hvigorShared = join(ws, 'hvigor-shared');
  const targetDir = join(ws, 'cargo-target');
  const artifactRoot = join(ws, 'artifacts');
  const lockDir = join(ws, 'locks');
  const receiptsDir = join(ws, 'receipts');
  for (const d of [host, core, tools, sdk, hvigorShared, targetDir, artifactRoot, lockDir, receiptsDir]) {
    mkdirSync(d, { recursive: true });
  }

  // Copy only the pipeline JS modules and workspace contract files needed by build().
  const copyRel = (srcRoot, dstRoot, rel) => {
    const src = join(srcRoot, rel);
    const dst = join(dstRoot, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst, { recursive: true });
  };
  for (const rel of [
    'scripts/hap-pipeline.mjs',
    'scripts/hap-pipeline',
    'scripts/lib',
    'scripts/check-arkts-compiled-lowering.mjs',
    'tools/generate-build-provenance-manifest.mjs',
    'tools/reader-signing-authority.mjs',
    'tools/reader-build-tools.mjs',
    'tools/reader-hdc-lease.mjs',
    'tools/reader-hdc-foreground.mjs',
    'tools/reader-hdc-preflight.mjs',
    'tools/hap-contract-evidence-policy.json',
    'hvigor',
    'hvigorfile.ts',
    'hvigor-config.json5',
    'oh-package.json5',
    'build-profile.json5',
    'config/app-release-ledger.json',
  ]) {
    if (existsSync(join(REPO_ROOT, rel))) copyRel(REPO_ROOT, host, rel);
  }
  for (const rel of [
    'scripts/build-input-snapshot.mjs',
    'scripts/storage-build-contract.mjs',
    'scripts/storage-inspector-identity.mjs',
    'scripts/lib',
    'storage/storage-contract.v1.json',
  ]) {
    copyRel(CORE_ROOT, core, rel);
  }
  writeFile(join(core, 'Cargo.toml'), '[workspace]\n');
  writeFile(join(core, 'Cargo.lock'), '# lock\n');
  writeFile(join(core, 'protocol/reader-command.schema.json'), '{}\n');
  writeFile(join(core, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.97.1"\n');

  // Minimal Harmony project inputs matching BUILD_INPUTS.
  writeJson(join(host, 'AppScope/app.json5'), { app: { bundleName: 'io.reader.minliny', versionCode: 10, versionName: '0.2.0' } });
  writeJson(join(host, 'entry/build-profile.json5'), {
    apiType: 'stageMode',
    buildOption: { externalNativeOptions: { abiFilters: ['arm64-v8a'] } },
    buildOptionSet: [{ name: 'release', arkOptions: { obfuscation: { ruleOptions: { enable: false } } } }],
    targets: [{ name: 'default' }],
  });
  writeJson(join(host, 'entry/src/main/module.json5'), { module: { name: 'entry', type: 'entry' } });
  writeFile(join(host, 'entry/src/main/ets/pages/Index.ets'), '@Component struct Index { build() {} }\n');
  writeFile(join(host, 'entry/hvigorfile.ts'), 'export default {};\n');
  writeFile(join(host, 'entry/oh-package.json5'), '{"name":"entry","version":"1.0.0","dependencies":{"@reader/core-harmony":"file:./vendor/core-harmony"}}\n');
  writeFile(join(host, 'entry/oh-package-lock.json5'), '{"lockfileVersion":3}\n');
  writeFile(join(host, 'oh-package-lock.json5'), '{"lockfileVersion":3}\n');
  writeJson(join(host, 'foundation-contracts/build-profile.json5'), { apiType: 'stageMode' });
  writeFile(join(host, 'foundation-contracts/hvigorfile.ts'), 'export default {};\n');
  writeFile(join(host, 'foundation-contracts/oh-package.json5'), '{"name":"foundation_contracts","version":"1.0.0"}\n');
  writeFile(join(host, 'foundation-contracts/Index.ts'), 'export const ok = true;\n');
  writeFile(join(host, 'foundation-contracts/src/index.ts'), 'export const ok = true;\n');
  writeJson(join(host, 'config/app-release-ledger.json'), {
    schemaVersion: 1, productVersion: '0.2.0', versionCode: 10, developmentChannel: 'DEV', releases: [],
  });
  writeFile(join(host, 'entry/vendor/core-harmony/oh-package.json5'), '{"name":"@reader/core-harmony","version":"1.0.0"}\n');

  // Fake bundled source index + item.
  const sourceItemBytes = Buffer.from('{"id":"fixture"}\n');
  const sourceItemDigest = sha256(sourceItemBytes);
  writeFile(join(host, `entry/src/main/resources/rawfile/bundled-sources/${sourceItemDigest}.json`), sourceItemBytes);
  writeJson(join(host, 'entry/src/main/resources/rawfile/bundled-sources/index.json'), {
    schemaVersion: 1,
    items: [{ file: `bundled-sources/${sourceItemDigest}.json`, itemDigest: sourceItemDigest }],
  });

  // Synthetic Core Native package matching generateBuildProvenance().
  const nativeBytes = Buffer.from('synthetic-core-napi-so');
  const nativeSha = sha256(nativeBytes);
  const coreCommit = gitCommitAll(core);
  const coreSnapshot = coreBuildSnapshot(core);
  const coreSnapshotBytes = Buffer.from(JSON.stringify(coreSnapshot, null, 2) + '\n');
  const coreIdentity = {
    schemaVersion: 1,
    gitCommit: coreCommit,
    gitDirty: false,
    rustProfile: 'release',
    buildId: 'a'.repeat(64),
    cargoLockSha256: sha256(readFileSync(join(core, 'Cargo.lock'))),
    protocolSha256: sha256(readFileSync(join(core, 'protocol/reader-command.schema.json'))),
  };
  const coreIdentityBytes = Buffer.from(JSON.stringify(coreIdentity, null, 2) + '\n');
  const storageContractSrc = readFileSync(join(core, 'storage/storage-contract.v1.json'), 'utf8');
  const storageCompanion = createStorageBuildContract({
    contractSource: storageContractSrc,
    identityBytes: coreIdentityBytes,
    coreInputSnapshot: coreSnapshot,
    nativeBytes,
  });
  const storageCompanionBytes = Buffer.from(JSON.stringify(storageCompanion, null, 2) + '\n');
  const bootstrapBytes = storageBootstrapIdentityBytes(storageCompanion);

  const pkgBase = join(targetDir, 'harmony-napi/arm64-v8a');
  writeFile(join(pkgBase, 'package/libs/arm64-v8a/libreader_core_napi.so'), nativeBytes);
  writeFile(join(pkgBase, 'package/oh-package.json5'), readFileSync(join(host, 'entry/vendor/core-harmony/oh-package.json5')));
  writeFile(join(pkgBase, 'package/storage-contract.v1.json'), storageCompanionBytes);
  const ohPkgBytes = readFileSync(join(host, 'entry/vendor/core-harmony/oh-package.json5'));
  const pkgManifestBytes = Buffer.from([
    `${nativeSha}  ${nativeBytes.length}  libs/arm64-v8a/libreader_core_napi.so`,
    `${sha256(ohPkgBytes)}  ${ohPkgBytes.length}  oh-package.json5`,
    `${sha256(storageCompanionBytes)}  ${storageCompanionBytes.length}  storage-contract.v1.json`,
  ].join('\n') + '\n');
  writeFile(join(pkgBase, 'core-build-identity.json'), coreIdentityBytes);
  writeFile(join(pkgBase, 'core-input-snapshot.json'), coreSnapshotBytes);
  writeFile(join(pkgBase, 'harmony-package-manifest.sha256'), pkgManifestBytes);
  writeFile(join(pkgBase, 'harmony-napi-build-evidence.txt'), [
    'name=reader-core-native-harmony-napi',
    'target=aarch64-unknown-linux-ohos',
    'rust_profile=release',
    'ohos_arch=arm64-v8a',
    `artifact_sha256=${nativeSha}`,
    `artifact_bytes=${nativeBytes.length}`,
    `package_manifest_sha256=${sha256(pkgManifestBytes)}`,
    `core_build_identity_sha256=${sha256(coreIdentityBytes)}`,
    `core_input_snapshot_sha256=${sha256(coreSnapshotBytes)}`,
    `storage_contract_sha256=${sha256(storageCompanionBytes)}`,
    'sdk_smoke=NOT_RUN',
  ].join('\n') + '\n');

  writeFile(join(host, 'entry/libs/arm64-v8a/libreader_core_napi.so'), nativeBytes);
  writeFile(join(host, 'entry/vendor/core-harmony/storage-contract.v1.json'), storageCompanionBytes);
  for (const rel of REQUIRED_RESOURCES) {
    const content = rel === 'reader-core-storage-identity.v1.json' ? bootstrapBytes : Buffer.from(`asset:${rel}\n`);
    writeFile(join(host, 'entry/src/main/resources/rawfile', rel), content);
  }

  // Minimal fake SDK & wrapper tools.
  for (const comp of ['ets', 'native', 'toolchains']) {
    writeJson(join(sdk, comp, 'oh-uni-package.json'), { apiVersion: '26', version: '6.0.0', releaseType: 'Release' });
  }
  const fakeClang = join(sdk, 'native/llvm/bin/clang');
  writeFile(fakeClang, '#!/bin/sh\necho "clang fixture 1.0"\n', 0o755);
  const pluginDir = join(tools, 'hvigor/hvigor-ohos-plugin');
  writeJson(join(tools, 'hvigor/hvigor/package.json'), { name: '@ohos/hvigor', version: '6.0.0' });
  writeJson(join(pluginDir, 'package.json'), { name: '@ohos/hvigor-ohos-plugin', version: '6.0.0', main: 'index.js' });
  writeFile(join(pluginDir, 'index.js'), 'module.exports = {};\n');
  writeJson(join(pluginDir, 'node_modules/json5/package.json'), { name: 'json5', version: '2.2.3', main: 'index.js' });
  writeFile(join(pluginDir, 'node_modules/json5/index.js'), 'module.exports = { parse: (s) => JSON.parse(s) };\n');
  const stripJson5Comments = (text) => text
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .replace(/,(\s*[}\]])/g, '$1');
  const pinnedPnpm = JSON.parse(stripJson5Comments(readFileSync(join(host, 'hvigor/hvigor-config.json5'), 'utf8')))
    ?.properties?.['ohos.hvigor.pnpm.version'] ?? '10.28.2';
  writeJson(join(hvigorShared, 'node_modules/pnpm/package.json'), { name: 'pnpm', version: pinnedPnpm, bin: { pnpm: 'bin/pnpm.cjs' } });
  writeFile(join(hvigorShared, 'node_modules/pnpm/bin/pnpm.cjs'), `console.log(${JSON.stringify(pinnedPnpm)});\n`);
  writeFile(join(tools, 'sign-tool.jar'), 'fake-jar');
  writeFile(join(tools, 'openssl.js'), 'process.exit(0);\n');
  writeFile(join(tools, 'objcopy'), '#!/bin/sh\nexit 0\n', 0o755);
  writeFile(join(tools, 'java.js'), [
    'const args = process.argv.slice(2);',
    'if (args.includes("-version")) { console.log("java fixture 17"); process.exit(0); }',
    'if (args.includes("verify-app")) { console.log("no signature not found"); process.exit(1); }',
    'process.exit(0);',
  ].join('\n'));
  writeFile(join(tools, 'ohpm.js'), [
    "import { cpSync, mkdirSync } from 'node:fs';",
    "import { resolve } from 'node:path';",
    "const dest = resolve(process.cwd(), 'oh_modules/@reader/core-harmony');",
    'mkdirSync(dest, { recursive: true });',
    "cpSync(resolve(process.cwd(), 'vendor/core-harmony'), dest, { recursive: true });",
  ].join('\n'));
  const hvigorScript = join(tools, 'hvigorw.js');
  writeFile(hvigorScript, [
    "import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';",
    "import { dirname, join, resolve } from 'node:path';",
    `const zipBuilder = ${createStoredZip.toString()};`,
    `const crcFn = ${crc32.toString()};`,
    'function crc32(buf) { return crcFn(buf); }',
    'const args = process.argv.slice(2);',
    'if (args.includes("--version")) { console.log("6.0.0"); process.exit(0); }',
    'if (args.includes("--stop-daemon")) { appendFileSync(process.env.FAKE_HVIGOR_RECEIPT, JSON.stringify({ event: "stop-daemon", args }) + "\\n"); process.exit(0); }',
    'if (process.env.FAKE_FAIL_BUILD === "1") { console.error("simulated hvigor build failure"); process.exit(1); }',
    'const modeArg = args.find(a => a.startsWith("buildMode="));',
    'const receivedMode = modeArg ? modeArg.slice("buildMode=".length) : "MISSING";',
    'const cwd = process.cwd();',
    'const outDir = resolve(cwd, "entry/build/default/outputs/default");',
    'const hapPath = join(outDir, "entry-default-unsigned.hap");',
    'const receiptPath = process.env.FAKE_HVIGOR_RECEIPT;',
    'const marker = JSON.parse(readFileSync(resolve(cwd, ".reader-pipeline-session.json"), "utf8"));',
    'const identity = JSON.parse(readFileSync(resolve(cwd, ".reader-app-build.json"), "utf8"));',
    'appendFileSync(receiptPath, JSON.stringify({ args, receivedMode, envBuildMode: process.env.READER_HARMONY_BUILD_MODE, envCoreProfile: process.env.READER_HARMONY_CORE_PROFILE, pipelineToken: process.env.READER_HAP_PIPELINE_TOKEN, markerBuildMode: marker.buildMode, preexistingUnsignedHap: existsSync(hapPath) }) + "\\n");',
    'for (const m of ["debug", "release"]) {',
    '  const cacheFile = resolve(cwd, `entry/build/default/cache/default/default@CompileArkTS/esmodule/${m}/entry/src/main/ets/pages/Index.ts`);',
    '  const content = m === process.env.FAKE_POISON_MODE ? "Column({ space: 4 });\\n" : "Text.create(\'ok\');\\nText.pop();\\n";',
    '  if (m !== process.env.FAKE_SKIP_MODE && (m === receivedMode || m === process.env.FAKE_SEED_OTHER_MODE)) {',
    '    mkdirSync(dirname(cacheFile), { recursive: true });',
    '    writeFileSync(cacheFile, content);',
    '  }',
    '}',
    'mkdirSync(outDir, { recursive: true });',
    'const rawDir = resolve(cwd, "entry/src/main/resources/rawfile");',
    'const rawEntries = [];',
    'const walk = (d, prefix = "") => {',
    '  for (const e of readdirSync(d, { withFileTypes: true })) {',
    '    const full = join(d, e.name);',
    '    const rel = prefix ? `${prefix}/${e.name}` : e.name;',
    '    if (e.isDirectory()) walk(full, rel);',
    '    else rawEntries.push([`resources/rawfile/${rel}`, readFileSync(full)]);',
    '  }',
    '};',
    'walk(rawDir);',
    'const moduleJson = JSON.stringify({ app: { bundleName: "io.reader.minliny", versionName: identity.versionName, versionCode: identity.versionCode }, module: { name: "entry", metadata: [{ name: "reader.appBuildIdentity", value: JSON.stringify(identity) }] } });',
    'const coreBytes = readFileSync(resolve(cwd, "entry/libs/arm64-v8a/libreader_core_napi.so"));',
    'const entries = [',
    '  ["module.json", moduleJson],',
    '  ["libs/arm64-v8a/libc++_shared.so", Buffer.from("cpp")],',
    '  ["libs/arm64-v8a/libreader_bookturn_napi.so", Buffer.from("bookturn")],',
    '  ["libs/arm64-v8a/libreader_core_napi.so", coreBytes],',
    '  ...rawEntries,',
    '];',
    'rmSync(hapPath, { force: true });',
    'writeFileSync(hapPath, zipBuilder(entries));',
  ].join('\n'));
  writeJson(join(tools, 'package.json'), { type: 'module' });
  chmodSync(fakeClang, 0o755);
  gitCommitAll(host);

  const runBuild = (cliArgs, extraEnv = {}, targetArtifactRoot = artifactRoot) => {
    const receiptPath = join(receiptsDir, `hvigor-${Date.now()}-${Math.random().toString(16).slice(2)}.jsonl`);
    const result = spawnSync(process.execPath, [
      join(host, 'scripts/hap-pipeline.mjs'),
      'build',
      '--artifact-root', targetArtifactRoot,
      ...cliArgs,
    ], {
      cwd: host,
      encoding: 'utf8',
      env: {
        ...process.env,
        READER_HARMONY_SDK_HOME: sdk,
        HVIGORW: hvigorScript,
        OHPM: join(tools, 'ohpm.js'),
        READER_HVIGOR_PLUGIN_PACKAGE: join(pluginDir, 'package.json'),
        JAVA: join(tools, 'java.js'),
        OPENSSL: join(tools, 'openssl.js'),
        HAP_SIGN_TOOL: join(tools, 'sign-tool.jar'),
        NATIVE_STRIP_TOOL: join(tools, 'objcopy'),
        HVIGOR_SHARED_TOOLS: hvigorShared,
        CARGO_TARGET_DIR: targetDir,
        READER_LOCK_DIR: lockDir,
        READER_NODE: process.execPath,
        READER_DISABLE_SCCACHE: '1',
        FAKE_HVIGOR_RECEIPT: receiptPath,
        ...extraEnv,
      },
    });
    const receipts = existsSync(receiptPath)
      ? readFileSync(receiptPath, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
      : [];
    return { result, receipts };
  };
  return { host, ws, runBuild };
}

test('resolveBuildMode and assembleHapArgs keep ArkTS buildMode distinct and enforce RC/REL release', () => {
  assert.equal(pipeline.resolveBuildMode(undefined, { buildClass: 'iteration' }), 'debug');
  assert.equal(pipeline.resolveBuildMode(undefined, { buildClass: 'acceptance' }), 'release');
  assert.equal(pipeline.resolveBuildMode('release', { buildClass: 'iteration', channel: 'DEV' }), 'release');
  assert.equal(pipeline.resolveBuildMode('debug', { buildClass: 'acceptance', channel: 'DEV' }), 'debug');
  assert.equal(pipeline.resolveBuildMode(undefined, { buildClass: 'acceptance', channel: 'REL' }), 'release');

  for (const ch of ['RC', 'REL']) {
    assert.throws(
      () => pipeline.resolveBuildMode('debug', { buildClass: 'acceptance', channel: ch }),
      err => err?.exitCode === 2 && /RC\/REL.*release/.test(err.message),
    );
  }
  for (const bad of ['', 'smoke', 'Release', 'prod']) {
    assert.throws(
      () => pipeline.resolveBuildMode(bad, { buildClass: 'iteration' }),
      err => err?.exitCode === 2 && /--build-mode must be debug or release/.test(err.message),
    );
  }

  assert.deepEqual(pipeline.assembleHapArgs('debug', false), [
    'assembleHap', '--mode', 'module',
    '-p', 'product=default', '-p', 'module=entry@default', '-p', 'buildMode=debug',
    '--no-daemon', '--no-incremental',
  ]);
  assert.deepEqual(pipeline.assembleHapArgs('release', true), [
    'assembleHap', '--mode', 'module',
    '-p', 'product=default', '-p', 'module=entry@default', '-p', 'buildMode=release',
    '--parallel', '--incremental', '--daemon',
  ]);
  assert.throws(
    () => pipeline.assembleHapArgs('smoke', false),
    err => err?.exitCode === 2 && /--build-mode must be debug or release/.test(err.message),
  );
});

test('hap-pipeline CLI validates --build-mode for build and build-and-install independently from coreProfile', () => {
  const runCli = (args, extraEnv = {}) => spawnSync(process.execPath, [PIPELINE_ENTRY, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  });

  const invalidMode = runCli(['build', '--class', 'iteration', '--build-mode', 'smoke']);
  assert.equal(invalidMode.status, 2);
  assert.match(invalidMode.stderr, /--build-mode must be debug or release/);

  for (const channel of ['RC', 'REL']) {
    const debugChannel = runCli(['build', '--class', 'acceptance', '--channel', channel, '--build-mode', 'debug']);
    assert.equal(debugChannel.status, 2);
    assert.match(debugChannel.stderr, /RC\/REL.*release/);
  }

  const envDebugRel = runCli(
    ['build', '--class', 'acceptance', '--channel', 'REL'],
    { READER_HARMONY_BUILD_MODE: 'debug' },
  );
  assert.equal(envDebugRel.status, 2);
  assert.match(envDebugRel.stderr, /RC\/REL.*release/);

  const envChannelDebug = runCli(
    ['build', '--class', 'acceptance', '--build-mode', 'debug'],
    { READER_APP_CHANNEL: 'REL' },
  );
  assert.equal(envChannelDebug.status, 2);
  assert.match(envChannelDebug.stderr, /RC\/REL.*release/);

  const identityInvalid = runCli(['identity', '--build-mode', 'invalid']);
  assert.equal(identityInvalid.status, 2);
  assert.match(identityInvalid.stderr, /--build-mode must be debug or release/);

  const identityRelDebug = runCli(['identity', '--channel', 'REL', '--build-mode', 'debug']);
  assert.equal(identityRelDebug.status, 2);
  assert.match(identityRelDebug.stderr, /RC\/REL builds require --build-mode release/);

  const relIncremental = runCli(['build', '--class', 'acceptance', '--channel', 'REL', '--build-mode', 'release', '--incremental']);
  assert.equal(relIncremental.status, 2);
  assert.match(relIncremental.stderr, /--incremental.*--class iteration/);

  const releaseArkTsSmokeCore = runCli(['build', '--class', 'acceptance', '--build-mode', 'release', '--core-profile', 'smoke']);
  assert.equal(releaseArkTsSmokeCore.status, 2);
  assert.match(releaseArkTsSmokeCore.stderr, /acceptance requires the Core release Rust profile/);

  const fusedInvalid = runCli([
    'build-and-install', '--class', 'iteration', '--build-mode', 'invalid',
    '--target-kind', 'vm', '--vm-location', 'remote',
  ]);
  assert.equal(fusedInvalid.status, 2);
  assert.match(fusedInvalid.stderr, /--build-mode must be debug or release/);
});

test('verifyManifestWithInspector enforces consistency across manifest buildMode, buildCommand, app identity, channel, and coreProfile', () => {
  const withDir = (opts, fn) => {
    const dir = mkdtempSync(join(tmpdir(), 'reader-manifest-mode-'));
    try {
      const fixture = makeManifestFixture(dir, opts);
      fn(fixture);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  withDir({ buildMode: 'debug', coreProfile: 'release', signingProfileType: 'debug' }, ({ manifestPath, inspector }) => {
    const verified = verifyManifestWithInspector(manifestPath, inspector);
    assert.equal(verified.manifest.buildMode, 'debug');
    assert.equal(verified.manifest.coreProfile, 'release');
  });

  withDir({ buildMode: 'release', coreProfile: 'release', signingProfileType: 'debug' }, ({ manifestPath, inspector }) => {
    const verified = verifyManifestWithInspector(manifestPath, inspector);
    assert.equal(verified.manifest.buildMode, 'release');
    assert.equal(verified.artifacts[0].signature.profileType, 'debug');
  });

  withDir({ buildClass: 'iteration', buildMode: 'release', coreProfile: 'smoke' }, ({ manifestPath, inspector }) => {
    const verified = verifyManifestWithInspector(manifestPath, inspector);
    assert.equal(verified.manifest.buildMode, 'release');
    assert.equal(verified.manifest.coreProfile, 'smoke');
  });

  withDir({ buildMode: 'release', commandBuildMode: 'debug' }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /manifest buildMode disagrees with toolchain buildCommand/);
  });

  withDir({
    buildMode: 'release',
    rawBuildCommand: 'hvigorw assembleHap -p "buildMode=debug" --no-daemon',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /manifest buildMode disagrees with toolchain buildCommand/);
  });

  withDir({
    buildMode: 'release',
    rawBuildCommand: "hvigorw assembleHap -p 'buildMode=debug' --no-daemon",
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /manifest buildMode disagrees with toolchain buildCommand/);
  });

  withDir({
    buildMode: 'release',
    rawBuildCommand: 'hvigorw assembleHap -p "buildMode=release --no-daemon',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /unterminated quote/);
  });

  withDir({ buildMode: 'debug', commandBuildMode: 'release' }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /manifest buildMode disagrees with toolchain buildCommand/);
  });

  withDir({
    buildMode: 'release',
    rawBuildCommand: 'hvigorw assembleHap -p "buildMode=release" -p \'buildMode=debug\' --no-daemon',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /duplicate buildMode/);
  });

  withDir({
    buildMode: 'release',
    rawBuildCommand: 'hvigorw assembleHap --mode module -p product=default --no-daemon',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /manifest buildMode disagrees with toolchain buildCommand/);
  });

  withDir({ buildMode: 'release', identityBuildMode: 'debug' }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /App identity and HAP buildMode disagree/);
  });

  withDir({ buildClass: 'acceptance', channel: 'REL', buildMode: 'debug' }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /RC\/REL manifest requires .*release/);
  });

  withDir({
    buildClass: 'acceptance',
    channel: 'REL',
    includeBuildModeField: false,
    commandBuildMode: undefined,
    identityBuildMode: 'debug',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /RC\/REL manifest requires .*release/);
  });

  withDir({
    buildClass: 'acceptance',
    channel: 'RC',
    includeBuildModeField: false,
    rawBuildCommand: 'hvigorw assembleHap -p "buildMode=debug" --no-daemon',
    identityBuildMode: 'debug',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /RC\/REL manifest requires .*release/);
  });

  withDir({ buildMode: 'smoke', commandBuildMode: 'debug', identityBuildMode: 'debug' }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /manifest buildMode must be debug or release/);
  });

  withDir({
    includeBuildModeField: false,
    commandBuildMode: 'release',
    identityBuildMode: 'debug',
  }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /App identity and toolchain buildCommand buildMode disagree/);
  });

  withDir({
    includeBuildModeField: false,
    commandBuildMode: 'debug',
    identityBuildMode: 'debug',
  }, ({ manifestPath, inspector }) => {
    assert.equal(verifyManifestWithInspector(manifestPath, inspector).manifest.buildMode, undefined);
  });

  withDir({ buildClass: 'acceptance', buildMode: 'release', coreProfile: 'smoke' }, ({ manifestPath, inspector }) => {
    assert.throws(() => verifyManifestWithInspector(manifestPath, inspector), /acceptance requires the Core release Rust profile/);
  });
});

test('configureAppBuildIdentity rejects mismatched buildMode in pipeline marker', async () => {
  const require = createRequire(import.meta.url);
  const { configureAppBuildIdentity } = require('../../hvigor/reader-hap-guard.cjs');
  const dir = mkdtempSync(join(tmpdir(), 'reader-guard-mode-'));
  try {
    const profileBytes = Buffer.from('{}\n');
    const identityObj = {
      schema: APP_IDENTITY_SCHEMA,
      versionName: '0.2.0',
      versionCode: 10,
      channel: 'DEV',
      contentId: 'a'.repeat(12),
      appContentHash: 'a'.repeat(64),
      appBuildId: `0.2.0.DEV.${'a'.repeat(12)}`,
    };
    const identityBytes = Buffer.from(JSON.stringify(identityObj));
    writeFile(join(dir, 'build-profile.json5'), profileBytes);
    writeFile(join(dir, '.reader-app-build.json'), identityBytes);
    writeFile(join(dir, 'scripts/lib/app-build-identity.mjs'), readFileSync(join(REPO_ROOT, 'scripts/lib/app-build-identity.mjs')));
    writeJson(join(dir, '.reader-pipeline-session.json'), {
      token: 'tok-1',
      profileSha256: sha256(profileBytes),
      appIdentitySha256: sha256(identityBytes),
      buildMode: 'release',
    }, 0o600);
    const makeAppContext = (mode) => ({
      getBuildMode: () => mode,
      getAppJsonOpt: () => ({ app: {} }),
      getBuildProfileOpt: () => ({ app: { products: [{ name: 'default' }] } }),
      setBuildProfileOpt: () => {},
      setAppJsonOpt: () => {},
    });
    const moduleCtx = {
      getModuleName: () => 'entry',
      getModuleJsonOpt: () => ({ module: { name: 'entry' } }),
      setModuleJsonOpt: () => {},
    };
    const env = { READER_HAP_PIPELINE_ROOT: dir, READER_HAP_PIPELINE_TOKEN: 'tok-1' };
    await assert.rejects(
      () => configureAppBuildIdentity(makeAppContext('debug'), [moduleCtx], undefined, dir, env),
      /Reader HAP buildMode mismatch: expected release, got debug/,
    );
    const configured = await configureAppBuildIdentity(makeAppContext('release'), [moduleCtx], undefined, dir, env);
    assert.equal(configured.appBuildId, identityObj.appBuildId);

    writeJson(join(dir, '.reader-pipeline-session.json'), {
      token: 'tok-1',
      profileSha256: sha256(profileBytes),
      appIdentitySha256: sha256(identityBytes),
    }, 0o600);
    await assert.rejects(
      () => configureAppBuildIdentity(makeAppContext('debug'), [moduleCtx], undefined, dir, env),
      /Reader HAP buildMode mismatch: expected undefined, got debug/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isolated pipeline build propagates buildMode across Hvigor args, lowering check, manifest, app identity, and incremental daemon', async t => {
  const { host, runBuild } = createFakePipelineWorkspace(t);

  // 0. identity CLI respects READER_HARMONY_BUILD_MODE=release inside isolated workspace.
  const runIdentity = (args, extraEnv = {}) => spawnSync(process.execPath, [join(host, 'scripts/hap-pipeline.mjs'), 'identity', ...args], {
    cwd: host,
    encoding: 'utf8',
    env: {
      ...process.env,
      READER_HARMONY_SDK_HOME: resolve(host, '../sdk'),
      READER_HVIGOR_PLUGIN_PACKAGE: resolve(host, '../tools/hvigor/hvigor-ohos-plugin/package.json'),
      JAVA: resolve(host, '../tools/java.js'),
      READER_NODE: process.execPath,
      ...extraEnv,
    },
  });
  const idDebug = runIdentity(['--channel', 'DEV'], { READER_HARMONY_BUILD_MODE: 'debug' });
  assert.equal(idDebug.status, 0, idDebug.stderr);
  const idRel = runIdentity(['--channel', 'DEV'], { READER_HARMONY_BUILD_MODE: 'release' });
  assert.equal(idRel.status, 0, idRel.stderr);
  const idDebugJson = JSON.parse(idDebug.stdout);
  const idRelJson = JSON.parse(idRel.stdout);
  assert.equal(idDebugJson.buildIdentityInputs.buildMode, 'debug');
  assert.equal(idRelJson.buildIdentityInputs.buildMode, 'release');
  assert.notEqual(idRelJson.expectedVersion.appBuildId, idDebugJson.expectedVersion.appBuildId);

  // 1. Release build passes -p buildMode=release, ignores poisoned debug lowering cache, and records release everywhere.
  const relRun = runBuild(['--class', 'iteration', '--signing', 'unsigned', '--build-mode', 'release'], {
    FAKE_POISON_MODE: 'debug',
    FAKE_SEED_OTHER_MODE: 'debug',
  });
  assert.equal(relRun.result.status, 0, relRun.result.stderr + relRun.result.stdout);
  assert.equal(relRun.receipts.length, 1);
  assert.equal(relRun.receipts[0].receivedMode, 'release');
  assert.equal(relRun.receipts[0].envBuildMode, 'release');
  assert.equal(relRun.receipts[0].markerBuildMode, 'release');
  const findSummary = (stdout) => stdout.trim().split('\n').map(line => {
    try { return JSON.parse(line); } catch { return undefined; }
  }).find(item => item?.status === 'PASS' && typeof item?.manifest === 'string');
  const relSummary = findSummary(relRun.result.stdout);
  assert.ok(relSummary, `Missing PASS summary JSON in stdout:\n${relRun.result.stdout}`);
  assert.equal(relSummary.buildMode, 'release');
  assert.equal(relSummary.coreProfile, 'release');
  const relManifest = JSON.parse(readFileSync(relSummary.manifest, 'utf8'));
  assert.equal(relManifest.buildMode, 'release');
  assert.match(relManifest.toolchain.buildCommand, /-p buildMode=release\b/);
  const relAppSnap = JSON.parse(readFileSync(join(dirname(relSummary.manifest), 'app-content-snapshot.json'), 'utf8'));
  assert.equal(relAppSnap.buildIdentityInputs.buildMode, 'release');

  // 2. Release build fails when release lowering cache has an unlowered call even if debug cache is clean.
  const badRelLowering = runBuild(['--class', 'iteration', '--signing', 'unsigned', '--build-mode', 'release'], {
    FAKE_POISON_MODE: 'release',
    FAKE_SEED_OTHER_MODE: 'debug',
  });
  assert.notEqual(badRelLowering.result.status, 0);
  assert.equal(badRelLowering.receipts[0].receivedMode, 'release');
  assert.match(badRelLowering.result.stderr, /un-lowered ArkUI DSL call/);
  assert.match(badRelLowering.result.stderr, /pages\/Index\.ts:1 \[unlowered-builtin\] Column\(\{ space: 4 \}\)/);

  // 2b. Release build fails when release lowering cache is absent even if debug cache is clean.
  const missingRelCache = runBuild(['--class', 'iteration', '--signing', 'unsigned', '--build-mode', 'release'], {
    FAKE_SKIP_MODE: 'release',
    FAKE_SEED_OTHER_MODE: 'debug',
  });
  assert.notEqual(missingRelCache.result.status, 0);
  assert.match(missingRelCache.result.stderr, /Missing compiled ArkTS cache directory:.*esmodule\/release\//);

  // 3. Switching incremental build from debug to release rotates daemon token, stops daemon, and drops stale debug HAP.
  const incDebug = runBuild(['--class', 'iteration', '--incremental', '--signing', 'unsigned', '--build-mode', 'debug']);
  assert.equal(incDebug.result.status, 0, incDebug.result.stderr + incDebug.result.stdout);
  const incDebugBuild = incDebug.receipts.find(item => item.receivedMode !== undefined);
  assert.equal(incDebugBuild.receivedMode, 'debug');
  const incDebugSummary = findSummary(incDebug.result.stdout);
  assert.ok(incDebugSummary, `Missing debug PASS summary JSON in stdout:\n${incDebug.result.stdout}`);

  const incRelease = runBuild(['--class', 'iteration', '--incremental', '--signing', 'unsigned', '--build-mode', 'release'], {
    FAKE_POISON_MODE: 'debug',
  });
  assert.equal(incRelease.result.status, 0, incRelease.result.stderr + incRelease.result.stdout);
  assert.ok(incRelease.receipts.some(item => item.event === 'stop-daemon'), 'Expected hvigorw --stop-daemon on mode switch');
  const incReleaseBuild = incRelease.receipts.find(item => item.receivedMode !== undefined);
  assert.equal(incReleaseBuild.receivedMode, 'release');
  assert.equal(incReleaseBuild.preexistingUnsignedHap, false);
  assert.notEqual(incReleaseBuild.pipelineToken, incDebugBuild.pipelineToken);
  const incReleaseSummary = findSummary(incRelease.result.stdout);
  assert.ok(incReleaseSummary, `Missing release PASS summary JSON in stdout:\n${incRelease.result.stdout}`);
  assert.notEqual(incReleaseSummary.appBuildId, incDebugSummary.appBuildId);

  // 4. Same-mode incremental release -> release reuses daemon token and keeps existing output without --stop-daemon.
  // Use a separate artifact root so two identical-source builds in the same UTC second do not collide on runId.
  const sameModeArtifactRoot = join(host, '../artifacts-same-mode');
  mkdirSync(sameModeArtifactRoot, { recursive: true });
  const incReleaseAgain = runBuild(
    ['--class', 'iteration', '--incremental', '--signing', 'unsigned', '--build-mode', 'release'],
    {},
    sameModeArtifactRoot,
  );
  assert.equal(incReleaseAgain.result.status, 0, incReleaseAgain.result.stderr + incReleaseAgain.result.stdout);
  assert.equal(incReleaseAgain.receipts.some(item => item.event === 'stop-daemon'), false);
  const incReleaseAgainBuild = incReleaseAgain.receipts.find(item => item.receivedMode !== undefined);
  assert.equal(incReleaseAgainBuild.preexistingUnsignedHap, true);
  assert.equal(incReleaseAgainBuild.pipelineToken, incReleaseBuild.pipelineToken);

  // 5. Failed mode switch release -> debug must not overwrite build-mode.txt.
  const buildModeStampPath = join(host, '.reader-local/hap-incremental/arm64-v8a/build-mode.txt');
  assert.equal(readFileSync(buildModeStampPath, 'utf8'), 'release');
  const failedSwitch = runBuild(['--class', 'iteration', '--incremental', '--signing', 'unsigned', '--build-mode', 'debug'], {
    FAKE_FAIL_BUILD: '1',
  });
  assert.notEqual(failedSwitch.result.status, 0);
  assert.equal(readFileSync(buildModeStampPath, 'utf8'), 'release');

  // 6. verify CLI prints buildMode and coreProfile in its JSON summary.
  const verifyCli = spawnSync(process.execPath, [
    join(host, 'scripts/hap-pipeline.mjs'), 'verify', '--manifest', incReleaseSummary.manifest,
  ], {
    cwd: host,
    encoding: 'utf8',
    env: {
      ...process.env,
      READER_HARMONY_SDK_HOME: resolve(host, '../sdk'),
      READER_HVIGOR_PLUGIN_PACKAGE: resolve(host, '../tools/hvigor/hvigor-ohos-plugin/package.json'),
      JAVA: resolve(host, '../tools/java.js'),
      OPENSSL: resolve(host, '../tools/openssl.js'),
      HAP_SIGN_TOOL: resolve(host, '../tools/sign-tool.jar'),
      NATIVE_STRIP_TOOL: resolve(host, '../tools/objcopy'),
      READER_NODE: process.execPath,
    },
  });
  assert.equal(verifyCli.status, 0, verifyCli.stderr + verifyCli.stdout);
  const verifyJson = JSON.parse(verifyCli.stdout);
  assert.equal(verifyJson.buildMode, 'release');
  assert.equal(verifyJson.coreProfile, 'release');
});
