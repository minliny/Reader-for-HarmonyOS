import assert from 'node:assert/strict';
import { globSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';
import { assertNoWiderSessionTypes } from './reader-session-context-gate.mjs';

// The shipping SDK parses actual component assembly. Native scene checks own
// rendered bounds, material composition and pointer delivery.
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const { ts, parse } = createHarmonyEtsParser({ cwd: repoRoot });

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

test('dialog card shields inside taps and leaves its Scroll ancestor in hit testing', () => {
  const viewport = method('ui/surfaces/ReaderDialogViewport.ets', 'build');
  const scroll = component(viewport, 'Scroll');
  const card = component(scroll.body, 'Stack');
  assert.equal(descendants(viewport, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'hitTestBehavior' &&
    node.arguments[0]?.getText() === 'HitTestMode.BLOCK_HIERARCHY').length, 0,
  'card taps must leave the native Scroll eligible for a pan');
  expectCall(modifier(card, 'gesture')[0], 'TapGesture');
});

test('dialog host intercepts the backdrop and only dismisses when allowed', () => {
  const [host] = components(method('ui/surfaces/ReaderDialogHost.ets', 'build'), 'Stack');
  const backdrop = component(host.body, 'Stack');
  const viewport = component(host.body, 'ReaderDialogViewport');
  assert.equal(modifier(viewport, 'hitTestBehavior')[0].getText(), 'HitTestMode.Transparent');
  assert.equal(modifier(host, 'hitTestBehavior')[0].getText(), 'this.hitTest');
  assert.throws(() => modifier(backdrop, 'onClick'), /Stack must own onClick/);
  const action = modifier(host, 'gesture')[0];
  assert.ok(ts.isPropertyAccessExpression(action.expression));
  expectCall(action.expression.expression, 'TapGesture');
  assert.equal(action.expression.name.text, 'onAction');
  const guard = one(action.arguments[0].body.statements, 'backdrop dismissal guard');
  assert.ok(ts.isIfStatement(guard));
  assert.equal(guard.expression.getText(), 'this.dismissible');
  expectCall(guard.thenStatement.expression, 'onDismiss', 'this');
});

test('bookshelf group sheet hosts the transient mutation failure notice', () => {
  const group = method('features/bookshelf/ui/BookshelfDialogs.ets', 'build', 'BookshelfGroupDialogCard');
  const sheet = component(group, 'ReaderBottomSheet');
  assert.equal(property(sheet.arguments[0], 'hostTransientToast').kind, ts.SyntaxKind.TrueKeyword);
});

test('source and shelf batch icons dispatch exit and all-selection through their live callbacks', () => {
  const classicActions = (owner, page) => {
    const render = property(page, 'trailing');
    const call = one(render.body.statements, 'classic trailing slot').expression;
    const builder = one(owner.members.filter(node => ts.isMethodDeclaration(node) &&
      `this.${node.name.getText()}` === call.expression.getText()), 'classic trailing builder');
    const group = component(builder, 'ReaderSecondaryActionGroup').arguments[0];
    assert.equal(property(group, 'nativeTitle').kind, ts.SyntaxKind.FalseKeyword);
    return property(group, 'actions').getText();
  };
  const sourceFile = 'features/source/ui/SourceJourneyPageChrome.ets';
  const sourcePage = component(method(sourceFile, 'page'), 'PageBackBar').arguments[0];
  const sourceExit = property(sourcePage, 'onBack');
  assert.match(property(sourcePage, 'backSymbol').getText(), /'close'/);
  assert.equal(descendants(sourceExit, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onBatchCancel').length, 1);
  const sourceOwner = ownerDeclaration(parse(`entry/src/main/ets/${sourceFile}`), 'SourceJourneyPageChrome');
  const sourceActionsCall = property(sourcePage, 'secondaryActions');
  const sourceActions = sourceOwner.members.find(node =>
    ts.isMethodDeclaration(node) && `this.${node.name.getText()}` === sourceActionsCall.expression.getText());
  assert.ok(sourceActions);
  assert.equal(classicActions(sourceOwner, sourcePage), sourceActionsCall.getText());
  const sourceAll = one(descendants(sourceActions, node => ts.isObjectLiteralExpression(node) &&
    node.properties.some(item => ts.isPropertyAssignment(item) && item.initializer.getText() === "'reader-source-batch-all'")),
  'source select-all action');
  assert.match(property(sourceAll, 'symbol').getText(), /'minus' : 'check'/);
  assert.equal(descendants(property(sourceAll, 'onAction'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onBatchToggleAll').length, 1);

  const shelfFile = 'features/bookshelf/ui/BookshelfSecondary.ets';
  const selection = ownerDeclaration(parse(`entry/src/main/ets/${shelfFile}`), 'BookshelfMultiSelectPage');
  const shelfPage = component(selection, 'PageBackBar').arguments[0];
  assert.equal(property(shelfPage, 'backSymbol').getText(), "'close'");
  const localMethod = call => {
    assert.ok(ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression));
    assert.equal(call.expression.expression.getText(), 'this');
    return one(selection.members.filter(node =>
      ts.isMethodDeclaration(node) && node.name.getText() === call.expression.name.getText()), call.expression.getText());
  };
  const shelfExit = localMethod(property(shelfPage, 'onBack').body);
  assert.equal(descendants(shelfExit, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onCancel').length, 1);
  const shelfActions = localMethod(property(shelfPage, 'secondaryActions'));
  assert.equal(classicActions(selection, shelfPage), property(shelfPage, 'secondaryActions').getText());
  const shelfAll = one(descendants(shelfActions, ts.isObjectLiteralExpression), 'shelf select-all action');
  assert.match(property(shelfAll, 'symbol').getText(), /'minus' : 'check'/);
  const toggle = localMethod(property(shelfAll, 'onAction').body);
  const methods = descendants(toggle, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && node.expression.expression.getText() === 'this');
  assert.ok(methods.some(call => descendants(localMethod(call), node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText() === 'this.selected').length > 0),
  'shelf select-all must call the shared selection state writer');
});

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
  assert.equal(shown.expression.getText(), 'this.immersiveEnabled && this.progress > 0 && (!this.translucentVeil || this.effects)');
  const veil = component(shown.thenStatement, 'Blank');
  assert.equal(components(scroll.body, 'Blank').length, 0);
  const [gradient] = modifier(veil, 'linearGradient');
  expectCall(property(gradient, 'colors'), 'readerTopPaperVeilStops');
  assert.equal(modifier(veil, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
  assert.equal(modifier(veil, 'accessibilityLevel')[0].text, 'no');
  const spec = method(file, 'gradientBlurSpec', owner);
  const specReturn = one(spec.statements.filter(ts.isReturnStatement), 'gradient blur return');
  assert.ok(ts.isConditionalExpression(specReturn.expression));
  assert.equal(expectCall(specReturn.expression.whenTrue, 'readerTopGradientBlurOptions')[5]?.getText(), 'this.bottomBlurBand');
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

test('native book search pairs the standalone glass back action with a card editor', () => {
  const bar = privateBuilder('features/search/ui/ReaderLibrarySearchSurface.ets', 'searchBarContent');
  const back = one(bar.statements.filter(ts.isIfStatement), 'native and classic search actions');
  expectCall(back.expression, 'nativeChrome', 'this');
  const options = component(back.thenStatement, 'ReaderFloatingGlassButton').arguments[0];
  assert.equal(property(options, 'identity').text, 'reader-library-search-back');
  assert.equal(options.properties.some(node => node.name?.text === 'inNativeTitleBar'), false);
  assert.equal(modifier(component(back.elseStatement, 'Button'), 'id')[0].text, property(options, 'identity').text);
  const field = component(bar, 'ReaderSearchField').arguments[0];
  assert.equal(property(field, 'variant').text, 'bookPanel');
  const role = property(field, 'surfaceRole');
  assert.ok(ts.isConditionalExpression(role));
  expectCall(role.condition, 'nativeChrome', 'this');
  assert.deepEqual([role.whenTrue.text, role.whenFalse.text], ['card', '']);

  const file = 'ui/controls/ReaderSearchField.ets';
  const editor = component(privateBuilder(file, 'bookEditorLane'), 'Row');
  const [leading, input] = editor.body.statements;
  expectCall(leading.expression, 'magnifier', 'this');
  component(input, 'TextInput');
  const owner = ownerDeclaration(parse(`entry/src/main/ets/${file}`), 'ReaderSearchField');
  const focus = one(owner.members.filter(node => node.name?.text === 'bookInputFocused'), 'focus state');
  assert.ok(ts.getDecorators(focus)?.some(node => node.expression.getText() === 'State'));
});

test('the search stop capsule leads with a decorative native spinner that respects reduced motion and backgrounding', () => {
  const file = 'features/search/ui/LibrarySearchSubmitButton.ets';
  const button = component(method(file, 'build'), 'Button');
  const row = component(button.body, 'Row');
  const [running] = row.body.statements;
  assert.ok(ts.isIfStatement(running));
  expectCall(running.expression, 'isRunning', 'this');
  const spinner = component(running.thenStatement, 'LoadingProgress');
  for (const size of ['width', 'height']) assert.equal(modifier(spinner, size)[0].text, '18');
  assert.equal(expectCall(modifier(spinner, 'color')[0], 'readerAppColor')[0].text, 'TOK_PRIMARY_DARK');
  assert.equal(modifier(spinner, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
  assert.equal(modifier(spinner, 'accessibilityLevel')[0].text, 'no');
  const [active] = modifier(spinner, 'enableLoading');
  assert.ok(ts.isBinaryExpression(active) && active.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken);
  assert.equal(active.left.getText(), 'this.foreground');
  assert.ok(ts.isPrefixUnaryExpression(active.right) && active.right.operator === ts.SyntaxKind.ExclamationToken);
  assert.equal(active.right.operand.getText(), 'this.reduceMotion');
});

test('the search submit touch handler skips pointer moves before reading action state', () => {
  const button = component(method('features/search/ui/LibrarySearchSubmitButton.ets', 'build'), 'Button');
  const [touch] = modifier(button, 'onTouch');
  const [move] = touch.body.statements;
  assert.ok(ts.isIfStatement(move) && ts.isReturnStatement(move.thenStatement));
  assert.equal(move.thenStatement.expression, undefined);
  assert.ok(ts.isBinaryExpression(move.expression) && move.expression.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken);
  assert.equal(move.expression.left.getText(), touch.parameters[0].name.getText() + '.type');
  assert.equal(move.expression.right.getText(), 'TouchType.Move');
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

test('all narrow secondary headers consume the destination binding without local paint policy', () => {
  const screens = [
    'features/reading/ui/LocalBookDetail.ets',
    'features/reading/ui/ReaderFullDirectory.ets',
    'features/settings/ui/SettingsPage.ets',
    'features/bookshelf/ui/BookshelfSecondary.ets',
    'features/settings/ui/RulesManagementPage.ets',
    'features/sync/ui/SyncSurface.ets',
    'features/sync/ui/ReaderWebDavConfigPage.ets',
    'features/downloads/ui/SharedDownloadScene.ets',
    'features/source/ui/SourceJourneyPageChrome.ets',
  ];
  for (const screen of screens) {
    const tree = parse(`entry/src/main/ets/${screen}`);
    const bars = components(tree, 'PageBackBar');
    assert.ok(bars.length > 0, screen);
    for (const bar of bars) {
      const options = bar.arguments[0];
      assert.ok(ts.isObjectLiteralExpression(options), screen);
      const declared = options.properties.map(node => node.name?.getText());
      assert.ok(declared.includes('secondaryChrome'), screen);
      assert.ok(!declared.includes('material') && !declared.includes('elevation'), screen);
    }
  }
});

test('the secondary native title bar keeps equally sized sides and puts icon controls inside the material scope', () => {
  const file = 'ui/chrome/ReaderSecondaryChrome.ets';
  const title = 'ReaderSecondaryTitleBar';
  const [bar] = components(method(file, 'build', title), 'Row');
  const [leading, caption, trailing] = bar.body.statements;
  const slots = [component(leading, 'Row'), component(trailing, 'Row')];
  assert.equal(bar.body.statements.length, 3);
  const captionColumn = one(components(caption, 'Column').filter(node =>
    node.body?.statements.some(ts.isIfStatement)), 'caption column');
  const inline = one(captionColumn.body.statements, 'large caption placement');
  assert.ok(ts.isIfStatement(inline));
  expectCall(inline.expression, 'inlineSubtitle', 'this');
  const captionRow = component(inline.thenStatement, 'Row');
  const captions = components(captionRow.body, 'Column');
  assert.deepEqual(captions.map(column => one(column.body.statements, 'one caption').expression.getText()), [
    'this.titleCaption()', 'this.subtitleCaption()',
  ]);
  for (const column of captions) assert.equal(modifier(column, 'layoutWeight')[0].text, '1');
  const captionBudget = one(method(file, 'inlineSubtitle', title).statements.filter(node =>
    ts.isReturnStatement(node) && node.expression.kind !== ts.SyntaxKind.FalseKeyword), 'measured caption fit');
  const sizes = descendants(captionBudget, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'measureActionLabel');
  assert.deepEqual(sizes.map(call => call.arguments.map(node => node.getText())), [
    ['context', 'title', '18', 'undefined', 'FontWeight.Medium'], ['context', 'subtitle', '11'],
  ]);
  assert.equal(captionBudget.expression.right.getText(), 'CIRCULAR_SLOT_VP');
  const heading = component(method(file, 'titleCaption', title), 'Text');
  assert.equal(modifier(heading, 'fontWeight')[0].getText(), sizes[0].arguments[4].getText());
  for (const slot of slots) {
    expectCall(modifier(slot, 'width')[0], 'sideWidth', 'this');
    const group = component(slot.body, 'ReaderSecondaryActionGroup').arguments[0];
    expectCall(property(group, 'active'), 'controlsEnabled', 'this');
  }
  assert.equal(modifier(bar, 'accessibilityLevel')[0].getText(), "this.controlsEnabled() ? 'auto' : 'no-hide-descendants'");
  const interactive = one(method(file, 'controlsEnabled', title).statements, 'modal-covered title controls');
  assert.ok(ts.isReturnStatement(interactive));
  assert.equal(interactive.expression.getText(), 'this.actionEnabled && this.chrome.header?.covered !== true');
  assert.deepEqual(slots.map(slot => modifier(slot, 'justifyContent')[0].getText()), [
    'FlexAlign.Start', 'FlexAlign.End',
  ]);
  const actions = method(file, 'build', 'ReaderSecondaryTitleAction');
  const icon = component(actions, 'ReaderFloatingGlassButton').arguments[0];
  assert.equal(property(icon, 'inNativeTitleBar').getText(), 'this.nativeTitle');
  const textAction = one(descendants(actions, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.nativeTitle'), 'native text action choice');
  expectCall(one(textAction.thenStatement.statements, 'native text action').expression, 'nativeLabelAction', 'this');
  expectCall(one(textAction.elseStatement.statements, 'classic text action').expression, 'classicLabelAction', 'this');
});

test('native secondary text capsules share the disc height, touch target and floating glass paint', () => {
  const file = 'ui/chrome/ReaderSecondaryChrome.ets';
  const owner = 'ReaderSecondaryTitleAction';
  const label = component(method(file, 'nativeLabelAction', owner), 'Button');
  assert.equal(property(label.arguments[0], 'type').getText(), 'ButtonType.Capsule');
  assert.equal(modifier(label, 'height')[0].getText(), 'READER_CIRCULAR_ACTION_DISC_VP');
  assert.equal(modifier(label, 'margin')[0].getText(), 'READER_FLOATING_ACTION_DISC_MARGIN_VP');
  assert.equal(modifier(label, 'clip')[0].kind, ts.SyntaxKind.FalseKeyword);
  const [region] = modifier(label, 'responseRegion');
  assert.equal(property(region, 'x').getText(), 'READER_CIRCULAR_ACTION_TARGET_OFFSET_VP');
  assert.equal(property(region, 'y').getText(), 'READER_CIRCULAR_ACTION_TARGET_OFFSET_VP');
  expectCall(property(region, 'width'), 'actionWidth', 'this');
  assert.equal(property(region, 'height').getText(), 'READER_CIRCULAR_ACTION_TARGET_VP');
  const [width] = modifier(label, 'width');
  assert.ok(ts.isBinaryExpression(width) && width.operatorToken.kind === ts.SyntaxKind.MinusToken);
  expectCall(width.left, 'actionWidth', 'this');
  assert.equal(width.right.getText(), '2 * READER_FLOATING_ACTION_DISC_MARGIN_VP');

  const [paint] = modifier(label, 'attributeModifier');
  assert.deepEqual(expectCall(paint, 'readerFloatingGlassPaint').map(node => node.getText()), [
    'this.navigationPreferences', 'this.scheme', 'this.systemScheme', 'true',
  ]);
  assert.equal(descendants(method(file, 'nativeLabelAction', owner), node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ['backgroundColor', 'backgroundEffect', 'backdropBlur', 'border', 'borderRadius', 'shadow', 'outline']
      .includes(node.expression.name.text)).length, 0, 'the shared modifier owns capsule paint');
  const iconPaint = one(method('ui/controls/ReaderFloatingGlassButton.ets', 'paint').statements, 'icon paint factory');
  assert.ok(ts.isReturnStatement(iconPaint));
  assert.deepEqual(expectCall(iconPaint.expression, 'readerFloatingGlassPaint').map(node => node.getText()), [
    'this.navigationPreferences', 'this.scheme', 'this.systemScheme', 'this.inNativeTitleBar', 'this.overDarkBackdrop',
  ]);

  const classic = component(method(file, 'classicLabelAction', owner), 'Button');
  for (const button of [label, classic]) {
    assert.equal(property(button.arguments[0], 'stateEffect').kind, ts.SyntaxKind.FalseKeyword);
    modifier(button, 'labelPress');
  }
  const press = method(file, 'labelPress', owner);
  for (const name of ['readerPressScale', 'readerPressOpacity', 'readerPressAnimation', 'readerPressPointer']) {
    component(press, name);
  }
  assert.equal(modifier(classic, 'height')[0].getText(), 'CIRCULAR_SLOT_VP');
  assert.equal(expectCall(modifier(classic, 'backgroundColor')[0], 'readerClassicFloatingSurface')[0].getText(), 'this.scheme');
});

test('secondary text actions use a font-aware slot budget and expose full overflow labels', () => {
  const file = 'ui/chrome/ReaderSecondaryChrome.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const group = 'ReaderSecondaryActionGroup';
  const body = method(file, 'build', group);
  const row = component(body, 'Row');
  const overflow = one(row.body.statements, 'action overflow choice');
  assert.ok(ts.isIfStatement(overflow));
  expectCall(overflow.expression, 'useMenu', 'this');
  const [revision, fit] = method(file, 'useMenu', group).statements;
  assert.equal(revision.expression.getText(), 'this.metricsRevision');
  assert.ok(ts.isReturnStatement(fit));
  const [measuredSize, slot] = expectCall(fit.expression, 'needsActionMenu');
  assert.deepEqual(expectCall(measuredSize, 'actionGroupSize').map(node => node.getText()),
    ['this.getUIContext()', 'this.actions']);
  assert.equal(slot.getText(), 'this.widthLimit');
  const menuButton = component(overflow.thenStatement, 'ReaderFloatingGlassButton');
  const [visible, items] = modifier(menuButton, 'bindMenu');
  assert.equal(visible.getText(), 'this.active && this.menuOpen');
  expectCall(items, 'menuItems', 'this');
  const actions = component(overflow.elseStatement, 'ForEach');
  assert.equal(actions.arguments[0].getText(), 'this.actions');
  const renderer = component(actions, 'ReaderSecondaryTitleAction').arguments[0];
  assert.equal(expectCall(property(renderer, 'action'), 'currentAction', 'this')[0].getText(), 'action');
  assert.equal(property(renderer, 'nativeTitle').getText(), 'this.nativeTitle');
  const key = actions.arguments[2];
  assert.ok(ts.isArrowFunction(key));
  assert.equal(key.body.getText(), 'action.id');
  const current = one(method(file, 'currentAction', group).statements, 'live action lookup');
  assert.ok(ts.isReturnStatement(current) && ts.isBinaryExpression(current.expression));
  const [find] = expectCall(current.expression.left, 'find', 'this.actions');
  assert.ok(ts.isArrowFunction(find));
  assert.equal(find.body.getText(), 'action.id === previous.id');

  const itemFactory = one(method(file, 'menuItems', group).statements, 'overflow items');
  assert.ok(ts.isReturnStatement(itemFactory));
  const [project] = expectCall(itemFactory.expression, 'map', 'this.actions');
  assert.ok(ts.isArrowFunction(project) && ts.isParenthesizedExpression(project.body));
  assert.equal(property(project.body.expression, 'value').getText(), 'action.label');
  assert.equal(property(project.body.expression, 'enabled').getText(), 'this.active && action.enabled !== false');
  const click = property(project.body.expression, 'action');
  assert.ok(ts.isArrowFunction(click));
  assert.equal(expectCall(click.body, 'invoke', 'this')[0].getText(), 'action.id');

  const budget = one(tree.statements.filter(node => ts.isFunctionDeclaration(node) &&
    node.name?.text === 'needsActionMenu'), 'shared overflow decision');
  const result = one(budget.body.statements, 'width and height admission');
  assert.ok(ts.isReturnStatement(result));
  assert.ok(ts.isBinaryExpression(result.expression) && result.expression.operatorToken.kind === ts.SyntaxKind.BarBarToken);
  assert.equal(result.expression.left.getText(), 'size.width > width');
  assert.equal(result.expression.right.getText(), 'size.height > CIRCULAR_SLOT_VP');
  const measure = one(tree.statements.filter(node => ts.isFunctionDeclaration(node) &&
    node.name?.text === 'measureActionLabel'), 'natural action text metrics');
  const size = one(descendants(measure.body, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'context.getMeasureUtils().measureTextSize'), 'SDK label measurement');
  assert.equal(property(size.arguments[0], 'textContent').getText(), 'label');
  assert.equal(property(size.arguments[0], 'fontSize').getText(), "fontSize + 'fp'");
  assert.ok(size.arguments[0].properties.some(node =>
    ts.isShorthandPropertyAssignment(node) && node.name.getText() === 'fontWeight'));
  const conversions = descendants(measure.body, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'context.px2vp');
  assert.deepEqual(conversions.map(node => node.arguments[0].getText()), ['Number(metric.width)', 'Number(metric.height)']);
});

test('classic secondary text actions spend the same slot width as the opposite back control', () => {
  const file = 'ui/chrome/PageBackBar.ets';
  const body = method(file, 'panel');
  const shared = one(descendants(body, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.usesSharedTextActions()'), 'classic shared text actions');
  const trailing = component(shared.thenStatement, 'Row');
  const options = component(trailing.body, 'ReaderSecondaryActionGroup').arguments[0];
  assert.equal(property(options, 'actions').getText(), 'this.secondaryActions');
  assert.equal(property(options, 'nativeTitle').kind, ts.SyntaxKind.FalseKeyword);
  expectCall(property(options, 'widthLimit'), 'textActionWidthLimit', 'this');
  expectCall(modifier(trailing, 'width')[0], 'resolvedSlotWidth', 'this');

  const balanced = one(descendants(body, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.centered && (this.secondaryContract() || this.balancedCenteredSlots)'),
  'balanced leading slot');
  const leading = component(balanced.thenStatement, 'Row');
  expectCall(one(leading.body.statements, 'leading action').expression, 'backButton', 'this');
  expectCall(modifier(leading, 'width')[0], 'resolvedSlotWidth', 'this');
  const enabled = one(method(file, 'usesSharedTextActions').statements, 'shared text actions eligibility');
  assert.ok(ts.isReturnStatement(enabled));
  const [textOnly] = expectCall(enabled.expression.right, 'every', 'this.secondaryActions');
  assert.ok(ts.isArrowFunction(textOnly));
  assert.equal(textOnly.body.getText(), 'action.symbol === undefined');
});

test('secondary title actions budget from measured title or pill width and reserve safe side insets', () => {
  const file = 'ui/chrome/ReaderSecondaryChrome.ets';
  const title = 'ReaderSecondaryTitleBar';
  const [bar] = components(method(file, 'build', title), 'Row');
  const [padding] = modifier(bar, 'padding');
  for (const side of ['left', 'right']) expectCall(property(padding, side), 'actionPadding', 'this');
  const safe = one(method(file, 'actionPadding', title).statements.filter(ts.isReturnStatement), 'symmetric safe padding');
  expectCall(expectCall(safe.expression, 'readerSecondaryActionPadding')[0], 'readerWindowMetrics');
  const tree = parse(`entry/src/main/ets/${file}`);
  const sharedPadding = one(tree.statements.filter(node => ts.isFunctionDeclaration(node) &&
    node.name?.text === 'readerSecondaryActionPadding'), 'shared title and menu anchor padding');
  const paddingValue = one(sharedPadding.body.statements, 'symmetric safe padding value');
  assert.deepEqual(expectCall(paddingValue.expression, 'max', 'Math').map(node => node.getText()), [
    'TOK_SCREEN_INSET - READER_FLOATING_ACTION_DISC_MARGIN_VP',
    'readerInteractiveSafeLeft(metrics)', 'readerInteractiveSafeRight(metrics)',
  ]);
  const [onArea] = modifier(bar, 'onAreaChange');
  assert.deepEqual(expectCall(onArea, 'titleAreaHandler', 'this').map(node => node.getText()),
    ['this.metricsRevision', 'this.viewportWidth']);
  const [capture, handler] = method(file, 'titleAreaHandler', title).statements;
  assert.equal(capture.declarationList.declarations[0].initializer.getText(), 'this.measurementEpoch');
  assert.ok(ts.isReturnStatement(handler) && ts.isArrowFunction(handler.expression));
  const [stale, measure, invalid, update, mark, widthMark] = handler.expression.body.statements;
  assert.ok(ts.isIfStatement(stale) && ts.isReturnStatement(stale.thenStatement));
  assert.match(stale.expression.getText(),
    /^!this\.mounted \|\| epoch !== this\.measurementEpoch \|\| revision !== this\.metricsRevision \|\|\s*viewportWidth !== this\.viewportWidth$/);
  const [width] = measure.declarationList.declarations;
  assert.equal(expectCall(width.initializer, 'readerPageAreaLength')[0].getText(), 'area.width');
  assert.ok(ts.isIfStatement(invalid) && ts.isReturnStatement(invalid.thenStatement));
  assert.equal(invalid.expression.getText(), '!Number.isFinite(width) || width <= 0');
  assert.ok(ts.isIfStatement(update));
  assert.equal(update.thenStatement.expression.getText(), 'this.titleWidth = width');
  assert.equal(mark.expression.getText(), 'this.titleWidthRevision = revision');
  assert.equal(widthMark.expression.getText(), 'this.measuredViewportWidth = viewportWidth');

  const [currentMeasure, fallbackMeasure, titleMeasure, titleLimit] = method(file, 'widthLimit', title).statements;
  assert.equal(currentMeasure.declarationList.declarations[0].initializer.getText(),
    'this.titleWidthRevision === this.metricsRevision && this.measuredViewportWidth === this.viewportWidth');
  assert.equal(fallbackMeasure.declarationList.declarations[0].initializer.getText(),
    'this.viewportWidth > 0 ? this.viewportWidth : readerWindowMetrics().windowRect.width');
  const [titleWidth] = titleMeasure.declarationList.declarations;
  assert.ok(ts.isConditionalExpression(titleWidth.initializer));
  assert.equal(titleWidth.initializer.condition.getText(), 'current && this.titleWidth > 0');
  assert.equal(titleWidth.initializer.whenTrue.getText(), 'this.titleWidth');
  assert.equal(titleWidth.initializer.whenFalse.getText(), 'fallback');
  assert.deepEqual(expectCall(titleLimit.expression, 'readerSecondaryActionSideWidth').map(node => node.getText()),
    ['width', '2 * this.actionPadding() + 2 * ACTION_GAP_VP']);

  const [classicMetrics, fallback, measurement, classicMeasure, classicLimit] =
    method('ui/chrome/PageBackBar.ets', 'textActionWidthLimit').statements;
  const [metrics] = classicMetrics.declarationList.declarations;
  expectCall(metrics.initializer, 'readerWindowMetrics');
  const [safeFallback] = fallback.declarationList.declarations;
  assert.equal(safeFallback.name.text, 'fallback');
  assert.equal(
    safeFallback.initializer.getText().replace(/\s+/g, ' '),
    'metrics.windowRect.width - Math.max(TOK_SCREEN_INSET, readerInteractiveSafeLeft(metrics)) - ' +
      'Math.max(TOK_SCREEN_INSET, readerInteractiveSafeRight(metrics))',
  );
  const [shape] = measurement.declarationList.declarations;
  expectCall(shape.initializer, 'currentRaisedShape', 'this');
  const [classicWidth] = classicMeasure.declarationList.declarations;
  assert.equal(classicWidth.initializer.getText(),
    'measured?.identity === this.raisedShapeIdentity() ? measured.width : fallback');
  assert.deepEqual(expectCall(classicLimit.expression, 'readerSecondaryActionSideWidth').map(node => node.getText()),
    ['width', 'this.leftInset() + this.rightInset() + 2 * TOK_SPACE_CONTROL_INLINE']);
});

test('detail transition header identity belongs to the visible title and requires transition evidence enabled', () => {
  const native = component(privateBuilder('app/navigation/ReaderRouteStackSurface.ets', 'secondaryTitleBar'), 'Stack');
  const legacy = component(privateBuilder('features/reading/ui/LocalBookDetail.ets', 'detailHeader'), 'PageBackBar');
  const [nativeId, legacyId] = [native, legacy].map(node => modifier(node, 'id')[0]);
  for (const id of [nativeId, legacyId]) {
    assert.ok(ts.isConditionalExpression(id));
    assert.equal(id.whenTrue.getText(), 'READER_DETAIL_TRANSITION_HEADER');
    assert.equal(id.whenFalse.getText(), 'undefined');
  }
  assert.ok(ts.isBinaryExpression(nativeId.condition) && ts.isBinaryExpression(legacyId.condition));
  for (const condition of [nativeId.condition, legacyId.condition]) {
    assert.equal(condition.operatorToken.kind, ts.SyntaxKind.AmpersandAmpersandToken);
  }
  assert.equal(nativeId.condition.left.getText(), "route === 'detail' && !this.hideSecondaryTitle(chrome)");
  expectCall(nativeId.condition.right, 'readerTransitionsEnabled');
  expectCall(legacyId.condition.left, 'readerTransitionsEnabled');
  assert.equal(legacyId.condition.right.getText(), '!this.secondaryNativeTitle()');
  const [revision, nativeMode] = method('features/reading/ui/LocalBookDetail.ets', 'secondaryNativeTitle').statements;
  assert.equal(revision.expression.getText(), 'this.metricsRevision');
  assert.ok(ts.isReturnStatement(nativeMode));
  assert.equal(nativeMode.expression.getText(), 'this.secondaryChrome?.nativeTitle(this.navigationPreferences) === true');
});

test('the HDS destination is lazily gated and delegates full-bleed title paint to the shared stack', () => {
  const file = 'app/navigation/ReaderRouteStackSurface.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const kit = one(tree.statements.filter(node => ts.isImportDeclaration(node) &&
    node.moduleSpecifier.text === '@kit.UIDesignKit'), 'UIDesignKit import');
  assert.ok(kit.importClause.getChildren().some(node => node.kind === ts.SyntaxKind.LazyKeyword));
  const imported = new Set(kit.importClause.namedBindings.elements.map(node => node.name.text));
  for (const name of ['BlurStrategy', 'DividerShowType', 'HdsNavigation', 'HdsNavigationTitleMode',
    'HdsNavDestination', 'HdsNavDestinationTitleMode']) assert.ok(imported.has(name), name);

  const branch = one(privateBuilder(file, 'destination').statements, 'native capability branch');
  assert.ok(ts.isIfStatement(branch));
  assert.equal(branch.expression.getText(), 'param instanceof ReaderSecondaryChrome && param.hdsAvailable');
  const hdsLane = expectCall(one(branch.thenStatement.statements, 'HDS destination call').expression,
    'hdsDestination', 'this');
  assert.equal(hdsLane[1].getText(), 'param');
  const fallback = component(branch.elseStatement, 'NavDestination');
  assert.equal(modifier(fallback, 'hideTitleBar')[0].kind, ts.SyntaxKind.TrueKeyword);
  const standardLane = one(fallback.body.statements, 'stable standard destination lane');
  assert.deepEqual(expectCall(standardLane.expression, 'lane', 'this').map(node => node.getText()),
    ['name as ReaderRouteSurfaceKey', 'name', 'param as ReaderSecondaryChrome | undefined']);

  const path = one(method(file, 'routePath').statements, 'route path construction');
  assert.ok(ts.isReturnStatement(path));
  const param = property(path.expression, 'param');
  assert.ok(ts.isConditionalExpression(param) && ts.isNewExpression(param.whenTrue));
  assert.deepEqual(expectCall(param.condition, 'readerSecondaryChromeRoute').map(node => node.getText()),
    ['route', 'this.extendsToWindowEdges']);
  assert.equal(param.whenTrue.expression.getText(), 'ReaderSecondaryChrome');
  assert.equal(param.whenTrue.arguments[0].getText(), 'readerHarmonyCapabilities().nativeNavigation');
  assert.equal(param.whenFalse.getText(), 'undefined');
  const chromeFile = 'ui/chrome/ReaderSecondaryChrome.ets';
  const owner = 'ReaderSecondaryChrome';
  const mode = one(method(chromeFile, 'enabled', owner).statements, 'live secondary paint eligibility');
  assert.ok(ts.isReturnStatement(mode));
  assert.ok(ts.isPrefixUnaryExpression(mode.expression) && mode.expression.operator === ts.SyntaxKind.ExclamationToken);
  expectCall(expectCall(mode.expression.operand, 'readerExpandedLayout')[0], 'readerWindowMetrics');
  const nativeMode = one(method(chromeFile, 'nativeTitle', owner).statements, 'native material availability and paint mode');
  assert.ok(ts.isReturnStatement(nativeMode));
  assert.equal(nativeMode.expression.getText(),
    'this.enabled() && this.hdsAvailable && isReaderNativeChromeStyle(preferences)');

  const destination = component(privateBuilder(file, 'hdsDestination'), 'HdsNavDestination');
  const [hideTitle] = modifier(destination, 'hideTitleBar');
  assert.equal(expectCall(hideTitle, 'hideSecondaryTitle', 'this')[0].getText(), 'chrome');
  const [revision, titleMode] = method(file, 'hideSecondaryTitle').statements;
  assert.equal(revision.expression.getText(), 'this.windowMetricsRevision');
  assert.ok(ts.isReturnStatement(titleMode) && ts.isPrefixUnaryExpression(titleMode.expression));
  assert.equal(titleMode.expression.operator, ts.SyntaxKind.ExclamationToken);
  assert.equal(expectCall(titleMode.expression.operand, 'nativeTitle', 'chrome')[0].getText(),
    'this.navigationPreferences');
  assert.equal(modifier(destination, 'titleMode')[0].getText(), 'HdsNavDestinationTitleMode.MINI');
  assert.equal(modifier(destination, 'hideBackButton')[0].kind, ts.SyntaxKind.TrueKeyword);
  assert.equal(modifier(destination, 'hideToolBar')[0].kind, ts.SyntaxKind.TrueKeyword);
  assert.deepEqual(modifier(destination, 'expandSafeArea').map(node => node.getText()), [
    '[SafeAreaType.SYSTEM, SafeAreaType.CUTOUT]', '[SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM]',
  ]);
  assert.deepEqual(modifier(destination, 'ignoreLayoutSafeArea').map(node => node.getText()), [
    '[LayoutSafeAreaType.SYSTEM]', '[LayoutSafeAreaEdge.TOP, LayoutSafeAreaEdge.BOTTOM]',
  ]);

  const [titleBar] = modifier(destination, 'titleBar');
  assert.equal(property(titleBar, 'avoidLayoutSafeArea').getText(), 'this.destinationSafeTop() > 0');
  assert.equal(property(titleBar, 'enableComponentSafeArea').kind, ts.SyntaxKind.FalseKeyword);
  const style = property(titleBar, 'style');
  assert.equal(property(style, 'blurStrategy').getText(), 'BlurStrategy.DISABLE');
  assert.equal(property(property(style, 'scrollEffectOpts'), 'enableScrollEffect').kind, ts.SyntaxKind.FalseKeyword);
  const background = property(property(style, 'originalStyle'), 'backgroundStyle');
  assert.equal(property(background, 'backgroundColor').getText(), 'Color.Transparent');
  const material = property(style, 'systemMaterialEffect');
  const materialType = property(material, 'materialType');
  assert.ok(ts.isConditionalExpression(materialType));
  expectCall(materialType.condition, 'isReaderRealtimeBlurEnabled');
  assert.equal(materialType.whenTrue.getText(), 'hdsMaterial.MaterialType.IMMERSIVE');
  assert.equal(materialType.whenFalse.getText(), 'hdsMaterial.MaterialType.NONE');
  assert.equal(property(material, 'materialLevel').getText(), 'hdsMaterial.MaterialLevel.ADAPTIVE');

  const content = property(titleBar, 'content');
  assert.equal(property(property(content, 'divider'), 'showType').getText(), 'DividerShowType.OFF');
  const builder = property(content, 'stackBuilder');
  assert.ok(ts.isArrowFunction(builder));
  expectCall(builder.body, 'secondaryTitleBar', 'this');
  const stack = component(privateBuilder(file, 'secondaryTitleBar'), 'Stack');
  assert.equal(modifier(stack, 'height')[0].getText(), 'READER_TOP_BAR_HEIGHT_VP');
  assert.equal(modifier(stack, 'clip')[0].kind, ts.SyntaxKind.FalseKeyword);
  const sharedTitle = component(stack.body, 'ReaderSecondaryTitleBar').arguments[0];
  assert.equal(property(sharedTitle, 'viewportWidth').getText(), 'this.viewportWidth');
});

test('Index delegates safe top directly to chromePolicy without inverse flipping', () => {
  const route = privateBuilder('pages/Index.ets', 'secondaryRouteSurface');
  const options = component(route, 'AppSecondaryRouteStack').arguments[0];
  const inset = property(options, 'headerTopSafeInset');
  assert.ok(ts.isPropertyAccessExpression(inset));
  assert.equal(inset.name.text, 'headerTopSafeInset');
  assert.deepEqual(expectCall(inset.expression, 'chromePolicy', 'this').map(node => node.getText()),
    ['route', 'embeddedWide']);

  const fallback = one(method('pages/Index.ets', 'secondaryRouteTopPadding').statements.filter(ts.isReturnStatement),
    'route frame inset delegation');
  assert.deepEqual(expectCall(fallback.expression, 'appRouteSafeTop', 'this').map(node => node.getText()), ['route']);
});

test('classic detail geometry consumes its route safe top exactly once', () => {
  const file = 'ui/layout/ReaderStandardPage.ets';
  const supplied = one(method(file, 'routeHeaderTopInset').statements, 'validated route inset');
  assert.ok(ts.isReturnStatement(supplied) && ts.isConditionalExpression(supplied.expression));
  assert.equal(supplied.expression.condition.getText(),
    'Number.isFinite(this.headerTopSafeInset) && this.headerTopSafeInset > 0');
  assert.equal(supplied.expression.whenTrue.getText(), 'this.headerTopSafeInset');
  assert.equal(supplied.expression.whenFalse.text, '0');

  const nativeInset = one(method(file, 'resolvedHeaderTopSafeInset').statements, 'native inset ownership');
  assert.ok(ts.isReturnStatement(nativeInset) && ts.isConditionalExpression(nativeInset.expression));
  expectCall(nativeInset.expression.condition, 'edgeToEdgeNativeTop', 'this');
  expectCall(nativeInset.expression.whenTrue, 'routeHeaderTopInset', 'this');
  assert.equal(nativeInset.expression.whenFalse.text, '0');

  const geometry = method(file, 'refreshGeometry');
  const modes = one(geometry.statements.filter(node =>
    ts.isIfStatement(node) && node.expression.getText() === 'this.nativeSecondary()'), 'secondary geometry split');
  assert.ok(ts.isIfStatement(modes.elseStatement));
  expectCall(modes.elseStatement.expression, 'usesImmersiveTop', 'this');
  const classic = modes.elseStatement.elseStatement;
  const offset = one(descendants(geometry, node =>
    ts.isBinaryExpression(node) && node.left.getText() === 'input.headerTop'), 'single geometry top offset');
  const branch = one(classic.statements.filter(ts.isIfStatement), 'classic secondary safe top');
  assert.ok(descendants(branch.expression, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.secondaryContract').length === 1);
  assert.ok(descendants(branch.thenStatement, node => node === offset).length === 1);
  assert.equal(offset.operatorToken.kind, ts.SyntaxKind.PlusEqualsToken);
  expectCall(offset.right, 'routeHeaderTopInset', 'this');
});

test('only native secondary bodies use the shared title-action clearance', () => {
  for (const [file, resolver, native, safeTop, legacyGap] of [
    ['ui/layout/ReaderStandardPage.ets', 'refreshGeometry', 'nativeSecondary', 'resolvedHeaderTopSafeInset', 'usesImmersiveTop'],
    ['features/reading/ui/ReaderFullDirectory.ets', 'resize', 'nativeTitle', 'safeTop', undefined],
  ]) {
    const branch = one(method(file, resolver).statements.filter(node =>
      ts.isIfStatement(node) && node.expression.getText() === `this.${native}()`), file);
    const assignment = one(branch.thenStatement.statements, file).expression;
    assert.equal(assignment.left.getText(), 'input.contentGap');
    expectCall(expectCall(assignment.right, 'readerNativeSecondaryContentStartInset')[0], safeTop, 'this');
    const legacyBranch = legacyGap === undefined ? branch.elseStatement : branch.elseStatement.elseStatement;
    assert.equal(components(legacyBranch, 'applyReaderPageChromeHeader').length, 1);
    assert.ok(legacyBranch.statements.some(node => node.getText() === 'input.contentGap = READER_STANDARD_PAGE_CONTENT_GAP;'));
  }

  const sourceStack = component(method('features/source/ui/SourceJourneyPageChrome.ets', 'page'), 'Stack');
  const sourceCol = component(sourceStack, 'Column');
  const sourcePad = modifier(sourceCol, 'padding')[0];
  assert.equal(descendants(sourcePad, node => ts.isPropertyAssignment(node) && node.name.getText() === 'top').length, 0,
    'SourceJourneyPageChrome outer Column must not hard-clip top padding');
  assert.equal(descendants(sourcePad, node => ts.isPropertyAssignment(node) && node.name.getText() === 'bottom').length, 0,
    'SourceJourneyPageChrome outer Column must not hard-clip bottom padding');
});

test('the adaptive detail cover uses native decoding and original pixel dimensions', () => {
  const file = 'features/reading/ui/DetailCoverHeroStage.ets';
  const cover = component(method(file, 'build', 'DetailClippedCover'), 'Image');
  assert.equal(modifier(cover, 'autoResize')[0].kind, ts.SyntaxKind.TrueKeyword);
  assert.equal(modifier(cover, 'objectFit')[0].getText(), 'ImageFit.Cover');
  expectCall(modifier(cover, 'sourceSize')[0], 'decodeSize', 'this');
  const decode = method(file, 'decodeSize', 'DetailClippedCover');
  const sizing = one(descendants(decode, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveDetailCoverDecodeSize'), 'physical pixel decode sizing');
  expectCall(sizing.arguments[0], 'vp2px', 'ui');
  expectCall(sizing.arguments[1], 'vp2px', 'ui');
  assert.deepEqual(sizing.arguments.map(argument => argument.getText()),
    ['ui.vp2px(width)', 'ui.vp2px(height)', '0']);

  const complete = modifier(cover, 'onComplete')[0];
  const callback = one(descendants(complete, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onCoverRatio'), 'intrinsic ratio callback');
  assert.deepEqual(callback.arguments.map(argument => argument.getText()), ['url', 'event.width / event.height']);
});

test('the floating detail cover follows the top-anchored motion used by the geometry tests', () => {
  const file = 'features/reading/ui/DetailCoverHeroStage.ets';
  const cover = component(privateBuilder(file, 'floatingCover'), 'Stack');
  component(cover.body, 'DetailClippedCover');
  const [scale] = modifier(cover, 'scale');
  assert.equal(property(scale, 'centerY').text, '0');
  for (const axis of ['x', 'y']) assert.equal(property(scale, axis).getText(), '$$.motion.coverScale');
  assert.equal(property(modifier(cover, 'translate')[0], 'y').getText(), '$$.motion.coverY');
  assert.equal(modifier(cover, 'opacity')[0].getText(), '$$.motion.coverOpacity');

  const motion = one(method(file, 'motion').statements, 'motion from the production policy');
  assert.ok(ts.isReturnStatement(motion));
  const parameters = expectCall(motion.expression, 'resolveDetailCoverHeroMotion');
  assert.deepEqual(parameters.map(argument => argument.getText()),
    ['this.scrollOffset', 'this.geometry.coverHeight', 'this.reduceMotion']);
  const coverSlot = one(descendants(method(file, 'build'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.floatingCover'), 'cover stage consumes the resolved motion');
  expectCall(property(coverSlot.arguments[0], 'motion'), 'motion', 'this');
});

test('floating title control preserves system symbol, contrast and disabled ink', () => {
  const file = 'ui/controls/ReaderFloatingGlassButton.ets';
  const icon = component(method(file, 'build', 'ReaderFloatingGlassButton'), 'ReaderSymbolIcon').arguments[0];
  assert.equal(property(icon, 'symbol').getText(), 'this.symbol');
  assert.equal(property(icon, 'iconSize').text, '18');
  const [role, scheme] = expectCall(property(icon, 'iconColor'), 'readerAppColor');
  assert.equal(role.text, 'TOK_INK');
  assert.equal(scheme.getText(), "this.overDarkBackdrop ? 'night' : this.scheme");
  assert.equal(property(icon, 'iconOpacity').getText(), 'this.actionEnabled ? 1 : 0.45');
  assert.equal(property(icon, 'presentation').getText(), 'this.presentation');
});

test('detail reserves a floating footer for both layouts and preserves the action controls', () => {
  const file = 'features/reading/ui/LocalBookDetail.ets';
  const dockFile = 'features/reading/ui/DetailActionDock.ets';
  const page = component(method(file, 'build'), 'ReaderStandardPage').arguments[0];
  assert.equal(property(page, 'footerMode').text, 'floating');
  expectCall(property(page, 'reserveFloatingFooter'), 'detailKindConfirmed', 'this');
  expectCall(property(page, 'footer').body, 'actionDock', 'this');
  const dock = component(method(file, 'actionDock'), 'DetailActionDock').arguments[0];
  assert.equal(property(dock, 'readingEnabled').getText(), 'this.readingEnabledNow()');
  assert.equal(property(dock, 'preferences').getText(), 'this.navigationPreferences');

  const standardFile = 'ui/layout/ReaderStandardPage.ets';
  const footerReturn = one(descendants(method(standardFile, 'footerSafeBottom'), ts.isReturnStatement), 'footer safe bottom return');
  assert.ok(ts.isConditionalExpression(footerReturn.expression));
  assert.equal(footerReturn.expression.condition.getText(), 'this.reserveFloatingFooter');
  assert.equal(footerReturn.expression.whenTrue.getText(), 'readerFloatingTabBottomInset(metrics)');
  assert.equal(footerReturn.expression.whenFalse.getText(), 'readerStandardPageFooterBottom(this.variant, metrics, this.footerMode)');

  const refreshIf = one(descendants(method(standardFile, 'refreshGeometry'), node => ts.isIfStatement(node) &&
    node.expression.getText() === "this.footerMode !== 'solid'"), 'floating footer end inset branch');
  const endInsetIf = one(descendants(refreshIf.thenStatement, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.contentEndInset >= 0'), 'contentEndInset override branch');
  assert.ok(ts.isIfStatement(endInsetIf.elseStatement));
  assert.equal(endInsetIf.elseStatement.expression.getText(), '!this.reserveFloatingFooter');

  const carrier = component(method(dockFile, 'build'), 'Column');
  assert.equal(modifier(carrier, 'alignItems')[0].getText(), 'HorizontalAlign.Center');
  assert.equal(modifier(carrier, 'clip')[0].kind, ts.SyntaxKind.FalseKeyword);
  assert.equal(modifier(carrier, 'hitTestBehavior')[0].getText(), 'HitTestMode.Default');
  assert.equal(expectCall(modifier(carrier, 'responseRegion')[0], 'readerLayoutCarrierResponseRegion').length, 0);
  const classic = component(privateBuilder(dockFile, 'classicDock'), 'Row');
  assert.equal(modifier(classic, 'constraintSize')[0].getText(), '{ maxWidth: DETAIL_DOCK_MAX_WIDTH_VP }');
  assert.equal(modifier(classic, 'height')[0].getText(), 'DETAIL_CLASSIC_OUTER_HEIGHT_VP');
  assert.equal(modifier(classic, 'padding')[0].getText(), 'DETAIL_CLASSIC_DOCK_PADDING_VP');
  assert.equal(modifier(classic, 'borderRadius')[0].getText(), 'DETAIL_CLASSIC_OUTER_RADIUS_VP');
  assert.equal(expectCall(modifier(classic, 'backgroundColor')[0], 'readerAppColor')[0].text, 'TOK_SURFACE_SOLID');
  assert.equal(property(modifier(classic, 'customProperty')[1].whenTrue.expression, 'role').text, 'primary-dock');

  const primary = component(privateBuilder(dockFile, 'primaryButton'), 'Button');
  assert.equal(property(primary.arguments[0], 'type').getText(), 'ButtonType.Capsule');
  assert.equal(modifier(primary, 'id')[0].text, 'reader-detail-primary-action');
  assert.equal(modifier(primary, 'height')[0].getText(), 'DETAIL_ACTION_HEIGHT_VP');
  const primaryText = component(primary.body, 'Text');
  assert.equal(modifier(primaryText, 'fontFamily')[0].getText(), 'TYPE_BOOK_DETAIL_ACTION.fontFamily');
  assert.equal(modifier(primaryText, 'fontWeight')[0].getText(), 'TYPE_BOOK_DETAIL_ACTION.fontWeight');
  assert.equal(modifier(primaryText, 'fontSize')[0].getText(), 'TYPE_BOOK_DETAIL_ACTION.fontSizeFp');
  assert.equal(modifier(primaryText, 'lineHeight')[0].getText(),
    'readerLineHeightFp(TYPE_BOOK_DETAIL_ACTION.lineHeightFp, TYPE_BOOK_DETAIL_ACTION.fontSizeFp)');
  assert.equal(expectCall(modifier(primaryText, 'fontColor')[0], 'readerAppColor')[0].getText(),
    "surface === 'glass' ? 'TOK_PRIMARY_DARK' : 'TOK_ON_PRIMARY'");
  const primaryRow = component(primary.body, 'Row');
  assert.equal(property(primaryRow.arguments[0], 'space').text, '8');
  assert.equal(modifier(primaryRow, 'justifyContent')[0].getText(), 'FlexAlign.Center');
  assert.equal(modifier(primaryRow, 'alignItems')[0].getText(), 'VerticalAlign.Center');
  const glassIconBranch = one(primaryRow.body.statements.filter(ts.isIfStatement), 'glass primary icon branch');
  assert.equal(glassIconBranch.expression.getText(), "surface === 'glass'");
  const primaryGlyph = component(glassIconBranch.thenStatement, 'ReaderSymbolIcon').arguments[0];
  assert.equal(expectCall(property(primaryGlyph, 'symbol'), 'readerUiSymbol')[0].text, 'bookshelf');
  assert.equal(property(primaryGlyph, 'iconSize').getText(), 'DETAIL_PRIMARY_GLASS_ICON_SIZE_VP');
  assert.deepEqual(expectCall(property(primaryGlyph, 'iconColor'), 'readerAppColor').map(node => node.getText()),
    ["'TOK_PRIMARY_DARK'", 'this.scheme']);
  assert.equal(property(primaryGlyph, 'iconWeight').getText(), 'DETAIL_SHELF_ICON_WEIGHT');
  assert.equal(modifier(primary, 'enabled')[0].getText(), 'this.readingEnabled');
  assert.equal(modifier(primary, 'clip')[0].kind, ts.SyntaxKind.FalseKeyword);
  assert.ok(modifier(primary, 'border')[0].getStart() < modifier(primary, 'attributeModifier')[0].getStart(),
    'the primary border precedes the press modifier that sets its radius');
  const primaryPress = one(descendants(modifier(primary, 'attributeModifier')[0], ts.isNewExpression),
    'primary press modifier');
  assert.equal(primaryPress.expression.getText(), 'ReaderPressFeedback');
  assert.equal(primaryPress.arguments[0].getText(),
    "surface === 'glass' ? Color.Transparent : readerAppColor('TOK_PRIMARY_DARK', this.scheme)");

  const shelf = component(method(dockFile, 'build', 'DetailShelfButton'), 'Button');
  assert.equal(property(shelf.arguments[0], 'type').getText(), 'ButtonType.Circle');
  assert.equal(modifier(shelf, 'id')[0].getText(), 'this.control.id');
  assert.equal(modifier(shelf, 'accessibilityText')[0].getText(), 'this.control.accessibilityText');
  assert.equal(modifier(shelf, 'enabled')[0].getText(), 'this.control.enabled');
  assert.ok(modifier(shelf, 'border')[0].getStart() < modifier(shelf, 'attributeModifier')[0].getStart(),
    'the shelf border precedes the press modifier that sets its radius');
  component(shelf.body, 'LoadingProgress');
  const glyph = component(shelf.body, 'ReaderSymbolIcon').arguments[0];
  assert.equal(expectCall(property(glyph, 'symbol'), 'readerUiSymbol')[0].getText(), 'this.control.symbol');
  assert.equal(property(glyph, 'iconSize').getText(), 'this.iconSize');
  assert.equal(property(glyph, 'iconWeight').getText(), 'DETAIL_SHELF_ICON_WEIGHT');
  for (const dimension of ['width', 'height']) {
    assert.equal(modifier(shelf, dimension)[0].getText(), 'this.buttonSize');
  }
  const shelfCall = component(privateBuilder(dockFile, 'shelfButton'), 'DetailShelfButton').arguments[0];
  assert.equal(property(shelfCall, 'buttonSize').getText(), 'DETAIL_ACTION_HEIGHT_VP');
  assert.equal(property(shelfCall, 'iconSize').getText(), 'DETAIL_SHELF_ICON_SIZE_VP');
  const tree = parse(`entry/src/main/ets/${dockFile}`);
  const constant = name => one(descendants(tree, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === name), name).initializer.getText();
  assert.equal(constant('DETAIL_ACTION_HEIGHT_VP'), '44');
  assert.equal(constant('DETAIL_DOCK_MAX_WIDTH_VP'), '440');
  assert.equal(constant('DETAIL_SHELF_ICON_WEIGHT'), '600');
  assert.equal(constant('DETAIL_PRIMARY_GLASS_ICON_SIZE_VP'), '18');
  assert.equal(constant('DETAIL_SHELF_ICON_SIZE_VP'), '18');
  assert.equal(constant('DETAIL_NATIVE_DOCK_GAP_VP'), '12');
  assert.equal(constant('NATIVE_FLOATING_SHADOW_BLEED_X'), '48');
  assert.equal(constant('NATIVE_FLOATING_SHADOW_BLEED_TOP'), '40');
  assert.equal(constant('NATIVE_FLOATING_SHADOW_BLEED_BOTTOM'), '56');
  assert.equal(modifier(carrier, 'padding')[0].properties.some(prop => prop.name?.text === 'bottom'), false);
  assert.equal(constant('DETAIL_CLASSIC_OUTER_HEIGHT_VP'), 'DETAIL_ACTION_HEIGHT_VP + 2 * DETAIL_CLASSIC_DOCK_PADDING_VP');
  const height = one(tree.statements.filter(node => ts.isFunctionDeclaration(node) &&
    node.name?.text === 'detailActionDockHeight'), 'shared slot height');
  assert.equal(height.body.statements[0].expression.getText(), 'DETAIL_ACTION_HEIGHT_VP');
});

test('detail quality uses two independently sized bottom TabBars and other modes use solid paint', () => {
  const file = 'features/reading/ui/DetailActionDock.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  assert.equal(descendants(tree, node => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    ['backgroundEffect', 'backgroundBlurStyle', 'backdropBlur', 'systemMaterial'].includes(node.expression.name.text)).length, 0);

  const mode = one(descendants(method(file, 'build'), ts.isIfStatement), 'native vs classic dock');
  assert.equal(expectCall(mode.expression, 'isReaderNativeChromeStyle')[0].getText(), 'this.preferences');
  expectCall(mode.thenStatement.expression, 'nativeDock', 'this');
  expectCall(mode.elseStatement.expression, 'classicDock', 'this');
  const availability = method(file, 'canUseGlass').statements;
  const [failed] = availability;
  assert.ok(ts.isIfStatement(failed) && ts.isReturnStatement(failed.thenStatement));
  assert.equal(failed.expression.getText(), 'this.glassFailed');
  assert.equal(failed.thenStatement.expression.kind, ts.SyntaxKind.FalseKeyword);
  const capabilities = one(descendants(availability[1], ts.isVariableDeclaration), 'API 26 TabBar capability probe');
  assert.equal(capabilities.name.getText(), 'capabilities');
  expectCall(capabilities.initializer, 'readerHarmonyCapabilities');
  const gate = availability.at(-1).expression.getText();
  assert.equal(gate, 'isReaderRealtimeBlurEnabled(this.preferences) && capabilities.api26 && capabilities.immersiveSurfaceMaterial');
  const dock = component(privateBuilder(file, 'nativeDock'), 'Row');
  assert.equal(property(dock.arguments[0], 'space').getText(), 'DETAIL_NATIVE_DOCK_GAP_VP');
  assert.equal(expectCall(modifier(dock, 'responseRegion')[0], 'readerLayoutCarrierResponseRegion').length, 0);
  assert.equal(modifier(dock, 'clip')[0].kind, ts.SyntaxKind.FalseKeyword);
  const quality = one(dock.body.statements, 'quality or solid native dock');
  expectCall(quality.expression, 'canUseGlass', 'this');
  const hosts = components(quality.thenStatement, 'DetailGlassTab');
  assert.equal(hosts.length, 2);
  assert.equal(components(tree, 'DetailGlassTab').length, hosts.length, 'all TabBars require API 26 admission');
  assert.equal(property(hosts[0].arguments[0], 'surfaceWidth').getText(), 'this.nativePrimaryWidth()');
  assert.equal(property(hosts[0].arguments[0], 'scheme').getText(), 'this.scheme');
  assert.equal(property(hosts[1].arguments[0], 'surfaceWidth').getText(), 'DETAIL_ACTION_HEIGHT_VP');
  assert.equal(property(hosts[1].arguments[0], 'scheme').getText(), 'this.scheme');
  for (const [index, button] of ['primaryButton', 'shelfButton'].entries()) {
    const options = hosts[index].arguments[0];
    assert.equal(expectCall(property(options, 'content').body, button, 'this')[0].text, 'glass');
    expectCall(property(options, 'onFailure').body, 'disableGlass', 'this');
    assert.equal(expectCall(quality.elseStatement.statements[index].expression, button, 'this')[0].text, 'solidFloating');
  }
  const flag = one(ownerDeclaration(tree, 'DetailActionDock').members.filter(node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'glassFailed'), 'per-dock material failure');
  assert.ok(ts.getDecorators(flag)?.some(node => node.expression.getText() === 'State'));
  assert.equal(flag.initializer.kind, ts.SyntaxKind.FalseKeyword);
  for (const [event, value] of [['aboutToAppear', true], ['aboutToDisappear', false]]) {
    assert.equal(method(file, event).statements[0].expression.getText(), `this.mounted = ${value}`);
  }
  const fallback = one(descendants(method(file, 'disableGlass'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'Promise.resolve().then'), 'defer state change until after rendering');
  const mounted = one(fallback.arguments[0].body.statements, 'ignore fallback after unmount');
  assert.equal(mounted.expression.getText(), 'this.mounted');
  assert.equal(mounted.thenStatement.expression.getText(), 'this.glassFailed = true');

  const [stack] = components(method(file, 'build', 'DetailGlassTab'), 'Stack');
  const glassLoop = one(descendants(stack, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'ForEach'), 'scheme and width ForEach');
  assert.match(glassLoop.arguments[0].getText(), /\$\{this\.scheme\}:\$\{this\.surfaceWidth\}/);
  const tabs = component(glassLoop.arguments[1], 'Tabs');
  assert.equal(modifier(tabs, 'vertical')[0].kind, ts.SyntaxKind.FalseKeyword);
  assert.equal(modifier(tabs, 'barPosition')[0].getText(), 'BarPosition.End');
  assert.equal(modifier(tabs, 'barOverlap')[0].kind, ts.SyntaxKind.TrueKeyword);
  assert.equal(modifier(tabs, 'scrollable')[0].kind, ts.SyntaxKind.FalseKeyword);
  assert.equal(modifier(tabs, 'clip')[0].kind, ts.SyntaxKind.FalseKeyword);
  assert.equal(modifier(tabs, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
  assert.equal(modifier(tabs, 'accessibilityLevel')[0].text, 'no-hide-descendants');
  assert.equal(modifier(tabs, 'barHeight')[0].getText(), 'this.resolvedHeight()');
  const [region] = modifier(tabs, 'responseRegion');
  assert.equal(property(region, 'x').getText(), 'NATIVE_FLOATING_SHADOW_BLEED_X');
  assert.equal(property(region, 'y').getText(), 'NATIVE_FLOATING_SHADOW_BLEED_TOP');
  assert.equal(property(region, 'width').getText(), 'this.surfaceWidth');
  assert.equal(property(region, 'height').getText(), 'this.resolvedHeight()');
  const slot = component(tabs.body, 'TabContent');
  assert.equal(modifier(slot, 'tabBar')[0].text, '');
  expectCall(one(stack.body.statements.slice(-1), 'foreground action over glass').expression, 'content', 'this');
  const [paint] = modifier(tabs, 'attributeModifier');
  assert.ok(ts.isNewExpression(paint));
  assert.equal(paint.expression.getText(), 'DetailGlassPaint');
  assert.deepEqual(paint.arguments.map(node => node.getText()), ['this.surfaceWidth', 'this.resolvedHeight()', 'this.scheme', 'this.onFailure']);
  const apply = method(file, 'applyNormalAttribute', 'DetailGlassPaint');
  const [guard, solid, notify] = apply.statements;
  assert.ok(ts.isTryStatement(guard) && guard.catchClause);
  const materialGuard = one(guard.tryBlock.statements, 'API 26 TabBar guard');
  assert.equal(expectCall(materialGuard.expression, 'apiAvailable', 'deviceInfo')[0].text, '26.0.0');
  const [applyStyle, success] = materialGuard.thenStatement.statements;
  const [style] = expectCall(applyStyle.expression, 'barFloatingStyle', 'instance');
  assert.equal(descendants(tree, node => ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'barFloatingStyle').length, 1, 'only the guarded setter applies material');
  assert.ok(ts.isReturnStatement(success));
  assert.equal(guard.catchClause.block.statements.length, 0, 'material failure falls through to solid paint');
  const origin = one(descendants(solid, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'instance.position'), 'remove TabBar shadow bleed on failure');
  assert.equal(modifier(origin, 'width')[0].getText(), 'this.surfaceWidth');
  assert.equal(modifier(origin, 'height')[0].getText(), 'this.surfaceHeight');
  assert.equal(expectCall(modifier(origin, 'backgroundColor')[0], 'readerAppColor')[0].text, 'TOK_SURFACE_SOLID');
  expectCall(notify.expression, 'onFailure', 'this');
  const material = property(style, 'systemMaterial');
  assert.ok(ts.isNewExpression(material));
  assert.equal(material.expression.getText(), 'uiMaterial.ImmersiveMaterial');
  assert.equal(descendants(tree, node => ts.isNewExpression(node) &&
    node.expression.getText() === 'uiMaterial.ImmersiveMaterial').length, 1, 'no speculative or unguarded construction');
  assert.equal(property(material.arguments[0], 'style').getText(), 'uiMaterial.ImmersiveStyle.THIN');
  assert.equal(property(material.arguments[0], 'materialColor').getText(), 'Color.Transparent');
  for (const field of ['applyShadow', 'interactive']) {
    assert.equal(property(material.arguments[0], field).kind, ts.SyntaxKind.TrueKeyword);
  }
});

test('detail book gates its translucent floating footer veil on native hero quality mode', () => {
  const standardFile = 'ui/layout/ReaderStandardPage.ets';
  const scaffoldFile = 'ui/layout/ReaderPageScaffold.ets';
  const detailFile = 'features/reading/ui/LocalBookDetail.ets';
  for (const file of [standardFile, scaffoldFile]) {
    const owner = ownerDeclaration(parse(`entry/src/main/ets/${file}`), basename(file, '.ets'));
    const flag = one(owner.members.filter(node => ts.isPropertyDeclaration(node) &&
      node.name.getText() === 'floatingFooterVeil'), file);
    assert.ok(ts.getDecorators(flag)?.some(node => ts.isIdentifier(node.expression) && node.expression.text === 'Prop'));
    assert.equal(flag.initializer?.kind, ts.SyntaxKind.FalseKeyword, file);
  }

  const scaffold = component(method(standardFile, 'build'), 'ReaderPageScaffold').arguments[0];
  assert.equal(property(scaffold, 'floatingFooterVeil').getText(), 'this.floatingFooterVeil');
  const detail = component(method(detailFile, 'build'), 'ReaderStandardPage').arguments[0];
  const detailVeil = property(detail, 'floatingFooterVeil');
  assert.ok(ts.isBinaryExpression(detailVeil) && detailVeil.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken);
  expectCall(detailVeil.left, 'heroQuality', 'this');
  expectCall(detailVeil.right, 'detailKindConfirmed', 'this');
  assert.equal(property(detail, 'initialFooterHeight').getText(),
    'this.detailKindConfirmed() ? detailActionDockHeight() : 0');
  const uses = globSync('entry/src/main/ets/**/*.{ets,ts}', { cwd: repoRoot }).flatMap(file =>
    descendants(parse(file), node => (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) && node.name.text === 'floatingFooterVeil')
      .map(() => file.replaceAll('\\', '/')));
  assert.deepEqual(uses.sort(), [detailFile, standardFile].map(file => `entry/src/main/ets/${file}`).sort());
});

test('detail directory summary renders partitioned reading subcard and divided latest rows', () => {
  const file = 'features/reading/ui/DetailDirectorySummary.ets';
  const buildIf = one(descendants(method(file, 'build'), node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.summary.chapterCount === 0 || this.catalogBusy'), 'empty vs populated directory');
  assert.equal(descendants(buildIf.elseStatement, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'ForEach').length, 0);
  const bodyColumn = component(buildIf.elseStatement, 'Column');
  expectCall(one(bodyColumn.body.statements, 'single container around chapter shortcuts').expression,
    'chapterShortcuts', 'this');

  const shortcuts = privateBuilder(file, 'chapterShortcuts');
  assert.equal(descendants(shortcuts, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.fullWidthSeparator').length, 0,
  'no full-width table header sandwich around latest header');
  assert.equal(descendants(shortcuts, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.separator').length, 2,
  'one 14vp-inset divider above latest header and one conditional divider between latest rows');
  const latestHeader = component(shortcuts, 'Flex');
  assert.throws(() => modifier(latestHeader, 'backgroundColor'),
    'latest header stays directly on paper card surface without TOK_SS_COLUMN_HEADER_BG');
  assert.equal(property(modifier(latestHeader, 'padding')[0], 'top').text, '12');
  assert.equal(property(modifier(latestHeader, 'padding')[0], 'bottom').text, '4');
  const loops = descendants(shortcuts, node => ts.isCallExpression(node) && node.expression.getText() === 'ForEach');
  assert.equal(loops.length, 2);
  assert.equal(loops[0].arguments[0].getText(), '[this.summary.reading]');
  assert.match(loops[0].arguments[2].getText(), /this\.shortcutKey\(target,\s*\$\$\.opening\)/);
  expectCall(one(loops[0].arguments[1].body.statements.filter(ts.isExpressionStatement), 'reading subcard').expression,
    'readingCard', 'this');

  const readingButton = component(privateBuilder(file, 'readingCard'), 'Button');
  assert.ok(modifier(readingButton, 'border')[0].getStart() < modifier(readingButton, 'attributeModifier')[0].getStart(),
    'reading card border precedes press modifier');
  component(readingButton.body, 'Progress');

  const latestRow = privateBuilder(file, 'latestRow');
  const latestButton = component(latestRow, 'Button');
  for (const button of [readingButton, latestButton]) {
    assert.ok(Number(property(modifier(button, 'constraintSize')[0], 'minHeight').getText()) >= 44,
      'every chapter shortcut must own at least 44vp of touch height');
  }
  for (const builder of [latestRow, shortcuts]) {
    assert.equal(descendants(builder, node => ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'opacity').length, 0,
    'keep chapter ordinals and order hints at theme contrast');
  }

  const latestLoop = loops[1];
  assert.equal(latestLoop.arguments[0].getText(), 'this.summary.latest');
  assert.match(latestLoop.arguments[2].getText(), /this\.shortcutKey\(target,\s*\$\$\.opening\)/);
  const rowColumn = component(latestLoop.arguments[1], 'Column');
  const guard = one(rowColumn.body.statements.filter(ts.isIfStatement), 'row divider condition');
  expectCall(guard.thenStatement.expression, 'separator', 'this');
  expectCall(one(rowColumn.body.statements.filter(ts.isExpressionStatement), 'chapter row').expression,
    'latestRow', 'this');

  const sourceText = parse(`entry/src/main/ets/${file}`).getText();
  assert.equal(sourceText.includes('directoryFooter'), false);
  assert.equal(sourceText.includes('reader-detail-all-chapters'), false);
  assert.equal(sourceText.includes('TOK_SS_COLUMN_HEADER_BG'), false);
  assert.equal(sourceText.includes('fullWidthSeparator'), false);
});

test('the scaffold paints a non-interactive gradient between scrolling content and the measured footer', () => {
  const file = 'ui/layout/ReaderPageScaffold.ets';
  const veilBuilder = privateBuilder(file, 'footerVeil');
  const visible = one(veilBuilder.statements, 'positive paint height controls whether the veil is mounted');
  assert.ok(ts.isIfStatement(visible) && ts.isBinaryExpression(visible.expression));
  assert.equal(visible.elseStatement, undefined);
  assert.equal(visible.expression.left.getText(), '$$.paint.height');
  assert.equal(visible.expression.operatorToken.kind, ts.SyntaxKind.GreaterThanToken);
  assert.equal(visible.expression.right.text, '0');
  const veil = component(visible.thenStatement, 'Column');
  assert.equal(modifier(veil, 'width')[0].text, '100%');
  assert.equal(modifier(veil, 'height')[0].getText(), '$$.paint.height');
  assert.equal(modifier(veil, 'layoutGravity')[0].getText(), 'LocalizedAlignment.BOTTOM');
  assert.equal(modifier(veil, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
  assert.equal(modifier(veil, 'accessibilityLevel')[0].text, 'no');
  const [gradient] = modifier(veil, 'linearGradient');
  assert.equal(property(gradient, 'direction').getText(), 'GradientDirection.Bottom');
  assert.equal(property(gradient, 'colors').getText(), '$$.paint.colors');
  const [area, edges] = modifier(veil, 'expandSafeArea');
  assert.deepEqual(area.elements.map(edge => edge.getText()), ['SafeAreaType.SYSTEM', 'SafeAreaType.CUTOUT']);
  assert.deepEqual(edges.elements.map(edge => edge.getText()), ['SafeAreaEdge.BOTTOM']);
  const effects = new Set(['attributeModifier', 'blur', 'linearGradientBlur', 'backdropBlur', 'backgroundBlurStyle',
    'foregroundBlurStyle', 'backgroundEffect', 'systemMaterial']);
  assert.deepEqual(descendants(veilBuilder, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && effects.has(node.expression.name.text)), []);

  const [root] = components(method(file, 'build'), 'Stack');
  const siblings = root.body.statements;
  const body = one(siblings.filter(statement => descendants(statement, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.content').length > 0), 'scroll carrier sibling');
  const mount = one(siblings.filter(statement => ts.isExpressionStatement(statement) &&
    ts.isCallExpression(statement.expression) && statement.expression.expression.getText() === 'this.footerVeil'),
    'veil sibling outside the measured footer');
  const footer = one(siblings.filter(statement => components(statement, 'ReaderFooterHost').length > 0),
    'measured footer carrier sibling');
  assert.ok(body.getStart() < mount.getStart() && mount.getStart() < footer.getStart());
  const bodyLayer = Number(modifier(component(body, 'Stack'), 'zIndex')[0].text);
  const veilLayer = Number(modifier(veil, 'zIndex')[0].text);
  const footerLayer = Number(modifier(component(footer, 'Column'), 'zIndex')[0].text);
  assert.ok(bodyLayer < veilLayer && veilLayer < footerLayer);
  const [slot] = expectCall(mount.expression, 'footerVeil', 'this');
  const inputs = expectCall(property(slot, 'paint'), 'readerFloatingFooterVeilPaint');
  assert.deepEqual(inputs.map(argument => argument.getText()),
    ['this.geometry.footer', 'this.appThemeScheme', 'this.floatingFooterVeil']);
});

test('native detail keeps the title empty and drives contrast from the paper edge', () => {
  const file = 'features/reading/ui/LocalBookDetail.ets';
  const header = component(privateBuilder(file, 'detailHeader'), 'PageBackBar').arguments[0];
  const title = property(header, 'title');
  assert.ok(ts.isConditionalExpression(title));
  expectCall(title.condition, 'secondaryNativeTitle', 'this');
  assert.equal(title.whenTrue.text, '');
  assert.equal(title.whenFalse.text, '书籍详情');
  assert.equal(property(header, 'secondaryOverDarkBackdrop').getText(), 'this.overDarkBackdrop');
  assert.equal(header.properties.some(node => node.name?.getText() === 'secondaryTitleOpacity'), false);

  const paper = method(file, 'heroDocuments');
  const spacer = component(paper, 'Blank');
  assert.equal(modifier(spacer, 'height')[0].getText(), 'this.heroGeometry().sheetTop');
  const contrast = method(file, 'resolveDetailContrast');
  const predicates = descendants(contrast, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'detailCoverUsesDarkBackdrop');
  assert.deepEqual(predicates.map(predicate => predicate.arguments.map(argument => argument.getText())),
    [['this.heroScrollOffset', 'sheetTop', 'buttonCenter'], ['this.heroScrollOffset', 'sheetTop', 'safeTop / 2']]);
  const hero = component(method(file, 'heroStage'), 'DetailCoverHeroStage').arguments[0];
  expectCall(property(hero, 'geometry'), 'heroGeometry', 'this');
  assert.equal(property(hero, 'naturalRatio').getText(), 'this.coverRatio');
  expectBuilder(hero, 'content', 'heroDocuments');
});

test('bookshelf management and settings avoid double top padding in both modes', () => {
  const file = 'features/bookshelf/ui/BookshelfSecondary.ets';
  for (const [owner, builder] of [
    ['BookshelfManagementSurface', 'main'],
    ['BookshelfSettingsPage', 'preferences'],
  ]) {
    const [revision, inset] = method(file, 'contentTopPadding', owner).statements;
    assert.equal(revision.expression.getText(), 'this.metricsRevision');
    assert.equal(inset.expression.getText(), '0');
    const root = components(method(file, builder, owner), 'Column')[0];
    const padding = modifier(root, 'padding')[0];
    expectCall(property(padding, 'top'), 'contentTopPadding', 'this');
    assert.equal(property(padding, 'bottom').getText(), 'TOK_SPACE_MD');
    for (const edge of ['left', 'right']) {
      assert.equal(
        descendants(padding, node => ts.isPropertyAssignment(node) && node.name.getText() === edge).length,
        0,
      );
    }
  }
});

test('the fixed header host mounts hidden registration for native secondary chrome without intercepting input', () => {
  const scaffold = 'ui/layout/ReaderPageScaffold.ets';
  const branch = one(descendants(method(scaffold, 'build'), node => ts.isIfStatement(node) &&
    components(node.thenStatement, 'ReaderFixedHeaderHost').length === 1), 'fixed header hosting condition');
  assert.equal(branch.expression.getText(), 'this.headerVisible || this.headerPresentationOnly');
  const holder = component(branch.thenStatement, 'Column');
  component(holder.body, 'ReaderFixedHeaderHost');
  for (const [name, hidden, visible] of [
    ['visibility', 'Visibility.None', 'Visibility.Visible'],
    ['hitTestBehavior', 'HitTestMode.None', 'HitTestMode.Default'],
  ]) {
    const [mode] = modifier(holder, name);
    assert.ok(ts.isConditionalExpression(mode));
    assert.equal(mode.condition.getText(), 'this.headerPresentationOnly');
    assert.equal(mode.whenTrue.getText(), hidden);
    assert.equal(mode.whenFalse.getText(), visible);
  }

  for (const [file, body, predicate] of [
    ['ui/layout/ReaderStandardPage.ets', 'build', 'nativeSecondary'],
    ['features/reading/ui/ReaderFullDirectory.ets', 'directoryFrame', 'nativeTitle'],
  ]) {
    const frame = component(method(file, body), 'ReaderPageScaffold').arguments[0];
    expectCall(property(frame, 'headerPresentationOnly'), predicate, 'this');
  }
});

test('the full directory shares the native title contract and preserves the legacy centered slot budget', () => {
  const file = 'features/reading/ui/ReaderFullDirectory.ets';
  const header = component(privateBuilder(file, 'directoryHeader'), 'PageBackBar').arguments[0];
  assert.equal(property(header, 'centered').kind, ts.SyntaxKind.TrueKeyword);
  assert.equal(property(header, 'balancedCenteredSlots').kind, ts.SyntaxKind.TrueKeyword);
  assert.equal(property(header, 'trailingWidthVp').text, '96');
  assert.equal(property(header, 'secondaryChrome').getText(), 'this.secondaryChrome');
  expectCall(property(header, 'secondaryActions'), 'secondaryActions', 'this');
  expectCall(property(header, 'subtitle'), 'subtitle', 'this');
  expectBuilder(header, 'trailing', 'directoryHeaderTrailing');
  assert.match(property(header, 'secondaryHeaderCovered').getText(),
    /^!this\.interactive \|\| this\.leaving \|\| this\.mangaMenu \|\|\s*this\.mangaCloseTimer >= 0$/);
  const directory = parse(`entry/src/main/ets/${file}`);
  const timer = one(ownerDeclaration(directory, 'ReaderFullDirectory').members.filter(node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'mangaCloseTimer'), 'observed popup drain timer');
  assert.ok(ts.getDecorators(timer)?.some(node => node.expression.getText() === 'State'));
  const back = method(file, 'back');
  const draining = one(descendants(back, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.mangaCloseTimer >= 0'), 'consume Back during Manga popup drain');
  assert.equal(draining.thenStatement.expression.kind, ts.SyntaxKind.TrueKeyword);
  const close = method(file, 'requestMangaClose');
  const timeout = one(descendants(close, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'setTimeout'), 'timed close shares completion');
  assert.deepEqual(expectCall(timeout.arguments[0].body, 'finishMangaMenu', 'this').map(node => node.getText()),
    ['opening', 'generation']);
  const popup = component(privateBuilder(file, 'mangaDownloadMenu'), 'ReaderMangaDownloadPopup').arguments[0];
  const closed = property(popup, 'onClosed');
  assert.ok(ts.isArrowFunction(closed));
  assert.deepEqual(expectCall(closed.body, 'finishMangaMenu', 'this').map(node => node.getText()),
    ['$$.opening', 'generation']);
  const finish = method(file, 'finishMangaMenu');
  const [retired, cleanup] = finish.statements;
  assert.ok(ts.isIfStatement(retired) && ts.isReturnStatement(retired.thenStatement));
  assert.equal(retired.expression.getText(),
    '!this.mounted || opening !== this.opening() || generation !== this.mangaGeneration');
  expectCall(cleanup.expression, 'closeMangaMenu', 'this');
  const restore = one(descendants(finish, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'context.postFrameCallback'), 'restore focus after the title is rendered');
  const frameCallback = restore.arguments[0];
  assert.ok(ts.isNewExpression(frameCallback));
  assert.equal(frameCallback.expression.getText(), 'ReaderPostLayoutFrame');
  const [sameAction] = frameCallback.arguments[1].body.statements;
  assert.ok(ts.isIfStatement(sameAction) && ts.isReturnStatement(sameAction.thenStatement));
  assert.equal(sameAction.expression.getText(),
    '!this.catalogCurrent(opening) || this.mangaGeneration !== closedGeneration || !this.nativeTitle()');
  const focus = one(descendants(frameCallback, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'context.getFocusController().requestFocus'), 'return to real title action');
  assert.equal(focus.arguments[0].getText(), "'reader-manga-download:' + opening");
  const popupAnchor = component(method('features/manga/ui/ReaderMangaDownloadPopup.ets', 'build'), 'Button');
  assert.equal(modifier(popupAnchor, 'focusable')[0].getText(), '!this.anchorOnly');
  const [open] = modifier(popupAnchor, 'onClick');
  assert.ok(ts.isArrowFunction(open) && ts.isBlock(open.body));
  const clickCondition = one(open.body.statements, 'popup open admission');
  assert.ok(ts.isIfStatement(clickCondition));
  assert.equal(clickCondition.expression.getText(), 'this.mounted && !this.anchorOnly');

  const [surrogate] = components(method(file, 'build'), 'Row');
  assert.equal(property(modifier(surrogate, 'padding')[0], 'right').getText(),
    'readerSecondaryActionPadding(readerWindowMetrics()) + READER_FLOATING_ACTION_DISC_MARGIN_VP');

  const frame = component(privateBuilder(file, 'directoryFrame'), 'ReaderPageScaffold');
  assert.equal(property(frame.arguments[0], 'headerMeasurementKey').getText(), 'this.metricsRevision');
  const measuredHeader = property(frame.arguments[0], 'onHeaderHeightChange');
  const [oldHeader] = measuredHeader.body.statements;
  assert.ok(ts.isIfStatement(oldHeader) && ts.isReturnStatement(oldHeader.thenStatement));
  assert.equal(oldHeader.expression.getText(), '!this.mounted || key !== this.metricsRevision || this.nativeTitle() || height <= 0');
  assert.deepEqual(expectCall(modifier(frame, 'onAreaChange')[0], 'viewportAreaHandler', 'this').map(node => node.getText()),
    ['this.metricsRevision', 'this.mountIdentity']);
  const measuredViewport = one(method(file, 'viewportAreaHandler').statements, 'mount-bound viewport measurement');
  const [oldViewport] = measuredViewport.expression.body.statements;
  assert.ok(ts.isIfStatement(oldViewport) && ts.isReturnStatement(oldViewport.thenStatement));
  assert.equal(oldViewport.expression.getText(), '!this.mounted || mount !== this.mountIdentity || revision !== this.metricsRevision');
  const catalog = method(file, 'catalog');
  const inlineActions = one(descendants(catalog, node => ts.isIfStatement(node) &&
    node.expression.getText() === "this.offlineMenu && this.sourceId !== 'local'"), 'inline offline actions');
  const buttons = components(inlineActions.thenStatement, 'ReaderButton');
  assert.deepEqual(buttons.map(node => property(node.arguments[0], 'label').text),
    ['下载本书', '缓存管理', '清除本书离线']);

  const destination = 'features/reading/ui/ReaderDirectoryDestination.ets';
  const mount = one(method(destination, 'build').statements, 'retained reader directory stacks once per route');
  assert.ok(ts.isIfStatement(mount));
  assert.equal(mount.expression.getText(), "this.catalogContext === 'reader'");
  const stack = component(mount.thenStatement, 'ReaderRouteStackSurface').arguments[0];
  assert.equal(property(stack, 'route').text, 'directory');
  assert.equal(property(stack, 'initialRoot').text, 'reading');
});

test('each secondary scroll body reaches one veil carrier and native paint does not add another blur', () => {
  const standardPath = 'ui/layout/ReaderStandardPage.ets';
  const standard = parse(`entry/src/main/ets/${standardPath}`);
  const standardCarrier = component(standard, 'ReaderImmersiveTopContent');
  const custom = one(method(standardPath, 'pageBody').statements, 'one body carrier routing decision');
  assert.ok(ts.isIfStatement(custom) && ts.isIfStatement(custom.elseStatement));
  assert.equal(custom.expression.getText(), "this.scrollOwner === 'custom'");
  expectCall(one(custom.thenStatement.statements, 'custom body').expression, 'customScrollBody', 'this');
  const refresh = method(standardPath, 'refreshGeometry');
  assert.deepEqual(descendants(refresh, node => ts.isIdentifier(node) && node.text === 'onCustomScrollLayout'), []);
  one(descendants(refresh, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.requestCustomScrollLayout'), 'geometry schedules custom scroll layout');
  const publisher = method(standardPath, 'requestCustomScrollLayout');
  const frame = one(descendants(publisher, node => ts.isNewExpression(node) &&
    node.expression.getText() === 'ReaderPostLayoutFrame'), 'post-layout frame');
  const receiver = one(descendants(publisher, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onCustomScrollLayout'), 'custom scroll receive call');
  assert.equal(one(descendants(frame.arguments[1], node => node === receiver), 'receive inside frame'), receiver);
  expectCall(receiver.arguments[0], 'scrollLayout', 'this');
  const mounting = custom.elseStatement;
  assert.equal(mounting.expression.getText(),
    "this.secondaryChrome !== undefined || (this.scrollOwner !== 'native-list' && this.immersiveTitle.length > 0)");
  assert.equal(component(mounting.thenStatement, 'ReaderImmersiveTopContent').getText(), standardCarrier.getText());
  expectCall(one(mounting.elseStatement.statements, 'ordinary body without carrier').expression, 'scrollBody', 'this');
  const enabled = property(standardCarrier.arguments[0], 'immersiveEnabled');
  assert.ok(ts.isBinaryExpression(enabled));
  assert.equal(enabled.operatorToken.kind, ts.SyntaxKind.BarBarToken);
  expectCall(enabled.left, 'usesImmersiveTop', 'this');
  expectCall(enabled.right, 'nativeSecondary', 'this');
  expectBuilder(standardCarrier.arguments[0], 'content', 'scrollBody');
  const scrollHost = component(method(standardPath, 'scrollContent'), 'ReaderPageScrollHost');
  const offset = property(scrollHost.arguments[0], 'onScrollOffsetChange');
  assert.ok(ts.isArrowFunction(offset));
  assert.equal(expectCall(offset.body, 'updateTopFade', 'this')[0].getText(), 'offset');
  const fade = method(standardPath, 'updateTopFade');
  const projectedFade = one(descendants(fade, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerTopFadeProgress'), 'scroll offset to veil progress');
  assert.equal(projectedFade.arguments[0].getText(), 'offset');
  const earlyExit = one(fade.statements.filter(node =>
    ts.isIfStatement(node) && ts.isReturnStatement(node.thenStatement)), 'ineligible fade exits before projection');
  assert.equal(earlyExit.expression.getText(), 'this.secondaryChrome === undefined && !this.usesImmersiveTop()');
  assert.equal(earlyExit.thenStatement.expression, undefined);
  assert.ok(earlyExit.getStart() < projectedFade.getStart());

  const detail = parse('entry/src/main/ets/features/reading/ui/LocalBookDetail.ets');
  const detailPage = component(detail, 'ReaderStandardPage').arguments[0];
  const customBody = property(detailPage, 'customScrollBody');
  expectCall(one(customBody.body.statements, 'detail body').expression, 'immersionBody', 'this');
  const onLayout = property(detailPage, 'onCustomScrollLayout');
  assert.ok(ts.isArrowFunction(onLayout));
  assert.equal(expectCall(onLayout.body, 'acceptHeroInsets', 'this')[0].getText(), 'layout');
  assert.equal(property(detailPage, 'secondaryChrome').getText(), 'this.secondaryChrome');
  const detailOwner = property(detailPage, 'scrollOwner');
  assert.ok(ts.isConditionalExpression(detailOwner));
  expectCall(detailOwner.condition, 'narrowHero', 'this');
  assert.equal(detailOwner.whenTrue.text, 'custom');
  assert.equal(detailOwner.whenFalse.text, 'page');
  const detailCarrier = component(detail, 'ReaderImmersiveTopContent').arguments[0];
  expectCall(property(detailCarrier, 'effects'), 'heroQuality', 'this');
  assert.equal(property(detailCarrier, 'translucentVeil').kind, ts.SyntaxKind.TrueKeyword);
  expectCall(property(detailCarrier, 'progress'), 'readerTopFadeProgress');
  expectCall(property(detailCarrier, 'bottomBlurBand'), 'detailBottomBlurBand', 'this');

  for (const file of [
    'features/settings/ui/SettingsPage.ets',
    'features/bookshelf/ui/BookshelfSecondary.ets',
    'features/settings/ui/RulesManagementPage.ets',
    'features/sync/ui/SyncSurface.ets',
    'features/sync/ui/ReaderWebDavConfigPage.ets',
    'features/downloads/ui/SharedDownloadScene.ets',
  ]) {
    const tree = parse(`entry/src/main/ets/${file}`);
    const body = components(tree, 'ReaderStandardPage');
    assert.ok(body.length > 0, file);
    for (const page of body) assert.ok(page.arguments[0].properties.some(node =>
      node.name?.getText() === 'secondaryChrome'), file);
    assert.equal(components(tree, 'ReaderImmersiveTopContent').length, 0, file);
  }

  const source = parse('entry/src/main/ets/features/source/ui/SourceJourneySurface.ets');
  const sourceChrome = component(source, 'SourceJourneyPageChrome');
  expectCall(property(sourceChrome.arguments[0], 'bottomSafeInset'), 'bottomSafeInset', 'this');
  const sourceInsets = one(ownerDeclaration(source, 'SourceJourneySurface').members.filter(node =>
    ts.isMethodDeclaration(node) && node.name.getText() === 'bottomSafeInset'), 'bottomSafeInset').body;
  const metrics = one(descendants(sourceInsets, ts.isVariableDeclaration), 'window metrics');
  expectCall(metrics.initializer, 'metrics', 'ReaderWindowCoordinator');
  const bottomInsets = expectCall(one(descendants(sourceInsets, ts.isReturnStatement), 'bottom inset').expression, 'max', 'Math');
  assert.equal(expectCall(bottomInsets[0], 'readerInteractiveSafeBottom')[0].getText(), metrics.name.getText());
  assert.equal(expectCall(bottomInsets[1], 'readerStableInteractiveSafeBottom')[0].getText(), metrics.name.getText());
  const sourcePath = 'features/source/ui/SourceJourneyPageChrome.ets';
  const sourceViewport = component(method(sourcePath, 'page'), 'Column');
  assert.equal(descendants(modifier(sourceViewport, 'padding')[0], node =>
    ts.isPropertyAssignment(node) && node.name.getText() === 'bottom').length, 0,
  'SourceJourneyPageChrome outer Column must leave bottom inset to scrolling panes');

  const directory = parse('entry/src/main/ets/features/reading/ui/ReaderFullDirectory.ets');
  assert.equal(components(directory, 'ReaderStandardPage').length, 0);
  for (const tree of [
    standard, directory, parse(`entry/src/main/ets/${sourcePath}`),
  ]) {
    const carrier = component(tree, 'ReaderImmersiveTopContent');
    expectCall(property(carrier.arguments[0], 'effects'), 'isReaderRealtimeBlurEnabled');
    assert.equal(descendants(tree, node => ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'linearGradientBlur').length, 0);
  }
});

test('detail synopsis aligns its quote rule beside the measured body and keeps the paper fade in the text stack', () => {
  const file = 'features/reading/ui/DetailSynopsis.ets';
  const row = component(privateBuilder(file, 'summaryText'), 'Row');
  assert.equal(property(row.arguments[0], 'space').text, '10');
  assert.equal(row.body.statements.length, 2);
  const [quoteChild, contentChild] = row.body.statements;
  const quote = component(quoteChild, 'Column');
  assert.equal(modifier(quote, 'width')[0].text, '2.5');
  assert.equal(modifier(quote, 'borderRadius')[0].text, '1.25');
  assert.equal(modifier(quote, 'alignSelf')[0].getText(), 'ItemAlign.Stretch');
  assert.equal(property(modifier(quote, 'margin')[0], 'top').text, '3');
  assert.equal(property(modifier(quote, 'margin')[0], 'bottom').text, '3');
  assert.equal(expectCall(modifier(quote, 'backgroundColor')[0], 'readerAppColor')[0].text, 'TOK_PRIMARY_DARK');
  const opacity = modifier(quote, 'opacity')[0];
  assert.ok(ts.isConditionalExpression(opacity));
  assert.equal(opacity.condition.getText(), "this.scheme === 'night'");
  assert.equal(opacity.whenTrue.text, '0.44');
  assert.equal(opacity.whenFalse.text, '0.36');
  assert.equal(modifier(quote, 'accessibilityLevel')[0].text, 'no');
  assert.equal(modifier(quote, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');

  const contentColumn = one(components(contentChild, 'Column').filter(node => node.body !== undefined), 'content column');
  assert.equal(modifier(contentColumn, 'layoutWeight')[0].text, '1');
  assert.equal(modifier(contentColumn, 'alignItems')[0].getText(), 'HorizontalAlign.Start');
  const body = component(contentColumn.body, 'Stack');
  assert.equal(modifier(body, 'width')[0].text, '100%');
  const [areaChanged] = modifier(body, 'onAreaChange');
  assert.ok(ts.isArrowFunction(areaChanged));
  expectCall(expectCall(areaChanged.body, 'updateTextWidth', 'this')[0], 'readerPageAreaLength');
  expectCall(modifier(component(body, 'Column'), 'linearGradient')[0], 'paperFade', 'this');
  const toggleIf = one(contentColumn.body.statements.filter(ts.isIfStatement), 'toggle inside quote column');
  expectCall(toggleIf.thenStatement.expression, 'toggle', 'this');
});

test('detail hero backdrop follows the paper seam and only expands into the top safe area', () => {
  const file = 'features/reading/ui/DetailCoverHeroStage.ets';
  const [backdrop, artwork] = components(privateBuilder(file, 'backdrop'), 'Stack');
  const height = modifier(backdrop, 'height')[0];
  assert.deepEqual(expectCall(height, 'resolveDetailCoverBackdropHeight').map(node => node.getText()),
    ['this.geometry.sheetTop', 'this.scrollOffset', '$$.motion']);
  const safeArea = modifier(backdrop, 'expandSafeArea')[1];
  assert.deepEqual(safeArea.elements.map(node => node.getText()), ['SafeAreaEdge.TOP']);
  assert.equal(property(modifier(backdrop, 'scale')[0], 'centerY').text, '0');
  assert.equal(modifier(artwork, 'clip')[0].kind, ts.SyntaxKind.TrueKeyword);
  const image = component(artwork.body, 'Image');
  assert.equal(modifier(image, 'autoResize')[0].kind, ts.SyntaxKind.TrueKeyword);
  assert.equal(modifier(image, 'objectFit')[0].getText(), 'ImageFit.Cover');

  const detail = method('features/reading/ui/LocalBookDetail.ets', 'heroDocuments');
  const paper = one(components(detail, 'Column').filter(node => node.arguments.length > 0), 'scrolling paper');
  const rounding = modifier(paper, 'borderRadius')[0];
  for (const corner of ['topLeft', 'topRight']) {
    assert.equal(property(rounding, corner).getText(), 'DETAIL_PAPER_TOP_RADIUS');
  }
  const [paperColor] = expectCall(modifier(paper, 'backgroundColor')[0], 'readerAppColor');
  assert.equal(paperColor.text, 'TOK_PAPER');
  const pageStyle = method('ui/layout/ReaderStandardPage.ets', 'frameStyle');
  const pageBackground = one(descendants(pageStyle, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'pageBackground'), 'scaffold paper color');
  assert.equal(expectCall(pageBackground.initializer, 'readerAppColor')[0].text, paperColor.text);
});

test('detail synopsis toggle compresses its visual lane and retains the shared 44vp hit target', () => {
  const file = 'features/reading/ui/DetailSynopsis.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const height = one(descendants(tree, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'DETAIL_SYNOPSIS_TOGGLE_HEIGHT'), 'toggle visual height');
  assert.equal(height.initializer.text, '26');
  const button = component(privateBuilder(file, 'toggle'), 'Button');
  const toggleRow = component(button.body, 'Row');
  assert.equal(modifier(toggleRow, 'width')[0].text, '100%');
  assert.equal(modifier(toggleRow, 'justifyContent')[0].getText(), 'FlexAlign.Start');
  const minHeight = property(modifier(button, 'constraintSize')[0], 'minHeight');
  assert.equal(minHeight.getText(), height.name.getText());
  assert.equal(property(modifier(button, 'margin')[0], 'top').text, '3');
  assert.deepEqual(expectCall(modifier(button, 'responseRegion')[0], 'readerUnionTouchRegion')
    .map(node => node.getText()), ["'100%'", height.name.getText()]);
  const layout = component(method(file, 'build'), 'Column');
  assert.equal(layout.arguments.length, 0, 'the heading and button own their distinct vertical gaps');
  assert.equal(property(modifier(layout, 'padding')[0], 'bottom').getText(),
    "this.synopsis.kind === 'long' ? (READER_ACTION_MIN_TARGET - DETAIL_SYNOPSIS_TOGGLE_HEIGHT) / 2 : 0");
  const targets = parse('entry/src/main/ets/ui/controls/ReaderActionAccessibility.ets');
  const target = one(descendants(targets, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'READER_ACTION_MIN_TARGET'), 'shared minimum touch target');
  assert.equal(target.initializer.text, '44');
});

test('detail actions paint the delayed shortcut or the fixed dock button without enabling native press', () => {
  const detail = 'features/reading/ui/';
  for (const [file, builder] of [
    ['DetailDirectorySummary', 'latestRow'], ['DetailDirectorySummary', 'readingCard'], ['DetailSynopsis', 'toggle'],
    ['LocalBookDetail', 'sourceSwitchPill'], ['DetailDirectorySummary', 'heading'],
  ]) {
    const button = component(privateBuilder(detail + file + '.ets', builder), 'Button');
    const hit = modifier(button, 'onTouch')[0];
    assert.ok(ts.isArrowFunction(hit));
    const observe = one(descendants(hit, node => ts.isCallExpression(node) &&
      node.expression.getText() === 'this.rowPress.observe'), builder);
    const inner = ['sourceSwitchPill', 'heading'].includes(builder);
    const paint = inner ? component(button.body, 'Row') : button;
    if (inner) assert.equal(modifier(paint, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
    const feedback = modifier(paint, 'attributeModifier')[0];
    assert.ok(ts.isNewExpression(feedback) && feedback.expression.getText() === 'ReaderPressFeedback');
    assert.equal(feedback.arguments[6].kind, ts.SyntaxKind.FalseKeyword);
    if (file !== 'DetailSynopsis') {
      assert.equal(feedback.arguments[5].getText(), 'this.pressedKey === ' + observe.arguments[1].getText());
    } else {
      assert.equal(feedback.arguments[5].getText(), 'this.pressed');
    }
  }
  for (const [owner, builder] of [['DetailActionDock', 'primaryButton'], ['DetailShelfButton', 'build']]) {
    const button = component(method(detail + 'DetailActionDock.ets', builder, owner), 'Button');
    const feedback = modifier(button, 'attributeModifier')[0];
    assert.equal(feedback.arguments[6].kind, ts.SyntaxKind.FalseKeyword);
    const pointer = component(modifier(button, 'onTouch')[0], 'readerPressPointer');
    assert.equal(pointer.arguments[1].getText(), 'this.pressPointer');
    for (const [attr, fn] of [['scale', 'readerPressScale'], ['opacity', 'readerPressOpacity']]) {
      const [pressed, reduced] = expectCall(modifier(button, attr)[0], fn);
      assert.equal(pressed.getText(), feedback.arguments[5].getText());
      assert.equal(reduced.getText(), 'this.reduceMotion');
    }
  }
});

test('manga buttons use the shared clock and keep source and selected more surfaces at rest', () => {
  const file = 'features/manga/ui/MangaReadingSurface.ets';
  const tree = parse('entry/src/main/ets/' + file);
  const buttons = components(tree, 'Button');
  assert.ok(buttons.length > 0);
  for (const button of buttons) {
    assert.equal(property(button.arguments.at(-1), 'stateEffect').kind, ts.SyntaxKind.FalseKeyword);
    expectCall(modifier(button, 'mangaPress')[0], 'buttonMotion', 'this');
    expectCall(modifier(button, 'attributeModifier')[0], 'buttonFeedback', 'this');
  }
  const controls = components(privateBuilder(file, 'topBarActions'), 'Button');
  assert.equal(controls.length, 2);
  const [source, more] = controls.map(button =>
    expectCall(modifier(button, 'attributeModifier')[0], 'buttonFeedback', 'this')[1]);
  assert.equal(expectCall(source, 'readerAppColor')[0].text, 'TOK_SURFACE_FIELD');
  assert.ok(ts.isConditionalExpression(more));
  assert.equal(more.condition.getText(), 'this.more');
  assert.equal(expectCall(more.whenTrue, 'readerAppColor')[0].text, 'TOK_READ_ACTIVE_SOFT');
  assert.equal(more.whenFalse.getText(), 'Color.Transparent');
  const motion = one(tree.statements.filter(node => ts.isFunctionDeclaration(node) &&
    node.name?.text === 'mangaPress'), 'manga button motion');
  for (const fn of ['readerPressScale', 'readerPressOpacity', 'readerPressAnimation']) {
    assert.equal(component(motion, fn).arguments.at(fn === 'readerPressAnimation' ? 0 : 1).getText(), 'motion.reduceMotion');
  }
  const feedback = one(descendants(method(file, 'buttonFeedback'), ts.isNewExpression), 'press overlay');
  assert.equal(feedback.arguments[0].getText(), 'surface');
  assert.equal(feedback.arguments[5].getText(), 'pressed');
  assert.equal(feedback.arguments[6].kind, ts.SyntaxKind.FalseKeyword);
});

function assertMangaSettingsViewBinding(tree) {
  const surface = ownerDeclaration(tree, 'MangaReadingSurface');
  const member = (name, kind) => one(surface.members.filter(node => kind(node) && node.name?.getText() === name), name);
  const mount = member('aboutToAppear', ts.isMethodDeclaration).body;
  const hydrate = one(descendants(mount, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'syncWhenReady'), 'mount settings readback');
  const receiver = hydrate.expression.expression;
  assert.ok(ts.isPropertyAccessExpression(receiver) && receiver.expression.kind === ts.SyntaxKind.ThisKeyword);
  const coordinator = member(receiver.name.text, ts.isPropertyDeclaration).initializer;
  assert.ok(ts.isNewExpression(coordinator) && coordinator.expression.getText() === 'MangaReadingPreferencesCoordinator');

  assert.equal(hydrate.arguments.length, 4, 'the settings coordinator receives the gateway, owner, fit and painter');
  const [gateway, owner, hint, present] = hydrate.arguments;
  const gatewayBinding = one(descendants(mount, node => ts.isVariableDeclaration(node) && node.name.getText() === gateway.getText()),
    'mount settings gateway');
  assert.equal(gatewayBinding.initializer?.getText(), 'this.settingsGateway');
  assert.ok(ts.isCallExpression(owner) && ts.isPropertyAccessExpression(owner.expression) &&
    owner.expression.expression.kind === ts.SyntaxKind.ThisKeyword, 'mount must pass the surface owner directly');
  assert.deepEqual(owner.arguments.map(node => node.getText()), [gateway.getText()]);

  // Only gateway presence may gate the call at mount. The asynchronous owner
  // cannot inherit a second gate from a catch, promise callback or chapter branch.
  for (let parent = hydrate.parent; parent !== mount; parent = parent.parent) {
    assert.ok(!ts.isArrowFunction(parent) && !ts.isFunctionExpression(parent), 'mount settings readback is direct');
    if (ts.isIfStatement(parent)) {
      const gate = parent.expression;
      assert.ok(ts.isBinaryExpression(gate) && gate.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
        gate.left.getText() === gateway.getText() && gate.right.getText() === 'undefined', 'mount gate only checks gateway presence');
    }
  }

  const ownerFactory = member(owner.expression.name.text, ts.isMethodDeclaration);
  assert.equal(ownerFactory.parameters.length, 1);
  const gatewayParameter = ownerFactory.parameters[0].name.getText();
  const callback = one(ownerFactory.body.statements.filter(ts.isReturnStatement), 'settings owner').expression;
  assert.ok(ts.isArrowFunction(callback) && !ts.isBlock(callback.body));
  const captures = new Map(descendants(ownerFactory.body, ts.isVariableDeclaration)
    .map(binding => [binding.name.getText(), binding.initializer?.getText()]));
  const terms = node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ?
    [...terms(node.left), ...terms(node.right)] : [node];
  const facts = terms(callback.body).map(node => {
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return node.getText();
    const sides = [node.left.getText(), node.right.getText()];
    const field = sides.find(side => ['this.settingsGateway', 'this.sourceId', 'this.bookId'].includes(side));
    if (field === undefined) return node.getText();
    const identity = sides.find(side => side !== field);
    const matches = field === 'this.settingsGateway' ? identity === gatewayParameter : captures.get(identity) === field;
    return matches ? field : node.getText();
  });
  assert.deepEqual(facts.sort(), ['this.bookId', 'this.isReaderIdentityCurrent()', 'this.mounted', 'this.settingsGateway', 'this.sourceId'],
    'settings owner binds the live gateway, source and book, independent of chapter generation');

  const callbackExpression = (node, acceptsStatement = ts.isReturnStatement) => {
    if (!ts.isArrowFunction(node)) return undefined;
    if (!ts.isBlock(node.body)) return node.body;
    const [statement] = node.body.statements;
    return node.body.statements.length === 1 && acceptsStatement(statement) ? statement.expression : undefined;
  };
  const fit = callbackExpression(hint);
  assert.ok(fit && ts.isPropertyAccessExpression(fit) && fit.name.text === 'fit' && fit.questionDotToken &&
    ts.isCallExpression(fit.expression) && fit.expression.arguments.length === 0, 'read the fit hint from the current manga controller');
  const displayHints = fit.expression.expression;
  assert.ok(ts.isPropertyAccessExpression(displayHints) && displayHints.name.text === 'displayHints' &&
    displayHints.questionDotToken && ts.isPropertyAccessExpression(displayHints.expression) &&
    displayHints.expression.expression.kind === ts.SyntaxKind.ThisKeyword && displayHints.expression.name.text === 'controller',
  'read the fit hint from the current manga controller');

  const publishView = callbackExpression(present, statement =>
    ts.isReturnStatement(statement) || ts.isExpressionStatement(statement));
  assert.ok(ts.isArrowFunction(present) && present.parameters.length === 1 && publishView &&
    ts.isCallExpression(publishView) && ts.isPropertyAccessExpression(publishView.expression) &&
    publishView.expression.expression.kind === ts.SyntaxKind.ThisKeyword && publishView.arguments.length === 1 &&
    ts.isIdentifier(publishView.arguments[0]) && publishView.arguments[0].text === present.parameters[0].name.getText(),
  'forward the admitted settings view to the manga painter');
  const painter = member(publishView.expression.name.text, ts.isMethodDeclaration);
  const painterInput = one(painter.parameters, 'manga painter input').name.getText();
  const fitWrites = descendants(painter.body, node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText() === 'this.fitMode' &&
    ts.isPropertyAccessExpression(node.right) && node.right.expression.getText() === painterInput && node.right.name.text === 'fitMode');
  const writesChangedFit = write => {
    const statement = write.parent;
    if (!ts.isExpressionStatement(statement)) return false;
    if (statement.parent === painter.body) return true;
    const branch = ts.isBlock(statement.parent) ? statement.parent : statement;
    const guard = branch.parent;
    if (!ts.isIfStatement(guard) || guard.parent !== painter.body || !ts.isBinaryExpression(guard.expression)) return false;
    const { left, operatorToken, right } = guard.expression;
    const operands = [left.getText(), right.getText()];
    if (!operands.includes(write.left.getText()) || !operands.includes(write.right.getText())) return false;
    return (guard.thenStatement === branch && operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) ||
      (guard.elseStatement === branch && operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken);
  };
  const fitWrite = fitWrites.find(writesChangedFit);
  assert.ok(fitWrite, 'the manga painter applies the admitted fit mode when it changes');

  return { mount, owner, ownerFactory, callback, hint, present, publishView, painter, fitWrite };
}

test('manga mount sends late settings to the current view independently of chapter generation', () => {
  const file = 'entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets';
  const tree = parse(file);
  const { mount, owner, ownerFactory, callback } = assertMangaSettingsViewBinding(tree);
  const source = tree.getFullText();
  const mountStart = mount.getStart() + 1;
  const oldMountBinding = source.slice(0, mountStart) + 'const appearGeneration = this.generation;\n' +
    source.slice(mountStart, owner.getStart()) + '(): boolean => this.current(appearGeneration) && ' +
    owner.getText() + '()' + source.slice(owner.end);
  assert.throws(() => assertMangaSettingsViewBinding(parse(file, oldMountBinding)),
    /must pass the surface owner directly/);

  const returnStart = callback.body.getStart();
  const oldOwnerGate = source.slice(0, returnStart) + 'this.current(appearGeneration) && ' + source.slice(returnStart);
  const factoryStart = ownerFactory.body.getStart() + 1;
  const restoredOldGate = oldOwnerGate.slice(0, factoryStart) + 'const appearGeneration = this.generation;\n' + oldOwnerGate.slice(factoryStart);
  assert.throws(() => assertMangaSettingsViewBinding(parse(file, restoredOldGate)),
    /independent of chapter generation/);

  const renamed = source.replaceAll(ownerFactory.name.getText(), 'activeSettingsView');
  assert.doesNotThrow(() => assertMangaSettingsViewBinding(parse(file, renamed)));
});

test('manga mount supplies live fit hints and forwards the admitted view to the painter', () => {
  const file = 'entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets';
  const tree = parse(file);
  const { hint, present, publishView, painter } = assertMangaSettingsViewBinding(tree);
  const source = tree.getFullText();
  const replaceNode = (node, text) => source.slice(0, node.getStart()) + text + source.slice(node.end);
  assert.throws(() => assertMangaSettingsViewBinding(parse(file, replaceNode(present, '(): void => {}'))),
    /forward the admitted settings view/);
  assert.throws(() => assertMangaSettingsViewBinding(parse(file, replaceNode(hint, '(): undefined => undefined'))),
    /current manga controller/);
  assert.throws(() => assertMangaSettingsViewBinding(parse(file, replaceNode(hint,
    '(): undefined => { this.controller?.displayHints()?.fit; }'))),
    /current manga controller/);
  assert.doesNotThrow(() => assertMangaSettingsViewBinding(parse(file, replaceNode(hint,
    "(): 'width' | 'contain' | undefined => { return this.controller?.displayHints()?.fit; }"))));
  assert.doesNotThrow(() => assertMangaSettingsViewBinding(parse(file, replaceNode(present,
    '(preferences: MangaReadingPreferencesView): void => { this.' + painter.name.getText() + '(preferences); }'))));
  assert.throws(() => assertMangaSettingsViewBinding(parse(file, replaceNode(present,
    '(view: MangaReadingPreferencesView): void => this.applyMangaPreferencesView(this.prefsCoordinator.currentView())'))),
    /forward the admitted settings view/);

  const parameter = present.parameters[0].name;
  const forwarded = publishView.arguments[0];
  const renamedParameter = source.slice(0, parameter.getStart()) + 'preferences' +
    source.slice(parameter.end, forwarded.getStart()) + 'preferences' + source.slice(forwarded.end);
  const renamedPainter = renamedParameter.replaceAll(painter.name.getText(), 'renderMangaPreferences');
  assert.doesNotThrow(() => assertMangaSettingsViewBinding(parse(file, renamedPainter)));
});

test('manga settings painter applies a changed fit mode', () => {
  const file = 'entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets';
  const tree = parse(file);
  const { fitWrite } = assertMangaSettingsViewBinding(tree);
  const source = tree.getFullText();
  const statement = fitWrite.parent;
  const branch = ts.isBlock(statement.parent) ? statement.parent : statement;
  const replace = ts.isIfStatement(branch.parent) ? branch.parent : statement;
  const variant = text => parse(file, source.slice(0, replace.getStart()) + text + source.slice(replace.end));
  const assignment = statement.getText();
  const currentFit = fitWrite.left.getText();
  const admittedFit = fitWrite.right.getText();
  assert.throws(() => assertMangaSettingsViewBinding(variant(
    'if (' + currentFit + ' === ' + admittedFit + ') { ' + assignment + ' }')),
    /painter applies the admitted fit mode when it changes/);
  assert.doesNotThrow(() => assertMangaSettingsViewBinding(variant(assignment)));
  assert.doesNotThrow(() => assertMangaSettingsViewBinding(variant(
    'if (' + admittedFit + ' !== ' + currentFit + ') { ' + assignment + ' }')));
});

test('manga fit changes and back-to-reset-zoom refresh the existing visible tile window', () => {
  const file = 'features/manga/ui/MangaReadingSurface.ets';
  const call = (scope, name) => one(descendants(scope, node => ts.isCallExpression(node) &&
    node.expression.getText() === `this.${name}`), name);
  const fit = method(file, 'applyMangaPreferencesView');
  const fitChanged = one(descendants(fit, node => ts.isIfStatement(node) && node.expression.getText() === 'directionChanged || fitChanged'),
    'effective fit changed');
  call(fitChanged.thenStatement, 'clampPan');
  call(fitChanged.thenStatement, 'refreshTileResolution');

  const back = one(descendants(parse('entry/src/main/ets/' + file),
    node => ts.isIfStatement(node) && node.expression.getText() === "action === 'resetZoom'"), 'return/back resets zoom');
  const reset = call(back.thenStatement, 'resetZoom');
  const refresh = call(back.thenStatement, 'refreshTileResolution');
  assert.ok(reset.getStart() < refresh.getStart(), 'replan after zoom is reset');
  const plan = component(method(file, 'observeRegion'), 'resolveMangaVisibleTileWindow');
  assert.equal(property(plan.arguments[0], 'fit').getText(), 'this.effectiveFit()');
  assert.equal(property(plan.arguments[0], 'zoom').getText(), 'this.zoom');
  call(method(file, 'refreshTileResolution'), 'observeRegion');
});

test('reader more sheet keeps the backing mode until the matching close and revokes input first', () => {
  const file = 'features/reading/ui/ReaderControlPanelHost.ets';
  const body = name => method(file, name, 'ReaderControlPanel');
  const sheet = component(body('MoreDetailsSheet'), 'ReaderBottomSheet').arguments[0];
  const visible = property(sheet, 'visible');
  assert.equal(visible.getText(), 'this.moreSheetVisible');
  assert.equal(property(sheet, 'drainPendingClose').kind, ts.SyntaxKind.TrueKeyword);
  const [generation] = expectCall(property(sheet, 'onClosed').body, 'finishMoreSheet', 'this');
  assert.equal(generation.getText(), 'generation');
  const header = component(body('moreDetailsHeader'), 'ReaderBoundedSurfaceHeader').arguments[0];
  assert.equal(property(header, 'actionEnabled').getText(), visible.getText());
  const dismiss = property(sheet, 'onRequestClose').body;
  const titleDismiss = property(header, 'onClose').body;
  for (const action of [dismiss, titleDismiss]) {
    const [opening] = expectCall(action, 'closeMoreSheet', 'this');
    assert.equal(opening.getText(), generation.getText());
  }
  const assignments = scope => descendants(scope, node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken);
  const close = assignments(body('closeMoreSheet'));
  const stopPreview = one(descendants(body('closeMoreSheet'), node => ts.isObjectLiteralExpression(node) &&
    node.properties.some(prop => prop.name?.getText() === 'kind' && prop.initializer?.text === 'ttsAuditionStop')),
    'stop active audition before retiring the editor');
  assert.ok(stopPreview.getStart() < close[0].getStart());
  assert.ok(close.some(expr => expr.left.getText() === visible.getText() && expr.right.kind === ts.SyntaxKind.FalseKeyword));
  assert.ok(!close.some(expr => expr.left.getText() === 'this.moreSheetMode'));
  const finish = body('finishMoreSheet');
  const guard = finish.statements[0];
  assert.ok(ts.isIfStatement(guard) && ts.isReturnStatement(guard.thenStatement));
  assert.ok(descendants(guard.expression, node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken &&
    node.left.getText() === generation.getText() && node.right.getText() === 'this.moreSheetGeneration').length > 0);
  assert.ok(assignments(finish).some(expr => expr.left.getText() === 'this.moreSheetMode' && expr.right.text === ''));
});

test('search measures a whole viewport in one update and the status row travels with the results', () => {
  const file = 'features/search/ui/LibrarySearchResults.ets';
  const build = method(file, 'build');
  const [resize] = modifier(component(build, 'Stack'), 'onAreaChange');
  const updates = descendants(resize.body, node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText().startsWith('this.'));
  const update = one(updates, 'one geometry publication');
  assert.equal(update.left.getText(), 'this.viewport');
  assert.deepEqual(update.right.properties.map(node => node.name.getText()), ['width', 'height']);
  const list = component(method(file, 'content'), 'List');
  assert.equal(modifier(list, 'height')[0].text, '100%');
  assert.equal(modifier(list, 'contentStartOffset')[0].getText(), 'searchResultsContentStartOffset(this.headerBottom)');
  assert.equal(modifier(list, 'contentEndOffset')[0].getText(), 'searchResultsContentEndOffset(false)');
  const [header] = components(list.body, 'ListItem');
  expectCall(header.body.statements[0].expression, 'tools', 'this');
  assert.equal(components(list.body, 'LazyForEach').length, 1);
  const card = method(file, 'build', 'LibrarySearchResultCard');
  const cover = component(card, 'Stack');
  for (const part of [cover, component(cover.body, 'Image')]) {
    assert.equal(modifier(part, 'width')[0].text, '60');
    assert.equal(modifier(part, 'height')[0].text, '84');
  }
  const fallback = component(cover.body, 'NoCoverCover');
  assert.equal(property(fallback.arguments[0], 'coverWidth').text, '60');
  assert.equal(property(fallback.arguments[0], 'coverHeight').text, '84');
});

test('streaming search uses native indicators in tools without a bottom floating spinner', () => {
  const file = 'features/search/ui/LibrarySearchResults.ets';
  const tools = method(file, 'tools');
  const build = method(file, 'build');
  assert.equal(components(build, 'LoadingProgress').length, 0);
  const inline = component(tools, 'LoadingProgress');
  assert.equal(modifier(inline, 'width')[0].text, '14');
  assert.equal(modifier(inline, 'height')[0].text, '14');
  assert.equal(modifier(inline, 'accessibilityLevel')[0].text, 'no');
  assert.equal(modifier(inline, 'enableLoading')[0].getText(), 'this.appForeground && !this.reduceMotion');
  const linear = component(tools, 'Progress');
  assert.equal(property(linear.arguments[0], 'type').getText(), 'ProgressType.Linear');
  assert.equal(modifier(linear, 'height')[0].getText(), '2.5');
});

test('search retires held pointers before panel transitions and reanchors after column changes', () => {
  const file = 'features/search/ui/LibrarySearchResults.ets';
  const [, release] = method(file, 'setPanel').statements;
  expectCall(release.expression, 'cancelActive', 'this.rowPress');
  const holder = component(method(file, 'tools'), 'Stack');
  assert.equal(modifier(holder, 'width')[0].text, '44');
  assert.equal(modifier(holder, 'height')[0].text, '44');
  const button = component(holder.body, 'Button');
  assert.equal(modifier(button, 'width')[0].text, '34');
  assert.equal(modifier(button, 'height')[0].text, '34');
  const change = method(file, 'layoutChanged');
  const anchor = one(descendants(change, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'anchor'), 'captured book');
  assert.equal(anchor.initializer.getText(), 'own.anchorIndex > 0 ? own.shownKeys[own.anchorIndex] : undefined');
  const calls = descendants(change, ts.isCallExpression);
  const reload = one(calls.filter(node => node.expression.getText() === 'this.syncRows'), 'regroup');
  const restore = one(calls.filter(node => node.expression.getText() === 'this.restorePosition'), 'reanchor');
  assert.ok(anchor.end < reload.pos && reload.end < restore.pos);
  assert.equal(restore.arguments[0].getText(), 'anchor');
});

test('SourceCheckSheet keeps transient action gating free of disabled/opacity greying bindings', () => {
  const tree = parse('entry/src/main/ets/features/source/ui/SourceCheckSheet.ets');
  const transientRef = /(?:^|[^\w$])this\.(?:isCurrent|current|acceptsAction)\(\)/;
  const badModifiers = descendants(tree, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ['enabled', 'opacity'].includes(node.expression.name.text) &&
    node.arguments.some(arg => transientRef.test(arg.getText())));
  assert.equal(badModifiers.length, 0, 'SourceCheckSheet must not drive disabled/opacity from transient action state');
  const badProps = descendants(tree, node => ts.isPropertyAssignment(node) &&
    node.name.getText() === 'actionEnabled' &&
    transientRef.test(node.initializer.getText()));
  assert.equal(badProps.length, 0, 'SourceCheckSheet actionEnabled must not depend on transient action state');

  const configSection = method('features/source/ui/SourceCheckSheet.ets', 'configSection');
  const wrappedFlexes = components(configSection, 'Flex');
  assert.equal(wrappedFlexes.length, 3, 'SourceCheckSheet.configSection wrapped chip Flex count');
  for (const flex of wrappedFlexes) {
    const spaceProp = property(flex.arguments[0], 'space');
    const crossProp = property(spaceProp, 'cross');
    assert.equal(crossProp.getText(), 'LengthMetrics.vp(16)',
      'wrapped chip rows must keep vertical pitch >= 44vp to prevent touch target overlap');
  }
});

test('primary bottom navigation uses reactive rootFooter state without ArkUI V1 $$ freeze', () => {
  const stackFile = 'app/navigation/ReaderRouteStackSurface.ets';
  const stackTree = parse(`entry/src/main/ets/${stackFile}`);
  const stackStruct = ownerDeclaration(stackTree, 'ReaderRouteStackSurface');
  const propNamed = (owner, name) => one(owner.members.filter(node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === name), `${owner.name?.text}.${name}`);
  const hasDecorator = (node, name) => Boolean(ts.getDecorators(node)?.some(d =>
    (ts.isCallExpression(d.expression) ? d.expression.expression.getText() : d.expression.getText()) === name));
  const hasWatchTarget = (node, handler) => Boolean(ts.getDecorators(node)?.some(d =>
    ts.isCallExpression(d.expression) && d.expression.expression.getText() === 'Watch' &&
    d.expression.arguments.length === 1 && ts.isStringLiteralLike(d.expression.arguments[0]) &&
    d.expression.arguments[0].text === handler));

  const rootFooterProp = propNamed(stackStruct, 'rootFooter');
  assert.ok(hasDecorator(rootFooterProp, 'BuilderParam'));
  assert.equal(rootFooterProp.type?.getText(), '() => void');

  const onFooterChangeProp = propNamed(stackStruct, 'onRootFooterStateChange');
  assert.equal(onFooterChangeProp.type?.getText(), '(state: ReaderRootFooterState) => void');

  for (const stateProp of ['rootRoute', 'hasDestination']) {
    const decl = propNamed(stackStruct, stateProp);
    assert.ok(hasDecorator(decl, 'State'));
    assert.ok(hasWatchTarget(decl, 'syncRootFooterState'), `${stateProp} must @Watch('syncRootFooterState')`);
  }
  const detailSceneProp = propNamed(stackStruct, 'readerDetailScene');
  assert.ok(hasDecorator(detailSceneProp, 'Prop'));
  assert.ok(hasWatchTarget(detailSceneProp, 'onReaderDetailSceneChanged'),
    "readerDetailScene must @Watch('onReaderDetailSceneChanged')");
  assert.ok(descendants(method(stackFile, 'onReaderDetailSceneChanged'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.syncRootFooterState').length > 0,
  'onReaderDetailSceneChanged syncs rootFooter state');

  const routeChangedCallsSchedule = descendants(method(stackFile, 'onRouteChanged'), node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.scheduleReconcile').length > 0;
  const scheduleSyncsFooter = descendants(method(stackFile, 'scheduleReconcile'), node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.syncRootFooterState').length > 0;
  assert.ok(routeChangedCallsSchedule && scheduleSyncsFooter,
    'onRouteChanged syncs rootFooter state via scheduleReconcile()');
  assert.ok(descendants(method(stackFile, 'syncRootFooterState'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onRootFooterStateChange').length > 0, 'syncRootFooterState notifies host');

  const rootFooterCalls = descendants(stackStruct, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.rootFooter');
  assert.ok(rootFooterCalls.length > 0 && rootFooterCalls.every(call => call.arguments.length === 0),
    'this.rootFooter must be invoked with zero arguments rather than passing object literals');

  const indexFile = 'pages/Index.ets';
  const indexTree = parse(`entry/src/main/ets/${indexFile}`);
  const indexStruct = ownerDeclaration(indexTree, 'Index');
  for (const [name, typePrefix] of [
    ['bookRemovalConfirmation', 'BookRemovalDialogPresentation'],
    ['nativeAlertPresented', 'boolean'],
    ['rootFooterRoute', 'ReaderRouteSurfaceKey'],
    ['rootFooterActive', 'boolean'],
  ]) {
    const decl = propNamed(indexStruct, name);
    assert.ok(hasDecorator(decl, 'State'), `Index.${name} must be @State`);
    assert.equal(decl.type?.getText(), typePrefix);
  }
  const navBuilder = method(indexFile, 'primaryBottomNavigation');
  const navText = navBuilder.getText();
  assert.match(navText, /this\.rootFooterRoute/);
  assert.match(navText, /this\.librarySearch\.mode/);
  assert.match(navText, /readerRootPrimaryFooterVisible\(/);
  assert.doesNotMatch(navText, /this\.route\s*!==\s*'search'/);
  assert.match(navText, /this\.rootFooterActive/);
  assert.match(navText, /this\.primaryBottomNavigationInputAllowed\(\)/);
  const inputAllowedText = method(indexFile, 'primaryBottomNavigationInputAllowed').getText();
  assert.match(inputAllowedText, /this\.bookRemovalConfirmation\.isOpen\(\)/);
  assert.match(inputAllowedText, /this\.nativeAlertPresented/);
  assert.match(inputAllowedText, /this\.bookshelfContentAcceptsInput\(\)/);
  const stackCall = one(components(privateBuilder(indexFile, 'pageSurfaces'), 'ReaderRouteStackSurface'), 'Index stack');
  const footerChangeHandler = property(stackCall.arguments[0], 'onRootFooterStateChange').getText();
  assert.match(footerChangeHandler, /\(state:\s*ReaderRootFooterState\):\s*void/);
  assert.match(footerChangeHandler, /this\.rootFooterRoute\s*=\s*state\.route/);
  assert.match(footerChangeHandler, /this\.rootFooterActive\s*=\s*state\.active/);
  assert.ok(descendants(indexStruct, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'ReaderNativeAlertWindow.subscribe').length > 0);

  const turnFile = 'features/reading/ui/ReaderPageTurnController.ets';
  const turnStruct = ownerDeclaration(parse(`entry/src/main/ets/${turnFile}`), 'ReaderPageTurnController');
  const recoverCalls = descendants(turnStruct, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.recoverPreparation');
  assert.ok(recoverCalls.length > 0);
  const recoverBody = method(turnFile, 'recoverPreparation');
  const removeCalls = descendants(recoverBody, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.preparationQueue.remove');
  const failCalls = descendants(recoverBody, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.coordinator.failPreparation');
  assert.ok(removeCalls.length === 1 && failCalls.length === 1 && removeCalls[0].end < failCalls[0].pos,
    'recoverPreparation removes direction from preparationQueue before failPreparation');
});

test('route stack lifecycle keeps root title bar active until push covers root and restores presence on pop initiation', () => {
  const indexFile = 'pages/Index.ets';
  const rootTitleBarRoute = method(indexFile, 'rootTitleBarRoute');
  const rootTitleText = rootTitleBarRoute.getText();
  assert.ok(descendants(rootTitleBarRoute, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.appRouteLane').length === 1);
  assert.match(rootTitleText, /lane !== this\.rootFooterRoute && !this\.rootDestinationCovered &&/);
  assert.match(rootTitleText, /this\.visibleRouteMotion === 'push' && this\.searchAppForeground/);
  assert.ok(descendants(rootTitleBarRoute, node => ts.isReturnStatement(node) &&
    node.expression?.getText() === 'this.rootFooterRoute as ReaderRoute').length === 1);

  const stackFile = 'app/navigation/ReaderRouteStackSurface.ets';
  const stackStruct = ownerDeclaration(parse(`entry/src/main/ets/${stackFile}`), 'ReaderRouteStackSurface');
  const hasStateAndWatch = (propName, watchHandler) => {
    const decl = one(stackStruct.members.filter(node =>
      ts.isPropertyDeclaration(node) && node.name.getText() === propName), propName);
    const decorators = ts.getDecorators(decl) ?? [];
    assert.ok(decorators.some(d => d.expression.getText() === 'State'), `${propName} @State`);
    assert.ok(decorators.some(d => ts.isCallExpression(d.expression) &&
      d.expression.expression.getText() === 'Watch' &&
      d.expression.arguments[0]?.text === watchHandler), `${propName} @Watch(${watchHandler})`);
  };
  for (const field of ['paint', 'pendingPushLane', 'pendingPushFromRoot']) {
    hasStateAndWatch(field, 'syncRootFooterState');
  }

  const rootPushUncovered = method(stackFile, 'rootPushUncovered');
  assert.equal(descendants(rootPushUncovered, node => ts.isIdentifier(node) &&
    node.text === 'readerDetailScene').length, 0);
  assert.ok(descendants(rootPushUncovered, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.pendingPushLane !== undefined && this.pendingPushFromRoot' &&
    ts.isReturnStatement(node.thenStatement) && node.thenStatement.expression?.kind === ts.SyntaxKind.TrueKeyword).length === 1);
  assert.ok(descendants(rootPushUncovered, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.paint !== undefined' &&
    node.thenStatement.getText() === "return this.paint.motion === 'push' && this.paint.from === ROOT_LANE;").length === 1);
  assert.equal(rootPushUncovered.statements.at(-1).getText(),
    "return !this.hasDestination && this.route !== this.rootRoute && this.routeMotion === 'push';");

  const syncRootFooterState = method(stackFile, 'syncRootFooterState');
  const destinationCoveredVar = one(descendants(syncRootFooterState, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'destinationCovered'), 'destinationCovered');
  assert.equal(destinationCoveredVar.initializer.getText(),
    'this.mounted && this.hasDestination && !this.rootPushUncovered()');
  assert.ok(descendants(syncRootFooterState, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onRootFooterStateChange').length === 1);

  const reconcile = method(stackFile, 'reconcile');
  assert.ok(descendants(reconcile, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.setPendingPushLane' &&
    node.arguments[0]?.getText() === 'cmd.route' &&
    node.arguments[1]?.getText() === 'names.length === 0 && !this.hasDestination').length === 1);

  const setPendingPushLane = method(stackFile, 'setPendingPushLane');
  assert.ok(descendants(setPendingPushLane, node => ts.isBinaryExpression(node) &&
    node.left.getText() === 'this.pendingPushFromRoot' &&
    node.right.getText() === 'lane !== undefined && fromRoot').length === 1);
  assert.ok(descendants(setPendingPushLane, node => ts.isBinaryExpression(node) &&
    node.left.getText() === 'this.pendingPushFromRoot' &&
    node.right.kind === ts.SyntaxKind.FalseKeyword).length === 1);

  const publishPresence = method(stackFile, 'publishDestinationPresence');
  assert.ok(descendants(publishPresence, node => ts.isBinaryExpression(node) &&
    node.left.getText() === 'this.hasDestination' &&
    node.right.getText() === 'present').length === 1);
  assert.ok(descendants(publishPresence, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onDestinationPresenceChange' &&
    node.arguments[0]?.getText() === 'present').length === 1);

  const clearRoot = method(stackFile, 'clearRootDestinations');
  assert.ok(descendants(clearRoot, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.pathStack.clear' &&
    node.arguments[0]?.getText() === 'animate').length === 1);
  assert.ok(descendants(clearRoot, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveRootDestinationPopInitiationPresence').length === 1);
  assert.ok(descendants(clearRoot, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.publishDestinationPresence' &&
    node.arguments[0]?.kind === ts.SyntaxKind.FalseKeyword).length === 1);
  assert.equal(descendants(clearRoot, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onDestinationPresenceChange').length, 0);

  const resolvePreview = method(stackFile, 'resolvePreview');
  assert.ok(descendants(resolvePreview, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveRootDestinationPreviewPresence').length === 1);
  assert.ok(descendants(resolvePreview, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.publishDestinationPresence' &&
    node.arguments[0]?.kind === ts.SyntaxKind.FalseKeyword).length === 1);
  assert.equal(descendants(resolvePreview, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.onDestinationPresenceChange').length, 0);
});

test('SourceJourneySurface uses one motion actor for groups/group-detail/import, single catalogViewport branch, and direct consumeBack dialogs', () => {
  const file = 'features/source/ui/SourceJourneySurface.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const stringValues = new Set(descendants(tree, ts.isStringLiteralLike).map(node => node.text));
  for (const pane of ['groups', 'group-detail', 'import']) {
    assert.ok(stringValues.has(pane), `missing pane ${pane}`);
  }
  assert.ok(descendants(tree, node => ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node))
    .some(node => node.getText().includes('reader-source-v9-${actor}-motion')));
  assert.ok(descendants(tree, node => ts.isConditionalExpression(node) &&
    node.getText() === "popping ? 'app.navigation.pop' : 'app.navigation.push'").length >= 1);
  assert.ok(descendants(tree, node => ts.isConditionalExpression(node) &&
    node.getText() === "this.pane === 'group-detail' ? 'groups' : 'catalog'").length >= 1);

  const body = method(file, 'pageContent');
  const outerIfs = descendants(body, ts.isIfStatement);
  assert.ok(outerIfs.some(stmt => stmt.expression.getText() === "this.pane === 'catalog' || this.underPane === 'catalog'" &&
    descendants(stmt.thenStatement, node => ts.isCallExpression(node) &&
      node.expression.getText() === 'this.catalogViewport').length === 1));
  assert.equal(descendants(tree, node => ts.isBinaryExpression(node) &&
    node.getText() === "this.underPane === 'catalog' || this.underPane === 'group-detail'").length, 0);
  const motionCol = one(components(body, 'Column').filter(col => {
    try {
      const [idArg] = modifier(col, 'id');
      return idArg.getText() === '`reader-source-v9-${this.pane}-motion`';
    } catch {
      return false;
    }
  }), 'pane motion actor Column');
  assert.ok(motionCol);

  for (const removed of ['groupsBackHandler', 'subsBackHandler', 'onRegisterBack', 'onDismissGroupEditor', 'onDismissSubscriptionEditor']) {
    assert.equal(descendants(tree, node => ts.isIdentifier(node) && node.text === removed).length, 0, removed);
  }

  const consumeBack = method(file, 'consumeBack');
  assert.ok(descendants(consumeBack, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.editingGroup !== undefined' &&
    descendants(node.thenStatement, inner => ts.isIfStatement(inner) &&
      inner.expression.getText() === '!this.busy' &&
      inner.thenStatement.getText() === 'this.closeGroupEditor();').length === 1).length === 1);
  const subscriptionEditorBusy = method(file, 'subscriptionEditorBusy');
  assert.ok(
    descendants(subscriptionEditorBusy, ts.isReturnStatement).some(
      ret => ret.expression?.getText() === 'this.busy || this.subscriptions.editorSaving',
    ),
    'subscriptionEditorBusy must compose both this.busy and this.subscriptions.editorSaving',
  );
  assert.ok(descendants(consumeBack, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.subscriptionDialogOpen' &&
    descendants(node.thenStatement, inner => ts.isIfStatement(inner) &&
      inner.expression.getText() === '!this.subscriptionEditorBusy()' &&
      inner.thenStatement.getText() === 'this.closeSubscriptionEditor();').length === 1).length === 1);

  const buildDialogs = components(method(file, 'build'), 'ReaderDialogHost').map(node => node.arguments[0]);
  const expectedDismissible = {
    "'source-group-edit'": '!this.busy',
    "'source-subscription-edit'": '!this.subscriptionEditorBusy()',
  };
  for (const subject of ["'source-group-edit'", "'source-subscription-edit'"]) {
    const dialog = one(buildDialogs.filter(obj => property(obj, 'transitionSubject').getText() === subject), subject);
    assert.equal(property(dialog, 'dismissible').getText(), expectedDismissible[subject], subject);
  }
});

test('SourceCheckSheet, StatusBadge, and SourceJourneySurface sheets uphold SDK assembly contracts', () => {
  const checkFile = 'features/source/ui/SourceCheckSheet.ets';
  const checkTree = parse(`entry/src/main/ets/${checkFile}`);
  const batchControls = method(checkFile, 'batchControls');
  const filterChips = components(batchControls, 'SourceCheckFilterChip').map(node => node.arguments[0]);
  assert.equal(property(one(filterChips.filter(c => property(c, 'filterId').getText() === "'all'"), 'all chip'), 'enabledChip').getText(), 'true');
  assert.match(property(one(filterChips.filter(c => property(c, 'filterId').getText() === "'fail'"), 'fail chip'), 'enabledChip').getText(), /this\.view\.summary\.failed > 0/);
  assert.match(property(one(filterChips.filter(c => property(c, 'filterId').getText() === "'pass'"), 'pass chip'), 'enabledChip').getText(), /this\.view\.summary\.passed > 0/);

  const footer = method(checkFile, 'sheetFooter');
  expectCall(one(components(footer, 'Row')[0].body.statements, 'dockFooter call').expression, 'dockFooter', 'this');
  const dockFooter = method(checkFile, 'dockFooter');
  const dock = component(dockFooter, 'SourceActionDock');
  const dockObj = dock.arguments[0];
  assert.equal(property(dockObj, 'preferences').getText(), 'this.navigationAppearance');
  assert.equal(property(dockObj, 'primaryLabel').getText(), 'this.footerState().primaryLabel');
  assert.equal(property(dockObj, 'primaryFocusId').getText(), "'reader-source-v9-check-run'");
  assert.equal(components(footer, 'ReaderButton').length + components(dockFooter, 'ReaderButton').length, 0);

  const navPrefDecl = one(ownerDeclaration(checkTree, 'SourceCheckSheet').members.filter(node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'navigationAppearance'), 'navigationAppearance');
  assert.ok(ts.getDecorators(navPrefDecl)?.some(d => d.expression.getText() === "StorageProp('readerNavigationAppearancePreferences')"));

  assert.equal(components(checkTree, 'ReaderInlineSelect').length, 0);
  const configSection = method(checkFile, 'configSection');
  assert.ok(descendants(configSection, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerUiSymbol' && node.arguments[0]?.text === 'filter').length === 1);
  assert.ok(descendants(configSection, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerAppColor' && node.arguments[0]?.text === 'TOK_DANGER').length === 1);
  assert.ok(ownerDeclaration(checkTree, 'SourceCheckConfigChip'));

  const summaryView = method(checkFile, 'summaryView', 'SourceCheckRowView');
  const badgeRow = one(components(summaryView, 'Row').filter(row =>
    row.arguments.length > 0 && ts.isObjectLiteralExpression(row.arguments[0]) &&
    row.arguments[0].properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'space' && p.initializer.getText() === '6') &&
    components(row.body, 'StatusBadge').length === 2), 'row badge container');
  assert.equal(modifier(badgeRow, 'alignItems')[0].getText(), 'VerticalAlign.Center');
  assert.equal(modifier(badgeRow, 'flexShrink')[0].text, '0');
  const [pausedBadge, resultBadge] = components(badgeRow.body, 'StatusBadge');
  assert.equal(property(pausedBadge.arguments[0], 'status').text, 'paused');
  assert.equal(property(pausedBadge.arguments[0], 'text').text, '已停用');
  assert.equal(modifier(pausedBadge, 'flexShrink')[0].text, '0');
  assert.equal(modifier(resultBadge, 'flexShrink')[0].text, '0');

  for (const field of ['recommendedDisableIds', 'notSupported', 'emptyState', 'failureBreakdownText']) {
    assert.ok(descendants(checkTree, node => ts.isIdentifier(node) && node.text === field).length > 0, field);
  }

  const badgeFile = 'ui/controls/StatusBadge.ets';
  const badgeTree = parse(`entry/src/main/ets/${badgeFile}`);
  assert.equal(components(badgeTree, 'Path').length, 0);
  assert.equal(descendants(badgeTree, node => ts.isIdentifier(node) && node.text === 'symbolPath').length, 0);
  assert.equal(components(method(badgeFile, 'mark'), 'ReaderSymbolIcon').length, 1);
  assert.ok(descendants(method(badgeFile, 'symbolKind'), node => ts.isReturnStatement(node) &&
    node.expression?.text === 'info').length === 1);
  const badgeText = component(method(badgeFile, 'build'), 'Text');
  assert.equal(modifier(badgeText, 'lineHeight')[0].text, '15fp');
  assert.equal(modifier(badgeText, 'halfLeading')[0].kind, ts.SyntaxKind.TrueKeyword);

  const journeyFile = 'features/source/ui/SourceJourneySurface.ets';
  const journeyTree = parse(`entry/src/main/ets/${journeyFile}`);
  for (const [builderName, sheetId] of [
    ['rowActionSheetBody', 'reader-source-row-actions'],
    ['moreActionSheetBody', 'reader-source-more-sheet'],
  ]) {
    const surface = component(method(journeyFile, builderName), 'ReaderBoundedSurface');
    assert.equal(property(surface.arguments[0], 'specId').text, 'bookshelf-book-action');
    const sheet = one(components(method(journeyFile, 'build'), 'ReaderBottomSheet').filter(node =>
      property(node.arguments[0], 'nativeId').text === sheetId), sheetId);
    assert.equal(property(sheet.arguments[0], 'surfaceWidth').getText(),
      "resolveSheetSpec('bookshelf-book-action').maxWidth");
  }
  const filterSheet = one(components(method(journeyFile, 'build'), 'ReaderBottomSheet').filter(node =>
    property(node.arguments[0], 'nativeId').text === 'reader-source-filter-sheet'), 'reader-source-filter-sheet');
  assert.equal(property(filterSheet.arguments[0], 'surfaceWidth').getText(),
    "resolveSheetSpec('download-sheet').maxWidth");

  const bookshelfFile = 'features/bookshelf/ui/BookshelfScene.ets';
  const renewMethod = method(bookshelfFile, 'renewFilterOpening');
  assert.equal(descendants(renewMethod, node => ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.PlusPlusToken).length, 0,
  'BookshelfScene.renewFilterOpening must preserve filterOpening.generation on navigation leave');
  const continueButtonMethod = method(bookshelfFile, 'continueButton');
  const continueBtnNode = component(continueButtonMethod, 'Button');
  const continueEnabled = modifier(continueBtnNode, 'enabled');
  assert.equal(continueEnabled[0].getText(), '!this.continueCardSuppressed');
  assert.ok(descendants(journeyTree, node => ts.isPropertyAccessExpression(node) &&
    node.getText() === "resolveSheetSpec('bookshelf-book-action').horizontalInset").length >= 2);

  const subsView = method(journeyFile, 'build', 'SourceSubscriptionsPane');
  assert.ok(descendants(subsView, node => ts.isBinaryExpression(node) &&
    node.getText() === 'this.subscriptionsLoading && !this.subscriptionsLoaded').length === 1);
  const emptySubState = one(components(subsView, 'ReaderPageState').filter(node =>
    property(node.arguments[0], 'title').text === '暂无订阅'), 'empty subscription state');
  assert.equal(property(emptySubState.arguments[0], 'actionLabel').text, '新建订阅');
  const subStrings = new Set(descendants(journeyTree, ts.isStringLiteralLike).map(n => n.text));
  assert.ok(subStrings.has('替换规则订阅') && subStrings.has('书源订阅'));
  const subCard = method(journeyFile, 'subscriptionCard', 'SourceSubscriptionsPane');
  const subPaused = component(subCard, 'StatusBadge');
  assert.equal(property(subPaused.arguments[0], 'status').text, 'paused');
  assert.equal(property(subPaused.arguments[0], 'text').text, '已停用');
});

test('directory and source vertical scroll containers bound BarState.Auto to audited lists and ReaderBottomSheet removes 390vp phone cap', () => {
  const scrollFiles = [
    'features/reading/ui/ReaderCatalogContent.ets',
    'features/reading/ui/ReaderDirectoryNavigationSurface.ets',
    'ui/patterns/ReaderDirectoryList.ets',
    'features/reading/ui/ReaderFullDirectory.ets',
    'features/source/ui/SourceJourneySurface.ets',
    'features/source/ui/SourceCheckSheet.ets',
    'features/reading/ui/ReaderControlDirectoryContent.ets',
    'features/reading/ui/ReaderDirectoryRules.ets',
    'features/source/ui/SourceCheckReportsView.ets',
  ];
  const loginTree = parse('entry/src/main/ets/features/source/ui/SourceLoginOverlay.ets');
  assert.equal(descendants(loginTree, node => ts.isIdentifier(node) && node.text === 'ReaderDialogSurface').length >= 1, true);
  assert.equal(descendants(loginTree, node => ts.isCallExpression(node) && node.expression.getText() === 'List').length, 0);
  // Audited BarState.Auto containers enabled for long directories and IME-constrained filter/check sheets
  // (f4eba3d92 X-P1-5/X-P1-11, 56c054e09, 09c3e6fef; see tests/detail-reading/b4c-fonts-directory-ime-tts-static.test.ts:48,89).
  // All other containers in these files stay BarState.Off; BarState.On and custom scrollbar overrides remain banned.
  const expectedAutoScrollBars = new Map([
    ['features/reading/ui/ReaderDirectoryNavigationSurface.ets', 1],
    ['ui/patterns/ReaderDirectoryList.ets', 1],
    ['features/source/ui/SourceJourneySurface.ets', 2],
    ['features/source/ui/SourceCheckSheet.ets', 1],
  ]);
  for (const rel of scrollFiles) {
    const tree = parse(`entry/src/main/ets/${rel}`);
    const scrollBarCalls = descendants(tree, node => ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'scrollBar');
    const autoCount = scrollBarCalls.filter(call => call.arguments[0]?.getText() === 'BarState.Auto').length;
    const expectedAuto = expectedAutoScrollBars.get(rel) ?? 0;
    assert.equal(autoCount, expectedAuto,
      `${rel} must contain exactly ${expectedAuto} BarState.Auto scrollBar call(s)`);
    if (rel !== 'ui/patterns/ReaderDirectoryList.ets') {
      assert.ok(scrollBarCalls.some(call => call.arguments[0]?.getText() === 'BarState.Off'),
        `${rel} must set .scrollBar(BarState.Off)`);
    }
    assert.equal(scrollBarCalls.some(call => call.arguments[0]?.getText() === 'BarState.On'), false,
      `${rel} must not use BarState.On`);
    assert.equal(descendants(tree, node => ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ['scrollBarWidth', 'scrollBarColor'].includes(node.expression.name.text)).length, 0,
    `${rel} must not override scrollBarWidth/scrollBarColor`);
  }

  const specsTree = parse('entry/src/main/ets/ui/surfaces/ReaderSurfaceSpecs.ets');
  const maxWidthDecl = one(descendants(specsTree, node => ts.isVariableDeclaration(node) &&
    node.name.getText() === 'READER_BOTTOM_SHEET_MAX_WIDTH'), 'READER_BOTTOM_SHEET_MAX_WIDTH');
  assert.equal(maxWidthDecl.initializer.getText(), 'TOK_CONTENT_MAX_W_TABLET');

  const bottomSheetFile = 'ui/surfaces/ReaderBottomSheet.ets';
  const bottomSheetStruct = ownerDeclaration(parse(`entry/src/main/ets/${bottomSheetFile}`), 'ReaderBottomSheet');
  const surfaceWidthProp = one(bottomSheetStruct.members.filter(node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'surfaceWidth'), 'ReaderBottomSheet.surfaceWidth');
  assert.equal(surfaceWidthProp.initializer?.getText(), 'TOK_CONTENT_MAX_W_TABLET');
  const frameCol = components(method(bottomSheetFile, 'frame'), 'Column')[0];
  assert.equal(modifier(frameCol, 'width')[0].getText(), 'this.resolvedSheetWidth()');
});

test('WebDAV backup password placeholder reflects saved credential reuse vs required entry', () => {
  const file = 'features/sync/ui/ReaderWebDavConfigPage.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  const strings = new Set(descendants(tree, ts.isStringLiteralLike).map(node => node.text));
  assert.equal(strings.has('选填，用于加密备份'), false);
  assert.ok(strings.has('留空保持原备份密码'));
  assert.ok(strings.has('必填，用于加密备份'));

  const loadBody = method(file, 'load', 'WebDavConfigurationForm');
  assert.ok(descendants(loadBody, node => ts.isBinaryExpression(node) &&
    node.left.getText() === 'this.hasSavedBackupPassword' &&
    node.right.getText() === 'config.url.length > 0 && !config.backupPasswordMissing').length === 1);

  const placeholderMethod = method(file, 'backupPasswordPlaceholder', 'WebDavConfigurationForm');
  const ret = one(descendants(placeholderMethod, ts.isReturnStatement), 'backupPasswordPlaceholder return');
  assert.ok(ts.isConditionalExpression(ret.expression));
  assert.equal(ret.expression.condition.getText().replace(/\s+/g, ' '),
    'canReuseSavedWebDavBackupPassword( this.url, this.user, this.savedUrl, this.savedUser, this.hasSavedBackupPassword, )');
  assert.equal(ret.expression.whenTrue.text, '留空保持原备份密码');
  assert.equal(ret.expression.whenFalse.text, '必填，用于加密备份');

  const buildBody = method(file, 'build', 'WebDavConfigurationForm');
  const backupRow = one(components(buildBody, 'WebDavConfigFieldRow').filter(node =>
    property(node.arguments[0], 'label').text === '备份密码'), '备份密码 row');
  assert.equal(property(backupRow.arguments[0], 'placeholder').getText(), 'this.backupPasswordPlaceholder()');

  // Migrated from tests/settings-sync-rss/sync-and-rss.test.ts (SDK AST replaces .ets regex check)
  const pageContent = method(file, 'content', 'ReaderWebDavConfigPage');
  const category = one(components(pageContent, 'CategorySection'), 'WebDAV CategorySection');
  assert.equal(property(category.arguments[0], 'title').text, 'WebDAV 配置');
  assert.equal(descendants(tree, node => ts.isPropertyAssignment(node) && node.name.getText() === 'contentMinWidth' &&
    node.initializer.getText() === '156').length, 0);

  const rowBuild = method(file, 'build', 'WebDavConfigFieldRow');
  const stackCol = one(components(rowBuild, 'Column'), 'WebDavConfigFieldRow Column');
  assert.equal(property(stackCol.arguments[0], 'space').getText(), 'TOK_SPACE_SM');
  assert.equal(components(stackCol, 'Text').length, 1);
  assert.equal(components(stackCol, 'ReaderFormField').length, 1);
  assert.ok(descendants(stackCol, node => ts.isPropertyAccessExpression(node) &&
    node.expression.getText() === 'TYPE_SYNC_ROW_LABEL').length >= 1);

  const serverRow = one(components(buildBody, 'WebDavConfigFieldRow').filter(node =>
    property(node.arguments[0], 'label').text === '服务器地址'), '服务器地址 row');
  assert.equal(property(serverRow.arguments[0], 'showTopDivider').getText(), 'false');
  assert.equal(property(serverRow.arguments[0], 'placeholder').text, 'https://dav.example.com');
});

test('reading page geometry accepts only layout inputs and needs book identity only to create a chapter key', () => {
  const ui = repoRoot + 'entry/src/main/ets/features/reading/ui/';
  const hostFile = ui + 'ReaderPageGeometryHost.ets';
  const sessionFile = ui + 'ReadingSessionContext.ets';
  // Resolve inherited members on the actual parameters, including optional callbacks.
  const program = ts.createProgram([hostFile, sessionFile], { noEmit: true, noLib: true, noResolve: true });
  const checker = program.getTypeChecker();
  const host = ownerDeclaration(program.getSourceFile(hostFile), 'ReaderPageGeometryHost');
  const session = one(program.getSourceFile(sessionFile).statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReadingSessionRoute'), 'ReadingSessionRoute');
  const layout = ['expandedLayout', 'paneHeightHint', 'paneWidthHint', 'uiContext'];
  for (const name of ['sessionViewportWidth', 'sessionViewportHeight', 'sessionLayout', 'progressLayout',
    'sessionPaginationLayoutSignature', 'existingChapterKey', 'chapterKey']) {
    const method = one(host.members.filter(node => ts.isMethodDeclaration(node) && node.name.text === name), name);
    const input = checker.getTypeAtLocation(method.parameters[1]);
    const allowed = name === 'chapterKey' ? [...layout, 'sourceId', 'bookId'].sort() : layout;
    const members = input.getProperties();
    assert.equal(input.isUnion(), false, name);
    assert.deepEqual(members.map(member => member.name).sort(), allowed, name);
    assert.ok(members.every(member => ts.getCombinedModifierFlags(member.valueDeclaration) & ts.ModifierFlags.Readonly),
      `${name} cannot replace callbacks owned by the session`);
    assert.equal(checker.getIndexInfosOfType(input).length, 0, name);
    assert.ok(checker.isTypeAssignableTo(checker.getTypeAtLocation(session), input), name);
  }
});

function exactSessionMembers(checker, type, allowed, label) {
  assert.equal(type.isUnion(), false, `${label} cannot be a union`);
  assert.equal(type.isIntersection(), false, `${label} cannot be an intersection`);
  const members = type.getProperties();
  assert.deepEqual(members.map(member => member.name).sort(), [...allowed].sort(), label);
  assert.equal(checker.getIndexInfosOfType(type).length, 0, label);
  assert.ok(members.every(member => ts.getCombinedModifierFlags(member.valueDeclaration) & ts.ModifierFlags.Readonly), label);
}

function checkSessionInputs(checker, session, node, name, callbacks, actors, ids) {
  const context = checker.getTypeAtLocation(node);
  const part = key => checker.getTypeOfSymbolAtLocation(context.getProperty(key), node);
  exactSessionMembers(checker, context, ['route', 'shared', 'renderState', ...ids], name);
  exactSessionMembers(checker, part('route'), callbacks, name + '.route');
  exactSessionMembers(checker, part('shared'), actors, name + '.shared');
  assert.ok(checker.isTypeAssignableTo(session, context), name);
}

test('reading controllers and render decisions accept only the session capabilities they use', () => {
  const ui = repoRoot + 'entry/src/main/ets/features/reading/ui/';
  const book = ['bookId', 'sourceId'];
  const layout = [...book, 'expandedLayout', 'paneHeightHint', 'paneWidthHint', 'uiContext'];
  const blocked = ['controlObscured', 'interactionBlocked'];
  const input = [...blocked, 'appForeground', 'externalInputCurrent', 'windowChromeActive'];
  const chapter = [...layout, 'chapterSelectionToken'];
  const chrome = [...chapter, 'isReaderIdentityCurrent', ...input];
  const motion = [...chapter, 'bookKind', 'reduceMotion'];
  const page = ['chapterWindow', 'exitProgress', 'pageGeometry'];
  const pagination = [...page, 'directoryJumpProof', 'directoryOps', 'progressProducers'];
  const auxiliary = ['controlDirectory', 'pageGeometry'];
  const chapterSessionRoute = [
    ...layout, 'bookKind', 'appForeground', 'windowChromeActive', 'chapterSelectionToken',
    'advanceChapterSelectionToken', 'isReaderIdentityCurrent', 'matchesReaderIdentity', 'totalChapters',
    'confirmChapterPay', 'directoryEntries', 'entryPresentationProvider', 'registerExit',
    'positionContextForScope', 'remoteBookSeed', 'remoteSession', 'requestedBookmarkAnchor',
    'requestedChapterIndex', 'resolveSourceSwitchTransactionId', 'sourceSwitchTransactionId',
    'onChapterCommitted', 'onDirectoryProjectionChanged', 'onExit', 'onReadingCommitted',
    'onReadingFailure', 'onReadingReady', 'onRemoteSessionReady',
  ];
  const chapterSessionActors = [...page, 'autoPage', 'directoryJumpProof', 'directoryOps',
    'progressProducers', 'readingRecordHost', 'replaceRuntime'];
  const playbackSessionRoute = [...input, ...layout, 'bookTitle', 'bookAuthor', 'bookCoverUrl',
    'chapterSelectionToken', 'hasPrefetchListener', 'isReaderIdentityCurrent', 'publishPrefetchActivity',
    'reduceMotion', 'bookmarkRecovery', 'onContinueBookmarks', 'onContinueOffline', 'onReconcileBookmarks',
    'onReconcileOffline', 'onRollbackReaderTarget', 'onSwitchSource', 'sourceSwitchCompletion',
    'sourceSwitchCompletionVisible', 'sourceSwitchPresentationVisible', 'sourceSwitchRollbackInFlight',
    'sourceSwitchTransactionId', 'readerSwitchPresentationOwns', 'windowChromeOverlayActive'];
  const playbackSessionActors = [...auxiliary, 'autoPage', 'auxiliaryFlows', 'chapterWindow', 'controlGeometry',
    'directoryJumpProof', 'directoryOps', 'exitProgress', 'quickSearchPublication', 'replacePanel',
    'replaceRuntime', 'transientFeedback', 'ttsFollow'];
  const controllers = [
    ['ReaderPaginationController', [...motion, 'isReaderIdentityCurrent'], pagination],
    ['ReaderPageChromeAndContinuousController', chrome, [...page, 'autoPage']],
    ['ReaderViewportAndPrefsController', [...chrome, 'smartGestureSettings', 'sourceSwitchFailureMessage',
      'sourceSwitchPresentationVisible', 'sourceSwitchRollbackInFlight', 'windowChromeOverlayActive'],
    [...auxiliary, 'brightnessSession', 'replaceRuntime', 'transientFeedback']],
    ['ReaderAuxiliarySessionHost', [...layout, ...blocked, 'reduceMotion', 'sharedAppearanceRevision'], auxiliary],
    ['ReaderPageTurnController', [...motion, ...input, 'bookTitle', 'bookmarkIdentity', 'bookmarkRecovery',
      'matchesReaderIdentity', 'onCreateCurrentPageBookmark', 'onTogglePageBookmark'],
    [...pagination, 'autoPage', 'transientFeedback'], ['bookTurnComponentId', 'localSourceId']],
    ['ReaderChapterSessionController', chapterSessionRoute, chapterSessionActors, ['localSourceId']],
    ['ReaderPlaybackAndControlController', playbackSessionRoute, playbackSessionActors, ['localSourceId']],
  ];
  const path = name => ui + name + '.ets';
  const files = ['ReaderPageGeometryHost', 'ReadingSessionContext', 'ReadingRenderState', 'LocalReadingExperience',
    ...controllers.map(([name]) => name)];
  const program = ts.createProgram(files.map(path), { noEmit: true, noLib: true, noResolve: true });
  const checker = program.getTypeChecker();
  const source = name => program.getSourceFile(path(name));
  const contract = name => checker.getTypeAtLocation(one(source('ReadingSessionContext').statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === name), name));
  const session = contract('ReadingSessionResources');
  const route = contract('ReadingSessionRoute');
  const shared = contract('ReadingSessionSharedActors');
  for (const [name, callbacks, actors, ids = []] of controllers) {
    const owner = ownerDeclaration(source(name), name);
    const ctor = one(owner.members.filter(ts.isConstructorDeclaration), name);
    const field = one(owner.members.filter(node => ts.isPropertyDeclaration(node) && node.name.getText() === 'ctx'), name);
    for (const node of [ctor.parameters[0], field]) {
      checkSessionInputs(checker, session, node, name, callbacks, actors, ids);
    }
    assertNoWiderSessionTypes(ts, checker, session, route, shared, source(name), callbacks, actors, name);
  }
  const render = ownerDeclaration(source('ReadingRenderState'), 'ReadingRenderState');
  const decisions = [
    ['controlInputEnabled', input], ['pageInteractionEnabled', input],
    ['matchesBookmarkChapter', ['bookmarkIdentity']], ['pageBookmarkStatus', ['bookmarkIdentity']],
    ['pageBookmarkEnabled', [...book, 'bookmarkIdentity', 'bookmarkRecovery']],
    ['pageBookmarkDecision', [...book, 'bookmarkIdentity', 'bookmarkRecovery']], ['bookmarkFeedbackAnchor', book],
    ['currentReaderTurnRenderPage', book],
  ];
  for (const [name, callbacks] of decisions) {
    const fn = name === 'currentReaderTurnRenderPage'
      ? one(source('LocalReadingExperience').statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name), name)
      : one(render.members.filter(node => ts.isMethodDeclaration(node) && node.name.text === name), name);
    const param = one(fn.parameters.filter(p => p.name.getText() === 'route'), name);
    const type = checker.getTypeAtLocation(param);
    exactSessionMembers(checker, type, callbacks, name);
    assert.ok(checker.isTypeAssignableTo(route, type), name);
  }
});

test('control directory host narrows its inputs to the live session resources its frame and intent consume', () => {
  const ui = repoRoot + 'entry/src/main/ets/features/reading/ui/';
  const hostFile = ui + 'ReaderControlDirectoryHost.ets';
  const sessionFile = ui + 'ReadingSessionContext.ets';
  const renderFile = ui + 'ReadingRenderState.ets';
  const directorySessionFile =
    repoRoot + 'entry/src/main/ets/features/reading/presentation/ReaderControlDirectorySession.ts';
  const program = ts.createProgram([hostFile, sessionFile, renderFile, directorySessionFile, ui + 'ReaderPageGeometryHost.ets'], {
    noEmit: true,
    noLib: true,
    noResolve: true,
  });
  const checker = program.getTypeChecker();
  const hostSource = program.getSourceFile(hostFile);
  const sessionSource = program.getSourceFile(sessionFile);
  const callbacks = [
    'sourceId', 'bookId', 'sourceName', 'bookTitle', 'totalChapters', 'offlineBookOperationActive',
    'expandedLayout', 'paneHeightHint', 'paneWidthHint', 'uiContext', 'readerAppScheme', 'readerWindowMetricsRevision',
    'reduceMotion', 'controlObscured', 'interactionBlocked', 'appForeground', 'windowChromeActive', 'externalInputCurrent',
    'bookmarkIdentity', 'bookmarkRecovery', 'bookmarkLoadMessage', 'chapterStartBookmarkCreationEnabled',
    'onOpenBookInfo', 'onDeleteBookmarks', 'onCreateChapterStartBookmark',
  ];
  const actors = ['pageGeometry', 'controlGeometry', 'directoryOps', 'controlDirectory', 'autoPage',
    'brightnessSession', 'quickSearchPublication', 'replacePanel'];
  const resources = checker.getTypeAtLocation(one(sessionSource.statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReadingSessionResources'), 'ReadingSessionResources'));
  const fullRoute = checker.getTypeAtLocation(one(sessionSource.statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReadingSessionRoute'), 'ReadingSessionRoute'));
  const fullShared = checker.getTypeAtLocation(one(sessionSource.statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReadingSessionSharedActors'), 'ReadingSessionSharedActors'));
  for (const name of ['readerControlIntent', 'readerControlFrame']) {
    const fn = one(hostSource.statements.filter(node =>
      ts.isFunctionDeclaration(node) && node.name?.text === name), name);
    checkSessionInputs(checker, resources, fn.parameters[0], name, callbacks, actors, ['localSourceId']);
  }
  const inputs = one(sessionSource.statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReaderControlDirectoryInputs'), 'ReaderControlDirectoryInputs');
  checkSessionInputs(checker, resources, inputs, inputs.name.text, callbacks, actors, ['localSourceId']);
  assert.ok(resources.getBaseTypes().includes(checker.getTypeAtLocation(inputs)),
    'ReadingSessionResources must explicitly extend ReaderControlDirectoryInputs for ArkTS');
  const sessionClass = one(hostSource.statements.filter(node =>
    ts.isClassDeclaration(node) && node.name?.text === 'ReaderControlDirectorySession'), 'ReaderControlDirectorySession');
  const heritage = one(sessionClass.heritageClauses ?? [], 'ReaderControlDirectorySession heritage');
  const base = one(heritage.types, 'ReaderControlDirectorySession base');
  const typeArguments = base.typeArguments ?? [];
  assert.equal(typeArguments[typeArguments.length - 1]?.getText(), 'ReaderControlDirectoryInputs');
  const ctor = one(sessionClass.members.filter(ts.isConstructorDeclaration), 'ReaderControlDirectorySession constructor');
  const buildFrame = one(ctor.parameters.filter(parameter => parameter.name.getText() === 'buildFrame'), 'buildFrame');
  const buildFrameType = buildFrame.type;
  assert.ok(buildFrameType !== undefined && ts.isTypeReferenceNode(buildFrameType), 'buildFrame type');
  assert.equal(buildFrameType.typeName.getText(), 'ReaderControlPanelFrameBuilder');
  const builderArguments = buildFrameType.typeArguments ?? [];
  assert.equal(builderArguments.length, 2);
  assert.equal(builderArguments[1].getText(), 'ReaderControlDirectoryInputs');
  const frameBuilder = one(hostSource.statements.filter(node =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'readerControlFrame'), 'readerControlFrame');
  assert.ok(checker.isTypeAssignableTo(checker.getTypeAtLocation(frameBuilder), checker.getTypeAtLocation(buildFrame)));
  assertNoWiderSessionTypes(ts, checker, resources, fullRoute, fullShared, hostSource, callbacks, actors, 'ReaderControlDirectoryHost');
  assertNoWiderSessionTypes(ts, checker, resources, fullRoute, fullShared, program.getSourceFile(directorySessionFile),
    callbacks, actors, 'ReaderControlDirectorySession');
  assert.equal(descendants(hostSource, node => ts.isIdentifier(node) && node.text === 'ReadingSessionResources').length, 0);
});

test('chapter session, playback control and reading surface inputs stay exact, explicit and free of full-session references', () => {
  const ui = repoRoot + 'entry/src/main/ets/features/reading/ui/';
  const layout = ['expandedLayout', 'paneHeightHint', 'paneWidthHint', 'uiContext', 'sourceId', 'bookId'];
  const input = ['controlObscured', 'interactionBlocked', 'appForeground', 'externalInputCurrent', 'windowChromeActive'];
  const chapterCallbacks = [
    ...layout, 'bookKind', 'appForeground', 'windowChromeActive', 'chapterSelectionToken',
    'advanceChapterSelectionToken',
    'isReaderIdentityCurrent', 'matchesReaderIdentity', 'totalChapters', 'confirmChapterPay',
    'directoryEntries', 'entryPresentationProvider', 'registerExit', 'positionContextForScope',
    'remoteBookSeed', 'remoteSession', 'requestedBookmarkAnchor', 'requestedChapterIndex',
    'resolveSourceSwitchTransactionId', 'sourceSwitchTransactionId', 'onChapterCommitted',
    'onDirectoryProjectionChanged', 'onExit', 'onReadingCommitted', 'onReadingFailure',
    'onReadingReady', 'onRemoteSessionReady',
  ];
  const chapterActors = ['pageGeometry', 'chapterWindow', 'exitProgress', 'autoPage', 'directoryJumpProof',
    'directoryOps', 'progressProducers', 'readingRecordHost', 'replaceRuntime'];
  const playbackCallbacks = [...input, ...layout, 'bookTitle', 'bookAuthor', 'bookCoverUrl',
    'chapterSelectionToken', 'hasPrefetchListener', 'isReaderIdentityCurrent', 'publishPrefetchActivity',
    'reduceMotion', 'bookmarkRecovery', 'onContinueBookmarks', 'onContinueOffline', 'onReconcileBookmarks',
    'onReconcileOffline', 'onRollbackReaderTarget', 'onSwitchSource', 'sourceSwitchCompletion',
    'sourceSwitchCompletionVisible', 'sourceSwitchPresentationVisible', 'sourceSwitchRollbackInFlight',
    'sourceSwitchTransactionId', 'readerSwitchPresentationOwns', 'windowChromeOverlayActive'];
  const playbackActors = ['pageGeometry', 'autoPage', 'auxiliaryFlows', 'chapterWindow', 'controlDirectory',
    'controlGeometry', 'directoryJumpProof', 'directoryOps', 'exitProgress', 'quickSearchPublication',
    'replacePanel', 'replaceRuntime', 'transientFeedback', 'ttsFollow'];
  const surfaceCallbacks = [
    'sourceId', 'bookId', 'sourceName', 'bookTitle', 'totalChapters', 'offlineBookOperationActive',
    'expandedLayout', 'paneHeightHint', 'paneWidthHint', 'uiContext', 'readerAppScheme', 'readerWindowMetricsRevision',
    'reduceMotion', 'controlObscured', 'interactionBlocked', 'appForeground', 'windowChromeActive', 'externalInputCurrent',
    'bookmarkIdentity', 'bookmarkRecovery', 'bookmarkLoadMessage', 'chapterStartBookmarkCreationEnabled',
    'onOpenBookInfo', 'onDeleteBookmarks', 'onCreateChapterStartBookmark',
  ];
  const surfaceActors = ['pageGeometry', 'controlGeometry', 'directoryOps', 'controlDirectory', 'autoPage',
    'brightnessSession', 'quickSearchPublication', 'replacePanel'];
  const entries = ['ReaderChapterSessionController', 'ReaderPlaybackAndControlController', 'ReaderReadingSurfaceHost'];
  const files = ['ReaderPageGeometryHost', 'ReadingSessionContext', 'ReadingRenderState', 'LocalReadingExperience',
    ...entries, 'ReaderControlDirectoryHost'];
  const path = name => ui + name + '.ets';
  const program = ts.createProgram(files.map(path), { noEmit: true, noLib: true, noResolve: true });
  const checker = program.getTypeChecker();
  const source = name => program.getSourceFile(path(name));
  const sessionSource = source('ReadingSessionContext');
  const session = checker.getTypeAtLocation(one(sessionSource.statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReadingSessionResources'), 'ReadingSessionResources'));
  const contract = name => one(sessionSource.statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === name), name);
  const fullRoute = checker.getTypeAtLocation(contract('ReadingSessionRoute'));
  const fullShared = checker.getTypeAtLocation(contract('ReadingSessionSharedActors'));
  const view = one(source('ReaderReadingSurfaceHost').statements.filter(node =>
    ts.isInterfaceDeclaration(node) && node.name.text === 'ReaderMountedReadingSceneView'), 'ReaderMountedReadingSceneView');
  for (const [name, entry, callbacks, actors] of [
    ['ReaderChapterSessionInputs', 'ReaderChapterSessionController', chapterCallbacks, chapterActors],
    ['ReaderPlaybackAndControlInputs', 'ReaderPlaybackAndControlController', playbackCallbacks, playbackActors],
    ['ReaderControlDirectoryInputs', 'ReaderReadingSurfaceHost', surfaceCallbacks, surfaceActors],
  ]) {
    const declaration = contract(name);
    const type = checker.getTypeAtLocation(declaration);
    checkSessionInputs(checker, session, declaration, name, callbacks, actors, ['localSourceId']);
    assert.ok(session.getBaseTypes().includes(type), `ReadingSessionResources must explicitly extend ${name} for ArkTS`);
    assertNoWiderSessionTypes(ts, checker, session, fullRoute, fullShared, source(entry), callbacks, actors, entry,
      source(entry) === view.getSourceFile() ? checker.getTypeAtLocation(view) : undefined);
  }
  assert.ok(session.getBaseTypes().includes(checker.getTypeAtLocation(contract('ReaderControlDirectoryInputs'))),
    'ReadingSessionResources must explicitly extend ReaderControlDirectoryInputs for ArkTS');
  assert.equal(descendants(sessionSource, node => ts.isIdentifier(node) && node.text === 'ReaderReadingSurfaceInputs').length, 0,
    'no fake reading surface input wrapper may remain');
  const resources = one(view.members.filter(node => (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) &&
    node.name?.getText() === 'resources'), 'ReaderMountedReadingSceneView.resources');
  assert.equal(resources.type?.getText(), 'ReaderControlDirectoryInputs',
    'scene view forwards the narrow control directory view directly');
  const resourcesType = checker.getTypeAtLocation(resources);
  checkSessionInputs(checker, session, resources, 'ReaderMountedReadingSceneView.resources',
    surfaceCallbacks, surfaceActors, ['localSourceId']);
  assert.ok(checker.isTypeAssignableTo(session, resourcesType), 'scene view resources accepts the full session');
  const surfaceTree = parse('entry/src/main/ets/features/reading/ui/ReaderReadingSurfaceHost.ets');
  const scene = ownerDeclaration(surfaceTree, 'ReaderMountedReadingScene');
  const resourceReads = descendants(scene, node => ts.isPropertyAccessExpression(node) &&
    node.name.text === 'resources' && ts.isNonNullExpression(node.expression) &&
    node.expression.expression.getText() === 'this.view');
  assert.equal(resourceReads.length, 3, 'reading surface only reads renderState and forwards resources to syncPanelFrame');
  for (const read of resourceReads) {
    const parent = read.parent;
    const renderStateRead = ts.isPropertyAccessExpression(parent) && parent.expression === read &&
      parent.name.text === 'renderState';
    const syncFrameForward = ts.isCallExpression(parent) && parent.arguments.includes(read) &&
      ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === 'syncPanelFrame';
    assert.ok(renderStateRead || syncFrameForward,
      `unexpected reading surface resources access: ${parent.getText().slice(0, 80)}`);
  }
  for (const name of entries) {
    assert.equal(descendants(source(name), node => ts.isIdentifier(node) && node.text === 'ReadingSessionResources').length, 0,
      `${name} must not reference ReadingSessionResources`);
  }
});

test('session capability audit accepts cross-file read-only scene views and rejects full route providers or unrelated route-like types', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-session-audit-'));
  try {
    const sessionFile = join(dir, 'session.ets');
    const viewFile = join(dir, 'view.ets');
    const aliasFile = join(dir, 'aliases.ets');
    const surfaceFile = join(dir, 'surface.ets');
    writeFileSync(sessionFile, [
      'export interface ReadingSessionRoute {',
      '  readonly bookId: () => string;',
      '  readonly onSwitchSource: (focusId?: string) => void;',
      '}',
      'export interface ReadingSessionSharedActors {',
      '  readonly pageGeometry: { readonly width: number };',
      '}',
      'export interface ReadingSessionResources {',
      '  readonly route: ReadingSessionRoute;',
      '  readonly shared: ReadingSessionSharedActors;',
      '}',
      '',
    ].join('\n'));
    writeFileSync(aliasFile, [
      "import type { ReadingSessionRoute } from './session';",
      'export type ReaderRouteProvider = () => ReadingSessionRoute;',
      'export type ReaderRouteList = ReadingSessionRoute[];',
      '',
    ].join('\n'));
    const readonlyView = [
      'export interface ReaderSceneSwitchAction {',
      '  readonly onSwitchSource: (focusId?: string) => void;',
      '}',
      '',
    ].join('\n');
    const methodView = [
      'export interface ReaderSceneSwitchAction {',
      '  onSwitchSource(focusId?: string): void;',
      '}',
      '',
    ].join('\n');
    const baseSurface = [
      "import type { ReaderSceneSwitchAction } from './view';",
      "import type { ReadingSessionRoute, ReadingSessionResources, ReadingSessionSharedActors } from './session';",
      'interface SurfaceRoute { readonly bookId: () => string; }',
      'interface SurfaceActors { readonly pageGeometry: { readonly width: number }; }',
      'interface SurfaceInputs { readonly route: SurfaceRoute; readonly shared: SurfaceActors; }',
      'interface ReaderMountedReadingSceneView extends ReaderSceneSwitchAction {',
      '  readonly resources: SurfaceInputs;',
      '}',
      'function requestSceneSwitch(action: ReaderSceneSwitchAction, focusId: string): void {',
      '  action.onSwitchSource(focusId);',
      '}',
      '',
    ].join('\n');
    const build = (content, viewContent = readonlyView) => {
      writeFileSync(viewFile, viewContent);
      writeFileSync(surfaceFile, content);
      const program = ts.createProgram([sessionFile, viewFile, aliasFile, surfaceFile], { noEmit: true, types: [], noResolve: true });
      const checker = program.getTypeChecker();
      const sessionSource = program.getSourceFile(sessionFile);
      const typeOf = name => checker.getTypeAtLocation(one(sessionSource.statements.filter(node =>
        ts.isInterfaceDeclaration(node) && node.name.text === name), name));
      const surfaceSource = program.getSourceFile(surfaceFile);
      const view = one(surfaceSource.statements.filter(node =>
        ts.isInterfaceDeclaration(node) && node.name.text === 'ReaderMountedReadingSceneView'), 'view');
      return {
        check: () => assertNoWiderSessionTypes(ts, checker, typeOf('ReadingSessionResources'), typeOf('ReadingSessionRoute'),
          typeOf('ReadingSessionSharedActors'), surfaceSource, ['bookId'], ['pageGeometry'], 'Surface',
          checker.getTypeAtLocation(view)),
      };
    };
    build(baseSurface).check();
    // A view may declare the shared callback as a method signature instead of a readonly property.
    build(baseSurface, methodView).check();
    const fullProvider = baseSurface.replace('function requestSceneSwitch',
      'type ReaderRouteProvider = () => ReadingSessionRoute;\n' +
      'function useProvider(provider: ReaderRouteProvider): void { provider(); }\nfunction requestSceneSwitch');
    assert.throws(() => build(fullProvider).check(),
      /ReadingSessionRoute exposes wider session capability \(route\.onSwitchSource\)/);
    const crossFileProvider = baseSurface
      .replace("import type { ReaderSceneSwitchAction } from './view';",
        "import type { ReaderSceneSwitchAction } from './view';\nimport type { ReaderRouteProvider } from './aliases';")
      .replace('function requestSceneSwitch',
        'function useProvider(provider: ReaderRouteProvider): void { provider(); }\nfunction requestSceneSwitch');
    assert.throws(() => build(crossFileProvider).check(),
      /ReaderRouteProvider exposes wider session capability \(route\.onSwitchSource\)/);
    const crossFileList = baseSurface
      .replace("import type { ReaderSceneSwitchAction } from './view';",
        "import type { ReaderSceneSwitchAction } from './view';\nimport type { ReaderRouteList } from './aliases';")
      .replace('function requestSceneSwitch',
        'function useRouteList(routes: ReaderRouteList): void { void routes; }\nfunction requestSceneSwitch');
    assert.throws(() => build(crossFileList).check(),
      /ReaderRouteList exposes wider session capability \(route\.onSwitchSource\)/);
    const sameNameSecondary = baseSurface.replace('interface ReaderMountedReadingSceneView extends ReaderSceneSwitchAction {',
      'interface ReaderOtherRoute { readonly onSwitchSource: (focusId?: string) => void; }\n' +
      'interface ReaderMountedReadingSceneView extends ReaderSceneSwitchAction {\n  readonly otherRoute?: ReaderOtherRoute;');
    assert.throws(() => build(sameNameSecondary).check(),
      /ReaderOtherRoute exposes wider session capability \(route\.onSwitchSource\)/);
    const viaSession = baseSurface.replace('interface ReaderMountedReadingSceneView extends ReaderSceneSwitchAction {',
      'interface ExtraResources { readonly route: ReaderSceneSwitchAction; }\n' +
      'interface ReaderMountedReadingSceneView extends ReaderSceneSwitchAction {\n  readonly otherResources?: ExtraResources;');
    assert.throws(() => build(viaSession).check(),
      /ExtraResources exposes wider session capability \(route\.onSwitchSource\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ReadingSurface, ReaderReadingSurfaceHost, and ReaderPageTurnController wire runtime status bar visibility into bookmark ribbon and StatusBarPaper', () => {
  const surfaceFile = 'features/reading/ui/ReadingSurface.ets';
  const surfaceTree = parse(`entry/src/main/ets/${surfaceFile}`);
  const surfaceStruct = ownerDeclaration(surfaceTree, 'ReadingSurface');
  const topInfoProp = one(surfaceStruct.members.filter(node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'topInfoSuppressed'), 'ReadingSurface.topInfoSuppressed');
  assert.ok(ts.getDecorators(topInfoProp)?.some(d => d.expression.getText() === "StorageProp('readerTopInfoSuppressed')"));
  assert.equal(topInfoProp.initializer?.getText(), 'false');
  const surfaceBuild = method(surfaceFile, 'build', 'ReadingSurface');
  const ribbonSuppressedCall = one(descendants(surfaceBuild, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerBookmarkRibbonSuppressed'), 'readerBookmarkRibbonSuppressed call');
  assert.deepEqual(
    ribbonSuppressedCall.arguments.map(arg => arg.getText()),
    ['this.topInfoSuppressed', 'this.bookmark.topAccessoryY', 'this.layout'],
  );

  const hostFile = 'features/reading/ui/ReaderReadingSurfaceHost.ets';
  const effectiveStatusDecl = methodDeclaration(hostFile, 'effectiveStatusBarVisible', 'ReaderMountedReadingScene');
  assert.equal(effectiveStatusDecl.type?.getText(), 'boolean');
  assert.ok(descendants(effectiveStatusDecl.body, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerStatusBarTemporarilyVisible').length === 1);
  const hostBuild = method(hostFile, 'build', 'ReaderMountedReadingScene');
  const statusGuardIf = one(descendants(hostBuild, node => ts.isIfStatement(node) &&
    node.expression.getText() === 'this.effectiveStatusBarVisible()' &&
    components(node.thenStatement, 'ReaderStatusBarPaper').length === 1), 'effectiveStatusBarVisible -> ReaderStatusBarPaper');
  assert.ok(statusGuardIf);

  const turnFile = 'features/reading/ui/ReaderPageTurnController.ets';
  const pullPaperTopDecl = methodDeclaration(turnFile, 'bookmarkPullPaperTop', 'ReaderPageTurnController');
  assert.equal(pullPaperTopDecl.type?.getText(), 'number');
  const pullCall = one(descendants(pullPaperTopDecl.body, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'bookmarkPullPaperTop'), 'pageGeometry.bookmarkPullPaperTop');
  assert.deepEqual(pullCall.arguments.map(arg => arg.getText()), ['layout', 'hideStatusBar']);

  const snapshotMethod = method(turnFile, 'buildBookmarkSnapshot', 'ReaderPageTurnController');
  const ribbonCall = one(descendants(snapshotMethod, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'bookmarkRibbonPaperTop'), 'pageGeometry.bookmarkRibbonPaperTop');
  assert.deepEqual(ribbonCall.arguments.map(arg => arg.getText()), ['layout', 'hideStatusBar', 'cornerLayout']);
});

function decoratorNameAndArg(decorator) {
  if (ts.isCallExpression(decorator.expression)) {
    const firstArg = decorator.expression.arguments[0];
    return {
      name: decorator.expression.expression.getText(),
      arg: firstArg && ts.isStringLiteralLike(firstArg) ? firstArg.text : firstArg?.getText(),
    };
  }
  return { name: decorator.expression.getText(), arg: undefined };
}

test('RulesManagementPage dialogs receive viewport dimensions via @Prop without @Consume, and ReaderDialogViewport drops dead @Provide', () => {
  const rulesFile = 'features/settings/ui/RulesManagementPage.ets';
  const rulesTree = parse(`entry/src/main/ets/${rulesFile}`);

  for (const structName of ['RulesEditorDialogShell', 'RulesPreviewDialog']) {
    const structNode = ownerDeclaration(rulesTree, structName);
    const props = structNode.members.filter(ts.isPropertyDeclaration);
    const consumes = props.filter(p => ts.getDecorators(p)?.some(d => decoratorNameAndArg(d).name === 'Consume'));
    assert.deepEqual(
      consumes.map(p => p.name.getText()),
      [],
      `${structName} must not use @Consume (parent ViewPU is RulesManagementPage, not ReaderDialogViewport)`,
    );
    const widthProp = one(props.filter(p => p.name.getText() === 'containerWidthVp'), `${structName}.containerWidthVp`);
    assert.ok(ts.getDecorators(widthProp)?.some(d => decoratorNameAndArg(d).name === 'Prop'),
      `${structName}.containerWidthVp must be @Prop`);
  }

  const previewStruct = ownerDeclaration(rulesTree, 'RulesPreviewDialog');
  const previewHeightProp = one(
    previewStruct.members.filter(p => ts.isPropertyDeclaration(p) && p.name.getText() === 'containerHeightVp'),
    'RulesPreviewDialog.containerHeightVp',
  );
  assert.ok(ts.getDecorators(previewHeightProp)?.some(d => decoratorNameAndArg(d).name === 'Prop'),
    'RulesPreviewDialog.containerHeightVp must be @Prop');

  const editorStruct = ownerDeclaration(rulesTree, 'RulesEditorDialogShell');
  const editorHeightProp = one(
    editorStruct.members.filter(p => ts.isPropertyDeclaration(p) && p.name.getText() === 'containerHeightVp'),
    'RulesEditorDialogShell.containerHeightVp',
  );
  assert.ok(ts.getDecorators(editorHeightProp)?.some(d => decoratorNameAndArg(d).name === 'Prop'),
    'RulesEditorDialogShell.containerHeightVp must be @Prop');

  const rulesStruct = ownerDeclaration(rulesTree, 'RulesManagementPage');
  for (const stateName of ['dialogWidthVp', 'dialogHeightVp']) {
    const stateProp = one(
      rulesStruct.members.filter(p => ts.isPropertyDeclaration(p) && p.name.getText() === stateName),
      `RulesManagementPage.${stateName}`,
    );
    assert.ok(ts.getDecorators(stateProp)?.some(d => decoratorNameAndArg(d).name === 'State'),
      `RulesManagementPage.${stateName} must be @State so viewport updates drive dialog @Props reactively`);
  }

  const rulesBuild = method(rulesFile, 'build', 'RulesManagementPage');
  const dialogHost = one(components(rulesBuild, 'ReaderDialogHost'), 'RulesManagementPage ReaderDialogHost');
  const viewportCb = property(dialogHost.arguments[0], 'onViewportChange');
  assert.ok(ts.isArrowFunction(viewportCb) && viewportCb.parameters.length === 2,
    'ReaderDialogHost.onViewportChange must accept (widthVp, heightVp)');
  const [vwParam, vhParam] = viewportCb.parameters.map(p => p.name.getText());
  const assignedDialogWidth = descendants(viewportCb.body, node =>
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    node.left.getText() === 'this.dialogWidthVp' && node.right.getText() === vwParam);
  const assignedDialogHeight = descendants(viewportCb.body, node =>
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    node.left.getText() === 'this.dialogHeightVp' && node.right.getText() === vhParam);
  assert.equal(assignedDialogWidth.length, 1, 'onViewportChange must update this.dialogWidthVp');
  assert.equal(assignedDialogHeight.length, 1, 'onViewportChange must update this.dialogHeightVp');

  const contentCb = property(dialogHost.arguments[0], 'content');
  assert.ok(ts.isArrowFunction(contentCb), 'ReaderDialogHost.content must be an arrow function');
  assert.equal(contentCb.parameters.length, 2, 'ReaderDialogHost.content must accept (width, height) instead of dropping them');
  const [wParam, hParam] = contentCb.parameters.map(p => p.name.getText());
  const dialogCall = expectCall(one(contentCb.body.statements, 'content body').expression, 'dialog', 'this');
  assert.deepEqual(dialogCall.map(a => a.getText()), [wParam, hParam]);

  const dialogDecl = methodDeclaration(rulesFile, 'dialog', 'RulesManagementPage');
  assert.equal(dialogDecl.parameters.length, 2, 'RulesManagementPage.dialog must take (width, height)');
  const [dw, dh] = dialogDecl.parameters.map(p => p.name.getText());
  const editorCall = expectCall(one(descendants(dialogDecl.body, node =>
    ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
    node.expression.expression.getText() === 'this' && node.expression.name.text === 'editorDialog'),
  'this.editorDialog call'), 'editorDialog', 'this');
  assert.deepEqual(editorCall.map(a => a.getText()), [dw, dh]);

  const previewComp = one(components(dialogDecl.body, 'RulesPreviewDialog'), 'RulesPreviewDialog call');
  assert.equal(property(previewComp.arguments[0], 'containerWidthVp').getText(),
    `this.dialogWidthVp > 0 ? this.dialogWidthVp : ${dw}`);
  assert.equal(property(previewComp.arguments[0], 'containerHeightVp').getText(),
    `this.dialogHeightVp > 0 ? this.dialogHeightVp : ${dh}`);

  const editorDialogDecl = methodDeclaration(rulesFile, 'editorDialog', 'RulesManagementPage');
  assert.equal(editorDialogDecl.parameters.length, 2, 'RulesManagementPage.editorDialog must take (width, height)');
  const [ew, eh] = editorDialogDecl.parameters.map(p => p.name.getText());
  const shellComp = one(components(editorDialogDecl.body, 'RulesEditorDialogShell'), 'RulesEditorDialogShell call');
  assert.equal(property(shellComp.arguments[0], 'containerWidthVp').getText(),
    `this.dialogWidthVp > 0 ? this.dialogWidthVp : ${ew}`);
  assert.equal(property(shellComp.arguments[0], 'containerHeightVp').getText(),
    `this.dialogHeightVp > 0 ? this.dialogHeightVp : ${eh}`);

  const editorBodyScroll = one(components(method(rulesFile, 'scrollableBody', 'RulesEditorDialogShell'), 'Scroll'),
    'RulesEditorDialogShell Scroll');
  const [editorMaxHeightConstraint] = modifier(editorBodyScroll, 'constraintSize');
  assert.equal(property(editorMaxHeightConstraint, 'maxHeight').getText(), 'this.bodyMaxHeight()');
  const [editorNestedScroll] = modifier(editorBodyScroll, 'nestedScroll');
  assert.equal(property(editorNestedScroll, 'scrollForward').getText(), 'NestedScrollMode.SELF_FIRST');
  assert.equal(property(editorNestedScroll, 'scrollBackward').getText(), 'NestedScrollMode.SELF_FIRST');
  assert.match(method(rulesFile, 'bodyMaxHeight', 'RulesEditorDialogShell').getText(),
    /readerDialogScrollableBodyMaxHeight\('json-import'/);
  assert.equal(property(dialogHost.arguments[0], 'scroller').getText(), 'this.viewportScroller');
  assert.equal(property(dialogHost.arguments[0], 'viewportNativeId').getText(), "this.editor ? '' : this.editorScroll.id");
  assert.equal(property(shellComp.arguments[0], 'scroller').getText(), 'this.editorScroller');
  assert.equal(property(shellComp.arguments[0], 'scrollNativeId').getText(), 'this.editorScroll.id');
  assert.match(property(shellComp.arguments[0], 'onScrollAppeared').getText(), /this\.editorScroll\.mount\(.*this\.editorScroller\)/);

  const previewRowsBody = method(rulesFile, 'previewRows', 'RulesPreviewDialog');
  const previewList = one(components(previewRowsBody, 'List'), 'RulesPreviewDialog List');
  const [maxHeightConstraint] = modifier(previewList, 'constraintSize');
  assert.equal(property(maxHeightConstraint, 'maxHeight').getText(), 'this.previewMaxHeight()');
  assert.match(method(rulesFile, 'previewMaxHeight', 'RulesPreviewDialog').getText(),
    /readerDialogScrollableBodyMaxHeight\('rules-subscription-preview'/);

  const viewportFile = 'ui/surfaces/ReaderDialogViewport.ets';
  const viewportTree = parse(`entry/src/main/ets/${viewportFile}`);
  const viewportStruct = ownerDeclaration(viewportTree, 'ReaderDialogViewport');
  for (const propName of ['viewportWidthVp', 'viewportHeightVp']) {
    const prop = one(viewportStruct.members.filter(p => ts.isPropertyDeclaration(p) && p.name.getText() === propName),
      `ReaderDialogViewport.${propName}`);
    const decorators = ts.getDecorators(prop)?.map(decoratorNameAndArg) ?? [];
    assert.equal(decorators.some(d => d.name === 'Provide'), false,
      `ReaderDialogViewport.${propName} must not keep dead @Provide`);
    assert.ok(decorators.some(d => d.name === 'State'),
      `ReaderDialogViewport.${propName} must remain @State for reactive viewport updates`);
  }

  for (const etsPath of globSync('entry/src/main/ets/**/*.ets', { cwd: repoRoot }).sort()) {
    const tree = parse(etsPath);
    for (const prop of descendants(tree, ts.isPropertyDeclaration)) {
      for (const dec of ts.getDecorators(prop) ?? []) {
        const info = decoratorNameAndArg(dec);
        if (info.name === 'Consume' &&
          (info.arg === 'readerDialogViewportWidth' || info.arg === 'readerDialogViewportHeight')) {
          assert.fail(`${etsPath} still has @Consume('${info.arg}')`);
        }
      }
    }
  }
});

test('RulesManagementPage header add action passes plus symbol so native title bar uses circular glass icon', () => {
  const rulesFile = 'features/settings/ui/RulesManagementPage.ets';
  const headerActionsBody = method(rulesFile, 'headerActions', 'RulesManagementPage');
  const ret = one(descendants(headerActionsBody, ts.isReturnStatement), 'headerActions return');
  assert.ok(ts.isArrayLiteralExpression(ret.expression) && ret.expression.elements.length === 1);
  const addAction = ret.expression.elements[0];
  assert.equal(property(addAction, 'id').text, 'reader-rules-add');
  assert.equal(property(addAction, 'label').text, '新增');
  const symbolExpr = property(addAction, 'symbol');
  const symbolArgs = expectCall(symbolExpr, 'readerUiSymbol');
  assert.equal(symbolArgs[0].text, 'plus');

  const pageHeaderBody = method(rulesFile, 'pageHeader', 'RulesManagementPage');
  const backBar = one(components(pageHeaderBody, 'PageBackBar'), 'RulesManagementPage PageBackBar');
  const barOpts = backBar.arguments[0];
  expectCall(property(barOpts, 'secondaryActions'), 'headerActions', 'this');
  assert.equal(property(barOpts, 'secondaryChrome').getText(), 'this.secondaryChrome');
  assert.equal(property(barOpts, 'trailingWidthVp').getText(), '56');
  expectBuilder(barOpts, 'trailing', 'trailingAction');
});

test('P1-D #14 & #15: ReaderStandardPage scales classic fallback header height and SharedDownloadScene aligns normal vs selecting header actions and count slot', () => {
  const stdFile = 'ui/layout/ReaderStandardPage.ets';
  const headerHeightBody = method(stdFile, 'headerHeight');
  assert.ok(descendants(headerHeightBody, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.fallbackHeaderBarHeight').length >= 1,
  'ReaderStandardPage.headerHeight must use scaled fallbackHeaderBarHeight');
  const fallbackDecl = method(stdFile, 'fallbackHeaderBarHeight');
  assert.ok(descendants(fallbackDecl, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerScaledBarHeight').length >= 2,
  'ReaderStandardPage.fallbackHeaderBarHeight must compute scaled floating & non-floating heights via readerScaledBarHeight');

  const downloadFile = 'features/downloads/ui/SharedDownloadScene.ets';
  const downloadTree = parse(`entry/src/main/ets/${downloadFile}`);
  const headerActionsBody = method(downloadFile, 'headerActions', 'SharedDownloadScene');
  const actionObjects = descendants(headerActionsBody, ts.isObjectLiteralExpression);
  const manageAction = actionObjects.find(obj =>
    obj.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'id' && p.initializer.getText() === "'reader-download:manage'"));
  assert.ok(manageAction !== undefined, 'headerActions must define reader-download:manage');
  assert.equal(
    manageAction.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'borderless' && p.initializer.kind === ts.SyntaxKind.TrueKeyword),
    false,
    'Normal-state manage action must not use borderless: true',
  );
  assert.ok(
    manageAction.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'symbol'),
    'Normal-state manage action must provide a symbol so native and classic/wide modes render the shared circular icon action',
  );
  const manageSymbolArgs = expectCall(property(manageAction, 'symbol'), 'readerUiSymbol');
  assert.notEqual(manageSymbolArgs[0].text, 'check',
    'Normal-state manage action must not use the checkmark symbol');
  assert.equal(manageSymbolArgs[0].text, 'edit',
    'Normal-state manage action must use the edit symbol (square_and_pencil)');

  const selectObj = actionObjects.find(o =>
    o.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'id' && p.initializer.getText() === "'reader-download:select-all'"));
  assert.ok(selectObj !== undefined, "headerActions must define 'reader-download:select-all'");
  const selectSymbol = expectCall(property(selectObj, 'symbol'), 'readerUiSymbol')[0];
  assert.ok(ts.isConditionalExpression(selectSymbol), 'select-all and deselect-all have different symbols');
  assert.equal(selectSymbol.whenTrue.text, 'minus');
  assert.equal(selectSymbol.whenFalse.text, 'check');
  const selectLabel = property(selectObj, 'label');
  assert.ok(ts.isCallExpression(selectLabel) && ts.isPropertyAccessExpression(selectLabel.expression));
  const selectLabelBody = method(downloadFile, selectLabel.expression.name.text, 'SharedDownloadScene');
  assert.match(selectLabelBody.getText(), /'取消全选' : '全选'/);
  const selectClick = property(selectObj, 'onAction');
  assert.ok(ts.isArrowFunction(selectClick));
  const selectStatement = one(descendants(selectClick.body, ts.isExpressionStatement), 'guarded select-all click');
  const selectHandler = selectStatement.expression;
  assert.ok(ts.isCallExpression(selectHandler) && ts.isPropertyAccessExpression(selectHandler.expression) &&
    selectHandler.expression.expression.kind === ts.SyntaxKind.ThisKeyword);
  assert.match(selectClick.body.getText(), /this\.current\(\) && this\.selecting/);
  const selectHandlerBody = method(downloadFile, selectHandler.expression.name.text, 'SharedDownloadScene');
  assert.match(selectHandlerBody.getText(), /const next = toggleVisibleSelectAllBookKeys\([\s\S]*?this\.selectedBooks = next;/);
  assert.equal(
    actionObjects.some(o => o.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'id' && p.initializer.getText() === "'reader-download:manage-cancel'")),
    false,
    'The edit-mode close action belongs to the leading slot',
  );
  const pageHeaderBody = method(downloadFile, 'pageHeader', 'SharedDownloadScene');
  const pageHeaderBar = one(components(pageHeaderBody, 'PageBackBar'), 'PageBackBar in SharedDownloadScene.pageHeader');
  assert.match(property(pageHeaderBar.arguments[0], 'backFocusId').getText(), /'reader-download:manage-cancel'/);
  assert.match(property(pageHeaderBar.arguments[0], 'backSymbol').getText(), /\? 'close' : 'back'/);
  assert.match(property(pageHeaderBar.arguments[0], 'backLabel').getText(), /\? '关闭' : '返回'/);

  const trailingBody = method(downloadFile, 'headerTrailing', 'SharedDownloadScene');
  const selectGroup = one(components(trailingBody, 'ReaderSecondaryActionGroup'), 'unified icon headerTrailing action group');
  expectCall(property(selectGroup.arguments[0], 'actions'), 'headerActions', 'this');
  assert.equal(property(selectGroup.arguments[0], 'widthLimit').getText(), '44');
  assert.equal(property(selectGroup.arguments[0], 'nativeTitle').getText(), 'false');
  assert.equal(property(selectGroup.arguments[0], 'active').getText(), 'this.active && !this.covered && this.sheet.length === 0');
  assert.equal(components(trailingBody, 'ReaderButton').length, 0,
    'classic/wide non-selecting header must render the edit icon action instead of a text ReaderButton');
  assert.equal(property(manageAction, 'enabled').getText(), 'this.manageActionEnabled()');

  const listItemsBody = method(downloadFile, 'listItems', 'SharedDownloadScene');
  const optionGroup = one(components(listItemsBody, 'ReaderOptionGroup'), 'download type ReaderOptionGroup');
  assert.ok(optionGroup.arguments[0].properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'availableWidth'),
    'SharedDownloadScene must pass availableWidth to ReaderOptionGroup');

  const journeyFile = 'app/composition/ReaderDownloadJourney.ets';
  const journeyOpen = method(journeyFile, 'open', 'ReaderDownloadJourney');
  const openCalls = descendants(journeyOpen, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'open');
  const downloadsOpenCall = openCalls.find(call => call.expression.expression.getText() === 'this.ports.downloads()');
  assert.ok(downloadsOpenCall !== undefined);
  assert.ok(downloadsOpenCall.arguments.some(arg => arg.getText().includes('shelfBooks')),
    'ReaderDownloadJourney.open must pass ports.shelfBooks() seed summary to downloads().open');

  // Count text placeholder stays mounted even while loading with 0 rows
  const countTexts = descendants(listItemsBody, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'Text' &&
    node.arguments[0]?.getText().includes('this.bookCount'));
  assert.equal(countTexts.length, 1);
  assert.equal(countTexts[0].parent?.parent?.kind === ts.SyntaxKind.IfStatement, false,
    'Book count Text must stay mounted instead of unmounting during loading');
});

test('P1-B #4 SourceJourneySurface keeps catalog footer, veil, blur, and dock-gated end offset inside catalog layer and shields under-layer input during pop', () => {
  const chromeFile = 'features/source/ui/SourceJourneyPageChrome.ets';
  const chromeTree = parse(`entry/src/main/ets/${chromeFile}`);
  const chromeDecl = ownerDeclaration(chromeTree, 'SourceJourneyPageChrome');
  for (const removedMember of ['hasFooterOverlay', 'footerOverlay', 'bottomBlurBand']) {
    assert.equal(
      chromeDecl.members.some(m => ts.isPropertyDeclaration(m) && m.name.getText() === removedMember),
      false,
      `SourceJourneyPageChrome must not host top-level ${removedMember} above sliding panes`,
    );
  }
  const chromeImmersive = component(method(chromeFile, 'build', 'SourceJourneyPageChrome'), 'ReaderImmersiveTopContent');
  assert.equal(
    chromeImmersive.arguments[0].properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'bottomBlurBand'),
    false,
    'SourceJourneyPageChrome ReaderImmersiveTopContent must not apply bottomBlurBand across non-catalog panes',
  );

  const journeyFile = 'features/source/ui/SourceJourneySurface.ets';
  const journeyTree = parse(`entry/src/main/ets/${journeyFile}`);
  assert.equal(
    ownerDeclaration(journeyTree, 'SourceJourneySurface').members.some(m => ts.isMethodDeclaration(m) && m.name.getText() === 'hasCatalogFooter'),
    false,
    'SourceJourneySurface must not gate catalog footer on this.pane alone via hasCatalogFooter',
  );

  const catalogBody = method(journeyFile, 'catalog');
  const catalogList = component(catalogBody, 'List');
  assert.equal(modifier(catalogList, 'contentEndOffset')[0].getText(), '(this.catalogDockVisible() ? 92 : 16) + this.bottomSafeInset()',
    'catalog List must preserve 92vp contentEndOffset while dock is visible and collapse to 16vp when hidden plus bottom safe inset');
  const blurArg = modifier(catalogList, 'attributeModifier')[0];
  assert.ok(ts.isNewExpression(blurArg) && blurArg.expression.getText() === 'ReaderTopBlurModifier',
    'catalog List must own ReaderTopBlurModifier for bottom blur');

  const viewportBody = method(journeyFile, 'catalogViewport');
  assert.ok(
    descendants(viewportBody, node => ts.isCallExpression(node) && node.expression.getText() === 'this.catalog').length === 1,
    'catalogViewport must mount this.catalog()',
  );
  assert.ok(
    descendants(viewportBody, node => ts.isCallExpression(node) && node.expression.getText() === 'this.catalogFooterVeil').length === 1,
    'catalogViewport must mount this.catalogFooterVeil()',
  );
  assert.ok(
    descendants(viewportBody, node => ts.isCallExpression(node) && node.expression.getText() === 'this.catalogFooterContent').length === 1,
    'catalogViewport must own this.catalogFooterContent()',
  );
  const shield = one(components(viewportBody, 'Column').filter(node => {
    try { return modifier(node, 'hitTestBehavior')[0].getText() === 'HitTestMode.Block'; } catch { return false; }
  }), 'catalog layer passive input shield');
  assert.equal(modifier(shield, 'accessibilityLevel')[0].text, 'no');

  const pageContentBody = method(journeyFile, 'pageContent');
  const catalogBranch = one(descendants(pageContentBody, ts.isIfStatement).filter(stmt =>
    stmt.expression.getText() === "this.pane === 'catalog' || this.underPane === 'catalog'"), 'catalog underPane branch');
  const catalogCall = one(descendants(catalogBranch.thenStatement, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.catalogViewport'), 'this.catalogViewport call');
  assert.match(
    property(catalogCall.arguments[0], 'interactive').getText(),
    /resolveSourceCatalogLayerInteractive\(this\.pane,\s*'catalog',\s*this\.paneMoving\)/,
  );
  const nonCatalogUnderBranch = one(descendants(pageContentBody, ts.isIfStatement).filter(stmt =>
    stmt.expression.getText() === "this.underPane !== undefined && this.underPane !== 'catalog'"), 'non-catalog underPane branch');
  const underShield = one(components(nonCatalogUnderBranch.thenStatement, 'Column').filter(node => {
    try { return modifier(node, 'hitTestBehavior')[0].getText() === 'HitTestMode.Block'; } catch { return false; }
  }), 'non-catalog underPane input shield');
  assert.equal(modifier(underShield, 'accessibilityLevel')[0].text, 'no');
});

test('P1-E #8 appearance mode switch wires single-source safeTop, scroll anchor continuity, unified cross-fade, and toggle reconciliation', () => {
  const stdFile = 'ui/layout/ReaderStandardPage.ets';
  const continuity = method(stdFile, 'applyChromeTransitionContinuity');
  assert.ok(descendants(continuity, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveReaderStandardScrollAnchor').length === 1);
  assert.ok(descendants(continuity, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveReaderNativeListScrollAnchor').length === 1);
  assert.ok(descendants(continuity, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.triggerAppearanceFade').length === 1);
  assert.ok(descendants(method(stdFile, 'resolvedImmersiveTitleHeight'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerImmersiveTitleFallbackHeight').length === 1);
  const scrollContent = method(stdFile, 'scrollContent');
  const scrollHostArgs = component(scrollContent, 'ReaderPageScrollHost').arguments[0];
  assert.equal(property(scrollHostArgs, 'scrollAnchorRequest').getText(), 'this.scrollAnchorRequest');
  const stdScaffoldArgs = component(method(stdFile, 'build'), 'ReaderPageScaffold').arguments[0];
  assert.equal(property(stdScaffoldArgs, 'headerOpacity').getText(), 'this.headerAppearanceOpacity');

  const routeStackFile = 'app/navigation/ReaderRouteStackSurface.ets';
  const routeStackTree = parse(`entry/src/main/ets/${routeStackFile}`);
  const routeStackOwner = ownerDeclaration(routeStackTree, 'ReaderRouteStackSurface');
  assert.ok(routeStackOwner.members.some(m => ts.isPropertyDeclaration(m) &&
    m.name.getText() === 'storedReduceMotion' &&
    m.getText().includes("@StorageProp('readerReduceMotion')")));
  const navChanged = method(routeStackFile, 'onNavigationPreferencesChanged');
  assert.ok(descendants(navChanged, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.titleAppearanceFade.handleChromeChanged').length === 1);

  const dirDestFile = 'features/reading/ui/ReaderDirectoryDestination.ets';
  const dirDestStackArgs = component(method(dirDestFile, 'build'), 'ReaderRouteStackSurface').arguments[0];
  assert.equal(property(dirDestStackArgs, 'reduceMotion').getText(), 'this.reduceMotion');

  const dirFile = 'features/reading/ui/ReaderFullDirectory.ets';
  assert.ok(descendants(method(dirFile, 'resize'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerFloatingHeaderBarFallbackHeight').length === 1);
  assert.ok(descendants(method(dirFile, 'applyChromeTransitionContinuity'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'triggerReaderAppearanceFadeIn').length === 1);
  assert.ok(descendants(method(dirFile, 'applyChromeTransitionContinuity'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'scheduleReaderPostLayoutScrollAnchor').length === 1);
  const dirScaffoldArgs = component(privateBuilder(dirFile, 'directoryFrame'), 'ReaderPageScaffold').arguments[0];
  assert.equal(property(dirScaffoldArgs, 'headerOpacity').getText(), 'this.headerAppearanceOpacity');
  const catalogArgs = component(privateBuilder(dirFile, 'catalog'), 'ReaderCatalogContent').arguments[0];
  assert.equal(property(catalogArgs, 'scrollAnchorRequest').getText(), 'this.catalogAnchorRequest');

  const catalogFile = 'features/reading/ui/ReaderCatalogContent.ets';
  const catalogAnchor = method(catalogFile, 'onScrollAnchorChanged');
  assert.ok(descendants(catalogAnchor, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveReaderStandardScrollAnchor').length === 1);
  assert.ok(descendants(catalogAnchor, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'scheduleReaderPostLayoutScrollAnchor').length === 1);

  const mainShellFile = 'app/navigation/MainTabShell.ets';
  assert.ok(descendants(method(mainShellFile, 'onNavigationPreferencesChanged'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.appearanceFade.handleChromeChanged').length === 1);
  const sourceChromeFile = 'features/source/ui/SourceJourneyPageChrome.ets';
  assert.ok(descendants(method(sourceChromeFile, 'onNavigationAppearanceChanged'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.appearanceFade.handleChromeChanged').length === 1);

  const scrollHostFile = 'ui/layout/ReaderPageScrollHost.ets';
  const anchorMethod = method(scrollHostFile, 'onScrollAnchorChanged');
  assert.ok(descendants(anchorMethod, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'scheduleReaderPostLayoutScrollAnchor').length === 1);

  const navHostFile = 'app/navigation/ReaderNavigationAppearanceHost.ets';
  const navBuild = method(navHostFile, 'build');
  const outgoingIf = one(descendants(navBuild, ts.isIfStatement).filter(stmt =>
    stmt.expression.getText() === 'this.outgoing !== undefined'), 'outgoing cross-fade branch');
  const outgoingStack = component(outgoingIf.thenStatement, 'Stack');
  assert.equal(modifier(outgoingStack, 'opacity')[0].getText(), 'this.outgoingOpacity');
  assert.equal(modifier(outgoingStack, 'hitTestBehavior')[0].getText(), 'HitTestMode.None');
  assert.equal(modifier(outgoingStack, 'accessibilityLevel')[0].text, 'no-hide-descendants');

  const toggleFile = 'ui/controls/ReaderToggle.ets';
  const toggleReconcile = method(toggleFile, 'reconcilePendingValue');
  assert.ok(descendants(toggleReconcile, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveReaderToggleReconcile').length === 1);

  const settingsFile = 'features/settings/ui/SettingsPage.ets';
  const generalBody = method(settingsFile, 'general');
  const nativeSwitch = one(components(generalBody, 'SettingsSwitchRow').filter(row =>
    property(row.arguments[0], 'label').text === '系统原生外观'), '系统原生外观 SettingsSwitchRow');
  assert.equal(property(nativeSwitch.arguments[0], 'isBusy').getText(), 'this.saving || this.appearanceSwitching');
  assert.equal(property(nativeSwitch.arguments[0], 'blocked').getText(),
    'this.saving || this.navigationPending || this.appearanceSwitching');
  assert.ok(descendants(property(nativeSwitch.arguments[0], 'onChange'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.saveNavigationAppearance').length === 1);
});

test('P1-B2 #4 & #5 SourceJourneySurface unifies groups/import/create return paths, catalog top more-menu ownership, and virtualized single-source import details', () => {
  const journeyFile = 'features/source/ui/SourceJourneySurface.ets';
  const journeyTree = parse(`entry/src/main/ets/${journeyFile}`);

  // #4: Return paths (groups / import / create) all route via open("catalog") -> transitionTo("catalog")
  const transitionBody = method(journeyFile, 'transitionTo');
  assert.ok(descendants(transitionBody, node => ts.isBinaryExpression(node) &&
    node.getText().includes("actor !== 'groups'") &&
    node.getText().includes("actor !== 'group-detail'") &&
    node.getText().includes("actor !== 'import'")).length >= 1,
  'transitionTo must handle groups, group-detail, and import (including create) uniformly');

  // Create entry sets creating=true and enters import pane; return resets creating only on setPane("catalog")
  const menuActionBody = method(journeyFile, 'openHeaderMenuAction');
  assert.ok(descendants(menuActionBody, node => ts.isIfStatement(node) &&
    node.expression.getText() === "action === 'create'" &&
    descendants(node.thenStatement, s => ts.isBinaryExpression(s) && s.left.getText() === 'this.creating' && s.right.kind === ts.SyntaxKind.TrueKeyword).length === 1 &&
    descendants(node.thenStatement, c => ts.isCallExpression(c) && c.expression.getText() === 'this.open' && c.arguments[0]?.text === 'import').length === 1).length === 1);

  const importBuild = method(journeyFile, 'build', 'SourceImportPane');
  assert.equal(modifier(component(importBuild, 'List'), 'contentEndOffset')[0].getText(), '92 + this.bottomInset');
  for (const paneStruct of ['SourceGroupsPane', 'SourceSubscriptionsPane', 'SourceSubscriptionReviewPane']) {
    const paneList = component(method(journeyFile, 'build', paneStruct), 'List');
    assert.equal(modifier(paneList, 'contentEndOffset')[0].getText(), '16 + this.bottomInset', `${paneStruct} List must keep 16vp end offset plus bottom inset`);
  }

  // Top more menu (chrome menuId/menuEnabled/menuVisible + more sheet) must be owned strictly by non-transitioning catalog layer
  const buildBody = method(journeyFile, 'build', 'SourceJourneySurface');
  const chrome = component(buildBody, 'SourceJourneyPageChrome');
  const chromeOpts = chrome.arguments[0];
  for (const propName of ['menuId', 'menuEnabled', 'menuVisible']) {
    const propExpr = property(chromeOpts, propName).getText();
    assert.match(propExpr, /resolveSourceCatalogLayerInteractive\(this\.pane,\s*'catalog',\s*this\.paneMoving\)/,
      `SourceJourneyPageChrome.${propName} must bind to active non-transitioning catalog layer`);
  }
  assert.equal(descendants(chromeOpts, node => ts.isIdentifier(node) && node.text === 'underPane').length, 0,
    'SourceJourneyPageChrome must never receive underPane');
  const moreSheet = one(components(buildBody, 'ReaderBottomSheet').filter(node =>
    property(node.arguments[0], 'nativeId').text === 'reader-source-more-sheet'), 'reader-source-more-sheet');
  assert.match(property(moreSheet.arguments[0], 'visible').getText(),
    /resolveSourceCatalogLayerInteractive\(this\.pane,\s*'catalog',\s*this\.paneMoving\)/,
    'more sheet must bind to active non-transitioning catalog layer');

  // #5: SourceImportPane consumes single results array (never results.length + failures.length or ForEach(failures))
  // and renders detail rows as independent LazyForEach ListItems directly inside List.
  const importStruct = ownerDeclaration(journeyTree, 'SourceImportPane');
  assert.equal(descendants(importStruct, node => ts.isPropertyAccessExpression(node) &&
    node.getText() === 'this.importResult.failures').length, 0,
  'SourceImportPane must not read this.importResult.failures or double-count failures');
  assert.equal(descendants(importBuild, node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    node.getText().includes('results.length')).length, 0,
  'SourceImportPane must not add failures.length to results.length');
  const importList = component(importBuild, 'List');
  assert.ok(modifier(importList, 'cachedCount').length >= 1, 'SourceImportPane List must configure cachedCount');
  const lazyLoops = components(importList, 'LazyForEach');
  const resultLazy = one(lazyLoops.filter(node => node.arguments[0]?.getText() === 'this.resultRows'),
    'SourceImportPane resultRows LazyForEach');
  assert.equal(components(resultLazy.arguments[1], 'ListItem').length, 1,
    'each import detail row must be its own independent ListItem inside LazyForEach');
});

test('ReaderEditableInputModifier gates onAreaChange through readerEditableLocalAreaChanged', () => {
  const applyBody = method('ui/layout/ReaderEditableTarget.ets', 'apply', 'ReaderEditableInputModifier');
  const areaChangeCall = one(descendants(applyBody, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'onAreaChange'),
  'ReaderEditableInputModifier.apply onAreaChange');
  const handler = areaChangeCall.arguments[0];
  assert.ok(ts.isArrowFunction(handler) && handler.parameters.length === 2,
    'onAreaChange must accept (oldValue, newValue)');
  const gateCalls = descendants(handler.body, node => ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) && node.expression.text === 'readerEditableLocalAreaChanged');
  assert.equal(gateCalls.length, 1, 'onAreaChange must gate reveal through readerEditableLocalAreaChanged');
  const changedCalls = descendants(handler.body, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'changed');
  assert.equal(changedCalls.length, 1, 'onAreaChange must call target.changed() only inside the local-area guard');
  const guardingIf = descendants(handler.body, node => ts.isIfStatement(node) &&
    descendants(node.expression, expr => ts.isCallExpression(expr) &&
      ts.isIdentifier(expr.expression) && expr.expression.text === 'readerEditableLocalAreaChanged').length === 1 &&
    descendants(node.thenStatement, stmt => stmt === changedCalls[0]).length === 1);
  assert.equal(guardingIf.length, 1, 'target.changed() must be guarded by readerEditableLocalAreaChanged(...)');
});
