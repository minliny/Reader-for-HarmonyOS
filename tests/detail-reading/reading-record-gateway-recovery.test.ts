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
  type StrictHarmonyPrefsGlobalState,
} from '../helpers/strict-harmony-preferences-stub.ts';

const PREF_STORE_NAME = 'reader_read_record_host_v1';
let currentOwnerRef: object | undefined;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
  },
});

const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { flushRegisteredLibraryCaches } =
  await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { registerRuntimeOwnerAccessors } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const { ReadingRecordGateway, ReadingRecordSuccessorHandoff } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingRecordGateway.ts');
const { ReaderReadingRecordHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderReadingRecordHost.ts');
hooks.deregister();

registerRuntimeOwnerAccessors(
  () => currentOwnerRef as object,
  (candidate) => candidate === currentOwnerRef,
);

const DEVICE = 'legacy-device';
const OUTBOX = 'delta-outbox-v2';
const PENDING = 'delta-pending-v1';
const JOURNAL = 'delta-journal-v1';

function delta(acceptanceId: string, elapsedMillis: number, readAt: number) {
  return { acceptanceId, bookName: 'Book', elapsedMillis, readAt };
}

function bind<T extends ReturnType<typeof delta>>(value: T, sequence: number) {
  return { ...value, sequence, operationId: `${DEVICE}/${sequence}`, deviceId: DEVICE };
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'reading-record-drain-'));
  const filesDir = join(root, 'files');
  const dataDirectory = join(root, 'core');
  const otherDataDirectory = join(root, 'other-core');
  await Promise.all([mkdir(filesDir), mkdir(dataDirectory), mkdir(otherDataDirectory)]);
  const clis: Array<{ close(): Promise<void> }> = [];
  const preferences = () => persistedPreferenceMap(filesDir, PREF_STORE_NAME);
  preferences().set('device-id', DEVICE);
  t.after(async () => {
    currentOwnerRef = undefined;
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    resetStrictHarmonyPreferences();
    await Promise.all(clis.map(cli => cli.close()));
    await rm(root, { recursive: true, force: true });
  });
  async function start(onAccumulate?: (index: number) => void | Promise<void>, active?: () => boolean, options?: {
    handoff: InstanceType<typeof ReadingRecordSuccessorHandoff>;
    otherLibrary?: boolean;
    beforeDispatch?: (method: string, params: Record<string, unknown>) => void;
    beforeReadIdentity?: () => void;
  }) {
    const cli = await createRealCoreCliRuntime({
      dataDirectory: options?.otherLibrary === true ? otherDataDirectory : dataDirectory,
      filesDir, ErrorClass: ReaderCoreRequestError as never,
    });
    clis.push(cli);
    let replyCount = 0;
    const requests: Array<Record<string, unknown>> = [];
    const methods: string[] = [];
    const owner = {
      getUIAbilityContext: () => ({ filesDir }),
      request: async (method: string, params: Record<string, unknown>, requestOptions?: { canDispatch?: () => boolean }) => {
        assert.notEqual(requestOptions?.canDispatch?.(), false);
        methods.push(method);
        options?.beforeDispatch?.(method, params);
        const response = await cli.request(method, params as never);
        if (method === 'read-record.accumulate') {
          requests.push(params);
          await onAccumulate?.(++replyCount);
        }
        return response;
      },
    };
    currentOwnerRef = owner;
    const successor = options === undefined ? undefined : {
      handoff: options.handoff,
      readIdentity: () => {
        options.beforeReadIdentity?.();
        return cli.readLibraryBackupIdentity();
      },
    };
    const gateway = new ReadingRecordGateway(owner as never, active, undefined, successor);
    const head = async () => (await cli.request('read-record.accumulate-receipt', {})).data['receipt'] as {
      sequence: number;
      record: { readTime: number; lastRead: number };
    } | null;
    return { gateway, cli, head, requests, methods };
  }
  return { preferences, start };
}

