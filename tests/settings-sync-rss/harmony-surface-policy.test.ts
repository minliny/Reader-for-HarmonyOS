import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readerCustomTabIconResource } from '../../entry/src/main/ets/app/navigation/ReaderMainTabs.ts';
import {
  adoptReaderNavigationAppearance,
  canUseReaderNativeHostSurface,
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  probeHarmonyCapabilities,
  resolveReaderBottomNavigationPaint,
  resolveReaderModalScrimSpec,
  resolveReaderNavigationRailPaint,
  resolveReaderNavigationAppearance,
  resolveReaderCustomSurfacePaint,
  resolveReaderSurfaceMaterial,
  resolveReaderSurfacePaintPolicy,
  shouldBlurBackdrop,
  type HarmonyCapabilityPort,
  type ReaderNavigationPreferences,
  type ReaderSurfaceMaterialRole,
} from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
import { readerNativeHeaderFrameStyle, readerNativeScrolledHeaderSolid, readerNativeScrolledHeaderTint }
  from '../../entry/src/main/ets/ui/layout/ReaderFrameStyle.ts';
import { READER_NO_SURFACE_SHADOW, readerControlPanelLayerPaint, readerNativeSheetSurfacePaint,
  readerSessionCapsuleSurfacePaint, readerSurfaceLayerSpec }
  from '../../entry/src/main/ets/ui/surfaces/ReaderReadingPanelPaint.ts';

const api26Port: HarmonyCapabilityPort = {
  distributionVersion: () => 260000,
  api26: () => true,
  navigation: () => true,
  material: () => 'immersive',
  grip: () => false,
  surfaceMaterial: () => true,
};
const nativePreferences: ReaderNavigationPreferences = { override: 'systemNative', renderMode: 'quality' };
const api26Capabilities = probeHarmonyCapabilities(api26Port);
const roleSpecs = [
  ['navigationBar', 'thin', false],
  ['chromeBar', 'regular', false],
  ['floatingDock', 'regular', false],
  ['sessionCapsule', 'ultraThin', true],
  ['controlPanel', 'thick', false],
  ['popoverMenu', 'thick', false],
  ['modalSheet', 'ultraThick', false],
] as const satisfies ReadonlyArray<readonly [ReaderSurfaceMaterialRole, string, boolean]>;

test('floating glass uses the navigation material tiers with a themed fallback for unsupported hosts', () => {
  const older = probeHarmonyCapabilities({ ...api26Port, distributionVersion: () => 60100 });
  for (const scheme of ['day', 'night']) {
    assert.equal(resolveReaderSurfacePaintPolicy('navigationBar', 'nativeHost', nativePreferences,
      api26Capabilities, scheme, scheme).strategy, 'native');
    assert.equal(resolveReaderSurfacePaintPolicy('navigationBar', 'nativeHost', nativePreferences,
      older, scheme, scheme).strategy, 'frostedFallback');
    assert.equal(resolveReaderSurfacePaintPolicy('navigationBar', 'customContainer', nativePreferences,
      api26Capabilities, scheme, scheme).strategy, 'frostedFallback');
    assert.equal(resolveReaderSurfacePaintPolicy('navigationBar', 'nativeHost',
      { override: 'systemNative', renderMode: 'performance' }, api26Capabilities, scheme, scheme).strategy, 'solidFallback');
  }
  assert.equal(resolveReaderSurfacePaintPolicy('navigationBar', 'nativeHost', nativePreferences,
    api26Capabilities, 'night', 'day').strategy, 'frostedFallback');
  assert.equal(resolveReaderSurfacePaintPolicy('navigationBar', 'nativeHost', { override: 'unset', renderMode: 'quality' },
    api26Capabilities, 'night', 'night').strategy, 'solidFallback');
});

test('native scrolled header paint is distinct from paper in both schemes', () => {
  for (const [scheme, tint, backing] of [['day', '#CCF5EEE2', '#FFF8F2E8'], ['night', '#D1242B27', '#FF242B27']]) {
    const paper = readerAppColor('TOK_PAPER', scheme);
    const solid = readerNativeScrolledHeaderSolid(scheme);
    assert.equal(readerNativeScrolledHeaderTint(scheme), tint);
    assert.notEqual(tint.slice(3), paper.slice(3));
    assert.equal(solid, backing);
    assert.notEqual(solid, paper);
  }
});

