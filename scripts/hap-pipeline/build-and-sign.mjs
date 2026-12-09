import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { contentSnapshot, coreBuildSnapshot } from '../../../Reader-Core/scripts/build-input-snapshot.mjs';
import { acquireBuildLease } from '../../../Reader-Core/scripts/lib/build-resource-lock.mjs';
import { assertWorkspaceLayout, harmonySdkContainerRoot } from '../../../Reader-Core/scripts/lib/development-environment.mjs';
import { assertSigningMaterialAuthority, readSigningAuthority } from '../../tools/reader-signing-authority.mjs';
import { generateBuildProvenance } from '../../tools/generate-build-provenance-manifest.mjs';
import { selectBundledSources } from '../../tools/verify-bundled-test-book-sources-live.mjs';
import { APP_IDENTITY_SCHEMA, assertAppVersion } from '../lib/app-build-identity.mjs';
import { assertAppIdentityUnchanged, prepareAppIdentity } from '../lib/app-build-context.mjs';
import { LEAN_OMITTED_FONT_FILES, currentCoreGate, leanReaderFontsSource, publishCoreGate,
  publishVerifiedHapRun, requiredHapResources } from '../lib/hap-delivery-evidence.mjs';
import { assertCleanMainline } from '../lib/hap-mainline-provenance.mjs';
import { runCompiledArkTsLoweringCheck } from '../check-arkts-compiled-lowering.mjs';
import { hapStageReceipt } from '../lib/hap-stage-receipt.mjs';
import { assertPrivateFilePermissions } from '../lib/private-file.cjs';
import { resolveHarmonyTool } from '../lib/harmony-toolchain.mjs';
import { startRegularInputSnapshots } from '../lib/regular-input-snapshot.mjs';
import { STORAGE_BOOTSTRAP_RESOURCE, publishStorageDeliveryContract } from '../lib/storage-delivery-contract.mjs';
import { DEFAULT_ARTIFACT_ROOT, acquireHapBuildWorkspace, applyHapRetention, planHapRetention,
  timestampId, writeJson } from './locks-and-retention.mjs';
import { checkNativeInputs, generateAcceptanceProvenance, nativeProvenanceArguments,
  resolveBookturnCxxSccacheLauncher, resolveCoreProfile, requireAcceptanceInputs,
  resolveStorageBootstrapIdentityPath } from './native-inputs.mjs';
import { BUNDLE_NAME, DEFAULT_SIGNING_PROFILE, LIVE_SOURCE_TIMEOUT_MS, beginBuildTracking, buildTimingBreakdown,
  capture, endBuildTracking, finishBuildAttempt, getActiveBuildAttempt, getActiveBuildTimings, gitRecord,
  isCleanArkTsCompileFailure, measureBuildStep, option, prepareDuringNativePreflight, recordBuildElapsed,
  requiredOption, resolveHarmonyAbi, retentionLimit, run, runNativePreflightWorker } from './pipeline-runtime.mjs';
import { copySourceSandbox, incrementalDaemonToken, prepareHvigorWrapperTools, readWrapperTools,
  resolveSandboxDependencies, writeSandboxFile } from './sandbox-sync.mjs';
import { assertIdeSigningUnchanged, bundledSourceEntry, composeSigningProfile, findBuiltHaps, freezeSigningMaterial,
  inspectBuiltHapForSeal, inspectHap, inspectHapAsync, parseBuildProfile, prepareIdeAppBuildIdentity,
  prepareIdeSigningProfile, profileIdentity, resolveSigningMode, signingMaterialSnapshot, syncSigning,
  validateLocalSigningProfile, verifiedProfileIdentity } from './signing-and-verify.mjs';
import { APP_CONTENT_INPUTS, BUILD_INPUTS, CONTRACT_EVIDENCE_POLICY_INPUT, CORE_ROOT,
  HARMONY_GATE_INPUTS, REPO_ROOT, WORKSPACE_ROOT,
  appContentRecords, assertGitRecordUnchanged, assertResolvedCorePackage, assertSnapshotUnchanged,
  controllerRequiresContractEvidence, controllerSnapshot, fail, fileRecord, sha256Bytes, snapshotDescriptor,
  snapshotSubset, workspaceContractSnapshot } from './workspace-fingerprint.mjs';

export {
  BUNDLE_NAME,
  resolveHarmonyAbi,
  isCleanArkTsCompileFailure,
  measureBuildStep,
  run,
  prepareDuringNativePreflight,
  runNativePreflightWorker,
  option,
  requiredOption,
  retentionLimit,
} from './pipeline-runtime.mjs';
export { hapMainlineSources } from './pipeline-runtime.mjs';
export { copySourceSandbox } from './sandbox-sync.mjs';
export {
  profileIdentity,
  inspectHap,
  inspectHapAsync,
  composeSigningProfile,
  resolveSigningMode,
  prepareIdeSigningProfile,
  assertIdeSigningUnchanged,
  prepareIdeAppBuildIdentity,
  freezeSigningMaterial,
  syncSigning,
  findBuiltHaps,
} from './signing-and-verify.mjs';
export {
  abiStorageIdentityPath,
  resolveCoreProfile,
  resolveStorageBootstrapIdentityPath,
  nativeInputPaths,
  requireAcceptanceInputs,
  prepareIdeNativeInputs,
  ideNativeBuildEnvironment,
  ideNativeInputState,
  preflightIdeNative,
  syncNative,
} from './native-inputs.mjs';

export function verifyIdeSignedHap(path, session, env = process.env) {
  const lease = acquireBuildLease(env);
  try {
    assertIdeSigningUnchanged(session);
    if (!session.appIdentity) fail('DevEco app identity was not configured before packaging');
    assertAppIdentityUnchanged(session.appIdentity, env);
    const artifact = inspectHap(path, 'signed', basename(path), requiredHapResources(REPO_ROOT), resolveHarmonyAbi(env.READER_HARMONY_ABI), session.appIdentity.expectedVersion);
    if (artifact.signature.status !== 'signed' || artifact.signature.verified !== true) {
      fail('DevEco build did not produce a verified signed HAP.');
    }
    // Verification must never refresh Native after packaging: a late source
    // change or stale Hvigor output must fail against the actual embedded SO.
    checkNativeInputs(lease.env, path);
    return artifact;
  } finally { lease.release(); }
}

