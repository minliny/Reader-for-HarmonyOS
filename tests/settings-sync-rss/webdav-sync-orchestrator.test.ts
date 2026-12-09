import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const savedCalls: Array<{ allowInsecureTls?: boolean }> = [];
const tlsCalls: Array<{ method: string; allowInsecureTls?: boolean }> = [];

const shim = new Map([
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.security.asset', 'export default { Tag: {}, Accessibility: {}, ConflictResolution: {}, ReturnType: {}, ErrorCode: {} };'],
  ['@ohos.util', `import { randomUUID } from 'node:crypto';
    export default {
      generateRandomUUID: () => randomUUID(),
      TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
      Base64Helper: class { encodeToStringSync(b) { return Buffer.from(b).toString('base64'); } },
    };`],
  ['@ohos.url', `class HarmonyURL extends URL {
    static parseURL(raw, base) { return new HarmonyURL(raw, base); }
  }
  export default { URL: HarmonyURL };`],
  ['../../bookshelf/application/LocalRecoveryGateway', 'export class LocalRecoveryGateway {} export class LocalRecoveryClient extends LocalRecoveryGateway {}'],
  ['../../../platform/network/HttpExecuteCodec', 'export function buildResponse(r) { return r; }'],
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
    async capture() { return {}; }
    encode(v) { return v; }
  }`],
  ['./SyncLibraryBackupCoordinator', `export class SyncLibraryBackupCoordinator {
    static isOperationActive() { return false; }
  }`],
  ['./WebDavConfiguration', `export class WebDavConfiguration {
    static instance = new WebDavConfiguration();
    async loadRestoreJournal() { return undefined; }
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
});

const { ReaderThemeHost } =
  await import('../../entry/src/main/ets/app/ReaderThemeHost.ts');
const { WebDavRecordFormatError } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavCredentialStore.ts');
const { SyncGateway } =
  await import('../../entry/src/main/ets/features/sync/application/SyncGateway.ts');
const { SyncOrchestrator } =
  await import('../../entry/src/main/ets/features/sync/application/SyncOrchestrator.ts'.replace(/\.ts$/, '.ets'));
hooks.deregister();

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

test('SyncGateway resets allowInsecureTls when URL changes and gates retention DELETE by exact ownership', async () => {
  tlsCalls.length = 0;
  let storedBackupJournal: unknown = undefined;
  let txStep = 0;
  let deleteTarget = 'https://dav.invalid/ReaderBackup/reader-storage-1700000000000-aaaaaaaaaaaa.reader-backup.json';
  const httpDeleteCalls: string[] = [];
  (globalThis as Record<string, unknown>).__syncTest.backupJournal = () => storedBackupJournal;
  (globalThis as Record<string, unknown>).__syncTest.setBackupJournal = (j: unknown) => { storedBackupJournal = j; };
  (globalThis as Record<string, unknown>).__syncTest.onHttp = (req: { method?: string; url?: string }) => {
    if (req.method === 'DELETE') httpDeleteCalls.push(String(req.url));
    return { status: 204, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
  };

  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: 'p', backupPassword: 'bp',
      directory: '/ReaderBackup', allowInsecureTls: true,
    },
    saveOperationId: 'op-sync-del',
    savePayloadHash: 'e'.repeat(64),
  });

  const owner = {
    __current: true,
    request: async (method: string, params: { operationId?: string; transactionId?: string }) => {
      if (method === 'sync.webdav.directory.list.plan') {
        return { data: { request: { method: 'PROPFIND', url: 'https://new-dav.invalid/ReaderBackup/' } } };
      }
      if (method === 'sync.webdav.transaction.start') {
        txStep = 0;
        return {
          data: {
            transactionId: params.operationId,
            status: 'hostRequired',
            phase: 'backupRetentionDelete',
            backupId: 'reader-storage-1700000009999-ffffffffffff',
            remotePath: '/ReaderBackup/reader-storage-1700000009999-ffffffffffff.reader-backup.json',
            requests: [{ method: 'DELETE', url: deleteTarget }],
          },
        };
      }
      if (method === 'sync.webdav.transaction.advance') {
        txStep += 1;
        return {
          data: {
            transactionId: params.transactionId,
            status: 'completed',
            phase: 'backupCompleted',
            contentBytes: 10,
            remotePath: '/ReaderBackup/reader-storage-1700000009999-ffffffffffff.reader-backup.json',
          },
        };
      }
      if (method === 'sync.webdav.transaction.abort') return { data: {} };
      if (method === 'sync.webdav.backup.receipt.query') {
        return {
          data: {
            transactionId: params.transactionId,
            receiptState: 'uploadAcknowledged',
            uploadQualified: true,
            retentionCompleted: false,
            retentionSkipped: false,
            undispatched: false,
            durable: true,
          },
        };
      }
      return { data: {} };
    },
  };
  const gateway = new SyncGateway(owner as never);

  // 1. Changing URL without explicit allowInsecureTls must NOT inherit allowInsecureTls from another URL.
  await gateway.testConnection('https://new-dav.invalid', 'u', 'p', '/ReaderBackup', () => true, undefined);
  assert.equal(tlsCalls.at(-1)?.allowInsecureTls, false);

  // 2. Owned backupRetentionDelete DELETE succeeds for older backup in configured collection.
  const okOutcome = await gateway.triggerBackup();
  assert.equal(okOutcome.ok, true);
  assert.deepEqual(httpDeleteCalls, [deleteTarget]);

  // 3. Unowned DELETE targets (different directory / path traversal / just-uploaded backupId) are rejected with WEBDAV_RETENTION_UNOWNED.
  httpDeleteCalls.length = 0;
  for (const badTarget of [
    'https://other.invalid/ReaderBackup/reader-storage-1700000000000-aaaaaaaaaaaa.reader-backup.json',
    'https://dav.invalid/OtherDir/reader-storage-1700000000000-aaaaaaaaaaaa.reader-backup.json',
    'https://dav.invalid/ReaderBackup/sub/reader-storage-1700000000000-aaaaaaaaaaaa.reader-backup.json',
    'https://dav.invalid/ReaderBackup/evil.txt',
    'https://dav.invalid/ReaderBackup/reader-storage-1700000009999-ffffffffffff.reader-backup.json',
  ]) {
    deleteTarget = badTarget;
    const rejected = await gateway.triggerBackup();
    assert.equal(rejected.ok, false);
    assert.match(String(rejected.error), /旧备份归属未核实/);
  }
  assert.deepEqual(httpDeleteCalls, []);
});

