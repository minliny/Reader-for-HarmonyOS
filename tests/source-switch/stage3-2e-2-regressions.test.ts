import assert from 'node:assert/strict';
import { chmodSync, existsSync } from 'node:fs';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/app/ReaderRuntimeOwner.ts': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }',
    '/app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }',
    '/HarmonySystemTtsHost.ts': 'export class HarmonySystemTtsHost {}',
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
  },
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }',
    '../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }',
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'random' }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '../../manga/application/MangaAdmissionGateway': 'export class MangaAdmissionGateway {}',
    '../../reading/application/ReadingSessionGateway': 'export class ReadingSessionGateway {}',
  },
});

const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
const { MangaSwitchOperations, MangaSwitchRecoveryError, MANGA_SWITCH_RECEIPT_CAPABILITY } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { SourceRecoveryPresentation } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceRecoveryPresentation.ets');
const { ReaderDirectoryJourney } =
  await import('../../entry/src/main/ets/app/composition/ReaderDirectoryJourney.ets');
const { ReaderSourceSwitchJourney } =
  await import('../../entry/src/main/ets/app/composition/ReaderSourceSwitchJourney.ets');
const { ReadingEntryPresentation } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReadingEntryPresentation.ets');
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

test('2E-2 ① D2-1.2 (P0-1): concurrent close() -> open() while pickA is pending in runSerial recovers to candidates', async t => {
  const f = await createSwitchFixture(t);
  const inCommit = Promise.withResolvers<void>();
  const releasePickA = Promise.withResolvers<void>();
  let holdFirst = true;

  f.intercept(async (method, params, options) => {
    if (method === 'source.switch.commit' && holdFirst) {
      holdFirst = false;
      inCommit.resolve();
      await releasePickA.promise;
      throw new BookRequestNotDispatchedError('undispatched after close');
    }
    return f.cli.request(method, params, options);
  });

  const openedA = await f.afterChange(
    () => assert.equal(f.host.open(f.context, f.lease), true),
    s => s.state.kind === 'candidates' && s.state.allowCachedLatency === true,
    'initial candidates',
  );
  // Start pickA; it enters position.runSerial and holds the serial lane.
  const pickA = f.host.pick(f.candidate, openedA.scopeId);
  await inCommit.promise;

  // Trigger close() -> open() WHILE pickA is still suspended in runSerial.
  assert.equal(f.host.close(openedA.scopeId), true);
  const reopenedReady = f.afterChange(
    () => assert.equal(f.host.open(f.context, f.lease), true),
    s => s.visible && s.state.kind === 'candidates',
    'reopened panel leaves discovering and reaches candidates',
  );

  // Now let pickA settle as undispatched and release cmd1.
  releasePickA.resolve();
  await pickA;

  const settled = await reopenedReady;
  assert.equal(settled.state.kind, 'candidates', 'panel must NOT stay stuck on discovering');
  assert.equal(f.host.current().pendingCommand, false);
});

