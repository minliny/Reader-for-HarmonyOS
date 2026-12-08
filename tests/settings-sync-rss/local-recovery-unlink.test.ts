import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { LOCAL_RECOVERY_ENCRYPTED_MAGIC, LOCAL_RECOVERY_PLAIN_MAGIC } from '../../entry/src/main/ets/common/LocalRecoveryFormat.ts';

const files = new Map<string, Uint8Array>();
const symlinks = new Set<string>();
const nonRegularFiles = new Set<string>();
const unlinked: string[] = [];
const openCalls: string[] = [];
const handles = new Map<number, { path: string; pos: number; buf: number[] }>();
let nextFd = 10;

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@ohos.app.ability.common' || specifier === '@ohos.file.picker' ||
      specifier === '@ohos.file.statvfs' || specifier === '@ohos.zlib') {
      return { url: 'data:text/javascript,export default {}', shortCircuit: true };
    }
    if (specifier === '@ohos.util') {
      return {
        url: 'data:text/javascript,' + encodeURIComponent(`
          export default {
            TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
            TextDecoder: { create() { const d = new globalThis.TextDecoder('utf-8', { fatal: true }); return { decodeToString(b) { return d.decode(b); } }; } },
          };
        `),
        shortCircuit: true,
      };
    }
    if (specifier === '../ReaderDocumentPickerActivity') {
      return { url: 'data:text/javascript,export class ReaderDocumentPickerActivity {}', shortCircuit: true };
    }
    if (specifier === '../../common/diagnostics/ReaderVmJourneyDocuments') {
      return {
        url: 'data:text/javascript,export function readerVmJourneyDocumentsEnabled() { return false; } export function readerVmJourneyRecoveryDocument() {}',
        shortCircuit: true,
      };
    }
    if (specifier === '@ohos.file.fs') {
      (globalThis as Record<string, unknown>).__localRecoveryFsTest = { files, symlinks, nonRegularFiles, unlinked, openCalls, handles, nextFdRef: () => nextFd++ };
      return {
        url: 'data:text/javascript,' + encodeURIComponent(`
          const state = globalThis.__localRecoveryFsTest;
          export default {
            OpenMode: { READ_ONLY: 0, WRITE_ONLY: 1, READ_WRITE: 2, CREATE: 4, TRUNC: 8 },
            WhenceType: { SEEK_SET: 0, SEEK_END: 2 },
            async lstat(p) {
              if (!state.files.has(p) && !state.symlinks.has(p) && !state.nonRegularFiles.has(p)) throw new Error('ENOENT:' + p);
              return {
                isSymbolicLink: () => state.symlinks.has(p),
                isFile: () => !state.symlinks.has(p) && !state.nonRegularFiles.has(p),
              };
            },
            async stat(fdOrPath) {
              if (typeof fdOrPath !== 'number') {
                throw new Error('TOCTOU_PRE_OPEN_PATH_STAT_FORBIDDEN:' + fdOrPath);
              }
              const handle = state.handles.get(fdOrPath);
              if (!handle) throw new Error('EBADF:' + fdOrPath);
              return {
                size: handle.buf.length,
                isFile: () => !state.nonRegularFiles.has(handle.path),
              };
            },
            async open(p, mode) {
              state.openCalls.push(p);
              const fd = state.nextFdRef();
              if (mode === 0) {
                const data = state.files.get(p);
                if (!data) throw new Error('ENOENT:' + p);
                state.handles.set(fd, { path: p, pos: 0, buf: Array.from(data) });
              } else {
                state.handles.set(fd, { path: p, pos: 0, buf: [] });
              }
              return { fd };
            },
            async lseek(fd, offset, whence) {
              const h = state.handles.get(fd);
              h.pos = whence === 2 ? h.buf.length + offset : offset;
              return h.pos;
            },
            async read(fd, ab) {
              const h = state.handles.get(fd);
              const out = new Uint8Array(ab);
              const len = Math.min(out.length, h.buf.length - h.pos);
              for (let i = 0; i < len; i++) out[i] = h.buf[h.pos + i];
              h.pos += len;
              return len;
            },
            async write(fd, ab) {
              const h = state.handles.get(fd);
              const chunk = new Uint8Array(ab);
              for (const b of chunk) h.buf.push(b);
              state.files.set(h.path, new Uint8Array(h.buf));
              return chunk.length;
            },
            async fsync() {},
            async close(fd) {
              const h = state.handles.get(fd);
              if (h && state.files.has(h.path)) {
                state.files.set(h.path, new Uint8Array(h.buf));
              }
              state.handles.delete(fd);
            },
            async unlink(p) {
              state.unlinked.push(p);
              state.files.delete(p);
            },
          };
        `),
        shortCircuit: true,
      };
    }
    if (specifier === '@ohos.security.cryptoFramework') {
      (globalThis as Record<string, unknown>).__localRecoveryCrypto = createHash;
      return {
        url: 'data:text/javascript,' + encodeURIComponent(`
          const createHash = globalThis.__localRecoveryCrypto;
          export default {
            CryptoMode: { DECRYPT_MODE: 1, ENCRYPT_MODE: 0 },
            createMd() {
              const h = createHash('sha256');
              return {
                async update({ data }) { h.update(data); },
                async digest() { return { data: new Uint8Array(h.digest()) }; },
              };
            },
            createKdf() {
              return { async generateSecret() { return { data: new Uint8Array(32) }; } };
            },
            createSymKeyGenerator() {
              return { async convertKey(blob) { return blob; } };
            },
            createCipher() {
              return {
                async init() {},
                async update({ data }) { return { data }; },
                async doFinal() { throw new Error('GCM_TAG_MISMATCH'); },
              };
            },
          };
        `),
        shortCircuit: true,
      };
    }
    return next(specifier, context);
  },
});