test('fixed header frame retains the safe inset while backdrop paint follows its state', () => {
  const solid = readerNativeScrolledHeaderSolid('night');
  const tint = readerNativeScrolledHeaderTint('night');
  const scrolledQuality = readerNativeHeaderFrameStyle('night', nativePreferences, true, 32, api26Capabilities);
  const scrolledPerformance = readerNativeHeaderFrameStyle('night',
    { override: 'systemNative', renderMode: 'performance' }, true, 32, api26Capabilities);
  const scrolledClassic = readerNativeHeaderFrameStyle('night',
    { override: 'unset', renderMode: 'quality' }, true, 32, api26Capabilities);
  const atTop = readerNativeHeaderFrameStyle('night', nativePreferences, false, 32, api26Capabilities);
  for (const style of [scrolledQuality, scrolledPerformance, scrolledClassic, atTop]) {
    assert.equal(style.clip, false);
    assert.equal(style.topSafeInset, 32);
  }
  assert.equal(scrolledQuality.blurRadius, 18);
  assert.equal(scrolledQuality.blurColor, tint);
  assert.equal(scrolledQuality.backgroundColor, solid);
  assert.equal(scrolledPerformance.backgroundColor, solid);
  assert.equal(scrolledPerformance.blurRadius, 0);
  assert.equal(scrolledClassic.blurRadius, 0);
  assert.equal(atTop.backgroundColor, '#00000000');
  assert.equal(atTop.blurRadius, 0);
  assert.equal(atTop.bottomDividerColor, '');
});

test('custom navigation uses native tab icon variants only on frosted surfaces', () => {
  for (const [tab, icon] of [['bookshelf', 'library'], ['discover', 'compass'], ['settings', 'settings']]) {
    for (const [scheme, themeSuffix] of [['day', ''], ['night', '_theme_night']]) {
      for (const [active, state] of [[true, 'active'], [false, 'outline']] as const) {
        const prefix = `bookshelf_${icon}_`;
        assert.equal(readerCustomTabIconResource(tab, active, scheme, true), `${prefix}native_${state}${themeSuffix}`);
        assert.equal(readerCustomTabIconResource(tab, active, scheme, false), `${prefix}${state}${themeSuffix}`);
      }
    }
  }
});

test('API 26 immersive capability requires a successful platform probe and non-degraded material level', () => {
  assert.equal(api26Capabilities.api26, true);
  assert.equal(api26Capabilities.immersiveSurfaceMaterial, true);
  assert.equal(probeHarmonyCapabilities({ ...api26Port, surfaceMaterial: () => false }).immersiveSurfaceMaterial, false);
  assert.equal(probeHarmonyCapabilities({ ...api26Port, surfaceMaterial: undefined }).immersiveSurfaceMaterial, false);
  assert.equal(probeHarmonyCapabilities({ ...api26Port, materialLevel: () => 'disabled' }).immersiveSurfaceMaterial, false);
  assert.equal(probeHarmonyCapabilities({ ...api26Port, materialLevel: () => 'smooth' }).immersiveSurfaceMaterial, false);
  assert.equal(probeHarmonyCapabilities({ ...api26Port, materialLevel: () => 'gentle' }).immersiveSurfaceMaterial, true);
  assert.equal(probeHarmonyCapabilities({ ...api26Port, surfaceMaterial: () => {
    throw new Error('platform probe failed');
  } }).immersiveSurfaceMaterial, false);
});

test('API 23 and rejected API 26 checks never call the immersive material probe', () => {
  let calls = 0;
  const surfaceMaterial = () => { calls += 1; return true; };
  const api23 = probeHarmonyCapabilities({ ...api26Port, distributionVersion: () => 60100, surfaceMaterial });
  assert.equal(api23.api23, true);
  assert.equal(api23.api26, false);
  assert.equal(api23.immersiveSurfaceMaterial, false);
  const rejected = probeHarmonyCapabilities({ ...api26Port, api26: () => false, surfaceMaterial });
  assert.equal(rejected.api26, false);
  assert.equal(rejected.immersiveSurfaceMaterial, false);
  assert.equal(calls, 0);
});

test('seven surface roles use the requested thickness and light interaction in day and night', () => {
  for (const scheme of ['day', 'night']) {
    for (const [role, style, interactive] of roleSpecs) {
      assert.deepEqual(resolveReaderSurfaceMaterial(role, nativePreferences, api26Capabilities, scheme, scheme),
        { native: true, frosted: false, style, interactive, performanceMode: false }, `${role} in ${scheme}`);
    }
  }
});