test('2E-2 ② D2-1.3 (1/6): pre-dispatch persistence failure aborts with zero Core write', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-fail-'));
  t.after(async () => {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  // Make the directory read-only so load() succeeds (ENOENT -> []) and this.save([...existing, record])
  // genuinely fails on disk during temp file creation/write.
  await chmod(dir, 0o555);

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
  await assert.rejects(
    () => ops.commit(makeMangaProposal(), () => true),
    (err: unknown) => err instanceof BookRequestNotDispatchedError && err.message === 'MANGA_SWITCH_PERSIST_FAILED',
  );
  assert.equal(commits.length, 0, 'pre-dispatch persistence failure must send ZERO commit.v2 writes');
});

test('2E-2 ② D2-1.3 (P1-1): pre-dispatch cancel with cleanup save failure does not swallow error', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-cancel-cleanup-'));
  t.after(async () => {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const intentPath = join(dir, INTENT_FILE);
  const commits: JsonObject[] = [];
  let admitted = true;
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
  // Flip admitted to false and lock the directory synchronously ONLY AFTER the intent file
  // has actually been persisted on disk, guaranteeing we hit the pre-dispatch cancel cleanup path.
  const origAdmitted = () => {
    if (admitted && existsSync(intentPath)) {
      admitted = false;
      chmodSync(dir, 0o555);
      return false;
    }
    return admitted;
  };
  const ops = new MangaSwitchOperations(runtime as never);
  let caught: unknown;
  try {
    await ops.commit(makeMangaProposal(), origAdmitted);
  } catch (err) {
    caught = err;
  }
  assert.equal(commits.length, 0);
  // Restore dir permissions so cleanup works cleanly.
  await chmod(dir, 0o755);
  assert.ok(
    caught instanceof MangaSwitchRecoveryError,
    `expected MangaSwitchRecoveryError, got ${String(caught)}`,
  );
  assert.equal(typeof caught.reconcile, 'function');
  // Before calling cleanup-only reconcile, retryMangaRecovery must NOT replay the cancelled switch.
  const intentOnDisk = JSON.parse(await readFile(intentPath, 'utf8')) as Array<{ operationId: string }>;
  assert.equal(intentOnDisk.length, 1);
  const cancelledOpId = intentOnDisk[0].operationId;
  const retryResult = await ops.retryMangaRecovery(cancelledOpId);
  assert.deepEqual(retryResult, { operationId: cancelledOpId, fact: 'rejected' });
  assert.equal(commits.length, 0, 'cancelled intent must NEVER be replayed by retryMangaRecovery');
  // Cleanup-only reconcile returns false (never falsely reports confirmed).
  assert.equal(await caught.reconcile!(), false);
  assert.deepEqual(JSON.parse(await readFile(intentPath, 'utf8')), []);
});

test('2E-2 ② D2-1.3 (P1-2): in-page reconcile terminates when head.sequence >= op.sequence with null receipt and preserves concurrent record', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-head-moved-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  let opId = '';
  let seq = 0;
  let mode: 'drop' | 'head-moved' = 'drop';

  const runtime = makeMangaRuntime(dir, async (method, params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      if (mode === 'drop') return { data: { head: null, receipt: null } };
      return {
        data: {
          head: { operationId: `other-winner/${seq}`, sequence: seq, payloadFingerprint: VALID_FINGERPRINT },
          receipt: null,
        },
      };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      opId = params['operationId'] as string;
      seq = params['sequence'] as number;
      options?.onDispatch?.();
      throw new Error('dropped response');
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  let recoveryErr: InstanceType<typeof MangaSwitchRecoveryError> | undefined;
  try {
    await ops.commit(makeMangaProposal(), () => true);
  } catch (err) {
    assert.ok(err instanceof MangaSwitchRecoveryError);
    recoveryErr = err;
  }
  assert.ok(recoveryErr?.reconcile);

  // Inject a concurrent legacy record on disk BEFORE calling reconcile().
  const saved = JSON.parse(await readFile(intentPath, 'utf8')) as JsonObject[];
  const concurrentRecord = { ...saved[0], operationId: 'concurrent-legacy', sequence: undefined };
  await writeFile(intentPath, JSON.stringify([...saved, concurrentRecord]), 'utf8');

  mode = 'head-moved';
  assert.equal(await recoveryErr!.reconcile!(), false, 'head.sequence >= op.sequence with null receipt must terminate as false');

  const after = JSON.parse(await readFile(intentPath, 'utf8')) as Array<{ operationId: string }>;
  assert.deepEqual(after.map(r => r.operationId), ['concurrent-legacy'],
    'reconcile must reload fresh disk state and never overwrite concurrent record');
});

test('2E-2 ② D2-1.3 (P1-3): deterministic rejection with cleanup failure marks rejected and cleans up via reconcile without replay', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-2e2-manga-reject-cleanup-'));
  t.after(async () => {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const intentPath = join(dir, INTENT_FILE);
  let commits = 0;

  const runtime = makeMangaRuntime(dir, async (method, _params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      commits += 1;
      options?.onDispatch?.();
      // Make directory read-only so cleanup after deterministic rejection fails.
      await chmod(dir, 0o555);
      throw makeSwitchCoreError('INVALID_PARAMS', 'rejected', { nonExecution: true, domain: 'mangaSourceSwitch' });
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  let caught: InstanceType<typeof MangaSwitchRecoveryError> | undefined;
  try {
    await ops.commit(makeMangaProposal(), () => true);
  } catch (err) {
    assert.ok(err instanceof MangaSwitchRecoveryError);
    caught = err;
  }
  assert.ok(caught?.reconcile);
  await chmod(dir, 0o755);
  assert.equal(await caught!.reconcile!(), false, 'cleanup-only reconcile for rejected intent must return false');
  assert.equal(commits, 1, 'cleanup-only reconcile must NOT replay commit.v2');
  assert.deepEqual(JSON.parse(await readFile(intentPath, 'utf8')), []);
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
  assert.deepEqual(items, [{ operationId: capturedOperationId, fact: 'unknown', canReplay: false }]);
  // settle() re-queries once when head.sequence >= binding.sequence && receipt === null
  // to guard against a racing commit between Core's receipt read and head read.
  assert.equal(queried.length, 2);
  assert.equal(queried[0]['operationId'], capturedOperationId);
  assert.equal(queried[1]['operationId'], capturedOperationId);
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
    imageResources: {},
    downloads: { getDownloadCoordinator: () => ({ subscribe: () => () => {}, snapshot: () => ({ books: [] }) }) },
    readingEntryPreparations: () => ({}),
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    supportsCoreCapability: () => false,
    getUIAbilityContext: () => ({ filesDir: tmpdir() }),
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

  // Wire into REAL ReadingEntryPresentation (with real prepareDirectory guard) + ReaderDirectoryJourney!
  const navigation = new ReaderNavigation();
  navigation.show('reading');
  const readingEntry = new ReadingEntryPresentation();
  const targetBook = { sourceId: 'target', bookId: 'https://target.test/book/1', title: 'Preview Novel', author: 'Alice' };
  readingEntry.book = targetBook as never;
  readingEntry.sessionActive = true;
  readingEntry.toc = []; // Mirrors ReadingEntryLifecycle.openRemote synchronous clear while suppliedSession() is pending.

  let settledCount = 0;
  const dirJourney = new ReaderDirectoryJourney(navigation, {
    scope: () => ({ owner: runtime as never, mount: 1, retired: false, foreground: true, covered: false }),
    ownsRuntime: () => true,
    runtime: () => runtime as never,
    entry: () => readingEntry,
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

  // Real prepareDirectory(true) MUST reject when toc is still empty.
  const openedWhileEmpty = dirJourney.open('readerControl', {
    sourceId: 'target',
    bookId: 'https://target.test/book/1',
    settle: () => {
      settledCount += 1;
      host.consumePendingPreviewTarget('target', 'https://target.test/book/1');
    },
  });
  assert.equal(openedWhileEmpty, false, 'real prepareDirectory(true) guard must reject when toc is empty');
  assert.equal(settledCount, 0);
  assert.deepEqual(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), { kind: 'ambiguous' });

  // Defer directory open until real TOC arrives via applySnapshot (production seam).
  readingEntry.deferDirectoryUntilTocReady('target', 'https://target.test/book/1', () => {
    const retryOpened = dirJourney.open('readerControl', {
      sourceId: 'target',
      bookId: 'https://target.test/book/1',
      settle: () => {
        settledCount += 1;
        host.consumePendingPreviewTarget('target', 'https://target.test/book/1');
      },
    });
    if (!retryOpened) host.consumePendingPreviewTarget('target', 'https://target.test/book/1');
  }, () => {
    host.consumePendingPreviewTarget('target', 'https://target.test/book/1');
  });

  // Simulate suppliedSession() resolving and publishing non-empty toc via publish().
  (readingEntry as unknown as { publish: (s: unknown) => void }).publish({
    scopeId: readingEntry.scopeId,
    book: targetBook,
    session: { identity: { sourceId: 'target', bookId: 'https://target.test/book/1' }, contentKind: 'text', entries: targetEntries },
    sessionGeneration: 1,
    toc: targetEntries,
    inBookshelf: false,
    loadingMessage: '',
    catalogLoading: false,
    verdict: 'readable',
  });

  assert.equal(navigation.snapshot().route, 'directory', 'directory must open once real toc arrives');
  assert.equal(settledCount, 0, 'opening directory must NOT settle pending preview intent before user choice/cancel');
  assert.deepEqual(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), { kind: 'ambiguous' });

  // User selects a chapter -> intent settles.
  dirJourney.navigationPorts().changeChapter(false);
  assert.equal(settledCount, 1);
  assert.equal(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), undefined);

  // Also verify ordinary directory open (without pendingPreview) settles any lingering pendingPreviewSelection.
  navigation.show('reading');
  let staleSettled = 0;
  assert.equal(dirJourney.open('readerControl', {
    sourceId: 'target',
    bookId: 'https://target.test/book/1',
    settle: () => { staleSettled += 1; },
  }), true);
  navigation.show('reading');
  assert.equal(dirJourney.open('readerControl'), true);
  assert.equal(staleSettled, 1, 'ordinary directory open must settle any lingering pendingPreviewSelection');

  // Verify detail-origin preview (sessionActive === false) does NOT leak activePreviewTarget.
  const detailSourceHost = host;
  assert.equal(detailSourceHost.open(originCtx, lease), true);
  await detailSourceHost.pick(candidate, detailSourceHost.current().scopeId);
  assert.deepEqual(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), { kind: 'ambiguous' });
  const detailJourney = new ReaderSourceSwitchJourney(navigation, {
    scope: () => ({ owner: runtime as never, retired: false, mount: 1 }),
    runtime: () => runtime as never,
    entry: () => ({ sessionActive: false }) as never,
    entryActions: () => ({ openRemoteDetail: () => true }) as never,
    entryPorts: () => ({}) as never,
    source: () => ({ host: () => detailSourceHost }) as never,
    manga: () => ({}) as never,
    search: () => ({}) as never,
    shelfBooks: () => [],
    removalPending: () => false,
    captureReturn: () => undefined,
    restoreReturn: () => true,
    advance: () => {},
    showReading: () => {},
    leaveReader: () => {},
    bindReader: () => {},
    sourceName: (id: string) => id,
    invalidateDownloads: () => {},
    refreshShelf: () => {},
    navigationSettled: () => {},
    detailFeedback: () => {},
  });
  detailJourney.preview(
    { sourceId: 'target', bookId: 'https://target.test/book/1', detailUrl: 'https://target.test/book/1', title: 'Preview Novel', author: 'Alice' },
    'Target',
    { identity: { sourceId: 'target', bookId: 'https://target.test/book/1' }, contentKind: 'text', entries: targetEntries } as never,
    undefined,
  );
  assert.equal(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), undefined,
    'detail-origin preview must immediately clear activePreviewTarget');

  // Verify revealReading() settles pendingPreviewSelection.
  navigation.show('reading');
  let revealSettled = 0;
  assert.equal(dirJourney.open('readerControl', {
    sourceId: 'target',
    bookId: 'https://target.test/book/1',
    settle: () => { revealSettled += 1; },
  }), true);
  dirJourney.navigationPorts().revealReading();
  assert.equal(revealSettled, 1, 'revealReading must settle pendingPreviewSelection');

  // Verify projectReaderFailure() and endReading() cancel deferred directory and settle activePreviewTarget.
  readingEntry.sessionActive = true;
  readingEntry.book = targetBook as never;
  readingEntry.toc = [];
  let failureCancelled = 0;
  readingEntry.deferDirectoryUntilTocReady('target', 'https://target.test/book/1', () => {}, () => { failureCancelled += 1; });
  readingEntry.projectReaderFailure('target', 'https://target.test/book/1', 'load failed');
  assert.equal(failureCancelled, 1, 'projectReaderFailure must cancel deferred directory and settle target');

  let emptyCatalogCancelled = 0;
  readingEntry.deferDirectoryUntilTocReady('target', 'https://target.test/book/1', () => {}, () => { emptyCatalogCancelled += 1; });
  (readingEntry as unknown as { publish: (s: unknown) => void }).publish({
    scopeId: readingEntry.scopeId,
    book: targetBook,
    session: { identity: { sourceId: 'target', bookId: 'https://target.test/book/1' }, contentKind: 'text', entries: [] },
    sessionGeneration: 2,
    toc: [],
    inBookshelf: false,
    loadingMessage: '',
    catalogLoading: false,
    verdict: 'readable',
  });
  assert.equal(emptyCatalogCancelled, 1, 'empty settled catalog while sessionActive must cancel deferred directory');

  // Verify resumeImmediately === true with openRemoteDetail() returning false clears activePreviewTarget.
  assert.equal(detailSourceHost.open(originCtx, lease), true);
  await detailSourceHost.pick(candidate, detailSourceHost.current().scopeId);
  assert.deepEqual(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), { kind: 'ambiguous' });
  const failedOpenJourney = new ReaderSourceSwitchJourney(navigation, {
    scope: () => ({ owner: runtime as never, retired: false, mount: 1 }),
    runtime: () => runtime as never,
    entry: () => ({ sessionActive: true }) as never,
    entryActions: () => ({ openRemoteDetail: () => false }) as never,
    entryPorts: () => ({}) as never,
    source: () => ({ host: () => detailSourceHost }) as never,
    manga: () => ({}) as never,
    search: () => ({}) as never,
    shelfBooks: () => [],
    removalPending: () => false,
    captureReturn: () => undefined,
    restoreReturn: () => true,
    advance: () => {},
    showReading: () => {},
    leaveReader: () => {},
    bindReader: () => {},
    sourceName: (id: string) => id,
    invalidateDownloads: () => {},
    refreshShelf: () => {},
    navigationSettled: () => {},
    detailFeedback: () => {},
  });
  failedOpenJourney.preview(
    { sourceId: 'target', bookId: 'https://target.test/book/1', detailUrl: 'https://target.test/book/1', title: 'Preview Novel', author: 'Alice' },
    'Target',
    { identity: { sourceId: 'target', bookId: 'https://target.test/book/1' }, contentKind: 'text', entries: targetEntries } as never,
    undefined,
  );
  assert.equal(hostAny.peekPendingPreviewTarget?.('target', 'https://target.test/book/1'), undefined,
    'resumeImmediately with failed openRemoteDetail must clear activePreviewTarget');
});

test('A-2 ①: pre-dispatch cancel with delete AND reject-mark failure NEVER replays after fresh restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-a2-cancel-restart-'));
  t.after(async () => {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const intentPath = join(dir, INTENT_FILE);
  let commitCalls = 0;
  let admitted = true;
  const runtime = makeMangaRuntime(dir, async (method, params) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      commitCalls += 1;
      return { data: makeMangaReceipt(params) };
    }
    throw new Error(`unexpected ${method}`);
  });
  const origAdmitted = () => {
    if (admitted && existsSync(intentPath)) {
      admitted = false;
      chmodSync(dir, 0o555);
      return false;
    }
    return admitted;
  };
  const ops1 = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops1.commit(makeMangaProposal(), origAdmitted), MangaSwitchRecoveryError);
  assert.equal(commitCalls, 0);

  // Restore dir permissions and create a FRESH MangaSwitchOperations instance (empty in-memory rejected set).
  await chmod(dir, 0o755);
  const saved = JSON.parse(await readFile(intentPath, 'utf8')) as Array<{ operationId: string; phase?: string }>;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].phase, 'prepared', 'pre-dispatch persisted intent must use phase: prepared, not dispatching');
  const opId = saved[0].operationId;

  const ops2 = new MangaSwitchOperations(runtime as never);
  const anyOps2 = ops2 as unknown as {
    reconcileMangaRecovery: (id: string) => Promise<{ operationId: string; fact: string; canReplay?: boolean } | undefined>;
    replayMangaRecovery: (id: string) => Promise<{ operationId: string; fact: string; canReplay?: boolean } | undefined>;
  };
  assert.equal(typeof anyOps2.reconcileMangaRecovery, 'function', 'must expose read-only reconcileMangaRecovery');
  assert.equal(typeof anyOps2.replayMangaRecovery, 'function', 'must expose explicit replayMangaRecovery');

  const inspected = await anyOps2.reconcileMangaRecovery(opId);
  assert.equal(inspected?.fact, 'unknown');
  assert.equal(inspected?.canReplay, false, 'prepared (not dispatched) intent must NOT be replayable');
  assert.equal(commitCalls, 0, 'read-only reconcile must send 0 commitSaved');

  const replayed = await anyOps2.replayMangaRecovery(opId);
  assert.equal(replayed?.fact, 'unknown');
  assert.equal(commitCalls, 0, 'fresh restart must send 0 commitSaved for cancelled prepared intent');
});

