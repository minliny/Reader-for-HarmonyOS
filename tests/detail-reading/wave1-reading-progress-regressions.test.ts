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

import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
  },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReadingSessionProgressOwner, flushReadingSessionProgress, readingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { ReadingLegacyProgressDrain, drainLegacyReadingProgress } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
const { ReadingSessionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionGateway.ts');
hooks.deregister();

const coreFixture = JSON.parse(readFileSync(new URL('../contracts/rpc-projections.json', import.meta.url), 'utf8'));

test('H04: quarantining corrupt legacy progress cannot deadlock production progress writes', async () => {
  let raw: string | undefined = '{corrupt-json';
  const archived: string[] = [];
  const storage = {
    async read() { return raw; },
    async remove() { assert.fail('corrupt progress must be quarantined'); },
    async quarantine() {
      assert.ok(raw !== undefined);
      archived.push(raw);
      raw = undefined;
    },
  };
  let drain: Promise<void> | undefined;
  const runtime = {
    drainLegacyReadingProgress() {
      drain ??= drainLegacyReadingProgress(runtime, storage, () => true);
      return drain;
    },
    captureReadingContentValidity: () => () => true,
    supportsCoreCapability: (capability: string) => capability === 'reading.progress.compareAndSet.v1',
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') return { data: { found: false, progress: null, progressRevision: 'rev-1' } };
      assert.equal(method, 'reading.progress.update');
      assert.deepEqual(archived, ['{corrupt-json'], 'the owner waits for the migration before writing');
      assert.equal(typeof params.operationId, 'string');
      return { data: {
        sourceId: LOCAL_SOURCE_ID,
        bookId: 'book-corrupt',
        chapterIndex: params.chapterIndex,
        chapterOffset: params.chapterOffset,
        chapterProgress: params.chapterProgress,
        bodyVersion: params.expectedBodyVersion,
        processingVersion: params.expectedProcessingVersion,
        updatedAt: 100,
        stored: true,
        operationId: params.operationId,
        operationReplayed: false,
        progressRevision: 'rev-2',
        locationRevision: 'loc-2',
      } };
    },
  } as unknown as ReadingGatewayRuntime;
  const owner = new ReadingSessionProgressOwner(runtime, LOCAL_SOURCE_ID, 'book-corrupt', (operation) => operation());
  const anchor: LocalReadingAnchor = {
    chapterIndex: 2, chapterOffset: 45, chapterProgress: 0.25, bodyVersion: 'body-1', processingVersion: 'proc-1',
  };
  const layout: LocalReadingLayout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
  const stored = await owner.persistPresented('Ch 2', anchor, layout);
  assert.deepEqual(archived, ['{corrupt-json']);
  assert.equal(raw, undefined);
  assert.equal(stored.chapterIndex, 2);
  assert.equal(stored.chapterOffset, 45);
  assert.equal(stored.progressRevision, 'rev-2');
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

test('R18 & M28: library reset rejects queued progress and unregistering its runtime ends cache callbacks', async (t) => {
  let readStarted = Promise.withResolvers<void>();
  let releaseRead = Promise.withResolvers<void>();
  const writes: Record<string, unknown>[] = [];
  const runtime = {
    captureReadingContentValidity: () => () => true,
    supportsCoreCapability: () => true,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') {
        readStarted.resolve();
        await releaseRead.promise;
        return { data: { found: false, progress: null, progressRevision: 'rev-0' } };
      }
      assert.equal(method, 'reading.progress.update');
      writes.push(params);
      return { data: {
        sourceId: 'src-r18',
        bookId: 'book-r18',
        chapterIndex: params.chapterIndex,
        chapterOffset: params.chapterOffset,
        chapterProgress: params.chapterProgress,
        bodyVersion: params.expectedBodyVersion,
        processingVersion: params.expectedProcessingVersion,
        updatedAt: 100,
        stored: true,
        operationId: params.operationId,
        operationReplayed: false,
        progressRevision: 'rev-1',
        locationRevision: 'loc-1',
      } };
    },
  } as unknown as ReadingGatewayRuntime;
  t.after(() => clearLibraryActivationCacheResets(runtime));
  const getOwner = () => readingSessionProgressOwner(runtime, 'src-r18', 'book-r18');
  const owner = getOwner();
  const layout = createCoreReadingLayout(400, 800, 1.5, 36);
  const position = (offset: number): LocalReadingAnchor => ({
    chapterIndex: 1, chapterOffset: offset, chapterProgress: offset / 100, bodyVersion: 'b1', processingVersion: 'p1',
  });

  const first = owner.persistPresented('Ch 1', position(10), layout);
  await readStarted.promise;
  const supersededTail = owner.persistPresented('Ch 1', position(20), layout);
  const tail = owner.persistPresented('Ch 1', position(25), layout);
  await assert.rejects(supersededTail, /READING_PRESENTED_PROGRESS_SUPERSEDED/);
  flushRegisteredLibraryCaches();
  await assert.rejects(first, /READING_PRESENTED_PROGRESS_INVALIDATED/);
  await assert.rejects(tail, /READING_PRESENTED_PROGRESS_INVALIDATED/);
  releaseRead.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(writes, [], 'invalidated work must never reach the replacement library');

  readStarted = Promise.withResolvers<void>();
  releaseRead = Promise.withResolvers<void>();
  const nextOwner = getOwner();
  assert.notEqual(nextOwner, owner, 'switching libraries drops the scoped cache');
  const secondScopeCheck = nextOwner.persistPresented('Ch 1', position(30), layout);
  await readStarted.promise;
  clearLibraryActivationCacheResets(runtime);
  flushRegisteredLibraryCaches();
  releaseRead.resolve();
  assert.equal((await secondScopeCheck).chapterOffset, 30, 'closed scope does not receive a later cache reset callback');
  assert.deepEqual(writes.map((params) => params.chapterOffset), [30]);
});