test('the legacy journal, outbox and pending aliases drain exactly once across a committed lost ACK and cold restart', async t => {
  const { preferences, start } = await fixture(t);
  const first = bind(delta('first', 200, 10), 1);
  const second = delta('second', 300, 20);
  const third = delta('third', 500, 15);
  preferences().set(JOURNAL, JSON.stringify({ ...first, phase: 'pending' }));
  preferences().set(OUTBOX, JSON.stringify({ version: 2, active: first, tail: [second] }));
  preferences().set(PENDING, JSON.stringify([second, third]));
  const running = await start(index => { if (index === 1) throw new Error('committed with lost ACK'); });
  await assert.rejects(running.gateway.recover(), /committed with lost ACK/);
  assert.equal((await running.head())?.record.readTime, 200);
  assert.equal(preferences().has(JOURNAL), false);
  assert.equal(preferences().has(PENDING), false);
  assert.equal(JSON.parse(String(preferences().get(OUTBOX))).active.operationId, first.operationId);

  await running.cli.close();
  simulatePreferencesProcessRestart();
  const restarted = await start();
  await restarted.gateway.recover();
  assert.deepEqual(restarted.requests.map(params => params['operationId']), [
    `${DEVICE}/2`, `${DEVICE}/3`,
  ]);
  const receipt = await restarted.head();
  assert.equal(receipt?.sequence, 3);
  assert.equal(receipt?.record.readTime, 1000);
  assert.equal(preferences().has(OUTBOX), false);
});

test('a failed Preferences flush preserves the old queue and dispatches only after the assigned identity is durable', async t => {
  const { preferences, start } = await fixture(t);
  const original = delta('undispatched', 400, 20);
  preferences().set(PENDING, JSON.stringify([original]));
  let fail = true;
  (globalThis as Record<string, unknown>).__strictPrefsTest = {
    onFlush() {
      if (fail) throw new Error('legacy Preferences flush acknowledgment failed');
    },
  };
  const client = await start();
  await assert.rejects(client.gateway.recover(), /legacy Preferences flush acknowledgment failed/);
  assert.equal(await client.head(), null);
  fail = false;
  await client.gateway.recover();
  assert.equal((await client.head())?.record.readTime, 400);
  assert.equal(preferences().has(PENDING), false);
});

test('a failed final Preferences flush cannot hide durable legacy data or advance the Core head', async t => {
  const { preferences, start } = await fixture(t);
  const old = bind(delta('old', 400, 20), 1);
  const raw = JSON.stringify({ version: 2, active: old, tail: [] });
  preferences().set(OUTBOX, raw);
  let failCleanup = true;
  let cleanupFailures = 0;
  let durable = new Map(preferences());
  const globals = globalThis as Record<string, unknown>;
  globals['__strictPrefsTest'] = {
    onFlush(key: string, staged: Map<string, unknown>) {
      if (failCleanup && !staged.has(OUTBOX)) {
        cleanupFailures += 1;
        const state = globals['__strictHarmonyPrefsState'] as StrictHarmonyPrefsGlobalState;
        // Model failure before persistence while keeping the native cached handle mutated.
        state.persisted.set(key, durable);
        assert.equal(state.stores.get(key)?.staged.has(OUTBOX), false);
        throw new Error('legacy Preferences final delete was not persisted');
      }
      durable = new Map(staged);
    },
  };
  const first = await start();
  await assert.rejects(first.gateway.recover(), /final delete was not persisted/);
  const saved = preferences().get(OUTBOX);
  assert.deepEqual(JSON.parse(String(saved)), JSON.parse(raw));
  assert.equal((await first.head())?.sequence, 1);
  const liveAck = first.gateway.handoff(first.gateway.createIntent('Book', 700, 30));
  await assert.rejects(first.gateway.recover(), /final delete was not persisted/);
  assert.ok(cleanupFailures >= 2);
  assert.deepEqual(first.requests.map(params => params['operationId']), [`${DEVICE}/1`]);
  assert.equal(preferences().get(OUTBOX), saved);
  assert.equal((await first.head())?.sequence, 1);

  failCleanup = false;
  await first.gateway.recover();
  await liveAck;
  assert.equal(preferences().has(OUTBOX), false);
  assert.deepEqual(first.requests.map(params => params['operationId']), [`${DEVICE}/1`, `${DEVICE}/2`]);
  assert.equal((await first.head())?.record.readTime, 1100);
  await first.cli.close();

  simulatePreferencesProcessRestart();
  const restarted = await start();
  await restarted.gateway.recover();
  assert.deepEqual(restarted.requests, []);
  assert.equal((await restarted.head())?.record.readTime, 1100);
});

