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
import { LocalReadingFlowGateway } from '../../entry/src/main/ets/features/reading/application/LocalReadingFlowGateway.ts';
import { RemoteReadingFlowGateway } from '../../entry/src/main/ets/features/reading/application/RemoteReadingFlowGateway.ts';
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
  const local = new LocalReadingFlowGateway(runtime);
  const online = new RemoteReadingFlowGateway(runtime);
  const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };
  const stored = await local.updateProgress('book', anchor, undefined, { anchor, layout, chapterTitle: '' });
  assert.equal(stored.chapterOffset, 17);
  assert.equal(stored.progressRevision, 'progress-2');
  assert.equal('chapterTitle' in receiptParams[0], false);
  await assert.rejects(online.updateProgress({ sourceId: 'online', bookId: 'book' }, anchor, undefined, undefined,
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
  const online = new RemoteReadingFlowGateway(runtime);
  const finalize = () => online.updateProgress(identity, anchor, () => true, 'source-change', undefined, { canDispatch: () => true });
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
