import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_IMAGEKIT_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@kit.AbilityKit': 'export const common = {}; export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
    '@kit.RemoteCommunicationKit': 'export const rcp = {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': 'export default { info() {}, warn() {}, error() {}, debug() {} };',
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ArkTS': `export const util = {
      TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
      TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
      generateRandomUUID: () => '00000000-0000-4000-8000-000000000099',
    };`,
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {} };',
    '@ohos.security.cryptoFramework': `
      import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
      export default {
        CryptoMode: { ENCRYPT_MODE: 0, DECRYPT_MODE: 1 },
        createMd: () => {
          const h = createHash('sha256');
          return { async update({ data }) { h.update(data); }, async digest() { return { data: new Uint8Array(h.digest()) }; } };
        },
        createRandom: () => ({ async generateRandom(n) { return { data: new Uint8Array(randomBytes(n)) }; } }),
        createKdf: () => ({
          async generateSecret(spec) {
            const key = pbkdf2Sync(spec.password, Buffer.from(spec.salt), spec.iterations, spec.keySize, 'sha256');
            return { data: new Uint8Array(key) };
          },
        }),
        createSymKeyGenerator: () => ({
          async convertKey(blob) {
            return { getEncoded: () => ({ data: new Uint8Array(blob.data) }) };
          },
        }),
        createCipher: () => {
          let impl;
          return {
            async init(_mode, key, spec) {
              impl = createCipheriv('aes-256-gcm', Buffer.from(key.getEncoded().data), Buffer.from(spec.iv.data));
              impl.setAAD(Buffer.from(spec.aad.data));
            },
            async update(blob) {
              const out = impl.update(Buffer.from(blob.data));
              return out.length === 0 ? null : { data: new Uint8Array(out) };
            },
            async doFinal() {
              const tail = impl.final();
              const tag = impl.getAuthTag();
              return { data: new Uint8Array(Buffer.concat([tail, tag])) };
            },
          };
        },
      };
    `,
    'libreader_core_napi.so': `
      export default {
        encodeText(text, charset = 'utf-8', maxBytes = 1048576) {
          return new globalThis.TextEncoder().encode(String(text));
        },
        async probeStorageAsync(dataDirectory) {
          globalThis.__topoLastProbeDir = dataDirectory;
          const fn = globalThis.__topoProbeStorage;
          if (typeof fn === 'function') return fn(dataDirectory);
          throw new Error('unexpected probeStorageAsync call');
        },
        async exportLibraryReadOnlyAsync(dataDirectory, password) {
          globalThis.__topoLastExportDir = dataDirectory;
          const fn = globalThis.__topoExportLibrary;
          if (typeof fn === 'function') return fn(dataDirectory, password);
          throw new Error('unexpected exportLibraryReadOnlyAsync call');
        },
      };
    `,
  },
  suffixes: {
    '/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        constructor(ctx) { this.ctx = ctx; }
        static current() { return globalThis.__topoOwner; }
        static isCurrent(c) { return c === globalThis.__topoOwner; }
        getUIAbilityContext() { return this.ctx; }
      }
    `,
  },
});

const {
  moduleCoreDataDirectory,
  applicationSystemMigrationExportDirectory,
  applicationSystemMigrationPendingDirectory,
} = await import('../../entry/src/main/ets/platform/storage/ReaderSandboxTopology.ts');
const { LocalRecoveryGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
const { recoverPendingLocalImportFinalizes } = await import('../../entry/src/main/ets/app/ReaderRuntimeStartup.ts');
const { createReaderSystemMigrationArchive } = await import('../../entry/src/main/ets/backup/ReaderSystemMigrationExport.ts');
hooks.deregister();

test('createReaderSystemMigrationArchive reads DB from moduleFilesDir and writes export package under ApplicationContext.filesDir (Split-Brain #1)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-topo-split1-'));
  const moduleFilesDir = join(root, 'haps', 'entry', 'files');
  const appFilesDir = join(root, 'base', 'files');
  const coreDataDir = moduleCoreDataDirectory(moduleFilesDir);
  const exportDir = applicationSystemMigrationExportDirectory(appFilesDir);
  try {
    await mkdir(coreDataDir, { recursive: true });
    const identityJson = await readFile(
      new URL('../../entry/src/main/resources/rawfile/reader-core-storage-identity.v1.json', import.meta.url),
      'utf8',
    );
    const identity = JSON.parse(identityJson) as {
      buildId: string;
      contractSha256: string;
      coreInputFingerprint: string;
    };
    const rawContent = JSON.stringify({ books: [], version: 1 });
    const contentHash = createHash('sha256').update(rawContent).digest('hex');

    (globalThis as Record<string, unknown>).__topoLastProbeDir = '';
    (globalThis as Record<string, unknown>).__topoLastExportDir = '';
    (globalThis as Record<string, unknown>).__topoProbeStorage = () => JSON.stringify({
      schemaVersion: 1,
      buildIdentity: { buildId: identity.buildId },
      contractSha256: identity.contractSha256,
      coreInputFingerprint: identity.coreInputFingerprint,
      observation: {
        freshStorage: false,
        requiresMigration: false,
        layout: { schemaVersion: 1 },
        explicitMigration: null,
        observedDataFormatGeneration: 1,
      },
    });
    (globalThis as Record<string, unknown>).__topoExportLibrary = () => JSON.stringify({
      schemaVersion: 1,
      scope: 'coreLibraryMetadata',
      content: rawContent,
      packageSha256: contentHash,
      localOriginals: [],
    });

    const ctx = {
      filesDir: moduleFilesDir,
      resourceManager: {
        async getRawFileContent(name: string) {
          assert.equal(name, 'reader-core-storage-identity.v1.json');
          return new TextEncoder().encode(identityJson);
        },
      },
      getApplicationContext: () => ({ filesDir: appFilesDir }),
    };

    await createReaderSystemMigrationArchive(ctx as never, appFilesDir, true, () => true, moduleFilesDir);

    assert.equal((globalThis as Record<string, unknown>).__topoLastProbeDir, coreDataDir);
    assert.equal((globalThis as Record<string, unknown>).__topoLastExportDir, coreDataDir);
    const manifestRaw = await readFile(join(exportDir, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as { format: string; version: number };
    assert.equal(manifest.format, 'reader.system-migration');
    assert.equal(manifest.version, 1);
    const payloadRaw = await readFile(join(exportDir, 'library.readerbackup'));
    assert.ok(payloadRaw.byteLength > 0);
  } finally {
    delete (globalThis as Record<string, unknown>).__topoLastProbeDir;
    delete (globalThis as Record<string, unknown>).__topoLastExportDir;
    delete (globalThis as Record<string, unknown>).__topoProbeStorage;
    delete (globalThis as Record<string, unknown>).__topoExportLibrary;
    await rm(root, { recursive: true, force: true });
  }
});

