import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { ReaderCoreRequestError, type JsonObject, type ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { registerRuntimeRequestPort, type ReaderRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';
import type { ManagedRuleSubscription, ReplaceRuleDraft, RuleSubscriptionDraft } from '../../entry/src/main/ets/common/RulesManagementContracts.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__rulesErrDomainFs' }),
    '@ohos.util': createStrictOhosUtilStub({ fixedUuid: '22345678-1234-4234-8123-123456789abc' }),
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
  },
  loadEts: true,
  stripEtsDecorators: true,
});
const {
  RulesManagementPresentation,
  projectRulesRecoveryNotice,
} = await import('../../entry/src/main/ets/features/settings/presentation/RulesManagementPresentation.ets');
hooks.deregister();

function okEvent(data: JsonObject): ReaderCoreResultEvent {
  return {
    type: 'result',
    protocolVersion: 1,
    requestId: 1,
    data,
  } as unknown as ReaderCoreResultEvent;
}

async function createRulesHarness(
  t: { after: (fn: () => Promise<void>) => void },
  options: { validateValid?: boolean; onApply?: () => never; subscriptionCapability?: boolean;
    documentText?: string; previewError?: ReaderCoreRequestError } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'reader-rules-err-domain-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls: string[] = [];
  const port = {
    __current: true,
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1' ||
      (cap === 'rules.mutation.subscription.v1' && options.subscriptionCapability === true),
    jsonDocuments: { loadOnlineJsonDocument: async () => ({ text: options.documentText ?? '[]' }) },
    async request(method: string, _params: JsonObject, reqOpts?: BookRequestOptions): Promise<ReaderCoreResultEvent> {
      calls.push(method);
      if (method === 'replace.validate') {
        reqOpts?.onDispatch?.();
        return okEvent({ valid: options.validateValid === true });
      }
      if (method === 'rules.mutation.query') {
        reqOpts?.onDispatch?.();
        return okEvent({ head: null, receipt: null });
      }
      if (method === 'rule-sub.update.preview.v1' && options.previewError !== undefined) {
        throw options.previewError;
      }
      if (method === 'rules.mutation.apply') {
        reqOpts?.onDispatch?.();
        if (options.onApply !== undefined) return options.onApply();
        throw new Error(`unexpected persistent apply: ${method}`);
      }
      if (
        method === 'replace-rule.list' ||
        method === 'txt-toc-rule.list' ||
        method === 'dict-rule.list' ||
        method === 'rule-sub.list'
      ) {
        reqOpts?.onDispatch?.();
        return okEvent({ rules: [], subs: [] });
      }
      throw new Error(`unexpected RPC method: ${method}`);
    },
  } as unknown as ReaderRuntimeRequestPort;
  registerRuntimeRequestPort(() => port, candidate => candidate === port);

  const presentation = new RulesManagementPresentation();
  presentation.open(port as never, 'rules-err-domain', () => true);
  while (presentation.snapshot.busy) await nextTurn();
  calls.length = 0;
  return { presentation, calls };
}

test('invalid subscription URL fails form validation without dispatching writes or raising recovery notice', async (t) => {
  const { presentation, calls } = await createRulesHarness(t);
  const ops = presentation.operations('rules-err-domain');
  assert.ok(ops);

  const draft: RuleSubscriptionDraft = {
    name: '无效地址订阅',
    url: 'abc',
    type: 0,
    autoUpdate: false,
    customOrder: 1,
  };
  const err = await ops.saveRuleSubscription(draft, 'rules-err-domain');
  assert.match(err ?? '', /HTTP/i);
  assert.deepEqual(calls.filter(method => method === 'rules.mutation.apply' || method === 'rule-sub.put'), []);
  assert.equal(presentation.snapshot.failed, false);
  assert.notEqual(presentation.snapshot.mutation?.blocked, true);
});

