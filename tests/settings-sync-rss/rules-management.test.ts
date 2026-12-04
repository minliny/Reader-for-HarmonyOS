import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import * as viewModel from '../../entry/src/main/ets/features/settings/presentation/RulesManagementViewModel.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { projectOperationFacts } from '../../entry/src/main/ets/app/ReaderOperationFacts.ts';
import { projectPersistedReceipt } from '../../entry/src/main/ets/app/ReaderPersistedReceiptProjection.ts';

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(
    raw.replace(/^import[^;]*;\s*/gm, '').replace(/^export\s+\{[\s\S]*?\}\s+from[^;]*;\s*/gm, ''),
  ).replace(/^export /gm, '');
};

function loadGatewayModule() {
  class StubRulesMutationOwner {
    private readonly owner: { request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> };
    constructor(owner: { request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> }) {
      this.owner = owner;
    }
    snapshot() {
      return { blocked: false, status: 'idle' };
    }
    async run(
      _label: string,
      _admission: () => boolean,
      work: (request: (m: string, p: Record<string, unknown>) => Promise<Record<string, unknown>>, confirmed: () => void) => Promise<unknown>,
    ) {
      return work((method, params) => this.owner.request(method, params), () => {});
    }
    static forRuntime(owner: { request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> }) {
      return new StubRulesMutationOwner(owner);
    }
  }
  class StubRuntimeOwner {
    static isCurrent() { return true; }
    static current() { return new StubRuntimeOwner(); }
  }
  return new Function(
    'RulesMutationOwner',
    'ReaderRuntimeOwner',
    stripped('common/RulesManagementContracts.ts') +
      '\n' +
      stripped('features/settings/application/RulesManagementGateway.ts') +
      '; return { RulesManagementGateway, parseRulesIntegerDraft, isReplaceRuleDraftChanged };',
  )(StubRulesMutationOwner, StubRuntimeOwner) as {
    RulesManagementGateway: new (owner: unknown) => {
      listReplaceRules(current?: () => boolean): Promise<Array<Record<string, unknown>>>;
      saveReplaceRule(draft: Record<string, unknown>): Promise<void>;
    };
    parseRulesIntegerDraft(raw: string): number | undefined;
    isReplaceRuleDraftChanged(existing: Record<string, unknown>, draft: Record<string, unknown>): boolean;
  };
}

function loadOrchestratorModule(opts: {
  rssEnabled?: boolean;
  gatewayInstance?: Record<string, unknown>;
} = {}) {
  const hilog = { warn() {}, info() {}, error() {}, debug() {} };
  class StubRuntimeOwner {
    supportsCoreCapability() { return true; }
    request() { return Promise.resolve({ data: {} }); }
    static isCurrent() { return true; }
    static current() { return new StubRuntimeOwner(); }
  }
  class StubRulesManagementGateway {
    constructor() {
      if (opts.gatewayInstance !== undefined) return opts.gatewayInstance;
    }
  }
  class StubSourceGateway {
    observeWrites() {}
  }
  class StubRssGateway {
    observeWrites() {}
  }
  return new Function(
    'hilog',
    'isReaderProductSurfaceEnabled',
    'ReaderRuntimeOwner',
    'ReaderWriteEvidence',
    'projectOperationFacts',
    'projectPersistedReceipt',
    'RssGateway',
    'SourceGateway',
    'RulesManagementGateway',
    stripped('features/settings/application/RulesManagementOrchestrator.ets') +
      '; return { RulesManagementOrchestrator };',
  )(
    hilog,
    () => opts.rssEnabled ?? false,
    StubRuntimeOwner,
    ReaderWriteEvidence,
    projectOperationFacts,
    projectPersistedReceipt,
    StubRssGateway,
    StubSourceGateway,
    StubRulesManagementGateway,
  ) as {
    RulesManagementOrchestrator: new (emit: (snap: Record<string, unknown>) => void, isCurrent: () => boolean, owner: unknown) => {
      attachPresentation(identity: string, emit: (snap: Record<string, unknown>) => void, current: () => boolean): boolean;
      detachPresentation(identity: string): void;
      open(identity?: string): void;
      saveReplaceRule(draft: Record<string, unknown>, identity?: string): void;
      refreshRuleSubscription(sub: Record<string, unknown>, identity?: string): void;
      applySubscriptionPreview(sourceIds: string[], identity?: string): void;
      dismissSubscriptionPreview(identity?: string): void;
      currentSnapshot(): Record<string, unknown>;
    };
  };
}