function admittedHvigorVersion(hvigorw, cwd, env, cache, fingerprint) {
  if (fingerprint && lstatSync(cache, { throwIfNoEntry: false })?.isFile()) {
    assertPrivateFilePermissions(cache);
    try {
      const saved = JSON.parse(readFileSync(cache, 'utf8'));
      if (saved.fingerprint === fingerprint && typeof saved.version === 'string' && saved.version.length > 0) {
        return saved.version;
      }
    } catch { /* Recover a locally interrupted version cache write. */ }
  }
  const version = capture(hvigorw, ['--version'], { cwd, env });
  if (fingerprint) writeSandboxFile(cache, Buffer.from(JSON.stringify({ fingerprint, version })), 0o600);
  return version;
}

function validateBuildOptions(options, root = REPO_ROOT) {
  const allowed = ['--class', '--channel', '--abi', '--core-profile', '--incremental', '--lean-fonts', '--signing', '--live-sources', '--live-source-ids', '--keep-runs', '--artifact-root', '--contracts-scope', '--core-gate-receipt', '--rationale'];
  for (const key of options.keys()) if (!allowed.includes(key)) fail(`unknown build argument: ${key}`, 2);
  if (options.has('--channel') && !['DEV', 'RC', 'REL'].includes(requiredOption(options, '--channel'))) fail('--channel must be DEV, RC or REL', 2);
  resolveHarmonyAbi(option(options, '--abi', process.env.READER_HARMONY_ABI));
  const buildClass = option(options, '--class', 'iteration');
  if (!['iteration', 'acceptance'].includes(buildClass)) fail('--class must be iteration or acceptance', 2);
  if (buildClass === 'acceptance' && options.has('--incremental')) fail('--incremental is only supported for --class iteration', 2);
  if (options.get('--lean-fonts') === true) {
    if (buildClass !== 'iteration') fail('--lean-fonts is only supported for --class iteration', 2);
    const channel = option(options, '--channel', process.env.READER_APP_CHANNEL);
    if (channel && channel !== 'DEV') fail('--lean-fonts is only supported for DEV iteration builds', 2);
  }
  const coreProfile = resolveCoreProfile(option(options, '--core-profile', process.env.READER_HARMONY_CORE_PROFILE));
  if (buildClass === 'acceptance' && coreProfile !== 'release') fail('acceptance requires the Core release Rust profile', 2);
  if (options.get('--live-sources') === true) fail('--live-sources no longer starts the whole collection. Use --live-source-ids with exact IDs and --rationale, or run the explicit all-source tool plan separately.', 2);
  if (options.has('--live-source-ids') && !option(options, '--rationale', '').trim()) fail('Selected live sources require --rationale.', 2);
  if (options.has('--live-source-ids')) selectBundledSources(JSON.parse(readFileSync(resolve(root, 'entry/src/main/resources/rawfile/reader-tested-book-source-collection.json'), 'utf8')), requiredOption(options, '--live-source-ids').split(','));
  if (option(options, '--contracts-scope', 'none') !== 'none') {
    fail('Embedded contract runs have retired. Run scripts/test-host.mjs or scripts/vm-journeys.mjs directly.', 2);
  }
}

function parseSdkApiNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  const paren = trimmed.match(/\((\d+)\)\s*$/);
  if (paren) return Number(paren[1]);
  const semver = trimmed.match(/^(\d+)\.\d+\.\d+$/);
  if (semver && Number(semver[1]) >= 20) return Number(semver[1]);
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return undefined;
}

function preflightBuildPrerequisites(options) {
  assertWorkspaceLayout(WORKSPACE_ROOT);
  const abi = resolveHarmonyAbi(option(options, '--abi', process.env.READER_HARMONY_ABI));
  const coreProfile = resolveCoreProfile(option(options, '--core-profile', process.env.READER_HARMONY_CORE_PROFILE));
  const requestedSigning = option(options, '--signing', 'auto');
  if (!['auto', 'local', 'unsigned'].includes(requestedSigning)) {
    fail('--signing must be auto, local, or unsigned', 2);
  }
  const buildClass = option(options, '--class', 'iteration');
  if (requestedSigning !== 'unsigned') {
    readSigningAuthority();
    const localProfile = resolve(process.env.READER_HARMONY_SIGNING_PROFILE || DEFAULT_SIGNING_PROFILE);
    const signingMode = resolveSigningMode(requestedSigning, existsSync(localProfile));
    if (buildClass === 'acceptance' && signingMode !== 'local') {
      fail('acceptance build requires the local signed debug profile');
    }
    if (signingMode === 'local') {
      validateLocalSigningProfile(localProfile);
    }
  }
  const sdkHome = resolveHarmonyTool('sdkHome', { cwd: REPO_ROOT });
  for (const tool of ['hvigorw', 'ohpm', 'hvigorPlugin', 'java', 'openssl', 'signTool', 'objcopy']) {
    resolveHarmonyTool(tool, { cwd: REPO_ROOT });
  }
  const etsPkgPath = resolve(sdkHome, 'ets/oh-uni-package.json');
  if (existsSync(etsPkgPath)) {
    const sdkApi = Number(JSON.parse(readFileSync(etsPkgPath, 'utf8')).apiVersion);
    const projectProfile = parseBuildProfile(resolve(REPO_ROOT, 'build-profile.json5'));
    const defaultProduct = projectProfile?.app?.products?.find(item => item.name === 'default');
    for (const [field, raw] of [
      ['targetSdkVersion', defaultProduct?.targetSdkVersion],
      ['compatibleSdkVersion', defaultProduct?.compatibleSdkVersion],
    ]) {
      const requiredApi = parseSdkApiNumber(raw);
      if (Number.isFinite(sdkApi) && requiredApi !== undefined && sdkApi < requiredApi) {
        fail(`Selected HarmonyOS SDK (${sdkHome}, API ${sdkApi}) is older than ${field} (${raw}, API ${requiredApi}); ` +
          `configure READER_HARMONY_SDK_HOME, HVIGORW, and READER_HVIGOR_PLUGIN_PACKAGE to match API ${requiredApi}.`);
      }
    }
  }
  const sharedHvigorTools = resolve(process.env.HVIGOR_SHARED_TOOLS || resolve(homedir(), '.hvigor/wrapper/tools'));
  if (!existsSync(sharedHvigorTools) || !existsSync(resolve(sharedHvigorTools, 'node_modules/pnpm/package.json'))) {
    fail('prepared Hvigor wrapper tools are missing: ' + sharedHvigorTools);
  }
  requireAcceptanceInputs(CORE_ROOT, { ...process.env, READER_HARMONY_ABI: abi, READER_HARMONY_CORE_PROFILE: coreProfile });
}

