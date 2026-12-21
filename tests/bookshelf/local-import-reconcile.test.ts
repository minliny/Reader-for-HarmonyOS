import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ATOMIC_FILE_FS_STUB,
} from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  READING_COMMON_SPECIFIERS,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'random' }),
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static isCurrent(owner) { return owner?.__current !== false; }
      }
    `,
    '/BookRequestScheduler': 'export class BookRequestNotDispatchedError extends Error {}',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/ReaderPublicFixtureScope': 'export function readerHostFilesDirectory(p) { return p; }',
    '/BundledBookSourceSupply': 'export async function sha256Hex() { return "0".repeat(64); }',
    '/ReadingSessionGateway': `
      export class ReadingSessionGateway {
        static async loadLocalToc(owner, bookId) {
          return owner.__testLoadToc(bookId);
        }
      }
    `,
  },
});

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { BookshelfOperationOwner } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
hooks.deregister();

const defaultFilter = { readingState: 'all', sourceKind: 'all' };
const SAMPLE_LOCAL_BOOK_TEXT = '第一章 开始\n正文内容非常完整，足以确保本地书籍解析成功。';

async function seedRealLocalBook(
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>,
  filesDir: string,
  bookId: string,
  title: string,
) {
  const stagedDir = join(filesDir, 'seeded');
  await mkdir(stagedDir, { recursive: true });
  const fileName = `${bookId.replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
  const filePath = join(stagedDir, fileName);
  await writeFile(filePath, SAMPLE_LOCAL_BOOK_TEXT, 'utf8');
  const parsed = await cli.request('import.parse', {
    kind: 'localBook',
    input: { bookId, fileName, filePath },
  });
  await cli.request('import.persist', {
    transactionId: `seed-${bookId}-${Date.now()}`,
    parsed: parsed.data,
  });
  await cli.request('bookshelf.add', {
    sourceId: 'local',
    bookId,
    title,
    author: 'Test Author',
  });
}

