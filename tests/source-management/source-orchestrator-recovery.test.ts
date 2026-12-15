import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as flushAsyncReads } from 'node:timers/promises';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const rulesCalls: string[] = [];
const sourceCalls: string[] = [];
const loginCalls: Array<{ responseBody: string | undefined; values: Record<string, string> }> = [];
const clearReportCalls: string[][] = [];
const rememberedLogins: Array<{ sourceId: string; header?: Record<string, string> }> = [];

const recoveryIds: Array<string | undefined> = [];
let currentSnapshot: {
  blocked: boolean;
  method: string;
  message: string;
  subscription?: { kind: number };
  operationId?: string;
  generation?: number;
  canRetryOriginal?: boolean;
  busy?: boolean;
} = {
  blocked: true,
  method: 'source.upsert',
  message: 'blocked',
  subscription: undefined,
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
    observeWrites() {}
    async saveRuleSubscription(draft, checkDuplicate) {
      if (checkDuplicate) await checkDuplicate();
      if (this.owner.saveRuleSubscription) return this.owner.saveRuleSubscription(draft);
      return { id: draft.id ?? 1, ...draft, update: draft.update ?? 0 };
    }
    async deleteRuleSubscription(id) {
      if (this.owner.deleteRuleSubscription) return this.owner.deleteRuleSubscription(id);
    }
    async previewSourceSubscription(id, document, expected) {
      if (this.owner.previewSourceSubscription) return this.owner.previewSourceSubscription(id, document, expected);
      return { subscriptionId: id, planId: id + ':plan', remoteDigest: 'a'.repeat(64), expiresAt: Date.now() + 60000, targetKind: 'bookSource', changes: [] };
    }
    async applySourceSubscription(plan, sourceIds) {
      if (this.owner.applySourceSubscription) return this.owner.applySourceSubscription(plan, sourceIds);
      return sourceIds;
    }
    async recoverMutation(current, retry, operationId) {
      if (!current()) throw new Error('retired');
      globalThis.__sourceOrchTest.recoveryIds.push(operationId);
      globalThis.__sourceOrchTest.rulesCalls.push('recover:' + String(retry));
      globalThis.__sourceOrchTest.clearBlocked();
    }
    async listRuleSubscriptions() {
      globalThis.__sourceOrchTest.rulesCalls.push('listRuleSubscriptions');
      if (this.owner.listRuleSubscriptions) return this.owner.listRuleSubscriptions();
      return [{ id: 'sub-1', name: 'Rule Sub', url: 'https://sub.example', type: 0 }];
    }
  }`],
  ['./SourceGateway', `export class SourceGateway {
    constructor(owner) { this.owner = owner; }
    originalMutationSnapshot() { return globalThis.__sourceOrchTest.snapshot(); }
    async loadSources() { if (this.owner.loadSources) return this.owner.loadSources(); return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false }]; }
    async loadSourceGroupCatalog() { return globalThis.__sourceOrchTest.nextCatalog?.() ?? { revision: 1, groups: [] }; }
    async updateSource(sourceId, params) { return this.owner.updateSource?.(sourceId, params); }
    async deleteSources(ids, current) { return this.owner.deleteSources(ids, current); }
    async recoverDeletedSourceCookies() {
      if (this.owner.recoverDeletedSourceCookies) await this.owner.recoverDeletedSourceCookies();
    }
    async recoverOriginalSource(current, retry, operationId) {
      if (this.owner.beforeAdmission) await this.owner.beforeAdmission();
      if (!current()) throw new Error('retired');
      globalThis.__sourceOrchTest.recoveryIds.push(operationId);
      if (this.owner.recoverOriginalSource) await this.owner.recoverOriginalSource();
      globalThis.__sourceOrchTest.sourceCalls.push('recover:' + String(retry));
      if (!this.owner.keepOriginalBlocked?.()) globalThis.__sourceOrchTest.clearBlocked();
    }
    async inspectLogin(sourceId) {
      if (this.owner.inspectLogin) return this.owner.inspectLogin(sourceId);
      return { sourceId, mode: 'form', fields: [{ name: 'user', type: 'text' }] };
    }
    async mutateSourceGroup(input, current) {
      if (this.owner.mutateSourceGroup) return this.owner.mutateSourceGroup(input, current);
      return { version: 1, revision: input.expectedRevision + 1, action: input.action, groupId: input.groupId ?? input.targetGroupId ?? 'g-new', affectedSourceIds: input.sourceIds ?? [] };
    }
    async importGroupedSources(items, revision, strategy, target, current) {
      if (this.owner.importGroupedSources) return this.owner.importGroupedSources(items, revision, strategy, target, current);
      return { revision: revision + 1, addedCount: items.length, updatedCount: 0, failedCount: 0, sourceIds: items.map(row => row.sourceId), results: [], failures: [] };
    }
    sameSubscriptionProvider(left, right) { return left === right; }
    prepareGroupedSourceDocument() { return { items: [], failures: [], filteredUnsupportedCount: 0 }; }
    async readSourceDefinition() { return undefined; }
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
    async checkSource(sourceId, current, keyword, mode, levels, timeoutMs, onStage) {
      if (this.owner.checkSource) return this.owner.checkSource(sourceId, current, keyword, mode, levels, timeoutMs, onStage);
      return { sourceId, traceId: 't-' + sourceId, available: true, durationMs: 5, logs: [], report: { verdict: 'pass', steps: [] } };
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
  recoveryIds,
  loginCalls,
  clearReportCalls,
  phase1Request: () => phase1Request,
};

const hooks = registerStrictHarmonyHooks({
  specifiers: shim,
});

const { SourceOrchestrator } =
  await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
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

  await flushAsyncReads();
  // The attach check settled the first record. A new explicit retry needs
  // a new pending record, not a second attempt against a settled operation.
  currentSnapshot = { ...currentSnapshot, blocked: true, canRetryOriginal: true, operationId: 'rule-1', generation: 12 };
  await orch.reload('id-1');
  await orch.loadOriginal('id-1', true, 'rule-1', 12, () => true);
  assert.equal(recoveryIds.at(-1), 'rule-1');
  assert.deepEqual(rulesCalls, ['hasPendingPersistedRecovery', 'recover:false', 'listRuleSubscriptions', 'hasPendingPersistedRecovery', 'recover:true', 'listRuleSubscriptions']);
  assert.deepEqual(sourceCalls, []);
  assert.equal(snapshots.at(-1)?.subscriptions.length, 1);

  rulesCalls.length = 0;
  currentSnapshot = { blocked: true, method: 'source.upsert', message: 'pending source', subscription: undefined,
    operationId: 'source-2', generation: 13, canRetryOriginal: true };
  await orch.reload('id-1');
  await orch.loadOriginal('id-1', true, 'source-2', 13, () => true);
  assert.equal(recoveryIds.at(-1), 'source-2');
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
  orch.detach('id-r72');
  orch.attach('id-r72-cold', () => true, () => {});
  await flushAsyncReads();
  assert.equal(rulesCalls.includes('hasPendingPersistedRecovery'), true);
  assert.equal(rulesCalls.includes('recover:false'), true);
  assert.deepEqual(sourceCalls, []);
  orch.detach('id-r72-cold');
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
  flushRegisteredLibraryCaches(undefined, ownerA);
  assert.equal(orchA.current().catalog?.revision, 7);
  assert.equal(orchB.current().catalog?.revision, 7);
  flushRegisteredLibraryCaches(undefined, ownerB);
  assert.equal(orchA.current().catalog?.revision, 7, 'cleared ownerA callback must not reset orchA snapshot');
  assert.equal(orchB.current().catalog, undefined, 'live ownerB callback resets orchB snapshot');
  orchA.detach('m25-a');
  orchB.detach('m25-b');
});

test('attach publishes recovered originals and catalog without replacing a parallel list error', { timeout: 2000 }, async () => {
  const read = Promise.withResolvers<never>();
  const started = Promise.withResolvers<void>();
  const recover = Promise.withResolvers<void>();
  const failed = Promise.withResolvers<void>();
  const published = Promise.withResolvers<void>();
  currentSnapshot = { ...currentSnapshot, blocked: true, method: 'source.upsert', message: 'recovering original' };
  let catalogRevision = 1;
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  fixture.nextCatalog = () => ({ revision: catalogRevision, groups: [] });
  const owner = { ...createOwner(), loadSources: () => read.promise,
    recoverOriginalSource: async () => { started.resolve(); await recover.promise; catalogRevision = 2; } };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('ordered', () => true, snapshot => {
    if (snapshot.statusKind === 'error') failed.resolve();
    if (snapshot.catalog?.revision === 2) published.resolve();
  });
  try {
    await started.promise;
    read.reject(new Error('source list unavailable'));
    await failed.promise;
    assert.equal(orchestrator.current().original?.blocked, true);
    assert.equal(orchestrator.current().recoveryWarning, false);
    recover.resolve();
    await published.promise;
    assert.equal(orchestrator.current().original?.blocked, false);
    assert.equal(orchestrator.current().statusKind, 'error');
    assert.match(orchestrator.current().statusMessage, /source list unavailable/);
  } finally {
    recover.resolve();
    orchestrator.detach('ordered');
    fixture.nextCatalog = previousCatalog;
  }
});

test('attach waits for prewarm cookie recovery and publishes the cleared original', { timeout: 3000 }, async () => {
  const cookieStarted = Promise.withResolvers<void>();
  const finishCleanup = Promise.withResolvers<void>();
  const listLoaded = Promise.withResolvers<void>();
  const unblocked = Promise.withResolvers<void>();
  currentSnapshot = { blocked: true, method: 'source.delete', message: 'cookie cleanup pending', subscription: undefined };
  let cleaning = false;
  let overlapping = false;
  const owner = { ...createOwner(),
    async recoverDeletedSourceCookies() {
      cleaning = true;
      cookieStarted.resolve();
      await finishCleanup.promise;
      currentSnapshot = { ...currentSnapshot, blocked: false, message: '' };
      cleaning = false;
    },
    async recoverOriginalSource() {
      if (cleaning) { overlapping = true; throw new Error('original mutation owner busy'); }
    },
  };
  const orchestrator = new SourceOrchestrator(owner as never);
  const warm = orchestrator.prewarm();
  try {
    await cookieStarted.promise;
    orchestrator.attach('open-during-prewarm', () => true, snapshot => {
      if (snapshot.sources.length > 0) listLoaded.resolve();
      if (snapshot.original?.blocked === false) unblocked.resolve();
    });
    await listLoaded.promise;
    assert.equal(orchestrator.current().original?.blocked, true);
    finishCleanup.resolve();
    await unblocked.promise;
    assert.equal(overlapping, false);
    assert.equal(orchestrator.current().statusKind, 'idle');
  } finally {
    finishCleanup.resolve();
    await warm;
    orchestrator.detach('open-during-prewarm');
  }
});

test('a successful reattach clears a recovery warning and keeps a newer list error', { timeout: 3000 }, async t => {
  for (const failList of [false, true]) {
    await t.test(failList ? 'list read fails' : 'list read succeeds', async () => {
      const warned = Promise.withResolvers<void>();
      const loaded = Promise.withResolvers<void>();
      const recovered = Promise.withResolvers<void>();
      const finishRecovery = Promise.withResolvers<void>();
      currentSnapshot = { blocked: true, method: 'source.delete', message: 'cookie cleanup pending', subscription: undefined };
      let reattached = false;
      const owner = { ...createOwner(),
        async loadSources() {
          if (reattached && failList) throw new Error('source list unavailable');
          return [{ sourceId: 'source', name: 'Source' }];
        },
        keepOriginalBlocked: () => !reattached,
        async recoverOriginalSource() { if (reattached) await finishRecovery.promise; },
      };
      const orchestrator = new SourceOrchestrator(owner as never);
      orchestrator.attach('before', () => true, snapshot => {
        if (snapshot.statusKind === 'warning') warned.resolve();
      });
      try {
        await warned.promise;
        reattached = true;
        orchestrator.attach('after', () => true, snapshot => {
          if (snapshot.statusKind === 'error' || (!failList && snapshot.revision > 1)) loaded.resolve();
          if (snapshot.original?.blocked === false) recovered.resolve();
        });
        await loaded.promise;
        finishRecovery.resolve();
        await recovered.promise;
        assert.equal(orchestrator.current().statusKind, failList ? 'error' : 'idle');
        assert.equal(orchestrator.current().statusMessage, failList ? 'source list unavailable' : '');
      } finally {
        finishRecovery.resolve();
        orchestrator.detach('after');
        orchestrator.detach('before');
      }
    });
  }
});

