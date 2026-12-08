import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { registerRuntimeRequestPort, type ReaderRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';

interface CoreWireFixture { commands: { method: string; params: JsonObject }[]; events: ReaderCoreResultEvent[]; }
// Captured through reader-cli with an isolated SQLite workspace. The transport
// below returns those original Runtime results unchanged, or drops the reply.
const wire = JSON.parse(readFileSync(new URL('./fixtures/rules-core-wire.json', import.meta.url), 'utf8')) as CoreWireFixture;
const original = wire.commands[1].params;
const delta = original['mutation'] as JsonObject;
const options = registerHooks({ resolve(specifier, context, next) {
  if (specifier === '@ohos.file.fs') return { url: 'data:text/javascript,' + encodeURIComponent(
    "import {readFile} from 'node:fs/promises';export default {async readText(p){try{return await readFile(p,'utf8')}catch(e){if(e.code==='ENOENT')e.code=13900002;throw e}}}"), shortCircuit:true };
  if (specifier === '../../../app/ReaderAtomicSnapshotFile') return { url: 'data:text/javascript,' + encodeURIComponent(
    "import {writeFile,rename} from 'node:fs/promises';export async function replaceReaderAtomicSnapshot(p,dir,text){await writeFile(p+'.staged',text); await rename(p+'.staged',p)}"), shortCircuit:true };
  if (specifier !== '@ohos.util') return next(specifier, context);
  return { url: 'data:text/javascript,export default {generateRandomUUID(){return "12345678-1234-4234-8123-123456789abc"}}', shortCircuit: true };
} });
const { RulesManagementGateway, RulesMutationOwner } = await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
options.deregister();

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
