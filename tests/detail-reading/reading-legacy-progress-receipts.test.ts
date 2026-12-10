import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import {
  LOCAL_SOURCE_ID, type LocalReadingAnchor, type LocalReadingProgressState,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { cacheDownloadChapter, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import {
  anchor, createProgressRuntime, drainLegacyReadingProgress, identity, importPositionBook, layout, openProgressCli,
  readRow, ReadingLegacyProgressDrain, ReadingPositionGateway,
} from './reading-progress-core-fixture.ts';

function checkpoint(sequence: number, target: LocalReadingAnchor, writeDispatched = false,
  baseline?: string | LocalReadingProgressState) {
  const observed: LocalReadingProgressState | undefined =
    typeof baseline === 'string' ? { kind: 'missing', progressRevision: baseline } : baseline;
  return { sequence, anchor: target, layout, writeDispatched, ...(observed === undefined ? {} : { baseline: observed }) };
}

function legacyFile(active?: ReturnType<typeof checkpoint>, tail?: ReturnType<typeof checkpoint>, book = identity) {
  let raw: string | undefined = JSON.stringify({
    version: 1, records: [{ ...book, sequence: Math.max(active?.sequence ?? 0, tail?.sequence ?? 0), active, tail }],
  });
  let removes = 0;
  const storage = {
    async read() { return raw; },
    async remove() { removes += 1; raw = undefined; },
    async quarantine() { assert.fail('valid legacy file should not be quarantined'); },
  };
  return { storage, raw: () => raw, removes: () => removes };
}

async function chapterVersions(cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>, book: typeof identity, chapterIndex: number) {
  const { data } = await cli.request('reading.entry.snapshot', { ...book, chapterIndex, windowScalarLimit: 16384 });
  assert.equal(data.kind, 'ready');
  const scope = data.positionScope as JsonObject;
  const { bodyVersion, processingVersion } = scope;
  assert.ok(typeof bodyVersion === 'string');
  assert.ok(typeof processingVersion === 'string');
  return { bodyVersion, processingVersion };
}

async function committedRevision(cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>, operationId: unknown) {
  assert.ok(typeof operationId === 'string');
  const { data } = await cli.request('reading.progress.operation.query', { ...identity, operationId });
  assert.equal(data.status, 'committed');
  const { committedRevision } = data.receipt as JsonObject;
  assert.ok(typeof committedRevision === 'string');
  return committedRevision;
}

test('Window 1: upgrade submits a legacy unsent tail once under its captured CAS and removes the old file', async (t) => {
  const { runtime, updates, rig, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const file = legacyFile(undefined, checkpoint(2, anchor(4, 120, 0.42), false, initial.progressRevision));
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.equal(updates().length, 1);
  assert.equal(updates()[0].chapterIndex, 4);
  assert.equal(updates()[0].expectedProgressRevision, initial.progressRevision);
  assert.match(String(updates()[0].operationId), /^legacy-journal:/);
  assert.equal((await rig.position()).chapterIndex, 4);
  assert.equal(file.raw(), undefined);
  const callCount = rig.requests.length;
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.equal(file.removes(), 1);
  assert.equal(rig.requests.length, callCount, 'missing file must not reach Core');
});

test('Window 2: a legacy position already committed before upgrade needs no second write', async (t) => {
  const { runtime, updates, rig, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const target = anchor(5, 88, 0.5);
  const file = legacyFile(checkpoint(2, target, true, initial.progressRevision));
  const committed = await rig.setPosition(target);
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.equal(updates().length, 0);
  assert.equal((await rig.position()).progressRevision, committed.progressRevision);
  assert.equal(file.raw(), undefined);
});

test('Window 3 and variant (d): stale legacy targets leave a newer row alone even with the same chapter and offset', async (t) => {
  for (const dispatched of [false, true]) {
    const { runtime, updates, rig } = await createProgressRuntime(t, createRealCoreCliRuntime);
    const before = await rig.position();
    const old = checkpoint(2, anchor(4, 17, 0.25), dispatched,
      { kind: 'restored', progressRevision: before.progressRevision, progress: before });
    const foreign = await rig.setPosition({ ...anchor(4, 17, 0.75), updatedAt: before.updatedAt + 1 });
    const file = dispatched ? legacyFile(old) : legacyFile(undefined, old);
    await drainLegacyReadingProgress(runtime, file.storage, () => true);
    assert.deepEqual(updates(), []);
    assert.deepEqual(await rig.position(), foreign);
    assert.equal((await rig.position()).chapterProgress, 0.75);
    assert.equal(file.raw(), undefined);
  }
});

test('a foreign content version cannot lend its revision to an older legacy tail', async (t) => {
  const { runtime, updates, rig, initial } = await createProgressRuntime(t, async (options) => {
    const cli = await createRealCoreCliRuntime(options);
    try {
      await importDownloadSource(cli, identity.sourceId);
      await installDownloadCatalog(cli, { ...identity, title: 'Book', author: '' }, 6);
      return cli;
    } catch (error) {
      await cli.close();
      throw error;
    }
  });
  const target = anchor(4, 17, 0.25);
  const file = legacyFile(checkpoint(2, target, true, initial.progressRevision), checkpoint(3, anchor(5, 30, 0.6)));
  const oldCore = await openProgressCli(t, createRealCoreCliRuntime);
  await oldCore.cli.request('reading.progress.update', { ...identity, ...target, updatedAt: 100 });
  const beforeContent = await readRow(oldCore.cli);
  assert.equal(beforeContent.bodyVersion, undefined);
  assert.equal(beforeContent.processingVersion, undefined);
  const activeOnly = legacyFile(checkpoint(2, target, true, {
    kind: 'restored', progressRevision: beforeContent.progressRevision, progress: beforeContent,
  }));
  const cli = rig.storage.cli;
  await cacheDownloadChapter(cli, identity, 4, 'Updated chapter body.'.repeat(8));
  const versions = await chapterVersions(cli, identity, 4);
  await cli.request('reading.progress.update', {
    ...identity, ...target, expectedBodyVersion: versions.bodyVersion, expectedProcessingVersion: versions.processingVersion,
  });
  const foreign = await rig.position();
  assert.equal(foreign.chapterIndex, target.chapterIndex);
  assert.equal(foreign.chapterOffset, target.chapterOffset);
  assert.equal(foreign.chapterProgress, target.chapterProgress);
  assert.equal(foreign.bodyVersion, versions.bodyVersion);
  assert.equal(foreign.processingVersion, versions.processingVersion);

  assert.notEqual(foreign.progressRevision, beforeContent.progressRevision);
  // The single checkpoint must fail on the foreign version itself. A later tail
  // cannot be the reason its bytes survive.
  for (const candidate of [file, activeOnly]) {
    const raw = candidate.raw();
    await assert.rejects(drainLegacyReadingProgress(runtime, candidate.storage, () => true), /BASELINE_UNPROVEN/);
    assert.deepEqual(updates(), []);
    assert.deepEqual(await rig.position(), foreign);
    assert.equal(candidate.raw(), raw);
    assert.equal(candidate.removes(), 0);
  }
});

test('variant (c): an undispatched prepared checkpoint drains once; an unconfirmed partial drain retains all original bytes', async (t) => {
  const { runtime, updates, queries, rig, commit, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const prepared = { ...checkpoint(2, anchor(2, 10, 0.2), false, initial.progressRevision), phase: 'prepared' };
  const file = legacyFile(prepared, checkpoint(3, anchor(3, 20, 0.3)));
  const bytes = file.raw();
  let linkDown = false;
  rig.update = async (params) => {
    if (linkDown) throw new Error('Reading Core disconnected during legacy drain');
    const stored = await commit(params);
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
  const firstCommit = await rig.position();
  assert.equal(firstCommit.chapterIndex, 2);
  assert.notEqual(firstCommit.progressRevision, initial.progressRevision);
  assert.equal(await rig.receiptStatus(updates()[0].operationId), 'committed');
  assert.equal(file.removes(), 0);

  linkDown = false;
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, initial.progressRevision], [3, firstCommit.progressRevision],
  ]);
  assert.ok(queries().filter((params) => params.operationId === updates()[0].operationId).length >= 2);
  assert.equal((await rig.position()).chapterIndex, 3);
  assert.equal(file.removes(), 1);
});

test('variant (e): phase-less v1 active and tail settle in original order using Core revision lineage', async (t) => {
  const { runtime, updates, rig } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const target = anchor(2, 50, 0.5);
  const before = await rig.position();
  const file = legacyFile(checkpoint(2, target, true,
    { kind: 'restored', progressRevision: before.progressRevision, progress: before }),
  checkpoint(3, anchor(3, 90, 0.9)));
  await drainLegacyReadingProgress(runtime, file.storage, () => true);
  const activeRevision = await committedRevision(rig.storage.cli, updates()[0]?.operationId);
  assert.deepEqual(updates().map((params) => [params.chapterIndex, params.expectedProgressRevision]), [
    [2, before.progressRevision], [3, activeRevision],
  ]);
  assert.equal((await rig.position()).chapterIndex, 3);
  assert.equal(file.raw(), undefined);
});

test('a legacy exit tail on the same baseline advances only with the exact preceding receipt', async (t) => {
  for (const currentOnlyMatchesActive of [false, true]) {
    const { runtime, rig, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
    const active = anchor(2, 23, 0.25);
    const before = await rig.position();
    const baseline: LocalReadingProgressState = {
      kind: 'restored', progressRevision: before.progressRevision, progress: { ...before, updatedAt: before.updatedAt - 1 },
    };
    const file = legacyFile(checkpoint(2, active, true, baseline),
      checkpoint(3, anchor(3, 33, 0.3), false, baseline));
    const bytes = file.raw();
    if (currentOnlyMatchesActive) {
      const foreign = await rig.setPosition(active);
      await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
      assert.deepEqual(await rig.position(), foreign);
      assert.deepEqual(updates(), []);
      assert.equal(file.raw(), bytes);
    } else {
      await drainLegacyReadingProgress(runtime, file.storage, () => true);
      const activeRevision = await committedRevision(rig.storage.cli, updates()[0]?.operationId);
      assert.deepEqual(updates().map(params => [params.chapterIndex, params.expectedProgressRevision]),
        [[2, before.progressRevision], [3, activeRevision]]);
      assert.equal((await rig.position()).chapterIndex, 3);
      assert.equal(file.raw(), undefined);
    }
  }
});

test('a slow unrelated legacy book never gates the current book or retires partially settled bytes', { timeout: 3000 }, async (t) => {
  const { runtime, rig, updates, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const slow = { ...identity, bookId: 'slow-book' };
  const { data: slowBaseline } = await rig.storage.cli.request('reading.progress.get', slow);
  assert.equal(slowBaseline.found, false);
  assert.ok(typeof slowBaseline.progressRevision === 'string');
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
    { ...slow, sequence: 2, active: checkpoint(2, anchor(3, 13, 0.2), true, slowBaseline.progressRevision) },
    { ...identity, sequence: 2, active: checkpoint(2, anchor(2, 12, 0.2), false, initial.progressRevision) },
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
  assert.equal((await rig.position()).chapterIndex, 2);
  assert.equal(updates().length, 1);
  assert.equal(reads, 1);
  resume.resolve();
  await failedCompletion;
});

test('legacy source switch exposes the original exact transaction receipt after file retirement', async (t) => {
  const { runtime, rig, updates, queries, commit } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const from = { sourceId: 'source-before-switch', bookId: 'book-before-switch' };
  const cli = rig.storage.cli;
  await cli.request('bookshelf.add', { ...from, title: 'Novel', author: '' });
  const { data: switched } = await cli.request('source.switch.commit', {
    from, target: { ...identity, title: 'Novel' },
    operationId: '12345678-1234-4234-8123-123456789abc/1', sequence: 1,
    newToc: Array.from({ length: 5 }, (_, order) => ({
      chapterId: String(order), chapterTitle: 'Chapter ' + order, chapterUrl: 'https://example.test/legacy/' + order, order,
    })),
    currentChapterTitle: 'Chapter 4', currentChapterIndex: 4, updatedAt: 1,
  });
  const transactionId = switched.transactionId;
  assert.ok(typeof transactionId === 'string');
  const { data: before } = await cli.request('reading.progress.get', identity);
  assert.ok(typeof before.progressRevision === 'string');
  const target = anchor(4, 17, 0.25);
  const position = new ReadingPositionGateway(cli as unknown as ReadingGatewayRuntime);
  const original = await position.write(identity, { ...target, expectedProgressRevision: before.progressRevision },
    undefined, { anchor: target, layout }, undefined, transactionId);
  assert.ok(original.progressRevision);
  assert.ok(original.locationRevision);
  const file = legacyFile({ ...checkpoint(2, target, true, before.progressRevision), ...{ transactionId } });
  rig.update = async (params) => {
    assert.equal(params.operationId, undefined, 'Core source switches already own their transaction identity');
    assert.equal(params.transactionId, transactionId);
    assert.equal(params.expectedProgressRevision, before.progressRevision);
    const settled = await commit(params);
    assert.equal(settled.data.sourceSwitchFinalized, true);
    assert.equal(settled.data.progressRevision, original.progressRevision);
    assert.equal(settled.data.locationRevision, original.locationRevision);
    return settled;
  };
  const drain = new ReadingLegacyProgressDrain(runtime, file.storage, () => true);
  await drain.completion;
  const recovered = await drain.forBook(identity.sourceId, identity.bookId);
  assert.equal(recovered?.sourceSwitchTransactionId, transactionId);
  assert.equal(recovered?.progressRevision, original.progressRevision);
  assert.equal(recovered?.locationRevision, original.locationRevision);
  assert.equal(updates().length, 1);
  assert.deepEqual(queries(), []);
  assert.equal(file.raw(), undefined);
});

test('a legacy tail without a captured baseline cannot overwrite a different durable position', async (t) => {
  const { runtime, rig, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const file = legacyFile(undefined, checkpoint(3, anchor(8, 30, 0.8)));
  const bytes = file.raw();
  const foreign = await rig.position();
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.equal(file.raw(), bytes);
  assert.equal(file.removes(), 0);
  assert.deepEqual(await rig.position(), foreign);
  assert.deepEqual(updates(), []);
});

test('the same durable baseline under a reopened Core storage epoch does not clear the original checkpoint', async (t) => {
  const { runtime, rig, updates } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const before = await rig.position();
  const file = legacyFile(checkpoint(2, anchor(2, 14, 0.5), true,
    { kind: 'restored', progressRevision: before.progressRevision, progress: before }));
  const bytes = file.raw();
  await rig.republish();
  assert.notEqual((await rig.position()).progressRevision, before.progressRevision);
  assert.deepEqual({ ...await rig.position(), progressRevision: before.progressRevision }, before);
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.equal(file.raw(), bytes);
  assert.deepEqual(updates(), []);
});

test('old CAS against a Core row that remains missing after Core storage reopen preserves the legacy checkpoint', async (t) => {
  const { runtime, updates, rig } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const absent = { ...identity, bookId: 'absent-before-and-after-reopen' };
  const { data: before } = await rig.storage.cli.request('reading.progress.get', absent);
  assert.equal(before.found, false);
  assert.ok(typeof before.progressRevision === 'string');
  const file = legacyFile(checkpoint(2, anchor(2, 14, 0.5), false, before.progressRevision), undefined, absent);
  const bytes = file.raw();
  await rig.republish();
  const { data: after } = await rig.storage.cli.request('reading.progress.get', absent);
  assert.equal(after.found, false);
  assert.notEqual(after.progressRevision, before.progressRevision);
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.equal(file.raw(), bytes);
  assert.deepEqual(updates(), []);
});

test('an unreceipted exact-coordinate readback settles itself but cannot authorize a later legacy tail', async (t) => {
  const { runtime, updates, queries, rig } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const target = anchor(2, 20, 0.5);
  const before = await rig.position();
  const file = legacyFile(checkpoint(2, target, true,
    { kind: 'restored', progressRevision: before.progressRevision, progress: before }),
  checkpoint(3, anchor(3, 80, 0.8)));
  const bytes = file.raw();
  const otherWriter = await rig.setPosition(target);

  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.deepEqual(updates(), []);
  assert.ok(queries().length > 0);
  for (const params of queries()) assert.equal(await rig.receiptStatus(params.operationId), 'not_found');
  assert.deepEqual(await rig.position(), otherWriter);
  assert.equal(file.raw(), bytes);
});

test('an independently captured tail baseline is not overwritten by the preceding migration receipt', async (t) => {
  const { runtime, updates, rig } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const before = await rig.position();
  const otherCore = await openProgressCli(t, createRealCoreCliRuntime);
  // The independently observed tail came from a writer with a later clock.
  // A live write of the active checkpoint is not proof of superseding it.
  await otherCore.cli.request('reading.progress.update', {
    ...identity, ...anchor(7, 22, 0.7), updatedAt: 4_102_444_800,
  });
  const observed = await readRow(otherCore.cli);
  assert.notEqual(observed.progressRevision, before.progressRevision);
  const tailBaseline: LocalReadingProgressState = { kind: 'restored', progressRevision: observed.progressRevision, progress: observed };
  const file = legacyFile(checkpoint(2, anchor(2, 20, 0.2), true, before.progressRevision),
    checkpoint(3, anchor(3, 30, 0.3), false, tailBaseline));
  const bytes = file.raw();
  await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /BASELINE_UNPROVEN/);
  assert.deepEqual(updates().map(params => [params.chapterIndex, params.expectedProgressRevision]), [[2, before.progressRevision]]);
  assert.equal((await rig.position()).chapterIndex, 2);
  assert.equal(file.raw(), bytes);
});

test('a receipted local canonical fraction may differ on direct ACK and after a lost ACK', async (t) => {
  for (const disconnected of [false, true]) {
    const { cli } = await openProgressCli(t, createRealCoreCliRuntime);
    const local = { sourceId: LOCAL_SOURCE_ID, bookId: await importPositionBook(cli) };
    const versions = await chapterVersions(cli, local, 4);
    const target = { ...anchor(4, 17, 0.25), ...versions };
    const { data: before } = await cli.request('reading.progress.get', local);
    assert.equal(before.found, false);
    assert.ok(typeof before.progressRevision === 'string');
    const file = legacyFile(checkpoint(2, target, true, before.progressRevision), undefined, local);
    const writes: JsonObject[] = [];
    let committedQueries = 0;
    const normalizedFraction = 0.25000000000000006;
    const runtime = {
      supportsCoreCapability: cli.supportsCoreCapability,
      async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
        if (method === 'reading.progress.update') {
          writes.push(params);
          assert.equal(params.chapterProgress, target.chapterProgress);
          assert.equal(params.expectedProgressRevision, before.progressRevision);
          // Reproduce legacy fraction normalization at the protocol boundary.
          // The CLI commits, ACKs and returns the operation's receipt itself.
          const result = await cli.request(method, {
            ...params, chapterProgress: normalizedFraction,
            anchor: { ...(params.anchor as JsonObject), chapterProgress: normalizedFraction },
          }, options);
          assert.equal(result.data.chapterProgress, normalizedFraction);
          assert.equal(result.data.chapterIndex, target.chapterIndex);
          assert.equal(result.data.chapterOffset, target.chapterOffset);
          if (disconnected) throw new Error('local Core connection lost after commit');
          return result;
        }
        const result = await cli.request(method, params, options);
        if (method === 'reading.progress.operation.query' && result.data.status === 'committed') committedQueries += 1;
        return result;
      },
    } as unknown as ReadingGatewayRuntime;
    await drainLegacyReadingProgress(runtime, file.storage, () => true);
    assert.equal(writes.length, 1);
    assert.equal(committedQueries, disconnected ? 1 : 0);
    const { data: queried } = await cli.request('reading.progress.operation.query', {
      ...local, operationId: writes[0].operationId,
    });
    assert.equal(queried.status, 'committed');
    const receipt = queried.receipt as JsonObject;
    assert.equal(receipt.committedRevision, (await readRow(cli, local)).progressRevision);
    assert.equal((receipt.result as JsonObject).chapterProgress, normalizedFraction);
    assert.equal(file.raw(), undefined);
  }
});

test('a mismatched target in an operation receipt preserves the original legacy bytes', async (t) => {
  for (const receiptAlreadyExists of [false, true]) {
    const { runtime, updates, rig, initial } = await createProgressRuntime(t, createRealCoreCliRuntime);
    const { cli: staleCore } = await openProgressCli(t, createRealCoreCliRuntime);
    const active = checkpoint(2, anchor(2, 20, 0.5), true, initial.progressRevision);
    const tail = receiptAlreadyExists ? checkpoint(3, anchor(3, 33, 0.7)) : undefined;
    const file = legacyFile(active, tail);
    let committedOperationId: unknown;
    async function commitWrongTarget(operationId: unknown) {
      assert.ok(typeof operationId === 'string');
      const result = await staleCore.request('reading.progress.update', {
        ...identity, ...anchor(initial.chapterIndex, initial.chapterOffset, initial.chapterProgress), operationId,
      });
      assert.equal(result.data.chapterIndex, initial.chapterIndex);
      assert.equal(result.data.chapterOffset, initial.chapterOffset);
      committedOperationId = operationId;
      return result;
    }
    // A valid ACK for a different target cannot be produced by an admitted
    // guarded write on the live Core. Inject a real stale endpoint response.
    rig.update = (params) => {
      assert.equal(params.expectedProgressRevision, initial.progressRevision);
      assert.equal(params.chapterIndex, 2);
      return commitWrongTarget(params.operationId);
    };
    rig.query = async (params) => {
      if (receiptAlreadyExists && committedOperationId === undefined) await commitWrongTarget(params.operationId);
      return staleCore.request('reading.progress.operation.query', params);
    };
    const bytes = file.raw();
    await assert.rejects(drainLegacyReadingProgress(runtime, file.storage, () => true), /OPERATION_TARGET_MISMATCH/);
    assert.equal(file.raw(), bytes);
    assert.equal(updates().length, receiptAlreadyExists ? 0 : 1);
    assert.equal(await rig.receiptStatus(committedOperationId), 'not_found');
    const { data: staleReceipt } = await staleCore.request('reading.progress.operation.query', {
      ...identity, operationId: committedOperationId,
    });
    assert.equal(staleReceipt.status, 'committed');
    assert.deepEqual(await rig.position(), initial);
  }
});

test('a malformed baseline is quarantined without becoming deletion authority', async (t) => {
  const { runtime, updates, rig } = await createProgressRuntime(t, createRealCoreCliRuntime);
  const record = {
    ...identity, sequence: 2, tail: {
      ...checkpoint(2, anchor(2, 20, 0.2), false, 'older-revision'),
      baseline: { kind: 'unexpected', progressRevision: 'older-revision', progress: { updatedAt: 0 } },
    },
  };
  const bytes = JSON.stringify({ version: 1, records: [record] });
  const before = await rig.position();
  const archives: string[] = [];
  await drainLegacyReadingProgress(runtime, {
    async read() { return bytes; },
    async remove() { assert.fail('malformed baseline cannot authorize deletion'); },
    async quarantine() { archives.push(bytes); },
  }, () => true);
  assert.deepEqual(updates(), []);
  assert.deepEqual(await rig.position(), before);
  assert.deepEqual(archives, [bytes]);
});
