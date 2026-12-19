import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_OHOS_URL_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderWindowCoordinator':
      'export const ReaderWindowChromeStyle = {}; export class ReaderWindowCoordinator { static metrics() { return { width: 390, height: 844, densityPixels: 1, fontScale: 1 }; } }',
    '/ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } onFrame(t) { this.cb(t); } }',
  },
});
const { ReadingCommit } = await import('../../entry/src/main/ets/features/reading/application/ReadingCommit.ts');
const { ReadingCommitPresentation } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReadingCommitPresentation.ets');
const { ReadingPrefetchHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPrefetchHost.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
const { ReadingChapterWindow } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { registerRuntimeOwnerAccessors } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
hooks.deregister();

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function settle(rounds: number = 8): Promise<void> {
  return (async (): Promise<void> => {
    for (let index = 0; index < rounds; index += 1) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  })();
}

async function waitFor(observed: () => boolean, rounds: number = 400): Promise<void> {
  for (let index = 0; index < rounds && !observed(); index += 1) {
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.equal(observed(), true);
}

function remoteSession(bookId: string, chapterCount: number,
  overrides: Partial<RemoteReadingSession> = {}): RemoteReadingSession {
  const session: RemoteReadingSession = {
    identity: { sourceId: 'remote', bookId },
    book: { title: `Book ${bookId}`, author: 'Author' },
    sourceVersion: 'source-v1',
    acquisitionMode: 'online',
    contentKind: 'text',
    detailUrl: `https://example.test/${bookId}`,
    tocUrl: `https://example.test/${bookId}/toc`,
    hostRequirements: [],
    continuationVariables: [],
    catalogVersion: 'catalog-1',
    contextVersion: 'context-1',
    entries: Array.from({ length: chapterCount }, (_, index) => ({
      index,
      title: `Chapter ${index}`,
      url: `https://example.test/${bookId}/${index}`,
      variables: [],
    })),
    ...overrides,
  };
  return session;
}

function appendedSession(base: RemoteReadingSession, extra: number, catalogVersion: string,
  contextVersion: string): RemoteReadingSession {
  const offset = base.entries.length;
  return {
    ...base,
    catalogVersion,
    contextVersion,
    entries: [
      ...base.entries,
      ...Array.from({ length: extra }, (_, index) => ({
        index: offset + index,
        title: `Chapter ${offset + index}`,
        url: `https://example.test/${base.identity.bookId}/${offset + index}`,
        variables: [],
      })),
    ],
  };
}

function directoryOf(session: RemoteReadingSession):
  Array<{ index: number; title: string; navigable: boolean; downloadState?: string }> {
  return session.entries.map(entry => ({ index: entry.index, title: entry.title, navigable: true }));
}

function createPresentation(runtime: unknown, session: RemoteReadingSession, contentKind: 'text' | 'manga' = 'text') {
  const entry = {
    book: { sourceId: session.identity.sourceId, bookId: session.identity.bookId, sourceName: 'Source' },
    session: session as RemoteReadingSession | undefined,
    toc: directoryOf(session),
    sessionGeneration: 1,
    contentKind,
    inBookshelf: true,
    offlineOperationActive: false,
  };
  const scene = { owner: runtime, retired: false, navigation: 1, mounting: 1, active: true, readyGeneration: 1 };
  const diagnostics: Array<{ stage: string; message: string }> = [];
  const applied: RemoteReadingSession[] = [];
  const state = { shelfRefresh: 0, fileNavigation: 0 };
  const presentation = new ReadingCommitPresentation({
    entry: () => entry as never,
    scene: () => scene as never,
    ownsRuntime: (owner: unknown) => owner === runtime,
    readerSwitchPresentationOwns: () => false,
    finalize: () => undefined,
    cleanup: () => {},
    sourceName: (_sourceId: string, name: string) => name,
    applyRefreshedSession: (refreshed: RemoteReadingSession) => {
      applied.push(refreshed);
      entry.session = refreshed;
      entry.toc = directoryOf(refreshed);
    },
    refreshShelf: () => { state.shelfRefresh += 1; },
    notifyFileNavigation: () => { state.fileNavigation += 1; },
    diagnostic: (stage: string, message: string) => { diagnostics.push({ stage, message }); },
  });
  return { presentation, entry, scene, diagnostics, applied, state };
}

test('first reader position settles a completed detail switch without a second reader notification', () => {
  const transaction = {
    transactionId: 'detail-switch-1', fromSourceId: 'previous', fromBookId: 'old-book',
    targetSourceId: 'remote', targetBookId: 'detail-switch', targetChapterIndex: 3, createdAt: 12,
  };
  const cleanups: string[][] = [];
  const presentation = new ReadingCommitPresentation({
    entry: () => ({ book: { sourceId: 'remote', bookId: 'detail-switch', sourceName: 'New source' },
      contentKind: 'text' } as never),
    scene: () => ({ owner: undefined, retired: false, navigation: 1, mounting: 1, active: true, readyGeneration: 1 }),
    ownsRuntime: () => false,
    readerSwitchPresentationOwns: () => false,
    finalize: () => transaction,
    cleanup: (sourceId, bookId) => { cleanups.push([sourceId, bookId]); },
    sourceName: (_, name) => name,
    applyRefreshedSession: () => {},
    refreshShelf: () => {},
    notifyFileNavigation: () => {},
    diagnostic: () => {},
  });
  presentation.accept(new ReadingCommit('remote', 'detail-switch', 3, 0, 0, 'location', 0, transaction.transactionId));
  assert.deepEqual(cleanups, [['previous', 'old-book']]);
  assert.equal(presentation.completion, undefined);
});

test('accepted reading progress prefetches the real immediate window, skips Core-owned chapters and coalesces repeats', async () => {
  const session = remoteSession('book-prefetch', 8);
  const prefetchCalls: Array<{ range: [number, number]; priority: unknown }> = [];
  const statusCalls: Array<Record<string, unknown>> = [];
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      captureMangaImageContentValidity: () => () => true,
    }),
    bookAcquisitions: () => ({
      request: async (method: string, params: Record<string, unknown>) => {
        if (method === 'cache.book.status') {
          statusCalls.push(params);
          return {
            data: {
              sourceId: 'remote',
              bookId: 'book-prefetch',
              chapters: session.entries.map((entry, index) => ({
                chapterIndex: index,
                title: entry.title,
                url: entry.url,
                state: index === 2 ? 'cached' : index === 4 ? 'queued' : 'missing',
                cachedBytes: index === 2 ? 128 : 0,
                navigable: true,
              })),
            },
          };
        }
        if (method === 'cache.book.prefetch') {
          const range = params['chapterRange'] as [number, number];
          prefetchCalls.push({ range, priority: params['priority'] });
          return {
            data: {
              sourceId: 'remote',
              bookId: 'book-prefetch',
              chapterRange: range,
              materializations: [{ chapterIndex: range[0], token: `token-${range[0]}`, hasImages: false }],
            },
          };
        }
        if (method === 'cache.chapter.materialization.report') {
          return {
            data: {
              sourceId: 'remote',
              bookId: 'book-prefetch',
              chapterIndex: params['chapterIndex'],
              state: params['outcome'],
              retainedCachedBody: true,
            },
          };
        }
        throw new Error(`unexpected background request ${method}`);
      },
    }),
    request: async (method: string) => { throw new Error(`unexpected foreground request ${method}`); },
  };
  registerRuntimeOwnerAccessors(() => runtime, candidate => candidate === runtime);
  const harness = createPresentation(runtime, session);
  const commit = new ReadingCommit('remote', 'book-prefetch', 3, 0, 0, 'location', 280);

  harness.presentation.accept(commit);
  await waitFor(() => prefetchCalls.length === 3 && harness.entry.toc[2]?.downloadState === 'cached');
  await settle();

  // Chapter 3 sits at position 3 in an 8-entry catalog: the immediate window is [1, 6),
  // and Core-owned cached (2) / reserved queued (4) chapters are not re-requested.
  assert.deepEqual(prefetchCalls.map(call => call.range), [[1, 2], [3, 4], [5, 6]]);
  assert.deepEqual(prefetchCalls.map(call => call.priority), [-1, -1, -1]);
  assert.equal(harness.entry.toc[2]?.downloadState, 'cached');
  assert.equal(harness.entry.toc[4]?.downloadState, 'queued');
  assert.equal(statusCalls.length > 0, true);
  assert.equal(harness.state.fileNavigation, 1);

  // The host completed the exact window with unfinished entries and keeps a 30s retry fence.
  harness.presentation.accept(commit);
  await settle(16);
  assert.equal(prefetchCalls.length, 3);
  assert.equal(harness.state.fileNavigation, 2);

  // Manga sessions never enter the text prefetch window.
  const manga = remoteSession('book-manga', 8, { contentKind: 'manga' });
  const mangaHarness = createPresentation(runtime, manga, 'manga');
  mangaHarness.presentation.accept(new ReadingCommit('remote', 'book-manga', 3, 0, 0, 'location', 280));
  await settle(16);
  assert.equal(prefetchCalls.length, 3);
  assert.equal(mangaHarness.state.fileNavigation, 1);
});

