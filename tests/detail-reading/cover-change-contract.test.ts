import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('LocalBookDetailModel, sheet, URL dialog, and toast clearance adhere to cover-change.visual.json', () => {
  const model = readEts('entry/src/main/ets/features/reading/ui/LocalBookDetailModel.ets');
  const sourceIdx = model.indexOf("new ReaderMenuActionView('source', '更换书源'");
  const coverIdx = model.indexOf("new ReaderMenuActionView('cover', '更换封面'");
  const downloadsIdx = model.indexOf("new ReaderMenuActionView('downloads', '缓存与下载'");
  assert.ok(sourceIdx >= 0 && coverIdx > sourceIdx && downloadsIdx > coverIdx, '更换封面 must sit right after 更换书源');
  assert.equal(model.includes("readerUiSymbol('image')"), false);
  assert.ok(model.includes("readerUiSymbol('palette')"));
  assert.ok(model.includes("'也可长按封面'"));
  assert.ok(model.includes("'加入书架后可更换封面'"));

  const sheet = readEts('entry/src/main/ets/features/reading/ui/CoverChangeSheet.ets');
  assert.equal(sheet.includes('skippedSources'), false, 'cover-change UI must never display skippedSources');
  assert.ok(sheet.includes("Text('封面更换')"));
  assert.ok(sheet.includes("Text('原封面')"));
  assert.ok(sheet.includes("Text('默认封面')"));
  assert.ok(sheet.includes("Text('输入图片链接')"));
  assert.ok(sheet.includes("'点按封面即可应用'"));
  assert.ok(sheet.includes("message: '封面保存失败，请重试'"));
  assert.ok(sheet.includes('minToastBottomOffset: COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP'));
  assert.ok(sheet.includes('struct CoverFailedHatch'), 'failed card must render diagonal hatch');
  assert.ok(sheet.includes('0.42 : 1'), 'delayed apply must dim non-selected cards');
  assert.ok(sheet.includes("Text('加载中')"), 'candidate cards must show visible loading indicator');
  assert.equal(sheet.includes("Text('搜索中')"), false, 'fake searching skeleton cards must be removed');
  assert.equal(sheet.includes('STREAMING_SKELETON_TAIL_COUNT'), false, 'fake skeleton tail count must be removed');
  assert.equal(sheet.includes("tone: 'success'"), false, '3B rule: no success toast');

  const hero = readEts('entry/src/main/ets/features/reading/ui/DetailCoverHeroStage.ets');
  assert.equal((hero.match(/\.hitTestBehavior\(HitTestMode\.BLOCK_DESCENDANTS\)/g) ?? []).length, 2,
    'floatingCover and DetailClippedCover must block descendant hit-testing so long-press reaches target underneath');
  assert.equal(hero.includes('COVER_CHANGE_PRESS_SCALE'), false, '1A: cover must not scale on touch-down');

  const dialog = readEts('entry/src/main/ets/features/reading/ui/CoverUrlInputDialog.ets');
  assert.ok(dialog.includes('.bindContentCover(this.visible,'));
  assert.ok(dialog.includes('priority: 30'));
  assert.ok(dialog.includes('bottomOffset: COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP'));
  assert.ok(dialog.includes("specId: 'json-import'"));
  assert.ok(dialog.includes("specId: 'form-url'"));
  assert.ok(dialog.includes('ReaderPasteButton'));
  assert.equal(dialog.includes('取消'), false, 'URL dialog must not render a Cancel button');
  assert.match(dialog, /this\.errorMessage = '';\s*this\.previewUrl = '';\s*this\.previewState = 'loading';/,
    'schedulePreview must clear previewUrl when entering loading so identical re-entries reload');

  const detail = readEts('entry/src/main/ets/features/reading/ui/LocalBookDetail.ets');
  assert.equal(detail.includes('coverPressed'), false, '1A: detail cover must stay silent until long-press fires');
  const paperIdx = detail.indexOf(".id('reader-detail-paper')");
  const longPressIdx = detail.indexOf(".id('reader-detail-cover-longpress-target')");
  assert.ok(paperIdx >= 0 && longPressIdx > paperIdx,
    'narrow hero long-press target must render as sibling after reader-detail-paper so capHeight overlap stays tappable');
  assert.equal((detail.match(/\.accessibilityText\(this\.inBookshelf \? '长按更换封面' : '加入书架后可更换封面'\)/g) ?? []).length, 2,
    'both wide and narrow hero covers must expose long-press accessibility text');
  assert.equal((detail.match(/\.priorityGesture\(LongPressGesture\(/g) ?? []).length, 2,
    'both wide and narrow hero covers must use priorityGesture for LongPressGesture');

  const toast = readEts('entry/src/main/ets/ui/feedback/ReaderTransientToast.ets');
  assert.match(toast, /if \(this\.route === 'detail'\) \{\s*clearance = Math\.max\(clearance, TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP\);\s*\}/);

  const bottomSheet = readEts('entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets');
  assert.ok(bottomSheet.includes('@Prop minToastBottomOffset: number = 0;'));
  assert.ok(bottomSheet.includes('Math.max(this.minToastBottomOffset,'));
});