test('a successful empty list clears a transient list error and reveals any recovery warning', { timeout: 3000 }, async t => {
  for (const warning of [false, true]) {
    await t.test(warning ? 'recovery still pending' : 'no recovery warning', async () => {
      const listFailed = Promise.withResolvers<void>();
      const originalChecked = Promise.withResolvers<void>();
      let failRead = true;
      currentSnapshot = { blocked: warning, method: 'source.upsert', message: warning ? 'original needs recovery' : '', subscription: undefined };
      const owner = { ...createOwner(),
        keepOriginalBlocked: () => warning,
        async loadSources() {
          if (failRead) throw new Error('书源读取失败');
          return [];
        },
        async recoverOriginalSource() { originalChecked.resolve(); },
      };
      const orchestrator = new SourceOrchestrator(owner as never);
      orchestrator.attach('reload-empty', () => true, snapshot => {
        if (snapshot.statusKind === 'error') listFailed.resolve();
      });
      try {
        await Promise.all([listFailed.promise, originalChecked.promise]);
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(orchestrator.current().statusKind, 'error');
        failRead = false;
        await orchestrator.reload('reload-empty');
        assert.deepEqual(orchestrator.current().sources, []);
        assert.equal(orchestrator.current().statusKind, warning ? 'warning' : 'idle');
        assert.equal(orchestrator.current().statusMessage, warning ? 'original needs recovery' : '');
      } finally { orchestrator.detach('reload-empty'); }
    });
  }
});

test('a late catalog failure preserves the active original recovery warning after list success', { timeout: 3000 }, async () => {
  const lateCatalog = Promise.withResolvers<never>();
  const warned = Promise.withResolvers<void>();
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  let blocked = true;
  currentSnapshot = { blocked, method: 'source.upsert', message: 'original still needs recovery', subscription: undefined,
    operationId: 'catalog-write', generation: 10, canRetryOriginal: true };
  const owner = { ...createOwner(), keepOriginalBlocked: () => blocked };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('catalog-warning', () => true, snapshot => {
    if (snapshot.revision > 0 && snapshot.statusKind === 'warning') warned.resolve();
  });
  let refresh: Promise<void> | undefined;
  try {
    await warned.promise;
    fixture.nextCatalog = () => lateCatalog.promise;
    refresh = orchestrator.refreshCatalog('catalog-warning');
    lateCatalog.reject(new Error('catalog unavailable'));
    await refresh;
    assert.equal(orchestrator.current().statusKind, 'warning');
    assert.equal(orchestrator.current().statusMessage, 'original still needs recovery');
    fixture.nextCatalog = previous;
    blocked = false;
    assert.equal(orchestrator.current().recoveryWarning, true);
    await orchestrator.loadOriginal('catalog-warning', true, 'catalog-write', 10, () => true);
    assert.equal(orchestrator.current().recoveryWarning, false);
    assert.equal(orchestrator.current().original?.blocked, false);
    assert.equal(orchestrator.current().statusKind, 'idle');
  } finally {
    if (refresh !== undefined) await refresh;
    fixture.nextCatalog = previous;
    orchestrator.detach('catalog-warning');
  }
});

test('parallel attach failures keep the list error until an explicit mutation publishes its own failure', { timeout: 3000 }, async () => {
  const listFailed = Promise.withResolvers<void>();
  const finishRecovery = Promise.withResolvers<void>();
  const lateCatalog = Promise.withResolvers<never>();
  const recoveryEntered = Promise.withResolvers<void>();
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  fixture.nextCatalog = () => lateCatalog.promise;
  currentSnapshot = { blocked: false, method: 'source.upsert', message: '', subscription: undefined };
  const owner = { ...createOwner(),
    async loadSources() { throw new Error('source list offline'); },
    async recoverOriginalSource() {
      recoveryEntered.resolve();
      await finishRecovery.promise;
      throw new Error('attach recovery failed');
    },
    async updateSource() { throw new Error('user mutation failed'); },
  };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('r6-list', () => true, snapshot => {
    if (snapshot.statusMessage === 'source list offline') listFailed.resolve();
  });
  try {
    await Promise.all([listFailed.promise, recoveryEntered.promise]);
    lateCatalog.reject(new Error('late catalog failed'));
    finishRecovery.resolve();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(orchestrator.current().statusKind, 'error');
    assert.equal(orchestrator.current().statusMessage, 'source list offline');
    await orchestrator.setEnabled('r6-list', ['source-1'], false);
    assert.equal(orchestrator.current().statusKind, 'error');
    assert.equal(orchestrator.current().statusMessage, 'user mutation failed');
    await orchestrator.reload('r6-list');
    assert.equal(orchestrator.current().statusMessage, 'source list offline');
    orchestrator.showError('user import failed');
    assert.equal(orchestrator.current().statusMessage, 'user import failed');
  } finally {
    finishRecovery.resolve();
    fixture.nextCatalog = previous;
    orchestrator.detach('r6-list');
  }
});

test('an attach catalog failure cannot replace a newer setEnabled failure', { timeout: 3000 }, async () => {
  const catalog = Promise.withResolvers<never>();
  const catalogStarted = Promise.withResolvers<void>();
  const listLoaded = Promise.withResolvers<void>();
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  fixture.nextCatalog = () => { catalogStarted.resolve(); return catalog.promise; };
  currentSnapshot = { blocked: false, method: 'source.upsert', message: '', subscription: undefined };
  const owner = { ...createOwner(), async updateSource() { throw new Error('setEnabled failed'); } };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('late-catalog', () => true, snapshot => {
    if (snapshot.revision > 0) listLoaded.resolve();
  });
  try {
    await Promise.all([catalogStarted.promise, listLoaded.promise]);
    await orchestrator.setEnabled('late-catalog', ['src-1'], false);
    assert.equal(orchestrator.current().statusMessage, 'setEnabled failed');
    catalog.reject(new Error('attach catalog failed'));
    await flushAsyncReads();
    assert.equal(orchestrator.current().statusKind, 'error');
    assert.equal(orchestrator.current().statusMessage, 'setEnabled failed');
  } finally {
    orchestrator.detach('late-catalog');
    fixture.nextCatalog = previous;
  }
});

test('an attach source.list failure cannot replace a newer explicit error', { timeout: 3000 }, async () => {
  const list = Promise.withResolvers<never>();
  const listStarted = Promise.withResolvers<void>();
  currentSnapshot = { blocked: false, method: 'source.upsert', message: '', subscription: undefined };
  const owner = { ...createOwner(), loadSources: () => { listStarted.resolve(); return list.promise; } };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('late-list', () => true, () => {});
  try {
    await listStarted.promise;
    orchestrator.showError('explicit import failed');
    assert.equal(orchestrator.current().statusMessage, 'explicit import failed');
    list.reject(new Error('attach source.list failed'));
    await flushAsyncReads();
    assert.equal(orchestrator.current().statusKind, 'error');
    assert.equal(orchestrator.current().statusMessage, 'explicit import failed');
  } finally {
    orchestrator.detach('late-list');
  }
});

for (const outcome of ['catalog failure', 'catalog success', 'blocked recovery', 'recovery failure'] as const) {
  test(`attach ${outcome} preserves an explicit error published during recovery`, { timeout: 3000 }, async () => {
    const recoveryStarted = Promise.withResolvers<void>();
    const finishRecovery = Promise.withResolvers<void>();
    const refreshed = Promise.withResolvers<void>();
    const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
    const previous = fixture.nextCatalog;
    let catalogRevision = 1;
    currentSnapshot = { blocked: true, method: 'source.upsert', message: 'recovery pending', subscription: undefined };
    fixture.nextCatalog = () => {
      if (catalogRevision === 2) {
        refreshed.resolve();
        if (outcome === 'catalog failure') throw new Error('recovery catalog failed');
      }
      return { revision: catalogRevision, groups: [] };
    };
    const owner = { ...createOwner(), sourceManagementCatalogRevision: () => catalogRevision,
      keepOriginalBlocked: () => outcome === 'blocked recovery',
      async recoverOriginalSource() {
        recoveryStarted.resolve();
        await finishRecovery.promise;
        if (outcome === 'recovery failure') throw new Error('attach recovery failed');
        catalogRevision = 2;
      },
    };
    const orchestrator = new SourceOrchestrator(owner as never);
    orchestrator.attach('recovery-catalog', () => true, () => {});
    try {
      await recoveryStarted.promise;
      orchestrator.showError('explicit import failed during recovery');
      finishRecovery.resolve();
      const catalogOutcome = outcome === 'catalog success' || outcome === 'catalog failure';
      if (catalogOutcome) await refreshed.promise;
      await flushAsyncReads();
      assert.equal(orchestrator.current().original?.blocked, !catalogOutcome);
      assert.equal(orchestrator.current().catalog?.revision, outcome === 'catalog success' ? 2 : 1);
      assert.equal(orchestrator.current().statusKind, 'error');
      assert.equal(orchestrator.current().statusMessage, 'explicit import failed during recovery');
    } finally {
      finishRecovery.resolve();
      orchestrator.detach('recovery-catalog');
      fixture.nextCatalog = previous;
    }
  });
}

test('a recovery rule-sub.list failure cannot replace a newer explicit error', { timeout: 3000 }, async () => {
  const reading = Promise.withResolvers<void>();
  const subscriptions = Promise.withResolvers<never>();
  currentSnapshot = { blocked: true, method: 'rule-sub.save', message: 'recovering a rule subscription', subscription: { kind: 0 } };
  const owner = { ...createOwner(), listRuleSubscriptions: () => { reading.resolve(); return subscriptions.promise; } };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('late-subscriptions', () => true, () => {});
  try {
    await reading.promise;
    orchestrator.showError('explicit import failed');
    subscriptions.reject(new Error('recovery subscription read failed'));
    await flushAsyncReads();
    assert.equal(orchestrator.current().original?.blocked, false);
    assert.equal(orchestrator.current().statusKind, 'error');
    assert.equal(orchestrator.current().statusMessage, 'explicit import failed');
  } finally {
    orchestrator.detach('late-subscriptions');
  }
});

test('a passive subscription error leaves the parallel list read current and clears after reattach', { timeout: 3000 }, async () => {
  const sources = Promise.withResolvers<never>();
  const listStarted = Promise.withResolvers<void>();
  const subscriptionFailed = Promise.withResolvers<void>();
  const subscriptionsLoaded = Promise.withResolvers<void>();
  currentSnapshot = { blocked: true, method: 'rule-sub.save', message: 'recovering a rule subscription', subscription: { kind: 0 } };
  let reattached = false;
  const owner = { ...createOwner(),
    loadSources: () => {
      listStarted.resolve();
      return reattached ? Promise.resolve([]) : sources.promise;
    },
    async listRuleSubscriptions() {
      if (!reattached) throw new Error('automatic subscription read failed');
      return [{ id: 'recovered-rule', type: 0 }];
    },
  };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('subscription-failure', () => true, snapshot => {
    if (snapshot.statusMessage === 'automatic subscription read failed') subscriptionFailed.resolve();
  });
  try {
    await Promise.all([listStarted.promise, subscriptionFailed.promise]);
    assert.equal(orchestrator.current().statusKind, 'error');
    sources.reject(new Error('parallel source list failed'));
    await flushAsyncReads();
    assert.equal(orchestrator.current().statusMessage, 'parallel source list failed',
      'the automatic failure does not advance the explicit action revision');
    reattached = true;
    orchestrator.attach('subscription-success', () => true, snapshot => {
      if (snapshot.subscriptions.some(row => row.id === 'recovered-rule')) subscriptionsLoaded.resolve();
    });
    await subscriptionsLoaded.promise;
    assert.equal(orchestrator.current().statusKind, 'idle');
    assert.equal(orchestrator.current().statusMessage, '');
  } finally {
    orchestrator.detach('subscription-failure');
    orchestrator.detach('subscription-success');
  }
});

