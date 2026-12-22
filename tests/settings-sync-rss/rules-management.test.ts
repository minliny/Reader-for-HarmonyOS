import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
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
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
  },
  loadEts: true,
  stripEtsDecorators: true,
});
const { RulesManagementGateway, RulesMutationOwner } = await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
const { RulesManagementPresentation, projectRulesRecoveryNotice } = await import('../../entry/src/main/ets/features/settings/presentation/RulesManagementPresentation.ets');
hooks.deregister();

test('retiring Rules preserves the painted rows and rejects further writes and stale reads', { timeout: 10_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-rules-route-exit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reads = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  let holdRead = false;
  let applyCount = 0;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dir,
    beforeDispatch(method) { if (method === 'rules.mutation.apply') applyCount += 1; },
    async onResult(method) {
      if (method !== 'dict-rule.list' || !holdRead) return;
      reads.resolve();
      await releaseRead.promise;
    },
  });
  try {
    const port = { ...cli, __current: true };
    registerRuntimeRequestPort(() => port as unknown as ReaderRuntimeRequestPort, candidate => candidate === port);
    const draft = { name: 'Visible dictionary', urlRule: 'https://example.test/dictionary', showRule: '', enabled: true, sortNumber: 0 };
    const gateway = new RulesManagementGateway(port as unknown as ReadingGatewayRuntime);
    const presentation = new RulesManagementPresentation();
    presentation.open(port as never, 'rules-exit', () => true);
    while (presentation.snapshot.busy) await nextTurn();
    const operations = presentation.inputOperations('rules-exit');
    assert.ok(operations);
    assert.equal(await operations.saveDictRule(draft, 'rules-exit'), undefined);
    assert.equal(applyCount, 1);
    const idle = presentation.snapshot;
    assert.equal(idle.busy, false);
    assert.equal(idle.dictRules[0]?.name, draft.name);

    presentation.retire();
    assert.equal(presentation.operations('rules-exit'), undefined);
    assert.equal(presentation.inputOperations('rules-exit'), undefined);
    assert.ok(await operations.saveDictRule({ ...draft, name: 'Stale dictionary' }, 'rules-exit'));
    assert.equal(applyCount, 1);
    assert.strictEqual(presentation.snapshot, idle);

    presentation.open(port as never, 'rules-reopen', () => true);
    while (presentation.snapshot.busy) await nextTurn();
    const refreshedDraft = { ...draft, name: 'New dictionary from Core' };
    await gateway.saveDictRule(refreshedDraft);
    holdRead = true;
    presentation.reconcile('rules-reopen');
    await reads.promise;
    const painted = presentation.snapshot;
    assert.equal(painted.busy, true);
    assert.deepEqual(painted.dictRules.map(rule => rule.name), [draft.name]);
    presentation.retire();
    holdRead = false;
    releaseRead.resolve();
    // This request follows the pending reconciliation reads in the CLI queue.
    const rows = await gateway.listDictRules();
    assert.ok(rows.some(rule => rule.name === refreshedDraft.name));
    assert.equal(applyCount, 2);
    assert.strictEqual(presentation.snapshot, painted);
  } finally {
    releaseRead.resolve();
    await cli.close();
  }
});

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

    const summary = await gateway.importReplaceRuleDocument('\uFEFF  {"name":"Clean","pattern":"foo","replacement":"bar"}');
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

    const { gateway, owner } = makeGateway();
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

    const originalId = owner.snapshot().operationId;
    assert.ok(originalId);
    const recovered = await gateway.recoverMutation(() => true, false);
    assert.equal(recovered.confirmation, 'confirmed');
    assert.equal(recovered.blocked, false);
    assert.equal(applyCount, countBeforeCrash + 1, 'recovery must reconcile via query without re-applying');
    assert.equal(existsSync(join(filesDir, 'reader-rules-journey-v1.json')), false);
    assert.equal(existsSync(join(filesDir, 'reader-rules-journey-steps-v1.json')), false);
    const restarted = makeGateway();
    assert.equal(await restarted.gateway.hasPendingPersistedRecovery(), false);
    const historical = await restarted.gateway.recoverMutation(() => true, false, originalId);
    assert.deepEqual(historical.historical, { operationId: originalId, method: 'rule-sub.update.apply.v1', applied: true });
    const finalRules = await restarted.gateway.listReplaceRules(() => true);
    assert.equal(finalRules.length, 2);
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('an unreadable old journey keeps its bytes and cannot block a new Core write', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-legacy-rules-malformed-'));
  try {
    const malformed = join(dir, 'reader-rules-journey-v1.json');
    await writeFile(malformed, '{broken');
    const port = {
      getUIAbilityContext: () => ({ filesDir: dir }),
      supportsCoreCapability: () => true,
      async request(method: string, params: JsonObject, options?: BookRequestOptions) {
        assert.deepEqual(params, method === 'rules.mutation.query' ? wire.commands[0].params : original);
        options?.onDispatch?.();
        return method === 'rules.mutation.query' ? wire.events[0] : wire.events[1];
      },
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => port, candidate => candidate === port);
    const owner = RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
    assert.equal(await owner.hasPendingPersistedRecovery(), false);
    await owner.run('rules', () => true, async (request, confirmed) => {
      await request(delta['method'] as string, delta['params'] as JsonObject);
      confirmed();
    });
    assert.equal(owner.snapshot().confirmation, 'confirmed');
    assert.equal(readFileSync(malformed, 'utf8'), '{broken');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('new rule batches report the original failure without opening a journey file', async () => {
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
        // Intentionally omit onDispatch so rejected admission remains undispatched.
        throw new Error('ORIGINAL_APPLY_FAILURE');
      }
      throw new Error(`unexpected ${method}`);
    },
  } as unknown as ReaderRuntimeRequestPort;
  registerRuntimeRequestPort(() => port, candidate => candidate === port);
  const owner = RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
  try {
    await assert.rejects(
      owner.runSourceImport([{ method: 'source.import', params: { batch: 1 } }], 0, () => true, () => {}),
      /ORIGINAL_APPLY_FAILURE/,
    );
    assert.equal(cleanupFailureTriggered, false);
    assert.equal(existsSync(join(dir, 'reader-rules-journey-v1.json')), false);
    assert.equal(existsSync(join(dir, 'reader-rules-journey-steps-v1.json')), false);
  } finally {
    delete (globalThis as Record<string, unknown>).__rulesFsHooks;
    await rm(dir, { recursive: true, force: true });
  }
});