function createRealImportRuntime(options: {
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
  filesDir: string;
  selections?: Array<{ bookId: string; fileName: string }>;
  onShelfGet?: (bookId: string) => void;
  onBookshelfAdd?: (bookId: string, defaultCall: () => Promise<unknown>) => Promise<unknown>;
  onImportPersist?: (defaultCall: () => Promise<unknown>) => Promise<unknown>;
  onReleaseActiveStage?: (bookId: string) => void;
  onLoadToc?: (bookId: string, defaultCall: () => Promise<unknown>) => Promise<unknown>;
}) {
  let persistCalls = 0;
  const inputs = options.selections ?? [{ bookId: 'local-lost-ack-1', fileName: 'lost-ack-book.txt' }];
  const stagedDir = join(options.filesDir, 'staged');
  const committedDir = join(options.filesDir, 'committed');
  mkdirSync(stagedDir, { recursive: true });
  mkdirSync(committedDir, { recursive: true });

  return {
    __current: true,
    persistCalls: () => persistCalls,
    getUIAbilityContext: () => ({ filesDir: options.filesDir }),
    storageDirectory: () => options.filesDir,
    supportsCoreCapability: () => false,
    currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false,
    localBooks: {
      async selectLocalBookUris() { return undefined; },
      async stageSelectedLocalBookUri() { throw new Error('unexpected stageSelectedLocalBookUri in pre-staged fixture'); },
      async selectLocalBookInputs() {
        return inputs.map(item => {
          const stagedPath = join(stagedDir, item.fileName);
          writeFileSync(stagedPath, SAMPLE_LOCAL_BOOK_TEXT, 'utf8');
          return {
            state: 'ready',
            fileName: item.fileName,
            input: {
              bookId: item.bookId,
              stagedPath,
              fileName: item.fileName,
            },
          };
        });
      },
      async commitLocalBookInput(input: { fileName: string; stagedPath?: string }) {
        const committedPath = join(committedDir, input.fileName);
        writeFileSync(committedPath, SAMPLE_LOCAL_BOOK_TEXT, 'utf8');
        return { path: committedPath };
      },
      async discardLocalBookInput() {},
      releaseActiveLocalBookStage(input: { bookId: string }) {
        options.onReleaseActiveStage?.(input.bookId);
      },
      async rollbackLocalBookAsset() {},
    },
    async enqueuePendingLocalImportFinalize() {},
    async __testLoadToc(bookId: string) {
      const defaultLoad = async () => {
        const res = await options.cli.request('local_book.toc', { bookId });
        const rawEntries = (res.data['toc'] as Array<{ index?: number; title?: string; navigable?: boolean }> | undefined) ?? [];
        return {
          bookId,
          entries: rawEntries.map((entry, idx) => ({
            index: typeof entry.index === 'number' ? entry.index : idx,
            title: typeof entry.title === 'string' ? entry.title : `Ch ${idx + 1}`,
            navigable: entry.navigable ?? true,
          })),
        };
      };
      if (options.onLoadToc) return options.onLoadToc(bookId, defaultLoad);
      return defaultLoad();
    },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'import.parse') {
        const input = (params['input'] as Record<string, unknown> | undefined) ?? {};
        const bookId = String(input['bookId'] ?? '');
        const committedPath = join(committedDir, String(input['fileName'] ?? 'book.txt'));
        if (!existsSync(committedPath)) {
          writeFileSync(committedPath, SAMPLE_LOCAL_BOOK_TEXT, 'utf8');
        }
        return options.cli.request(method, {
          ...params,
          input: { ...input, bookId, filePath: committedPath },
        });
      }
      if (method === 'import.persist') {
        persistCalls += 1;
        if (options.onImportPersist) {
          return options.onImportPersist(() => options.cli.request(method, params));
        }
        return options.cli.request(method, params);
      }
      if (method === 'bookshelf.add' || method === 'bookshelf.upsert') {
        const bid = String(params['bookId'] ?? '');
        if (options.onBookshelfAdd) {
          return options.onBookshelfAdd(bid, () => options.cli.request(method, params));
        }
        throw new Error('RPC_TIMEOUT_ACK_LOST');
      }
      if (method === 'bookshelf.get') {
        options.onShelfGet?.(String(params['bookId'] ?? ''));
        return options.cli.request(method, params);
      }
      return options.cli.request(method, params);
    },
  };
}

