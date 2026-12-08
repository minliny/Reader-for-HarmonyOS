import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { registerRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';
import { MangaDownloadActionsGateway } from '../../entry/src/main/ets/features/manga/application/MangaDownloadActionsGateway.ts';
import type { MangaDownloadSnapshot } from '../../entry/src/main/ets/common/MangaDownloadContracts.ts';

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
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = specifier === '@ohos.file.fs' ? fsModule : specifier === '@ohos.util' ? 'export default {};' :
      specifier === '@reader/core-harmony' ? 'export class ReaderCoreRequestError extends Error {}; export const isReaderCoreTransactionPendingError = () => false;' :
      undefined;
    return module === undefined ? nextResolve(specifier, context) : { url: `data:text/javascript,${encodeURIComponent(module)}`, shortCircuit: true };
  },
});
const { MangaSwitchOperations } = await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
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
