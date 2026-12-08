import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { registerRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';
import { MangaDownloadActionsGateway } from '../../entry/src/main/ets/features/manga/application/MangaDownloadActionsGateway.ts';
import type { MangaDownloadSnapshot } from '../../entry/src/main/ets/common/MangaDownloadContracts.ts';
import {
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const sourceId = 'source', bookId = 'book';
const chapter = { sourceId, bookId, chapterId: 'chapter-2' };

test('the native manga reader exposes its slider, page boundaries and source-switch trigger', () => {
  const surface = readFileSync(new URL('../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url), 'utf8');
  assert.match(surface, /\.enabled\(this\.ordinal\(this\.revision\) > 0\)[\s\S]*?\.accessibilityText\('上一页'\)/);
  assert.match(surface, /\.enabled\(this\.ordinal\(this\.revision\) \+ 1 < this\.count\(this\.revision\)\)[\s\S]*?\.accessibilityText\('下一页'\)/);
  assert.match(surface, /Slider\([^\n]+\)\s*\.accessibilityText\('漫画页码'\)/);
  assert.match(surface, /ReaderReadingTopBar\(\{\s*variant: 'manga'/);
  assert.match(surface, /\.id\(sourceSwitchTriggerFocusId\(this\.sourceId, this\.bookId, 'manga-source'\)\)\.accessibilityText\('换源'\)/);
  assert.match(surface, /onSwitchSource\(sourceSwitchTriggerFocusId\(this\.sourceId, this\.bookId, 'manga-source'\)\)/);
});

test('download actions follow the selected queue state and the independently retained version', () => {
  const gateway = new MangaDownloadActionsGateway({ request: async () => assert.fail('menu rendering is a pure projection') });
  const snapshot: MangaDownloadSnapshot = {
    chapters: [{ chapter, chapterIndex: 2, state: 'paused', attempts: 1, maxAttempts: 3 }],
    retentions: [{ chapter, manifestVersion: 'old-edition', retainedAt: 1 }], downloadChapters: [],
  };
  const ids = (selected?: number, active?: boolean): string[] => gateway.actions(snapshot, selected, active).map(action => action.id);
  assert.deepEqual(ids(2), ['resume', 'cancel', 'releaseRetention', 'deleteDownloads']);
  snapshot.chapters[0].state = 'completed';
  assert.deepEqual(ids(2), ['updateChapter', 'releaseRetention', 'deleteDownloads']);
  assert.deepEqual(ids(2, true), ['releaseRetention', 'deleteDownloads']);
  assert.throws(() => ids(3), /目标章节不可用/);
});

const original = {
  version: 1, operationId: '1fa9b168-2015-49bf-822d-a6e448d258d9',
  params: { fromSourceId: sourceId, fromBookId: bookId, expectedFrom: { epoch: 7, revision: 1 },
    expectedTarget: { epoch: 7, revision: 0 }, targetPageOrdinal: 0, acceptApproximate: true,
    firstImage: { chapter: { sourceId: 'other', bookId: 'target-book', chapterId: 'chapter-3' }, chapterIndex: 3,
      manifestVersion: 'manifest-v1', sourceRuleVersion: 'rules-v1', decodeRevision: 'identity-v1',
      pageId: 'first-page', resourceRef: 'manga-page-123', imageRevision: 'image-v1', width: 600, height: 900 } },
};
const originalContents = JSON.stringify([original]);
const fsModule = `export default {
  readText: async path => {
    if (!path.endsWith('/reader-manga-source-switch-intent-v1.json')) throw new Error('unexpected request path');
    return ${JSON.stringify(originalContents)};
  },
  AtomicFile: class { constructor() { throw new Error('an unsupported receipt must leave original bytes untouched'); } }
};`;
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': fsModule,
  },
});
const { MangaSourceSwitchGateway, MangaSwitchOperations } = await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { MangaSessionGateway } = await import('../../entry/src/main/ets/features/manga/application/MangaSession.ts');
hooks.deregister();

test('cold manga switch recovery preserves an original without an exact Core receipt selector', async () => {
  type Runtime = ConstructorParameters<typeof MangaSwitchOperations>[0];
  const runtime = {
    start: async () => assert.fail('legacy missing-selector recovery checks admission before Core'),
    supportsCoreCapability: () => true,
    getUIAbilityContext: () => ({ filesDir: '/manga-fixture' }),
    request: async () => assert.fail('a legacy original cannot be replayed or resolved from an unrelated ledger head'),
  } as unknown as Runtime;
  registerRuntimeRequestPort(() => runtime, candidate => candidate === runtime);
  const reopened = new MangaSwitchOperations(runtime);
  const target = original.params.firstImage.chapter;
  assert.deepEqual(await reopened.inspectMangaRecovery(), [{ operationId: original.operationId, fact: 'unsupported' }]);
  await assert.rejects(reopened.assertAvailable({ sourceId, bookId }, target), /仍需核对/);
  await assert.rejects(reopened.reconcile({ from: { sourceId, bookId }, target }), /缺少 Core 回执标识/);
  assert.deepEqual(await reopened.retryMangaRecovery(original.operationId), { operationId: original.operationId, fact: 'unsupported' });
});

test('MangaSessionGateway and MangaDownloadActionsGateway reject malformed non-object RPC payloads cleanly', async () => {
  const sessionGateway = new MangaSessionGateway({
    supportsCoreCapability: () => true,
    request: async () => ({ data: 'not-an-object' }) as never,
  });
  await assert.rejects(sessionGateway.entry(sourceId, bookId, 0, () => true), /MANGA_ENTRY_INVALID/);
  await assert.rejects(sessionGateway.progress(sourceId, bookId, () => true), /MANGA_PROGRESS_TOKEN_INVALID/);

  const downloadGateway = new MangaDownloadActionsGateway({
    supportsCoreCapability: () => true,
    request: async () => ({ data: { sourceId, bookId, chapters: [null], retentions: [] } }) as never,
  });
  await assert.rejects(downloadGateway.snapshot({
    identity: { sourceId, bookId }, contentKind: 'manga', sourceVersion: 'v1', book: { title: 'b', author: 'a' }, entries: [],
  } as never), /漫画下载状态需要重新读取/);
});

test('H14: MangaSourceSwitchGateway.prepare renews empty resources once on cached manifest', async () => {
  const ref = 'manga:mp1:' + 'd'.repeat(64);
  const policies: string[] = [];
  const loadCalls: Array<boolean> = [];
  const gateway = new MangaSourceSwitchGateway({
    supportsCoreCapability: () => true,
    request: async (method, params: Record<string, unknown>) => {
      if (method === 'reading.progress.get') {
        return { data: { token: { epoch: 1, revision: 0 }, location: null } } as never;
      }
      if (method === 'manga.chapter.get') {
        policies.push(String(params.policy));
        const renewed = params.policy === 'refresh';
        return {
          data: {
            chapterIndex: 0,
            chapterTitle: 'Chapter 1',
            cached: true,
            pageStart: 0,
            totalPages: 1,
            manifest: {
              chapter: { sourceId: 'target-src', bookId: 'target-book', chapterId: 'ch-0' },
              sourceRuleVersion: 'v1',
              manifestVersion: 'm1',
              decodeRevision: 'identity-v1',
              pages: [{ pageId: `mp1:${'d'.repeat(64)}`, ordinal: 0, resourceRef: ref }],
            },
            resources: renewed ? [{ resourceRef: ref, request: { url: 'https://fixture.invalid/p0.png' } }] : [],
          },
        } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
    loadReadingImage: async (_s, _b, _ci, _cv, _u, _cu, allowNetwork) => {
      loadCalls.push(allowNetwork);
      if (!allowNetwork) throw new Error('CACHE_MISS');
      return { pixelMap: undefined, fileUri: 'file:///p0.png', width: 500, height: 800, revision: 'rev-1' };
    },
    releaseReadingImage: () => {},
  });
  const proposal = await gateway.prepare('old-src', 'old-book', {
    identity: { sourceId: 'target-src', bookId: 'target-book' },
    contentKind: 'manga',
    sourceVersion: 'v1',
    book: { title: 'b', author: 'a' },
    entries: [{ index: 0, title: 'Chapter 1', url: 'ch-0', navigable: true }],
  } as never, 'Chapter 1', 0, () => true);
  assert.deepEqual(policies, ['cacheFirst', 'refresh']);
  assert.deepEqual(loadCalls, [false, true]);
  assert.equal(proposal.firstImage.resourceRef, ref);
});

test('H16: MangaDownloadActionsGateway restores retention when deleteMangaDownload reports protected', async () => {
  const retentionCalls: Array<{ retain: boolean; retainedAt?: number }> = [];
  const gateway = new MangaDownloadActionsGateway({
    supportsCoreCapability: () => true,
    listMangaDownloadChapters: async () => [chapter],
    listMangaDownloadVersions: async () => ['old-edition'],
    deleteMangaDownload: async () => false,
    request: async (method, params: Record<string, unknown>) => {
      if (method === 'cache.book.status') {
        return {
          data: {
            sourceId,
            bookId,
            chapters: [{
              chapterIndex: 2,
              url: 'chapter-2',
              state: 'completed',
              attempts: 1,
              maxAttempts: 3,
              mangaManifestVersion: 'old-edition',
            }],
          },
        } as never;
      }
      if (method === 'manga.retention.list') {
        return { data: { retentions: [{ chapter, manifestVersion: 'old-edition', retainedAt: 12345 }] } } as never;
      }
      if (method === 'manga.retention.set') {
        retentionCalls.push({ retain: Boolean(params.retain), retainedAt: params.retainedAt as number | undefined });
        return { data: { retention: params.retain ? { chapter, manifestVersion: 'old-edition', retainedAt: params.retainedAt } : null } } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
  });
  const outcome = await gateway.deleteSelectedDownloads({
    identity: { sourceId, bookId },
    contentKind: 'manga',
    sourceVersion: 'v1',
    book: { title: 'b', author: 'a' },
    entries: [{ index: 2, title: 'Ch 2', url: 'chapter-2', navigable: true }],
  } as never, [2], undefined, () => true);
  assert.deepEqual(outcome, { removedVersions: 0, protectedVersions: 1 });
  assert.deepEqual(retentionCalls, [
    { retain: false, retainedAt: undefined },
    { retain: true, retainedAt: 12345 },
  ]);
});

test('H16: deleteSelectedDownloads restores retention on mid-loop cancellation without re-retaining an already-deleted head version', async () => {
  // Case A: cancellation after release still rolls back retention.
  let isCurrent = true;
  const rollbackRetentions: Array<boolean> = [];
  const cancelGateway = new MangaDownloadActionsGateway({
    supportsCoreCapability: () => true,
    listMangaDownloadChapters: async () => [chapter],
    listMangaDownloadVersions: async () => ['v-head'],
    deleteMangaDownload: async () => {
      isCurrent = false;
      return false;
    },
    request: async (method, params: Record<string, unknown>) => {
      if (method === 'cache.book.status') {
        return { data: { sourceId, bookId, chapters: [{ chapterIndex: 2, url: 'chapter-2', state: 'completed', attempts: 1, maxAttempts: 3, mangaManifestVersion: 'v-head' }] } } as never;
      }
      if (method === 'manga.retention.list') {
        return { data: { retentions: [{ chapter, manifestVersion: 'v-head', retainedAt: 99 }] } } as never;
      }
      if (method === 'manga.retention.set') {
        rollbackRetentions.push(Boolean(params.retain));
        return { data: { retention: params.retain ? { chapter, manifestVersion: 'v-head', retainedAt: 99 } : null } } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
  });
  await assert.rejects(
    () => cancelGateway.deleteSelectedDownloads({
      identity: { sourceId, bookId },
      contentKind: 'manga',
      sourceVersion: 'v1',
      book: { title: 'b', author: 'a' },
      entries: [{ index: 2, title: 'Ch 2', url: 'chapter-2', navigable: true }],
    } as never, [2], undefined, () => isCurrent),
    /漫画下载状态需要重新读取/,
  );
  assert.deepEqual(rollbackRetentions, [false, true]);

  // Case B: when retained head version WAS deleted and an older version was protected, do NOT re-retain head.
  const multiCalls: Array<boolean> = [];
  const multiGateway = new MangaDownloadActionsGateway({
    supportsCoreCapability: () => true,
    listMangaDownloadChapters: async () => [chapter],
    listMangaDownloadVersions: async () => ['v-head', 'v-old'],
    deleteMangaDownload: async (_c, version) => version === 'v-head',
    request: async (method, params: Record<string, unknown>) => {
      if (method === 'cache.book.status') {
        return { data: { sourceId, bookId, chapters: [{ chapterIndex: 2, url: 'chapter-2', state: 'completed', attempts: 1, maxAttempts: 3, mangaManifestVersion: 'v-head' }] } } as never;
      }
      if (method === 'manga.retention.list') {
        return { data: { retentions: [{ chapter, manifestVersion: 'v-head', retainedAt: 99 }] } } as never;
      }
      if (method === 'manga.retention.set') {
        multiCalls.push(Boolean(params.retain));
        return { data: { retention: params.retain ? { chapter, manifestVersion: 'v-head', retainedAt: 99 } : null } } as never;
      }
      throw new Error(`unexpected ${method}`);
    },
  });
  const outcome = await multiGateway.deleteSelectedDownloads({
    identity: { sourceId, bookId },
    contentKind: 'manga',
    sourceVersion: 'v1',
    book: { title: 'b', author: 'a' },
    entries: [{ index: 2, title: 'Ch 2', url: 'chapter-2', navigable: true }],
  } as never, [2], undefined, () => true);
  assert.deepEqual(outcome, { removedVersions: 1, protectedVersions: 1 });
  assert.deepEqual(multiCalls, [false]);
});
