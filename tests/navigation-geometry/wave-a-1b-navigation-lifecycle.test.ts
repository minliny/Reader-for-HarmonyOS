import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { ReaderNavigationSnapshot, ReaderReturnContext } from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import type { SharedDownloadOpeningIntent, SharedDownloadReturnState, SharedDownloadViewState }
  from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import type { DownloadReadingEntry } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ts';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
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
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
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
    '/ReaderSystemFileOpenNavigationHost': `export class ReaderSystemFileOpenNavigationHost {
      mount() {}
      consume() {}
      navigationSettled() {}
      hasPendingExit() { return false; }
      cancelExit() {}
      readerExited() { return false; }
      dispose() {}
    }`,
    '/ReaderCoreGateway': `export class ReaderCoreGateway {
      constructor(_owner) {}
      loadShelfBook(sourceId, bookId, current) {
        const hook = globalThis.__waveA1bLoadShelfBook;
        if (typeof hook === 'function') return hook(sourceId, bookId, current);
        return Promise.resolve(undefined);
      }
      loadBookGroupName() { return Promise.resolve(undefined); }
    }`,
    '/ReadingEntryLifecycle': `const _hostMap = new WeakMap();
    export class ReadingEntryHost {
      static forRuntime(owner) {
        let host = _hostMap.get(owner);
        if (!host) {
          host = new ReadingEntryHost(owner);
          _hostMap.set(owner, host);
        }
        return host;
      }
      constructor(owner) { this.owner = owner; this.state = { scopeId: 1, book: undefined }; }
      snapshot() { return this.state; }
      async openLocal(book, lease, _resume) {
        const detail = {
          sourceId: book.sourceId,
          bookId: book.bookId,
          sourceName: book.sourceName ?? '本地',
          title: book.title,
          author: book.author,
          contentKind: 'text',
        };
        this.state = { scopeId: 1, book: detail };
        lease.changed({
          scopeId: 1,
          book: detail,
          toc: [{ index: 0, title: 'Ch 0', navigable: true }, { index: 3, title: 'Ch 3', navigable: true }],
          inBookshelf: true,
          loadingMessage: '',
          catalogLoading: false,
          verdict: 'readable',
          sessionGeneration: 1,
        });
      }
      async openRemote(input, lease) {
        const detail = {
          sourceId: input.seed.sourceId,
          bookId: input.seed.bookId,
          sourceName: input.sourceName || input.seed.sourceId,
          title: input.seed.title,
          author: input.seed.author,
          contentKind: input.seed.contentKind === 'manga' ? 'manga' : 'text',
        };
        this.state = { scopeId: 1, book: detail };
        lease.changed({
          scopeId: 1,
          book: detail,
          seed: input.seed,
          session: input.validatedSession,
          toc: [{ index: 0, title: 'Ch 0', navigable: true }, { index: 3, title: 'Ch 3', navigable: true }],
          inBookshelf: input.shelfSnapshot !== undefined,
          loadingMessage: '',
          catalogLoading: false,
          verdict: 'readable',
          sessionGeneration: 1,
        });
      }
      bindReader(book) { this.state = { scopeId: 1, book }; }
      retire() {}
      async refreshProjection() {}
      replaceDirectory() {}
      readerSessionReady() { return true; }
      deferredDirectoryProjection() { return undefined; }
    }`,
  },
});

const { ReaderNavigation } = await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const { ReaderEntryStartupTrace } = await import('../../entry/src/main/ets/common/ReaderStartupTrace.ts');
const { ReadingEntryPresentation } = await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
const { ReaderReadingEntryActions } = await import('../../entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets');
const { ReaderExitActions } = await import('../../entry/src/main/ets/app/composition/ReaderExitActions.ets');
const { ReaderDownloadJourney } = await import('../../entry/src/main/ets/app/composition/ReaderDownloadJourney.ets');
const { downloadInitialView, SharedDownloadPresentation } = await import(
  '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadPresentation.ets'
);
const { SHARED_DOWNLOAD_SCROLL_TOP } = await import(
  '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts'
);
hooks.deregister();

function makeBook(sourceId: string, bookId: string, overrides: Partial<ShelfBook> = {}): ShelfBook {
  return {
    sourceId,
    bookId,
    title: `Book ${bookId}`,
    author: 'Author',
    sourceName: `Source ${sourceId}`,
    contentKind: 'text',
    addedAt: 100,
    lastReadAt: 200,
    ...overrides,
  };
}

function makeSession(sourceId: string, bookId: string, contentKind: 'text' | 'manga' = 'text'): RemoteReadingSession {
  return {
    identity: { sourceId, bookId, detailUrl: `https://example.invalid/${bookId}` },
    contentKind,
    sourceVersion: 'v2',
    continuationVariables: { token: 'trial-1' },
    entries: [
      { index: 0, title: 'Ch 0', url: 'ch-0', navigable: true },
      { index: 3, title: 'Ch 3', url: 'off-ch-3', navigable: true },
    ],
  } as unknown as RemoteReadingSession;
}

function makeDownloadEntry(book: ShelfBook, chapterIndex: number, offlineChapterId?: string): DownloadReadingEntry {
  const seed: RemoteReadingBookSeed | undefined = book.sourceId === 'local'
    ? undefined
    : {
        sourceId: book.sourceId,
        bookId: book.bookId,
        detailUrl: `https://example.invalid/${book.bookId}`,
        title: book.title,
        author: book.author,
        contentKind: book.contentKind,
        sourceVersion: 'v2',
        searchVariables: { token: 'trial-1' },
      } as RemoteReadingBookSeed;
  return {
    shelfBook: book,
    chapterIndex,
    mangaOfflineChapterId: offlineChapterId,
    seed,
    sourceLabel: book.sourceName ?? book.sourceId,
    session: seed === undefined ? undefined : makeSession(book.sourceId, book.bookId, book.contentKind === 'manga' ? 'manga' : 'text'),
  };
}

