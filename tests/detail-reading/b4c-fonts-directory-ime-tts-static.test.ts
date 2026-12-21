import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../entry/src/main/ets/', import.meta.url);

function readEts(rel: string): string {
  return readFileSync(fileURLToPath(new URL(rel, ROOT)), 'utf8');
}

function sliceBetween(source: string, startMarker: string, endMarker: string, startFrom: number = 0): string {
  const start = source.indexOf(startMarker, startFrom);
  assert.ok(start >= 0, `missing start marker ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `missing end marker ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

test('U-P0-1 static: appearance panel binds loaded font status, dashed fallback style, and import action', () => {
  const appearanceSrc = readEts('features/reading/ui/ReaderControlAppearanceContent.ets');
  assert.match(appearanceSrc, /readerAppearanceRenderFontFamily\(family,\s*readerFontFamilyLoaded\(family\)\)/);
  assert.match(appearanceSrc, /BorderStyle\.Dashed/);
  assert.match(appearanceSrc, /this\.onCustomFontImport\(\)/);
  assert.match(appearanceSrc, /导入字体/);
  const prepareFontBlock = sliceBetween(appearanceSrc, 'private prepareFont(font: ReaderAppearanceFontSlot): void', 'private visibleFontSlots()');
  assert.match(prepareFontBlock, /if \(!readerFontFamilyReady\(family\)\) this\.previewRequested\.delete\(family\);/);
});

test('X-P1-5 static: directory open scroll does not lock flat mode and novel scrollbar is enabled', () => {
  const src = readEts('features/reading/ui/ReaderDirectoryNavigationSurface.ets');
  const userScrollBlock = sliceBetween(src, 'private userScroll(): void', 'private onScrollSettled(): void');
  assert.doesNotMatch(userScrollBlock, /this\.flat\s*=\s*true/);
  assert.match(userScrollBlock, /if \(this\.view === undefined\) \{[\s\S]*?this\.timer = setTimeout\(/);
  assert.match(userScrollBlock, /this\.open\(\);\s*\}, 300\);/);
  const readBlock = sliceBetween(src, 'private async read(', 'private open(retry: boolean = false): void');
  assert.doesNotMatch(readBlock, /this\.consumedFilter\s*=/);
  assert.match(readBlock, /return \{ view: opened, filter \};/);
  const openBlock = sliceBetween(src, 'private open(retry: boolean = false): void', 'private entries():');
  assert.doesNotMatch(openBlock, /this\.flat\s*=\s*opened === undefined \|\|/);
  assert.match(openBlock, /else if \(this\.view === undefined && this\.interacted\) \{\s*this\.flat = false;\s*this\.deferred = true;/);
  const deferBranch = sliceBetween(openBlock, 'else if (this.view === undefined && this.interacted) {', '} else {\n        this.flat = false;');
  assert.doesNotMatch(deferBranch, /this\.consumedFilter\s*=/);
  const adoptBranch = sliceBetween(openBlock, '} else {\n        this.flat = false;', 'this.adoptView(result.view);');
  assert.match(adoptBranch, /this\.consumedFilter = result\.filter;/);
  assert.match(src, /if \(this\.mounted && this\.scope\(\) === scope\) \{\s*if \(this\.view !== undefined\) this\.captureViewportAnchor\(\);\s*this\.onScrollSettled\(\);\s*\}/);
  const treeBlock = sliceBetween(src, ".id('reader-control-directory-tree')", '.enableScrollInteraction(');
  assert.match(treeBlock, /\.scrollBar\(BarState\.Auto\)/);
});

test('X-P1-11 static: ReaderBottomSheet unifies cover drag dismiss, nestedScroll, and clamped toast; SourceJourneySurface avoids IME clipping', () => {
  const sheetSrc = readEts('ui/surfaces/ReaderBottomSheet.ets');
  const scrollBlock = sliceBetween(sheetSrc, 'Scroll(this.contentScroller)', '.constraintSize({ maxHeight: this.scrollableMaxHeight() })');
  assert.match(
    scrollBlock,
    /\.nestedScroll\(\{\s*scrollForward:\s*NestedScrollMode\.SELF_FIRST,\s*scrollBackward:\s*NestedScrollMode\.SELF_FIRST\s*\}\)/,
  );
  assert.match(sheetSrc, /\.translate\(\{\s*y:\s*this\.dragOffsetY\s*\}\)/);
  assert.match(sheetSrc, /clampSheetToastBottomOffset\(/);
  const dragUpdateBlock = sliceBetween(sheetSrc, 'private handleCoverDragUpdate(', 'private handleCoverDragEnd(');
  assert.match(dragUpdateBlock, /if \(!this\.hasHeader && this\.dragOffsetY <= 0 && !this\.isContentScrollerAtTop\(\)\) return;/);
  const panMatches = sheetSrc.match(/\.parallelGesture\(PanGesture\(\{/g) ?? [];
  assert.equal(panMatches.length, 2, 'expected exactly one header PanGesture and one !hasHeader top-strip PanGesture');
  const frameBlock = sliceBetween(sheetSrc, 'private frame(generation: number)', '.onAppear((): void => {');
  assert.match(frameBlock, /if \(!this\.hasHeader\) \{[\s\S]*?\.height\(24\)[\s\S]*?\.hitTestBehavior\(HitTestMode\.Transparent\)[\s\S]*?\.parallelGesture\(PanGesture\(\{/);
  const outerFrameAttrsIdx = frameBlock.indexOf('}.id(this.transitionNativeId())');
  assert.ok(outerFrameAttrsIdx > 0, 'missing outer frame attributes boundary');
  const outerFrameAttrs = frameBlock.slice(outerFrameAttrsIdx);
  assert.doesNotMatch(outerFrameAttrs, /PanGesture\(/);

  const sourceSrc = readEts('features/source/ui/SourceJourneySurface.ets');
  const filterSheetBlock = sliceBetween(sourceSrc, "nativeId: 'reader-source-filter-sheet'", 'onRequestClose:');
  assert.match(filterSheetBlock, /scrollable:\s*true/);
  assert.match(filterSheetBlock, /hasFooter:\s*!this\.editorKeyboardVisible\(\)/);
  const filterHeader = sliceBetween(sourceSrc, 'private groupSelectorSheetHeader()', 'private groupSelectorSheetBody()');
  assert.doesNotMatch(filterHeader, /TextInput\(/);
  const filterBody = sliceBetween(sourceSrc, 'private groupSelectorSheetBody()', 'private groupSelectorSheetFooterActions()');
  assert.match(filterBody, /TextInput\(/);
  const filterLayoutBlock = sliceBetween(sourceSrc, 'private groupFilterSheetLayout(', 'private editorViewportHeight()');
  assert.match(filterLayoutBlock, /resolveSourceFilterSheetLayout\(\s*viewport\.viewport\.height,\s*viewport\.bottomSafeInset,\s*this\.fontScale,\s*this\.editorKeyboardVisible\(\),?\s*\)/);
  // Checks reserveBanner flag forwarding only; ArkUI .constraintSize({ maxHeight }) binding is verified on VM/device.
  assert.match(
    filterBody,
    /this\.groupFilterSheetLayout\(this\.groupSheetBannerMessage\(\)\.length > 0\)\.listMaxHeight/,
  );
  assert.doesNotMatch(filterBody, /Math\.max\(120,\s*this\.groupFilterSheetLayout\((?:this\.groupSheetBannerMessage\(\)\.length > 0)?\)\.listMaxHeight\)/);
  assert.match(filterBody, /if \(this\.editorKeyboardVisible\(\)\) \{\s*Row\(\) \{\s*this\.groupSelectorSheetFooterActions\(\);/);
  assert.match(filterBody, /\.nestedScroll\(\{\s*scrollForward:\s*NestedScrollMode\.SELF_FIRST,\s*scrollBackward:\s*NestedScrollMode\.SELF_FIRST\s*\}\)/);
  assert.match(filterBody, /\.scrollBar\(BarState\.Auto\)/);
});

test('X-P1-6 static: TTS view drives live countdown ticker and enables previous at chapter start', () => {
  const ttsSrc = readEts('features/reading/ui/ReaderControlTtsContent.ets');
  assert.match(ttsSrc, /setInterval\(/);
  assert.match(ttsSrc, /clearInterval\(/);
  assert.match(ttsSrc, /readerControlTtsTimerDisplay\(/);
  assert.match(ttsSrc, /readerControlTtsTimerSemanticNote\(/);
  const transportAvailBlock = sliceBetween(ttsSrc, 'private transportAvailable(', 'private transport(');
  assert.match(transportAvailBlock, /const state = this\.visualState\(\);/);
  assert.match(transportAvailBlock, /action === 'previous' \? state\.sliceIndex >= 0/);
  const syncTickerBlock = sliceBetween(ttsSrc, 'private syncTimerTicker(): void', 'private stateChanged(): void');
  assert.match(syncTickerBlock, /if \(currentDeadline <= currentNow\) \{\s*this\.clearTimerTicker\(\);\s*\}/);
});
