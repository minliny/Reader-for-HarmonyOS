import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { SharedDownloadJob } from '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts';
import type * as DownloadActionPolicyModule from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadActionPolicy.ts';
import type * as DownloadUiContractModule from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import type { SharedDownloadOpeningIntent } from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadUiContract.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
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
const { DownloadBookView, DownloadChapter } = await import(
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
    key: `${book.sourceId}\u0000${book.bookId}\u0000${book.addedAt}`,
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

test('resolveSharedDownloadSelectionDockPrimaryAction handles mixed resume+download selection without dropping download', () => {
  const resolvePrimary = (downloadActionPolicy as Record<string, unknown>).resolveSharedDownloadSelectionDockPrimaryAction as
    | ((capabilities: DownloadActionPolicyModule.SharedDownloadActionCapabilities) => {
        label: string;
        enabled: boolean;
        actions: string[];
      })
    | undefined;
  assert.equal(typeof resolvePrimary, 'function', 'resolveSharedDownloadSelectionDockPrimaryAction must be exported');

  assert.deepEqual(
    resolvePrimary!({ canDownload: true, canResume: true, canPause: false, canCancel: true, canDelete: false }),
    { label: '继续', enabled: true, actions: ['resume', 'download'] },
  );
  assert.deepEqual(
    resolvePrimary!({ canDownload: false, canResume: true, canPause: false, canCancel: true, canDelete: false }),
    { label: '继续', enabled: true, actions: ['resume'] },
  );
  assert.deepEqual(
    resolvePrimary!({ canDownload: true, canResume: false, canPause: false, canCancel: false, canDelete: false }),
    { label: '下载', enabled: true, actions: ['download'] },
  );
  assert.deepEqual(
    resolvePrimary!({ canDownload: false, canResume: false, canPause: false, canCancel: false, canDelete: false }),
    { label: '继续', enabled: false, actions: [] },
  );
});

test('mixed DownloadBookView selection (paused book + idle un-downloaded book) resolves both resume and download actions', () => {
  const resolvePrimary = (downloadActionPolicy as Record<string, unknown>).resolveSharedDownloadSelectionDockPrimaryAction as
    | ((capabilities: DownloadActionPolicyModule.SharedDownloadActionCapabilities) => {
        label: string;
        enabled: boolean;
        actions: string[];
      })
    | undefined;
  assert.equal(typeof resolvePrimary, 'function', 'resolveSharedDownloadSelectionDockPrimaryAction must be exported');

  const runtime = createDownloadRuntimePortFixture();
  const bookA = makeShelfBook('s1', 'book-paused');
  const bookB = makeShelfBook('s1', 'book-idle');

  const viewA = new DownloadBookView(
    bookA,
    'text',
    '源A',
    'v1',
    [
      new DownloadChapter(0, 'https://example.test/a/0', 'Ch 1', true, true, true, 'completed'),
      new DownloadChapter(1, 'https://example.test/a/1', 'Ch 2', true, true, false, 'paused'),
    ],
    true,
    runtime,
    true,
  );
  const viewB = new DownloadBookView(
    bookB,
    'text',
    '源A',
    'v1',
    [
      new DownloadChapter(0, 'https://example.test/b/0', 'Ch 1', true, true, false, 'missing'),
    ],
    true,
    runtime,
    true,
  );

  const capabilities = downloadActionPolicy.resolveSharedDownloadActionCapabilities(
    [viewA, viewB],
    [makePausedJob(bookA)],
    undefined,
    true,
  );
  assert.equal(capabilities.canResume, true);
  assert.equal(capabilities.canDownload, true);

  const resolved = resolvePrimary!(capabilities);
  assert.deepEqual(resolved.actions, ['resume', 'download']);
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
    advance: () => {},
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
  harness.journey.requestFromReader('');
  harness.exitActions.accepted('id-1');

  assert.deepEqual(harness.events, [
    'showDownloads:readerRequest:sessionActive=true',
    'endReading',
  ]);
  assert.equal(harness.entry.sessionActive, false);
  assert.equal(harness.getEndedWithOwner(), harness.owner);
});

test('fresh ReaderDownloadJourney.open still refuses to open while reading session is active (control test)', () => {
  const harness = createHandoffHarness(true);
  harness.journey.open({ kind: 'fresh', detailKey: '' });

  assert.deepEqual(harness.events, []);
  assert.equal(harness.navigation.snapshot().route, 'reading');
  assert.equal(harness.entry.sessionActive, true);
});
