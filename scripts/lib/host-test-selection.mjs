import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FEATURE_DOMAINS = new Map([
  ['bookshelf', {
    hostDomains: ['bookshelf', 'contracts', 'search', 'detail-reading', 'downloads', 'navigation-geometry', 'settings-sync-rss', 'source-management'],
    vmJourneys: ['J1', 'J2', 'J3', 'J14'],
  }],
  ['discover', { hostDomains: ['search', 'bookshelf'], vmJourneys: ['J7', 'J8'] }],
  ['downloads', { hostDomains: ['contracts', 'delivery', 'detail-reading', 'downloads', 'manga', 'navigation-geometry', 'settings-sync-rss'], vmJourneys: ['J5'] }],
  ['manga', {
    hostDomains: ['delivery', 'manga', 'detail-reading', 'source-management', 'source-switch', 'downloads', 'navigation-geometry'],
    vmJourneys: ['J6'],
  }],
  ['reading', {
    hostDomains: ['delivery', 'detail-reading', 'bookshelf', 'contracts', 'manga', 'downloads', 'source-management', 'source-switch', 'settings-sync-rss', 'navigation-geometry'],
    vmJourneys: ['J2', 'J4', 'J6', 'J8', 'J9', 'J10', 'J11', 'J12', 'J14'],
  }],
  ['search', {
    hostDomains: ['delivery', 'search', 'bookshelf', 'contracts', 'detail-reading', 'source-switch', 'navigation-geometry'],
    vmJourneys: ['J2', 'J3', 'J6', 'J8'],
  }],
  ['settings', { hostDomains: ['delivery', 'detail-reading', 'settings-sync-rss', 'source-management', 'navigation-geometry'], vmJourneys: ['J7', 'J8', 'J11', 'J12', 'J14'] }],
  ['source', {
    hostDomains: ['bookshelf', 'contracts', 'detail-reading', 'navigation-geometry', 'search', 'settings-sync-rss', 'source-management', 'source-switch'],
    vmJourneys: ['J2', 'J6', 'J7', 'J12', 'J13'],
  }],
  ['sync', { hostDomains: ['settings-sync-rss'], vmJourneys: ['J7', 'J8', 'J14'] }],
]);

export function normalizeRepoPath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isHostDocument(filePath) {
  const rel = normalizeRepoPath(filePath);
  return rel.endsWith('.md') || rel.startsWith('docs/') || rel.startsWith('.reader-artifacts/');
}

export function domainOfHostTest(testFile) {
  const match = /^tests\/([^/]+)\//.exec(normalizeRepoPath(testFile));
  if (!match || match[1] === 'helpers') return undefined;
  return match[1];
}

export function listHostTestsByDomain(rootDir) {
  const testsRoot = join(rootDir, 'tests');
  if (!existsSync(testsRoot)) return new Map();
  const entries = readdirSync(testsRoot, { withFileTypes: true });
  return new Map(
    entries
      .filter(entry => entry.isDirectory() && entry.name !== 'helpers')
      .map(entry => [
        entry.name,
        readdirSync(join(testsRoot, entry.name))
          .filter(name => name.endsWith('.test.ts'))
          .sort()
          .map(name => `tests/${entry.name}/${name}`),
      ])
      .filter(([, files]) => files.length > 0)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

/**
 * Strip JS/TS/ArkTS comments while keeping string and template literals intact
 * so module specifiers and path literals remain scannable.
 */
function stripCommentsPreservingStrings(source) {
  if (!source.includes('//') && !source.includes('/*')) return source;
  const out = [];
  let copyFrom = 0;
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = i + 1 < source.length ? source[i + 1] : '';
    if (ch === '/' && next === '/') {
      if (i > copyFrom) out.push(source.slice(copyFrom, i));
      const nl = source.indexOf('\n', i + 2);
      i = nl === -1 ? source.length : nl;
      out.push(' ');
      copyFrom = i;
      continue;
    }
    if (ch === '/' && next === '*') {
      if (i > copyFrom) out.push(source.slice(copyFrom, i));
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      const chunk = source.slice(i, stop);
      out.push(chunk.includes('\n') ? chunk.replace(/[^\n]/g, ' ') : ' ');
      i = stop;
      copyFrom = i;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < source.length) {
        const sc = source[i];
        i += 1;
        if (sc === '\\') {
          i += 1;
          continue;
        }
        if (sc === quote) break;
      }
      continue;
    }
    i += 1;
  }
  if (copyFrom === 0) return source;
  if (copyFrom < source.length) out.push(source.slice(copyFrom));
  return out.join('');
}

