import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveReaderButtonEffectiveEnabled,
  resolveReaderLegacyMinWidth,
} from '../../entry/src/main/ets/common/ReaderButtonState.ts';
import {
  resolveReaderBottomSheetChromeScrimNative,
  resolveReaderBottomSheetMaterialAndScrim,
  resolveReaderNativeSheetFallbackDecision,
} from '../../entry/src/main/ets/common/ReaderBottomSheetFallback.ts';
import {
  probeHarmonyCapabilities,
  resolveReaderModalScrimColor,
  resolveReaderSurfaceMaterial,
  type HarmonyCapabilityPort,
  type ReaderNavigationPreferences,
} from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { SEARCH_CONTROL_MIN_TARGET } from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';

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
  assert.equal(resolveReaderLegacyMinWidth(undefined, 0), 44);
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

  // Non-native requests stay unchanged regardless of appliedNative.
  const nonNativeFrosted = { ...requestedNative, native: false, frosted: true };
  assert.deepEqual(resolveReaderNativeSheetFallbackDecision(nonNativeFrosted, false, false), nonNativeFrosted);
});

test('ReaderBottomSheet maskColor and window chrome share the exact effective useNativeScrim decision on native success and fallback', () => {
  const capabilities = probeHarmonyCapabilities(API26_PORT);
  const requestedNative = resolveReaderSurfaceMaterial('modalSheet', NATIVE_PREFS, capabilities, 'day', 'day');
  assert.equal(requestedNative.native, true);

  const standardScrim = '#3D000000';

  // 1. Native sheet application succeeds: both maskColor and window chrome receive useNativeScrim = true.
  const nativeApplied = resolveReaderBottomSheetMaterialAndScrim(true, requestedNative, true, true);
  assert.equal(nativeApplied.effectiveMaterial.native, true);
  assert.equal(nativeApplied.useNativeScrim, true);
  const chromeNativeSuccess = resolveReaderBottomSheetChromeScrimNative(
    true,
    requestedNative,
    nativeApplied.useNativeScrim,
  );
  assert.equal(chromeNativeSuccess, nativeApplied.useNativeScrim);
  assert.equal(
    resolveReaderModalScrimColor(NATIVE_PREFS, 'day', standardScrim, false, nativeApplied.useNativeScrim, true, false),
    resolveReaderModalScrimColor(NATIVE_PREFS, 'day', standardScrim, false, chromeNativeSuccess, true, false),
  );

  // 2. Native sheet application fails (appliedNative = false) with frosted fallback: both useNativeScrim = false (scrim blur/tint enabled, not suppressed as native).
  const frostedFallback = resolveReaderBottomSheetMaterialAndScrim(true, requestedNative, false, true);
  assert.equal(frostedFallback.effectiveMaterial.native, false);
  assert.equal(frostedFallback.effectiveMaterial.frosted, true);
  assert.equal(frostedFallback.useNativeScrim, false);
  const chromeFrostedFallback = resolveReaderBottomSheetChromeScrimNative(
    true,
    requestedNative,
    frostedFallback.useNativeScrim,
  );
  assert.equal(chromeFrostedFallback, frostedFallback.useNativeScrim);
  assert.equal(chromeFrostedFallback, false);
  assert.equal(
    resolveReaderModalScrimColor(NATIVE_PREFS, 'day', standardScrim, false, frostedFallback.useNativeScrim, true, false),
    resolveReaderModalScrimColor(NATIVE_PREFS, 'day', standardScrim, false, chromeFrostedFallback, true, false),
  );
  assert.notEqual(
    resolveReaderModalScrimColor(NATIVE_PREFS, 'day', standardScrim, false, chromeFrostedFallback, true, false),
    resolveReaderModalScrimColor(NATIVE_PREFS, 'day', standardScrim, false, true, true, false),
    'fallback scrim must differ from native scrim so status bar chrome stays synced with sheet mask',
  );

  // 3. Native sheet application fails (appliedNative = false) with solid frame fallback: both useNativeScrim = false.
  const solidFallback = resolveReaderBottomSheetMaterialAndScrim(true, requestedNative, false, false);
  assert.equal(solidFallback.effectiveMaterial.native, false);
  assert.equal(solidFallback.effectiveMaterial.frosted, false);
  assert.equal(solidFallback.useNativeScrim, false);
  assert.equal(
    resolveReaderBottomSheetChromeScrimNative(true, requestedNative, solidFallback.useNativeScrim),
    solidFallback.useNativeScrim,
  );

  // 4. Non-native cover presentation (usesNativeSheet = false): chrome always receives false even if effectiveNativeMaterial is undefined or stale true.
  const nonNativeRes = resolveReaderBottomSheetMaterialAndScrim(false, requestedNative, true, true);
  assert.equal(nonNativeRes.useNativeScrim, false);
  assert.equal(resolveReaderBottomSheetChromeScrimNative(false, requestedNative, undefined), false);
  assert.equal(resolveReaderBottomSheetChromeScrimNative(false, requestedNative, true), false);
});
