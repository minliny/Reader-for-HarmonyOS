import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCAL_SOURCE_ID } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { JsonObject } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  anchor, BookRequestNotDispatchedError, createProgressRuntime, identity, importPositionBook, layout, openProgressCli,
  readRow, ReaderCoreRequestError, ReadingPositionGateway, RemoteReadingGatewayError,
} from './reading-progress-core-fixture.ts';

test('local and online position writes read the same canonical fields while online rejects a different anchor receipt', async (t) => {
  const { cli } = await openProgressCli(t, createRealCoreCliRuntime);
  const local = { sourceId: LOCAL_SOURCE_ID, bookId: await importPositionBook(cli) };
  const online = { sourceId: 'online', bookId: 'book' };
  const target = anchor(4, 17, 0.25);
  const { data: chapter } = await cli.request('local_book.chapter.content', {
    bookId: local.bookId, chapterIndex: target.chapterIndex,
  });
  const bodyVersion = chapter.bodyVersion;
  const processingVersion = chapter.processingVersion;
  assert.equal(typeof bodyVersion, 'string');
  assert.equal(typeof processingVersion, 'string');
  const localTarget = { ...target, bodyVersion: bodyVersion as string, processingVersion: processingVersion as string };
  const receiptParams: JsonObject[] = [];
  const runtime = {
    request(method: string, params: JsonObject) {
      assert.equal(method, 'reading.progress.update');
      receiptParams.push(params);
      return cli.request(method, params);
    },
  } as unknown as ReadingGatewayRuntime;
  const positions = new ReadingPositionGateway(runtime);
  for (const book of [local, online]) {
    const { data } = await cli.request('reader.location.resolve', {
      ...book, chapterIndex: target.chapterIndex,
      anchor: { chapterOffset: target.chapterOffset, chapterProgress: target.chapterProgress }, layout,
    });
    const resolved = data.canonicalLocation as JsonObject;
    await cli.request('reading.progress.update', {
      ...book, ...target, chapterProgress: 0.25000000000000006,
      locationRevision: resolved.locationRevision, updatedAt: Math.floor(Date.now() / 1000) + 3600,
      ...(book === local ? { expectedBodyVersion: bodyVersion, expectedProcessingVersion: processingVersion } : {}),
    });
  }
  const stored = await positions.write(local, localTarget, undefined, { anchor: localTarget, layout, chapterTitle: '' });
  assert.equal(stored.chapterOffset, 17);
  assert.equal(stored.progressRevision, (await readRow(cli, local)).progressRevision);
  assert.equal(stored.chapterProgress, 0.25000000000000006);
  assert.equal('chapterTitle' in receiptParams[0], false);
  await assert.rejects(positions.write(online, target, undefined, { anchor: target, layout }),
    (failure: unknown) => failure instanceof RemoteReadingGatewayError && failure.code === 'identityMismatch');
  assert.deepEqual(receiptParams.map(row => row.sourceId), ['local', 'online']);
});

test('source-switch progress admits only the matching finalized transaction with an exact revision', async (t) => {
  const { cli } = await openProgressCli(t, createRealCoreCliRuntime);
  const from = { sourceId: 'old', bookId: 'previous' };
  const target = { sourceId: 'online', bookId: 'book' };
  await cli.request('bookshelf.add', { ...from, title: 'Book', author: '' });
  const { data } = await cli.request('source.switch.commit', {
    operationId: '12345678-1234-4234-8123-123456789abc/1', sequence: 1,
    from, target: { ...target, title: 'Book' },
    newToc: Array.from({ length: 5 }, (_, index) =>
      ({ chapterId: String(index), chapterTitle: `Chapter ${index}`, chapterUrl: `https://example.test/${index}`, order: index })),
    currentChapterIndex: 4, currentChapterTitle: 'Chapter 4', updatedAt: 1,
  });
  const transactionId = data.transactionId;
  assert.equal(typeof transactionId, 'string');
  const position = { ...anchor(4, 17, 0.25), locationRevision: 'location-2' };
  type ReceiptFault = 'wrongTransaction' | 'missingRevision';
  let fault: ReceiptFault | undefined = 'wrongTransaction';
  let actualRevision: unknown;
  const runtime = {
    async request(method: string, params: JsonObject) {
      assert.equal(method, 'reading.progress.update');
      assert.equal(params.transactionId, transactionId);
      const response = await cli.request(method, params);
      assert.equal(response.data.sourceSwitchFinalized, true);
      assert.equal(response.data.transactionId, transactionId);
      actualRevision = response.data.progressRevision;
      // Only the delivery boundary can turn a valid Core canonical receipt into either malformed ACK.
      if (fault === 'wrongTransaction') return { ...response, data: { ...response.data, transactionId: 'other' } };
      if (fault === 'missingRevision') {
        const { progressRevision, ...incomplete } = response.data;
        return { ...response, data: incomplete };
      }
      return response;
    },
  } as unknown as ReadingGatewayRuntime;
  const positions = new ReadingPositionGateway(runtime);
  const finalize = () => positions.write(target, position, () => true, undefined, { canDispatch: () => true }, transactionId as string);
  await assert.rejects(finalize(), /did not atomically finalize the source switch/);
  fault = 'missingRevision';
  await assert.rejects(finalize(), /has no exact progress revision/);
  fault = undefined;
  const confirmed = await finalize();
  assert.ok(typeof actualRevision === 'string' && actualRevision.length > 0);
  assert.equal(confirmed.progressRevision, actualRevision);
});