test('RulesManagementGateway preserves full replace rule fields and validates integer drafts', async () => {
  const { RulesManagementGateway, parseRulesIntegerDraft, isReplaceRuleDraftChanged } = loadGatewayModule();
  assert.equal(parseRulesIntegerDraft(' -12 '), -12);
  assert.equal(parseRulesIntegerDraft('3000'), 3000);
  assert.equal(parseRulesIntegerDraft('12.5'), undefined);
  assert.equal(parseRulesIntegerDraft('abc'), undefined);

  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const sampleRule = {
    id: 7,
    name: '去广告',
    group: '通用',
    pattern: 'ads+',
    replacement: '',
    scope: '起点',
    scopeTitle: true,
    scopeSource: true,
    scopeContent: false,
    excludeScope: '番外',
    isEnabled: true,
    isRegex: true,
    timeoutMillisecond: 1500,
    order: 2,
  };
  const owner = {
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === 'replace-rule.list') return { data: { rules: [sampleRule] } };
      if (method === 'replace.validate') return { data: { valid: true } };
      return { data: { operation: 'update', data: { rule: { ...sampleRule, ...(params['params'] as Record<string, unknown>) } } } };
    },
  };
  const gw = new RulesManagementGateway(owner);
  const rules = await gw.listReplaceRules();
  assert.equal(rules.length, 1);
  assert.deepEqual(rules[0], sampleRule);
  assert.equal(isReplaceRuleDraftChanged(sampleRule, { ...sampleRule }), false);
  assert.equal(isReplaceRuleDraftChanged(sampleRule, { ...sampleRule, scopeTitle: false }), true);

  await gw.saveReplaceRule(sampleRule);
  const putCall = calls.find(c => c.method === 'replace.persist');
  assert.ok(putCall !== undefined);
  const sent = putCall.params['params'] as Record<string, unknown>;
  assert.equal(sent['group'], '通用');
  assert.equal(sent['scope'], '起点');
  assert.equal(sent['scopeTitle'], true);
  assert.equal(sent['scopeSource'], true);
  assert.equal(sent['scopeContent'], false);
  assert.equal(sent['excludeScope'], '番外');
  assert.equal(sent['timeoutMillisecond'], 1500);
});

