import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';
import './register-reader-ts-module-loader.mjs';
import {
  READER_UI_SYMBOL_KINDS,
  readerUiSymbolName,
} from '../../entry/src/main/ets/ui/foundation/ReaderUiSymbolCatalog.ts';

const { readerMainTabIconResource, readerNativeMainTabIconResource } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderMainTabs.ts'
);

const sourceRoot = 'entry/src/main/ets/';
const iconFile = 'ui/foundation/ReaderSymbolIcon.ets';
const resourceFile = 'ui/foundation/ReaderActionIconResources.ets';
const classicMore = 'app.media.reader_more_three_dots';
const dynamicTabHelpers = new Map([
  ['app/navigation/MainTabBar.ets', 'readerCustomTabIconResource'],
  ['app/navigation/ReaderBottomNavigation.ets', 'readerCustomTabIconResource'],
  ['app/navigation/ReaderSystemNavigationBar.ets', 'readerNativeMainTabIconResource'],
]);
const buttonFiles = ['ui/controls/ReaderIconButton.ets', 'ui/controls/ReaderFloatingGlassButton.ets'];
const { ts, parse, etsLoader } = createHarmonyEtsParser();

function filesAt(directory, extensions) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile() && extensions.includes(extname(file.name)))
    .map(file => join(file.parentPath, file.name))
    .sort();
}

function nodesIn(root) {
  const nodes = [];
  function visit(node) {
    nodes.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return nodes;
}

const nameOf = node => node && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : undefined;
const callName = node => node && (ts.isCallExpression(node) || node.kind === ts.SyntaxKind.EtsComponentExpression)
  ? nameOf(node.expression) : undefined;
const textOf = node => node?.getText();
const propName = node => nameOf(node.name);
const property = (node, name) => node && ts.isObjectLiteralExpression(node)
  ? node.properties.find(item => ts.isPropertyAssignment(item) && propName(item) === name)?.initializer : undefined;
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined;

function position(node) {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart());
  return source.fileName + ':' + (line + 1);
}

function modifiers(component) {
  const result = new Map();
  let node = component.parent;
  while (node && ts.isPropertyAccessExpression(node) && node.parent && ts.isCallExpression(node.parent)) {
    result.set(node.name.text, node.parent.arguments);
    node = node.parent.parent;
  }
  return result;
}

const files = new Map(filesAt(sourceRoot, ['.ets', '.ts']).map(file => {
  const relativeFile = relative(sourceRoot, file).split(sep).join('/');
  return [relativeFile, nodesIn(parse(sourceRoot + relativeFile))];
}));
const allNodes = [...files.values()].flat();

test('every shipping SymbolGlyph name exists in the installed HarmonyOS SDK', () => {
  const sysResource = readFileSync(join(etsLoader, 'sysResource.js'), 'utf8');
  const symbolBlock = /symbol:\s*\{([\s\S]*?)\n\s*\}\s*,?\s*\n\s*\}/.exec(sysResource)?.[1];
  assert.ok(symbolBlock, 'sysResource.js must expose the SDK symbol table');
  const sdkNames = new Set([...symbolBlock.matchAll(/^\s{8}([A-Za-z0-9_]+):\s*\d+,?$/gm)].map(match => match[1]));
  assert.ok(sdkNames.size > 4000, 'SDK symbol table unexpectedly small: ' + sdkNames.size);

  const prefix = 'sys.symbol.';
  const referenced = new Set(READER_UI_SYMBOL_KINDS.map(readerUiSymbolName));
  for (const node of allNodes) {
    const value = literal(node);
    if (value?.startsWith(prefix)) referenced.add(value.slice(prefix.length));
  }
  const missing = [...referenced].filter(name => !sdkNames.has(name)).sort();
  assert.deepEqual(missing, [], 'Unknown sys.symbol names: ' + missing.join(', '));
});

