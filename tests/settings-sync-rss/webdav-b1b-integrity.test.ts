import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

const coreWireFixture = JSON.parse(
  readFileSync(new URL('./fixtures/webdav-b1b-core-wire.json', import.meta.url), 'utf8'),
) as {
  directoryListPlan: { request: Record<string, unknown> };
  inspectWrongPasswordError: { event: { error: { code: string; message: string; details: { reason: string } } }; name: string };
};

interface B1bRemoteState {
  files: Map<string, Uint8Array>;
  etags: Map<string, string>;
  putPaths: string[];
  getPaths: string[];
  deletePaths: string[];
  omitContentLength?: boolean;
  mixedCaseHeadContentLength?: boolean;
  putStatus?: (pathname: string) => number | undefined;
  deleteStatus?: (pathname: string) => number | undefined;
  getError?: (pathname: string) => Error | undefined;
  getStatus?: (pathname: string) => number | undefined;
  propfindError?: (pathname: string) => Error | undefined;
  onPropfind?: (pathname: string) => void;
  deleteIfMatch?: Array<{ path: string; ifMatch: unknown }>;
  lastModified?: Map<string, string>;
  extraChildren?: (pathname: string) => unknown[];
}

const remote: B1bRemoteState = {
  files: new Map<string, Uint8Array>(),
  etags: new Map<string, string>(),
  putPaths: [],
  getPaths: [],
  deletePaths: [],
};

(globalThis as Record<string, unknown>).__b1bRemote = remote;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.data.preferences': STRICT_HARMONY_PREFERENCES_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.file.picker': 'export default {};',
    '@ohos.file.statvfs': 'export default {};',
    '@ohos.security.cryptoFramework': 'export default {};',
    '@ohos.zlib': 'export default {};',
    '../../../app/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.live; } }',
    '../../../platform/backup/LocalRecoveryFile': `
      import { createHash } from 'node:crypto';
      import { mkdir, readFile, writeFile } from 'node:fs/promises';
      import { join } from 'node:path';
      export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
      export class LocalRecoveryFileError extends Error {
        constructor(reason, authTagFailed = false) {
          super(reason);
          this.name = 'LocalRecoveryFileError';
          this.reason = reason;
          this.authTagFailed = authTagFailed;
        }
      }
      export function recoveryUtf8(text) { return new TextEncoder().encode(text); }
      export function recoveryText(bytes) { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      export async function recoveryReserve() {}
      export async function recoveryDigest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
      export async function recoveryHashFile(path) {
        return createHash('sha256').update(await readFile(path)).digest('hex');
      }
      export async function recoveryOutput(path, output) {
        const parts = [];
        await output(async (chunk) => { parts.push(Uint8Array.from(chunk)); });
        await writeFile(path, Buffer.concat(parts));
      }
      export async function recoveryWithFile(path, _mode, action) {
        const bytes = await readFile(path);
        return await action({ fd: { bytes, offset: 0 } });
      }
      export async function recoveryRead(fd, length) {
        const slice = fd.bytes.subarray(fd.offset, fd.offset + length);
        fd.offset += slice.length;
        return Uint8Array.from(slice);
      }
      export async function recoveryVisitFile(path, emit) {
        const bytes = Uint8Array.from(await readFile(path));
        await emit(bytes);
        return createHash('sha256').update(bytes).digest('hex');
      }
      export async function compressToZip(srcPath, destPath) {
        const raw = await readFile(srcPath);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(raw.length, 0);
        await writeFile(destPath, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), len, raw]));
      }
      export async function zipOriginalSize(zipPath) {
        const buf = await readFile(zipPath);
        if (buf.length < 8 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
          throw new Error('INVALID_ZIP');
        }
        return buf.readUInt32BE(4);
      }
      export async function decompressFromZip(zipPath, targetDir) {
        const buf = await readFile(zipPath);
        if (buf.length < 8 || buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
          throw new Error('INVALID_ZIP');
        }
        const size = buf.readUInt32BE(4);
        const body = buf.subarray(8);
        if (body.length !== size) throw new Error('CORRUPT_ZIP');
        await mkdir(targetDir, { recursive: true });
        await writeFile(join(targetDir, 'meta.json'), body);
      }
      export async function sealRecoveryFile(path, passphrase, contents) {
        const parts = [];
        await contents(async (chunk) => { parts.push(Uint8Array.from(chunk)); });
        const envelope = JSON.stringify({ nonce: crypto.randomUUID(), passphrase, body: Buffer.concat(parts).toString('base64') });
        await writeFile(path, envelope, 'utf8');
      }
      export async function openRecoveryFile(encPath, plainPath, passphrase) {
        const envelope = JSON.parse(await readFile(encPath, 'utf8'));
        if (envelope.passphrase !== passphrase) throw new LocalRecoveryFileError('rejected', true);
        await writeFile(plainPath, Buffer.from(envelope.body, 'base64'));
      }
    `,
    '../../../platform/network/HttpExecuteHost': `
      export class HttpExecuteHost {
        static instance = {
          async executeWebDav(_baseUrl, descriptor, _limit, _cancelled, _tls, binaryBody) {
            const state = globalThis.__b1bRemote;
            const method = descriptor.method;
            const pathname = new URL(descriptor.url).pathname;
            if (method === 'PROPFIND') {
              const err = state.propfindError?.(pathname);
              if (err) throw err;
              state.onPropfind?.(pathname);
              const extra = state.extraChildren?.(pathname) ?? [];
              const children = [
                ...[...state.files.keys()]
                  .filter((k) => k.startsWith(pathname) && !k.slice(pathname.length).includes('/'))
                  .map((href) => {
                    const lastModified = state.lastModified?.get(href);
                    const row = state.omitContentLength
                      ? { href }
                      : { href, contentLength: state.files.get(href)?.length };
                    return lastModified !== undefined ? { ...row, lastModified } : row;
                  }),
                ...extra,
              ];
              return {
                status: 207,
                bytes: new TextEncoder().encode(JSON.stringify(children)),
                headers: {},
                finalUrl: descriptor.url,
              };
            }
            if (method === 'HEAD') {
              const existing = state.files.get(pathname);
              if (existing === undefined) {
                return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const headers = state.omitContentLength
                ? {}
                : state.mixedCaseHeadContentLength
                  ? { 'Content-length': String(existing.length) }
                  : { 'content-length': String(existing.length) };
              return { status: 200, bytes: new Uint8Array(0), headers, finalUrl: descriptor.url };
            }
            if (method === 'MKCOL') {
              return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
            }
            if (method === 'GET') {
              state.getPaths.push(pathname);
              const err = state.getError?.(pathname);
              if (err) throw err;
              const override = state.getStatus?.(pathname);
              if (override !== undefined) {
                return { status: override, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const existing = state.files.get(pathname);
              if (existing === undefined) {
                return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const etag = state.etags.get(pathname);
              return { status: 200, bytes: existing, headers: etag ? { ETag: etag } : {}, finalUrl: descriptor.url };
            }
            if (method === 'PUT') {
              state.putPaths.push(pathname);
              const override = state.putStatus?.(pathname);
              if (override !== undefined) {
                return { status: override, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const data = Uint8Array.from(binaryBody ?? []);
              state.files.set(pathname, data);
              state.etags.set(pathname, '"etag-' + state.putPaths.length + '"');
              return { status: 201, bytes: new Uint8Array(0), headers: { ETag: state.etags.get(pathname) }, finalUrl: descriptor.url };
            }
            if (method === 'DELETE') {
              state.deletePaths.push(pathname);
              state.deleteIfMatch?.push({ path: pathname, ifMatch: descriptor.headers?.['If-Match'] });
              const override = state.deleteStatus?.(pathname);
              if (override !== undefined) {
                return { status: override, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const expected = descriptor.headers?.['If-Match'];
              if (expected && state.etags.get(pathname) !== expected) {
                return { status: 412, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              state.files.delete(pathname);
              state.etags.delete(pathname);
              return { status: 204, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
            }
            return { status: 500, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
          },
        };
      }
    `,
  },
});

