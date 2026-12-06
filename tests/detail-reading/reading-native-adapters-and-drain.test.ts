import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingChapter,
  type LocalReadingLayout,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import {
  ReadingLayoutEngine,
  scalarChunkPaginator,
  type ReadingTypographySpec,
  type ReadingViewportSpec,
} from '../../entry/src/main/ets/features/reading/application/ReadingLayoutEngine.ts';
import {
  createNativeReadingLayoutEngine,
  ReadingNativeLayoutAdapter,
  type ReadingNativeLayoutFallbackReason,
  type ReadingParagraphMeasurer,
} from '../../entry/src/main/ets/features/reading/application/ReadingNativeLayoutAdapter.ts';
import {
  ReadingNativeTurnStageAdapter,
  type ReadingNativeContinuousScrollRequest,
  type ReadingNativeContinuousStagePort,
  type ReadingNativePagedStagePort,
  type ReadingNativePagedTurnRequest,
} from '../../entry/src/main/ets/features/reading/application/ReadingNativeTurnStageAdapter.ts';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import {
  ReadingProgressJournal,
  type ReadingProgressJournalStorage,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressJournal.ts';
import {
  drainReadingProgressJournal,
  ReadingProgressJournalDrain,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressJournalDrain.ts';
import type {
  ChapterPaginationResult,
  TurnPresentationEvent,
  TurnStageHostSink,
} from '../../entry/src/main/ets/features/reading/application/ReadingSessionContractsV2.ts';

function sampleViewport(width = 390, height = 120): ReadingViewportSpec {
  return { width, height };
}

function sampleTypography(paragraphSpacing = 12): ReadingTypographySpec {
  return { fontSize: 18, lineHeight: 1.5, fontScale: 1, paragraphSpacing };
}

function sampleLayout(): LocalReadingLayout {
  return { viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 1.5 };
}

test('ReadingNativeLayoutAdapter delegates native paragraph measurement with Unicode scalar fidelity and title reserve to ReadingLayoutEngine', () => {
  const chapter: LocalReadingChapter = {
    bookId: 'book-native-1',
    chapterIndex: 0,
    chapterTitle: 'Chapter One',
    bodyVersion: 'bv-1',
    processingVersion: 'pv-1',
    content: 'A😀BCDE\nFGHIJK\nLMNOPQ',
  };

  let probeReads = 0;
  const measuredParagraphs: string[] = [];
  const measurer: ReadingParagraphMeasurer = {
    readUnicodeProbe() {
      probeReads += 1;
      return {
        count: 1,
        readLine: () => ({
          startIndex: 0,
          endIndex: 4,
          height: 24,
          topHeight: 0,
          width: 48,
          baseline: 20,
        }),
      };
    },
    measureTitle() {
      return 30;
    },
    measureParagraph(request) {
      measuredParagraphs.push(request.text);
      // Split each paragraph into 2 native lines (UTF-16 offsets) of 30vp each,
      // verifying surrogate pair '😀' (2 UTF-16 code units, 1 Unicode scalar).
      const mid = request.text.startsWith('A😀B') ? 4 : Math.floor(request.text.length / 2);
      return {
        lines: [
          { startIndex: 0, endIndex: mid, height: 30, topHeight: 0, width: 180, baseline: 24 },
          { startIndex: mid, endIndex: request.text.length, height: 30, topHeight: 30, width: 180, baseline: 54 },
        ],
        spanHeight: (firstLine, lastLine) => (lastLine - firstLine + 1) * 30,
      };
    },
  };

  const fallbacks: ReadingNativeLayoutFallbackReason[] = [];
  const engine = createNativeReadingLayoutEngine({
    measurer,
    titleToBodySpacing: 10,
    onFallback: (reason) => fallbacks.push(reason),
  });

  // First page capacity = 140 - (30 + 10) = 100vp -> fits Para 0 (60vp), Para 1 first line would need +12+30 = 102 > 100.
  // Second page capacity = 140vp -> fits Para 1 (60vp) + 12vp spacing + Para 2 (60vp) = 132 <= 140.
  const result = engine.paginateChapter(chapter, sampleViewport(390, 140), sampleTypography(12));
  assert.deepEqual(fallbacks, []);
  assert.equal(probeReads, 1);
  assert.deepEqual(measuredParagraphs, ['A😀BCDE', 'FGHIJK', 'LMNOPQ']);
  assert.equal(result.totalPages, 2);

  // Page 0 covers 'A😀BCDE' = 6 Unicode scalars (even though UTF-16 length is 7)
  assert.equal(result.pages[0]?.startOffset, 0);
  assert.equal(result.pages[0]?.endOffset, 6);

  // Page 1 starts at scalar 7 (skipping '\n' at scalar 6) and ends at scalar 20
  assert.equal(result.pages[1]?.startOffset, 7);
  assert.equal(result.pages[1]?.endOffset, 20);
  assert.equal(result.pages[1]?.chapterProgress, 1);

  // Cache hit does not re-measure paragraphs
  const cached = engine.paginateChapter(chapter, sampleViewport(390, 140), sampleTypography(12));
  assert.equal(cached, result);
  assert.equal(measuredParagraphs.length, 3);
});

test('ReadingNativeLayoutAdapter falls back deterministically to scalarChunkPaginator when measurer is absent, unavailable, or probe fails', () => {
  const chapter: LocalReadingChapter = {
    bookId: 'book-fallback',
    chapterIndex: 2,
    chapterTitle: 'Fallback Chapter',
    content: 'Hello world. '.repeat(80),
  };
  const viewport = sampleViewport(390, 844);
  const typography = sampleTypography(8);
  const expectedFallback = scalarChunkPaginator(chapter, viewport, typography);

  // 1. Headless (no measurer)
  const headlessReasons: ReadingNativeLayoutFallbackReason[] = [];
  const headlessEngine = new ReadingLayoutEngine({
    adapter: new ReadingNativeLayoutAdapter({
      onFallback: (r) => headlessReasons.push(r),
    }),
  });
  assert.deepEqual(headlessEngine.paginateChapter(chapter, viewport, typography).pages, expectedFallback);
  assert.deepEqual(headlessReasons, ['noMeasurer']);

  // 2. Native measurer returns undefined
  const unavailableReasons: ReadingNativeLayoutFallbackReason[] = [];
  const unavailableEngine = createNativeReadingLayoutEngine({
    measurer: {
      measureParagraph: () => undefined,
    },
    onFallback: (r) => unavailableReasons.push(r),
  });
  assert.deepEqual(unavailableEngine.paginateChapter(chapter, viewport, typography).pages, expectedFallback);
  assert.deepEqual(unavailableReasons, ['measurementUnavailable']);

  // 3. Invalid unicode probe (mismatching UTF-16/scalar mapping)
  const badProbeReasons: ReadingNativeLayoutFallbackReason[] = [];
  const badProbeEngine = createNativeReadingLayoutEngine({
    measurer: {
      readUnicodeProbe: () => ({
        count: 1,
        readLine: () => ({
          startIndex: 0,
          endIndex: 3, // Wrong for 'A😀B' (should be 4 UTF-16 code units)
          height: 20,
          topHeight: 0,
          width: 40,
          baseline: 16,
        }),
      }),
      measureParagraph: () => {
        throw new Error('should not measure when probe fails');
      },
    },
    onFallback: (r) => badProbeReasons.push(r),
  });
  assert.deepEqual(badProbeEngine.paginateChapter(chapter, viewport, typography).pages, expectedFallback);
  assert.deepEqual(badProbeReasons, ['unicodeProbeUnavailable']);
});

test('ReadingNativeTurnStageAdapter bridges paged deferred turns, rollback cancel, cross-chapter requests, continuous scroll, and teardown', async () => {
  const presented: TurnPresentationEvent[] = [];
  const cancelled: Array<{ id: string; reason: string }> = [];
  const pagedRequests: ReadingNativePagedTurnRequest[] = [];
  const continuousScrolls: ReadingNativeContinuousScrollRequest[] = [];
  let pagedReleased = false;
  let continuousReleased = false;

  const ch0: ChapterPaginationResult = {
    chapterIndex: 0,
    chapterTitle: 'Ch 0',
    bodyVersion: 'bv0',
    processingVersion: 'pv0',
    content: 'ch0',
    totalPages: 2,
    pages: [
      { pageIndex: 0, startOffset: 0, endOffset: 50, chapterProgress: 0.5 },
      { pageIndex: 1, startOffset: 50, endOffset: 100, chapterProgress: 1 },
    ],
  };
  const ch1: ChapterPaginationResult = {
    chapterIndex: 1,
    chapterTitle: 'Ch 1',
    bodyVersion: 'bv1',
    processingVersion: 'pv1',
    content: 'ch1',
    totalPages: 2,
    pages: [
      { pageIndex: 0, startOffset: 0, endOffset: 60, chapterProgress: 0.5 },
      { pageIndex: 1, startOffset: 60, endOffset: 120, chapterProgress: 1 },
    ],
  };

  let activeChapterIndex = 0;
  const sink: TurnStageHostSink = {
    onNativeFramePresented(event) {
      activeChapterIndex = event.chapterIndex;
      presented.push(event);
    },
    onTurnCancelled(turnOperationId, reason) {
      cancelled.push({ id: turnOperationId, reason });
    },
    async requestAdjacentChapter(direction) {
      if (direction === 'next' && activeChapterIndex === 0) return ch1;
      if (direction === 'prev' && activeChapterIndex === 1) return ch0;
      return undefined;
    },
  };

  const pagedPort: ReadingNativePagedStagePort = {
    defersPresentation: true,
    presentPageTurn(req) {
      pagedRequests.push(req);
    },
    cancelTurn(id, reason) {
      cancelled.push({ id: `port:${id}`, reason });
    },
    release() {
      pagedReleased = true;
    },
  };

  const continuousPort: ReadingNativeContinuousStagePort = {
    defersPresentation: false,
    scrollViewportBy(req) {
      continuousScrolls.push(req);
    },
    release() {
      continuousReleased = true;
    },
  };

  const adapter = new ReadingNativeTurnStageAdapter({
    sink,
    layoutProvider: sampleLayout,
    initialMode: 'bookTurn',
    pagedPort,
    continuousPort,
  });
  adapter.bindChapterPages(0, ch0, 0);

  // 1. Deferred paged next holds until native frame presented confirms it
  const op1 = adapter.stepPagedNext('tap');
  assert.equal(op1.length > 0, true);
  assert.equal(presented.length, 0);
  assert.equal(adapter.hasPendingNativeTurn(op1), true);
  assert.equal(pagedRequests[0]?.pageIndex, 1);

  assert.equal(adapter.confirmNativeFramePresented(op1), true);
  assert.equal(presented.length, 1);
  assert.equal(presented[0]?.chapterIndex, 0);
  assert.equal(presented[0]?.pageIndex, 1);
  assert.equal(adapter.hasPendingNativeTurn(), false);

  // 2. Async cross-chapter turn is also deferred until native confirm, and cancel rolls back cleanly
  const opCross = adapter.stepPagedNext('autopage');
  await adapter.waitForPendingTransition();
  assert.equal(pagedRequests.at(-1)?.chapterIndex, 1);
  assert.equal(pagedRequests.at(-1)?.pageIndex, 0);
  assert.equal(presented.length, 1);

  adapter.onTurnCancelled(opCross, 'gestureCancel');
  assert.equal(presented.length, 1);
  assert.equal(adapter.getCurrentPageIndex(), 1);
  assert.equal(activeChapterIndex, 0);
  assert.deepEqual(cancelled, [
    { id: `port:${opCross}`, reason: 'gestureCancel' },
    { id: opCross, reason: 'gestureCancel' },
  ]);

  // 3. Re-step cross-chapter and confirm via onNativeFramePresented
  const opCross2 = adapter.stepPagedNext('tap');
  await adapter.waitForPendingTransition();
  adapter.onNativeFramePresented({
    turnOperationId: opCross2,
    chapterIndex: 1,
    pageIndex: 0,
    totalPages: 2,
    anchor: { chapterIndex: 1, chapterOffset: 0, chapterProgress: 0.5 },
    layout: sampleLayout(),
    trigger: 'tap',
  });
  assert.equal(presented.length, 2);
  assert.equal(presented[1]?.chapterIndex, 1);
  assert.equal(activeChapterIndex, 1);

  // 4. Continuous mode: scrollByViewport + visible range callback + boundary reach
  adapter.setMode('continuous');
  const opScroll = adapter.scrollByViewport('next', 'tap');
  assert.equal(opScroll.length > 0, true);
  assert.equal(continuousScrolls.length, 1);
  assert.equal(presented.at(-1)?.pageIndex, 1);

  const rangeOp = adapter.notifyContinuousVisibleRangeChanged(15, 0.25);
  assert.equal(rangeOp.length > 0, true);
  assert.equal(presented.at(-1)?.trigger, 'scroll');
  assert.equal(presented.at(-1)?.pageIndex, 0);
  assert.equal(presented.at(-1)?.anchor.chapterOffset, 15);

  const prevBoundary = await adapter.notifyContinuousBoundaryReached('prev');
  assert.equal(prevBoundary?.chapterIndex, 0);
  assert.equal(presented.at(-1)?.chapterIndex, 0);
  assert.equal(presented.at(-1)?.pageIndex, 1);

  // 5. Retire cancels pending turns (if any) and releases both ports
  await adapter.retireAndRelease();
  assert.equal(pagedReleased, true);
  assert.equal(continuousReleased, true);
  assert.equal(adapter.stepPagedNext('tap'), '');
});

function createMemoryJournalStorage(
  initialRaw = '',
  withQuarantine = true,
): ReadingProgressJournalStorage & { raw(): string; quarantinedCount(): number } {
  let raw = initialRaw;
  let quarantinedCount = 0;
  return {
    async read(): Promise<string> {
      return raw;
    },
    async write(next: string): Promise<void> {
      raw = next;
    },
    ...(withQuarantine
      ? {
          async quarantine(): Promise<void> {
            quarantinedCount += 1;
            raw = '';
          },
        }
      : {}),
    raw: () => raw,
    quarantinedCount: () => quarantinedCount,
  };
}

test('ReadingProgressJournalDrain preserves three-state equivalence (confirmed clears, unknown preserves, corrupt recovers without deadlock)', async () => {
  // 1. CONFIRMED: initial write times out, queryOperation confirms 'committed' -> journal cleared!
  const seeded = JSON.stringify({
    version: 1,
    records: [
      {
        sourceId: LOCAL_SOURCE_ID,
        bookId: 'book-confirmed',
        sequence: 5,
        active: {
          sequence: 4,
          anchor: { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1 },
          layout: sampleLayout(),
          writeDispatched: false,
        },
        tail: {
          sequence: 5,
          title: 'Chapter 3',
          anchor: { chapterIndex: 3, chapterOffset: 240, chapterProgress: 0.6, bodyVersion: 'bv-3', processingVersion: 'pv-3' },
          layout: sampleLayout(),
          baseline: {
            kind: 'restored',
            progressRevision: 'rev-4',
            progress: { bookId: 'book-confirmed', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 50 },
          },
          writeDispatched: false,
        },
      },
    ],
  });

  const confirmedStorage = createMemoryJournalStorage(seeded);
  const confirmedJournal = new ReadingProgressJournal(confirmedStorage);
  const seenSaveParams: Array<Record<string, unknown>> = [];
  let gatewayMode: 'commit-on-query' | 'unknown' = 'commit-on-query';

  const runtime = {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'reading.progress.update') {
        seenSaveParams.push(params);
        throw new Error('IPC_TIMEOUT');
      }
      assert.equal(method, 'reading.progress.operation.query');
      if (gatewayMode === 'commit-on-query') {
        return {
          data: {
            status: 'committed',
            receipt: {
              sourceId: params['sourceId'],
              bookId: params['bookId'],
              operationId: params['operationId'],
              sequence: 5,
              committedRevision: 'rev-5',
              committedAt: 1700000200,
              result: {
                stored: true,
                sourceId: params['sourceId'],
                bookId: params['bookId'],
                chapterIndex: 3,
                chapterOffset: 240,
                chapterProgress: 0.6,
                updatedAt: 1700000200,
                progressRevision: 'rev-5',
                operationId: params['operationId'],
                operationReplayed: false,
              },
            },
          },
        };
      }
      return { data: { status: 'not_found' } };
    },
  } as unknown as ReadingGatewayRuntime;

  const gateway = new ReadingPositionGateway(runtime);
  const drain = new ReadingProgressJournalDrain(confirmedJournal, gateway);
  const confirmedResult = await drain.runOnce();

  assert.equal(confirmedResult.state, 'confirmed');
  assert.equal(confirmedResult.confirmed, 1);
  assert.equal(confirmedResult.unknown, 0);
  assert.equal(confirmedResult.corrupt, 0);
  assert.equal(seenSaveParams.length, 1);
  assert.equal(seenSaveParams[0]?.['operationId'], 'legacy-drain-local-book-confirmed-5-3-240');
  assert.equal(seenSaveParams[0]?.['expectedProgressRevision'], 'rev-4');
  assert.equal(await confirmedJournal.read(LOCAL_SOURCE_ID, 'book-confirmed'), undefined);
  assert.equal(drain.hasCompleted(), true);

  // 2. UNKNOWN: save fails and queryOperation returns 'not_found' -> journal record stays intact!
  gatewayMode = 'unknown';
  const unknownStorage = createMemoryJournalStorage(seeded);
  const unknownJournal = new ReadingProgressJournal(unknownStorage);
  const unknownDrain = new ReadingProgressJournalDrain(unknownJournal, gateway);
  const unknownResult = await unknownDrain.runOnce();

  assert.equal(unknownResult.state, 'unknown');
  assert.equal(unknownResult.unknown, 1);
  assert.equal(unknownResult.confirmed, 0);
  assert.equal(unknownDrain.hasCompleted(), false);
  const preserved = await unknownJournal.read(LOCAL_SOURCE_ID, 'book-confirmed');
  assert.equal(preserved?.sequence, 5);
  assert.equal(preserved?.tail?.anchor.chapterOffset, 240);

  // Retry succeeds once Core confirms
  gatewayMode = 'commit-on-query';
  const retryResult = await unknownDrain.runOnce();
  assert.equal(retryResult.state, 'confirmed');
  assert.equal(await unknownJournal.read(LOCAL_SOURCE_ID, 'book-confirmed'), undefined);

  // 3. CORRUPT (with quarantine): unlocks corruptBlocked so future puts/reads succeed without deadlock
  const corruptStorage = createMemoryJournalStorage('{corrupt-json', true);
  const corruptJournal = new ReadingProgressJournal(corruptStorage);
  const corruptResult = await drainReadingProgressJournal(corruptJournal, gateway);

  assert.equal(corruptResult.state, 'corrupt');
  assert.equal(corruptResult.corrupt, 1);
  assert.equal(corruptStorage.quarantinedCount(), 1);
  // Crucially: NO corruptBlocked deadlock on subsequent journal writes & reads!
  await corruptJournal.put({
    sourceId: LOCAL_SOURCE_ID,
    bookId: 'book-after-corrupt',
    sequence: 1,
    tail: {
      sequence: 1,
      anchor: { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1 },
      layout: sampleLayout(),
      writeDispatched: false,
    },
  });
  const afterCorrupt = await corruptJournal.read(LOCAL_SOURCE_ID, 'book-after-corrupt');
  assert.equal(afterCorrupt?.sequence, 1);

  // 4. CORRUPT (without quarantine): resets unreadable storage cleanly without deadlock
  const corruptNoQStorage = createMemoryJournalStorage('{bad-json', false);
  const corruptNoQJournal = new ReadingProgressJournal(corruptNoQStorage);
  const corruptNoQResult = await drainReadingProgressJournal(corruptNoQJournal, gateway);
  assert.equal(corruptNoQResult.state, 'corrupt');
  assert.equal(corruptNoQStorage.raw(), '');
  assert.deepEqual(await corruptNoQJournal.all(), []);

  // 5. Genuine IO failure (not corrupt): classified as 'unknown', never wipes storage
  const ioErrorJournal = new ReadingProgressJournal({
    async read() {
      throw new Error('EACCES');
    },
    async write() {
      throw new Error('should not wipe');
    },
  });
  const ioResult = await drainReadingProgressJournal(ioErrorJournal, gateway);
  assert.equal(ioResult.state, 'unknown');
  assert.equal(ioResult.unknown, 1);
  assert.equal(ioResult.corrupt, 0);
});
