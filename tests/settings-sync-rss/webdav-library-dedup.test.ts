import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const remoteFiles = new Map<string, Uint8Array>();
const getRequests: string[] = [];
const putRequests: string[] = [];

const shim = new Map([
  ['@ohos.url', `class HarmonyURL extends URL {
    static parseURL(raw, base) { return new HarmonyURL(raw, base); }
  }
  export default { URL: HarmonyURL };`],
  ['@ohos.file.fs', `import { open, readFile, stat, unlink, rmdir } from 'node:fs/promises';
    export default {
      OpenMode: { READ_ONLY: 1 },
      async stat(path) { return await stat(path); },
      async open(path) { const f=await open(path, 'r'); return {fd:f}; },
      async close(file) { await file.fd.close(); },
      async read(fd, buffer) {
        const buf = Buffer.from(buffer);
        const res = await fd.read(buf, 0, buf.length, null);
        return res.bytesRead;
      },
      async unlink(path) { await unlink(path); },
      async rmdir(path) { await rmdir(path); },
    };`],
  ['../../../platform/backup/LocalRecoveryFile', `import { createHash } from 'node:crypto';
    import { readFile, writeFile } from 'node:fs/promises';
    export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
    export function recoveryUtf8(text) { return new TextEncoder().encode(text); }
    export function recoveryText(bytes) { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    export async function recoveryReserve() {}
    export async function recoveryDigest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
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
    export async function compressToZip() { throw new Error('unused'); }
    export async function decompressFromZip() { throw new Error('unused'); }
    export function zipOriginalSize() { return 0; }
    export async function sealRecoveryFile(path, passphrase, contents) {
      const parts = [];
      await contents(async (chunk) => { parts.push(Uint8Array.from(chunk)); });
      const envelope = JSON.stringify({ nonce: crypto.randomUUID(), passphrase, body: Buffer.concat(parts).toString('base64') });
      await writeFile(path, envelope, 'utf8');
    }
    export async function openRecoveryFile(encPath, plainPath, passphrase) {
      const envelope = JSON.parse(await readFile(encPath, 'utf8'));
      if (envelope.passphrase !== passphrase) throw new Error('WRONG_PASSPHRASE');
      await writeFile(plainPath, Buffer.from(envelope.body, 'base64'));
    }`],
  ['../../../platform/network/HttpExecuteHost', `export class HttpExecuteHost {
    static instance = {
      async executeWebDav(_baseUrl, descriptor, _limit, _cancelled, _tls, binaryBody) {
        const method = descriptor.method;
        const url = new URL(descriptor.url);
        const key = url.pathname;
        if (method === 'PROPFIND') return { status: 207, bytes: new TextEncoder().encode(JSON.stringify([...globalThis.__webdavDedup.remoteFiles.keys()].filter(p => p.startsWith(key) && !p.slice(key.length).includes('/')).map(href=>({href, contentLength: globalThis.__webdavDedup.remoteFiles.get(href)?.length, lastModified: globalThis.__webdavDedup.remoteMtimes?.get(href)})))), headers: {}, finalUrl: descriptor.url };
        if (method === 'HEAD') {
          const bytes = globalThis.__webdavDedup.remoteFiles.get(key);
          return bytes === undefined
            ? { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url }
            : { status: 200, bytes: new Uint8Array(0), headers: { 'content-length': String(bytes.length) }, finalUrl: descriptor.url };
        }
        if (method === 'MKCOL') return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
        if (method === 'GET') {
          globalThis.__webdavDedup.getRequests.push(key);
          const bytes = globalThis.__webdavDedup.remoteFiles.get(key);
          return bytes === undefined
            ? { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url }
            : { status: 200, bytes, headers: {}, finalUrl: descriptor.url };
        }
        if (method === 'PUT') {
          if (globalThis.__webdavCutAt && key.endsWith(globalThis.__webdavCutAt)) throw new Error('network interrupted');
          globalThis.__webdavDedup.putRequests.push(key);
          globalThis.__webdavDedup.remoteFiles.set(key, Uint8Array.from(binaryBody ?? []));
          return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
        }
        return { status: 500, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
      },
    };
  }`],
]);