const { SyncLibraryBackupCoordinator } = await import(
  '../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts'
);
const { WebDavLibraryBackup } = await import(
  '../../entry/src/main/ets/features/sync/application/WebDavLibraryBackup.ts'
);
const { WebDavLibraryPanelController } = await import(
  '../../entry/src/main/ets/features/sync/presentation/WebDavLibraryPanelController.ts'
);
const {
  readWebDavAutoBackupState,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
} = await import('../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPreferences.ts');
const { syncFailureMessage, WEBDAV_TLS_HANDSHAKE_FAILED } = await import(
  '../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts'
);
hooks.deregister();

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function resetRemote(): void {
  remote.files.clear();
  remote.etags.clear();
  remote.putPaths.length = 0;
  remote.getPaths.length = 0;
  remote.deletePaths.length = 0;
  remote.omitContentLength = false;
  remote.mixedCaseHeadContentLength = false;
  remote.putStatus = undefined;
  remote.deleteStatus = undefined;
  remote.getError = undefined;
  remote.getStatus = undefined;
  remote.propfindError = undefined;
}

function encodeSyntheticZip(doc: Record<string, unknown>): Uint8Array {
  const raw = Buffer.from(JSON.stringify(doc), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(raw.length, 0);
  return Uint8Array.from(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), len, raw]));
}

function defaultCredState() {
  return {
    config: {
      url: 'https://dav.invalid',
      directory: '/ReaderBackup',
      user: 'reader',
      password: 'pw',
      backupPassword: 'secret-passphrase',
      allowInsecureTls: false,
    },
    saveOperationId: '11111111-1111-4111-8111-111111111111',
    savePayloadHash: 'a'.repeat(64),
  };
}

function makeOwner(
  filesDir: string,
  libraryId: string,
  writerInstanceId: string,
  options?: {
    localOriginals?: Array<{ bookId: string; original: { sha256: string; byteLength: number; sourceFormat: string } | null }>;
    inspectError?: Error;
  },
) {
  const appContext = { filesDir } as never;
  return {
    live: true,
    appContext,
    getUIAbilityContext: () => ({ filesDir, getApplicationContext: () => appContext }),
    readLibraryBackupIdentity: async () => ({ libraryId, writerInstanceId }),
    request: async (cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'sync.webdav.directory.list.plan') {
        const baseUrl = String(args['baseUrl'] ?? 'https://dav.invalid');
        const dir = String(args['directory'] ?? '');
        return {
          data: {
            ...coreWireFixture.directoryListPlan,
            request: {
              ...coreWireFixture.directoryListPlan.request,
              url: `${baseUrl}${dir === '/' ? '' : dir}/`,
            },
          },
        };
      }
      if (cmd === 'sync.webdav.multistatus.parse') {
        const resp = args['response'] as { body: string };
        return { data: { resources: JSON.parse(resp.body) } };
      }
      if (cmd === 'library.package.inspect') {
        if (options?.inspectError) throw options.inspectError;
        return { data: { localOriginals: options?.localOriginals ?? [] } };
      }
      throw new Error(`Unexpected RPC: ${cmd}`);
    },
  };
}

function makeCredentials(state = defaultCredState()) {
  return {
    async requireConfigSettled() {},
    async loadSerializedState() { return state; },
    async reconcileConfigIntent() { return undefined; },
  };
}

