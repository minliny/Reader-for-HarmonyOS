import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ReadingProgressJournal,
  type ReadingProgressJournalStorage,
} from '../../entry/src/main/ets/features/reading/application/ReadingProgressJournal.ts';
import {
  ReadingSessionProgressOwner,
  type ReadingSessionProgressAccess,
} from '../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts';
import type {
  LocalReadingAnchor,
  LocalReadingLayout,
  LocalReadingProgress,
  LocalReadingProgressState,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { ReadingPositionGateway } from '../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts';
import { LOCAL_SOURCE_ID } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { RemoteReadingGatewayError } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';

function createMemoryStorage(initialRaw = ''): ReadingProgressJournalStorage & { raw(): string } {
  let raw = initialRaw;
  return {
    async read(): Promise<string> { return raw; },
    async write(next: string): Promise<void> { raw = next; },
    raw: () => raw,
  };
}

function createFakeRuntime(journal: ReadingProgressJournal): {
  runtime: ReadingGatewayRuntime;
  serialize: (op: () => Promise<void>) => Promise<void>;
  notifications: number;
} {
  let lane: Promise<void> = Promise.resolve();
  const state = { notifications: 0 };
  const runtime = {
    getReadingProgressJournal: () => journal,
    captureReadingContentValidity: () => () => true,
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    notifyBackgroundReadingProgressConfirmed: () => { state.notifications += 1; },
  } as unknown as ReadingGatewayRuntime;
  const serialize = async (op: () => Promise<void>): Promise<void> => {
    const run = lane.then(op);
    lane = run.then(() => {}, () => {});
    return run;
  };
  return { runtime, serialize, get notifications() { return state.notifications; } };
}

test('local and online position writes read the same canonical fields while online rejects a different anchor receipt', async () => {
  const anchor = { chapterIndex: 4, chapterOffset: 17, chapterProgress: 0.25 };
  const receiptParams: Array<Record<string, unknown>> = [];
  const runtime = {
    request: async (method: string, params: Record<string, unknown>) => {
      assert.equal(method, 'reading.progress.update');
      receiptParams.push(params);
      return { data: { stored: true, sourceId: params['sourceId'], bookId: params['bookId'],
        chapterIndex: 4, chapterOffset: 17, chapterProgress: 0.25000000000000006,
        updatedAt: 10, progressRevision: 'progress-2', locationRevision: 'location-2' } };
    },
  } as unknown as ReadingGatewayRuntime;
  const positions = new ReadingPositionGateway(runtime);
  const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };
  const stored = await positions.write({ sourceId: LOCAL_SOURCE_ID, bookId: 'book' }, anchor, undefined, { anchor, layout, chapterTitle: '' });
  assert.equal(stored.chapterOffset, 17);
  assert.equal(stored.progressRevision, 'progress-2');
  assert.equal('chapterTitle' in receiptParams[0], false);
  await assert.rejects(positions.write({ sourceId: 'online', bookId: 'book' }, anchor, undefined,
    { anchor, layout }), (failure: unknown) => failure instanceof RemoteReadingGatewayError && failure.code === 'identityMismatch');
  assert.deepEqual(receiptParams.map(row => row['sourceId']), ['local', 'online']);
});

test('source-switch progress admits only the matching finalized transaction with an exact revision', async () => {
  const identity = { sourceId: 'online', bookId: 'book' };
  const anchor = { chapterIndex: 4, chapterOffset: 17, chapterProgress: 0.25, locationRevision: 'location-2' };
  let revision: string | undefined;
  let transactionId = 'other';
  const runtime = {
    request: async (method: string, params: Record<string, unknown>) => {
      assert.equal(method, 'reading.progress.update');
      assert.equal(params['transactionId'], 'source-change');
      return { data: { stored: true, ...identity, ...anchor, updatedAt: 10, progressRevision: revision,
        transactionId, sourceSwitchFinalized: true } };
    },
  } as unknown as ReadingGatewayRuntime;
  const positions = new ReadingPositionGateway(runtime);
  const finalize = () => positions.write(identity, anchor, () => true, undefined, { canDispatch: () => true }, 'source-change');
  await assert.rejects(finalize(), /did not atomically finalize the source switch/);
  transactionId = 'source-change';
  await assert.rejects(finalize(), /has no exact progress revision/);
  revision = 'progress-2';
  assert.equal((await finalize()).progressRevision, 'progress-2');
});

