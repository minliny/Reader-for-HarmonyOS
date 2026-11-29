import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  estimateOptionLabelUnits,
  optionGroupMinRowWidth,
  optionItemMaxWidth,
  optionItemMinWidth,
  resolveCompactOptionGroupWidth,
  resolveSegmentThumbMetrics,
  shouldStackOptionGroup,
} from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';
import { SearchFilterGeometry } from '../../entry/src/main/ets/features/search/ui/SearchFilterGeometry.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('ReaderOptionGroupGeometry preserves golden bounds, stacking and sliding thumb math', () => {
  assert.equal(optionItemMinWidth(2, 1.0), 58);
  assert.equal(optionItemMaxWidth(2, 1.0), 82);
  assert.ok(optionItemMinWidth(2, 1.5) > 58);
  assert.ok(optionItemMaxWidth(3, 1.0) > 82);

  assert.equal(shouldStackOptionGroup(1.0, 320, 186), false);
  assert.equal(shouldStackOptionGroup(1.74, 320, 186), false);
  assert.equal(shouldStackOptionGroup(1.75, 680, 186), true);
  assert.equal(shouldStackOptionGroup(1.0, 180, 186), true);
  assert.equal(shouldStackOptionGroup(1.0, 0, 186), false);

  const rssChoices = [
    { id: 'sources', label: '源列表' },
    { id: 'all', label: '全部' },
    { id: 'favorites', label: '收藏' },
  ];
  const rssCompact = resolveCompactOptionGroupWidth(rssChoices, 1.0, false, 240);
  const rssMinRow = optionGroupMinRowWidth(rssChoices, 1.0, false);
  assert.ok(rssCompact >= rssMinRow && rssCompact <= 240);
  assert.equal(shouldStackOptionGroup(1.0, rssCompact, rssMinRow), false);

  assert.ok(estimateOptionLabelUnits('L2 快速') < estimateOptionLabelUnits('全汉字四'));
  assert.ok(estimateOptionLabelUnits('粘贴 JSON') < 6);

  const searchNormal = new SearchFilterGeometry(343, 300, 30, 20, [58, 58, 58], 32, 16, 1.0);
  assert.equal(searchNormal.stackedLabels, true);
  assert.equal(searchNormal.choiceRows.length, 1);

  const searchLarge = new SearchFilterGeometry(300, 240, 46, 30, [92, 92, 92], 40, 16, 1.75);
  assert.equal(searchLarge.stackedLabels, true);
  assert.equal(searchLarge.choiceRows.length, 2);
  assert.equal(searchLarge.scrollRequired, true);

  assert.deepEqual(resolveSegmentThumbMetrics(0, 3, 3, 0), { width: 0, offsetX: 0, visible: false });
  assert.deepEqual(resolveSegmentThumbMetrics(216, 3, 3, 1), { width: 70, offsetX: 70, visible: true });
  assert.deepEqual(resolveSegmentThumbMetrics(216, 3, 3, 3), { width: 0, offsetX: 0, visible: false });
});

test('segmented and filter surfaces separate backgroundColor from linearGradient', () => {
  const files = [
    'entry/src/main/ets/ui/controls/ReaderOptionGroup.ets',
    'entry/src/main/ets/ui/controls/ReaderSegmentedControl.ets',
    'entry/src/main/ets/features/bookshelf/ui/BookshelfSectionHeader.ets',
  ];
  for (const file of files) {
    const src = readEts(file);
    assert.equal(
      /\.backgroundColor\([^)]+\)[\s\S]{0,160}\.linearGradient\(/.test(src) &&
        src.includes('linearGradient(') &&
        !src.includes('backgroundColor(Color.Transparent)') &&
        !src.includes('separate'),
      false,
      `${file} should keep backgroundColor and linearGradient on separate nodes`,
    );
    // Stronger statement-level check: no single statement ending at `;` mixes both.
    const statements = src.split(';');
    for (const stmt of statements) {
      if (stmt.includes('.linearGradient(')) {
        assert.equal(
          stmt.includes('.backgroundColor('),
          false,
          `${file} mixed backgroundColor and linearGradient in one statement`,
        );
      }
    }
  }
});

