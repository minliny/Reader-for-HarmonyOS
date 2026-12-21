import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import type { BookRequestOptions } from '../../entry/src/main/ets/common/BookRequestTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(r) { return r?._alive !== false; } }',
    '/ReaderRuntimeIdentity': 'export function isCurrentRuntimeOwner(r) { return r?._alive !== false; }',
    '/ReaderRuntimePort': `
      export function isCurrentRuntimeRequestPort(r) { return r?._alive !== false; }
      export function currentRuntimeRequestPort() { return {}; }
    `,
    '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled() { return false; } };',
  },
});

const { SourceLoginScopedState, resolveSourceLoginFailureMessage } = await import('../../entry/src/main/ets/common/SourceLoginSession.ts');
const { SourceGateway } =
  await import('../../entry/src/main/ets/features/source/application/SourceGateway.ts');
const { sourceRowActionEligibility, sourceToggleNeedsRecovery } =
  await import('../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts');
const { RulesManagementGateway, RulesMutationOwner } =
  await import('../../entry/src/main/ets/features/settings/application/RulesManagementGateway.ts');
const { ReaderRuntimeDirectExecutor } = await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/common/BookRequestTypes.ts');

after(() => {
  hooks.deregister();
});

test('disabling and re-enabling a source via real Core preserves login cookies while deletion clears them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-source-cookie-policy-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;

  try {
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
    const activeCli = cli;
    const sourceId = 'https://login-source.example/';
    await activeCli.request('source.import', {
      sourceId,
      bookSource: {
        bookSourceName: 'Login Source',
        bookSourceUrl: sourceId,
        loginUrl: 'https://login-source.example/login',
        enabled: true,
      },
    });

    const clearedCookies: string[] = [];
    let failNextCookieClear = false;
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir }),
      supportsCoreCapability: (cap: string) =>
        cap === 'rules.mutation.exact.v1' ||
        cap === 'rules.mutation.source-management.v1' ||
        cap === 'source.list.summary.v1',
      sourceHost: {
        clearSourceCookieSession: async (id: string) => {
          if (failNextCookieClear) {
            throw new Error('transient cookie failure');
          }
          clearedCookies.push(id);
        },
        takeSourceHttpDiagnostics: () => [],
      },
      request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
        activeCli.request(method, params, opts as never),
    };

    const gateway = new SourceGateway(runtime as never);
    const cookiePath = join(filesDir, 'reader-source-cookie-cleanup-v1.json');

    // Disabling must preserve cookies and must not write cleanup recovery state.
    await gateway.updateSource(sourceId, { enabled: false }, () => true);
    assert.deepEqual(clearedCookies, []);
    assert.equal(gateway.originalMutationSnapshot()?.blocked, false);

    // Re-enabling preserves cookies as well.
    await gateway.updateSource(sourceId, { enabled: true }, () => true);
    assert.deepEqual(clearedCookies, []);

    // Deleting a source still enforces persisted cookie cleanup and recovers after failure.
    failNextCookieClear = true;
    const blockedDelete = await gateway.deleteSources([sourceId], () => true);
    assert.equal(blockedDelete.deletedCount, 1);
    assert.equal(blockedDelete.cookieCleanupFailures, 1);
    assert.equal(gateway.originalMutationSnapshot()?.blocked, true);
    const persisted = JSON.parse(readFileSync(cookiePath, 'utf8')) as { method?: string; sourceIds?: string[] };
    assert.equal(persisted.method, 'source.delete');
    assert.deepEqual(persisted.sourceIds, [sourceId]);

    failNextCookieClear = false;
    const recovered = await gateway.recoverOriginalSource(() => true, true);
    assert.equal(recovered?.blocked, false);
    assert.deepEqual(clearedCookies, [sourceId]);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
  } finally {
    await cli?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('stale pre-upgrade source.update cookie cleanup file is drained cleanly without clearing cookies or blocking writes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-source-cookie-drain-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;

  try {
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
    const activeCli = cli;
    const cookiePath = join(filesDir, 'reader-source-cookie-cleanup-v1.json');
    writeFileSync(cookiePath, JSON.stringify({
      operationId: 'legacy-op/1',
      sequence: 1,
      method: 'source.update',
      sourceIds: ['https://stale-disable.example/'],
    }));

    const clearedCookies: string[] = [];
    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir }),
      supportsCoreCapability: (cap: string) =>
        cap === 'rules.mutation.exact.v1' || cap === 'rules.mutation.source-management.v1',
      sourceHost: {
        clearSourceCookieSession: async (id: string) => { clearedCookies.push(id); },
      },
      request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
        activeCli.request(method, params, opts as never),
    };

    const owner = RulesMutationOwner.forRuntime(runtime as never);
    assert.equal((await owner.pendingCookieCleanupOperationId()) !== undefined, false);
    assert.equal(await owner.hasPendingPersistedRecovery(), false);
    assert.equal(owner.snapshot().blocked, false);
    assert.equal(readFileSync(cookiePath, 'utf8'), '');
    assert.deepEqual(clearedCookies, []);
  } finally {
    await cli?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('SourceGateway passes real Core first-phase login receipts to the second command', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-form-login-receipts-'));
  const inputs: Record<string, unknown>[] = [];
  const receipts: Record<string, unknown>[] = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory: join(root, 'core-data'),
    beforeDispatch(method, params) {
      if (method === 'source.login.submit') inputs.push(params);
    },
    onResult(method, _params, event) {
      if (method === 'source.login.submit') receipts.push(event.data);
    },
  }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });

  const sourceId = 'https://form-login.example.test';
  await cli.request('source.import', {
    sourceId,
    bookSource: {
      bookSourceName: 'Form Login',
      bookSourceUrl: sourceId,
      loginUrl: `@js: function login() {
        if (!result.body()) {
          source.putLoginInfo('challenge', 'fixture-info');
          source.putLoginHeader('X-Session', 'fixture-header');
          return baseUrl + '/session';
        }
        source.putLoginInfo({ verified: result.body() });
        source.putLoginHeader({ 'X-Verified': 'fixture-replacement' });
      }`,
      loginCheckJs: "result.body() === 'fixture-response'",
    },
  });
  const loginState = new SourceLoginScopedState();
  const gateway = new SourceGateway({
    _alive: true,
    request: cli.request,
    supportsCoreCapability: () => false,
    sourceHost: {
      sourceLoginInfo: (id: string) => loginState.info(id),
      sourceLoginHeader: (id: string) => loginState.header(id),
    },
  } as never);
  assert.equal((await gateway.inspectLogin(sourceId)).mode, 'form');
  const first = await gateway.submitLogin(sourceId, {});
  assert.equal(first.request?.['url'], `${sourceId}/session`);
  assert.deepEqual(first.updatedLoginInfo, { challenge: 'fixture-info' });
  assert.deepEqual(first.updatedLoginHeader, { 'X-Session': 'fixture-header' });

  loginState.remember(sourceId, first);
  const second = await gateway.submitLogin(sourceId, {}, undefined, 'fixture-response');
  assert.equal(second.request, undefined);
  assert.equal(second.updatedLoginInfo?.['verified'], 'fixture-response');
  assert.equal(receipts.length, 2);
  assert.equal(inputs[0]['loginInfo'], undefined);
  assert.equal(inputs[0]['loginHeader'], undefined);
  assert.deepEqual(inputs[1]['loginInfo'], receipts[0]['updatedLoginInfo']);
  assert.deepEqual(inputs[1]['loginHeader'], receipts[0]['updatedLoginHeader']);
  assert.equal(inputs[1]['responseBody'], 'fixture-response');

  loginState.remember(sourceId, second);
  assert.deepEqual(loginState.info(sourceId), { verified: 'fixture-response' });
  assert.deepEqual(loginState.header(sourceId), { 'X-Verified': 'fixture-replacement' });
});

test('real source catalog makes button-only and dynamic login reachable without a login URL', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-catalog-login-'));
  const calls: string[] = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory: join(root, 'core-data'),
    beforeDispatch(method) { calls.push(method); },
  }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });

  const definitions = [
    { id: 'none', mode: 'none', rule: {} },
    { id: 'empty', mode: 'none', rule: { loginUi: '[  ]', loginUrl: '   ' } },
    { id: 'url', mode: 'webview', rule: { loginUrl: '/login' } },
    { id: 'button', mode: 'form', rule: {
      loginUi: JSON.stringify([{ name: 'Continue', type: 'button', action: "source.putLoginInfo('approved', 'yes')" }]),
    } },
    { id: 'fields', mode: 'form', rule: {
      loginUi: JSON.stringify([{ name: 'account', type: 'text' }]), loginUrl: '/form?account={{account}}',
    } },
    { id: 'script', mode: 'form', rule: { loginUrl: "function login() { source.putLoginInfo('approved','yes'); }" } },
    { id: 'dynamic', mode: 'form', rule: {
      loginUi: "@js: JSON.stringify([{name:'Dynamic',type:'button',action:\"source.putLoginInfo('approved','yes')\"}])",
    } },
  ];
  for (const { id, rule } of definitions) {
    const sourceId = `https://${id}.catalog-login.example.test`;
    await cli.request('source.import', { sourceId, bookSource: {
      bookSourceName: id, bookSourceUrl: sourceId, enabled: false, ...rule,
    } });
  }
  const gateway = new SourceGateway({
    _alive: true,
    request: cli.request,
    sourceHost: { sourceLoginInfo: () => undefined, sourceLoginHeader: () => undefined },
    supportsCoreCapability: cli.supportsCoreCapability,
  } as never);
  const state = { busy: false, blocked: false, catalogReady: true, detail: false, group: 'ungrouped' };
  calls.length = 0;
  const catalog = await gateway.loadSources();
  assert.deepEqual(calls, ['source.list'], 'catalog loading must not execute login scripts');
  const observed = await Promise.all(catalog.map(async (source) => {
    const inspection = await gateway.inspectLogin(source.sourceId);
    assert.equal(inspection.mode, definitions.find(({ id }) => id === source.name)?.mode, source.name);
    assert.equal(source.enabled, false);
    const decision = sourceRowActionEligibility(state, source, 'login');
    return [source.name, decision.visible && decision.enabled] as const;
  }));
  assert.deepEqual(Object.fromEntries(observed),
    Object.fromEntries(definitions.map(({ id, mode }) => [id, mode !== 'none'])));
  for (const id of ['button', 'dynamic', 'script']) {
    const source = catalog.find((entry) => entry.name === id)!;
    const inspection = await gateway.inspectLogin(source.sourceId);
    const submission = await gateway.submitLogin(source.sourceId, {}, inspection.fields[0]?.action);
    assert.equal(submission.updatedLoginInfo?.['approved'], 'yes', id);
  }
  const fields = catalog.find((source) => source.name === 'fields')!;
  const submission = await gateway.submitLogin(fields.sourceId, { account: 'fixture' });
  assert.equal(submission.request?.['url'], `${fields.sourceId}/form?account=fixture`);
});

