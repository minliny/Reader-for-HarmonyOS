import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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
  ['@reader/core-harmony', 'export class ReaderCoreRequestError extends Error {}'],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }'],
  ['../../../app/ReaderThemeHost', 'export class ReaderThemeHost {}'],
  ['../../../app/services/LocalRecoveryService', 'export class LocalRecoveryClient {}'],
  ['../../../platform/network/HttpExecuteCodec', 'export function buildResponse() { return {}; }'],
  ['../../../platform/network/HttpExecuteHost', `export class HttpExecuteHost {
    static instance = {
      async executeWebDav(_url, _req, _limit, _cancel, allowInsecureTls) {
        globalThis.__syncTest.tlsCalls.push({ method: 'executeWebDav', allowInsecureTls });
        return { status: 207, bytes: new Uint8Array(0), headers: {}, finalUrl: '' };
      },
    };
  }`],
  ['./SyncHostConfiguration', 'export class SyncHostConfigurationGateway {}'],
  ['./SyncLibraryBackupCoordinator', `export class SyncLibraryBackupCoordinator {
    static isOperationActive() { return false; }
  }`],
  ['./WebDavConfiguration', `export class WebDavConfiguration {
    static instance = new WebDavConfiguration();
    async loadRestoreJournal() { return undefined; }
    async loadBackupJournal() { return undefined; }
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