test('SyncGateway normalizes MKCOL/PROPFIND trailing slash, aborts failed MKCOL/404 PUT cleanly, and accepts MKCOL 204', async () => {
  tlsCalls.length = 0;
  let storedBackupJournal: unknown = undefined;
  const abortedCalls: Array<{ id: string; undispatched?: boolean }> = [];
  let mkcolStatus = 409;
  let putStatus = 201;
  let readbackGetStatus = 200;
  let txPhase: 'backupUpload' | 'completed' = 'backupUpload';
  let currentTxId = '';

  (globalThis as Record<string, unknown>).__syncTest.backupJournal = () => storedBackupJournal;
  (globalThis as Record<string, unknown>).__syncTest.setBackupJournal = (j: unknown) => { storedBackupJournal = j; };
  (globalThis as Record<string, unknown>).__syncTest.onHttp = (req: { method?: string; url?: string }) => {
    if (req.method === 'MKCOL') return { status: mkcolStatus, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
    if (req.method === 'PUT') return { status: putStatus, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
    if (req.method === 'GET') return { status: readbackGetStatus, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
    return { status: 207, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
  };

  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: 'p', backupPassword: 'bp',
      directory: '/ReaderBackup/Sub', allowInsecureTls: false,
    },
    saveOperationId: 'op-sync-mkcol',
    savePayloadHash: 'f'.repeat(64),
  });

  const owner = {
    __current: true,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'sync.webdav.transaction.start') {
        currentTxId = String(params.operationId);
        txPhase = 'backupUpload';
        return {
          data: {
            transactionId: currentTxId,
            status: 'hostRequired',
            phase: 'backupUpload',
            backupId: 'reader-storage-1700000001234-abcdef123456',
            remotePath: '/ReaderBackup/Sub/reader-storage-1700000001234-abcdef123456.reader-backup.json',
            requests: [
              { method: 'MKCOL', url: 'https://dav.invalid/ReaderBackup' },
              { method: 'PUT', url: 'https://dav.invalid/ReaderBackup/Sub/reader-storage-1700000001234-abcdef123456.reader-backup.json', body: 'cipher' },
            ],
          },
        };
      }
      if (method === 'sync.webdav.transaction.advance') {
        return {
          data: {
            transactionId: currentTxId,
            status: 'completed',
            phase: 'backupCompleted',
            contentBytes: 6,
            remotePath: '/ReaderBackup/Sub/reader-storage-1700000001234-abcdef123456.reader-backup.json',
          },
        };
      }
      if (method === 'sync.webdav.transaction.abort') {
        abortedCalls.push({ id: String(params.transactionId), undispatched: params.publisherUndispatched as boolean | undefined });
        return { data: {} };
      }
      if (method === 'sync.webdav.backup.receipt.query') {
        const hasResp = params.response !== undefined;
        return {
          data: {
            transactionId: String(params.transactionId),
            receiptState: 'prepared',
            uploadQualified: false,
            retentionCompleted: false,
            retentionSkipped: false,
            undispatched: false,
            durable: true,
            ...(hasResp ? {} : { request: { method: 'GET', url: 'https://dav.invalid/ReaderBackup/Sub/reader-storage-1700000001234-abcdef123456.reader-backup.json' } }),
          },
        };
      }
      return { data: { request: { method: 'PROPFIND', url: 'https://dav.invalid/ReaderBackup/Sub' } } };
    },
  };
  const gateway = new SyncGateway(owner as never);

  // 1. PROPFIND trailing slash normalized in executeWebDavJson.
  await gateway.testConnection('https://dav.invalid', 'u', 'p', '/ReaderBackup/Sub', () => true, false);
  assert.equal((tlsCalls.at(-1) as { url?: string })?.url, 'https://dav.invalid/ReaderBackup/Sub/');

  // 2. MKCOL 409 fails BEFORE PUT / mayDispatch and cleans up journal as undispatched.
  const mkcolFail = await gateway.triggerBackup();
  assert.equal(mkcolFail.ok, false);
  assert.equal(tlsCalls.some((c) => (c as { httpMethod?: string }).httpMethod === 'PUT'), false);
  assert.equal((tlsCalls.at(-1) as { httpMethod?: string; url?: string })?.httpMethod, 'MKCOL');
  assert.equal((tlsCalls.at(-1) as { url?: string })?.url, 'https://dav.invalid/ReaderBackup/');
  assert.equal(abortedCalls.at(-1)?.undispatched, true);
  assert.equal(storedBackupJournal, undefined);

  // 3. MKCOL 204 succeeds into PUT; PUT 507 + readback GET 404 aborts as undispatched & clears journal (no deadlock).
  mkcolStatus = 204;
  putStatus = 507;
  readbackGetStatus = 404;
  const putFail = await gateway.triggerBackup();
  assert.equal(putFail.ok, false);
  assert.equal(tlsCalls.some((c) => (c as { httpMethod?: string }).httpMethod === 'PUT'), true);
  assert.equal(abortedCalls.at(-1)?.undispatched, true);
  assert.equal(storedBackupJournal, undefined);
});

