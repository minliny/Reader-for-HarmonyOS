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
  deleteCount: number;
  blocked: boolean;
  mutationMessage: string;
  mutationGeneration: number;
  mutationOperationId?: string;
  recoverConfirmed?: boolean;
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
  deleteCount: 0,
  listCalls: [],
  replaceRules: [],
  txtTocRules: [],
  dictRules: [],
  subscriptions: [],
};

(globalThis as Record<string, unknown>).__rulesRefreshHarness = harness;

const gatewayStub = `
export class RulesMutationError extends Error {
  constructor(message, writeUncertain, coreRejected = false) {
    super(message);
    this.writeUncertain = writeUncertain;
    this.coreRejected = coreRejected;
  }
}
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
      operationId: h.mutationOperationId,
      writeStage: 'core',
    };
  }
  async recoverMutation() {
    const h = globalThis.__rulesRefreshHarness;
    if (h.recoverConfirmed) {
      h.recoverConfirmed = false;
      h.blocked = false;
      h.mutationMessage = '';
      h.mutationGeneration += 1;
    }
    return this.mutationSnapshot();
  }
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
  async deleteWithGuard(remove) {
    const h = globalThis.__rulesRefreshHarness;
    if (h.holdPersist) {
      await new Promise((resolve) => {
        h.releasePersist = resolve;
        h.persistWaiter?.();
      });
    }
    h.applyCount += 1;
    h.deleteCount += 1;
    if (h.dropNextApply) {
      h.dropNextApply = false;
      h.blocked = true;
      h.mutationMessage = '上次规则写入尚未确认，请核对';
      h.mutationGeneration += 1;
      h.mutationOperationId = 'op-delete-' + h.mutationGeneration;
      remove(h);
      throw new Error('dropped ACK after Core delete');
    }
    h.mutationMessage = '';
    remove(h);
    this.evidence?.confirmed?.();
  }
  deleteReplaceRule(id) {
    return this.deleteWithGuard((h) => {
      h.replaceRules = h.replaceRules.filter((row) => row.id !== id);
    });
  }
  deleteTxtTocRule(id) {
    return this.deleteWithGuard((h) => {
      h.txtTocRules = h.txtTocRules.filter((row) => row.id !== id);
    });
  }
  deleteDictRule(name) {
    return this.deleteWithGuard((h) => {
      h.dictRules = h.dictRules.filter((row) => row.name !== name);
    });
  }
  deleteRuleSubscription(id) {
    return this.deleteWithGuard((h) => {
      h.subscriptions = h.subscriptions.filter((row) => row.id !== id);
    });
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
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已保存，列表刷新失败');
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

test('R1-C: RulesManagementPresentation immediately removes confirmed deletes across all 4 categories on list read failure and keeps reconcile only for unconfirmed deletes', async () => {
  harness.failList = undefined;
  harness.holdList = undefined;
  harness.holdPersist = false;
  harness.dropNextApply = false;
  harness.rejectNextDict = false;
  harness.blocked = false;
  harness.mutationMessage = '';
  harness.mutationGeneration = 0;
  harness.applyCount = 0;
  harness.deleteCount = 0;
  harness.listCalls.length = 0;
  harness.replaceRules = [
    {
      id: 11, name: 'Replace Keep', pattern: 'a', replacement: 'b',
      scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 3000, isEnabled: true, isRegex: false, order: 1,
    },
    {
      id: 12, name: 'Replace Delete', pattern: 'c', replacement: 'd',
      scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 3000, isEnabled: true, isRegex: false, order: 2,
    },
  ];
  harness.txtTocRules = [
    { id: 21, name: 'Txt Keep', rule: '^ch', example: 'ch1', enable: true, serialNumber: 1 },
    { id: 22, name: 'Txt Delete', rule: '^sec', example: 'sec1', enable: true, serialNumber: 2 },
  ];
  harness.dictRules = [
    { name: 'Dict Keep', urlRule: 'https://dict.example/1/{key}', showRule: '', enabled: true, sortNumber: 1 },
    { name: 'Dict Delete', urlRule: 'https://dict.example/2/{key}', showRule: '', enabled: true, sortNumber: 2 },
  ];
  harness.subscriptions = [
    { id: 31, name: 'Sub Keep', url: 'https://sub.example/1.json', type: 0, autoUpdate: true, customOrder: 1, update: 0 },
    { id: 32, name: 'Sub Delete', url: 'https://sub.example/2.json', type: 2, autoUpdate: true, customOrder: 2, update: 0 },
  ];

  const owner = { __current: true };
  const presentation = new RulesManagementPresentation();
  const id = 'r1c-delete-rules';
  presentation.open(owner as never, id, () => true);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.replaceRules.length, 2);
  assert.equal(presentation.snapshot.txtTocRules.length, 2);
  assert.equal(presentation.snapshot.dictRules.length, 2);
  assert.equal(presentation.snapshot.subscriptions.length, 2);

  // 1. ReplaceRule confirmed delete while replace-rule.list fails -> removed immediately, refreshOnly notice.
  harness.failList = 'replace-rule.list';
  presentation.deleteReplaceRule(12, id);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.replaceRules.length, 1);
  assert.deepEqual(presentation.snapshot.replaceRules.map(r => r.id), [11]);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(presentation.snapshot.failed, true);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');
  const replaceNotice = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(replaceNotice.refreshOnly, true);
  assert.equal(replaceNotice.tag, '列表刷新失败');
  assert.equal(replaceNotice.actionLabel, '重新读取');
  assert.equal(replaceNotice.secondaryActionLabel, '');

  // 2. TxtTocRule confirmed delete while txt-toc-rule.list fails -> removed immediately, refreshOnly notice.
  harness.failList = 'txt-toc-rule.list';
  presentation.deleteTxtTocRule(22, id);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.txtTocRules.length, 1);
  assert.deepEqual(presentation.snapshot.txtTocRules.map(r => r.id), [21]);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);

  // 3. DictRule confirmed delete while dict-rule.list fails -> removed immediately, refreshOnly notice.
  harness.failList = 'dict-rule.list';
  presentation.deleteDictRule('Dict Delete', id);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.dictRules.length, 1);
  assert.deepEqual(presentation.snapshot.dictRules.map(r => r.name), ['Dict Keep']);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);

  // 4. RuleSubscription confirmed delete while rule-sub.list fails -> removed immediately, refreshOnly notice.
  harness.failList = 'rule-sub.list';
  presentation.deleteRuleSubscription(32, id);
  while (presentation.snapshot.busy) await nextTurn();
  assert.equal(presentation.snapshot.subscriptions.length, 1);
  assert.deepEqual(presentation.snapshot.subscriptions.map(s => s.id), [31]);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);

  // 5. Pure read-only retry recovers without dispatching any write or delete.
  const appliesBeforeRefresh = harness.applyCount;
  const deletesBeforeRefresh = harness.deleteCount;
  harness.failList = undefined;
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  assert.equal(harness.applyCount, appliesBeforeRefresh);
  assert.equal(harness.deleteCount, deletesBeforeRefresh);
  assert.equal(presentation.snapshot.refreshFailed, false);
  assert.equal(presentation.snapshot.failed, false);

  // 6. Unconfirmed delete (unknown / dropped ACK) keeps row and uses reconcile path, NOT refreshOnly;
  //    once reconcile confirms it even while list read fails, the deleted row is removed immediately.
  harness.dropNextApply = true;
  presentation.deleteDictRule('Dict Keep', id);
  while (presentation.snapshot.busy) await nextTurn();
  assert.deepEqual(presentation.snapshot.dictRules.map(r => r.name), ['Dict Keep']);
  assert.equal(presentation.snapshot.mutation?.blocked, true);
  assert.equal(presentation.snapshot.mutation?.confirmation, 'unknown');
  assert.equal(presentation.snapshot.refreshFailed, false);
  const blockedNotice = projectRulesRecoveryNotice(presentation.snapshot);
  assert.equal(blockedNotice.refreshOnly, false);
  assert.equal(blockedNotice.tag, '规则待处理');
  assert.equal(blockedNotice.actionLabel, '核对与刷新');

  harness.recoverConfirmed = true;
  harness.failList = 'dict-rule.list';
  presentation.reconcile(id, false, blockedNotice.view.generation);
  while (presentation.snapshot.busy) await nextTurn();
  assert.deepEqual(presentation.snapshot.dictRules, []);
  assert.equal(presentation.snapshot.mutation?.blocked, false);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);
  harness.failList = undefined;
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  assert.equal(presentation.snapshot.refreshFailed, false);

  // 7. Identity switch during async delete does not mutate the newly opened snapshot.
  harness.blocked = false;
  harness.mutationMessage = '';
  harness.holdPersist = true;
  const deleteReady = new Promise<void>((resolve) => { harness.persistWaiter = resolve; });
  presentation.deleteReplaceRule(11, id);
  await deleteReady;
  const switchedId = 'r1c-reopened-identity';
  harness.replaceRules = [
    {
      id: 11, name: 'Reopened Same Id', pattern: 'x', replacement: 'y',
      scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 3000, isEnabled: true, isRegex: false, order: 1,
    },
  ];
  presentation.open({ __current: true } as never, switchedId, () => true);
  while (presentation.snapshot.busy) await nextTurn();
  harness.holdPersist = false;
  harness.releasePersist?.();
  await nextTurn();
  await nextTurn();
  assert.deepEqual(presentation.snapshot.replaceRules.map(r => r.id), [11]);
});

test('Audit A 2.2/2.3: RulesManagementPresentation.importBundle and applySubscriptionPreview enter confirmed pending-baseline state on Core ACK before reload, blocking duplicate submission until read-only refresh succeeds', async () => {
  harness.failList = undefined;
  harness.holdList = undefined;
  harness.holdPersist = false;
  harness.dropNextApply = false;
  harness.rejectNextDict = false;
  harness.blocked = false;
  harness.mutationMessage = '';
  harness.mutationGeneration = 0;
  harness.applyCount = 0;
  harness.deleteCount = 0;
  harness.listCalls.length = 0;
  harness.replaceRules = [
    {
      id: 1, name: 'Existing Replace', pattern: 'a', replacement: 'b',
      scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 3000, isEnabled: true, isRegex: false, order: 0,
    },
  ];
  harness.txtTocRules = [];
  harness.dictRules = [];
  harness.subscriptions = [
    { id: 10, name: 'Sub 1', url: 'https://sub.example/1.json', type: 2, autoUpdate: true, customOrder: 0, update: 0 },
  ];

  let bundleImports = 0;
  let subApplies = 0;
  const owner = {
    __current: true,
    jsonDocuments: {
      selectRuleBundleJson: async () => ({ fileName: 'bundle.json', text: '{"schemaVersion":1,"replaceRules":[{"name":"Imported"}]}' }),
      loadOnlineJsonDocument: async (url: string) => ({ fileName: 'sub.json', text: `{"url":"${url}"}` }),
    },
  };
  const presentation = new RulesManagementPresentation();
  const id = 'audit-a-2-2-rules';
  const waitUntil = async (predicate: () => boolean, label: string, maxTurns: number = 200): Promise<void> => {
    for (let turn = 0; turn < maxTurns; turn += 1) {
      if (predicate()) return;
      await nextTurn();
    }
    assert.fail(`Timed out after ${maxTurns} turns waiting for: ${label}`);
  };
  presentation.open(owner as never, id, () => true);
  await waitUntil(() => !presentation.snapshot.busy, 'initial open');

  const gateway = (presentation as unknown as { opening: { gateway: Record<string, unknown> } }).opening.gateway;
  gateway['importBundle'] = async () => {
    bundleImports += 1;
    harness.replaceRules.push({
      id: 2, name: 'Imported Replace', pattern: 'x', replacement: 'y',
      scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 3000, isEnabled: true, isRegex: false, order: 1,
    });
    return '已导入 1 条规则';
  };
  gateway['captureSourceSubscription'] = async () => ({});
  gateway['previewReplaceRuleSubscription'] = async (subId: number) => ({
    subscriptionId: subId,
    planId: `${subId}:plan-1`,
    remoteDigest: 'a'.repeat(64),
    expiresAt: Date.now() + 60000,
    targetKind: 'replaceRule' as const,
    changes: [{ sourceId: 'r-new', name: 'Sub Replace', kind: 'added' as const }],
  });
  gateway['applyReplaceRuleSubscription'] = async () => {
    subApplies += 1;
    harness.replaceRules.push({
      id: 3, name: 'Sub Replace', pattern: 'm', replacement: 'n',
      scopeTitle: false, scopeSource: false, scopeContent: true, timeoutMillisecond: 3000, isEnabled: true, isRegex: false, order: 2,
    });
    return ['r-new'];
  };

  // 1. importBundle succeeds on Core while replace-rule.list fails -> confirmed pending-baseline state, blocks duplicate importBundle.
  harness.failList = 'replace-rule.list';
  presentation.importBundle(undefined, id);
  await waitUntil(() => !presentation.snapshot.busy, 'importBundle with list failure');

  assert.equal(bundleImports, 1);
  assert.equal(presentation.snapshot.mutation?.blocked, false);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(presentation.snapshot.baselinePending, true);
  assert.match(projectRulesRecoveryNotice(presentation.snapshot).view.message, /已导入 1 条规则.*列表刷新失败/);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);
  assert.equal(presentation.snapshot.replaceRules.some(r => r.name === 'Existing Replace'), true);

  // If reconcile runs while baselinePending && refreshFailed and recoverMutation rejects, baselinePending & refreshFailed must stay true.
  const origRecoverMutation = gateway['recoverMutation'] as (() => Promise<void>) | undefined;
  gateway['recoverMutation'] = async () => {
    throw new Error('临时校验失败');
  };
  presentation.reconcile(id, false, presentation.snapshot.readGeneration);
  await waitUntil(() => !presentation.snapshot.busy, 'failed reconcile after importBundle');
  assert.equal(presentation.snapshot.refreshFailed, true, 'failed reconcile must preserve refreshFailed');
  assert.equal(presentation.snapshot.baselinePending, true, 'failed reconcile must preserve baselinePending');
  if (origRecoverMutation !== undefined) {
    gateway['recoverMutation'] = origRecoverMutation;
  } else {
    delete gateway['recoverMutation'];
  }

  // Duplicate importBundle submission must be blocked while baselinePending === true!
  presentation.importBundle(undefined, id);
  await waitUntil(() => !presentation.snapshot.busy, 'blocked duplicate importBundle');
  assert.equal(bundleImports, 1, 'duplicate importBundle must not re-dispatch while baseline is pending');

  // Read-only refreshLists resolves baselinePending and surfaces the imported rule without re-importing.
  harness.failList = undefined;
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  assert.equal(bundleImports, 1);
  assert.equal(presentation.snapshot.baselinePending, false);
  assert.equal(presentation.snapshot.refreshFailed, false);
  assert.equal(presentation.snapshot.replaceRules.some(r => r.name === 'Imported Replace'), true);

  // 2. applySubscriptionPreview succeeds on Core while replace-rule.list fails -> confirmed pending-baseline state, blocks duplicate apply.
  presentation.refreshRuleSubscription(harness.subscriptions[0], id);
  await waitUntil(() => !presentation.snapshot.busy, 'refreshRuleSubscription preview');
  assert.ok(presentation.snapshot.preview);

  harness.failList = 'replace-rule.list';
  presentation.applySubscriptionPreview(['r-new'], id);
  await waitUntil(() => !presentation.snapshot.busy, 'applySubscriptionPreview with list failure');

  assert.equal(subApplies, 1);
  assert.equal(presentation.snapshot.refreshFailed, true);
  assert.equal(presentation.snapshot.baselinePending, true);
  assert.match(projectRulesRecoveryNotice(presentation.snapshot).view.message, /已更新 1 项替换规则.*列表刷新失败/);
  assert.equal(projectRulesRecoveryNotice(presentation.snapshot).refreshOnly, true);

  // Duplicate mutation while baselinePending === true must be blocked.
  const saveErr = await presentation.saveReplaceRule({
    name: 'Blocked While Pending', pattern: 'p', replacement: 'q', isRegex: false, isEnabled: true, order: 5,
  } as ReplaceRuleDraft, id);
  assert.match(saveErr ?? '', /未完成/);

  // Read-only refreshLists recovers cleanly.
  harness.failList = undefined;
  await presentation.refreshLists(id, presentation.snapshot.readGeneration);
  assert.equal(subApplies, 1);
  assert.equal(presentation.snapshot.baselinePending, false);
  assert.equal(presentation.snapshot.refreshFailed, false);
  assert.equal(presentation.snapshot.replaceRules.some(r => r.name === 'Sub Replace'), true);
});
