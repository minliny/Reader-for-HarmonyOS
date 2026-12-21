import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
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
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.security.cryptoFramework': 'export default { createMd() { throw new Error("unused"); } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/reading-resources/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '../platform/reading-resources/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/ReaderLibraryActivationRegistry': 'export function registerLibraryActivationCacheReset() { return () => {}; }',
  },
});

const {
  classifyImportTransactionQueryResponse,
  recoverPendingLocalImportFinalizes,
} = await import('../../entry/src/main/ets/app/ReaderRuntimeStartup.ts');
const { parsePendingLocalImportTargets } = await import('../../entry/src/main/ets/common/LocalBookImportContracts.ts');
hooks.deregister();

test('D2-4: classifyImportTransactionQueryResponse covers all 7 SPEC_2 §4.2 branches', () => {
  const tx = 'local-import-tx-1';
  // 1. receipt omitted / null
  assert.equal(classifyImportTransactionQueryResponse({}, tx), 'omitted');
  assert.equal(classifyImportTransactionQueryResponse({ receipt: null }, tx), 'omitted');
  // 2. committed with matching nested localBook rollbackToken wire shape
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      status: 'committed',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1 } } },
    },
  }, tx), 'committed_with_token');
  // 3. committed without rollbackToken
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: { transactionId: tx, status: 'committed' },
  }, tx), 'committed_without_token');
  // 4. rolledBack (no token)
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: { transactionId: tx, status: 'rolledBack' },
  }, tx), 'rolled_back');
  // 5. finalized (no token)
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: { transactionId: tx, status: 'finalized' },
  }, tx), 'finalized');
  // 6. wrong tx / wrong token tx / flat token / wrong kind / missing journal / malformed
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: { transactionId: 'other-tx', status: 'finalized' },
  }, tx), 'invalid');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      status: 'committed',
      rollbackToken: { kind: 'localBook', token: { transactionId: 'other-tx', journal: { version: 1 } } },
    },
  }, tx), 'invalid');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: { transactionId: tx, status: 'committed', rollbackToken: { transactionId: tx, token: 'opaque' } },
  }, tx), 'invalid', 'flat rollbackToken must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      status: 'committed',
      rollbackToken: { kind: 'otherKind', token: { transactionId: tx, journal: { version: 1 } } },
    },
  }, tx), 'invalid', 'wrong rollbackToken kind must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      status: 'committed',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx } },
    },
  }, tx), 'invalid', 'rollbackToken body missing journal must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      status: 'committed',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: null } },
    },
  }, tx), 'invalid', 'rollbackToken body with journal: null must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      status: 'committed',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: undefined } },
    },
  }, tx), 'invalid', 'rollbackToken body with journal: undefined must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      sourceId: 'remote-src',
      bookId: 'b1',
      status: 'committed',
      journalSha256: 'abc',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1 } } },
    },
  }, tx, { expectedSourceId: 'local', expectedBookId: 'b1', expectedJournalSha256: 'abc' }), 'invalid',
    'non-local sourceId must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      sourceId: 'local',
      bookId: 'b-other',
      status: 'committed',
      journalSha256: 'abc',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1 } } },
    },
  }, tx, { expectedSourceId: 'local', expectedBookId: 'b1', expectedJournalSha256: 'abc' }), 'invalid',
    'mismatched bookId must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      sourceId: 'local',
      bookId: 'b1',
      status: 'finalized',
      journalSha256: 'wrong',
    },
  }, tx, { expectedSourceId: 'local', expectedBookId: 'b1', expectedJournalSha256: 'abc' }), 'invalid',
    'mismatched outer journalSha256 on finalized receipt must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      sourceId: 'local',
      bookId: 'b1',
      status: 'committed',
      journalSha256: 'wrong',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1 } } },
    },
  }, tx, { expectedSourceId: 'local', expectedBookId: 'b1', expectedJournalSha256: 'abc' }), 'invalid',
    'mismatched outer journalSha256 on committed receipt must be rejected');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: {
      transactionId: tx,
      sourceId: 'local',
      bookId: 'b1',
      status: 'committed',
      journalSha256: 'abc',
      rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1 } } },
    },
  }, tx, { expectedSourceId: 'local', expectedBookId: 'b1', expectedJournalSha256: 'abc' }),
    'committed_with_token',
    'real Core wire shape (outer journalSha256, no libraryId) must be accepted');
  assert.equal(classifyImportTransactionQueryResponse({
    receipt: 'not-an-object' as never,
  }, tx), 'invalid');
  assert.equal(classifyImportTransactionQueryResponse(undefined, tx), 'invalid');
});