test('R12 (real Core): a Wave 3-A1 split journey drains after a lost ACK without repeating step 0', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-r12-journey-'));
  const dataDirectory = join(dir, 'core-data');
  const filesDir = join(dir, 'host-files');
  const sourceIds = ['https://journey-first.example', 'https://journey-second.example'];
  const steps = sourceIds.map((sourceId, index) => ({
    method: 'source.import',
    params: { sourceId, bookSource: { bookSourceUrl: sourceId, bookSourceName: `Journey source ${index + 1}` } },
  }));
  const applyDispatches: JsonObject[] = [];
  const recoveryQueries: JsonObject[] = [];
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;

  const boot = async (dropFirstReply: boolean) => {
    const runtime = await createRealCoreCliRuntime({
      dataDirectory,
      filesDir,
      ErrorClass: ReaderCoreRequestError,
      beforeDispatch(method, params) {
        if (method === 'rules.mutation.apply') applyDispatches.push(params);
        if (!dropFirstReply && method === 'rules.mutation.query') recoveryQueries.push(params);
      },
      onResult(method, params, event) {
        if (method !== 'rules.mutation.apply') return;
        assert.equal(event.data['outcome'], 'applied');
        if (dropFirstReply && params['sequence'] === 1) throw new Error('process dropped ACK on step 0');
      },
    });
    cli = runtime;
    const port = {
      getUIAbilityContext: runtime.getUIAbilityContext,
      supportsCoreCapability: runtime.supportsCoreCapability,
      request: runtime.request,
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => port, candidate => candidate === port);
    return { runtime, owner: RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime) };
  };

  const listSourceIds = async (runtime: Awaited<ReturnType<typeof createRealCoreCliRuntime>>) => {
    const result = await runtime.request('source.list', { includeBookSource: false });
    return (result.data['sources'] as JsonObject[]).map(source => source['sourceId']).sort();
  };

  try {
    await Promise.all([mkdir(dataDirectory), mkdir(filesDir)]);
    const first = await boot(true);
    await assert.rejects(first.owner.runSourceImport(steps, 0, () => true, () => {}), /process dropped ACK on step 0/);
    assert.equal(applyDispatches.length, 1);
    const original = applyDispatches[0];
    assert.equal(original['sequence'], 1);
    assert.deepEqual(await listSourceIds(first.runtime), [sourceIds[0]]);
    assert.equal(existsSync(join(filesDir, 'reader-rules-journey-v1.json')), false);
    assert.equal(existsSync(join(filesDir, 'reader-rules-journey-steps-v1.json')), false);
    await seedLegacyJourney(filesDir, original, steps, 3);
    await first.runtime.close();

    const cold = await boot(false);
    const qualifiedSources: unknown[] = [];
    const recovered = await cold.owner.recoverOriginal(
      () => true,
      (_method, params, data) => {
        assert.equal(data['sourceId'], params['sourceId']);
        qualifiedSources.push(data['sourceId']);
      },
      true,
      'source-management',
    );
    assert.equal(recovered.confirmation, 'confirmed');
    assert.equal(recovered.blocked, false);
    assert.deepEqual(qualifiedSources, sourceIds);
    assert.deepEqual(recoveryQueries[0], { operationId: original['operationId'], expected: original });
    assert.deepEqual(applyDispatches.map(params => [params['sequence'], params['mutation']]), [[1, steps[0]], [2, steps[1]]]);
    assert.deepEqual(await listSourceIds(cold.runtime), sourceIds);
    assert.equal(readFileSync(join(filesDir, 'reader-rules-journey-v1.json'), 'utf8'), '');
    assert.equal(readFileSync(join(filesDir, 'reader-rules-journey-steps-v1.json'), 'utf8'), '');
  } finally {
    await cli?.close();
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

    // 3. Sequence-drift safety: when receipt is null and Core sequence >= original.sequence, recoverOriginal keeps record unknown instead of blindly marking undispatched.
    const staleOp = '12345678-1234-4234-8123-000000000099/5';
    await writeFile(join(dir, 'reader-rules-journey-v1.json'), JSON.stringify({
      version: 1,
      operationId: staleOp,
      sequence: 5,
      delta: { method: 'rule-sub.update.apply.v1', params: { planId: '44:old', sourceIds: ['r1'], targetKind: 'replaceRule' } },
    }));
    const bootDrift = makePort(6);
    const driftResolved = await bootDrift.gateway.recoverMutation(() => true, false);
    assert.equal(driftResolved.blocked, true);
    assert.equal(driftResolved.canRetryOriginal, false);
    assert.equal(driftResolved.confirmation, 'unknown');
    assert.equal(await bootDrift.gateway.hasPendingPersistedRecovery(), true);
    await rm(join(dir, 'reader-rules-journey-v1.json'), { force: true });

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
        async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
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
    assert.equal((await ownerJourney.pendingCookieCleanupOperationId()) !== undefined, false);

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
    assert.equal((await ownerLib1WithCookie.pendingCookieCleanupOperationId()) !== undefined, true);

    // H-4122-2: switching library quarantines stale journey AND cookie cleanup files instead of wedging lib-2.
    currentLibrary = { libraryId: 'lib-2', writerInstanceId: 'writer-2' };
    const ownerLib2 = makePort();
    assert.equal(await ownerLib2.hasPendingPersistedRecovery(), false);
    assert.equal((await ownerLib2.pendingCookieCleanupOperationId()) !== undefined, false);

    // H-4163-14 (#01): unconfirmed persistedCookieOnly (missing stage / stage:'dispatching')
    // encountering sequence drift with null receipt must quarantine and NEVER blindly wipe cookies.
    currentLibrary = { libraryId: 'lib-1', writerInstanceId: 'writer-1' };
    seq = 5;
    const opCookieUnconfirmed = '12345678-1234-4234-8123-000000000202/2';
    await writeFile(join(dir, 'reader-source-cookie-cleanup-v1.json'), JSON.stringify({
      operationId: opCookieUnconfirmed,
      sequence: 2,
      method: 'source.delete',
      stage: 'dispatching',
      sourceIds: ['src-del'],
      libraryId: 'lib-1',
      writerInstanceId: 'writer-1',
    }));
    const ownerCookieUnconfirmed = makePort();
    assert.equal((await ownerCookieUnconfirmed.pendingCookieCleanupOperationId()) !== undefined, true);
    const cleanedUnconfirmed: Array<{ method: string; params: JsonObject }> = [];
    const driftSnap = await ownerCookieUnconfirmed.recoverOriginal(
      () => true,
      () => {},
      true,
      'source-management',
      async (method, params) => {
        cleanedUnconfirmed.push({ method, params });
        return true;
      },
    );
    assert.equal(cleanedUnconfirmed.length, 0, 'unconfirmed record must never blindly wipe cookies on sequence drift');
    assert.equal(driftSnap.blocked, true);
    assert.equal(driftSnap.canRetryOriginal, false);
    assert.equal(driftSnap.confirmation, 'unknown');
    assert.ok(readFileSync(join(dir, 'reader-source-cookie-cleanup-v1.json'), 'utf8').includes(opCookieUnconfirmed));

    // Confirmed record (stage:'cleanup') retains cleanup right across subsequent Core sequence drift.
    const opCookieConfirmed = '12345678-1234-4234-8123-000000000203/2';
    await writeFile(join(dir, 'reader-source-cookie-cleanup-v1.json'), JSON.stringify({
      operationId: opCookieConfirmed,
      sequence: 2,
      method: 'source.delete',
      stage: 'cleanup',
      sourceIds: ['src-del-confirmed'],
      libraryId: 'lib-1',
      writerInstanceId: 'writer-1',
    }));
    const ownerCookieConfirmed = makePort();
    const inspectSnap = await ownerCookieConfirmed.recoverOriginal(
      () => true,
      () => {},
      false,
      'source-management',
      undefined,
      undefined,
      undefined,
      true,
    );
    assert.equal(inspectSnap.blocked, true);
    assert.equal(inspectSnap.writeStage, 'cleanup');
    assert.equal(inspectSnap.confirmation, 'confirmed');
    assert.equal(inspectSnap.canRetryOriginal, true);
    assert.ok(readFileSync(join(dir, 'reader-source-cookie-cleanup-v1.json'), 'utf8').includes(opCookieConfirmed));

    const cleanedConfirmed: Array<{ method: string; params: JsonObject }> = [];
    const ownerCookieRetry = makePort();
    const retrySnap = await ownerCookieRetry.recoverOriginal(
      () => true,
      () => {},
      true,
      'source-management',
      async (method, params) => {
        cleanedConfirmed.push({ method, params });
        return true;
      },
    );
    assert.equal(retrySnap.blocked, false);
    assert.equal(retrySnap.confirmation, 'confirmed');
    assert.equal(retrySnap.canRetryOriginal, false);
    assert.deepEqual(cleanedConfirmed, [{ method: 'source.delete', params: { sourceIds: ['src-del-confirmed'] } }]);
    assert.equal(readFileSync(join(dir, 'reader-source-cookie-cleanup-v1.json'), 'utf8'), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function seedLegacyJourney(dir: string, original: JsonObject, steps: JsonObject[], kind: number,
  identity: JsonObject = {}): Promise<void> {
  const journeyId = 'old-journey-id';
  await writeFile(join(dir, 'reader-rules-journey-v1.json'), JSON.stringify({
    version: 1, operationId: original['operationId'], sequence: original['sequence'], delta: original['mutation'],
    journeyId, journey: { kind, total: steps.length, cursor: 0, confirmed: 0, failed: 0, metadataConfirmed: false },
    ...identity,
  }));
  await writeFile(join(dir, 'reader-rules-journey-steps-v1.json'), JSON.stringify({
    version: 1, journeyId, steps, ...identity,
  }));
}

test('real Core proves the legacy cursor before the next rule transaction and after a failed cleanup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-legacy-rules-cursor-'));
  const filesDir = join(dir, 'files');
  const dataDirectory = join(dir, 'core');
  await Promise.all([mkdir(filesDir), mkdir(dataDirectory)]);
  const identity = { libraryId: 'old-library', writerInstanceId: 'old-writer' };
  let currentIdentity = identity;
  const sources = ['https://legacy-first.example', 'https://legacy-second.example'];
  const steps: JsonObject[] = sources.map((sourceId, index) => ({
    method: 'source.import',
    params: { sourceId, bookSource: { bookSourceUrl: sourceId, bookSourceName: `Legacy source ${index}` } },
  }));
  steps.push({ method: 'rule-sub.put', params: {
    id: 17, name: 'Old subscription', url: 'https://legacy.example/sub.json',
    type: 0, autoUpdate: false, customOrder: 0, update: 0,
  } });
  const original = { operationId: '12345678-1234-4234-8123-000000000302/1', sequence: 1, mutation: steps[0] };
  const writes: string[] = [];
  const applies: JsonObject[] = [];
  let failAdvance = true;
  let failClear: 'cursor' | 'steps' | undefined;
  let failUndispatched = true;
  let cli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError });
  (globalThis as Record<string, unknown>).__rulesFsHooks = {
    beforeAtomicWrite(target: string, payload: unknown) {
      if (typeof payload === 'string' && payload.length > 0) {
        writes.push(target);
        if (failAdvance && target.endsWith('reader-rules-journey-v1.json'))
          throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      }
      const failedFile = failClear === 'cursor' ? 'reader-rules-journey-v1.json' : 'reader-rules-journey-steps-v1.json';
      if (failClear !== undefined && target.endsWith(failedFile) && !payload)
        throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    },
  };
  const makeOwner = () => {
    const port = {
      getUIAbilityContext: cli.getUIAbilityContext,
      supportsCoreCapability: cli.supportsCoreCapability,
      readLibraryBackupIdentity: async () => currentIdentity,
      async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
        if (method !== 'rules.mutation.apply') return cli.request(method, params, reqOpts);
        if (failUndispatched) throw new Error('UNDISPATCHED_APPLY_FAIL');
        const event = await cli.request(method, params, reqOpts);
        assert.equal(event.data['outcome'], 'applied');
        applies.push(params);
        return event;
      },
    } as unknown as ReaderRuntimeRequestPort;
    registerRuntimeRequestPort(() => port, c => c === port);
    return RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
  };
  try {
    const cookiePath = join(filesDir, 'reader-source-cookie-cleanup-v1.json');
    const unscopedAnchor = JSON.stringify({
      operationId: '12345678-1234-4234-8123-000000000301/1', sequence: 1,
      method: 'source.delete', sourceIds: ['src-legacy'],
    });
    await writeFile(cookiePath, unscopedAnchor);
    assert.equal(await makeOwner().pendingCookieCleanupOperationId(), undefined);
    const quarantinedUnscoped = readdirSync(filesDir).filter((name) => name.startsWith('reader-source-cookie-cleanup-v1.json.corrupt-'));
    assert.ok(quarantinedUnscoped.length >= 1, 'unscoped cookie proof under verified runtime must be quarantined');
    assert.equal(readFileSync(join(filesDir, quarantinedUnscoped.at(-1)!), 'utf8'), unscopedAnchor);
    await rm(cookiePath, { force: true });

    const journal = join(filesDir, 'reader-rules-journey-v1.json');
    const stepsFile = join(filesDir, 'reader-rules-journey-steps-v1.json');
    await seedLegacyJourney(filesDir, original, steps, 0, identity);
    const saved = readFileSync(journal, 'utf8');
    const owner = makeOwner();
    const continueOld = (from: typeof owner) => from.recoverOriginal(() => true, () => {}, true);
    await assert.rejects(continueOld(owner), /UNDISPATCHED_APPLY_FAIL/);
    assert.equal((await cli.request('rules.mutation.query', {})).data['head'], null);
    assert.equal(await makeOwner().hasPendingPersistedRecovery(), true);
    assert.equal(readFileSync(journal, 'utf8'), saved);

    failUndispatched = false;
    const appliedFirst = await cli.request('rules.mutation.apply', original);
    assert.equal(appliedFirst.data['outcome'], 'applied');
    const retrying = makeOwner();
    await assert.rejects(continueOld(retrying), /atomic snapshot stream write failed|ENOSPC/);
    assert.deepEqual(applies, []);
    assert.equal(retrying.snapshot().operationId, original.operationId);
    assert.equal(retrying.snapshot().canRetryOriginal, true);
    assert.equal(JSON.parse(readFileSync(journal, 'utf8')).journey.cursor, 0);

    failAdvance = false;
    failClear = 'cursor';
    await assert.rejects(continueOld(retrying), /atomic snapshot stream write failed|ENOSPC/);
    assert.deepEqual(applies.map(envelope => envelope['mutation']), steps.slice(1));
    assert.equal(writes.every(path => path === journal), true);
    const checkpoint = JSON.parse(readFileSync(journal, 'utf8'));
    assert.equal(checkpoint.journey.total, 3);
    assert.equal(checkpoint.journey.cursor, 2);
    assert.equal(checkpoint.journey.steps, undefined);
    assert.equal(checkpoint.journeyId, 'old-journey-id');

    await cli.close();
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError });
    failClear = undefined;
    const cold = makeOwner();
    assert.equal(await cold.hasPendingPersistedRecovery(), true);
    const originalSteps = readFileSync(stepsFile, 'utf8');
    const resumed = await continueOld(cold);
    assert.equal(resumed.blocked, false);
    assert.equal(resumed.subscription?.metadataConfirmed, true);
    assert.equal(readFileSync(journal, 'utf8'), '');
    assert.equal(readFileSync(stepsFile, 'utf8'), '');

    await writeFile(journal, JSON.stringify(checkpoint));
    await writeFile(stepsFile, originalSteps);
    failClear = 'steps';
    await assert.rejects(continueOld(makeOwner()), /atomic snapshot stream write failed|ENOSPC/);
    assert.equal(readFileSync(journal, 'utf8'), '');
    assert.equal(readFileSync(stepsFile, 'utf8'), originalSteps);

    await cli.close();
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir, ErrorClass: ReaderCoreRequestError });
    failClear = undefined;
    assert.equal(await makeOwner().hasPendingPersistedRecovery(), false);
    assert.deepEqual(applies.map(envelope => envelope['mutation']), steps.slice(1));
    assert.equal(existsSync(stepsFile), false);
    const preservedSteps = (await readdir(filesDir)).find(file => file.startsWith('reader-rules-journey-steps-v1.json.corrupt-'));
    assert.ok(preservedSteps);
    assert.equal(readFileSync(join(filesDir, preservedSteps), 'utf8'), originalSteps);

    const sourceList = await cli.request('source.list', { includeBookSource: false });
    assert.deepEqual((sourceList.data['sources'] as JsonObject[]).map(source => source['sourceId']).sort(), sources);
    const subscriptions = await cli.request('rule-sub.list', {});
    const rows = subscriptions.data['subs'] as JsonObject[];
    assert.equal(rows.find(row => row['id'] === 17)?.['name'], 'Old subscription');

    await seedLegacyJourney(filesDir, original, steps, 0, identity);
    currentIdentity = { libraryId: 'new-library', writerInstanceId: 'new-writer' };
    assert.equal(await makeOwner().hasPendingPersistedRecovery(), false);
    assert.equal(existsSync(journal), false);
    assert.equal(existsSync(stepsFile), false);
  } finally {
    delete (globalThis as Record<string, unknown>).__rulesFsHooks;
    await cli.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('P1-G: confirmed rule saves close the editor even when an unrelated list fails reload, and support read-only retry', { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-rules-p1g-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let failListMethod: string | undefined;
  let applyCount = 0;
  let dictListCalls = 0;
  let dropNextApply = false;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dir,
    beforeDispatch(method) {
      if (method === 'rules.mutation.apply') applyCount += 1;
      if (method === 'dict-rule.list') dictListCalls += 1;
      if (failListMethod !== undefined && method === failListMethod) {
        throw new Error(`${method} transient failure`);
      }
    },
    async onResult(method) {
      if (method === 'rules.mutation.apply' && dropNextApply) {
        dropNextApply = false;
        throw new Error('dropped ACK after Core commit');
      }
    },
  });
  try {
    const port = { ...cli, __current: true };
    registerRuntimeRequestPort(() => port as unknown as ReaderRuntimeRequestPort, candidate => candidate === port);
    const presentation = new RulesManagementPresentation();
    const id = 'p1g-rules';
    presentation.open(port as never, id, () => true);
    while (presentation.snapshot.busy) await nextTurn();

    // 1. Save DictRule confirmed by Core while unrelated replace-rule.list fails reload.
    failListMethod = 'replace-rule.list';
    const dictErr = await presentation.saveDictRule({
      name: 'Dict P1G', urlRule: 'https://dict.example/{key}', showRule: '{{$.word}}', enabled: true, sortNumber: 1,
    }, id);
    assert.equal(dictErr, undefined, 'confirmed dict save must not return a failure to keep the editor open');
    assert.equal(applyCount, 1);
    assert.equal(presentation.snapshot.busy, false);
    assert.equal(presentation.snapshot.mutation?.blocked, false);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.match(projectRulesRecoveryNotice(presentation.snapshot).view.message, /已保存，列表刷新失败/);

    // Pure read-only retry reloads without dispatching another write.
    failListMethod = undefined;
    const callsBeforeRefresh = dictListCalls;
    await presentation.refreshLists(id, presentation.snapshot.readGeneration);
    assert.equal(applyCount, 1);
    assert.equal(dictListCalls > callsBeforeRefresh, true);
    assert.equal(presentation.snapshot.refreshFailed, false);
    assert.equal(presentation.snapshot.dictRules.some(r => r.name === 'Dict P1G'), true);

    // 2. Save ReplaceRule, TxtTocRule, and RuleSubscription confirmed while unrelated dict-rule.list fails reload.
    failListMethod = 'dict-rule.list';
    const replaceErr = await presentation.saveReplaceRule({
      name: 'Replace P1G', pattern: 'foo', replacement: 'bar', isRegex: false, isEnabled: true, order: 1,
    }, id);
    assert.equal(replaceErr, undefined);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.match(projectRulesRecoveryNotice(presentation.snapshot).view.message, /已保存，列表刷新失败/);

    const txtErr = await presentation.saveTxtTocRule({
      name: 'Txt P1G', rule: '^第.+章', example: '第一章', enable: true, serialNumber: 1,
    }, id);
    assert.equal(txtErr, undefined);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.match(projectRulesRecoveryNotice(presentation.snapshot).view.message, /已保存，列表刷新失败/);

    const subErr = await presentation.saveRuleSubscription({
      name: 'Sub P1G', url: 'https://sub.example/rules.json', type: 0, autoUpdate: true, customOrder: 1,
    }, id);
    assert.equal(subErr, undefined);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.match(projectRulesRecoveryNotice(presentation.snapshot).view.message, /已保存，列表刷新失败/);
    assert.equal(presentation.snapshot.subscriptions.some(s => s.name === 'Sub P1G'), true);

    // Recover lists before testing unconfirmed write.
    failListMethod = undefined;
    await presentation.refreshLists(id, presentation.snapshot.readGeneration);
    assert.equal(presentation.snapshot.replaceRules.some(r => r.name === 'Replace P1G'), true);
    assert.equal(presentation.snapshot.txtTocRules.some(r => r.name === 'Txt P1G'), true);

    // 3. Unconfirmed write (dropped ACK -> unknown/blocked) still returns an error so the editor keeps the draft.
    dropNextApply = true;
    const unconfirmedErr = await presentation.saveDictRule({
      name: 'Dict Unconfirmed', urlRule: 'https://dict.example/2', showRule: '', enabled: true, sortNumber: 2,
    }, id);
    assert.ok(unconfirmedErr && unconfirmedErr.length > 0);
    assert.equal(presentation.snapshot.mutation?.blocked, true);
    assert.equal(presentation.snapshot.refreshFailed, false);
  } finally {
    await cli.close();
  }
});

