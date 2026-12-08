import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const filesystemPort = `
  import { access, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
  import { mkdirSync, writeFileSync } from 'node:fs';
  import path from 'node:path';
  export default {
    OpenMode: { READ_ONLY: 0 },
    AtomicFile: class {
      constructor(filePath) { this.filePath = filePath; this.buf = ''; }
      startWrite() {
        const self = this;
        return {
          bytesWritten: 0,
          on() {},
          end(raw, _enc, cb) {
            self.buf = raw === undefined ? '' : String(raw);
            this.bytesWritten = Buffer.byteLength(self.buf);
            cb();
          },
        };
      }
      finishWrite() {
        mkdirSync(path.dirname(this.filePath), { recursive: true });
        writeFileSync(this.filePath, this.buf, 'utf8');
      }
      failWrite() {}
    },
    access: p => access(p).then(() => true, e => e.code === 'ENOENT' ? false : Promise.reject(e)),
    stat, readText: p => readFile(p, 'utf8'), listFile: readdir,
    mkdtemp: p => mkdtemp(p.replace(/X+$/, '')),
    mkdir: (p, recursive) => mkdir(p, { recursive }),
    unlink, rename, moveFile: (from, to) => rename(from, to),
    fsync: async () => {},
    rmdir: p => rm(p, { recursive: true }),
    async open() { return { fd: 0 }; },
    async close() {},
  };
`;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': filesystemPort,
    '@ohos.util': `
      export default {
        TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
      };
    `,
    '@kit.PerformanceAnalysisKit': 'export const hilog = { warn() {} };',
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

test('physical rollback succeeds for committedCurrent when databaseIdentity matches and persists rollbackDispatched before restore', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-committed-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = samplePhysicalJournal(true);
  const driftedProofAfterCommit = {
    ...SAMPLE_PROOF,
    writeGeneration: `44:${'9'.repeat(64)}`,
  };
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let persistedBeforeRestore: Record<string, unknown> | undefined;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => driftedProofAfterCommit,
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

test('physical rollback reconciles crash-after-restore when rollbackDispatched is true and live DB matches rollbackLiveDb', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-recovery-crash-after-restore-'));
  const directory = join(root, 'reader-local-recovery');
  await mkdir(directory);
  const file = join(directory, 'restore.json');
  const journal = { ...samplePhysicalJournal(true), rollbackDispatched: true };
  let restoreDispatches = 0;
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: root }),
    observeLiveDatabaseProof: async () => SAMPLE_PROOF,
    async request(method: string) {
      if (method === 'library.package.restore.status') {
        return { data: { operationId: journal.operationId, packageSha256: journal.packageSha256, status: 'missing' } };
      }
      if (method === 'runtime.storage.backup.restore') restoreDispatches += 1;
      throw new Error(`Unexpected method ${method}`);
    },
  };
  try {
    await writeFile(file, JSON.stringify(journal));
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.rollbackPackage(''), { state: 'rolledBack' });
    assert.equal(restoreDispatches, 0);
    assert.equal(await gateway.pendingRecovery(), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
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