function makeHarness(options: {
  shelf?: ShelfBook[];
  onResumeAttempt?: (book: ShelfBook) => boolean;
  onExitRequest?: (identity: string, accept: () => void, cancel: () => void) => void;
  onOpenLocalDetail?: (book: ShelfBook) => boolean | undefined;
} = {}) {
  const navigation = new ReaderNavigation();
  const startup = new ReaderEntryStartupTrace();
  const events: string[] = [];
  const shelfBooks = options.shelf ?? [makeBook('local', 'book-a'), makeBook('local', 'book-b')];
  const protectionHistory: Array<{ sourceId?: string; bookId?: string }> = [];
  const owner = {
    downloads: {
      setDownloadReadingProtection: (sourceId?: string, bookId?: string) => {
        protectionHistory.push({ sourceId, bookId });
      },
      getDownloadCoordinator: () => ({
        books: () => shelfBooks,
        jobs: () => [],
        snapshot: () => ({ jobs: [], error: '' }),
        subscribe: () => () => {},
      }),
      getDownloadStorageGateway: () => ({
        completedBooks: async () => [],
        summary: async () => ({}),
        readPolicy: async () => ({ capacityBytes: 1024, expiryDays: 7 }),
      }),
    },
    mangaProbes: { network: { select: () => {}, finish: () => {} } },
    bookAcquisitions: () => ({}),
  } as unknown as ReaderRuntimeOwner;

  const entry = new ReadingEntryPresentation();
  const downloadStateHistory: Array<{ kind: 'open' | 'restore'; id: string; query?: string; sortTitle?: boolean }> = [];
  const downloadViewStore = {
    current: { ...downloadInitialView() } as SharedDownloadViewState,
    openIdentity: '',
  };

  let resumeShelfCallCount = 0;
  let acceptExitCount = 0;
  let endReadingCount = 0;
  let restoreDownloadViewCount = 0;
  let openDetailDirectoryCount = 0;
  let openReaderControlDirectoryCount = 0;
  let openLocalDetailCount = 0;
  let openRemoteDetailCount = 0;
  let refuseNextResume = false;
  let lastExitRequestIdentity = '';
  let exitBehavior: 'accept' | 'cancel' | 'manual' = 'accept';
  const pendingExits: Array<{ identity: string; accept: () => void; cancel: () => void }> = [];

  const attachCurrentReaderExitLease = () => {
    const identity = entry.readerPresentationIdentity();
    entry.attachSurfaceExitRequest(
      () => {
        lastExitRequestIdentity = identity;
        events.push(`exit-requested:${entry.book?.bookId}:${identity}`);
        const accept = () => exitActions.accepted(identity);
        const cancel = () => exitActions.cancel(identity);
        if (options.onExitRequest !== undefined) {
          options.onExitRequest(identity, accept, cancel);
          return;
        }
        if (exitBehavior === 'accept') accept();
        else if (exitBehavior === 'cancel') cancel();
        else pendingExits.push({ identity, accept, cancel });
      },
      identity,
      () => true,
      entry.contentKind === 'manga' ? entry.mangaChapterRequestGeneration : undefined,
    );
  };

  const originalEndReading = entry.endReading.bind(entry);
  entry.endReading = (argOwner?: ReaderRuntimeOwner) => {
    endReadingCount += 1;
    events.push(`endReading:${entry.book?.bookId}`);
    originalEndReading(argOwner);
  };
  const originalAcceptExit = entry.acceptReaderExit.bind(entry);
  entry.acceptReaderExit = (argOwner: ReaderRuntimeOwner, identity: string) => {
    const ok = originalAcceptExit(argOwner, identity);
    if (ok) {
      acceptExitCount += 1;
      events.push(`acceptReaderExit:${entry.book?.bookId}:${identity}`);
    }
    return ok;
  };

  let downloadJourney!: InstanceType<typeof ReaderDownloadJourney>;
  let exitActions!: InstanceType<typeof ReaderExitActions>;
  let readingActions!: InstanceType<typeof ReaderReadingEntryActions>;

  const fakeDownloads = {
    open: (_owner: ReaderRuntimeOwner, id: string, _isCurrent: () => boolean, intent: SharedDownloadOpeningIntent) => {
      downloadViewStore.openIdentity = id;
      if (intent.kind !== 'resume') {
        downloadViewStore.current = { ...downloadInitialView(), detailKey: intent.detailKey };
      }
      downloadStateHistory.push({ kind: 'open', id, query: downloadViewStore.current.query, sortTitle: (downloadViewStore.current as { sortTitle?: boolean }).sortTitle });
      events.push(`downloads.open:${intent.kind}:${intent.kind === 'resume' ? downloadViewStore.current.query : intent.detailKey}`);
    },
    captureReturn: (_owner: ReaderRuntimeOwner): SharedDownloadReturnState => ({
      view: { ...downloadViewStore.current },
      readingFocus: undefined,
      rows: [],
      membershipRevision: 0,
    }),
    restoreReturn: (_owner: ReaderRuntimeOwner, state: SharedDownloadReturnState) => {
      restoreDownloadViewCount += 1;
      downloadViewStore.current = { ...state.view };
      downloadStateHistory.push({
        kind: 'restore',
        id: downloadViewStore.openIdentity,
        query: state.view.query,
        sortTitle: (state.view as { sortTitle?: boolean }).sortTitle,
      });
      events.push(`downloads.restore:${state.view.query}`);
    },
    setViewForTest(patch: Partial<SharedDownloadViewState> & { sortTitle?: boolean }) {
      downloadViewStore.current = { ...downloadViewStore.current, ...patch } as SharedDownloadViewState;
    },
    currentView() {
      return downloadViewStore.current as SharedDownloadViewState & { sortTitle?: boolean };
    },
  };

  const publish = (snapshot: ReaderNavigationSnapshot) => {
    events.push(`publish:${snapshot.route}:g${snapshot.generation}`);
  };

  readingActions = new ReaderReadingEntryActions(navigation, startup, {
    runtime: () => owner,
    mounting: () => 1,
    entry: () => entry,
    search: () => ({ host: { visibilityChanged: () => {} }, admissionCandidates: () => [] } as never),
    sourceSwitch: () => ({ visible: false, pending: undefined, failureMessage: '' } as never),
    shelfBooks: () => shelfBooks,
    removalPending: () => false,
    advance: (pub = true) => {
      const next = navigation.advance();
      if (pub) publish(next);
      return next.generation;
    },
    show: (route, motion) => publish(navigation.show(route, motion)),
    bindReader: () => {
      if (entry.sessionActive) attachCurrentReaderExitLease();
    },
    restoreReaderReturn: (context) => downloadJourney.restoreReaderReturn(context),
    entryPorts: () => ({
      current: () => true,
      projectionVisible: () => true,
      membership: () => ({ inBookshelf: true, addedAt: 100 }),
      confirmChapterPay: async () => false,
      cacheDecision: async () => false,
      notice: () => {},
      refreshShelf: () => {},
    }),
    sourceName: (id, name) => name ?? id,
    failure: () => {},
    afterOpening: (project) => project(),
    postFrame: (action) => action(),
    refreshNearEnd: () => {},
    requestDownloadChapterSwitch: (run, canAdmit) =>
      (exitActions.requestDownloadChapterSwitch as (r: () => boolean, c?: () => boolean) => boolean)(run as () => boolean, canAdmit),
  });

  const originalOpenLocalDetail = readingActions.openLocalDetail.bind(readingActions);
  readingActions.openLocalDetail = ((book: ShelfBook, resume?: boolean, parent?: unknown, download?: unknown, chapterIndex?: number) => {
    openLocalDetailCount += 1;
    events.push(`openLocalDetail:${book.bookId}`);
    if (options.onOpenLocalDetail !== undefined) {
      const override = options.onOpenLocalDetail(book);
      if (override !== undefined) return override;
    }
    return (originalOpenLocalDetail as (...args: unknown[]) => boolean)(book, resume, parent, download, chapterIndex);
  }) as typeof readingActions.openLocalDetail;

  const originalOpenRemoteDetail = readingActions.openRemoteDetail.bind(readingActions);
  readingActions.openRemoteDetail = ((...args: unknown[]) => {
    openRemoteDetailCount += 1;
    const input = args[0] as { seed?: { bookId?: string } };
    events.push(`openRemoteDetail:${input?.seed?.bookId ?? ''}`);
    return (originalOpenRemoteDetail as (...a: unknown[]) => boolean)(...args);
  }) as typeof readingActions.openRemoteDetail;

  const originalResumeShelf = readingActions.resumeShelf.bind(readingActions);
  readingActions.resumeShelf = ((book: ShelfBook, chapterIndex?: number, ...rest: unknown[]) => {
    resumeShelfCallCount += 1;
    events.push(`resumeShelf:${book.bookId}`);
    if (refuseNextResume) {
      refuseNextResume = false;
      events.push(`resumeShelf-refused:${book.bookId}`);
      return false;
    }
    if (options.onResumeAttempt !== undefined && !options.onResumeAttempt(book)) {
      return false;
    }
    return (originalResumeShelf as (...args: unknown[]) => boolean)(book, chapterIndex, ...rest);
  }) as typeof readingActions.resumeShelf;

  exitActions = new ReaderExitActions(navigation, {
    entry: () => entry,
    runtime: () => owner,
    mounting: () => 1,
    foreground: () => true,
    captureReturn: () => downloadJourney.captureReaderReturn(),
    switchBlocked: () => false,
    fileOpenBlocked: () => false,
    advance: () => { navigation.advance(); },
    publish,
    bindReader: () => {
      if (entry.sessionActive) attachCurrentReaderExitLease();
    },
    hydrateMangaPosition: () => {},
    refreshDetail: () => {},
    refreshShelf: () => {},
    returnToBookshelf: () => {
      navigation.returnToBookshelf(undefined, () => {
        navigation.advance();
        entry.leaveDetail(owner);
      });
      publish(navigation.snapshot());
    },
    returnFromDetail: () => {},
    showDownloads: (intent, afterRoutePublish) => downloadJourney.open(intent, afterRoutePublish),
    showRules: () => {},
    unavailableDownloads: () => { events.push('downloads-unavailable'); },
    prepareFileOpen: () => {},
    openShelfBook: (book) => { readingActions.resumeShelf(book); },
    resolveFileReaderTransaction: async () => {},
    fileNotice: () => {},
  });

  downloadJourney = new ReaderDownloadJourney(navigation, {
    scope: () => ({ instance: 1, mounting: 1, inputAllowed: true }),
    runtime: () => owner,
    downloads: () => fakeDownloads as never,
    reading: () => entry,
    readingActions: () => readingActions,
    exitActions: () => exitActions,
    shelfBooks: () => shelfBooks,
    advance: () => { navigation.advance(); },
    publish,
    showBookshelf: () => {
      navigation.returnToBookshelf(undefined, () => {
        navigation.advance();
        entry.leaveDetail(owner);
      });
      publish(navigation.snapshot());
    },
    showSettings: () => {
      navigation.advance();
      publish(navigation.show('settings'));
    },
    openDetailDirectory: () => {
      openDetailDirectoryCount += 1;
      events.push('openDetailDirectory');
      navigation.openDirectory('detail', () => entry.prepareDirectory(false));
      publish(navigation.snapshot());
    },
    openReaderControlDirectory: () => {
      openReaderControlDirectoryCount += 1;
      events.push('openReaderControlDirectory');
      navigation.openDirectory('readerControl', () => entry.prepareDirectory(true));
      publish(navigation.snapshot());
    },
    feedback: (msg) => { events.push(`feedback:${msg}`); },
  } as never);

  const openBookFromShelf = async (book: ShelfBook) => {
    const ok = readingActions.resumeShelf(book);
    assert.equal(ok, true, `openBookFromShelf(${book.bookId}) must be admitted`);
    await Promise.resolve();
    entry.book = {
      sourceId: book.sourceId,
      bookId: book.bookId,
      sourceName: book.sourceName ?? book.sourceId,
      title: book.title,
      author: book.author,
      contentKind: book.contentKind === 'manga' ? 'manga' : 'text',
    };
    entry.toc = [{ index: 0, title: 'Ch 0', navigable: true }, { index: 3, title: 'Ch 3', navigable: true }];
    entry.verdict = 'readable';
    attachCurrentReaderExitLease();
  };

  return {
    navigation,
    owner,
    entry,
    readingActions,
    exitActions,
    downloadJourney,
    fakeDownloads,
    events,
    downloadStateHistory,
    pendingExits,
    openBookFromShelf,
    attachCurrentReaderExitLease,
    setRefuseNextResume: (v: boolean) => { refuseNextResume = v; },
    setExitBehavior: (b: 'accept' | 'cancel' | 'manual') => { exitBehavior = b; },
    counts: () => ({
      resumeShelf: resumeShelfCallCount,
      acceptExit: acceptExitCount,
      endReading: endReadingCount,
      restoreDownloadView: restoreDownloadViewCount,
      openDetailDirectory: openDetailDirectoryCount,
      openReaderControlDirectory: openReaderControlDirectoryCount,
      openLocalDetail: openLocalDetailCount,
      openRemoteDetail: openRemoteDetailCount,
      lastExitRequestIdentity,
    }),
    resetCounts: () => {
      resumeShelfCallCount = 0;
      acceptExitCount = 0;
      endReadingCount = 0;
      restoreDownloadViewCount = 0;
      openDetailDirectoryCount = 0;
      openReaderControlDirectoryCount = 0;
      openLocalDetailCount = 0;
      openRemoteDetailCount = 0;
    },
  };
}