test('Window 1 (unsent exit target): cold startup submits persisted tail once via CAS and clears journal', async () => {
  const preSeeded = JSON.stringify({
    version: 1,
    records: [{
      sourceId: 'src-1',
      bookId: 'book-w1',
      sequence: 2,
      tail: {
        sequence: 2,
        title: '第四章',
        anchor: { chapterIndex: 4, chapterOffset: 120, chapterProgress: 0.42 },
        layout: { viewportWidth: 360, viewportHeight: 780 },
        baseline: {
          kind: 'restored',
          progressRevision: 'rev-1',
          progress: {
            bookId: 'book-w1',
            chapterIndex: 2,
            chapterOffset: 0,
            chapterProgress: 0,
            updatedAt: 100,
          },
        },
        writeDispatched: false,
      },
    }],
  });

  const storage = createMemoryStorage(preSeeded);
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-w1', fake.serialize);

  let coreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-1',
    progress: { bookId: 'book-w1', chapterIndex: 2, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
  };
  const writes: Array<{ anchor: LocalReadingAnchor; expectedRevision?: string }> = [];
  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(_title, anchor: LocalReadingAnchor, _layout: LocalReadingLayout, _cur, expectedProgressRevision): Promise<LocalReadingProgress> {
      writes.push({ anchor: { ...anchor }, expectedRevision: expectedProgressRevision });
      const committed: LocalReadingProgress = {
        bookId: 'book-w1',
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        progressRevision: 'rev-2',
        updatedAt: 200,
      };
      coreState = { kind: 'restored', progressRevision: 'rev-2', progress: committed };
      return committed;
    },
  };

  await owner.restore(() => access);
  const settled = await owner.awaitPersistence();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].anchor.chapterIndex, 4);
  assert.equal(writes[0].expectedRevision, 'rev-1');
  assert.equal(settled?.chapterIndex, 4);
  assert.equal(await journal.read('src-1', 'book-w1'), undefined);
});

test('Window 2 (dispatched with lost ACK): cold recovery proves Core commit via new revision without re-writing', async () => {
  const storage = createMemoryStorage();
  const firstJournal = new ReadingProgressJournal(storage);
  const firstRuntime = createFakeRuntime(firstJournal);
  const firstOwner = new ReadingSessionProgressOwner(firstRuntime.runtime, 'src-1', 'book-w2', firstRuntime.serialize);

  let coreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-1',
    progress: { bookId: 'book-w2', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
  };
  let writeCalls = 0;
  let dropAckOnce = true;

  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(_title, anchor: LocalReadingAnchor, _layout, _cur, _expected, dispatch): Promise<LocalReadingProgress> {
      writeCalls += 1;
      dispatch?.onDispatch?.();
      const committed: LocalReadingProgress = {
        bookId: 'book-w2',
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        progressRevision: 'rev-2',
        updatedAt: 300,
      };
      coreState = { kind: 'restored', progressRevision: 'rev-2', progress: committed };
      if (dropAckOnce) {
        dropAckOnce = false;
        throw new Error('Reader-Core request timed out: 99');
      }
      return committed;
    },
  };

  await assert.rejects(
    () => firstOwner.persistPresented(
      '第五章',
      { chapterIndex: 5, chapterOffset: 88, chapterProgress: 0.5 },
      { viewportWidth: 360, viewportHeight: 780 },
      access,
    ),
    /timed out/,
  );

  // Checkpoint must preserve the dispatched active intent across process loss.
  const persisted = await firstJournal.read('src-1', 'book-w2');
  assert.equal(persisted?.active?.writeDispatched, true);
  assert.equal(persisted?.active?.anchor.chapterIndex, 5);

  // Cold restart with fresh journal & owner reads the persisted checkpoint and settles from Core truth.
  const coldJournal = new ReadingProgressJournal(storage);
  const coldRuntime = createFakeRuntime(coldJournal);
  const coldOwner = new ReadingSessionProgressOwner(coldRuntime.runtime, 'src-1', 'book-w2', coldRuntime.serialize);
  await coldOwner.restore(() => access);
  const recovered = await coldOwner.awaitPersistence();

  assert.equal(writeCalls, 1);
  assert.equal(recovered?.chapterIndex, 5);
  assert.equal(recovered?.progressRevision, 'rev-2');
  assert.equal(await coldJournal.read('src-1', 'book-w2'), undefined);
});