for (const independentError of ['none', 'source list', 'explicit'] as const) {
  test(`recovered catalog clears its attach warning with ${independentError} status`, { timeout: 3000 }, async () => {
    const catalogFailed = Promise.withResolvers<void>();
    const finishRecovery = Promise.withResolvers<void>();
    const recoveredCatalog = Promise.withResolvers<void>();
    const sources = Promise.withResolvers<never>();
    const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
    const previous = fixture.nextCatalog;
    let revision = 1;
    currentSnapshot = { blocked: true, method: 'source.upsert', message: 'recovery pending', subscription: undefined };
    fixture.nextCatalog = () => {
      if (revision === 1) throw new Error('initial catalog failed');
      return { revision, groups: [{ groupId: 2, groupName: 'Recovered' }] };
    };
    const owner = { ...createOwner(), sourceManagementCatalogRevision: () => revision,
      loadSources: () => independentError === 'source list' ? sources.promise : Promise.resolve([]),
      async recoverOriginalSource() { await finishRecovery.promise; revision = 2; },
    };
    const orchestrator = new SourceOrchestrator(owner as never);
    orchestrator.attach('recover-catalog-warning', () => true, snapshot => {
      if (snapshot.statusMessage === 'initial catalog failed') catalogFailed.resolve();
      if (snapshot.catalog?.revision === 2) recoveredCatalog.resolve();
    });
    try {
      await catalogFailed.promise;
      const statusMessage = independentError === 'none' ? '' : `${independentError} failed`;
      if (independentError === 'source list') {
        sources.reject(new Error(statusMessage));
        await flushAsyncReads();
      }
      if (independentError === 'explicit') orchestrator.showError(statusMessage);
      finishRecovery.resolve();
      await recoveredCatalog.promise;
      assert.equal(orchestrator.current().catalog?.groups[0]?.groupName, 'Recovered');
      assert.equal(orchestrator.current().original?.blocked, false);
      assert.equal(orchestrator.current().statusKind, independentError === 'none' ? 'idle' : 'error');
      assert.equal(orchestrator.current().statusMessage, statusMessage);
    } finally {
      finishRecovery.resolve();
      orchestrator.detach('recover-catalog-warning');
      fixture.nextCatalog = previous;
    }
  });
}

test('a scheduled list refresh cannot replace a newer explicit update failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  currentSnapshot = { blocked: false, method: 'source.update', message: '', subscription: undefined };
  let notify: () => void = () => assert.fail('source observer was not attached');
  let reads = 0;
  const owner = {
    ...createOwner(),
    observeSourceManagementChanges(callback: () => void) { notify = callback; return () => {}; },
    async loadSources() {
      if (++reads > 1) throw new Error('automatic list failed');
      return [];
    },
    async updateSource() { notify(); throw new Error('explicit update failed'); },
  };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('delayed-list', () => true, () => {});
  try {
    await orchestrator.setEnabled('delayed-list', ['src-1'], false);
    assert.equal(orchestrator.current().statusMessage, 'explicit update failed');
    t.mock.timers.tick(150);
    await flushAsyncReads();
    assert.equal(reads, 2);
    assert.equal(orchestrator.current().statusMessage, 'explicit update failed');
    await orchestrator.reload('delayed-list');
    assert.equal(orchestrator.current().statusMessage, 'automatic list failed');
  } finally { orchestrator.detach('delayed-list'); }
});

test('explicit original recovery binds both actions to the visible operation and rechecks permission', async () => {
  const record = { blocked: true, method: 'source.upsert', message: 'pending',
    operationId: 'source-retry', generation: 17, canRetryOriginal: true };
  currentSnapshot = record;
  const owner = { ...createOwner(), keepOriginalBlocked: () => true };
  const host = new SourceOrchestrator(owner as never);
  host.attach('visible', () => true, () => {});
  try {
    await flushAsyncReads();
    rulesCalls.length = sourceCalls.length = recoveryIds.length = 0;
    const retry = () => host.loadOriginal('visible', true, record.operationId, record.generation, () => true);
    await host.loadOriginal('visible', false, 'other', 17, () => true);
    await host.loadOriginal('visible', true, record.operationId, 16, () => true);
    await host.loadOriginal('visible', true, record.operationId, 17, () => false);
    // If an invalid click entered the lane, restoring eligibility before
    // the next microtask would wrongly admit it at execution time.
    for (const changes of [{ busy: true }, { blocked: false }, { canRetryOriginal: false }]) {
      currentSnapshot = { ...record, ...changes };
      const work = retry();
      currentSnapshot = record;
      await work;
    }
    assert.deepEqual(rulesCalls, []);
    assert.deepEqual(sourceCalls, []);
    currentSnapshot = { ...record, canRetryOriginal: false };
    await host.loadOriginal('visible', false, record.operationId, 17, () => true);
    assert.deepEqual(sourceCalls, ['recover:false']);
    assert.deepEqual(recoveryIds, [record.operationId]);
    assert.equal(host.current().original?.blocked, true);
  } finally { host.detach('visible'); }
});

test('a queued original cannot follow a new operation, generation or covering surface', async () => {
  const record = { blocked: true, method: 'source.upsert', message: 'pending',
    operationId: 'source-before', generation: 22, canRetryOriginal: true };
  currentSnapshot = record;
  const owner = { ...createOwner(), keepOriginalBlocked: () => true };
  const host = new SourceOrchestrator(owner as never);
  host.attach('queued', () => true, () => {});
  try {
    await flushAsyncReads();
    rulesCalls.length = sourceCalls.length = 0;
    let visible = true;
    const retry = () => host.loadOriginal('queued', true, record.operationId, 22, () => visible);
    for (const changes of [{ operationId: 'source-after' }, { generation: 23 }, { canRetryOriginal: false }]) {
      const work = retry();
      currentSnapshot = { ...record, ...changes };
      await work;
      currentSnapshot = record;
    }
    const covered = retry();
    visible = false;
    await covered;
    assert.deepEqual(rulesCalls, []);
    assert.deepEqual(sourceCalls, []);
    visible = true;
    persistedRuleSnapshot = { ...record, method: 'rule-sub.save', operationId: 'persisted' };
    await retry();
    assert.deepEqual(rulesCalls, ['hasPendingPersistedRecovery']);
    assert.deepEqual(sourceCalls, []);
  } finally { host.detach('queued'); }
});

test('recovery checks the original at gateway admission and does not retarget an old lease', async () => {
  const record = { blocked: true, method: 'source.upsert', message: 'pending',
    operationId: 'source-current', generation: 15, canRetryOriginal: true };
  currentSnapshot = record;
  let replace = false;
  const owner = { ...createOwner(), keepOriginalBlocked: () => true,
    beforeAdmission: () => { if (replace) currentSnapshot = { ...record, generation: 16 }; } };
  const host = new SourceOrchestrator(owner as never);
  host.attach('lease', () => true, () => {});
  try {
    await flushAsyncReads();
    recoveryIds.length = sourceCalls.length = 0;
    replace = true;
    await host.loadOriginal('lease', true, record.operationId, 15, () => true);
    assert.deepEqual(sourceCalls, []);
    replace = false;
    const queued = host.loadOriginal('lease', true, record.operationId, 16, () => true);
    host.detach('lease');
    host.attach('lease', () => true, () => {});
    await queued;
    await flushAsyncReads();
    assert.deepEqual(sourceCalls, ['recover:false']);
    assert.deepEqual(recoveryIds, [undefined]);
  } finally { host.detach('lease'); }
});

test('source removal is rejected when the list or group changes before dispatch and accepted once on reconfirmation', async () => {
  const deleted: string[][] = [];
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  let revision = 2;
  fixture.nextCatalog = () => ({ revision, groups: [], memberships: [] });
  currentSnapshot = { blocked: false, method: '', message: '' };
  const owner = { ...createOwner(), deleteSources(ids: string[], current: () => boolean) {
    assert.equal(current(), true);
    deleted.push(ids);
    return { deletedCount: ids.length, cookieCleanupFailures: 0 };
  } };
  const host = new SourceOrchestrator(owner as never);
  host.attach('remove', () => true, () => {});
  try {
    await flushAsyncReads();
    const request = () => ({ revision: host.current().revision, catalogRevision: host.current().catalog?.revision,
      group: 'ungrouped', batch: true, ids: ['src-1'] });
    const staleList = request();
    await host.reload('remove');
    await host.deleteSources('remove', staleList);
    assert.equal(host.current().statusKind, 'error');
    const staleGroup = request();
    revision++;
    await host.refreshCatalog('remove');
    await host.deleteSources('remove', staleGroup);
    assert.match(host.current().statusMessage, /书源或分组已变化/);
    assert.deepEqual(deleted, []);
    await host.deleteSources('remove', request());
    assert.deepEqual(deleted, [['src-1']]);
    assert.equal(host.current().statusKind, 'success');
  } finally {
    host.detach('remove');
    fixture.nextCatalog = previous;
  }
});

