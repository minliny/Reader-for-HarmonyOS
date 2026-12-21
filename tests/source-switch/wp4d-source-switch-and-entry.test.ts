import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { DetailReturnRoute } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import type { ReadingShelfEntryIntent } from '../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ts';
import type { RemoteReadingBookSeed, RemoteReadingEntryInput, RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type * as SourceSwitchJourneyModule from '../../entry/src/main/ets/app/composition/ReaderSourceSwitchJourney.ets';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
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
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.fileuri': 'export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeIdentity': 'export function getCurrentRuntimeOwner() { return undefined; } export function isCurrentRuntimeOwner(owner) { return owner?.acceptsNewWork?.() === true; }',
  },
});

const sourceSwitchJourneyModule: typeof SourceSwitchJourneyModule = await import(
  '../../entry/src/main/ets/app/composition/ReaderSourceSwitchJourney.ets'
);
const { ReaderSourceSwitchJourney } = sourceSwitchJourneyModule;
const { ReadingEntryPresentation } = await import(
  '../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets'
);
const { ReadingEntryHost } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts'
);
const { ReaderNavigation } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts'
);
const { ReaderRuntimeOwner: Owner } = await import(
  '../../entry/src/main/ets/app/ReaderRuntimeOwner'
);
const { SourceSwitchPresentation } = await import(
  '../../entry/src/main/ets/features/source/presentation/SourceSwitchPresentation.ets'
);
const { showAppDetailSourceSwitchFeedback } = await import(
  '../../entry/src/main/ets/app/composition/AppRouteOverlayDialogs.ets'
);
const { ReaderTransientFeedback, READER_TRANSIENT_TOAST_STORAGE_KEY } = await import(
  '../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts'
);
hooks.deregister();

function makeSession(sourceId: string, bookId: string, title: string = '测试书籍', coverUrl?: string): RemoteReadingSession {
  return {
    identity: { sourceId, bookId },
    acquisitionMode: 'online',
    contentKind: 'text',
    book: { title, author: '作者', coverUrl },
    detailUrl: `https://${sourceId}/${bookId}`,
    tocUrl: `https://${sourceId}/${bookId}/toc`,
    continuationVariables: [],
    hostRequirements: [],
    entries: [
      { index: 0, title: '第一章', url: `https://${sourceId}/${bookId}/0`, variables: [] },
      { index: 1, title: '第二章', url: `https://${sourceId}/${bookId}/1`, variables: [] },
    ],
  };
}

function makeSourceSwitchHarness(sessionActive: boolean,
  detailFeedback: (sourceName: string, current: () => boolean) => void = () => {}) {
  const navigation = new ReaderNavigation();
  navigation.show('detail');
  if (sessionActive) {
    navigation.prepareReaderDestination('reading');
    navigation.show('reading');
  }
  const rawOwner = Owner.install({} as never);
  const owner = Object.assign(rawOwner, {
    downloads: { setDownloadReadingProtection: () => {} },
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      setPaused: () => {},
      noteReadingPreparationIntent: () => {},
    }),
    bookAcquisitions: () => ({
      setPreparationVisible: () => {},
      readingProjectionRevision: () => '0',
    }),
    supportsCoreCapability: () => false,
    request: async () => ({ data: {} }),
  });
  const entry = new ReadingEntryPresentation();
  const source = new SourceSwitchPresentation();
  entry.book = {
    sourceId: 'source-a',
    sourceName: '源A',
    bookId: 'book-a',
    title: '测试书籍',
    author: '作者',
    contentKind: 'text',
  };
  entry.sessionActive = sessionActive;

  let showReadingCalls = 0;
  const openRemoteCalls: Array<{ input: RemoteReadingEntryInput; parent: DetailReturnRoute | undefined }> = [];
  const openShelfCalls: Array<{ book: ShelfBook; intent: ReadingShelfEntryIntent; parent: DetailReturnRoute | undefined }> = [];

  const journey = new ReaderSourceSwitchJourney(navigation, {
    scope: () => ({ owner: owner as unknown as ReaderRuntimeOwner, retired: false, mount: 1 }),
    runtime: () => owner as unknown as ReaderRuntimeOwner,
    entry: () => entry,
    entryActions: () => ({
      openRemoteDetail: (input: RemoteReadingEntryInput, parent?: DetailReturnRoute): void => {
        openRemoteCalls.push({ input, parent });
      },
      openShelfEntry: (book: ShelfBook, intent: ReadingShelfEntryIntent, parent?: DetailReturnRoute): void => {
        openShelfCalls.push({ book, intent, parent });
      },
    } as never),
    entryPorts: () => ({
      current: () => true,
      afterDetailLayout: async () => {}, projectionVisible: () => true,
      membership: () => ({ generation: 1, blocked: false, value: true }),
      confirmChapterPay: async () => false,
      cacheDecision: async () => false,
      notice: () => {},
      refreshShelf: () => {},
    }),
    source: () => source,
    manga: () => ({ selectionVisible: false, retire: () => {} } as never),
    search: () => ({ rememberNamedSources: () => {} } as never),
    shelfBooks: () => [],
    removalPending: () => false,
    captureReturn: () => undefined,
    restoreReturn: () => false,
    advance: () => { navigation.advance(); },
    showReading: () => {
      showReadingCalls += 1;
      navigation.show('reading');
    },
    leaveReader: () => {},
    bindReader: () => {},
    sourceName: (id: string) => (id === 'source-b' ? '源B' : '源A'),
    invalidateDownloads: () => {},
    refreshShelf: () => {},
    navigationSettled: () => {},
    detailFeedback,
  });

  return {
    owner,
    navigation,
    entry,
    source,
    journey,
    getShowReadingCalls: () => showReadingCalls,
    openRemoteCalls,
    openShelfCalls,
  };
}

