import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { detailChapterEmptyText, detailDirectoryTargetIsCurrent,
  detailInfoCacheText, detailInfoGroupText, resolveDetailDirectorySummary } from '../../entry/src/main/ets/features/reading/presentation/DetailDirectorySummaryPolicy.ts';

function chapter(index: number, navigable?: boolean, downloadState: LocalReadingTocEntry['downloadState'] = 'missing'):
  LocalReadingTocEntry {
  return { index, title: `章节 ${index}`, navigable, downloadState };
}

test('novel summary follows canonical readable order and estimates progress by rank', () => {
  const toc = [chapter(1, false), chapter(10, undefined, 'cached'), chapter(32, false),
    chapter(45, true, 'completed'), chapter(90, true)];
  const summary = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 45 });
  assert.equal(summary.chapterCountText, '3 章');
  assert.equal(detailInfoCacheText('remote', toc, false, true), '已缓存 2 章');
  assert.ok(!Object.hasOwn(summary, 'cacheText'));
  assert.deepEqual(summary.latest.map(target => target.chapterIndex), [90, 45, 10]);
  assert.deepEqual(summary.reading, {
    title: '章节 45', chapterIndex: 45, canonicalChapterTitle: '章节 45', ordinal: 2,
  });
  assert.deepEqual(summary.latest.map(target => [target.chapterIndex, target.ordinal]), [[90, 3], [45, 2], [10, 1]]);
  assert.deepEqual(summary.latest.filter(target => target.chapterIndex === summary.currentChapterIndex), [summary.reading]);
  assert.equal(summary.readingLabel, '正在阅读');
  assert.equal(summary.readingMetaText, '第 2 / 3 章 · 33%');
  assert.equal(summary.latestOrderText, '倒序');
  assert.equal(summary.percent, 33);
  assert.equal(summary.positionText, '');
});

for (const count of [1, 5, 10, 1418]) {
  test(`the latest list contains at most ten readable chapters in reverse order (${count} chapters)`, () => {
    const toc = Array.from({ length: count }, (_, index) => chapter(index, true));
    const summary = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 0 });
    assert.equal(summary.chapterCount, count);
    assert.equal(summary.chapterCountText, `${count} 章`);
    assert.equal(summary.reading.chapterIndex, 0);
    assert.equal(summary.reading.ordinal, 1);
    assert.equal(summary.currentChapterIndex, 0);
    assert.equal(summary.percent, 0);
    assert.equal(summary.readingLabel, '正在阅读');
    assert.equal(summary.readingMetaText, `第 1 / ${count} 章 · 0%`);
    assert.equal(summary.latestOrderText, count > 10 ? '倒序 · 近 10 章' : '倒序');
    assert.deepEqual(summary.latest.map(target => target.chapterIndex),
      Array.from({ length: Math.min(count, 10) }, (_, offset) => count - offset - 1));
    assert.deepEqual(summary.latest.map(target => target.ordinal),
      Array.from({ length: Math.min(count, 10) }, (_, offset) => count - offset));
    assert.equal(summary.latest.filter(target => target.chapterIndex === summary.currentChapterIndex).length, count <= 10 ? 1 : 0);
    assert.equal(toc[0].index, 0);
    assert.equal(toc.at(-1)?.index, count - 1);
  });
}

test('an unread book opens the first readable chapter without marking it current', () => {
  const toc = [chapter(3, false), chapter(7, undefined), chapter(12, true)];
  const summary = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: -1 });
  assert.deepEqual(summary.reading, {
    title: '章节 7', chapterIndex: 7, canonicalChapterTitle: '章节 7', ordinal: 1,
  });
  assert.equal(summary.readingLabel, '尚未开始');
  assert.equal(summary.readingMetaText, '第 1 / 2 章 · 0%');
  assert.equal(summary.latestOrderText, '倒序');
  assert.deepEqual(summary.latest.map(target => target.chapterIndex), [12, 7]);
  assert.equal(summary.currentChapterIndex, undefined);
  assert.equal(summary.percent, 0);
  assert.equal(summary.positionText, '未开始阅读');
});

test('an unavailable saved chapter keeps the full-directory fallback and its actual progress state', () => {
  const toc = [chapter(60, true, 'unknown'), chapter(71, false, 'completed'), chapter(90, true, 'unknown')];
  const summary = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 71 });
  assert.deepEqual(summary.reading, { title: '请在完整目录中定位' });
  assert.deepEqual(summary.latest.map(target => target.chapterIndex), [90, 60]);
  assert.equal(summary.readingLabel, '正在阅读');
  assert.equal(summary.readingMetaText, '暂无法定位阅读进度');
  assert.equal(summary.positionText, '暂无法定位阅读进度');
  assert.equal(detailInfoCacheText('remote', toc, false, true), '缓存状态未知');
  assert.equal(summary.percent, undefined);
});

