#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_FIX_INVARIANT_BASELINE_PATH = join(
  REPO_ROOT,
  'scripts/lib/fix-invariant-baseline.json',
);

const LIFECYCLE_METHODS = new Set([
  'constructor',
  'build',
  'aboutToAppear',
  'aboutToDisappear',
  'onPageShow',
  'onPageHide',
  'onBackPress',
  'onWillApplyTheme',
]);

const TRANSIENT_SIGNATURE_TOKENS = new Set([
  'navigation',
  'tabGeneration',
  'navigationGeneration',
  'routeGeneration',
  'tabIndexGeneration',
]);

export const TRANSIENT_INPUT_TOKENS = new Set([
  'inputCurrent',
  'interactionEnabled',
  'inputEnabled',
  'foreground',
  'showing',
  'panelPhase',
  'exitRequested',
  'closing',
  'isInputAllowed',
  'canAcceptInput',
  'inputAllowed',
  'controlsInteractive',
  'chromeInteractive',
]);

const OUTER_BAR_STATIC_REL_FILES = new Set([
  'app/navigation/MainTabBar.ets',
  'app/navigation/ReaderBottomNavigation.ets',
  'app/navigation/ReaderSystemNavigationBar.ets',
  'ui/layout/ReaderFixedHeaderHost.ets',
  'ui/surfaces/ReaderBottomActionDock.ets',
]);

function collectFiles(dir, extensions) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, extensions));
    else if (extensions.some(ext => entry.name.endsWith(ext))) out.push(full);
  }
  return out.sort();
}

