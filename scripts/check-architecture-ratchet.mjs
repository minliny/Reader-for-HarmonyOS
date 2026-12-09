#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ETS_ROOT_RELATIVE = 'entry/src/main/ets';
export const DEFAULT_BASELINE_RELATIVE = 'scripts/architecture-ratchet-baseline.json';
const BYPASS_STORE_FILE_RE = /(?:IntentStore|IntentPreferences|IntentFile|ProgressJournal|SnapshotStore|LocalConfigurationReset)\.(?:ts|ets)$/;
const UI_COMPONENT_DECORATOR_RE = /@(?:Component|ComponentV2|Builder|Entry|CustomDialog)\b/;
const MUTABLE_STATIC_RE = /^\s*(?:public|private|protected)?\s*static\s+(?!readonly\b)(?:[A-Za-z_$][A-Za-z0-9_$]*)\s*(?::|=)/m;

const IDENT = '[A-Za-z_$][A-Za-z0-9_$]*';
const NAMED_CLAUSE = '\\{[^;{}]*\\}';
const NAMESPACE_CLAUSE = `\\*\\s+as\\s+${IDENT}`;
const IMPORT_CLAUSE = `(?:(?:type|lazy)\\s+)?(?:${IDENT}(?:\\s*,\\s*(?:${NAMESPACE_CLAUSE}|${NAMED_CLAUSE}))?|${NAMESPACE_CLAUSE}|${NAMED_CLAUSE})`;
const EXPORT_CLAUSE = `(?:type\\s+)?(?:\\*(?:\\s+as\\s+${IDENT})?|${NAMED_CLAUSE})`;

const IMPORT_FROM_STATEMENT_RE = new RegExp(`(?:^|\\n)[ \\t]*import\\s+(${IMPORT_CLAUSE})\\s*\\bfrom\\s+['"]([^'"]+)['"]`, 'g');
const EXPORT_FROM_STATEMENT_RE = new RegExp(`(?:^|\\n)[ \\t]*export\\s+(${EXPORT_CLAUSE})\\s*\\bfrom\\s+['"](\\.[^'"]+)['"]`, 'g');
const ALL_SIDE_EFFECT_IMPORT_RE = /(?:^|\n)[ \t]*import\s+['"]([^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|\n)[ \t]*import\s+['"](\.[^'"]+)['"]/g;

function matchRelativeFromStatements(codeText) {
  const results = [];
  for (const re of [IMPORT_FROM_STATEMENT_RE, EXPORT_FROM_STATEMENT_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(codeText)) !== null) {
      if (m[2].startsWith('.')) {
        results.push({ clause: m[1], spec: m[2] });
      }
    }
  }
  return results;
}
const BUILD_PROFILE_TARGET_RE = /(?:^|\/)build\/default\/generated\/profile\/default\/BuildProfile(?:\.(?:e)?ts)?$/;
const BARE_EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
const READING_CTX_CONTROLLERS_RE = /\bthis\.ctx\.controllers\./g;
const ARKTS_STATIC_BLOCK_RE = /(?:^|\n)[ \t]*static[ \t]*\{/;
const NON_ARKTS_RUNTIME_GLOBALS_RE = /\b(?:AbortController|structuredClone)\b/;
const RAW_FILE_URI_STAT_RE = /\bfileIo\.(?:lstat|stat)\(\s*(?:uri|fileUri|documentUri|sourceUri)\b/;

function countLines(text) {
  if (text.length === 0) return 0;
  return text.endsWith('\n') ? text.slice(0, -1).split('\n').length : text.split('\n').length;
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function isTypeOnlyImportClause(rawClause) {
  const clause = stripComments(rawClause).trim();
  if (/^type(?:\s+\*|\s*\{|\s+[A-Za-z_$])/.test(clause)) {
    return true;
  }
  if (clause.startsWith('{') && clause.endsWith('}')) {
    const specs = clause
      .slice(1, -1)
      .split(',')
      .map(part => part.trim())
      .filter(Boolean);
    return specs.length > 0 && specs.every(spec => /^type\s+[A-Za-z_$]/.test(spec));
  }
  return false;
}

function resolveEtsModule(target, etsFileSet) {
  const candidates = [
    target,
    `${target}.ts`,
    `${target}.ets`,
    `${target}/index.ts`,
    `${target}/index.ets`,
  ];
  for (const candidate of candidates) {
    if (etsFileSet.has(candidate)) return candidate;
  }
  return undefined;
}

function findStronglyConnectedCycles(nodes, adjacency) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adjacency.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1) {
        cycles.push(component.sort((a, b) => a.localeCompare(b)));
      }
    }
  }

  for (const node of nodes) {
    if (!indices.has(node)) {
      strongConnect(node);
    }
  }
  return cycles.sort((a, b) => a.join(' -> ').localeCompare(b.join(' -> ')));
}

