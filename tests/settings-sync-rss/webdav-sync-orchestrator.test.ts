import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const savedCalls: Array<{ allowInsecureTls?: boolean }> = [];
const tlsCalls: Array<{ method: string; allowInsecureTls?: boolean }> = [];

const shim = new Map([
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.security.asset', 'export default { Tag: {}, Accessibility: {}, ConflictResolution: {}, ReturnType: {}, ErrorCode: {} };'],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['../../bookshelf/application/LocalRecoveryGateway', 'export class LocalRecoveryGateway {} export class LocalRecoveryClient extends LocalRecoveryGateway {}'],
  ['../../../platform/network/HttpExecuteCodec', 'export function buildResponse(r, finalUrl) { return { status: r.status, body: new TextDecoder().decode(r.bytes), finalUrl }; }'],
  ['../../../platform/network/HttpExecuteHost', `export class HttpExecuteHost {
    static instance = {
      async executeWebDav(baseUrl, req, _limit, _cancel, allowInsecureTls) {
        globalThis.__syncTest.tlsCalls.push({ method: 'executeWebDav', allowInsecureTls, url: req?.url, httpMethod: req?.method, baseUrl });
        if (globalThis.__syncTest.onHttp) return globalThis.__syncTest.onHttp(req);
        return { status: 207, bytes: new Uint8Array(0), headers: {}, finalUrl: '' };
      },
    };
  }`],
  ['./SyncHostConfiguration', `export class SyncHostConfigurationGateway {
    async capture() { return undefined; }
    encode(v) { return v; }
  }`],
  ['./SyncLibraryBackupCoordinator', `export class SyncLibraryBackupCoordinator {
    static isOperationActive() { return false; }
  }`],
  ['./WebDavConfiguration', `export class WebDavConfiguration {
    static instance = new WebDavConfiguration();
    async loadRestoreJournal() { return globalThis.__syncTest.restoreJournal; }
    async loadLegacyFileRestoreAnchor() { return undefined; }
    async saveRestoreJournal(journal) { globalThis.__syncTest.restoreJournal = journal; }
    async clearRestoreJournal(operationId) {
      if (globalThis.__syncTest.restoreJournal?.operationId !== operationId) throw new Error('wrong restore anchor');
      delete globalThis.__syncTest.restoreJournal;
    }
    async backupConfigurationChecksum() { return globalThis.__syncTest.serializedState().savePayloadHash; }
    async loadBackupJournal() { return globalThis.__syncTest.backupJournal?.(); }
    async saveBackupJournal(j) { globalThis.__syncTest.setBackupJournal?.(j); }
    async clearBackupJournal() { globalThis.__syncTest.setBackupJournal?.(undefined); }
    async requireConfigSettled() {}
    async loadConfigIntent() { return globalThis.__syncTest.configIntent(); }
    async loadSerializedState() { return globalThis.__syncTest.serializedState(); }
    async loadSerialized() { return globalThis.__syncTest.serializedState().config; }
    async canContinueConfigIntent() { return globalThis.__syncTest.canContinue(); }
    async save(config, evidence) {
      globalThis.__syncTest.savedCalls.push({ allowInsecureTls: config.allowInsecureTls });
      evidence?.dispatched();
      evidence?.confirmed();
    }
    async continueConfigIntent(_id, evidence, _admitted, original) {
      globalThis.__syncTest.tlsCalls.push({ method: 'continueConfigIntent', allowInsecureTls: original?.allowInsecureTls });
      evidence?.dispatched();
      evidence?.confirmed();
    }
    async reconcileConfigIntent() { return undefined; }
    async hasSaveReceipt() { return true; }
  }`],
]);

let mockConfigIntent: Record<string, unknown> | undefined;
let mockStateResult: () => { config: Record<string, unknown> | null; saveOperationId?: string; savePayloadHash?: string } =
  () => ({ config: null });
let mockCanContinue: () => boolean = () => false;

(globalThis as Record<string, unknown>).__syncTest = {
  savedCalls,
  tlsCalls,
  configIntent: () => mockConfigIntent,
  serializedState: () => mockStateResult(),
  canContinue: () => mockCanContinue(),
};

const hooks = registerStrictHarmonyHooks({
  specifiers: shim,
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }',
    '/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator {} export class ReaderWindowChromeStyle {}',
  },
  loadEts: true,
  stripEtsDecorators: true,
});

const {
  flushRegisteredLibraryCaches,
  clearLibraryActivationCacheResets,
} = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { ReaderThemeHost } =
  await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { WebDavRecordFormatError } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavCredentialStore.ts');
const { SyncWriteObservation } =
  await import('../../entry/src/main/ets/features/sync/application/SyncOperationProjection.ts');
const { SyncGateway } =
  await import('../../entry/src/main/ets/features/sync/application/SyncGateway.ts');
const { SyncOrchestrator, resolveSyncDraftReset } =
  await import('../../entry/src/main/ets/features/sync/application/SyncOrchestrator.ts'.replace(/\.ts$/, '.ets'));
const { SyncPresentation } = await import('../../entry/src/main/ets/features/sync/presentation/SyncPresentation.ets');
hooks.deregister();