test('a 129th old delta retains its durable suffix until the first slice settles', async t => {
  const { preferences, start } = await fixture(t);
  const rows = Array.from({ length: 129 }, (_, index) => delta(`old-${index}`, 10, index));
  preferences().set(OUTBOX, JSON.stringify({ version: 2, active: rows[0], tail: rows.slice(1, 128) }));
  preferences().set(PENDING, JSON.stringify(rows.slice(128)));
  const first = await start(index => { if (index === 1) throw new Error('dropped ACK'); });
  await assert.rejects(first.gateway.recover(), /dropped ACK/);
  assert.equal(JSON.parse(String(preferences().get(OUTBOX))).tail.length, 127);
  assert.deepEqual(JSON.parse(String(preferences().get(PENDING))), [rows[128]]);
  assert.equal((await first.head())?.record.readTime, 10);
  await first.cli.close();

  simulatePreferencesProcessRestart();
  const second = await start();
  await second.gateway.recover();
  assert.equal((await second.head())?.record.readTime, 1290);
  assert.equal(preferences().has(OUTBOX), false);
  assert.equal(preferences().has(PENDING), false);
});

test('graceful retirement settles the accepted duration before closing Core', async t => {
  const { preferences, start } = await fixture(t);
  let draining = true;
  const predecessor = await start(undefined, () => draining);
  const accepted = predecessor.gateway.handoff(predecessor.gateway.createIntent('Book', 800, 5));
  const retiring = predecessor.gateway.stopBackground();
  currentOwnerRef = {};
  await retiring;
  await accepted;
  assert.equal(predecessor.requests.length, 1);
  draining = false;
  await predecessor.cli.close();

  const successor = await start();
  await successor.gateway.recover();
  assert.equal((await successor.head())?.record.readTime, 800);
  assert.deepEqual(successor.requests, []);
  assert.deepEqual([...preferences().keys()], ['device-id']);
});

