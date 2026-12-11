import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';

// The shipping SDK parses actual component assembly. Native scene checks own
// rendered bounds, material composition and pointer delivery.
const { ts, parse } = createHarmonyEtsParser({ cwd: fileURLToPath(new URL('../../', import.meta.url)) });

function descendants(root, matches) {
  const result = [];
  function visit(node) {
    if (matches(node)) result.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return result;
}

function one(items, description) {
  assert.equal(items.length, 1, description);
  return items[0];
}

function ownerDeclaration(tree, owner) {
  return one(tree.statements.filter(node => (ts.isClassDeclaration(node) || node.kind === ts.SyntaxKind.StructDeclaration) &&
    node.name?.text === owner), `${tree.fileName}.${owner}`);
}

function methodDeclaration(file, name, owner) {
  const declaration = ownerDeclaration(parse(`entry/src/main/ets/${file}`), owner);
  return one(declaration.members.filter(node => ts.isMethodDeclaration(node) && node.name.getText() === name),
    `${file}.${owner}.${name}`);
}

function method(file, name, owner = basename(file, '.ets')) {
  return methodDeclaration(file, name, owner).body;
}

function privateBuilder(file, name) {
  const declaration = methodDeclaration(file, name, basename(file, '.ets'));
  assert.ok(ts.getDecorators(declaration)?.some(node => ts.isIdentifier(node.expression) && node.expression.text === 'Builder'), name);
  assert.ok(ts.getModifiers(declaration)?.some(node => node.kind === ts.SyntaxKind.PrivateKeyword), name);
  return declaration.body;
}

function nativeModifierBody(tree, owner, parameters) {
  const declaration = ownerDeclaration(tree, owner);
  assert.ok(ts.getModifiers(declaration)?.some(node => node.kind === ts.SyntaxKind.ExportKeyword), owner);
  const constructor = one(declaration.members.filter(ts.isConstructorDeclaration), `${owner} constructor`);
  assert.deepEqual(constructor.parameters.map(parameter => parameter.name.getText()), parameters);
  assert.equal(constructor.body.statements.length, parameters.length);
  for (const [index, statement] of constructor.body.statements.entries()) {
    assert.ok(ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression));
    const assignment = statement.expression;
    assert.equal(assignment.operatorToken.kind, ts.SyntaxKind.EqualsToken);
    assert.equal(assignment.left.getText(), `this.${parameters[index]}`);
    assert.equal(assignment.right.getText(), parameters[index]);
  }
  return one(declaration.members.filter(node => ts.isMethodDeclaration(node) && node.name.getText() === 'applyNormalAttribute'),
    `${owner} native attributes`).body;
}

function components(scope, name) {
  return descendants(scope, node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    ts.isIdentifier(node.expression) && node.expression.text === name);
}

function component(scope, name) {
  return one(components(scope, name), name);
}

function property(object, name) {
  assert.ok(ts.isObjectLiteralExpression(object), name);
  return one(object.properties.filter(node => ts.isPropertyAssignment(node) && node.name.getText() === name),
    name).initializer;
}

function expectCall(node, name, receiver) {
  assert.ok(ts.isCallExpression(node), name);
  if (receiver === undefined) {
    assert.ok(ts.isIdentifier(node.expression), name);
    assert.equal(node.expression.text, name);
  } else {
    assert.ok(ts.isPropertyAccessExpression(node.expression), name);
    assert.equal(node.expression.expression.getText(), receiver);
    assert.equal(node.expression.name.text, name);
  }
  return node.arguments;
}

function expectBuilder(options, slot, name) {
  const callback = property(options, slot);
  assert.ok(ts.isArrowFunction(callback), slot);
  expectCall(one(callback.body.statements, slot).expression, name, 'this');
}

function modifier(componentNode, name) {
  let current = componentNode;
  while (current.parent && ts.isPropertyAccessExpression(current.parent) &&
    current.parent.expression === current && ts.isCallExpression(current.parent.parent) &&
    current.parent.parent.expression === current.parent) {
    const member = current.parent;
    current = member.parent;
    if (member.name.text === name) return current.arguments;
  }
  assert.fail(`${componentNode.expression.getText()} must own ${name}`);
}

