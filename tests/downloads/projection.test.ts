import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDownloadBookView, downloadsProvenEmpty, filterDownloadBooks, formatDownloadStorageBytes,
  projectDownloadBookAvailability, type DownloadChapterView } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadProjection.ts';

const book = { sourceId: 'source-a', bookId: 'book-a', title: '书', author: '作者', contentKind: 'text' as const, addedAt: 0 };
function chapter(chapterIndex: number, queueState: DownloadChapterView['queueState'], localComplete = false): DownloadChapterView {
  return { chapterIndex, chapterId: `chapter-${chapterIndex}`, title: `章节${chapterIndex}`, queueState, localComplete,
    navigable: true, stateLabel: '' };
}

test('a queued chapter keeps the pause action when a sibling failed', () => {
  const view = projectDownloadBookAvailability(createDownloadBookView(book), [chapter(1, 'failed'), chapter(2, 'queued')], 2);
  assert.equal(view.statusAction, 'pause');
  assert.equal(view.downloadedChapters, 0);
  assert.equal(view.progressPercent, 0);
});

test('verified availability excludes non-navigable rows and leaves unknown sort values last', () => {
  const ready = projectDownloadBookAvailability(createDownloadBookView(book),
    [chapter(1, 'cached', true), { ...chapter(2, 'cached', true), navigable: false }], 1, 33);
  const missing = createDownloadBookView({ ...book, bookId: 'book-b' });
  assert.equal(ready.statusAction, 'completed');
  assert.equal(ready.downloadedChapters, 1);
  assert.equal(ready.progressPercent, 100);
  for (const direction of ['asc', 'desc'] as const) {
    const sorted = filterDownloadBooks([missing, ready], { query: '', type: 'all', state: 'all', sourceId: 'all',
      sort: 'size', direction });
    assert.deepEqual(sorted.map(row => row.bookId), ['book-a', 'book-b']);
  }
});

test('local imported books stay read-only and satisfy downloadsProvenEmpty', () => {
  const localBook = { sourceId: 'local', bookId: 'local-1', title: '本地书', author: '作者',
    contentKind: 'text' as const, addedAt: 10 };
  const initial = createDownloadBookView(localBook);
  assert.equal(initial.state, 'downloaded');
  assert.equal(initial.stateLabel, '本地导入');
  assert.equal(initial.statusAction, 'local');

  const ready = projectDownloadBookAvailability(initial, [chapter(1, 'completed', true)], 1, 2048);
  assert.equal(ready.state, 'downloaded');
  assert.equal(ready.stateLabel, '本地导入');
  assert.equal(ready.statusAction, 'local');
  assert.equal(downloadsProvenEmpty([ready]), true);
});

test('partial, full, paused, failed, and active remote books project distinct status actions', () => {
  const partial = projectDownloadBookAvailability(createDownloadBookView(book),
    [chapter(1, 'cached', true), chapter(2, 'missing', false)], 2);
  assert.equal(partial.state, 'downloaded');
  assert.equal(partial.stateLabel, '部分已下');
  assert.equal(partial.statusAction, 'range');

  const full = projectDownloadBookAvailability(createDownloadBookView(book),
    [chapter(1, 'cached', true), chapter(2, 'completed', true)], 2);
  assert.equal(full.state, 'downloaded');
  assert.equal(full.stateLabel, '已下载');
  assert.equal(full.statusAction, 'completed');

  const paused = projectDownloadBookAvailability(createDownloadBookView(book),
    [chapter(1, 'cached', true), chapter(2, 'paused', false)], 2);
  assert.equal(paused.state, 'downloading');
  assert.equal(paused.stateLabel, '已暂停');
  assert.equal(paused.statusAction, 'resume');

  const failed = projectDownloadBookAvailability(createDownloadBookView(book),
    [chapter(1, 'failed', false), chapter(2, 'missing', false)], 2);
  assert.equal(failed.state, 'downloading');
  assert.equal(failed.stateLabel, '下载失败');
  assert.equal(failed.statusAction, 'retry');
});

test('formatDownloadStorageBytes formats sub-megabyte totals in KB or B instead of 0 MB', () => {
  assert.equal(formatDownloadStorageBytes(400 * 1024), '400 KB');
  assert.equal(formatDownloadStorageBytes(512), '512 B');
  assert.equal(formatDownloadStorageBytes(0), '0 MB');
});
