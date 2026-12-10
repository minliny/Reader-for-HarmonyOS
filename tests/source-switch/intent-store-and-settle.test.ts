import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { importDownloadSource } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { SourceSwitchLease, SourceSwitchSnapshot } from '../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

(globalThis as Record<string, unknown>).__switchIntentFsHooks = {
  beforeFsync() {
    if ((globalThis as Record<string, unknown>).__switchIntentFailReplace) {
      throw new Error('fsync_failed');
    }
  },
};

const shim = new Map([
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__switchIntentFsHooks' })],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }'],
  ['../../../common/diagnostics/ReaderPublicFixtureScope', 'export function readerHostFilesDirectory(path) { return path; }'],
  ['../../../app/BookRequestScheduler', 'export class BookRequestNotDispatchedError extends Error {} export async function runBookSourceWorkers() {}'],
  ['../../manga/application/MangaAdmissionGateway', 'export class MangaAdmissionGateway {}'],
  ['../../manga/application/MangaSourceSwitchGateway', 'export class MangaSwitchOperations {}'],
  ['../../reading/application/ReadingPositionGateway', `export class ReadingPositionGateway {
    async runSerial(work) { return await work(); }
    async read() { return { kind: 'missing' }; }
  }`],
  ['../../reading/application/ReadingSessionGateway', 'export {};'],
  ['../../../common/reading/RemoteContentAdmission', 'export function remoteReadingFailureKindOf() { return "unknown"; }'],
]);

const hooks = registerStrictHarmonyHooks({ specifiers: shim });

const { SourceSwitchIntentStore, SourceSwitchIntentRecoveryError } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchIntentStore.ts');
const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
const { SourceSwitchGateway } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchGateway.ts');
hooks.deregister();