test('A-2 ②: dispatched dropped response separates read-only reconcile from explicit replay', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-a2-split-replay-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  let commitCalls = 0;
  let coreReceipt: ReturnType<typeof makeMangaReceipt> | null = null;
  let mode: 'drop' | 'confirm' = 'drop';

  const runtime = makeMangaRuntime(dir, async (method, params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: coreReceipt?.binding ?? null, receipt: coreReceipt } };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      commitCalls += 1;
      if (mode === 'drop') {
        options?.onDispatch?.();
        throw new Error('response dropped after dispatch');
      }
      coreReceipt = makeMangaReceipt(params);
      return { data: coreReceipt };
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops.commit(makeMangaProposal(), () => true), MangaSwitchRecoveryError);
  assert.equal(commitCalls, 1);
  const saved = JSON.parse(await readFile(intentPath, 'utf8')) as Array<{ operationId: string; phase?: string }>;
  assert.equal(saved[0].phase, 'dispatching', 'dispatched unknown intent must be persisted as phase: dispatching');
  const opId = saved[0].operationId;

  const anyOps = ops as unknown as {
    reconcileMangaRecovery: (id: string) => Promise<{ operationId: string; fact: string; canReplay?: boolean } | undefined>;
    replayMangaRecovery: (id: string) => Promise<{ operationId: string; fact: string; canReplay?: boolean } | undefined>;
  };

  mode = 'confirm';
  const reconciled = await anyOps.reconcileMangaRecovery(opId);
  assert.equal(reconciled?.fact, 'unknown');
  assert.equal(reconciled?.canReplay, true, 'dispatched unknown intent with head === seq-1 must offer explicit replay');
  assert.equal(commitCalls, 1, 'read-only reconcile must NOT call commitSaved');

  const replayed = await anyOps.replayMangaRecovery(opId);
  assert.equal(replayed?.fact, 'confirmed');
  assert.equal(commitCalls, 2, 'explicit replay must call commitSaved exactly once');
  assert.deepEqual(JSON.parse(await readFile(intentPath, 'utf8')), []);
});

