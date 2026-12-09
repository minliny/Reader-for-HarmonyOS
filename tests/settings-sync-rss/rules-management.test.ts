import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { ReaderCoreRequestError } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { registerRuntimeRequestPort, type ReaderRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';
import { readerRuleMutationEffects } from '../../entry/src/main/ets/app/ReaderRuleMutationEffects.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

interface CoreWireFixture { commands: { method: string; params: JsonObject }[]; events: ReaderCoreResultEvent[]; }
// Captured through reader-cli with an isolated SQLite workspace. The transport
// below returns those original Runtime results unchanged, or drops the reply.
const wire = JSON.parse(readFileSync(new URL('./fixtures/rules-core-wire.json', import.meta.url), 'utf8')) as CoreWireFixture;
const original = wire.commands[1].params;
const delta = original['mutation'] as JsonObject;
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__rulesFsHooks' }),
    '@ohos.util': createStrictOhosUtilStub({ fixedUuid: '12345678-1234-4234-8123-123456789abc' }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  loadEts: true,
});
const { RulesManagementGateway, RulesMutationOwner } = await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
hooks.deregister();

function runtime(results: (method: string, params: JsonObject) => ReaderCoreResultEvent) {
  const calls: { method: string; params: JsonObject }[] = [];
  const port = {
    supportsCoreCapability: (capability: string): boolean => capability === 'rules.mutation.exact.v1',
    async request(method: string, params: JsonObject, requestOptions?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
      assert.notEqual(requestOptions?.canDispatch?.(), false);
      calls.push({ method, params });
      requestOptions?.onDispatch?.();
      return results(method, params);
    },
  } as unknown as ReaderRuntimeRequestPort;
  registerRuntimeRequestPort(() => port, (candidate) => candidate === port);
  return { owner: RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime), calls };
}

function assertRule(data: JsonObject): void {
  assert.equal((data['rule'] as JsonObject)['name'], 'Host Contract Fixture');
  assert.equal((data['rule'] as JsonObject)['urlRule'], 'https://example.test/dictionary');
}

test('rules qualify the original Core ACK and keep a frozen recovery envelope', async () => {
  const { owner, calls } = runtime((method, params) => {
    assert.deepEqual(params, method === 'rules.mutation.query' ? wire.commands[0].params : original);
    return method === 'rules.mutation.query' ? wire.events[0] : wire.events[1];
  });
  const evidence = new ReaderWriteEvidence();
  await owner.run('保存词典', () => true, async (request, confirm) => {
    const event = await request(delta['method'] as string, delta['params'] as JsonObject);
    assertRule(event.data);
    confirm();
  }, evidence);
  assert.equal(evidence.confirmation(), 'confirmed');
  assert.equal(owner.snapshot().blocked, false);
  assert.deepEqual(calls.map((item) => item.method), ['rules.mutation.query', 'rules.mutation.apply']);
});

test('a dropped rule ACK is recovered by exact Core query without another write', async () => {
  const { owner, calls } = runtime((method, params) => {
    if (method === 'rules.mutation.apply') { assert.deepEqual(params, original); throw new Error('response dropped'); }
    if (params['operationId'] === undefined) return wire.events[0];
    assert.deepEqual(params, wire.commands[2].params);
    return wire.events[2];
  });
  await assert.rejects(owner.run('保存词典', () => true, async (request, confirm) => {
    await request(delta['method'] as string, delta['params'] as JsonObject);
    confirm();
  }));
  assert.equal(owner.snapshot().confirmation, 'unknown');
  const state = await owner.recoverOriginal(() => true, (method, params, data) => {
    assert.equal(method, delta['method']);
    assert.deepEqual(params, delta['params']);
    assertRule(data);
  });
  assert.equal(state.confirmation, 'confirmed');
  assert.equal(state.blocked, false);
  assert.equal(state.busy, false);
  assert.equal(calls.filter((item) => item.method === 'rules.mutation.apply').length, 1);
});

test('a new runtime reads the latest Core receipt as history without claiming an original draft', async () => {
  const { owner, calls } = runtime((method, params) => {
    assert.equal(method, 'rules.mutation.query');
    if (params['operationId'] === undefined) return wire.events[3];
    assert.deepEqual(params, { operationId: original['operationId'] });
    return wire.events[2];
  });
  const state = await owner.recoverOriginal(() => true, () => assert.fail('no original parameters after a cold start'), true);
  assert.equal(state.canRetryOriginal, false);
  assert.equal(state.original, undefined);
  assert.deepEqual(state.historical, { operationId: original['operationId'], method: 'dict-rule.put', applied: true });
  assert.equal(calls.length, 2);
});

test('saveDictRule rejects empty name or empty urlRule before dispatching mutation', async () => {
  let requests = 0;
  const port = {
    supportsCoreCapability: () => true,
    async request() {
      requests += 1;
      throw new Error('should not dispatch');
    },
  } as unknown as ReaderRuntimeRequestPort;
  registerRuntimeRequestPort(() => port, (candidate) => candidate === port);
  const gateway = new RulesManagementGateway(port as unknown as ReadingGatewayRuntime);
  await assert.rejects(gateway.saveDictRule({ name: 'Dict', urlRule: '   ', showRule: '', enabled: true, sortNumber: 0 }),
    /请填写词典名称和查询地址规则/);
  await assert.rejects(gateway.saveDictRule({ name: '  ', urlRule: 'https://example.test', showRule: '', enabled: true, sortNumber: 0 }),
    /请填写词典名称和查询地址规则/);
  assert.equal(requests, 0);
});

