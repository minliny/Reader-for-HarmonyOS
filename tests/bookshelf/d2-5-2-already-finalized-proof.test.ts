import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import {
  LOCAL_RECOVERY_PLAIN_MAGIC,
  resolveCoreRecoveryPassphrase,
} from '../../entry/src/main/ets/common/LocalRecoveryFormat.ts';
import type { LocalRecoveryLiveDatabaseProof } from '../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub({ hooksGlobal: '__d252FsHooks' }),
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

const { LocalRecoveryGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
hooks.deregister();

type Core = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type LiveProof = LocalRecoveryLiveDatabaseProof;

const password = resolveCoreRecoveryPassphrase('');
const novel = Buffer.from('第一章 开始\n星光慢慢落在安静的河面，船只沿着旧水道前进。', 'utf8');
const novelSha = createHash('sha256').update(novel).digest('hex');
const novelBookId = `local:${novelSha}`;

async function observeProof(cli: Core): Promise<LiveProof> {
  const { data } = await cli.request('runtime.storage.backup.restore.status', {
    operationId: `probe-${randomUUID()}`,
  });
  const liveProof = data['liveProof'] as LiveProof | null | undefined;
  assert.ok(liveProof);
  return liveProof;
}

async function writePendingBundleWithOriginal(
  journalDirectory: string,
  archive: { content: string; packageSha256: string },
  bytes: Buffer,
  bookId: string,
  sha256: string,
): Promise<string> {
  const rows = [
    {
      bookId,
      original: { sha256, byteLength: bytes.byteLength, sourceFormat: 'txt' },
      included: true,
    },
  ];
  const header = Buffer.from(
    JSON.stringify({ content: archive.content, packageSha256: archive.packageSha256, rows }),
    'utf8',
  );
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.byteLength);
  const magic = Buffer.from(LOCAL_RECOVERY_PLAIN_MAGIC, 'utf8');
  const payload = Buffer.concat([magic, len, header, bytes]);
  const digest = createHash('sha256').update(payload).digest();
  const bundle = Buffer.concat([payload, digest]);
  await writeFile(join(journalDirectory, 'pending.readerbackup'), bundle);
  return createHash('sha256').update(bundle).digest('hex');
}

