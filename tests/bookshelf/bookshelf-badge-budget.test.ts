import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatBookshelfUnreadBadge } from '../../entry/src/main/ets/features/bookshelf/presentation/BookshelfBadgeFormat.ts';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('formatBookshelfUnreadBadge caps display text at 99+ while preserving exact count in accessibilityText', () => {
  assert.deepEqual(formatBookshelfUnreadBadge(undefined), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(0), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(-3), { visible: false, text: '', accessibilityText: '' });
  assert.deepEqual(formatBookshelfUnreadBadge(Number.NaN), { visible: false, text: '', accessibilityText: '' });

  assert.deepEqual(formatBookshelfUnreadBadge(1), {
    visible: true,
    text: '更新 1 章',
    accessibilityText: '更新 1 章',
  });
  assert.deepEqual(formatBookshelfUnreadBadge(99), {
    visible: true,
    text: '更新 99 章',
    accessibilityText: '更新 99 章',
  });
  assert.deepEqual(formatBookshelfUnreadBadge(100), {
    visible: true,
    text: '更新 99+ 章',
    accessibilityText: '更新 100 章',
  });
  assert.deepEqual(formatBookshelfUnreadBadge(1000), {
    visible: true,
    text: '更新 99+ 章',
    accessibilityText: '更新 1000 章',
  });
});

test('BookshelfScene sharedCover SDK AST wires formatBookshelfUnreadBadge for display text and accessibilityText', (t) => {
  const etsLoader = resolveHarmonyTool('etsLoader', { cwd: REPO_ROOT, required: false });
  if (etsLoader === undefined && isHermeticHarmonyT0Ci({
    repoRoot: REPO_ROOT,
    explicitKeys: [...SDK_KEYS, 'READER_ETS_LOADER_ROOT', 'READER_DEVECO_HOME', 'DEVECO_HOME'],
  })) {
    t.skip('NOT_RUN: Harmony SDK etsLoader unavailable in hermetic CI T0');
    return;
  }

  const { ts, parse } = createHarmonyEtsParser({ cwd: REPO_ROOT });
  const findNodes = (root: unknown, predicate: (node: any) => boolean): any[] => {
    const out: any[] = [];
    const visit = (node: any): void => {
      if (!node || typeof node !== 'object') return;
      if (predicate(node)) out.push(node);
      ts.forEachChild(node, visit);
    };
    visit(root);
    return out;
  };

  const tree = parse('entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets');
  const sharedCover = findNodes(tree, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === 'sharedCover')[0];
  assert.ok(sharedCover);
  const badgeCalls = findNodes(sharedCover, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'formatBookshelfUnreadBadge');
  assert.ok(badgeCalls.length >= 3);
  const a11yCalls = findNodes(sharedCover, (n) =>
    ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'accessibilityText');
  assert.equal(a11yCalls.length, 1);
  assert.match(a11yCalls[0].arguments[0].getText(), /formatBookshelfUnreadBadge\(this\.book\.unreadCount\)\.accessibilityText/);
});
