import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  SDK_DEPENDENT_SCRIPTS_LIB_TESTS,
  listScriptsLibTests,
} from '../test-host.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const TEST_HOST_PATH = join(REPO_ROOT, 'scripts/test-host.mjs');
const HOST_SELECTION_PATH = join(REPO_ROOT, 'scripts/lib/host-test-selection.mjs');
const BUILD_UNSIGNED_HAP_SH = join(REPO_ROOT, 'scripts/ci/build-unsigned-hap.sh');

function withSdkGateFixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-gates-alignment-'));
  try {
    mkdirSync(join(dir, 'scripts/lib'), { recursive: true });
    mkdirSync(join(dir, 'tests/delivery'), { recursive: true });
    copyFileSync(TEST_HOST_PATH, join(dir, 'scripts/test-host.mjs'));
    copyFileSync(HOST_SELECTION_PATH, join(dir, 'scripts/lib/host-test-selection.mjs'));
    const guardrail = 'scripts/lib/behavioral-test-guardrail.mjs';
    copyFileSync(join(REPO_ROOT, guardrail), join(dir, guardrail));
    const reporter = 'scripts/lib/t1-file-evidence.mjs';
    copyFileSync(join(REPO_ROOT, reporter), join(dir, reporter));
    writeFileSync(join(dir, 'scripts/lib/vm-journey-cases.mjs'), 'export const journeys = {};\n');
    writeFileSync(join(dir, 'tests/delivery/placeholder.test.ts'), 'export {};\n');
    writeFileSync(
      join(dir, 'scripts/lib/non-sdk-sample.test.mjs'),
      "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('non-sdk must not run under --sdk-gates-only', () => { assert.fail('non-sdk test ran unexpectedly'); });\n",
    );
    for (const relPath of SDK_DEPENDENT_SCRIPTS_LIB_TESTS) {
      writeFileSync(
        join(dir, relPath),
        `import assert from 'node:assert/strict';\nimport { appendFileSync } from 'node:fs';\nimport test from 'node:test';\ntest('${relPath} fixture', () => { if (process.env.SDK_FIXTURE_LOG) appendFileSync(process.env.SDK_FIXTURE_LOG, '${relPath}\\n'); assert.ok(true); });\n`,
      );
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function childTestEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_CHANNEL_FD;
  delete env.NODE_CHANNEL_SERIALIZATION_MODE;
  return env;
}

function runBuildShSdkTests(hostDir, logPath) {
  return spawnSync(
    'bash',
    ['-c', 'source "$1" && run_sdk_scripts_lib_tests "$2" "$3"', '_', BUILD_UNSIGNED_HAP_SH, hostDir, process.execPath],
    { encoding: 'utf8', env: childTestEnv(logPath ? { SDK_FIXTURE_LOG: logPath } : {}) },
  );
}

test('listScriptsLibTests partitions T0 scripts/lib tests between skipSdkGates and onlySdkGates', () => {
  const allT0 = listScriptsLibTests('t0');
  const skipped = listScriptsLibTests('t0', { skipSdkGates: true });
  const sdkOnly = listScriptsLibTests('t0', { onlySdkGates: true });

  assert.deepEqual(sdkOnly, [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].sort());
  assert.deepEqual([...new Set([...skipped, ...sdkOnly])].sort(), allT0);
  assert.deepEqual(skipped.filter(file => sdkOnly.includes(file)), []);
  assert.throws(() => listScriptsLibTests('t0', { skipSdkGates: true, onlySdkGates: true }), /Cannot combine/);
});

test('test-host.mjs rejects invalid --sdk-gates-only flag combinations with exit code 2', () => {
  const combined = spawnSync(
    process.execPath,
    [TEST_HOST_PATH, '--scripts-lib', '--tier', 't0', '--skip-sdk-gates', '--sdk-gates-only'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(combined.status, 2, combined.stderr);
  assert.match(combined.stderr, /Cannot combine --skip-sdk-gates and --sdk-gates-only/);

  const wrongSelector = spawnSync(
    process.execPath,
    [TEST_HOST_PATH, '--domain', 'delivery', '--sdk-gates-only'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(wrongSelector.status, 2, wrongSelector.stderr);
  assert.match(wrongSelector.stderr, /--sdk-gates-only requires --scripts-lib/);
});

test('build-unsigned-hap.sh run_sdk_scripts_lib_tests runs all SDK_DEPENDENT_SCRIPTS_LIB_TESTS from single source of truth and fails closed on missing or failing entries (isolated fixture)', () => {
  withSdkGateFixture((dir) => {
    const logPath = join(dir, 'executed.log');
    const passResult = runBuildShSdkTests(dir, logPath);
    assert.equal(passResult.status, 0, passResult.stderr);
    assert.match(
      passResult.stdout,
      new RegExp(`Host scripts/lib SDK-gate tests \\(tier: t0\\): ${SDK_DEPENDENT_SCRIPTS_LIB_TESTS.size} files`),
    );
    const executed = readFileSync(logPath, 'utf8').trim().split('\n').sort();
    assert.deepEqual(executed, [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].sort());
    for (const relPath of SDK_DEPENDENT_SCRIPTS_LIB_TESTS) {
      assert.match(passResult.stdout, new RegExp(`${relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} fixture`));
    }

    const reportPath = join(dir, 'sdk-report.json');
    const reportRun = spawnSync(
      process.execPath,
      [join(dir, 'scripts/test-host.mjs'), '--scripts-lib', '--tier', 't0', '--sdk-gates-only', '--require-non-empty', '--report-json', reportPath],
      { cwd: dir, encoding: 'utf8', env: childTestEnv() },
    );
    assert.equal(reportRun.status, 0, reportRun.stderr);
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.equal(report.status, 'PASS');
    assert.deepEqual(report.executedScriptsLibFiles, [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].sort());
    assert.deepEqual(report.skippedSdkScriptsLibFiles, []);

    // Removing an entry from disk must fail loudly with the missing test path.
    const removedRel = 'scripts/lib/check-message-entrypoints.test.mjs';
    rmSync(join(dir, removedRel));
    const missingResult = runBuildShSdkTests(dir);
    assert.equal(missingResult.status, 2, missingResult.stdout);
    assert.match(missingResult.stderr, /SDK_DEPENDENT_SCRIPTS_LIB_TESTS entries missing from scripts\/lib: scripts\/lib\/check-message-entrypoints\.test\.mjs/);

    // Restoring the file and making a previously omitted SDK test fail must fail the build check.
    writeFileSync(
      join(dir, removedRel),
      `import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('${removedRel} fixture', () => { assert.ok(true); });\n`,
    );
    const failingRel = 'scripts/lib/verification-impact-ast.test.mjs';
    writeFileSync(
      join(dir, failingRel),
      "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('failing sdk gate', () => { assert.fail('simulated sdk failure'); });\n",
    );
    const failingResult = runBuildShSdkTests(dir);
    assert.equal(failingResult.status, 1, failingResult.stderr);
    assert.match(failingResult.stdout + failingResult.stderr, /simulated sdk failure/);

    // Adding a new entry to SDK_DEPENDENT_SCRIPTS_LIB_TESTS is picked up automatically by build-unsigned-hap.sh.
    writeFileSync(
      join(dir, failingRel),
      `import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('${failingRel} fixture', () => { assert.ok(true); });\n`,
    );
    const addedRel = 'scripts/lib/extra-sdk-gate.test.mjs';
    const testHostSrc = readFileSync(join(dir, 'scripts/test-host.mjs'), 'utf8');
    const updatedTestHost = testHostSrc.replace(
      "'scripts/lib/verification-impact-ast.test.mjs',",
      `'scripts/lib/verification-impact-ast.test.mjs',\n  '${addedRel}',`,
    );
    assert.notEqual(updatedTestHost, testHostSrc);
    writeFileSync(join(dir, 'scripts/test-host.mjs'), updatedTestHost);

    const addedMissing = runBuildShSdkTests(dir);
    assert.equal(addedMissing.status, 2, addedMissing.stdout);
    assert.match(addedMissing.stderr, /SDK_DEPENDENT_SCRIPTS_LIB_TESTS entries missing from scripts\/lib: scripts\/lib\/extra-sdk-gate\.test\.mjs/);

    writeFileSync(
      join(dir, addedRel),
      `import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('${addedRel} fixture', () => { assert.ok(true); });\n`,
    );
    const addedPass = runBuildShSdkTests(dir);
    assert.equal(addedPass.status, 0, addedPass.stderr);
    assert.match(
      addedPass.stdout,
      new RegExp(`Host scripts/lib SDK-gate tests \\(tier: t0\\): ${SDK_DEPENDENT_SCRIPTS_LIB_TESTS.size + 1} files`),
    );
    assert.match(addedPass.stdout, /scripts\/lib\/extra-sdk-gate\.test\.mjs fixture/);

    // Empty SDK_DEPENDENT_SCRIPTS_LIB_TESTS must fail closed under --require-non-empty.
    const emptyTestHost = testHostSrc.replace(
      /export const SDK_DEPENDENT_SCRIPTS_LIB_TESTS = new Set\(\[[\s\S]*?\]\);/,
      'export const SDK_DEPENDENT_SCRIPTS_LIB_TESTS = new Set([]);',
    );
    assert.notEqual(emptyTestHost, testHostSrc);
    writeFileSync(join(dir, 'scripts/test-host.mjs'), emptyTestHost);
    const emptyResult = runBuildShSdkTests(dir);
    assert.equal(emptyResult.status, 1, emptyResult.stderr);
    assert.match(emptyResult.stdout, /Host scripts\/lib tests NOT_RUN \(tier: t0, no matching test files\)/);

    // Build script CLI still enforces strict argument validation via main().
    const noArgsCli = spawnSync('bash', [BUILD_UNSIGNED_HAP_SH], { encoding: 'utf8' });
    assert.equal(noArgsCli.status, 2);
    assert.match(noArgsCli.stderr, /Select --prepare, --package-offline, or --native-only/);
  });
});
