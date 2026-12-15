import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journeys } from './lib/vm-journey-cases.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const testRoot = new URL('../tests/', import.meta.url);
const testsByDomain = new Map(readdirSync(testRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'helpers')
  .map(entry => [entry.name, readdirSync(new URL(`${entry.name}/`, testRoot))
    .filter(name => name.endsWith('.test.ts')).sort().map(name => `tests/${entry.name}/${name}`)])
  .filter(([, files]) => files.length > 0).sort(([left], [right]) => left.localeCompare(right)));

// L0 static / source-scanning / structural guardrail host test files.
// Behavioral L1 host tests exclude these when running with `--behavioral`.
export const STATIC_HOST_TESTS = new Set([
  'tests/contracts/arkts-builder-binding.test.ts',
  'tests/contracts/core-wire.test.ts',
  'tests/contracts/reader-form-field-text-sync.test.ts',
  'tests/contracts/strict-harmony-hooks-guardrail.test.ts',
  'tests/delivery/architecture-ratchet.test.ts',
  'tests/delivery/vm-journey-ui-ids.test.ts',
  'tests/detail-reading/directory-toolbar-geometry.test.ts',
  'tests/detail-reading/reader-auto-page-highlight.test.ts',
  'tests/detail-reading/reader-control-native-motion.test.ts',
  'tests/detail-reading/reader-control-panel-contract.test.ts',
  'tests/detail-reading/reader-top-bar-subtitle.test.ts',
  'tests/navigation-geometry/design-size-contract.test.ts',
  'tests/navigation-geometry/layout-native-invariants.test.ts',
  'tests/navigation-geometry/option-group-contract.test.ts',
  'tests/navigation-geometry/overlay-chrome-lease.test.ts',
  'tests/navigation-geometry/page-chrome-adoption.test.ts',
  'tests/navigation-geometry/route-chrome-policy.test.ts',
  'tests/navigation-geometry/scroll-row-press.test.ts',
  'tests/navigation-geometry/source-journey-motion.test.ts',
  'tests/navigation-geometry/symbol-resource-guardrails.test.ts',
  'tests/navigation-geometry/ui-structural-guardrails.test.ts',
  'tests/search/search-behavior.test.ts',
  'tests/settings-sync-rss/harmony-capability-policy.test.ts',
  'tests/settings-sync-rss/local-recovery-policy.test.ts',
  'tests/source-management/chapter-pay-confirmation.test.ts',
  'tests/source-management/cookie-sso-policy.test.ts',
  'tests/source-management/host-capabilities.test.ts',
  'tests/source-management/source-check-sheet-contract.test.ts',
  'tests/source-management/source-login-session.test.ts',
  'tests/source-switch/core-receipt.test.ts',
  'tests/source-switch/filter-geometry.test.ts',
]);

// This file also has Host-only regressions that must run without reader-cli.
const WAVE_0_HOST_TRIAGE_TEST = 'tests/delivery/w0-host-triage.test.ts';

export const CORE_CLI_HOST_TESTS = new Set([
  'tests/bookshelf/local-book-rematerialization.test.ts',
  'tests/bookshelf/local-import-reconcile.test.ts',
  'tests/bookshelf/local-stage-recovery.test.ts',
  'tests/bookshelf/original-recovery.test.ts',
  'tests/bookshelf/portable-backup-behavior.test.ts',
  'tests/bookshelf/system-migration-topology-receipts.test.ts',
  'tests/delivery/real-core-cli-session.test.ts',
  WAVE_0_HOST_TRIAGE_TEST,
  'tests/detail-reading/bookmark-library-switch-recovery.test.ts',
  'tests/detail-reading/directory-rules-protocol.test.ts',
  'tests/detail-reading/manga-offline-menu.test.ts',
  'tests/detail-reading/p0-intent-and-offline-regressions.test.ts',
  'tests/detail-reading/reading-legacy-progress-receipts.test.ts',
  'tests/detail-reading/reading-progress-operation-protocol.test.ts',
  'tests/detail-reading/reading-progress-three-state.test.ts',
  'tests/detail-reading/reading-record-gateway-recovery.test.ts',
  'tests/detail-reading/stage2a-durability-regressions.test.ts',
  'tests/detail-reading/stale-catalog-recovery-core-rpc.test.ts',
  'tests/detail-reading/wave1-reading-progress-regressions.test.ts',
  'tests/downloads/download-cleanup-operation-recovery.test.ts',
  'tests/downloads/download-receipt-behavior.test.ts',
  'tests/downloads/download-restore-cleanup-interleaving.test.ts',
  'tests/downloads/storage-ownership-recovery.test.ts',
  'tests/downloads/text-owner-projection-cleanup.test.ts',
  'tests/downloads/wave8-download-regressions.test.ts',
  'tests/manga/manga-actions.test.ts',
  'tests/settings-sync-rss/rules-management.test.ts',
  'tests/settings-sync-rss/webdav-restore-cross-version.test.ts',
  'tests/settings-sync-rss/webdav-sync-orchestrator.test.ts',
  'tests/source-management/source-toggle-cookie-policy.test.ts',
  'tests/source-management/wave8-cookie-and-reading-regressions.test.ts',
  'tests/source-switch/intent-store-and-settle.test.ts',
]);

