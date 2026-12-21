import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import { clearFrozenChapterMenu, dispatchFrozenChapterAction, recheckLiveDownloadDispatchTarget }
  from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadChapterSelection.ts';
import type * as DownloadActionPolicyModule from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts';
import type * as DownloadUiContractModule from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import type { SharedDownloadOpeningIntent } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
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
    '/ReaderRuntimeOwner': READING_COMMON_SUFFIXES['/ReaderRuntimeOwner'],
    '/ReaderSystemFileOpenNavigationHost': `export class ReaderSystemFileOpenNavigationHost {
      mount() {}
      consume() {}
      navigationSettled() {}
      hasPendingExit() { return false; }
      cancelExit() {}
      readerExited() { return false; }
      dispose() {}
    }`,
  },
});

const downloadActionPolicy: typeof DownloadActionPolicyModule = await import(
  '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts'
);
const downloadUiContract: typeof DownloadUiContractModule = await import(
  '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts'
);
const { DownloadBookView, DownloadChapter, downloadKey } = await import(
  '../../entry/src/main/ets/features/downloads/application/DownloadCore.ts'
);
const { ReaderNavigation } = await import(
  '../../entry/src/main/ets/app/navigation/ReaderNavigation.ts'
);
const { ReaderExitActions } = await import(
  '../../entry/src/main/ets/app/composition/ReaderExitActions.ets'
);
const { ReaderDownloadJourney } = await import(
  '../../entry/src/main/ets/app/composition/ReaderDownloadJourney.ets'
);
hooks.deregister();

const { DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP } = downloadUiContract;

function makeShelfBook(sourceId: string, bookId: string, overrides: Partial<ShelfBook> = {}): ShelfBook {
  return {
    sourceId,
    bookId,
    title: `Book ${bookId}`,
    author: 'Author',
    contentKind: 'text',
    addedAt: 100,
    lastReadAt: 200,
    ...overrides,
  };
}

function makePausedJob(book: ShelfBook): SharedDownloadJob {
  return {
    key: downloadKey(book.sourceId, book.bookId),
    book,
    sourceLabel: '源A',
    status: 'paused',
    requestedIndexes: [0, 1],
    pausedIndexes: [1],
    totalChapters: 2,
    processedChapters: 1,
    completedChapters: 1,
    failedChapters: 0,
    error: '',
    failureKind: 'none',
    recoverable: true,
    nextChapterIndex: 1,
  };
}

test('resolveDownloadBookRowTrackState reserves stable track height before ready without fake 0% progress', () => {
  const resolveTrackState = (downloadUiContract as Record<string, unknown>).resolveDownloadBookRowTrackState as
    | ((input: {
        sourceId: string;
        contentKind: 'text' | 'manga' | 'audio' | undefined;
        ready: boolean;
        savedCount: number;
        totalCount: number;
        jobProcessedChapters: number;
        jobTotalChapters: number;
      }) => { phase: string; reservesSlot: boolean; heightVp: number; value: number; total: number })
    | undefined;
  assert.equal(typeof resolveTrackState, 'function', 'resolveDownloadBookRowTrackState must be exported');

  const preReadyText = resolveTrackState!({
    sourceId: 's1',
    contentKind: 'text',
    ready: false,
    savedCount: 0,
    totalCount: 0,
    jobProcessedChapters: 0,
    jobTotalChapters: 0,
  });
  assert.deepEqual(preReadyText, {
    phase: 'placeholder',
    reservesSlot: true,
    heightVp: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
    value: 0,
    total: 1,
  });

  const readyText = resolveTrackState!({
    sourceId: 's1',
    contentKind: 'text',
    ready: true,
    savedCount: 3,
    totalCount: 10,
    jobProcessedChapters: 0,
    jobTotalChapters: 0,
  });
  assert.deepEqual(readyText, {
    phase: 'progress',
    reservesSlot: true,
    heightVp: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
    value: 3,
    total: 10,
  });
  assert.equal(preReadyText.heightVp, readyText.heightVp);

  const preReadyMangaWithJob = resolveTrackState!({
    sourceId: 's1',
    contentKind: 'manga',
    ready: false,
    savedCount: 0,
    totalCount: 0,
    jobProcessedChapters: 4,
    jobTotalChapters: 20,
  });
  assert.deepEqual(preReadyMangaWithJob, {
    phase: 'progress',
    reservesSlot: true,
    heightVp: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
    value: 4,
    total: 20,
  });

  const readyEmptyBook = resolveTrackState!({
    sourceId: 's1',
    contentKind: 'text',
    ready: true,
    savedCount: 0,
    totalCount: 0,
    jobProcessedChapters: 0,
    jobTotalChapters: 0,
  });
  assert.deepEqual(readyEmptyBook, {
    phase: 'progress',
    reservesSlot: true,
    heightVp: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
    value: 0,
    total: 1,
  });

  for (const hiddenInput of [
    { sourceId: 'local', contentKind: 'text' as const },
    { sourceId: 's1', contentKind: 'audio' as const },
    { sourceId: 's1', contentKind: undefined },
  ]) {
    const hidden = resolveTrackState!({
      ...hiddenInput,
      ready: false,
      savedCount: 0,
      totalCount: 0,
      jobProcessedChapters: 0,
      jobTotalChapters: 0,
    });
    assert.equal(hidden.phase, 'hidden');
    assert.equal(hidden.reservesSlot, false);
    assert.equal(hidden.heightVp, 0);
  }
});