test('an exact source deletion survives cold restart until the named cookie cleanup succeeds', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/source-delete-cookie-wire.json', import.meta.url), 'utf8')) as CoreWireFixture;
  const dir = await mkdtemp(join(tmpdir(), 'reader-source-cookie-'));
  const ids = ((fixture.commands[2].params.mutation as JsonObject).params as JsonObject).sourceIds as string[];
  const requests: string[] = [];
  let applied = false;
  const boot = () => {
    const port = { getUIAbilityContext: () => ({ filesDir: dir }), supportsCoreCapability: () => true,
      async request(method: string, params: JsonObject, options?: BookRequestOptions) {
        requests.push(method);
        if (method === 'rules.mutation.apply') {
          assert.deepEqual(params, fixture.commands[2].params);
          applied = true; options?.onDispatch?.(); throw new Error('process lost after SQLite ACK');
        }
        if (params.operationId === undefined) return applied ? { ...fixture.events[3], data: { head: fixture.events[3].data.head, receipt: null } } : fixture.events[1];
        if (params.expected === undefined && applied) return fixture.events[3];
        assert.deepEqual(params, fixture.commands[3].params);
        return fixture.events[3];
      } };
    registerRuntimeRequestPort(() => port as never, candidate => candidate === port);
    return RulesMutationOwner.forRuntime(port as never);
  };
  const cleaned: string[] = [];
  try {
    const first = boot();
    await assert.rejects(first.run('delete', () => true, async (request, confirm) => { await request('source.delete', {sourceIds: ids}); confirm(); }, undefined, async () => true));
    const recovery = boot();
    const retry = (owner: typeof recovery, succeeds: boolean) => owner.recoverOriginal(() => true, (_m, _p, data) => {
      assert.equal(data.deleted, 1);
    }, false, 'source-management', async (_method, params) => { if (succeeds) cleaned.push(...params.sourceIds as string[]); return succeeds; });
    const pending = await retry(recovery, false);
    assert.equal(pending.blocked, true);
    assert.equal((await retry(boot(), true)).blocked, false);
    assert.deepEqual(cleaned, ids);
    await retry(boot(), true);
    assert.deepEqual(cleaned, ids);
    assert.equal(requests.filter(m => m === 'rules.mutation.apply').length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('RulesManagementGateway.importReplaceRuleDocument rejects JSON injection and safely normalizes valid replace rules', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-replace-bundle-'));
  const captured: { method: string; params: JsonObject }[] = [];
  const port = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1',
    async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
      captured.push({ method, params });
      reqOpts?.onDispatch?.();
      if (method === 'rules.mutation.query') {
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 1,
          data: { head: null, receipt: null },
        } as unknown as ReaderCoreResultEvent;
      }
      if (method === 'rules.mutation.apply') {
        const mutation = params['mutation'] as JsonObject;
        return {
          type: 'result',
          protocolVersion: 1,
          requestId: 2,
          data: {
            ackFingerprint: 'b'.repeat(64),
            binding: {
              operationId: params['operationId'],
              payloadFingerprint: 'a'.repeat(64),
              sequence: params['sequence'],
            },
            method: mutation['method'],
            outcome: 'applied',
            data: {
              schemaVersion: 1,
              replaceExisting: false,
              counts: { replaceRules: 1, dictRules: 0, txtTocRules: 0, ruleSubscriptions: 0 },
            },
          },
        } as unknown as ReaderCoreResultEvent;
      }
      throw new Error(`unexpected method: ${method}`);
    },
  } as unknown as ReaderRuntimeRequestPort;
  registerRuntimeRequestPort(() => port, (candidate) => candidate === port);
  const gateway = new RulesManagementGateway(port as unknown as ReadingGatewayRuntime);

  try {
    await assert.rejects(
      gateway.importReplaceRuleDocument('{"name":"x"},"dictRules":[{"hack":1}]'),
      /无效 JSON/,
    );
    await assert.rejects(
      gateway.importReplaceRuleDocument('{"name":"x"//comment\n}'),
      /无效 JSON/,
    );

    const summary = await gateway.importReplaceRuleDocument('{"name":"Clean","pattern":"foo","replacement":"bar"}');
    assert.match(summary, /1/);
    const apply = captured.find((item) => item.method === 'rules.mutation.apply');
    assert.ok(apply);
    const mutation = apply.params['mutation'] as JsonObject;
    assert.equal(mutation['method'], 'rule-bundle.import');
    const bundle = JSON.parse((mutation['params'] as JsonObject)['json'] as string) as {
      schemaVersion: number;
      replaceRules: Array<{ name: string }>;
      dictRules: unknown[];
    };
    assert.equal(bundle.schemaVersion, 1);
    assert.equal(bundle.replaceRules.length, 1);
    assert.equal(bundle.replaceRules[0].name, 'Clean');
    assert.deepEqual(bundle.dictRules, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R72 (real Core): replace-rule subscription uses 3-way merge base, rejects conflict/drift, and recovers dropped apply ACK', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r72-real-'));
  const dataDir = join(dir, 'core-data');
  const filesDir = join(dir, 'host-files');
  await Promise.all([mkdir(dataDir, { recursive: true }), mkdir(filesDir, { recursive: true })]);

  try {
    let dropNextApplyAck = false;
    let applyCount = 0;
    const cli = await createRealCoreCliRuntime({
      dataDirectory: dataDir,
      filesDir,
      ErrorClass: ReaderCoreRequestError as never,
      onResult(method) {
        if (method === 'rules.mutation.apply') {
          applyCount += 1;
          if (dropNextApplyAck) {
            dropNextApplyAck = false;
            throw new Error('process interrupted after Core apply commit');
          }
        }
      },
    });
    try {

    const makeGateway = () => {
      const port = {
        getUIAbilityContext: () => ({ filesDir }),
        supportsCoreCapability: (cap: string) =>
          cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
        request: (method: string, params: JsonObject, reqOpts?: BookRequestOptions) =>
          cli.request(method, params, reqOpts),
      } as unknown as ReaderRuntimeRequestPort;
      registerRuntimeRequestPort(() => port, candidate => candidate === port);
      return {
        port,
        gateway: new RulesManagementGateway(port as unknown as ReadingGatewayRuntime),
        owner: RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime),
      };
    };

    const { gateway } = makeGateway();
    const sub = await gateway.saveRuleSubscription({
      id: 44,
      name: 'ReplaceSub',
      url: 'https://example.test/r.json',
      type: 2,
      autoUpdate: false,
      customOrder: 0,
    });

    // 1. Apply v1 baseline via preview + apply.
    const v1Json = JSON.stringify([
      { id: 7, name: 'RuleA', pattern: 'alpha', replacement: 'base-v1', isRegex: false },
    ]);
    const expected1 = await gateway.captureSourceSubscription(sub, () => true);
    const preview1 = await gateway.previewReplaceRuleSubscription(sub.id, v1Json, expected1, () => true);
    assert.equal(preview1.targetKind, 'replaceRule');
    assert.deepEqual(preview1.changes.map(c => c.kind), ['added']);
    const applied1 = await gateway.applyReplaceRuleSubscription(preview1, ['RuleA\u001falpha'], () => true);
    assert.deepEqual(applied1, ['RuleA\u001falpha']);
    const reloadSub = async () => {
      const latest = (await gateway.listRuleSubscriptions(() => true)).find(row => row.id === sub.id);
      assert.ok(latest);
      return latest;
    };

    // 2. Post-preview local edit fails CAS cleanly when applying stale preview2.
    const v2Json = JSON.stringify([
      { id: 7, name: 'RuleA', pattern: 'alpha', replacement: 'remote-v2', isRegex: false },
    ]);
    const subAfter1 = await reloadSub();
    const expected2 = await gateway.captureSourceSubscription(subAfter1, () => true);
    const preview2 = await gateway.previewReplaceRuleSubscription(subAfter1.id, v2Json, expected2, () => true);
    assert.deepEqual(preview2.changes.map(c => c.kind), ['update']);

    const rulesBeforeEdit = await gateway.listReplaceRules(() => true);
    assert.equal(rulesBeforeEdit.length, 1);
    await gateway.saveReplaceRule({
      id: rulesBeforeEdit[0].id,
      name: rulesBeforeEdit[0].name,
      pattern: rulesBeforeEdit[0].pattern,
      replacement: 'local-user-edit',
      isRegex: rulesBeforeEdit[0].isRegex,
      isEnabled: rulesBeforeEdit[0].isEnabled,
      order: rulesBeforeEdit[0].order,
    });

    await assert.rejects(
      gateway.applyReplaceRuleSubscription(preview2, ['RuleA\u001falpha'], () => true),
      /rules mutation admission rejected/,
    );
    const afterReject = await gateway.listReplaceRules(() => true);
    assert.equal(afterReject[0].replacement, 'local-user-edit');

    // 3. Pre-preview local edit + new remote v2 classifies as 'conflict' and cannot be selected.
    const subAfter2 = await reloadSub();
    const expectedConflict = await gateway.captureSourceSubscription(subAfter2, () => true);
    const conflictPreview = await gateway.previewReplaceRuleSubscription(subAfter2.id, v2Json, expectedConflict, () => true);
    assert.deepEqual(conflictPreview.changes.map(c => c.kind), ['conflict']);
    await assert.rejects(
      gateway.applyReplaceRuleSubscription(conflictPreview, ['RuleA\u001falpha'], () => true),
      /请重新核对订阅更新预览/,
    );

    // 4. Clean new rule apply with dropped apply ACK reconciles on cold restart without re-applying.
    const v3Json = JSON.stringify([
      { id: 7, name: 'RuleA', pattern: 'alpha', replacement: 'remote-v2', isRegex: false },
      { id: 8, name: 'RuleB', pattern: 'beta', replacement: 'remote-b-v1', isRegex: false },
    ]);
    const expected3 = await gateway.captureSourceSubscription(subAfter2, () => true);
    const preview3 = await gateway.previewReplaceRuleSubscription(subAfter2.id, v3Json, expected3, () => true);
    assert.equal(preview3.changes.find(c => c.sourceId === 'RuleB\u001fbeta')?.kind, 'added');
    dropNextApplyAck = true;
    const countBeforeCrash = applyCount;
    await assert.rejects(
      gateway.applyReplaceRuleSubscription(preview3, ['RuleB\u001fbeta'], () => true),
      /process interrupted after Core apply commit/,
    );
    assert.equal(applyCount, countBeforeCrash + 1);

    const restarted = makeGateway();
    assert.equal(await restarted.gateway.hasPendingPersistedRecovery(), true);
    const recovered = await restarted.gateway.recoverMutation(() => true, false);
    assert.equal(recovered.confirmation, 'confirmed');
    assert.equal(recovered.blocked, false);
    assert.equal(applyCount, countBeforeCrash + 1, 'recovery must reconcile via query without re-applying');
    const finalRules = await restarted.gateway.listReplaceRules(() => true);
    assert.equal(finalRules.length, 2);
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R12: runSubscription preserves original failure even if persisted journey cleanup fails in catch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r12-catch-'));
  let failCleanupWrite = false;
  let cleanupFailureTriggered = false;
  (globalThis as Record<string, unknown>).__rulesFsHooks = {
    beforeAtomicWrite(target: string, payload: unknown) {
      if (failCleanupWrite && target.endsWith('reader-rules-journey-v1.json') && (payload === undefined || payload === '')) {
        cleanupFailureTriggered = true;
        throw new Error('INJECTED_CLEANUP_WRITE_FAILURE');
      }
    },
  };
  const port = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
    async request(method: string, params: JsonObject): Promise<ReaderCoreResultEvent> {
      if (method === 'rules.mutation.query') {
        return { type: 'result', protocolVersion: 1, requestId: 1, data: { head: null, receipt: null } } as unknown as ReaderCoreResultEvent;
      }
      if (method === 'rules.mutation.apply') {
        assert.ok(params['operationId']);
        failCleanupWrite = true;
        // Intentionally omit reqOpts.onDispatch() so confirmation stays undispatched -> catch invokes writePersistedJourney(undefined).
        throw new Error('ORIGINAL_APPLY_FAILURE');
      }
      throw new Error(`unexpected ${method}`);
    },
  } as unknown as ReaderRuntimeRequestPort;
  registerRuntimeRequestPort(() => port, candidate => candidate === port);
  const owner = RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
  try {
    await assert.rejects(
      owner.runSubscription(3, [{ method: 'source.import', params: { batch: 1 } }], [], () => true, () => {}),
      /ORIGINAL_APPLY_FAILURE/,
    );
    assert.equal(cleanupFailureTriggered, true, 'cleanup write failure must actually be triggered deterministically');
  } finally {
    delete (globalThis as Record<string, unknown>).__rulesFsHooks;
    await rm(dir, { recursive: true, force: true });
  }
});

