import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KeyedListRows } from '../../entry/src/main/ets/ui/foundation/ReaderKeyedListDiff.ts';
import { SearchHistoryWindow, SearchInputOpening } from '../../entry/src/main/ets/features/search/presentation/SearchResults.ts';
import {
  SearchFilterCounts, SearchFilterOpening, SearchResultListLayout, buildSearchFilterSourceChoices,
  buildSearchFilterTypeChoices, formatSearchFilterCount, searchFilterAxisChipsWidth, searchFilterAxisInline,
  searchFilterBudgetSourceChoices, searchFilterBudgetTypeChoices, searchFilterContentWidth, searchFilterSummary,
  searchFiltersFitInline, searchResultsContentEndOffset, searchResultsContentStartOffset,
} from '../../entry/src/main/ets/features/search/presentation/SearchFilterLayout.ts';
import { compactOptionGroupRowWidth, shouldStackOptionGroup } from '../../entry/src/main/ets/ui/controls/ReaderOptionGroupGeometry.ts';

const types = [{ id: '全部类型', label: '全部' }, { id: '小说', label: '小说' }, { id: '漫画', label: '漫画' }];
const sources = [{ id: '全部', label: '全部' }, { id: '本地', label: '本地' }, { id: '在线', label: '在线' }];

test('quick reset describes only active dimensions and keeps type and source independent', () => {
  assert.equal(searchFilterSummary('全部', '全部类型'), '');
  assert.equal(searchFilterSummary('全部', '漫画'), '漫画');
  assert.equal(searchFilterSummary('本地', '全部类型'), '本地');
  assert.equal(searchFilterSummary('在线', '漫画'), '漫画 · 在线');
  assert.equal(searchFilterSummary('本地', '小说'), '小说 · 本地');
});

