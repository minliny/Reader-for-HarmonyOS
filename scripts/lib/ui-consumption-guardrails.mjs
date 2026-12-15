import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';

export const UI_CONSUMPTION_SCOPE_BOUNDARY = [
  'Uses the official installed HarmonyOS ETS SDK TypeScript AST parser only.',
  'Verifies static assembly and consumption-boundary wiring for ReaderButton, ReaderBottomSheet, ReaderControlAutoPageContent, ReaderControlPanelHost, SyncSurface, and BookshelfScene.',
  'Does NOT execute ArkUI rendering, runtime state transitions, pointer/touch dispatch, or device/VM behavior; runtime behavior is tested separately.',
];

function findDescendants(ts, root, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return matches;
}

function findOwner(ts, tree, name) {
  return tree.statements.find(
    node => (ts.isClassDeclaration(node) || node.kind === ts.SyntaxKind.StructDeclaration) && node.name?.text === name,
  );
}

function findMethod(ts, ownerNode, name) {
  if (!ownerNode) return undefined;
  return ownerNode.members.find(node => ts.isMethodDeclaration(node) && node.name.getText() === name);
}

function extractImports(ts, tree) {
  const byModule = new Map();
  for (const stmt of tree.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    const named = stmt.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) {
      byModule.set(spec, named.elements.map(el => (el.propertyName ?? el.name).text));
    }
  }
  return byModule;
}

function componentChainCalls(ts, componentNode) {
  const calls = [];
  let current = componentNode;
  while (
    current.parent &&
    ts.isPropertyAccessExpression(current.parent) &&
    current.parent.expression === current &&
    ts.isCallExpression(current.parent.parent) &&
    current.parent.parent.expression === current.parent
  ) {
    const call = current.parent.parent;
    calls.push({
      name: current.parent.name.text,
      args: call.arguments,
    });
    current = call;
  }
  return calls;
}

function isCallTo(ts, node, name, receiverText = undefined) {
  if (!ts.isCallExpression(node)) return false;
  if (receiverText === undefined) {
    return (ts.isIdentifier(node.expression) && node.expression.text === name) ||
      (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === name);
  }
  return ts.isPropertyAccessExpression(node.expression) &&
    node.expression.expression.getText() === receiverText &&
    node.expression.name.text === name;
}

function hasCallNamed(ts, root, name, receiverText = undefined) {
  return findDescendants(ts, root, node => isCallTo(ts, node, name, receiverText)).length > 0;
}

function findComponentInvocations(ts, root, componentName) {
  return findDescendants(ts, root, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === componentName,
  );
}

function objectLiteralProps(ts, objectNode) {
  if (!objectNode || !ts.isObjectLiteralExpression(objectNode)) return new Map();
  const map = new Map();
  for (const prop of objectNode.properties) {
    if (ts.isPropertyAssignment(prop)) {
      map.set(prop.name.getText(), prop.initializer);
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      map.set(prop.name.text, prop.name);
    }
  }
  return map;
}

function verifyExtractedHelperWiring(ctx, violations, {
  component,
  file,
  tree,
  helperFile,
  importSpecifier,
  checks,
}) {
  if (!ctx.exists(helperFile)) return false;
  const imports = extractImports(ctx.ts, tree);
  const importedSymbols = imports.get(importSpecifier) ?? [];
  for (const { symbol, scope, message } of checks) {
    if (!importedSymbols.includes(symbol)) {
      violations.push({ component, file, reason: `${helperFile.split('/').pop()} exists but ${component} does not import ${symbol}` });
    } else if (scope && !hasCallNamed(ctx.ts, scope, symbol)) {
      violations.push({ component, file, reason: message });
    }
  }
  return true;
}

function unwrapExpression(ts, node) {
  let cur = node;
  while (cur && (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isTypeAssertionExpression?.(cur) ||
    ts.isNonNullExpression(cur)
  )) {
    cur = cur.expression;
  }
  return cur;
}

function isLiteralBoolean(ts, node) {
  const unwrapped = unwrapExpression(ts, node);
  return Boolean(unwrapped && (unwrapped.kind === ts.SyntaxKind.TrueKeyword || unwrapped.kind === ts.SyntaxKind.FalseKeyword));
}

function isValueIdentifier(ts, node) {
  if (!ts.isIdentifier(node) || !node.parent) return ts.isIdentifier(node);
  const p = node.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false;
  if (ts.isPropertyAssignment(p) && p.name === node) return false;
  if (ts.isParameter(p) && p.name === node) return false;
  if (ts.isVariableDeclaration(p) && p.name === node) return false;
  if (ts.isFunctionDeclaration(p) && p.name === node) return false;
  if (ts.isMethodDeclaration(p) && p.name === node) return false;
  return true;
}

function collectInitializedVarDecls(ts, scope) {
  return findDescendants(ts, scope, n => ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer);
}

