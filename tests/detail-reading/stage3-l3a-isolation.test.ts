import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKTS_UTIL_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
  },
});

const { ReadingPrefetchHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPrefetchHost.ts');
const { ReadingCommitPresentation } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReadingCommitPresentation.ets');
const { registerRuntimeOwnerAccessors } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const {
  clearReaderDirectoryBookStatesForRuntime,
  openReaderDirectoryNavigation,
  readerDirectoryAdmitRevision,
  readerDirectoryCollapsedIds,
  readerDirectoryNoteMissingNavigation,
  readerDirectoryObserveMissingNavigation,
  readerDirectoryObserveScrollCommand,
  readerDirectoryObserveScrollIntent,
  readerDirectoryQuerySignature,
  readerDirectorySaveViewportAnchor,
  readerDirectoryScopeKey,
  readerDirectorySignalScrollCommand,
  readerDirectorySignalScrollIntent,
  readerDirectoryTakeMissingNavigation,
  readerDirectoryToggleCollapsed,
  readerDirectoryViewportAnchor,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
const {
  DIRECTORY_PAGE_SIZE,
  ReaderDirectoryPageWindow,
  cacheReaderDirectoryNavigationPage,
  cachedDirectoryPage,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryPageCache.ts');
hooks.deregister();

function makeSession(sourceId: string, bookId: string): RemoteReadingSession {
  return {
    identity: { sourceId, bookId },
    book: { title: `Book ${bookId}`, author: 'Author' },
    sourceVersion: 'v1',
    acquisitionMode: 'online',
    contentKind: 'text',
    detailUrl: `https://example.test/${sourceId}/${bookId}`,
    tocUrl: `https://example.test/${sourceId}/${bookId}/toc`,
    hostRequirements: [],
    continuationVariables: [],
    catalogVersion: 'cat-1',
    contextVersion: 'ctx-1',
    entries: Array.from({ length: 6 }, (_, index) => ({
      index,
      title: `Chapter ${index}`,
      url: `https://example.test/${sourceId}/${bookId}/${index}`,
      variables: [],
    })),
  };
}

function makeLease(session: RemoteReadingSession, isCurrent: () => boolean) {
  let directory = session.entries.map((entry) => ({
    index: entry.index,
    title: entry.title,
    navigable: true,
    downloadState: 'missing' as const,
  }));
  return {
    isCurrent,
    displayedSession: () => session,
    directory: () => directory,
    projected: (next: typeof directory) => { directory = next; },
    refreshed: () => {},
    diagnostic: () => {},
  };
}

function makeRows(prefix: string, offset: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    nodeId: `${prefix}:${offset + i}`,
    title: `${prefix} ${offset + i}`,
    chapterIndex: offset + i,
    depth: 0,
    kind: 'target' as const,
    hasChildren: false,
    expanded: false,
  }));
}

