import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingProgressState,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_SHA256_CRYPTO_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
  },
});
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { RemoteReadingGatewayError } = await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { ReadingPositionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts');
const { ReadingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { drainLegacyReadingProgress, ReadingLegacyProgressDrain } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

const identity = { sourceId: 'src-1', bookId: 'book-windows' };
const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };

function anchor(chapterIndex: number, chapterOffset: number, chapterProgress: number): LocalReadingAnchor {
  return { chapterIndex, chapterOffset, chapterProgress };
}

function casConflict() {
  return new ReaderCoreRequestError({
    type: 'error',
    requestId: 1,
    protocolVersion: 1,
    error: {
      code: 'INVALID_PARAMS',
      message: 'reading progress changed since observation',
      retryable: false,
      details: { reason: 'READING_PROGRESS_CHANGED', nonExecution: true },
    },
  });
}

function createProgressRuntime() {
  let revision = 1;
  let current = {
    ...identity, ...anchor(1, 10, 0.1), updatedAt: 100, progressRevision: 'rev-1', locationRevision: 'loc-1',
  };
  let lane: Promise<void> = Promise.resolve();
  const requests: Array<{ method: string; params: JsonObject }> = [];
  const receipts = new Map<string, JsonObject>();
  const rig = {
    requests,
    receipts,
    holdRead: () => Promise.resolve(),
    update: async (params: JsonObject): Promise<JsonObject> => commit(params),
    query: async (params: JsonObject): Promise<JsonObject> => {
      const receipt = receipts.get(String(params.operationId));
      return receipt === undefined ? { status: 'not_found', receipt: null } : { status: 'committed', receipt };
    },
    setPosition(next: LocalReadingAnchor & { updatedAt?: number }) {
      revision += 1;
      current = { ...current, ...next, progressRevision: `rev-${revision}`, locationRevision: `loc-${revision}` };
      return current;
    },
    reopen() {
      revision += 1;
      current = { ...current, progressRevision: `rev-${revision}` };
    },
    position: () => current,
  };
  function commit(params: JsonObject): JsonObject {
    const operationId = String(params.operationId);
    assert.ok(typeof params.operationId === 'string' && params.operationId.length > 0);
    const previous = receipts.get(operationId);
    if (previous !== undefined) return { ...(previous.result as JsonObject), operationReplayed: true };
    if (params.expectedProgressRevision !== current.progressRevision) throw casConflict();
    const saved = rig.setPosition(anchor(Number(params.chapterIndex), Number(params.chapterOffset), Number(params.chapterProgress)));
    const result = { ...saved, stored: true, operationId, operationReplayed: false };
    receipts.set(operationId, {
      ...identity, operationId, sequence: revision - 1, committedRevision: saved.progressRevision,
      committedAt: 120, result,
    });
    return result;
  }
  const runtime = {
    captureReadingContentValidity: () => () => true,
    supportsCoreCapability: () => true,
    async request(method: string, params: JsonObject, options?: BookRequestOptions) {
      if (options?.canDispatch?.() === false) throw new BookRequestNotDispatchedError('retired before dispatch');
      requests.push({ method, params: structuredClone(params) });
      if (method === 'reading.progress.get') {
        await rig.holdRead();
        return { data: { found: true, progress: current, progressRevision: current.progressRevision } };
      }
      if (method === 'reading.progress.update') return { data: await rig.update(params) };
      if (method === 'reading.progress.operation.query') return { data: await rig.query(params) };
      assert.fail(`Unexpected method ${method}`);
    },
  } as unknown as ReadingGatewayRuntime;
  const serialize = (operation: () => Promise<void>) => {
    const run = lane.then(operation);
    lane = run.then(() => undefined, () => undefined);
    return run;
  };
  return {
    runtime,
    commit,
    rig,
    owner: new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, serialize),
    updates: () => requests.filter(({ method }) => method === 'reading.progress.update').map(({ params }) => params),
    queries: () => requests.filter(({ method }) => method === 'reading.progress.operation.query').map(({ params }) => params),
  };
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

test('unsent progress coalesces to the latest anchor and only the latest goes to Core', async () => {
  const { rig, owner, updates } = createProgressRuntime();
  const readStarted = Promise.withResolvers<void>();
  const allowRead = Promise.withResolvers<void>();
  rig.holdRead = async () => {
    readStarted.resolve();
    await allowRead.promise;
  };
  const superseded = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await readStarted.promise;
  const latest = owner.persistPresented('Fourth', anchor(4, 40, 0.4), layout);
  const duplicate = owner.persistPresented('Fourth', anchor(4, 40, 0.4), layout);
  await assert.rejects(latest, /READING_PRESENTED_PROGRESS_SUPERSEDED/);
  assert.deepEqual(updates(), []);
  allowRead.resolve();
  await assert.rejects(superseded, /READING_PRESENTED_PROGRESS_SUPERSEDED/);
  const confirmed = await duplicate;
  assert.equal(confirmed.chapterIndex, 4);
  assert.equal(confirmed.progressRevision, 'rev-2');
  assert.deepEqual(updates().map((params) => params.chapterIndex), [4]);
});

test('lost update ACK settles through operation.query and advances the queued write from its exact revision', async () => {
  const { rig, commit, owner, updates, queries } = createProgressRuntime();
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  rig.update = async (params) => {
    const stored = commit(params);
    if (params.chapterIndex === 2) {
      firstDispatched.resolve();
      await releaseFirst.promise;
      throw new Error('Reader-Core request timed out');
    }
    return stored;
  };
  const first = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await firstDispatched.promise;
  const queued = owner.persistPresented('Third', anchor(3, 30, 0.3), layout);
  assert.equal(updates().length, 1);
  releaseFirst.resolve();
  assert.equal((await first).progressRevision, 'rev-2');
  assert.equal((await queued).progressRevision, 'rev-3');
  assert.deepEqual(queries().map((params) => params.operationId), [updates()[0].operationId]);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [3, 'rev-2'],
  ]);
  assert.notEqual(updates()[0].operationId, updates()[1].operationId);
});

