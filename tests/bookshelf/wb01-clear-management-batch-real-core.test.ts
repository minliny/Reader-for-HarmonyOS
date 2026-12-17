import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { JsonObject } from '@reader/core-harmony';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';

const shim = new Map([
  ['@ohos.file.fs', ATOMIC_FILE_FS_STUB],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['../../../app/ReaderRuntimeOwner', `export class ReaderRuntimeOwner {
    static isCurrent(owner) { return owner.__retired !== true; }
  }`],
  ['../../source/application/SourceGateway', 'export class SourceGateway {}'],
  ['../../../app/BookshelfViewModePreferences', 'export class BookshelfViewModePreferences { static instance = {}; }'],
  ['../../../app/ReaderThemeHost', 'export class ReaderThemeHost {}'],
  ['./LocalBookImportGateway', 'export class LocalBookImportGateway {}'],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['../../../common/diagnostics/ReaderPublicFixtureScope', 'export function readerHostFilesDirectory(path) { return path; }'],
  ['../../../app/BundledBookSourceSupply', `import { createHash } from 'node:crypto';
    export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`],
]);
const hooks = registerStrictHarmonyHooks({ specifiers: shim, loadEts: true, stripEtsDecorators: true,
  suffixes: {
    '/ReaderHeaderMetrics': 'export const APP_FLOATING_HEADER_BAR_HEIGHT = 56; export const APP_FLOATING_HEADER_TOP_GAP = 8;',
  },
});
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { BookshelfManagementGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementGateway.ts');
const { BookshelfManagementOrchestrator } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementOrchestrator.ts');
const { ReaderLibraryActivationScope } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

const APPLY = 'bookshelf.management.mutation.apply';
const QUERY = 'bookshelf.management.mutation.query';
const current = () => true;

async function waitFor(predicate: () => boolean, label: string, timeoutMs: number = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`);
    await new Promise<void>(resolve => setTimeout(resolve, 5));
  }
}

test('wb01 real Core batch group assignment keeps later selections undispatched after a lost second reply and recovers only the exact original', async context => {
  const root = await mkdtemp(join(tmpdir(), 'reader-wb01-management-batch-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  await Promise.all([
    mkdir(filesDir, { recursive: true }),
    mkdir(dataDirectory, { recursive: true }),
  ]);
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    filesDir,
    ErrorClass: ReaderCoreRequestError as never,
  });
  context.after(async () => {
    try { await cli.close(); } finally { await rm(root, { recursive: true, force: true }); }
  });

  const seed = [
    { sourceId: 'local', bookId: 'wb01-batch-a', title: 'Batch A', author: '' },
    { sourceId: 'local', bookId: 'wb01-batch-b', title: 'Batch B', author: '' },
    { sourceId: 'local', bookId: 'wb01-batch-c', title: 'Batch C', author: '' },
  ];
  for (const book of seed) {
    await cli.request('bookshelf.add', book);
  }

  const applies: JsonObject[] = [];
  const queries: JsonObject[] = [];
  const activation = new ReaderLibraryActivationScope();
  const runtime = {
    __retired: false,
    getUIAbilityContext: () => ({ filesDir }),
    currentLibraryActivationChecker: () => activation.current(),
    isLibraryReplacementInProgress: () => !activation.isCurrent(),
    supportsCoreCapability: (capability: string): boolean => cli.supportsCoreCapability(capability),
    async request(method: string, params: JsonObject = {}, options?: { onDispatch?: () => void }): Promise<unknown> {
      if (method === QUERY) queries.push(structuredClone(params));
      if (method === APPLY) {
        applies.push(structuredClone(params));
        const reply = await cli.request(method, params, options);
        if (applies.length === 2) throw new Error('RPC_ACK_LOST_AFTER_APPLY');
        return reply;
      }
      return cli.request(method, params, options);
    },
    trackLibraryOperation<T>(task: Promise<T>): Promise<T> { return task; },
    releaseLocalBookAsset: async (): Promise<void> => assert.fail('unexpected asset cleanup'),
  };
  const owner = runtime as unknown as ReaderRuntimeOwner;
  const gateway = BookshelfManagementGateway.forRuntime(owner);
  const loaded = await gateway.load(false);
  const shelf = seed.map(seedBook => {
    const found = loaded.books.find(book => book.sourceId === seedBook.sourceId && book.bookId === seedBook.bookId);
    assert.ok(found !== undefined, `seeded shelf book ${seedBook.bookId} must load from Core`);
    return found as ShelfBook;
  });

  const orchestrator = new BookshelfManagementOrchestrator(() => {}, current, owner);
  orchestrator.attachPresentation('batch', () => {}, current);
  orchestrator.open('batch');
  await waitFor(() => !orchestrator.currentSnapshot().busy, 'initial bookshelf management load');
  assert.equal(orchestrator.currentSnapshot().data.books.filter(book => book.bookId.startsWith('wb01-batch-')).length, 3);

  const result = await orchestrator.assignBooksGroup(shelf, '待读', 'batch');
  assert.equal(applies.length, 2, 'third selection must not be dispatched after the unknown second original');
  assert.deepEqual(applies.map(params => (params['mutation'] as JsonObject)['params']), [
    { sourceId: 'local', bookId: 'wb01-batch-a', group: '待读' },
    { sourceId: 'local', bookId: 'wb01-batch-b', group: '待读' },
  ]);
  assert.equal(applies[0]['sequence'], 1);
  assert.equal(applies[1]['sequence'], 2);
  assert.equal(result.receipt?.receipt.confirmation, 'unknown');
  assert.equal(result.receipt?.receipt.readback, 'succeeded');
  assert.equal(result.receipt?.facts.canRetry, true);
  assert.equal(result.mutationBlocked, true);
  assert.equal(result.statusMessage, '部分操作未完成（失败 1 项）：RPC_ACK_LOST_AFTER_APPLY');
  assert.deepEqual(result.batchGroupResults.map(entry => [entry.bookId, entry.confirmation, entry.readback]), [
    ['wb01-batch-a', 'confirmed', 'succeeded'],
    ['wb01-batch-b', 'unknown', 'failed'],
  ]);
  const original = result.managementMutation;
  assert.ok(original?.operationId !== undefined);
  assert.equal(original.operationId, applies[1]['operationId']);
  assert.equal(original.method, 'bookshelf.group.assign');
  assert.equal(original.sourceId, 'local');
  assert.equal(original.bookId, 'wb01-batch-b');
  assert.equal(original.group, '待读');
  assert.equal(original.blocked, true);
  assert.equal(original.canContinueOriginal, false);

  const shelfGroup = async (bookId: string): Promise<string> => {
    const { data } = await cli.request('bookshelf.get', { sourceId: 'local', bookId });
    const book = data['book'] as JsonObject | null;
    assert.ok(book !== null && book !== undefined, `shelf book ${bookId} must exist`);
    return typeof book['group'] === 'string' ? book['group'] as string : '';
  };
  assert.equal(await shelfGroup('wb01-batch-a'), '待读');
  assert.equal(await shelfGroup('wb01-batch-b'), '待读', 'Core applied the second assignment before the reply was lost');
  assert.equal(await shelfGroup('wb01-batch-c'), '');

  const emptyQueries = queries.filter(query => query['operationId'] === undefined);
  assert.equal(emptyQueries.length, 2, 'each dispatched write queries the Core head before its own sequence');
  const exactBeforeRecovery = queries.filter(query => query['operationId'] !== undefined);
  assert.equal(exactBeforeRecovery.length, 0, 'a lost reply must not trigger an implicit replay or query');

  orchestrator.reconcile(result.receipt!.facts.generation!, 'batch');
  await waitFor(() => {
    const snapshot = orchestrator.currentSnapshot();
    return !snapshot.busy && snapshot.receipt?.receipt.confirmation === 'confirmed';
  }, 'late receipt reconciliation for the exact original');
  const exactQueries = queries.filter(query => query['operationId'] !== undefined);
  assert.deepEqual(exactQueries, [{ operationId: original.operationId, expected: applies[1] }]);
  assert.equal(applies.length, 2, 'reconciliation reads the Core receipt without replaying the original apply');
  const recovered = orchestrator.currentSnapshot();
  assert.equal(recovered.receipt?.receipt.confirmation, 'confirmed');
  assert.equal(recovered.receipt?.receipt.readback, 'succeeded');
  assert.equal(recovered.mutationBlocked, false);
  assert.equal(recovered.managementMutation?.operationId, original.operationId);
  assert.equal(recovered.managementMutation?.blocked, false);
  assert.equal(recovered.managementMutation?.confirmation, 'confirmed');
  assert.equal(gateway.writesBlocked(), false);
  assert.equal(gateway.mutationSnapshot().operationId, undefined);
  assert.equal(await shelfGroup('wb01-batch-a'), '待读');
  assert.equal(await shelfGroup('wb01-batch-b'), '待读');
  assert.equal(await shelfGroup('wb01-batch-c'), '');

  const resumed = await orchestrator.assignBooksGroup([shelf[2]], '待读', 'batch');
  assert.equal(applies.length, 3);
  assert.equal(applies[2]['sequence'], 3);
  assert.deepEqual((applies[2]['mutation'] as JsonObject)['params'], {
    sourceId: 'local', bookId: 'wb01-batch-c', group: '待读',
  });
  assert.equal(resumed.receipt?.receipt.confirmation, 'confirmed');
  assert.equal(resumed.receipt?.receipt.readback, 'succeeded');
  assert.equal(resumed.mutationBlocked, false);
  assert.deepEqual(resumed.batchGroupResults.map(entry => [entry.bookId, entry.confirmation, entry.readback]), [
    ['wb01-batch-c', 'confirmed', 'succeeded'],
  ]);
  assert.equal(await shelfGroup('wb01-batch-c'), '待读');
});