test('L3A A1-12: late old reader retireSession() does not cancel active new reader prefetch on shared runtime', async () => {
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      observeDeepReadingPrefetchNetwork: () => () => {},
      deepReadingPrefetchNetworkAllowed: () => true,
    }),
    bookAcquisitions: () => ({
      observeForegroundReadingWork: () => () => {},
      hasForegroundReadingWork: () => false,
    }),
  } as unknown as Parameters<typeof registerRuntimeOwnerAccessors>[0] extends never ? never : any;

  let activeOwner: unknown = runtime;
  registerRuntimeOwnerAccessors(
    () => activeOwner as object,
    (owner) => owner === activeOwner,
  );

  const sessionOld = makeSession('src-a', 'book-old');
  const sessionNew = makeSession('src-b', 'book-new');
  const calls: Array<{ bookId: string; isCurrentAtStart: boolean; isCurrentAtFinish: boolean }> = [];
  const gates = new Map<string, PromiseWithResolvers<void>>();

  const host = new ReadingPrefetchHost(runtime, async (session, start, end, isCurrent) => {
    const isCurrentAtStart = isCurrent();
    const gate = Promise.withResolvers<void>();
    gates.set(session.identity.bookId, gate);
    await gate.promise;
    const isCurrentAtFinish = isCurrent();
    calls.push({ bookId: session.identity.bookId, isCurrentAtStart, isCurrentAtFinish });
    return {
      failedChapters: 0,
      entries: session.entries.slice(start, end).map((entry) => ({
        index: entry.index,
        title: entry.title,
        navigable: true,
        downloadState: 'completed' as const,
      })),
    };
  });

  const oldToken = host.createSessionToken();
  const newToken = host.createSessionToken();

  const oldPromise = host.prefetch(
    sessionOld,
    0,
    makeLease(sessionOld, () => true),
    'opportunistic',
    undefined,
    oldToken,
  );
  const newPromise = host.prefetch(
    sessionNew,
    0,
    makeLease(sessionNew, () => true),
    'reader',
    undefined,
    newToken,
  );

  // Wait until both in-flight loads have registered their gates (bounded).
  for (let i = 0; i < 200 && (!gates.has('book-old') || !gates.has('book-new')); i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(gates.has('book-old'), true, 'old prefetch gate must start');
  assert.equal(gates.has('book-new'), true, 'new prefetch gate must start');

  // Simulate old reader late dispose(): must ONLY cancel oldToken, never newToken.
  host.retireSession(oldToken);

  assert.equal(oldToken.isActive(), false);
  assert.equal(newToken.isActive(), true);

  gates.get('book-old')?.resolve();
  gates.get('book-new')?.resolve();
  await Promise.all([oldPromise, newPromise]);

  const oldCall = calls.find((c) => c.bookId === 'book-old');
  const newCall = calls.find((c) => c.bookId === 'book-new');
  assert.ok(oldCall, 'old prefetch should have started');
  assert.ok(newCall, 'new prefetch should have started');
  assert.equal(oldCall.isCurrentAtFinish, false, 'old reader token must be cancelled');
  assert.equal(newCall.isCurrentAtFinish, true, 'new reader in-flight prefetch must remain current after old retireSession');

  // Runtime-level retire() still cancels surviving work.
  gates.clear();
  calls.length = 0;
  const runtimeRetirePromise = host.prefetch(
    sessionNew,
    2,
    makeLease(sessionNew, () => true),
    'reader',
    undefined,
    newToken,
  );
  for (let i = 0; i < 200 && !gates.has('book-new'); i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(gates.has('book-new'), true, 'runtime retire test prefetch gate must start');
  host.retire();
  gates.get('book-new')?.resolve();
  await runtimeRetirePromise;
  assert.equal(calls[0]?.isCurrentAtFinish, false, 'runtime-level retire() must cancel all active work');
  activeOwner = undefined;
});

