import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FEATURE_DOMAINS,
  affectedHostSelection as computeAffectedHostSelection,
  filterHostTestFiles,
  isHostDocument,
  listHostTestsByDomain,
} from './lib/host-test-selection.mjs';
import { journeys } from './lib/vm-journey-cases.mjs';
import { checkBehavioralTestGuardrail } from './lib/behavioral-test-guardrail.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const testsByDomain = listHostTestsByDomain(root);

// L0 static / source-scanning / structural guardrail host test files.
// Behavioral L1 host tests exclude these when running with `--behavioral`.
export const STATIC_HOST_TESTS = new Set([
  'tests/contracts/arkts-builder-binding.test.ts',
  'tests/contracts/core-wire.test.ts',
  'tests/contracts/reader-form-field-text-sync.test.ts',
  'tests/contracts/strict-harmony-hooks-guardrail.test.ts',
  'tests/delivery/architecture-ratchet.test.ts',
  'tests/delivery/vm-journey-ui-ids.test.ts',
  'tests/detail-reading/b4c-fonts-directory-ime-tts-static.test.ts',
  'tests/detail-reading/cover-change-contract.test.ts',
  'tests/detail-reading/directory-toolbar-geometry.test.ts',
  'tests/detail-reading/reader-auto-page-highlight.test.ts',
  'tests/detail-reading/reader-control-native-motion.test.ts',
  'tests/detail-reading/reader-control-panel-contract.test.ts',
  'tests/detail-reading/reader-top-bar-subtitle.test.ts',
  'tests/detail-reading/wb03-truth-appearance-content.test.ts',
  'tests/detail-reading/wb03-truth-button-press.test.ts',
  'tests/detail-reading/wb03-truth-detail-model.test.ts',
  'tests/downloads/w6-h5-downloads-ui.test.ts',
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
  'tests/navigation-geometry/w7-h4-tab-toast-gate.test.ts',
  'tests/navigation-geometry/wave-a-1b-static-wiring.test.ts',
  'tests/search/search-behavior.test.ts',
  'tests/settings-sync-rss/harmony-capability-policy.test.ts',
  'tests/settings-sync-rss/local-recovery-policy.test.ts',
  'tests/source-management/bundled-source-hardening.test.ts',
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
  'tests/bookshelf/d2-5-2-already-finalized-proof.test.ts',
  'tests/bookshelf/local-book-rematerialization.test.ts',
  'tests/bookshelf/local-import-reconcile.test.ts',
  'tests/bookshelf/local-stage-recovery.test.ts',
  'tests/bookshelf/n11-local-import-reconcile-states.test.ts',
  'tests/bookshelf/original-recovery.test.ts',
  'tests/bookshelf/readable-add-cancellation.test.ts',
  'tests/bookshelf/recovery-rollback-b1a.test.ts',
  'tests/bookshelf/portable-backup-behavior.test.ts',
  'tests/bookshelf/system-migration-topology-receipts.test.ts',
  'tests/bookshelf/wave-a-original-protection.test.ts',
  'tests/bookshelf/wb01-clear-management-batch-real-core.test.ts',
  'tests/delivery/real-core-cli-session.test.ts',
  WAVE_0_HOST_TRIAGE_TEST,
  'tests/detail-reading/bookmark-library-switch-recovery.test.ts',
  'tests/detail-reading/directory-offset-passthrough.test.ts',
  'tests/detail-reading/directory-online-target-core.test.ts',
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
  'tests/detail-reading/wb01-reading-legacy-settle.test.ts',
  'tests/detail-reading/wb01-reading-offline-evidence.test.ts',
  'tests/downloads/b2b-manga-cache-lifecycle.test.ts',
  'tests/downloads/b3b-downloads-lifecycle.test.ts',
  'tests/downloads/download-cleanup-operation-recovery.test.ts',
  'tests/downloads/download-cross-entry-consistency.test.ts',
  'tests/downloads/download-reading-boundary.test.ts',
  'tests/downloads/download-receipt-behavior.test.ts',
  'tests/downloads/download-restore-cleanup-interleaving.test.ts',
  'tests/downloads/r5-offline-addedat-clear.test.ts',
  'tests/downloads/storage-ownership-recovery.test.ts',
  'tests/downloads/text-owner-projection-cleanup.test.ts',
  'tests/downloads/wave-a-1a-4-d2-3-3-real-core.test.ts',
  'tests/downloads/wave8-download-regressions.test.ts',
  'tests/downloads/wb01-clear-restore-cleanup-real-core.test.ts',
  'tests/downloads/wb01-clear-storage-cleanup-lost-reply.test.ts',
  'tests/manga/manga-actions.test.ts',
  'tests/search/search-page-dispatch-core.test.ts',
  'tests/settings-sync-rss/rules-management.test.ts',
  'tests/settings-sync-rss/webdav-restore-cross-version.test.ts',
  'tests/settings-sync-rss/webdav-sync-orchestrator.test.ts',
  'tests/source-management/source-toggle-cookie-policy.test.ts',
  'tests/source-management/wave8-cookie-and-reading-regressions.test.ts',
  'tests/source-switch/intent-store-and-settle.test.ts',
  'tests/source-switch/stage3-2e-2-regressions.test.ts',
]);

