import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const rulesCalls: string[] = [];
const sourceCalls: string[] = [];
const loginCalls: Array<{ responseBody: string | undefined; values: Record<string, string> }> = [];
const clearReportCalls: string[][] = [];
const rememberedLogins: Array<{ sourceId: string; header?: Record<string, string> }> = [];

let currentSnapshot = {
  blocked: true,
  method: 'source.upsert',
  message: 'blocked',
  subscription: undefined as { kind: number } | undefined,
};
let phase1Request: Record<string, unknown> | undefined;

const shim = new Map([
  ['../../../app/ReaderRuntimeOwner', `export class ReaderRuntimeOwner {
    static isCurrent(owner) { return Boolean(owner?.__current); }
  }`],
  ['../../../app/diagnostics/ReaderUIVerificationProbe', `export const ReaderUIVerificationProbe = {
    enabled() { return false; }, emit() {},
  };`],
  ['../../settings/application/RulesManagementGateway', `export class RulesManagementGateway {
    constructor(owner) { this.owner = owner; }
    async hasPendingPersistedRecovery() { return globalThis.__sourceOrchTest.loadPersisted(); }
    mutationSnapshot() { return globalThis.__sourceOrchTest.snapshot(); }
    async captureSourceSubscription(sub) {
      globalThis.__sourceOrchTest.rulesCalls.push('capture:' + sub.id + ':' + sub.type);
      return { subscription: sub, rulesHead: null };
    }
    async previewReplaceRuleSubscription(id, document, expected) {
      globalThis.__sourceOrchTest.rulesCalls.push('previewReplace:' + id);
      return {
        subscriptionId: id,
        planId: id + ':plan',
        remoteDigest: 'a'.repeat(64),
        expiresAt: Date.now() + 60000,
        targetKind: 'replaceRule',
        changes: [{ sourceId: 'RuleA\\u001falpha', name: 'RuleA', kind: 'added' }],
      };
    }
    async applyReplaceRuleSubscription(_plan, sourceIds) {
      globalThis.__sourceOrchTest.rulesCalls.push('applyReplace:' + sourceIds.join(','));
      return sourceIds;
    }
    async recoverMutation(_current, retry) {
      globalThis.__sourceOrchTest.rulesCalls.push('recover:' + String(retry));
      globalThis.__sourceOrchTest.clearBlocked();
    }
    async listRuleSubscriptions() {
      globalThis.__sourceOrchTest.rulesCalls.push('listRuleSubscriptions');
      return [{ id: 'sub-1', name: 'Rule Sub', url: 'https://sub.example', type: 0 }];
    }
  }`],
  ['./SourceGateway', `export class SourceGateway {
    constructor(owner) { this.owner = owner; }
    originalMutationSnapshot() { return globalThis.__sourceOrchTest.snapshot(); }
    async loadSources() { return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false }]; }
    async loadSourceGroupCatalog() { return globalThis.__sourceOrchTest.nextCatalog?.() ?? { revision: 1, groups: [] }; }
    async recoverOriginalSource(_current, retry) {
      globalThis.__sourceOrchTest.sourceCalls.push('recover:' + String(retry));
      globalThis.__sourceOrchTest.clearBlocked();
    }
    async inspectLogin(sourceId) {
      return { sourceId, mode: 'form', fields: [{ name: 'user', type: 'text' }] };
    }
    async submitLogin(_sourceId, values, _action, responseBody) {
      globalThis.__sourceOrchTest.loginCalls.push({ values, responseBody });
      if (responseBody === undefined && globalThis.__sourceOrchTest.phase1Request() !== undefined) {
        return {
          sourceId: _sourceId, mode: 'form',
          request: globalThis.__sourceOrchTest.phase1Request(),
          updatedLoginHeader: { Cookie: 'stage=1' },
        };
      }
      return {
        sourceId: _sourceId, mode: 'form',
        updatedLoginHeader: { Cookie: 'stage=2' },
        updatedLoginInfo: { user: 'alice' },
      };
    }
    async clearSourceCheckReports(sourceIds) {
      globalThis.__sourceOrchTest.clearReportCalls.push(sourceIds);
      return { supported: true };
    }
  }`],
]);

let persistedRuleSnapshot: typeof currentSnapshot | undefined;
(globalThis as Record<string, unknown>).__sourceOrchTest = {
  snapshot: () => currentSnapshot,
  loadPersisted: () => {
    rulesCalls.push('hasPendingPersistedRecovery');
    if (persistedRuleSnapshot !== undefined) {
      currentSnapshot = persistedRuleSnapshot;
      persistedRuleSnapshot = undefined;
      return true;
    }
    return false;
  },
  clearBlocked: () => { currentSnapshot = { ...currentSnapshot, blocked: false, message: '' }; },
  rulesCalls,
  sourceCalls,
  loginCalls,
  clearReportCalls,
  phase1Request: () => phase1Request,
};