test('real source editor projects the acknowledged login declaration when bulk readback fails', async t => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-edit-login-projection-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  let blockBulkList = false;
  const acknowledgments: unknown[] = [];
  const runtime = {
    supportsCoreCapability: cli.supportsCoreCapability,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    async request(method: string, params: Record<string, unknown> = {}, opts?: BookRequestOptions) {
      if (opts?.canDispatch?.() === false) throw new Error('not dispatched');
      if (blockBulkList && method === 'source.list' && params['sourceId'] === undefined) {
        throw new Error('bulk source list unavailable after write');
      }
      const event = await cli.request(method, params, opts);
      if (method === 'rules.mutation.apply') acknowledgments.push(event.data['outcome']);
      return event;
    },
  };
  const gateway = new SourceGateway(runtime as never);
  const sourceId = 'https://edit-login.example.test';
  const button = JSON.stringify([{ name: 'Login', type: 'button', action: "source.putLoginInfo('ready','yes')" }]);
  const dynamic = "@js: JSON.stringify([{name:'Dynamic',type:'button',action:'login()'}])";
  await cli.request('source.import', { sourceId, bookSource: {
    bookSourceUrl: sourceId, bookSourceName: 'Original', bookSourceType: 0, enabled: false, loginUi: button,
  } });
  const orchestrator = new SourceOrchestrator(runtime as never);
  const page = 'source-editor-login-projection';
  orchestrator.attach(page, () => true, () => {});
  t.after(() => orchestrator.detach(page));
  await orchestrator.reload(page);
  const state = { busy: false, blocked: false, catalogReady: true, detail: false, group: 'ungrouped' };
  const cases = [
    { name: 'Renamed', config: { loginUi: button }, visible: true },
    { name: 'New dynamic declaration', config: { loginUi: dynamic }, visible: true },
    { name: 'Empty declaration', config: { loginUi: '[  ]' }, visible: false },
    { name: 'Page only', config: { loginUrl: '/login' }, visible: true },
    { name: 'Removal', config: {}, visible: false },
  ];
  for (const { name, config, visible } of cases) {
    const version = orchestrator.current().sources[0].sourceVersion;
    assert.match(version ?? '', /^[a-f0-9]{64}$/);
    const definition = JSON.parse((await orchestrator.loadEditor(page, sourceId))!) as Record<string, unknown>;
    const { loginUi: _previousDeclaration, loginUrl: _previousUrl, ...rest } = definition;
    blockBulkList = true;
    assert.equal(await orchestrator.saveEditor(page, sourceId,
      JSON.stringify({ ...rest, bookSourceName: name, ...config })), true);
    const after = orchestrator.current();
    const row = after.sources[0];
    assert.equal(row.name, name);
    assert.equal(row.sourceVersion, undefined);
    assert.deepEqual(after.pendingBaselineSourceIds, [sourceId]);
    assert.match(after.statusMessage, /已保存.*bulk source list unavailable after write/);
    const [persisted] = await gateway.loadSources(sourceId);
    assert.equal(persisted.name, name);
    assert.notEqual(persisted.sourceVersion, version);
    assert.equal(sourceRowActionEligibility(state, persisted, 'login').visible, visible, name);
    assert.equal(sourceRowActionEligibility(state, row, 'login').visible, visible, name);
    blockBulkList = false;
    await orchestrator.reload(page);
    assert.equal(orchestrator.current().sources[0].sourceVersion, persisted.sourceVersion);
  }
  assert.deepEqual(acknowledgments, cases.map(() => 'applied'));
});

test('ordinary real source subscription updates preserve known login hints until bulk readback succeeds', async t => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-subscription-login-projection-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  const pageSourceId = 'https://page.subscription-login.example.test';
  const buttonSourceId = 'https://button.subscription-login.example.test';
  const loginUrl = 'https://page.subscription-login.example.test/login';
  const loginUi = JSON.stringify([{ name: 'Login', type: 'button', action: "source.putLoginInfo('ready','yes')" }]);
  const subscribedSources = [
    { bookSourceUrl: pageSourceId, bookSourceName: 'Page Login', loginUrl },
    { bookSourceUrl: buttonSourceId, bookSourceName: 'Button Login', loginUi },
  ];
  const sourceIds = subscribedSources.map(source => source.bookSourceUrl);
  let text = JSON.stringify(subscribedSources);
  let blockBulkList = false;
  let bulkListFailures = 0;
  const applied: Array<{ sourceIds: unknown; outcome: unknown }> = [];
  const runtime = {
    supportsCoreCapability: cli.supportsCoreCapability,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    jsonDocuments: { loadOnlineJsonDocument: async () => ({ text }) },
    async request(method: string, params: Record<string, unknown> = {}, opts?: BookRequestOptions) {
      if (opts?.canDispatch?.() === false) throw new Error('not dispatched');
      if (blockBulkList && method === 'source.list' && params['sourceId'] === undefined) {
        bulkListFailures++;
        throw new Error('bulk source list unavailable after subscription write');
      }
      const event = await cli.request(method, params, opts);
      if (method === 'rules.mutation.apply') {
        const mutation = params.mutation as { method: string; params: Record<string, unknown> };
        if (mutation.method === 'rule-sub.update.apply.v1') {
          applied.push({ sourceIds: mutation.params.sourceIds, outcome: event.data['outcome'] });
        }
      }
      return event;
    },
  };
  const rules = new RulesManagementGateway(runtime as never);
  const gateway = new SourceGateway(runtime as never);
  const host = new SourceOrchestrator(runtime as never);
  const page = 'subscription-login-projection';
  const subscription = await rules.saveRuleSubscription({
    id: 67, name: 'Login Sources', url: 'https://subscriptions.example.test/login-sources.json',
    type: 0, autoUpdate: false, customOrder: 0,
  });
  host.attach(page, () => true, () => {});
  t.after(() => host.detach(page));
  await host.reload(page);
  const initial = await host.previewSubscription(page, subscription);
  assert.deepEqual(initial.changes.map(row => row.kind), ['added', 'added']);
  assert.equal(await host.applySubscription(page, initial, sourceIds), 'applied', host.current().statusMessage);

  const before = new Map(host.current().sources.map(row => [row.sourceId, row]));
  assert.equal(before.get(pageSourceId)?.loginUrl, loginUrl);
  assert.equal(before.get(buttonSourceId)?.hasLoginUi, true);
  const updatedNames = new Map(subscribedSources.map(source => [source.bookSourceUrl, `${source.bookSourceName} Updated`]));
  text = JSON.stringify(subscribedSources.map(source => ({
    ...source, bookSourceName: updatedNames.get(source.bookSourceUrl),
  })));
  const [latestSubscription] = await rules.listRuleSubscriptions();
  const preview = await host.previewSubscription(page, latestSubscription);
  assert.deepEqual(preview.changes.map(row => row.kind), ['update', 'update']);
  assert.deepEqual(preview.conflicts, []);
  blockBulkList = true;
  assert.equal(await host.applySubscription(page, preview, sourceIds), 'applied', host.current().statusMessage);
  assert.deepEqual(applied, [
    { sourceIds, outcome: 'applied' },
    { sourceIds, outcome: 'applied' },
  ]);
  assert.ok(bulkListFailures > 0);
  const after = host.current();
  assert.equal(after.listReadFailed, true);
  assert.deepEqual(new Set(after.pendingBaselineSourceIds), new Set(sourceIds));
  const state = { busy: false, blocked: false, catalogReady: true, detail: false, group: 'ungrouped' };
  const persistedVersions = new Map<string, string | undefined>();
  for (const sourceId of sourceIds) {
    const [persisted] = await gateway.loadSources(sourceId);
    const row = after.sources.find(candidate => candidate.sourceId === sourceId)!;
    assert.equal(persisted.name, updatedNames.get(sourceId));
    assert.match(persisted.sourceVersion ?? '', /^[a-f0-9]{64}$/);
    assert.notEqual(persisted.sourceVersion, before.get(sourceId)?.sourceVersion);
    persistedVersions.set(sourceId, persisted.sourceVersion);
    assert.equal(row.name, persisted.name);
    assert.equal(row.sourceVersion, undefined);
    assert.equal(row.loginUrl, persisted.loginUrl, sourceId);
    assert.equal(row.hasLoginUi, persisted.hasLoginUi, sourceId);
    assert.equal(sourceRowActionEligibility(state, row, 'login').visible, true, sourceId);
  }
  blockBulkList = false;
  await host.reload(page);
  assert.equal(host.current().listReadFailed, false);
  assert.deepEqual(host.current().pendingBaselineSourceIds, []);
  for (const row of host.current().sources) {
    assert.equal(row.sourceVersion, persistedVersions.get(row.sourceId));
  }
});