test('L3A A2-D2: dual-mounted directory windows protect live pages on clear() and isolate anchors/scroll signals', () => {
  const rtA = { name: 'rtA' } as unknown as ReadingGatewayRuntime;
  const rtB = { name: 'rtB' } as unknown as ReadingGatewayRuntime;
  clearReaderDirectoryBookStatesForRuntime(rtA);
  clearReaderDirectoryBookStatesForRuntime(rtB);

  const scope = readerDirectoryScopeKey('local', 'book-shared');
  const sharedView = {
    status: 'ready' as const,
    viewId: 'rev-1:1',
    runtimeScope: 100,
    scopeKey: scope,
    querySignature: readerDirectoryQuerySignature(),
    navigationRevision: 'rev-1',
    visibleTotal: 512,
    nodes: [],
  };

  const winOld = new ReaderDirectoryPageWindow();
  const winLive = new ReaderDirectoryPageWindow();
  winOld.bind(sharedView);
  winLive.bind(sharedView);

  cacheReaderDirectoryNavigationPage(sharedView, 0, {
    viewId: sharedView.viewId,
    visibleTotal: sharedView.visibleTotal,
    nodes: makeRows('ch', 0, DIRECTORY_PAGE_SIZE),
    nextOffset: DIRECTORY_PAGE_SIZE,
  });

  // Unmounting old surface must NOT wipe live surface's cached page.
  winOld.clear();
  assert.equal(
    cachedDirectoryPage(sharedView, 0)?.nodes.length,
    DIRECTORY_PAGE_SIZE,
    'surviving window must keep shared cached pages after old window clears',
  );

  // M4-6 rebindViewId still migrates pages cleanly while another window holds the old prefix.
  const reboundView = {
    ...sharedView,
    viewId: 'rev-1:2',
  };
  winLive.rebind(reboundView);
  assert.equal(
    cachedDirectoryPage(reboundView, 0)?.nodes.length,
    DIRECTORY_PAGE_SIZE,
    'rebind() must migrate pages to new viewId (M4-6)',
  );
  // Clearing the last owner removes the migrated cache entry.
  winLive.clear();
  assert.equal(cachedDirectoryPage(reboundView, 0), undefined);

  // Dual-mount anchors isolated by (runtime, surfaceId, windowId).
  const scopeA1 = { runtime: rtA, surfaceId: 'visit-1:surface-1', windowId: 'win-1' };
  const scopeA2 = { runtime: rtA, surfaceId: 'visit-1:surface-2', windowId: 'win-1' };
  const scopeB1 = { runtime: rtB, surfaceId: 'visit-1:surface-1', windowId: 'win-1' };
  const scopeAWin2 = { runtime: rtA, surfaceId: 'visit-1:surface-1', windowId: 'win-2' };

  const anchorA1 = {
    bookId: scope,
    navigationRevision: 'rev-1',
    viewId: 'v1',
    nodeId: 'n1',
    visibleIndex: 10,
    rowFraction: 0.25,
  };
  const anchorA2 = {
    bookId: scope,
    navigationRevision: 'rev-1',
    viewId: 'v1',
    nodeId: 'n2',
    visibleIndex: 42,
    rowFraction: 0.75,
  };
  const anchorB1 = {
    bookId: scope,
    navigationRevision: 'rev-1',
    viewId: 'v1',
    nodeId: 'n3',
    visibleIndex: 99,
    rowFraction: 0.5,
  };
  const anchorAWin2 = {
    bookId: scope,
    navigationRevision: 'rev-1',
    viewId: 'v1',
    nodeId: 'n4',
    visibleIndex: 7,
    rowFraction: 0.1,
  };

  readerDirectorySaveViewportAnchor(anchorA1, () => true, scopeA1);
  readerDirectorySaveViewportAnchor(anchorA2, () => true, scopeA2);
  readerDirectorySaveViewportAnchor(anchorB1, () => true, scopeB1);
  readerDirectorySaveViewportAnchor(anchorAWin2, () => true, scopeAWin2);

  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeA1)?.nodeId, 'n1');
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeA2)?.nodeId, 'n2');
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeB1)?.nodeId, 'n3');
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeAWin2)?.nodeId, 'n4');

  // Scroll intent/command notifications isolated by (runtime, surfaceId, windowId).
  let intentA1 = 0;
  let intentA2 = 0;
  let commandA1 = 0;
  let commandA2 = 0;
  const offIA1 = readerDirectoryObserveScrollIntent(scope, () => { intentA1 += 1; }, scopeA1);
  const offIA2 = readerDirectoryObserveScrollIntent(scope, () => { intentA2 += 1; }, scopeA2);
  const offCA1 = readerDirectoryObserveScrollCommand(scope, () => { commandA1 += 1; }, scopeA1);
  const offCA2 = readerDirectoryObserveScrollCommand(scope, () => { commandA2 += 1; }, scopeA2);
  try {
    readerDirectorySignalScrollIntent(scope, scopeA1);
    readerDirectorySignalScrollCommand(scope, scopeA1);
    assert.equal(intentA1, 1);
    assert.equal(intentA2, 0);
    assert.equal(commandA1, 1);
    assert.equal(commandA2, 0);
  } finally {
    offIA1();
    offIA2();
    offCA1();
    offCA2();
  }

  // Clearing rtA only clears rtA's anchors, leaving rtB untouched.
  clearReaderDirectoryBookStatesForRuntime(rtA);
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeA1), undefined);
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeB1)?.nodeId, 'n3');
});

