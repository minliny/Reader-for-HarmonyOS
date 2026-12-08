import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  matchesLibraryActivation,
  readLibraryActivationState,
} from '../../entry/src/main/ets/common/ReaderRuntimeOwnerPort.ts';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
  },
});

const {
  READER_LIBRARY_SCOPED_INTENT_PATHS,
  ReaderLibraryActivationScope,
  reconcileLibraryScopedIntents,
  registerLibraryActivationCacheReset,
} = await import('../../entry/src/main/ets/app/ReaderLibraryActivationFence.ts');
hooks.deregister();

test('Stage 2: readLibraryActivationState and matchesLibraryActivation are strictly fail-closed', async () => {
  const noReader = await readLibraryActivationState({ request: async () => ({ data: {} }) as never });
  assert.equal(noReader.status, 'unavailable');
  assert.equal(noReader.reason, 'identity_reader_missing');

  const failingReader = await readLibraryActivationState({
    request: async () => ({ data: {} }) as never,
    readLibraryBackupIdentity: async () => { throw new Error('SQLITE_BUSY'); },
  });
  assert.equal(failingReader.status, 'unavailable');
  assert.equal(failingReader.reason, 'SQLITE_BUSY');

  const incompleteReader = await readLibraryActivationState({
    request: async () => ({ data: {} }) as never,
    readLibraryBackupIdentity: async () => ({ libraryId: 'lib-1', writerInstanceId: '' }),
  });
  assert.equal(incompleteReader.status, 'unavailable');

  const valid = await readLibraryActivationState({
    request: async () => ({ data: {} }) as never,
    readLibraryBackupIdentity: async () => ({ libraryId: 'lib-1', writerInstanceId: 'writer-1' }),
  });
  assert.equal(valid.status, 'ok');

  assert.equal(matchesLibraryActivation({ libraryId: 'lib-1', writerInstanceId: 'writer-1' }, noReader), 'unverified');
  assert.equal(matchesLibraryActivation({ libraryId: 'lib-1', writerInstanceId: 'writer-1' }, failingReader), 'unverified');
  assert.equal(matchesLibraryActivation({ libraryId: 'lib-1' }, valid), 'mismatch');
  assert.equal(matchesLibraryActivation({ libraryId: 'lib-1', writerInstanceId: 'writer-0' }, valid), 'mismatch');
  assert.equal(matchesLibraryActivation({ libraryId: 'lib-1', writerInstanceId: 'writer-1' }, valid), 'match');
});

test('Stage 2: reconcileLibraryScopedIntents quarantines mismatched sidecars centrally and flushes warm caches', async () => {
  const baseDir = await mkdtemp(join(tmpdir(), 'reader-stage2-fence-'));
  let flushed = 0;
  const unregister = registerLibraryActivationCacheReset(() => { flushed += 1; });
  try {
    for (const rel of READER_LIBRARY_SCOPED_INTENT_PATHS) {
      const fullPath = join(baseDir, rel);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(
        fullPath,
        JSON.stringify({ libraryId: 'lib-1', writerInstanceId: 'writer-old', operationId: 'op-1' }),
      );
    }
    const keepPath = join(baseDir, 'reader-bookshelf-management-intent-v1.json');
    await writeFile(
      keepPath,
      JSON.stringify({ libraryId: 'lib-1', writerInstanceId: 'writer-new', operationId: 'op-2' }),
    );

    const quarantined = await reconcileLibraryScopedIntents(
      baseDir,
      { libraryId: 'lib-1', writerInstanceId: 'writer-new' },
      false,
    );
    assert.equal(flushed, 1);
    assert.equal(quarantined.includes('reader-source-switch-intent-v1.json'), true);
    assert.equal(quarantined.includes('reader-bookmark-intent-v1.json'), true);
    assert.equal(quarantined.includes('reader-offline/storage-cleanup-journal-v1.json'), true);
    assert.equal(quarantined.includes('reader-bookshelf-management-intent-v1.json'), false);
    assert.equal(existsSync(keepPath), true);
    assert.equal(existsSync(join(baseDir, 'reader-source-switch-intent-v1.json')), false);
  } finally {
    unregister();
    await rm(baseDir, { recursive: true, force: true });
  }
});

