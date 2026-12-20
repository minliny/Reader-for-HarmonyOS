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
  assert.ok(sheet.includes("Text('自定义图片链接')"));
  assert.ok(sheet.includes('hasFooter: false'), 'floating pill replaces footer bar');
  assert.equal(sheet.includes('sheetFooter'), false, 'sheetFooter builder must be removed');
  assert.equal(sheet.includes('footer:'), false, 'ReaderBottomSheet footer callback must be removed');
  assert.ok(sheet.includes("readerSurfaceElevation('floating', this.scheme)"), 'floating pill must use floating elevation');
  const dock = readEts('entry/src/main/ets/features/reading/ui/DetailActionDock.ets');
  assert.ok(dock.includes('export struct DetailGlassTab'), 'DetailGlassTab must be exported for floating glass pills');
  assert.ok(sheet.includes('DetailGlassTab'), 'floating pill must reuse DetailGlassTab native material');
  assert.ok(sheet.includes('canUseGlass()'), 'floating pill must gate native glass material behind capability checks');
  assert.ok(sheet.includes("readerAppColor('app.navigation.floatingSurface', this.scheme)"), 'solid fallback pill must lift positively in day and night');
  assert.ok(sheet.includes('.clip(false)'), 'floating pill shadow must remain unclipped');
  assert.ok(sheet.includes('radius: 999'), 'floating pill border must specify capsule radius');
  assert.ok(sheet.includes('minHeight: 44'), 'floating pill must meet 44vp touch target');
  assert.ok(sheet.includes("Text('内置封面')"), 'built-in covers must live in dedicated section');
  assert.ok(sheet.includes("Text('书源候选')"), 'candidate covers must live in dedicated section');
  assert.ok(sheet.includes('List()'), 'sheet body must use a unified List for sections and candidate rows');
  assert.equal(sheet.includes('bottom: this.showEmptyCard() ? 12 : 76'), false, 'unified List replaces conditional Grid padding');
  assert.ok(sheet.includes('.contentEndOffset(76)'), 'List must use contentEndOffset(76) so covers scroll beneath floating pill');
  assert.ok(sheet.includes('export struct CoverFailedHatch'), 'CoverFailedHatch must be exported for URL dialog reuse');
  assert.ok(sheet.includes('.opacity(this.snapshot.showApplySpinner ? 0.48 : 1)'), 'applying dim must wait for showApplySpinner and only fade foreground');
  assert.ok(sheet.includes("readerUiSymbol('link')"), 'floating pill must include link icon');
  assert.ok(sheet.includes('passthroughHitTest: true'), 'DetailGlassTab backing must pass touches through to pill Button');
  assert.ok(sheet.includes('onFailure: (): void => this.disableGlass()'), 'floating glass pill must fall back cleanly on failure');
  assert.ok(sheet.includes("this.usingGlassPill() ? Color.Transparent : readerAppColor('app.navigation.floatingSurface', this.scheme)"), 'floating capsule must switch cleanly between transparent glass and solid fallback');
  assert.equal((sheet.match(/'native',\s*'native'/g) ?? []).length, 2, 'both action and floating capsules must use native press radius');
  assert.ok(sheet.includes('.scrollBar(BarState.Off)'), '2A: grid scrollbar must not overlap column 3 covers');
  assert.equal(sheet.includes('点按封面即可应用'), false, 'redundant footer helper text must be removed');
  assert.equal(sheet.includes('正在应用封面'), false, 'applying footer copy must be removed');
  assert.equal(sheet.includes('输入图片链接'), false, 'old button copy must be replaced with 自定义图片链接');
  assert.ok(sheet.includes("message: '封面保存失败，请重试'"));
  assert.ok(sheet.includes('minToastBottomOffset: COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP'));
  assert.ok(sheet.includes('struct CoverFailedHatch'), 'failed card must render diagonal hatch');
  assert.ok(sheet.includes('0.42 : 1'), 'delayed apply must dim non-selected cards');
  assert.ok(sheet.includes("Text('加载中')"), 'candidate cards must show visible loading indicator');
  assert.equal(sheet.includes("Text('搜索中')"), false, 'fake searching skeleton cards must be removed');
  assert.equal(sheet.includes('STREAMING_SKELETON_TAIL_COUNT'), false, 'fake skeleton tail count must be removed');
  assert.equal(sheet.includes("tone: 'success'"), false, '3B rule: no success toast');

  const policy = readEts('entry/src/main/ets/common/reading/CoverChangePolicy.ts');
  assert.match(policy, /COVER_CHANGE_PRESS_FEEDBACK_DELAY_MS\s*=\s*150/);
  assert.match(policy, /COVER_CHANGE_PRESS_SCALE\s*=\s*0\.97/);

  const hero = readEts('entry/src/main/ets/features/reading/ui/DetailCoverHeroStage.ets');
  assert.equal((hero.match(/\.hitTestBehavior\(HitTestMode\.BLOCK_DESCENDANTS\)/g) ?? []).length, 2,
    'floatingCover and DetailClippedCover must block descendant hit-testing so long-press reaches target underneath');
  assert.ok(hero.includes('this.pressed && !this.reduceMotion'), '1B: cover scale must respect reduceMotion');
  assert.equal(hero.includes('.opacity(this.pressed'), false, 'cover long-press must stay opaque without transparency bleed');
  assert.equal(hero.includes('#1F000000'), false, '1B: cover must not apply instant dark scrim overlay');

  const dialog = readEts('entry/src/main/ets/features/reading/ui/CoverUrlInputDialog.ets');
  assert.ok(dialog.includes("title: '自定义图片链接'"));
  assert.ok(dialog.includes('compact: true'), 'URL dialog must use compact PasteButton');
  assert.ok(dialog.includes('.width(56)'), 'URL dialog must use 56x78 horizontal preview thumbnail');
  assert.ok(dialog.includes('输入后自动预览'));
  assert.ok(dialog.includes('正在加载预览…'));
  assert.ok(dialog.includes('预览成功'));
  assert.ok(dialog.includes('无法预览'));
  assert.ok(dialog.includes('CoverFailedHatch'));
  assert.ok(dialog.includes("Text(this.errorMessage.length > 0 ? this.errorMessage : '中')"), 'URL dialog must always reserve CJK error line height');
  assert.ok(dialog.includes('.constraintSize({ minHeight: readerLineHeightFp('), 'URL dialog error slot must declare explicit minHeight');
  assert.ok(dialog.includes('.opacity(this.errorMessage.length > 0 ? 1 : 0)'), 'URL dialog reserved error slot must stay hidden without layout shift');
  assert.ok(dialog.includes("accessibilityLevel(this.errorMessage.length > 0 ? 'auto' : 'no')"), 'hidden error placeholder must be invisible to accessibility');

  assert.ok(dialog.includes('event.loadingStatus === 1'), 'URL dialog preview must wait for decoded frame');
  const pasteButton = readEts('entry/src/main/ets/ui/controls/ReaderPasteButton.ets');
  assert.ok(pasteButton.includes('TOK_MESSAGE_SOFT'), 'compact PasteButton must use opaque soft tint for SecurityComponent');
  assert.ok(pasteButton.includes('TOK_MESSAGE_SOFT_INK'), 'compact PasteButton must use paired WCAG-AA ink token');
  assert.ok(dialog.includes('.bindContentCover(this.visible,'));
  assert.ok(dialog.includes('priority: 30'));
  assert.ok(dialog.includes('bottomOffset: COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP'));
  assert.ok(dialog.includes("specId: 'json-import'"));
  assert.ok(dialog.includes("specId: 'form-url'"));
  assert.ok(dialog.includes('clearable: true'), 'URL dialog must enable clear (X) button');
  assert.ok(dialog.includes('ReaderPasteButton'));

  const formField = readEts('entry/src/main/ets/ui/controls/ReaderFormField.ets');
  assert.ok(formField.includes('@Prop clearable: boolean = false;'), 'ReaderFormField must expose clearable prop');
  assert.match(formField, /if \(!this\.clearable\) return;\s*instance\.cancelButton\(this\.isEditable\s*\?\s*\{\s*style:\s*CancelButtonStyle\.INPUT/,
    'ReaderFormField must only apply cancelButton when clearable is true and gate INPUT on isEditable');
  assert.match(formField, /\.attributeModifier\(new ReaderFormFieldCancelButton\(this\.clearable, this\.isEditable, this\.effectiveScheme\(\)\)\)/,
    'ReaderFormField must wire ReaderFormFieldCancelButton to the default TextInput branch used by form-url');

  const editableTarget = readEts('entry/src/main/ets/ui/layout/ReaderEditableTarget.ets');
  assert.equal(editableTarget.includes('scrollToVisible'), false, 'ReaderEditableTarget must not call scrollToVisible and dismiss SelectOverlay');
  assert.equal(editableTarget.includes('onContentScroll'), false, 'ReaderEditableTarget must not re-enter host.refresh on onContentScroll');
  assert.match(editableTarget, /onTextSelectionChange\(\(start: number, end: number\): void => \{\s*if \(start === end && this\.target\.nativeCurrent\(this\.nativeId\)\) this\.target\.changed\(\);/,
    'ReaderEditableTarget must guard onTextSelectionChange with start === end');

  const editingVisibility = readEts('entry/src/main/ets/ui/layout/ReaderEditingVisibility.ts');
  assert.equal(editingVisibility.includes('revealText'), false, 'ReaderEditingVisibility must not trigger programmatic revealText');

  const searchField = readEts('entry/src/main/ets/ui/controls/ReaderSearchField.ets');
  assert.equal(searchField.includes('onContentScroll'), false, 'ReaderSearchField must not bind onContentScroll');
  assert.match(searchField, /\.onTextSelectionChange\(\(start: number, end: number\): void => \{\s*this\.bookSelectionActive = start !== end;\s*if \(this\.observeBookEditor !== undefined\) this\.observeBookSelection\(start, end\);\s*if \(start === end\) this\.editingTarget\.changed\(\);\s*\}\)/,
    'ReaderSearchField book editor must track selection and avoid revealBookInputCaret in onTextSelectionChange');
  assert.match(searchField, /if \(!focused\) \{\s*this\.bookSelectionActive = false;/,
    'ReaderSearchField onBookInputFocus must not call revealBookInputCaret and must reset bookSelectionActive on blur');
  assert.match(searchField, /this\.bookInputScrollPending \|\| this\.bookSelectionActive\) return;/,
    'revealBookInputCaret must bail out immediately when selection is active');
  assert.match(searchField, /if \(!this\.mounted \|\| !this\.bookInputFocused \|\| !this\.isBookField\(\) \|\| this\.bookSelectionActive\) return;/,
    'revealBookInputCaret post-frame callback must re-check bookSelectionActive');
  assert.match(searchField, /this\.textSync\.reconcileExternalText\(this\.text\)\) \{\s*this\.latestText = this\.text;\s*this\.externalSyncRevision \+= 1;\s*this\.revealBookInputCaret\(\);\s*\}/,
    'onExternalTextChange must only reveal caret when external text actually changed (never on delayed typing echo)');
  assert.match(searchField, /this\.bookInputScrollGeneration \+= 1;\s*this\.bookSelectionActive = false;/,
    'aboutToDisappear must reset bookSelectionActive');
  assert.match(searchField, /this\.bookSelectionActive = false;\s*this\.changeText\(''\);/,
    'clearBookInput must reset bookSelectionActive');
  assert.match(searchField, /\.onAreaChange\(\(_old: Area, _next: Area\): void => \{ this\.editingTarget\.changed\(\); \}\)/,
    'ReaderSearchField onAreaChange must not call revealBookInputCaret');
  assert.equal(dialog.includes('取消'), false, 'URL dialog must not render a Cancel button');
  assert.match(dialog, /this\.errorMessage = '';\s*this\.previewUrl = '';\s*this\.previewWidth = 0;\s*this\.previewHeight = 0;\s*this\.previewState = 'loading';/,
    'schedulePreview must clear previewUrl and dimensions when entering loading so identical re-entries reload');

  const detail = readEts('entry/src/main/ets/features/reading/ui/LocalBookDetail.ets');
  assert.ok(detail.includes('COVER_CHANGE_PRESS_FEEDBACK_DELAY_MS'), '1B: detail cover press feedback must wait 150ms');
  assert.equal((detail.match(/allowableMovement: this\.coverLongPressAllowableMovementPx\(\)/g) ?? []).length, 2,
    '1B: both LongPressGesture recognizers must align allowableMovement to 10vp');
  assert.ok(detail.includes('Number.isFinite(px) && px > 0'), '1B: allowableMovement must preserve 10vp on 1x/1.5x density');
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