test('setEnabled returns exact updatedIds, stops on mid-batch failure, and honors suppressSuccessStatus', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failOnSecond = true;
  const updated: string[] = [];
  const owner = {
    ...createOwner(),
    async updateSource(sourceId: string) {
      if (failOnSecond && sourceId === 'src-2') {
        currentSnapshot = { blocked: true, method: 'source.update', message: 'pending core receipt' };
        throw new Error('update failed on src-2');
      }
      updated.push(sourceId);
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('batch-toggle', () => true, () => {});
  try {
    await flushAsyncReads();

    const partial = await host.setEnabled('batch-toggle', ['src-1', 'src-2', 'src-3'], false, true);
    assert.deepEqual(partial.updatedIds, ['src-1']);
    assert.equal(partial.failedCount, 2);
    assert.equal(partial.blocked, true);
    assert.equal(partial.errorMessage, 'update failed on src-2');
    assert.deepEqual(updated, ['src-1']);
    assert.equal(host.current().statusKind, 'warning');

    failOnSecond = false;
    currentSnapshot = { blocked: false, method: '', message: '' };
    updated.length = 0;
    const quiet = await host.setEnabled('batch-toggle', ['src-1', 'src-1', 'src-2'], true, true);
    assert.deepEqual(quiet, { updatedIds: ['src-1', 'src-2'], failedCount: 0, blocked: false });
    assert.deepEqual(updated, ['src-1', 'src-2']);
    // suppressSuccessStatus=true avoids pushing a duplicate success banner onto the parent page.
    assert.notEqual(host.current().statusKind, 'success');

    // expectedSourceVersions passes through to updateSource and returns confirmed updatedVersions for undo binding.
    const capturedPatches: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const guardedOwner = {
      ...createOwner(),
      async updateSource(sourceId: string, patch: { enabled?: boolean; expectedSourceVersion?: string }) {
        capturedPatches.push({ id: sourceId, patch });
        if (patch.expectedSourceVersion === 'stale-v') throw new Error('SOURCE_VERSION_DRIFT');
        return patch.enabled === false ? 'disabled-v2' : 'enabled-v3';
      },
    };
    const guardedHost = new SourceOrchestrator(guardedOwner as never);
    guardedHost.attach('guarded-toggle', () => true, () => {});
    try {
      await flushAsyncReads();
      const disabled = await guardedHost.setEnabled('guarded-toggle', ['src-1'], false, true, { 'src-1': 'v1' });
      assert.deepEqual(disabled, {
        updatedIds: ['src-1'],
        updatedVersions: { 'src-1': 'disabled-v2' },
        failedCount: 0,
        blocked: false,
      });
      assert.deepEqual(capturedPatches[0], { id: 'src-1', patch: { enabled: false, expectedSourceVersion: 'v1' } });
      const driftedUndo = await guardedHost.setEnabled('guarded-toggle', ['src-1'], true, true, { 'src-1': 'stale-v' });
      assert.equal(driftedUndo.failedCount, 1);
      assert.deepEqual(driftedUndo.updatedIds, []);
      assert.equal(driftedUndo.errorMessage, 'SOURCE_VERSION_DRIFT');
    } finally {
      guardedHost.detach('guarded-toggle');
    }
  } finally {
    host.detach('batch-toggle');
  }
});

test('H3: editGroup validates catalog and group names and normalizes SourceGroupMutateParams', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const mutated: Array<Record<string, unknown>> = [];
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  let allowCatalog = false;
  const catalogPayload = {
    version: 1, revision: 5,
    groups: [{ groupId: 'g1', name: 'Existing' }, { groupId: 'g2', name: 'Second' }],
    memberships: [],
  };
  fixture.nextCatalog = () => {
    if (!allowCatalog) throw new Error('catalog not ready');
    return catalogPayload;
  };
  const owner = {
    ...createOwner(),
    mutateSourceGroup: async (input: Record<string, unknown>) => {
      mutated.push(input);
      return { version: 1, revision: 6, action: input.action, groupId: 'g1', affectedSourceIds: [] };
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('edit-group', () => true, () => {});
  try {
    await flushAsyncReads();
    // Before catalog is loaded, editGroup rejects without dispatching.
    assert.equal(await host.editGroup('edit-group', { action: 'create', nameDraft: 'New' }), false);
    assert.match(host.current().statusMessage, /请先读取分组目录/);
    assert.deepEqual(mutated, []);

    allowCatalog = true;
    await host.refreshCatalog('edit-group');
    assert.equal(await host.editGroup('edit-group', { action: 'create', nameDraft: '   ' }), false);
    assert.match(host.current().statusMessage, /请输入分组名称/);
    assert.equal(await host.editGroup('edit-group', { action: 'create', nameDraft: '全部分组' }), false);
    assert.match(host.current().statusMessage, /系统保留名称/);
    assert.equal(await host.editGroup('edit-group', { action: 'rename', groupId: 'g1', nameDraft: 'Second' }), false);
    assert.match(host.current().statusMessage, /已存在同名分组/);
    assert.deepEqual(mutated, []);

    // Renaming a group to its own trimmed name is allowed and omits assign fields.
    assert.equal(await host.editGroup('edit-group', { action: 'rename', groupId: 'g1', nameDraft: ' Existing ' }), true);
    assert.deepEqual(mutated[0], {
      action: 'rename', expectedRevision: 5, groupId: 'g1', name: 'Existing',
      targetGroupId: undefined, sourceIds: undefined,
    });

    // Assigning deduplicates sourceIds and maps groupId to targetGroupId.
    assert.equal(await host.editGroup('edit-group', { action: 'assign', groupId: 'g2', sourceIds: ['s1', 's1', 's2'] }), true);
    assert.deepEqual(mutated[1], {
      action: 'assign', expectedRevision: 5, groupId: undefined, name: undefined,
      targetGroupId: 'g2', sourceIds: ['s1', 's2'],
    });
  } finally {
    host.detach('edit-group');
    fixture.nextCatalog = previous;
  }
});

test('H3: commitImport filters candidates, saves optional subscription, and surfaces partial-failure warning', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const importedCalls: Array<{ items: unknown[]; revision: number; strategy: string; target: unknown }> = [];
  let failSubSave = false;
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  let allowCatalog = false;
  fixture.nextCatalog = () => {
    if (!allowCatalog) throw new Error('catalog not ready');
    return { version: 1, revision: 8, groups: [], memberships: [] };
  };
  const owner = {
    ...createOwner(),
    importGroupedSources: async (items: unknown[], revision: number, strategy: string, target: unknown) => {
      importedCalls.push({ items, revision, strategy, target });
      return {
        revision: 9, addedCount: items.length, updatedCount: 0, failedCount: 0,
        sourceIds: items.map((row) => (row as { sourceId: string }).sourceId), results: [], failures: [],
      };
    },
    saveRuleSubscription: async (draft: { name: string; url: string }) => {
      if (failSubSave) throw new Error('subscription save failed');
      return { id: 9, ...draft, type: 0, autoUpdate: true, customOrder: 0, update: 0 };
    },
    previewSourceSubscription: async () => ({
      subscriptionId: 9, planId: 'p', remoteDigest: 'a'.repeat(64), expiresAt: Date.now() + 60000,
      targetKind: 'bookSource', changes: [{ sourceId: 's1', name: 'S1', kind: 'unchanged' }],
    }),
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('commit-import', () => true, () => {});
  const candidates = [
    { index: 0, sourceId: 's1', name: 'S1', category: 'novel' as const, supported: true, bookSource: { bookSourceUrl: 'https://s1.example' } },
    { index: 1, sourceId: 's2', name: 'S2', category: 'audio' as const, supported: false, bookSource: {} },
    { index: 2, sourceId: 's3', name: 'S3', category: 'novel' as const, supported: true, bookSource: { bookSourceUrl: 'https://s3.example' } },
  ];
  try {
    await flushAsyncReads();
    await assert.rejects(
      () => host.commitImport('commit-import', { candidates, includedIndexes: [0, 1], strategy: 'preserve' }),
      /请先读取分组目录/,
    );
    allowCatalog = true;
    await host.refreshCatalog('commit-import');

    const ok = await host.commitImport('commit-import', {
      candidates: candidates as never,
      includedIndexes: [0, 1],
      strategy: 'fill',
      groupId: '',
      groupName: '  新组  ',
      subscribe: true,
      subscriptionName: '',
      subscriptionUrl: 'https://sub.example/sources.json',
    });
    assert.ok(ok);
    assert.equal(ok.warningMessage, undefined);
    assert.deepEqual(ok.outcome.sourceIds, ['s1']);
    assert.equal(importedCalls.length, 1);
    assert.deepEqual(importedCalls[0]?.target, { groupId: undefined, groupName: '新组' });

    failSubSave = true;
    const partial = await host.commitImport('commit-import', {
      candidates: candidates as never,
      includedIndexes: [0],
      strategy: 'preserve',
      subscribe: true,
      subscriptionUrl: 'https://sub.example/sources.json',
    });
    assert.ok(partial);
    assert.equal(partial.outcome.sourceIds[0], 's1');
    assert.equal(partial.warningMessage, '书源已导入，订阅保存未确认');
  } finally {
    host.detach('commit-import');
    fixture.nextCatalog = previous;
  }
});

test('H3: previewSubscriptions aggregates failures and beginLogin handles webview vs form vs none', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const openedWebviews: Array<{ sourceId: string; url: string; name: string }> = [];
  let loginInspection: Record<string, unknown> = { sourceId: 'src-1', mode: 'webview', fields: [], loginUrl: 'https://web.example/login' };
  const owner = {
    ...createOwner(),
    jsonDocuments: {
      loadOnlineJsonDocument: async (url: string) => {
        if (url.includes('fail')) throw new Error('network timeout');
        return { text: '[]' };
      },
    },
    inspectLogin: async () => loginInspection,
    sourceHost: {
      ...createOwner().sourceHost,
      openSourceLogin: async (sourceId: string, url: string, name: string) => {
        openedWebviews.push({ sourceId, url, name });
      },
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('h3-misc', () => true, () => {});
  try {
    await flushAsyncReads();
    const batch = await host.previewSubscriptions('h3-misc', [
      { id: 1, name: 'SubOk', url: 'https://ok.example/r.json', type: 2, autoUpdate: true, customOrder: 0, update: 0 },
      { id: 2, name: 'SubFail', url: 'https://fail.example/r.json', type: 2, autoUpdate: true, customOrder: 0, update: 0 },
    ]);
    assert.ok(batch);
    assert.equal(batch.reviews.length, 1);
    assert.equal(batch.reviews[0]?.subscription.id, 1);
    assert.equal(batch.errorMessage, 'SubFail：network timeout');

    const src = { sourceId: 'src-1', name: 'Source 1', baseUrl: 'https://s.example', enabled: true, enabledExplore: true, category: 'novel' as const };
    assert.equal(await host.beginLogin('h3-misc', src), undefined);
    assert.deepEqual(openedWebviews, [{ sourceId: 'src-1', url: 'https://web.example/login', name: 'Source 1' }]);

    loginInspection = { sourceId: 'src-1', mode: 'none', fields: [] };
    assert.equal(await host.beginLogin('h3-misc', src), undefined);
    assert.equal(openedWebviews.length, 1);

    loginInspection = { sourceId: 'src-1', mode: 'form', fields: [{ name: 'user', type: 'text' }] };
    const form = await host.beginLogin('h3-misc', src);
    assert.equal(form?.mode, 'form');
    assert.equal(form?.sourceId, 'src-1');
  } finally {
    host.detach('h3-misc');
  }
});

test('editGroup refreshes sources and catalog in a single combined snapshot without double reload', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previous = fixture.nextCatalog;
  let catalogVersion = 10;
  let loadSourcesCalls = 0;
  let loadCatalogCalls = 0;
  let notifyCatalogChange: (() => void) | undefined;
  fixture.nextCatalog = () => {
    loadCatalogCalls += 1;
    return {
      version: 1,
      revision: catalogVersion,
      groups: [{ groupId: 'g1', name: 'Renamed' }],
      memberships: [],
    };
  };
  const owner = {
    ...createOwner(),
    observeSourceManagementChanges(callback: () => void) {
      notifyCatalogChange = callback;
      return () => {};
    },
    async loadSources() {
      loadSourcesCalls += 1;
      return [{ sourceId: 's1', name: 'S1', baseUrl: 'https://s1.example', category: 'novel', enabled: true, enabledExplore: true }];
    },
    async mutateSourceGroup(input: Record<string, unknown>) {
      catalogVersion += 1;
      notifyCatalogChange?.();
      return { version: 1, revision: catalogVersion, action: input.action, groupId: 'g1', affectedSourceIds: [] };
    },
  };
  const emitted: Array<{ revision: number; statusKind: string; statusMessage: string; catalogRevision?: number }> = [];
  const host = new SourceOrchestrator(owner as never);
  host.attach('single-emit', () => true, (snap) => {
    emitted.push({
      revision: snap.revision,
      statusKind: snap.statusKind,
      statusMessage: snap.statusMessage,
      catalogRevision: snap.catalog?.revision,
    });
  });
  try {
    await flushAsyncReads();
    const sourcesBefore = loadSourcesCalls;
    const catalogBefore = loadCatalogCalls;
    const emittedBefore = emitted.length;

    const ok = await host.editGroup('single-emit', { action: 'rename', groupId: 'g1', nameDraft: 'Renamed' });
    assert.equal(ok, true);
    assert.equal(loadSourcesCalls - sourcesBefore, 1);
    assert.equal(loadCatalogCalls - catalogBefore, 1);
    assert.equal(emitted.length - emittedBefore, 1);
    assert.equal(emitted[emitted.length - 1]?.statusKind, 'success');
    assert.equal(emitted[emitted.length - 1]?.statusMessage, '分组已保存');
    assert.equal(emitted[emitted.length - 1]?.catalogRevision, 11);

    // Wait past the 150ms observer debounce window to ensure no duplicate reload fires.
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(loadSourcesCalls - sourcesBefore, 1);
  } finally {
    host.detach('single-emit');
    fixture.nextCatalog = previous;
  }
});

test('loadSubscriptions publishes three-state loading, loaded, empty, populated, and error transitions without stalling', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let rowsToReturn: Array<{
    id: number;
    name: string;
    url: string;
    type: number;
    autoUpdate: boolean;
    customOrder: number;
    update: number;
  }> = [];
  let shouldFail = false;
  let pendingRead: Promise<typeof rowsToReturn> | undefined;

  const makeHost = (identity: string, emitted: Array<{
    subscriptionsLoading: boolean;
    subscriptionsLoaded: boolean;
    count: number;
    statusKind: string;
    statusMessage: string;
  }>) => {
    const owner = {
      ...createOwner(),
      async listRuleSubscriptions() {
        if (pendingRead !== undefined) return pendingRead;
        if (shouldFail) throw new Error('subscription read failed');
        return rowsToReturn;
      },
    };
    const host = new SourceOrchestrator(owner as never);
    host.attach(identity, () => true, (snap) => {
      emitted.push({
        subscriptionsLoading: snap.subscriptionsLoading,
        subscriptionsLoaded: snap.subscriptionsLoaded,
        count: snap.subscriptions.length,
        statusKind: snap.statusKind,
        statusMessage: snap.statusMessage,
      });
    });
    return host;
  };

  // 1. Initial empty load: loading false -> true -> false, loaded false -> true, count 0
  const emptyStates: Array<{
    subscriptionsLoading: boolean;
    subscriptionsLoaded: boolean;
    count: number;
    statusKind: string;
    statusMessage: string;
  }> = [];
  const emptyHost = makeHost('sub-empty', emptyStates);
  try {
    await flushAsyncReads();
    assert.equal(emptyHost.current().subscriptionsLoading, false);
    assert.equal(emptyHost.current().subscriptionsLoaded, false);

    const beforeCount = emptyStates.length;
    await emptyHost.loadSubscriptions('sub-empty');
    const transitions = emptyStates.slice(beforeCount);
    assert.equal(transitions[0]?.subscriptionsLoading, true);
    assert.equal(transitions[0]?.subscriptionsLoaded, false);
    assert.equal(transitions[transitions.length - 1]?.subscriptionsLoading, false);
    assert.equal(transitions[transitions.length - 1]?.subscriptionsLoaded, true);
    assert.equal(transitions[transitions.length - 1]?.count, 0);

    // 2. Populated load filters type 0 & 2 while excluding type 1
    rowsToReturn = [
      { id: 1, name: 'Source Sub', url: 'https://a.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 0 },
      { id: 2, name: 'Rss Sub', url: 'https://b.example/rss.xml', type: 1, autoUpdate: true, customOrder: 1, update: 0 },
      { id: 3, name: 'Replace Sub', url: 'https://c.example/r.json', type: 2, autoUpdate: false, customOrder: 2, update: 0 },
    ];
    await emptyHost.loadSubscriptions('sub-empty');
    assert.equal(emptyHost.current().subscriptionsLoading, false);
    assert.equal(emptyHost.current().subscriptionsLoaded, true);
    assert.deepEqual(emptyHost.current().subscriptions.map((row) => row.id), [1, 3]);
  } finally {
    emptyHost.detach('sub-empty');
  }

  // 3. Initial failure does not stay stuck in loading and exposes error state
  shouldFail = true;
  const errStates: Array<{
    subscriptionsLoading: boolean;
    subscriptionsLoaded: boolean;
    count: number;
    statusKind: string;
    statusMessage: string;
  }> = [];
  const errHost = makeHost('sub-err', errStates);
  try {
    await flushAsyncReads();
    const beforeErr = errStates.length;
    await errHost.loadSubscriptions('sub-err');
    const transitions = errStates.slice(beforeErr);
    assert.equal(transitions[0]?.subscriptionsLoading, true);
    assert.equal(errHost.current().subscriptionsLoading, false);
    assert.equal(errHost.current().subscriptionsLoaded, false);
    assert.equal(errHost.current().statusKind, 'error');
    assert.equal(errHost.current().statusMessage, 'subscription read failed');
  } finally {
    errHost.detach('sub-err');
  }

  // 4. Detach while a load is in flight clears subscriptionsLoading
  shouldFail = false;
  const deferred = Promise.withResolvers<typeof rowsToReturn>();
  pendingRead = deferred.promise;
  const detachHost = makeHost('sub-detach', []);
  try {
    await flushAsyncReads();
    const pending = detachHost.loadSubscriptions('sub-detach');
    assert.equal(detachHost.current().subscriptionsLoading, true);
    detachHost.detach('sub-detach');
    assert.equal(detachHost.current().subscriptionsLoading, false);
    deferred.resolve([]);
    await pending;
    assert.equal(detachHost.current().subscriptionsLoading, false);
    assert.equal(detachHost.current().subscriptionsLoaded, false);
  } finally {
    pendingRead = undefined;
    detachHost.detach('sub-detach');
  }

  // 5. Lease becoming inactive mid-flight resets subscriptionsLoading in finally
  const inactiveDeferred = Promise.withResolvers<typeof rowsToReturn>();
  pendingRead = inactiveDeferred.promise;
  let leaseActive = true;
  const inactiveHost = new SourceOrchestrator({
    ...createOwner(),
    async listRuleSubscriptions() {
      return inactiveDeferred.promise;
    },
  } as never);
  inactiveHost.attach('sub-inactive', () => leaseActive, () => {});
  try {
    await flushAsyncReads();
    const pending = inactiveHost.loadSubscriptions('sub-inactive');
    assert.equal(inactiveHost.current().subscriptionsLoading, true);
    leaseActive = false;
    inactiveDeferred.resolve([]);
    await pending;
    assert.equal(inactiveHost.current().subscriptionsLoading, false);
    assert.equal(inactiveHost.current().subscriptionsLoaded, false);
  } finally {
    pendingRead = undefined;
    inactiveHost.detach('sub-inactive');
  }
});

test('P0-B: beginLogin and openLoginPage surface diagnosable errors for relative/empty loginUrl and settle cleanly on user cancel', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let openedCount = 0;
  let openMode: 'ok' | 'cancel' = 'ok';
  let loginInspection: Record<string, unknown> = { sourceId: 'src-rel', mode: 'webview', fields: [], loginUrl: '/login' };
  const owner = {
    ...createOwner(),
    inspectLogin: async () => loginInspection,
    sourceHost: {
      ...createOwner().sourceHost,
      openSourceLogin: async () => {
        openedCount += 1;
        if (openMode === 'cancel') {
          const err = new Error('webview.evaluateJavaScript cancelled') as Error & { code: string };
          err.code = 'CANCELLED';
          throw err;
        }
      },
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('p0b-login', () => true, () => {});
  try {
    await flushAsyncReads();
    const src = {
      sourceId: 'src-rel', name: 'RelSource', baseUrl: 'https://book.example/path?token=secret',
      enabled: true, enabledExplore: true, category: 'novel' as const, loginUrl: '/login',
    };
    await assert.rejects(
      host.beginLogin('p0b-login', src),
      (err: Error & { code?: string }) =>
        err.code === 'RELATIVE_LOGIN_URL' &&
        /相对路径/.test(err.message) &&
        err.message.includes('https://book.example/') &&
        !err.message.includes('secret'),
    );
    assert.equal(openedCount, 0);

    await assert.rejects(
      host.openLoginPage('p0b-login', src, ''),
      (err: Error & { code?: string }) => err.code === 'EMPTY_LOGIN_URL' && /loginUrl/.test(err.message),
    );

    openMode = 'cancel';
    loginInspection = { sourceId: 'src-rel', mode: 'webview', fields: [], loginUrl: 'https://book.example/login' };
    assert.equal(await host.beginLogin('p0b-login', { ...src, loginUrl: 'https://book.example/login' }), undefined);
    assert.equal(openedCount, 1);

    // P0-B2 Boundary 3.1: plain ArkWeb CANCELLED hostFailure object and inspectLogin cancellation also settle cleanly.
    const cancelHost = new SourceOrchestrator({
      ...createOwner(),
      inspectLogin: async () => loginInspection,
      sourceHost: {
        ...createOwner().sourceHost,
        openSourceLogin: async () => {
          throw { code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled', retryable: false };
        },
      },
    } as never);
    cancelHost.attach('p0b2-cancel-obj', () => true, () => {});
    try {
      await flushAsyncReads();
      assert.equal(await cancelHost.beginLogin('p0b2-cancel-obj', { ...src, loginUrl: 'https://book.example/login' }), undefined);
      assert.notEqual(cancelHost.current().statusKind, 'error');
    } finally {
      cancelHost.detach('p0b2-cancel-obj');
    }

    const inspectCancelHost = new SourceOrchestrator({
      ...createOwner(),
      inspectLogin: async () => {
        throw { error: { code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled' } };
      },
    } as never);
    inspectCancelHost.attach('p0b2-inspect-cancel', () => true, () => {});
    try {
      await flushAsyncReads();
      assert.equal(await inspectCancelHost.beginLogin('p0b2-inspect-cancel', { ...src, loginUrl: 'https://book.example/login' }), undefined);
      assert.notEqual(inspectCancelHost.current().statusKind, 'error');
    } finally {
      inspectCancelHost.detach('p0b2-inspect-cancel');
    }
  } finally {
    host.detach('p0b-login');
  }
});

test('P1-G: setEnabled updates confirmed enabled/version immediately, preserves UI state on list reload failure, and guards single/batch drift', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failReload = false;
  let loadCalls = 0;
  let updateCalls = 0;
  let currentVersion = 'v1';
  let currentEnabled = true;
  const seenPatches: Array<{ id: string; patch: { enabled?: boolean; expectedSourceVersion?: string } }> = [];
  const emitted: Array<{ enabled: boolean; version?: string; statusKind: string; statusMessage: string; listReadFailed?: boolean }> = [];
  const owner = {
    ...createOwner(),
    async loadSources() {
      loadCalls += 1;
      if (failReload) throw new Error('source list refresh timeout');
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: currentEnabled, sourceVersion: currentVersion, group: '', hasExplore: false }];
    },
    async updateSource(sourceId: string, patch: { enabled?: boolean; expectedSourceVersion?: string }) {
      updateCalls += 1;
      seenPatches.push({ id: sourceId, patch });
      if (patch.expectedSourceVersion !== undefined && patch.expectedSourceVersion !== currentVersion) {
        throw new Error('SOURCE_VERSION_DRIFT');
      }
      currentEnabled = patch.enabled ?? currentEnabled;
      currentVersion = currentEnabled ? 'v3' : 'v2';
      return currentVersion;
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('p1g-toggle', () => true, (snap) => {
    const src = snap.sources.find((row) => row.sourceId === 'src-1');
    if (src !== undefined) {
      emitted.push({
        enabled: src.enabled,
        version: src.sourceVersion,
        statusKind: snap.statusKind,
        statusMessage: snap.statusMessage,
        listReadFailed: (snap as { listReadFailed?: boolean }).listReadFailed,
      });
    }
  });
  try {
    await flushAsyncReads();
    assert.equal(host.current().sources[0]?.enabled, true);
    assert.equal(host.current().sources[0]?.sourceVersion, 'v1');

    // 1. Confirmed write + subsequent reload failure preserves new enabled & sourceVersion,
    // exposes listReadFailed without emitting a pure 'success' status that hides the refresh failure.
    failReload = true;
    const emittedBefore = emitted.length;
    const toggleResult = await host.setEnabled('p1g-toggle', ['src-1'], false, false, { 'src-1': 'v1' });
    assert.deepEqual(toggleResult.updatedIds, ['src-1']);
    assert.equal(toggleResult.failedCount, 0);
    assert.equal(toggleResult.updatedVersions?.['src-1'], 'v2');
    assert.equal(host.current().sources[0]?.enabled, false);
    assert.equal(host.current().sources[0]?.sourceVersion, 'v2');
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /列表刷新失败/);
    assert.equal((host.current() as { listReadFailed?: boolean }).listReadFailed, true);
    assert.equal(emitted.slice(emittedBefore).some((item) => item.statusKind === 'success'), false);
    assert.equal(emitted.slice(emittedBefore).every((item) => item.enabled === false && item.version === 'v2'), true);

    // 2. Pure read-only retry via reload recovers without re-dispatching updateSource.
    failReload = false;
    const updatesBeforeRetry = updateCalls;
    await host.reload('p1g-toggle');
    assert.equal(updateCalls, updatesBeforeRetry);
    assert.equal(loadCalls >= 3, true);
    assert.equal(host.current().sources[0]?.enabled, false);
    assert.equal(host.current().sources[0]?.sourceVersion, 'v2');
    assert.equal((host.current() as { listReadFailed?: boolean }).listReadFailed, false);

    // 3. Stale expectedSourceVersion is rejected with SOURCE_VERSION_DRIFT and 0 writes.
    const drift = await host.setEnabled('p1g-toggle', ['src-1'], true, false, { 'src-1': 'v1' });
    assert.equal(drift.failedCount, 1);
    assert.deepEqual(drift.updatedIds, []);
    assert.equal(drift.errorMessage, 'SOURCE_VERSION_DRIFT');
    assert.equal(updateCalls, updatesBeforeRetry);

    // 4. Omitting expectedSourceVersions still carries snapshot sourceVersion to Core.
    const fallbackOk = await host.setEnabled('p1g-toggle', ['src-1'], true);
    assert.deepEqual(fallbackOk.updatedIds, ['src-1']);
    assert.equal(seenPatches.at(-1)?.patch.expectedSourceVersion, 'v2');
    assert.equal(host.current().sources[0]?.enabled, true);
    assert.equal(host.current().sources[0]?.sourceVersion, 'v3');
  } finally {
    host.detach('p1g-toggle');
  }
});

test('P1-G: saveSubscription keeps confirmed autoUpdate state when reload subscriptions fails', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failSubLoad = false;
  let persistedAutoUpdate = false;
  const owner = {
    ...createOwner(),
    async listRuleSubscriptions() {
      if (failSubLoad) throw new Error('subscription read failed');
      return [{ id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0, autoUpdate: persistedAutoUpdate, customOrder: 0, update: 1 }];
    },
    async saveRuleSubscription(draft: { id?: number; name: string; url: string; type: number; autoUpdate: boolean; customOrder: number }) {
      persistedAutoUpdate = draft.autoUpdate;
      failSubLoad = true;
      return { id: draft.id ?? 7, ...draft, update: 2 };
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('p1g-sub-toggle', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.loadSubscriptions('p1g-sub-toggle');
    assert.equal(host.current().subscriptions[0]?.autoUpdate, false);

    const saved = await host.saveSubscription('p1g-sub-toggle', {
      id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0, autoUpdate: true, customOrder: 0,
    });
    assert.equal(saved, true);
    assert.equal(host.current().subscriptions[0]?.autoUpdate, true);
  } finally {
    host.detach('p1g-sub-toggle');
  }
});

test('P1-G: setEnabled emits confirmed enabled/version before reload settles and avoids raw intermediate error flash', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let loadCalls = 0;
  let releaseReload!: () => void;
  let rejectReload = false;
  const reloadWaiters: Array<() => void> = [];
  const snapshots: Array<{ enabled?: boolean; version?: string; statusKind: string; statusMessage: string; listReadFailed?: boolean }> = [];
  const owner = {
    ...createOwner(),
    async loadSources() {
      loadCalls += 1;
      if (loadCalls === 1) {
        return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
      }
      await new Promise<void>((resolve) => {
        releaseReload = resolve;
        const waiter = reloadWaiters.shift();
        waiter?.();
      });
      if (rejectReload) throw new Error('reload timeout');
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: false, sourceVersion: 'v2', group: '', hasExplore: false }];
    },
    async updateSource() {
      return 'v2';
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('p1g-immediate', () => true, (snap) => {
    const src = snap.sources.find((row) => row.sourceId === 'src-1');
    snapshots.push({
      enabled: src?.enabled,
      version: src?.sourceVersion,
      statusKind: snap.statusKind,
      statusMessage: snap.statusMessage,
      listReadFailed: snap.listReadFailed,
    });
  });
  try {
    await flushAsyncReads();
    const beforeToggleCount = snapshots.length;
    const reloadStarted = new Promise<void>((resolve) => {
      reloadWaiters.push(resolve);
    });
    rejectReload = true;
    const pendingToggle = host.setEnabled('p1g-immediate', ['src-1'], false, false, { 'src-1': 'v1' });
    await reloadStarted;
    // Before reload settles, confirmed state MUST already be emitted to the UI.
    assert.equal(host.current().sources[0]?.enabled, false);
    assert.equal(host.current().sources[0]?.sourceVersion, 'v2');
    assert.equal(snapshots.slice(beforeToggleCount).some((s) => s.enabled === false && s.version === 'v2'), true);

    releaseReload();
    await pendingToggle;
    const errorSnapshots = snapshots.slice(beforeToggleCount).filter((s) => s.statusKind === 'error');
    assert.equal(errorSnapshots.length, 1);
    assert.match(errorSnapshots[0]!.statusMessage, /^已更新 1 个书源，列表刷新失败：reload timeout$/);
  } finally {
    host.detach('p1g-immediate');
  }
});

test('R1-F: setEnabled preserves listReadFailed when explicit reload exceeds 150ms after self-triggered notify and keeps later external refreshes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  currentSnapshot = { blocked: false, method: '', message: '' };
  let notify: () => void = () => assert.fail('source observer was not attached');
  let loadCalls = 0;
  let explicitReloadStarted: (() => void) | undefined;
  let releaseExplicitReload: (() => void) | undefined;
  let nextMode: 'initial' | 'hang-and-fail' | 'fail' | 'external-success' = 'initial';

  const owner = {
    ...createOwner(),
    observeSourceManagementChanges(callback: () => void) {
      notify = callback;
      return () => {};
    },
    async loadSources() {
      loadCalls += 1;
      if (nextMode === 'initial') {
        return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
      }
      if (nextMode === 'hang-and-fail') {
        nextMode = 'fail';
        await new Promise<void>((resolve) => {
          releaseExplicitReload = resolve;
          explicitReloadStarted?.();
        });
        throw new Error('explicit reload failed');
      }
      if (nextMode === 'fail') {
        throw new Error('external refresh failed');
      }
      return [{ sourceId: 'src-1', name: 'Source 1 (External)', enabled: false, sourceVersion: 'v3', group: '', hasExplore: false }];
    },
    async updateSource(_sourceId: string, patch: { enabled?: boolean }) {
      notify();
      return patch.enabled === false ? 'v2' : 'v3';
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('r1f-race', () => true, () => {});
  try {
    await flushAsyncReads();
    assert.equal(loadCalls, 1);

    nextMode = 'hang-and-fail';
    const reloadEntered = new Promise<void>((resolve) => {
      explicitReloadStarted = resolve;
    });
    const pendingToggle = host.setEnabled('r1f-race', ['src-1'], false, false, { 'src-1': 'v1' });
    await reloadEntered;

    // Advance past the 150ms observer debounce window while the explicit reload is still in flight.
    t.mock.timers.tick(150);
    await flushAsyncReads();

    releaseExplicitReload?.();
    await pendingToggle;

    assert.equal(loadCalls, 2, 'self-triggered 150ms refresh must converge into explicit reload');
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /^已更新 1 个书源，列表刷新失败：explicit reload failed$/);

    // Subsequent independent external change notifications must still be observed and executed.
    notify();
    t.mock.timers.tick(150);
    await flushAsyncReads();
    assert.equal(loadCalls, 3);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'external refresh failed');

    nextMode = 'external-success';
    notify();
    t.mock.timers.tick(150);
    await flushAsyncReads();
    assert.equal(loadCalls, 4);
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().sources[0]?.name, 'Source 1 (External)');
    assert.equal(host.current().sources[0]?.sourceVersion, 'v3');
  } finally {
    releaseExplicitReload?.();
    t.mock.timers.reset();
    host.detach('r1f-race');
  }
});

test('R1-F: manual loadSubscriptions retry clears subscriptionLoadError on success without clearing unrelated errors', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failSubscriptions = true;
  let failList = false;
  const subRow = {
    id: 10,
    name: 'Sub 10',
    url: 'https://sub10.example/s.json',
    type: 0,
    autoUpdate: true,
    customOrder: 0,
    update: 0,
  };
  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failList) throw new Error('source list unavailable');
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
    },
    async listRuleSubscriptions() {
      if (failSubscriptions) throw new Error('subscription network timeout');
      return [subRow];
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('r1f-sub-retry', () => true, () => {});
  try {
    await flushAsyncReads();

    // 1. First manual open/load fails -> manual retry succeeds -> error must be cleared.
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().subscriptionsLoaded, false);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'subscription network timeout');

    failSubscriptions = false;
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().subscriptions.length, 1);
    assert.equal(host.current().statusKind, 'idle');
    assert.equal(host.current().statusMessage, '');

    // 2. Control: an unrelated explicit error must NOT be cleared by a successful loadSubscriptions.
    host.showError('unrelated import error');
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'unrelated import error');

    // 3. Control: an unrelated list read error must NOT be cleared by a successful loadSubscriptions.
    failList = true;
    await host.reload('r1f-sub-retry');
    assert.equal(host.current().listReadFailed, true);
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'source list unavailable');

    // 4. Control: if subscription failed and then an unrelated error superseded it, retry must not clear the newer unrelated error.
    failList = false;
    await host.reload('r1f-sub-retry');
    failSubscriptions = true;
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().statusMessage, 'subscription network timeout');
    host.showError('newer explicit error');
    failSubscriptions = false;
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'newer explicit error');
  } finally {
    host.detach('r1f-sub-retry');
  }
});