test('the live ArkTS symbol mapping matches the closed production catalog', () => {
  const adapter = files.get(resourceFile).find(node => ts.isFunctionDeclaration(node) && propName(node) === 'readerUiSymbol');
  assert.ok(adapter?.body, 'Find the live native resource adapter');
  const cases = nodesIn(adapter.body).filter(ts.isCaseClause);
  assert.equal(cases.length, READER_UI_SYMBOL_KINDS.length);
  const mapping = new Map();
  for (const branch of cases) {
    assert.equal(branch.statements.length, 1, position(branch));
    const [statement] = branch.statements;
    assert.ok(ts.isReturnStatement(statement) && callName(statement.expression) === '$r', position(branch));
    const kind = literal(branch.expression);
    assert.ok(kind !== undefined && !mapping.has(kind), 'Duplicate or nonliteral mapping at ' + position(branch));
    mapping.set(kind, literal(statement.expression.arguments[0]));
  }
  assert.deepEqual(mapping, new Map(READER_UI_SYMBOL_KINDS.map(kind => [kind, 'sys.symbol.' + readerUiSymbolName(kind)])));
  assert.equal(mapping.get('bookshelfAdd'), 'sys.symbol.bookshelf_badge_plus');
  assert.equal(mapping.get('bookshelfAdded'), 'sys.symbol.bookshelf_badge_checkmark_fill');
});

test('the shared native icon adapter alone owns the system glyph and classic More SVG', () => {
  const glyphs = allNodes.filter(node => callName(node) === 'SymbolGlyph');
  assert.equal(glyphs.length, 1, 'Direct SymbolGlyph calls: ' + glyphs.map(position).join(', '));
  const [glyph] = glyphs;
  assert.equal(glyph.getSourceFile().fileName, sourceRoot + iconFile);
  assert.equal(textOf(glyph.arguments[0]), 'this.symbol');

  const resourceCalls = allNodes.filter(node => callName(node) === '$r' && literal(node.arguments[0]) === classicMore);
  assert.equal(resourceCalls.length, 1);
  const [fallback] = resourceCalls;
  assert.equal(fallback.getSourceFile().fileName, sourceRoot + iconFile);
  const image = fallback.parent;
  assert.equal(callName(image), 'Image');

  const classicBranches = files.get(iconFile).filter(node => ts.isIfStatement(node) &&
    ts.isBinaryExpression(node.expression) && node.expression.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    textOf(node.expression.left) === 'this.presentation' && literal(node.expression.right) === 'classicMore');
  assert.equal(classicBranches.length, 1);
  assert.ok(nodesIn(classicBranches[0].thenStatement).includes(image));
  assert.ok(classicBranches[0].elseStatement && nodesIn(classicBranches[0].elseStatement).includes(glyph));

  const svgOptions = modifiers(image);
  assert.equal(textOf(svgOptions.get('supportSvg2')?.[0]), 'true');
  assert.equal(textOf(svgOptions.get('antialiased')?.[0]), 'true');
  assert.equal(textOf(svgOptions.get('interpolation')?.[0]), 'ImageInterpolation.High');
  const filter = svgOptions.get('colorFilter')?.[0];
  assert.ok(filter && ts.isCallExpression(filter));
  assert.equal(textOf(filter.expression), 'drawing.ColorFilter.createBlendModeColorFilter');
  assert.equal(textOf(filter.arguments[0]), 'readerSymbolFallbackColor(this.iconColor)');
  assert.equal(textOf(filter.arguments[1]), 'drawing.BlendMode.SRC_IN');
  assert.ok(files.get(iconFile).some(node => ts.isCallExpression(node) &&
    textOf(node.expression) === 'ColorMetrics.resourceColor' && textOf(node.arguments[0]) === 'color'));

  const glyphOptions = modifiers(glyph);
  const size = glyphOptions.get('fontSize')?.[0];
  assert.ok(size && ts.isTemplateExpression(size) && size.head.text === '' && size.templateSpans.length === 1);
  assert.equal(textOf(size.templateSpans[0].expression), 'this.iconSize');
  assert.equal(size.templateSpans[0].literal.text, 'vp');
  for (const name of ['minFontScale', 'maxFontScale']) assert.equal(textOf(glyphOptions.get(name)?.[0]), '1');
});

function matchingMorePresentation(symbol, presentation, moreCall) {
  while (ts.isParenthesizedExpression(symbol)) symbol = symbol.expression;
  while (presentation && ts.isParenthesizedExpression(presentation)) presentation = presentation.expression;
  if (symbol === moreCall) {
    return callName(presentation) === 'readerMorePresentation' &&
      textOf(symbol.arguments[0]) === textOf(presentation.arguments[0]);
  }
  if (!ts.isConditionalExpression(symbol) || !presentation || !ts.isConditionalExpression(presentation)) return false;
  return textOf(symbol.condition) === textOf(presentation.condition) && (
    matchingMorePresentation(symbol.whenTrue, presentation.whenTrue, moreCall) ||
    matchingMorePresentation(symbol.whenFalse, presentation.whenFalse, moreCall)
  );
}