test('retiring Sync preserves the loaded screen and immediately detaches operations', async () => {
  const startSaveCount = savedCalls.length;
  const runtime = { __current: true };
  const presentation = new SyncPresentation();
  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'reader', password: 'p', backupPassword: 'bp',
      directory: '/ReaderBackup', allowInsecureTls: false,
    },
  });
  presentation.open(runtime as never, 'sync-exit', () => true);
  for (let turn = 0; turn < 30 && presentation.snapshot.facts?.read.fact !== 'current'; turn += 1) {
    await nextTurn();
  }
  assert.equal(presentation.ready, true);
  assert.equal(presentation.snapshot.webdavUser, 'reader');
  const operations = presentation.operations('sync-exit');
  assert.ok(operations);
  operations.open();
  const painted = presentation.snapshot;

  presentation.retire();
  assert.equal(presentation.operations('sync-exit'), undefined);
  assert.equal(operations.isPresentationCurrent('sync-exit'), false);
  operations.saveConfig('https://dav.invalid', 'stale', 'p', 'bp', '/ReaderBackup', false);
  await nextTurn();
  assert.equal(savedCalls.length, startSaveCount);
  assert.equal(presentation.snapshot, painted);
  assert.equal(presentation.ready, true);
});

test('SyncGateway masks AssetStore format errors during pending configSaveIntent and propagates/preserves allowInsecureTls', async () => {
  savedCalls.length = 0;
  tlsCalls.length = 0;
  const runtime = { __current: true, request: async () => ({ data: { request: { method: 'PROPFIND' } } }) };
  const gateway = new SyncGateway(runtime as never);

  // 1. AssetStore format corruption masked when configSaveIntent exists.
  mockConfigIntent = { version: 1, operationId: 'op-1', payloadHash: 'a'.repeat(64), phase: 'prepared' };
  mockStateResult = () => { throw new WebDavRecordFormatError('corrupt asset'); };
  mockCanContinue = () => { throw new SyntaxError('bad chunk manifest'); };
  const masked = await gateway.loadSnapshot(false);
  assert.equal(masked.configSaveIntent?.operationId, 'op-1');
  assert.equal(masked.configSavePayloadAvailable, false);
  assert.equal(masked.canContinueConfigSave, true);

  // 2. Non-intent load still propagates format error.
  mockConfigIntent = undefined;
  await assert.rejects(() => gateway.loadSnapshot(false), /corrupt asset/);

  // 3. loadSnapshot populates allowInsecureTls and saveConfig preserves existing allowInsecureTls on undefined for same URL.
  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: 'p', backupPassword: 'bp',
      directory: '/ReaderBackup', allowInsecureTls: true,
    },
    saveOperationId: 'op-saved',
    savePayloadHash: 'b'.repeat(64),
  });
  const loaded = await gateway.loadSnapshot(false);
  assert.equal(loaded.allowInsecureTls, true);

  const savedSameUrl = await gateway.saveConfig('https://dav.invalid', 'u', '', 'bp2', '/ReaderBackup', undefined, () => true, undefined);
  assert.equal(savedSameUrl.ok, true, savedSameUrl.error);
  assert.equal(savedSameUrl.snapshot?.allowInsecureTls, true);
  assert.equal(savedCalls.at(-1)?.allowInsecureTls, true);

  const savedExplicitOff = await gateway.saveConfig('https://dav.invalid', 'u', '', 'bp2', '/ReaderBackup', undefined, () => true, false);
  assert.equal(savedExplicitOff.ok, true);
  assert.equal(savedExplicitOff.snapshot?.allowInsecureTls, undefined);
  assert.equal(savedCalls.at(-1)?.allowInsecureTls, undefined);
});

test('SyncOrchestrator clears stale saveConfig recovery across panels, preserves missing backup password warning, and forwards allowInsecureTls', async () => {
  savedCalls.length = 0;
  tlsCalls.length = 0;
  const runtime = { __current: true, request: async () => ({ data: { request: { method: 'PROPFIND' } } }) };
  const orch = SyncOrchestrator.forRuntime(runtime as never);
  assert.ok(orch);

  let latestSnap: Record<string, unknown> | undefined;
  orch.attachPresentation('sync-1', (snap) => { latestSnap = snap as unknown as Record<string, unknown>; },
    () => (latestSnap ?? { webdavUrl: '', webdavUser: '', webdavPath: '/ReaderBackup', history: [], statusMessage: '' }) as never,
    () => true);

  const waitUntil = async (pred: () => boolean) => {
    for (let i = 0; i < 30; i += 1) {
      if (pred()) return;
      await new Promise<void>((r) => setImmediate(r));
    }
    throw new Error(`timed out waiting for SyncOrchestrator: ${JSON.stringify(latestSnap)}`);
  };

  // 1. Interrupted configSaveIntent locks operation; cross-panel clear releases lock on load().
  mockConfigIntent = { version: 1, operationId: 'op-stale', payloadHash: 'c'.repeat(64), phase: 'prepared' };
  mockStateResult = () => ({ config: null });
  mockCanContinue = () => false;
  orch.open();
  await waitUntil(() => (latestSnap?.facts as { read?: { fact?: string } })?.read?.fact === 'current');
  assert.equal((latestSnap?.facts as { canConfigure?: boolean })?.canConfigure, false);

  mockConfigIntent = undefined;
  orch.open();
  await waitUntil(() => (latestSnap?.facts as { canConfigure?: boolean })?.canConfigure === true);
  assert.equal(latestSnap?.configSaveIntent, undefined);

  // 2. Missing backup password warning is preserved instead of overwritten by '配置已写入系统安全存储'.
  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: 'p', backupPassword: '',
      directory: '/ReaderBackup', allowInsecureTls: true,
    },
    saveOperationId: 'op-no-bp',
    savePayloadHash: 'd'.repeat(64),
  });
  orch.open();
  await waitUntil(() => String(latestSnap?.statusMessage ?? '').includes('缺少独立备份加密密码'));
  assert.match(String(latestSnap?.statusMessage), /缺少独立备份加密密码/);

  // 3. testConnection and saveConfig forward allowInsecureTls = true.
  orch.testConnection('https://dav.invalid', 'u', 'p', '/ReaderBackup', true);
  await waitUntil(() => tlsCalls.some((c) => c.method === 'executeWebDav'));
  assert.equal(tlsCalls.find((c) => c.method === 'executeWebDav')?.allowInsecureTls, true);

  orch.saveConfig('https://dav.invalid', 'u', 'p', 'bp', '/ReaderBackup', true);
  await waitUntil(() => savedCalls.some((c) => c.allowInsecureTls === true));
  assert.equal(savedCalls.at(-1)?.allowInsecureTls, true);

  orch.detachPresentation('sync-1');
});