test('real Core source.update rejects stale expectedSourceVersion with 0 mutations, returns new version on match, and replays M2 receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-source-update-guard-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;

  try {
    cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
    const activeCli = cli;
    const sourceId = 'https://guard-test.example/';
    await activeCli.request('source.import', {
      sourceId,
      baseUrl: sourceId,
      bookSource: {
        bookSourceName: 'Guard Source',
        bookSourceUrl: sourceId,
        enabled: true,
        bookSourceType: 0,
        searchUrl: `${sourceId}search?q={{key}}`,
        ruleSearch: { bookList: 'li', name: 'a@text', bookUrl: 'a@href' },
      },
    });
    const listBefore = (await activeCli.request('source.list', { sourceId, includeBookSource: false })).data['sources'] as Array<Record<string, unknown>>;
    const initialVersion = String(listBefore[0]['sourceVersion']);
    assert.ok(initialVersion.length > 0);

    const runtime = {
      _alive: true,
      getUIAbilityContext: () => ({ filesDir }),
      supportsCoreCapability: () => false,
      request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
        activeCli.request(method, params, opts as never),
    };
    const gateway = new SourceGateway(runtime as never);

    const isSourceVersionConflict = (err: unknown): boolean => {
      const details = (err as { event?: { error?: { details?: Record<string, unknown> } } }).event?.error?.details;
      return details?.['reason'] === 'sourceVersionConflict' ||
        (err instanceof Error && /source changed since the edit was opened/.test(err.message));
    };

    // 1. Stale expectedSourceVersion must reject and leave enabled=true untouched.
    const staleVersion = initialVersion.startsWith('0') ? '1'.repeat(64) : '0'.repeat(64);
    await assert.rejects(
      gateway.updateSource(sourceId, { enabled: false, expectedSourceVersion: staleVersion }, () => true),
      isSourceVersionConflict,
    );
    const listAfterReject = (await activeCli.request('source.list', { sourceId, includeBookSource: false })).data['sources'] as Array<Record<string, unknown>>;
    assert.equal(listAfterReject[0]['enabled'], true);
    assert.equal(listAfterReject[0]['sourceVersion'], initialVersion);

    // 2. Matching expectedSourceVersion updates enabled=false and returns the new confirmed sourceVersion (which enables undo binding).
    const disabledVersion = await gateway.updateSource(sourceId, { enabled: false, expectedSourceVersion: initialVersion }, () => true);
    assert.equal(typeof disabledVersion, 'string');
    assert.ok((disabledVersion ?? '').length > 0);
    assert.notEqual(disabledVersion, initialVersion);

    // 3. Stale undo using pre-disable version fails, while undo bound to disabledVersion succeeds.
    await assert.rejects(
      gateway.updateSource(sourceId, { enabled: true, expectedSourceVersion: initialVersion }, () => true),
      isSourceVersionConflict,
    );
    const reenabledVersion = await gateway.updateSource(sourceId, { enabled: true, expectedSourceVersion: disabledVersion }, () => true);
    assert.ok(typeof reenabledVersion === 'string' && reenabledVersion.length > 0);

    // 4. Direct M2 receipt replay on source.update via rules.mutation.apply succeeds even after sourceVersion advances.
    const mutationEnvelope = {
      operationId: '00000000-0014-7d1a-8123-000000000101/1',
      sequence: 1,
      mutation: {
        method: 'source.update',
        params: {
          sourceId,
          enabled: false,
          expectedSourceVersion: reenabledVersion,
        },
      },
    };
    const first = await activeCli.request('rules.mutation.apply', mutationEnvelope);
    assert.equal(first.data['outcome'], 'applied');
    const replay = await activeCli.request('rules.mutation.apply', mutationEnvelope);
    assert.equal(replay.data['outcome'], 'applied');
    assert.deepEqual(replay.data['data'], first.data['data']);

    // The production exact-write path returns a rejected receipt inside a successful transport envelope.
    const exact = new SourceGateway({ ...runtime, supportsCoreCapability: (capability: string) =>
      ['rules.mutation.exact.v1', 'rules.mutation.source-management.v1'].includes(capability) } as never);
    await assert.rejects(exact.updateSource(sourceId, { enabled: true, expectedSourceVersion: initialVersion }, () => true),
      { coreRejected: true, writeUncertain: false, sourceVersionConflict: true, message: /书源版本.*重新读取/ });
    const confirmed = (await activeCli.request('source.list', { sourceId, includeBookSource: false })).data['sources'] as Array<Record<string, unknown>>;
    assert.equal(confirmed[0]['enabled'], false);
  } finally {
    await cli?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('group delete reports moved sources and retains explicit local ungroup in Core', async () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-group-delete-'));
  try {
    const cli = await createRealCoreCliRuntime({ dataDirectory: root });
    try {
      const id = 'https://group-delete.example.test';
      await cli.request('source.import', {
        sourceId: id, bookSource: { bookSourceUrl: id, bookSourceName: 'A', bookSourceType: 0, enabled: true },
      });
      const gateway = new SourceGateway({
        sourceManagementCatalogRevision: () => 1,
        supportsCoreCapability: (cap: string) => [
          'rules.mutation.exact.v1', 'rules.mutation.source-groups.v1', 'source.group.metadata.v1', 'source.list.summary.v1',
        ].includes(cap),
        request: cli.request.bind(cli),
      } as never);
      const before = await gateway.loadSourceGroupCatalog();
      const group = await gateway.mutateSourceGroup({ action: 'create', name: 'Group', expectedRevision: before.revision });
      const assigned = await gateway.mutateSourceGroup({
        action: 'assign', sourceIds: [id], targetGroupId: group.groupId, expectedRevision: group.revision,
      });
      assert.deepEqual(assigned.affectedSourceIds, [id]);
      const deleted = await gateway.mutateSourceGroup({
        action: 'delete', groupId: group.groupId, expectedRevision: assigned.revision,
      });
      assert.deepEqual(deleted.affectedSourceIds, [id]);
      const after = await gateway.loadSourceGroupCatalog();
      assert.equal(after.revision, deleted.revision);
      assert.deepEqual(after.groups, []);
      assert.deepEqual(after.memberships, [{ sourceId: id, groupId: '', locallyAssigned: true }]);
      const empty = await gateway.mutateSourceGroup({ action: 'create', name: 'Empty', expectedRevision: after.revision });
      const removed = await gateway.mutateSourceGroup({ action: 'delete', groupId: empty.groupId, expectedRevision: empty.revision });
      assert.deepEqual(removed.affectedSourceIds, []);
      assert.deepEqual((await gateway.loadSourceGroupCatalog()).memberships, after.memberships);
    } finally {
      await cli.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('grouped import carries the preview version through the original receipt and admits only genuine new targets', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-grouped-version-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root });
  t.after(() => cli.close());
  const id = 'https://a.example.test';
  const other = 'https://b.example.test';
  const book = (bookSourceUrl: string, bookSourceName: string) => ({
    bookSourceUrl, bookSourceName, bookSourceType: 0, enabled: true,
  });
  const sent: Array<Record<string, unknown>> = [];
  let generation = 1;
  let invalidateBeforeWrite = false;
  let conditional = false;
  const runtime = {
    sourceManagementCatalogRevision: () => generation,
    supportsCoreCapability: (cap: string) => cap === 'source.import.conditional.v1' ? conditional : [
      'rules.mutation.exact.v1', 'rules.mutation.source-groups.v1', 'source.group.metadata.v1', 'source.list.summary.v1',
    ].includes(cap),
    async request(method: string, params: Record<string, unknown>, opts?: {canDispatch?: () => boolean}) {
      if (opts?.canDispatch?.() === false) throw new Error('not dispatched');
      if (method === 'rules.mutation.apply') sent.push(params);
      const result = await cli.request(method, params, opts as never);
      if (invalidateBeforeWrite && method === 'rules.mutation.query') generation++;
      return result;
    },
  };
  const gateway = new SourceGateway(runtime as never);
  await cli.request('source.import', { sourceId: id, bookSource: book(id, 'Stored A') });
  const version = (await gateway.loadSources())[0].sourceVersion!;
  assert.match(version, /^[a-f0-9]{64}$/);
  const before = (await gateway.loadSourceGroupCatalog()).revision;
  const items = gateway.prepareGroupedSourceDocument(JSON.stringify([book(id, 'Draft A'), book(other, 'New B')])).items;
  // A simultaneous toggle does not change the group catalog revision.
  await cli.request('source.update', {sourceId: id, enabled: false, expectedSourceVersion: version});
  assert.equal((await gateway.loadSourceGroupCatalog()).revision, before);
  await assert.rejects(gateway.importGroupedSources(items, before, 'preserve', undefined, () => true, undefined,
    { [id]: version }), /按版本覆盖/);
  assert.equal(sent.length, 0);
  conditional = true;
  const outcome = await gateway.importGroupedSources(items, before, 'preserve', undefined, () => true, undefined, { [id]: version });
  assert.deepEqual(outcome.sourceIds, [other]);
  assert.deepEqual(outcome.failures.map(row => [row.index, row.sourceId]), [[0, id]]);
  const actual = (sent[0].mutation as {params: {items: Record<string, unknown>[]}}).params.items;
  assert.equal(actual[0].expectedVersion, version);
  assert.ok(!Object.hasOwn(actual[1], 'expectedVersion'));
  const stored = (await gateway.loadSources(id))[0];
  assert.equal(stored.name, 'Stored A');
  assert.equal(stored.enabled, false);

  for (const versions of [{}, { [id]: '' }, { [id]: 'invalid' }]) {
    await assert.rejects(gateway.importGroupedSources([items[0]], outcome.revision, 'preserve',
      undefined, () => true, undefined, versions), /重新/);
  }
  assert.equal(sent.length, 1);
  invalidateBeforeWrite = true;
  await assert.rejects(gateway.importGroupedSources([items[0]], outcome.revision, 'preserve',
    undefined, () => true, undefined, { [id]: stored.sourceVersion! }), /关闭|未派发|not dispatched/);
  assert.equal(sent.length, 1);
  invalidateBeforeWrite = false;
  const retry = await gateway.importGroupedSources([items[0]], outcome.revision, 'preserve',
    undefined, () => true, undefined, { [id]: stored.sourceVersion! });
  assert.deepEqual(retry.sourceIds, [id]);
  assert.equal(retry.updatedCount, 1);
  assert.equal(sent.length, 2);
});

test('preview through orchestrator keeps the frozen overwrite target, and a read retry never submits again', async t => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const { SourceImportPreview } = await import('../../entry/src/main/ets/features/source/application/SourceImportPreview.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-preview-target-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root });
  t.after(() => cli.close());
  const id = 'https://preview.example.test';
  const inserted = 'https://inserted.example.test';
  const book = (bookSourceUrl: string, bookSourceName: string) => ({
    bookSourceUrl, bookSourceName, enabled: true, bookSourceType: 0,
  });
  const sent: Record<string, unknown>[] = [];
  let offline = false;
  const runtime = {
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    supportsCoreCapability: (cap: string) => [
      'source.import.conditional.v1',
      'rules.mutation.exact.v1', 'rules.mutation.source-groups.v1', 'source.group.metadata.v1', 'source.list.summary.v1',
    ].includes(cap),
    async request(method: string, params: Record<string, unknown>, opts?: {canDispatch?: () => boolean}) {
      if (opts?.canDispatch?.() === false) throw new Error('not dispatched');
      if (offline && method === 'source.list') throw new Error('readback offline');
      if (method === 'rules.mutation.apply') sent.push(params);
      return cli.request(method, params, opts as never);
    },
  };
  await cli.request('source.import', { sourceId: id, bookSource: book(id, 'Stored') });
  const owner = new SourceOrchestrator(runtime as never);
  const page = 'import';
  owner.attach(page, () => true, () => {});
  t.after(() => owner.detach(page));
  await owner.reload(page);
  await owner.refreshCatalog(page);
  const preview = new SourceImportPreview();
  const text = JSON.stringify([book(id, 'Draft')]);
  preview.replace(owner.sourceDocument(text), owner.current());
  const version = owner.current().sources[0].sourceVersion;
  await cli.request('source.update', {sourceId: id, enabled: false, expectedSourceVersion: version});
  const stale = await owner.commitImport(page, preview.commitRequest({ strategy: 'preserve' }));
  assert.ok(stale, owner.current().statusMessage);
  assert.equal(stale.outcome.failedCount, 1);
  assert.deepEqual(stale.outcome.sourceIds, []);
  assert.equal(owner.current().statusKind, 'warning');
  assert.equal(owner.current().sources[0].enabled, false);
  assert.equal(sent.length, 1);
  preview.replace(owner.sourceDocument(text), owner.current());
  offline = true;
  const confirmed = await owner.commitImport(page, preview.commitRequest({ strategy: 'preserve' }));
  assert.deepEqual(confirmed?.outcome.sourceIds, [id]);
  assert.equal(sent.length, 2);
  assert.equal(owner.current().listReadFailed, true);
  assert.match(owner.current().statusMessage, /已导入 1 个书源.*readback offline/);
  assert.equal(await owner.readImportTargets(page), undefined);
  assert.equal(sent.length, 2);
  offline = false;
  const reloaded = await owner.readImportTargets(page);
  assert.ok(reloaded?.catalog);
  assert.equal(owner.current().listReadFailed, false);
  assert.equal(owner.current().sources[0].name, 'Draft');
  assert.equal(sent.length, 2);

  preview.replace(owner.sourceDocument(JSON.stringify([book(inserted, 'must not replace')]), true), owner.current());
  await cli.request('source.import', {sourceId: inserted, bookSource: book(inserted, 'Concurrent')});
  const conflict = await owner.commitImport(page, preview.commitRequest({ strategy: 'preserve', creating: true }));
  assert.equal(conflict, undefined);
  assert.equal(sent.length, 2);
  assert.equal((await new SourceGateway(runtime as never).loadSources(inserted))[0].name, 'Concurrent');
  // A catalog-only refresh must not silently advance an already displayed preview.
  preview.replace(owner.sourceDocument(text), owner.current());
  await owner.refreshCatalog(page);
  const afterCatalogChange = await owner.commitImport(page, preview.commitRequest({ strategy: 'preserve' }));
  assert.equal(afterCatalogChange, undefined);
  assert.match(owner.current().statusMessage, /分组目录已变化/);
  assert.equal(sent.length, 2);
});

test('grouped recovery reads an accepted original once and never retries an unconfirmed new target after insertion', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-import-recovery-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  const old = 'https://old.example.test';
  const id = 'https://new.example.test';
  const raw = (sourceId: string, name: string) => ({
    sourceId, bookSource: { bookSourceUrl: sourceId, bookSourceName: name, bookSourceType: 0 },
  });
  const sent: Record<string, unknown>[] = [];
  let delivered = false;
  const runtime = {
    sourceManagementCatalogRevision: () => 1,
    supportsCoreCapability: (cap: string) => [
      'rules.mutation.exact.v1', 'rules.mutation.source-groups.v1', 'source.group.metadata.v1',
      'source.list.summary.v1', 'source.import.conditional.v1',
    ].includes(cap),
    async request(method: string, params: Record<string, unknown>, opts?: {onDispatch?: () => void}) {
      if (method !== 'rules.mutation.apply') return cli.request(method, params, opts);
      sent.push(params);
      if (delivered) await cli.request(method, params, opts);
      else opts?.onDispatch?.();
      throw new Error('reply lost');
    },
  };
  const gateway = new SourceGateway(runtime as never);
  await cli.request('source.import', raw(old, 'old'));
  const catalog = await gateway.loadSourceGroupCatalog();
  const items = gateway.prepareGroupedSourceDocument(JSON.stringify([raw(id, 'Draft').bookSource])).items;
  type Plan = import('../../entry/src/main/ets/common/SourceContracts.ts').SourceGroupedImportPlan;
  let plan: Plan | undefined;
  await assert.rejects(gateway.importGroupedSources(items, catalog.revision, 'preserve', undefined,
    () => true, value => { plan = value; }, {}), /reply lost/);
  const original = gateway.originalMutationSnapshot();
  assert.ok(original?.blocked && original.operationId && plan);
  const saved = plan as Plan;
  const operation = original.operationId;
  assert.equal(await gateway.recoverOriginalGroupedImport(saved, operation, () => true, false), undefined);
  assert.equal(sent.length, 1);
  await cli.request('source.delete', {sourceIds: [old]});
  await cli.request('source.import', raw(id, 'Concurrent'));
  assert.equal((await gateway.loadSourceGroupCatalog()).revision, catalog.revision);
  await assert.rejects(gateway.recoverOriginalGroupedImport(saved, operation, () => true, true), /重新核对/);
  assert.equal(sent.length, 1);
  assert.equal(gateway.originalMutationSnapshot()?.operationId, operation);
  assert.equal(gateway.originalMutationSnapshot()?.blocked, true);
  assert.equal((await gateway.loadSources(id))[0].name, 'Concurrent');

  await cli.request('source.delete', {sourceIds: [id]});
  await cli.request('source.import', raw(old, 'old'));
  delivered = true;
  await assert.rejects(gateway.recoverOriginalGroupedImport(saved, operation, () => true, true), /reply lost/);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], sent[0]);
  const wrong = { ...saved, params: { ...saved.params, strategy: 'all' } };
  await assert.rejects(gateway.recoverOriginalGroupedImport(wrong, operation, () => true, false), /不符/);
  assert.equal(gateway.originalMutationSnapshot()?.blocked, true);
  const confirmed = await gateway.recoverOriginalGroupedImport(saved, operation, () => true, false);
  assert.deepEqual(confirmed?.sourceIds, [id]);
  assert.equal(gateway.originalMutationSnapshot()?.blocked, false);
  assert.equal(sent.length, 2);
  assert.equal((await gateway.loadSources(id))[0].name, 'Draft');
});

