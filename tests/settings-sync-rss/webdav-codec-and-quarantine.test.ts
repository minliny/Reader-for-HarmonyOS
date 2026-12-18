import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { httpResponseFailureSummary } from '../../entry/src/main/ets/common/ErrorMessage.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  createStrictPerformanceKitStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  persistedPreferenceMap,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

const renamedPaths: Array<{ from: string; to: string }> = [];
const warnings: string[] = [];
const secrets = new Map<string, Uint8Array>();
let interruptedAlias: string | undefined;
let interruptedRemoval: string | undefined;
let lostSnapshotAcknowledgement: string | undefined;

async function withTempDir(t: TestContext, prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function prefData(filesDir: string): Map<string, unknown> {
  return persistedPreferenceMap(filesDir, 'reader_webdav_local_v1');
}

function assetError(code: number): Error {
  return Object.assign(new Error('AssetStore fixture'), { code });
}

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', createStrictPerformanceKitStub({ warnSpyGlobal: '__testWarnings' })],
    ['@ohos.hilog', STRICT_HILOG_STUB],
    ['@ohos.url', STRICT_OHOS_URL_STUB],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__webdavCodecFsHooks' })],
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
    ['@ohos.util', STRICT_OHOS_UTIL_STUB],
  ]),
});