function expectPlacement(options, edgeName, topInset) {
  const edgeArguments = expectCall(property(options, 'right'), edgeName, 'this');
  const top = property(options, 'top');
  if (topInset === undefined) {
    assert.equal(top.getText(), 'READER_PRIMARY_ACTION_TOP_GAP_VP');
  } else {
    assert.ok(ts.isBinaryExpression(top));
    expectCall(top.left, topInset, 'this');
    assert.equal(top.operatorToken.kind, ts.SyntaxKind.PlusToken);
    assert.equal(top.right.getText(), 'READER_PRIMARY_ACTION_TOP_GAP_VP');
  }
  return edgeArguments;
}

test('Discover binds the immersive veil to its scroll host and keeps refresh separately interactive', () => {
  const file = 'features/discover/ui/DiscoverPage.ets';
  const shell = component(method(file, 'build'), 'MainTabShell').arguments[0];
  expectBuilder(shell, 'content', 'discoverBody');
  expectBuilder(shell, 'overlayContent', 'nativeRefreshOverlay');

  const content = component(method(file, 'discoverBody'), 'ReaderImmersiveTopContent').arguments[0];
  expectCall(property(content, 'safeTop'), 'safeTop', 'this');
  assert.equal(property(content, 'progress').getText(), 'this.topFadeProgress');
  expectCall(property(content, 'effects'), 'isReaderRealtimeBlurEnabled');
  expectBuilder(content, 'content', 'discoverContent');

  const list = component(method(file, 'discoverContent'), 'List');
  const [start] = modifier(list, 'contentStartOffset');
  assert.ok(ts.isConditionalExpression(start));
  expectCall(start.condition, 'nativeChrome', 'this');
  expectCall(start.whenTrue, 'safeTop', 'this');
  assert.equal(start.whenFalse.getText(), 'this.pageGeometry().content.startInset');
  const [contentPadding] = modifier(list, 'padding');
  assert.equal(property(contentPadding, 'left').getText(), 'this.contentFrame().left');
  assert.equal(property(contentPadding, 'right').getText(), 'this.contentFrame().right');
  expectCall(modifier(list, 'maintainVisibleContentPosition')[0], 'nativeChrome', 'this');
  const [onScroll] = modifier(list, 'onDidScroll');
  assert.ok(ts.isArrowFunction(onScroll));
  expectCall(onScroll.body, 'updateTopFadeProgress', 'this');

  const reserve = property(component(list.body, 'ReaderTabLargeTitle').arguments[0], 'trailingReserve');
  assert.ok(ts.isBinaryExpression(reserve));
  assert.equal(reserve.left.getText(), '48');
  assert.equal(reserve.operatorToken.kind, ts.SyntaxKind.PlusToken);
  const [minimum, extra] = expectCall(reserve.right, 'max', 'Math');
  assert.equal(minimum.getText(), '0');
  assert.ok(ts.isBinaryExpression(extra) && ts.isBinaryExpression(extra.left));
  assert.equal(expectCall(extra.left.left, 'refreshRightInset', 'this')[0].getText(), 'this.readerWindowMetricsRevision');
  assert.equal(extra.left.operatorToken.kind, ts.SyntaxKind.PlusToken);
  assert.equal(extra.left.right.getText(), 'READER_FLOATING_ACTION_DISC_MARGIN_VP');
  assert.equal(extra.operatorToken.kind, ts.SyntaxKind.MinusToken);
  assert.equal(extra.right.getText(), 'this.contentFrame().right');

  const refresh = component(method(file, 'nativeRefreshOverlay'), 'Stack');
  assert.equal(property(refresh.arguments[0], 'alignContent').getText(), 'Alignment.TopEnd');
  component(refresh.body, 'ReaderFloatingGlassButton');
  const [revision] = expectPlacement(modifier(refresh, 'padding')[0], 'refreshRightInset', 'safeTop');
  assert.equal(revision.getText(), 'this.readerWindowMetricsRevision');
  assert.equal(modifier(refresh, 'hitTestBehavior')[0].getText(), 'HitTestMode.Transparent');
  expectCall(modifier(refresh, 'responseRegion')[0], 'readerLayoutCarrierResponseRegion');
});