function setupR2fSupersededReadHarness(t: { mock: { timers: { enable: (opts: { apis: ['setTimeout'] }) => void; tick: (ms: number) => void; reset: () => void } } }, identity: string) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  currentSnapshot = { blocked: false, method: '', message: '' };
  let notify: () => void = () => assert.fail('source observer was not attached');
  let leaseActive = true;
  const readDeferreds: Array<ReturnType<typeof Promise.withResolvers<Array<Record<string, unknown>>>>> = [];
  const readStarted: Array<() => void> = [];
  const emitted: Array<{ statusKind: string; statusMessage: string; listReadFailed?: boolean; readGeneration?: number }> = [];
  const owner = {
    ...createOwner(),
    observeSourceManagementChanges(callback: () => void) {
      notify = callback;
      return () => {};
    },
    async loadSources() {
      const idx = readDeferreds.length;
      const deferred = Promise.withResolvers<Array<Record<string, unknown>>>();
      readDeferreds.push(deferred);
      readStarted[idx]?.();
      return deferred.promise;
    },
    async updateSource(_sourceId: string, patch: { enabled?: boolean }) {
      return patch.enabled === false ? 'v2' : 'v3';
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach(identity, () => leaseActive, (snap) => {
    emitted.push({
      statusKind: snap.statusKind,
      statusMessage: snap.statusMessage,
      listReadFailed: snap.listReadFailed,
      readGeneration: snap.readGeneration,
    });
  });

  return {
    host,
    readDeferreds,
    emitted,
    setLeaseActive: (active: boolean) => { leaseActive = active; },
    async startSupersededToggle() {
      readDeferreds[0]!.resolve([
        { sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
      ]);
      await flushAsyncReads();
      assert.equal(host.current().sources[0]?.enabled, true);
      const emittedBefore = emitted.length;
      const explicitStarted = new Promise<void>((resolve) => { readStarted[1] = resolve; });
      const externalStarted = new Promise<void>((resolve) => { readStarted[2] = resolve; });
      const pendingToggle = host.setEnabled(identity, ['src-1'], false, false, { 'src-1': 'v1' });
      await explicitStarted;
      notify();
      t.mock.timers.tick(150);
      await externalStarted;
      return { emittedBefore, pendingToggle };
    },
    cleanup() {
      for (const d of readDeferreds) d.resolve([]);
      t.mock.timers.reset();
      host.detach(identity);
    },
  };
}

test('R2-F: setEnabled reload superseded by independent external refresh preserves listReadFailed when both reads fail', async t => {
  const harness = setupR2fSupersededReadHarness(t, 'r2f-both-fail');
  const { host, readDeferreds, emitted } = harness;
  try {
    assert.equal(readDeferreds.length, 1);
    const { emittedBefore, pendingToggle } = await harness.startSupersededToggle();
    assert.equal(host.current().sources[0]?.enabled, false);
    assert.equal(readDeferreds.length, 3);

    // First explicit reload (#2) fails after being superseded -> MUST NOT prematurely publish 'success'.
    readDeferreds[1]!.reject(new Error('explicit reload failed'));
    const toggleResult = await pendingToggle;
    assert.deepEqual(toggleResult.updatedIds, ['src-1']);
    assert.equal(toggleResult.failedCount, 0);
    assert.equal(toggleResult.updatedVersions?.['src-1'], 'v2');
    assert.equal(
      emitted.slice(emittedBefore).some((item) => item.statusKind === 'success'),
      false,
      'superseded explicit reload must never emit premature success while takeover read is pending',
    );

    // Takeover external refresh (#3) also fails -> preserves closed state & publishes listReadFailed=true + retry entry.
    readDeferreds[2]!.reject(new Error('external refresh failed'));
    await flushAsyncReads();

    assert.equal(host.current().sources[0]?.enabled, false);
    assert.equal(host.current().sources[0]?.sourceVersion, 'v2');
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /^已更新 1 个书源，列表刷新失败：external refresh failed$/);
    assert.equal((host.current().readGeneration ?? 0) >= 3, true);
    assert.equal(
      emitted.slice(emittedBefore).some((item) => item.statusKind === 'success'),
      false,
      'neither failed read may emit statusKind=success',
    );

    // Manual retry (reload #4) recovers cleanly without re-writing.
    const retryPromise = host.reload('r2f-both-fail');
    assert.equal(readDeferreds.length, 4);
    readDeferreds[3]!.resolve([
      { sourceId: 'src-1', name: 'Source 1', enabled: false, sourceVersion: 'v2', group: '', hasExplore: false },
    ]);
    await retryPromise;
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().statusKind, 'idle');
    assert.equal(host.current().sources[0]?.enabled, false);
  } finally {
    harness.cleanup();
  }
});

