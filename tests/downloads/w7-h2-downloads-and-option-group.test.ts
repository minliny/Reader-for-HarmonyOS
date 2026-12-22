import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  COMPACT_OPTION_CHIP_GAP,
  COMPACT_OPTION_CHIP_PADDING,
  COMPACT_OPTION_CHIP_ROW_GAP,
  OPTION_CHIP_STACKED_BASE_HEIGHT,
  OPTION_ITEM_MAX_WIDTH_1X,
  OPTION_ITEM_MIN_WIDTH_1X,
  OPTION_STACKED_MIN_COLUMN_WIDTH_1X,
  optionChipHeight,
  optionGroupMinRowWidth,
  optionItemMinWidth,
  resolveStackedOptionColumnCount,
  shouldStackOptionGroup,
} from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('W7-H2 #13: option geometry sizes chips by each label and keeps compact rows single-line at 320vp', () => {
  assert.equal(OPTION_ITEM_MIN_WIDTH_1X, 44);
  assert.equal(OPTION_CHIP_STACKED_BASE_HEIGHT, 32);
  assert.equal(OPTION_STACKED_MIN_COLUMN_WIDTH_1X, OPTION_ITEM_MAX_WIDTH_1X);
  assert.equal(optionChipHeight(1.0, true), 32);

  // Per-item formula: max(44, ceil(units * 12 * scale + 18)).
  assert.equal(optionItemMinWidth(2, 1.0), 44);
  assert.equal(optionItemMinWidth(3, 1.0), 54);
  assert.equal(optionItemMinWidth(4, 1.0), 66);
  assert.equal(optionItemMinWidth(4, 1.5), 90);

  const downloadStates = [
    { id: 'all', label: '全部状态' },
    { id: 'active', label: '下载中' },
    { id: 'saved', label: '已下载' },
    { id: 'missing', label: '未下载' },
  ];
  const row = optionGroupMinRowWidth(downloadStates, 1.0, true);
  assert.equal(row, 246);
  assert.ok(row <= 320);
  assert.equal(shouldStackOptionGroup(1.0, 320, row), false);
  assert.equal(shouldStackOptionGroup(1.0, 246, row), false);
  assert.equal(shouldStackOptionGroup(1.0, 245, row), true);

  // Per-item accumulation (not max-label multiplication) keeps mixed rows compact.
  assert.equal(optionGroupMinRowWidth([
    { id: 'a', label: '全部状态' },
    { id: 'b', label: '小说' },
    { id: 'c', label: '漫画' },
  ], 1.0, true), 166);

  assert.equal(resolveStackedOptionColumnCount(0, 1.0), 2);
  assert.equal(resolveStackedOptionColumnCount(240, 1.0), 2);
  assert.equal(resolveStackedOptionColumnCount(261, 1.0), 2);
  assert.equal(resolveStackedOptionColumnCount(262, 1.0), 3);
  assert.equal(resolveStackedOptionColumnCount(320, 1.0), 3);
  assert.equal(resolveStackedOptionColumnCount(360, 1.0), 3);
  assert.equal(resolveStackedOptionColumnCount(680, 1.75), 3);
});

