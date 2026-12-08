import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

type MockFsState = {
  files: Map<string, string>;
  renames: Array<{ from: string; to: string }>;
  durabilityErrorOnWrite: boolean;
  durabilityErrorOnClear: boolean;
};

const fsState: MockFsState = {
  files: new Map<string, string>(),
  renames: [],
  durabilityErrorOnWrite: false,
  durabilityErrorOnClear: false,
};

(globalThis as Record<string, unknown>).__stage2aFs = fsState;

const stubModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.util', `
    let n = 0;
    export default {
      TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
      TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
      generateRandomUUID: () => \`11111111-2222-4333-8444-\${String(++n).padStart(12, '0')}\`,
    };
  `],
  ['@ohos.file.fs', `
    const state = globalThis.__stage2aFs;
    export default {
      OpenMode: { READ_ONLY: 0 },
      async readText(path) {
        if (!state.files.has(path)) {
          const e = new Error('ENOENT'); e.code = 13900002; throw e;
        }
        return state.files.get(path);
      },
      async access(path) { return state.files.has(path); },
      async mkdir() {},
      async stat(path) {
        if (!state.files.has(path)) {
          const e = new Error('ENOENT'); e.code = 13900002; throw e;
        }
        return { size: state.files.get(path).length, mtimeNs: 1n, ino: 1n, isFile: () => true, isDirectory: () => false };
      },
      async rename(from, to) {
        state.renames.push({ from, to });
        const val = state.files.get(from);
        if (val === undefined) { const e = new Error('ENOENT'); e.code = 13900002; throw e; }
        state.files.set(to, val);
        state.files.delete(from);
      },
    };
  `],
  ['@reader/core-harmony', `
    export class ReaderCoreRequestError extends Error {
      constructor(method, event) {
        super(event?.error?.message ?? method);
        this.method = method;
        this.event = event;
      }
    }
    export function isReaderCoreTransactionPendingError(error) {
      return error instanceof ReaderCoreRequestError &&
        error.event?.error?.code === 'INVALID_PARAMS' &&
        error.event?.error?.details?.nonExecution === true;
    }
  `],
]);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/ReaderAtomicSnapshotFile') || specifier.endsWith('/ReaderAtomicSnapshotFile.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          const state = globalThis.__stage2aFs;
          export function isReaderSnapshotDurabilityError(err) {
            return err instanceof Error && err.name === 'ReaderSnapshotDurabilityError';
          }
          export async function replaceReaderAtomicSnapshot(path, _dir, content) {
            state.files.set(path, String(content));
            if ((content === '' && state.durabilityErrorOnClear) || (content !== '' && state.durabilityErrorOnWrite)) {
              const err = new Error('Atomic snapshot is published but file or directory sync failed: EIO');
              err.name = 'ReaderSnapshotDurabilityError';
              throw err;
            }
          }
          export async function quarantineCorruptSnapshotFile(path) {
            state.renames.push({ from: path, to: path + '.corrupt-1' });
            state.files.delete(path);
          }
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/ReaderRuntimeIdentity') || specifier.endsWith('/ReaderRuntimeIdentity.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent('export function isCurrentRuntimeOwner(r) { return r?._alive !== false; }')}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/ReaderRuntimePort') || specifier.endsWith('/ReaderRuntimePort.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(`
          export function isCurrentRuntimeRequestPort(r) { return r?._alive !== false; }
          export function currentRuntimeRequestPort() { return {}; }
        `)}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/BookRequestScheduler') || specifier.endsWith('/BookRequestScheduler.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent('export class BookRequestNotDispatchedError extends Error {}')}`,
        shortCircuit: true,
      };
    }
    const stub = stubModules.get(specifier);
    return stub === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
  },
});

const { classifyRemoteReadingCommandFailure, isRemoteReadingCacheFallbackEligible } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { BookmarkOperationIntentStore, ReadingOperationPendingError } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOperationIntents.ts');
const { RulesMutationOwner } =
  await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
const { SharedDownloadStorageGateway } =
  await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { MangaSwitchOperations: MangaSourceSwitchIntents } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { BookRequestNotDispatchedError } = await import('@ohos.util').then(async () =>
  await import('../../entry/src/main/ets/app/BookRequestScheduler.ts'));
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
hooks.deregister();

function resetFs() {
  fsState.files.clear();
  fsState.renames.length = 0;
  fsState.durabilityErrorOnWrite = false;
  fsState.durabilityErrorOnClear = false;
}

test('RemoteReadingContract preserves non-fallback failure categories so cache fallback is rejected', () => {
  for (const category of [
    'LOCAL_BOOK_UNMATERIALIZED',
    'SOURCE_UNAVAILABLE',
    'SOURCE_AUTH_REQUIRED',
    'SOURCE_PAYWALL',
    'SOURCE_SWITCH_PENDING',
  ]) {
    const err = classifyRemoteReadingCommandFailure(
      'chapter.content',
      new ReaderCoreRequestError('chapter.content', { error: { code: 'SOURCE_ERROR', message: 'blocked', details: { category } } }),
    );
    assert.equal(err.category, category);
    assert.equal(isRemoteReadingCacheFallbackEligible(err), false, `${category} must never fall back to cache`);
  }
});

test('ReadingOperationIntents handles durability errors, corrupt quarantine, and confirmed orphans safely', async () => {
  resetFs();
  let queryMode: 'missing' | 'settled' = 'missing';
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir: '/tmp/intents' }),
    request: async (method: string) => {
      if (method === 'bookmark.operation.query') {
        if (queryMode === 'missing') return { data: { head: null, receipt: null } };
      }
      if (method === 'bookmark.create') return { data: {} };
      return { data: {} };
    },
  };
  const store = new BookmarkOperationIntentStore(runtime as never, () => true);

  // 1. Corrupt intent quarantines and throws blocked ReadingOperationPendingError instead of returning absent.
  const path = '/tmp/intents/reader-bookmark-intent-v1.json';
  fsState.files.set(path, '{corrupt');
  await assert.rejects(() => store.pending(), (err: unknown) => err instanceof ReadingOperationPendingError && err.blocked);
  assert.equal(fsState.renames.length, 1);

  // 2. Confirmed orphan with missing Core receipt throws blocked confirmed error instead of returning notDispatched.
  fsState.files.set(path, JSON.stringify({
    version: 1,
    method: 'bookmark.create',
    params: { operationId: '11111111-2222-4333-8444-000000000001/1', sequence: 1 },
    context: { sourceId: 's1', bookId: 'b1' },
    phase: 'confirmed',
    binding: { operationId: '11111111-2222-4333-8444-000000000001/1', sequence: 1, payloadFingerprint: 'a'.repeat(64) },
    result: {},
  }));
  await assert.rejects(
    () => store.reconcileResult({ sourceId: 's1', bookId: 'b1' }, (d) => d, () => true),
    (err: unknown) => err instanceof ReadingOperationPendingError && err.blocked && err.confirmed,
  );
  // Explicit discardBlocked clears the disk and warm state even if fsync throws ReaderSnapshotDurabilityError.
  fsState.durabilityErrorOnClear = true;
  const loaded = await store.pending();
  assert.ok(loaded);
  await assert.rejects(() => store.discardBlocked(loaded), /ReaderSnapshotDurabilityError|sync failed/);
  fsState.durabilityErrorOnClear = false;
  assert.equal(await store.pending(), undefined);
});

test('RulesManagementGateway clears pre-dispatch cookie file and persists disabled-source cookie cleanup', async () => {
  resetFs();
  let failBeforeDispatch = true;
  const cleared: string[] = [];
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir: '/tmp/rules' }),
    supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'rules.mutation.query') return { data: { head: null, receipt: null } };
      if (method === 'rules.mutation.apply') {
        if (failBeforeDispatch) throw new BookRequestNotDispatchedError('cancelled before dispatch');
        const seq = Number((params as { sequence: number }).sequence);
        const opId = String((params as { operationId: string }).operationId);
        return {
          data: {
            binding: { operationId: opId, sequence: seq, payloadFingerprint: 'a'.repeat(64) },
            method: 'source.update',
            outcome: 'applied',
            ackFingerprint: 'b'.repeat(64),
            data: { source: { sourceId: 'src-1', enabled: false } },
          },
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const owner = RulesMutationOwner.forRuntime(runtime as never);
  const cookiePath = '/tmp/rules/reader-source-cookie-cleanup-v1.json';

  // 1. Pre-dispatch failure cleans up the pre-written cookie file.
  await assert.rejects(() => owner.run('禁用书源', () => true, async (req, confirmed) => {
    await req('source.update', { sourceId: 'src-1', enabled: false });
    confirmed();
  }, undefined, async () => { cleared.push('src-1'); return true; }), /cancelled before dispatch/);
  assert.equal(fsState.files.get(cookiePath), '');
  assert.equal(await owner.hasPendingPersistedRecovery(), false);

  // 2. Confirmed source.update({ enabled: false }) whose cleanup initially fails persists cleanup intent and recovers.
  failBeforeDispatch = false;
  await owner.run('禁用书源', () => true, async (req, confirmed) => {
    await req('source.update', { sourceId: 'src-1', enabled: false });
    confirmed();
  }, undefined, async () => false);
  const saved = JSON.parse(fsState.files.get(cookiePath) ?? '{}') as { method?: string; sourceIds?: string[] };
  assert.equal(saved.method, 'source.update');
  assert.deepEqual(saved.sourceIds, ['src-1']);
  assert.equal(await owner.hasPendingPersistedRecovery(), true);
});

test('SharedDownloadStorageGateway preserves batch-1 progress across batch-2 crash and settles via operation.query', async () => {
  resetFs();
  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const f1 = { owners: [], live: false, external: false, path: '/tmp/storage/ch1.bin', physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  let batch = 0;
  let batch2OpId = '';
  const settledCalls: Array<{ operationId: string; sequence: number }> = [];
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: '/tmp/storage' }),
    supportsCoreCapability: (cap: string) => cap === 'cache.storage.cleanup.operation.v1',
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string, params: Record<string, unknown>) {
      const base = { totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
        protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false };
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup') {
        batch += 1;
        if (batch === 1) return { data: { ...base, hasMore: true, removedChapters: [ch1], removedContentBytes: 100 } };
        if (batch === 2) {
          batch2OpId = String(params['operationId'] ?? '');
          throw new Error('transport interrupted after batch 2 dispatch');
        }
        return { data: { ...base, hasMore: false, removedChapters: [], removedContentBytes: 0 } };
      }
      if (method === 'cache.storage.cleanup.operation.query') {
        return {
          data: {
            operationId: params['operationId'],
            sequence: 2,
            phase: 'completed',
            removedChapters: [ch2],
            remainingChapters: [],
            removedContentBytes: 50,
            pendingHostFiles: [],
          },
        };
      }
      if (method === 'cache.storage.cleanup.operation.settle') {
        settledCalls.push({ operationId: String(params['operationId']), sequence: Number(params['sequence']) });
        return {
          data: {
            operationId: params['operationId'],
            sequence: Number(params['sequence']),
            phase: 'settled',
            removedChapters: [],
            remainingChapters: [],
            removedContentBytes: 50,
            pendingHostFiles: [],
          },
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  };
  const gateway = new SharedDownloadStorageGateway(runtime as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f1], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f1]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 10 }),
  } as never);

  await assert.rejects(() => gateway.cleanupSettingsText({ dispatched() {}, confirmed() {}, rejectedBeforeExecution() {}, confirmation: () => 'unknown' } as never, () => true), /TEXT_CACHE_CLEANUP_UNCONFIRMED/);
  const pendingEnvelope = JSON.parse(fsState.files.get('/tmp/storage/reader-offline/storage-cleanup-journal-v1.json') ?? '{}') as {
    settings?: { priorRemovedContentBytes?: number; operationId?: string };
  };
  assert.equal(pendingEnvelope.settings?.priorRemovedContentBytes, 100);
  assert.equal(pendingEnvelope.settings?.operationId, batch2OpId);

  const recovered = await gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(recovered?.removedContentBytes, 150);
  assert.ok(settledCalls.some(c => c.operationId === batch2OpId && c.sequence === 2));
});

test('MangaSourceSwitchIntents clears deterministic non-execution rejection on replay only', async () => {
  resetFs();
  const intentPath = '/tmp/manga/reader-manga-source-switch-intent-v1.json';
  const opId = '11111111-2222-4333-8444-000000000099/1';
  const makeRecord = () => ([{
    version: 1,
    operationId: opId,
    sequence: 1,
    phase: 'dispatching',
    params: {
      fromSourceId: 's1',
      fromBookId: 'b1',
      expectedFrom: { epoch: 1, revision: 1 },
      expectedTarget: { epoch: 1, revision: 1 },
      firstImage: {
        chapter: { sourceId: 's2', bookId: 'b2', chapterId: 'c0' },
        chapterIndex: 0,
        manifestVersion: 'v1',
        sourceRuleVersion: 'r1',
        decodeRevision: 'identity-v1',
        pageId: 'p0',
        resourceRef: 'img-0',
        imageRevision: 'iv1',
        width: 100,
        height: 200,
      },
      targetPageOrdinal: 0,
      acceptApproximate: true,
      chapterTitle: 'Ch 1',
      mapping: 'approximate',
    },
  }]);
  let commitError: unknown;
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir: '/tmp/manga' }),
    start: async () => {},
    supportsCoreCapability: () => true,
    request: async (method: string) => {
      if (method === 'manga.sourceSwitch.operation.query.v1') {
        return {
          data: {
            head: null,
            receipt: null,
          },
        };
      }
      if (method === 'manga.sourceSwitch.commit.v2') throw commitError;
      throw new Error(`unexpected ${method}`);
    },
  };
  const intents = new MangaSourceSwitchIntents(runtime as never);

  // 1. Transient / pending / cold non-replay keeps record.
  fsState.files.set(intentPath, JSON.stringify(makeRecord()));
  const inspected = await intents.inspectMangaRecovery();
  assert.equal(inspected[0].fact, 'unknown');
  assert.equal(JSON.parse(fsState.files.get(intentPath) ?? '[]').length, 1);

  commitError = new BookRequestNotDispatchedError('cancelled');
  assert.equal((await intents.retryMangaRecovery(opId))?.fact, 'unknown');
  assert.equal(JSON.parse(fsState.files.get(intentPath) ?? '[]').length, 1);

  // 2. Deterministic INVALID_PARAMS rejection on replay clears the deadlocked intent cleanly.
  commitError = new ReaderCoreRequestError('manga.switch.commit', {
    error: { code: 'INVALID_PARAMS', message: 'target missing' },
  });
  assert.equal((await intents.retryMangaRecovery(opId))?.fact, 'rejected');
  assert.equal(JSON.parse(fsState.files.get(intentPath) ?? '[]').length, 0);
});