export const CORE_DEPENDENT_SCRIPTS_LIB_TESTS = new Set([
  'scripts/lib/foundation-contracts-har.test.mjs',
  'scripts/lib/hap-build-mode.test.mjs',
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
  'scripts/lib/module-mutable-state-audit.test.mjs',
  'scripts/lib/reader-session-context-gate.test.mjs',
  'scripts/lib/symbol-sdk-resources.test.mjs',
  'scripts/lib/ui-consumption-guardrails.test.mjs',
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

export { isHostDocument };

function featureImpact(path) {
  const feature = /^entry\/src\/main\/ets\/features\/([^/]+)\//.exec(path)?.[1];
  return FEATURE_DOMAINS.get(feature);
}

export function affectedHostSelection(paths, options = {}) {
  return computeAffectedHostSelection(paths, {
    rootDir: root,
    isStaticHostTest,
    isCoreCliHostTest,
    wave0HostTriageTest: WAVE_0_HOST_TRIAGE_TEST,
    useCache: true,
    ...options,
  });
}

export function affectedHostDomains(paths, options = {}) {
  return affectedHostSelection(paths, options).domains;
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

function runNodeTestSuite(nodeArgs, testEnv) {
  const selected = nodeArgs.slice(nodeArgs.indexOf('--test') + 1);
  const expected = new Set();
  const counts = { totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0 };
  const executed = [];
  const fail = (failStatus, invalidReason, status = 1) => ({
    status, counts, executed, failStatus, invalidReason,
  });
  for (const file of selected) {
    if (expected.has(file)) return fail('FAIL_INCOMPLETE_FILES', `Duplicate test selection: ${file}`);
    expected.add(file);
  }

  const directory = mkdtempSync(join(tmpdir(), 'reader-host-'));
  try {
    const path = join(directory, 'files.ndjson');
    // A child may exit before the reporter opens its destination.
    writeFileSync(path, '');
    const result = spawnSync(process.execPath, [
      '--test-reporter=spec',
      '--test-reporter-destination=stdout',
      '--test-reporter=./scripts/lib/t1-file-evidence.mjs',
      '--test-reporter-destination=' + path,
      ...nodeArgs,
    ], { cwd: root, encoding: 'utf8', env: testEnv, maxBuffer: 64 * 1024 * 1024 });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) return fail('FAIL', result.error.message);

    // Node's aggregate counts an empty file as one pass. Only use real worker
    // summaries, including on failures, and never credit a selected path by default.
    const observed = new Map();
    for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
      const worker = JSON.parse(line);
      const file = relative(root, worker.file).split(sep).join('/');
      if (!expected.has(file) || observed.has(file)) {
        return fail('FAIL_INCOMPLETE_FILES', `Unexpected or duplicate worker summary: ${file}`);
      }
      observed.set(file, worker.counts);
      counts.totalTests += worker.counts.tests;
      counts.passedTests += worker.counts.passed;
      counts.failedTests += worker.counts.failed;
      counts.skippedTests += worker.counts.skipped;
      if (worker.counts.passed > 0) executed.push(file);
    }
    executed.sort();
    if (result.status !== 0) {
      return fail('FAIL', result.signal ? `received ${result.signal}` : undefined, result.status ?? 1);
    }
    if (counts.totalTests === 0) {
      return fail('FAIL_EMPTY_TESTS', 'executed 0 test cases across selected files');
    }
    if (counts.skippedTests >= counts.totalTests) {
      return fail('FAIL_ALL_SKIPPED', `all ${counts.totalTests} executed test case(s) were skipped`);
    }
    if (counts.passedTests === 0) {
      return fail('FAIL_ZERO_PASSED', `executed ${counts.totalTests} test case(s) with 0 passed (all skipped, todo, or cancelled)`);
    }
    // T1 requires a pass per file. Only an actual, non-empty set of skipped
    // cases can exempt a worker on another tier, never an empty suite.
    const strict = testEnv.READER_HOST_TEST_TIER === 't1';
    const missing = selected.filter(file => {
      const summary = observed.get(file);
      if (!summary || summary.tests === 0) return true;
      return summary.passed === 0 && (strict || summary.skipped !== summary.tests);
    });
    if (missing.length > 0) {
      const reason = strict ? 'T1 files with no passing test' : 'Files with no test evidence';
      return fail('FAIL_INCOMPLETE_FILES', `${reason}: ${missing.join(', ')}`);
    }
    return { status: 0, counts, executed, failStatus: 'PASS' };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runNodeScript(nodeArgs, testEnv) {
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
  const testEnv = { ...process.env, NODE_COMPILE_CACHE: compileCacheDir, NO_COLOR: '1' };
  delete testEnv.FORCE_COLOR;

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
      if (parsed.requireNonEmpty) {
        console.error(`Host scripts/lib tests failed: zero matching test files (tier: ${parsed.tier})`);
      }
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: [], behavioralDomains: [], globalStructuralTests: [], targetedTests: [],
        selectedFiles: [], executedFiles: [],
        scriptsLibFiles: [], executedScriptsLibFiles: [], skippedSdkScriptsLibFiles,
        totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0,
        status: parsed.requireNonEmpty ? 'FAIL_EMPTY' : 'NOT_RUN',
      });
      process.exitCode = parsed.requireNonEmpty ? 1 : 0;
      return;
    }
    console.log(`Host scripts/lib${parsed.sdkGatesOnly ? ' SDK-gate' : ''} tests (tier: ${parsed.tier}): ${libFiles.length} files`);
    const run = runNodeTestSuite(['--test', ...libFiles], { ...testEnv, READER_HOST_TEST_TIER: parsed.tier });
    if (run.invalidReason) {
      console.error(`Host scripts/lib tests failed: ${run.invalidReason}`);
    }
    writeTestReport(parsed.reportJson, {
      tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
      selectedDomains: [], behavioralDomains: [], globalStructuralTests: [], targetedTests: [],
      selectedFiles: [], executedFiles: [],
      scriptsLibFiles: libFiles, executedScriptsLibFiles: run.executed, skippedSdkScriptsLibFiles,
      ...run.counts,
      status: run.status === 0 ? 'PASS' : run.failStatus,
    });
    process.exitCode = run.status;
    return;
  }

  let domains;
  let files;
  let behavioralDomains = [];
  let globalStructuralTests = [];
  let targetedTests = [];
  let changedPaths = [];
  let changedBuildToolchain = false;
  const filterOptions = {
    layerMode: parsed.layerMode,
    tier: parsed.tier,
    isStaticHostTest,
    isCoreCliHostTest,
    wave0HostTriageTest: WAVE_0_HOST_TRIAGE_TEST,
  };
  if (parsed.selector === 'all') {
    domains = [...testsByDomain.keys()];
    behavioralDomains = [...domains];
    const candidateFiles = domains.flatMap(domain => testsByDomain.get(domain) ?? []);
    files = filterHostTestFiles(candidateFiles, filterOptions);
  } else if (parsed.selector === 'domain' && parsed.value && testsByDomain.has(parsed.value)) {
    domains = [parsed.value];
    behavioralDomains = [parsed.value];
    const candidateFiles = testsByDomain.get(parsed.value) ?? [];
    files = filterHostTestFiles(candidateFiles, filterOptions);
  } else if (parsed.selector === 'changed-from' && parsed.value) {
    changedPaths = parsed.committed ? committedHostChanges(parsed.value).paths : workingHostChanges(parsed.value);
    const selection = affectedHostSelection(changedPaths, {
      tier: parsed.tier,
      layerMode: parsed.layerMode,
    });
    domains = selection.domains;
    changedBuildToolchain = selection.toolchainPortability;
    files = selection.selectedFiles;
    behavioralDomains = selection.behavioralDomains;
    globalStructuralTests = selection.globalStructuralTests;
    targetedTests = selection.targetedTests;
  }
  else throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);

  const staticCount = files.filter(file => isStaticHostTest(file)).length;
  const behavioralCount = files.length - staticCount;

  if (parsed.layerMode !== 'static' && parsed.selector !== 'scripts-lib') {
    const guardrail = checkBehavioralTestGuardrail(root, STATIC_HOST_TESTS);
    if (!guardrail.ok) {
      for (const violation of guardrail.violations) {
        console.error(`Behavioral test guardrail failed: ${violation}`);
      }
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, behavioralDomains, globalStructuralTests, targetedTests,
        selectedFiles: files, executedFiles: [],
        scriptsLibFiles: [], executedScriptsLibFiles: [], skippedSdkScriptsLibFiles: [],
        totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0,
        status: 'FAIL_GUARDRAIL',
      });
      process.exitCode = 1;
      return;
    }
  }
  const changedToolingPaths = changedPaths.some(path =>
    !isHostDocument(path) && (
      path.startsWith('scripts/') ||
      path.startsWith('tools/') ||
      path.startsWith('entry/src/main/ets/') ||
      path.startsWith('entry/src/main/resources/') ||
      path.startsWith('.github/workflows/')
    ));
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
    if (emptyIsFailure) {
      console.error(`Host tests failed: zero matching test files (selector: ${parsed.selector}, mode: ${parsed.layerMode}, tier: ${parsed.tier})`);
    }
    writeTestReport(parsed.reportJson, {
      tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
      selectedDomains: domains, behavioralDomains, globalStructuralTests, targetedTests,
      selectedFiles: [], executedFiles: [],
      scriptsLibFiles, executedScriptsLibFiles: [], skippedSdkScriptsLibFiles,
      totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0,
      status: emptyIsFailure ? 'FAIL_EMPTY' : 'NOT_RUN',
    });
    process.exitCode = emptyIsFailure ? 1 : 0;
    return;
  }

  let executedFiles = [];
  let executedScriptsLibFiles = [];
  const totals = { totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0 };
  const addCounts = (counts) => {
    totals.totalTests += counts.totalTests;
    totals.passedTests += counts.passedTests;
    totals.failedTests += counts.failedTests;
    totals.skippedTests += counts.skippedTests;
  };

  if (files.length > 0) {
    console.log(`Host domains: ${domains.join(', ')}`);
    console.log(`Host test layer: ${parsed.layerMode}, tier: ${parsed.tier} (static: ${staticCount} files, behavioral: ${behavioralCount} files)`);
    const run = runNodeTestSuite(
      ['--import', './scripts/lib/register-reader-ts-module-loader.mjs', '--test', ...files],
      { ...testEnv, READER_HOST_TEST_TIER: parsed.tier },
    );
    addCounts(run.counts);
    if (run.invalidReason) {
      console.error(`Host tests failed: ${run.invalidReason}`);
    }
    if (run.status !== 0) {
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, behavioralDomains, globalStructuralTests, targetedTests,
        selectedFiles: files, executedFiles: run.executed,
        scriptsLibFiles, executedScriptsLibFiles: [], skippedSdkScriptsLibFiles,
        ...totals,
        status: run.failStatus,
      });
      process.exitCode = run.status;
      return;
    }
    executedFiles = run.executed;
  }
  if (scriptsLibFiles.length > 0) {
    console.log(`Host scripts/lib tests (tier: ${parsed.tier}): ${scriptsLibFiles.length} files`);
    const libRun = runNodeTestSuite(['--test', ...scriptsLibFiles], { ...testEnv, READER_HOST_TEST_TIER: parsed.tier });
    addCounts(libRun.counts);
    if (libRun.invalidReason) {
      console.error(`Host scripts/lib tests failed: ${libRun.invalidReason}`);
    }
    if (libRun.status !== 0) {
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, behavioralDomains, globalStructuralTests, targetedTests,
        selectedFiles: files, executedFiles,
        scriptsLibFiles, executedScriptsLibFiles: libRun.executed, skippedSdkScriptsLibFiles,
        ...totals,
        status: libRun.failStatus,
      });
      process.exitCode = libRun.status;
      return;
    }
    executedScriptsLibFiles = libRun.executed;
  }
  if (parsed.selector === 'changed-from' && parsed.layerMode !== 'static' && parsed.tier !== 't0' && changedBuildToolchain) {
    console.log('Host toolchain portability check: scripts/test-toolchain-portability.mjs');
    const tcStatus = runNodeScript(['scripts/test-toolchain-portability.mjs'], testEnv);
    if (tcStatus !== 0) {
      writeTestReport(parsed.reportJson, {
        tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
        selectedDomains: domains, behavioralDomains, globalStructuralTests, targetedTests,
        selectedFiles: files, executedFiles,
        scriptsLibFiles, executedScriptsLibFiles, skippedSdkScriptsLibFiles,
        ...totals,
        status: 'FAIL',
      });
      process.exitCode = tcStatus;
      return;
    }
  }
  writeTestReport(parsed.reportJson, {
    tier: parsed.tier, layerMode: parsed.layerMode, selector: parsed.selector,
    selectedDomains: domains, behavioralDomains, globalStructuralTests, targetedTests,
    selectedFiles: files, executedFiles,
    scriptsLibFiles, executedScriptsLibFiles, skippedSdkScriptsLibFiles,
    ...totals,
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