test('Window 3 (same-book newer Core position): stale unsent checkpoint discards safely without overwriting Core', async () => {
  const preSeeded = JSON.stringify({
    version: 1,
    records: [{
      sourceId: 'src-1',
      bookId: 'book-w3',
      sequence: 2,
      tail: {
        sequence: 2,
        title: '旧第三章',
        anchor: { chapterIndex: 3, chapterOffset: 10, chapterProgress: 0.1 },
        layout: { viewportWidth: 360, viewportHeight: 780 },
        baseline: {
          kind: 'restored',
          progressRevision: 'rev-1',
          progress: { bookId: 'book-w3', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
        },
        writeDispatched: false,
      },
    }],
  });

  const storage = createMemoryStorage(preSeeded);
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-w3', fake.serialize);

  let writeCalls = 0;
  const newerCoreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-9',
    progress: { bookId: 'book-w3', chapterIndex: 9, chapterOffset: 400, chapterProgress: 0.9, updatedAt: 900 },
  };
  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return newerCoreState; },
    async write(): Promise<LocalReadingProgress> {
      writeCalls += 1;
      throw new Error('stale unsent checkpoint must never overwrite newer Core position');
    },
  };

  await owner.restore(() => access);
  const settled = await owner.awaitPersistence();

  assert.equal(writeCalls, 0);
  assert.equal(settled, undefined);
  assert.equal(newerCoreState.progress.chapterIndex, 9);
  assert.equal(await journal.read('src-1', 'book-w3'), undefined);
});

test('Variant (a): unknown active intent retries cleanly when a newer tail updates this.latest', async () => {
  const storage = createMemoryStorage();
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-va', fake.serialize);

  let coreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-1',
    progress: { bookId: 'book-va', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
  };
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const writes: Array<{ chapter: number; expected?: string }> = [];
  let attempt = 0;

  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(_t, anchor, _l, _cur, expected, dispatch): Promise<LocalReadingProgress> {
      attempt += 1;
      assert.equal(dispatch?.canDispatch?.(), true);
      dispatch?.onDispatch?.();
      writes.push({ chapter: anchor.chapterIndex, expected });
      if (attempt === 1) {
        firstDispatched.resolve();
        await releaseFirst.promise;
        throw new Error('Reader-Core request timed out: 1');
      }
      const committed: LocalReadingProgress = {
        bookId: 'book-va',
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        progressRevision: `rev-${attempt}`,
        updatedAt: 200 + attempt,
      };
      coreState = { kind: 'restored', progressRevision: committed.progressRevision, progress: committed };
      return committed;
    },
  };

  const p1 = owner.persistPresented('Ch 2', { chapterIndex: 2, chapterOffset: 10, chapterProgress: 0.2 },
    { viewportWidth: 360, viewportHeight: 780 }, access);
  await firstDispatched.promise;
  // Newer target updates this.latest while active write is in-flight.
  const p2 = owner.persistPresented('Ch 3', { chapterIndex: 3, chapterOffset: 20, chapterProgress: 0.3 },
    { viewportWidth: 360, viewportHeight: 780 }, access);
  releaseFirst.resolve();

  await assert.rejects(p1, /timed out/);
  const final = await p2;
  assert.equal(final.chapterIndex, 3);
  assert.deepEqual(writes, [
    { chapter: 2, expected: 'rev-1' },
    { chapter: 2, expected: 'rev-1' },
    { chapter: 3, expected: 'rev-2' },
  ]);
  assert.equal(await journal.read('src-1', 'book-va'), undefined);
});