test('R1-C (real Core): confirmed deletes across all 4 categories remove stale rows immediately when own list fails reload, and unconfirmed deletes reconcile cleanly', { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-rules-r1c-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let failListMethod: string | undefined;
  let applyCount = 0;
  let dropNextApply = false;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: dir,
    beforeDispatch(method) {
      if (method === 'rules.mutation.apply') applyCount += 1;
      if (failListMethod !== undefined && method === failListMethod) {
        throw new Error(`${method} transient failure`);
      }
    },
    async onResult(method) {
      if (method === 'rules.mutation.apply' && dropNextApply) {
        dropNextApply = false;
        throw new Error('dropped ACK after Core delete');
      }
    },
  });
  try {
    const port = { ...cli, __current: true };
    registerRuntimeRequestPort(() => port as unknown as ReaderRuntimeRequestPort, candidate => candidate === port);
    const presentation = new RulesManagementPresentation();
    const id = 'r1c-real-core';
    presentation.open(port as never, id, () => true);
    while (presentation.snapshot.busy) await nextTurn();

    assert.equal(await presentation.saveReplaceRule({
      name: 'Replace Keep', pattern: 'a', replacement: 'b', isRegex: false, isEnabled: true, order: 1,
    }, id), undefined);
    assert.equal(await presentation.saveReplaceRule({
      name: 'Replace Remove', pattern: 'c', replacement: 'd', isRegex: false, isEnabled: true, order: 2,
    }, id), undefined);
    assert.equal(await presentation.saveTxtTocRule({
      name: 'Txt Keep', rule: '^ch', example: 'ch1', enable: true, serialNumber: 1,
    }, id), undefined);
    assert.equal(await presentation.saveTxtTocRule({
      name: 'Txt Remove', rule: '^sec', example: 'sec1', enable: true, serialNumber: 2,
    }, id), undefined);
    assert.equal(await presentation.saveDictRule({
      name: 'Dict Keep', urlRule: 'https://dict.example/1/{key}', showRule: '', enabled: true, sortNumber: 1,
    }, id), undefined);
    assert.equal(await presentation.saveDictRule({
      name: 'Dict Remove', urlRule: 'https://dict.example/2/{key}', showRule: '', enabled: true, sortNumber: 2,
    }, id), undefined);
    assert.equal(await presentation.saveRuleSubscription({
      name: 'Sub Keep', url: 'https://sub.example/1.json', type: 0, autoUpdate: true, customOrder: 1,
    }, id), undefined);
    assert.equal(await presentation.saveRuleSubscription({
      name: 'Sub Remove', url: 'https://sub.example/2.json', type: 2, autoUpdate: true, customOrder: 2,
    }, id), undefined);

    const replaceRemoveId = presentation.snapshot.replaceRules.find(r => r.name === 'Replace Remove')?.id;
    const txtRemoveId = presentation.snapshot.txtTocRules.find(r => r.name === 'Txt Remove')?.id;
    const subRemoveId = presentation.snapshot.subscriptions.find(s => s.name === 'Sub Remove')?.id;
    assert.ok(replaceRemoveId !== undefined && txtRemoveId !== undefined && subRemoveId !== undefined);

    failListMethod = 'replace-rule.list';
    presentation.deleteReplaceRule(replaceRemoveId, id);
    while (presentation.snapshot.busy) await nextTurn();
    assert.deepEqual(presentation.snapshot.replaceRules.map(r => r.name), ['Replace Keep']);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).actionLabel, '重新读取');

    failListMethod = 'txt-toc-rule.list';
    presentation.deleteTxtTocRule(txtRemoveId, id);
    while (presentation.snapshot.busy) await nextTurn();
    assert.deepEqual(presentation.snapshot.txtTocRules.map(r => r.name), ['Txt Keep']);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');

    failListMethod = 'dict-rule.list';
    presentation.deleteDictRule('Dict Remove', id);
    while (presentation.snapshot.busy) await nextTurn();
    assert.deepEqual(presentation.snapshot.dictRules.map(r => r.name), ['Dict Keep']);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');

    failListMethod = 'rule-sub.list';
    presentation.deleteRuleSubscription(subRemoveId, id);
    while (presentation.snapshot.busy) await nextTurn();
    assert.deepEqual(presentation.snapshot.subscriptions.map(s => s.name), ['Sub Keep']);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');

    const appliesBeforeRefresh = applyCount;
    failListMethod = undefined;
    await presentation.refreshLists(id, presentation.snapshot.readGeneration);
    assert.equal(applyCount, appliesBeforeRefresh);
    assert.equal(presentation.snapshot.refreshFailed, false);
    assert.deepEqual(presentation.snapshot.replaceRules.map(r => r.name), ['Replace Keep']);
    assert.deepEqual(presentation.snapshot.txtTocRules.map(r => r.name), ['Txt Keep']);
    assert.deepEqual(presentation.snapshot.dictRules.map(r => r.name), ['Dict Keep']);
    assert.deepEqual(presentation.snapshot.subscriptions.map(s => s.name), ['Sub Keep']);

    // Unconfirmed delete (dropped ACK) stays in snapshot behind blocked recovery, and reconcile removes it even if list reload fails.
    dropNextApply = true;
    presentation.deleteDictRule('Dict Keep', id);
    while (presentation.snapshot.busy) await nextTurn();
    assert.deepEqual(presentation.snapshot.dictRules.map(r => r.name), ['Dict Keep']);
    assert.equal(presentation.snapshot.mutation?.blocked, true);
    assert.equal(presentation.snapshot.mutation?.confirmation, 'unknown');
    assert.equal(presentation.snapshot.refreshFailed, false);
    const pendingNotice = projectRulesRecoveryNotice(presentation.snapshot);
    assert.equal(pendingNotice.refreshOnly, false);
    assert.equal(pendingNotice.tag, '规则待处理');
    assert.equal(pendingNotice.actionLabel, '核对与刷新');

    const appliesBeforeReconcile = applyCount;
    failListMethod = 'dict-rule.list';
    presentation.reconcile(id, false, pendingNotice.view.generation);
    while (presentation.snapshot.busy) await nextTurn();
    assert.equal(applyCount, appliesBeforeReconcile);
    assert.equal(presentation.snapshot.mutation?.blocked, false);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.deepEqual(presentation.snapshot.dictRules, []);

    failListMethod = undefined;
    await presentation.refreshLists(id, presentation.snapshot.readGeneration);
    assert.equal(presentation.snapshot.refreshFailed, false);
    assert.deepEqual(presentation.snapshot.dictRules, []);
  } finally {
    await cli.close();
  }
});