test('runtime flush waits for the original receipt and advances an exit handoff from its captured baseline', { timeout: 3000 }, async (t) => {
  const identity = { sourceId: LOCAL_SOURCE_ID, bookId: 'book-flush-lane' };
  const firstDispatch = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const firstQuery = Promise.withResolvers<void>();
  const releaseQuery = Promise.withResolvers<void>();
  const secondDispatch = Promise.withResolvers<void>();
  const releaseSecond = Promise.withResolvers<void>();
  const updates: Record<string, unknown>[] = [];
  const queries: unknown[] = [];
  let current: (LocalReadingProgress & Record<string, unknown>) | undefined;
  let revision = 'rev-0';
  const runtime = {
    supportsCoreCapability: () => true,
    captureReadingContentValidity: () => () => true,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') {
        return { data: { found: current !== undefined, progress: current ?? null, progressRevision: revision } };
      }
      if (method === 'reading.progress.operation.query') {
        queries.push(params.operationId);
        firstQuery.resolve();
        await releaseQuery.promise;
        return { data: { status: 'committed', receipt: {
          ...identity, operationId: params.operationId, sequence: 1, committedRevision: revision,
          committedAt: 100, result: current,
        } } };
      }
      assert.equal(method, 'reading.progress.update');
      assert.equal(params.expectedProgressRevision, revision);
      updates.push(params);
      assert.equal(typeof params.operationId, 'string');
      revision = `rev-${updates.length}`;
      current = {
        ...identity,
        chapterIndex: Number(params.chapterIndex), chapterOffset: Number(params.chapterOffset),
        chapterProgress: Number(params.chapterProgress), locationRevision: `loc-${updates.length}`,
        progressRevision: revision, updatedAt: 100, stored: true,
        operationId: params.operationId, operationReplayed: false,
      };
      if (updates.length === 1) {
        firstDispatch.resolve();
        await releaseFirst.promise;
        throw new Error('Core connection closed after commit');
      }
      secondDispatch.resolve();
      await releaseSecond.promise;
      return { data: current };
    },
  } as unknown as ReadingGatewayRuntime;
  t.after(() => {
    releaseFirst.resolve();
    releaseQuery.resolve();
    releaseSecond.resolve();
    clearLibraryActivationCacheResets(runtime);
  });
  const owner = readingSessionProgressOwner(runtime, identity.sourceId, identity.bookId);
  const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
  const first = owner.persistPresented('First', { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1 }, layout);
  await firstDispatch.promise;
  const second = owner.persistPresented('Second', { chapterIndex: 2, chapterOffset: 20, chapterProgress: 0.2 }, layout,
    undefined, undefined, { kind: 'missing', progressRevision: 'rev-0' });
  owner.handoff();
  let flushed = false;
  const flush = flushReadingSessionProgress(runtime).then(() => { flushed = true; });
  releaseFirst.resolve();
  await firstQuery.promise;
  assert.equal(flushed, false);
  assert.equal(updates.length, 1);
  releaseQuery.resolve();
  await secondDispatch.promise;
  assert.equal(flushed, false);
  assert.deepEqual(queries, [updates[0].operationId]);
  assert.notEqual(updates[0].operationId, updates[1].operationId);
  releaseSecond.resolve();
  await flush;
  assert.equal((await first).progressRevision, 'rev-1');
  assert.equal((await second).progressRevision, 'rev-2');
  assert.equal(flushed, true);
});