test('A-2 ③: head.sequence > binding.sequence with null receipt stays unknown (finite receipt window)', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-a2-window-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  let seq = 0;
  let opId = '';
  let mode: 'drop' | 'window-evicted' = 'drop';

  const runtime = makeMangaRuntime(dir, async (method, params, options) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      if (mode === 'drop') return { data: { head: null, receipt: null } };
      return {
        data: {
          head: { operationId: `later/${seq + 10}`, sequence: seq + 10, payloadFingerprint: VALID_FINGERPRINT },
          receipt: null,
        },
      };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      opId = params['operationId'] as string;
      seq = params['sequence'] as number;
      options?.onDispatch?.();
      throw new Error('dropped response');
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  let caught: InstanceType<typeof MangaSwitchRecoveryError> | undefined;
  try {
    await ops.commit(makeMangaProposal(), () => true);
  } catch (err) {
    assert.ok(err instanceof MangaSwitchRecoveryError);
    caught = err;
  }
  assert.ok(caught?.reconcile);

  mode = 'window-evicted';
  await assert.rejects(() => caught!.reconcile!(), MangaSwitchRecoveryError);
  const items = await ops.inspectMangaRecovery();
  assert.equal(items[0].operationId, opId);
  assert.equal(items[0].fact, 'unknown', 'head.sequence > binding.sequence with null receipt must stay unknown');
  assert.equal(items[0].canReplay, false);
  const stillOnDisk = JSON.parse(await readFile(intentPath, 'utf8')) as Array<{ operationId: string }>;
  assert.deepEqual(stillOnDisk.map(r => r.operationId), [opId], 'original intent must NOT be deleted when evicted from receipt window');
});

