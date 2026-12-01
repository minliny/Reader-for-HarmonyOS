#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ETS_ROOT_RELATIVE = 'entry/src/main/ets';
export const DEFAULT_BASELINE_RELATIVE = 'scripts/architecture-ratchet-baseline.json';

const IMPORT_RE = /(?:import|export)\s+(?:[\s\S]*?\bfrom\s+)?['"](\.[^'"]+)['"]/g;
const BARE_EMPTY_CATCH_RE = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g;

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

  const files = collectSourceFiles(etsRoot);
  for (const fullPath of files) {
    const rel = toPosixRelative(etsRoot, fullPath);
    const relDir = posix.dirname(rel);
    const text = readFileSync(fullPath, 'utf8');

    const emptyMatches = text.match(BARE_EMPTY_CATCH_RE);
    if (emptyMatches && emptyMatches.length > 0) {
      bareEmptyCatchByFile.set(rel, emptyMatches.length);
      bareEmptyCatchTotal += emptyMatches.length;
    }

    const srcFeatureMatch = /^features\/([^/]+)\//.exec(rel);
    const isFeatureUi = /^features\/[^/]+\/ui\//.test(rel);

    IMPORT_RE.lastIndex = 0;
    let match;
    while ((match = IMPORT_RE.exec(text)) !== null) {
      const spec = match[1];
      const target = posix.normalize(relDir === '.' ? spec : posix.join(relDir, spec));
      if (target === '..' || target.startsWith('../')) {
        continue;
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
  }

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

  const crossTotalCurrent = Object.values(metrics.crossFeatureEdges).reduce((a, b) => a + b, 0);
  const crossTotalBaseline = Object.values(baselineCross).reduce((a, b) => a + b, 0);

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      uiToPlatformOrGateway: { current: metrics.uiToPlatformOrGateway.count, baseline: baselineUiCount },
      crossFeatureEdges: { current: crossTotalCurrent, baseline: crossTotalBaseline },
      bareEmptyCatches: { current: metrics.bareEmptyCatches.total, baseline: baselineCatchTotal },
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
