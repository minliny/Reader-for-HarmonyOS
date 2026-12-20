import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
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
const { BookshelfFlowGateway, BookshelfOperationOwner } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts'
);
const { projectPersistedReceipt } = await import(
  '../../entry/src/main/ets/app/ReaderPersistedReceiptProjection.ts'
);
hooks.deregister();

const defaultFilter = { readingState: 'all', sourceKind: 'all' };
const SAMPLE_LOCAL_BOOK_TEXT = '第一章 开始\n正文内容非常完整，足以确保本地书籍解析成功。';
const INTENT_FILE = 'reader-bookshelf-local-import-intent-v1.json';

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

interface RuntimeOptions {
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
  filesDir?: string;
  selections?: Array<{ bookId: string; fileName: string }>;
  onBookshelfAdd?: (bookId: string, defaultCall: () => Promise<unknown>) => Promise<unknown>;
  onLoadToc?: (bookId: string, defaultCall: () => Promise<unknown>) => Promise<unknown>;
  onRequest?: (method: string, params: Record<string, unknown>, defaultCall: () => Promise<unknown>) => Promise<unknown> | undefined;
  readLibraryBackupIdentity?: () => Promise<{ libraryId: string; writerInstanceId: string } | undefined>;
  hasContext?: boolean;
}

function createRuntime(options: RuntimeOptions) {
  const filesDir = options.filesDir ?? join(tmpdir(), 'unused-n11-files');
  const inputs = options.selections ?? [{ bookId: 'local-lost-ack-1', fileName: 'lost-ack-book.txt' }];
  const stagedDir = join(filesDir, 'staged');
  const committedDir = join(filesDir, 'committed');
  if (options.hasContext !== false) {
    mkdirSync(stagedDir, { recursive: true });
    mkdirSync(committedDir, { recursive: true });
  }
  const runtime: Record<string, unknown> = {
    __current: true,
    getUIAbilityContext: () => (options.hasContext === false ? undefined : { filesDir }),
    storageDirectory: () => filesDir,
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
            input: { bookId: item.bookId, stagedPath, fileName: item.fileName },
          };
        });
      },
      async commitLocalBookInput(input: { fileName: string; stagedPath?: string }) {
        const committedPath = join(committedDir, input.fileName);
        writeFileSync(committedPath, SAMPLE_LOCAL_BOOK_TEXT, 'utf8');
        return { path: committedPath };
      },
      async discardLocalBookInput() {},
      releaseActiveLocalBookStage() {},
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
      const defaultCall = async (): Promise<unknown> => {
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
        if (method === 'bookshelf.add' || method === 'bookshelf.upsert') {
          const bid = String(params['bookId'] ?? '');
          if (options.onBookshelfAdd) {
            return options.onBookshelfAdd(bid, () => options.cli.request(method, params));
          }
          throw new Error('RPC_TIMEOUT_ACK_LOST');
        }
        return options.cli.request(method, params);
      };
      if (options.onRequest) {
        const custom = options.onRequest(method, params, defaultCall);
        if (custom !== undefined) return custom;
      }
      return defaultCall();
    },
  };
  if (options.readLibraryBackupIdentity !== undefined) {
    runtime['readLibraryBackupIdentity'] = options.readLibraryBackupIdentity;
  }
  return runtime;
}

