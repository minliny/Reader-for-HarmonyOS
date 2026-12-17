import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type {
  ReadingDownloadOfflinePort,
  ReadingDownloadServicesPort,
} from '../../entry/src/main/ets/common/reading/ReadingDownloadServices.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

interface PortSpy {
  session: {
    openCalls: unknown[][];
    acquireCalls: unknown[][];
    openResult: RemoteReadingSession | undefined;
    openError: unknown;
    acquireResult: RemoteReadingSession | undefined;
  };
  offline: {
    constructions: Array<{ args: unknown[]; gateway: unknown }>;
    retireCalls: number;
  };
  intents: Array<{ args: unknown[]; store: unknown }>;
}

const spy: PortSpy = {
  session: { openCalls: [], acquireCalls: [], openResult: undefined, openError: undefined, acquireResult: undefined },
  offline: { constructions: [], retireCalls: 0 },
  intents: [],
};
(globalThis as Record<string, unknown>)['__downloadReadingPortSpy'] = spy;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.fileuri': 'export default {};',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
    '/ReadingSessionGateway': `
      export class ReadingSessionGateway {
        static async openCachedCatalogSession(...args) {
          const spy = globalThis.__downloadReadingPortSpy;
          spy.session.openCalls.push(args);
          if (spy.session.openError !== undefined) throw spy.session.openError;
          return spy.session.openResult;
        }
        static async acquireRemoteSession(...args) {
          const spy = globalThis.__downloadReadingPortSpy;
          spy.session.acquireCalls.push(args);
          return spy.session.acquireResult;
        }
      }
    `,
    '/ReadingOfflineGateway': `
      export class TextPrefetchSuspended extends Error {}
      export class ReadingOfflineGateway {
        constructor(...args) {
          globalThis.__downloadReadingPortSpy.offline.constructions.push({ args, gateway: this });
        }
        retireLiveClears() { globalThis.__downloadReadingPortSpy.offline.retireCalls += 1; }
        async prefetchSelectedChapter() { return { completedChapters: 1, failedChapters: 0 }; }
        async prefetchTextRange() { return { completed: new Set(), failures: new Map() }; }
        async recoverTextRange() {}
        async clearBook() {}
        async clearChapter() {}
      }
    `,
    '/ReadingLegacyOperationDrain': `
      export class CacheClearOperationIntentStore {
        constructor(...args) {
          globalThis.__downloadReadingPortSpy.intents.push({ args, store: this });
        }
        retireLive() {}
      }
    `,
  },
});

const { flushRegisteredLibraryCaches } = await import(
  '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts'
);
const { SharedDownloadCoordinator } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { SharedDownloadPresentation } = await import(
  '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets'
);
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
const { ReadingOfflineGateway, TextPrefetchSuspended } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts'
);
hooks.deregister();

function resetSpy(): void {
  spy.session.openCalls.length = 0;
  spy.session.acquireCalls.length = 0;
  spy.session.openResult = undefined;
  spy.session.openError = undefined;
  spy.session.acquireResult = undefined;
  spy.offline.constructions.length = 0;
  spy.offline.retireCalls = 0;
  spy.intents.length = 0;
}

function makeBook(): ShelfBook {
  return { sourceId: 's1', bookId: 'b1', title: 'Book', author: 'Author', contentKind: 'text', addedAt: 100, sortIndex: 0 };
}

function makeSession(contentKind: 'text' | 'manga' = 'text'): RemoteReadingSession {
  return {
    identity: { sourceId: 's1', bookId: 'b1' },
    contentKind,
    acquisitionMode: 'online',
    detailUrl: 'b1',
    tocUrl: '',
    hostRequirements: [],
    continuationVariables: [],
    book: { title: 'Book', author: 'Author', coverUrl: '' },
    entries: [{ index: 0, title: 'Ch 1', url: 'https://example.test/b1/0', navigable: true, variables: [] }],
    catalogVersion: 'cat-v1',
  };
}

async function flushMicrotasks(rounds: number = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
}