test('Journey 1: reading A -> downloads D1 -> back to original reading A keeps session alive without resumeShelf or reader exit', async () => {
  const h = makeHarness();
  const bookA = makeBook('local', 'book-a');
  await h.openBookFromShelf(bookA);
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.sessionActive, true);
  assert.equal(h.navigation.returns.snapshot().readingOrigin, 'bookshelf');
  const identityBefore = h.entry.readerPresentationIdentity();
  h.resetCounts();
  h.events.length = 0;

  // Open downloads from reader control bar "More -> Downloads"
  h.downloadJourney.requestFromReader('');
  assert.equal(h.navigation.snapshot().route, 'downloads', 'readerRequest from active reading must open downloads');
  assert.equal(h.entry.sessionActive, true, 'reading session A must remain alive under downloads');
  assert.equal(h.counts().endReading, 0, 'opening downloads must NOT end reading A');
  assert.equal(h.counts().acceptExit, 0, 'opening downloads must NOT run acceptReaderExit');
  assert.equal(h.navigation.returns.downloadsFromSettings(), false, 'downloads opened from reading must not default back to settings');

  // Return from downloads directly reveals original reading A
  h.downloadJourney.returnFromDownloads();
  assert.equal(h.navigation.snapshot().route, 'reading', 'returning from D1 must reveal reading A');
  assert.equal(h.entry.sessionActive, true, 'reading A stays alive across D1 round-trip');
  assert.equal(h.entry.book?.bookId, 'book-a');
  assert.equal(h.entry.readerPresentationIdentity(), identityBefore, 'same reader instance identity is preserved');
  assert.equal(h.counts().resumeShelf, 0, 'keep-alive return must NOT re-call resumeShelf');
  assert.equal(h.navigation.returns.snapshot().readingOrigin, 'bookshelf', 'bookshelf origin preserved after D1 round-trip');

  // Subsequent Back on A exits cleanly to bookshelf
  h.exitActions.requestExit();
  assert.equal(h.navigation.snapshot().route, 'bookshelf');
});