test('L3A A1-12: ReadingCommitPresentation.retire() passes sessionToken through real production path', async () => {
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      observeDeepReadingPrefetchNetwork: () => () => {},
      deepReadingPrefetchNetworkAllowed: () => true,
    }),
    bookAcquisitions: () => ({
      observeForegroundReadingWork: () => () => {},
      hasForegroundReadingWork: () => false,
    }),
  } as any;

  let activeOwner: unknown = runtime;
  registerRuntimeOwnerAccessors(
    () => activeOwner as object,
    (owner) => owner === activeOwner,
  );

  const sharedHost = ReadingPrefetchHost.forRuntime(runtime);
  const origObserve = sharedHost.observeReading.bind(sharedHost);
  const origPrefetch = sharedHost.prefetch.bind(sharedHost);
  const origRetireSession = sharedHost.retireSession.bind(sharedHost);
  const origRetire = sharedHost.retire.bind(sharedHost);
  const origRetireDeep = sharedHost.retireDeepReading.bind(sharedHost);

  const observedTokens: unknown[] = [];
  const prefetchTokens: unknown[] = [];
  const retiredTokens: unknown[] = [];
  let runtimeRetireCalls = 0;
  let globalDeepRetireCalls = 0;

  sharedHost.observeReading = ((session, activity, lease, onShelf, token) => {
    observedTokens.push(token);
    return origObserve(session, activity, lease, onShelf, token);
  }) as typeof sharedHost.observeReading;
  sharedHost.prefetch = ((session, chapter, lease, mode, canDispatch, token) => {
    prefetchTokens.push(token);
    return origPrefetch(session, chapter, lease, mode, canDispatch, token);
  }) as typeof sharedHost.prefetch;
  sharedHost.retireSession = ((token) => {
    retiredTokens.push(token);
    return origRetireSession(token);
  }) as typeof sharedHost.retireSession;
  sharedHost.retire = (() => {
    runtimeRetireCalls += 1;
    return origRetire();
  }) as typeof sharedHost.retire;
  sharedHost.retireDeepReading = (() => {
    globalDeepRetireCalls += 1;
    return origRetireDeep();
  }) as typeof sharedHost.retireDeepReading;

  const makePresentation = (session: RemoteReadingSession) => {
    const entry = {
      book: { sourceId: session.identity.sourceId, bookId: session.identity.bookId, sourceName: 'Src' },
      session,
      toc: session.entries.map((e) => ({ index: e.index, title: e.title, navigable: true, downloadState: 'missing' as const })),
      sessionGeneration: 1,
      contentKind: 'text' as const,
      inBookshelf: true,
      offlineOperationActive: false,
    };
    const scene = {
      owner: runtime,
      retired: false,
      navigation: 1,
      mounting: 1,
      active: true,
      readyGeneration: 1,
    };
    return new ReadingCommitPresentation({
      entry: () => entry as any,
      scene: () => scene as any,
      ownsRuntime: (o: unknown) => o === runtime,
      readerSwitchPresentationOwns: () => false,
      finalize: () => undefined,
      cleanup: () => {},
      sourceName: (_id: string, name: string) => name,
      applyRefreshedSession: () => {},
      refreshShelf: () => {},
      notifyFileNavigation: () => {},
      diagnostic: () => {},
    });
  };

  try {
    const sessionA = makeSession('src-a', 'book-commit-a');
    const sessionB = makeSession('src-b', 'book-commit-b');
    const commitA = makePresentation(sessionA);
    const commitB = makePresentation(sessionB);

    commitA.observeReading('src-a', 'book-commit-a', { chapterIndex: 0, chapterOffset: 0, active: false, playing: false });
    commitB.observeReading('src-b', 'book-commit-b', { chapterIndex: 0, chapterOffset: 0, active: false, playing: false });

    assert.equal(observedTokens.length, 2);
    assert.ok(observedTokens[0], 'commitA must pass a sessionToken to observeReading');
    assert.ok(observedTokens[1], 'commitB must pass a sessionToken to observeReading');
    assert.notEqual(observedTokens[0], observedTokens[1], 'two sessions must hold distinct sessionTokens');

    // Retiring commitA cancels ONLY commitA's token; never calls runtime retire() or global retireDeepReading().
    commitA.retire();
    assert.deepEqual(retiredTokens, [observedTokens[0]]);
    assert.equal((observedTokens[0] as { isActive: () => boolean }).isActive(), false);
    assert.equal((observedTokens[1] as { isActive: () => boolean }).isActive(), true);
    assert.equal(runtimeRetireCalls, 0, 'ReadingCommitPresentation.retire() must never call runtime-level retire()');
    assert.equal(globalDeepRetireCalls, 0, 'ReadingCommitPresentation.retire() must never call global retireDeepReading()');

    // A ReadingCommitPresentation that never initiated reader-owned prefetch (token === undefined)
    // must also never call global retireDeepReading() when retired.
    const idleCommit = makePresentation(makeSession('src-c', 'book-commit-idle'));
    idleCommit.retire();
    assert.equal(runtimeRetireCalls, 0, 'idle ReadingCommitPresentation.retire() must never call runtime-level retire()');
    assert.equal(globalDeepRetireCalls, 0, 'idle ReadingCommitPresentation.retire() must never call global retireDeepReading()');
  } finally {
    sharedHost.observeReading = origObserve;
    sharedHost.prefetch = origPrefetch;
    sharedHost.retireSession = origRetireSession;
    sharedHost.retire = origRetire;
    sharedHost.retireDeepReading = origRetireDeep;
    activeOwner = undefined;
  }
});

