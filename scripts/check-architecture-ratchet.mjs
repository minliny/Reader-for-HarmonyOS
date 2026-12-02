#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ETS_ROOT_RELATIVE = 'entry/src/main/ets';
export const DEFAULT_BASELINE_RELATIVE = 'scripts/architecture-ratchet-baseline.json';
export const DEFAULT_MAX_PROD_FILE_LINES = 1500;
export const DEFAULT_MAX_IMPORTS_PER_FILE = 73;

const IMPORT_RE = /(?:import|export)\s+(?:[\s\S]*?\bfrom\s+)?['"](\.[^'"]+)['"]/g;
const IMPORT_FROM_STATEMENT_RE = /(?:^|\n)[ \t]*import[ \t]+([^;\n]*(?:\{[^}]*\}[^;\n]*)?)\bfrom[ \t]+['"]([^'"]+)['"]/g;
const ALL_SIDE_EFFECT_IMPORT_RE = /(?:^|\n)[ \t]*import[ \t]+['"]([^'"]+)['"]/g;
const FROM_STATEMENT_RE = /(?:^|\n)[ \t]*(?:import|export)[ \t]+([^;\n]*(?:\{[^}]*\}[^;\n]*)?)\bfrom[ \t]+['"](\.[^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|\n)[ \t]*import[ \t]+['"](\.[^'"]+)['"]/g;
const BUILD_PROFILE_TARGET_RE = /(?:^|\/)build\/default\/generated\/profile\/default\/BuildProfile(?:\.(?:e)?ts)?$/;
const BARE_EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;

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
  const overLimitFiles = [];
  let observedMaxLines = 0;
  const overImportLimitFiles = [];
  let observedMaxImports = 0;

  const files = collectSourceFiles(etsRoot);
  const relEntries = files.map(fullPath => ({ fullPath, rel: toPosixRelative(etsRoot, fullPath) }));
  const etsFileSet = new Set(relEntries.map(entry => entry.rel));
  const valueAdjacency = new Map(relEntries.map(entry => [entry.rel, new Set()]));

  for (const { fullPath, rel } of relEntries) {
    const relDir = posix.dirname(rel);
    const text = readFileSync(fullPath, 'utf8');

    const lineCount = countLines(text);
    if (lineCount > observedMaxLines) {
      observedMaxLines = lineCount;
    }
    if (lineCount > DEFAULT_MAX_PROD_FILE_LINES) {
      overLimitFiles.push({ file: rel, lines: lineCount });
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
    const isCommon = rel.startsWith('common/');

    IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = IMPORT_RE.exec(text)) !== null) {
      const spec = match[1];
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

      if (isFeatureUi && (target.startsWith('platform/') || posix.basename(target).includes('Gateway'))) {
        uiToPlatformOrGatewayEdges.add(`${rel} -> ${target}`);
      }

      if (srcFeatureMatch) {
        const dstFeatureMatch = /^features\/([^/]+)\//.exec(target);
        if (dstFeatureMatch && dstFeatureMatch[1] !== srcFeatureMatch[1]) {
          const edgeKey = `${srcFeatureMatch[1]}->${dstFeatureMatch[1]}`;
          crossFeatureEdges.set(edgeKey, (crossFeatureEdges.get(edgeKey) ?? 0) + 1);
        }
      }
    }

    const codeText = stripComments(text);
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
    if (fileImportCount > DEFAULT_MAX_IMPORTS_PER_FILE) {
      overImportLimitFiles.push({ file: rel, imports: fileImportCount });
    }
    for (const [mod, counts] of importsByModule.entries()) {
      if (counts.type > 1 || counts.value > 1 || counts.type + counts.value > 2) {
        duplicateImportEntries.add(`${rel} -> ${mod} (type=${counts.type}, value=${counts.value})`);
      }
    }

    const valueEdges = valueAdjacency.get(rel);
    FROM_STATEMENT_RE.lastIndex = 0;
    while ((match = FROM_STATEMENT_RE.exec(codeText)) !== null) {
      const clause = match[1];
      const spec = match[2];
      if (isTypeOnlyImportClause(clause)) continue;
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (target === '..' || target.startsWith('../')) continue;
      const resolvedTarget = resolveEtsModule(target, etsFileSet);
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
  const sortedOverLimit = overLimitFiles.sort((a, b) => a.file.localeCompare(b.file));
  const sortedOverImportLimit = overImportLimitFiles.sort((a, b) => a.file.localeCompare(b.file));
  const sortedUiEdges = [...uiToPlatformOrGatewayEdges].sort((a, b) => a.localeCompare(b));

  return {
    schemaVersion: 1,
    uiToPlatformOrGateway: {
      count: sortedUiEdges.length,
      edges: sortedUiEdges,
    },
    crossFeatureEdges: sortedRecord(crossFeatureEdges),
    bareEmptyCatches: {
      total: bareEmptyCatchTotal,
      fileCount: bareEmptyCatchByFile.size,
      byFile: sortedRecord(bareEmptyCatchByFile),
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
      maxProdFileLines: {
        limit: DEFAULT_MAX_PROD_FILE_LINES,
        observedMax: observedMaxLines,
        overLimit: sortedOverLimit,
      },
      maxImportsPerFile: {
        limit: DEFAULT_MAX_IMPORTS_PER_FILE,
        observedMax: observedMaxImports,
        overLimit: sortedOverImportLimit,
      },
    },
  };
}

export function checkArchitectureRatchet(repoRoot, baseline) {
  const metrics = scanArchitectureMetrics(repoRoot);
  const violations = [];

  const baselineUiEdges = new Set(baseline?.uiToPlatformOrGateway?.edges ?? []);
  const baselineUiCount = baseline?.uiToPlatformOrGateway?.count ?? 0;
  for (const edge of metrics.uiToPlatformOrGateway.edges) {
    if (!baselineUiEdges.has(edge)) {
      violations.push(`New UI -> platform/* | *Gateway dependency forbidden by ratchet: ${edge}`);
    }
  }
  if (metrics.uiToPlatformOrGateway.count > baselineUiCount) {
    violations.push(
      `UI -> platform/* | *Gateway edge count increased: ${metrics.uiToPlatformOrGateway.count} > ${baselineUiCount}`,
    );
  }

  const baselineCross = baseline?.crossFeatureEdges ?? {};
  for (const [pair, count] of Object.entries(metrics.crossFeatureEdges)) {
    const allowed = baselineCross[pair] ?? 0;
    if (!(pair in baselineCross)) {
      violations.push(`New cross-feature dependency pair forbidden by ratchet: ${pair} (${count})`);
    } else if (count > allowed) {
      violations.push(`Cross-feature dependency count increased for ${pair}: ${count} > ${allowed}`);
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

  const maxLinesLimit = invBaseline.maxProdFileLines?.limit ?? DEFAULT_MAX_PROD_FILE_LINES;
  if (inv.maxProdFileLines.overLimit.length > 0 || inv.maxProdFileLines.observedMax > maxLinesLimit) {
    const overDetails = inv.maxProdFileLines.overLimit.map(item => `${item.file} (${item.lines}L)`).join(', ');
    violations.push(
      `Production file line limit (${maxLinesLimit}L) exceeded (max=${inv.maxProdFileLines.observedMax}L): ${overDetails}`,
    );
  }

  const maxImportsLimit = invBaseline.maxImportsPerFile?.limit ?? DEFAULT_MAX_IMPORTS_PER_FILE;
  if (inv.maxImportsPerFile.overLimit.length > 0 || inv.maxImportsPerFile.observedMax > maxImportsLimit) {
    const overDetails = inv.maxImportsPerFile.overLimit.map(item => `${item.file} (${item.imports})`).join(', ');
    violations.push(
      `File import limit (${maxImportsLimit}) exceeded (max=${inv.maxImportsPerFile.observedMax}): ${overDetails}`,
    );
  }

  const crossTotalCurrent = Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0);
  const crossTotalBaseline = Object.values(baselineCross).reduce((a, b) => a + b, 0);

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      uiToPlatformOrGateway: { current: metrics.uiToPlatformOrGateway.count, baseline: baselineUiCount },
      crossFeatureEdges: { current: crossTotalCurrent, baseline: crossTotalBaseline },
      bareEmptyCatches: { current: metrics.bareEmptyCatches.total, baseline: baselineCatchTotal },
      invariants: {
        platformToApp: inv.platformToApp.count,
        uiToApp: inv.uiToApp.count,
        uiToPlatform: inv.uiToPlatform.count,
        commonToFeatures: inv.commonToFeatures.count,
        duplicateImports: inv.duplicateImports.count,
        directBuildProfileImports: inv.directBuildProfileImports.count,
        runtimeValueCycles: inv.runtimeValueCycles.count,
        maxProdFileLines: {
          limit: maxLinesLimit,
          observedMax: inv.maxProdFileLines.observedMax,
          overLimitCount: inv.maxProdFileLines.overLimit.length,
        },
        maxImportsPerFile: {
          limit: maxImportsLimit,
          observedMax: inv.maxImportsPerFile.observedMax,
          overLimitCount: inv.maxImportsPerFile.overLimit.length,
        },
      },
    },
    headroom: {
      uiToPlatformOrGateway: baselineUiCount - metrics.uiToPlatformOrGateway.count,
      crossFeatureEdges: crossTotalBaseline - crossTotalCurrent,
      bareEmptyCatches: baselineCatchTotal - metrics.bareEmptyCatches.total,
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
      uiToPlatformOrGateway: metrics.uiToPlatformOrGateway.count,
      crossFeatureEdges: Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0),
      bareEmptyCatches: metrics.bareEmptyCatches.total,
      invariants: {
        platformToApp: metrics.invariants.platformToApp.count,
        uiToApp: metrics.invariants.uiToApp.count,
        uiToPlatform: metrics.invariants.uiToPlatform.count,
        commonToFeatures: metrics.invariants.commonToFeatures.count,
        duplicateImports: metrics.invariants.duplicateImports.count,
        directBuildProfileImports: metrics.invariants.directBuildProfileImports.count,
        runtimeValueCycles: metrics.invariants.runtimeValueCycles.count,
        observedMaxLines: metrics.invariants.maxProdFileLines.observedMax,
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
