import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LocalRecoveryGateway } from './portable-backup-gateway-fixture.ts';

test('a cold plaintext rollback rechecks user admission before any physical restore and preserves the same journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-test-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const pendingFile = join(directory, 'pending.readerbackup');
  const pendingBytes = Buffer.from('ReaderLocalRecovery/1\nopaque encrypted test bytes');
  const journal = {
    schemaVersion: 1,
    operationId: 'quarantined-v1-11111111-2222-3333-4444-555555555555',
    packageSha256: 'a'.repeat(64),
    bundleSha256: createHash('sha256').update(pendingBytes).digest('hex'),
    rollbackKind: 'physical',
    rollbackId: 'c'.repeat(32),
    rollbackSha256: 'd'.repeat(64),
    rollbackRequested: true,
    unprotected: true,
  };
  const original = JSON.stringify(journal);
  let admissions = 0;
  const requests: string[] = [];
  const attemptedOpens: Array<{ path: string; passphrase: string }> = [];
  const globals = globalThis as Record<string, unknown>;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    request(method: string) {
      requests.push(method);
      throw new Error('Core must receive no request after the user revokes admission');
    },
  };
  try {
    globals['__portableBackupEncryptedOpen'] = (path: string, passphrase: string) => {
      attemptedOpens.push({ path, passphrase });
    };
    await writeFile(file, original);
    await writeFile(pendingFile, pendingBytes);
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    const cancelledAtAdmission = async (): Promise<void> => {
      admissions++;
      throw new Error('User revoked admission');
    };
    assert.deepEqual(await gateway.rollbackPackage('', cancelledAtAdmission), { state: 'interrupted' });
    assert.equal(admissions, 1);
    assert.equal(await readFile(file, 'utf8'), original);
    assert.deepEqual(requests, []);
    assert.deepEqual(attemptedOpens, []);
    const encryptedJournal = JSON.stringify({ ...journal, unprotected: undefined });
    await writeFile(file, encryptedJournal);
    assert.deepEqual(await gateway.rollbackPackage('', cancelledAtAdmission), { state: 'rejected' });
    assert.equal(admissions, 1);
    assert.deepEqual(attemptedOpens, []);

    // Encrypted physical rollback must attempt passphrase verification via openPending (not skip to rollback).
    assert.deepEqual(await gateway.rollbackPackage('secret', cancelledAtAdmission), { state: 'interrupted' });
    assert.equal(admissions, 1);
    assert.deepEqual(attemptedOpens, [{ path: pendingFile, passphrase: 'secret' }]);
    assert.deepEqual(requests, []);
    assert.equal(await readFile(file, 'utf8'), encryptedJournal);
    assert.deepEqual(await readFile(pendingFile), pendingBytes);
  } finally {
    delete globals['__portableBackupEncryptedOpen'];
    await rm(root, { recursive: true, force: true });
  }
});

const SAMPLE_PROOF = {
  schemaVersion: 1 as const,
  databaseIdentity: '1'.repeat(64),
  libraryId: '2'.repeat(32),
  writerInstanceId: '3'.repeat(64),
  writeGeneration: `42:${'4'.repeat(64)}`,
};

function samplePhysicalJournal(withProof: boolean) {
  return {
    schemaVersion: 1,
    operationId: 'quarantined-v1-11111111-2222-3333-4444-555555555555',
    packageSha256: 'a'.repeat(64),
    bundleSha256: 'b'.repeat(64),
    rollbackKind: 'physical',
    rollbackId: 'c'.repeat(32),
    rollbackSha256: 'd'.repeat(64),
    rollbackRequested: true,
    unprotected: true,
    ...(withProof ? { rollbackLiveDb: SAMPLE_PROOF } : {}),
  };
}

test('physical rollback fails closed without dispatching restore when legacy journal lacks live-DB proof', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-legacy-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const raw = JSON.stringify(samplePhysicalJournal(false));
  let restoreDispatches = 0;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => SAMPLE_PROOF,
    async request(method: string) {
      if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
      assert.fail(`Legacy physical rollback without live-DB proof must not call ${method}`);
    },
  };
  try {
    await writeFile(file, raw);
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
    assert.equal(restoreDispatches, 0);
    assert.equal(await readFile(file, 'utf8'), raw);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// The locked Core emits committedHistorical; retain the old malformed wire value at the Host boundary.
test('physical rollback rejects an unexpected committedSuperseded parent status even with matching proofs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-unknown-status-'));
  const directory = join(root, 'reader-local-recovery');
  const file = join(directory, 'restore.json');
  const journal = { ...samplePhysicalJournal(true), postApplyLiveDb: SAMPLE_PROOF };
  const raw = JSON.stringify(journal);
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => SAMPLE_PROOF,
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method !== 'library.package.restore.status') throw new Error(`Unexpected ${method}`);
      return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'committedSuperseded' } };
    },
  };
  try {
    await mkdir(directory);
    await writeFile(file, raw);
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
    assert.deepEqual(calls, [{ method: 'library.package.restore.status',
      params: { operationId: journal.operationId, packageSha256: journal.packageSha256 } }]);
    assert.equal(await readFile(file, 'utf8'), raw);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R12: rollbackDispatched without completion fails closed; rollbackCompleted finishes journal without re-dispatching restore', async () => {
  // Case A: crash after saving rollbackDispatched=true (no rollbackCompleted) keeps journal and returns interrupted.
  const root = await mkdtemp(join(tmpdir(), 'reader-r12-dispatched-only-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const pendingJournal = { ...samplePhysicalJournal(true), rollbackDispatched: true };
  const rawPending = JSON.stringify(pendingJournal);
  let restoreDispatches = 0;
  const pendingRuntime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => SAMPLE_PROOF,
    async request(method: string) {
      if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
      throw new Error(`Unexpected method ${method}`);
    },
  };
  try {
    await writeFile(file, rawPending);
    const gateway = new LocalRecoveryGateway(pendingRuntime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
    assert.equal(restoreDispatches, 0);
    assert.equal(await readFile(file, 'utf8'), rawPending);
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  // Case B: crash after persisted rollbackCompleted=true finishes journal cleanly with zero extra restore calls.
  const doneRoot = await mkdtemp(join(tmpdir(), 'reader-r12-completed-'));
  const doneDir = join(doneRoot, 'reader-local-recovery');
  await mkdir(doneDir);
  const doneFile = join(doneDir, 'restore.json');
  const completedJournal = { ...samplePhysicalJournal(true), rollbackDispatched: true, rollbackCompleted: true };
  let doneRestores = 0;
  const doneRuntime = {
    getUIAbilityContext: () => ({ filesDir: doneRoot }),
    observeLiveDatabaseProof: async () => SAMPLE_PROOF,
    async request(method: string) {
      if (method === 'runtime.storage.backup.restore') doneRestores += 1;
      throw new Error(`Unexpected method ${method}`);
    },
  };
  try {
    await writeFile(doneFile, JSON.stringify(completedJournal));
    const gateway = new LocalRecoveryGateway(doneRuntime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.equal(doneRestores, 0);
    assert.equal(await gateway.pendingRecovery(), undefined);
  } finally {
    await rm(doneRoot, { recursive: true, force: true });
  }
});