function analyzeBottomSheetFallbackHelpers(ctx) {
  const helperFile = 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts';
  if (!ctx.exists(helperFile)) return undefined;
  const tree = ctx.parse(helperFile);
  const { ts } = ctx;

  const fnNodes = new Map();
  const exportedFns = new Set();
  for (const stmt of tree.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      fnNodes.set(stmt.name.text, stmt);
      if (stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
        exportedFns.add(stmt.name.text);
      }
    } else if (ts.isVariableStatement(stmt)) {
      const isExported = stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer &&
            (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))) {
          fnNodes.set(decl.name.text, decl.initializer);
          if (isExported) exportedFns.add(decl.name.text);
        }
      }
    }
  }

  const directCallees = new Map();
  for (const [name, fnNode] of fnNodes) {
    const callees = new Set();
    for (const call of findDescendants(ts, fnNode, n => ts.isCallExpression(n))) {
      if (ts.isIdentifier(call.expression)) {
        callees.add(call.expression.text);
      }
    }
    directCallees.set(name, callees);
  }

  const reachesFallback = (startName) => {
    const visited = new Set();
    const queue = [startName];
    while (queue.length > 0) {
      const cur = queue.pop();
      if (cur === 'resolveReaderNativeSheetFallbackDecision') {
        if (fnNodes.get(cur)?.body) return true;
      }
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const next of directCallees.get(cur) ?? []) {
        if (!visited.has(next)) queue.push(next);
      }
    }
    return false;
  };

  const fallbackHelpers = new Set();
  const chromeHelpers = new Map();
  for (const name of exportedFns) {
    if (reachesFallback(name)) {
      fallbackHelpers.add(name);
      continue;
    }
    const fnNode = fnNodes.get(name);
    const params = fnNode?.parameters ?? [];
    const effectiveIdx = params.findIndex(p =>
      ts.isIdentifier(p.name) && /effective/i.test(p.name.text));
    const effectiveParamName = effectiveIdx >= 0 && ts.isIdentifier(params[effectiveIdx].name)
      ? params[effectiveIdx].name.text
      : undefined;
    const usesEffectiveParam = Boolean(effectiveParamName && fnNode.body &&
      findDescendants(ts, fnNode.body, n =>
        isValueIdentifier(ts, n) && n.text === effectiveParamName && !ts.isVoidExpression(n.parent)).length > 0);
    chromeHelpers.set(name, { effectiveIdx, usesEffectiveParam });
  }

  return { fallbackHelpers, chromeHelpers };
}

function isThisPropertyAccess(ts, node, fieldNames) {
  return ts.isPropertyAccessExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ThisKeyword &&
    fieldNames.has(node.name.text);
}

function exprReferencesAny(ts, expr, identSet, thisFieldSet = undefined) {
  if (!expr) return false;
  return findDescendants(ts, expr, node => {
    if (identSet.size > 0 && isValueIdentifier(ts, node) && identSet.has(node.text)) {
      return true;
    }
    if (thisFieldSet && isThisPropertyAccess(ts, node, thisFieldSet)) {
      return true;
    }
    return false;
  }).length > 0;
}

function exprUsesRawMaterial(ts, expr, rawMaterialVars) {
  if (!expr) return false;
  return hasCallNamed(ts, expr, 'nativeSheetMaterial', 'this') ||
    exprReferencesAny(ts, expr, rawMaterialVars);
}

function collectRawNativeMaterialVars(ts, scope) {
  const rawVars = new Set();
  const decls = collectInitializedVarDecls(ts, scope);
  let changed = true;
  while (changed) {
    changed = false;
    for (const decl of decls) {
      if (rawVars.has(decl.name.text)) continue;
      if (isCallTo(ts, decl.initializer, 'nativeSheetMaterial', 'this')) {
        rawVars.add(decl.name.text);
        changed = true;
        continue;
      }
      // Propagate aliases/property reads of raw material without tainting return values of helper calls.
      if (!ts.isCallExpression(unwrapExpression(ts, decl.initializer)) &&
          exprUsesRawMaterial(ts, decl.initializer, rawVars)) {
        rawVars.add(decl.name.text);
        changed = true;
      }
    }
  }
  return rawVars;
}

function accessesRawNativeSheetMaterial(ts, methodNode) {
  const rawMaterialVars = collectRawNativeMaterialVars(ts, methodNode);
  return findDescendants(ts, methodNode, node => {
    if (!ts.isPropertyAccessExpression(node) || node.name.text !== 'native') return false;
    const recv = node.expression;
    if (isCallTo(ts, recv, 'nativeSheetMaterial', 'this')) return true;
    return ts.isIdentifier(recv) && rawMaterialVars.has(recv.text);
  }).length > 0;
}

function findSyncTargetFields(ts, structNode, methodName) {
  const method = findMethod(ts, structNode, methodName);
  if (!method || !method.body || method.parameters.length === 0) return [];
  const param = method.parameters[0];
  if (!ts.isIdentifier(param.name)) return [];
  const paramName = param.name.text;
  const fields = [];
  for (const expr of findDescendants(ts, method.body, n =>
    ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken)) {
    if (ts.isPropertyAccessExpression(expr.left) &&
        expr.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
        exprReferencesAny(ts, expr.right, new Set([paramName]))) {
      fields.push(expr.left.name.text);
    }
  }
  return fields;
}