const { openRecoveryFile, openPlainRecoveryFile, detectRecoveryFileFormat, recoveryVisitFile, LocalRecoveryFileError } =
  await import('../../entry/src/main/ets/platform/backup/LocalRecoveryFile.ts');
hooks.deregister();

test('openPlainRecoveryFile unlinks unauthenticated plaintext when SHA-256 verification fails', async () => {
  files.clear();
  unlinked.length = 0;
  const header = new TextEncoder().encode(LOCAL_RECOVERY_PLAIN_MAGIC);
  const body = new TextEncoder().encode('tampered-snapshot-payload');
  const badDigest = new Uint8Array(32).fill(0x55);
  const packet = new Uint8Array(header.length + body.length + badDigest.length);
  packet.set(header, 0);
  packet.set(body, header.length);
  packet.set(badDigest, header.length + body.length);
  files.set('/tmp/tampered.readerbackup', packet);

  await assert.rejects(
    openPlainRecoveryFile('/tmp/tampered.readerbackup', '/tmp/tampered.out.zip', () => true),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  assert.deepEqual(unlinked, ['/tmp/tampered.out.zip']);
  assert.equal(files.has('/tmp/tampered.out.zip'), false);
});

test('openRecoveryFile unlinks unauthenticated plaintext when GCM authentication fails', async () => {
  files.clear();
  unlinked.length = 0;
  const magic = new TextEncoder().encode(LOCAL_RECOVERY_ENCRYPTED_MAGIC);
  const saltAndIv = new Uint8Array(16 + 12);
  const ciphertext = new TextEncoder().encode('streamed-before-doFinal');
  const tag = new Uint8Array(16).fill(0xaa);
  const packet = new Uint8Array(magic.length + saltAndIv.length + ciphertext.length + tag.length);
  packet.set(magic, 0);
  packet.set(saltAndIv, magic.length);
  packet.set(ciphertext, magic.length + saltAndIv.length);
  packet.set(tag, magic.length + saltAndIv.length + ciphertext.length);
  files.set('/tmp/tampered-enc.readerbackup', packet);

  await assert.rejects(
    openRecoveryFile('/tmp/tampered-enc.readerbackup', '/tmp/enc.out.zip', 'secret-pass', () => true),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  assert.deepEqual(unlinked, ['/tmp/enc.out.zip']);
  assert.equal(files.has('/tmp/enc.out.zip'), false);
});

test('N08: all recovery file readers reject symlinks and non-regular files via lstat BEFORE open', async () => {
  files.clear();
  symlinks.clear();
  nonRegularFiles.clear();
  unlinked.length = 0;
  openCalls.length = 0;

  symlinks.add('/tmp/sym.readerbackup');
  await assert.rejects(
    openPlainRecoveryFile('/tmp/sym.readerbackup', '/tmp/sym.out.zip', () => true),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  await assert.rejects(
    detectRecoveryFileFormat('/tmp/sym.readerbackup'),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  await assert.rejects(
    recoveryVisitFile('/tmp/sym.readerbackup', async () => {}, () => true),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );

  files.set('/tmp/fifo.readerbackup', new Uint8Array(128));
  nonRegularFiles.add('/tmp/fifo.readerbackup');
  await assert.rejects(
    openRecoveryFile('/tmp/fifo.readerbackup', '/tmp/fifo.out.zip', 'pass', () => true),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  await assert.rejects(
    detectRecoveryFileFormat('/tmp/fifo.readerbackup'),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  await assert.rejects(
    recoveryVisitFile('/tmp/fifo.readerbackup', async () => {}, () => true),
    (err: unknown) => err instanceof LocalRecoveryFileError && err.reason === 'rejected',
  );
  assert.deepEqual(openCalls, []);
});