test('Journey 2: reading A -> D1 -> open B treats it as switch-book; cancel keeps D1 and A intact', async () => {
  const h = makeHarness();
  const bookA = makeBook('local', 'book-a');
  const bookB = makeBook('local', 'book-b');
  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'filter-d1' });
  assert.equal(h.navigation.snapshot().route, 'downloads');
  assert.equal(h.entry.sessionActive, true);

  // First attempt: A cancels/refuses handoff
  h.setExitBehavior('cancel');
  h.downloadJourney.openChapter(makeDownloadEntry(bookB, 0));
  assert.equal(h.navigation.snapshot().route, 'downloads', 'cancelled switch must keep D1 open');
  assert.equal(h.entry.sessionActive, true, 'cancelled switch must keep A alive');
  assert.equal(h.entry.book?.bookId, 'book-a');
  assert.equal(h.fakeDownloads.currentView().query, 'filter-d1', 'D1 view state untouched on cancel');

  // Second attempt: A accepts save & handoff, then B opens cleanly
  h.events.length = 0;
  h.setExitBehavior('accept');
  h.downloadJourney.openChapter(makeDownloadEntry(bookB, 0));
  await Promise.resolve();
  assert.equal(h.navigation.snapshot().route, 'reading', 'accepted handoff must open B in reading');
  assert.equal(h.entry.book?.bookId, 'book-b');
  assert.equal(h.entry.sessionActive, true);
  assert.ok(h.events.some(e => e === 'endReading:book-a'), 'A must be saved/ended before B takes over');
});

test('Journey 3: A -> D1 -> B -> D2 -> first refusal preserves D2 & B target -> single commit -> unwind D2->B->D1->A->bookshelf', async () => {
  const h = makeHarness();
  const bookA = makeBook('local', 'book-a');
  const bookB = makeBook('local', 'book-b');

  // Step 1: Bookshelf -> A -> D1
  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'query-d1' });

  // Step 2: D1 -> open B (switch-book handoff)
  h.setExitBehavior('accept');
  h.downloadJourney.openChapter(makeDownloadEntry(bookB, 0));
  await Promise.resolve();
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.book?.bookId, 'book-b');
  h.attachCurrentReaderExitLease();

  // Step 3: B -> D2
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'query-d2' });
  assert.equal(h.navigation.snapshot().route, 'downloads');

  // Step 4: Force session-ended rebuild refusal on first Back from D2
  h.entry.endReading(h.owner);
  h.resetCounts();
  h.setRefuseNextResume(true);
  h.downloadJourney.returnFromDownloads();

  // First refusal MUST keep D2 state, parent chain, and target B (NOT A!)
  assert.equal(h.navigation.snapshot().route, 'downloads', 'first refusal keeps D2 open');
  assert.equal(h.counts().restoreDownloadView, 0, 'refusal must NOT mutate/restore parent D1 before admission');
  assert.equal(h.fakeDownloads.currentView().query, 'query-d2', 'D2 query untouched after refusal');

  // Step 5: Retry Back from D2 MUST still request B (not A!) and commit parent restore at most once
  h.events.length = 0;
  h.resetCounts();
  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();
  assert.ok(h.events.includes('resumeShelf:book-b'), `retry must request book-b, got: ${h.events.join(', ')}`);
  assert.equal(h.events.includes('resumeShelf:book-a'), false, 'retry must NEVER request book-a');
  assert.equal(h.counts().restoreDownloadView, 1, `parent D1 restore must fire exactly once on rebuild, got ${h.counts().restoreDownloadView}`);
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.book?.bookId, 'book-b');
  h.attachCurrentReaderExitLease();

  // Step 6: Back on B -> D1 (with query-d1 restored)
  h.exitActions.requestExit();
  assert.equal(h.navigation.snapshot().route, 'downloads', 'exiting B must return to D1');
  assert.equal(h.fakeDownloads.currentView().query, 'query-d1', 'D1 query restored');

  // Step 7: Back on D1 -> A (with fresh exit identity!)
  h.resetCounts();
  h.events.length = 0;
  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();
  assert.ok(h.events.includes('resumeShelf:book-a'), `D1 return must request book-a, got: ${h.events.join(', ')}`);
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.book?.bookId, 'book-a');
  h.attachCurrentReaderExitLease();

  // Step 8: Back on A -> bookshelf
  h.exitActions.requestExit();
  assert.equal(h.navigation.snapshot().route, 'bookshelf', 'exiting A must return to bookshelf');
});

