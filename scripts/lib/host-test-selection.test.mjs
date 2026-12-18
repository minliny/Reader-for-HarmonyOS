import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join, posix, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanArchitectureMetrics } from '../check-architecture-ratchet.mjs';
import {
  affectedHostSelection,
  buildHostTestGraph,
  extractDirectModuleImports,
  validateHostTestReport,
} from './host-test-selection.mjs';
import {
  CORE_CLI_HOST_TESTS,
  SDK_DEPENDENT_SCRIPTS_LIB_TESTS,
  STATIC_HOST_TESTS,
  affectedHostDomains,
  isCoreCliHostTest,
  isStaticHostTest,
  listScriptsLibTests,
} from '../test-host.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));

function walkFiles(dir, exts) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (!exts || exts.some(ext => entry.name.endsWith(ext))) out.push(full);
  }
  return out.sort();
}

function childEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  // A hook can pass an external working tree, index or config to this fixture.
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = devNull;
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_CHANNEL_FD;
  delete env.NODE_CHANNEL_SERIALIZATION_MODE;
  return env;
}

function runGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: childEnv() }).trim();
}

function initGitRepo(dir) {
  runGit(dir, ['init', '--quiet', '--template=']);
  runGit(dir, ['config', 'user.email', 'ci@example.invalid']);
  runGit(dir, ['config', 'user.name', 'Reader CI']);
  runGit(dir, ['add', '-A']);
  runGit(dir, ['commit', '-m', 'base']);
  return runGit(dir, ['rev-parse', 'HEAD']);
}

function commitChange(dir, relPath, content, message = 'change') {
  const full = join(dir, relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
  runGit(dir, ['add', '-A']);
  runGit(dir, ['commit', '-m', message]);
  return runGit(dir, ['rev-parse', 'HEAD']);
}

function createIsolatedHostFixture({ withTamperedRunner = undefined } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'host-selection-cli-'));
  const copyFromRepo = (relPath) => {
    const dest = join(dir, relPath);
    mkdirSync(join(dest, '..'), { recursive: true });
    copyFileSync(join(REPO_ROOT, relPath), dest);
  };

  copyFromRepo('scripts/test-host.mjs');
  copyFromRepo('scripts/lib/host-test-selection.mjs');
  copyFromRepo('scripts/lib/t1-file-evidence.mjs');
  copyFromRepo('scripts/ci/run-impact-checks.mjs');
  copyFromRepo('scripts/check-architecture-ratchet.mjs');
  copyFromRepo('scripts/lib/register-reader-ts-module-loader.mjs');
  copyFromRepo('scripts/reader-ts-module-loader.mjs');

  writeFileSync(join(dir, 'scripts/lib/vm-journey-cases.mjs'), 'export const journeys = { J1: {}, J5: {} };\n');
  writeFileSync(
    join(dir, 'scripts/lib/behavioral-test-guardrail.mjs'),
    'export function checkBehavioralTestGuardrail() { return { ok: true, violations: [], flagged: [], legacyCount: 0 }; }\n',
  );

  // Minimal scripts/lib tests covering T0 non-SDK, T0 SDK-gate, and T1 Core-dependent.
  writeFileSync(
    join(dir, 'scripts/lib/sample-t0.test.mjs'),
    "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('sample t0 lib test', () => { assert.ok(true); });\n",
  );
  for (const sdkRel of SDK_DEPENDENT_SCRIPTS_LIB_TESTS) {
    writeFileSync(
      join(dir, sdkRel),
      `import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('${sdkRel} ok', () => { assert.ok(true); });\n`,
    );
  }
  writeFileSync(
    join(dir, 'scripts/lib/hap-delivery-evidence.test.mjs'),
    "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('t1 lib test', () => { assert.ok(true); });\n",
  );

  // Production source files.
  mkdirSync(join(dir, 'entry/src/main/ets/features/downloads/ui'), { recursive: true });
  mkdirSync(join(dir, 'entry/src/main/ets/features/downloads/application'), { recursive: true });
  mkdirSync(join(dir, 'entry/src/main/ets/app'), { recursive: true });
  mkdirSync(join(dir, 'entry/src/main/ets/entryability'), { recursive: true });
  mkdirSync(join(dir, 'entry/src/main/resources/base/profile'), { recursive: true });

  writeFileSync(
    join(dir, 'entry/src/main/ets/features/downloads/application/DownloadCore.ts'),
    'export function downloadStatus(): string { return "idle"; }\n',
  );
  writeFileSync(
    join(dir, 'entry/src/main/ets/app/RuntimeHub.ts'),
    "import { downloadStatus } from '../features/downloads/application/DownloadCore.ts';\nexport const hubStatus = () => downloadStatus();\n",
  );
  writeFileSync(
    join(dir, 'entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets'),
    "import { downloadStatus } from '../application/DownloadCore';\nexport const rowMode = downloadStatus;\nexport const linearProgressOk = 'ProgressType.Linear height(4)';\n",
  );
  writeFileSync(
    join(dir, 'entry/src/main/ets/entryability/EntryAbility.ets'),
    "import '../features/downloads/ui/SharedDownloadBookRow';\nexport const ready = true;\n",
  );
  writeFileSync(
    join(dir, 'entry/src/main/resources/base/profile/main_pages.json'),
    JSON.stringify({ src: ['entryability/EntryAbility'] }),
  );

  // Host domain tests matching test-host.mjs registry names.
  const writeTest = (relPath, content) => {
    const full = join(dir, relPath);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  };

  // Global cross-directory scanner in source-switch (matches STATIC_HOST_TESTS).
  writeTest(
    'tests/source-switch/filter-geometry.test.ts',
    [
      "import assert from 'node:assert/strict';",
      "import { readdirSync, readFileSync, statSync } from 'node:fs';",
      "import { join, resolve } from 'node:path';",
      "import { test } from 'node:test';",
      "import { fileURLToPath } from 'node:url';",
      "const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));",
      'function collectEts(dir: string): string[] {',
      '  const out: string[] = [];',
      '  for (const name of readdirSync(dir)) {',
      '    const full = join(dir, name);',
      '    if (statSync(full).isDirectory()) out.push(...collectEts(full));',
      "    else if (name.endsWith('.ets')) out.push(full);",
      '  }',
      '  return out;',
      '}',
      "test('all ets ProgressType.Linear nodes set explicit height', () => {",
      "  for (const file of collectEts(join(root, 'entry/src/main/ets'))) {",
      "    const text = readFileSync(file, 'utf8');",
      "    if (text.includes('ProgressType.Linear')) {",
      "      assert.ok(text.includes('height('), `${file} missing height(`);",
      '    }',
      '  }',
      '});',
    ].join('\n'),
  );
  writeTest(
    'tests/source-switch/cursor-stale-retry.test.ts',
    "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('source-switch behavioral test', () => { assert.ok(true); });\n",
  );
  writeTest(
    'tests/downloads/download-behavior.test.ts',
    "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { downloadStatus } from '../../entry/src/main/ets/features/downloads/application/DownloadCore.ts';\ntest('downloads behavioral', () => { assert.equal(downloadStatus(), 'idle'); });\n",
  );
  // T1 Core-CLI test (name matches CORE_CLI_HOST_TESTS).
  writeTest(
    'tests/downloads/download-receipt-behavior.test.ts',
    "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('downloads t1 core cli', () => { assert.ok(true); });\n",
  );
  writeTest(
    'tests/detail-reading/detail-check.test.ts',
    "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('detail-reading behavioral', () => { assert.ok(true); });\n",
  );
  writeTest(
    'tests/manga/manga-check.test.ts',
    "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('manga behavioral', () => { assert.ok(true); });\n",
  );
  writeTest(
    'tests/navigation-geometry/ui-structural-guardrails.test.ts',
    [
      "import assert from 'node:assert/strict';",
      "import { readdirSync } from 'node:fs';",
      "import { join, resolve } from 'node:path';",
      "import { test } from 'node:test';",
      "import { fileURLToPath } from 'node:url';",
      "const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));",
      "const etsRoot = join(root, 'entry/src/main/ets');",
      'void readdirSync;',
      "test('global ts+ets structural guardrail', () => { assert.ok(etsRoot.endsWith('ets')); });",
    ].join('\n'),
  );
  writeTest(
    'tests/delivery/architecture-ratchet.test.ts',
    [
      "import assert from 'node:assert/strict';",
      "import { test } from 'node:test';",
      "import { checkArchitectureRatchet } from '../../scripts/check-architecture-ratchet.mjs';",
      "test('ratchet ok', () => { assert.equal(typeof checkArchitectureRatchet, 'function'); });",
    ].join('\n'),
  );
  writeTest(
    'tests/bookshelf/transitive-consumer.test.ts',
    [
      "import assert from 'node:assert/strict';",
      "import { test } from 'node:test';",
      "import { hubStatus } from '../../entry/src/main/ets/app/RuntimeHub.ts';",
      "test('transitive consumer reads DownloadCore', () => { assert.equal(hubStatus(), 'idle'); });",
    ].join('\n'),
  );
  writeTest(
    'tests/contracts/arkts-builder-binding.test.ts',
    [
      "import assert from 'node:assert/strict';",
      "import { readdirSync } from 'node:fs';",
      "import { join, resolve } from 'node:path';",
      "import { test } from 'node:test';",
      "import { fileURLToPath } from 'node:url';",
      "const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));",
      "const etsRoot = join(root, 'entry/src/main/ets');",
      'void readdirSync;',
      "test('arkts builder binding ok', () => { assert.ok(etsRoot.endsWith('ets')); });",
    ].join('\n'),
  );

  if (withTamperedRunner) {
    copyFileSync(join(dir, 'scripts/test-host.mjs'), join(dir, 'scripts/test-host-real.mjs'));
    writeFileSync(join(dir, 'scripts/test-host.mjs'), withTamperedRunner);
  }

  writeFileSync(
    join(dir, 'scripts/architecture-ratchet-baseline.json'),
    JSON.stringify(scanArchitectureMetrics(dir), null, 2),
  );

  return dir;
}