test('near-end catalog refresh honors the real distance, manga exclusion, per-book keys, in-flight and 10-minute/30-second fences', async (t) => {
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);
  const acquisitions: Array<{ bookId: string; forceRefresh: unknown; sourceVersion: unknown }> = [];
  let pending: Deferred<RemoteReadingSession> | undefined;
  let mode: 'pending' | 'reject' | 'append' | 'incompatible' = 'pending';
  let nextCatalog = 2;
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({
      captureContentValidity: () => () => true,
      captureMangaImageContentValidity: () => () => true,
    }),
    supportsCoreCapability: () => true,
    bookAcquisitions: () => ({
      acquireBook: (seed: { bookId: string; sourceVersion?: string }, options: { forceRefresh?: boolean }) => {
        acquisitions.push({ bookId: seed.bookId, forceRefresh: options.forceRefresh, sourceVersion: seed.sourceVersion });
        if (mode === 'reject') return Promise.reject(new Error('catalog refresh failed'));
        const base = currentBase(seed.bookId);
        if (mode === 'incompatible') {
          return Promise.resolve({ ...base, catalogVersion: `catalog-bad-${nextCatalog}`, contextVersion: `context-bad-${nextCatalog}`,
            entries: base.entries.slice(0, base.entries.length - 1) });
        }
        if (mode === 'append') {
          const refreshed = appendedSession(base, 1, `catalog-${nextCatalog}`, `context-${nextCatalog}`);
          nextCatalog += 1;
          bases.set(seed.bookId, refreshed);
          return Promise.resolve(refreshed);
        }
        pending = Promise.withResolvers<RemoteReadingSession>();
        return pending.promise;
      },
    }),
    request: async () => ({ data: {} }),
  };
  registerRuntimeOwnerAccessors(() => runtime, candidate => candidate === runtime);
  const sessionA = remoteSession('book-a', 8);
  const sessionB = remoteSession('book-b', 5);
  const sessionC = remoteSession('book-c', 4);
  const bases = new Map<string, RemoteReadingSession>([
    ['book-a', sessionA], ['book-b', sessionB], ['book-c', sessionC],
  ]);
  function currentBase(bookId: string): RemoteReadingSession {
    return bases.get(bookId) ?? sessionA;
  }
  const harness = createPresentation(runtime, sessionA);

  // Distance is counted in readable catalog positions, and manga never refreshes.
  harness.presentation.refreshNearEnd(sessionA, 3);
  harness.entry.session = { ...sessionA, contentKind: 'manga' };
  harness.entry.book = { sourceId: 'remote', bookId: 'book-a', sourceName: 'Source' };
  harness.presentation.refreshNearEnd({ ...sessionA, contentKind: 'manga' }, 7);
  harness.entry.session = sessionA;
  harness.entry.toc = directoryOf(sessionA);
  await settle();
  assert.equal(acquisitions.length, 0);

  // Remaining readable chapters <= 3 opens exactly one in-flight refresh.
  mode = 'pending';
  harness.presentation.refreshNearEnd(sessionA, 4);
  harness.presentation.refreshNearEnd(sessionA, 4);
  assert.equal(acquisitions.length, 1);
  assert.deepEqual(acquisitions[0], { bookId: 'book-a', forceRefresh: true, sourceVersion: 'source-v1' });

  const refreshedA = appendedSession(sessionA, 1, 'catalog-2', 'context-2');
  bases.set('book-a', refreshedA);
  pending?.resolve(refreshedA);
  await waitFor(() => harness.applied.length === 1);
  await settle();
  assert.equal(harness.applied[0], refreshedA);
  assert.equal(harness.state.shelfRefresh, 1);
  assert.deepEqual(harness.diagnostics, []);

  // Confirmed within 10 minutes suppresses this book, while another book keeps its own key.
  harness.presentation.refreshNearEnd(refreshedA, 5);
  await settle();
  assert.equal(acquisitions.length, 1);

  harness.entry.book = { sourceId: 'remote', bookId: 'book-b', sourceName: 'Source' };
  harness.entry.session = sessionB;
  harness.entry.toc = directoryOf(sessionB);
  mode = 'append';
  harness.presentation.refreshNearEnd(sessionB, 4);
  await waitFor(() => harness.applied.length === 2);
  await settle();
  assert.equal(acquisitions.length, 2);
  assert.equal(acquisitions[1].bookId, 'book-b');
  assert.equal(harness.applied[1].identity.bookId, 'book-b');
  assert.equal(harness.applied[1].entries.length, 6);

  harness.entry.book = { sourceId: 'remote', bookId: 'book-a', sourceName: 'Source' };
  harness.entry.session = refreshedA;
  harness.entry.toc = directoryOf(refreshedA);
  harness.presentation.refreshNearEnd(refreshedA, 5);
  await settle();
  assert.equal(acquisitions.length, 2);

  // The confirmed 10-minute window is inclusive at its boundary, then a failure owns a 30s retry fence.
  now += 10 * 60 * 1000 - 1;
  harness.presentation.refreshNearEnd(refreshedA, 5);
  await settle();
  assert.equal(acquisitions.length, 2);
  now += 1;
  mode = 'reject';
  harness.presentation.refreshNearEnd(refreshedA, 5);
  await waitFor(() => harness.diagnostics.length === 1);
  await settle();
  assert.equal(acquisitions.length, 3);
  assert.equal(harness.diagnostics[0].stage, 'catalog');
  assert.match(harness.diagnostics[0].message, /catalog refresh failed/);

  now += 30 * 1000 - 1;
  mode = 'append';
  harness.presentation.refreshNearEnd(refreshedA, 5);
  await settle();
  assert.equal(acquisitions.length, 3);
  now += 1;
  harness.presentation.refreshNearEnd(refreshedA, 5);
  await waitFor(() => harness.applied.length === 3);
  await settle();
  assert.equal(acquisitions.length, 4);
  const refreshedA2 = harness.applied[2];
  assert.equal(refreshedA2.entries.length, 10);
  bases.set('book-a', refreshedA2);

  // A refreshed catalog that cannot append to the mounted session is rejected with a reopen diagnostic.
  harness.entry.book = { sourceId: 'remote', bookId: 'book-c', sourceName: 'Source' };
  harness.entry.session = sessionC;
  harness.entry.toc = directoryOf(sessionC);
  mode = 'incompatible';
  harness.presentation.refreshNearEnd(sessionC, 3);
  await waitFor(() => harness.diagnostics.length === 2);
  await settle();
  assert.equal(acquisitions.length, 5);
  assert.equal(acquisitions[4].bookId, 'book-c');
  assert.equal(harness.diagnostics[1].stage, 'catalog');
  assert.match(harness.diagnostics[1].message, /READING_CATALOG_REFRESH_REQUIRES_REOPEN/);
  assert.equal(harness.applied.length, 3);
});

