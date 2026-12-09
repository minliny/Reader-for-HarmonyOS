import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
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
  type ReadingExitProgressGateway,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts';
import { createCoreReadingLayout } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import {
  clearLibraryActivationCacheResets,
  flushRegisteredLibraryCaches,
} from '../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingLayout,
  type LocalReadingProgress,
  type LocalReadingProgressState,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';

const coreFixture = JSON.parse(readFileSync(new URL('../contracts/rpc-projections.json', import.meta.url), 'utf8'));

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

test('R18 & M28: flushRegisteredLibraryCaches rejects queued ReadingSessionProgressOwner intents instead of stranding callers, and clearLibraryActivationCacheResets unregisters scoped owners & journals', async () => {
  const scopeOwner = { id: 'r18-scope-owner' };
  const storage = createMemoryStorage();
  const journal = new ReadingProgressJournal(storage, scopeOwner);
  let releasePendingRead!: () => void;
  let writes = 0;

  const runtime = {
    getReadingProgressJournal: () => journal,
    captureReadingContentValidity: () => () => true,
    notifyBackgroundReadingProgressConfirmed: () => {},
    runSerial: async <T>(_k: string, op: () => Promise<T>): Promise<T> => await op(),
  } as unknown as ReadingGatewayRuntime;

  const owner = new ReadingSessionProgressOwner(runtime, 'src-r18', 'book-r18', op => op());
  const layout = createCoreReadingLayout(400, 800, 1.5, 36);
  const access: ReadingSessionProgressAccess = {
    read: async () => ({ kind: 'missing', progressRevision: 'rev-0' }),
    write: async (_title, anchor) => {
      writes += 1;
      return {
        bookId: 'book-r18',
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        updatedAt: 1,
        locationRevision: 'loc-1',
        progressRevision: 'rev-1',
        bodyVersion: 'b1',
        processingVersion: 'p1',
      };
    },
  };

  // Pause drain in restorePendingState / checkpoint by blocking journal.read, then queue a tail intent.
  let holdRead = true;
  const origRead = storage.read.bind(storage);
  storage.read = async () => {
    if (holdRead) {
      await new Promise<void>((resolve) => { releasePendingRead = resolve; });
    }
    return await origRead();
  };

  const p1 = owner.persistPresented('Ch 1', {
    chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1, bodyVersion: 'b1', processingVersion: 'p1',
  }, layout, access);
  // Queue tail while drain() is awaiting restorePendingState()
  const p2 = owner.persistPresented('Ch 1', {
    chapterIndex: 1, chapterOffset: 20, chapterProgress: 0.2, bodyVersion: 'b1', processingVersion: 'p1',
  }, layout, access);
  await assert.rejects(p1, /READING_PRESENTED_PROGRESS_SUPERSEDED/);

  // R18: flushRegisteredLibraryCaches() clears active/tail/latest and rejects p2 immediately.
  flushRegisteredLibraryCaches();
  await assert.rejects(p2, /READING_PRESENTED_PROGRESS_INVALIDATED/);

  holdRead = false;
  releasePendingRead();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(writes, 0, 'invalidated drain must not execute writes or touch new library');

  // M28: clearLibraryActivationCacheResets(scopeOwner) removes scoped listeners on both owner & journal.
  await journal.save('src-r18', 'book-r18', 1, {
    sequence: 1, anchor: { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1, bodyVersion: 'b1', processingVersion: 'p1' },
    layout, writeDispatched: false,
  });
  assert.equal((await journal.all()).length, 1);
  clearLibraryActivationCacheResets(scopeOwner);
  clearLibraryActivationCacheResets(runtime);
  flushRegisteredLibraryCaches();
  // Journal remained populated because its scopeOwner reset callback was unregistered cleanly!
  assert.equal((await journal.all()).length, 1);
});
