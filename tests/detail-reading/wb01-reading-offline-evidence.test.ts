import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { applyMangaSnapshot, mangaManifest, mangaSourceVersion } from '../helpers/manga-core-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingOfflineOperation } from '../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts';
import type { ReaderDirectoryScene } from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});
const { ReaderDirectoryOperations } = await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { projectDirectoryRecoverySurface } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingDirectoryRecovery.ts');
const { ReadingOfflineGateway } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { CacheClearOperationIntentStore, ReadingOperationPendingError } = await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyOperationDrain.ts');
const { ReaderWriteEvidence } = await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { requestReadingMutation } = await import('../../entry/src/main/ets/features/reading/application/ReadingMutationReceipt.ts');
hooks.deregister();

type UpdateFailure = 'refresh' | 'prefetchNotDispatched' | 'prefetchLostAck' |
  'prefetchDispatchedThenNotDispatched' | 'prefetchExpiredBeforeDispatch' | 'projectionAfterPrefetch' | 'prefetchWindowExpired';
type PrefetchOptionShape = { canDispatch: boolean; onDispatch: boolean; shouldCancel: boolean };

async function fixture(t: TestContext, failure: UpdateFailure) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-wb01-offline-evidence-'));
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    await cli?.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  const core = cli = await createRealCoreCliRuntime({ dataDirectory });
  const identity = { sourceId: 'fixture-source', bookId: 'fixture-book' };
  const book = { ...identity, title: 'Comic', author: 'Author' };
  await importDownloadSource(core, identity.sourceId, 2);
  const sourceVersion = await mangaSourceVersion(core, identity.sourceId);
  await installDownloadCatalog(core, book, 2);
  const session: RemoteReadingSession = {
    identity, contentKind: 'manga', acquisitionMode: 'offline', sourceVersion,
    catalogVersion: 'directory', detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc',
    book, continuationVariables: [], hostRequirements: [],
    entries: [0, 1].map(index => ({ index, title: `Chapter ${index}`,
      url: downloadChapterUrl(identity.bookId, index), variables: [] })),
  };
  const owners = session.entries.map(entry => ({ ...identity, chapterId: entry.url }));
  const manifests = owners.map((owner, index) => mangaManifest(owner, `chapter-${index}-v1`, sourceVersion));
  const heads = manifests.map(({ chapter, manifestVersion }) => ({ chapter, manifestVersion }));
  await applyMangaSnapshot(core, manifests, heads);

  const calls: string[] = [];
  const prefetchOptions: PrefetchOptionShape[] = [];
  let statusCalls = 0;
  let currentValid = true;
  const runtime = createDownloadRuntimePortFixture({
    ...core,
    supportsCoreCapability: (capability: string): boolean =>
      capability === 'manga.chapter.v1' || capability === 'manga.offline.v1' || core.supportsCoreCapability(capability),
    async request(method: string, params: JsonObject = {},
      options?: { onDispatch?: () => void; canDispatch?: () => boolean; shouldCancel?: () => boolean }) {
      calls.push(method);
      if (method === 'cache.book.status') {
        statusCalls += 1;
        if (failure === 'projectionAfterPrefetch' && statusCalls >= 3) throw new Error('projection load failed');
        return { data: { sourceId: identity.sourceId, bookId: identity.bookId,
          chapters: session.entries.map(entry => ({ chapterIndex: entry.index, state: 'missing', cachedBytes: 0,
            title: entry.title, url: entry.url, navigable: true })) } } as never;
      }
      if (method === 'manga.retention.list') return { data: { retentions: [] } } as never;
      if (method === 'manga.chapter.get' && failure === 'refresh') throw new Error('network down');
      if (method === 'manga.chapter.get') {
        const chapterIndex = Number(params['chapterIndex']);
        const manifest = manifests[chapterIndex] as (typeof manifests)[number] | undefined;
        if (manifest === undefined || params['sourceId'] !== identity.sourceId || params['bookId'] !== identity.bookId) {
          throw new Error('unexpected manga.chapter.get');
        }
        return { data: {
          manifest,
          chapterIndex,
          chapterTitle: session.entries[chapterIndex]!.title,
          resources: manifest.pages.map(page => ({
            resourceRef: page.resourceRef,
            request: { url: `https://example.test/pages/${identity.bookId}/${chapterIndex}/${page.ordinal}.jpg` },
          })),
          cached: false,
        } } as never;
      }
      if (method === 'cache.book.prefetch') {
        prefetchOptions.push({
          canDispatch: typeof options?.canDispatch === 'function',
          onDispatch: typeof options?.onDispatch === 'function',
          shouldCancel: typeof options?.shouldCancel === 'function',
        });
        if (failure === 'prefetchNotDispatched') {
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        if (failure === 'prefetchDispatchedThenNotDispatched') {
          options?.onDispatch?.();
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        if (failure === 'prefetchExpiredBeforeDispatch') {
          currentValid = false;
          if (options?.shouldCancel?.() !== true) throw new Error('delayed dispatch did not observe cancellation');
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        if (failure === 'prefetchWindowExpired') {
          if (options?.canDispatch?.() !== false) throw new Error('prefetchWindow canDispatch guard was not forwarded');
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        if (failure === 'prefetchLostAck') {
          options?.onDispatch?.();
          throw new Error('lost ACK');
        }
        if (failure === 'projectionAfterPrefetch') {
          options?.onDispatch?.();
          return { data: { sourceId: identity.sourceId, bookId: identity.bookId,
            chapterRange: [0, 1], materializations: [] } } as never;
        }
      }
      return core.request(method, params, options as never);
    },
  });

  let scene: ReaderDirectoryScene = {
    owner: runtime as never, session, book: { ...identity, ...session.book } as never, retired: false,
    mount: 1, navigation: 2, presentation: 3, sessionGeneration: 4,
    directoryVisible: true, acceptsProjection: true, foreground: true, reading: false, offlineBusy: false,
  };
  let entries: LocalReadingTocEntry[] = session.entries;
  let offline: ReadingOfflineOperation | undefined;
  const feedback: string[] = [];
  const diagnostics: string[] = [];
  let feedbackWaiter: (() => void) | undefined;
  const operations = new ReaderDirectoryOperations({
    scene: () => scene, ownsRuntime: owner => owner === scene.owner,
    currentEntries: () => entries, replaceEntries: next => { entries = next; },
    publishBookmarks() {}, refreshMangaDirectory() {}, openDownloadProgress() {},
    publishOffline(operation) { offline = operation; },
    feedback: message => { feedback.push(message); feedbackWaiter?.(); feedbackWaiter = undefined; },
    canExitReader: () => true, afterReaderExitInDetail() {},
    confirmOfflineClear: () => assert.fail('update must not clear cache'),
    diagnostic(_kind, error) { diagnostics.push(error.message); },
  });

  return {
    core, runtime, session, calls, prefetchOptions, operations, feedback, diagnostics,
    current: (): boolean => currentValid,
    offline: () => offline,
    recovery: () => operations.recovery(undefined, offline),
    surface: () => projectDirectoryRecoverySurface(operations.recovery(undefined, offline)),
    nextFeedback(): Promise<void> {
      return new Promise<void>(resolve => { feedbackWaiter = resolve; });
    },
    async waitIdle(): Promise<void> {
      const host = operations.offlineHost(scene.owner!);
      assert.ok(host);
      for (let attempt = 0; attempt < 40 && host.busy(); attempt += 1) await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(host.busy(), false, 'offline operation did not settle');
    },
  };
}

test('WB01 reading: manga update refresh failure is not recorded as a dispatched write', async t => {
  const run = await fixture(t, 'refresh');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => gateway.updateMangaChapter(run.session, 0, () => true, evidence), /network down/);
  assert.equal(evidence.dispatchedCount, 0);
  assert.equal(evidence.confirmedCount, 0);
  assert.equal(evidence.hasDispatched(), false);
  assert.equal(evidence.confirmation(), 'undispatched');
  assert.equal(run.calls.includes('cache.book.prefetch'), false);
});

test('WB01 reading: manga update rejected before prefetch dispatch stays undispatched', async t => {
  const run = await fixture(t, 'prefetchNotDispatched');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => gateway.updateMangaChapter(run.session, 0, () => true, evidence),
    BookRequestNotDispatchedError);
  assert.equal(run.calls.includes('manga.chapter.get'), true);
  assert.equal(run.calls.includes('cache.book.prefetch'), true);
  assert.equal(evidence.dispatchedCount, 0);
  assert.equal(evidence.confirmedCount, 0);
  assert.equal(evidence.confirmation(), 'undispatched');
});

test('WB01 reading: manga update counts one dispatch when the prefetch ACK is lost', async t => {
  const run = await fixture(t, 'prefetchLostAck');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => gateway.updateMangaChapter(run.session, 0, () => true, evidence), /lost ACK/);
  assert.equal(evidence.dispatchedCount, 1);
  assert.equal(evidence.confirmedCount, 0);
  assert.equal(evidence.confirmation(), 'unknown');
});

