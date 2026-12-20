import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
  },
});
const {
  READER_SYSTEM_MIGRATION_MAX_BYTES,
  readReaderSystemMigrationManifest,
  sameReaderSystemMigration,
} = await import('../../entry/src/main/ets/backup/ReaderSystemMigrationPolicy.ts');
import type { ReaderSystemMigrationManifest } from '../../entry/src/main/ets/backup/ReaderSystemMigrationPolicy.ts';
hooks.deregister();

const manifest: ReaderSystemMigrationManifest = {
  format: 'reader.system-migration',
  version: 1,
  secret: 'a'.repeat(64),
  packageSha256: 'b'.repeat(64),
  packageBytes: READER_SYSTEM_MIGRATION_MAX_BYTES,
  includeOriginals: false,
};

test('system migration admits only the exact supported manifest and byte limit', () => {
  assert.deepEqual(readReaderSystemMigrationManifest({ ...manifest }), manifest);
  const invalidManifests = [
    { ...manifest, version: 2 },
    { ...manifest, secret: '../unexpected' },
    { ...manifest, packageSha256: 'c'.repeat(63) },
    { ...manifest, packageBytes: 0 },
    { ...manifest, packageBytes: READER_SYSTEM_MIGRATION_MAX_BYTES + 1 },
    { ...manifest, packageBytes: 1.5 },
    { ...manifest, sourcePath: '/unexpected' },
  ];
  for (const invalid of invalidManifests) {
    assert.throws(() => readReaderSystemMigrationManifest(invalid), /SYSTEM_MIGRATION_MANIFEST_INVALID/);
  }
});

test('system migration retries only the exact same staged archive', () => {
  assert.equal(sameReaderSystemMigration(manifest, { ...manifest }), true);
  for (const changed of [
    { ...manifest, secret: 'c'.repeat(64) },
    { ...manifest, packageSha256: 'c'.repeat(64) },
    { ...manifest, packageBytes: manifest.packageBytes - 1 },
    { ...manifest, includeOriginals: true },
  ]) {
    assert.equal(sameReaderSystemMigration(manifest, changed), false);
  }
});
