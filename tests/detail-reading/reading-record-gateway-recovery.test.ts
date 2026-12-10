import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
  STRICT_PERFORMANCE_KIT_STUB,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  persistedPreferenceMap,
  resetStrictHarmonyPreferences,
  simulatePreferencesProcessRestart,
} from '../helpers/strict-harmony-preferences-stub.ts';

const PREF_STORE_NAME = 'reader_read_record_host_v1';
let currentOwnerRef: object | undefined;
let flushInterceptor: ((data: Map<string, unknown>) => void) | undefined;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
  },
});

const globals = globalThis as Record<string, unknown>;
globals['__strictPrefsTest'] = {
  onFlush(_key: string, snapshot: Map<string, unknown>) {
    flushInterceptor?.(snapshot);
  },
};

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { registerRuntimeOwnerAccessors } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const { ReadingRecordGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingRecordGateway.ts');
const { ReaderReadingRecordHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderReadingRecordHost.ts');
const { flushRegisteredLibraryCaches } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
hooks.deregister();

registerRuntimeOwnerAccessors(
  () => currentOwnerRef as object,
  (candidate) => candidate === currentOwnerRef,
);

type RealReadingRecordRuntimeOptions = {
  dataDirectory: string;
  filesDir: string;
  onReadHead?: () => void;
  onAccumulate?: (params: Record<string, unknown>, callIndex: number) => 'dropAckAfterCommit' | 'failBeforeCommit' | 'ok' | Promise<'dropAckAfterCommit' | 'failBeforeCommit' | 'ok'>;
};

async function createRealTestDirs(t: TestContext, prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  const clis: Array<{ close(): Promise<void> }> = [];
  const gateways: Array<{ stopBackground(): void }> = [];
  const cleanups: Array<() => void> = [];
  t.after(async () => {
    for (const fn of cleanups.splice(0).reverse()) {
      fn();
    }
    for (const gw of gateways.splice(0).reverse()) {
      gw.stopBackground();
    }
    flushInterceptor = undefined;
    currentOwnerRef = undefined;
    const sharedState = (ReadingRecordGateway as unknown as { shared?: { retiredMemory?: unknown[] } }).shared;
    if (Array.isArray(sharedState?.retiredMemory)) {
      sharedState.retiredMemory.length = 0;
    }
    resetStrictHarmonyPreferences();
    for (const cli of clis.splice(0).reverse()) {
      await cli.close();
    }
    await rm(root, { recursive: true, force: true });
  });
  await Promise.all([mkdir(filesDir, { recursive: true }), mkdir(dataDirectory, { recursive: true })]);
  return {
    root,
    filesDir,
    dataDirectory,
    trackCli: (cli: { close(): Promise<void> }) => { clis.push(cli); },
    trackGateway: (gw: { stopBackground(): void }) => { gateways.push(gw); },
    trackCleanup: (fn: () => void) => { cleanups.push(fn); },
  };
}

async function createRealCoreRuntime(options: RealReadingRecordRuntimeOptions) {
  const cli = await createRealCoreCliRuntime({
    dataDirectory: options.dataDirectory,
    filesDir: options.filesDir,
    ErrorClass: ReaderCoreRequestError as never,
  });
  let head: Record<string, unknown> | null = null;
  let totalReadTime = 0;
  let accumulateCalls = 0;
  const committed: Array<{ operationId: string; sequence: number; bookName: string; elapsedMillis: number }> = [];

  const owner = {
    getUIAbilityContext() { return { filesDir: options.filesDir }; },
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'read-record.accumulate-receipt') {
        options.onReadHead?.();
        const res = await cli.request(method, params);
        const receipt = (res.data['receipt'] as Record<string, unknown> | null) ?? null;
        head = receipt;
        if (receipt && typeof receipt['record'] === 'object' && receipt['record'] !== null) {
          totalReadTime = Number((receipt['record'] as Record<string, unknown>)['readTime'] ?? 0);
        }
        return res;
      }
      if (method === 'read-record.accumulate') {
        accumulateCalls += 1;
        const action = options.onAccumulate ? await options.onAccumulate(params, accumulateCalls) : 'ok';
        if (action === 'failBeforeCommit') {
          throw new Error('transient core rpc error');
        }
        const res = await cli.request(method, params);
        const receipt = res.data['receipt'] as Record<string, unknown>;
        head = receipt;
        totalReadTime = Number(((receipt['record'] as Record<string, unknown> | undefined)?.['readTime']) ?? totalReadTime);
        committed.push({
          operationId: String(receipt['operationId']),
          sequence: Number(receipt['sequence']),
          bookName: String(receipt['bookName']),
          elapsedMillis: Number(receipt['elapsedMillis']),
        });
        if (action === 'dropAckAfterCommit') {
          throw new Error('Reader-Core request timed out: 1');
        }
        return res;
      }
      throw new Error(`unexpected method: ${method}`);
    },
  };
  return {
    owner,
    cli,
    committed,
    getHead: () => head,
    getTotalReadTime: () => totalReadTime,
    getAccumulateCalls: () => accumulateCalls,
  };
}