test('an absent receipt after timeout retries only the exact in-flight operation while retaining the coalesced tail', async () => {
  const { rig, commit, owner, updates, queries } = createProgressRuntime();
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (updates().length === 1) {
      firstDispatched.resolve();
      await releaseFirst.promise;
      throw new Error('Reader-Core request timed out before commit');
    }
    return commit(params);
  };
  const displayAnchor = anchor(2, 20, 0.2);
  const first = owner.persistPresented('Second', displayAnchor, layout);
  await firstDispatched.promise;
  displayAnchor.chapterOffset = 999;
  const discarded = owner.persistPresented('Third', anchor(3, 30, 0.3), layout);
  const latest = owner.persistPresented('Fourth', anchor(4, 40, 0.4), layout);
  await assert.rejects(discarded, /READING_PRESENTED_PROGRESS_SUPERSEDED/);
  releaseFirst.resolve();
  assert.equal((await latest).chapterIndex, 4);
  assert.equal((await first).progressRevision, 'rev-2');
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [2, 'rev-1'], [4, 'rev-2'],
  ]);
  assert.equal(updates()[0].chapterOffset, 20);
  assert.deepEqual(updates()[0], updates()[1]);
  assert.equal(queries()[0].operationId, updates()[0].operationId);
});

test('unknown predecessor plus a Core CAS conflict preserves a foreign row and releases latest pending target', async () => {
  const { rig, commit, owner, updates, queries } = createProgressRuntime();
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (updates().length === 1) {
      firstDispatched.resolve();
      await releaseFirst.promise;
      rig.setPosition(anchor(2, 20, 0.8));
      throw new Error('Reader-Core request timed out');
    }
    return commit(params);
  };
  const first = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  const rejected = assert.rejects(first, /timed out|timeout/i);
  await firstDispatched.promise;
  const latest = owner.persistPresented('Fourth', anchor(4, 40, 0.4), layout);
  releaseFirst.resolve();
  await rejected;
  assert.equal((await latest).progressRevision, 'rev-3');
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [2, 'rev-1'], [4, 'rev-2'],
  ]);
  assert.deepEqual(updates()[1], updates()[0]);
  assert.equal(queries()[0].operationId, updates()[0].operationId);
  assert.equal(rig.receipts.has(String(updates()[0].operationId)), false);
});

