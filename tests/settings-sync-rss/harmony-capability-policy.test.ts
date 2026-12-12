import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import '../../scripts/lib/register-reader-ts-module-loader.mjs';
import {
  adoptReaderNavigationAppearance,
  canUseReaderNativeHostSurface,
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  probeHarmonyCapabilities,
  resolveReaderModalScrimSpec,
  resolveReaderNavigationAppearance,
  resolveReaderSurfaceMaterial,
  resolveReaderSurfacePaintPolicy,
  shouldBlurBackdrop,
  type HarmonyCapabilityPort,
  type ReaderNavigationPreferences,
  type ReaderSurfaceMaterialRole,
} from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';

// These production modules use ArkTS extensionless imports. Load them after the
// same resolver as test-host, including when this file runs via node --test.
const { readerCustomTabIconResource } = await import('../../entry/src/main/ets/app/navigation/ReaderMainTabs.ts');
const { readerNativeHeaderFrameStyle, readerNativeScrolledHeaderSolid, readerNativeScrolledHeaderTint } =
  await import('../../entry/src/main/ets/ui/layout/ReaderFrameStyle.ts');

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

test('native scrolled header paint is distinct from paper in both schemes', () => {
  for (const [scheme, tint, solidFill] of [
    ['day', '#CCF5EEE2', '#FFF8F2E8'],
    ['night', '#D1242B27', '#FF242B27'],
  ]) {
    const paper = readerAppColor('TOK_PAPER', scheme);
    const solid = readerNativeScrolledHeaderSolid(scheme);
    assert.equal(readerNativeScrolledHeaderTint(scheme), tint);
    assert.notEqual(tint.slice(3), paper.slice(3));
    assert.equal(solid, solidFill);
    assert.notEqual(solid, paper);
  }
});

