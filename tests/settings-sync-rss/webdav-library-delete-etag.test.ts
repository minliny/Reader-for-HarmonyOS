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
const replacementsAtDelete = new Map<string, { bytes: Uint8Array; etag: string }>();
const replacementsAtPropfind = new Map<string, { bytes: Uint8Array; etag: string }>();
const recreateAfterDelete = new Map<string, { bytes: Uint8Array; etag: string }>();
const injectedReplacements: string[] = [];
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
          for (const [targetPath, replacement] of [...state.replacementsAtPropfind.entries()]) {
            state.remoteFiles.set(targetPath, replacement.bytes);
            state.remoteEtags.set(targetPath, replacement.etag);
            state.replacementsAtPropfind.delete(targetPath);
            state.injectedReplacements.push(targetPath);
          }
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
          const replacement = state.replacementsAtDelete.get(key);
          if (replacement !== undefined) {
            state.remoteFiles.set(key, replacement.bytes);
            state.remoteEtags.set(key, replacement.etag);
            state.replacementsAtDelete.delete(key);
          }
          const ifMatch = descriptor.headers?.['If-Match'];
          if (ifMatch !== undefined && ifMatch !== state.remoteEtags.get(key)) {
            return { status: 412, bytes: new Uint8Array(0), headers: {}, finalUrl: descriptor.url };
          }
          state.remoteFiles.delete(key);
          const recreated = state.recreateAfterDelete.get(key);
          if (recreated !== undefined) {
            state.remoteFiles.set(key, recreated.bytes);
            state.remoteEtags.set(key, recreated.etag);
            state.recreateAfterDelete.delete(key);
          }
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
  replacementsAtDelete,
  replacementsAtPropfind,
  recreateAfterDelete,
  injectedReplacements,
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
  replacementsAtDelete.clear();
  replacementsAtPropfind.clear();
  recreateAfterDelete.clear();
  injectedReplacements.length = 0;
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

test('N09 WebDavLibraryBackup surfaces a failed delete precondition and keeps the replacement', async () => {
  seedArchives();
  const target = `/ReaderBackup/backups/${olderTarget}`;
  const unrelated = `/ReaderBackup/backups/${newerArchive}`;
  const unrelatedBytes = remoteFiles.get(unrelated);
  const replacementBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 8]);
  remoteEtags.set(target, '"original"');
  replacementsAtDelete.set(target, { bytes: replacementBytes, etag: '"replacement"' });
  const backup = createBackup();

  await assert.rejects(
    () => backup.deleteBackupArchive(olderTarget),
    (error: unknown) => error instanceof Error && (error as { reason?: string }).reason === 'conflict',
  );
  const deletes = requests.filter(call => call.method === 'DELETE');
  assert.deepEqual(deletes.map(call => [call.path, call.headers['If-Match']]), [[target, '"original"']]);
  assert.deepEqual(remoteFiles.get(target), replacementBytes);
  assert.deepEqual(remoteFiles.get(unrelated), unrelatedBytes);
});

test('R6-B: deleteBackupArchive with verified expectedEtag skips second GET and returns conflict when replaced between probe and delete', async () => {
  seedArchives();
  const target = `/ReaderBackup/backups/${olderTarget}`;
  const replacementBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 7, 7]);
  remoteEtags.set(target, '"replaced-by-other-library"');
  remoteFiles.set(target, replacementBytes);
  const backup = createBackup();
  requests.length = 0;

  await assert.rejects(
    () => backup.deleteBackupArchive(olderTarget, '"verified-owner-etag"'),
    (error: unknown) => error instanceof Error && (error as { reason?: string }).reason === 'conflict',
  );
  assert.equal(requests.filter(call => call.method === 'GET').length, 0, 'expectedEtag must bind DELETE without a second GET');
  assert.deepEqual(
    requests.filter(call => call.method === 'DELETE').map(call => [call.path, call.headers['If-Match']]),
    [[target, '"verified-owner-etag"']],
  );
  assert.deepEqual(remoteFiles.get(target), replacementBytes);

  requests.length = 0;
  await assert.rejects(
    () => backup.deleteBackupArchive(olderTarget, 'W/"weak-etag"'),
    (error: unknown) => error instanceof Error && (error as { reason?: string }).reason === 'conflict',
  );
  assert.equal(requests.filter(call => call.method === 'DELETE').length, 0);
});

test('R6-41/B: concurrent replacement during shared PROPFIND re-list preserves replacement bytes and fails 412 with original ETag', async () => {
  seedArchives();
  const target = `/ReaderBackup/backups/${olderTarget}`;
  const replacementBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 6, 5, 4]);
  remoteEtags.set(target, '"original-owner-etag"');
  replacementsAtPropfind.set(target, { bytes: replacementBytes, etag: '"new-writer-etag"' });
  const backup = createBackup();
  requests.length = 0;

  await assert.rejects(
    () => backup.deleteBackupArchive(olderTarget, '"original-owner-etag"'),
    (error: unknown) => error instanceof Error && (error as { reason?: string }).reason === 'conflict',
  );
  assert.deepEqual(injectedReplacements, [target], 'PROPFIND replacement injection must actually fire');
  assert.equal(requests.filter(call => call.method === 'PROPFIND').length, 1);
  assert.equal(requests.filter(call => call.method === 'GET').length, 0, 'must not re-GET after verified owner ETag');
  assert.deepEqual(
    requests.filter(call => call.method === 'DELETE').map(call => [call.path, call.headers['If-Match']]),
    [[target, '"original-owner-etag"']],
  );
  assert.deepEqual(remoteFiles.get(target), replacementBytes);
  assert.equal(remoteEtags.get(target), '"new-writer-etag"');
  assert.ok(remoteFiles.has(`/ReaderBackup/backups/${newerArchive}`), 'unrelated newer archive must remain untouched');
});

test('R6-41/B: successful conditional DELETE with expectedEtag skips post-DELETE GET even if recreated afterwards', async () => {
  seedArchives();
  const target = `/ReaderBackup/backups/${olderTarget}`;
  const recreatedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 3, 2, 1]);
  remoteEtags.set(target, '"verified-owner-etag"');
  recreateAfterDelete.set(target, { bytes: recreatedBytes, etag: '"post-delete-writer"' });
  const backup = createBackup();
  requests.length = 0;

  await backup.deleteBackupArchive(olderTarget, '"verified-owner-etag"');
  assert.equal(requests.filter(call => call.method === 'GET').length, 0,
    'expectedEtag must skip both pre-DELETE and post-DELETE GETs');
  assert.deepEqual(
    requests.filter(call => call.method === 'DELETE').map(call => [call.path, call.headers['If-Match']]),
    [[target, '"verified-owner-etag"']],
  );
  assert.deepEqual(remoteFiles.get(target), recreatedBytes);
  assert.ok(remoteFiles.has(`/ReaderBackup/backups/${newerArchive}`));
});
