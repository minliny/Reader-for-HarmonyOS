import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createDownloadRuntimePortFixture } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.util': createStrictOhosUtilStub({
      uuidMode: 'sequence',
      uuidPrefix: '12345678-1234-4234-8123-',
    }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
});

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const {
  BookmarkOperationIntentStore,
  ReadingOperationPendingError,
} = await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyOperationDrain.ts');
hooks.deregister();

type Cli = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type IntentStore = InstanceType<typeof BookmarkOperationIntentStore>;
type IntentContext = Parameters<IntentStore['reconcileResult']>[0];

async function seedLegacyIntent(cli: Cli, dto: Record<string, unknown>, context: IntentContext,
  phase: 'pending' | 'confirmed'): Promise<Record<string, unknown>> {
  const head = (await cli.request('bookmark.operation.query')).data['head'] as { sequence: number } | null;
  const sequence = (head?.sequence ?? 0) + 1;
  const operationId = `12345678-1234-4234-8123-000000000999/${sequence}`;
  const params = { ...dto, operationId, sequence };
  const { libraryId, writerInstanceId } = await cli.readLibraryBackupIdentity();
  let confirmed = {};
  if (phase === 'confirmed') {
    const result = (await cli.request('bookmark.create', params)).data;
    const receipt = (await cli.request('bookmark.operation.query', { operationId })).data['receipt'] as { binding: unknown };
    confirmed = { binding: receipt.binding, result };
  }
  await writeFile(path.join(cli.getUIAbilityContext().filesDir, 'reader-bookmark-intent-v1.json'), JSON.stringify({
    version: 1, method: 'bookmark.create', params, context, phase, libraryId, writerInstanceId, ...confirmed,
  }));
  return params;
}

function pendingError(error: unknown): InstanceType<typeof ReadingOperationPendingError> {
  assert.ok(error instanceof ReadingOperationPendingError, 'expected ReadingOperationPendingError');
  return error;
}

