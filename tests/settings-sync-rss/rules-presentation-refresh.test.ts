import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type {
  DictRuleDraft,
  ManagedDictRule,
  ManagedReplaceRule,
  ManagedRuleSubscription,
  ManagedTxtTocRule,
  ReplaceRuleDraft,
  RuleSubscriptionDraft,
  TxtTocRuleDraft,
} from '../../entry/src/main/ets/common/RulesManagementContracts.ts';
import type { RulesMutationSnapshot } from '../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

interface GatewayHarness {
  failList?: string;
  holdList?: string;
  releaseList?: () => void;
  listWaiter?: () => void;
  holdPersist?: boolean;
  releasePersist?: () => void;
  persistWaiter?: () => void;
  dropNextApply: boolean;
  rejectNextDict: boolean;
  blocked: boolean;
  mutationMessage: string;
  mutationGeneration: number;
  applyCount: number;
  listCalls: string[];
  replaceRules: ManagedReplaceRule[];
  txtTocRules: ManagedTxtTocRule[];
  dictRules: ManagedDictRule[];
  subscriptions: ManagedRuleSubscription[];
}

const harness: GatewayHarness = {
  dropNextApply: false,
  rejectNextDict: false,
  blocked: false,
  mutationMessage: '',
  mutationGeneration: 0,
  applyCount: 0,
  listCalls: [],
  replaceRules: [],
  txtTocRules: [],
  dictRules: [],
  subscriptions: [],
};

(globalThis as Record<string, unknown>).__rulesRefreshHarness = harness;