test('real Core consumes a mixed subscription plan before a conflict and a fresh preview retries only the conflict', async t => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-mixed-subscription-'));
  const added = 'https://added.example.test';
  const conflict = 'https://conflict.example.test';
  const book = (bookSourceUrl: string, bookSourceName: string) => ({
    bookSourceUrl, bookSourceName, bookSourceType: 0, enabled: true,
  });
  const text = JSON.stringify([book(added, 'Added'), book(conflict, 'Remote')]);
  const writes: Array<{ method: string; params: Record<string, unknown>; outcome: unknown; reason?: string }> = [];
  let changeBeforeOverwrite: (() => Promise<void>) | undefined;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: root,
    async beforeDispatch(method, params) {
      if (method !== 'rules.mutation.apply' || (params.mutation as { method: string }).method !== 'source.import') return;
      const change = changeBeforeOverwrite;
      changeBeforeOverwrite = undefined;
      await change?.();
    },
    onResult(method, params, event) {
      if (method !== 'rules.mutation.apply') return;
      const mutation = params.mutation as { method: string; params: Record<string, unknown> };
      const data = event.data.data as { error?: { details?: { reason?: string } } };
      writes.push({ ...mutation, outcome: event.data.outcome, reason: data.error?.details?.reason });
    },
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  const runtime = {
    request: cli.request, supportsCoreCapability: cli.supportsCoreCapability,
    sourceManagementCatalogRevision: () => 1, observeSourceManagementChanges: () => () => {},
    jsonDocuments: { loadOnlineJsonDocument: async () => ({ text }) },
  };
  const rules = new RulesManagementGateway(runtime as never);
  const gateway = new SourceGateway(runtime as never);
  await cli.request('source.import', { sourceId: conflict, bookSource: book(conflict, 'Local') });
  const subscription = await rules.saveRuleSubscription({
    id: 44, name: 'Mixed', url: 'https://subscriptions.example.test/list.json', type: 0, autoUpdate: false, customOrder: 0,
  });
  const host = new SourceOrchestrator(runtime as never);
  const page = 'mixed-subscription';
  host.attach(page, () => true, () => {});
  t.after(() => host.detach(page));
  await host.reload(page);
  const review = await host.previewSubscription(page, subscription);
  const plan = review.plan;
  assert.ok(plan);
  assert.deepEqual(review.changes.map(row => [row.sourceId, row.kind]), [[added, 'added'], [conflict, 'conflict']]);
  const oldVersion = review.conflicts[0].expectedVersion;
  changeBeforeOverwrite = async () => {
    await cli.request('source.update', { sourceId: conflict, enabled: false, expectedSourceVersion: oldVersion });
  };
  assert.equal(await host.applySubscription(page, review, [added, conflict]), 'partial', host.current().statusMessage);
  assert.deepEqual(writes.map(row => [row.method, row.outcome]), [
    ['rule-sub.put', 'applied'], ['rule-sub.update.apply.v1', 'applied'], ['source.import', 'rejected'],
  ]);
  assert.deepEqual(writes[1].params.sourceIds, [added]);
  assert.equal(writes[1].params.planId, plan.planId);
  assert.equal(writes[2].reason, 'sourceVersionConflict');
  const committed = (await gateway.loadSources(added))[0];
  assert.equal(committed.name, 'Added');
  const changed = (await gateway.loadSources(conflict))[0];
  assert.equal(changed.name, 'Local');
  assert.equal(changed.enabled, false);
  assert.notEqual(changed.sourceVersion, oldVersion);

  // A new operation cannot reuse the consumed plan, even before the next preview replaces its slot.
  await assert.rejects(rules.applySourceSubscription(plan, [added], () => true), /subscription plan is unavailable/);
  assert.equal(writes[3].outcome, 'rejected');
  assert.equal(writes[3].params.planId, plan.planId);
  const [latest] = await rules.listRuleSubscriptions();
  const retry = await host.previewSubscription(page, latest);
  assert.ok(retry.plan && retry.plan.planId !== plan.planId);
  assert.deepEqual(retry.changes.map(row => [row.sourceId, row.kind]), [[added, 'unchanged'], [conflict, 'conflict']]);
  assert.equal(retry.conflicts[0].expectedVersion, changed.sourceVersion);
  assert.equal(await host.applySubscription(page, retry, [conflict]), 'applied', host.current().statusMessage);
  assert.deepEqual(writes.slice(4).map(row => [row.method, row.outcome, row.params.sourceId, row.params.expectedVersion]),
    [['source.import', 'applied', conflict, changed.sourceVersion]]);
  assert.equal((await gateway.loadSources(conflict))[0].name, 'Remote');
  assert.equal((await gateway.loadSources(added))[0].sourceVersion, committed.sourceVersion);
});

function directImportRequests(cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>, afterDispatch: () => void) {
  const trace: (boolean | string)[] = [];
  const direct = new ReaderRuntimeDirectExecutor({
    start: async () => {}, isReady: () => true,
    // The production executor owns both checks and onDispatch. The CLI adapter must not notify a second time.
    currentRuntime: () => ({ request: (method: string, params: Record<string, unknown>) => cli.request(method, params) }),
    readingEntryPreparations: () => ({ observeCoreChange: () => false }),
    mangaProbes: { beginRequest: () => undefined }, notifySourceManagementChanged: () => {},
  } as never);
  return {
    trace,
    async request(method: string, params: Record<string, unknown>, opts?: BookRequestOptions) {
      if (method !== 'rules.mutation.apply' || (params.mutation as { method: string }).method !== 'source.import')
        return direct.execute(method, params, opts);
      try {
        return await direct.execute(method, params, {
          ...opts,
          canDispatch() {
            const allowed = opts?.canDispatch?.() !== false;
            trace.push(allowed);
            return allowed;
          },
          onDispatch() {
            opts?.onDispatch?.();
            trace.push('onDispatch');
            afterDispatch();
          },
        });
      } catch (error) {
        if (error instanceof BookRequestNotDispatchedError) trace.push('not dispatched');
        throw error;
      }
    },
  };
}