function methodReadsSyncedFieldWithoutRawMaterial(ts, structNode, methodName, syncedFields) {
  const method = findMethod(ts, structNode, methodName);
  if (!method || !method.body) return false;
  if (accessesRawNativeSheetMaterial(ts, method)) return false;
  return findDescendants(ts, method.body, n => isThisPropertyAccess(ts, n, syncedFields)).length > 0;
}

function checkReaderButton(ctx, violations) {
  const file = 'entry/src/main/ets/ui/controls/ReaderButton.ets';
  const tree = ctx.parse(file);
  const structNode = findOwner(ctx.ts, tree, 'ReaderButton');
  const frameMod = findOwner(ctx.ts, tree, 'ReaderButtonFrameModifier');
  if (!structNode || !frameMod) {
    violations.push({ component: 'ReaderButton', file, reason: 'missing ReaderButton struct or ReaderButtonFrameModifier class' });
    return;
  }

  const buildMethod = findMethod(ctx.ts, structNode, 'build');
  const matrixMethod = findMethod(ctx.ts, structNode, 'matrixButton');
  if (!buildMethod || !matrixMethod) {
    violations.push({ component: 'ReaderButton', file, reason: 'missing build() or matrixButton() method' });
    return;
  }

  const buttons = [
    ...findComponentInvocations(ctx.ts, buildMethod, 'Button'),
    ...findComponentInvocations(ctx.ts, matrixMethod, 'Button'),
  ];
  if (buttons.length < 3) {
    violations.push({ component: 'ReaderButton', file, reason: `expected 3 Button render branches (2 legacy + 1 matrix), found ${buttons.length}` });
  }
  for (const btn of buttons) {
    const chain = new Map(componentChainCalls(ctx.ts, btn).map(c => [c.name, c.args]));
    for (const required of ['controlSize', 'padding', 'backgroundColor', 'borderRadius', 'accessibilityRole', 'enabled', 'onTouch', 'onClick']) {
      if (!chain.has(required)) {
        violations.push({ component: 'ReaderButton', file, reason: `Button branch missing .${required}(...) wiring` });
      }
    }
    const onTouchArg = chain.get('onTouch')?.[0];
    const onClickArg = chain.get('onClick')?.[0];
    if (!onTouchArg || !hasCallNamed(ctx.ts, onTouchArg, 'observePress', 'this')) {
      violations.push({ component: 'ReaderButton', file, reason: 'Button.onTouch must delegate to this.observePress(event)' });
    }
    if (!onClickArg || !hasCallNamed(ctx.ts, onClickArg, 'commit', 'this')) {
      violations.push({ component: 'ReaderButton', file, reason: 'Button.onClick must delegate to this.commit()' });
    }
  }

  const applyNormal = findMethod(ctx.ts, frameMod, 'applyNormalAttribute');
  if (!applyNormal || !hasCallNamed(ctx.ts, applyNormal, 'readerUnionTouchRegion') || !hasCallNamed(ctx.ts, applyNormal, 'readerScaledControlHeight')) {
    violations.push({ component: 'ReaderButton', file, reason: 'ReaderButtonFrameModifier.applyNormalAttribute must wire readerUnionTouchRegion and readerScaledControlHeight' });
  }

  const wired = verifyExtractedHelperWiring(ctx, violations, {
    component: 'ReaderButton',
    file,
    tree,
    helperFile: 'entry/src/main/ets/common/ReaderButtonState.ts',
    importSpecifier: '../../common/ReaderButtonState',
    checks: [
      {
        symbol: 'resolveReaderButtonEffectiveEnabled',
        scope: structNode,
        message: 'ReaderButton must compute effective enabled state via resolveReaderButtonEffectiveEnabled',
      },
      {
        symbol: 'resolveReaderLegacyMinWidth',
        scope: frameMod,
        message: 'ReaderButtonFrameModifier must compute minWidth via resolveReaderLegacyMinWidth',
      },
    ],
  });
  if (wired) {
    for (const methodName of ['observePress', 'commit']) {
      const m = findMethod(ctx.ts, structNode, methodName);
      if (!m || !hasCallNamed(ctx.ts, m, 'effectiveEnabled', 'this')) {
        violations.push({ component: 'ReaderButton', file, reason: `${methodName}() must gate on this.effectiveEnabled() when ReaderButtonState exists` });
      }
    }
  }
}