test('all 292 active feature source files achieve 0 missed tests against independent import, fs-read, and scanner audit', () => {
  const featRoot = join(REPO_ROOT, 'entry/src/main/ets/features');
  const featureFiles = walkFiles(featRoot, ['.ts', '.ets']).map(p => relative(REPO_ROOT, p).replace(/\\/g, '/'));
  assert.ok(featureFiles.length >= 292, `Expected >=292 feature files, got ${featureFiles.length}`);

  const testsRoot = join(REPO_ROOT, 'tests');
  const allTestFiles = walkFiles(testsRoot, ['.test.ts'])
    .map(p => relative(REPO_ROOT, p).replace(/\\/g, '/'))
    .filter(rel => !rel.startsWith('tests/helpers/'));

  // Independent transitive import + fs-read + scanner expected map.
  const graph = buildHostTestGraph(REPO_ROOT, { useCache: false });
  const globalEtsScanners = [
    'tests/contracts/arkts-builder-binding.test.ts',
    'tests/delivery/architecture-ratchet.test.ts',
    'tests/delivery/vm-journey-ui-ids.test.ts',
    'tests/navigation-geometry/page-chrome-adoption.test.ts',
    'tests/navigation-geometry/ui-structural-guardrails.test.ts',
    'tests/settings-sync-rss/harmony-capability-policy.test.ts',
    'tests/source-switch/filter-geometry.test.ts',
  ];
  const globalTsScanners = [
    'tests/delivery/architecture-ratchet.test.ts',
    'tests/delivery/vm-journey-ui-ids.test.ts',
    'tests/navigation-geometry/ui-structural-guardrails.test.ts',
  ];

  // Verify independent direct+transitive import closure matches every feature consumer.
  const independentConsumers = new Map(featureFiles.map(file => [file, new Set()]));
  const importCache = new Map();
  const getImports = (rel) => {
    if (!importCache.has(rel)) {
      const full = join(REPO_ROOT, rel);
      const src = existsSync(full) && statSync(full).isFile() ? readFileSync(full, 'utf8') : '';
      importCache.set(rel, src ? extractDirectModuleImports(REPO_ROOT, rel, src) : []);
    }
    return importCache.get(rel);
  };

  for (const testFile of allTestFiles) {
    const visited = new Set([testFile]);
    const queue = [testFile];
    while (queue.length > 0) {
      const current = queue.pop();
      for (const dep of getImports(current)) {
        if (independentConsumers.has(dep)) independentConsumers.get(dep).add(testFile);
        if (!visited.has(dep)) {
          visited.add(dep);
          queue.push(dep);
        }
      }
    }
    const testText = readFileSync(join(REPO_ROOT, testFile), 'utf8');
    for (const match of testText.matchAll(/['"`](?:entry\/src\/main\/ets\/)?(features\/[A-Za-z0-9_./-]+\.(?:ets|ts))['"`]/g)) {
      const candidate = `entry/src/main/ets/${match[1]}`;
      if (independentConsumers.has(candidate)) independentConsumers.get(candidate).add(testFile);
    }
  }

  let missedPairs = 0;
  let missedT0Pairs = 0;
  const misses = [];
  for (const file of featureFiles) {
    const expected = new Set(independentConsumers.get(file));
    for (const scanner of (file.endsWith('.ets') ? globalEtsScanners : globalTsScanners)) {
      expected.add(scanner);
    }
    const selectionAll = affectedHostSelection([file], { rootDir: REPO_ROOT, graph, isStaticHostTest, isCoreCliHostTest });
    const selectionT0 = affectedHostSelection([file], { rootDir: REPO_ROOT, graph, tier: 't0', isStaticHostTest, isCoreCliHostTest });
    const selectedSetAll = new Set(selectionAll.selectedFiles);
    const selectedSetT0 = new Set(selectionT0.selectedFiles);

    for (const expectedTest of expected) {
      if (!selectedSetAll.has(expectedTest)) {
        missedPairs += 1;
        misses.push(`ALL:${file}->${expectedTest}`);
      }
      if (!CORE_CLI_HOST_TESTS.has(expectedTest) && !selectedSetT0.has(expectedTest)) {
        missedT0Pairs += 1;
        misses.push(`T0:${file}->${expectedTest}`);
      }
    }
  }

  assert.equal(missedPairs, 0, `Missed (source, test) pairs: ${misses.slice(0, 10).join('; ')}`);
  assert.equal(missedT0Pairs, 0, `Missed T0 (source, test) pairs: ${misses.slice(0, 10).join('; ')}`);

  // Verify SharedDownloadBookRow.ets explicitly includes filter-geometry linear progress check.
  const rowSelection = affectedHostSelection(
    ['entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets'],
    { rootDir: REPO_ROOT, graph, tier: 't0', isStaticHostTest, isCoreCliHostTest },
  );
  assert.ok(rowSelection.globalStructuralTests.includes('tests/source-switch/filter-geometry.test.ts'));
  assert.ok(rowSelection.selectedFiles.includes('tests/source-switch/filter-geometry.test.ts'));
  assert.equal(rowSelection.selectedFiles.includes('tests/source-switch/cursor-stale-retry.test.ts'), false);
});

test('test-host.mjs CLI selectors and flags select and execute matching files in isolated fixture', () => {
  const dir = createIsolatedHostFixture();
  try {
    const base = initGitRepo(dir);
    commitChange(
      dir,
      'entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets',
      "import { downloadStatus } from '../application/DownloadCore';\nexport const rowMode = downloadStatus;\nexport const linearProgressOk = 'ProgressType.Linear height(6)';\n",
      'update SharedDownloadBookRow',
    );

    const runCli = (args) => spawnSync(process.execPath, ['scripts/test-host.mjs', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: childEnv(),
    });

    // 1. --changed-from --committed --tier t0 compares selectedFiles and executedFiles.
    const reportChanged = join(dir, 'report-changed.json');
    const changedRes = runCli(['--changed-from', base, '--committed', '--tier', 't0', '--no-scripts-lib', '--require-non-empty', '--report-json', reportChanged]);
    assert.equal(changedRes.status, 0, changedRes.stderr + changedRes.stdout);
    const changedJson = JSON.parse(readFileSync(reportChanged, 'utf8'));
    assert.equal(changedJson.status, 'PASS');
    assert.deepEqual(changedJson.executedFiles, changedJson.selectedFiles);
    assert.ok(changedJson.executedFiles.includes('tests/source-switch/filter-geometry.test.ts'));
    assert.ok(changedJson.executedFiles.includes('tests/downloads/download-behavior.test.ts'));
    assert.equal(changedJson.executedFiles.includes('tests/source-switch/cursor-stale-retry.test.ts'), false);
    assert.equal(changedJson.executedFiles.includes('tests/downloads/download-receipt-behavior.test.ts'), false);
    assert.ok(changedJson.totalTests > 0 && changedJson.skippedTests === 0);

    // 2. --tier t1 runs only CORE_CLI_HOST_TESTS.
    const reportT1 = join(dir, 'report-t1.json');
    const t1Res = runCli(['--all', '--tier', 't1', '--no-scripts-lib', '--require-non-empty', '--report-json', reportT1]);
    assert.equal(t1Res.status, 0, t1Res.stderr + t1Res.stdout);
    const t1Json = JSON.parse(readFileSync(reportT1, 'utf8'));
    assert.deepEqual(t1Json.executedFiles, ['tests/downloads/download-receipt-behavior.test.ts']);

    // 3. --domain selects only that domain.
    const reportDomain = join(dir, 'report-domain.json');
    const domainRes = runCli(['--domain', 'source-switch', '--tier', 't0', '--require-non-empty', '--report-json', reportDomain]);
    assert.equal(domainRes.status, 0, domainRes.stderr + domainRes.stdout);
    const domainJson = JSON.parse(readFileSync(reportDomain, 'utf8'));
    assert.deepEqual(domainJson.executedFiles, [
      'tests/source-switch/cursor-stale-retry.test.ts',
      'tests/source-switch/filter-geometry.test.ts',
    ]);

    // 4. --scripts-lib with --tier t0 --skip-sdk-gates and --sdk-gates-only.
    const reportLibSkip = join(dir, 'report-lib-skip.json');
    const libSkipRes = runCli(['--scripts-lib', '--tier', 't0', '--skip-sdk-gates', '--require-non-empty', '--report-json', reportLibSkip]);
    assert.equal(libSkipRes.status, 0, libSkipRes.stderr);
    const libSkipJson = JSON.parse(readFileSync(reportLibSkip, 'utf8'));
    assert.deepEqual(libSkipJson.executedScriptsLibFiles, ['scripts/lib/sample-t0.test.mjs']);
    assert.deepEqual(libSkipJson.skippedSdkScriptsLibFiles, [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].sort());

    const reportLibSdk = join(dir, 'report-lib-sdk.json');
    const libSdkRes = runCli(['--scripts-lib', '--tier', 't0', '--sdk-gates-only', '--require-non-empty', '--report-json', reportLibSdk]);
    assert.equal(libSdkRes.status, 0, libSdkRes.stderr);
    const libSdkJson = JSON.parse(readFileSync(reportLibSdk, 'utf8'));
    assert.deepEqual(libSdkJson.executedScriptsLibFiles, [...SDK_DEPENDENT_SCRIPTS_LIB_TESTS].sort());

    // 5. Transitive import: changing DownloadCore.ts selects tests/bookshelf/transitive-consumer.test.ts.
    const headBeforeCore = runGit(dir, ['rev-parse', 'HEAD']);
    commitChange(
      dir,
      'entry/src/main/ets/features/downloads/application/DownloadCore.ts',
      '// touched DownloadCore\nexport function downloadStatus(): string { return "idle"; }\n',
      'update DownloadCore',
    );
    const reportTransitive = join(dir, 'report-transitive.json');
    const transitiveRes = runCli(['--changed-from', headBeforeCore, '--committed', '--tier', 't0', '--no-scripts-lib', '--require-non-empty', '--report-json', reportTransitive]);
    assert.equal(transitiveRes.status, 0, transitiveRes.stderr);
    const transitiveJson = JSON.parse(readFileSync(reportTransitive, 'utf8'));
    assert.ok(transitiveJson.executedFiles.includes('tests/bookshelf/transitive-consumer.test.ts'));
    assert.ok(transitiveJson.selectedDomains.includes('bookshelf'));

    // 6. run-impact-checks.mjs passes cleanly end-to-end when SharedDownloadBookRow.ets changes.
    const impactRes = spawnSync(
      process.execPath,
      ['scripts/ci/run-impact-checks.mjs', '--base', base, '--tier', 't0', '--skip-sdk-gates'],
      { cwd: dir, encoding: 'utf8', env: childEnv() },
    );
    assert.equal(impactRes.status, 0, impactRes.stderr + impactRes.stdout);
    assert.match(impactRes.stdout, /PASS — Host incremental checks/);

    // 7. Modifying SharedDownloadBookRow.ets to omit linear progress height fails filter-geometry.test.ts via --changed-from.
    commitChange(
      dir,
      'entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets',
      "export const brokenLinear = 'ProgressType.Linear without explicit dim';\n",
      'break SharedDownloadBookRow',
    );
    const brokenRes = runCli(['--changed-from', base, '--committed', '--tier', 't0', '--no-scripts-lib', '--require-non-empty']);
    assert.equal(brokenRes.status, 1);
    assert.match(brokenRes.stdout + brokenRes.stderr, /missing height\(/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('T0 CI selects portability for T1 from the toolchain inputs and never loads Core itself', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = 'scripts/test-toolchain-portability.mjs';
  const helper = 'scripts/lib/tool-input.mjs';
  writeFileSync(join(dir, entry), "import './lib/tool-input.mjs'; throw new Error('requires trusted checkout');\n");
  writeFileSync(join(dir, 'scripts/deveco-build.mjs'), "new URL('.', import.meta.url);\n");
  writeFileSync(join(dir, helper), 'export const input = 1;\n');
  let base = initGitRepo(dir);
  const check = (path, contents, expected) => {
    const head = commitChange(dir, path, contents);
    const output = join(dir, '.git', 'output-' + head);
    const impact = spawnSync(process.execPath, [
      'scripts/ci/run-impact-checks.mjs', '--base', base, '--tier', 't0',
      '--skip-sdk-gates', '--output-file', output,
    ], { cwd: dir, encoding: 'utf8', env: childEnv() });
    assert.equal(impact.status, 0, impact.stderr + impact.stdout);
    assert.doesNotMatch(impact.stdout + impact.stderr, /requires trusted checkout/);
    const lines = readFileSync(output, 'utf8').split(/\r?\n/);
    assert.ok(lines.includes('toolchain_portability=' + expected), lines.join('\n'));
    base = head;
  };
  check(helper, 'export const input = 2;\n', true);
  assert.equal(affectedHostSelection(['scripts.ts'], { rootDir: dir }).toolchainPortability, false);
  check('scripts/deveco-build.mjs', 'export const build = 1;\n', true);
  check('scripts/core-dependency.json', '{"coreCommit":"new"}\n', true);
  check('.github/workflows/ci.yml', 'name: test\n', true);
  check('docs/note.md', '# Note\n', false);
  check('entry/src/main/ets/features/downloads/application/DownloadCore.ts',
    "export function downloadStatus(): string { return 'idle'; }\n", false);
});

for (const [operation, dep] of [
  ['rm', 'scripts/deliver-local.mjs'],
  ['mv', 'scripts/lib/cargo-target-dir.mjs'],
]) {
  test('T0 retains the T1 toolchain trigger after git ' + operation + ' ' + dep, t => {
    const dir = createIsolatedHostFixture();
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const entry = 'scripts/test-toolchain-portability.mjs';
    writeFileSync(join(dir, entry), "import './deliver-local.mjs';\n");
    writeFileSync(join(dir, 'scripts/deliver-local.mjs'), "import './lib/cargo-target-dir.mjs';\n");
    writeFileSync(join(dir, 'scripts/lib/cargo-target-dir.mjs'), 'export const input = 1;\n');
    initGitRepo(dir);
    runGit(dir, operation === 'rm' ? ['rm', dep] : ['mv', dep, dep + '.moved']);
    runGit(dir, ['commit', '-m', operation]);
    const run = args => spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8', env: childEnv() });
    const t0 = run(['scripts/ci/run-impact-checks.mjs', '--base', 'HEAD~1', '--tier', 't0',
      '--skip-sdk-gates', '--output-file', 'out']);
    assert.equal(t0.status, 0, t0.stderr + t0.stdout);
    assert.match(readFileSync(join(dir, 'out'), 'utf8'), /^toolchain_portability=true$/m);
    const t1 = run([entry]);
    assert.equal(t1.status, 1);
    assert.match(t1.stderr, /ERR_MODULE_NOT_FOUND/);
    assert.ok(t1.stderr.replaceAll('\\', '/').includes(dep), t1.stderr);
  });
}

test('deleting a feature file keeps its cross-domain imports and explicit reads without widening to all domains', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = 'entry/src/main/ets/features/downloads/application/DownloadCore.ts';
  writeFileSync(join(dir, 'entry/src/main/ets/app/RuntimeHub.ts'),
    "export { downloadStatus as hubStatus } from '../features/downloads/application/DownloadCore';\n");
  const reader = 'tests/source-switch/read-input.test.ts';
  writeFileSync(join(dir, reader), "import { readFileSync } from 'node:fs';\nreadFileSync('" + file + "');\n");
  const base = initGitRepo(dir);
  rmSync(join(dir, file));
  const report = join(dir, 'report.json');
  const run = spawnSync(process.execPath, ['scripts/test-host.mjs', '--changed-from', base,
    '--tier', 't0', '--no-scripts-lib', '--report-json', report], { cwd: dir, encoding: 'utf8', env: childEnv() });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /DownloadCore/);
  const { targetedTests, selectedFiles } = JSON.parse(readFileSync(report, 'utf8'));
  assert.ok(targetedTests.includes('tests/bookshelf/transitive-consumer.test.ts'), targetedTests.join(', '));
  assert.ok(targetedTests.includes(reader), targetedTests.join(', '));
  assert.ok(!selectedFiles.includes('tests/source-switch/cursor-stale-retry.test.ts'));
});

function runEvidenceFixture(dir, args, preload = []) {
  const report = join(dir, 'evidence.json');
  rmSync(report, { force: true });
  const run = spawnSync(process.execPath, [
    ...preload, 'scripts/test-host.mjs', ...args, '--require-non-empty', '--report-json', report,
  ], { cwd: dir, encoding: 'utf8', env: childEnv() });
  assert.ifError(run.error);
  return { run, report: JSON.parse(readFileSync(report, 'utf8')) };
}

test('T0 and all credit only workers with a passing case, allowing conditional skips beside passes', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const skipped = 'tests/manga/device-only.test.ts';
  const device = "import test from 'node:test'; test.skip('device only', () => {});";
  writeFileSync(join(dir, skipped), device);
  const { run, report } = runEvidenceFixture(dir, ['--domain', 'manga', '--tier', 't0']);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(report.status, 'PASS');
  assert.ok(report.selectedFiles.includes(skipped));
  assert.equal(report.skippedTests, 1);
  assert.deepEqual(report.executedFiles, ['tests/manga/manga-check.test.ts']);
  const optional = 'scripts/lib/device-only.test.mjs';
  writeFileSync(join(dir, optional), device);
  const combined = runEvidenceFixture(dir, ['--all', '--skip-sdk-gates']);
  assert.equal(combined.run.status, 0, combined.run.stderr + combined.run.stdout);
  assert.equal(combined.report.status, 'PASS');
  assert.equal(combined.report.skippedTests, 2);
  assert.ok(combined.report.selectedFiles.includes(skipped));
  assert.equal(combined.report.executedFiles.includes(skipped), false);
  assert.ok(combined.report.scriptsLibFiles.includes(optional));
  assert.deepEqual(combined.report.executedScriptsLibFiles, [
    'scripts/lib/hap-delivery-evidence.test.mjs', 'scripts/lib/sample-t0.test.mjs',
  ]);
});

test('an empty file earns neither a successful case nor file credit beside a real worker', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const empty = 'tests/manga/empty.test.ts';
  writeFileSync(join(dir, empty), 'export const unused = 1;');
  const args = ['--domain', 'manga', '--tier', 't0'];
  const { run, report } = runEvidenceFixture(dir, args);
  assert.equal(run.status, 1, run.stderr + run.stdout);
  assert.match(run.stderr, /no test evidence.*empty\.test\.ts/);
  assert.equal(report.status, 'FAIL_INCOMPLETE_FILES');
  assert.deepEqual(report.executedFiles, ['tests/manga/manga-check.test.ts']);
  assert.equal(report.totalTests, 1);
  assert.equal(report.passedTests, 1);
  // An empty suite does emit a summary, with zero cases.
  writeFileSync(join(dir, empty), "import { describe } from 'node:test'; describe('empty', () => {});");
  const suite = runEvidenceFixture(dir, args);
  assert.equal(suite.run.status, 1, suite.run.stderr + suite.run.stdout);
  assert.match(suite.run.stderr, /no test evidence.*empty\.test\.ts/);
  assert.equal(suite.report.status, 'FAIL_INCOMPLETE_FILES');
  assert.deepEqual(suite.report.executedFiles, ['tests/manga/manga-check.test.ts']);
  writeFileSync(join(dir, empty), 'export const unused = 1;');
  rmSync(join(dir, 'tests/manga/manga-check.test.ts'));
  const only = runEvidenceFixture(dir, args);
  assert.equal(only.run.status, 1, only.run.stderr + only.run.stdout);
  assert.match(only.run.stderr, /executed 0 test cases/);
  assert.equal(only.report.status, 'FAIL_EMPTY_TESTS');
  assert.deepEqual(only.report.executedFiles, []);
  assert.equal(only.report.totalTests, 0);
  assert.equal(only.report.passedTests, 0);
});

test('abnormal worker exit cannot borrow execution from a passing scripts/lib sibling', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const broken = 'scripts/lib/crash.test.mjs';
  writeFileSync(join(dir, broken), "console.error('fixture: crash before tests'); process.exit(23);");
  const { run, report } = runEvidenceFixture(dir, ['--scripts-lib', '--tier', 't0', '--skip-sdk-gates']);
  assert.equal(run.status, 1);
  assert.match(run.stdout + run.stderr, /fixture: crash before tests/);
  assert.equal(report.status, 'FAIL');
  assert.ok(report.scriptsLibFiles.includes(broken));
  assert.deepEqual(report.executedScriptsLibFiles, ['scripts/lib/sample-t0.test.mjs']);
  assert.equal(report.passedTests, 1);
});

test('duplicate file selection is rejected before Node can silently collapse the inputs', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Supply duplicate directory entries at the filesystem boundary. Run the real selector and CLI.
  writeFileSync(join(dir, 'duplicate.mjs'), [
    "import fs from 'node:fs';",
    "import { basename } from 'node:path';",
    "import { syncBuiltinESMExports } from 'node:module';",
    'const read = fs.readdirSync;',
    'fs.readdirSync = (path, ...args) => {',
    '  const files = read(path, ...args);',
    "  return typeof path === 'string' && basename(path) === 'manga' ? files.concat(files) : files;",
    '};',
    'syncBuiltinESMExports();',
  ].join('\n'));
  const { run, report } = runEvidenceFixture(dir, ['--domain', 'manga'], ['--import', './duplicate.mjs']);
  assert.equal(run.status, 1, run.stderr + run.stdout);
  assert.match(run.stderr, /duplicate.*manga-check\.test\.ts/i);
  assert.equal(report.status, 'FAIL_INCOMPLETE_FILES');
  assert.equal(report.selectedFiles.length, 2);
  assert.deepEqual(report.executedFiles, []);
  assert.equal(report.totalTests, 0);
});

