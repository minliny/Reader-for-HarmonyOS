import { chmodSync, cpSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { coreModuleUrl } from '../lib/workspace-repositories.mjs';
const { acquireBuildLease } = await import(coreModuleUrl('scripts/lib/build-resource-lock.mjs'));
const { assertWorkspaceLayout } = await import(coreModuleUrl('scripts/lib/development-environment.mjs'));
import { generateBuildProvenance } from '../../tools/generate-build-provenance-manifest.mjs';
import { completeNativeSyncBackup, nativeSyncBackupLimit } from '../lib/build-artifact-retention.mjs';
import { resolveCargoBuildDir, resolveCargoTargetDir } from '../lib/cargo-target-dir.mjs';
import { computeCoreDependencyUpdate, readCoreRustToolchain } from '../lib/core-dependency-sync.mjs';
import { portableSpawnSync, resolveHarmonyTool } from '../lib/harmony-toolchain.mjs';
import { STORAGE_BOOTSTRAP_RESOURCE, storageBootstrapIdentityBytes } from '../lib/storage-delivery-contract.mjs';
import { resolveHarmonyAbi, run } from './pipeline-runtime.mjs';
import { parseBuildProfile } from './signing-and-verify.mjs';
import { CORE_ROOT, REPO_ROOT, WORKSPACE_ROOT, fail, fileRecord } from './workspace-fingerprint.mjs';

export function resolveCoreProfile(profile = 'release') {
  if (!['release', 'smoke'].includes(profile)) fail('--core-profile must be release or smoke', 2);
  return profile;
}

export function abiStorageIdentityPath(abi, repoRoot = REPO_ROOT) {
  return resolve(repoRoot, '.reader-local/native-identities', resolveHarmonyAbi(abi), STORAGE_BOOTSTRAP_RESOURCE);
}

export function resolveStorageBootstrapIdentityPath(abi, repoRoot = REPO_ROOT) {
  const perAbi = abiStorageIdentityPath(abi, repoRoot);
  if (lstatSync(perAbi, { throwIfNoEntry: false })?.isFile()) return perAbi;
  return resolve(repoRoot, 'entry/src/main/resources/rawfile', STORAGE_BOOTSTRAP_RESOURCE);
}

export function nativeInputPaths(coreRoot = CORE_ROOT, env = process.env) {
  const abi = resolveHarmonyAbi(env.READER_HARMONY_ABI);
  const profile = resolveCoreProfile(env.READER_HARMONY_CORE_PROFILE);
  const base = resolve(resolveCargoTargetDir(coreRoot, env), 'harmony-napi', abi, ...(profile === 'smoke' ? ['smoke'] : []));
  return {
    identity: resolve(base, 'core-build-identity.json'),
    inputSnapshot: resolve(base, 'core-input-snapshot.json'),
    packageManifest: resolve(base, 'harmony-package-manifest.sha256'),
    buildEvidence: resolve(base, 'harmony-napi-build-evidence.txt'),
    nativeSo: resolve(base, 'package/libs', abi, 'libreader_core_napi.so'),
    storageContract: resolve(base, 'package/storage-contract.v1.json'),
  };
}

export function requireAcceptanceInputs(coreRoot = CORE_ROOT, env = process.env) {
  const inputs = nativeInputPaths(coreRoot, env);
  for (const [label, path] of Object.entries(inputs)) {
    if (!existsSync(path)) fail(`acceptance input missing (${label}): ${path}`);
  }
  return inputs;
}

export function nativeProvenanceArguments(env = process.env) {
  const abi = resolveHarmonyAbi(env.READER_HARMONY_ABI);
  const inputs = requireAcceptanceInputs(CORE_ROOT, env);
  return [
    '--abi', abi, '--core-repo', CORE_ROOT, '--harmony-repo', REPO_ROOT,
    '--rust-profile', resolveCoreProfile(env.READER_HARMONY_CORE_PROFILE),
    '--core-identity', inputs.identity, '--core-input-snapshot', inputs.inputSnapshot,
    '--napi-manifest', inputs.packageManifest, '--native-so', inputs.nativeSo,
    '--app-native-so', resolve(REPO_ROOT, 'entry/libs', abi, 'libreader_core_napi.so'),
    '--harmony-vendor', resolve(REPO_ROOT, 'entry/vendor/core-harmony'),
    '--storage-bootstrap-identity', resolveStorageBootstrapIdentityPath(abi),
    '--core-build-evidence', inputs.buildEvidence,
  ];
}

export function checkNativeInputs(env, hap) {
  const directory = mkdtempSync(join(tmpdir(), 'reader-ide-native-'));
  try {
    run(process.execPath, [resolve(REPO_ROOT, 'tools/generate-build-provenance-manifest.mjs'),
      ...nativeProvenanceArguments(env), '--allow-dirty',
      ...(hap ? ['--hap', hap, '--native-strip-tool', resolveHarmonyTool('objcopy', { env })] : ['--preflight']),
      '--output', resolve(directory, 'preflight.json')], { env });
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

export function prepareIdeNativeInputs({ check, rebuild, synchronize }) {
  try { return check(); } catch (error) {
    const diagnostic = error instanceof Error ? error.message : '';
    const rebuildRequired = error?.code === 'READER_IDE_NATIVE_PACKAGE_MISSING' ||
      /(?:^|\n)Error: (?:Core build identity does not match the Core worktree used for the manifest|Core build inputs changed; rebuild the Native\/SDK package)(?:\r?\n|$)/.test(diagnostic);
    const syncRequired = error?.code === 'READER_IDE_NATIVE_HOST_MISSING' ||
      /(?:^|\n)Error: Harmony (?:app native input does not match the NAPI package native library|vendored SDK does not match the NAPI package manifest)(?:\r?\n|$)/.test(diagnostic);
    // Corruption, skipped smoke, unsafe file types and unknown errors remain
    // hard failures. Only explicit missing/stale generated inputs are repaired.
    if (!rebuildRequired && !syncRequired) throw error;
    if (rebuildRequired) rebuild();
    synchronize();
    return check();
  }
}

export function ideNativeBuildEnvironment(env = process.env) {
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH';
  const search = (env[pathKey] || '').split(delimiter).filter(Boolean);
  // GUI applications need not inherit a login shell. Respect its configured
  // commands first, then the standard Cargo/Bun user installation locations.
  for (const path of [dirname(process.execPath),
    resolve(env.CARGO_HOME || join(homedir(), '.cargo'), 'bin'),
    resolve(env.BUN_INSTALL || join(homedir(), '.bun'), 'bin')]) {
    if (!search.includes(path)) search.push(path);
  }
  return { ...harmonySccacheEnv(env), [pathKey]: search.join(delimiter), READER_NODE: env.READER_NODE || env.NODE || process.execPath };
}

export function ideNativeInputState(corePaths, appNativePath, sdkPath) {
  let missing = false;
  for (const path of corePaths) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) fail('Native build input must be a regular file; refusing automatic refresh');
    if (!stat) missing = true;
  }
  const hostNative = lstatSync(appNativePath, { throwIfNoEntry: false });
  const hostSdk = lstatSync(sdkPath, { throwIfNoEntry: false });
  if ((hostNative && !hostNative.isFile()) || (hostSdk && !hostSdk.isDirectory())) {
    fail('Host Native/SDK inputs must be a regular file and real directory; refusing automatic refresh');
  }
  return missing ? 'rebuild' : (!hostNative || !hostSdk ? 'synchronize' : 'current');
}

export function rebuildIdeCoreNative(coreRoot, abi, profile, env) {
  const buildOptions = { cwd: coreRoot, stdio: 'inherit', env: { ...env, READER_NATIVE_BUILD_LOCKED: '1' } };
  try {
    run('bash', [resolve(coreRoot, 'scripts/build-harmony-napi.sh'), '--abi', abi, '--profile', profile], buildOptions);
  } finally {
    // IDE preflight holds the build lease, so the nested Core wrapper never owns pruning.
    if (env.READER_SKIP_INCREMENTAL_PRUNE !== '1') {
      try {
        run(process.execPath, [resolve(coreRoot, 'scripts/prune-cargo-incremental.mjs'), '--keep-per-crate', '2'], { cwd: coreRoot, env });
      } catch (error) { console.warn(`Cargo cache pruning failed: ${error.message}`); }
    }
  }
}

export function preflightIdeNative(env = process.env) {
  assertWorkspaceLayout(WORKSPACE_ROOT);
  const abi = resolveHarmonyAbi(env.READER_HARMONY_ABI);
  const profile = resolveCoreProfile(env.READER_HARMONY_CORE_PROFILE);
  const declaredAbis = parseBuildProfile(resolve(REPO_ROOT, 'entry/build-profile.json5')).buildOption?.externalNativeOptions?.abiFilters;
  if (!Array.isArray(declaredAbis) || declaredAbis.length !== 1 || declaredAbis[0] !== abi) {
    fail('IDE Native ABI must match the single entry build-profile ABI; isolated builds select --abi explicitly.');
  }
  const lease = acquireBuildLease(env);
  try {
    const cargoEnv = { ...lease.env, CARGO_TARGET_DIR: resolveCargoTargetDir(CORE_ROOT, lease.env) };
    const buildEnv = ideNativeBuildEnvironment({ ...cargoEnv, CARGO_BUILD_BUILD_DIR: resolveCargoBuildDir(CORE_ROOT, cargoEnv) });
    return prepareIdeNativeInputs({
      check() {
        const state = ideNativeInputState(Object.values(nativeInputPaths(CORE_ROOT, buildEnv)),
          resolve(REPO_ROOT, 'entry/libs', abi, 'libreader_core_napi.so'), resolve(REPO_ROOT, 'entry/vendor/core-harmony'));
        if (state === 'rebuild') throw Object.assign(new Error('Reader DevEco Native package is missing'), { code: 'READER_IDE_NATIVE_PACKAGE_MISSING' });
        if (state === 'synchronize') {
          throw Object.assign(new Error('Reader DevEco Native/SDK inputs are missing'), { code: 'READER_IDE_NATIVE_HOST_MISSING' });
        }
        return checkNativeInputs(buildEnv);
      },
      rebuild() {
        console.log('Reader DevEco: Core Native inputs changed; rebuilding the current local Core/SDK package.');
        rebuildIdeCoreNative(CORE_ROOT, abi, profile, buildEnv);
      },
      synchronize() { syncNative(buildEnv); },
    });
  } finally { lease.release(); }
}

// Synchronize local build inputs through the same provenance checker used by
// HAP builds. Never download a binary or silently accept an older package.
export function syncNative(env = process.env) {
  const keepBackups = nativeSyncBackupLimit(env);
  const abi = resolveHarmonyAbi(env.READER_HARMONY_ABI);
  const inputs = requireAcceptanceInputs(CORE_ROOT, env);
  const packageRoot = resolve(dirname(inputs.packageManifest), 'package');
  const localRoot = resolve(REPO_ROOT, '.reader-local/native-sync');
  for (const path of [localRoot, resolve(REPO_ROOT, 'entry/vendor'), resolve(REPO_ROOT, 'entry/libs', abi), resolve(REPO_ROOT, 'entry/src/main/resources/rawfile')]) {
    for (let parent = path; parent !== REPO_ROOT; parent = dirname(parent)) {
      const stat = lstatSync(parent, { throwIfNoEntry: false });
      if (stat && !stat.isDirectory()) fail('Native synchronization parents must be real directories');
    }
  }
  mkdirSync(localRoot, { recursive: true });
  const stage = mkdtempSync(join(localRoot, 'sync-'));
  const stagedSdk = join(stage, 'sdk');
  const stagedNative = join(stage, 'libreader_core_napi.so');
  const stagedBootstrap = join(stage, STORAGE_BOOTSTRAP_RESOURCE);
  const stagedAbiBootstrap = join(stage, `${abi}-${STORAGE_BOOTSTRAP_RESOURCE}`);
  const stagedLock = join(stage, 'core-dependency.json');
  const sdk = resolve(REPO_ROOT, 'entry/vendor/core-harmony');
  const native = resolve(REPO_ROOT, 'entry/libs', abi, 'libreader_core_napi.so');
  const bootstrap = resolve(REPO_ROOT, 'entry/src/main/resources/rawfile', STORAGE_BOOTSTRAP_RESOURCE);
  const abiBootstrap = abiStorageIdentityPath(abi);
  const lockPath = resolve(REPO_ROOT, 'scripts/core-dependency.json');
  const sdkBackup = join(stage, 'previous-sdk');
  const nativeBackup = join(stage, 'previous-native.so');
  const bootstrapBackup = join(stage, 'previous-storage-bootstrap.json');
  const abiBootstrapBackup = join(stage, `previous-${abi}-storage-bootstrap.json`);
  const lockBackup = join(stage, 'previous-core-dependency.json');
  let sdkMoved = false, nativeMoved = false, sdkInstalled = false, nativeInstalled = false, bootstrapMoved = false, bootstrapInstalled = false, abiBootstrapMoved = false, abiBootstrapInstalled = false, lockMoved = false, lockInstalled = false;
  try {
    if (!lstatSync(inputs.nativeSo).isFile()) fail('Native package must contain a regular SO');
    cpSync(packageRoot, stagedSdk, { recursive: true,
      filter: path => relative(packageRoot, path).split(sep)[0] !== 'libs' });
    copyFileSync(inputs.nativeSo, stagedNative);
    const coreIdentity = JSON.parse(readFileSync(inputs.identity, 'utf8'));
    const coreInputSnapshot = JSON.parse(readFileSync(inputs.inputSnapshot, 'utf8'));
    const storageContract = JSON.parse(readFileSync(inputs.storageContract, 'utf8'));
    const bootstrapBytes = storageBootstrapIdentityBytes(storageContract);
    writeFileSync(stagedBootstrap, bootstrapBytes, { flag: 'wx', mode: 0o644 });
    writeFileSync(stagedAbiBootstrap, bootstrapBytes, { flag: 'wx', mode: 0o644 });
    const depUpdate = computeCoreDependencyUpdate({
      lockPath,
      coreIdentity,
      coreInputSnapshot,
      storageContract,
      abi,
      rustToolchain: readCoreRustToolchain(CORE_ROOT),
    });
    if (depUpdate.updated) {
      writeFileSync(stagedLock, depUpdate.nextBytes, { flag: 'wx', mode: 0o644 });
    }
    const args = nativeProvenanceArguments(env);
    args[args.indexOf('--app-native-so') + 1] = stagedNative;
    args[args.indexOf('--harmony-vendor') + 1] = stagedSdk;
    args[args.indexOf('--storage-bootstrap-identity') + 1] = stagedBootstrap;
    run(process.execPath, [resolve(REPO_ROOT, 'tools/generate-build-provenance-manifest.mjs'),
      ...args, '--preflight', '--allow-dirty', '--output', join(stage, 'preflight.json')], { env });
    // The package contains SDK source/data, not executable tools. Some local
    // build filesystems add executable bits; do not propagate those into Git.
    for (const path of readdirSync(stagedSdk, { recursive: true })) {
      const entry = join(stagedSdk, path);
      if (lstatSync(entry).isFile()) chmodSync(entry, 0o644);
    }
    chmodSync(stagedNative, 0o644);
    // All source/package validation precedes mutation. Existing inputs are
    // retained privately, and a failed replacement restores both inputs.
    mkdirSync(dirname(native), { recursive: true });
    mkdirSync(dirname(sdk), { recursive: true });
    mkdirSync(dirname(bootstrap), { recursive: true });
    mkdirSync(dirname(abiBootstrap), { recursive: true });
    if (existsSync(sdk)) { renameSync(sdk, sdkBackup); sdkMoved = true; }
    if (existsSync(native)) { renameSync(native, nativeBackup); nativeMoved = true; }
    if (existsSync(bootstrap)) {
      if (!lstatSync(bootstrap).isFile()) fail('storage bootstrap expectation must be a regular file');
      renameSync(bootstrap, bootstrapBackup); bootstrapMoved = true;
    }
    if (existsSync(abiBootstrap)) {
      if (!lstatSync(abiBootstrap).isFile()) fail('per-ABI storage bootstrap expectation must be a regular file');
      renameSync(abiBootstrap, abiBootstrapBackup); abiBootstrapMoved = true;
    }
    if (depUpdate.updated && existsSync(lockPath)) {
      if (!lstatSync(lockPath).isFile()) fail('scripts/core-dependency.json must be a regular file');
      renameSync(lockPath, lockBackup); lockMoved = true;
    }
    renameSync(stagedSdk, sdk); sdkInstalled = true;
    renameSync(stagedNative, native); nativeInstalled = true;
    renameSync(stagedBootstrap, bootstrap); bootstrapInstalled = true;
    renameSync(stagedAbiBootstrap, abiBootstrap); abiBootstrapInstalled = true;
    if (depUpdate.updated) {
      renameSync(stagedLock, lockPath); lockInstalled = true;
    }
    console.log(JSON.stringify({ status: 'PASS', operation: 'sync-native', abi,
      nativeSha256: fileRecord(native).sha256, coreDependencyUpdated: depUpdate.updated,
      coreDependencyReason: depUpdate.reason, recovery: stage }));
  } catch (error) {
    if (lockInstalled) rmSync(lockPath);
    if (abiBootstrapInstalled) rmSync(abiBootstrap);
    if (bootstrapInstalled) rmSync(bootstrap);
    if (nativeInstalled) rmSync(native);
    if (sdkInstalled) rmSync(sdk, { recursive: true });
    if (lockMoved) renameSync(lockBackup, lockPath);
    if (abiBootstrapMoved) renameSync(abiBootstrapBackup, abiBootstrap);
    if (nativeMoved) renameSync(nativeBackup, native);
    if (sdkMoved) renameSync(sdkBackup, sdk);
    if (bootstrapMoved) renameSync(bootstrapBackup, bootstrap);
    throw error;
  }
  completeNativeSyncBackup(stage, abi, keepBackups);
}

export function generateAcceptanceProvenance(runDir, hap, hvigorVersion, buildCommand, buildClass, evidence, sdk, env, provenanceOptions = {}) {
  const stripTool = resolveHarmonyTool('objcopy');
  const output = resolve(runDir, `${buildClass}-${basename(hap, '.hap')}-provenance.json`);
  const { manifest } = generateBuildProvenance([
    ...nativeProvenanceArguments(env),
    ...(buildClass === 'iteration' ? ['--allow-dirty'] : []),
    '--hap', hap,
    '--output', output,
    '--native-strip-tool', stripTool,
    '--build-command', buildCommand,
    '--hvigor-version', hvigorVersion,
    '--sdk-version', `HarmonyOS ${sdk.version} (API ${sdk.apiVersion})`,
  ], { inspectedHap: { ...evidence.inspectedHap, assertUnchanged: evidence.assertUnchanged },
    buildClass, cacheStrippedNative: buildClass === 'iteration', ...provenanceOptions });
  return { path: basename(output), manifest };
}

function findExecutableOnPath(command, env) {
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH');
  if (!pathKey || !env[pathKey]) return undefined;
  for (const dir of env[pathKey].split(delimiter).filter(Boolean)) {
    const candidate = join(dir.replace(/^"|"$/g, ''), command);
    if (lstatSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
  }
  return undefined;
}

/** Probe whether sccache can wrap the Harmony SDK C++ compiler for bookturn_napi.
 * Returns the launcher path on success or '' to fall back cleanly to direct compilation. */
export function resolveBookturnCxxSccacheLauncher(sdkHome, probeRoot, abi = 'arm64-v8a', env = process.env) {
  if (env.READER_DISABLE_SCCACHE === '1' || process.platform === 'win32') return '';
  if (!sdkHome || !probeRoot) return '';
  const launcher = env.READER_SCCACHE_BIN?.trim() || findExecutableOnPath('sccache', env);
  if (!launcher || !lstatSync(launcher, { throwIfNoEntry: false })?.isFile()) return '';
  const clangxx = resolve(sdkHome, 'native/llvm/bin/clang++');
  if (!lstatSync(clangxx, { throwIfNoEntry: false })?.isFile()) return '';
  const target = abi === 'x86_64' ? 'x86_64-linux-ohos' : 'aarch64-linux-ohos';
  mkdirSync(probeRoot, { recursive: true });
  const stage = mkdtempSync(join(probeRoot, 'bookturn-sccache-probe-'));
  const probeSrc = join(stage, 'probe.cpp');
  const probeObj = join(stage, 'probe.o');
  try {
    writeFileSync(probeSrc, 'int reader_bookturn_sccache_probe(void){return 0;}\n', 'utf8');
    const result = portableSpawnSync(launcher, [clangxx, `--target=${target}`, '-c', probeSrc, '-o', probeObj], {
      env: harmonySccacheEnv(env),
      stdio: 'ignore',
      timeout: 10_000,
    });
    return result.error === undefined && result.status === 0 ? launcher : '';
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export function harmonySccacheEnv(env) {
  return { ...env, SCCACHE_CACHE_SIZE: env.SCCACHE_CACHE_SIZE || (['true', '1'].includes(env.CI) ? '10G' : '3G') };
}
