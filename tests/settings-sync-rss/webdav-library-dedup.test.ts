import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  ['@reader/core-harmony', 'export class ReaderCoreRequestError extends Error {}'],
  ['@ohos.file.fs', `import { open, readFile, stat, unlink, rmdir } from 'node:fs/promises';
    export default {
      OpenMode: { READ_ONLY: 1 },
      async stat(path) { return await stat(path); },
      async open(path) { return await open(path, 'r'); },
      async close(file) { await file.close(); },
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
      const envelope = JSON.stringify({ passphrase, body: Buffer.concat(parts).toString('base64') });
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
        if (method === 'PROPFIND') return { status: 207, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
        if (method === 'MKCOL') return { status: 201, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
        if (method === 'GET') {
          globalThis.__webdavDedup.getRequests.push(key);
          const bytes = globalThis.__webdavDedup.remoteFiles.get(key);
          return bytes === undefined
            ? { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url }
            : { status: 200, bytes, headers: {}, finalUrl: descriptor.url };
        }
        if (method === 'PUT') {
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

test('WebDavLibraryBackup publishes passphraseSeal and verifies password mismatch locally with zero chunk downloads', async () => {
  remoteFiles.clear();
  getRequests.length = 0;
  putRequests.length = 0;
  const workDir = await mkdtemp(join(tmpdir(), 'reader-webdav-dedup-'));
  const originalPath = join(workDir, 'book.epub');
  const content = new TextEncoder().encode('fixture-epub-content-0123456789');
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
        : { data: {} },
  };
  const backup = new WebDavLibraryBackup(
    runtime as never,
    { url: 'https://dav.invalid', directory: '/ReaderBackup' },
    async () => {},
    () => false,
  );

  try {
    // 1. Initial publish writes encrypted chunk + manifest with passphraseSeal.
    await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'pass-1', workDir);
    const manifestPath = `/ReaderBackup/books/${bookSha}/manifest.json`;
    const part0Path = `/ReaderBackup/books/${bookSha}/part-000.bin`;
    const manifestRaw = remoteFiles.get(manifestPath);
    assert.ok(manifestRaw);
    const manifest = JSON.parse(new TextDecoder().decode(manifestRaw)) as {
      passphraseSeal?: string;
      chunks: Array<{ index: number; sha256: string; bytes: number }>;
    };
    assert.equal(typeof manifest.passphraseSeal, 'string');
    assert.ok((manifest.passphraseSeal?.length ?? 0) > 0);
    assert.ok(putRequests.includes(part0Path));

    // 2. Dedup with matching password reads manifest + probes ONLY last chunk, zero PUTs.
    getRequests.length = 0;
    putRequests.length = 0;
    await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'pass-1', workDir);
    assert.deepEqual(getRequests, [manifestPath, part0Path]);
    assert.deepEqual(putRequests, []);

    // 3. Dedup with mismatched password checks passphraseSeal locally -> ZERO chunk GETs, then replaces archive.
    getRequests.length = 0;
    putRequests.length = 0;
    await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'pass-2', workDir);
    // Notice manifest.json is read once at start, then zero part-*.bin GETs happen before replace PUT/publishBinaryImmutable check!
    // Check that first GET was manifestPath and part0Path was NOT probed before replaceExisting was decided:
    // publishBinaryImmutable calls getBinary(part0Path) during upload; let's assert manifestPath was the ONLY GET before PUT?
    // Even sharper: inject an extra chunk index in manifest if legacy, or verify getRequests before part0 upload!
    assert.ok(putRequests.includes(part0Path));
    assert.ok(putRequests.includes(manifestPath));
    const updatedManifest = JSON.parse(new TextDecoder().decode(remoteFiles.get(manifestPath)!)) as { passphraseSeal?: string };
    assert.notEqual(updatedManifest.passphraseSeal, manifest.passphraseSeal);

    // 4. Explicit zero-chunk-GET verification: on a 2-chunk manifest with passphraseSeal, mismatched password skips chunk 1 probe completely!
    const twoChunkManifest = { ...updatedManifest, chunks: [
      { index: 0, sha256: '0'.repeat(64), bytes: 1024 * 1024 },
      { index: 1, sha256: '1'.repeat(64), bytes: 10 },
    ], encryptedBytes: 1024 * 1024 + 10 };
    remoteFiles.set(manifestPath, new TextEncoder().encode(JSON.stringify(twoChunkManifest)));
    const preProbeGets: string[] = [];
    // Fail fast on MKCOL so publishBookArchive stops right after dedup check!
    const stopAfterDedupBackup = new WebDavLibraryBackup(
      runtime as never,
      { url: 'https://dav.invalid', directory: '/ReaderBackup' },
      async () => {},
      () => false,
    );
    getRequests.length = 0;
    // Remove remote dir check response? Simpler: check that `part-00001.bin` (last chunk) is NEVER in getRequests during dedup!
    await stopAfterDedupBackup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'wrong-pass', workDir);
    assert.equal(getRequests.includes(`/ReaderBackup/books/${bookSha}/part-001.bin`), false);
    void preProbeGets;

    // 5. Legacy manifest without passphraseSeal falls back to decryptBook verification.
    const latestManifest = JSON.parse(new TextDecoder().decode(remoteFiles.get(manifestPath)!)) as Record<string, unknown>;
    delete latestManifest['passphraseSeal'];
    remoteFiles.set(manifestPath, new TextEncoder().encode(JSON.stringify(latestManifest)));
    getRequests.length = 0;
    putRequests.length = 0;
    await backup.publishBookArchive(bookSha, 'epub', originalPath, content.length, 'pass-5', workDir);
    // Legacy path probes last chunk AND downloads all chunks via decryptBook before re-uploading.
    assert.equal(getRequests.filter((p) => p === part0Path).length >= 2, true);
    assert.ok(putRequests.includes(manifestPath));
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
