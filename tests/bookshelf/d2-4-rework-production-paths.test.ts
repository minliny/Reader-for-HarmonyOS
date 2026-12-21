import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKDATA_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_HILOG_STUB,
  STRICT_IMAGEKIT_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.security.cryptoFramework': 'export default { createMd() { throw new Error("unused"); } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@kit.ArkData': STRICT_ARKDATA_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(o) { return o?.live !== false; } }',
    '/ReaderLibraryActivationRegistry': 'export function registerLibraryActivationCacheReset() { return () => {}; }',
  },
});

const { LocalBookImportGateway } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts'
);
hooks.deregister();

function makeOkEvent(data: Record<string, unknown>) {
  return { type: 'result' as const, protocolVersion: 1 as const, requestId: 'r', deliveryId: 'd', data };
}

test('D2-4.1: importPreparedSelections persists transactionId before import.persist and retains rollbackToken on uncertain upsertBook', async () => {
  const hash = 'a'.repeat(64);
  const bookId = `local:${hash}`;
  const order: string[] = [];
  let recordedTxId = '';
  const tokenEnvelope = { kind: 'localBook', token: { transactionId: '', journal: { version: 1 } } };

  const owner = {
    live: true,
    admitsDirectoryState: () => true,
    currentLibraryActivationChecker: () => () => true,
    localBooks: {
      assertLocalBookImportReady: async () => { order.push('ready'); },
      commitLocalBookInput: async (input: { bookId: string; stagedPath: string }) => {
        order.push('commit');
        return { bookId: input.bookId, path: input.stagedPath };
      },
      discardLocalBookInput: async () => { order.push('discard'); },
      releaseActiveLocalBookStage: () => { order.push('release'); },
      rollbackLocalBookAsset: async () => { order.push('rollbackAsset'); },
    },
    enqueuePendingLocalImportFinalize: async () => { order.push('enqueue'); },
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'import.parse') {
        order.push('parse');
        return makeOkEvent({ preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } });
      }
      if (method === 'import.persist') {
        order.push('persist');
        const txId = params['transactionId'] as string;
        assert.equal(txId, recordedTxId, 'import.persist must use the exact pre-persisted transactionId');
        tokenEnvelope.token.transactionId = txId;
        return makeOkEvent({
          persisted: { kind: 'localBook', data: { book: { bookId, title: 'T', author: 'A' } } },
          rollbackToken: tokenEnvelope,
        });
      }
      if (method === 'bookshelf.add') {
        order.push('upsert');
        throw new Error('network timeout after dispatch');
      }
      if (method === 'import.rollback') {
        order.push('rollback');
        throw new Error('must not rollback on uncertain upsertBook');
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);
  const batch = await gateway.importPreparedSelections(
    [{ state: 'ready', input: { bookId, fileName: 'b.txt', stagedPath: '/tmp/b.txt', contentHash: hash, sizeBytes: 10 } }],
    () => { order.push('dispatched'); },
    false,
    undefined,
    async (_id, txId) => {
      order.push('persistTxId');
      recordedTxId = txId;
    },
  );

  assert.equal(batch.failed, 1);
  assert.equal(batch.items[0].failure?.code, 'recoveryPending');
  assert.ok(order.indexOf('persistTxId') < order.indexOf('persist'), 'transactionId must be persisted BEFORE import.persist');
  assert.equal(order.includes('rollback'), false);
  const retained = (gateway as unknown as { rollbackTokenMap: () => Map<string, unknown> }).rollbackTokenMap().get(recordedTxId);
  assert.deepEqual(retained, tokenEnvelope, 'rollbackToken must be retained on uncertain upsertBook');
});