export async function build(options, verifyManifestWithInspector) {
  validateBuildOptions(options);
  preflightBuildPrerequisites(options);
  const buildStarted = performance.now();
  const acceptance = option(options, '--class', 'iteration') === 'acceptance';
  if (acceptance) assertCleanMainline(gitRecord(REPO_ROOT, true), gitRecord(CORE_ROOT, true));
  const attempt = hapStageReceipt(resolve(REPO_ROOT, '.reader-artifacts/hap-attempts'), {});
  beginBuildTracking(attempt, process.env.READER_HAP_TIMINGS === '1');
  let beforeSnapshot;
  try {
    const harmony = measureBuildStep('gitHarmonyBefore', () => gitRecord(REPO_ROOT, acceptance));
    const core = measureBuildStep('gitCoreBefore', () => gitRecord(CORE_ROOT, acceptance));
    if (acceptance) assertCleanMainline(harmony, core);
    beforeSnapshot = startRegularInputSnapshots([
      { repo: REPO_ROOT, inputs: BUILD_INPUTS, label: 'Host build inputs' },
      { repo: REPO_ROOT, inputs: HARMONY_GATE_INPUTS, label: 'Host controller inputs' },
    ]);
    const coreBuildInputs = measureBuildStep('coreBuildInputs', () => coreBuildSnapshot(CORE_ROOT));
    const [source, controller] = await beforeSnapshot.result;
    const [sourceBeforeMs, controllerBeforeMs] = beforeSnapshot.timingsMs();
    getActiveBuildTimings()?.steps.set('sourceBefore', sourceBeforeMs);
    getActiveBuildTimings()?.steps.set('controllerBefore', controllerBeforeMs);
    beforeSnapshot.assertUnchanged();
    const inputs = {
      harmony, core, coreBuildInputs, source, controller,
    };
    measureBuildStep('bindAttemptInputs', () => attempt.bindInputs(inputs));
    const built = await buildImpl(options, inputs, buildStarted, verifyManifestWithInspector);
    finishBuildAttempt();
    return built;
  } catch (error) {
    finishBuildAttempt(error);
    error.message = attempt.redact(error.message);
    throw error;
  } finally {
    await beforeSnapshot?.stop();
    endBuildTracking();
  }
}

