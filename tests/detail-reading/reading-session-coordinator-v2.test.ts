import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingChapter,
  type LocalReadingLayout,
  type LocalReadingProgress,
  type LocalReadingProgressState,
  type ReadingProgressOperationQueryResult,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingIdentity } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import {
  createReadingCorePort,
  createReadingHostDeps,
} from '../../entry/src/main/ets/features/reading/application/ReadingHostDeps.ts';
import { ReadingLayoutEngine } from '../../entry/src/main/ets/features/reading/application/ReadingLayoutEngine.ts';
import {
  drainLegacyProgressJournal,
  ReadingProgressCoalescingLane,
  type ProgressPositionWriter,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressCoalescingLane.ts';
import type {
  ReadingProgressSettlement,
  ReadingSessionSnapshot,
  ReadingTurnStage,
} from '../../entry/src/main/ets/features/reading/application/ReadingSessionContractsV2.ts';
import { ReadingSessionCoordinator } from '../../entry/src/main/ets/features/reading/application/ReadingSessionCoordinator.ts';

function sampleLayout(): LocalReadingLayout {
  return { viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 1.5 };
}

function sampleAnchor(chapterIndex: number, pageIndex: number): LocalReadingAnchor {
  return {
    chapterIndex,
    chapterOffset: pageIndex * 100,
    chapterProgress: Math.min(1, (pageIndex + 1) / 10),
    bodyVersion: 'body-v1',
    processingVersion: 'proc-v1',
  };
}

test('ReadingPositionGateway sends operationId, decodes replay, rejects mixed tx, and queries operations', async () => {
  const seenCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const runtime = {
    request: async (method: string, params: Record<string, unknown>) => {
      seenCalls.push({ method, params });
      if (method === 'reading.progress.update') {
        const opId = params['operationId'] as string | undefined;
        return {
          data: {
            stored: true,
            sourceId: params['sourceId'],
            bookId: params['bookId'],
            chapterIndex: params['chapterIndex'],
            chapterOffset: params['chapterOffset'],
            chapterProgress: params['chapterProgress'],
            updatedAt: 1700000100,
            progressRevision: 'rev-10',
            locationRevision: 'loc-1',
            bodyVersion: params['expectedBodyVersion'],
            processingVersion: params['expectedProcessingVersion'],
            ...(opId === undefined ? {} : { operationId: opId, operationReplayed: seenCalls.length > 1 }),
          },
        };
      }
      assert.equal(method, 'reading.progress.operation.query');
      if (params['operationId'] === 'op-committed') {
        return {
          data: {
            status: 'committed',
            receipt: {
              sourceId: 'src-1',
              bookId: 'book-1',
              operationId: 'op-committed',
              sequence: 4,
              committedRevision: 'rev-10',
              committedAt: 1700000100,
              result: {
                stored: true,
                sourceId: 'src-1',
                bookId: 'book-1',
                chapterIndex: 2,
                chapterOffset: 300,
                chapterProgress: 0.4,
                updatedAt: 1700000100,
                progressRevision: 'rev-10',
                operationId: 'op-committed',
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
  const identity: RemoteReadingIdentity = { sourceId: 'src-1', bookId: 'book-1' };
  const layout = sampleLayout();

  const first = await gateway.write(identity, {
    chapterIndex: 2,
    chapterOffset: 300,
    chapterProgress: 0.4,
    operationId: 'op-committed',
  }, undefined, { anchor: sampleAnchor(2, 3), layout });
  assert.equal(first.operationId, 'op-committed');
  assert.equal(first.operationReplayed, false);
  assert.equal(seenCalls[0]?.params['operationId'], 'op-committed');

  const replay = await gateway.write(identity, {
    chapterIndex: 2,
    chapterOffset: 300,
    chapterProgress: 0.4,
    operationId: 'op-committed',
  });
  assert.equal(replay.operationReplayed, true);

  await assert.rejects(
    gateway.write(identity, {
      chapterIndex: 2,
      chapterOffset: 300,
      chapterProgress: 0.4,
      locationRevision: 'loc-1',
      operationId: 'op-bad',
    }, undefined, undefined, undefined, 'tx-1'),
  );

  const committedQuery = await gateway.queryOperation(identity, 'op-committed');
  assert.equal(committedQuery.status, 'committed');
  assert.equal(committedQuery.receipt?.sequence, 4);
  assert.equal(committedQuery.receipt?.result.chapterOffset, 300);

  const missingQuery = await gateway.queryOperation(identity, 'op-missing');
  assert.equal(missingQuery.status, 'not_found');
  assert.equal(missingQuery.receipt, undefined);
});

test('ReadingProgressCoalescingLane coalesces 10 rapid turns into at most 2 Core writes and emits superseded', async () => {
  const dispatched: Array<{ operationId: string; offset: number }> = [];
  const settlements: ReadingProgressSettlement[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve): void => {
    releaseFirst = resolve;
  });

  const writer: ProgressPositionWriter = {
    async write(identity, update): Promise<LocalReadingProgress> {
      dispatched.push({ operationId: update.operationId ?? '', offset: update.chapterOffset });
      if (dispatched.length === 1) {
        await firstGate;
      }
      return {
        bookId: identity.bookId,
        chapterIndex: update.chapterIndex,
        chapterOffset: update.chapterOffset,
        chapterProgress: update.chapterProgress,
        updatedAt: 100 + dispatched.length,
        progressRevision: `rev-${dispatched.length}`,
        operationId: update.operationId,
        operationReplayed: false,
      };
    },
    async queryOperation(): Promise<ReadingProgressOperationQueryResult> {
      return { status: 'not_found' };
    },
  };

  let seq = 0;
  const lane = new ReadingProgressCoalescingLane({
    identity: { sourceId: LOCAL_SOURCE_ID, bookId: 'book-1' },
    gateway: writer,
    initialProgressRevision: 'rev-0',
    now: (): number => 1000 + seq,
    idFactory: (): string => `op-${++seq}`,
    onSettlement: (s): void => {
      settlements.push(s);
    },
  });

  const layout = sampleLayout();
  for (let page = 1; page <= 10; page += 1) {
    lane.submit({ anchor: sampleAnchor(0, page), layout });
  }
  releaseFirst();
  await lane.waitForIdle();

  assert.equal(dispatched.length, 2);
  assert.deepEqual(
    dispatched.map((d) => d.offset),
    [100, 1000],
  );
  const supersededIds = settlements
    .filter((s) => s.kind === 'superseded')
    .map((s) => s.operationId);
  assert.equal(supersededIds.length, 8);
  assert.equal(lane.progressRevision, 'rev-2');
});

test('ReadingProgressCoalescingLane settles unknown without blocking and reconciles committed vs not_found', async () => {
  let failNextWrite = true;
  let queryMode: 'committed' | 'not_found' = 'committed';
  const dispatchedOffsets: number[] = [];
  const settlements: ReadingProgressSettlement[] = [];

  const writer: ProgressPositionWriter = {
    async write(identity, update): Promise<LocalReadingProgress> {
      dispatchedOffsets.push(update.chapterOffset);
      if (failNextWrite) {
        failNextWrite = false;
        throw new Error('IPC_TIMEOUT');
      }
      return {
        bookId: identity.bookId,
        chapterIndex: update.chapterIndex,
        chapterOffset: update.chapterOffset,
        chapterProgress: update.chapterProgress,
        updatedAt: 200,
        progressRevision: `rev-${dispatchedOffsets.length}`,
        operationId: update.operationId,
        operationReplayed: false,
      };
    },
    async queryOperation(identity, operationId): Promise<ReadingProgressOperationQueryResult> {
      if (queryMode === 'not_found') {
        return { status: 'not_found' };
      }
      return {
        status: 'committed',
        receipt: {
          sourceId: identity.sourceId,
          bookId: identity.bookId,
          operationId,
          sequence: 1,
          committedRevision: 'rev-query-1',
          committedAt: 199,
          result: {
            bookId: identity.bookId,
            chapterIndex: 0,
            chapterOffset: 100,
            chapterProgress: 0.2,
            updatedAt: 199,
            progressRevision: 'rev-query-1',
            operationId,
            operationReplayed: true,
          },
        },
      };
    },
  };

  let id = 0;
  const lane = new ReadingProgressCoalescingLane({
    identity: { sourceId: 'src-1', bookId: 'book-2' },
    gateway: writer,
    idFactory: (): string => `op-${++id}`,
    now: (): number => 5000,
    onSettlement: (s): void => {
      settlements.push(s);
    },
  });

  const layout = sampleLayout();
  lane.submit({ anchor: sampleAnchor(0, 1), layout });
  lane.submit({ anchor: sampleAnchor(0, 5), layout });
  await lane.waitForIdle();

  assert.equal(lane.hasUnknownOperation, true);
  assert.equal(settlements.at(-1)?.kind, 'unknown');
  assert.deepEqual(dispatchedOffsets, [100]);

  // Case A: Core committed op-1; reconcile advances immediately to pending op-2 (offset 500).
  queryMode = 'committed';
  const reconciled = await lane.reconcileUnknown();
  assert.equal(reconciled?.kind, 'committed');
  assert.equal(lane.hasUnknownOperation, false);
  assert.deepEqual(dispatchedOffsets, [100, 500]);

  // Case B: Core missed write (`not_found`), retry executes pending target cleanly.
  failNextWrite = true;
  queryMode = 'not_found';
  lane.submit({ anchor: sampleAnchor(0, 6), layout });
  await lane.waitForIdle();
  assert.equal(lane.hasUnknownOperation, true);
  await lane.reconcileUnknown();
  assert.equal(lane.hasUnknownOperation, false);
  assert.deepEqual(dispatchedOffsets, [100, 500, 600, 600]);
});

test('drainLegacyProgressJournal drains latest checkpoints to Core and clears cleared records', async () => {
  const cleared: Array<{ sourceId: string; bookId: string; sequence: number }> = [];
  const written: Array<{ bookId: string; offset: number; operationId: string }> = [];
  const layout = sampleLayout();
  const journal = {
    async all() {
      return [
        {
          sourceId: LOCAL_SOURCE_ID,
          bookId: 'book-ok',
          sequence: 3,
          active: { anchor: sampleAnchor(0, 1), layout, title: 'Ch 0' },
          tail: { anchor: sampleAnchor(1, 4), layout, title: 'Ch 1' },
        },
        {
          sourceId: 'src-remote',
          bookId: 'book-fail',
          sequence: 2,
          active: { anchor: sampleAnchor(2, 1), layout },
        },
      ];
    },
    async clear(sourceId: string, bookId: string, sequence: number): Promise<void> {
      cleared.push({ sourceId, bookId, sequence });
    },
  };

  const result = await drainLegacyProgressJournal(journal, async (identity, anchor, _layout, _title, opId) => {
    if (identity.bookId === 'book-fail') {
      throw new Error('NETWORK_DOWN');
    }
    written.push({ bookId: identity.bookId, offset: anchor.chapterOffset, operationId: opId });
  });

  assert.deepEqual(result, { drained: 1, failed: 1 });
  assert.equal(written[0]?.bookId, 'book-ok');
  assert.equal(written[0]?.offset, 400);
  assert.deepEqual(cleared, [{ sourceId: LOCAL_SOURCE_ID, bookId: 'book-ok', sequence: 3 }]);
});

test('ReadingSessionCoordinator drives loading->ready/error, non-blocking AutoPage, cancel no-op, cross-chapter, and INV-08 dispose order', async () => {
  const lifecycleTrace: string[] = [];
  const coreWrites: number[] = [];
  let releaseCoreWrite!: () => void;
  const blockedWrite = new Promise<void>((resolve): void => {
    releaseCoreWrite = resolve;
  });

  const stage: ReadingTurnStage = {
    setMode(): void {},
    bindChapterPages(chapterIndex: number): void {
      lifecycleTrace.push(`stage:bind:${chapterIndex}`);
    },
    async retireAndRelease(): Promise<void> {
      lifecycleTrace.push('stage');
    },
  };

  const layoutEngine = new ReadingLayoutEngine();
  const chapters = new Map<number, LocalReadingChapter>([
    [
      0,
      {
        bookId: 'b1',
        chapterIndex: 0,
        chapterTitle: 'Chapter 0',
        bodyVersion: 'bv-0',
        processingVersion: 'pv-0',
        content: 'A'.repeat(2500),
      },
    ],
    [
      1,
      {
        bookId: 'b1',
        chapterIndex: 1,
        chapterTitle: 'Chapter 1',
        bodyVersion: 'bv-1',
        processingVersion: 'pv-1',
        content: 'B'.repeat(2500),
      },
    ],
  ]);

  let autoPageTicks = 0;
  let shouldFailLoad = false;
  const coordinator = new ReadingSessionCoordinator({
    positionGateway: {
      async read(): Promise<LocalReadingProgressState> {
        return {
          kind: 'restored',
          progressRevision: 'rev-initial',
          progress: {
            bookId: 'b1',
            chapterIndex: 0,
            chapterOffset: 0,
            chapterProgress: 0,
            updatedAt: 50,
            progressRevision: 'rev-initial',
          },
        };
      },
      async write(identity, update): Promise<LocalReadingProgress> {
        coreWrites.push(update.chapterOffset);
        if (coreWrites.length === 1) {
          await blockedWrite;
        }
        return {
          bookId: identity.bookId,
          chapterIndex: update.chapterIndex,
          chapterOffset: update.chapterOffset,
          chapterProgress: update.chapterProgress,
          updatedAt: 60,
          progressRevision: `rev-${coreWrites.length}`,
          operationId: update.operationId,
          operationReplayed: false,
        };
      },
      async queryOperation(): Promise<ReadingProgressOperationQueryResult> {
        return { status: 'not_found' };
      },
    },
    chapterLoader: async (_target, idx): Promise<LocalReadingChapter> => {
      if (shouldFailLoad) {
        throw new Error('CHAPTER_LOAD_FAILED');
      }
      const ch = chapters.get(idx);
      if (ch === undefined) throw new Error(`Missing chapter ${idx}`);
      return ch;
    },
    layoutEngine,
    initialViewport: { width: 390, height: 844 },
    initialTypography: { fontSize: 18, lineHeight: 1.5, fontScale: 1, paragraphSpacing: 8 },
    stage,
    tts: {
      async pauseAndDispose(): Promise<void> {
        lifecycleTrace.push('tts');
      },
    },
    releaseImages: async (): Promise<void> => {
      lifecycleTrace.push('images');
    },
    closeGateway: async (): Promise<void> => {
      lifecycleTrace.push('gateway');
    },
    onAutoPageFramePresented: (): void => {
      autoPageTicks += 1;
    },
  });

  const observedPhases: ReadingSessionSnapshot['phase'][] = [];
  const unsubscribe = coordinator.subscribe((snap): void => {
    observedPhases.push(snap.phase);
  });

  // Error phase check first
  shouldFailLoad = true;
  await coordinator.openSession({ sourceId: LOCAL_SOURCE_ID, bookId: 'b1' });
  assert.equal(coordinator.getSnapshot().phase, 'error');
  assert.equal(coordinator.getSnapshot().error?.message, 'CHAPTER_LOAD_FAILED');

  // Reopen cleanly after error
  shouldFailLoad = false;
  await coordinator.openSession({ sourceId: LOCAL_SOURCE_ID, bookId: 'b1' });
  assert.equal(coordinator.getSnapshot().phase, 'ready');
  assert.equal(coordinator.getChapterSpeechText(0)?.length, 2500);

  // Adjacent chapter navigation + boundary at chapter 0 prev
  assert.equal(await coordinator.requestAdjacentChapter('prev'), undefined);
  const nextChapter = await coordinator.requestAdjacentChapter('next');
  assert.equal(nextChapter?.chapterIndex, 1);

  // Cancel triggers 0 Core writes
  coordinator.onTurnCancelled('turn-cancel-1', 'gestureCancel');
  assert.equal(coreWrites.length, 0);

  // Frame presented advances AutoPage & visible snapshot immediately even while Core write is blocked
  coordinator.onNativeFramePresented({
    turnOperationId: 'turn-1',
    chapterIndex: 0,
    pageIndex: 1,
    totalPages: 4,
    anchor: sampleAnchor(0, 1),
    layout: sampleLayout(),
    trigger: 'autopage',
  });
  assert.equal(autoPageTicks, 1);
  assert.equal(coordinator.getSnapshot().currentPageIndex, 1);
  assert.equal(coreWrites.length, 1);

  releaseCoreWrite();

  // Rapid dispose followed immediately by openSession serializes cleanly and follows INV-08 teardown order
  lifecycleTrace.length = 0;
  const disposeOp = coordinator.dispose();
  const reopenOp = coordinator.openSession({ sourceId: LOCAL_SOURCE_ID, bookId: 'b1' });
  await Promise.all([disposeOp, reopenOp]);

  assert.deepEqual(
    lifecycleTrace.slice(0, 5),
    ['tts', 'stage', 'images', 'gateway', 'stage:bind:0'],
  );
  assert.equal(coordinator.getSnapshot().phase, 'ready');
  assert.ok(observedPhases.includes('disposing'));
  assert.ok(observedPhases.includes('disposed'));

  // HostDeps adapter sanity check
  const corePort = createReadingCorePort({
    request: async () => ({ type: 'result', protocolVersion: 1, requestId: 1, data: {} }),
  } as unknown as ReadingGatewayRuntime);
  const deps = createReadingHostDeps({
    core: corePort,
    images: { loadImage: async () => undefined, releaseUnretained: async () => {} },
    windowAndInteraction: {
      getViewport: () => ({ width: 390, height: 844, topInset: 0, bottomInset: 0, isCompactWidth: true }),
      subscribeViewport: () => (): void => {},
    },
    preferences: {
      getAppearance: () => ({ fontSize: 18, lineHeight: 1.5, fontScale: 1, paragraphSpacing: 8, turnMode: 'flat' }),
      updateAppearance: async () => {},
      subscribeAppearance: () => (): void => {},
    },
    theme: {
      getTheme: () => ({ themeId: 'paper', backgroundColor: '#fff', textColor: '#111', isDark: false }),
      subscribeTheme: () => (): void => {},
    },
    fonts: { listFonts: () => [], getActiveFontId: () => 'default', setActiveFontId: async () => {} },
    tts: {
      isPrivacyAdmitted: async () => true,
      speak: async () => {},
      pause: async () => {},
      stopAndReleaseSession: async () => {},
      getPlaybackState: () => ({ status: 'idle', rate: 1 }),
    },
    brightness: { getBrightness: async () => 0.5, setBrightness: async () => {}, restoreSystemBrightness: async () => {} },
    shareAndRecords: { shareText: async () => {}, copyText: async () => {}, recordReadingTime: async () => {} },
  });
  assert.equal(deps.fonts.getActiveFontId(), 'default');

  unsubscribe();
  await coordinator.dispose();
});
