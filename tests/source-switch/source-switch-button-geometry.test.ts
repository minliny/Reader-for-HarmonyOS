import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const { ts, parse } = createHarmonyEtsParser({ cwd: REPO_ROOT });

function findNodes(root: any, predicate: (node: any) => boolean): any[] {
  const out: any[] = [];
  const visit = (node: any): void => {
    if (predicate(node)) out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return out;
}

function methodNode(tree: any, name: string): any {
  const [found] = findNodes(tree, node => ts.isMethodDeclaration(node) && node.name?.getText() === name);
  assert.ok(found, `Expected method ${name}`);
  return found;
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
        attrs.set(name, cur.arguments);
      }
      return { component, attrs };
    });
}

test('SourceSwitchPanel restores compact control visual geometry, native radii, R5 hitTargetVp, and P1-1 hitTestBehavior', () => {
  const rel = 'entry/src/main/ets/features/source/ui/SourceSwitchPanel.ets';
  const tree = parse(rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));

  for (const [name, expectedExpr] of [
    ['refreshHeight', 'readerScaledControlHeight(32, SOURCE_SWITCH_VISUAL.discoveryActionLineHeight, this.fontScale)'],
    ['filterHeight', 'sourceSwitchNovelFilterRowHeight(this.fontScale)'],
    ['sortHeight', 'readerScaledControlHeight(22, 16, this.fontScale)'],
  ]) {
    const [ret] = findNodes(methodNode(tree, name), ts.isReturnStatement);
    assert.equal(ret.expression.getText(), expectedExpr, `${name} return expression`);
  }

  const [sortBtn] = componentChains(methodNode(tree, 'sortPill'), 'Button');
  assert.equal(sortBtn.attrs.get('controlSize')?.[0]?.getText(), 'this.sortHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(sortBtn.attrs.get('height')?.[0]?.getText(), 'this.sortHeight()');
  assert.equal(sortBtn.attrs.get('responseRegion')?.[0]?.getText(), "readerUnionTouchRegion('100%', this.sortHeight())");
  assert.equal(sortBtn.attrs.get('hitTestBehavior')?.[0]?.getText(),
    'this.isCurrent($$.scope.scopeId) ? HitTestMode.Default : HitTestMode.None');

  const headingBtns = componentChains(methodNode(tree, 'drawerHeading'), 'Button');
  assert.equal(headingBtns.length, 2);
  const [refreshBtn, closeBtn] = headingBtns;
  assert.equal(refreshBtn.attrs.get('controlSize')?.[0]?.getText(), 'this.refreshHeight() < 44 ? ControlSize.SMALL : ControlSize.NORMAL');
  assert.equal(refreshBtn.attrs.get('height')?.[0]?.getText(), 'this.refreshHeight()');
  assert.equal(refreshBtn.attrs.get('responseRegion')?.[0]?.getText(), "readerUnionTouchRegion('100%', this.refreshHeight())");
  assert.equal(refreshBtn.attrs.get('hitTestBehavior')?.[0]?.getText(),
    'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None');

  assert.equal(closeBtn.attrs.get('controlSize')?.[0]?.getText(), 'ControlSize.SMALL');
  assert.equal(closeBtn.attrs.get('width')?.[0]?.getText(), '32');
  assert.equal(closeBtn.attrs.get('height')?.[0]?.getText(), '32');
  assert.equal(closeBtn.attrs.get('responseRegion')?.[0]?.getText(), 'readerUnionTouchRegion(32, 32)');
  assert.equal(closeBtn.attrs.get('hitTestBehavior')?.[0]?.getText(),
    'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None');
  const [closeHitTarget] = findNodes(closeBtn.attrs.get('customProperty')?.[1],
    n => ts.isPropertyAssignment(n) && n.name.getText() === 'hitTargetVp');
  assert.equal(closeHitTarget?.initializer.getText(), '44');

  const [clearBtn] = componentChains(methodNode(tree, 'drawerFilter'), 'Button');
  assert.equal(clearBtn.attrs.get('controlSize')?.[0]?.getText(), 'ControlSize.SMALL');
  assert.equal(clearBtn.attrs.get('width')?.[0]?.getText(), '24');
  assert.equal(clearBtn.attrs.get('height')?.[0]?.getText(), '24');
  assert.equal(clearBtn.attrs.get('responseRegion')?.[0]?.getText(), 'readerUnionTouchRegion(24, 24)');
  assert.equal(clearBtn.attrs.get('hitTestBehavior')?.[0]?.getText(),
    'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None');

  for (const btn of [sortBtn, closeBtn, clearBtn]) {
    const feedback = btn.attrs.get('attributeModifier')?.[0];
    assert.ok(ts.isNewExpression(feedback) && feedback.expression.getText() === 'ReaderPressFeedback');
    assert.equal(feedback.arguments[2]?.getText(), "'native'");
    assert.equal(feedback.arguments[3]?.getText(), "'native'");
  }

  const candidateFeedbacks = findNodes(methodNode(tree, 'drawer'),
    n => ts.isNewExpression(n) && n.expression.getText() === 'ReaderPressFeedback');
  assert.equal(candidateFeedbacks.length, 1);
  assert.equal(candidateFeedbacks[0].arguments[6]?.kind, ts.SyntaxKind.FalseKeyword);
  const candidateHitGates = findNodes(methodNode(tree, 'drawer'),
    n => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'hitTestBehavior');
  assert.ok(candidateHitGates.some(c =>
    c.arguments[0]?.getText() === 'this.isCurrent($$.scopeId) ? HitTestMode.Default : HitTestMode.None'));
});
