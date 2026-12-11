import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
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
  assert.ok(panelShell.includes('.attributeModifier(this.panelSurfacePaint().inner)'));
  assert.ok(panelShell.includes('.attributeModifier(this.panelSurfacePaint().outer)'));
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
  assert.match(mangaTools, /\.padding\(\{[^\n]*top: this\.insets\(this\.metrics\)\.top/);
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
