import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SearchHistoryWindow, SearchInputOpening } from '../../entry/src/main/ets/features/search/presentation/SearchResults.ts';
import { SearchFilterOpening, searchFilterContentWidth, searchFilterSummary, searchFiltersFitInline } from '../../entry/src/main/ets/features/search/presentation/SearchFilterLayout.ts';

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
  assert.equal(searchFiltersFitInline(334, 320, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(140, 720, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(0, 720, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(334, 0, 1, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(334, 410, 1, types, sources, 1), true);
  assert.equal(searchFiltersFitInline(334, 410, 1.5, types, sources, 1), false);
  assert.equal(searchFiltersFitInline(900, 900, 2, types, sources, 1), false);
});

test('either filter axis can trigger chip wrapping independently', () => {
  const long = [{ id: 'a', label: '较长的分类名称' }, ...types.slice(1)];
  assert.equal(searchFiltersFitInline(240, 720, 1, types, sources, 1), true);
  assert.equal(searchFiltersFitInline(240, 720, 1, long, sources, 1), false);
  assert.equal(searchFiltersFitInline(240, 720, 1, types, long, 1), false);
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
  const width = searchFilterContentWidth(242, false, 1);
  assert.equal(width, 184);
  assert.equal(searchFiltersFitInline(width, 720, 1, types, sources, 1), false);
  const fitting = searchFilterContentWidth(244, false, 1);
  assert.equal(fitting, 186);
  assert.equal(searchFiltersFitInline(fitting, 720, 1, types, sources, 1), true);
  assert.equal(searchFilterContentWidth(260, true, 1), fitting);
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