test('D2-4.1: reconcilePendingImportDetailed never confirms existedBeforeImport solely from shelf existence and routes through import.transaction.query', async () => {
  const bookId = `local:${'b'.repeat(64)}`;
  const queried: string[] = [];
  const finalized: string[] = [];
  const rolledBack: string[] = [];

  const owner = {
    live: true,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'bookshelf.get') {
        return makeOkEvent({
          book: { sourceId: 'local', bookId, title: 'Already', author: 'A', addedAt: 1, sortIndex: 0 },
        });
      }
      if (method === 'local_book.toc') {
        return makeOkEvent({ sourceId: 'local', bookId, toc: [{ index: 0, title: 'Ch1', url: 'u1' }] });
      }
      if (method === 'import.transaction.query') {
        const txId = params['transactionId'] as string;
        queried.push(txId);
        if (txId === 'tx-rolled-back') {
          return makeOkEvent({ receipt: { transactionId: txId, sourceId: 'local', bookId, status: 'rolledBack' } });
        }
        if (txId === 'tx-committed') {
          return makeOkEvent({
            receipt: {
              transactionId: txId,
              sourceId: 'local',
              bookId,
              status: 'committed',
              rollbackToken: { kind: 'localBook', token: { transactionId: txId, journal: { version: 1 } } },
            },
          });
        }
        if (txId === 'tx-finalized-existing') {
          return makeOkEvent({ receipt: { transactionId: txId, sourceId: 'local', bookId, status: 'finalized' } });
        }
        return makeOkEvent({});
      }
      if (method === 'import.finalize') {
        finalized.push(JSON.stringify(params['rollbackToken']));
        return makeOkEvent({ kind: 'localBook', data: { finalized: true } });
      }
      if (method === 'import.rollback') {
        rolledBack.push(JSON.stringify(params['rollbackToken']));
        return makeOkEvent({ ok: true });
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);

  // 1. No txId + existedBeforeImport === true: must remain unknown (SPEC_2 §4.2 #5).
  const rExisting = await gateway.reconcilePendingImportDetailed([{ bookId, existedBeforeImport: true }]);
  assert.equal(rExisting.confirmation, 'unknown');
  assert.equal(rExisting.unresolvedTargets.length, 1);

  // 2. Finalized + existedBeforeImport === true: still must NOT confirm solely from shelf existence.
  const rFinalizedExisting = await gateway.reconcilePendingImportDetailed([
    { bookId, existedBeforeImport: true, transactionId: 'tx-finalized-existing' },
  ]);
  assert.equal(rFinalizedExisting.confirmation, 'unknown');

  // 3. Committed with token + new book (existedBeforeImport === false): calls import.finalize and confirms.
  const rCommitted = await gateway.reconcilePendingImportDetailed([
    { bookId, existedBeforeImport: false, transactionId: 'tx-committed' },
  ]);
  assert.equal(rCommitted.confirmation, 'confirmed');
  assert.equal(finalized.length, 1);

  // 4. RolledBack: returns undispatched (never confirmed).
  const rRolledBack = await gateway.reconcilePendingImportDetailed([
    { bookId, existedBeforeImport: false, transactionId: 'tx-rolled-back' },
  ]);
  assert.equal(rRolledBack.confirmation, 'undispatched');
  assert.deepEqual(queried, ['tx-finalized-existing', 'tx-committed', 'tx-rolled-back']);
});