for (const fault of ['receipt read', 'precommit accumulate', 'committed lost ACK'] as const) {
  test(`successful same-library recovery after final ${fault} failure, isolated from another library`, async t => {
    const { preferences, start } = await fixture(t);
    const handoff = new ReadingRecordSuccessorHandoff();
    let committed = false;
    let identityOutages = 0;
    let readAttempts = 0;
    const attempted: Record<string, unknown>[] = [];
    const retired = await start(() => {
      if (fault === 'committed lost ACK') {
        committed = true;
        throw new Error('injected final outage after commit');
      }
    }, () => true, {
      handoff,
      beforeReadIdentity() {
        if (readAttempts > 0) {
          identityOutages += 1;
          throw new Error('injected final identity lookup outage');
        }
      },
      beforeDispatch(method, params) {
        readAttempts += 1;
        if (method === 'read-record.accumulate') attempted.push(params);
        if (fault === 'receipt read' || committed ||
          (fault === 'precommit accumulate' && method === 'read-record.accumulate')) {
          throw new Error('injected final outage before dispatch');
        }
      },
    });
    const retiredIdentity = await retired.cli.readLibraryBackupIdentity();
    assert.ok(retiredIdentity);
    const accepted = retired.gateway.handoff(retired.gateway.createIntent('Book', 910, 10));
    let confirmed = false;
    void accepted.then(() => { confirmed = true; }, () => {});
    await assert.rejects(retired.gateway.stopBackground(), /injected final outage/);
    assert.equal(identityOutages, 1, 'teardown must retain the still-current previously verified identity');
    assert.equal(confirmed, false);
    assert.equal(handoff.hasPending(), true);
    assert.equal((await retired.head())?.record.readTime, committed ? 910 : undefined);
    await retired.cli.close();

    const other = await start(undefined, undefined, { handoff, otherLibrary: true });
    const otherIdentity = await other.cli.readLibraryBackupIdentity();
    assert.ok(otherIdentity);
    assert.notEqual(otherIdentity.libraryId, retiredIdentity.libraryId);
    await other.gateway.recover();
    assert.deepEqual(other.requests, []);
    assert.equal(await other.head(), null);
    assert.equal(handoff.hasPending(), true);
    assert.equal(confirmed, false);
    await other.gateway.stopBackground();
    await other.cli.close();

    flushRegisteredLibraryCaches();
    assert.equal(handoff.hasPending(), true);
    const successor = await start(undefined, undefined, { handoff });
    assert.deepEqual(await successor.cli.readLibraryBackupIdentity(), retiredIdentity);
    await successor.gateway.recover();
    await accepted;
    assert.equal((await successor.head())?.record.readTime, 910);
    assert.equal((await successor.head())?.sequence, 1);
    if (fault === 'receipt read') {
      assert.equal(attempted.length, 0);
      assert.equal(successor.requests.length, 1);
    } else if (fault === 'committed lost ACK') {
      assert.equal(attempted.length, 1);
      assert.deepEqual(successor.requests, []);
    } else {
      assert.equal(attempted.length, 2);
      assert.deepEqual(successor.requests, [attempted[0]]);
      assert.deepEqual(attempted[0], attempted[1]);
    }
    assert.equal(handoff.hasPending(), false);
    assert.deepEqual([...preferences().keys()], ['device-id']);
  });
}

for (const successorAlreadyRunning of [false, true]) {
  test(`a late component handoff follows the retired library scope (successor ready: ${successorAlreadyRunning})`, async t => {
    const { preferences, start } = await fixture(t);
    const handoff = new ReadingRecordSuccessorHandoff();
    const first = await start(undefined, undefined, { handoff });
    await first.gateway.stopBackground();
    await first.cli.close();

    const invoke = () => start(undefined, undefined, { handoff });
    let successor = successorAlreadyRunning ? await invoke() : undefined;
    if (successor !== undefined) await successor.gateway.recover();
    const host = new ReaderReadingRecordHost(first.gateway,
      () => '宿主切换测试书籍', assert.fail, () => 5000, () => 1, () => {});
    host.pendingMillis = 7500;
    const recorded = host.handoff();
    assert.equal(host.pendingMillis, 7500);
    if (successor === undefined) {
      successor = await invoke();
      await successor.gateway.recover();
    }
    await recorded;
    assert.equal(host.pendingMillis, 0);
    assert.deepEqual(first.requests, []);
    assert.deepEqual(successor.requests.map(params => [params['operationId'], params['bookName'], params['elapsedMillis']]), [
      [`${DEVICE}/1`, '宿主切换测试书籍', 7500],
    ]);
    assert.equal((await successor.head())?.record.readTime, 7500);
    assert.deepEqual([...preferences().keys()], ['device-id']);
  });
}