function traceNativeSheetOptionsFlow(ctx, file, structNode, nativeSheetOptions, importedFallbackCalls, violations) {
  const { ts } = ctx;
  const rawMaterialVars = collectRawNativeMaterialVars(ts, nativeSheetOptions);
  const varDecls = collectInitializedVarDecls(ts, nativeSheetOptions);

  const appliedVars = new Set();
  for (const decl of varDecls) {
    if (isCallTo(ts, decl.initializer, 'applyReaderSheetMaterial')) {
      appliedVars.add(decl.name.text);
    }
  }

  const fallbackCalls = findDescendants(ts, nativeSheetOptions, n =>
    ts.isCallExpression(n) && ts.isIdentifier(n.expression) && importedFallbackCalls.includes(n.expression.text));
  const validFallbackCalls = fallbackCalls.filter(call =>
    call.arguments.some(arg =>
      isCallTo(ts, arg, 'applyReaderSheetMaterial') || exprReferencesAny(ts, arg, appliedVars)));
  if (validFallbackCalls.length === 0) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'nativeSheetOptions must resolve effective material by passing applyReaderSheetMaterial() result into a ReaderBottomSheetFallback helper reaching resolveReaderNativeSheetFallbackDecision',
    });
    return new Set();
  }

  const effectiveVars = new Set();
  for (const call of validFallbackCalls) {
    if (call.parent && ts.isVariableDeclaration(call.parent) && ts.isIdentifier(call.parent.name)) {
      effectiveVars.add(call.parent.name.text);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const decl of varDecls) {
      if (!effectiveVars.has(decl.name.text) &&
          exprReferencesAny(ts, decl.initializer, effectiveVars) &&
          !exprUsesRawMaterial(ts, decl.initializer, rawMaterialVars)) {
        effectiveVars.add(decl.name.text);
        changed = true;
      }
    }
  }

  const paintCalls = findDescendants(ts, nativeSheetOptions, n => isCallTo(ts, n, 'readerNativeSheetSurfacePaint'));
  const validPaint = paintCalls.length > 0 && paintCalls.every(call => {
    const arg0 = call.arguments[0];
    if (!arg0) return false;
    const usesEffective = validFallbackCalls.includes(arg0) || exprReferencesAny(ts, arg0, effectiveVars);
    return usesEffective && !exprUsesRawMaterial(ts, arg0, rawMaterialVars);
  });
  if (!validPaint) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'nativeSheetOptions must pass resolved effectiveMaterial (not raw material) to readerNativeSheetSurfacePaint()',
    });
  }

  const optionsScrimCalls = findDescendants(ts, nativeSheetOptions, n => isCallTo(ts, n, 'resolveReaderModalScrimColor'));
  const validOptionsScrim = optionsScrimCalls.length > 0 && optionsScrimCalls.every(call => {
    const useNativeArg = call.arguments[4];
    if (!useNativeArg || isLiteralBoolean(ts, useNativeArg)) return false;
    return exprReferencesAny(ts, useNativeArg, effectiveVars) && !exprUsesRawMaterial(ts, useNativeArg, rawMaterialVars);
  });
  if (!validOptionsScrim) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'nativeSheetOptions must pass resolved effective scrim boolean (not raw material.native) to resolveReaderModalScrimColor()',
    });
  }

  const syncedFields = new Set();
  for (const assign of findDescendants(ts, nativeSheetOptions, n =>
    ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken)) {
    if (ts.isPropertyAccessExpression(assign.left) && assign.left.expression.kind === ts.SyntaxKind.ThisKeyword) {
      if (exprReferencesAny(ts, assign.right, effectiveVars) && !exprUsesRawMaterial(ts, assign.right, rawMaterialVars)) {
        syncedFields.add(assign.left.name.text);
      }
    }
  }
  for (const call of findDescendants(ts, nativeSheetOptions, n =>
    ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
    n.expression.expression.kind === ts.SyntaxKind.ThisKeyword)) {
    const arg0 = call.arguments[0];
    if (arg0 && exprReferencesAny(ts, arg0, effectiveVars) && !exprUsesRawMaterial(ts, arg0, rawMaterialVars)) {
      for (const field of findSyncTargetFields(ts, structNode, call.expression.name.text)) {
        syncedFields.add(field);
      }
    }
  }
  if (syncedFields.size === 0) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'nativeSheetOptions must propagate resolved effective native-scrim state to a field consumed by buildChromeStyle()',
    });
  }
  return syncedFields;
}

