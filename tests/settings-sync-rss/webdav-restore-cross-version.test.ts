import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const prefData = new Map<string, string | number | boolean>();
const fsFiles = new Map<string, string>();
let currentOwnerRef: object | undefined;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/ReaderAtomicSnapshotFile') || specifier.endsWith('/ReaderAtomicSnapshotFile.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          'export async function replaceReaderAtomicSnapshot(path, _dir, content) { globalThis.__wvFs?.set(path, content); }',
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/ReaderRuntimeOwner') || specifier.endsWith('/ReaderRuntimeOwner.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          'export class ReaderRuntimeOwner { static current() { return globalThis.__wvOwner; } static isCurrent(c) { return c === globalThis.__wvOwner; } }',
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/ReaderThemeHost') || specifier.endsWith('/ReaderThemeHost.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          `export class ReaderThemeHost {
            static async durableBackup() { return { appMode: 'day', reader: { id: 'day', scheme: 'day' }, defaultDayReaderId: 'day', defaultNightReaderId: 'night' }; }
            static observedSystemScheme() { return 'day'; }
            static async restore(v) { globalThis.__wvThemes.push(v.appMode); return ''; }
          }`,
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/ReaderThemeSelection') || specifier.endsWith('/ReaderThemeSelection.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          'export function migrateLegacyReaderThemeSelection(v) { return v; } export function restoreReaderThemeSelection(v) { return v; }',
        )}`,
        shortCircuit: true,
      };
    }
    if (specifier.endsWith('/HttpExecuteHost') || specifier.endsWith('/HttpExecuteHost.ts')) {
      return { url: 'data:text/javascript,export class HttpExecuteHost {}', shortCircuit: true };
    }
    if (specifier.endsWith('/HttpExecuteCodec') || specifier.endsWith('/HttpExecuteCodec.ts')) {
      return { url: 'data:text/javascript,export function buildResponse() { return {}; }', shortCircuit: true };
    }
    if (specifier.endsWith('/LocalRecoveryGateway') || specifier.endsWith('/LocalRecoveryGateway.ts')) {
      return { url: 'data:text/javascript,export class LocalRecoveryGateway {} export class LocalRecoveryClient extends LocalRecoveryGateway {}', shortCircuit: true };
    }
    if (specifier.endsWith('/SyncLibraryBackupCoordinator') || specifier.endsWith('/SyncLibraryBackupCoordinator.ts')) {
      return {
        url: 'data:text/javascript,export class SyncLibraryBackupCoordinator { constructor() {} }',
        shortCircuit: true,
      };
    }
    const stubMap = new Map<string, string>([
      ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
      ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
      ['@ohos.app.ability.common', 'export default {};'],
      ['@ohos.url', 'export default { URL };'],
      ['@reader/core-harmony', 'export {};'],
      ['@ohos.file.fs', `
        export default {
          async readText(path) {
            const store = globalThis.__wvFs;
            if (!store || !store.has(path)) { const err = new Error('ENOENT'); err.code = 13900002; throw err; }
            return store.get(path);
          },
          async rename(from, to) {
            const store = globalThis.__wvFs;
            if (store && store.has(from)) { const v = store.get(from); store.delete(from); store.set(to, v); }
          },
        };
      `],
      ['@ohos.data.preferences', `
        const makeStore = () => ({
          async has(k) { return globalThis.__wvPrefs.has(k); },
          async get(k, d) { return globalThis.__wvPrefs.has(k) ? globalThis.__wvPrefs.get(k) : d; },
          async put(k, v) { globalThis.__wvPrefs.set(k, v); },
          async delete(k) { globalThis.__wvPrefs.delete(k); },
          async flush() {},
        });
        export default { async getPreferences() { return makeStore(); }, async removePreferencesFromCache() {} };
      `],
      ['@ohos.security.asset', `
        export default {
          Tag: { ALIAS: 1, SECRET: 2, ACCESSIBILITY: 3, CONFLICT_RESOLUTION: 4, RETURN_TYPE: 5 },
          Accessibility: { DEVICE_POWERED_ON: 0 }, ConflictResolution: { THROW_ERROR: 0 }, ReturnType: { ALL: 0 },
          ErrorCode: { NOT_FOUND: 24000002, DUPLICATED: 24000003 },
          async query() { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; },
          async add() {}, async remove() { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; },
        };
      `],
      ['@ohos.security.cryptoFramework', 'export default { createMd() { return { async update() {}, async digest() { return { data: new Uint8Array(32) }; } }; } };'],
      ['@ohos.util', `
        export default {
          TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
          TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
        };
      `],
    ]);
    const port = stubMap.get(specifier);
    if (port !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const globals = globalThis as Record<string, unknown>;
globals['__wvPrefs'] = prefData;
globals['__wvFs'] = fsFiles;

const { WebDavConfiguration } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts');
const { BookshelfViewModePreferences } =
  await import('../../entry/src/main/ets/app/BookshelfViewModePreferences.ts');
const { SyncGateway } =
  await import('../../entry/src/main/ets/features/sync/application/SyncGateway.ts');
const { SyncHostConfigurationGateway } =
  await import('../../entry/src/main/ets/features/sync/application/SyncHostConfiguration.ts');
hooks.deregister();

const FILES_DIR = '/tmp/webdav-cross-version';
const ANCHOR_FILE = `${FILES_DIR}/reader-webdav-restore-anchor-v1.json`;

function createCoreReceiptsRuntime(receipts: Map<string, { present: boolean; checksum: string; hostConfig?: Record<string, unknown> }>) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const committed: string[] = [];
  const aborted: string[] = [];
  const owner = {
    getUIAbilityContext() { return { filesDir: FILES_DIR }; },
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === 'sync.webdav.transaction.commit') {
        const txId = params['transactionId'] as string;
        const rec = receipts.get(txId);
        if (params['queryOnly'] === true) {
          if (!rec || !rec.present) {
            return { data: { transactionId: txId, status: 'completed', phase: 'restoreReceiptMissing', requests: [] } };
          }
          return { data: { transactionId: txId, status: 'completed', phase: 'restoreReceiptPresent', requests: [], hostConfig: rec.hostConfig } };
        }
        committed.push(txId);
        // Core keeps the committed receipt after Host acknowledgement.
        return { data: { transactionId: txId, status: 'completed', phase: 'restoreCompleted', requests: [] } };
      }
      if (method === 'sync.webdav.transaction.abort') {
        aborted.push(params['transactionId'] as string);
        return { data: {} };
      }
      throw new Error(`unexpected method: ${method}`);
    },
  };
  return { owner, calls, committed, aborted };
}

test('WebDAV cross-version flow: New initiates A -> Old settles A & changes settings -> Old queues B -> New recovers B without reviving A', async () => {
  prefData.clear();
  fsFiles.clear();
  const receipts = new Map<string, { present: boolean; checksum: string }>([
    ['restore-A', { present: true, checksum: 'a'.repeat(64) }],
    ['restore-B', { present: true, checksum: 'b'.repeat(64) }],
  ]);

  const credStore = WebDavConfiguration.instance;
  const viewModeStore = BookshelfViewModePreferences.instance;
  const context = { filesDir: FILES_DIR } as never;
  credStore.attachContext(context);
  viewModeStore.attachContext(context);
  prefData.set('bookshelfViewMode', 'cover');
  prefData.set('bookshelfConfigVersion', 1);

  // 1. New build initiates A -> written solely to Preferences webdavRestoreJournal (never writes atomic file).
  const anchorA = { version: 1, operationId: 'restore-A', checksum: 'a'.repeat(64) };
  await credStore.saveRestoreJournal(anchorA);
  assert.equal(prefData.get('webdavRestoreJournal'), JSON.stringify(anchorA));
  assert.equal(fsFiles.has(ANCHOR_FILE), false);

  // 2. Old build (which only understands Preferences) settles A, deletes webdavRestoreJournal,
  //    then user changes settings on Old build (bookshelfViewMode -> 'list'),
  //    then Old build leaves pending restore B in Preferences.
  prefData.delete('webdavRestoreJournal');
  receipts.get('restore-A')!.present = false;
  await viewModeStore.save('list');
  assert.equal(await viewModeStore.load(), 'list');

  const anchorB = { version: 1, operationId: 'restore-B', checksum: 'b'.repeat(64) };
  prefData.set('webdavRestoreJournal', JSON.stringify(anchorB));

  // 3. Upgrade back to New build -> startup recovery runs recoverInterruptedRestore().
  const core = createCoreReceiptsRuntime(receipts);
  currentOwnerRef = core.owner;
  globals['__wvOwner'] = core.owner;
  const gateway = new SyncGateway(core.owner as never, credStore);
  const recovered = await gateway.recoverInterruptedRestore();

  assert.equal(recovered, true);
  assert.deepEqual(core.committed, ['restore-B']);
  assert.equal(prefData.has('webdavRestoreJournal'), false);
  // Old build's user setting ('list') stayed intact and writes are unblocked!
  assert.equal(await viewModeStore.load(), 'list');
  await viewModeStore.save('cover');
  assert.equal(await viewModeStore.load(), 'cover');
});

test('WebDAV residual file anchor A is retired via Core receipt without reviving A or dropping Preferences B', async () => {
  prefData.clear();
  fsFiles.clear();
  const anchorA = { version: 1, operationId: 'restore-A-file', checksum: 'a'.repeat(64) };
  const anchorB = { version: 1, operationId: 'restore-B-pref', checksum: 'b'.repeat(64) };

  // Suppose a prior candidate left file anchor A on disk, Old settled A in Core & Preferences,
  // changed settings to 'list', and left pending Preferences B.
  fsFiles.set(ANCHOR_FILE, JSON.stringify(anchorA));
  prefData.set('bookshelfViewMode', 'list');
  prefData.set('bookshelfConfigVersion', 1);
  prefData.set('webdavRestoreJournal', JSON.stringify(anchorB));

  const receipts = new Map<string, { present: boolean; checksum: string }>([
    ['restore-A-file', { present: false, checksum: anchorA.checksum }],
    ['restore-B-pref', { present: true, checksum: anchorB.checksum }],
  ]);

  const credStore = WebDavConfiguration.instance;
  const viewModeStore = BookshelfViewModePreferences.instance;
  const context = { filesDir: FILES_DIR } as never;
  credStore.attachContext(context);
  viewModeStore.attachContext(context);
  const core = createCoreReceiptsRuntime(receipts);
  currentOwnerRef = core.owner;
  globals['__wvOwner'] = core.owner;
  const gateway = new SyncGateway(core.owner as never, credStore);

  const recovered = await gateway.recoverInterruptedRestore();
  assert.equal(recovered, true);
  // A queried restoreReceiptMissing -> aborted best-effort & file retired, NEVER committed again.
  assert.deepEqual(core.aborted, ['restore-A-file']);
  assert.deepEqual(core.committed, ['restore-B-pref']);
  assert.equal(fsFiles.get(ANCHOR_FILE), '');
  assert.equal(prefData.has('webdavRestoreJournal'), false);
  assert.equal(await viewModeStore.load(), 'list');
});

const hostSelection = { version: 1, bookshelfViewMode: 'cover', themeSelection: {
  version: 1, appMode: 'night', reader: { id: 'night', scheme: 'night' },
  defaultDayReaderId: 'day', defaultNightReaderId: 'night',
} };

for (const scenario of ['file only', 'different preferences', 'same preferences', 'delivered preferences'] as const) {
  test('retained Core restore receipt and ' + scenario, async () => {
    prefData.clear(); fsFiles.clear();
    const themes: string[] = [];
    globals['__wvThemes'] = themes;
    globals['AppStorage'] = { setOrCreate() {} };
    const a = {version: 1, operationId: 'A', checksum: 'a'.repeat(64)};
    const b = {version: 1, operationId: 'B', checksum: 'b'.repeat(64)};
    fsFiles.set(ANCHOR_FILE, JSON.stringify(a));
    prefData.set('bookshelfConfigVersion', 1);
    prefData.set('bookshelfViewMode', 'list');
    if (scenario === 'different preferences') prefData.set('webdavRestoreJournal', JSON.stringify(b));
    if (scenario === 'same preferences') prefData.set('webdavRestoreJournal', JSON.stringify(a));
    if (scenario === 'delivered preferences') prefData.set('webdavRestoreJournal', JSON.stringify({...a, hostDelivered: true}));
    const core = createCoreReceiptsRuntime(new Map([
      ['A', {present: true, checksum: a.checksum, hostConfig: hostSelection}],
      ['B', {present: true, checksum: b.checksum}],
    ]));
    const store = WebDavConfiguration.instance;
    const viewModeStore = BookshelfViewModePreferences.instance;
    const context = { filesDir: FILES_DIR } as never;
    store.attachContext(context);
    viewModeStore.attachContext(context);
    globals['__wvOwner'] = core.owner;
    const gateway = new SyncGateway(core.owner as never, store);
    await gateway.recoverInterruptedRestore();
    await gateway.recoverInterruptedRestore();
    assert.deepEqual(themes, scenario === 'same preferences' ? ['night'] : []);
    assert.equal(await viewModeStore.load(), scenario === 'same preferences' ? 'cover' : 'list');
    assert.deepEqual(core.committed, scenario === 'file only' ? [] : [scenario === 'different preferences' ? 'B' : 'A']);
  });
}

test('BookshelfViewModePreferences performs one-time legacy fallback read when unset and enforces restoreOperationId fence', async () => {
  prefData.clear();
  fsFiles.clear();
  globals['__wvThemes'] = [];
  globals['AppStorage'] = { setOrCreate() {} };
  let legacyCalls = 0;
  const viewModeStore = new BookshelfViewModePreferences(async () => {
    legacyCalls += 1;
    return {
      url: 'https://backup.invalid',
      user: 'u',
      password: 'p',
      backupPassword: 'bp',
      directory: '/backup',
      bookshelfViewMode: 'cover',
    };
  });
  viewModeStore.attachContext({ filesDir: FILES_DIR } as never);

  // When allowMigration=false and unset, throws BOOKSHELF_VIEW_MODE_MISSING without falling back.
  await assert.rejects(() => viewModeStore.load(false), /BOOKSHELF_VIEW_MODE_MISSING/);
  assert.equal(legacyCalls, 0);

  // First load reads legacy WebDavConfiguration once and persists it locally.
  assert.equal(await viewModeStore.load(), 'cover');
  assert.equal(legacyCalls, 1);
  assert.equal(prefData.get('bookshelfViewMode'), 'cover');
  assert.equal(prefData.get('bookshelfConfigVersion'), 1);

  // Subsequent reload uses persisted preference without re-reading legacy WebDAV config.
  viewModeStore.attachContext({ filesDir: FILES_DIR } as never);
  assert.equal(await viewModeStore.load(), 'cover');
  assert.equal(legacyCalls, 1);

  // Pending restore blocks mismatched restoreOperationId while allowing matching restoreOperationId via SyncHostConfigurationGateway.
  const pendingAnchor = { version: 1, operationId: 'restore-fence-1', checksum: 'f'.repeat(64) };
  prefData.set('webdavRestoreJournal', JSON.stringify(pendingAnchor));
  const hostConfig = new SyncHostConfigurationGateway(viewModeStore);
  await assert.rejects(
    () => hostConfig.apply(hostSelection as never, 'wrong-restore-id'),
    /本机配置恢复未完成，回退失败/,
  );
  assert.equal(prefData.get('bookshelfViewMode'), 'cover');

  await hostConfig.apply({
    ...hostSelection,
    bookshelfViewMode: 'list',
  } as never, 'restore-fence-1');
  assert.equal(prefData.get('bookshelfViewMode'), 'list');
});