function webDavTestBoundary() {
  return (globalThis as Record<string, unknown>).__syncTest as {
    backupJournal?: () => unknown;
    setBackupJournal?: (journal: unknown) => void;
    restoreJournal?: { operationId: string; checksum: string };
    onHttp?: (request: JsonObject) => unknown;
  };
}

function mockCredentials(baseUrl: string, directory: string, allowInsecureTls = false) {
  mockConfigIntent = undefined;
  mockStateResult = () => ({
    config: { url: baseUrl, user: 'u', password: 'p', backupPassword: 'bp', directory, allowInsecureTls },
    saveOperationId: 'dav-test-credentials',
    savePayloadHash: 'a'.repeat(64),
  });
}

async function createDavFixture(t: TestContext) {
  tlsCalls.length = 0;
  let journal: unknown;
  let mkcolStatus = 204;
  let putStatus = 201;
  const remote = new Map<string, string>();
  const deleted: string[] = [];
  const httpExchanges: Array<{ method: string; url: string; status: number }> = [];
  const requests: { method: string; params: JsonObject }[] = [];
  const boundary = webDavTestBoundary();
  boundary.backupJournal = () => journal;
  boundary.setBackupJournal = (value) => { journal = value; };
  boundary.onHttp = (request) => {
    const address = String(request['url']);
    const method = String(request['method']);
    let status = 204;
    let body = '';
    switch (method) {
      case 'MKCOL':
        status = mkcolStatus;
        break;
      case 'PUT':
        assert.equal(typeof request['body'], 'string', 'Core must supply the backup upload body');
        status = putStatus;
        if (status < 300) remote.set(address, request['body'] as string);
        break;
      case 'GET':
        status = remote.has(address) ? 200 : 404;
        body = remote.get(address) ?? '';
        break;
      case 'PROPFIND':
        status = 207;
        body = '<d:multistatus xmlns:d="DAV:">' + [...remote.keys()].map((resource) =>
          '<d:response><d:href>' + new URL(resource).pathname + '</d:href>' +
          '<d:propstat><d:prop><d:getcontentlength>100</d:getcontentlength></d:prop>' +
          '<d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
        ).join('') + '</d:multistatus>';
        break;
      case 'DELETE':
        deleted.push(address);
        remote.delete(address);
        break;
      default:
        assert.fail('unexpected WebDAV request: ' + method);
    }
    httpExchanges.push({ method, url: address, status });
    return { status, bytes: new TextEncoder().encode(body), headers: {}, finalUrl: address };
  };
  const dir = await mkdtemp(join(tmpdir(), 'reader-webdav-orchestrator-'));
  let cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>> | undefined;
  t.after(async () => {
    delete boundary.onHttp;
    delete boundary.backupJournal;
    delete boundary.setBackupJournal;
    delete boundary.restoreJournal;
    await cli?.close();
    await rm(dir, { recursive: true, force: true });
  });
  cli = await createRealCoreCliRuntime({ dataDirectory: dir });
  const core = cli;
  return {
    owner: {
      __current: true,
      async request(method: string, params: JsonObject = {}, opts?: { onDispatch?: () => void }) {
        requests.push({ method, params });
        return core.request(method, params, opts);
      },
    },
    remote, requests, deleted, httpExchanges,
    journal: () => journal,
    setStatuses(nextMkcol: number, nextPut: number) {
      mkcolStatus = nextMkcol;
      putStatus = nextPut;
    },
  };
}

function seedRemoteRetention(fixture: Awaited<ReturnType<typeof createDavFixture>>, collection: string): string {
  const oldBackups = ['a', 'b', 'c', 'd', 'e'].map((digit, index) =>
    collection + '/reader-storage-' + String(1700000000000 + 1000 * index) + '-' + digit.repeat(12) + '.reader-backup.json'
  );
  for (const address of oldBackups) fixture.remote.set(address, '');
  return oldBackups[0];
}