test('RulesManagementOrchestrator clears confirmed stale receipts on re-open and enforces L0 RSS guard and source subscription preview confirmation', async () => {
  const snapshots: Array<Record<string, unknown>> = [];
  const appliedCalls: Array<{ planId: string; sourceIds: string[] }> = [];
  let previewSeq = 0;

  const gatewayInstance = {
    mutationSnapshot: () => ({ blocked: false, confirmation: 'idle', status: 'idle', label: '', message: '' }),
    observeWrites() {},
    async listReplaceRules() { return []; },
    async listTxtTocRules() { return []; },
    async listDictRules() { return []; },
    async listRuleSubscriptions() {
      return [{ id: 1, name: '书源订阅', url: 'https://example.test/sources.json', type: 0, autoUpdate: false, customOrder: 1, update: 100 }];
    },
    async captureSourceSubscription() {
      return { subscription: { id: 1 }, rulesHead: null };
    },
    async loadOnlineJsonDocument() {
      return '[]';
    },
    async previewSourceSubscription(id: number) {
      previewSeq += 1;
      return {
        subscriptionId: id,
        planId: `${id}:plan-${previewSeq}`,
        remoteDigest: 'a'.repeat(64),
        expiresAt: Date.now() + 60_000,
        changes: [
          { sourceId: 's1', name: '书源一', kind: 'added' },
          { sourceId: 's2', name: '书源二', kind: 'conflict' },
        ],
      };
    },
    async applySourceSubscription(preview: { planId: string }, sourceIds: string[]) {
      appliedCalls.push({ planId: preview.planId, sourceIds });
      return sourceIds;
    },
    async saveRuleSubscription(draft: Record<string, unknown>) {
      return { ...draft, id: draft['id'] ?? 1, update: 200 };
    },
  };

  const { RulesManagementOrchestrator } = loadOrchestratorModule({ rssEnabled: false, gatewayInstance });
  const owner = {
    supportsCoreCapability: () => true,
    async loadOnlineJsonDocument() { return { text: '[]' }; },
  };
  const orch = new RulesManagementOrchestrator(snap => snapshots.push(snap), () => true, owner);

  assert.equal(orch.attachPresentation('id-1', snap => snapshots.push(snap), () => true), true);
  orch.open('id-1');
  await new Promise(r => setTimeout(r, 20));

  // Blocked RSS refresh under L0 (type === 1)
  orch.refreshRuleSubscription({ id: 9, name: 'RSS', url: 'https://example.test/rss', type: 1, autoUpdate: false, customOrder: 0, update: 0 }, 'id-1');
  await new Promise(r => setTimeout(r, 20));
  let latest = orch.currentSnapshot();
  assert.match(String((latest['feedback'] as Record<string, unknown>)?.['message'] ?? ''), /RSS/);

  // Book source subscription refresh stops at preview until explicit confirm
  orch.refreshRuleSubscription({ id: 1, name: '书源订阅', url: 'https://example.test/sources.json', type: 0, autoUpdate: false, customOrder: 1, update: 100 }, 'id-1');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(appliedCalls.length, 0);
  latest = orch.currentSnapshot();
  assert.ok(latest['subscriptionPreview'] !== undefined);

  // Confirm preview writes changes & clears preview
  orch.applySubscriptionPreview(['s1'], 'id-1');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(appliedCalls.length, 1);
  assert.deepEqual(appliedCalls[0], { planId: '1:plan-1', sourceIds: ['s1'] });
  latest = orch.currentSnapshot();
  assert.equal(latest['subscriptionPreview'], undefined);
  assert.ok(latest['receipt'] !== undefined);

  // Detach & re-open clears non-unknown stale receipt
  orch.detachPresentation('id-1');
  orch.attachPresentation('id-2', snap => snapshots.push(snap), () => true);
  latest = orch.currentSnapshot();
  assert.equal(latest['receipt'], undefined);
});

test('RulesManagementViewModel helpers filter rules, summarize preview diffs, and preserve all rule fields when toggling', () => {
  const rule = {
    id: 3, name: '章节净化', group: '小说', pattern: 'foo', replacement: 'bar', scope: '纵横',
    scopeTitle: true, scopeSource: false, scopeContent: true, excludeScope: '通知',
    isEnabled: true, isRegex: false, timeoutMillisecond: 5000, order: 4,
  };
  assert.equal(viewModel.filterReplaceRules([rule], '小说').length, 1);
  assert.equal(viewModel.filterReplaceRules([rule], '不存在').length, 0);

  const toggled = viewModel.buildToggleReplaceDraft(rule, false);
  assert.equal(toggled.isEnabled, false);
  assert.equal(toggled.group, '小说');
  assert.equal(toggled.scopeTitle, true);
  assert.equal(toggled.scopeSource, false);
  assert.equal(toggled.scopeContent, true);
  assert.equal(toggled.excludeScope, '通知');
  assert.equal(toggled.timeoutMillisecond, 5000);

  const summary = viewModel.summarizeSubscriptionPreview({
    subscriptionId: 1,
    planId: '1:p',
    remoteDigest: 'a'.repeat(64),
    expiresAt: Date.now() + 1000,
    changes: [
      { sourceId: 'a', name: 'A', kind: 'added' },
      { sourceId: 'u', name: 'U', kind: 'update' },
      { sourceId: 'c', name: 'C', kind: 'conflict' },
    ],
  });
  assert.equal(summary.added, 1);
  assert.equal(summary.update, 1);
  assert.equal(summary.conflict, 1);
  assert.deepEqual(summary.applicableIds, ['a', 'u']);
  assert.equal(viewModel.formatSubscriptionUpdateTime(0), '未拉取');

  const txt = { id: 1, name: '第X章', rule: '^第.+章', example: '第1章', serialNumber: 1, enable: true };
  assert.equal(viewModel.isTxtTocRuleDraftChanged(txt, { ...txt }), false);
  assert.equal(viewModel.isTxtTocRuleDraftChanged(txt, { ...txt, serialNumber: -2 }), true);

  const dict = { name: '百度', urlRule: 'https://example.com/{key}', showRule: '//div', sortNumber: 0, enabled: true };
  assert.equal(viewModel.isDictRuleDraftChanged(dict, { ...dict }), false);
  assert.equal(viewModel.isDictRuleDraftChanged(dict, { ...dict, sortNumber: -1 }), true);

  const sub = { id: 2, name: '书源', url: 'https://example.com/s.json', type: 0, autoUpdate: false, customOrder: 1, update: 0 };
  assert.equal(viewModel.isRuleSubscriptionDraftChanged(sub, { ...sub }), false);
  assert.equal(viewModel.isRuleSubscriptionDraftChanged(sub, { ...sub, customOrder: -3 }), true);
});

