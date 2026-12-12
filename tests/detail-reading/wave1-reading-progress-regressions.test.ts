import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import {
  ReaderProgressProducerHost,
  ReadingExitProgressCoordinator,
  type ReadingContinuousProgressHost,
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
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';

import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { cacheDownloadChapter, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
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

type Runtime = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type Identity = { sourceId: string; bookId: string };

async function openCore(t: TestContext, beforeClose?: () => void): Promise<Runtime> {
  const directory = await mkdtemp(join(tmpdir(), 'reader-wave1-progress-'));
  let cli: Runtime | undefined;
  t.after(async () => {
    try {
      beforeClose?.();
    } finally {
      await cli?.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
  cli = await createRealCoreCliRuntime({ dataDirectory: directory });
  return cli;
}

async function importLocalBook(cli: Runtime): Promise<Identity> {
  const body = '正文甲乙丙丁戊己庚辛壬癸。'.repeat(12);
  const bytes = Buffer.from(['第一章 出发', body, '第二章 相逢', body, '第三章 归途', body].join('\n'));
  const bookId = 'local:' + createHash('sha256').update(bytes).digest('hex');
  await cli.request('local_book.import', { bookId, bytesBase64: bytes.toString('base64'), fileName: 'wave1.txt' });
  return { sourceId: LOCAL_SOURCE_ID, bookId };
}

async function chapterVersions(cli: Runtime, identity: Identity, chapterIndex: number) {
  const { data } = await cli.request('reading.entry.snapshot', { ...identity, chapterIndex, windowScalarLimit: 16384 });
  assert.equal(data.kind, 'ready');
  const scope = data.positionScope as JsonObject;
  assert.equal(scope.chapterIndex, chapterIndex);
  const { bodyVersion, processingVersion } = scope;
  assert.ok(typeof bodyVersion === 'string');
  assert.ok(typeof processingVersion === 'string');
  return { bodyVersion, processingVersion };
}

test('H04: quarantining corrupt legacy progress cannot deadlock production progress writes', async (t) => {
  const cli = await openCore(t);
  const identity = await importLocalBook(cli);
  const versions = await chapterVersions(cli, identity, 2);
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
    background: {
      drainLegacyReadingProgress() {
        drain ??= drainLegacyReadingProgress(runtime, storage, () => true);
        return drain;
      },
      getReadingRecordGateway: () => ({ currentDeviceId: async () => 'device' }),
    },
    bookAcquisitions: () => ({ backgroundReadingProgressConfirmed: () => {} }),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
    supportsCoreCapability: cli.supportsCoreCapability,
    async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
      if (method === 'reading.progress.get') return cli.request(method, params, options);
      assert.equal(method, 'reading.progress.update');
      assert.deepEqual(archived, ['{corrupt-json'], 'the owner waits for the migration before writing');
      assert.equal(typeof params.operationId, 'string');
      return cli.request(method, params, options);
    },
  } as unknown as ReadingGatewayRuntime;
  const owner = new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, (operation) => operation());
  const anchor: LocalReadingAnchor = { chapterIndex: 2, chapterOffset: 45, chapterProgress: 0.25, ...versions };
  const layout: LocalReadingLayout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
  const stored = await owner.persistPresented('Ch 2', anchor, layout);
  assert.deepEqual(archived, ['{corrupt-json']);
  assert.equal(raw, undefined);
  assert.equal(stored.chapterIndex, 2);
  assert.equal(stored.chapterOffset, 45);
  assert.ok(stored.progressRevision);
  const readState = await new ReadingPositionGateway(runtime).read(identity);
  assert.equal(readState.kind, 'restored');
  assert.equal(readState.progressRevision, stored.progressRevision);
});

test('H06: ReadingExitProgressCoordinator still reconciles pendingReceipt when failed callback throws', async (t) => {
  const cli = await openCore(t);
  const identity = { sourceId: 'wave1-continuous', bookId: 'book' };
  await importDownloadSource(cli, identity.sourceId);
  await installDownloadCatalog(cli, { ...identity, title: 'Book', author: '' }, 2);
  await cacheDownloadChapter(cli, identity, 1, 'abcdef');
  const versions = await chapterVersions(cli, identity, 1);
  const position = new ReadingPositionGateway(cli as unknown as ReadingGatewayRuntime);
  const saved = await position.read(identity);
  assert.equal(saved.kind, 'missing');
  const producers = new ReaderProgressProducerHost();
  const coordinator = new ReadingExitProgressCoordinator(producers);
  const chapter: ReadingSessionChapter = {
    ...identity,
    chapterIndex: 1,
    chapterTitle: 'One',
    chapterUrl: undefined,
    content: 'abcdef',
    contentVersion: 'v1',
    images: [],
    ...versions,
    extractionVia: 'local',
  };
  const layout = createCoreReadingLayout(400, 800, 1.5, 36);
  const events: string[] = [];
  let committedRevision: string | undefined;
  const host: ReadingContinuousProgressHost = {
    active: () => true,
    identity: () => identity,
    layout: () => layout,
    capture: () => ({ chapter, scalar: 3, scalarCount: 6, revision: 1, ownsSample: () => true }),
    latestSample: () => chapter,
    revision: () => 1,
    visibleScalar: () => 3,
    gateway: () => ({
      runProgressCommitSerial: op => op(),
      async persistPresentedProgress(_bookId, title, anchor, layout) {
        const stored = await position.write(identity, { ...anchor, expectedProgressRevision: saved.progressRevision },
          undefined, { anchor, layout, chapterTitle: title });
        committedRevision = stored.progressRevision;
        throw new Error('WRITE_TIMEOUT');
      },
      async loadProgress() {
        events.push('reconcile');
        return position.read(identity);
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
  const current = await position.read(identity);
  assert.ok(committedRevision, 'the injected lost ACK follows a successful Core write');
  assert.equal(current.kind, 'restored');
  assert.equal(current.progressRevision, committedRevision);
  assert.equal(current.progress.chapterOffset, 3);
});

async function reachCorePhase<T>(phase: PromiseWithResolvers<void>, request: () => Promise<T>): Promise<T> {
  try {
    const result = await request();
    phase.resolve();
    return result;
  } catch (error) {
    phase.reject(error);
    throw error;
  }
}

function waitForPhase(phase: Promise<void>, operation: Promise<unknown>, description: string): Promise<void> {
  return Promise.race([
    phase,
    operation.then(() => assert.fail('Operation completed before ' + description)),
  ]);
}

test('R18 & M28: library reset rejects queued progress and unregistering its runtime ends cache callbacks', async (t) => {
  const cli = await openCore(t);
  const identity = { sourceId: 'src-r18', bookId: 'book-r18' };
  await importDownloadSource(cli, identity.sourceId);
  await installDownloadCatalog(cli, { ...identity, title: 'Book', author: '' }, 2);
  await cacheDownloadChapter(cli, identity, 1, '正文甲乙丙丁戊己庚辛壬癸。'.repeat(12));
  const versions = await chapterVersions(cli, identity, 1);
  let readStarted = Promise.withResolvers<void>();
  let releaseRead = Promise.withResolvers<void>();
  const writes: Record<string, unknown>[] = [];
  const runtime = {
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
    supportsCoreCapability: cli.supportsCoreCapability,
    async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
      if (method === 'reading.progress.get') {
        const result = await reachCorePhase(readStarted, () => cli.request(method, params, options));
        await releaseRead.promise;
        return result;
      }
      assert.equal(method, 'reading.progress.update');
      writes.push(params);
      return cli.request(method, params, options);
    },
  } as unknown as ReadingGatewayRuntime;
  t.after(() => {
    releaseRead.resolve();
    clearLibraryActivationCacheResets(runtime);
  });
  const getOwner = () => readingSessionProgressOwner(runtime, identity.sourceId, identity.bookId);
  const owner = getOwner();
  const layout = createCoreReadingLayout(400, 800, 1.5, 36);
  const position = (offset: number): LocalReadingAnchor => ({
    chapterIndex: 1, chapterOffset: offset, chapterProgress: offset / 100, ...versions,
  });

  const first = owner.persistPresented('Ch 1', position(10), layout);
  await waitForPhase(readStarted.promise, first, 'the initial Core read');
  const supersededTail = owner.persistPresented('Ch 1', position(20), layout);
  const tail = owner.persistPresented('Ch 1', position(25), layout);
  await assert.rejects(supersededTail, /READING_PRESENTED_PROGRESS_SUPERSEDED/);
  flushRegisteredLibraryCaches(undefined, runtime);
  await assert.rejects(first, /READING_PRESENTED_PROGRESS_INVALIDATED/);
  await assert.rejects(tail, /READING_PRESENTED_PROGRESS_INVALIDATED/);
  releaseRead.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(writes, [], 'invalidated work must never reach the replacement library');
  assert.equal((await cli.request('reading.progress.get', identity)).data.found, false);

  readStarted = Promise.withResolvers<void>();
  releaseRead = Promise.withResolvers<void>();
  const nextOwner = getOwner();
  assert.notEqual(nextOwner, owner, 'switching libraries drops the scoped cache');
  const secondScopeCheck = nextOwner.persistPresented('Ch 1', position(30), layout);
  await waitForPhase(readStarted.promise, secondScopeCheck, 'the reopened owner Core read');
  clearLibraryActivationCacheResets(runtime);
  flushRegisteredLibraryCaches(undefined, runtime);
  releaseRead.resolve();
  assert.equal((await secondScopeCheck).chapterOffset, 30, 'closed scope does not receive a later cache reset callback');
  assert.deepEqual(writes.map((params) => params.chapterOffset), [30]);
  const stored = await new ReadingPositionGateway(cli as unknown as ReadingGatewayRuntime).read(identity);
  assert.equal(stored.kind, 'restored');
  assert.equal(stored.progress.chapterOffset, 30);
});

test('runtime flush waits for the original receipt and advances an exit handoff from its captured baseline', { timeout: 10000 }, async (t) => {
  let retireOwner: (() => void) | undefined;
  const cli = await openCore(t, () => retireOwner?.());
  const identity = await importLocalBook(cli);
  const firstVersions = await chapterVersions(cli, identity, 1);
  const secondVersions = await chapterVersions(cli, identity, 2);
  const position = new ReadingPositionGateway(cli as unknown as ReadingGatewayRuntime);
  const baseline = await position.read(identity);
  assert.equal(baseline.kind, 'missing');
  let firstRevision: unknown;
  let secondRevision: unknown;
  const firstDispatch = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const firstQuery = Promise.withResolvers<void>();
  const releaseQuery = Promise.withResolvers<void>();
  const secondDispatch = Promise.withResolvers<void>();
  const releaseSecond = Promise.withResolvers<void>();
  const updates: JsonObject[] = [];
  const queries: unknown[] = [];
  const runtime = {
    supportsCoreCapability: cli.supportsCoreCapability,
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
    async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
      if (method === 'reading.progress.get') return cli.request(method, params, options);
      if (method === 'reading.progress.operation.query') {
        queries.push(params.operationId);
        const result = await reachCorePhase(firstQuery, async () => {
          const event = await cli.request(method, params, options);
          assert.equal(event.data.status, 'committed');
          const receipt = event.data.receipt as JsonObject;
          assert.equal(receipt.operationId, updates[0].operationId);
          assert.equal(receipt.committedRevision, firstRevision);
          return event;
        });
        await releaseQuery.promise;
        return result;
      }
      const isFirst = updates.length === 0;
      const result = await reachCorePhase(isFirst ? firstDispatch : secondDispatch, async () => {
        assert.equal(method, 'reading.progress.update');
        assert.equal(params.expectedProgressRevision, isFirst ? baseline.progressRevision : firstRevision);
        updates.push(params);
        assert.equal(typeof params.operationId, 'string');
        const event = await cli.request(method, params, options);
        const revision = event.data.progressRevision;
        assert.equal(typeof revision, 'string');
        if (isFirst) firstRevision = revision;
        else {
          secondRevision = revision;
          assert.notEqual(secondRevision, firstRevision);
        }
        return event;
      });
      if (isFirst) {
        await releaseFirst.promise;
        throw new Error('Core connection closed after commit');
      }
      await releaseSecond.promise;
      return result;
    },
  } as unknown as ReadingGatewayRuntime;
  const owner = readingSessionProgressOwner(runtime, identity.sourceId, identity.bookId);
  retireOwner = () => {
    owner.retire();
    releaseFirst.resolve();
    releaseQuery.resolve();
    releaseSecond.resolve();
    clearLibraryActivationCacheResets(runtime);
  };
  const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
  const first = owner.persistPresented('First', { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1, ...firstVersions }, layout);
  await waitForPhase(firstDispatch.promise, first, 'the first Core commit');
  const second = owner.persistPresented('Second', { chapterIndex: 2, chapterOffset: 20, chapterProgress: 0.2, ...secondVersions },
    layout, undefined, undefined, baseline);
  owner.handoff();
  let flushed = false;
  const flush = flushReadingSessionProgress(runtime).then(() => { flushed = true; });
  const completion = Promise.all([first, second, flush]);
  releaseFirst.resolve();
  await waitForPhase(firstQuery.promise, completion, 'the original operation receipt');
  assert.equal(flushed, false);
  assert.equal(updates.length, 1);
  releaseQuery.resolve();
  await waitForPhase(secondDispatch.promise, completion, 'the exit handoff commit');
  assert.equal(flushed, false);
  assert.deepEqual(queries, [updates[0].operationId]);
  assert.notEqual(updates[0].operationId, updates[1].operationId);
  releaseSecond.resolve();
  const [firstResult, secondResult] = await completion;
  assert.equal(firstResult.progressRevision, firstRevision);
  assert.equal(secondResult.progressRevision, secondRevision);
  assert.equal(flushed, true);
  const persisted = await position.read(identity);
  assert.equal(persisted.kind, 'restored');
  assert.equal(persisted.progressRevision, secondRevision);
  assert.equal(persisted.progress.chapterOffset, 20);
});

test('an exit handoff retries a temporary Core admission rejection without inventing uncertainty', async (t) => {
  let owner: ReturnType<typeof readingSessionProgressOwner> | undefined;
  const cli = await openCore(t, () => owner?.retire());
  const identity = await importLocalBook(cli);
  let updates = 0;
  let recoveredRevision: unknown;
  const runtime = {
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
    supportsCoreCapability: cli.supportsCoreCapability,
    async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
      if (method === 'reading.progress.get') return cli.request(method, params, options);
      assert.equal(method, 'reading.progress.update', 'a proven temporary rejection never needs an operation query');
      updates += 1;
      if (updates === 1) {
        // The CLI waits for a terminal event before accepting the next command.
        // Inject the rejection of a write while storage apply holds a Host operation.
        throw Object.assign(new Error('Core admission blocked for storage apply'), { event: { error: {
          code: 'TRANSACTION_PENDING',
          details: { transactionKind: 'storageApply', pendingHostOperationCount: 1, retryAfterMillis: 100 },
        } } });
      }
      const result = await cli.request(method, params, options);
      recoveredRevision = result.data.progressRevision;
      assert.equal(typeof recoveredRevision, 'string');
      return result;
    },
  } as unknown as ReadingGatewayRuntime;
  owner = readingSessionProgressOwner(runtime, identity.sourceId, identity.bookId);
  const exit = owner.persistPresented('Exit', { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1 },
    { viewportWidth: 400, viewportHeight: 800, fontScale: 1 });
  owner.handoff();
  await assert.rejects(exit, /Core admission blocked/);
  assert.equal(owner.pendingProgress()?.kind, 'restored');
  const progress = await owner.awaitPersistence();
  assert.equal(progress?.progressRevision, recoveredRevision);
  assert.equal(updates, 2);
  const persisted = await new ReadingPositionGateway(runtime).read(identity);
  assert.equal(persisted.kind, 'restored');
  assert.equal(persisted.progress.chapterOffset, 10);
  assert.equal(persisted.progressRevision, recoveredRevision);
});

test('source canonical progress joins the same legacy transaction while preserving target and history checks', { timeout: 10000 }, async (t) => {
  for (const scenario of ['same target', 'changed target', 'historical receipt'] as const) {
    await t.test(scenario, async (subtest) => {
      const cli = await openCore(subtest);
      const identity = { sourceId: 'legacy-switch-source', bookId: 'legacy-switch-book' };
      const from = { sourceId: 'legacy-old-source', bookId: 'legacy-old-book' };
      await cli.request('bookshelf.add', { ...from, title: 'Novel', author: '' });
      const switchResult = await cli.request('source.switch.commit', {
        from, target: { ...identity, title: 'Novel' },
        operationId: '12345678-1234-4234-8123-123456789abc/1', sequence: 1,
        newToc: ['Zero', 'One'].map((chapterTitle, order) => ({
          chapterId: String(order), chapterTitle, chapterUrl: 'https://example.test/legacy/' + order, order,
        })),
        currentChapterTitle: 'One', currentChapterIndex: 1, updatedAt: 1,
      });
      const transactionId = switchResult.data.transactionId;
      assert.ok(typeof transactionId === 'string');
      const position = new ReadingPositionGateway(cli as unknown as ReadingGatewayRuntime);
      const baseline = await position.read(identity);
      assert.equal(baseline.kind, 'missing');
      assert.ok(baseline.progressRevision);
      const layout = { viewportWidth: 400, viewportHeight: 800, fontScale: 1 };
      const target = { chapterIndex: 1, chapterOffset: 10, chapterProgress: 0.1 };
      let originalRevision: unknown;
      let originalLocation: unknown;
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
            baseline,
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
        supportsCoreCapability: cli.supportsCoreCapability,
        readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
        background: {
          drainLegacyReadingProgress(sourceId?: string, bookId?: string) {
            drain ??= new ReadingLegacyProgressDrain(runtime, storage, () => true);
            return sourceId === undefined || bookId === undefined
              ? Promise.resolve(undefined)
              : drain.forBook(sourceId, bookId);
          },
          getReadingRecordGateway: () => ({ currentDeviceId: async () => 'device' }),
        },
        bookAcquisitions: () => ({ backgroundReadingProgressConfirmed: () => { published += 1; } }),
        async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
          requests.push({ method, params });
          if (method === 'reading.progress.get') return cli.request(method, params, options);
          assert.equal(method, 'reading.progress.update');
          assert.equal(params.transactionId, transactionId);
          assert.equal(params.expectedProgressRevision, baseline.progressRevision);
          assert.equal(params.operationId, undefined);
          assert.equal(params.chapterOffset, target.chapterOffset);

          // Recreate a lost original ACK using the exact legacy payload. The
          // drain's single attempt queries Core by replaying that transaction.
          const original = await cli.request(method, params);
          assert.equal(original.data.sourceSwitchFinalized, true);
          originalRevision = original.data.progressRevision;
          originalLocation = original.data.locationRevision;
          assert.ok(typeof originalRevision === 'string');
          assert.equal(typeof originalLocation, 'string');
          if (scenario === 'historical receipt') {
            const later = await position.write(identity, {
              ...target, chapterOffset: 30, chapterProgress: 0.3,
              expectedProgressRevision: originalRevision,
              updatedAt: Number(original.data.updatedAt) + 1,
            });
            assert.notEqual(later.progressRevision, originalRevision);
            assert.equal(later.chapterOffset, 30);
          }
          started.resolve();
          await release.promise;
          const replay = await cli.request(method, params, options);
          assert.deepEqual(replay.data, original.data);
          return replay;
        },
      } as unknown as ReadingGatewayRuntime;
      subtest.after(() => {
        release.resolve();
        clearLibraryActivationCacheResets(runtime);
      });
      const gateway = new ReadingSessionGateway(identity.sourceId, identity.bookId, { kind: 'remote' }, runtime, transactionId);
      const pendingTarget = scenario === 'changed target' ? { ...target, chapterOffset: 20, chapterProgress: 0.2 } : target;
      await runtime.background?.drainLegacyReadingProgress();
      assert.ok(drain);
      await waitForPhase(started.promise, drain.completion, 'the legacy source switch replay');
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
        assert.equal(recovered?.progressRevision, originalRevision);
        assert.equal(recovered?.locationRevision, originalLocation);
        assert.equal(recovered?.chapterOffset, target.chapterOffset);
      }
      assert.equal(gateway.hasPendingSourceSwitch(), false);
      await drain.completion;
      assert.equal(raw, undefined);
      assert.equal(published, 0);
      assert.equal(requests.filter(({ method }) => method === 'reading.progress.update').length, 1);
    });
  }
});
