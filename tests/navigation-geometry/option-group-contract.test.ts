import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  estimateOptionLabelUnits,
  optionChipHeight,
  optionGroupMinRowWidth,
  optionItemMaxWidth,
  optionItemMinWidth,
  resolveCompactOptionGroupWidth,
  resolveSegmentThumbMetrics,
  resolveStackedOptionColumnCount,
  shouldStackOptionGroup,
} from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('ReaderOptionGroupGeometry preserves golden bounds, stacking and sliding thumb math', () => {
  assert.equal(optionItemMinWidth(2, 1.0), 44);
  assert.equal(optionItemMaxWidth(2, 1.0), 82);
  assert.ok(optionItemMinWidth(2, 1.5) > 44);
  assert.ok(optionItemMaxWidth(3, 1.0) > 82);
  assert.equal(optionChipHeight(1.0, false), 32);
  assert.equal(optionChipHeight(1.0, true), 32);
  assert.equal(optionChipHeight(1.5, false), 41);
  assert.equal(optionChipHeight(2.0, false), 50);
  assert.equal(optionChipHeight(2.0, true), 50);

  // W7-H2 #13: per-item content widths keep the four download status chips on one 320vp row.
  const downloadStatusChoices = [
    { id: 'all', label: '全部状态' },
    { id: 'active', label: '下载中' },
    { id: 'saved', label: '已下载' },
    { id: 'missing', label: '未下载' },
  ];
  const downloadStatusRow = optionGroupMinRowWidth(downloadStatusChoices, 1.0, true);
  assert.equal(downloadStatusRow, 246);
  assert.equal(shouldStackOptionGroup(1.0, 320, downloadStatusRow), false);
  assert.equal(shouldStackOptionGroup(1.0, 246, downloadStatusRow), false);
  assert.equal(shouldStackOptionGroup(1.0, 245, downloadStatusRow), true);
  assert.equal(optionGroupMinRowWidth([{ id: 'a', label: '全部状态' }], 1.0, true), 66);
  assert.equal(optionGroupMinRowWidth([{ id: 'a', label: '全部状态' }, { id: 'b', label: '下载中' }], 1.0, true), 126);
  assert.equal(resolveStackedOptionColumnCount(0, 1.0), 2);
  assert.equal(resolveStackedOptionColumnCount(160, 1.0), 1);
  assert.equal(resolveStackedOptionColumnCount(240, 1.0), 2);
  assert.equal(resolveStackedOptionColumnCount(260, 1.75), 1);
  assert.equal(resolveStackedOptionColumnCount(261, 1.0), 2);
  assert.equal(resolveStackedOptionColumnCount(262, 1.0), 3);
  assert.equal(resolveStackedOptionColumnCount(320, 1.0), 3);
  assert.equal(resolveStackedOptionColumnCount(320, 1.75), 2);
  assert.equal(resolveStackedOptionColumnCount(360, 1.0), 3);
  assert.equal(resolveStackedOptionColumnCount(680, 1.75), 3);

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

  assert.deepEqual(resolveSegmentThumbMetrics(0, 3, 3, 0), { width: 0, offsetX: 0, visible: false });
  assert.deepEqual(resolveSegmentThumbMetrics(216, 3, 3, 1), { width: 70, offsetX: 70, visible: true });
  assert.deepEqual(resolveSegmentThumbMetrics(216, 3, 3, 3), { width: 0, offsetX: 0, visible: false });
});