for (const withExport of [false, true]) {
  test(`recovered TXT edit survives a failed list read and toggle${withExport ? ' after read-only export' : ''} (real Core)`, { timeout: 15_000 }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'reader-rules-txt-recovery-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const writes: JsonObject[] = [];
    const verified: JsonObject[] = [];
    let failTxtList = false;
    let dropEditAck = false;
    const cli = await createRealCoreCliRuntime({
      dataDirectory: dir,
      beforeDispatch(method, params) {
        if (method === 'rules.mutation.apply') writes.push(params);
        if (method === 'txt-toc-rule.list' && failTxtList) {
          failTxtList = false;
          throw new Error('TXT list unavailable');
        }
      },
      onResult(method, params, event) {
        if (method === 'rules.mutation.query' && params['expected'] && event.data['receipt']) {
          verified.push(params['expected'] as JsonObject);
        }
        if (method === 'rules.mutation.apply' && dropEditAck) {
          dropEditAck = false;
          throw new Error('lost reply after Core committed the edit');
        }
      },
    });
    try {
      let exports = 0;
      const port = { ...cli, __current: true, jsonDocuments: {
        async saveRuleBundleJson(json: string) {
          assert.ok(json.includes('^Part'));
          exports += 1;
          return 'fixture';
        },
      } };
      registerRuntimeRequestPort(() => port as unknown as ReaderRuntimeRequestPort, candidate => candidate === port);
      const page = new RulesManagementPresentation();
      const id = 'txt-recovery';
      const stored = async () => (await cli.request('txt-toc-rule.list')).data['rules'];
      page.open(port as never, id, () => true);
      while (page.snapshot.busy) await nextTurn();

      // A confirmed create supplies its assigned ID even if its own list fails.
      const draft = { name: 'Chapters', rule: '^Chapter', example: 'Chapter 1', enable: true, serialNumber: 7 };
      failTxtList = true;
      assert.equal(await page.saveTxtTocRule(draft, id), undefined);
      const created = page.snapshot.txtTocRules[0];
      assert.ok(created && Number.isSafeInteger(created.id));
      assert.deepEqual(created, { ...draft, id: created.id });
      const notice = projectRulesRecoveryNotice(page.snapshot);
      assert.equal(notice.refreshOnly, true);
      await page.refreshLists(id, notice.view.generation);
      assert.equal(page.snapshot.refreshFailed, false);
      assert.deepEqual(page.snapshot.txtTocRules, [created]);
      assert.equal(writes.length, 1);
      assert.deepEqual(writes[0]['mutation'], { method: 'txt-toc-rule.create', params: draft });

      const edited = { ...created, name: 'Parts', rule: '^Part', example: 'Part 1', serialNumber: 8 };
      dropEditAck = true;
      assert.ok(await page.saveTxtTocRule(edited, id));
      assert.equal(page.snapshot.mutation?.blocked, true);
      assert.equal(page.snapshot.mutation?.confirmation, 'unknown');
      assert.deepEqual(await stored(), [edited]);
      assert.equal(writes.length, 2);
      assert.deepEqual(writes[1]['mutation'], { method: 'txt-toc-rule.update', params: edited });

      failTxtList = true;
      page.reconcile(id, false, projectRulesRecoveryNotice(page.snapshot).view.generation);
      while (page.snapshot.busy) await nextTurn();
      assert.deepEqual(verified, [writes[1]]);
      assert.equal(writes.length, 2);
      assert.equal(page.snapshot.mutation?.confirmation, 'confirmed');
      assert.equal(page.snapshot.mutation?.blocked, false);
      assert.equal(projectRulesRecoveryNotice(page.snapshot).refreshOnly, true);
      assert.equal(failTxtList, false);

      if (withExport) {
        page.exportBundle(id);
        while (page.snapshot.busy) await nextTurn();
        assert.equal(exports, 1);
      }
      // Use the visible row and the same public input port as the page's toggle.
      // A stale row may be withheld or refused until refresh. An accepted toggle must preserve the edit.
      const visible = page.snapshot.txtTocRules.find(row => row.id === edited.id);
      const actions = page.inputOperations(id);
      const toggled = { ...edited, enable: false };
      const accepted = visible !== undefined && actions !== undefined &&
        await actions.saveTxtTocRule({ ...visible, enable: !visible.enable }, id) === undefined;
      const expected = accepted ? toggled : edited;
      assert.deepEqual(await stored(), [expected],
        JSON.stringify({ visible, accepted, writes: writes.length, last: writes.at(-1)?.['mutation'] }));
      assert.equal(writes.length, accepted ? 3 : 2);

      const recovery = projectRulesRecoveryNotice(page.snapshot);
      if (!accepted) {
        assert.equal(page.snapshot.failed, true);
        assert.equal(recovery.refreshOnly, true);
        assert.equal(recovery.actionEnabled, true);
        assert.equal(recovery.actionLabel, '重新读取');
      }
      await page.refreshLists(id, recovery.view.generation);
      assert.equal(page.snapshot.refreshFailed, false);
      assert.deepEqual(page.snapshot.txtTocRules, [expected]);
      assert.equal(writes.length, accepted ? 3 : 2);
      if (!accepted) {
        const fresh = page.snapshot.txtTocRules[0];
        const active = page.inputOperations(id);
        assert.ok(active);
        assert.equal(await active.saveTxtTocRule({ ...fresh, enable: !fresh.enable }, id), undefined);
      }
      assert.equal(writes.length, 3);
      assert.deepEqual(await stored(), [toggled]);
    } finally {
      await cli.close();
    }
  });
}