test('real reading download services bind the narrow port to reading gateways', async () => {
  resetSpy();
  const services = createReadingDownloadServices();
  const runtime = { request: async () => { throw new Error('unused runtime request'); } } as never;
  const ownsRuntime = (): boolean => true;
  const downloadRequest = async (): Promise<ReaderCoreResultEvent> => ({
    type: 'result', protocolVersion: 1, requestId: 1, data: {},
  });

  const gateway = services.createDownloadOfflineGateway(runtime, ownsRuntime, downloadRequest);
  assert.equal(gateway instanceof ReadingOfflineGateway, true);
  assert.equal(spy.offline.constructions.length, 1);
  const [ctorRuntime, intentStore, downloadOwned, ctorRequest] = spy.offline.constructions[0].args;
  assert.equal(spy.offline.constructions[0].gateway, gateway);
  assert.equal(ctorRuntime, runtime);
  assert.equal(downloadOwned, true);
  assert.equal(ctorRequest, downloadRequest);
  assert.equal(spy.intents.length, 1);
  assert.equal(spy.intents[0].args[0], runtime);
  assert.equal(spy.intents[0].args[1], ownsRuntime);
  assert.equal(spy.intents[0].store, intentStore);

  assert.equal(services.isTextPrefetchSuspended(new TextPrefetchSuspended()), true);
  assert.equal(services.isTextPrefetchSuspended(new Error('other')), false);

  const seed = {
    sourceId: 's1', bookId: 'b1', title: 'Book', author: 'Author', coverUrl: '', detailUrl: 'b1',
    contentKind: 'text' as const,
  };
  const current = (): boolean => true;
  const openSession = makeSession('text');
  spy.session.openResult = openSession;
  const opened = await services.openCachedCatalogSession(runtime, seed, current, true, true, false);
  assert.equal(opened, openSession);
  assert.equal(spy.session.openCalls.length, 1);
  assert.deepEqual(spy.session.openCalls[0], [runtime, seed, current, true, true, false]);

  const acquiredSession = makeSession('text');
  spy.session.acquireResult = acquiredSession;
  const options = { isCurrent: current, allowMangaCatalog: false, forceRefresh: true };
  const acquired = await services.acquireRemoteSession(runtime, seed, options);
  assert.equal(acquired, acquiredSession);
  assert.equal(spy.session.acquireCalls.length, 1);
  assert.deepEqual(spy.session.acquireCalls[0], [runtime, seed, options]);
});

function createSpyServices(options: { openError?: unknown; openSession?: RemoteReadingSession; acquiredSession?: RemoteReadingSession } = {}) {
  const calls = { open: [] as unknown[][], acquire: [] as unknown[][], offline: [] as unknown[][] };
  const session = options.openSession ?? makeSession('text');
  const acquired = options.acquiredSession ?? makeSession('text');
  const services: ReadingDownloadServicesPort = {
    createDownloadOfflineGateway(runtime, ownsRuntime, downloadRequest): ReadingDownloadOfflinePort {
      calls.offline.push([runtime, ownsRuntime, downloadRequest]);
      return {
        retireLiveClears(): void { spy.offline.retireCalls += 1; },
        prefetchSelectedChapter: async () => ({ completedChapters: 1, failedChapters: 0 }),
        prefetchTextRange: async () => ({ completed: new Set<number>(), failures: new Map<number, string>() }),
        recoverTextRange: async () => {},
        clearBook: async () => {},
        clearChapter: async () => {},
      };
    },
    isTextPrefetchSuspended(error: unknown): boolean { return error instanceof TextPrefetchSuspended; },
    async openCachedCatalogSession(runtime, seed, isCurrent, contextIsCurrent, allowMangaCatalog, requireDirectoryProof) {
      calls.open.push([runtime, seed, isCurrent, contextIsCurrent, allowMangaCatalog, requireDirectoryProof]);
      if (options.openError !== undefined) throw options.openError;
      return session;
    },
    async acquireRemoteSession(runtime, seed, openOptions) {
      calls.acquire.push([runtime, seed, openOptions]);
      return acquired;
    },
  };
  return { services, calls, session, acquired };
}