test('H12: SyncGateway retention ownership matches lowercase percent-encoded non-ASCII collection URLs', async () => {
  tlsCalls.length = 0;
  const h12DeleteCalls: string[] = [];
  const lowercaseTarget = 'https://dav.invalid/dav/%e4%b8%ad%e6%96%87/ReaderBackup/%e6%88%91%e7%9a%84/reader-storage-1700000000000-aaaaaaaaaaaa.reader-backup.json';
  let h12BackupJournal: unknown = undefined;
  (globalThis as Record<string, unknown>).__syncTest.backupJournal = () => h12BackupJournal;
  (globalThis as Record<string, unknown>).__syncTest.setBackupJournal = (j: unknown) => { h12BackupJournal = j; };
  (globalThis as Record<string, unknown>).__syncTest.onHttp = (req: { method?: string; url?: string }) => {
    if (req.method === 'DELETE') {
      h12DeleteCalls.push(String(req.url ?? ''));
      return { status: 204, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
    }
    return { status: 200, bytes: new Uint8Array(0), headers: {}, finalUrl: String(req.url ?? '') };
  };

  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid/dav/中文', user: 'u', password: 'p', backupPassword: 'bp',
      directory: '/ReaderBackup/我的', allowInsecureTls: false,
    },
    saveOperationId: 'op-sync-non-ascii',
    savePayloadHash: 'f'.repeat(64),
  });

  let phase = 'backupUpload';
  let currentTxId = 'tx-non-ascii';
  const owner = {
    __current: true,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      if (method === 'sync.webdav.transaction.start') {
        phase = 'backupUpload';
        currentTxId = String(params.operationId ?? 'tx-non-ascii');
        return {
          data: {
            transactionId: currentTxId,
            status: 'hostRequired',
            phase,
            backupId: 'reader-storage-1700000009999-ffffffffffff',
            remotePath: '/dav/%E4%B8%AD%E6%96%87/ReaderBackup/%E6%88%91%E7%9A%84/reader-storage-1700000009999-ffffffffffff.reader-backup.json',
            requests: [{
              method: 'PUT',
              url: 'https://dav.invalid/dav/%E4%B8%AD%E6%96%87/ReaderBackup/%E6%88%91%E7%9A%84/reader-storage-1700000009999-ffffffffffff.reader-backup.json',
              body: 'cipher',
            }],
          },
        };
      }
      if (method === 'sync.webdav.transaction.advance') {
        if (phase === 'backupUpload') {
          phase = 'backupRetentionDelete';
          return {
            data: {
              transactionId: currentTxId,
              status: 'hostRequired',
              phase,
              backupId: 'reader-storage-1700000009999-ffffffffffff',
              remotePath: '/dav/%E4%B8%AD%E6%96%87/ReaderBackup/%E6%88%91%E7%9A%84/reader-storage-1700000009999-ffffffffffff.reader-backup.json',
              requests: [{ method: 'DELETE', url: lowercaseTarget }],
            },
          };
        }
        return {
          data: {
            transactionId: currentTxId,
            status: 'completed',
            phase: 'backupCompleted',
            contentBytes: 12,
            deletedCount: 1,
          },
        };
      }
      if (method === 'sync.webdav.backup.receipt.query') {
        return {
          data: {
            transactionId: currentTxId,
            receiptState: 'retentionCompleted',
            uploadQualified: true,
            retentionCompleted: true,
            retentionSkipped: false,
            undispatched: false,
            durable: true,
          },
        };
      }
      return { data: {} };
    },
  };
  const outcome = await new SyncGateway(owner as never).triggerBackup();
  assert.equal(outcome.ok, true);
  assert.deepEqual(h12DeleteCalls, [lowercaseTarget]);
});

