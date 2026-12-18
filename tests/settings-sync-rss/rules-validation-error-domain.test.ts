import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import { registerRuntimeRequestPort, type ReaderRuntimeRequestPort } from '../../entry/src/main/ets/app/ReaderRuntimePort.ts';
import type { ReplaceRuleDraft, RuleSubscriptionDraft } from '../../entry/src/main/ets/common/RulesManagementContracts.ts';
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
  options: { validateValid?: boolean; onApply?: () => never } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'reader-rules-err-domain-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls: string[] = [];
  const port = {
    __current: true,
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: (cap: string) => cap === 'rules.mutation.exact.v1',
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