test('#01: source.delete pre-dispatch persists dispatching proof, survives lost ACK + cleanup failure + drift, and cleans cookies once; rejection clears file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-issue01-cookie-'));
  try {
    const cookiePath = join(dir, 'reader-source-cookie-cleanup-v1.json');
    const fingerprint = 'b'.repeat(64);
    let seq = 0;
    let lastReceipt: JsonObject | null = null;
    let dropNextApplyAck = false;
    let rejectNextApply = false;
    let preApplyDisk: JsonObject | undefined;
    const makeOwner = () => {
      const port = {
        getUIAbilityContext: () => ({ filesDir: dir }),
        supportsCoreCapability: (cap: string): boolean =>
          cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
        async request(method: string, params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
          if (method === 'rules.mutation.query') {
            const head = seq === 0 ? null : { operationId: (lastReceipt?.['binding'] as JsonObject | undefined)?.['operationId'] ?? `other/${seq}`, sequence: seq, payloadFingerprint: fingerprint };
            const opId = params['operationId'] as string | undefined;
            const receiptBinding = lastReceipt?.['binding'] as JsonObject | undefined;
            const receipt = opId !== undefined && receiptBinding?.['operationId'] === opId ? lastReceipt : null;
            return { type: 'result', protocolVersion: 1, requestId: 1, data: { head, receipt } } as unknown as ReaderCoreResultEvent;
          }
          if (method === 'rules.mutation.apply') {
            preApplyDisk = JSON.parse(readFileSync(cookiePath, 'utf8')) as JsonObject;
            reqOpts?.onDispatch?.();
            if (rejectNextApply) {
              rejectNextApply = false;
              const rejected: JsonObject = {
                binding: { operationId: params['operationId'], sequence: params['sequence'], payloadFingerprint: fingerprint },
                method: 'source.delete',
                ackFingerprint: fingerprint,
                outcome: 'rejected',
                data: { error: { message: 'source locked' } },
              };
              seq = params['sequence'] as number;
              lastReceipt = rejected;
              return { type: 'result', protocolVersion: 1, requestId: 2, data: rejected } as unknown as ReaderCoreResultEvent;
            }
            seq = params['sequence'] as number;
            lastReceipt = {
              binding: { operationId: params['operationId'], sequence: seq, payloadFingerprint: fingerprint },
              method: 'source.delete',
              ackFingerprint: fingerprint,
              outcome: 'applied',
              data: { deleted: 1 },
            };
            if (dropNextApplyAck) {
              dropNextApplyAck = false;
              throw new Error('TRANSPORT_RESPONSE_LOST');
            }
            return { type: 'result', protocolVersion: 1, requestId: 2, data: lastReceipt } as unknown as ReaderCoreResultEvent;
          }
          throw new Error(`unexpected ${method}`);
        },
      } as unknown as ReaderRuntimeRequestPort;
      registerRuntimeRequestPort(() => port, (c) => c === port);
      return RulesMutationOwner.forRuntime(port as unknown as ReadingGatewayRuntime);
    };

    // Part A: rejected source.delete clears the pre-dispatching file before finishing.
    rejectNextApply = true;
    const ownerReject = makeOwner();
    await assert.rejects(
      () => ownerReject.run(
        '删除书源',
        () => true,
        async (request) => (await request('source.delete', { sourceIds: ['src-reject'] })).data,
        undefined,
        async () => { assert.fail('rejected delete must never clean cookies'); },
      ),
      /source locked/,
    );
    assert.equal(preApplyDisk?.['stage'], 'dispatching');
    assert.equal(readFileSync(cookiePath, 'utf8'), '', 'rejected source.delete must clear pre-dispatch file');

    // Part B: Core deletes -> ACK lost -> restart -> recover finds exact receipt -> first cleanup fails (upgrades to stage: cleanup)
    // -> Core sequence drifts -> restart again -> cleanup succeeds exactly once and clears file.
    preApplyDisk = undefined;
    dropNextApplyAck = true;
    const owner1 = makeOwner();
    await assert.rejects(
      () => owner1.run(
        '删除书源',
        () => true,
        async (request, confirmed) => {
          const ev = await request('source.delete', { sourceIds: ['src-lost-ack'] });
          confirmed();
          return ev.data;
        },
        undefined,
        async () => true,
      ),
      /TRANSPORT_RESPONSE_LOST/,
    );
    assert.equal(preApplyDisk?.['stage'], 'dispatching');
    const savedAfterLost = JSON.parse(readFileSync(cookiePath, 'utf8')) as JsonObject;
    assert.equal(savedAfterLost['stage'], 'dispatching');
    assert.deepEqual(savedAfterLost['sourceIds'], ['src-lost-ack']);

    // Simulate process restart and first recovery where cleanup fails.
    const owner2 = makeOwner();
    const cleaned: string[][] = [];
    const firstRecover = await owner2.recoverOriginal(
      () => true,
      () => {},
      true,
      'source-management',
      async (_method, params) => {
        cleaned.push(params['sourceIds'] as string[]);
        return false;
      },
    );
    assert.equal(firstRecover.confirmation, 'confirmed');
    assert.equal(firstRecover.writeStage, 'cleanup');
    assert.equal(firstRecover.blocked, true);
    const upgraded = JSON.parse(readFileSync(cookiePath, 'utf8')) as JsonObject;
    assert.equal(upgraded['stage'], 'cleanup', 'Core-confirmed cleanup failure must upgrade file to stage=cleanup');

    // Subsequent unrelated writes drift Core sequence forward and drop original receipt.
    seq = 10;
    lastReceipt = null;

    // Simulate second process restart: confirmed stage=cleanup still cleans cookies exactly once.
    const owner3 = makeOwner();
    const secondRecover = await owner3.recoverOriginal(
      () => true,
      () => {},
      true,
      'source-management',
      async (_method, params) => {
        cleaned.push(params['sourceIds'] as string[]);
        return true;
      },
    );
    assert.equal(secondRecover.confirmation, 'confirmed');
    assert.equal(secondRecover.blocked, false);
    assert.deepEqual(cleaned, [['src-lost-ack'], ['src-lost-ack']]);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