function secondaryActionMethod(descriptor) {
  let current = descriptor;
  let array = false;
  while (current.parent) {
    const parent = current.parent;
    if (ts.isArrayLiteralExpression(parent) && !array) {
      array = true;
    } else if (!ts.isParenthesizedExpression(parent) &&
      !(ts.isConditionalExpression(parent) && (parent.whenTrue === current || parent.whenFalse === current))) {
      break;
    }
    current = parent;
  }
  if (!ts.isReturnStatement(current.parent)) return undefined;
  for (let parent = current.parent.parent; parent; parent = parent.parent) {
    if (!ts.isFunctionLike(parent)) continue;
    return ts.isMethodDeclaration(parent) && parent.type?.getText() ===
      (array ? 'ReaderSecondaryAction[]' : 'ReaderSecondaryAction') ? parent : undefined;
  }
  return undefined;
}

test('More callers pair resource and presentation, and icon buttons forward the pair', () => {
  for (const file of [iconFile, ...buttonFiles]) {
    const nodes = files.get(file);
    const presentation = nodes.filter(node => ts.isPropertyDeclaration(node) && propName(node) === 'presentation');
    assert.equal(presentation.length, 1, file);
    assert.ok(ts.getDecorators(presentation[0])?.some(item => nameOf(item.expression) === 'Prop'), file);
    assert.equal(literal(presentation[0].initializer), 'system', file);
    assert.equal(textOf(presentation[0].type), 'ReaderSymbolPresentation', file);
    if (file === iconFile) continue;
    const renderers = nodes.filter(node => callName(node) === 'ReaderSymbolIcon');
    assert.equal(renderers.length, 1, file);
    assert.equal(textOf(property(renderers[0].arguments[0], 'symbol')), 'this.symbol', file);
    assert.equal(textOf(property(renderers[0].arguments[0], 'presentation')), 'this.presentation', file);
  }

  const adapter = files.get(resourceFile).find(node => ts.isFunctionDeclaration(node) && propName(node) === 'readerMoreSymbol');
  const [mapping] = adapter.body.statements;
  assert.ok(ts.isReturnStatement(mapping) && callName(mapping.expression) === 'readerUiSymbol');
  const [kind] = mapping.expression.arguments;
  assert.equal(callName(kind), 'readerMoreSymbolKind');
  assert.equal(textOf(kind.arguments[0]), adapter.parameters[0].name.getText());

  const chromeNodes = files.get('ui/chrome/ReaderSecondaryChrome.ets');
  const secondaryAction = chromeNodes.find(node => node.kind === ts.SyntaxKind.StructDeclaration &&
    propName(node) === 'ReaderSecondaryTitleAction');
  assert.ok(secondaryAction, 'Identify the shared secondary descriptor renderer');
  const secondaryIcon = nodesIn(secondaryAction).filter(node => callName(node) === 'ReaderFloatingGlassButton');
  assert.equal(secondaryIcon.length, 1);
  const options = secondaryIcon[0].arguments[0];
  assert.equal(textOf(property(options, 'symbol')), 'this.action.symbol');
  assert.equal(textOf(property(options, 'presentation')), "this.action.presentation ?? 'system'");

  const callers = new Set();
  for (const call of allNodes.filter(node => callName(node) === 'readerMoreSymbol')) {
    let field = call.parent;
    while (field && !ts.isPropertyAssignment(field)) field = field.parent;
    assert.ok(field && propName(field) === 'symbol' && ts.isObjectLiteralExpression(field.parent), position(call));
    const descriptorOwner = secondaryActionMethod(field.parent);
    if (descriptorOwner !== undefined) {
      const owner = descriptorOwner.parent;
      const dispatch = `this.${descriptorOwner.name.getText()}`;
      assert.ok(nodesIn(owner).some(node => {
        if (callName(node) !== 'PageBackBar') return false;
        const actions = property(node.arguments[0], 'secondaryActions');
        return actions !== undefined && nodesIn(actions).some(call => ts.isCallExpression(call) &&
          call.expression.getText() === dispatch);
      }), position(call));
    } else {
      assert.ok(['ReaderSymbolIcon', 'ReaderIconButton', 'ReaderFloatingGlassButton'].includes(callName(field.parent.parent)),
        position(call));
    }
    assert.ok(matchingMorePresentation(field.initializer, property(field.parent, 'presentation'), call), position(field));
    callers.add(call.getSourceFile().fileName);
  }
  assert.ok(callers.size >= 11, 'More routing must cover at least the 11 shipping owner files');
  const iconOnly = new Set(['+', '−', '-', 'A', '✓', '!']);
  for (const node of allNodes) {
    if (ts.isPropertyAssignment(node) && propName(node) === 'label') assert.ok(!iconOnly.has(literal(node.initializer)), position(node));
    if (!['Text', 'Button'].includes(callName(node))) continue;
    const label = literal(node.arguments[0]);
    assert.ok(!iconOnly.has(label), position(node));
    if (label?.startsWith('更多')) assert.ok(callers.has(node.getSourceFile().fileName), position(node));
  }
});