test('WB01 reading: directory update refresh failure reports failure instead of an unconfirmed write', async t => {
  const run = await fixture(t, 'refresh');
  const feedback = run.nextFeedback();
  await run.operations.performMangaAction('updateChapter', 0);
  await feedback;
  await run.waitIdle();
  assert.equal(run.calls.includes('cache.book.prefetch'), false);
  const operation = run.offline();
  assert.ok(operation !== undefined);
  assert.equal(operation.projection.receipt.confirmation, 'undispatched');
  assert.equal(operation.projection.receipt.fact, 'notDispatched');
  assert.equal(operation.projection.facts.canRetry, true);
  assert.equal(run.feedback.some(message => /尚未确认/.test(message)), false);
  assert.equal(run.feedback.some(message => /本章下载失败/.test(message)), true);
  const recovery = run.recovery();
  assert.equal(recovery.offline.visible, false);
  assert.equal(recovery.canContinueOffline, false);
  assert.equal(run.surface().pendingItems.some(item => item.kind === 'offline'), false);
});

test('WB07 P1#2: manga update rolls back dispatch evidence when onDispatch precedes BookRequestNotDispatchedError', async t => {
  const run = await fixture(t, 'prefetchDispatchedThenNotDispatched');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => gateway.updateMangaChapter(run.session, 0, () => true, evidence),
    BookRequestNotDispatchedError);
  assert.equal(run.calls.includes('cache.book.prefetch'), true);
  assert.deepEqual(run.prefetchOptions, [{ canDispatch: false, onDispatch: true, shouldCancel: true }]);
  assert.equal(evidence.hasDispatched(), true, 'onDispatch reached the real executor boundary');
  assert.equal(evidence.dispatchedCount, 0);
  assert.equal(evidence.confirmedCount, 0);
  assert.equal(evidence.confirmation(), 'undispatched');
});