test('R2-F: superseded explicit reload converges cleanly on takeover success and isolates page exit', async t => {
  await t.test('takeover refresh succeeds after superseded explicit reload', async () => {
    const harness = setupR2fSupersededReadHarness(t, 'r2f-takeover-ok');
    const { host, readDeferreds, emitted } = harness;
    try {
      const { emittedBefore, pendingToggle } = await harness.startSupersededToggle();

      // Explicit reload #2 fails after being superseded; no success or error emitted yet.
      readDeferreds[1]!.reject(new Error('transient reload error'));
      await pendingToggle;
      assert.equal(emitted.slice(emittedBefore).some((item) => item.statusKind === 'success'), false);
      assert.equal(host.current().listReadFailed, false);

      // Takeover refresh #3 succeeds with updated data -> clears errors and confirms success.
      readDeferreds[2]!.resolve([
        { sourceId: 'src-1', name: 'Source 1 (Synced)', enabled: false, sourceVersion: 'v2', group: '', hasExplore: false },
      ]);
      await flushAsyncReads();

      assert.equal(host.current().listReadFailed, false);
      assert.equal(host.current().statusKind, 'success');
      assert.equal(host.current().statusMessage, '已更新 1 个书源');
      assert.equal(host.current().sources[0]?.name, 'Source 1 (Synced)');
      assert.equal(host.current().sources[0]?.enabled, false);
    } finally {
      harness.cleanup();
    }
  });

  await t.test('page exit via detach discards in-flight reads without polluting state or reattach', async () => {
    const harness = setupR2fSupersededReadHarness(t, 'r2f-exit-detach');
    const { host, readDeferreds, emitted } = harness;
    try {
      const { pendingToggle } = await harness.startSupersededToggle();
      const emittedBeforeExit = emitted.length;

      harness.setLeaseActive(false);
      host.detach('r2f-exit-detach');
      readDeferreds[1]!.reject(new Error('late explicit error'));
      readDeferreds[2]!.reject(new Error('late external error'));
      await pendingToggle;
      await flushAsyncReads();

      assert.deepEqual(emitted.slice(emittedBeforeExit), []);
      assert.equal(host.current().listReadFailed, false);
      assert.notEqual(host.current().statusKind, 'success');

      // Re-attaching a fresh page must not inherit the exited page's pending toggle status.
      harness.setLeaseActive(true);
      host.attach('r2f-reattach', () => true, () => {});
      assert.equal(readDeferreds.length, 4);
      readDeferreds[3]!.resolve([
        { sourceId: 'src-2', name: 'Source 2', enabled: true, sourceVersion: 'v5', group: '', hasExplore: false },
      ]);
      await flushAsyncReads();

      assert.equal(host.current().statusKind, 'idle');
      assert.equal(host.current().statusMessage, '');
      assert.equal(host.current().listReadFailed, false);
      assert.equal(host.current().sources[0]?.sourceId, 'src-2');
    } finally {
      harness.cleanup();
      host.detach('r2f-reattach');
    }
  });

  await t.test('page exit via inactive lease alone (without detach) discards in-flight reads', async () => {
    const harness = setupR2fSupersededReadHarness(t, 'r2f-exit-inactive');
    const { host, readDeferreds, emitted } = harness;
    try {
      const { pendingToggle } = await harness.startSupersededToggle();
      const emittedBeforeExit = emitted.length;

      harness.setLeaseActive(false);
      readDeferreds[1]!.reject(new Error('late explicit error'));
      readDeferreds[2]!.reject(new Error('late external error'));
      await pendingToggle;
      await flushAsyncReads();

      assert.deepEqual(emitted.slice(emittedBeforeExit), []);
      assert.equal(host.current().listReadFailed, false);
      assert.notEqual(host.current().statusKind, 'success');
    } finally {
      harness.cleanup();
    }
  });
});