test('S03: shared directory retention protects library A, other writers, manual and legacy backups, and surfaces delete failures without republishing', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s03-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const owner = makeOwner(filesDir, 'lib-b', 'writer-b-1');
  await setWebDavAutoBackupFrequency(owner.appContext, 'onBackground');
  await setWebDavIncludeOriginals(owner.appContext, false);

  const seed = (fileName: string, doc: Record<string, unknown>, etag: string) => {
    const key = `/ReaderBackup/backups/${fileName}`;
    remote.files.set(key, encodeSyntheticZip({
      format: 'reader.webdav.meta',
      version: 4,
      packageSha256: 'c'.repeat(64),
      includeOriginals: false,
      originalArchives: [],
      content: 'pkg',
      ...doc,
    }));
    remote.etags.set(key, etag);
  };

  // Oldest archive belongs to library A; next 10 belong to library B (auto); plus 1 other writer, 1 manual, 1 legacy.
  const libAName = 'reader-backup-2026-12-01_00-00-01Z.zip';
  const otherWriterName = 'reader-backup-2026-12-01_00-00-02Z.zip';
  const manualName = 'reader-backup-2026-12-01_00-00-03Z.zip';
  const legacyName = 'reader-backup-2026-12-01_00-00-04Z.zip';
  seed(libAName, { libraryId: 'lib-a', writerInstanceId: 'writer-a-1', backupKind: 'auto' }, '"a-1"');
  seed(otherWriterName, { libraryId: 'lib-b', writerInstanceId: 'writer-b-2', backupKind: 'auto' }, '"b-w2"');
  seed(manualName, { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'manual' }, '"b-man"');
  seed(legacyName, { libraryId: 'lib-b', writerInstanceId: 'writer-b-1' }, '"b-leg"');
  for (let i = 1; i <= 10; i += 1) {
    const name = `reader-backup-2026-12-02_00-${String(i).padStart(2, '0')}-00Z.zip`;
    seed(name, { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'auto' }, `"b-${i}"`);
  }

  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const recovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-b',
      packageSha256: sha256(Buffer.from('pkg-b-11')),
      businessSha256: sha256(Buffer.from('biz-b-11')),
      content: 'pkg-b-11',
      books: [],
    }),
  };

  // First auto backup adds B11: only B1 (oldest owned auto backup) should be deleted.
  const run1 = await coordinator.runAutoLibraryBackup('background', recovery as never, () => true);
  assert.equal(run1, 'exported');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${libAName}`), 'library A sole backup must be preserved');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${otherWriterName}`), 'other writer backup must be preserved');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${manualName}`), 'manual backup must be preserved');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${legacyName}`), 'unattributed legacy backup must be preserved');
  assert.deepEqual(remote.deletePaths, ['/ReaderBackup/backups/reader-backup-2026-12-02_00-01-00Z.zip']);

  // Second run triggers a delete failure (HTTP 500): must NOT republish and must persist cleanup failure separately.
  remote.putPaths.length = 0;
  remote.deletePaths.length = 0;
  remote.deleteStatus = () => 500;
  await setWebDavAutoBackupFrequency(owner.appContext, 'daily');
  const s03Prefs = (await import('../helpers/strict-harmony-preferences-stub.ts')).persistedPreferenceMap(
    filesDir, 'reader_webdav_auto_backup_v1',
  );
  s03Prefs.set('last_attempt_at', Date.now() - 2 * 24 * 3600 * 1000);
  s03Prefs.set('last_success_at', Date.now() - 2 * 24 * 3600 * 1000);
  // Adding B12 makes 11 owned auto backups (B2..B12), so exactly 1 prune target (B2) fails deletion.
  const recovery2 = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-b',
      packageSha256: sha256(Buffer.from('pkg-b-12')),
      businessSha256: sha256(Buffer.from('biz-b-12')),
      content: 'pkg-b-12',
      books: [],
    }),
  };
  const run2 = await coordinator.runAutoLibraryBackup('foreground', recovery2 as never, () => true);
  assert.equal(run2, 'exported');
  assert.equal(remote.putPaths.filter((p) => p.includes('/backups/')).length, 1, 'cleanup failure must not cause duplicate publish');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${libAName}`), 'library A must still exist after cleanup error');
  const cfg = await coordinator.libraryBackupConfiguration();
  assert.equal((cfg as { cleanupFailedCount?: number }).cleanupFailedCount, 1, 'cleanup failure must be surfaced separately');

  // Manual removeLibraryArchive must also refuse deleting library A's archive from library B.
  remote.deletePaths.length = 0;
  remote.deleteStatus = undefined;
  const refused = await coordinator.removeLibraryArchive(
    { fileName: libAName, canDelete: true, providerIdentity: defaultCredState().saveOperationId },
    () => true,
  );
  assert.equal(refused.state, 'conflict');
  assert.equal(remote.deletePaths.length, 0);
  assert.ok(remote.files.has(`/ReaderBackup/backups/${libAName}`));
});

test('S03b (R6-41/B): pruneArchives and removeLibraryArchive refuse missing/weak ETags and preserve concurrent replacements on 412', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s03b-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    remote.onPropfind = undefined;
    remote.deleteIfMatch = undefined;
    await rm(filesDir, { recursive: true, force: true });
  });

  const owner = makeOwner(filesDir, 'lib-b', 'writer-b-1');
  await setWebDavAutoBackupFrequency(owner.appContext, 'onBackground');
  await setWebDavIncludeOriginals(owner.appContext, false);
  const seed = (fileName: string, doc: Record<string, unknown>, etag?: string) => {
    const key = `/ReaderBackup/backups/${fileName}`;
    const bytes = encodeSyntheticZip({
      format: 'reader.webdav.meta',
      version: 4,
      packageSha256: 'c'.repeat(64),
      includeOriginals: false,
      originalArchives: [],
      content: 'pkg',
      ...doc,
    });
    remote.files.set(key, bytes);
    if (etag !== undefined) remote.etags.set(key, etag);
    else remote.etags.delete(key);
    return bytes;
  };

  // Seed 10 owned auto backups: #1 missing ETag, #2 weak ETag, #3..#10 strong ETags.
  const b1Name = 'reader-backup-2026-12-02_00-01-00Z.zip';
  const b2Name = 'reader-backup-2026-12-02_00-02-00Z.zip';
  const b3Name = 'reader-backup-2026-12-02_00-03-00Z.zip';
  seed(b1Name, { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'auto' });
  seed(b2Name, { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'auto' }, 'W/"weak-b2"');
  for (let i = 3; i <= 10; i += 1) {
    seed(`reader-backup-2026-12-02_00-${String(i).padStart(2, '0')}-00Z.zip`,
      { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'auto' }, `"b-${i}"`);
  }

  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const capture = (label: string) => ({
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-b',
      packageSha256: sha256(Buffer.from(label)),
      businessSha256: sha256(Buffer.from(`biz-${label}`)),
      content: label,
      books: [],
    }),
  });

  // Auto prune #1: B11 enters -> oldest owned target is B1 (missing ETag): must refuse DELETE and keep B1..B10 intact.
  const runMissing = await coordinator.runAutoLibraryBackup('background', capture('pkg-11') as never, () => true);
  assert.equal(runMissing, 'exported');
  assert.equal(remote.deletePaths.length, 0);
  assert.ok(remote.files.has(`/ReaderBackup/backups/${b1Name}`), 'missing ETag archive must be preserved');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${b2Name}`), 'weak ETag archive must be preserved');
  assert.ok(remote.files.has(`/ReaderBackup/backups/${b3Name}`), 'newer owned archive must not be deleted');
  assert.equal(((await coordinator.libraryBackupConfiguration()) as { cleanupFailedCount?: number }).cleanupFailedCount, 1);

  // Manual removeLibraryArchive on B1 (missing ETag) and B2 (weak ETag): refuse with conflict and 0 DELETE.
  const manualMissing = await coordinator.removeLibraryArchive(
    { fileName: b1Name, canDelete: true, providerIdentity: defaultCredState().saveOperationId },
    () => true,
  );
  const manualWeak = await coordinator.removeLibraryArchive(
    { fileName: b2Name, canDelete: true, providerIdentity: defaultCredState().saveOperationId },
    () => true,
  );
  assert.equal(manualMissing.state, 'conflict');
  assert.equal(manualWeak.state, 'conflict');
  assert.equal(remote.deletePaths.length, 0);

  // Swap B3 during the PROPFIND inside deleteBackupArchive (after readArchiveMeta verified owner + strong ETag):
  // Manual delete must send original ETag, return conflict, skip second GET, and preserve replacement bytes.
  const b3Key = `/ReaderBackup/backups/${b3Name}`;
  const replacementB3 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9]);
  let swappedManual = false;
  remote.deleteIfMatch = [];
  remote.getPaths.length = 0;
  remote.onPropfind = (pathname: string) => {
    if (pathname === '/ReaderBackup/backups/' && !swappedManual) {
      swappedManual = true;
      remote.files.set(b3Key, replacementB3);
      remote.etags.set(b3Key, '"b3-replaced"');
    }
  };
  const manualConflict = await coordinator.removeLibraryArchive(
    { fileName: b3Name, canDelete: true, providerIdentity: defaultCredState().saveOperationId },
    () => true,
  );
  assert.equal(swappedManual, true, 'manual PROPFIND replacement must fire');
  assert.equal(manualConflict.state, 'conflict');
  assert.equal(remote.getPaths.filter((p) => p === b3Key).length, 1, 'must not re-GET after readArchiveMeta');
  assert.deepEqual(remote.deleteIfMatch, [{ path: b3Key, ifMatch: '"b-3"' }]);
  assert.deepEqual(remote.files.get(b3Key), replacementB3);

  // Auto prune concurrent swap on B3: reset directory to strictly 10 owned strong archives (B3..B12).
  remote.files.clear();
  remote.etags.clear();
  seed(b3Name, { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'auto' }, '"b3-auto-owner"');
  for (let i = 4; i <= 12; i += 1) {
    seed(`reader-backup-2026-12-02_00-${String(i).padStart(2, '0')}-00Z.zip`,
      { libraryId: 'lib-b', writerInstanceId: 'writer-b-1', backupKind: 'auto' }, `"b-${i}"`);
  }
  const autoReplacementB3 = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 7, 6, 5]);
  remote.deletePaths.length = 0;
  remote.deleteIfMatch = [];
  remote.getPaths.length = 0;
  let swappedAuto = false;
  remote.onPropfind = (pathname: string) => {
    if (pathname === '/ReaderBackup/backups/' && !swappedAuto && remote.getPaths.includes(b3Key)) {
      swappedAuto = true;
      remote.files.set(b3Key, autoReplacementB3);
      remote.etags.set(b3Key, '"b3-auto-replaced"');
    }
  };
  await setWebDavAutoBackupFrequency(owner.appContext, 'daily');
  const prefs = (await import('../helpers/strict-harmony-preferences-stub.ts')).persistedPreferenceMap(
    filesDir, 'reader_webdav_auto_backup_v1',
  );
  prefs.set('last_attempt_at', Date.now() - 2 * 24 * 3600 * 1000);
  prefs.set('last_success_at', Date.now() - 2 * 24 * 3600 * 1000);
  const runConflict = await coordinator.runAutoLibraryBackup('foreground', capture('pkg-13') as never, () => true);
  assert.equal(runConflict, 'exported');
  assert.equal(swappedAuto, true, 'auto-prune PROPFIND replacement must fire');
  assert.equal(remote.getPaths.filter((p) => p === b3Key).length, 1, 'auto-prune must not re-GET after probe');
  assert.deepEqual(remote.deleteIfMatch, [{ path: b3Key, ifMatch: '"b3-auto-owner"' }]);
  assert.deepEqual(remote.files.get(b3Key), autoReplacementB3);
  assert.equal(((await coordinator.libraryBackupConfiguration()) as { cleanupFailedCount?: number }).cleanupFailedCount, 1);
});