test('pre-dispatch rejection leaves no uncertain operation and a later position can commit', async () => {
  const { rig, commit, owner, updates, queries } = createProgressRuntime();
  rig.update = async (params) => {
    if (params.chapterIndex === 2) throw new BookRequestNotDispatchedError('runtime gate declined');
    return commit(params);
  };
  await assert.rejects(
    owner.persistPresented('Second', anchor(2, 20, 0.2), layout),
    /runtime gate declined/,
  );
  assert.deepEqual(queries(), []);
  assert.equal(rig.receipts.size, 0);
  assert.equal((await owner.persistPresented('Third', anchor(3, 30, 0.3), layout)).chapterIndex, 3);
  assert.notEqual(updates()[0].operationId, updates()[1].operationId);
});

test('Core transaction admission denial is explicit and releases the latest pending position', async () => {
  const { rig, commit, owner, updates, queries } = createProgressRuntime();
  const entered = Promise.withResolvers<void>();
  const rejectAdmission = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (params.chapterIndex !== 2) return commit(params);
    entered.resolve();
    await rejectAdmission.promise;
    throw new ReaderCoreRequestError({
      type: 'error', requestId: 1, protocolVersion: 1,
      error: {
        code: 'TRANSACTION_PENDING', message: 'storage mutation awaiting completion', retryable: true,
        details: { transactionKind: 'storageApply', pendingHostOperationCount: 1, retryAfterMillis: 100 },
      },
    });
  };

  const first = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await entered.promise;
  const newest = owner.persistPresented('Third', anchor(3, 30, 0.3), layout);
  rejectAdmission.resolve();
  await assert.rejects(first);
  assert.equal((await newest).chapterIndex, 3);
  assert.equal(updates().length, 2);
  assert.deepEqual(queries(), []);
});

test('retired content retains an unresolved predecessor until the exact CAS revision is fenced', async () => {
  const { runtime, rig, commit, owner, updates, queries } = createProgressRuntime();
  let contentEpoch = 0;
  runtime.captureReadingContentValidity = () => {
    const captured = contentEpoch;
    return () => captured === contentEpoch;
  };
  const entered = Promise.withResolvers<void>();
  const timeout = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (params.chapterIndex !== 2) return commit(params);
    entered.resolve();
    await timeout.promise;
    throw new Error('core update timed out');
  };

  const first = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await entered.promise;
  contentEpoch += 1;
  const newest = owner.persistPresented('Third', anchor(3, 30, 0.3), layout);
  timeout.resolve();
  await assert.rejects(first, /READING_PRESENTED_PROGRESS_OPERATION_UNRESOLVED/);
  await assert.rejects(newest, /READING_PRESENTED_PROGRESS_OPERATION_UNRESOLVED/);
  assert.equal(updates().length, 1, 'not_found plus the Host content fence is not a Core settlement');

  const foreign = rig.setPosition(anchor(12, 90, 0.9));
  const afterFence = await owner.persistPresented('Fourth', anchor(4, 40, 0.4), layout);
  assert.equal(afterFence.chapterIndex, 4);
  assert.deepEqual(updates().map(params => params.expectedProgressRevision), ['rev-1', foreign.progressRevision]);
  assert.ok(queries().every(params => params.operationId === updates()[0].operationId));
});

test('an explicit CAS denial can retry a foreground target at a newer revision with a fresh operation identity', async () => {
  const { rig, commit, owner, updates } = createProgressRuntime();
  rig.update = async (params) => {
    if (updates().length === 1) rig.setPosition(anchor(6, 60, 0.6));
    return commit(params);
  };
  const confirmed = await owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  assert.equal(confirmed.progressRevision, 'rev-3');
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [2, 'rev-2'],
  ]);
  assert.notEqual(updates()[0].operationId, updates()[1].operationId);
  assert.equal(rig.receipts.has(String(updates()[0].operationId)), false);
});