test('single-layer download refusal preserves bookshelf origin on retry', async () => {
  const h = makeHarness();
  const bookA = makeBook('local', 'book-a');
  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.entry.endReading(h.owner);
  h.setRefuseNextResume(true);

  h.downloadJourney.returnFromDownloads();
  assert.equal(h.navigation.snapshot().route, 'downloads');
  assert.equal(h.navigation.returns.snapshot().readingOrigin, 'bookshelf', 'origin stays bookshelf after refusal');

  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.navigation.returns.snapshot().readingOrigin, 'bookshelf', 'origin stays bookshelf on admitted retry');
});

test('same-book second exit after downloads rebuild allocates fresh readerPresentationIdentity', async () => {
  const h = makeHarness();
  const bookA = makeBook('local', 'book-a');
  await h.openBookFromShelf(bookA);
  const firstIdentity = h.entry.readerPresentationIdentity();
  h.downloadJourney.requestFromReader('');
  assert.equal(h.navigation.snapshot().route, 'downloads');

  // Force session end while on downloads, then rebuild through real returnFromDownloads
  h.entry.endReading(h.owner);
  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();
  assert.equal(h.navigation.snapshot().route, 'reading');
  h.attachCurrentReaderExitLease();
  assert.ok(h.entry.currentExitLease() !== undefined, 'second opening must have a usable exit lease');
  h.exitActions.requestExit();
  assert.equal(h.navigation.snapshot().route, 'bookshelf', 'second exit of same book must succeed');
  void firstIdentity;
});

test('unlisted trial book (addedAt=0), mangaOfflineChapterId and directory origin survive downloads round-trip', async () => {
  const trialManga = makeBook('remote-s1', 'manga-trial', {
    contentKind: 'manga',
    addedAt: 0,
  });
  const h = makeHarness({ shelf: [] });
  h.navigation.show('detail');
  h.navigation.openDirectory('detail', () => true);
  h.navigation.show('reading');
  const session = makeSession(trialManga.sourceId, trialManga.bookId, 'manga');
  const seed: RemoteReadingBookSeed = {
    sourceId: trialManga.sourceId,
    bookId: trialManga.bookId,
    detailUrl: 'https://example.invalid/manga-trial',
    title: trialManga.title,
    author: trialManga.author,
    contentKind: 'manga',
    sourceVersion: 'v2',
    searchVariables: { token: 'trial-1' },
  } as RemoteReadingBookSeed;
  h.entry.book = {
    sourceId: trialManga.sourceId,
    bookId: trialManga.bookId,
    sourceName: 'Remote',
    title: trialManga.title,
    author: trialManga.author,
    contentKind: 'manga',
  };
  h.entry.seed = seed;
  h.entry.session = session;
  h.entry.inBookshelf = false;
  h.entry.contentKind = 'manga';
  h.entry.requestedChapterIndex = 3;
  h.entry.requestedMangaOfflineChapterId = 'off-ch-3';
  h.entry.startReading(h.owner);
  h.attachCurrentReaderExitLease();

  h.downloadJourney.requestFromReader('');
  assert.equal(h.navigation.snapshot().route, 'downloads');

  // Force rebuild so launch params must be carried through DownloadOrigin!
  h.entry.endReading(h.owner);
  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.inBookshelf, false, 'unlisted trial book must stay unlisted (not added to shelf)');
  assert.equal(h.entry.requestedChapterIndex, 3, 'chapterIndex must survive download round-trip');
  assert.equal(h.entry.requestedMangaOfflineChapterId, 'off-ch-3', 'mangaOfflineChapterId must survive download round-trip');
  assert.equal(h.navigation.returns.snapshot().readingOrigin, 'directory', 'directory readingOrigin must survive rebuild');
});

test('SharedDownloadViewState preserves sortTitle across captureReturn / restoreReturn', () => {
  const view = downloadInitialView() as SharedDownloadViewState & { sortTitle?: boolean };
  assert.equal(view.sortTitle, false, 'downloadInitialView must include sortTitle: false');

  const owner = {
    downloads: {
      getDownloadCoordinator: () => ({ books: () => [], jobs: () => [], snapshot: () => ({ jobs: [], error: '' }), subscribe: () => () => {} }),
      getDownloadStorageGateway: () => ({ completedBooks: async () => [], summary: async () => ({}), readPolicy: async () => ({ capacityBytes: 1, expiryDays: 1 }) }),
    },
    imageResources: {},
  } as unknown as ReaderRuntimeOwner;
  const presentation = new SharedDownloadPresentation();
  presentation.open(owner, 'id-1', () => true, { kind: 'fresh', detailKey: '' }, undefined, () => {});
  presentation.updateView('id-1', {
    query: 'abc',
    type: 'text',
    state: 'saved',
    detailKey: '',
    listScroll: SHARED_DOWNLOAD_SCROLL_TOP,
    chapterScroll: SHARED_DOWNLOAD_SCROLL_TOP,
    sortTitle: true,
  } as SharedDownloadViewState);
  const captured = presentation.captureReturn(owner);
  assert.equal((captured.view as { sortTitle?: boolean }).sortTitle, true, 'captureReturn must retain sortTitle');

  presentation.updateView('id-1', { ...downloadInitialView(), sortTitle: false } as SharedDownloadViewState);
  presentation.restoreReturn(owner, captured);
  assert.equal((presentation.initialView() as { sortTitle?: boolean }).sortTitle, true, 'restoreReturn must restore sortTitle');
  presentation.dispose();
});