test('each failed gate falls back from immersive to adaptive HDS or frosted glass in native quality mode', () => {
  const unsupported = probeHarmonyCapabilities({ ...api26Port, surfaceMaterial: () => false });
  const cases = [
    [nativePreferences, unsupported, 'day', 'day', 'adaptive'],
    [nativePreferences, { ...api26Capabilities, api26: false }, 'day', 'day', 'adaptive'],
    [nativePreferences, api26Capabilities, 'day', 'night', 'unified'],
    [nativePreferences, api26Capabilities, 'other', 'other', 'unified'],
  ] as const;
  assert.equal(resolveReaderNavigationAppearance(nativePreferences, api26Capabilities, 'day', 'day'), 'immersive');
  for (const [preferences, capabilities, app, system, expectedAppearance] of cases) {
    assert.equal(resolveReaderNavigationAppearance(preferences, capabilities, app, system), expectedAppearance);
    for (const [role] of roleSpecs) {
      const decision = resolveReaderSurfaceMaterial(role, preferences, capabilities, app, system);
      assert.equal(decision.native, false, role);
      assert.equal(decision.frosted, true, role);
      assert.equal(decision.performanceMode, false, role);
    }
  }
  assert.equal(adoptReaderNavigationAppearance('immersive', 'unified', true), 'unified');
  assert.equal(adoptReaderNavigationAppearance('unified', 'immersive', true), 'unified');
});

test('ArkUI can paint the Reader navigation renderer without HDS immersive support', () => {
  const capabilities = probeHarmonyCapabilities({ ...api26Port, navigation: () => false });
  assert.equal(resolveReaderNavigationAppearance(nativePreferences, capabilities, 'day', 'day'), 'unified');
  assert.equal(resolveReaderSurfaceMaterial('chromeBar', nativePreferences, capabilities, 'day', 'day').native, true);
  assert.equal(resolveReaderSurfaceMaterial('navigationBar', nativePreferences, capabilities, 'day', 'day').native, true);
});

test('appearance and render mode form a 3-tier matrix across API 26 and non-API 26 hardware', () => {
  const api24Capabilities = probeHarmonyCapabilities({ ...api26Port, distributionVersion: () => 60101, api26: () => false });
  for (const override of ['unset', 'systemNative'] as const) {
    for (const renderMode of ['quality', 'performance'] as const) {
      const preferences: ReaderNavigationPreferences = { override, renderMode };
      const quality = renderMode === 'quality';
      const native = override === 'systemNative' && quality;
      const frostedFallback = override === 'systemNative' && quality;
      assert.equal(isReaderRealtimeBlurEnabled(preferences), quality);
      assert.equal(isReaderNativeChromeStyle(preferences), override === 'systemNative');
      assert.equal(resolveReaderNavigationAppearance(preferences, api26Capabilities, 'day', 'day'), native ? 'immersive' : 'unified');
      for (const [role, style, interactive] of roleSpecs) {
        const material = resolveReaderSurfaceMaterial(role, preferences, api26Capabilities, 'day', 'day');
        assert.deepEqual(material, { native, frosted: false, style, interactive, performanceMode: !quality }, `${role} api26`);
        assert.equal(shouldBlurBackdrop(preferences, material.native), quality && !native, role);
        const fallbackMaterial = resolveReaderSurfaceMaterial(role, preferences, api24Capabilities, 'day', 'day');
        assert.deepEqual(fallbackMaterial, { native: false, frosted: frostedFallback, style, interactive, performanceMode: !quality }, `${role} api24`);
      }
    }
  }
});

test('canUseReaderNativeHostSurface gates native host surfaces on systemNative and matching day/night schemes', () => {
  for (const appScheme of ['day', 'night', 'other']) {
    for (const systemScheme of ['day', 'night', 'other']) {
      const matched = appScheme === systemScheme && (appScheme === 'day' || appScheme === 'night');
      assert.equal(canUseReaderNativeHostSurface(nativePreferences, appScheme, systemScheme), matched);
      assert.equal(
        canUseReaderNativeHostSurface({ override: 'systemNative', renderMode: 'performance' }, appScheme, systemScheme),
        matched,
      );
      assert.equal(
        canUseReaderNativeHostSurface({ override: 'unset', renderMode: 'quality' }, appScheme, systemScheme),
        false,
      );
    }
  }
});