test('L3A A1-12 (deep): active same-book session B is not disrupted by old session A active:false, and retireSession(tokenB) cancels only B', async () => {
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      observeDeepReadingPrefetchNetwork: () => () => {},
      deepReadingPrefetchNetworkAllowed: () => true,
    }),
    bookAcquisitions: () => ({
      observeForegroundReadingWork: () => () => {},
      hasForegroundReadingWork: () => false,
    }),
  } as any;

  let activeOwner: unknown = runtime;
  registerRuntimeOwnerAccessors(
    () => activeOwner as object,
    (owner) => owner === activeOwner,
  );

  const sameBook = makeSession('src-same', 'book-same');
  const gates = new Map<string, PromiseWithResolvers<void>>();
  const seen: Array<{ chapterIndex: number; currentAtFinish: boolean }> = [];
  const host = new ReadingPrefetchHost(runtime, async (session, start, end, isCurrent) => {
    const gate = Promise.withResolvers<void>();
    gates.set(`ch-${start}`, gate);
    await gate.promise;
    seen.push({ chapterIndex: start, currentAtFinish: isCurrent() });
    return {
      failedChapters: 0,
      entries: session.entries.slice(start, end).map((entry) => ({
        index: entry.index,
        title: entry.title,
        navigable: true,
        downloadState: 'completed' as const,
      })),
    };
  });

  const tokenA = host.createSessionToken();
  const tokenB = host.createSessionToken();
  const origRetireDeep = host.retireDeepReading.bind(host);
  let retireDeepCalls = 0;
  host.retireDeepReading = (() => {
    retireDeepCalls += 1;
    return origRetireDeep();
  }) as typeof host.retireDeepReading;
  const origInterruptDeep = (host as any).interruptDeep.bind(host);
  let interruptDeepCalls = 0;
  (host as any).interruptDeep = () => {
    interruptDeepCalls += 1;
    return origInterruptDeep();
  };

  try {
    // Session A starts active deep observation on the book.
    host.observeReading(sameBook, { chapterIndex: 0, chapterOffset: 0, active: true, playing: false },
      makeLease(sameBook, () => true), () => true, tokenA);
    // Session B takes over the same book with its own sessionToken.
    host.observeReading(sameBook, { chapterIndex: 3, chapterOffset: 0, active: true, playing: false },
      makeLease(sameBook, () => true), () => true, tokenB);
    const interruptsAfterB = interruptDeepCalls;

    // Old session A sends active: false with tokenA -> must early-return without interrupting B's deep window!
    host.observeReading(sameBook, { chapterIndex: 0, chapterOffset: 0, active: false, playing: false },
      makeLease(sameBook, () => true), () => true, tokenA);
    assert.equal(interruptDeepCalls, interruptsAfterB, 'old session A active:false must not interrupt live session B deep window');

    // Retiring A must NOT call retireDeepReading() because B owns the active deep window.
    host.retireSession(tokenA);
    assert.equal(tokenA.isActive(), false);
    assert.equal(tokenB.isActive(), true);
    assert.equal(retireDeepCalls, 0, 'retireSession(tokenA) must not retire session B deep window');

    // Retiring B MUST retire B's active deep window exactly once.
    host.retireSession(tokenB);
    assert.equal(tokenB.isActive(), false);
    assert.equal(retireDeepCalls, 1, 'retireSession(tokenB) must retire session B deep window');
  } finally {
    host.retireDeepReading = origRetireDeep;
    (host as any).interruptDeep = origInterruptDeep;
    for (const gate of gates.values()) gate.resolve();
    activeOwner = undefined;
  }
});