function isTypeOnlyImportClause(rawClause) {
  const clause = rawClause.replace(/\s+/g, ' ').trim();
  if (/^type(?:\s+\*|\s*\{|\s+[A-Za-z_$])/.test(clause)) return true;
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const parts = clause.slice(1, -1).split(',').map(part => part.trim()).filter(Boolean);
    return parts.length > 0 && parts.every(part => /^type\s+[A-Za-z_$]/.test(part));
  }
  return false;
}

function isTypeOnlyExportClause(rawClause) {
  const clause = rawClause.replace(/\s+/g, ' ').trim();
  if (/^type\b/.test(clause)) return true;
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const parts = clause.slice(1, -1).split(',').map(part => part.trim()).filter(Boolean);
    return parts.length > 0 && parts.every(part => /^type\s+[A-Za-z_$]/.test(part));
  }
  return false;
}

function isRegularFile(rootDir, relPath) {
  const full = join(rootDir, relPath);
  if (!existsSync(full)) return false;
  try {
    return statSync(full).isFile();
  } catch {
    return false;
  }
}

function collectRelativeTargets(rootDir, fromRel, specifier, targets, includeMissing) {
  if (!specifier.startsWith('.')) return;
  const cleanSpec = specifier.split(/[?#]/)[0];
  const base = posix.normalize(posix.join(posix.dirname(fromRel), cleanSpec));
  if (base.startsWith('..')) return;
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.ets`,
    `${base}.mts`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.js`,
    `${base}/index.ts`,
    `${base}/index.ets`,
    `${base}/index.mjs`,
  ];
  // --no-renames supplies deleted paths even though HEAD can no longer
  // resolve them. Keep the literal or the missing extensionless candidates
  // up to the current match, including a removed higher-priority module.
  const directory = cleanSpec.endsWith('/') || ['.', '..'].includes(posix.basename(cleanSpec));
  const extensionless = !posix.extname(base);
  if (includeMissing && !directory && !extensionless) targets.add(base);
  for (const candidate of candidates) {
    const exists = isRegularFile(rootDir, candidate);
    if (exists || (includeMissing && !directory && extensionless && candidate !== base)) targets.add(candidate);
    if (exists) break;
  }
}

const IDENT = '[A-Za-z_$][A-Za-z0-9_$]*';
const NAMED_CLAUSE = '\\{[^;{}]*\\}';
const NAMESPACE_CLAUSE = `\\*\\s+as\\s+${IDENT}`;
const IMPORT_CLAUSE = `(?:(?:type|lazy)\\s+)?(?:${IDENT}(?:\\s*,\\s*(?:${NAMESPACE_CLAUSE}|${NAMED_CLAUSE}))?|${NAMESPACE_CLAUSE}|${NAMED_CLAUSE})`;
const EXPORT_CLAUSE = `(?:type\\s+)?(?:\\*(?:\\s+as\\s+${IDENT})?|${NAMED_CLAUSE})`;
const IMPORT_FROM_RE = new RegExp(`(?:^|\\n)[ \\t]*import\\s+(${IMPORT_CLAUSE})\\s*\\bfrom\\s+['"]([^'"]+)['"]`, 'g');
const EXPORT_FROM_RE = new RegExp(`(?:^|\\n)[ \\t]*export\\s+(${EXPORT_CLAUSE})\\s*\\bfrom\\s+['"]([^'"]+)['"]`, 'g');
const SIDE_EFFECT_IMPORT_RE = /(?:^|\n)[ \t]*import\s+['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const NEW_URL_RE = /\bnew\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;

export function extractDirectModuleImports(rootDir, relPath, sourceText, { includeMissing = false } = {}) {
  const cleaned = stripCommentsPreservingStrings(sourceText);
  const resolved = new Set();

  for (const [re, isExport] of [[IMPORT_FROM_RE, false], [EXPORT_FROM_RE, true]]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(cleaned)) !== null) {
      const clause = match[1];
      const spec = match[2];
      if (isExport ? isTypeOnlyExportClause(clause) : isTypeOnlyImportClause(clause)) continue;
      collectRelativeTargets(rootDir, relPath, spec, resolved, includeMissing);
    }
  }
  for (const re of [SIDE_EFFECT_IMPORT_RE, DYNAMIC_IMPORT_RE, NEW_URL_RE]) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(cleaned)) !== null) {
      collectRelativeTargets(rootDir, relPath, match[1], resolved, includeMissing);
    }
  }
  return [...resolved].sort();
}

