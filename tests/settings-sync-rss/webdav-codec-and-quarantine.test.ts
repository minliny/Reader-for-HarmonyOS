import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  persistedPreferenceMap,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

const fsFiles = new Map<string, string>();
const renamedPaths: Array<{ from: string; to: string }> = [];
const warnings: string[] = [];
const secrets = new Map<string, Uint8Array>();
let interruptedAlias: string | undefined;
let interruptedRemoval: string | undefined;
let lostSnapshotAcknowledgement: string | undefined;

function prefData(filesDir: string): Map<string, unknown> {
  return persistedPreferenceMap(filesDir, 'reader_webdav_local_v1');
}

function assetError(code: number): Error {
  return Object.assign(new Error('AssetStore fixture'), { code });
}

const hooks = registerStrictHarmonyHooks({
  suffixes: {
    '/ReaderAtomicSnapshotFile':
      'export async function replaceReaderAtomicSnapshot(path, _dir, content) { globalThis.__testWriteSnapshot(path, content); }',
  },
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', `
      export const hilog = {
        info() {},
        warn(_d, _t, fmt, ...args) { globalThis.__testWarnings?.push(String(fmt) + ':' + args.join('|')); },
        error() {},
        debug() {},
      };
    `],
    ['@ohos.hilog', 'export default { info() {}, warn() {}, error() {}, debug() {} };'],
    ['@ohos.url', `class HarmonyURL extends URL { static parseURL(raw, base) { return new HarmonyURL(raw, base); } } export default { URL: HarmonyURL };`],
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
    ['@ohos.data.preferences', STRICT_HARMONY_PREFERENCES_STUB],
    ['@ohos.security.asset', `
      export default {
        Tag: { ALIAS: 1, SECRET: 2, ACCESSIBILITY: 3, CONFLICT_RESOLUTION: 4, RETURN_TYPE: 5 },
        Accessibility: { DEVICE_POWERED_ON: 0 },
        ConflictResolution: { THROW_ERROR: 0 },
        ReturnType: { ALL: 0 },
        ErrorCode: { NOT_FOUND: 24000002, DUPLICATED: 24000003 },
        async query(tags) { return globalThis.__testAsset.query(tags); },
        async add(tags) { globalThis.__testAsset.add(tags); },
        async remove(tags) { globalThis.__testAsset.remove(tags); },
      };
    `],
    ['@ohos.security.cryptoFramework', `export default { createMd() {
      let bytes;
      return { async update(input) { bytes = input.data; },
        async digest() { return { data: globalThis.__testAsset.sha256(bytes) }; } };
    } };`],
    ['@ohos.util', `
      export default {
        TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
        TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
      };
    `],
  ]),
});

const globals = globalThis as Record<string, unknown>;
globals['__testFs'] = fsFiles;
globals['__testRenamed'] = renamedPaths;
globals['__testWarnings'] = warnings;
globals['__testWriteSnapshot'] = (path: string, content: string): void => {
  fsFiles.set(path, content);
  if (path === lostSnapshotAcknowledgement) {
    lostSnapshotAcknowledgement = undefined;
    throw new Error('lost snapshot acknowledgement');
  }
};
const decodeAlias = (tags: Map<number, Uint8Array>): string => new TextDecoder().decode(tags.get(1));
globals['__testAsset'] = {
  query(tags: Map<number, Uint8Array>): Map<number, Uint8Array>[] {
    const bytes = secrets.get(decodeAlias(tags));
    if (bytes === undefined) throw assetError(24000002);
    return [new Map([[2, bytes]])];
  },
  add(tags: Map<number, Uint8Array>): void {
    const alias = decodeAlias(tags);
    if (alias === interruptedAlias) {
      interruptedAlias = undefined;
      throw assetError(24000999);
    }
    if (secrets.has(alias)) throw assetError(24000003);
    secrets.set(alias, Uint8Array.from(tags.get(2)!));
  },
  remove(tags: Map<number, Uint8Array>): void {
    const alias = decodeAlias(tags);
    if (alias === interruptedRemoval) {
      interruptedRemoval = undefined;
      throw assetError(24000999);
    }
    if (!secrets.delete(alias)) throw assetError(24000002);
  },
  sha256(bytes: Uint8Array): Uint8Array { return createHash('sha256').update(bytes).digest(); },
};

const { copySyncSnapshot, syncFailureMessage, validateStoredWebDavConfig, WEBDAV_INVALID_BACKUP } =
  await import('../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts');
const { collectSecretFindings, redactSensitiveText } =
  await import('../../tools/source-supply-lib.mjs');
const { WebDavConfiguration, WebDavJournalCorruptError } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavConfiguration.ts');
const { BookshelfViewModePreferences } =
  await import('../../entry/src/main/ets/app/BookshelfViewModePreferences.ts');
const { WebDavRestoreAnchorCorruptError } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavRestoreAnchor.ts');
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

test('WebDavConfiguration quarantines corrupt restore/backup journals while keeping valid pending journals', async () => {
  const store = WebDavConfiguration.instance;
  const viewModeStore = BookshelfViewModePreferences.instance;
  const filesDir = join(tmpdir(), 'webdav-journal-test');
  const context = { filesDir } as never;
  store.attachContext(context);
  viewModeStore.attachContext(context);
  assert.equal('loadBookshelfViewMode' in store, false);
  assert.equal('saveBookshelfViewMode' in store, false);

  // Corrupt restore journal -> quarantined (deleted + surfaces WebDavRestoreAnchorCorruptError), then subsequent calls unblock cleanly.
  resetStrictHarmonyPreferences();
  prefData(filesDir).set('bookshelfViewMode', 'cover');
  prefData(filesDir).set('bookshelfConfigVersion', 1);
  prefData(filesDir).set('webdavRestoreJournal', '{corrupt-restore-json');
  await assert.rejects(() => store.loadRestoreJournal(), (err: unknown) => err instanceof WebDavRestoreAnchorCorruptError);
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  assert.equal(await store.loadRestoreJournal(), undefined);

  prefData(filesDir).set('webdavRestoreJournal', '{still-corrupt');
  await assert.rejects(() => viewModeStore.save('list'), (err: unknown) => err instanceof WebDavRestoreAnchorCorruptError);
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  await viewModeStore.save('list');
  assert.equal(prefData(filesDir).get('bookshelfViewMode'), 'list');

  // Corrupt backup journal -> quarantined + surfaces WebDavJournalCorruptError, then unblocks cleanly.
  prefData(filesDir).set('webdavBackupJournal', '{corrupt-backup-json');
  await assert.rejects(() => store.loadBackupJournal(), (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(prefData(filesDir).has('webdavBackupJournal'), false);
  assert.equal(await store.loadBackupJournal(), undefined);

  // Valid pending restore journal lives solely in Preferences webdavRestoreJournal (never writes file mirror).
  const validRestore = JSON.stringify({
    version: 1,
    operationId: 'restore-op-1',
    checksum: 'a'.repeat(64),
  });
  const anchorPath = join(filesDir, 'reader-webdav-restore-anchor-v1.json');
  prefData(filesDir).set('webdavRestoreJournal', validRestore);
  assert.deepEqual(await store.loadRestoreJournal(), { operationId: 'restore-op-1', checksum: 'a'.repeat(64) });
  assert.equal(fsFiles.has(anchorPath), false);
  await assert.rejects(() => viewModeStore.save('cover'), /BOOKSHELF_RESTORE_PENDING/);
  await store.clearRestoreJournal('restore-op-1');
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);

  // saveRestoreJournal writes only Preferences webdavRestoreJournal; clearRestoreJournal clears it.
  const atomicRestore = { operationId: 'restore-op-2', checksum: 'b'.repeat(64) };
  await store.saveRestoreJournal(atomicRestore);
  assert.equal(prefData(filesDir).get('webdavRestoreJournal'), JSON.stringify({ version: 1, operationId: atomicRestore.operationId, checksum: atomicRestore.checksum }));
  assert.equal(fsFiles.has(anchorPath), false);
  assert.deepEqual(await store.loadRestoreJournal(), atomicRestore);
  await store.clearRestoreJournal('restore-op-2');
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);

  // Legacy file anchor helper inspects residual file without overwriting Preferences, quarantines corrupt files, and retires cleanly.
  fsFiles.set(anchorPath, JSON.stringify({ version: 1, operationId: atomicRestore.operationId, checksum: atomicRestore.checksum }));
  assert.deepEqual(await store.loadLegacyFileRestoreAnchor(), atomicRestore);
  await store.retireLegacyFileRestoreAnchor();
  assert.equal(fsFiles.get(anchorPath), '');

  fsFiles.set(anchorPath, '{corrupt-atomic-anchor');
  renamedPaths.length = 0;
  await assert.rejects(() => store.loadLegacyFileRestoreAnchor(), (err: unknown) => err instanceof WebDavRestoreAnchorCorruptError);
  assert.equal(renamedPaths.length, 1);
  assert.equal(renamedPaths[0].from, anchorPath);
  assert.match(renamedPaths[0].to, /\.corrupt\./);
  assert.equal(await store.loadLegacyFileRestoreAnchor(), undefined);

  // Valid backup journal -> preserved.
  const validBackup = JSON.stringify({
    version: 1,
    operationId: `webdav-${'b'.repeat(32)}`,
    phase: 'mayDispatch',
    createdAt: 1000,
    contentSha256: 'c'.repeat(64),
    sizeBytes: 128,
  });
  prefData(filesDir).set('webdavBackupJournal', validBackup);
  assert.deepEqual(await store.loadBackupJournal(), JSON.parse(validBackup));
});

test('WebDavConfiguration quarantines corrupt config intent files while preserving valid pending config intents', async () => {
  const store = WebDavConfiguration.instance;

  // 1. Corrupt config intent file -> quarantined on clear()/readConfigIntent while surfacing WebDavJournalCorruptError, then unblocks.
  resetStrictHarmonyPreferences();
  const corruptDir = join(tmpdir(), 'webdav-intent-corrupt');
  prefData(corruptDir).set('bookshelfViewMode', 'cover');
  prefData(corruptDir).set('bookshelfConfigVersion', 1);
  fsFiles.clear();
  renamedPaths.length = 0;
  const corruptPath = join(corruptDir, 'reader-webdav-config-intent-v1.json');
  store.attachContext({ filesDir: corruptDir } as never);
  fsFiles.set(corruptPath, '{corrupt-intent');
  await assert.rejects(() => store.clear(), (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(fsFiles.has(corruptPath), false);
  assert.equal(renamedPaths.length, 1);
  assert.equal(renamedPaths[0].from, corruptPath);
  assert.match(renamedPaths[0].to, /\.corrupt\./);
  await store.clear();

  // 2. Valid pending prepared config intent -> preserved (not quarantined) and clear() still rejects.
  const validDir = join(tmpdir(), 'webdav-intent-valid');
  const validPath = join(validDir, 'reader-webdav-config-intent-v1.json');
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

test('a restarted WebDAV save requires the original configuration and resumes verified AssetStore chunks', async () => {
  resetStrictHarmonyPreferences();
  fsFiles.clear();
  secrets.clear();
  const filesDir = join(tmpdir(), 'webdav-chunk-restart');
  const initial = new WebDavConfiguration();
  initial.attachContext({ filesDir } as never);
  const id = 'aaaabbbb-0000-4000-8000-000000000001';
  const alias = `reader.webdav.config-save.${id}`;
  const password = '密'.repeat(570);
  const config = { url: 'https://backup.invalid', user: 'reader', password, backupPassword: 'independent', directory: '/backup', allowInsecureTls: true };
  interruptedAlias = `${alias}.chunk.1`;
  await assert.rejects(() => initial.save(config, undefined, undefined, id), /cannot be written/);
  assert.equal(secrets.has(`${alias}.chunk.0`), true);
  assert.equal(secrets.has(alias), false);
  assert.equal(await initial.load(), null);

  const restarted = new WebDavConfiguration();
  restarted.attachContext({ filesDir } as never);
  assert.equal((await restarted.reconcileConfigIntent())?.operationId, id);
  await assert.rejects(() => restarted.continueConfigIntent(id, undefined, undefined,
    { url: config.url, user: config.user, password: 'changed', backupPassword: config.backupPassword,
      directory: config.directory, allowInsecureTls: true }), /original configuration input differs/);
  await restarted.continueConfigIntent(id, undefined, undefined, config);
  assert.deepEqual(await restarted.load(), { ...config, bookshelfViewMode: undefined });
  assert.equal(await restarted.hasSaveReceipt(id), true);
  assert.equal(await restarted.loadConfigIntent(), undefined);
  assert.ok([...fsFiles.values(), ...prefData(filesDir).values()].every(value => !String(value).includes(password)));
  await restarted.clear();
  assert.equal(await restarted.load(), null);
  assert.equal(secrets.size, 0);
});

test('a committed WebDAV head with a lost acknowledgement is qualified on restart', async () => {
  resetStrictHarmonyPreferences();
  fsFiles.clear();
  secrets.clear();
  const filesDir = join(tmpdir(), 'webdav-head-ack');
  const current = new WebDavConfiguration();
  current.attachContext({ filesDir } as never);
  const firstId = 'aaaabbbb-0000-4000-8000-000000000002';
  const nextId = 'aaaabbbb-0000-4000-8000-000000000003';
  const first = { url: 'https://backup.invalid', user: '', password: '', backupPassword: 'first', directory: '/backup' };
  const next = { url: first.url, user: '', password: '', backupPassword: 'next', directory: first.directory };
  await current.save(first, undefined, undefined, firstId);
  lostSnapshotAcknowledgement = join(filesDir, 'reader-webdav-config-head-v1.json');
  await assert.rejects(() => current.save(next, undefined, undefined, nextId), /lost snapshot acknowledgement/);
  assert.deepEqual([...secrets.keys()], [
    `reader.webdav.config-save.${firstId}`, `reader.webdav.config-save.${nextId}`,
  ]);

  const restarted = new WebDavConfiguration();
  restarted.attachContext({ filesDir } as never);
  assert.equal(await restarted.hasSaveReceipt(nextId), false);
  assert.equal(await restarted.reconcileConfigIntent(), undefined);
  assert.equal(await restarted.hasSaveReceipt(nextId), true);
  assert.equal(await restarted.hasSaveReceipt(firstId), false);
  assert.equal((await restarted.load())?.backupPassword, next.backupPassword);
  assert.deepEqual([...secrets.keys()], [`reader.webdav.config-save.${nextId}`]);
});

test('an interrupted previous-credential removal retains its chunk manifest until retry', async () => {
  resetStrictHarmonyPreferences();
  fsFiles.clear();
  secrets.clear();
  const filesDir = join(tmpdir(), 'webdav-retirement-restart');
  const initial = new WebDavConfiguration();
  initial.attachContext({ filesDir } as never);
  const firstId = 'aaaabbbb-0000-4000-8000-000000000004';
  const nextId = 'aaaabbbb-0000-4000-8000-000000000005';
  const previous = { url: 'https://backup.invalid', user: '', password: '', backupPassword: '前'.repeat(520), directory: '/backup' };
  const next = { url: previous.url, user: '', password: '', backupPassword: 'next', directory: previous.directory };
  await initial.save(previous, undefined, undefined, firstId);
  const oldAlias = `reader.webdav.config-save.${firstId}`;
  interruptedRemoval = `${oldAlias}.chunk.1`;
  await assert.rejects(() => initial.save(next, undefined, undefined, nextId), /cannot be cleared/);
  assert.equal(secrets.has(oldAlias), true);
  assert.equal(secrets.has(`${oldAlias}.chunk.0`), false);

  const restarted = new WebDavConfiguration();
  restarted.attachContext({ filesDir } as never);
  assert.equal(await restarted.reconcileConfigIntent(), undefined);
  assert.equal(await restarted.hasSaveReceipt(nextId), true);
  assert.deepEqual([...secrets.keys()], [`reader.webdav.config-save.${nextId}`]);
});

test('copySyncSnapshot preserves every SyncSnapshot field including allowInsecureTls and recovery metadata', () => {
  const source = {
    configSaveOperationId: 'op-save-1',
    configSaveIntent: { version: 1 as const, operationId: 'op-save-2', payloadHash: 'a'.repeat(64), phase: 'prepared' as const },
    configSaveHeadMatchesOriginal: true,
    canContinueConfigSave: false,
    configSavePayloadAvailable: true,
    backupReceipt: {
      operationId: 'webdav-0123456789abcdef0123456789abcdef',
      receiptState: 'uploadAcknowledged',
      uploadQualified: true,
      retentionCompleted: false,
      retentionSkipped: false,
      undispatched: false,
      durable: true,
      remotePath: '/ReaderBackup/b.zip',
      contentBytes: 123,
    },
    restoreRecoveryOperationId: 'op-restore-1',
    webdavUrl: 'https://dav.example',
    webdavUser: 'reader',
    webdavPath: '/ReaderBackup',
    allowInsecureTls: true,
    history: [{ timestamp: '2026-12-05 10:00', destination: 'WebDAV', size: 123, ok: true }],
    statusMessage: '已加载安全配置',
    restoreConflict: {
      transactionId: 'tx-1', backupId: 'b-1', remotePath: '/ReaderBackup/b.zip',
      localChecksum: 'l'.repeat(64), remoteChecksum: 'r'.repeat(64), localExportedAt: 1, remoteExportedAt: 2,
    },
    facts: { read: { fact: 'succeeded', generation: 1 }, busy: false, canMutate: true, canConfigure: true } as never,
  };
  const copy = copySyncSnapshot(source);
  assert.deepEqual(copy, source);
  assert.notEqual(copy.history, source.history);
});

test('save/clear backup and restore journals quarantine corrupt JSON and surface blocked error on first read', async () => {
  const store = WebDavConfiguration.instance;
  const filesDir = join(tmpdir(), 'webdav-corrupt-write-clear');
  store.attachContext({ filesDir } as never);
  resetStrictHarmonyPreferences();

  prefData(filesDir).set('webdavRestoreJournal', '{bad-json');
  await assert.rejects(() => store.clearRestoreJournal('op-any'), (err: unknown) => err instanceof WebDavRestoreAnchorCorruptError);
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  await store.clearRestoreJournal('op-any');

  prefData(filesDir).set('webdavRestoreJournal', '{bad-json');
  await assert.rejects(() => store.saveRestoreJournal({ operationId: 'op-r1', checksum: 'b'.repeat(64) }),
    (err: unknown) => err instanceof WebDavRestoreAnchorCorruptError);
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  await store.saveRestoreJournal({ operationId: 'op-r1', checksum: 'b'.repeat(64) });
  assert.match(String(prefData(filesDir).get('webdavRestoreJournal')), /op-r1/);

  prefData(filesDir).set('webdavBackupJournal', '{bad-json');
  await assert.rejects(() => store.clearBackupJournal('webdav-' + '0'.repeat(32)),
    (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(prefData(filesDir).has('webdavBackupJournal'), false);
  await store.clearBackupJournal('webdav-' + '0'.repeat(32));

  prefData(filesDir).set('webdavBackupJournal', '{bad-json');
  const opId = 'webdav-' + '1'.repeat(32);
  await assert.rejects(() => store.saveBackupJournal({ version: 1, operationId: opId, phase: 'prepared' }),
    (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(prefData(filesDir).has('webdavBackupJournal'), false);
  await store.saveBackupJournal({ version: 1, operationId: opId, phase: 'prepared' });
  assert.match(String(prefData(filesDir).get('webdavBackupJournal')), new RegExp(opId));
});

test('validateStoredWebDavConfig enforces 1024-byte UTF-8 backupPassword limit', () => {
  const valid = {
    url: 'https://backup.invalid',
    user: 'reader',
    password: 'pw',
    backupPassword: 'a'.repeat(1024),
    directory: '/backup',
  };
  assert.equal(validateStoredWebDavConfig(valid).backupPassword.length, 1024);
  assert.throws(
    () => validateStoredWebDavConfig({ ...valid, backupPassword: '密'.repeat(342) }),
    /1024/,
  );
});

test('WebDavConfiguration.abandonConfigIntent clears uncommitted intents and clear() preserves UUID alias across interrupted removal', async () => {
  resetStrictHarmonyPreferences();
  fsFiles.clear();
  secrets.clear();
  const filesDir = join(tmpdir(), 'webdav-abandon-clear');
  const store = new WebDavConfiguration();
  store.attachContext({ filesDir } as never);

  // 1. Uncommitted config intent can be abandoned and clears staged record + intent file.
  const id = 'aaaabbbb-0000-4000-8000-000000000010';
  const intentPath = join(filesDir, 'reader-webdav-config-intent-v1.json');
  const config = { url: 'https://backup.invalid', user: 'u', password: 'p', backupPassword: 'bp', directory: '/backup' };
  fsFiles.set(intentPath, JSON.stringify({
    version: 1, operationId: id, payloadHash: 'a'.repeat(64), phase: 'prepared',
  }));
  await store.abandonConfigIntent(id);
  assert.equal(fsFiles.get(intentPath), JSON.stringify({ version: 1, cleared: true }));
  assert.equal(await store.loadConfigIntent(), undefined);

  // 2. clear() preserves previousOperationId across AssetStore removal failure and finishes removal on retry.
  const committedId = 'aaaabbbb-0000-4000-8000-000000000011';
  await store.save(config, undefined, undefined, committedId);
  const committedAlias = `reader.webdav.config-save.${committedId}`;
  assert.equal(secrets.has(committedAlias), true);
  interruptedRemoval = committedAlias;
  await assert.rejects(() => store.clear(), /cannot be cleared/);
  // State already reports null (cleared), while retry removes the retained UUID alias cleanly.
  assert.equal(await store.load(), null);
  assert.equal(secrets.has(committedAlias), true);
  await store.clear();
  assert.equal(secrets.has(committedAlias), false);
});

test('source-supply tools redact fixed secrets and token params in findings', () => {
  const findings = collectSecretFindings({
    bookSourceUrl: 'https://example.test/api?token=supersecret12345&deviceId=11111111-2222-3333-4444-555555555555',
    header: JSON.stringify({ Cookie: 'session=topsecretcookie' }),
  });
  assert.ok(findings.length >= 2);
  for (const finding of findings) {
    assert.ok(!finding.excerpt.includes('supersecret12345'), finding.excerpt);
    assert.ok(!finding.excerpt.includes('11111111-2222-3333-4444-555555555555'), finding.excerpt);
    assert.ok(!finding.excerpt.includes('topsecretcookie'), finding.excerpt);
  }
  const redacted = redactSensitiveText('GET https://x.test/a?access_token=abc123456 Cookie: sid=xyz987');
  assert.ok(!redacted.includes('abc123456'));
  assert.ok(!redacted.includes('xyz987'));
});

test('N07d WebDavConfiguration preserves .corrupt evidence, catches empty-string preferences, and quarantines 0-byte intent files', async () => {
  resetStrictHarmonyPreferences();
  fsFiles.clear();
  secrets.clear();
  const filesDir = join(tmpdir(), 'webdav-n07d-test');
  const store = new WebDavConfiguration();
  store.attachContext({ filesDir } as never);

  // 1. Literally empty string "" stored in Preferences is treated as corrupt (not missing) and preserved under .corrupt.
  prefData(filesDir).set('webdavRestoreJournal', '');
  await assert.rejects(() => store.loadRestoreJournal(), (err: unknown) => err instanceof WebDavRestoreAnchorCorruptError);
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  const restoreCorrupt = JSON.parse(String(prefData(filesDir).get('webdavRestoreJournal.corrupt'))) as { raw: string; quarantinedAt: number };
  assert.equal(restoreCorrupt.raw, '');
  assert.ok(restoreCorrupt.quarantinedAt > 0);
  assert.equal(await store.loadRestoreJournal(), undefined);

  prefData(filesDir).set('webdavBackupJournal', '');
  await assert.rejects(() => store.loadBackupJournal(), (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(prefData(filesDir).has('webdavBackupJournal'), false);
  const backupCorrupt = JSON.parse(String(prefData(filesDir).get('webdavBackupJournal.corrupt'))) as { raw: string; quarantinedAt: number };
  assert.equal(backupCorrupt.raw, '');
  assert.ok(backupCorrupt.quarantinedAt > 0);

  // 2. Truncated 0-byte CONFIG_INTENT_FILE is quarantined instead of masquerading as cleanly retired.
  const intentPath = join(filesDir, 'reader-webdav-config-intent-v1.json');
  fsFiles.set(intentPath, '');
  await assert.rejects(() => store.loadConfigIntent(), (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(fsFiles.has(intentPath), false);
  assert.ok([...fsFiles.keys()].some((k) => k.startsWith(`${intentPath}.corrupt.`)));
});
