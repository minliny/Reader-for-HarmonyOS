import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/LocalRecoveryFile': `export const recoveryUtf8 = text => new TextEncoder().encode(text);
        export class LocalRecoveryFileError extends Error {
          constructor(reason) { super(reason); this.reason = reason; }
        }
        export const LOCAL_RECOVERY_MAX_BYTES = 512 * 1024 * 1024;
        const unused = () => { throw new Error('The refused operation must not access backup bytes'); };
        export const detectRecoveryFileFormat = unused, openPlainRecoveryFile = unused, openRecoveryFile = unused,
          recoveryCopyBytes = unused, recoveryDigest = unused, recoveryHashFile = unused, recoveryOutput = unused,
          recoveryRead = unused, recoveryReserve = unused, recoveryText = unused, recoveryVisitFile = unused,
          sealPlainRecoveryFile = unused, sealRecoveryFile = unused, selectRecoveryDocument = unused;
        export const recoveryWithFile = async (_path, _mode, action) => action({ fd: 0 });`,
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});
const { LocalRecoveryGateway } = await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
hooks.deregister();

test('a cold plaintext rollback rechecks user admission before any physical restore and preserves the same journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-test-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = {
    schemaVersion: 1,
    operationId: 'quarantined-v1-11111111-2222-3333-4444-555555555555',
    packageSha256: 'a'.repeat(64),
    bundleSha256: 'b'.repeat(64),
    rollbackKind: 'physical',
    rollbackId: 'c'.repeat(32),
    rollbackSha256: 'd'.repeat(64),
    rollbackRequested: true,
    unprotected: true,
  };
  const original = JSON.stringify(journal);
  let admissions = 0;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    request: () => assert.fail('Core must receive no request after the user revokes admission'),
  };
  try {
    await writeFile(file, original);
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    const cancelledAtAdmission = async (): Promise<void> => {
      admissions++;
      throw new Error('User revoked admission');
    };
    assert.deepEqual(await gateway.rollbackPackage('', cancelledAtAdmission), { state: 'interrupted' });
    assert.equal(admissions, 1);
    assert.equal(await readFile(file, 'utf8'), original);
    await writeFile(file, JSON.stringify({ ...journal, unprotected: undefined }));
    assert.deepEqual(await gateway.rollbackPackage('', cancelledAtAdmission), { state: 'rejected' });
    assert.equal(admissions, 1);

    // Encrypted physical rollback must attempt passphrase verification via openPending (not skip to rollback).
    assert.deepEqual(await gateway.rollbackPackage('secret', cancelledAtAdmission), { state: 'interrupted' });
    assert.equal(admissions, 1);
  } finally {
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

test('physical rollback rejects live-DB writeGeneration drift and preserves restore journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-drift-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = samplePhysicalJournal(true);
  const raw = JSON.stringify(journal);
  let restoreDispatches = 0;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => ({
      ...SAMPLE_PROOF,
      writeGeneration: `43:${'5'.repeat(64)}`,
    }),
    async request(method: string) {
      if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
      assert.fail(`Drifted live DB must prevent ${method}`);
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

test('R13: physical rollback succeeds for committedCurrent when postApplyLiveDb matches and rejects drift or missing postApplyLiveDb', async () => {
  // Case A: postApplyLiveDb matches currentProof -> rollback succeeds.
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-committed-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const postApplyProof = {
    ...SAMPLE_PROOF,
    writeGeneration: `44:${'9'.repeat(64)}`,
  };
  const journal = { ...samplePhysicalJournal(true), postApplyLiveDb: postApplyProof };
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let persistedBeforeRestore: Record<string, unknown> | undefined;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => postApplyProof,
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === 'library.package.restore.status') {
        return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'committedCurrent' } };
      }
      if (method === 'runtime.storage.backup.restore') {
        persistedBeforeRestore = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
        return { data: { restored: true, backupId: journal.rollbackId, sha256: journal.rollbackSha256 } };
      }
      throw new Error(`Unexpected method ${method}`);
    },
  };
  try {
    await writeFile(file, JSON.stringify(journal));
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.deepEqual(calls.map(c => c.method), [
      'library.package.restore.status',
      'runtime.storage.backup.restore',
    ]);
    assert.equal(persistedBeforeRestore?.rollbackDispatched, true);
    assert.equal(await gateway.pendingRecovery(), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  // Case B & C: missing postApplyLiveDb OR writeGeneration drift beyond postApplyLiveDb rejects and preserves journal.
  for (const scenario of ['missingPostApply', 'postApplyDrifted'] as const) {
    const rejectRoot = await mkdtemp(join(tmpdir(), `reader-r13-${scenario}-`));
    const rejectDir = join(rejectRoot, 'reader-local-recovery');
    await mkdir(rejectDir);
    const rejectFile = join(rejectDir, 'restore.json');
    const badJournal = scenario === 'missingPostApply'
      ? samplePhysicalJournal(true)
      : { ...samplePhysicalJournal(true), postApplyLiveDb: postApplyProof };
    const rawBad = JSON.stringify(badJournal);
    let restoreDispatches = 0;
    const rejectRuntime = {
      getUIAbilityContext: () => ({ filesDir: rejectRoot }),
      observeLiveDatabaseProof: async () => ({
        ...postApplyProof,
        writeGeneration: `45:${'8'.repeat(64)}`,
      }),
      async request(method: string) {
        if (method === 'library.package.restore.status') {
          return { data: { operationId: badJournal.operationId, packageSha256: badJournal.packageSha256, status: 'committedCurrent' } };
        }
        if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
        assert.fail(`Rejected committedCurrent drift must block ${method}`);
      },
    };
    try {
      await writeFile(rejectFile, rawBad);
      const rejectGateway = new LocalRecoveryGateway(rejectRuntime as never);
      assert.deepEqual(await rejectGateway.rollbackPackage(''), { state: 'interrupted' });
      assert.equal(restoreDispatches, 0);
      assert.equal(await readFile(rejectFile, 'utf8'), rawBad);
    } finally {
      await rm(rejectRoot, { recursive: true, force: true });
    }
  }
});

test('physical rollback rejects committedSuperseded and databaseIdentity mismatch, and preserves journal', async () => {
  for (const scenario of ['committedSuperseded', 'identityMismatch'] as const) {
    const root = await mkdtemp(join(tmpdir(), `reader-recovery-${scenario}-`));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const journal = samplePhysicalJournal(true);
    const raw = JSON.stringify(journal);
    let restoreDispatches = 0;
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      observeLiveDatabaseProof: async () =>
        scenario === 'identityMismatch'
          ? { ...SAMPLE_PROOF, databaseIdentity: 'f'.repeat(64) }
          : SAMPLE_PROOF,
      async request(method: string) {
        if (method === 'library.package.restore.status') {
          return {
            data: {
              operationId: journal.operationId,
              packageSha256: journal.packageSha256,
              status: scenario === 'committedSuperseded' ? 'committedSuperseded' : 'committedCurrent',
            },
          };
        }
        if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
        assert.fail(`Rejected state must block ${method}`);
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

test('physical rollback succeeds when live-DB proof matches and parent status is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-ok-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = samplePhysicalJournal(true);
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => SAMPLE_PROOF,
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      if (method === 'library.package.restore.status') {
        return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'missing' } };
      }
      if (method === 'runtime.storage.backup.restore') {
        return { data: { restored: true, backupId: journal.rollbackId, sha256: journal.rollbackSha256 } };
      }
      throw new Error(`Unexpected method ${method}`);
    },
  };
  try {
    await writeFile(file, JSON.stringify(journal));
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.deepEqual(calls.map(c => c.method), ['library.package.restore.status', 'runtime.storage.backup.restore']);
    assert.deepEqual(calls[1].params, { backupId: journal.rollbackId, expectedSha256: journal.rollbackSha256 });
    assert.equal(await gateway.pendingRecovery(), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