async function buildImpl(options, inputs, buildStarted, verifyManifestWithInspector) {
  assertWorkspaceLayout(WORKSPACE_ROOT);
  const activeBuildAttempt = getActiveBuildAttempt();
  const activeBuildTimings = getActiveBuildTimings();
  const buildClass = option(options, '--class', 'iteration');
  const abi = resolveHarmonyAbi(option(options, '--abi', process.env.READER_HARMONY_ABI));
  const coreProfile = resolveCoreProfile(option(options, '--core-profile', process.env.READER_HARMONY_CORE_PROFILE));
  const incremental = options.get('--incremental') === true;
  const leanFonts = options.get('--lean-fonts') === true;
  const requiredResourceProfile = leanFonts ? 'lean-iteration' : 'full';
  const omittedLeanFontInputs = leanFonts ? LEAN_OMITTED_FONT_FILES.map(name => join('entry', 'src', 'main', 'resources', 'rawfile', name)) : [];
  const omittedLeanFontArchiveEntries = leanFonts ? LEAN_OMITTED_FONT_FILES.map(name => `resources/rawfile/${name}`) : [];
  const nativeEnvironment = { ...process.env, READER_HARMONY_ABI: abi, READER_HARMONY_CORE_PROFILE: coreProfile };
  const { harmony: sourceGitBefore, core: coreGitBefore, source: sourceBefore, controller: harmonyGateBefore } = inputs;
  const sourceRecord = name => sourceBefore.files.find(file => file.path === name.replaceAll('\\', '/'));
  const requestedSigning = option(options, '--signing', 'auto');
  if (!['auto', 'local', 'unsigned'].includes(requestedSigning)) {
    fail('--signing must be auto, local, or unsigned', 2);
  }
  if (requestedSigning !== 'unsigned') readSigningAuthority();
  const localProfile = resolve(process.env.READER_HARMONY_SIGNING_PROFILE || DEFAULT_SIGNING_PROFILE);
  const signingMode = resolveSigningMode(requestedSigning, existsSync(localProfile));
  if (buildClass === 'acceptance' && signingMode !== 'local') fail('acceptance build requires the local signed debug profile');
  if (signingMode === 'local' && !existsSync(localProfile)) {
    fail(`local signing profile is missing: ${localProfile}`);
  }
  let signingProfile;
  let signingBefore;
  if (signingMode === 'local') {
    validateLocalSigningProfile(localProfile);
    signingProfile = composeSigningProfile(parseBuildProfile(resolve(REPO_ROOT, 'build-profile.json5'), sourceRecord('build-profile.json5')),
      parseBuildProfile(localProfile));
    for (const config of signingProfile.app?.signingConfigs ?? []) activeBuildAttempt?.protect(config.material);
    measureBuildStep('signingAdmission', () => assertSigningMaterialAuthority(signingProfile, verifiedProfileIdentity));
    signingBefore = { configuration: fileRecord(localProfile, 'local-signing-config'),
      material: measureBuildStep('signingMaterialBefore', () => signingMaterialSnapshot(signingProfile)) };
  }

  const coreGateFile = option(options, '--core-gate-receipt', process.env.READER_CORE_GATE_RECEIPT);
  if (buildClass === 'acceptance' && coreGateFile) currentCoreGate(coreGateFile, CORE_ROOT);
  const precomputedRecords = appContentRecords(sourceBefore, harmonyGateBefore);
  const bootstrapRelativePath = `entry/src/main/resources/rawfile/${STORAGE_BOOTSTRAP_RESOURCE}`;
  const rawBootstrapPath = resolve(REPO_ROOT, bootstrapRelativePath);
  const abiBootstrapPath = resolveStorageBootstrapIdentityPath(abi);
  const abiBootstrapOverride = abiBootstrapPath !== rawBootstrapPath && existsSync(abiBootstrapPath)
    ? readFileSync(abiBootstrapPath) : undefined;
  const resourceRecords = abiBootstrapOverride ? new Map(precomputedRecords) : precomputedRecords;
  if (abiBootstrapOverride) {
    resourceRecords.set(bootstrapRelativePath, {
      path: bootstrapRelativePath, type: 'file', mode: 0o644,
      bytes: abiBootstrapOverride.length, sha256: sha256Bytes(abiBootstrapOverride),
    });
  }
  const requiredResources = measureBuildStep('requiredResourcesBefore', () =>
    requiredHapResources(REPO_ROOT, { precomputedRecords: resourceRecords, leanFonts }));

  const buildLease = measureBuildStep('buildWorkspace', () => acquireHapBuildWorkspace(abi, incremental));
  const sandboxRoot = buildLease.path;
  const sandboxRepo = resolve(sandboxRoot, 'Reader-for-HarmonyOS');
  const pipelineMarker = resolve(sandboxRepo, '.reader-pipeline-session.json');
  const incompleteBuild = resolve(sandboxRoot, 'build-in-progress');
  let markerWritten = false;
  let unpublishedRunDir = null;
  let afterSnapshots;
  let preserveIncrementalCache = false;
  try {
    const readAppIdentity = () => measureBuildStep('appIdentity', () => prepareAppIdentity(REPO_ROOT, APP_CONTENT_INPUTS, { abi,
      channel: option(options, '--channel', process.env.READER_APP_CHANNEL), buildClass, signed: signingMode === 'local',
      requiredResourceProfile, precomputedRecords }));
    const readWorkspaceContract = () => measureBuildStep('workspaceContractBefore', () => workspaceContractSnapshot());
    const nativeArgs = measureBuildStep('nativePreflightArguments', () => [resolve(REPO_ROOT, 'tools/generate-build-provenance-manifest.mjs'),
      ...nativeProvenanceArguments(nativeEnvironment), '--preflight', '--output', resolve(sandboxRoot, 'native-preflight.json'),
      ...(buildClass === 'iteration' ? ['--allow-dirty'] : []),
    ]);
    let prepared;
    if (buildClass === 'iteration' && !options.has('--live-source-ids')) {
      const nativePreflightTask = Promise.resolve().then(() => {
        const started = performance.now();
        try {
          generateBuildProvenance(nativeArgs.slice(1), {
            buildClass,
            precomputedGit: { core: coreGitBefore, harmony: sourceGitBefore },
            precomputedCoreSnapshot: inputs.coreBuildInputs,
          });
        } finally {
          activeBuildTimings?.steps.set('nativePreflight', performance.now() - started);
        }
      });
      const [, workspaceContract, appIdentity, wrapperTools] = await Promise.all([
        nativePreflightTask,
        Promise.resolve().then(() => readWorkspaceContract()),
        Promise.resolve().then(() => readAppIdentity()),
        Promise.resolve().then(() => readWrapperTools(buildClass, incremental, true)),
      ]);
      prepared = { workspaceContract, appIdentity, wrapperTools };
      measureBuildStep('toolchain.verifyPreparedInputs', () => prepared.wrapperTools.assertUnchanged());
    } else {
      measureBuildStep('nativePreflight', () => run(process.execPath, nativeArgs));
    }
    const artifactRoot = resolve(option(options, '--artifact-root', DEFAULT_ARTIFACT_ROOT));
    const keepRuns = retentionLimit(options);
    const retention = measureBuildStep('retention', () => applyHapRetention(planHapRetention(artifactRoot, keepRuns, 1)));
    console.log(JSON.stringify({ stage: 'artifactRetention', keepRuns, ...retention }));
    const contractPolicy = JSON.parse(readFileSync(resolve(REPO_ROOT, CONTRACT_EVIDENCE_POLICY_INPUT), 'utf8'));
    if (contractPolicy.schemaVersion !== 2 || contractPolicy.name !== 'reader-harmony-contract-evidence-policy' ||
        contractPolicy.contractsReceiptRequired !== 'when-executed' || contractPolicy.defaultScope !== 'none' ||
        !controllerRequiresContractEvidence(harmonyGateBefore)) {
      fail('current HAP controller requires the contract evidence policy');
    }
    const workspaceContractBefore = prepared?.workspaceContract ?? readWorkspaceContract();
    const contractToolchainBefore = contentSnapshot(WORKSPACE_ROOT, []);
    console.log(JSON.stringify({ stage: 'harmonyContracts', status: 'NOT_RUN', scope: 'none', fullSuite: 'NOT_RUN' }));
    if (options.has('--live-source-ids')) {
      const liveStarted = performance.now();
      console.log(JSON.stringify({ stage: 'liveBookSources', event: 'start', deadlineMs: LIVE_SOURCE_TIMEOUT_MS }));
      try {
        run(process.execPath, ['tools/verify-bundled-test-book-sources-live.mjs', '--source-ids', requiredOption(options, '--live-source-ids'), '--rationale', requiredOption(options, '--rationale')], {
          cwd: REPO_ROOT, stdio: 'inherit', env: buildLease.env, timeoutMs: LIVE_SOURCE_TIMEOUT_MS,
        });
        console.log(JSON.stringify({ stage: 'liveBookSources', event: 'end', status: 'PASS', milliseconds: Math.ceil(performance.now() - liveStarted) }));
      } catch (error) {
        console.log(JSON.stringify({ stage: 'liveBookSources', event: 'end', status: 'FAIL', milliseconds: Math.ceil(performance.now() - liveStarted) }));
        throw error;
      }
    }

    const appIdentity = prepared?.appIdentity ?? readAppIdentity();
    if (leanFonts && appIdentity.expectedVersion.channel !== 'DEV') {
      fail('--lean-fonts is only supported for DEV iteration builds', 2);
    }
    console.log(JSON.stringify({ stage: 'appBuildIdentity', ...appIdentity.expectedVersion, requiredResourceProfile }));
    const hvigorw = resolveHarmonyTool('hvigorw', { cwd: REPO_ROOT });
    const hvigorUserHome = resolve(sandboxRoot, 'hvigor-user-home');
    const resolvedSdkContainer = harmonySdkContainerRoot(resolveHarmonyTool('sdkHome', { cwd: REPO_ROOT }))?.containerRoot;
    const sdkEnvironment = resolvedSdkContainer ? {
      DEVECO_SDK_HOME: process.env.DEVECO_SDK_HOME || resolvedSdkContainer,
      HOS_SDK_HOME: process.env.HOS_SDK_HOME || resolvedSdkContainer,
    } : {};
    let existingDaemon = incremental && existsSync(hvigorUserHome);
    const stopSandboxDaemon = () => {
      if (!existingDaemon) return;
      if (!lstatSync(sandboxRepo).isDirectory()) fail('incremental HAP cache requires a real sandbox project');
      run(hvigorw, ['--stop-daemon'], { cwd: sandboxRepo, stdio: 'inherit', env: { ...buildLease.env, ...sdkEnvironment, HVIGOR_USER_HOME: hvigorUserHome } });
      existingDaemon = false;
    };
    if (incremental && lstatSync(incompleteBuild, { throwIfNoEntry: false })) {
      if (!lstatSync(sandboxRepo).isDirectory() || !lstatSync(resolve(sandboxRepo, 'entry')).isDirectory()) {
        fail('incremental HAP cache recovery requires real build directories');
      }
      stopSandboxDaemon();
      for (const output of ['.hvigor', 'entry/.cxx', 'entry/build', 'foundation-contracts/build']) {
        rmSync(resolve(sandboxRepo, output), { recursive: true, force: true });
      }
    }
    const moduleProfilePath = resolve(sandboxRepo, 'entry/build-profile.json5');
    const moduleProfile = parseBuildProfile(resolve(REPO_ROOT, 'entry/build-profile.json5'), sourceRecord('entry/build-profile.json5'));
    if (!moduleProfile.buildOption?.externalNativeOptions) fail('entry Native build options are missing');
    moduleProfile.buildOption.externalNativeOptions.abiFilters = [abi];
    const bookturnCxxLauncher = measureBuildStep('toolchain.bookturnSccacheProbe', () =>
      resolveBookturnCxxSccacheLauncher(resolveHarmonyTool('sdkHome', { cwd: REPO_ROOT }), sandboxRoot, abi, buildLease.env));
    if (bookturnCxxLauncher) {
      const existingArgs = (moduleProfile.buildOption.externalNativeOptions.arguments || '').trim();
      if (!/CMAKE_CXX_COMPILER_LAUNCHER/.test(existingArgs)) {
        const escaped = /\s/.test(bookturnCxxLauncher) ? `"${bookturnCxxLauncher}"` : bookturnCxxLauncher;
        moduleProfile.buildOption.externalNativeOptions.arguments =
          existingArgs ? `${existingArgs} -DCMAKE_CXX_COMPILER_LAUNCHER=${escaped}` : `-DCMAKE_CXX_COMPILER_LAUNCHER=${escaped}`;
      }
    }
    const overrides = new Map([['entry/build-profile.json5', { bytes: Buffer.from(JSON.stringify(moduleProfile, null, 2) + '\n'),
      mode: sourceRecord('entry/build-profile.json5').mode }]]);
    if (abiBootstrapOverride) {
      overrides.set(bootstrapRelativePath, { bytes: abiBootstrapOverride, mode: 0o644 });
    }
    if (leanFonts) {
      const fontRel = 'entry/src/main/ets/ui/foundation/ReaderFonts.ets';
      const fontRecord = sourceRecord(fontRel);
      const fontBytes = readFileSync(resolve(REPO_ROOT, fontRel));
      if (sha256Bytes(fontBytes) !== fontRecord.sha256) {
        fail(`Build input changed while building ${fontRel}`);
      }
      overrides.set(fontRel, { bytes: Buffer.from(leanReaderFontsSource(fontBytes.toString('utf8'))), mode: fontRecord.mode });
    }
    if (signingMode === 'local') {
      overrides.set('build-profile.json5', { bytes: Buffer.from(JSON.stringify(signingProfile, null, 2) + '\n'), mode: 0o600 });
    }
    const sandboxBefore = measureBuildStep('copySourceSandbox', () =>
      copySourceSandbox(REPO_ROOT, sandboxRepo, sandboxRoot, { before: sourceBefore, incremental,
        overrides, omitted: [join('entry', 'libs', abi === 'arm64-v8a' ? 'x86_64' : 'arm64-v8a'), ...omittedLeanFontInputs] }));
    const effectiveModuleProfile = fileRecord(moduleProfilePath, 'module-build-profile.json');
    const effectiveProfile = fileRecord(resolve(sandboxRepo, 'build-profile.json5'), 'build-profile.json5');
    const identityInputPath = resolve(sandboxRepo, '.reader-app-build.json');
    writeSandboxFile(identityInputPath, Buffer.from(JSON.stringify(appIdentity.expectedVersion, null, 2) + '\n'), 0o644);
    const expectedVendor = measureBuildStep('dependencies', () =>
      resolveSandboxDependencies(sandboxRoot, sandboxRepo, sourceBefore, incremental));

    const buildArgs = [
      'assembleHap', '--mode', 'module',
      '-p', 'product=default', '-p', 'module=entry@default', '-p', 'buildMode=debug',
      ...(incremental ? ['--parallel', '--incremental', '--daemon'] : ['--no-daemon', '--no-incremental']),
    ];
    const buildCommand = `${hvigorw} ${buildArgs.join(' ')}`;
    const startedAt = new Date().toISOString();
    const wrapperTools = prepared?.wrapperTools ?? readWrapperTools(buildClass, incremental);
    const { sharedHvigorTools, packageManager } = wrapperTools;
    if (prepared) measureBuildStep('toolchain.verifyPreparedInputs', () => wrapperTools.assertUnchanged());
    const sourceTools = wrapperTools.sourceTools ?? (incremental ? measureBuildStep('toolchain.snapshot', () =>
      contentSnapshot(sharedHvigorTools, ['.'])) : undefined);
    const wrapperToolFingerprint = incremental ? sha256Bytes(JSON.stringify({
      sharedHvigorTools, hvigorw, wrapper: fileRecord(hvigorw).sha256, packageManager, tools: sourceTools.fingerprint,
      project: snapshotSubset(sourceBefore, ['hvigor', 'hvigor-config.json5']).fingerprint,
    })) : undefined;
    const isolatedHvigorTools = resolve(hvigorUserHome, 'wrapper/tools');
    measureBuildStep('toolchain.prepare', () =>
      prepareHvigorWrapperTools(sharedHvigorTools, isolatedHvigorTools, wrapperToolFingerprint, sourceTools, stopSandboxDaemon));
    const signingKey = Buffer.from(sha256Bytes(JSON.stringify([signingMode, signingBefore, effectiveProfile.sha256])));
    const pipelineToken = incremental ? incrementalDaemonToken(sandboxRoot, {
      abi, coreProfile, signing: signingKey.toString(), wrapperToolFingerprint,
      sdkHome: resolveHarmonyTool('sdkHome', { cwd: REPO_ROOT }), toolchain: appIdentity.contentSnapshot.buildIdentityInputs.toolchain,
      jobs: buildLease.env.READER_BUILD_JOBS, cargo: buildLease.env.CARGO_BUILD_JOBS,
      cmake: buildLease.env.CMAKE_BUILD_PARALLEL_LEVEL, lowPriority: buildLease.env.READER_BUILD_LOW_PRIORITY === '1',
    }, stopSandboxDaemon) : randomUUID();
    activeBuildAttempt?.protect(pipelineToken);
    writeSandboxFile(pipelineMarker, Buffer.from(JSON.stringify({
      token: pipelineToken, profileSha256: effectiveProfile.sha256, appIdentitySha256: fileRecord(identityInputPath).sha256,
    })), 0o600);
    markerWritten = true;
    const pathKey = Object.keys(buildLease.env).find(key => key.toUpperCase() === 'PATH') || 'PATH';
    const javaBinDir = dirname(resolveHarmonyTool('java', { cwd: REPO_ROOT }));
    const currentPathEntries = (buildLease.env[pathKey] || '').split(delimiter).filter(Boolean);
    const hvigorPath = currentPathEntries.some(entry => entry.toLowerCase() === javaBinDir.toLowerCase())
      ? buildLease.env[pathKey]
      : [javaBinDir, ...currentPathEntries].join(delimiter);
    const buildEnvironment = {
      ...buildLease.env,
      [pathKey]: hvigorPath,
      ...sdkEnvironment,
      READER_HARMONY_ABI: abi,
      READER_HARMONY_CORE_PROFILE: coreProfile,
      HVIGOR_USER_HOME: hvigorUserHome,
      npm_config_cache: resolve(sandboxRoot, 'npm-cache'),
      READER_HAP_PIPELINE_ROOT: sandboxRepo,
      READER_HAP_PIPELINE_TOKEN: pipelineToken,
    };
    const outputDir = resolve(sandboxRepo, 'entry/build/default/outputs/default');
    const signingStamp = resolve(sandboxRoot, 'signing-input.sha256');
    if (incremental) {
      const stamp = lstatSync(signingStamp, { throwIfNoEntry: false });
      if (!stamp?.isFile() || !readFileSync(signingStamp).equals(signingKey)) {
        rmSync(resolve(outputDir, 'entry-default-signed.hap'), { force: true });
      }
      writeSandboxFile(incompleteBuild, Buffer.from(`${process.pid}\n`), 0o600);
    }
    const versionFingerprint = wrapperToolFingerprint && !process.env.HVIGORW
      ? sha256Bytes(JSON.stringify([wrapperToolFingerprint, appIdentity.contentSnapshot.buildIdentityInputs.toolchain]))
      : undefined;
    const hvigorVersion = measureBuildStep('hvigorVersion', () =>
      admittedHvigorVersion(hvigorw, sandboxRepo, buildEnvironment, resolve(sandboxRoot, 'hvigor-version.json'), versionFingerprint));
    const hvigorStarted = performance.now();
    const hvigorResult = run(hvigorw, buildArgs, {
      cwd: sandboxRepo,
      stdio: 'inherit',
      env: buildEnvironment,
      allowFailure: incremental,
    });
    if (hvigorResult.status !== 0) {
      if (incremental && isCleanArkTsCompileFailure(hvigorResult)) {
        for (const name of ['entry-default-signed.hap', 'entry-default-unsigned.hap']) {
          rmSync(resolve(outputDir, name), { force: true });
        }
        preserveIncrementalCache = true;
      }
      const stderr = typeof hvigorResult.stderr === 'string' ? hvigorResult.stderr.trim() : '';
      const stdout = typeof hvigorResult.stdout === 'string' ? hvigorResult.stdout.trim() : '';
      fail(`${hvigorw} failed (${hvigorResult.status}): ${stderr || stdout || '<no output>'}`);
    }
    const hvigorFinished = performance.now();
    const finishedAt = new Date().toISOString();
    measureBuildStep('arktsCompiledLowering', () =>
      runCompiledArkTsLoweringCheck({ rootDir: sandboxRepo, buildMode: 'debug' }));
    afterSnapshots = measureBuildStep('startSourceSnapshotsAfter', () => startRegularInputSnapshots([
      { repo: sandboxRepo, inputs: BUILD_INPUTS, label: 'Isolated build inputs' },
      { repo: REPO_ROOT, inputs: BUILD_INPUTS, label: 'Host build inputs' },
    ]));
    if (signingMode === 'local') {
      const signingAfter = { configuration: fileRecord(localProfile, 'local-signing-config'),
        material: measureBuildStep('signingMaterialAfter', () => signingMaterialSnapshot(signingProfile)) };
      if (JSON.stringify(signingBefore) !== JSON.stringify(signingAfter)) {
        fail('signing configuration or material changed during build; sync the local profile before rebuilding');
      }
    }

    const builtNames = findBuiltHaps(outputDir, signingMode, buildClass);
    const runId = `${timestampId()}-${sourceGitBefore.commit.slice(0, 8)}-${sourceBefore.fingerprint.slice(0, 8)}`;
    const publishedRunDir = resolve(artifactRoot, runId);
    const runDir = resolve(artifactRoot, `.staging-${runId}-${process.pid}`);
    if (existsSync(publishedRunDir) || existsSync(runDir)) {
      fail(`artifact run already exists: ${publishedRunDir}`);
    }
    mkdirSync(runDir, { recursive: true, mode: 0o700 });
    unpublishedRunDir = runDir;

    const artifactPaths = measureBuildStep('copyArtifacts', () => builtNames.map(name => {
      const destination = resolve(runDir, name);
      copyFileSync(resolve(outputDir, name), destination, constants.COPYFILE_FICLONE);
      return destination;
    }));
    const expectedBundledSources = sourceRecord(`entry/src/main/${bundledSourceEntry}`);
    if (!expectedBundledSources) fail('bundled source input is missing from the build snapshot');
    const acceptance = buildClass === 'acceptance';
    let controllerAfter;
    let workspaceContractAfter;
    let harmonyGitAfter;
    let coreGitAfter;
    const collectAfterChecks = () => {
      if (controllerAfter !== undefined) return;
      controllerAfter = measureBuildStep('controllerAfter', () => controllerSnapshot());
      assertSnapshotUnchanged(harmonyGateBefore, controllerAfter, 'Harmony build controller and gate inputs');
      workspaceContractAfter = measureBuildStep('workspaceContractAfter', () => workspaceContractSnapshot());
      assertSnapshotUnchanged(workspaceContractBefore, workspaceContractAfter, 'workspace HAP contract and skill inputs');
      harmonyGitAfter = measureBuildStep('gitHarmonyAfter', () => gitRecord(REPO_ROOT, acceptance));
      assertGitRecordUnchanged(sourceGitBefore, harmonyGitAfter, 'Harmony source worktree');
      coreGitAfter = measureBuildStep('gitCoreAfter', () => gitRecord(CORE_ROOT, acceptance));
      assertGitRecordUnchanged(coreGitBefore, coreGitAfter, 'Core source worktree');
    };
    const inspected = new Map();
    for (let index = 0; index < artifactPaths.length; index += 1) {
      const path = artifactPaths[index];
      const started = performance.now();
      try {
        inspected.set(path, await inspectBuiltHapForSeal(path,
          basename(path).endsWith('-signed.hap') ? 'signed' : 'unsigned', basename(path),
          requiredResources, abi, appIdentity.expectedVersion, expectedBundledSources, omittedLeanFontArchiveEntries,
          index === 0 ? collectAfterChecks : undefined));
      } finally { recordBuildElapsed('inspectHap', started); }
    }
    const artifacts = [...inspected.values()].map(evidence => evidence.artifact);
    if (buildClass === 'acceptance' && !artifacts.some((artifact) => artifact.kind === 'signed')) {
      fail('acceptance build did not produce a signed artifact');
    }

    const waitingForSnapshots = performance.now();
    const [sandboxAfter, sourceAfter] = await afterSnapshots.result;
    activeBuildTimings?.steps.set('awaitSourceSnapshotsAfter', performance.now() - waitingForSnapshots);
    const [sandboxSnapshotMs, sourceSnapshotMs] = afterSnapshots.timingsMs();
    activeBuildTimings?.steps.set('sandboxAfter', sandboxSnapshotMs);
    activeBuildTimings?.steps.set('sourceAfter', sourceSnapshotMs);
    assertSnapshotUnchanged(sandboxBefore, sandboxAfter, 'isolated build inputs');
    measureBuildStep('resolvedDependenciesAfter', () => assertResolvedCorePackage(sandboxRepo, expectedVendor));
    if (incremental) preserveIncrementalCache = true;
    assertSnapshotUnchanged(sourceBefore, sourceAfter, 'source worktree build inputs');
    collectAfterChecks();
    measureBuildStep('appIdentityAfter', () => assertAppIdentityUnchanged(appIdentity, nativeEnvironment,
      { precomputedRecords: appContentRecords(sourceAfter, controllerAfter) }));

    writeJson(resolve(runDir, 'app-content-snapshot.json'), appIdentity.contentSnapshot);
    writeJson(resolve(runDir, 'app-release-ledger.json'), appIdentity.ledger);
    writeJson(resolve(runDir, 'source-snapshot.json'), sourceBefore);
    copyFileSync(moduleProfilePath, resolve(runDir, effectiveModuleProfile.path), constants.COPYFILE_FICLONE);
    writeJson(resolve(runDir, 'controller-snapshot.json'), harmonyGateBefore);
    writeJson(resolve(runDir, 'workspace-contract-snapshot.json'), workspaceContractBefore);
    writeJson(resolve(runDir, 'contract-toolchain-snapshot.json'), contractToolchainBefore);
    const contracts = publishUnrunContractEvidence(runDir);
    let acceptanceProvenance = null;
    const nativeProvenance = [];
    for (const [artifactPath, evidence] of inspected) {
      const { artifact } = evidence;
      const { path: provenance, manifest: provenanceManifest } = measureBuildStep('provenance', () => generateAcceptanceProvenance(
        runDir,
        artifactPath,
        hvigorVersion,
        buildCommand,
        buildClass,
        evidence,
        appIdentity.contentSnapshot.buildIdentityInputs.toolchain.sdk.ets,
        nativeEnvironment,
        buildClass === 'iteration' ? { precomputedGit: { core: coreGitAfter, harmony: harmonyGitAfter }, precomputedCoreSnapshotVerified: true } : {},
      ));
      nativeProvenance.push(provenance);
      artifact.storageContract = measureBuildStep('storageDelivery', () =>
        publishStorageDeliveryContract(runDir, artifact, provenanceManifest));
      if (buildClass === 'acceptance' && artifact.kind === 'signed') acceptanceProvenance = provenance;
    }
    const vendoredNapiPath = `entry/libs/${abi}/libreader_core_napi.so`;
    const { bytes, sha256 } = sourceRecord(vendoredNapiPath);
    const vendoredNapi = { path: vendoredNapiPath, bytes, sha256 };
    const manifest = {
      schemaVersion: 2,
      deliveryEvidenceVersion: 1,
      storageEvidenceVersion: 1,
      appIdentitySchema: APP_IDENTITY_SCHEMA,
      expectedVersion: appIdentity.expectedVersion,
      appContentInputs: fileRecord(resolve(runDir, 'app-content-snapshot.json'), 'app-content-snapshot.json'),
      appReleaseLedger: fileRecord(resolve(runDir, 'app-release-ledger.json'), 'app-release-ledger.json'),
      name: 'reader-harmonyos-hap-run',
      abi,
      effectiveModuleProfile,
      nativeProvenance,
      nativeProvenanceInputs: nativeProvenance.map(path => fileRecord(resolve(runDir, path), path)),
      runId,
      buildClass,
      incremental,
      coreProfile,
      requiredResourceProfile,
      ...(leanFonts ? { omittedOptionalResources: [...LEAN_OMITTED_FONT_FILES] } : {}),
      acceptanceEligible: false,
      startedAt,
      finishedAt,
      source: {
        harmony: sourceGitBefore,
        core: coreGitBefore,
        buildInputs: {
          fingerprint: sourceBefore.fingerprint,
          fileCount: sourceBefore.fileCount,
          snapshot: 'source-snapshot.json',
        },
        effectiveBuildProfile: {
          mode: signingMode,
          bytes: effectiveProfile.bytes,
          sha256: effectiveProfile.sha256,
          secretMaterialArchived: false,
        },
        vendoredCoreNapi: vendoredNapi,
      },
      gates: {
        coreDevelopment: buildClass === 'acceptance' && coreGateFile ? publishCoreGate(coreGateFile, runDir, CORE_ROOT) : { status: 'NOT_RUN' },
        requiredResourceBytes: 'PASS',
        harmonyContracts: 'NOT_RUN',
        contracts,
        contractToolchainInputs: snapshotDescriptor(contractToolchainBefore, 'contract-toolchain-snapshot.json'),
        controllerInputs: {
          fingerprint: harmonyGateBefore.fingerprint,
          fileCount: harmonyGateBefore.fileCount,
          snapshot: 'controller-snapshot.json',
        },
        workspaceContractInputs: {
          fingerprint: workspaceContractBefore.fingerprint,
          fileCount: workspaceContractBefore.fileCount,
          snapshot: 'workspace-contract-snapshot.json',
        },
        liveBookSources: options.has('--live-source-ids') ? 'PASS' : 'NOT_RUN',
        selectedLiveBookSourceIds: options.has('--live-source-ids') ? requiredOption(options, '--live-source-ids').split(',') : [],
        fullLiveBookSourceCollection: 'NOT_RUN',
        liveBookSourceEvidence: {
          transport: 'reader-cli/ureq',
          scope: 'Core CLI L1-L5 diagnostic',
          harmonyHostEquivalent: false,
          harmonyHostJourney: 'OPEN',
        },
        arktsTypeCheck: 'PASS',
        nonIncrementalBuild: incremental ? 'NOT_RUN' : 'PASS',
        bundledSourceBytes: 'PASS',
      },
      toolchain: {
        packageManager,
        hvigorw,
        hvigorVersion,
        buildCommand,
      },
      artifacts,
      acceptanceProvenance,
      evidenceBoundary: {
        packageBuild: 'PASS',
        vmInstall: 'OPEN',
        physicalInstall: 'OPEN',
        featureInteraction: 'OPEN',
        userAcceptance: 'OPEN',
      },
    };
    const manifestPath = resolve(runDir, 'manifest.json');
    measureBuildStep('writeManifest', () => writeJson(manifestPath, manifest));
    const sealedVerified = measureBuildStep('sealVerify', () => verifyManifestWithInspector(manifestPath, (candidate, kind, name, resources, actualAbi, version) => {
      const evidence = inspected.get(candidate);
      if (!evidence || evidence.artifact.kind !== kind || evidence.artifact.path !== name || actualAbi !== abi ||
          JSON.stringify(resources) !== JSON.stringify(evidence.artifact.requiredResources)) {
        fail('staging manifest disagrees with the verified HAP');
      }
      evidence.assertUnchanged(candidate);
      assertAppVersion(version, evidence.artifact.appVersion, 'HAP');
      return { ...evidence.artifact };
    }));
    if (incremental) writeSandboxFile(signingStamp, signingKey, 0o600);
    preserveIncrementalCache = false;
    const recoveryMarkerCleanupError = measureBuildStep('publish', () => publishVerifiedHapRun(runDir, publishedRunDir, () => {
      afterSnapshots.assertUnchanged();
      for (const [artifactPath, evidence] of inspected) evidence.assertUnchanged(artifactPath);
    }, incremental ? incompleteBuild : undefined));
    unpublishedRunDir = null;
    if (recoveryMarkerCleanupError) {
      console.warn(`Published HAP run ${runId}. The recovery marker remains at ${incompleteBuild}. ` +
        `The next incremental build requires cache recovery. ${recoveryMarkerCleanupError.message}`);
    }
    const publishedManifestPath = resolve(publishedRunDir, 'manifest.json');
    console.log(JSON.stringify({
      status: 'PASS',
      runId,
      appBuildId: appIdentity.expectedVersion.appBuildId,
      expectedVersion: appIdentity.expectedVersion,
      buildClass,
      incremental,
      timingsMs: { pre: Math.round(hvigorStarted - buildStarted), hvigor: Math.round(hvigorFinished - hvigorStarted),
        post: Math.round(performance.now() - hvigorFinished) },
      ...(activeBuildTimings ? { timingBreakdownMs: buildTimingBreakdown() } : {}),
      contractsScope: contracts.scope,
      harmonyContracts: manifest.gates.harmonyContracts,
      selectedStatus: contracts.selectedStatus,
      fullSuite: contracts.fullSuite,
      manifest: publishedManifestPath,
      artifacts: artifacts.map(({ kind, path, sha256, signature }) => ({ kind, path, sha256, signature })),
    }));
    return { runId, manifestPath: publishedManifestPath,
      verified: { ...sealedVerified, path: publishedManifestPath, directory: publishedRunDir } };
  } finally {
    try {
      await afterSnapshots?.stop();
      if (unpublishedRunDir !== null) rmSync(unpublishedRunDir, { recursive: true, force: true });
      if (markerWritten) rmSync(pipelineMarker, { force: true });
      if (incremental && preserveIncrementalCache) {
        try { rmSync(incompleteBuild, { force: true }); }
        catch { /* Retain recovery marker so the next incremental build cleans the cache. */ }
      }
    } finally { buildLease.release(); }
  }
}

function publishUnrunContractEvidence(runDir) {
  const inventory = readdirSync(resolve(REPO_ROOT, 'tools')).filter(name => /^test-.*\.mjs$/.test(name) && !/-server\.mjs$/.test(name)).sort();
  mkdirSync(resolve(runDir, 'contracts'), { recursive: true });
  const path = resolve(runDir, 'contracts/policy.json');
  copyFileSync(resolve(REPO_ROOT, CONTRACT_EVIDENCE_POLICY_INPUT), path);
  return { scope: 'none', selectedStatus: 'NOT_RUN', fullSuite: 'NOT_RUN', selected: [], omitted: inventory,
    inventoryCount: inventory.length, policy: fileRecord(path, 'contracts/policy.json') };
}
