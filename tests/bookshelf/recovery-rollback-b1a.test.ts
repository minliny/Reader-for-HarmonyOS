import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { LOCAL_RECOVERY_PLAIN_MAGIC, resolveCoreRecoveryPassphrase } from '../../entry/src/main/ets/common/LocalRecoveryFormat.ts';
import type { LocalRecoveryLiveDatabaseProof } from '../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { importDownloadSource } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__b1aFsHooks' }),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { getUriFromPath: p => p, FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    '@ohos.app.ability.common': 'export default {};',
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {} };',
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.security.cryptoFramework': `
      import { createHash } from 'node:crypto';
      export default {
        CryptoMode: { ENCRYPT_MODE: 0, DECRYPT_MODE: 1 },
        createMd: () => {
          const h = createHash('sha256');
          return { async update({ data }) { h.update(data); }, async digest() { return { data: new Uint8Array(h.digest()) }; } };
        },
      };
    `,
  },
  suffixes: {
    '/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity {}',
    '/ReaderVmJourneyDocuments': 'export function readerVmJourneyDocumentsEnabled() { return false; } export function readerVmJourneyRecoveryDocument() {}',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});

const { LocalRecoveryGateway, LocalRecoveryJournalCorruptError } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
hooks.deregister();

type Core = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type LiveProof = LocalRecoveryLiveDatabaseProof;

const sourceId = 'b1a-recovery-test';
const password = resolveCoreRecoveryPassphrase('');

async function addShelfBook(cli: Core, bookId: string): Promise<void> {
  await cli.request('bookshelf.add', { sourceId, bookId, title: bookId, author: '' });
}

async function shelfBookIds(cli: Core): Promise<string[]> {
  const { data } = await cli.request('bookshelf.list');
  assert.ok(Array.isArray(data['books']));
  return (data['books'] as JsonObject[]).map((book) => String(book['bookId'])).sort();
}

async function exportPackage(cli: Core): Promise<{ content: string; packageSha256: string }> {
  const { data } = await cli.request('library.package.export', { password });
  const content = data['content'];
  const packageSha256 = data['packageSha256'];
  assert.ok(typeof content === 'string' && content.length > 0);
  assert.ok(typeof packageSha256 === 'string' && /^[0-9a-f]{64}$/.test(packageSha256));
  return { content, packageSha256 };
}

async function observeProof(cli: Core): Promise<LiveProof> {
  const { data } = await cli.request('runtime.storage.backup.restore.status', {
    operationId: `probe-${randomUUID()}`,
  });
  const liveProof = data['liveProof'] as LiveProof | null | undefined;
  assert.ok(liveProof);
  return liveProof;
}

async function writePendingPlainBundle(journalDirectory: string, archive: { content: string; packageSha256: string }): Promise<string> {
  const header = Buffer.from(JSON.stringify({ content: archive.content, packageSha256: archive.packageSha256, rows: [] }), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.byteLength);
  const magic = Buffer.from(LOCAL_RECOVERY_PLAIN_MAGIC, 'utf8');
  const payload = Buffer.concat([magic, len, header]);
  const digest = createHash('sha256').update(payload).digest();
  const bundle = Buffer.concat([payload, digest]);
  await writeFile(join(journalDirectory, 'pending.readerbackup'), bundle);
  return createHash('sha256').update(bundle).digest('hex');
}

async function openLibraryFixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'reader-b1a-'));
  const filesDir = join(root, 'host-files');
  const journalDirectory = join(filesDir, 'reader-local-recovery');
  const journalPath = join(journalDirectory, 'restore.json');
  const dataDirectory = join(root, 'core-data-a');
  const externalDataDirectory = join(root, 'core-data-b');
  let cliA: Core | undefined;
  let cliB: Core | undefined;
  t.after(async () => {
    try {
      await cliB?.close();
    } finally {
      try {
        await cliA?.close();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });
  await mkdir(journalDirectory, { recursive: true });
  cliA = await createRealCoreCliRuntime({ dataDirectory, filesDir, freshStorageFormat: 'library50' });
  await importDownloadSource(cliA, sourceId);
  await addShelfBook(cliA, 'before-restore');
  const { data: backup } = await cliA.request('runtime.storage.backup.create');
  const initialProof = backup['liveProof'] as LiveProof;
  const backupId = backup['backupId'] as string;
  const backupSha256 = backup['sha256'] as string;

  async function commitSameLibraryRestore() {
    assert.ok(cliA);
    await addShelfBook(cliA, 'same-library-book');
    const archive = await exportPackage(cliA);
    await cliA.request('bookshelf.remove', { sourceId, bookId: 'same-library-book' });
    const operationId = `quarantined-v1-${randomUUID()}`;
    const { data } = await cliA.request('library.package.restore.apply', {
      ...archive, operationId, password, quarantineRestoredRules: true,
    });
    assert.equal(data['status'], 'committedCurrent');
    const postApplyLiveDb = await observeProof(cliA);
    assert.equal(postApplyLiveDb.libraryId, initialProof.libraryId);
    assert.equal(postApplyLiveDb.databaseIdentity, initialProof.databaseIdentity);
    const bundleSha256 = await writePendingPlainBundle(journalDirectory, archive);
    return {
      operationId,
      archive,
      postApplyLiveDb,
      journal: {
        schemaVersion: 1 as const,
        operationId,
        packageSha256: archive.packageSha256,
        bundleSha256,
        rollbackKind: 'physical' as const,
        rollbackId: backupId,
        rollbackSha256: backupSha256,
        unprotected: true as const,
        rollbackLiveDb: initialProof,
        postApplyLiveDb,
      },
    };
  }

  async function commitCrossLibraryRestore() {
    assert.ok(cliA);
    cliB = await createRealCoreCliRuntime({ dataDirectory: externalDataDirectory, filesDir, freshStorageFormat: 'library50' });
    await importDownloadSource(cliB, sourceId);
    await addShelfBook(cliB, 'from-library-b');
    const proofB = await observeProof(cliB);
    assert.notEqual(proofB.libraryId, initialProof.libraryId);
    const archive = await exportPackage(cliB);
    await cliB.close();
    cliB = undefined;

    const operationId = `quarantined-v1-${randomUUID()}`;
    const { data } = await cliA.request('library.package.restore.apply', {
      ...archive, operationId, password, quarantineRestoredRules: true,
    });
    assert.equal(data['status'], 'committedCurrent');
    assert.deepEqual(await shelfBookIds(cliA), ['from-library-b']);
    const postApplyLiveDb = await observeProof(cliA);
    assert.equal(postApplyLiveDb.databaseIdentity, initialProof.databaseIdentity);
    assert.equal(postApplyLiveDb.libraryId, proofB.libraryId);
    assert.notEqual(postApplyLiveDb.libraryId, initialProof.libraryId);
    const bundleSha256 = await writePendingPlainBundle(journalDirectory, archive);
    return {
      operationId,
      archive,
      libraryBId: proofB.libraryId,
      postApplyLiveDb,
      journal: {
        schemaVersion: 1 as const,
        operationId,
        packageSha256: archive.packageSha256,
        bundleSha256,
        rollbackKind: 'physical' as const,
        rollbackId: backupId,
        rollbackSha256: backupSha256,
        unprotected: true as const,
        rollbackLiveDb: initialProof,
        postApplyLiveDb,
      },
    };
  }

  const calls: Array<{ method: string; params: JsonObject }> = [];
  function makeGateway() {
    return new LocalRecoveryGateway({
      getUIAbilityContext: () => ({ filesDir, getApplicationContext: () => ({ filesDir }) }),
      observeLiveDatabaseProof: () => {
        assert.ok(cliA);
        return observeProof(cliA);
      },
      async request(method: string, params: JsonObject) {
        assert.ok(cliA);
        calls.push({ method, params });
        return cliA.request(method, params);
      },
    } as never);
  }

  return {
    root,
    filesDir,
    journalDirectory,
    journalPath,
    initialProof,
    calls,
    commitSameLibraryRestore,
    commitCrossLibraryRestore,
    makeGateway,
    get cliA() { assert.ok(cliA); return cliA; },
    async writeJournal(value: Record<string, unknown>): Promise<string> {
      const raw = JSON.stringify(value);
      await writeFile(journalPath, raw, 'utf8');
      return raw;
    },
    async reopenA() {
      assert.ok(cliA);
      const oldPid = cliA.sessionPid;
      await cliA.close();
      cliA = await createRealCoreCliRuntime({ dataDirectory, filesDir });
      assert.notEqual(cliA.sessionPid, oldPid);
    },
  };
}

test('S01 A->A (real Core): committed restore interrupted before original copy rolls back cleanly after kill/reopen', async (t) => {
  const fx = await openLibraryFixture(t);
  const { journal } = await fx.commitSameLibraryRestore();
  await fx.writeJournal(journal);
  await fx.reopenA();

  const gateway = fx.makeGateway();
  assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });
  assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
  assert.deepEqual(await shelfBookIds(fx.cliA), ['before-restore']);
  assert.equal((await observeProof(fx.cliA)).libraryId, fx.initialProof.libraryId);
  assert.equal(await gateway.pendingRecovery(), undefined);
});

test('S01 A->B (real Core): cross-library committed restore interrupted before original copy rolls back cleanly after kill/reopen', async (t) => {
  await t.test('stuck rollbackRequested=true resumes rollback cleanly', async (t) => {
    const fx = await openLibraryFixture(t);
    const { journal } = await fx.commitCrossLibraryRestore();
    await fx.writeJournal({ ...journal, rollbackRequested: true });
    await fx.reopenA();

    const gateway = fx.makeGateway();
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.deepEqual(await shelfBookIds(fx.cliA), ['before-restore']);
    assert.equal((await observeProof(fx.cliA)).libraryId, fx.initialProof.libraryId);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });

  await t.test('fresh restore journal rolls back cleanly without prior rollbackRequested', async (t) => {
    const fx = await openLibraryFixture(t);
    const { journal } = await fx.commitCrossLibraryRestore();
    await fx.writeJournal(journal);
    await fx.reopenA();

    const gateway = fx.makeGateway();
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.deepEqual(await shelfBookIds(fx.cliA), ['before-restore']);
    assert.equal((await observeProof(fx.cliA)).libraryId, fx.initialProof.libraryId);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });
});

test('S01 A->B (real Core): external concurrent write after B commit triggers liveProofStale confirmation and completes rollback', async (t) => {
  const fx = await openLibraryFixture(t);
  const { journal } = await fx.commitCrossLibraryRestore();
  await fx.writeJournal(journal);
  await fx.reopenA();
  await addShelfBook(fx.cliA, 'external-after-b');
  const drifted = await observeProof(fx.cliA);
  assert.notEqual(drifted.writeGeneration, journal.postApplyLiveDb.writeGeneration);

  const gateway = fx.makeGateway();
  const first = await gateway.rollbackPackage('');
  assert.deepEqual(first, {
    state: 'interrupted',
    rollbackDecision: 'liveProofStale',
    rollbackReobservedProof: drifted,
  });
  assert.deepEqual(await shelfBookIds(fx.cliA), ['external-after-b', 'from-library-b']);
  // Fresh rollback rejected before commit must NOT lock journal into rollbackRequested=true.
  assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });
  const saved = JSON.parse(await readFile(fx.journalPath, 'utf8')) as Record<string, unknown>;
  assert.equal(saved['rollbackRequested'], undefined);
  assert.equal(saved['rollbackDispatched'], undefined);
  assert.equal(typeof saved['rollbackOperationId'], 'string');
  const firstRestoreOpId = saved['rollbackOperationId'];

  assert.deepEqual(await gateway.rollbackPackage('', undefined, {
    confirmDiscardChanges: true,
    expectedLiveProof: first.rollbackReobservedProof,
  }), { state: 'rolledBack' });
  const restoreCalls = fx.calls.filter((call) => call.method === 'runtime.storage.backup.restore');
  assert.equal(restoreCalls.length, 2);
  assert.equal(restoreCalls[0].params['operationId'], firstRestoreOpId);
  assert.equal(restoreCalls[1].params['operationId'], firstRestoreOpId);
  assert.deepEqual(await shelfBookIds(fx.cliA), ['before-restore']);
  assert.equal((await observeProof(fx.cliA)).libraryId, fx.initialProof.libraryId);
  assert.equal(await gateway.pendingRecovery(), undefined);
});

test('S01 A->B (real Core): missing postApplyLiveDb re-observes via Core stale check and supports rollback confirmation or keepCurrentLibrary', async (t) => {
  await t.test('confirm discard rollback completes rollback to A', async (t) => {
    const fx = await openLibraryFixture(t);
    const { journal, postApplyLiveDb } = await fx.commitCrossLibraryRestore();
    const { postApplyLiveDb: _omit, ...withoutPostApply } = journal;
    await fx.writeJournal(withoutPostApply);
    await fx.reopenA();

    const gateway = fx.makeGateway();
    const first = await gateway.rollbackPackage('');
    assert.deepEqual(first, {
      state: 'interrupted',
      rollbackDecision: 'liveProofStale',
      rollbackReobservedProof: postApplyLiveDb,
    });
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });
    assert.deepEqual(await gateway.rollbackPackage('', undefined, {
      confirmDiscardChanges: true,
      expectedLiveProof: first.rollbackReobservedProof,
    }), { state: 'rolledBack' });
    assert.deepEqual(await shelfBookIds(fx.cliA), ['before-restore']);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });

  await t.test('stuck rollbackRequested=true without rollbackDispatched allows keepCurrentLibrary to retain B', async (t) => {
    const fx = await openLibraryFixture(t);
    const { journal, libraryBId } = await fx.commitCrossLibraryRestore();
    await fx.writeJournal({ ...journal, rollbackRequested: true });
    await fx.reopenA();

    const gateway = fx.makeGateway();
    assert.equal(await gateway.canKeepCurrentLibrary(), true);
    assert.deepEqual(await gateway.preparePhysicalRollbackConfirmation(''), { state: 'interrupted' });
    assert.deepEqual(await gateway.keepCurrentLibrary(''), { state: 'cancelled', rollbackKeptCurrent: true });
    assert.deepEqual(await shelfBookIds(fx.cliA), ['from-library-b']);
    assert.equal((await observeProof(fx.cliA)).libraryId, libraryBId);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });
});

test('S01 A->B (real Core): dispatched rollback reconciles current receipt and notCommitted keepCurrentLibrary across reopen', async (t) => {
  await t.test('current receipt after physical restore commit', async (t) => {
    const fx = await openLibraryFixture(t);
    const { journal, postApplyLiveDb } = await fx.commitCrossLibraryRestore();
    const rollbackOpId = `rollback-v1-${randomUUID()}`;
    await fx.cliA.request('runtime.storage.backup.restore', {
      operationId: rollbackOpId,
      backupId: journal.rollbackId,
      expectedSha256: journal.rollbackSha256,
      expectedLiveProof: postApplyLiveDb,
    });
    await fx.reopenA();
    await fx.writeJournal({
      ...journal,
      rollbackRequested: true,
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: postApplyLiveDb,
    });

    const gateway = fx.makeGateway();
    assert.deepEqual(await gateway.resumePackage(''), { state: 'rolledBack' });
    assert.deepEqual(await shelfBookIds(fx.cliA), ['before-restore']);
    assert.equal((await observeProof(fx.cliA)).libraryId, fx.initialProof.libraryId);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });

  await t.test('notCommitted keeps library B cleanly', async (t) => {
    const fx = await openLibraryFixture(t);
    const { journal, postApplyLiveDb, libraryBId } = await fx.commitCrossLibraryRestore();
    const rollbackOpId = `rollback-v1-${randomUUID()}`;
    await fx.writeJournal({
      ...journal,
      rollbackRequested: true,
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: postApplyLiveDb,
    });
    await fx.reopenA();

    const gateway = fx.makeGateway();
    assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted', rollbackDecision: 'notCommitted' });
    assert.equal(await gateway.canKeepCurrentLibrary(), true);
    assert.deepEqual(await gateway.keepCurrentLibrary(''), { state: 'cancelled', rollbackKeptCurrent: true });
    assert.deepEqual(await shelfBookIds(fx.cliA), ['from-library-b']);
    assert.equal((await observeProof(fx.cliA)).libraryId, libraryBId);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });
});

test('S01 boundaries: databaseIdentity mismatch stays fail-closed without latching rollbackRequested; admission revoke stays restore', async (t) => {
  const fx = await openLibraryFixture(t);
  const { journal, postApplyLiveDb, libraryBId } = await fx.commitCrossLibraryRestore();
  const mismatched = { ...postApplyLiveDb, databaseIdentity: 'f'.repeat(64) };
  const raw = await fx.writeJournal({ ...journal, postApplyLiveDb: mismatched });

  const gateway = fx.makeGateway();
  assert.equal(await gateway.canKeepCurrentLibrary(), false);
  assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
  assert.deepEqual(fx.calls.map((call) => call.method), ['library.package.inspect', 'library.package.restore.status']);
  assert.equal(await readFile(fx.journalPath, 'utf8'), raw);
  assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });

  // Admission rejection before dispatch must not flip journal to rollback.
  const rawValid = await fx.writeJournal(journal);
  assert.deepEqual(await gateway.rollbackPackage('', async () => {
    throw new Error('User revoked admission');
  }), { state: 'interrupted' });
  assert.equal(await readFile(fx.journalPath, 'utf8'), rawValid);
  assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });

  // Portable and system journals never expose keepCurrentLibrary.
  await fx.writeJournal({
    schemaVersion: 1,
    operationId: journal.operationId,
    packageSha256: journal.packageSha256,
    bundleSha256: journal.bundleSha256,
    rollbackKind: 'portable',
    rollbackSha256: journal.packageSha256,
    rollbackRequested: true,
    unprotected: true,
  });
  assert.equal(await gateway.canKeepCurrentLibrary(), false);

  const sysHash = 'a'.repeat(64);
  const sysOpId = `quarantined-v1-${sysHash.slice(0, 8)}-${sysHash.slice(8, 12)}-${sysHash.slice(12, 16)}-${sysHash.slice(16, 20)}-${sysHash.slice(20, 32)}`;
  await fx.writeJournal({
    schemaVersion: 1,
    origin: 'system',
    operationId: sysOpId,
    packageSha256: journal.packageSha256,
    bundleSha256: sysHash,
    rollbackKind: 'physical',
    rollbackId: journal.rollbackId,
    rollbackSha256: journal.rollbackSha256,
    rollbackRequested: true,
    unprotected: true,
  });
  assert.equal(await gateway.canKeepCurrentLibrary(), false);

  // Explicit keepCurrentLibrary still works when an older build already persisted rollbackRequested + mismatched dbId.
  await fx.writeJournal({ ...journal, postApplyLiveDb: mismatched, rollbackRequested: true });
  assert.equal(await gateway.canKeepCurrentLibrary(), true);
  assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
  assert.deepEqual(await gateway.keepCurrentLibrary(''), { state: 'cancelled', rollbackKeptCurrent: true });
  assert.deepEqual(await shelfBookIds(fx.cliA), ['from-library-b']);
  assert.equal((await observeProof(fx.cliA)).libraryId, libraryBId);
});

test('S02: truncated restore.json quarantines once across two restarts, preserves evidence/books, and cleans staging before marker', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-b1a-s02-'));
  const recoveryDir = join(root, 'reader-local-recovery');
  const booksDir = join(root, 'local-books');
  const originalBook = join(booksDir, 'user-book.txt');
  const journalPath = join(recoveryDir, 'restore.json');
  const pendingPath = join(recoveryDir, 'pending.readerbackup');
  const rollbackPath = join(recoveryDir, 'rollback.metadata');
  const truncated = '{"schemaVersion":1,"oper';
  const globals = globalThis as Record<string, unknown>;
  try {
    await mkdir(recoveryDir, { recursive: true });
    await mkdir(booksDir, { recursive: true });
    await writeFile(originalBook, 'user-original-content', 'utf8');
    await writeFile(pendingPath, 'pending-bytes', 'utf8');
    await writeFile(rollbackPath, 'rollback-bytes', 'utf8');
    await writeFile(journalPath, truncated, 'utf8');

    const ctx = { filesDir: root, getApplicationContext: () => ({ filesDir: root }) };
    const runtime = { getUIAbilityContext: () => ctx };

    // Restart #1: truncates -> quarantined, raw bytes preserved, books untouched.
    const restart1 = new LocalRecoveryGateway(runtime as never);
    await assert.rejects(() => restart1.pendingRecovery(), (err: unknown) => err instanceof LocalRecoveryJournalCorruptError);
    assert.equal(await restart1.hasQuarantinedRecoveryJournal(), true);
    const entriesAfterRestart1 = (await readdir(recoveryDir)).filter((name) => name.startsWith('restore.json.corrupt-'));
    assert.equal(entriesAfterRestart1.length, 1);
    const corruptPath = join(recoveryDir, entriesAfterRestart1[0]);
    assert.equal(await readFile(corruptPath, 'utf8'), truncated);
    assert.equal(await readFile(pendingPath, 'utf8'), 'pending-bytes');
    assert.equal(await readFile(rollbackPath, 'utf8'), 'rollback-bytes');
    assert.equal(await readFile(originalBook, 'utf8'), 'user-original-content');

    // Restart #2: still throws corrupt error, still single preserved marker, operations stay blocked.
    const restart2 = new LocalRecoveryGateway(runtime as never);
    await assert.rejects(() => restart2.pendingRecovery(), (err: unknown) => err instanceof LocalRecoveryJournalCorruptError);
    assert.equal(await restart2.hasQuarantinedRecoveryJournal(), true);
    const entriesAfterRestart2 = (await readdir(recoveryDir)).filter((name) => name.startsWith('restore.json.corrupt-'));
    assert.deepEqual(entriesAfterRestart2, entriesAfterRestart1);
    assert.equal(await readFile(corruptPath, 'utf8'), truncated);
    assert.deepEqual(await restart2.applyPackage(''), { state: 'interrupted' });
    assert.deepEqual(await restart2.unlockCandidatePackage('secret', () => true), { state: 'interrupted' });

    // Unlink failure on staging must leave restore.json.corrupt-* intact so disposal remains retryable.
    let failOnce = true;
    globals['__b1aFsHooks'] = {
      beforeUnlink: async (target: string) => {
        if (failOnce && target === pendingPath) {
          failOnce = false;
          throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        }
      },
    };
    await assert.rejects(() => restart2.discardQuarantinedRecoveryJournal(), /EBUSY/);
    assert.equal(await readFile(corruptPath, 'utf8'), truncated);
    assert.equal(await restart2.hasQuarantinedRecoveryJournal(), true);

    // Retry after user confirmation clears staging and corrupt marker without touching user original books.
    await restart2.discardQuarantinedRecoveryJournal();
    assert.equal(await restart2.hasQuarantinedRecoveryJournal(), false);
    assert.equal(await restart2.pendingRecovery(), undefined);
    assert.deepEqual(await readdir(recoveryDir), []);
    assert.equal(await readFile(originalBook, 'utf8'), 'user-original-content');
  } finally {
    delete globals['__b1aFsHooks'];
    await rm(root, { recursive: true, force: true });
  }
});

test('S10 clearPreview reclaims idle pending.readerbackup when no journal or quarantine exists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-s10-clear-preview-'));
  const recoveryDir = join(root, 'reader-local-recovery');
  await mkdir(recoveryDir, { recursive: true });
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    request: async () => ({ data: {} }),
  };
  try {
    const gateway = new LocalRecoveryGateway(runtime as never, {
      filesDir: root,
      capture: async () => ({ content: '{}', packageSha256: '0'.repeat(64), localOriginals: [] }),
      retainedLocalBookSourcePath: async () => undefined,
    });
    const pendingPath = join(recoveryDir, 'pending.readerbackup');
    const candidatePath = join(recoveryDir, 'candidate.readerbackup');
    await writeFile(pendingPath, 'unaccepted-preview');
    await writeFile(candidatePath, 'unaccepted-candidate');
    gateway.clearPreview();
    for (let i = 0; i < 40 && (await readdir(recoveryDir)).length > 0; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.deepEqual(await readdir(recoveryDir), []);

    // Active restore.json must protect pending.readerbackup from clearPreview().
    // Await idle cleanup deterministically via performOwned() (returns interrupted on active journal).
    await writeFile(pendingPath, 'active-restore-bundle');
    await writeFile(join(recoveryDir, 'restore.json'), '{"schemaVersion":1}');
    gateway.clearPreview();
    assert.deepEqual(await gateway.applyPackage(''), { state: 'interrupted' });
    assert.deepEqual((await readdir(recoveryDir)).sort(), ['pending.readerbackup', 'restore.json']);

    // Quarantined restore.json.corrupt-* must also protect pending.readerbackup.
    await rm(join(recoveryDir, 'restore.json'));
    await writeFile(join(recoveryDir, 'restore.json.corrupt-1700000000000'), '{corrupt');
    gateway.clearPreview();
    assert.deepEqual(await gateway.applyPackage(''), { state: 'interrupted' });
    assert.deepEqual(
      (await readdir(recoveryDir)).sort(),
      ['pending.readerbackup', 'restore.json.corrupt-1700000000000'],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