test('S04: missing or unreadable remote recovery point forces re-upload and only refreshes lastSuccessAt after confirmation', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s04-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const owner = makeOwner(filesDir, 'lib-s04', 'writer-s04');
  await setWebDavAutoBackupFrequency(owner.appContext, 'daily');
  await setWebDavIncludeOriginals(owner.appContext, false);
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const biz = sha256(Buffer.from('biz-same'));
  let seq = 0;
  const recovery = {
    captureForWebDav: async () => {
      seq += 1;
      return {
        kind: 'captured',
        libraryId: 'lib-s04',
        packageSha256: sha256(Buffer.from(`pkg-${seq}`)),
        businessSha256: biz,
        content: `content-${seq}`,
        books: [],
      };
    },
  };

  // Run 1 publishes backup #1.
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'exported');
  assert.equal(remote.putPaths.length, 1);
  const firstArchive = remote.putPaths[0];
  const firstSuccessAt = (await readWebDavAutoBackupState(owner.appContext)).lastSuccessAt;
  assert.ok(firstSuccessAt > 0);

  // Backdate lastAttemptAt/lastSuccessAt so daily schedule runs again.
  const prefs = (await import('../helpers/strict-harmony-preferences-stub.ts')).persistedPreferenceMap(
    filesDir, 'reader_webdav_auto_backup_v1',
  );
  prefs.set('last_attempt_at', firstSuccessAt - 2 * 24 * 3600 * 1000);
  prefs.set('last_success_at', firstSuccessAt - 2 * 24 * 3600 * 1000);

  // Run 2 with remote present returns unchanged with 0 PUTs.
  remote.putPaths.length = 0;
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'unchanged');
  assert.equal(remote.putPaths.length, 0);

  // Delete the remote recovery point!
  remote.files.delete(firstArchive);
  const afterPresentSuccessAt = (await readWebDavAutoBackupState(owner.appContext)).lastSuccessAt;
  prefs.set('last_attempt_at', afterPresentSuccessAt - 2 * 24 * 3600 * 1000);
  prefs.set('last_success_at', afterPresentSuccessAt - 2 * 24 * 3600 * 1000);

  // Run 3 with remote missing MUST force re-upload and NOT skip as unchanged!
  remote.putPaths.length = 0;
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'exported');
  assert.equal(remote.putPaths.length, 1, 'missing remote archive must trigger re-upload');

  // Run 4 with remote GET returning HTTP 500 must fail and NOT advance lastSuccessAt!
  const beforeFailSuccess = (await readWebDavAutoBackupState(owner.appContext)).lastSuccessAt;
  prefs.set('last_attempt_at', beforeFailSuccess - 2 * 24 * 3600 * 1000);
  prefs.set('last_success_at', beforeFailSuccess - 2 * 24 * 3600 * 1000);
  remote.getStatus = () => 500;
  remote.putPaths.length = 0;
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'failed');
  assert.equal(remote.putPaths.length, 0);
  assert.equal((await readWebDavAutoBackupState(owner.appContext)).lastSuccessAt,
    beforeFailSuccess - 2 * 24 * 3600 * 1000, 'failed remote probe must not refresh lastSuccessAt');
});

test('S05: initial preference read failure surfaces unverified backup scope and blocks submit with zero original uploads', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s05-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const owner = makeOwner(filesDir, 'lib-s05', 'writer-s05');
  await setWebDavIncludeOriginals(owner.appContext, true);

  // Simulate preference read failure on initial panel load.
  (globalThis as Record<string, unknown>).__strictPrefsTest = {
    storeOverride: () => ({
      async has() { throw new Error('PREF_INIT_READ_ERROR'); },
      async get() { throw new Error('PREF_INIT_READ_ERROR'); },
      async put() { throw new Error('PREF_INIT_READ_ERROR'); },
      async delete() { throw new Error('PREF_INIT_READ_ERROR'); },
      async flush() { throw new Error('PREF_INIT_READ_ERROR'); },
    }),
  };

  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const config = await coordinator.libraryBackupConfiguration();
  assert.equal((config as { preferencesReadError?: boolean }).preferencesReadError, true,
    'initial preference read failure must not silently fall back to valid includeOriginals=false');

  const notices: string[] = [];
  let backupCalls = 0;
  const controller = new WebDavLibraryPanelController({
    gateway: {
      library: {
        libraryBackupConfiguration: async () => config,
        setLibraryIncludeOriginals: async () => { throw new Error('should not be called'); },
        setLibraryAutoBackupFrequency: async () => { throw new Error('should not be called'); },
        backupLibrary: async () => {
          backupCalls += 1;
          return { state: 'exported' };
        },
        sweepLibraryPayloads: async () => 'done',
        cancelLibraryPreview: () => {},
      },
    } as never,
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (m: string) => notices.push(m),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => {},
  });
  controller.mounted = true;
  await controller.load(controller.opening);
  assert.equal((controller as { preferencesReadError?: boolean }).preferencesReadError, true);

  await controller.run('export');
  assert.equal(backupCalls, 0, 'export must be blocked when backup scope cannot be verified');
  assert.ok(notices.some((m) => m.includes('无法核对备份范围')), `expected unverified scope notice, got ${JSON.stringify(notices)}`);

  notices.length = 0;
  await controller.setAutoBackup(false);
  assert.ok(notices.some((m) => m.includes('无法核对备份范围')));

  // Recovery: once preference read succeeds, true persisted includeOriginals is shown and export can run.
  delete (globalThis as Record<string, unknown>).__strictPrefsTest;
  const recoveredConfig = await coordinator.libraryBackupConfiguration();
  assert.equal(recoveredConfig.includeOriginals, true);
  assert.equal(Boolean((recoveredConfig as { preferencesReadError?: boolean }).preferencesReadError), false);
});