test('changing WebDAV credentials abandons an uncertain old publication without replaying remote requests', { timeout: 20_000 }, async (t) => {
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup');
  fixture.setStatuses(204, 401);
  const gateway = new SyncGateway(fixture.owner as never);
  const old = new SyncWriteObservation();
  assert.equal((await gateway.triggerBackup(old)).ok, false);
  assert.deepEqual(fixture.journal(), { operationId: old.operationId, checksum: 'a'.repeat(64) });
  assert.ok(old.operationId);
  assert.equal((await gateway.reconcileBackupReceipt(false))?.undispatched, false);

  type View = Parameters<InstanceType<typeof SyncOrchestrator>['attachPresentation']>[1];
  let snapshot: Parameters<View>[0] | undefined;
  const blocked = Promise.withResolvers<Parameters<View>[0]>();
  const restored = Promise.withResolvers<Parameters<View>[0]>();
  const presentation = SyncOrchestrator.forRuntime(fixture.owner as never)!;
  t.after(() => presentation.detachPresentation('credential-change'));
  presentation.attachPresentation('credential-change', value => {
    snapshot = value;
    if (value.facts?.read.fact !== 'current') return;
    if (value.backupReceipt !== undefined) blocked.resolve(value);
    else restored.resolve(value);
  }, () => snapshot as Parameters<View>[0], () => true);
  presentation.open();
  const pendingView = await blocked.promise;
  assert.equal(pendingView.facts?.canConfigure, true);
  assert.equal(pendingView.facts?.canMutate, false);

  const unchanged = await gateway.saveConfig('https://dav.invalid', 'u', 'p', 'bp', '/ReaderBackup');
  assert.equal(unchanged.ok, false);
  const before = fixture.httpExchanges.length;
  const changed = await gateway.saveConfig('https://dav.invalid', 'u', 'new-secret', 'bp', '/ReaderBackup');
  assert.equal(changed.ok, true, changed.error);
  assert.equal(fixture.httpExchanges.length, before);
  assert.equal(fixture.journal(), undefined);
  const oldProof = await fixture.owner.request('sync.webdav.backup.receipt.query', { transactionId: old.operationId });
  assert.equal(oldProof.data['receiptState'], 'prepared');
  presentation.open();
  assert.equal((await restored.promise).facts?.canMutate, true);

  mockCredentials('https://dav.invalid', '/ReaderBackup');
  fixture.setStatuses(204, 201);
  assert.equal((await gateway.triggerBackup()).ok, true);
});

test('concurrent recovery waits for the in-flight Core apply before examining the two-field restore anchor', async (t) => {
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup');
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const owner = {
    __current: true,
    async request(method: string, params: JsonObject = {}) {
      if (method === 'runtime.storage.apply') {
        entered.resolve();
        await release.promise;
      }
      return fixture.owner.request(method, params);
    },
  };
  const gateway = new SyncGateway(owner as never);
  assert.equal((await gateway.triggerBackup()).ok, true);
  await owner.request('source.import', { name: 'Pre-restore change', baseUrl: 'https://pre-restore.test', rules: {} });
  const pending = await gateway.restoreLatest();
  assert.ok(pending.conflict);
  const apply = gateway.resolveRestore(true, pending.conflict.transactionId);
  await entered.promise;
  const recover = new SyncGateway(owner as never).recoverInterruptedRestore();
  try {
    await nextTurn();
    assert.equal(webDavTestBoundary().restoreJournal?.operationId, pending.conflict.transactionId);
    assert.equal(fixture.requests.some(({ params }) => params['queryOnly'] === true), false);
  } finally {
    release.resolve();
    await Promise.allSettled([apply, recover]);
  }
  assert.equal((await apply).applied, true);
  assert.equal(await recover, true);
  assert.equal(webDavTestBoundary().restoreJournal, undefined);
});

test('SyncGateway resets allowInsecureTls when URL changes and performs exact owned retention DELETE', async (t) => {
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup', true);
  const oldestBackup = seedRemoteRetention(fixture, 'https://dav.invalid/ReaderBackup');
  const gateway = new SyncGateway(fixture.owner as never);

  await gateway.testConnection('https://new-dav.invalid', 'u', 'p', '/ReaderBackup', () => true, undefined);
  assert.equal(tlsCalls.at(-1)?.allowInsecureTls, false);

  const outcome = await gateway.triggerBackup();
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual(fixture.deleted, [oldestBackup]);
  assert.equal(fixture.journal(), undefined);
});

test('SyncGateway rejects unowned retention DELETE descriptors before HTTP dispatch', async (t) => {
  // The pinned Core filters these shapes before producing any DELETE. Inject
  // each malformed descriptor while preserving a real completed upload.
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup', true);
  const oldestBackup = seedRemoteRetention(fixture, 'https://dav.invalid/ReaderBackup');
  const gateway = new SyncGateway({
    ...fixture.owner,
    async request(method: string, params: JsonObject = {}, opts?: { onDispatch?: () => void }) {
      const event = await fixture.owner.request(method, params, opts);
      if (method === 'sync.webdav.transaction.advance' && event.data['phase'] === 'backupRetentionDelete') {
        const descriptors = event.data['requests'] as JsonObject[];
        assert.equal(descriptors[0]?.['url'], oldestBackup);
        const replacement = corruptDelete(event.data['remotePath'] as string);
        return { ...event, data: { ...event.data, requests: [{ ...descriptors[0], url: replacement }] } };
      }
      return event;
    },
  } as never);
  let corruptDelete: (uploadedPath: string) => string;
  for (const mutate of [
    () => oldestBackup.replace('dav.invalid', 'other.invalid'),
    () => oldestBackup.replace('/ReaderBackup/', '/OtherDir/'),
    () => oldestBackup.replace('/ReaderBackup/', '/ReaderBackup/sub/'),
    () => 'https://dav.invalid/ReaderBackup/evil.txt',
    (uploadedPath: string) => new URL(uploadedPath, 'https://dav.invalid').href,
  ]) {
    corruptDelete = mutate;
    const rejected = await gateway.triggerBackup();
    assert.equal(rejected.ok, false);
    assert.match(String(rejected.error), /旧备份归属未核实/);
    // A qualified upload remains pending until the user explicitly ends cleanup.
    const observation = await gateway.reconcileBackupReceipt(false);
    assert.ok(observation?.uploadQualified);
    assert.equal((await gateway.skipBackupRetention(observation.operationId, () => true)).retentionSkipped, true);
  }
  assert.deepEqual(fixture.deleted, []);
});

