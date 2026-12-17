import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

interface OfflineHooks {
  clearBook?: () => Promise<void>;
  clearChapter?: (index: number) => Promise<void>;
}
const offlineHooks: OfflineHooks = {};
(globalThis as Record<string, unknown>)['__wb01OfflineHooks'] = offlineHooks;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '/ReadingSessionGateway': `export class ReadingSessionGateway {
      static async openCachedCatalogSession(_runtime, seed) {
        return {
          identity: { sourceId: seed.sourceId, bookId: seed.bookId }, contentKind: seed.contentKind ?? 'text',
          acquisitionMode: 'online', detailUrl: seed.bookId, tocUrl: '', hostRequirements: [], continuationVariables: [],
          book: { bookId: seed.bookId, title: seed.title, author: seed.author, coverUrl: seed.coverUrl },
          entries: [{ index: 0, title: 'Chapter 1', url: 'https://example.test/ch0', navigable: true, variables: [] }],
          catalogVersion: 'cat-v1',
        };
      }
      static async acquireRemoteSession(runtime, seed) { return this.openCachedCatalogSession(runtime, seed); }
    }`,
    '/MangaDownloadActionsGateway': 'export class MangaDownloadActionsGateway {}',
    '/ReadingOfflineGateway': `export class TextPrefetchSuspended extends Error {}
      export class ReadingOfflineGateway {
        constructor() {}
        retireLiveClears() {}
        clearBook() {
          const hooks = globalThis.__wb01OfflineHooks;
          return hooks && hooks.clearBook ? hooks.clearBook() : Promise.resolve();
        }
        clearChapter(_session, index) {
          const hooks = globalThis.__wb01OfflineHooks;
          return hooks && hooks.clearChapter ? hooks.clearChapter(index) : Promise.resolve();
        }
      }`,
    '/ReadingLegacyOperationDrain': 'export class CacheClearOperationIntentStore {}',
  },
});

const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { flushRegisteredLibraryCaches } = await import(
  '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts'
);
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { setDefaultDownloadReadingServices } = await import('../helpers/download-runtime-ports-fixture.ts');
setDefaultDownloadReadingServices(createReadingDownloadServices());
hooks.deregister();

const fingerprint = 'a'.repeat(64);

function makeBook(): ShelfBook {
  return { sourceId: 's1', bookId: 'b1', title: 'Book', author: 'Author', contentKind: 'text', addedAt: 100 };
}

async function waitFor(predicate: () => boolean, rounds: number = 200): Promise<void> {
  for (let attempt = 0; attempt < rounds; attempt += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  }
  assert.fail('condition was not reached');
}

function result(requestId: number, data: JsonObject): ReaderCoreResultEvent {
  return { type: 'result', protocolVersion: 1, requestId, data };
}

function createCoreHandler(book: ShelfBook, state: { chapterState: string; onPause?: () => Promise<void> }): {
  requests: Array<{ method: string; params: JsonObject }>;
  handler: (method: string, params?: JsonObject) => Promise<ReaderCoreResultEvent>;
} {
  const requests: Array<{ method: string; params: JsonObject }> = [];
  const handler = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    requests.push({ method, params });
    if (method === 'cache.book.status') {
      return result(1, {
        sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true, catalogVersion: 'cat-v1',
        chapters: [{
          chapterIndex: 0, title: 'Chapter 1', url: 'https://example.test/ch0',
          state: state.chapterState, cachedBytes: state.chapterState === 'completed' ? 32 : 0,
        }] as unknown as JsonObject[],
      });
    }
    if (method === 'cache.download.operation.query') {
      const operationId = params['operationId'];
      if (typeof operationId === 'string') {
        const sequence = Number(operationId.split('/')[1] ?? 1);
        const binding = { operationId, sequence, payloadFingerprint: fingerprint };
        return result(2, {
          head: binding, canResumeOriginal: false,
          receipt: {
            action: 'pause', phase: 'committed', binding,
            data: { sourceId: params['sourceId'], bookId: params['bookId'], chapterIndex: params['chapterIndex'], state: 'paused' },
          },
        });
      }
      return result(2, { head: null, receipt: null, canResumeOriginal: false });
    }
    if (method === 'cache.download.operation.settle') {
      const binding = {
        operationId: params['operationId'], sequence: params['sequence'],
        payloadFingerprint: params['payloadFingerprint'],
      };
      return result(3, {
        action: 'pause', phase: 'settled', binding,
        data: { sourceId: params['sourceId'], bookId: params['bookId'], chapterIndex: params['chapterIndex'], state: 'paused' },
      });
    }
    if (method === 'cache.download.pause') {
      if (state.onPause !== undefined) await state.onPause();
      return result(4, { state: 'paused' });
    }
    throw new Error('unexpected request ' + method);
  };
  return { requests, handler };
}

test('WB01: a control acknowledged after a library activation reset is retired instead of mutating the next library', async () => {
  const book = makeBook();
  let releasePause: (() => void) | undefined;
  const state = {
    chapterState: 'inProgress',
    onPause: (): Promise<void> => new Promise<void>((resolve): void => { releasePause = resolve; }),
  };
  const core = createCoreHandler(book, state);
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const snapshots: number[] = [];
    coordinator.subscribe((): void => { snapshots.push(1); });
    const operation = coordinator.operate('pause', { book, chapterIndexes: [0], expectedCatalogVersion: 'cat-v1' });
    await waitFor(() => core.requests.some(request => request.method === 'cache.download.pause'));
    flushRegisteredLibraryCaches(undefined, runtime);
    const afterReset = snapshots.length;
    assert.notEqual(releasePause, undefined);
    releasePause!();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.equal(snapshots.length, afterReset, 'the retired control must not publish into the new activation');
    assert.deepEqual(coordinator.jobs(), []);
    assert.deepEqual(coordinator.snapshot().error, '');
  } finally {
    await coordinator.close();
  }
});

test('WB01: a download admitted before a library activation reset is not installed into the next library', async () => {
  const book = makeBook();
  let releaseIdle: (() => void) | undefined;
  let idleRequested = false;
  const core = createCoreHandler(book, { chapterState: 'completed' });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: core.handler,
  }, {
    downloads: {
      waitForDownloadStorageIdle: (): Promise<void> => {
        idleRequested = true;
        return new Promise<void>((resolve): void => { releaseIdle = resolve; });
      },
    },
  });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const operation = coordinator.submitBook(book, [0], undefined, { expectedCatalogVersion: 'cat-v1' });
    await waitFor(() => idleRequested);
    flushRegisteredLibraryCaches(undefined, runtime);
    assert.notEqual(releaseIdle, undefined);
    releaseIdle!();
    await assert.rejects(operation, /下载运行环境已关闭/);
    assert.deepEqual(coordinator.jobs(), [], 'stale session work must not enter the new library');
    assert.equal(core.requests.some(request => request.method === 'cache.download.pause'), false);
  } finally {
    await coordinator.close();
  }
});