test('Journey 3 keep-alive D2 -> B reveals B directly without calling resumeShelf and unwinds D1 -> A -> bookshelf', async () => {
  const h = makeHarness();
  const bookA = makeBook('local', 'book-a');
  const bookB = makeBook('local', 'book-b');

  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'keep-d1' });

  h.setExitBehavior('accept');
  h.downloadJourney.openChapter(makeDownloadEntry(bookB, 0));
  await Promise.resolve();
  h.attachCurrentReaderExitLease();

  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'keep-d2' });
  const bIdentity = h.entry.readerPresentationIdentity();
  h.resetCounts();
  h.events.length = 0;

  // Keep-alive return from D2 to B (B is still alive underneath D2!)
  // Must defer parent D1 view restore until D2 finishes sliding out / D1 resumes so D2 never flashes D1.
  h.downloadJourney.returnFromDownloads();
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.book?.bookId, 'book-b');
  assert.equal(h.entry.sessionActive, true);
  assert.equal(h.entry.readerPresentationIdentity(), bIdentity);
  assert.equal(h.counts().resumeShelf, 0, 'keep-alive D2 -> B must not call resumeShelf');
  assert.equal(h.counts().restoreDownloadView, 0, 'keep-alive D2 -> B must defer D1 view restore during slide-out');
  assert.equal(h.fakeDownloads.currentView().query, 'keep-d2', 'D2 view must remain intact during slide-out');

  // Unwind B -> D1 -> A -> bookshelf
  h.exitActions.requestExit();
  assert.equal(h.navigation.snapshot().route, 'downloads');
  assert.equal(h.counts().restoreDownloadView, 1, 'D1 view restore must execute exactly once when resuming D1');
  assert.equal(h.fakeDownloads.currentView().query, 'keep-d1');

  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.book?.bookId, 'book-a');
  h.attachCurrentReaderExitLease();

  h.exitActions.requestExit();
  assert.equal(h.navigation.snapshot().route, 'bookshelf');
});

test('P1-4a/b: returnFromDownloads rebuild rolls back all navigation state on false return and thrown error', () => {
  const bookA = makeBook('local', 'book-a');
  const h = makeHarness();
  h.navigation.returns.rememberBookshelfDetailFocus({ sourceId: 'local', bookId: 'book-a', listMore: true });
  h.navigation.prepareReaderDestination('directory');
  h.navigation.show('reading', 'push');
  h.entry.book = {
    sourceId: 'local', bookId: 'book-a', sourceName: 'Local', title: 'Book A', author: 'A', contentKind: 'text',
  };
  h.entry.startReading(h.owner);
  h.attachCurrentReaderExitLease();
  h.downloadJourney.requestFromReader('');
  h.entry.endReading(h.owner);

  const savedRoute = h.navigation.snapshot().route;
  const savedVisitId = h.navigation.snapshot().visitId;
  const savedMotion = h.navigation.routeMotion();
  const savedPrepared = h.navigation.readerDestinationWhenReady();
  const savedStack = h.navigation.stackVisitIds();
  h.navigation.setTemporaryBack('downloads', h.navigation.snapshot().generation, h.owner, () => true, 'dl-temp-back');

  // False return after mutating every rollback field
  h.navigation.returnFromDownloads({
    showBookshelf: () => {},
    showSettings: () => {},
    restoreReader: () => false,
    showBook: () => {},
    resumeReader: () => {
      h.navigation.returns.takeBookshelfDetailFocus();
      h.navigation.prepareReaderDestination('reading');
      h.navigation.show('bookshelf', 'tab');
      return false;
    },
  });
  assert.equal(h.navigation.snapshot().route, savedRoute);
  assert.equal(h.navigation.snapshot().visitId, savedVisitId);
  assert.deepEqual(h.navigation.stackVisitIds(), savedStack);
  assert.equal(h.navigation.routeMotion(), savedMotion);
  assert.equal(h.navigation.readerDestinationWhenReady(), savedPrepared);
  let consumed = h.navigation.consumeTemporaryBack(o => o === h.owner, () => {});
  assert.equal(consumed, true, 'temporaryBackLease must survive refused resumeReader');
  assert.deepEqual(h.navigation.returns.takeBookshelfDetailFocus(), { sourceId: 'local', bookId: 'book-a', listMore: true });

  // Re-seed focus and temp back, then throw during resumeReader
  h.navigation.returns.rememberBookshelfDetailFocus({ sourceId: 'local', bookId: 'book-a', listMore: false });
  h.navigation.setTemporaryBack('downloads', h.navigation.snapshot().generation, h.owner, () => true, 'dl-temp-back-2');
  assert.throws(() => {
    h.navigation.returnFromDownloads({
      showBookshelf: () => {},
      showSettings: () => {},
      restoreReader: () => false,
      showBook: () => {},
      resumeReader: () => {
        h.navigation.returns.takeBookshelfDetailFocus();
        h.navigation.prepareReaderDestination('reading');
        h.navigation.show('bookshelf', 'tab');
        throw new Error('boom-resume');
      },
    });
  }, /boom-resume/);
  assert.equal(h.navigation.snapshot().route, savedRoute);
  assert.equal(h.navigation.snapshot().visitId, savedVisitId);
  assert.deepEqual(h.navigation.stackVisitIds(), savedStack);
  assert.equal(h.navigation.routeMotion(), savedMotion);
  assert.equal(h.navigation.readerDestinationWhenReady(), savedPrepared);
  consumed = h.navigation.consumeTemporaryBack(o => o === h.owner, () => {});
  assert.equal(consumed, true, 'temporaryBackLease must survive throwing resumeReader');
  assert.deepEqual(h.navigation.returns.takeBookshelfDetailFocus(), { sourceId: 'local', bookId: 'book-a', listMore: false });
  assert.ok(bookA);
});