function lineNumber(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function enclosingScopeName(ts, node) {
  let cur = node.parent;
  let methodOrFn = null;
  let owner = null;
  while (cur) {
    if (!methodOrFn && (ts.isMethodDeclaration(cur) || ts.isFunctionDeclaration(cur)) && cur.name && ts.isIdentifier(cur.name)) {
      methodOrFn = cur.name.text;
    }
    if (!owner && (ts.isClassDeclaration(cur) || cur.kind === ts.SyntaxKind.StructDeclaration) && cur.name) {
      owner = cur.name.text;
    }
    cur = cur.parent;
  }
  if (owner && methodOrFn) return `${owner}.${methodOrFn}`;
  return methodOrFn || owner || '<top>';
}

function collectAstContext(rootDir, parser) {
  const { ts, parse } = parser ?? createHarmonyEtsParser({ cwd: rootDir });
  const etsRoot = join(rootDir, 'entry/src/main/ets');
  const testsRoot = join(rootDir, 'tests');
  const prodFiles = collectFiles(etsRoot, ['.ts', '.ets']).map(full => {
    const rel = relative(rootDir, full).replace(/\\/g, '/');
    const relFromEts = relative(etsRoot, full).replace(/\\/g, '/');
    return { full, rel, relFromEts, sf: parse(rel, readFileSync(full, 'utf8')) };
  });
  const testFiles = collectFiles(testsRoot, ['.ts', '.mts', '.ets']).map(full => {
    const rel = relative(rootDir, full).replace(/\\/g, '/');
    return { full, rel, sf: parse(rel, readFileSync(full, 'utf8')) };
  });
  return { ts, rootDir, etsRoot, prodFiles, testFiles };
}

function countIdentifiers(ts, files) {
  const counts = new Map();
  for (const { sf } of files) {
    const visit = (node) => {
      if (ts.isIdentifier(node)) {
        counts.set(node.text, (counts.get(node.text) ?? 0) + 1);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return counts;
}

function hasExportModifier(ts, node) {
  return ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
}

function hasPrivateModifier(ts, node) {
  return ts.canHaveModifiers(node) && Boolean(
    ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword),
  );
}

/** P1: Detect exported production functions/methods referenced only by tests/. */
export function scanOrphanProductionExports(ctx) {
  const { ts, prodFiles, testFiles } = ctx;
  const prodCounts = countIdentifiers(ts, prodFiles);
  const testCounts = countIdentifiers(ts, testFiles);
  const orphans = [];

  for (const { rel, sf } of prodFiles) {
    if (rel.endsWith('.d.ts') || basename(rel) === 'index.ts') continue;
    for (const stmt of sf.statements) {
      if (!hasExportModifier(ts, stmt)) continue;
      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        const name = stmt.name.text;
        if ((prodCounts.get(name) ?? 0) === 1 && (testCounts.get(name) ?? 0) >= 1) {
          orphans.push({ id: `${rel}#${name}`, file: rel, line: lineNumber(sf, stmt), symbol: name, kind: 'function' });
        }
      } else if ((ts.isClassDeclaration(stmt) || stmt.kind === ts.SyntaxKind.StructDeclaration) && stmt.members) {
        const owner = stmt.name?.text ?? '<anonymous>';
        for (const member of stmt.members) {
          if (!ts.isMethodDeclaration(member) || !member.name || !ts.isIdentifier(member.name)) continue;
          const name = member.name.text;
          if (hasPrivateModifier(ts, member) || LIFECYCLE_METHODS.has(name)) continue;
          if ((prodCounts.get(name) ?? 0) === 1 && (testCounts.get(name) ?? 0) >= 1) {
            orphans.push({
              id: `${rel}#${owner}.${name}`,
              file: rel,
              line: lineNumber(sf, member),
              symbol: `${owner}.${name}`,
              kind: 'method',
            });
          }
        }
      }
    }
  }
  return orphans;
}

export function probeOrphanProductionExports(ctx, baseline = {}) {
  const allowed = new Set(baseline.orphanProductionExports ?? []);
  const observed = scanOrphanProductionExports(ctx);
  const violations = observed.filter(item => !allowed.has(item.id));
  return {
    probe: 'P1',
    ok: violations.length === 0,
    observedCount: observed.length,
    baselineCount: allowed.size,
    observed,
    violations: violations.map(v => `${v.file}:${v.line} orphan exported ${v.kind} "${v.symbol}" (${v.id}) is referenced in tests/ but unused in production`),
  };
}

function isUnfilteredLoadAllCall(ts, node) {
  if (!ts.isCallExpression(node)) return false;
  if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'loadAll') return false;
  if (node.arguments.length >= 2 && node.arguments[1].kind === ts.SyntaxKind.TrueKeyword) return false;
  const receiver = node.expression.expression;
  if (!ts.isCallExpression(receiver) && !ts.isNewExpression(receiver)) return false;
  const args = receiver.arguments ?? [];
  for (const arg of args) {
    if (ts.isIdentifier(arg) && arg.text === 'ALL_BOOKS') return true;
    if (ts.isObjectLiteralExpression(arg)) {
      let allReading = false;
      let allSource = false;
      for (const prop of arg.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name) || !ts.isStringLiteral(prop.initializer)) continue;
        if (prop.name.text === 'readingState' && prop.initializer.text === 'all') allReading = true;
        if (prop.name.text === 'sourceKind' && prop.initializer.text === 'all') allSource = true;
      }
      if (allReading && allSource) return true;
    }
  }
  return false;
}

function isFunctionBoundary(ts, node) {
  return ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) ||
    ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

function containsBindingRevisionAndProjectionCompare(ts, fnNode) {
  let hasBindingRevision = false;
  let hasProjectionCompare = false;
  const visit = (node) => {
    if (node !== fnNode && isFunctionBoundary(ts, node)) return;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'revision') {
      hasBindingRevision = true;
    }
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ].includes(node.operatorToken.kind)
    ) {
      const hasProjRev = (expr) => ts.isPropertyAccessExpression(expr) && expr.name.text === 'projectionRevision';
      if (hasProjRev(node.left) || hasProjRev(node.right)) hasProjectionCompare = true;
    }
    ts.forEachChild(node, visit);
  };
  if (fnNode.body) visit(fnNode.body);
  return hasBindingRevision && hasProjectionCompare;
}