function traceBuildChromeStyleFlow(ctx, file, structNode, buildChromeStyle, importedChromeCalls, chromeHelpers, syncedFields, violations) {
  const { ts } = ctx;
  if (accessesRawNativeSheetMaterial(ts, buildChromeStyle)) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'buildChromeStyle() still reads raw nativeSheetMaterial().native instead of the effective fallback material used by nativeSheetOptions()',
    });
  }
  if (syncedFields.size === 0) return;

  const chromeEffectiveVars = new Set();
  const isValidChromeHelperCall = (expr) => {
    if (!ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression) || !importedChromeCalls.includes(expr.expression.text)) {
      return false;
    }
    const helperMeta = chromeHelpers.get(expr.expression.text);
    const effectiveArg = helperMeta && helperMeta.effectiveIdx >= 0 ? expr.arguments[helperMeta.effectiveIdx] : undefined;
    return Boolean(helperMeta?.usesEffectiveParam && effectiveArg && isEffectiveChromeExpr(effectiveArg));
  };

  // Validate expressions structurally so unverified/bypassed CallExpressions cannot pass via arg descendants.
  function isEffectiveChromeExpr(node) {
    const expr = unwrapExpression(ts, node);
    if (!expr || isLiteralBoolean(ts, expr)) return false;
    if (ts.isCallExpression(expr)) {
      if (isCallTo(ts, expr, 'usesNativeSheet', 'this')) return false;
      if (ts.isPropertyAccessExpression(expr.expression) && expr.expression.expression.kind === ts.SyntaxKind.ThisKeyword) {
        return methodReadsSyncedFieldWithoutRawMaterial(ts, structNode, expr.expression.name.text, syncedFields);
      }
      return isValidChromeHelperCall(expr);
    }
    if (isValueIdentifier(ts, expr)) return chromeEffectiveVars.has(expr.text);
    if (ts.isPropertyAccessExpression(expr)) {
      return isThisPropertyAccess(ts, expr, syncedFields) ||
        (ts.isIdentifier(expr.expression) && chromeEffectiveVars.has(expr.expression.text));
    }
    if (ts.isPrefixUnaryExpression(expr)) return isEffectiveChromeExpr(expr.operand);
    if (ts.isBinaryExpression(expr)) {
      return isEffectiveChromeExpr(expr.left) || isEffectiveChromeExpr(expr.right);
    }
    if (ts.isConditionalExpression(expr)) {
      return isEffectiveChromeExpr(expr.whenTrue) || isEffectiveChromeExpr(expr.whenFalse);
    }
    return false;
  }

  const decls = collectInitializedVarDecls(ts, buildChromeStyle);
  let changed = true;
  while (changed) {
    changed = false;
    for (const decl of decls) {
      if (!chromeEffectiveVars.has(decl.name.text) && isEffectiveChromeExpr(decl.initializer)) {
        chromeEffectiveVars.add(decl.name.text);
        changed = true;
      }
    }
  }

  const chromeScrimCalls = findDescendants(ts, buildChromeStyle, n => isCallTo(ts, n, 'resolveReaderModalScrimColor'));
  const validChromeScrim = chromeScrimCalls.length > 0 &&
    chromeScrimCalls.every(call => Boolean(call.arguments[4] && isEffectiveChromeExpr(call.arguments[4])));
  if (!validChromeScrim) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'buildChromeStyle() must pass synced effective native-scrim state (not raw usesNativeSheet() or literal boolean) into resolveReaderModalScrimColor()',
    });
  }
}

function checkReaderBottomSheet(ctx, violations) {
  const file = 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets';
  const tree = ctx.parse(file);
  const structNode = findOwner(ctx.ts, tree, 'ReaderBottomSheet');
  if (!structNode) {
    violations.push({ component: 'ReaderBottomSheet', file, reason: 'missing ReaderBottomSheet struct' });
    return;
  }

  const nativeSheetOptions = findMethod(ctx.ts, structNode, 'nativeSheetOptions');
  const buildChromeStyle = findMethod(ctx.ts, structNode, 'buildChromeStyle');
  const onAppSchemeChanged = findMethod(ctx.ts, structNode, 'onAppSchemeChanged');
  const claimChrome = findMethod(ctx.ts, structNode, 'claimChrome');
  if (!nativeSheetOptions || !buildChromeStyle || !onAppSchemeChanged || !claimChrome) {
    violations.push({ component: 'ReaderBottomSheet', file, reason: 'missing nativeSheetOptions/buildChromeStyle/onAppSchemeChanged/claimChrome methods' });
    return;
  }

  if (!hasCallNamed(ctx.ts, nativeSheetOptions, 'applyReaderSheetMaterial') ||
      !hasCallNamed(ctx.ts, nativeSheetOptions, 'readerNativeSheetSurfacePaint') ||
      !hasCallNamed(ctx.ts, nativeSheetOptions, 'resolveReaderModalScrimColor')) {
    violations.push({ component: 'ReaderBottomSheet', file, reason: 'nativeSheetOptions must wire applyReaderSheetMaterial, readerNativeSheetSurfacePaint, and resolveReaderModalScrimColor' });
  }
  if (!hasCallNamed(ctx.ts, buildChromeStyle, 'resolveReaderModalScrimColor') ||
      !hasCallNamed(ctx.ts, buildChromeStyle, 'readerUiScrimmedStatusChrome')) {
    violations.push({ component: 'ReaderBottomSheet', file, reason: 'buildChromeStyle must wire resolveReaderModalScrimColor and readerUiScrimmedStatusChrome' });
  }
  if (!hasCallNamed(ctx.ts, claimChrome, 'acquireAppOverlayChrome')) {
    violations.push({ component: 'ReaderBottomSheet', file, reason: 'claimChrome must wire acquireAppOverlayChrome' });
  }

  const fallbackInfo = analyzeBottomSheetFallbackHelpers(ctx);
  if (fallbackInfo === undefined) return;

  const importedFallbackNames = extractImports(ctx.ts, tree).get('../../common/ReaderBottomSheetFallback') ?? [];
  const importedFallbackCalls = importedFallbackNames.filter(name => fallbackInfo.fallbackHelpers.has(name));
  if (importedFallbackCalls.length === 0) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'ReaderBottomSheetFallback.ts exists but ReaderBottomSheet does not import a helper reaching resolveReaderNativeSheetFallbackDecision',
    });
    return;
  }

  const syncedFields = traceNativeSheetOptionsFlow(ctx, file, structNode, nativeSheetOptions, importedFallbackCalls, violations);
  const importedChromeCalls = importedFallbackNames.filter(name => fallbackInfo.chromeHelpers.has(name));
  traceBuildChromeStyleFlow(ctx, file, structNode, buildChromeStyle, importedChromeCalls, fallbackInfo.chromeHelpers, syncedFields, violations);
}