test('T1 evidence cannot credit a skipped or empty file on the strength of another passing file', t => {
  const dir = createIsolatedHostFixture();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [file, selector, field] of [
    ['tests/source-switch/intent-store-and-settle.test.ts', '--all', 'executedFiles'],
    ['scripts/lib/hap-native-preparation.test.mjs', '--scripts-lib', 'executedScriptsLibFiles'],
  ]) {
    const report = join(dir, 't1.json');
    const run = source => {
      writeFileSync(join(dir, file), source);
      return spawnSync(process.execPath, [
        'scripts/test-host.mjs', selector, '--tier', 't1', '--require-non-empty', '--report-json', report,
      ], { cwd: dir, encoding: 'utf8', env: childEnv() });
    };
    for (const noPass of ["import test from 'node:test'; test.skip('not executed', () => {});", 'export const unused = 1;']) {
      const negative = run(noPass);
      assert.equal(negative.status, 1, negative.stderr + negative.stdout);
      assert.match(negative.stderr, /T1.*no passing test/);
      assert.ok(negative.stderr.includes(file), negative.stderr);
      const failed = JSON.parse(readFileSync(report, 'utf8'));
      assert.equal(failed.status, 'FAIL_INCOMPLETE_FILES');
      assert.equal(failed[field].includes(file), false);
    }
    const valid = run("import test from 'node:test'; test('executed', () => {});");
    assert.equal(valid.status, 0, valid.stderr + valid.stdout);
    assert.ok(JSON.parse(readFileSync(report, 'utf8'))[field].includes(file));
  }
});

