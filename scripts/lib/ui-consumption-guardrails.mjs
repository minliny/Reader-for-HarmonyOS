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

function accessesRawNativeSheetMaterial(ts, methodNode) {
  const aliases = new Set();
  for (const decl of findDescendants(ts, methodNode, node =>
    ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
    isCallTo(ts, node.initializer, 'nativeSheetMaterial', 'this'))) {
    aliases.add(decl.name.text);
  }
  return findDescendants(ts, methodNode, node => {
    if (!ts.isPropertyAccessExpression(node) || node.name.text !== 'native') return false;
    const recv = node.expression;
    if (isCallTo(ts, recv, 'nativeSheetMaterial', 'this')) return true;
    return ts.isIdentifier(recv) && aliases.has(recv.text);
  }).length > 0;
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

  const wired = verifyExtractedHelperWiring(ctx, violations, {
    component: 'ReaderBottomSheet',
    file,
    tree,
    helperFile: 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts',
    importSpecifier: '../../common/ReaderBottomSheetFallback',
    checks: [{
      symbol: 'resolveReaderNativeSheetFallbackDecision',
      scope: nativeSheetOptions,
      message: 'nativeSheetOptions must resolve effective material via resolveReaderNativeSheetFallbackDecision',
    }],
  });
  if (wired && accessesRawNativeSheetMaterial(ctx.ts, buildChromeStyle)) {
    violations.push({
      component: 'ReaderBottomSheet',
      file,
      reason: 'buildChromeStyle() still reads raw nativeSheetMaterial().native instead of the effective fallback material used by nativeSheetOptions()',
    });
  }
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