export const CORE_DEPENDENT_SCRIPTS_LIB_TESTS = new Set([
  'scripts/lib/foundation-contracts-har.test.mjs',
  'scripts/lib/hap-delivery-evidence.test.mjs',
  'scripts/lib/hap-deploy-optimizations.test.mjs',
  'scripts/lib/hap-native-preparation.test.mjs',
  'scripts/lib/hap-sandbox-copy.test.mjs',
  'scripts/lib/hap-storage-admission.test.mjs',
  'scripts/lib/regular-input-snapshot.test.mjs',
  'scripts/lib/storage-device-evidence.test.mjs',
]);

export const SDK_DEPENDENT_SCRIPTS_LIB_TESTS = new Set([
  'scripts/lib/check-message-entrypoints.test.mjs',
  'scripts/lib/chrome-sdk-contracts.test.mjs',
  'scripts/lib/control-sdk-contracts.test.mjs',
  'scripts/lib/fix-invariant-probes.test.mjs',
  'scripts/lib/symbol-sdk-resources.test.mjs',
  'scripts/lib/verification-impact-ast.test.mjs',
]);

export function isStaticHostTest(file) {
  return STATIC_HOST_TESTS.has(file);
}

export function isCoreCliHostTest(file) {
  return CORE_CLI_HOST_TESTS.has(file);
}

export function isCoreDependentScriptsLibTest(file) {
  return CORE_DEPENDENT_SCRIPTS_LIB_TESTS.has(file);
}

export function isSdkDependentScriptsLibTest(file) {
  return SDK_DEPENDENT_SCRIPTS_LIB_TESTS.has(file);
}

export function listScriptsLibTests(tier = 'all', { skipSdkGates = false, onlySdkGates = false } = {}) {
  if (skipSdkGates && onlySdkGates) {
    throw new Error('Cannot combine skipSdkGates and onlySdkGates');
  }
  const libDir = new URL('../scripts/lib/', import.meta.url);
  let all = readdirSync(libDir)
    .filter(name => name.endsWith('.test.mjs'))
    .sort()
    .map(name => `scripts/lib/${name}`);
  const allSet = new Set(all);
  const missingSdkTests = [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].filter(file => !allSet.has(file)).sort();
  if (missingSdkTests.length > 0) {
    throw new Error(`SDK_DEPENDENT_SCRIPTS_LIB_TESTS entries missing from scripts/lib: ${missingSdkTests.join(', ')}`);
  }
  if (onlySdkGates) {
    if (tier === 't0') {
      const coreOverlap = [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].filter(file => isCoreDependentScriptsLibTest(file)).sort();
      if (coreOverlap.length > 0) {
        throw new Error(`SDK_DEPENDENT_SCRIPTS_LIB_TESTS entries overlap CORE_DEPENDENT_SCRIPTS_LIB_TESTS under tier t0: ${coreOverlap.join(', ')}`);
      }
    }
    all = all.filter(file => isSdkDependentScriptsLibTest(file));
  } else if (skipSdkGates) {
    all = all.filter(file => !isSdkDependentScriptsLibTest(file));
  }
  if (tier === 't0') return all.filter(file => !isCoreDependentScriptsLibTest(file));
  if (tier === 't1') return all.filter(file => isCoreDependentScriptsLibTest(file));
  return all;
}