test('SyncGateway normalizes MKCOL/PROPFIND trailing slash, aborts failed MKCOL/404 PUT cleanly, and accepts MKCOL 204', async (t) => {
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup/Sub');
  // Older Core descriptors can omit the slash supplied by the pinned Core.
  function legacyCollectionRequest(request: JsonObject): JsonObject {
    const url = request['url'];
    assert.ok(typeof url === 'string' && url.endsWith('/'));
    return { ...request, url: url.slice(0, -1) };
  }
  const owner = {
    ...fixture.owner,
    async request(method: string, params: JsonObject = {}, opts?: { onDispatch?: () => void }) {
      const event = await fixture.owner.request(method, params, opts);
      if (method === 'sync.webdav.directory.list.plan') {
        const request = event.data['request'] as JsonObject;
        assert.equal(request['method'], 'PROPFIND');
        return { ...event, data: { ...event.data, request: legacyCollectionRequest(request) } };
      }
      if (method !== 'sync.webdav.transaction.start') return event;
      const requests = (event.data['requests'] as JsonObject[]).map((request) =>
        request['method'] === 'MKCOL' ? legacyCollectionRequest(request) : request,
      );
      return { ...event, data: { ...event.data, requests } };
    },
  };
  const gateway = new SyncGateway(owner as never);
  const abortedUndispatched = () => fixture.requests.filter(({ method }) => method === 'sync.webdav.transaction.abort')
    .at(-1)?.params['publisherUndispatched'];

  const connection = await gateway.testConnection('https://dav.invalid', 'u', 'p', '/ReaderBackup/Sub', () => true, false);
  assert.equal(connection.ok, true);
  assert.equal((tlsCalls.at(-1) as { url?: string })?.url, 'https://dav.invalid/ReaderBackup/Sub/');

  fixture.setStatuses(409, 201);
  const mkcolFail = await gateway.triggerBackup();
  assert.equal(mkcolFail.ok, false);
  assert.equal(tlsCalls.some((c) => (c as { httpMethod?: string }).httpMethod === 'PUT'), false);
  assert.equal((tlsCalls.at(-1) as { httpMethod?: string; url?: string })?.httpMethod, 'MKCOL');
  assert.equal((tlsCalls.at(-1) as { httpMethod?: string; url?: string })?.url, 'https://dav.invalid/ReaderBackup/');
  assert.equal(abortedUndispatched(), true);
  assert.equal(fixture.journal(), undefined);

  fixture.setStatuses(204, 507);
  const putFail = await gateway.triggerBackup();
  assert.equal(putFail.ok, false);
  assert.equal(tlsCalls.some((c) => (c as { httpMethod?: string }).httpMethod === 'PUT'), true);
  assert.equal(abortedUndispatched(), true);
  assert.equal(fixture.journal(), undefined);
});

test('H12: SyncGateway retention ownership matches lowercase percent-encoded non-ASCII collection URLs', async (t) => {
  const fixture = await createDavFixture(t);
  const unicodeBase = 'https://dav.invalid/dav/中文';
  mockCredentials(unicodeBase, '/ReaderBackup/我的');
  const encodedBase = 'https://dav.invalid/dav/%e4%b8%ad%e6%96%87';
  const lowercaseTarget = seedRemoteRetention(fixture, encodedBase + '/ReaderBackup/%e6%88%91%e7%9a%84');
  const owner = {
    ...fixture.owner,
    async request(method: string, params: JsonObject = {}, opts?: { onDispatch?: () => void }) {
      // Exercise raw Unicode Host config against a Core descriptor whose full
      // server path uses lowercase percent escapes, including its base path.
      let input = params;
      if (method === 'sync.webdav.transaction.start') {
        assert.equal(params['baseUrl'], unicodeBase);
        input = { ...params, baseUrl: encodedBase };
      }
      const event = await fixture.owner.request(method, input, opts);
      if (method === 'sync.webdav.transaction.advance' && event.data['phase'] === 'backupRetentionDelete') {
        assert.deepEqual((event.data['requests'] as JsonObject[]).map((request) => request['url']), [lowercaseTarget]);
      }
      return event;
    },
  };
  const outcome = await new SyncGateway(owner as never).triggerBackup();
  assert.equal(outcome.ok, true, outcome.error);
  assert.deepEqual(fixture.deleted, [lowercaseTarget]);
});

