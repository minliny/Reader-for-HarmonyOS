import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_OHOS_UTIL_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.security.cryptoFramework': `
      import { createHash, randomBytes } from 'node:crypto';
      export default {
        createMd: () => {
          const h = createHash('sha256');
          return { async update({ data }) { h.update(data); }, async digest() { return { data: new Uint8Array(h.digest()) }; } };
        },
        createRandom: () => ({ async generateRandom(n) { return { data: new Uint8Array(randomBytes(n)) }; } }),
      };
    `,
    '@ohos.zlib': 'export default {};',
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static begin() { return { finish() {} }; } }',
    '/ReaderVmJourneyDocuments': 'export function readerVmJourneyDocumentsEnabled() { return false; } export function readerVmJourneyRecoveryDocument() { return ""; }',
    '/LocalRecoveryGateway': 'export class LocalRecoveryGateway {}',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});

const {
  clearQuarantinedSystemMigrationManifest,
  reclaimStaleSystemMigrationArtifacts,
  stageSystemMigration,
  systemMigrationPendingDirectory,
} = await import('../../entry/src/main/ets/backup/ReaderSystemMigrationFiles.ts');
const {
  discardQuarantinedReaderSystemMigration,
  hasQuarantinedReaderSystemMigration,
  readerSystemMigrationNeedsRecovery,
  resumeReaderSystemMigration,
} = await import('../../entry/src/main/ets/backup/ReaderSystemMigrationStartup.ts');
hooks.deregister();

test('N07c staging blocks while .corrupt manifest exists and escape hatch clears corrupt artifacts cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-n07c-migration-'));
  const pending = systemMigrationPendingDirectory(root);
  const incoming = join(root, 'incoming');
  await mkdir(pending, { recursive: true });
  await mkdir(incoming, { recursive: true });
  const corruptFile = join(pending, 'manifest.json.corrupt-1700000000000');
  const orphanStage = join(pending, 'payload-orphan.stage');
  await writeFile(corruptFile, '{bad-json');
  await writeFile(orphanStage, 'orphan');

  try {
    assert.equal(await hasQuarantinedReaderSystemMigration(root), true);
    assert.equal(await readerSystemMigrationNeedsRecovery(root), true);
    assert.equal(await resumeReaderSystemMigration(root, {} as never, () => true), 'interrupted');

    await writeFile(
      join(incoming, 'manifest.json'),
      JSON.stringify({
        format: 'reader.system-migration',
        version: 1,
        secret: 'b'.repeat(64),
        packageSha256: 'a'.repeat(64),
        packageBytes: 12,
        includeOriginals: false,
      }),
    );
    await assert.rejects(() => stageSystemMigration(incoming, pending), /SYSTEM_MIGRATION_QUARANTINED/);

    assert.equal(await discardQuarantinedReaderSystemMigration(root), true);
    assert.equal(await hasQuarantinedReaderSystemMigration(root), false);
    assert.equal(await readerSystemMigrationNeedsRecovery(root), false);
    assert.deepEqual(await readdir(pending), []);

    // Valid active manifest must not be wiped by clearQuarantinedSystemMigrationManifest when no corrupt entry exists.
    await writeFile(join(pending, 'manifest.json'), '{"valid":true}');
    assert.equal(await clearQuarantinedSystemMigrationManifest(pending), false);
    assert.deepEqual(await readdir(pending), ['manifest.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S10 reclaimStaleSystemMigrationArtifacts sweeps aged outbound/stage files while preserving fresh and active/quarantined inbound archives', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-s10-migration-reclaim-'));
  const moduleDir = join(root, 'module-files');
  const outbound = join(root, 'reader-system-migration-v1');
  const workDir = join(moduleDir, 'reader-system-migration-export-work');
  const pending = systemMigrationPendingDirectory(root);
  await mkdir(outbound, { recursive: true });
  await mkdir(workDir, { recursive: true });
  await mkdir(pending, { recursive: true });
  const nowSec = Math.floor(Date.now() / 1000);
  const oldTime = new Date((nowSec - 2 * 24 * 3600) * 1000);
  const freshTime = new Date((nowSec - 60) * 1000);
  try {
    const staleManifest = join(outbound, 'manifest.json');
    const stalePayload = join(outbound, 'library.readerbackup');
    const staleStage = join(outbound, 'library-abc123.stage');
    const freshStage = join(outbound, 'library-fresh.stage');
    const staleWorkFile = join(workDir, 'tmp.part');
    const staleInboundStage = join(pending, 'payload-old.stage');
    const freshInboundStage = join(pending, 'payload-fresh.stage');
    const staleOrphanBackup = join(pending, `${'c'.repeat(64)}.readerbackup`);
    for (const p of [staleManifest, stalePayload, staleStage, freshStage, staleWorkFile, staleInboundStage, freshInboundStage, staleOrphanBackup]) {
      await writeFile(p, 'data');
    }
    for (const p of [staleManifest, stalePayload, staleStage, staleWorkFile, staleInboundStage, staleOrphanBackup]) {
      await utimes(p, oldTime, oldTime);
    }
    await utimes(workDir, oldTime, oldTime);
    await utimes(freshStage, freshTime, freshTime);
    await utimes(freshInboundStage, freshTime, freshTime);

    // 1. With no active manifest or corrupt marker in pending, stale orphan backup is reclaimed too.
    await reclaimStaleSystemMigrationArtifacts(root, moduleDir, nowSec * 1000);
    assert.deepEqual(await readdir(outbound), ['library-fresh.stage']);
    assert.deepEqual(await readdir(pending), ['payload-fresh.stage']);
    assert.equal((await readdir(moduleDir)).includes('reader-system-migration-export-work'), false);

    // 2. Active manifest protects an aged .readerbackup in pending.
    const activeBackup = join(pending, `${'d'.repeat(64)}.readerbackup`);
    const activeManifest = join(pending, 'manifest.json');
    await writeFile(activeBackup, 'active');
    await writeFile(activeManifest, '{}');
    await utimes(activeBackup, oldTime, oldTime);
    await reclaimStaleSystemMigrationArtifacts(root, moduleDir, nowSec * 1000);
    assert.equal((await readdir(pending)).includes(`${'d'.repeat(64)}.readerbackup`), true);

    // 3. Corrupt marker also protects an aged .readerbackup in pending.
    await rm(activeManifest);
    await writeFile(join(pending, 'manifest.json.corrupt-1700000000000'), '{bad');
    await reclaimStaleSystemMigrationArtifacts(root, moduleDir, nowSec * 1000);
    assert.equal((await readdir(pending)).includes(`${'d'.repeat(64)}.readerbackup`), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