test('resolveSourceSwitchReturnDestination maps reading sessionActive to reading and detail/directory to detail', () => {
  const resolveDest = (sourceSwitchJourneyModule as Record<string, unknown>).resolveSourceSwitchReturnDestination as
    | ((sessionActive: boolean) => 'reading' | 'detail')
    | undefined;
  assert.equal(typeof resolveDest, 'function', 'resolveSourceSwitchReturnDestination must be exported');
  assert.equal(resolveDest!(false), 'detail');
  assert.equal(resolveDest!(true), 'reading');
});

test('source switch commit() from Book Detail stays on Detail without entering Reading', () => {
  const store = new Map<string, unknown>([['readerAppForeground', true]]);
  const concurrentMessages: string[] = [];
  const app = globalThis as Record<string, unknown>;
  const previousStorage = app['AppStorage'];
  app['AppStorage'] = {
    get: (key: string) => store.get(key),
    setOrCreate: (key: string, value: { message: string }) => {
      store.set(key, value);
      if (key === READER_TRANSIENT_TOAST_STORAGE_KEY) concurrentMessages.push(value.message);
    },
  };
  const transientFeedback = new ReaderTransientFeedback();
  const harness = makeSourceSwitchHarness(false, (name, current) => {
    showAppDetailSourceSwitchFeedback({
      ui: () => ({}),
      foreground: () => true,
      route: () => harness.navigation.snapshot().route,
      isDetailDirectoryRoute: () => false,
      retired: () => false,
      webCapturesInput: () => false,
      mountedOwner: () => harness.owner,
      isCurrentRuntime: (owner: unknown) => owner === harness.owner,
      transientFeedback,
    } as never, name, current);
  });
  try {
    const bookB: ShelfBook = {
      sourceId: 'source-b',
      bookId: 'book-b',
      title: '测试书籍',
      author: '作者',
      sourceName: '源B',
      contentKind: 'text',
      addedAt: 1,
    };
    const sessionB = makeSession('source-b', 'book-b');
    harness.source.pending = { transactionId: 'from-detail', fromSourceId: 'source-a', fromBookId: 'book-a',
      targetSourceId: 'source-b', targetBookId: 'book-b' } as NonNullable<typeof harness.source.pending>;

    harness.journey.commit(bookB, sessionB, 4);

    assert.equal(harness.getShowReadingCalls(), 0);
    assert.equal(harness.entry.sessionActive, false);
    assert.equal(harness.entry.book?.sourceId, 'source-b');
    assert.equal(harness.entry.book?.bookId, 'book-b');
    assert.equal(harness.entry.session?.identity.sourceId, 'source-b');
    assert.equal(harness.navigation.snapshot().route, 'detail');
    assert.deepEqual(concurrentMessages, ['详情已切换至 源B']);
    assert.equal(harness.source.readerSwitchPresentationOwns(bookB, 'from-detail'), false);
    harness.journey.commit(bookB, sessionB, 4);
    assert.deepEqual(concurrentMessages, ['详情已切换至 源B']);
  } finally {
    app['AppStorage'] = previousStorage;
    harness.owner.retire();
  }
});