function checkReaderControlAutoPageContent(ctx, violations) {
  const file = 'entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets';
  const tree = ctx.parse(file);
  const structNode = findOwner(ctx.ts, tree, 'ReaderControlAutoPageContent');
  if (!structNode) {
    violations.push({ component: 'ReaderControlAutoPageContent', file, reason: 'missing ReaderControlAutoPageContent struct' });
    return;
  }

  for (const methodName of ['aboutToAppear', 'aboutToDisappear', 'syncPulse', 'measureActor', 'observeVisible', 'Playback', 'Timer']) {
    if (!findMethod(ctx.ts, structNode, methodName)) {
      violations.push({ component: 'ReaderControlAutoPageContent', file, reason: `missing ${methodName} method` });
    }
  }
  const disappear = findMethod(ctx.ts, structNode, 'aboutToDisappear');
  if (disappear && (!hasCallNamed(ctx.ts, disappear, 'clearSpeedPreview', 'this') || !hasCallNamed(ctx.ts, disappear, 'syncPulse', 'this'))) {
    violations.push({ component: 'ReaderControlAutoPageContent', file, reason: 'aboutToDisappear must wire clearSpeedPreview() and syncPulse()' });
  }
  const playback = findMethod(ctx.ts, structNode, 'Playback');
  if (playback && findComponentInvocations(ctx.ts, playback, 'ReaderControlAutoPageIslandSection').length !== 1) {
    violations.push({ component: 'ReaderControlAutoPageContent', file, reason: 'Playback() must mount ReaderControlAutoPageIslandSection' });
  }
  const timer = findMethod(ctx.ts, structNode, 'Timer');
  if (timer && findComponentInvocations(ctx.ts, timer, 'ReaderSymbolStepButton').length < 2) {
    violations.push({ component: 'ReaderControlAutoPageContent', file, reason: 'Timer() must wire minus/plus ReaderSymbolStepButton controls' });
  }
  const toggles = findComponentInvocations(ctx.ts, structNode, 'ReaderToggle');
  if (toggles.length !== 1) {
    violations.push({ component: 'ReaderControlAutoPageContent', file, reason: `expected 1 ReaderToggle in ReaderControlAutoPageContent, found ${toggles.length}` });
  }

  verifyExtractedHelperWiring(ctx, violations, {
    component: 'ReaderControlAutoPageContent',
    file,
    tree,
    helperFile: 'entry/src/main/ets/features/reading/presentation/ReaderControlMoreSheetState.ts',
    importSpecifier: '../presentation/ReaderControlMoreSheetState',
    checks: [
      {
        symbol: 'resolveAutoPageMountEffect',
        scope: findMethod(ctx.ts, structNode, 'aboutToAppear'),
        message: 'aboutToAppear must consume resolveAutoPageMountEffect',
      },
      {
        symbol: 'shouldRunAutoPagePulse',
        scope: findMethod(ctx.ts, structNode, 'syncPulse'),
        message: 'syncPulse must consume shouldRunAutoPagePulse',
      },
    ],
  });
}

function checkReaderControlPanelHost(ctx, violations) {
  const file = 'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets';
  const tree = ctx.parse(file);
  const structNode = findOwner(ctx.ts, tree, 'ReaderControlPanel');
  if (!structNode) {
    violations.push({ component: 'ReaderControlPanelHost', file, reason: 'missing ReaderControlPanel struct' });
    return;
  }

  for (const methodName of ['closeMoreSheet', 'finishMoreSheet', 'openMoreSheet', 'MoreDetailsSheet', 'Grip', 'PanelContent']) {
    if (!findMethod(ctx.ts, structNode, methodName)) {
      violations.push({ component: 'ReaderControlPanelHost', file, reason: `missing ${methodName} method` });
    }
  }
  const moreSheet = findMethod(ctx.ts, structNode, 'MoreDetailsSheet');
  if (!moreSheet || findComponentInvocations(ctx.ts, moreSheet, 'ReaderBottomSheet').length !== 1) {
    violations.push({ component: 'ReaderControlPanelHost', file, reason: 'MoreDetailsSheet must wire ReaderBottomSheet' });
  } else {
    const sheetProps = objectLiteralProps(ctx.ts, findComponentInvocations(ctx.ts, moreSheet, 'ReaderBottomSheet')[0].arguments[0]);
    if (!sheetProps.has('onRequestClose') || !sheetProps.has('onClosed')) {
      violations.push({ component: 'ReaderControlPanelHost', file, reason: 'MoreDetailsSheet ReaderBottomSheet must wire onRequestClose and onClosed' });
    }
  }
  const closeMore = findMethod(ctx.ts, structNode, 'closeMoreSheet');
  const dispatchesTtsStop = closeMore !== undefined && findDescendants(ctx.ts, closeMore, node => {
    if (!isCallTo(ctx.ts, node, 'onIntent', 'this') || node.arguments.length === 0) return false;
    const kindProp = objectLiteralProps(ctx.ts, node.arguments[0]).get('kind');
    return Boolean(kindProp && ctx.ts.isStringLiteralLike(kindProp) && kindProp.text === 'ttsAuditionStop');
  }).length > 0;
  if (!dispatchesTtsStop) {
    violations.push({ component: 'ReaderControlPanelHost', file, reason: 'closeMoreSheet must dispatch ttsAuditionStop when closing active tts editor' });
  }

  verifyExtractedHelperWiring(ctx, violations, {
    component: 'ReaderControlPanelHost',
    file,
    tree,
    helperFile: 'entry/src/main/ets/features/reading/presentation/ReaderControlMoreSheetState.ts',
    importSpecifier: '../presentation/ReaderControlMoreSheetState',
    checks: [
      {
        symbol: 'resolveMoreSheetClosePlan',
        scope: closeMore,
        message: 'closeMoreSheet must consume resolveMoreSheetClosePlan',
      },
      {
        symbol: 'resolveMoreSheetTemporaryLayerDispatch',
        scope: structNode,
        message: 'ReaderControlPanelHost must consume resolveMoreSheetTemporaryLayerDispatch',
      },
    ],
  });
}

