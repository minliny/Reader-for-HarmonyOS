import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject, RequestOptions } from '@reader/core-harmony';
import { resolveCoreRecoveryPassphrase } from '../../entry/src/main/ets/common/LocalRecoveryFormat.ts';
import type { LocalRecoveryLiveDatabaseProof } from '../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts';
import { importDownloadSource } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { LocalRecoveryGateway } from './portable-backup-gateway-fixture.ts';

type Core = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type LiveProof = LocalRecoveryLiveDatabaseProof;
type PhysicalJournal = {
  schemaVersion: 1;
  operationId: string;
  packageSha256: string;
  bundleSha256: string;
  rollbackKind: 'physical';
  rollbackId: string;
  rollbackSha256: string;
  rollbackRequested: true;
  unprotected: true;
  rollbackLiveDb: LiveProof;
  postApplyLiveDb?: LiveProof;
};

const sourceId = 'portable-backup-test';
const password = resolveCoreRecoveryPassphrase('');

async function addShelfBook(cli: Core, bookId: string): Promise<void> {
  await cli.request('bookshelf.add', { sourceId, bookId, title: bookId, author: '' });
}

async function shelfBookIds(cli: Core): Promise<string[]> {
  const { data } = await cli.request('bookshelf.list');
  assert.ok(Array.isArray(data['books']));
  return (data['books'] as JsonObject[]).map((book) => {
    assert.equal(typeof book['bookId'], 'string');
    return book['bookId'] as string;
  }).sort();
}

async function exportPackage(cli: Core) {
  const { data } = await cli.request('library.package.export', { password });
  const { content, packageSha256 } = data;
  assert.ok(typeof content === 'string' && content.length > 0);
  assert.ok(typeof packageSha256 === 'string');
  assert.match(packageSha256, /^[0-9a-f]{64}$/);
  return { content, packageSha256 };
}

async function applyPackage(cli: Core, operationId: string, archive: Awaited<ReturnType<typeof exportPackage>>): Promise<void> {
  const { data } = await cli.request('library.package.restore.apply', {
    ...archive, operationId, password, quarantineRestoredRules: true,
  });
  assert.deepEqual(data, { operationId, packageSha256: archive.packageSha256, status: 'committedCurrent' });
}