test('SyncGateway awaits ReaderThemeHost.prepareUserChange barrier before dispatching Core transaction RPC and aborts on barrier failure', { timeout: 20000 }, async (t) => {
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup');
  const entered = Promise.withResolvers<void>();
  const barrier = Promise.withResolvers<void>();
  const rpcMethods = () => fixture.requests.map(({ method }) => method);
  ReaderThemeHost.setRecoveryBarrier(() => {
    entered.resolve();
    return barrier.promise;
  });
  try {
    const pendingBackup = new SyncGateway(fixture.owner as never).triggerBackup();
    await entered.promise;
    assert.deepEqual(rpcMethods(), []);

    barrier.resolve();
    const okOutcome = await pendingBackup;
    assert.equal(okOutcome.ok, true, okOutcome.error);
    assert.ok(rpcMethods().includes('sync.webdav.transaction.start'));

    fixture.requests.length = 0;
    ReaderThemeHost.setRecoveryBarrier(async () => {
      throw new Error('THEME_BARRIER_ABORTED');
    });
    const rejectedOutcome = await new SyncGateway(fixture.owner as never).triggerBackup();
    assert.equal(rejectedOutcome.ok, false);
    assert.ok(typeof rejectedOutcome.error === 'string' && rejectedOutcome.error.length > 0);
    assert.equal(rpcMethods().includes('sync.webdav.transaction.start'), false);
    assert.deepEqual(rpcMethods(), ['sync.webdav.transaction.abort']);
  } finally {
    barrier.resolve();
    ReaderThemeHost.detach();
  }
});