test('fixed header frame retains the safe inset while backdrop paint follows its state', () => {
  const solid = readerNativeScrolledHeaderSolid('night');
  const tint = readerNativeScrolledHeaderTint('night');
  const scrolledQuality = readerNativeHeaderFrameStyle('night', nativePreferences, true, 32, api26Capabilities);
  const scrolledPerformance = readerNativeHeaderFrameStyle(
    'night', { override: 'systemNative', renderMode: 'performance' }, true, 32, api26Capabilities);
  const scrolledClassic = readerNativeHeaderFrameStyle(
    'night', { override: 'unset', renderMode: 'quality' }, true, 32, api26Capabilities);
  const atTop = readerNativeHeaderFrameStyle('night', nativePreferences, false, 32, api26Capabilities);
  for (const style of [scrolledQuality, scrolledPerformance, scrolledClassic, atTop]) {
    assert.equal(style.clip, false);
    assert.equal(style.topSafeInset, 32);
  }
  assert.equal(scrolledQuality.blurRadius, 18);
  assert.equal(scrolledQuality.blurColor, tint);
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

test('the modal scrim clears backdrop blur across native quality, native material, and performance tiers', () => {
  const standardScrimColor = '#5C151715';
  const solidScrim = { blurred: false, radiusVp: 0, scrimColor: standardScrimColor };
  for (const [scheme, scrimColor] of [['day', '#3D151715'], ['night', '#6B000000']]) {
    assert.deepEqual(resolveReaderModalScrimSpec(nativePreferences, scheme, standardScrimColor),
      { blurred: false, radiusVp: 0, scrimColor });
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

function collectEtsFiles(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) collectEtsFiles(fullPath, out);
    else if (entry.endsWith('.ets')) out.push(fullPath);
  }
  return out;
}

function findMatchingParen(source: string, openParenIndex: number): number {
  let depth = 0;
  for (let i = openParenIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractChainedCallsAfter(source: string, closeParenIndex: number): string[] {
  const calls: string[] = [];
  let cursor = closeParenIndex + 1;
  while (cursor < source.length) {
    while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
    if (source[cursor] !== '.') break;
    cursor += 1;
    while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
    const match = /^([A-Za-z0-9_]+)\s*\(/.exec(source.slice(cursor));
    if (match === null) break;
    calls.push(match[1]);
    const callOpenParen = cursor + match[0].length - 1;
    const callCloseParen = findMatchingParen(source, callOpenParen);
    if (callCloseParen < 0) break;
    cursor = callCloseParen + 1;
  }
  return calls;
}

test('static audit: frosted backgroundEffect ordering, HdsTabs icons, and renderGroup guards stay clean', () => {
  const hostRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const etsRoot = join(hostRoot, 'entry/src/main/ets');
  const mediaRoot = join(hostRoot, 'entry/src/main/resources/base/media');

  const violations: string[] = [];
  for (const filePath of collectEtsFiles(etsRoot)) {
    const source = readFileSync(filePath, 'utf8');
    let searchFrom = 0;
    while (true) {
      const idx = source.indexOf('.backgroundEffect(', searchFrom);
      if (idx < 0) break;
      const openParen = idx + '.backgroundEffect'.length;
      const closeParen = findMatchingParen(source, openParen);
      assert.ok(closeParen > openParen, `Unclosed .backgroundEffect( in ${filePath}`);
      const arg = source.slice(openParen + 1, closeParen).trim();
      if (arg !== 'undefined') {
        const following = extractChainedCallsAfter(source, closeParen);
        if (following.includes('backgroundColor')) {
          violations.push(`${filePath}:${source.slice(0, idx).split('\n').length}`);
        }
      }
      searchFrom = closeParen + 1;
    }
  }
  assert.deepEqual(violations, [], `backgroundColor must precede non-undefined backgroundEffect: ${violations.join(', ')}`);

  const navBarSource = readFileSync(join(etsRoot, 'app/navigation/ReaderSystemNavigationBar.ets'), 'utf8');
  assert.equal(navBarSource.includes('.iconStyle('), false, 'HdsTabs stroke SVGs must not use .iconStyle(');
  assert.match(navBarSource, /BottomTabBarStyle\.of\(/);
  assert.match(navBarSource, /\.tabBar\(/);
  assert.match(navBarSource, /gradientMask:\s*\{\s*maskColor:\s*Color\.Transparent,\s*maskHeight:\s*0\s*\}/);
  assert.equal(navBarSource.includes('maskHeight: this.surfaceHeight'), false, 'HdsTabs floating gradientMask must use maskHeight: 0');
  assert.match(navBarSource, /\.backgroundColor\(Color\.Transparent\)/);
  assert.match(navBarSource, /\.divider\(undefined\)/);
  assert.match(navBarSource, /barBottomMargin:\s*NATIVE_FLOATING_SHADOW_BLEED_BOTTOM/);
  assert.equal(navBarSource.includes('barBottomMargin: 0'), false, 'HdsTabs floating barBottomMargin must reserve shadow bleed');
  assert.match(navBarSource, /\.clip\(false\)/);
  assert.match(navBarSource, /\.responseRegion\(/);
  const appearanceHostSource = readFileSync(join(etsRoot, 'app/navigation/ReaderNavigationAppearanceHost.ets'), 'utf8');
  assert.match(appearanceHostSource, /\.clip\(false\)/);

  const surfaceSpecs = readFileSync(join(etsRoot, 'ui/surfaces/ReaderSurfaceSpecs.ets'), 'utf8');
  assert.match(surfaceSpecs, /export function readerFrostedInnerSurfaceColor\(/);
  for (const forbidden of [
    "'#33FBF8F2'", "'#3BFBF8F2'", "'#471F2320'", "'#521F2320'", "'#4DECE5D8'", "'#591B1F1C'",
    "'#24FFFDF9'", "'#2EFFFDF9'", "'#33FFFDF9'", "'#38F8F4EC'",
  ]) {
    assert.equal(surfaceSpecs.includes(forbidden), false, `ReaderSurfaceSpecs.ets must not use dull low-alpha tint ${forbidden}`);
  }

  for (const rel of [
    'ui/surfaces/ReaderPanelFrame.ets',
    'features/reading/ui/ReaderControlModuleNavigation.ets',
    'features/reading/ui/ReaderControlQuickHome.ets',
  ]) {
    const content = readFileSync(join(etsRoot, rel), 'utf8');
    assert.match(content, /readerFrostedInnerSurfaceColor/, `${rel} must wire readerFrostedInnerSurfaceColor`);
  }

  const surfaceMaterial = readFileSync(join(etsRoot, 'ui/surfaces/ReaderSurfaceMaterial.ets'), 'utf8');
  assert.equal(surfaceMaterial.includes('typeof AppStorage'), false, 'ReaderSurfaceMaterial.ets must not use typeof AppStorage');
  const scrimModifier = surfaceMaterial.slice(surfaceMaterial.indexOf('export class ReaderModalScrimModifier'),
    surfaceMaterial.indexOf('export const READER_NO_SHADOW'));
  assert.match(scrimModifier, /\.backdropBlur\(\s*spec\.radiusVp\s*\)/,
    'ReaderModalScrimModifier must apply the resolved scrim blur radius');

  assert.equal(navBarSource.includes('ReaderNativeTabBarItem'), false, 'HdsTabs must not wrap tab items in a custom @Component');
  assert.match(navBarSource, /ForEach\(\[`\$\{this\.scheme\}:\$\{this\.appearance\}`\]/);

  const routeStack = readFileSync(join(etsRoot, 'app/navigation/ReaderRouteStackSurface.ets'), 'utf8');
  assert.match(routeStack, /\.expandSafeArea\(/);

  const fixedHeader = readFileSync(join(etsRoot, 'ui/layout/ReaderFixedHeaderHost.ets'), 'utf8');
  assert.match(fixedHeader, /\.padding\(\s*\{\s*top:\s*this\.style\.topSafeInset\s*\}\s*\)/);
  assert.match(fixedHeader, /\.expandSafeArea\(/);
  const searchHeader = readFileSync(join(etsRoot, 'features/search/ui/ReaderLibrarySearchSurface.ets'), 'utf8');
  assert.match(searchHeader, /ReaderFixedHeaderHost\(\{\s*style:\s*this\.headerFrameStyle\(\)/);
  assert.match(searchHeader, /resolveReaderPageChromeFrameStyle\(\{[^}]*topSafeInset:\s*this\.topInset\(\),[^}]*\}\)\.header/);
  assert.match(searchHeader, /@Prop[^\n]*\bheaderTopSafeInset\b/);
  const backBar = readFileSync(join(etsRoot, 'ui/chrome/PageBackBar.ets'), 'utf8');
  assert.equal(/\btopSafeInset\b/.test(backBar), false, 'PageBackBar.ets must not own topSafeInset; ReaderFixedHeaderHost is the sole owner');
  assert.equal(/@Prop[^\n]*\bscrolled\b/.test(backBar), false, 'PageBackBar.ets must not own scrolled surface state');
  assert.equal(backBar.includes('.expandSafeArea('), false, 'PageBackBar.ets must not call expandSafeArea directly');

  const tabRoots = ['library', 'compass', 'settings'];
  const outlineVariants = ['outline', 'outline_theme_night'];
  const pngVariants = ['native_outline', 'native_outline_theme_night', 'native_active', 'native_active_theme_night'];
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const tab of tabRoots) {
    for (const variant of outlineVariants) {
      const svgName = `bookshelf_${tab}_${variant}.svg`;
      const svg = readFileSync(join(mediaRoot, svgName), 'utf8');
      assert.equal(svg.includes('<clipPath'), false, `${svgName} must not contain <clipPath`);
      assert.equal(svg.includes('fill="white"'), false, `${svgName} must not contain fill="white"`);
    }
    for (const variant of ['native_active', 'native_active_theme_night']) {
      assert.equal(existsSync(join(mediaRoot, `bookshelf_${tab}_${variant}.svg`)), false,
        `duplicate SVG bookshelf_${tab}_${variant}.svg must not coexist with PNG`);
    }
    for (const variant of pngVariants) {
      const pngName = `bookshelf_${tab}_${variant}.png`;
      const bytes = readFileSync(join(mediaRoot, pngName));
      assert.equal(bytes.subarray(0, 8).equals(pngHeader), true, `${pngName} must be a valid PNG`);
    }
  }

  const bottomSheet = readFileSync(join(etsRoot, 'ui/surfaces/ReaderBottomSheet.ets'), 'utf8');
  assert.match(bottomSheet, /\.renderGroup\([^;]*frosted/);
  const controlPanel = readFileSync(join(etsRoot, 'features/reading/ui/ReaderControlPanelHost.ets'), 'utf8');
  assert.match(controlPanel, /\.renderGroup\([^;]*frosted/);
  const controlTopBar = readFileSync(join(etsRoot, 'features/reading/ui/ReaderControlTopBar.ets'), 'utf8');
  assert.match(controlTopBar, /\.renderGroup\([^;]*frosted/);

  for (const rel of [
    'features/reading/ui/ReaderControlPanelHost.ets',
    'features/reading/ui/ReaderSessionCapsule.ets',
    'ui/surfaces/ReaderBottomSheet.ets',
    'ui/surfaces/ReaderBoundedSurface.ets',
    'ui/surfaces/ReaderPanelFrame.ets',
    'ui/controls/ReaderSelectPanel.ets',
    'ui/chrome/ReaderReadingTopBar.ets',
    'ui/chrome/PageBackBar.ets',
    'ui/patterns/ReaderBottomTabBar.ets',
    'ui/controls/ReaderInlineSelect.ets',
  ]) {
    const content = readFileSync(join(etsRoot, rel), 'utf8');
    assert.match(content, /READER_NO_SHADOW|readerPanelOuterShadow|readerFloatingHudShadow|readerFrostedSurfaceElevation|readerControlPanelLayerPaint|readerSessionCapsuleSurfacePaint/,
      `${rel} must suppress drop shadow or use fill:false outer frosted elevation`);
  }

  const panelShell = controlPanel.slice(controlPanel.indexOf('private PanelSurface('), controlPanel.indexOf('private PanelHeader('));
  assert.match(panelShell, /\.attributeModifier\(this\.panelSurfacePaint\([^\n]*\)\.inner\)/);
  assert.match(panelShell, /\.attributeModifier\(this\.panelSurfacePaint\([^\n]*\)\.outer\)/);
  assert.ok(controlPanel.includes('shadow(this.shadow).clip(this.clip)'));
  assert.ok(controlPanel.includes('layers.innerClip,\n          readerSurfaceShadowOptions(layers.innerShadow)'));
  assert.ok(controlPanel.includes('readerSurfaceShadowOptions(layers.outerShadow), layers.outerClip'));
  const frostedModifier = surfaceMaterial.slice(surfaceMaterial.indexOf('export class ReaderFrostedSurfaceModifier'),
    surfaceMaterial.indexOf('export function readerClearSurfaceEffect'));
  assert.match(frostedModifier, /new ReaderBackgroundEffectModifier\(this\.fill, this\.effect\)\.applyNormalAttribute\(instance\)/,
    'The frosted inner panel modifier must apply the configured effect through the shared adaptation policy');
  assert.ok(surfaceMaterial.includes('instance.borderRadius(this.radius).clip(this.clip)'));
  assert.ok(surfaceMaterial.includes('instance.shadow(this.shadow)'));

  const sessionCapsule = readFileSync(join(etsRoot, 'features/reading/ui/ReaderSessionCapsule.ets'), 'utf8');
  assert.ok(sessionCapsule.includes('readerSessionCapsuleSurfacePaint(this.scheme, frosted, this.density, this.shadow, this.border)'));
  const capsuleFrame = sessionCapsule.slice(sessionCapsule.indexOf('export class ReaderSessionCapsuleFrame'),
    sessionCapsule.indexOf('export struct ReaderSessionCapsuleLeading'));
  assert.ok(capsuleFrame.includes('paint.innerClip, readerSurfaceShadowOptions(paint.innerShadow)).applyNormalAttribute(instance)'));
  assert.ok(capsuleFrame.includes('.shadow(readerSurfaceShadowOptions(paint.innerShadow))'));
  assert.ok(capsuleFrame.includes('.clip(paint.innerClip)'));
  assert.ok(sessionCapsule.includes('.shadow(readerSurfaceShadowOptions(this.capsuleLayers().outerShadow))'));
  assert.ok(sessionCapsule.includes('.clip(this.capsuleLayers().outerClip)'));

  assert.match(backBar, /this\.nativeChrome\(\)\s*\?\s*READER_NO_SHADOW\s*:[\s\S]*?this\.surfaceMaterial\(\)\?\.frosted\s*===\s*true\s*\?[\s\S]*?readerFrostedSurfaceElevation\([\s\S]*?:\s*READER_NO_SHADOW\)[\s\S]*?\.clip\(false\)/,
    'PageBackBar must keep fixed frosted bars shadowless and route raised/floating frosted bars through fill:false readerFrostedSurfaceElevation with .clip(false)');

  const manga = readFileSync(join(etsRoot, 'features/manga/ui/MangaReadingSurface.ets'), 'utf8');
  const mangaTools = manga.slice(manga.indexOf('private tools()'), manga.indexOf('private moreMenuRow('));
  assert.ok(mangaTools.includes('.padding(resolveMangaToolsPadding('));
  assert.match(mangaTools, /resolveMangaToolsPadding\(\s*this\.insets\(this\.metrics\)\.top,\s*this\.insets\(this\.metrics\)\.left,\s*this\.insets\(this\.metrics\)\.right,?\s*\)/);
  assert.match(mangaTools, /ReaderReadingTopBar\(\{\s*variant:\s*'manga'/);
  assert.doesNotMatch(mangaTools, /\.backgroundEffect\(|\.shadow\(/);
  assert.match(manga, /\.backgroundColor\(this\.paper\(\)\)/);
  assert.match(manga, /readerFloatingHudShadow\(/);

  const panelFrame = readFileSync(join(etsRoot, 'ui/surfaces/ReaderPanelFrame.ets'), 'utf8');
  assert.equal(/\.shadow\(shadow\)/.test(panelFrame), false,
    'ReaderPanelFrame applyMaterialPaint must not attach non-zero shadow to clipped inner nodes');
  const activeFramePaint = panelFrame.slice(panelFrame.indexOf('applyNormalAttribute('),
    panelFrame.indexOf('private applyMaterialPaint('));
  assert.ok(activeFramePaint.startsWith('applyNormalAttribute(instance: CommonAttribute): void {\n    instance.shadow(READER_NO_SHADOW);'));
  for (const frameCase of ["if (this.id === 'floating-action-capsule')", "if (this.id === 'reader-card')"]) {
    const start = activeFramePaint.indexOf(frameCase);
    const end = activeFramePaint.indexOf('return;', start);
    assert.ok(start >= 0 && end > start && activeFramePaint.slice(start, end).includes('.clip(true)'), frameCase);
  }
  const readerFill = activeFramePaint.slice(activeFramePaint.indexOf("readerFrostedInnerSurfaceColor('contentSheet'"));
  assert.ok(readerFill.includes("this.id === 'reader-quick-fill'") && readerFill.includes('.clip(true)'));
  assert.ok(panelFrame.includes("'reader-full-fill'"));
  for (const retired of ['floating-action-dock', 'reader-menu', 'manga-directory-sheet', 'manga-dock']) {
    assert.equal(panelFrame.includes(`'${retired}'`), false, `retired panel frame ${retired}`);
  }

  const boundedSurface = readFileSync(join(etsRoot, 'ui/surfaces/ReaderBoundedSurface.ets'), 'utf8');
  assert.match(boundedSurface, /\.shadow\(READER_NO_SHADOW\)/,
    'ReaderBoundedFrameModifier applyMaterialFrame must keep READER_NO_SHADOW on clipped inner nodes');
  assert.equal(boundedSurface.includes("'source-switch-window'"), false, 'the old bounded source-switch window is retired');
  const sourceSwitchIdx = boundedSurface.indexOf("if (this.id === 'source-switch-drawer')");
  const sourceSwitchReturnIdx = boundedSurface.indexOf('return;', sourceSwitchIdx);
  assert.ok(sourceSwitchIdx >= 0 && sourceSwitchReturnIdx > sourceSwitchIdx);
  const sourceSwitchPaint = boundedSurface.slice(sourceSwitchIdx, sourceSwitchReturnIdx);
  assert.ok(sourceSwitchPaint.includes('.clip(true)'));
  assert.ok(sourceSwitchPaint.includes('.shadow(READER_NO_SHADOW)'));

  const readingTopBar = readFileSync(join(etsRoot, 'ui/chrome/ReaderReadingTopBar.ets'), 'utf8');
  assert.match(readingTopBar, /\.backgroundEffect\([\s\S]*?\.clip\(true\)/,
    'ReaderReadingTopBar frosted inner container must enable .clip(true)');

  for (const relative of ['ui/patterns/ReaderBottomTabBar.ets', 'app/navigation/MainTabBar.ets']) {
    const source = readFileSync(join(etsRoot, relative), 'utf8');
    assert.match(source, /\.attributeModifier\(new ReaderBackgroundEffectModifier\([^;]+?,\s*this\.material\(\)\.frosted \? readerFrostedBarMaterial\([^)]*\) : undefined\)\)\s*\.border\(\{[^}]*\}\)(?:\s*\.borderRadius\(this\.railRadius\(\)\))?\s*\.clip\(true\)/,
      relative + ' must enable .clip(true) on the node that owns the frosted effect');
  }

  assert.match(surfaceSpecs, /export function readerFrostedSurfaceElevation\([\s\S]*?fill:\s*false/,
    'readerFrostedSurfaceElevation must use fill: false so frosted outer shadows never bleed through translucent backing');
  assert.match(readingTopBar, /readerFloatingHudShadow/);
});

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
