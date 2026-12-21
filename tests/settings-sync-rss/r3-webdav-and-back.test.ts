import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  STRICT_ABILITY_KIT_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import {
  STRICT_HARMONY_PREFERENCES_STUB,
  persistedPreferenceMap,
  resetStrictHarmonyPreferences,
} from '../helpers/strict-harmony-preferences-stub.ts';

interface R3RemoteState {
  files: Map<string, Uint8Array>;
  dirs: Set<string>;
  etags: Map<string, string>;
  lastModified: Map<string, string>;
  extraChildren?: (pathname: string) => unknown[];
  putPaths: string[];
  getPaths: string[];
  deletePaths: string[];
  mkcolPaths: string[];
  rootMissing: boolean;
  deleteDelayMs?: number;
  beforePut?: (pathname: string) => number | Error | undefined | void;
  headStatus?: (pathname: string) => number | undefined;
  propfindStatus?: (pathname: string) => number | undefined;
}

const remote: R3RemoteState = {
  files: new Map(),
  dirs: new Set(),
  etags: new Map(),
  lastModified: new Map(),
  putPaths: [],
  getPaths: [],
  deletePaths: [],
  mkcolPaths: [],
  rootMissing: false,
};
(globalThis as Record<string, unknown>).__r3Remote = remote;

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
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.live; } }',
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
      export async function recoveryVisitFile(path, emit, current, expectedSize) {
        if (current && !current()) throw new LocalRecoveryFileError('cancelled');
        const bytes = Uint8Array.from(await readFile(path));
        if (expectedSize !== undefined && bytes.length !== expectedSize) throw new LocalRecoveryFileError('rejected');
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
        return buf.readUInt32BE(4);
      }
      export async function decompressFromZip(zipPath, targetDir) {
        const buf = await readFile(zipPath);
        const size = buf.readUInt32BE(4);
        await mkdir(targetDir, { recursive: true });
        await writeFile(join(targetDir, 'meta.json'), buf.subarray(8, 8 + size));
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
          async executeWebDav(_baseUrl, descriptor, _limit, isCancelled, _tls, binaryBody) {
            const state = globalThis.__r3Remote;
            const method = descriptor.method;
            const pathname = new URL(descriptor.url).pathname;
            if (isCancelled?.()) {
              throw new Error('HTTP request cancelled');
            }
            if (method === 'PROPFIND') {
              const override = state.propfindStatus?.(pathname);
              if (override !== undefined) {
                return { status: override, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              if (state.rootMissing && (pathname === '/ReaderBackup/' || pathname === '/ReaderBackup/backups/' || pathname.startsWith('/ReaderBackup/backups'))) {
                return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const children = [...state.files.keys()]
                .filter((k) => k.startsWith(pathname) && !k.slice(pathname.length).includes('/'))
                .map((href) => {
                  const lastModified = state.lastModified.get(href);
                  const row = { href, contentLength: state.files.get(href)?.length };
                  return lastModified !== undefined ? { ...row, lastModified } : row;
                });
              const dirPrefixExists = state.dirs.has(pathname) || [...state.files.keys()].some((k) => k.startsWith(pathname));
              const extra = state.extraChildren?.(pathname) ?? [];
              if (!dirPrefixExists && extra.length === 0 && pathname.includes('/versions/') && !pathname.endsWith('/versions/')) {
                return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              return {
                status: 207,
                bytes: new TextEncoder().encode(JSON.stringify([...children, ...extra])),
                headers: {},
                finalUrl: descriptor.url,
              };
            }
            if (method === 'MKCOL') {
              state.mkcolPaths.push(pathname);
              state.dirs.add(pathname);
              if (pathname === '/ReaderBackup/') state.rootMissing = false;
              return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
            }
            if (method === 'HEAD') {
              const override = state.headStatus?.(pathname);
              if (override !== undefined) {
                return { status: override, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              const bytes = state.files.get(pathname);
              return bytes === undefined
                ? { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url }
                : { status: 200, bytes: new Uint8Array(0), headers: { 'content-length': String(bytes.length) }, finalUrl: descriptor.url };
            }
            if (method === 'GET') {
              state.getPaths.push(pathname);
              const bytes = state.files.get(pathname);
              if (bytes === undefined) return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              return { status: 200, bytes, headers: {}, finalUrl: descriptor.url };
            }
            if (method === 'PUT') {
              state.putPaths.push(pathname);
              const hooked = state.beforePut?.(pathname);
              if (hooked instanceof Error) throw hooked;
              if (typeof hooked === 'number') {
                return { status: hooked, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
              }
              state.files.set(pathname, Uint8Array.from(binaryBody ?? []));
              state.etags.set(pathname, '"e-' + state.putPaths.length + '"');
              return { status: 201, bytes: new Uint8Array(0), headers: { ETag: state.etags.get(pathname) }, finalUrl: descriptor.url };
            }
            if (method === 'DELETE') {
              state.deletePaths.push(pathname);
              if (state.deleteDelayMs) await new Promise((r) => setTimeout(r, state.deleteDelayMs));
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
const {
  settingsBackGestureBlocked,
  settingsBackMustConsume,
} = await import('../../entry/src/main/ets/features/settings/presentation/SettingsBackPolicy.ts');
hooks.deregister();

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function resetRemote(): void {
  remote.files.clear();
  remote.dirs.clear();
  remote.etags.clear();
  remote.lastModified.clear();
  remote.extraChildren = undefined;
  remote.putPaths.length = 0;
  remote.getPaths.length = 0;
  remote.deletePaths.length = 0;
  remote.mkcolPaths.length = 0;
  remote.rootMissing = false;
  remote.deleteDelayMs = undefined;
  remote.beforePut = undefined;
  remote.headStatus = undefined;
  remote.propfindStatus = undefined;
}

const defaultCredState = {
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

function makeOwner(
  filesDir: string,
  libraryId: string,
  writerInstanceId: string,
  localOriginals: Array<{ bookId: string; original: { sha256: string; byteLength: number; sourceFormat: string } | null }> = [],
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
        return { data: { request: { method: 'PROPFIND', url: `${baseUrl}${dir === '/' ? '' : dir}/` } } };
      }
      if (cmd === 'sync.webdav.multistatus.parse') {
        const resp = args['response'] as { body: string };
        return { data: { resources: JSON.parse(resp.body) } };
      }
      if (cmd === 'library.package.inspect') {
        return { data: { localOriginals: args['includeLocalOriginals'] === true ? localOriginals : [] } };
      }
      throw new Error(`Unexpected RPC: ${cmd}`);
    },
  };
}

function makeCredentials(state = defaultCredState) {
  return {
    async requireConfigSettled() {},
    async loadSerializedState() { return state; },
    async reconcileConfigIntent() { return undefined; },
  };
}

test('S07: full content verification detects equal-length 1-byte tampered part-000.bin, uploads fresh verified version, and recovers cleanly', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-s07-'));
  t.after(async () => { await rm(filesDir, { recursive: true, force: true }); });

  const bookPath = join(filesDir, 'book.epub');
  const bookBytes = new Uint8Array(1100 * 1024);
  for (let i = 0; i < bookBytes.length; i += 1) bookBytes[i] = i % 243;
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);

  const owner = makeOwner(filesDir, 'lib-s07r3', 'writer-s07r3', [
    { bookId: `local:${bookSha}`, original: { sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub' } },
  ]);
  await setWebDavIncludeOriginals(owner.appContext, true);
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const recovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s07r3',
      packageSha256: sha256('pkg-s07r3'),
      content: 'meta-s07r3',
      books: [{ sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub', path: bookPath }],
    }),
    clearPreview: () => {},
    stageWebDavBackup: async (_pw: string, _content: string, _sha: string, avail: Map<string, string>) => {
      const recoveredPath = avail.get(bookSha);
      assert.ok(recoveredPath, 'repaired original must be downloaded and available');
      assert.deepEqual(new Uint8Array(await readFile(recoveredPath)), bookBytes);
      return { state: 'preview', included: 1, missing: 0 };
    },
  };

  // First backup publishes original chunks.
  const first = await coordinator.backupLibrary(recovery as never, true, () => true);
  assert.equal(first.state, 'exported');
  const part0Key = [...remote.files.keys()].find((k) => k.endsWith('/part-000.bin'));
  assert.ok(part0Key);
  const tampered = Uint8Array.from(remote.files.get(part0Key)!);
  tampered[0] ^= 0xff;
  remote.files.set(part0Key, tampered);

  // Trigger full content verification repair.
  remote.getPaths.length = 0;
  remote.putPaths.length = 0;
  const repaired = await coordinator.backupLibrary(recovery as never, true, () => true, true);
  assert.equal(repaired.state, 'exported');
  assert.equal(repaired.originalVerification, 'contentVerified', 'repaired backup must achieve contentVerified');
  assert.equal(repaired.reusedOriginals ?? 0, 0);
  assert.ok(remote.getPaths.some((p) => p.endsWith('/part-000.bin')), 'verification must read remote part-000.bin');
  assert.ok(remote.putPaths.some((p) => p.includes(`/books/${bookSha}/versions/`) && p.endsWith('/part-000.bin')),
    'tampered chunk must trigger re-upload of a fresh verified version');

  // Preview/restore from the latest repaired backup must succeed with exact bytes!
  const preview = await coordinator.previewLibraryBackup(recovery as never, () => true);
  assert.equal(preview.state, 'preview');
  assert.equal(preview.included, 1);
  assert.equal(preview.missing, 0);

  // Running content verification again on the clean repaired archive should report contentVerified with 0 PUTs on /books/.
  remote.getPaths.length = 0;
  remote.putPaths.length = 0;
  const verifiedClean = await coordinator.backupLibrary(recovery as never, true, () => true, true);
  assert.equal(verifiedClean.state, 'exported');
  assert.equal(verifiedClean.originalVerification, 'contentVerified');
  assert.ok(remote.getPaths.some((p) => p.endsWith('/part-000.bin')));
  assert.deepEqual(remote.putPaths.filter((p) => p.includes('/books/')), [], 'intact archive needs no re-upload');

  // Controller exposes exportVerified action calling backupLibrary with verifyRemoteOriginals=true.
  const verifyFlags: boolean[] = [];
  const notices: string[] = [];
  const controller = new WebDavLibraryPanelController({
    gateway: {
      library: {
        libraryBackupConfiguration: async () => ({
          url: 'https://dav.invalid', user: 'u', directory: '/ReaderBackup', allowInsecureTls: false,
          autoBackupFrequency: 'daily', includeOriginals: true, configured: true, providerIdentity: 'p1',
          lastOriginalVerification: 'metadataReused',
        }),
        backupLibrary: async (_rec: unknown, _inc: boolean, _cur: () => boolean, verify?: boolean) => {
          verifyFlags.push(verify === true);
          return { state: 'exported', included: 1, missing: 0, originalVerification: 'contentVerified', reusedOriginals: 0 };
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
  await controller.run('exportVerified');
  assert.deepEqual(verifyFlags, [true]);
  assert.ok(notices.some((m) => m.includes('完成校验')));
});

test('S04: verifyRemoteRecoveryPoint checks remote books/ presence and recovers when root directory is deleted with no lastRemoteArchiveName', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-s04-'));
  t.after(async () => { await rm(filesDir, { recursive: true, force: true }); });

  const bookBytes = Buffer.from('s04-original-book');
  const bookPath = join(filesDir, 's04.epub');
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);
  const owner = makeOwner(filesDir, 'lib-s04r3', 'writer-s04r3', [
    { bookId: `local:${bookSha}`, original: { sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub' } },
  ]);
  await setWebDavAutoBackupFrequency(owner.appContext, 'daily');
  await setWebDavIncludeOriginals(owner.appContext, true);
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, makeCredentials() as never);
  const biz = sha256('biz-s04r3');
  const recovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s04r3',
      packageSha256: sha256('pkg-s04r3'),
      businessSha256: biz,
      content: 'meta-s04r3',
      books: [{ sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub', path: bookPath }],
    }),
  };

  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'exported');
  const prefs = persistedPreferenceMap(filesDir, 'reader_webdav_auto_backup_v1');
  const backdate = async () => {
    const s = await readWebDavAutoBackupState(owner.appContext);
    prefs.set('last_attempt_at', s.lastSuccessAt - 2 * 24 * 3600 * 1000);
    prefs.set('last_success_at', s.lastSuccessAt - 2 * 24 * 3600 * 1000);
  };

  // Delete remote books/<sha>/versions/<encSha>.json while leaving backups/*.zip intact!
  const manifestKey = [...remote.files.keys()].find((k) => k.includes(`/books/${bookSha}/versions/`) && k.endsWith('.json'));
  assert.ok(manifestKey);
  remote.files.delete(manifestKey);
  await backdate();
  remote.putPaths.length = 0;
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'exported',
    'missing remote books manifest must trigger re-upload instead of unchanged');
  assert.ok(remote.putPaths.some((p) => p.includes(`/books/${bookSha}/versions/`)));

  // Delete entire root directory AND clear lastRemoteArchiveName so verifyRemoteRecoveryPoint calls listArchives() -> 'missing'.
  remote.files.clear();
  remote.rootMissing = true;
  prefs.delete('last_remote_archive_name');
  await backdate();
  remote.mkcolPaths.length = 0;
  remote.putPaths.length = 0;
  assert.equal(await coordinator.runAutoLibraryBackup('foreground', recovery as never, () => true), 'exported',
    'deleted root collection with no lastRemoteArchiveName must recreate directory and re-upload');
  assert.ok(remote.mkcolPaths.includes('/ReaderBackup/'));
  assert.ok(remote.putPaths.some((p) => p.includes('/backups/')));
});

test('S06: upload preflight aligns 100% with sequential per-row byte count and JSON escaping overhead', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-s06-'));
  t.after(async () => { await rm(filesDir, { recursive: true, force: true }); });

  const sixtyMiB = 60 * 1024 * 1024;
  const sharedSha = 'a'.repeat(64);
  const nineDuplicateRows = Array.from({ length: 9 }, (_, i) => ({
    bookId: `local:row-${i}`,
    original: { sha256: sharedSha, byteLength: sixtyMiB, sourceFormat: 'epub' },
  }));
  const ownerA = makeOwner(filesDir, 'lib-s06a', 'writer-s06a', nineDuplicateRows);
  await setWebDavIncludeOriginals(ownerA.appContext, true);
  const coordA = new SyncLibraryBackupCoordinator(ownerA as never, makeCredentials() as never);
  const resA = await coordA.backupLibrary({
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06a',
      packageSha256: sha256('pkg-s06a'),
      content: 'small',
      books: [{ sha256: sharedSha, byteLength: sixtyMiB, sourceFormat: 'epub', path: join(filesDir, 'unused.epub') }],
    }),
  } as never, true, () => true);
  assert.equal(resA.state, 'tooLarge', '9 rows referencing the same 60 MiB digest emit 540 MiB sequentially and must be rejected before upload');
  assert.equal(resA.tooLargeScope, 'total');
  assert.equal(remote.putPaths.length, 0);

  // JSON escaping test: use 8 materializable books (<= 64 MiB each) summing to just under 512 MiB - raw length;
  // JSON.stringify doubles each quote byte so escaped header + rows wrapper overflows 512 MiB.
  const quoteContent = '"'.repeat(1024);
  const eightBookSizes = Array.from({ length: 8 }, (_, i) =>
    i < 7 ? 64 * 1024 * 1024 : 64 * 1024 * 1024 - 1024 - 70 - 50,
  );
  const eightBooks = eightBookSizes.map((byteLength, i) => ({
    bookId: `local:quote-${i}`,
    original: { sha256: String(i).repeat(64), byteLength, sourceFormat: 'epub' },
  }));
  const ownerB = makeOwner(filesDir, 'lib-s06b', 'writer-s06b', eightBooks);
  await setWebDavIncludeOriginals(ownerB.appContext, true);
  const coordB = new SyncLibraryBackupCoordinator(ownerB as never, makeCredentials() as never);
  const resB = await coordB.backupLibrary({
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06b',
      packageSha256: sha256('pkg-s06b'),
      content: quoteContent,
      books: eightBooks.map((b) => ({
        sha256: b.original.sha256,
        byteLength: b.original.byteLength,
        sourceFormat: b.original.sourceFormat,
        path: join(filesDir, 'unused.epub'),
      })),
    }),
  } as never, true, () => true);
  assert.equal(resB.state, 'tooLarge', 'JSON-escaped header expansion must be accounted for in upload preflight');
  assert.equal(resB.tooLargeScope, 'total');

  // Metadata-only (includeOriginals === false) preflight must still include localOriginals rows against MAX_RECOVERY_HEADER_BYTES (28 MiB).
  const hugeRowOriginals = Array.from({ length: 8000 }, (_, i) => ({
    bookId: `local:${'b'.repeat(3900)}-${i}`,
    original: { sha256: 'c'.repeat(64), byteLength: 1024, sourceFormat: 'epub' },
  }));
  const ownerD = makeOwner(filesDir, 'lib-s06d', 'writer-s06d', hugeRowOriginals);
  await setWebDavIncludeOriginals(ownerD.appContext, false);
  const coordD = new SyncLibraryBackupCoordinator(ownerD as never, makeCredentials() as never);
  remote.putPaths.length = 0;
  const resD = await coordD.backupLibrary({
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06d',
      packageSha256: sha256('pkg-s06d'),
      content: 'small-meta-only',
      books: [],
    }),
  } as never, false, () => true);
  assert.equal(resD.state, 'tooLarge', 'metadata-only backup whose localOriginals rows push header > 28 MiB must fail upload preflight');
  assert.equal(resD.tooLargeScope, 'total');
  assert.equal(remote.putPaths.length, 0);

  // Symmetry check: a backup strictly within the limit passes BOTH upload preflight and restore preview preflight.
  const smallBytes = Buffer.from('small-valid-s06-book');
  const smallPath = join(filesDir, 'small.epub');
  await writeFile(smallPath, smallBytes);
  const smallSha = sha256(smallBytes);
  const ownerC = makeOwner(filesDir, 'lib-s06c', 'writer-s06c', [
    { bookId: `local:${smallSha}`, original: { sha256: smallSha, byteLength: smallBytes.length, sourceFormat: 'epub' } },
  ]);
  await setWebDavIncludeOriginals(ownerC.appContext, true);
  const coordC = new SyncLibraryBackupCoordinator(ownerC as never, makeCredentials() as never);
  const recC = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s06c',
      packageSha256: sha256('pkg-s06c'),
      content: quoteContent,
      books: [{ sha256: smallSha, byteLength: smallBytes.length, sourceFormat: 'epub', path: smallPath }],
    }),
    clearPreview: () => {},
    stageWebDavBackup: async () => ({ state: 'preview', included: 1, missing: 0 }),
  };
  assert.equal((await coordC.backupLibrary(recC as never, true, () => true)).state, 'exported');
  assert.equal((await coordC.previewLibraryBackup(recC as never, () => true)).state, 'preview');
});

