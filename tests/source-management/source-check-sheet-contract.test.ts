import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readEts = (rel: string): string =>
  readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('SourceCheckSheet keeps All chip enabled before checks, wires SourceActionDock, removes ReaderInlineSelect, and aligns badges', () => {
  const src = readEts('entry/src/main/ets/features/source/ui/SourceCheckSheet.ets');

  // #14(a): "全部" filter chip remains enabled even when summary.done === 0
  assert.match(src, /filterId:\s*'all'[\s\S]*?enabledChip:\s*true/);
  assert.match(src, /filterId:\s*'fail'[\s\S]*?enabledChip:\s*this\.summary\.failed > 0/);
  assert.match(src, /filterId:\s*'pass'[\s\S]*?enabledChip:\s*this\.summary\.passed > 0/);

  // #14(b): primary "开始检测" action uses SourceActionDock with readerNavigationAppearancePreferences
  assert.match(src, /@StorageProp\('readerNavigationAppearancePreferences'\)\s*private navigationAppearance/);
  assert.match(src, /SourceActionDock\(\{[\s\S]*?preferences:\s*this\.navigationAppearance[\s\S]*?primaryLabel:\s*'开始检测'[\s\S]*?primaryFocusId:\s*'reader-source-v9-check-run'/);

  // #14(c): no nested bindPopup via ReaderInlineSelect; uses filter icon + TOK_DANGER dot + capsule config chips
  assert.equal(/\bReaderInlineSelect\b/.test(src), false);
  assert.match(src, /readerUiSymbol\('filter'\)/);
  assert.match(src, /readerAppColor\('TOK_DANGER',\s*this\.scheme\)/);
  assert.match(src, /struct SourceCheckConfigChip/);

  // #14(d): "已停用" and result badge share the same horizontal Row with flexShrink(0)
  assert.match(src, /Row\(\{\s*space:\s*6\s*\}\)\s*\{[\s\S]*?StatusBadge\(\{\s*status:\s*'paused',\s*text:\s*'已停用'[\s\S]*?\.flexShrink\(0\)[\s\S]*?StatusBadge\(\{[\s\S]*?\.flexShrink\(0\)[\s\S]*?\}\.alignItems\(VerticalAlign\.Center\)\.flexShrink\(0\)/);

  // Preserve batch-0a-source-check invariants
  assert.match(src, /recommendedDisableIds/);
  assert.match(src, /notSupported/);
  assert.match(src, /incomplete/);
  assert.match(src, /failureBreakdownText/);
});

test('StatusBadge uses ReaderSymbolIcon instead of raw Path().commands() and sets explicit lineHeight with halfLeading', () => {
  const src = readEts('entry/src/main/ets/ui/controls/StatusBadge.ets');
  assert.equal(/\bPath\s*\(/.test(src), false);
  assert.equal(/\bsymbolPath\b/.test(src), false);
  assert.match(src, /ReaderSymbolIcon\(\{/);
  assert.match(src, /return 'info';/);
  assert.match(src, /\.lineHeight\('15fp'\)\.halfLeading\(true\)/);
});

test('SourceJourneySurface wraps row/more sheets in ReaderBoundedSurface, preserves P1-2 dialog host, and completes subscription three-state UI', () => {
  const src = readEts('entry/src/main/ets/features/source/ui/SourceJourneySurface.ets');

  // #11: ReaderBoundedSurface + horizontalInset + spec maxWidth
  assert.match(src, /rowActionSheetBody\(\)\s*\{[\s\S]*?ReaderBoundedSurface\(\{\s*specId:\s*'bookshelf-book-action'/);
  assert.match(src, /moreActionSheetBody\(\)\s*\{[\s\S]*?ReaderBoundedSurface\(\{\s*specId:\s*'bookshelf-book-action'/);
  assert.match(src, /resolveSheetSpec\('bookshelf-book-action'\)\.horizontalInset/);
  assert.match(src, /nativeId:\s*'reader-source-row-actions'[\s\S]*?surfaceWidth:\s*resolveSheetSpec\('bookshelf-book-action'\)\.maxWidth/);
  assert.match(src, /nativeId:\s*'reader-source-more-sheet'[\s\S]*?surfaceWidth:\s*resolveSheetSpec\('bookshelf-book-action'\)\.maxWidth/);

  // #12: three-state subscriptions UI + P1-2 root-level ReaderDialogHost preserved
  assert.match(src, /this\.subscriptionsLoading && !this\.subscriptionsLoaded/);
  assert.match(src, /title:\s*'暂无订阅'[\s\S]*?actionLabel:\s*'新建订阅'/);
  assert.match(src, /'替换规则订阅'[\s\S]*?'书源订阅'/);
  assert.match(src, /StatusBadge\(\{\s*status:\s*'paused',\s*text:\s*'已停用'/);
  assert.match(src, /if \(this\.subscriptionDialogOpen\)\s*\{\s*ReaderDialogHost\(\{/);
  assert.match(src, /if \(this\.editingGroup !== undefined\)\s*\{\s*ReaderDialogHost\(\{/);
});

test('directory and source vertical scroll containers unify on scrollBar(BarState.Off)', () => {
  const files = [
    'entry/src/main/ets/features/reading/ui/ReaderCatalogContent.ets',
    'entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets',
    'entry/src/main/ets/ui/patterns/ReaderDirectoryList.ets',
    'entry/src/main/ets/features/reading/ui/ReaderFullDirectory.ets',
    'entry/src/main/ets/features/source/ui/SourceJourneySurface.ets',
    'entry/src/main/ets/features/source/ui/SourceCheckSheet.ets',
  ];
  for (const rel of files) {
    const src = readEts(rel);
    assert.equal(/\.scrollBar\(\s*BarState\.Auto\s*\)/.test(src), false, `${rel} still uses BarState.Auto`);
    assert.equal(/\.scrollBarWidth\(/.test(src), false, `${rel} still sets .scrollBarWidth`);
    assert.equal(/\.scrollBarColor\(/.test(src), false, `${rel} still sets .scrollBarColor`);
    assert.match(src, /\.scrollBar\(\s*BarState\.Off\s*\)/, `${rel} must set .scrollBar(BarState.Off)`);
  }
});
