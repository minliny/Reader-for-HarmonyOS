import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  resolveAutoPageMountEffect,
  resolveMoreSheetClosePlan,
  resolveMoreSheetTemporaryLayerDispatch,
  shouldRunAutoPagePulse,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlMoreSheetState.ts';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('ReaderControlAutoPageContent mounts in moreSheetMode while keeping font warmup and pulse gated', () => {
  assert.deepEqual(resolveAutoPageMountEffect('none', false), { markMounted: true, prepareFonts: true });
  assert.deepEqual(resolveAutoPageMountEffect('none', true), { markMounted: true, prepareFonts: false });
  assert.deepEqual(resolveAutoPageMountEffect('quick', false), { markMounted: false, prepareFonts: false });
  assert.deepEqual(resolveAutoPageMountEffect('full', true), { markMounted: false, prepareFonts: false });

  assert.equal(
    shouldRunAutoPagePulse({
      mounted: true,
      moreSheetMode: false,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'running',
      actionable: true,
    }),
    true,
  );
  assert.equal(
    shouldRunAutoPagePulse({
      mounted: true,
      moreSheetMode: true,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'running',
      actionable: true,
    }),
    false,
  );
  assert.equal(
    shouldRunAutoPagePulse({
      mounted: false,
      moreSheetMode: false,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'running',
      actionable: true,
    }),
    false,
  );
});

test('MoreDetailsModuleContent temporaryLayer dispatches inactive when active=false and closeMoreSheet orders dismiss before clearing', () => {
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, 'tts', 'tts', true),
    {
      accept: true,
      moreEditorOpen: true,
      intent: { kind: 'temporaryLayerChange', active: true, layer: 'modal' },
    },
  );
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, 'tts', 'tts', false),
    {
      accept: true,
      moreEditorOpen: false,
      intent: { kind: 'temporaryLayerChange', active: false, layer: '' },
    },
  );
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(false, 'tts', 'tts', false),
    { accept: false, moreEditorOpen: false },
  );
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, 'autoPage', 'tts', true),
    { accept: false, moreEditorOpen: false },
  );

  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 3,
      activeGeneration: 3,
      visible: true,
      mode: 'tts',
      editorOpen: true,
    }),
    {
      close: true,
      stopTtsAudition: true,
      dismissEditor: true,
      nextVisible: false,
      nextEditorOpen: false,
    },
  );
  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 3,
      activeGeneration: 3,
      visible: true,
      mode: 'appearance',
      editorOpen: false,
    }),
    {
      close: true,
      stopTtsAudition: false,
      dismissEditor: false,
      nextVisible: false,
      nextEditorOpen: false,
    },
  );
  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 2,
      activeGeneration: 3,
      visible: true,
      mode: 'tts',
      editorOpen: true,
    }),
    {
      close: false,
      stopTtsAudition: false,
      dismissEditor: false,
      nextVisible: true,
      nextEditorOpen: true,
    },
  );
});

test('AutoPageContent and ControlPanelHost SDK AST wire mount gating, try/catch animateTo, temporaryLayer, closeMoreSheet, and 44vp grabber touch region', (t) => {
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

  const autoPageTree = parse('entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets');
  const appear = findNodes(autoPageTree, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === 'aboutToAppear')[0];
  assert.ok(findNodes(appear, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveAutoPageMountEffect').length === 1);
  const syncPulse = findNodes(autoPageTree, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === 'syncPulse')[0];
  assert.ok(findNodes(syncPulse, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'shouldRunAutoPagePulse').length === 1);
  const tryStmt = findNodes(syncPulse, (n) => ts.isTryStatement(n))[0];
  assert.ok(tryStmt?.catchClause, 'syncPulse animateTo must be guarded by try/catch');

  const hostTree = parse('entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets');
  const createModuleScene = findNodes(hostTree, (n) =>
    ts.isMethodDeclaration(n) && n.name?.getText() === 'createModuleScene')[0];
  assert.ok(findNodes(createModuleScene, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveMoreSheetTemporaryLayerDispatch').length === 1);
  const closeMoreSheet = findNodes(hostTree, (n) =>
    ts.isMethodDeclaration(n) && n.name?.getText() === 'closeMoreSheet')[0];
  assert.ok(findNodes(closeMoreSheet, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveMoreSheetClosePlan').length === 1);
  const grip = findNodes(hostTree, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === 'Grip')[0];
  const unionCalls = findNodes(grip, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'readerUnionTouchRegion');
  assert.equal(unionCalls.length, 1);
  assert.deepEqual(unionCalls[0].arguments.map((a: any) => a.getText()), ["'100%'", '26']);
});
