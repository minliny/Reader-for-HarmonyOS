import assert from 'node:assert/strict';
import { mkdtemp, readFile, rename, rm, open as openFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const shim = new Map([
  ['@ohos.file.fs', `import { readFile } from 'node:fs/promises';
    export default { async readText(path) {
      try { return await readFile(path, 'utf8'); }
      catch (error) { throw error.code === 'ENOENT' ? { code: 13900002 } : error; }
    } };`],
  ['@ohos.util', `import { randomUUID } from 'node:crypto'; export default { generateRandomUUID: randomUUID };`],
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { warn() {}, info() {}, error() {} };'],
  ['@reader/core-harmony', `export class ReaderCoreRequestError extends Error {}
    export function isReaderCoreTransactionPendingError() { return false; }`],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }'],
  ['../../../common/diagnostics/ReaderPublicFixtureScope', 'export function readerHostFilesDirectory(path) { return path; }'],
  ['../../../app/ReaderAtomicSnapshotFile', `import { open, rename } from 'node:fs/promises';
    export async function replaceReaderAtomicSnapshot(path, _parent, raw) {
      if (globalThis.__switchIntentFailReplace) throw new Error('fsync_failed');
      const next = path + '.staged', file = await open(next, 'w');
      try { await file.writeFile(raw); await file.sync(); } finally { await file.close(); }
      await rename(next, path);
    }
    export async function quarantineCorruptSnapshotFile() {}`],
  ['../../../app/BookRequestScheduler', 'export class BookRequestNotDispatchedError extends Error {} export async function runBookSourceWorkers() {}'],
  ['../../../app/ReaderCoreGateway', 'export class ReaderCoreGateway { async loadShelfBook() { return undefined; } }'],
  ['../../manga/application/MangaAdmissionGateway', 'export class MangaAdmissionGateway {}'],
  ['../../manga/application/MangaSourceSwitchGateway', 'export class MangaSwitchOperations {}'],
  ['../../reading/application/ReadingPositionGateway', `export class ReadingPositionGateway {
    async runSerial(work) { return await work(); }
    async read() { return { kind: 'missing' }; }
  }`],
  ['../../reading/application/ReadingSessionGateway', 'export {};'],
  ['../../../common/reading/RemoteContentAdmission', 'export function remoteReadingFailureKindOf() { return "unknown"; }'],
]);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const adapter = shim.get(specifier);
    return adapter === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(adapter)}`, shortCircuit: true };
  },
});

const { SourceSwitchIntentStore, SourceSwitchIntentRecoveryError } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchIntentStore.ts');
const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
hooks.deregister();

function makeCommitParams(bookId: string) {
  return {
    from: { sourceId: 'old-src', bookId: 'old-book' },
    target: { sourceId: 'new-src', bookId, title: 'Novel' },
    newToc: [{ title: 'Chapter 1', url: 'https://new.example/ch1', order: 0 }],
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

test('SourceSwitchHost aborts undispatched intent cleanly, retains unknown intent, and guards settleRetired by scopeId', async () => {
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
    open: (ctx: unknown, lease: unknown) => boolean;
    pick: (cand: unknown, scopeId: number) => Promise<void>;
    current: () => { scopeId: number; visible: boolean; state: { kind: string } };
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
  const lease = { isCurrent: () => true, changed: () => {}, effect: () => {} };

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
    // Patch host's internal loadAnchor via shelf/gateway? Wait: let's provide commitSwitch fail BEFORE dispatch
    host.gateway.commitSwitch = async (_params: unknown, _admitted: unknown, _evidence: unknown) => {
      throw new Error('pre_dispatch_rejected');
    };

    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await new Promise<void>((r) => setImmediate(r));
    };

    assert.equal(host.open(makeContext(), lease), true);
    await flush();
    (host as unknown as { patch: (p: unknown) => void }).patch({ state: { kind: 'candidates', candidates: [cand] } });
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
    (host as unknown as { retire: () => void }).retire();
    assert.equal(host.open(makeContext(), lease), true);
    await flush();
    (host as unknown as { patch: (p: unknown) => void }).patch({ state: { kind: 'candidates', candidates: [cand] } });
    const scope2 = host.current().scopeId;
    await host.pick(cand, scope2);
    assert.equal(abortCount, 1);
    assert.notEqual(host.fixedIntent, undefined);

    // Case 3: scopeId mismatch in settleRetired leaves newer scope intact
    // Clean up Case 2's undispatched intent on disk before opening a fresh scope
    await origAbort(host.fixedIntent);
    host.fixedIntent = undefined;
    (host as unknown as { snapshot: { write?: unknown } }).snapshot.write = undefined;
    (host as unknown as { retire: () => void }).retire();
    assert.equal(host.open(makeContext(), lease), true);
    await flush();
    (host as unknown as { patch: (p: unknown) => void }).patch({ state: { kind: 'candidates', candidates: [cand] } });
    const scopeA = host.current().scopeId;
    let releaseQuery!: () => void;
    host.gateway.resolveProbeQueryIdentity = () => new Promise((resolve) => {
      releaseQuery = () => resolve(makeContext().query);
    });
    const inflightPick = host.pick(cand, scopeA);
    await flush();
    host.gateway.resolveProbeQueryIdentity = async (q: unknown) => q;
    // Open a brand new scope before the in-flight qualification resolves
    (host as unknown as { retire: () => void }).retire();
    assert.equal(host.open(makeContext(), lease), true);
    const scopeB = host.current().scopeId;
    assert.notEqual(scopeA, scopeB);
    assert.equal(host.current().visible, true);
    releaseQuery();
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
    host.open(context as never, { isCurrent: () => true, changed() {}, effect: e => effects.push(e) });
    for (let i=0;i<8;i++) await new Promise(resolve => setTimeout(resolve, 2));
    host.retry(host.current().scopeId);
    for (let i=0;i<8;i++) await new Promise(resolve => setTimeout(resolve, 2));
    assert.equal(queries, 0);
    assert.deepEqual(effects, []);
    assert.equal((await disk.load())?.operationId, original.operationId);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('SourceSwitchHost.close succeeds after recoverIntent clears a finalized intent whose target is absent from shelf', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-finalized-close-'));
  try {
    let closedEffects = 0;
    const runtime = { __current: true, getUIAbilityContext: () => ({ filesDir: dir }),
      bookAcquisitions: () => ({ subscribe: () => () => undefined }) };
    const store = new SourceSwitchIntentStore(runtime as never, {
      queryTransaction: async () => ({ head: { sequence: 0 }, transaction: undefined }),
    } as never);
    const intent = await store.accept(makeCommitParams('missing-target') as never, () => true);
    const finalizedTransaction = {
      operationId: intent.operationId,
      sequence: intent.sequence,
      from: intent.params.from,
      target: intent.params.target,
      phase: 'finalized',
      commit: { status: 'success', transactionId: intent.operationId, book: { sourceId: 'new-src', bookId: 'missing-target' }, matchedChapter: { order: 0 } },
    };
    const host = new SourceSwitchHost(runtime as never);
    const boundary = (host as unknown as { gateway: Record<string, unknown> }).gateway;
    Object.assign(boundary, {
      queryTransaction: async () => ({ head: { sequence: intent.sequence }, transaction: finalizedTransaction }),
      listPendingSwitches: async () => [],
      resolveProbeQueryIdentity: async (q: unknown) => q,
      loadCachedCandidates: async () => [],
      refreshCandidates: async () => ({ kind: 'sources', candidates: [] }),
    });
    const context = {
      query: { sourceId: 'old-src', bookId: 'old-book', bookName: 'Novel', author: '', currentChapterIndex: 0, currentChapterTitle: '' },
      inBookshelf: true, toc: [], knownCandidates: [],
    };
    host.open(context as never, {
      isCurrent: () => true,
      changed() {},
      effect: (e: { kind: string }) => { if (e.kind === 'closed') closedEffects += 1; },
    });
    for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
    const snap = host.current();
    assert.equal(snap.visible, true);
    assert.equal(snap.state.kind, 'failure');
    assert.equal((snap.state as { transactionId?: string }).transactionId, undefined);
    assert.equal(host.close(snap.scopeId), true);
    assert.equal(host.current().visible, false);
    assert.equal(closedEffects, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
