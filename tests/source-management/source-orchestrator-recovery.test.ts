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
  ['../../settings/application/RulesManagementGateway', `export class RulesMutationError extends Error {}
  export class RulesManagementGateway {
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
      if (checkDuplicate) await checkDuplicate(draft.id ?? Date.now());
      if (this.owner.saveRuleSubscription) return this.owner.saveRuleSubscription(draft);
      return { id: draft.id ?? 1, ...draft, update: draft.update ?? 0 };
    }
    async deleteRuleSubscription(id, prepare) {
      if (prepare) await prepare();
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
  ['./SourceGateway', `export const MAX_SOURCE_UPDATE_BATCH_ITEMS = 5000;
  export class SourceGateway {
    constructor(owner) { this.owner = owner; }
    originalMutationSnapshot() { return globalThis.__sourceOrchTest.snapshot(); }
    async loadSources() { if (this.owner.loadSources) return this.owner.loadSources(); return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false }]; }
    async loadSourceGroupCatalog() { return globalThis.__sourceOrchTest.nextCatalog?.() ?? { revision: 1, groups: [] }; }
    async updateSource(sourceId, params) { return this.owner.updateSource?.(sourceId, params); }
    async updateSourcesBatch(updates, current) {
      if (!this.owner.updateSourcesBatch) throw new Error('test owner must implement updateSourcesBatch for multi-source toggles');
      return this.owner.updateSourcesBatch(updates, current);
    }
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
    prepareGroupedSourceDocument(text) {
      if (this.owner.prepareGroupedSourceDocument) return this.owner.prepareGroupedSourceDocument(text);
      return { items: [], failures: [], filteredUnsupportedCount: 0 };
    }
    async importBookSourceDocument(text, current) {
      if (this.owner.importBookSourceDocument) return this.owner.importBookSourceDocument(text, current);
      return { importedCount: 0, sourceIds: [], failedCount: 0, failures: [] };
    }
    async saveEditableSource(sourceId, draft, identifyOriginal, current) {
      if (this.owner.saveEditableSource) return this.owner.saveEditableSource(sourceId, draft, identifyOriginal, current);
    }
    async overwriteSubscriptionSource(sourceId, candidate, expectedVersion, current) {
      if (this.owner.overwriteSubscriptionSource) return this.owner.overwriteSubscriptionSource(sourceId, candidate, expectedVersion, current);
    }
    async readSourceDefinition(sourceId, current) {
      if (this.owner.readSourceDefinition) return this.owner.readSourceDefinition(sourceId, current);
      return undefined;
    }
    async submitLogin(_sourceId, values, _action, responseBody) {
      if (this.owner.submitLogin) return this.owner.submitLogin(_sourceId, values, _action, responseBody);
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

const { SourceOrchestrator, resolveSourceSubscriptionsPaneLoadState, sourceReviewsAfterApply } =
  await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
hooks.deregister();

function createOwner() {
  return {
    __current: true,
    currentLibraryActivationChecker: () => () => true,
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

test('failed login belongs to its own form and closing it retires the old error', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const { ReaderCoreRequestError } = await import('@reader/core-harmony');
  const request = Promise.withResolvers<never>();
  const owner = {
    ...createOwner(),
    submitLogin: () => request.promise,
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('login-errors', () => true, () => {});
  try {
    await flushAsyncReads();
    const source = host.current().sources[0]!;
    const before = host.current().statusMessage;
    const form = (await host.beginLogin('login-errors', source))!;
    const submitted = host.submitLogin('login-errors', form);
    await flushAsyncReads();
    assert.equal(host.current().loginForm?.submitting, true);
    request.reject(new ReaderCoreRequestError({
      protocolVersion: 1, requestId: 1, type: 'error',
      error: {
        code: 'INVALID_PARAMS', message: 'sensitive-raw-script', retryable: false,
        details: { reason: 'SOURCE_LOGIN_JS_FAILED', stage: 'loginUrl', category: 'SYNTAX',
          message: 'source login JavaScript syntax error' },
      },
    }));
    await assert.rejects(submitted);
    assert.equal(host.current().loginForm?.submitting, false);
    assert.match(host.current().loginForm?.errorMessage ?? '', /loginUrl.*SYNTAX/);
    assert.doesNotMatch(host.current().loginForm?.errorMessage ?? '', /sensitive-raw-script/);
    assert.equal(host.current().statusMessage, before);
    host.cancelLogin();
    assert.equal(host.current().loginForm, undefined);
    const reopened = await host.beginLogin('login-errors', source);
    assert.equal(reopened?.errorMessage, undefined);
  } finally {
    host.detach('login-errors');
  }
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
  assert.equal(applied, 'applied');
  assert.deepEqual(sourceReviewsAfterApply([review], review.plan!.planId, applied), []);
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

test('H20: SourceOrchestrator.refreshCatalog accepts lower post-restore revision and drops out-of-order stale responses', async t => {
  const shared = globalThis as Record<string, unknown>;
  const previousFixture = shared.__sourceOrchTest;
  t.after(() => { shared.__sourceOrchTest = previousFixture; });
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

test('M25: clearLibraryActivationCacheResets(owner) unregisters SourceOrchestrator cache reset callback', async t => {
  const shared = globalThis as Record<string, unknown>;
  const previousFixture = shared.__sourceOrchTest;
  t.after(() => { shared.__sourceOrchTest = previousFixture; });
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
    await orchestrator.setEnabled('r6-list', ['source-1'], false, false, { 'source-1': 'v1' });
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
    await orchestrator.setEnabled('late-catalog', ['src-1'], false, false, { 'src-1': 'v1' });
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
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
    },
    async updateSource() { notify(); throw new Error('explicit update failed'); },
  };
  const orchestrator = new SourceOrchestrator(owner as never);
  orchestrator.attach('delayed-list', () => true, () => {});
  try {
    await orchestrator.setEnabled('delayed-list', ['src-1'], false, false, { 'src-1': 'v1' });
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

test('setEnabled uses atomic source.update.batch for multi-source toggles, deduplicates ids, and honors suppressSuccessStatus', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failOnSecond = true;
  const batchPayloads: string[][] = [];
  const owner = {
    ...createOwner(),
    async loadSources() {
      return [
        { sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
        { sourceId: 'src-2', name: 'Source 2', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
        { sourceId: 'src-3', name: 'Source 3', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
      ];
    },
    async updateSourcesBatch(updates: Array<{ sourceId: string; enabled: boolean }>) {
      batchPayloads.push(updates.map(u => u.sourceId));
      if (failOnSecond && updates.some(u => u.sourceId === 'src-2')) {
        currentSnapshot = { blocked: true, method: 'source.update.batch', message: 'pending core receipt' };
        throw new Error('update failed on src-2');
      }
      return { updated: updates.length, changed: updates.length, updatedVersions: {} };
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('batch-toggle', () => true, () => {});
  try {
    await flushAsyncReads();

    const rolledBack = await host.setEnabled('batch-toggle', ['src-1', 'src-2', 'src-3'], false, true,
      { 'src-1': 'v1', 'src-2': 'v1', 'src-3': 'v1' });
    assert.deepEqual(rolledBack.updatedIds, []);
    assert.equal(rolledBack.failedCount, 3);
    assert.equal(rolledBack.blocked, true);
    assert.equal(rolledBack.errorMessage, 'update failed on src-2');
    assert.deepEqual(batchPayloads, [['src-1', 'src-2', 'src-3']]);
    assert.equal(host.current().statusKind, 'warning');

    failOnSecond = false;
    currentSnapshot = { blocked: false, method: '', message: '' };
    batchPayloads.length = 0;
    const quiet = await host.setEnabled('batch-toggle', ['src-1', 'src-1', 'src-2'], true, true,
      { 'src-1': 'v1', 'src-2': 'v1' });
    assert.deepEqual(quiet, { updatedIds: ['src-1', 'src-2'], failedCount: 0, blocked: false });
    assert.deepEqual(batchPayloads, [['src-1', 'src-2']]);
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
      assert.equal(driftedUndo.diagnosticCode, 'SOURCE_VERSION_DRIFT');
      assert.match(driftedUndo.errorMessage ?? '', /重新读取/);
      assert.doesNotMatch(driftedUndo.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);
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
    assert.equal((await host.editGroupWithOutcome('edit-group', { action: 'create', nameDraft: 'New' })).ok, false);
    assert.match(host.current().statusMessage, /请先读取分组目录/);
    assert.deepEqual(mutated, []);

    allowCatalog = true;
    await host.refreshCatalog('edit-group');
    assert.equal((await host.editGroupWithOutcome('edit-group', { action: 'create', nameDraft: '   ' })).ok, false);
    assert.match(host.current().statusMessage, /请输入分组名称/);
    assert.equal((await host.editGroupWithOutcome('edit-group', { action: 'create', nameDraft: '全部分组' })).ok, false);
    assert.match(host.current().statusMessage, /系统保留名称/);
    assert.equal((await host.editGroupWithOutcome('edit-group', { action: 'rename', groupId: 'g1', nameDraft: 'Second' })).ok, false);
    assert.match(host.current().statusMessage, /已存在同名分组/);
    assert.deepEqual(mutated, []);

    // Renaming a group to its own trimmed name is allowed and omits assign fields.
    assert.equal((await host.editGroupWithOutcome('edit-group', { action: 'rename', groupId: 'g1', nameDraft: ' Existing ' })).ok, true);
    assert.deepEqual(mutated[0], {
      action: 'rename', expectedRevision: 5, groupId: 'g1', name: 'Existing',
      targetGroupId: undefined, sourceIds: undefined,
    });

    // Assigning deduplicates sourceIds and maps groupId to targetGroupId.
    assert.equal((await host.editGroupWithOutcome('edit-group', { action: 'assign', groupId: 'g2', sourceIds: ['s1', 's1', 's2'] })).ok, true);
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
    await assert.rejects(host.beginLogin('h3-misc', src),
      (error: Error): boolean => error.message === '当前书源未配置登录入口');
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

    const ok = (await host.editGroupWithOutcome('single-emit', { action: 'rename', groupId: 'g1', nameDraft: 'Renamed' })).ok;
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
    assert.equal(drift.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(drift.errorMessage ?? '', /重新读取/);
    assert.doesNotMatch(drift.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);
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
      expected: host.current().subscriptions[0],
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

for (const queuedWriteMs of [149, 300]) {
  test(`single-row toggles confirm independently and share readback when B takes ${queuedWriteMs}ms`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    currentSnapshot = { blocked: false, method: '', message: '' };
    const sources = ['a', 'b'].map(sourceId => ({
      sourceId, name: sourceId, enabled: true, sourceVersion: 'v1', group: '', hasExplore: false,
    }));
    const writeA = Promise.withResolvers<void>();
    const writeB = Promise.withResolvers<void>();
    const heldReadback = Promise.withResolvers<void>();
    const events: string[] = [];
    const errors: string[] = [];
    let notify: () => void = () => assert.fail('source observer was not attached');
    let loadCalls = 0;
    const owner = {
      ...createOwner(),
      observeSourceManagementChanges(callback: () => void) {
        notify = callback;
        return () => {};
      },
      async loadSources() {
        if (++loadCalls === 1) return sources;
        events.push('readback');
        await heldReadback.promise;
        throw new Error('source list unavailable');
      },
      async updateSource(sourceId: string, patch: { expectedSourceVersion?: string }) {
        assert.equal(patch.expectedSourceVersion, 'v1');
        events.push(`write-${sourceId}`);
        await (sourceId === 'a' ? writeA.promise : writeB.promise);
        notify();
        return `v2-${sourceId}`;
      },
    };
    const host = new SourceOrchestrator(owner as never);
    host.attach('row-toggle', () => true, snap => {
      if (snap.listReadFailed) errors.push(snap.statusMessage);
    });
    const writes: Array<Promise<unknown>> = [];
    try {
      await flushAsyncReads();
      const toggleA = host.setEnabled('row-toggle', ['a'], false, false, { a: 'v1' }, false);
      writes.push(toggleA);
      await flushAsyncReads();
      assert.deepEqual(events, ['write-a']);
      const toggleB = host.setEnabled('row-toggle', ['b'], false, false, { b: 'v1' }, false);
      writes.push(toggleB);
      await flushAsyncReads();
      assert.deepEqual(events, ['write-a'], 'B stays in the original serial writer until A acknowledges');
      assert.deepEqual(host.current().sources.map(row => row.enabled), [true, true]);

      writeA.resolve();
      assert.deepEqual((await toggleA).updatedVersions, { a: 'v2-a' });
      await flushAsyncReads();
      assert.deepEqual(events, ['write-a', 'write-b']);
      assert.deepEqual(host.current().sources.map(row => [row.enabled, row.sourceVersion]), [
        [false, 'v2-a'], [true, 'v1'],
      ]);

      t.mock.timers.tick(queuedWriteMs);
      await flushAsyncReads();
      assert.equal(loadCalls, 1, 'the notified list must remain unread while B is writing');
      writeB.resolve();
      assert.deepEqual((await toggleB).updatedVersions, { b: 'v2-b' });
      t.mock.timers.tick(1);
      await flushAsyncReads();
      assert.equal(loadCalls, 1, 'A and B use the same pending notification schedule');
      assert.deepEqual(host.current().sources.map(row => [row.enabled, row.sourceVersion]), [
        [false, 'v2-a'], [false, 'v2-b'],
      ]);
      t.mock.timers.tick(149);
      await flushAsyncReads();
      assert.deepEqual(events, ['write-a', 'write-b', 'readback']);
      assert.deepEqual(errors, [], 'readback is still held');

      heldReadback.resolve();
      await flushAsyncReads();
      assert.deepEqual(errors, ['已更新 2 个书源，列表刷新失败：source list unavailable']);
      assert.deepEqual(host.current().sources.map(row => [row.enabled, row.sourceVersion]), [
        [false, 'v2-a'], [false, 'v2-b'],
      ]);
    } finally {
      writeA.resolve();
      writeB.resolve();
      heldReadback.resolve();
      await Promise.allSettled(writes);
      host.detach('row-toggle');
    }
  });
}

test('a toggle acknowledged after reattach refreshes the new catalog without publishing its ACK or an older list read', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  currentSnapshot = { blocked: false, method: '', message: '' };
  const written = Promise.withResolvers<void>();
  const replacingRead = Promise.withResolvers<void>();
  const before = { sourceId: 'a', name: 'Before reopen', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false };
  const replacement = { ...before, name: 'Replacement read' };
  const confirmed = { ...replacement, enabled: false, sourceVersion: 'v2' };
  let reads = 0;
  let dispatched = false;
  const owner = {
    ...createOwner(),
    async loadSources() {
      ++reads;
      if (reads === 1) return [before];
      if (reads === 2) {
        await replacingRead.promise;
        return [replacement];
      }
      return [confirmed];
    },
    async updateSource() {
      dispatched = true;
      await written.promise;
      return 'v2';
    },
  };
  const host = new SourceOrchestrator(owner as never);
  const identity = 'source-route';
  host.attach(identity, () => true, () => {});
  let write: Promise<unknown> | undefined;
  try {
    await flushAsyncReads();
    write = host.setEnabled(identity, ['a'], false, false, { a: 'v1' }, false);
    await flushAsyncReads();
    assert.equal(dispatched, true);
    host.detach(identity);
    host.attach(identity, () => true, () => {});
    await flushAsyncReads();
    assert.equal(reads, 2);
    written.resolve();
    assert.deepEqual(await write, { updatedIds: ['a'], updatedVersions: { a: 'v2' }, failedCount: 0, blocked: false });
    assert.deepEqual(host.current().sources, [before], 'the old receipt must not directly update the new lease');

    replacingRead.resolve();
    await flushAsyncReads();
    assert.deepEqual(host.current().sources, [before], 'the list read started before the write confirmation cannot publish');
    t.mock.timers.tick(150);
    await flushAsyncReads();
    assert.deepEqual(host.current().sources, [confirmed], 'a fresh current-lease read must reflect the committed write');
    assert.equal(reads, 3);
  } finally {
    written.resolve();
    replacingRead.resolve();
    await write;
    host.detach(identity);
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

    // Reload reveals the import failure from step 2. A list error belongs
    // to the subscriptions pane and must not replace that unrelated status.
    failList = false;
    await host.reload('r1f-sub-retry');
    failSubscriptions = true;
    await host.loadSubscriptions('r1f-sub-retry');
    assert.equal(host.current().statusMessage, 'unrelated import error');
    assert.equal(host.current().subscriptionListReadError, 'subscription network timeout');

    // 4. Start with no prior global status so this failure owns the banner.
    // A newer unrelated error must survive the same retry.
    host.detach('r1f-sub-retry');
    host.attach('r1f-sub-retry', () => true, () => {});
    await flushAsyncReads();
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

    await host.deleteSubscription('sub-delete-readback-fail', 7, sub7);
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
      expected: sub7Before,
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
      if (delListCall === 3) return [sub7Before]; // admitted delete rechecks the selected row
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

    await delHost.deleteSubscription('sub-stale-delete', 7, sub7Before);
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
      '../application/RulesManagementGateway': `export class RulesMutationError extends Error {
        constructor(message, writeUncertain, coreRejected = false) {
          super(message);
          this.writeUncertain = writeUncertain;
          this.coreRejected = coreRejected;
        }
      }
      export class RulesManagementGateway {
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
    const { RulesManagementPresentation, projectRulesRecoveryNotice } =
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
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已保存，列表刷新失败');

    presentation.deleteRuleSubscription(7, 'settings-parity');
    while (presentation.snapshot.busy) await flushAsyncReads();
    assert.deepEqual(presentation.snapshot.subscriptions.map((s: { id: number }) => s.id), [8]);
    assert.equal(presentation.snapshot.refreshFailed, true);
    assert.equal(projectRulesRecoveryNotice(presentation.snapshot).view.message, '已删除，列表刷新失败');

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

test('Audit A 1.2: deleteSources removes confirmed deletions before refreshAfterMutation, blocks stale readback/re-writes, and offers read-only retry', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;

  const src1 = { sourceId: 'src-1', name: 'Source 1', baseUrl: 'https://s1.example', enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: 'v1' };
  const src2 = { sourceId: 'src-2', name: 'Source 2', baseUrl: 'https://s2.example', enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: 'v2' };

  let deleteWrites = 0;
  let toggleWrites = 0;
  let groupWrites = 0;
  let loadMode: 'initial' | 'stale-slow' | 'post-fail' | 'recovered' = 'initial';
  const staleStarted = Promise.withResolvers<void>();
  const releaseStale = Promise.withResolvers<Array<typeof src1>>();
  const postReadStarted = Promise.withResolvers<void>();
  const releasePostRead = Promise.withResolvers<void>();
  let catalogState = {
    version: 1,
    revision: 4,
    groups: [{ groupId: 'g1', name: 'G1' }],
    memberships: [
      { sourceId: 'src-1', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-2', groupId: 'g1', locallyAssigned: true },
    ],
  };
  fixture.nextCatalog = () => catalogState;

  const owner = {
    ...createOwner(),
    async loadSources() {
      if (loadMode === 'initial') return [src1, src2];
      if (loadMode === 'stale-slow') {
        staleStarted.resolve();
        return releaseStale.promise;
      }
      if (loadMode === 'post-fail') {
        postReadStarted.resolve();
        await releasePostRead.promise;
        throw new Error('source.list readback timeout');
      }
      return [src2];
    },
    async deleteSources(ids: string[]) {
      deleteWrites += 1;
      assert.deepEqual(ids, ['src-1']);
      loadMode = 'post-fail';
      return { deletedCount: 1, cookieCleanupFailures: 0 };
    },
    async updateSource() {
      toggleWrites += 1;
      return 'v-new';
    },
    async mutateSourceGroup(input: Record<string, unknown>) {
      groupWrites += 1;
      return { version: 1, revision: (input.expectedRevision as number) + 1, action: input.action, groupId: 'g1', affectedSourceIds: [] };
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('audit-12-delete', () => true, () => {});
  try {
    await flushAsyncReads();
    assert.deepEqual(host.current().sources.map((s) => s.sourceId), ['src-1', 'src-2']);

    const checkSession = host.checkSession();
    checkSession.open(['src-1', 'src-2'], host.current().sources);
    assert.deepEqual(checkSession.snapshot().items.map((i) => i.source.sourceId), ['src-1', 'src-2']);

    // Start an in-flight pre-write reload that will resolve late with pre-delete rows.
    loadMode = 'stale-slow';
    const pendingStaleReload = host.reload('audit-12-delete');
    await staleStarted.promise;

    const req = {
      ids: ['src-1'],
      revision: host.current().revision,
      catalogRevision: host.current().catalog?.revision,
      group: 'g1',
      batch: true,
    };
    const pendingDelete = host.deleteSources('audit-12-delete', req);
    await postReadStarted.promise;

    // Immediately upon Core ACK (BEFORE refreshAfterMutation finishes), src-1 MUST already be removed!
    assert.deepEqual(host.current().sources.map((s) => s.sourceId), ['src-2']);
    assert.deepEqual(host.current().catalog?.memberships.map((m) => m.sourceId), ['src-2']);
    assert.ok(host.current().revision > req.revision);
    assert.deepEqual(checkSession.snapshot().items.map((i) => i.source.sourceId), ['src-2']);

    // Now fail post-write readback, then let pre-write stale reload resolve with [src-1, src-2].
    releasePostRead.resolve();
    await pendingDelete;

    assert.deepEqual(host.current().sources.map((s) => s.sourceId), ['src-2']);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /已删除 1 个书源.*列表刷新失败：source\.list readback timeout/);

    releaseStale.resolve([src1, src2]);
    await pendingStaleReload;
    assert.deepEqual(host.current().sources.map((s) => s.sourceId), ['src-2'], 'stale pre-write read must never resurrect src-1');
    assert.equal(host.current().listReadFailed, true);

    // Subsequent actions MUST NOT act on deleted src-1.
    const toggleResult = await host.setEnabled('audit-12-delete', ['src-1'], false);
    assert.deepEqual(toggleResult.updatedIds, []);
    assert.equal(toggleResult.failedCount, 1);
    assert.equal(toggleWrites, 0);

    await host.deleteSources('audit-12-delete', req);
    assert.equal(deleteWrites, 1);

    const assignedDeleted = (await host.editGroupWithOutcome('audit-12-delete', { action: 'assign', groupId: 'g1', sourceIds: ['src-1'] })).ok;
    assert.equal(assignedDeleted, false);
    assert.equal(groupWrites, 0);

    // Read-only retry recovers without resending deleteSources.
    loadMode = 'recovered';
    await host.reload('audit-12-delete');
    assert.equal(deleteWrites, 1);
    assert.equal(host.current().listReadFailed, false);
    assert.deepEqual(host.current().sources.map((s) => s.sourceId), ['src-2']);
  } finally {
    releaseStale.resolve([src1, src2]);
    releasePostRead.resolve();
    host.detach('audit-12-delete');
    fixture.nextCatalog = previousCatalog;
  }
});

test('Audit A 1.3: editGroup patches confirmed create/rename/assign/delete immediately and preserves state with read-only retry on readback failure', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;

  const src1 = { sourceId: 'src-1', name: 'Source 1', baseUrl: 'https://s1.example', enabled: true, enabledExplore: false, category: 'novel' as const, group: undefined, sourceVersion: 'v1' };
  let failList = false;
  let failCatalog = false;
  let groupWrites = 0;
  let serverRevision = 10;
  let serverGroups: Array<{ groupId: string; name: string }> = [];
  let serverMemberships: Array<{ sourceId: string; groupId: string; locallyAssigned: boolean }> = [];
  let postReadHold: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let postReadEntered: ReturnType<typeof Promise.withResolvers<void>> | undefined;

  fixture.nextCatalog = () => {
    if (failCatalog) throw new Error('catalog readback failed');
    return {
      version: 1,
      revision: serverRevision,
      groups: serverGroups.slice(),
      memberships: serverMemberships.slice(),
    };
  };

  const owner = {
    ...createOwner(),
    async loadSources() {
      if (postReadHold !== undefined) {
        postReadEntered?.resolve();
        await postReadHold.promise;
      }
      if (failList) throw new Error('sources readback failed');
      return [{ ...src1, group: serverMemberships[0]?.groupId === 'g-new' ? (serverGroups[0]?.name) : undefined }];
    },
    async mutateSourceGroup(input: Record<string, unknown>) {
      groupWrites += 1;
      serverRevision = (input.expectedRevision as number) + 1;
      if (input.action === 'create') {
        serverGroups = [{ groupId: 'g-new', name: input.name as string }];
        return { version: 1, revision: serverRevision, action: 'create', groupId: 'g-new', affectedSourceIds: [] };
      }
      if (input.action === 'rename') {
        serverGroups = serverGroups.map((g) => g.groupId === input.groupId ? { ...g, name: input.name as string } : g);
        return { version: 1, revision: serverRevision, action: 'rename', groupId: input.groupId as string, affectedSourceIds: [] };
      }
      if (input.action === 'assign') {
        const target = input.targetGroupId as string;
        serverMemberships = [{ sourceId: 'src-1', groupId: target, locallyAssigned: true }];
        return { version: 1, revision: serverRevision, action: 'assign', groupId: target, affectedSourceIds: input.sourceIds as string[] };
      }
      serverGroups = [];
      serverMemberships = serverMemberships.map(m => ({ ...m, groupId: '', locallyAssigned: true }));
      return { version: 1, revision: serverRevision, action: 'delete', groupId: input.groupId as string, affectedSourceIds: serverMemberships.map(m => m.sourceId) };
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('audit-13-group', () => true, () => {});
  try {
    await flushAsyncReads();

    // 1. Create group when both sources & catalog readbacks fail -> confirmed group immediately visible before & after failure!
    failList = true;
    failCatalog = true;
    postReadEntered = Promise.withResolvers<void>();
    postReadHold = Promise.withResolvers<void>();
    const pendingCreate = host.editGroupWithOutcome('audit-13-group', { action: 'create', nameDraft: 'Fantasy' }).then(r => r.ok);
    await postReadEntered.promise;
    assert.equal(host.current().catalog?.revision, 11);
    assert.deepEqual(host.current().catalog?.groups, [{ groupId: 'g-new', name: 'Fantasy' }]);

    postReadHold.resolve();
    postReadHold = undefined;
    assert.equal(await pendingCreate, true);
    assert.equal(host.current().catalog?.revision, 11);
    assert.deepEqual(host.current().catalog?.groups, [{ groupId: 'g-new', name: 'Fantasy' }]);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /分组已保存.*列表刷新失败/);

    // 2. Assign source to Fantasy while only catalog readback fails -> membership & source.group patched, retry surfaces!
    failList = false;
    failCatalog = true;
    assert.equal((await host.editGroupWithOutcome('audit-13-group', { action: 'assign', groupId: 'g-new', sourceIds: ['src-1'] })).ok, true);
    assert.equal(host.current().catalog?.revision, 12);
    assert.deepEqual(host.current().catalog?.memberships, [{ sourceId: 'src-1', groupId: 'g-new', locallyAssigned: true }]);
    assert.equal(host.current().sources[0]?.group, 'Fantasy');
    assert.equal(host.current().listReadFailed, true);
    assert.match(host.current().statusMessage, /分组已保存.*分组目录刷新失败/);

    // 3. Rename Fantasy -> SciFi while sources readback fails -> group name and source.group updated!
    failList = true;
    failCatalog = false;
    assert.equal((await host.editGroupWithOutcome('audit-13-group', { action: 'rename', groupId: 'g-new', nameDraft: 'SciFi' })).ok, true);
    assert.equal(host.current().catalog?.revision, 13);
    assert.deepEqual(host.current().catalog?.groups, [{ groupId: 'g-new', name: 'SciFi' }]);
    assert.equal(host.current().sources[0]?.group, 'SciFi');
    assert.equal(host.current().listReadFailed, true);

    // 4. Read-only retry recovers without re-calling mutateSourceGroup.
    const writesBeforeRetry = groupWrites;
    failList = false;
    failCatalog = false;
    await host.reload('audit-13-group');
    assert.equal(groupWrites, writesBeforeRetry);
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().catalog?.revision, 13);
    assert.equal(host.current().sources[0]?.group, 'SciFi');

    // 5. Delete group while readback fails -> record an explicit local ungroup immediately.
    failList = true;
    failCatalog = true;
    assert.equal((await host.editGroupWithOutcome('audit-13-group', { action: 'delete', groupId: 'g-new' })).ok, true);
    assert.equal(host.current().catalog?.revision, 14);
    assert.deepEqual(host.current().catalog?.groups, []);
    assert.deepEqual(host.current().catalog?.memberships, [{ sourceId: 'src-1', groupId: '', locallyAssigned: true }]);
    assert.equal(host.current().sources[0]?.group, undefined);
    assert.equal(host.current().listReadFailed, true);

    failList = false;
    failCatalog = false;
    await host.reload('audit-13-group');
    assert.equal(groupWrites, writesBeforeRetry + 1);
    assert.equal(host.current().listReadFailed, false);
  } finally {
    postReadHold?.resolve();
    host.detach('audit-13-group');
    fixture.nextCatalog = previousCatalog;
  }
});

for (const importStrategy of ['all', 'fill'] as const) test(
  'Audit A 1.4: saveImport and importSources project confirmed sources without fabricating sourceVersion and preserve pending baseline on readback failure' +
    (importStrategy === 'fill' ? ' (fill)' : ''), async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  let serverCatalogRevision = 8;
  const originalMember = { sourceId: 'https://s1.example', groupId: '', locallyAssigned: false };
  const importedMembers = [
    importStrategy === 'fill' ? originalMember : { ...originalMember, groupId: 'g1', locallyAssigned: true },
    { sourceId: 'https://s2.example', groupId: 'g1', locallyAssigned: true },
  ];
  fixture.nextCatalog = () => {
    if (failList && docImportWrites === 0) throw new Error('catalog readback failed');
    return { version: 1, revision: serverCatalogRevision, groups: [{ groupId: 'g1', name: 'G1' }], memberships: serverCatalogRevision === 8 ? [originalMember] : importedMembers };
  };

  const existingSrc1 = {
    sourceId: 'https://s1.example', name: 'Old S1', baseUrl: 'https://s1.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, sourceVersion: 'a'.repeat(64),
  };
  let failList = false;
  let groupedImportWrites = 0;
  let docImportWrites = 0;
  let serverSources: Array<Record<string, unknown>> = [existingSrc1];

  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failList) throw new Error('import readback unavailable');
      return serverSources;
    },
    async importGroupedSources(items: Array<{ sourceId: string; name: string }>, revision: number,
      strategy: string, target: { groupId: string }) {
      assert.equal(revision, 8);
      assert.equal(strategy, importStrategy);
      assert.deepEqual(target, { groupId: 'g1' });
      groupedImportWrites += 1;
      failList = true;
      serverCatalogRevision = 9;
      serverSources = [
        { ...existingSrc1, name: 'Updated S1', group: strategy === 'all' ? 'G1' : undefined, sourceVersion: 'sha-new-s1' },
        { sourceId: 'https://s2.example', name: 'Added S2', baseUrl: 'https://s2.example', enabled: true, enabledExplore: true, category: 'comic', group: 'G1', sourceVersion: 'sha-new-s2' },
      ];
      return {
        revision: 9,
        addedCount: 1,
        updatedCount: 1,
        failedCount: 0,
        sourceIds: items.map((r) => r.sourceId),
        results: [
          { index: 0, sourceId: 'https://s1.example', status: 'imported', name: 'Updated S1', groupId: strategy === 'all' ? 'g1' : '', locallyAssigned: strategy === 'all' },
          { index: 1, sourceId: 'https://s2.example', status: 'imported', name: 'Added S2', groupId: 'g1', locallyAssigned: true },
        ],
        failures: [],
      };
    },
    async importBookSourceDocument() {
      docImportWrites += 1;
      failList = true;
      serverSources = [
        ...serverSources,
        { sourceId: 'https://s3.example', name: 'Doc S3', baseUrl: 'https://s3.example', enabled: true, enabledExplore: false, category: 'novel', sourceVersion: 'sha-new-s3' },
      ];
      return { importedCount: 1, sourceIds: ['https://s3.example'], failedCount: 0, failures: [] };
    },
    jsonDocuments: {
      selectBookSourceJson: async () => ({
        text: JSON.stringify([{ bookSourceUrl: 'https://s3.example', bookSourceName: 'Doc S3', bookSourceType: 0 }]),
      }),
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('audit-14-import', () => true, () => {});
  try {
    await flushAsyncReads();
    const candidates = [
      { index: 0, sourceId: 'https://s1.example', name: 'Updated S1', category: 'novel' as const, supported: true, bookSource: { bookSourceUrl: 'https://s1.example', bookSourceName: 'Updated S1', enabled: true } },
      { index: 1, sourceId: 'https://s2.example', name: 'Added S2', category: 'comic' as const, supported: true, bookSource: { bookSourceUrl: 'https://s2.example', bookSourceName: 'Added S2', enabled: true, enabledExplore: true } },
    ];
    const outcome = await host.saveImport('audit-14-import', candidates, 8, importStrategy, { groupId: 'g1' },
      false, host.current().revision, { [existingSrc1.sourceId]: existingSrc1.sourceVersion });
    assert.ok(outcome);
    assert.equal(groupedImportWrites, 1);

    // Imported/updated sources must NOT vanish on readback failure, and stale/unconfirmed sourceVersion must NOT be fabricated.
    const snap = host.current();
    assert.equal(snap.listReadFailed, true);
    assert.equal(snap.statusKind, 'error');
    assert.match(snap.statusMessage, /已导入 2 个书源.*列表刷新失败：import readback unavailable/);
    assert.equal(snap.catalog?.revision, 9);
    assert.deepEqual(snap.catalog?.memberships, importedMembers);
    assert.equal(snap.sources[0]?.group, importStrategy === 'all' ? 'G1' : undefined);
    assert.deepEqual(snap.sources.map((s) => s.sourceId), ['https://s1.example', 'https://s2.example']);
    assert.equal(snap.sources[0]?.name, 'Updated S1');
    assert.equal(snap.sources[0]?.sourceVersion, undefined, 'stale pre-overwrite sourceVersion must not linger');
    assert.equal(snap.sources[1]?.name, 'Added S2');
    assert.equal(snap.sources[1]?.group, 'G1');
    assert.equal(snap.sources[1]?.sourceVersion, undefined, 'unconfirmed sourceVersion must never be fabricated');
    assert.deepEqual(snap.pendingBaselineSourceIds, ['https://s1.example', 'https://s2.example']);

    // Creating/re-importing s2 while readback failed must still see s2 and reject duplicate create.
    const dupCreate = await host.saveImport('audit-14-import', [candidates[1]!], 9, 'preserve', undefined, true);
    assert.equal(dupCreate, undefined);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /书源地址已存在/);
    assert.equal(groupedImportWrites, 1);

    // Read-only reload clears pendingBaselineSourceIds and recovers authoritative sourceVersions.
    failList = false;
    await host.reload('audit-14-import');
    assert.equal(groupedImportWrites, 1);
    assert.equal(host.current().listReadFailed, false);
    assert.deepEqual(host.current().pendingBaselineSourceIds, []);
    assert.equal(host.current().sources[0]?.sourceVersion, 'sha-new-s1');
    assert.equal(host.current().sources[1]?.sourceVersion, 'sha-new-s2');

    // Document import path (`importSources`) also projects confirmed additions on readback failure.
    const docSummary = await host.importSources('audit-14-import');
    assert.equal(docSummary?.importedCount, 1);
    assert.equal(docImportWrites, 1);
    assert.equal(host.current().listReadFailed, true);
    assert.deepEqual(host.current().sources.map((s) => s.sourceId), ['https://s1.example', 'https://s2.example', 'https://s3.example']);
    assert.equal(host.current().sources[2]?.name, 'Doc S3');
    assert.equal(host.current().sources[2]?.sourceVersion, undefined);
    assert.deepEqual(host.current().pendingBaselineSourceIds, ['https://s3.example']);

    failList = false;
    await host.reload('audit-14-import');
    assert.equal(docImportWrites, 1);
    assert.deepEqual(host.current().pendingBaselineSourceIds, []);
    assert.equal(host.current().sources[2]?.sourceVersion, 'sha-new-s3');
  } finally {
    host.detach('audit-14-import');
    fixture.nextCatalog = previousCatalog;
  }
});

test('Audit A 1.5: saveEditor applies confirmed edited fields immediately on Core ACK and keeps edits with read-only retry on readback failure', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failList = false;
  let saveWrites = 0;
  let serverSource = {
    sourceId: 'https://s1.example', name: 'Old Name', baseUrl: 'https://s1.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, group: 'OldGroup', sourceVersion: 'sha-old',
  };

  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failList) throw new Error('editor readback offline');
      return [serverSource];
    },
    async saveEditableSource(sourceId: string, draft: string) {
      assert.equal(sourceId, 'https://s1.example');
      saveWrites += 1;
      const parsed = JSON.parse(draft) as Record<string, unknown>;
      serverSource = {
        ...serverSource,
        name: parsed.bookSourceName as string,
        group: parsed.bookSourceGroup as string,
        enabled: parsed.enabled as boolean,
        sourceVersion: 'sha-edited',
      };
      failList = true;
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('audit-15-editor', () => true, () => {});
  try {
    await flushAsyncReads();
    assert.equal(host.current().sources[0]?.name, 'Old Name');
    assert.equal(host.current().sources[0]?.sourceVersion, 'sha-old');

    const draft = JSON.stringify({
      bookSourceUrl: 'https://s1.example',
      bookSourceName: 'New Edited Name',
      bookSourceGroup: 'NewGroup',
      bookSourceType: 0,
      enabled: false,
      enabledExplore: false,
    });
    const ok = await host.saveEditor('audit-15-editor', 'https://s1.example', draft);
    assert.equal(ok, true, 'saveEditor must report write acceptance even when readback fails');
    assert.equal(saveWrites, 1);

    const after = host.current();
    assert.equal(after.sources[0]?.name, 'New Edited Name');
    assert.equal(after.sources[0]?.group, 'NewGroup');
    assert.equal(after.sources[0]?.enabled, false);
    assert.equal(after.sources[0]?.sourceVersion, undefined, 'stale pre-edit sourceVersion must be cleared');
    assert.deepEqual(after.pendingBaselineSourceIds, ['https://s1.example']);
    assert.equal(after.listReadFailed, true);
    assert.equal(after.statusKind, 'error');
    assert.match(after.statusMessage, /书源已保存.*列表刷新失败：editor readback offline/);

    // Read-only retry recovers authoritative sourceVersion without re-saving.
    failList = false;
    await host.reload('audit-15-editor');
    assert.equal(saveWrites, 1);
    assert.equal(host.current().listReadFailed, false);
    assert.deepEqual(host.current().pendingBaselineSourceIds, []);
    assert.equal(host.current().sources[0]?.name, 'New Edited Name');
    assert.equal(host.current().sources[0]?.sourceVersion, 'sha-edited');
  } finally {
    host.detach('audit-15-editor');
  }
});

test('Audit A 1.6: submitLogin preserves listReadError and read-only retry when post-login reload fails', async () => {
  loginCalls.length = 0;
  clearReportCalls.length = 0;
  rememberedLogins.length = 0;
  currentSnapshot = { blocked: false, method: '', message: '' };
  phase1Request = undefined;

  let failReload = false;

  let updateRelease: (() => void) | undefined;
  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failReload) throw new Error('post-login list readback timeout');
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false }];
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('audit-16-login', () => true, () => {});
  try {
    await flushAsyncReads();
    const form = await orchForm(host, 'audit-16-login');
    failReload = true;
    const outcome = await host.submitLogin('audit-16-login', form);
    assert.ok(outcome);
    assert.equal(loginCalls.length, 1);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /登录请求已完成.*列表刷新失败：post-login list readback timeout/);

    // Read-only retry clears listReadFailed without re-submitting login.
    failReload = false;
    await host.reload('audit-16-login');
    assert.equal(loginCalls.length, 1);
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().statusKind, 'success');
    assert.equal(host.current().statusMessage, '登录请求已完成');
  } finally {
    host.detach('audit-16-login');
  }
});

async function orchForm(host: InstanceType<typeof SourceOrchestrator>, identity: string) {
  const form = await host.login(identity, { sourceId: 'src-1', name: 'Source 1', enabled: true, group: '', hasExplore: false } as never);
  assert.ok(form);
  return host.loginValue(form, 'user', 'alice');
}

test('Charter §3 6-point batch eligibility rejects drifted scope/version across delete, editGroup, batch toggle, and import/conflict overwrite with 0 writes', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;

  let srcAVersion = 'a'.repeat(64);
  let srcBVersion = 'b'.repeat(64);
  let catalogState = {
    version: 1,
    revision: 20,
    groups: [{ groupId: 'g1', name: 'G1' }, { groupId: 'g2', name: 'G2' }],
    memberships: [
      { sourceId: 'src-a', groupId: 'g1', locallyAssigned: true },
      { sourceId: 'src-b', groupId: 'g2', locallyAssigned: true },
    ],
  };
  fixture.nextCatalog = () => catalogState;

  let deleteCalls = 0;
  let groupCalls = 0;
  let toggleCalls = 0;
  let importCalls = 0;
  let overwriteCalls = 0;

  const owner = {
    ...createOwner(),
    async loadSources() {
      return [
        { sourceId: 'src-a', name: 'A', baseUrl: 'https://a.example', enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: srcAVersion },
        { sourceId: 'src-b', name: 'B', baseUrl: 'https://b.example', enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G2', sourceVersion: srcBVersion },
      ];
    },
    async deleteSources(ids: string[]) {
      deleteCalls += 1;
      return { deletedCount: ids.length, cookieCleanupFailures: 0 };
    },
    async mutateSourceGroup(input: Record<string, unknown>) {
      groupCalls += 1;
      return { version: 1, revision: (input.expectedRevision as number) + 1, action: input.action, groupId: input.groupId ?? input.targetGroupId ?? 'g1', affectedSourceIds: input.sourceIds ?? [] };
    },
    async updateSource(id: string, patch: { enabled?: boolean; expectedSourceVersion?: string }) {
      toggleCalls += 1;
      const next = patch.enabled === false ? 'c'.repeat(64) : 'd'.repeat(64);
      if (id === 'src-a') srcAVersion = next;
      else if (id === 'src-b') srcBVersion = next;
      return next;
    },
    async importGroupedSources(items: Array<{ sourceId: string }>, revision: number) {
      importCalls += 1;
      return { revision: revision + 1, addedCount: 0, updatedCount: items.length, failedCount: 0, sourceIds: items.map((i) => i.sourceId), results: [], failures: [] };
    },
    async overwriteSubscriptionSource() {
      overwriteCalls += 1;
    },
    async previewSourceSubscription() {
      return {
        subscriptionId: 1, planId: 'p1', remoteDigest: 'a'.repeat(64), expiresAt: Date.now() + 60000,
        targetKind: 'bookSource',
        changes: [{ sourceId: 'src-a', name: 'A', kind: 'conflict' }],
      };
    },
    async readSourceDefinition(sourceId: string) {
      return { sourceId, sourceVersion: srcAVersion, hasRawBookSource: true, text: '{}', identity: 'id' };
    },
    jsonDocuments: {
      loadOnlineJsonDocument: async () => ({
        text: JSON.stringify([{ bookSourceUrl: 'https://a.example', bookSourceName: 'A' }]),
      }),
    },
    prepareGroupedSourceDocument: () => ({
      items: [{ index: 0, sourceId: 'src-a', name: 'A', category: 'novel', supported: true, bookSource: { bookSourceUrl: 'https://a.example', bookSourceName: 'A' } }],
      failures: [],
      filteredUnsupportedCount: 0,
    }),
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('charter-6pt', () => true, () => {});
  try {
    await flushAsyncReads();
    const initialListRev = host.current().revision;
    const initialCatRev = host.current().catalog!.revision;

    // 1. deleteSources: target outside filtered group (src-b is in g2, request says g1) -> 0 writes!
    await host.deleteSources('charter-6pt', {
      ids: ['src-a', 'src-b'],
      revision: initialListRev,
      catalogRevision: initialCatRev,
      group: 'g1',
      batch: true,
    });
    assert.equal(deleteCalls, 0);
    assert.equal(host.current().statusKind, 'error');

    // 2. batch setEnabled: src-a is current, src-b drifted in snapshot -> entire batch rejected with 0 writes (never partial write on src-a)!
    const driftedBatch = await host.setEnabled('charter-6pt', ['src-a', 'src-b'], false, true, {
      'src-a': srcAVersion,
      'src-b': 'stale-b-version',
    });
    assert.equal(toggleCalls, 0);
    assert.deepEqual(driftedBatch.updatedIds, []);
    assert.equal(driftedBatch.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(driftedBatch.errorMessage ?? '', /重新读取/);
    assert.doesNotMatch(driftedBatch.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);

    // Confirm valid batch toggle produces receipt versions, and stale undo is rejected while confirmed undo succeeds.
    const staleVersionForA = 'a'.repeat(64);
    const okToggle = await host.setEnabled('charter-6pt', ['src-a'], false, true, { 'src-a': staleVersionForA });
    assert.equal(toggleCalls, 1);
    assert.equal(okToggle.updatedVersions?.['src-a'], 'c'.repeat(64));
    const staleUndo = await host.setEnabled('charter-6pt', ['src-a'], true, true, { 'src-a': staleVersionForA });
    assert.equal(toggleCalls, 1);
    assert.equal(staleUndo.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(staleUndo.errorMessage ?? '', /重新读取/);
    assert.doesNotMatch(staleUndo.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);
    const validUndo = await host.setEnabled('charter-6pt', ['src-a'], true, true, okToggle.updatedVersions);
    assert.equal(toggleCalls, 2);
    assert.equal(validUndo.updatedVersions?.['src-a'], 'd'.repeat(64));

    // 3. editGroup: stale expectedRevision or missing target groupId or drifted expectedSourceVersions -> 0 writes!
    assert.equal((await host.editGroupWithOutcome('charter-6pt', { action: 'rename', groupId: 'g-missing', nameDraft: 'X' })).ok, false);
    assert.equal((await host.editGroupWithOutcome('charter-6pt', { action: 'assign', groupId: 'g1', sourceIds: ['src-b'], expectedRevision: initialCatRev - 1 })).ok, false);
    assert.equal((await host.editGroupWithOutcome('charter-6pt', { action: 'assign', groupId: 'g1', sourceIds: ['src-a'], expectedSourceVersions: { 'src-a': 'stale' } })).ok, false);
    assert.equal(groupCalls, 0);

    // 4. import overwrite: commitImport with drifted expectedSourceVersions or stale expectedListRevision -> 0 writes!
    const overwriteCandidate = [
      { index: 0, sourceId: 'src-a', name: 'A', category: 'novel' as const, supported: true, bookSource: { bookSourceUrl: 'https://a.example', bookSourceName: 'A' } },
    ];
    await assert.rejects(
      () => host.commitImport('charter-6pt', {
        candidates: overwriteCandidate,
        includedIndexes: [0],
        strategy: 'preserve',
        expectedListRevision: initialListRev, // stale after toggles above!
      }),
      /书源列表已变化/,
    );
    const driftedOverwrite = await host.saveImport(
      'charter-6pt',
      overwriteCandidate,
      host.current().catalog!.revision,
      'preserve',
      undefined,
      false,
      host.current().revision,
      { 'src-a': 'stale-overwrite-version' },
    );
    assert.equal(driftedOverwrite, undefined);
    assert.equal(importCalls, 0);
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().listReadFailed, true);
    assert.doesNotMatch(host.current().statusMessage, /SOURCE_VERSION_DRIFT/);
    assert.match(host.current().statusMessage, /重新读取/);
    await host.reload('charter-6pt');
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().statusMessage, '');

    // 5. Subscription conflict overwrite: previewed at srcAVersion, then srcAVersion mutates before applySubscription -> 0 overwrites!
    const review = await host.previewSubscription('charter-6pt', {
      id: 1, name: 'Sub', url: 'https://sub.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 0,
    });
    assert.equal(review.conflicts.length, 1);
    srcAVersion = 'e'.repeat(64);
    await host.reload('charter-6pt');
    const applied = await host.applySubscription('charter-6pt', review, ['src-a']);
    assert.equal(applied, 'failed');
    assert.equal(sourceReviewsAfterApply([review], review.plan!.planId, applied), undefined);
    assert.equal(overwriteCalls, 0);
    assert.equal(host.current().listReadFailed, true);
    assert.doesNotMatch(host.current().statusMessage, /SOURCE_VERSION_DRIFT/);
    assert.match(host.current().statusMessage, /重新读取/);
    await host.reload('charter-6pt');
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().statusMessage, '');
  } finally {
    host.detach('charter-6pt');
    fixture.nextCatalog = previousCatalog;
  }
});

test('Batch D/E H2: write rejection, duplicate click, cancel, reopen, A-after-B out-of-order, and real action-shape recovery prompts', async () => {
  const { projectSourceRecoveryNotice } =
    await import('../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts');
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;

  const src1 = {
    sourceId: 'https://h2-1.example', name: 'H2 One', baseUrl: 'https://h2-1.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: 'v1',
  };
  const src2 = {
    sourceId: 'https://h2-2.example', name: 'H2 Two', baseUrl: 'https://h2-2.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: 'v2',
  };

  let serverSources = [src1, src2];
  let serverCatalog = {
    version: 1,
    revision: 30,
    groups: [{ groupId: 'g1', name: 'G1' }],
    memberships: [
      { sourceId: src1.sourceId, groupId: 'g1', locallyAssigned: true },
      { sourceId: src2.sourceId, groupId: 'g1', locallyAssigned: true },
    ],
  };

  let failSourcesRead = false;
  let failCatalogRead = false;
  let staleCatalogGate: ReturnType<typeof Promise.withResolvers<unknown>> | undefined;
  let staleCatalogStarted: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let writeDeleteGate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let writeDeleteEntered: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let deleteWrites = 0;
  let editorWrites = 0;
  let groupWrites = 0;
  let rejectNextEditor = true;

  fixture.nextCatalog = () => {
    if (staleCatalogGate !== undefined) {
      staleCatalogStarted?.resolve();
      const gate = staleCatalogGate;
      staleCatalogGate = undefined;
      return gate.promise;
    }
    if (failCatalogRead) throw new Error('catalog readback offline');
    return serverCatalog;
  };

  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failSourcesRead) throw new Error('sources readback offline');
      return serverSources;
    },
    async deleteSources(ids: string[]) {
      deleteWrites += 1;
      if (writeDeleteGate !== undefined) {
        writeDeleteEntered?.resolve();
        await writeDeleteGate.promise;
      }
      serverSources = serverSources.filter((s) => !ids.includes(s.sourceId));
      serverCatalog = {
        ...serverCatalog,
        memberships: serverCatalog.memberships.filter((m) => !ids.includes(m.sourceId)),
      };
      return { deletedCount: ids.length, cookieCleanupFailures: 0 };
    },
    async saveEditableSource(sourceId: string, draft: string) {
      editorWrites += 1;
      if (rejectNextEditor) throw new Error('editor version conflict');
      const parsed = JSON.parse(draft) as Record<string, unknown>;
      serverSources = serverSources.map((s) => s.sourceId === sourceId ? {
        ...s,
        name: parsed.bookSourceName as string,
        sourceVersion: 'v1-edited',
      } : s);
    },
    async mutateSourceGroup(input: Record<string, unknown>) {
      groupWrites += 1;
      serverCatalog = {
        ...serverCatalog,
        revision: (input.expectedRevision as number) + 1,
        groups: [...serverCatalog.groups, { groupId: 'g2', name: input.name as string }],
      };
      return { version: 1, revision: serverCatalog.revision, action: input.action, groupId: 'g2', affectedSourceIds: [] };
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('h2-p1', () => true, () => {});
  try {
    await flushAsyncReads();

    // 1. Write rejection on saveEditor preserves original source fields and surfaces error.
    const rejectedDraft = JSON.stringify({
      bookSourceUrl: src1.sourceId, bookSourceName: 'Should Not Apply', bookSourceType: 0,
    });
    assert.equal(await host.saveEditor('h2-p1', src1.sourceId, rejectedDraft), false);
    assert.equal(editorWrites, 1);
    assert.equal(host.current().sources[0]?.name, 'H2 One');
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /editor version conflict/);

    // 2. Duplicate click on deleteSources (same SourceDeleteRequest queued twice) executes writeCount === 1.
    const delReq = {
      ids: [src2.sourceId],
      revision: host.current().revision,
      catalogRevision: host.current().catalog?.revision,
      group: 'g1',
      batch: true,
    };
    failSourcesRead = true;
    const click1 = host.deleteSources('h2-p1', delReq);
    const click2 = host.deleteSources('h2-p1', delReq);
    await Promise.all([click1, click2]);
    assert.equal(deleteWrites, 1, 'duplicate delete click must never write twice');
    assert.deepEqual(host.current().sources.map((s) => s.sourceId), [src1.sourceId]);
    assert.equal(host.current().listReadFailed, true);

    // Real action-shape assertion on status/recovery prompt when readback fails vs blocked original.
    const readbackNotice = projectSourceRecoveryNotice(host.current());
    assert.equal(readbackNotice.blocked, false);
    assert.match(readbackNotice.pageMessage, /书源或分组已变化|已删除 1 个书源/);

    // Retry read-only via reload -> succeeds with writeCount still 1.
    failSourcesRead = false;
    await host.reload('h2-p1');
    assert.equal(deleteWrites, 1);
    assert.equal(host.current().listReadFailed, false);

    // 3. A-after-B out-of-order catalog read: pre-write refreshCatalog (A) resolves AFTER editGroup (B) + post-write catalog read failure.
    staleCatalogStarted = Promise.withResolvers<void>();
    const activeStaleCatalogGate = Promise.withResolvers<unknown>();
    staleCatalogGate = activeStaleCatalogGate;
    const staleCatRefresh = host.refreshCatalog('h2-p1');
    await staleCatalogStarted.promise;

    failCatalogRead = true;
    const createdGroup = (await host.editGroupWithOutcome('h2-p1', {
      action: 'create',
      nameDraft: 'NewH2Group',
      expectedRevision: host.current().catalog!.revision,
    })).ok;
    assert.equal(createdGroup, true);
    assert.equal(groupWrites, 1);
    assert.equal(host.current().catalog?.revision, 31);
    assert.equal(host.current().catalog?.groups.some((g) => g.name === 'NewH2Group'), true);
    assert.equal(host.current().listReadFailed, true);

    // Stale pre-write catalog A resolves with revision 30 without NewH2Group -> MUST be discarded!
    activeStaleCatalogGate.resolve({
      version: 1,
      revision: 30,
      groups: [{ groupId: 'g1', name: 'G1' }],
      memberships: [{ sourceId: src1.sourceId, groupId: 'g1', locallyAssigned: true }],
    });
    await staleCatRefresh;
    assert.equal(host.current().catalog?.revision, 31);
    assert.equal(host.current().catalog?.groups.some((g) => g.name === 'NewH2Group'), true);

    // Reopen (`detach` -> `attach`) after readback failure preserves confirmed state and reconciles cleanly with no auto-retry write!
    failCatalogRead = false;
    host.detach('h2-p1');
    const reopenedEmissions: Array<{ statusKind: string; listReadFailed?: boolean; catalogRev?: number }> = [];
    host.attach('h2-p2', () => true, (snap) => {
      reopenedEmissions.push({ statusKind: snap.statusKind, listReadFailed: snap.listReadFailed, catalogRev: snap.catalog?.revision });
    });
    assert.equal(reopenedEmissions[0]?.statusKind, 'idle');
    assert.equal(reopenedEmissions[0]?.listReadFailed, false);
    assert.equal(reopenedEmissions[0]?.catalogRev, 31);
    await flushAsyncReads();
    assert.equal(groupWrites, 1, 'reopen must not re-dispatch group write');
    assert.equal(deleteWrites, 1, 'reopen must not re-dispatch delete write');

    // 4. Cancel mid-flight: detach while deleteSources Core write is in flight commits state internally without emitting to cancelled lease.
    const cancelledEmissions: unknown[] = [];
    host.detach('h2-p2');
    host.attach('h2-cancel', () => true, (snap) => { cancelledEmissions.push(snap); });
    await flushAsyncReads();
    const cancelCountBefore = cancelledEmissions.length;
    writeDeleteEntered = Promise.withResolvers<void>();
    writeDeleteGate = Promise.withResolvers<void>();
    const cancelReq = {
      ids: [src1.sourceId],
      revision: host.current().revision,
      catalogRevision: host.current().catalog?.revision,
      group: 'g1',
      batch: true,
    };
    const inFlightDelete = host.deleteSources('h2-cancel', cancelReq);
    await writeDeleteEntered.promise;
    host.detach('h2-cancel');
    writeDeleteGate.resolve();
    writeDeleteGate = undefined;
    await inFlightDelete;
    assert.equal(cancelledEmissions.length, cancelCountBefore, 'cancelled lease must receive no post-detach emissions');
    assert.deepEqual(host.current().sources, [], 'confirmed in-flight deletion still updates internal snapshot');

    // 5. Blocked original recovery notice shape check alongside listReadFailed=false.
    currentSnapshot = {
      blocked: true,
      method: 'source.upsert',
      message: 'pending core receipt',
      operationId: 'op-h2',
      generation: 99,
      canRetryOriginal: true,
    };
    const recoveryHost = new SourceOrchestrator({ ...createOwner(), keepOriginalBlocked: () => true } as never);
    recoveryHost.attach('h2-recovery', () => true, () => {});
    try {
      await flushAsyncReads();
      const blockedNotice = projectSourceRecoveryNotice(recoveryHost.current());
      assert.equal(blockedNotice.blocked, true);
      assert.equal(blockedNotice.operationId, 'op-h2');
      assert.equal(blockedNotice.generation, 99);
      assert.equal(blockedNotice.canRetry, true);
      assert.equal(blockedNotice.canRetryOriginal, true);
      assert.equal(blockedNotice.secondaryActionLabel, '继续原操作');
      assert.equal(blockedNotice.pageMessage, '');
    } finally {
      recoveryHost.detach('h2-recovery');
    }
  } finally {
    writeDeleteGate?.resolve();
    staleCatalogGate?.resolve(serverCatalog);
    host.detach('h2-p1');
    host.detach('h2-p2');
    host.detach('h2-cancel');
    fixture.nextCatalog = previousCatalog;
  }
});

test('Spec Fit Review: pendingBaseline drift guards, applySubscription validation/partial/H2 readback, pendingCatalogRefresh, and secondary fixes', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;

  // 1. Finding 1: stale expectedSourceVersion after readback-failed saveEditor / saveImport must reject with SOURCE_VERSION_DRIFT (0 writes).
  let failList = false;
  let updateWrites = 0;
  let overwriteWrites = 0;
  let applySourceWrites = 0;
  let applyReplaceWrites = 0;
  let groupWrites = 0;
  let editorWrites = 0;
  let failCatalog = false;
  let failSubList = false;

  const s1 = {
    sourceId: 'https://sf-1.example', name: 'SF1', baseUrl: 'https://sf-1.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: 'sha-sf1-v1',
  };
  const s2 = {
    sourceId: 'https://sf-2.example', name: 'SF2', baseUrl: 'https://sf-2.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, group: 'G1', sourceVersion: 'sha-sf2-v1',
  };
  let serverSources: Array<Record<string, unknown>> = [s1, s2];
  let serverCatalog = {
    version: 1,
    revision: 40,
    groups: [{ groupId: 'g1', name: 'G1' }],
    memberships: [
      { sourceId: s1.sourceId, groupId: 'g1', locallyAssigned: true },
      { sourceId: s2.sourceId, groupId: 'g1', locallyAssigned: true },
    ],
  };

  fixture.nextCatalog = () => {
    if (failCatalog) throw new Error('catalog readback failed');
    return serverCatalog;
  };

  let failOverwriteOnId: string | undefined;
  let throwApplySource = false;
  const appliedSourceIdsLog: string[][] = [];

  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failList) throw new Error('sources readback failed');
      return serverSources;
    },
    async saveEditableSource(sourceId: string, draft: string) {
      editorWrites += 1;
      const parsed = JSON.parse(draft) as Record<string, unknown>;
      serverSources = serverSources.map((s) => s.sourceId === sourceId ? {
        ...s,
        name: parsed.bookSourceName as string,
        sourceVersion: 'sha-sf1-v2',
      } : s);
    },
    async updateSource(sourceId: string, patch: { enabled?: boolean }) {
      updateWrites += 1;
      return patch.enabled === false ? `ver-${sourceId}-off` : `ver-${sourceId}-on`;
    },
    async applySourceSubscription(_plan: unknown, sourceIds: string[]) {
      applySourceWrites += 1;
      if (throwApplySource) throw new Error('applySourceSubscription failed');
      appliedSourceIdsLog.push(sourceIds.slice());
      return sourceIds.slice();
    },
    async overwriteSubscriptionSource(sourceId: string) {
      if (failOverwriteOnId === sourceId) throw new Error('conflict overwrite rejected');
      overwriteWrites += 1;
    },
    async previewSourceSubscription(id: number) {
      return {
        subscriptionId: id,
        planId: `${id}:plan`,
        remoteDigest: 'a'.repeat(64),
        expiresAt: Date.now() + 60000,
        targetKind: 'bookSource',
        changes: [
          { sourceId: s1.sourceId, name: 'SF1', kind: 'conflict' },
          { sourceId: s2.sourceId, name: 'SF2 Update', kind: 'update' },
          { sourceId: 'https://sf-added.example', name: 'SF Added', kind: 'added' },
        ],
      };
    },
    async readSourceDefinition(sourceId: string) {
      return { sourceId, sourceVersion: 'sha-sf1-v1', hasRawBookSource: true, text: '{}', identity: 'id-sf1' };
    },
    async listRuleSubscriptions() {
      if (failSubList) throw new Error('sub list readback failed');
      return [{ id: 1, name: 'Sub 1', url: 'https://sub1.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 }];
    },
    async mutateSourceGroup(input: Record<string, unknown>) {
      groupWrites += 1;
      serverCatalog = {
        ...serverCatalog,
        revision: (input.expectedRevision as number) + 1,
        groups: [...serverCatalog.groups, { groupId: 'g-created', name: input.name as string }],
      };
      return { version: 1, revision: serverCatalog.revision, action: input.action, groupId: 'g-created', affectedSourceIds: [] };
    },
    async deleteSources(ids: string[]) {
      return { deletedCount: Math.max(0, ids.length - 1), cookieCleanupFailures: 0 };
    },
    jsonDocuments: {
      loadOnlineJsonDocument: async () => ({
        text: JSON.stringify([{ bookSourceUrl: s1.sourceId, bookSourceName: 'SF1' }]),
      }),
    },
    prepareGroupedSourceDocument: () => ({
      items: [{ index: 0, sourceId: s1.sourceId, name: 'SF1', category: 'novel', supported: true, bookSource: { bookSourceUrl: s1.sourceId, bookSourceName: 'SF1' } }],
      failures: [],
      filteredUnsupportedCount: 0,
    }),
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('spec-fit-1', () => true, () => {});
  try {
    await flushAsyncReads();

    // Preview conflict at sha-sf1-v1 BEFORE saveEditor.
    const review = await host.previewSubscription('spec-fit-1', {
      id: 1, name: 'Sub 1', url: 'https://sub1.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1,
    });

    // saveEditor succeeds, readback fails -> s1 is now in pendingBaselineIds with sourceVersion=undefined.
    failList = true;
    assert.equal(await host.saveEditor('spec-fit-1', s1.sourceId, JSON.stringify({
      bookSourceUrl: s1.sourceId, bookSourceName: 'SF1 Edited', bookSourceType: 0,
    })), true);
    assert.deepEqual(host.current().pendingBaselineSourceIds, [s1.sourceId]);

    // Stale expectedSourceVersions on setEnabled and stale conflict overwrite on applySubscription MUST reject with 0 writes!
    const staleToggle = await host.setEnabled('spec-fit-1', [s1.sourceId], false, true, { [s1.sourceId]: 'sha-sf1-v1' });
    assert.equal(updateWrites, 0);
    assert.equal(staleToggle.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(staleToggle.errorMessage ?? '', /重新读取/);
    assert.doesNotMatch(staleToggle.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);

    const staleConflictApply = await host.applySubscription('spec-fit-1', review, [s1.sourceId]);
    assert.equal(staleConflictApply, 'failed');
    assert.equal(overwriteWrites, 0);
    assert.equal(host.current().listReadFailed, true);
    assert.doesNotMatch(host.current().statusMessage, /SOURCE_VERSION_DRIFT/);
    assert.match(host.current().statusMessage, /重新读取/);

    // Non-conflict changes in applySubscription must ALSO reject when a target is in pendingBaselineIds (0 writes!).
    const baselineApply = await host.applySubscription('spec-fit-1', review, [s1.sourceId, s2.sourceId]);
    assert.equal(baselineApply, 'failed');
    assert.equal(applySourceWrites, 0);
    assert.equal(overwriteWrites, 0);

    // Finding 7: subscriptionListReadFailed stays true when listRuleSubscriptions fails while listReadError is already set!
    failSubList = true;
    await host.loadSubscriptions('spec-fit-1', host.current().statusRevision);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().subscriptionListReadFailed, true);

    // Recover readback.
    failList = false;
    failSubList = false;
    await host.reload('spec-fit-1');
    await host.loadSubscriptions('spec-fit-1');
    assert.deepEqual(host.current().pendingBaselineSourceIds, []);
    assert.equal(host.current().subscriptionListReadFailed, false);

    // Finding 2: applySubscription validation (empty, expired plan, mismatched sub id, out-of-review id -> 0 writes).
    assert.equal(await host.applySubscription('spec-fit-1', review, []), 'failed');
    assert.equal(await host.applySubscription('spec-fit-1', review, ['']), 'failed');
    assert.equal(await host.applySubscription('spec-fit-1', review, ['https://unknown.example']), 'failed');
    assert.equal(await host.applySubscription('spec-fit-1', {
      ...review,
      plan: { ...review.plan!, expiresAt: Date.now() - 1000 },
    }, [s2.sourceId]), 'failed');
    assert.equal(await host.applySubscription('spec-fit-1', {
      ...review,
      subscription: { ...review.subscription, id: 999 },
    }, [s2.sourceId]), 'failed');
    assert.equal(applySourceWrites, 0);

    // Finding 2 partial-batch protection + readback failure for 'added' & 'update':
    // s2 (update) and sf-added (added) succeed in applySourceSubscription, then conflict overwrite for s1 throws,
    // AND loadSources fails -> already-confirmed s2 & sf-added MUST be in pendingBaselineIds, sf-added projected, revision bumped!
    failList = true;
    failOverwriteOnId = s1.sourceId;
    const revBeforePartial = host.current().revision;
    const review2 = await host.previewSubscription('spec-fit-1', {
      id: 1, name: 'Sub 1', url: 'https://sub1.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1,
    });
    // Update review2 conflict expectedVersion to match s1's recovered server version sha-sf1-v2.
    review2.conflicts[0]!.expectedVersion = 'sha-sf1-v2';
    const partialOk = await host.applySubscription('spec-fit-1', review2, [s2.sourceId, 'https://sf-added.example', s1.sourceId]);
    assert.equal(partialOk, 'partial');
    assert.match(host.current().statusMessage, /重新预览/);
    const replacement = { ...review2, plan: { ...review2.plan!, planId: '1:new-preview' } };
    const submitted = review2.plan!.planId;
    assert.deepEqual(sourceReviewsAfterApply([review2, replacement], submitted, partialOk), [replacement]);
    assert.equal(sourceReviewsAfterApply([replacement], submitted, partialOk), undefined);
    assert.equal(applySourceWrites, 1);
    assert.equal(host.current().revision > revBeforePartial, true);
    assert.equal(host.current().sources.some((s) => s.sourceId === 'https://sf-added.example'), true);
    assert.equal(host.current().pendingBaselineSourceIds?.includes(s2.sourceId), true);
    assert.equal(host.current().pendingBaselineSourceIds?.includes('https://sf-added.example'), true);
    assert.equal(host.current().listReadFailed, true);

    // Read-only retry recovers cleanly without re-running applySourceSubscription!
    failList = false;
    failOverwriteOnId = undefined;
    serverSources = [
      ...serverSources,
      { sourceId: 'https://sf-added.example', name: 'SF Added', baseUrl: 'https://sf-added.example', enabled: true, enabledExplore: false, category: 'novel', sourceVersion: 'sha-added-v1' },
    ];
    await host.reload('spec-fit-1');
    assert.equal(applySourceWrites, 1);
    assert.deepEqual(host.current().pendingBaselineSourceIds, []);
    assert.equal(host.current().listReadFailed, false);

    // Finding 3: editGroup catalog readback fails -> subsequent saveEditor (groups=false) MUST NOT silently clear listReadFailed while catalog is still failing!
    failCatalog = true;
    assert.equal((await host.editGroupWithOutcome('spec-fit-1', { action: 'create', nameDraft: 'CatalogRetryGroup' })).ok, true);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(await host.saveEditor('spec-fit-1', s1.sourceId, JSON.stringify({
      bookSourceUrl: s1.sourceId, bookSourceName: 'SF1 Edited Again', bookSourceType: 0,
    })), true);
    assert.equal(host.current().listReadFailed, true, 'listReadFailed must remain true while pendingCatalogRefresh still fails');
    failCatalog = false;
    await host.reload('spec-fit-1');
    assert.equal(host.current().listReadFailed, false);

    // Finding 5: editGroup assign rejects empty strings in sourceIds and missing groupId with 0 writes.
    const gwBefore = groupWrites;
    assert.equal((await host.editGroupWithOutcome('spec-fit-1', { action: 'assign', groupId: undefined, sourceIds: [s1.sourceId] })).ok, false);
    assert.equal((await host.editGroupWithOutcome('spec-fit-1', { action: 'assign', groupId: 'g1', sourceIds: [s1.sourceId, '  '] })).ok, false);
    assert.equal(groupWrites, gwBefore);

    // Finding 4: partial deleteSources bumps revision and marks pendingBaselineSourceIds.
    const revBeforePartialDel = host.current().revision;
    await host.deleteSources('spec-fit-1', {
      ids: [s1.sourceId, s2.sourceId],
      revision: revBeforePartialDel,
      catalogRevision: host.current().catalog?.revision,
      group: 'g1',
      batch: true,
    });
    assert.equal(host.current().revision > revBeforePartialDel, true);
  } finally {
    host.detach('spec-fit-1');
    fixture.nextCatalog = previousCatalog;
  }
});

test('Spec Fit Review: setEnabled mid-flight detach commits internal state, mid-batch reload fail keeps listReadFailed, type=2 applySubscription H2, and submitLogin serialized', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  rulesCalls.length = 0;

  let toggleGate = Promise.withResolvers<void>();
  let toggleEntered = Promise.withResolvers<void>();
  let holdToggle = false;
  let failReload = false;
  let replaceApplyWrites = 0;
  let failSubList = false;
  const orderLog: string[] = [];

  let updateRelease: (() => void) | undefined;
  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failReload) throw new Error('reload failed');
      const pads = Array.from({ length: 4999 }, (_, i) => i + 1)
        .filter(i => i !== 5000)
        .map(i => ({ sourceId: `s-pad-${i}`, name: `P${i}`, baseUrl: 'https://p.example', enabled: true, enabledExplore: false, category: 'novel', sourceVersion: 'v1' }));
      return [
        { sourceId: 's-a', name: 'SA', baseUrl: 'https://sa.example', enabled: true, enabledExplore: false, category: 'novel', sourceVersion: 'va-1' },
        { sourceId: 's-b', name: 'SB', baseUrl: 'https://sb.example', enabled: true, enabledExplore: false, category: 'novel', sourceVersion: 'vb-1' },
        ...pads,
      ];
    },
    async updateSource(sourceId: string) {
      if (holdToggle) {
        holdToggle = false;
        toggleEntered.resolve();
        await toggleGate.promise;
      }
      if (sourceId === 's-b') throw new Error('s-b failed');
      return 'va-2';
    },
    async updateSourcesBatch(updates: Array<{ sourceId: string; enabled: boolean }>) {
      if (updates.some(u => u.sourceId === 's-b')) throw new Error('s-b failed');
      const updatedVersions: Record<string, string> = {};
      for (const u of updates) updatedVersions[u.sourceId] = u.sourceId === 's-a' ? 'va-2' : `v2-${u.sourceId}`;
      return { updated: updates.length, changed: updates.length, updatedVersions };
    },
    async listRuleSubscriptions() {
      if (failSubList) throw new Error('sub list failed');
      return [{ id: 44, name: 'ReplaceSub', url: 'https://example.test/r.json', type: 2, autoUpdate: false, customOrder: 0, update: 1 }];
    },
    async applyReplaceRuleSubscription(_plan: unknown, sourceIds: string[]) {
      replaceApplyWrites += 1;
      return sourceIds;
    },
    jsonDocuments: {
      loadOnlineJsonDocument: async () => ({ text: '[{"id":1,"name":"RuleA","pattern":"alpha","replacement":"beta"}]' }),
    },
  };

  // Override shim rules gateway for type=2 apply count via rulesCalls & owner hooks? Notice shim calls owner.applySourceSubscription,
  // while applyReplaceRuleSubscription logs to rulesCalls ('applyReplace:...'). Let's count via rulesCalls!
  const host = new SourceOrchestrator(owner as never);
  host.attach('spec-fit-2', () => true, () => {});
  try {
    await flushAsyncReads();

    // Finding 6a: mid-flight detach during setEnabled still commits confirmed toggle to internal snapshot.
    holdToggle = true;
    const pToggle = host.setEnabled('spec-fit-2', ['s-a'], false, true, { 's-a': 'va-1' });
    await toggleEntered.promise;
    host.detach('spec-fit-2');
    toggleGate.resolve();
    await pToggle;
    assert.equal(host.current().sources[0]?.enabled, false);
    assert.equal(host.current().sources[0]?.sourceVersion, 'va-2');

    // Finding 6b: chunked batch (>5000) where chunk 1 commits and chunk 2 fails while reload fails -> listReadFailed MUST be true!
    host.attach('spec-fit-2b', () => true, () => {});
    await flushAsyncReads();
    failReload = true;
    const chunkIds = Array.from({ length: 5001 }, (_, i) => (i === 0 ? 's-a' : i === 5000 ? 's-b' : `s-pad-${i}`));
    const chunkVersions: Record<string, string> = Object.fromEntries(chunkIds.map(id => [id, id === 's-a' ? 'va-1' : id === 's-b' ? 'vb-1' : 'v1']));
    const midBatchFail = await host.setEnabled('spec-fit-2b', chunkIds, false, false, chunkVersions);
    assert.equal(midBatchFail.updatedIds.length, 5000);
    assert.equal(midBatchFail.updatedIds[0], 's-a');
    assert.equal(midBatchFail.failedCount, 1);
    assert.equal(host.current().listReadFailed, true);
    assert.match(host.current().statusMessage, /已更新 5000 个书源，其余批次失败：s-b failed/);

    failReload = false;
    await host.reload('spec-fit-2b');
    assert.equal(host.current().listReadFailed, false);

    // Finding 2 (type=2): replaceRule applySubscription with listRuleSubscriptions readback failure + read-only retry (writeCount === 1).
    rulesCalls.length = 0;
    const sub2 = { id: 44, name: 'ReplaceSub', url: 'https://example.test/r.json', type: 2 as const, autoUpdate: false, customOrder: 0, update: 1 };
    const review2 = await host.previewSubscription('spec-fit-2b', sub2);
    failSubList = true;
    assert.equal(await host.applySubscription('spec-fit-2b', review2, ['RuleA\u001falpha']), 'applied');
    assert.equal(rulesCalls.filter((c) => c.startsWith('applyReplace:')).length, 1);
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.match(host.current().statusMessage, /已应用 1 项替换规则订阅更新，列表刷新失败：sub list failed/);

    failSubList = false;
    await host.loadSubscriptions('spec-fit-2b');
    assert.equal(rulesCalls.filter((c) => c.startsWith('applyReplace:')).length, 1);
    assert.equal(host.current().subscriptionListReadFailed, false);

    // Finding 9: submitLogin is serialized behind writes.enqueue (waits for active write before starting).
    loginCalls.length = 0;
    const form = await host.login('spec-fit-2b', { sourceId: 's-a', name: 'SA', enabled: false, group: '', hasExplore: false } as never);
    assert.ok(form);
    const updatedForm = host.loginValue(form, 'user', 'alice');
    holdToggle = true;
    toggleEntered = Promise.withResolvers<void>();
    toggleGate = Promise.withResolvers<void>();
    const firstWrite = host.setEnabled('spec-fit-2b', ['s-a'], true, true).then(() => { orderLog.push('write'); });
    await toggleEntered.promise;
    const loginPromise = host.submitLogin('spec-fit-2b', updatedForm).then((res) => { orderLog.push('login'); return res; });
    await flushAsyncReads();
    assert.equal(loginCalls.length, 0, 'submitLogin must wait behind in-flight writes.enqueue');
    toggleGate.resolve();
    await Promise.all([firstWrite, loginPromise]);
    assert.deepEqual(orderLog, ['write', 'login']);
  } finally {
    toggleGate.resolve();
    host.detach('spec-fit-2');
    host.detach('spec-fit-2b');
    void replaceApplyWrites;
    void updateRelease;
  }
});

test('Spec #2: detached old page late saveSubscription and refreshCatalog cannot hijack new page in-flight subscription/catalog loads', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const oldSaveGate = Promise.withResolvers<void>();
  const oldSaveEntered = Promise.withResolvers<void>();
  const newListGate = Promise.withResolvers<void>();
  const newListEntered = Promise.withResolvers<void>();
  const newCatalogGate = Promise.withResolvers<void>();
  const newCatalogEntered = Promise.withResolvers<void>();

  let listCallCount = 0;
  let catalogCallCount = 0;
  const newSub = {
    id: 202,
    name: 'New Page Sub',
    url: 'https://new-sub.example/s.json',
    type: 0 as const,
    autoUpdate: true,
    customOrder: 0,
    update: 1,
  };
  const newCatalog = {
    version: 1,
    revision: 9,
    groups: [{ groupId: 'g-new', name: 'New Group' }],
    memberships: [],
  };

  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  fixture.nextCatalog = async () => {
    catalogCallCount += 1;
    if (catalogCallCount === 1) {
      return { version: 1, revision: 1, groups: [], memberships: [] };
    }
    if (catalogCallCount === 2) {
      newCatalogEntered.resolve();
      await newCatalogGate.promise;
      return newCatalog;
    }
    return { version: 1, revision: 1, groups: [], memberships: [] };
  };

  const owner = {
    ...createOwner(),
    async loadSources() {
      return [];
    },
    async listRuleSubscriptions() {
      listCallCount += 1;
      if (listCallCount === 1) {
        return [{ id: 101, name: 'Old Sub', url: 'https://old-sub.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 }];
      }
      if (listCallCount === 2) {
        newListEntered.resolve();
        await newListGate.promise;
        return [newSub];
      }
      return [];
    },
    async saveRuleSubscription(draft: { id?: number; name: string; url: string; type: number; autoUpdate: boolean; customOrder: number }) {
      oldSaveEntered.resolve();
      await oldSaveGate.promise;
      return { id: draft.id ?? 999, ...draft, update: 2 };
    },
  };

  const host = new SourceOrchestrator(owner as never);
  const newSnapshots: Array<{ loading: boolean; loaded: boolean; count: number }> = [];
  host.attach('old', () => true, () => {});
  try {
    await flushAsyncReads();

    // 1. Old page starts saveSubscription and hangs inside saveRuleSubscription.
    const oldSavePromise = host.saveSubscription('old', {
      name: 'Old Pending Sub',
      url: 'https://old-pending.example/s.json',
      type: 0,
      autoUpdate: true,
      customOrder: 0,
    });
    await oldSaveEntered.promise;

    // 2. Old page detaches; new page attaches and starts loadSubscriptions('new') + refreshCatalog('new').
    host.detach('old');
    host.attach('new', () => true, (snap) => {
      newSnapshots.push({
        loading: snap.subscriptionsLoading,
        loaded: snap.subscriptionsLoaded,
        count: snap.subscriptions.length,
      });
    });
    const newLoadPromise = host.loadSubscriptions('new');
    await Promise.all([newListEntered.promise, newCatalogEntered.promise]);
    assert.equal(host.current().subscriptionsLoading, true);

    // 3. Release old page's pending save AND call stale refreshCatalog('old') while new page's reads are in flight.
    oldSaveGate.resolve();
    await oldSavePromise;
    await host.refreshCatalog('old');

    // New page's in-flight subscription and catalog loads MUST NOT be superseded!
    newListGate.resolve();
    newCatalogGate.resolve();
    await newLoadPromise;
    await flushAsyncReads();

    assert.equal(listCallCount, 2, 'detached old page must not trigger a readback listRuleSubscriptions call');
    assert.equal(catalogCallCount, 2, 'detached old page refreshCatalog must not cancel new page catalog read');
    assert.equal(host.current().subscriptionsLoading, false);
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [202]);
    assert.equal(host.current().catalog?.revision, 9);
    assert.equal(host.current().subscriptionListReadFailed, false);
    assert.equal(host.current().subscriptionListReadError, '');
  } finally {
    fixture.nextCatalog = previousCatalog;
    oldSaveGate.resolve();
    newListGate.resolve();
    newCatalogGate.resolve();
    host.detach('old');
    host.detach('new');
  }
});

test('Spec #3: non-empty confirmed subscriptions expose read-only retry state and subscriptionListReadError across unrelated errors', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failSubList = false;
  let saveWrites = 0;
  let listReads = 0;
  const sub1 = { id: 1, name: 'Sub 1', url: 'https://sub1.example/s.json', type: 0 as const, autoUpdate: true, customOrder: 0, update: 1 };
  let serverSubs = [sub1];

  const owner = {
    ...createOwner(),
    async loadSources() {
      return [{ sourceId: 'src-1', name: 'Source 1', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
    },
    async listRuleSubscriptions() {
      listReads += 1;
      if (failSubList) throw new Error('rule-sub.list 503');
      return serverSubs.slice();
    },
    async saveRuleSubscription(draft: { id?: number; name: string; url: string; type: number; autoUpdate: boolean; customOrder: number }) {
      saveWrites += 1;
      const saved = { id: draft.id ?? 2, ...draft, update: 2 };
      serverSubs = [...serverSubs, saved];
      failSubList = true;
      return saved;
    },
  };

  const host = new SourceOrchestrator(owner as never);
  host.attach('spec-3-retry', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.loadSubscriptions('spec-3-retry');
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [1]);

    // 1. Confirmed saveSubscription succeeds, then rule-sub.list fails once -> non-empty list preserved + retry exposed.
    const saved = await host.saveSubscription('spec-3-retry', {
      name: 'Sub 2',
      url: 'https://sub2.example/s.json',
      type: 0,
      autoUpdate: true,
      customOrder: 1,
    });
    assert.equal(saved, true);
    assert.equal(saveWrites, 1);
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [1, 2]);
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.match(host.current().subscriptionListReadError ?? '', /rule-sub\.list 503/);
    assert.deepEqual(resolveSourceSubscriptionsPaneLoadState(host.current()), {
      loadFailed: true,
      loadErrorMessage: host.current().subscriptionListReadError ?? '',
      showEmptyFailure: false,
      showInlineRetryBanner: true,
    });

    // 2. Even if an unrelated warning/error overwrites global status, SourceSubscriptionsPane still sees the exact subscription read error!
    host.showError('unrelated global error');
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.match(host.current().subscriptionListReadError ?? '', /rule-sub\.list 503/);
    assert.equal(host.current().statusMessage, 'unrelated global error');
    assert.equal(resolveSourceSubscriptionsPaneLoadState(host.current()).showInlineRetryBanner, true);
    assert.match(resolveSourceSubscriptionsPaneLoadState(host.current()).loadErrorMessage, /rule-sub\.list 503/);

    // 3. First manual retry fails again -> items preserved, 0 duplicate writes, retry remains active.
    const readsBeforeRetry1 = listReads;
    await host.loadSubscriptions('spec-3-retry', host.current().statusRevision);
    assert.equal(listReads, readsBeforeRetry1 + 1);
    assert.equal(saveWrites, 1);
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [1, 2]);
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.match(host.current().subscriptionListReadError ?? '', /rule-sub\.list 503/);
    assert.equal(host.current().statusMessage, 'unrelated global error');
    assert.equal(resolveSourceSubscriptionsPaneLoadState(host.current()).showInlineRetryBanner, true);

    // 4. Second manual retry succeeds -> clears subscription error WITHOUT clobbering unrelated global error, 0 duplicate writes.
    failSubList = false;
    await host.loadSubscriptions('spec-3-retry', host.current().statusRevision);
    assert.equal(listReads, readsBeforeRetry1 + 2);
    assert.equal(saveWrites, 1);
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [1, 2]);
    assert.equal(host.current().subscriptionsLoaded, true);
    assert.equal(host.current().subscriptionListReadFailed, false);
    assert.equal(host.current().subscriptionListReadError, '');
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'unrelated global error');
    assert.deepEqual(resolveSourceSubscriptionsPaneLoadState(host.current()), {
      loadFailed: false,
      loadErrorMessage: '',
      showEmptyFailure: false,
      showInlineRetryBanner: false,
    });
  } finally {
    host.detach('spec-3-retry');
  }
});

test('Spec #2b: repeated open/loadSubscriptions, late old receipts, and inactive cancel stay isolated without stalling', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const oldSubGate = Promise.withResolvers<void>();
  const oldSubEntered = Promise.withResolvers<void>();
  const oldCatGate = Promise.withResolvers<void>();
  const oldCatEntered = Promise.withResolvers<void>();
  const activeCancelGate = Promise.withResolvers<void>();
  const activeCancelEntered = Promise.withResolvers<void>();
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  let subCall = 0;
  let catCall = 0;
  fixture.nextCatalog = async () => {
    catCall += 1;
    if (catCall === 1) {
      oldCatEntered.resolve();
      await oldCatGate.promise;
      return { version: 1, revision: 99, groups: [{ groupId: 'stale', name: 'Stale' }], memberships: [] };
    }
    return { version: 1, revision: 5, groups: [{ groupId: 'fresh', name: 'Fresh' }], memberships: [] };
  };

  const owner = {
    ...createOwner(),
    async loadSources() {
      return [];
    },
    async listRuleSubscriptions() {
      subCall += 1;
      if (subCall === 1) {
        oldSubEntered.resolve();
        await oldSubGate.promise;
        return [{ id: 901, name: 'Stale Sub', url: 'https://stale.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 }];
      }
      if (subCall === 2) {
        return [{ id: 301, name: 'Fresh Sub', url: 'https://fresh.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 }];
      }
      activeCancelEntered.resolve();
      await activeCancelGate.promise;
      return [{ id: 999, name: 'Cancelled Sub', url: 'https://cancelled.example/s.json', type: 0, autoUpdate: true, customOrder: 0, update: 1 }];
    },
  };

  const host = new SourceOrchestrator(owner as never);
  let newActive = true;
  host.attach('p1', () => true, () => {});
  try {
    await oldCatEntered.promise;
    const p1Load = host.loadSubscriptions('p1');
    await oldSubEntered.promise;

    // Switch page while p1's subscription and catalog reads are in flight.
    host.detach('p1');
    host.attach('p2', () => newActive, () => {});
    await host.loadSubscriptions('p2');
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [301]);
    assert.equal(host.current().catalog?.revision, 5);

    // Late receipts from p1 must be ignored cleanly.
    oldSubGate.resolve();
    oldCatGate.resolve();
    await p1Load;
    await flushAsyncReads();
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [301]);
    assert.equal(host.current().catalog?.revision, 5);

    // Mid-flight cancel via active() => false clears loading cleanly and discards late receipt.
    const cancelLoad = host.loadSubscriptions('p2');
    await activeCancelEntered.promise;
    newActive = false;
    activeCancelGate.resolve();
    await cancelLoad;
    assert.equal(host.current().subscriptionsLoading, false);
    assert.deepEqual(host.current().subscriptions.map((s) => s.id), [301]);
  } finally {
    fixture.nextCatalog = previousCatalog;
    oldSubGate.resolve();
    oldCatGate.resolve();
    activeCancelGate.resolve();
    host.detach('p1');
    host.detach('p2');
  }
});

for (const entry of ['direct retry', 'reopen'] as const) {
  test(`subscription ${entry} never transfers a rejected write to the list read status`, async () => {
    currentSnapshot = { blocked: false, method: '', message: '' };
    const row = { id: 1, name: 'Existing', url: 'https://known.example/1', type: 0 as const,
      autoUpdate: true, customOrder: 0, update: 1 };
    let offline = false;
    let writes = 0;
    const owner = {
      ...createOwner(),
      async listRuleSubscriptions() {
        if (offline) throw new Error('list offline');
        return [row];
      },
      async saveRuleSubscription() {
        writes++;
        offline = true;
        throw new Error('write rejected');
      },
    };
    const host = new SourceOrchestrator(owner as never);
    host.attach('retry-owner', () => true, () => {});
    try {
      await flushAsyncReads();
      await host.loadSubscriptions('retry-owner');
      assert.deepEqual(host.current().subscriptions.map(s => s.id), [1]);
      assert.equal(await host.saveSubscription('retry-owner', { ...row, expected: row, name: 'Attempted' }), false);
      assert.equal(host.current().statusMessage, 'write rejected');
      assert.equal(host.current().subscriptionListReadError, 'list offline');
      if (entry === 'reopen') {
        await host.loadSubscriptions('retry-owner');
        assert.equal(host.current().statusMessage, 'write rejected');
      }
      offline = false;
      await host.loadSubscriptions('retry-owner', host.current().statusRevision);
      assert.equal(host.current().subscriptionListReadError, '');
      assert.equal(host.current().subscriptionListReadFailed, false);
      assert.equal(host.current().statusKind, 'error');
      assert.equal(host.current().statusMessage, 'write rejected');
      assert.deepEqual(host.current().subscriptions.map(s => s.name), ['Existing']);
      assert.equal(writes, 1);
    } finally {
      host.detach('retry-owner');
    }
  });
}

test('a subscription pane opened before an unrelated failure cannot replace that failure when its list settles late', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const gate = Promise.withResolvers<never>();
  const entered = Promise.withResolvers<void>();
  const host = new SourceOrchestrator({
    ...createOwner(),
    async listRuleSubscriptions() { entered.resolve(); return gate.promise; },
  } as never);
  host.attach('slow-list', () => true, () => {});
  try {
    await flushAsyncReads();
    const list = host.loadSubscriptions('slow-list');
    await entered.promise;
    host.showError('newer status');
    gate.reject(new Error('stale list offline'));
    await list;
    assert.equal(host.current().statusMessage, 'newer status');
    assert.equal(host.current().subscriptionListReadError, 'stale list offline');
    assert.equal(host.current().subscriptionsLoading, false);
  } finally {
    host.detach('slow-list');
  }
});

test('Subscription review apply validates the rendered plan independently, keeps conflicts opt-in, and rechecks expiry before conflict writes', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  fixture.nextCatalog = () => ({ version: 1, revision: 12, groups: [], memberships: [] });
  const { resolveSourceReviewEligibility, sourceReviewSelectedIds, sourceReviewSelectionPolicy } =
    await import('../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts');

  const sAdd = {
    sourceId: 'https://rp-add.example', name: 'RP Add', baseUrl: 'https://rp-add.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, sourceVersion: 'add-v1',
  };
  const sUpd = {
    sourceId: 'https://rp-upd.example', name: 'RP Upd', baseUrl: 'https://rp-upd.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, sourceVersion: 'upd-v1',
  };
  const sCon = {
    sourceId: 'https://rp-con.example', name: 'RP Con', baseUrl: 'https://rp-con.example',
    enabled: true, enabledExplore: false, category: 'novel' as const, sourceVersion: 'c'.repeat(64),
  };
  const sRemovedId = 'https://rp-removed.example';
  const serverSources = [sUpd, sCon];
  let applySourceCalls = 0;
  let overwriteCalls = 0;
  const countReplaceCalls = () => rulesCalls.filter(call => call.startsWith('applyReplace:')).length;
  let advanceClockOnApply = false;
  let previewOverride: (() => unknown) | undefined;
  const overwriteLog: Array<{ sourceId: string; expectedVersion: string }> = [];
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = (): number => now;
  let planExpiresAt = now + 60000;
  const changes = [
    { sourceId: sAdd.sourceId, name: 'RP Add', kind: 'added' as const },
    { sourceId: sUpd.sourceId, name: 'RP Upd', kind: 'update' as const },
    { sourceId: sCon.sourceId, name: 'RP Con', kind: 'conflict' as const },
    { sourceId: sRemovedId, name: 'RP Removed', kind: 'removedRemote' as const },
  ];
  const owner = {
    ...createOwner(),
    async loadSources() { return serverSources; },
    async applySourceSubscription(_plan: unknown, sourceIds: string[]) {
      applySourceCalls += 1;
      if (advanceClockOnApply) {
        advanceClockOnApply = false;
        now = planExpiresAt + 1;
      }
      return sourceIds.slice();
    },
    async overwriteSubscriptionSource(sourceId: string, _candidate: unknown, expectedVersion: string) {
      overwriteCalls += 1;
      overwriteLog.push({ sourceId, expectedVersion });
    },
    async previewSourceSubscription(id: number) {
      if (previewOverride !== undefined) return previewOverride();
      return {
        subscriptionId: id,
        planId: `${id}:plan`,
        remoteDigest: 'a'.repeat(64),
        expiresAt: planExpiresAt,
        targetKind: 'bookSource' as const,
        changes,
      };
    },
    async readSourceDefinition(sourceId: string) {
      return {
        sourceId, sourceVersion: sourceId === sCon.sourceId ? sCon.sourceVersion : 'other-version',
        hasRawBookSource: true, text: '{}', identity: 'identity-' + sourceId,
      };
    },
    jsonDocuments: {
      loadOnlineJsonDocument: async () => ({
        text: JSON.stringify([
          { bookSourceUrl: sAdd.sourceId, bookSourceName: 'RP Add' },
          { bookSourceUrl: sCon.sourceId, bookSourceName: 'RP Con Remote' },
        ]),
      }),
    },
    prepareGroupedSourceDocument: () => ({
      items: [
        { index: 0, sourceId: sAdd.sourceId, name: 'RP Add', category: 'novel', supported: true, bookSource: { bookSourceUrl: sAdd.sourceId, bookSourceName: 'RP Add' } },
        { index: 1, sourceId: sCon.sourceId, name: 'RP Con', category: 'novel', supported: true, bookSource: { bookSourceUrl: sCon.sourceId, bookSourceName: 'RP Con Remote' } },
      ],
      failures: [],
      filteredUnsupportedCount: 0,
    }),
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('review-plan', () => true, () => {});
  try {
    await flushAsyncReads();
    const sub = { id: 31, name: 'RP Sub', url: 'https://rp-sub.example/s.json', type: 0 as const, autoUpdate: false, customOrder: 0, update: 1 };
    const freshReview = async () => {
      planExpiresAt = now + 60000;
      return await host.previewSubscription('review-plan', sub);
    };

    // Preview validates plan identity/kind/changes before exposing a review.
    previewOverride = () => ({
      subscriptionId: 31, planId: '31:bad', remoteDigest: 'a'.repeat(64),
      expiresAt: planExpiresAt, targetKind: 'replaceRule', changes,
    });
    await assert.rejects(() => host.previewSubscription('review-plan', sub), /订阅预览目标类型不符/);
    previewOverride = () => ({
      subscriptionId: 31, planId: '31:bad', remoteDigest: 'a'.repeat(64),
      expiresAt: planExpiresAt, targetKind: 'bookSource',
      changes: [changes[0], changes[0]],
    });
    await assert.rejects(() => host.previewSubscription('review-plan', sub), /订阅差异无效/);
    previewOverride = undefined;

    const review = await freshReview();
    assert.ok(review.plan);
    assert.deepEqual(review.changes.map((row) => [row.sourceId, row.kind]),
      [[sAdd.sourceId, 'added'], [sUpd.sourceId, 'update'], [sCon.sourceId, 'conflict'], [sRemovedId, 'removedRemote']]);
    assert.deepEqual(review.conflicts.map((row) => [row.sourceId, row.expectedVersion]),
      [[sCon.sourceId, sCon.sourceVersion]]);
    const policy = sourceReviewSelectionPolicy(review);
    assert.deepEqual(policy.selectableIds, [sAdd.sourceId, sUpd.sourceId, sCon.sourceId]);
    assert.deepEqual(policy.defaultSelectedIds, [sAdd.sourceId, sUpd.sourceId]);
    assert.equal(resolveSourceReviewEligibility(review).valid, true);
    assert.deepEqual(sourceReviewSelectedIds(review, [sCon.sourceId, sRemovedId, sCon.sourceId, sAdd.sourceId]),
      [sCon.sourceId, sAdd.sourceId]);

    const assertRejected = async (label: string, candidateReview: unknown, ids: string[], message: string) => {
      const beforeApply = applySourceCalls;
      const beforeOverwrite = overwriteCalls;
      const beforeReplace = countReplaceCalls();
      assert.equal(await host.applySubscription('review-plan', candidateReview as never, ids), 'failed', label);
      assert.equal(applySourceCalls, beforeApply, label);
      assert.equal(overwriteCalls, beforeOverwrite, label);
      assert.equal(countReplaceCalls(), beforeReplace, label);
      assert.equal(host.current().statusMessage, message, label);
    };

    // Conflict refs cannot authorize overwrites outside the rendered conflict rows.
    const conflict = review.conflicts[0]!;
    await assertRejected('ghost conflict', {
      ...review,
      conflicts: [...review.conflicts, { sourceId: 'https://ghost.example', candidate: { bookSourceUrl: 'https://ghost.example', bookSourceName: 'Ghost' }, expectedVersion: 'd'.repeat(64) }],
    }, ['https://ghost.example'], '请重新核对订阅更新预览');
    await assertRejected('cross-kind conflict', {
      ...review,
      conflicts: [...review.conflicts, { sourceId: sUpd.sourceId, candidate: { bookSourceUrl: sUpd.sourceId, bookSourceName: 'RP Upd' }, expectedVersion: sUpd.sourceVersion }],
    }, [sUpd.sourceId], '请重新核对订阅更新预览');
    await assertRejected('removed conflict', {
      ...review,
      conflicts: [{ sourceId: sRemovedId, candidate: { bookSourceUrl: sRemovedId, bookSourceName: 'RP Removed' }, expectedVersion: 'd'.repeat(64) }],
    }, [sRemovedId], '请重新核对订阅更新预览');
    await assertRejected('duplicate conflict', { ...review, conflicts: [conflict, conflict] }, [sCon.sourceId], '请重新核对订阅更新预览');
    await assertRejected('empty expected version', {
      ...review,
      conflicts: [{ ...conflict, expectedVersion: '   ' }],
    }, [sCon.sourceId], '请重新核对订阅更新预览');
    await assertRejected('null candidate', {
      ...review,
      conflicts: [{ ...conflict, candidate: null }],
    }, [sCon.sourceId], '请重新核对订阅更新预览');

    // Rendered rows must equal the current plan, and selections cannot be duplicated or rebound.
    await assertRejected('rendered rows mismatch', {
      ...review,
      changes: review.changes.map((row) => row.sourceId === sUpd.sourceId ? { ...row, kind: 'added' as const } : row),
    }, [sUpd.sourceId], '请重新核对订阅更新预览');
    await assertRejected('duplicate selection', review, [sAdd.sourceId, sAdd.sourceId], '请重新核对订阅更新预览');
    await assertRejected('unknown selection', review, ['https://unknown-review.example'], '请重新核对订阅更新预览');
    await assertRejected('plan target kind mismatch', {
      ...review,
      plan: { ...review.plan!, targetKind: 'replaceRule' as const },
    }, [sAdd.sourceId], '请重新核对订阅更新预览');

    const duplicateChange = { sourceId: sAdd.sourceId, name: 'RP Add', kind: 'added' as const };
    await assertRejected('duplicate plan changes', {
      ...review,
      changes: [duplicateChange, duplicateChange],
      plan: { ...review.plan!, changes: [duplicateChange, duplicateChange] },
    }, [sAdd.sourceId], '请重新核对订阅更新预览');

    // Replace-rule plans keep replace-rule semantics: no book-source conflict path.
    const sub2 = { id: 44, name: 'RP Replace', url: 'https://rp-replace.example/r.json', type: 2 as const, autoUpdate: false, customOrder: 0, update: 1 };
    const replaceReview = await host.previewSubscription('review-plan', sub2);
    assert.equal(replaceReview.plan?.targetKind, 'replaceRule');
    await assertRejected('replace target kind mismatch', {
      ...replaceReview,
      plan: { ...replaceReview.plan!, targetKind: 'bookSource' as const },
    }, ['RuleA\u001falpha'], '请重新核对订阅更新预览');
    await assertRejected('replace conflict ref', {
      ...replaceReview,
      conflicts: [{ sourceId: 'RuleA\u001falpha', candidate: { bookSourceUrl: 'https://rp-add.example', bookSourceName: 'X' }, expectedVersion: 'a'.repeat(64) }],
    }, ['RuleA\u001falpha'], '请重新核对订阅更新预览');

    const beforeReplace = countReplaceCalls();
    assert.equal(await host.applySubscription('review-plan', replaceReview, ['RuleA\u001falpha']), 'applied');
    assert.equal(countReplaceCalls(), beforeReplace + 1);

    // Selecting a resolved conflict explicitly overwrites it; added/update use the Core plan path.
    assert.equal(await host.applySubscription('review-plan', review, [sAdd.sourceId, sUpd.sourceId, sCon.sourceId]), 'applied');
    assert.equal(applySourceCalls, 1);
    assert.equal(overwriteCalls, 1);
    assert.deepEqual(overwriteLog, [{ sourceId: sCon.sourceId, expectedVersion: sCon.sourceVersion }]);
    assert.match(host.current().statusMessage, /已应用 3 项订阅更新/);

    // A plan that expires while the non-conflict part commits must not overwrite conflicts afterwards.
    now = originalNow();
    const expiringReview = await freshReview();
    advanceClockOnApply = true;
    const beforeExpiredApply = applySourceCalls;
    const beforeExpiredOverwrite = overwriteCalls;
    assert.equal(await host.applySubscription('review-plan', expiringReview, [sAdd.sourceId, sCon.sourceId]), 'partial');
    assert.equal(applySourceCalls, beforeExpiredApply + 1);
    assert.equal(overwriteCalls, beforeExpiredOverwrite);
    assert.match(host.current().statusMessage, /已应用 1 项订阅更新/);
    assert.match(host.current().statusMessage, /重新预览/);
    assert.match(host.current().statusMessage, /请重新核对订阅更新预览/);

    // An expired plan is rejected before any write.
    now = planExpiresAt + 1;
    const expiredReview = await host.previewSubscription('review-plan', sub);
    const stalePlanReview = { ...expiredReview, plan: { ...expiredReview.plan!, expiresAt: now - 1 } };
    await assertRejected('expired plan', stalePlanReview, [sAdd.sourceId], '请重新核对订阅更新预览');
  } finally {
    Date.now = originalNow;
    host.detach('review-plan');
    fixture.nextCatalog = previousCatalog;
  }
});

test('R5-10: single-row toggle ACK preserves listReadError until deferred readback succeeds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  currentSnapshot = { blocked: false, method: '', message: '' };
  let loadCalls = 0;
  let failReload = true;
  const owner = {
    ...createOwner(),
    async loadSources() {
      ++loadCalls;
      if (loadCalls === 1) {
        return [
          { sourceId: 'a', name: 'Source A', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
          { sourceId: 'b', name: 'Source B', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
        ];
      }
      if (failReload) throw new Error('readback down');
      return [
        { sourceId: 'a', name: 'Source A', enabled: false, sourceVersion: 'v2-a', group: '', hasExplore: false },
        { sourceId: 'b', name: 'Source B', enabled: false, sourceVersion: 'v2-b', group: '', hasExplore: false },
      ];
    },
    async updateSource(sourceId: string) {
      return `v2-${sourceId}`;
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r5-10-readback', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.setEnabled('r5-10-readback', ['a'], false, false, { a: 'v1' }, false);
    t.mock.timers.tick(150);
    await flushAsyncReads();
    assert.equal(host.current().listReadFailed, true);
    assert.match(host.current().statusMessage, /readback down/);

    failReload = false;
    await host.setEnabled('r5-10-readback', ['b'], false, false, { b: 'v1' }, false);
    assert.equal(host.current().sources.find(row => row.sourceId === 'b')?.enabled, false,
      'B must reflect confirmed toggle immediately before reload settles');
    assert.equal(host.current().listReadFailed, true,
      'prior listReadError must stay active until deferred readback confirms success');
    assert.match(host.current().statusMessage, /readback down/);

    t.mock.timers.tick(150);
    await flushAsyncReads();
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().statusKind, 'success');
    assert.doesNotMatch(host.current().statusMessage, /readback down/);
  } finally {
    host.detach('r5-10-readback');
  }
});

test('R5-10: suppressSuccessStatus toggle clears prior non-recovery error status on ACK', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failToggleOnce = true;
  const owner = {
    ...createOwner(),
    async loadSources() {
      return [{ sourceId: 'a', name: 'Source A', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
    },
    async updateSource() {
      if (failToggleOnce) { failToggleOnce = false; throw new Error('prior toggle failed'); }
      return 'v2';
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r5-10-clear-stale-status', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.setEnabled('r5-10-clear-stale-status', ['a'], false, true, { a: 'v1' });
    assert.equal(host.current().statusKind, 'error');
    assert.equal(host.current().statusMessage, 'prior toggle failed');

    await host.setEnabled('r5-10-clear-stale-status', ['a'], false, true, { a: 'v1' }, true);
    assert.equal(host.current().statusKind, 'idle');
    assert.equal(host.current().statusMessage, '');
    assert.equal(host.current().listReadFailed, false);
  } finally {
    host.detach('r5-10-clear-stale-status');
  }
});

test('R5-10: queued non-toggle mutation hitting blocked gateway preserves A exact recovery message', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const releaseA = Promise.withResolvers<void>();
  const owner = {
    ...createOwner(),
    async loadSources() {
      return [{ sourceId: 'a', name: 'Source A', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false }];
    },
    async updateSource() {
      await releaseA.promise;
      currentSnapshot = { blocked: true, method: 'source.update', message: '源 A 写入结果待核对' };
      throw new Error('源 A 写入结果待核对');
    },
    async saveEditableSource() {
      throw new Error('请先核对当前规则操作');
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r5-10-blocked-nontoggle', () => true, () => {});
  try {
    await flushAsyncReads();
    const toggleA = host.setEnabled('r5-10-blocked-nontoggle', ['a'], false, false, { a: 'v1' }, false);
    const editQueued = host.saveEditor('r5-10-blocked-nontoggle', 'a', '{}');
    await flushAsyncReads();
    releaseA.resolve();
    await Promise.all([toggleA, editQueued]);
    assert.equal(host.current().statusMessage, '源 A 写入结果待核对',
      'queued non-toggle mutation must not overwrite A recovery warning with generic blocked text');
    assert.equal(host.current().recoveryWarning, true);
  } finally {
    releaseA.resolve();
    host.detach('r5-10-blocked-nontoggle');
  }
});

test('R5-10: queued toggle B hitting blocked gateway preserves A exact recovery message', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const releaseA = Promise.withResolvers<void>();
  const owner = {
    ...createOwner(),
    async loadSources() {
      return [
        { sourceId: 'a', name: 'Source A', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
        { sourceId: 'b', name: 'Source B', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
      ];
    },
    async updateSource(sourceId: string) {
      if (sourceId === 'a') {
        await releaseA.promise;
        currentSnapshot = { blocked: true, method: 'source.update', message: '源 A 写入结果待核对' };
        throw new Error('源 A 写入结果待核对');
      }
      throw new Error('请先核对当前规则操作');
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r5-10-blocked', () => true, () => {});
  try {
    await flushAsyncReads();
    const toggleA = host.setEnabled('r5-10-blocked', ['a'], false, false, { a: 'v1' }, false);
    const toggleB = host.setEnabled('r5-10-blocked', ['b'], false, false, { b: 'v1' }, false);
    await flushAsyncReads();
    releaseA.resolve();
    const [resA, resB] = await Promise.all([toggleA, toggleB]);
    assert.equal(resA.blocked, true);
    assert.equal(resB.blocked, true);
    assert.equal(host.current().statusMessage, '源 A 写入结果待核对',
      'queued toggle B must not overwrite A recovery warning with generic blocked text');
    assert.equal(host.current().recoveryWarning, true);
  } finally {
    releaseA.resolve();
    host.detach('r5-10-blocked');
  }
});

test('R6-16 SOURCE_VERSION_DRIFT exposes actionable user status, enables list reload, clears on recovery, and keeps machine code', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  let failList = false;
  let version: string | undefined = undefined;
  let toggleCalls = 0;
  const owner = {
    ...createOwner(),
    async loadSources() {
      if (failList) throw new Error('network timeout');
      return [{ sourceId: 's-drift', name: 'Drift Src', enabled: true, group: '', hasExplore: false, sourceVersion: version }];
    },
    async updateSource(_id: string, patch: { expectedSourceVersion?: string }) {
      toggleCalls += 1;
      assert.equal(patch.expectedSourceVersion, 'v-fresh');
      return 'v-next';
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r6-16', () => true, () => {});
  try {
    await flushAsyncReads();
    // Refresh failure -> detach -> reopen -> missing version row triggers drift without dispatch.
    failList = true;
    await host.reload('r6-16');
    assert.equal(host.current().listReadFailed, true);
    host.detach('r6-16');
    failList = false;
    host.attach('r6-16-reopen', () => true, () => {});
    await flushAsyncReads();

    const res = await host.setEnabled('r6-16-reopen', ['s-drift'], false, false);
    assert.equal(toggleCalls, 0);
    assert.equal(res.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(res.errorMessage ?? '', /重新读取/);
    assert.doesNotMatch(res.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);
    assert.equal(host.current().listReadFailed, true);
    assert.equal(host.current().statusKind, 'error');
    assert.doesNotMatch(host.current().statusMessage, /SOURCE_VERSION_DRIFT/);
    assert.match(host.current().statusMessage, /重新读取/);

    // Reload brings back versioned row, clears drift status, and retry succeeds.
    version = 'v-fresh';
    await host.reload('r6-16-reopen');
    assert.equal(host.current().listReadFailed, false);
    assert.equal(host.current().statusKind, 'idle');
    assert.equal(host.current().statusMessage, '');

    const ok = await host.setEnabled('r6-16-reopen', ['s-drift'], false, false);
    assert.equal(toggleCalls, 1);
    assert.equal(ok.failedCount, 0);
    assert.deepEqual(ok.updatedIds, ['s-drift']);
  } finally {
    host.detach('r6-16');
    host.detach('r6-16-reopen');
  }
});

test('R6-16 partial multi-chunk SOURCE_VERSION_DRIFT preserves partial failure message after automatic reload succeeds', async () => {
  currentSnapshot = { blocked: false, method: '', message: '' };
  const total = 5001;
  const rows = Array.from({ length: total }, (_v, idx) => ({
    sourceId: `chunk-${idx}`, name: `Chunk ${idx}`, enabled: true, group: '', hasExplore: false, sourceVersion: 'v1',
  }));
  let batchCalls = 0;
  const owner = {
    ...createOwner(),
    async loadSources() {
      return rows.map((row) => ({ ...row }));
    },
    async updateSourcesBatch(updates: Array<{ sourceId: string }>) {
      batchCalls += 1;
      if (batchCalls === 1) {
        const updatedVersions: Record<string, string> = {};
        for (const item of updates) updatedVersions[item.sourceId] = 'v2';
        return { updatedVersions };
      }
      throw new Error('SOURCE_VERSION_DRIFT');
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r6-16-chunk', () => true, () => {});
  try {
    await flushAsyncReads();
    const res = await host.setEnabled('r6-16-chunk', rows.map((row) => row.sourceId), false, false);
    assert.equal(batchCalls, 2);
    assert.equal(res.updatedIds.length, 5000);
    assert.equal(res.failedCount, 1);
    assert.equal(res.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(res.errorMessage ?? '', /已更新 5000 个书源.*重新读取/);
    assert.doesNotMatch(res.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);
    assert.equal(host.current().statusKind, 'error');
    assert.match(host.current().statusMessage, /已更新 5000 个书源，其余批次失败/);
    assert.doesNotMatch(host.current().statusMessage, /SOURCE_VERSION_DRIFT/);
  } finally {
    host.detach('r6-16-chunk');
  }
});

test('R6-23 editGroupWithOutcome with editor ownership keeps parent statusMessage clean on non-blocked rejections', async () => {
  const groupingHooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true });
  let SourceGroupingPresentation: typeof import('../../entry/src/main/ets/features/source/presentation/SourceGroupingPresentation.ets').SourceGroupingPresentation;
  try {
    ({ SourceGroupingPresentation } =
      await import('../../entry/src/main/ets/features/source/presentation/SourceGroupingPresentation.ets'));
  } finally {
    groupingHooks.deregister();
  }
  const fixture = (globalThis as Record<string, unknown>).__sourceOrchTest as { nextCatalog?: () => unknown };
  const previousCatalog = fixture.nextCatalog;
  currentSnapshot = { blocked: false, method: '', message: '' };
  let rejectReason: string | undefined = '服务端拒绝创建分组';
  let blockNext = false;
  fixture.nextCatalog = () => ({ version: 1, revision: 3, groups: [{ groupId: 'g1', name: 'OldName' }], memberships: [] });
  const owner = {
    ...createOwner(),
    async mutateSourceGroup(input: { action: string; groupId?: string; name?: string }) {
      if (blockNext) {
        currentSnapshot = { blocked: true, method: 'source.group.mutate', message: '分组结果待核对' };
        throw new Error('分组结果待核对');
      }
      if (rejectReason !== undefined) throw new Error(rejectReason);
      return { version: 1, revision: 4, action: input.action, groupId: input.groupId ?? 'g2', affectedSourceIds: [] };
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r6-23', () => true, () => {});
  try {
    await flushAsyncReads();
    await host.refreshCatalog('r6-23');
    assert.equal(host.current().statusMessage, '');

    // Ordinary create rejection stays in editor outcome, never pollutes parent status.
    const createFail = await host.editGroupWithOutcome('r6-23', { action: 'create', nameDraft: 'Dup' }, 'editor');
    assert.equal(createFail.ok, false);
    assert.equal(createFail.blocked, false);
    assert.equal(createFail.errorMessage, '服务端拒绝创建分组');
    assert.equal(host.current().statusMessage, '');

    // Ordinary rename rejection also stays in editor outcome.
    rejectReason = '分组名冲突';
    const renameFail = await host.editGroupWithOutcome('r6-23', { action: 'rename', groupId: 'g1', nameDraft: 'Taken' }, 'editor');
    assert.equal(renameFail.ok, false);
    assert.equal(renameFail.errorMessage, '分组名冲突');
    assert.equal(host.current().statusMessage, '');

    // Quick group dialog clears quickGroupError on close so it never leaks to the filter sheet.
    const grouping = new SourceGroupingPresentation();
    grouping.openGroupPanel();
    assert.equal(grouping.openQuickGroupCreate('', host.current().catalog, true, false, false), true);
    grouping.quickGroupError = renameFail.errorMessage!;
    assert.equal(grouping.closeQuickGroupCreate('catalog'), true);
    assert.equal(grouping.groupPanel, true);
    assert.equal(grouping.quickGroupError, '');

    // Retry after editing succeeds cleanly.
    rejectReason = undefined;
    const retryOk = await host.editGroupWithOutcome('r6-23', { action: 'rename', groupId: 'g1', nameDraft: 'NewName' }, 'editor');
    assert.equal(retryOk.ok, true);
    assert.equal(host.current().statusKind, 'success');

    // Blocked rejection still publishes parent recovery warning.
    blockNext = true;
    const blockedRes = await host.editGroupWithOutcome('r6-23', { action: 'create', nameDraft: 'Pending' }, 'editor');
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.blocked, true);
    assert.equal(host.current().recoveryWarning, true);
    assert.equal(host.current().statusMessage, '分组结果待核对');
  } finally {
    fixture.nextCatalog = previousCatalog;
    host.detach('r6-23');
  }
});
