import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  resolveReaderButtonEffectiveEnabled,
  resolveReaderLegacyMinWidth,
} from '../../entry/src/main/ets/common/ReaderButtonState.ts';
import { resolveReaderNativeSheetFallbackDecision } from '../../entry/src/main/ets/common/ReaderBottomSheetFallback.ts';
import {
  probeHarmonyCapabilities,
  resolveReaderSurfaceMaterial,
  type HarmonyCapabilityPort,
  type ReaderNavigationPreferences,
} from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { SEARCH_CONTROL_MIN_TARGET } from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const NATIVE_PREFS: ReaderNavigationPreferences = {
  override: 'systemNative',
  renderMode: 'quality',
};

const API26_PORT: HarmonyCapabilityPort = {
  distributionVersion: () => 260000,
  api26: () => true,
  navigation: () => true,
  material: (api26: boolean) => (api26 ? 'immersive' : 'adaptive'),
  grip: () => true,
  surfaceMaterial: () => true,
  materialLevel: () => 'exquisite',
};

test('ReaderButtonState disables press/click while isBusy=true and enforces 44vp minimum width when spec omits minWidth', () => {
  assert.equal(resolveReaderButtonEffectiveEnabled(true, false), true);
  assert.equal(resolveReaderButtonEffectiveEnabled(true, true), false);
  assert.equal(resolveReaderButtonEffectiveEnabled(false, false), false);
  assert.equal(resolveReaderButtonEffectiveEnabled(false, true), false);

  assert.equal(SEARCH_CONTROL_MIN_TARGET, 44);
  assert.equal(resolveReaderLegacyMinWidth(undefined, SEARCH_CONTROL_MIN_TARGET), 44);
  assert.equal(resolveReaderLegacyMinWidth(0, SEARCH_CONTROL_MIN_TARGET), 44);
  assert.equal(resolveReaderLegacyMinWidth(32, SEARCH_CONTROL_MIN_TARGET), 44);
  assert.equal(resolveReaderLegacyMinWidth(44, SEARCH_CONTROL_MIN_TARGET), 44);
  assert.equal(resolveReaderLegacyMinWidth(88, SEARCH_CONTROL_MIN_TARGET), 88);
  assert.equal(resolveReaderLegacyMinWidth(Number.NaN, SEARCH_CONTROL_MIN_TARGET), 44);
});

test('ReaderBottomSheet fallback resolves frosted or solid non-native paint when native sheet material application fails', () => {
  const capabilities = probeHarmonyCapabilities(API26_PORT);
  const requestedNative = resolveReaderSurfaceMaterial('modalSheet', NATIVE_PREFS, capabilities, 'day', 'day');
  assert.equal(requestedNative.native, true);

  // When native succeeds, keep native decision intact.
  const applied = resolveReaderNativeSheetFallbackDecision(requestedNative, true, true);
  assert.equal(applied.native, true);

  // When native fails (appliedNative = false) and frosted fallback is allowed, switch to frosted fallback.
  const frostedFallback = resolveReaderNativeSheetFallbackDecision(requestedNative, false, true);
  assert.equal(frostedFallback.native, false);
  assert.equal(frostedFallback.frosted, true);

  // When native fails (appliedNative = false) and frosted fallback is disallowed, switch to solid fallback.
  const solidFallback = resolveReaderNativeSheetFallbackDecision(requestedNative, false, false);
  assert.equal(solidFallback.native, false);
  assert.equal(solidFallback.frosted, false);

  // Performance-mode native request falling back must stay non-frosted solid.
  const perfFallback = resolveReaderNativeSheetFallbackDecision(
    { ...requestedNative, performanceMode: true },
    false,
    true,
  );
  assert.equal(perfFallback.native, false);
  assert.equal(perfFallback.frosted, false);
});

test('ReaderButton and ReaderBottomSheet SDK AST wire isBusy gating, legacy 44vp minWidth, and native sheet fallback', (t) => {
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

  const buttonTree = parse('entry/src/main/ets/ui/controls/ReaderButton.ets');
  const isBusyProp = findNodes(buttonTree, (n) => ts.isPropertyDeclaration(n) && n.name?.getText() === 'isBusy')[0];
  assert.ok(isBusyProp);
  const decorators = ts.getDecorators(isBusyProp) ?? [];
  assert.ok(decorators.some((d: any) =>
    ts.isCallExpression(d.expression) &&
    d.expression.expression.getText() === 'Watch' &&
    d.expression.arguments[0]?.text === 'resetPress'));

  const frameModifier = findNodes(buttonTree, (n) =>
    ts.isClassDeclaration(n) && n.name?.getText() === 'ReaderButtonFrameModifier')[0];
  const applyNormal = findNodes(frameModifier, (n) =>
    ts.isMethodDeclaration(n) && n.name?.getText() === 'applyNormalAttribute')[0];
  assert.ok(findNodes(applyNormal, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveReaderLegacyMinWidth').length === 1);

  for (const fnName of ['effectiveEnabled', 'observePress', 'commit']) {
    const method = findNodes(buttonTree, (n) => ts.isMethodDeclaration(n) && n.name?.getText() === fnName)[0];
    assert.ok(method, fnName);
    if (fnName === 'effectiveEnabled') {
      assert.ok(findNodes(method, (n) =>
        ts.isCallExpression(n) && n.expression.getText() === 'resolveReaderButtonEffectiveEnabled').length === 1);
    } else {
      assert.ok(findNodes(method, (n) =>
        ts.isCallExpression(n) && n.expression.getText() === 'this.effectiveEnabled').length === 1);
    }
  }

  const sheetTree = parse('entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets');
  const nativeSheetOpts = findNodes(sheetTree, (n) =>
    ts.isMethodDeclaration(n) && n.name?.getText() === 'nativeSheetOptions')[0];
  assert.ok(nativeSheetOpts);
  assert.ok(findNodes(nativeSheetOpts, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'applyReaderSheetMaterial').length === 1);
  assert.ok(findNodes(nativeSheetOpts, (n) =>
    ts.isCallExpression(n) && n.expression.getText() === 'resolveReaderNativeSheetFallbackDecision').length === 1);
  assert.ok(findNodes(nativeSheetOpts, (n) =>
    ts.isPropertyAccessExpression(n) && n.getText() === 'BlurStyle.COMPONENT_THICK').length === 1);
});