function collectSourceFiles(etsRoot, dir = etsRoot, acc = []) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(etsRoot, fullPath, acc);
    } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.ets'))) {
      acc.push(fullPath);
    }
  }
  return acc;
}

function toPosixRelative(etsRoot, fullPath) {
  const rel = posix.normalize(fullPath.slice(etsRoot.length + 1).replaceAll('\\', '/'));
  return rel;
}

function sortedRecord(map) {
  const out = {};
  for (const key of [...map.keys()].sort((a, b) => a.localeCompare(b))) {
    out[key] = map.get(key);
  }
  return out;
}

export function scanArchitectureMetrics(repoRoot) {
  const root = resolve(repoRoot);
  const etsRoot = join(root, ETS_ROOT_RELATIVE);
  if (!existsSync(etsRoot)) {
    throw new Error(`Missing HarmonyOS source root: ${etsRoot}`);
  }

  const uiToPlatformOrGatewayEdges = new Set();
  const crossFeatureEdges = new Map();
  const bareEmptyCatchByFile = new Map();
  let bareEmptyCatchTotal = 0;

  const platformToAppEdges = new Set();
  const uiToAppEdges = new Set();
  const uiToPlatformEdges = new Set();
  const commonToFeaturesEdges = new Set();
  const duplicateImportEntries = new Set();
  const directBuildProfileFiles = new Set();
  let observedMaxLines = 0;
  let observedMaxImports = 0;
  const bypassStoreFiles = new Set();
  const mutableStaticFiles = new Set();
  const nonComponentUiFiles = new Set();
  const preferencesFiles = new Set();
  const arktsStaticInitBlocks = new Set();
  const domOrNodeGlobalsInArkTS = new Set();
  const rawFileUriStatCalls = new Set();
  const readingCtxControllersByFile = new Map();
  let readingCtxControllersTotal = 0;

  const files = collectSourceFiles(etsRoot);
  const relEntries = files.map(fullPath => ({ fullPath, rel: toPosixRelative(etsRoot, fullPath), text: readFileSync(fullPath, 'utf8') }));
  const etsFileSet = new Set(relEntries.map(entry => entry.rel));
  const valueAdjacency = new Map(relEntries.map(entry => [entry.rel, new Set()]));

  // Detect pure re-export modules (`export ... from '...'`) so `crossFeatureEdges`
  // resolves through barrel/shim chains instead of letting 1-line bridges hide edges.
  const pureReexportTargets = new Map();
  const EXPORT_FROM_RE = new RegExp(`(?:^|\\n)[ \\t]*export\\s+(${EXPORT_CLAUSE})\\s*\\bfrom\\s+['"](\\.[^'"]+)['"]\\s*;?`, 'g');
  for (const { rel, text } of relEntries) {
    const relDir = posix.dirname(rel);
    const code = stripComments(text);
    const remainder = code.replace(EXPORT_FROM_RE, '').trim();
    if (remainder.length > 0) continue;
    const targets = [];
    let em;
    EXPORT_FROM_RE.lastIndex = 0;
    const dir = posix.dirname(rel);
    while ((em = EXPORT_FROM_RE.exec(code)) !== null) {
      if (isTypeOnlyImportClause(em[1])) continue;
      const resolved = resolveEtsModule(posix.normalize(dir === '.' ? em[2] : posix.join(dir, em[2])), etsFileSet);
      if (resolved && resolved !== rel) targets.push(resolved);
    }
    if (targets.length > 0) pureReexportTargets.set(rel, targets);
  }
  const expandReexports = (targetRel) => {
    const visited = new Set();
    const out = [];
    const stack = [targetRel];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (!curr || visited.has(curr)) continue;
      visited.add(curr);
      const next = pureReexportTargets.get(curr);
      if (next && next.length > 0) {
        for (const item of next) stack.push(item);
      } else {
        out.push(curr);
      }
    }
    return out;
  };

  for (const { rel, text } of relEntries) {
    const relDir = posix.dirname(rel);

    const lineCount = countLines(text);
    if (lineCount > observedMaxLines) {
      observedMaxLines = lineCount;
    }

    const emptyMatches = text.match(BARE_EMPTY_CATCH_RE);
    if (emptyMatches && emptyMatches.length > 0) {
      bareEmptyCatchByFile.set(rel, emptyMatches.length);
      bareEmptyCatchTotal += emptyMatches.length;
    }

    const srcFeatureMatch = /^features\/([^/]+)\//.exec(rel);
    const isFeatureUi = /^features\/[^/]+\/ui\//.test(rel);
    const isPlatform = rel.startsWith('platform/');
    const isUi = rel.startsWith('ui/');
    const isAnyUi = isUi || isFeatureUi || rel.startsWith('pages/');
    const isCommon = rel.startsWith('common/');

    if (BYPASS_STORE_FILE_RE.test(rel)) {
      bypassStoreFiles.add(rel);
    }
    if (!isAnyUi && MUTABLE_STATIC_RE.test(text)) {
      mutableStaticFiles.add(rel);
    }
    if (isAnyUi && !UI_COMPONENT_DECORATOR_RE.test(text)) {
      nonComponentUiFiles.add(rel);
    }
    if (text.includes('@ohos.data.preferences')) {
      preferencesFiles.add(rel);
    }

    const codeText = stripComments(text);
    const layerSpecs = matchRelativeFromStatements(codeText).map(item => item.spec);
    SIDE_EFFECT_IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = SIDE_EFFECT_IMPORT_RE.exec(codeText)) !== null) {
      layerSpecs.push(match[1]);
    }
    for (const spec of layerSpecs) {
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (rel !== 'common/BuildProfileFacade.ets' && BUILD_PROFILE_TARGET_RE.test(target)) {
        directBuildProfileFiles.add(rel);
      }
      if (target === '..' || target.startsWith('../')) {
        continue;
      }

      if (isPlatform && target.startsWith('app/')) {
        platformToAppEdges.add(`${rel} -> ${target}`);
      }
      if (isUi && target.startsWith('app/')) {
        uiToAppEdges.add(`${rel} -> ${target}`);
      }
      if (isUi && target.startsWith('platform/')) {
        uiToPlatformEdges.add(`${rel} -> ${target}`);
      }
      if (isCommon && target.startsWith('features/')) {
        commonToFeaturesEdges.add(`${rel} -> ${target}`);
      }

      if (isFeatureUi && target.startsWith('platform/')) {
        uiToPlatformOrGatewayEdges.add(`${rel} -> ${target}`);
      }
    }

    if (ARKTS_STATIC_BLOCK_RE.test(codeText)) {
      arktsStaticInitBlocks.add(rel);
    }
    if (NON_ARKTS_RUNTIME_GLOBALS_RE.test(codeText)) {
      domOrNodeGlobalsInArkTS.add(rel);
    }
    if (RAW_FILE_URI_STAT_RE.test(codeText)) {
      rawFileUriStatCalls.add(rel);
    }
    if (rel.startsWith('features/reading/ui/')) {
      const ctxMatches = codeText.match(READING_CTX_CONTROLLERS_RE);
      if (ctxMatches && ctxMatches.length > 0) {
        readingCtxControllersByFile.set(rel, ctxMatches.length);
        readingCtxControllersTotal += ctxMatches.length;
      }
    }
    const importsByModule = new Map();
    let fileImportCount = 0;
    IMPORT_FROM_STATEMENT_RE.lastIndex = 0;
    while ((match = IMPORT_FROM_STATEMENT_RE.exec(codeText)) !== null) {
      fileImportCount += 1;
      const mod = match[2];
      const kind = isTypeOnlyImportClause(match[1]) ? 'type' : 'value';
      const counts = importsByModule.get(mod) ?? { type: 0, value: 0 };
      counts[kind] += 1;
      importsByModule.set(mod, counts);
    }
    ALL_SIDE_EFFECT_IMPORT_RE.lastIndex = 0;
    while (ALL_SIDE_EFFECT_IMPORT_RE.exec(codeText) !== null) {
      fileImportCount += 1;
    }
    if (fileImportCount > observedMaxImports) {
      observedMaxImports = fileImportCount;
    }
    for (const [mod, counts] of importsByModule.entries()) {
      if (counts.type > 1 || counts.value > 1 || counts.type + counts.value > 2) {
        duplicateImportEntries.add(`${rel} -> ${mod} (type=${counts.type}, value=${counts.value})`);
      }
    }

    const valueEdges = valueAdjacency.get(rel);
    for (const { clause, spec } of matchRelativeFromStatements(codeText)) {
      if (isTypeOnlyImportClause(clause)) continue;
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (target === '..' || target.startsWith('../')) continue;
      const resolvedTarget = resolveEtsModule(target, etsFileSet);
      if (srcFeatureMatch) {
        const concreteTargets = resolvedTarget ? expandReexports(resolvedTarget) : [target];
        for (const concrete of concreteTargets) {
          const dstFeatureMatch = /^features\/([^/]+)\//.exec(concrete);
          if (dstFeatureMatch && dstFeatureMatch[1] !== srcFeatureMatch[1]) {
            const edgeKey = `${srcFeatureMatch[1]}->${dstFeatureMatch[1]}`;
            crossFeatureEdges.set(edgeKey, (crossFeatureEdges.get(edgeKey) ?? 0) + 1);
          }
        }
      }
      if (resolvedTarget && resolvedTarget !== rel) {
        valueEdges.add(resolvedTarget);
      }
    }

    SIDE_EFFECT_IMPORT_RE.lastIndex = 0;
    while ((match = SIDE_EFFECT_IMPORT_RE.exec(codeText)) !== null) {
      const spec = match[1];
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (target === '..' || target.startsWith('../')) continue;
      const resolvedTarget = resolveEtsModule(target, etsFileSet);
      if (srcFeatureMatch) {
        const concreteTargets = resolvedTarget ? expandReexports(resolvedTarget) : [target];
        for (const concrete of concreteTargets) {
          const dstFeatureMatch = /^features\/([^/]+)\//.exec(concrete);
          if (dstFeatureMatch && dstFeatureMatch[1] !== srcFeatureMatch[1]) {
            const edgeKey = `${srcFeatureMatch[1]}->${dstFeatureMatch[1]}`;
            crossFeatureEdges.set(edgeKey, (crossFeatureEdges.get(edgeKey) ?? 0) + 1);
          }
        }
      }
      if (resolvedTarget && resolvedTarget !== rel) {
        valueEdges.add(resolvedTarget);
      }
    }
  }

  const runtimeValueCycles = findStronglyConnectedCycles(
    relEntries.map(entry => entry.rel).sort((a, b) => a.localeCompare(b)),
    valueAdjacency,
  );
  const sortedPlatformToApp = [...platformToAppEdges].sort((a, b) => a.localeCompare(b));
  const sortedUiToApp = [...uiToAppEdges].sort((a, b) => a.localeCompare(b));
  const sortedUiToPlatform = [...uiToPlatformEdges].sort((a, b) => a.localeCompare(b));
  const sortedCommonToFeatures = [...commonToFeaturesEdges].sort((a, b) => a.localeCompare(b));
  const sortedDuplicateImports = [...duplicateImportEntries].sort((a, b) => a.localeCompare(b));
  const sortedBuildProfileFiles = [...directBuildProfileFiles].sort((a, b) => a.localeCompare(b));
  const sortedUiEdges = [...uiToPlatformOrGatewayEdges].sort((a, b) => a.localeCompare(b));
  const sortedStaticInitBlocks = [...arktsStaticInitBlocks].sort((a, b) => a.localeCompare(b));
  const sortedDomOrNodeGlobals = [...domOrNodeGlobalsInArkTS].sort((a, b) => a.localeCompare(b));
  const sortedRawFileUriStatCalls = [...rawFileUriStatCalls].sort((a, b) => a.localeCompare(b));

  return {
    schemaVersion: 2,
    featureUiToPlatform: {
      count: sortedUiEdges.length,
      edges: sortedUiEdges,
    },
    crossFeatureEdges: sortedRecord(crossFeatureEdges),
    bareEmptyCatches: {
      total: bareEmptyCatchTotal,
      fileCount: bareEmptyCatchByFile.size,
      byFile: sortedRecord(bareEmptyCatchByFile),
    },
    subtractiveMetrics: {
      bypassStoreFiles: { count: bypassStoreFiles.size, files: [...bypassStoreFiles].sort() },
      mutableStaticFiles: { count: mutableStaticFiles.size, files: [...mutableStaticFiles].sort() },
      nonComponentUiFiles: { count: nonComponentUiFiles.size },
      preferencesFiles: { count: preferencesFiles.size, files: [...preferencesFiles].sort() },
      readingCtxControllersCalls: {
        total: readingCtxControllersTotal,
        fileCount: readingCtxControllersByFile.size,
        byFile: sortedRecord(readingCtxControllersByFile),
      },
    },
    invariants: {
      platformToApp: {
        count: sortedPlatformToApp.length,
        edges: sortedPlatformToApp,
      },
      uiToApp: {
        count: sortedUiToApp.length,
        edges: sortedUiToApp,
      },
      uiToPlatform: {
        count: sortedUiToPlatform.length,
        edges: sortedUiToPlatform,
      },
      commonToFeatures: {
        count: sortedCommonToFeatures.length,
        edges: sortedCommonToFeatures,
      },
      duplicateImports: {
        count: sortedDuplicateImports.length,
        entries: sortedDuplicateImports,
      },
      directBuildProfileImports: {
        count: sortedBuildProfileFiles.length,
        files: sortedBuildProfileFiles,
      },
      runtimeValueCycles: {
        count: runtimeValueCycles.length,
        cycles: runtimeValueCycles,
      },
      arktsStaticInitBlocks: {
        count: sortedStaticInitBlocks.length,
        files: sortedStaticInitBlocks,
      },
      domOrNodeGlobalsInArkTS: {
        count: sortedDomOrNodeGlobals.length,
        files: sortedDomOrNodeGlobals,
      },
      rawFileUriStatCalls: {
        count: sortedRawFileUriStatCalls.length,
        files: sortedRawFileUriStatCalls,
      },
      observedMaxProdFileLines: observedMaxLines,
      observedMaxImportsPerFile: observedMaxImports,
    },
  };
}