test('packaged media reference wiring is closed, including dynamic tab assets', () => {
  const prefix = 'app.media.';
  const references = new Set(allNodes.map(literal).filter(value => value?.startsWith(prefix)).map(value => value.slice(prefix.length)));
  const observedTabs = new Set();
  for (const call of allNodes.filter(node => callName(node) === '$r')) {
    const token = call.arguments[0];
    if (!token || !ts.isTemplateExpression(token) || token.head.text !== prefix) continue;
    assert.equal(token.templateSpans.length, 1, position(call));
    const [span] = token.templateSpans;
    assert.equal(span.literal.text, '', position(call));
    const file = call.getSourceFile().fileName.slice(sourceRoot.length);
    const helper = dynamicTabHelpers.get(file);
    assert.ok(helper && callName(span.expression) === helper, position(call));
    observedTabs.add(file);
  }
  assert.deepEqual(observedTabs, new Set(dynamicTabHelpers.keys()));

  for (const key of ['bookshelf', 'discover', 'settings']) {
    for (const scheme of ['day', 'night']) {
      for (const active of [false, true]) {
        references.add(readerMainTabIconResource(key, active, scheme));
        references.add(readerNativeMainTabIconResource(key, active, scheme));
      }
    }
  }
  for (const file of filesAt('entry/src/main', ['.json', '.json5'])) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\$media:([A-Za-z0-9_]+)/g)) references.add(match[1]);
  }
  const names = filesAt('entry/src/main/resources/base/media', ['.svg', '.png'])
    .map(file => basename(file, extname(file)));
  const media = new Set(names);
  assert.deepEqual([...references].filter(name => !media.has(name)).sort(), [], 'Referenced media missing from package');
  assert.deepEqual([...media].filter(name => !references.has(name)).sort(), [], 'Orphaned packaged media');
});

test('select and choice chevrons use matching square glyph and slot adapter dimensions', () => {
  const select = files.get('ui/controls/ReaderSelect.ets');
  const choice = files.get('ui/controls/ReaderChoiceRow.ets');
  const sizes = select.filter(node => ts.isVariableDeclaration(node) && propName(node) === 'CHEVRON_SIZE');
  assert.equal(sizes.length, 1);
  assert.equal(textOf(sizes[0].initializer), '12');
  assert.ok(!select.some(node => ts.isIdentifier(node) && ['CHEVRON_W', 'CHEVRON_H'].includes(node.text)));
  const choiceSpecs = choice.filter(node => ts.isInterfaceDeclaration(node) && propName(node) === 'ReaderChoiceSpec');
  assert.equal(choiceSpecs.length, 1);
  const iconSize = choiceSpecs[0].members.find(node => propName(node) === 'iconSize');
  assert.equal(iconSize?.type?.kind, ts.SyntaxKind.NumberKeyword);
  assert.ok(!choiceSpecs[0].members.some(node => ['iconWidth', 'iconHeight'].includes(propName(node))));

  function slots(nodes, size, count, requireNoShrink = false) {
    const icons = nodes.filter(node => callName(node) === 'ReaderSymbolIcon');
    assert.equal(icons.length, count);
    for (const icon of icons) {
      assert.equal(textOf(property(icon.arguments[0], 'iconSize')), size, position(icon));
      let stack = icon.parent;
      while (stack && callName(stack) !== 'Stack') stack = stack.parent;
      assert.ok(stack, position(icon));
      const stackModifiers = modifiers(stack);
      for (const propertyName of ['width', 'height']) assert.equal(textOf(stackModifiers.get(propertyName)?.[0]), size, position(stack));
      if (requireNoShrink) {
        assert.equal(textOf(stackModifiers.get('flexShrink')?.[0]), '0', position(stack));
        assert.equal(property(icon.arguments[0], 'iconRotation'), undefined, position(icon));
        assert.equal(textOf(property(stackModifiers.get('rotate')?.[0], 'angle')), 'this.isOpen ? 180 : 0', position(stack));
        assert.equal(textOf(stackModifiers.get('animation')?.[0]), 'this.dropdownAnimation()', position(stack));
        const modifierOrder = [...stackModifiers.keys()];
        assert.ok(modifierOrder.indexOf('rotate') < modifierOrder.indexOf('animation'), position(stack));
        assert.equal(textOf(stackModifiers.get('customProperty')?.[0]), 'READER_LAYOUT_ROTATION_ENVELOPE', position(stack));
      }
    }
  }
  slots(select, 'CHEVRON_SIZE', 1, true);
  slots(choice, 'this.spec().iconSize', 2);
  const defaultChoiceSize = choice.filter(node => ts.isBinaryExpression(node) &&
    textOf(node.left) === 'CHOICE_DEFAULT_SELECTED.iconSize');
  assert.equal(defaultChoiceSize.length, 1);
  assert.equal(defaultChoiceSize[0].operatorToken.kind, ts.SyntaxKind.EqualsToken);
  assert.equal(textOf(defaultChoiceSize[0].right), '12');
});

