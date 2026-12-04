import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const prefData = new Map<string, string | number | boolean>();
const fsFiles = new Map<string, string>();
const renamedPaths: Array<{ from: string; to: string }> = [];
const warnings: string[] = [];

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('/ReaderAtomicSnapshotFile') || specifier.endsWith('/ReaderAtomicSnapshotFile.ts')) {
      return {
        url: `data:text/javascript,${encodeURIComponent(
          'export async function replaceReaderAtomicSnapshot(path, _dir, content) { globalThis.__testFs?.set(path, content); }',
        )}`,
        shortCircuit: true,
      };
    }
    const stubMap = new Map<string, string>([
      ['@kit.PerformanceAnalysisKit', `
        export const hilog = {
          info() {},
          warn(_d, _t, fmt, ...args) { globalThis.__testWarnings?.push(String(fmt) + ':' + args.join('|')); },
          error() {},
          debug() {},
        };
      `],
      ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
      ['@ohos.app.ability.common', 'export default {};'],
      ['@ohos.file.fs', `
        export default {
          async readText(path) {
            const store = globalThis.__testFs;
            if (!store || !store.has(path)) {
              const err = new Error('ENOENT');
              err.code = 13900002;
              throw err;
            }
            return store.get(path);
          },
          async rename(from, to) {
            const store = globalThis.__testFs;
            globalThis.__testRenamed?.push({ from, to });
            if (store && store.has(from)) {
              const value = store.get(from);
              store.delete(from);
              store.set(to, value);
            }
          },
        };
      `],
      ['@ohos.data.preferences', `
        const makeStore = () => ({
          async has(k) { return globalThis.__testPrefs.has(k); },
          async get(k, d) { return globalThis.__testPrefs.has(k) ? globalThis.__testPrefs.get(k) : d; },
          async put(k, v) { globalThis.__testPrefs.set(k, v); },
          async delete(k) { globalThis.__testPrefs.delete(k); },
          async flush() {},
        });
        export default {
          async getPreferences() { return makeStore(); },
          async removePreferencesFromCache() {},
        };
      `],
      ['@ohos.security.asset', `
        export default {
          Tag: { ALIAS: 1, SECRET: 2, ACCESSIBILITY: 3, CONFLICT_RESOLUTION: 4, RETURN_TYPE: 5 },
          Accessibility: { DEVICE_POWERED_ON: 0 },
          ConflictResolution: { THROW_ERROR: 0 },
          ReturnType: { ALL: 0 },
          ErrorCode: { NOT_FOUND: 24000002, DUPLICATED: 24000003 },
          async query() { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; },
          async add() {},
          async remove() { const err = new Error('NOT_FOUND'); err.code = 24000002; throw err; },
        };
      `],
      ['@ohos.security.cryptoFramework', 'export default { createMd() { return { async update() {}, async digest() { return { data: new Uint8Array(32) }; } }; } };'],
      ['@ohos.util', `
        export default {
          TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
          TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
        };
      `],
      ['@ohos.url', 'export default { URL };'],
    ]);
    const port = stubMap.get(specifier);
    if (port !== undefined) {
      return { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const globals = globalThis as Record<string, unknown>;
globals['__testPrefs'] = prefData;
globals['__testFs'] = fsFiles;
globals['__testRenamed'] = renamedPaths;
globals['__testWarnings'] = warnings;

const { syncFailureMessage, WEBDAV_INVALID_BACKUP } =
  await import('../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts');
const { WebDavCredentialStore } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavCredentialStore.ts');
hooks.deregister();

test('syncFailureMessage maps WebDAV config backup failures to WEBDAV_INVALID_BACKUP', () => {
  assert.equal(
    syncFailureMessage({
      event: { error: { code: 'INVALID_PARAMS', message: 'WebDAV config backup package checksum mismatch' } },
    }),
    WEBDAV_INVALID_BACKUP,
  );
  assert.equal(
    syncFailureMessage({
      event: { error: { code: 'INVALID_PARAMS', message: 'WebDAV config payload corrupted' } },
    }),
    WEBDAV_INVALID_BACKUP,
  );
  assert.equal(
    syncFailureMessage(new Error('请设置独立的备份加密密码')),
    '请设置独立的备份加密密码',
  );
  assert.equal(
    syncFailureMessage(new Error('安全配置中没有备份加密密码')),
    '安全配置中没有备份加密密码',
  );
});

test('WebDavCredentialStore quarantines corrupt restore/backup journals while keeping valid pending journals', async () => {
  const store = WebDavCredentialStore.instance;
  store.attachContext({ filesDir: '/tmp/webdav-journal-test' } as never);

  // Corrupt restore journal -> quarantined (deleted + returns undefined) and unblocks saveBookshelfViewMode.
  prefData.clear();
  prefData.set('bookshelfViewMode', 'cover');
  prefData.set('bookshelfConfigVersion', 1);
  prefData.set('webdavRestoreJournal', '{corrupt-restore-json');
  assert.equal(await store.loadRestoreJournal(), undefined);
  assert.equal(prefData.has('webdavRestoreJournal'), false);

  prefData.set('webdavRestoreJournal', '{still-corrupt');
  await store.saveBookshelfViewMode('list');
  assert.equal(prefData.get('bookshelfViewMode'), 'list');
  assert.equal(prefData.has('webdavRestoreJournal'), false);

  // Corrupt backup journal -> quarantined.
  prefData.set('webdavBackupJournal', '{corrupt-backup-json');
  assert.equal(await store.loadBackupJournal(), undefined);
  assert.equal(prefData.has('webdavBackupJournal'), false);

  // Valid pending restore journal -> healed across both atomic WebDavRestoreAnchor and Preferences
  // so either upgrade or rollback sees the exact same anchor until clearRestoreJournal runs.
  const validRestore = JSON.stringify({
    version: 1,
    operationId: 'restore-op-1',
    checksum: 'a'.repeat(64),
  });
  prefData.set('webdavRestoreJournal', validRestore);
  assert.deepEqual(await store.loadRestoreJournal(), JSON.parse(validRestore));
  assert.equal(prefData.get('webdavRestoreJournal'), validRestore);
  const anchorPath = '/tmp/webdav-journal-test/reader-webdav-restore-anchor-v1.json';
  assert.equal(fsFiles.get(anchorPath), validRestore);
  await assert.rejects(() => store.saveBookshelfViewMode('cover'), /BOOKSHELF_RESTORE_PENDING/);
  await store.clearRestoreJournal('restore-op-1');
  assert.equal(fsFiles.get(anchorPath), '');
  assert.equal(prefData.has('webdavRestoreJournal'), false);

  // saveRestoreJournal mirrors to Preferences for rollback safety and clearRestoreJournal clears both.
  const atomicRestore = { version: 1, operationId: 'restore-op-2', checksum: 'b'.repeat(64) };
  await store.saveRestoreJournal(atomicRestore);
  assert.equal(prefData.get('webdavRestoreJournal'), JSON.stringify(atomicRestore));
  assert.equal(fsFiles.get(anchorPath), JSON.stringify(atomicRestore));
  assert.deepEqual(await store.loadRestoreJournal(), atomicRestore);

  // Conflicting disk vs Preferences restore anchors -> reject and preserve BOTH intact.
  const conflictingLegacy = JSON.stringify({ version: 1, operationId: 'restore-op-conflict', checksum: 'd'.repeat(64) });
  prefData.set('webdavRestoreJournal', conflictingLegacy);
  await assert.rejects(() => store.loadRestoreJournal(), /WebDAV 恢复锚点存在冲突/);
  assert.equal(prefData.get('webdavRestoreJournal'), conflictingLegacy);
  assert.equal(fsFiles.get(anchorPath), JSON.stringify(atomicRestore));

  // Restore clean match and clear both; corrupt disk anchor is quarantined.
  prefData.set('webdavRestoreJournal', JSON.stringify(atomicRestore));
  await store.clearRestoreJournal('restore-op-2');
  assert.equal(prefData.has('webdavRestoreJournal'), false);
  fsFiles.set(anchorPath, '{corrupt-atomic-anchor');
  renamedPaths.length = 0;
  assert.equal(await store.loadRestoreJournal(), undefined);
  assert.equal(renamedPaths.length, 1);
  assert.equal(renamedPaths[0].from, anchorPath);
  assert.match(renamedPaths[0].to, /\.corrupt\./);

  // Valid backup journal -> preserved.
  const validBackup = JSON.stringify({
    version: 1,
    operationId: `webdav-${'b'.repeat(32)}`,
    phase: 'mayDispatch',
    createdAt: 1000,
    contentSha256: 'c'.repeat(64),
    sizeBytes: 128,
  });
  prefData.set('webdavBackupJournal', validBackup);
  assert.deepEqual(await store.loadBackupJournal(), JSON.parse(validBackup));
});

test('WebDavCredentialStore quarantines corrupt config intent files while preserving valid pending config intents', async () => {
  const store = WebDavCredentialStore.instance;

  // 1. Corrupt config intent file -> quarantined on clear()/readConfigIntent instead of permanently failing.
  prefData.clear();
  prefData.set('bookshelfViewMode', 'cover');
  prefData.set('bookshelfConfigVersion', 1);
  fsFiles.clear();
  renamedPaths.length = 0;
  const corruptDir = '/tmp/webdav-intent-corrupt';
  const corruptPath = `${corruptDir}/reader-webdav-config-intent-v1.json`;
  store.attachContext({ filesDir: corruptDir } as never);
  fsFiles.set(corruptPath, '{corrupt-intent');
  await store.clear();
  assert.equal(fsFiles.has(corruptPath), false);
  assert.equal(renamedPaths.length, 1);
  assert.equal(renamedPaths[0].from, corruptPath);
  assert.match(renamedPaths[0].to, /\.corrupt\./);

  // 2. Valid pending prepared config intent -> preserved (not quarantined) and clear() still rejects.
  const validDir = '/tmp/webdav-intent-valid';
  const validPath = `${validDir}/reader-webdav-config-intent-v1.json`;
  const validIntent = JSON.stringify({
    version: 1,
    operationId: '00000000-0000-4000-8000-000000000001',
    payloadHash: 'd'.repeat(64),
    phase: 'prepared',
  });
  store.attachContext({ filesDir: validDir } as never);
  fsFiles.set(validPath, validIntent);
  await assert.rejects(() => store.clear(), /WebDAV original configuration intent remains unresolved/);
  assert.equal(fsFiles.get(validPath), validIntent);
});