test('Bookshelf mounts immersive content around its scrolling title and reserves both floating action cells', () => {
  const file = 'features/bookshelf/ui/BookshelfScene.ets';
  const shell = component(method(file, 'build'), 'MainTabShell').arguments[0];
  expectBuilder(shell, 'content', 'shelfBody');
  const shelf = privateBuilder(file, 'shelfBody');
  const immersive = component(shelf, 'ReaderImmersiveTopContent');
  assert.equal(shelf.statements[0].expression, immersive, 'The shelf builder mounts the shared carrier directly');
  const content = immersive.arguments[0];
  expectCall(property(content, 'immersiveEnabled'), 'immersiveTop', 'this');
  expectCall(property(content, 'safeTop'), 'safeTop', 'this');
  assert.equal(property(content, 'progress').getText(), 'this.topFadeProgress');
  expectCall(property(content, 'effects'), 'isReaderRealtimeBlurEnabled');
  expectBuilder(content, 'content', 'shelfContent');

  const list = component(method(file, 'shelfContent'), 'List');
  const title = component(list.body, 'ReaderTabLargeTitle').arguments[0];
  assert.equal(property(title, 'title').text, '书架');
  expectCall(property(title, 'trailingReserve'), 'titleTrailingReserve', 'this');
  const budget = method(file, 'titleTrailingReserve');
  assert.ok(budget.statements.some(node => ts.isExpressionStatement(node) && node.expression.getText() === 'this.metricsRevision'));
  const { expression: reserve } = one(budget.statements.filter(ts.isReturnStatement), 'title reserve');
  assert.ok(ts.isBinaryExpression(reserve));
  assert.equal(reserve.left.getText(), '94');
  assert.equal(reserve.operatorToken.kind, ts.SyntaxKind.PlusToken);
  const [minimum, extra] = expectCall(reserve.right, 'max', 'Math');
  assert.equal(minimum.getText(), '0');
  assert.ok(ts.isBinaryExpression(extra));
  expectCall(expectCall(extra.left, 'readerInteractiveSafeRight')[0], 'readerWindowMetrics');
  assert.equal(extra.operatorToken.kind, ts.SyntaxKind.MinusToken);
  assert.equal(extra.right.getText(), 'TOK_SPACE_MD');
});

test('the shared immersive chrome blurs only the scroll carrier and leaves its veil noninteractive', () => {
  const file = 'ui/layout/ReaderImmersiveTopVeil.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const attributes = one(tree.statements.filter(node => ts.isImportDeclaration(node) &&
    node.moduleSpecifier.text === './ReaderPageNativeAttributes'), 'native attribute imports');
  const imported = attributes.importClause?.namedBindings?.elements.map(item => item.name.text);
  for (const name of ['ReaderTopBlurModifier', 'ReaderTopBlurAttachment']) assert.ok(imported?.includes(name));
  const owner = 'ReaderImmersiveTopContent';
  const attachment = one(ownerDeclaration(tree, owner).members.filter(node => ts.isPropertyDeclaration(node) &&
    node.name.getText() === 'blurAttachment'), 'one retained blur attachment field');
  const flags = ts.getModifiers(attachment).map(modifier => modifier.kind);
  assert.ok(flags.includes(ts.SyntaxKind.PrivateKeyword) && flags.includes(ts.SyntaxKind.ReadonlyKeyword));
  assert.ok(!flags.includes(ts.SyntaxKind.StaticKeyword));
  assert.equal(attachment.type?.getText(), 'ReaderTopBlurAttachment');
  assert.ok(attachment.initializer && ts.isNewExpression(attachment.initializer));
  assert.equal(attachment.initializer.expression.getText(), 'ReaderTopBlurAttachment');

  const build = method(file, 'build', owner);
  const [root, scroll] = components(build, 'Stack');
  assert.equal(components(build, 'Stack').length, 2);
  assert.equal(component(root.body, 'Stack'), scroll);
  for (const stack of [root, scroll]) {
    assert.equal(property(stack.arguments[0], 'alignContent').getText(), 'Alignment.TopStart');
    assert.equal(modifier(stack, 'width')[0].text, '100%');
    assert.equal(modifier(stack, 'height')[0].text, '100%');
  }
  expectCall(one(scroll.body.statements, 'scroll content call').expression, 'content', 'this');
  assert.equal(descendants(build, node => ts.isCallExpression(node) && node.expression.getText() === 'this.content').length, 1);
  const [blur] = modifier(scroll, 'attributeModifier');
  assert.ok(ts.isNewExpression(blur));
  assert.equal(blur.expression.getText(), 'ReaderTopBlurModifier');
  expectCall(blur.arguments[0], 'gradientBlurSpec', 'this');
  assert.equal(blur.arguments[1].getText(), 'this.blurAttachment');
  assert.equal(descendants(build, node => ts.isNewExpression(node) &&
    node.expression.getText() === 'ReaderTopBlurModifier').length, 1);

  const shown = one(root.body.statements.filter(ts.isIfStatement), 'veil visibility');
  assert.equal(shown.expression.getText(), 'this.immersiveEnabled && this.progress > 0');
  const veil = component(shown.thenStatement, 'Blank');
  assert.equal(components(scroll.body, 'Blank').length, 0);
  const [gradient] = modifier(veil, 'linearGradient');
  expectCall(property(gradient, 'colors'), 'readerTopPaperVeilStops');
  assert.equal(modifier(veil, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
  assert.equal(modifier(veil, 'accessibilityLevel')[0].text, 'no');
});

