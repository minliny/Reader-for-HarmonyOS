import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  READING_COMMON_SPECIFIERS,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': `
      import { readFile, unlink } from 'node:fs/promises';
      export default {
        OpenMode: { READ_ONLY: 0 },
        async open() { throw new Error('stubbed fs open'); },
        async read() { return 0; },
        async close() {},
        async readText(path) {
          try { return await readFile(path, 'utf8'); }
          catch (error) { throw error.code === 'ENOENT' ? { code: 13900002 } : error; }
        },
        async unlink(path) {
          try { await unlink(path); }
          catch (error) { throw error.code === 'ENOENT' ? { code: 13900002 } : error; }
        },
      };
    `,
    '@ohos.util': `
      import { randomUUID } from 'node:crypto';
      export default { generateRandomUUID: randomUUID };
    `,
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
    '/ReaderAtomicSnapshotFile': `
      import { open, rename } from 'node:fs/promises';
      export async function replaceReaderAtomicSnapshot(path, parent, raw) {
        const next = path + '.staged';
        const file = await open(next, 'w');
        try { await file.writeFile(raw); await file.sync(); } finally { await file.close(); }
        await rename(next, path);
        const dir = await open(parent);
        try { await dir.sync(); } finally { await dir.close(); }
      }
      export async function quarantineCorruptSnapshotFile(path, _parent) {
        try {
          await rename(path, path + '.corrupt-test');
        } catch (err) {
          if ((err)?.code !== 'ENOENT') throw err;
        }
      }
    `,
    '/BundledBookSourceSupply': 'export async function sha256Hex() { return "0".repeat(64); }',
    '/ReadingSessionGateway': `
      export class LocalReadingFlowGateway {
        constructor(owner) { this.owner = owner; }
        async loadToc(bookId) {
          return this.owner.__testLoadToc(bookId);
        }
      }
    `,
  },
});

const { BookshelfOperationOwner } = await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts');
hooks.deregister();

const defaultFilter = { readingState: 'all', sourceKind: 'all' };

function makeShelfBook(bookId: string, title: string) {
  return {
    sourceId: 'local',
    bookId,
    title,
    author: 'Test Author',
    addedAt: 100,
    sortIndex: 0,
    localOriginalMissing: false,
  };
}

function createMockImportRuntime(options: {
  filesDir: string;
  selections?: Array<{ bookId: string; fileName: string }>;
  getShelfBook: (bookId: string) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;
  listShelfBooks?: () => Promise<Array<Record<string, unknown>>> | Array<Record<string, unknown>>;
  tocForBook: (bookId: string) => Array<{ index: number; title: string; navigable?: boolean }>;
  failAddFor?: (bookId: string) => boolean;
}) {
  let persistCalls = 0;
  const inputs = options.selections ?? [{ bookId: 'local-lost-ack-1', fileName: 'lost-ack-book.txt' }];

  return {
    __current: true,
    persistCalls: () => persistCalls,
    getUIAbilityContext: () => ({ filesDir: options.filesDir }),
    storageDirectory: () => options.filesDir,
    supportsCoreCapability: () => false,
    async selectLocalBookInputs() {
      return inputs.map(item => ({
        state: 'ready',
        fileName: item.fileName,
        input: {
          bookId: item.bookId,
          stagedPath: join(tmpdir(), 'staged', item.fileName),
          fileName: item.fileName,
        },
      }));
    },
    async commitLocalBookInput(input: { fileName: string }) {
      return { path: join(tmpdir(), 'committed', input.fileName) };
    },
    async discardLocalBookInput() {},
    async rollbackLocalBookAsset() {},
    async enqueuePendingLocalImportFinalize() {},
    async __testLoadToc(bookId: string) {
      return { bookId, entries: options.tocForBook(bookId) };
    },
    async request(method: string, params: Record<string, unknown> = {}) {
      if (method === 'import.parse') {
        return {
          data: {
            preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } },
          },
        };
      }
      if (method === 'import.persist') {
        persistCalls += 1;
        const parsedInput = (params['parsed'] as Record<string, unknown> | undefined) ?? {};
        const bookId = inputs[Math.min(persistCalls - 1, inputs.length - 1)]?.bookId ?? 'local-lost-ack-1';
        void parsedInput;
        return {
          data: {
            rollbackToken: { id: `rb-${persistCalls}` },
            persisted: {
              kind: 'localBook',
              data: {
                book: {
                  bookId,
                  title: `Book ${bookId}`,
                  author: 'Test Author',
                },
              },
            },
          },
        };
      }
      if (method === 'bookshelf.add' || method === 'bookshelf.upsert') {
        const bid = String(params['bookId'] ?? '');
        if (options.failAddFor === undefined || options.failAddFor(bid)) {
          throw new Error('RPC_TIMEOUT_ACK_LOST');
        }
        return { data: { sourceId: 'local', bookId: bid, created: true } };
      }
      if (method === 'bookshelf.get') {
        const resolved = await options.getShelfBook(String(params['bookId'] ?? ''));
        return { data: { book: resolved ?? null } };
      }
      if (method === 'bookshelf.list') {
        const books = options.listShelfBooks ? await options.listShelfBooks() : [];
        return {
          data: {
            books,
            total: books.length,
            unfilteredTotal: books.length,
            unfilteredOnlineTotal: 0,
            changed: false,
            projectionRevision: 'rev-1',
          },
        };
      }
      if (method === 'bookshelf.continueReading' || method === 'bookshelf.continue') {
        return { data: { book: null } };
      }
      throw new Error(`unexpected RPC ${method}`);
    },
  };
}

test('R31: lost-ACK import settles to confirmed, restores canMutate, and removes persisted intent without re-importing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-confirmed-'));
  try {
    let committedOnShelf: Record<string, unknown> | undefined;
    const runtime = createMockImportRuntime({
      filesDir: dir,
      getShelfBook: () => committedOnShelf,
      listShelfBooks: () => (committedOnShelf === undefined ? [] : [committedOnShelf]),
      tocForBook: () => [{ index: 0, title: 'Chapter 1', navigable: true }],
    });

    const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
    owner.observe(1, () => {});
    owner.presentImport(1, () => true, () => true);

    await owner.importFiles(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);
    const intentPath = join(dir, 'reader-bookshelf-local-import-intent-v1.json');
    assert.equal(existsSync(intentPath), true);

    committedOnShelf = makeShelfBook('local-lost-ack-1', 'Lost ACK Book');
    const reconciled = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(reconciled?.receipt.confirmation, 'confirmed');
    assert.equal(reconciled?.facts.canRetry, false);
    assert.equal(owner.canMutate(), true);
    assert.equal(runtime.persistCalls(), 1);
    assert.equal(existsSync(intentPath), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R31: lost-ACK import settles to undispatched and removes intent file when Core never wrote the book', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-undispatched-'));
  try {
    const runtime = createMockImportRuntime({
      filesDir: dir,
      getShelfBook: () => undefined,
      tocForBook: () => [],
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
    assert.equal(existsSync(join(dir, 'reader-bookshelf-local-import-intent-v1.json')), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R31: Core readback failure and partial multi-book batch both stay unknown instead of falsely confirming', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-partial-'));
  try {
    let failShelfRead = false;
    const shelfBooks = new Map<string, Record<string, unknown>>();
    const runtime = createMockImportRuntime({
      filesDir: dir,
      selections: [
        { bookId: 'batch-book-1', fileName: 'b1.txt' },
        { bookId: 'batch-book-2', fileName: 'b2.txt' },
      ],
      getShelfBook: (bookId) => {
        if (failShelfRead) throw new Error('SQLITE_BUSY');
        return shelfBooks.get(bookId);
      },
      listShelfBooks: () => Array.from(shelfBooks.values()),
      tocForBook: () => [{ index: 0, title: 'Chapter 1', navigable: true }],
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
    shelfBooks.set('batch-book-1', makeShelfBook('batch-book-1', 'Book 1'));
    const partial = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(partial?.receipt.confirmation, 'unknown');
    assert.equal(owner.canMutate(), false);
    const settledRemaining = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
    assert.equal(settledRemaining?.receipt.confirmation, 'undispatched');
    assert.equal(owner.canMutate(), true);

    // Case C: existedBeforeImport=true settles to confirmed when readable on shelf without permanent unknown lock.
    const existedBookId = 'existed-book-1';
    const existedBook = makeShelfBook(existedBookId, 'Existing Book');
    await writeFile(
      join(dir, 'reader-bookshelf-local-import-intent-v1.json'),
      JSON.stringify({ version: 1, targets: [{ bookId: existedBookId, existedBeforeImport: true }] }),
      'utf8',
    );
    shelfBooks.set(existedBookId, existedBook);
    await owner.recoverRemoval(defaultFilter, () => true);
    assert.equal(owner.current().receipt?.receipt.confirmation, 'confirmed');
    assert.equal(owner.canMutate(), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R31: cold restart recovers persisted local import intent from disk via recoverRemoval and settles cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r31-cold-'));
  try {
    const bookId = 'local-cold-recover-1';
    const intentPath = join(dir, 'reader-bookshelf-local-import-intent-v1.json');
    await writeFile(
      intentPath,
      JSON.stringify({ version: 1, targets: [{ bookId, existedBeforeImport: false }] }),
      'utf8',
    );
    const savedBook = makeShelfBook(bookId, 'Recovered Cold Book');
    const freshRuntime = createMockImportRuntime({
      filesDir: dir,
      getShelfBook: (id) => (id === bookId ? savedBook : undefined),
      listShelfBooks: () => [savedBook],
      tocForBook: (id) => (id === bookId ? [{ index: 0, title: 'Ch 1', navigable: true }] : []),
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
    await rm(dir, { recursive: true, force: true });
  }
});