test('SyncGateway awaits ReaderThemeHost.prepareUserChange barrier before dispatching Core transaction RPC and aborts on barrier failure', async () => {
  mockConfigIntent = undefined;
  mockStateResult = () => ({
    config: {
      url: 'https://dav.invalid', user: 'u', password: 'p', backupPassword: 'bp',
      directory: '/ReaderBackup', allowInsecureTls: false,
    },
    saveOperationId: 'op-barrier',
    savePayloadHash: 'e'.repeat(64),
  });

  const rpcMethods: string[] = [];
  const owner = {
    __current: true,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      rpcMethods.push(method);
      const txId = String(params.operationId ?? 'tx-barrier');
      if (method === 'sync.webdav.transaction.start') {
        return {
          data: {
            transactionId: txId,
            status: 'completed',
            phase: 'backupCompleted',
            contentBytes: 8,
            deletedCount: 0,
          },
        };
      }
      if (method === 'sync.webdav.backup.receipt.query') {
        return {
          data: {
            transactionId: txId,
            receiptState: 'retentionCompleted',
            uploadQualified: true,
            retentionCompleted: true,
            retentionSkipped: false,
            undispatched: false,
            durable: true,
          },
        };
      }
      return { data: {} };
    },
  };

  let releaseBarrier!: () => void;
  let barrierStarted = false;
  ReaderThemeHost.setRecoveryBarrier(() => {
    barrierStarted = true;
    return new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
  });
  try {
    const pendingBackup = new SyncGateway(owner as never).triggerBackup();
    for (let i = 0; i < 10 && !barrierStarted; i += 1) {
      await new Promise<void>((r) => setImmediate(r));
    }
    assert.equal(barrierStarted, true);
    assert.deepEqual(rpcMethods, []);

    releaseBarrier();
    const okOutcome = await pendingBackup;
    assert.equal(okOutcome.ok, true, okOutcome.error);
    assert.ok(rpcMethods.includes('sync.webdav.transaction.start'));

    rpcMethods.length = 0;
    ReaderThemeHost.setRecoveryBarrier(async () => {
      throw new Error('THEME_BARRIER_ABORTED');
    });
    const rejectedOutcome = await new SyncGateway(owner as never).triggerBackup();
    assert.equal(rejectedOutcome.ok, false);
    assert.ok(typeof rejectedOutcome.error === 'string' && rejectedOutcome.error.length > 0);
    assert.equal(rpcMethods.includes('sync.webdav.transaction.start'), false);
    assert.deepEqual(rpcMethods, ['sync.webdav.transaction.abort']);
  } finally {
    ReaderThemeHost.detach();
  }
});
