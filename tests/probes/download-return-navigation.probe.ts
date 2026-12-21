import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import {
  ReaderNavigation,
  type ReaderReturnContext,
} from '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts';
import type { SharedDownloadReturnState } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const resolveCoreHarmony = createRealCoreHarmonyIndexResolver(import.meta.url);

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: resolveCoreHarmony,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    'libreader_core_napi.so': 'export default {};',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/ReaderRuntimeOwner.ts': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonySystemTtsHost.ts': 'export class HarmonySystemTtsHost {}',
    '/HarmonyHttpTtsHost': 'export class HarmonyHttpTtsHost {}',
    '/HarmonyHttpTtsHost.ts': 'export class HarmonyHttpTtsHost {}',
  },
});
const { ReaderDownloadJourney } =
  await import('../../entry/src/main/ets/app/composition/ReaderDownloadJourney.ets');
const { ReadingEntryPresentation } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
hooks.deregister();

function book(id: string): ShelfBook {
  return { sourceId: 'src', bookId: id, title: `Book ${id}`, author: 'Author', contentKind: 'text', addedAt: 1 };
}

function downloadView(tag: string): SharedDownloadReturnState {
  return { query: tag, sort: 'title', scrollY: 42 } as unknown as SharedDownloadReturnState;
}

function makeOwner(): ReaderRuntimeOwner {
  return {
    downloads: { setDownloadReadingProtection() {} },
    mangaProbes: { network: undefined },
  } as unknown as ReaderRuntimeOwner;
}

function enterDownloadsViaExit(
  nav: ReaderNavigation,
  owner: ReaderRuntimeOwner,
  readerIdentity: string,
  targetBook: ShelfBook,
  captureDownloadView: () => SharedDownloadReturnState,
) {
  const ctx = nav.returns.captureReaderReturn(owner, captureDownloadView);
  const exitLease = { readerIdentity, request: () => {} };
  nav.returns.requestDownloadsAfterExit(targetBook, ctx, exitLease, `detail-${targetBook.bookId}`);
  nav.returns.dispatchAcceptedReaderExit(readerIdentity, `${targetBook.sourceId}:${targetBook.bookId}`, owner, {
    claimSystemFileExit: () => false,
    deliverSystemFile: () => {},
    openDownloads: () => {
      nav.openDownloads({ kind: 'readerRequest', detailKey: `detail-${targetBook.bookId}` }, () => targetBook, () => { nav.advance(); });
    },
    showReaderDetail: () => {},
    afterReaderDetail: () => {},
    openRules: () => {},
    returnFromDetail: () => {},
    returnFromBookshelfPreparation: () => {},
    returnToReadingOrigin: () => {},
  });
  assert.equal(nav.snapshot().route, 'downloads');
}

function setupNestedScenario(admitResume: (targetBook: ShelfBook) => boolean) {
  const nav = new ReaderNavigation();
  const owner = makeOwner();
  const resumed: string[] = [];
  const restoredParents: Array<SharedDownloadReturnState | undefined> = [];
  const events: string[] = [];
  let readingBook: ShelfBook | undefined = book('A');
  let downloadState = downloadView('D1');

  // bookshelf -> reading A
  nav.show('bookshelf');
  nav.returns.rememberBookshelfReaderOrigin();
  nav.show('reading');

  // reading A -> downloads D1
  enterDownloadsViaExit(nav, owner, 'reader-A', book('A'), () => downloadState);

  // D1 -> open reading B
  const openedB = nav.returns.openReadingFromDownloads(() => {
    readingBook = book('B');
    nav.show('reading');
    return true;
  });
  assert.equal(openedB, true);
  assert.equal(nav.snapshot().route, 'reading');

  // reading B -> downloads D2 (capturing D1 as parent)
  const d1Snapshot = downloadView('D1');
  downloadState = downloadView('D2');
  enterDownloadsViaExit(nav, owner, 'reader-B', book('B'), () => d1Snapshot);

  const returnFromD2 = () => {
    nav.returnFromDownloads({
      showBookshelf: () => events.push('bookshelf'),
      showSettings: () => events.push('settings'),
      showBook: (target) => events.push(`detail:${target.bookId}`),
      restoreReader: (context: ReaderReturnContext | undefined) => {
        if (context === undefined) return false;
        nav.returns.restoreReaderReturn(context, (state) => {
          downloadState = state;
          restoredParents.push(state);
        });
        return true;
      },
      resumeReader: (target: ShelfBook): boolean => {
        resumed.push(target.bookId);
        if (admitResume(target)) {
          readingBook = target;
          nav.show('reading');
          return true;
        }
        return false;
      },
    });
  };

  return {
    nav, owner, resumed, restoredParents, events, returnFromD2,
    getDownloadState: () => downloadState,
    getReadingBook: () => readingBook,
  };
}