test('RulesManagementOrchestrator skips receipt on undispatched failure and reloads only the mutated category after initial read', async () => {
  const snapshots: Array<Record<string, unknown>> = [];
  const listCounts = { replace: 0, txt: 0, dict: 0, sub: 0 };
  let failValidation = false;

  const gatewayInstance = {
    mutationSnapshot: () => failValidation
      ? { blocked: false, confirmation: 'undispatched', status: 'failed', label: '保存替换规则', message: '匹配模式不能为空' }
      : { blocked: false, confirmation: 'idle', status: 'idle', label: '', message: '' },
    async recoverMutation() {
      return { blocked: false, confirmation: 'idle', status: 'idle', label: '', message: '' };
    },
    observeWrites() {},
    async listReplaceRules() { listCounts.replace += 1; return []; },
    async listTxtTocRules() { listCounts.txt += 1; return []; },
    async listDictRules() { listCounts.dict += 1; return []; },
    async listRuleSubscriptions() { listCounts.sub += 1; return []; },
    async saveReplaceRule() {
      if (failValidation) throw new Error('匹配模式不能为空');
    },
  };

  const { RulesManagementOrchestrator } = loadOrchestratorModule({ rssEnabled: false, gatewayInstance });
  const owner = { supportsCoreCapability: () => true, async loadOnlineJsonDocument() { return { text: '[]' }; } };
  const orch = new RulesManagementOrchestrator(snap => snapshots.push(snap), () => true, owner);

  assert.equal(orch.attachPresentation('id-1', snap => snapshots.push(snap), () => true), true);
  orch.open('id-1');
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(listCounts, { replace: 1, txt: 1, dict: 1, sub: 1 });

  // Pre-write undispatched validation failure records feedback without sticky recovery receipt or extra reads
  failValidation = true;
  orch.saveReplaceRule({
    name: '无效规则', group: '', pattern: '', replacement: '', scope: '',
    scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: '',
    isEnabled: true, isRegex: false, timeoutMillisecond: 3000, order: 0,
  }, 'id-1');
  await new Promise(r => setTimeout(r, 20));
  const latest = orch.currentSnapshot();
  assert.equal(latest['receipt'], undefined);
  assert.equal((latest['feedback'] as Record<string, unknown>)?.['kind'], 'error');
  assert.deepEqual(listCounts, { replace: 1, txt: 1, dict: 1, sub: 1 });

  // Single-category write after initial read reloads only replace rules
  failValidation = false;
  orch.saveReplaceRule({
    name: '规则', group: '', pattern: 'a', replacement: 'b', scope: '',
    scopeTitle: false, scopeSource: false, scopeContent: true, excludeScope: '',
    isEnabled: true, isRegex: false, timeoutMillisecond: 3000, order: 0,
  }, 'id-1');
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(listCounts, { replace: 2, txt: 1, dict: 1, sub: 1 });
});

test('RulesManagementPage watches embeddedWide to synchronize modal overlay chrome across layout transitions', () => {
  const pageSource = readFileSync(new URL('features/settings/ui/RulesManagementPage.ets', sourceRoot), 'utf8');
  assert.match(pageSource, /@Prop\s+@Watch\('syncOverlayChrome'\)\s+embeddedWide:\s*boolean\s*=\s*false;/);
});