function checkSyncSurface(ctx, violations) {
  const file = 'entry/src/main/ets/features/sync/ui/SyncSurface.ets';
  const tree = ctx.parse(file);
  const syncSurface = findOwner(ctx.ts, tree, 'SyncSurface');
  const syncPage = findOwner(ctx.ts, tree, 'SyncPage');
  if (!syncSurface || !syncPage) {
    violations.push({ component: 'SyncSurface', file, reason: 'missing SyncSurface or SyncPage struct' });
    return;
  }

  const buildMethod = findMethod(ctx.ts, syncPage, 'build');
  const contentMethod = findMethod(ctx.ts, syncPage, 'content');
  if (!buildMethod || !contentMethod) {
    violations.push({ component: 'SyncSurface', file, reason: 'SyncPage missing build() or content()' });
    return;
  }
  if (findComponentInvocations(ctx.ts, buildMethod, 'ReaderStandardPage').length !== 1) {
    violations.push({ component: 'SyncSurface', file, reason: 'SyncPage.build must render ReaderStandardPage' });
  }
  if (findComponentInvocations(ctx.ts, contentMethod, 'LocalRecoveryPanel').length !== 1) {
    violations.push({ component: 'SyncSurface', file, reason: 'SyncPage.content must wire LocalRecoveryPanel' });
  }
  const webdavPanels = findComponentInvocations(ctx.ts, contentMethod, 'ReaderWebDavLibraryPanel');
  if (webdavPanels.length !== 1) {
    violations.push({ component: 'SyncSurface', file, reason: 'SyncPage.content must wire ReaderWebDavLibraryPanel' });
  } else {
    const props = objectLiteralProps(ctx.ts, webdavPanels[0].arguments[0]);
    for (const key of ['isInputAllowed', 'onBusyChange', 'onConfigurationChanged', 'onRestoreStateChanged']) {
      if (!props.has(key)) {
        violations.push({ component: 'SyncSurface', file, reason: `ReaderWebDavLibraryPanel missing ${key} wiring` });
      }
    }
  }

  const historyLists = findComponentInvocations(ctx.ts, contentMethod, 'List');
  const hasBoundedList = historyLists.some(listNode => {
    const chain = componentChainCalls(ctx.ts, listNode);
    const hasConstraintMax = chain.some(c => c.name === 'constraintSize' && objectLiteralProps(ctx.ts, c.args[0]).has('maxHeight'));
    const hasNested = chain.some(c => c.name === 'nestedScroll');
    return hasConstraintMax && hasNested;
  });
  if (!hasBoundedList) {
    violations.push({ component: 'SyncSurface', file, reason: 'SyncPage history List must wire constraintSize({ maxHeight }) and nestedScroll' });
  }

  const wired = verifyExtractedHelperWiring(ctx, violations, {
    component: 'SyncSurface',
    file,
    tree,
    helperFile: 'entry/src/main/ets/features/sync/presentation/SyncHistoryBudget.ts',
    importSpecifier: '../presentation/SyncHistoryBudget',
    checks: [{
      symbol: 'resolveSyncHistoryListMaxHeight',
      scope: syncPage,
      message: 'SyncPage must resolve history List maxHeight via resolveSyncHistoryListMaxHeight',
    }],
  });
  if (wired) {
    for (const listNode of historyLists) {
      const constraintCall = componentChainCalls(ctx.ts, listNode).find(c => c.name === 'constraintSize');
      const maxHeightExpr = objectLiteralProps(ctx.ts, constraintCall?.args[0]).get('maxHeight');
      if (maxHeightExpr && ctx.ts.isNumericLiteral(maxHeightExpr)) {
        violations.push({ component: 'SyncSurface', file, reason: `SyncPage history List must not hardcode numeric maxHeight (${maxHeightExpr.text}) when SyncHistoryBudget exists` });
      }
    }
  }
}