test('an exit handoff retries a temporary Core admission rejection without inventing uncertainty', async (t) => {
  const identity = { sourceId: LOCAL_SOURCE_ID, bookId: 'book-exit-admission' };
  let updates = 0;
  const runtime = {
    captureReadingContentValidity: () => () => true,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') {
        return { data: { found: false, progress: null, progressRevision: 'rev-base' } };
      }
      assert.equal(method, 'reading.progress.update', 'a proven temporary rejection never needs an operation query');
      updates += 1;
      if (updates === 1) {
        throw Object.assign(new Error('Core admission blocked for storage apply'), { event: { error: {
          code: 'TRANSACTION_PENDING',
          details: { transactionKind: 'storageApply', pendingHostOperationCount: 1, retryAfterMillis: 100 },
        } } });
      }
      return { data: {
        ...identity, chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1, updatedAt: 100,
        locationRevision: 'loc-exit', progressRevision: 'rev-exit', operationId: params.operationId,
        stored: true, operationReplayed: false,
      } };
    },
  } as unknown as ReadingGatewayRuntime;
  const owner = readingSessionProgressOwner(runtime, identity.sourceId, identity.bookId);
  t.after(() => owner.retire());
  const exit = owner.persistPresented('Exit', { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1 },
    { viewportWidth: 400, viewportHeight: 800, fontScale: 1 });
  owner.handoff();
  await assert.rejects(exit, /Core admission blocked/);
  assert.equal(owner.pendingProgress()?.kind, 'restored');
  const progress = await owner.awaitPersistence();
  assert.equal(progress?.progressRevision, 'rev-exit');
  assert.equal(updates, 2);
});

test('source canonical progress joins the same legacy transaction while preserving target and history checks', { timeout: 3000 }, async (t) => {
  for (const scenario of ['same target', 'changed target', 'historical receipt'] as const) {
    await t.test(scenario, async (subtest) => {
      const identity = { sourceId: 'legacy-switch-source', bookId: 'legacy-switch-book' };
      const transactionId = 'legacy-switch-transaction';
      const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
      const target = { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1 };
      const original = {
        ...identity, ...target, updatedAt: 100, progressRevision: 'rev-original',
        locationRevision: 'loc-original', stored: true, transactionId, sourceSwitchFinalized: true,
      };
      const live = scenario === 'historical receipt'
        ? { ...original, chapterOffset: 30, chapterProgress: 0.3, progressRevision: 'rev-later', locationRevision: 'loc-later' }
        : original;
      const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let drain: InstanceType<typeof ReadingLegacyProgressDrain> | undefined;
      let raw: string | undefined = JSON.stringify({
        version: 1,
        records: [{
          ...identity, sequence: 7,
          active: {
            sequence: 7, anchor: target, layout, writeDispatched: true, transactionId,
            baseline: { kind: 'missing', progressRevision: 'rev-before-switch' },
          },
        }],
      });
      const storage = {
        async read() { return raw; },
        async remove() { raw = undefined; },
        async quarantine() { assert.fail('well-formed source-switch checkpoint'); },
      };
      let published = 0;
      const runtime = {
        supportsCoreCapability: () => true,
        captureReadingContentValidity: () => () => true,
        drainLegacyReadingProgress(sourceId?: string, bookId?: string) {
          drain ??= new ReadingLegacyProgressDrain(runtime, storage, () => true);
          return sourceId === undefined || bookId === undefined
            ? Promise.resolve(undefined)
            : drain.forBook(sourceId, bookId);
        },
        notifyBackgroundReadingProgressConfirmed: () => { published += 1; },
        async request(method: string, params: Record<string, unknown>) {
          requests.push({ method, params });
          if (method === 'reading.progress.get') {
            return { data: { found: true, progress: live, progressRevision: live.progressRevision } };
          }
          assert.equal(method, 'reading.progress.update');
          assert.equal(params.transactionId, transactionId);
          assert.equal(params.expectedProgressRevision, 'rev-before-switch');
          assert.equal(params.operationId, undefined);
          assert.equal(params.chapterOffset, target.chapterOffset);
          started.resolve();
          await release.promise;
          return { data: original };
        },
      } as unknown as ReadingGatewayRuntime;
      subtest.after(() => {
        release.resolve();
        clearLibraryActivationCacheResets(runtime);
      });
      const gateway = new ReadingSessionGateway(identity.sourceId, identity.bookId, { kind: 'remote' }, runtime, transactionId);
      const pendingTarget = scenario === 'changed target' ? { ...target, chapterOffset: 20, chapterProgress: 0.2 } : target;
      await runtime.drainLegacyReadingProgress?.();
      await started.promise;
      const canonical = gateway.persistCanonicalProgress(identity.bookId, 'Chapter', pendingTarget, layout, () => true);
      assert.equal(gateway.hasPendingSourceSwitch(), true);
      const expected = scenario === 'same target' ? canonical
        : assert.rejects(canonical, scenario === 'changed target'
          ? /READING_SOURCE_CANONICAL_ORIGINAL_TARGET_RECOVERED/
          : /READING_SOURCE_CANONICAL_HISTORICAL_RECEIPT/);
      release.resolve();
      const recovered = await expected;
      if (scenario === 'same target') {
        assert.equal(recovered?.sourceSwitchTransactionId, transactionId);
        assert.equal(recovered?.progressRevision, original.progressRevision);
        assert.equal(recovered?.locationRevision, original.locationRevision);
        assert.equal(recovered?.chapterOffset, target.chapterOffset);
      }
      assert.equal(gateway.hasPendingSourceSwitch(), false);
      await drain?.completion;
      assert.equal(raw, undefined);
      assert.equal(published, 0);
      assert.equal(requests.filter(({ method }) => method === 'reading.progress.update').length, 1);
    });
  }
});
