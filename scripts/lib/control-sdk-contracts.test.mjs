import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';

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

function componentAttributes(root, name) {
  const components = findNodes(root, node => node.kind === ts.SyntaxKind.EtsComponentExpression && node.expression.getText() === name);
  return components.map(component => {
    const attributes = new Map();
    let node = component;
    while (node.parent && ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node &&
        node.parent.parent && ts.isCallExpression(node.parent.parent) && node.parent.parent.expression === node.parent) {
      node = node.parent.parent;
      const attribute = attributeName(node);
      assert.ok(!attributes.has(attribute), `Unexpected repeated ${name}.${attribute} attribute`);
      attributes.set(attribute, node.arguments[0]);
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
    assert.deepEqual(nodeProperties(button.get('responseRegion')), {
      x: 'READER_CIRCULAR_ACTION_TARGET_OFFSET_VP', y: 'READER_CIRCULAR_ACTION_TARGET_OFFSET_VP',
      width: 'READER_CIRCULAR_ACTION_TARGET_VP', height: 'READER_CIRCULAR_ACTION_TARGET_VP',
    });
    if (name === 'ReaderFloatingGlassButton') {
      assert.equal(button.get('allowForceDark')?.getText(), 'false');
      assert.equal(button.get('margin')?.getText(), 'READER_FLOATING_ACTION_DISC_MARGIN_VP');
      assert.equal(button.get('clip')?.getText(), 'false');
      assert.equal(button.get('hitTestBehavior')?.getText(), 'HitTestMode.Block');
      assert.equal(button.get('attributeModifier')?.getText(), 'this.paint()');
    } else {
      assert.deepEqual(nodeProperties(button.get('border')), { width: 'TOK_BORDER_W', color: "readerAppColor('TOK_LINE', this.scheme)" });
      assert.equal(button.get('borderRadius')?.getText(), 'READER_CIRCULAR_ACTION_RADIUS_VP');
      const order = [...button.keys()];
      assert.ok(order.indexOf('border') < order.indexOf('borderRadius'));
    }
  }
});

test('floating glass applies one whole-node press opacity before choosing the material', () => {
  const paint = source('ui/controls/ReaderFloatingGlassButton');
  const apply = method(paint, 'applyNormalAttribute');
  const calls = findNodes(paint, node => attributeName(node) === 'opacity');
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(apply.body.statements[0].expression, call);
  assert.equal(call.expression.expression.getText(), 'instance');
  assert.equal(call.arguments[0]?.getText(), 'this.pressed ? 0.86 : 1');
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

test('reading chrome reserves the leading width from the measured trailing slot', () => {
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
  assert.deepEqual(nodeProperties(slot('leading').get('constraintSize')), { minWidth: 'this.trailingSlotWidthVp' });
  const onAreaChange = slot('trailing').get('onAreaChange');
  assert.ok(onAreaChange && ts.isArrowFunction(onAreaChange));
  const [width] = findNodes(onAreaChange, node => ts.isVariableDeclaration(node) && node.name.getText() === 'width');
  const measured = onAreaChange.parameters[1].name.getText();
  assert.equal(width?.initializer?.getText(), `Number(${measured}.width)`);
  const writes = findNodes(onAreaChange, node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText() === 'this.trailingSlotWidthVp');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].right.getText(), 'width');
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
  for (const [entryPoint, read] of [['open', 'open'], ['openAdjacent', 'chapter'], ['refreshCurrentChapter', 'refreshChapter']]) {
    const body = method(manga, entryPoint);
    assert.ok(findNodes(body, node => attributeName(node) === read).some(call =>
      call.arguments.some(arg => arg.getText() === 'this.confirmChapterPay')), entryPoint);
  }
});
