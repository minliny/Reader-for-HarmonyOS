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

const UI_ABILITY_LIFECYCLE_METHODS = new Set([
  'onCreate',
  'onNewWant',
  'onContinue',
  'onWindowStageCreate',
  'onWindowStageRestore',
  'onWindowStageDestroy',
  'onConfigurationUpdate',
  'onForeground',
  'onBackground',
  'onMemoryLevel',
  'onDestroy',
]);

const UI_ABILITY_IMPORT_MODULES = new Set([
  '@kit.AbilityKit',
  '@ohos.app.ability.UIAbility',
]);

function collectUIAbilityIdentifiers(ts, sourceFile) {
  const names = new Set();
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause || stmt.importClause.isTypeOnly) continue;
    if (!ts.isStringLiteralLike(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    if (!UI_ABILITY_IMPORT_MODULES.has(spec)) continue;
    const clause = stmt.importClause;
    if (clause.name && spec === '@ohos.app.ability.UIAbility') {
      names.add(clause.name.text);
    }
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        if (el.isTypeOnly) continue;
        const importedName = el.propertyName ? el.propertyName.text : el.name.text;
        if (importedName === 'UIAbility') {
          names.add(el.name.text);
        }
      }
    }
  }
  return names;
}

function extendsUIAbility(ts, node, abilityIdentifiers) {
  if (!ts.isClassDeclaration(node) || !node.heritageClauses || abilityIdentifiers.size === 0) return false;
  return node.heritageClauses.some(clause =>
    clause.token === ts.SyntaxKind.ExtendsKeyword &&
    clause.types.some(type => ts.isIdentifier(type.expression) && abilityIdentifiers.has(type.expression.text)),
  );
}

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
  'app/navigation/MainNavigationOverlay.ets',
  'app/navigation/MainNavigationRail.ets',
  'app/navigation/MainTabBar.ets',
  'app/navigation/MainTabShell.ets',
  'app/navigation/ReaderBottomNavigation.ets',
  'app/navigation/ReaderSystemNavigationBar.ets',
  'features/reading/ui/DetailActionDock.ets',
  'features/source/ui/SourceActionDock.ets',
  'ui/layout/ReaderFixedHeaderHost.ets',
  'ui/layout/ReaderFooterHost.ets',
  'ui/surfaces/ReaderBottomActionDock.ets',
  'ui/surfaces/ReaderBoundedSurfaceHeader.ets',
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

function isOwnerDeclaration(ts, node) {
  return ts.isClassDeclaration(node) || node.kind === ts.SyntaxKind.StructDeclaration;
}

function isFunctionBoundary(ts, node) {
  return ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) ||
    ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

function enclosingScopeName(ts, node) {
  let cur = node.parent;
  let methodOrFn = null;
  let owner = null;
  while (cur) {
    if (!methodOrFn && (ts.isMethodDeclaration(cur) || ts.isFunctionDeclaration(cur)) && cur.name && ts.isIdentifier(cur.name)) {
      methodOrFn = cur.name.text;
    }
    if (!owner && isOwnerDeclaration(ts, cur) && cur.name) {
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

function collectReferences(ts, files) {
  const counts = new Map();
  const methods = new Map();
  const reads = new Set();
  const addRead = name => {
    if (ts.isComputedPropertyName(name)) {
      if (ts.isStringLiteralLike(name.expression)) reads.add(name.expression.text);
    } else if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) reads.add(name.text);
  };
  for (const { sf } of files) {
    const visit = (node) => {
      if (ts.isIdentifier(node)) {
        counts.set(node.text, (counts.get(node.text) ?? 0) + 1);
      }
      // Only a member read is evidence for a method. A local variable
      // with the same spelling must neither create nor hide a finding.
      if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
        methods.set(node.name.text, (methods.get(node.name.text) ?? 0) + 1);
      } else if (ts.isPropertyAccessExpression(node)) {
        addRead(node.name);
      } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        addRead(node.argumentExpression);
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isObjectLiteralExpression(node.left)) {
        for (const property of node.left.properties) {
          if (property.name) addRead(property.name);
        }
      } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.dotDotDotToken) {
        addRead(node.propertyName ?? node.name);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { counts, methods, reads };
}

function hasExportModifier(ts, node) {
  return ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
}

function hasPrivateModifier(ts, node) {
  return ts.canHaveModifiers(node) && Boolean(
    ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword),
  );
}

/** Collect const/let variable initializers visible via lexical ancestors up to owner/file. */
function collectLexicalVarBindings(ts, fromNode) {
  const bindings = new Map();
  const chain = [];
  let cur = fromNode;
  while (cur) {
    chain.push(cur);
    if (isOwnerDeclaration(ts, cur) || ts.isSourceFile(cur)) break;
    cur = cur.parent;
  }
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const scopeNode = chain[i];
    const body = isFunctionBoundary(ts, scopeNode) ? scopeNode.body : scopeNode;
    if (!body) continue;
    const statements = body.statements ?? (ts.isBlock(body) ? body.statements : []);
    for (const stmt of statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && decl.getStart() <= fromNode.getStart()) {
          bindings.set(decl.name.text, decl.initializer);
        }
      }
    }
  }
  return bindings;
}

