import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});
const { DownloadBookView, DownloadChapter } =
  await import('../../entry/src/main/ets/features/downloads/application/DownloadCore.ts');
const { downloadDeleteIdentity } =
  await import('../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts');
hooks.deregister();

const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author', addedAt: 1, contentKind: 'text' as const };

test('delete confirmation binds an exact source, chapter index, URL and manifest revision', () => {
  const view = new DownloadBookView(book);
  const chapter = (url: string, version: string) => new DownloadChapter(7, 'chapter', url, true, 'completed', true, false, version);
  view.chapters = [chapter('url-a', 'v1')];
  const original = downloadDeleteIdentity([view], view.chapters);
  assert.equal(downloadDeleteIdentity([view], [chapter('url-a', 'v1')]), original);
  assert.notEqual(downloadDeleteIdentity([view], [chapter('url-b', 'v1')]), original);
  assert.notEqual(downloadDeleteIdentity([view], [chapter('url-a', 'v2')]), original);
  assert.notEqual(downloadDeleteIdentity([new DownloadBookView({ ...book, sourceId: 'two' })], view.chapters), original);
  assert.notEqual(downloadDeleteIdentity([view], undefined), original);
});