test('download edit dock keeps both labels and toggles their availability independently', () => {
  const base = { canPause: false, canCancel: false, canDelete: false };
  const resolve = (canResume: boolean, canDownload: boolean) =>
    downloadActionPolicy.resolveSharedDownloadSelectionDockPrimaryActions({ ...base, canDownload, canResume });
  const resume = { label: '继续', enabled: true, action: 'resume' };
  const download = { label: '下载', enabled: true, action: 'download' };
  assert.deepEqual(resolve(false, false), [{ ...resume, enabled: false }, { ...download, enabled: false }]);
  assert.deepEqual(resolve(true, false), [resume, { ...download, enabled: false }]);
  assert.deepEqual(resolve(false, true), [{ ...resume, enabled: false }, download]);
  assert.deepEqual(resolve(true, true), [resume, download]);
});

test('download edit dock partitions resume and new downloads even within one book', () => {
  const bookA = makeShelfBook('s1', 'book-paused');
  const bookB = makeShelfBook('s1', 'book-idle');
  const viewA = new DownloadBookView(bookA);
  viewA.ready = true;
  viewA.confirmed = true;
  const paused = new DownloadChapter(1, 'Ch 2', 'chapter-a-1', true, 'paused', false);
  viewA.chapters = [
    new DownloadChapter(0, 'Ch 1', 'chapter-a-0', true, 'completed', true),
    paused,
  ];
  const viewB = new DownloadBookView(bookB);
  viewB.ready = true;
  viewB.confirmed = true;
  viewB.chapters = [new DownloadChapter(0, 'Ch 1', 'chapter-b-0', true, 'missing', false)];
  const jobs = [makePausedJob(bookA)];
  const pausedOnly = downloadActionPolicy.resolveSharedDownloadSelectionDockCapabilities([viewA], jobs);
  assert.equal(pausedOnly.canResume, true);
  assert.equal(pausedOnly.canDownload, false);
  const refreshing = new DownloadBookView(bookA);
  const active = { ...jobs[0], status: 'downloading' as const };
  const retainedPause = downloadActionPolicy.resolveSharedDownloadSelectionDockCapabilities([refreshing], [active]);
  assert.equal(retainedPause.canResume, true, 'the paused subset stays operable while a different chapter downloads');
  assert.equal(retainedPause.canDownload, false, 'an unconfirmed projection cannot submit the whole book');

  viewA.chapters.push(new DownloadChapter(2, 'Ch 3', 'chapter-a-2', true, 'missing', false));
  const books = [viewA, viewB];
  const mixed = downloadActionPolicy.resolveSharedDownloadSelectionDockCapabilities(books, jobs);
  assert.equal(mixed.canResume, true);
  assert.equal(mixed.canDownload, true);
  const menu = clearFrozenChapterMenu();
  const resume = dispatchFrozenChapterAction(menu, 'download-edit', books, jobs, 'resume', books, undefined, true);
  assert.deepEqual(resume.books.map(book => book.key), [viewA.key]);
  const download = dispatchFrozenChapterAction(menu, 'download-edit', books, jobs, 'download', books, undefined, true);
  assert.deepEqual(download.targets.map(target => target.chapters?.map(chapter => chapter.index)), [[2], [0]]);
  const target = download.targets[0];
  assert.equal(recheckLiveDownloadDispatchTarget(target, 'download', books, jobs)?.key, viewA.key);
  viewA.chapters[2] = new DownloadChapter(2, 'Ch 3', 'chapter-a-2', true, 'paused', false);
  assert.equal(recheckLiveDownloadDispatchTarget(target, 'download', books, jobs), undefined);
});

