import assert from 'node:assert/strict';
import test from 'node:test';
import {
  admitInitialReaderTts, admitReaderTtsRate, ReaderTtsPreparation, type ReaderTtsInitialAdmission, type ReaderTtsRateAdmission,
  type ReaderTtsPreparationIntent, type ReaderTtsWarmupOwner,
} from '../../entry/src/main/ets/features/reading/application/ReaderTtsConfigAdmission.ts';
import { ReaderTtsConfigurationHost } from '../../entry/src/main/ets/features/reading/application/ReaderTtsConfigurationHost.ts';
import type { ReaderHttpTtsConfig } from '../../entry/src/main/ets/common/tts/ReaderHttpTtsTypes.ts';
import type { ReaderTtsConfig } from '../../entry/src/main/ets/features/reading/application/ReaderTtsGateway.ts';
import {
  readerTtsCoreRateForMultiplier, readerTtsMultiplierForConfig, readerTtsRatePercentForMultiplier,
} from '../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts';
import {
  normalizeTtsRatePreview, shouldClearTtsRatePreview,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';

const probeConfig: ReaderTtsConfig = { engine: 'system', rate: 4, ratePercent: 75, pitch: 0, followSys: false };

function probeFixture() {
  const calls: Array<string | number> = [];
  const probe = {
    probeAvailability: async (): Promise<boolean> => { calls.push('probe'); return true; },
    getProbedConfig: (): ReaderTtsConfig => { calls.push('read'); return probeConfig; },
    setRate: async (rate: number): Promise<void> => { calls.push(rate); },
  };
  const owner: ReaderTtsInitialAdmission = {
    isCurrent: (): boolean => true,
    isConfigCurrent: (): boolean => true,
    admitConfig: (config: ReaderTtsConfig | undefined): void => { assert.equal(config, probeConfig); calls.push('admit'); },
    resolveAvailability: (): void => { calls.push('resolve'); },
    reportFailure: (stage: 'initial-rate' | 'initialization', _error: Error): void => { calls.push(stage); },
  };
  return { calls, probe, owner };
}

test('TTS initial admission publishes availability after installing the versioned rate', async () => {
  const { calls, probe, owner } = probeFixture();
  assert.equal(await admitInitialReaderTts(probe, owner), true);
  assert.deepEqual(calls, ['probe', 'read', 'admit', 0.75, 'resolve']);
  assert.equal(readerTtsCoreRateForMultiplier(0.75), 4);
  assert.equal(readerTtsRatePercentForMultiplier(0.75), 75);
  assert.equal(readerTtsMultiplierForConfig(4), 0.8);
  assert.equal(readerTtsMultiplierForConfig(4, 75.5), 0.8);
  assert.equal(readerTtsMultiplierForConfig(4, 201), 0.8);
});

test('TTS initial admission skips an old config and rechecks the generation after admission', async () => {
  const { calls, probe, owner } = probeFixture();
  let configCurrent = false;
  owner.isConfigCurrent = (): boolean => configCurrent;
  assert.equal(await admitInitialReaderTts(probe, owner), true);
  assert.deepEqual(calls, ['probe', 'read', 'resolve']);

  calls.length = 0;
  configCurrent = true;
  owner.admitConfig = (): void => { calls.push('admit'); configCurrent = false; };
  assert.equal(await admitInitialReaderTts(probe, owner), true);
  assert.deepEqual(calls, ['probe', 'read', 'admit', 'resolve']);
});

test('TTS initial admission suppresses a late rate failure and result after owner retirement', async () => {
  const { calls, probe, owner } = probeFixture();
  let current = true;
  owner.isCurrent = (): boolean => current;
  probe.setRate = async (): Promise<void> => { calls.push('rate'); current = false; throw new Error('retired'); };
  assert.equal(await admitInitialReaderTts(probe, owner), false);
  assert.deepEqual(calls, ['probe', 'read', 'admit', 'rate']);
});

test('TTS initial admission reports current probe and rate failures with their original ordering', async () => {
  const { calls, probe, owner } = probeFixture();
  probe.setRate = async (): Promise<void> => { calls.push('rate'); throw new Error('rate'); };
  assert.equal(await admitInitialReaderTts(probe, owner), true);
  assert.deepEqual(calls, ['probe', 'read', 'admit', 'rate', 'initial-rate', 'resolve']);

  calls.length = 0;
  probe.probeAvailability = async (): Promise<boolean> => { throw new Error('probe'); };
  assert.equal(await admitInitialReaderTts(probe, owner), false);
  assert.deepEqual(calls, ['resolve', 'initialization']);
});

function rateFixture() {
  const calls: string[] = [];
  const transport = { setRate: async (rate: number): Promise<void> => { calls.push(`transport:${rate}`); } };
  const owner: ReaderTtsRateAdmission = {
    isCurrent: (): boolean => true,
    persistRate: async (rate: number): Promise<void> => { calls.push(`persist:${rate}`); },
    presentPendingReconciliation: (): boolean => { calls.push('inspect receipt'); return false; },
    declineRate: (): void => { calls.push('decline'); },
    reportFailure: (error: Error): void => { calls.push(`report:${error.message}`); },
  };
  return { calls, transport, owner };
}

test('TTS rate change persists the accepted live rate only for a current owner', async () => {
  const { calls, transport, owner } = rateFixture();
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.deepEqual(calls, ['transport:1.25', 'persist:1.25']);

  calls.length = 0;
  owner.isCurrent = (): boolean => false;
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.deepEqual(calls, ['transport:1.25']);
});

test('an unconfirmed TTS config write goes to reconciliation with the live rate retained', async () => {
  const { calls, transport, owner } = rateFixture();
  owner.persistRate = async (): Promise<void> => { calls.push('persist'); throw new Error('missing response'); };
  owner.presentPendingReconciliation = (): boolean => { calls.push('present receipt'); return true; };
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.deepEqual(calls, ['transport:1.25', 'persist', 'present receipt']);
});

test('a confirmed TTS rate failure restores the prior live rate before decline and reporting', async () => {
  const { calls, transport, owner } = rateFixture();
  owner.persistRate = async (): Promise<void> => { calls.push('persist'); throw new Error('write failed'); };
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.deepEqual(calls, ['transport:1.25', 'persist', 'inspect receipt', 'transport:1', 'decline', 'report:write failed']);
});

test('TTS rollback completion declines only while its intent remains current', async () => {
  const { calls, transport, owner } = rateFixture();
  let current = true;
  owner.isCurrent = (): boolean => current;
  owner.persistRate = async (): Promise<void> => { calls.push('persist'); throw new Error('write failed'); };
  transport.setRate = async (rate: number): Promise<void> => {
    calls.push(`transport:${rate}`);
    if (rate === 1) { current = false; throw new Error('rollback failed'); }
  };
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.deepEqual(calls, ['transport:1.25', 'persist', 'inspect receipt', 'transport:1', 'report:write failed']);
});

test('TTS setup shares an in-flight probe and allows a retry independent of optional metadata', async () => {
  const host = new ReaderTtsPreparation();
  const metadata = Promise.withResolvers<void>();
  const availability = Promise.withResolvers<boolean>();
  const { calls, probe } = probeFixture();
  let intentCurrent = true;
  const intent: ReaderTtsPreparationIntent = {
    probe: { ...probe, probeAvailability: () => { calls.push('probe'); return availability.promise; } },
    isCurrent: () => intentCurrent,
    loadMetadata: () => { calls.push('metadata'); return metadata.promise; },
    admitConfig: () => { calls.push('admit'); },
    reportFailure: () => assert.fail('no failure expected'),
  };
  const operation = host.initialize(false, () => true, () => intent);
  assert.deepEqual(calls, ['metadata', 'probe']);
  assert.equal(host.initialize(true, () => true, () => assert.fail('probe still pending')), operation);
  availability.resolve(true);
  assert.equal(await operation, true);
  assert.equal(host.resolved(), true);
  assert.equal(host.initialize(false, () => true, () => assert.fail('first result is retained')), operation);
  assert.equal(await host.initialize(true, () => true, () => intent), true);
  assert.deepEqual(calls, ['metadata', 'probe', 'read', 'admit', 0.75, 'probe', 'read', 'admit', 0.75]);
  metadata.resolve();
});

test('a newer configuration intent retires the cold rate while keeping the availability result', async () => {
  const host = new ReaderTtsPreparation();
  const availability = Promise.withResolvers<boolean>();
  const { calls, probe } = probeFixture();
  let intentCurrent = true;
  const operation = host.initialize(false, () => true, () => ({
    probe: { ...probe, probeAvailability: () => availability.promise },
    isCurrent: () => intentCurrent,
    loadMetadata: () => Promise.resolve(),
    admitConfig: () => assert.fail('stale config cannot publish'),
    reportFailure: () => assert.fail('no failure expected'),
  }));
  const configure = host.beginConfiguration();
  availability.resolve(true);
  assert.equal(await operation, true);
  assert.equal(host.resolved(), true);
  assert.deepEqual(calls, ['read']);
  host.reset();
  assert.equal(configure(), true);
  assert.equal(host.resolved(), false);
});

test('a retired TTS setup intent cannot publish configuration or failure', async () => {
  const host = new ReaderTtsPreparation();
  const availability = Promise.withResolvers<boolean>();
  const { probe } = probeFixture();
  let current = true;
  const operation = host.initialize(false, () => true, () => ({
    probe: { ...probe, probeAvailability: () => availability.promise },
    isCurrent: () => current,
    loadMetadata: () => Promise.resolve(),
    admitConfig: () => assert.fail('retired config cannot publish'),
    reportFailure: () => assert.fail('no failure expected'),
  }));
  current = false;
  availability.resolve(true);
  assert.equal(await operation, false);
  assert.equal(host.resolved(), false);
});

test('TTS warmup posts once and an old callback cannot release the current reader reservation', async () => {
  const host = new ReaderTtsPreparation();
  const callbacks: Array<() => void> = [];
  let reader = 1;
  let ready = false;
  const initialized: number[] = [];
  const capture = (): ReaderTtsWarmupOwner => {
    const mounted = reader;
    return { postFrame: callback => callbacks.push(callback), isMounted: () => mounted === reader,
      isReady: () => ready, initialize: async () => { initialized.push(mounted); return true; } };
  };
  host.scheduleWarmup(false, capture);
  host.scheduleWarmup(false, capture);
  assert.equal(callbacks.length, 1);
  reader += 1;
  host.reset();
  host.scheduleWarmup(false, capture);
  callbacks[0]();
  host.scheduleWarmup(false, capture);
  assert.equal(callbacks.length, 2);
  callbacks[1]();
  assert.deepEqual(initialized, []);
  host.scheduleWarmup(true, capture);
  assert.equal(callbacks.length, 2);
  host.scheduleWarmup(false, capture);
  ready = true;
  callbacks[2]();
  assert.deepEqual(initialized, [2]);
});

test('configuration retains the original rejection and only the current operation notifies the reader', async () => {
  const host = new ReaderTtsPreparation();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const calls: string[] = [];
  const old = host.configure(1, id => { assert.equal(id, 1); return first.promise; }, () => true, () => calls.push('old'));
  const current = host.configure(2, id => { assert.equal(id, 2); return second.promise; }, () => true, () => calls.push('current'));
  first.reject(new Error('old'));
  second.reject(new Error('current'));
  await Promise.all([assert.rejects(old, /old/), assert.rejects(current, /current/)]);
  assert.deepEqual(calls, ['current']);
});

test('HTTP speech keeps the credential and reads back when a durable save loses its acknowledgement', async () => {
  let saved: ReaderHttpTtsConfig | undefined;
  let rowWrites = 0;
  let rowReads = 0;
  const removed: string[] = [];
  let ownerCurrent = true;
  const config = new ReaderTtsConfigurationHost({
    http: {
      put: async (row, dispatched) => {
        rowWrites++;
        dispatched?.();
        saved = row;
        throw new Error('lost acknowledgement');
      },
      get: async () => { rowReads++; return saved; },
      list: async () => [],
      delete: async () => { throw new Error('unexpected delete'); },
    },
    config: {
      getConfig: async () => probeConfig,
      putConfig: async () => { throw new Error('ambiguous HTTP write must not activate an engine'); },
    },
    coordinator: { stop: async () => {}, probeAvailability: async () => true },
    credentials: { create: async () => 'tts-alias', remove: async alias => { removed.push(alias); } },
    isCurrent: () => ownerCurrent,
    fallbackConfig: () => probeConfig,
    publish() {},
    log() {},
  });
  const draft = { id: 41, name: 'HTTP', url: 'https://speech.example.test/api', lastUpdateTime: 7,
    apiKey: 'private-key', voice: 'reader' };
  await assert.rejects(config.save(draft), /回执未确认/);
  assert.match(saved?.readerProfile ?? '', /tts-alias/);
  assert.doesNotMatch(JSON.stringify(saved), /private-key/);
  assert.equal(config.snapshot().durable.receipt.fact, 'pendingReconciliation');
  await assert.rejects(config.save(draft), /请勿重复保存/);
  assert.deepEqual({ rowWrites, rowReads, removed }, { rowWrites: 1, rowReads: 2, removed: [] });
  ownerCurrent = false;
  await assert.rejects(() => config.persistRate(1.25, 125), /朗读配置操作已过期/);
  assert.equal(rowWrites, 1, 'a retired owner alone cannot dispatch another configuration write');
});

test('ReaderTtsPreparation clears failed metadata and unresolved initialization so initialize retries cleanly', async () => {
  const host = new ReaderTtsPreparation();
  const { calls, probe } = probeFixture();
  let current = true;
  let metaCalls = 0;
  let probeAttempt = 0;
  const intent: ReaderTtsPreparationIntent = {
    probe: {
      ...probe,
      probeAvailability: async (): Promise<boolean> => {
        probeAttempt += 1;
        calls.push(`probe:${probeAttempt}`);
        if (probeAttempt === 1) {
          current = false;
          return true;
        }
        return true;
      },
    },
    isCurrent: (): boolean => current,
    loadMetadata: async (): Promise<void> => {
      metaCalls += 1;
      if (metaCalls === 1) throw new Error('metadata network timeout');
    },
    admitConfig: (): void => { calls.push('admit'); },
    reportFailure: (): void => { calls.push('report'); },
  };
  // First attempt: metadata rejects (handled) and probe returns with isCurrent=false (availability unresolved).
  assert.equal(await host.initialize(false, () => true, () => intent), false);
  assert.equal(host.resolved(), false);
  // Second attempt (even retry=false) clears dead initialization and metadata, and succeeds.
  current = true;
  assert.equal(await host.initialize(false, () => true, () => intent), true);
  assert.equal(host.resolved(), true);
  assert.equal(metaCalls, 2);
  assert.deepEqual(calls, ['probe:1', 'probe:2', 'read', 'admit', 0.75]);
});

test('ReaderTtsConfigurationHost.reconcilePending settles lost HTTP and config ACKs from Core readback and unlocks writes', async () => {
  let saved: ReaderHttpTtsConfig | undefined;
  let currentConfig: ReaderTtsConfig = { ...probeConfig };
  let dropPutAck = true;
  let dropConfigAck = true;
  let ownerCurrent = true;
  const config = new ReaderTtsConfigurationHost({
    http: {
      put: async (row, dispatched) => {
        dispatched?.();
        saved = row;
        if (dropPutAck) throw new Error('lost http put ack');
        return row;
      },
      get: async () => saved,
      list: async () => (saved ? [saved] : []),
      delete: async (_id, dispatch) => { dispatch?.(); saved = undefined; throw new Error('lost delete ACK'); },
    },
    config: {
      putConfig: async (update, dispatched) => {
        dispatched?.();
        currentConfig = { ...currentConfig, ...update };
        if (dropConfigAck) throw new Error('lost config ack');
        return currentConfig;
      },
      getConfig: async () => currentConfig,
    },
    coordinator: { stop: async () => {}, probeAvailability: async () => true },
    credentials: { create: async () => 'tts-alias', remove: async () => {} },
    isCurrent: () => ownerCurrent,
    fallbackConfig: () => probeConfig,
    publish() {},
    log() {},
  });
  const draft = { id: 41, name: 'HTTP', url: 'https://speech.example.test/api', lastUpdateTime: 7, voice: 'reader' };
  await assert.rejects(config.save(draft), /保存回执未确认/);
  assert.equal(config.snapshot().durable.receipt.fact, 'pendingReconciliation');
  await assert.rejects(config.save(draft), /请勿重复保存/);

  await config.reconcilePending();
  assert.equal(config.snapshot().durable.receipt.fact, 'confirmedCurrent');

  // Now simulate config.putConfig dropping its ACK, locking changeEngine/persistRate until reconciled.
  await assert.rejects(config.persistRate(1.25, 125), /引擎或语速保存回执未确认/);
  assert.equal(config.snapshot().selection.receipt.fact, 'pendingReconciliation');
  await assert.rejects(config.changeEngine('http-tts:41'), /上次引擎或语速保存回执未确认/);

  const intendedRate = currentConfig;
  currentConfig = { ...probeConfig };
  await config.refreshMetadata();
  assert.notEqual(config.snapshot().selection.receipt.fact, 'confirmedCurrent');
  currentConfig = intendedRate;
  await config.reconcilePending();
  assert.equal(config.snapshot().selection.receipt.fact, 'confirmedCurrent');

  dropPutAck = false;
  dropConfigAck = false;
  await config.persistRate(1.5, 150);
  await config.save(draft);
  assert.equal(config.snapshot().config?.ratePercent, 150);
  await assert.rejects(config.delete(41), /删除回执未确认/);
  assert.equal(config.snapshot().durable.receipt.fact, 'pendingReconciliation');
  await config.refreshMetadata();
  assert.equal(config.snapshot().durable.receipt.fact, 'confirmedCurrent');
  assert.equal(config.snapshot().engines.length, 0);
  const rateBeforeRetire = config.snapshot().config?.ratePercent;
  ownerCurrent = false;
  await assert.rejects(() => config.persistRate(1.25, 125), /朗读配置操作已过期/);
  assert.equal(config.snapshot().config?.ratePercent, rateBeforeRetire,
    'a retired owner alone cannot rewrite the accepted rate after reconciliation');
});

test('reconcilePending settles authoritative selection and HTTP mismatches so writes are not deadlocked', async () => {
  let dropConfigAck = true;
  let dropPutAck = true;
  let ownerCurrent = true;
  let currentConfig = { engine: 'system', rate: 1, ratePercent: 100, pitch: 0, followSys: false };
  const rows = new Map<number, { id: number; name: string; url: string; lastUpdateTime: number; readerProfile: string }>();

  const config = new ReaderTtsConfigurationHost({
    http: {
      list: async () => [...rows.values()],
      get: async (id: number) => rows.get(id),
      put: async (draft, onDispatch) => {
        onDispatch();
        if (dropPutAck) throw new Error('lost http put ack');
        rows.set(draft.id, draft);
        return draft;
      },
      delete: async () => ({ id: 0, deleted: false }),
    },
    config: {
      putConfig: async (update, onDispatch) => {
        onDispatch();
        if (dropConfigAck) throw new Error('lost config ack');
        currentConfig = { ...currentConfig, ...update };
        return currentConfig;
      },
      getConfig: async () => currentConfig,
    },
    coordinator: { stop: async () => {}, probeAvailability: async () => true },
    credentials: { create: async () => 'tts-alias', remove: async () => {} },
    isCurrent: () => ownerCurrent,
    fallbackConfig: () => currentConfig,
    publish() {},
    log() {},
  }, currentConfig, []);

  // 1. Selection mismatch: Core still has engine:'system', rate:1; reconcilePending() unlocks persistRate/changeEngine.
  await assert.rejects(config.persistRate(1.5, 150), /保存回执未确认/);
  await config.refreshMetadata();
  assert.equal(config.snapshot().selection.receipt.fact, 'pendingReconciliation');
  await config.reconcilePending();
  assert.notEqual(config.snapshot().selection.receipt.fact, 'pendingReconciliation');

  dropConfigAck = false;
  await config.persistRate(1.5, 150);
  assert.equal(config.snapshot().config?.ratePercent, 150);

  // 2. HTTP mismatch: Core does not have id 55; reconcilePending() clears pendingHttp so save(55) can retry.
  const draft = { id: 55, name: 'HTTP', url: 'https://speech.example.test/api', lastUpdateTime: 7, voice: 'reader' };
  await assert.rejects(config.save(draft), /保存回执未确认/);
  assert.equal(config.snapshot().durable.receipt.fact, 'pendingReconciliation');
  await config.reconcilePending();
  assert.notEqual(config.snapshot().durable.receipt.fact, 'pendingReconciliation');

  dropPutAck = false;
  await config.save(draft);
  assert.equal(config.snapshot().engines.length, 1);
  ownerCurrent = false;
  await assert.rejects(() => config.persistRate(1.25, 125), /朗读配置操作已过期/);
  assert.equal(config.snapshot().config?.ratePercent, 150, 'a retired owner alone cannot rewrite the accepted rate');
});

test('ratePreview resets cleanly on same-rate commit or declined admission without clearing on pending reconciliation', async () => {
  // Dragging to a different rate retains preview; committing at the existing rate clears preview (-1).
  let ratePreview = normalizeTtsRatePreview(1.5000001);
  assert.equal(ratePreview, 1.5);
  assert.equal(shouldClearTtsRatePreview(ratePreview, 1.0), false);

  const sameRateCommit = normalizeTtsRatePreview(1.0);
  assert.equal(shouldClearTtsRatePreview(sameRateCommit, 1.0), true);

  // Confirmed write failure declines and clears ratePreview; unconfirmed ACK retains live ratePreview during reconciliation.
  const { calls, transport, owner } = rateFixture();
  ratePreview = 1.25;
  owner.declineRate = (): void => { calls.push('decline'); ratePreview = -1; };
  owner.persistRate = async (): Promise<void> => { calls.push('persist'); throw new Error('confirmed write failed'); };
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.equal(ratePreview, -1);

  ratePreview = 1.25;
  owner.presentPendingReconciliation = (): boolean => { calls.push('pendingReconciliation'); return true; };
  await admitReaderTtsRate(transport.setRate, 1.25, 1, owner);
  assert.equal(ratePreview, 1.25);
});