export function checkArchitectureRatchet(repoRoot, baseline) {
  const metrics = scanArchitectureMetrics(repoRoot);
  const violations = [];

  const baselineUiEdges = new Set(baseline?.featureUiToPlatform?.edges ?? []);
  const baselineUiCount = baseline?.featureUiToPlatform?.count ?? 0;
  for (const edge of metrics.featureUiToPlatform.edges) {
    if (!baselineUiEdges.has(edge)) {
      violations.push(`New UI -> platform/* dependency forbidden by ratchet: ${edge}`);
    }
  }
  if (metrics.featureUiToPlatform.count > baselineUiCount) {
    violations.push(
      `UI -> platform/* edge count increased: ${metrics.featureUiToPlatform.count} > ${baselineUiCount}`,
    );
  }

  const baselineCross = baseline?.crossFeatureEdges ?? {};
  for (const [pair, count] of Object.entries(metrics.crossFeatureEdges)) {
    const allowed = baselineCross[pair] ?? 0;
    if (!(pair in baselineCross)) {
      violations.push(`New cross-feature value dependency pair forbidden by ratchet: ${pair} (${count})`);
    } else if (count > allowed) {
      violations.push(`Cross-feature value dependency count increased for ${pair}: ${count} > ${allowed}`);
    }
  }

  const baselineCatchFiles = baseline?.bareEmptyCatches?.byFile ?? {};
  const baselineCatchTotal = baseline?.bareEmptyCatches?.total ?? 0;
  for (const [file, count] of Object.entries(metrics.bareEmptyCatches.byFile)) {
    const allowed = baselineCatchFiles[file] ?? 0;
    if (!(file in baselineCatchFiles)) {
      violations.push(`Bare empty catch block(s) introduced in ${file}: ${count} (add diagnostic log or rationale comment)`);
    } else if (count > allowed) {
      violations.push(`Bare empty catch count increased in ${file}: ${count} > ${allowed}`);
    }
  }
  if (metrics.bareEmptyCatches.total > baselineCatchTotal) {
    violations.push(`Total bare empty catch count increased: ${metrics.bareEmptyCatches.total} > ${baselineCatchTotal}`);
  }

  const subBaseline = baseline?.subtractiveMetrics ?? {};
  for (const key of ['bypassStoreFiles', 'mutableStaticFiles', 'nonComponentUiFiles', 'preferencesFiles']) {
    const currentCount = metrics.subtractiveMetrics[key].count;
    const allowedCount = subBaseline[key]?.count;
    if (allowedCount !== undefined && currentCount > allowedCount) {
      violations.push(`Subtractive metric ${key} increased: ${currentCount} > ${allowedCount}`);
    }
  }
  const ctxBaseline = subBaseline.readingCtxControllersCalls;
  const ctxCurrent = metrics.subtractiveMetrics.readingCtxControllersCalls;
  const ctxBaselineTotal = ctxBaseline?.total ?? ctxCurrent.total;
  if (ctxBaseline !== undefined) {
    const baselineByFile = ctxBaseline.byFile ?? {};
    for (const [file, count] of Object.entries(ctxCurrent.byFile)) {
      const allowed = baselineByFile[file] ?? 0;
      if (!(file in baselineByFile)) {
        violations.push(`New features/reading/ui this.ctx.controllers.* dependency forbidden by ratchet in ${file}: ${count}`);
      } else if (count > allowed) {
        violations.push(`this.ctx.controllers.* call count increased in ${file}: ${count} > ${allowed}`);
      }
    }
    if (ctxCurrent.total > ctxBaselineTotal) {
      violations.push(`Total this.ctx.controllers.* calls increased: ${ctxCurrent.total} > ${ctxBaselineTotal}`);
    }
    if (ctxCurrent.fileCount > (ctxBaseline.fileCount ?? ctxCurrent.fileCount)) {
      violations.push(`Files using this.ctx.controllers.* increased: ${ctxCurrent.fileCount} > ${ctxBaseline.fileCount}`);
    }
  }

  const inv = metrics.invariants;
  const invBaseline = baseline?.invariants ?? {};
  const checkZeroInvariant = (name, observedCount, details) => {
    const allowed = invBaseline[name]?.count ?? 0;
    if (observedCount > allowed) {
      violations.push(`Architectural invariant ${name} violated (${observedCount} > ${allowed}): ${details}`);
    }
  };
  checkZeroInvariant('platformToApp', inv.platformToApp.count, inv.platformToApp.edges.join(', '));
  checkZeroInvariant('uiToApp', inv.uiToApp.count, inv.uiToApp.edges.join(', '));
  checkZeroInvariant('uiToPlatform', inv.uiToPlatform.count, inv.uiToPlatform.edges.join(', '));
  checkZeroInvariant('commonToFeatures', inv.commonToFeatures.count, inv.commonToFeatures.edges.join(', '));
  checkZeroInvariant('duplicateImports', inv.duplicateImports.count, inv.duplicateImports.entries.join(', '));
  checkZeroInvariant(
    'directBuildProfileImports',
    inv.directBuildProfileImports.count,
    inv.directBuildProfileImports.files.join(', '),
  );
  checkZeroInvariant(
    'runtimeValueCycles',
    inv.runtimeValueCycles.count,
    inv.runtimeValueCycles.cycles.map(c => c.join(' <-> ')).join('; '),
  );
  checkZeroInvariant(
    'arktsStaticInitBlocks',
    inv.arktsStaticInitBlocks.count,
    inv.arktsStaticInitBlocks.files.join(', '),
  );
  checkZeroInvariant(
    'domOrNodeGlobalsInArkTS',
    inv.domOrNodeGlobalsInArkTS.count,
    inv.domOrNodeGlobalsInArkTS.files.join(', '),
  );
  checkZeroInvariant(
    'rawFileUriStatCalls',
    inv.rawFileUriStatCalls.count,
    inv.rawFileUriStatCalls.files.join(', '),
  );

  const crossTotalCurrent = Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0);
  const crossTotalBaseline = Object.values(baselineCross).reduce((a, b) => a + b, 0);

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      featureUiToPlatform: { current: metrics.featureUiToPlatform.count, baseline: baselineUiCount },
      crossFeatureEdges: { current: crossTotalCurrent, baseline: crossTotalBaseline },
      bareEmptyCatches: { current: metrics.bareEmptyCatches.total, baseline: baselineCatchTotal },
      subtractiveMetrics: {
        bypassStoreFiles: { current: metrics.subtractiveMetrics.bypassStoreFiles.count, baseline: subBaseline.bypassStoreFiles?.count ?? metrics.subtractiveMetrics.bypassStoreFiles.count },
        mutableStaticFiles: { current: metrics.subtractiveMetrics.mutableStaticFiles.count, baseline: subBaseline.mutableStaticFiles?.count ?? metrics.subtractiveMetrics.mutableStaticFiles.count },
        nonComponentUiFiles: { current: metrics.subtractiveMetrics.nonComponentUiFiles.count, baseline: subBaseline.nonComponentUiFiles?.count ?? metrics.subtractiveMetrics.nonComponentUiFiles.count },
        preferencesFiles: { current: metrics.subtractiveMetrics.preferencesFiles.count, baseline: subBaseline.preferencesFiles?.count ?? metrics.subtractiveMetrics.preferencesFiles.count },
        readingCtxControllersCalls: {
          current: ctxCurrent.total,
          baseline: ctxBaselineTotal,
          fileCount: ctxCurrent.fileCount,
        },
      },
      invariants: {
        platformToApp: inv.platformToApp.count,
        uiToApp: inv.uiToApp.count,
        uiToPlatform: inv.uiToPlatform.count,
        commonToFeatures: inv.commonToFeatures.count,
        duplicateImports: inv.duplicateImports.count,
        directBuildProfileImports: inv.directBuildProfileImports.count,
        runtimeValueCycles: inv.runtimeValueCycles.count,
        arktsStaticInitBlocks: inv.arktsStaticInitBlocks.count,
        domOrNodeGlobalsInArkTS: inv.domOrNodeGlobalsInArkTS.count,
        rawFileUriStatCalls: inv.rawFileUriStatCalls.count,
        observedMaxProdFileLines: inv.observedMaxProdFileLines,
        observedMaxImportsPerFile: inv.observedMaxImportsPerFile,
      },
    },
    headroom: {
      featureUiToPlatform: baselineUiCount - metrics.featureUiToPlatform.count,
      crossFeatureEdges: crossTotalBaseline - crossTotalCurrent,
      bareEmptyCatches: baselineCatchTotal - metrics.bareEmptyCatches.total,
      readingCtxControllersCalls: ctxBaselineTotal - ctxCurrent.total,
    },
  };
}