test('the modal scrim stays one translucent layer with no second full-screen blur', () => {
  const standardScrimColor = '#5C151715';
  const solidScrim = { blurred: false, radiusVp: 0, scrimColor: standardScrimColor };
  for (const [scheme, tint] of [['day', '#3D151715'], ['night', '#6B000000']]) {
    assert.deepEqual(resolveReaderModalScrimSpec(nativePreferences, scheme, standardScrimColor),
      { ...solidScrim, scrimColor: tint });
    assert.deepEqual(resolveReaderModalScrimSpec(nativePreferences, scheme, standardScrimColor, true), solidScrim);
    const performance: ReaderNavigationPreferences = { ...nativePreferences, renderMode: 'performance' };
    assert.deepEqual(resolveReaderModalScrimSpec(performance, scheme, standardScrimColor), solidScrim);
    assert.deepEqual(resolveReaderModalScrimSpec(performance, scheme, standardScrimColor, true), solidScrim);
  }
});

test('resolveReaderSurfacePaintPolicy separates API capability, container support, and fallback strategy across containers', () => {
  const api24Capabilities = probeHarmonyCapabilities({ ...api26Port, distributionVersion: () => 60101, api26: () => false });
  for (const containerKind of ['customContainer', 'nativeHost'] as const) {
    for (const override of ['unset', 'systemNative'] as const) {
      for (const renderMode of ['quality', 'performance'] as const) {
        const preferences: ReaderNavigationPreferences = { override, renderMode };
        const quality = renderMode === 'quality';
        const nativeExpected = override === 'systemNative' && quality;
        const frostedExpected = override === 'systemNative' && quality;
        const api26Policy = resolveReaderSurfacePaintPolicy(
          'navigationBar',
          containerKind,
          preferences,
          api26Capabilities,
          'day',
          'day',
        );
        assert.equal(api26Policy.containerKind, containerKind);
        assert.equal(api26Policy.apiCapable, nativeExpected);
        assert.equal(api26Policy.containerSupportsSystemMaterial, containerKind === 'nativeHost');
        assert.equal(
          api26Policy.strategy,
          nativeExpected && containerKind === 'nativeHost' ? 'native' : frostedExpected ? 'frostedFallback' : 'solidFallback',
        );

        const api24Policy = resolveReaderSurfacePaintPolicy(
          'navigationBar',
          containerKind,
          preferences,
          api24Capabilities,
          'day',
          'day',
        );
        assert.equal(api24Policy.apiCapable, false);
        assert.equal(api24Policy.strategy, frostedExpected ? 'frostedFallback' : 'solidFallback');
      }
    }
  }
});

test('disabled and smooth material levels reject custom frosted paint and stay solid', () => {
  for (const materialLevel of ['disabled', 'smooth'] as const) {
    const capabilities = { ...api26Capabilities, materialLevel } as typeof api26Capabilities;
    const custom = resolveReaderCustomSurfacePaint('controlPanel', nativePreferences, capabilities);
    assert.equal(custom.frosted, false, `${materialLevel} must reject custom frosted paint`);
    const material = resolveReaderSurfaceMaterial('controlPanel', nativePreferences, capabilities, 'day', 'day');
    assert.equal(material.frosted, false, `${materialLevel} must reject the frosted fallback`);
    const policy = resolveReaderSurfacePaintPolicy('controlPanel', 'customContainer', nativePreferences,
      capabilities, 'day', 'day');
    assert.equal(policy.strategy, 'solidFallback', `${materialLevel} must not admit frostedFallback`);
    assert.equal(policy.allowsBlur, false);
    for (const scheme of ['day', 'night']) {
      const header = readerNativeHeaderFrameStyle(scheme, nativePreferences, true, 32, capabilities);
      assert.equal(header.blurRadius, 0);
      assert.equal(header.blurColor, '');
      assert.equal(header.backgroundColor, readerNativeScrolledHeaderSolid(scheme));
      for (const appearance of ['adaptive', 'immersive'] as const) {
        assert.equal(resolveReaderNavigationRailPaint(appearance, nativePreferences, capabilities, scheme, scheme),
          'solidFallback');
        assert.equal(resolveReaderBottomNavigationPaint(appearance, nativePreferences, capabilities), 'solid');
      }
    }
  }
  assert.equal(resolveReaderNavigationRailPaint('adaptive', nativePreferences, api26Capabilities, 'day', 'day'),
    'frostedFallback');
  assert.equal(resolveReaderNavigationRailPaint('immersive', nativePreferences, api26Capabilities, 'day', 'day'),
    'native');
  assert.equal(resolveReaderBottomNavigationPaint('adaptive', nativePreferences, api26Capabilities), 'adaptive');
  assert.equal(resolveReaderBottomNavigationPaint('immersive', nativePreferences, api26Capabilities), 'immersive');
  assert.equal(resolveReaderBottomNavigationPaint('immersive',
    { ...nativePreferences, renderMode: 'performance' }, api26Capabilities), 'solid');
  assert.equal(resolveReaderCustomSurfacePaint('controlPanel', nativePreferences).frosted, true,
    'omitted capabilities preserve the legacy custom-paint contract');
});