const hooks = registerStrictHarmonyHooks({
  specifiers: shim,
  loadEts: true,
});

const { SourceOrchestrator } =
  await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts'.replace(/\.ts$/, '.ets'));
hooks.deregister();

function createOwner() {
  return {
    __current: true,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    sourceHost: {
      rememberSourceLoginState: (sourceId: string, header?: Record<string, string>) => {
        rememberedLogins.push({ sourceId, header });
      },
      executeSourceLoginRequest: async () => ({ body: '{"token":"ok"}' }),
      async openSourceLogin() {},
    },
    jsonDocuments: {},
  };
}

test('SourceOrchestrator.loadOriginal routes rule subscriptions vs sources accurately', async () => {
  rulesCalls.length = 0;
  sourceCalls.length = 0;
  currentSnapshot = { blocked: true, method: 'rule-sub.save', message: 'pending rule', subscription: { kind: 0 } };
  const owner = createOwner();
  const orch = new SourceOrchestrator(owner as never);
  const snapshots: Array<{ subscriptions: unknown[]; statusKind: string }> = [];
  orch.attach('id-1', () => true, (snap) => { snapshots.push(snap); });

  await orch.loadOriginal('id-1', true);
  assert.deepEqual(rulesCalls, ['hasPendingPersistedRecovery', 'recover:false', 'listRuleSubscriptions', 'hasPendingPersistedRecovery', 'recover:true', 'listRuleSubscriptions']);
  assert.deepEqual(sourceCalls, []);
  assert.equal(snapshots.at(-1)?.subscriptions.length, 1);

  rulesCalls.length = 0;
  currentSnapshot = { blocked: true, method: 'source.upsert', message: 'pending source', subscription: undefined };
  await orch.loadOriginal('id-1', true);
  assert.deepEqual(sourceCalls, ['recover:true']);
  assert.deepEqual(rulesCalls, ['hasPendingPersistedRecovery']);
  orch.detach('id-1');
});

test('SourceOrchestrator.submitLogin forwards responseBody in phase-2 submit and clears reports', async () => {
  loginCalls.length = 0;
  clearReportCalls.length = 0;
  rememberedLogins.length = 0;
  currentSnapshot = { blocked: false, method: '', message: '', subscription: undefined };
  phase1Request = { url: 'https://src.example/login', method: 'POST' };
  const owner = createOwner();
  const orch = new SourceOrchestrator(owner as never);
  orch.attach('id-2', () => true, () => {});

  const form = await orch.login('id-2', { sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false } as never);
  assert.ok(form);
  const updated = orch.loginValue(form, 'user', 'alice');
  const outcome = await orch.submitLogin('id-2', updated);

  assert.equal(loginCalls.length, 2);
  assert.equal(loginCalls[0]?.responseBody, undefined);
  assert.equal(loginCalls[1]?.responseBody, '{"token":"ok"}');
  assert.deepEqual(clearReportCalls, [['src-1']]);
  assert.deepEqual(rememberedLogins.map((entry) => entry.header), [{ Cookie: 'stage=1' }, { Cookie: 'stage=2' }]);
  assert.deepEqual(outcome?.updatedLoginInfo, { user: 'alice' });
  orch.detach('id-2');
});

test('SourceOrchestrator routes type=2 replaceRule subscriptions through Core preview/apply and cold-start recovery', async () => {
  rulesCalls.length = 0;
  sourceCalls.length = 0;
  currentSnapshot = { blocked: false, method: '', message: '', subscription: undefined };
  phase1Request = undefined;
  const owner = createOwner();
  owner.jsonDocuments = {
    loadOnlineJsonDocument: async () => ({ text: '[{"id":1,"name":"RuleA","pattern":"alpha","replacement":"beta"}]' }),
  } as never;
  const orch = new SourceOrchestrator(owner as never);
  orch.attach('id-r72', () => true, () => {});
  const sub2 = { id: 44, name: 'ReplaceSub', url: 'https://example.test/r.json', type: 2 as const, autoUpdate: false, customOrder: 0, update: 1 };
  const review = await orch.previewSubscription('id-r72', sub2);
  assert.equal(review.changes.length, 1);
  assert.equal(review.plan?.targetKind, 'replaceRule');
  const applied = await orch.applySubscription('id-r72', review, ['RuleA\u001falpha']);
  assert.equal(applied, true);
  assert.equal(rulesCalls.includes('previewReplace:44'), true);
  assert.equal(rulesCalls.includes('applyReplace:RuleA\u001falpha'), true);

  rulesCalls.length = 0;
  sourceCalls.length = 0;
  currentSnapshot = { blocked: false, method: '', message: '', subscription: undefined };
  persistedRuleSnapshot = { blocked: true, method: 'rule-sub.update.apply.v1', message: 'pending sub', subscription: undefined };
  await orch.loadOriginal('id-r72', false);
  assert.equal(rulesCalls.includes('hasPendingPersistedRecovery'), true);
  assert.equal(rulesCalls.includes('recover:false'), true);
  assert.deepEqual(sourceCalls, []);
  orch.detach('id-r72');
});