test('manga lists only proved chapters and displays its chapter and page without a novel percent', () => {
  const toc = [chapter(60, true), chapter(71, false), chapter(90), chapter(100, true), chapter(110, true)];
  const position = { chapterIndex: 100, chapterTitle: '第 20 话', pageOrdinal: 3, totalPages: 16 };
  const summary = resolveDetailDirectorySummary({ toc, manga: true, currentChapterIndex: 60, mangaPosition: position });
  assert.equal(summary.chapterCountText, '3 话');
  assert.deepEqual(summary.latest.map(target => target.chapterIndex), [110, 100, 60]);
  assert.deepEqual(summary.reading, {
    title: '第 20 话', chapterIndex: 100, canonicalChapterTitle: '章节 100', ordinal: 2,
  });
  assert.deepEqual(summary.latest.filter(target => target.chapterIndex === summary.currentChapterIndex).map(target => target.chapterIndex), [100]);
  assert.equal(summary.percent, undefined);
  assert.equal(summary.positionText, '第 20 话 · 第 4 页 / 16 页');
  assert.equal(summary.readingMetaText, '第 20 话 · 第 4 页 / 16 页');
  const barePage = resolveDetailDirectorySummary({ toc, manga: true, currentChapterIndex: -1,
    mangaPosition: { pageOrdinal: 2 } });
  assert.deepEqual(barePage.reading, { title: '请在完整目录中定位' });
  assert.equal(barePage.positionText, '第 3 页');
  assert.equal(barePage.readingMetaText, '第 3 页');
});

test('long catalogs skip unproved manga chapters and keep verified current targets in readable order', () => {
  const toc = Array.from({ length: 14 }, (_, ordinal) =>
    chapter(ordinal * 10, ordinal === 8 ? false : ordinal === 9 ? undefined : true));
  const manga = resolveDetailDirectorySummary({ toc, manga: true, currentChapterIndex: 100 });
  assert.equal(manga.chapterCount, 12);
  assert.equal(manga.reading.chapterIndex, 100);
  assert.equal(manga.latestOrderText, '倒序 · 近 10 话');
  assert.deepEqual(manga.latest.map(target => target.chapterIndex), [130, 120, 110, 100, 70, 60, 50, 40, 30, 20]);
  assert.deepEqual(manga.latest.map(target => target.ordinal), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  const unproved = resolveDetailDirectorySummary({ toc, manga: true, currentChapterIndex: 90 });
  assert.equal(unproved.reading.chapterIndex, undefined);
  assert.equal(unproved.latest.some(target => target.chapterIndex === 90), false);

  const staleText = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 71 });
  assert.equal(staleText.chapterCount, 13);
  assert.equal(staleText.reading.chapterIndex, undefined);
  assert.deepEqual(staleText.latest.map(target => target.chapterIndex), [130, 120, 110, 100, 90, 70, 60, 50, 40, 30]);
  const implicitText = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 90 });
  assert.equal(implicitText.reading.chapterIndex, 90);
  const short = resolveDetailDirectorySummary({ toc: toc.slice(0, 3), manga: false, currentChapterIndex: 100 });
  assert.equal(short.chapterCount, 3);
  assert.equal(short.reading.chapterIndex, undefined);
  assert.deepEqual(short.latest.map(target => target.chapterIndex), [20, 10, 0]);
});

test('catalog state retains the loading/error copy and empty default', () => {
  assert.equal(detailChapterEmptyText(' 正在加载 ', false, '网络错误'), '正在加载');
  assert.equal(detailChapterEmptyText('', false, ' 网络错误 '), '网络错误');
  assert.equal(detailChapterEmptyText('', false, ' '), '暂无章节信息');
  assert.equal(detailChapterEmptyText('', true, '网络错误'), '暂无章节信息');
});

test('empty directories have no rows, and display titles keep their canonical chapter identity', () => {
  for (const toc of [[], [chapter(3, false)]]) {
    const empty = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: -1 });
    assert.equal(empty.chapterCountText, '0 章');
    assert.deepEqual(empty.latest, []);
    assert.equal(empty.reading.chapterIndex, undefined);
    assert.equal(empty.percent, undefined);
  }
  const toc = [{ ...chapter(7, true), displayTitle: ' 第一回 ' }, chapter(9, false)];
  const summary = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 7 });
  assert.deepEqual(summary.latest, [{ title: '第一回', chapterIndex: 7, canonicalChapterTitle: '章节 7', ordinal: 1 }]);
  assert.deepEqual(summary.reading, summary.latest[0]);
});

