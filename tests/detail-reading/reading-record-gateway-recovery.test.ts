import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const prefData = new Map<string, string | number | boolean>();
let currentOwnerRef: object | undefined;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const stubMap = new Map<string, string>([
      ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
      ['@ohos.data.preferences', `
        const makeStore = () => ({
          async get(k, d) { return globalThis.__rgPrefs.has(k) ? globalThis.__rgPrefs.get(k) : d; },
          async put(k, v) { globalThis.__rgPrefs.set(k, v); },
          async flush() {},
        });
        export default { async getPreferences() { return makeStore(); } };
      `],
      ['@ohos.util', `
        let uuidCounter = 0;
        export default {
          generateRandomUUID() { uuidCounter += 1; return '00000000-0000-4000-8000-' + String(uuidCounter).padStart(12, '0'); },
          TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
        };
      `],
    ]);
    const port = stubMap.get(specifier);
    if (port !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

(globalThis as Record<string, unknown>)['__rgPrefs'] = prefData;

const { registerRuntimeOwnerAccessors } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const { ReadingRecordGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingRecordGateway.ts');
const { ReaderReadingRecordHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderReadingRecordHost.ts');
hooks.deregister();

registerRuntimeOwnerAccessors(
  () => currentOwnerRef as object,
  (candidate) => candidate === currentOwnerRef,
);

function createFakeCoreRuntime(options: {
  initialHead?: {
    operationId: string; sequence: number; deviceId: string; bookName: string;
    elapsedMillis: number; readAt: number; totalMillis: number;
  };
  onReadHead?: () => void;
  onAccumulate?: (params: Record<string, unknown>, callIndex: number) => 'dropAckAfterCommit' | 'failBeforeCommit' | 'ok';
} = {}) {
  let head: Record<string, unknown> | null = options.initialHead ? {
    operationId: options.initialHead.operationId,
    sequence: options.initialHead.sequence,
    deviceId: options.initialHead.deviceId,
    bookName: options.initialHead.bookName,
    author: '',
    elapsedMillis: options.initialHead.elapsedMillis,
    readAt: options.initialHead.readAt,
    record: {
      deviceId: options.initialHead.deviceId,
      bookName: options.initialHead.bookName,
      readTime: options.initialHead.totalMillis,
      lastRead: options.initialHead.readAt,
    },
  } : null;
  let totalReadTime = options.initialHead?.totalMillis ?? 0;
  let accumulateCalls = 0;
  const committed: Array<{ operationId: string; sequence: number; bookName: string; elapsedMillis: number }> = [];

  const owner = {
    getUIAbilityContext() { return { filesDir: '/tmp/reading-record-test' }; },
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'read-record.accumulate-receipt') {
        options.onReadHead?.();
        return { data: { receipt: head } };
      }
      if (method === 'read-record.accumulate') {
        accumulateCalls += 1;
        const action = options.onAccumulate ? options.onAccumulate(params, accumulateCalls) : 'ok';
        if (action === 'failBeforeCommit') {
          throw new Error('transient core rpc error');
        }
        totalReadTime += params['elapsedMillis'] as number;
        const receipt = {
          operationId: params['operationId'] as string,
          sequence: params['sequence'] as number,
          deviceId: params['deviceId'] as string,
          bookName: params['bookName'] as string,
          author: '',
          elapsedMillis: params['elapsedMillis'] as number,
          readAt: params['readAt'] as number,
          record: {
            deviceId: params['deviceId'] as string,
            bookName: params['bookName'] as string,
            readTime: totalReadTime,
            lastRead: params['readAt'] as number,
          },
        };
        head = receipt;
        committed.push({
          operationId: receipt.operationId,
          sequence: receipt.sequence,
          bookName: receipt.bookName,
          elapsedMillis: receipt.elapsedMillis,
        });
        if (action === 'dropAckAfterCommit') {
          throw new Error('Reader-Core request timed out: 1');
        }
        return { data: { receipt } };
      }
      throw new Error(`unexpected method: ${method}`);
    },
  };
  return { owner, committed, getHead: () => head, getAccumulateCalls: () => accumulateCalls };
}

test('ReadingRecordGateway legacy migration settles journal + outbox duplicate acceptanceId without double-counting', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-1');
  const dupIntent = {
    acceptanceId: 'acc-dup-1',
    bookName: '剑来',
    elapsedMillis: 30000,
    readAt: 1000,
    deviceId: 'dev-1',
    sequence: 1,
    operationId: 'dev-1/1',
  };
  const extraIntent = {
    acceptanceId: 'acc-extra-2',
    bookName: '雪中悍刀行',
    elapsedMillis: 15000,
    readAt: 2000,
  };
  // Old runtime committed sequence=1 to Core, wrote pending journal, exited before removing acc-dup-1 from outbox.
  prefData.set('delta-journal-v1', JSON.stringify({ phase: 'pending', ...dupIntent }));
  prefData.set('delta-outbox-v2', JSON.stringify({
    version: 2,
    active: { acceptanceId: dupIntent.acceptanceId, bookName: dupIntent.bookName, elapsedMillis: dupIntent.elapsedMillis, readAt: dupIntent.readAt },
    tail: [extraIntent],
  }));

  const core = createFakeCoreRuntime({
    initialHead: {
      operationId: 'dev-1/1', sequence: 1, deviceId: 'dev-1', bookName: '剑来',
      elapsedMillis: 30000, readAt: 1000, totalMillis: 30000,
    },
  });
  currentOwnerRef = core.owner;
  const gateway = new ReadingRecordGateway(core.owner as never);
  await gateway.recover();
  gateway.stopBackground();

  // acc-dup-1 settled via receipt without re-accumulating; only acc-extra-2 ran on sequence=2.
  assert.equal(core.committed.length, 1);
  assert.deepEqual(core.committed[0], {
    operationId: 'dev-1/2', sequence: 2, bookName: '雪中悍刀行', elapsedMillis: 15000,
  });
  assert.equal(prefData.get('delta-journal-v1'), '');
  assert.equal(prefData.get('delta-outbox-v2'), '');
});