test('Confirmed deleteSubscription removes sub 7 immediately when rule-sub.list fails, excludes it from batch check, and offers read-only retry', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failList = false;
  let deleteWrites = 0;
  let listReads = 0;
  const sub7 = { id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 };
  const previewCalls: number[][] = [];
  const owner = {
    ...createOwner(),
    async listRuleSubscriptions() {
      listReads += 1;
      if (failList) throw new Error('rule-sub.list unavailable');
      return deleteWrites > 0 ? [] : [sub7];
    },
    async deleteRuleSubscription(id: number) {
      assert.equal(id, 7);
      deleteWrites += 1;
      failList = true;
    },
    async previewSourceSubscription(id: number) {
      previewCalls.push([id]);
      return {
        subscriptionId: id, planId: `${id}:plan`, remoteDigest: 'a'.repeat(64),
        expiresAt: Date.now() + 60000, targetKind: 'bookSource', changes: [],
      };
    },
    jsonDocuments: {
      loadOnlineJsonDocument: async () => ({ text: '[]' }),
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('sub-delete-readback-fail', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.loadSubscriptions('sub-delete-readback-fail');
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [7]);

    await host.deleteSubscription('sub-delete-readback-fail', 7);
    assert.equal(deleteWrites, 1);
    assert.deepEqual(host.current().subscriptions, []);
    assert.equal(host.current().subscriptionsLoaded, false);
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /订阅已删除.*列表刷新失败：rule-sub\.list unavailable/);

    // Batch check consumer reads snapshot.subscriptions -> must NOT submit deleted sub 7.
    const enabledForBatch = host.current().subscriptions.filter((sub) => sub.autoUpdate);
    assert.deepEqual(enabledForBatch, []);
    if (enabledForBatch.length > 0) {
      await host.previewSubscriptions('sub-delete-readback-fail', enabledForBatch);
    }
    assert.deepEqual(previewCalls, []);

    // Subsequent manual refresh must NOT resend delete (exact write count = 1).
    const readsBeforeRetry = listReads;
    await host.loadSubscriptions('sub-delete-readback-fail');
    assert.equal(deleteWrites, 1);
    assert.equal(listReads, readsBeforeRetry + 1);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().subscriptionListReadFailed, true);

    // Read-only retry succeeds cleanly once rule-sub.list recovers.
    failList = false;
    await host.loadSubscriptions('sub-delete-readback-fail');
    assert.equal(deleteWrites, 1);
    assert.deepEqual(host.current().subscriptions, []);
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().subscriptionListReadFailed, false);
    assert.equal(host.current().statusKind, 'idle');
    assert.equal(host.current().statusMessage, '');
  } finally {
    host.detach('sub-delete-readback-fail');
  }
});

test('commitImport adding sub 8 applies confirmed subscription immediately on rule-sub.list failure and distinguishes import, save, baseline, and readback outcomes', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  fixture.nextCatalog = () => ({ version: 1, revision: 8, groups: [], memberships: [] });

  const sub7 = { id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 };
  const sub8 = { id: 8, name: 'Sub 8', url: 'https://sub8.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 };
  let failList = false;
  let failBaseline = true;
  let importWrites = 0;
  let saveWrites = 0;
  const owner = {
    ...createOwner(),
    async importGroupedSources(items: unknown[]) {
      importWrites += 1;
      return {
        revision: 9,
        addedCount: items.length,
        updatedCount: 0,
        failedCount: 0,
        sourceIds: items.map((row) => (row as { sourceId: string }).sourceId),
        results: [],
        failures: [],
      };
    },
    async listRuleSubscriptions() {
      if (failList) throw new Error('rule-sub.list timeout');
      return saveWrites > 0 ? [sub7, sub8] : [sub7];
    },
    async saveRuleSubscription(draft: { name: string; url: string; type: number; autoUpdate: boolean; customOrder: number }) {
      saveWrites += 1;
      failList = true;
      return { ...sub8, name: draft.name, url: draft.url };
    },
    async previewSourceSubscription() {
      if (failBaseline) throw new Error('baseline preview offline');
      return {
        subscriptionId: 8, planId: '8:plan', remoteDigest: 'a'.repeat(64),
        expiresAt: Date.now() + 60000, targetKind: 'bookSource',
        changes: [{ sourceId: 's1', name: 'S1', kind: 'unchanged' }],
      };
    },
  };
  const candidates = [
    { index: 0, sourceId: 's1', name: 'S1', category: 'novel' as const, supported: true, bookSource: { bookSourceUrl: 'https://s1.example' } },
  ];
  const host = new SourceOrchestrator(owner as never);
  host.attach('sub-import-readback-fail', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.loadSubscriptions('sub-import-readback-fail');
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [7]);

    const result = await host.commitImport('sub-import-readback-fail', {
      candidates: candidates as never,
      includedIndexes: [0],
      strategy: 'preserve',
      subscribe: true,
      subscriptionName: 'Sub 8',
      subscriptionUrl: 'https://sub8.example/s.json',
    });

    assert.ok(result);
    assert.equal(importWrites, 1);
    assert.equal(saveWrites, 1);
    assert.equal(result.outcome.addedCount, 1);
    assert.deepEqual(result.outcome.sourceIds, ['s1']);
    assert.equal(result.subscriptionSaved, true);
    assert.equal(result.subscriptionBaselineStatus, 'pending');
    assert.equal(result.subscriptionListReadFailed, true);
    assert.match(result.warningMessage ?? '', /书源已导入/);
    assert.match(result.warningMessage ?? '', /订阅已保存/);
    assert.match(result.warningMessage ?? '', /订阅基线待核对/);
    assert.match(result.warningMessage ?? '', /订阅列表刷新失败：rule-sub\.list timeout/);

    // List immediately shows both 7 and 8!
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [7, 8]);
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /订阅已保存/);
    assert.match(host.current().statusMessage, /订阅基线待核对/);
    assert.match(host.current().statusMessage, /列表刷新失败：rule-sub\.list timeout/);

    // Read-only retry does not re-import or re-save subscription.
    failList = false;
    await host.loadSubscriptions('sub-import-readback-fail');
    assert.equal(importWrites, 1);
    assert.equal(saveWrites, 1);
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [7, 8]);
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().subscriptionListReadFailed, false);
    assert.equal(host.current().statusKind, 'idle');

    // Confirmed baseline + rule-sub.list failure (even without prior loadSubscriptions) also shows [7, 8] and distinguishes readback failure.
    const freshHost = new SourceOrchestrator(owner as never);
    freshHost.attach('sub-import-cold-readback-fail', () => true, () => {});
    try {
      await flushAsyncReads();
      failBaseline = false;
      failList = false;
      saveWrites = 0;
      importWrites = 0;
      const confirmedResult = await freshHost.commitImport('sub-import-cold-readback-fail', {
        candidates: candidates as never,
        includedIndexes: [0],
        strategy: 'preserve',
        subscribe: true,
        subscriptionName: 'Sub 8',
        subscriptionUrl: 'https://sub8.example/s.json',
      });
      assert.ok(confirmedResult);
      assert.equal(importWrites, 1);
      assert.equal(saveWrites, 1);
      assert.equal(confirmedResult.subscriptionSaved, true);
      assert.equal(confirmedResult.subscriptionBaselineStatus, 'confirmed');
      assert.equal(confirmedResult.subscriptionListReadFailed, true);
      assert.match(confirmedResult.warningMessage ?? '', /书源已导入，已保存为书源订阅，订阅列表刷新失败：rule-sub\.list timeout/);
      assert.deepEqual(freshHost.current().subscriptions.map((s) => s.id), [7, 8]);
      assert.equal(freshHost.current().statusKind, 'error');
      assert.match(freshHost.current().statusMessage, /已保存为书源订阅，列表刷新失败：rule-sub\.list timeout/);
    } finally {
      freshHost.detach('sub-import-cold-readback-fail');
    }
  } finally {
    host.detach('sub-import-readback-fail');
    fixture.nextCatalog = previousCatalog;
  }
});