test('R31: lost-ACK import settles to confirmed, restores canMutate, and removes persisted intent without re-importing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-confirmed-'));
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
    cli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    let commitAddBeforeLostAck = true;
    const runtime = createRealImportRuntime({
      cli,
      filesDir,
      onBookshelfAdd: async (_bookId, defaultCall) => {
        if (commitAddBeforeLostAck) {
          await defaultCall();
        }
        throw new Error('RPC_TIMEOUT_ACK_LOST');
      },
    });

    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    owner.presentImport(1, () => true, () => true);

    await owner.importFiles(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);
    const intentPath = join(filesDir, 'reader-bookshelf-local-import-intent-v1.json');
    assert.equal(existsSync(intentPath), true);

    commitAddBeforeLostAck = false;
    const reconciled = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(reconciled?.receipt.confirmation, 'confirmed');
    assert.equal(reconciled?.facts.canRetry, false);
    assert.equal(owner.canMutate(), true);
    assert.equal(runtime.persistCalls(), 1);
    assert.equal(existsSync(intentPath), false);
  } finally {
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('R31: lost-ACK import settles to undispatched and removes intent file when Core never wrote the book', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-undispatched-'));
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
    cli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const runtime = createRealImportRuntime({
      cli,
      filesDir,
      onBookshelfAdd: async () => {
        throw new Error('RPC_TIMEOUT_ACK_LOST');
      },
    });
    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    owner.presentImport(1, () => true, () => true);

    await owner.importFiles(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);

    const reconciled = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(reconciled?.receipt.confirmation, 'undispatched');
    assert.equal(reconciled?.facts.canRetry, false);
    assert.equal(owner.canMutate(), true);
    assert.equal(existsSync(join(filesDir, 'reader-bookshelf-local-import-intent-v1.json')), false);
  } finally {
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('R31: Core readback failure and partial multi-book batch both stay unknown instead of falsely confirming', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-partial-'));
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
    cli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    let failShelfRead = false;
    const runtime = createRealImportRuntime({
      cli,
      filesDir,
      selections: [
        { bookId: 'batch-book-1', fileName: 'b1.txt' },
        { bookId: 'batch-book-2', fileName: 'b2.txt' },
      ],
      onBookshelfAdd: async (bookId, defaultCall) => {
        if (bookId === 'batch-book-1') {
          await defaultCall();
        }
        throw new Error('RPC_TIMEOUT_ACK_LOST');
      },
      onShelfGet: () => {
        if (failShelfRead) throw new Error('SQLITE_BUSY');
      },
    });

    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    owner.presentImport(1, () => true, () => true);
    await owner.importFiles(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');

    // Case A: readback error -> stays unknown.
    failShelfRead = true;
    const readbackErr = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(readbackErr?.receipt.confirmation, 'unknown');
    assert.equal(readbackErr?.facts.canRetry, true);
    assert.equal(owner.canMutate(), false);

    // Case B: only 1 of 2 pending books is present and the persisted transactionId has no terminal receipt ->
    // per SPEC_2 §4.2 #1, both passes stay unknown instead of falsely settling to undispatched.
    failShelfRead = false;
    const partial = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(partial?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);
    const stillUnknown = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(stillUnknown?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);

    // Case C: per SPEC_2 §4.2 #5, existedBeforeImport=true cannot be confirmed solely from shelf existence.
    const existedBookId = 'existed-book-1';
    await seedRealLocalBook(cli, filesDir, existedBookId, 'Existing Book');
    await writeFile(
      join(filesDir, 'reader-bookshelf-local-import-intent-v1.json'),
      JSON.stringify({ version: 1, targets: [{ bookId: existedBookId, existedBeforeImport: true }] }),
      'utf8',
    );
    await owner.recoverRemoval(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);
  } finally {
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('R31: cold restart recovers persisted local import intent from disk via recoverRemoval and settles cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-cold-'));
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  let seedCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  let freshCli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
    seedCli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const bookId = 'local-cold-recover-1';
    await seedRealLocalBook(seedCli, filesDir, bookId, 'Recovered Cold Book');
    await seedCli.close();

    const intentPath = join(filesDir, 'reader-bookshelf-local-import-intent-v1.json');
    await writeFile(
      intentPath,
      JSON.stringify({ version: 1, targets: [{ bookId, existedBeforeImport: false }] }),
      'utf8',
    );

    freshCli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const freshRuntime = createRealImportRuntime({
      cli: freshCli,
      filesDir,
    });

    const freshOwner = new BookshelfOperationOwner(freshRuntime as unknown as ReaderRuntimeOwner);
    freshOwner.observe(1, () => {});
    await freshOwner.recoverRemoval(defaultFilter, () => true);

    assert.equal(freshOwner.current().action, 'import');
    assert.equal(freshOwner.current().receipt?.receipt.confirmation, 'confirmed');
    assert.equal(freshOwner.canMutate(), true);
    assert.equal(existsSync(intentPath), false);
    const persisted = await readFile(intentPath, 'utf8').catch(() => undefined);
    assert.equal(persisted, undefined);
  } finally {
    await seedCli?.close();
    await freshCli?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('R04 & R08: lost-ACK import.persist releases active stage lock, and existedBeforeImport unreadable book settles to undispatched while TOC io_error stays unknown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r04-r08-'));
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
    cli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });

    // 1. R04: importPreparedSelections releases active stage lock when import.persist loses ACK (recoveryPending=true).
    const releasedIds: string[] = [];
    const importRuntime = createRealImportRuntime({
      cli,
      filesDir,
      selections: [{ bookId: 'r04-persist-lost', fileName: 'r04.txt' }],
      onImportPersist: async () => {
        throw new Error('RPC_TIMEOUT_PERSIST_LOST');
      },
      onReleaseActiveStage: (bookId) => {
        releasedIds.push(bookId);
      },
    });
    const importOwner = new BookshelfOperationOwner(importRuntime as unknown as ReaderRuntimeOwner);
    importOwner.observe(1, () => {});
    importOwner.presentImport(1, () => true, () => true);
    await importOwner.importFiles(defaultFilter, () => true);
    assert.deepEqual(releasedIds, ['r04-persist-lost']);
    assert.equal(importOwner.current().receipt?.receipt.confirmation, 'unknown');

    // 2. R08: existedBeforeImport=true on existing book with empty TOC settles to undispatched (unblocking canMutate),
    // while TOC I/O error stays unknown and keeps canMutate=false.
    const intentPath = join(filesDir, 'reader-bookshelf-local-import-intent-v1.json');
    const existingBookId = 'r08-existing-empty-toc';
    await cli.request('bookshelf.add', {
      sourceId: 'local',
      bookId: existingBookId,
      title: 'Missing Original Shelf Book',
      author: 'Author',
    });
    let tocFail = true;
    const r08Runtime = createRealImportRuntime({
      cli,
      filesDir,
      onLoadToc: async () => {
        if (tocFail) throw new Error('SQLITE_BUSY_TOC');
        return { bookId: existingBookId, entries: [] };
      },
    });
    await writeFile(
      intentPath,
      JSON.stringify({ version: 1, targets: [{ bookId: existingBookId, existedBeforeImport: true }] }),
      'utf8',
    );
    const r08Owner = new BookshelfOperationOwner(r08Runtime as unknown as ReaderRuntimeOwner);
    r08Owner.observe(1, () => {});

    await r08Owner.recoverRemoval(defaultFilter, () => true);
    assert.equal(r08Owner.current().receipt?.receipt.confirmation, 'unknown');
    assert.equal(r08Owner.canMutate(), false);
    assert.equal(existsSync(intentPath), true);

    tocFail = false;
    const settled = await r08Owner.reconcile(r08Owner.current().generation, defaultFilter, () => true);
    assert.equal(settled?.receipt.confirmation, 'undispatched');
    assert.equal(r08Owner.canMutate(), true);
    assert.equal(existsSync(intentPath), false);
  } finally {
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('S-P0-2 (real Core): undispatched local-import reconcile verifies local_book.original.reclaim.verify and fails closed on blockers/errors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-s-p0-2-reclaim-'));
  const filesDir = join(dir, 'host-files');
  const dataDirectory = join(dir, 'core-data');
  const booksDir = join(filesDir, 'reader-import', 'books');
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  try {
    await Promise.all([
      mkdir(booksDir, { recursive: true }),
      mkdir(dataDirectory, { recursive: true }),
    ]);
    cli = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
    });
    const activeCli = cli;
    const shaOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

    const { LocalBookImportGateway } = await import(
      '../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts'
    );

    const makeRuntime = (overrides?: {
      onReclaimVerify?: (params: Record<string, unknown>, call: () => Promise<unknown>) => Promise<unknown>;
    }) => {
      const verifyCalls: Array<Record<string, unknown>> = [];
      const released: string[] = [];
      const runtime = {
        __current: true,
        verifyCalls,
        released,
        getUIAbilityContext: () => ({ filesDir }),
        supportsCoreCapability: () => false,
        releaseLocalBookAsset: async (
          bookId: string,
          _originalLibrary?: () => boolean,
          beforeUnlink?: () => Promise<boolean>,
        ) => {
          if (beforeUnlink !== undefined && !(await beforeUnlink())) return;
          released.push(bookId);
          const hash = bookId.replace(/^local:/, '');
          await rm(join(booksDir, `${hash}.source`), { force: true });
        },
        async __testLoadToc(bookId: string) {
          const res = await activeCli.request('local_book.toc', { bookId });
          const rawEntries = (res.data['toc'] as Array<{ index?: number; title?: string; navigable?: boolean }> | undefined) ?? [];
          return {
            bookId,
            entries: rawEntries.map((entry, idx) => ({
              index: typeof entry.index === 'number' ? entry.index : idx,
              title: typeof entry.title === 'string' ? entry.title : `Ch ${idx + 1}`,
              navigable: entry.navigable ?? true,
            })),
          };
        },
        request: async (method: string, params: Record<string, unknown> = {}) => {
          if (method === 'local_book.original.reclaim.verify') {
            verifyCalls.push({ ...params });
            if (overrides?.onReclaimVerify) {
              return overrides.onReclaimVerify(params, () => activeCli.request(method, params));
            }
          }
          return activeCli.request(method, params);
        },
      };
      return runtime;
    };

    // 1. Zero-reference orphan .source -> real Core returns reclaimable=true, blockers=[] -> safely deleted!
    const orphanSha = shaOf('zero-ref orphan bytes');
    const orphanBookId = `local:${orphanSha}`;
    const orphanPath = join(booksDir, `${orphanSha}.source`);
    await writeFile(orphanPath, 'zero-ref orphan bytes', 'utf8');
    const cleanRt = makeRuntime();
    const cleanGw = new LocalBookImportGateway(cleanRt as unknown as ReaderRuntimeOwner);
    const cleanResult = await cleanGw.reconcilePendingImportDetailed([{ bookId: orphanBookId, existedBeforeImport: false }]);
    assert.equal(cleanResult.confirmation, 'undispatched');
    assert.deepEqual(cleanRt.verifyCalls, [{ bookId: orphanBookId, sha256: orphanSha }]);
    assert.deepEqual(cleanRt.released, [orphanBookId]);
    assert.equal(existsSync(orphanPath), false);

    // 2. Book referenced by bookshelf (even with empty TOC / existedBeforeImport=true) -> fail-closed keep!
    const shelfSha = shaOf('shelf-referenced original');
    const shelfBookId = `local:${shelfSha}`;
    const shelfPath = join(booksDir, `${shelfSha}.source`);
    await writeFile(shelfPath, 'shelf-referenced original', 'utf8');
    await activeCli.request('bookshelf.add', {
      sourceId: 'local',
      bookId: shelfBookId,
      title: 'Referenced Shelf Book',
      author: 'Author',
    });
    const shelfRt = makeRuntime();
    const shelfGw = new LocalBookImportGateway(shelfRt as unknown as ReaderRuntimeOwner);
    const shelfResult = await shelfGw.reconcilePendingImportDetailed([{ bookId: shelfBookId, existedBeforeImport: true }]);
    assert.equal(shelfResult.confirmation, 'unknown');
    assert.deepEqual(shelfRt.verifyCalls, []);
    assert.deepEqual(shelfRt.released, []);
    assert.equal(existsSync(shelfPath), true);

    // 3. Book referenced by unfinalized Core import.persist receipt (absent from bookshelf) -> real Core blockers -> keep!
    const pendingSha = shaOf('第一章 开始\n未完成 finalize 的本地书原文件必须保留。');
    const pendingBookId = `local:${pendingSha}`;
    const pendingPath = join(booksDir, `${pendingSha}.source`);
    await writeFile(pendingPath, '第一章 开始\n未完成 finalize 的本地书原文件必须保留。', 'utf8');
    const parsedPending = await activeCli.request('import.parse', {
      kind: 'localBook',
      input: { bookId: pendingBookId, fileName: 'pending.txt', filePath: pendingPath },
    });
    const persistedPending = await activeCli.request('import.persist', {
      transactionId: `s-p0-2-pending-${Date.now()}`,
      parsed: parsedPending.data,
    });
    const pendingRt = makeRuntime();
    const pendingGw = new LocalBookImportGateway(pendingRt as unknown as ReaderRuntimeOwner);
    const pendingResult = await pendingGw.reconcilePendingImportDetailed([{ bookId: pendingBookId, existedBeforeImport: false }]);
    assert.equal(pendingResult.confirmation, 'undispatched');
    assert.deepEqual(pendingRt.verifyCalls, [{ bookId: pendingBookId, sha256: pendingSha }]);
    assert.deepEqual(pendingRt.released, []);
    assert.equal(existsSync(pendingPath), true);

    // After import.rollback, retired alias tombstones (`active = 0`) remain for
    // identity history and embed `book_id`/`sha256` in `payload`; both
    // `{ bookId }` and `{ bookId, sha256 }` must return reclaimable=true and
    // let the Host safely delete the unreferenced `.source` file.
    await activeCli.request('import.rollback', { rollbackToken: persistedPending.data['rollbackToken'] });
    const bookIdOnlyAfterRollback = await activeCli.request('local_book.original.reclaim.verify', { bookId: pendingBookId });
    assert.equal(bookIdOnlyAfterRollback.data['reclaimable'], true);
    const bothAfterRollback = await activeCli.request('local_book.original.reclaim.verify', {
      bookId: pendingBookId,
      sha256: pendingSha,
    });
    assert.equal(bothAfterRollback.data['reclaimable'], true);
    assert.deepEqual(bothAfterRollback.data['blockers'], []);
    const afterRollbackRt = makeRuntime();
    const afterRollbackGw = new LocalBookImportGateway(afterRollbackRt as unknown as ReaderRuntimeOwner);
    const afterRollbackResult = await afterRollbackGw.reconcilePendingImportDetailed([{ bookId: pendingBookId, existedBeforeImport: false }]);
    assert.equal(afterRollbackResult.confirmation, 'undispatched');
    assert.deepEqual(afterRollbackRt.verifyCalls, [{ bookId: pendingBookId, sha256: pendingSha }]);
    assert.deepEqual(afterRollbackRt.released, [pendingBookId]);
    assert.equal(existsSync(pendingPath), false);

    // 4. Restored-archive / malformed response / RPC error -> fail-closed keep!
    const guardedSha = shaOf('guarded by archive or error');
    const guardedBookId = `local:${guardedSha}`;
    const guardedPath = join(booksDir, `${guardedSha}.source`);
    await writeFile(guardedPath, 'guarded by archive or error', 'utf8');
    for (const mode of ['error', 'archive_blocker', 'not_reclaimable_empty_blockers', 'missing_revision', 'mismatched_sha'] as const) {
      const rt = makeRuntime({
        onReclaimVerify: async () => {
          if (mode === 'error') throw new Error('READ_POOL_UNAVAILABLE');
          if (mode === 'archive_blocker') {
            return {
              data: {
                bookId: guardedBookId,
                sha256: guardedSha,
                reclaimable: false,
                checkedRevision: 'rev-2',
                blockers: [{ category: 'restored_local_position_archives', source: 'restored_local_position_archives', reason: 'referenced' }],
              },
            };
          }
          if (mode === 'not_reclaimable_empty_blockers') {
            return {
              data: { bookId: guardedBookId, sha256: guardedSha, reclaimable: false, checkedRevision: 'rev-2', blockers: [] },
            };
          }
          if (mode === 'missing_revision') {
            return {
              data: { bookId: guardedBookId, sha256: guardedSha, reclaimable: true, checkedRevision: '', blockers: [] },
            };
          }
          return {
            data: { bookId: guardedBookId, sha256: 'f'.repeat(64), reclaimable: true, checkedRevision: 'rev-2', blockers: [] },
          };
        },
      });
      const gw = new LocalBookImportGateway(rt as unknown as ReaderRuntimeOwner);
      const result = await gw.reconcilePendingImportDetailed([{ bookId: guardedBookId, existedBeforeImport: false }]);
      assert.equal(result.confirmation, 'undispatched', mode);
      assert.deepEqual(rt.released, [], mode);
      assert.equal(existsSync(guardedPath), true, mode);
    }
  } finally {
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
