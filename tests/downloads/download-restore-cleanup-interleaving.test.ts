import assert from 'node:assert/strict';
import { test } from 'node:test';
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

function makeRuntimeBridge(options: {
  settled?: boolean;
  onChapterContent?: () => Promise<void>;
  onResolveReached?: () => void;
}) {
  let phase: 'committed' | 'settled' = options.settled ? 'settled' : 'committed';
  const binding = { operationId: 'op-prefetch-1', sequence: 1, payloadFingerprint: 'fp-1' };
  let reportReceipt: Record<string, unknown> | undefined;
  const rpcCalls: string[] = [];

  const runtimePort = {
    async request(method: string, params: Record<string, unknown> = {}) {
      rpcCalls.push(method);
      if (method === 'cache.download.operation.query') {
        if (params['action'] === 'report') {
          if (reportReceipt !== undefined && params['operationId'] === (reportReceipt['binding'] as Record<string, unknown>)['operationId']) {
            return { data: { head: reportReceipt['binding'], receipt: reportReceipt, canResumeOriginal: false } };
          }
          return { data: { head: reportReceipt?.['binding'] ?? null, receipt: null, canResumeOriginal: false } };
        }
        if (params['action'] !== 'prefetch') {
          return { data: { head: null, receipt: null, canResumeOriginal: false } };
        }
        if (params['operationId'] === undefined) {
          return { data: { head: binding, receipt: null, canResumeOriginal: false } };
        }
        return {
          data: {
            head: binding,
            canResumeOriginal: false,
            receipt: {
              binding,
              action: 'prefetch',
              phase,
              data: {
                sourceId: 'src-1',
                bookId: 'book-1',
                chapterRange: [3, 4],
                materializations: [
                  {
                    chapterIndex: 3,
                    chapterUrl: 'https://example.test/ch/3',
                    chapterTitle: 'Chapter 3',
                    token: 'tok-3',
                    state: 'reserved',
                  },
                ],
              },
            },
          },
        };
      }
      if (method === 'cache.book.status') {
        return {
          data: {
            sourceId: 'src-1',
            bookId: 'book-1',
            tocAvailable: true,
            chapters: [
              {
                chapterIndex: 3,
                title: 'Chapter 3',
                url: 'https://example.test/ch/3',
                navigable: true,
                state: 'missing',
                cachedBytes: 0,
              },
            ],
          },
        };
      }
      if (method === 'chapter.content') {
        await options.onChapterContent?.();
        return {
          data: {
            sourceId: 'src-1',
            bookId: 'book-1',
            chapterIndex: 3,
            content: 'body',
          },
        };
      }
      if (method === 'cache.chapter.materialization.report') {
        reportReceipt = {
          binding: {
            operationId: params['operationId'],
            sequence: params['sequence'],
            payloadFingerprint: 'fp-report-1',
          },
          action: 'report',
          phase: 'committed',
          data: {
            sourceId: 'src-1',
            bookId: 'book-1',
            chapterIndex: 3,
            state: 'completed',
            retainedCachedBody: true,
          },
        };
        return { data: reportReceipt['data'] as Record<string, unknown> };
      }
      if (method === 'cache.download.operation.settle') {
        if (params['action'] === 'prefetch') phase = 'settled';
        if (params['action'] === 'report' && reportReceipt !== undefined) reportReceipt['phase'] = 'settled';
        return {
          data: {
            binding: {
              operationId: params['operationId'],
              sequence: params['sequence'],
              payloadFingerprint: params['payloadFingerprint'],
            },
            action: params['action'],
            phase: 'settled',
            data: params['action'] === 'report'
              ? { sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3, state: 'completed', retainedCachedBody: true }
              : { sourceId: 'src-1', bookId: 'book-1', chapterRange: [3, 4] },
          },
        };
      }
      throw new Error(`unexpected RPC ${method}`);
    },
    async __testOpenSession(seed: { sourceId: string; bookId: string; title: string; author: string }) {
      options.onResolveReached?.();
      return {
        identity: { sourceId: seed.sourceId, bookId: seed.bookId },
        contentKind: 'text',
        acquisitionMode: 'offline',
        detailUrl: seed.bookId,
        tocUrl: '',
        hostRequirements: [],
        continuationVariables: [],
        book: {
          sourceId: seed.sourceId,
          bookId: seed.bookId,
          title: seed.title,
          author: seed.author,
          coverUrl: '',
          intro: '',
          kind: '',
          latestChapterTitle: 'Chapter 3',
        },
        entries: [0, 1, 2, 3].map(index => ({
          index,
          title: `Chapter ${index}`,
          url: `https://example.test/ch/${index}`,
          navigable: true,
        })),
      };
    },
    async __testLoadChapter(_session: unknown, chapterIndex: number) {
      await options.onChapterContent?.();
      return {
        sourceId: 'src-1',
        bookId: 'book-1',
        chapterIndex,
        chapterId: `https://example.test/ch/${chapterIndex}`,
        contentVersion: `cv-${chapterIndex}`,
        title: 'Chapter 3',
        blocks: [{ kind: 'text', text: 'body' }],
        images: [],
      };
    },
  };

  const bridge = new ReaderRuntimeDownloadsBridge({
    runtime: runtimePort as never,
    shelf: async () => [shelfBook as never],
    storage: () => ({}) as never,
    isCurrentReady: () => true,
    request: runtimePort.request as never,
  });

  return { bridge, rpcCalls, getPhase: () => phase };
}

