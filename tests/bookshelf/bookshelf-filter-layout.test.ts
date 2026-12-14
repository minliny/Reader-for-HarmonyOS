import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  optionFilterAxisLabelWidth,
  searchFilterAxisChipsWidth,
  searchFilterAxisInline,
  type ReaderOptionChoice,
} from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';
import {
  searchFilterAxisChipsWidth as searchLayoutChipsWidth,
  searchFilterAxisInline as searchLayoutAxisInline,
} from '../../entry/src/main/ets/features/search/presentation/SearchFilterLayout.ts';

const SOURCE_FILTERS: readonly ReaderOptionChoice[] = [
  { id: 'all', label: '全部来源' },
  { id: 'local', label: '本地' },
  { id: 'online', label: '在线' },
];

const CONTENT_FILTERS: readonly ReaderOptionChoice[] = [
  { id: 'all', label: '全部内容' },
  { id: 'text', label: '小说' },
  { id: 'manga', label: '漫画' },
];

test('shared option axis layout keeps bookshelf filters inline at standard font sizes and wraps on 1.3x+ or narrow viewports', () => {
  // 390vp phone: 390 - 2*16 (list padding) - 2*(12 + 1) (card padding + border) = 332vp inner width
  const phoneCardContentWidth = 332;
  assert.equal(searchFilterAxisInline(phoneCardContentWidth, 1.0, CONTENT_FILTERS, SOURCE_FILTERS), true);
  assert.equal(searchFilterAxisInline(phoneCardContentWidth, 1.15, CONTENT_FILTERS, SOURCE_FILTERS), true);
  assert.equal(searchFilterAxisInline(phoneCardContentWidth, 1.3, CONTENT_FILTERS, SOURCE_FILTERS), false);
  assert.equal(searchFilterAxisInline(phoneCardContentWidth, 1.5, CONTENT_FILTERS, SOURCE_FILTERS), false);
  assert.equal(searchFilterAxisInline(phoneCardContentWidth, 1.75, CONTENT_FILTERS, SOURCE_FILTERS), false);

  // 320vp narrow viewport: 320 - 32 - 26 = 262vp inner width wraps even at 1.0x
  assert.equal(searchFilterAxisInline(262, 1.0, CONTENT_FILTERS, SOURCE_FILTERS), false);

  // Invalid / non-positive width always wraps safely
  assert.equal(searchFilterAxisInline(0, 1.0, CONTENT_FILTERS, SOURCE_FILTERS), false);
  assert.equal(searchFilterAxisInline(-40, 1.0, CONTENT_FILTERS, SOURCE_FILTERS), false);
});

test('SearchFilterLayout re-exports the exact shared ReaderOptionGroupGeometry helpers without cross-feature imports', () => {
  assert.equal(searchLayoutAxisInline, searchFilterAxisInline);
  assert.equal(searchLayoutChipsWidth, searchFilterAxisChipsWidth);
  assert.equal(optionFilterAxisLabelWidth(1.0), 34);
  assert.equal(optionFilterAxisLabelWidth(1.3), 45);
  assert.equal(searchFilterAxisChipsWidth(332, 1.0), 290);

  const bookshelfSrc = readFileSync(
    new URL('../../entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets', import.meta.url),
    'utf8',
  );
  assert.equal(/features\/search\//.test(bookshelfSrc), false, 'BookshelfScene must not import from features/search');
  assert.match(bookshelfSrc, /from '\.\.\/\.\.\/\.\.\/ui\/controls\/ReaderOptionGroupGeometry'/);
  assert.match(bookshelfSrc, /ReaderOptionGroup\(\{[\s\S]*?surfaceContext:\s*'card'/);
  assert.match(bookshelfSrc, /\.transition\(this\.filterTransition\(\)\)/);
});