test('pre-write stale rule-sub.list read arriving after write confirmation and post-write failure cannot overwrite confirmed subscriptions', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const sub7Before = { id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0, autoUpdate: false, customOrder: 0, update: 1 };
  const sub7After = { ...sub7Before, autoUpdate: true, update: 2 };

  // 1. Toggle save race: pre-write read #1 stays suspended until AFTER saveRuleSubscription confirms
  //    (while refreshAfterMutation's loadSources is paused, BEFORE post-write loadSubscriptions starts),
  //    and THEN post-write read #3 fails. Stale rows must NOT overwrite confirmed autoUpdate=true.
  const staleReadStarted = Promise.withResolvers<void>();
  const releaseStaleRead = Promise.withResolvers<Array<typeof sub7Before>>();
  const sourceReloadStarted = Promise.withResolvers<void>();
  const releaseSourceReload = Promise.withResolvers<Array<Record<string, unknown>>>();
  let holdNextSourceLoad = false;
  let listCall = 0;
  let saveWrites = 0;
  const saveOwner = {
    ...createOwner(),
    async loadSources() {
      if (holdNextSourceLoad) {
        holdNextSourceLoad = false;
        sourceReloadStarted.resolve();
        return releaseSourceReload.promise;
      }
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false }];
    },
    async listRuleSubscriptions() {
      listCall += 1;
      if (listCall === 1) return [sub7Before]; // initial load
      if (listCall === 2) {
        staleReadStarted.resolve();
        return releaseStaleRead.promise; // pre-write stale read
      }
      if (listCall === 3) return [sub7Before]; // saveSubscription pre-write lookup
      throw new Error('post-write list failed'); // post-write readback fails
    },
    async saveRuleSubscription() {
      saveWrites += 1;
      holdNextSourceLoad = true;
      return sub7After;
    },
  };
  const saveHost = new SourceOrchestrator(saveOwner as never);
  saveHost.attach('sub-stale-save', () => true, () => {});
  try {
    await flushAsyncReads();
    await saveHost.loadSubscriptions('sub-stale-save');
    assert.equal(saveHost.current().subscriptions[0]?.autoUpdate, false);

    const pendingStale = saveHost.loadSubscriptions('sub-stale-save');
    await staleReadStarted.promise;

    const pendingSave = saveHost.saveSubscription('sub-stale-save', {
      id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0, autoUpdate: true, customOrder: 0,
    });
    await sourceReloadStarted.promise;
    // Immediately upon write confirmation (before post-write loadSubscriptions starts), confirmed state is visible.
    assert.equal(saveHost.current().subscriptions[0]?.autoUpdate, true);

    // Release the pre-write stale read returning autoUpdate=false right in the mid-mutation window.
    releaseStaleRead.resolve([sub7Before]);
    await pendingStale;
    assert.equal(saveHost.current().subscriptions[0]?.autoUpdate, true, 'mid-mutation stale pre-write read must be discarded');

    releaseSourceReload.resolve([{ sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false }]);
    const saved = await pendingSave;
    assert.equal(saved, true);
    assert.equal(saveWrites, 1);
    assert.equal(saveHost.current().subscriptions[0]?.autoUpdate, true);
    assert.equal(saveHost.current().statusKind, 'error');
    assert.match(saveHost.current().statusMessage, /订阅已保存.*列表刷新失败：post-write list failed/);
  } finally {
    releaseStaleRead.resolve([sub7Before]);
    releaseSourceReload.resolve([]);
    saveHost.detach('sub-stale-save');
  }

  // 2. Delete race: pre-write read #1 returns [sub7] after delete confirmation and post-write read failure -> sub 7 stays deleted.
  const staleDelStarted = Promise.withResolvers<void>();
  const releaseStaleDel = Promise.withResolvers<Array<typeof sub7Before>>();
  let delListCall = 0;
  let delWrites = 0;
  const delOwner = {
    ...createOwner(),
    async listRuleSubscriptions() {
      delListCall += 1;
      if (delListCall === 1) return [sub7Before];
      if (delListCall === 2) {
        staleDelStarted.resolve();
        return releaseStaleDel.promise;
      }
      throw new Error('post-delete list failed');
    },
    async deleteRuleSubscription(id: number) {
      assert.equal(id, 7);
      delWrites += 1;
    },
  };
  const delHost = new SourceOrchestrator(delOwner as never);
  delHost.attach('sub-stale-delete', () => true, () => {});
  try {
    await flushAsyncReads();
    await delHost.loadSubscriptions('sub-stale-delete');
    assert.deepEqual(delHost.current().subscriptions.map((s) => s.id), [7]);

    const pendingStaleDel = delHost.loadSubscriptions('sub-stale-delete');
    await staleDelStarted.promise;

    await delHost.deleteSubscription('sub-stale-delete', 7);
    assert.equal(delWrites, 1);
    assert.deepEqual(delHost.current().subscriptions, []);
    assert.equal(delHost.current().statusKind, 'error');

    releaseStaleDel.resolve([sub7Before]);
    await pendingStaleDel;
    assert.deepEqual(delHost.current().subscriptions, [], 'stale pre-write read must not resurrect deleted sub 7');
    assert.equal(delHost.current().statusKind, 'error');
  } finally {
    releaseStaleDel.resolve([sub7Before]);
    delHost.detach('sub-stale-delete');
  }

  // 3. Comparison check against Settings RulesManagementPresentation on the same gateway failure pattern.
  const settingsSub7 = { id: 7, name: 'Sub 7', url: 'https://sub7.example/s.json', type: 0 as const, autoUpdate: true, customOrder: 0, update: 1 };
  let settingsRows = [settingsSub7];
  let settingsFailList = false;
  let settingsWriteCount = 0;
  (globalThis as Record<string, unknown>).__rulesSubParity = {
    list: async () => {
      if (settingsFailList) throw new Error('rule-sub.list failed');
      return settingsRows.slice();
    },
    save: async (draft: { id?: number; name: string; url: string; type: number; autoUpdate: boolean; customOrder: number }) => {
      settingsWriteCount += 1;
      settingsFailList = true;
      const saved = { id: 8, ...draft, update: 1 };
      settingsRows = settingsRows.concat([saved]);
      return saved;
    },
    del: async (id: number) => {
      settingsWriteCount += 1;
      settingsFailList = true;
      settingsRows = settingsRows.filter((row) => row.id !== id);
    },
  };
  const settingsHooks = registerStrictHarmonyHooks({
    specifiers: {
      '../application/RulesManagementGateway': `export class RulesManagementGateway {
        observeWrites() {}
        mutationSnapshot() { return { generation: 0, busy: false, confirmation: 'confirmed', label: '', method: '', message: '', blocked: false, canRetryOriginal: false, writeStage: 'core' }; }
        async recoverMutation() { return this.mutationSnapshot(); }
        async listReplaceRules() { return []; }
        async listTxtTocRules() { return []; }
        async listDictRules() { return []; }
        async listRuleSubscriptions() { return globalThis.__rulesSubParity.list(); }
        async saveRuleSubscription(draft) { return globalThis.__rulesSubParity.save(draft); }
        async deleteRuleSubscription(id) { return globalThis.__rulesSubParity.del(id); }
      }`,
      '../../../app/ReaderWriteEvidence': 'export class ReaderWriteEvidence { confirmed() {} }',
    },
    suffixes: {
      '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner?.__current === true; } }',
    },
    loadEts: true,
    stripEtsDecorators: true,
  });
  try {
    const { RulesManagementPresentation } =
      await import('../../entry/src/main/ets/features/settings/presentation/RulesManagementPresentation.ets');
    const presentation = new RulesManagementPresentation();
    presentation.open({ __current: true } as never, 'settings-parity', () => true);
    while (presentation.snapshot.busy) await flushAsyncReads();
    assert.deepEqual(presentation.snapshot.subscriptions.map((s: { id: number }) => s.id), [7]);

    await presentation.saveRuleSubscription({
      name: 'Sub 8', url: 'https://sub8.example/s.json', type: 0, autoUpdate: true, customOrder: 0,
    }, 'settings-parity');
    assert.deepEqual(presentation.snapshot.subscriptions.map((s: { id: number }) => s.id), [7, 8]);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(presentation.snapshot.message, '已保存，列表刷新失败');

    presentation.deleteRuleSubscription(7, 'settings-parity');
    while (presentation.snapshot.busy) await flushAsyncReads();
    assert.deepEqual(presentation.snapshot.subscriptions.map((s: { id: number }) => s.id), [8]);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(presentation.snapshot.message, '已删除，列表刷新失败');

    settingsFailList = false;
    await presentation.refreshLists('settings-parity', presentation.snapshot.readGeneration);
    assert.equal(settingsWriteCount, 2);
    assert.equal(presentation.snapshot.refreshFailed, false);
  } finally {
    settingsHooks.deregister();
    delete (globalThis as Record<string, unknown>).__rulesSubParity;
  }
});

test('U05 production wiring: SourceOrchestrator.checkSession survives detach/sheet-close, merges sources, and terminates on stop/library-reset/shutdown', async () => {
  const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts');
  const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');

  const srcA = { sourceId: 'https://orch-a.example/', name: 'OrchA', baseUrl: 'https://orch-a.example/', enabled: true, category: 'novel' as const, group: '', sourceVersion: 'v1', hasExplore: true };
  const srcB = { sourceId: 'https://orch-b.example/', name: 'OrchB', baseUrl: 'https://orch-b.example/', enabled: true, category: 'novel' as const, group: '', sourceVersion: 'v1', hasExplore: true };
  const srcC = { sourceId: 'https://orch-c.example/', name: 'OrchC', baseUrl: 'https://orch-c.example/', enabled: true, category: 'novel' as const, group: '', sourceVersion: 'v1', hasExplore: true };

  const dispatches: Array<{ sourceId: string; current: () => boolean; resolve: (o: unknown) => void; reject: (e: Error) => void }> = [];
  const waitDispatch = async (sourceId: string): Promise<typeof dispatches[number]> => {
    for (let i = 0; i < 40; i += 1) {
      const found = dispatches.find((d) => d.sourceId === sourceId);
      if (found) return found;
      await flushAsyncReads();
    }
    throw new Error(`timeout waiting for dispatch ${sourceId}`);
  };

  let reloadCalls = 0;
  const owner = {
    ...createOwner(),
    loadSources: async () => [srcA, srcB, srcC],
    checkSource: (sourceId: string, current: () => boolean) =>
      new Promise((resolve, reject) => {
        dispatches.push({ sourceId, current, resolve, reject });
      }),
  };
  const origLoadSources = owner.loadSources;
  owner.loadSources = async () => {
    reloadCalls += 1;
    return origLoadSources();
  };

  const orch = new SourceOrchestrator(owner as never);
  orch.attach('id-u05', () => true, () => {});
  await flushAsyncReads();

  const session = orch.checkSession();
  session.open([srcA.sourceId, srcB.sourceId, srcC.sourceId], orch.current().sources);
  const viewSnaps: Array<{ running: boolean; done: number; passed: number }> = [];
  const listener = (s: { running: boolean; summary: { done: number; passed: number } }) => {
    viewSnaps.push({ running: s.running, done: s.summary.done, passed: s.summary.passed });
  };
  session.attachView(listener);
  session.setCfgOpen(true);
  session.setConfig({ depthIndex: 1, mode: 'search' });
  session.setFilter('all');

  const runPromise = session.start();
  const dA = await waitDispatch(srcA.sourceId);
  const dB = await waitDispatch(srcB.sourceId);

  // Close sheet & leave source page: batch MUST keep dispatching C after A completes
  session.detachView(listener);
  orch.detach('id-u05');
  assert.equal(dB.current(), true);

  dA.resolve({ sourceId: srcA.sourceId, traceId: 't-a', available: true, durationMs: 10, logs: [], report: { verdict: 'pass', ruleDigest: 'v1', steps: [] } });
  const dC = await waitDispatch(srcC.sourceId);
  assert.equal(dC.current(), true);
  assert.equal(session.snapshot().summary.done, 1);
  assert.equal(session.snapshot().running, true);

  // Re-enter page & reopen sheet with same targets -> restores live progress
  orch.attach('id-u05-2', () => true, () => {});
  const reloadsBeforeFinish = reloadCalls;
  session.open([srcA.sourceId, srcB.sourceId, srcC.sourceId], [srcA, srcB, srcC]);
  const reattached = session.attachView(listener);
  assert.equal(reattached.running, true);
  assert.equal(reattached.summary.done, 1);
  assert.equal(reattached.summary.passed, 1);
  assert.equal(reattached.items[1].active, true);
  assert.equal(reattached.items[2].active, true);

  dB.resolve({ sourceId: srcB.sourceId, traceId: 't-b', available: true, durationMs: 10, logs: [], report: { verdict: 'pass', ruleDigest: 'v1', steps: [] } });
  dC.resolve({ sourceId: srcC.sourceId, traceId: 't-c', available: true, durationMs: 10, logs: [], report: { verdict: 'pass', ruleDigest: 'v1', steps: [] } });
  await runPromise;

  assert.equal(session.snapshot().running, false);
  assert.equal(session.snapshot().summary.passed, 3);
  assert.ok(reloadCalls > reloadsBeforeFinish, 'onRunCompleted reloads when attached');

  // Stop + library reset + runtime close retire active check sessions cleanly
  dispatches.length = 0;
  const run2 = session.start();
  const dA2 = await waitDispatch(srcA.sourceId);
  const dB2 = await waitDispatch(srcB.sourceId);
  session.stop();
  assert.equal(dA2.current(), false);
  assert.equal(dB2.current(), false);
  dA2.reject(new Error('stopped A'));
  dB2.reject(new Error('stopped B'));
  await run2;
  assert.equal(dispatches.some((d) => d.sourceId === srcC.sourceId), false);

  dispatches.length = 0;
  const run3 = session.start();
  const dA3 = await waitDispatch(srcA.sourceId);
  const dB3 = await waitDispatch(srcB.sourceId);
  flushRegisteredLibraryCaches(undefined, owner);
  assert.equal(session.snapshot().retired, true);
  assert.equal(dA3.current(), false);
  dA3.reject(new Error('retired A'));
  dB3.reject(new Error('retired B'));
  await run3;

  // Shutdown via readerForegroundWork(owner).close()
  dispatches.length = 0;
  const session2 = orch.checkSession();
  session2.open([srcA.sourceId, srcB.sourceId], [srcA, srcB]);
  const run4 = session2.start();
  const dA4 = await waitDispatch(srcA.sourceId);
  const dB4 = await waitDispatch(srcB.sourceId);
  readerForegroundWork(owner).close();
  assert.equal(session2.snapshot().retired, true);
  assert.equal(dA4.current(), false);
  dA4.reject(new Error('shutdown A'));
  dB4.reject(new Error('shutdown B'));
  await run4;
});