test('invalid replace regex runs replace.validate only and stays a form error instead of rules recovery', async (t) => {
  const { presentation, calls } = await createRulesHarness(t);
  const ops = presentation.operations('rules-err-domain');
  assert.ok(ops);

  const draft: ReplaceRuleDraft = {
    name: '非法正则',
    pattern: '([',
    replacement: 'x',
    isRegex: true,
    isEnabled: true,
    order: 1,
    timeoutMillisecond: 3000,
    scopeContent: true,
  };
  const err = await ops.saveReplaceRule(draft, 'rules-err-domain');
  assert.equal(err, '替换规则格式有误');
  assert.deepEqual(calls.filter(method => method === 'rules.mutation.apply' || method === 'replace.persist'), []);
  assert.equal(calls.includes('replace.validate'), true);
  assert.equal(presentation.snapshot.failed, false);
  assert.notEqual(presentation.snapshot.mutation?.blocked, true);
});

test('post-dispatch transport drop on valid write enters blocked rules recovery notice', async (t) => {
  const { presentation } = await createRulesHarness(t, {
    validateValid: true,
    onApply: () => {
      throw new Error('模拟传输超时');
    },
  });
  const ops = presentation.operations('rules-err-domain');
  assert.ok(ops);

  const draft: ReplaceRuleDraft = {
    name: '合法文本替换',
    pattern: 'abc',
    replacement: 'xyz',
    isRegex: false,
    isEnabled: true,
    order: 1,
    timeoutMillisecond: 3000,
    scopeContent: true,
  };
  const err = await ops.saveReplaceRule(draft, 'rules-err-domain');
  assert.ok(err && err.length > 0);
  assert.equal(presentation.snapshot.mutation?.blocked, true);
  assert.equal(presentation.snapshot.failed, true);
  const notice = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(notice.tag, '规则待处理');
  assert.equal(notice.actionLabel, '核对与刷新');
});


const subscription: ManagedRuleSubscription = {
  id: 42, update: 0, customOrder: 0, name: '订阅', url: 'https://example.invalid/rules.json',
  autoUpdate: false, type: 2,
};

test('unsupported subscription capability reports validation before preview or mutation RPC', async t => {
  const { presentation, calls } = await createRulesHarness(t);
  presentation.refreshRuleSubscription(subscription, 'rules-err-domain');
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.failed, false);
  assert.equal(presentation.snapshot.message, '当前版本不支持订阅差异更新');
  assert.deepEqual(calls, []);
});

for (const [documentText, expected] of [['{unclosed', '替换规则订阅包含无效 JSON'], ['null', '替换规则订阅必须包含 JSON 对象或数组']]) {
  test(`invalid subscription document "${documentText}" reports a local format error without a pending write`, async t => {
    const { presentation, calls } = await createRulesHarness(t, { subscriptionCapability: true, documentText });
    presentation.refreshRuleSubscription(subscription, 'rules-err-domain');
    while (presentation.snapshot.busy) await nextTurn();
    assert.equal(presentation.snapshot.failed, false);
    assert.equal(presentation.snapshot.message, expected);
    assert.deepEqual(calls, ['rules.mutation.query']);
  });
}

for (const [type, documentText, coreMessage] of [
  [0, '[{}]', 'subscription source has no stable bookSourceUrl'],
  [2, '{"replaceRules":"bad"}', 'replace-rule subscription rules must be an array'],
] as const) {
  test(`Core rejects the ${type === 0 ? 'book-source' : 'replace-rule'} document on the read-only preview`, async t => {
    const previewError = new ReaderCoreRequestError({
      type: 'error', protocolVersion: 1, requestId: 4,
      error: { code: 'INVALID_PARAMS', message: coreMessage, retryable: false },
    });
    const { presentation, calls } = await createRulesHarness(t, {
      subscriptionCapability: true, documentText, previewError,
    });
    presentation.refreshRuleSubscription({ ...subscription, type }, 'rules-err-domain');
    while (presentation.snapshot.busy) await nextTurn();
    assert.equal(presentation.snapshot.failed, false);
    assert.match(presentation.snapshot.message, /订阅.*核对/);
    assert.deepEqual(calls, ['rules.mutation.query', 'rule-sub.update.preview.v1']);
  });
}