test('D2-4.4: importPreparedSelections enforces 8/9 finalize queue reservation across a multi-file batch', async () => {
  const seenReserved: number[] = [];
  const owner = {
    live: true,
    admitsDirectoryState: () => true,
    currentLibraryActivationChecker: () => () => true,
    localBooks: {
      assertLocalBookImportReady: async (_input: unknown, reserved: number = 0) => {
        seenReserved.push(reserved);
        if (7 + reserved >= 8) {
          throw new Error('pending local import finalize queue is full');
        }
      },
      commitLocalBookInput: async (input: { bookId: string; stagedPath: string }) => ({ bookId: input.bookId, path: input.stagedPath }),
      discardLocalBookInput: async () => {},
      releaseActiveLocalBookStage: () => {},
      rollbackLocalBookAsset: async () => {},
    },
    enqueuePendingLocalImportFinalize: async () => {
      throw new Error('queue full');
    },
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'import.parse') {
        return makeOkEvent({ preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } });
      }
      if (method === 'import.persist') {
        return makeOkEvent({
          persisted: { kind: 'localBook', data: { book: { bookId: `local:${'c'.repeat(64)}`, title: 'T', author: 'A' } } },
          rollbackToken: { kind: 'localBook', token: { transactionId: params['transactionId'], journal: { version: 1 } } },
        });
      }
      if (method === 'bookshelf.add') {
        return makeOkEvent({ created: true, book: { sourceId: 'local', bookId: `local:${'c'.repeat(64)}` } });
      }
      if (method === 'import.finalize') {
        throw new Error('finalize unavailable');
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);
  const hash1 = 'c'.repeat(64);
  const hash2 = 'd'.repeat(64);
  const batch = await gateway.importPreparedSelections([
    { state: 'ready', input: { bookId: `local:${hash1}`, fileName: '1.txt', stagedPath: '/tmp/1.txt', contentHash: hash1, sizeBytes: 10 } },
    { state: 'ready', input: { bookId: `local:${hash2}`, fileName: '2.txt', stagedPath: '/tmp/2.txt', contentHash: hash2, sizeBytes: 10 } },
  ]);

  assert.deepEqual(seenReserved, [0, 1], 'second file in batch must reserve slot for first file recoveryPending');
  assert.equal(batch.items[0].failure?.code, 'recoveryPending',
    'enqueuePendingLocalImportFinalize failure must NOT be silently swallowed when originalLibrary is undefined');
  assert.equal(batch.items[1].state, 'failed', 'second file must be rejected at 8/9 capacity');
});

test('D2-4.3: rematerializeRetainedLocalBook aborts before persist when book is removed from shelf during parse', async () => {
  const bookId = `local:${'e'.repeat(64)}`;
  let onShelf = true;
  let persistCalls = 0;

  const owner = {
    live: true,
    admitsDirectoryState: () => true,
    currentLibraryActivationChecker: () => () => true,
    trackLibraryOperation: <T>(task: Promise<T>) => task,
    localBooks: {
      retainedLocalBookSourcePath: async () => '/tmp/retained.txt',
    },
    request: async (method: string) => {
      if (method === 'bookshelf.get') {
        return makeOkEvent({
          book: onShelf
            ? { sourceId: 'local', bookId, title: 'Removed', author: 'A', addedAt: 1, sortIndex: 0 }
            : null,
        });
      }
      if (method === 'import.parse') {
        // Simulate concurrent bookshelf.remove winning while parsing is in flight.
        onShelf = false;
        return makeOkEvent({ preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } });
      }
      if (method === 'import.persist') {
        persistCalls += 1;
        throw new Error('must NOT persist after book was removed from shelf');
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);

  const ok = await gateway.rematerializeRetainedLocalBook(bookId, 'Removed.txt');
  assert.equal(ok, false);
  assert.equal(persistCalls, 0, 'must NOT resurrect a book removed during parse');
});

test('D2-4.4: importPreparedSelections does not double-count cleanupDeferred items already persisted in pending-finalize queue', async () => {
  const seenReserved: number[] = [];
  let persistedQueueEntries = 0;
  let lastParsedBookId = '';
  const owner = {
    live: true,
    admitsDirectoryState: () => true,
    currentLibraryActivationChecker: () => () => true,
    localBooks: {
      assertLocalBookImportReady: async (_input: unknown, reserved: number = 0) => {
        seenReserved.push(reserved);
        if (persistedQueueEntries + reserved >= 8) {
          throw new Error('pending local import finalize queue is full');
        }
      },
      commitLocalBookInput: async (input: { bookId: string; stagedPath: string }) => ({ bookId: input.bookId, path: input.stagedPath }),
      discardLocalBookInput: async () => {},
      releaseActiveLocalBookStage: () => {},
      rollbackLocalBookAsset: async () => {},
    },
    enqueuePendingLocalImportFinalize: async () => {
      persistedQueueEntries += 1;
    },
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'import.parse') {
        lastParsedBookId = ((params['input'] as Record<string, unknown>)['bookId']) as string;
        return makeOkEvent({ preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } });
      }
      if (method === 'import.persist') {
        return makeOkEvent({
          persisted: { kind: 'localBook', data: { book: { bookId: lastParsedBookId, title: 'T', author: 'A' } } },
          rollbackToken: { kind: 'localBook', token: { transactionId: params['transactionId'], journal: { version: 1 } } },
        });
      }
      if (method === 'bookshelf.add') {
        return makeOkEvent({ sourceId: 'local', bookId: lastParsedBookId, created: true, addedAt: 1 });
      }
      if (method === 'import.finalize') {
        throw new Error('finalize unavailable');
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);
  const hash1 = '1'.repeat(64);
  const hash2 = '2'.repeat(64);
  const batch = await gateway.importPreparedSelections([
    { state: 'ready', input: { bookId: `local:${hash1}`, fileName: '1.txt', stagedPath: '/tmp/1.txt', contentHash: hash1, sizeBytes: 10 } },
    { state: 'ready', input: { bookId: `local:${hash2}`, fileName: '2.txt', stagedPath: '/tmp/2.txt', contentHash: hash2, sizeBytes: 10 } },
  ]);

  assert.equal(batch.items[0].state, 'success');
  assert.equal(batch.items[0].cleanupDeferred, true);
  assert.equal(persistedQueueEntries, 2);
  assert.deepEqual(seenReserved, [0, 0], 'persisted cleanupDeferred item must NOT also increment reservedFinalizeCount');
});