const globals = globalThis as Record<string, unknown>;
globals['__testWarnings'] = warnings;
globals['__webdavCodecFsHooks'] = {
  beforeRename(from: string, to: string) {
    renamedPaths.push({ from, to });
  },
  afterAtomicFinish(path: string) {
    if (path === lostSnapshotAcknowledgement) {
      lostSnapshotAcknowledgement = undefined;
      throw new Error('lost snapshot acknowledgement');
    }
  },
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

test('WebDAV and bookshelf recovery logs keep the quarantine reason public and the raw parser detail private', async (t) => {
  const filesDir = await withTempDir(t, 'webdav-log-privacy-');
  const store = new WebDavConfiguration();
  const viewModes = new BookshelfViewModePreferences();
  const context = { filesDir } as never;
  store.attachContext(context);
  viewModes.attachContext(context);
  const secret = 'private-fragment';
  const start = warnings.length;

  prefData(filesDir).set('webdavRestoreJournal', secret);
  await assert.rejects(() => store.loadRestoreJournal(), WebDavRestoreAnchorCorruptError);
  prefData(filesDir).set('webdavRestoreJournal', secret);
  await assert.rejects(() => viewModes.save('list'), WebDavRestoreAnchorCorruptError);

  const emitted = warnings.slice(start);
  const anchorWarnings = emitted.filter((line) => line.startsWith('WebDavRestoreAnchor quarantined corrupt'));
  assert.equal(anchorWarnings.length, 2);
  for (const line of anchorWarnings) {
    assert.match(line, /^WebDavRestoreAnchor quarantined corrupt %\{public\}s: %\{private\}s:webdavRestoreJournal\|/);
    assert.ok(line.includes(secret));
  }
  const recoveryWarnings = emitted.filter((line) => line.startsWith('WEBDAV_CONFIG_LOAD_FAIL'));
  assert.equal(recoveryWarnings.length, 2);
  for (const line of recoveryWarnings) {
    assert.match(line, /^WEBDAV_CONFIG_LOAD_FAIL reason=%\{public\}s detail=%\{private\}s:corrupt_journal_webdavRestoreJournal\|/);
    assert.ok(line.includes(secret));
  }
});

test('public source response evidence includes the stage and status without network or book data', () => {
  const error = {
    message: 'Private book text',
    details: {
      category: 'SOURCE_HTTP_FAILED',
      outerStage: 'chapter.content',
      cause: {
        phase: 'response',
        httpStatus: 403,
        requestHost: 'private-source.example',
        finalUrl: 'https://private-source.example/book?token=private-token',
      },
    },
  };
  assert.equal(httpResponseFailureSummary(error), 'stage=chapter.content status=403');
});

test('WebDavConfiguration quarantines corrupt restore/backup journals while keeping valid pending journals', async (t) => {
  const store = WebDavConfiguration.instance;
  const viewModeStore = BookshelfViewModePreferences.instance;
  const filesDir = await withTempDir(t, 'webdav-journal-test-');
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
  assert.equal(existsSync(anchorPath), false);
  await assert.rejects(() => viewModeStore.save('cover'), /BOOKSHELF_RESTORE_PENDING/);
  await store.clearRestoreJournal('restore-op-1');
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);

  // saveRestoreJournal writes only Preferences webdavRestoreJournal; clearRestoreJournal clears it.
  const atomicRestore = { operationId: 'restore-op-2', checksum: 'b'.repeat(64) };
  await store.saveRestoreJournal(atomicRestore);
  assert.equal(prefData(filesDir).get('webdavRestoreJournal'), JSON.stringify(atomicRestore));
  assert.equal(existsSync(anchorPath), false);
  assert.deepEqual(await store.loadRestoreJournal(), atomicRestore);
  await store.clearRestoreJournal('restore-op-2');
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);

  // Legacy file anchor helper inspects residual file without overwriting Preferences, quarantines corrupt files, and retires cleanly.
  await writeFile(anchorPath, JSON.stringify({ version: 1, operationId: atomicRestore.operationId, checksum: atomicRestore.checksum }), 'utf8');
  assert.deepEqual(await store.loadLegacyFileRestoreAnchor(), atomicRestore);
  await store.retireLegacyFileRestoreAnchor();
  assert.equal(await readFile(anchorPath, 'utf8'), '');

  await writeFile(anchorPath, '{corrupt-atomic-anchor', 'utf8');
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

test('WebDavConfiguration quarantines corrupt config intent files while preserving valid pending config intents', async (t) => {
  const store = WebDavConfiguration.instance;

  // 1. Corrupt config intent file -> quarantined on clear()/readConfigIntent while surfacing WebDavJournalCorruptError, then unblocks.
  resetStrictHarmonyPreferences();
  const corruptDir = await withTempDir(t, 'webdav-intent-corrupt-');
  prefData(corruptDir).set('bookshelfViewMode', 'cover');
  prefData(corruptDir).set('bookshelfConfigVersion', 1);
  renamedPaths.length = 0;
  const corruptPath = join(corruptDir, 'reader-webdav-config-intent-v1.json');
  store.attachContext({ filesDir: corruptDir } as never);
  await writeFile(corruptPath, '{corrupt-intent', 'utf8');
  await assert.rejects(() => store.clear(), (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(existsSync(corruptPath), false);
  assert.equal(renamedPaths.length, 1);
  assert.equal(renamedPaths[0].from, corruptPath);
  assert.match(renamedPaths[0].to, /\.corrupt\./);
  await store.clear();

  // 2. Valid pending prepared config intent -> preserved (not quarantined) and clear() still rejects.
  const validDir = await withTempDir(t, 'webdav-intent-valid-');
  const validPath = join(validDir, 'reader-webdav-config-intent-v1.json');
  const validIntent = JSON.stringify({
    version: 1,
    operationId: '00000000-0000-4000-8000-000000000001',
    payloadHash: 'd'.repeat(64),
    phase: 'prepared',
  });
  store.attachContext({ filesDir: validDir } as never);
  await writeFile(validPath, validIntent, 'utf8');
  await assert.rejects(() => store.clear(), /WebDAV original configuration intent remains unresolved/);
  assert.equal(await readFile(validPath, 'utf8'), validIntent);
});

test('a restarted WebDAV save requires the original configuration and resumes verified AssetStore chunks', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  const filesDir = await withTempDir(t, 'webdav-chunk-restart-');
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
  const dirEntries = await readdir(filesDir);
  const diskTexts = await Promise.all(dirEntries.map((name) => readFile(join(filesDir, name), 'utf8')));
  assert.ok([...diskTexts, ...prefData(filesDir).values()].every(value => !String(value).includes(password)));
  await restarted.clear();
  assert.equal(await restarted.load(), null);
  assert.equal(secrets.size, 0);
});

test('a committed WebDAV head with a lost acknowledgement is qualified on restart', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  const filesDir = await withTempDir(t, 'webdav-head-ack-');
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

test('an interrupted previous-credential removal retains its chunk manifest until retry', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  const filesDir = await withTempDir(t, 'webdav-retirement-restart-');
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
  await assert.rejects(() => store.saveBackupJournal({ operationId: opId, checksum: 'e'.repeat(64) }),
    (err: unknown) => err instanceof WebDavJournalCorruptError);
  assert.equal(prefData(filesDir).has('webdavBackupJournal'), false);
  const publication = { operationId: opId, checksum: 'e'.repeat(64) };
  await store.saveBackupJournal(publication);
  assert.deepEqual(JSON.parse(String(prefData(filesDir).get('webdavBackupJournal'))), publication);
  assert.deepEqual(await store.loadBackupJournal(), publication);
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

test('WebDavConfiguration.abandonConfigIntent clears uncommitted intents and clear() preserves UUID alias across interrupted removal', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  const filesDir = await withTempDir(t, 'webdav-abandon-clear-');
  const store = new WebDavConfiguration();
  store.attachContext({ filesDir } as never);

  // 1. Uncommitted config intent can be abandoned and clears staged record + intent file.
  const id = 'aaaabbbb-0000-4000-8000-000000000010';
  const intentPath = join(filesDir, 'reader-webdav-config-intent-v1.json');
  const config = { url: 'https://backup.invalid', user: 'u', password: 'p', backupPassword: 'bp', directory: '/backup' };
  await writeFile(intentPath, JSON.stringify({
    version: 1, operationId: id, payloadHash: 'a'.repeat(64), phase: 'prepared',
  }), 'utf8');
  await store.abandonConfigIntent(id);
  assert.equal(await readFile(intentPath, 'utf8'), JSON.stringify({ version: 1, cleared: true }));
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

test('N07d WebDavConfiguration preserves .corrupt evidence, catches empty-string preferences, and retires 0-byte intent files', async (t) => {
  resetStrictHarmonyPreferences();
  secrets.clear();
  const filesDir = await withTempDir(t, 'webdav-n07d-test-');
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

  // 2. A historical 0-byte CONFIG_INTENT_FILE carries no intent and is retired in place,
  // not quarantined and not surfaced as WebDavJournalCorruptError.
  const intentPath = join(filesDir, 'reader-webdav-config-intent-v1.json');
  await writeFile(intentPath, '', 'utf8');
  assert.equal(await store.loadConfigIntent(), undefined);
  assert.equal(await readFile(intentPath, 'utf8'), JSON.stringify({ version: 1, cleared: true }));
  assert.ok((await readdir(filesDir)).every((name) => !name.startsWith('reader-webdav-config-intent-v1.json.corrupt.')),
    '0-byte intent must retire in place without producing .corrupt quarantine evidence');
});

test('canReuseSavedWebDavBackupPassword and reuseWebDavSecret normalize trailing slashes, host/scheme case, and default port 443', async () => {
  const { canReuseSavedWebDavBackupPassword, reuseWebDavSecret } = await import(
    '../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts'
  );
  const saved = {
    url: 'https://dav.example.com/root',
    directory: '/Reader/',
    user: 'alice',
    password: 'p1',
    backupPassword: 'bp1',
    allowInsecureTls: false,
  };

  // Trailing slash, uppercase host/scheme, explicit :443, and user whitespace keep reuse eligible.
  assert.equal(
    canReuseSavedWebDavBackupPassword('HTTPS://DAV.Example.COM:443/root/', ' alice ', saved.url, saved.user, true),
    true,
  );
  assert.equal(reuseWebDavSecret('', saved, 'HTTPS://DAV.Example.COM/root/', 'alice', true), 'bp1');

  // Switching server path, port, host, account, missing saved password, or invalid URL blocks reuse.
  assert.equal(canReuseSavedWebDavBackupPassword('https://dav.example.com/other', 'alice', saved.url, saved.user, true), false);
  assert.equal(canReuseSavedWebDavBackupPassword('https://dav.example.com/root', 'bob', saved.url, saved.user, true), false);
  assert.equal(canReuseSavedWebDavBackupPassword('https://dav.example.com/root', 'alice', saved.url, saved.user, false), false);
  assert.equal(canReuseSavedWebDavBackupPassword('http://dav.example.com/root', 'alice', saved.url, saved.user, true), false);
  assert.equal(reuseWebDavSecret('', saved, 'https://other.example.com/root', 'alice', true), '');
});