test('unsent progress coalesces to the latest anchor and only the latest goes to Core', async (t) => {
  const { rig, owner, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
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
  assert.equal(confirmed.progressRevision, (await rig.position()).progressRevision);
  assert.deepEqual(updates().map((params) => params.chapterIndex), [4]);
});

test('lost update ACK settles through operation.query and advances the queued write from its exact revision', async (t) => {
  const { rig, commit, owner, updates, queries, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  t.after(() => releaseFirst.resolve());
  let committedRevision: unknown;
  rig.update = async (params) => {
    if (params.chapterIndex !== 2) return commit(params);
    try {
      const stored = await commit(params);
      committedRevision = stored.data.progressRevision;
    } catch (error) {
      firstDispatched.reject(error);
      throw error;
    }
    firstDispatched.resolve();
    await releaseFirst.promise;
    throw new Error('Reader-Core request timed out');
  };
  const first = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await Promise.race([
    firstDispatched.promise,
    first.then(() => assert.fail('the first write completed before the ACK could be interrupted')),
  ]);
  const queued = owner.persistPresented('Third', anchor(3, 30, 0.3), layout);
  assert.equal(updates().length, 1);
  releaseFirst.resolve();
  const firstRevision = (await first).progressRevision;
  const queuedRevision = (await queued).progressRevision;
  assert.ok(firstRevision && firstRevision !== initial.progressRevision);
  assert.equal(firstRevision, committedRevision);
  assert.notEqual(queuedRevision, firstRevision);
  assert.equal(queuedRevision, (await rig.position()).progressRevision);
  assert.deepEqual(queries().map((params) => params.operationId), [updates()[0].operationId]);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, initial.progressRevision], [3, firstRevision],
  ]);
  assert.notEqual(updates()[0].operationId, updates()[1].operationId);
});

test('an absent receipt after timeout retries only the exact in-flight operation while retaining the coalesced tail', async (t) => {
  const { rig, commit, owner, updates, queries, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  let committedRevision: unknown;
  rig.update = async (params) => {
    if (updates().length === 1) {
      firstDispatched.resolve();
      await releaseFirst.promise;
      throw new Error('Reader-Core request timed out before commit');
    }
    const stored = await commit(params);
    if (params.chapterIndex === 2) committedRevision = stored.data.progressRevision;
    return stored;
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
  const firstRevision = (await first).progressRevision;
  assert.ok(firstRevision && firstRevision !== initial.progressRevision);
  assert.equal(firstRevision, committedRevision);
  assert.equal((await rig.position()).chapterIndex, 4);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, initial.progressRevision], [2, initial.progressRevision], [4, firstRevision],
  ]);
  assert.equal(updates()[0].chapterOffset, 20);
  assert.deepEqual(updates()[0], updates()[1]);
  assert.equal(queries()[0].operationId, updates()[0].operationId);
});

test('unknown predecessor plus a Core CAS conflict preserves a foreign row and releases latest pending target', async (t) => {
  const { rig, commit, owner, updates, queries, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const firstDispatched = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  let foreignRevision: string | undefined;
  rig.update = async (params) => {
    if (updates().length === 1) {
      firstDispatched.resolve();
      await releaseFirst.promise;
      foreignRevision = (await rig.setPosition(anchor(2, 20, 0.8))).progressRevision;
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
  const latestRevision = (await latest).progressRevision;
  assert.ok(foreignRevision && latestRevision !== foreignRevision);
  assert.equal(latestRevision, (await rig.position()).progressRevision);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, initial.progressRevision], [2, initial.progressRevision], [4, foreignRevision],
  ]);
  assert.deepEqual(updates()[1], updates()[0]);
  assert.equal(queries()[0].operationId, updates()[0].operationId);
  assert.equal(await rig.receiptStatus(updates()[0].operationId), 'not_found');
});