test('W7-H2 #13: ReaderOptionGroup compact chips stay content-sized while stacked rows honor the host width', () => {
  const group = readEts('entry/src/main/ets/ui/controls/ReaderOptionGroup.ets');
  assert.match(group, /@Prop compact: boolean = false;/);
  assert.equal(group.includes('stackedTrackWidth'), false);
  assert.match(group, /\.width\(this\.controlWidth > 0 \? this\.controlWidth : '100%'\)/);
  assert.match(group, /Flex\(\{ wrap: FlexWrap\.Wrap, alignItems: ItemAlign\.Center,/);
  assert.deepEqual([COMPACT_OPTION_CHIP_GAP, COMPACT_OPTION_CHIP_ROW_GAP], [8, 6]);
  assert.match(group, /space: \{ main: LengthMetrics\.vp\(COMPACT_OPTION_CHIP_GAP\), cross: LengthMetrics\.vp\(COMPACT_OPTION_CHIP_ROW_GAP\) \}/);

  const compactStart = group.indexOf('private compactChipButton(');
  const chipsRowStart = group.indexOf('private chipsRow()');
  assert.ok(compactStart > 0 && chipsRowStart > compactStart);
  const compact = group.slice(compactStart, chipsRowStart);
  assert.equal(compact.includes('.layoutWeight('), false);
  assert.doesNotMatch(compact, /\.width\(/, 'The EPUB and 999 labels must use native intrinsic width');
  assert.equal(COMPACT_OPTION_CHIP_PADDING, 10);
  assert.match(compact, /\.padding\(\{ left: COMPACT_OPTION_CHIP_PADDING, right: COMPACT_OPTION_CHIP_PADDING, top: 4, bottom: 4 \}\)/);
  assert.match(compact, /\.constraintSize\(\{ minWidth: 44, minHeight: this\.chipHeight\(false\) \}\)/);
  assert.match(compact, /\.responseRegion\(readerUnionTouchRegion\('100%', this\.chipHeight\(false\)\)\)/);

  const compactRowStart = group.indexOf('if (this.compact)');
  const stackedStart = group.indexOf('} else if (this.isStacked())');
  assert.ok(compactRowStart > 0 && stackedStart > compactRowStart);
  const compactRow = group.slice(compactRowStart, stackedStart);
  assert.match(compactRow, /this\.compactChipButton\(choice\)/);
  assert.match(compactRow, /\.width\(this\.controlWidth > 0 \? this\.controlWidth : '100%'\)/);

  const sheet = readEts('entry/src/main/ets/features/downloads/ui/SharedDownloadSheetContent.ets');
  assert.equal((sheet.match(/compact: true,/g) ?? []).length, 4);
  assert.equal((sheet.match(/availableWidth: this\.availableWidth,/g) ?? []).length, 4);
});

test('W7-H2 #12: native list spacing separates download cards without duplicate header gaps', () => {
  const page = readEts('entry/src/main/ets/ui/layout/ReaderStandardPage.ets');
  assert.match(page, /@Prop nativeListSpace: number = 0;/);
  assert.match(page, /List\(\{ scroller: this\.scroller, space: this\.nativeListSpace \}\) \{ this\.nativeListItems\(\); \}/);

  const scene = readEts('entry/src/main/ets/features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /scrollOwner: 'native-list', nativeListSpace: this\.view\.detailKey\.length === 0 \? 10 : 0, scroller: this\.scroll,/);
  assert.equal(scene.includes('.padding({ bottom: 8 })'), false);

  const row = readEts('entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets');
  assert.match(row, /\.border\(\{ width: TOK_BORDER_W,[\s\S]*?\)\s*\n\s*\.borderRadius\(14\)/);
});

test('W7-H2 #11: editing chrome uses icon actions and a direct pause/resume/download/delete dock', () => {
  const scene = readEts('entry/src/main/ets/features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /private sheetWidth\(\): number \{[\s\S]*?resolveSheetSpec\('download-sheet'\)\.maxWidth/);
  assert.equal(scene.includes('readerDynamicSurfaceWidth(460'), false);

  assert.match(scene, /private listSelecting\(\): boolean \{[\s\S]*?this\.selecting/);
  assert.match(scene, /private pageTitle\(\): string \{[\s\S]*?已选择 \$\{this\.visibleSelectedBookCount\(\)\} 项/);
  assert.match(scene, /backFocusId: this\.listSelecting\(\) \? 'reader-download:manage-cancel' : 'reader-download:page-back'/);
  assert.match(scene, /backSymbol: this\.listSelecting\(\) \? 'close' : 'back'/);
  assert.match(scene, /backLabel: this\.listSelecting\(\) \? '关闭' : '返回'/);
  assert.match(scene, /showBack: this\.listSelecting\(\) \|\| !this\.embeddedWide/);
  assert.match(scene, /onBack:\s*\(\): void => \{ if \(this\.current\(\) && !this\.consumeBack\(\)\) this\.onBack\(\); \}/);
  assert.match(scene, /if \(this\.selecting\) \{ this\.resetSelectionState\(\); return true; \}/);
  assert.match(scene, /id:\s*'reader-download:select-all',[\s\S]*?symbol:\s*readerUiSymbol\(this\.allVisibleSelected\(\) \? 'minus' : 'check'\),\s*enabled:\s*this\.selectAllActionEnabled\(\),\n\s*onAction:\s*\(\): void => \{ if \(this\.current\(\) && this\.selecting\) this\.toggleSelectAllBooks\(\); \}/);
  assert.match(scene, /private toggleSelectAllBooks\(\): void \{[\s\S]*?const next = toggleVisibleSelectAllBookKeys\(keys, this\.selectedBooks\);[\s\S]*?this\.selectedBooks = next;/);
  assert.match(scene, /ReaderSecondaryActionGroup\(\{ actions: this\.headerActions\(\), widthLimit: 44/);
  const secondary = readEts('entry/src/main/ets/ui/chrome/ReaderSecondaryChrome.ets');
  const iconOptions = secondary.match(/ReaderFloatingGlassButton\(\{([^{}]*\bidentity: this\.action\.id,[^{}]*)\}\)/)?.[1];
  assert.ok(iconOptions, 'the title action must use the shared icon button');
  assert.match(iconOptions, /\binNativeTitleBar: this\.nativeTitle\s*,/,
    'the select-all icon must inherit the host material');
  const floating = readEts('entry/src/main/ets/ui/controls/ReaderFloatingGlassButton.ets');
  assert.match(floating, /\.responseRegion\(\{[^{}]*\bwidth: READER_CIRCULAR_ACTION_TARGET_VP, height: READER_CIRCULAR_ACTION_TARGET_VP \}\)/);
  assert.match(readEts('entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts'),
    /export const READER_CIRCULAR_ACTION_TARGET_VP = 44;/);
  const pageBack = readEts('entry/src/main/ets/ui/chrome/PageBackBar.ets');
  assert.match(pageBack, /symbol: readerUiSymbol\(this\.backSymbol\),[\s\S]*?this\.backLabel[\s\S]*?\.onClick\(\(\): void => this\.triggerBack\(\)\)/);
  assert.match(pageBack, /readerSecondaryBackAction\(this\.backLabel,[\s\S]*?\(\): void => this\.triggerBack\(\),\s*\{ symbol: this\.backSymbol, enabled: this\.backEnabled \}\)/);

  assert.match(scene, /return resolveSharedDownloadSelectionDockPrimaryActions\(\s*resolveSharedDownloadSelectionDockCapabilities\(this\.visibleSelectedBooks\(\), this\.paint\.jobs\)\)/);
  assert.match(scene, /private dockDeleteEnabled\(\): boolean \{[\s\S]*?!this\.primaryActionBusy && this\.visibleSelectedBookCount\(\) > 0 && this\.actionCapabilities\(\)\.canDelete/);
  assert.match(scene, /private dockPauseEnabled\(\): boolean \{[\s\S]*?!this\.primaryActionBusy && this\.actionCapabilities\(\)\.canPause/);
  assert.match(scene, /await this\.dispatchAction\(action, action !== 'pause'\)/);

  const deleteStart = scene.indexOf('private requestSelectedBooksDelete(): void');
  const dockContentStart = scene.indexOf('private selectionDockContent()');
  assert.ok(deleteStart > 0 && dockContentStart > deleteStart);
  const deleteRequest = scene.slice(deleteStart, dockContentStart);
  assert.match(deleteRequest, /requestFrozenChapterDelete\(/);
  assert.match(deleteRequest, /this\.applyMenuState\(result\.nextState\)/);
  assert.match(deleteRequest, /this\.onFeedback\('目录已更新，请重新选择'\)/);

  assert.match(scene, /onRequestDelete: \(\): void => \{ this\.requestSelectedBooksDelete\(\); \}/);
  assert.equal(scene.includes('openSelectedBooksActions'), false);
  assert.equal(scene.includes('dock-actions'), false);
  assert.equal(scene.includes("label: '操作'"), false);

  const dockContent = scene.slice(dockContentStart, scene.indexOf('private pageFooter()'));
  assert.match(dockContent, /label: '暂停'/);
  assert.match(dockContent, /focusId: 'reader-download:dock-pause'[\s\S]*?actionEnabled: this\.dockPauseEnabled\(\)[\s\S]*?onAction: \(\): void => \{ void this\.performDockAction\('pause'\); \}/);
  assert.match(dockContent, /label: row\.label/);
  assert.match(dockContent, /focusId: `reader-download:dock-\$\{row\.action\}`[\s\S]*?actionEnabled: this\.dockPrimaryEnabled\(row\.action\)/);
  assert.match(dockContent, /label: '删除'/);
  assert.match(dockContent, /focusId: 'reader-download:dock-delete'[\s\S]*?variant: 'danger'[\s\S]*?actionEnabled: this\.dockDeleteEnabled\(\)/);
  assert.match(dockContent, /\.width\('100%'\)\s*\n\s*\.constraintSize\(\{ maxWidth: 420 \}\)\s*\n\s*\.padding\(\{ left: 16, right: 16 \}\)/);
  assert.equal(dockContent.includes('操作'), false);
});

test('W7-H2 #6: first open hydrates the visible batch on the foreground without fake zero progress', () => {
  const core = readEts('entry/src/main/ets/features/downloads/application/DownloadCore.ts');
  const rowsStart = core.indexOf('async rows(input: ShelfBook');
  const statusStart = core.indexOf('const status = await this.status(book, current, background);', rowsStart);
  assert.ok(rowsStart > 0 && statusStart > rowsStart);
  const localBranch = core.slice(rowsStart, statusStart);
  assert.match(localBranch, /if \(book\.sourceId === 'local'\)/);
  assert.match(localBranch, /loadLocalReadingToc\(this\.runtime, book\.bookId, current\)/);
  assert.match(localBranch, /result\.ready = true;/);
  assert.match(localBranch, /return result;/);
  assert.match(core.slice(statusStart, core.indexOf('result.confirmed = true;', statusStart)),
    /result\.ready = status\.raw\['tocAvailable'\] === true;/);

  const presentation = readEts('entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets');
  assert.match(presentation, /initialHydration: boolean;/);
  assert.match(presentation, /initialHydration: true,/);
  assert.match(presentation, /const foregroundFirstBatch = opening\.initialHydration;/);
  assert.match(presentation, /opening\.initialHydration = false;/);
  assert.match(presentation, /const foregroundLimit = foregroundFirstBatch \? Math\.min\(8, queue\.length\) : 0;/);
  assert.match(presentation, /const workerCount = Math\.min\(foregroundFirstBatch \? 8 : 4, queue\.length\);/);
  assert.match(presentation, /const flushBatchSize = foregroundFirstBatch \? 2 : 4;/);
  assert.match(presentation, /const foreground = index < foregroundLimit;/);
  assert.match(presentation, /undefined, !foreground\);/);
  assert.match(presentation, /background: boolean = true\): Promise<DownloadBookView>/);
  assert.match(presentation, /return await core\.rows\(target, current, background, targeted\);/);

  const row = readEts('entry/src/main/ets/features/downloads/ui/SharedDownloadBookRow.ets');
  assert.match(row, /import \{ ReaderPostLayoutFrame \} from '\.\.\/\.\.\/\.\.\/ui\/layout\/ReaderPostLayoutFrame';/);
  assert.match(row, /@ObjectLink @Watch\('syncReadyReveal'\) model:\s*DownloadBookRowModel;/);
  assert.match(row, /@State private smoothProgress: boolean = true;/);
  assert.match(row, /if \(ready && !this\.observedReady\) \{[\s\S]*?this\.smoothProgress = false;[\s\S]*?new ReaderPostLayoutFrame\(context/);
  assert.match(row, /else if \(!ready\) \{\s*\n\s*this\.smoothProgress = false;/);
  assert.match(row, /if \(downloadBookRowHasTrack\(this\.model\.sourceId, this\.model\.contentKind\)\) \{[\s\S]*?if \(this\.trackPhase\(\) === 'placeholder'\)/);
  assert.match(row, /enableSmoothEffect: !this\.reduceMotion && this\.smoothProgress/);
});