for (const boundary of ['head query', 'exact query', 'onDispatch', 'import ACK', 'lost import ACK'] as const) {
  test(`real Core conflict-only subscription expires at ${boundary}`, async t => {
    const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
    const root = mkdtempSync(join(tmpdir(), 'reader-conflict-expiry-'));
    const sourceId = 'https://conflict.example.test';
    const book = (bookSourceName: string) => ({ bookSourceUrl: sourceId, bookSourceName, bookSourceType: 0, enabled: true });
    const imports: unknown[] = [];
    let expire: (() => void) | undefined;
    const cli = await createRealCoreCliRuntime({
      dataDirectory: root,
      beforeDispatch(method, params) {
        if (method === 'rules.mutation.apply' && (params.mutation as { method: string }).method === 'source.import')
          imports.push(params.operationId);
      },
      onResult(method, params) {
        const reached = method === 'rules.mutation.query' ? (params.operationId === undefined ? 'head query' : 'exact query') :
          method === 'rules.mutation.apply' && (params.mutation as { method: string }).method === 'source.import' ? 'import ACK' : undefined;
        if (expire !== undefined && (boundary === reached || (boundary === 'lost import ACK' && reached === 'import ACK'))) {
          expire();
          expire = undefined;
          if (boundary === 'lost import ACK') throw new Error('lost import reply');
        }
      },
    });
    t.after(async () => {
      await cli.close();
      rmSync(root, { recursive: true, force: true });
    });
    const direct = directImportRequests(cli, () => {
      if (boundary === 'onDispatch' && expire !== undefined) {
        expire();
        expire = undefined;
      }
    });
    const runtime = {
      supportsCoreCapability: cli.supportsCoreCapability,
      sourceManagementCatalogRevision: () => 1, observeSourceManagementChanges: () => () => {},
      jsonDocuments: { loadOnlineJsonDocument: async () => ({ text: JSON.stringify([book('Remote')]) }) },
      request: direct.request,
    };
    const rules = new RulesManagementGateway(runtime as never);
    const gateway = new SourceGateway(runtime as never);
    await cli.request('source.import', { sourceId, bookSource: book('Local') });
    const sub = await rules.saveRuleSubscription({
      id: 44, name: 'Conflict', url: 'https://subscriptions.example.test/conflict.json', type: 0, autoUpdate: false, customOrder: 0,
    });
    const host = new SourceOrchestrator(runtime as never);
    const page = 'conflict-expiry';
    host.attach(page, () => true, () => {});
    t.after(() => host.detach(page));
    await host.reload(page);
    const review = await host.previewSubscription(page, sub);
    assert.deepEqual(review.changes.map(row => [row.sourceId, row.kind]), [[sourceId, 'conflict']]);
    assert.ok(review.plan && review.plan.expiresAt > Date.now());
    const { expiresAt } = review.plan;
    const head = (await cli.request('rules.mutation.query')).data.head;
    expire = () => { t.mock.method(Date, 'now', () => expiresAt); };
    const outcome = await host.applySubscription(page, review, [sourceId]);
    assert.equal(expire, undefined, 'must reach the chosen boundary');
    const [stored] = await gateway.loadSources(sourceId);
    const snapshot = rules.mutationSnapshot();
    if (boundary === 'import ACK' || boundary === 'lost import ACK') {
      assert.deepEqual(direct.trace, [true, 'onDispatch', true]);
      assert.ok(snapshot.operationId);
      if (boundary === 'lost import ACK') {
        assert.equal(outcome, 'failed');
        assert.equal(snapshot.confirmation, 'unknown');
        assert.equal(snapshot.blocked, true);
        await host.loadOriginal(page, false, snapshot.operationId, snapshot.generation, () => true);
      } else {
        assert.equal(outcome, 'applied', host.current().statusMessage);
      }
      assert.equal(stored.name, 'Remote');
      assert.equal(rules.mutationSnapshot().confirmation, 'confirmed');
      assert.equal(rules.mutationSnapshot().blocked, false);
      assert.deepEqual(imports, [snapshot.operationId]);
      const receipt = (await cli.request('rules.mutation.query', { operationId: snapshot.operationId })).data.receipt;
      assert.equal((receipt as { outcome: string }).outcome, 'applied');
    } else {
      assert.deepEqual(direct.trace, boundary === 'head query' ? [] : boundary === 'exact query' ?
        [false, 'not dispatched'] : [true, 'onDispatch', false, 'not dispatched']);
      assert.deepEqual(imports, [], 'expired preview must not dispatch source.import');
      assert.equal(outcome, 'failed');
      assert.equal(host.current().statusMessage, '请重新核对订阅更新预览');
      assert.equal(stored.name, 'Local');
      assert.equal(stored.sourceVersion, review.conflicts[0].expectedVersion);
      if (boundary === 'onDispatch') {
        assert.ok(snapshot.operationId);
        await host.loadOriginal(page, true, snapshot.operationId, snapshot.generation, () => true);
        assert.deepEqual(imports, [], 'continue must not dispatch the expired original');
        assert.equal((await gateway.loadSources(sourceId))[0].name, 'Local');
      }
      assert.equal(snapshot.confirmation, 'undispatched');
      assert.equal(snapshot.blocked, false);
      assert.equal(snapshot.canRetryOriginal, false);
      assert.equal(await rules.hasPendingPersistedRecovery(), false);
      assert.deepEqual((await cli.request('rules.mutation.query')).data.head, head);
    }
  });
}

test('real Core retracts provisional dispatch evidence for a fresh source import denied before send', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-import-admission-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root });
  t.after(async () => { await cli.close(); rmSync(root, { recursive: true, force: true }); });
  let current = true;
  const direct = directImportRequests(cli, () => { current = false; });
  const gateway = new SourceGateway({ supportsCoreCapability: cli.supportsCoreCapability, request: direct.request } as never);
  const evidence = new ReaderWriteEvidence();
  gateway.observeWrites(evidence);
  const book = { bookSourceUrl: 'https://fresh.example.test', bookSourceName: 'Fresh', bookSourceType: 0 };
  await assert.rejects(gateway.importBookSourceDocument(JSON.stringify([book]), () => current), /not dispatched/);
  assert.deepEqual(direct.trace, [true, 'onDispatch', false, 'not dispatched']);
  assert.equal(evidence.hasDispatched(), true);
  assert.equal(evidence.confirmation(), 'undispatched');
  assert.equal(evidence.hasConfirmedPart(), false);
  assert.equal(gateway.originalMutationSnapshot()?.blocked, false);
  assert.equal((await cli.request('rules.mutation.query')).data.head, null);
});

for (const mode of ['pending', 'partially confirmed'] as const) {
  test(`real Core preserves a ${mode} source import when dispatch is denied`, async t => {
    const root = mkdtempSync(join(tmpdir(), 'reader-import-not-dispatched-'));
    const sent: Record<string, unknown>[] = [];
    const cli = await createRealCoreCliRuntime({
      dataDirectory: root,
      beforeDispatch(method, params) {
        if (method !== 'rules.mutation.apply') return;
        sent.push(params);
        if (mode === 'pending' && sent.length === 1) throw new Error('transport failed without a receipt');
      },
    });
    t.after(async () => { await cli.close(); rmSync(root, { recursive: true, force: true }); });
    let current = true;
    const direct = directImportRequests(cli, () => { if (sent.length === 1) current = false; });
    const gateway = new SourceGateway({ supportsCoreCapability: cli.supportsCoreCapability, request: direct.request } as never);
    const ids = mode === 'pending' ? ['https://pending.example.test'] : ['https://first.example.test', 'https://second.example.test'];
    const document = JSON.stringify(ids.map(bookSourceUrl => ({ bookSourceUrl, bookSourceName: bookSourceUrl, bookSourceType: 0 })));
    const imported = gateway.importBookSourceDocument(document, () => current);
    if (mode === 'pending') {
      await assert.rejects(imported, /transport failed without a receipt/);
      const pending = gateway.originalMutationSnapshot();
      assert.ok(pending?.operationId && pending.blocked && pending.confirmation === 'unknown');
      await assert.rejects(gateway.recoverOriginalSource(() => current, true, pending.operationId), /not dispatched/);
      assert.equal(gateway.originalMutationSnapshot()?.operationId, pending.operationId);
    } else {
      await assert.rejects(imported, /not dispatched/);
    }
    assert.deepEqual(direct.trace, [true, 'onDispatch', true, true, 'onDispatch', false, 'not dispatched']);
    assert.equal(sent.length, 1);
    const interrupted = gateway.originalMutationSnapshot();
    assert.ok(interrupted?.operationId && interrupted.blocked && interrupted.canRetryOriginal);
    assert.equal(interrupted.subscription?.confirmedParts, ids.length - 1);
    const settled = await gateway.recoverOriginalSource(() => true, true, interrupted.operationId);
    assert.equal(settled?.blocked, false);
    assert.equal(settled?.confirmation, 'confirmed');
    assert.equal(settled?.subscription?.confirmedParts, ids.length);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].operationId, interrupted.operationId);
    if (mode === 'pending') assert.deepEqual(sent[1], sent[0]);
    else assert.notEqual(sent[1].operationId, sent[0].operationId);
    for (const id of ids) assert.equal((await gateway.loadSources(id))[0].name, id);
  });
}

