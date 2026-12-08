import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@kit.AbilityKit': 'export const common = {}; export default {};',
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
    '@ohos.util': `
      export default {
        TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
        TextDecoder: { create() { const d = new globalThis.TextDecoder(); return { decodeToString(b) { return d.decode(b); } }; } },
      };
    `,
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