test('L3A A1-12: ReadingCommitPresentation.retire() still cancels in-flight prefetch after ownsRuntime turns false', () => {
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      observeDeepReadingPrefetchNetwork: () => () => {},
      deepReadingPrefetchNetworkAllowed: () => true,
    }),
    bookAcquisitions: () => ({
      observeForegroundReadingWork: () => () => {},
      hasForegroundReadingWork: () => false,
    }),
  } as any;

  let activeOwner: unknown = runtime;
  let owns = true;
  registerRuntimeOwnerAccessors(
    () => activeOwner as object,
    (owner) => owner === activeOwner,
  );

  const sharedHost = ReadingPrefetchHost.forRuntime(runtime);
  const origRetireSession = sharedHost.retireSession.bind(sharedHost);
  const retiredTokens: unknown[] = [];
  sharedHost.retireSession = ((token) => {
    retiredTokens.push(token);
    return origRetireSession(token);
  }) as typeof sharedHost.retireSession;

  const session = makeSession('src-switch', 'book-switch');
  const entry = {
    book: { sourceId: session.identity.sourceId, bookId: session.identity.bookId, sourceName: 'Src' },
    session,
    toc: session.entries.map((e) => ({ index: e.index, title: e.title, navigable: true, downloadState: 'missing' as const })),
    sessionGeneration: 1,
    contentKind: 'text' as const,
    inBookshelf: true,
    offlineOperationActive: false,
  };
  const scene = {
    owner: runtime,
    retired: false,
    navigation: 1,
    mounting: 1,
    active: true,
    readyGeneration: 1,
  };

  try {
    const commit = new ReadingCommitPresentation({
      entry: () => entry as any,
      scene: () => scene as any,
      ownsRuntime: () => owns,
      readerSwitchPresentationOwns: () => false,
      finalize: () => undefined,
      cleanup: () => {},
      sourceName: (_id: string, name: string) => name,
      applyRefreshedSession: () => {},
      refreshShelf: () => {},
      notifyFileNavigation: () => {},
      diagnostic: () => {},
    });
    commit.observeReading(session.identity.sourceId, session.identity.bookId,
      { chapterIndex: 0, chapterOffset: 0, active: false, playing: false });

    // Simulate runtime loss/switch before retire(): must NOT throw or skip retireSession!
    owns = false;
    activeOwner = undefined;
    commit.retire();
    assert.equal(retiredTokens.length, 1);
    assert.equal((retiredTokens[0] as { isActive: () => boolean }).isActive(), false);
  } finally {
    sharedHost.retireSession = origRetireSession;
    activeOwner = undefined;
  }
});

test('L3A A2-D2: openReaderDirectoryNavigation & toggleCollapsed isolate booksByRuntime and clear scoped anchors on locateCurrent/revision drift', async () => {
  const rtA = { name: 'dir-rtA' } as unknown as ReadingGatewayRuntime;
  const rtB = { name: 'dir-rtB' } as unknown as ReadingGatewayRuntime;
  clearReaderDirectoryBookStatesForRuntime(rtA);
  clearReaderDirectoryBookStatesForRuntime(rtB);

  const scope = readerDirectoryScopeKey('local', 'book-iso');
  const scopeA = { runtime: rtA, surfaceId: 's1', windowId: 'w1' };
  const scopeB = { runtime: rtB, surfaceId: 's1', windowId: 'w1' };

  readerDirectoryToggleCollapsed(scope, 'rev-1', 'vol-a', () => true, rtA);
  readerDirectoryToggleCollapsed(scope, 'rev-1', 'vol-b', () => true, rtB);
  assert.deepEqual(readerDirectoryCollapsedIds(scope, rtA), ['vol-a']);
  assert.deepEqual(readerDirectoryCollapsedIds(scope, rtB), ['vol-b']);

  const anchor = {
    bookId: scope,
    navigationRevision: 'rev-1',
    viewId: 'v1',
    nodeId: 'n1',
    visibleIndex: 5,
    rowFraction: 0.2,
  };
  readerDirectorySaveViewportAnchor(anchor, () => true, scopeA);
  readerDirectorySaveViewportAnchor({ ...anchor, nodeId: 'n2' }, () => true, scopeB);

  // locateCurrent on rtA clears rtA's scoped anchor while keeping rtB's anchor and folds intact.
  const seenCollapsedA: string[][] = [];
  const gatewayA = {
    open: async (query: { collapsedNodeIds?: string[] }) => {
      seenCollapsedA.push((query.collapsedNodeIds ?? []).slice());
      return {
        status: 'ready' as const,
        viewId: 'v2',
        navigationRevision: 'rev-1',
        visibleTotal: 10,
        nodes: [],
      };
    },
    page: async () => { throw new Error('unused'); },
    resolveTarget: async () => { throw new Error('unused'); },
  };
  await openReaderDirectoryNavigation(gatewayA, { sourceId: 'local', bookId: 'book-iso', locateCurrent: true }, () => true, undefined, rtA);
  assert.deepEqual(seenCollapsedA, [['vol-a']], 'openReaderDirectoryNavigation must read folds from rtA booksByRuntime');
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeA), undefined, 'locateCurrent must clear rtA scoped anchor');
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeB)?.nodeId, 'n2', 'locateCurrent on rtA must keep rtB anchor');

  // Revision drift on rtA clears rtA anchor and folds, keeping rtB untouched.
  readerDirectorySaveViewportAnchor(anchor, () => true, scopeA);
  assert.equal(readerDirectoryAdmitRevision(scope, 'rev-2', rtA), false);
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeA), undefined);
  assert.deepEqual(readerDirectoryCollapsedIds(scope, rtA), []);
  assert.deepEqual(readerDirectoryCollapsedIds(scope, rtB), ['vol-b']);
  assert.equal(readerDirectoryViewportAnchor(scope, () => true, scopeB)?.nodeId, 'n2');
});

