import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import {
  evaluateLayoutInvariants,
  projectLayoutInvariantHitTarget,
  type LayoutInvariantNode,
  type LayoutInvariantSample,
} from '../../entry/src/main/ets/ui/layout/LayoutInvariantEvaluator.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const { ts, parse } = createHarmonyEtsParser({ cwd: REPO_ROOT });

function parseEts(relPath: string) {
  const fullPath = path.join('entry/src/main/ets', relPath);
  return parse(fullPath, fs.readFileSync(path.join(REPO_ROOT, fullPath), 'utf8'));
}

function findNodes(root: any, predicate: (node: any) => boolean): any[] {
  const out: any[] = [];
  const visit = (node: any): void => {
    if (predicate(node)) out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

function componentChains(root: any, componentName: string): Array<{ component: any; attrs: Map<string, any> }> {
  return findNodes(root, node => node.kind === ts.SyntaxKind.EtsComponentExpression && node.expression?.getText() === componentName)
    .map(component => {
      const attrs = new Map<string, any>();
      let cur = component;
      while (cur.parent && ts.isPropertyAccessExpression(cur.parent) && cur.parent.expression === cur &&
        cur.parent.parent && ts.isCallExpression(cur.parent.parent) && cur.parent.parent.expression === cur.parent) {
        const name = cur.parent.name.text;
        cur = cur.parent.parent;
        attrs.set(name, cur.arguments[0]);
      }
      return { component, attrs };
    });
}

function methodNode(tree: any, name: string): any {
  const [found] = findNodes(tree, node => ts.isMethodDeclaration(node) && node.name?.getText() === name);
  assert.ok(found, `Expected method ${name}`);
  return found;
}

function readVarFields(tree: any, varName: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const node of findNodes(tree, () => true)) {
    if (ts.isVariableDeclaration(node) && node.name.getText() === varName && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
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
  const specsTree = parseEts('ui/controls/ReaderControlSpecs.ets');

  const [matrixSizesDecl] = findNodes(specsTree, n => ts.isVariableDeclaration(n) && n.name.getText() === 'BUTTON_MATRIX_SIZES');
  assert.ok(matrixSizesDecl && ts.isObjectLiteralExpression(matrixSizesDecl.initializer));
  const sizeHeights = new Map<string, string>();
  for (const prop of matrixSizesDecl.initializer.properties) {
    if (ts.isPropertyAssignment(prop) && ts.isObjectLiteralExpression(prop.initializer)) {
      const h = prop.initializer.properties.find((p: any) => ts.isPropertyAssignment(p) && p.name.getText() === 'height');
      sizeHeights.set(prop.name.getText().replaceAll("'", ''), h.initializer.getText());
    }
  }
  assert.equal(sizeHeights.get('small'), '30');
  assert.equal(sizeHeights.get('medium'), '38');
  assert.equal(sizeHeights.get('large'), '44');
  assert.equal(readVarFields(specsTree, 'READER_DIALOG_FORM_ACTION_SIZE').get('height'), '44');

  const compactFixedSpecs: Array<[string, string]> = [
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
    assert.equal(readVarFields(specsTree, varName).get('height'), expectedHeight, `${varName} visual height`);
  }
  assert.equal(readVarFields(specsTree, 'SOURCE_MANAGEMENT_STATUS_WIDE').get('height'), 'SOURCE_MANAGEMENT_STATUS.height');

  for (const varName of ['DISCOVER_PAGE', 'DISCOVER_CATEGORY', 'RSS_MODE', 'RSS_STATE', 'RSS_SOURCE_LINK', 'RSS_FILTER',
    'SHELF_SMALL', 'SHELF_ROW_EDIT', 'SHELF_ROW_SELECT']) {
    const fields = readVarFields(specsTree, varName);
    assert.equal(fields.get('height'), 'undefined', `${varName} keeps natural height`);
    assert.equal(fields.get('minHeight'), undefined, `${varName} must not hard-clamp visual minHeight to 44vp`);
  }

  assert.equal(readVarFields(specsTree, 'SOURCE_ACTION').get('height'), '44');
  assert.equal(readVarFields(specsTree, 'FORM_ACTION').get('height'), '44');
  assert.equal(readVarFields(specsTree, 'RSS_DETAIL_BOTTOM').get('minHeight'), '44');
  assert.equal(readVarFields(specsTree, 'SYNC_EMPTY_BACKUP').get('minHeight'), '44');
  assert.equal(readVarFields(specsTree, 'SHELF_LIST_MORE_ICON').get('boxSize'), '18');
  assert.equal(readVarFields(specsTree, 'NAVIGATION_BACK_ICON').get('boxSize'), '32');
});

test('ReaderButton, ReaderIconButton, and ReaderRecoveryAction decouple compact visual boxes with ControlSize.SMALL, >=44vp responseRegion, and inner press tint', () => {
  const buttonTree = parseEts('ui/controls/ReaderButton.ets');
  const [matrixBtn] = componentChains(methodNode(buttonTree, 'matrixButton'), 'Button');
  assert.equal(matrixBtn.attrs.get('controlSize')?.getText(),
    'this.matrixVisualHeight() < SEARCH_CONTROL_MIN_TARGET ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(matrixBtn.attrs.get('responseRegion')?.getText(), "readerUnionTouchRegion('100%', this.matrixVisualHeight())");
  assert.equal(matrixBtn.attrs.get('constraintSize')?.getText(),
    '{ minWidth: SEARCH_CONTROL_MIN_TARGET, minHeight: this.matrixVisualHeight() }');
  const [matrixRow] = componentChains(matrixBtn.component.body, 'Row');
  assert.ok(matrixRow.attrs.get('border').getStart() < matrixRow.attrs.get('attributeModifier').getStart(),
    'Guardrail A: matrixBorder precedes matrixPressModifier');

  const legacyButtons = componentChains(methodNode(buttonTree, 'build'), 'Button');
  assert.equal(legacyButtons.length, 2);
  for (const btn of legacyButtons) {
    assert.equal(btn.attrs.get('controlSize')?.getText(), 'this.legacyControlSize()');
  }
  const [frameClass] = findNodes(buttonTree, n => ts.isClassDeclaration(n) && n.name?.getText() === 'ReaderButtonFrameModifier');
  const [frameResponse] = findNodes(methodNode(frameClass, 'applyNormalAttribute'),
    n => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'responseRegion');
  assert.equal(frameResponse.arguments[0].getText(), "readerUnionTouchRegion('100%', visualHeight)");

  const iconTree = parseEts('ui/controls/ReaderIconButton.ets');
  const [iconBtn] = componentChains(methodNode(iconTree, 'iconStack'), 'Button');
  assert.equal(iconBtn.attrs.get('controlSize')?.getText(),
    'resolveReaderIconButtonSpec(this.specId).boxSize < 44 ? ControlSize.SMALL : ControlSize.NORMAL');

  const recoveryTree = parseEts('ui/feedback/ReaderRecoveryAction.ets');
  const [recBtn] = componentChains(methodNode(recoveryTree, 'build'), 'Button');
  assert.equal(recBtn.attrs.get('controlSize')?.getText(),
    'this.visualHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(recBtn.attrs.get('responseRegion')?.getText(), "readerUnionTouchRegion('100%', this.visualHeight())");
  const [recStack] = componentChains(recBtn.component.body, 'Stack');
  assert.equal(recStack.attrs.get('attributeModifier')?.getText(), 'this.pressFeedback()');
  assert.equal(recStack.attrs.get('hitTestBehavior')?.getText(), 'HitTestMode.None');
  const [feedbackCall] = findNodes(methodNode(recoveryTree, 'pressFeedback'),
    n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback');
  assert.equal(feedbackCall.arguments[5]?.getText(), 'this.pressPointer >= 0',
    'inner non-hit-tested Stack must drive pressed tint via paintPressed');
  assert.equal(feedbackCall.arguments[6]?.kind, ts.SyntaxKind.FalseKeyword);
});

test('LayoutInvariantEvaluator R5 admits a 32x32vp source-switch-close disc with projected 44vp hitTargetVp', () => {
  const painted = { x: 318, y: 156, width: 32, height: 32 };
  const projected = projectLayoutInvariantHitTarget(painted, 44);
  assert.deepEqual(projected, { x: 312, y: 150, width: 44, height: 44 });

  const closeNode: LayoutInvariantNode = {
    tag: { role: 'key-control', id: 'source-switch-close', modalControl: true, hitTargetVp: 44 },
    bounds: painted,
    hitTarget: projected,
    opacity: 1,
    enabled: true,
  };
  const drawerNode: LayoutInvariantNode = {
    tag: { role: 'modal-overlay', id: 'source-switch', active: true, expectsModalControl: true },
    opacity: 1,
  };
  const sample: LayoutInvariantSample = {
    safeTopVp: 24,
    fontScale: 1,
    nodes: [drawerNode, closeNode],
    scanComplete: true,
    requiresHeader: false,
    requiresControl: false,
    requiresFirstContent: false,
    modalOpen: true,
    recoveryPending: false,
    checkRecovery: false,
  };
  const ok = evaluateLayoutInvariants(sample);
  assert.deepEqual(ok.violations, []);
  assert.deepEqual(ok.missing, []);
  assert.ok(ok.observedRules.includes('R5'));

  const missingHit = evaluateLayoutInvariants({
    ...sample,
    nodes: [drawerNode, { ...closeNode, hitTarget: undefined }],
  });
  assert.deepEqual(missingHit.violations.map(v => [v.rule, v.nodeId]), [['R5', 'source-switch-close']]);
});