test('download edit does not resubmit the same chapters while their displayed state still looks missing', () => {
  const book = makeShelfBook('s1', 'book-in-flight');
  const view = new DownloadBookView(book);
  view.ready = true;
  view.confirmed = true;
  view.chapters = [0, 1, 2].map(index => new DownloadChapter(index, `Ch ${index}`, `chapter-${index}`, true, 'missing', false));
  const dispatch = (jobs: SharedDownloadJob[]) => dispatchFrozenChapterAction(
    clearFrozenChapterMenu(), 'download-edit', [view], jobs, 'download', [view], undefined, true);

  assert.deepEqual(dispatch([]).targets[0].chapters?.map(chapter => chapter.index), [0, 1, 2]);
  for (const status of ['queued', 'downloading'] as const) {
    const inFlight = { ...makePausedJob(book), status, pausedIndexes: [2], requestedIndexes: [0] };
    assert.deepEqual(dispatch([inFlight]).targets[0].chapters?.map(chapter => chapter.index), [1]);
    const finishedDispatch = { ...inFlight, requestedIndexes: [0, 1] };
    assert.deepEqual(dispatch([finishedDispatch]).targets, []);
    assert.equal(downloadActionPolicy.resolveSharedDownloadSelectionDockCapabilities([view], [finishedDispatch]).canDownload, false);
  }
});