test('L3A B-3 (#08): shared same-book same-chapter prefetch keeps alive for B when A retires, fans out to B, and cancels only when both retire', async () => {
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      observeDeepReadingPrefetchNetwork: () => () => {},
      deepReadingPrefetchNetworkAllowed: () => true,
    }),
    bookAcquisitions: () => ({
      observeForegroundReadingWork: () => () => {},
      hasForegroundReadingWork: () => false,
    }),
  } as any;

  let activeOwner: unknown = runtime;
  registerRuntimeOwnerAccessors(
    () => activeOwner as object,
    (owner) => owner === activeOwner,
  );

  const sharedSession = makeSession('src-shared', 'book-shared-ch');
  let loadCount = 0;
  let capturedIsCurrent: (() => boolean) | undefined;
  const gate = Promise.withResolvers<void>();

  const host = new ReadingPrefetchHost(runtime, async (session, start, end, isCurrent) => {
    loadCount += 1;
    capturedIsCurrent = isCurrent;
    await gate.promise;
    return {
      failedChapters: 0,
      entries: session.entries.slice(start, end).map((entry) => ({
        index: entry.index,
        title: entry.title,
        navigable: true,
        downloadState: 'completed' as const,
      })),
    };
  });

  const tokenA = host.createSessionToken();
  const tokenB = host.createSessionToken();
  let projectedA = 0;
  let projectedB = 0;

  const baseLeaseA = makeLease(sharedSession, () => true);
  const leaseA = {
    ...baseLeaseA,
    projected: (next: Parameters<typeof baseLeaseA.projected>[0]) => {
      projectedA += 1;
      baseLeaseA.projected(next);
    },
  };
  const baseLeaseB = makeLease(sharedSession, () => true);
  const leaseB = {
    ...baseLeaseB,
    projected: (next: Parameters<typeof baseLeaseB.projected>[0]) => {
      projectedB += 1;
      baseLeaseB.projected(next);
    },
  };

  // Concurrent same-book same-chapter reader prefetches must coalesce to one loadWindow.
  const promiseA = host.prefetch(sharedSession, 0, leaseA, 'reader', undefined, tokenA);
  const promiseB = host.prefetch(sharedSession, 0, leaseB, 'reader', undefined, tokenB);

  for (let i = 0; i < 200 && capturedIsCurrent === undefined; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(loadCount, 1, 'same-book same-chapter prefetch must coalesce into 1 loadWindow call');
  assert.ok(capturedIsCurrent, 'loadWindow must have received isCurrent');
  assert.equal(capturedIsCurrent(), true);

  // Retiring A while in flight MUST keep the shared request alive for B.
  host.retireSession(tokenA);
  assert.equal(capturedIsCurrent(), true, 'shared loadWindow isCurrent() must stay true while consumer B is alive');

  gate.resolve();
  await Promise.all([promiseA, promiseB]);
  assert.equal(loadCount, 1, 'only 1 download must have executed');
  assert.equal(projectedA, 0, 'retired consumer A must not receive projection');
  assert.equal(projectedB, 1, 'surviving consumer B must receive complete prefetch projection');

  // Now verify that when BOTH consumers retire while in flight, isCurrent() turns false immediately.
  const tokenC = host.createSessionToken();
  const tokenD = host.createSessionToken();
  const gate2 = Promise.withResolvers<void>();
  let loadCount2 = 0;
  let capturedIsCurrent2: (() => boolean) | undefined;
  const host2 = new ReadingPrefetchHost(runtime, async (session, start, end, isCurrent) => {
    loadCount2 += 1;
    capturedIsCurrent2 = isCurrent;
    await gate2.promise;
    return {
      failedChapters: 0,
      entries: session.entries.slice(start, end).map((entry) => ({
        index: entry.index,
        title: entry.title,
        navigable: true,
        downloadState: 'completed' as const,
      })),
    };
  });
  const pC = host2.prefetch(sharedSession, 0, makeLease(sharedSession, () => true), 'reader', undefined, tokenC);
  const pD = host2.prefetch(sharedSession, 0, makeLease(sharedSession, () => true), 'reader', undefined, tokenD);
  for (let i = 0; i < 200 && capturedIsCurrent2 === undefined; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(loadCount2, 1);
  assert.ok(capturedIsCurrent2);
  host2.retireSession(tokenC);
  assert.equal(capturedIsCurrent2(), true, 'still alive while D is active');
  host2.retireSession(tokenD);
  assert.equal(capturedIsCurrent2(), false, 'must become false immediately once both C and D retire');
  gate2.resolve();
  await Promise.all([pC, pD]);

  activeOwner = undefined;
});