test('frosted control panels and session capsules clip their inner paint and cast only an outer shadow', () => {
  assert.deepEqual(READER_NO_SURFACE_SHADOW, { radius: 0, offsetX: 0, offsetY: 0, color: '#00000000', fill: false });
  for (const scheme of ['day', 'night']) {
    const controlPanel = readerControlPanelLayerPaint(scheme, true, 2);
    const capsule = readerSessionCapsuleSurfacePaint(scheme, true, 2);
    for (const layers of [controlPanel, capsule]) {
      assert.equal(layers.innerClip, true);
      assert.equal(layers.outerClip, false);
      assert.equal(layers.innerShadow, READER_NO_SURFACE_SHADOW);
      assert.equal(layers.outerShadow.fill, false);
      assert.notEqual(layers.outerShadow.color, '#00000000');
    }
    assert.equal(controlPanel.outerShadow.radius, scheme === 'day' ? 36 : 40);
    assert.equal(controlPanel.outerShadow.offsetY, -4);
    assert.equal(capsule.outerShadow.radius, scheme === 'day' ? 24 : 28);
    assert.equal(capsule.outerShadow.offsetY, 6);

    const solidPanel = readerControlPanelLayerPaint(scheme, false, 2);
    assert.equal(solidPanel.innerClip, true);
    assert.equal(solidPanel.outerClip, false);
    assert.equal(solidPanel.innerShadow, READER_NO_SURFACE_SHADOW);
    assert.equal(solidPanel.outerShadow.radius, scheme === 'day' ? 44 : 48);
    const solidCapsule = readerSessionCapsuleSurfacePaint(scheme, false, 2, '#40010203');
    assert.equal(solidCapsule.innerClip, false);
    assert.equal(solidCapsule.outerClip, false);
    assert.equal(solidCapsule.outerShadow, READER_NO_SURFACE_SHADOW);
    assert.deepEqual(solidCapsule.innerShadow, { radius: 16, offsetX: 0, offsetY: 6, color: '#40010203', fill: false });
  }
});

test('native sheets keep native material or the API 23/24 frosted fallback and only solid sheets get fill and border', () => {
  const performance: ReaderNavigationPreferences = { ...nativePreferences, renderMode: 'performance' };
  for (const scheme of ['day', 'night']) {
    assert.equal(canUseReaderNativeHostSurface(nativePreferences, scheme, scheme), true);
    const native = resolveReaderSurfaceMaterial('modalSheet', nativePreferences, api26Capabilities, scheme, scheme);
    assert.deepEqual(readerNativeSheetSurfacePaint(native, scheme), { material: 'native' });
    for (const distributionVersion of [60100, 60101]) {
      const legacy = probeHarmonyCapabilities({ ...api26Port, distributionVersion: () => distributionVersion });
      assert.equal(legacy.api23, true);
      assert.equal(legacy.api24, distributionVersion === 60101);
      const fallback = resolveReaderSurfaceMaterial('modalSheet', nativePreferences, legacy, scheme, scheme);
      assert.equal(fallback.native, false);
      assert.equal(fallback.frosted, true);
      assert.deepEqual(readerNativeSheetSurfacePaint(fallback, scheme), { material: 'frosted' });
    }
    const solid = resolveReaderSurfaceMaterial('modalSheet', performance, api26Capabilities, scheme, scheme);
    const spec = readerSurfaceLayerSpec('modalSheet', scheme, 'solid');
    assert.deepEqual(readerNativeSheetSurfacePaint(solid, scheme), {
      material: 'solid', fill: spec.fill, border: { color: spec.outline, width: spec.outlineWidth },
    });
  }
});

test('session capsule paint honors explicit borders and uses the tier outline for blank borders', () => {
  for (const scheme of ['day', 'night']) {
    for (const frosted of [false, true]) {
      const spec = readerSurfaceLayerSpec('innerCard', scheme, frosted ? 'frosted' : 'solid');
      const border = { width: spec.outlineWidth, color: spec.outline };
      for (const missing of [undefined, '', '  ']) {
        assert.deepEqual(readerSessionCapsuleSurfacePaint(scheme, frosted, 1, '', missing).border, border);
      }
      assert.deepEqual(readerSessionCapsuleSurfacePaint(scheme, frosted, 1, '', '#7F123456').border,
        { ...border, color: '#7F123456' });
    }
  }
});