test('retiring a runtime drains an active component clock before the successor starts', async t => {
  const { preferences, start } = await fixture(t);
  const first = await start();
  const received = Promise.withResolvers<void>();
  let now = 100;
  let cancelledTimer = 0;
  const host = new ReaderReadingRecordHost({
    createIntent: (...params) => first.gateway.createIntent(...params),
    observeClockRetirement: retire => first.gateway.observeClockRetirement(retire),
    handoff(intent) { return first.gateway.handoff(intent).then(received.resolve); },
  }, () => '宿主切换测试书籍', assert.fail, () => now, () => 9, id => { cancelledTimer = id; });

  host.begin(() => true);
  now = 7600;
  const retiring = first.gateway.stopBackground();
  assert.equal(cancelledTimer, 9);
  assert.equal(host.pendingMillis, 7500, 'queued elapsed time is still owned by the component clock');
  await retiring;
  await received.promise;
  assert.equal(host.pendingMillis, 0);
  assert.deepEqual(first.requests.map(params => [params['bookName'], params['elapsedMillis']]), [
    ['宿主切换测试书籍', 7500],
  ]);
  await first.cli.close();

  simulatePreferencesProcessRestart();
  const successor = await start();
  await successor.gateway.recover();
  assert.deepEqual(successor.requests, []);
  assert.equal((await successor.head())?.record.readTime, 7500);
  assert.deepEqual([...preferences().keys()], ['device-id']);
});

test('new handoffs for two books settle once while an older Core receipt is still in flight', async t => {
  const { preferences, start } = await fixture(t);
  const enteredFirstAck = Promise.withResolvers<void>();
  const releaseFirstAck = Promise.withResolvers<void>();
  const first = await start(async index => {
    if (index === 1) {
      enteredFirstAck.resolve();
      await releaseFirstAck.promise;
    }
  });
  t.after(() => releaseFirstAck.resolve());
  const gateway = first.gateway;
  const firstIntent = gateway.createIntent('同一本书', 10000, 100);
  const firstAck = gateway.handoff(firstIntent);
  await enteredFirstAck.promise;
  let confirmed = 0;
  const confirmations = [
    firstAck.then(() => { confirmed += 1; }),
    gateway.handoff(gateway.createIntent('同一本书', 8000, 200)).then(() => { confirmed += 1; }),
    gateway.handoff(gateway.createIntent('另一本书', 5000, 300)).then(() => { confirmed += 1; }),
  ];
  assert.equal(gateway.handoff(firstIntent), firstAck);
  assert.equal(confirmed, 0, 'returning from handoff alone is not an acknowledgment');
  assert.deepEqual([...preferences().keys()], ['device-id']);
  releaseFirstAck.resolve();
  await Promise.all(confirmations);
  await gateway.stopBackground();
  assert.equal(confirmed, 3);
  assert.deepEqual(first.requests.map(params => [params['sequence'], params['bookName'], params['elapsedMillis']]), [
    [1, '同一本书', 10000], [2, '同一本书', 8000], [3, '另一本书', 5000],
  ]);
  const data = (await first.cli.request('read-record.list', {})).data;
  const records = data['records'] as Array<{ bookName: string; readTime: number }>;
  assert.equal(records.find(row => row.bookName === '同一本书')?.readTime, 18000);
  assert.equal(records.find(row => row.bookName === '另一本书')?.readTime, 5000);
  assert.equal(records.reduce((total, row) => total + row.readTime, 0), 23000);
  await first.cli.close();

  const successor = await start();
  await successor.gateway.recover();
  assert.deepEqual(successor.requests, []);
});

test('confirmed legacy records remain confirmed after the latest Core receipt advances', async t => {
  const { preferences, start } = await fixture(t);
  const client = await start();
  const confirmed = bind(delta('confirmed', 200, 10), 1);
  const newer = bind(delta('newer', 300, 20), 2);
  const submit = (row: typeof confirmed) => client.cli.request('read-record.accumulate', {
    operationId: row.operationId, sequence: row.sequence, deviceId: row.deviceId,
    bookName: row.bookName, elapsedMillis: row.elapsedMillis, readAt: row.readAt,
  });
  const reply = await submit(confirmed);
  await submit(newer);
  preferences().set(JOURNAL, JSON.stringify({ ...confirmed, phase: 'confirmed', receipt: reply.data['receipt'] }));
  preferences().set(PENDING, JSON.stringify([confirmed]));
  await client.gateway.recover();
  assert.deepEqual(client.requests, []);
  assert.equal((await client.head())?.record.readTime, 500);
  assert.equal(preferences().has(JOURNAL), false);
  assert.equal(preferences().has(PENDING), false);
});