test('handoff flush reconciles the retained operation after both the update ACK and receipt query become unavailable', async () => {
  const { runtime, rig, commit, owner, updates, queries } = createProgressRuntime();
  const notifications: LocalReadingAnchor[] = [];
  runtime.notifyBackgroundReadingProgressConfirmed = () => notifications.push(rig.position());
  let disconnected = false;
  rig.update = async (params) => {
    commit(params);
    disconnected = true;
    throw new Error('Reader-Core disconnected after commit');
  };
  const query = rig.query;
  rig.query = async (params) => {
    if (disconnected) throw new Error('Reader-Core receipt query is offline');
    return query(params);
  };
  const active = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await assert.rejects(active, /Reader-Core disconnected/);
  assert.equal(updates().length, 1);
  assert.ok(queries().length > 0);
  disconnected = false;
  owner.handoff();
  const confirmed = await owner.awaitPersistence();
  assert.equal(confirmed?.progressRevision, 'rev-2');
  assert.equal(updates().length, 1, 'handoff must query the retained request and not submit a second write');
  assert.ok(queries().every((params) => params.operationId === updates()[0].operationId));
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].chapterIndex, 2);
});

test('H-4169-3: an explicit caller baseline does not overwrite newer external progress', async () => {
  const { rig, owner, updates } = createProgressRuntime();
  const previous = rig.position();
  rig.setPosition(anchor(10, 50, 0.5));
  await assert.rejects(
    owner.persistPresented('First', anchor(1, 20, 0.2), layout, undefined, () => true,
      { kind: 'restored', progressRevision: previous.progressRevision, progress: previous }),
    /READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT|READING_PROGRESS_CHANGED|progress changed/,
  );
  assert.equal(updates().length, 0, 'an observed external revision prevents dispatch');
  assert.equal(rig.position().chapterIndex, 10);
});

function checkpoint(sequence: number, target: LocalReadingAnchor, writeDispatched = false,
  baseline?: string | LocalReadingProgressState) {
  const observed: LocalReadingProgressState | undefined =
    typeof baseline === 'string' ? { kind: 'missing', progressRevision: baseline } : baseline;
  return { sequence, anchor: target, layout, writeDispatched, ...(observed === undefined ? {} : { baseline: observed }) };
}

function legacyFile(active?: ReturnType<typeof checkpoint>, tail?: ReturnType<typeof checkpoint>) {
  let raw: string | undefined = JSON.stringify({
    version: 1, records: [{ ...identity, sequence: Math.max(active?.sequence ?? 0, tail?.sequence ?? 0), active, tail }],
  });
  let removes = 0;
  const storage = {
    async read() { return raw; },
    async remove() { removes += 1; raw = undefined; },
    async quarantine() { assert.fail('valid legacy file should not be quarantined'); },
  };
  return { storage, raw: () => raw, removes: () => removes };
}

test('Window 1: upgrade submits a legacy unsent tail once under its captured CAS and removes the old file', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const file = legacyFile(undefined, checkpoint(2, anchor(4, 120, 0.42), false, 'rev-1'));
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.equal(updates().length, 1);
  assert.equal(updates()[0].chapterIndex, 4);
  assert.equal(updates()[0].expectedProgressRevision, 'rev-1');
  assert.match(String(updates()[0].operationId), /^legacy-journal:/);
  assert.equal(rig.position().chapterIndex, 4);
  assert.equal(file.raw(), undefined);
  const callCount = rig.requests.length;
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.equal(file.removes(), 1);
  assert.equal(rig.requests.length, callCount, 'missing file must not reach Core');
});

test('Window 2: a legacy position already committed before upgrade needs no second write', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const target = anchor(5, 88, 0.5);
  const file = legacyFile(checkpoint(2, target, true, 'rev-1'));
  rig.setPosition(target);
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.equal(updates().length, 0);
  assert.equal(rig.position().progressRevision, 'rev-2');
  assert.equal(file.raw(), undefined);
});