test('WB01 settleKnown: confirmed legacy record whose settle ACK is interrupted surfaces confirmed=true and keeps the record', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-wb01-legacy-settle-'));
  const dataDir = path.join(dir, 'core');
  const filesDir = path.join(dir, 'host-files');
  await Promise.all([mkdir(dataDir, { recursive: true }), mkdir(filesDir, { recursive: true })]);
  let failSettle = true;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dataDir,
    filesDir,
    ErrorClass: ReaderCoreRequestError as never,
    beforeDispatch(method) {
      if (failSettle && method === 'bookmark.operation.settle') {
        throw new Error('process interrupted before settle ACK');
      }
    },
  });
  try {
    const runtime = createDownloadRuntimePortFixture({
      getUIAbilityContext: () => ({ filesDir }),
      readLibraryBackupIdentity: () => cli.readLibraryBackupIdentity(),
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        cli.request(method, params, options as never),
    });
    const book = { sourceId: 'local', bookId: 'book-1', title: 'Book One', author: 'Author One' };
    const context = { ...book, requestedCount: 1, confirmedBefore: 0, ownerAction: 'createPosition' as const };
    const params = await seedLegacyIntent(cli, {
      bookName: book.title,
      bookAuthor: book.author,
      chapterIndex: 0,
      chapterPos: 10,
      chapterName: 'Ch 1',
      bookText: 'Excerpt',
      content: '',
    }, context, 'confirmed');

    // 1. Disk reconcile path: settle fails after a committed receipt exists.
    const store = new BookmarkOperationIntentStore(runtime as never, () => true);
    await assert.rejects(() => store.reconcileResult(context, data => data, () => true), (raw: unknown) => {
      const error = pendingError(raw);
      assert.match(error.message, /操作已确认，记录收尾尚未完成/);
      assert.equal(error.confirmed, true);
      assert.equal(error.blocked, false);
      assert.equal(error.intent?.phase, 'confirmed');
      assert.equal(error.intent?.binding?.operationId, params['operationId']);
      assert.equal(error.intent?.binding?.sequence, params['sequence']);
      assert.ok(error.intent?.result !== undefined, 'confirmed error retains the qualified result for later cleanup');
      return true;
    });
    const retained = JSON.parse(await readFile(path.join(filesDir, 'reader-bookmark-intent-v1.json'), 'utf8')) as { phase: string };
    assert.equal(retained.phase, 'confirmed');
    assert.ok(await store.pending(), 'confirmed record stays on disk after interrupted settle');

    // Once Core accepts settle, the same record finishes without replaying bookmark.create.
    failSettle = false;
    const settled = await store.reconcileResult(context, data => data, () => true);
    assert.equal(settled.kind, 'confirmed');
    assert.equal(await store.pending(), undefined);
    const listed = (await cli.request('bookmark.list', { bookName: book.title, bookAuthor: book.author })).data;
    assert.equal((listed['bookmarks'] as unknown[]).length, 1);
  } finally {
    await cli.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('WB01 settleKnown: legacy continuation that dispatches and commits before a failed settle stays confirmed', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-wb01-legacy-settle-continue-'));
  const dataDir = path.join(dir, 'core');
  const filesDir = path.join(dir, 'host-files');
  await Promise.all([mkdir(dataDir, { recursive: true }), mkdir(filesDir, { recursive: true })]);
  let failSettle = true;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dataDir,
    filesDir,
    ErrorClass: ReaderCoreRequestError as never,
    beforeDispatch(method) {
      if (failSettle && method === 'bookmark.operation.settle') {
        throw new Error('process interrupted before settle ACK');
      }
    },
  });
  try {
    const runtime = createDownloadRuntimePortFixture({
      getUIAbilityContext: () => ({ filesDir }),
      readLibraryBackupIdentity: () => cli.readLibraryBackupIdentity(),
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        cli.request(method, params, options as never),
    });
    const book = { sourceId: 'local', bookId: 'book-2', title: 'Book Two', author: 'Author Two' };
    const context = { ...book, requestedCount: 1, confirmedBefore: 0, ownerAction: 'createPosition' as const };
    const params = await seedLegacyIntent(cli, {
      bookName: book.title,
      bookAuthor: book.author,
      chapterIndex: 0,
      chapterPos: 12,
      chapterName: 'Ch 1',
      bookText: 'Excerpt',
      content: '',
    }, context, 'pending');
    const store = new BookmarkOperationIntentStore(runtime as never, () => true);

    await assert.rejects(() => store.continueOriginal(context, data => data, undefined, () => true), (raw: unknown) => {
      const error = pendingError(raw);
      assert.match(error.message, /操作已确认，记录收尾尚未完成/);
      assert.equal(error.confirmed, true);
      assert.equal(error.blocked, false);
      assert.equal(error.intent?.phase, 'confirmed');
      assert.equal(error.intent?.binding?.operationId, params['operationId']);
      return true;
    });
    assert.ok(await store.pending(), 'record remains available for exact settle cleanup');

    failSettle = false;
    const recovered = await store.reconcileResult(context, data => data, () => true);
    assert.equal(recovered.kind, 'confirmed');
    assert.equal(await store.pending(), undefined);
    const listed = (await cli.request('bookmark.list', { bookName: book.title, bookAuthor: book.author })).data;
    assert.equal((listed['bookmarks'] as unknown[]).length, 1);
  } finally {
    await cli.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('WB01 settleKnown: live execute re-wraps a post-ACK settle failure with confirmed=true and keeps the live intent', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-wb01-legacy-settle-live-'));
  const dataDir = path.join(dir, 'core');
  const filesDir = path.join(dir, 'host-files');
  await Promise.all([mkdir(dataDir, { recursive: true }), mkdir(filesDir, { recursive: true })]);
  let failSettle = true;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dataDir,
    filesDir,
    ErrorClass: ReaderCoreRequestError as never,
    beforeDispatch(method) {
      if (failSettle && method === 'bookmark.operation.settle') {
        throw new Error('process interrupted before settle ACK');
      }
    },
  });
  try {
    const runtime = createDownloadRuntimePortFixture({
      getUIAbilityContext: () => ({ filesDir }),
      readLibraryBackupIdentity: () => cli.readLibraryBackupIdentity(),
      request: (method: string, params: Record<string, unknown>, options?: unknown) =>
        cli.request(method, params, options as never),
    });
    const book = { sourceId: 'local', bookId: 'book-3', title: 'Book Three', author: 'Author Three' };
    const context = { ...book, requestedCount: 1, confirmedBefore: 0, ownerAction: 'createPosition' as const };
    const store = new BookmarkOperationIntentStore(runtime as never, () => true);
    const dto = {
      bookName: book.title,
      bookAuthor: book.author,
      chapterIndex: 0,
      chapterPos: 14,
      chapterName: 'Ch 1',
      bookText: 'Excerpt',
      content: '',
    };

    await assert.rejects(
      () => store.execute('bookmark.create', dto, context, data => data, () => true),
      (raw: unknown) => {
        const error = pendingError(raw);
        assert.match(error.message, /操作已确认，记录收尾尚未完成/);
        assert.equal(error.confirmed, true);
        assert.equal(error.blocked, false);
        assert.equal(error.intent?.phase, 'confirmed');
        assert.ok(error.intent?.binding !== undefined, 'confirmed live intent keeps the Core binding');
        assert.ok(error.intent?.result !== undefined, 'confirmed live intent keeps the qualified result');
        return true;
      },
    );

    // The live intent still owns the scope and blocks a different request until reconciled.
    await assert.rejects(
      () => store.execute('bookmark.create', { ...dto, chapterPos: 99 }, context, data => data, () => true),
      (raw: unknown) => {
        const error = pendingError(raw);
        assert.match(error.message, /本书仍有待核对的操作/);
        assert.equal(error.confirmed, true);
        assert.equal(error.blocked, false);
        return true;
      },
    );

    failSettle = false;
    const reconciled = await store.reconcileResult(context, data => data, () => true);
    assert.equal(reconciled.kind, 'confirmed');
    const listed = (await cli.request('bookmark.list', { bookName: book.title, bookAuthor: book.author })).data;
    assert.equal((listed['bookmarks'] as unknown[]).length, 1);
  } finally {
    await cli.close();
    await rm(dir, { recursive: true, force: true });
  }
});