test('R24, M30, M33 & M38: PUT 507+404 rejection evidence, lazy SyncGateway restore cache reset, SyncOrchestrator scoped reload, and confirmed-readback draft reset', async (t) => {
  savedCalls.length = 0;
  tlsCalls.length = 0;

  // M38: resolveSyncDraftReset does NOT wipe drafts until saveConfig readback succeeds (or identity changes).
  const baseSnap = {
    webdavUrl: 'https://dav.invalid',
    webdavUser: 'u',
    webdavPath: '/ReaderBackup',
    allowInsecureTls: false,
    history: [],
    statusMessage: '',
    facts: {
      read: { fact: 'current', canRetry: false, generation: 1 },
      busy: false,
      canMutate: true,
      canConfigure: true,
      operation: {
        action: 'saveConfig',
        writeGeneration: 2,
        coreApplied: true,
        hostApplied: true,
        completed: true,
        remoteConfirmedCount: 0,
        uploadQualified: false,
        projection: {
          receipt: { confirmation: 'confirmed', readback: 'reading', value: true },
          facts: { fact: 'loading', canRetry: false, generation: 2 },
          message: 'reading',
        },
      },
    },
  };
  const initialDecision = resolveSyncDraftReset(baseSnap as never, '', 0);
  assert.equal(initialDecision.reset, true);
  assert.equal(initialDecision.acknowledgedSaveGeneration, 0, 'must not acknowledge reading-phase save before readback succeeds');

  const whileReadingDecision = resolveSyncDraftReset(
    baseSnap as never,
    initialDecision.appliedSnapshotIdentity,
    initialDecision.acknowledgedSaveGeneration,
  );
  assert.equal(whileReadingDecision.reset, false, 'M38: drafts must stay intact while save readback is still reading or failed');

  const confirmedReadbackSnap = {
    ...baseSnap,
    facts: {
      ...baseSnap.facts,
      read: { fact: 'current', canRetry: false, generation: 3 },
      operation: {
        ...baseSnap.facts.operation,
        projection: {
          receipt: { confirmation: 'confirmed', readback: 'succeeded', value: true },
          facts: { fact: 'current', canRetry: false, generation: 3 },
          message: 'ok',
        },
      },
    },
  };
  const confirmedDecision = resolveSyncDraftReset(
    confirmedReadbackSnap as never,
    initialDecision.appliedSnapshotIdentity,
    initialDecision.acknowledgedSaveGeneration,
  );
  assert.equal(confirmedDecision.reset, true);
  assert.equal(confirmedDecision.acknowledgedSaveGeneration, 2);

  // Also drive real SyncOrchestrator.saveConfig() emissions across reading -> current readback.
  const saveSequenceOwner = { __current: true, request: async () => ({ data: { request: { method: 'PROPFIND' } } }) };
  let readbackMode: 'firstLoad' | 'postSave' = 'firstLoad';
  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: readbackMode === 'postSave' ? 'pw2' : 'p',
      backupPassword: 'bp', directory: '/ReaderBackup', allowInsecureTls: false,
    },
    saveOperationId: 'op-seq',
    savePayloadHash: 's'.repeat(64),
  });
  const saveOrch = SyncOrchestrator.forRuntime(saveSequenceOwner as never)!;
  const emittedDecisions: Array<{ readback?: string; readFact?: string; reset: boolean }> = [];
  let draftAppliedId = '';
  let draftAckGen = 0;
  let lastSaveSnap: Record<string, unknown> | undefined;
  saveOrch.attachPresentation('sync-m38-real', (snap) => {
    lastSaveSnap = snap as unknown as Record<string, unknown>;
    const decision = resolveSyncDraftReset(snap, draftAppliedId, draftAckGen);
    if (decision.reset) {
      draftAppliedId = decision.appliedSnapshotIdentity;
      draftAckGen = decision.acknowledgedSaveGeneration;
    }
    const facts = snap.facts;
    emittedDecisions.push({
      readback: facts?.operation?.projection.receipt.readback,
      readFact: facts?.read.fact,
      reset: decision.reset,
    });
  }, () => (lastSaveSnap ?? { webdavUrl: '', webdavUser: '', webdavPath: '', history: [], statusMessage: '' }) as never, () => true);
  saveOrch.open();
  for (let i = 0; i < 30 && emittedDecisions.at(-1)?.readFact !== 'current'; i += 1) {
    await new Promise<void>((r) => setImmediate(r));
  }
  emittedDecisions.length = 0;
  readbackMode = 'postSave';
  saveOrch.saveConfig('https://dav.invalid', 'u', 'pw2', 'bp', '/ReaderBackup', false);
  for (let i = 0; i < 30 && !emittedDecisions.some((d) => d.readback === 'succeeded' && d.reset); i += 1) {
    await new Promise<void>((r) => setImmediate(r));
  }
  assert.equal(emittedDecisions.some((d) => d.readback === 'reading' && d.reset), false,
    'M38: intermediate reading phase emission from real SyncOrchestrator must never clear drafts');
  assert.equal(emittedDecisions.some((d) => d.readback === 'succeeded' && d.readFact === 'current' && d.reset), true,
    'M38: confirmed save readback must reset drafts even when snapshot identity is unchanged');
  saveOrch.detachPresentation('sync-m38-real');

  // R24: actual publication receipt and a verified missing remote object settle a rejected PUT.
  const fixture = await createDavFixture(t);
  mockCredentials('https://dav.invalid', '/ReaderBackup');
  const gatewayOnly = new SyncGateway(fixture.owner as never);
  fixture.setStatuses(204, 507);
  const putObs = new SyncWriteObservation();
  const putOutcome = await gatewayOnly.triggerBackup(putObs, () => true);
  assert.equal(putOutcome.ok, false);
  assert.equal(putOutcome.error, '远端 WebDAV 存储空间不足或文件超出服务端限制（HTTP 507/413），请清理远端空间后重试');
  const publication = fixture.httpExchanges.filter(({ method }) => method === 'PUT' || method === 'GET');
  const upload = publication[0];
  assert.ok(upload);
  assert.deepEqual(publication, [
    { method: 'PUT', url: upload.url, status: 507 },
    { method: 'GET', url: upload.url, status: 404 },
  ]);
  const start = fixture.requests.find(({ method }) => method === 'sync.webdav.transaction.start');
  const operationId = start?.params['operationId'];
  assert.ok(typeof operationId === 'string' && operationId.length > 0);
  assert.equal(putObs.operationId, operationId);
  const aborts = fixture.requests.filter(({ method }) => method === 'sync.webdav.transaction.abort');
  assert.deepEqual(aborts.map(({ params }) => [params['transactionId'], params['publisherUndispatched']]), [[operationId, true]]);
  assert.equal(fixture.journal(), undefined);
  assert.equal(putObs.write.confirmation(), 'undispatched', 'R24: abort after 507+404 must clear dispatched evidence');

  // Preserve a real remote backup and then change local config, yielding a Core-owned restore conflict.
  fixture.setStatuses(204, 201);
  const successfulBackup = await gatewayOnly.triggerBackup();
  assert.equal(successfulBackup.ok, true, successfulBackup.error);
  await fixture.owner.request('source.import', { name: 'Local-only source', baseUrl: 'https://local-only.example.test', rules: {} });

  // M30: SyncGateway pending restore reset callback clears pending state on flush, and clearLibraryActivationCacheResets(gatewayOwner) disposes it cleanly.
  const conflictOutcome = await gatewayOnly.restoreLatest(new SyncWriteObservation(), () => true);
  assert.ok(conflictOutcome.conflict !== undefined);
  flushRegisteredLibraryCaches(undefined, fixture.owner);
  const cancelledAfterReset = await gatewayOnly.resolveRestore(false, conflictOutcome.conflict!.transactionId, new SyncWriteObservation(), () => true);
  assert.equal(cancelledAfterReset.ok, false, 'M30: activation cache reset cleared pendingRestoreTransactionId');

  const conflictOutcome2 = await gatewayOnly.restoreLatest(new SyncWriteObservation(), () => true);
  assert.ok(conflictOutcome2.conflict !== undefined);
  clearLibraryActivationCacheResets(fixture.owner);
  flushRegisteredLibraryCaches(undefined, fixture.owner);
  const retainedAfterScopeClear = await gatewayOnly.resolveRestore(false, conflictOutcome2.conflict!.transactionId, new SyncWriteObservation(), () => true);
  assert.equal(retainedAfterScopeClear.cancelled, true, 'M30: scoped disposer cleared by clearLibraryActivationCacheResets must stop resetting retired owner');

  // M33: SyncOrchestrator clears snapshot, reloads active presentation on library switch, and obeys clearLibraryActivationCacheResets(owner).
  let currentDirectory = '/ReaderBackup/lib1';
  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: 'p', backupPassword: 'bp',
      directory: currentDirectory, allowInsecureTls: false,
    },
    saveOperationId: 'op-m33',
    savePayloadHash: 'b'.repeat(64),
  });
  const m33Owner = { __current: true, request: async () => ({ data: { request: { method: 'PROPFIND' } } }) };
  const m33Orch = SyncOrchestrator.forRuntime(m33Owner as never)!;
  const observedDirs: string[] = [];
  let m33Snap: Record<string, unknown> | undefined;
  m33Orch.attachPresentation('sync-m33', (snap) => {
    m33Snap = snap as unknown as Record<string, unknown>;
    if (typeof snap.webdavPath === 'string' && snap.webdavPath.length > 0) observedDirs.push(snap.webdavPath);
  }, () => (m33Snap ?? { webdavUrl: '', webdavUser: '', webdavPath: '', history: [], statusMessage: '' }) as never, () => true);
  m33Orch.open();
  for (let i = 0; i < 30 && observedDirs.at(-1) !== '/ReaderBackup/lib1'; i += 1) {
    await new Promise<void>((r) => setImmediate(r));
  }
  assert.equal(observedDirs.at(-1), '/ReaderBackup/lib1');

  currentDirectory = '/ReaderBackup/lib2';
  flushRegisteredLibraryCaches(undefined, m33Owner);
  assert.equal((m33Snap?.facts as { read?: { fact?: string } })?.read?.fact, 'loading');
  for (let i = 0; i < 30 && observedDirs.at(-1) !== '/ReaderBackup/lib2'; i += 1) {
    await new Promise<void>((r) => setImmediate(r));
  }
  assert.equal(observedDirs.at(-1), '/ReaderBackup/lib2', 'M33: activation reset reloads mounted presentation for the new library');

  currentDirectory = '/ReaderBackup/lib3-ignored';
  clearLibraryActivationCacheResets(m33Owner);
  flushRegisteredLibraryCaches(undefined, m33Owner);
  await nextTurn();
  assert.equal(observedDirs.includes('/ReaderBackup/lib3-ignored'), false, 'M33: scoped reset disposer must stop firing after owner retires');
  m33Orch.detachPresentation('sync-m33');
});

