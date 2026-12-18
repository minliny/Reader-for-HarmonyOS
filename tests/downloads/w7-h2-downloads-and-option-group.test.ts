import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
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
  assert.match(group, /space: \{ main: LengthMetrics\.vp\(8\), cross: LengthMetrics\.vp\(6\) \}/);

  const compactStart = group.indexOf('private compactChipButton(');
  const chipsRowStart = group.indexOf('private chipsRow()');
  assert.ok(compactStart > 0 && chipsRowStart > compactStart);
  const compact = group.slice(compactStart, chipsRowStart);
  assert.equal(compact.includes('.layoutWeight('), false);
  assert.match(compact, /\.padding\(\{ left: 10, right: 10, top: 4, bottom: 4 \}\)/);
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

test('W7-H2 #11: editing chrome uses a text select-all action and a direct pause/download/delete dock', () => {
  const scene = readEts('entry/src/main/ets/features/downloads/ui/SharedDownloadScene.ets');
  assert.match(scene, /private sheetWidth\(\): number \{[\s\S]*?resolveSheetSpec\('download-sheet'\)\.maxWidth/);
  assert.equal(scene.includes('readerDynamicSurfaceWidth(460'), false);

  assert.match(scene, /private listSelecting\(\): boolean \{[\s\S]*?this\.selecting/);
  assert.match(scene, /private pageTitle\(\): string \{[\s\S]*?已选择 \$\{this\.visibleSelectedBookCount\(\)\} 项/);
  assert.match(scene, /leadingActionLabel: this\.listSelecting\(\) \? '取消' : ''/);
  assert.match(scene, /backFocusId: this\.listSelecting\(\) \? 'reader-download:manage-cancel' : 'reader-download:page-back'/);
  assert.match(scene, /private selectAllTextButton\(\) \{[\s\S]*?backgroundColor\(Color\.Transparent\)/);
  assert.match(scene, /private selectAllTextButton\(\) \{[\s\S]*?id\('reader-download:select-all'\)[\s\S]*?minWidth: 44, minHeight: 44/);

  const headerTrailingStart = scene.indexOf('private headerTrailing()');
  const startSelectionStart = scene.indexOf('private startSelection(): void');
  assert.ok(headerTrailingStart > 0 && startSelectionStart > headerTrailingStart);
  const headerTrailing = scene.slice(headerTrailingStart, startSelectionStart);
  assert.match(headerTrailing, /this\.selectAllTextButton\(\)/);
  assert.equal(headerTrailing.includes('取消'), false);

  const actionsStart = scene.indexOf('private headerActions(): ReaderSecondaryAction[]');
  const dockResumeStart = scene.indexOf('private dockResumeLabel(): string');
  assert.ok(actionsStart > 0 && dockResumeStart > actionsStart);
  const headerActions = scene.slice(actionsStart, dockResumeStart);
  assert.match(headerActions, /borderless: true/);
  assert.match(headerActions, /id: 'reader-download:select-all'/);
  assert.equal(headerActions.includes('check'), false);
  assert.equal(headerActions.includes('manage-cancel'), false);

  assert.match(scene, /private dockResumeLabel\(\): string \{[\s\S]*?resolveSharedDownloadSelectionDockPrimaryAction\(this\.actionCapabilities\(\)\)\.label/);
  assert.match(scene, /private dockResumeEnabled\(\): boolean \{[\s\S]*?resolveSharedDownloadSelectionDockPrimaryAction\(this\.actionCapabilities\(\)\)\.enabled/);
  assert.match(scene, /private dockDeleteEnabled\(\): boolean \{[\s\S]*?this\.visibleSelectedBookCount\(\) > 0 && this\.actionCapabilities\(\)\.canDelete/);
  assert.match(scene, /private performDockResume\(\): void \{[\s\S]*?resolveSharedDownloadSelectionDockPrimaryAction\(this\.actionCapabilities\(\)\)[\s\S]*?this\.performActions\(primary\.actions\)/);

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
  assert.match(dockContent, /focusId: 'reader-download:dock-pause'[\s\S]*?actionEnabled: this\.actionCapabilities\(\)\.canPause/);
  assert.match(dockContent, /label: this\.dockResumeLabel\(\)/);
  assert.match(dockContent, /focusId: 'reader-download:dock-resume'[\s\S]*?actionEnabled: this\.dockResumeEnabled\(\)/);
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