test('S09: user cancel cleans up uploadedParts with independent context, and aged orphan sweep runs on reuse hit', async (t) => {
  resetStrictHarmonyPreferences();
  resetRemote();
  const filesDir = await mkdtemp(join(tmpdir(), 'reader-r3-s09-'));
  t.after(async () => { await rm(filesDir, { recursive: true, force: true }); });

  const bookBytes = Buffer.alloc(1_150_000, 0x55);
  const bookPath = join(filesDir, 'cancel.epub');
  await writeFile(bookPath, bookBytes);
  const bookSha = sha256(bookBytes);
  const owner = makeOwner(filesDir, 'lib-s09r3', 'writer-s09r3');

  // 1. User cancels right after part-000.bin uploads; cleanup must delete part-000.bin even though isCancelled() is true.
  let cancelled = false;
  let providerLive = true;
  remote.beforePut = (pathname: string) => {
    if (pathname.endsWith('/part-001.bin')) {
      cancelled = true;
      return new Error('cancelled during part-001');
    }
    return undefined;
  };
  const cancelClient = new WebDavLibraryBackup(
    owner as never,
    defaultCredState.config,
    'Basic test',
    async () => { if (cancelled) throw new Error('route cancelled'); },
    () => cancelled,
    async () => { if (!providerLive) throw new Error('provider retired'); },
  );
  await assert.rejects(() => cancelClient.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'pw', filesDir));
  assert.ok(remote.deletePaths.some((p) => p.endsWith('/part-000.bin')),
    `cancelled upload must clean up uploaded part-000.bin, deletePaths=${JSON.stringify(remote.deletePaths)}`);
  assert.equal([...remote.files.keys()].some((k) => k.endsWith('/part-000.bin')), false);

  // 2. If provider switches/retires before cleanup, cleanup must NOT issue DELETE.
  resetRemote();
  cancelled = false;
  providerLive = true;
  remote.beforePut = (pathname: string) => {
    if (pathname.endsWith('/part-001.bin')) {
      cancelled = true;
      providerLive = false;
      return new Error('provider switched');
    }
    return undefined;
  };
  await assert.rejects(() => cancelClient.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'pw', filesDir));
  assert.deepEqual(remote.deletePaths, [], 'retired provider must never receive cleanup DELETE');

  // 3. Aged (>24h) orphan version dir is swept even when publishBookArchive hits reuse early-return!
  resetRemote();
  cancelled = false;
  providerLive = true;
  const cleanClient = new WebDavLibraryBackup(owner as never, defaultCredState.config, 'Basic test', async () => {});
  const reusedEnc = await cleanClient.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'pw', filesDir);
  const oldOrphanId = '9'.repeat(64);
  const basePath = `/ReaderBackup/books/${bookSha}/versions`;
  const oldPart = `${basePath}/${oldOrphanId}/part-000.bin`;
  const oldIso = new Date(Date.now() - 48 * 3600 * 1000).toUTCString();
  remote.files.set(oldPart, new Uint8Array([7]));
  remote.lastModified.set(oldPart, oldIso);
  remote.extraChildren = (pathname: string) => pathname === `${basePath}/`
    ? [{ href: `${pathname}${oldOrphanId}/`, lastModified: oldIso }]
    : [];
  remote.putPaths.length = 0;
  remote.deletePaths.length = 0;
  const second = await cleanClient.publishBookArchive(bookSha, 'epub', bookPath, bookBytes.length, 'pw', filesDir);
  assert.equal(second, reusedEnc);
  assert.deepEqual(remote.putPaths, []);
  assert.equal(remote.files.has(oldPart), false, 'aged orphan must be swept even when reuse hits');

  // 4. Cross-backup orphan sweep throttling on the same runtime owner across two coordinator runs.
  resetRemote();
  const throttleOwner = makeOwner(filesDir, 'lib-s09-thr', 'writer-s09-thr', [
    { bookId: `local:${bookSha}`, original: { sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub' } },
  ]);
  await setWebDavIncludeOriginals(throttleOwner.appContext, true);
  const thrCoord1 = new SyncLibraryBackupCoordinator(throttleOwner as never, makeCredentials() as never);
  const thrRecovery = {
    captureForWebDav: async () => ({
      kind: 'captured',
      libraryId: 'lib-s09-thr',
      packageSha256: sha256('pkg-s09-thr'),
      content: 'meta-s09-thr',
      books: [{ sha256: bookSha, byteLength: bookBytes.length, sourceFormat: 'epub', path: bookPath }],
    }),
  };
  await thrCoord1.backupLibrary(thrRecovery as never, true, () => true);
  const orphan1 = '7'.repeat(64);
  const orphan2 = '8'.repeat(64);
  const thrPart1 = `${basePath}/${orphan1}/part-000.bin`;
  const thrPart2 = `${basePath}/${orphan2}/part-000.bin`;
  remote.files.set(thrPart1, new Uint8Array([1]));
  remote.lastModified.set(thrPart1, oldIso);
  remote.extraChildren = (pathname: string) => pathname === `${basePath}/`
    ? [{ href: `${pathname}${orphan1}/`, lastModified: oldIso }]
    : [];
  const thrCoord2 = new SyncLibraryBackupCoordinator(throttleOwner as never, makeCredentials() as never);
  await thrCoord2.backupLibrary(thrRecovery as never, true, () => true);
  assert.equal(remote.files.has(thrPart1), false, 'first aged orphan sweep on owner must run');

  // Second orphan added immediately after on a NEW coordinator instance sharing the same runtime owner must be throttled.
  remote.files.set(thrPart2, new Uint8Array([2]));
  remote.lastModified.set(thrPart2, oldIso);
  remote.extraChildren = (pathname: string) => pathname === `${basePath}/`
    ? [{ href: `${pathname}${orphan2}/`, lastModified: oldIso }]
    : [];
  const thrCoord3 = new SyncLibraryBackupCoordinator(throttleOwner as never, makeCredentials() as never);
  await thrCoord3.backupLibrary(thrRecovery as never, true, () => true);
  assert.equal(remote.files.has(thrPart2), true, 'cross-backup orphan sweep must be throttled within the TTL window');
});