test('WB07: a delayed prefetch invalidated before dispatch stays undispatched and keeps current constraints', async t => {
  const run = await fixture(t, 'prefetchExpiredBeforeDispatch');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => gateway.updateMangaChapter(run.session, 0, run.current, evidence),
    BookRequestNotDispatchedError);
  assert.deepEqual(run.prefetchOptions, [{ canDispatch: false, onDispatch: true, shouldCancel: true }]);
  assert.equal(evidence.hasDispatched(), false);
  assert.equal(evidence.dispatchedCount, 0);
  assert.equal(evidence.confirmation(), 'undispatched');
});

test('WB07: prefetchWindow forwards its canDispatch gate to cache.book.prefetch and stays undispatched when it is false', async t => {
  const run = await fixture(t, 'prefetchWindowExpired');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  await assert.rejects(() => gateway.prefetchWindow(run.session, 0, 1, () => true, () => false),
    BookRequestNotDispatchedError);
  assert.equal(run.calls.includes('cache.book.prefetch'), true);
  assert.deepEqual(run.prefetchOptions, [{ canDispatch: true, onDispatch: false, shouldCancel: true }]);
});

test('WB07: a confirmed prefetch followed by a failed directory load stays confirmed rather than unknown', async t => {
  const run = await fixture(t, 'projectionAfterPrefetch');
  const gateway = new ReadingOfflineGateway(run.runtime as never,
    new CacheClearOperationIntentStore(run.runtime as never, () => true));
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => gateway.updateMangaChapter(run.session, 0, () => true, evidence), /projection load failed/);
  assert.equal(run.calls.includes('cache.book.prefetch'), true);
  assert.deepEqual(run.prefetchOptions, [{ canDispatch: false, onDispatch: true, shouldCancel: true }]);
  assert.equal(evidence.hasDispatched(), true);
  assert.equal(evidence.dispatchedCount, 1);
  assert.equal(evidence.confirmedCount, 1);
  assert.equal(evidence.confirmation(), 'confirmed');
});