test('Window 3 and variant (d): stale legacy targets leave a newer row alone even with the same chapter and offset', async () => {
  for (const dispatched of [false, true]) {
    const { runtime, updates, rig } = createProgressRuntime();
    const before = rig.position();
    const old = checkpoint(2, anchor(4, 17, 0.25), dispatched,
      { kind: 'restored', progressRevision: before.progressRevision, progress: before });
    const foreign = rig.setPosition({ ...anchor(4, 17, 0.75), updatedAt: before.updatedAt + 1 });
    const file = dispatched ? legacyFile(old) : legacyFile(undefined, old);
    await drainLegacyReadingProgress(runtime, file.storage, () => true);
    assert.deepEqual(updates(), []);
    assert.deepEqual(rig.position(), foreign);
    assert.equal(rig.position().chapterProgress, 0.75);
    assert.equal(file.raw(), undefined);
  }
});

test('a foreign content version cannot lend its revision to an older legacy tail', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const target = anchor(4, 17, 0.25);
  const file = legacyFile(checkpoint(2, target, true, 'rev-1'), checkpoint(3, anchor(5, 30, 0.6)));
  const raw = file.raw();
  const foreign = rig.setPosition({ ...target, bodyVersion: 'body-foreign', processingVersion: 'process-foreign' });

  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.deepEqual(updates(), []);
  assert.deepEqual(rig.position(), foreign);
  assert.equal(file.raw(), raw);
  assert.equal(file.removes(), 0);
});

test('variant (c): an undispatched prepared checkpoint drains once; an unconfirmed partial drain retains all original bytes', async () => {
  const { runtime, updates, queries, rig, commit } = createProgressRuntime();
  const prepared = { ...checkpoint(2, anchor(2, 10, 0.2), false, 'rev-1'), phase: 'prepared' };
  const file = legacyFile(prepared, checkpoint(3, anchor(3, 20, 0.3)));
  const bytes = file.raw();
  let linkDown = false;
  rig.update = async (params) => {
    if (linkDown) throw new Error('Reading Core disconnected during legacy drain');
    const stored = commit(params);
    if (params.chapterIndex === 2) {
      linkDown = true;
      throw new Error('Reading Core disconnected after legacy commit');
    }
    return stored;
  };
  const originalQuery = rig.query;
  rig.query = async (params) => {
    if (linkDown) throw new Error('Reading Core disconnected during legacy query');
    return originalQuery(params);
  };

  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true));
  assert.equal(updates().length, 1);
  assert.equal(file.raw(), bytes);
  assert.equal(rig.position().progressRevision, 'rev-2');
  assert.equal(file.removes(), 0);

  linkDown = false;
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [3, 'rev-2'],
  ]);
  assert.ok(queries().filter((params) => params.operationId === updates()[0].operationId).length >= 2);
  assert.equal(rig.position().chapterIndex, 3);
  assert.equal(file.removes(), 1);
});

test('variant (e): phase-less v1 active and tail settle in original order using Core revision lineage', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const target = anchor(2, 50, 0.5);
  const before = rig.position();
  const file = legacyFile(checkpoint(2, target, true,
    { kind: 'restored', progressRevision: before.progressRevision, progress: before }),
  checkpoint(3, anchor(3, 90, 0.9)));
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [3, 'rev-2'],
  ]);
  assert.equal(rig.position().chapterIndex, 3);
  assert.equal(file.raw(), undefined);
});

test('a legacy exit tail on the same baseline advances only with the exact preceding receipt', async () => {
  for (const currentOnlyMatchesActive of [false, true]) {
    const { runtime, rig, updates } = createProgressRuntime();
    const active = anchor(2, 23, 0.25);
    const before = rig.position();
    const baseline: LocalReadingProgressState = {
      kind: 'restored', progressRevision: before.progressRevision, progress: { ...before, updatedAt: before.updatedAt - 1 },
    };
    const file = legacyFile(checkpoint(2, active, true, baseline),
      checkpoint(3, anchor(3, 33, 0.3), false, baseline));
    const bytes = file.raw();
    if (currentOnlyMatchesActive) {
      const foreign = rig.setPosition(active);
      await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
      assert.deepEqual(rig.position(), foreign);
      assert.deepEqual(updates(), []);
      assert.equal(file.raw(), bytes);
    } else {
      await drainLegacyReadingProgress(runtime, file.storage, () => true);
      assert.deepEqual(updates().map(params => [params.chapterIndex, params.expectedProgressRevision]), [[2, 'rev-1'], [3, 'rev-2']]);
      assert.equal(rig.position().chapterIndex, 3);
      assert.equal(file.raw(), undefined);
    }
  }
});