async function openFixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'reader-portable-backup-'));
  const filesDir = join(root, 'host-files');
  const journalDirectory = join(filesDir, 'reader-local-recovery');
  const file = join(journalDirectory, 'restore.json');
  const dataDirectory = join(root, 'core-data');
  let cli: Core | undefined;
  t.after(async () => {
    try {
      await cli?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  await mkdir(journalDirectory, { recursive: true });
  cli = await createRealCoreCliRuntime({ dataDirectory, filesDir, freshStorageFormat: 'library50' });
  const { data: info } = await cli.request('core.info');
  const storage = info['storageFormat'] as JsonObject;
  assert.equal(storage['format'], 'library50');
  assert.equal((storage['capabilities'] as JsonObject)['physicalBackup'], true);
  await importDownloadSource(cli, sourceId);
  await addShelfBook(cli, 'before-restore');
  const { data: backup } = await cli.request('runtime.storage.backup.create');
  const { backupId, sha256 } = backup;
  assert.equal(backup['format'], 'library50');
  assert.equal(backup['schemaUserVersion'], 50);
  assert.ok(typeof backupId === 'string');
  assert.match(backupId, /^[0-9a-f]{32}$/);
  assert.ok(typeof sha256 === 'string');
  assert.match(sha256, /^[0-9a-f]{64}$/);
  const initialProof = backup['liveProof'] as LiveProof;
  assert.equal(initialProof?.schemaVersion, 1);
  assert.match(initialProof.databaseIdentity, /^[0-9a-f]{64}$/);
  assert.match(initialProof.libraryId, /^[0-9a-f]{32}$/);
  assert.match(initialProof.writerInstanceId, /^[0-9a-f]{64}$/);
  assert.match(initialProof.writeGeneration, /^[0-9]{1,20}:[0-9a-f]{64}$/);

  async function observeProof(): Promise<LiveProof> {
    assert.ok(cli);
    const { data } = await cli.request('runtime.storage.backup.restore.status', {
      operationId: `probe-${randomUUID()}`,
    });
    const liveProof = data['liveProof'] as LiveProof | null | undefined;
    assert.ok(liveProof);
    return liveProof;
  }

  const originalArchive = await exportPackage(cli);
  let journal: PhysicalJournal = {
    schemaVersion: 1,
    operationId: `quarantined-v1-${randomUUID()}`,
    packageSha256: originalArchive.packageSha256,
    bundleSha256: originalArchive.packageSha256,
    rollbackKind: 'physical',
    rollbackId: backupId,
    rollbackSha256: sha256,
    rollbackRequested: true,
    unprotected: true,
    rollbackLiveDb: initialProof,
  };

  async function stageBookForRestore(bookId: string) {
    assert.ok(cli);
    // Export from this library so the incoming package preserves the physical backup's library identity.
    await addShelfBook(cli, bookId);
    const archive = await exportPackage(cli);
    const { data } = await cli.request('bookshelf.remove', { sourceId, bookId });
    assert.equal(data['removed'], true);
    assert.equal((await shelfBookIds(cli)).includes(bookId), false);
    return archive;
  }

  async function commitRestore() {
    assert.ok(cli);
    const incoming = await stageBookForRestore('imported-book');
    journal = { ...journal, packageSha256: incoming.packageSha256, bundleSha256: incoming.packageSha256 };
    await applyPackage(cli, journal.operationId, incoming);
    assert.ok((await shelfBookIds(cli)).includes('imported-book'));
    const proof = await observeProof();
    assert.equal(proof.libraryId, initialProof.libraryId);
    return proof;
  }

  async function commitNewerRestore() {
    assert.ok(cli);
    const newer = await stageBookForRestore('newer-book');
    assert.notEqual(newer.packageSha256, journal.packageSha256);
    await applyPackage(cli, `quarantined-v1-${randomUUID()}`, newer);
    assert.ok((await shelfBookIds(cli)).includes('newer-book'));
  }

  const calls: Array<{ method: string; params: JsonObject; timeoutMs?: number }> = [];
  const statuses: unknown[] = [];
  let persistedBeforeRestore: Record<string, unknown> | undefined;
  function gateway(observeLiveDatabaseProof: () => Promise<LiveProof>) {
    return new LocalRecoveryGateway({
      getUIAbilityContext: () => ({ filesDir }),
      observeLiveDatabaseProof,
      async request(method: string, params: JsonObject, options?: RequestOptions) {
        assert.ok(cli);
        calls.push({ method, params, timeoutMs: options?.timeoutMs });
        if (method === 'runtime.storage.backup.restore') {
          persistedBeforeRestore = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
        }
        const event = await cli.request(method, params);
        if (method === 'library.package.restore.status') {
          statuses.push(event.data['status']);
        }
        if (method === 'runtime.storage.backup.restore') {
          assert.equal(event.data['operationId'], params['operationId']);
          assert.equal(event.data['restored'], true);
          assert.equal(event.data['backupId'], journal.rollbackId);
          assert.equal(event.data['sha256'], journal.rollbackSha256);
        }
        return event;
      },
    } as never);
  }

  async function writeJournal(value: PhysicalJournal & Record<string, unknown>): Promise<string> {
    const raw = JSON.stringify(value);
    await writeFile(file, raw);
    return raw;
  }

  return {
    file, calls, statuses, observeProof, commitRestore, commitNewerRestore, gateway, writeJournal,
    get cli() { assert.ok(cli); return cli; },
    get journal() { return journal; },
    get persistedBeforeRestore() { return persistedBeforeRestore; },
    async addBook(bookId: string) {
      assert.ok(cli);
      await addShelfBook(cli, bookId);
    },
    async shelf() {
      assert.ok(cli);
      return shelfBookIds(cli);
    },
    async reopen() {
      assert.ok(cli);
      const pid = cli.sessionPid;
      await cli.close();
      cli = await createRealCoreCliRuntime({ dataDirectory, filesDir });
      assert.notEqual(cli.sessionPid, pid);
    },
  };
}

test('S-02 (real Core): physical rollback triggers physicalRestoreLiveProofStale on post-backup write, re-observes, and succeeds after confirmation', async (t) => {
  const fixture = await openFixture(t);
  await fixture.writeJournal(fixture.journal);
  await fixture.addBook('written-after-backup');
  const current = await fixture.observeProof();
  assert.equal(current.databaseIdentity, fixture.journal.rollbackLiveDb.databaseIdentity);
  assert.notEqual(current.writeGeneration, fixture.journal.rollbackLiveDb.writeGeneration);
  const gateway = fixture.gateway(async () => current);
  const first = await gateway.rollbackPackage('');
  assert.deepEqual(first, {
    state: 'interrupted',
    rollbackDecision: 'liveProofStale',
    rollbackReobservedProof: current,
  });
  assert.deepEqual(fixture.calls.map(c => c.method), ['library.package.restore.status', 'runtime.storage.backup.restore']);
  assert.deepEqual(fixture.statuses, ['missing']);
  assert.deepEqual(await fixture.shelf(), ['before-restore', 'written-after-backup']);
  assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });

  assert.deepEqual(await gateway.rollbackPackage('', undefined, {
    confirmDiscardChanges: true,
    expectedLiveProof: first.rollbackReobservedProof,
  }), { state: 'rolledBack' });
  assert.deepEqual(await fixture.shelf(), ['before-restore']);
  assert.equal(await gateway.pendingRecovery(), undefined);
});

