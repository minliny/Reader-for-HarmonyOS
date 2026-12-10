import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  READING_COMMON_SPECIFIERS,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({
      fixedUuid: '12345678-1234-4234-8123-123456789abc',
    }),
  },
  suffixes: {
    '/ReaderCoreGateway': `
      export class ReaderCoreGateway {}
    `,
    '/SharedDownloadStorageGateway': `
      export class SharedDownloadStorageGateway {
        async waitForIdle() {}
      }
    `,
    '/ReadingSessionGateway': `
      export class LocalReadingFlowGateway {}
      export class RemoteReadingFlowGateway {
        constructor(runtime) { this.runtime = runtime; }
        async openCachedCatalogSession(seed, current) {
          return this.runtime.__testOpenSession(seed, current);
        }
        async loadChapter(session, chapterIndex, current) {
          return this.runtime.__testLoadChapter(session, chapterIndex, current);
        }
      }
    `,
    '/MangaDownloadActionsGateway': `
      export class MangaDownloadActionsGateway {}
    `,
  },
});

const { ReaderRuntimeDownloadsBridge } = await import('../../entry/src/main/ets/app/ReaderRuntimeDownloadsBridge.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

const shelfBook = {
  sourceId: 'src-1',
  bookId: 'book-1',
  title: 'Test Novel',
  author: 'Author',
  coverUrl: '',
  kind: '玄幻',
  contentKind: 'text',
  addedAt: 1,
};

async function makeRealRuntimeBridge(t: TestContext, options: {
  onChapterContent?: () => Promise<void>;
  releaseChapterGate?: () => void;
} = {}) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-download-interleaving-'));
  const rpcCalls: string[] = [];
  let raceArmed = false;
  let closeCore: (() => Promise<void>) | undefined;
  let closeBridge: (() => Promise<void>) | undefined;
  t.after(async () => {
    options.releaseChapterGate?.();
    try {
      await closeBridge?.();
    } finally {
      try {
        await closeCore?.();
      } finally {
        await rm(dataDirectory, { recursive: true, force: true });
      }
    }
  });
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    async beforeDispatch(method) {
      rpcCalls.push(method);
      if (raceArmed && method === 'chapter.content') await options.onChapterContent?.();
    },
  });
  closeCore = () => cli.close();
  const { sourceId, bookId } = shelfBook;
  await importDownloadSource(cli, sourceId);
  await installDownloadCatalog(cli, shelfBook, 4);
  // Seed the body before the race is armed. The cached Core body lets the
  // prefetch issue a real materialization lease without a Host callback.
  const chapterUrl = downloadChapterUrl(bookId, 3);
  await cli.request('chapter.content', {
    sourceId, bookId, chapterIndex: 3, chapterUrl, chapterTitle: 'Chapter 3',
    chapterResponse: '<article>body</article>',
  });
  const operationId = '12345678-1234-4234-8123-123456789abc/1';
  await cli.request('cache.book.prefetch', {
    sourceId, bookId, chapterRange: [3, 4], requestedAt: 20, operationId, sequence: 1,
  });
  const getPhase = async () => {
    const { data } = await cli.request('cache.download.operation.query', { sourceId, bookId, action: 'prefetch', operationId });
    return (data.receipt as { phase: string }).phase;
  };
  assert.equal(await getPhase(), 'committed');
  rpcCalls.length = 0;
  raceArmed = true;

  const runtimePort = {
    ...cli,
    async __testOpenSession(seed: typeof shelfBook) {
      return {
        identity: { sourceId, bookId },
        contentKind: 'text',
        acquisitionMode: 'offline',
        detailUrl: bookId,
        tocUrl: '',
        hostRequirements: [],
        continuationVariables: [],
        book: seed,
        entries: [0, 1, 2, 3].map(index => ({
          index, title: `Chapter ${index}`, url: downloadChapterUrl(bookId, index), navigable: true,
        })),
      };
    },
    async __testLoadChapter(_session: unknown, chapterIndex: number) {
      const { data } = await cli.request('chapter.content', {
        sourceId, bookId, chapterIndex, chapterUrl, cacheOnly: true,
      });
      return {
        sourceId, bookId, chapterIndex, chapterId: chapterUrl, contentVersion: data.bodyVersion,
        title: data.chapterTitle, blocks: data.blocks, images: [],
      };
    },
  };
  const bridge = makeBridge(runtimePort);
  closeBridge = () => bridge.closeCoordinator();
  return { bridge, rpcCalls, getPhase };
}

