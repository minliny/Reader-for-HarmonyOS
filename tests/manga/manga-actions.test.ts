import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { MangaDownloadActionsGateway } from '../../entry/src/main/ets/features/manga/application/MangaDownloadActionsGateway.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';

const book = { sourceId: 'source', bookId: 'book', title: 'Book', author: 'Author' };
const { sourceId, bookId } = book;
const chapter = { sourceId, bookId, chapterId: downloadChapterUrl(bookId, 2) };
const session = {
  identity: { sourceId, bookId },
  contentKind: 'manga',
  book: { title: book.title, author: book.author },
  entries: [{ index: 2, title: 'Ch 2', url: chapter.chapterId, navigable: true }],
} as const;

async function openMangaDownloads(
  t: TestContext,
  versions: string[],
  retainedAt: number,
  remove: (version: string) => boolean,
) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-manga-download-actions-'));
  let opened: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await opened?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const cli = opened = await createRealCoreCliRuntime({ dataDirectory });
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 3);
  const rule = await mangaSourceVersion(cli, sourceId);
  const manifests = versions.map(version => mangaManifest(chapter, version, rule));
  const head = { chapter, manifestVersion: versions[0] };
  const retained = { ...head, retainedAt };
  await applyMangaSnapshot(cli, manifests, [head]);
  await cli.request('manga.retention.set', { chapter, retain: true, retainedAt });

  const retentionCalls: Array<{ retain: boolean; retainedAt?: number }> = [];
  const gateway = new MangaDownloadActionsGateway(createDownloadRuntimePortFixture({
    ...cli,
    async request(method: string, params: JsonObject) {
      if (method === 'manga.retention.set') {
        retentionCalls.push({ retain: Boolean(params['retain']), retainedAt: params['retainedAt'] as number | undefined });
      }
      return cli.request(method, params);
    },
  }, {
    imageResources: {
      listMangaDownloadChapters: async () => [chapter],
      listMangaDownloadVersions: async () => versions,
      deleteMangaDownload: async (owner: typeof chapter, version: string) => {
        assert.deepEqual(owner, chapter);
        return remove(version);
      },
    },
  }));
  const getRetention = async () => (await cli.request('manga.retention.get', { chapter })).data['retention'];
  assert.deepEqual(await getRetention(), retained);
  return { gateway, retentionCalls, retained, getRetention };
}

test('H16: MangaDownloadActionsGateway restores retention when deleteMangaDownload reports protected', async t => {
  const source = await openMangaDownloads(t, ['old-edition'], 12345, () => false);
  const outcome = await source.gateway.deleteSelectedDownloads(session as never, [2], undefined, () => true);
  assert.deepEqual(outcome, { removedVersions: 0, protectedVersions: 1 });
  assert.deepEqual(source.retentionCalls, [
    { retain: false, retainedAt: undefined },
    { retain: true, retainedAt: 12345 },
  ]);
  assert.deepEqual(await source.getRetention(), source.retained);
});

test('H16: deleteSelectedDownloads restores retention on mid-loop cancellation without re-retaining an already-deleted head version', async t => {
  let isCurrent = true;
  const cancelled = await openMangaDownloads(t, ['v-head'], 99, () => {
    isCurrent = false;
    return false;
  });
  await assert.rejects(
    () => cancelled.gateway.deleteSelectedDownloads(session as never, [2], undefined, () => isCurrent),
    /漫画下载状态需要重新读取/,
  );
  assert.deepEqual(cancelled.retentionCalls.map(call => call.retain), [false, true]);
  assert.deepEqual(await cancelled.getRetention(), cancelled.retained);

  const multiple = await openMangaDownloads(t, ['v-head', 'v-old'], 99, version => version === 'v-head');
  const outcome = await multiple.gateway.deleteSelectedDownloads(session as never, [2], undefined, () => true);
  assert.deepEqual(outcome, { removedVersions: 1, protectedVersions: 1 });
  assert.deepEqual(multiple.retentionCalls.map(call => call.retain), [false]);
  assert.equal(await multiple.getRetention(), null);
});