test('S06: 9 distinct 60 MiB originals are rejected before upload and before restore download with total-size message', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s06-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const sixtyMiB = 60 * 1024 * 1024;
  const nineBooks = Array.from({ length: 9 }, (_, i) => ({
    bookId: `local:${String(i).repeat(64)}`,
    original: { sha256: String(i).repeat(64), byteLength: sixtyMiB, sourceFormat: 'epub' },
  }));

  const owner = makeOwner(filesDir, 'lib-s06', 'writer-s06', { localOriginals: nineBooks });
  await setWebDavIncludeOriginals(owner.appContext, true);
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);

  const recovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06',
      packageSha256: sha256(Buffer.from('pkg-s06')),
      businessSha256: sha256(Buffer.from('biz-s06')),
      content: 'small-meta-content',
      books: nineBooks.map((b) => ({
        sha256: b.original.sha256,
        byteLength: b.original.byteLength,
        sourceFormat: b.original.sourceFormat,
        path: join(filesDir, 'missing-never-uploaded.epub'),
      })),
    }),
    clearPreview: () => {},
  };

  const uploadOutcome = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(uploadOutcome.state, 'tooLarge');
  assert.equal((uploadOutcome as { tooLargeScope?: string }).tooLargeScope, 'total');
  assert.equal(remote.putPaths.length, 0, 'preflight must block upload before any PUT');

  // Seed a v4 remote backup referencing the same 9 distinct 60 MiB originals and verify restore preflight blocks before GETting books.
  const metaName = 'reader-backup-2026-12-10_12-00-00Z.zip';
  remote.files.set(`/ReaderBackup/backups/${metaName}`, encodeSyntheticZip({
    format: 'reader.webdav.meta',
    version: 4,
    libraryId: 'lib-s06',
    writerInstanceId: 'writer-s06',
    createdAt: Date.parse('2026-12-10T12:00:00Z'),
    packageSha256: 'd'.repeat(64),
    includeOriginals: true,
    originalArchives: nineBooks.map((b) => ({ bookSha256: b.original.sha256, encryptedSha256: 'e'.repeat(64) })),
    content: 'small-meta-content',
  }));
  remote.getPaths.length = 0;
  const previewOutcome = await coordinator.previewLibraryBackup(recovery as never, () => true);
  assert.equal(previewOutcome.state, 'tooLarge');
  assert.equal((previewOutcome as { tooLargeScope?: string }).tooLargeScope, 'total');
  assert.equal(remote.getPaths.filter((p) => p.includes('/books/')).length, 0, 'restore preflight must block before downloading books');

  // Panel controller must show 512 MiB total limit message, NOT 1 MB metadata message.
  const notices: string[] = [];
  const controller = new WebDavLibraryPanelController({
    gateway: {
      library: {
        libraryBackupConfiguration: async () => ({
          url: 'https://dav.invalid', user: 'u', directory: '/ReaderBackup', allowInsecureTls: false,
          autoBackupFrequency: 'off', includeOriginals: true, configured: true, providerIdentity: 'p1',
        }),
        backupLibrary: async () => uploadOutcome,
        sweepLibraryPayloads: async () => 'done',
        cancelLibraryPreview: () => {},
      },
    } as never,
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (m: string) => notices.push(m),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => {},
  });
  controller.mounted = true;
  await controller.load(controller.opening);
  await controller.run('export');
  assert.ok(notices.some((m) => m.includes('512 MiB')), `expected 512 MiB message, got ${JSON.stringify(notices)}`);
  assert.ok(notices.every((m) => !m.includes('1 MB')), `must not mislead with 1 MB message, got ${JSON.stringify(notices)}`);

  // Distinct-digest accounting: 8 distinct 60 MiB (480 MiB) and 9 refs to the same 60 MiB sha256 both stay under 512 MiB.
  const { computeWebDavBackupTotalBytes, WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES } = await import(
    '../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts'
  );
  const eightTotal = computeWebDavBackupTotalBytes(
    1024,
    nineBooks.slice(0, 8).map((b) => ({ sha256: b.original.sha256, byteLength: b.original.byteLength })),
  );
  assert.ok(eightTotal <= 512 * 1024 * 1024);
  const duplicateTotal = computeWebDavBackupTotalBytes(
    1024,
    Array.from({ length: 9 }, () => ({ sha256: '1'.repeat(64), byteLength: sixtyMiB })),
  );
  assert.equal(duplicateTotal, 1024 + sixtyMiB);

  // Near-512 MiB framing overhead check: content + book summing to 512 MiB - 10 bytes still exceeds total limit with framing.
  const exactNearLimit = await coordinator.backupLibrary({
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06',
      packageSha256: sha256(Buffer.from('pkg-near')),
      businessSha256: sha256(Buffer.from('biz-near')),
      content: 'x'.repeat(1024),
      books: [{
        sha256: 'f'.repeat(64),
        byteLength: 512 * 1024 * 1024 - 1024 - WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES + 1,
        sourceFormat: 'epub',
        path: join(filesDir, 'never.epub'),
      }],
    }),
  } as never, true, () => true);
  assert.equal(exactNearLimit.state, 'tooLarge');
  assert.equal(exactNearLimit.tooLargeScope, 'total');

  // Pre-fix oversized auto backup matching local business digest must NOT return unchanged.
  await setWebDavAutoBackupFrequency(owner.appContext, 'daily');
  const originalDigests = nineBooks.map((b) => b.original.sha256).sort();
  const biz = sha256(Buffer.from('biz-s06'));
  const digest = sha256(Buffer.from(JSON.stringify([biz, true, originalDigests])));
  const s06Prefs = (await import('../helpers/strict-harmony-preferences-stub.ts')).persistedPreferenceMap(
    filesDir, 'reader_webdav_auto_backup_v1',
  );
  s06Prefs.set('last_business_digest', digest);
  s06Prefs.set('last_provider_identity', defaultCredState().saveOperationId);
  s06Prefs.set('last_include_originals', true);
  s06Prefs.set('last_attempt_at', 0);
  s06Prefs.set('last_success_at', 0);
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'failed');
  assert.equal(s06Prefs.get('last_success_at'), 0);

  // Oversized metadata zip (> 1 MB) must keep tooLargeScope === 'meta'.
  const bigMeta = await coordinator.backupLibrary({
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06',
      packageSha256: sha256(Buffer.from('pkg-big-meta')),
      content: 'm'.repeat(1024 * 1024 + 128),
      books: [],
    }),
  } as never, false, () => true);
  assert.equal(bigMeta.state, 'tooLarge');
  assert.equal(bigMeta.tooLargeScope, 'meta');
});

test('S07: equal-length chunk tampering distinguishes metadata/length reuse from content verification and rejects corrupt download', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s07-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const bookPath = join(filesDir, 'big.epub');
  const bookBytes = new Uint8Array(1100 * 1024);
  for (let i = 0; i < bookBytes.length; i += 1) bookBytes[i] = i % 247;
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);

  const owner = makeOwner(filesDir, 'lib-s07', 'writer-s07', {
    localOriginals: [{ bookId: `local:${bookSha}`, original: { sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub' } }],
  });
  await setWebDavIncludeOriginals(owner.appContext, true);
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const recovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s07',
      packageSha256: sha256(Buffer.from('pkg-s07')),
      content: 'meta-s07',
      books: [{ sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub', path: bookPath }],
    }),
  };

  // Backup 1 uploads fresh chunks and readback-verifies them.
  const first = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(first.state, 'exported');
  assert.equal((first as { originalVerification?: string }).originalVerification, 'contentVerified');
  assert.equal((first as { reusedOriginals?: number }).reusedOriginals ?? 0, 0);

  // Tamper 1 byte in part-000.bin keeping EXACT same byte length!
  const part0Key = [...remote.files.keys()].find((k) => k.endsWith('/part-000.bin'));
  assert.ok(part0Key);
  const tampered = Uint8Array.from(remote.files.get(part0Key)!);
  tampered[0] ^= 0xff;
  remote.files.set(part0Key, tampered);

  // Backup 2 keeps dedup bandwidth (0 GETs on /part-*.bin), MUST report metadataReused (never silently contentVerified).
  remote.getPaths.length = 0;
  remote.putPaths.length = 0;
  const second = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(second.state, 'exported');
  assert.ok(!remote.getPaths.some((p) => p.includes('/part-')), 'dedup must preserve zero chunk GETs');
  assert.equal((second as { originalVerification?: string }).originalVerification, 'metadataReused');
  assert.equal((second as { reusedOriginals?: number }).reusedOriginals, 1);

  const notices: string[] = [];
  const controller = new WebDavLibraryPanelController({
    gateway: {
      library: {
        libraryBackupConfiguration: async () => ({
          url: 'https://dav.invalid', user: 'u', directory: '/ReaderBackup', allowInsecureTls: false,
          autoBackupFrequency: 'off', includeOriginals: true, configured: true, providerIdentity: 'p1',
        }),
        backupLibrary: async () => second,
        sweepLibraryPayloads: async () => 'done',
        cancelLibraryPreview: () => {},
      },
    } as never,
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (m: string) => notices.push(m),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => {},
  });
  controller.mounted = true;
  await controller.load(controller.opening);
  await controller.run('export');
  assert.ok(notices.some((m) => m.includes('元数据/长度复用')), `expected reuse notice, got ${JSON.stringify(notices)}`);
  assert.ok(notices.every((m) => !m.includes('完成校验')), `must not claim full verification, got ${JSON.stringify(notices)}`);

  // Restore download MUST catch the equal-length tampered chunk as corrupt.
  const versionMatch = /\/versions\/([a-f0-9]{64})\/part-000\.bin$/.exec(part0Key);
  assert.ok(versionMatch);
  const client = new WebDavLibraryBackup(owner as never, { url: 'https://dav.invalid', directory: '/ReaderBackup' },
    undefined, async () => {});
  await assert.rejects(
    () => client.downloadBookArchive(bookSha, join(filesDir, 'out.epub'), bookBytes.length, 'secret-passphrase', filesDir, versionMatch[1]),
    { reason: 'corrupt' },
  );

  // When server omits content-length in both PROPFIND and HEAD, reuse must NOT happen blindly.
  remote.omitContentLength = true;
  remote.putPaths.length = 0;
  const third = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(third.state, 'exported');
  assert.ok(remote.putPaths.some((p) => p.includes(`/books/${bookSha}/`)),
    'missing content-length must not silently reuse remote chunk');

  // Auto-backup must persist lastOriginalVerification = 'metadataReused' when reusing via mixed-case HEAD header.
  remote.omitContentLength = false;
  remote.mixedCaseHeadContentLength = true;
  await setWebDavAutoBackupFrequency(owner.appContext, 'onBackground');
  const s07Prefs = (await import('../helpers/strict-harmony-preferences-stub.ts')).persistedPreferenceMap(
    filesDir, 'reader_webdav_auto_backup_v1',
  );
  s07Prefs.set('last_attempt_at', 0);
  s07Prefs.set('last_success_at', 0);
  const autoReuse = await coordinator.runAutoLibraryBackup('background', {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s07',
      packageSha256: sha256(Buffer.from('pkg-s07-auto-reuse')),
      content: 'meta-s07-auto-reuse',
      books: [{ sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub', path: bookPath }],
    }),
  } as never, () => true);
  assert.equal(autoReuse, 'exported');
  const s07Cfg = await coordinator.libraryBackupConfiguration();
  assert.equal(s07Cfg.lastOriginalVerification, 'metadataReused');
});