for (const mode of ['partial ACK', 'retry without subscription', 'new preview', 'retired pane', 'unbound preview', 'detached owner', 'late replacement', 'readback failure']) {
  test(`grouped preview recovers once and retries only A with the selected subscription option · ${mode}`, async t => {
    const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
    const { SourceImportPreview } = await import('../../entry/src/main/ets/features/source/application/SourceImportPreview.ts');
    const root = mkdtempSync(join(tmpdir(), 'reader-grouped-preview-recovery-'));
    const cli = await createRealCoreCliRuntime({ dataDirectory: root });
    t.after(async () => {
      await cli.close();
      rmSync(root, { recursive: true, force: true });
    });
    const a = 'https://disabled.example.test';
    const b = 'https://added.example.test';
    const book = (bookSourceUrl: string, bookSourceName: string) => ({
      bookSourceUrl, bookSourceName, bookSourceType: 0, enabled: true,
    });
    const sent: Record<string, unknown>[] = [];
    const queries: unknown[] = [];
    const mutationQueries: unknown[] = [];
    const subscriptions = async (): Promise<unknown[]> =>
      (await cli.request('rule-sub.list', {})).data['subs'] as unknown[];
    let afterQuery: (() => void) | undefined;
    let offline = false;
    let loseAck = true;
    const runtime = {
      sourceManagementCatalogRevision: () => 1,
      observeSourceManagementChanges: () => () => {},
      supportsCoreCapability: (cap: string) => [
        'source.import.conditional.v1', 'rules.mutation.exact.v1', 'rules.mutation.source-groups.v1',
        'source.group.metadata.v1', 'source.list.summary.v1',
      ].includes(cap),
      async request(method: string, params: Record<string, unknown>, opts?: {canDispatch?: () => boolean}) {
        if (opts?.canDispatch?.() === false) throw new Error('not dispatched');
        if (mode === 'late replacement' && queries.length > 0 && method === 'source.list') preview.replace(rows, targets);
        if (offline && method === 'source.list') throw new Error('readback offline');
        if (method === 'rules.mutation.query') {
          mutationQueries.push(params['operationId']);
          if (afterQuery) {
            queries.push(params.operationId);
            const receipt = await cli.request(method, params, opts as never);
            afterQuery();
            afterQuery = undefined;
            return receipt;
          }
        }
        if (method !== 'rules.mutation.apply') return cli.request(method, params, opts as never);
        sent.push(params);
        const applied = await cli.request(method, params, opts as never);
        if (loseAck) throw new Error('ACK lost after Core applied');
        return applied;
      },
    };
    await cli.request('source.import', { sourceId: a, bookSource: book(a, 'Stored A') });
    const owner = new SourceOrchestrator(runtime as never);
    const page = 'preview';
    owner.attach(page, () => true, () => {});
    t.after(() => owner.detach(page));
    const preview = new SourceImportPreview();
    const rows = owner.sourceDocument(JSON.stringify([book(a, 'Draft A'), book(b, 'New B')]));
    const targets = await owner.readImportTargets(page);
    assert.ok(targets?.catalog);
    preview.replace(rows, targets);
    const request = preview.commitRequest({
      strategy: 'preserve', subscribe: true, subscriptionUrl: 'https://example.test/list.json',
    });
    await cli.request('source.update', {sourceId: a, enabled: false, expectedSourceVersion: targets.sources[0].sourceVersion});
    assert.equal(await owner.commitImport(page, request), undefined);
    const original = owner.current().original;
    assert.ok(original?.blocked && original.operationId, owner.current().statusMessage);
    assert.equal(sent.length, 1);
    const gateway = new SourceGateway(runtime as never);
    assert.equal((await gateway.loadSources(a))[0].enabled, false);
    assert.equal((await gateway.loadSources(b))[0].name, 'New B');
    const operationId = original.operationId;
    assert.equal(owner.pendingImportRecovery(), operationId);
    assert.equal(sent[0].operationId, operationId);
    if (mode === 'partial ACK') {
      // A rejected second import must not acquire or overwrite the first plan.
      const rival = new SourceImportPreview();
      const nextTargets = await owner.readImportTargets(page);
      assert.ok(nextTargets?.catalog);
      rival.replace(owner.sourceDocument(JSON.stringify([book(b, 'Duplicate B')])), nextTargets);
      assert.equal(await owner.commitImport(page, rival.commitRequest({strategy: 'preserve'})), undefined);
      assert.equal(rival.ownsRecovery(operationId), false);
      assert.equal(owner.pendingImportRecovery(), operationId);
    }
    const current = () => preview.ownsRecovery(operationId);
    assert.equal(current(), true);
    afterQuery = () => {
      if (mode === 'new preview') preview.replace(rows, targets);
      if (mode === 'retired pane') preview.replace([]);
      if (mode === 'unbound preview') preview.toggle(preview.generation, 0);
      if (mode === 'detached owner') owner.detach(page);
      offline = mode === 'readback failure';
    };
    const recoveryStart = mutationQueries.length;
    const acknowledged = await owner.loadOriginal(page, false, operationId, original.generation, () => true, current);
    assert.deepEqual(queries, [operationId]);
    assert.deepEqual(mutationQueries.slice(recoveryStart), [operationId]);
    assert.equal(owner.pendingImportRecovery(), undefined);
    assert.equal(gateway.originalMutationSnapshot()?.blocked, false);
    assert.equal(sent.length, 1);
    if (mode === 'new preview' || mode === 'retired pane' || mode === 'unbound preview' ||
      mode === 'detached owner' || mode === 'late replacement') {
      assert.equal(acknowledged, undefined);
      assert.deepEqual(preview.includedRows, mode === 'retired pane' ? [] : mode === 'unbound preview' ? [1] : [0, 1]);
      assert.doesNotMatch(owner.current().statusMessage, /已导入/);
      assert.equal((await gateway.loadSources(a))[0].enabled, false);
      assert.equal((await gateway.loadSources(b))[0].name, 'New B');
      assert.deepEqual(await subscriptions(), []);
      return;
    }
    assert.equal(owner.current().original?.blocked, false);
    assert.ok(acknowledged, 'receipt for the preview must include the successful and rejected rows');
    assert.equal(acknowledged.operationId, original.operationId);
    assert.deepEqual(acknowledged.outcome.sourceIds, [b]);
    assert.deepEqual(acknowledged.outcome.failures.map(row => row.sourceId), [a]);
    assert.equal(owner.current().statusKind, offline ? 'error' : 'warning');
    if (offline) {
      assert.equal(owner.current().listReadFailed, true);
      assert.match(owner.current().statusMessage, /readback offline/);
      offline = false;
    }
    assert.match(owner.current().statusMessage, /已导入 1 个书源，1 个失败/);
    assert.equal(preview.resultTitle(acknowledged.outcome, false), '部分书源导入失败');
    assert.equal(preview.importStep(acknowledged.outcome), 3);
    assert.deepEqual(preview.resultView(acknowledged.outcome, false), {
      title: '部分书源导入失败', failed: true, retryable: true,
      hasDetails: true, expandDetails: true, offerSearch: true,
    });
    assert.deepEqual(await subscriptions(), []);
    assert.equal(preview.acceptRecovery(acknowledged), true);
    assert.equal(preview.acceptRecovery(acknowledged), false);
    assert.deepEqual(preview.includedRows, [0]);
    assert.deepEqual(preview.candidates.map(row => row.sourceId), [a]);
    assert.throws(() => preview.commitRequest({strategy: 'preserve'}), /重新/);
    const queriesAfterReceipt = mutationQueries.length;
    const duplicate = await owner.loadOriginal(page, false, operationId, original.generation, () => true, current);
    assert.equal(duplicate, undefined);
    assert.equal(mutationQueries.length, queriesAfterReceipt);
    assert.equal(sent.length, 1);
    assert.deepEqual(await subscriptions(), []);
    const refreshed = await owner.readImportTargets(page);
    assert.ok(refreshed?.catalog);
    preview.replace(preview.candidates, refreshed);
    const keepSubscription = mode !== 'retry without subscription';
    const retry = preview.commitRequest({
      strategy: 'preserve', subscribe: keepSubscription && request.subscribe, subscriptionUrl: request.subscriptionUrl,
    });
    assert.deepEqual(retry.candidates.map(row => row.sourceId), [a]);
    assert.notEqual(retry.expectedSourceVersions?.[a], request.expectedSourceVersions?.[a]);
    assert.equal(await owner.loadOriginal(page, false, original.operationId, original.generation, () => true), undefined);
    assert.equal(sent.length, 1);
    loseAck = false;
    const retried = await owner.commitImport(page, retry);
    assert.ok(retried, owner.current().statusMessage);
    assert.deepEqual(retried.outcome.sourceIds, [a]);
    // The page retains the URL on retry. Only the explicit opt-out changes the switch.
    const methods = sent.map(entry => (entry.mutation as {method: string}).method);
    const imports = ['source.import.grouped', 'source.import.grouped'];
    assert.deepEqual(methods, keepSubscription ? [...imports, 'rule-sub.put'] : imports);
    assert.equal(retried.subscriptionSaved === true, keepSubscription);
    const retriedItems = (sent[1].mutation as {params: {items: Array<Record<string, unknown>>}}).params.items;
    assert.deepEqual(retriedItems.map(row => row['sourceId']), [a]);
    assert.equal(retriedItems[0]['expectedVersion'], retry.expectedSourceVersions?.[a]);
    assert.notEqual(sent[1].operationId, operationId);
    assert.equal(owner.pendingImportRecovery(), undefined);
    assert.equal(preview.acceptResult(retry, retried), true);
    assert.equal(preview.acceptResult(retry, retried), false);
    assert.deepEqual(preview.includedRows, []);
    const saved = await subscriptions();
    if (keepSubscription) {
      assert.equal(saved.length, 1);
      assert.equal((saved[0] as {url: string}).url, request.subscriptionUrl);
    } else {
      assert.deepEqual(saved, []);
    }
  });
}

for (const action of ['toggle', 'edit', 'delete'] as const) {
  test(`subscription original protects a stale card after exact recovery and failed reads · ${action}`, async t => {
    const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
    const root = mkdtempSync(join(tmpdir(), 'reader-sub-original-'));
    let drop = false;
    let unavailable = false;
    let failed = 0;
    const writes: string[] = [];
    const queries: unknown[] = [];
    const cli = await createRealCoreCliRuntime({
      dataDirectory: root,
      beforeDispatch(method, params) {
        if (method === 'rules.mutation.apply') writes.push((params.mutation as { method: string }).method);
        if (method === 'rule-sub.list' && unavailable) {
          failed++;
          throw new Error('subscription read offline');
        }
      },
      onResult(method, params, event) {
        if (method === 'rules.mutation.query' && params.expected && event.data.receipt) queries.push(params.expected);
        if (method === 'rules.mutation.apply' && drop) {
          drop = false;
          unavailable = true;
          throw new Error('lost subscription edit ACK');
        }
      },
    });
    t.after(async () => { await cli.close(); rmSync(root, { recursive: true, force: true }); });
    const runtime = {
      request: cli.request, supportsCoreCapability: cli.supportsCoreCapability,
      sourceManagementCatalogRevision: () => 1, observeSourceManagementChanges: () => () => {},
    };
    const rules = new RulesManagementGateway(runtime as never);
    const sub = await rules.saveRuleSubscription({
      id: 44, name: 'Original', url: 'https://example.test/old', type: action === 'edit' ? 2 : 0,
      customOrder: 9, autoUpdate: false,
    });
    const host = new SourceOrchestrator(runtime as never);
    const page = 'original-subscription';
    host.attach(page, () => true, () => {});
    t.after(() => host.detach(page));
    await host.reload(page);
    await host.loadSubscriptions(page);
    const card = host.current().subscriptions[0];
    assert.deepEqual(card, sub);
    const edited = { ...sub, name: 'Edited', url: 'https://example.test/new' };
    const draft = { ...edited, expected: card };
    drop = true;
    assert.equal(await host.saveSubscription(page, draft), false);
    const original = host.current().original;
    assert.ok(original?.blocked && original.operationId, host.current().statusMessage);
    assert.equal(failed, 1);
    assert.deepEqual(host.current().subscriptions, [card]);
    const before = queries.length;
    await host.loadOriginal(page, false, original.operationId, original.generation, () => true);
    assert.ok(queries.length > before);
    assert.notEqual(host.current().original?.blocked, true);
    assert.equal(failed, 2);
    assert.equal(host.current().subscriptionListReadFailed, true);
    assert.deepEqual(host.current().subscriptions, [card]);
    unavailable = false;
    assert.deepEqual(await rules.listRuleSubscriptions(), [edited]);

    const stale = { ...card, expected: card, autoUpdate: action === 'edit' ? card.autoUpdate : true,
      name: action === 'edit' ? 'Other' : card.name };
    if (action === 'delete') await host.deleteSubscription(page, card.id, card);
    else await host.saveSubscription(page, stale);
    assert.deepEqual(await rules.listRuleSubscriptions(), [edited]);
    assert.deepEqual(writes, ['rule-sub.put', 'rule-sub.put']);
    assert.match(host.current().statusMessage, /订阅已变化/);
    await host.loadSubscriptions(page);
    const fresh = host.current().subscriptions[0];
    assert.deepEqual(fresh, edited);
    if (action === 'delete') {
      await host.deleteSubscription(page, fresh.id, fresh);
      assert.deepEqual(await rules.listRuleSubscriptions(), []);
    } else {
      const next = { ...fresh, autoUpdate: action === 'edit' ? fresh.autoUpdate : true,
        name: action === 'edit' ? 'Other' : fresh.name };
      const renewed = { ...next, expected: fresh };
      assert.equal(await host.saveSubscription(page, renewed), true);
      assert.deepEqual(await rules.listRuleSubscriptions(), [next]);
    }
    assert.deepEqual(writes, ['rule-sub.put', 'rule-sub.put', action === 'delete' ? 'rule-sub.delete' : 'rule-sub.put']);
  });
}