test('segmented and filter surfaces separate backgroundColor from linearGradient', () => {
  const files = [
    'entry/src/main/ets/ui/controls/ReaderOptionGroup.ets',
    'entry/src/main/ets/ui/controls/ReaderSegmentedControl.ets',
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
  assert.match(directorySrc, /id\('reader-control-directory-tab-' \+ tab\)/);
  assert.match(directorySrc, /accessibilitySelected\(this\.tab === tab\)/);
  assert.match(directorySrc, /\.lineHeight\('18fp'\)/);
  assert.doesNotMatch(directorySrc, /\.lineHeight\(TYPE_READER_DIRECTORY_SHEET_TAB/);

  const optionGroupSrc = readEts('entry/src/main/ets/ui/controls/ReaderOptionGroup.ets');
  assert.equal(/\.lineHeight\([^`][^)]+\)/.test(optionGroupSrc), false);

  const source = readEts('entry/src/main/ets/features/source/ui/SourceJourneySurface.ets');
  assert.doesNotMatch(source, /\.maxFontSize\(/);
  assert.match(source, /ReaderInlineSelect\(\{/);
});

test('critical test automation IDs remain preserved across refactored controls', () => {
  const shelf = readEts('entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets');
  assert.match(shelf, /ReaderOptionGroup\(\{[^;]*idPrefix: `reader-bookshelf-filter-/);
  assert.match(shelf, /focusId: 'reader-bookshelf-filter-toggle'/);
  assert.equal(/features\/search\//.test(shelf), false, 'BookshelfScene must not import from features/search');
  assert.match(shelf, /from '\.\.\/\.\.\/\.\.\/ui\/controls\/ReaderOptionGroupGeometry'/);
  assert.match(shelf, /ReaderOptionGroup\(\{[\s\S]*?surfaceContext:\s*'card'/);
  assert.match(shelf, /\.transition\(this\.filterTransition\(\)\)/);

  const search = readEts('entry/src/main/ets/features/search/ui/LibrarySearchResults.ets');
  assert.match(search, /\bReaderOptionGroup\s*\(/);
  assert.match(search, /reader-search-filter-online/);

  const optionGroup = readEts('entry/src/main/ets/ui/controls/ReaderOptionGroup.ets');
  assert.ok(optionGroup.includes('top: GROOVE_INSET_VP'));
  assert.ok(optionGroup.includes('new ReaderPressFeedback('));

  const segmented = readEts('entry/src/main/ets/ui/controls/ReaderSegmentedControl.ets');
  assert.ok(segmented.includes("readerUnionTouchRegion('100%', this.trackHeight)"));

  const source = readEts('entry/src/main/ets/features/source/ui/SourceJourneySurface.ets');
  for (const id of ['reader-source-group-trigger', 'reader-source-group-panel', 'reader-source-group-search',
    'reader-source-v9-import-origin', 'reader-source-v9-import-parse', 'reader-source-v9-import-review',
    'reader-source-v9-import-commit', 'reader-source-v9-import-result', 'reader-source-v9-import-return',
    'reader-source-batch-delete']) {
    assert.ok(source.includes(id), `Source journey is missing ${id}`);
  }
  assert.match(source, /selectionSemantic: true, primary: this.importMode === index/);

  const checkSheet = readEts('entry/src/main/ets/features/source/ui/SourceCheckSheet.ets');
  for (const id of ['reader-source-v9-check-sheet', 'reader-source-v9-check-run', 'reader-source-v9-check-close']) {
    assert.ok(checkSheet.includes(id), `Source check sheet is missing ${id}`);
  }
});

test('resolveGrooveThumbTrackWidth resolves measured, authored, available, and host widths in priority order', async () => {
  const geom = await import('../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts');
  assert.equal(typeof geom.resolveGrooveThumbTrackWidth, 'function');
  assert.equal(geom.resolveGrooveThumbTrackWidth(240, 200, 300, 180), 240);
  assert.equal(geom.resolveGrooveThumbTrackWidth(0, 200, 300, 180), 200);
  assert.equal(geom.resolveGrooveThumbTrackWidth(0, 0, 300, 180), 300);
  assert.equal(geom.resolveGrooveThumbTrackWidth(0, 0, 0, 180), 180);
  assert.equal(geom.resolveGrooveThumbTrackWidth(0, 0, 0, 0), 0);
});