function chapterFixture(session: RemoteReadingSession, chapterIndex: number): {
  sourceId: string; bookId: string; chapterIndex: number; chapterTitle: string; chapterUrl: string;
  content: string; contentVersion: string; extractionVia: 'rule'; images: [];
} {
  return {
    sourceId: session.identity.sourceId,
    bookId: session.identity.bookId,
    chapterIndex,
    chapterTitle: `Chapter ${chapterIndex}`,
    chapterUrl: session.entries[chapterIndex].url,
    content: '第一章正文内容。'.repeat(80),
    contentVersion: `version-${chapterIndex}`,
    extractionVia: 'rule',
    images: [],
  };
}

function chapterContentResponse(params: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    data: {
      sourceId: params['sourceId'],
      bookId: params['bookId'],
      chapterTitle: params['chapterTitle'],
      content: '第一章正文内容。'.repeat(80),
      via: 'rule',
      bodyVersion: 'body-v1',
      processingVersion: 'proc-v1',
      ...overrides,
    },
  };
}

function createSessionHarness(handleContent: (params: Record<string, unknown>,
  options: { shouldCancel?: () => boolean } | undefined) => unknown) {
  const session = remoteSession('book-turn', 4);
  const chapterWindow = new ReadingChapterWindow();
  chapterWindow.configure('remote', 'book-turn', [0, 1, 2, 3]);
  chapterWindow.setCurrent(chapterFixture(session, 1));
  let selectionToken = 1;
  let lifecycleToken = 1;
  let identityCurrent = true;
  const contentCalls: Array<{ chapterIndex: number; shouldCancel?: () => boolean }> = [];
  const route = {
    sourceId: () => 'remote',
    bookId: () => 'book-turn',
    bookKind: () => 'txt',
    chapterSelectionToken: () => selectionToken,
    isReaderIdentityCurrent: () => identityCurrent,
  };
  const ctx = {
    route,
    renderState: {
      published: {
        mounted: true,
        ready: true,
        lifecycleGeneration: lifecycleToken,
        currentChapter: undefined,
        catalogPending: false,
      },
      session: { mounted: true, loadingChapterIndex: undefined },
    },
    shared: { chapterWindow },
  };
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
    request: async (method: string, params: Record<string, unknown> = {},
      options?: { shouldCancel?: () => boolean }) => {
      if (method === 'cache.book.status') {
        return {
          data: {
            sourceId: 'remote',
            bookId: 'book-turn',
            chapters: session.entries.map(entry => ({
              chapterIndex: entry.index,
              title: entry.title,
              url: entry.url,
              state: 'missing',
              cachedBytes: 0,
              navigable: true,
            })),
          },
        };
      }
      if (method === 'chapter.content') {
        contentCalls.push({ chapterIndex: params['chapterIndex'] as number, shouldCancel: options?.shouldCancel });
        return await handleContent(params, options);
      }
      throw new Error(`unexpected reading request ${method}`);
    },
  };
  const gateway = new ReadingSessionGateway('remote', 'book-turn', { kind: 'remote', session }, runtime);
  const controller = new ReaderChapterSessionController(ctx as never, {} as never, () => {}, {} as never);
  (controller as unknown as { mountedState: boolean }).mountedState = true;
  (controller as unknown as { lifecycleToken: number }).lifecycleToken = lifecycleToken;
  (controller as unknown as { gateway: unknown }).gateway = gateway;
  const load = (chapterIndex: number, selection: number, lifecycle: number,
    onLoaded: (chapter: { chapterIndex: number; bookId: string }) => void, onError: (error: Error) => void): void =>
    controller.loadChapterForPreparation(chapterIndex, selection, lifecycle, onLoaded, onError);
  return {
    session, chapterWindow, load, contentCalls,
    setSelectionToken: (value: number) => { selectionToken = value; },
    setIdentityCurrent: (value: boolean) => { identityCurrent = value; },
  };
}