test('Post-3 P1-5: user-confirmed discardMangaRecovery clears unreplayable unknown intent without Core commit and unblocks next switch', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-p1-5-manga-discard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  let commitCalls = 0;

  const runtime = makeMangaRuntime(dir, async (method, params) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return {
        data: {
          head: { operationId: 'later/10', sequence: 10, payloadFingerprint: VALID_FINGERPRINT },
          receipt: null,
        },
      };
    }
    if (method === 'manga.sourceSwitch.commit.v2') {
      commitCalls += 1;
      return { data: makeMangaReceipt(params) };
    }
    throw new Error(`unexpected ${method}`);
  });

  // Seed a crashed 'prepared' record left on disk before transport dispatch.
  const proposal = makeMangaProposal();
  const opId = 'crashed-prepared/1';
  await writeFile(intentPath, JSON.stringify([{
    version: 1,
    operationId: opId,
    sequence: 1,
    libraryId: 'lib-1',
    writerInstanceId: 'writer-1',
    phase: 'prepared',
    params: { ...proposal, acceptApproximate: true },
  }]), 'utf8');

  const ops = new MangaSwitchOperations(runtime as never) as unknown as {
    reconcileMangaRecovery: (id: string) => Promise<{ operationId: string; fact: string; canReplay?: boolean } | undefined>;
    discardMangaRecovery: (id: string) => Promise<boolean>;
    commit: (proposal: MangaSwitchProposal, admitted: () => boolean) => Promise<void>;
  };

  const reconciled = await ops.reconcileMangaRecovery(opId);
  assert.equal(reconciled?.fact, 'unknown');
  assert.equal(reconciled?.canReplay, false);

  // Subsequent switch is blocked until user confirms discard.
  await assert.rejects(() => ops.commit(proposal, () => true), MangaSwitchRecoveryError);
  assert.equal(commitCalls, 0);

  // Explicit user discard removes local record with ZERO Core commit calls.
  assert.equal(await ops.discardMangaRecovery(opId), true);
  assert.equal(commitCalls, 0, 'discardMangaRecovery must NEVER dispatch commit.v2');
  assert.deepEqual(JSON.parse(await readFile(intentPath, 'utf8')), []);

  // Subsequent new switch now succeeds cleanly.
  await ops.commit(proposal, () => true);
  assert.equal(commitCalls, 1);
});