const gatewayStub = `
export class RulesManagementGateway {
  constructor() { this.evidence = undefined; }
  observeWrites(evidence) { this.evidence = evidence; }
  mutationSnapshot() {
    const h = globalThis.__rulesRefreshHarness;
    return {
      generation: h.mutationGeneration,
      busy: false,
      confirmation: h.blocked ? 'unknown' : (h.mutationMessage ? 'undispatched' : 'confirmed'),
      label: '规则写入',
      method: h.blocked ? 'dict-rule.put' : '',
      message: h.blocked ? '上次规则写入尚未确认，请核对' : h.mutationMessage,
      blocked: h.blocked,
      canRetryOriginal: false,
      writeStage: 'core',
    };
  }
  async recoverMutation() { return this.mutationSnapshot(); }
  async maybeList(name, rows) {
    const h = globalThis.__rulesRefreshHarness;
    h.listCalls.push(name);
    if (h.holdList === name) {
      h.holdList = undefined;
      await new Promise((resolve) => {
        h.releaseList = resolve;
        h.listWaiter?.();
      });
    }
    if (h.failList === name) throw new Error(name + ' read failed');
    return rows.slice();
  }
  listReplaceRules() { return this.maybeList('replace-rule.list', globalThis.__rulesRefreshHarness.replaceRules); }
  listTxtTocRules() { return this.maybeList('txt-toc-rule.list', globalThis.__rulesRefreshHarness.txtTocRules); }
  listDictRules() { return this.maybeList('dict-rule.list', globalThis.__rulesRefreshHarness.dictRules); }
  listRuleSubscriptions() { return this.maybeList('rule-sub.list', globalThis.__rulesRefreshHarness.subscriptions); }
  async saveReplaceRule(draft) {
    const h = globalThis.__rulesRefreshHarness;
    if (h.holdPersist) {
      await new Promise((resolve) => {
        h.releasePersist = resolve;
        h.persistWaiter?.();
      });
    }
    h.applyCount += 1;
    const saved = {
      id: draft.id ?? h.applyCount,
      name: draft.name.trim(),
      pattern: draft.pattern,
      replacement: draft.replacement,
      scopeTitle: draft.scopeTitle ?? false,
      scopeSource: draft.scopeSource ?? false,
      scopeContent: draft.scopeContent ?? true,
      timeoutMillisecond: draft.timeoutMillisecond ?? 3000,
      isEnabled: draft.isEnabled,
      isRegex: draft.isRegex,
      order: draft.order,
    };
    h.replaceRules.push(saved);
    this.evidence?.confirmed?.();
    return saved;
  }
  async saveTxtTocRule(draft) {
    const h = globalThis.__rulesRefreshHarness;
    h.applyCount += 1;
    const saved = {
      id: draft.id ?? h.applyCount,
      name: draft.name.trim(),
      rule: draft.rule,
      example: draft.example,
      enable: draft.enable,
      serialNumber: draft.serialNumber,
    };
    h.txtTocRules.push(saved);
    this.evidence?.confirmed?.();
    return saved;
  }
  async saveDictRule(draft) {
    const h = globalThis.__rulesRefreshHarness;
    h.applyCount += 1;
    if (h.dropNextApply) {
      h.dropNextApply = false;
      h.blocked = true;
      h.mutationMessage = '上次规则写入尚未确认，请核对';
      h.mutationGeneration += 1;
      throw new Error('dropped ACK after Core commit');
    }
    if (h.rejectNextDict) {
      h.rejectNextDict = false;
      h.blocked = false;
      h.mutationMessage = 'Core 拒绝写入词典';
      h.mutationGeneration += 1;
      throw new Error(h.mutationMessage);
    }
    h.mutationMessage = '';
    const saved = {
      name: draft.name.trim(),
      urlRule: draft.urlRule,
      showRule: draft.showRule,
      enabled: draft.enabled,
      sortNumber: draft.sortNumber,
    };
    h.dictRules.push(saved);
    this.evidence?.confirmed?.();
  }
  async saveRuleSubscription(draft) {
    const h = globalThis.__rulesRefreshHarness;
    h.applyCount += 1;
    const saved = {
      id: draft.id ?? h.applyCount,
      name: draft.name.trim(),
      url: draft.url.trim(),
      type: draft.type,
      autoUpdate: draft.autoUpdate,
      customOrder: draft.customOrder,
      update: draft.update ?? 0,
    };
    h.subscriptions.push(saved);
    this.evidence?.confirmed?.();
    return saved;
  }
}
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '../application/RulesManagementGateway': gatewayStub,
    '../../../app/ReaderWriteEvidence': 'export class ReaderWriteEvidence { confirmed() {} }',
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
  },
  loadEts: true,
  stripEtsDecorators: true,
});
const { RulesManagementPresentation, projectRulesRecoveryNotice } =
  await import('../../entry/src/main/ets/features/settings/presentation/RulesManagementPresentation.ets');
hooks.deregister();

test('P1-G: RulesManagementPresentation separates confirmed own-list saves from reload failure, preserves busy recovery notice, and gates by readGeneration', async () => {
  harness.failList = undefined;
  harness.holdList = undefined;
  harness.holdPersist = false;
  harness.dropNextApply = false;
  harness.rejectNextDict = false;
  harness.blocked = false;
  harness.mutationMessage = '';
  harness.mutationGeneration = 0;
  harness.applyCount = 0;
  harness.listCalls.length = 0;
  harness.replaceRules.length = 0;
  harness.txtTocRules.length = 0;
  harness.dictRules.length = 0;
  harness.subscriptions.length = 0;

  const owner = { __current: true };
  const presentation = new RulesManagementPresentation();
  const id = 'p1g-t0-rules';
  presentation.open(owner as never, id, () => true);
  while (presentation.snapshot.busy) await nextTurn();

  // 1. Replace rule confirmed while its own replace-rule.list fails -> snapshot updates immediately & editor closes.
  harness.failList = 'replace-rule.list';
  assert.equal(await presentation.saveReplaceRule({
    name: 'Replace OwnFail', pattern: 'x', replacement: 'y', isRegex: false, isEnabled: false, order: 2,
  } as ReplaceRuleDraft, id), undefined);
  assert.equal(presentation.snapshot.replaceRules.some(r => r.name === 'Replace OwnFail' && r.isEnabled === false), true);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(presentation.snapshot.message, '已保存，列表刷新失败');
  const notice1 = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(notice1.refreshOnly, true);
  assert.equal(notice1.tag, '列表刷新失败');
  assert.equal(notice1.actionLabel, '重新读取');
  assert.equal(notice1.primaryBusy, false);

  // 2. Stale readGeneration is ignored without dispatching list reads.
  const gen1 = notice1.view.generation;
  const callsBeforeStale = harness.listCalls.length;
  await presentation.refreshLists(id, gen1 + 77);
  assert.equal(harness.listCalls.length, callsBeforeStale);

  // 3. During refreshLists retry, notice remains visible with primaryBusy=true; repeated failure advances readGeneration.
  harness.holdList = 'replace-rule.list';
  const listStarted = new Promise<void>((resolve) => { harness.listWaiter = resolve; });
  const retryPromise = presentation.refreshLists(id, gen1);
  await listStarted;
  assert.equal(presentation.snapshot.busy, true);
  assert.equal(presentation.snapshot.failed, true);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).primaryBusy, true);
  harness.releaseList?.();
  await retryPromise;
  assert.equal(presentation.snapshot.busy, false);
  assert.equal(presentation.snapshot.refreshFailed, true);
  const gen2 = projectRulesRecoveryNotice(presentation.snapshot).view.generation;
  assert.ok(gen2 > gen1);

  // 4. TxtToc, Dict, and Subscription confirmed saves while their own list fails -> all update snapshot & close editor.
  harness.failList = 'txt-toc-rule.list';
  assert.equal(await presentation.saveTxtTocRule({
    name: 'Txt OwnFail', rule: '^part', example: 'part1', enable: false, serialNumber: 2,
  } as TxtTocRuleDraft, id), undefined);
  assert.equal(presentation.snapshot.txtTocRules.some(r => r.name === 'Txt OwnFail' && r.enable === false), true);

  harness.failList = 'dict-rule.list';
  assert.equal(await presentation.saveDictRule({
    name: 'Dict OwnFail', urlRule: 'https://dict.example/{key}', showRule: '', enabled: true, sortNumber: 1,
  } as DictRuleDraft, id), undefined);
  assert.equal(presentation.snapshot.dictRules.some(r => r.name === 'Dict OwnFail'), true);

  harness.failList = 'rule-sub.list';
  assert.equal(await presentation.saveRuleSubscription({
    name: 'Sub OwnFail', url: 'https://sub.example/s.json', type: 0, autoUpdate: true, customOrder: 1,
  } as RuleSubscriptionDraft, id), undefined);
  assert.equal(presentation.snapshot.subscriptions.some(s => s.name === 'Sub OwnFail' && s.autoUpdate === true), true);

  // 5. Pure read-only retry recovers without dispatching any extra write.
  const appliesBeforeRefresh = harness.applyCount;
  harness.failList = undefined;
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  assert.equal(harness.applyCount, appliesBeforeRefresh);
  assert.equal(presentation.snapshot.refreshFailed, false);
  assert.equal(presentation.snapshot.failed, false);

  // 6. Unconfirmed write (dropped ACK) returns error string (editor keeps draft), enters blocked recovery, and blocks refreshLists.
  harness.dropNextApply = true;
  const unconfirmed = await presentation.saveDictRule({
    name: 'Dict Lost', urlRule: 'https://dict.example/lost', showRule: '', enabled: true, sortNumber: 3,
  } as DictRuleDraft, id);
  assert.ok(unconfirmed && unconfirmed.length > 0);
  const blockedMutation: RulesMutationSnapshot | undefined = presentation.snapshot.mutation;
  assert.equal(blockedMutation?.blocked, true);
  assert.equal(presentation.snapshot.refreshFailed, false);
  const blockedNotice = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(blockedNotice.refreshOnly, false);
  assert.equal(blockedNotice.tag, '规则待处理');
  assert.equal(blockedNotice.actionLabel, '核对与刷新');
  const callsBeforeBlockedRefresh = harness.listCalls.length;
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  assert.equal(harness.listCalls.length, callsBeforeBlockedRefresh);

  // 7. Unblocked non-refresh failure (e.g. validation error before Core mutation) retries cleanly via readGeneration.
  harness.blocked = false;
  harness.mutationMessage = '';
  const invalidErr = await presentation.saveRuleSubscription({
    name: 'Invalid RSS', url: 'https://rss.example/feed.xml', type: 1, autoUpdate: false, customOrder: 2,
  } as RuleSubscriptionDraft, id);
  assert.match(invalidErr ?? '', /暂未开放 RSS 订阅/);
  const nonRefreshNotice = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(nonRefreshNotice.refreshOnly, false);
  assert.equal(nonRefreshNotice.view.generation, presentation.snapshot.readGeneration);
  const callsBeforeNonRefreshReconcile = harness.listCalls.length;
  presentation.reconcile(id, false, nonRefreshNotice.view.generation);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(harness.listCalls.length > callsBeforeNonRefreshReconcile, true);
  assert.equal(presentation.snapshot.failed, false);
  assert.equal(presentation.snapshot.message, '');

  // 7b. Unblocked RulesMutationOwner rejection retaining state.message clears snapshot.message after reconcile recovery succeeds.
  harness.rejectNextDict = true;
  const rejectedErr = await presentation.saveDictRule({
    name: 'Dict Rejected', urlRule: 'https://dict.example/rejected', showRule: '', enabled: true, sortNumber: 4,
  } as DictRuleDraft, id);
  assert.equal(rejectedErr, 'Core 拒绝写入词典');
  const rejectedNotice = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(rejectedNotice.refreshOnly, false);
  assert.equal(rejectedNotice.view.generation, presentation.snapshot.readGeneration);
  presentation.reconcile(id, false, rejectedNotice.view.generation);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.failed, false);
  assert.equal(presentation.snapshot.message, '');

  // 8. Identity switch during async persist prevents saveRuleAndApply from mutating the newly opened snapshot.
  harness.holdPersist = true;
  const persistReady = new Promise<void>((resolve) => {
    harness.persistWaiter = resolve;
  });
  const countBeforeSwitch = presentation.snapshot.replaceRules.length;
  const inFlightSave = presentation.saveReplaceRule({
    name: 'Stale After Switch', pattern: 's', replacement: 't',
    scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 1000, isEnabled: true, isRegex: false, order: 9,
  } as ReplaceRuleDraft, id);
  await persistReady;
  const nextId = 'rules-reopened-identity';
  presentation.open(owner as never, nextId, () => true);
  harness.holdPersist = false;
  harness.releasePersist?.();
  const switchResult = await inFlightSave;
  assert.equal(switchResult, '页面已切换');
  assert.equal(presentation.snapshot.replaceRules.length, countBeforeSwitch);
  assert.equal(presentation.snapshot.replaceRules.some((row: ManagedReplaceRule) => row.name === 'Stale After Switch'), false);
});