test('Variant (b): foreground CAS conflict on unknown active releases active and drains newer tail', async () => {
  const storage = createMemoryStorage();
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-vb', fake.serialize);

  let coreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-1',
    progress: { bookId: 'book-vb', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
  };
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  let attempt = 0;

  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(_t, anchor, _l, _cur, expected, dispatch): Promise<LocalReadingProgress> {
      attempt += 1;
      dispatch?.onDispatch?.();
      if (attempt === 1) {
        firstDispatched.resolve();
        await releaseFirst.promise;
        // Another writer committed rev-2 with a different position while write #1 timed out.
        coreState = {
          kind: 'restored',
          progressRevision: 'rev-2',
          progress: { bookId: 'book-vb', chapterIndex: 8, chapterOffset: 50, chapterProgress: 0.8, updatedAt: 250 },
        };
        throw new Error('Reader-Core request timed out: 1');
      }
      assert.equal(anchor.chapterIndex, 4);
      assert.equal(expected, 'rev-2');
      const committed: LocalReadingProgress = {
        bookId: 'book-vb',
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        progressRevision: 'rev-3',
        updatedAt: 300,
      };
      coreState = { kind: 'restored', progressRevision: 'rev-3', progress: committed };
      return committed;
    },
  };

  const p1 = owner.persistPresented('Ch 2', { chapterIndex: 2, chapterOffset: 10, chapterProgress: 0.2 },
    { viewportWidth: 360, viewportHeight: 780 }, access);
  await firstDispatched.promise;
  const p2 = owner.persistPresented('Ch 4', { chapterIndex: 4, chapterOffset: 30, chapterProgress: 0.4 },
    { viewportWidth: 360, viewportHeight: 780 }, access);
  releaseFirst.resolve();

  await assert.rejects(p1, /timed out/);
  const final = await p2;
  assert.equal(final.chapterIndex, 4);
  assert.equal(final.progressRevision, 'rev-3');
  assert.equal(await journal.read('src-1', 'book-vb'), undefined);
});

