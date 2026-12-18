import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { STRICT_OHOS_URL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

interface DeleteCall {
  method: string;
  path: string;
  headers: Record<string, unknown>;
}

const remoteFiles = new Map<string, Uint8Array>();
const remoteEtags = new Map<string, string>();
const requests: DeleteCall[] = [];

const shim = new Map([
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['@ohos.file.fs', STRICT_HARMONY_FS_STUB],
  ['../../../platform/backup/LocalRecoveryFile', `
    export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
    export function recoveryUtf8(text) { return new TextEncoder().encode(text); }
    export function recoveryText(bytes) { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    export async function recoveryReserve() {}
    export async function recoveryDigest() { return ''; }
    export async function recoveryOutput() {}
    export async function recoveryWithFile() { throw new Error('unused'); }
    export async function recoveryRead() { throw new Error('unused'); }
    export async function recoveryVisitFile() { throw new Error('unused'); }
    export async function compressToZip() { throw new Error('unused'); }
    export async function decompressFromZip() { throw new Error('unused'); }
    export function zipOriginalSize() { return 0; }
    export async function sealRecoveryFile() { throw new Error('unused'); }
    export async function openRecoveryFile() { throw new Error('unused'); }
  `],
  ['../../../platform/network/HttpExecuteHost', `export class HttpExecuteHost {
    static instance = {
      async executeWebDav(_baseUrl, descriptor) {
        const state = globalThis.__webdavDeleteEtag;
        const method = descriptor.method;
        const url = new URL(descriptor.url);
        const key = url.pathname;
        state.requests.push({ method, path: key, headers: { ...(descriptor.headers ?? {}) } });
        if (method === 'PROPFIND') {
          const hrefs = [...state.remoteFiles.keys()]
            .filter(path => path.startsWith(key) && !path.slice(key.length).includes('/'))
            .map(href => ({ href }));
          return { status: 207, bytes: new TextEncoder().encode(JSON.stringify(hrefs)), headers: {}, finalUrl: descriptor.url };
        }
        if (method === 'GET') {
          const bytes = state.remoteFiles.get(key);
          if (bytes === undefined) {
            return { status: 404, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
          }
          const etag = state.remoteEtags.get(key);
          const headers = etag === undefined ? {} : { ETag: etag };
          return { status: 200, bytes, headers, finalUrl: descriptor.url };
        }
        if (method === 'DELETE') {
          state.remoteFiles.delete(key);
          return { status: 204, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
        }
        return { status: 500, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
      },
    };
  }`],
]);

(globalThis as Record<string, unknown>).__webdavDeleteEtag = {
  remoteFiles,
  remoteEtags,
  requests,
};

const hooks = registerStrictHarmonyHooks({ specifiers: shim });
const { WebDavLibraryBackup } =
  await import('../../entry/src/main/ets/features/sync/application/WebDavLibraryBackup.ts');
hooks.deregister();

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

function createBackup(): InstanceType<typeof WebDavLibraryBackup> {
  return new WebDavLibraryBackup(
    runtime as never,
    { url: 'https://dav.invalid', directory: '/ReaderBackup' },
    undefined,
    async () => {},
    () => false,
  );
}

const olderTarget = 'reader-backup-2026-12-08_10-00-00_001Z.zip';
const newerArchive = 'reader-backup-2026-12-08_10-00-00_250Z.zip';

function seedArchives(): void {
  remoteFiles.clear();
  remoteEtags.clear();
  requests.length = 0;
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]);
  remoteFiles.set(`/ReaderBackup/backups/${newerArchive}`, zipBytes);
  remoteFiles.set(`/ReaderBackup/backups/${olderTarget}`, zipBytes);
}

test('N09 WebDavLibraryBackup refuses unconditional DELETE when strong ETag is missing', async () => {
  seedArchives();
  const backup = createBackup();
  await assert.rejects(
    () => backup.deleteBackupArchive(olderTarget),
    (error: unknown) => error instanceof Error && (error as { reason?: string }).reason === 'conflict',
  );
  assert.equal(requests.filter(call => call.method === 'DELETE').length, 0,
    'missing strong ETag must never issue an unconditional DELETE');
  assert.ok(remoteFiles.has(`/ReaderBackup/backups/${olderTarget}`), 'remote backup must be preserved');
});

test('N09 WebDavLibraryBackup refuses DELETE when GET only returns a weak ETag', async () => {
  seedArchives();
  remoteEtags.set(`/ReaderBackup/backups/${olderTarget}`, 'W/"weak-1"');
  const backup = createBackup();
  await assert.rejects(
    () => backup.deleteBackupArchive(olderTarget),
    (error: unknown) => error instanceof Error && (error as { reason?: string }).reason === 'conflict',
  );
  assert.equal(requests.filter(call => call.method === 'DELETE').length, 0,
    'weak ETag must not be used to authorize DELETE');
  assert.ok(remoteFiles.has(`/ReaderBackup/backups/${olderTarget}`), 'remote backup must be preserved');
});

test('N09 WebDavLibraryBackup sends conditional DELETE with If-Match when strong ETag is present', async () => {
  seedArchives();
  remoteEtags.set(`/ReaderBackup/backups/${olderTarget}`, '"etag-1"');
  const backup = createBackup();
  await backup.deleteBackupArchive(olderTarget);
  const deletes = requests.filter(call => call.method === 'DELETE');
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].headers['If-Match'], '"etag-1"');
  assert.equal(remoteFiles.has(`/ReaderBackup/backups/${olderTarget}`), false);
  assert.ok(remoteFiles.has(`/ReaderBackup/backups/${newerArchive}`), 'other archives remain untouched');
});
