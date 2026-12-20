import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

interface ProbeTransportHooks {
  remoteFiles: Map<string, Uint8Array>;
  putPaths: string[];
  bookPutCounts: Map<string, number>;
  metaPutPaths: string[];
  onBeforePut?: (path: string) => Promise<void>;
}

const probe: ProbeTransportHooks = {
  remoteFiles: new Map<string, Uint8Array>(),
  putPaths: [],
  bookPutCounts: new Map<string, number>(),
  metaPutPaths: [],
};

(globalThis as Record<string, unknown>).__webdavMidUploadProbe = probe;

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
      import { readFile, writeFile } from 'node:fs/promises';
      export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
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
        const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), raw]);
        await writeFile(destPath, zip);
      }
      export async function decompressFromZip() { throw new Error('unused'); }
      export function zipOriginalSize() { return 0; }
      export async function sealRecoveryFile(path, passphrase, contents) {
        const parts = [];
        await contents(async (chunk) => { parts.push(Uint8Array.from(chunk)); });
        const envelope = JSON.stringify({ passphrase, body: Buffer.concat(parts).toString('base64') });
        await writeFile(path, envelope, 'utf8');
      }
      export async function openRecoveryFile(encPath, plainPath, passphrase) {
        const envelope = JSON.parse(await readFile(encPath, 'utf8'));
        if (envelope.passphrase !== passphrase) throw new Error('WRONG_PASSPHRASE');
        await writeFile(plainPath, Buffer.from(envelope.body, 'base64'));
      }
    `,
    '../../../platform/network/HttpExecuteHost': `
      export class HttpExecuteHost {
        static instance = {
          async executeWebDav(_baseUrl, descriptor, _limit, _cancelled, _tls, binaryBody) {
            const p = globalThis.__webdavMidUploadProbe;
            const method = descriptor.method;
            const pathname = new URL(descriptor.url).pathname;
            if (method === 'PROPFIND') {
              const children = [...p.remoteFiles.keys()]
                .filter((k) => k.startsWith(pathname) && !k.slice(pathname.length).includes('/'))
                .map((href) => ({ href, contentLength: p.remoteFiles.get(href)?.length }));
              return {
                status: 207,
                bytes: new TextEncoder().encode(JSON.stringify(children)),
                headers: {},
                finalUrl: descriptor.url,
              };
            }
            if (method === 'HEAD') {
              const existing = p.remoteFiles.get(pathname);
              return existing === undefined
                ? { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url }
                : { status: 200, bytes: new Uint8Array(0), headers: { 'content-length': String(existing.length) }, finalUrl: descriptor.url };
            }
            if (method === 'MKCOL') {
              return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
            }
            if (method === 'GET') {
              const existing = p.remoteFiles.get(pathname);
              return existing === undefined
                ? { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url }
                : { status: 200, bytes: existing, headers: {}, finalUrl: descriptor.url };
            }
            if (method === 'PUT') {
              if (p.onBeforePut) {
                await p.onBeforePut(pathname);
              }
              p.putPaths.push(pathname);
              const bookMatch = /\\/books\\/([a-f0-9]{64})\\//.exec(pathname);
              if (bookMatch) {
                p.bookPutCounts.set(bookMatch[1], (p.bookPutCounts.get(bookMatch[1]) ?? 0) + 1);
              }
              if (pathname.includes('/backups/')) {
                p.metaPutPaths.push(pathname);
              }
              p.remoteFiles.set(pathname, Uint8Array.from(binaryBody ?? []));
              return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
            }
            return { status: 500, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
          },
        };
      }
    `,
  },
});

const {
  readWebDavAutoBackupState,
  readWebDavIncludeOriginals,
  setWebDavAutoBackupFrequency,
  setWebDavIncludeOriginals,
} = await import('../../entry/src/main/ets/features/sync/application/WebDavAutoBackupPreferences.ts');
const { SyncLibraryBackupCoordinator } =
  await import('../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts');
hooks.deregister();

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function resetProbe(): void {
  probe.remoteFiles.clear();
  probe.putPaths.length = 0;
  probe.bookPutCounts.clear();
  probe.metaPutPaths.length = 0;
  probe.onBeforePut = undefined;
}

interface SyntheticFixture {
  filesDir: string;
  appContext: never;
  book1Sha: string;
  book2Sha: string;
  createOwner: (libraryId?: string) => {
    live: boolean;
    getUIAbilityContext: () => { filesDir: string; getApplicationContext: () => never };
    readLibraryBackupIdentity: () => Promise<{ libraryId: string; writerInstanceId: string }>;
    request: (cmd: string, args: Record<string, unknown>) => Promise<{ data: Record<string, unknown> }>;
  };
  createRecovery: (books: Array<{ sha256: string; path: string; byteLength: number }>, libraryId?: string) => {
    captureForWebDav: () => Promise<Record<string, unknown>>;
  };
  defaultState: () => {
    config: {
      url: string;
      directory: string;
      user: string;
      password: string;
      backupPassword: string;
      allowInsecureTls: boolean;
    };
    saveOperationId: string;
    savePayloadHash: string;
  };
}

async function createSyntheticFixture(prefix: string): Promise<SyntheticFixture> {
  resetStrictHarmonyPreferences();
  resetProbe();
  const filesDir = await mkdtemp(join(tmpdir(), prefix));
  const book1Path = join(filesDir, 'book-1.epub');
  const book2Path = join(filesDir, 'book-2.epub');
  const book1Bytes = new TextEncoder().encode('synthetic-book-1-payload');
  const book2Bytes = new TextEncoder().encode('synthetic-book-2-payload');
  await writeFile(book1Path, book1Bytes);
  await writeFile(book2Path, book2Bytes);
  const book1Sha = sha256(book1Bytes);
  const book2Sha = sha256(book2Bytes);
  const appContext = { filesDir } as never;

  return {
    filesDir,
    appContext,
    book1Sha,
    book2Sha,
    createOwner: (libraryId = 'lib-1') => ({
      live: true,
      getUIAbilityContext: () => ({
        filesDir,
        getApplicationContext: () => appContext,
      }),
      readLibraryBackupIdentity: async () => ({
        libraryId,
        writerInstanceId: `writer-${libraryId}`,
      }),
      request: async (cmd: string, args: Record<string, unknown>) => {
        if (cmd === 'sync.webdav.directory.list.plan') {
          const baseUrl = String(args['baseUrl'] ?? 'https://dav.invalid');
          const dir = String(args['directory'] ?? '');
          return {
            data: {
              request: {
                method: 'PROPFIND',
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
          const parsed = typeof args['content'] === 'string'
            ? JSON.parse(args['content']) as { books?: string[] }
            : undefined;
          const books = Array.isArray(parsed?.books) ? parsed.books : [];
          return {
            data: {
              localOriginals: books.map((sha) => ({
                bookId: `local:${sha}`,
                original: { sha256: sha, byteLength: 24, sourceFormat: 'epub' },
              })),
            },
          };
        }
        throw new Error(`Unexpected runtime RPC: ${cmd}`);
      },
    }),
    createRecovery: (books, libraryId = 'lib-1') => ({
      captureForWebDav: async () => ({
        kind: 'metadata',
        libraryId,
        packageSha256: sha256(new TextEncoder().encode(`pkg-${libraryId}`)),
        businessSha256: sha256(new TextEncoder().encode(`biz-${libraryId}`)),
        books: books.map((b) => ({
          sha256: b.sha256,
          sourceFormat: 'epub',
          path: b.path,
          byteLength: b.byteLength,
        })),
        content: JSON.stringify({ libraryId, books: books.map((b) => b.sha256) }),
      }),
    }),
    defaultState: () => ({
      config: {
        url: 'https://dav.invalid',
        directory: '/ReaderBackup',
        user: 'u',
        password: 'p',
        backupPassword: 'backup-secret-passphrase',
        allowInsecureTls: false,
      },
      saveOperationId: '11111111-1111-4111-8111-111111111111',
      savePayloadHash: 'a'.repeat(64),
    }),
  };
}

test('Mid-upload probe (1): disabling includeOriginals while book-1 upload is in-flight keeps effectiveIncludeOriginals latched for current run while persisting false for next run', async (t) => {
  const fx = await createSyntheticFixture('reader-mid-upload-inc-');
  t.after(() => rm(fx.filesDir, { recursive: true, force: true }));

  await setWebDavAutoBackupFrequency(fx.appContext, 'onBackground');
  await setWebDavIncludeOriginals(fx.appContext, true);

  const book1Path = join(fx.filesDir, 'book-1.epub');
  const book2Path = join(fx.filesDir, 'book-2.epub');
  const book1Size = 'synthetic-book-1-payload'.length;
  const book2Size = 'synthetic-book-2-payload'.length;

  const book1Stalled = Promise.withResolvers<void>();
  const releaseBook1 = Promise.withResolvers<void>();
  probe.onBeforePut = async (pathname) => {
    if (pathname.includes(`/books/${fx.book1Sha}/`) && pathname.endsWith('/part-000.bin')) {
      book1Stalled.resolve();
      await releaseBook1.promise;
    }
  };

  const owner = fx.createOwner();
  const state = fx.defaultState();
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() { return state; },
  };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const recovery = fx.createRecovery([
    { sha256: fx.book1Sha, path: book1Path, byteLength: book1Size },
    { sha256: fx.book2Sha, path: book2Path, byteLength: book2Size },
  ]);

  const runPromise = coordinator.runAutoLibraryBackup('background', recovery as never, () => true);
  await book1Stalled.promise;

  // Toggle includeOriginals=false while book-1 PUT is stalled in-flight.
  await setWebDavIncludeOriginals(fx.appContext, false);
  assert.equal(await readWebDavIncludeOriginals(fx.appContext), false);

  releaseBook1.resolve();
  const outcome = await runPromise;

  // Observed production contract in SyncLibraryBackupCoordinator.executeCapture:
  // effectiveIncludeOriginals is latched before the book-upload loop, so book-2 and metadata publish complete with includeOriginals=true.
  assert.equal(outcome, 'exported');
  assert.ok((probe.bookPutCounts.get(fx.book1Sha) ?? 0) >= 2, 'book-1 chunk and manifest must be uploaded');
  assert.ok((probe.bookPutCounts.get(fx.book2Sha) ?? 0) >= 2, 'book-2 chunk and manifest are also uploaded in current latched run');
  assert.equal(probe.metaPutPaths.length, 1, 'metadata zip is published');
  const persisted = await readWebDavAutoBackupState(fx.appContext);
  assert.equal(persisted.lastIncludeOriginals, true, 'completed run records latched effectiveIncludeOriginals=true');
  assert.equal(await readWebDavIncludeOriginals(fx.appContext), false, 'preference remains false for subsequent runs');
});

test('Mid-upload probe (2): account/provider change while book-1 upload is in-flight blocks book-2 and metadata publish with providerChanged', async (t) => {
  const fx = await createSyntheticFixture('reader-mid-upload-provider-');
  t.after(() => rm(fx.filesDir, { recursive: true, force: true }));

  await setWebDavAutoBackupFrequency(fx.appContext, 'onBackground');
  await setWebDavIncludeOriginals(fx.appContext, true);

  const book1Path = join(fx.filesDir, 'book-1.epub');
  const book2Path = join(fx.filesDir, 'book-2.epub');
  const book1Size = 'synthetic-book-1-payload'.length;
  const book2Size = 'synthetic-book-2-payload'.length;

  const book1Stalled = Promise.withResolvers<void>();
  const releaseBook1 = Promise.withResolvers<void>();
  probe.onBeforePut = async (pathname) => {
    if (pathname.includes(`/books/${fx.book1Sha}/`) && pathname.endsWith('/part-000.bin')) {
      book1Stalled.resolve();
      await releaseBook1.promise;
    }
  };

  let currentState = fx.defaultState();
  const owner = fx.createOwner();
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() { return currentState; },
  };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const recovery = fx.createRecovery([
    { sha256: fx.book1Sha, path: book1Path, byteLength: book1Size },
    { sha256: fx.book2Sha, path: book2Path, byteLength: book2Size },
  ]);

  const backupPromise = coordinator.backupLibrary(recovery as never, true, () => true);
  await book1Stalled.promise;

  // Switch provider/account credentials mid-upload.
  currentState = {
    ...fx.defaultState(),
    config: { ...fx.defaultState().config, url: 'https://other-dav.invalid' },
    saveOperationId: '22222222-2222-4222-8222-222222222222',
    savePayloadHash: 'b'.repeat(64),
  };
  releaseBook1.resolve();

  const result = await backupPromise;
  assert.equal(result.state, 'providerChanged');
  assert.equal(probe.bookPutCounts.get(fx.book1Sha), 1, 'only already-dispatched book-1 part PUT occurred before assertCurrent tripped');
  assert.equal(probe.bookPutCounts.get(fx.book2Sha) ?? 0, 0, 'book-2 upload must be blocked after provider change');
  assert.equal(probe.metaPutPaths.length, 0, 'metadata publish must be blocked after provider change');
});

test('Mid-upload probe (3): external current() returning false mid-upload cancels subsequent book-2 and metadata writes after book-1 settles', async (t) => {
  const fx = await createSyntheticFixture('reader-mid-upload-cancel-');
  t.after(() => rm(fx.filesDir, { recursive: true, force: true }));

  await setWebDavAutoBackupFrequency(fx.appContext, 'onBackground');
  await setWebDavIncludeOriginals(fx.appContext, true);

  const book1Path = join(fx.filesDir, 'book-1.epub');
  const book2Path = join(fx.filesDir, 'book-2.epub');
  const book1Size = 'synthetic-book-1-payload'.length;
  const book2Size = 'synthetic-book-2-payload'.length;

  const book1Stalled = Promise.withResolvers<void>();
  const releaseBook1 = Promise.withResolvers<void>();
  probe.onBeforePut = async (pathname) => {
    if (pathname.includes(`/books/${fx.book1Sha}/`) && pathname.endsWith('/part-000.bin')) {
      book1Stalled.resolve();
      await releaseBook1.promise;
    }
  };

  let isCurrent = true;
  const owner = fx.createOwner();
  const state = fx.defaultState();
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() { return state; },
  };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const recovery = fx.createRecovery([
    { sha256: fx.book1Sha, path: book1Path, byteLength: book1Size },
    { sha256: fx.book2Sha, path: book2Path, byteLength: book2Size },
  ]);

  const runPromise = coordinator.runAutoLibraryBackup('background', recovery as never, () => isCurrent);
  await book1Stalled.promise;

  // Revoke external admission mid-upload.
  isCurrent = false;
  releaseBook1.resolve();

  const outcome = await runPromise;
  assert.equal(outcome, 'skipped', 'runAutoLibraryBackup maps cancelled result to skipped');
  assert.equal(probe.bookPutCounts.get(fx.book1Sha), 1, 'already-dispatched book-1 PUT completed before post-request assertCurrent');
  assert.equal(probe.bookPutCounts.get(fx.book2Sha) ?? 0, 0, 'book-2 upload must be cancelled');
  assert.equal(probe.metaPutPaths.length, 0, 'metadata publish must be cancelled');
  assert.equal((await readWebDavAutoBackupState(fx.appContext)).lastSuccessAt, 0, 'cancelled run must not record backup success');
});

test('Mid-upload probe (4): library switch (!isOwner()) mid-upload cancels remaining uploads cleanly and lets next library run uncorrupted', async (t) => {
  const fx = await createSyntheticFixture('reader-mid-upload-switch-');
  t.after(() => rm(fx.filesDir, { recursive: true, force: true }));

  await setWebDavAutoBackupFrequency(fx.appContext, 'onBackground');
  await setWebDavIncludeOriginals(fx.appContext, true);

  const book1Path = join(fx.filesDir, 'book-1.epub');
  const book2Path = join(fx.filesDir, 'book-2.epub');
  const book1Size = 'synthetic-book-1-payload'.length;
  const book2Size = 'synthetic-book-2-payload'.length;

  const book1Stalled = Promise.withResolvers<void>();
  const releaseBook1 = Promise.withResolvers<void>();
  probe.onBeforePut = async (pathname) => {
    if (pathname.includes(`/books/${fx.book1Sha}/`) && pathname.endsWith('/part-000.bin')) {
      book1Stalled.resolve();
      await releaseBook1.promise;
    }
  };

  const owner1 = fx.createOwner('lib-1');
  const state = fx.defaultState();
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() { return state; },
  };
  const coordinator1 = new SyncLibraryBackupCoordinator(owner1 as never, credentials as never);
  const recovery1 = fx.createRecovery([
    { sha256: fx.book1Sha, path: book1Path, byteLength: book1Size },
    { sha256: fx.book2Sha, path: book2Path, byteLength: book2Size },
  ], 'lib-1');

  let recordedAttemptAt: number | undefined;
  const run1 = coordinator1.runAutoLibraryBackup(
    'background',
    recovery1 as never,
    () => true,
    undefined,
    (at) => { recordedAttemptAt = at; },
  );
  await book1Stalled.promise;

  // Simulate library switch retiring owner1.
  owner1.live = false;
  releaseBook1.resolve();

  const outcome1 = await run1;
  assert.equal(outcome1, 'skipped');
  assert.equal(SyncLibraryBackupCoordinator.isOperationActive(owner1 as never), false);
  assert.equal(probe.bookPutCounts.get(fx.book2Sha) ?? 0, 0, 'book-2 from retired library must not upload');
  assert.equal(probe.metaPutPaths.length, 0, 'retired library must not publish metadata zip');
  assert.equal((await readWebDavAutoBackupState(fx.appContext)).lastSuccessAt, 0);

  // Next library owner runs cleanly on the same transport without interference or corruption.
  probe.onBeforePut = undefined;
  probe.putPaths.length = 0;
  probe.bookPutCounts.clear();
  probe.metaPutPaths.length = 0;

  const owner2 = fx.createOwner('lib-2');
  const coordinator2 = new SyncLibraryBackupCoordinator(owner2 as never, credentials as never);
  const recovery2 = fx.createRecovery([
    { sha256: fx.book2Sha, path: book2Path, byteLength: book2Size },
  ], 'lib-2');

  const outcome2 = await coordinator2.runAutoLibraryBackup('background', recovery2 as never, () => true, recordedAttemptAt);
  assert.equal(outcome2, 'exported');
  assert.ok((probe.bookPutCounts.get(fx.book2Sha) ?? 0) >= 2);
  assert.equal(probe.metaPutPaths.length, 1);
});