test('repeated display titles select by canonical chapter and index', () => {
  const toc = [chapter(7, true), { ...chapter(9, true), displayTitle: '章节 7' }];
  const summary = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 7 });
  assert.deepEqual(summary.latest.map(target => [target.title, target.chapterIndex === summary.currentChapterIndex, target.chapterIndex]),
    [['章节 7', false, 9], ['章节 7', true, 7]]);
});

test('reading and latest taps reject reindexed, renamed and non-navigable targets', () => {
  const summarize = (toc: LocalReadingTocEntry[]) => resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: -1 });
  const displayed = summarize([chapter(7)]);
  const same = summarize([chapter(7, true, 'cached')]);
  const reindexed = summarize([{ ...chapter(9), title: '章节 7' }]);
  const renamed = summarize([{ ...chapter(7), title: '修订版' }]);
  const unavailable = summarize([chapter(7, false)]);
  for (const kind of ['reading', 'latest'] as const) {
    const target = kind === 'reading' ? displayed.reading : displayed.latest[0];
    assert.equal(detailDirectoryTargetIsCurrent(target, same, kind), true);
    assert.equal(detailDirectoryTargetIsCurrent(target, reindexed, kind), false);
    assert.equal(detailDirectoryTargetIsCurrent(target, renamed, kind), false);
    assert.equal(detailDirectoryTargetIsCurrent(target, unavailable, kind), false);
  }
});

test('latest taps reject targets pushed out by a refresh while retaining targets at a different rank', () => {
  const toc = Array.from({ length: 10 }, (_, index) => chapter(index));
  const displayed = resolveDetailDirectorySummary({ toc, manga: false, currentChapterIndex: 0 });
  const refreshed = resolveDetailDirectorySummary({ toc: [...toc, chapter(10)], manga: false, currentChapterIndex: 9 });
  assert.equal(detailDirectoryTargetIsCurrent(displayed.latest[0], refreshed, 'latest'), true);
  assert.equal(detailDirectoryTargetIsCurrent(displayed.latest[9], refreshed, 'latest'), false);
  assert.equal(detailDirectoryTargetIsCurrent(displayed.reading, refreshed, 'reading'), false);
});

test('shortcuts reject a changed canonical chapter even if its index and displayed title match', () => {
  const position = { chapterIndex: 7, chapterTitle: '第七话', pageOrdinal: 3 };
  const before = resolveDetailDirectorySummary({
    toc: [{ ...chapter(7, true), displayTitle: '第七话' }], manga: true, currentChapterIndex: 7, mangaPosition: position,
  });
  const after = resolveDetailDirectorySummary({
    toc: [{ ...chapter(7, true), title: '不同的章节', displayTitle: '第七话' }],
    manga: true, currentChapterIndex: 7, mangaPosition: position,
  });
  assert.equal(before.reading.title, after.reading.title);
  assert.equal(before.latest[0].title, after.latest[0].title);
  assert.equal(detailDirectoryTargetIsCurrent(before.reading, after, 'reading'), false);
  assert.equal(detailDirectoryTargetIsCurrent(before.latest[0], after, 'latest'), false);
});

test('the source card displays real group, default shelf, and unshelved labels', () => {
  assert.equal(detailInfoGroupText(true, ' 待读 '), '待读');
  assert.equal(detailInfoGroupText(true, '  '), '默认书架');
  assert.equal(detailInfoGroupText(true, undefined), '分组');
  assert.equal(detailInfoGroupText(false, '旧分组'), '分组');
});

test('source card cache status distinguishes local files, missing data, and readable manga entries', () => {
  assert.equal(detailInfoCacheText('local', [], false, true), '本地完整');
  assert.equal(detailInfoCacheText('local', [], false, false), '原书不可用');
  assert.equal(detailInfoCacheText('local', [], false, false, true), '正在读取目录');
  assert.equal(detailInfoCacheText('remote', [], false, true), '缓存状态未知');
  assert.equal(detailInfoCacheText('remote', [chapter(7)], false, true), '未离线');
  assert.equal(detailInfoCacheText('remote', [chapter(4, false, 'completed'), chapter(7, true, 'cached')],
    true, true), '已缓存 1 话');
});