test('pre-dispatch rejection leaves no uncertain operation and a later position can commit', async (t) => {
  const { rig, owner, updates, queries, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  rig.beforeDispatch = (method, params) => {
    if (method === 'reading.progress.update' && params.chapterIndex === 2) {
      throw new BookRequestNotDispatchedError('runtime gate declined');
    }
  };
  await assert.rejects(
    owner.persistPresented('Second', anchor(2, 20, 0.2), layout),
    /runtime gate declined/,
  );
  assert.deepEqual(queries(), []);
  assert.equal(await rig.receiptStatus(updates()[0].operationId), 'not_found');
  assert.deepEqual(await rig.position(), initial);
  assert.equal((await owner.persistPresented('Third', anchor(3, 30, 0.3), layout)).chapterIndex, 3);
  assert.notEqual(updates()[0].operationId, updates()[1].operationId);
});

test('Core transaction admission denial is explicit and releases the latest pending position', async (t) => {
  const { rig, commit, owner, updates, queries } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const entered = Promise.withResolvers<void>();
  const rejectAdmission = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (params.chapterIndex !== 2) return commit(params);
    entered.resolve();
    await rejectAdmission.promise;
    // A session waits for the in-flight request, so it cannot reproduce concurrent storageApply admission.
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

test('retired content retains an unresolved predecessor until the exact CAS revision is fenced', async (t) => {
  const { preparations, rig, commit, owner, updates, queries, initial } =
    await createProgressRuntime(t, createRealCoreCliRuntime);
  let contentEpoch = 0;
  preparations.captureContentValidity = () => {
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

  const foreign = await rig.setPosition(anchor(12, 90, 0.9));
  const afterFence = await owner.persistPresented('Fourth', anchor(4, 40, 0.4), layout);
  assert.equal(afterFence.chapterIndex, 4);
  assert.deepEqual(updates().map(params => params.expectedProgressRevision), [initial.progressRevision, foreign.progressRevision]);
  assert.ok(queries().every(params => params.operationId === updates()[0].operationId));
});

test('an explicit CAS denial can retry a foreground target at a newer revision with a fresh operation identity', async (t) => {
  const { rig, commit, owner, updates, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  let foreignRevision: string | undefined;
  rig.update = async (params) => {
    if (updates().length === 1) foreignRevision = (await rig.setPosition(anchor(6, 60, 0.6))).progressRevision;
    return commit(params);
  };
  const confirmed = await owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  assert.ok(foreignRevision && confirmed.progressRevision !== foreignRevision);
  assert.equal(confirmed.progressRevision, (await rig.position()).progressRevision);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, initial.progressRevision], [2, foreignRevision],
  ]);
  assert.notEqual(updates()[0].operationId, updates()[1].operationId);
  assert.equal(await rig.receiptStatus(updates()[0].operationId), 'not_found');
});

test('handoff flush reconciles the retained operation after both the update ACK and receipt query become unavailable', async (t) => {
  const { runtime, rig, commit, owner, updates, queries } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const notifications: Array<{ sourceId: string; bookId: string; position: ReturnType<typeof rig.position> }> = [];
  Object.assign(runtime, { background: {
    drainLegacyReadingProgress: async () => undefined,
    getReadingRecordGateway: () => ({ currentDeviceId: async () => 'device' }),
  }, bookAcquisitions: () => ({
    backgroundReadingProgressConfirmed: (sourceId: string, bookId: string) => {
      notifications.push({ sourceId, bookId, position: rig.position() });
    },
  }) });
  let disconnected = false;
  let committedRevision: unknown;
  rig.update = async (params) => {
    const committed = await commit(params);
    committedRevision = committed.data.progressRevision;
    disconnected = true;
    throw new Error('Reader-Core disconnected after commit');
  };
  const query = rig.query;
  const coldReceipts: Array<{ operationId: unknown; committedRevision: unknown }> = [];
  rig.query = async (params) => {
    if (disconnected) throw new Error('Reader-Core receipt query is offline');
    const result = await query(params);
    assert.equal(result.data.status, 'committed');
    const receipt = result.data.receipt as JsonObject;
    coldReceipts.push({ operationId: receipt.operationId, committedRevision: receipt.committedRevision });
    return result;
  };
  const active = owner.persistPresented('Second', anchor(2, 20, 0.2), layout);
  await assert.rejects(active, /Reader-Core disconnected/);
  assert.equal(updates().length, 1);
  assert.ok(queries().length > 0);
  await rig.storage.reopen();
  disconnected = false;
  owner.handoff();
  const confirmed = await owner.awaitPersistence();
  assert.ok(typeof committedRevision === 'string' && committedRevision.length > 0);
  assert.equal(confirmed?.progressRevision, committedRevision);
  assert.equal((await rig.position()).progressRevision, committedRevision);
  assert.deepEqual(coldReceipts, [{ operationId: updates()[0].operationId, committedRevision }]);
  assert.equal(updates().length, 1, 'handoff must query the retained request and not submit a second write');
  assert.ok(queries().every((params) => params.operationId === updates()[0].operationId));
  assert.equal(notifications.length, 1);
  const [{ sourceId, bookId, position }] = notifications;
  assert.deepEqual({ sourceId, bookId }, identity);
  assert.equal((await position).chapterIndex, 2);
});

test('H-4169-3: an explicit caller baseline does not overwrite newer external progress', async (t) => {
  const { rig, owner, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const previous = await rig.position();
  await rig.setPosition(anchor(10, 50, 0.5));
  await assert.rejects(
    owner.persistPresented('First', anchor(1, 20, 0.2), layout, undefined, () => true,
      { kind: 'restored', progressRevision: previous.progressRevision, progress: previous }),
    /READING_PRESENTED_PROGRESS_RECOVERY_CONFLICT|READING_PROGRESS_CHANGED|progress changed/,
  );
  assert.equal(updates().length, 0, 'an observed external revision prevents dispatch');
  assert.equal((await rig.position()).chapterIndex, 10);
});

test('a stale-context retry only clears the exact unknown operation after its original CAS is fenced', async (t) => {
  const { rig, commit, owner, updates, queries, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  rig.update = async (params) => {
    if (params.chapterIndex !== 2) return commit(params);
    if (updates().length === 1) {
      entered.resolve();
      await release.promise;
      throw new Error('Reader-Core request timed out');
    }
    return commit(params);
  };
  const stale = { ...anchor(2, 20, 0.2), bodyVersion: 'body-stale', processingVersion: 'processing-stale' };
  const original = owner.persistPresented('Second', stale, layout);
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
  assert.equal((await rig.position()).progressRevision, initial.progressRevision);

  const foreign = await rig.setPosition(anchor(8, 80, 0.8));
  assert.equal((await owner.awaitPersistence())?.chapterIndex, 3);
  assert.deepEqual(updates().map(params => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, initial.progressRevision], [2, initial.progressRevision], [2, initial.progressRevision], [3, foreign.progressRevision],
  ]);
  assert.deepEqual(updates()[0], updates()[2]);
  assert.ok(queries().every(params => params.operationId === updates()[0].operationId));
  assert.notEqual(updates()[0].operationId, updates()[3].operationId);
});

test('retiring a playback visit during its CAS read cannot hand off an unseen destination', async (t) => {
  const { rig, owner, initial, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const reading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  rig.holdRead = () => {
    reading.resolve();
    return release.promise;
  };
  let playbackCurrent = true;
  const attempt = owner.persistPresented('Playback destination', anchor(2, 20, 0.2), layout,
    undefined, () => playbackCurrent, undefined, false);
  await reading.promise;
  playbackCurrent = false;
  owner.handoff();
  release.resolve();

  await assert.rejects(attempt, /READING_PRESENTED_PROGRESS_SUPERSEDED/);
  assert.deepEqual(updates(), []);
  assert.deepEqual(await rig.position(), initial);
});

test('retiring playback keeps the receipt of an already dispatched destination', async (t) => {
  const { rig, owner, commit, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const dispatched = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  rig.update = async params => {
    dispatched.resolve();
    await release.promise;
    return commit(params);
  };
  let playbackCurrent = true;
  const attempt = owner.persistPresented('Playback destination', anchor(2, 20, 0.2), layout,
    undefined, () => playbackCurrent, undefined, false);
  await dispatched.promise;
  playbackCurrent = false;
  owner.handoff();
  release.resolve();

  const receipt = await attempt;
  assert.equal(updates().length, 1);
  assert.equal(receipt.chapterOffset, 20);
  assert.equal((await rig.position()).progressRevision, receipt.progressRevision);
});