test('CLI negative cases fail loudly with deterministic exit codes and clear failure reasons', () => {
  // Negative case 1, 2, 3: missed domain, same-count wrong domain, missed single file via run-impact-checks.mjs CLI.
  const runTamperedImpact = (tamperedReportExpr) => {
    const mockRunner = [
      "import { writeFileSync } from 'node:fs';",
      "import { resolve } from 'node:path';",
      "export * from './test-host-real.mjs';",
      "const idx = process.argv.indexOf('--report-json');",
      'if (idx >= 0) {',
      '  const reportPath = resolve(process.cwd(), process.argv[idx + 1]);',
      `  const payload = ${tamperedReportExpr};`,
      "  writeFileSync(reportPath, JSON.stringify(payload, null, 2) + '\\n');",
      '}',
    ].join('\n');
    const dir = createIsolatedHostFixture({ withTamperedRunner: mockRunner });
    try {
      const base = initGitRepo(dir);
      commitChange(
        dir,
        'entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets',
        "export const linearProgressOk = 'ProgressType.Linear height(8)';\n",
        'modify SharedDownloadBookRow',
      );
      return spawnSync(
        process.execPath,
        ['scripts/ci/run-impact-checks.mjs', '--base', base, '--tier', 't0', '--skip-sdk-gates'],
        { cwd: dir, encoding: 'utf8', env: childEnv() },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // (a) Missed domain: drops source-switch completely.
  const missedDomainRes = runTamperedImpact(JSON.stringify({
    status: 'PASS',
    selectedFiles: ['tests/downloads/download-behavior.test.ts'],
    executedFiles: ['tests/downloads/download-behavior.test.ts'],
    totalTests: 1,
    passedTests: 1,
    failedTests: 0,
    skippedTests: 0,
  }));
  assert.equal(missedDomainRes.status, 1);
  assert.match(missedDomainRes.stdout, /FAIL — Host incremental checks \(Host impact completeness check failed: domain mismatch \(missing domains \[.*source-switch.*\]\)/);

  // (b) Same-count wrong domain: replaces source-switch with bookshelf (same domain count = 7, wrong domain).
  const wrongDomainPayload = {
    status: 'PASS',
    selectedFiles: [
      'tests/contracts/arkts-builder-binding.test.ts',
      'tests/delivery/architecture-ratchet.test.ts',
      'tests/detail-reading/detail-check.test.ts',
      'tests/downloads/download-behavior.test.ts',
      'tests/manga/manga-check.test.ts',
      'tests/navigation-geometry/ui-structural-guardrails.test.ts',
      'tests/bookshelf/transitive-consumer.test.ts',
    ],
    executedFiles: [
      'tests/contracts/arkts-builder-binding.test.ts',
      'tests/delivery/architecture-ratchet.test.ts',
      'tests/detail-reading/detail-check.test.ts',
      'tests/downloads/download-behavior.test.ts',
      'tests/manga/manga-check.test.ts',
      'tests/navigation-geometry/ui-structural-guardrails.test.ts',
      'tests/bookshelf/transitive-consumer.test.ts',
    ],
    totalTests: 7,
    passedTests: 7,
    failedTests: 0,
    skippedTests: 0,
  };
  const sameCountWrongDomainRes = runTamperedImpact(JSON.stringify(wrongDomainPayload));
  assert.equal(sameCountWrongDomainRes.status, 1);
  assert.match(sameCountWrongDomainRes.stdout, /missing domains \[source-switch\]/);
  assert.match(sameCountWrongDomainRes.stdout, /unexpected domains \[bookshelf\]/);

  // (c) Missed single file: runs source-switch/cursor-stale-retry.test.ts (so source-switch domain IS present!),
  //     but misses tests/source-switch/filter-geometry.test.ts (both when selectedFiles omits it and when executedFiles omits it).
  const missedSingleSelectedPayload = {
    status: 'PASS',
    selectedFiles: [
      'tests/contracts/arkts-builder-binding.test.ts',
      'tests/delivery/architecture-ratchet.test.ts',
      'tests/detail-reading/detail-check.test.ts',
      'tests/downloads/download-behavior.test.ts',
      'tests/manga/manga-check.test.ts',
      'tests/navigation-geometry/ui-structural-guardrails.test.ts',
      'tests/source-switch/cursor-stale-retry.test.ts',
    ],
    executedFiles: [
      'tests/contracts/arkts-builder-binding.test.ts',
      'tests/delivery/architecture-ratchet.test.ts',
      'tests/detail-reading/detail-check.test.ts',
      'tests/downloads/download-behavior.test.ts',
      'tests/manga/manga-check.test.ts',
      'tests/navigation-geometry/ui-structural-guardrails.test.ts',
      'tests/source-switch/cursor-stale-retry.test.ts',
    ],
    totalTests: 7,
    passedTests: 7,
    failedTests: 0,
    skippedTests: 0,
  };
  const missedSingleSelectedRes = runTamperedImpact(JSON.stringify(missedSingleSelectedPayload));
  assert.equal(missedSingleSelectedRes.status, 1);
  assert.match(missedSingleSelectedRes.stdout, /selected file set mismatch \(missing selectedFiles \[tests\/source-switch\/filter-geometry\.test\.ts\]/);

  const missedSingleExecutedPayload = {
    ...missedSingleSelectedPayload,
    selectedFiles: [
      'tests/contracts/arkts-builder-binding.test.ts',
      'tests/delivery/architecture-ratchet.test.ts',
      'tests/detail-reading/detail-check.test.ts',
      'tests/downloads/download-behavior.test.ts',
      'tests/manga/manga-check.test.ts',
      'tests/navigation-geometry/ui-structural-guardrails.test.ts',
      'tests/source-switch/filter-geometry.test.ts',
    ],
  };
  const missedSingleExecutedRes = runTamperedImpact(JSON.stringify(missedSingleExecutedPayload));
  assert.equal(missedSingleExecutedRes.status, 1);
  assert.match(missedSingleExecutedRes.stdout, /executed file set mismatch \(missed files \[tests\/source-switch\/filter-geometry\.test\.ts\]/);

  // Negative case (d) & (e): zero-hit selection and all-skipped execution directly on test-host.mjs CLI.
  const dir = createIsolatedHostFixture();
  try {
    const base = initGitRepo(dir);
    commitChange(dir, 'README.md', '# Doc-only change\n', 'docs only');
    const zeroReport = join(dir, 'zero-report.json');
    const zeroHitRes = spawnSync(
      process.execPath,
      ['scripts/test-host.mjs', '--changed-from', base, '--committed', '--tier', 't0', '--require-non-empty', '--report-json', zeroReport],
      { cwd: dir, encoding: 'utf8', env: childEnv() },
    );
    assert.equal(zeroHitRes.status, 1);
    assert.match(zeroHitRes.stderr, /zero matching test files/);
    assert.equal(JSON.parse(readFileSync(zeroReport, 'utf8')).status, 'FAIL_EMPTY');

    // (e) All-skipped execution in a test domain.
    writeFileSync(
      join(dir, 'tests/manga/manga-check.test.ts'),
      "import { test } from 'node:test';\ntest('always skipped', (t) => { t.skip('simulated skip'); });\n",
    );
    const skipReport = join(dir, 'skip-report.json');
    const allSkippedRes = spawnSync(
      process.execPath,
      ['scripts/test-host.mjs', '--domain', 'manga', '--tier', 't0', '--require-non-empty', '--report-json', skipReport],
      { cwd: dir, encoding: 'utf8', env: childEnv() },
    );
    assert.equal(allSkippedRes.status, 1);
    assert.match(allSkippedRes.stderr, /all 1 executed test case\(s\) were skipped/);
    const skipJson = JSON.parse(readFileSync(skipReport, 'utf8'));
    assert.equal(skipJson.status, 'FAIL_ALL_SKIPPED');
    assert.equal(skipJson.totalTests, 1);
    assert.equal(skipJson.skippedTests, 1);
    assert.deepEqual(skipJson.executedFiles, []);

    // Direct unit check on validateHostTestReport for all-skipped status and tampered empty selectedFiles.
    const validation = validateHostTestReport(skipJson, { domains: ['manga'], selectedFiles: ['tests/manga/manga-check.test.ts'] });
    assert.equal(validation.ok, false);

    const emptySelectedValidation = validateHostTestReport(
      {
        status: 'PASS',
        selectedFiles: [],
        executedFiles: ['tests/manga/manga-check.test.ts'],
        totalTests: 1,
        passedTests: 1,
        failedTests: 0,
        skippedTests: 0,
      },
      { domains: ['manga'], selectedFiles: ['tests/manga/manga-check.test.ts'] },
    );
    assert.equal(emptySelectedValidation.ok, false);
    assert.match(emptySelectedValidation.reason, /selected file set mismatch/);

    // (f) FORCE_COLOR=1 must not break summary parsing on passing runs.
    const colorReport = join(dir, 'force-color-report.json');
    const colorRes = spawnSync(
      process.execPath,
      ['scripts/test-host.mjs', '--domain', 'detail-reading', '--tier', 't0', '--require-non-empty', '--report-json', colorReport],
      { cwd: dir, encoding: 'utf8', env: childEnv({ FORCE_COLOR: '1' }) },
    );
    assert.equal(colorRes.status, 0, colorRes.stderr + colorRes.stdout);
    const colorJson = JSON.parse(readFileSync(colorReport, 'utf8'));
    assert.equal(colorJson.status, 'PASS');
    assert.equal(colorJson.totalTests, 1);
    assert.equal(colorJson.passedTests, 1);

    // (g) All-t.todo() / zero-passed run fails loudly with FAIL_ZERO_PASSED.
    writeFileSync(
      join(dir, 'tests/detail-reading/detail-check.test.ts'),
      "import { test } from 'node:test';\ntest('todo only', (t) => { t.todo('not implemented yet'); });\n",
    );
    const todoReport = join(dir, 'todo-report.json');
    const todoRes = spawnSync(
      process.execPath,
      ['scripts/test-host.mjs', '--domain', 'detail-reading', '--tier', 't0', '--require-non-empty', '--report-json', todoReport],
      { cwd: dir, encoding: 'utf8', env: childEnv({ FORCE_COLOR: '1' }) },
    );
    assert.equal(todoRes.status, 1);
    assert.match(todoRes.stderr, /0 passed/);
    const todoJson = JSON.parse(readFileSync(todoReport, 'utf8'));
    assert.equal(todoJson.status, 'FAIL_ZERO_PASSED');
    assert.equal(todoJson.totalTests, 1);
    assert.equal(todoJson.passedTests, 0);
    assert.deepEqual(todoJson.executedFiles, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // (h) Tampered scripts-lib report missing an expected scripts/lib file fails run-impact-checks.mjs.
  const libDir = createIsolatedHostFixture();
  try {
    copyFileSync(join(libDir, 'scripts/test-host.mjs'), join(libDir, 'scripts/test-host-real.mjs'));
    writeFileSync(
      join(libDir, 'scripts/test-host.mjs'),
      [
        "import { writeFileSync } from 'node:fs';",
        "import { resolve } from 'node:path';",
        "import * as real from './test-host-real.mjs';",
        "export * from './test-host-real.mjs';",
        "const idx = process.argv.indexOf('--report-json');",
        'if (idx >= 0) {',
        '  const reportPath = resolve(process.cwd(), process.argv[idx + 1]);',
        "  if (process.argv.includes('--scripts-lib')) {",
        '    writeFileSync(reportPath, JSON.stringify({',
        "      status: 'PASS', executedScriptsLibFiles: ['scripts/lib/wrong.test.mjs'], skippedSdkScriptsLibFiles: [],",
        '      totalTests: 1, passedTests: 1, failedTests: 0, skippedTests: 0,',
        '    }));',
        '  } else {',
        '    const sel = real.affectedHostSelection([',
        "      'entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets',",
        "    ], { tier: 't0' });",
        '    writeFileSync(reportPath, JSON.stringify({',
        "      status: 'PASS', selectedFiles: sel.selectedFiles, executedFiles: sel.selectedFiles,",
        '      totalTests: 1, passedTests: 1, failedTests: 0, skippedTests: 0,',
        '    }));',
        '  }',
        '}',
      ].join('\n'),
    );
    const base = initGitRepo(libDir);
    commitChange(
      libDir,
      'entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets',
      "export const linearProgressOk = 'ProgressType.Linear height(10)';\n",
      'update for scripts-lib negative test',
    );
    const missingLibRes = spawnSync(
      process.execPath,
      ['scripts/ci/run-impact-checks.mjs', '--base', base, '--tier', 't0', '--skip-sdk-gates'],
      { cwd: libDir, encoding: 'utf8', env: childEnv() },
    );
    assert.equal(missingLibRes.status, 1);
    assert.match(missingLibRes.stdout, /scripts-lib file set mismatch \(missed \[scripts\/lib\/sample-t0\.test\.mjs\]; unexpected \[scripts\/lib\/wrong\.test\.mjs\]\)/);
  } finally {
    rmSync(libDir, { recursive: true, force: true });
  }
});

test('extractDirectModuleImports does not swallow across export/import statement boundaries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'import-boundary-'));
  try {
    mkdirSync(join(dir, 'entry/src/main/ets/backup'), { recursive: true });
    writeFileSync(join(dir, 'entry/src/main/ets/backup/Files.ts'), 'export const a = 1;\n');
    writeFileSync(join(dir, 'entry/src/main/ets/backup/Policy.ts'), 'export type Manifest = { ok: boolean };\n');
    const sample = [
      "import { a } from './Files';",
      'export { a };',
      "import type { Manifest } from './Policy';",
      'export const x: Manifest = { ok: true };',
    ].join('\n');
    const imports = extractDirectModuleImports(dir, 'entry/src/main/ets/backup/Startup.ts', sample);
    assert.deepEqual(imports, ['entry/src/main/ets/backup/Files.ts']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('affectedHostDomains preserves exact compatibility with test-host.mjs exports', () => {
  const domains = affectedHostDomains(['entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets']);
  assert.ok(domains.includes('source-switch'));
  assert.ok(domains.includes('downloads'));
});

test('FEATURE_DOMAINS routes source, reading, and downloads changes to added behavioral and contract domains', () => {
  const sourceSel = affectedHostSelection(
    ['entry/src/main/ets/features/source/application/SourceOrchestrator.ts'],
    { rootDir: REPO_ROOT, isStaticHostTest, isCoreCliHostTest },
  );
  for (const expectedDomain of ['navigation-geometry', 'settings-sync-rss', 'source-management', 'contracts']) {
    assert.ok(sourceSel.behavioralDomains.includes(expectedDomain), `source missing behavioralDomain ${expectedDomain}`);
    assert.ok(sourceSel.domains.includes(expectedDomain), `source missing selected domain ${expectedDomain}`);
  }
  assert.equal(sourceSel.behavioralDomains.includes('downloads'), false);

  const readingSel = affectedHostSelection(
    ['entry/src/main/ets/features/reading/application/ReaderSettingsGateway.ts'],
    { rootDir: REPO_ROOT, isStaticHostTest, isCoreCliHostTest },
  );
  assert.ok(readingSel.behavioralDomains.includes('contracts'));
  assert.ok(readingSel.domains.includes('contracts'));

  const downloadsSelAll = affectedHostSelection(
    ['entry/src/main/ets/features/downloads/application/DownloadCoordinator.ts'],
    { rootDir: REPO_ROOT, isStaticHostTest, isCoreCliHostTest },
  );
  const downloadsSelT0 = affectedHostSelection(
    ['entry/src/main/ets/features/downloads/application/DownloadCoordinator.ts'],
    { rootDir: REPO_ROOT, tier: 't0', isStaticHostTest, isCoreCliHostTest },
  );
  for (const expectedDomain of ['contracts', 'settings-sync-rss']) {
    assert.ok(downloadsSelAll.behavioralDomains.includes(expectedDomain), `downloads missing behavioralDomain ${expectedDomain}`);
    assert.ok(downloadsSelT0.domains.includes(expectedDomain), `downloads t0 missing domain ${expectedDomain}`);
  }
  assert.ok(downloadsSelAll.selectedFiles.includes('tests/settings-sync-rss/webdav-sync-orchestrator.test.ts'));
  assert.equal(downloadsSelT0.selectedFiles.includes('tests/settings-sync-rss/webdav-sync-orchestrator.test.ts'), false);
  assert.ok(downloadsSelT0.selectedFiles.includes('tests/contracts/core-wire.test.ts'));

  // Negative/mutation check: validateHostTestReport must fail if any newly mapped domain is dropped.
  const withoutAddedDomain = downloadsSelT0.selectedFiles.filter(f => !f.startsWith('tests/settings-sync-rss/'));
  const missingAddedDomain = validateHostTestReport(
    {
      status: 'PASS',
      selectedFiles: withoutAddedDomain,
      executedFiles: withoutAddedDomain,
      totalTests: 1,
      passedTests: 1,
      failedTests: 0,
      skippedTests: 0,
    },
    downloadsSelT0,
  );
  assert.equal(missingAddedDomain.ok, false);
  assert.match(missingAddedDomain.reason, /missing domains \[settings-sync-rss\]/);
});