test('Audit A 7.1: SyncOrchestrator.saveConfig applies outcome.snapshot immediately and preserves it on post-write readback failure with read-only retry', async () => {
  savedCalls.length = 0;
  mockConfigIntent = undefined;
  let readFailure: Error | undefined;
  let savedConfig: Record<string, unknown> | null = {
    url: 'https://old.example',
    user: 'old-user',
    password: 'old-password',
    backupPassword: 'old-backup-password',
    directory: '/OldDir',
    allowInsecureTls: false,
  };
  mockStateResult = () => {
    if (readFailure !== undefined) throw readFailure;
    return {
      config: savedConfig,
      saveOperationId: 'op-71',
      savePayloadHash: 'e'.repeat(64),
    };
  };

  const runtime = { __current: true, request: async () => ({ data: { request: { method: 'PROPFIND' } } }) };
  const orch = SyncOrchestrator.forRuntime(runtime as never)!;
  const snapshots: Array<Record<string, unknown>> = [];
  let latestSnap: Record<string, unknown> | undefined;
  orch.attachPresentation(
    'sync-7-1',
    (snap) => {
      latestSnap = snap as unknown as Record<string, unknown>;
      snapshots.push(latestSnap);
    },
    () => (latestSnap ?? { webdavUrl: '', webdavUser: '', webdavPath: '', history: [], statusMessage: '' }) as never,
    () => true,
  );

  const waitUntil = async (pred: () => boolean) => {
    for (let i = 0; i < 40; i += 1) {
      if (pred()) return;
      await nextTurn();
    }
    throw new Error(`timed out waiting for SyncOrchestrator 7.1: ${JSON.stringify(latestSnap)}`);
  };

  orch.open();
  await waitUntil(() => latestSnap?.webdavUrl === 'https://old.example');

  // Make post-write readback fail right after saveConfig persists.
  readFailure = new Error('ASSET_READBACK_UNAVAILABLE');
  savedConfig = {
    url: 'https://new.example',
    user: 'new-user',
    password: 'new-password',
    backupPassword: 'new-backup-password',
    directory: '/NewDir',
    allowInsecureTls: true,
  };

  orch.saveConfig('https://new.example', 'new-user', 'new-password', 'new-backup-password', '/NewDir', true);
  await waitUntil(() => {
    const facts = latestSnap?.facts as {
      busy?: boolean;
      operation?: { projection?: { receipt?: { readback?: string } } };
    } | undefined;
    return facts?.busy === false && facts?.operation?.projection?.receipt?.readback === 'failed';
  });

  // 1. Confirmed outcome.snapshot must be applied immediately and preserved when post-write load() fails.
  assert.equal(latestSnap?.webdavUrl, 'https://new.example');
  assert.equal(latestSnap?.webdavUser, 'new-user');
  assert.equal(latestSnap?.webdavPath, '/NewDir');
  assert.equal(latestSnap?.allowInsecureTls, true);

  const failedReadFacts = latestSnap?.facts as {
    read?: { fact?: string; canRetry?: boolean };
    operation?: {
      completed?: boolean;
      projection?: {
        receipt?: { confirmation?: string; readback?: string; fact?: string };
        facts?: { canRetry?: boolean; generation?: number };
      };
    };
  };
  assert.equal(failedReadFacts.read?.fact, 'refreshFailed');
  assert.equal(failedReadFacts.read?.canRetry, true);
  assert.equal(failedReadFacts.operation?.completed, true);
  assert.equal(failedReadFacts.operation?.projection?.receipt?.confirmation, 'confirmed');
  assert.equal(failedReadFacts.operation?.projection?.receipt?.fact, 'confirmedRefreshFailed');
  assert.equal(failedReadFacts.operation?.projection?.facts?.canRetry, true);

  // 2. Read-only reconcile retry calls loadSnapshot without re-running saveConfig.
  const saveCountBeforeRetry = savedCalls.length;
  readFailure = undefined;
  orch.reconcile(failedReadFacts.operation?.projection?.facts?.generation ?? 0);
  await waitUntil(() => {
    const facts = latestSnap?.facts as {
      busy?: boolean;
      operation?: { projection?: { receipt?: { readback?: string } } };
    } | undefined;
    return facts?.busy === false && facts?.operation?.projection?.receipt?.readback === 'succeeded';
  });
  assert.equal(savedCalls.length, saveCountBeforeRetry, 'read-only refresh retry must not re-write config');
  assert.equal(latestSnap?.webdavUrl, 'https://new.example');

  orch.detachPresentation('sync-7-1');
});