test('real Core rejects stale, duplicate, and cross-kind subscription reviews before writing and applies only the fresh plan', async t => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-review-plan-'));
  const added = 'https://review-added.example.test';
  const book = (bookSourceUrl: string, bookSourceName: string) => ({
    bookSourceUrl, bookSourceName, bookSourceType: 0, enabled: true,
  });
  const text = JSON.stringify([book(added, 'Added')]);
  const writes: Array<{ method: string; outcome: unknown; reason?: string }> = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory: root,
    onResult(method, params, event) {
      if (method !== 'rules.mutation.apply') return;
      const mutation = params.mutation as { method: string; params: Record<string, unknown> };
      const data = event.data.data as { error?: { details?: { reason?: string } } };
      writes.push({ method: mutation.method, outcome: event.data.outcome, reason: data.error?.details?.reason });
    },
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  const runtime = {
    request: cli.request, supportsCoreCapability: cli.supportsCoreCapability,
    sourceManagementCatalogRevision: () => 1, observeSourceManagementChanges: () => () => {},
    jsonDocuments: { loadOnlineJsonDocument: async () => ({ text }) },
  };
  const rules = new RulesManagementGateway(runtime as never);
  const gateway = new SourceGateway(runtime as never);
  const subscription = await rules.saveRuleSubscription({
    id: 45, name: 'ReviewPlan', url: 'https://subscriptions.example.test/reviewplan.json', type: 0, autoUpdate: false, customOrder: 0,
  });
  const host = new SourceOrchestrator(runtime as never);
  const page = 'review-plan';
  host.attach(page, () => true, () => {});
  t.after(() => host.detach(page));
  await host.reload(page);
  const first = await host.previewSubscription(page, subscription);
  const firstPlanId = first.plan?.planId;
  assert.ok(firstPlanId);
  assert.deepEqual(first.changes.map(row => [row.sourceId, row.kind]), [[added, 'added']]);
  assert.deepEqual(first.conflicts, []);

  // A second preview for the same subscription replaces the single Core plan slot.
  const second = await host.previewSubscription(page, subscription);
  assert.ok(second.plan);
  assert.notEqual(second.plan.planId, firstPlanId);
  const writesBeforeStale = writes.length;
  assert.equal(await host.applySubscription(page, first, [added]), 'failed');
  assert.equal(writes.length, writesBeforeStale + 1);
  assert.equal(writes.at(-1)?.method, 'rule-sub.update.apply.v1');
  assert.equal(writes.at(-1)?.outcome, 'rejected');
  assert.equal((await gateway.loadSources(added)).length, 0);

  // Duplicate selections and cross-kind conflict refs fail before any Core mutation.
  const writesBeforeInvalid = writes.length;
  assert.equal(await host.applySubscription(page, second, [added, added]), 'failed');
  assert.equal(host.current().statusMessage, '请重新核对订阅更新预览');
  const crossKind = {
    ...second,
    conflicts: [{ sourceId: added, candidate: book(added, 'Forged'), expectedVersion: 'a'.repeat(64) }],
  };
  assert.equal(await host.applySubscription(page, crossKind, [added]), 'failed');
  assert.equal(host.current().statusMessage, '请重新核对订阅更新预览');
  assert.equal(writes.length, writesBeforeInvalid);
  assert.equal((await gateway.loadSources(added)).length, 0);

  // The fresh plan applies normally through the real Core plan slot.
  assert.equal(await host.applySubscription(page, second, [added]), 'applied');
  assert.match(host.current().statusMessage, /已应用 1 项订阅更新/);
  assert.equal((await gateway.loadSources(added))[0]?.name, 'Added');
  assert.deepEqual(writes.slice(writesBeforeInvalid).map(row => [row.method, row.outcome]),
    [['rule-sub.update.apply.v1', 'applied']]);
});

test('P-P0-3 (real Core): SourceOrchestrator.setEnabled updates 500 sources in 1 source.update.batch RPC, rolls back atomically on version conflict, and validates DTO strictly', async (t) => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-source-batch-500-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  const rpcCalls: string[] = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    filesDir,
    beforeDispatch(method) {
      rpcCalls.push(method);
    },
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });

  const count = 500;
  const sourceIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const sourceId = `https://batch-${i}.example.test/`;
    sourceIds.push(sourceId);
    await cli.request('source.import', {
      sourceId,
      baseUrl: sourceId,
      bookSource: {
        bookSourceName: `Batch ${i}`,
        bookSourceUrl: sourceId,
        enabled: true,
        bookSourceType: 0,
      },
    });
  }

  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cap === 'source.list.summary.v1',
    observeSourceManagementChanges: () => () => {},
    sourceManagementCatalogRevision: () => 0,
    currentLibraryActivationChecker: () => () => true,
    request: (method: string, params: Record<string, unknown>, opts?: unknown) =>
      cli.request(method, params, opts as never),
  };

  const host = new SourceOrchestrator(runtime as never);
  const page = 'batch-500';
  host.attach(page, () => true, () => {});
  t.after(() => host.detach(page));
  await host.reload(page);
  assert.equal(host.current().sources.length, count);

  const expectedVersions: Record<string, string> = {};
  for (const row of host.current().sources) {
    assert.ok(row.sourceVersion && /^[a-f0-9]{64}$/.test(row.sourceVersion));
    expectedVersions[row.sourceId] = row.sourceVersion;
  }

  // 1. Disable all 500 sources -> MUST issue exactly 1 source.update.batch RPC and 0 source.update RPCs.
  rpcCalls.length = 0;
  const disableResult = await host.setEnabled(page, sourceIds, false, true, expectedVersions);
  assert.equal(disableResult.failedCount, 0);
  assert.equal(disableResult.updatedIds.length, count);
  assert.equal(rpcCalls.filter(m => m === 'source.update.batch').length, 1);
  assert.equal(rpcCalls.filter(m => m === 'source.update').length, 0);

  const listedDisabled = (await cli.request('source.list', { includeBookSource: false })).data['sources'] as Array<Record<string, unknown>>;
  assert.equal(listedDisabled.length, count);
  assert.equal(listedDisabled.every(row => row['enabled'] === false), true);

  // 2. Atomic rollback on stale expectedSourceVersion on the last item -> 0 sources re-enabled in SQLite.
  const staleExpected: Record<string, string> = {};
  for (const row of listedDisabled) {
    staleExpected[String(row['sourceId'])] = String(row['sourceVersion']);
  }
  const gw = new SourceGateway(runtime as never);
  const updatesWithStale = listedDisabled.map((row, idx) => ({
    sourceId: String(row['sourceId']),
    enabled: true,
    expectedSourceVersion: idx === count - 1 ? expectedVersions[String(row['sourceId'])] : String(row['sourceVersion']),
  }));
  await assert.rejects(
    () => gw.updateSourcesBatch(updatesWithStale, () => true),
    (err: unknown) => {
      const details = (err as { event?: { error?: { details?: Record<string, unknown> } } }).event?.error?.details;
      return details?.['reason'] === 'sourceVersionConflict';
    },
  );
  const listedStillDisabled = (await cli.request('source.list', { includeBookSource: false })).data['sources'] as Array<Record<string, unknown>>;
  assert.equal(listedStillDisabled.every(row => row['enabled'] === false), true);

  // 3. Re-enable all 500 with valid versions -> persisted enabled=true.
  rpcCalls.length = 0;
  const reenableResult = await host.setEnabled(page, sourceIds, true, true, staleExpected);
  assert.equal(reenableResult.failedCount, 0);
  assert.equal(reenableResult.updatedIds.length, count);
  assert.equal(rpcCalls.filter(m => m === 'source.update.batch').length, 1);
  assert.equal(rpcCalls.filter(m => m === 'source.update').length, 0);
  const listedEnabled = (await cli.request('source.list', { includeBookSource: false })).data['sources'] as Array<Record<string, unknown>>;
  assert.equal(listedEnabled.every(row => row['enabled'] === true), true);

  // 4. Strict DTO validation rejects malformed ACK payloads instead of swallowing.
  const badRuntime = {
    ...runtime,
    request: async () => ({
      data: {
        updated: 2,
        changed: 2,
        sources: [{ sourceId: sourceIds[0], name: 'X', baseUrl: sourceIds[0], enabled: false, enabledExplore: false }],
      },
    }),
  };
  await assert.rejects(
    () => new SourceGateway(badRuntime as never).updateSourcesBatch([
      { sourceId: sourceIds[0], enabled: false },
      { sourceId: sourceIds[1], enabled: false },
    ]),
    /source\.update\.batch/,
  );
});

