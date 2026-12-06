import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  ['@reader/core-harmony', 'export class ReaderCoreRequestError extends Error {}'],
  ['../../../app/ReaderRuntimeOwner', `export class ReaderRuntimeOwner {
    static isCurrent(owner) { return Boolean(owner?.__current); }
  }`],
  ['../../../app/diagnostics/ReaderUIVerificationProbe', `export const ReaderUIVerificationProbe = {
    enabled() { return false; }, emit() {},
  };`],
  ['../../settings/application/RulesManagementGateway', `export class RulesManagementGateway {
    constructor(owner) { this.owner = owner; }
    mutationSnapshot() { return globalThis.__sourceOrchTest.snapshot(); }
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
    async loadSourceGroupCatalog() { return { revision: 1, groups: [] }; }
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

(globalThis as Record<string, unknown>).__sourceOrchTest = {
  snapshot: () => currentSnapshot,
  clearBlocked: () => { currentSnapshot = { ...currentSnapshot, blocked: false, message: '' }; },
  rulesCalls,
  sourceCalls,
  loginCalls,
  clearReportCalls,
  phase1Request: () => phase1Request,
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const adapter = shim.get(specifier);
    return adapter === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(adapter)}`, shortCircuit: true };
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.ets')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const stripped = stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: url });
      return { format: 'module', source: stripped, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { SourceOrchestrator } =
  await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts'.replace(/\.ts$/, '.ets'));
hooks.deregister();

function createOwner() {
  return {
    __current: true,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    rememberSourceLoginState: (sourceId: string, header?: Record<string, string>) => {
      rememberedLogins.push({ sourceId, header });
    },
    executeSourceLoginRequest: async () => ({ body: '{"token":"ok"}' }),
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
  assert.deepEqual(rulesCalls, ['recover:false', 'listRuleSubscriptions', 'recover:true', 'listRuleSubscriptions']);
  assert.deepEqual(sourceCalls, []);
  assert.equal(snapshots.at(-1)?.subscriptions.length, 1);

  rulesCalls.length = 0;
  currentSnapshot = { blocked: true, method: 'source.upsert', message: 'pending source', subscription: undefined };
  await orch.loadOriginal('id-1', true);
  assert.deepEqual(sourceCalls, ['recover:true']);
  assert.deepEqual(rulesCalls, []);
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
