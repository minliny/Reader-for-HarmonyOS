import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const fsFiles = new Map<string, string>();
const unlinked: string[] = [];
(globalThis as Record<string, unknown>).__wave8DownloadFs = { fsFiles, unlinked };

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': `export default {
      generateRandomUUID: () => "11111111-2222-4234-8123-123456789abc",
      TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
    };`,
    '@ohos.file.fs': `
      const state = globalThis.__wave8DownloadFs;
      export default {
        OpenMode: { READ_ONLY: 0, READ_WRITE: 2 },
        AtomicFile: class {
          constructor(path) { this.path = path; this.buf = ''; }
          startWrite() {
            const self = this;
            return {
              bytesWritten: 0,
              on() {},
              end(raw, _enc, cb) {
                self.buf = raw === undefined ? '' : String(raw);
                this.bytesWritten = new globalThis.TextEncoder().encode(self.buf).byteLength;
                cb();
              },
            };
          }
          finishWrite() { state.fsFiles.set(this.path, this.buf); }
          failWrite() {}
        },
        async access(path) { return state.fsFiles.has(path); },
        async stat(path) {
          if (state.fsFiles.has(path)) {
            const text = state.fsFiles.get(path);
            return { size: text.length, mtimeNs: 1n, ctimeNs: 1n, ino: 2n, isFile: () => true, isDirectory: () => false };
          }
          const err = new Error('ENOENT'); err.code = 13900002; throw err;
        },
        async mkdir() {},
        async readText(path) {
          if (state.fsFiles.has(path)) return state.fsFiles.get(path);
          const err = new Error('ENOENT'); err.code = 13900002; throw err;
        },
        async unlink(path) { state.unlinked.push(path); state.fsFiles.delete(path); },
        async open() { return { fd: 1 }; },
        async fsync() {},
        async close() {},
      };
    `,
  },
});

const { SharedDownloadStorageGateway } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadStorageGateway.ts');
const { SharedDownloadCoordinator } = await import('../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts');
const { ReaderWriteEvidence } = await import('../../entry/src/main/ets/app/ReaderWriteEvidence.ts');
hooks.deregister();

test('H-4163-11: cleanupSettingsText keeps phase=core_confirmed on host delete failure and confirmSettings runs only after retry succeeds', async () => {
  fsFiles.clear();
  unlinked.length = 0;

  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const f1 = { owners: [], live: false, external: false, path: '/files/ch1.webp', physicalKey: '1:1', mtime: '1', size: 10, textOwner: ch1 };
  const f2 = { owners: [], live: false, external: false, path: '/files/ch2.webp', physicalKey: '1:2', mtime: '1', size: 10, textOwner: ch2 };
  let ch1Protected = true;
  let page = 0;
  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };

  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: '/files' }),
    protectsDownloadStorageChapter: (chapter: { chapterIndex: number }) => chapter.chapterIndex === 1 && ch1Protected,
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string) {
      if (method === 'cache.storage.summary') return { data: base };
      if (method === 'cache.storage.cleanup') {
        page += 1;
        if (page === 1) return { data: { ...base, hasMore: true, removedChapters: [ch1], removedContentBytes: 10 } };
        return { data: { ...base, hasMore: false, removedChapters: [ch2], removedContentBytes: 10 } };
      }
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files: [f1, f2], writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: [[f1], [f2]], availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async (_s: string, _b: string, idx: number) => {
      if (idx === 1 && ch1Protected) throw new Error('HOST_PROTECTED');
    },
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 1, deletedBytes: 10 }),
  } as never);

  const initial = await gateway.cleanupSettingsText(new ReaderWriteEvidence(), () => true);
  assert.equal(initial.cleanupError, 'TEXT_CACHE_CLEANUP_PARTIAL');
  assert.equal(initial.removedContentBytes, 20);

  const journalPath = '/files/reader-offline/storage-cleanup-journal-v1.json';
  const savedAfterFailure = JSON.parse(fsFiles.get(journalPath) ?? '{}') as {
    settings?: { phase?: string; pendingHostChapters?: Array<{ chapterIndex: number }> };
  };
  assert.equal(savedAfterFailure.settings?.phase, 'core_confirmed');
  assert.deepEqual(savedAfterFailure.settings?.pendingHostChapters?.map((c) => c.chapterIndex), [1]);

  // Now unprotect ch1 and reconcile: should retry ch1 and confirm.
  ch1Protected = false;
  const reconciled = await gateway.reconcileSettingsTextCleanup(() => true, true);
  assert.equal(reconciled?.cleanupError, undefined);
  assert.equal(reconciled?.removedContentBytes, 20);
  const settled = JSON.parse(fsFiles.get(journalPath) ?? '{}') as { settings?: { phase?: string } };
  assert.equal(settled.settings?.phase, 'confirmed');
});

test('H-4126-3: projectImages preserves complete per-chapter fileTokens and cleanupParams caps wire batches at <=4096 tokens cleanly', async () => {
  const ch1 = { sourceId: 's', bookId: 'b', chapterIndex: 1 };
  const ch2 = { sourceId: 's', bookId: 'b', chapterIndex: 2 };
  const files: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 3000; i += 1) {
    files.push({ owners: [], live: false, external: false, path: `/files/1/${i}.webp`, physicalKey: `1:${i}`, mtime: '1', size: 4, textOwner: ch1 });
  }
  for (let i = 0; i < 3000; i += 1) {
    files.push({ owners: [], live: false, external: false, path: `/files/2/${i}.webp`, physicalKey: `2:${i}`, mtime: '1', size: 4, textOwner: ch2 });
  }

  const base = {
    totalBytes: 0, retainedBytes: 0, automaticBytes: 0, cleanableBytes: 0,
    protectedChapters: [], removedChapters: [], completedQueueChapters: [], completedQueueHasMore: false,
  };
  const gateway = new SharedDownloadStorageGateway({
    getUIAbilityContext: () => ({ filesDir: '/files' }),
    async readDownloadStorageBindings() { return { retainedChapters: [], protectedChapters: [] }; },
    async request(method: string) {
      if (method === 'cache.storage.summary') return { data: base };
      throw new Error(`unexpected ${method}`);
    },
  } as never, {
    setStorageLimits() {},
    mangaStorageCapacity: async () => ({ freeBytes: 64 * 1024 * 1024, cacheBudgetBytes: 1024, systemReserveBytes: 0 }),
    captureReadingStorageInventory: async () => ({ files, writeRevision: 0 }),
    readingStorageFacts: async () => ({ physicalFiles: files.map((f) => [f]), availableBytes: 64 * 1024 * 1024, mangaClass: () => undefined }),
    isReadingStorageInventoryCurrent: () => true,
    clearChapter: async () => {},
    readingStorageCleanupReceipt: async () => ({ deletedFiles: 0, deletedBytes: 0 }),
  } as never);

  const internal = gateway as unknown as {
    storageView: () => Promise<{ images: { chapters: Array<{ chapterIndex: number; fileTokens?: string[] }> } }>;
    cleanupParams: (view: unknown, forCleanup: boolean) => {
      params: { hostImageChapters: Array<{ chapterIndex: number; fileTokens?: string[] }>; protectedChapters: Array<{ chapterIndex: number }> };
      tokenOverflowDeferred: boolean;
    };
  };
  const view = await internal.storageView();
  // Neither chapter lost tokens to mid-chapter truncation.
  assert.equal(view.images.chapters.find((c) => c.chapterIndex === 1)?.fileTokens?.length, 3000);
  assert.equal(view.images.chapters.find((c) => c.chapterIndex === 2)?.fileTokens?.length, 3000);

  const packed = internal.cleanupParams(view, true);
  assert.equal(packed.tokenOverflowDeferred, true);
  const wireTokens = packed.params.hostImageChapters.reduce((sum, c) => sum + (c.fileTokens?.length ?? 0), 0);
  assert.equal(wireTokens, 3000);
  assert.ok(packed.params.protectedChapters.some((c) => c.chapterIndex === 2));
});

test('H-4163-12 & H-4163-13: SharedDownloadCoordinator admits null bookSourceType and releases cleared-prefix legacy protection on mid-loop failure', async () => {
  const releasedLegacy: Array<{ sourceId: string; bookId: string; indexes: number[] | undefined }> = [];
  const runtime = {
    async request(method: string) {
      if (method === 'source.list') {
        return {
          data: {
            sources: [{
              sourceId: 'src-null-type',
              name: 'Plain Text Source',
              baseUrl: 'https://example.test',
              bookSource: { bookSourceType: null },
            }],
          },
        };
      }
      if (method === 'cache.download.queue' || method === 'cache.download.status') {
        return { data: { queue: [], chapters: [], hasMore: false } };
      }
      throw new Error(`unexpected ${method}`);
    },
    async waitForDownloadStorageIdle() {},
    async releaseLegacyDownloadProtection(sourceId: string, bookId: string, indexes?: number[]) {
      releasedLegacy.push({ sourceId, bookId, indexes });
    },
  };

  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true);
  // H-4163-12: null bookSourceType is treated as Legado text source (0), not rejected.
  const kind = await (coordinator as unknown as { sourceKind(sourceId: string): Promise<string> }).sourceKind('src-null-type');
  assert.equal(kind, 'text');

  // H-4163-13: mid-loop clearChapter failure still releases legacy protection for cleared prefix [0].
  const book = { sourceId: 'src-null-type', bookId: 'b1', title: 'Book', author: 'A', addedAt: 1, contentKind: 'text' as const };
  const session = {
    identity: { sourceId: 'src-null-type', bookId: 'b1' },
    contentKind: 'text',
    entries: [
      { index: 0, title: 'C1', url: 'https://example.test/1', navigable: true },
      { index: 1, title: 'C2', url: 'https://example.test/2', navigable: true },
    ],
  };
  const internalCoord = coordinator as unknown as {
    restore: () => Promise<void>;
    resolve: () => Promise<unknown>;
    controlSelected: () => Promise<void>;
    offline: { clearChapter: (_s: unknown, idx: number) => Promise<void> };
  };
  internalCoord.restore = async () => {};
  internalCoord.resolve = async () => session;
  internalCoord.controlSelected = async () => {};
  internalCoord.offline = {
    clearChapter: async (_s: unknown, idx: number) => {
      if (idx === 1) throw new Error('DISK_ERROR_AT_CH1');
    },
  };

  await assert.rejects(() => coordinator.operate('delete', { book, chapterIndexes: [0, 1] }), /DISK_ERROR_AT_CH1/);
  assert.deepEqual(releasedLegacy, [{ sourceId: 'src-null-type', bookId: 'b1', indexes: [0] }]);
});