test('LocalRecoveryGateway inspects and discards quarantined system migration under ApplicationContext.filesDir, not UIAbilityContext.filesDir', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-topo-split2-'));
  const moduleFilesDir = join(root, 'haps', 'entry', 'files');
  const appFilesDir = join(root, 'base', 'files');
  const pendingApp = applicationSystemMigrationPendingDirectory(appFilesDir);
  const pendingModule = applicationSystemMigrationPendingDirectory(moduleFilesDir);
  try {
    await mkdir(pendingApp, { recursive: true });
    await mkdir(pendingModule, { recursive: true });
    await writeFile(join(pendingApp, 'manifest.json.corrupt-123'), '{}', 'utf8');

    const fakeContext = {
      filesDir: moduleFilesDir,
      getApplicationContext: () => ({ filesDir: appFilesDir }),
    };
    (globalThis as Record<string, unknown>).__topoOwner = {
      getUIAbilityContext: () => fakeContext,
    };

    const gateway = new LocalRecoveryGateway((globalThis as Record<string, unknown>).__topoOwner as never);
    assert.equal(await gateway.hasQuarantinedSystemMigration(), true);
    assert.equal(await gateway.discardQuarantinedSystemMigration(), true);
    assert.equal(await gateway.hasQuarantinedSystemMigration(), false);
  } finally {
    delete (globalThis as Record<string, unknown>).__topoOwner;
    await rm(root, { recursive: true, force: true });
  }
});

test('LocalRecoveryGateway provides escape hatch for quarantined restore.json.corrupt-* files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-topo-corrupt-'));
  try {
    const recoveryDir = join(root, 'reader-local-recovery');
    await mkdir(recoveryDir, { recursive: true });
    await writeFile(join(recoveryDir, 'restore.json.corrupt-999'), '{bad', 'utf8');

    const ctx = { filesDir: root, getApplicationContext: () => ({ filesDir: root }) };
    const gateway = new LocalRecoveryGateway({ getUIAbilityContext: () => ctx } as never);

    await assert.rejects(() => gateway.pendingRecovery(), /damaged|corrupt/i);
    assert.equal(await gateway.hasQuarantinedRecoveryJournal(), true);
    await gateway.discardQuarantinedRecoveryJournal();
    assert.equal(await gateway.hasQuarantinedRecoveryJournal(), false);
    assert.equal(await gateway.pendingRecovery(), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ReaderSandboxTopology derives distinct module core dir and application migration dirs', () => {
  assert.equal(
    moduleCoreDataDirectory('/data/storage/el2/base/haps/entry/files'),
    '/data/storage/el2/base/haps/entry/files/reader-core',
  );
  assert.equal(
    applicationSystemMigrationExportDirectory('/data/storage/el2/base/files'),
    '/data/storage/el2/base/files/reader-system-migration-v1',
  );
  assert.equal(
    applicationSystemMigrationPendingDirectory('/data/storage/el2/base/files'),
    '/data/storage/el2/base/files/reader-system-migration-pending-v1',
  );
  assert.equal(typeof recoverPendingLocalImportFinalizes, 'function');
});