test('[GREEN-CONTROL] download return: first allowed return from nested A -> D1 -> B -> D2 requests B', () => {
  const s = setupNestedScenario(() => true);
  s.returnFromD2();
  assert.equal(s.resumed[0], 'B', 'first allowed return from D2 must request book B');
});

test('[RED-PROBE] download return: single allowed return from nested A -> D1 -> B -> D2 must restore parent D1 at most once', () => {
  const s = setupNestedScenario(() => true);
  s.returnFromD2();
  assert.equal(
    s.restoredParents.length,
    1,
    `single allowed return must commit parent D1 restoration exactly once (actual=${s.restoredParents.length})`,
  );
});

test('[RED-PROBE][NEW-NAV-1] download return: first refusal on nested D2 must keep D2 and parent chain so retry still requests B', () => {
  let allow = false;
  const s = setupNestedScenario(() => allow);
  s.returnFromD2();
  assert.equal(s.resumed[0], 'B', 'first attempt must request B');
  assert.equal(s.nav.snapshot().route, 'downloads', 'refusal must keep user on downloads');

  // Retry after refusal MUST still request B (not A!).
  allow = true;
  s.returnFromD2();
  assert.equal(
    s.resumed[1],
    'B',
    `retry after refused return from D2 must still request B, not A (resumed=${JSON.stringify(s.resumed)})`,
  );
});

test('[RED-PROBE] download return: single-layer bookshelf -> reading -> downloads first refusal preserves bookshelf origin', () => {
  const nav = new ReaderNavigation();
  const owner = makeOwner();
  nav.show('bookshelf');
  nav.returns.rememberBookshelfReaderOrigin();
  nav.show('reading');
  enterDownloadsViaExit(nav, owner, 'r1', book('A'), () => downloadView('D0'));

  let originAfterRefusal: string | undefined;
  nav.returnFromDownloads({
    showBookshelf: () => {},
    showSettings: () => {},
    showBook: () => {},
    restoreReader: () => false, // Real refusal: must NOT call restoreReaderReturn before refusing.
    resumeReader: (): boolean => {
      originAfterRefusal = nav.returns.captureReaderReturn(owner, () => downloadView('D0')).originRoute;
      return false;
    },
  });
  assert.equal(
    originAfterRefusal,
    'bookshelf',
    `refused single-layer download return must preserve bookshelf origin (actual=${originAfterRefusal})`,
  );
});

test('[RED-PROBE] download return: bookshelf same-book second exit must not reuse stale acceptedExitIdentity', () => {
  const owner = makeOwner();
  const presentation = new ReadingEntryPresentation();
  presentation.book = book('A');
  presentation.contentKind = 'text';
  presentation.beginReading(owner, 0);
  const firstIdentity = presentation.readerPresentationIdentity();
  assert.equal(presentation.acceptReaderExit(owner, firstIdentity), true, 'first exit must be accepted');

  // Bookshelf same-book resume path calls startReading(owner) without beginReaderPresentation(),
  // reusing the same readyGeneration and therefore the exact same readerPresentationIdentity().
  presentation.startReading(owner);
  const secondIdentity = presentation.readerPresentationIdentity();
  assert.equal(
    presentation.acceptReaderExit(owner, secondIdentity),
    true,
    `second exit for same book after resumeShelf/startReading reused stale acceptedExitIdentity (id1=${firstIdentity}, id2=${secondIdentity})`,
  );
});