test('option and button text uses fp lineHeight units and avoids hard maxFontSize locks', () => {
  const buttonSrc = readEts('entry/src/main/ets/ui/controls/ReaderButton.ets');
  assert.equal(buttonSrc.includes('instance.lineHeight(text.lineHeightFp)'), false);
  assert.equal(buttonSrc.includes('.lineHeight(`${text.lineHeightFp}fp`)'), true);

  const directorySrc = readEts('entry/src/main/ets/features/reading/ui/ReaderControlDirectoryContent.ets');
  assert.equal(directorySrc.includes('.lineHeight(TYPE_READER_DIRECTORY_TAB_COMPACT.lineHeightFp as number)'), false);
  assert.equal(directorySrc.includes('.lineHeight(`${TYPE_READER_DIRECTORY_TAB_COMPACT.lineHeightFp}fp`)'), true);

  const searchFilterSrc = readEts('entry/src/main/ets/features/search/ui/ReaderSearchFilterPanel.ets');
  assert.equal(searchFilterSrc.includes('TYPE_APP_FILTER_OPTION.lineHeightFp as number'), false);
  assert.equal(searchFilterSrc.includes('.lineHeight(`${TYPE_CARD_SECTION_HEADING.lineHeightFp ?? 20}fp`)'), true);

  const shelfRowSrc = readEts('entry/src/main/ets/features/bookshelf/ui/BookshelfFilterRow.ets');
  assert.equal(shelfRowSrc.includes('TYPE_CARD_SECTION_HEADING'), true);
  assert.equal(shelfRowSrc.includes('twoColumnCard'), true);
  assert.equal(shelfRowSrc.includes('singleColumnCard'), true);
  assert.equal(shelfRowSrc.includes('TextAlign.End'), true);

  const optionGroupSrc = readEts('entry/src/main/ets/ui/controls/ReaderOptionGroup.ets');
  assert.equal(/\.lineHeight\([^`][^)]+\)/.test(optionGroupSrc), false);

  const sourceChrome = readEts('entry/src/main/ets/features/source/ui/SourceV9Chrome.ets');
  assert.equal(sourceChrome.includes('.maxFontSize(12)'), false);
  assert.equal(sourceChrome.includes('ReaderOptionGroup('), true);

  const sourceRow = readEts('entry/src/main/ets/features/source/ui/SourceManagementListRow.ets');
  assert.equal(sourceRow.includes('.maxFontSize(11)'), false);
  assert.equal(sourceRow.includes('.maxFontSize(13)'), false);

  const sourceGroups = readEts('entry/src/main/ets/features/source/ui/SourceV9GroupsPage.ets');
  assert.equal(sourceGroups.includes('.maxFontSize(size)'), false);
});

test('critical test automation IDs remain preserved across refactored controls', () => {
  const shelfRow = readEts('entry/src/main/ets/features/bookshelf/ui/BookshelfFilterRow.ets');
  assert.ok(shelfRow.includes('reader-bookshelf-filter-'));
  assert.ok(shelfRow.includes('ReaderOptionGroup('));
  assert.equal(shelfRow.includes('Blank().width(layout.groupGap)'), false);
  assert.ok(shelfRow.includes('.width(Math.max(40, resetWidth))'));
  assert.ok(shelfRow.includes('readerUnionTouchRegion(Math.max(40, resetWidth), this.headingRowHeight())'));

  const searchPanel = readEts('entry/src/main/ets/features/search/ui/ReaderSearchFilterPanel.ets');
  assert.ok(searchPanel.includes('search-content-type-'));
  assert.ok(searchPanel.includes('reader-search-filter-online'));
  assert.ok(searchPanel.includes('ReaderOptionGroup('));
  assert.ok(searchPanel.includes('this.systemFontScale()'));

  const rssPage = readEts('entry/src/main/ets/features/rss/ui/RssPage.ets');
  assert.ok(rssPage.includes('ReaderOptionGroup('));
  assert.ok(rssPage.includes('RSS_CO_LOCATED_HEADER_HEIGHT'));

  const optionGroup = readEts('entry/src/main/ets/ui/controls/ReaderOptionGroup.ets');
  assert.ok(optionGroup.includes('top: GROOVE_INSET_VP'));
  assert.ok(optionGroup.includes('new ReaderPressFeedback('));

  const segmented = readEts('entry/src/main/ets/ui/controls/ReaderSegmentedControl.ets');
  assert.ok(segmented.includes("readerUnionTouchRegion('100%', this.trackHeight)"));

  const sourceTransfer = readEts('entry/src/main/ets/features/source/ui/SourceV9TransferPage.ets');
  assert.ok(sourceTransfer.includes('reader-source-v9-import-origin'));
  assert.ok(sourceTransfer.includes('.layoutWeight(2)'));
  assert.ok(sourceTransfer.includes('.layoutWeight(3)'));
});