// These features share production seams. Paths outside known features need
// the full selection unless they are documentation or scoped Host tests.
const featureDomains = new Map([
  ['bookshelf', {
    hostDomains: ['bookshelf', 'contracts', 'search', 'detail-reading', 'downloads', 'navigation-geometry', 'settings-sync-rss', 'source-management'],
    vmJourneys: ['J1', 'J2', 'J3', 'J14'],
  }],
  ['discover', { hostDomains: ['search', 'bookshelf'], vmJourneys: ['J7', 'J8'] }],
  ['downloads', { hostDomains: ['delivery', 'detail-reading', 'downloads', 'manga', 'navigation-geometry'], vmJourneys: ['J5'] }],
  ['manga', {
    hostDomains: ['delivery', 'manga', 'detail-reading', 'source-management', 'source-switch', 'downloads', 'navigation-geometry'],
    vmJourneys: ['J6'],
  }],
  ['reading', {
    hostDomains: ['delivery', 'detail-reading', 'bookshelf', 'manga', 'downloads', 'source-management', 'source-switch', 'settings-sync-rss', 'navigation-geometry'],
    vmJourneys: ['J2', 'J4', 'J6', 'J8', 'J9', 'J10', 'J11', 'J12', 'J14'],
  }],
  ['search', {
    hostDomains: ['delivery', 'search', 'bookshelf', 'contracts', 'detail-reading', 'source-switch', 'navigation-geometry'],
    vmJourneys: ['J2', 'J3', 'J6', 'J8'],
  }],
  ['settings', { hostDomains: ['delivery', 'detail-reading', 'settings-sync-rss', 'source-management', 'navigation-geometry'], vmJourneys: ['J7', 'J8', 'J11', 'J12', 'J14'] }],
  ['source', {
    hostDomains: ['bookshelf', 'contracts', 'detail-reading', 'search', 'source-management', 'source-switch'],
    vmJourneys: ['J2', 'J6', 'J7', 'J12', 'J13'],
  }],
  ['sync', { hostDomains: ['settings-sync-rss'], vmJourneys: ['J7', 'J8', 'J14'] }],
]);

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function committedHostChanges(baseRef, headRef = 'HEAD') {
  const base = git(['rev-parse', '--verify', '--end-of-options', `${baseRef}^{tree}`]).trim();
  const head = git(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  if (headRef !== 'HEAD' && git(['rev-parse', '--verify', '--end-of-options', `${headRef}^{commit}`]).trim() !== head) {
    throw new Error('--head must match the checked-out commit');
  }
  const paths = git(['diff', '--name-only', '--no-renames', '-z', base, head, '--']).split('\0').filter(Boolean);
  return { base, head, paths };
}

function workingHostChanges(baseRef) {
  const base = git(['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`]).trim();
  const fork = git(['merge-base', base, 'HEAD']).trim();
  const tracked = git(['diff', '--no-renames', '--name-only', '-z', fork, '--']);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
  return [...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean);
}

export function isHostDocument(path) {
  return path.endsWith('.md') || path.startsWith('docs/') || path.startsWith('.reader-artifacts/');
}

function featureImpact(path) {
  const feature = /^entry\/src\/main\/ets\/features\/([^/]+)\//.exec(path)?.[1];
  return featureDomains.get(feature);
}

export function affectedHostDomains(paths) {
  const selected = new Set();
  for (const path of paths) {
    if (isHostDocument(path)) continue;
    if (path.startsWith('tests/helpers/')) return [...testsByDomain.keys()];
    const ownDomain = /^tests\/([^/]+)\//.exec(path)?.[1];
    if (ownDomain && testsByDomain.has(ownDomain)) {
      selected.add(ownDomain);
      continue;
    }
    const affected = featureImpact(path)?.hostDomains;
    if (affected === undefined) return [...testsByDomain.keys()];
    for (const domain of affected) selected.add(domain);
  }
  return [...selected].sort();
}

export function suggestedVmJourneys(paths) {
  const selected = new Set();
  for (const path of paths) {
    if (isHostDocument(path) || path.startsWith('tests/')) continue;
    const affected = featureImpact(path)?.vmJourneys;
    if (affected === undefined) return Object.keys(journeys);
    for (const journey of affected) selected.add(journey);
  }
  return Object.keys(journeys).filter(journey => selected.has(journey));
}

const usage = 'Usage: node scripts/test-host.mjs (--all | --static | --behavioral | --scripts-lib | --domain <name> | --changed-from <baseRef> [--committed]) [--static | --behavioral] [--tier <all|t0|t1>] [--skip-sdk-gates | --sdk-gates-only] [--no-scripts-lib] [--require-non-empty] [--report-json <path>]';

function parseHostTestArgs(args) {
  let layerMode = 'all';
  let tier;
  let selector;
  let value;
  let committed = false;
  let skipSdkGates = false;
  let sdkGatesOnly = false;
  let noScriptsLib = false;
  let requireNonEmpty = false;
  let reportJson;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help') {
      if (args.length !== 1) throw new Error(usage);
      return { help: true };
    }
    if (arg === '--static' || arg === '--behavioral') {
      const nextLayer = arg.slice(2);
      if (layerMode !== 'all' && layerMode !== nextLayer) {
        throw new Error(`Cannot combine --static and --behavioral\n${usage}`);
      }
      layerMode = nextLayer;
      continue;
    }
    if (arg === '--tier') {
      if (tier !== undefined) throw new Error(`Duplicate --tier\n${usage}`);
      if (i + 1 >= args.length) throw new Error(usage);
      const nextTier = args[++i];
      if (!['all', 't0', 't1'].includes(nextTier)) {
        throw new Error(`Invalid --tier ${nextTier}\n${usage}`);
      }
      tier = nextTier;
      continue;
    }
    if (arg === '--all') {
      if (selector) throw new Error(usage);
      selector = 'all';
      continue;
    }
    if (arg === '--scripts-lib') {
      if (selector) throw new Error(usage);
      selector = 'scripts-lib';
      continue;
    }
    if (arg === '--domain') {
      if (selector || i + 1 >= args.length) throw new Error(usage);
      selector = 'domain';
      value = args[++i];
      continue;
    }
    if (arg === '--changed-from') {
      if (selector || i + 1 >= args.length) throw new Error(usage);
      selector = 'changed-from';
      value = args[++i];
      continue;
    }
    if (arg === '--committed') {
      committed = true;
      continue;
    }
    if (arg === '--skip-sdk-gates') {
      skipSdkGates = true;
      continue;
    }
    if (arg === '--sdk-gates-only') {
      sdkGatesOnly = true;
      continue;
    }
    if (arg === '--no-scripts-lib') {
      noScriptsLib = true;
      continue;
    }
    if (arg === '--require-non-empty') {
      requireNonEmpty = true;
      continue;
    }
    if (arg === '--report-json') {
      if (reportJson !== undefined || i + 1 >= args.length) throw new Error(usage);
      reportJson = args[++i];
      continue;
    }
    throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);
  }

  tier ??= 'all';
  if (committed && selector !== 'changed-from') throw new Error(usage);
  if (skipSdkGates && sdkGatesOnly) {
    throw new Error(`Cannot combine --skip-sdk-gates and --sdk-gates-only\n${usage}`);
  }
  if (sdkGatesOnly && selector !== 'scripts-lib') {
    throw new Error(`--sdk-gates-only requires --scripts-lib\n${usage}`);
  }
  if (selector === 'scripts-lib' && layerMode !== 'all') {
    throw new Error(`--scripts-lib cannot be combined with --static or --behavioral\n${usage}`);
  }
  if (!selector) {
    if (layerMode === 'all' && tier === 'all') throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);
    selector = 'all';
  }
  return { help: false, layerMode, tier, selector, value, committed, skipSdkGates, sdkGatesOnly, noScriptsLib, requireNonEmpty, reportJson };
}