test('H20: SourceOrchestrator.refreshCatalog accepts lower post-restore revision and drops out-of-order stale responses', async () => {
  const owner = createOwner();
  let catalogResult: { revision: number; groups: unknown[] } = { revision: 10, groups: [{ groupId: 1, groupName: 'G10', order: 1, show: true }] };
  (globalThis as Record<string, unknown>).__sourceOrchTest = {
    ...(globalThis as Record<string, unknown>).__sourceOrchTest as Record<string, unknown>,
    nextCatalog: () => catalogResult,
  };
  const orch = new SourceOrchestrator(owner as never);
  orch.attach('id-h20', () => true, () => {});
  await orch.refreshCatalog('id-h20');
  assert.equal(orch.current().catalog?.revision, 10);

  // Simulate post-restore lower revision (e.g. revision = 2 < 10): must still update!
  catalogResult = { revision: 2, groups: [{ groupId: 2, groupName: 'G2', order: 1, show: true }] };
  await orch.refreshCatalog('id-h20');
  assert.equal(orch.current().catalog?.revision, 2);
  assert.equal(orch.current().catalog?.groups[0]?.groupName, 'G2');

  // Out-of-order concurrent refresh: slower earlier call resolves after newer call -> ignored!
  let resolveSlow!: (v: unknown) => void;
  let resolveFast!: (v: unknown) => void;
  let callIndex = 0;
  (globalThis as Record<string, unknown>).__sourceOrchTest = {
    ...(globalThis as Record<string, unknown>).__sourceOrchTest as Record<string, unknown>,
    nextCatalog: () => new Promise(resolve => {
      callIndex += 1;
      if (callIndex === 1) resolveSlow = resolve;
      else resolveFast = resolve;
    }),
  };
  const pSlow = orch.refreshCatalog('id-h20');
  const pFast = orch.refreshCatalog('id-h20');
  resolveFast({ revision: 5, groups: [{ groupId: 5, groupName: 'Newer', order: 1, show: true }] });
  await pFast;
  resolveSlow({ revision: 99, groups: [{ groupId: 99, groupName: 'StaleSlow', order: 1, show: true }] });
  await pSlow;
  assert.equal(orch.current().catalog?.revision, 5);
  assert.equal(orch.current().catalog?.groups[0]?.groupName, 'Newer');
  orch.detach('id-h20');
});

test('M25: clearLibraryActivationCacheResets(owner) unregisters SourceOrchestrator cache reset callback', async () => {
  const { clearLibraryActivationCacheResets, flushRegisteredLibraryCaches } =
    await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
  const ownerA = createOwner();
  const ownerB = createOwner();
  (globalThis as Record<string, unknown>).__sourceOrchTest = {
    ...(globalThis as Record<string, unknown>).__sourceOrchTest as Record<string, unknown>,
    nextCatalog: () => ({ revision: 7, groups: [{ groupId: 7, groupName: 'G7', order: 1, show: true }] }),
  };
  const orchA = new SourceOrchestrator(ownerA as never);
  const orchB = new SourceOrchestrator(ownerB as never);
  orchA.attach('m25-a', () => true, () => {});
  orchB.attach('m25-b', () => true, () => {});
  await orchA.refreshCatalog('m25-a');
  await orchB.refreshCatalog('m25-b');
  assert.equal(orchA.current().catalog?.revision, 7);
  assert.equal(orchB.current().catalog?.revision, 7);

  clearLibraryActivationCacheResets(ownerA);
  flushRegisteredLibraryCaches();
  assert.equal(orchA.current().catalog?.revision, 7, 'cleared ownerA callback must not reset orchA snapshot');
  assert.equal(orchB.current().catalog, undefined, 'live ownerB callback resets orchB snapshot');
  orchA.detach('m25-a');
  orchB.detach('m25-b');
});