test('ReadingRecordGateway multi-item legacy outbox resumes from remaining items after interruption without replay', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-1');
  prefData.set('delta-outbox-v2', JSON.stringify({
    version: 2,
    active: { acceptanceId: 'acc-1', bookName: 'Book A', elapsedMillis: 10000, readAt: 100 },
    tail: [{ acceptanceId: 'acc-2', bookName: 'Book B', elapsedMillis: 20000, readAt: 200 }],
  }));

  let failOnSecond = true;
  const core = createFakeCoreRuntime({
    onAccumulate: (_params, callIndex) => (failOnSecond && callIndex === 2 ? 'failBeforeCommit' : 'ok'),
  });
  currentOwnerRef = core.owner;
  const firstGateway = new ReadingRecordGateway(core.owner as never);
  await firstGateway.recover();
  firstGateway.stopBackground();

  assert.equal(core.committed.length, 1);
  assert.equal(core.committed[0].bookName, 'Book A');
  // acc-1 was removed from outbox; acc-2 stayed in outbox and its pending sequence=2 stayed in journal or retries cleanly.
  failOnSecond = false;
  const secondGateway = new ReadingRecordGateway(core.owner as never);
  await secondGateway.recover();
  secondGateway.stopBackground();

  assert.equal(core.committed.length, 2);
  assert.deepEqual(core.committed.map((c) => [c.sequence, c.bookName, c.elapsedMillis]), [
    [1, 'Book A', 10000],
    [2, 'Book B', 20000],
  ]);
  assert.equal(prefData.get('delta-outbox-v2'), '');
});

