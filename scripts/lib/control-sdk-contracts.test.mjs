import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';
import { ReaderTransientFeedback, READER_TRANSIENT_TOAST_STORAGE_KEY } from '../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const { ts, parse } = createHarmonyEtsParser();
const source = path => parse(`entry/src/main/ets/${path}.ets`);

function findNodes(root, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return matches;
}

function method(root, name) {
  const matches = findNodes(root, node => ts.isMethodDeclaration(node) && node.name.getText() === name);
  assert.equal(matches.length, 1, `Expected a single ${name} method`);
  return matches[0];
}

function attributeName(node) {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : undefined;
}

function componentChainCalls(component) {
  const calls = [];
  let node = component;
  while (node.parent && ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node &&
      node.parent.parent && ts.isCallExpression(node.parent.parent) && node.parent.parent.expression === node.parent) {
    node = node.parent.parent;
    calls.push({ name: attributeName(node), args: node.arguments });
  }
  return calls;
}

function componentAttributes(root, name) {
  const components = findNodes(root, node => node.kind === ts.SyntaxKind.EtsComponentExpression && node.expression.getText() === name);
  return components.map(component => {
    const attributes = new Map();
    for (const { name: attribute, args } of componentChainCalls(component)) {
      assert.ok(!attributes.has(attribute), `Unexpected repeated ${name}.${attribute} attribute`);
      attributes.set(attribute, args[0]);
    }
    return { component, attributes };
  });
}

function nodeProperties(node) {
  assert.ok(node && ts.isObjectLiteralExpression(node));
  return Object.fromEntries(node.properties.map(property => {
    assert.ok(ts.isPropertyAssignment(property));
    return [property.name.getText(), property.initializer.getText()];
  }));
}

function callArgs(node, name) {
  assert.ok(node && (ts.isCallExpression(node) || ts.isNewExpression(node)), name);
  assert.equal(node.expression.getText(), name);
  return node.arguments;
}

function pressMotion(paint, hit = paint) {
  assert.ok(hit.has('onTouch') && hit.has('onClick'), 'touch supplies feedback while click owns dispatch');
  const scale = callArgs(paint.get('scale'), 'readerPressScale');
  const opacity = callArgs(paint.get('opacity'), 'readerPressOpacity');
  const [clock] = callArgs(paint.get('animation'), 'readerPressAnimation');
  assert.equal(opacity[0].getText(), scale[0].getText());
  assert.equal(opacity[1].getText(), scale[1].getText());
  assert.equal(clock.getText(), scale[1].getText());
  assert.notEqual(clock.kind, ts.SyntaxKind.FalseKeyword);
  assert.ok(paint.get('animation').getStart() > Math.max(paint.get('scale').getStart(), paint.get('opacity').getStart()));
  return scale[0].getText();
}

test('a directory target catch invalidates its whole tree only inside the exact stale-view guard', () => {
  const path = 'entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets';
  const original = readFileSync(resolve(REPO_ROOT, path), 'utf8');
  const check = text => {
    const target = method(parse(path, text), 'useTarget');
    const catches = findNodes(target, node => attributeName(node) === 'catch');
    assert.equal(catches.length, 1);
    const [handler] = catches[0].arguments;
    const invalidations = findNodes(handler, node => ts.isCallExpression(node) &&
      node.expression.getText() === 'this.onTreeInvalidated');
    assert.deepEqual(invalidations.map(call => call.arguments.map(argument => argument.getText())), [['true']],
      'non-stale target failures must never invalidate the directory tree');
    const guards = findNodes(handler, node => ts.isIfStatement(node) &&
      node.expression.getText() === 'isReaderDirectoryViewStale(error)');
    assert.equal(guards.length, 1);
    assert.ok(findNodes(guards[0].thenStatement, node => node === invalidations[0]).length === 1);
    assert.equal(findNodes(handler, node => ts.isCallExpression(node) &&
      node.expression.getText() === 'this.feedback.show').length, 1);
    return handler;
  };
  const handler = check(original);
  const end = handler.body.getEnd() - 1;
  const withLateInvalidation = `${original.slice(0, end)}this.onTreeInvalidated(false);${original.slice(end)}`;
  assert.throws(() => check(withLateInvalidation), /non-stale target failures must never invalidate the directory tree/);
});

test('leaving or reopening the reader resets the shared feedback in its owner teardown', () => {
  const path = 'entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets';
  const original = readFileSync(resolve(REPO_ROOT, path), 'utf8');
  const check = text => {
    const reader = parse(path, text);
    const directCalls = name => method(reader, name).body.statements.map(statement => ts.isExpressionStatement(statement) &&
      ts.isCallExpression(statement.expression) ? statement.expression.expression.getText() : undefined);
    for (const entry of ['aboutToDisappear', 'restartReadingEntry']) {
      assert.equal(directCalls(entry).filter(call => call === 'this.retirePlayback').length, 1,
        `${entry} must call reader teardown directly`);
    }
    const calls = directCalls('retirePlayback');
    const retireIndex = calls.indexOf('this.chapterSession.resetRetiredSession');
    assert.ok(retireIndex >= 0);
    assert.equal(calls[retireIndex + 1], 'this.transientFeedback.reset',
      'reader feedback must reset unconditionally after the retiring session is reset');
    assert.equal(calls.filter(call => call === 'this.transientFeedback.reset').length, 1);
  };
  check(original);
  const withoutReset = original.replace('this.chapterSession.resetRetiredSession();\n    this.transientFeedback.reset();',
    'this.chapterSession.resetRetiredSession();');
  assert.notEqual(withoutReset, original);
  assert.throws(() => check(withoutReset), /reader feedback must reset unconditionally/);
  const hiddenTeardown = original.replace('aboutToDisappear(): void {\n    this.retirePlayback();',
    'aboutToDisappear(): void {\n    const unused = (): void => this.retirePlayback();');
  assert.notEqual(hiddenTeardown, original);
  assert.throws(() => check(hiddenTeardown), /aboutToDisappear must call reader teardown directly/);
});

test('the real feedback reset lets the next book repeat a message and leaves a different owner visible', t => {
  const storage = new Map();
  const oldStorage = globalThis.AppStorage;
  globalThis.AppStorage = { get: key => storage.get(key), setOrCreate: (key, value) => storage.set(key, value) };
  t.after(() => { globalThis.AppStorage = oldStorage; });
  const transientFeedback = new ReaderTransientFeedback();
  const otherOwner = new ReaderTransientFeedback();
  const publish = (target, message) => target.show(() => ({}), { message, dedupeMs: 60000 }, () => true);
  assert.equal(publish(transientFeedback, '当前章节暂不可用'), true);
  transientFeedback.reset();
  const oldRetired = storage.get(READER_TRANSIENT_TOAST_STORAGE_KEY).visible === false;
  const sameMessageAdmitted = publish(transientFeedback, '当前章节暂不可用');
  assert.equal(publish(otherOwner, '其他书页完成更新'), true);
  transientFeedback.reset();
  assert.equal(storage.get(READER_TRANSIENT_TOAST_STORAGE_KEY).message, '其他书页完成更新');
  assert.equal(storage.get(READER_TRANSIENT_TOAST_STORAGE_KEY).visible, true);
  assert.deepEqual({ oldRetired, sameMessageAdmitted }, { oldRetired: true, sameMessageAdmitted: true });
});

// Inspect native declarations without executing ArkUI or inferring rendered geometry.
test('circular actions bind their painted disc and expanded response region to shared geometry', () => {
  for (const name of ['ReaderFloatingGlassButton', 'ReaderSymbolStepButton']) {
    const tree = source(`ui/controls/${name}`);
    const buttons = componentAttributes(method(tree, 'build'), 'Button');
    assert.equal(buttons.length, 1, name);
    const [{ component, attributes: button }] = buttons;
    assert.deepEqual(nodeProperties(component.arguments[0]), { type: 'ButtonType.Circle', stateEffect: 'false' });
    assert.equal(button.get('width')?.getText(), 'READER_CIRCULAR_ACTION_DISC_VP');
    assert.equal(button.get('height')?.getText(), 'READER_CIRCULAR_ACTION_DISC_VP');
    assert.equal(button.get('padding')?.getText(), '0');
    assert.equal(pressMotion(button), 'this.pressPointer >= 0');
    if (name === 'ReaderFloatingGlassButton') {
      assert.deepEqual(nodeProperties(button.get('responseRegion')), {
        x: 'READER_CIRCULAR_ACTION_TARGET_OFFSET_VP', y: 'READER_CIRCULAR_ACTION_TARGET_OFFSET_VP',
        width: 'READER_CIRCULAR_ACTION_TARGET_VP', height: 'READER_CIRCULAR_ACTION_TARGET_VP',
      });
      assert.equal(button.get('allowForceDark')?.getText(), 'false');
      assert.equal(button.get('margin')?.getText(), 'READER_FLOATING_ACTION_DISC_MARGIN_VP');
      assert.equal(button.get('clip')?.getText(), 'false');
      assert.equal(button.get('hitTestBehavior')?.getText(), 'HitTestMode.Block');
      assert.equal(button.get('attributeModifier')?.getText(), 'this.paint()');
    } else {
      assert.deepEqual(callArgs(button.get('responseRegion'), 'readerUnionTouchRegion').map(arg => arg.getText()),
        ['READER_CIRCULAR_ACTION_DISC_VP', 'READER_CIRCULAR_ACTION_DISC_VP']);
      assert.deepEqual(nodeProperties(button.get('border')), { width: 'TOK_BORDER_W', color: "readerAppColor('TOK_LINE', this.scheme)" });
      assert.equal(button.get('borderRadius')?.getText(), 'READER_CIRCULAR_ACTION_RADIUS_VP');
      const order = [...button.keys()];
      assert.ok(order.indexOf('border') < order.indexOf('borderRadius'));
    }
  }
});

test('the union adds full bounds without losing the centered 44vp minimum', () => {
  const tree = source('ui/controls/ReaderActionAccessibility');
  const minimum = findNodes(tree, node => ts.isVariableDeclaration(node) && node.name.getText() === 'READER_ACTION_MIN_TARGET');
  assert.equal(minimum[0].initializer.text, '44');
  const returned = name => tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name.text === name)
    .body.statements.find(ts.isReturnStatement).expression;
  const union = returned('readerUnionTouchRegion');
  assert.ok(ts.isArrayLiteralExpression(union));
  const [bounds, target] = union.elements;
  assert.deepEqual(nodeProperties(bounds), { x: '0', y: '0', width: "'100%'", height: "'100%'" });
  assert.deepEqual(callArgs(target, 'readerActionTouchRegion').map(arg => arg.getText()), ['width', 'height']);
  const region = returned('readerActionTouchRegion');
  for (const [offset, size] of [['x', 'width'], ['y', 'height']]) {
    const numeric = key => {
      const value = region.properties.find(prop => prop.name.getText() === key).initializer;
      assert.ok(ts.isConditionalExpression(value));
      assert.equal(value.condition.getText(), `typeof ${size} === 'number'`);
      assert.equal(value.whenFalse.getText(), key === offset ? '0' : size);
      return value.whenTrue;
    };
    assert.equal(numeric(offset).getText(), `Math.min(0, (${size} - READER_ACTION_MIN_TARGET) / 2)`);
    assert.equal(numeric(size).getText(), `Math.max(READER_ACTION_MIN_TARGET, ${size})`);
  }
});

test('floating glass applies one whole-node press opacity before choosing the material', () => {
  const paint = source('ui/controls/ReaderFloatingGlassButton');
  const [{ attributes: button }] = componentAttributes(method(paint, 'build'), 'Button');
  const calls = findNodes(paint, node => attributeName(node) === 'opacity');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].arguments[0] === button.get('opacity'), 'the material cannot override the button opacity');
  assert.deepEqual(callArgs(button.get('opacity'), 'readerPressOpacity').map(arg => arg.getText()),
    ['this.pressPointer >= 0', 'this.reduceMotion']);
  assert.ok(button.get('animation').getStart() < button.get('attributeModifier').getStart());
});

test('ArkWeb native buttons compose press feedback inside accessibility without replacing either modifier', () => {
  const actions = componentAttributes(source('ui/platform/ArkWebExecutionHost'), 'Button');
  assert.equal(actions.length, 3);
  for (const { component, attributes } of actions) {
    assert.equal(nodeProperties(component.arguments[0]).type, 'ButtonType.Capsule');
    const [, enabled, , , feedback, target] = callArgs(attributes.get('attributeModifier'), 'ReaderActionAccessibility');
    assert.equal(target.text, 'nativeButton');
    const args = callArgs(feedback, 'ReaderPressFeedback');
    assert.equal(args[2].text, 'native');
    assert.equal(args[3].getText(), 'undefined');
    assert.equal(args[4].getText(), enabled.getText());
    pressMotion(attributes);
  }
});

test('manga fold and download paint only their own delayed row key', () => {
  const buttons = componentAttributes(source('ui/patterns/MangaDirectoryEntryRow'), 'Button')
    .filter(({ component }) => nodeProperties(component.arguments[0]).type === 'ButtonType.Circle');
  assert.equal(buttons.length, 2);
  const keys = new Set();
  for (const { attributes } of buttons) {
    const press = pressMotion(attributes);
    const feedback = callArgs(attributes.get('attributeModifier'), 'ReaderPressFeedback');
    assert.equal(feedback[6].kind, ts.SyntaxKind.FalseKeyword);
    assert.equal(feedback[5].getText(), press);
    const observations = findNodes(attributes.get('onTouch'), node => attributeName(node) === 'observe');
    assert.equal(observations.length, 1);
    const key = observations[0].arguments[1].getText();
    assert.equal(press, `this.pressed === ${key}`);
    keys.add(key);
  }
  assert.equal(keys.size, 2);
  const folds = buttons.flatMap(({ component }) => findNodes(component.body, node =>
    attributeName(node) === 'animation' && attributeName(node.expression.expression) === 'rotate'));
  assert.equal(folds.length, 1);
  const fold = folds[0].arguments[0];
  assert.ok(ts.isConditionalExpression(fold));
  assert.equal(fold.condition.getText(), 'this.reduceMotion');
  assert.equal(fold.whenTrue.kind, ts.SyntaxKind.NullKeyword);
  assert.equal(callArgs(fold.whenFalse, 'readerMotionAnimateParam')[0].text, 'manga.directory.fold');
});

test('dropdown expansion and feedback exit use registered clocks with the live motion preference', () => {
  for (const [file, id] of [['controls/ReaderSelectPanel', 'dropdown.menu.expand'], ['feedback/ReaderTransientToast', 'message.feedback.exit']]) {
    const transitions = findNodes(source(`ui/${file}`), node => attributeName(node) === 'animateTo' &&
      node.arguments[0]?.arguments?.[0]?.text === id);
    assert.equal(transitions.length, 1, id);
    assert.equal(callArgs(transitions[0].arguments[0], 'readerMotionAnimateParam')[1].getText(), 'this.reduceMotion');
  }
});

test('discover apply and select bridge the native hit area to the inner visual row', () => {
  const apply = source('ui/controls/ReaderLabeledIconAction');
  const [{ component, attributes }] = componentAttributes(apply, 'Button');
  const [{ attributes: row }] = componentAttributes(component.body, 'Row');
  const painted = callArgs(row.get('attributeModifier'), 'ReaderLabeledIconRowModifier').at(-1);
  assert.equal(pressMotion(row, attributes), 'this.pressPointer >= 0');
  assert.equal(painted.getText(), 'this.pressPointer >= 0');
  const gradients = findNodes(apply, node => attributeName(node) === 'gradient');
  assert.ok(gradients.some(node => node.arguments[1].getText() === 'this.paintPressed'));

  const select = source('ui/controls/ReaderSelect');
  const [hit] = componentAttributes(method(select, 'phoneTrigger'), 'Button');
  const [visual] = componentAttributes(method(select, 'standardTrigger'), 'Row');
  assert.equal(pressMotion(visual.attributes, hit.attributes), 'this.pressPointer >= 0');
});

test('the rail passes its selected resting paint to the press modifier', () => {
  const rail = source('app/navigation/MainTabBar');
  const [{ attributes }] = componentAttributes(method(rail, 'tabItem'), 'Column');
  const [surface] = callArgs(attributes.get('attributeModifier'), 'ReaderPressFeedback');
  assert.equal(callArgs(surface, 'this.tabSurface')[0].getText(), 'tab.key');
  assert.ok(!attributes.has('backgroundColor'));
  assert.equal(pressMotion(attributes), 'this.press?.key === tab.key');
});

test('the back, recovery and choice controls each bind shared press motion to their native target', () => {
  const back = source('ui/chrome/PageBackBar');
  const buttons = componentAttributes(back, 'Button');
  assert.equal(buttons.length, 3);
  for (const { component, attributes } of buttons) {
    assert.equal(nodeProperties(component.arguments[0]).stateEffect, 'false');
    assert.equal(pressMotion(attributes), 'this.pressPointer >= 0');
    const modifier = attributes.get('attributeModifier');
    const feedback = modifier.expression.getText() === 'ReaderActionAccessibility' ? modifier.arguments[4] : modifier;
    callArgs(feedback, 'ReaderPressFeedback');
  }
  const [recovery] = componentAttributes(source('ui/feedback/ReaderRecoveryAction'), 'Button');
  const [recoveryPaint] = componentAttributes(recovery.component.body, 'Stack');
  assert.equal(pressMotion(recoveryPaint.attributes, recovery.attributes), 'this.pressPointer >= 0');
  const choice = source('ui/controls/ReaderChoiceRow');
  for (const [builder, node] of [['flowRow', 'Button'], ['normalRow', 'Row']]) {
    const [option] = componentAttributes(method(choice, builder), node);
    assert.equal(pressMotion(option.attributes), 'this.pressed');
  }
});

test('toast, batch and directory actions expose a single press and click target', () => {
  for (const [file, name] of [
    ['feedback/ReaderTransientToast', 'Button'],
    ['patterns/ReaderBatchActionBar', 'Row'],
    ['patterns/ReaderDirectoryLocateBar', 'Text'],
  ]) {
    const actions = componentAttributes(source(`ui/${file}`), name).filter(({ attributes }) => attributes.has('onClick'));
    assert.equal(actions.length, 1, file);
    const [{ component, attributes }] = actions;
    pressMotion(attributes);
    const feedback = callArgs(attributes.get('attributeModifier'), 'ReaderPressFeedback');
    if (name === 'Button') {
      assert.equal(nodeProperties(component.arguments[1]).type, 'ButtonType.Capsule');
      assert.equal(feedback[2].text, 'native');
    } else {
      assert.equal(attributes.get('accessibilityRole')?.getText(), 'AccessibilityRoleType.BUTTON');
      assert.ok(attributes.has('accessibilityText') && attributes.has('enabled'));
    }
  }
});

test('toolbar-wide and chapter-step no longer opt out of shared icon feedback', () => {
  const specs = source('ui/controls/ReaderControlSpecs');
  for (const name of ['TOOLBAR_WIDE_ICON', 'READER_CHAPTER_STEP_ICON']) {
    const [spec] = findNodes(specs, node => ts.isVariableDeclaration(node) && node.name.getText() === name);
    assert.notEqual(nodeProperties(spec.initializer).pressFeedback, 'false', name);
  }
});

test('shared controls animate individual targets and retain the native click path', () => {
  for (const [file, count] of [
    ['controls/ReaderOptionGroup', 3], ['controls/ReaderSearchField', 1], ['controls/ReaderVisualChoiceStrip', 1],
    ['patterns/ReaderBottomTabBar', 1], ['surfaces/ReaderDialogSurface', 2], ['surfaces/ReaderActionMenuSurface', 2],
  ]) {
    const buttons = componentAttributes(source(`ui/${file}`), 'Button');
    assert.equal(buttons.length, count, file);
    for (const { attributes } of buttons) {
      const pressed = pressMotion(attributes);
      if (file === 'surfaces/ReaderActionMenuSurface') {
        const feedback = callArgs(attributes.get('attributeModifier'), 'ReaderPressFeedback');
        assert.equal(feedback[5].getText(), pressed);
        assert.equal(feedback[6].kind, ts.SyntaxKind.FalseKeyword);
      }
    }
  }
  const header = source('ui/surfaces/ReaderBoundedSurfaceHeader');
  const close = componentAttributes(header, 'Button');
  assert.equal(close.length, 4);
  assert.ok(close.every(({ attributes }) => attributes.has('closePress') && attributes.has('onClick')));
  const style = method(header, 'closePress');
  for (const name of ['readerPressScale', 'readerPressOpacity', 'readerPressAnimation', 'readerPressPointer']) {
    assert.equal(findNodes(style, node => ts.isCallExpression(node) && node.expression.getText() === name).length, 1);
  }
});

test('form row runs press and release through the same animation callback', () => {
  const row = source('ui/controls/ReaderFormRow');
  const writes = findNodes(row, node => ts.isBinaryExpression(node) && node.left.getText() === 'this.pressed' &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken);
  assert.equal(writes.length, 1);
  const [animation] = findNodes(row, node => ts.isCallExpression(node) && node.expression.getText() === 'readerAnimatePress');
  assert.equal(findNodes(animation.arguments[2], node => node === writes[0]).length, 1);
  assert.equal(writes[0].right.getText(), 'key.length > 0');
});

test('full reading edge actions bind the shared square and use their native response region', () => {
  const tree = source('features/reading/ui/ReaderControlTopBar');
  const buttons = componentAttributes(tree, 'Button').map(({ attributes }) => attributes).filter(attributes =>
    attributes.get('attributeModifier')?.arguments?.some(node => ts.isStringLiteral(node) &&
      ['退出阅读，返回上一页', '更多'].includes(node.text)));
  // The compact More button also uses that label, but is owned by a separate builder.
  const actions = buttons.filter(attributes => attributes.get('id')?.text !== 'reader-control-more-short');
  assert.equal(actions.length, 2);
  for (const attributes of actions) {
    assert.equal(attributes.get('width')?.getText(), 'READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE');
    assert.equal(attributes.get('height')?.getText(), 'READER_CONTROL_TOP_BAR_EDGE_ACTION_SIZE');
    assert.ok(!attributes.has('responseRegion'), 'The visible native frame owns the response region');
  }
});