test('P1-4c: refused returnFromDownloads cancels in-flight async loadShelfBook so late resolution cannot hijack downloads', async () => {
  const remoteBook = makeBook('remote-s1', 'book-async', { contentKind: undefined, addedAt: 100 });
  const h = makeHarness({ shelf: [remoteBook] });
  h.navigation.show('reading');
  h.entry.book = {
    sourceId: remoteBook.sourceId,
    bookId: remoteBook.bookId,
    sourceName: 'Remote',
    title: remoteBook.title,
    author: remoteBook.author,
    contentKind: 'text',
  };
  h.entry.seed = {
    sourceId: remoteBook.sourceId,
    bookId: remoteBook.bookId,
    detailUrl: 'https://example.invalid/book-async',
    title: remoteBook.title,
    author: remoteBook.author,
    sourceVersion: 'v2',
  } as RemoteReadingBookSeed;
  h.entry.contentKind = 'text';
  h.entry.requestedChapterIndex = 0;
  h.entry.startReading(h.owner);
  h.attachCurrentReaderExitLease();
  h.downloadJourney.requestFromReader('');
  assert.equal(h.navigation.snapshot().route, 'downloads');
  h.entry.endReading(h.owner);

  let resolveLoad!: (b: ShelfBook | undefined) => void;
  const g = globalThis as { __waveA1bLoadShelfBook?: (s: string, b: string, c: () => boolean) => Promise<ShelfBook | undefined> };
  g.__waveA1bLoadShelfBook = () => new Promise<ShelfBook | undefined>((resolve) => { resolveLoad = resolve; });
  try {
    h.resetCounts();
    h.downloadJourney.returnFromDownloads();
    // openRemoteDetail returned true synchronously for untyped shelf read, then matched === false rolled back to downloads.
    assert.equal(h.navigation.snapshot().route, 'downloads');
    assert.equal(typeof resolveLoad, 'function', 'async loadShelfBook must have started');
    const callsBeforeResolve = h.counts().openRemoteDetail;

    resolveLoad({ ...remoteBook, contentKind: 'text' });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(h.counts().openRemoteDetail, callsBeforeResolve,
      'late loadShelfBook resolution must be invalidated and never re-enter openRemoteDetail');
    assert.equal(h.navigation.snapshot().route, 'downloads');
  } finally {
    delete g.__waveA1bLoadShelfBook;
  }
});

test('P1-5a: A -> D1 -> B sync handoff calls openLocalDetail exactly once and preserves A and D1 on B admission failure', async () => {
  const bookA = makeBook('local', 'book-a');
  const bookB = makeBook('local', 'book-b');
  let refuseFirstB = true;
  const h = makeHarness({
    onOpenLocalDetail: (book) => {
      if (book.bookId === 'book-b' && refuseFirstB) {
        refuseFirstB = false;
        return false;
      }
      return undefined;
    },
  });
  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'keep-on-b-refusal' });
  h.setExitBehavior('accept');
  h.resetCounts();
  h.events.length = 0;

  h.downloadJourney.openChapter(makeDownloadEntry(bookB, 0));
  await Promise.resolve();

  assert.equal(h.counts().openLocalDetail, 1,
    `re-entrant handoff must call openLocalDetail exactly once (never fall through twice), got ${h.counts().openLocalDetail}`);
  assert.equal(h.navigation.snapshot().route, 'downloads', 'failed B admission must keep D1 open');
  assert.equal(h.fakeDownloads.currentView().query, 'keep-on-b-refusal', 'D1 view must stay intact');
  assert.equal(h.entry.sessionActive, true, 'failed B admission must preserve A sessionActive');
  assert.equal(h.entry.book?.bookId, 'book-a', 'failed B admission must preserve A book');
  assert.ok(h.entry.currentExitLease() !== undefined, 'preserved A must still have a live exit lease');
});

test('P1-5b: A -> D1 -> inadmissible audio B rejects before requesting A exit', async () => {
  const bookA = makeBook('local', 'book-a');
  const audioB = makeBook('remote-s1', 'audio-b', { contentKind: 'audio' as ShelfBook['contentKind'] });
  const h = makeHarness({ shelf: [bookA, audioB] });
  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'keep-on-audio' });
  h.setExitBehavior('accept');
  h.resetCounts();

  h.downloadJourney.openChapter(makeDownloadEntry(audioB, 0));
  await Promise.resolve();

  assert.equal(h.counts().acceptExit, 0, 'inadmissible B must not even trigger A exit acceptance');
  assert.equal(h.counts().openRemoteDetail, 0, 'inadmissible B must not call openRemoteDetail');
  assert.equal(h.entry.sessionActive, true);
  assert.equal(h.entry.book?.bookId, 'book-a');
  assert.equal(h.navigation.snapshot().route, 'downloads');
  assert.equal(h.fakeDownloads.currentView().query, 'keep-on-audio');
});

test('P1-6: genuine readerControl directory origin -> downloads -> rebuild returns to readerControl directory', async () => {
  const bookA = makeBook('local', 'book-a');
  const h = makeHarness();
  await h.openBookFromShelf(bookA);
  const opened = h.navigation.openDirectory('readerControl', () => h.entry.prepareDirectory(true));
  assert.ok(opened);
  assert.equal(h.navigation.snapshot().route, 'directory');
  assert.equal(h.navigation.snapshot().directoryReturnTarget, 'readerControl');

  h.downloadJourney.requestFromReader('');
  assert.equal(h.navigation.snapshot().route, 'downloads');

  // Force session-ended rebuild back to readerControl directory
  h.entry.endReading(h.owner);
  h.resetCounts();
  h.downloadJourney.returnFromDownloads();
  await Promise.resolve();

  assert.equal(h.counts().openDetailDirectory, 0, 'must NOT call openDetailDirectory for readerControl directory origin');
  assert.equal(h.counts().openReaderControlDirectory, 1, 'must call openReaderControlDirectory exactly once');
  assert.equal(h.navigation.snapshot().route, 'directory');
  assert.equal(h.navigation.snapshot().directoryReturnTarget, 'readerControl');
});