test('native gradient blur applies active values and clears only an attached filter', () => {
  const file = 'ui/layout/ReaderPageNativeAttributes.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const attachment = ownerDeclaration(tree, 'ReaderTopBlurAttachment');
  assert.ok(ts.getModifiers(attachment)?.some(node => node.kind === ts.SyntaxKind.ExportKeyword));
  assert.ok(!attachment.members.some(ts.isConstructorDeclaration), 'The attachment uses its initial field value on mount');
  const initial = one(attachment.members.filter(node => ts.isPropertyDeclaration(node) && node.name.getText() === 'attached'),
    'initial attachment state');
  assert.equal(initial.initializer?.kind, ts.SyntaxKind.FalseKeyword);

  const body = nativeModifierBody(tree, 'ReaderTopBlurModifier', ['blur', 'attachment']);
  const active = one(body.statements, 'blur update');
  assert.ok(ts.isIfStatement(active) && ts.isIfStatement(active.elseStatement));
  assert.equal(active.expression.getText(), 'this.blur !== undefined');
  assert.equal(active.elseStatement.expression.getText(), 'this.attachment.attached');
  assert.equal(active.elseStatement.elseStatement, undefined);
  for (const [branch, args, state] of [
    [active.thenStatement, ['this.blur.radius', 'this.blur.options'], 'true'],
    [active.elseStatement.thenStatement, ['undefined', 'undefined'], 'false'],
  ]) {
    assert.ok(ts.isBlock(branch));
    assert.equal(branch.statements.length, 2);
    const [effect, update] = branch.statements;
    assert.deepEqual(expectCall(effect.expression, 'linearGradientBlur', 'instance').map(node => node.getText()), args);
    assert.ok(ts.isBinaryExpression(update.expression));
    assert.equal(update.expression.operatorToken.kind, ts.SyntaxKind.EqualsToken);
    assert.equal(update.expression.left.getText(), 'this.attachment.attached');
    assert.equal(update.expression.right.getText(), state);
  }
});

test('native header color is applied with system adaptation disabled only for an active effect', () => {
  const file = 'ui/layout/ReaderPageNativeAttributes.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const body = nativeModifierBody(tree, 'ReaderBackgroundEffectModifier', ['background', 'effect']);
  const effect = one(body.statements, 'background modifier');
  assert.ok(ts.isIfStatement(effect) && ts.isBlock(effect.thenStatement) && ts.isBlock(effect.elseStatement));
  assert.equal(effect.expression.getText(), 'this.effect === undefined');
  for (const [branch, expected] of [
    [effect.thenStatement, ['undefined']],
    [effect.elseStatement, ['this.effect', 'READER_EFFECT_SYS_OPTIONS']],
  ]) {
    const call = one(branch.statements, 'background effect setter').expression;
    assert.ok(ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression));
    assert.equal(call.expression.name.text, 'backgroundEffect');
    assert.deepEqual(call.arguments.map(node => node.getText()), expected);
    const color = expectCall(call.expression.expression, 'backgroundColor', 'instance');
    assert.deepEqual(color.map(node => node.getText()), ['this.background']);
  }
  const options = one(descendants(tree, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'READER_EFFECT_SYS_OPTIONS'), 'system adaptation options');
  assert.equal(property(options.initializer, 'disableSystemAdaptation').kind, ts.SyntaxKind.TrueKeyword);
});