test('WB07 P1#2: requestReadingMutation rolls back evidence when onDispatch precedes BookRequestNotDispatchedError', async () => {
  const runtime = {
    async request(_method: string, _params?: JsonObject, options?: { onDispatch?: () => void }) {
      options?.onDispatch?.();
      throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
    },
  };
  const evidence = new ReaderWriteEvidence();
  await assert.rejects(() => requestReadingMutation(runtime as never, 'bookmark.create', { bookName: 'Book' } as JsonObject,
    () => true, evidence), BookRequestNotDispatchedError);
  assert.equal(evidence.hasDispatched(), true);
  assert.equal(evidence.dispatchedCount, 0);
  assert.equal(evidence.confirmedCount, 0);
  assert.equal(evidence.confirmation(), 'undispatched');
});

test('WB07 P1#2: legacy clear execute treats onDispatch-then-NotDispatched as not executed and keeps the scope retryable', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-wb07-clear-not-dispatched-'));
  try {
    let mode: 'afterOnDispatch' | 'beforeOnDispatch' = 'afterOnDispatch';
    let clearCalls = 0;
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: dataDirectory }),
      async request(method: string, _params: JsonObject = {}, options?: { onDispatch?: () => void }) {
        if (method === 'cache.clear.operation.query') return { data: { head: null, receipt: null } } as never;
        if (method === 'cache.clear') {
          clearCalls += 1;
          if (mode === 'afterOnDispatch') options?.onDispatch?.();
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const store = new CacheClearOperationIntentStore(runtime as never, () => true);
    const context = { sourceId: 's', bookId: 'b', title: 'Book', author: 'Author', ownerAction: 'clear' as const };
    const params: JsonObject = { scope: 'book', sourceId: 's', bookId: 'b' };
    const evidence = new ReaderWriteEvidence();
    await assert.rejects(() => store.execute('cache.clear', params, context, data => data, () => true, evidence),
      BookRequestNotDispatchedError);
    assert.equal(clearCalls, 1);
    assert.equal(evidence.hasDispatched(), true);
    assert.equal(evidence.dispatchedCount, 0);
    assert.equal(evidence.confirmedCount, 0);
    assert.equal(evidence.confirmation(), 'undispatched');
    assert.equal(await store.pending(context), undefined, 'a rejected-before-execution intent must not stay live');
    mode = 'beforeOnDispatch';
    const second = new ReaderWriteEvidence();
    await assert.rejects(() => store.execute('cache.clear', params, context, data => data, () => true, second),
      (raw: unknown) => {
        assert.ok(raw instanceof BookRequestNotDispatchedError);
        assert.equal(raw.message.includes('本书仍有待核对的操作'), false);
        return true;
      });
    assert.equal(clearCalls, 2);
    assert.equal(second.hasDispatched(), false);
    assert.equal(second.confirmation(), 'undispatched');
  } finally { await rm(dataDirectory, { recursive: true, force: true }); }
});