test('real Core dynamic login inspection uses only the selected source scoped login state', async t => {
  const root = mkdtempSync(join(tmpdir(), 'reader-inspect-login-state-'));
  const cli = await createRealCoreCliRuntime({ dataDirectory: root }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  const active = 'https://active-login.example.test';
  const other = 'https://other-login.example.test';
  const rule = {
    enabled: false,
    loginUi: `@js: JSON.stringify([{
      name: 'status',
      type: 'text',
      label: source.getLoginInfoMap()?.get('ready') === 'yes' &&
        source.getLoginHeaderMap()?.get('X-Session') === 'fixture-active' ? 'signed-in' : 'sign-in'
    }])`,
    loginUrl: "function login() { source.putLoginInfo('ready','yes'); source.putLoginHeader('X-Session','fixture-active'); }",
  };
  for (const sourceId of [active, other]) {
    await cli.request('source.import', { sourceId, bookSource: {
      bookSourceName: sourceId, bookSourceUrl: sourceId, ...rule,
    } });
  }
  const state = new SourceLoginScopedState();
  const gateway = new SourceGateway({
    _alive: true,
    request: cli.request,
    supportsCoreCapability: cli.supportsCoreCapability,
    sourceHost: {
      sourceLoginInfo: (id: string) => state.info(id),
      sourceLoginHeader: (id: string) => state.header(id),
    },
  } as never);
  assert.equal((await gateway.inspectLogin(active)).fields[0].label, 'sign-in');
  const submission = await gateway.submitLogin(active, {});
  assert.equal(submission.updatedLoginInfo?.['ready'], 'yes');
  assert.equal(submission.updatedLoginHeader?.['X-Session'], 'fixture-active');
  state.remember(active, submission);
  assert.equal((await gateway.inspectLogin(active)).fields[0].label, 'signed-in');
  assert.equal((await gateway.inspectLogin(other)).fields[0].label, 'sign-in');
  state.clear(active);
  assert.equal((await gateway.inspectLogin(active)).fields[0].label, 'sign-in');
});

test('unresolved deletion cleanup blocks only the affected source login against real Core', async t => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-source-login-cleanup-scope-'));
  const filesDir = join(root, 'host-files');
  const dataDirectory = join(root, 'core-data');
  mkdirSync(filesDir, { recursive: true });
  const inspections: string[] = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory, filesDir,
    onResult(method, params) {
      if (method === 'source.login.inspect') inspections.push(params.sourceId as string);
    },
  }).catch((error: unknown) => {
    rmSync(root, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    rmSync(root, { recursive: true, force: true });
  });
  const deleted = 'https://deleted-login-cleanup.example.test';
  const active = 'https://active-login-cleanup.example.test';
  const importSource = (sourceId: string) => cli.request('source.import', { sourceId, bookSource: {
    bookSourceUrl: sourceId, bookSourceName: sourceId, enabled: true,
    loginUrl: "function login() { source.putLoginInfo('ready', source.getLoginInfoMap()?.get('next') || 'yes'); }",
    loginUi: `@js: JSON.stringify([{
      name: 'ready', type: 'text',
      label: source.getLoginInfoMap()?.get('ready') === 'yes' ? 'signed-in' : 'sign-in'
    }])`,
  } });
  await importSource(deleted);
  await importSource(active);
  const state = new SourceLoginScopedState();
  let failDeletedCookieCleanup = true;
  const cleanupAttempts: string[] = [];
  const runtime = {
    _alive: true,
    getUIAbilityContext: () => ({ filesDir }),
    request: cli.request,
    supportsCoreCapability: cli.supportsCoreCapability,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    sourceHost: {
      sourceLoginInfo: (id: string) => state.info(id),
      sourceLoginHeader: (id: string) => state.header(id),
      async clearSourceCookieSession(id: string) {
        cleanupAttempts.push(id);
        state.clear(id);
        if (id === deleted && failDeletedCookieCleanup) throw new Error('deleted source cookies unavailable');
      },
    },
  };
  const gateway = new SourceGateway(runtime as never);
  const owner = new SourceOrchestrator(runtime as never);
  const page = 'source-login-entry-and-cleanup-scope';
  owner.attach(page, () => true, () => {});
  t.after(() => owner.detach(page));
  await owner.reload(page);
  state.remember(deleted, await gateway.submitLogin(deleted, {}));
  state.remember(active, await gateway.submitLogin(active, {}));
  assert.equal((await gateway.inspectLogin(deleted)).fields[0].label, 'signed-in');
  const beforeDelete = owner.current();
  await owner.deleteSources(page, {
    ids: [deleted], revision: beforeDelete.revision, catalogRevision: beforeDelete.catalog?.revision,
    group: '', batch: false,
  });
  const afterDelete = owner.current();
  const original = afterDelete.original;
  assert.equal(afterDelete.sources.some(source => source.sourceId === deleted), false);
  assert.equal(original?.method, 'source.delete');
  assert.equal(original?.blocked, true);
  assert.equal(original?.busy, false);
  assert.equal(original?.confirmation, 'confirmed');
  assert.equal(original?.writeStage, 'cleanup');
  await importSource(deleted);
  const [restoredSource] = await gateway.loadSources(deleted);
  let affectedLoginMessage: string | undefined;
  await assert.rejects(owner.beginLogin(page, restoredSource), (error: Error) => {
    affectedLoginMessage = resolveSourceLoginFailureMessage(error);
    return /请继续清理登录会话/.test(error.message);
  });
  await assert.rejects(gateway.submitLogin(deleted, {}), /请继续清理登录会话/);
  assert.deepEqual(inspections, [deleted]);
  const beforeOtherInspection = cleanupAttempts.length;
  const unaffected = afterDelete.sources.find(source => source.sourceId === active)!;
  const rowState = {
    busy: false, blocked: original.blocked, original,
    awaitingToggleConfirmation: !sourceToggleNeedsRecovery(original, []),
    catalogReady: afterDelete.catalog !== undefined, detail: false, group: '',
  };
  assert.equal(sourceRowActionEligibility(rowState, unaffected, 'login').visible, true);
  for (const action of ['edit', 'moveGroup', 'delete']) {
    assert.equal(sourceRowActionEligibility(rowState, unaffected, action).enabled, false, action);
  }
  assert.equal(sourceRowActionEligibility({ ...rowState, busy: true }, unaffected, 'login').enabled, false);
  const nonCleanupReceipts = [
    { ...original, busy: true },
    { ...original, method: 'source.update' },
    { ...original, confirmation: 'unknown' as const },
    { ...original, writeStage: 'core' as const },
  ];
  for (const receipt of nonCleanupReceipts) {
    assert.equal(sourceRowActionEligibility({ ...rowState, original: receipt }, unaffected, 'login').enabled, false);
  }
  assert.equal(sourceRowActionEligibility(rowState, unaffected, 'login').enabled, true, 'unaffected managed row');
  assert.equal(sourceRowActionEligibility(rowState, restoredSource, 'login').enabled, true, 'affected row can report cleanup');
  assert.equal(affectedLoginMessage, '书源修改已确认，请继续清理登录会话');
  assert.equal((await owner.beginLogin(page, unaffected))?.fields[0].label, 'signed-in');
  owner.cancelLogin();
  const renewed = await gateway.submitLogin(active, { next: 'renewed' });
  assert.equal(renewed.updatedLoginInfo?.['ready'], 'renewed');
  assert.deepEqual(inspections, [deleted, active]);
  assert.equal(cleanupAttempts.length, beforeOtherInspection);
  assert.equal(gateway.originalMutationSnapshot()?.blocked, true);

  failDeletedCookieCleanup = false;
  assert.equal((await gateway.inspectLogin(deleted)).fields[0].label, 'sign-in');
  assert.deepEqual(inspections, [deleted, active, deleted]);
  assert.equal(gateway.originalMutationSnapshot()?.blocked, false);
  assert.ok(cleanupAttempts.every(id => id === deleted));
});

test('source subscription correction belongs to the editor while a page action still reports failures', async (t) => {
  const presentationHooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true });
  const { SourceSubscriptionsPresentation } =
    await import('../../entry/src/main/ets/features/source/presentation/SourceSubscriptionsPresentation.ets');
  presentationHooks.deregister();
  const { SourceOrchestrator } =
    await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const root = mkdtempSync(join(tmpdir(), 'reader-subscription-error-owner-'));
  let writes = 0;
  let loseWriteReceipt = false;
  const cli = await createRealCoreCliRuntime({
    dataDirectory: root,
    beforeDispatch(method, params) {
      if (method === 'rules.mutation.apply') writes += 1;
      if (loseWriteReceipt && method === 'rules.mutation.query' && typeof params.operationId === 'string') {
        throw Error('受控·原回执暂不可读');
      }
    },
    onResult(method) {
      if (loseWriteReceipt && method === 'rules.mutation.apply') throw Error('受控·写入回复丢失');
    },
  });
  const runtime = {
    request: cli.request, supportsCoreCapability: cli.supportsCoreCapability,
    sourceManagementCatalogRevision: () => 1, observeSourceManagementChanges: () => () => {},
  };
  const host = new SourceOrchestrator(runtime as never);
  const identity = 'subscription-error-owner';
  host.attach(identity, () => true, () => {});
  t.after(async () => { host.detach(identity); await cli.close(); rmSync(root, { recursive: true, force: true }); });
  await host.reload(identity);
  await host.loadSubscriptions(identity);
  const pageBefore = host.current();
  const editor = new SourceSubscriptionsPresentation();
  editor.openEditor();
  editor.setSubscriptionName('受控订阅');
  editor.setSubscriptionUrl('bad-address');
  assert.equal(await editor.saveEditor(host, identity, () => host), false);
  assert.match(editor.editorError, /HTTP\/HTTPS/);
  assert.equal(editor.editorBlocked, false);
  assert.equal(host.current().statusMessage, pageBefore.statusMessage);
  assert.equal(host.current().statusRevision, pageBefore.statusRevision);
  assert.equal(writes, 0);
  editor.closeEditor();
  assert.equal(editor.editorError, '');
  editor.openEditor();
  assert.equal(editor.editorError, '');
  editor.setSubscriptionName('受控订阅');
  editor.setSubscriptionUrl('https://fixture.invalid/repaired.json');
  assert.equal(await editor.saveEditor(host, identity, () => host), true);
  assert.equal(editor.editorError, '');
  assert.equal(writes, 1);
  assert.ok(host.current().subscriptions.some(row => row.url === 'https://fixture.invalid/repaired.json'));
  assert.equal(await host.saveSubscription(identity,
    { name: '错误页操作', url: 'bad-address', type: 0, autoUpdate: false, customOrder: 0 }), false);
  assert.match(host.current().statusMessage, /HTTP\/HTTPS/);
  assert.equal(writes, 1);

  loseWriteReceipt = true;
  editor.openEditor();
  editor.setSubscriptionName('已受理但回复丢失');
  editor.setSubscriptionUrl('https://fixture.invalid/unknown.json');
  assert.equal(await editor.saveEditor(host, identity, () => host), false);
  const original = host.current().original;
  assert.ok(original?.blocked && original.operationId);
  assert.equal(editor.editorBlocked, true);
  assert.equal(host.current().statusKind, 'warning');
  assert.equal(writes, 2);
  editor.closeEditor();
  assert.equal(host.current().original?.operationId, original.operationId);

  loseWriteReceipt = false;
  await host.loadOriginal(identity, false, original.operationId, original.generation, () => true);
  assert.equal(host.current().original?.blocked, false);
  assert.ok(host.current().subscriptions.some(row => row.url === 'https://fixture.invalid/unknown.json'));
  assert.equal(writes, 2, 'the original Core receipt recovers the applied change without another write');
});
