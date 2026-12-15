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

test('physical rollback without stored live-DB proof re-observes and requests confirmation without dispatching restore', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-legacy-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const raw = JSON.stringify(samplePhysicalJournal(false));
  let restoreDispatches = 0;
  let observedProof: typeof SAMPLE_PROOF | undefined = SAMPLE_PROOF;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => observedProof,
    async request(method: string) {
      if (method === 'library.package.restore.status') {
        return { data: { operationId: 'quarantined-v1-11111111-2222-3333-4444-555555555555', packageSha256: 'a'.repeat(64), status: 'missing' } };
      }
      if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
      assert.fail(`Legacy physical rollback without live-DB proof must not call ${method}`);
    },
  };
  try {
    await writeFile(file, raw);
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), {
      state: 'interrupted',
      rollbackDecision: 'liveProofStale',
      rollbackReobservedProof: SAMPLE_PROOF,
    });
    assert.equal(restoreDispatches, 0);
    assert.equal(await readFile(file, 'utf8'), raw);

    observedProof = undefined;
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

test('S-03 / Q7 #10: rollbackDispatched cold-start reconciles current, historical, notCommitted, unknown, RPC failure, and legacy journals', async (t) => {
  const updatedProof = { ...SAMPLE_PROOF, writeGeneration: `43:${'5'.repeat(64)}` };

  await t.test('current status marks rollbackCompleted, deletes restore.json, and returns rolledBack', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-q7-current-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const pendingFile = join(directory, 'pending.readerbackup');
    const rollbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
    const pendingJournal = {
      ...samplePhysicalJournal(true),
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: SAMPLE_PROOF,
    };
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      async request(method: string, params: Record<string, unknown>) {
        calls.push({ method, params });
        if (method === 'runtime.storage.backup.restore.status') {
          return {
            data: {
              operationId: rollbackOpId,
              status: 'current',
              liveProof: updatedProof,
              receipt: sampleStatusReceipt(pendingJournal),
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, JSON.stringify(pendingJournal));
      await writeFile(pendingFile, 'pending');
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), { state: 'rolledBack' });
      assert.deepEqual(calls, [{
        method: 'runtime.storage.backup.restore.status',
        params: { operationId: rollbackOpId, expectedLiveProof: SAMPLE_PROOF },
      }]);
      assert.equal(await gateway.pendingRecovery(), undefined);
      await assert.rejects(readFile(file, 'utf8'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('historical status deletes restore.json and reports rollbackSuperseded', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-q7-historical-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const rollbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
    const pendingJournal = {
      ...samplePhysicalJournal(true),
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: SAMPLE_PROOF,
    };
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      async request(method: string) {
        if (method === 'runtime.storage.backup.restore.status') {
          return {
            data: {
              operationId: rollbackOpId,
              status: 'historical',
              liveProof: updatedProof,
              receipt: sampleStatusReceipt(pendingJournal),
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, JSON.stringify(pendingJournal));
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), { state: 'rolledBack', rollbackSuperseded: true });
      assert.equal(await gateway.pendingRecovery(), undefined);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('notCommitted status presents re-rollback / keep-current options without auto-retrying', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-q7-not-committed-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const rollbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
    const journal = {
      ...samplePhysicalJournal(true),
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: SAMPLE_PROOF,
    };
    const raw = JSON.stringify(journal);
    let restoreCalls = 0;
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      observeLiveDatabaseProof: async () => updatedProof,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'runtime.storage.backup.restore.status') {
          return { data: { operationId: rollbackOpId, status: 'notCommitted', liveProof: SAMPLE_PROOF } };
        }
        if (method === 'runtime.storage.backup.restore') {
          restoreCalls += 1;
          assert.deepEqual(params['expectedLiveProof'], updatedProof);
          return {
            data: {
              operationId: params['operationId'],
              restored: true,
              backupId: journal.rollbackId,
              sha256: journal.rollbackSha256,
              format: 'library50',
              schemaUserVersion: 50,
              revokedResourceGrants: 0,
              resourceEvidenceRequiringValidation: 0,
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, raw);
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), {
        state: 'interrupted',
        rollbackDecision: 'notCommitted',
      });
      assert.equal(restoreCalls, 0);
      assert.equal(await readFile(file, 'utf8'), raw);

      // Choice 1: keep current library deletes restore.json without calling restore.
      assert.deepEqual(await gateway.keepCurrentLibrary(''), { state: 'cancelled', rollbackKeptCurrent: true });
      assert.equal(restoreCalls, 0);
      assert.equal(await gateway.pendingRecovery(), undefined);

      // Choice 2: re-observe & confirm discard changes re-dispatches restore with updatedProof.
      await writeFile(file, raw);
      const prepared = await gateway.preparePhysicalRollbackConfirmation('');
      assert.deepEqual(prepared, {
        state: 'interrupted',
        rollbackDecision: 'liveProofStale',
        rollbackReobservedProof: updatedProof,
      });
      assert.equal(restoreCalls, 0);
      assert.deepEqual(await gateway.rollbackPackage('', undefined, {
        confirmDiscardChanges: true,
        expectedLiveProof: prepared.rollbackReobservedProof,
      }), { state: 'rolledBack' });
      assert.equal(restoreCalls, 1);
      assert.equal(await gateway.pendingRecovery(), undefined);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('unknown status presents user choices, allocates distinct operationId on re-rollback, and handles keepCurrentLibrary', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-q7-unknown-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const rollbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
    const journal = {
      ...samplePhysicalJournal(true),
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: SAMPLE_PROOF,
    };
    const raw = JSON.stringify(journal);
    const restoreOpIds: string[] = [];
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      observeLiveDatabaseProof: async () => updatedProof,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'runtime.storage.backup.restore.status') {
          return { data: { operationId: rollbackOpId, status: 'unknown' } };
        }
        if (method === 'runtime.storage.backup.restore') {
          restoreOpIds.push(params['operationId'] as string);
          return {
            data: {
              operationId: params['operationId'],
              restored: true,
              backupId: journal.rollbackId,
              sha256: journal.rollbackSha256,
              format: 'library50',
              schemaUserVersion: 50,
              revokedResourceGrants: 0,
              resourceEvidenceRequiringValidation: 0,
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, raw);
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), {
        state: 'interrupted',
        rollbackDecision: 'unknown',
      });
      assert.equal(restoreOpIds.length, 0);
      assert.equal(await readFile(file, 'utf8'), raw);

      // Choice 1: keep current library deletes restore.json without calling restore.
      assert.deepEqual(await gateway.keepCurrentLibrary(''), { state: 'cancelled', rollbackKeptCurrent: true });
      assert.equal(restoreOpIds.length, 0);
      assert.equal(await gateway.pendingRecovery(), undefined);
      await assert.rejects(readFile(file, 'utf8'));

      // Choice 2: re-observe & confirm discard changes allocates a distinct operationId on re-rollback.
      await writeFile(file, raw);
      const prepared = await gateway.preparePhysicalRollbackConfirmation('');
      assert.deepEqual(await gateway.rollbackPackage('', undefined, {
        confirmDiscardChanges: true,
        expectedLiveProof: prepared.rollbackReobservedProof,
      }), { state: 'rolledBack' });
      assert.equal(restoreOpIds.length, 1);
      assert.notEqual(restoreOpIds[0], rollbackOpId);
      assert.ok(Buffer.byteLength(restoreOpIds[0], 'utf8') <= 128);
      assert.equal(await gateway.pendingRecovery(), undefined);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('legacy rollbackDispatched journal without rollbackOperationId allocates new UUID on unknown re-rollback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-q7-legacy-rerollback-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const fallbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
    const journal = {
      ...samplePhysicalJournal(true),
      rollbackDispatched: true,
    };
    const raw = JSON.stringify(journal);
    const statusOpIds: string[] = [];
    const restoreOpIds: string[] = [];
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      observeLiveDatabaseProof: async () => updatedProof,
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'library.package.restore.status') {
          return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'missing' } };
        }
        if (method === 'runtime.storage.backup.restore.status') {
          statusOpIds.push(params['operationId'] as string);
          return { data: { operationId: params['operationId'], status: 'unknown' } };
        }
        if (method === 'runtime.storage.backup.restore') {
          restoreOpIds.push(params['operationId'] as string);
          return {
            data: {
              operationId: params['operationId'],
              restored: true,
              backupId: journal.rollbackId,
              sha256: journal.rollbackSha256,
              format: 'library50',
              schemaUserVersion: 50,
              revokedResourceGrants: 0,
              resourceEvidenceRequiringValidation: 0,
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, raw);
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), {
        state: 'interrupted',
        rollbackDecision: 'unknown',
      });
      assert.deepEqual(statusOpIds, [fallbackOpId]);
      assert.equal(restoreOpIds.length, 0);

      const prepared = await gateway.preparePhysicalRollbackConfirmation('');
      assert.deepEqual(prepared, {
        state: 'interrupted',
        rollbackDecision: 'liveProofStale',
        rollbackReobservedProof: updatedProof,
      });
      assert.deepEqual(await gateway.rollbackPackage('', undefined, {
        confirmDiscardChanges: true,
        expectedLiveProof: prepared.rollbackReobservedProof,
      }), { state: 'rolledBack' });
      assert.equal(restoreOpIds.length, 1);
      assert.notEqual(restoreOpIds[0], fallbackOpId);
      assert.match(restoreOpIds[0], /^rollback-v1-[0-9a-f-]{36}$/);
      assert.equal(await gateway.pendingRecovery(), undefined);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('status RPC failure stays interrupted and preserves rollbackDispatched journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-q7-rpc-fail-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const pendingJournal = { ...samplePhysicalJournal(true), rollbackDispatched: true };
    const rawPending = JSON.stringify(pendingJournal);
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      async request(method: string) {
        if (method === 'runtime.storage.backup.restore.status') {
          throw new Error('Core storage unavailable');
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, rawPending);
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted' });
      assert.equal(await readFile(file, 'utf8'), rawPending);
      assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('legacy rollbackDispatched journal derives expectedLiveProof from parentStatus or omits E when unavailable', async () => {
    for (const scenario of ['committedCurrent', 'missing', 'none'] as const) {
      const root = await mkdtemp(join(tmpdir(), `reader-q7-legacy-${scenario}-`));
      const directory = join(root, 'reader-local-recovery');
      await mkdir(directory);
      const file = join(directory, 'restore.json');
      const postProof = { ...SAMPLE_PROOF, writerInstanceId: '9'.repeat(64) };
      const journal = scenario === 'none'
        ? { ...samplePhysicalJournal(false), rollbackDispatched: true }
        : {
          ...samplePhysicalJournal(true),
          rollbackDispatched: true,
          ...(scenario === 'committedCurrent' ? { postApplyLiveDb: postProof } : {}),
        };
      const statusCalls: Array<Record<string, unknown>> = [];
      const runtime = {
        getUIAbilityContext: () => ({ filesDir: root }),
        async request(method: string, params: Record<string, unknown>) {
          if (method === 'library.package.restore.status') {
            return {
              data: {
                operationId: journal.operationId,
                packageSha256: journal.packageSha256,
                status: scenario === 'committedCurrent' ? 'committedCurrent' : 'missing',
              },
            };
          }
          if (method === 'runtime.storage.backup.restore.status') {
            statusCalls.push(params);
            return {
              data: {
                operationId: params['operationId'],
                status: 'current',
                liveProof: SAMPLE_PROOF,
                receipt: sampleStatusReceipt(journal),
              },
            };
          }
          throw new Error(`Unexpected method ${method}`);
        },
      };
      try {
        await writeFile(file, JSON.stringify(journal));
        const gateway = new LocalRecoveryGateway(runtime as never);
        assert.deepEqual(await gateway.resumePackage(''), { state: 'rolledBack' });
        assert.equal(statusCalls.length, 1);
        assert.equal(statusCalls[0]['operationId'], 'rollback-v1-11111111-2222-3333-4444-555555555555');
        if (scenario === 'committedCurrent') {
          assert.deepEqual(statusCalls[0]['expectedLiveProof'], postProof);
        } else if (scenario === 'missing') {
          assert.deepEqual(statusCalls[0]['expectedLiveProof'], SAMPLE_PROOF);
        } else {
          assert.equal(Object.hasOwn(statusCalls[0], 'expectedLiveProof'), false);
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  await t.test('rollbackCompleted=true finishes journal cleanly with zero extra RPC calls', async () => {
    const doneRoot = await mkdtemp(join(tmpdir(), 'reader-r12-completed-'));
    const doneDir = join(doneRoot, 'reader-local-recovery');
    await mkdir(doneDir);
    const doneFile = join(doneDir, 'restore.json');
    const completedJournal = { ...samplePhysicalJournal(true), rollbackDispatched: true, rollbackCompleted: true };
    let rpcCalls = 0;
    const doneRuntime = {
      getUIAbilityContext: () => ({ filesDir: doneRoot }),
      async request() {
        rpcCalls += 1;
        throw new Error('Must not call Core when rollbackCompleted is true');
      },
    };
    try {
      await writeFile(doneFile, JSON.stringify(completedJournal));
      const gateway = new LocalRecoveryGateway(doneRuntime as never);
      assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
      assert.equal(rpcCalls, 0);
      assert.equal(await gateway.pendingRecovery(), undefined);
    } finally {
      await rm(doneRoot, { recursive: true, force: true });
    }
  });
});

test('S-02: physicalRestoreLiveProofStale re-observes live proof and retries only after user confirmation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-s02-stale-retry-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = samplePhysicalJournal(true);
  const reobserved = { ...SAMPLE_PROOF, writeGeneration: `43:${'6'.repeat(64)}` };
  const restoreParams: Array<Record<string, unknown>> = [];
  let attempt = 0;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => reobserved,
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'library.package.restore.status') {
        return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'missing' } };
      }
      if (method === 'runtime.storage.backup.restore') {
        restoreParams.push(params);
        attempt += 1;
        if (attempt === 1) {
          const err = new Error('live database changed since physical restore authorization') as Error & {
            event: { error: { code: string; details: Record<string, unknown> } };
          };
          err.event = { error: { code: 'INVALID_PARAMS', details: { reason: 'physicalRestoreLiveProofStale', recoverable: true } } };
          throw err;
        }
        return {
          data: {
            operationId: params['operationId'],
            restored: true,
            backupId: journal.rollbackId,
            sha256: journal.rollbackSha256,
            format: 'library50',
            schemaUserVersion: 50,
            revokedResourceGrants: 0,
            resourceEvidenceRequiringValidation: 0,
          },
        };
      }
      throw new Error(`Unexpected method ${method}`);
    },
  };
  try {
    await writeFile(file, JSON.stringify(journal));
    const gateway = new LocalRecoveryGateway(runtime as never);
    const first = await gateway.rollbackPackage('');
    assert.deepEqual(first, {
      state: 'interrupted',
      rollbackDecision: 'liveProofStale',
      rollbackReobservedProof: reobserved,
    });
    assert.equal(restoreParams.length, 1);
    assert.deepEqual(restoreParams[0]['expectedLiveProof'], SAMPLE_PROOF);
    assert.equal(typeof restoreParams[0]['operationId'], 'string');
    const savedAfterStale = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    assert.equal(savedAfterStale['rollbackDispatched'], undefined);

    const second = await gateway.rollbackPackage('', undefined, {
      confirmDiscardChanges: true,
      expectedLiveProof: first.rollbackReobservedProof,
    });
    assert.deepEqual(second, { state: 'rolledBack' });
    assert.equal(restoreParams.length, 2);
    assert.deepEqual(restoreParams[1]['expectedLiveProof'], reobserved);
    assert.equal(restoreParams[1]['operationId'], restoreParams[0]['operationId']);
    assert.equal(await gateway.pendingRecovery(), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function sampleStatusReceipt(journal: ReturnType<typeof samplePhysicalJournal>, overrides: Record<string, unknown> = {}) {
  return {
    backupId: journal.rollbackId,
    sha256: journal.rollbackSha256,
    format: 'library50',
    schemaUserVersion: 50,
    revokedResourceGrants: 0,
    resourceEvidenceRequiringValidation: 0,
    committedLibraryId: SAMPLE_PROOF.libraryId,
    committedWriterInstanceId: SAMPLE_PROOF.writerInstanceId,
    committedAt: 1700000000,
    ...overrides,
  };
}

test('Track 2D Gap 1: reconcileDispatchedPhysicalRollback rejects missing, mismatched, or unsupported receipt without deleting restore.json', async (t) => {
  const rollbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
  const baseJournal = {
    ...samplePhysicalJournal(true),
    rollbackDispatched: true,
    rollbackOperationId: rollbackOpId,
    rollbackDispatchLiveDb: SAMPLE_PROOF,
  };
  const updatedProof = { ...SAMPLE_PROOF, writeGeneration: `44:${'7'.repeat(64)}` };

  const invalidCases: Array<{ name: string; status: 'current' | 'historical'; receipt?: unknown }> = [
    { name: 'current with missing receipt', status: 'current', receipt: undefined },
    { name: 'historical with null receipt', status: 'historical', receipt: null },
    { name: 'current with mismatched backupId', status: 'current', receipt: sampleStatusReceipt(baseJournal, { backupId: 'e'.repeat(32) }) },
    { name: 'historical with mismatched sha256', status: 'historical', receipt: sampleStatusReceipt(baseJournal, { sha256: 'f'.repeat(64) }) },
    { name: 'current with unsupported format', status: 'current', receipt: sampleStatusReceipt(baseJournal, { format: 'legacy', schemaUserVersion: 46 }) },
    { name: 'current with mismatched schemaUserVersion', status: 'current', receipt: sampleStatusReceipt(baseJournal, { format: 'library50', schemaUserVersion: 49 }) },
  ];

  for (const scenario of invalidCases) {
    await t.test(scenario.name, async () => {
      const root = await mkdtemp(join(tmpdir(), 'reader-2d-gap1-'));
      const directory = join(root, 'reader-local-recovery');
      await mkdir(directory);
      const file = join(directory, 'restore.json');
      const raw = JSON.stringify(baseJournal);
      const runtime = {
        getUIAbilityContext: () => ({ filesDir: root }),
        async request(method: string) {
          if (method === 'runtime.storage.backup.restore.status') {
            return {
              data: {
                operationId: rollbackOpId,
                status: scenario.status,
                liveProof: updatedProof,
                ...(scenario.receipt !== undefined ? { receipt: scenario.receipt } : {}),
              },
            };
          }
          throw new Error(`Unexpected method ${method}`);
        },
      };
      try {
        await writeFile(file, raw);
        const gateway = new LocalRecoveryGateway(runtime as never);
        assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted' });
        assert.equal(await readFile(file, 'utf8'), raw);
        assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }

  await t.test('synchronous runtime.storage.backup.restore rejects unsupported format/schemaUserVersion without deleting restore.json', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-2d-gap1-sync-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const journal = samplePhysicalJournal(true);
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'library.package.restore.status') {
          return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'missing' } };
        }
        if (method === 'runtime.storage.backup.restore') {
          return {
            data: {
              operationId: params['operationId'],
              restored: true,
              backupId: journal.rollbackId,
              sha256: journal.rollbackSha256,
              format: 'library50',
              schemaUserVersion: 48,
              revokedResourceGrants: 0,
              resourceEvidenceRequiringValidation: 0,
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, JSON.stringify(journal));
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.rollbackPackage(''), { state: 'interrupted' });
      const saved = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
      assert.equal(saved['rollbackCompleted'], undefined);
      assert.deepEqual(await gateway.pendingRecovery(), { action: 'rollback', needsPassphrase: false });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

test('Track 2D Gap 2: rollbackStatus is persisted before finishJournal and cold restart preserves rollbackSuperseded=true', async (t) => {
  await t.test('historical status persists rollbackStatus=historical before finishJournal and survives unlink crash', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-2d-gap2-save-'));
    const directory = join(root, 'reader-local-recovery');
    await mkdir(directory);
    const file = join(directory, 'restore.json');
    const rollbackOpId = 'rollback-v1-11111111-2222-3333-4444-555555555555';
    const baseJournal = {
      ...samplePhysicalJournal(true),
      rollbackDispatched: true,
      rollbackOperationId: rollbackOpId,
      rollbackDispatchLiveDb: SAMPLE_PROOF,
    };
    const updatedProof = { ...SAMPLE_PROOF, writeGeneration: `45:${'8'.repeat(64)}` };
    const runtime = {
      getUIAbilityContext: () => ({ filesDir: root }),
      async request(method: string) {
        if (method === 'runtime.storage.backup.restore.status') {
          return {
            data: {
              operationId: rollbackOpId,
              status: 'historical',
              liveProof: updatedProof,
              receipt: sampleStatusReceipt(baseJournal),
            },
          };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    };
    try {
      await writeFile(file, JSON.stringify(baseJournal));
      let journalAtUnlink: Record<string, unknown> | undefined;
      let throwOnce = true;
      (globalThis as Record<string, unknown>).__portableBackupFsHooks = {
        beforeUnlink: async (target: string) => {
          if (throwOnce && target === file) {
            throwOnce = false;
            journalAtUnlink = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
            throw Object.assign(new Error('CRASH_BEFORE_UNLINK'), { code: 'EIO' });
          }
        },
      };
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted' });
      assert.equal(journalAtUnlink?.['rollbackCompleted'], true);
      assert.equal(journalAtUnlink?.['rollbackStatus'], 'historical');

      // Cold restart (no further Core RPCs) must preserve rollbackSuperseded: true and clean up restore.json.
      const coldRuntime = {
        getUIAbilityContext: () => ({ filesDir: root }),
        async request() {
          throw new Error('Cold restart after rollbackCompleted must not call Core');
        },
      };
      const coldGateway = new LocalRecoveryGateway(coldRuntime as never);
      assert.deepEqual(await coldGateway.resumePackage(''), { state: 'rolledBack', rollbackSuperseded: true });
      assert.equal(await coldGateway.pendingRecovery(), undefined);
    } finally {
      delete (globalThis as Record<string, unknown>).__portableBackupFsHooks;
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('cold restart with rollbackStatus=historical preserves rollbackSuperseded=true across rollbackPackage and decision entrypoints', async () => {
    for (const method of ['rollbackPackage', 'keepCurrentLibrary', 'preparePhysicalRollbackConfirmation'] as const) {
      const root = await mkdtemp(join(tmpdir(), `reader-2d-gap2-${method}-`));
      const directory = join(root, 'reader-local-recovery');
      await mkdir(directory);
      const file = join(directory, 'restore.json');
      const journal = {
        ...samplePhysicalJournal(true),
        rollbackDispatched: true,
        rollbackCompleted: true,
        rollbackStatus: 'historical',
      };
      const runtime = {
        getUIAbilityContext: () => ({ filesDir: root }),
        async request() {
          throw new Error('Cold restart after rollbackCompleted must not call Core');
        },
      };
      try {
        await writeFile(file, JSON.stringify(journal));
        const gateway = new LocalRecoveryGateway(runtime as never);
        const outcome = await gateway[method]('');
        assert.deepEqual(outcome, { state: 'rolledBack', rollbackSuperseded: true });
        assert.equal(await gateway.pendingRecovery(), undefined);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });
});