test('WB07 P1#2: recoverLive resend rolls back evidence when onDispatch precedes BookRequestNotDispatchedError', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-wb07-live-resend-not-dispatched-'));
  try {
    let calls = 0;
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: dataDirectory }),
      async request(method: string, _params: JsonObject = {}, options?: { onDispatch?: () => void }) {
        if (method === 'cache.clear.operation.query') return { data: { head: null, receipt: null } } as never;
        if (method === 'cache.clear') {
          calls += 1;
          if (calls === 1) {
            options?.onDispatch?.();
            throw new Error('lost ACK');
          }
          options?.onDispatch?.();
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const store = new CacheClearOperationIntentStore(runtime as never, () => true);
    const context = { sourceId: 's', bookId: 'b', title: 'Book', author: 'Author', ownerAction: 'clear' as const };
    const params: JsonObject = { scope: 'book', sourceId: 's', bookId: 'b' };
    const first = new ReaderWriteEvidence();
    await assert.rejects(() => store.execute('cache.clear', params, context, data => data, () => true, first),
      /原操作结果尚未确认/);
    assert.equal(first.dispatchedCount, 1);
    assert.equal(first.confirmedCount, 0);
    assert.equal(first.confirmation(), 'unknown');
    const second = new ReaderWriteEvidence();
    await assert.rejects(() => store.execute('cache.clear', params, context, data => data, () => true, second),
      (raw: unknown) => {
        assert.ok(raw instanceof ReadingOperationPendingError);
        assert.equal(raw.blocked, false);
        assert.equal(raw.confirmed, false);
        return true;
      });
    assert.equal(calls, 2);
    assert.equal(second.hasDispatched(), true);
    assert.equal(second.dispatchedCount, 0);
    assert.equal(second.confirmedCount, 0);
    assert.equal(second.confirmation(), 'undispatched');
  } finally { await rm(dataDirectory, { recursive: true, force: true }); }
});

test('WB07 P1#2: disk replay of a legacy clear rolls back evidence on onDispatch-then-NotDispatched and keeps the pending intent', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-wb07-replay-not-dispatched-'));
  try {
    const intent = {
      version: 1, method: 'cache.clear',
      params: { scope: 'book', sourceId: 's', bookId: 'b',
        operationId: '12345678-1234-4234-8123-000000000001/1', sequence: 1 },
      context: { sourceId: 's', bookId: 'b', title: 'Book', author: 'Author', ownerAction: 'clear' },
      phase: 'pending',
    };
    const intentPath = join(dataDirectory, 'reader-cache-clear-intent-v1.json');
    await writeFile(intentPath, JSON.stringify(intent), 'utf8');
    let mode: 'afterOnDispatch' | 'beforeOnDispatch' = 'afterOnDispatch';
    let replayCalls = 0;
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: dataDirectory }),
      async request(method: string, _params: JsonObject = {}, options?: { onDispatch?: () => void }) {
        if (method === 'cache.clear.operation.query') return { data: { head: null, receipt: null } } as never;
        if (method === 'cache.clear') {
          replayCalls += 1;
          if (mode === 'afterOnDispatch') options?.onDispatch?.();
          throw new BookRequestNotDispatchedError('Reader Core request was not dispatched');
        }
        throw new Error(`unexpected ${method}`);
      },
    };
    const store = new CacheClearOperationIntentStore(runtime as never, () => true);
    const context = { sourceId: 's', bookId: 'b', title: 'Book', author: 'Author', ownerAction: 'clear' as const };
    const evidence = new ReaderWriteEvidence();
    await assert.rejects(() => store.continueOriginal(context, data => data, evidence, () => true),
      (raw: unknown) => {
        assert.ok(raw instanceof ReadingOperationPendingError);
        assert.equal(raw.blocked, false);
        assert.equal(raw.confirmed, false);
        assert.equal(raw.intent?.phase, 'pending');
        assert.equal(raw.intent?.binding, undefined);
        assert.equal(raw.intent?.result, undefined);
        return true;
      });
    assert.equal(replayCalls, 1);
    assert.equal(evidence.hasDispatched(), true);
    assert.equal(evidence.dispatchedCount, 0);
    assert.equal(evidence.confirmedCount, 0);
    assert.equal(evidence.confirmation(), 'undispatched');
    assert.equal(await readFile(intentPath, 'utf8'), JSON.stringify(intent));
    assert.equal((await store.pending(context))?.phase, 'pending');
    mode = 'beforeOnDispatch';
    const second = new ReaderWriteEvidence();
    await assert.rejects(() => store.continueOriginal(context, data => data, second, () => true),
      (raw: unknown) => {
        assert.ok(raw instanceof ReadingOperationPendingError);
        assert.equal(raw.blocked, false);
        assert.equal(raw.confirmed, false);
        return true;
      });
    assert.equal(replayCalls, 2);
    assert.equal(second.hasDispatched(), false);
    assert.equal(second.confirmation(), 'undispatched');
    assert.equal((await store.pending(context))?.phase, 'pending');
  } finally { await rm(dataDirectory, { recursive: true, force: true }); }
});