test('R13 (real Core): physical rollback succeeds for committedCurrent when postApplyLiveDb matches and resolves missingPostApply or postApplyDrifted via Core stale confirmation', async (t) => {
  await t.test('matching post-apply proof restores the exact backup', async (t) => {
    const fixture = await openFixture(t);
    const postApplyLiveDb = await fixture.commitRestore();
    await fixture.writeJournal({ ...fixture.journal, postApplyLiveDb });
    await fixture.reopen();
    const gateway = fixture.gateway(() => fixture.observeProof());
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.deepEqual(fixture.calls.map(c => [c.method, c.timeoutMs]), [
      ['library.package.restore.status', 120_000],
      ['runtime.storage.backup.restore', undefined],
    ]);
    assert.deepEqual(fixture.statuses, ['committedCurrent']);
    assert.equal(fixture.persistedBeforeRestore?.rollbackDispatched, true);
    assert.equal(typeof fixture.persistedBeforeRestore?.rollbackOperationId, 'string');
    assert.deepEqual(fixture.persistedBeforeRestore?.rollbackDispatchLiveDb, postApplyLiveDb);
    assert.deepEqual(await fixture.shelf(), ['before-restore']);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });

  for (const scenario of ['missingPostApply', 'postApplyDrifted'] as const) {
    await t.test(scenario, async (t) => {
      const fixture = await openFixture(t);
      const postApplyLiveDb = await fixture.commitRestore();
      const journal = scenario === 'missingPostApply' ? fixture.journal : { ...fixture.journal, postApplyLiveDb };
      await fixture.writeJournal(journal);
      let current = postApplyLiveDb;
      if (scenario === 'postApplyDrifted') {
        await fixture.addBook('written-after-apply');
        current = await fixture.observeProof();
        assert.notEqual(current.writeGeneration, postApplyLiveDb.writeGeneration);
      }
      const shelfBeforeRejection = await fixture.shelf();
      const gateway = fixture.gateway(async () => current);
      const first = await gateway.rollbackPackage('');
      assert.deepEqual(first, {
        state: 'interrupted',
        rollbackDecision: 'liveProofStale',
        rollbackReobservedProof: current,
      });
      assert.deepEqual(fixture.calls.map(c => c.method), ['library.package.restore.status', 'runtime.storage.backup.restore']);
      assert.deepEqual(fixture.statuses, ['committedCurrent']);
      assert.deepEqual(await fixture.shelf(), shelfBeforeRejection);

      assert.deepEqual(await gateway.rollbackPackage('', undefined, {
        confirmDiscardChanges: true,
        expectedLiveProof: first.rollbackReobservedProof,
      }), { state: 'rolledBack' });
      assert.deepEqual(await fixture.shelf(), ['before-restore']);
      assert.equal(await gateway.pendingRecovery(), undefined);
    });
  }
});

test('Core historical parent receipt requires confirmation and databaseIdentity mismatch fails closed', async (t) => {
  await t.test('Core historical receipt', async (t) => {
    const fixture = await openFixture(t);
    await fixture.commitRestore();
    await fixture.commitNewerRestore();
    const current = await fixture.observeProof();
    assert.equal(current.libraryId, fixture.journal.rollbackLiveDb.libraryId);
    // Even a matching postApplyLiveDb cannot silently overwrite a newer restore without user confirmation.
    await fixture.writeJournal({ ...fixture.journal, postApplyLiveDb: current });
    const shelfBeforeRejection = await fixture.shelf();
    const gateway = fixture.gateway(async () => current);
    const first = await gateway.rollbackPackage('');
    assert.deepEqual(first, {
      state: 'interrupted',
      rollbackDecision: 'liveProofStale',
      rollbackReobservedProof: current,
    });
    assert.deepEqual(await fixture.shelf(), shelfBeforeRejection);
    assert.deepEqual(fixture.calls.map(c => c.method), ['library.package.restore.status', 'runtime.storage.backup.restore']);
    assert.deepEqual(fixture.statuses, ['committedHistorical']);
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    const persisted = JSON.parse(await readFile(fixture.file, 'utf8')) as Record<string, unknown>;
    assert.equal(persisted['rollbackRequested'], true);
    assert.equal(persisted['rollbackDispatched'], undefined);
  });

  await t.test('database identity mismatch despite an otherwise matching post-apply proof', async (t) => {
    const fixture = await openFixture(t);
    const realPostApply = await fixture.commitRestore();
    const mismatched = { ...realPostApply, databaseIdentity: 'f'.repeat(64) };
    const raw = await fixture.writeJournal({ ...fixture.journal, postApplyLiveDb: mismatched });
    const shelfBeforeRejection = await fixture.shelf();
    const gateway = fixture.gateway(async () => mismatched);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
    assert.deepEqual(fixture.calls.map(c => c.method), ['library.package.restore.status']);
    assert.deepEqual(fixture.statuses, ['committedCurrent']);
    assert.equal(await readFile(fixture.file, 'utf8'), raw);
    assert.deepEqual(await fixture.shelf(), shelfBeforeRejection);
  });
});

