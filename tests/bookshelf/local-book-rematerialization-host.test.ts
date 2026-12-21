import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderLibraryActivationScope, flushRegisteredLibraryCaches } from '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts';
import {
  STRICT_ARKDATA_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkData': STRICT_ARKDATA_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});
const { LocalBookImportGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
hooks.deregister();

test('rematerializeRetainedLocalBook returns false when retained .source file is missing', async () => {
  const calls: string[] = [];
  const runtime = {
    currentLibraryActivationChecker: () => () => true,
    admitsDirectoryState: () => true,
    trackLibraryOperation<T>(task: Promise<T>) { return task; },
    localBooks: {
      async retainedLocalBookSourcePath() { return undefined; },
    },
    async request(method: string) { calls.push(method); assert.fail('unexpected method: ' + method); },
  };
  const gateway = new LocalBookImportGateway(runtime as never);
  assert.equal(await gateway.rematerializeRetainedLocalBook('book-missing', 'Novel'), false);
  assert.equal(calls.length, 0);
});

function recoveryRig() {
  const activation = new ReaderLibraryActivationScope();
  const pending = new Set<Promise<unknown>>();
  const calls: string[] = [];
  const deferred: unknown[] = [];
  const token = { transactionId: 'library-a' };
  const owner = {
    closing: false,
    admitsDirectoryState: () => !owner.closing,
    currentLibraryActivationChecker: () => activation.current(),
    trackLibraryOperation<T>(task: Promise<T>) {
      pending.add(task);
      void task.finally(() => pending.delete(task));
      return task;
    },
    localBooks: {
      async retainedLocalBookSourcePath(_id: string, _current: () => boolean) { return 'isolated.source'; },
    },
    async enqueuePendingLocalImportFinalize(value: unknown) { deferred.push(value); },
    beforeDispatch: async (_method: string): Promise<void> => {},
    afterDispatch: async (_method: string): Promise<void> => {},
    async request(method: string, _params: unknown, options?: { canDispatch?: () => boolean; shouldCancel?: () => boolean }) {
      await owner.beforeDispatch(method);
      if (options?.canDispatch?.() === false || options?.shouldCancel?.() === true) throw new Error('not dispatched');
      if (method === 'bookshelf.get') {
        return { data: { book: { sourceId: 'local', bookId: 'book-a', title: 'Novel', author: 'A', addedAt: 1, sortIndex: 0 } } };
      }
      calls.push(method);
      await owner.afterDispatch(method);
      if (method === 'import.parse') return { data: { preview: { summary: { integrity: { schemaVersion: 1, readability: 'complete' } } } } };
      if (method === 'import.persist') return { data: { rollbackToken: token } };
      if (method === 'import.finalize') return { data: { kind: 'localBook', data: { finalized: true } } };
      throw new Error('unexpected command ' + method);
    },
  };
  const gateway = new LocalBookImportGateway(owner as never);
  return { owner, activation, calls, pending, deferred, token, run: () => gateway.rematerializeRetainedLocalBook('book-a', 'Novel') };
}

test('retiring the lookup never dispatches parse or evicts the successor recovery for the same book', async () => {
  const { owner, activation, calls, run } = recoveryRig();
  const entered = Promise.withResolvers<void>(), first = Promise.withResolvers<string>(), second = Promise.withResolvers<string>();
  let lookups = 0;
  owner.localBooks.retainedLocalBookSourcePath = async () => {
    entered.resolve();
    return ++lookups === 1 ? first.promise : second.promise;
  };
  const stale = run();
  await entered.promise;
  const release = activation.holdForRestore()!;
  flushRegisteredLibraryCaches(undefined, owner);
  const blocked = run();
  release(true);
  const fresh = run();
  first.resolve('isolated.source');
  second.resolve('isolated.source');
  assert.deepEqual(await Promise.all([stale, blocked, fresh]), [false, false, true]);
  assert.equal(lookups, 2);
  assert.deepEqual(calls, ['import.parse', 'import.persist', 'import.finalize']);
});

test('retired parse and persist requests fail before Core dispatch', async () => {
  for (const phase of ['import.parse', 'import.persist']) {
    const { owner, activation, calls, run } = recoveryRig();
    owner.beforeDispatch = async method => { if (method === phase) activation.rotate(); };
    assert.equal(await run(), false);
    assert.deepEqual(calls, phase === 'import.persist' ? ['import.parse'] : []);
  }
});

test('replacement waits for temporary parse state and the original finalize receipt', async () => {
  const { owner, pending, calls, run } = recoveryRig();
  const tracked: boolean[] = [];
  owner.afterDispatch = async () => { tracked.push(pending.size === 1); };
  assert.equal(await run(), true);
  assert.deepEqual(calls, ['import.parse', 'import.persist', 'import.finalize']);
  assert.deepEqual(tracked, [true, true, true]);
  assert.equal(pending.size, 0);
});

test('owner close stops at parse or hands the committed receipt to the original host without rollback', async () => {
  for (const phase of ['import.parse', 'import.persist']) {
    const { owner, calls, deferred, token, run } = recoveryRig();
    owner.afterDispatch = async method => { if (method === phase) owner.closing = true; };
    assert.equal(await run(), false);
    assert.deepEqual(calls, phase === 'import.parse' ? ['import.parse'] : ['import.parse', 'import.persist']);
    assert.deepEqual(deferred, phase === 'import.parse' ? [] : [token]);
  }
});

test('neither old migration messages nor late failures belong to the successor library', async () => {
  for (const late of [false, true]) {
    const { owner, activation, run } = recoveryRig();
    const retire = () => { activation.rotate(); flushRegisteredLibraryCaches(undefined, owner); };
    owner.afterDispatch = async () => {
      if (late) retire();
      throw new Error('local_book_position_migration_required');
    };
    assert.equal(await run(), false);
    if (!late) {
      assert.match(LocalBookImportGateway.rematerializeFailureMessage('book-a'), /已保留/);
      retire();
    }
    assert.match(LocalBookImportGateway.rematerializeFailureMessage('book-a'), /原文件缺失/);
  }
});

test('retired receipt cannot enter the next library and a failed cleanup handoff is not success', async () => {
  for (const retired of [false, true]) {
    const { owner, activation, calls, run } = recoveryRig();
    let handoffs = 0;
    owner.afterDispatch = async method => {
      if (method === 'import.persist' && retired) activation.rotate();
      if (method === 'import.finalize') throw new Error('finalize unavailable');
    };
    owner.enqueuePendingLocalImportFinalize = async () => { handoffs++; throw new Error('queue full'); };
    assert.equal(await run(), false);
    assert.equal(handoffs, retired ? 0 : 1);
    assert.deepEqual(calls, ['import.parse', 'import.persist', ...Array(retired ? 0 : 3).fill('import.finalize')]);
  }
});
