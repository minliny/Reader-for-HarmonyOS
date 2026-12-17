import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
    '/LocalBookImportGateway': 'export class LocalBookImportGateway {}',
    '/SourceGateway': 'export class SourceGateway {}',
    '/BookshelfViewModePreferences': 'export class BookshelfViewModePreferences { static instance = {}; }',
    '/ReaderThemeHost': 'export class ReaderThemeHost {}',
    '/BundledBookSourceSupply': 'export async function sha256Hex() { return "0".repeat(64); }',
  },
});

const { BookshelfOperationOwner } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/BookshelfFlowGateway.ts'
);
hooks.deregister();

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

test('WB01: settled readable admissions never evict an uncertain cancellation that still owns retry identity', async () => {
  let failCancel = true;
  let rejectTargetAdd: ((error: Error) => void) | undefined;
  const cancelCalls: string[] = [];
  const acquisitions = {
    addReadableBook: (params: Record<string, unknown>): Promise<{ data: Record<string, unknown> }> => {
      if (params['bookId'] === 'target') {
        return new Promise<{ data: Record<string, unknown> }>((_resolve, reject): void => { rejectTargetAdd = reject; });
      }
      return Promise.resolve({
        data: { sourceId: params['sourceId'], bookId: params['bookId'], created: true, addedAt: 100 },
      });
    },
    cancelReadableBook: async (_sourceId: string, bookId: string): Promise<void> => {
      if (failCancel) throw new Error('CANCEL_STATE_UNCONFIRMED');
      cancelCalls.push(bookId);
    },
  };
  const fakeRuntime = {
    supportsCoreCapability: () => false,
    currentLibraryActivationChecker: () => () => true,
    request: async (method: string) => method === 'bookshelf.get' ? { data: { book: null } } : { data: {} },
    bookAcquisitions: () => acquisitions,
  };
  const owner = new BookshelfOperationOwner(fakeRuntime as never);
  let latest: Array<{ key: string; canRetryCancellation?: boolean; confirmation: string; message: string }> = [];
  owner.observe(1, (_operation, readable) => {
    if (readable) {
      latest = readable.map((item) => ({
        key: item.key, canRetryCancellation: item.canRetryCancellation,
        confirmation: item.confirmation, message: item.message,
      }));
    }
  });

  const target = { sourceId: 'src', bookId: 'target', title: 'Target', author: 'Author' };
  const targetKey = target.sourceId + '\u0000' + target.bookId;
  const adding = owner.addReadable(target, () => true, () => {});
  await flush();
  assert.notEqual(rejectTargetAdd, undefined);
  // The user cancels while the add is still preparing; the cancellation reply is lost.
  await owner.cancelReadable(target.sourceId, target.bookId, () => true, () => {});
  rejectTargetAdd!(new Error('ADD_PREPARATION_ABORTED'));
  await adding;
  assert.equal(latest.find(row => row.key === targetKey)?.canRetryCancellation, true);

  for (let index = 0; index < 40; index += 1) {
    await owner.addReadable(
      { sourceId: 'src', bookId: `other-${index}`, title: `Other ${index}`, author: 'Author' },
      () => true,
      () => {},
    );
  }
  const retained = latest.find(row => row.key === targetKey);
  assert.equal(retained?.canRetryCancellation, true,
    'the uncertain cancellation must keep its retry identity after settled admissions');
  assert.equal(cancelCalls.length, 0);

  failCancel = false;
  await owner.cancelReadable(target.sourceId, target.bookId, () => true, () => {});
  assert.deepEqual(cancelCalls, ['target']);
  const confirmed = latest.find(row => row.key === targetKey);
  assert.equal(confirmed?.canRetryCancellation, false);
  assert.equal(confirmed?.message, '已取消加入书架');
});