test('Post-3 P2: explicit replay deterministic non-execution rejection with save failure marks rejected so canReplay stays false', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-p2-manga-replay-reject-'));
  t.after(async () => {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const intentPath = join(dir, INTENT_FILE);
  const proposal = makeMangaProposal();
  const opId = 'replay-reject/1';
  await writeFile(intentPath, JSON.stringify([{
    version: 1,
    operationId: opId,
    sequence: 1,
    libraryId: 'lib-1',
    writerInstanceId: 'writer-1',
    phase: 'dispatching',
    params: { ...proposal, acceptApproximate: true },
  }]), 'utf8');

  let mode: 'reject' | 'query' = 'reject';
  const runtime = makeMangaRuntime(dir, async (method) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      return { data: { head: null, receipt: null } };
    }
    if (method === 'manga.sourceSwitch.commit.v2' && mode === 'reject') {
      // Lock directory so post-rejection save(remaining) fails.
      await chmod(dir, 0o555);
      throw makeSwitchCoreError('INVALID_PARAMS', 'rejected', { nonExecution: true, domain: 'mangaSourceSwitch' });
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  const replayed = await ops.replayMangaRecovery(opId);
  assert.equal(replayed?.fact, 'unknown');
  assert.equal(replayed?.canReplay, false);

  await chmod(dir, 0o755);
  mode = 'query';
  const reconciled = await ops.reconcileMangaRecovery(opId);
  assert.equal(reconciled?.fact, 'rejected', 'rejected guard must prevent canReplay from turning back to true');
});

test('R2 #03: discardMangaRecovery never swallows query failure and reconciles after query recovers', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r2-discard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const intentPath = join(dir, INTENT_FILE);
  const opId = 'manga-r2-discard/1';
  const proposal = makeMangaProposal();
  await writeFile(intentPath, JSON.stringify([{
    version: 1,
    operationId: opId,
    sequence: 1,
    libraryId: 'lib-1',
    writerInstanceId: 'writer-1',
    phase: 'dispatching',
    params: { ...proposal, acceptApproximate: true },
  }]), 'utf8');

  let queryFails = true;
  const runtime = makeMangaRuntime(dir, async (method) => {
    if (method === 'manga.sourceSwitch.operation.query.v1') {
      if (queryFails) throw new Error('transient query timeout');
      return {
        data: {
          head: { operationId: opId, sequence: 1, payloadFingerprint: VALID_FINGERPRINT },
          receipt: makeMangaReceipt({ ...proposal, operationId: opId, sequence: 1 }),
        },
      };
    }
    throw new Error(`unexpected ${method}`);
  });

  const ops = new MangaSwitchOperations(runtime as never);
  await assert.rejects(() => ops.discardMangaRecovery(opId), /transient query timeout/);
  const remaining = JSON.parse(await readFile(intentPath, 'utf8')) as unknown[];
  assert.equal(remaining.length, 1, 'record must be preserved when query fails');

  queryFails = false;
  const reconciled = await ops.reconcileMangaRecovery(opId);
  assert.equal(reconciled?.fact, 'confirmed');
});