test('Variant (c): pre-dispatch checkpoint failure does not poison dispatched state; timeout without onDispatch marks dispatched', async () => {
  let blockDisk = true;
  let disk = '';
  const storage: ReadingProgressJournalStorage = {
    async read(): Promise<string> { return disk; },
    async write(raw: string): Promise<void> {
      if (blockDisk && raw.includes('"chapterIndex":2')) {
        throw new Error('ENOSPC');
      }
      disk = raw;
    },
  };
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-vc', fake.serialize);

  let coreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-1',
    progress: { bookId: 'book-vc', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
  };
  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(): Promise<LocalReadingProgress> {
      throw new Error('must not be called when pre-dispatch checkpoint fails');
    },
  };

  await assert.rejects(
    () => owner.persistPresented('Ch 2', { chapterIndex: 2, chapterOffset: 10, chapterProgress: 0.2 },
      { viewportWidth: 360, viewportHeight: 780 }, access),
    /ENOSPC/,
  );
  assert.equal(disk, '');

  // Crash after prepared checkpoint with unchanged Core revision dispatches once under original CAS.
  const preparedDisk = JSON.stringify({
    version: 1,
    records: [{
      sourceId: 'src-1',
      bookId: 'book-vc-prep',
      sequence: 1,
      active: {
        sequence: 1,
        anchor: { chapterIndex: 2, chapterOffset: 10, chapterProgress: 0.2 },
        layout: { viewportWidth: 360, viewportHeight: 780 },
        baseline: {
          kind: 'restored',
          progressRevision: 'rev-1',
          progress: { bookId: 'book-vc-prep', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
        },
        writeDispatched: false,
        phase: 'prepared',
      },
    }],
  });
  const prepStorage = createMemoryStorage(preparedDisk);
  const prepJournal = new ReadingProgressJournal(prepStorage);
  const prepFake = createFakeRuntime(prepJournal);
  const prepOwner = new ReadingSessionProgressOwner(prepFake.runtime, 'src-1', 'book-vc-prep', prepFake.serialize);
  let prepWrites = 0;
  let prepState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-1',
    progress: { bookId: 'book-vc-prep', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
  };
  const prepAccess: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return prepState; },
    async write(_t, anchor, _l, _c, expected): Promise<LocalReadingProgress> {
      prepWrites += 1;
      assert.equal(expected, 'rev-1');
      const committed: LocalReadingProgress = { bookId: 'book-vc-prep', ...anchor, progressRevision: 'rev-2', updatedAt: 200 };
      prepState = { kind: 'restored', progressRevision: 'rev-2', progress: committed };
      return committed;
    },
  };
  await prepOwner.restore(() => prepAccess);
  const prepRecovered = await prepOwner.awaitPersistence();
  assert.equal(prepWrites, 1);
  assert.equal(prepRecovered?.chapterIndex, 2);

  // Now test timeout without onDispatch: must mark phase='dispatched' / writeDispatched=true.
  const storage2 = createMemoryStorage();
  const journal2 = new ReadingProgressJournal(storage2);
  const fake2 = createFakeRuntime(journal2);
  const owner2 = new ReadingSessionProgressOwner(fake2.runtime, 'src-1', 'book-vc2', fake2.serialize);
  let writes2 = 0;
  const accessNoOnDispatch: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(_t, anchor): Promise<LocalReadingProgress> {
      writes2 += 1;
      coreState = {
        kind: 'restored',
        progressRevision: 'rev-2',
        progress: { bookId: 'book-vc2', ...anchor, updatedAt: 200, progressRevision: 'rev-2' },
      };
      throw new Error('transport drop without onDispatch');
    },
  };
  await assert.rejects(
    () => owner2.persistPresented('Ch 2', { chapterIndex: 2, chapterOffset: 10, chapterProgress: 0.2 },
      { viewportWidth: 360, viewportHeight: 780 }, accessNoOnDispatch),
    /transport drop/,
  );
  const persisted = await journal2.read('src-1', 'book-vc2');
  assert.equal(persisted?.active?.writeDispatched, true);
  assert.equal(persisted?.active?.phase, 'dispatched');

  const coldOwner2 = new ReadingSessionProgressOwner(createFakeRuntime(new ReadingProgressJournal(storage2)).runtime,
    'src-1', 'book-vc2', fake2.serialize);
  await coldOwner2.restore(() => accessNoOnDispatch);
  const recovered = await coldOwner2.awaitPersistence();
  assert.equal(writes2, 1);
  assert.equal(recovered?.chapterIndex, 2);
});

test('Variant (d): matchesConfirmedReadback rejects foreign write with same chapterIndex/chapterOffset but different chapterProgress', async (t) => {
  const scheduled: Array<ReturnType<typeof setTimeout>> = [];
  const origSetTimeout = globalThis.setTimeout;
  t.after(() => {
    globalThis.setTimeout = origSetTimeout;
    for (const id of scheduled) clearTimeout(id);
  });
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const id = origSetTimeout(fn, ms, ...args);
    if (typeof (id as unknown as { unref?: () => void }).unref === 'function') {
      (id as unknown as { unref: () => void }).unref();
    }
    scheduled.push(id);
    return id;
  }) as typeof setTimeout;
  const preSeeded = JSON.stringify({
    version: 1,
    records: [{
      sourceId: 'src-1',
      bookId: 'book-vd',
      sequence: 2,
      active: {
        sequence: 2,
        anchor: { chapterIndex: 4, chapterOffset: 17, chapterProgress: 0.25 },
        layout: { viewportWidth: 360, viewportHeight: 780 },
        baseline: {
          kind: 'restored',
          progressRevision: 'rev-1',
          progress: { bookId: 'book-vd', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
        },
        writeDispatched: true,
        phase: 'dispatched',
      },
    }],
  });
  const storage = createMemoryStorage(preSeeded);
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-vd', fake.serialize);

  const foreignCoreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-2',
    progress: {
      bookId: 'book-vd',
      chapterIndex: 4,
      chapterOffset: 17,
      chapterProgress: 0.75,
      updatedAt: 200,
    },
  };
  let writeCalls = 0;
  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return foreignCoreState; },
    async write(): Promise<LocalReadingProgress> {
      writeCalls += 1;
      throw new Error('must not write on retry conflict');
    },
  };
  await owner.restore(() => access);
  await assert.rejects(() => owner.awaitPersistence(), /READING_PRESENTED_PROGRESS_RETRY_CONFLICT/);
  assert.equal(writeCalls, 0);
});