function findDirectUnfilteredLoadAll(ts, fnNode) {
  let match = null;
  const visit = (inner) => {
    if (inner !== fnNode && isFunctionBoundary(ts, inner)) return;
    if (!match && isUnfilteredLoadAllCall(ts, inner)) match = inner;
    ts.forEachChild(inner, visit);
  };
  if (fnNode.body) visit(fnNode.body);
  return match;
}

/** P2: Ratchet detailUrl: *.bookId and block unfiltered loadAll vs binding.revision() comparisons. */
export function scanIdentityAndRevisionScope(ctx) {
  const { ts, prodFiles } = ctx;
  const detailUrlBookIds = [];
  const loadAllMismatches = [];

  for (const { rel, sf } of prodFiles) {
    const visit = (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'detailUrl' &&
        ts.isPropertyAccessExpression(node.initializer) &&
        node.initializer.name.text === 'bookId'
      ) {
        detailUrlBookIds.push({ file: rel, line: lineNumber(sf, node), text: node.getText(sf) });
      } else if (isFunctionBoundary(ts, node) && node.body) {
        const unfilteredCall = findDirectUnfilteredLoadAll(ts, node);
        if (unfilteredCall && containsBindingRevisionAndProjectionCompare(ts, node)) {
          const scope = enclosingScopeName(ts, unfilteredCall);
          loadAllMismatches.push({ id: `${rel}#${scope}`, file: rel, line: lineNumber(sf, unfilteredCall), scope });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { detailUrlBookIds, loadAllMismatches };
}

export function probeIdentityAndRevisionScope(ctx, baseline = {}) {
  const maxDetailUrlBookId = baseline.maxDetailUrlBookId ?? 0;
  const allowedMismatches = new Set(baseline.loadAllRevisionScopeExceptions ?? []);
  const { detailUrlBookIds, loadAllMismatches } = scanIdentityAndRevisionScope(ctx);
  const violations = [];

  if (detailUrlBookIds.length > maxDetailUrlBookId) {
    const sample = detailUrlBookIds.map(hit => `${hit.file}:${hit.line} (${hit.text})`).join(', ');
    violations.push(`detailUrl: *.bookId count ${detailUrlBookIds.length} exceeds ratchet budget ${maxDetailUrlBookId}: ${sample}`);
  }
  for (const mismatch of loadAllMismatches) {
    if (!allowedMismatches.has(mismatch.id)) {
      violations.push(
        `${mismatch.file}:${mismatch.line} (${mismatch.id}) compares unfiltered loadAll projectionRevision against binding.revision()`,
      );
    }
  }

  return {
    probe: 'P2',
    ok: violations.length === 0,
    detailUrlBookIdCount: detailUrlBookIds.length,
    maxDetailUrlBookId,
    loadAllMismatches,
    violations,
  };
}

function collectTransientSignatureTokens(ts, expr) {
  const hits = new Set();
  const visit = (node) => {
    if (ts.isIdentifier(node) && TRANSIENT_SIGNATURE_TOKENS.has(node.text)) hits.add(node.text);
    else if (ts.isPropertyAccessExpression(node) && TRANSIENT_SIGNATURE_TOKENS.has(node.name.text)) hits.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(expr);
  return [...hits].sort();
}

/** P3: Detect transient navigation/tabGeneration tokens inside entity row signature expressions. */
export function scanTransientSignatureKeys(ctx) {
  const { ts, prodFiles } = ctx;
  const hits = [];
  for (const { rel, sf } of prodFiles) {
    const visit = (node) => {
      let expr = null;
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'signature') {
        expr = node.initializer;
      } else if (ts.isPropertyDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'signature' && node.initializer) {
        expr = node.initializer;
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        node.left.name.text === 'signature' &&
        !ts.isIdentifier(node.right)
      ) {
        expr = node.right;
      }
      if (expr) {
        const tokens = collectTransientSignatureTokens(ts, expr);
        if (tokens.length > 0) {
          const scope = enclosingScopeName(ts, node);
          hits.push({
            id: `${rel}#${scope}`,
            file: rel,
            line: lineNumber(sf, node),
            tokens,
            scope,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return hits;
}

export function probeTransientSignatureKeys(ctx, baseline = {}) {
  const allowed = new Set(baseline.transientSignatureKeyExceptions ?? []);
  const observed = scanTransientSignatureKeys(ctx);
  const violations = observed.filter(hit => !allowed.has(hit.id));
  return {
    probe: 'P3',
    ok: violations.length === 0,
    observed,
    violations: violations.map(v => `${v.file}:${v.line} (${v.id}) encodes transient navigation tokens [${v.tokens.join(', ')}] into row signature`),
  };
}

function collectSameFileHelpers(ts, sf) {
  const helpers = new Map();
  const visit = (node) => {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node)) && node.name && ts.isIdentifier(node.name) && node.body) {
      helpers.set(node.name.text, node.body);
    } else if ((ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) {
        helpers.set(node.name.text, node.initializer.body);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return helpers;
}

function collectTransientInputTokensInSubtree(ts, subtree) {
  const found = new Set();
  const visit = (node) => {
    if (ts.isIdentifier(node) && TRANSIENT_INPUT_TOKENS.has(node.text)) found.add(node.text);
    else if (ts.isPropertyAccessExpression(node) && TRANSIENT_INPUT_TOKENS.has(node.name.text)) found.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(subtree);
  return found;
}

function collectDirectAndOneHopTransientTokens(ts, argNode, helpers) {
  const direct = collectTransientInputTokensInSubtree(ts, argNode);
  const viaHelpers = [];
  const referencedHelpers = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      let fnName = null;
      if (ts.isIdentifier(node.expression)) fnName = node.expression.text;
      else if (ts.isPropertyAccessExpression(node.expression) && node.expression.expression.kind === ts.SyntaxKind.ThisKeyword) {
        fnName = node.expression.name.text;
      }
      if (fnName && helpers.has(fnName)) referencedHelpers.add(fnName);
    } else if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      if (helpers.has(node.name.text)) referencedHelpers.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(argNode);

  for (const helperName of referencedHelpers) {
    const tokens = collectTransientInputTokensInSubtree(ts, helpers.get(helperName));
    if (tokens.size > 0) viaHelpers.push({ helperName, tokens: [...tokens].sort() });
  }
  return { direct: [...direct].sort(), viaHelpers };
}

export function isOuterChromeBarFile(relFromEts) {
  if (OUTER_BAR_STATIC_REL_FILES.has(relFromEts)) return true;
  if (relFromEts.startsWith('ui/chrome/')) return true;
  if (/^ui\/patterns\/.*Bar\.ets$/.test(relFromEts)) return true;
  return /(?:TopBar|BottomBar|TabBar)\.ets$/.test(relFromEts);
}

/** P4: Enforce direct & 1-hop helper transient gating checks and forbid hasDestination in outer chrome bars. */
export function scanTransientInputAndRouteLifecycle(ctx) {
  const { ts, prodFiles } = ctx;
  const inputGatingHits = [];
  const outerBarHasDestinationHits = [];

  for (const { rel, relFromEts, sf } of prodFiles) {
    if (!rel.endsWith('.ets')) continue;
    const helpers = collectSameFileHelpers(ts, sf);
    const outerBar = isOuterChromeBarFile(relFromEts);

    const visit = (node) => {
      if (outerBar && ((ts.isIdentifier(node) && node.text === 'hasDestination') || (ts.isPropertyAccessExpression(node) && node.name.text === 'hasDestination'))) {
        outerBarHasDestinationHits.push({
          file: rel,
          relFromEts,
          line: lineNumber(sf, node),
        });
      }
      let targetKind = null;
      let argNode = null;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'enabled' && node.arguments.length >= 1) {
        targetKind = '.enabled';
        argNode = node.arguments[0];
      } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'ReaderActionAccessibility' && node.arguments && node.arguments.length >= 2) {
        targetKind = 'ReaderActionAccessibility';
        argNode = node.arguments[1];
      }
      if (targetKind && argNode) {
        const argText = argNode.getText(sf).trim();
        const { direct, viaHelpers } = collectDirectAndOneHopTransientTokens(ts, argNode, helpers);
        if (direct.length > 0 || viaHelpers.length > 0) {
          inputGatingHits.push({
            id: `${relFromEts}:${argText}`,
            file: rel,
            relFromEts,
            line: lineNumber(sf, node),
            targetKind,
            argText,
            direct,
            viaHelpers,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { inputGatingHits, outerBarHasDestinationHits };
}

export function probeTransientInputAndRouteLifecycle(ctx, baseline = {}) {
  const allowed = new Set(baseline.transientInputGatingExceptions ?? []);
  const { inputGatingHits, outerBarHasDestinationHits } = scanTransientInputAndRouteLifecycle(ctx);
  const violations = [];

  for (const hit of inputGatingHits) {
    if (!allowed.has(hit.id)) {
      const via = hit.viaHelpers.length > 0
        ? ` via 1-hop helper(s) ${hit.viaHelpers.map(h => `${h.helperName}[${h.tokens.join(',')}]`).join(', ')}`
        : '';
      const directPart = hit.direct.length > 0 ? ` directly [${hit.direct.join(',')}]` : '';
      violations.push(`${hit.file}:${hit.line} couples transient input gating to ${hit.targetKind}(${hit.argText})${directPart}${via}`);
    }
  }
  for (const hit of outerBarHasDestinationHits) {
    violations.push(`${hit.file}:${hit.line} outer chrome bar consumes transient hasDestination`);
  }

  return {
    probe: 'P4',
    ok: violations.length === 0,
    inputGatingHits,
    outerBarHasDestinationHits,
    violations,
  };
}

export function loadBaseline(baselinePath) {
  if (!baselinePath || baselinePath === 'none') return {};
  return JSON.parse(readFileSync(baselinePath, 'utf8'));
}

export function runFixInvariantProbes({
  rootDir = REPO_ROOT,
  probe = 'all',
  baselinePath = DEFAULT_FIX_INVARIANT_BASELINE_PATH,
  baseline,
  parser,
} = {}) {
  const effectiveBaseline = baseline ?? loadBaseline(baselinePath);
  const ctx = collectAstContext(rootDir, parser);
  const runners = new Map([
    ['p1', () => probeOrphanProductionExports(ctx, effectiveBaseline)],
    ['p2', () => probeIdentityAndRevisionScope(ctx, effectiveBaseline)],
    ['p3', () => probeTransientSignatureKeys(ctx, effectiveBaseline)],
    ['p4', () => probeTransientInputAndRouteLifecycle(ctx, effectiveBaseline)],
  ]);
  const keys = probe === 'all' ? ['p1', 'p2', 'p3', 'p4'] : [probe.toLowerCase()];
  for (const key of keys) {
    if (!runners.has(key)) throw new Error(`Unknown probe "${probe}"; expected all, p1, p2, p3, or p4`);
  }
  const results = keys.map(key => runners.get(key)());
  const violations = results.flatMap(result => result.violations);
  return { ok: violations.length === 0, results, violations };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string', default: REPO_ROOT },
      probe: { type: 'string', default: 'all' },
      baseline: { type: 'string', default: DEFAULT_FIX_INVARIANT_BASELINE_PATH },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log('Usage: node scripts/lib/fix-invariant-probes.mjs [--root <dir>] [--probe <all|p1|p2|p3|p4>] [--baseline <path|none>] [--json]');
    return;
  }
  const rootDir = resolve(values.root);
  const baselineArg = values.baseline === 'none' ? 'none' : resolve(values.baseline);
  const summary = runFixInvariantProbes({ rootDir, probe: values.probe, baselinePath: baselineArg });
  if (values.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else if (summary.ok) {
    const counts = summary.results.map(r => `${r.probe}:PASS`).join(' ');
    console.log(`Fix invariant probes PASS (${counts})`);
  } else {
    console.error(`Fix invariant probes FAIL (${summary.violations.length} violations):`);
    for (const message of summary.violations) console.error(`  - ${message}`);
  }
  process.exitCode = summary.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