test('S08: mixed readable/missing/unreadable local originals report partial completion with missing list', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-s08-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const okPath = join(filesDir, 'ok.epub');
  const okBytes = Buffer.from('valid-original-book');
  await writeFile(okPath, okBytes);
  const okSha = sha256(okBytes);
  const missingSha = 'b'.repeat(64);
  const unreadableSha = 'c'.repeat(64);

  const owner = makeOwner(filesDir, 'lib-s08', 'writer-s08', {
    localOriginals: [
      { bookId: `local:${okSha}`, original: { sha256: okSha, byteLength: okBytes.length, sourceFormat: 'epub' } },
      { bookId: `local:${missingSha}`, original: { sha256: missingSha, byteLength: 100, sourceFormat: 'txt' } },
      { bookId: `local:${unreadableSha}`, original: { sha256: unreadableSha, byteLength: 200, sourceFormat: 'pdf' } },
    ],
  });
  await setWebDavIncludeOriginals(owner.appContext, true);
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const recovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s08',
      packageSha256: sha256(Buffer.from('pkg-s08')),
      content: 'meta-s08',
      books: [{ sha256: okSha, byteLength: okBytes.length, sourceFormat: 'epub', path: okPath }],
    }),
  };

  const outcome = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(outcome.state, 'exported');
  assert.equal(outcome.included, 1);
  assert.equal(outcome.missing, 2);
  const missingList = (outcome as { missingOriginals?: string[] }).missingOriginals ?? [];
  assert.equal(missingList.length, 2);
  assert.ok(missingList.some((item) => item.includes(missingSha.slice(0, 8))));
  assert.ok(missingList.some((item) => item.includes(unreadableSha.slice(0, 8))));

  const notices: string[] = [];
  const controller = new WebDavLibraryPanelController({
    gateway: {
      library: {
        libraryBackupConfiguration: async () => ({
          url: 'https://dav.invalid', user: 'u', directory: '/ReaderBackup', allowInsecureTls: false,
          autoBackupFrequency: 'off', includeOriginals: true, configured: true, providerIdentity: 'p1',
        }),
        backupLibrary: async () => outcome,
        sweepLibraryPayloads: async () => 'done',
        cancelLibraryPreview: () => {},
      },
    } as never,
    recovery: {} as never,
    isInputAllowed: () => true,
    isExternalBusy: () => false,
    onNotice: (m: string) => notices.push(m),
    onResetFeedback: () => {},
    onRetireAlert: () => {},
    onRestoreStateChanged: () => {},
    onConfigurationChanged: () => {},
    onSyncState: () => {},
  });
  controller.mounted = true;
  await controller.load(controller.opening);
  await controller.run('export');
  assert.ok(notices.some((m) => m.includes('部分完成') && m.includes(missingSha.slice(0, 8)) && m.includes(unreadableSha.slice(0, 8))),
    `expected partial completion with missing items, got ${JSON.stringify(notices)}`);
  assert.ok(notices.every((m) => !m.includes('新备份已上传并完成校验')),
    `must not reuse full success wording, got ${JSON.stringify(notices)}`);

  // Turning includeOriginals off and running a metadata-only backup must clear stale missing-originals state.
  await setWebDavIncludeOriginals(owner.appContext, false);
  const metaOnly = await coordinator.backupLibrary(recovery as never, false, () => true);
  assert.equal(metaOnly.state, 'exported');
  const afterClear = await coordinator.libraryBackupConfiguration();
  assert.equal(afterClear.lastMissingOriginalsCount, 0);
  assert.deepEqual(afterClear.lastMissingOriginals, []);
});

test('L-P1-3: distinguishes HTTP 507/413 insufficient storage, wrong encryption passphrase, and self-signed TLS failure', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-b1b-lp13-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const owner = makeOwner(filesDir, 'lib-lp13', 'writer-lp13');
  const client = new WebDavLibraryBackup(owner as never, { url: 'https://dav.invalid', directory: '/ReaderBackup' },
    undefined, async () => {});

  // 1. HTTP 507 & 413 on PUT must throw insufficientStorage instead of unconfirmed.
  const zipPath = join(filesDir, 'meta.zip');
  const zipBytes = encodeSyntheticZip({ format: 'reader.webdav.meta', version: 4 });
  await writeFile(zipPath, zipBytes);
  const zipSha = sha256(zipBytes);
  for (const status of [507, 413]) {
    remote.putStatus = () => status;
    await assert.rejects(
      () => client.publishMetadataZip(zipPath, zipSha, zipBytes.length, { createdAt: Date.now() }),
      { reason: 'insufficientStorage' },
      `HTTP ${status} must report insufficientStorage`,
    );
  }
  remote.putStatus = undefined;

  // 2. Wrong encryption passphrase on inspect (Core packageRejected) and on book GCM decrypt.
  const metaName = 'reader-backup-2026-12-10_13-00-00Z.zip';
  remote.files.set(`/ReaderBackup/backups/${metaName}`, encodeSyntheticZip({
    format: 'reader.webdav.meta',
    version: 4,
    libraryId: 'lib-lp13',
    writerInstanceId: 'writer-lp13',
    createdAt: Date.parse('2026-12-10T13:00:00Z'),
    packageSha256: 'd'.repeat(64),
    includeOriginals: false,
    originalArchives: [],
    content: 'encrypted-pkg',
  }));
  const badPassOwner = makeOwner(filesDir, 'lib-lp13', 'writer-lp13', {
    inspectError: Object.assign(
      new Error(coreWireFixture.inspectWrongPasswordError.event.error.message),
      coreWireFixture.inspectWrongPasswordError,
    ),
  });
  const badPassCoordinator = new SyncLibraryBackupCoordinator(badPassOwner as never, makeCredentials() as never);
  const inspectBadPass = await badPassCoordinator.previewLibraryBackup({ clearPreview: () => {} } as never, () => true);
  assert.equal(inspectBadPass.state, 'passphraseError');

  // Book GCM auth tag mismatch via LocalRecoveryFileError('rejected', true).
  const bookPath = join(filesDir, 'book.epub');
  const bookBytes = Buffer.from('secret-book-bytes');
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);
  const versionSha = await client.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'right-pass', filesDir);
  await assert.rejects(
    () => client.downloadBookArchive(bookSha, join(filesDir, 'dec.epub'), bookBytes.length, 'wrong-pass', filesDir, versionSha),
    { reason: 'passphraseError' },
  );

  // 3. Self-signed TLS failure via platformCode 2300060 (even without SSL text in message).
  remote.propfindError = () => Object.assign(new Error('transport failed'), { details: { platformCode: 2300060 } });
  const tlsCoordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const tlsResult = await tlsCoordinator.listLibraryArchives(() => true);
  assert.equal(tlsResult.state, 'tlsError');
  assert.equal(tlsResult.tlsInsecureAllowed, false);
  const insecureState = defaultCredState();
  insecureState.config.allowInsecureTls = true;
  const insecureTlsCoordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials(insecureState) as never);
  const insecureTlsResult = await insecureTlsCoordinator.listLibraryArchives(() => true);
  assert.equal(insecureTlsResult.state, 'tlsError');
  assert.equal(insecureTlsResult.tlsInsecureAllowed, true);
  assert.match(syncFailureMessage(new Error('WebDAV 上传失败 (HTTP 507)')), /507|空间不足/);
  assert.match(syncFailureMessage(new Error('WebDAV 上传失败 (HTTP 413)')), /413|空间不足/);
  assert.match(syncFailureMessage({ details: { platformCode: 2300060 } }), /证书/);
  assert.equal(syncFailureMessage({ details: { platformCode: 2300060 } }, true), WEBDAV_TLS_HANDSHAKE_FAILED);
  assert.match(syncFailureMessage(coreWireFixture.inspectWrongPasswordError), /口令|密码/);

  // Verify no temporary probe/work directories leaked under filesDir.
  const entries = await readdir(filesDir);
  assert.deepEqual(
    entries.filter((name) => name.startsWith('work-') || name.startsWith('probe-')),
    [],
    `unexpected leaked temp entries: ${JSON.stringify(entries)}`,
  );
});