function writeTestReport(reportPath, payload) {
  if (!reportPath) return;
  const resolved = resolve(process.cwd(), reportPath);
  mkdirSync(dirname(resolved), { recursive: true });
  writeFileSync(resolved, JSON.stringify(payload, null, 2) + '\n');
}

function runNodeTestFiles(nodeArgs, testEnv) {
  const result = spawnSync(process.execPath, nodeArgs, {
    cwd: root,
    stdio: 'inherit',
    env: testEnv,
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function main(args) {
  const parsed = parseHostTestArgs(args);
  if (parsed.help) {
    console.log(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);
    return;
  }
  if (testsByDomain.size === 0) throw new Error('No Host tests found');
  const compileCacheDir = process.env.NODE_COMPILE_CACHE || join(tmpdir(), 'reader-harmony-node-compile-cache');
  const testEnv = { ...process.env, NODE_COMPILE_CACHE: compileCacheDir };

  if (parsed.selector === 'scripts-lib') {
    const libFiles = listScriptsLibTests(parsed.tier, {
      skipSdkGates: parsed.skipSdkGates,
      onlySdkGates: parsed.sdkGatesOnly,
    });
    const skippedSdkScriptsLibFiles = parsed.skipSdkGates
      ? listScriptsLibTests(parsed.tier).filter(file => isSdkDependentScriptsLibTest(file))
      : [];
    if (skippedSdkScriptsLibFiles.length > 0) {
      console.log(`Host SDK-dependent scripts/lib tests NOT_RUN (--skip-sdk-gates): ${skippedSdkScriptsLibFiles.join(', ')}`);
    }
    if (libFiles.length === 0) {
      console.log(`Host scripts/lib tests NOT_RUN (tier: ${parsed.tier}, no matching test files)`);
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: [], selectedFiles: [], executedFiles: [],
        scriptsLibFiles: [], executedScriptsLibFiles: [], skippedSdkScriptsLibFiles,
        status: parsed.requireNonEmpty ? 'FAIL_EMPTY' : 'NOT_RUN',
      });
      process.exitCode = parsed.requireNonEmpty ? 1 : 0;
      return;
    }
    console.log(`Host scripts/lib${parsed.sdkGatesOnly ? ' SDK-gate' : ''} tests (tier: ${parsed.tier}): ${libFiles.length} files`);
    const status = runNodeTestFiles(['--test', ...libFiles], { ...testEnv, READER_HOST_TEST_TIER: parsed.tier });
    writeTestReport(parsed.reportJson, {
      tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
      selectedDomains: [], selectedFiles: [], executedFiles: [],
      scriptsLibFiles: libFiles, executedScriptsLibFiles: libFiles, skippedSdkScriptsLibFiles,
      status: status === 0 ? 'PASS' : 'FAIL',
    });
    process.exitCode = status;
    return;
  }

  let domains;
  let changedPaths = [];
  if (parsed.selector === 'all') domains = [...testsByDomain.keys()];
  else if (parsed.selector === 'domain' && parsed.value && testsByDomain.has(parsed.value)) domains = [parsed.value];
  else if (parsed.selector === 'changed-from' && parsed.value) {
    changedPaths = parsed.committed ? committedHostChanges(parsed.value).paths : workingHostChanges(parsed.value);
    domains = affectedHostDomains(changedPaths);
  }
  else throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);

  const candidateFiles = domains.flatMap(domain => testsByDomain.get(domain) ?? []);
  const layerFiltered = parsed.layerMode === 'static'
    ? candidateFiles.filter(file => isStaticHostTest(file))
    : parsed.layerMode === 'behavioral'
      ? candidateFiles.filter(file => !isStaticHostTest(file))
      : candidateFiles;
  const files = parsed.tier === 't0'
    ? layerFiltered.filter(file => file === WAVE_0_HOST_TRIAGE_TEST || !isCoreCliHostTest(file))
    : parsed.tier === 't1'
      ? layerFiltered.filter(file => isCoreCliHostTest(file))
      : layerFiltered;
  const staticCount = files.filter(file => isStaticHostTest(file)).length;
  const behavioralCount = files.length - staticCount;
  const changedToolingPaths = changedPaths.some(path =>
    !isHostDocument(path) && (path.startsWith('scripts/') || path.startsWith('tools/')));
  const includeScriptsLib =
    !parsed.noScriptsLib &&
    parsed.layerMode !== 'static' &&
    (parsed.selector === 'all' ||
      (parsed.selector === 'domain' && parsed.value === 'delivery') ||
      (parsed.selector === 'changed-from' && changedToolingPaths));
  const scriptsLibFiles = includeScriptsLib ? listScriptsLibTests(parsed.tier, { skipSdkGates: parsed.skipSdkGates }) : [];
  const skippedSdkScriptsLibFiles = (includeScriptsLib && parsed.skipSdkGates)
    ? listScriptsLibTests(parsed.tier).filter(file => isSdkDependentScriptsLibTest(file))
    : [];
  if (skippedSdkScriptsLibFiles.length > 0) {
    console.log(`Host SDK-dependent scripts/lib tests NOT_RUN (--skip-sdk-gates): ${skippedSdkScriptsLibFiles.join(', ')}`);
  }

  if (files.length === 0 && scriptsLibFiles.length === 0) {
    const emptyIsFailure = parsed.requireNonEmpty;
    console.log(`Host tests NOT_RUN (mode: ${parsed.layerMode}, tier: ${parsed.tier}, no matching test files)`);
    writeTestReport(parsed.reportJson, {
      tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
      selectedDomains: domains, selectedFiles: [], executedFiles: [],
      scriptsLibFiles, executedScriptsLibFiles: [], skippedSdkScriptsLibFiles,
      status: emptyIsFailure ? 'FAIL_EMPTY' : 'NOT_RUN',
    });
    process.exitCode = emptyIsFailure ? 1 : 0;
    return;
  }

  let executedFiles = [];
  let executedScriptsLibFiles = [];
  if (files.length > 0) {
    console.log(`Host domains: ${domains.join(', ')}`);
    console.log(`Host test layer: ${parsed.layerMode}, tier: ${parsed.tier} (static: ${staticCount} files, behavioral: ${behavioralCount} files)`);
    const status = runNodeTestFiles(
      ['--import', './scripts/lib/register-reader-ts-module-loader.mjs', '--test', ...files],
      { ...testEnv, READER_HOST_TEST_TIER: parsed.tier },
    );
    if (status !== 0) {
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, selectedFiles: files, executedFiles: files,
        scriptsLibFiles, executedScriptsLibFiles: [], skippedSdkScriptsLibFiles,
        status: 'FAIL',
      });
      process.exitCode = status;
      return;
    }
    executedFiles = files;
  }
  if (scriptsLibFiles.length > 0) {
    console.log(`Host scripts/lib tests (tier: ${parsed.tier}): ${scriptsLibFiles.length} files`);
    const libStatus = runNodeTestFiles(['--test', ...scriptsLibFiles], { ...testEnv, READER_HOST_TEST_TIER: parsed.tier });
    if (libStatus !== 0) {
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, selectedFiles: files, executedFiles,
        scriptsLibFiles, executedScriptsLibFiles: scriptsLibFiles, skippedSdkScriptsLibFiles,
        status: 'FAIL',
      });
      process.exitCode = libStatus;
      return;
    }
    executedScriptsLibFiles = scriptsLibFiles;
  }
  const changedBuildToolchain = changedPaths.some(path =>
    !isHostDocument(path) && (
      path === 'scripts/deveco-build.mjs' ||
      path === 'scripts/test-toolchain-portability.mjs' ||
      path.startsWith('tools/')
    ));
  if (parsed.selector === 'changed-from' && parsed.layerMode !== 'static' && parsed.tier !== 't0' && changedBuildToolchain) {
    console.log('Host toolchain portability check: scripts/test-toolchain-portability.mjs');
    const tcStatus = runNodeTestFiles(['scripts/test-toolchain-portability.mjs'], testEnv);
    if (tcStatus !== 0) {
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, selectedFiles: files, executedFiles,
        scriptsLibFiles, executedScriptsLibFiles, skippedSdkScriptsLibFiles,
        status: 'FAIL',
      });
      process.exitCode = tcStatus;
      return;
    }
  }
  writeTestReport(parsed.reportJson, {
    tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
    selectedDomains: domains, selectedFiles: files, executedFiles,
    scriptsLibFiles, executedScriptsLibFiles, skippedSdkScriptsLibFiles,
    status: 'PASS',
  });
  process.exitCode = 0;
}

function isDirectCliInvocation() {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(process.argv[1]) === realpathSync(selfPath);
  } catch {
    return resolve(process.argv[1]) === selfPath;
  }
}

if (isDirectCliInvocation()) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
