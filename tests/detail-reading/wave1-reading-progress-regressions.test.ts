import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ReadingProgressJournal,
  type ReadingProgressJournalStorage,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressJournal.ts';
import {
  ReadingSessionProgressOwner,
  type ReadingSessionProgressAccess,
} from '../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import { readReadingEntrySnapshot } from '../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts';
import {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
  type ReadingContinuousProgressHost,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts';
import { createCoreReadingLayout } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingLayout,
  type LocalReadingProgress,
  type LocalReadingProgressState,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';

function createMemoryStorage(initialRaw = ''): ReadingProgressJournalStorage & { raw(): string; quarantined(): boolean } {
  let raw = initialRaw;
  let didQuarantine = false;
  return {
    async read(): Promise<string> { return raw; },
    async write(next: string): Promise<void> { raw = next; },
    async quarantine(): Promise<void> { didQuarantine = true; raw = ''; },
    raw: () => raw,
    quarantined: () => didQuarantine,
  };
}

function etsSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../entry/src/main/ets/${relativePath}`, import.meta.url)), 'utf8');
}

test('H04: ReadingSessionProgressOwner auto-recovers corrupt journal without permanent write deadlock', async () => {
  const storage = createMemoryStorage('{corrupt-json');
  const journal = new ReadingProgressJournal(storage);
  let lane: Promise<void> = Promise.resolve();
  const runtime = {
    getReadingProgressJournal: () => journal,
    captureReadingContentValidity: () => () => true,
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    notifyBackgroundReadingProgressConfirmed: () => {},
  } as unknown as ReadingGatewayRuntime;
  const owner = new ReadingSessionProgressOwner(
    runtime,
    LOCAL_SOURCE_ID,
    'book-corrupt',
    (op: () => Promise<void>) => {
      const next = lane.then(op);
      lane = next.catch(() => {});
      return next;
    },
  );
  const access: ReadingSessionProgressAccess = {
    read: async () => ({ kind: 'missing', progressRevision: 'rev-1' }),
    write: async (_title, anchor): Promise<LocalReadingProgress> => ({
      bookId: 'book-corrupt',
      chapterIndex: anchor.chapterIndex,
      chapterOffset: anchor.chapterOffset,
      chapterProgress: anchor.chapterProgress,
      bodyVersion: anchor.bodyVersion,
      processingVersion: anchor.processingVersion,
      updatedAt: 100,
      progressRevision: 'rev-2',
      locationRevision: 'loc-2',
    }),
  };
  await owner.restore((): ReadingSessionProgressAccess => access);
  const anchor: LocalReadingAnchor = {
    chapterIndex: 2,
    chapterOffset: 45,
    chapterProgress: 0.25,
    bodyVersion: 'body-1',
    processingVersion: 'proc-1',
  };
  const layout: LocalReadingLayout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
  const stored = await owner.persistPresented('Ch 2', anchor, layout, access, () => true);
  assert.equal(storage.quarantined(), true);
  assert.equal(stored.chapterIndex, 2);
  assert.equal(stored.chapterOffset, 45);
  const remaining = await journal.all();
  assert.deepEqual(remaining, []);
});

test('H06: ReadingExitProgressCoordinator still reconciles pendingReceipt when failed callback throws', async () => {
  const producers = new ReaderProgressProducerHost();
  const coordinator = new ReadingExitProgressCoordinator(producers);
  const chapter: ReadingSessionChapter = {
    sourceId: 'source',
    bookId: 'book',
    chapterIndex: 1,
    chapterTitle: 'One',
    chapterUrl: undefined,
    content: 'abcdef',
    contentVersion: 'v1',
    images: [],
    bodyVersion: 'body',
    processingVersion: 'proc',
    extractionVia: 'local',
  };
  const layout = createCoreReadingLayout(400, 800, 1.5, 36);
  const storedTarget: LocalReadingProgress = {
    bookId: 'book',
    chapterIndex: 1,
    chapterOffset: 3,
    chapterProgress: 0.5,
    updatedAt: 300,
    locationRevision: 'loc-3',
    progressRevision: 'rev-3',
    bodyVersion: 'body',
    processingVersion: 'proc',
  };
  const events: string[] = [];
  const host: ReadingContinuousProgressHost = {
    active: () => true,
    identity: () => ({ sourceId: 'source', bookId: 'book' }),
    layout: () => layout,
    capture: () => ({ chapter, scalar: 3, scalarCount: 6, revision: 1, ownsSample: () => true }),
    latestSample: () => chapter,
    revision: () => 1,
    visibleScalar: () => 3,
    gateway: () => ({
      runProgressCommitSerial: op => op(),
      persistPresentedProgress: async () => { throw new Error('WRITE_TIMEOUT'); },
      loadProgress: async (): Promise<LocalReadingProgressState> => {
        events.push('reconcile');
        return { kind: 'restored', progress: storedTarget, progressRevision: 'rev-3' };
      },
    }),
    publish: (saved) => { events.push(`publish:${saved.chapterOffset}`); },
    completed: () => { events.push('completed'); },
    settled: () => { events.push('settled'); },
    failed: () => {
      events.push('failed-threw');
      throw new Error('LEGACY_THROW_IN_FAILED');
    },
  };
  await coordinator.commitContinuous(host);
  assert.deepEqual(events, ['failed-threw', 'reconcile', 'publish:3', 'completed', 'settled']);
});

test('H09: ReadingPositionGateway and ReadingEntrySnapshot decode pendingRestore.currentProgressUnverified', async () => {
  const gatewayRuntime = {
    request: async () => ({
      data: {
        found: false,
        progress: null,
        progressRevision: 'rev-restore',
        pendingRestore: { currentProgressUnverified: true, totalCount: 1, unverifiedCount: 1 },
      },
    }),
    supportsCoreCapability: () => true,
  } as unknown as ReadingGatewayRuntime;
  const gateway = new ReadingPositionGateway(gatewayRuntime);
  const readState = await gateway.read({ sourceId: LOCAL_SOURCE_ID, bookId: 'local-1' }, () => true);
  assert.equal(readState.kind, 'missing');
  assert.equal(readState.pendingRestoreUnverified, true);

  const snapshotRuntime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.entry.snapshot.v1' || cap === 'reading.entry.snapshot.window.v1',
    request: async () => ({
      data: {
        kind: 'ready',
        sourceId: LOCAL_SOURCE_ID,
        bookId: 'local-1',
        chapterIndex: 0,
        chapterTitle: 'Ch 0',
        baseUrl: '',
        content: 'hello',
        blocks: [{ kind: 'text', text: 'hello', startScalar: 0, endScalar: 5 }],
        documentWindow: { startScalar: 0, endScalar: 5, totalScalars: 5, requestedScalar: 0 },
        positionScope: {
          sourceId: LOCAL_SOURCE_ID,
          bookId: 'local-1',
          chapterIndex: 0,
          bodyVersion: 'b1',
          processingVersion: 'p1',
        },
        progress: null,
        pendingRestore: { currentProgressUnverified: true, totalCount: 1, unverifiedCount: 1 },
        progressRevision: 'rev-restore',
      },
    }),
  } as unknown as ReadingGatewayRuntime;
  const entry = await readReadingEntrySnapshot(snapshotRuntime, LOCAL_SOURCE_ID, 'local-1', undefined, () => true, undefined, 16384);
  assert.ok(entry !== undefined);
  assert.equal(entry.progress.kind, 'missing');
  assert.equal(entry.progress.pendingRestoreUnverified, true);
});

test('H05 / H07 / H08 / H09: Reading UI controllers record prepared turns, flush background, preserve TTS across chapters, and guard unverified restore', () => {
  const turnSrc = etsSource('features/reading/ui/ReaderPageTurnController.ets');
  const persistFn = turnSrc.slice(turnSrc.indexOf('private async persistPresentedPrepared'), turnSrc.indexOf('private nativeMode'));
  assert.match(persistFn, /const stored = await gateway\.persistPresentedProgress\(/);
  assert.match(persistFn, /this\.ctx\.controllers\.chapterSession\.recordCommittedProgress\(stored\)/);

  const chromeSrc = etsSource('features/reading/ui/ReaderPageChromeAndContinuousController.ets');
  const continuousFn = chromeSrc.slice(chromeSrc.indexOf('sampleAndCommitContinuous(): Promise<void>'), chromeSrc.indexOf('onContinuousReachStart'));
  assert.doesNotMatch(continuousFn, /failed:\s*\(error:\s*Error\):\s*void\s*=>\s*\{\s*throw error;/);
  assert.match(continuousFn, /hilog\.warn/);

  const viewportSrc = etsSource('features/reading/ui/ReaderViewportAndPrefsController.ets');
  const fgFn = viewportSrc.slice(viewportSrc.indexOf('onAppForegroundChanged(): void'), viewportSrc.indexOf('onWindowChromeActiveChanged'));
  assert.match(fgFn, /continuousActive\(\)\)[\s\S]*onContinuousScrollStopped\(\)/);
  assert.match(fgFn, /handoffPendingProgress\(\)/);

  const sessionSrc = etsSource('features/reading/ui/ReaderChapterSessionController.ets');
  const openFn = sessionSrc.slice(sessionSrc.indexOf('openChapterByIndex('), sessionSrc.indexOf('applyDeferredChapterSelection'));
  assert.match(openFn, /source !== 'tts'/);
  const handoffFn = sessionSrc.slice(sessionSrc.indexOf('private handoffReadingPosition'), sessionSrc.indexOf('private installGateway'));
  assert.match(handoffFn, /chapterWindow\.get\(spoken\.chapter\.chapterIndex\)/);
  assert.match(sessionSrc, /pendingRestoreUnverified === true/);
  assert.match(sessionSrc, /shouldSuppressInitialProgressPersist\(\): boolean/);

  const playbackSrc = etsSource('features/reading/ui/ReaderPlaybackAndControlController.ets');
  const ttsCommitFn = playbackSrc.slice(playbackSrc.indexOf('private async commitTtsProgress'), playbackSrc.indexOf('ttsFollowLease():'));
  assert.match(ttsCommitFn, /chapterWindow\.get\(identity\.chapterIndex\)/);
  assert.match(ttsCommitFn, /ttsState\.chapterIndex === identity\.chapterIndex/);

  const paginationSrc = etsSource('features/reading/ui/ReaderPaginationController.ets');
  const firstPlanFn = paginationSrc.slice(paginationSrc.indexOf('private buildFirstPagePlan'), paginationSrc.indexOf('  publishMeasuredFirstPage('));
  assert.match(firstPlanFn, /shouldSuppressInitialProgressPersist\(\)/);
  assert.match(firstPlanFn, /persistOrdinaryFirstPage/);
});