test('showAppDetailSourceSwitchFeedback allows detail directory route and suppresses reading directory route', () => {
  const store = new Map<string, unknown>([['readerAppForeground', true]]);
  const concurrentMessages: string[] = [];
  const app = globalThis as Record<string, unknown>;
  const previousStorage = app['AppStorage'];
  app['AppStorage'] = {
    get: (key: string) => store.get(key),
    setOrCreate: (key: string, value: { message: string }) => {
      store.set(key, value);
      if (key === READER_TRANSIENT_TOAST_STORAGE_KEY) concurrentMessages.push(value.message);
    },
  };
  const transientFeedback = new ReaderTransientFeedback();
  const harness = makeSourceSwitchHarness(false);
  try {
    // Detail's full-directory route must show the detail switch toast (not swallow it).
    showAppDetailSourceSwitchFeedback({
      ui: () => ({}),
      foreground: () => true,
      route: () => 'directory',
      isDetailDirectoryRoute: () => true,
      retired: () => false,
      webCapturesInput: () => false,
      mountedOwner: () => harness.owner,
      isCurrentRuntime: (owner: unknown) => owner === harness.owner,
      transientFeedback,
    } as never, '源C', () => true);
    assert.deepEqual(concurrentMessages, ['详情已切换至 源C']);
    // Reading-origin directory route must NOT show the detail switch toast.
    concurrentMessages.length = 0;
    showAppDetailSourceSwitchFeedback({
      ui: () => ({}),
      foreground: () => true,
      route: () => 'directory',
      isDetailDirectoryRoute: () => false,
      retired: () => false,
      webCapturesInput: () => false,
      mountedOwner: () => harness.owner,
      isCurrentRuntime: (owner: unknown) => owner === harness.owner,
      transientFeedback,
    } as never, '源D', () => true);
    assert.deepEqual(concurrentMessages, []);
  } finally {
    app['AppStorage'] = previousStorage;
    harness.owner.retire();
  }
});

test('source switch preview() and reopenCommitted() from Book Detail keep Detail destination', () => {
  const harness = makeSourceSwitchHarness(false);
  try {
    const seedB: RemoteReadingBookSeed = {
      sourceId: 'source-b',
      bookId: 'book-b',
      detailUrl: 'https://source-b/book-b',
      title: '测试书籍',
      author: '作者',
      coverUrl: '',
      intro: '',
      contentKind: 'text',
    };
    const sessionB = makeSession('source-b', 'book-b');
    harness.journey.preview(seedB, '源B', sessionB, undefined);
    assert.equal(harness.openRemoteCalls.length, 1);
    assert.equal(harness.openRemoteCalls[0].input.resumeImmediately, false);

    const bookB: ShelfBook = {
      sourceId: 'source-b',
      bookId: 'book-b',
      title: '测试书籍',
      author: '作者',
      sourceName: '源B',
      contentKind: 'text',
      addedAt: 1,
    };
    harness.journey.reopenCommitted(bookB, '源B');
    assert.equal(harness.openShelfCalls.length, 1);
    assert.equal(harness.openShelfCalls[0].intent, 'info');
  } finally {
    harness.owner.retire();
  }
});

test('source switch commit() and preview() from active Reading stay in Reading (control test)', () => {
  const harness = makeSourceSwitchHarness(true);
  try {
    const bookB: ShelfBook = {
      sourceId: 'source-b',
      bookId: 'book-b',
      title: '测试书籍',
      author: '作者',
      sourceName: '源B',
      contentKind: 'text',
      addedAt: 1,
    };
    const sessionB = makeSession('source-b', 'book-b');
    harness.journey.commit(bookB, sessionB, 4);

    assert.equal(harness.getShowReadingCalls(), 1);
    assert.equal(harness.entry.sessionActive, true);
    assert.equal(harness.entry.book?.sourceId, 'source-b');

    const seedB: RemoteReadingBookSeed = {
      sourceId: 'source-b',
      bookId: 'book-b',
      detailUrl: 'https://source-b/book-b',
      title: '测试书籍',
      author: '作者',
      coverUrl: '',
      intro: '',
      contentKind: 'text',
    };
    harness.journey.preview(seedB, '源B', sessionB, undefined);
    assert.equal(harness.openRemoteCalls.length, 1);
    assert.equal(harness.openRemoteCalls[0].input.resumeImmediately, true);
  } finally {
    harness.owner.retire();
  }
});