test('Variant (e): legacy v1 journal without phase upgrades and drains cleanly on cold restart', async () => {
  const legacyV1 = JSON.stringify({
    version: 1,
    records: [{
      sourceId: 'src-1',
      bookId: 'book-ve',
      sequence: 3,
      active: {
        sequence: 2,
        anchor: { chapterIndex: 2, chapterOffset: 50, chapterProgress: 0.5 },
        layout: { viewportWidth: 360, viewportHeight: 780 },
        baseline: {
          kind: 'restored',
          progressRevision: 'rev-1',
          progress: { bookId: 'book-ve', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
        },
        writeDispatched: true,
      },
      tail: {
        sequence: 3,
        anchor: { chapterIndex: 3, chapterOffset: 90, chapterProgress: 0.9 },
        layout: { viewportWidth: 360, viewportHeight: 780 },
        writeDispatched: false,
      },
    }],
  });
  const storage = createMemoryStorage(legacyV1);
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-ve', fake.serialize);

  let coreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-2',
    progress: { bookId: 'book-ve', chapterIndex: 2, chapterOffset: 50, chapterProgress: 0.5, updatedAt: 200 },
  };
  const writes: number[] = [];
  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return coreState; },
    async write(_t, anchor, _l, _cur, expected): Promise<LocalReadingProgress> {
      writes.push(anchor.chapterIndex);
      assert.equal(expected, 'rev-2');
      const committed: LocalReadingProgress = {
        bookId: 'book-ve',
        ...anchor,
        progressRevision: 'rev-3',
        updatedAt: 300,
      };
      coreState = { kind: 'restored', progressRevision: 'rev-3', progress: committed };
      return committed;
    },
  };

  await owner.restore(() => access);
  const final = await owner.awaitPersistence();
  assert.deepEqual(writes, [3]);
  assert.equal(final?.chapterIndex, 3);
  assert.equal(await journal.read('src-1', 'book-ve'), undefined);
});

test('H-4169-3: execute() preserves caller-supplied baseline and rejects external progressRevision advance as CAS conflict', async () => {
  const storage = createMemoryStorage();
  const journal = new ReadingProgressJournal(storage);
  const fake = createFakeRuntime(journal);
  const owner = new ReadingSessionProgressOwner(fake.runtime, 'src-1', 'book-cas', fake.serialize);

  let writeCalls = 0;
  const externalCoreState: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'rev-external-2',
    progress: { bookId: 'book-cas', chapterIndex: 10, chapterOffset: 500, chapterProgress: 0.9, updatedAt: 500 },
  };
  const access: ReadingSessionProgressAccess = {
    async read(): Promise<LocalReadingProgressState> { return externalCoreState; },
    async write(): Promise<LocalReadingProgress> {
      writeCalls += 1;
      throw new Error('must not dispatch write when caller baseline mismatches');
    },
  };

  await assert.rejects(
    () => owner.persistPresented(
      '第一章',
      { chapterIndex: 1, chapterOffset: 20, chapterProgress: 0.1 },
      { viewportWidth: 360, viewportHeight: 780 },
      access,
      () => true,
      {
        kind: 'restored',
        progressRevision: 'rev-caller-1',
        progress: { bookId: 'book-cas', chapterIndex: 1, chapterOffset: 0, chapterProgress: 0, updatedAt: 100 },
      },
    ),
    /READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT/,
  );
  assert.equal(writeCalls, 0);
});