test('a slow unrelated legacy book never gates the current book or retires partially settled bytes', { timeout: 3000 }, async (t) => {
  const { runtime, rig, updates } = createProgressRuntime();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  t.after(() => resume.resolve());
  const query = rig.query;
  rig.query = async (params) => {
    if (params.bookId === 'slow-book') {
      started.resolve();
      await resume.promise;
      throw new Error('legacy unrelated book is temporarily unavailable');
    }
    return query(params);
  };
  const bytes = JSON.stringify({ version: 1, records: [
    { ...identity, bookId: 'slow-book', sequence: 2, active: checkpoint(2, anchor(3, 13, 0.2), true, 'rev-1') },
    { ...identity, sequence: 2, active: checkpoint(2, anchor(2, 12, 0.2), false, 'rev-1') },
  ] });
  let reads = 0;
  const drain = new ReadingLegacyProgressDrain(runtime, {
    async read() { reads += 1; return bytes; },
    async remove() { assert.fail('must preserve complete original bytes after partial settlement'); },
    async quarantine() { assert.fail('transport failure is not corrupt data'); },
  }, () => true);
  const failedCompletion = assert.rejects(drain.completion, /temporarily unavailable/);

  await started.promise;
  await Promise.all([drain.forBook(identity.sourceId, identity.bookId), drain.forBook(identity.sourceId, identity.bookId)]);
  assert.equal(rig.position().chapterIndex, 2);
  assert.equal(updates().length, 1);
  assert.equal(reads, 1);
  resume.resolve();
  await failedCompletion;
});

test('legacy source switch exposes the original exact transaction receipt after file retirement', async () => {
  const { runtime, rig, updates, queries } = createProgressRuntime();
  const target = anchor(4, 17, 0.25);
  const file = legacyFile({ ...checkpoint(2, target, true, 'rev-1'), ...{ transactionId: 'legacy-source-switch' } });
  rig.update = async (params) => {
    assert.equal(params.operationId, undefined, 'Core source switches already own their transaction identity');
    assert.equal(params.transactionId, 'legacy-source-switch');
    assert.equal(params.expectedProgressRevision, 'rev-1');
    return { ...identity, ...target, progressRevision: 'rev-2', locationRevision: 'loc-2', updatedAt: 101,
      stored: true, sourceSwitchFinalized: true, transactionId: params.transactionId };
  };
  const drain = new ReadingLegacyProgressDrain(runtime, file.storage, () => true);
  await drain.completion;
  const recovered = await drain.forBook(identity.sourceId, identity.bookId);
  assert.equal(recovered?.sourceSwitchTransactionId, 'legacy-source-switch');
  assert.equal(recovered?.progressRevision, 'rev-2');
  assert.equal(recovered?.locationRevision, 'loc-2');
  assert.equal(updates().length, 1);
  assert.deepEqual(queries(), []);
  assert.equal(file.raw(), undefined);
});

test('a legacy tail without a captured baseline cannot overwrite a different durable position', async () => {
  const { runtime, rig, updates } = createProgressRuntime();
  const file = legacyFile(undefined, checkpoint(3, anchor(8, 30, 0.8)));
  const bytes = file.raw();
  const foreign = rig.position();
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.equal(file.raw(), bytes);
  assert.equal(file.removes(), 0);
  assert.deepEqual(rig.position(), foreign);
  assert.deepEqual(updates(), []);
});

test('the same durable baseline under a reopened Core epoch does not clear the original checkpoint', async () => {
  const { runtime, rig, updates } = createProgressRuntime();
  const before = rig.position();
  const file = legacyFile(checkpoint(2, anchor(2, 14, 0.5), true,
    { kind: 'restored', progressRevision: before.progressRevision, progress: before }));
  const bytes = file.raw();
  rig.reopen();
  assert.notEqual(rig.position().progressRevision, before.progressRevision);
  assert.deepEqual({ ...rig.position(), progressRevision: before.progressRevision }, before);
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.equal(file.raw(), bytes);
  assert.deepEqual(updates(), []);
});