test('D2-4.1: importPreparedSelections aborts before import.persist when onTransactionId throws', async () => {
  const hash = 'f'.repeat(64);
  const bookId = `local:${hash}`;
  let persistCalls = 0;
  const owner = {
    live: true,
    admitsDirectoryState: () => true,
    currentLibraryActivationChecker: () => () => true,
    localBooks: {
      assertLocalBookImportReady: async () => {},
      commitLocalBookInput: async () => { throw new Error('must not commit'); },
      discardLocalBookInput: async () => {},
      releaseActiveLocalBookStage: () => {},
      rollbackLocalBookAsset: async () => {},
    },
    enqueuePendingLocalImportFinalize: async () => {},
    request: async (method: string) => {
      if (method === 'import.parse') {
        return makeOkEvent({ preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } });
      }
      if (method === 'import.persist') {
        persistCalls += 1;
        throw new Error('must not dispatch import.persist when transactionId persistence fails');
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);
  const batch = await gateway.importPreparedSelections(
    [{ state: 'ready', input: { bookId, fileName: 'f.txt', stagedPath: '/tmp/f.txt', contentHash: hash, sizeBytes: 10 } }],
    undefined,
    false,
    undefined,
    async () => { throw new Error('failed to persist local import transactionId'); },
  );

  assert.equal(persistCalls, 0);
  assert.equal(batch.failed, 1);
  assert.notEqual(batch.items[0].failure?.code, 'recoveryPending');
});

test('D2-4.1: reconcilePendingImportDetailed keeps committed target unresolved when import.finalize returns finalized=false', async () => {
  const bookId = `local:${'9'.repeat(64)}`;
  const owner = {
    live: true,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'bookshelf.get') {
        return makeOkEvent({
          book: { sourceId: 'local', bookId, title: 'T', author: 'A', addedAt: 1, sortIndex: 0 },
        });
      }
      if (method === 'local_book.toc') {
        return makeOkEvent({ sourceId: 'local', bookId, toc: [{ index: 0, title: 'Ch1', url: 'u1' }] });
      }
      if (method === 'import.transaction.query') {
        const txId = params['transactionId'] as string;
        return makeOkEvent({
          receipt: {
            transactionId: txId,
            sourceId: 'local',
            bookId,
            status: 'committed',
            journalSha256: 'abc',
            rollbackToken: { kind: 'localBook', token: { transactionId: txId, journal: { version: 1 } } },
          },
        });
      }
      if (method === 'import.finalize') {
        return makeOkEvent({ kind: 'localBook', data: { finalized: false } });
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new LocalBookImportGateway(owner as never);
  const result = await gateway.reconcilePendingImportDetailed([
    { bookId, existedBeforeImport: false, transactionId: 'tx-not-finalized' },
  ]);
  assert.equal(result.confirmation, 'unknown');
  assert.equal(result.unresolvedTargets.length, 1);
});