test('B5-B sequential recovery preflight and S09 failed part cleanup / aged orphan version sweep', async (t) => {
  const {
    computeSequentialRecoveryTotalBytes,
    computeWebDavBackupTotalBytes,
    WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES,
  } = await import('../../entry/src/main/ets/features/sync/application/SyncWebDavCodec.ts');
  assert.equal(WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES, 70);
  const dupEntries = Array.from({ length: 9 }, () => ({ sha256: 'a'.repeat(64), byteLength: 60 * 1024 * 1024 }));
  // Cloud WebDAV deduplicates by SHA-256 while `.readerbackup` sequential stream emits every row.
  assert.equal(computeWebDavBackupTotalBytes(1024, dupEntries), 1024 + 60 * 1024 * 1024);
  assert.equal(
    computeSequentialRecoveryTotalBytes(1024, dupEntries, WEBDAV_RECOVERY_FRAMING_OVERHEAD_BYTES),
    1024 + 9 * 60 * 1024 * 1024 + 70,
  );

  // S09: failed chunk upload before manifest PUT deletes parts already uploaded by this attempt;
  // aged (>24h) orphan version dirs without manifest are swept while fresh/manifest-backed dirs survive.
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-s09-cleanup-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });
  const basePath = `${defaultCredState().config.directory}/books`;
  const bookBytes = Buffer.alloc(1_150_000, 0x42);
  const bookPath = join(filesDir, 'multi-chunk.epub');
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);
  const agedOrphanId = '1'.repeat(64);
  const freshOrphanId = '2'.repeat(64);
  const backedId = '3'.repeat(64);
  const agedDirFreshChildId = '4'.repeat(64);
  const agedDirUndatedChildId = '5'.repeat(64);
  const agedPart = `${basePath}/${bookSha}/versions/${agedOrphanId}/part-000.bin`;
  const freshPart = `${basePath}/${bookSha}/versions/${freshOrphanId}/part-000.bin`;
  const backedManifest = `${basePath}/${bookSha}/versions/${backedId}.json`;
  const backedPart = `${basePath}/${bookSha}/versions/${backedId}/part-000.bin`;
  const agedDirFreshChildPart = `${basePath}/${bookSha}/versions/${agedDirFreshChildId}/part-000.bin`;
  const agedDirUndatedChildPart = `${basePath}/${bookSha}/versions/${agedDirUndatedChildId}/part-000.bin`;
  remote.files.set(agedPart, new Uint8Array([1]));
  remote.files.set(freshPart, new Uint8Array([2]));
  remote.files.set(backedManifest, new TextEncoder().encode('{}'));
  remote.files.set(backedPart, new Uint8Array([3]));
  remote.files.set(agedDirFreshChildPart, new Uint8Array([4]));
  remote.files.set(agedDirUndatedChildPart, new Uint8Array([5]));
  const oldIso = new Date(Date.now() - 48 * 3600 * 1000).toUTCString();
  const freshIso = new Date(Date.now() - 60 * 1000).toUTCString();
  remote.lastModified = new Map([
    [agedPart, oldIso],
    [agedDirFreshChildPart, freshIso],
  ]);
  remote.extraChildren = (pathname: string) => {
    if (pathname === `${basePath}/${bookSha}/versions/`) {
      return [
        { href: `${pathname}${agedOrphanId}/`, lastModified: oldIso },
        { href: `${pathname}${freshOrphanId}/`, lastModified: freshIso },
        { href: `${pathname}${backedId}/`, lastModified: oldIso },
        { href: `${pathname}${agedDirFreshChildId}/`, lastModified: oldIso },
        { href: `${pathname}${agedDirUndatedChildId}/`, lastModified: oldIso },
      ];
    }
    return [];
  };
  let failSecondPart = true;
  remote.putStatus = (pathname: string) => {
    if (failSecondPart && pathname.endsWith('/part-001.bin')) {
      failSecondPart = false;
      return 507;
    }
    return undefined;
  };
  const owner = makeOwner(filesDir, 'lib-s09', 'writer-s09');
  const client = new WebDavLibraryBackup(owner as never, defaultCredState().config, 'Basic test', async () => {});
  await assert.rejects(
    () => client.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'pass', filesDir),
    { reason: 'insufficientStorage' },
  );
  // Aged orphan (dir + every child >24h) swept; fresh, manifest-backed, fresh-child, and undated-child dirs preserved.
  assert.equal(remote.files.has(agedPart), false);
  assert.equal(remote.files.has(freshPart), true);
  assert.equal(remote.files.has(backedPart), true);
  assert.equal(remote.files.has(agedDirFreshChildPart), true);
  assert.equal(remote.files.has(agedDirUndatedChildPart), true);
  // Part-000 uploaded before part-001 failed with HTTP 507 must be deleted by cleanupFailedBookParts.
  const leakedNewParts = [...remote.files.keys()].filter((k) =>
    k.includes(`/versions/`) &&
    !k.includes(freshOrphanId) &&
    !k.includes(backedId) &&
    !k.includes(agedDirFreshChildId) &&
    !k.includes(agedDirUndatedChildId) &&
    k.endsWith('.bin'));
  assert.deepEqual(leakedNewParts, []);
  assert.ok(remote.deletePaths.some((p) => p.endsWith('/part-000.bin')));
});

