import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReaderTransientToastState } from '../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkUI': 'export class FrameCallback {}',
    '@kit.BasicServicesKit': `${STRICT_BASIC_SERVICES_DEVICE_STUB}
      export const pasteboard = new Proxy({}, {
        get() { throw new Error('Bookshelf catalog and desktop shortcut cases do not use the system clipboard'); }
      });`,
  },
  suffixes: {
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
    '/ReaderNavigation': 'export interface BookshelfDetailReturnFocus {}',
    '/ReaderKnockShareHost': 'export class ReaderKnockShareHost { static setPayload() {} }',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/BundledBookSourceSupply': `import { createHash } from 'node:crypto';
      export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`,
    '/AppRouteOverlayDialogs': 'export {}',
    '/AppRouteReadingPortBuilders': 'export {}',
    '/ReaderDownloadJourney': 'export class ReaderDownloadJourney {}',
    '/ReaderExitActions': 'export class ReaderExitActions {}',
    '/ReaderLibraryAcquisitionBinding': 'export class ReaderLibraryAcquisitionBinding {}',
    '/ReaderLibraryJourney': 'export class ReaderLibraryJourney {}',
    '/ReaderReadingEntryActions': 'export class ReaderReadingEntryActions {}',
    '/ReaderSettingsJourney': 'export class ReaderSettingsJourney {}',
    '/ReaderSourceJourney': 'export class ReaderSourceJourney {}',
    '/SettingsScenes': 'export {}',
  },
});

const {
  BookshelfCatalogOwner,
  bookshelfLibraryClock,
  sameBookshelfFilter,
} = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
const { BookshelfCatalogFeedbackProjection } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfCatalogFeedback.ts');
const { BookshelfReadPresentation } =
  await import('../../entry/src/main/ets/features/bookshelf/presentation/BookshelfPresentations.ets');
const { buildShelfReadPorts } =
  await import('../../entry/src/main/ets/app/composition/AppRouteLibraryPortBuilders.ets');
const { ReaderAppShortcutHost } =
  await import('../../entry/src/main/ets/app/composition/ReaderAppShortcutHost.ts');
const { ReaderNativeLaunchBridge } =
  await import('../../entry/src/main/ets/app/composition/ReaderNativeLaunchBridge.ts');
const {
  READER_TRANSIENT_TOAST_STORAGE_KEY,
  ReaderTransientFeedback,
} = await import('../../entry/src/main/ets/ui/feedback/ReaderTransientFeedback.ts');
const { readerForegroundWork } =
  await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
const { flushRegisteredLibraryCaches, clearLibraryActivationCacheResets } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

test('N04 delivers a staged desktop continue-reading shortcut after the first shelf projection', async (t) => {
  const harness = createCatalogHarness();
  const shelf = new ReaderNativeLaunchBridge();
  t.after(() => { shelf.dispose(); ReaderAppShortcutHost.clear(); harness.cleanup(); });
  const scene = { owner: { __current: true } as never, instance: 1, mounting: 1, navigation: 1, route: 'bookshelf' };
  const opened: string[] = [];
  const authoritativeBook = makeBook('local', 'continue-book');
  const read = new BookshelfReadPresentation(buildShelfReadPorts({
    bookshelfProjectionScene: () => scene,
    librarySearch: { host: { sources: () => [], updateShelf: () => {} } } as never,
    sourceJourney: { snapshot: () => ({ sources: [], tools: { sources: [] } }) } as never,
    libraryJourney: () => ({ acceptShelfState() {} }) as never,
    dispatchNativeLaunch: () => shelf.dispatchPending(launchPort),
    traceStartupStage: () => {},
    beginStartupStage: () => 0,
    endStartupStage: () => {},
  }));
  const launchPort = {
    canDispatch: () => true,
    shelfReady: () => read.snapshot.value !== undefined,
    shelfBooks: () => read.snapshot.books,
    continueReadingBook: () => read.snapshot.continueReading,
    loadShelfBook: async () => undefined,
    openSearch: () => true,
    openImport: () => true,
    openShelfBook: (book: { bookId: string }) => { opened.push(book.bookId); return true; },
    openRemoteContinuation: () => true,
  };
  ReaderAppShortcutHost.receive({ parameters: { readerShortcutAction: 'continueReading' } } as never);
  shelf.mount(launchPort);
  assert.equal(ReaderAppShortcutHost.peek(), 'continueReading');
  assert.deepEqual(opened, []);

  const state = { kind: 'populated' as const,
    shelf: makeShelf([makeBook('local', 'first-page-book')], 'all/1') as never,
    continueReading: authoritativeBook as never };
  read.accept(state);
  read.accept(state);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(opened, ['continue-book']);
  assert.equal(ReaderAppShortcutHost.peek(), undefined);
});

type CatalogSnapshot = ReturnType<InstanceType<typeof BookshelfCatalogOwner>['snapshot']>;
type CatalogBinding = Parameters<InstanceType<typeof BookshelfCatalogOwner>['attach']>[0];
type ShelfState = {
  books: Array<{
    sourceId: string;
    bookId: string;
    title: string;
    author: string;
    contentKind?: 'text' | 'manga';
    lastCheckAt?: number;
  }>;
  total: number;
  unfilteredTotal?: number;
  unfilteredOnlineTotal?: number;
  projectionRevision?: string;
};

function makeBook(sourceId: string, bookId: string, contentKind: 'text' | 'manga' = 'text', lastCheckAt?: number) {
  return {
    sourceId,
    bookId,
    title: `Book-${bookId}`,
    author: 'Author',
    contentKind,
    lastCheckAt,
  };
}

function makeShelf(books: ShelfState['books'], projectionRevision: string): ShelfState {
  return {
    books,
    total: books.length,
    unfilteredTotal: books.length,
    unfilteredOnlineTotal: books.filter(b => b.sourceId !== 'local').length,
    projectionRevision,
  };
}

function createCatalogHarness(options: {
  loadAll?: (filter: { readingState: string; sourceKind: string }, background: boolean) => Promise<ShelfState | undefined>;
  load?: (filter: { readingState: string; sourceKind: string }, background: boolean) => Promise<ShelfState>;
  acquireBook?: (seed: { sourceId: string; bookId: string }, opts: { forceRefresh: boolean }, priority: string) => Promise<unknown>;
  prefetch?: (session: unknown) => Promise<void>;
  now?: () => number;
  automaticAllowed?: () => boolean;
  revision?: () => string;
  filter?: () => { readingState: string; sourceKind: string; contentKind?: string };
} = {}) {
  const snapshots: CatalogSnapshot[] = [];
  const toasts: Array<{ message: string; key: string; tone: 'info' | 'success' | 'error' }> = [];
  const transientToasts: ReaderTransientToastState[] = [];
  const acquired: Array<{ bookId: string; priority: string }> = [];
  const loadAllFilters: Array<{ readingState: string; sourceKind: string; background: boolean }> = [];
  const loadFilters: Array<{ readingState: string; sourceKind: string; contentKind?: string; background: boolean }> = [];
  const projected: ShelfState[] = [];
  const projectedFilters: Array<unknown> = [];
  const diagnostics: string[] = [];
  let visibilityChangedCalls = 0;

  const store = new Map<string, unknown>();
  const globalObj = globalThis as Record<string, unknown>;
  const prevAppStorage = globalObj['AppStorage'];
  store.set('readerAppForeground', true);
  globalObj['AppStorage'] = {
    get: (key: string) => store.get(key),
    setOrCreate: (key: string, value: unknown) => {
      store.set(key, value);
      if (key === READER_TRANSIENT_TOAST_STORAGE_KEY && (value as ReaderTransientToastState).visible) {
        transientToasts.push(structuredClone(value as ReaderTransientToastState));
      }
    },
  };

  const transientFeedback = new ReaderTransientFeedback();
  let feedback = new BookshelfCatalogFeedbackProjection();

  const owner = {
    __current: true,
    mangaProbes: {},
    bookAcquisitions: () => ({
      sourceRegistryRevision: () => 1,
      visibilityChanged: () => { visibilityChangedCalls += 1; },
      acquireBook: async (seed: { sourceId: string; bookId: string }, opts: { forceRefresh: boolean }, priority: string) => {
        acquired.push({ bookId: seed.bookId, priority });
        if (options.acquireBook) return await options.acquireBook(seed, opts, priority);
        return { bookId: seed.bookId };
      },
    }),
  };

  const catalogOwner = new BookshelfCatalogOwner(
    owner as never,
    () => owner.__current,
    (filter, background) => ({
      loadAll: async () => {
        loadAllFilters.push({ ...filter, background });
        if (options.loadAll) return await options.loadAll(filter, background) as never;
        return makeShelf([], 'all/1') as never;
      },
      load: async () => {
        loadFilters.push({ ...filter, background });
        if (options.load) return await options.load(filter, background) as never;
        return makeShelf([], 'filtered/1') as never;
      },
    }) as never,
    options.now,
  );

  let idleWaiters: Array<() => void> = [];
  const notifyWaiters = () => {
    const current = idleWaiters;
    idleWaiters = [];
    for (const resolve of current) resolve();
  };

  const makeBinding = (identity: string, currentFn: () => boolean = () => true): CatalogBinding => ({
    identity,
    current: currentFn,
    automaticAllowed: options.automaticAllowed ?? (() => true),
    revision: options.revision ?? (() => 'filtered/1'),
    filter: options.filter ?? (() => ({ readingState: 'all', sourceKind: 'online', contentKind: 'text' })),
    emit: (snapshot) => {
      snapshots.push(snapshot);
      const notice = feedback.accept(snapshot);
      if (notice !== undefined) {
        toasts.push(notice);
        transientFeedback.show(() => ({}), {
          message: notice.message,
          key: notice.key,
          tone: notice.tone,
          duration: 2200,
        }, () => currentFn());
      }
      if (!snapshot.manualRunning && !snapshot.automaticRunning && !snapshot.reconciling) {
        notifyWaiters();
      }
    },
    project: (state, filter) => {
      projected.push((state as unknown as { shelf: ShelfState }).shelf ?? (state as unknown as ShelfState));
      projectedFilters.push(filter);
    },
    prefetch: async (session) => {
      if (options.prefetch) await options.prefetch(session);
    },
    diagnostic: (message) => { diagnostics.push(message); },
  });

  const waitUntil = async (predicate: () => boolean, label: string, timeoutMs = 2000) => {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 10);
        idleWaiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
  };

  const cleanup = () => {
    transientFeedback.reset();
    readerForegroundWork(owner).close();
    clearLibraryActivationCacheResets(owner);
    if (prevAppStorage === undefined) delete globalObj['AppStorage'];
    else globalObj['AppStorage'] = prevAppStorage;
  };

  return {
    owner,
    catalogOwner,
    snapshots,
    toasts,
    transientToasts,
    acquired,
    loadAllFilters,
    loadFilters,
    projected,
    projectedFilters,
    diagnostics,
    store,
    get visibilityChangedCalls() { return visibilityChangedCalls; },
    rebindFeedback() { feedback = new BookshelfCatalogFeedbackProjection(); },
    makeBinding,
    waitUntil,
    cleanup,
  };
}

test('1. filtered shelf manual check checks all online books, survives clock drift, automatic uses sameLibrary, manual preempts automatic', async context => {
  const allBooks = [
    makeBook('local', 'local-1', 'text'),
    makeBook('src-a', 'online-text-1', 'text'),
    makeBook('src-b', 'online-manga-1', 'manga'),
  ];
  const autoLoadGate = Promise.withResolvers<void>();
  let currentRevision = 'local-scope/10';
  let loadAllCall = 0;

  const h = createCatalogHarness({
    revision: () => currentRevision,
    filter: () => ({ readingState: 'all', sourceKind: 'local', contentKind: 'text' }),
    loadAll: async (_filter, background) => {
      loadAllCall += 1;
      if (loadAllCall === 1) {
        // Automatic scan under drifted clock (10 -> 11) must yield without acquiring books.
        assert.equal(background, true);
        return makeShelf(allBooks, 'all-scope/11');
      }
      if (loadAllCall === 2) {
        // Automatic scan with matching clock (11) under a different filter prefix succeeds and emits seeds.
        assert.equal(background, true);
        return makeShelf(allBooks, 'all-scope/11');
      }
      if (loadAllCall === 3) {
        // Automatic scan held so manual check can preempt it.
        assert.equal(background, true);
        await autoLoadGate.promise;
        return makeShelf(allBooks, 'all-scope/11');
      }
      // Manual check: even if concurrent write drifts library clock from 11 -> 12, manual check does NOT drop receipt!
      assert.equal(background, false);
      return makeShelf(allBooks, 'all-scope/12');
    },
    load: async () => makeShelf([allBooks[0]], 'local-scope/12'),
  });
  context.after(() => h.cleanup());

  assert.equal(bookshelfLibraryClock('scope/42'), '42');
  assert.equal(bookshelfLibraryClock('plain-rev'), 'plain-rev');
  assert.equal(bookshelfLibraryClock('scope/'), '');
  assert.equal(bookshelfLibraryClock(''), '');

  const binding = h.makeBinding('shelf-1');
  assert.equal(h.catalogOwner.attach(binding), true);

  // 1a. Automatic check yields on clock drift (10 vs 11).
  h.catalogOwner.automatic([allBooks[0]] as never, binding, 10 * 60 * 1000);
  await h.waitUntil(() => loadAllCall >= 1 && !h.catalogOwner.snapshot().automaticRunning, 'drifted automatic yield');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(h.acquired.length, 0);
  assert.equal(await h.catalogOwner.snapshot().seeds?.seeds, undefined);

  // 1b. Automatic check succeeds across different filter prefixes when clock matches (11 === 11).
  currentRevision = 'online-scope/11';
  h.catalogOwner.automatic([allBooks[1]] as never, binding, 10 * 60 * 1000);
  await h.waitUntil(() => h.acquired.length === 2, 'cross-filter automatic check');
  assert.deepEqual(h.acquired.map(a => a.bookId), ['online-text-1', 'online-manga-1']);
  assert.deepEqual(await h.catalogOwner.snapshot().seeds?.seeds, [
    { sourceId: 'local', bookId: 'local-1' },
    { sourceId: 'src-a', bookId: 'online-text-1' },
  ]);
  assert.equal(h.toasts.length, 0, 'automatic check must stay silent');

  // 1c. Manual check preempts running automatic check and checks all online books across online/text/local filter states even with clock drift.
  for (const activeFilter of [
    { readingState: 'all', sourceKind: 'online', contentKind: 'all' },
    { readingState: 'all', sourceKind: 'all', contentKind: 'text' },
    { readingState: 'all', sourceKind: 'local', contentKind: 'all' },
  ]) {
    h.acquired.length = 0;
    const prevGen = h.catalogOwner.snapshot().generation;
    const prevLoadCall = loadAllCall;
    currentRevision = `filtered-${activeFilter.sourceKind}-${activeFilter.contentKind}/11`;
    const checkBinding = h.makeBinding(`shelf-1-${activeFilter.sourceKind}-${activeFilter.contentKind}`);
    checkBinding.filter = () => activeFilter;
    h.catalogOwner.attach(checkBinding);
    if (activeFilter.sourceKind === 'online') {
      // Preempt in-flight + queued automatic scan directly on the already-attached binding.
      h.catalogOwner.automatic([allBooks[1]] as never, checkBinding, 0);
      h.catalogOwner.automatic([allBooks[1]] as never, checkBinding, 0);
      assert.equal(loadAllCall, prevLoadCall + 1);
    }
    h.catalogOwner.manual([allBooks[0]] as never, checkBinding, 10 * 60 * 1000);
    autoLoadGate.resolve();
    await h.waitUntil(() => h.catalogOwner.snapshot().generation > prevGen && !h.catalogOwner.snapshot().manualRunning &&
      h.catalogOwner.snapshot().facts !== undefined, `manual check completion (${activeFilter.sourceKind}/${activeFilter.contentKind})`);

    assert.deepEqual(h.loadAllFilters.at(-1), { readingState: 'all', sourceKind: 'all', background: false });
    assert.deepEqual(h.loadFilters.at(-1), { ...activeFilter, background: false });
    assert.deepEqual(h.acquired, [
      { bookId: 'online-text-1', priority: 'foreground' },
      { bookId: 'online-manga-1', priority: 'foreground' },
    ]);
    assert.equal(h.catalogOwner.snapshot().facts?.fact, 'current');
    assert.equal(h.catalogOwner.snapshot().facts?.value?.total, 2);
    assert.equal(h.catalogOwner.snapshot().facts?.value?.succeeded, 2);
    assert.equal(h.toasts.at(-1)?.tone, 'success');
  }
});

test('2. terminal feedback tones (success/info/error), consecutive identical runs emit independently, automatic stays silent', async context => {
  let mode: 'success' | 'empty' | 'partial' | 'allFailed' | 'loadFail' | 'readbackFail' = 'success';
  const onlineBooks = [makeBook('src', 'b1'), makeBook('src', 'b2')];

  const h = createCatalogHarness({
    revision: () => 'scope/5',
    loadAll: async () => {
      if (mode === 'loadFail') throw new Error('LOAD_FAILED');
      if (mode === 'empty') return makeShelf([makeBook('local', 'loc-1')], 'all/5');
      return makeShelf(onlineBooks, 'all/5');
    },
    acquireBook: async (seed) => {
      if (mode === 'allFailed') throw new Error('BOOK_FAILED');
      if (mode === 'partial' && seed.bookId === 'b2') throw new Error('BOOK_FAILED');
      return { bookId: seed.bookId };
    },
    load: async () => {
      if (mode === 'readbackFail') throw new Error('READBACK_FAILED');
      return makeShelf(onlineBooks, 'scope/5');
    },
  });
  context.after(() => h.cleanup());

  const binding = h.makeBinding('shelf-2');
  h.catalogOwner.attach(binding);

  const runManual = async () => {
    const prevGen = h.catalogOwner.snapshot().generation;
    h.catalogOwner.manual([] as never, binding, 10 * 60 * 1000);
    await h.waitUntil(() => h.catalogOwner.snapshot().generation > prevGen && !h.catalogOwner.snapshot().manualRunning, 'manual');
  };

  // Run 1 & 2: two consecutive identical full successes -> both start and terminal toasts published by ReaderTransientFeedback.
  mode = 'success';
  await runManual();
  await runManual();
  assert.equal(h.transientToasts.length, 4);
  assert.equal(h.transientToasts[0].message, '正在检查更新…');
  assert.equal(h.transientToasts[0].tone, 'info');
  assert.equal(h.transientToasts[1].message, '检查完成：成功 2/2，失败 0');
  assert.equal(h.transientToasts[1].tone, 'success');
  assert.equal(h.transientToasts[2].message, '正在检查更新…');
  assert.equal(h.transientToasts[3].message, '检查完成：成功 2/2，失败 0');
  assert.equal(h.transientToasts[3].tone, 'success');
  assert.notEqual(h.transientToasts[1].key, h.transientToasts[3].key);

  // Run 3 & 4: two consecutive 0-online-book checks -> 'info' tone and independent keys.
  mode = 'empty';
  await runManual();
  await runManual();
  assert.equal(h.transientToasts.at(-3)?.message, '没有可检查的在线书籍');
  assert.equal(h.transientToasts.at(-3)?.tone, 'info');
  assert.equal(h.transientToasts.at(-1)?.message, '没有可检查的在线书籍');
  assert.equal(h.transientToasts.at(-1)?.tone, 'info');
  assert.notEqual(h.transientToasts.at(-3)?.key, h.transientToasts.at(-1)?.key);

  // Run 5: partial failure -> 'error'.
  mode = 'partial';
  await runManual();
  assert.equal(h.transientToasts.at(-1)?.tone, 'error');
  assert.match(h.transientToasts.at(-1)?.message ?? '', /成功 1\/2，失败 1/);

  // Run 6: all books failed -> 'error'.
  mode = 'allFailed';
  await runManual();
  assert.equal(h.transientToasts.at(-1)?.tone, 'error');
  assert.match(h.transientToasts.at(-1)?.message ?? '', /成功 0\/2，失败 2/);

  // Run 7: loadAll failure -> 'error'.
  mode = 'loadFail';
  await runManual();
  assert.equal(h.transientToasts.at(-1)?.tone, 'error');
  assert.equal(h.transientToasts.at(-1)?.message, '未能读取书架检查目标，请重试');

  // Run 8: readback failure -> 'error'.
  mode = 'readbackFail';
  await runManual();
  assert.equal(h.transientToasts.at(-1)?.tone, 'error');
  assert.match(h.transientToasts.at(-1)?.message ?? '', /刷新失败，保留原书架，可只读刷新/);

  // Automatic scan: always silent across success, failure, and load error (wait for real completion).
  const countBeforeAuto = h.transientToasts.length;
  mode = 'success';
  const acquiredBeforeAutoSuccess = h.acquired.length;
  const projectedBeforeAutoSuccess = h.projected.length;
  h.catalogOwner.automatic([] as never, binding, 0);
  await h.waitUntil(() => h.acquired.length === acquiredBeforeAutoSuccess + 2 &&
    h.projected.length === projectedBeforeAutoSuccess + 1 &&
    !h.catalogOwner.snapshot().automaticRunning, 'auto success completion');
  assert.equal(h.transientToasts.length, countBeforeAuto);

  mode = 'allFailed';
  const acquiredBeforeAutoFail = h.acquired.length;
  h.catalogOwner.automatic([] as never, binding, 0);
  await h.waitUntil(() => h.acquired.length === acquiredBeforeAutoFail + 2 &&
    !h.catalogOwner.snapshot().automaticRunning, 'auto allFailed completion');
  assert.equal(h.transientToasts.length, countBeforeAuto);

  mode = 'loadFail';
  const diagBeforeAutoLoadFail = h.diagnostics.length;
  h.catalogOwner.automatic([] as never, binding, 0);
  await h.waitUntil(() => h.diagnostics.length === diagBeforeAutoLoadFail + 1 &&
    !h.catalogOwner.snapshot().automaticRunning, 'auto loadFail completion');
  assert.equal(h.transientToasts.length, countBeforeAuto);
});

test('3. rebinding BookshelfCatalogFeedbackProjection never replays stale facts and still announces completion when rebound during manualRunning', () => {
  for (const fact of ['current', 'partial', 'failed', 'refreshFailed'] as const) {
    const projection = new BookshelfCatalogFeedbackProjection();
    const initial = projection.accept({
      generation: 4,
      manualRunning: false,
      automaticRunning: false,
      reconciling: false,
      done: 2,
      total: 2,
      readbackFailed: fact === 'refreshFailed',
      facts: {
        fact,
        value: { total: 2, attempted: 2, succeeded: fact === 'current' ? 2 : 1, failed: fact === 'partial' ? 1 : 0, preparationFailed: 0, cancelled: false },
        hasValue: true,
        stale: fact === 'refreshFailed',
        blocked: false,
        canRetry: fact === 'refreshFailed',
        canCancel: false,
        generation: -4,
        message: `stale-${fact}`,
      },
    });
    assert.equal(initial, undefined, `must not replay stale ${fact} on attach`);
  }

  // Rebinding onto an already-running manual snapshot suppresses the start toast replay,
  // but still announces the completion toast when manualRunning transitions true -> false.
  const runningProjection = new BookshelfCatalogFeedbackProjection();
  assert.equal(runningProjection.accept({
    generation: 7,
    manualRunning: true,
    automaticRunning: false,
    reconciling: false,
    done: 1,
    total: 3,
    readbackFailed: false,
  }), undefined);
  assert.equal(runningProjection.accept({
    generation: 7,
    manualRunning: true,
    automaticRunning: false,
    reconciling: false,
    done: 2,
    total: 3,
    readbackFailed: false,
  }), undefined);
  const doneNotice = runningProjection.accept({
    generation: 7,
    manualRunning: false,
    automaticRunning: false,
    reconciling: false,
    done: 3,
    total: 3,
    readbackFailed: false,
    facts: {
      fact: 'current',
      value: { total: 3, attempted: 3, succeeded: 3, failed: 0, preparationFailed: 0, cancelled: false },
      hasValue: true,
      stale: false,
      blocked: false,
      canRetry: false,
      canCancel: false,
      generation: -7,
      message: '检查完成：成功 3/3，失败 0',
    },
  });
  assert.deepEqual(doneNotice, {
    message: '检查完成：成功 3/3，失败 0',
    key: 'bookshelf-catalog:-7:current',
    tone: 'success',
  });
});

test('4. reconcile after rebind tracks reconciling state, preempts automatic, emits distinct keys on repeated failures, and announces success/partial recovery', async context => {
  for (const partialCheck of [false, true]) {
    const books = [makeBook('src', 'b1'), makeBook('src', 'b2')];
    let failReadback = true;
    const autoLoadGate = Promise.withResolvers<void>();
    let holdAuto = false;

    const h = createCatalogHarness({
      revision: () => 'scope/9',
      loadAll: async (_filter, background) => {
        if (background && holdAuto) {
          await autoLoadGate.promise;
        }
        return makeShelf(books, 'all/9');
      },
      acquireBook: async (seed) => {
        if (partialCheck && seed.bookId === 'b2') throw new Error('BOOK_FAILED');
        return { bookId: seed.bookId };
      },
      load: async () => {
        if (failReadback) throw new Error('READBACK_DOWN');
        return makeShelf(books, 'scope/9');
      },
    });

    try {
      const binding1 = h.makeBinding('shelf-a');
      h.catalogOwner.attach(binding1);
      h.catalogOwner.manual([] as never, binding1, 0);
      await h.waitUntil(() => !h.catalogOwner.snapshot().manualRunning && h.catalogOwner.snapshot().readbackFailed, 'initial readback failure');
      const retryGen = h.catalogOwner.snapshot().facts!.generation;
      assert.equal(h.catalogOwner.snapshot().facts?.fact, 'refreshFailed');

      // Detach and rebind to a new page binding with fresh feedback projection.
      h.catalogOwner.detach('shelf-a');
      h.rebindFeedback();
      const toastsBeforeReattach = h.transientToasts.length;
      const binding2 = h.makeBinding('shelf-b');
      h.catalogOwner.attach(binding2);
      assert.equal(h.transientToasts.length, toastsBeforeReattach, 'reattach must not replay refreshFailed toast');
      assert.equal(h.catalogOwner.snapshot().facts?.canRetry, true);

      // Start background automatic scan and preempt it with reconcile().
      holdAuto = true;
      h.acquired.length = 0;
      h.catalogOwner.automatic([] as never, binding2, 0);
      const reconcileStates: boolean[] = [];
      const origEmit = binding2.emit;
      binding2.emit = (snap) => {
        reconcileStates.push(snap.reconciling);
        origEmit(snap);
      };

      // Fail reconcile twice in a row -> each failure emits with an independent key.
      await h.catalogOwner.reconcile(retryGen, binding2);
      autoLoadGate.resolve();
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.deepEqual(reconcileStates, [true, false]);
      assert.equal(h.acquired.length, 0, 'preempted automatic check must not acquire books');
      assert.equal(h.catalogOwner.snapshot().automaticRunning, false);

      await h.catalogOwner.reconcile(retryGen, binding2);
      const failToast1 = h.transientToasts.at(-2)!;
      const failToast2 = h.transientToasts.at(-1)!;
      assert.equal(failToast1.tone, 'error');
      assert.equal(failToast2.tone, 'error');
      assert.notEqual(failToast1.key, failToast2.key);
      assert.match(failToast1.key, /:reconcile:1:refreshFailed$/);
      assert.match(failToast2.key, /:reconcile:2:refreshFailed$/);

      // Third reconcile succeeds: emits success or partial error and clears canRetry.
      failReadback = false;
      await h.catalogOwner.reconcile(retryGen, binding2);
      assert.equal(h.catalogOwner.snapshot().reconciling, false);
      assert.equal(h.catalogOwner.snapshot().readbackFailed, false);
      assert.equal(h.catalogOwner.snapshot().facts?.canRetry, false);
      const recoveredToast = h.transientToasts.at(-1)!;
      if (partialCheck) {
        assert.equal(h.catalogOwner.snapshot().facts?.fact, 'partial');
        assert.equal(recoveredToast.tone, 'error');
        assert.equal(recoveredToast.message, '检查完成：成功 1/2，失败 1');
      } else {
        assert.equal(h.catalogOwner.snapshot().facts?.fact, 'current');
        assert.equal(recoveredToast.tone, 'success');
        assert.equal(recoveredToast.message, '检查完成：成功 2/2，失败 0');
      }
    } finally {
      h.cleanup();
    }
  }
});

test('5. detach resets active work immediately, allows immediate re-attach manual check, and late settled promises do not pollute new work', async context => {
  const firstAcquireGate = Promise.withResolvers<void>();
  const readbackGate = Promise.withResolvers<void>();
  const books = [makeBook('src', 'b1'), makeBook('src', 'b2')];
  let round = 0;

  const h = createCatalogHarness({
    revision: () => 'scope/3',
    loadAll: async () => makeShelf(books, 'all/3'),
    acquireBook: async (seed) => {
      if (round === 1) {
        await firstAcquireGate.promise;
        throw new Error('LATE_FAILURE');
      }
      return { bookId: seed.bookId };
    },
    load: async () => makeShelf(books, 'scope/3'),
  });
  context.after(() => h.cleanup());

  const b1 = h.makeBinding('page-1');
  h.catalogOwner.attach(b1);

  // 5a. Detach mid-manual check.
  round = 1;
  h.catalogOwner.manual([] as never, b1, 0);
  await h.waitUntil(() => h.catalogOwner.snapshot().total === 2 && h.catalogOwner.snapshot().manualRunning, 'manual running');
  h.catalogOwner.detach('page-1');

  const afterDetach = h.catalogOwner.snapshot();
  assert.equal(afterDetach.manualRunning, false);
  assert.equal(afterDetach.automaticRunning, false);
  assert.equal(afterDetach.reconciling, false);
  assert.equal(afterDetach.done, 0);
  assert.equal(afterDetach.total, 0);

  // Re-attach and start a new manual check immediately while old promises are still pending.
  round = 3;
  h.rebindFeedback();
  const b2 = h.makeBinding('page-2');
  h.catalogOwner.attach(b2);
  h.catalogOwner.manual([] as never, b2, 0);
  firstAcquireGate.resolve();
  await h.waitUntil(() => !h.catalogOwner.snapshot().manualRunning && h.catalogOwner.snapshot().facts?.generation === -2, 'new manual finished');
  assert.equal(h.catalogOwner.snapshot().facts?.fact, 'current');
  assert.equal(h.catalogOwner.snapshot().facts?.value?.succeeded, 2);

  // 5b. Detach mid-reconcile (after seeding a refreshFailed state) and confirm immediate reset & stale isolation.
  let failOnce = true;
  const h2 = createCatalogHarness({
    revision: () => 'scope/4',
    loadAll: async () => makeShelf([makeBook('src', 'b1')], 'all/4'),
    load: async () => {
      if (failOnce) { failOnce = false; throw new Error('FAIL_1'); }
      await readbackGate.promise;
      return makeShelf([makeBook('src', 'b1')], 'scope/4');
    },
  });
  context.after(() => h2.cleanup());

  const r1 = h2.makeBinding('rec-1');
  h2.catalogOwner.attach(r1);
  h2.catalogOwner.manual([] as never, r1, 0);
  await h2.waitUntil(() => h2.catalogOwner.snapshot().readbackFailed, 'seed refreshFailed');
  const gen = h2.catalogOwner.snapshot().facts!.generation;

  const reconcilePromise = h2.catalogOwner.reconcile(gen, r1);
  assert.equal(h2.catalogOwner.snapshot().reconciling, true);
  h2.catalogOwner.detach('rec-1');
  assert.equal(h2.catalogOwner.snapshot().reconciling, false);
  assert.equal(h2.catalogOwner.snapshot().facts?.canRetry, true, 'detach preserves unresolved facts for re-entry');

  const r2 = h2.makeBinding('rec-2');
  h2.catalogOwner.attach(r2);
  h2.catalogOwner.manual([] as never, r2, 0);
  readbackGate.resolve();
  await reconcilePromise;
  await h2.waitUntil(() => !h2.catalogOwner.snapshot().manualRunning, 'post-detach manual');
  assert.equal(h2.catalogOwner.snapshot().facts?.fact, 'current');

  // 5c. Direct attach(d2) without prior detach() retires active manual check on d1 cleanly.
  const d1Gate = Promise.withResolvers<void>();
  let dRound = 1;
  const h3 = createCatalogHarness({
    revision: () => 'scope/5',
    loadAll: async () => makeShelf(books, 'all/5'),
    acquireBook: async (seed) => {
      if (dRound === 1) {
        await d1Gate.promise;
        throw new Error('D1_LATE_ERROR');
      }
      return { bookId: seed.bookId };
    },
    load: async () => makeShelf(books, 'scope/5'),
  });
  context.after(() => h3.cleanup());

  const d1 = h3.makeBinding('direct-1');
  h3.catalogOwner.attach(d1);
  h3.catalogOwner.manual([] as never, d1, 0);
  await h3.waitUntil(() => h3.catalogOwner.snapshot().total === 2 && h3.catalogOwner.snapshot().manualRunning, 'd1 running');

  dRound = 2;
  h3.rebindFeedback();
  const d2 = h3.makeBinding('direct-2');
  assert.equal(h3.catalogOwner.attach(d2), true);
  const afterDirectAttach = h3.catalogOwner.snapshot();
  assert.equal(afterDirectAttach.manualRunning, false);
  assert.equal(afterDirectAttach.reconciling, false);
  assert.equal(afterDirectAttach.done, 0);
  assert.equal(afterDirectAttach.total, 0);

  h3.catalogOwner.manual([] as never, d2, 0);
  d1Gate.resolve();
  await h3.waitUntil(() => !h3.catalogOwner.snapshot().manualRunning && h3.catalogOwner.snapshot().facts?.generation === -2, 'd2 manual finished');
  assert.equal(h3.catalogOwner.snapshot().facts?.fact, 'current');
  assert.equal(h3.catalogOwner.snapshot().facts?.value?.succeeded, 2);
});

test('6. noteShelfRefreshed & automatic readback silently clear refreshFailed, accept forwards refreshOnly, trailing slash never matches, foreground.close marks cancelled', async context => {
  // 6a. noteShelfRefreshed + automatic readback clear stale refreshFailed with 0 Toast, and trailing slash yields.
  let failReadback = true;
  let currentRev = 'scope/8';
  const books = [makeBook('src', 'b1')];
  const h = createCatalogHarness({
    revision: () => currentRev,
    loadAll: async () => makeShelf(books, 'all/8'),
    load: async () => {
      if (failReadback) throw new Error('RB_ERR');
      return makeShelf(books, 'scope/8');
    },
  });
  context.after(() => h.cleanup());

  const b = h.makeBinding('s6');
  h.catalogOwner.attach(b);
  h.catalogOwner.manual([] as never, b, 0);
  await h.waitUntil(() => h.catalogOwner.snapshot().readbackFailed, 'seed refreshFailed');
  const toastsAfterFail = h.transientToasts.length;

  // noteShelfRefreshed does nothing when work is active, and silently clears refreshFailed when idle.
  const activeReconcile = h.catalogOwner.reconcile(h.catalogOwner.snapshot().facts!.generation, b);
  h.catalogOwner.noteShelfRefreshed(b);
  assert.equal(h.catalogOwner.snapshot().reconciling, true);
  await activeReconcile;
  // noteShelfRefreshed silently clears refreshFailed (0 Toast).
  h.catalogOwner.noteShelfRefreshed(b);
  assert.equal(h.catalogOwner.snapshot().readbackFailed, false);
  assert.equal(h.catalogOwner.snapshot().facts?.canRetry, false);
  assert.equal(h.transientToasts.length, toastsAfterFail + 1, 'only the failed reconcile emitted a toast; noteShelfRefreshed emitted 0');

  // Seed refreshFailed again, then let automatic check readback clear it silently (0 Toast).
  h.catalogOwner.manual([] as never, b, 0);
  await h.waitUntil(() => h.catalogOwner.snapshot().readbackFailed, 'seed refreshFailed again');
  const toastsAfterFail2 = h.transientToasts.length;
  failReadback = false;
  h.catalogOwner.automatic([] as never, b, 0);
  await h.waitUntil(() => !h.catalogOwner.snapshot().automaticRunning && !h.catalogOwner.snapshot().readbackFailed, 'auto readback clear');
  assert.equal(h.catalogOwner.snapshot().facts?.canRetry, false);
  assert.equal(h.transientToasts.length, toastsAfterFail2);

  // Trailing slash revision ('scope/' vs 'all/') must NOT match in automatic mode.
  const hSlash = createCatalogHarness({
    revision: () => 'scope/',
    loadAll: async () => makeShelf(books, 'all/'),
  });
  context.after(() => hSlash.cleanup());
  const bSlash = hSlash.makeBinding('slash');
  hSlash.catalogOwner.attach(bSlash);
  hSlash.catalogOwner.automatic([] as never, bSlash, 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(hSlash.acquired.length, 0);

  // 6b. BookshelfReadPresentation.accept(shelf, true) forwards refreshOnly = true and buildShelfReadPorts calls shelfRefreshed first.
  const calls: string[] = [];
  const acceptedFlags: boolean[] = [];
  const scene = { owner: { __current: true } as never, instance: 1, mounting: 1, navigation: 1, route: 'bookshelf' };
  const ports = buildShelfReadPorts({
    bookshelfProjectionScene: () => scene,
    librarySearch: { host: { sources: () => [], updateShelf: () => {} } } as never,
    sourceJourney: { snapshot: () => ({ sources: [], tools: { sources: [] } }) } as never,
    libraryJourney: () => ({
      acceptShelfState: (_state: unknown, filterOnly: boolean) => {
        calls.push(`acceptShelfState:${filterOnly}`);
        acceptedFlags.push(filterOnly);
      },
    }) as never,
    shelfRefreshed: () => { calls.push('shelfRefreshed'); },
    dispatchNativeLaunch: () => {},
    traceStartupStage: () => {},
    beginStartupStage: () => 0,
    endStartupStage: () => {},
  });
  const readPres = new BookshelfReadPresentation(ports);
  assert.equal(readPres.catalogSnapshot.reconciling, false);
  const shelfState = {
    kind: 'populated' as const,
    shelf: makeShelf(books, 'scope/8') as never,
    continueReading: undefined,
  };
  readPres.accept(shelfState, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['shelfRefreshed', 'acceptShelfState:true']);
  assert.deepEqual(acceptedFlags, [true]);

  // 6c. foreground.close() mid-manual check marks result.cancelled = true (never 'current' or 'refreshFailed').
  const workerAcquireGate = Promise.withResolvers<void>();
  const hClose = createCatalogHarness({
    revision: () => 'scope/1',
    loadAll: async () => makeShelf([makeBook('src', 'b1'), makeBook('src', 'b2')], 'all/1'),
    acquireBook: async (seed) => {
      await workerAcquireGate.promise;
      return { bookId: seed.bookId };
    },
    load: async () => { throw new Error('SHOULD_NOT_READBACK'); },
  });
  context.after(() => hClose.cleanup());

  const bClose = hClose.makeBinding('fg-close');
  hClose.catalogOwner.attach(bClose);
  const fg = readerForegroundWork(hClose.owner);
  hClose.catalogOwner.manual([] as never, bClose, 0);
  await hClose.waitUntil(() => hClose.acquired.length === 2, 'two workers started');
  fg.setForeground(false);
  workerAcquireGate.resolve();
  await new Promise(resolve => setImmediate(resolve));
  fg.close();
  await hClose.waitUntil(() => !hClose.catalogOwner.snapshot().manualRunning && hClose.catalogOwner.snapshot().facts !== undefined, 'closed manual finished');

  const closedFacts = hClose.catalogOwner.snapshot().facts;
  assert.equal(closedFacts?.value?.cancelled, true);
  assert.equal(closedFacts?.fact, 'partial');
  assert.equal(hClose.catalogOwner.snapshot().readbackFailed, false);
});

test('7. cache reset calls retireActiveWork and clears retained facts cleanly', async context => {
  const gate = Promise.withResolvers<void>();
  const h = createCatalogHarness({
    revision: () => 'scope/2',
    loadAll: async () => {
      await gate.promise;
      return makeShelf([makeBook('src', 'b1')], 'all/2');
    },
  });
  context.after(() => h.cleanup());

  const b = h.makeBinding('reset-1');
  h.catalogOwner.attach(b);
  h.catalogOwner.manual([] as never, b, 0);
  assert.equal(h.catalogOwner.snapshot().manualRunning, true);
  const prevVis = h.visibilityChangedCalls;

  flushRegisteredLibraryCaches(undefined, h.owner);
  const snap = h.catalogOwner.snapshot();
  assert.equal(snap.manualRunning, false);
  assert.equal(snap.reconciling, false);
  assert.equal(snap.facts, undefined);
  assert.equal(snap.readbackFailed, false);
  assert.ok(h.visibilityChangedCalls > prevVis);
  gate.resolve();
  await new Promise(resolve => setImmediate(resolve));
});

test('8. Finding 1: readback retries mid-flight filter changes up to 3 times, drops stale projections, and accept ignores staleFilter', async context => {
  const onlineBooks = [makeBook('src', 'b1', 'text')];
  const localBooks = [makeBook('local', 'loc1', 'text')];

  // 8a. Filter shifts during attempt 1 of readback -> retries with new filter and projects only matching filter.
  let activeFilter = { readingState: 'all', sourceKind: 'online', contentKind: 'all' };
  let loadAttempt = 0;
  const h1 = createCatalogHarness({
    revision: () => 'scope/10',
    filter: () => ({ ...activeFilter }),
    loadAll: async () => makeShelf(onlineBooks, 'all/10'),
    load: async (filter) => {
      loadAttempt += 1;
      if (loadAttempt === 1) {
        assert.equal(filter.sourceKind, 'online');
        activeFilter = { readingState: 'all', sourceKind: 'local', contentKind: 'all' };
        return makeShelf(onlineBooks, 'online/10');
      }
      assert.equal(filter.sourceKind, 'local');
      return makeShelf(localBooks, 'local/10');
    },
  });
  context.after(() => h1.cleanup());

  const b1 = h1.makeBinding('f1-retry');
  h1.catalogOwner.attach(b1);
  h1.catalogOwner.manual([] as never, b1, 0);
  await h1.waitUntil(() => !h1.catalogOwner.snapshot().manualRunning && h1.catalogOwner.snapshot().facts !== undefined, 'f1 retry finish');
  assert.equal(loadAttempt, 2);
  assert.equal(h1.projected.length, 1);
  assert.deepEqual(h1.projected[0].books, localBooks);
  assert.deepEqual(h1.projectedFilters[0], { readingState: 'all', sourceKind: 'local', contentKind: 'all' });
  assert.equal(h1.catalogOwner.snapshot().readbackFailed, false);
  assert.equal(h1.catalogOwner.snapshot().facts?.fact, 'current');

  // 8b. 3 consecutive filter drifts exhaust retries without calling project() and leave readbackFailed = true.
  let driftIndex = 0;
  const driftFilters = [
    { readingState: 'all', sourceKind: 'online', contentKind: 'all' },
    { readingState: 'all', sourceKind: 'local', contentKind: 'all' },
    { readingState: 'all', sourceKind: 'all', contentKind: 'manga' },
    { readingState: 'all', sourceKind: 'all', contentKind: 'text' },
  ];
  let driftFilter = driftFilters[0];
  const h2 = createCatalogHarness({
    revision: () => 'scope/11',
    filter: () => ({ ...driftFilter }),
    loadAll: async () => makeShelf(onlineBooks, 'all/11'),
    load: async () => {
      driftIndex += 1;
      driftFilter = driftFilters[driftIndex];
      return makeShelf(onlineBooks, `drift/${driftIndex}`);
    },
  });
  context.after(() => h2.cleanup());

  const b2 = h2.makeBinding('f1-exhaust');
  h2.catalogOwner.attach(b2);
  h2.catalogOwner.manual([] as never, b2, 0);
  await h2.waitUntil(() => !h2.catalogOwner.snapshot().manualRunning && h2.catalogOwner.snapshot().facts !== undefined, 'f1 exhaust finish');
  assert.equal(h2.loadFilters.length, 3);
  assert.equal(h2.projected.length, 0);
  assert.equal(h2.catalogOwner.snapshot().readbackFailed, true);
  assert.equal(h2.catalogOwner.snapshot().facts?.fact, 'refreshFailed');

  // 8c. BookshelfReadPresentation.accept(..., expectedFilter) ignores stale filter without bumping readGeneration or overwriting snapshot.
  assert.equal(sameBookshelfFilter({ readingState: 'all', sourceKind: 'online' }, { readingState: 'all', sourceKind: 'online', contentKind: 'all' }), true);
  assert.equal(sameBookshelfFilter({ readingState: 'all', sourceKind: 'online' }, { readingState: 'all', sourceKind: 'local', contentKind: 'all' }), false);

  h2.store.set('readerBookshelfSourceFilter', 'online');
  h2.store.set('readerBookshelfContentFilter', 'all');
  let acceptedCalls = 0;
  const scene = { owner: { __current: true } as never, instance: 1, mounting: 1, navigation: 1, route: 'bookshelf' };
  const readPres = new BookshelfReadPresentation(buildShelfReadPorts({
    bookshelfProjectionScene: () => scene,
    librarySearch: { host: { sources: () => [], updateShelf: () => {} } } as never,
    sourceJourney: { snapshot: () => ({ sources: [], tools: { sources: [] } }) } as never,
    libraryJourney: () => ({ acceptShelfState: () => { acceptedCalls += 1; } }) as never,
    dispatchNativeLaunch: () => {},
    traceStartupStage: () => {},
    beginStartupStage: () => 0,
    endStartupStage: () => {},
  }));
  const onlineShelfState = {
    kind: 'populated' as const,
    shelf: makeShelf(onlineBooks, 'online/10') as never,
    continueReading: undefined,
  };
  readPres.accept(onlineShelfState, false, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(acceptedCalls, 1);
  assert.equal(readPres.snapshot.filter.sourceKind, 'online');

  h2.store.set('readerBookshelfSourceFilter', 'local');
  const genBeforeStaleAccept = readPres.readGeneration;
  readPres.accept(
    { kind: 'populated' as const, shelf: makeShelf(localBooks, 'local/10') as never, continueReading: undefined },
    true,
    true,
    { readingState: 'all', sourceKind: 'online', contentKind: 'all' },
  );
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(readPres.readGeneration, genBeforeStaleAccept);
  assert.equal(acceptedCalls, 1);
  assert.equal(readPres.snapshot.filter.sourceKind, 'online');
  assert.deepEqual(readPres.snapshot.books.map(book => book.bookId), ['b1']);
});

test('9. Finding 2: readbackCutoff blocks pre-check and mid-check stale refreshes and clears silently on post-write or rebuilt presentation reads', async context => {
  const books = [makeBook('src', 'b1')];
  let failReadback = true;
  const workerGate = Promise.withResolvers<void>();
  let holdWorkers = true;
  let readPres: InstanceType<typeof BookshelfReadPresentation>;

  const h = createCatalogHarness({
    revision: () => 'scope/12',
    loadAll: async () => makeShelf(books, 'all/12'),
    acquireBook: async (seed) => {
      if (holdWorkers) await workerGate.promise;
      return { bookId: seed.bookId };
    },
    load: async () => {
      if (failReadback) throw new Error('READBACK_FAIL');
      return makeShelf(books, 'scope/12');
    },
  });
  context.after(() => h.cleanup());

  const scene = { owner: { __current: true } as never, instance: 1, mounting: 1, navigation: 1, route: 'bookshelf' };
  const makeReadPres = (getBinding: () => CatalogBinding) => new BookshelfReadPresentation(buildShelfReadPorts({
    bookshelfProjectionScene: () => scene,
    librarySearch: { host: { sources: () => [], updateShelf: () => {} } } as never,
    sourceJourney: { snapshot: () => ({ sources: [], tools: { sources: [] } }) } as never,
    libraryJourney: () => ({ acceptShelfState: () => {} }) as never,
    shelfRefreshed: (readGeneration?: number) => {
      h.catalogOwner.noteShelfRefreshed(getBinding(), readGeneration);
    },
    dispatchNativeLaunch: () => {},
    traceStartupStage: () => {},
    beginStartupStage: () => 0,
    endStartupStage: () => {},
  }));

  let activeBinding: CatalogBinding;
  readPres = makeReadPres(() => activeBinding);
  activeBinding = {
    ...h.makeBinding('f2-page1'),
    readGeneration: () => readPres.readGeneration,
  };
  h.catalogOwner.attach(activeBinding);

  // Pre-check read captures G1 before manual check writes.
  const preShelf = { kind: 'populated' as const, shelf: makeShelf(books, 'scope/12') as never, continueReading: undefined };
  readPres.accept(preShelf, true);
  await new Promise(resolve => setImmediate(resolve));
  const g1 = readPres.readGeneration;

  // Start manual check; while workers are in flight, trigger another read capturing G2.
  h.catalogOwner.manual([] as never, activeBinding, 0);
  await h.waitUntil(() => h.acquired.length === 1 && h.catalogOwner.snapshot().manualRunning, 'worker paused');
  readPres.accept(preShelf, true);
  await new Promise(resolve => setImmediate(resolve));
  const g2 = readPres.readGeneration;
  assert.ok(g2 > g1);

  // Workers finish -> readbackCutoff = g2, readback fails -> refreshFailed active.
  holdWorkers = false;
  workerGate.resolve();
  await h.waitUntil(() => !h.catalogOwner.snapshot().manualRunning && h.catalogOwner.snapshot().readbackFailed, 'manual readback failed');
  const toastsAtFail = h.transientToasts.length;

  // Late G1 (<= readbackCutoff) and G2 (<= readbackCutoff) completions must NOT clear readbackFailed.
  h.catalogOwner.noteShelfRefreshed(activeBinding, g1);
  assert.equal(h.catalogOwner.snapshot().readbackFailed, true);
  assert.equal(h.catalogOwner.snapshot().facts?.canRetry, true);

  h.catalogOwner.noteShelfRefreshed(activeBinding, g2);
  assert.equal(h.catalogOwner.snapshot().readbackFailed, true);
  assert.equal(h.catalogOwner.snapshot().facts?.canRetry, true);

  // Post-write G3 (> readbackCutoff) silently clears readbackFailed with 0 Toast.
  readPres.accept(preShelf, true);
  await new Promise(resolve => setImmediate(resolve));
  const g3 = readPres.readGeneration;
  assert.ok(g3 > g2);
  assert.equal(h.catalogOwner.snapshot().readbackFailed, false);
  assert.equal(h.catalogOwner.snapshot().facts?.canRetry, false);
  assert.equal(h.transientToasts.length, toastsAtFail);

  // Cross-instance monotonic readGeneration: seed another readback failure, rebuild BookshelfReadPresentation, and clear silently.
  h.catalogOwner.manual([] as never, activeBinding, 0);
  await h.waitUntil(() => !h.catalogOwner.snapshot().manualRunning && h.catalogOwner.snapshot().readbackFailed, 'second manual readback failed');
  const toastsAtFail2 = h.transientToasts.length;

  h.catalogOwner.detach('f2-page1');
  h.rebindFeedback();
  const rebuiltReadPres = makeReadPres(() => activeBinding);
  readPres = rebuiltReadPres;
  activeBinding = {
    ...h.makeBinding('f2-page2'),
    readGeneration: () => rebuiltReadPres.readGeneration,
  };
  h.catalogOwner.attach(activeBinding);
  assert.equal(h.catalogOwner.snapshot().readbackFailed, true);
  assert.equal(h.transientToasts.length, toastsAtFail2);

  rebuiltReadPres.accept(preShelf, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(rebuiltReadPres.readGeneration > g3);
  assert.equal(h.catalogOwner.snapshot().readbackFailed, false);
  assert.equal(h.catalogOwner.snapshot().facts?.canRetry, false);
  assert.equal(h.transientToasts.length, toastsAtFail2);
});

test('R6-1.3 BookshelfFlowGateway.loadAll excludes hidden groups when membershipOnly is false', async () => {
  const { BookshelfFlowGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
  const rows = [
    { sourceId: 'local', bookId: 'a', title: 'A', author: 'Auth', group: '公开组', addedAt: 1, sortIndex: 0 },
    { sourceId: 'local', bookId: 'b', title: 'B', author: 'Auth', group: '受控组', addedAt: 2, sortIndex: 1 },
    { sourceId: 'local', bookId: 'c', title: 'C', author: 'Auth', group: '', addedAt: 3, sortIndex: 2 },
  ];
  const seenMembershipFlags: unknown[] = [];
  const owner = {
    request: async (_cmd: string, params?: Record<string, unknown>) => {
      seenMembershipFlags.push(params?.membershipOnly);
      return {
        data: {
          books: rows,
          total: rows.length,
          offset: 0,
          unfilteredTotal: rows.length,
          unfilteredOnlineTotal: 0,
          projectionRevision: 'rev-1',
          changed: false,
        },
      };
    },
  };
  const filtered = await new BookshelfFlowGateway(owner as never, {
    readingState: 'all',
    sourceKind: 'all',
    contentKind: 'all',
    group: 'all',
    hiddenGroups: ['受控组'],
  }).loadAll(() => true, false);
  assert.deepEqual(filtered?.books.map(b => b.bookId), ['a', 'c']);
  assert.equal(filtered?.total, 2);

  const membership = await new BookshelfFlowGateway(owner as never, {
    readingState: 'all',
    sourceKind: 'all',
    contentKind: 'all',
    group: 'all',
    hiddenGroups: ['受控组'],
  }).loadAll(() => true, true);
  assert.deepEqual(membership?.books.map(b => b.bookId), ['a', 'b', 'c']);
  assert.equal(membership?.total, 3);
  assert.deepEqual(seenMembershipFlags, [false, true]);
});