function makeBridge(runtimePort: { request: (...args: never[]) => Promise<unknown> }) {
  return new ReaderRuntimeDownloadsBridge({
    runtime: runtimePort as never,
    shelf: async () => [shelfBook as never],
    storage: () => ({}) as never,
    isCurrentReady: () => true,
    request: runtimePort.request as never,
  });
}

test('R22: readDownloadStorageBindings inspects pending prefetch facts without calling restore() or chapter.content', async (t) => {
  const { bridge, rpcCalls } = await makeRealRuntimeBridge(t);
  const bindings = await bridge.readDownloadStorageBindings();

  assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 }]);
  assert.equal(rpcCalls.includes('chapter.content'), false);
  assert.equal(rpcCalls.includes('cache.book.status'), false);
});

test('R22: concurrent restore() paused before chapter.content never deadlocks readDownloadStorageBindings()', { timeout: 5000 }, async (t) => {
  const storageIdleGate = Promise.withResolvers<void>();
  const chapterGateEntered = Promise.withResolvers<void>();

  const { bridge, rpcCalls, getPhase } = await makeRealRuntimeBridge(t, {
    releaseChapterGate: () => storageIdleGate.resolve(),
    onChapterContent: async () => {
      chapterGateEntered.resolve();
      await storageIdleGate.promise;
    },
  });

  const coordinator = bridge.getDownloadCoordinator();
  const restorePromise = coordinator.restore();
  const phase = await Promise.race([
    chapterGateEntered.promise.then(() => 'chapter.content'),
    restorePromise.then(() => 'restore completed'),
  ]);
  assert.equal(phase, 'chapter.content', `rpcCalls=${rpcCalls.join(',')} error=${coordinator.snapshot().error}`);

  let restoreSettled = false;
  void restorePromise.then(() => { restoreSettled = true; }, () => { restoreSettled = true; });

  // readDownloadStorageBindings must resolve immediately without waiting for restorePromise or chapter.content.
  try {
    const bindings = await bridge.readDownloadStorageBindings();
    assert.equal(restoreSettled, false);
    assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 }]);
  } finally {
    storageIdleGate.resolve();
  }

  await restorePromise;
  assert.equal(coordinator.snapshot().error, '', `rpcCalls=${rpcCalls.join(',')}`);
  assert.equal(await getPhase(), 'settled');
});

test('R34: readDownloadStorageBindings fails closed with DownloadReceiptPending when prefetch head exists without readable receipt', async () => {
  const runtimePort = {
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'cache.download.operation.query' && params['action'] === 'prefetch') {
        const binding = { operationId: 'op-prefetch-unknown', sequence: 1, payloadFingerprint: 'fp-1' };
        if (params['operationId'] === undefined) {
          return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        }
        return { data: { head: binding, receipt: null, canResumeOriginal: false } };
      }
      return { data: { head: null, receipt: null, canResumeOriginal: false } };
    },
  };
  const bridge = new ReaderRuntimeDownloadsBridge({
    runtime: runtimePort as never,
    shelf: async () => [shelfBook as never],
    storage: () => ({}) as never,
    isCurrentReady: () => true,
    request: runtimePort.request as never,
  });
  await assert.rejects(() => bridge.readDownloadStorageBindings(), /上次下载尚未取得 Core 完成回执/);
  await bridge.closeCoordinator();
});

test('M11: closeCoordinator unregisters activation cache reset callback on retired downloads bridge', async () => {
  const runtime = { async request(): Promise<never> { throw new Error('unexpected Core RPC'); } };
  const closed = makeBridge(runtime);
  const live = makeBridge(runtime);
  closed.setDownloadReadingProtection('src-1', 'book-1', 3);
  live.setDownloadReadingProtection('src-1', 'book-1', 3);
  const liveValidity = live.captureDownloadStorageValidity();

  await closed.closeCoordinator();
  flushRegisteredLibraryCaches();

  // Closed bridge did not advance or clear its protection on cache reset, while live bridge did.
  assert.equal(closed.protectsDownloadStorageChapter({ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 } as never), true);
  assert.equal(liveValidity(), false);
  assert.equal(live.protectsDownloadStorageChapter({ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 } as never), false);
  await live.closeCoordinator();
});