function createHandoffHarness(useTwoArgShowDownloads: boolean) {
  const navigation = new ReaderNavigation();
  navigation.show('detail');
  navigation.prepareReaderDestination('reading');
  navigation.show('reading');

  const owner = { tag: 'runtime-owner' } as unknown as ReaderRuntimeOwner;
  const events: string[] = [];
  let endedWithOwner: ReaderRuntimeOwner | undefined;
  const leaseObj = { readerIdentity: 'id-1', request: (): void => {} };

  const entry = {
    sessionActive: true,
    book: {
      sourceId: 's1',
      bookId: 'b1',
      sourceName: '源A',
      title: 'T',
      author: 'A',
      contentKind: 'text' as const,
    },
    seed: undefined,
    session: undefined,
    readerPresentationIdentity: (): string => 'id-1',
    currentExitLease: () => leaseObj,
    acceptReaderExit: (_owner: ReaderRuntimeOwner, identity: string): boolean => identity === 'id-1',
    endReading: (argOwner?: ReaderRuntimeOwner): void => {
      endedWithOwner = argOwner;
      events.push('endReading');
      entry.sessionActive = false;
    },
    finishReading: (): void => {
      events.push('finishReading');
      entry.sessionActive = false;
    },
    attachSurfaceExitRequest: () => undefined,
    currentExitRequest: () => undefined,
  };

  let journey!: InstanceType<typeof ReaderDownloadJourney>;
  let exitActions!: InstanceType<typeof ReaderExitActions>;

  const showDownloads = useTwoArgShowDownloads
    ? (intent: SharedDownloadOpeningIntent, afterRoutePublish?: () => void): void => {
        (journey as unknown as { open: (i: SharedDownloadOpeningIntent, cb?: () => void) => void })
          .open(intent, afterRoutePublish);
      }
    : (intent: SharedDownloadOpeningIntent): void => {
        events.push(`showDownloads:${intent.kind}:sessionActive=${entry.sessionActive}`);
      };

  exitActions = new ReaderExitActions(navigation, {
    entry: () => entry as never,
    runtime: () => owner,
    mounting: () => 1,
    foreground: () => true,
    captureReturn: () => undefined,
    switchBlocked: () => false,
    fileOpenBlocked: () => false,
    advance: () => {},
    publish: () => {},
    bindReader: () => {},
    hydrateMangaPosition: () => {},
    refreshDetail: () => {},
    refreshShelf: () => {},
    returnToBookshelf: () => {},
    returnFromDetail: () => {},
    showDownloads: showDownloads as never,
    showRules: () => {},
    unavailableDownloads: () => {},
    prepareFileOpen: () => {},
    openShelfBook: () => {},
    resolveFileReaderTransaction: async () => {},
    fileNotice: () => {},
  });

  journey = new ReaderDownloadJourney(navigation, {
    scope: () => ({ instance: 1, mounting: 1, inputAllowed: true }),
    runtime: () => owner,
    downloads: () => ({
      open: (_owner: ReaderRuntimeOwner, _id: string, _isCurrent: () => boolean,
        intent: SharedDownloadOpeningIntent): void => {
        events.push(`downloads.open:${intent.kind}`);
      },
    } as never),
    reading: () => entry as never,
    readingActions: () => ({ resumeShelf: () => {}, openDownloadChapter: () => {} } as never),
    exitActions: () => exitActions,
    shelfBooks: () => [],
    advance: (): void => { navigation.advance(); },
    publish: (snapshot) => {
      events.push(`publish:${snapshot.route}:sessionActive=${entry.sessionActive}`);
    },
    showBookshelf: () => {},
    showSettings: () => {},
    openDetailDirectory: () => {},
    feedback: () => {},
  });

  return {
    navigation,
    owner,
    events,
    entry,
    journey,
    exitActions,
    getEndedWithOwner: () => endedWithOwner,
  };
}

test('reading to downloads handoff publishes downloads route before ending reading session so detail is never exposed', () => {
  const harness = createHandoffHarness(true);
  harness.navigation.show('detail');
  harness.journey.requestFromReader('');
  harness.exitActions.accepted('id-1');

  assert.deepEqual(harness.events.slice(0, 3), [
    'publish:downloads:sessionActive=true',
    'endReading',
    'downloads.open:readerRequest',
  ]);
  assert.equal(harness.navigation.snapshot().route, 'downloads');
  assert.equal(harness.entry.sessionActive, false);
  assert.equal(harness.getEndedWithOwner(), harness.owner);
});

test('ReaderExitActions.accepted openDownloads fallback never ends reading before showDownloads even when caller ignores callback', () => {
  const harness = createHandoffHarness(false);
  harness.navigation.show('detail');
  harness.journey.requestFromReader('');
  harness.exitActions.accepted('id-1');

  assert.deepEqual(harness.events, [
    'showDownloads:readerRequest:sessionActive=true',
    'endReading',
  ]);
  assert.equal(harness.entry.sessionActive, false);
  assert.equal(harness.getEndedWithOwner(), harness.owner);
});

test('fresh ReaderDownloadJourney.open opens downloads from detail over active reading while direct reading route still rejects fresh', () => {
  const harness = createHandoffHarness(true);
  harness.journey.open({ kind: 'fresh', detailKey: '' });
  assert.deepEqual(harness.events, []);
  assert.equal(harness.navigation.snapshot().route, 'reading');
  assert.equal(harness.entry.sessionActive, true);

  harness.navigation.show('detail');
  harness.journey.open({ kind: 'fresh', detailKey: 'detail-1' });
  assert.deepEqual(harness.events, [
    'publish:downloads:sessionActive=true',
    'downloads.open:fresh',
  ]);
  assert.equal(harness.navigation.snapshot().route, 'downloads');
  assert.equal(harness.entry.sessionActive, true);
});