// Layering note for [RESERVED-1B] keep-alive journeys below: the test readingActions.openDownloadChapter
// port drives real ReaderNavigation.openDownloadChapter directly to isolate keep-alive admission and
// return-chain semantics; full ReaderReadingEntryActions.openDownloadChapter wiring is verified in 1B.
function makeKeepAliveHarness() {
  const nav = new ReaderNavigation();
  const owner = makeOwner();
  let publishedRoute = 'reading';
  let activeBook = book('A');
  let sessionActive = true;
  let downloadState = downloadView('D0');
  let resumeShelfCalls = 0;
  const stepLog: string[] = [];
  nav.show('bookshelf');
  nav.returns.rememberBookshelfReaderOrigin();
  nav.show('reading');
  const journey = new ReaderDownloadJourney(nav, {
    scope: () => ({ instance: 1, mounting: 1, inputAllowed: true }),
    runtime: () => owner,
    downloads: () => ({
      open: () => {},
      captureReturn: () => downloadState,
      restoreReturn: (_owner: unknown, state: SharedDownloadReturnState) => { downloadState = state; },
    }) as never,
    reading: () => ({ sessionActive, book: activeBook, seed: undefined }) as never,
    readingActions: () => ({
      resumeShelf: (b: ShelfBook) => {
        resumeShelfCalls += 1;
        stepLog.push(`resume:${b.bookId}`);
        activeBook = b;
        sessionActive = true;
        nav.advance();
        const next = nav.show('reading', 'pop');
        publishedRoute = next.route;
        return true;
      },
      openShelfEntry: () => {},
      openRemoteDetail: () => {},
      cancelPendingDetailRead: () => {},
      openDownloadChapter: (_entry: unknown, reopen: (intent: { kind: 'fresh'; detailKey: string }) => void) => {
        let handedOff = false;
        nav.openDownloadChapter({
          readingActive: () => sessionActive && !handedOff,
          requestReaderHandoff: () => {
            handedOff = true;
            sessionActive = false;
            nav.openDownloadChapter({
              readingActive: () => sessionActive,
              openBook: () => {
                activeBook = book('B');
                sessionActive = true;
                nav.advance();
                stepLog.push('open:B');
                const next = nav.show('reading', 'push');
                publishedRoute = next.route;
              },
              restoreDownloads: () => reopen({ kind: 'fresh', detailKey: '' }),
            });
          },
          openBook: () => {
            activeBook = book('B');
            sessionActive = true;
            nav.advance();
            stepLog.push('open:B');
            const next = nav.show('reading', 'push');
            publishedRoute = next.route;
          },
          restoreDownloads: () => reopen({ kind: 'fresh', detailKey: '' }),
        });
      },
    }) as never,
    exitActions: () => ({ requestDownloads: () => {} }) as never,
    shelfBooks: () => [book('A'), book('B')],
    advance: () => { nav.advance(); },
    publish: (snap) => { publishedRoute = snap.route; },
    showBookshelf: () => { publishedRoute = 'bookshelf'; stepLog.push('bookshelf'); },
    showSettings: () => { publishedRoute = 'settings'; stepLog.push('settings'); },
    openDetailDirectory: () => {},
    feedback: () => {},
  });
  const exitCurrentReader = (readerIdentity: string) => {
    const b = activeBook;
    nav.returns.dispatchAcceptedReaderExit(readerIdentity, `${b.sourceId}:${b.bookId}`, owner, {
      claimSystemFileExit: () => false,
      deliverSystemFile: () => {},
      openDownloads: (intent) => {
        if (intent.kind === 'resume') {
          const snap = nav.openDownloads(intent, () => activeBook, () => { nav.advance(); });
          if (snap !== undefined) {
            publishedRoute = snap.route;
            nav.returns.flushPendingDownloadViewRestore(owner, (state) => { downloadState = state; });
          }
        } else {
          journey.open(intent);
        }
      },
      showReaderDetail: () => {},
      afterReaderDetail: () => {},
      openRules: () => {},
      returnFromDetail: () => {},
      returnFromBookshelfPreparation: () => {},
      returnToReadingOrigin: () => {
        const snap = nav.showReadingOrigin();
        publishedRoute = snap.route;
      },
    });
  };
  return {
    nav, journey, stepLog, exitCurrentReader,
    getRoute: () => publishedRoute,
    getActiveBook: () => activeBook,
    getResumeShelfCalls: () => resumeShelfCalls,
  };
}