test('reading chrome keeps leading and trailing slots free of symmetric minWidth padding', () => {
  const chrome = source('ui/chrome/ReaderReadingTopBar');
  const slots = componentAttributes(method(chrome, 'topBarSurface'), 'Row');
  const slot = edge => {
    const matching = slots.filter(({ attributes }) => attributes.get('id')?.text === `reader-control-topbar-${edge}`);
    assert.equal(matching.length, 1, edge);
    const [{ component, attributes }] = matching;
    const { statements } = component.body;
    assert.equal(statements.length, 1, edge);
    const [mounted] = statements;
    assert.ok(ts.isExpressionStatement(mounted) && ts.isCallExpression(mounted.expression));
    assert.equal(mounted.expression.expression.getText(), `this.${edge}`);
    assert.equal(mounted.expression.arguments.length, 0);
    let branch = component.parent;
    while (branch && !ts.isIfStatement(branch.parent)) branch = branch.parent;
    assert.ok(branch && branch.parent.thenStatement === branch, edge);
    assert.equal(branch.parent.expression.getText(), "this.variant === 'reading'");
    return attributes;
  };
  assert.equal(slot('leading').has('constraintSize'), false);
  assert.equal(slot('trailing').has('onAreaChange'), false);
});

test('bookshelf audit only demands action identities the surface can publish', () => {
  const index = source('pages/Index');
  const required = method(index, 'requiredFloatingActions');
  const returns = findNodes(required, node => ts.isReturnStatement(node));
  assert.deepEqual(returns.map(node => {
    assert.ok(ts.isArrayLiteralExpression(node.expression));
    return node.expression.elements.map(element => ts.isStringLiteral(element) ? element.text : element.getText());
  }), [[], ['reader-discover-refresh'], [], ['reader-bookshelf-search-entry', 'more'], ['reader-bookshelf-search-entry']]);
  assert.ok(ts.isIfStatement(returns[3].parent) && returns[3].parent.expression.getText() === 'more.length > 0');
  const titles = findNodes(required, node => ts.isIdentifier(node) && node.text === 'shelfMoreIdentity');
  assert.equal(titles.length, 1, 'Use the mounted shelf More identity');
});

test('shipping reader entry points bind a cancellable paid chapter decision before network reads', () => {
  const journey = source('app/composition/AppRouteJourneyBindings');
  const confirm = method(journey, 'confirmChapterPay');
  const [dialog] = findNodes(confirm, node => attributeName(node) === 'showIndexAlert');
  assert.equal(dialog.arguments[0].text, 'confirmation-cancelable');
  const choices = dialog.arguments[1].properties.filter(property =>
    property.name?.getText() === 'primaryButton' || property.name?.getText() === 'secondaryButton');
  assert.deepEqual(choices.map(choice => choice.initializer.properties.find(property =>
    property.name?.getText() === 'value')?.initializer.text), ['取消', '继续阅读']);
  assert.ok(findNodes(confirm, node => ts.isBinaryExpression(node) && node.right.text === 'secondary')
    .some(node => node.left.getText() === 'await lease.decision'));
  const ports = method(journey, 'readingPortHost');
  assert.ok(findNodes(ports, node => attributeName(node) === 'confirmChapterPay').length === 1);

  const controller = source('features/reading/ui/ReaderChapterSessionController');
  const opening = method(controller, 'loadAndPresentChapter');
  assert.ok(findNodes(opening, node => attributeName(node) === 'loadChapter').some(call =>
    call.arguments.some(arg => arg.getText() === 'this.ctx.route.confirmChapterPay')));

  const manga = source('features/manga/ui/MangaReadingSurface');
  for (const [entryPoint, read] of [['open', 'open'], ['openAdjacent', 'chapter'], ['performChapterRefresh', 'refreshChapter']]) {
    const body = method(manga, entryPoint);
    assert.ok(findNodes(body, node => attributeName(node) === read).some(call =>
      call.arguments.some(arg => arg.getText() === 'this.confirmChapterPay')), entryPoint);
  }
});

function controlledFeedback(attributes) {
  const modifier = attributes.get('attributeModifier');
  const paint = modifier?.expression?.getText() === 'ReaderActionAccessibility' ? modifier.arguments[4] : modifier;
  const args = callArgs(paint, 'ReaderPressFeedback');
  assert.equal(args[6]?.kind, ts.SyntaxKind.FalseKeyword, 'the visual target must not observe native press');
  assert.ok(args[5] && args[5].kind !== ts.SyntaxKind.FalseKeyword, 'paint must follow a controlled press');
  return args;
}

test('search submit observes the outer hit area while its noninteractive inner row owns the controlled paint', () => {
  const tree = source('features/search/ui/LibrarySearchSubmitButton');
  const [{ component, attributes: button }] = componentAttributes(method(tree, 'build'), 'Button');
  assert.equal(button.get('id')?.text, 'reader-bookshelf-search-submit');
  assert.equal(nodeProperties(component.arguments[0]).stateEffect, 'false');
  assert.equal(button.get('height')?.getText(), 'readerSearchControlHeight(this.fontScale())');
  const [{ attributes: paint }] = componentAttributes(component.body, 'Row');
  assert.equal(paint.get('height')?.getText(), 'readerSearchControlVisualHeight(this.fontScale())');
  assert.equal(paint.get('hitTestBehavior')?.getText(), 'HitTestMode.None');
  const feedback = controlledFeedback(paint);
  assert.equal(feedback[5].getText(), pressMotion(paint, button));
  assert.equal(feedback[4].getText(), button.get('enabled').getText());
  const [pointer] = findNodes(button.get('onTouch'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'readerPressPointer');
  assert.equal(pointer.arguments[2].getText(), feedback[4].getText());
  const label = componentAttributes(component.body, 'Text');
  assert.ok(label.some(({ attributes }) => attributes.has('transition')));
});

test('search tools, history chips and shelf actions keep hit and paint ownership aligned', () => {
  for (const [page, builder] of [
    ['search/ui/ReaderLibrarySearchSurface', 'librarySearchAction'],
    ['search/ui/ReaderLibrarySearchSurface', 'libraryMoreAction'],
    ['search/ui/ReaderLibrarySearchSurface', 'searchBarContent'],
    ['search/ui/LibrarySearchResults', 'tools'],
  ]) {
    const buttons = componentAttributes(method(source('features/' + page), builder), 'Button');
    assert.ok(buttons.length > 0, builder);
    for (const { attributes } of buttons) {
      assert.equal(controlledFeedback(attributes)[5].getText(), pressMotion(attributes));
      // The result toolbar and inline filter now scroll with the full-height list.
      const observer = page === 'search/ui/LibrarySearchResults' ? 'this.rowPress.observe' : 'readerPressTarget';
      const touches = findNodes(attributes.get('onTouch'), node => ts.isCallExpression(node) &&
        node.expression.getText() === observer);
      assert.equal(touches.length, 1);
      if (observer === 'this.rowPress.observe') {
        assert.equal(pressMotion(attributes), 'this.pressedKey === ' + touches[0].arguments[1].getText());
        assert.equal(touches[0].arguments[2].getText(), attributes.get('enabled').getText());
      }
    }
  }
  const history = componentAttributes(source('features/search/ui/ReaderLibrarySearchSurface'), 'Scroll');
  const [scroll] = history;
  assert.ok(scroll.attributes.has('onScrollStart'));
  const chips = componentAttributes(scroll.component.body, 'Button');
  assert.equal(chips.length, 1);
  for (const [page, builder] of [
    ['bookshelf/ui/BookshelfScene', 'continueButton'],
    ['bookshelf/ui/BookshelfScene', 'filterCard'],
    ['bookshelf/ui/BookshelfDialogs', 'choice'],
    ['bookshelf/ui/BookshelfDialogs', 'messageContent'],
    ['search/ui/LibrarySearchResults', 'filterSheetActions'],
    ['search/ui/LibrarySearchResults', 'resultAction'],
  ]) {
    const actions = componentAttributes(method(source('features/' + page), builder), 'Button');
    assert.ok(actions.length > 0, builder);
    chips.push(...actions);
  }
  for (const { attributes } of chips) {
    const pressed = controlledFeedback(attributes)[5].getText();
    assert.equal(callArgs(attributes.get('scale'), 'readerPressScale')[0].getText(), pressed);
    assert.equal(callArgs(attributes.get('opacity'), 'readerPressOpacity')[0].getText(), pressed);
    assert.ok(attributes.has('onClick'));
    assert.ok(findNodes(attributes.get('onTouch'), node => attributeName(node) === 'observe').length > 0);
  }
});

test('scroll press callbacks in the library and discover share the animation for both edges', () => {
  for (const page of ['bookshelf/ui/BookshelfScene', 'bookshelf/ui/BookshelfSecondary', 'bookshelf/ui/BookshelfDialogs',
    'search/ui/ReaderLibrarySearchSurface', 'search/ui/LibrarySearchResults', 'discover/ui/DiscoverPage']) {
    const tree = source('features/' + page);
    const machines = findNodes(tree, node => ts.isNewExpression(node) && node.expression.getText() === 'ReaderDelayedRowPress');
    assert.ok(machines.length > 0, page);
    for (const machine of machines) {
      const [publish] = machine.arguments;
      const [animation] = findNodes(publish, node => ts.isCallExpression(node) && node.expression.getText() === 'readerAnimatePress');
      assert.equal(animation.arguments[1].getText(), 'this.reduceMotion');
      const writes = findNodes(publish, node => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken);
      assert.equal(writes.length, 1, page);
      assert.ok(findNodes(animation.arguments[2], node => node === writes[0]).length > 0, page);
    }
    const surfaces = findNodes(tree, node => ts.isNewExpression(node) && node.expression.getText() === 'ReaderPressFeedback');
    assert.ok(surfaces.length > 0, page);
    for (const paint of surfaces) assert.equal(paint.arguments[6]?.kind, ts.SyntaxKind.FalseKeyword, page);
  }
});

test('selected shelf rows retain their resting surface beneath press, and Discover keeps only its toolbar refresh', () => {
  const shelf = source('features/bookshelf/ui/BookshelfSecondary');
  const [row] = componentAttributes(shelf, 'Row').filter(({ attributes }) => attributes.has('accessibilitySelected') &&
    attributes.has('onTouch'));
  const [surface, , , , , pressed] = controlledFeedback(row.attributes);
  const [tone] = callArgs(surface, 'readerAppColor');
  assert.ok(ts.isConditionalExpression(tone));
  assert.equal(tone.condition.getText(), row.attributes.get('accessibilitySelected').getText());
  assert.equal(tone.whenTrue.text, 'TOK_PRIMARY_SOFT');
  assert.equal(pressed.getText(), 'this.isPressed');
  const discover = source('features/discover/ui/DiscoverPage');
  const actions = componentAttributes(discover, 'Row').filter(({ attributes }) => attributes.has('onClick'));
  assert.equal(actions.length, 2);
  for (const { attributes } of actions) {
    assert.ok(attributes.has('onTouch'));
    assert.equal(controlledFeedback(attributes)[5].getText(), callArgs(attributes.get('scale'), 'readerPressScale')[0].getText());
  }
  const refresh = findNodes(discover, node => ts.isCallExpression(node) && node.expression.getText() === 'this.onRefresh');
  assert.equal(refresh.length, 2, 'one refresh owner per native and classic toolbar');
  assert.ok(refresh.every(call => ['nativeRefreshOverlay', 'refreshAction'].some(name =>
    findNodes(method(discover, name), node => node === call).length > 0)));
});

test('short search windows retain a scrollable retry action and an independent result list', () => {
  const results = source('features/search/ui/LibrarySearchResults');
  const hosts = componentAttributes(results, 'Scroll').filter(({ component }) =>
    findNodes(component.body, node => ts.isStringLiteral(node) && node.text === 'reader-search-retry').length > 0);
  assert.equal(hosts.length, 1);
  assert.equal(hosts[0].attributes.get('layoutWeight')?.text, '1');
  assert.ok(findNodes(hosts[0].attributes.get('onScrollStart'), node => attributeName(node) === 'cancel').length > 0);
  const states = findNodes(hosts[0].component.body, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'ReaderPageState');
  assert.equal(states.length, 1);
  assert.equal(nodeProperties(states[0].arguments[0]).customActions, 'true');
  assert.equal(componentAttributes(hosts[0].component.body, 'List').length, 0);
  assert.ok(componentAttributes(results, 'List').some(({ attributes }) => attributes.has('onScrollIndex')));
});

test('scrolling filter choices share the page press owner and drive motion and paint from the same key', () => {
  for (const [page, expected, key, actionEnabled] of [
    ['bookshelf/ui/BookshelfScene', 1, 'this.pressed', 'true'],
    ['search/ui/LibrarySearchResults', 1, 'this.pressedKey', 'this.filterCurrent($$.opening)'],
  ]) {
    const groups = findNodes(source('features/' + page), node => ts.isCallExpression(node) &&
      node.expression.getText() === 'ReaderOptionGroup').map(node => nodeProperties(node.arguments[0]))
      .filter(group => group.idPrefix?.includes('filter'));
    assert.equal(groups.length, expected, page);
    for (const group of groups) {
      assert.equal(group.scrollPress, 'this.rowPress');
      assert.equal(group.scrollPressedKey, key);
      assert.equal(group.actionEnabled, actionEnabled);
    }
  }
  const choices = source('ui/controls/ReaderOptionGroup');
  const observations = findNodes(choices, node => attributeName(node) === 'observe');
  assert.equal(observations.length, 1);
  const [observe] = observations;
  assert.equal(observe.expression.expression.getText(), 'this.scrollPress');
  assert.ok(findNodes(method(choices, 'choicePressed'), node => ts.isBinaryExpression(node) &&
    node.left.getText() === 'this.scrollPressedKey' && node.right.getText() === observe.arguments[1].getText()).length > 0);
  for (const { component, attributes } of componentAttributes(choices, 'Button')) {
    assert.equal(nodeProperties(component.arguments[0]).stateEffect, 'false');
    const modifier = attributes.get('attributeModifier');
    const paint = modifier.expression.getText() === 'ReaderActionAccessibility' ? modifier.arguments[4] : modifier;
    const feedback = callArgs(paint, 'ReaderPressFeedback');
    assert.equal(feedback[5].getText(), pressMotion(attributes));
    assert.equal(feedback[6].getText(), 'this.scrollPress === undefined');
    assert.equal(feedback[4].getText(), attributes.get('enabled').getText());
    callArgs(attributes.get('responseRegion'), 'readerUnionTouchRegion');
  }
});

test('streaming filter counts refresh chip text and accessibility without replacing either layout’s buttons', () => {
  const group = source('ui/controls/ReaderOptionGroup');
  const loops = findNodes(method(group, 'chipsRow'), node => ts.isCallExpression(node) &&
    node.expression.getText() === 'ForEach');
  assert.equal(loops.length, 4);
  const [compactChoices, outerStacked, innerStacked, inlineChoices] = loops;
  assert.equal(compactChoices.arguments[0].getText(), 'this.choices');
  assert.equal(compactChoices.arguments[2].body.getText(), 'choice.id');
  assert.equal(outerStacked.arguments[0].getText(), 'this.stackedRows()');
  assert.equal(innerStacked.arguments[0].getText(), 'row');
  assert.equal(innerStacked.arguments[2].body.getText(), 'slot.key');
  assert.equal(inlineChoices.arguments[0].getText(), 'this.choices');
  assert.equal(inlineChoices.arguments[2].body.getText(), 'choice.id');
  const [lookup] = method(group, 'liveChoice').body.statements;
  const [match] = callArgs(lookup.expression, 'this.choices.find');
  assert.equal(match.body.getText(), 'item.id === id');
  for (const builderName of ['chipButton', 'compactChipButton']) {
    const [{ component, attributes }] = componentAttributes(method(group, builderName), 'Button');
    const [label] = componentAttributes(component.body, 'Text');
    assert.equal(label.component.arguments[0].getText(), "this.liveChoice(choice.id)?.label ?? ''");
    const [spoken] = callArgs(attributes.get('attributeModifier'), 'ReaderActionAccessibility');
    assert.equal(spoken.getText(), 'this.choiceAccessibility(this.liveChoice(choice.id) ?? choice)');
  }
});

test('directory locate can be enabled without an ordinal while the edge actions stay available', () => {
  const bar = source('ui/patterns/ReaderDirectoryLocateBar');
  const [enabled] = method(bar, 'actionEnabled').body.statements;
  assert.deepEqual(callArgs(enabled.expression, 'readerDirectoryActionEnabled').map(arg => arg.getText()), ['kind', 'this.canLocate']);
  const [{ attributes }] = componentAttributes(bar, 'Text');
  assert.equal(attributes.get('enabled').getText(), 'this.actionEnabled(kind)');
  const [guard] = attributes.get('onClick').body.statements;
  assert.ok(ts.isIfStatement(guard) && ts.isReturnStatement(guard.thenStatement));
  assert.equal(guard.expression.getText(), '!this.actionEnabled(kind)');
});

function walkEtsFiles(relDir, out = []) {
  for (const entry of readdirSync(join(REPO_ROOT, relDir), { withFileTypes: true })) {
    const relPath = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) walkEtsFiles(relPath, out);
    else if (entry.name.endsWith('.ets')) out.push(relPath);
  }
  return out;
}