type PersistedOutbox = { version: number; active?: { acceptanceId: string }; tail: Array<{ acceptanceId: string }> };

function readOutbox(data: Map<string, unknown>): PersistedOutbox {
  const raw = data.get('delta-outbox-v2');
  return typeof raw === 'string' && raw.length > 0 ? JSON.parse(raw) as PersistedOutbox : { version: 2, tail: [] };
}

function emptyOutbox(filesDir: string) {
  return readOutbox(persistedPreferenceMap(filesDir, PREF_STORE_NAME));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

test('Window 1: handoff immediately followed by Runtime shutdown transfers once to replacement and persists across restart', async (t) => {
  resetStrictHarmonyPreferences();
  const dirs = await createRealTestDirs(t, 'reading-record-w1-');
  const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
  prefData().set('device-id', 'dev-w1');
  flushInterceptor = undefined;

  const core = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(core.cli);
  currentOwnerRef = core.owner;
  const dyingGateway = new ReadingRecordGateway(core.owner as never);
  dirs.trackGateway(dyingGateway);

  const intent = dyingGateway.createIntent('窗口1立即关闭', 11000, 100);
  dyingGateway.handoff(intent);
  // Immediately close Runtime before stagePending/recover completes.
  dyingGateway.stopBackground();

  // Hand off to a new Runtime instance on the same Core DB and drain.
  const nextCore = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(nextCore.cli);
  currentOwnerRef = nextCore.owner;
  const successorGateway = new ReadingRecordGateway(nextCore.owner as never);
  dirs.trackGateway(successorGateway);
  await successorGateway.recover();
  successorGateway.stopBackground();

  assert.deepEqual(core.committed, []);
  assert.deepEqual(nextCore.committed, [
    { operationId: 'dev-w1/1', sequence: 1, bookName: '窗口1立即关闭', elapsedMillis: 11000 },
  ]);

  // Simulate process restart with the Core receipt still at sequence=1: zero replays.
  const restartedCore = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(restartedCore.cli);
  currentOwnerRef = restartedCore.owner;
  const restartedGateway = new ReadingRecordGateway(restartedCore.owner as never);
  dirs.trackGateway(restartedGateway);
  await restartedGateway.recover();
  restartedGateway.stopBackground();

  assert.deepEqual(restartedCore.committed, []);
  assert.equal(prefData().get('delta-journal-v1'), '');
  assert.equal(emptyOutbox(dirs.filesDir).active, undefined);
  assert.equal(emptyOutbox(dirs.filesDir).tail.length, 0);
});

test('Window 2: delta-pending-v1 + delta-outbox-v2 migration survives flush failure, Core commit with lost ACK, and restart', async (t) => {
  resetStrictHarmonyPreferences();
  const dirs = await createRealTestDirs(t, 'reading-record-w2-');
  const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
  prefData().set('device-id', 'dev-w2');
  flushInterceptor = undefined;

  // Seed Core SQLite with seq=1 before testing migration & lost ACK.
  const seedCli = await createRealCoreCliRuntime({
    dataDirectory: dirs.dataDirectory,
    filesDir: dirs.filesDir,
    ErrorClass: ReaderCoreRequestError as never,
  });
  dirs.trackCli(seedCli);
  await seedCli.request('read-record.accumulate', {
    operationId: 'dev-w2/1',
    sequence: 1,
    deviceId: 'dev-w2',
    bookName: '已落库待结清',
    author: '',
    elapsedMillis: 7000,
    readAt: 100,
  });
  await seedCli.close();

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
  prefData().set('delta-journal-v1', JSON.stringify({ phase: 'pending', ...dupIntent }));
  prefData().set('delta-outbox-v2', JSON.stringify({
    version: 2,
    active: { acceptanceId: dupIntent.acceptanceId, bookName: dupIntent.bookName, elapsedMillis: dupIntent.elapsedMillis, readAt: dupIntent.readAt },
    tail: [{ acceptanceId: 'acc-w2-outbox', bookName: '旧队列条目', elapsedMillis: 8000, readAt: 200 }],
  }));
  prefData().set('delta-pending-v1', JSON.stringify([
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
  const core = await createRealCoreRuntime({
    dataDirectory: dirs.dataDirectory,
    filesDir: dirs.filesDir,
    onAccumulate: (params) => {
      if (params['bookName'] === '新队列遗留' && !droppedAck) {
        droppedAck = true;
        return 'dropAckAfterCommit';
      }
      return 'ok';
    },
  });
  dirs.trackCli(core.cli);
  currentOwnerRef = core.owner;
  const firstGateway = new ReadingRecordGateway(core.owner as never);
  dirs.trackGateway(firstGateway);

  // Attempt 1: outbox migration flush fails; delta-pending-v1 must stay intact on disk.
  await firstGateway.recover();
  assert.ok(String(prefData().get('delta-pending-v1')).includes('acc-w2-new'));
  assert.equal(core.committed.length, 0);

  // Attempt 2: migration flush succeeds & drains outbox, then Core commits acc-w2-new (seq 3) and drops ACK.
  await firstGateway.recover();
  firstGateway.stopBackground();

  assert.equal(prefData().get('delta-pending-v1'), '');
  assert.deepEqual(core.committed, [
    { operationId: 'dev-w2/2', sequence: 2, bookName: '旧队列条目', elapsedMillis: 8000 },
    { operationId: 'dev-w2/3', sequence: 3, bookName: '新队列遗留', elapsedMillis: 9000 },
  ]);

  // Process restarts after lost ACK: clear in-memory retiredMemory and preferences cache so recovery proves durable cold-restart state.
  const sharedState = (ReadingRecordGateway as unknown as { shared?: { retiredMemory?: unknown[] } }).shared;
  if (Array.isArray(sharedState?.retiredMemory)) {
    sharedState.retiredMemory.length = 0;
  }
  simulatePreferencesProcessRestart();
  const restartedCore = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(restartedCore.cli);
  currentOwnerRef = restartedCore.owner;
  const restartedGateway = new ReadingRecordGateway(restartedCore.owner as never);
  dirs.trackGateway(restartedGateway);
  await restartedGateway.recover();
  restartedGateway.stopBackground();
  flushInterceptor = undefined;

  assert.deepEqual(restartedCore.committed, []);
  assert.equal(restartedCore.getTotalReadTime(), 9000);
  const w2List = await restartedCore.cli.request('read-record.list', {});
  const w2Records = (w2List.data['records'] as Array<{ bookName: string; readTime: number }>) ?? [];
  assert.equal(w2Records.reduce((sum, r) => sum + r.readTime, 0), 24000);
  assert.equal(prefData().get('delta-journal-v1'), '');
  assert.equal(prefData().get('delta-pending-v1'), '');
  assert.equal(emptyOutbox(dirs.filesDir).active, undefined);
  assert.equal(emptyOutbox(dirs.filesDir).tail.length, 0);
});

test('Window 3: interleaving new handoffs while settling and clearing older delta settles each exactly once', async (t) => {
  resetStrictHarmonyPreferences();
  const dirs = await createRealTestDirs(t, 'reading-record-w3-');
  const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
  prefData().set('device-id', 'dev-w3');
  flushInterceptor = undefined;

  let releaseFirstAck: (() => void) | undefined;
  let notifyFirstEntered: (() => void) | undefined;
  const onFirstEntered = new Promise<void>((resolve) => { notifyFirstEntered = resolve; });

  const core = await createRealCoreRuntime({
    dataDirectory: dirs.dataDirectory,
    filesDir: dirs.filesDir,
    onAccumulate: async (_params, callIndex) => {
      if (callIndex === 1) {
        notifyFirstEntered?.();
        await withTimeout(new Promise<void>((resolve) => { releaseFirstAck = resolve; }), 5000, 'releaseFirstAck');
      }
      return 'ok';
    },
  });
  dirs.trackCli(core.cli);
  currentOwnerRef = core.owner;
  const gateway = new ReadingRecordGateway(core.owner as never);
  dirs.trackGateway(gateway);
  dirs.trackCleanup(() => { releaseFirstAck?.(); });

  const intentA = gateway.createIntent('同一本书', 10000, 100);
  gateway.handoff(intentA);
  await withTimeout(onFirstEntered, 5000, 'Window 3 onFirstEntered');

  // Interleave same-book intent B + another-book intent C while A is in-flight / settling / clearing.
  const intentB = gateway.createIntent('同一本书', 8000, 200);
  const intentC = gateway.createIntent('另一本书', 5000, 300);
  const interleavedHandoffsFlushed = Promise.withResolvers<void>();
  flushInterceptor = (snapshot) => {
    const { active, tail } = readOutbox(snapshot);
    if (active?.acceptanceId === intentA.acceptanceId &&
        tail.some(item => item.acceptanceId === intentB.acceptanceId) &&
        tail.some(item => item.acceptanceId === intentC.acceptanceId)) interleavedHandoffsFlushed.resolve();
  };
  gateway.handoff(intentB);
  gateway.handoff(intentC);
  await withTimeout(interleavedHandoffsFlushed.promise, 5000, 'interleaved B/C handoffs staged while A is settling');
  flushInterceptor = undefined;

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
  const w3List = await core.cli.request('read-record.list', {});
  const w3Records = (w3List.data['records'] as Array<{ bookName: string; readTime: number }>) ?? [];
  assert.equal(w3Records.find((r) => r.bookName === '同一本书')?.readTime, 18000);
  assert.equal(w3Records.find((r) => r.bookName === '另一本书')?.readTime, 5000);
  assert.equal(w3Records.reduce((sum, r) => sum + r.readTime, 0), 23000);

  // Restart check: nothing pending, no duplicate writes.
  const restartedCore = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(restartedCore.cli);
  currentOwnerRef = restartedCore.owner;
  const restartedGateway = new ReadingRecordGateway(restartedCore.owner as never);
  dirs.trackGateway(restartedGateway);
  await restartedGateway.recover();
  restartedGateway.stopBackground();

  assert.deepEqual(restartedCore.committed, []);
});

test('ReaderReadingRecordHost transfers elapsed millis cleanly across retired gateway to active successor', async (t) => {
  resetStrictHarmonyPreferences();
  const dirs = await createRealTestDirs(t, 'reading-record-host-');
  const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
  prefData().set('device-id', 'dev-host');
  flushInterceptor = undefined;

  const deadCore = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(deadCore.cli);
  currentOwnerRef = deadCore.owner;
  const deadGateway = new ReadingRecordGateway(deadCore.owner as never);
  dirs.trackGateway(deadGateway);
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

  const liveCore = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(liveCore.cli);
  currentOwnerRef = liveCore.owner;
  const liveGateway = new ReadingRecordGateway(liveCore.owner as never);
  dirs.trackGateway(liveGateway);
  await liveGateway.recover();
  liveGateway.stopBackground();

  assert.deepEqual(liveCore.committed, [
    { operationId: 'dev-host/1', sequence: 1, bookName: '宿主切换测试书籍', elapsedMillis: 7500 },
  ]);
});

test('historical confirmed duration never accumulates again when Core has advanced', async (t) => {
  resetStrictHarmonyPreferences(); flushInterceptor = undefined;
  const dirs = await createRealTestDirs(t, 'reading-record-hist-');
  const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
  const seedCli = await createRealCoreCliRuntime({
    dataDirectory: dirs.dataDirectory,
    filesDir: dirs.filesDir,
    ErrorClass: ReaderCoreRequestError as never,
  });
  dirs.trackCli(seedCli);
  await seedCli.request('read-record.accumulate', {
    operationId: 'device/1', sequence: 1, deviceId: 'device', bookName: 'old book', author: '', elapsedMillis: 5, readAt: 1,
  });
  await seedCli.request('read-record.accumulate', {
    operationId: 'device/2', sequence: 2, deviceId: 'device', bookName: 'other book', author: '', elapsedMillis: 8, readAt: 2,
  });
  await seedCli.close();

  const first = {acceptanceId: 'old', bookName: 'old book', elapsedMillis: 5, readAt: 1, deviceId: 'device', sequence: 1, operationId: 'device/1'};
  const receipt = {...first, author: '', record: {deviceId: 'device', bookName: 'old book', readTime: 5, lastRead: 1}};
  prefData().set('delta-journal-v1', JSON.stringify({...first, phase:'confirmed', receipt}));
  prefData().set('delta-pending-v1',JSON.stringify([first]));
  prefData().set('device-id','device');
  const core = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(core.cli);
  currentOwnerRef = core.owner;
  const g = new ReadingRecordGateway(core.owner as never);
  dirs.trackGateway(g);
  await g.recover();
  assert.equal(g.recoveryState().lastError,'');
  assert.deepEqual(core.committed,[]);
  assert.equal(emptyOutbox(dirs.filesDir).active, undefined);
  g.stopBackground();
});

test('overflow legacy durations keep a durable untransferred suffix through first dispatch', async (t) => {
  resetStrictHarmonyPreferences(); flushInterceptor = undefined;
  const dirs = await createRealTestDirs(t, 'reading-record-overflow-');
  const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
  const facts = Array.from({length:131},(_,i)=>({acceptanceId:'id-'+i,bookName:'book-'+i,elapsedMillis:1,readAt:i}));
  prefData().set('delta-pending-v1',JSON.stringify(facts));
  prefData().set('device-id','device');
  let remainder: string | undefined;
  const core = await createRealCoreRuntime({
    dataDirectory: dirs.dataDirectory,
    filesDir: dirs.filesDir,
    onAccumulate:() => {
      if (remainder === undefined) remainder=String(prefData().get('delta-pending-v1'));
      return 'ok';
    },
  });
  dirs.trackCli(core.cli);
  currentOwnerRef=core.owner;
  const g = new ReadingRecordGateway(core.owner as never);
  dirs.trackGateway(g);
  await g.recover();
  assert.deepEqual(core.committed.map(r=>r.bookName),facts.map(r=>r.bookName));
  assert.ok(remainder && JSON.parse(remainder).some((r:{acceptanceId:string})=>r.acceptanceId==='id-130'));
  g.stopBackground();
});

for (const bad of ['duplicate','incomplete'] as const) {
  test('invalid v2 '+bad+' is retained and never issued a fresh sequence', async (t) => {
    resetStrictHarmonyPreferences(); flushInterceptor = undefined;
    const dirs = await createRealTestDirs(t, `reading-record-bad-${bad}-`);
    const prefData = () => persistedPreferenceMap(dirs.filesDir, PREF_STORE_NAME);
    const a={acceptanceId:'one',bookName:'old',elapsedMillis:2,readAt:8};
    const raw=JSON.stringify({version:2,active:bad==='duplicate'?a:{...a,sequence:1},tail:bad==='duplicate'?[a]:[]});
    prefData().set('delta-outbox-v2',raw);
    const core = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
    dirs.trackCli(core.cli);
    currentOwnerRef=core.owner;
    const g=new ReadingRecordGateway(core.owner as never);
    dirs.trackGateway(g);
    await g.recover(); g.stopBackground();
    assert.equal(core.getAccumulateCalls(),0);
    assert.equal(prefData().get('delta-outbox-v2'),raw);
  });
}

test('M28: ReadingRecordGateway.stopBackground() unregisters its activation cache-reset callback cleanly', async (t) => {
  resetStrictHarmonyPreferences(); flushInterceptor = undefined;
  const dirs = await createRealTestDirs(t, 'reading-record-m28-');
  const core1 = await createRealCoreRuntime({ dataDirectory: dirs.dataDirectory, filesDir: dirs.filesDir });
  dirs.trackCli(core1.cli);
  currentOwnerRef = core1.owner;

  const retiredGateway = new ReadingRecordGateway(core1.owner as never);
  dirs.trackGateway(retiredGateway);
  retiredGateway.handoff({ acceptanceId: 'm28-old', bookName: 'Old', elapsedMillis: 5000, readAt: 100 } as never);
  retiredGateway.stopBackground();
  assert.equal(retiredGateway.recoveryState().memoryOnlyBooks, 1);

  flushRegisteredLibraryCaches();
  // Retired gateway did NOT reset its inbox because stopBackground() disposed its registration.
  assert.equal(retiredGateway.recoveryState().memoryOnlyBooks, 1);
});