test('coordinator resolves sessions through the runtime service host and creates offline work lazily', async () => {
  resetSpy();
  const book = makeBook();
  const { services, calls, session } = createSpyServices();
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: async () => { throw new Error('unexpected core request'); },
  }, { readingDownloadServices: () => services });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    assert.equal(calls.open.length, 0, 'construction must not resolve a reading session');
    assert.equal(calls.offline.length, 0, 'construction must not create the offline gateway');

    const internal = coordinator as unknown as {
      resolve(target: ShelfBook, mode: 'cacheOnly' | 'control' | 'newDownload'): Promise<RemoteReadingSession>;
      offlineGateway(): ReadingDownloadOfflinePort;
    };
    const resolved = await internal.resolve(book, 'cacheOnly');
    assert.equal(resolved, session);
    assert.equal(calls.open.length, 1);
    const [runtimeArg, seedArg, currentArg, contextIsCurrent, allowManga, requireProof] = calls.open[0];
    assert.equal(runtimeArg, runtime);
    assert.deepEqual(seedArg, {
      title: 'Book', author: 'Author', coverUrl: undefined, sourceId: 's1', bookId: 'b1', detailUrl: 'b1',
      contentKind: 'text', sourceVersion: undefined,
    });
    assert.equal(typeof currentArg, 'function');
    assert.equal(contextIsCurrent, true);
    assert.equal(allowManga, false);
    assert.equal(requireProof, false);

    flushRegisteredLibraryCaches(undefined, runtime);
    assert.equal(spy.offline.retireCalls, 0, 'reset must not touch an offline gateway that was never created');
    const offline = internal.offlineGateway();
    assert.equal(calls.offline.length, 1);
    assert.equal(calls.offline[0][0], runtime);
    assert.equal(typeof calls.offline[0][1], 'function');
    assert.equal(typeof calls.offline[0][2], 'function');
    const request = calls.offline[0][2] as (method: string, params?: JsonObject, options?: unknown) => Promise<unknown>;
    await assert.rejects(() => request('cache.book.prefetch', undefined), /下载请求缺少身份/);
    assert.equal(typeof offline.retireLiveClears, 'function');
    flushRegisteredLibraryCaches(undefined, runtime);
    assert.equal(spy.offline.retireCalls, 1, 'activation reset must retire live clears on the created offline gateway');
  } finally {
    await coordinator.close();
  }
});

test('coordinator falls back to remote session acquisition through the same runtime service host', async () => {
  resetSpy();
  const book = makeBook();
  const { services, calls, acquired } = createSpyServices({ openError: new Error('cached catalog unavailable') });
  const runtime = createDownloadRuntimePortFixture({
    getUIAbilityContext: () => ({ filesDir: '' }),
    request: async () => { throw new Error('unexpected core request'); },
  }, { readingDownloadServices: () => services });
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => [book]);
  try {
    const internal = coordinator as unknown as {
      resolve(target: ShelfBook, mode: 'cacheOnly' | 'control' | 'newDownload'): Promise<RemoteReadingSession>;
    };
    const fresh = await internal.resolve(book, 'control');
    assert.equal(fresh, acquired);
    assert.equal(calls.open.length, 1);
    assert.equal(calls.acquire.length, 1);
    const [runtimeArg, seedArg, options] = calls.acquire[0] as [unknown, Record<string, unknown>, Record<string, unknown>];
    assert.equal(runtimeArg, runtime);
    assert.equal(seedArg['sourceId'], 's1');
    assert.equal(seedArg['bookId'], 'b1');
    assert.equal(seedArg['contentKind'], 'text');
    assert.equal(typeof options['isCurrent'], 'function');
    assert.equal(options['allowMangaCatalog'], false);
    assert.equal(options['forceRefresh'], false);
  } finally {
    await coordinator.close();
  }
});