async function setupFinalizedChildScenario(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'reader-d2-5-2-'));
  const filesDir = join(root, 'host-files');
  const journalDirectory = join(filesDir, 'reader-local-recovery');
  const assetDir = join(filesDir, 'reader-import', 'books');
  const stageDir = join(filesDir, 'reader-import', 'staging');
  const sourceDataDir = join(root, 'core-source');
  const liveDataDir = join(root, 'core-live');
  let sourceCli: Core | undefined;
  let liveCli: Core | undefined;

  t.after(async () => {
    try { await sourceCli?.close(); } finally {
      try { await liveCli?.close(); } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  await Promise.all([
    mkdir(journalDirectory, { recursive: true }),
    mkdir(assetDir, { recursive: true }),
    mkdir(stageDir, { recursive: true }),
  ]);

  // 1. Export a package containing a local book with an original from an independent library.
  sourceCli = await createRealCoreCliRuntime({ dataDirectory: sourceDataDir, filesDir, freshStorageFormat: 'library50' });
  const seedFile = join(stageDir, 'seed.txt');
  await writeFile(seedFile, novel);
  const { data: parsedSeed } = await sourceCli.request('import.parse', {
    kind: 'localBook',
    input: { bookId: novelBookId, fileName: 'Novel.txt', filePath: seedFile },
  });
  const { data: persistedSeed } = await sourceCli.request('import.persist', {
    transactionId: `seed-${randomUUID()}`,
    parsed: parsedSeed,
  });
  await sourceCli.request('import.finalize', { rollbackToken: persistedSeed['rollbackToken'] });
  await sourceCli.request('bookshelf.add', { sourceId: 'local', bookId: novelBookId, title: 'Novel', author: 'A' });
  const { data: exported } = await sourceCli.request('library.package.export', { password });
  const archive = {
    content: String(exported['content']),
    packageSha256: String(exported['packageSha256']),
  };
  await sourceCli.close();
  sourceCli = undefined;

  // 2. Open live library, take a physical backup, apply metadata, and finalize the child resource.
  liveCli = await createRealCoreCliRuntime({ dataDirectory: liveDataDir, filesDir, freshStorageFormat: 'library50' });
  const { data: backupReply } = await liveCli.request('runtime.storage.backup.create', {});
  const rollbackId = String(backupReply['backupId']);
  const rollbackSha256 = String(backupReply['sha256']);
  const rollbackLiveDb = backupReply['liveProof'] as LiveProof;

  const operationId = `quarantined-v1-${randomUUID()}`;
  const bundleSha256 = await writePendingBundleWithOriginal(
    journalDirectory,
    archive,
    novel,
    novelBookId,
    novelSha,
  );

  await liveCli.request('library.package.restore.apply', {
    operationId,
    packageSha256: archive.packageSha256,
    content: archive.content,
    password,
    quarantineRestoredRules: true,
  });
  const stalePostApplyLiveDb = await observeProof(liveCli);

  // Finalize child resource in real Core directly, simulating a crash before journal.postApplyLiveDb was updated.
  const childOperationId = 'resource-' + createHash('sha256')
    .update(JSON.stringify([operationId, 'local', novelBookId, novelSha]))
    .digest('hex');
  const binding: JsonObject = {
    schemaVersion: 1,
    parentOperationId: operationId,
    packageSha256: archive.packageSha256,
    bundleSha256,
    childOperationId,
    bookId: novelBookId,
    originalSha256: novelSha,
    originalBytes: novel.byteLength,
    sourceFormat: 'txt',
  };
  const { data: statusBefore } = await liveCli.request('library.resource.restore.status', { binding });
  assert.equal(statusBefore['status'], 'missing');
  const expectation = statusBefore['originalExpectation'] as JsonObject;
  binding['targetBasis'] = expectation['basis'];
  const retainedPath = join(assetDir, `${novelSha}.source`);
  await writeFile(retainedPath, novel);
  const { data: parsed } = await liveCli.request('import.parse', {
    kind: 'localBook',
    input: {
      bookId: novelBookId,
      fileName: 'Novel.txt',
      filePath: retainedPath,
      originalExpectation: expectation,
      resourceRestoreBinding: binding,
    },
  });
  await liveCli.request('library.resource.restore.persist', { binding, parsed });
  const { data: statusPersisted } = await liveCli.request('library.resource.restore.status', { binding });
  assert.equal(statusPersisted['status'], 'persisted');
  await liveCli.request('import.finalize', { rollbackToken: statusPersisted['rollbackToken'] });

  const { data: statusFinalized } = await liveCli.request('library.resource.restore.status', { binding });
  assert.equal(statusFinalized['status'], 'finalized');
  assert.equal(typeof statusFinalized['writeGeneration'], 'string',
    'real Core must return writeGeneration on finalized library.resource.restore.status');
  const finalizedWriteGen = String(statusFinalized['writeGeneration']);
  assert.notEqual(stalePostApplyLiveDb.writeGeneration, finalizedWriteGen,
    'precondition: stale postApplyLiveDb must differ from finalized writeGeneration');

  const journal = {
    schemaVersion: 1,
    operationId,
    packageSha256: archive.packageSha256,
    bundleSha256,
    rollbackKind: 'physical',
    rollbackId,
    rollbackSha256,
    rollbackLiveDb,
    postApplyLiveDb: stalePostApplyLiveDb,
    unprotected: true,
  };
  const journalPath = join(journalDirectory, 'restore.json');
  await writeFile(journalPath, JSON.stringify(journal), 'utf8');
  const pendingPath = join(journalDirectory, 'pending.readerbackup');
  const pendingBytes = await readFile(pendingPath);

  const savedJournals: Array<Record<string, unknown>> = [];
  (globalThis as Record<string, unknown>)['__d252FsHooks'] = {
    beforeMoveFile: async (from: string, to: string) => {
      if (String(to).endsWith('/restore.json')) {
        savedJournals.push(JSON.parse(await readFile(String(from), 'utf8')));
      }
    },
    beforeAtomicFinish: (filePath: string, stagedBytes: Uint8Array | undefined) => {
      if (String(filePath).endsWith('/restore.json') && stagedBytes !== undefined) {
        savedJournals.push(JSON.parse(Buffer.from(stagedBytes).toString('utf8')));
      }
    },
  };
  t.after(() => {
    delete (globalThis as Record<string, unknown>)['__d252FsHooks'];
  });
  const runtime = {
    getUIAbilityContext: () => ({ filesDir }),
    observeLiveDatabaseProof: () => observeProof(liveCli!),
    localBooks: {},
    request: (method: string, params: JsonObject) => liveCli!.request(method, params),
  };
  const gateway = new LocalRecoveryGateway(runtime as never);

  return {
    liveCli,
    gateway,
    journalPath,
    pendingPath,
    pendingBytes,
    stalePostApplyLiveDb,
    finalizedWriteGen,
    savedJournals,
    archive,
    operationId,
    bundleSha256,
    rollbackId,
    rollbackSha256,
    rollbackLiveDb,
  };
}

test('D2-5.2: alreadyFinalized with matching writeGeneration updates postApplyLiveDb and allows physical rollback', async (t) => {
  const fx = await setupFinalizedChildScenario(t);

  // Resume apply: child resource is alreadyFinalized and no unrelated write happened since finalize.
  const resumeOutcome = await fx.gateway.resumePackage('');
  assert.equal(resumeOutcome.state, 'restored');
  assert.equal(fx.savedJournals.length, 1, 'must persist refreshed postApplyLiveDb on exact writeGeneration match');
  const refreshedProof = fx.savedJournals[0]['postApplyLiveDb'] as LiveProof;
  assert.equal(refreshedProof.writeGeneration, fx.finalizedWriteGen);

  // Re-create journal and pending bundle with the refreshed postApplyLiveDb to verify physical rollback succeeds directly.
  await writeFile(fx.pendingPath, fx.pendingBytes);
  await writeFile(fx.journalPath, JSON.stringify(fx.savedJournals[0]), 'utf8');
  const rollbackOutcome = await fx.gateway.rollbackPackage('');
  assert.equal(rollbackOutcome.state, 'rolledBack');
});

test('D2-5.2: alreadyFinalized after an unrelated user write does NOT overwrite postApplyLiveDb and fails closed', async (t) => {
  const fx = await setupFinalizedChildScenario(t);

  // Perform 1 unrelated user write AFTER child resource finalize so live writeGeneration advances.
  await fx.liveCli.request('bookshelf.add', {
    sourceId: 'local',
    bookId: 'local:unrelated-after-finalize',
    title: 'Unrelated Book',
    author: 'User',
  });
  const afterUnrelatedProof = await observeProof(fx.liveCli);
  assert.notEqual(afterUnrelatedProof.writeGeneration, fx.finalizedWriteGen);

  // Resume apply: child resource is alreadyFinalized, but live writeGeneration !== receipt writeGeneration.
  const resumeOutcome = await fx.gateway.resumePackage('');
  assert.equal(resumeOutcome.state, 'restored');
  assert.equal(fx.savedJournals.length, 0,
    'must NOT overwrite journal.postApplyLiveDb when live writeGeneration diverges from receipt writeGeneration');

  // Re-create journal with the original stale postApplyLiveDb and verify physical rollback stays fail-closed.
  const staleJournal = {
    schemaVersion: 1,
    operationId: fx.operationId,
    packageSha256: fx.archive.packageSha256,
    bundleSha256: fx.bundleSha256,
    rollbackKind: 'physical',
    rollbackId: fx.rollbackId,
    rollbackSha256: fx.rollbackSha256,
    rollbackLiveDb: fx.rollbackLiveDb,
    postApplyLiveDb: fx.stalePostApplyLiveDb,
    unprotected: true,
  };
  await writeFile(fx.pendingPath, fx.pendingBytes);
  await writeFile(fx.journalPath, JSON.stringify(staleJournal), 'utf8');
  const rollbackOutcome = await fx.gateway.rollbackPackage('');
  assert.equal(rollbackOutcome.state, 'interrupted');
  assert.equal(rollbackOutcome.rollbackDecision, 'liveProofStale');
  assert.equal(rollbackOutcome.rollbackReobservedProof?.writeGeneration, afterUnrelatedProof.writeGeneration);
});