(globalThis as Record<string, unknown>).__webdavDedup = {
  remoteFiles,
  getRequests,
  putRequests,
};

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const adapter = shim.get(specifier);
    return adapter === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(adapter)}`, shortCircuit: true };
  },
});

const { WebDavLibraryBackup } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavLibraryBackup.ts');
hooks.deregister();

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

test('WebDavLibraryBackup keeps immutable originals across interrupted upload and password changes, retaining v3 reads', async () => {
  remoteFiles.clear();
  getRequests.length = 0;
  putRequests.length = 0;
  const workDir = await mkdtemp(join(tmpdir(), 'reader-webdav-dedup-'));
  const originalPath = join(workDir, 'book.epub');
  const content = new Uint8Array(1100 * 1024);
  for (let offset = 0; offset < content.length; offset += 1) content[offset] = offset % 251;
  await writeFile(originalPath, content);
  const bookSha = sha256(content);
  const runtime = {
    request: async (cmd: string, args: { baseUrl?: string; directory?: string }) =>
      cmd === 'sync.webdav.directory.list.plan'
        ? {
          data: {
            request: {
              method: 'PROPFIND',
              url: `${args.baseUrl ?? 'https://dav.invalid'}${args.directory === '/' ? '' : (args.directory ?? '')}/`,
            },
          },
        }
        : { data: {resources:JSON.parse((args as {response:{body:string}}).response.body)} },
  };
  const backup = new WebDavLibraryBackup(
    runtime as never,
    { url: 'https://dav.invalid', directory: '/ReaderBackup' },
    undefined, async () => {}, () => false,
  );

  try {
    const first = await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'first', workDir);
    const initialObjects = new Map(remoteFiles);
    getRequests.length = 0;
    await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'another passphrase', workDir);
    for (const [path, bytes] of initialObjects) assert.deepEqual(remoteFiles.get(path), bytes, path);
    assert.match(first, /^[a-f0-9]{64}$/);
    const versionDir = `/ReaderBackup/books/${bookSha}/versions`;
    assert.ok(!getRequests.some(path => path.startsWith(`${versionDir}/${first}/part-`)),
      'a different password must be rejected by the saved local seal before reading old remote chunks');
    const firstBytes = new Map(remoteFiles);
    assert.ok(firstBytes.has(`${versionDir}/${first}.json`));
    getRequests.length = 0;
    putRequests.length = 0;
    assert.equal(await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'first', workDir), first);
    assert.deepEqual(putRequests, []);
    assert.ok(!getRequests.some(path => path.includes('/part-')),
      'chunk dedup must verify via PROPFIND/HEAD without GETting part-*.bin chunks');

    (globalThis as Record<string, unknown>).__webdavCutAt = '/part-001.bin';
    await assert.rejects(() => backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'second', workDir));
    (globalThis as Record<string, unknown>).__webdavCutAt = undefined;
    const abandoned = [...remoteFiles.keys()].filter(path => !firstBytes.has(path));
    assert.equal(abandoned.length, 1);
    assert.ok(abandoned[0].endsWith('/part-000.bin'));
    const second = await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'second', workDir);
    assert.notEqual(second, first);
    for (const [key, bytes] of firstBytes) assert.deepEqual(remoteFiles.get(key), bytes);
    const dest = join(workDir, 'read-back.epub');
    for (const [revision, password] of [[first,'first'],[second,'second']]) {
      assert.equal(await backup.downloadBookArchive(bookSha, dest, content.length, password, workDir, revision), true);
      assert.deepEqual(await readFile(dest),Buffer.from(content));
    }
    // Pre-versioned metadata retains its original unversioned v3 manifest and chunks.
    const manifest = JSON.parse(new TextDecoder().decode(remoteFiles.get(`${versionDir}/${first}.json`)!));
    manifest.version = 3;
    delete manifest.passphraseSeal;
    remoteFiles.set(`/ReaderBackup/books/${bookSha}/manifest.json`, new TextEncoder().encode(JSON.stringify(manifest)));
    for (const chunk of manifest.chunks) {
      const name = 'part-' + String(chunk.index).padStart(3, '0') + '.bin';
      remoteFiles.set(`/ReaderBackup/books/${bookSha}/${name}`, remoteFiles.get(`${versionDir}/${first}/${name}`)!);
    }
    assert.equal(await backup.downloadBookArchive(bookSha, dest, content.length, 'first', workDir), true);
    assert.deepEqual(await readFile(dest), Buffer.from(content));
    remoteFiles.delete(`${versionDir}/${second}.json`);
    await assert.rejects(
      () => backup.downloadBookArchive(bookSha, dest, content.length, 'second', workDir, second),
      { reason: 'corrupt' },
    );
    assert.equal(await backup.downloadBookArchive(bookSha, dest, content.length, 'first', workDir, first), true);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('N07e WebDavLibraryBackup accepts UTC Z and legacy backup names and sorts ties by lastModified', async () => {
  remoteFiles.clear();
  getRequests.length = 0;
  putRequests.length = 0;
  const remoteMtimes = new Map<string, string | number>();
  (globalThis as Record<string, unknown>).__webdavDedup = {
    remoteFiles,
    remoteMtimes,
    getRequests,
    putRequests,
  };

  const runtime = {
    request: async (cmd: string, args: Record<string, unknown>) =>
      cmd === 'sync.webdav.directory.list.plan'
        ? {
          data: {
            request: {
              method: 'PROPFIND',
              url: `${args.baseUrl ?? 'https://dav.invalid'}${args.directory === '/' ? '' : (args.directory ?? '')}/`,
            },
          },
        }
        : { data: { resources: JSON.parse((args as { response: { body: string } }).response.body) } },
  };
  const backup = new WebDavLibraryBackup(
    runtime as never,
    { url: 'https://dav.invalid', directory: '/ReaderBackup' },
    undefined,
    async () => {},
    () => false,
  );

  // Use same nominal UTC second with _000Z vs no-ms Z broken by lastModified, plus older UTC Z.
  const newerByMtime = '/ReaderBackup/backups/reader-backup-2026-12-08_10-00-00_000Z.zip';
  const sameTsOlderMtime = '/ReaderBackup/backups/reader-backup-2026-12-08_10-00-00Z.zip';
  const legacyNoZ = '/ReaderBackup/backups/reader-backup-2025-11-08_09-00-00.zip';
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]);
  remoteFiles.set(sameTsOlderMtime, zipBytes);
  remoteMtimes.set(sameTsOlderMtime, '2026-12-08T10:00:01Z');
  remoteFiles.set(newerByMtime, zipBytes);
  remoteMtimes.set(newerByMtime, '2026-12-08T10:00:09Z');
  remoteFiles.set(legacyNoZ, zipBytes);
  remoteMtimes.set(legacyNoZ, 1762592400000);

  const archives = await backup.listArchives();
  assert.deepEqual(
    archives.map((row) => ({ fileName: row.fileName, canDelete: row.canDelete })),
    [
      { fileName: 'reader-backup-2026-12-08_10-00-00_000Z.zip', canDelete: false },
      { fileName: 'reader-backup-2026-12-08_10-00-00Z.zip', canDelete: true },
      { fileName: 'reader-backup-2025-11-08_09-00-00.zip', canDelete: true },
    ],
  );
  delete ((globalThis as Record<string, unknown>).__webdavDedup as Record<string, unknown>).remoteMtimes;
});

test('WebDavLibraryBackup listArchives matches UTF-8 and lowercase percent-encoded collection paths', async () => {
  remoteFiles.clear();
  getRequests.length = 0;
  putRequests.length = 0;

  const runtime = {
    request: async (cmd: string, args: Record<string, unknown>) =>
      cmd === 'sync.webdav.directory.list.plan'
        ? {
          data: {
            request: {
              method: 'PROPFIND',
              url: `${args.baseUrl ?? 'https://dav.invalid'}${args.directory ?? ''}/`,
            },
          },
        }
        : { data: { resources: JSON.parse((args as { response: { body: string } }).response.body) } },
  };
  const backup = new WebDavLibraryBackup(
    runtime as never,
    { url: 'https://dav.invalid', directory: '/ReaderBackup/中文' },
    undefined,
    async () => {},
    () => false,
  );
  const archiveName = 'reader-backup-2026-12-08_11-00-00Z.zip';
  const lowercaseHref = `/ReaderBackup/%e4%b8%ad%e6%96%87/backups/${archiveName}`;
  remoteFiles.set(lowercaseHref, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]));
  // Ensure mock PROPFIND includes lowercase-percent-encoded key for /ReaderBackup/中文/backups/.
  const prevOnPropfind = (globalThis as Record<string, unknown>).__webdavDedup;
  assert.ok(prevOnPropfind);
  remoteFiles.set(`/ReaderBackup/中文/backups/${archiveName}`, new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]));
  // Test parsing via direct runtime multistatus response containing lowercase %e4%b8%ad%e6%96%87.
  const utf8Runtime = {
    request: async (cmd: string, args: Record<string, unknown>) =>
      cmd === 'sync.webdav.directory.list.plan'
        ? { data: { request: { method: 'PROPFIND', url: `${args.baseUrl ?? 'https://dav.invalid'}/ReaderBackup/中文/backups/` } } }
        : { data: { resources: [{ href: lowercaseHref, contentLength: 6 }] } },
  };
  const utf8Backup = new WebDavLibraryBackup(
    utf8Runtime as never,
    { url: 'https://dav.invalid', directory: '/ReaderBackup/中文' },
    undefined,
    async () => {},
    () => false,
  );
  const archives = await utf8Backup.listArchives();
  assert.equal(archives.length, 1);
  assert.equal(archives[0].fileName, archiveName);
});