test('page-turn preparation delivers admitted chapters synchronously and refuses stale selection, lifecycle or identity before dispatch', () => {
  const harness = createSessionHarness(() => assert.fail('cached and stale preparations must not dispatch chapter.content'));
  const loaded: Array<{ chapterIndex: number; bookId: string }> = [];
  const errors: Error[] = [];
  const chapter2 = chapterFixture(harness.session, 2);
  assert.equal(harness.chapterWindow.admitNeighbour(chapter2 as never), true);

  harness.load(2, 1, 1, chapter => loaded.push(chapter), error => errors.push(error));
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].chapterIndex, 2);
  assert.equal(loaded[0].bookId, 'book-turn');
  assert.equal(harness.contentCalls.length, 0);

  harness.setSelectionToken(2);
  harness.load(3, 1, 1, chapter => loaded.push(chapter), error => errors.push(error));
  harness.setIdentityCurrent(false);
  harness.load(3, 2, 1, chapter => loaded.push(chapter), error => errors.push(error));
  harness.setIdentityCurrent(true);
  harness.load(3, 2, 0, chapter => loaded.push(chapter), error => errors.push(error));
  assert.equal(loaded.length, 1);
  assert.equal(errors.length, 0);
  assert.equal(harness.contentCalls.length, 0);
  assert.equal(harness.chapterWindow.get(3), undefined);
});

