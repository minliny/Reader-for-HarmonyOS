import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_HOME_SECTION_GAP,
  READER_CONTROL_REGULAR_DOCK_HEIGHT,
  READER_ISLAND_PLAYBACK_EDGE_DIAMETER,
  READER_ISLAND_PLAYBACK_HORIZONTAL_INSET,
  READER_ISLAND_PLAYBACK_RIGHT_INSET,
  READER_ISLAND_PLAYBACK_TARGET,
  ReaderControlMotionFrameCache,
  sampleReaderControlMotionComposition,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import {
  ReaderInsetsVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import {
  READER_CONTROL_LAYER_SWITCH_MS,
  READER_CONTROL_MODULE_SWITCH_MS,
  READER_SHEET_CLOSE_MS,
  READER_SHEET_OPEN_MS,
} from '../../foundation-contracts/src/main/ets/contracts/ProductMotionTiming.ts';

function readSource(relative: string): string {
  return readFileSync(new URL(`../../entry/src/main/ets/features/reading/ui/${relative}`, import.meta.url), 'utf8');
}

function block(source: string, startPattern: RegExp, endPattern: RegExp): string {
  const start = source.search(startPattern);
  assert.ok(start >= 0, `missing block start ${startPattern}`);
  const rest = source.slice(start);
  const end = rest.slice(1).search(endPattern);
  assert.ok(end >= 0, `missing block end ${endPattern}`);
  return rest.slice(0, end + 1);
}

test('control dock geometry aligns the home rail to the left column with 13vp outer inset and 10vp gap', () => {
  const frame = sampleReaderControlMotionComposition(
    { visibilityProgress: 1, expansionProgress: 0 },
    { width: 390, fullHeight: 736, quickHeight: READER_CONTROL_REGULAR_DOCK_HEIGHT, bottomGap: 0 },
  );
  assert.equal(frame.brightness.width, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  assert.equal(frame.brightness.width, 38);
  // Right outer inset is 13vp, matching the left content inset.
  assert.equal(frame.content.x, 13);
  assert.equal(390 - (frame.brightness.x + frame.brightness.width), 13);
  assert.equal(frame.brightness.x, 390 - 13 - READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  // Gap between the left column and the brightness rail is 10vp.
  assert.equal(frame.brightness.x - (frame.content.x + frame.content.width), READER_CONTROL_HOME_SECTION_GAP);
  assert.equal(frame.brightness.x - (frame.content.x + frame.content.width), 10);
  // Right edges of the content column and the rail line up on the same baseline.
  assert.equal(frame.brightness.x + frame.brightness.width, 390 - frame.content.x);
});

test('control motion frame cache keeps home rail on the content slot and hides it for modules', () => {
  const cache = new ReaderControlMotionFrameCache();
  const home = cache.sample(1, 0, 390, 736, 0, READER_CONTROL_REGULAR_DOCK_HEIGHT, undefined, 'home', false);
  assert.equal(home.brightness.y, home.content.y);
  assert.equal(home.brightness.height, home.content.height);
  const moduleFrame = cache.sample(1, 0, 390, 736, 0, READER_CONTROL_REGULAR_DOCK_HEIGHT, undefined, 'module', false);
  assert.equal(moduleFrame.brightness.opacity, 0);
  assert.equal(moduleFrame.header.opacity, 0);
});

test('control dock geometry reserves the grabber, module viewport and navigation separately', () => {
  const cache = new ReaderControlMotionFrameCache();
  for (const scenario of [
    { w: 390, h: 844, scale: 1.0, expectedNav: 78, expectedContent: 192 },
    { w: 390, h: 844, scale: 2.0, expectedNav: 79, expectedContent: 191 },
    { w: 580, h: 360, scale: 1.0, expectedNav: 78, expectedContent: 114 },
  ]) {
    const metrics = new ReaderWindowMetricsSnapshot(
      new ReaderRectVp(0, 0, scenario.w, scenario.h),
      new ReaderRectVp(0, 0, scenario.w, scenario.h),
      new ReaderInsetsVp(),
      new ReaderInsetsVp(),
      new ReaderInsetsVp(),
      new ReaderInsetsVp(),
      new ReaderInsetsVp(),
      3,
      scenario.scale,
      1,
      true,
      0,
      new ReaderRectVp(0, 0, scenario.w, 0),
    );
    const layout = resolveReaderControlLayout(scenario.w, scenario.h, false, metrics, 0, undefined, true);
    const frame = cache.sample(
      1, 0, layout.dockWidth, layout.quickPanelHeight ?? READER_CONTROL_REGULAR_DOCK_HEIGHT, layout.dockBottomGap,
      layout.quickPanelHeight ?? READER_CONTROL_REGULAR_DOCK_HEIGHT, layout.contentBudget, 'module', false,
    );
    assert.equal(frame.navigation.height, scenario.expectedNav, `nav@${scenario.w}x${scenario.h}@${scenario.scale}`);
    assert.equal(frame.content.y - frame.shell.y, 25, `islandTop@${scenario.w}x${scenario.h}@${scenario.scale}`);
    assert.equal(frame.navigation.y - (frame.content.y + frame.content.height), 10, `contentToNav@${scenario.w}x${scenario.h}@${scenario.scale}`);
    assert.equal((frame.shell.y + frame.shell.height) - (frame.navigation.y + frame.navigation.height), 25,
      `bottomMargin@${scenario.w}x${scenario.h}@${scenario.scale}`);
    assert.equal(frame.content.height, scenario.expectedContent, `content@${scenario.w}x${scenario.h}@${scenario.scale}`);
    assert.equal(frame.content.y - (frame.grabber.y + frame.grabber.height), 10);
  }

  assert.equal(READER_ISLAND_PLAYBACK_HORIZONTAL_INSET, 10);
  assert.equal(READER_ISLAND_PLAYBACK_RIGHT_INSET,
    READER_ISLAND_PLAYBACK_HORIZONTAL_INSET - (READER_ISLAND_PLAYBACK_TARGET - READER_ISLAND_PLAYBACK_EDGE_DIAMETER) / 2);
});

test('auto page and tts quick tabs preserve strip/row heights, dynamic divider spacing and playback control sizes', () => {
  const refined = readSource('ReaderIslandRefinedControls.ets');
  const stripHeightMatch = /export const READER_ISLAND_C1_STRIP_HEIGHT = (\d+);/.exec(refined);
  const rowHeightMatch = /export const READER_ISLAND_REFINED_ROW_HEIGHT = (\d+);/.exec(refined);
  assert.ok(stripHeightMatch && rowHeightMatch, 'missing island row dimension constants');
  assert.equal(Number(stripHeightMatch[1]), 76);
  assert.equal(Number(rowHeightMatch[1]), 50);

  const playbackBtn = block(refined, /struct ReaderIslandPlaybackControlButton \{/, /export struct ReaderIslandC1PlaybackStrip \{/);
  assert.match(playbackBtn, /return this\.kind === 'toggle' \? 42 : this\.kind === 'stop' \? 28 : READER_ISLAND_PLAYBACK_EDGE_DIAMETER;/);
  assert.equal(READER_ISLAND_PLAYBACK_EDGE_DIAMETER, 26);
  const frameForSpacing = readSource('ReaderControlQuickModuleFrame.ets');
  const rowSpacingFn = block(frameForSpacing, /export function readerIslandRowSpacing\(/, /\n\}\n/);
  assert.match(rowSpacingFn, /Math\.max\(0, remaining - 2 \* minRowHeightVp\) \/ 4;/);

  const autoPage = readSource('ReaderControlAutoPageIslandSection.ets');
  const autoPageRows = block(autoPage, /private islandRows\(\) \{/, /\n  \}\n/);
  assert.match(autoPageRows, /Column\(\{ space: this\.rowSpacing\(\) \}\)/);
  assert.match(autoPageRows, /Divider\(\)\.strokeWidth\(READER_ISLAND_ROW_DIVIDER_HEIGHT\)/);
  assert.match(autoPageRows, /\.constraintSize\(\{ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT \}\)/);
  assert.match(autoPage, /readerIslandRowSpacing\(this\.availableHeight, READER_ISLAND_C1_STRIP_HEIGHT,\s*READER_ISLAND_REFINED_ROW_HEIGHT, false\)/);

  const tts = readSource('ReaderControlTtsContent.ets');
  const ttsRows = block(tts, /private quickIslandRows\(\) \{/, /\n  \}\n/);
  assert.match(ttsRows, /Column\(\{ space: this\.rowSpacing\(\) \}\)/);
  assert.match(tts, /readerIslandRowSpacing\(this\.contentHeight \?\? 0, READER_ISLAND_C1_STRIP_HEIGHT,\s*READER_ISLAND_REFINED_ROW_HEIGHT, hasError\)/);
});

test('all four quick secondary modules share ReaderControlQuickModuleFrame with zero inner card borders', () => {
  const frameSrc = readSource('ReaderControlQuickModuleFrame.ets');
  // ArkUI .border() already insets the child Scroll; duplicating .padding(TOK_BORDER_W) double-insets and clips row 3.
  assert.doesNotMatch(frameSrc, /\.padding\(/);
  assert.match(frameSrc, /\.border\(\{ width: this\.moreSheetMode \? 0 : TOK_BORDER_W, color: readerAppColor\('TOK_READ_STRIP_LINE'/);
  assert.match(frameSrc, /\.borderRadius\(this\.moreSheetMode \? 0 : 14\)/);
  assert.match(frameSrc, /\.borderRadius\(this\.moreSheetMode \? 0 : Math\.max\(0, 14 - TOK_BORDER_W\)\)/);
  assert.match(frameSrc, /\.clip\(!this\.moreSheetMode\)/);

  const refined = readSource('ReaderIslandRefinedControls.ets');
  assert.doesNotMatch(refined.slice(refined.indexOf('export struct ReaderIslandC1PlaybackStrip')), /\.border\(\{ width: TOK_BORDER_W/);
  assert.doesNotMatch(refined.slice(refined.indexOf('export struct ReaderIslandTealSliderRow')), /\.border\(\{ width: TOK_BORDER_W/);
  assert.doesNotMatch(refined.slice(refined.indexOf('export struct ReaderIslandTimerMoreRow')), /\.border\(\{ width: TOK_BORDER_W/);
  assert.match(refined, /readerLaunchPlaybackGlyphId\(this\.mode\)/);

  const autoPage = readSource('ReaderControlAutoPageIslandSection.ets');
  assert.match(autoPage, /ReaderControlQuickModuleFrame\(\{/);
  assert.match(autoPage, /\.id\(this\.actorIdValue\)\.width\('100%'\)\.height\(READER_ISLAND_C1_STRIP_HEIGHT\)/);
  assert.match(autoPage, /launchReplica:\s*this\.sourceOnly !== 'none'/);
  assert.doesNotMatch(block(autoPage, /private islandRows\(\) \{/, /\n  \}\n/), /\.border\(/);

  const tts = readSource('ReaderControlTtsContent.ets');
  assert.match(tts, /ReaderControlQuickModuleFrame\(\{/);
  assert.match(tts, /launchReplica:\s*this\.sourceOnly !== 'none'/);
  assert.doesNotMatch(block(tts, /private quickIslandRows\(\) \{/, /\n  \}\n/), /\.border\(/);

  for (const [file, structName] of [
    ['ReaderControlAppearanceContent.ets', 'ReaderControlAppearanceContent'],
    ['ReaderControlSettingsContent.ets', 'ReaderControlSettingsContent'],
  ]) {
    const src = readSource(file);
    const structBody = src.slice(src.indexOf(`export struct ${structName} {`));
    const quickContent = block(structBody, /private QuickContent\(\) \{/, /private MoreContent\(\) \{/);
    assert.doesNotMatch(quickContent, /\.border\(/, `${file} QuickContent must not add a duplicate inner border`);
    assert.doesNotMatch(quickContent, /\.backgroundColor\(/, `${file} QuickContent must not add a duplicate inner background`);
    assert.match(structBody.slice(structBody.indexOf('  build() {')), /ReaderControlQuickModuleFrame\(\{/);
  }
});

test('catalog content drops extra horizontal padding and passes listPaddingX 0', () => {
  const catalog = readSource('ReaderCatalogContent.ets');
  assert.match(catalog, /listPaddingX: 0/);
  assert.doesNotMatch(catalog, /\.padding\(\{ left: 12, right: 12 \}\)/);
  const root = catalog.slice(catalog.indexOf('build() {'));
  assert.match(root, /\.width\('100%'\)\.height\(this\.catalogHeight\(\)\)/);
  const fullDirectory = readSource('ReaderFullDirectory.ets');
  assert.match(fullDirectory, /input\.contentHorizontalPadding = TOK_SCREEN_INSET;/);
});

test('directory tree computes indentation once and avoids double guide/current bars', () => {
  const row = readSource('ReaderDirectoryChapterRow.ets');
  assert.match(row, /@Prop treeIndent: number = 0;/);
  assert.match(row, /\.padding\(\{ left: 10 \+ this\.treeIndent \+ \(this\.entry\.index === this\.currentChapterIndex \? 6 : 0\), right: 8 \}\)/);
  assert.doesNotMatch(row, /this\.entry\.level/);
  assert.match(row, /\.position\(\{ x: 0, y: Math\.max\(0, \(this\.rowHeight - this\.currentBarHeight\(\)\) \/ 2\) \}\)/);
  assert.match(row, /private currentBarHeight\(\): number/);

  const surface = readSource('ReaderDirectoryNavigationSurface.ets');
  assert.match(surface, /private treeIndentVp\(node: ReaderDirectoryNavigationNode\): number/);
  assert.match(surface, /private treeGuideLeftVp\(node: ReaderDirectoryNavigationNode\): number/);
  assert.match(surface, /treeIndent: this\.treeIndentVp\(node\)/);
  assert.match(surface, /node\.depth > 1 && !this\.isCurrentNode\(item\)/);
  assert.match(surface, /\.position\(\{ x: this\.treeGuideLeftVp\(node\), y: 6 \}\)/);
  assert.match(surface, /\.padding\(\{ left: 10 \+ this\.treeIndentVp\(node\), right: 10 \}\)/);
  assert.doesNotMatch(surface, /Math\.min\(24, \(node\.depth - 1\) \* 10\)/);
});

test('the real directory tree binds a row to resolution and passes the resolved proof to the sheet intent', () => {
  const readingUi = new URL('../../entry/src/main/ets/features/reading/ui/', import.meta.url);
  const source = (name: string) => readFileSync(new URL(name, readingUi), 'utf8');
  const tree = source('ReaderDirectoryNavigationSurface.ets');
  const checkTree = (candidate: string) => {
    assert.match(candidate, /onSelectChapter:\s*\(\):\s*void\s*=>\s*this\.useTarget\(this\.currentPaintNode\(node\)\)/);
    const resolve = /gateway\.resolveTarget\(bookId, view\.viewId, node\.nodeId, current\)\.then\(([\s\S]*?)\}\)\.catch/.exec(candidate);
    assert.ok(resolve, 'the tree row must resolve against the current directory view');
    assert.match(resolve[1], /this\.onSelectTarget\(target\.chapterIndex,\s*target\.chapterOffsetScalar,\s*target\.positionScope,\s*target\.directoryTargetProof\)/,
      'the real tree must forward the Core target on selection');
  };
  checkTree(tree);
  assert.match(source('ReaderCatalogContent.ets'), /ReaderDirectoryNavigationSurface\(\{[\s\S]*?onSelectTarget:\s*this\.onSelectTarget/);
  assert.match(source('ReaderControlDirectoryContent.ets'), /onSelectTarget:\s*this\.onSelectNavigationTarget/);
  assert.match(source('ReaderControlPanelModuleContent.ets'),
    /scene\.dispatch\(\{\s*kind:\s*'selectNavigationTarget',\s*chapterIndex,\s*chapterOffsetScalar,\s*positionScope,\s*directoryTargetProof\s*\}\)/);

  const disconnected = tree.replace(
    'this.onSelectTarget(target.chapterIndex, target.chapterOffsetScalar, target.positionScope, target.directoryTargetProof);',
    '{ void target; }',
  );
  assert.notEqual(disconnected, tree, 'the counterexample must remove the real selection dispatch');
  assert.throws(() => checkTree(disconnected), /the real tree must forward the Core target on selection/);
});

test('control panel host timing matches ProductMotionTiming and reduced motion still animates', () => {
  assert.equal(READER_CONTROL_MODULE_SWITCH_MS, 240);
  assert.equal(READER_CONTROL_LAYER_SWITCH_MS, 220);
  assert.equal(READER_SHEET_OPEN_MS, 260);
  assert.equal(READER_SHEET_CLOSE_MS, 210);

  const surface = readSource('ReaderControlPanelSurface.ets');
  const timing = block(surface, /private hostTiming\(\): ReaderControlHostTiming \{/, /\n  \}\n/);
  assert.match(timing, /navigateDurationMs: readerMotionValueDurationMs\(READER_CONTROL_MODULE_SWITCH_MS, reduce\)/);
  assert.match(timing, /layerDurationMs: readerMotionValueDurationMs\(READER_CONTROL_LAYER_SWITCH_MS, reduce\)/);
  assert.match(timing, /directSheetDurationMs: direct \? readerMotionValueDurationMs\(READER_SHEET_OPEN_MS, reduce\) : undefined/);
  assert.match(timing, /directSheetCloseDurationMs: direct \? readerMotionValueDurationMs\(READER_SHEET_CLOSE_MS, reduce\) : undefined/);

  const animate = block(surface, /private startNativeAnimate\(/, /\n  \}\n/);
  assert.match(animate, /if \(duration <= 0\) \{/);
  assert.doesNotMatch(animate, /if \(duration <= 0 \|\| reduce\)/);
  assert.match(animate, /if \(reduce\) \{[\s\S]*?apply\(\);\s*finish\(\);\s*return;\s*\}/);
  assert.match(animate, /curve: this\.controlMotionCurve/);
  assert.match(animate, /this\.host\.context\(\)\.animateTo\(/);
  assert.doesNotMatch(surface, /Curve\.EaseOut/);

  const chrome = block(surface, /private paintChrome\(/, /\n  \}\n/);
  assert.match(chrome, /animateTo\(readerMotionReducedFadeParam\(\), \(\): void => \{/);
  assert.match(chrome, /paint\.topBarOpacity = topBarOpacity;/);
  assert.match(chrome, /paint\.dockOpacity = dockOpacity;/);
  const sheet = block(surface, /private paintSheet\(/, /\n  \}\n/);
  assert.match(sheet, /animateTo\(readerMotionReducedFadeParam\(\), \(\): void => \{/);
  assert.match(sheet, /paint\.directSheetOpacity = sheetOpacity;/);
  assert.match(sheet, /paint\.directSheetScrimOpacity = scrimOpacity;/);
});

test('module switch motion restores translate/opacity and skips no-op animation', () => {
  const surface = readSource('ReaderControlPanelSurface.ets');
  assert.match(surface, /@Track moduleMotionX: number = 0;/);
  assert.match(surface, /@Track moduleMotionY: number = 0;/);
  const motion = block(surface, /private updateModuleMotion\(session: ReaderControlSessionState, nativeSheetExit: boolean = false\): void \{/, /\n  \}\n/);
  assert.match(motion, /const remainder = Math\.max\(0, 1 - transition\.progress\);/);
  assert.match(motion, /from\.level === 'secondary' && target\.level === 'secondary'/);
  assert.match(motion, /!fromDirect && !toDirect && from\.module !== target\.module/);
  assert.match(motion, /paint\.moduleMotionX = slides \? \(toIndex < fromIndex \? -1 : 1\) \* panelWidth \* remainder : 0;/);
  assert.match(motion, /const lift = from\.level !== target\.level && !fromDirect && !toDirect;/);
  assert.match(motion, /paint\.moduleMotionY = lift \? \(target\.level === 'home' \? -14 : 14\) \* remainder : 0;/);
  assert.match(motion, /paint\.moduleMotionOpacity = lift \? 1 - remainder \* 0\.24 : 1;/);
  assert.match(motion, /if \(fromDirect \|\| toDirect \|\| nativeSheetExit\) \{/);
  assert.match(motion, /previous\.length > 0 && previous !== active/);
  assert.match(motion, /this\.clearModuleMotion\(\);/);
  assert.match(surface, /private clearModuleMotion\(\): void \{/);

  const host = readSource('ReaderControlPanelHost.ets');
  assert.match(host, /x: this\.geometry\.directSheetVisible\(\) \? 0 : this\.motionPaint\.moduleMotionX,/);
  assert.match(host, /y: this\.geometry\.directSheetVisible\(\) \? 0 : this\.motionPaint\.moduleMotionY,/);
  assert.match(host, /\.opacity\(this\.geometry\.directSheetVisible\(\) \? 1 : this\.motionPaint\.moduleMotionOpacity\)/);
});

test('auto page, navigation pill, and session capsule carry transitions', () => {
  const autoPage = readSource('ReaderControlAutoPageContent.ets');
  assert.match(autoPage, /Stack\(\) \{ this\.Playback\(false\); \}\s*\.transition\(TransitionEffect\.OPACITY\.animation\(readerMotionAnimateParam\('reader\.module\.layer', this\.reducedMotion\)\)\)/);

  const navigation = readSource('ReaderControlModuleNavigation.ets');
  const pillAnimations = navigation.match(/\.animation\(readerPressAnimation\(this\.reduceMotion\)\)/g) ?? [];
  assert.ok(pillAnimations.length >= 2, 'expected active pill and label press animations');
  assert.doesNotMatch(navigation, /app\.navigation\.pill/);

  const capsule = readSource('ReaderSessionCapsule.ets');
  assert.match(capsule, /private capsuleTransition\(\): TransitionEffect/);
  assert.match(capsule, /\.transition\(this\.capsuleTransition\(\)\)/);
  assert.match(capsule, /reader\.session\.capsule\.exit/);
  assert.match(capsule, /reader\.control\.show/);
  assert.match(capsule, /TransitionEffect\.OPACITY\.combine\(TransitionEffect\.translate\(\{ y: 6 \}\)\)/);
  assert.match(capsule, /readerMotionReducedFadeParam\(\)/);
  assert.match(capsule, /private stateIcon\(playing: boolean\)/);
  assert.match(capsule, /'app\.motion\.reduced\.fade', this\.reduceMotion/);
  assert.match(capsule, /if \(this\.playing\(\)\) \{\s*this\.stateIcon\(true\);\s*\} else \{\s*this\.stateIcon\(false\);\s*\}/);
});

test('fixed-height editor scrolls align top and toast overlays are wired', () => {
  const replace = readSource('ReaderControlReplaceContent.ets');
  assert.match(replace, /\.align\(Alignment\.TopStart\)/);
  const fullDirectory = readSource('ReaderFullDirectory.ets');
  assert.match(fullDirectory, /\.width\('100%'\)\.layoutWeight\(1\)\.align\(Alignment\.TopStart\)\.scrollBar\(BarState\.Off\)/);

  const host = readSource('ReaderControlPanelHost.ets');
  assert.match(block(host, /private MoreDetailsSheet\(/, /\n  @Builder/), /hostTransientToast: true/);
  assert.match(block(host, /private NativeDirectSheet\(/, /\n  private currentFacts/), /hostTransientToast: true/);
  assert.match(block(host, /if \(this\.topBarPaint\.presentationId\.length > 0\)/, /\n    \}\.visibility/), /hostTransientToast: true/);
  const detail = readSource('LocalBookDetail.ets');
  assert.equal((detail.match(/hostTransientToast: true/g) ?? []).length, 1);

  const tts = readSource('ReaderControlTtsContent.ets');
  assert.match(tts, /extraOverlay: \(\): void => \{ this\.configToastOverlay\(\); \},/);
  assert.match(tts, /ReaderTransientToast\(\{ priority: 20, bounded: true \}\)/);
  const deleteDialog = block(tts, /private deleteConfirmationDialog\(/, /\n  @Builder/);
  assert.doesNotMatch(deleteDialog, /showCloseButton/);
  assert.match(deleteDialog, /title: '确认删除在线 TTS'/);
});

test('directory download symbol, focus ids, and cover backdrop decode size are fixed', () => {
  const fullDirectory = readSource('ReaderFullDirectory.ets');
  assert.match(fullDirectory, /symbol: readerUiSymbol\('download'\)/);
  assert.match(fullDirectory, /focusTargetId: 'reader-directory-rules'/);
  assert.match(fullDirectory, /private sourceSwitchFocusId\(\): string/);
  assert.match(fullDirectory, /focusId: this\.sourceSwitchFocusId\(\)/);
  assert.match(fullDirectory, /this\.onSwitchSource\(this\.sourceSwitchFocusId\(\)\)/);

  const hero = readSource('DetailCoverHeroStage.ets');
  assert.match(hero, /\.sourceSize\(this\.backdropSourceSize\(\)\)/);
  assert.match(hero, /private backdropSourceSize\(\): ImageSourceSize \{/);
  const backdrop = block(hero, /private backdropSourceSize\(\): ImageSourceSize \{/, /\n  \}\n/);
  const backdropCode = backdrop.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(backdropCode, /naturalRatio/);
  assert.doesNotMatch(backdropCode, /sheetTop/);
  assert.doesNotMatch(backdropCode, /scrollOffset/);
});
