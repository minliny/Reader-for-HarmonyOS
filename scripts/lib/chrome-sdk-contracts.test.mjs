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
  assert.equal(property(icon, 'inNativeTitleBar').kind, ts.SyntaxKind.TrueKeyword);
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
    'this.navigationPreferences', 'this.scheme', 'this.systemScheme', 'this.inNativeTitleBar', 'this.pressPointer >= 0',
  ]);

  const classic = component(method(file, 'classicLabelAction', owner), 'Button');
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

test('Index allocates the safe top between secondary header and classic route frame', () => {
  const route = privateBuilder('pages/Index.ets', 'secondaryRouteSurface');
  const options = component(route, 'AppSecondaryRouteStack').arguments[0];
  const inset = property(options, 'headerTopSafeInset');
  assert.ok(ts.isConditionalExpression(inset));
  assert.equal(inset.condition.getText(),
    'chrome !== undefined && !this.expandedLayout() && !chrome.nativeTitle(this.navigationPreferences)');
  assert.equal(inset.whenTrue.text, '0');
  assert.ok(ts.isPropertyAccessExpression(inset.whenFalse));
  assert.equal(inset.whenFalse.name.text, 'headerTopSafeInset');
  assert.deepEqual(expectCall(inset.whenFalse.expression, 'chromePolicy', 'this').map(node => node.getText()),
    ['route', 'embeddedWide']);

  const fallback = one(method('pages/Index.ets', 'secondaryRouteTopPadding').statements.filter(ts.isReturnStatement),
    'classic route frame inset');
  assert.ok(ts.isConditionalExpression(fallback.expression));
  expectCall(fallback.expression.condition, 'nativeTitle', 'chrome');
  assert.equal(fallback.expression.whenTrue.text, '0');
  expectCall(fallback.expression.whenFalse, 'appContentTopInset', 'this');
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
  expectCall(branch.expression, 'secondaryContract', 'this');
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

  const source = component(method('features/source/ui/SourceJourneyPageChrome.ets', 'page'), 'Column');
  const space = property(source.arguments[0], 'space');
  assert.equal(space.getText(), 'this.nativeTitle ? 0 : 10');
  const top = property(modifier(source, 'padding')[0], 'top');
  assert.equal(top.condition.getText(), 'this.nativeTitle');
  assert.equal(expectCall(top.whenTrue, 'readerNativeSecondaryContentStartInset')[0].getText(), 'this.topSafeInset');
  assert.equal(top.whenFalse.getText(), 'this.topSafeInset');
});

test('detail title fades across 32vp after the visible cover and its effective hero inset', () => {
  const file = 'features/reading/ui/LocalBookDetail.ets';
  const tree = parse(`entry/src/main/ets/${file}`);
  for (const [name, value] of [
    ['DETAIL_HERO_TOP_INSET_VP', '12'], ['DETAIL_COVER_HEIGHT_VP', '118'], ['DETAIL_TITLE_FADE_VP', '32'],
  ]) {
    const declaration = one(descendants(tree, node => ts.isVariableDeclaration(node) && node.name.getText() === name), name);
    assert.equal(declaration.initializer.getText(), value);
  }
  const inset = one(method(file, 'detailHeroTopInset').statements, 'mode-specific hero inset').expression;
  expectCall(inset.condition.left, 'secondaryNativeTitle', 'this');
  assert.equal(inset.condition.right.getText(), '!this.wideDetail()');
  assert.equal(inset.whenTrue.text, '0');
  assert.equal(inset.whenFalse.getText(), 'DETAIL_HERO_TOP_INSET_VP');
  const layout = one(method(file, 'documents').statements, 'wide and narrow detail documents');
  for (const [branch, host] of [[layout.thenStatement, 'Row'], [layout.elseStatement, 'Column']]) {
    const root = branch.statements[0].expression;
    const block = components(root, host)[0];
    expectCall(property(modifier(block, 'padding')[0], 'top'), 'detailHeroTopInset', 'this');
  }
  const [coverEnd, opacity] = method(file, 'updateDetailTitle').statements;
  assert.equal(coverEnd.declarationList.declarations[0].initializer.getText(),
    'this.detailHeroTopInset() + DETAIL_COVER_HEIGHT_VP');
  const ramp = one(descendants(opacity, node => ts.isBinaryExpression(node) &&
    node.right.getText() === 'DETAIL_TITLE_FADE_VP'), 'title fade distance');
  assert.equal(ramp.operatorToken.kind, ts.SyntaxKind.SlashToken);
  assert.equal(ramp.left.expression.getText(), 'offset - coverEnd');
});

test('bookshelf management and settings keep legacy padding without stacking it below native chrome', () => {
  const file = 'features/bookshelf/ui/BookshelfSecondary.ets';
  for (const [owner, builder, nativeCondition] of [
    ['BookshelfManagementSurface', 'main', 'this.secondaryChrome?.nativeTitle(this.navigation) === true'],
    ['BookshelfSettingsPage', 'preferences', '!this.embeddedWide && this.secondaryChrome?.nativeTitle(this.navigation) === true'],
  ]) {
    const [revision, inset] = method(file, 'contentTopPadding', owner).statements;
    assert.equal(revision.expression.getText(), 'this.metricsRevision');
    assert.equal(inset.expression.condition.getText(), nativeCondition);
    assert.equal(inset.expression.whenTrue.text, '0');
    assert.equal(inset.expression.whenFalse.getText(), 'TOK_SPACE_MD');
    const root = components(method(file, builder, owner), 'Column')[0];
    const padding = modifier(root, 'padding')[0];
    expectCall(property(padding, 'top'), 'contentTopPadding', 'this');
    for (const edge of ['left', 'right', 'bottom']) {
      assert.equal(property(padding, edge).getText(), 'TOK_SPACE_MD');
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
  const mounting = one(method(standardPath, 'pageBody').statements, 'one body carrier routing decision');
  assert.ok(ts.isIfStatement(mounting));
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

  for (const file of [
    'features/reading/ui/LocalBookDetail.ets',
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
  const safeBottom = expectCall(property(sourceChrome.arguments[0], 'bottomSafeInset'), 'readerInteractiveSafeBottom');
  expectCall(safeBottom[0], 'metrics', 'ReaderWindowCoordinator');
  const sourcePath = 'features/source/ui/SourceJourneyPageChrome.ets';
  const sourceViewport = component(method(sourcePath, 'page'), 'Column');
  assert.equal(property(modifier(sourceViewport, 'padding')[0], 'bottom').getText(), 'this.bottomSafeInset');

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