test('L3A D1-B5: navigationBackfillObservers isolate same bookId across sources, runtimes, and multiple subscribers', async () => {
  const rtA = { name: 'rtA' } as unknown as ReadingGatewayRuntime;
  const rtB = { name: 'rtB' } as unknown as ReadingGatewayRuntime;
  clearReaderDirectoryBookStatesForRuntime(rtA);
  clearReaderDirectoryBookStatesForRuntime(rtB);

  const hits: string[] = [];
  const offSrc1A = readerDirectoryObserveMissingNavigation(
    'same-book',
    () => { hits.push('rtA:src-1:sub-a'); return Promise.resolve({ status: 'ready' }); },
    'src-1',
    rtA,
  );
  const offSrc1B = readerDirectoryObserveMissingNavigation(
    'same-book',
    () => { hits.push('rtA:src-1:sub-b'); return Promise.resolve({ status: 'ready' }); },
    'src-1',
    rtA,
  );
  const offSrc2 = readerDirectoryObserveMissingNavigation(
    'same-book',
    () => { hits.push('rtA:src-2'); return Promise.resolve({ status: 'ready' }); },
    'src-2',
    rtA,
  );
  const offRtB = readerDirectoryObserveMissingNavigation(
    'same-book',
    () => { hits.push('rtB:src-1'); return Promise.resolve({ status: 'ready' }); },
    'src-1',
    rtB,
  );

  try {
    // Trigger src-1 on rtA: hits both rtA src-1 subscribers, never src-2 or rtB.
    await readerDirectoryNoteMissingNavigation('same-book', 'navigationMissingOrStale', false, 'src-1', rtA);
    assert.deepEqual(hits, ['rtA:src-1:sub-a', 'rtA:src-1:sub-b']);
    assert.equal(readerDirectoryTakeMissingNavigation('same-book', 'src-1', rtA), true);
    assert.equal(readerDirectoryTakeMissingNavigation('same-book', 'src-2', rtA), false);

    // Unsubscribing sub-a must NOT clear sub-b or src-2.
    hits.length = 0;
    offSrc1A();
    await readerDirectoryNoteMissingNavigation('same-book', 'navigationMissingOrStale', false, 'src-1', rtA);
    assert.deepEqual(hits, ['rtA:src-1:sub-b']);

    // Trigger src-2 on rtA: hits only src-2.
    hits.length = 0;
    await readerDirectoryNoteMissingNavigation('same-book', 'navigationMissingOrStale', false, 'src-2', rtA);
    assert.deepEqual(hits, ['rtA:src-2']);

    // Trigger src-1 on rtB: hits only rtB.
    hits.length = 0;
    await readerDirectoryNoteMissingNavigation('same-book', 'navigationMissingOrStale', false, 'src-1', rtB);
    assert.deepEqual(hits, ['rtB:src-1']);
  } finally {
    offSrc1A();
    offSrc1B();
    offSrc2();
    offRtB();
  }
});