function assertGlyphTarget(button, expectedSize = 32) {
  const attrs = modifiers(button);
  const region = attrs.get('responseRegion')[0];
  assert.equal(callName(region), 'readerUnionTouchRegion', position(button));
  for (const [index, side] of ['width', 'height'].entries()) {
    assert.equal(Number(region.arguments[index].text), expectedSize);
    assert.equal(region.arguments[index].text, attrs.get(side)[0].text);
  }
}

test('the source check glyph owns a separate target from the delayed catalog row, login pill and switch', () => {
  const nodes = files.get('features/source/ui/SourceCatalogRow.ets');
  const idStartsWith = (button, prefix) => {
    const ids = modifiers(button).get('id');
    return ids?.length === 1 && textOf(ids[0]).includes(prefix);
  };
  const check = nodes.find(node => callName(node) === 'Button' && idStartsWith(node, 'reader-source-check:'));
  const login = nodes.find(node => callName(node) === 'Button' && idStartsWith(node, 'reader-source-login:'));
  assert.ok(check && login);
  assertGlyphTarget(check, 28);
  const loginAttrs = modifiers(login);
  const loginRegion = loginAttrs.get('responseRegion')[0];
  assert.equal(callName(loginRegion), 'readerUnionTouchRegion');
  assert.equal(Number(loginRegion.arguments[0].text), 60);
  assert.equal(Number(loginRegion.arguments[1].text), 28);
  let surface = check.parent;
  while (surface && callName(surface) !== 'Stack') surface = surface.parent;
  assert.ok(surface);
  const controls = nodesIn(surface.body).filter(node => ['Button', 'ReaderToggle'].includes(callName(node)));
  assert.equal(controls.length, 4);
  const main = controls.find(node => node !== check && node !== login && callName(node) === 'Button');
  const toggle = controls.find(node => callName(node) === 'ReaderToggle');
  assert.ok(main && toggle);
  assert.equal(literal(modifiers(main).get('width')[0]), '100%');
  assert.equal(literal(modifiers(main).get('height')[0]), '100%');
  const targets = new Set();
  for (const button of [main, check, login]) {
    assert.ok(!nodesIn(button.body).some(node => node !== button && controls.includes(node)));
    const attrs = modifiers(button);
    assert.ok(attrs.has('onClick') && attrs.has('accessibilityText'));
    const feedback = attrs.get('attributeModifier')[0];
    assert.ok(ts.isNewExpression(feedback) && nameOf(feedback.expression) === 'ReaderPressFeedback');
    assert.equal(feedback.arguments[6].kind, ts.SyntaxKind.FalseKeyword);
    const touch = nodesIn(attrs.get('onTouch')[0]).filter(ts.isCallExpression);
    const observe = touch.find(call => propName(call.expression) === 'observe');
    const key = literal(observe.arguments[1]);
    assert.ok(key && !targets.has(key));
    targets.add(key);
    assert.ok(nodesIn(feedback.arguments[5]).some(node => literal(node) === key));
    if (button === check || button === login) assert.ok(touch.some(call => propName(call.expression) === 'stopPropagation'));
    assert.equal(textOf(attrs.get('scale')[0].arguments[0]), textOf(feedback.arguments[5]));
  }
  assert.ok(property(toggle.arguments[0], 'onToggle'));
});