test('R12: multi-step RulesJourney persists cursor across process restart and resumes remaining steps without repeating step 0', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r12-journey-'));
  const appliedOps: Array<{ operationId: string; sequence: number; method: string }> = [];
  const committed = new Map<string, JsonObject>();
  let head: JsonObject | null = null;
  let seq = 0;
  let dropOnSeq = 1; // simulate crash/disconnect while advancing step 1 after step 0 confirms

  const makeOwner = () => {
    const port = {
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
      async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
        reqOpts?.onDispatch?.();
        if (method === 'rules.mutation.query') {
          const opId = params['operationId'] as string | undefined;
          const receipt = opId !== undefined ? (committed.get(opId) ?? null) : null;
          return { type: 'result', protocolVersion: 1, requestId: 1, data: { head, receipt } } as unknown as ReaderCoreResultEvent;
        }
        if (method === 'rules.mutation.apply') {
          const mutation = params['mutation'] as JsonObject;
          const opId = params['operationId'] as string;
          const reqSeq = params['sequence'] as number;
          if (reqSeq === dropOnSeq) {
            // Simulate step 0 committing in Core right before transport drops ACK.
            seq = reqSeq;
            head = { operationId: opId, sequence: reqSeq, payloadFingerprint: 'a'.repeat(64) };
            const receiptData = {
              ackFingerprint: 'b'.repeat(64),
              binding: head,
              method: mutation['method'],
              outcome: 'applied',
              data: { count: 1 },
            };
            committed.set(opId, receiptData);
            appliedOps.push({ operationId: opId, sequence: reqSeq, method: mutation['method'] as string });
            throw new Error('process dropped ACK on step 0');
          }
          seq = reqSeq;
          head = { operationId: opId, sequence: reqSeq, payloadFingerprint: 'a'.repeat(64) };
          const receiptData = {
            ackFingerprint: 'b'.repeat(64),
            binding: head,
            method: mutation['method'],
            outcome: 'applied',
            data: { count: 1 },
          };
          committed.set(opId, receiptData);
          appliedOps.push({ operationId: opId, sequence: reqSeq, method: mutation['method'] as string });
          return { type: 'result', protocolVersion: 1, requestId: 2, data: receiptData } as unknown as ReaderCoreResultEvent;
        }
        throw new Error(`unexpected ${method}`);
      },
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => port, candidate => candidate === port);
    return RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
  };

  try {
    const firstOwner = makeOwner();
    await assert.rejects(firstOwner.runSubscription(3, [
      { method: 'source.import', params: { batch: 1 } },
      { method: 'source.import', params: { batch: 2 } },
    ], [], () => true, () => {}));
    assert.equal(appliedOps.length, 1);

    // Cold restart with a brand new runtime + RulesMutationOwner sharing the same filesDir.
    dropOnSeq = -1;
    const qualifiedBatches: number[] = [];
    const coldOwner = makeOwner();
    const recovered = await coldOwner.recoverOriginal(
      () => true,
      (_m, params) => { qualifiedBatches.push(Number(params['batch'])); },
      true,
      'source-management',
    );
    assert.equal(recovered.confirmation, 'confirmed');
    assert.equal(recovered.blocked, false);
    assert.deepEqual(qualifiedBatches, [1, 2]);
    // Step 0 was reconciled via query, NOT re-dispatched; step 1 executed once as sequence 2.
    assert.equal(appliedOps.length, 2);
    assert.equal(appliedOps[0].sequence, 1);
    assert.equal(appliedOps[1].sequence, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R12: dual-file recovery, cleanup blocked flag, sequence drift release, targetKind guard, and replaceRule effect mapping', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r12-convergence-'));
  try {
    // 1. ReaderRuleMutationEffects maps replaceRule subscription apply to replace.persist, keeping bookSource as source.import.
    const replaceEffect = readerRuleMutationEffects('rules.mutation.apply', {
      operationId: '12345678-1234-4234-8123-000000000001/1',
      sequence: 1,
      mutation: {
        method: 'rule-sub.update.apply.v1',
        params: { planId: '44:abc', sourceIds: ['r1'], targetKind: 'replaceRule' },
      },
    });
    assert.equal(replaceEffect.method, 'replace.persist');
    const sourceEffect = readerRuleMutationEffects('rules.mutation.apply', {
      operationId: '12345678-1234-4234-8123-000000000002/2',
      sequence: 2,
      mutation: {
        method: 'rule-sub.update.apply.v1',
        params: { planId: '10:abc', sourceIds: ['s1'], targetKind: 'bookSource' },
      },
    });
    assert.equal(sourceEffect.method, 'source.import');

    // 2. Dual persisted files: cookie cleanup (seq 1) + journey (seq 2) do not shadow each other.
    const receipts = new Map<string, JsonObject>();
    const makePort = (headSeq: number) => {
      const port = {
        getUIAbilityContext: () => ({ filesDir: dir }),
        supportsCoreCapability: (cap: string) =>
          cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
        async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
          reqOpts?.onDispatch?.();
          if (method === 'rules.mutation.query') {
            const opId = params['operationId'] as string | undefined;
            const receipt = opId !== undefined ? (receipts.get(opId) ?? null) : null;
            const head = receipt !== null
              ? (receipt['binding'] as JsonObject)
              : (headSeq > 0 ? { operationId: `head/${headSeq}`, sequence: headSeq, payloadFingerprint: 'a'.repeat(64) } : null);
            return { type: 'result', protocolVersion: 1, requestId: 1, data: { head, receipt } } as unknown as ReaderCoreResultEvent;
          }
          if (method === 'rule-sub.update.preview.v1') {
            return {
              type: 'result',
              protocolVersion: 1,
              requestId: 2,
              data: {
                subscriptionId: 44,
                planId: '44:xyz',
                remoteDigest: 'c'.repeat(64),
                expiresAt: Date.now() + 60_000,
                targetKind: 'bookSource',
                changes: [{ sourceId: 'r1', name: 'Rule1', kind: 'added' }],
              },
            } as unknown as ReaderCoreResultEvent;
          }
          throw new Error(`unexpected ${method}`);
        },
      } as unknown as ReaderRuntimeRequestPort;
      registerRuntimeRequestPort(() => port, c => c === port);
      return {
        port,
        gateway: new RulesManagementGateway(port as unknown as ReadingGatewayRuntime),
        owner: RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime),
      };
    };

    const opCookie = '12345678-1234-4234-8123-000000000011/1';
    const opJourney = '12345678-1234-4234-8123-000000000012/2';
    receipts.set(opCookie, {
      ackFingerprint: 'b'.repeat(64),
      binding: { operationId: opCookie, sequence: 1, payloadFingerprint: 'a'.repeat(64) },
      method: 'source.delete',
      outcome: 'applied',
      data: { deleted: 1 },
    });
    receipts.set(opJourney, {
      ackFingerprint: 'b'.repeat(64),
      binding: { operationId: opJourney, sequence: 2, payloadFingerprint: 'a'.repeat(64) },
      method: 'rule-sub.update.apply.v1',
      outcome: 'applied',
      data: { subscriptionId: 44, remoteDigest: 'c'.repeat(64), appliedSourceIds: ['r1'], skippedSourceIds: [], updatedAt: 123, targetKind: 'replaceRule' },
    });

    await writeFile(join(dir, 'reader-source-cookie-cleanup-v1.json'), JSON.stringify({
      operationId: opCookie,
      sequence: 1,
      method: 'source.delete',
      sourceIds: ['src-del'],
    }));
    await writeFile(join(dir, 'reader-rules-journey-v1.json'), JSON.stringify({
      version: 1,
      operationId: opJourney,
      sequence: 2,
      delta: { method: 'rule-sub.update.apply.v1', params: { planId: '44:xyz', sourceIds: ['r1'], targetKind: 'replaceRule' } },
    }));

    // Cleanup failure sets blocked=true and canRetryOriginal=true.
    const boot1 = makePort(2);
    assert.equal(await boot1.gateway.hasPendingPersistedRecovery(), true);
    const cleanupBlocked = await boot1.owner.recoverOriginal(
      () => true,
      () => {},
      false,
      'source-management',
      async () => false,
    );
    assert.equal(cleanupBlocked.blocked, true);
    assert.equal(cleanupBlocked.canRetryOriginal, true);

    // Succeed cleanup on retry -> cookie file clears AND next hasPendingPersistedRecovery() surfaces journey!
    const cleanupDone = await boot1.owner.recoverOriginal(
      () => true,
      () => {},
      true,
      'source-management',
      async () => true,
    );
    assert.equal(cleanupDone.blocked, false);
    assert.equal(await boot1.gateway.hasPendingPersistedRecovery(), true);
    assert.equal(boot1.gateway.mutationSnapshot().operationId, opJourney);

    const journeyDone = await boot1.gateway.recoverMutation(() => true, false);
    assert.equal(journeyDone.blocked, false);
    assert.equal(journeyDone.confirmation, 'confirmed');
    assert.equal(await boot1.gateway.hasPendingPersistedRecovery(), false);

    // 3. Sequence-drift release: when receipt is null and Core sequence >= original.sequence, recoverOriginal releases stale file instead of deadlocking.
    const staleOp = '12345678-1234-4234-8123-000000000099/5';
    await writeFile(join(dir, 'reader-rules-journey-v1.json'), JSON.stringify({
      version: 1,
      operationId: staleOp,
      sequence: 5,
      delta: { method: 'rule-sub.update.apply.v1', params: { planId: '44:old', sourceIds: ['r1'], targetKind: 'replaceRule' } },
    }));
    const bootDrift = makePort(6);
    const driftResolved = await bootDrift.gateway.recoverMutation(() => true, false);
    assert.equal(driftResolved.blocked, false);
    assert.equal(driftResolved.confirmation, 'undispatched');
    assert.equal(await bootDrift.gateway.hasPendingPersistedRecovery(), false);

    // 4. targetKind mismatch in preview/apply rejects loudly.
    const sub44 = { id: 44, name: 'ReplaceSub', url: 'https://example.test/r.json', type: 2 as const, autoUpdate: false, customOrder: 0, update: 100 };
    const expected = await bootDrift.gateway.captureSourceSubscription(sub44, () => true);
    await assert.rejects(
      bootDrift.gateway.previewReplaceRuleSubscription(44, '[]', expected, () => true),
      /订阅预览目标类型不符/,
    );
    await assert.rejects(
      bootDrift.gateway.applyReplaceRuleSubscription({
        subscriptionId: 44,
        planId: '44:xyz',
        remoteDigest: 'c'.repeat(64),
        expiresAt: Date.now() + 60_000,
        targetKind: 'bookSource',
        changes: [{ sourceId: 'r1', name: 'Rule1', kind: 'added' }],
      }, ['r1'], () => true),
      /订阅应用目标类型不符/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('H-4122-1, H-4122-2 & H-4163-14: cookie cleanup separation, library activation quarantine, and persistedCookieOnly retention', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-h4122-rules-'));
  try {
    let seq = 1;
    let currentLibrary = { libraryId: 'lib-1', writerInstanceId: 'writer-1' };
    const receipts = new Map<string, JsonObject>();
    const makePort = () => {
      const port = {
        getUIAbilityContext: () => ({ filesDir: dir }),
        supportsCoreCapability: (cap: string): boolean =>
          cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
        readLibraryBackupIdentity: async () => currentLibrary,
        async request(method: string, params: JsonObject): Promise<ReaderCoreResultEvent> {
          if (method === 'rules.mutation.query') {
            const opId = params['operationId'] as string | undefined;
            const receipt = opId === undefined ? null : (receipts.get(opId) ?? null);
            return {
              type: 'result',
              protocolVersion: 1,
              requestId: 1,
              data: {
                head: { operationId: `head/${seq}`, sequence: seq, payloadFingerprint: 'a'.repeat(64) },
                receipt,
              },
            } as unknown as ReaderCoreResultEvent;
          }
          throw new Error(`unexpected ${method}`);
        },
      } as unknown as ReaderRuntimeRequestPort;
      registerRuntimeRequestPort(() => port, (c) => c === port);
      return RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
    };

    // H-4122-1: pending subscription journey + cookie cleanup proof under lib-1 -> switching library quarantines BOTH!
    const opJourney = '12345678-1234-4234-8123-000000000201/1';
    await writeFile(join(dir, 'reader-rules-journey-v1.json'), JSON.stringify({
      version: 1,
      operationId: opJourney,
      sequence: 1,
      libraryId: 'lib-1',
      writerInstanceId: 'writer-1',
      delta: { method: 'rule-sub.update.apply.v1', params: { planId: '44:xyz', sourceIds: ['r1'], targetKind: 'bookSource' } },
    }));
    const ownerJourney = makePort();
    assert.equal(await ownerJourney.hasPendingPersistedRecovery(), true);
    assert.equal(await ownerJourney.hasPendingCookieCleanup(), false);

    // Seed cookie cleanup proof scoped to lib-1, assert visible under lib-1, then switch to lib-2 and verify both quarantine.
    await writeFile(join(dir, 'reader-source-cookie-cleanup-v1.json'), JSON.stringify({
      operationId: '12345678-1234-4234-8123-000000000299/1',
      sequence: 1,
      method: 'source.delete',
      sourceIds: ['src-lib1'],
      libraryId: 'lib-1',
      writerInstanceId: 'writer-1',
    }));
    const ownerLib1WithCookie = makePort();
    assert.equal(await ownerLib1WithCookie.hasPendingCookieCleanup(), true);

    // H-4122-2: switching library quarantines stale journey AND cookie cleanup files instead of wedging lib-2.
    currentLibrary = { libraryId: 'lib-2', writerInstanceId: 'writer-2' };
    const ownerLib2 = makePort();
    assert.equal(await ownerLib2.hasPendingPersistedRecovery(), false);
    assert.equal(await ownerLib2.hasPendingCookieCleanup(), false);

    // H-4163-14: when persistedCookieOnly is true and Core sequence >= original.sequence with null receipt,
    // recoverOriginal must NOT delete reader-source-cookie-cleanup-v1.json.
    currentLibrary = { libraryId: 'lib-1', writerInstanceId: 'writer-1' };
    seq = 5;
    const opCookie = '12345678-1234-4234-8123-000000000202/2';
    await writeFile(join(dir, 'reader-source-cookie-cleanup-v1.json'), JSON.stringify({
      operationId: opCookie,
      sequence: 2,
      method: 'source.delete',
      sourceIds: ['src-del'],
      libraryId: 'lib-1',
      writerInstanceId: 'writer-1',
    }));
    const ownerCookie = makePort();
    assert.equal(await ownerCookie.hasPendingCookieCleanup(), true);
    const snap = await ownerCookie.recoverOriginal(() => true, () => {}, false, 'source-management');
    assert.equal(snap.blocked, true);
    assert.equal(snap.writeStage, 'cleanup');
    assert.equal(snap.canRetryOriginal, true);
    const retainedRaw = readFileSync(join(dir, 'reader-source-cookie-cleanup-v1.json'), 'utf8');
    assert.ok(retainedRaw.includes(opCookie), 'cookie cleanup proof must remain intact when execution is unproven');

    // Retrying with cleanup callback clears persistedCookieOnly proof even when Core receipt is unavailable.
    const cleanedCalls: Array<{ method: string; params: JsonObject }> = [];
    const ownerCookieRetry = makePort();
    const retrySnap = await ownerCookieRetry.recoverOriginal(
      () => true,
      () => {},
      true,
      'source-management',
      async (method, params) => {
        cleanedCalls.push({ method, params });
        return true;
      },
    );
    assert.equal(retrySnap.blocked, false);
    assert.equal(retrySnap.canRetryOriginal, false);
    assert.deepEqual(cleanedCalls, [{ method: 'source.delete', params: { sourceIds: ['src-del'] } }]);
    assert.equal(readFileSync(join(dir, 'reader-source-cookie-cleanup-v1.json'), 'utf8'), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R22, R23, R25 & R26: split journey steps, durability fail-closed blocking, unscoped cookie cleanup preservation, and cleanup recovery cache invalidation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-batchd-rules-'));
  try {
    // R25: Legacy unscoped cookie cleanup proof survives when activation identity exists.
    await writeFile(join(dir, 'reader-source-cookie-cleanup-v1.json'), JSON.stringify({
      operationId: '12345678-1234-4234-8123-000000000301/1',
      sequence: 1,
      method: 'source.delete',
      sourceIds: ['src-legacy'],
    }));
    const legacyPort = {
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: () => true,
      readLibraryBackupIdentity: async () => ({ libraryId: 'lib-1', writerInstanceId: 'writer-1' }),
      async request(): Promise<ReaderCoreResultEvent> {
        return {
          type: 'result', protocolVersion: 1, requestId: 1,
          data: { head: null, receipt: null },
        } as unknown as ReaderCoreResultEvent;
      },
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => legacyPort, (c) => c === legacyPort);
    const legacyOwner = RulesMutationOwner.forRuntime(legacyPort as unknown as ReadingGatewayRuntime);
    assert.equal(await legacyOwner.hasPendingCookieCleanup(), true);
    assert.ok(readFileSync(join(dir, 'reader-source-cookie-cleanup-v1.json'), 'utf8').includes('src-legacy'));
    await rm(join(dir, 'reader-source-cookie-cleanup-v1.json'), { force: true });

    // R26 + R23: Multi-step journey splits steps to steps file (written once), updates summary only, fails closed if advance write fails, and quarantines both on activation switch.
    const stepFileWrites: string[] = [];
    const summaryWrites: string[] = [];
    let failStep1AdvanceWrite = false;
    let failCleanupWrite = false;
    let currentIdentity = { libraryId: 'lib-a', writerInstanceId: 'w-a' };
    const committed = new Map<string, JsonObject>();
    const appliedBatches: number[] = [];
    let head: JsonObject | null = null;

    (globalThis as Record<string, unknown>).__rulesFsHooks = {
      beforeAtomicWrite(target: string, payload: unknown) {
        if (target.endsWith('reader-rules-journey-steps-v1.json') && typeof payload === 'string' && payload.length > 0) {
          stepFileWrites.push(payload);
        }
        if (target.endsWith('reader-rules-journey-v1.json') && typeof payload === 'string' && payload.length > 0) {
          summaryWrites.push(payload);
          if (failStep1AdvanceWrite && summaryWrites.length >= 2) {
            throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
          }
        }
        if (failCleanupWrite && target.endsWith('reader-rules-journey-v1.json') && (payload === undefined || payload === '')) {
          throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        }
      },
    };

    const makeSubOwner = () => {
      const port = {
        getUIAbilityContext: () => ({ filesDir: dir }),
        supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
        readLibraryBackupIdentity: async () => currentIdentity,
        async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
          if (method === 'rules.mutation.query') {
            const opId = params['operationId'] as string | undefined;
            return { type: 'result', protocolVersion: 1, requestId: 1, data: { head, receipt: opId ? (committed.get(opId) ?? null) : null } } as unknown as ReaderCoreResultEvent;
          }
          if (method === 'rules.mutation.apply') {
            reqOpts?.onDispatch?.();
            const mutation = params['mutation'] as JsonObject;
            const opId = params['operationId'] as string;
            const reqSeq = params['sequence'] as number;
            const batch = ((mutation['params'] as JsonObject)?.['batch'] as number | undefined) ?? -1;
            appliedBatches.push(batch);
            head = { operationId: opId, sequence: reqSeq, payloadFingerprint: 'a'.repeat(64) };
            const receiptData = { ackFingerprint: 'b'.repeat(64), binding: head, method: mutation['method'], outcome: 'applied', data: { count: 1 } };
            committed.set(opId, receiptData);
            return { type: 'result', protocolVersion: 1, requestId: 2, data: receiptData } as unknown as ReaderCoreResultEvent;
          }
          throw new Error(`unexpected ${method}`);
        },
      } as unknown as ReaderRuntimeRequestPort;
      registerRuntimeRequestPort(() => port, (c) => c === port);
      return RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
    };

    // R23: fail advance write after step 0 confirms -> blocks without applying step 1.
    failStep1AdvanceWrite = true;
    const owner1 = makeSubOwner();
    await assert.rejects(
      owner1.runSubscription(3, [
        { method: 'source.import', params: { batch: 10 } },
        { method: 'source.import', params: { batch: 20 } },
      ], [], () => true, () => {}),
      /atomic snapshot stream write failed|ENOSPC/,
    );
    assert.deepEqual(appliedBatches, [10]);
    assert.equal(owner1.snapshot().blocked, true);
    assert.equal(owner1.snapshot().canRetryOriginal, true);

    // Clear disk files cleanly and verify R26 normal split + O(1) summary updates + cold recovery.
    failStep1AdvanceWrite = false;
    stepFileWrites.length = 0;
    summaryWrites.length = 0;
    appliedBatches.length = 0;
    committed.clear();
    head = null;
    await rm(join(dir, 'reader-rules-journey-v1.json'), { force: true });
    await rm(join(dir, 'reader-rules-journey-steps-v1.json'), { force: true });

    let dropStep1Reply = true;
    const owner2Port = {
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.subscription.v1',
      readLibraryBackupIdentity: async () => currentIdentity,
      async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
        if (method === 'rules.mutation.query') {
          const opId = params['operationId'] as string | undefined;
          return { type: 'result', protocolVersion: 1, requestId: 1, data: { head, receipt: opId ? (committed.get(opId) ?? null) : null } } as unknown as ReaderCoreResultEvent;
        }
        if (method === 'rules.mutation.apply') {
          reqOpts?.onDispatch?.();
          const mutation = params['mutation'] as JsonObject;
          const opId = params['operationId'] as string;
          const reqSeq = params['sequence'] as number;
          const batch = ((mutation['params'] as JsonObject)?.['batch'] as number | undefined) ?? -1;
          appliedBatches.push(batch);
          head = { operationId: opId, sequence: reqSeq, payloadFingerprint: 'a'.repeat(64) };
          const receiptData = { ackFingerprint: 'b'.repeat(64), binding: head, method: mutation['method'], outcome: 'applied', data: { count: 1 } };
          committed.set(opId, receiptData);
          if (batch === 20 && dropStep1Reply) {
            dropStep1Reply = false;
            throw new Error('INTERRUPTED_ON_STEP_1');
          }
          return { type: 'result', protocolVersion: 1, requestId: 2, data: receiptData } as unknown as ReaderCoreResultEvent;
        }
        throw new Error(`unexpected ${method}`);
      },
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => owner2Port, (c) => c === owner2Port);
    const owner2 = RulesMutationOwner.forRuntime(owner2Port as unknown as ReadingGatewayRuntime);
    await assert.rejects(
      owner2.runSubscription(0, [
        { method: 'source.import', params: { batch: 10 } },
        { method: 'source.import', params: { batch: 20 } },
        { method: 'rule-sub.put', params: { batch: 30 } },
      ], [], () => true, () => {}),
      /INTERRUPTED_ON_STEP_1/,
    );
    assert.equal(stepFileWrites.length, 1, 'steps file must only be written once for the entire multi-step journey');
    assert.ok(summaryWrites.length >= 2, 'summary file updates cursor across steps');
    const latestSummary = JSON.parse(summaryWrites.at(-1)!) as Record<string, unknown>;
    assert.ok(typeof latestSummary['journeyId'] === 'string' && latestSummary['journeyId'].length > 0);
    assert.equal((latestSummary['journey'] as Record<string, unknown>)['steps'], undefined, 'summary must omit inline steps');
    assert.equal((latestSummary['journey'] as Record<string, unknown>)['total'], 3);

    // Cold recovery reassembles steps from reader-rules-journey-steps-v1.json and completes remaining step(s) without repeating step 0.
    const coldOwner = makeSubOwner();
    assert.equal(await coldOwner.hasPendingPersistedRecovery(), true);
    const resumed = await coldOwner.recoverOriginal(() => true, () => {}, true, undefined);
    assert.equal(resumed.blocked, false);
    assert.equal(appliedBatches.filter((b) => b === 10).length, 1, 'step 0 must not replay after cold restart');
    assert.ok(appliedBatches.includes(30), 'final rule-sub.put step must complete after step recovery');
    assert.equal(readFileSync(join(dir, 'reader-rules-journey-v1.json'), 'utf8'), '');
    assert.equal(readFileSync(join(dir, 'reader-rules-journey-steps-v1.json'), 'utf8'), '');

    // R26 mismatch quarantines BOTH summary and steps files.
    await writeFile(join(dir, 'reader-rules-journey-v1.json'), JSON.stringify({
      version: 1, operationId: 'op-split/1', sequence: 1, libraryId: 'lib-a', writerInstanceId: 'w-a',
      journeyId: 'jid-1', delta: { method: 'source.import', params: {} },
      journey: { kind: 3, total: 1, cursor: 0, confirmed: 0, failed: 0, metadataConfirmed: false },
    }));
    await writeFile(join(dir, 'reader-rules-journey-steps-v1.json'), JSON.stringify({
      version: 1, journeyId: 'jid-1', steps: [{ method: 'source.import', params: {} }], libraryId: 'lib-a', writerInstanceId: 'w-a',
    }));
    currentIdentity = { libraryId: 'lib-b', writerInstanceId: 'w-b' };
    const switchOwner = makeSubOwner();
    assert.equal(await switchOwner.hasPendingPersistedRecovery(), false);
    assert.equal(existsSync(join(dir, 'reader-rules-journey-v1.json')), false);
    assert.equal(existsSync(join(dir, 'reader-rules-journey-steps-v1.json')), false);

    // R22: undispatched run() cleanup failure retains persistedJourneyActive and clears persistedRecoveryLoad cache.
    currentIdentity = { libraryId: 'lib-a', writerInstanceId: 'w-a' };
    failCleanupWrite = true;
    const r22Port = {
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: () => true,
      readLibraryBackupIdentity: async () => currentIdentity,
      async request(method: string): Promise<ReaderCoreResultEvent> {
        if (method === 'rules.mutation.query') {
          return { type: 'result', protocolVersion: 1, requestId: 1, data: { head: null, receipt: null } } as unknown as ReaderCoreResultEvent;
        }
        throw new Error('UNDISPATCHED_APPLY_FAIL');
      },
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => r22Port, (c) => c === r22Port);
    const r22Owner = RulesMutationOwner.forRuntime(r22Port as unknown as ReadingGatewayRuntime);
    assert.equal(await r22Owner.hasPendingPersistedRecovery(), false);
    await assert.rejects(
      r22Owner.run('rule-sub', () => true, async (req) => req('source.import', {}), undefined, undefined, undefined, true),
      /UNDISPATCHED_APPLY_FAIL/,
    );
    assert.equal(await r22Owner.hasPendingPersistedRecovery(), true,
      'persistedRecoveryLoad must invalidate so failed cleanup leaves retained disk proof observable');
  } finally {
    delete (globalThis as Record<string, unknown>).__rulesFsHooks;
    await rm(dir, { recursive: true, force: true });
  }
});