function createEntryHostHarness(options: {
  sessionCoverUrl?: string;
  shelfCoverUrl?: string;
  onShelfGet?: () => void;
}) {
  const rawOwner = Owner.install({} as never);
  const owner = Object.assign(rawOwner, {
    downloads: { setDownloadReadingProtection: () => {} },
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      setPaused: () => {},
      noteReadingPreparationIntent: () => {},
    }),
    bookAcquisitions: () => ({
      setPreparationVisible: () => {},
      readingProjectionRevision: () => '0',
    }),
    supportsCoreCapability: () => false,
    request: async () => ({ data: {} }),
  });
  const snapshots: Array<{ book?: { displayCoverUrl?: string; coverUrl?: string } }> = [];
  const session = makeSession('s1', 'b1', '书', options.sessionCoverUrl ?? 'https://good.test/fallback.jpg');

  const runtime = Object.assign(owner, {
    getUIAbilityContext: () => ({ filesDir: join(tmpdir(), 'wp4d-entry-test') }),
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      setPaused: () => {},
      noteReadingPreparationIntent: () => {},
      setForeground: () => {},
      take: () => undefined,
      releaseOptionalMemory: () => {},
      setVisibleBooks: () => {},
      captureValidity: () => () => true,
      captureContentValidity: () => () => true,
    }),
    bookAcquisitions: () => ({
      readingProjectionRevision: () => '0',
      setPreparationVisible: () => {},
      hasCurrentCatalogProjection: async () => false,
      presentationContentKind: () => undefined,
      acquireBookWithBackgroundRefresh: async () => ({ session, backgroundRefresh: undefined }),
      acquireCandidateGroup: async () => ({ session, backgroundRefresh: undefined }),
    }),
    getAppearanceStore: () => ({ load: async () => ({}) }),
    background: {
      drainLegacyReadingProgress: async () => {},
      notifyBackgroundReadingProgressConfirmed: () => {},
      getReadingRecordGateway: () => ({ currentDeviceId: async () => 'device' }),
    },
    supportsCoreCapability: () => false,
    request: async (method: string) => {
      if (method === 'bookshelf.get') {
        options.onShelfGet?.();
        return {
          data: {
            book: options.shelfCoverUrl === undefined ? null : {
              sourceId: 's1',
              bookId: 'b1',
              title: '书',
              author: '作者',
              coverUrl: options.shelfCoverUrl,
              contentKind: 'text',
              addedAt: 1,
            },
          },
        };
      }
      if (method === 'bookmark.list') {
        return { data: { items: [], stale: false } };
      }
      return { data: {} };
    },
  });

  const host = new ReadingEntryHost(runtime as never);
  const lease = {
    isCurrent: () => true,
    afterDetailLayout: async () => {}, projectionAllowed: () => false,
    currentDirectory: () => [],
    offlineGeneration: () => 0,
    membership: () => ({ generation: 1, blocked: false, value: false }),
    changed: (snapshot: { book?: { displayCoverUrl?: string; coverUrl?: string } }) => {
      snapshots.push(snapshot);
    },
    cacheDecision: async () => false,
    notice: () => {},
    refreshShelf: () => {},
    diagnostic: () => {},
  };

  return { owner, host, lease, snapshots };
}

for (const leave of [false, true]) {
  test(`search detail waits for the first layout before starting shelf work, leave=${leave}`, async t => {
    let reads = 0;
    const { owner, host, lease, snapshots } = createEntryHostHarness({ onShelfGet: () => { reads++; } });
    const layout = Promise.withResolvers<void>();
    t.after(() => { layout.resolve(); host.retire(); owner.retire(); });
    const opening = host.openRemote({
      seed: { sourceId: 's1', bookId: 'b1', detailUrl: 'https://s1/b1', title: '书', author: '作者', contentKind: 'text' },
      sourceName: '源A', fromSearch: true,
    }, { ...lease, afterDetailLayout: () => layout.promise } as never);
    assert.equal(snapshots.length, 1);
    assert.equal(host.snapshot().book?.bookId, 'b1');
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(reads, 0, 'a microtask is not a layout acknowledgement');
    if (leave) host.retire();
    layout.resolve();
    await opening;
    // An unshelved candidate rechecks the identity chosen after catalog acquisition.
    assert.equal(reads, leave ? 0 : 2, 'retired scopes cannot start either the initial lookup or the selected-book readback');
    assert.equal(host.snapshot().session?.identity.bookId, leave ? undefined : 'b1');
  });
}