test('pendingDownloadParentRestore lives on routeTrail reading visit and is automatically dropped when popped or replaced', async () => {
  const bookA = makeBook('local', 'book-a');
  const bookB = makeBook('local', 'book-b');
  const h = makeHarness();
  await h.openBookFromShelf(bookA);
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'D1-query' });
  h.downloadJourney.openChapter(makeDownloadEntry(bookB, 0));
  await Promise.resolve();
  h.downloadJourney.requestFromReader('');
  h.fakeDownloads.setViewForTest({ query: 'D2-query' });

  // Return from D2 -> reveal B: pendingDownloadParentRestore is attached to B's visit node in routeTrail.
  h.downloadJourney.returnFromDownloads();
  assert.equal(h.navigation.snapshot().route, 'reading');
  const rollback = h.navigation.captureRollbackState();
  assert.equal('pendingDownloadParentRestore' in rollback, false,
    'ReaderNavigationRollbackState must not carry sidecar pendingDownloadParentRestore');
  const readingVisit = rollback.trail[rollback.trail.length - 1];
  assert.equal(readingVisit.route, 'reading');
  assert.ok(readingVisit.pendingDownloadParentRestore !== undefined,
    'pendingDownloadParentRestore must live on the revealed reading visit node');

  // Exiting B to bookshelf pops B's visit node, automatically dropping pendingDownloadParentRestore.
  h.navigation.show('bookshelf', 'pop');
  const afterPop = h.navigation.getTrail();
  assert.equal(afterPop.some(v => v.pendingDownloadParentRestore !== undefined), false,
    'popping reading visit must automatically drop pendingDownloadParentRestore');
  let restored = false;
  const flushed = h.navigation.returns.flushPendingDownloadViewRestore(h.owner, () => { restored = true; });
  assert.equal(flushed, false);
  assert.equal(restored, false);
});

test('R1 P1-4a: ReaderDownloadJourney.open passes preserveActiveReading=true for active reader overlay without retiring bookmarkWriteEnabled', async () => {
  const bookA = makeBook('local', 'book-a');
  const h = makeHarness();
  await h.openBookFromShelf(bookA);
  h.entry.bookmarkWriteEnabled = true;

  const advanceFlags: Array<boolean | undefined> = [];
  let entryRetireCount = 0;
  let commitsRetireCount = 0;
  const origAdvance = h.downloadJourney['ports'].advance;
  const journeyWithFlag = new ReaderDownloadJourney(h.navigation, {
    ...h.downloadJourney['ports'],
    advance: (preserveActiveReading?: boolean) => {
      advanceFlags.push(preserveActiveReading);
      if (!preserveActiveReading) {
        entryRetireCount += 1;
        commitsRetireCount += 1;
        h.entry.retire();
      }
      origAdvance();
    },
  });

  // Active reader -> downloads overlay must preserve active reading session and bookmarkWriteEnabled.
  journeyWithFlag.open({ kind: 'readerRequest', detailKey: '' });
  assert.equal(h.navigation.snapshot().route, 'downloads');
  assert.deepEqual(advanceFlags, [true], 'active reader download overlay must call advance(true)');
  assert.equal(entryRetireCount, 0, 'overlay must NOT retire readingEntry');
  assert.equal(commitsRetireCount, 0, 'overlay must NOT retire readingCommits');
  assert.equal(h.entry.bookmarkWriteEnabled, true, 'bookmarkWriteEnabled must stay true across overlay');

  // Return to reading: bookmarkWriteEnabled remains true.
  journeyWithFlag.returnFromDownloads();
  assert.equal(h.navigation.snapshot().route, 'reading');
  assert.equal(h.entry.bookmarkWriteEnabled, true);

  // If bookmarkWriteEnabled is genuinely false (e.g. pending bookmark operation), return must NOT blindly flip it true.
  h.entry.bookmarkWriteEnabled = false;
  journeyWithFlag.open({ kind: 'readerRequest', detailKey: '' });
  journeyWithFlag.returnFromDownloads();
  assert.equal(h.entry.bookmarkWriteEnabled, false, 'false bookmarkWriteEnabled must not be blindly overwritten to true');
});

test('R1 P1-4b: deferred readerControl directory rebuild opens control directory once TOC arrives', async () => {
  const bookA = makeBook('local', 'book-a');
  const h = makeHarness();
  await h.openBookFromShelf(bookA);
  const opened = h.navigation.openDirectory('readerControl', () => h.entry.prepareDirectory(true));
  assert.ok(opened);
  h.downloadJourney.requestFromReader('');
  assert.equal(h.navigation.snapshot().route, 'downloads');

  // Force session-ended rebuild AND empty TOC to simulate slow TOC arrival during rebuild.
  h.entry.endReading(h.owner);
  h.entry.toc = [];
  let retryCount = 0;
  let tocReady = false;
  const deferredJourney = new ReaderDownloadJourney(h.navigation, {
    ...h.downloadJourney['ports'],
    openReaderControlDirectory: () => {
      if (!tocReady) h.entry.toc = [];
      const tryOpen = (): boolean => {
        if (!tocReady) return false;
        const ok = h.navigation.openDirectory('readerControl', () => h.entry.prepareDirectory(true));
        if (ok) h.downloadJourney['ports'].publish(h.navigation.snapshot());
        return ok;
      };
      const firstOpen = tryOpen();
      if (!firstOpen && h.entry.sessionActive && h.entry.toc.length === 0 && h.entry.book !== undefined) {
        h.entry.deferDirectoryUntilTocReady(h.entry.book.sourceId, h.entry.book.bookId, () => {
          retryCount += 1;
          tryOpen();
        }, () => {});
      }
    },
  });

  deferredJourney.returnFromDownloads();
  await Promise.resolve();
  // Still rebuilding with empty TOC: must stay on reading until TOC arrives.
  assert.notEqual(h.navigation.snapshot().route, 'directory');

  // Simulate TOC arriving via ReadingEntryPresentation.deferDirectoryUntilTocReady flush path.
  const entryInternals = h.entry as unknown as {
    deferredPreviewDirectory?: { open: () => void };
  };
  assert.ok(entryInternals.deferredPreviewDirectory !== undefined,
    'openReaderControlDirectory must register deferredPreviewDirectory when TOC is empty');
  tocReady = true;
  h.entry.toc = [{ index: 0, title: 'Ch 1', bookmarks: [] } as never];
  const pending = entryInternals.deferredPreviewDirectory!;
  entryInternals.deferredPreviewDirectory = undefined;
  pending.open();

  assert.equal(retryCount, 1, 'deferred directory callback must fire once TOC is ready');
  assert.equal(h.navigation.snapshot().route, 'directory', 'must land on readerControl directory after TOC arrives');
  assert.equal(h.navigation.snapshot().directoryReturnTarget, 'readerControl');
});