test('page-turn preparation drops stale late replies, rejects mismatched chapter identity and allows a later request to retry', async () => {
  const gates: Array<Deferred<unknown>> = [];
  let mode: 'defer' | 'valid' | 'wrong-book' | 'defer-reject' = 'defer';
  const harness = createSessionHarness((params) => {
    if (mode === 'wrong-book') return chapterContentResponse(params, { bookId: 'other-book' });
    if (mode === 'valid') return chapterContentResponse(params);
    const gate = Promise.withResolvers<unknown>();
    gates.push(gate);
    return gate.promise;
  });
  const loaded: Array<{ chapterIndex: number; bookId: string }> = [];
  const errors: Error[] = [];

  // A reply arriving after the page selection moved on must not admit or report.
  harness.load(2, 1, 1, chapter => loaded.push(chapter), error => errors.push(error));
  await waitFor(() => harness.contentCalls.length === 1);
  assert.equal(harness.contentCalls[0].chapterIndex, 2);
  assert.equal(harness.contentCalls[0].shouldCancel?.(), false);
  harness.setSelectionToken(2);
  assert.equal(harness.contentCalls[0].shouldCancel?.(), true);
  gates[0].resolve(chapterContentResponse({
    sourceId: 'remote', bookId: 'book-turn', chapterTitle: 'Chapter 2',
  }));
  await settle(16);
  assert.equal(loaded.length, 0);
  assert.equal(errors.length, 0);
  assert.equal(harness.chapterWindow.get(2), undefined);

  // A later explicit request retries the same chapter and admits it once.
  mode = 'valid';
  harness.load(2, 2, 1, chapter => loaded.push(chapter), error => errors.push(error));
  await waitFor(() => loaded.length === 1);
  assert.equal(loaded[0].chapterIndex, 2);
  assert.equal(harness.chapterWindow.get(2)?.chapterIndex, 2);

  // A chapter.content reply with another book identity is a failure, never an admission.
  mode = 'wrong-book';
  harness.load(3, 2, 1, chapter => loaded.push(chapter), error => errors.push(error));
  await waitFor(() => errors.length === 1);
  assert.equal(harness.chapterWindow.get(3), undefined);
  assert.equal(loaded.length, 1);

  mode = 'valid';
  harness.load(3, 2, 1, chapter => loaded.push(chapter), error => errors.push(error));
  await waitFor(() => loaded.length === 2);
  assert.equal(loaded[1].chapterIndex, 3);
  assert.equal(harness.chapterWindow.get(3)?.chapterIndex, 3);

  // A failure that settles after the selection token changed is not reported.
  mode = 'defer-reject';
  const callsBefore = harness.contentCalls.length;
  harness.load(0, 2, 1, chapter => loaded.push(chapter), error => errors.push(error));
  await waitFor(() => harness.contentCalls.length === callsBefore + 1);
  harness.setSelectionToken(3);
  gates[gates.length - 1].reject(new Error('network down'));
  await settle(16);
  assert.equal(errors.length, 1);
  assert.equal(loaded.length, 2);
  assert.equal(harness.chapterWindow.get(0), undefined);

  // The same failure remains reportable while its selection is current.
  harness.load(0, 3, 1, chapter => loaded.push(chapter), error => errors.push(error));
  await waitFor(() => gates.length === 3);
  gates[2].reject(new Error('network down'));
  await waitFor(() => errors.length === 2);
  assert.equal(harness.chapterWindow.get(0), undefined);
});
