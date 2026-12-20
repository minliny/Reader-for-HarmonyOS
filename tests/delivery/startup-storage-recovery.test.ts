import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyStartupStorageFailure,
  shouldRethrowStartupFailure,
  startupStorageFailurePresentation,
} from '../../entry/src/main/ets/app/ReaderStartupStorageFailure';
import { ReaderStartupContentOwner, type ReaderStartupContentState } from '../../entry/src/main/ets/app/ReaderStartupContentOwner';
import { readerStartupStorageFailurePreview } from '../../entry/src/main/ets/app/ReaderControlVerificationLaunch';
import { registerStrictHarmonyHooks, READING_COMMON_SPECIFIERS } from '../helpers/strict-harmony-hooks.ts';

const admissionHooks = registerStrictHarmonyHooks({ specifiers: READING_COMMON_SPECIFIERS });
const { readerCoreStartupConfig, requireCoreStorageFormat } =
  await import('../../entry/src/main/ets/app/ReaderCoreStartupAdmission.ts');
admissionHooks.deregister();

function flushAsync(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

test('classifyStartupStorageFailure distinguishes schema-too-new, identity mismatch, migration backup failure and SQLite open failure', () => {
  const tooNew = classifyStartupStorageFailure({
    message: 'storage schema too new: actual=49 supported=47',
    details: { category: 'STORAGE_SCHEMA_TOO_NEW', actualSchema: 49, supportedSchema: 47 },
  });
  assert.equal(tooNew?.reason, 'storage-schema-too-new');
  assert.equal(tooNew?.retryable, false);
  assert.equal(startupStorageFailurePresentation('storage-schema-too-new')?.title, tooNew?.title);

  const formatTooNew = classifyStartupStorageFailure({
    event: { error: { code: 'INTERNAL', message: 'storage data format too new', details: { category: 'STORAGE_DATA_FORMAT_TOO_NEW' } } },
  });
  assert.equal(formatTooNew?.reason, 'storage-schema-too-new');
  assert.equal(formatTooNew?.retryable, false);

  const identity = classifyStartupStorageFailure(new Error('STORAGE_BOOTSTRAP_IDENTITY_MISMATCH'));
  assert.equal(identity?.reason, 'storage-identity-mismatch');
  assert.equal(identity?.retryable, false);

  const backup = classifyStartupStorageFailure(new Error('migration backup time budget exhausted'));
  assert.equal(backup?.reason, 'storage-migration-backup-failed');
  assert.equal(backup?.retryable, true);

  const openFailed = classifyStartupStorageFailure({
    message: 'storage operation failed',
    details: { category: 'STORAGE_FAILURE', storageReason: 'STORAGE_OPERATION_FAILED' },
  });
  assert.equal(openFailed?.reason, 'storage-open-failed');
  assert.equal(openFailed?.retryable, true);

  assert.equal(classifyStartupStorageFailure(new Error('network timeout')), undefined);
});

test('ReaderStartupContentOwner disables retry for schema-too-new while keeping exit available', async () => {
  let exitCalls = 0;
  const states: ReaderStartupContentState[] = [];
  const rejected = Promise.reject({
    message: 'storage schema too new',
    details: { category: 'STORAGE_SCHEMA_TOO_NEW' },
  });
  const owner = new ReaderStartupContentOwner(rejected, {
    loadMain() { assert.fail('must not load Index when schema is too new'); },
    loadRecovery(done) { done(0); },
    retryAdmission() { assert.fail('retry must stay blocked for schema-too-new'); },
    ready() { assert.fail('must not mark ready'); },
    unavailable() { assert.fail('must not mark unavailable'); },
    async exit() { exitCalls += 1; },
  }, 5000);
  const unsubscribe = owner.subscribe(state => states.push(state));
  owner.start();
  await flushAsync();
  await flushAsync();

  const current = owner.snapshot();
  assert.equal(current.phase, 'recovery');
  assert.equal(current.reason, 'storage-schema-too-new');
  assert.equal(current.loading, false);
  assert.equal(current.canRetry, false);

  owner.retry();
  await flushAsync();
  assert.equal(owner.snapshot().phase, 'recovery');

  await owner.exit();
  assert.equal(exitCalls, 1);
  unsubscribe();
  owner.close();
  assert.ok(states.some(s => s.phase === 'recovery-loading' && s.loading === true && s.canRetry === false));
});

test('ReaderStartupContentOwner allows retryAdmission on retryable storage failure and transitions to ready', async () => {
  let attempts = 0;
  let mainLoaded = 0;
  let readyCalled = 0;
  const first = Promise.reject({
    message: 'migration backup slots exhausted',
    details: { category: 'STORAGE_FAILURE' },
  });
  const owner = new ReaderStartupContentOwner(first, {
    loadMain(done) { mainLoaded += 1; done(0); },
    loadRecovery(done) { done(0); },
    retryAdmission() {
      attempts += 1;
      return Promise.resolve();
    },
    ready() { readyCalled += 1; },
    unavailable() { assert.fail('must not mark unavailable'); },
    async exit() {},
  }, 5000);
  owner.start();
  await flushAsync();
  await flushAsync();

  assert.equal(owner.snapshot().phase, 'recovery');
  assert.equal(owner.snapshot().reason, 'storage-migration-backup-failed');
  assert.equal(owner.snapshot().loading, false);
  assert.equal(owner.snapshot().canRetry, true);

  owner.retry();
  await flushAsync();
  await flushAsync();

  assert.equal(attempts, 1);
  assert.equal(mainLoaded, 1);
  assert.equal(readyCalled, 1);
  assert.equal(owner.snapshot().phase, 'ready');
  owner.close();
});

test('readerStartupStorageFailurePreview admits exact debug tokens and rejects release or unknown tokens', () => {
  assert.equal(readerStartupStorageFailurePreview(true, 'debug', 'storage-schema-too-new'), 'storage-schema-too-new');
  assert.equal(readerStartupStorageFailurePreview(true, 'debug', 'storage-migration-backup-failed'), 'storage-migration-backup-failed');
  assert.equal(readerStartupStorageFailurePreview(true, 'debug', 'unknown'), undefined);
  assert.equal(readerStartupStorageFailurePreview(false, 'debug', 'storage-schema-too-new'), undefined);
  assert.equal(readerStartupStorageFailurePreview(true, 'release', 'storage-schema-too-new'), undefined);
});

test('requireCoreStorageFormat admits managed libraries through Library51 and rejects unknown formats', () => {
  const fullCaps = {
    logicalExport: true,
    logicalRestore: true,
    legacyHostImport: true,
    physicalBackup: true,
    physicalRestore: true,
    webdavConfigRestore: true,
    activeLibrarySync: false,
    logicalExportRequiresDataPreflight: true,
    logicalRestoreRequiresCompleteCoverage: true,
    resourceEvidenceOnly: true,
    externalFilesIncluded: false,
  };
  for (const format of ['library47', 'library48', 'library49', 'library50', 'library51']) {
    const storage = { format, portableSnapshotSupported: true };
    assert.deepEqual(requireCoreStorageFormat(storage), storage);
    assert.deepEqual(requireCoreStorageFormat({ ...storage, capabilities: fullCaps }), { ...storage, capabilities: fullCaps });
  }
  assert.throws(
    () => requireCoreStorageFormat({ format: 'library52', portableSnapshotSupported: true }),
    /invalid storage format capability/,
  );
});

test('startup chooses Library51 for managed storage while preserving explicit migration plans', () => {
  const dataDirectory = '/test/reader-core';
  const noMigration = { requiresMigration: false, explicitMigration: null };
  assert.deepEqual(readerCoreStartupConfig(dataDirectory, { ...noMigration, freshStorage: true }), {
    dataDirectory, freshStorageFormat: 'library51',
  });
  assert.deepEqual(readerCoreStartupConfig(dataDirectory, { ...noMigration, freshStorage: false }), {
    dataDirectory, freshStorageFormat: 'library51',
  });
  const explicitMigration = { sourceSchemaVersion: 38, targetSchemaVersion: 44 };
  assert.deepEqual(readerCoreStartupConfig(dataDirectory, {
    freshStorage: false, requiresMigration: true, explicitMigration,
  }), { dataDirectory, storageMigration: explicitMigration });
});

test('N07b shouldRethrowStartupFailure propagates any failure before Core finishes starting and preserves non-storage post-start behavior', () => {
  assert.equal(shouldRethrowStartupFailure(false, false, new Error('unexpected NAPI init failure')), true);
  assert.equal(shouldRethrowStartupFailure(true, false, new Error('network timeout')), false);
  assert.equal(shouldRethrowStartupFailure(true, true, new Error('network timeout')), true);
  assert.equal(shouldRethrowStartupFailure(true, false, new Error('STORAGE_BOOTSTRAP_IDENTITY_MISMATCH')), true);
  assert.equal(classifyStartupStorageFailure(new Error('STORAGE_OPEN_FAILED'))?.reason, 'storage-open-failed');
});