function observeSwitch(effect: SourceSwitchLease['effect'] = () => {}) {
  let listener: SourceSwitchLease['changed'] | undefined;
  let latest: SourceSwitchSnapshot | undefined;
  const lease: SourceSwitchLease = {
    isCurrent: () => true,
    changed(snapshot) {
      latest = snapshot;
      listener?.(snapshot);
    },
    effect,
  };
  function afterChange(action: () => void, matches: (snapshot: SourceSwitchSnapshot) => boolean, label: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return new Promise<SourceSwitchSnapshot>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}. Last switch state: ${JSON.stringify(latest)}`)), 5000);
      listener = (snapshot) => { if (matches(snapshot)) resolve(snapshot); };
      action();
    }).finally(() => {
      clearTimeout(timer);
      listener = undefined;
    });
  }
  return { lease, afterChange };
}

function cachedCandidates(snapshot: SourceSwitchSnapshot): boolean {
  return snapshot.state.kind === 'candidates' && snapshot.state.allowCachedLatency === true;
}

async function createSwitchCli(t: TestContext, prefix: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const cli = await createRealCoreCliRuntime({ dataDirectory: directory }).catch(async (error: unknown) => {
    await rm(directory, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    await rm(directory, { recursive: true, force: true });
  });
  return cli;
}

async function writeFirstTargetPosition(
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>,
  target: { sourceId: string; bookId: string },
  chapterIndex: number,
  transactionId: string,
) {
  const { data } = await cli.request('reading.progress.update', {
    sourceId: target.sourceId,
    bookId: target.bookId,
    chapterIndex,
    chapterOffset: 0,
    chapterProgress: 0,
    locationRevision: 'canonical-target-position',
    transactionId,
  });
  assert.equal(data['transactionId'], transactionId);
  assert.equal(data['sourceSwitchFinalized'], true);
}

function makeCommitParams(bookId: string) {
  return {
    from: { sourceId: 'old-src', bookId: 'old-book' },
    target: { sourceId: 'new-src', bookId, title: 'Novel' },
    newToc: [{ chapterId: 'ch-0', chapterTitle: 'Chapter 1', chapterUrl: 'https://new.example/ch1', order: 0 }],
    currentChapterIndex: 0,
    currentChapterTitle: 'Chapter 1',
    updatedAt: 1,
  };
}

test('SourceSwitchIntentStore isolates cache by path() and aborts undispatched intents safely', async () => {
  const dirA = await mkdtemp(join(tmpdir(), 'reader-switch-a-'));
  const dirB = await mkdtemp(join(tmpdir(), 'reader-switch-b-'));
  const runtimeA = { __current: true, getUIAbilityContext: () => ({ filesDir: dirA }) };
  const runtimeB = { __current: true, getUIAbilityContext: () => ({ filesDir: dirB }) };
  const gateway = { queryTransaction: async () => ({ transaction: undefined, head: { sequence: 0 } }) };
  const storeA = new SourceSwitchIntentStore(runtimeA as never, gateway as never);
  const storeB = new SourceSwitchIntentStore(runtimeB as never, gateway as never);

  try {
    const intentA = await storeA.accept(makeCommitParams('book-a') as never, () => true);
    const intentB = await storeB.accept(makeCommitParams('book-b') as never, () => true);
    assert.equal((await storeA.load())?.params.target.bookId, 'book-a');
    assert.equal((await storeB.load())?.params.target.bookId, 'book-b');

    (globalThis as Record<string, unknown>).__switchIntentFailReplace = true;
    await assert.rejects(() => storeA.abortUndispatched(intentA), (err: unknown) =>
      err instanceof SourceSwitchIntentRecoveryError && err.kind === 'pending');

    (globalThis as Record<string, unknown>).__switchIntentFailReplace = false;
    await storeA.abortUndispatched(intentA);
    assert.equal(await storeA.load(), undefined);
    assert.equal((await storeB.load())?.operationId, intentB.operationId);

    await storeB.abortUndispatched(intentB);
  } finally {
    (globalThis as Record<string, unknown>).__switchIntentFailReplace = false;
    await rm(dirA, { recursive: true, force: true });
    await rm(dirB, { recursive: true, force: true });
  }
});

test('SourceSwitchHost aborts undispatched intent cleanly, retains unknown intent, and guards settleRetired by scopeId', { timeout: 10000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-switch-host-'));
  const runtime = {
    __current: true,
    getUIAbilityContext: () => ({ filesDir: dir }),
    bookAcquisitions: () => ({ subscribe: () => () => {} }),
  };
  const host = new SourceSwitchHost(runtime as never) as unknown as {
    gateway: Record<string, unknown>;
    intents: { load: () => Promise<unknown>; abortUndispatched: (intent: unknown) => Promise<void> };
    fixedIntent: unknown;
    open: (ctx: unknown, lease: SourceSwitchLease) => boolean;
    pick: (cand: unknown, scopeId: number) => Promise<void>;
    current: () => SourceSwitchSnapshot;
    retire: () => void;
  };

  let abortCount = 0;
  const origAbort = host.intents.abortUndispatched.bind(host.intents);
  host.intents.abortUndispatched = async (intent: unknown) => {
    abortCount += 1;
    return origAbort(intent);
  };

  const cand = {
    sourceId: 'new-src', sourceName: 'New Source', bookUrl: 'book-new', bookName: 'Novel',
    author: 'Author', latestChapterTitle: 'Ch 2', latencyMs: 10, sourceVersion: '1',
  };
  const makeContext = () => ({
    query: { sourceId: 'old-src', bookId: 'old-book', bookName: 'Novel', author: 'Author', currentChapterIndex: 0, currentChapterTitle: 'Ch 1' },
    inBookshelf: true,
    toc: [{ chapterIndex: 0, chapterTitle: 'Ch 1' }],
    knownCandidates: [cand],
  });
  const view = observeSwitch();
  const openPicker = () => view.afterChange(
    () => assert.equal(host.open(makeContext(), view.lease), true), cachedCandidates, 'cached candidates',
  );

  try {
    host.gateway.listPendingSwitches = async () => [];
    host.gateway.startSweep = async () => {};
    host.gateway.loadCachedCandidates = async () => [cand];
    host.gateway.refreshCandidates = async () => ({ kind: 'sources', candidates: [cand] });
    host.gateway.admitsCandidate = () => true;
    host.gateway.resolveProbeQueryIdentity = async (q: unknown) => q;
    host.gateway.fetchTargetToc = async () => ({
      sourceId: 'new-src',
      bookId: 'book-new',
      bookName: 'Novel',
      readingSession: { identity: { sourceId: 'new-src', bookId: 'book-new' }, contentKind: 'text', toc: [] },
      entries: [{ index: 0, title: 'Ch 1', url: 'https://new/1' }],
    });
    host.gateway.assertAcquiredBook = () => {};
    host.gateway.loadShelfBook = async () => undefined;
    host.gateway.loadProgress = async () => undefined;
    host.gateway.queryTransaction = async () => ({ transaction: undefined, head: { sequence: 0 } });
    host.gateway.loadAnchor = async () => undefined;
    // Inject a transport failure before the dispatch callback can run.
    host.gateway.commitSwitch = async (_params: unknown, _admitted: unknown, _evidence: unknown) => {
      throw new Error('pre_dispatch_rejected');
    };

    await openPicker();
    const scope1 = host.current().scopeId;
    await host.pick(cand, scope1);
    assert.equal(abortCount, 1);
    assert.equal(host.fixedIntent, undefined);
    assert.equal(await host.intents.load(), undefined);

    // Case 2: dispatch happens (evidence.dispatched()) before failure -> confirmation === 'unknown', must NOT abort
    host.gateway.commitSwitch = async (_params: unknown, _admitted: unknown, evidence: { dispatched: () => void }) => {
      evidence.dispatched();
      throw new Error('lost_ack');
    };
    host.retire();
    await openPicker();
    const scope2 = host.current().scopeId;
    await host.pick(cand, scope2);
    assert.equal(abortCount, 1);
    assert.notEqual(host.fixedIntent, undefined);

    // Case 3: scopeId mismatch in settleRetired leaves newer scope intact
    // Clean up Case 2's undispatched intent on disk before opening a fresh scope
    await origAbort(host.fixedIntent);
    host.fixedIntent = undefined;
    (host as unknown as { snapshot: { write?: unknown } }).snapshot.write = undefined;
    host.retire();
    await openPicker();
    const scopeA = host.current().scopeId;
    const qualificationStarted = Promise.withResolvers<void>();
    const releaseQuery = Promise.withResolvers<ReturnType<typeof makeContext>['query']>();
    host.gateway.resolveProbeQueryIdentity = () => {
      qualificationStarted.resolve();
      return releaseQuery.promise;
    };
    const inflightPick = host.pick(cand, scopeA);
    await qualificationStarted.promise;
    host.gateway.resolveProbeQueryIdentity = async (q: unknown) => q;
    // Open a brand new scope before the in-flight qualification resolves
    host.retire();
    assert.equal(host.open(makeContext(), view.lease), true);
    const scopeB = host.current().scopeId;
    assert.notEqual(scopeA, scopeB);
    assert.equal(host.current().visible, true);
    releaseQuery.resolve(makeContext().query);
    await inflightPick;
    assert.equal(host.current().scopeId, scopeB);
    assert.equal(host.current().visible, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a book B picker cannot read, replay or navigate a durable switch from book A', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-foreign-switch-'));
  try {
    let queries = 0;
    const effects: unknown[] = [];
    const runtime = { __current: true, getUIAbilityContext: () => ({ filesDir: dir }),
      bookAcquisitions: () => ({ subscribe: () => () => undefined }) };
    const disk = new SourceSwitchIntentStore(runtime as never, {
      queryTransaction: async () => ({ head: undefined, transaction: undefined })
    } as never);
    const original = await disk.accept(makeCommitParams('old-target') as never, () => true);
    const host = new SourceSwitchHost(runtime as never);
    const boundary = (host as unknown as { gateway: Record<string, unknown> }).gateway;
    Object.assign(boundary, { queryTransaction: async () => { queries++; return {}; },
      listPendingSwitches: async () => [], resolveProbeQueryIdentity: async (q: unknown) => q,
      loadCachedCandidates: async () => [], refreshCandidates: async () => ({ kind: 'sources', candidates: [] }) });
    const context = { query: { sourceId: 'old-src', bookId: 'unrelated', bookName: 'B', author: '', currentChapterIndex: 0, currentChapterTitle: '' },
      inBookshelf: true, toc: [], knownCandidates: [] };
    const view = observeSwitch(e => effects.push(e));
    const empty = (snapshot: SourceSwitchSnapshot) => snapshot.state.kind === 'empty';
    await view.afterChange(() => assert.equal(host.open(context as never, view.lease), true), empty, 'book B initial discovery');
    await view.afterChange(() => host.retry(host.current().scopeId), empty, 'book B retry');
    assert.equal(queries, 0);
    assert.deepEqual(effects, []);
    assert.equal((await disk.load())?.operationId, original.operationId);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('SourceSwitchHost.close succeeds after recoverIntent clears a finalized intent whose target is absent from shelf', async (t) => {
  const cli = await createSwitchCli(t, 'reader-finalized-close-');
  const runtime = { ...cli, __current: true };
  const store = new SourceSwitchIntentStore(runtime as never, new SourceSwitchGateway(runtime as never));
  const params = makeCommitParams('missing-target');
  await cli.request('bookshelf.add', { ...params.from, title: 'Novel', author: '' });
  const intent = await store.accept(params as never, () => true);
  assert.equal((await cli.request('source.switch.commit', intent.params as unknown as JsonObject)).data['transactionId'], intent.operationId);
  await writeFirstTargetPosition(cli, params.target, 0, intent.operationId);
  assert.equal((await cli.request('bookshelf.remove', { sourceId: params.target.sourceId, bookId: params.target.bookId })).data['removed'], true);

  const host = new SourceSwitchHost(runtime as never);
  let closedEffects = 0;
  const view = observeSwitch(e => { if (e.kind === 'closed') closedEffects += 1; });
  const context = {
    query: { ...params.from, bookName: 'Novel', author: '', currentChapterIndex: 0, currentChapterTitle: '' },
    inBookshelf: true, toc: [], knownCandidates: [],
  };
  const snap = await view.afterChange(
    () => assert.equal(host.open(context as never, view.lease), true),
    snapshot => snapshot.state.kind === 'failure', 'finalized switch with missing shelf target',
  );
  assert.equal(snap.visible, true);
  assert.equal(snap.state.kind, 'failure');
  assert.equal(snap.state.transactionId, undefined);
  assert.equal(snap.write?.confirmation, 'confirmed');
  assert.equal(await store.load(), undefined);
  assert.equal(host.close(snap.scopeId), true);
  assert.equal(host.current().visible, false);
  assert.equal(closedEffects, 1);
});

test('R38: rolled-back, undispatched, or activation-mismatched foreign switch settles without navigating book B or blocking book B commit', async (t) => {
  const cli = await createSwitchCli(t, 'reader-r38-settle-');
  const identity = await cli.readLibraryBackupIdentity();
  assert.ok(identity);
  let activeIdentity: typeof identity | undefined = identity;
  const committed: unknown[] = [];
  const effects: Parameters<SourceSwitchLease['effect']>[0][] = [];
  const rpcs: string[] = [];
  await importDownloadSource(cli, 'src-b');
  const { data: registry } = await cli.request('source.list', {});
  const imported = (registry['sources'] as JsonObject[]).find(source => source['sourceId'] === 'src-b');
  const sourceVersion = imported?.['sourceVersion'];
  assert.equal(typeof sourceVersion, 'string');
  const candB = {
    sourceId: 'src-b', sourceName: 'Plain Text Source', category: 'novel' as const, bookUrl: 'book-b-target', bookName: 'Book B',
    author: 'Author B', latestChapterTitle: 'Ch 1', latencyMs: 10, sourceVersion,
  };
  const contextB = {
    query: { sourceId: 'old-src', bookId: 'book-b', bookName: 'Book B', author: 'Author B', currentChapterIndex: 0, currentChapterTitle: '' },
    inBookshelf: true, toc: [{ chapterIndex: 0, chapterTitle: 'Ch 1' }], knownCandidates: [candB],
  };
  const fromA = makeCommitParams('book-a-target').from;
  await cli.request('bookshelf.add', { ...fromA, title: 'Novel', author: '' });
  await cli.request('bookshelf.add', { sourceId: contextB.query.sourceId, bookId: contextB.query.bookId, title: 'Book B', author: 'Author B' });

  const runtime = {
    ...cli,
    __current: true,
    readLibraryBackupIdentity: async () => activeIdentity,
    bookAcquisitions: () => ({
      subscribe: () => () => undefined,
      sourceRegistryRevision: () => 1,
      acquireBook: async () => ({
        identity: { sourceId: candB.sourceId, bookId: candB.bookUrl },
        contentKind: 'text',
        book: { title: candB.bookName, author: candB.author },
        tocUrl: 'https://b.example/toc',
        continuationVariables: [],
        entries: [{ index: 0, title: 'Ch 1', url: 'https://b.example/1', variables: [] }],
      }),
    }),
    async request(method: string, params: JsonObject, options?: { onDispatch?: () => void }) {
      rpcs.push(method);
      const result = await cli.request(method, params, options);
      if (method === 'source.switch.commit') {
        committed.push(result.data);
        // Deliver the commit ACK after a canonical reader write finalized the transaction.
        const transactionId = result.data['transactionId'];
        assert.ok(typeof transactionId === 'string');
        await writeFirstTargetPosition(cli, { sourceId: candB.sourceId, bookId: candB.bookUrl }, 0, transactionId);
      }
      return result;
    },
  };
  const store = new SourceSwitchIntentStore(runtime as never, new SourceSwitchGateway(runtime as never));

  async function pickBookB(host: InstanceType<typeof SourceSwitchHost>) {
    t.after(() => host.retire());
    const view = observeSwitch(e => effects.push(e));
    const snap = await view.afterChange(
      () => assert.equal(host.open(contextB as never, view.lease), true), cachedCandidates, 'book B cached candidates',
    );
    assert.equal(snap.state.kind, 'candidates');
    const candidate = snap.state.candidates[0];
    assert.ok(candidate);
    return () => host.pick(candidate, host.current().scopeId);
  }

  // A real rolled-back Book A receipt allows B to commit without navigating to A.
  const intentA1 = await store.accept(makeCommitParams('book-a-target') as never, () => true);
  assert.equal(intentA1.libraryId, identity.libraryId);
  assert.equal(intentA1.writerInstanceId, identity.writerInstanceId);
  assert.equal((await cli.request('source.switch.commit', intentA1.params as unknown as JsonObject)).data['transactionId'], intentA1.operationId);
  assert.equal((await cli.request('source.switch.rollback', { transactionId: intentA1.operationId })).data['phase'], 'rolledBack');
  const host = new SourceSwitchHost(runtime as never);
  const pickAfterRollback = await pickBookB(host);
  assert.deepEqual(effects, []);
  await pickAfterRollback();
  assert.equal(committed.length, 1, `unexpected pick state: ${JSON.stringify(host.current())} rpcs=${JSON.stringify(rpcs)}`);
  assert.equal(effects.some(e => e.kind === 'rollbackReady'), false);
  assert.equal(effects.some(e => e.kind === 'targetReady' && e.book.bookId === candB.bookUrl), true);
  assert.equal(await store.load(), undefined);

  // Make B eligible to switch again before testing the independent missing-receipt gate.
  assert.equal((await cli.request('bookshelf.remove', { sourceId: candB.sourceId, bookId: candB.bookUrl })).data['removed'], true);
  await cli.request('bookshelf.add', { sourceId: contextB.query.sourceId, bookId: contextB.query.bookId, title: 'Book B', author: 'Author B' });
  // The same active library has no receipt for A2, so B must not write over it.
  const intentA2 = await store.accept(makeCommitParams('book-a-undispatched') as never, () => true);
  assert.equal(await store.settleTerminalInBackground(() => true), 'pending');
  assert.equal((await store.load())?.operationId, intentA2.operationId, 'pending Book A intent must be preserved when tx === undefined');
  const pickWithPendingA = await pickBookB(new SourceSwitchHost(runtime as never));
  await pickWithPendingA();
  assert.equal(committed.length, 1, 'Book B must remain blocked while Book A pending intent lacks terminal settlement');
  assert.equal(rpcs.filter(method => method === 'source.switch.commit').length, 1);
  assert.equal((await store.load())?.operationId, intentA2.operationId);
  await store.abortUndispatched(intentA2);

  // The platform activation boundary can become unavailable or change writer.
  const restoreIntent = await store.accept(makeCommitParams('restore-target') as never, () => true);
  assert.equal(restoreIntent.libraryId, identity.libraryId);
  assert.equal(restoreIntent.writerInstanceId, identity.writerInstanceId);
  activeIdentity = undefined;
  const queriesBeforeUnavailable = rpcs.length;
  assert.equal(await store.settleTerminalInBackground(() => true), 'pending');
  assert.equal(rpcs.length, queriesBeforeUnavailable, 'unverified activation must fail closed without touching Core or quarantining');

  activeIdentity = { ...identity, writerInstanceId: 'replacement-writer' };
  const queriesBeforeMismatch = rpcs.length;
  assert.equal(await store.settleTerminalInBackground(() => true), 'libraryMismatch');
  assert.equal(rpcs.length, queriesBeforeMismatch);
  assert.equal(await store.load(), undefined);

  // H17: the activation hook clears all warm Host state.
  const host3 = SourceSwitchHost.forRuntime(runtime as never);
  assert.equal(host3.open(contextB as never, observeSwitch().lease), true);
  SourceSwitchHost.resetAllWarmRecoveryState();
  const cleanSnap = host3.current();
  assert.equal(cleanSnap.visible, false);
  assert.equal(cleanSnap.pending, undefined);
  assert.equal(cleanSnap.write, undefined);
  assert.equal(cleanSnap.failureMessage, '');
  assert.equal(cleanSnap.rollbackInFlight, false);
  assert.deepEqual(cleanSnap.state, { kind: 'discovering' });
});