test('old CAS against a Core row that remains missing after reopen preserves the legacy checkpoint', async () => {
  const { runtime, updates } = createProgressRuntime();
  const file = legacyFile(checkpoint(2, anchor(2, 14, 0.5), false, 'old-open-missing-revision'));
  const bytes = file.raw();
  const request = runtime.request.bind(runtime);
  runtime.request = (method, params, options) => method === 'reading.progress.get' ?
    Promise.resolve({ data: { progress: null, found: false, progressRevision: 'new-open-missing-revision' } } as never) :
    request(method, params, options);
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.equal(file.raw(), bytes);
  assert.deepEqual(updates(), []);
});

test('an unreceipted exact-coordinate readback settles itself but cannot authorize a later legacy tail', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const target = anchor(2, 20, 0.5);
  const before = rig.position();
  const file = legacyFile(checkpoint(2, target, true,
    { kind: 'restored', progressRevision: before.progressRevision, progress: before }),
  checkpoint(3, anchor(3, 80, 0.8)));
  const bytes = file.raw();
  const otherWriter = rig.setPosition(target);

  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.deepEqual(updates(), []);
  assert.equal(rig.receipts.size, 0);
  assert.deepEqual(rig.position(), otherWriter);
  assert.equal(file.raw(), bytes);
});

test('an independently captured tail baseline is not overwritten by the preceding migration receipt', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const before = rig.position();
  const tailBaseline: LocalReadingProgressState = {
    kind: 'restored',
    progressRevision: 'tail-observed-revision',
    progress: { ...before, ...anchor(7, 22, 0.7), updatedAt: before.updatedAt + 1 },
  };
  const file = legacyFile(checkpoint(2, anchor(2, 20, 0.2), true, before.progressRevision),
    checkpoint(3, anchor(3, 30, 0.3), false, tailBaseline));
  const bytes = file.raw();
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.deepEqual(updates().map(params => [params.chapterIndex, params.expectedProgressRevision]), [[2, 'rev-1']]);
  assert.equal(rig.position().chapterIndex, 2);
  assert.equal(file.raw(), bytes);
});

test('a receipted local canonical fraction may differ on direct ACK and after a lost ACK', async () => {
  for (const disconnected of [false, true]) {
    const local = { sourceId: LOCAL_SOURCE_ID, bookId: 'local-migrated' };
    const target = anchor(4, 17, 0.25);
    let raw: string | undefined = JSON.stringify({
      version: 1, records: [{ ...local, sequence: 2, active: checkpoint(2, target, true, 'rev-1') }],
    });
    let receipt: JsonObject | undefined;
    let writes = 0;
    const runtime = {
      supportsCoreCapability: () => true,
      async request(method: string, params: JsonObject) {
        if (method === 'reading.progress.operation.query')
          return { data: receipt === undefined ? { status: 'not_found' } : { status: 'committed', receipt } };
        if (method === 'reading.progress.get')
          return { data: { found: false, progress: null, progressRevision: 'rev-1' } };
        assert.equal(method, 'reading.progress.update');
        writes += 1;
        const result = { ...local, ...target, chapterProgress: 0.25000000000000006, operationId: params.operationId,
          progressRevision: 'rev-2', locationRevision: 'loc-2', updatedAt: 101, stored: true };
        receipt = { ...local, operationId: params.operationId, sequence: 1, committedRevision: 'rev-2', committedAt: 101, result };
        if (disconnected) throw new Error('local Core connection lost after commit');
        return { data: result };
      },
    } as unknown as ReadingGatewayRuntime;
    await drainLegacyReadingProgress(runtime, {
      async read() { return raw; },
      async remove() { raw = undefined; },
      async quarantine() { assert.fail('the local Core receipt settles the original checkpoint'); },
    }, () => true);
    assert.equal(writes, 1);
    assert.equal(raw, undefined);
  }
});