test('L-P1-3: SettingsBackPolicy runs remoteBack before reading latest remoteBusy, keeps swipe enabled for abortable ops, and WebDavConfigurationForm allows cancel during testConnection', async (t) => {
  t.after(() => {
    delete (globalThis as Record<string, unknown>).__r3TestConn;
    delete (globalThis as Record<string, unknown>).__r3SaveConn;
  });
  // 1. Stale remoteBusy=true cleared synchronously by remoteBack() returning false lets first back press exit!
  let remoteBusy = true;
  let remoteBackCalls = 0;
  const consumeOnFirstBack = settingsBackMustConsume(
    { saving: false, localBusy: false, remoteBusy: true, webdavBusy: false },
    () => {
      remoteBackCalls += 1;
      remoteBusy = false; // simulates ReaderWebDavLibraryPanel retiring `loading`
      return false;
    },
    () => remoteBusy,
  );
  assert.equal(remoteBackCalls, 1);
  assert.equal(consumeOnFirstBack, false, 'first back press during loading must exit after retiring loading');

  // 2. Abortable operations keep backGestureEnabled available.
  assert.equal(settingsBackGestureBlocked(
    { saving: false, localBusy: false, remoteBusy: true, webdavBusy: false, remoteAbortable: true },
    true,
  ), false, 'abortable WebDAV operation must not block edge swipe back');
  assert.equal(settingsBackGestureBlocked(
    { saving: false, localBusy: false, remoteBusy: true, webdavBusy: false, remoteAbortable: false },
    true,
  ), true, 'non-abortable WebDAV mutation must still block edge swipe back');

  // 3. WebDavConfigurationForm allows cancelling an in-flight testConnection (abortable busy) while save stays non-abortable.
  const testHooks = registerStrictHarmonyHooks({
    specifiers: { ...READING_COMMON_SPECIFIERS },
    suffixes: {
      '/PageBackBar': 'export function PageBackBar() {}',
      '/ReaderSecondaryChrome': 'export class ReaderSecondaryChrome {}',
      '/ReaderButton': 'export function ReaderButton() {}',
      '/ReaderFormField': 'export function ReaderFormField() {}',
      '/ReaderFormRow': 'export function ReaderFormRow() {}',
      '/ReaderToggle': 'export function ReaderToggle() {}',
      '/ReaderPageState': 'export function ReaderPageState() {}',
      '/ReaderStandardPage': 'export function ReaderStandardPage() {}',
      '/CategorySection': 'export function CategorySection() {}',
      '/ReaderEditingVisibility': 'export class ReaderEditingVisibility {}',
      '/ReaderAppColors': 'export function readerAppColor() { return ""; }',
      '/ReaderTypography': 'export const TYPE_SYNC_ROW_LABEL = { fontFamily: "", fontWeight: 0, fontSizeFp: 12, lineHeightFp: 18 }; export function readerLineHeightFp(v) { return v; }',
      '/ReaderTokens': 'export const TOK_BORDER_W = 1; export const TOK_SPACE_MD = 12; export const TOK_SPACE_SM = 8;',
      '/ReaderPageShell': 'export function readerPageAreaLength(v) { return v; }',
      '/ReaderTransientFeedback': 'export class ReaderTransientFeedback { constructor() { this.messages = []; } reset() { this.messages = []; } show(_c, p, isCurrent) { if (typeof isCurrent !== "function" || isCurrent()) this.messages.push(p); } }',
      '/SyncGateway': `
        export class SyncGateway {
          constructor() {
            this.library = { libraryBackupConfiguration: async () => ({ url: 'https://dav.test', user: 'u', directory: '/R', allowInsecureTls: false }) };
          }
          async testConnection(_u, _usr, _p, _d, current) { return globalThis.__r3TestConn(current); }
          async saveConfig() { return globalThis.__r3SaveConn(); }
          async resumeLibraryConfiguration() { return true; }
        }
      `,
      '/SyncWebDavCodec': 'export function canReuseSavedWebDavBackupPassword() { return true; }',
    },
    load(url) {
      const parsed = new URL(url);
      if (parsed.protocol !== 'file:' || !parsed.pathname.endsWith('/ReaderWebDavConfigPage.ets')) return undefined;
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      const stripped = raw
        .replace(/^  (?:@\w+\r?\n  (?:private )?\w+\([^\r\n)]*\)|build\(\)) \{(?:[^\r\n]*\}|\r?\n[\s\S]*?^  \})\r?$/gm, '')
        .replace(/@Component\s+(export\s+)?struct\s+(\w+)/g, '$1class $2')
        .replace(/^([ \t]*)(?:@\w+(?:\([^)\n]*\))?[ \t]*)+/gm, '$1');
      return {
        format: 'module',
        source: stripTypeScriptTypes(stripped, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    },
  });
  const pendingTest = Promise.withResolvers<{ ok: boolean; error: string }>();
  const pendingSave = Promise.withResolvers<{ ok: boolean }>();
  let testCurrent: (() => boolean) | undefined;
  (globalThis as Record<string, unknown>).__r3TestConn = (cur: () => boolean) => { testCurrent = cur; return pendingTest.promise; };
  (globalThis as Record<string, unknown>).__r3SaveConn = () => pendingSave.promise;
  const { WebDavConfigurationForm } = await import(
    '../../entry/src/main/ets/features/sync/ui/ReaderWebDavConfigPage.ets'
  );
  testHooks.deregister();

  const form = new WebDavConfigurationForm();
  const busyEvents: Array<[boolean, boolean | undefined]> = [];
  let savedCount = 0;
  form.formActive = true;
  form.onBusy = (busy: boolean, abortable?: boolean) => { busyEvents.push([busy, abortable]); };
  form.onSaved = () => { savedCount += 1; };
  form.aboutToAppear();
  await new Promise<void>((r) => setImmediate(r));
  busyEvents.length = 0;

  const testTask = form.submit('test');
  assert.deepEqual(busyEvents, [[true, true]], 'testConnection must report abortable busy');
  assert.equal(typeof (form as { cancelTest?: () => void }).cancelTest, 'function', 'form must provide cancelTest()');
  (form as { cancelTest: () => void }).cancelTest();
  assert.equal(testCurrent?.(), false, 'cancelTest must invalidate in-flight testConnection token');
  assert.equal(form.action, undefined);
  assert.deepEqual(busyEvents.at(-1), [false, false]);
  pendingTest.resolve({ ok: false, error: 'late failure' });
  await testTask;
  assert.deepEqual(
    (form as { feedback: { messages: Array<{ message: string }> } }).feedback.messages.map((m) => m.message),
    ['已取消连接测试'],
    'standalone cancelTest must emit cancel confirmation feedback',
  );

  // Race check (TEST-0B-3 1:1 component assertions; multi-instance overlap remains UNVERIFIED pending native check):
  // cancel test #1 releases parent busy, immediately starting test #2 re-engages abortable busy,
  // late rejection of test #1 emits no stale toast and does not clear test #2 busy or cancel handler,
  // and test #2 stays cancellable with its own cancel notice.
  const raceTest1 = Promise.withResolvers<{ ok: boolean; error: string }>();
  const raceTest2 = Promise.withResolvers<{ ok: boolean; error: string }>();
  let raceSeq = 0;
  let raceCurrent1: (() => boolean) | undefined;
  let raceCurrent2: (() => boolean) | undefined;
  (globalThis as Record<string, unknown>).__r3TestConn = (cur: () => boolean) => {
    raceSeq += 1;
    if (raceSeq === 1) {
      raceCurrent1 = cur;
      return raceTest1.promise;
    }
    raceCurrent2 = cur;
    return raceTest2.promise;
  };
  busyEvents.length = 0;
  const raceTask1 = form.submit('test');
  assert.deepEqual(busyEvents, [[true, true]], 'test #1 must enter abortable busy');
  (form as { cancelTest: () => void }).cancelTest();
  assert.equal(raceCurrent1?.(), false, 'cancelling test #1 must invalidate token #1');
  assert.equal(form.action, undefined, 'cancelling test #1 must clear action');
  assert.deepEqual(busyEvents.at(-1), [false, false], 'cancelling test #1 must release parent busy immediately');
  busyEvents.length = 0;
  const raceTask2 = form.submit('test');
  assert.deepEqual(busyEvents, [[true, true]], 'test #2 must re-enter abortable busy immediately');
  raceTest1.reject(new Error('late rejection from cancelled test 1'));
  await raceTask1;
  assert.deepEqual(
    (form as { feedback: { messages: Array<{ message: string }> } }).feedback.messages,
    [],
    'stale cancel/failure notice from test #1 must be suppressed once test #2 has started',
  );
  assert.deepEqual(busyEvents, [[true, true]], 'late failure from test #1 must not clear test #2 parent busy');
  assert.equal(raceCurrent2?.(), true, 'late failure from test #1 must keep test #2 active');
  (form as { cancelTest: () => void }).cancelTest();
  assert.equal(raceCurrent2?.(), false, 'late rejection of test #1 must not clear test #2 cancel handler');
  assert.equal(form.action, undefined, 'cancelling test #2 must clear action');
  assert.deepEqual(busyEvents.at(-1), [false, false], 'cancelling test #2 must release parent busy');
  raceTest2.resolve({ ok: false, error: 'late 2' });
  await raceTask2;
  assert.deepEqual(
    (form as { feedback: { messages: Array<{ message: string }> } }).feedback.messages.map((m) => m.message),
    ['已取消连接测试'],
    'cancelling test #2 must still emit its own cancel confirmation feedback',
  );

  // Normal save after cancelled race remains non-abortable and unaffected.
  busyEvents.length = 0;
  (form as { password: string; backupPassword: string }).password = 'pw-1';
  (form as { password: string; backupPassword: string }).backupPassword = 'bp-1';
  const saveTask = form.submit('save');
  assert.deepEqual(busyEvents, [[true, false]], 'save must stay non-abortable busy');
  pendingSave.resolve({ ok: true });
  await saveTask;
  assert.deepEqual(busyEvents, [[true, false], [false, false]], 'save must release parent busy on completion');
  assert.equal(savedCount, 1, 'normal save must invoke onSaved once');
  assert.equal((form as { password: string }).password, '', 'save must clear password');
  assert.equal((form as { backupPassword: string }).backupPassword, '', 'save must clear backupPassword');
  assert.deepEqual((form as { feedback: { messages: Array<{ message: string }> } }).feedback.messages, []);

  // Retire (formActive = false) cancels in-flight test cleanly without stale notice.
  const retireTest = Promise.withResolvers<{ ok: boolean; error: string }>();
  let retireCurrent: (() => boolean) | undefined;
  (globalThis as Record<string, unknown>).__r3TestConn = (cur: () => boolean) => {
    retireCurrent = cur;
    return retireTest.promise;
  };
  busyEvents.length = 0;
  const retireTask = form.submit('test');
  form.formActive = false;
  (form as { retire: () => void }).retire();
  assert.equal(retireCurrent?.(), false, 'retire must invalidate in-flight test token');
  assert.deepEqual(busyEvents.at(-1), [false, false], 'retire must release parent busy');
  retireTest.resolve({ ok: false, error: 'after retire' });
  await retireTask;
  assert.deepEqual((form as { feedback: { messages: Array<{ message: string }> } }).feedback.messages, []);
  form.aboutToDisappear();
});