test('wide settings keeps the fold chevron in a full touch target and suppresses reduced-motion rotation', () => {
  const nodes = files.get('features/settings/ui/ReaderWideSettingsShell.ets');
  const fold = nodes.find(button => callName(button) === 'Button' && button.body &&
    nodesIn(button.body).some(node => callName(node) === 'readerUiSymbol' && literal(node.arguments[0]) === 'chevronRight'));
  assert.ok(fold);
  assertGlyphTarget(fold);
  const glyph = nodesIn(fold.body).find(node => callName(node) === 'ReaderSymbolIcon');
  const paint = modifiers(glyph);
  const angle = property(paint.get('rotate')[0], 'angle');
  assert.ok(ts.isConditionalExpression(angle));
  assert.deepEqual([angle.whenTrue.text, angle.whenFalse.text], ['0', '180']);
  assert.equal(textOf(angle.condition), textOf(modifiers(fold).get('accessibilityText')[0].condition));
  const animation = paint.get('animation')[0];
  assert.ok(ts.isConditionalExpression(animation));
  assert.equal(textOf(animation.condition), textOf(modifiers(fold).get('scale')[0].arguments[1]));
  assert.equal(animation.whenTrue.kind, ts.SyntaxKind.NullKeyword);
  assert.equal(callName(animation.whenFalse), 'readerMotionAnimateParam');
});

test('WebDAV preview actions observe confirmation through cancellation of the current native dialog', () => {
  const panel = files.get('features/sync/ui/ReaderWebDavLibraryPanel.ets');
  const method = name => panel.find(node => ts.isMethodDeclaration(node) && propName(node) === name).body;
  const buttons = nodesIn(method('body')).filter(node => callName(node) === 'ReaderButton');
  const actions = buttons.map(button => property(button.arguments[0], 'onAction').body);
  assert.deepEqual(actions.map(action => textOf(action.expression)), ['this.cancelActiveOperation', 'this.cancelPreview', 'this.confirm']);
  assert.equal(literal(actions[2].arguments[0]), 'apply');
  const cancelEnabled = property(buttons[0].arguments[0], 'actionEnabled');
  assert.ok(ts.isCallExpression(cancelEnabled) && textOf(cancelEnabled.expression) === 'this.admitted', position(buttons[0]));
  for (const button of buttons.slice(1)) {
    const enabled = property(button.arguments[0], 'actionEnabled');
    assert.ok(ts.isCallExpression(enabled) && textOf(enabled.expression) === 'this.canAct', position(button));
  }
  assert.ok(nodesIn(method('canAct')).some(node => ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken && textOf(node.operand) === 'this.confirmation'));
  const decorators = ts.getDecorators(panel.find(node => ts.isPropertyDeclaration(node) && propName(node) === 'confirmation'));
  assert.ok(decorators?.some(item => nameOf(item.expression) === 'State'),
    'Closing a dialog must invalidate both preview buttons even when the preview stays busy');
  assert.ok(decorators.some(item => callName(item.expression) === 'Watch' && literal(item.expression.arguments[0]) === 'reportBusy'));

  const confirmation = nodesIn(method('confirm'));
  const setsPending = (scope, value) => scope.some(node => ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken && textOf(node.left) === 'this.confirmation' && node.right.kind === value);
  assert.ok(setsPending(confirmation, ts.SyntaxKind.TrueKeyword));
  const decision = confirmation.find(node => ts.isCallExpression(node) && textOf(node.expression) === 'dialog.decision.then');
  const release = nodesIn(decision.arguments[0]).find(node => ts.isIfStatement(node) &&
    ts.isCallExpression(node.expression) && textOf(node.expression.expression) === 'this.current');
  assert.equal(nameOf(release.expression.arguments[0]), 'opening');
  const close = confirmation.find(node => ts.isVariableDeclaration(node) &&
    propName(node) === callName(release.thenStatement.expression));
  assert.ok(setsPending(nodesIn(close.initializer), ts.SyntaxKind.FalseKeyword));
});
