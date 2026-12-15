import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveSyncHistoryListMaxHeight } from '../../entry/src/main/ets/features/sync/presentation/SyncHistoryBudget.ts';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('resolveSyncHistoryListMaxHeight scales with window height across compact, landscape, narrow, and wide viewports', () => {
  // Compact / landscape window heights (350vp, 366vp) stay well below 360vp so the list does not overflow.
  assert.equal(resolveSyncHistoryListMaxHeight(350), 152);
  assert.equal(resolveSyncHistoryListMaxHeight(366), 165);
  assert.equal(resolveSyncHistoryListMaxHeight(280), 140);

  // Standard portrait phone and wide/tablet viewports cap cleanly at 360vp.
  assert.equal(resolveSyncHistoryListMaxHeight(780), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(844), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(1200), 360);

  // Invalid/unset window height falls back to 780vp baseline -> 360vp cap.
  assert.equal(resolveSyncHistoryListMaxHeight(0), 360);
  assert.equal(resolveSyncHistoryListMaxHeight(Number.NaN), 360);
});

test('SyncSurface SDK AST replaces hardcoded 360vp cap with window-height-scaled historyListMaxHeight', (t) => {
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

  const tree = parse('entry/src/main/ets/features/sync/ui/SyncSurface.ets');
  const syncPage = findNodes(tree, (n) => n.kind === ts.SyntaxKind.StructDeclaration && n.name?.text === 'SyncPage')[0];
  assert.ok(syncPage);
  const budgetMethod = findNodes(syncPage, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === 'historyListMaxHeight')[0];
  assert.ok(budgetMethod);
  assert.ok(findNodes(budgetMethod, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveSyncHistoryListMaxHeight').length === 1);
  const contentMethod = findNodes(syncPage, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === 'content')[0];
  const constraintCalls = findNodes(contentMethod, (n) =>
    ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'constraintSize');
  assert.equal(constraintCalls.length, 1);
  assert.equal(constraintCalls[0].arguments[0].getText(), '{ maxHeight: this.historyListMaxHeight() }');
});