test('D2-4: recoverPendingLocalImportFinalizes never clears pending entry on journal unavailable text alone', async () => {
  const tx = 'local-import-tx-journal-unavail';
  const entry = {
    transactionId: tx,
    rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1, bookId: 'b1' } } },
  };

  const scenarios: Array<{
    name: string;
    queryImpl: () => Promise<{ type: 'result'; protocolVersion: 1; requestId: string; deliveryId: string; data: Record<string, unknown> }>;
    expectRemoved: boolean;
  }> = [
    {
      name: 'query throws (unavailable)',
      queryImpl: async () => { throw new Error('journal unavailable'); },
      expectRemoved: false,
    },
    {
      name: 'receipt omitted',
      queryImpl: async () => ({ type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd', data: {} }),
      expectRemoved: false,
    },
    {
      name: 'committed without token',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: { receipt: { transactionId: tx, status: 'committed' } },
      }),
      expectRemoved: false,
    },
    {
      name: 'committed with token',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: {
          receipt: {
            transactionId: tx,
            status: 'committed',
            rollbackToken: { kind: 'localBook', token: { transactionId: tx, journal: { version: 1 } } },
          },
        },
      }),
      expectRemoved: false,
    },
    {
      name: 'wrong transactionId',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: { receipt: { transactionId: 'other-tx', status: 'finalized' } },
      }),
      expectRemoved: false,
    },
    {
      name: 'finalized matching tx',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: { receipt: { transactionId: tx, sourceId: 'local', bookId: 'b1', status: 'finalized', journalSha256: 'sha' } },
      }),
      expectRemoved: true,
    },
    {
      name: 'rolledBack matching tx',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: { receipt: { transactionId: tx, sourceId: 'local', bookId: 'b1', status: 'rolledBack', journalSha256: 'sha' } },
      }),
      expectRemoved: true,
    },
    {
      name: 'wrong sourceId must not be removed',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: { receipt: { transactionId: tx, sourceId: 'remote', bookId: 'b1', status: 'finalized', journalSha256: 'sha' } },
      }),
      expectRemoved: false,
    },
    {
      name: 'wrong bookId must not be removed',
      queryImpl: async () => ({
        type: 'result', protocolVersion: 1, requestId: 'q', deliveryId: 'd',
        data: { receipt: { transactionId: tx, sourceId: 'local', bookId: 'b-other', status: 'finalized', journalSha256: 'sha' } },
      }),
      expectRemoved: false,
    },
  ];

  for (const scenario of scenarios) {
    const removed: string[] = [];
    const host = {
      localBooks: {
        readPendingLocalImportFinalizes: async () => [entry],
        removePendingLocalImportFinalize: async (id: string) => { removed.push(id); },
        reconcileAbandonedStagesWithCore: async () => {},
      },
    };
    const runtime = {
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'import.finalize') {
          throw Object.assign(new Error('finalize failed'), {
            event: { error: { code: 'INVALID_PARAMS', message: 'local book journal unavailable' } },
          });
        }
        if (method === 'import.transaction.query') {
          assert.equal(params['transactionId'], tx);
          return scenario.queryImpl();
        }
        throw new Error(`unexpected method ${method}`);
      },
    };
    await recoverPendingLocalImportFinalizes(host as never, runtime as never, () => true);
    assert.deepEqual(removed, scenario.expectRemoved ? [tx] : [], scenario.name);
  }
});

test('D2-4: parsePendingLocalImportTargets preserves existedBeforeImportUnknown and transactionId flags', () => {
  const parsed = parsePendingLocalImportTargets(JSON.stringify({
    version: 1,
    targets: [
      { bookId: 'b1', existedBeforeImport: false, existedBeforeImportUnknown: true, transactionId: 'tx-1' },
      { bookId: 'b2', existedBeforeImport: true },
    ],
  }));
  assert.deepEqual(parsed, [
    { bookId: 'b1', existedBeforeImport: false, existedBeforeImportUnknown: true, transactionId: 'tx-1' },
    { bookId: 'b2', existedBeforeImport: true },
  ]);
});
