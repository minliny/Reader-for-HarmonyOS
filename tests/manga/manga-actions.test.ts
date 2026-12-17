import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { MangaDownloadActionsGateway } from '../../entry/src/main/ets/features/manga/application/MangaDownloadActionsGateway.ts';
import { BookRequestNotDispatchedError } from '../../entry/src/main/ets/common/BookRequestTypes.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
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

test('WB01: cancellation after a confirmed retention release restores retention before any file deletion', async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-manga-download-cancel-release-'));
  let opened: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await opened?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const cli = opened = await createRealCoreCliRuntime({ dataDirectory });
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 3);
  const rule = await mangaSourceVersion(cli, sourceId);
  const manifest = mangaManifest(chapter, 'v-head', rule);
  await applyMangaSnapshot(cli, [manifest], [{ chapter, manifestVersion: 'v-head' }]);
  await cli.request('manga.retention.set', { chapter, retain: true, retainedAt: 12345 });
  const retained = (await cli.request('manga.retention.get', { chapter })).data['retention'];

  let isCurrent = true;
  let releaseCommitted = false;
  const retentionCalls: Array<{ retain: boolean; retainedAt?: number }> = [];
  let deletions = 0;
  const gateway = new MangaDownloadActionsGateway(createDownloadRuntimePortFixture({
    ...cli,
    async request(method: string, params: JsonObject, options?: unknown) {
      if (method === 'manga.retention.set') {
        retentionCalls.push({ retain: Boolean(params['retain']), retainedAt: params['retainedAt'] as number | undefined });
      }
      if (method === 'manga.retention.set' && params['retain'] === false && !releaseCommitted) {
        releaseCommitted = true;
        const response = await cli.request(method, params, options as never);
        // Core accepted the release, but the user leaves before the ACK reaches the directory.
        isCurrent = false;
        return response;
      }
      return cli.request(method, params, options as never);
    },
  }, {
    imageResources: {
      listMangaDownloadChapters: async () => [chapter],
      listMangaDownloadVersions: async () => ['v-head'],
      deleteMangaDownload: async () => {
        deletions += 1;
        return true;
      },
    },
  }));

  await assert.rejects(
    () => gateway.deleteSelectedDownloads(session as never, [2], undefined, () => isCurrent),
    /CANCELLED/,
  );
  assert.equal(deletions, 0, 'no download file may be deleted after cancellation');
  assert.deepEqual(retentionCalls, [
    { retain: false, retainedAt: undefined },
    { retain: true, retainedAt: 12345 },
  ]);
  assert.deepEqual((await cli.request('manga.retention.get', { chapter })).data['retention'], retained);
});

async function openRetentionRelease(t: TestContext,
  release: 'notDispatchedAfterOnDispatch' | 'notDispatchedBeforeOnDispatch' | 'lostAck') {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-manga-release-'));
  let opened: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await opened?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const cli = opened = await createRealCoreCliRuntime({ dataDirectory });
  await importDownloadSource(cli, sourceId, 2);
  await installDownloadCatalog(cli, book, 3);
  const rule = await mangaSourceVersion(cli, sourceId);
  const manifest = mangaManifest(chapter, 'v-head', rule);
  await applyMangaSnapshot(cli, [manifest], [{ chapter, manifestVersion: 'v-head' }]);
  await cli.request('manga.retention.set', { chapter, retain: true, retainedAt: 12345 });
  const retained = (await cli.request('manga.retention.get', { chapter })).data['retention'];
  const retentionCalls: Array<{ retain: boolean; retainedAt?: number }> = [];
  let deletions = 0;
  const gateway = new MangaDownloadActionsGateway(createDownloadRuntimePortFixture({
    ...cli,
    async request(method: string, params: JsonObject, options?: unknown) {
      const opts = options as { onDispatch?: () => void } | undefined;
      if (method === 'manga.retention.set') {
        retentionCalls.push({ retain: Boolean(params['retain']), retainedAt: params['retainedAt'] as number | undefined });
      }
      if (method === 'manga.retention.set' && params['retain'] === false) {
        if (release === 'notDispatchedAfterOnDispatch') {
          opts?.onDispatch?.();
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        if (release === 'notDispatchedBeforeOnDispatch') {
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        if (release === 'lostAck') {
          opts?.onDispatch?.();
          throw new Error('lost ACK');
        }
      }
      return cli.request(method, params, options as never);
    },
  }, {
    imageResources: {
      listMangaDownloadChapters: async () => [chapter],
      listMangaDownloadVersions: async () => ['v-head'],
      deleteMangaDownload: async () => {
        deletions += 1;
        return true;
      },
    },
  }));
  return {
    gateway, retentionCalls, deletions: (): number => deletions, retained,
    getRetention: async () => (await cli.request('manga.retention.get', { chapter })).data['retention'],
  };
}

test('WB07: deleteSelectedDownloads does not compensate retention when release is rejected before execution', async t => {
  for (const release of ['notDispatchedAfterOnDispatch', 'notDispatchedBeforeOnDispatch'] as const) {
    const run = await openRetentionRelease(t, release);
    await assert.rejects(() => run.gateway.deleteSelectedDownloads(session as never, [2], undefined, () => true),
      BookRequestNotDispatchedError);
    assert.equal(run.deletions(), 0);
    assert.deepEqual(run.retentionCalls, [{ retain: false, retainedAt: undefined }]);
    assert.deepEqual(await run.getRetention(), run.retained);
  }
});

test('WB07: deleteSelectedDownloads restores retention when a dispatched release loses its ACK', async t => {
  const run = await openRetentionRelease(t, 'lostAck');
  await assert.rejects(() => run.gateway.deleteSelectedDownloads(session as never, [2], undefined, () => true),
    /lost ACK/);
  assert.equal(run.deletions(), 0);
  assert.deepEqual(run.retentionCalls, [
    { retain: false, retainedAt: undefined },
    { retain: true, retainedAt: 12345 },
  ]);
  assert.deepEqual(await run.getRetention(), run.retained);
});

test('WB07: deleteSelectedDownloads refuses a chapter whose download identity no longer matches the catalog before releasing or deleting', async () => {
  const retentionCalls: JsonObject[] = [];
  let deletions = 0;
  const gateway = new MangaDownloadActionsGateway({
    supportsCoreCapability: () => true,
    request: async (method: string, params: JsonObject) => {
      if (method === 'cache.book.status') {
        return { data: { sourceId, bookId, chapters: [{ chapterIndex: 0, url: 'old-chapter', state: 'completed',
          attempts: 0, maxAttempts: 0, mangaManifestVersion: 'mv-1' }] } } as never;
      }
      if (method === 'manga.retention.list') return { data: { retentions: [] } } as never;
      if (method === 'manga.retention.set') {
        retentionCalls.push(params);
        return { data: { retention: null } } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
    imageResources: createReadingImageResourcesFixture({
      listMangaDownloadChapters: async () => [],
      listMangaDownloadVersions: async () => ['mv-1'],
      deleteMangaDownload: async () => {
        deletions += 1;
        return true;
      },
    }),
  });
  const staleSession = {
    identity: { sourceId, bookId },
    contentKind: 'manga',
    book: { title: book.title, author: book.author },
    entries: [{ index: 0, title: 'Ch 0', url: 'new-chapter', navigable: true }],
  };
  await assert.rejects(() => gateway.deleteSelectedDownloads(staleSession as never, [0], undefined, () => true),
    /漫画目录或下载版本已变化/);
  assert.deepEqual(retentionCalls, []);
  assert.equal(deletions, 0);
});
