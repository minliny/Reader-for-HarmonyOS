import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

function fakeCoreRuntime() {
  const listeners = new Set<(change: unknown) => void>();
  const coordinator = {
    beginSearch() {},
    endSearch() {},
    setPreparationVisible() {},
    visibilityChanged() {},
    subscribe(listener: (change: unknown) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return {
    activeLibraryAcquisition: undefined,
    bookAcquisitions() { return coordinator; },
    readingEntryPreparations() { return { setPaused() {} }; },
    supportsCoreCapability() { return false; },
    async request(method: string) {
      if (method === 'source.list') {
        return { data: { sources: [{ sourceId: 's1', name: 'Source 1', enabled: true, bookSourceType: 0 }] } };
      }
      if (method === 'bookshelf.list') return { data: { books: [] } };
      if (method === 'search.history.list') return { data: { keywords: [], count: 0 } };
      if (method === 'search.history.add') return { data: {} };
      if (method === 'book.search') {
        return {
          data: {
            sourceId: 's1',
            contentKind: 'text',
            books: [{ bookId: 'b1', title: 'Book One', author: 'Author' }],
          },
        };
      }
      return { data: {} };
    },
  };
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static currentOwner = undefined;
        static current() { return ReaderRuntimeOwner.currentOwner; }
        static isCurrent(owner) { return owner !== undefined && owner === ReaderRuntimeOwner.currentOwner; }
      }
    `,
  },
});

const { ReaderNavigation } = await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const {
  readerRootTitleBarActionKind,
  resolveReaderRootTitleBarActionOwnership,
} = await import('../../entry/src/main/ets/app/navigation/ReaderRootTitleBarActionPolicy.ts');
const { normalizeReaderNavigationPreferences } = await import('../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts');
const { ReaderLibraryAcquisitionBinding } = await import('../../entry/src/main/ets/app/composition/ReaderLibraryAcquisitionBinding.ts');
const { ReaderLibraryJourney } = await import('../../entry/src/main/ets/app/composition/ReaderLibraryJourney.ets');
const { LibrarySearchPresentation } = await import('../../entry/src/main/ets/features/search/presentation/LibrarySearchPresentation.ets');
const { ReaderRuntimeOwner } = await import('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts');
hooks.deregister();

interface HarnessState {
  keyboardDismissed: number;
  temporaryDismissed: number;
  keyboardOpen: boolean;
  temporaryOpen: boolean;
  bookshelfAcceptsInput: boolean;
  published: Array<{ route: string; generation: number }>;
  emittedEvents: Array<{ kind: string; payload: Record<string, unknown> }>;
  ownershipSamples: Array<{
    stage: string;
    route: string;
    mode: string;
    action: string;
    host: string;
    nativeKind: string;
  }>;
}

function createHarness() {
  const owner = fakeCoreRuntime();
  (ReaderRuntimeOwner as unknown as { currentOwner: unknown }).currentOwner = owner;
  const navigation = new ReaderNavigation();
  const acquisition = new ReaderLibraryAcquisitionBinding();
  const state: HarnessState = {
    keyboardDismissed: 0,
    temporaryDismissed: 0,
    keyboardOpen: false,
    temporaryOpen: false,
    bookshelfAcceptsInput: true,
    published: [],
    emittedEvents: [],
    ownershipSamples: [],
  };

  let visibleRoute = navigation.snapshot().route;
  let visibleGeneration = navigation.snapshot().generation;
  const search = new LibrarySearchPresentation(
    () => visibleRoute === 'search',
    () => visibleRoute === 'detail',
  );
  search.mount();
  search.model.verification = {
    enabled: () => true,
    emit: (kind: string, _channel: string, payload: Record<string, unknown>) => {
      state.emittedEvents.push({ kind, payload: { ...payload } });
    },
  } as never;
  search.model.keyboardBack = () => {
    if (!state.keyboardOpen) return false;
    state.keyboardOpen = false;
    state.keyboardDismissed += 1;
    return true;
  };
  search.model.temporaryBack = () => {
    if (!state.temporaryOpen) return false;
    state.temporaryOpen = false;
    state.temporaryDismissed += 1;
    return true;
  };

  acquisition.mount(owner as never, {
    ownsRuntime: candidate => candidate === (owner as unknown),
    detailBook: () => undefined,
    refreshShelf: () => {},
    refreshMembership: () => {},
    refreshDetail: () => {},
  });

  const sampleOwnership = (stage: string) => {
    const input = {
      route: visibleRoute,
      bookshelfSearchMode: search.mode,
      preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode: 'quality' }),
      appScheme: 'day',
      systemScheme: 'day',
      immersiveMaterialAvailable: true,
      foreground: true,
      covered: false,
      modalPresented: false,
    };
    const ownership = resolveReaderRootTitleBarActionOwnership(input);
    const nativeKind = readerRootTitleBarActionKind(input);
    state.ownershipSamples.push({
      stage,
      route: visibleRoute,
      mode: search.mode,
      action: ownership.action,
      host: ownership.host,
      nativeKind,
    });
  };

  const publish = (snapshot: { route: string; generation: number }) => {
    visibleRoute = snapshot.route;
    visibleGeneration = snapshot.generation;
    state.published.push({ route: snapshot.route, generation: snapshot.generation });
    sampleOwnership(`publish:${snapshot.route}@${snapshot.generation}`);
  };

  let leaveDetailCount = 0;
  let refreshShelfCount = 0;

  const journey = new ReaderLibraryJourney(navigation, {
    scope: () => ({
      owner: owner as never,
      instance: 1,
      mounting: 1,
      retired: false,
      inputAllowed: true,
    }),
    runtime: () => owner as never,
    ownsRuntime: candidate => candidate === (owner as unknown),
    shelfHost: () => ({}) as never,
    management: () => ({}) as never,
    read: () => ({ invalidate() {}, containsVisibleBook: () => true, headerBottom: 0 }) as never,
    checkCatalog: () => {},
    preparePersistedShelf: () => {},
    emptyShelfReady: () => {},
    mutations: () => ({ snapshot: { batchRemovalBusy: false } }) as never,
    search: () => search,
    acquisition: () => acquisition,
    reading: () => ({
      endReading: () => {},
      leaveDetail: () => { leaveDetailCount += 1; },
    }) as never,
    readingActions: () => ({}) as never,
    shelfBooks: () => [],
    sourceName: id => id,
    failure: () => {},
    feedback: () => {},
    advance: (shouldPublish = true) => {
      const next = navigation.advance();
      if (shouldPublish) publish(next);
      else sampleOwnership(`silent-advance:${next.route}@${next.generation}`);
      return next.generation;
    },
    publish,
    refreshMembership: () => {},
    refreshShelf: () => { refreshShelfCount += 1; },
    showDiscover: () => {},
    bookshelfInputAllowed: () => state.bookshelfAcceptsInput,
    back: () => { journey.back(); },
  });

  return {
    owner,
    navigation,
    search,
    journey,
    state,
    getVisibleRoute: () => visibleRoute,
    getVisibleGeneration: () => visibleGeneration,
    getLeaveDetailCount: () => leaveDetailCount,
    getRefreshShelfCount: () => refreshShelfCount,
  };
}

test('search back converges keyboard -> temporary -> atomic returnToBookshelf without search+idle or double route publish', () => {
  const h = createHarness();
  h.journey.openSearch();
  assert.equal(h.getVisibleRoute(), 'search');
  assert.equal(h.search.mode, 'input');

  // First back dismisses keyboard; search session stays active.
  h.state.keyboardOpen = true;
  h.state.temporaryOpen = true;
  h.journey.back();
  assert.equal(h.state.keyboardDismissed, 1);
  assert.equal(h.state.temporaryDismissed, 0);
  assert.equal(h.getVisibleRoute(), 'search');
  assert.equal(h.search.mode, 'input');

  // Second back dismisses temporary panel; search session stays active.
  h.journey.back();
  assert.equal(h.state.temporaryDismissed, 1);
  assert.equal(h.getVisibleRoute(), 'search');
  assert.equal(h.search.mode, 'input');

  // Third back synchronously exits search in one atomic business transaction.
  h.state.published.length = 0;
  h.state.ownershipSamples.length = 0;
  h.journey.back();

  assert.equal(h.getVisibleRoute(), 'bookshelf');
  assert.equal(h.search.mode, 'idle');
  assert.equal(h.getLeaveDetailCount(), 1);
  assert.equal(h.getRefreshShelfCount(), 1);
  assert.deepEqual(
    h.state.published,
    [{ route: 'bookshelf', generation: h.navigation.snapshot().generation }],
    'exit must publish only the final bookshelf route atomically (never search with incremented generation)',
  );

  for (const sample of h.state.ownershipSamples) {
    assert.notEqual(
      sample.route === 'search' && sample.mode === 'idle' && sample.host === 'floatingFallback',
      true,
      `unexpected floatingFallback during search+idle at ${sample.stage}`,
    );
    assert.equal(
      sample.nativeKind !== 'none' && sample.host === 'floatingFallback',
      false,
      `native title bar and floating fallback cannot both be active at ${sample.stage}`,
    );
  }
  const finalSample = h.state.ownershipSamples.at(-1);
  assert.deepEqual(finalSample, {
    stage: `publish:bookshelf@${h.navigation.snapshot().generation}`,
    route: 'bookshelf',
    mode: 'idle',
    action: 'bookshelf',
    host: 'nativeTitleBar',
    nativeKind: 'bookshelf',
  });
});

test('results exit also transitions atomically and never pairs visible search actions with ineligible bookshelf state', async () => {
  const h = createHarness();
  h.journey.openSearch();
  h.journey.search('test-book');
  await setImmediate();
  assert.equal(h.getVisibleRoute(), 'search');
  assert.equal(h.search.mode, 'results');

  // Display eligibility vs interaction eligibility while on search route:
  assert.equal(
    h.journey.isInteractiveBookshelf(h.getVisibleGeneration(), h.owner as never, 1),
    false,
  );
  assert.deepEqual(
    resolveReaderRootTitleBarActionOwnership({
      route: h.getVisibleRoute(),
      bookshelfSearchMode: 'idle',
      preferences: normalizeReaderNavigationPreferences({ override: 'systemNative', renderMode: 'quality' }),
      appScheme: 'day',
      systemScheme: 'day',
      immersiveMaterialAvailable: true,
      foreground: true,
      covered: false,
      modalPresented: false,
    }),
    { action: 'none', host: 'none' },
  );

  h.state.published.length = 0;
  h.journey.back();
  assert.equal(h.getVisibleRoute(), 'bookshelf');
  assert.equal(h.search.mode, 'idle');
  assert.equal(h.state.published.length, 1);
  assert.equal(h.state.published[0]?.route, 'bookshelf');
  assert.equal(h.journey.isInteractiveBookshelf(h.getVisibleGeneration(), h.owner as never, 1), true);
});

test('rapid back followed immediately by re-open ignores stale onSettled callbacks from the previous session', () => {
  const h = createHarness();
  h.journey.openSearch();
  const firstIdentity = h.search.identity;
  const firstGeneration = h.getVisibleGeneration();
  const actions = h.journey.headerActions(h.owner as never, h.search.host);

  h.journey.back();
  assert.equal(h.getVisibleRoute(), 'bookshelf');

  h.journey.openSearch();
  const secondIdentity = h.search.identity;
  const secondGeneration = h.getVisibleGeneration();
  assert.notEqual(secondIdentity, firstIdentity);
  assert.ok(secondGeneration > firstGeneration);
  assert.equal(h.getVisibleRoute(), 'search');
  assert.equal(h.search.mode, 'input');

  h.state.emittedEvents.length = 0;
  actions.onSettled('idle', firstIdentity, firstGeneration, 1);
  actions.onSettled('input', firstIdentity, firstGeneration, 1);
  actions.onSettled('idle', secondIdentity, secondGeneration, 1);

  assert.equal(h.getVisibleRoute(), 'search');
  assert.equal(h.search.mode, 'input');
  assert.equal(h.search.identity, secondIdentity);
  assert.deepEqual(h.state.emittedEvents, []);

  // Current non-idle settled callback still reports search-surface-settled for instrumentation.
  actions.onSettled('input', secondIdentity, secondGeneration, 1);
  assert.equal(h.state.emittedEvents.length, 1);
  assert.equal(h.state.emittedEvents[0]?.kind, 'search-surface-settled');
});