function extractExplicitFileReferences(rootDir, relPath, sourceText) {
  const cleaned = stripCommentsPreservingStrings(sourceText);
  const refs = new Set();

  const tryAdd = (candidate) => {
    const norm = posix.normalize(candidate);
    if (!norm.startsWith('..')) refs.add(norm);
  };

  // Relative paths inside repo (e.g. '../../entry/src/main/ets/...' or '../contracts/rpc-projections.json').
  const relLitRe = /['"`](\.\.?\/[^'"`\s$]+(?:\.(?:ets|ts|mts|mjs|cjs|js|json|svg|png))?)['"`]/g;
  for (const match of cleaned.matchAll(relLitRe)) {
    // Runtime imports above handle extension inference. A literal file
    // read cannot fall back to other extensions when its target disappears.
    collectRelativeTargets(rootDir, relPath, match[1], refs, Boolean(posix.extname(match[1])));
  }

  // Repo-root or entry/src/main/ets-relative path literals used by fs.readFileSync helpers.
  const repoLitRe = /['"`]((?:entry\/src\/main\/(?:ets|resources)|scripts|tools|\.github\/workflows)\/[A-Za-z0-9_./-]+\.(?:ets|ts|mts|mjs|cjs|js|json|sh|ya?ml|svg|png))['"`]/g;
  for (const match of cleaned.matchAll(repoLitRe)) {
    tryAdd(match[1]);
  }

  const etsSubLitRe = /['"`]((?:app|backup|common|entryability|features|pages|platform|ui)\/[A-Za-z0-9_./-]+\.(?:ets|ts))['"`]/g;
  for (const match of cleaned.matchAll(etsSubLitRe)) {
    tryAdd(`entry/src/main/ets/${match[1]}`);
  }

  // Template dir prefixes paired with standalone filenames in the same test file (e.g. `features/search/ui/${file}`).
  const templatePrefixes = [...cleaned.matchAll(/`((?:app|backup|common|entryability|features|pages|platform|ui)\/[A-Za-z0-9_./-]*\/)\$\{[^}]+\}`/g)]
    .map(match => `entry/src/main/ets/${match[1]}`);
  if (templatePrefixes.length > 0) {
    const fileNames = [...cleaned.matchAll(/['"]([A-Za-z0-9_.-]+\.(?:ets|ts))['"]/g)].map(match => match[1]);
    for (const prefix of templatePrefixes) {
      for (const fileName of fileNames) {
        tryAdd(`${prefix}${fileName}`);
      }
    }
  }

  return [...refs].sort();
}

const TEST_RUNNER_INFRA_SCRIPTS = new Set([
  'scripts/test-host.mjs',
  'scripts/lib/host-test-selection.mjs',
]);

function detectScannerScopes(testRel, sourceText, transitiveScriptTexts) {
  const scopes = new Set();
  const bareEtsRootRe = /['"`](?:\.\.\/)*entry\/src\/main\/ets\/?['"`]/;
  const bareTestsRootRe = /['"`](?:\.\.\/)*tests\/?['"`]/;
  const parentTestsUrlRe = /\bnew\s+URL\s*\(\s*['"]\.\.\/?['"]\s*,\s*import\.meta\.url\s*\)/;
  const bareScriptsLibDirRe = /['"`](?:\.\.\/)*scripts\/lib\/?['"`]/;
  const bareMediaDirRe = /['"`](?:\.\.\/)*entry\/src\/main\/resources\/base\/media\/?['"`]/;
  const bareWorkflowsDirRe = /['"`](?:\.\.\/)*\.github\/workflows\/?['"`]/;

  const entries = [{ rel: testRel, text: sourceText }, ...transitiveScriptTexts];
  for (const { rel, text } of entries) {
    const cleaned = stripCommentsPreservingStrings(text);
    if (!/\breaddir(?:Sync)?\b/.test(cleaned)) continue;

    if (bareEtsRootRe.test(cleaned)) {
      // Distinguish .ets-only scanners vs .ts+.ets scanners from file extension filters in the directory walker.
      const scansTs =
        /\.endsWith\s*\(\s*['"]\.ts['"]\s*\)/.test(cleaned) ||
        /\[\s*['"]\.ts['"]\s*,\s*['"]\.ets['"]\s*\]/.test(cleaned) ||
        /\[\s*['"]\.ets['"]\s*,\s*['"]\.ts['"]\s*\]/.test(cleaned);
      scopes.add(scansTs ? 'ets-all' : 'ets-ets');
    }

    if (bareTestsRootRe.test(cleaned) || (rel.startsWith('tests/') && parentTestsUrlRe.test(cleaned))) {
      scopes.add('tests-all');
    }

    if (bareScriptsLibDirRe.test(cleaned)) {
      scopes.add('scripts-lib-inventory');
    }

    if (bareMediaDirRe.test(cleaned)) {
      scopes.add('media-dir');
    }

    if (bareWorkflowsDirRe.test(cleaned)) {
      scopes.add('workflows-dir');
    }
  }

  return scopes;
}

const graphCache = new Map();

export function buildHostTestGraph(rootDir, { useCache = true } = {}) {
  const resolvedRoot = resolve(rootDir);
  if (useCache && graphCache.has(resolvedRoot)) {
    return graphCache.get(resolvedRoot);
  }

  const testsByDomain = listHostTestsByDomain(resolvedRoot);
  const allTests = [...testsByDomain.values()].flat().sort();
  const fileTextCache = new Map();
  const readText = (relPath) => {
    if (!fileTextCache.has(relPath)) {
      const full = join(resolvedRoot, relPath);
      fileTextCache.set(relPath, isRegularFile(resolvedRoot, relPath) ? readFileSync(full, 'utf8') : '');
    }
    return fileTextCache.get(relPath);
  };

  const directImportsCache = new Map();
  const getDirectImports = (relPath) => {
    if (!directImportsCache.has(relPath)) {
      const text = readText(relPath);
      directImportsCache.set(relPath, text ? extractDirectModuleImports(resolvedRoot, relPath, text, { includeMissing: true }) : []);
    }
    return directImportsCache.get(relPath);
  };

  const transitiveImportsByTest = new Map();
  const testsByImportedOrReadFile = new Map();
  const scannerTestsByScope = new Map([
    ['ets-all', new Set()],
    ['ets-ets', new Set()],
    ['tests-all', new Set()],
    ['media-dir', new Set()],
    ['workflows-dir', new Set()],
    ['scripts-lib-inventory', new Set()],
  ]);

  const recordFileConsumer = (filePath, testFile) => {
    let set = testsByImportedOrReadFile.get(filePath);
    if (!set) {
      set = new Set();
      testsByImportedOrReadFile.set(filePath, set);
    }
    set.add(testFile);
  };

  function transitiveImports(testFile) {
    const visited = new Set([testFile]);
    const queue = [testFile];
    const transitiveDeps = new Set();
    while (queue.length > 0) {
      const current = queue.pop();
      for (const dep of getDirectImports(current)) {
        transitiveDeps.add(dep);
        if (!visited.has(dep) && (dep.endsWith('.ts') || dep.endsWith('.ets') || dep.endsWith('.mts') || dep.endsWith('.mjs') || dep.endsWith('.cjs') || dep.endsWith('.js'))) {
          visited.add(dep);
          queue.push(dep);
        }
      }
    }

    return transitiveDeps;
  }

  for (const testFile of allTests) {
    const directScriptTexts = getDirectImports(testFile)
      .filter(dep => (dep.startsWith('scripts/') || dep.startsWith('tools/')) && !TEST_RUNNER_INFRA_SCRIPTS.has(dep))
      .map(dep => ({ rel: dep, text: readText(dep) }));
    const transitiveDeps = transitiveImports(testFile);
    for (const dep of transitiveDeps) recordFileConsumer(dep, testFile);
    const testText = readText(testFile);
    for (const ref of extractExplicitFileReferences(resolvedRoot, testFile, testText)) {
      recordFileConsumer(ref, testFile);
    }

    // Also include explicit file references inside transitive helper modules under tests/helpers/.
    for (const dep of transitiveDeps) {
      if (dep.startsWith('tests/helpers/')) {
        for (const ref of extractExplicitFileReferences(resolvedRoot, dep, readText(dep))) {
          recordFileConsumer(ref, testFile);
        }
      }
    }

    const scopes = detectScannerScopes(testFile, testText, directScriptTexts);
    for (const scope of scopes) {
      scannerTestsByScope.get(scope)?.add(testFile);
    }
    transitiveImportsByTest.set(testFile, transitiveDeps);
  }

  // Trace modules without loading the Core-dependent pipeline in a T0 checkout.
  // The CLI exercised through spawn is an input even without a static import.
  const toolchainInputs = new Set(['scripts/test-toolchain-portability.mjs', 'scripts/deveco-build.mjs']);
  for (const file of [...toolchainInputs]) {
    for (const dep of transitiveImports(file)) toolchainInputs.add(dep);
  }
  // The workflow and the lock choose the checkout supplying the Core modules.
  toolchainInputs.add('scripts/core-dependency.json');
  toolchainInputs.add('.github/workflows/ci.yml');
  const graph = {
    rootDir: resolvedRoot,
    toolchainInputs,
    testsByDomain,
    allTests,
    transitiveImportsByTest,
    testsByImportedOrReadFile,
    scannerTestsByScope,
  };
  if (useCache) graphCache.set(resolvedRoot, graph);
  return graph;
}

export function clearHostTestSelectionCache() {
  graphCache.clear();
}

function defaultFeatureImpact(filePath) {
  const feature = /^entry\/src\/main\/ets\/features\/([^/]+)\//.exec(filePath)?.[1];
  return FEATURE_DOMAINS.get(feature);
}

export function filterHostTestFiles(fileList, {
  layerMode = 'all',
  tier = 'all',
  isStaticHostTest = () => false,
  isCoreCliHostTest = () => false,
  wave0HostTriageTest = 'tests/delivery/w0-host-triage.test.ts',
} = {}) {
  const byLayer = layerMode === 'static'
    ? fileList.filter(file => isStaticHostTest(file))
    : layerMode === 'behavioral'
      ? fileList.filter(file => !isStaticHostTest(file))
      : fileList;
  if (tier === 't0') {
    return byLayer.filter(file => file === wave0HostTriageTest || !isCoreCliHostTest(file));
  }
  if (tier === 't1') {
    return byLayer.filter(file => isCoreCliHostTest(file));
  }
  return byLayer;
}

/**
 * Compute complete Host test selection for changed paths, cleanly separating:
 * - behavioralDomains: full domain suites selected by feature/behavioral impact
 * - globalStructuralTests: cross-directory scanner tests covering the changed paths
 * - targetedTests: individual tests in non-selected domains linked via import/fs-read
 * - selectedFiles: exact sorted union (with optional tier/layer filters)
 * - domains: sorted unique domains of selectedFiles
 */
export function affectedHostSelection(paths, options = {}) {
  const {
    rootDir = fileURLToPath(new URL('../../', import.meta.url)),
    graph: providedGraph,
    tier = 'all',
    layerMode = 'all',
    isStaticHostTest = () => false,
    isCoreCliHostTest = () => false,
    wave0HostTriageTest = 'tests/delivery/w0-host-triage.test.ts',
    useCache = false,
  } = options;

  const graph = providedGraph ?? buildHostTestGraph(rootDir, { useCache });
  const { testsByDomain, allTests, testsByImportedOrReadFile, scannerTestsByScope } = graph;
  let toolchainPortability = false;

  const behavioralDomains = new Set();
  const globalStructuralTests = new Set();
  const targetedTests = new Set();
  let selectAllBehavioral = false;

  const addGlobalScope = (scope) => {
    for (const testFile of scannerTestsByScope.get(scope) ?? []) {
      globalStructuralTests.add(testFile);
    }
  };

  for (const rawPath of paths) {
    const filePath = normalizeRepoPath(rawPath);
    if (!filePath || isHostDocument(filePath)) continue;
    if (filePath.startsWith('tools/') || graph.toolchainInputs.has(filePath)) toolchainPortability = true;

    // Direct or transitive import / explicit fs consumers always apply regardless of path category.
    for (const consumer of testsByImportedOrReadFile.get(filePath) ?? []) {
      targetedTests.add(consumer);
    }

    // Global scanner scope triggers based on file tree & extension.
    if (filePath.startsWith('entry/src/main/ets/')) {
      if (filePath.endsWith('.ts') || filePath.endsWith('.ets')) {
        addGlobalScope('ets-all');
      }
      if (filePath.endsWith('.ets')) {
        addGlobalScope('ets-ets');
      }
    }
    if (filePath.startsWith('tests/') && (filePath.endsWith('.ts') || filePath.endsWith('.mts') || filePath.endsWith('.ets'))) {
      addGlobalScope('tests-all');
    }
    if (filePath.startsWith('entry/src/main/resources/base/media/')) {
      addGlobalScope('media-dir');
    }
    if (filePath.startsWith('.github/workflows/') && (filePath.endsWith('.yml') || filePath.endsWith('.yaml'))) {
      addGlobalScope('workflows-dir');
    }
    if (filePath.startsWith('scripts/lib/') && filePath.endsWith('.test.mjs')) {
      addGlobalScope('scripts-lib-inventory');
    }

    if (filePath.startsWith('tests/helpers/')) {
      selectAllBehavioral = true;
      continue;
    }

    const ownDomain = domainOfHostTest(filePath);
    if (ownDomain && testsByDomain.has(ownDomain)) {
      if (filePath.endsWith('.test.ts') && testsByDomain.get(ownDomain).includes(filePath)) {
        targetedTests.add(filePath);
      } else {
        // Non-test fixture/helper inside a domain directory can affect any test in that domain.
        behavioralDomains.add(ownDomain);
      }
      continue;
    }

    const impact = defaultFeatureImpact(filePath);
    if (impact === undefined) {
      selectAllBehavioral = true;
      continue;
    }
    for (const domain of impact.hostDomains) {
      if (testsByDomain.has(domain)) behavioralDomains.add(domain);
    }
  }

  if (selectAllBehavioral) {
    for (const domain of testsByDomain.keys()) {
      behavioralDomains.add(domain);
    }
  }

  const rawSelected = new Set();
  for (const domain of behavioralDomains) {
    for (const testFile of testsByDomain.get(domain) ?? []) {
      rawSelected.add(testFile);
    }
  }
  for (const testFile of globalStructuralTests) rawSelected.add(testFile);
  for (const testFile of targetedTests) rawSelected.add(testFile);

  const selectedFiles = filterHostTestFiles([...rawSelected].filter(file => allTests.includes(file)).sort(), {
    layerMode,
    tier,
    isStaticHostTest,
    isCoreCliHostTest,
    wave0HostTriageTest,
  });
  const selectedSet = new Set(selectedFiles);
  const filteredGlobal = [...globalStructuralTests].filter(file => selectedSet.has(file)).sort();
  const filteredTargeted = [...targetedTests].filter(file => selectedSet.has(file) && !globalStructuralTests.has(file)).sort();
  const domains = [...new Set(selectedFiles.map(domainOfHostTest).filter(Boolean))].sort();

  return {
    toolchainPortability,
    behavioralDomains: [...behavioralDomains].sort(),
    globalStructuralTests: filteredGlobal,
    targetedTests: filteredTargeted,
    selectedFiles,
    domains,
  };
}

export function validateHostTestReport(report, expectedSelection, { requireNonEmpty = true } = {}) {
  if (!report || typeof report !== 'object') {
    return { ok: false, reason: 'missing or invalid test report JSON' };
  }
  if (report.status !== 'PASS') {
    return { ok: false, reason: `host test report status is ${String(report.status)}` };
  }
  if (!Array.isArray(report.selectedFiles) || !Array.isArray(report.executedFiles)) {
    return { ok: false, reason: 'invalid test report: selectedFiles and executedFiles must be arrays' };
  }
  for (const field of ['totalTests', 'passedTests', 'failedTests', 'skippedTests']) {
    const val = report[field];
    if (!Number.isInteger(val) || val < 0) {
      return { ok: false, reason: `invalid test report: ${field} must be a non-negative integer (got ${String(val)})` };
    }
  }

  const expectedDomains = [...new Set(expectedSelection?.domains ?? [])].sort();
  const expectedFiles = [...new Set(expectedSelection?.selectedFiles ?? [])].sort();
  const reportedSelectedFiles = [...new Set(report.selectedFiles)].sort();
  const executedFiles = [...new Set(report.executedFiles)].sort();
  if (reportedSelectedFiles.length !== report.selectedFiles.length || executedFiles.length !== report.executedFiles.length) {
    return { ok: false, reason: 'duplicate entry in selectedFiles or executedFiles' };
  }
  const executedDomains = [...new Set(executedFiles.map(domainOfHostTest).filter(Boolean))].sort();

  if (requireNonEmpty && (expectedFiles.length === 0 || executedFiles.length === 0)) {
    return {
      ok: false,
      reason: `zero-hit selection or execution (expected ${expectedFiles.length} files, executed ${executedFiles.length} files)`,
    };
  }

  const expectedDomainSet = new Set(expectedDomains);
  const executedDomainSet = new Set(executedDomains);
  const missingDomains = expectedDomains.filter(domain => !executedDomainSet.has(domain));
  const unexpectedDomains = executedDomains.filter(domain => !expectedDomainSet.has(domain));
  if (missingDomains.length > 0 || unexpectedDomains.length > 0) {
    const parts = [];
    if (missingDomains.length > 0) parts.push(`missing domains [${missingDomains.join(', ')}]`);
    if (unexpectedDomains.length > 0) parts.push(`unexpected domains [${unexpectedDomains.join(', ')}]`);
    return {
      ok: false,
      reason: `domain mismatch (${parts.join('; ')}): expected [${expectedDomains.join(', ')}], executed [${executedDomains.join(', ')}]`,
    };
  }

  const expectedFileSet = new Set(expectedFiles);
  const reportedSelectedSet = new Set(reportedSelectedFiles);
  const missingReportedSelected = expectedFiles.filter(file => !reportedSelectedSet.has(file));
  const unexpectedReportedSelected = reportedSelectedFiles.filter(file => !expectedFileSet.has(file));
  if (missingReportedSelected.length > 0 || unexpectedReportedSelected.length > 0) {
    const parts = [];
    if (missingReportedSelected.length > 0) parts.push(`missing selectedFiles [${missingReportedSelected.join(', ')}]`);
    if (unexpectedReportedSelected.length > 0) parts.push(`unexpected selectedFiles [${unexpectedReportedSelected.join(', ')}]`);
    return {
      ok: false,
      reason: `selected file set mismatch (${parts.join('; ')})`,
    };
  }

  const executedFileSet = new Set(executedFiles);
  const missingFiles = expectedFiles.filter(file => !executedFileSet.has(file));
  const missingSelectedFiles = reportedSelectedFiles.filter(file => !executedFileSet.has(file));
  const unexpectedFiles = executedFiles.filter(file => !expectedFileSet.has(file));
  if (missingFiles.length > 0 || missingSelectedFiles.length > 0 || unexpectedFiles.length > 0) {
    const parts = [];
    const allMissing = [...new Set([...missingFiles, ...missingSelectedFiles])].sort();
    if (allMissing.length > 0) parts.push(`missed files [${allMissing.join(', ')}]`);
    if (unexpectedFiles.length > 0) parts.push(`unexpected files [${unexpectedFiles.join(', ')}]`);
    return {
      ok: false,
      reason: `executed file set mismatch (${parts.join('; ')})`,
    };
  }

  const { totalTests, passedTests, failedTests, skippedTests } = report;
  if (totalTests <= 0) {
    return { ok: false, reason: 'executed 0 test cases across selected files' };
  }
  if (failedTests > 0) {
    return { ok: false, reason: `${failedTests} test case(s) failed` };
  }
  if (skippedTests >= totalTests) {
    return { ok: false, reason: `all ${totalTests} executed test case(s) were skipped` };
  }
  if (passedTests <= 0) {
    return { ok: false, reason: `executed ${totalTests} test case(s) with 0 passed (all skipped, todo, or cancelled)` };
  }
  if (passedTests + skippedTests > totalTests) {
    return { ok: false, reason: 'passed and skipped counts exceed the total' };
  }

  return { ok: true };
}