test('root and fallback chrome apply the shared placement budget to the action rows', () => {
  const file = 'app/navigation/ReaderRouteStackSurface.ets';
  for (const name of ['hdsNavigation', 'standardNavigation', 'rootContent']) privateBuilder(file, name);
  const root = component(privateBuilder(file, 'hdsTitleBarStack'), 'Stack');
  assert.equal(property(root.arguments[0], 'alignContent').getText(), 'Alignment.TopEnd');
  assert.equal(modifier(root, 'width')[0].text, '100%');
  assert.equal(modifier(root, 'height')[0].getText(), 'READER_TOP_BAR_HEIGHT_VP');
  assert.equal(modifier(root, 'hitTestBehavior')[0].getText(), 'HitTestMode.Transparent');
  expectCall(one(root.body.statements, 'root action builder').expression, 'titleBarMenus', 'this');

  const rows = components(method('pages/Index.ets', 'rootTitleBarMenus'), 'Row');
  assert.equal(rows.length, 2);
  for (const row of rows) expectPlacement(modifier(row, 'margin')[0], 'primaryActionRightInset');

  const floating = component(method('features/search/ui/ReaderLibrarySearchSurface.ets', 'floatingIdleActions'), 'Stack');
  assert.equal(property(floating.arguments[0], 'alignContent').getText(), 'Alignment.TopEnd');
  const actions = component(floating.body, 'Row');
  assert.equal(property(actions.arguments[0], 'space').getText(), '2');
  expectPlacement(modifier(actions, 'margin')[0], 'floatingActionRightInset', 'topInset');
  assert.equal(components(actions.body, 'ReaderFloatingGlassButton').length, 2);

  const bar = component(method('ui/controls/ReaderFloatingGlassButton.ets', 'build'), 'Button');
  assert.equal(modifier(bar, 'margin')[0].getText(), 'READER_FLOATING_ACTION_DISC_MARGIN_VP');
});

test('Settings passes the shared footer reservation to the actual scroll content', () => {
  const file = 'features/settings/ui/SettingsPage.ets';
  const footer = method(file, 'homeContentEndInset');
  const insetCall = one(descendants(footer, node => ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) && node.expression.text === 'readerStandardPageContentEndInset'), 'footer inset');
  assert.equal(insetCall.arguments[0].text, 'settingsHome');
  assert.equal(insetCall.arguments[2].getText(), 'this.sharedBottomNavigationHeight');

  const scene = method(file, 'scene');
  const page = one(components(scene, 'ReaderStandardPage').filter(node => node.arguments[0].properties.some(
    node => ts.isPropertyAssignment(node) && node.name.getText() === 'contentEndInset')), 'Settings home content');
  expectCall(property(page.arguments[0], 'contentEndInset'), 'homeContentEndInset', 'this');
  const auditDock = property(page.arguments[0], 'auditFooterDock');
  assert.ok(ts.isPrefixUnaryExpression(auditDock) && auditDock.operator === ts.SyntaxKind.ExclamationToken);
  expectCall(auditDock.operand, 'reservesHomeBottomNavigation', 'this');
  const settings = parse(`entry/src/main/ets/${file}`);
  assert.deepEqual(descendants(settings, node => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'height' && node.arguments[0]?.getText() === 'this.sharedBottomNavigationHeight'), []);

  const scroll = component(method('ui/layout/ReaderPageScrollHost.ets', 'build'), 'Scroll');
  const column = component(scroll.body, 'Column');
  const [padding] = modifier(column, 'padding');
  assert.equal(expectCall(property(padding, 'top'), 'readerScrollTopPadding')[0].getText(), 'this.layout');
  assert.equal(expectCall(property(padding, 'bottom'), 'readerScrollBottomPadding')[0].getText(), 'this.layout');
});