function createPresentationOwner(book: ShelfBook, services?: ReadingDownloadServicesPort) {
  const handleRequest = async (method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> => {
    if (method === 'bookshelf.list') {
      return {
        type: 'result', protocolVersion: 1, requestId: 1,
        data: {
          books: [book] as unknown as JsonObject[], total: 1, unfilteredTotal: 1, unfilteredOnlineTotal: 1,
          offset: 0, changed: false, projectionRevision: 'rev-1',
        },
      };
    }
    if (method === 'bookshelf.get') {
      const found = params['sourceId'] === book.sourceId && params['bookId'] === book.bookId ? book : undefined;
      return { type: 'result', protocolVersion: 1, requestId: 3, data: { book: (found as JsonObject | undefined) ?? null } };
    }
    if (method === 'cache.book.status') {
      return {
        type: 'result', protocolVersion: 1, requestId: 2,
        data: {
          sourceId: book.sourceId, bookId: book.bookId, tocAvailable: true,
          chapters: [{ chapterIndex: 0, title: 'Ch 1', url: 'https://example.test/b1/0', state: 'completed', cachedBytes: 120 }] as unknown as JsonObject[],
        },
      };
    }
    throw new Error('Unexpected request: ' + method);
  };
  const owner: Record<string, unknown> = {
    supportsCoreCapability: (): boolean => true,
    currentLibraryActivationChecker: (): (() => boolean) => (): boolean => true,
    bookAcquisitions: () => ({ request: (method: string, params: JsonObject = {}) => handleRequest(method, params) }),
    request: (method: string, params: JsonObject = {}) => handleRequest(method, params),
    requestBook: (method: string, params: JsonObject = {}) => handleRequest(method, params),
    imageResources: createReadingImageResourcesFixture({ isOfflineImageChapterComplete: async () => false }),
    downloads: {
      getDownloadCoordinator: () => ({
        jobs: () => [],
        books: () => [],
        snapshot: () => ({ books: [], jobs: [], restoring: false, error: '' }),
        subscribe: () => () => {},
        operate: async () => {},
        reconcileReceipts: async () => {},
      }),
      getDownloadStorageGateway: () => ({
        completedBooks: async () => [],
        summary: async () => ({}),
        readPolicy: async () => undefined,
        cleanup: async () => ({}),
        configurePolicy: async () => ({}),
      }),
    },
  };
  if (services !== undefined) owner['readingDownloadServices'] = () => services;
  return owner;
}

test('download presentation opens cached catalog sessions through the owner service host', async (t) => {
  resetSpy();
  const book = makeBook();
  const { services, calls, session } = createSpyServices({ openSession: makeSession('text') });
  const owner = createPresentationOwner(book, services);
  const presentation = new SharedDownloadPresentation();
  t.after(() => presentation.dispose());
  const identity = 'port-owner';
  presentation.open(owner as never, identity, () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks();
  const row = presentation.paint.rows[0];
  assert.equal(row.confirmed, true);
  const chapter = row.chapters[0];
  assert.equal(chapter.readable(), true);

  const presented: Array<{ session?: RemoteReadingSession }> = [];
  const feedback: string[] = [];
  await presentation.read(identity, row, chapter, 'title',
    entry => presented.push(entry as unknown as { session?: RemoteReadingSession }), message => feedback.push(message));
  assert.deepEqual(feedback, []);
  assert.equal(presented.length, 1);
  assert.equal(presented[0].session, session);
  assert.equal(calls.open.length, 1);
  const [ownerArg, seedArg, currentArg, contextIsCurrent, allowManga] =
    calls.open[0] as [unknown, Record<string, unknown>, unknown, boolean, boolean];
  assert.equal(ownerArg, owner);
  assert.equal(seedArg['sourceId'], 's1');
  assert.equal(seedArg['bookId'], 'b1');
  assert.equal(seedArg['contentKind'], 'text');
  assert.equal(typeof currentArg, 'function');
  assert.equal(contextIsCurrent, false);
  assert.equal(allowManga, false);
});

test('download presentation reports a missing runtime service host instead of importing reading modules', async (t) => {
  resetSpy();
  const book = makeBook();
  const owner = createPresentationOwner(book);
  const presentation = new SharedDownloadPresentation();
  t.after(() => presentation.dispose());
  const identity = 'missing-host';
  presentation.open(owner as never, identity, () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  await flushMicrotasks();
  const row = presentation.paint.rows[0];
  assert.equal(row.confirmed, true);
  const chapter = row.chapters[0];
  assert.equal(chapter.readable(), true);
  const presented: unknown[] = [];
  const feedback: string[] = [];
  await presentation.read(identity, row, chapter, 'title',
    entry => presented.push(entry), message => feedback.push(message));
  assert.deepEqual(presented, []);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].length > 0);
});