test('[RESERVED-1B] keep-alive journey A -> D -> A via ReaderDownloadJourney must admit active session without resumeShelf reopen', () => {
  const h = makeKeepAliveHarness();
  h.journey.open({ kind: 'readerRequest', detailKey: '' });
  assert.equal(h.getRoute(), 'downloads', 'active reading A must be allowed to open downloads via keep-alive');
  h.journey.returnFromDownloads();
  assert.equal(h.getRoute(), 'reading', 'returning from D must reveal active reading A');
  assert.equal(h.getActiveBook().bookId, 'A');
  assert.equal(h.getResumeShelfCalls(), 0, 'keep-alive return A -> D -> A must NOT re-invoke resumeShelf');
});

test('[RESERVED-1B] keep-alive journey A -> D -> B (book switch) must start from active A, never pre-built B', () => {
  const h = makeKeepAliveHarness();
  h.journey.open({ kind: 'readerRequest', detailKey: '' });
  assert.equal(h.getRoute(), 'downloads', 'A -> D must open downloads while A remains active');
  h.journey.openChapter({ book: book('B'), chapterIndex: 0 } as never);
  assert.equal(h.getRoute(), 'reading', 'D -> B must enter reading B');
  assert.equal(h.getActiveBook().bookId, 'B', 'A -> D -> B must admit switching to B instead of blocking on active A');
  assert.equal(h.getResumeShelfCalls(), 0, 'book switch must not bounce through resumeShelf');
});

test('[RESERVED-1B] keep-alive journey A -> D1 -> B -> D2 -> step-by-step return must preserve full chain', () => {
  const h = makeKeepAliveHarness();
  h.journey.open({ kind: 'readerRequest', detailKey: '' });
  assert.equal(h.getRoute(), 'downloads', 'A -> D1 must open downloads without killing active A');
  h.journey.openChapter({ book: book('B'), chapterIndex: 0 } as never);
  assert.equal(h.getRoute(), 'reading');
  assert.equal(h.getActiveBook().bookId, 'B', 'D1 -> B must open B');
  h.journey.open({ kind: 'readerRequest', detailKey: '' });
  assert.equal(h.getRoute(), 'downloads', 'B -> D2 must open D2 without killing active B');

  // Step 1: D2 -> B (reading).
  h.journey.returnFromDownloads();
  assert.equal(h.getRoute(), 'reading', 'D2 -> B must return to reading');
  assert.equal(h.getActiveBook().bookId, 'B', 'D2 -> B must return to B');

  // Step 2: exit B (reading) -> D1 (downloads) before calling returnFromDownloads() again.
  h.exitCurrentReader('reader-B');
  assert.equal(h.getRoute(), 'downloads', 'exiting B must return to parent D1');

  // Step 3: D1 -> A (reading).
  h.journey.returnFromDownloads();
  assert.equal(h.getRoute(), 'reading', 'D1 -> A must return to reading');
  assert.equal(h.getActiveBook().bookId, 'A', 'D1 -> A must return to A');

  // Step 4: exit A (reading) -> bookshelf.
  h.exitCurrentReader('reader-A');
  assert.equal(h.getRoute(), 'bookshelf', 'exiting A must return to bookshelf');
});

// Native 6-round alternating in-page return / system Back & exact transition frame counts
// remain UNVERIFIED (deferred to Stage 5 VM/device continuous-frame verification).