test('Search-to-Detail resumes immediately after layout without a setTimeout(0) delay', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let shelfLookupStarted = false;
  const harness = createEntryHostHarness({
    onShelfGet: () => { shelfLookupStarted = true; },
  });
  let openPromise: Promise<void> | undefined;
  try {
    openPromise = harness.host.openRemote({
      seed: {
        sourceId: 's1',
        bookId: 'b1',
        detailUrl: 'https://s1/b1',
        title: '书',
        author: '作者',
        coverUrl: 'https://good.test/fallback.jpg',
        intro: '',
        contentKind: 'text',
      },
      sourceName: '源A',
      fromSearch: true,
      displayCoverUrl: 'https://good.test/fallback.jpg',
    }, harness.lease as never);

    // Immediately synchronous: first frame snapshot is published BEFORE RPC starts.
    assert.equal(harness.snapshots.length, 1);
    assert.equal(shelfLookupStarted, false);

    // Flush microtasks WITHOUT ticking macrotask timers.
    for (let i = 0; i < 10; i += 1) {
      await Promise.resolve();
    }
    assert.equal(shelfLookupStarted, true, 'acknowledged layout must not wait for an extra timer');
  } finally {
    context.mock.timers.tick(10);
    await openPromise?.catch(() => {});
    harness.owner.retire();
  }
});

test('Search-to-Detail cover stability: valid fallback displayCoverUrl is preserved across loadShelfBook and sessionDetail', async () => {
  const harness = createEntryHostHarness({
    shelfCoverUrl: 'https://bad.test/primary.jpg',
    sessionCoverUrl: 'https://bad.test/primary.jpg',
  });
  try {
    await harness.host.openRemote({
      seed: {
        sourceId: 's1',
        bookId: 'b1',
        detailUrl: 'https://s1/b1',
        title: '书',
        author: '作者',
        coverUrl: 'https://bad.test/primary.jpg',
        intro: '',
        contentKind: 'text',
      },
      sourceName: '源A',
      fromSearch: true,
      displayCoverUrl: 'https://good.test/fallback.jpg',
    }, harness.lease as never);

    assert.ok(harness.snapshots.length >= 2, `expected >= 2 snapshots, got ${harness.snapshots.length}`);
    for (let i = 0; i < harness.snapshots.length; i += 1) {
      assert.equal(
        harness.snapshots[i].book?.displayCoverUrl,
        'https://good.test/fallback.jpg',
        `snapshot[${i}] overwrote fallback displayCoverUrl`,
      );
    }
  } finally {
    harness.owner.retire();
  }
});

test('download return reopens the presentation book with a new cover transfer', async t => {
  const url = 'https://good.test/fallback.jpg';
  const { owner, lease } = createEntryHostHarness({ shelfCoverUrl: url, sessionCoverUrl: url });
  const entry = new ReadingEntryPresentation();
  const requests: string[] = [], released: string[] = [];
  t.after(() => { entry.retire(); owner.retire(); });
  Object.assign(owner, {
    supportsCoreCapability: (capability: string) => capability === 'cover.decode.transfer.v1',
    coverDecodeGateway: {
      resolveCover: async ({ imageUrl }: { imageUrl: string }) => {
        requests.push(imageUrl);
        return { kind: 'decoded', transferId: 'image-' + requests.length,
          fileUri: 'file:///' + requests.length + '.jpg', bytes: new Uint8Array([1]), decoded: true, scriptApplied: true };
      },
      release: async (key: string) => { released.push(key); },
    },
  });
  const open = async (displayCoverUrl: string | undefined): Promise<void> => {
    const seed = { sourceId: 's1', bookId: 'b1', detailUrl: 'https://s1/b1',
      title: '书', author: '作者', contentKind: 'text' as const, coverUrl: url };
    assert.ok(entry.enterRemoteDetail(owner, { seed, sourceName: '源A', shelfSnapshot: { ...seed, addedAt: 1 },
      displayCoverUrl }, project => {
        project();
        return { shelfBooks: [], candidates: [], sourceSwitchPending: false, ports: {
          ...lease, current: () => true, projectionVisible: () => true, confirmChapterPay: async () => false,
        } };
      }, assert.fail));
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  await open(url);
  assert.equal(entry.book?.displayCoverUrl, 'file:///1.jpg');
  entry.retire();
  assert.deepEqual(released, ['image-1']);
  assert.equal(entry.book?.displayCoverUrl, url);
  await open(entry.book?.displayCoverUrl);
  assert.deepEqual(requests, [url, url]);
  assert.equal(entry.book?.displayCoverUrl, 'file:///2.jpg');
});