test('no @Extend or @Styles declaration invokes attributeModifier without a component instance', () => {
  const offenders = [];
  for (const relPath of walkEtsFiles('entry/src/main/ets')) {
    const tree = parse(relPath);
    for (const fn of findNodes(tree, node => (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
      (ts.getDecorators(node) ?? []).some(d => {
        const expr = d.expression;
        const name = ts.isCallExpression(expr) ? expr.expression?.getText() : expr?.getText();
        return name === 'Extend' || name === 'Styles';
      }))) {
      if (!fn.body) continue;
      const calls = findNodes(fn.body, node => attributeName(node) === 'attributeModifier');
      if (calls.length > 0) offenders.push(`${relPath}:${fn.name?.getText() ?? '<anon>'}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no ArkUI @Component struct declares get/set accessors stripped by ets-loader', () => {
  const offenders = [];
  for (const relPath of walkEtsFiles('entry/src/main/ets')) {
    const tree = parse(relPath);
    for (const structNode of findNodes(tree, node => node.kind === ts.SyntaxKind.StructDeclaration)) {
      const accessors = (structNode.members ?? []).filter(
        member => ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member));
      for (const acc of accessors) {
        offenders.push(`${relPath}:${structNode.name?.getText() ?? '<struct>'}.${acc.name?.getText() ?? '<acc>'}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('ReaderControlTopBar clears hidden backdropRect and places short-window Back at start and source+more at end', () => {
  const tree = source('features/reading/ui/ReaderControlTopBar');
  const topBarRectFn = method(tree, 'topBarRect');
  assert.ok(findNodes(topBarRectFn, node => ts.isPropertyAccessExpression(node) && node.name.getText() === 'topBarVisible').length > 0);
  const measureFn = method(tree, 'measureTopBar');
  assert.ok(findNodes(measureFn, node => ts.isPropertyAccessExpression(node) && node.name.getText() === 'topBarVisible').length > 0);
  const sourceHeightFn = method(tree, 'sourceActionHeight');
  assert.ok(findNodes(sourceHeightFn, node => ts.isPropertyAccessExpression(node) && node.name.getText() === 'topBarHeight').length > 0);

  const shortBuilder = findNodes(tree, node => ts.isFunctionDeclaration(node) && node.name?.text === 'ReaderControlShortWindowActions')[0];
  assert.ok(shortBuilder);
  const blanks = componentAttributes(shortBuilder, 'Blank');
  assert.equal(blanks.length, 1);
  assert.equal(blanks[0].attributes.get('layoutWeight')?.getText(), '1');
  const buttons = componentAttributes(shortBuilder, 'Button');
  assert.equal(buttons.length, 3);
  assert.ok(buttons[0].component.getStart() < blanks[0].component.getStart());
  assert.ok(blanks[0].component.getStart() < buttons[1].component.getStart());
  assert.ok(buttons[1].component.getStart() < buttons[2].component.getStart());
  assert.equal(buttons[1].attributes.has('width'), false);
  assert.deepEqual(nodeProperties(buttons[1].attributes.get('constraintSize')), { minWidth: '48' });
});

test('ReaderControlPanelHost uses reader-control-details compact spec, caches moreSheetPresentation, binds net bounds, and rounds only top corners on flush directSheet', () => {
  const host = source('features/reading/ui/ReaderControlPanelHost');
  const [sheetComp] = findNodes(method(host, 'MoreDetailsSheet'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderBottomSheet');
  const sheetProps = nodeProperties(sheetComp.arguments[0]);
  assert.equal(sheetProps.specId, "'reader-control-details'");
  assert.ok('onContentBoundsChange' in sheetProps);
  const [headerComp] = findNodes(method(host, 'moreDetailsHeader'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderBoundedSurfaceHeader');
  const headerProps = nodeProperties(headerComp.arguments[0]);
  assert.equal(headerProps.specId, "'reader-control-details'");
  const moduleContentCol = componentAttributes(method(host, 'MoreDetailsModuleContent'), 'Column')[0].attributes;
  assert.equal(moduleContentCol.get('height')?.text, '100%');
  const pres = method(host, 'moreSheetPresentation');
  assert.ok(findNodes(pres, node => ts.isPropertyAccessExpression(node) && node.name.getText() === 'cachedMoreSheetPresentation').length >= 2);
  const panelSurface = method(host, 'PanelSurface');
  const shellStack = componentAttributes(panelSurface, 'Stack')[0].attributes;
  assert.ok(ts.isConditionalExpression(shellStack.get('borderRadius')));
  assert.match(shellStack.get('borderRadius').getText(), /directSheetBottom\(\)\s*===\s*0/);
  assert.match(shellStack.get('borderRadius').getText(), /bottomLeft:\s*0,\s*bottomRight:\s*0/);

  const nav = source('features/reading/ui/ReaderControlModuleNavigation');
  const navText = componentAttributes(method(nav, 'moduleButton'), 'Text')[0].attributes;
  assert.equal(navText.get('maxLines')?.getText(), '1');
  assert.match(navText.get('height')?.getText() ?? '', /navHeight/);

  const quickFrame = findNodes(source('features/reading/ui/ReaderControlQuickModuleFrame'),
    node => node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlQuickModuleFrame')[0];
  assert.ok(quickFrame, 'missing shared ReaderControlQuickModuleFrame');
  const frameBuild = method(quickFrame, 'build');
  const [viewport] = componentAttributes(frameBuild, 'Stack');
  assert.ok(viewport, 'ReaderControlQuickModuleFrame must paint the outline on a fixed viewport outside Scroll');
  assert.equal(viewport.attributes.get('height')?.getText(), "this.moreSheetMode ? '100%' : this.availableHeight");
  assert.equal(viewport.attributes.get('clip')?.getText(), '!this.moreSheetMode');
  assert.ok(viewport.attributes.has('border') && viewport.attributes.has('borderRadius') &&
    viewport.attributes.has('backgroundColor'));
  const [scroll] = componentAttributes(viewport.component, 'Scroll');
  assert.equal(scroll?.attributes.get('height')?.text, '100%');
  assert.equal(scroll.attributes.has('constraintSize'), false);
  const findCustomStructCall = (root, structName) => findNodes(root, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === structName)[0];
  const expectedGroupIds = {
    ReaderControlAppearanceContent: "this.moreSheetMode ? '' : 'reader-control-appearance-content-group'",
    ReaderControlSettingsContent: "this.moreSheetMode ? '' : 'reader-control-settings-content-group'",
  };
  for (const name of ['ReaderControlAppearanceContent', 'ReaderControlSettingsContent']) {
    const mod = findNodes(source(`features/reading/ui/${name}`),
      node => node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === name)[0];
    const frameInvoke = findCustomStructCall(method(mod, 'build'), 'ReaderControlQuickModuleFrame');
    assert.ok(frameInvoke, `${name} must reuse ReaderControlQuickModuleFrame`);
    const frameProps = nodeProperties(frameInvoke.arguments[0]);
    assert.equal(frameProps.availableHeight, 'this.availableHeight', name);
    assert.equal(frameProps.groupId, expectedGroupIds[name], `${name} groupId`);
  }
  const autoIsland = findNodes(source('features/reading/ui/ReaderControlAutoPageIslandSection'),
    node => node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageIslandSection')[0];
  const autoIslandFrame = findCustomStructCall(method(autoIsland, 'islandContent'), 'ReaderControlQuickModuleFrame');
  assert.ok(autoIslandFrame, 'ReaderControlAutoPageIslandSection must reuse ReaderControlQuickModuleFrame');
  assert.equal(nodeProperties(autoIslandFrame.arguments[0]).availableHeight, 'this.availableHeight');
  assert.equal(nodeProperties(autoIslandFrame.arguments[0]).groupId, "'reader-control-auto-page-content-group'");
  const autoPage = findNodes(source('features/reading/ui/ReaderControlAutoPageContent'),
    node => node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageContent')[0];
  const autoPageScroll = componentAttributes(method(autoPage, 'Details'), 'Scroll')[0].attributes;
  assert.equal(autoPageScroll.get('height')?.getText(), "this.moreSheetMode ? '100%' : this.availableHeight");
  assert.equal(autoPageScroll.has('constraintSize'), false);
  const tts = findNodes(source('features/reading/ui/ReaderControlTtsContent'),
    node => node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlTtsContent')[0];
  const ttsFrame = findCustomStructCall(method(tts, 'build'), 'ReaderControlQuickModuleFrame');
  assert.ok(ttsFrame, 'ReaderControlTtsContent quick branch must reuse ReaderControlQuickModuleFrame');
  assert.equal(nodeProperties(ttsFrame.arguments[0]).availableHeight, 'this.contentHeight ?? 0');
  assert.equal(nodeProperties(ttsFrame.arguments[0]).groupId, "'reader-control-tts-content-group'");
  const ttsStack = componentAttributes(method(tts, 'build'), 'Stack')[0]?.attributes;
  assert.ok(ttsStack);
  assert.equal(ttsStack.get('height')?.getText(), "this.moreSheetMode ? '100%' : (this.contentHeight ?? '100%')");
});

for (const name of ['ReaderControlAppearanceContent', 'ReaderControlSettingsContent']) {
  test(`${name} leaves every scrolling Column free of outline paint`, () => {
    const columns = componentAttributes(method(source(`features/reading/ui/${name}`), 'QuickContent'), 'Column');
    assert.ok(columns.length > 0, `${name} must render scroll content`);
    const outlineAttributes = ['border', 'borderRadius', 'backgroundColor'];
    const paintedColumns = columns.flatMap(({ attributes }, index) =>
      outlineAttributes.filter(attribute => attributes.has(attribute)).map(attribute => `Column[${index}].${attribute}`));
    assert.deepEqual(paintedColumns, []);
  });
}

test('the playback host assigns different native curves to card flight and dock exit', () => {
  const host = source('features/reading/ui/ReaderAuxiliarySessionHost');
  const declarations = findNodes(host, node => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name));
  const recipe = declarations.find(node => node.name.text === 'READER_SESSION_LAUNCH_CURVES').initializer;
  const expected = new Map([
    ['flight', [0.4, 0, 0.2, 1]],
    ['controlsExit', [0.42, 0, 1, 1]],
    ['expand', [0.2, 0, 0, 1]],
    ['easeOut', [0, 0, 0.58, 1]],
    ['easeInOut', [0.42, 0, 0.58, 1]],
  ]);
  for (const [role, controlPoints] of expected) {
    const binding = recipe.properties.find(node => ts.isPropertyAssignment(node) && node.name.getText() === role);
    assert.ok(binding && ts.isArrowFunction(binding.initializer));
    const { expression } = binding.initializer.body;
    assert.ok(ts.isPropertyAccessExpression(expression) && expression.name.text === 'interpolate');
    const curve = declarations.find(node => node.name.text === expression.expression.getText())?.initializer;
    assert.ok(curve && ts.isCallExpression(curve));
    assert.equal(curve.expression.getText(), 'curves.cubicBezierCurve');
    assert.deepEqual(curve.arguments.map(node => Number(node.getText())), controlPoints);
  }
});

test('ReaderControlPanelSurface keeps dockRect synchronized on alignment, editingOffset, and layout updates', () => {
  const surface = source('features/reading/ui/ReaderControlPanelSurface');
  const onLayout = method(surface, 'onLayoutChanged');
  const refreshCall = findNodes(onLayout, node => ts.isCallExpression(node) && node.expression.getText() === 'this.refreshDockPlacement')[0];
  const publishCall = findNodes(onLayout, node => ts.isCallExpression(node) && node.expression.getText() === 'this.publishDockBounds')[0];
  assert.ok(refreshCall && publishCall && refreshCall.getStart() < publishCall.getStart());

  const setAlign = method(surface, 'setDockAlignment');
  assert.ok(findNodes(setAlign, node => ts.isCallExpression(node) && node.expression.getText() === 'this.publishDockBounds').length === 1);
  const refresh = method(surface, 'refreshDockPlacement');
  assert.ok(findNodes(refresh, node => ts.isCallExpression(node) && node.expression.getText() === 'this.setDockAlignment').length >= 3);

  const mountEdit = method(surface, 'mountEditingHost');
  const translateProp = findNodes(mountEdit, node => ts.isPropertyAssignment(node) && node.name.getText() === 'translate')[0];
  assert.ok(translateProp);
  const setOffset = findNodes(translateProp, node => ts.isCallExpression(node) && node.expression.getText() === 'this.host.setEditingOffset')[0];
  const publishAfterOffset = findNodes(translateProp, node => ts.isCallExpression(node) && node.expression.getText() === 'this.publishDockBounds')[0];
  assert.ok(setOffset && publishAfterOffset && setOffset.getStart() < publishAfterOffset.getStart());
});

test('QuickHome wires accessible brightness actions, bounded chapter-step and bookmark targets, and domain slider gating', () => {
  const quickHome = source('features/reading/ui/ReaderControlQuickHome');
  const railBuilder = findNodes(quickHome, node => ts.isFunctionDeclaration(node) && node.name?.text === 'ReaderControlBrightnessRail')[0];
  assert.ok(railBuilder);
  const a11yMods = findNodes(railBuilder, node => ts.isNewExpression(node) && node.expression.getText() === 'ReaderAccessibilityActions');
  assert.equal(a11yMods.length, 1);
  const accessibleCalls = findNodes(railBuilder, node => ts.isCallExpression(node) && node.expression.getText() === 'ReaderControlAccessibleBrightnessActions');
  assert.equal(accessibleCalls.length, 0);

  const card = source('features/reading/ui/ReaderControlChapterProgressCard');
  const chapterStepButtons = findNodes(method(card, 'chapterRow'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderIconButton');
  assert.equal(chapterStepButtons.length, 2);
  for (const btn of chapterStepButtons) {
    const props = nodeProperties(btn.arguments[0]);
    assert.equal(props.verticalTargetLimit, 'this.titleLaneHeight');
  }

  const bookmarkButtons = componentAttributes(method(card, 'chapterBookmarkRow'), 'Button');
  assert.equal(bookmarkButtons.length, 1);
  const bookmarkRegion = nodeProperties(bookmarkButtons[0].attributes.get('responseRegion'));
  assert.match(bookmarkRegion.y, /readerControlBookmarkPillHitBounds/);
  assert.match(bookmarkRegion.height, /readerControlBookmarkPillHitBounds/);

  const [cardRoot] = componentAttributes(method(card, 'build'), 'Column');
  assert.equal(cardRoot.attributes.get('hitTestBehavior')?.getText(),
    'this.inputEnabled ? HitTestMode.Default : HitTestMode.BLOCK_DESCENDANTS');
  assert.equal(cardRoot.attributes.get('enabled'), undefined);
  const actionsBuilder = findNodes(quickHome,
    node => ts.isFunctionDeclaration(node) && node.name?.text === 'ReaderControlQuickHomeActions')[0];
  const [actionsRow] = componentAttributes(actionsBuilder, 'Row');
  assert.equal(actionsRow.attributes.get('hitTestBehavior')?.getText(),
    '$$.quick.progressInputEnabled() ? HitTestMode.Default : HitTestMode.BLOCK_DESCENDANTS');
  assert.equal(actionsRow.attributes.get('enabled'), undefined);
  const host = source('features/reading/ui/ReaderControlPanelHost');
  const chapterProgress = findNodes(method(host, 'chapterProgress'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderControlChapterProgressCard')[0];
  assert.ok(chapterProgress);
  assert.equal(nodeProperties(chapterProgress.arguments[0]).inputEnabled, 'this.quickHome.progressInputEnabled()');

  const [slider] = componentAttributes(method(card, 'progressRow'), 'Slider');
  assert.ok(slider);
  assert.equal(slider.attributes.get('enabled')?.getText(), 'this.sliderEnabled');
  assert.equal(slider.attributes.get('hitTestBehavior')?.getText(),
    'this.sliderEnabled ? HitTestMode.Default : HitTestMode.None');
});

test('Directory wires editingHost, 6vp-deducted catalog height, tab/back editor dismissal, and preserves locate behavior', () => {
  const moduleContent = source('features/reading/ui/ReaderControlPanelModuleContent');
  const dirBuilder = findNodes(moduleContent, node => ts.isFunctionDeclaration(node) && node.name?.text === 'ReaderControlModuleDirectory')[0];
  assert.ok(dirBuilder);
  const [dirComp] = findNodes(dirBuilder,
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderControlDirectoryContent');
  assert.equal(nodeProperties(dirComp.arguments[0]).editingHost, '$$.scene.input.editingHost()');

  const dirContent = source('features/reading/ui/ReaderControlDirectoryContent');
  const [catalogComp] = findNodes(method(dirContent, 'directoryBody'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderCatalogContent');
  const catalogProps = nodeProperties(catalogComp.arguments[0]);
  assert.equal(catalogProps.compactViewportHeight,
    'readerControlDirectoryCatalogViewportHeight(this.availableHeight, this.tabHeight())');
  assert.equal(catalogProps.editingHost, 'this.editingHost');
  assert.equal(catalogProps.editorDismissRevision, 'this.editorDismissRevision');

  const catalog = source('features/reading/ui/ReaderCatalogContent');
  const [searchField] = findNodes(method(catalog, 'catalogTools'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderSearchField');
  assert.equal(nodeProperties(searchField.arguments[0]).directoryDismissRevision, 'this.searchDismissRevision');
  const [navSurface] = findNodes(method(catalog, 'chapterList'),
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderDirectoryNavigationSurface');
  assert.equal(nodeProperties(navSurface.arguments[0]).locateCurrentRevision, 'this.locateRevision');
  assert.ok(method(catalog, 'placeFlatList'));
});

test('Batch 6: grabber stays 36x4 with sub-module tap-to-More, auto-brightness pairs brightness symbol with ink token, module nav uses ReaderPanelFrame, and control UI uses tokens, non-empty IDs, and StorageProp', () => {
  const host = source('features/reading/ui/ReaderControlPanelHost');
  const grip = method(host, 'Grip');
  const grabberRows = componentAttributes(grip, 'Row')
    .filter(({ attributes }) => attributes.get('id')?.text === 'reader-control-island-grabber');
  assert.equal(grabberRows.length, 1);
  for (const { attributes } of grabberRows) {
    assert.equal(attributes.get('width')?.getText(), '36');
    assert.equal(attributes.get('height')?.getText(), '4');
  }
  const gripButtons = componentAttributes(grip, 'Button');
  assert.equal(gripButtons.length, 1);
  assert.equal(gripButtons[0].attributes.has('enabled'), false);
  assert.ok(gripButtons[0].attributes.has('onClick'));

  const quickHome = source('features/reading/ui/ReaderControlQuickHome');
  const railBuilder = findNodes(quickHome, node => ts.isFunctionDeclaration(node) && node.name?.text === 'ReaderControlBrightnessRail')[0];
  const autoIcons = findNodes(railBuilder,
    node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderSymbolIcon');
  assert.equal(autoIcons.length, 1);
  const autoIconProps = nodeProperties(autoIcons[0].arguments[0]);
  assert.equal(autoIconProps.symbol, "readerUiSymbol('brightness')");
  assert.equal(autoIconProps.iconColor, '$$.quick.brightnessAutoInkColor()');

  const nav = source('features/reading/ui/ReaderControlModuleNavigation');
  const [navRow] = componentAttributes(method(nav, 'build'), 'Row');
  const navFrame = callArgs(navRow.attributes.get('attributeModifier'), 'ReaderPanelFrame');
  assert.equal(navFrame[0].text, 'reader-card');
  assert.equal(navFrame[5]?.getText(), 'this.frosted');

  const refined = source('features/reading/ui/ReaderIslandRefinedControls');
  const playbackBtns = componentAttributes(refined, 'Button')
    .filter(({ attributes }) => attributes.get('width')?.getText() === 'READER_ISLAND_PLAYBACK_TARGET');
  assert.equal(playbackBtns.length, 1);
  for (const strip of [
    source('features/reading/ui/ReaderIslandRefinedControls'),
  ]) {
    const padding = componentAttributes(method(findNodes(strip, node =>
      node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderIslandTealSliderRow')[0], 'build'), 'Column')[0]
      .attributes.get('padding');
    const inset = nodeProperties(padding);
    assert.equal(inset.left, '12');
    assert.equal(inset.right, '12');
  }
  const toggleRimColors = findNodes(playbackBtns[0].component.body, node => attributeName(node) === 'border')
    .map(node => node.arguments[0].getText());
  assert.ok(toggleRimColors.some(text => text.includes("readerAppColor('app.tts.transportHighlight'")));

  for (const rel of [
    'features/reading/ui/ReaderControlAppearanceContent',
    'features/reading/ui/ReaderControlSettingsContent',
  ]) {
    const choiceCalls = findNodes(source(rel),
      node => (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
        node.expression.getText() === 'ReaderPanelChoiceButton');
    assert.ok(choiceCalls.length > 0, rel);
    for (const call of choiceCalls) {
      const props = nodeProperties(call.arguments[0]);
      assert.ok('buttonId' in props && props.buttonId !== "''", `${rel} missing buttonId`);
    }
  }

  for (const rel of [
    'features/reading/ui/ReaderControlPanelHost',
    'features/reading/ui/ReaderControlDirectoryContent',
    'features/reading/ui/ReaderControlReplaceContent',
    'features/reading/ui/ReaderDirectoryRules',
  ]) {
    const storageLinks = findNodes(source(rel), node => ts.isDecorator(node) &&
      (ts.isCallExpression(node.expression) ? node.expression.expression.getText() : node.expression.getText()) === 'StorageLink');
    assert.equal(storageLinks.length, 0, `${rel} must not retain read-only @StorageLink`);
  }
});

test('Round 2 Guardrail A: control bar and shared surfaces never clear prior borderRadius or press radius with border()', () => {
  const controlBarAndSurfacePaths = [
    'features/reading/ui/ReaderControlPanelHost',
    'features/reading/ui/ReaderControlPanelSurface',
    'features/reading/ui/ReaderControlPanelModuleContent',
    'features/reading/ui/ReaderControlDirectoryHost',
    'features/reading/ui/ReaderControlDirectoryOperationsHost',
    'features/reading/ui/ReaderControlTopBar',
    'features/reading/ui/ReaderControlHeaderChrome',
    'features/reading/ui/ReaderControlQuickHome',
    'features/reading/ui/ReaderControlChapterProgressCard',
    'features/reading/ui/ReaderControlModuleNavigation',
    'features/reading/ui/ReaderControlAutoPageContent',
    'features/reading/ui/ReaderControlAutoPageIslandSection',
    'features/reading/ui/ReaderIslandRefinedControls',
    'features/reading/ui/ReaderControlTtsContent',
    'features/reading/ui/ReaderControlAppearanceContent',
    'features/reading/ui/ReaderControlSettingsContent',
    'features/reading/ui/ReaderControlDirectoryContent',
    'features/reading/ui/ReaderCatalogContent',
    'features/reading/ui/ReaderDirectoryNavigationSurface',
    'features/reading/ui/ReaderDirectoryChapterRow',
    'features/reading/ui/ReaderControlSearchContent',
    'features/reading/ui/ReaderControlReplaceContent',
    'features/reading/ui/ReaderSessionCapsule',
    'features/reading/ui/ReaderSessionLaunchStage',
    'features/reading/ui/ReaderReadingSurfaceHost',
    'features/manga/ui/MangaReadingSurface',
    'features/manga/ui/ReaderMangaDownloadPopup',
    'features/reading/ui/DetailActionDock',
    'features/source/ui/SourceActionDock',
    'ui/controls/ReaderButton',
    'ui/chrome/ReaderReadingTopBar',
    'ui/patterns/ReaderDirectoryList',
    'ui/surfaces/ReaderBottomSheet',
    'ui/surfaces/ReaderPanelFrame',
    'ui/surfaces/ReaderSurfaceMaterial',
    'ui/surfaces/ReaderActionMenuSurface',
    'ui/surfaces/ReaderBoundedSurface',
    'ui/surfaces/ReaderBoundedSurfaceHeader',
  ];

  const isZeroPressFeedback = callNode => {
    if (!ts.isNewExpression(callNode) || callNode.expression.getText() !== 'ReaderPressFeedback') return true;
    const args = callNode.arguments ?? [];
    if (args.length < 4) return false;
    return args[2].getText() === '0' && args[3].getText() === '0';
  };

  const hasExplicitBorderRadiusProp = borderArg => {
    if (!borderArg || !ts.isObjectLiteralExpression(borderArg)) return false;
    return borderArg.properties.some(prop => ts.isPropertyAssignment(prop) && prop.name.getText() === 'radius');
  };

  const isUndefinedExpression = n => {
    if (n.kind === ts.SyntaxKind.UndefinedKeyword || ts.isVoidExpression(n)) return true;
    if (!ts.isIdentifier(n) || n.text !== 'undefined') return false;
    const parent = n.parent;
    if (parent && (
      (ts.isPropertyAccessExpression(parent) && parent.name === n) ||
      (ts.isPropertyAssignment(parent) && parent.name === n) ||
      (ts.isBindingElement(parent) && parent.propertyName === n)
    )) {
      return false;
    }
    return true;
  };

  const hasUndefinedExpression = expr =>
    expr !== undefined && (isUndefinedExpression(expr) || findNodes(expr, isUndefinedExpression).length > 0);

  const isCircleOrCapsuleButton = component => {
    if (component.expression?.getText() !== 'Button') return false;
    return (component.arguments ?? []).some(arg => ts.isObjectLiteralExpression(arg) &&
      arg.properties.some(prop => ts.isPropertyAssignment(prop) && prop.name.getText() === 'type' &&
        (prop.initializer.getText() === 'ButtonType.Circle' || prop.initializer.getText() === 'ButtonType.Capsule')));
  };

  const collectBorderRadiusViolations = (tree, rel) => {
    const violations = [];
    const lineOf = pos => tree.getLineAndCharacterOfPosition(pos).line + 1;

    // 1. Check every EtsComponentExpression outer modifier chain
    const components = findNodes(tree, node => node.kind === ts.SyntaxKind.EtsComponentExpression);
    for (const component of components) {
      const chain = [];
      let cur = component;
      while (cur.parent && ts.isPropertyAccessExpression(cur.parent) && cur.parent.expression === cur &&
          cur.parent.parent && ts.isCallExpression(cur.parent.parent) && cur.parent.parent.expression === cur.parent) {
        cur = cur.parent.parent;
        chain.push(cur);
      }
      const roundButton = isCircleOrCapsuleButton(component);
      let radiusLine = -1;
      let borderUndefinedLine = -1;
      for (const call of chain) {
        const name = attributeName(call);
        if (name === 'borderRadius') {
          radiusLine = lineOf(call.getStart());
        } else if (name === 'attributeModifier') {
          const arg = call.arguments[0];
          const hasAnyPressFeedback = node =>
            findNodes(node, n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback').length > 0;
          const hasNonZeroPressFeedback = node =>
            findNodes(node, n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback' && !isZeroPressFeedback(n)).length > 0;
          let setsRadius = arg ? hasNonZeroPressFeedback(arg) : false;
          let usesPressFeedback = arg ? hasAnyPressFeedback(arg) : false;
          if (arg && ts.isCallExpression(arg) && ts.isPropertyAccessExpression(arg.expression) &&
            arg.expression.expression.kind === ts.SyntaxKind.ThisKeyword) {
            const helperName = arg.expression.name.text;
            const helperMethods = findNodes(tree, n => ts.isMethodDeclaration(n) && n.name.getText() === helperName && n.body);
            if (!setsRadius) setsRadius = helperMethods.some(helper => hasNonZeroPressFeedback(helper.body));
            if (!usesPressFeedback) usesPressFeedback = helperMethods.some(helper => hasAnyPressFeedback(helper.body));
          }
          if (roundButton && usesPressFeedback && borderUndefinedLine > 0) {
            violations.push(`${rel}.ets:${borderUndefinedLine} passes undefined to .border() before ReaderPressFeedback on ButtonType.Circle/Capsule`);
          }
          if (setsRadius) {
            radiusLine = lineOf(call.getStart());
          }
        } else if (name === 'border') {
          if (roundButton && hasUndefinedExpression(call.arguments[0])) {
            borderUndefinedLine = lineOf(call.getStart());
          }
          if (radiusLine > 0 && !hasExplicitBorderRadiusProp(call.arguments[0])) {
            violations.push(`${rel}.ets:${lineOf(call.getStart())} calls .border() without radius after line ${radiusLine}`);
          }
        }
      }
    }

    // 2. Check AttributeModifier applyNormalAttribute / apply* methods on instance.* chains
    const unwindChain = callNode => {
      const items = [];
      let cur = callNode;
      while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
        items.push(cur);
        cur = cur.expression.expression;
      }
      return ts.isIdentifier(cur) && cur.text === 'instance' ? items.reverse() : undefined;
    };
    const scanStatements = (statements, initialRadiusSet = false) => {
      let radiusSet = initialRadiusSet;
      for (const stmt of statements) {
        if (ts.isIfStatement(stmt)) {
          const thenStmts = ts.isBlock(stmt.thenStatement) ? stmt.thenStatement.statements : [stmt.thenStatement];
          const elseStmts = stmt.elseStatement === undefined ? [] :
            (ts.isBlock(stmt.elseStatement) ? stmt.elseStatement.statements : [stmt.elseStatement]);
          const thenRadius = scanStatements(thenStmts, radiusSet);
          const elseRadius = scanStatements(elseStmts, radiusSet);
          const thenReturns = thenStmts.some(s => ts.isReturnStatement(s));
          const elseReturns = elseStmts.some(s => ts.isReturnStatement(s));
          if (!thenReturns && thenRadius) radiusSet = true;
          if (!elseReturns && elseRadius) radiusSet = true;
          continue;
        }
        const text = stmt.getText();
        if (ts.isExpressionStatement(stmt)) {
          const chain = unwindChain(stmt.expression);
          if (chain !== undefined) {
            for (const call of chain) {
              const name = call.expression.name.text;
              if (name === 'borderRadius') {
                radiusSet = true;
              } else if (name === 'border' && radiusSet && !hasExplicitBorderRadiusProp(call.arguments[0])) {
                violations.push(`${rel}.ets:${lineOf(call.expression.name.getStart())} instance.border() clears prior borderRadius`);
              }
            }
            continue;
          }
          if (/\.applyNormalAttribute\s*\(\s*instance\s*\)/.test(text) && text.includes('ReaderPressFeedback')) {
            const newExprs = findNodes(stmt, n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback');
            if (newExprs.some(n => !isZeroPressFeedback(n))) radiusSet = true;
          }
        }
      }
      return radiusSet;
    };
    const methods = findNodes(tree, node => ts.isMethodDeclaration(node) && node.body);
    for (const m of methods) {
      const paramName = m.parameters[0]?.name.getText();
      if (paramName === 'instance') scanStatements(m.body.statements);
    }
    return violations;
  };

  const violations = [];
  for (const rel of controlBarAndSurfacePaths) {
    violations.push(...collectBorderRadiusViolations(source(rel), rel));
  }
  assert.deepEqual(violations, [], `border() without radius clears prior borderRadius:\n${violations.join('\n')}`);

  const brokenConditionalTree = parse('synthetic/BrokenDock.ets', `
    @Component struct BrokenDock {
      @Prop cond: boolean = true;
      build() {
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Text('阅读')
        }
          .border(this.cond ? { width: 1, color: Color.Red } : undefined)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, 'day', 22, 22, true, false, false));
      }
    }
  `);
  const brokenConditionalViolations = collectBorderRadiusViolations(brokenConditionalTree, 'synthetic/BrokenDock');
  assert.equal(brokenConditionalViolations.length, 1);
  assert.match(brokenConditionalViolations[0], /passes undefined to \.border\(\) before ReaderPressFeedback/);

  const brokenDirectTree = parse('synthetic/BrokenDirect.ets', `
    @Component struct BrokenDirect {
      build() {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          Text('X')
        }
          .border(undefined)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, 'day', 'native', 'native', true, false, false));
      }
    }
  `);
  const brokenDirectViolations = collectBorderRadiusViolations(brokenDirectTree, 'synthetic/BrokenDirect');
  assert.equal(brokenDirectViolations.length, 1);
  assert.match(brokenDirectViolations[0], /passes undefined to \.border\(\) before ReaderPressFeedback/);

  const brokenVoidTree = parse('synthetic/BrokenVoid.ets', `
    @Component struct BrokenVoid {
      build() {
        Button({ type: ButtonType.Circle, stateEffect: false }) {
          Text('X')
        }
          .border(void 0)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, 'day', 22, 22, true, false, false));
      }
    }
  `);
  assert.equal(collectBorderRadiusViolations(brokenVoidTree, 'synthetic/BrokenVoid').length, 1);

  const fixedDockTree = parse('synthetic/FixedDock.ets', `
    @Component struct FixedDock {
      @Prop cond: boolean = true;
      build() {
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Text('阅读')
        }
          .border({ width: this.cond ? 1 : 0, color: this.cond ? Color.Red : Color.Transparent, radius: 22 })
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, 'day', 22, 22, true, false, false));
      }
    }
  `);
  assert.deepEqual(collectBorderRadiusViolations(fixedDockTree, 'synthetic/FixedDock'), []);

  const propertyUndefinedTree = parse('synthetic/PropertyUndefined.ets', `
    @Component struct PropertyUndefined {
      build() {
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Text('OK')
        }
          .border({ width: 1, color: this.palette.undefined, radius: 22 })
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, 'day', 22, 22, true, false, false));
      }
    }
  `);
  assert.deepEqual(collectBorderRadiusViolations(propertyUndefinedTree, 'synthetic/PropertyUndefined'), []);
});

test('bookshelf view switch preserves mounted projection buckets, drives BOOKSHELF_VIEW_MOTION, and gates list-only actions', () => {
  const shelf = source('features/bookshelf/ui/BookshelfScene');
  const motionCalls = findNodes(shelf, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'bookshelfViewMotionContract');
  assert.equal(motionCalls.length, 1);

  const runSwitch = method(shelf, 'runViewSwitch');
  const planCalls = findNodes(runSwitch, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'resolveBookshelfViewSwitchPlan');
  assert.equal(planCalls.length, 1);
  assert.equal(findNodes(runSwitch, node => ts.isCallExpression(node) &&
    attributeName(node) === 'animateTo').length, 4);

  const syncBuckets = method(shelf, 'syncBuckets');
  assert.equal(findNodes(syncBuckets, node => ts.isPropertyAccessExpression(node) &&
    node.getText() === 'this.mode').length, 0);

  const viewChanged = method(shelf, 'viewChanged');
  assert.equal(findNodes(viewChanged, node => ts.isCallExpression(node) &&
    attributeName(node) === 'syncBuckets').length, 0);

  const iconButtons = findNodes(shelf, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderIconButton')
    .map(node => nodeProperties(node.arguments[0]));
  const moreButtons = iconButtons.filter(props => props.specId === "'shelf-list-more'");
  assert.equal(moreButtons.length, 1);
  assert.equal(moreButtons[0].actionEnabled, "this.mode === 'list'");
  assert.equal(moreButtons[0].interactive, 'this.feedbackEnabled');
  assert.ok(moreButtons[0].leadingOverhang, 'shelf-list-more must constrain leading hit overhang');
  assert.ok(moreButtons[0].trailingOverhang, 'shelf-list-more must constrain trailing hit overhang');
  assert.ok(moreButtons[0].topOverhang, 'shelf-list-more must constrain top hit overhang');
  assert.ok(moreButtons[0].bottomOverhang, 'shelf-list-more must constrain bottom hit overhang');

  const segmentButtons = iconButtons.filter(props => props.specId === "'shelf-view-segment'");
  assert.equal(segmentButtons.length, 2);
  for (const segmentButton of segmentButtons) {
    assert.ok(segmentButton.leadingOverhang, 'shelf-view-segment must receive leading hit constraint');
    assert.ok(segmentButton.trailingOverhang, 'shelf-view-segment must receive trailing hit constraint');
  }

  const filterButtons = iconButtons.filter(props => props.specId === "'shelf-section'");
  assert.equal(filterButtons.length, 1);
  assert.equal(filterButtons[0].actionEnabled, 'true');
  assert.equal(filterButtons[0].interactive, 'this.interactive(this.navigation)');

  const onFeedbackChanged = method(shelf, 'onFeedbackChanged');
  assert.equal(findNodes(onFeedbackChanged, node => ts.isCallExpression(node) &&
    attributeName(node) === 'renewFilterOpening').length, 0);
  assert.ok(findNodes(onFeedbackChanged, node => ts.isCallExpression(node) &&
    node.expression.getText() === 'this.rowPress.cancel').length === 1);

  const [resetBtn] = componentAttributes(method(shelf, 'filterCard'), 'Button');
  assert.equal(resetBtn.attributes.get('enabled')?.getText(), 'this.hasActiveFilter()');
  assert.equal(resetBtn.attributes.get('hitTestBehavior')?.getText(),
    'this.filterCurrent(opening) ? HitTestMode.Default : HitTestMode.None');
  assert.equal(resetBtn.attributes.get('accessibilityLevel')?.getText(),
    "this.filterCurrent(opening) ? 'auto' : 'no-hide-descendants'");

  const iconTree = source('ui/controls/ReaderIconButton');
  const [iconStackBtn] = componentAttributes(method(iconTree, 'iconStack'), 'Button');
  assert.equal(iconStackBtn.attributes.get('enabled')?.getText(), 'this.actionEnabled');
  assert.equal(iconStackBtn.attributes.get('hitTestBehavior')?.getText(),
    'this.interactive ? HitTestMode.Default : HitTestMode.None');
  assert.equal(iconStackBtn.attributes.get('accessibilityLevel')?.getText(),
    "this.interactive ? 'auto' : 'no-hide-descendants'");
});

function readSpecFields(tree, varName) {
  const fields = new Map();
  for (const node of findNodes(tree, () => true)) {
    if (ts.isVariableDeclaration(node) && node.name.getText() === varName &&
      node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      for (const prop of node.initializer.properties) {
        if (ts.isPropertyAssignment(prop)) fields.set(prop.name.getText(), prop.initializer.getText());
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) && node.left.expression.getText() === varName) {
      fields.set(node.left.name.getText(), node.right.getText());
    }
  }
  return fields;
}

test('compact button matrix sizes and compact ReaderControlSpecs keep visual heights decoupled from 44vp touch targets', () => {
  const specsTree = source('ui/controls/ReaderControlSpecs');

  const [matrixSizesDecl] = findNodes(specsTree, n => ts.isVariableDeclaration(n) && n.name.getText() === 'BUTTON_MATRIX_SIZES');
  assert.ok(matrixSizesDecl && ts.isObjectLiteralExpression(matrixSizesDecl.initializer));
  const matrixProps = Object.fromEntries(matrixSizesDecl.initializer.properties.map(prop => {
    assert.ok(ts.isPropertyAssignment(prop));
    return [prop.name.getText().replaceAll("'", ''), prop.initializer];
  }));
  const matrixHeight = key => {
    const fields = Object.fromEntries(matrixProps[key].properties.map(p => [p.name.getText(), p.initializer.getText()]));
    return fields.height;
  };
  assert.equal(matrixHeight('small'), '30');
  assert.equal(matrixHeight('medium'), '38');
  assert.equal(matrixHeight('large'), '44');
  assert.equal(readSpecFields(specsTree, 'READER_DIALOG_FORM_ACTION_SIZE').get('height'), '44');

  const compactFixedSpecs = [
    ['SOURCE_COMPACT', '30'],
    ['SOURCE_TOOLS_COMPACT', '30'],
    ['RULES_COMPACT', '30'],
    ['SOURCE_MANAGEMENT_CATEGORY', '32'],
    ['SOURCE_MANAGEMENT_STATUS', '32'],
    ['SOURCE_MANAGEMENT_DETECT', '32'],
    ['SOURCE_MANAGEMENT_LOGIN', '28'],
    ['SOURCE_MANAGEMENT_MANAGE', 'SOURCE_FOOTER_ACTION_HEIGHT'],
  ];
  for (const [varName, expectedHeight] of compactFixedSpecs) {
    assert.equal(readSpecFields(specsTree, varName).get('height'), expectedHeight, `${varName} visual height`);
  }
  assert.equal(readSpecFields(specsTree, 'SOURCE_MANAGEMENT_STATUS_WIDE').get('height'), 'SOURCE_MANAGEMENT_STATUS.height');

  for (const varName of ['DISCOVER_PAGE', 'DISCOVER_CATEGORY', 'RSS_MODE', 'RSS_STATE', 'RSS_SOURCE_LINK', 'RSS_FILTER',
    'SHELF_SMALL', 'SHELF_ROW_EDIT', 'SHELF_ROW_SELECT']) {
    const fields = readSpecFields(specsTree, varName);
    assert.equal(fields.get('height'), 'undefined', `${varName} keeps natural height`);
    assert.equal(fields.get('minHeight'), undefined, `${varName} must not hard-clamp visual minHeight to 44vp`);
  }

  assert.equal(readSpecFields(specsTree, 'SOURCE_ACTION').get('height'), '44');
  assert.equal(readSpecFields(specsTree, 'FORM_ACTION').get('height'), '44');
  assert.equal(readSpecFields(specsTree, 'RSS_DETAIL_BOTTOM').get('minHeight'), '44');
  assert.equal(readSpecFields(specsTree, 'SYNC_EMPTY_BACKUP').get('minHeight'), '44');
  assert.equal(readSpecFields(specsTree, 'SHELF_LIST_MORE_ICON').get('boxSize'), 'READER_SHELF_LIST_MORE_CONTROL_SIZE');
  assert.equal(readSpecFields(specsTree, 'READER_CHAPTER_STEP_ICON').get('boxSize'), 'READER_CHAPTER_STEP_CONTROL_SIZE');
  const resolversTree = parse('entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts');
  const readConst = name => {
    const matches = findNodes(resolversTree, n => ts.isVariableDeclaration(n) && n.name.getText() === name);
    assert.equal(matches.length, 1, `Expected single ${name} declaration`);
    return matches[0].initializer.getText();
  };
  assert.equal(readConst('READER_SHELF_LIST_MORE_CONTROL_SIZE'), '18');
  assert.equal(readConst('READER_CHAPTER_STEP_CONTROL_SIZE'), '34');
  assert.equal(readSpecFields(specsTree, 'NAVIGATION_BACK_ICON').get('boxSize'), '32');
});

test('ReaderButton, ReaderIconButton, and ReaderRecoveryAction decouple compact visual boxes with ControlSize.SMALL, >=44vp responseRegion, and inner press tint', () => {
  const buttonTree = source('ui/controls/ReaderButton');
  const [matrixBtn] = componentAttributes(method(buttonTree, 'matrixButton'), 'Button');
  assert.equal(matrixBtn.attributes.get('controlSize')?.getText(),
    'this.matrixVisualHeight() < SEARCH_CONTROL_MIN_TARGET ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(matrixBtn.attributes.get('responseRegion')?.getText(), "readerUnionTouchRegion('100%', this.matrixVisualHeight())");
  assert.equal(matrixBtn.attributes.get('constraintSize')?.getText(),
    '{ minWidth: SEARCH_CONTROL_MIN_TARGET, minHeight: this.matrixVisualHeight() }');
  const [matrixRow] = componentAttributes(matrixBtn.component.body, 'Row');
  assert.ok(matrixRow.attributes.get('border').getStart() < matrixRow.attributes.get('attributeModifier').getStart(),
    'Guardrail A: matrixBorder precedes matrixPressModifier');

  const legacyButtons = findNodes(method(buttonTree, 'build'),
    node => node.kind === ts.SyntaxKind.EtsComponentExpression && node.expression.getText() === 'Button');
  assert.equal(legacyButtons.length, 2);
  for (const btn of legacyButtons) {
    const controlSizeCalls = componentChainCalls(btn).filter(call => call.name === 'controlSize');
    assert.equal(controlSizeCalls.length, 1);
    assert.equal(controlSizeCalls[0].args[0]?.getText(), 'this.legacyControlSize()');
  }
  const [frameClass] = findNodes(buttonTree, n => ts.isClassDeclaration(n) && n.name?.getText() === 'ReaderButtonFrameModifier');
  const [frameResponse] = findNodes(method(frameClass, 'applyNormalAttribute'),
    n => attributeName(n) === 'responseRegion');
  assert.equal(frameResponse.arguments[0].getText(), "readerUnionTouchRegion('100%', visualHeight)");

  const iconTree = source('ui/controls/ReaderIconButton');
  const [iconBtn] = componentAttributes(method(iconTree, 'iconStack'), 'Button');
  assert.equal(iconBtn.attributes.get('controlSize')?.getText(),
    'resolveReaderIconButtonSpec(this.specId).boxSize < 44 ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(iconBtn.attributes.get('responseRegion')?.getText(), 'this.hitRegion()');
  const hitRegionMethod = method(iconTree, 'hitRegion');
  const [resolverCall] = findNodes(hitRegionMethod, n => ts.isCallExpression(n) &&
    n.expression.getText() === 'resolveReaderIconResponseRegion');
  assert.ok(resolverCall, 'ReaderIconButton.hitRegion must delegate to resolveReaderIconResponseRegion');
  assert.deepEqual(Object.keys(nodeProperties(resolverCall.arguments[1])).sort(), [
    'bottomOverhang',
    'leadingOverhang',
    'minimumTargetSize',
    'topOverhang',
    'trailingOverhang',
    'verticalTargetLimit',
  ]);

  const recoveryTree = source('ui/feedback/ReaderRecoveryAction');
  const [recBtn] = componentAttributes(method(recoveryTree, 'build'), 'Button');
  assert.equal(recBtn.attributes.get('controlSize')?.getText(),
    'this.visualHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(recBtn.attributes.get('responseRegion')?.getText(), "readerUnionTouchRegion('100%', this.visualHeight())");
  const [recStack] = componentAttributes(recBtn.component.body, 'Stack');
  assert.equal(recStack.attributes.get('attributeModifier')?.getText(), 'this.pressFeedback()');
  assert.equal(recStack.attributes.get('hitTestBehavior')?.getText(), 'HitTestMode.None');
  const [feedbackCall] = findNodes(method(recoveryTree, 'pressFeedback'),
    n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback');
  assert.equal(feedbackCall.arguments[5]?.getText(), 'this.pressPointer >= 0',
    'inner non-hit-tested Stack must drive pressed tint via paintPressed');
  assert.equal(feedbackCall.arguments[6]?.kind, ts.SyntaxKind.FalseKeyword);
});

test('SourceSwitchPanel restores compact control visual geometry, native radii, R5 hitTargetVp, and P1-1 hitTestBehavior', () => {
  const tree = source('features/source/ui/SourceSwitchPanel');

  for (const [name, expectedExpr] of [
    ['refreshHeight', 'readerScaledControlHeight(32, SOURCE_SWITCH_VISUAL.discoveryActionLineHeight, this.fontScale)'],
    ['filterHeight', 'sourceSwitchNovelFilterRowHeight(this.fontScale)'],
    ['sortHeight', 'readerScaledControlHeight(22, 16, this.fontScale)'],
  ]) {
    const [ret] = findNodes(method(tree, name), ts.isReturnStatement);
    assert.equal(ret.expression.getText(), expectedExpr, `${name} return expression`);
  }

  const assertPanelButton = (btn, expected) => {
    for (const [attr, value] of Object.entries(expected)) {
      assert.equal(btn.attributes.get(attr)?.getText(), value, attr);
    }
  };

  const [sortBtn] = componentAttributes(method(tree, 'sortPill'), 'Button');
  assertPanelButton(sortBtn, {
    controlSize: 'this.sortHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL',
    height: 'this.sortHeight()',
    responseRegion: "readerUnionTouchRegion('100%', this.sortHeight())",
    hitTestBehavior: 'this.isCurrent($$.scope.scopeId) ? HitTestMode.Default : HitTestMode.None',
  });

  const heading = method(tree, 'drawerHeading');
  const headingBtns = componentAttributes(heading, 'Button');
  assert.equal(headingBtns.length, 2);
  const [refreshBtn, closeBtn] = headingBtns;
  assertPanelButton(refreshBtn, {
    controlSize: 'this.refreshHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL',
    height: 'this.refreshHeight()',
    responseRegion: "readerUnionTouchRegion('100%', this.refreshHeight())",
    hitTestBehavior: 'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None',
  });
  assertPanelButton(closeBtn, {
    controlSize: 'ControlSize.SMALL',
    width: '32',
    height: '32',
    responseRegion: 'readerUnionTouchRegion(32, 32)',
    hitTestBehavior: 'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None',
  });
  const closeCustomProp = componentChainCalls(closeBtn.component).find(call => call.name === 'customProperty');
  const [closeHitTarget] = findNodes(closeCustomProp?.args[1],
    n => ts.isPropertyAssignment(n) && n.name.getText() === 'hitTargetVp');
  assert.equal(closeHitTarget?.initializer.getText(), '44');

  const [clearBtn] = componentAttributes(method(tree, 'drawerFilter'), 'Button');
  assertPanelButton(clearBtn, {
    controlSize: 'ControlSize.SMALL',
    width: '24',
    height: '24',
    responseRegion: 'readerUnionTouchRegion(24, 24)',
    hitTestBehavior: 'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None',
  });
  assert.deepEqual(nodeProperties(clearBtn.attributes.get('margin')), { left: '4' });

  for (const btn of [sortBtn, closeBtn, clearBtn]) {
    const args = callArgs(btn.attributes.get('attributeModifier'), 'ReaderPressFeedback');
    assert.equal(args[2]?.getText(), "'native'");
    assert.equal(args[3]?.getText(), "'native'");
  }

  const candidateFeedbacks = findNodes(method(tree, 'drawer'),
    n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback');
  assert.equal(candidateFeedbacks.length, 1);
  assert.equal(candidateFeedbacks[0].arguments[6]?.kind, ts.SyntaxKind.FalseKeyword);
  const candidateHitGates = findNodes(method(tree, 'drawer'),
    n => attributeName(n) === 'hitTestBehavior');
  assert.ok(candidateHitGates.some(c =>
    c.arguments[0]?.getText() === 'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None'));
});

test('ReaderControlReplaceContent and ReaderFullDirectory pass explicit variant and visualSize to every ReaderButton', () => {
  for (const rel of [
    'features/reading/ui/ReaderControlReplaceContent',
    'features/reading/ui/ReaderFullDirectory',
  ]) {
    const tree = source(rel);
    const buttons = findNodes(tree, node =>
      (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderButton');
    assert.ok(buttons.length > 0, rel);
    for (const btn of buttons) {
      const props = nodeProperties(btn.arguments[0]);
      assert.ok('variant' in props, `${rel} ReaderButton(${props.label}) missing explicit variant`);
      assert.ok('visualSize' in props || props.variant === "'danger'",
        `${rel} ReaderButton(${props.label}) missing explicit visualSize`);
    }
  }
});

test('#9 ReaderControlAppearanceContent Paper swatch uses 24vp r=8 color sample with separate 11fp label inside 44vp Button', () => {
  const appearanceTree = source('features/reading/ui/ReaderControlAppearanceContent');
  const paperRefs = findNodes(appearanceTree, node =>
    ts.isIdentifier(node) && node.text === 'ReaderPaperBackground');
  assert.equal(paperRefs.length, 0, 'Paper tile must render theme.swatch directly instead of ReaderPaperBackground full-tile card');

  const appearanceStruct = findNodes(appearanceTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAppearanceContent')[0];
  const paperMethod = method(appearanceStruct, 'Paper');
  const [btn] = componentAttributes(paperMethod, 'Button');
  assert.ok(btn, 'Paper must wrap tile in outer Button');
  const constraintProps = nodeProperties(btn.attributes.get('constraintSize'));
  assert.equal(constraintProps?.minHeight, 'this.paperTileHeight()');

  const swatchContainers = [
    ...componentAttributes(paperMethod, 'Stack'),
    ...componentAttributes(paperMethod, 'Row'),
  ].filter(({ attributes }) => attributes.get('borderRadius')?.getText() === '8');
  assert.equal(swatchContainers.length, 1, 'Paper swatch must be a 24vp r=8 color sample');
  assert.equal(swatchContainers[0].attributes.get('height')?.getText(), '24');

  const labels = componentAttributes(paperMethod, 'Text');
  assert.ok(labels.some(({ attributes }) => attributes.get('fontSize')?.getText() === '11'),
    'Paper theme name label must use 11fp');
});

test('#10 control modules unify outer width, TopStart Scroll alignment, More sheet padding, steppers, more pill, and switch rows', () => {
  const appearanceTree = source('features/reading/ui/ReaderControlAppearanceContent');
  const appearanceStruct = findNodes(appearanceTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAppearanceContent')[0];
  const settingsTree = source('features/reading/ui/ReaderControlSettingsContent');
  const settingsStruct = findNodes(settingsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlSettingsContent')[0];
  const autoPageTree = source('features/reading/ui/ReaderControlAutoPageContent');
  const autoPageStruct = findNodes(autoPageTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageContent')[0];
  const autoIslandTree = source('features/reading/ui/ReaderControlAutoPageIslandSection');
  const autoIslandStruct = findNodes(autoIslandTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageIslandSection')[0];
  const ttsTree = source('features/reading/ui/ReaderControlTtsContent');
  const ttsStruct = findNodes(ttsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlTtsContent')[0];
  const refinedTree = source('features/reading/ui/ReaderIslandRefinedControls');

  // 1) QuickContent outer horizontal padding removed on Appearance & Settings
  for (const [label, m] of [
    ['Appearance.QuickContent', method(appearanceStruct, 'QuickContent')],
    ['Settings.QuickContent', method(settingsStruct, 'QuickContent')],
  ]) {
    const outerCol = componentAttributes(m, 'Column')[0];
    const padArg = outerCol?.attributes.get('padding');
    const ok = padArg === undefined || (ts.isObjectLiteralExpression(padArg)
      ? (() => {
          const padProps = nodeProperties(padArg);
          return padProps.left === undefined && padProps.right === undefined;
        })()
      : padArg.getText() === '0');
    assert.ok(ok, `${label} outer Column must not add left/right inset inside 338vp slot`);
  }

  // 2) All Scroll containers align TopStart (shared frame + full/details scrolls)
  const quickFrameStruct = findNodes(source('features/reading/ui/ReaderControlQuickModuleFrame'),
    node => node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlQuickModuleFrame')[0];
  for (const [label, container] of [
    ['QuickModuleFrame.build', method(quickFrameStruct, 'build')],
    ['AutoPage.Details', method(autoPageStruct, 'Details')],
    ['Tts.build', method(ttsStruct, 'build')],
  ]) {
    const scrolls = componentAttributes(container, 'Scroll');
    assert.ok(scrolls.length >= 1, `${label} expected Scroll`);
    for (const sc of scrolls) {
      assert.equal(sc.attributes.get('align')?.getText(), 'Alignment.TopStart', `${label} Scroll must align TopStart`);
    }
  }

  // 3) More detail subpages delegate horizontal 16vp inset solely to MoreDetailsModuleContent
  for (const [label, m] of [
    ['Appearance.MoreContent', method(appearanceStruct, 'MoreContent')],
    ['Settings.MoreContent', method(settingsStruct, 'MoreContent')],
    ['AutoPage.Details', method(autoPageStruct, 'Details')],
  ]) {
    const outerCol = componentAttributes(m, 'Column')[0];
    const outerPad = outerCol?.attributes.get('padding');
    assert.ok(outerPad !== undefined && ts.isObjectLiteralExpression(outerPad), `${label} outer Column expected padding object`);
    const padProps = nodeProperties(outerPad);
    assert.ok(padProps.left === undefined && padProps.right === undefined,
      `${label} must not double-pad horizontally inside MoreDetailsModuleContent`);
  }

  // 4) Appearance metric steppers use ReaderSymbolStepButton
  const metricStepCalls = findNodes(method(appearanceStruct, 'metricStepRow'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderSymbolStepButton');
  assert.equal(metricStepCalls.length, 2, 'Appearance metricStepRow must use ReaderSymbolStepButton for - / +');

  // 5) More pill unified + AutoPageIslandSection label
  const moreBtnStruct = findNodes(appearanceTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderPanelMoreButton')[0];
  const morePressArgs = findNodes(moreBtnStruct, n =>
    ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback')[0]?.arguments ?? [];
  assert.match(morePressArgs[0]?.getText() ?? '', /TOK_READ_CIRCLE/, 'ReaderPanelMoreButton must use TOK_READ_CIRCLE background');
  const moreBtnTexts = componentAttributes(method(moreBtnStruct, 'build'), 'Text');
  assert.ok(moreBtnTexts.some(({ attributes }) => attributes.get('fontSize')?.getText() === '11.5'),
    'ReaderPanelMoreButton must use 11.5fp label matching ReaderIslandTimerMoreRow');
  const autoMoreProps = findNodes(method(autoIslandStruct, 'islandRows'), n =>
    ts.isPropertyAssignment(n) && n.name.getText() === 'moreText');
  assert.equal(autoMoreProps[0]?.initializer.getText(), "'更多配置'");

  // 6) Switch rows share 13.5fp label font across Settings, TTS, and AutoPage.Details
  const ttsToggleStruct = findNodes(ttsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderTtsToggleRow')[0];
  for (const [label, container] of [
    ['Settings.Switch', method(settingsStruct, 'Switch')],
    ['TtsToggleRow.build', method(ttsToggleStruct, 'build')],
    ['AutoPage.Details', method(autoPageStruct, 'Details')],
  ]) {
    const texts = componentAttributes(container, 'Text');
    assert.ok(texts.some(({ attributes }) => attributes.get('fontSize')?.getText() === '13.5'),
      `${label} switch row label must use unified 13.5fp`);
  }

  // Also check TTS full Scroll + shared quick frame Scroll & padding
  const ttsScrolls = componentAttributes(method(ttsStruct, 'build'), 'Scroll');
  assert.equal(ttsScrolls.length, 1);
  assert.equal(findNodes(method(ttsStruct, 'build'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderControlQuickModuleFrame').length, 1);
  const ttsFullCols = componentAttributes(method(ttsStruct, 'build'), 'Column');
  const ttsFullPadArg = ttsFullCols[0]?.attributes.get('padding');
  assert.ok(ttsFullPadArg !== undefined && ts.isObjectLiteralExpression(ttsFullPadArg));
  const ttsFullPadProps = nodeProperties(ttsFullPadArg);
  assert.ok(ttsFullPadProps.left === undefined && ttsFullPadProps.right === undefined,
    'Tts.build full Column must not double-pad horizontally inside MoreDetailsModuleContent');

  const timerMoreStruct = findNodes(refinedTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderIslandTimerMoreRow')[0];
  const timerMorePressArgs = findNodes(timerMoreStruct, n =>
    ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback')[0]?.arguments ?? [];
  assert.match(timerMorePressArgs[0]?.getText() ?? '', /TOK_READ_CIRCLE/);
  const timerMoreTexts = componentAttributes(method(timerMoreStruct, 'action'), 'Text');
  assert.ok(timerMoreTexts.some(({ attributes }) => attributes.get('fontSize')?.getText() === '11.5'),
    'ReaderIslandTimerMoreRow must share 11.5fp label matching ReaderPanelMoreButton');
});

test('P1-A shared buttons apply controlSize before padding(0) and explicit size/modifier, and ReaderButtonFrameModifier clears zero padding', () => {
  for (const [rel, methodName] of [
    ['ui/controls/ReaderIconButton', 'iconStack'],
    ['ui/controls/ReaderButton', 'build'],
    ['ui/controls/ReaderButton', 'matrixButton'],
    ['ui/feedback/ReaderRecoveryAction', 'build'],
  ]) {
    const m = method(source(rel), methodName);
    const buttons = findNodes(m, node => node.kind === ts.SyntaxKind.EtsComponentExpression && node.expression.getText() === 'Button');
    assert.ok(buttons.length >= 1, `${rel}.${methodName} Button`);
    for (const component of buttons) {
      const chain = componentChainCalls(component);
      const names = chain.map(call => call.name);
      const controlIdx = names.indexOf('controlSize');
      const paddingIdx = names.indexOf('padding');
      assert.ok(controlIdx >= 0, `${rel}.${methodName} missing controlSize`);
      assert.ok(paddingIdx >= 0, `${rel}.${methodName} missing padding(0)`);
      assert.equal(chain[paddingIdx].args[0]?.getText(), '0', `${rel}.${methodName} outer Button padding must be 0`);
      assert.ok(controlIdx < paddingIdx, `${rel}.${methodName} must call .controlSize() before .padding(0)`);
      for (const dim of ['width', 'height', 'constraintSize', 'attributeModifier']) {
        const dimIdx = names.indexOf(dim);
        if (dimIdx >= 0) {
          assert.ok(controlIdx < dimIdx, `${rel}.${methodName} must call .controlSize() before .${dim}()`);
        }
      }
    }
  }

  // Also audit every Button in ui/ that calls .controlSize()
  for (const relPath of walkEtsFiles('entry/src/main/ets/ui')) {
    const tree = parse(relPath);
    for (const component of findNodes(tree, node => node.kind === ts.SyntaxKind.EtsComponentExpression && node.expression.getText() === 'Button')) {
      const names = componentChainCalls(component).map(call => call.name);
      const controlIdx = names.indexOf('controlSize');
      if (controlIdx < 0) continue;
      for (const after of ['padding', 'width', 'height', 'constraintSize', 'attributeModifier']) {
        const afterIdx = names.indexOf(after);
        if (afterIdx >= 0) {
          assert.ok(controlIdx < afterIdx, `${relPath} Button must call .controlSize() before .${after}()`);
        }
      }
    }
  }

  // ReaderButtonFrameModifier must explicitly zero padding when spec padding is 0
  const buttonTree = source('ui/controls/ReaderButton');
  const [frameClass] = findNodes(buttonTree, n => ts.isClassDeclaration(n) && n.name?.getText() === 'ReaderButtonFrameModifier');
  const applyNormal = method(frameClass, 'applyNormalAttribute');
  const paddingCalls = findNodes(applyNormal, n => attributeName(n) === 'padding');
  assert.ok(paddingCalls.some(call => call.arguments[0]?.getText() === '0'),
    'ReaderButtonFrameModifier must call instance.padding(0) when spec padding is 0');
});

test('P1-A #1 SourceCatalogRow check button restores 28x28 soft-tinted disc with 44vp touch target and login pill unifies border radius and geometry', () => {
  const rowTree = source('features/source/ui/SourceCatalogRow');
  const buttons = componentAttributes(rowTree, 'Button');
  const checkBtn = buttons.find(({ attributes }) => attributes.get('id')?.getText().includes('reader-source-check:'));
  const loginBtn = buttons.find(({ attributes }) => attributes.get('id')?.getText().includes('reader-source-login:'));
  assert.ok(checkBtn && loginBtn);

  const checkNames = componentChainCalls(checkBtn.component).map(call => call.name);
  assert.ok(checkNames.indexOf('controlSize') >= 0 && checkNames.indexOf('controlSize') < checkNames.indexOf('padding'));
  assert.equal(checkBtn.attributes.get('width')?.getText(), '28');
  assert.equal(checkBtn.attributes.get('height')?.getText(), '28');
  assert.equal(checkBtn.attributes.get('padding')?.getText(), '0');
  assert.deepEqual(callArgs(checkBtn.attributes.get('responseRegion'), 'readerUnionTouchRegion').map(a => a.getText()), ['28', '28']);
  const checkFeedback = callArgs(checkBtn.attributes.get('attributeModifier'), 'ReaderPressFeedback');
  assert.notEqual(checkFeedback[0].getText(), 'Color.Transparent', 'check disc must paint 12% status soft tint instead of transparent');
  assert.equal(checkFeedback[2].getText(), '14');
  assert.equal(checkFeedback[3].getText(), '14');

  const loginNames = componentChainCalls(loginBtn.component).map(call => call.name);
  assert.ok(loginNames.indexOf('controlSize') >= 0 && loginNames.indexOf('controlSize') < loginNames.indexOf('padding'));
  assert.equal(loginBtn.attributes.get('width')?.getText(), '60');
  assert.equal(loginBtn.attributes.get('height')?.getText(), '28');
  const loginBorder = nodeProperties(loginBtn.attributes.get('border'));
  assert.equal(loginBorder.radius, '14', 'login outer border must explicitly include radius: 14');
  const loginFeedback = callArgs(loginBtn.attributes.get('attributeModifier'), 'ReaderPressFeedback');
  assert.equal(loginFeedback[2].getText(), '14');
  assert.equal(loginFeedback[3].getText(), '14');
  const [innerCircle] = componentAttributes(loginBtn.component.body, 'Stack');
  assert.ok(innerCircle);
  assert.equal(nodeProperties(innerCircle.attributes.get('border')).radius, '7', 'inner 14x14 circle border must include radius: 7');
  const unscaledGlyphTexts = componentAttributes(innerCircle.component.body, 'Text').filter(({ attributes }) =>
    !attributes.has('minFontScale') || !attributes.has('maxFontScale'));
  assert.equal(unscaledGlyphTexts.length, 0, 'login inner 14x14 circle must not render system-scaled Text glyph');
});

test('P1-A #3 SourceJourneySurface and SourceCheckSheet unify filter chips, tags, search fields, form inputs, segments, and single-component footer', () => {
  const checkTree = source('features/source/ui/SourceCheckSheet');
  const footer = method(checkTree, 'sheetFooter');
  const dockFooter = method(checkTree, 'dockFooter');
  const footerDocks = componentsInNode(dockFooter, 'SourceActionDock');
  const footerReaderButtons = [...componentsInNode(footer, 'ReaderButton'), ...componentsInNode(dockFooter, 'ReaderButton')];
  assert.equal(footerDocks.length, 1, 'SourceCheckSheet.dockFooter must render a single SourceActionDock across all check phases');
  assert.equal(footerReaderButtons.length, 0, 'SourceCheckSheet footer must not swap between SourceActionDock and ReaderButton');
  assert.equal(propertyValue(footerDocks[0].arguments[0], 'secondaryLabel')?.getText(), 'this.footerState().secondaryLabel');
  assert.equal(propertyValue(footerDocks[0].arguments[0], 'showCircle')?.getText(), 'false');

  // Check FilterChip & ConfigChip unify to resolveSourceControlHeight('filterChip', ...) + ControlSize.SMALL
  for (const structName of ['SourceCheckFilterChip', 'SourceCheckConfigChip']) {
    const structDecl = findNodes(checkTree, n => n.kind === ts.SyntaxKind.StructDeclaration && n.name?.text === structName)[0];
    assert.ok(structDecl, structName);
    const [chipBtn] = componentAttributes(method(structDecl, 'build'), 'Button');
    const names = componentChainCalls(chipBtn.component).map(call => call.name);
    assert.ok(names.indexOf('controlSize') >= 0 && names.indexOf('controlSize') < names.indexOf('height'), `${structName} controlSize before height`);
    assert.match(chipBtn.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('filterChip'/, `${structName} must use resolveSourceControlHeight('filterChip')`);
  }

  // Keyword TextInput in SourceCheckSheet uses unified form input height
  const configSection = method(checkTree, 'configSection');
  const [kwInput] = componentAttributes(configSection, 'TextInput');
  assert.match(kwInput.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('formInput'/);

  const journeyTree = source('features/source/ui/SourceJourneySurface');
  const selectedTagMethod = method(journeyTree, 'selectedFilterTag');
  const [selectedTagBtn] = componentAttributes(selectedTagMethod, 'Button');
  const selectedTagNames = componentChainCalls(selectedTagBtn.component).map(call => call.name);
  assert.ok(selectedTagNames.indexOf('controlSize') >= 0 && selectedTagNames.indexOf('controlSize') < selectedTagNames.indexOf('height'));
  assert.match(selectedTagBtn.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('selectedTag'/);

  const filterSection = method(journeyTree, 'filterSection');
  const groupTrigger = componentAttributes(filterSection, 'Button')
    .find(({ attributes }) => attributes.get('id')?.getText() === "'reader-source-group-trigger'");
  assert.ok(groupTrigger);
  assert.match(groupTrigger.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('filterChip'/);

  const [catalogSearch] = componentAttributes(filterSection, 'TextInput');
  assert.match(catalogSearch.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('searchField'/);

  const filterSheet = method(journeyTree, 'groupSelectorSheetBody');
  const [groupSearch] = componentAttributes(filterSheet, 'TextInput');
  assert.match(groupSearch.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('searchField'/);

  const statusChip = componentAttributes(filterSection, 'Button')
    .find(({ attributes }) => attributes.get('id')?.getText().includes('statusChipId'));
  assert.ok(statusChip);
  assert.match(statusChip.attributes.get('height')?.getText() ?? '', /resolveSourceControlHeight\('segmentChip'/);
  const statusNames = componentChainCalls(statusChip.component).map(call => call.name);
  assert.ok(statusNames.indexOf('controlSize') >= 0 && statusNames.indexOf('controlSize') < statusNames.indexOf('height'));
});

function propertyValue(obj, key) {
  return obj?.properties?.find(prop => ts.isPropertyAssignment(prop) && prop.name.getText() === key)?.initializer;
}

test('P1-A #7 RulesManagementPage lays out import/export bundle actions equally at standard widths and stacks cleanly for narrow/large-font', () => {
  const rulesTree = source('features/settings/ui/RulesManagementPage');
  const listItems = method(rulesTree, 'pageListItems');
  const bundleHelper = method(rulesTree, 'ruleBundleActions');
  const bundleButtons = componentsInNode(bundleHelper, 'ReaderButton')
    .map(n => nodeProperties(n.arguments[0]))
    .filter(props => props.label === "'导入规则包'" || props.label === "'导出规则包'");
  assert.equal(bundleButtons.length, 2);
  for (const props of bundleButtons) {
    assert.equal(props.visualSize, "'medium'", 'bundle action must explicitly bind visualSize');
    assert.equal(props.layout, 'layout', 'bundle action must bind layout param (equal/full)');
  }
  const stackChecks = findNodes(listItems, n => ts.isCallExpression(n) && n.expression.getText() === 'shouldStackRulesBundleActions');
  assert.equal(stackChecks.length, 1);
  const wrapFlexes = componentsInNode(listItems, 'Flex');
  assert.equal(wrapFlexes.length, 0, 'RulesManagementPage bundle buttons must not use intrinsic FlexWrap.Wrap');
});

function componentsInNode(scope, name) {
  return findNodes(scope, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === name);
}

test('P1-D #12: ReaderPanelFrame saves and applies finite raisedShape radius and ReaderCatalogContent.actionDock shares it across outer shadow and inner capsule', () => {
  const frameTree = source('ui/surfaces/ReaderPanelFrame');
  const frameClass = findNodes(frameTree, n => ts.isClassDeclaration(n) && n.name?.text === 'ReaderPanelFrame')[0];
  assert.ok(frameClass !== undefined);
  const frameFields = frameClass.members.filter(m => ts.isPropertyDeclaration(m) && m.name.getText() === 'raisedShape');
  assert.equal(frameFields.length, 1, 'ReaderPanelFrame must declare private readonly raisedShape field');
  const applyBody = method(frameClass, 'applyNormalAttribute');
  const capsuleIf = findNodes(applyBody, n => ts.isIfStatement(n) &&
    n.expression.getText() === "this.id === 'floating-action-capsule'")[0];
  assert.ok(capsuleIf !== undefined);
  const capsuleBorderRadiusCalls = findNodes(capsuleIf.thenStatement, n =>
    ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'borderRadius');
  assert.equal(capsuleBorderRadiusCalls.length, 1);
  assert.notEqual(capsuleBorderRadiusCalls[0].arguments[0]?.getText(), '999',
    'floating-action-capsule must use finite capsule radius instead of 999');

  const catalog = source('features/reading/ui/ReaderCatalogContent');
  const actionDock = method(catalog, 'actionDock');
  const dockStacks = componentAttributes(actionDock, 'Stack');
  assert.equal(dockStacks.length, 1);
  const outerRadius = dockStacks[0].attributes.get('borderRadius');
  assert.ok(outerRadius !== undefined);
  assert.notEqual(outerRadius.getText(), '999',
    'ReaderCatalogContent.actionDock outer shadow Stack must use finite radius instead of 999');
  const [innerCol] = componentAttributes(actionDock, 'Column');
  const frameModifier = callArgs(innerCol.attributes.get('attributeModifier'), 'ReaderPanelFrame');
  assert.notEqual(frameModifier[3]?.getText(), 'undefined',
    'ReaderCatalogContent.actionDock must pass resolved ReaderRaisedShape to ReaderPanelFrame');
  assert.ok(findNodes(method(catalog, 'dockRaisedShape'), n =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveReaderRaisedShape').length >= 1,
  'ReaderCatalogContent.dockRaisedShape must resolve finite raised shape via resolveReaderRaisedShape');
  assert.ok(findNodes(method(catalog, 'dockAreaHandler'), n =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveReaderRaisedShape').length >= 1,
  'ReaderCatalogContent.dockAreaHandler must resolve finite raised shape via resolveReaderRaisedShape');
});

test('P1-D #14: ReaderOptionGroup groove Control resolves fallback width and renders elevated thumb even before first onAreaChange', () => {
  const group = source('ui/controls/ReaderOptionGroup');
  const thumbMetricsBody = method(group, 'thumbMetrics');
  const trackWidthCalls = findNodes(thumbMetricsBody, n =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveGrooveThumbTrackWidth');
  assert.equal(trackWidthCalls.length, 1, 'thumbMetrics must delegate to shared resolveGrooveThumbTrackWidth');
  const grooveBody = method(group, 'grooveControl');
  const thumbBranch = findNodes(grooveBody, n => ts.isIfStatement(n) &&
    n.expression.getText() === 'this.thumbMetrics().visible')[0];
  assert.ok(thumbBranch !== undefined);
  assert.ok(thumbBranch.elseStatement !== undefined,
    'ReaderOptionGroup.grooveControl must render fallback elevated thumb in Layer 4 when trackWidth is 0 on frame 1');
  const thumbLaneReads = findNodes(thumbBranch.elseStatement, n =>
    ts.isPropertyAccessExpression(n) && n.getText() === 'this.thumbLane');
  assert.ok(thumbLaneReads.length >= 2,
    'fallback Layer 4 must bind this.thumbLane directly across leading/trailing spacers');
});

test('P1-B #5 SourceJourneySurface filter trigger restores press feedback and filter sheet splits into fixed header, bounded virtualized List, and fixed footer', () => {
  const journeyTree = source('features/source/ui/SourceJourneySurface');
  const filterSection = method(journeyTree, 'filterSection');
  const groupTrigger = componentAttributes(filterSection, 'Button')
    .find(({ attributes }) => attributes.get('id')?.getText() === "'reader-source-group-trigger'");
  assert.ok(groupTrigger, 'reader-source-group-trigger Button must exist');
  assert.equal(pressMotion(groupTrigger.attributes), "this.press?.key === 'filterTrigger'");
  const triggerFeedback = callArgs(groupTrigger.attributes.get('attributeModifier'), 'ReaderPressFeedback');
  assert.equal(triggerFeedback[2]?.getText(), "'native'");
  assert.equal(triggerFeedback[6]?.getText(), 'false');

  const surfaceStruct = findNodes(journeyTree, n => n.kind === ts.SyntaxKind.StructDeclaration && n.name?.text === 'SourceJourneySurface')[0];
  assert.ok(surfaceStruct, 'SourceJourneySurface struct must exist');
  const buildMethod = method(surfaceStruct, 'build');
  const filterSheetCall = componentsInNode(buildMethod, 'ReaderBottomSheet')
    .find(node => propertyValue(node.arguments[0], 'nativeId')?.getText() === "'reader-source-filter-sheet'");
  assert.ok(filterSheetCall, 'reader-source-filter-sheet ReaderBottomSheet must exist');
  const sheetOpts = filterSheetCall.arguments[0];
  assert.equal(propertyValue(sheetOpts, 'scrollable')?.getText(), 'true');
  assert.equal(propertyValue(sheetOpts, 'hasHeader')?.getText(), 'true');
  assert.equal(propertyValue(sheetOpts, 'hasFooter')?.getText(), '!this.editorKeyboardVisible()');
  assert.equal(propertyValue(sheetOpts, 'fillSurfaceHeight'), undefined,
    'filter sheet must keep native FIT_CONTENT and classic cover sheet modes intact');
  assert.ok(propertyValue(sheetOpts, 'maxSurfaceHeight')?.getText().includes('groupFilterSheetLayout'));
  assert.ok(propertyValue(sheetOpts, 'header')?.getText().includes('groupSelectorSheetHeader'));
  assert.ok(propertyValue(sheetOpts, 'content')?.getText().includes('groupSelectorSheetBody'));
  assert.ok(propertyValue(sheetOpts, 'footer')?.getText().includes('groupSelectorSheetFooter'));

  const headerMethod = method(journeyTree, 'groupSelectorSheetHeader');
  assert.equal(componentsInNode(headerMethod, 'ReaderBoundedSurfaceHeader').length, 1);
  assert.equal(componentsInNode(headerMethod, 'TextInput').length, 0);

  const bodyMethod = method(journeyTree, 'groupSelectorSheetBody');
  assert.equal(componentsInNode(bodyMethod, 'TextInput').length, 1);
  assert.equal(componentsInNode(bodyMethod, 'Scroll').length, 0,
    'filter sheet body must not wrap LazyForEach in Scroll -> Column');
  const [groupList] = componentAttributes(bodyMethod, 'List');
  assert.ok(groupList, 'filter sheet body must render a virtualized List');
  assert.ok(componentsInNode(groupList.component, 'LazyForEach').length === 1);
  assert.ok(componentsInNode(groupList.component, 'ListItem').length >= 3);
  assert.equal(groupList.attributes.get('scrollBar')?.getText(), 'BarState.Auto');
  assert.ok(groupList.attributes.has('cachedCount'), 'filter sheet List must configure cachedCount');
  assert.ok(
    groupList.attributes.get('constraintSize')?.getText().includes('groupFilterSheetLayout'),
    'filter sheet List must bind explicit maxHeight from groupFilterSheetLayout',
  );
  assert.ok(
    findNodes(bodyMethod, n => ts.isCallExpression(n) && n.expression.getText() === 'this.groupSheetSummary').length >= 1,
    'filter sheet must retain existing createSourceGroupCountsCache via groupSheetSummary()',
  );

  const footerActionsMethod = method(journeyTree, 'groupSelectorSheetFooterActions');
  assert.equal(componentsInNode(footerActionsMethod, 'SourceActionButton').length, 2);
  const footerMethod = method(journeyTree, 'groupSelectorSheetFooter');
  assert.ok(footerMethod.getText().includes('this.groupSelectorSheetFooterActions()'));
});

test('P1-C2 reverse handoff removes Blank onMorphActorVisible false-ready and shares real-actor readiness across AutoPage and TTS', () => {
  const autoIslandTree = source('features/reading/ui/ReaderControlAutoPageIslandSection');
  const autoIslandStruct = findNodes(autoIslandTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageIslandSection')[0];
  const autoContentTree = source('features/reading/ui/ReaderControlAutoPageContent');
  const autoContentStruct = findNodes(autoContentTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageContent')[0];
  const ttsTree = source('features/reading/ui/ReaderControlTtsContent');
  const ttsStruct = findNodes(ttsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlTtsContent')[0];
  const moduleTree = source('features/reading/ui/ReaderControlPanelModuleContent');

  // 1) Neither AutoPage islandRows nor TTS morphActorPlayback attaches onVisibleAreaChange or onMorphActorVisible to Blank()
  for (const [label, container] of [
    ['ReaderControlAutoPageIslandSection.islandRows', method(autoIslandStruct, 'islandRows')],
    ['ReaderControlTtsContent.morphActorPlayback', method(ttsStruct, 'morphActorPlayback')],
  ]) {
    const blanks = componentAttributes(container, 'Blank');
    assert.ok(blanks.length >= 1, `${label} must retain Blank layout spacer while detached`);
    for (const { component, attributes } of blanks) {
      assert.equal(attributes.has('onVisibleAreaChange'), false, `${label} Blank() must not attach onVisibleAreaChange`);
      const chainText = componentChainCalls(component).map(c => c.args.map(a => a.getText()).join(',')).join('\n');
      assert.equal(chainText.includes('onMorphActorVisible'), false, `${label} Blank() must not call onMorphActorVisible`);
    }
  }

  // 2) Real playback strip actors attach onVisibleAreaChange
  const autoPlaybackStacks = componentAttributes(method(autoIslandStruct, 'islandPlayback'), 'Stack');
  assert.equal(autoPlaybackStacks.length, 1);
  assert.equal(autoPlaybackStacks[0].attributes.has('onVisibleAreaChange'), true);
  assert.equal(autoPlaybackStacks[0].attributes.has('onAreaChange'), true);

  const ttsPlaybackCols = componentAttributes(method(ttsStruct, 'morphActorPlayback'), 'Column');
  assert.equal(ttsPlaybackCols.length, 1);
  assert.equal(ttsPlaybackCols[0].attributes.has('onVisibleAreaChange'), true);
  assert.equal(ttsPlaybackCols[0].attributes.has('onAreaChange'), true);

  // 3) sourceDetached only detaches when launch.ownsControls (not launch.recovering), so real bar mounts on handoffPending
  const sourceDetachedFn = findNodes(moduleTree, node =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'sourceDetached')[0];
  assert.ok(sourceDetachedFn, 'sourceDetached helper must exist in ReaderControlPanelModuleContent');
  const detachedText = sourceDetachedFn.getText();
  assert.ok(detachedText.includes('launch.ownsControls'), 'sourceDetached must check launch.ownsControls');
  assert.equal(detachedText.includes('recovering'), false, 'sourceDetached must not keep actor detached during launch.recovering');

  // 4) Both AutoPage and TTS gate onMorphActorVisible on real actor readiness and sourceHandoffPending
  const autoObserveText = method(autoContentStruct, 'observeVisible').getText();
  const autoMeasureText = method(autoContentStruct, 'measureActor').getText();
  const autoEmitText = method(autoContentStruct, 'emitHandoffVisibleIfReady').getText();
  assert.ok(autoObserveText.includes('emitHandoffVisibleIfReady'), 'AutoPage observeVisible must delegate to emitHandoffVisibleIfReady');
  assert.ok(autoMeasureText.includes('emitHandoffVisibleIfReady'), 'AutoPage measureActor must delegate to emitHandoffVisibleIfReady');
  assert.ok(autoEmitText.includes('this.sourceHandoffPending'), 'AutoPage emitHandoffVisibleIfReady must gate on this.sourceHandoffPending');
  assert.ok(autoEmitText.includes('!this.actorVisible') || autoEmitText.includes('this.actorVisible'), 'AutoPage emitHandoffVisibleIfReady must gate on actorVisible');
  assert.ok(autoEmitText.includes('this.onMorphActorVisible'), 'AutoPage emitHandoffVisibleIfReady must call onMorphActorVisible');

  const ttsUpdateText = method(ttsStruct, 'updateActor').getText();
  assert.ok(ttsUpdateText.includes('this.sourceHandoffPending'), 'TTS updateActor must gate onMorphActorVisible on this.sourceHandoffPending');
  assert.ok(ttsUpdateText.includes('this.actorVisible'), 'TTS updateActor must gate onMorphActorVisible on this.actorVisible');
  assert.ok(ttsUpdateText.includes('this.onMorphActorVisible'), 'TTS updateActor must call onMorphActorVisible');
});

test('P1-B2 #1 SourceCatalogRow expresses unknown loginState honestly via sourceLoginAccessibilityText without 未登录', () => {
  const rowTree = source('features/source/ui/SourceCatalogRow');
  const stringLiterals = findNodes(rowTree, ts.isStringLiteralLike).map(n => n.text);
  assert.equal(stringLiterals.includes('未登录'), false,
    'SourceCatalogRow must never label unknown loginState as 未登录');
  const loginBtn = componentAttributes(rowTree, 'Button')
    .find(({ attributes }) => attributes.get('id')?.getText().includes('reader-source-login:'));
  assert.ok(loginBtn, 'reader-source-login Button must exist');
  const a11yText = loginBtn.attributes.get('accessibilityText')?.getText() ?? '';
  assert.match(a11yText, /sourceLoginAccessibilityText\(this\.source\.name,\s*this\.source\.loginState\)/,
    'login pill accessibilityText must delegate to sourceLoginAccessibilityText');
});

test('R2-E #2/#3 (ETS SDK AST): SharedDownloadScene aligns cached refresh failure to ReaderTransientFeedback + ReaderRecoveryAction, reserves ReaderRecoveryNotice for coordinator recovery, and binds SharedDownloadChapterRow menuEnabled', () => {
  const sceneTree = source('features/downloads/ui/SharedDownloadScene');
  const rowTree = source('features/downloads/ui/SharedDownloadChapterRow');
  const etsComponents = (root, name) => findNodes(root, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression?.getText() === name);

  // 1. SharedDownloadChapterRow declares @Prop menuEnabled and wires ReaderIconButton.actionEnabled to it
  const rowStruct = findNodes(rowTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'SharedDownloadChapterRow')[0];
  assert.ok(rowStruct, 'SharedDownloadChapterRow struct must exist');
  const hasMenuEnabledProp = findNodes(rowStruct, node => ts.isPropertyDeclaration(node))
    .some(prop => prop.name?.getText() === 'menuEnabled');
  assert.equal(hasMenuEnabledProp, true, 'SharedDownloadChapterRow must declare menuEnabled @Prop');
  const iconButtons = etsComponents(rowStruct, 'ReaderIconButton');
  assert.equal(iconButtons.length, 1);
  const iconProps = iconButtons[0].arguments?.[0]?.getText() ?? '';
  assert.equal(iconProps.includes('actionEnabled: this.menuEnabled'), true);
  assert.equal(iconProps.includes('actionEnabled: true'), false);

  // 2. Follow the chapter menu's actual guard. Confirmation alone must not
  // grant a chapter action for a book whose current media is ineligible.
  const sceneChapterRows = etsComponents(sceneTree, 'SharedDownloadChapterRow');
  assert.equal(sceneChapterRows.length, 1);
  assert.equal(nodeProperties(sceneChapterRows[0].arguments[0]).menuEnabled, 'this.canManageChapters()');
  const guard = method(sceneTree, 'canManageChapters').body.statements;
  assert.equal(guard.length, 2);
  assert.ok(ts.isVariableStatement(guard[0]) && ts.isReturnStatement(guard[1]));
  const declarations = guard[0].declarationList.declarations;
  assert.equal(declarations.length, 1);
  assert.equal(declarations[0].initializer.getText(), 'this.detail()');
  const book = declarations[0].name.getText();
  const check = guard[1].expression;
  assert.ok(ts.isBinaryExpression(check) && check.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken);
  assert.ok(ts.isBinaryExpression(check.left) && check.left.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken);
  assert.equal(check.left.left.getText(), `${book} !== undefined`);
  assert.equal(check.left.right.getText(), `${book}.confirmed`);
  assert.equal(check.right.getText(), `canSelectDownloadBook(${book})`);

  // 3. ReaderRecoveryNotice is strictly reserved for coordinatorRecoveryNotice (no ReaderRecoveryGroup / no refresh ReaderRecoveryNotice)
  const recoveryNotices = etsComponents(sceneTree, 'ReaderRecoveryNotice');
  assert.equal(recoveryNotices.length, 1, 'SharedDownloadScene must render exactly one ReaderRecoveryNotice (coordinatorRecoveryNotice)');
  assert.equal(
    (recoveryNotices[0].arguments?.[0]?.getText() ?? '').includes('reader-download:recovery'),
    true,
  );
  assert.equal(etsComponents(sceneTree, 'ReaderRecoveryGroup').length, 0,
    'SharedDownloadScene must not group ordinary refresh notices inside ReaderRecoveryGroup');
  const boundedBody = method(sceneTree, 'hasBoundedRecovery').getText();
  assert.equal(boundedBody.includes('this.recovery.visible'), true);
  assert.equal(boundedBody.includes('hasAnyRefreshRecovery'), false,
    'boundedOverlayVisible must strictly track unconfirmed coordinator recovery');
  const standardPages = etsComponents(sceneTree, 'ReaderStandardPage');
  assert.equal(standardPages.length, 1);
  assert.equal(
    (standardPages[0].arguments?.[0]?.getText() ?? '').includes('boundedOverlayVisible: this.hasBoundedRecovery()'),
    true,
  );

  // 4. Ordinary cached refresh failures use ReaderTransientFeedback (with retry action) + local ReaderRecoveryAction retry entry
  const feedbackCalls = findNodes(sceneTree, node => ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.expression.getText() === 'this.transientFeedback' &&
    node.expression.name.text === 'show');
  assert.ok(feedbackCalls.length >= 1, 'SharedDownloadScene must publish cached refresh failures via this.transientFeedback.show');
  const publishMethodText = method(sceneTree, 'publishRefreshFeedback').getText();
  assert.ok(publishMethodText.includes('retryRefresh'), 'transient refresh feedback must wire retryRefresh action');
  assert.ok(publishMethodText.includes('retryDetailRefresh'), 'transient refresh feedback must wire retryDetailRefresh action');

  const disappearText = method(sceneTree, 'aboutToDisappear').getText();
  assert.ok(disappearText.includes('this.transientFeedback.reset()'),
    'SharedDownloadScene must reset transientFeedback on teardown');

  const retryActions = etsComponents(sceneTree, 'ReaderRecoveryAction');
  assert.equal(retryActions.length, 1, 'SharedDownloadScene must expose a local ReaderRecoveryAction retry slot for cached refresh failure');
  const retryOverlayText = method(sceneTree, 'refreshRetryOverlay').getText();
  assert.ok(retryOverlayText.includes('this.hasAnyRefreshRecovery()'));
  assert.ok(retryOverlayText.includes('stopPropagation'), 'ReaderRecoveryAction slot must stop touch propagation');

  // 5. Confirmation title reflects exact deleteBookCount when deleting books
  const titleText = method(sceneTree, 'confirmationTitle').getText();
  assert.ok(titleText.includes('this.deleteBookCount'), 'confirmationTitle must display exact deleteBookCount for book delete');
});

function etsFile(relative) {
  return readFileSync(resolve(REPO_ROOT, relative), 'utf8');
}

function interfaceMembers(ts, tree, name) {
  let declaration;
  const visit = (node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.getText() === name) declaration = node;
    ts.forEachChild(node, visit);
  };
  visit(tree);
  assert.ok(declaration, `missing interface ${name}`);
  const members = new Map();
  for (const member of declaration.members) {
    members.set(member.name.getText(), member.type?.getText() ?? '');
  }
  return members;
}

function objectLiteralKeys(ts, initializer) {
  assert.ok(initializer && ts.isObjectLiteralExpression(initializer), 'expected object literal initializer');
  const props = new Map();
  for (const prop of initializer.properties) {
    assert.ok(ts.isPropertyAssignment(prop), 'expected property assignment');
    props.set(prop.name.getText(), prop.initializer);
  }
  return props;
}

function hostAssembly(ts, tree) {
  let topBar;
  let quickHome;
  const visit = (node) => {
    if (ts.isPropertyDeclaration(node) && node.name.getText() === 'topBarView') topBar = node.initializer;
    if (ts.isPropertyDeclaration(node) && node.name.getText() === 'quickHome') quickHome = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(tree);
  assert.ok(topBar && quickHome, 'Host must assemble topBarView and quickHome');
  const quickHomeArgs = quickHome.arguments;
  assert.ok(quickHomeArgs.length === 1, 'quickHome must receive one environment object');
  return {
    topBar: objectLiteralKeys(ts, topBar),
    quickHome: objectLiteralKeys(ts, quickHomeArgs[0]),
  };
}

test('panel port interfaces expose only consumed read-only snapshots and Host wires every narrowed member', () => {
  const topBarPath = 'entry/src/main/ets/features/reading/ui/ReaderControlTopBar.ets';
  const quickHomePath = 'entry/src/main/ets/features/reading/ui/ReaderControlQuickHome.ets';
  const hostPath = 'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets';
  const topBarTree = parse(topBarPath);
  const quickHomeTree = parse(quickHomePath);
  const hostTree = parse(hostPath);

  const topBarView = interfaceMembers(ts, topBarTree, 'ReaderControlTopBarView');
  assert.deepEqual([...topBarView.keys()].sort(), [
    'buildLeading', 'buildTrailing', 'contentWidth', 'currentOwnerScope', 'directSheetVisible',
    'document', 'geometry', 'guardAction', 'onIntent', 'paint', 'popupMaterial', 'refreshDockPlacement',
    'reportBackdropRegions', 'runtimeMounted', 'scheme', 'shortHomeContentInput', 'syncProgressInput',
    'topBarAnimating', 'topBarOpacity', 'topBarPresented', 'topBarTranslateY', 'uiContext',
  ]);
  assert.equal(topBarView.get('geometry'), '() => ReaderControlGeometrySnapshot');
  assert.equal(topBarView.get('document'), '() => ReaderControlDocumentSnapshot');
  assert.equal(topBarView.get('contentWidth'), '() => number');
  for (const removed of ['facts', 'frame', 'visualSession', 'topBarBlurEnabled', 'layout']) {
    assert.equal(topBarView.has(removed), false, `TopBarView must not retain ${removed}`);
  }
  const topBarSource = etsFile(topBarPath);
  for (const removed of ['ReaderControlPanelFacts', 'ReaderControlMotionFrame', 'ReaderControlSessionState',
    'topBarBlurEnabled', 'visualSession', '.facts()', '.frame()']) {
    assert.equal(topBarSource.includes(removed), false, `TopBar must not reference ${removed}`);
  }

  const quickGeometry = interfaceMembers(ts, quickHomeTree, 'ReaderQuickHomeGeometry');
  assert.deepEqual([...quickGeometry.keys()].sort(), [
    'brightnessFrame', 'fontScale', 'frosted', 'reducedMotion', 'scheme', 'topBarVisible',
  ]);
  assert.equal(quickGeometry.get('topBarVisible'), '() => boolean');
  assert.equal(quickGeometry.get('brightnessFrame'), '() => ReaderQuickHomeBrightnessFrame');
  const quickReading = interfaceMembers(ts, quickHomeTree, 'ReaderQuickHomeReading');
  assert.deepEqual([...quickReading.keys()].sort(), ['brightness', 'directoryEntries', 'document']);
  assert.equal(quickReading.get('document'), '() => ReaderQuickHomeDocument');
  assert.equal(quickReading.get('directoryEntries'), '() => readonly ReaderQuickHomeDirectoryEntry[]');
  assert.deepEqual([...interfaceMembers(ts, quickHomeTree, 'ReaderQuickHomeDocument').keys()], [
    'progressPercent', 'chapterIndex', 'readableChapterPosition', 'totalChapters',
  ]);
  assert.deepEqual([...interfaceMembers(ts, quickHomeTree, 'ReaderQuickHomeDirectoryEntry').keys()], [
    'index', 'navigable',
  ]);
  assert.deepEqual([...interfaceMembers(ts, quickHomeTree, 'ReaderQuickHomeBrightnessFrame').keys()], [
    'height', 'opacity',
  ]);
  const quickHomeSource = etsFile(quickHomePath);
  for (const removed of ['ReaderControlDocumentSnapshot', 'LocalReadingTocEntry', 'ReaderControlMotionFrame',
    'ReaderControlLayoutSnapshot', '.geometry.layout()', '.geometry.frame()']) {
    assert.equal(quickHomeSource.includes(removed), false, `QuickHome must not reference ${removed}`);
  }

  const assembly = hostAssembly(ts, hostTree);
  assert.deepEqual([...assembly.topBar.keys()].sort(), [...topBarView.keys()].sort());
  for (const removed of ['facts', 'frame', 'visualSession', 'topBarBlurEnabled', 'layout']) {
    assert.equal(assembly.topBar.has(removed), false, `Host topBarView must not supply ${removed}`);
  }
  const quickEnvironment = interfaceMembers(ts, quickHomeTree, 'ReaderControlQuickHomeEnvironment');
  assert.deepEqual([...assembly.quickHome.keys()].sort(), [...quickEnvironment.keys()].sort());
  for (const section of ['geometry', 'reading', 'input', 'effects']) {
    const expected = interfaceMembers(ts, quickHomeTree,
      section === 'geometry' ? 'ReaderQuickHomeGeometry'
        : section === 'reading' ? 'ReaderQuickHomeReading'
          : section === 'input' ? 'ReaderQuickHomeInput' : 'ReaderQuickHomeEffects');
    const actual = objectLiteralKeys(ts, assembly.quickHome.get(section));
    assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), `Host quickHome.${section}`);
  }
  const hostSource = etsFile(hostPath);
  assert.match(hostSource, /geometry:\s*\(\):\s*ReaderControlGeometrySnapshot\s*=>\s*this\.currentFacts\(\)\.geometry/);
  assert.match(hostSource, /document:\s*\(\):\s*ReaderControlDocumentSnapshot\s*=>\s*this\.currentFacts\(\)\.document/);
  assert.match(hostSource, /contentWidth:\s*\(\):\s*number\s*=>\s*this\.geometry\.baseLayoutFrame\(\)\.content\.width/);
  assert.match(hostSource, /topBarVisible:\s*\(\):\s*boolean\s*=>\s*this\.currentFacts\(\)\.geometry\.layout\.topBarVisible/);
  assert.match(hostSource, /brightnessFrame:\s*\(\):\s*ReaderControlActorFrame\s*=>\s*this\.geometry\.baseLayoutFrame\(\)\.brightness/);
  assert.match(hostSource, /canStepChapter:\s*\(delta:\s*number\):\s*boolean\s*=>\s*this\.quickHome\.canStepChapter\(delta\)/);
  assert.match(quickHomeSource, /readerControlCanSeekProgress\(\s*this\.host\.reading\.document\(\),\s*this\.host\.reading\.directoryEntries\(\),?\s*\)/);
  assert.match(quickHomeSource, /readerControlCanStepChapter\(\s*this\.host\.reading\.document\(\),\s*this\.host\.reading\.directoryEntries\(\),\s*delta,?\s*\)/);
});

test('WP-3A Settings module consumes panel availableWidth rather than global window width', () => {
  const settingsTree = source('features/reading/ui/ReaderControlSettingsContent');
  const settingsSource = etsFile('entry/src/main/ets/features/reading/ui/ReaderControlSettingsContent.ets');
  assert.equal(settingsSource.includes('readerWindowMetrics'), false,
    'ReaderControlSettingsContent must not inspect global windowRect.width');

  const pageTurnCalls = findNodes(settingsTree, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'readerControlSettingsPageTurnStacked');
  const timeoutCalls = findNodes(settingsTree, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'readerControlSettingsTimeoutStacked');
  assert.equal(pageTurnCalls.length, 1);
  assert.equal(timeoutCalls.length, 1);
  assert.equal(pageTurnCalls[0].arguments[0]?.getText(), 'this.availableWidth');
  assert.equal(timeoutCalls[0].arguments[0]?.getText(), 'this.availableWidth');

  const moduleContentTree = source('features/reading/ui/ReaderControlPanelModuleContent');
  const settingsWrapper = findNodes(moduleContentTree, node =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'ReaderControlModuleSettings')[0];
  assert.ok(settingsWrapper, 'missing ReaderControlModuleSettings');
  const settingsInvoke = findNodes(settingsWrapper, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderControlSettingsContent')[0];
  assert.ok(settingsInvoke, 'missing ReaderControlSettingsContent invocation');
  const props = nodeProperties(settingsInvoke.arguments[0]);
  assert.equal(props.availableWidth, '$$.scene.geometry.width()');
  assert.equal(props.availableHeight, '$$.scene.geometry.height()');
});

test('R5-01 (ETS SDK AST): launch stage consumes capsule material, removes dead voiceOptions, resets generation, reconciles appearance, and guards TTS/AutoPage actor retirement', () => {
  const surfaceHostTree = source('features/reading/ui/ReaderReadingSurfaceHost');
  const launchInvoke = findNodes(surfaceHostTree, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderSessionLaunchStage')[0];
  assert.ok(launchInvoke, 'missing ReaderSessionLaunchStage invocation');
  const launchProps = nodeProperties(launchInvoke.arguments[0]);
  assert.equal(launchProps.material, 'this.view!.sessionLaunchMaterial()');
  assert.equal(launchProps.themeScheme, 'this.view!.scheme()');
  assert.equal(launchProps.sharpSource.includes('voiceOptions'), false);

  const launchStageTree = source('features/reading/ui/ReaderSessionLaunchStage');
  assert.equal(launchStageTree.getText().includes('voiceOptions'), false);

  const launchStageButtons = componentAttributes(method(launchStageTree, 'launchToggle'), 'Button');
  assert.equal(launchStageButtons.length, 1);
  assert.equal(launchStageButtons[0].attributes.has('enabled'), false,
    'ReaderSessionLaunchStage outer Button must not dim the flying capsule with enabled(false)');
  assert.equal(launchStageButtons[0].attributes.has('hitTestBehavior'), true);
  assert.equal(launchStageButtons[0].attributes.has('accessibilityLevel'), true);

  const sessionCapsuleTree = source('features/reading/ui/ReaderSessionCapsule');
  const sessionCapsuleButtons = componentAttributes(method(
    findNodes(sessionCapsuleTree, node =>
      node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderSessionCapsule')[0],
    'build'), 'Button');
  assert.equal(sessionCapsuleButtons.length, 1);
  assert.equal(sessionCapsuleButtons[0].attributes.has('enabled'), false,
    'ReaderSessionCapsule outer Button must not dim during page turns with enabled(false)');
  assert.equal(sessionCapsuleButtons[0].attributes.has('hitTestBehavior'), true);
  assert.equal(sessionCapsuleButtons[0].attributes.has('accessibilityLevel'), true);

  const returnTtsButtons = componentAttributes(method(surfaceHostTree, 'ttsReturnToPositionButton'), 'Button');
  assert.equal(returnTtsButtons.length, 1);
  assert.equal(returnTtsButtons[0].attributes.has('enabled'), false,
    'ttsReturnToPositionButton must not dim during page turns with enabled(false)');
  assert.equal(returnTtsButtons[0].attributes.has('hitTestBehavior'), true);
  assert.equal(returnTtsButtons[0].attributes.has('accessibilityLevel'), true);

  const panelSurfaceTree = source('features/reading/ui/ReaderControlPanelSurface');
  const panelClass = findNodes(panelSurfaceTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'ReaderControlPanelRuntimeHost')[0];
  assert.ok(panelClass, 'missing ReaderControlPanelRuntimeHost class');
  assert.match(method(panelClass, 'unmount').getText(), /this\.capturedLaunchGeneration\s*=\s*0;/);
  const sampleText = method(panelClass, 'onLaunchSampleChanged').getText();
  const genIdx = sampleText.indexOf('const generation =');
  assert.ok(genIdx > 0, 'missing const generation declaration in onLaunchSampleChanged');
  assert.match(sampleText.slice(0, genIdx), /if \(sample === undefined\)[\s\S]*this\.capturedLaunchGeneration\s*=\s*0;/);

  const prefsTree = source('features/reading/ui/ReaderViewportAndPrefsController');
  const prefsClass = findNodes(prefsTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'ReaderViewportAndPrefsController')[0];
  assert.ok(prefsClass, 'missing ReaderViewportAndPrefsController class');
  assert.match(method(prefsClass, 'admitAppearanceSnapshot').getText(), /this\.effects\.reconcileLaunchLayout\?\.\(\);/);

  const ttsTree = source('features/reading/ui/ReaderControlTtsContent');
  const ttsStruct = findNodes(ttsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlTtsContent')[0];
  assert.ok(ttsStruct, 'missing ReaderControlTtsContent struct');
  const ttsWatches = findNodes(ttsTree, node =>
    ts.isPropertyDeclaration(node) && node.getText().includes('readerWindowMetricsRevision') &&
    node.getText().includes("Watch('updateActor')"));
  assert.equal(ttsWatches.length, 1, 'ReaderControlTtsContent.ets must have exactly one readerWindowMetricsRevision @Watch(updateActor) binding');
  assert.equal(ttsStruct.getText().includes('readerWindowMetricsRevision'), true);
  assert.match(method(ttsStruct, 'updateActor').getText(), /this\.actorMetricsRevision !== this\.metricsRevision\)\s*return;/);
  assert.match(method(ttsStruct, 'updateActor').getText(), /this\.mountedActorId\s*=\s*readerSessionMorphActorId\(kind\);/);
  const playbackText = method(ttsStruct, 'playback').getText();
  assert.match(playbackText, /toggleAccessibleLabel:\s*this\.visualState\(\)\.status === 'playing'/);
  assert.match(playbackText, /this\.active\(this\.visualState\(\)\)/);
  assert.match(method(ttsStruct, 'transportAvailable').getText(), /const state = this\.visualState\(\);/);
  const ttsRetireText = method(ttsStruct, 'retireMountedActorIfDetached').getText();
  assert.match(ttsRetireText, /this\.moreSheetMode/);
  assert.match(ttsRetireText, /!this\.sourceDetached/);
  assert.match(ttsRetireText, /this\.sourceTransferGeneration <= 0/);
  assert.match(ttsRetireText, /this\.mountedActorId\.length === 0/);
  assert.match(ttsRetireText, /this\.retiredActorGeneration === this\.sourceTransferGeneration/);
  assert.match(method(ttsStruct, 'aboutToDisappear').getText(), /this\.retireMountedActorIfDetached\(\);/);
  const ttsPlaybackCol = componentAttributes(method(ttsStruct, 'morphActorPlayback'), 'Column')[0];
  assert.match(ttsPlaybackCol.attributes.get('onAppear')?.getText() ?? '', /this\.mountedActorId\s*=/);
  assert.match(ttsPlaybackCol.attributes.get('onDisAppear')?.getText() ?? '', /this\.retireMountedActorIfDetached\(\);/);

  const autoIslandTree = source('features/reading/ui/ReaderControlAutoPageIslandSection');
  const autoIslandStruct = findNodes(autoIslandTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlAutoPageIslandSection')[0];
  assert.ok(autoIslandStruct, 'missing ReaderControlAutoPageIslandSection struct');
  const autoRetireText = method(autoIslandStruct, 'retireMountedActorIfDetached').getText();
  assert.match(autoRetireText, /!this\.sourceDetached/);
  assert.match(autoRetireText, /this\.sourceTransferGeneration <= 0/);
  assert.match(autoRetireText, /this\.mountedActorId\.length === 0/);
  assert.match(autoRetireText, /this\.retiredActorGeneration === this\.sourceTransferGeneration/);
  assert.match(method(autoIslandStruct, 'aboutToDisappear').getText(), /this\.retireMountedActorIfDetached\(\);/);
  const autoPlaybackStack = componentAttributes(method(autoIslandStruct, 'islandPlayback'), 'Stack')[0];
  assert.match(autoPlaybackStack.attributes.get('onAppear')?.getText() ?? '', /this\.mountedActorId\s*=\s*this\.actorIdValue/);
  assert.match(autoPlaybackStack.attributes.get('onAreaChange')?.getText() ?? '', /this\.mountedActorId\s*=\s*this\.actorIdValue/);
  assert.match(autoPlaybackStack.attributes.get('onDisAppear')?.getText() ?? '', /this\.retireMountedActorIfDetached\(\);/);
});

test('R5-04/05 (ETS SDK AST): native direct sheet watches scheme/prefs and resets cached bounds, classic direct Dock hosts safe-area toast, unverified origin hides current recovery blocker immediately, and tree binds pendingNodeId to chapterIndex', () => {
  const panelHostTree = source('features/reading/ui/ReaderControlPanelHost');
  const panelHostStruct = findNodes(panelHostTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlPanel')[0];
  assert.ok(panelHostStruct, 'missing ReaderControlPanel struct');
  for (const key of ['readerAppScheme', 'readerSystemScheme', 'readerNavigationAppearancePreferences']) {
    const prop = findNodes(panelHostStruct, node =>
      ts.isPropertyDeclaration(node) && node.getText().includes(`@StorageProp('${key}')`))[0];
    assert.ok(prop, `missing @StorageProp('${key}') in ReaderControlPanel`);
    assert.ok(prop.getText().includes("@Watch('syncNativeDirectSheetMount')"),
      `${key} must watch syncNativeDirectSheetMount`);
  }
  const nativeSheetText = method(panelHostStruct, 'NativeDirectSheet').getText();
  assert.ok(nativeSheetText.includes('this.nativeDirectSheetBodyWidth = 0'), 'must reset cached native sheet width on close complete');
  assert.ok(nativeSheetText.includes('this.nativeDirectSheetBodyHeight = 0'), 'must reset cached native sheet height on close complete');
  assert.ok(method(panelHostStruct, 'usesNativeDirectSheet').getText().includes('return true;'),
    'direct sheets must route exclusively through shared ReaderBottomSheet');
  assert.ok(method(panelHostStruct, 'NativeDirectSheet').getText().includes('this.moreSheetBudget().surfaceWidth'),
    'direct sheets must share moreSheetBudget().surfaceWidth on expanded windows');
  const dockToastCalls = findNodes(method(panelHostStruct, 'Dock'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderTransientToast');
  assert.equal(dockToastCalls.length, 1, 'classic direct Dock must mount exactly one ReaderTransientToast');
  const dockToastProps = nodeProperties(dockToastCalls[0].arguments[0]);
  assert.ok('bottomOffset' in dockToastProps,
    'classic direct Dock ReaderTransientToast must supply safe-area bottomOffset');
  assert.equal(method(panelHostStruct, 'classicDirectSheetToastBottomOffset').getText().includes('readerBottomSheetBottomPadding'), true);

  const opsTree = source('features/reading/ui/ReaderControlDirectoryOperationsHost');
  const opsClass = findNodes(opsTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'ReaderControlDirectoryOperationsHost')[0];
  assert.ok(opsClass, 'missing ReaderControlDirectoryOperationsHost class');
  const showFailureText = method(opsClass, 'showFailure').getText();
  const unverifiedIdx = showFailureText.indexOf('if (!originVerified)');
  assert.ok(unverifiedIdx > 0, 'missing if (!originVerified) branch in showFailure');
  const unverifiedBranch = showFailureText.slice(unverifiedIdx);
  assert.ok(unverifiedBranch.includes('ticket.controlOpenRevision === this.view.openRevision()'),
    'unverified-origin hide must check controlOpenRevision ownership');
  assert.ok(unverifiedBranch.includes('this.actions.hideControlForRecovery()'),
    'unverified-origin hide must call non-waiting hideControlForRecovery, not commit-oriented closeControl');

  const navTree = source('features/reading/ui/ReaderDirectoryNavigationSurface');
  const navStruct = findNodes(navTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderDirectoryNavigationSurface')[0];
  assert.ok(navStruct, 'missing ReaderDirectoryNavigationSurface struct');
  const pendingProp = findNodes(navStruct, node =>
    ts.isPropertyDeclaration(node) && node.name?.text === 'pendingChapterIndex')[0];
  assert.ok(pendingProp.getText().includes("@Watch('onPendingChapterChanged')"));
  const pendingChangedText = method(navStruct, 'onPendingChapterChanged').getText();
  assert.ok(pendingChangedText.includes('this.pendingChapterIndex !== this.pendingNodeChapterIndex'),
    'direct chapter jump without -1 must clear stale pendingNodeId');
  const resolvingText = method(navStruct, 'isResolvingNode').getText();
  assert.ok(resolvingText.includes('this.pendingNodeChapterIndex !== node.chapterIndex'));
  assert.ok(resolvingText.includes('this.pendingNodeId === node.nodeId'));
  assert.ok(method(navStruct, 'useTarget').getText().includes('this.pendingNodeChapterIndex = node.chapterIndex'));
  assert.ok(method(navStruct, 'useTarget').getText().includes('this.clearPendingNode()'));
  assert.ok(method(navStruct, 'retireSelection').getText().includes('this.clearPendingNode()'));
  assert.ok(method(navStruct, 'textRow').getText().includes('this.isResolvingNode(node)'));
});

test('R5-06/07: AppRouteJourneyBindings wires isDetailDirectoryRoute and fullscreen SourceSwitchProgress uses stable topInset', () => {
  const bindingsTree = source('app/composition/AppRouteJourneyBindings');
  const bindingsClass = findNodes(bindingsTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'AppRouteJourneyBindings')[0];
  assert.ok(bindingsClass, 'missing AppRouteJourneyBindings class');
  const overlayHostMethod = method(bindingsClass, 'overlayDialogHost');
  const returnedObj = findNodes(overlayHostMethod, node => ts.isObjectLiteralExpression(node))[0];
  assert.ok(returnedObj, 'overlayDialogHost must return an object literal');
  const props = nodeProperties(returnedObj);
  assert.equal(props['isDetailDirectoryRoute'], '(): boolean => this.isDetailDirectoryRoute()',
    'overlayDialogHost must wire isDetailDirectoryRoute to this.isDetailDirectoryRoute()');
  const isDetailDirText = method(bindingsClass, 'isDetailDirectoryRoute').getText();
  assert.ok(isDetailDirText.includes("this.route === 'directory'") &&
    isDetailDirText.includes("this.directoryReturnTarget === 'detail'"),
    'isDetailDirectoryRoute must require both directory route and detail return target');

  const surfaceTree = source('features/reading/ui/ReaderReadingSurfaceHost');
  const progressCalls = findNodes(surfaceTree, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'SourceSwitchProgress');
  assert.equal(progressCalls.length, 1, 'expected one fullscreen SourceSwitchProgress in ReaderReadingSurfaceHost');
  const progressArgs = nodeProperties(progressCalls[0].arguments[0]);
  assert.equal(progressArgs['active'], 'this.windowChromeActive',
    'fullscreen SourceSwitchProgress must preserve active: this.windowChromeActive');
  assert.ok(progressArgs['topInset']?.startsWith('readerStableInteractiveSafeTop('),
    'fullscreen SourceSwitchProgress must align topInset with SourceSwitchPanel using readerStableInteractiveSafeTop');
});

test('R5-10: SourceJourneySurface keeps raw write barriers while allowing pane openers during in-flight toggle confirmation', () => {
  const tree = source('features/source/ui/SourceJourneySurface');
  const surface = findNodes(tree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'SourceJourneySurface')[0];
  assert.ok(surface, 'missing SourceJourneySurface struct');
  const helperText = method(surface, 'awaitingToggleConfirmation').getText();
  assert.ok(helperText.includes('snapshot.original?.blocked === true') &&
    helperText.includes('!sourceToggleNeedsRecovery(snapshot.original, this.pendingSourceIds)'));
  const footerText = method(surface, 'footerState').getText();
  assert.ok(footerText.includes('blocked: snapshot.original?.blocked === true'),
    'footerState must keep raw blocked for write actions');
  assert.ok(footerText.includes('awaitingToggleConfirmation: this.awaitingToggleConfirmation(snapshot)'),
    'footerState must expose awaitingToggleConfirmation for import/create openers');
  const rowText = method(surface, 'rowActionState').getText();
  assert.ok(rowText.includes('const blocked = snapshot.original?.blocked === true;') &&
    rowText.includes('awaitingToggleConfirmation: this.awaitingToggleConfirmation(snapshot)'));
});

test('R5-12/13: SharedDownloadScene unifies icon header action, pins select-all mutation, and gates dock pause/delete on primaryActionBusy', () => {
  const tree = source('features/downloads/ui/SharedDownloadScene');
  const scene = findNodes(tree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'SharedDownloadScene')[0];
  assert.ok(scene, 'missing SharedDownloadScene struct');

  const trailingMethod = method(scene, 'headerTrailing');
  assert.equal(findNodes(trailingMethod, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderButton').length, 0,
  'headerTrailing must use icon actions for both idle and selecting states');
  const groups = findNodes(trailingMethod, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderSecondaryActionGroup');
  assert.equal(groups.length, 1);
  const groupProps = nodeProperties(groups[0].arguments[0]);
  assert.equal(groupProps['actions'], 'this.headerActions()');
  assert.equal(groupProps['widthLimit'], '44');
  assert.equal(groupProps['nativeTitle'], 'false');
  assert.equal(groupProps['active'], 'this.active && !this.covered && this.sheet.length === 0');

  const pageHeader = method(scene, 'pageHeader');
  const backBars = findNodes(pageHeader, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'PageBackBar');
  assert.equal(backBars.length, 1);
  assert.equal(nodeProperties(backBars[0].arguments[0])['trailingWidthVp'], '44');

  const headerActions = method(scene, 'headerActions');
  const actionObjects = findNodes(headerActions, node => ts.isObjectLiteralExpression(node));
  const selectAllObj = actionObjects.find(obj =>
    obj.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText() === 'id' &&
      p.initializer.getText() === "'reader-download:select-all'"));
  assert.ok(selectAllObj, 'missing reader-download:select-all action object');
  const selectOnActionProp = selectAllObj.properties.find(p =>
    ts.isPropertyAssignment(p) && p.name.getText() === 'onAction');
  assert.ok(selectOnActionProp && ts.isArrowFunction(selectOnActionProp.initializer));
  const selectStmts = selectOnActionProp.initializer.body.statements;
  assert.equal(selectStmts.length, 1);
  assert.ok(ts.isIfStatement(selectStmts[0]));
  assert.equal(selectStmts[0].expression.getText(), 'this.current() && this.selecting');
  assert.ok(ts.isExpressionStatement(selectStmts[0].thenStatement));
  assert.equal(selectStmts[0].thenStatement.expression.getText(), 'this.toggleSelectAllBooks()',
    'select-all onAction must invoke toggleSelectAllBooks() directly rather than a query or no-op');

  const toggleStmts = method(scene, 'toggleSelectAllBooks').body.statements;
  assert.equal(toggleStmts.length, 9, 'toggleSelectAllBooks must keep exact guarded flow with no extra early return');
  assert.equal(toggleStmts[0].getText(), 'if (!this.current()) return;');
  assert.equal(toggleStmts[1].getText(), 'const keys = this.visibleSelectableBookKeys();');
  assert.equal(toggleStmts[2].getText(), 'if (keys.length === 0) return;');
  assert.equal(toggleStmts[3].getText(), 'const next = toggleVisibleSelectAllBookKeys(keys, this.selectedBooks);');
  assert.equal(toggleStmts[8].getText(), 'this.selectedBooks = next;');

  assert.equal(method(scene, 'dockPauseEnabled').body.statements[0].getText(),
    'return !this.primaryActionBusy && this.actionCapabilities().canPause;');
  assert.equal(method(scene, 'dockDeleteEnabled').body.statements[0].getText(),
    'return !this.primaryActionBusy && this.visibleSelectedBookCount() > 0 && this.actionCapabilities().canDelete;');
  const delStmts = method(scene, 'requestSelectedBooksDelete').body.statements;
  assert.equal(delStmts[0].getText(), 'if (!this.current() || (this.listSelecting() && this.primaryActionBusy)) return;',
    'non-selecting actions sheet delete must not be silently blocked by exited dock primaryActionBusy');

  const performStmts = method(scene, 'performDockAction').body.statements;
  assert.equal(performStmts.length, 6, 'performDockAction must keep exact guarded busy lifecycle');
  assert.equal(performStmts[0].getText(), 'if (!this.current() || !this.listSelecting()) return;');
  assert.equal(performStmts[1].getText(), "const enabled = action === 'pause' ? this.dockPauseEnabled() : this.dockPrimaryEnabled(action);");
  assert.equal(performStmts[2].getText(), 'if (!enabled) return;');
  assert.equal(performStmts[3].getText(), 'const identity = this.identity;');
  assert.equal(performStmts[4].getText(), 'this.primaryActionBusy = true;');
  const tryStmt = performStmts[5];
  assert.ok(ts.isTryStatement(tryStmt) && tryStmt.finallyBlock, 'performDockAction must reset primaryActionBusy in finally');
  assert.deepEqual(tryStmt.tryBlock.statements.map(s => s.getText()),
    ["await this.dispatchAction(action, action !== 'pause');"]);
  assert.deepEqual(tryStmt.finallyBlock.statements.map(s => s.getText()),
    ['if (this.mounted && this.identity === identity) this.primaryActionBusy = false;']);

  const dockButtons = findNodes(method(scene, 'selectionDockContent'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderButton');
  const pauseObj = dockButtons.find(b =>
    nodeProperties(b.arguments[0])['focusId'] === "'reader-download:dock-pause'").arguments[0];
  const pauseProps = nodeProperties(pauseObj);
  assert.equal(pauseProps['actionEnabled'], 'this.dockPauseEnabled()');
  const pauseAction = pauseObj.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText() === 'onAction');
  assert.ok(pauseAction && ts.isArrowFunction(pauseAction.initializer));
  assert.deepEqual(pauseAction.initializer.body.statements.map(s => s.getText()),
    ["void this.performDockAction('pause');"]);
  const deleteObj = dockButtons.find(b =>
    nodeProperties(b.arguments[0])['focusId'] === "'reader-download:dock-delete'").arguments[0];
  const deleteProps = nodeProperties(deleteObj);
  assert.equal(deleteProps['actionEnabled'], 'this.dockDeleteEnabled()');
  const deleteAction = deleteObj.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText() === 'onAction');
  assert.ok(deleteAction && ts.isArrowFunction(deleteAction.initializer));
  assert.deepEqual(deleteAction.initializer.body.statements.map(s => s.getText()),
    ['this.requestSelectedBooksDelete();']);
});

test('R5-FB3: async write dialogs block dismiss/cancel/Back during busy and importing states', () => {
  const dialogsTree = source('features/bookshelf/ui/BookshelfDialogs');
  const groupCard = findNodes(dialogsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'BookshelfGroupDialogCard')[0];
  assert.ok(groupCard, 'missing BookshelfGroupDialogCard');
  assert.equal(method(groupCard, 'canClose').body.statements[0].getText(),
    'return this.current() && !this.presentation.assigning && !this.presentation.snapshot.busy;');

  const presTree = source('features/bookshelf/presentation/BookshelfPresentations');
  const groupPres = findNodes(presTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'BookshelfManagementPresentation')[0];
  assert.ok(groupPres, 'missing BookshelfManagementPresentation');
  assert.ok(method(groupPres, 'back').getText().includes('!this.assigning && !this.snapshot.busy'));
  assert.ok(method(groupPres, 'dismiss').getText().includes('!this.assigning && !this.snapshot.busy'));

  const mutPres = findNodes(presTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'BookshelfMutationPresentation')[0];
  assert.ok(mutPres, 'missing BookshelfMutationPresentation');
  assert.ok(method(mutPres, 'closeImportOnRouteExit').getText().includes('closeImportOnRouteExit('));
  assert.ok(!method(mutPres, 'closeImport').getText().includes('forceOnRouteExit'));

  const indexTree = source('pages/Index');
  assert.ok(method(findNodes(indexTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'Index')[0], 'publishNavigation')
    .getText().includes('this.shelfMutations.closeImportOnRouteExit()'));

  const srcTree = source('features/source/ui/SourceJourneySurface');
  const surface = findNodes(srcTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'SourceJourneySurface')[0];
  for (const name of ['closeDeleteConfirm', 'closeGroupEditor', 'closeQuickGroupCreate']) {
    assert.equal(method(surface, name).body.statements[0].getText(), 'if (this.busy) return;', name);
  }
  assert.equal(method(surface, 'closeLogin').body.statements[0].getText(),
    'if (this.busy || this.login?.submitting === true) return;');
  assert.ok(method(surface, 'deleteAction').getText().includes("if (action === 'cancel' && this.busy) return;"));
  for (const name of ['groupEditDialogBody', 'quickGroupDialogBody']) {
    assert.ok(method(surface, name).getText().includes('.enabled(!this.busy)'), `${name} TextInput must disable while busy`);
  }
  for (const name of ['groupEditDialog', 'quickGroupDialog', 'deleteConfirmDialog']) {
    const cancelNews = findNodes(method(surface, name), node =>
      ts.isNewExpression(node) && node.expression.getText() === 'DialogActionView' &&
      node.arguments[0]?.getText() === "'cancel'");
    assert.equal(cancelNews.length, 1, `${name} cancel action`);
    assert.equal(cancelNews[0].arguments[3]?.getText(), '!this.busy', `${name} cancel must be disabled while busy`);
  }
  const hosts = findNodes(surface, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderDialogHost');
  for (const subject of ["'source-filter-group-create'", "'source-group-edit'", "'source-delete'"]) {
    const host = hosts.find(h => nodeProperties(h.arguments[0])['transitionSubject'] === subject);
    assert.ok(host, `missing ReaderDialogHost for ${subject}`);
    assert.equal(nodeProperties(host.arguments[0])['dismissible'], '!this.busy', `${subject} dismissible`);
  }

  const rulesTree = source('features/settings/ui/RulesManagementPage');
  const rulesPage = findNodes(rulesTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'RulesManagementPage')[0];
  const rulesHost = findNodes(rulesPage, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderDialogHost')[0];
  assert.ok(rulesHost, 'missing ReaderDialogHost in RulesManagementPage');
  assert.equal(nodeProperties(rulesHost.arguments[0])['dismissible'], '!this.snapshot.busy && !this.submitting');
  assert.ok(method(rulesPage, 'closeDialog').body.statements[0].getText().includes('this.snapshot.busy || this.submitting'));
  assert.ok(method(rulesPage, 'consumeTemporaryBack').getText().includes('this.snapshot.busy || this.submitting'));
  const previewStruct = findNodes(rulesTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'RulesPreviewDialog')[0];
  const previewSurface = findNodes(previewStruct, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderDialogSurface')[0];
  assert.equal(nodeProperties(previewSurface.arguments[0])['closeEnabled'], '!this.busy');
  const previewCancel = findNodes(previewStruct, node =>
    ts.isNewExpression(node) && node.expression.getText() === 'DialogActionView' &&
    node.arguments[0]?.getText() === "'cancel'")[0];
  assert.equal(previewCancel.arguments[3]?.getText(), '!this.busy');
  const previewToggle = findNodes(previewStruct, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderToggle')[0];
  assert.equal(nodeProperties(previewToggle.arguments[0])['actionEnabled'], '!this.busy');
  const previewCall = findNodes(method(rulesPage, 'dialog'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'RulesPreviewDialog')[0];
  assert.equal(nodeProperties(previewCall.arguments[0])['busy'], 'this.snapshot.busy || this.submitting');

  const ttsTree = source('features/reading/ui/ReaderControlTtsContent');
  const ttsStruct = findNodes(ttsTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'ReaderControlTtsContent')[0];
  assert.equal(method(ttsStruct, 'closeEditor').body.statements[0].getText(), "if (this.field === '') return;",
    'closeEditor must stay unblocked for chooseEngine completion and lifecycle teardown');
  assert.equal(method(ttsStruct, 'dismissEditor').body.statements[0].getText(), 'if (this.busy) return;');
  assert.ok(method(ttsStruct, 'config').getText().includes('else this.dismissEditor();'));
});

test('R5-FB5: rules rejections, subscription editor, and group sheet isolate error domains', () => {
  const gwTree = parse('entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
  const ownerClass = findNodes(gwTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'RulesMutationOwner')[0];
  const throws = findNodes(ownerClass, node =>
    ts.isNewExpression(node) && node.expression.getText() === 'RulesMutationError');
  const coreRejectThrows = throws.filter(node => node.arguments?.[2]?.getText() === 'true');
  assert.equal(coreRejectThrows.length, 1, 'only !receipt.applied rejection may construct coreRejected RulesMutationError');
  const failBody = method(ownerClass, 'fail').body.getText();
  assert.ok(failBody.includes("error.coreRejected && this.state.confirmation !== 'unknown'"),
    'fail() must preserve coreRejected only when confirmation is not unknown');

  const presTree = source('features/settings/presentation/RulesManagementPresentation');
  const presClass = findNodes(presTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'RulesManagementPresentation')[0];
  const performText = method(presClass, 'perform').body.getText();
  const defDecl = findNodes(method(presClass, 'perform'), node =>
    ts.isVariableDeclaration(node) && node.name.getText() === 'definiteRejection')[0];
  assert.equal(defDecl?.initializer?.getText(),
    'error instanceof RulesMutationError && error.coreRejected && !error.writeUncertain && !mutation.blocked');
  assert.ok(performText.includes('failed: preserveRecovery || !keepLocal,'),
    'perform() must keep failed: true when preserveRecovery holds baselinePending/refreshFailed');
  assert.ok(!performText.includes('options.validationPreview ?? this.snapshot.preview'),
    'dead ?? this.snapshot.preview fallback must stay removed');

  const subTree = source('features/source/presentation/SourceSubscriptionsPresentation');
  const subClass = findNodes(subTree, node =>
    ts.isClassDeclaration(node) && node.name?.text === 'SourceSubscriptionsPresentation')[0];
  assert.ok(subClass, 'missing SourceSubscriptionsPresentation');
  const saveMethod = method(subClass, 'saveEditor');
  const saveCalls = findNodes(saveMethod, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'orchestrator.saveSubscriptionWithOutcome');
  assert.equal(saveCalls.length, 1, 'saveEditor must call orchestrator.saveSubscriptionWithOutcome');
  assert.ok(!saveMethod.getText().includes('orchestrator.current().statusMessage'),
    'saveEditor must not read stale shared orchestrator.current().statusMessage');
  const blockedWrites = findNodes(saveMethod, node =>
    ts.isBinaryExpression(node) && node.left.getText() === 'this.editorBlocked');
  assert.ok(blockedWrites.some(node => node.right.getText() === 'outcome.blocked === true'));

  const srcTree = source('features/source/ui/SourceJourneySurface');
  const surface = findNodes(srcTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'SourceJourneySurface')[0];
  const subDialog = method(surface, 'subscriptionDialog');
  const saveAction = findNodes(subDialog, node =>
    ts.isNewExpression(node) && node.expression.getText() === 'DialogActionView' &&
    node.arguments[0]?.getText() === "'save'")[0];
  const saveEnabledText = saveAction?.arguments[3]?.getText() ?? '';
  assert.ok(saveEnabledText.includes('!this.subscriptions.editorBlocked') &&
    saveEnabledText.includes('this.snapshot().original?.blocked !== true'),
  'subscriptionDialog Save must stay disabled during unknown write outcomes');

  const subBodyIfs = findNodes(method(surface, 'subscriptionDialogBody'), ts.isIfStatement);
  assert.ok(subBodyIfs.some(node =>
    node.expression.getText() ===
      'this.subscriptions.editorBlocked || sourceToggleNeedsRecovery(this.snapshot().original, this.pendingSourceIds)'),
  'subscriptionDialogBody must gate recovery banner on sourceToggleNeedsRecovery rather than raw original?.blocked');
  assert.ok(subBodyIfs.some(node =>
    node.expression.getText() === 'this.awaitingToggleConfirmation(this.snapshot())'),
  'subscriptionDialogBody must show in-flight toggle notice instead of false recovery error');

  const bannerIfs = findNodes(method(surface, 'groupSheetBannerMessage'), ts.isIfStatement);
  assert.ok(bannerIfs.some(node =>
    node.expression.getText() === 'sourceToggleNeedsRecovery(this.snapshot().original, this.pendingSourceIds)'),
  'groupSheetBannerMessage must gate recovery banner on sourceToggleNeedsRecovery rather than raw original?.blocked');
  assert.ok(!method(surface, 'groupSheetBannerMessage').getText().includes('original?.blocked'),
    'groupSheetBannerMessage must not check raw original?.blocked during in-flight toggles');

  for (const name of ['saveEditingGroup', 'saveQuickGroupCreate']) {
    assert.equal(method(surface, name).body.statements[0].getText(), 'if (this.busy) return;',
      `${name} must guard against busy re-entry`);
  }
  for (const name of ['groupEditDialog', 'quickGroupDialog']) {
    const dialogSurface = findNodes(method(surface, name), node =>
      (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
      node.expression.getText() === 'ReaderDialogSurface')[0];
    const onActionProp = dialogSurface?.arguments[0]?.properties?.find(p =>
      ts.isPropertyAssignment(p) && p.name.getText() === 'onAction');
    assert.equal(onActionProp?.initializer?.body?.statements?.[0]?.getText(), 'if (this.busy) return;',
      `${name} onAction must guard against busy re-entry`);
  }

  const sheetBody = method(surface, 'groupSelectorSheetBody');
  assert.ok(!sheetBody.getText().includes('this.pageMessage()'),
    'groupSelectorSheetBody must not leak unrelated global pageMessage');
  assert.ok(findNodes(sheetBody, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.groupSheetBannerMessage').length >= 1,
  'groupSelectorSheetBody must render groupSheetBannerMessage');
  assert.ok(findNodes(sheetBody, node =>
    ts.isCallExpression(node) &&
    node.expression.getText() === 'this.groupFilterSheetLayout' &&
    node.arguments[0]?.getText() === 'this.groupSheetBannerMessage().length > 0').length === 1,
  'groupSelectorSheetBody must reserve banner height in groupFilterSheetLayout');

  const subPane = findNodes(srcTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'SourceSubscriptionsPane')[0];
  const subPaneButtons = findNodes(subPane, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'SourceActionButton');
  for (const label of ["'编辑'", "'新建订阅'"]) {
    const match = subPaneButtons.find(node => nodeProperties(node.arguments[0])['label'] === label);
    assert.equal(nodeProperties(match?.arguments[0])['actionEnabled'], '!this.blocked',
      `SourceSubscriptionsPane ${label} must gate on !this.blocked`);
  }
});

test('R5-09: bookshelf group sheet and local recovery dialog bind scoped editingHost scroll visibility', () => {
  const shelfTree = source('features/bookshelf/ui/BookshelfDialogs');
  const groupCard = findNodes(shelfTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'BookshelfGroupDialogCard')[0];
  assert.ok(groupCard, 'missing BookshelfGroupDialogCard');
  const [groupSheet] = findNodes(method(groupCard, 'build'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderBottomSheet');
  assert.equal(nodeProperties(groupSheet.arguments[0])['scrollable'], 'false',
    'group sheet must delegate scrolling to its inner List');
  const fields = findNodes(groupCard, node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderFormField');
  assert.equal(fields.length, 4, 'expected 4 group form fields');
  for (const field of fields) {
    assert.equal(nodeProperties(field.arguments[0])['editingHost'], 'this.editingHost',
      'every group form field must bind editingHost');
  }
  const groupBody = method(groupCard, 'dialogBody');
  const [groupList] = componentAttributes(groupBody, 'List');
  assert.equal(nodeProperties(groupList.component.arguments[0])['scroller'], 'this.listScroller');
  assert.equal(groupList.attributes.get('id')?.getText(), "this.editingScroll.idFor('group-list')");
  assert.equal(groupList.attributes.get('onAppear')?.getText(),
    "(): void => this.editingScroll.mount(this.getUIContext(), this.editingHost, this.listScroller, (): number => 0, 'group-list')");
  assert.equal(groupList.attributes.get('onDisAppear')?.getText(),
    "(): void => this.editingScroll.unmount('group-list')");
  const onArea = groupList.attributes.get('onAreaChange');
  assert.ok(onArea && findNodes(onArea, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'readerEditableLocalAreaChanged').length === 1,
  'List onAreaChange must filter via readerEditableLocalAreaChanged');
  assert.ok(onArea && findNodes(onArea, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.editingHost.refresh').length === 1);

  const recoveryTree = source('features/bookshelf/ui/LocalRecoveryPanel');
  const recoveryStruct = findNodes(recoveryTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'LocalRecoveryPanel')[0];
  assert.ok(recoveryStruct, 'missing LocalRecoveryPanel');
  const runningProp = findNodes(recoveryStruct, node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'running')[0];
  assert.ok(runningProp?.modifiers?.some(m => m.getText() === '@State'),
    'running must be @State so modal dismissible and Cancel stay reactive');
  const dismissGuard = method(recoveryStruct, 'dismissAction').body.statements[0];
  assert.ok(dismissGuard.getText().includes('this.running'),
    'dismissAction must refuse dismissal while running');
  const cancelAction = findNodes(method(recoveryStruct, 'dialogSurface'), node =>
    ts.isNewExpression(node) && node.expression.getText() === 'DialogActionView' &&
    node.arguments[0]?.getText() === "'cancel'")[0];
  assert.equal(cancelAction.arguments[3]?.getText(), '!this.running');

  const modalHost = findNodes(method(recoveryStruct, 'modal'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderDialogHost')[0];
  const hostProps = nodeProperties(modalHost.arguments[0]);
  assert.equal(hostProps['dismissible'], '!this.running');
  assert.equal(hostProps['scroller'], 'this.dialogScroller');
  assert.equal(hostProps['viewportNativeId'], "this.dialogEditingScroll.idFor('modal')");
  assert.equal(hostProps['onScrollAppeared'],
    "(): void => this.dialogEditingScroll.mount(this.getUIContext(), this.dialogEditing, this.dialogScroller, (): number => 0, 'modal')");
  assert.equal(hostProps['onScrollDisappeared'], "(): void => this.dialogEditingScroll.unmount('modal')");
  assert.equal(hostProps['onScrollChanged'], '(): void => this.dialogEditing.refresh()');

  const [inlineCredCall] = findNodes(method(recoveryStruct, 'actions'), node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.primaryCredentialField');
  assert.equal(nodeProperties(inlineCredCall.arguments[0])['editingHost'], 'this.editingHost',
    'inline credential field must bind page editingHost statically');
  const [modalCredCall] = findNodes(method(recoveryStruct, 'dialogBody'), node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.primaryCredentialField');
  assert.equal(nodeProperties(modalCredCall.arguments[0])['editingHost'], 'this.dialogEditing',
    'modal credential field must bind dialogEditing statically');
  const [primaryField] = findNodes(method(recoveryStruct, 'primaryCredentialField'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderFormField');
  assert.equal(nodeProperties(primaryField.arguments[0])['editingHost'], '$$.editingHost');
  const [repeatField] = findNodes(method(recoveryStruct, 'repeatCredentialField'), node =>
    (node.kind === ts.SyntaxKind.EtsComponentExpression || ts.isCallExpression(node)) &&
    node.expression.getText() === 'ReaderFormField');
  assert.equal(nodeProperties(repeatField.arguments[0])['editingHost'], 'this.dialogEditing');
});

test('R5-FB9/10/11/12: detail cover stability, rules return fallback, manga multi-tile failures, and hint-aware fit', () => {
  const coverTree = source('features/reading/ui/DetailCoverHeroStage');
  const clipped = findNodes(coverTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'DetailClippedCover')[0];
  const coverBuild = method(clipped, 'build');
  const [coverForEach] = findNodes(coverBuild, node =>
    ts.isCallExpression(node) && node.expression.getText() === 'ForEach');
  assert.ok(coverForEach, 'DetailClippedCover must keep URL-keyed ForEach so stale Image callbacks cannot misattribute to a new URL');
  const [coverStack] = componentAttributes(coverBuild, 'Stack');
  assert.equal(coverStack.attributes.get('backgroundColor')?.getText(),
    "readerAppColor('app.cover.placeholder', this.scheme)");

  // Request versions, retained display URLs, and transfer ownership are exercised through
  // ReadingEntryHost in tests/detail-reading/reading-entry-cover-lifecycle.test.ts.

  const settingsJourneyTree = source('app/composition/ReaderSettingsJourney');
  const returnIfs = findNodes(method(settingsJourneyTree, 'returnFromRulesManagement'), ts.isIfStatement);
  assert.ok(returnIfs.some(node =>
    findNodes(node.expression, n =>
      ts.isCallExpression(n) && n.expression.getText() === 'this.ports.readingActions().openReading').length === 1),
  'returnFromRulesManagement must gate early return on openReading() returning true');

  const mangaTree = source('features/manga/ui/MangaReadingSurface');
  const tileStruct = findNodes(mangaTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'MangaTileItem')[0];
  const surfaceStruct = findNodes(mangaTree, node =>
    node.kind === ts.SyntaxKind.StructDeclaration && node.name?.text === 'MangaReadingSurface')[0];
  assert.ok(findNodes(tileStruct, node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'failedTileKeys' &&
    node.type?.getText() === 'string[]').length === 1);
  assert.ok(findNodes(surfaceStruct, node =>
    ts.isPropertyDeclaration(node) && node.name.getText() === 'failedTileKeys' &&
    node.type?.getText() === 'string[]').length === 1);

  const tileErrorRet = findNodes(method(surfaceStruct, 'tileError'), ts.isReturnStatement)[0];
  assert.ok(tileErrorRet && ts.isBinaryExpression(tileErrorRet.expression) &&
    tileErrorRet.expression.left.getText() === 'controllerError',
  'tileError must prefer controllerError over generic MANGA_TILE_FAILED');
  assert.equal(method(surfaceStruct, 'tileActionDisabled').body.statements[0].getText(),
    'return !this.requiresLogin(code) && mangaTileNonRetryable(code);');
  assert.ok(findNodes(method(surfaceStruct, 'resetViewport'), node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.syncMangaSettingsFromGateway').length === 1,
  'resetViewport must sync displayHints.fit into prefsCoordinator on chapter switches');
  const defaultsCommit = findNodes(method(surfaceStruct, 'settingsSheetBody'), node =>
    ts.isCallExpression(node) && node.expression.getText() === 'this.commitMangaPreferences');
  const sourceResets = defaultsCommit.filter(call => {
    const partial = call.arguments[0];
    return partial && ts.isObjectLiteralExpression(partial) &&
      partial.properties.some(p => p.name?.getText() === 'fitMode' && p.initializer?.getText() === "'source'");
  });
  assert.ok(sourceResets.length >= 1, 'expected at least one fitMode source reset call in settingsSheetBody');
  for (const call of sourceResets) {
    assert.ok(!call.arguments[0].properties.some(p => p.name?.getText() === 'fit'),
      'reset-to-defaults must not hardcode fit: false for fitMode source');
  }
});