test('R22: readDownloadStorageBindings inspects pending prefetch facts without calling restore() or chapter.content', async () => {
  const { bridge, rpcCalls } = makeRuntimeBridge({});
  const bindings = await bridge.readDownloadStorageBindings();

  assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 }]);
  assert.equal(rpcCalls.includes('chapter.content'), false);
  assert.equal(rpcCalls.includes('cache.book.status'), false);
  await bridge.closeCoordinator();
});

test('R22: concurrent restore() paused before chapter.content never deadlocks readDownloadStorageBindings()', async () => {
  const resolveReached = Promise.withResolvers<void>();
  const storageIdleGate = Promise.withResolvers<void>();
  let chapterGateEntered = false;

  const { bridge, rpcCalls, getPhase } = makeRuntimeBridge({
    onResolveReached: () => resolveReached.resolve(),
    onChapterContent: async () => {
      chapterGateEntered = true;
      await storageIdleGate.promise;
    },
  });

  const coordinator = bridge.getDownloadCoordinator();
  const restorePromise = coordinator.restore();
  await resolveReached.promise;
  // Let recover proceed to chapter.content blocked by storageIdleGate (representing waitForDownloadStorageIdle during cleanup).
  for (let i = 0; i < 10 && !chapterGateEntered; i += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(chapterGateEntered, true, `rpcCalls=${rpcCalls.join(',')} error=${coordinator.snapshot().error}`);

  let restoreSettled = false;
  void restorePromise.then(() => { restoreSettled = true; }, () => { restoreSettled = true; });

  // readDownloadStorageBindings must resolve immediately without waiting for restorePromise or chapter.content.
  const bindings = await bridge.readDownloadStorageBindings();
  assert.equal(restoreSettled, false);
  assert.deepEqual(bindings.protectedChapters, [{ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 }]);

  // Release storageIdleGate and verify restore() completes cleanly.
  storageIdleGate.resolve();
  await restorePromise;
  assert.equal(coordinator.snapshot().error, '', `rpcCalls=${rpcCalls.join(',')}`);
  assert.equal(getPhase(), 'settled');
  await bridge.closeCoordinator();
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
  const closed = makeRuntimeBridge({});
  const live = makeRuntimeBridge({});
  closed.bridge.setDownloadReadingProtection('src-1', 'book-1', 3);
  live.bridge.setDownloadReadingProtection('src-1', 'book-1', 3);
  const liveValidity = live.bridge.captureDownloadStorageValidity();

  await closed.bridge.closeCoordinator();
  flushRegisteredLibraryCaches();

  // Closed bridge did not advance or clear its protection on cache reset, while live bridge did.
  assert.equal(closed.bridge.protectsDownloadStorageChapter({ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 } as never), true);
  assert.equal(liveValidity(), false);
  assert.equal(live.bridge.protectsDownloadStorageChapter({ sourceId: 'src-1', bookId: 'book-1', chapterIndex: 3 } as never), false);
  await live.bridge.closeCoordinator();
});
