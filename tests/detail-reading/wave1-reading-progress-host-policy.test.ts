import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import { readReadingEntrySnapshot } from '../../entry/src/main/ets/features/reading/application/ReadingEntrySnapshot.ts';
import {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
  type ReadingContinuousProgressHost,
  type ReadingExitProgressGateway,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts';
import { createCoreReadingLayout } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingProgress,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';

const coreFixture = JSON.parse(readFileSync(new URL('../contracts/rpc-projections.json', import.meta.url), 'utf8'));

test('H09: ReadingPositionGateway and ReadingEntrySnapshot decode Core authoritative pendingRestore.currentProgressUnverified', async () => {
  const pendingRestoreFixture = coreFixture.readingPendingRestore;
  const gatewayRuntime = {
    request: async () => ({
      data: pendingRestoreFixture.progressGet,
    }),
    supportsCoreCapability: () => true,
  } as unknown as ReadingGatewayRuntime;
  const gateway = new ReadingPositionGateway(gatewayRuntime);
  const readState = await gateway.read({ sourceId: LOCAL_SOURCE_ID, bookId: pendingRestoreFixture.entrySnapshot.bookId }, () => true);
  assert.equal(readState.kind, 'missing');
  assert.equal(readState.pendingRestoreUnverified, true);

  const snapshotRuntime = {
    supportsCoreCapability: (cap: string) => cap === 'reading.entry.snapshot.v1' || cap === 'reading.entry.snapshot.window.v1',
    request: async () => ({
      data: pendingRestoreFixture.entrySnapshot,
    }),
  } as unknown as ReadingGatewayRuntime;
  const entry = await readReadingEntrySnapshot(snapshotRuntime, LOCAL_SOURCE_ID, pendingRestoreFixture.entrySnapshot.bookId, undefined, () => true, undefined, 16384);
  assert.ok(entry !== undefined);
  assert.equal(entry.progress.kind, 'missing');
  assert.equal(entry.progress.pendingRestoreUnverified, true);
});

test('H09: ReadingExitProgressCoordinator suppresses unverified (chapter 0, offset 0) on exit handoff and continuous backgrounding, but persists explicit movement', async () => {
  const producers = new ReaderProgressProducerHost();
  const coordinator = new ReadingExitProgressCoordinator(producers);
  const layout = createCoreReadingLayout(400, 800, 1.5, 36);
  const ch0: ReadingSessionChapter = {
    sourceId: LOCAL_SOURCE_ID,
    bookId: 'local-unverified',
    chapterIndex: 0,
    chapterTitle: 'Ch 0',
    chapterUrl: undefined,
    content: '0123456789',
    contentVersion: 'v1',
    images: [],
    bodyVersion: 'b1',
    processingVersion: 'p1',
    extractionVia: 'local',
  };
  const handoffCalls: Array<{ chapterIndex: number; chapterOffset: number }> = [];
  let pendingHandoffs = 0;
  const exitGateway: ReadingExitProgressGateway = {
    handoffPendingProgress: () => { pendingHandoffs += 1; },
    handoffPresentedProgress: (_bookId, _title, anchor) => {
      handoffCalls.push({ chapterIndex: anchor.chapterIndex, chapterOffset: anchor.chapterOffset });
    },
  };

  // 1. Exit/book-switch at chapter 0, offset 0 with suppressInitialUnverifiedPersist=true must NOT overwrite with (0, 0).
  coordinator.handoff(exitGateway, undefined, () => ({
    identity: { sourceId: LOCAL_SOURCE_ID, bookId: 'local-unverified' },
    chapter: ch0,
    continuous: false,
    suppressInitialUnverifiedPersist: true,
    continuousScalar: () => 0,
    visibleScalar: () => 0,
    visibleCurrent: () => true,
    ttsOwnsPosition: () => false,
    scalarCount: () => 10,
    layout: () => layout,
  }));
  assert.equal(pendingHandoffs, 1);
  assert.deepEqual(handoffCalls, []);

  // 2. Explicit movement to offset 4 persists normally even before committed state updates.
  coordinator.handoff(exitGateway, undefined, () => ({
    identity: { sourceId: LOCAL_SOURCE_ID, bookId: 'local-unverified' },
    chapter: ch0,
    continuous: false,
    suppressInitialUnverifiedPersist: true,
    continuousScalar: () => 0,
    visibleScalar: () => 4,
    visibleCurrent: () => true,
    ttsOwnsPosition: () => false,
    scalarCount: () => 10,
    layout: () => layout,
  }));
  assert.deepEqual(handoffCalls, [{ chapterIndex: 0, chapterOffset: 4 }]);

  // 3. Continuous-mode background flush at (chapter 0, offset 0) suppresses persist while still running settled().
  const continuousWrites: number[] = [];
  let settledCalls = 0;
  let continuousScalar = 0;
  const continuousHost: ReadingContinuousProgressHost = {
    active: () => true,
    suppressInitialUnverifiedPersist: () => true,
    identity: () => ({ sourceId: LOCAL_SOURCE_ID, bookId: 'local-unverified' }),
    layout: () => layout,
    capture: () => ({
      chapter: ch0,
      scalar: continuousScalar,
      scalarCount: 10,
      revision: 1,
      ownsSample: () => true,
    }),
    latestSample: () => ch0,
    revision: () => 1,
    visibleScalar: () => continuousScalar,
    gateway: () => ({
      runProgressCommitSerial: op => op(),
      persistPresentedProgress: async (_id, _t, anchor): Promise<LocalReadingProgress> => {
        continuousWrites.push(anchor.chapterOffset);
        return {
          bookId: 'local-unverified',
          chapterIndex: anchor.chapterIndex,
          chapterOffset: anchor.chapterOffset,
          chapterProgress: anchor.chapterProgress,
          updatedAt: 100,
          progressRevision: 'rev-1',
          locationRevision: 'loc-1',
          bodyVersion: 'b1',
          processingVersion: 'p1',
        };
      },
      loadProgress: async () => ({ kind: 'missing', progressRevision: 'rev-0' }),
    }),
    publish: () => {},
    completed: () => {},
    settled: () => { settledCalls += 1; },
    failed: () => {},
  };
  await coordinator.commitContinuous(continuousHost);
  assert.deepEqual(continuousWrites, []);
  assert.equal(settledCalls, 1);

  continuousScalar = 5;
  await coordinator.commitContinuous(continuousHost);
  assert.deepEqual(continuousWrites, [5]);
});
