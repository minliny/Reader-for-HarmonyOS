import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const prefData = new Map<string, string | number | boolean>();
let currentOwnerRef: object | undefined;
let flushInterceptor: ((data: Map<string, string | number | boolean>) => void) | undefined;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const stubMap = new Map<string, string>([
      ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
      ['@ohos.data.preferences', `
        const makeStore = () => ({
          async get(k, d) { return globalThis.__rgPrefs.has(k) ? globalThis.__rgPrefs.get(k) : d; },
          async put(k, v) { globalThis.__rgPrefs.set(k, v); },
          async flush() { globalThis.__rgFlush?.(globalThis.__rgPrefs); },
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

const globals = globalThis as Record<string, unknown>;
globals['__rgPrefs'] = prefData;
globals['__rgFlush'] = (data: Map<string, string | number | boolean>) => flushInterceptor?.(data);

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
  onAccumulate?: (params: Record<string, unknown>, callIndex: number) => 'dropAckAfterCommit' | 'failBeforeCommit' | 'ok' | Promise<'dropAckAfterCommit' | 'failBeforeCommit' | 'ok'>;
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
        const action = options.onAccumulate ? await options.onAccumulate(params, accumulateCalls) : 'ok';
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
  return {
    owner,
    committed,
    getHead: () => head,
    getTotalReadTime: () => totalReadTime,
    getAccumulateCalls: () => accumulateCalls,
  };
}

function emptyOutbox(): { version: number; active?: unknown; tail: unknown[] } {
  const raw = prefData.get('delta-outbox-v2');
  return typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) as { version: number; active?: unknown; tail: unknown[] } : { version: 2, tail: [] };
}

test('Window 1: handoff immediately followed by Runtime shutdown transfers once to replacement and persists across restart', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-w1');
  flushInterceptor = undefined;

  const core = createFakeCoreRuntime();
  currentOwnerRef = core.owner;
  const dyingGateway = new ReadingRecordGateway(core.owner as never);

  const intent = dyingGateway.createIntent('窗口1立即关闭', 11000, 100);
  dyingGateway.handoff(intent);
  // Immediately close Runtime before stagePending/recover completes.
  dyingGateway.stopBackground();

  // Hand off to a new Runtime instance and drain.
  const nextCore = createFakeCoreRuntime();
  currentOwnerRef = nextCore.owner;
  const successorGateway = new ReadingRecordGateway(nextCore.owner as never);
  await successorGateway.recover();
  successorGateway.stopBackground();

  assert.deepEqual(core.committed, []);
  assert.deepEqual(nextCore.committed, [
    { operationId: 'dev-w1/1', sequence: 1, bookName: '窗口1立即关闭', elapsedMillis: 11000 },
  ]);

  // Simulate process restart with the Core receipt still at sequence=1: zero replays.
  const restartedCore = createFakeCoreRuntime({
    initialHead: {
      operationId: 'dev-w1/1', sequence: 1, deviceId: 'dev-w1', bookName: '窗口1立即关闭',
      elapsedMillis: 11000, readAt: 100, totalMillis: 11000,
    },
  });
  currentOwnerRef = restartedCore.owner;
  const restartedGateway = new ReadingRecordGateway(restartedCore.owner as never);
  await restartedGateway.recover();
  restartedGateway.stopBackground();

  assert.deepEqual(restartedCore.committed, []);
  assert.equal(prefData.get('delta-journal-v1'), '');
  assert.equal(emptyOutbox().active, undefined);
  assert.equal(emptyOutbox().tail.length, 0);
});

test('Window 2: delta-pending-v1 + delta-outbox-v2 migration survives flush failure, Core commit with lost ACK, and restart', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-w2');
  flushInterceptor = undefined;

  // Pre-seed delta-pending-v1 + delta-outbox-v2 + already-committed duplicate acc-1 in delta-journal-v1.
  const dupIntent = {
    acceptanceId: 'acc-w2-dup',
    bookName: '已落库待结清',
    elapsedMillis: 7000,
    readAt: 100,
    deviceId: 'dev-w2',
    sequence: 1,
    operationId: 'dev-w2/1',
  };
  prefData.set('delta-journal-v1', JSON.stringify({ phase: 'pending', ...dupIntent }));
  prefData.set('delta-outbox-v2', JSON.stringify({
    version: 2,
    active: { acceptanceId: dupIntent.acceptanceId, bookName: dupIntent.bookName, elapsedMillis: dupIntent.elapsedMillis, readAt: dupIntent.readAt },
    tail: [{ acceptanceId: 'acc-w2-outbox', bookName: '旧队列条目', elapsedMillis: 8000, readAt: 200 }],
  }));
  prefData.set('delta-pending-v1', JSON.stringify([
    { acceptanceId: 'acc-w2-outbox', bookName: '旧队列条目', elapsedMillis: 8000, readAt: 200 },
    { acceptanceId: 'acc-w2-new', bookName: '新队列遗留', elapsedMillis: 9000, readAt: 300 },
  ]));

  let flushCount = 0;
  // Fail the first flush (outbox migration write), succeed subsequently while Core drops ACK on acc-w2-new.
  flushInterceptor = () => {
    flushCount += 1;
    if (flushCount === 1) throw new Error('disk flush failed during migration');
  };

  let droppedAck = false;
  const core = createFakeCoreRuntime({
    initialHead: {
      operationId: 'dev-w2/1', sequence: 1, deviceId: 'dev-w2', bookName: '已落库待结清',
      elapsedMillis: 7000, readAt: 100, totalMillis: 7000,
    },
    onAccumulate: (params) => {
      if (params['bookName'] === '新队列遗留' && !droppedAck) {
        droppedAck = true;
        return 'dropAckAfterCommit';
      }
      return 'ok';
    },
  });
  currentOwnerRef = core.owner;
  const firstGateway = new ReadingRecordGateway(core.owner as never);

  // Attempt 1: outbox migration flush fails; delta-pending-v1 must stay intact on disk.
  await firstGateway.recover();
  assert.ok(String(prefData.get('delta-pending-v1')).includes('acc-w2-new'));
  assert.equal(core.committed.length, 0);

  // Attempt 2: migration flush succeeds & drains outbox, then Core commits acc-w2-new (seq 3) and drops ACK.
  await firstGateway.recover();
  firstGateway.stopBackground();

  assert.equal(prefData.get('delta-pending-v1'), '');
  assert.deepEqual(core.committed, [
    { operationId: 'dev-w2/2', sequence: 2, bookName: '旧队列条目', elapsedMillis: 8000 },
    { operationId: 'dev-w2/3', sequence: 3, bookName: '新队列遗留', elapsedMillis: 9000 },
  ]);

  // Process restarts after lost ACK: new gateway reconciles seq=3 via receipt without re-accumulating.
  const restartedCore = createFakeCoreRuntime({
    initialHead: {
      operationId: 'dev-w2/3', sequence: 3, deviceId: 'dev-w2', bookName: '新队列遗留',
      elapsedMillis: 9000, readAt: 300, totalMillis: 24000,
    },
  });
  currentOwnerRef = restartedCore.owner;
  const restartedGateway = new ReadingRecordGateway(restartedCore.owner as never);
  await restartedGateway.recover();
  restartedGateway.stopBackground();
  flushInterceptor = undefined;

  assert.deepEqual(restartedCore.committed, []);
  assert.equal(restartedCore.getTotalReadTime(), 24000);
  assert.equal(prefData.get('delta-journal-v1'), '');
  assert.equal(prefData.get('delta-pending-v1'), '');
  assert.equal(emptyOutbox().active, undefined);
  assert.equal(emptyOutbox().tail.length, 0);
});

test('Window 3: interleaving new handoffs while settling and clearing older delta settles each exactly once', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-w3');
  flushInterceptor = undefined;

  let releaseFirstAck: (() => void) | undefined;
  const firstAckEntered = new Promise<void>((resolve) => {
    // helper signal installed below
    void resolve;
  });
  void firstAckEntered;
  let notifyFirstEntered: (() => void) | undefined;
  const onFirstEntered = new Promise<void>((resolve) => { notifyFirstEntered = resolve; });

  const core = createFakeCoreRuntime({
    onAccumulate: async (params, callIndex) => {
      void params;
      if (callIndex === 1) {
        notifyFirstEntered?.();
        await new Promise<void>((resolve) => { releaseFirstAck = resolve; });
      }
      return 'ok';
    },
  });
  currentOwnerRef = core.owner;
  const gateway = new ReadingRecordGateway(core.owner as never);

  const intentA = gateway.createIntent('同一本书', 10000, 100);
  gateway.handoff(intentA);
  await onFirstEntered;

  // Interleave same-book intent B + another-book intent C while A is in-flight / settling / clearing.
  const intentB = gateway.createIntent('同一本书', 8000, 200);
  const intentC = gateway.createIntent('另一本书', 5000, 300);
  gateway.handoff(intentB);
  gateway.handoff(intentC);
  await new Promise((resolve) => setTimeout(resolve, 10));

  releaseFirstAck?.();
  await gateway.recover();
  // Drain any newly staged follow-up turn triggered by interleaved handoff.
  for (let i = 0; i < 4; i += 1) {
    if (gateway.recoveryState().pendingBooks === 0) break;
    await gateway.recover();
  }
  gateway.stopBackground();

  assert.deepEqual(core.committed.map((c) => [c.sequence, c.bookName, c.elapsedMillis]), [
    [1, '同一本书', 10000],
    [2, '同一本书', 8000],
    [3, '另一本书', 5000],
  ]);
  assert.equal(core.getTotalReadTime(), 23000);

  // Restart check: nothing pending, no duplicate writes.
  const restartedCore = createFakeCoreRuntime({
    initialHead: {
      operationId: 'dev-w3/3', sequence: 3, deviceId: 'dev-w3', bookName: '另一本书',
      elapsedMillis: 5000, readAt: 300, totalMillis: 23000,
    },
  });
  currentOwnerRef = restartedCore.owner;
  const restartedGateway = new ReadingRecordGateway(restartedCore.owner as never);
  await restartedGateway.recover();
  restartedGateway.stopBackground();

  assert.deepEqual(restartedCore.committed, []);
});

test('ReaderReadingRecordHost transfers elapsed millis cleanly across retired gateway to active successor', async () => {
  prefData.clear();
  prefData.set('device-id', 'dev-host');
  flushInterceptor = undefined;

  const deadCore = createFakeCoreRuntime();
  currentOwnerRef = deadCore.owner;
  const deadGateway = new ReadingRecordGateway(deadCore.owner as never);
  deadGateway.stopBackground();

  const logged: Error[] = [];
  const host = new ReaderReadingRecordHost(
    deadGateway,
    () => '宿主切换测试书籍',
    (err) => logged.push(err),
    () => 5000,
    () => 1,
    () => {},
  );
  host.pendingMillis = 7500;
  host.handoff();

  assert.equal(logged.length, 0);
  assert.equal(host.pendingMillis, 0);

  const liveCore = createFakeCoreRuntime();
  currentOwnerRef = liveCore.owner;
  const liveGateway = new ReadingRecordGateway(liveCore.owner as never);
  await liveGateway.recover();
  liveGateway.stopBackground();

  assert.deepEqual(liveCore.committed, [
    { operationId: 'dev-host/1', sequence: 1, bookName: '宿主切换测试书籍', elapsedMillis: 7500 },
  ]);
});

test('historical confirmed duration never accumulates again when Core has advanced', async () => {
  prefData.clear(); flushInterceptor = undefined;
  const first = {acceptanceId: 'old', bookName: 'old book', elapsedMillis: 5, readAt: 1, deviceId: 'device', sequence: 1, operationId: 'device/1'};
  const receipt = {...first, author: '', record: {deviceId: 'device', bookName: 'old book', readTime: 5, lastRead: 1}};
  prefData.set('delta-journal-v1', JSON.stringify({...first, phase:'confirmed', receipt}));
  prefData.set('delta-pending-v1',JSON.stringify([first]));
  prefData.set('device-id','device');
  const core = createFakeCoreRuntime({ initialHead:{deviceId:'device',sequence:2,operationId:'device/2', elapsedMillis:8,readAt:2,bookName:'other book',totalMillis:13} });
  currentOwnerRef = core.owner;
  const g = new ReadingRecordGateway(core.owner as never);
  await g.recover();
  assert.equal(g.recoveryState().lastError,'');
  assert.deepEqual(core.committed,[]);
  assert.equal(emptyOutbox().active, undefined);
  g.stopBackground();
});

test('overflow legacy durations keep a durable untransferred suffix through first dispatch', async () => {
  prefData.clear(); flushInterceptor = undefined;
  const facts = Array.from({length:131},(_,i)=>({acceptanceId:'id-'+i,bookName:'book-'+i,elapsedMillis:1,readAt:i}));
  prefData.set('delta-pending-v1',JSON.stringify(facts));
  prefData.set('device-id','device');
  let remainder: string | undefined;
  const core = createFakeCoreRuntime({onAccumulate:() => {
    if (remainder === undefined) remainder=String(prefData.get('delta-pending-v1'));
    return 'ok';
  }});
  currentOwnerRef=core.owner;
  const g = new ReadingRecordGateway(core.owner as never);
  await g.recover();
  assert.deepEqual(core.committed.map(r=>r.bookName),facts.map(r=>r.bookName));
  assert.ok(remainder && JSON.parse(remainder).some((r:{acceptanceId:string})=>r.acceptanceId==='id-130'));
  g.stopBackground();
});

for (const bad of ['duplicate','incomplete'] as const) {
  test('invalid v2 '+bad+' is retained and never issued a fresh sequence', async () => {
    prefData.clear(); flushInterceptor = undefined;
    const a={acceptanceId:'one',bookName:'old',elapsedMillis:2,readAt:8};
    const raw=JSON.stringify({version:2,active:bad==='duplicate'?a:{...a,sequence:1},tail:bad==='duplicate'?[a]:[]});
    prefData.set('delta-outbox-v2',raw);
    const core=createFakeCoreRuntime(); currentOwnerRef=core.owner;
    const g=new ReadingRecordGateway(core.owner as never);
    await g.recover(); g.stopBackground();
    assert.equal(core.getAccumulateCalls(),0);
    assert.equal(prefData.get('delta-outbox-v2'),raw);
  });
}