test('physical rollback succeeds when live-DB proof matches and parent status is missing', async (t) => {
  const fixture = await openFixture(t);
  await fixture.writeJournal(fixture.journal);
  await fixture.reopen();
  const gateway = fixture.gateway(fixture.observeProof);
  assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
  assert.deepEqual(fixture.calls.map(c => c.method), ['library.package.restore.status', 'runtime.storage.backup.restore']);
  assert.deepEqual(fixture.statuses, ['missing']);
  assert.deepEqual(fixture.calls[1].params, {
    operationId: `rollback-v1-${fixture.journal.operationId.slice('quarantined-v1-'.length)}`,
    backupId: fixture.journal.rollbackId,
    expectedSha256: fixture.journal.rollbackSha256,
    expectedLiveProof: fixture.journal.rollbackLiveDb,
  });
  assert.deepEqual(await fixture.shelf(), ['before-restore']);
  assert.equal(await gateway.pendingRecovery(), undefined);
});

test('S-03 / Q7 #10 (real Core): rollbackDispatched reconciles current, historical, and notCommitted against real Core across reopen', async (t) => {
  await t.test('current status after commit-before-journal-finish', async (t) => {
    const fixture = await openFixture(t);
    const rollbackOpId = `rollback-v1-${randomUUID()}`;
    await fixture.cli.request('runtime.storage.backup.restore', {
      operationId: rollbackOpId,
      backupId: fixture.journal.rollbackId,
      expectedSha256: fixture.journal.rollbackSha256,
      expectedLiveProof: fixture.journal.rollbackLiveDb,
    });
    await fixture.reopen();
    await fixture.writeJournal({
      ...fixture.journal,
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: fixture.journal.rollbackLiveDb,
    });
    const gateway = fixture.gateway(() => fixture.observeProof());
    assert.deepEqual(await gateway.resumePackage(''), { state: 'rolledBack' });
    assert.deepEqual(fixture.calls.map(c => c.method), ['runtime.storage.backup.restore.status']);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });

  await t.test('historical status after a newer restore replaced the rolled-back library', async (t) => {
    const fixture = await openFixture(t);
    const rollbackOpId = `rollback-v1-${randomUUID()}`;
    await fixture.cli.request('runtime.storage.backup.restore', {
      operationId: rollbackOpId,
      backupId: fixture.journal.rollbackId,
      expectedSha256: fixture.journal.rollbackSha256,
      expectedLiveProof: fixture.journal.rollbackLiveDb,
    });
    await fixture.commitNewerRestore();
    await fixture.reopen();
    await fixture.writeJournal({
      ...fixture.journal,
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: fixture.journal.rollbackLiveDb,
    });
    const gateway = fixture.gateway(() => fixture.observeProof());
    assert.deepEqual(await gateway.resumePackage(''), { state: 'rolledBack', rollbackSuperseded: true });
    assert.deepEqual(fixture.calls.map(c => c.method), ['runtime.storage.backup.restore.status']);
    assert.equal(await gateway.pendingRecovery(), undefined);
  });

  await t.test('notCommitted status allows keeping current library without re-dispatching restore', async (t) => {
    const fixture = await openFixture(t);
    await fixture.addBook('kept-after-uncommitted-dispatch');
    const current = await fixture.observeProof();
    const rollbackOpId = `rollback-v1-${randomUUID()}`;
    await fixture.writeJournal({
      ...fixture.journal,
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: current,
    });
    await fixture.reopen();
    const gateway = fixture.gateway(() => fixture.observeProof());
    assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted', rollbackDecision: 'notCommitted' });
    assert.deepEqual(fixture.calls.map(c => c.method), ['runtime.storage.backup.restore.status']);
    assert.deepEqual(await fixture.shelf(), ['before-restore', 'kept-after-uncommitted-dispatch']);

    assert.deepEqual(await gateway.keepCurrentLibrary(''), { state: 'cancelled', rollbackKeptCurrent: true });
    assert.equal(await gateway.pendingRecovery(), undefined);
    assert.deepEqual(await fixture.shelf(), ['before-restore', 'kept-after-uncommitted-dispatch']);
  });
});
