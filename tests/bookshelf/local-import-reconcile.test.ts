import assert from 'node:assert/strict';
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
      export default {
        OpenMode: { READ_ONLY: 0 },
        async open() { throw new Error('stubbed fs'); },
        async read() { return 0; },
        async close() {},
        async readText() { const e = new Error('ENOENT'); e.code = 13900002; throw e; },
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
    '/ReaderAtomicSnapshotFile': 'export async function replaceReaderAtomicSnapshot() {}',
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

function createMockImportRuntime(options: {
  shelfBook: Record<string, unknown> | undefined | (() => Promise<Record<string, unknown> | undefined>);
  tocEntries: Array<{ index: number; title: string; navigable?: boolean }>;
}) {
  let persistCalls = 0;

  const runtime = {
    __current: true,
    persistCalls: () => persistCalls,
    getUIAbilityContext: () => ({ filesDir: '/tmp/nonexistent-bookshelf-ledger-dir' }),
    storageDirectory: () => '/tmp/nonexistent-bookshelf-ledger-dir',
    supportsCoreCapability: () => false,
    async selectLocalBookInputs() {
      return [{
        state: 'ready',
        fileName: 'lost-ack-book.txt',
        input: {
          bookId: 'local-lost-ack-1',
          stagedPath: '/tmp/staged/lost-ack-book.txt',
          fileName: 'lost-ack-book.txt',
        },
      }];
    },
    async commitLocalBookInput() {
      return { path: '/tmp/committed/lost-ack-book.txt' };
    },
    async discardLocalBookInput() {},
    async rollbackLocalBookAsset() {},
    async enqueuePendingLocalImportFinalize() {},
    async __testLoadToc(bookId: string) {
      assert.equal(bookId, 'local-lost-ack-1');
      return { bookId, entries: options.tocEntries };
    },
    async request(method: string, _params: Record<string, unknown> = {}) {
      if (method === 'import.parse') {
        return {
          data: {
            preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } },
          },
        };
      }
      if (method === 'import.persist') {
        persistCalls += 1;
        return {
          data: {
            rollbackToken: { id: 'rb-1' },
            persisted: {
              kind: 'localBook',
              data: {
                book: {
                  bookId: 'local-lost-ack-1',
                  title: 'Lost ACK Book',
                  author: 'Test Author',
                },
              },
            },
          },
        };
      }
      if (method === 'bookshelf.add' || method === 'bookshelf.upsert') {
        throw new Error('RPC_TIMEOUT_ACK_LOST');
      }
      if (method === 'bookshelf.get') {
        const resolved = typeof options.shelfBook === 'function' ? await options.shelfBook() : options.shelfBook;
        return { data: { book: resolved ?? null } };
      }
      if (method === 'bookshelf.list') {
        const resolved = typeof options.shelfBook === 'function' ? await options.shelfBook() : options.shelfBook;
        const books = resolved === undefined ? [] : [resolved];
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

  return runtime;
}

test('R31: lost-ACK import settles to confirmed and restores canMutate without re-importing when Core book and TOC exist', async () => {
  const persistedBook = {
    sourceId: 'local',
    bookId: 'local-lost-ack-1',
    title: 'Lost ACK Book',
    author: 'Test Author',
    addedAt: 100,
    sortIndex: 0,
    localOriginalMissing: false,
  };
  let committedOnShelf: Record<string, unknown> | undefined;
  const runtime = createMockImportRuntime({
    shelfBook: () => Promise.resolve(committedOnShelf),
    tocEntries: [{ index: 0, title: 'Chapter 1', navigable: true }],
  });

  // During initial shelf.add throw, book wasn't on shelf response yet, but Core committed it before ACK drop.
  const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
  owner.observe(1, () => {});
  owner.presentImport(1, () => true, () => true);

  committedOnShelf = persistedBook;
  const outcome = await owner.importFiles(defaultFilter, () => true);

  assert.equal(
    owner.current().receipt?.receipt.confirmation,
    'unknown',
    `outcome=${JSON.stringify(outcome)} snapshot=${JSON.stringify(owner.current())}`,
  );
  assert.equal(owner.canMutate(), false);
  const generation = owner.current().generation;

  const reconciled = await owner.reconcile(generation, defaultFilter, () => true);
  assert.equal(reconciled?.receipt.confirmation, 'confirmed');
  assert.equal(reconciled?.facts.canRetry, false);
  assert.equal(owner.current().receipt?.receipt.confirmation, 'confirmed');
  assert.equal(owner.canMutate(), true);
  assert.equal(runtime.persistCalls(), 1, 'reconciliation must not trigger a duplicate import.persist');
});

test('R31: lost-ACK import settles to undispatched and unlocks mutations when Core never wrote the book', async () => {
  const runtime = createMockImportRuntime({
    shelfBook: undefined,
    tocEntries: [],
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
});

test('R31: lost-ACK import stays unknown and retryable if Core readback fails during reconcile', async () => {
  let failShelfRead = false;
  const runtime = createMockImportRuntime({
    shelfBook: async () => {
      if (failShelfRead) throw new Error('SQLITE_BUSY');
      return undefined;
    },
    tocEntries: [],
  });
  const owner = new BookshelfOperationOwner(runtime as unknown as ReaderRuntimeOwner);
  owner.observe(1, () => {});
  owner.presentImport(1, () => true, () => true);

  await owner.importFiles(defaultFilter, () => true);
  assert.equal(owner.current().receipt?.receipt.confirmation, 'unknown');
  assert.equal(owner.canMutate(), false);

  failShelfRead = true;
  const reconciled = await owner.reconcile(owner.current().generation, defaultFilter, () => true);
  assert.equal(reconciled?.receipt.confirmation, 'unknown');
  assert.equal(reconciled?.facts.canRetry, true);
  assert.equal(owner.canMutate(), false);
});
