import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKTS_UTIL_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_HILOG_STUB,
  STRICT_IMAGEKIT_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__topoFsHooks' }),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { getUriFromPath: p => p, FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {} };',
    '@ohos.security.cryptoFramework': `
      import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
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
          let isDecrypt = false;
          return {
            async init(mode, key, spec) {
              isDecrypt = mode === 1;
              if (isDecrypt) {
                impl = createDecipheriv('aes-256-gcm', Buffer.from(key.getEncoded().data), Buffer.from(spec.iv.data));
                impl.setAAD(Buffer.from(spec.aad.data));
                impl.setAuthTag(Buffer.from(spec.authTag.data));
              } else {
                impl = createCipheriv('aes-256-gcm', Buffer.from(key.getEncoded().data), Buffer.from(spec.iv.data));
                impl.setAAD(Buffer.from(spec.aad.data));
              }
            },
            async update(blob) {
              const out = impl.update(Buffer.from(blob.data));
              return out.length === 0 ? null : { data: new Uint8Array(out) };
            },
            async doFinal() {
              const tail = impl.final();
              if (isDecrypt) {
                return tail.length === 0 ? null : { data: new Uint8Array(tail) };
              }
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
const { clearQuarantinedSystemMigrationManifest } = await import('../../entry/src/main/ets/backup/ReaderSystemMigrationFiles.ts');
const { resumeReaderSystemMigration, readerSystemMigrationNeedsRecovery } =
  await import('../../entry/src/main/ets/backup/ReaderSystemMigrationStartup.ts');
const { sealRecoveryFile } = await import('../../entry/src/main/ets/platform/backup/LocalRecoveryFile.ts');
hooks.deregister();

test('createReaderSystemMigrationArchive reads DB from moduleFilesDir and writes export package under ApplicationContext.filesDir (Split-Brain #1)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-topo-split1-'));
  const moduleFilesDir = join(root, 'haps', 'entry', 'files');
  const appFilesDir = join(root, 'base', 'files');
  const coreDataDir = moduleCoreDataDirectory(moduleFilesDir);
  const exportDir = applicationSystemMigrationExportDirectory(appFilesDir);
  try {
    await mkdir(coreDataDir, { recursive: true });
    const identity = {
      format: 'reader.storage-bootstrap-identity',
      version: 1,
      buildId: '1'.repeat(64),
      contractSha256: '2'.repeat(64),
      coreInputFingerprint: '3'.repeat(64),
    };
    const identityJson = JSON.stringify(identity);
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

test('M12: clearQuarantinedSystemMigrationManifest unlinks orphan payloads before corrupt markers so unlink failure leaves recovery retryable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-m12-cleanup-order-'));
  try {
    const dir = join(root, 'pending');
    await mkdir(dir, { recursive: true });
    const stagePath = join(dir, 'payload-1.stage');
    const orphanPath = join(dir, 'stale.readerbackup');
    const markerPath = join(dir, 'manifest.json.corrupt-555');
    await writeFile(stagePath, 'stage-bytes', 'utf8');
    await writeFile(orphanPath, 'backup-bytes', 'utf8');
    await writeFile(markerPath, '{}', 'utf8');

    let failStageOnce = true;
    (globalThis as Record<string, unknown>).__topoFsHooks = {
      beforeUnlink: async (target: string) => {
        if (failStageOnce && target === stagePath) {
          failStageOnce = false;
          throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        }
      },
    };
    await assert.rejects(() => clearQuarantinedSystemMigrationManifest(dir), /EBUSY/);
    // Marker must still exist after the failed payload unlink so recovery/discard remains visible.
    const remainingRaw = await readFile(markerPath, 'utf8');
    assert.equal(remainingRaw, '{}');

    // Retry succeeds cleanly and deletes both remaining payloads and the corrupt marker.
    const removed = await clearQuarantinedSystemMigrationManifest(dir);
    assert.equal(removed, true);
    await assert.rejects(() => readFile(stagePath, 'utf8'));
    await assert.rejects(() => readFile(orphanPath, 'utf8'));
    await assert.rejects(() => readFile(markerPath, 'utf8'));
  } finally {
    delete (globalThis as Record<string, unknown>).__topoFsHooks;
    await rm(root, { recursive: true, force: true });
  }
});

test('System restore distinguishes historical cleanup from current activation on first startup and retry', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-2d-sys-hist-'));
  try {
    const appDir = join(root, 'base', 'files');
    const moduleDir = join(root, 'haps', 'entry', 'files');
    await mkdir(appDir, { recursive: true });
    await mkdir(moduleDir, { recursive: true });
    const secret = 'a'.repeat(64);
    const content = JSON.stringify({ books: [] });
    const packageSha256 = createHash('sha256').update(content).digest('hex');
    const header = new TextEncoder().encode(JSON.stringify({ content, packageSha256, rows: [] }));
    const lenPrefix = new Uint8Array(4);
    new DataView(lenPrefix.buffer).setUint32(0, header.byteLength);
    const stagedPath = join(root, 'system.readerbackup');
    await sealRecoveryFile(stagedPath, secret, async emit => {
      await emit(lenPrefix);
      await emit(header);
    });
    const bundleSha256 = createHash('sha256').update(await readFile(stagedPath)).digest('hex');
    const sysOpId = `quarantined-v1-${bundleSha256.slice(0, 8)}-${bundleSha256.slice(8, 12)}-${bundleSha256.slice(12, 16)}-${bundleSha256.slice(16, 20)}-${bundleSha256.slice(20, 32)}`;

    const pending = applicationSystemMigrationPendingDirectory(appDir);
    const recoveryDir = join(moduleDir, 'reader-local-recovery');
    const payload = join(pending, bundleSha256 + '.readerbackup');
    const bytes = await readFile(stagedPath);
    await mkdir(pending, { recursive: true });
    await mkdir(recoveryDir, { recursive: true });
    async function stage(held: boolean) {
      await writeFile(payload, bytes);
      await writeFile(join(pending, 'manifest.json'), JSON.stringify({
        format: 'reader.system-migration', version: 1, secret, packageSha256: bundleSha256,
        packageBytes: bytes.byteLength, includeOriginals: false,
      }));
      if (!held) return;
      await writeFile(join(recoveryDir, 'pending.readerbackup'), bytes);
      await writeFile(join(recoveryDir, 'rollback.metadata'), content);
      await writeFile(join(recoveryDir, 'restore.json'), JSON.stringify({
        schemaVersion: 1, origin: 'system', operationId: sysOpId, packageSha256, bundleSha256,
        rollbackKind: 'portable', rollbackSha256: packageSha256,
      }));
    }
    // Receipt states from the matching real-Core tests in system-migration-topology-receipts.
    let status = 'committedHistorical';
    let expectedOperationId = sysOpId;
    let active = true;
    let retireOnStatus = false;
    let retireAt = '';
    let afterWrite = 'committedCurrent';
    let failFence = false;
    const calls: string[] = [];
    const runtime = {
      getUIAbilityContext: () => ({
        filesDir: moduleDir,
        getApplicationContext: () => ({ filesDir: appDir }),
      }),
      async reconcileLibraryActivationFence(force: boolean) {
        calls.push(force ? 'activate' : 'check');
        if (failFence) throw new Error('Unable to read activation identity');
        return [];
      },
      async request(method: string, params: Record<string, unknown>, options: { canDispatch?: () => boolean }) {
        if (method === 'library.package.restore.apply' && retireAt === 'queued') {
          active = false;
          if (options.canDispatch?.() === false) throw new Error('Retired before Core dispatch');
        }
        calls.push(method);
        if (retireAt === method) active = false;
        if (method === 'core.info') {
          return { data: { storageFormat: { capabilities: { physicalBackup: false, physicalRestore: false } } } };
        }
        if (method === 'library.package.export') return { data: { content, packageSha256 } };
        if (method === 'library.package.inspect') {
          assert.equal(params['password'], secret);
          return {
            data: {
              packageSha256,
              scope: 'coreLibraryMetadata',
              localOriginals: [],
            },
          };
        }
        if (method === 'library.package.restore.status') {
          assert.equal(params['operationId'], expectedOperationId);
          if (retireOnStatus || retireAt === 'readback' && status !== 'missing') active = false;
          return {
            data: {
              operationId: expectedOperationId,
              packageSha256,
              status,
            },
          };
        }
        if (method === 'library.package.restore.apply' && status === 'missing') {
          assert.equal(params['operationId'], expectedOperationId);
          assert.equal(params['packageSha256'], packageSha256);
          status = afterWrite;
          if (retireAt === 'reply') active = false;
          return { data: { operationId: expectedOperationId, packageSha256, status } };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };

    const gateway = new LocalRecoveryGateway(runtime as never);
    const resume = () => resumeReaderSystemMigration(appDir, runtime as never, () => active);
    const query = ['library.package.inspect', 'library.package.restore.status'];
    await t.test('historical receipt without a journal is terminal and never reported current', async () => {
      const outcome = await gateway.restoreSystemStagedPackage(secret, bundleSha256, async dest => {
        await writeFile(dest, await readFile(stagedPath));
        return true;
      }, () => true);
      assert.equal(outcome.state, 'restoredHistorical');
      assert.equal(await gateway.pendingRecovery(), undefined);
      assert.deepEqual(calls, query);
    });
    for (const held of [false, true]) {
      await t.test('historical startup clears the matching manifest only, journal=' + held, async () => {
        await stage(held);
        calls.length = 0;
        assert.equal(await resume(), 'restoredHistorical');
        assert.equal(await readerSystemMigrationNeedsRecovery(appDir), false);
        assert.equal(await gateway.pendingRecovery(), undefined);
        await assert.rejects(readFile(payload), { code: 'ENOENT' });
        assert.equal(await resume(), 'none');
        assert.deepEqual(calls, query);
      });
    }
    for (const initial of ['committedCurrent', 'missing']) {
      await t.test('first startup rechecks after staging and resumes only if missing, status=' + initial, async () => {
        await stage(false);
        status = initial;
        calls.length = 0;
        assert.equal(await resume(), 'restored');
        assert.equal(await gateway.pendingRecovery(), undefined);
        assert.equal(await resume(), 'none');
        const writes = calls.filter(method => method === 'library.package.restore.apply' || method === 'activate');
        assert.deepEqual(writes, initial === 'missing' ? ['library.package.restore.apply'] : ['activate']);
      });
    }
    await t.test('unknown status and an inactive owner cannot consume the migration or write', async () => {
      await stage(false);
      status = 'unknown';
      calls.length = 0;
      assert.equal(await resume(), 'interrupted');
      assert.equal(await readerSystemMigrationNeedsRecovery(appDir), true);
      assert.deepEqual(calls, query);
      active = false;
      assert.equal(await resume(), 'interrupted');
      assert.deepEqual(calls, query);
      assert.deepEqual(await readFile(payload), bytes);
      active = true;
    });
    for (const receipt of ['committedCurrent', 'committedHistorical', 'missing']) {
      await t.test('retirement during status preserves the journal and blocks dispatch for ' + receipt, async () => {
        await stage(true);
        status = receipt;
        active = true;
        retireOnStatus = true;
        calls.length = 0;
        assert.equal(await resume(), 'interrupted');
        assert.deepEqual(calls, query);
        assert.equal(await readerSystemMigrationNeedsRecovery(appDir), true);
        assert.equal((await gateway.pendingRecovery())?.action, 'system');
      });
    }
    await t.test('current receipt reconciles once per retry and retains both records until activation succeeds', async () => {
      await stage(true);
      active = true;
      retireOnStatus = false;
      failFence = true;
      status = 'committedCurrent';
      calls.length = 0;
      assert.equal(await resume(), 'interrupted');
      assert.equal((await gateway.pendingRecovery())?.action, 'system');
      assert.equal(await readerSystemMigrationNeedsRecovery(appDir), true);
      assert.deepEqual(calls, [...query, 'activate']);
      calls.length = 0;
      failFence = false;
      assert.equal(await resume(), 'restored');
      assert.equal(await resume(), 'none');
      assert.deepEqual(calls, [...query, 'activate']);
      assert.equal(await gateway.pendingRecovery(), undefined);
    });
    await t.test('missing receipt dispatches once and leaves activation to the runtime', async () => {
      await stage(true);
      status = 'missing';
      calls.length = 0;
      assert.equal(await resume(), 'restored');
      assert.equal(await resume(), 'none');
      assert.deepEqual(calls, [...query, 'library.package.restore.apply', 'library.package.restore.status']);
      assert.equal(await gateway.pendingRecovery(), undefined);
    });
    for (const [boundary, receipt] of [['queued', 'committedCurrent'], ['reply', 'committedCurrent'],
      ['readback', 'committedCurrent'], ['readback', 'committedHistorical']]) {
      await t.test('owner retires at ' + boundary + ', receipt=' + receipt, async () => {
        await stage(true);
        const journal = await readFile(join(recoveryDir, 'restore.json'));
        status = 'missing';
        active = true;
        afterWrite = receipt;
        retireAt = boundary;
        calls.length = 0;
        assert.equal(await resume(), 'interrupted');
        assert.equal(await readerSystemMigrationNeedsRecovery(appDir), true);
        assert.deepEqual(calls, [...query, ...(boundary === 'queued' ? [] : ['library.package.restore.apply']),
          ...(boundary === 'readback' ? ['library.package.restore.status'] : [])]);
        assert.deepEqual(await readFile(join(recoveryDir, 'restore.json')), journal);
        assert.deepEqual(await readFile(join(recoveryDir, 'pending.readerbackup')), bytes);
        assert.equal(await readFile(join(recoveryDir, 'rollback.metadata'), 'utf8'), content);
        assert.deepEqual(await readFile(payload), bytes);
        retireAt = '';
        active = true;
        calls.length = 0;
        assert.equal(await resume(), receipt === 'committedHistorical' ? 'restoredHistorical' : 'restored');
        assert.equal(calls.filter(m => m === 'library.package.restore.apply').length, boundary === 'queued' ? 1 : 0);
        assert.equal(await gateway.pendingRecovery(), undefined);
        assert.equal(await readerSystemMigrationNeedsRecovery(appDir), false);
      });
    }
    for (const boundary of ['core.info', 'library.package.export']) {
      await t.test('retirement while preparing rollback stops at ' + boundary, async () => {
        await stage(false);
        status = 'missing';
        active = true;
        retireAt = boundary;
        calls.length = 0;
        assert.equal(await resume(), 'interrupted');
        assert.equal(active, false);
        assert.equal(calls.at(-1), boundary);
        assert.equal(await readerSystemMigrationNeedsRecovery(appDir), true);
        assert.deepEqual(await readFile(payload), bytes);
        assert.equal(await gateway.pendingRecovery(), undefined);
      });
    }
    await t.test('retiring while rereading the final manifest preserves migration for the next owner', async () => {
      await stage(false);
      status = 'committedHistorical';
      active = true;
      retireAt = '';
      calls.length = 0;
      const globals = globalThis as Record<string, unknown>;
      globals.__topoFsHooks = { beforeStat() {
        if (calls.at(-1) === 'library.package.restore.status') active = false;
      } };
      try {
        assert.equal(await resume(), 'interrupted');
        assert.equal(active, false);
        assert.deepEqual(calls, query);
        assert.equal(await readerSystemMigrationNeedsRecovery(appDir), true);
        assert.deepEqual(await readFile(payload), bytes);
      } finally {
        delete globals.__topoFsHooks;
      }
      active = true;
      assert.equal(await resume(), 'restoredHistorical');
      assert.equal(await readerSystemMigrationNeedsRecovery(appDir), false);
    });
    await t.test('ordinary UI admission ends at dispatch even if the page retires after acceptance', async () => {
      expectedOperationId = 'quarantined-v1-01234567-89ab-cdef-0123-456789abcdef';
      await writeFile(join(recoveryDir, 'pending.readerbackup'), bytes);
      await writeFile(join(recoveryDir, 'rollback.metadata'), content);
      await writeFile(join(recoveryDir, 'restore.json'), JSON.stringify({
        schemaVersion: 1, operationId: expectedOperationId, packageSha256, bundleSha256,
        rollbackKind: 'portable', rollbackSha256: packageSha256,
      }));
      calls.length = 0;
      status = 'missing';
      afterWrite = 'committedCurrent';
      retireAt = 'reply';
      const outcome = await gateway.resumePackage(secret, async () => {
        if (!active) throw new Error('Page closed');
      });
      assert.equal(active, false);
      assert.equal(outcome.state, 'restored');
      assert.deepEqual(calls, [...query, 'library.package.restore.apply', 'library.package.restore.status']);
      assert.equal(await gateway.pendingRecovery(), undefined);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('System restore retains an interrupted original book and resumes from the last exact receipt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-system-original-'));
  try {
    const recovery = join(root, 'reader-local-recovery');
    const pending = applicationSystemMigrationPendingDirectory(root);
    await mkdir(recovery);
    await mkdir(pending);
    const secret = 'a'.repeat(64);
    const original = Buffer.from('第一章\n正文');
    const sha256 = createHash('sha256').update(original).digest('hex');
    const bookId = 'local:' + sha256;
    const row = { bookId, original: { sha256, byteLength: original.length, sourceFormat: 'txt' } };
    const content = JSON.stringify({ books: [bookId] });
    const packageSha256 = createHash('sha256').update(content).digest('hex');
    const header = Buffer.from(JSON.stringify({ content, packageSha256, rows: [{ ...row, included: true }] }));
    const path = join(root, 'backup.readerbackup');
    await sealRecoveryFile(path, secret, async emit => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(header.length);
      await emit(size);
      await emit(header);
      await emit(original);
    });
    const bytes = await readFile(path);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const operationId = 'quarantined-v1-' + [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16),
      hash.slice(16, 20), hash.slice(20, 32)].join('-');
    const journal = JSON.stringify({ schemaVersion: 1, origin: 'system', operationId, packageSha256,
      bundleSha256: hash, rollbackKind: 'portable', rollbackSha256: packageSha256 });
    // Drive only lifecycle timing. Receipt states and transitions are also checked against real Core in T1.
    for (const stop of ['activate', 'missing', 'prepare', 'commit', 'parse', 'queued persist', 'persist',
      'persisted', 'queued finalize', 'finalize', 'finalized', 'historical']) {
      await t.test('retire at ' + stop, async () => {
        await writeFile(join(pending, hash + '.readerbackup'), bytes);
        await writeFile(join(pending, 'manifest.json'), JSON.stringify({ format: 'reader.system-migration', version: 1,
          secret, packageSha256: hash, packageBytes: bytes.length, includeOriginals: true }));
        await writeFile(join(recovery, 'pending.readerbackup'), bytes);
        await writeFile(join(recovery, 'restore.json'), journal);
        await writeFile(join(recovery, 'rollback.metadata'), content);
        let active = true;
        let restarting = false;
        let status = 'missing';
        let prepared = 0;
        let discarded = 0;
        let released = 0;
        let historical = false;
        const late: string[] = [];
        const writes: string[] = [];
        const step = (label: string) => {
          if (!active) late.push(label);
          if (!restarting && stop === label) active = false;
        };
        const runtime = {
          getUIAbilityContext: () => ({ filesDir: root, getApplicationContext: () => ({ filesDir: root }) }),
          async reconcileLibraryActivationFence() { step('activate'); return []; },
          localBooks: {
            async prepareSystemLocalBookInput(path: string) {
              step('prepare');
              prepared++;
              return { state: 'ready', input: { bookId, path, fileName: 'book.txt' } };
            },
            async commitLocalBookInput(input: { path: string }) { step('commit'); return { path: input.path }; },
            async discardLocalBookInput() { discarded++; },
            releaseActiveLocalBookStage() { released++; },
          },
          async request(method: string, params: Record<string, unknown>, options: { canDispatch?: () => boolean }) {
            if (method === 'library.package.inspect') return { data: {
              packageSha256, scope: 'coreLibraryMetadata', localOriginals: [row],
            } };
            if (method === 'library.package.restore.status') {
              step('parent');
              return { data: { operationId, packageSha256, status: historical ? 'committedHistorical' : 'committedCurrent' } };
            }
            if (method === 'library.resource.restore.status') {
              historical = stop === 'historical';
              step(historical ? 'historical' : status);
              return { data: { binding: params.binding, status, parentStatus: historical ? 'historical' : 'current',
                originalExpectation: { basis: 'original' }, rollbackToken: { transaction: 'restoring' } } };
            }
            if (method === 'import.parse') { step('parse'); return { data: { bookId } }; }
            const write = method === 'library.resource.restore.persist' ? 'persist' : 'finalize';
            assert.ok(method === 'library.resource.restore.persist' || method === 'import.finalize');
            step('queued ' + write);
            if (options.canDispatch?.() === false) throw new Error('Retired before dispatch');
            writes.push(write);
            status = write === 'persist' ? 'persisted' : 'finalized';
            step(write);
            return { data: {} };
          },
        };
        const resume = () => resumeReaderSystemMigration(root, runtime as never, () => active);
        assert.equal(await resume(), 'interrupted');
        assert.equal(active, false, 'injected timing was reached');
        assert.deepEqual(late, []);
        assert.equal(released, 0, 'committed or pre-commit retirement must not leave a ghost deferred stage');
        assert.equal(discarded, stop === 'commit' ? 0 : prepared,
          stop === 'commit'
            ? 'retire after commit and before verifiedOriginal must not discard stage'
            : 'stage must be discarded after non-commit interruption');
        assert.equal(await readFile(join(recovery, 'restore.json'), 'utf8'), journal);
        assert.deepEqual(await readFile(join(recovery, 'pending.readerbackup')), bytes);
        assert.equal(await readFile(join(recovery, 'rollback.metadata'), 'utf8'), content);
        assert.equal(await readerSystemMigrationNeedsRecovery(root), true);
        restarting = true;
        active = true;
        assert.equal(await resume(), historical ? 'restoredHistorical' : 'restored');
        assert.equal(await resume(), 'none');
        assert.deepEqual(writes, historical ? [] : ['persist', 'finalize']);
        assert.equal(released, 0);
        assert.equal(discarded, stop === 'commit' ? prepared - 1 : prepared);
        await assert.rejects(readFile(join(recovery, 'restore.json')), { code: 'ENOENT' });
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