test('S07-F3: verifyContent deletes corrupt manifest only after good version commits so next normal backup never re-poisons', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  remote.lastModified = undefined;
  remote.extraChildren = undefined;
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-f3-s07-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const bookBytes = new Uint8Array(1100 * 1024);
  for (let i = 0; i < bookBytes.length; i += 1) bookBytes[i] = (i * 3) % 251;
  const bookPath = join(filesDir, 's07-book.epub');
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);
  const password = 'secret-passphrase';
  const basePath = `${defaultCredState().config.directory}/books/${bookSha}/versions`;

  const owner = makeOwner(filesDir, 'lib-f3-s07', 'writer-f3-s07');
  const client = new WebDavLibraryBackup(owner as never, defaultCredState().config, 'Basic test', async () => {});

  // Seed a valid archive first so we can clone its chunks/seal into an earlier-sorting corrupt version ID ('00...01').
  const seedEnc = await client.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, password, filesDir);
  const seedManifestBytes = remote.files.get(`${basePath}/${seedEnc}.json`);
  assert.ok(seedManifestBytes);
  const seedManifest = JSON.parse(Buffer.from(seedManifestBytes).toString('utf8')) as {
    chunks: Array<{ index: number; sha256: string; bytes: number }>;
    encryptedBytes: number;
    sourceFormat: string;
    originalBytes: number;
    compressed: boolean;
    chunkBytes: number;
  };
  const corruptEnc = '0'.repeat(64);
  assert.ok(corruptEnc < seedEnc, 'corruptEnc must sort ahead of any newly generated goodEnc');
  const sealObj = JSON.stringify({
    nonce: 'f3-corrupt-seal',
    passphrase: password,
    body: Buffer.from(`${bookSha}:${corruptEnc}`).toString('base64'),
  });
  const corruptManifest = {
    format: 'reader.webdav.book',
    version: 4,
    bookSha256: bookSha,
    sourceFormat: seedManifest.sourceFormat,
    originalBytes: seedManifest.originalBytes,
    compressed: seedManifest.compressed,
    encryptedSha256: corruptEnc,
    encryptedBytes: seedManifest.encryptedBytes,
    chunkBytes: seedManifest.chunkBytes,
    chunks: seedManifest.chunks,
    passphraseSeal: Buffer.from(sealObj, 'utf8').toString('hex'),
  };

  // Replace seed version with ONLY the equal-length 1-byte-tampered corruptEnc version.
  const seedPart0 = Uint8Array.from(remote.files.get(`${basePath}/${seedEnc}/part-000.bin`)!);
  const seedPart1 = Uint8Array.from(remote.files.get(`${basePath}/${seedEnc}/part-001.bin`)!);
  remote.files.clear();
  remote.etags.clear();
  const tamperedPart0 = Uint8Array.from(seedPart0);
  tamperedPart0[0] ^= 0xff;
  remote.files.set(`${basePath}/${corruptEnc}.json`, new TextEncoder().encode(JSON.stringify(corruptManifest)));
  remote.files.set(`${basePath}/${corruptEnc}/part-000.bin`, tamperedPart0);
  remote.files.set(`${basePath}/${corruptEnc}/part-001.bin`, seedPart1);

  const opOrder: string[] = [];
  remote.putStatus = (p) => { opOrder.push(`PUT:${p}`); return undefined; };
  remote.deleteStatus = (p) => { opOrder.push(`DELETE:${p}`); return undefined; };

  // Step 1: verifyContent=true detects equal-length corruption, uploads <goodEnc>, THEN deletes corruptEnc.json + chunks.
  const verifyModes: string[] = [];
  const goodEnc = await client.publishBookArchive(
    bookSha, 'epub', bookPath, bookBytes.length, password, filesDir,
    (mode) => verifyModes.push(mode),
    { verifyContent: true },
  );
  assert.notEqual(goodEnc, corruptEnc);
  assert.deepEqual(verifyModes, ['contentVerified']);
  const goodManifestPutIdx = opOrder.indexOf(`PUT:${basePath}/${goodEnc}.json`);
  const corruptManifestDeleteIdx = opOrder.indexOf(`DELETE:${basePath}/${corruptEnc}.json`);
  assert.ok(goodManifestPutIdx >= 0, `expected PUT for ${goodEnc}.json, got ${JSON.stringify(opOrder)}`);
  assert.ok(corruptManifestDeleteIdx > goodManifestPutIdx,
    `corrupt manifest must be deleted AFTER good manifest commits, got ${JSON.stringify(opOrder)}`);
  assert.equal(remote.files.has(`${basePath}/${corruptEnc}.json`), false, 'corrupt manifest must be removed');
  assert.equal(remote.files.has(`${basePath}/${corruptEnc}/part-000.bin`), false, 'corrupt part-000 should be cleaned');

  // Step 2: subsequent normal/auto backup (verifyContent: false) must NEVER re-poison to corruptEnc.
  const secondModes: string[] = [];
  const secondEnc = await client.publishBookArchive(
    bookSha, 'epub', bookPath, bookBytes.length, password, filesDir,
    (mode) => secondModes.push(mode),
    { verifyContent: false },
  );
  assert.equal(secondEnc, goodEnc, 'subsequent normal backup must stay pinned to goodEnc');
  assert.deepEqual(secondModes, ['metadataReused']);

  // Restore from secondEnc must succeed with exact original bytes.
  const restoredPath = join(filesDir, 'restored-s07.epub');
  const restoredOk = await client.downloadBookArchive(bookSha, restoredPath, bookBytes.length, password, filesDir, secondEnc);
  assert.equal(restoredOk, true);
  assert.deepEqual(await (await import('node:fs/promises')).readFile(restoredPath), Buffer.from(bookBytes));

  // Step 3: also verify corruptEnc appearing before an already-valid existingGoodEnc cleans corruptEnc.
  remote.files.set(`${basePath}/${corruptEnc}.json`, new TextEncoder().encode(JSON.stringify(corruptManifest)));
  remote.files.set(`${basePath}/${corruptEnc}/part-000.bin`, tamperedPart0);
  remote.files.set(`${basePath}/${corruptEnc}/part-001.bin`, seedPart1);
  // Re-insert corruptEnc ahead of goodEnc in Map iteration order.
  const goodEntries = [...remote.files.entries()].filter(([k]) => k.includes(`/${goodEnc}`));
  for (const [k] of goodEntries) remote.files.delete(k);
  for (const [k, v] of goodEntries) remote.files.set(k, v);
  const reusedGood = await client.publishBookArchive(
    bookSha, 'epub', bookPath, bookBytes.length, password, filesDir,
    undefined,
    { verifyContent: true },
  );
  assert.equal(reusedGood, goodEnc);
  assert.equal(remote.files.has(`${basePath}/${corruptEnc}.json`), false, 'corrupt manifest ahead of existing good version must be deleted');

  // Step 4: DELETE failure (HTTP 500 and HTTP 405) on corrupt manifest must NOT be swallowed silently.
  for (const status of [500, 405]) {
    remote.files.clear();
    remote.etags.clear();
    remote.files.set(`${basePath}/${corruptEnc}.json`, new TextEncoder().encode(JSON.stringify(corruptManifest)));
    remote.files.set(`${basePath}/${corruptEnc}/part-000.bin`, tamperedPart0);
    remote.files.set(`${basePath}/${corruptEnc}/part-001.bin`, seedPart1);
    remote.putStatus = undefined;
    remote.deleteStatus = (p) => (p === `${basePath}/${corruptEnc}.json` ? status : undefined);
    await assert.rejects(
      () => client.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, password, filesDir, undefined, { verifyContent: true }),
      (err: unknown) => {
        assert.equal((err as { reason?: string }).reason, 'cleanupFailed');
        assert.match(err instanceof Error ? err.message : '', /回毒/);
        assert.match(err instanceof Error ? err.message : '', /删除失败/);
        return true;
      },
      `HTTP ${status} deleting corrupt manifest must reject with cleanupFailed`,
    );
    const committedGoodManifests = [...remote.files.keys()].filter(
      (k) => k.startsWith(`${basePath}/`) && k.endsWith('.json') && k !== `${basePath}/${corruptEnc}.json`,
    );
    assert.ok(committedGoodManifests.length >= 1, 'new good manifest must remain committed before failing on stale delete');
    assert.equal(remote.files.has(`${basePath}/${corruptEnc}/part-000.bin`), true,
      'must not half-delete corrupt chunks while its manifest is still live');
  }
});

test('S04-F3: hasBookArchive v4 verifies every chunk listed in manifest exists with matching length', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  remote.lastModified = undefined;
  remote.extraChildren = undefined;
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-f3-s04-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__strictPrefsTest;
    await rm(filesDir, { recursive: true, force: true });
  });

  const bookBytes = new Uint8Array(1100 * 1024);
  for (let i = 0; i < bookBytes.length; i += 1) bookBytes[i] = (i * 7) % 241;
  const bookPath = join(filesDir, 's04-book.epub');
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);
  const basePath = `${defaultCredState().config.directory}/books/${bookSha}/versions`;

  const owner = makeOwner(filesDir, 'lib-f3-s04', 'writer-f3-s04');
  const client = new WebDavLibraryBackup(owner as never, defaultCredState().config, 'Basic test', async () => {});
  const encSha = await client.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'secret-passphrase', filesDir);
  assert.equal(await client.hasBookArchive(bookSha, encSha), true, 'complete archive must return true');

  const part0Key = `${basePath}/${encSha}/part-000.bin`;
  const part1Key = `${basePath}/${encSha}/part-001.bin`;
  const part0Bytes = remote.files.get(part0Key)!;
  const part1Bytes = remote.files.get(part1Key)!;

  // Missing second chunk -> must return false.
  remote.files.delete(part1Key);
  assert.equal(await client.hasBookArchive(bookSha, encSha), false, 'missing part-001.bin must return false');

  // Empty version directory + orphan manifest -> must return false.
  remote.files.delete(part0Key);
  remote.extraChildren = (pathname: string) =>
    pathname === `${basePath}/${encSha}/` ? [] : [];
  assert.equal(await client.hasBookArchive(bookSha, encSha), false, 'orphan manifest with empty chunk dir must return false');

  // Wrong chunk length -> must return false.
  remote.files.set(part0Key, part0Bytes);
  remote.files.set(part1Key, part1Bytes.subarray(0, part1Bytes.length - 1));
  assert.equal(await client.hasBookArchive(bookSha, encSha), false, 'truncated chunk length must return false');

  // Restored exact chunks -> returns true again.
  remote.files.set(part1Key, part1Bytes);
  assert.equal(await client.hasBookArchive(bookSha, encSha), true);
});
