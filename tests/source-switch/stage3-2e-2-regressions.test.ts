import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { importDownloadSource } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { BookRequestNotDispatchedError } from '../../entry/src/main/ets/common/BookRequestTypes.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { SourceSwitchContext, SourceSwitchEffect, SourceSwitchLease, SourceSwitchSnapshot } from '../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts';
import type { MangaSwitchProposal } from '../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true, specifiers: new Map([
  ['@ohos.file.fs', createStrictHarmonyFsStub()],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }'],
  ['../../manga/application/MangaAdmissionGateway', 'export class MangaAdmissionGateway {}'],
  ['../../reading/application/ReadingSessionGateway', 'export {};'],
]) });

const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
const { MangaSwitchOperations, MangaSwitchRecoveryError, MANGA_SWITCH_RECEIPT_CAPABILITY } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { SourceRecoveryPresentation } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceRecoveryPresentation.ets');
const { ReaderDirectoryJourney } =
  await import('../../entry/src/main/ets/app/composition/ReaderDirectoryJourney.ets');
const { ReaderNavigation } =
  await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const { registerRuntimeRequestPort } =
  await import('../../entry/src/main/ets/app/ReaderRuntimePort.ts');
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

const INTENT_FILE = 'reader-manga-source-switch-intent-v1.json';
const VALID_FINGERPRINT = 'a'.repeat(64);

function makeMangaProposal(): MangaSwitchProposal {
  return {
    fromSourceId: 'manga-src-old',
    fromBookId: 'manga-book-old',
    expectedFrom: { epoch: 1, revision: 2 },
    expectedTarget: { epoch: 1, revision: 0 },
    firstImage: {
      chapter: { sourceId: 'manga-src-new', bookId: 'manga-book-new', chapterId: 'ch-1' },
      chapterIndex: 0,
      manifestVersion: 'mv-1',
      sourceRuleVersion: 'sv-1',
      decodeRevision: 'dr-1',
      pageId: 'page-1',
      resourceRef: 'https://img.example/1.jpg',
      imageRevision: 'ir-1',
      width: 800,
      height: 1200,
    },
    targetPageOrdinal: 0,
    chapterTitle: '第1话',
    mapping: 'approximate',
  };
}

function makeMangaReceipt(params: JsonObject) {
  const firstImage = params['firstImage'] as JsonObject;
  const expectedTarget = params['expectedTarget'] as { epoch: number; revision: number };
  return {
    mapping: 'approximate',
    binding: {
      operationId: params['operationId'] as string,
      sequence: params['sequence'] as number,
      payloadFingerprint: VALID_FINGERPRINT,
    },
    progress: {
      token: { epoch: expectedTarget.epoch, revision: expectedTarget.revision + 1 },
      location: {
        kind: 'manga',
        chapter: firstImage['chapter'],
        manifestVersion: firstImage['manifestVersion'],
        pageId: firstImage['pageId'],
        pageOrdinalFallback: 0,
        x: 0,
        y: 0,
        progressRevision: expectedTarget.revision + 1,
      },
    },
  };
}

function makeMangaRuntime(
  filesDir: string,
  handler: (method: string, params: JsonObject, options?: BookRequestOptions) => Promise<{ data: JsonObject }>,
) {
  const runtime = {
    __current: true,
    start: async () => undefined,
    supportsCoreCapability: (cap: string) => cap === MANGA_SWITCH_RECEIPT_CAPABILITY,
    getUIAbilityContext: () => ({ filesDir }),
    readLibraryBackupIdentity: async () => ({ libraryId: 'lib-1', writerInstanceId: 'writer-1' }),
    isLibraryReplacementInProgress: () => false,
    currentLibraryActivationChecker: () => () => true,
    request: handler,
  };
  registerRuntimeRequestPort(() => runtime as never, candidate => Boolean((candidate as { __current?: boolean }).__current));
  return runtime;
}

function makeSwitchCoreError(code: string, message: string, details?: JsonObject) {
  return new ReaderCoreRequestError({
    type: 'response',
    id: 'err-1',
    ok: false,
    error: { code, message, details },
  });
}

