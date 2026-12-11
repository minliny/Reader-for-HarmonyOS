import assert from 'node:assert/strict';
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

    // Case B: only 1 of 2 pending books is present -> pass 1 returns unknown while narrowing remaining targets,
    // and pass 2 settles the remaining absent book to undispatched cleanly without permanent unknown lock.
    failShelfRead = false;
    const partial = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(partial?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);
    const settledRemaining = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(settledRemaining?.receipt.confirmation, 'undispatched');
    assert.equal(owner.canMutate(), true);

    // Case C: existedBeforeImport=true settles to confirmed when readable on shelf without permanent unknown lock.
    const existedBookId = 'existed-book-1';
    await seedRealLocalBook(cli, filesDir, existedBookId, 'Existing Book');
    await writeFile(
      join(filesDir, 'reader-bookshelf-local-import-intent-v1.json'),
      JSON.stringify({ version: 1, targets: [{ bookId: existedBookId, existedBeforeImport: true }] }),
      'utf8',
    );
    await owner.recoverRemoval(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'confirmed');
    assert.equal(owner.canMutate(), true);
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