test('Step A3: ReaderLibraryActivationScope rotates generations and cancels prior scopes', () => {
  const scope = new ReaderLibraryActivationScope();
  const initialGen = scope.generation();
  const isInitialCurrent = scope.current();
  assert.equal(scope.isCurrent(initialGen), true);
  assert.equal(isInitialCurrent(), true);

  const rotatedGen = scope.rotate();
  assert.equal(rotatedGen, initialGen + 1);
  assert.equal(scope.isCurrent(initialGen), false);
  assert.equal(isInitialCurrent(), false);
  assert.equal(scope.isCurrent(rotatedGen), true);
  assert.equal(scope.current()(), true);
});

test('Step A3: reconcileLibraryScopedIntents quarantines mismatched/unscoped JSON-Array sidecars and covers new paths', async () => {
  const baseDir = await mkdtemp(join(tmpdir(), 'reader-stagea3-fence-'));
  try {
    assert.equal(READER_LIBRARY_SCOPED_INTENT_PATHS.includes('reader-progress-pending-v1.json'), true);
    assert.equal(READER_LIBRARY_SCOPED_INTENT_PATHS.includes('reader-import/pending-finalize-v1.json'), true);
    assert.equal(READER_LIBRARY_SCOPED_INTENT_PATHS.includes('reader-restore-defaults-v1.json'), true);

    const mangaArrayPath = join(baseDir, 'reader-manga-source-switch-intent-v1.json');
    await writeFile(mangaArrayPath, JSON.stringify([
      { libraryId: 'lib-1', writerInstanceId: 'writer-new', bookId: 'b1' },
      { libraryId: 'lib-1', writerInstanceId: 'writer-stale', bookId: 'b2' },
    ]));
    const progressPath = join(baseDir, 'reader-progress-pending-v1.json');
    await writeFile(progressPath, JSON.stringify({ libraryId: 'lib-1', writerInstanceId: 'writer-stale' }));

    const quarantined = await reconcileLibraryScopedIntents(
      baseDir,
      { libraryId: 'lib-1', writerInstanceId: 'writer-new' },
      false,
    );
    assert.equal(quarantined.includes('reader-manga-source-switch-intent-v1.json'), true);
    assert.equal(quarantined.includes('reader-progress-pending-v1.json'), true);
    assert.equal(existsSync(mangaArrayPath), false);

    // On restore, an unscoped array item must also be quarantined.
    await writeFile(mangaArrayPath, JSON.stringify([{ bookId: 'legacy-unscoped' }]));
    const restoredQuarantined = await reconcileLibraryScopedIntents(
      baseDir,
      { libraryId: 'lib-1', writerInstanceId: 'writer-new' },
      true,
    );
    assert.equal(restoredQuarantined.includes('reader-manga-source-switch-intent-v1.json'), true);
    assert.equal(existsSync(mangaArrayPath), false);
  } finally {
    await rm(baseDir, { recursive: true, force: true });
  }
});

test('Step A3: reconcileLibraryScopedIntents propagates non-ENOENT read errors instead of ignoring them', async () => {
  const baseDir = await mkdtemp(join(tmpdir(), 'reader-stagea3-err-'));
  try {
    // Putting a directory where a file is expected triggers EISDIR (non-ENOENT).
    await mkdir(join(baseDir, 'reader-progress-pending-v1.json'), { recursive: true });
    await assert.rejects(
      () => reconcileLibraryScopedIntents(baseDir, { libraryId: 'lib-1', writerInstanceId: 'writer-new' }, false),
    );
  } finally {
    await rm(baseDir, { recursive: true, force: true });
  }
});