/** P1: Detect exported production functions/methods referenced only by tests/. */
export function scanOrphanProductionExports(ctx, ambiguousMethods = []) {
  const { ts, prodFiles, testFiles } = ctx;
  const prod = collectReferences(ts, prodFiles);
  const tests = collectReferences(ts, testFiles);
  const orphans = [];

  for (const { rel, sf } of prodFiles) {
    if (rel.endsWith('.d.ts') || basename(rel) === 'index.ts') continue;
    const abilityIdentifiers = collectUIAbilityIdentifiers(ts, sf);
    for (const stmt of sf.statements) {
      if (!hasExportModifier(ts, stmt)) continue;
      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        const name = stmt.name.text;
        if (prod.counts.get(name) === 1 && tests.counts.has(name)) {
          orphans.push({ id: `${rel}#${name}`, file: rel, line: lineNumber(sf, stmt), symbol: name, kind: 'function' });
        }
      } else if (isOwnerDeclaration(ts, stmt) && stmt.members) {
        const owner = stmt.name?.text ?? '<anonymous>';
        const isAbility = extendsUIAbility(ts, stmt, abilityIdentifiers);
        for (const member of stmt.members) {
          if (!ts.isMethodDeclaration(member) || !member.name || !ts.isIdentifier(member.name)) continue;
          const name = member.name.text;
          if (hasPrivateModifier(ts, member) || LIFECYCLE_METHODS.has(name) ||
            (isAbility && UI_ABILITY_LIFECYCLE_METHODS.has(name))) continue;
          if (prod.methods.get(name) === 1 && !prod.reads.has(name) && tests.reads.has(name)) {
            // Keep the existing uniqueness criterion for the normal gate.
            // Surface collisions separately instead of treating a local
            // binding in production as proof of a real consumer.
            const findings = prod.counts.get(name) === 1 ? orphans : ambiguousMethods;
            findings.push({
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

/** Evaluate observed items against a monotonic baseline set, reporting stale entries and strict-baseline failures. */
function evaluateSetBaseline({ observed, allowedIds, strictBaseline, probeName, formatViolation }) {
  const observedIds = new Set(observed.map(item => item.id));
  const staleBaselineEntries = [...allowedIds].filter(id => !observedIds.has(id)).sort();
  const headroom = staleBaselineEntries.length;
  const violations = observed.filter(item => !allowedIds.has(item.id)).map(formatViolation);
  if (strictBaseline) {
    for (const staleId of staleBaselineEntries) {
      violations.push(`${probeName} stale baseline entry not observed: ${staleId}`);
    }
  }
  return { staleBaselineEntries, headroom, violations };
}

/** P1: Enforce monotonic baseline on orphan test-only production exports. */
export function probeOrphanProductionExports(ctx, baseline = {}, { strictBaseline = false } = {}) {
  const allowedIds = new Set(baseline.orphanProductionExports ?? []);
  const ambiguousMethods = [];
  const observed = scanOrphanProductionExports(ctx, ambiguousMethods);
  if (strictBaseline) observed.push(...ambiguousMethods);
  const { staleBaselineEntries, headroom, violations } = evaluateSetBaseline({
    observed,
    allowedIds,
    strictBaseline,
    probeName: 'P1',
    formatViolation: v => `${v.file}:${v.line} orphan exported ${v.kind} "${v.symbol}" (${v.id}) is referenced in tests/ but unused in production`,
  });

  return {
    probe: 'P1',
    ambiguousMethods,
    ok: violations.length === 0,
    observedCount: observed.length,
    baselineCount: allowedIds.size,
    staleBaselineEntries,
    headroom,
    observed,
    violations,
  };
}

function isUnfilteredFilterExpr(ts, filterArg) {
  if (!filterArg) return true;
  if (ts.isIdentifier(filterArg) && filterArg.text === 'ALL_BOOKS') return true;
  if (!ts.isObjectLiteralExpression(filterArg)) return false;

  let allReading = false;
  let allSource = false;
  let contentKindFiltered = false;
  for (const prop of filterArg.properties) {
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
    const key = prop.name.text;
    const val = prop.initializer;
    if (key === 'readingState' && ts.isStringLiteral(val) && val.text === 'all') allReading = true;
    else if (key === 'sourceKind' && ts.isStringLiteral(val) && val.text === 'all') allSource = true;
    else if (key === 'contentKind') {
      const isUnfilteredKind = val.kind === ts.SyntaxKind.UndefinedKeyword ||
        (ts.isStringLiteral(val) && val.text === 'all');
      if (!isUnfilteredKind) contentKindFiltered = true;
    }
  }
  return allReading && allSource && !contentKindFiltered;
}

function resolveGatewayExpr(ts, expr, localBindings) {
  let cur = expr;
  const seen = new Set();
  while (cur && ts.isIdentifier(cur) && localBindings.has(cur.text) && !seen.has(cur.text)) {
    seen.add(cur.text);
    cur = localBindings.get(cur.text);
  }
  return cur;
}

function isUnfilteredLoadAllCall(ts, node, localBindings) {
  if (!ts.isCallExpression(node)) return false;
  if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'loadAll') return false;
  if (node.arguments.length >= 2 && node.arguments[1].kind === ts.SyntaxKind.TrueKeyword) return false;

  const receiver = resolveGatewayExpr(ts, node.expression.expression, localBindings);
  if (!receiver) return false;

  if (ts.isNewExpression(receiver)) {
    if (!ts.isIdentifier(receiver.expression) || receiver.expression.text !== 'BookshelfFlowGateway') return false;
    const args = receiver.arguments ?? [];
    if (args.length <= 1 || args[1].kind === ts.SyntaxKind.UndefinedKeyword) return true;
    return isUnfilteredFilterExpr(ts, args[1]);
  }
  if (ts.isCallExpression(receiver)) {
    const calleeName = ts.isIdentifier(receiver.expression)
      ? receiver.expression.text
      : ts.isPropertyAccessExpression(receiver.expression)
        ? receiver.expression.name.text
        : null;
    if (calleeName !== 'gateway') return false;
    const args = receiver.arguments ?? [];
    return args.length >= 1 && isUnfilteredFilterExpr(ts, args[0]);
  }
  return false;
}

function hasRevisionCallInDirectBody(ts, fnNode) {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (node !== fnNode && (isFunctionBoundary(ts, node) || isOwnerDeclaration(ts, node))) return;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'revision') {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  if (fnNode.body) visit(fnNode.body);
  return found;
}

function hasRevisionInLexicalAncestors(ts, fnNode) {
  let cur = fnNode;
  while (cur) {
    if (isOwnerDeclaration(ts, cur) || ts.isSourceFile(cur)) break;
    if (isFunctionBoundary(ts, cur) && hasRevisionCallInDirectBody(ts, cur)) return true;
    cur = cur.parent;
  }
  return false;
}

function hasProjectionRevisionCompareInSubtree(ts, fnNode) {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (isOwnerDeclaration(ts, node)) return;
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
      if (hasProjRev(node.left) || hasProjRev(node.right)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  if (fnNode.body) visit(fnNode.body);
  return found;
}

function findDirectUnfilteredLoadAll(ts, fnNode) {
  const localBindings = collectLexicalVarBindings(ts, fnNode);
  let match = null;
  const visit = (inner) => {
    if (match) return;
    if (inner !== fnNode && (isFunctionBoundary(ts, inner) || isOwnerDeclaration(ts, inner))) return;
    if (ts.isVariableDeclaration(inner) && ts.isIdentifier(inner.name) && inner.initializer) {
      localBindings.set(inner.name.text, inner.initializer);
    }
    if (isUnfilteredLoadAllCall(ts, inner, localBindings)) {
      match = inner;
      return;
    }
    ts.forEachChild(inner, visit);
  };
  if (fnNode.body) visit(fnNode.body);
  return match;
}

/** P2: Ratchet detailUrl: *.bookId and block unfiltered loadAll vs binding.revision() comparisons. */
export function scanIdentityAndRevisionScope(ctx) {
  const { ts, prodFiles } = ctx;
  const detailUrlBookIds = [];
  const mismatchById = new Map();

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
        if (
          unfilteredCall &&
          hasRevisionInLexicalAncestors(ts, node) &&
          hasProjectionRevisionCompareInSubtree(ts, node)
        ) {
          const scope = enclosingScopeName(ts, unfilteredCall);
          const id = `${rel}#${scope}`;
          if (!mismatchById.has(id)) {
            mismatchById.set(id, { id, file: rel, line: lineNumber(sf, unfilteredCall), scope });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { detailUrlBookIds, loadAllMismatches: [...mismatchById.values()] };
}

/** P2: Enforce detailUrl: *.bookId ratchet and block unfiltered loadAll vs binding.revision() mismatches. */
export function probeIdentityAndRevisionScope(ctx, baseline = {}, { strictBaseline = false } = {}) {
  const maxDetailUrlBookId = baseline.maxDetailUrlBookId ?? 0;
  const allowedIds = new Set(baseline.loadAllRevisionScopeExceptions ?? []);
  const { detailUrlBookIds, loadAllMismatches } = scanIdentityAndRevisionScope(ctx);
  const { staleBaselineEntries, headroom: mismatchHeadroom, violations } = evaluateSetBaseline({
    observed: loadAllMismatches,
    allowedIds,
    strictBaseline,
    probeName: 'P2',
    formatViolation: m => `${m.file}:${m.line} (${m.id}) compares unfiltered loadAll projectionRevision against binding.revision()`,
  });
  const detailUrlBookIdHeadroom = Math.max(0, maxDetailUrlBookId - detailUrlBookIds.length);
  const headroom = detailUrlBookIdHeadroom + mismatchHeadroom;

  if (detailUrlBookIds.length > maxDetailUrlBookId) {
    const sample = detailUrlBookIds.map(hit => `${hit.file}:${hit.line} (${hit.text})`).join(', ');
    violations.unshift(`detailUrl: *.bookId count ${detailUrlBookIds.length} exceeds ratchet budget ${maxDetailUrlBookId}: ${sample}`);
  }
  if (strictBaseline && detailUrlBookIdHeadroom > 0) {
    violations.push(`P2 detailUrl: *.bookId has unused ratchet headroom ${detailUrlBookIdHeadroom} (observed ${detailUrlBookIds.length} < max ${maxDetailUrlBookId})`);
  }

  return {
    probe: 'P2',
    ok: violations.length === 0,
    detailUrlBookIdCount: detailUrlBookIds.length,
    maxDetailUrlBookId,
    detailUrlBookIdHeadroom,
    staleBaselineEntries,
    headroom,
    loadAllMismatches,
    violations,
  };
}

function collectTransientSignatureTokens(ts, expr, localBindings) {
  const hits = new Set();
  const resolved = new Set();
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      const isPropertyName = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
      if (TRANSIENT_SIGNATURE_TOKENS.has(node.text)) {
        hits.add(node.text);
      } else if (!isPropertyName && localBindings.has(node.text) && !resolved.has(node.text)) {
        resolved.add(node.text);
        visit(localBindings.get(node.text));
      }
    } else if (ts.isPropertyAccessExpression(node) && TRANSIENT_SIGNATURE_TOKENS.has(node.name.text)) {
      hits.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(expr);
  return [...hits].sort();
}

function extractSignatureExpression(ts, node) {
  if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'signature') {
    return node.initializer;
  }
  if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'signature') {
    return node.name;
  }
  if (ts.isPropertyDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'signature' && node.initializer) {
    return node.initializer;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(node.left) &&
    node.left.name.text === 'signature'
  ) {
    // Preserve this.signature = signature cache pattern (e.g. MangaPositionHydrator).
    if (node.left.expression.kind === ts.SyntaxKind.ThisKeyword && ts.isIdentifier(node.right) && node.right.text === 'signature') {
      return null;
    }
    return node.right;
  }
  return null;
}

/** P3: Detect transient navigation/tabGeneration tokens inside entity row signature expressions. */
export function scanTransientSignatureKeys(ctx) {
  const { ts, prodFiles } = ctx;
  const hits = [];
  for (const { rel, sf } of prodFiles) {
    const visit = (node) => {
      const expr = extractSignatureExpression(ts, node);
      if (expr) {
        const localBindings = collectLexicalVarBindings(ts, node);
        const tokens = collectTransientSignatureTokens(ts, expr, localBindings);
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

/** P3: Enforce absence of transient navigation/tabGeneration tokens in entity row signatures. */
export function probeTransientSignatureKeys(ctx, baseline = {}, { strictBaseline = false } = {}) {
  const allowedIds = new Set(baseline.transientSignatureKeyExceptions ?? []);
  const observed = scanTransientSignatureKeys(ctx);
  const { staleBaselineEntries, headroom, violations } = evaluateSetBaseline({
    observed,
    allowedIds,
    strictBaseline,
    probeName: 'P3',
    formatViolation: v => `${v.file}:${v.line} (${v.id}) encodes transient navigation tokens [${v.tokens.join(', ')}] into row signature`,
  });

  return {
    probe: 'P3',
    ok: violations.length === 0,
    staleBaselineEntries,
    headroom,
    observed,
    violations,
  };
}

function collectScopedHelpers(ts, sf) {
  const topLevel = new Map();
  const byOwner = new Map();

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      topLevel.set(stmt.name.text, stmt.body);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
          topLevel.set(decl.name.text, decl.initializer.body);
        }
      }
    } else if (isOwnerDeclaration(ts, stmt)) {
      const ownerHelpers = new Map();
      for (const member of stmt.members ?? []) {
        if ((ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)) && member.name && ts.isIdentifier(member.name) && member.body) {
          ownerHelpers.set(member.name.text, { body: member.body, isGetter: ts.isGetAccessorDeclaration(member) });
        } else if (ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name) && member.initializer &&
          (ts.isArrowFunction(member.initializer) || ts.isFunctionExpression(member.initializer))) {
          ownerHelpers.set(member.name.text, { body: member.initializer.body, isGetter: false });
        }
      }
      byOwner.set(stmt, ownerHelpers);
    }
  }
  return { topLevel, byOwner };
}

function enclosingOwnerNode(ts, node) {
  let cur = node.parent;
  while (cur) {
    if (isOwnerDeclaration(ts, cur)) return cur;
    cur = cur.parent;
  }
  return null;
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

function collectDirectAndOneHopTransientTokens(ts, argNode, scopedHelpers, ownerNode) {
  const direct = collectTransientInputTokensInSubtree(ts, argNode);
  const ownerHelpers = ownerNode ? (scopedHelpers.byOwner.get(ownerNode) ?? new Map()) : new Map();
  const referenced = new Map();

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && scopedHelpers.topLevel.has(node.expression.text)) {
        referenced.set(`top:${node.expression.text}`, {
          helperName: node.expression.text,
          body: scopedHelpers.topLevel.get(node.expression.text),
        });
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
        ownerHelpers.has(node.expression.name.text)
      ) {
        referenced.set(`this:${node.expression.name.text}`, {
          helperName: node.expression.name.text,
          body: ownerHelpers.get(node.expression.name.text).body,
        });
      }
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ThisKeyword &&
      ownerHelpers.get(node.name.text)?.isGetter
    ) {
      referenced.set(`this:${node.name.text}`, {
        helperName: node.name.text,
        body: ownerHelpers.get(node.name.text).body,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(argNode);

  const viaHelpers = [];
  for (const { helperName, body } of referenced.values()) {
    const tokens = collectTransientInputTokensInSubtree(ts, body);
    if (tokens.size > 0) viaHelpers.push({ helperName, tokens: [...tokens].sort() });
  }
  return { direct: [...direct].sort(), viaHelpers };
}

/** Return true if a relative path under `entry/src/main/ets` is an outer navigation/chrome bar. */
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
    const scopedHelpers = collectScopedHelpers(ts, sf);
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
        const ownerNode = enclosingOwnerNode(ts, node);
        const { direct, viaHelpers } = collectDirectAndOneHopTransientTokens(ts, argNode, scopedHelpers, ownerNode);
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

/** P4: Enforce direct/1-hop transient input gating rules and forbid hasDestination in outer bars. */
export function probeTransientInputAndRouteLifecycle(ctx, baseline = {}, { strictBaseline = false } = {}) {
  const allowedIds = new Set(baseline.transientInputGatingExceptions ?? []);
  const { inputGatingHits, outerBarHasDestinationHits } = scanTransientInputAndRouteLifecycle(ctx);
  const { staleBaselineEntries, headroom, violations } = evaluateSetBaseline({
    observed: inputGatingHits,
    allowedIds,
    strictBaseline,
    probeName: 'P4',
    formatViolation: (hit) => {
      const via = hit.viaHelpers.length > 0
        ? ` via 1-hop helper(s) ${hit.viaHelpers.map(h => `${h.helperName}[${h.tokens.join(',')}]`).join(', ')}`
        : '';
      const directPart = hit.direct.length > 0 ? ` directly [${hit.direct.join(',')}]` : '';
      return `${hit.file}:${hit.line} couples transient input gating to ${hit.targetKind}(${hit.argText})${directPart}${via}`;
    },
  });

  for (const hit of outerBarHasDestinationHits) {
    violations.push(`${hit.file}:${hit.line} outer chrome bar consumes transient hasDestination`);
  }

  return {
    probe: 'P4',
    ok: violations.length === 0,
    staleBaselineEntries,
    headroom,
    inputGatingHits,
    outerBarHasDestinationHits,
    violations,
  };
}

export function loadBaseline(baselinePath) {
  if (!baselinePath || baselinePath === 'none') return {};
  return JSON.parse(readFileSync(baselinePath, 'utf8'));
}

/** Run selected fix-invariant probes (P1-P4) against a repository root and baseline. */
export function runFixInvariantProbes({
  rootDir = REPO_ROOT,
  probe = 'all',
  baselinePath = DEFAULT_FIX_INVARIANT_BASELINE_PATH,
  baseline,
  strictBaseline = false,
  parser,
} = {}) {
  const effectiveBaseline = baseline ?? loadBaseline(baselinePath);
  const ctx = collectAstContext(rootDir, parser);
  const options = { strictBaseline };
  const runners = new Map([
    ['p1', () => probeOrphanProductionExports(ctx, effectiveBaseline, options)],
    ['p2', () => probeIdentityAndRevisionScope(ctx, effectiveBaseline, options)],
    ['p3', () => probeTransientSignatureKeys(ctx, effectiveBaseline, options)],
    ['p4', () => probeTransientInputAndRouteLifecycle(ctx, effectiveBaseline, options)],
  ]);
  const keys = probe === 'all' ? ['p1', 'p2', 'p3', 'p4'] : [probe.toLowerCase()];
  for (const key of keys) {
    if (!runners.has(key)) throw new Error(`Unknown probe "${probe}"; expected all, p1, p2, p3, or p4`);
  }
  const results = keys.map(key => runners.get(key)());
  const violations = results.flatMap(result => result.violations);
  const staleBaselineEntries = results.flatMap(result => result.staleBaselineEntries);
  const headroom = results.reduce((sum, result) => sum + result.headroom, 0);
  return { ok: violations.length === 0, strictBaseline, staleBaselineEntries, headroom, results, violations };
}

function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string', default: REPO_ROOT },
      probe: { type: 'string', default: 'all' },
      baseline: { type: 'string', default: DEFAULT_FIX_INVARIANT_BASELINE_PATH },
      'strict-baseline': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log('Usage: node scripts/lib/fix-invariant-probes.mjs [--root <dir>] [--probe <all|p1|p2|p3|p4>] [--baseline <path|none>] [--strict-baseline] [--json]');
    return;
  }
  const rootDir = resolve(values.root);
  const baselineArg = values.baseline === 'none' ? 'none' : resolve(values.baseline);
  const summary = runFixInvariantProbes({
    rootDir,
    probe: values.probe,
    baselinePath: baselineArg,
    strictBaseline: values['strict-baseline'],
  });
  if (values.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else if (summary.ok) {
    for (const candidate of summary.results[0]?.ambiguousMethods ?? []) {
      console.warn(`P1 review: ${candidate.id} has an unrelated or unresolved namesake in production`);
    }
    const counts = summary.results.map(r => `${r.probe}:PASS`).join(' ');
    console.log(`Fix invariant probes PASS (${counts}; headroom=${summary.headroom})`);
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