async function withCore<T>(
  prefix: string,
  run: (
    cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>,
    filesDir: string,
  ) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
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
    return await run(cli, filesDir);
  } finally {
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test('N11: unavailable pending intent (corrupt payload / activation mismatch / missing filesDir) is not folded into absent', async () => {
  await withCore('reader-n11-unavailable-parse-', async (cli, filesDir) => {
    const runtime = createRuntime({ cli, filesDir });
    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    const intentPath = join(filesDir, INTENT_FILE);
    await writeFile(intentPath, '{broken-json', 'utf8');

    await owner.recoverRemoval(defaultFilter, () => true);

    const receipt = owner.current().receipt;
    assert.notEqual(receipt, undefined, 'unavailable record must restore a retryable receipt');
    assert.equal(receipt?.receipt.confirmation, 'unknown');
    assert.equal(receipt?.facts.canRetry, true);
    assert.match(receipt?.facts.message ?? '', /核对记录暂不可读/);
    assert.equal(owner.canMutate(), false);
    assert.equal(existsSync(intentPath), true, 'unavailable record must remain for retry');

    const bookId = 'n11-unavailable-recovered';
    await seedRealLocalBook(cli, filesDir, bookId, 'Recovered Book');
    await writeFile(intentPath, JSON.stringify({
      version: 1,
      targets: [{ bookId, existedBeforeImport: false }],
    }), 'utf8');
    const reconciled = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(reconciled?.receipt.confirmation, 'confirmed');
    assert.equal(reconciled?.facts.canRetry, false);
    assert.equal(owner.canMutate(), true);
    assert.equal(existsSync(intentPath), false);
  });

  await withCore('reader-n11-unavailable-activation-', async (cli, filesDir) => {
    const runtime = createRuntime({
      cli,
      filesDir,
      readLibraryBackupIdentity: async () => ({ libraryId: 'library-new', writerInstanceId: 'writer-new' }),
    });
    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    await writeFile(join(filesDir, INTENT_FILE), JSON.stringify({
      version: 1,
      libraryId: 'library-old',
      writerInstanceId: 'writer-old',
      targets: [{ bookId: 'n11-old-library-book', existedBeforeImport: false }],
    }), 'utf8');

    await owner.recoverRemoval(defaultFilter, () => true);

    const receipt = owner.current().receipt;
    assert.notEqual(receipt, undefined);
    assert.equal(receipt?.receipt.confirmation, 'unknown');
    assert.equal(receipt?.facts.canRetry, true);
    assert.match(receipt?.facts.message ?? '', /核对记录暂不可读/);
  });

  await withCore('reader-n11-unavailable-filesdir-', async (cli, filesDir) => {
    const runtime = createRuntime({ cli, filesDir, hasContext: false });
    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    await writeFile(join(filesDir, INTENT_FILE), JSON.stringify({
      version: 1,
      targets: [{ bookId: 'n11-missing-filesdir-book', existedBeforeImport: false }],
    }), 'utf8');

    await owner.recoverRemoval(defaultFilter, () => true);

    const receipt = owner.current().receipt;
    assert.notEqual(receipt, undefined);
    assert.equal(receipt?.receipt.confirmation, 'unknown');
    assert.equal(receipt?.facts.canRetry, true);
    assert.match(receipt?.facts.message ?? '', /核对记录暂不可读/);
  });
});

test('N11: unresolved pending keeps retryable state with accurate count message and readback failure preserves refreshError', async () => {
  await withCore('reader-n11-unresolved-', async (cli, filesDir) => {
    const bookId = 'n11-unresolved-book';
    let tocFail = true;
    let listFail = false;
    const runtime = createRuntime({
      cli,
      filesDir,
      selections: [{ bookId, fileName: 'unresolved.txt' }],
      onBookshelfAdd: async (_bookId, defaultCall) => {
        await defaultCall();
        throw new Error('RPC_TIMEOUT_ACK_LOST');
      },
      onLoadToc: async (_bookId, defaultCall) => {
        if (tocFail) throw new Error('SQLITE_BUSY_TOC');
        return defaultCall();
      },
      onRequest: (method, _params, defaultCall) => {
        if (listFail && method === 'bookshelf.list') {
          return Promise.reject(new Error('SQLITE_BUSY_LIST'));
        }
        return undefined;
      },
    });
    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    owner.presentImport(1, () => true, () => true);
    await owner.importFiles(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');
    const intentPath = join(filesDir, INTENT_FILE);
    assert.equal(existsSync(intentPath), true);

    const unresolved = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(unresolved?.receipt.confirmation, 'unknown');
    assert.equal(unresolved?.facts.canRetry, true);
    assert.match(unresolved?.facts.message ?? '', /还有 1 本/);
    assert.equal(owner.canMutate(), false);
    assert.equal(existsSync(intentPath), true);

    listFail = true;
    const readbackFailed = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(readbackFailed?.receipt.confirmation, 'unknown');
    assert.equal(readbackFailed?.facts.canRetry, true);
    assert.notEqual(readbackFailed?.refreshError, undefined);
    assert.match(readbackFailed?.facts.message ?? '', /还有 1 本/);
    assert.equal(owner.canMutate(), false);

    listFail = false;
    tocFail = false;
    const settled = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(settled?.receipt.confirmation, 'confirmed');
    assert.equal(settled?.facts.canRetry, false);
    assert.equal(owner.canMutate(), true);
    assert.equal(existsSync(intentPath), false);
  });
});

test('N11: gateway.reconcile equivalent entry converges loaded pending to confirmed/undispatched and clears pending', async () => {
  await withCore('reader-n11-gateway-resolved-', async (cli, filesDir) => {
    const confirmedBookId = 'n11-gateway-confirmed';
    await seedRealLocalBook(cli, filesDir, confirmedBookId, 'Gateway Confirmed');
    const runtime = createRuntime({ cli, filesDir });
    const gateway = new BookshelfFlowGateway(runtime as unknown as ReaderRuntimeOwner, defaultFilter);
    const unknownReceipt = projectPersistedReceipt({
      confirmation: 'unknown',
      readback: 'idle',
      generation: 1,
      canRetry: true,
      message: '等待核对',
    });

    let settledCalls = 0;
    const confirmed = await gateway.reconcile(unknownReceipt, 1, () => true, {
      read: async () => ({ status: 'loaded', targets: [{ bookId: confirmedBookId, existedBeforeImport: false }] }),
      narrow: async () => {},
      settle: async () => { settledCalls += 1; },
    });
    assert.equal(confirmed.receipt.confirmation, 'confirmed');
    assert.equal(confirmed.receipt.readback, 'succeeded');
    assert.equal(confirmed.facts.canRetry, false);
    assert.equal(settledCalls, 1);

    const undispatched = await gateway.reconcile(unknownReceipt, 1, () => true, {
      read: async () => ({ status: 'loaded', targets: [{ bookId: 'n11-gateway-absent', existedBeforeImport: false }] }),
      narrow: async () => {},
      settle: async () => { settledCalls += 1; },
    });
    assert.equal(undispatched.receipt.confirmation, 'undispatched');
    assert.equal(undispatched.receipt.readback, 'succeeded');
    assert.equal(undispatched.facts.canRetry, false);
    assert.equal(undispatched.facts.fact, 'notDispatched');
    assert.equal(settledCalls, 2);
  });
});

test('N11: absent pending record converges to undispatched on readback success and stays retryable on readback failure', async () => {
  await withCore('reader-n11-absent-', async (cli, filesDir) => {
    let listFail = false;
    const runtime = createRuntime({
      cli,
      filesDir,
      onRequest: (method) => {
        if (listFail && method === 'bookshelf.list') return Promise.reject(new Error('SQLITE_BUSY_LIST'));
        return undefined;
      },
    });
    const gateway = new BookshelfFlowGateway(runtime as unknown as ReaderRuntimeOwner, defaultFilter);
    const unknownReceipt = projectPersistedReceipt({
      confirmation: 'unknown',
      readback: 'idle',
      generation: 1,
      canRetry: true,
      message: '等待核对',
    });
    const absentPort = {
      read: async () => ({ status: 'absent' as const }),
      narrow: async () => {},
      settle: async () => { assert.fail('absent record has nothing to clear'); },
    };

    const settled = await gateway.reconcile(unknownReceipt, 1, () => true, absentPort);
    assert.equal(settled.receipt.confirmation, 'undispatched');
    assert.notEqual(settled.receipt.confirmation, 'confirmed');
    assert.equal(settled.receipt.readback, 'succeeded');
    assert.equal(settled.facts.canRetry, false);
    assert.match(settled.facts.message ?? '', /未找到待核对的导入记录/);

    listFail = true;
    const failed = await gateway.reconcile(unknownReceipt, 1, () => true, absentPort);
    assert.equal(failed.receipt.confirmation, 'unknown');
    assert.equal(failed.receipt.readback, 'failed');
    assert.equal(failed.facts.canRetry, true);
    assert.notEqual(failed.refreshError, undefined);
    assert.match(failed.facts.message ?? '', /书架刷新失败/);
  });
});