test('malformed old bytes stay intact while reading time goes straight to Core', async t => {
  const { preferences, start } = await fixture(t);
  preferences().set(OUTBOX, '{broken');
  const { gateway, head, requests } = await start();
  const intent = gateway.createIntent('Book', 600, 10);
  gateway.handoff(intent);
  gateway.handoff(intent);
  await gateway.recover();
  assert.equal(requests.length, 1);
  assert.equal((await head())?.record.readTime, 600);
  assert.equal(preferences().get(OUTBOX), '{broken');
  assert.equal(preferences().has(JOURNAL), false);
  assert.equal(preferences().has(PENDING), false);
});

for (const defect of ['duplicate acceptance ID', 'incomplete dispatch identity'] as const) {
  test(`invalid v2 outbox with ${defect} is retained and dispatches no Core operation`, async t => {
    const { preferences, start } = await fixture(t);
    const original = delta('one', 2, 8);
    const duplicate = defect === 'duplicate acceptance ID';
    const raw = JSON.stringify({
      version: 2,
      active: duplicate ? original : { ...original, sequence: 1 },
      tail: duplicate ? [original] : [],
    });
    preferences().set(OUTBOX, raw);
    const { gateway, head, methods } = await start();
    await gateway.recover();
    await gateway.stopBackground();
    assert.deepEqual(methods, []);
    assert.equal(await head(), null);
    assert.equal(preferences().get(OUTBOX), raw);
  });
}

test('valid v2 JSON exceeding the original raw UTF-8 limit cannot replay or rewrite its contents', async t => {
  const { preferences, start } = await fixture(t);
  const raw = JSON.stringify({
    version: 2,
    active: delta('oversized', 2, 8),
    tail: [],
    extra: '界'.repeat(350000),
  });
  assert.ok(raw.length < 1048576);
  assert.ok(Buffer.byteLength(raw, 'utf8') > 1048576);
  preferences().set(OUTBOX, raw);
  const { gateway, head, methods } = await start();
  await gateway.recover();
  await gateway.stopBackground();
  assert.deepEqual(methods, []);
  assert.equal(await head(), null);
  assert.equal(preferences().get(OUTBOX), raw);
});

test('new direct writes use exact retries after a lost ACK without recreating legacy preferences', async t => {
  const { preferences, start } = await fixture(t);
  const { gateway, head, requests } = await start(index => {
    if (index === 1) throw new Error('committed with lost ACK');
  });
  gateway.handoff(gateway.createIntent('Book', 600, 30));
  gateway.handoff(gateway.createIntent('Book', 400, 10));
  await gateway.recover();
  assert.deepEqual(requests.map(params => params['operationId']), [
    `${DEVICE}/1`, `${DEVICE}/2`,
  ]);
  assert.equal((await head())?.record.readTime, 1000);
  assert.deepEqual([...preferences().keys()], ['device-id']);
});

test('retiring the component clock cancels its timer and sends elapsed time once', async () => {
  let now = 100;
  let callback: (() => void) | undefined;
  let cancelled = 0;
  const received: Array<ReturnType<typeof delta>> = [];
  const host = new ReaderReadingRecordHost({
    createIntent: (bookName, elapsedMillis, readAt) => ({ acceptanceId: 'elapsed', bookName, elapsedMillis, readAt }),
    handoff: async intent => { received.push(intent); },
  }, () => 'Book', assert.fail, () => now, cb => { callback = cb; return 4; }, id => { cancelled = id; });
  host.begin(() => true);
  now = 700;
  host.retire();
  assert.equal(cancelled, 4);
  callback?.();
  host.retire();
  assert.deepEqual(received, [delta('elapsed', 600, 700)]);
  await Promise.resolve();
  assert.equal(host.pendingMillis, 0);
});