function main() {
  const args = process.argv.slice(2);
  const writeBaseline = args.includes('--write-baseline');
  for (const arg of args) {
    if (arg !== '--write-baseline') {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const baselinePath = join(repoRoot, DEFAULT_BASELINE_RELATIVE);

  if (writeBaseline) {
    const metrics = scanArchitectureMetrics(repoRoot);
    writeFileSync(baselinePath, `${JSON.stringify(metrics, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      status: 'WROTE_BASELINE',
      baselinePath: DEFAULT_BASELINE_RELATIVE,
      featureUiToPlatform: metrics.featureUiToPlatform.count,
      crossFeatureEdges: Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0),
      bareEmptyCatches: metrics.bareEmptyCatches.total,
      subtractiveMetrics: {
        bypassStoreFiles: metrics.subtractiveMetrics.bypassStoreFiles.count,
        mutableStaticFiles: metrics.subtractiveMetrics.mutableStaticFiles.count,
        nonComponentUiFiles: metrics.subtractiveMetrics.nonComponentUiFiles.count,
        preferencesFiles: metrics.subtractiveMetrics.preferencesFiles.count,
        readingCtxControllersCalls: metrics.subtractiveMetrics.readingCtxControllersCalls.total,
      },
      invariants: {
        platformToApp: metrics.invariants.platformToApp.count,
        uiToApp: metrics.invariants.uiToApp.count,
        uiToPlatform: metrics.invariants.uiToPlatform.count,
        commonToFeatures: metrics.invariants.commonToFeatures.count,
        duplicateImports: metrics.invariants.duplicateImports.count,
        directBuildProfileImports: metrics.invariants.directBuildProfileImports.count,
        runtimeValueCycles: metrics.invariants.runtimeValueCycles.count,
        arktsStaticInitBlocks: metrics.invariants.arktsStaticInitBlocks.count,
        domOrNodeGlobalsInArkTS: metrics.invariants.domOrNodeGlobalsInArkTS.count,
        rawFileUriStatCalls: metrics.invariants.rawFileUriStatCalls.count,
        observedMaxLines: metrics.invariants.observedMaxProdFileLines,
      },
    }));
    return;
  }

  if (!existsSync(baselinePath)) {
    throw new Error(`Missing baseline file: ${DEFAULT_BASELINE_RELATIVE}. Run with --write-baseline first.`);
  }
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const result = checkArchitectureRatchet(repoRoot, baseline);
  console.log(JSON.stringify({ status: result.ok ? 'PASS' : 'FAIL', ...result }, null, 2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`FAIL — architecture ratchet (${error instanceof Error ? error.message : String(error)})`);
    process.exitCode = 1;
  }
}