test('a stale-context retry only clears the exact unknown operation after its original CAS is fenced', async () => {
  const { rig, commit, owner, updates, queries } = createProgressRuntime();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (params.chapterIndex !== 2) return commit(params);
    if (updates().length === 1) {
      entered.resolve();
      await release.promise;
      throw new Error('Reader-Core request timed out');
    }
    throw new ReaderCoreRequestError({
      type: 'error', requestId: 1, protocolVersion: 1,
      error: {
        code: 'INVALID_PARAMS', message: 'reading body context stale', retryable: false,
        details: { reason: 'POSITION_CONTEXT_STALE' },
      },
    });
  };
  const original = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  const isStaleContext = (error: unknown) =>
    error instanceof RemoteReadingGatewayError && error.code === 'positionContextStale';
  const originalRejected = assert.rejects(original, isStaleContext);
  await entered.promise;
  const latest = owner.persistPresented('Third', anchor(3, 30, 0.3), layout);
  const latestRejected = assert.rejects(latest, isStaleContext);
  release.resolve();
  await Promise.all([originalRejected, latestRejected]);
  assert.deepEqual(updates().map(params => params.chapterIndex), [2, 2]);
  assert.deepEqual(updates()[0], updates()[1]);
  assert.equal(rig.position().progressRevision, 'rev-1');

  const foreign = rig.setPosition(anchor(8, 80, 0.8));
  assert.equal((await owner.awaitPersistence())?.chapterIndex, 3);
  assert.deepEqual(updates().map(params => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, 'rev-1'], [2, 'rev-1'], [2, 'rev-1'], [3, foreign.progressRevision],
  ]);
  assert.deepEqual(updates()[0], updates()[2]);
  assert.ok(queries().every(params => params.operationId === updates()[0].operationId));
  assert.notEqual(updates()[0].operationId, updates()[3].operationId);
});

test('a mismatched target in an operation receipt preserves the original legacy bytes', async () => {
  for (const receiptAlreadyExists of [false, true]) {
    const { runtime, updates, rig } = createProgressRuntime();
    const active = checkpoint(2, anchor(2, 20, 0.5), true, 'rev-1');
    const tail = receiptAlreadyExists ? checkpoint(3, anchor(3, 33, 0.7)) : undefined;
    const file = legacyFile(active, tail);
    const before = rig.position();
    let committedOperationId: unknown;
    const winning = (params: JsonObject) => ({ ...before, stored: true, operationId: params.operationId });
    rig.update = async (params) => {
      committedOperationId = params.operationId;
      return winning(params);
    };
    rig.query = async (params) => {
      if (receiptAlreadyExists && committedOperationId === undefined) committedOperationId = params.operationId;
      return committedOperationId === params.operationId ? {
        status: 'committed',
        receipt: { ...identity, operationId: params.operationId, sequence: 1,
          committedRevision: before.progressRevision, committedAt: 101, result: winning(params) },
      } : { status: 'not_found' };
    };
    const bytes = file.raw();
    await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /OPERATION_TARGET_MISMATCH/);
    assert.equal(file.raw(), bytes);
    assert.equal(updates().length, receiptAlreadyExists ? 0 : 1);
    assert.deepEqual(rig.position(), before);
  }
});

test('a malformed baseline is quarantined without becoming deletion authority', async () => {
  const { runtime, updates, rig } = createProgressRuntime();
  const record = {
    ...identity, sequence: 2, tail: {
      ...checkpoint(2, anchor(2, 20, 0.2), false, 'older-revision'),
      baseline: { kind: 'unexpected', progressRevision: 'older-revision', progress: { updatedAt: 0 } },
    },
  };
  const bytes = JSON.stringify({ version: 1, records: [record] });
  const before = rig.position();
  const archives: string[] = [];
  await drainLegacyReadingProgress(runtime, {
    async read() { return bytes; },
    async remove() { assert.fail('malformed baseline cannot authorize deletion'); },
    async quarantine() { archives.push(bytes); },
  }, () => true);
  assert.deepEqual(updates(), []);
  assert.deepEqual(rig.position(), before);
  assert.deepEqual(archives, [bytes]);
});