function checkBookshelfScene(ctx, violations) {
  const file = 'entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets';
  const tree = ctx.parse(file);
  const scene = findOwner(ctx.ts, tree, 'BookshelfScene');
  const card = findOwner(ctx.ts, tree, 'BookshelfProjectionCard');
  const modeControls = findOwner(ctx.ts, tree, 'BookshelfModeControls');
  if (!scene || !card || !modeControls) {
    violations.push({ component: 'BookshelfScene', file, reason: 'missing BookshelfScene, BookshelfProjectionCard, or BookshelfModeControls struct' });
    return;
  }

  const iconButtons = findComponentInvocations(ctx.ts, tree, 'ReaderIconButton');
  const specIds = new Set(iconButtons.map(btn => {
    const specNode = objectLiteralProps(ctx.ts, btn.arguments[0]).get('specId');
    return specNode && ctx.ts.isStringLiteralLike(specNode) ? specNode.text : undefined;
  }).filter(Boolean));
  for (const requiredSpec of ['shelf-list-more', 'shelf-section', 'shelf-view-segment']) {
    if (!specIds.has(requiredSpec)) {
      violations.push({ component: 'BookshelfScene', file, reason: `BookshelfScene must wire ReaderIconButton(specId: '${requiredSpec}')` });
    }
  }

  const shelfContent = findMethod(ctx.ts, scene, 'shelfContent');
  const gatesShelfFilter = shelfContent !== undefined && findDescendants(ctx.ts, shelfContent, node =>
    isCallTo(ctx.ts, node, 'interactive', 'this') &&
    node.arguments.length === 1 &&
    ctx.ts.isPropertyAccessExpression(node.arguments[0]) &&
    node.arguments[0].expression.kind === ctx.ts.SyntaxKind.ThisKeyword &&
    node.arguments[0].name.text === 'navigation',
  ).length > 0;
  if (!gatesShelfFilter) {
    violations.push({ component: 'BookshelfScene', file, reason: 'BookshelfScene.shelfContent must gate toolbar/filter interactions on this.interactive(this.navigation)' });
  }
  const selectMode = findMethod(ctx.ts, modeControls, 'selectMode');
  if (!selectMode || !hasCallNamed(ctx.ts, selectMode, 'allowed', 'this')) {
    violations.push({ component: 'BookshelfScene', file, reason: 'BookshelfModeControls.selectMode must gate mode switch on this.allowed(generation)' });
  }

  verifyExtractedHelperWiring(ctx, violations, {
    component: 'BookshelfScene',
    file,
    tree,
    helperFile: 'entry/src/main/ets/features/bookshelf/presentation/BookshelfBadgeFormat.ts',
    importSpecifier: '../presentation/BookshelfBadgeFormat',
    checks: [{
      symbol: 'formatBookshelfUnreadBadge',
      scope: card,
      message: 'BookshelfProjectionCard must format unread badge via formatBookshelfUnreadBadge',
    }],
  });

  const resolversImports = extractImports(ctx.ts, tree).get('../../../ui/foundation/ReaderSurfaceResolvers') ?? [];
  if (resolversImports.includes('resolveAdjacentIconSegmentHitConstraints') &&
      !hasCallNamed(ctx.ts, modeControls, 'resolveAdjacentIconSegmentHitConstraints')) {
    violations.push({ component: 'BookshelfScene', file, reason: 'BookshelfModeControls imports resolveAdjacentIconSegmentHitConstraints but does not call it' });
  }
}

/**
 * Audit static AST consumption-boundary wiring for the six key UI hosts/controls.
 * Note: SDK AST checks verify static assembly and helper wiring only;
 * runtime behavior, rendered geometry, and native interaction are tested separately.
 */
export function auditUiConsumptionBoundaries(repoRoot) {
  const resolvedRoot = resolve(repoRoot);
  const { ts, parse } = createHarmonyEtsParser({ cwd: resolvedRoot });
  const ctx = {
    ts,
    exists: rel => existsSync(join(resolvedRoot, rel)),
    parse: rel => parse(rel, readFileSync(join(resolvedRoot, rel), 'utf8')),
  };
  const violations = [];
  checkReaderButton(ctx, violations);
  checkReaderBottomSheet(ctx, violations);
  checkReaderControlAutoPageContent(ctx, violations);
  checkReaderControlPanelHost(ctx, violations);
  checkSyncSurface(ctx, violations);
  checkBookshelfScene(ctx, violations);

  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    ok: violations.length === 0,
    scopeBoundary: UI_CONSUMPTION_SCOPE_BOUNDARY,
    checkedComponents: [
      'ReaderButton',
      'ReaderBottomSheet',
      'ReaderControlAutoPageContent',
      'ReaderControlPanelHost',
      'SyncSurface',
      'BookshelfScene',
    ],
    violations,
  };
}