test('the inline card leaves room for a result and yields to the scrollable sheet on small windows', () => {
  assert.equal(searchFiltersFitInline(334, 720, 1, types, sources, 1), true);
  assert.equal(searchFiltersFitInline(334, 270, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(140, 720, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(0, 720, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(334, 0, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(334, 280, 1, types, sources, 1), true);
  assert.equal(searchFiltersFitInline(334, 280, 1.5, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(900, 900, 2, types, sources, 1), false);
});

test('either filter axis can trigger chip wrapping independently', () => {
  const long = [{ id: 'a', label: '较长的分类名称' }, ...types.slice(1)];
  assert.equal(searchFiltersFitInline(240, 720, 1, types, sources, 1), true);
  assert.equal(searchFilterAxisInline(240, 1, types, sources), true);
  assert.equal(searchFilterAxisInline(240, 1, long, sources), false);
  assert.equal(searchFilterAxisInline(240, 1, types, long), false);
  assert.equal(searchFiltersFitInline(190, 720, 1, long, sources, 1), false);
  assert.equal(searchFiltersFitInline(190, 720, 1, types, long, 1), false);
});

test('only the current filter host may update selection or reset results', () => {
  const first = new SearchFilterOpening(1, true);
  const sheet = new SearchFilterOpening(2, false);
  const reopened = new SearchFilterOpening(3, true);
  assert.equal(first.accepts(true, first, true), true);
  assert.equal(first.accepts(false, first, true), false);
  assert.equal(first.accepts(true, first, false), false);
  assert.equal(first.accepts(true, sheet, false), false);
  assert.equal(sheet.accepts(true, sheet, false), true);
  assert.equal(first.accepts(true, reopened, true), false);
  assert.equal(reopened.accepts(true, reopened, true), true);
});

test('inline choice rows pay both card borders at the stacking threshold', () => {
  const width = searchFilterContentWidth(207, false, 1);
  assert.equal(width, 153);
  assert.equal(searchFiltersFitInline(width, 720, 1, types, sources, 1), false);
  const fitting = searchFilterContentWidth(208, false, 1);
  assert.equal(fitting, 154);
  assert.equal(searchFiltersFitInline(fitting, 720, 1, types, sources, 1), true);
  assert.equal(searchFilterContentWidth(224, true, 1), fitting);
});

test('long search history grows on demand and keyword IDs follow their current positions after deletion', () => {
  const words = Array.from({ length: 205 }, (_, index) => '关键词' + index);
  let window = new SearchHistoryWindow(words);
  assert.ok(window.hasMore && window.words.length > 0 && window.words.length < words.length);
  while (window.hasMore) {
    const next = window.extend(words);
    assert.ok(next.words.length > window.words.length);
    window = next;
  }
  assert.deepEqual(window.words, words);
  const trimmed = new SearchHistoryWindow(words.slice(1), window.words.length);
  assert.equal(trimmed.indices.get(words[1]), 0);
  assert.equal(trimmed.indices.has(words[0]), false);
  assert.equal(trimmed.hasMore, false);
});

test('queued history actions cannot cross submit, fast edit, remount or a new search entry', () => {
  const first = new SearchInputOpening(8, 13, 21);
  assert.equal(first.accepts(true, new SearchInputOpening(8, 13, 21)), true);
  assert.equal(first.accepts(false, first), false);
  for (const current of [
    new SearchInputOpening(8, 13, 23), // submit then edit before the header is rebound
    new SearchInputOpening(8, 14, 21), // header remounted
    new SearchInputOpening(9, 13, 21), // new entry
  ]) {
    assert.equal(first.accepts(true, current), false);
    assert.equal(current.accepts(true, current), true);
  }
});

test('changing both dimensions never routes a sheet through a transient inline layout', () => {
  const fits = (width: number, height: number) =>
    searchFiltersFitInline(width, height, 1, types, sources, 1);
  const sheet = new SearchFilterOpening(4, fits(140, 700));
  assert.equal(sheet.inline, false);
  assert.equal(fits(640, 700), true, 'the intermediate width would incorrectly retire the opening');
  const landscape = sheet.fit(fits(640, 270));
  assert.equal(landscape, sheet);
  const card = landscape.fit(fits(640, 700));
  assert.equal(card.generation, sheet.generation + 1);
  assert.equal(sheet.accepts(true, card, true), false);
});

test('full-height results account for the tools row in narrow and wide windows', () => {
  for (const columns of [1, 2]) {
    const list = new SearchResultListLayout(columns === 2);
    assert.equal(list.listIndex(0), 1);
    assert.equal(list.listIndex(4), 5);
    assert.equal(list.firstItem(0), 0);
    assert.equal(list.firstItem(1), 0);
    assert.equal(list.firstItem(1 + columns), columns);
    assert.equal(list.lastItem(1, 5), columns - 1);
    assert.equal(list.lastItem(list.listIndex(4) + 1, 5), 4);
    for (let index = 0; index < 5; index++) {
      const position = list.listIndex(index);
      assert.ok(list.firstItem(position) <= index && list.lastItem(position, 5) >= index);
    }
  }
});

test('adding a neighbour or promoting a precise match preserves the pressed work in both layouts', () => {
  for (const expanded of [false, true]) {
    const layout = new SearchResultListLayout(expanded);
    const data = new KeyedListRows<string>();
    const sync = (works: string[]): void => {
      data.sync(works, key => key, (before, after) => before !== after, () => {});
    };
    sync(['A']);
    const id = data.renderKey('A');
    for (const works of [['A', 'B'], ['match', 'A', 'B']]) {
      sync(works);
      assert.equal(data.renderKey('A'), id);
      assert.equal(layout.listIndex(works.indexOf('A')), works.indexOf('A') + 1);
      assert.notEqual(layout.listIndex(0), layout.listIndex(1), 'works in the same lane row need individual list items');
    }
  }
});

test('search filter counts follow the other dimension and count grouped titles once', () => {
  const counts = new SearchFilterCounts();
  assert.equal(counts.include('local', false, '在线', '漫画'), false);
  assert.equal(counts.include('local', true, '在线', '漫画'), false);
  assert.equal(counts.include('web1', false, '在线', '漫画'), false);
  assert.equal(counts.include('web2', true, '在线', '漫画'), true);
  assert.equal(counts.include('web3', true, '在线', '漫画'), true);
  assert.deepEqual([counts.novels, counts.comics, counts.local, counts.online], [1, 2, 1, 2]);
});

test('column changes keep the anchored book in view across regrouping and live inserts', () => {
  const keys = Array.from({ length: 43 }, (_, index) => 'book-' + index);
  const next = ['incoming', ...keys];
  for (const wide of [false, true]) {
    const before = new SearchResultListLayout(wide);
    const after = new SearchResultListLayout(!wide);
    const anchor = keys[before.firstItem(11)];
    const index = next.indexOf(anchor);
    const line = after.listIndex(index);
    assert.notEqual(line, 11);
    assert.ok(next.slice(after.firstItem(line), after.lastItem(line, next.length) + 1).includes(anchor));
  }
});

test('inline filters budget for the toolbar, reset targets and streaming progress', () => {
  assert.equal(searchFiltersFitInline(334, 272, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(334, 273, 1, types, sources, 1), true);
});

test('phone viewports keep both filter axes horizontal with structured counts and degrade on large fonts', () => {
  const counts = new SearchFilterCounts();
  for (let i = 0; i < 3; i++) counts.include('local', false, '全部', '全部类型');
  for (let i = 0; i < 23; i++) counts.include('web1', false, '全部', '全部类型');
  for (let i = 0; i < 22; i++) counts.include('web2', true, '全部', '全部类型');
  const countedTypes = buildSearchFilterTypeChoices(counts);
  const countedSources = buildSearchFilterSourceChoices(counts);
  const budgetTypes = searchFilterBudgetTypeChoices();
  const budgetSources = searchFilterBudgetSourceChoices();
  const content366 = searchFilterContentWidth(366, false, 1);
  assert.equal(searchFilterAxisInline(content366, 1, countedTypes, countedSources, budgetTypes, budgetSources), true);
  assert.equal(searchFiltersFitInline(content366, 700, 1, countedTypes, countedSources, 1, budgetTypes, budgetSources), true);
  assert.equal(searchFilterAxisInline(content366, 1.5, countedTypes, countedSources, budgetTypes, budgetSources), false);
});

test('filter counts cap displayed labels at 99+ while keeping exact accessibility totals and online controlId', () => {
  assert.equal(formatSearchFilterCount(0), '0');
  assert.equal(formatSearchFilterCount(99), '99');
  assert.equal(formatSearchFilterCount(100), '99+');
  assert.equal(formatSearchFilterCount(-3), '0');
  assert.equal(formatSearchFilterCount(Number.NaN), '0');

  const counts = new SearchFilterCounts();
  for (let i = 0; i < 120; i++) counts.include('web1', false, '全部', '全部类型');
  for (let i = 0; i < 5; i++) counts.include('local', true, '全部', '全部类型');
  const typeChoices = buildSearchFilterTypeChoices(counts);
  const sourceChoices = buildSearchFilterSourceChoices(counts);
  assert.deepEqual(typeChoices, [
    { id: '全部类型', label: '全部 99+', accessibilityLabel: '全部 125' },
    { id: '小说', label: '小说 99+', accessibilityLabel: '小说 120' },
    { id: '漫画', label: '漫画 5' },
  ]);
  assert.deepEqual(sourceChoices, [
    { id: '全部', label: '全部 99+', accessibilityLabel: '全部 125' },
    { id: '本地', label: '本地 5' },
    { id: '在线', label: '在线 99+', controlId: 'reader-search-filter-online', accessibilityLabel: '在线 120' },
  ]);
});

test('streaming count growth stays invariant across viewports and never lets parent inline budget disagree with child wrapping', () => {
  const countsList = [0, 1, 9, 10, 99, 100, 999, 1000, 9999];
  const viewports = [320, 330, 350, 366, 390, 420];
  const scales = [1, 1.25, 1.5, 2];
  const budgetTypes = searchFilterBudgetTypeChoices();
  const budgetSources = searchFilterBudgetSourceChoices();

  for (const fontScale of scales) {
    for (const viewportWidth of viewports) {
      const contentWidth = searchFilterContentWidth(viewportWidth, false, 1);
      const chipsWidth = searchFilterAxisChipsWidth(contentWidth, fontScale);
      const zero = new SearchFilterCounts();
      const zeroTypes = buildSearchFilterTypeChoices(zero);
      const zeroSources = buildSearchFilterSourceChoices(zero);
      const baselineInline = searchFiltersFitInline(contentWidth, 720, fontScale, zeroTypes, zeroSources, 1, budgetTypes, budgetSources);
      const baselineAxis = searchFilterAxisInline(contentWidth, fontScale, zeroTypes, zeroSources, budgetTypes, budgetSources);

      for (const n of countsList) {
        const counts = new SearchFilterCounts();
        counts.novels = n;
        counts.online = n;
        const currentTypes = buildSearchFilterTypeChoices(counts);
        const currentSources = buildSearchFilterSourceChoices(counts);
        const inline = searchFiltersFitInline(contentWidth, 720, fontScale, currentTypes, currentSources, 1, budgetTypes, budgetSources);
        const axisInline = searchFilterAxisInline(contentWidth, fontScale, currentTypes, currentSources, budgetTypes, budgetSources);

        assert.equal(inline, baselineInline, `fitInline width=${viewportWidth} scale=${fontScale} count=${n}`);
        assert.equal(axisInline, baselineAxis, `axisInline width=${viewportWidth} scale=${fontScale} count=${n}`);

        const typeRowWidth = compactOptionGroupRowWidth(currentTypes, fontScale);
        const sourceRowWidth = compactOptionGroupRowWidth(currentSources, fontScale);
        if (inline) {
          assert.equal(shouldStackOptionGroup(fontScale, contentWidth, typeRowWidth), false,
            `type wraps when card inline width=${viewportWidth} scale=${fontScale} count=${n}`);
          assert.equal(shouldStackOptionGroup(fontScale, contentWidth, sourceRowWidth), false,
            `source wraps when card inline width=${viewportWidth} scale=${fontScale} count=${n}`);
        }
        if (axisInline) {
          assert.equal(shouldStackOptionGroup(fontScale, chipsWidth, typeRowWidth), false,
            `type wraps when axis inline width=${viewportWidth} scale=${fontScale} count=${n}`);
          assert.equal(shouldStackOptionGroup(fontScale, chipsWidth, sourceRowWidth), false,
            `source wraps when axis inline width=${viewportWidth} scale=${fontScale} count=${n}`);
        }
      }
    }
  }
});

test('1.5x font scale uses real control growth instead of scaling fixed card padding', () => {
  assert.equal(searchFiltersFitInline(334, 320, 1.5, types, sources, 1), true);
  assert.equal(searchFiltersFitInline(334, 290, 1.5, types, sources, 1), false);
});

test('search result list offsets share a single calculation for start clearance and streaming tail', () => {
  assert.equal(searchResultsContentStartOffset(56), 58);
  assert.equal(searchResultsContentStartOffset(NaN), 2);
  assert.equal(searchResultsContentStartOffset(-10), 2);
  assert.equal(searchResultsContentEndOffset(false), 20);
  assert.equal(searchResultsContentEndOffset(true), 92);
});