test('ReadingRecordGateway keeps same-book new delta B isolated when active delta A loses ACK', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-1');
  const core = createFakeCoreRuntime({
    onAccumulate: (_params, callIndex) => (callIndex === 1 ? 'dropAckAfterCommit' : 'ok'),
  });
  currentOwnerRef = core.owner;
  const gateway = new ReadingRecordGateway(core.owner as never);

  const intentA = gateway.createIntent('同一本书', 12000, 500);
  gateway.handoff(intentA);
  await gateway.recover(); // sequence=1 commits to Core, ACK lost -> activeIntent A remains numbered

  // Now delta B for the exact same book arrives before A's recovery completes.
  const intentB = gateway.createIntent('同一本书', 8000, 900);
  gateway.handoff(intentB);
  await gateway.recover();
  gateway.stopBackground();

  // Must commit A (12000ms) on seq 1 ONCE, then B (8000ms) on seq 2 ONCE => total 20000ms (never 32000ms!).
  assert.deepEqual(core.committed.map((c) => [c.sequence, c.elapsedMillis]), [
    [1, 12000],
    [2, 8000],
  ]);
  assert.equal((core.getHead() as { record: { readTime: number } }).record.readTime, 20000);
});

test('ReaderReadingRecordHost keeps pendingMillis when ReadingRecordGateway is retired', () => {
  prefData.clear();
  const core = createFakeCoreRuntime();
  currentOwnerRef = core.owner;
  const gateway = new ReadingRecordGateway(core.owner as never);
  gateway.stopBackground();

  const logged: Error[] = [];
  const host = new ReaderReadingRecordHost(
    gateway,
    () => '测试书籍',
    (err) => logged.push(err),
    () => 5000,
    () => 1,
    () => {},
  );
  host.pendingMillis = 7500;
  host.handoff();

  assert.equal(host.pendingMillis, 7500);
  assert.equal(logged.length, 1);
  assert.match(logged[0].message, /已退役/);
});

test('ReadingRecordGateway persists active handoff delta so process restart recovers before RPC', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-1');
  const core = createFakeCoreRuntime({
    onAccumulate: () => 'failBeforeCommit',
  });
  currentOwnerRef = core.owner;
  const oldGateway = new ReadingRecordGateway(core.owner as never);
  const intent = oldGateway.createIntent('未发送书籍', 9000, 300);
  oldGateway.handoff(intent);
  await oldGateway.recover(); // persists delta-pending-v1 + delta-journal-v1; fails RPC
  oldGateway.stopBackground();

  // Restart into a brand-new gateway + healthy RPC runtime
  const healthyCore = createFakeCoreRuntime();
  currentOwnerRef = healthyCore.owner;
  const newGateway = new ReadingRecordGateway(healthyCore.owner as never);
  await newGateway.recover();
  newGateway.stopBackground();

  assert.deepEqual(healthyCore.committed.map((c) => [c.sequence, c.bookName, c.elapsedMillis]), [
    [1, '未发送书籍', 9000],
  ]);
});

test('ReadingRecordGateway retains activeIntent in pending queue if readHead fails before journal write and handoff B runs', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-1');
  let failReadHead = true;
  const failingCore = createFakeCoreRuntime({
    onReadHead: () => {
      if (failReadHead) throw new Error('readHead transient error');
    },
  });
  currentOwnerRef = failingCore.owner;
  const gateway = new ReadingRecordGateway(failingCore.owner as never);

  const intentA = gateway.createIntent('预写失败书籍A', 4000, 100);
  gateway.handoff(intentA);
  await gateway.recover(); // pendingLoaded is now true; activeIntent A failed in readHead before delta-journal-v1 was written
  assert.equal(prefData.get('delta-journal-v1') ?? '', '');

  const intentB = gateway.createIntent('新入队书籍B', 6000, 200);
  gateway.handoff(intentB); // triggers persistPendingInbox() while activeIntent is still holding intentA
  await new Promise((resolve) => setTimeout(resolve, 20));
  gateway.stopBackground();

  failReadHead = false;
  const healthyCore = createFakeCoreRuntime();
  currentOwnerRef = healthyCore.owner;
  const restartedGateway = new ReadingRecordGateway(healthyCore.owner as never);
  await restartedGateway.recover();
  restartedGateway.stopBackground();

  assert.deepEqual(healthyCore.committed.map((c) => [c.sequence, c.bookName, c.elapsedMillis]), [
    [1, '预写失败书籍A', 4000],
    [2, '新入队书籍B', 6000],
  ]);
});