async function createSwitchFixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'reader-2e2-switch-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory: directory }).catch(async (error: unknown) => {
    await rm(directory, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    await rm(directory, { recursive: true, force: true });
  });
  const origin = { sourceId: 'origin', bookId: 'old-book' };
  const target = { sourceId: 'switch-target', bookId: 'https://new.example/book' };
  const title = 'Novel';
  const author = 'Author';
  await importDownloadSource(cli, target.sourceId);
  await cli.request('bookshelf.add', { ...origin, title, author });
  const registry = await cli.request('source.list', {});
  const source = (registry.data['sources'] as JsonObject[]).find(row => row['sourceId'] === target.sourceId);
  const sourceVersion = source?.['sourceVersion'] as string;
  assert.equal(typeof sourceVersion, 'string');

  const candidate = {
    ...target,
    sourceName: 'Target',
    category: 'novel' as const,
    bookUrl: target.bookId,
    bookName: title,
    author,
    latestChapterTitle: 'Chapter 1',
    latencyMs: 10,
    sourceVersion,
  };
  const context: SourceSwitchContext = {
    query: { ...origin, bookName: title, author, currentChapterIndex: 0, currentChapterTitle: 'Chapter 1' },
    inBookshelf: true,
    toc: [{ chapterIndex: 0, chapterTitle: 'Chapter 1' }],
    knownCandidates: [candidate],
  };

  const requests: { method: string; params: JsonObject }[] = [];
  let dispatch = (method: string, params: JsonObject, options?: BookRequestOptions) => cli.request(method, params, options);
  const runtime = {
    __current: true,
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    trackLibraryOperation<T>(task: Promise<T>): Promise<T> { return task; },
    getUIAbilityContext: () => cli.getUIAbilityContext(),
    bookAcquisitions: () => ({
      subscribe: () => () => undefined,
      sourceRegistryRevision: () => 1,
      acquireBook: async (seed: { sourceId: string; bookId: string; title: string; author: string }) => ({
        identity: { sourceId: seed.sourceId, bookId: seed.bookId },
        contentKind: 'text',
        book: { title: seed.title, author: seed.author },
        tocUrl: 'https://new.example/toc',
        continuationVariables: [],
        entries: [{ index: 0, title: 'Chapter 1', url: 'https://new.example/ch1', variables: [] }],
      }),
    }),
    request(method: string, params: JsonObject, options?: BookRequestOptions) {
      requests.push({ method, params: structuredClone(params) });
      return dispatch(method, params, options);
    },
  };
  const host = SourceSwitchHost.forRuntime(runtime as never);
  t.after(() => { runtime.__current = false; host.retire(); });

  let listener: ((snapshot: SourceSwitchSnapshot) => void) | undefined;
  let latest: SourceSwitchSnapshot | undefined;
  const lease: SourceSwitchLease = {
    isCurrent: () => Boolean(runtime.__current),
    changed(snapshot) { latest = snapshot; listener?.(snapshot); },
    effect() {},
  };
  const afterChange = (action: () => void, matches: (s: SourceSwitchSnapshot) => boolean, label: string) =>
    new Promise<SourceSwitchSnapshot>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}. Last: ${JSON.stringify(latest)}`)), 5000);
      listener = (snapshot) => {
        if (matches(snapshot)) {
          clearTimeout(timer);
          listener = undefined;
          resolve(snapshot);
        }
      };
      action();
    });

  return {
    cli, host, runtime, context, origin, target, candidate, lease, requests, afterChange,
    intercept(fn: typeof dispatch) { dispatch = fn; },
    calls(method: string) { return requests.filter(r => r.method === method).map(r => r.params); },
  };
}

test('2E-2 ① D2-1.1: rollbackInFlight is cleared by its own owner even after scopeId changes on rebind', async t => {
  const f = await createSwitchFixture(t);
  const committed = await f.cli.request('source.switch.commit', {
    from: f.origin,
    target: { ...f.target, title: 'Novel', author: 'Author' },
    newToc: [{ chapterId: '1', chapterTitle: 'Chapter 1', chapterUrl: 'https://new.example/ch1', order: 0 }],
    currentChapterTitle: 'Chapter 1',
    currentChapterIndex: 0,
    updatedAt: 1000,
  });
  const transactionId = committed.data['transactionId'] as string;
  assert.ok(transactionId);

  const queryStarted = Promise.withResolvers<void>();
  const releaseQuery = Promise.withResolvers<void>();
  f.intercept(async (method, params, options) => {
    if (method === 'source.switch.rollback') {
      options?.onDispatch?.();
      throw new Error('rollback transport lost after dispatch');
    }
    if (method === 'source.switch.transaction.query') {
      queryStarted.resolve();
      await releaseQuery.promise;
      return f.cli.request(method, params, options);
    }
    return f.cli.request(method, params, options);
  });

  const targetContext: SourceSwitchContext = {
    ...f.context,
    query: { ...f.target, bookName: 'Novel', author: 'Author', currentChapterIndex: 0, currentChapterTitle: 'Chapter 1' },
  };
  assert.equal(await f.host.resolveTransaction(f.target, () => true), transactionId);
  assert.equal(f.host.bindReader(targetContext, f.lease), true);
  const originalScope = f.host.current().scopeId;

  const rollbackTask = f.host.rollbackReaderTarget(f.target, transactionId, originalScope);
  await queryStarted.promise;
  assert.equal(f.host.current().rollbackInFlight, true);
  // Close the failure sheet so bindReader can run while reconcileRollback is awaiting queryTransaction.
  assert.equal(f.host.close(originalScope), true);
  assert.equal(f.host.bindReader(targetContext, f.lease), true);
  assert.notEqual(f.host.current().scopeId, originalScope);

  releaseQuery.resolve();
  await rollbackTask;

  assert.equal(f.host.current().rollbackInFlight, false,
    'owning rollback must clear rollbackInFlight even after scopeId changed during rebind');
  assert.equal(f.host.open(f.context, f.lease), true,
    'host must not stay wedged after owning rollback finishes across a rebind');
});

test('2E-2 ① D2-1.1 (P1): re-entrant executeRollback does not advance generation or invalidate active rollback', async t => {
  const f = await createSwitchFixture(t);
  const committed = await f.cli.request('source.switch.commit', {
    from: f.origin,
    target: { ...f.target, title: 'Novel', author: 'Author' },
    newToc: [{ chapterId: '1', chapterTitle: 'Chapter 1', chapterUrl: 'https://new.example/ch1', order: 0 }],
    currentChapterTitle: 'Chapter 1',
    currentChapterIndex: 0,
    updatedAt: 1000,
  });
  const transactionId = committed.data['transactionId'] as string;
  const rollbackStarted = Promise.withResolvers<void>();
  const releaseRollback = Promise.withResolvers<void>();
  const effects: SourceSwitchEffect[] = [];
  let canDispatchDuringRelease: boolean | undefined;
  const lease: SourceSwitchLease = {
    isCurrent: () => Boolean(f.runtime.__current),
    changed: () => {},
    effect: (effect) => { effects.push(effect); },
  };
  f.intercept(async (method, params, options) => {
    if (method === 'source.switch.rollback') {
      rollbackStarted.resolve();
      await releaseRollback.promise;
      canDispatchDuringRelease = options?.canDispatch?.();
    }
    return f.cli.request(method, params, options);
  });

  const targetContext: SourceSwitchContext = {
    ...f.context,
    query: { ...f.target, bookName: 'Novel', author: 'Author', currentChapterIndex: 0, currentChapterTitle: 'Chapter 1' },
  };
  assert.equal(await f.host.resolveTransaction(f.target, () => true), transactionId);
  assert.equal(f.host.bindReader(targetContext, lease), true);
  const hostInternal = f.host as unknown as {
    generation: number;
    executeRollback: (id: string, target?: { sourceId: string; bookId: string }) => Promise<void>;
  };
  const firstRollback = hostInternal.executeRollback(transactionId, f.target);
  await rollbackStarted.promise;
  const activeGeneration = hostInternal.generation;
  // Re-entrant call must return before incrementing generation.
  await hostInternal.executeRollback(transactionId, f.target);
  assert.equal(hostInternal.generation, activeGeneration, 're-entrant executeRollback must not increment generation');
  releaseRollback.resolve();
  await firstRollback;
  assert.equal(canDispatchDuringRelease, true, 'active rollback admitted() must remain true');
  assert.equal(effects.some(e => e.kind === 'rollbackReady'), true, 'active rollback must deliver rollbackReady');
  assert.equal(f.host.current().rollbackInFlight, false);
});

test('2E-2 ① D2-1.2: pick closed before dispatch releases local intent; closed after dispatch retains exact query', async t => {
  const f = await createSwitchFixture(t);
  let beforeDispatch = Promise.withResolvers<void>();
  let release = Promise.withResolvers<void>();

  // Case A: close BEFORE dispatch -> undispatched, local command released, reopen discovers cleanly.
  f.intercept(async (method, params, options) => {
    if (method === 'source.switch.commit') {
      beforeDispatch.resolve();
      await release.promise;
      if (options?.canDispatch?.() === false) {
        throw new BookRequestNotDispatchedError('closed before dispatch');
      }
    }
    return f.cli.request(method, params, options);
  });

  const openedA = await f.afterChange(
    () => assert.equal(f.host.open(f.context, f.lease), true),
    s => s.state.kind === 'candidates' && s.state.allowCachedLatency === true,
    'candidates A',
  );
  const pickA = f.host.pick(f.candidate, openedA.scopeId);
  await beforeDispatch.promise;
  assert.equal(f.host.close(openedA.scopeId), true);
  release.resolve();
  await pickA;
  assert.equal(f.host.current().pendingCommand, false);

  const reopenedA = await f.afterChange(
    () => assert.equal(f.host.open(f.context, f.lease), true),
    s => s.visible && s.state.kind === 'candidates',
    'reopen after undispatched close',
  );
  assert.equal(reopenedA.state.kind, 'candidates');

  // Case B: close AFTER dispatch with lost response -> retains original operationId & payload for exact query.
  beforeDispatch = Promise.withResolvers<void>();
  release = Promise.withResolvers<void>();
  let dropOnce = true;
  f.intercept(async (method, params, options) => {
    if (method === 'source.switch.commit' && dropOnce) {
      dropOnce = false;
      options?.onDispatch?.();
      beforeDispatch.resolve();
      await release.promise;
      throw new Error('transport dropped after dispatch');
    }
    return f.cli.request(method, params, options);
  });

  const pickB = f.host.pick(f.candidate, reopenedA.scopeId);
  await beforeDispatch.promise;
  assert.equal(f.host.close(reopenedA.scopeId), true);
  release.resolve();
  await pickB;
  assert.equal(f.host.current().pendingCommand, true);

  const commitsB = f.calls('source.switch.commit');
  const lastCommit = commitsB.at(-1)!;
  const reopenedB = await f.afterChange(
    () => assert.equal(f.host.open(f.context, f.lease), true),
    s => s.visible && s.state.kind === 'failure',
    'reopen after post-dispatch drop',
  );
  assert.equal(reopenedB.write?.confirmation, 'unknown');
  assert.equal(reopenedB.write?.transactionId, lastCommit['operationId']);
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1), {
    operationId: lastCommit['operationId'],
    expected: lastCommit,
  });
});

test('2E-2 ② D2-1.3 (1/6): pre-dispatch persistence failure aborts with zero Core write', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-fail-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Make the intent path a directory or unreadable file? Putting a directory at INTENT_FILE forces atomic snapshot/load failure.
  // Better: corrupt/unreadable parent or read-only directory via nonexistent filesDir parent?
  // Note replaceReaderAtomicSnapshot writes a temp file in `dir`, so chmod 0o555 on dir causes failure if non-root,
  // or making a pre-existing INTENT_FILE with invalid JSON causes load() to fail before dispatch.
  const intentPath = join(dir, INTENT_FILE);
  await writeFile(intentPath, '{not-valid-json', 'utf8');

  const commits: JsonObject[] = [];
  const runtime = makeMangaRuntime(dir, async (method, params) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      commits.push(params);
      return { data: makeMangaReceipt(params) };
    }
    throw new Error(`unexpected ${method}`);
  });
  const ops = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops.commit(makeMangaProposal(), () => true));
  assert.equal(commits.length, 0, 'pre-dispatch persistence failure must send ZERO commit.v2 writes');
});

test('2E-2 ② D2-1.3 (2/6): intent is persisted BEFORE handing commit.v2 to transport (crash at handoff recoverable)', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-handoff-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  let persistedBeforeDispatch: string | undefined;
  let capturedOperationId = '';
  let capturedSequence = 0;

  const runtime1 = makeMangaRuntime(dir, async (method, params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      // Read the intent file AT the exact moment transport receives commit.v2!
      persistedBeforeDispatch = await readFile(intentPath, 'utf8').catch(() => undefined);
      capturedOperationId = params['operationId'] as string;
      capturedSequence = params['sequence'] as number;
      options?.onDispatch?.();
      throw new Error('simulated crash at handoff instant');
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops1 = new MangaSwitchOperations(runtime1 as never);
  await assert.rejects(() => ops1.commit(makeMangaProposal(), () => true), MangaSwitchRecoveryError);

  assert.ok(persistedBeforeDispatch, 'intent file MUST exist on disk BEFORE commit.v2 reaches transport');
  const saved = JSON.parse(persistedBeforeDispatch!) as Array<{ operationId: string; sequence: number; params: JsonObject }>;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].operationId, capturedOperationId);
  assert.equal(saved[0].sequence, capturedSequence);
  assert.equal(saved[0].params['fromBookId'], 'manga-book-old');

  // Fresh instance simulates restart after crash and recovers via exact query.
  const queried: JsonObject[] = [];
  const runtime2 = makeMangaRuntime(dir, async (method, params) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      queried.push(params);
      return { data: { head: { operationId: capturedOperationId, sequence: capturedSequence, payloadFingerprint: VALID_FINGERPRINT }, receipt: null } };
    }
    throw new Error(`unexpected ${method}`);
  });
  const ops2 = new MangaSwitchOperations(runtime2 as never);
  const items = await ops2.inspectMangaRecovery();
  assert.deepEqual(items, [{ operationId: capturedOperationId, fact: 'unknown' }]);
  assert.equal(queried.length, 1);
  assert.equal(queried[0]['operationId'], capturedOperationId);
});

test('2E-2 ② D2-1.3 (3/6): executed with dropped response retains intent and does NOT treat empty receipt as undispatched', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-drop-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  const commits: JsonObject[] = [];

  const runtime = makeMangaRuntime(dir, async (method, params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      commits.push(params);
      options?.onDispatch?.();
      throw new Error('dropped response after Core executed');
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops.commit(makeMangaProposal(), () => true), MangaSwitchRecoveryError);
  assert.equal(commits.length, 1, 'must NOT re-issue a second operationId on empty receipt');

  const onDisk = JSON.parse(await readFile(intentPath, 'utf8')) as Array<{ operationId: string }>;
  assert.equal(onDisk.length, 1);
  assert.equal(onDisk[0].operationId, commits[0]['operationId']);
});

test('2E-2 ② D2-1.3 (4/6): deterministic non-execution rejection cleans up saved intent', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-reject-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);

  const runtime = makeMangaRuntime(dir, async (method, _params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      options?.onDispatch?.();
      throw makeSwitchCoreError('INVALID_PARAMS', 'rejected', { nonExecution: true, domain: 'mangaSourceSwitch' });
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops.commit(makeMangaProposal(), () => true), BookRequestNotDispatchedError);
  const onDisk = JSON.parse(await readFile(intentPath, 'utf8')) as unknown[];
  assert.deepEqual(onDisk, [], 'deterministic non-execution rejection must clean up saved intent');
});

test('2E-2 ② D2-1.3 (5/6 & 6/6): exact query confirms receipt and restricted replay uses exact same operationId/sequence', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-replay-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  let committedParams: JsonObject | undefined;
  let coreReceipt: ReturnType<typeof makeMangaReceipt> | null = null;
  const replayCommits: JsonObject[] = [];
  let mode: 'drop' | 'replay-confirm' = 'drop';

  const runtime = makeMangaRuntime(dir, async (method, params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      if (coreReceipt !== null) {
        return { data: { head: coreReceipt.binding, receipt: coreReceipt } };
      }
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      if (mode === 'drop') {
        committedParams = params;
        options?.onDispatch?.();
        throw new Error('network lost');
      }
      replayCommits.push(params);
      coreReceipt = makeMangaReceipt(params);
      return { data: coreReceipt };
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops.commit(makeMangaProposal(), () => true), MangaSwitchRecoveryError);
  assert.ok(committedParams);
  const opId = committedParams!['operationId'] as string;
  const seq = committedParams!['sequence'] as number;

  // Replay with the exact same operationId, sequence, and payload.
  mode = 'replay-confirm';
  const result = await ops.retryMangaRecovery(opId);
  assert.deepEqual(result, { operationId: opId, fact: 'confirmed' });
  assert.equal(replayCommits.length, 1);
  assert.equal(replayCommits[0]['operationId'], opId);
  assert.equal(replayCommits[0]['sequence'], seq);
  assert.deepEqual(JSON.parse(await readFile(intentPath, 'utf8')), []);
});

test('2E-2 ③ D1-B7: clearImportRecovery clears only the matching target and never clears a different active target', () => {
  const recovery = new SourceRecoveryPresentation();
  const targetA = { current: () => true, present: () => {} };
  const targetB = { current: () => true, present: () => {} };

  recovery.registerImportRecovery(targetA);
  recovery.registerImportRecovery(targetB);

  // Stale target A clearing must NOT wipe active target B.
  (recovery as unknown as { clearImportRecovery: (t: unknown) => void }).clearImportRecovery(targetA);
  assert.equal(recovery.importRecovery, targetB, 'clearing stale targetA must NOT clear active targetB');

  // Matching target B clearing MUST wipe target B.
  (recovery as unknown as { clearImportRecovery: (t: unknown) => void }).clearImportRecovery(targetB);
  assert.equal(recovery.importRecovery, undefined);
});

test('2E-2 ④ NEW-NAV-2: unshelved ambiguous/unmatched preview intent survives deliver/bindReader until directory select or cancel', async () => {
  const targetEntries = [
    { index: 0, title: '序章', url: 'https://target.test/c/0', variables: [] },
    { index: 1, title: '番外', url: 'https://target.test/c/1', variables: [] },
    { index: 2, title: '番外', url: 'https://target.test/c/2', variables: [] },
  ];
  const candidate = {
    sourceId: 'target',
    sourceName: 'Target',
    bookUrl: 'https://target.test/book/1',
    bookName: 'Preview Novel',
    author: 'Alice',
    category: 'novel' as const,
    sourceVersion: 'v1',
  };
  const runtime = {
    __current: true,
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    supportsCoreCapability: () => false,
    bookAcquisitions: () => ({
      sourceRegistryRevision: () => 1,
      subscribe: () => () => {},
      async acquireBook(seed: { sourceId: string; bookId: string; title: string; author: string }) {
        return {
          identity: { sourceId: seed.sourceId, bookId: seed.bookId },
          contentKind: 'text',
          sourceVersion: 'v1',
          book: { title: seed.title, author: seed.author },
          tocUrl: 'https://target.test/toc',
          entries: targetEntries,
          variables: [],
        };
      },
    }),
    async request(method: string) {
      if (method === 'source.list') {
        return { data: { sources: [{ sourceId: 'target', name: 'Target', baseUrl: 'https://target.test', enabled: true, bookSourceType: 0, sourceVersion: 'v1' }] } };
      }
      if (method === 'bookshelf.get') return { data: { book: null } };
      if (method === 'search-book.list') return { data: { books: [] } };
      if (method === 'source.switch.pending.list') return { data: { pending: [] } };
      throw new Error(`unexpected ${method}`);
    },
  };

  const host = new SourceSwitchHost(runtime as never);
  const effects: SourceSwitchEffect[] = [];
  const lease: SourceSwitchLease = {
    isCurrent: () => true,
    changed: () => {},
    effect: (effect) => { effects.push(effect); },
  };
  const originCtx: SourceSwitchContext = {
    query: { sourceId: 'origin', bookId: 'https://origin.test/book/1', bookName: 'Preview Novel', author: 'Alice', contentKind: 'text', currentChapterIndex: 1, currentChapterTitle: '番外' },
    inBookshelf: false,
    toc: [{ chapterIndex: 1, chapterTitle: '番外' }],
    knownCandidates: [candidate],
  };
  assert.equal(host.open(originCtx, lease), true);
  await host.pick(candidate, host.current().scopeId);
  assert.equal(effects.some(e => e.kind === 'previewReady' && e.chapterMatch === 'ambiguous'), true);

  // Must survive deliver() returning (not cleared synchronously before directory opens).
  const hostAny = host as unknown as { peekPendingPreviewTarget?: (s: string, b: string) => unknown };
  assert.equal(typeof hostAny.peekPendingPreviewTarget, 'function', 'SourceSwitchHost must expose peekPendingPreviewTarget');
  assert.deepEqual(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), { kind: 'ambiguous' });

  // bindReader on the preview target must NOT advance scopeId prematurely when already bound.
  const targetCtx: SourceSwitchContext = {
    ...originCtx,
    query: { ...originCtx.query, sourceId: 'target', bookId: 'https://target.test/book/1' },
  };
  assert.equal(host.bindReader(targetCtx, lease), true);
  const boundScope = host.current().scopeId;
  assert.equal(host.bindReader(targetCtx, lease), true);
  assert.equal(host.current().scopeId, boundScope, 're-binding active preview target must not advance scopeId');

  // Wire into ReaderDirectoryJourney: open must NOT settle; changeChapter / close MUST settle.
  const navigation = new ReaderNavigation();
  navigation.show('reading');
  let settledCount = 0;
  const dirJourney = new ReaderDirectoryJourney(navigation, {
    scope: () => ({ owner: runtime as never, mount: 1, retired: false, foreground: true, covered: false }),
    ownsRuntime: () => true,
    runtime: () => runtime as never,
    entry: () => ({
      toc: [],
      sessionActive: true,
      prepareDirectory: () => true,
      directoryScene: () => ({ owner: runtime as never, route: 'directory', retired: false, mount: 1, navigation: 1, foreground: true, detailDirectory: false }),
      replaceOwnedDirectoryEntries: () => {},
      currentHost: () => ({ refreshMangaDirectoryDisplay: async () => {} }),
      publishOfflineOperation: () => {},
      currentExitRequest: () => undefined,
      detailDirectoryPresentationGeneration: 1,
      directoryPresentationGeneration: 1,
      projectDetailDirectoryPosition: () => {},
      retryDirectoryCatalog: () => {},
    }) as never,
    shelfBooks: () => [],
    removalPending: () => false,
    publish: () => {},
    advance: () => {},
    openReading: () => {},
    bindReader: () => {},
    requestExit: () => {},
    showDownloads: () => {},
    afterReaderExitInDetail: () => {},
    confirmOfflineClear: () => {},
    feedback: () => {},
    bookmarkFeedback: () => {},
  });

  (dirJourney as unknown as { open: (target: string, pending?: unknown) => void }).open('readerControl', {
    sourceId: 'target',
    bookId: 'https://target.test/book/1',
    settle: () => {
      settledCount += 1;
      host.consumePendingPreviewTarget('target', 'https://target.test/book/1');
    },
  });
  assert.equal(settledCount, 0, 'opening directory must NOT settle pending preview intent before user choice/cancel');
  assert.deepEqual(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), { kind: 'ambiguous' });

  // User selects a chapter -> intent settles.
  dirJourney.navigationPorts().changeChapter(false);
  assert.equal(settledCount, 1);
  assert.equal(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), undefined);
});
