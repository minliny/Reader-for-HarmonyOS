import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { importDownloadSource } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': `export default {
      DocumentSelectOptions: class {},
      DocumentViewPicker: class {
        async select() {
          return globalThis.__testRecoveryPickUri ? [globalThis.__testRecoveryPickUri] : [];
        }
      },
    };`,
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {} };',
    '@ohos.security.cryptoFramework': STRICT_SHA256_CRYPTO_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: { '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}' },
});
const { LocalRecoveryGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts');
const { sealPlainRecoveryFile } = await import('../../entry/src/main/ets/platform/backup/LocalRecoveryFile.ts');
const { resolveCoreRecoveryPassphrase } = await import('../../entry/src/main/ets/common/LocalRecoveryFormat.ts');
const { ReaderDocumentPickerActivity } = await import('../../entry/src/main/ets/platform/ReaderDocumentPickerActivity.ts');
hooks.deregister();

type Runtime = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;

async function exportPackage(runtime: Runtime, password: string) {
  const { data } = await runtime.request('library.package.export', { password });
  const { content, packageSha256 } = data;
  assert.equal(typeof content, 'string');
  assert.equal(packageSha256, createHash('sha256').update(content).digest('hex'));
  return { content, packageSha256: packageSha256 as string };
}

test('Arch-1: committedCurrent resumePackage still runs reconcileLibraryActivationFence(true) before finishing journal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'reader-arch1-committed-fence-'));
  const recoveryDir = join(root, 'reader-local-recovery');
  const dataDirectory = join(root, 'target-core');
  let source: Runtime | undefined;
  let target: Runtime | undefined;
  try {
    await mkdir(recoveryDir, { recursive: true });
    const password = resolveCoreRecoveryPassphrase('');
    source = await createRealCoreCliRuntime({ dataDirectory: join(root, 'source-core') });
    await source.request('bookshelf.add', { sourceId: 'arch1', bookId: 'imported', title: 'Imported', author: '' });
    const archive = await exportPackage(source, password);
    await source.close();

    target = await createRealCoreCliRuntime({ dataDirectory, filesDir: root });
    const rollback = await exportPackage(target, password);
    const operationId = 'quarantined-v1-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const binding = { operationId, packageSha256: archive.packageSha256 };
    assert.equal((await target.request('library.package.restore.status', binding)).data['status'], 'missing');
    const applied = await target.request('library.package.restore.apply', {
      ...binding, content: archive.content, password, quarantineRestoredRules: true,
    });
    assert.deepEqual(applied.data, { ...binding, status: 'committedCurrent' });

    const header = new TextEncoder().encode(JSON.stringify({ ...archive, rows: [] }));
    const lenPrefix = new Uint8Array(4);
    new DataView(lenPrefix.buffer).setUint32(0, header.byteLength);
    const packagePath = join(recoveryDir, 'pending.readerbackup');
    await sealPlainRecoveryFile(packagePath, async emit => {
      await emit(lenPrefix);
      await emit(header);
    });
    await writeFile(join(recoveryDir, 'rollback.metadata'), rollback.content, 'utf8');
    const journalPath = join(recoveryDir, 'restore.json');
    const journal = JSON.stringify({
      schemaVersion: 1,
      ...binding,
      bundleSha256: createHash('sha256').update(await readFile(packagePath)).digest('hex'),
      rollbackKind: 'portable',
      rollbackSha256: rollback.packageSha256,
      unprotected: true,
    });
    await writeFile(journalPath, journal, 'utf8');

    const firstPid = target.sessionPid;
    await target.close();
    const rpcAndFenceCalls: string[] = [];
    target = await createRealCoreCliRuntime({
      dataDirectory, filesDir: root,
      beforeDispatch(method) {
        if (method !== 'core.info') rpcAndFenceCalls.push(method);
      },
      onResult(method, _params, { data }) {
        if (method === 'library.package.restore.status') {
          assert.deepEqual(data, { ...binding, status: 'committedCurrent' });
        }
      },
    });
    assert.notEqual(target.sessionPid, firstPid);
    const fenceCalls: boolean[] = [];
    let failFence = true;
    const runtime = {
      ...target,
      async reconcileLibraryActivationFence(quarantineUnscoped?: boolean) {
        rpcAndFenceCalls.push('fence');
        fenceCalls.push(quarantineUnscoped === true);
        assert.equal(await readFile(journalPath, 'utf8'), journal);
        if (failFence) throw new Error('FENCE_RETRY_NEEDED');
        return [];
      },
    };
    const gateway = new LocalRecoveryGateway(runtime as never);
    assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted' });
    assert.deepEqual(fenceCalls, [true]);
    assert.equal(await readFile(journalPath, 'utf8'), journal);
    assert.deepEqual(await gateway.pendingRecovery(), { action: 'restore', needsPassphrase: false });

    failFence = false;
    const outcome = await gateway.resumePackage('');
    assert.equal(outcome.state, 'restored');
    assert.deepEqual(fenceCalls, [true, true]);
    assert.equal(await gateway.pendingRecovery(), undefined);
    const resumeSteps = ['library.package.inspect', 'library.package.restore.status', 'fence'];
    assert.deepEqual(rpcAndFenceCalls, [...resumeSteps, ...resumeSteps]);
  } finally {
    try {
      await (target ?? source)?.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('S-01, Library47 capability gate, postApplyLiveDb back-observation, and data-preservation regression (real Core)', async (t) => {
  await t.test('Library50 prepareJournal uses backup.create liveProof without extra observer call, and confirmed rollback preserves bookshelf/progress/bookmark/source/localBook', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-s01-preserve-real-'));
    const dataDirectory = join(root, 'target-core');
    const sourceDataDir = join(root, 'source-core');
    const recoveryDir = join(root, 'reader-local-recovery');
    const password = resolveCoreRecoveryPassphrase('');
    let target: Runtime | undefined;
    let source: Runtime | undefined;
    try {
      await mkdir(recoveryDir, { recursive: true });
      source = await createRealCoreCliRuntime({ dataDirectory: sourceDataDir, freshStorageFormat: 'library50' });
      await source.request('bookshelf.add', { sourceId: 'incoming-src', bookId: 'incoming-book', title: 'Incoming', author: '' });
      const incomingArchive = await exportPackage(source, password);
      await source.close();
      source = undefined;

      target = await createRealCoreCliRuntime({ dataDirectory, filesDir: root, freshStorageFormat: 'library50' });
      const sourceId = 'preserved-source';
      await importDownloadSource(target, sourceId);
      const localBytes = Buffer.from('第一章 初始\n正文保留内容。\n第二章 后续\n正文继续。\n');
      const localSha = createHash('sha256').update(localBytes).digest('hex');
      const localBookId = `local:${localSha}`;
      await target.request('local_book.import', {
        bookId: localBookId,
        bytesBase64: localBytes.toString('base64'),
        fileName: 'preserved.txt',
      });
      await target.request('bookshelf.add', {
        sourceId: 'local',
        bookId: localBookId,
        title: '保留本地书',
        author: '作者甲',
      });
      const chapter = await target.request('local_book.chapter.content', {
        bookId: localBookId,
        chapterIndex: 0,
      });
      const bodyVersion = chapter.data['bodyVersion'] as string;
      const processingVersion = chapter.data['processingVersion'] as string;
      await target.request('reading.progress.update', {
        sourceId: 'local',
        bookId: localBookId,
        chapterIndex: 0,
        chapterOffset: 3,
        chapterProgress: 0.25,
        chapterTitle: '第一章 初始',
        expectedBodyVersion: bodyVersion,
        expectedProcessingVersion: processingVersion,
      });
      await target.request('bookmark.create', {
        operationId: `${randomUUID()}/1`,
        sequence: 1,
        bookName: '保留本地书',
        bookAuthor: '作者甲',
        chapterName: '第一章 初始',
        content: '保留书签',
        positionScope: {
          sourceId: 'local',
          bookId: localBookId,
          chapterIndex: 0,
          bodyVersion,
          processingVersion,
        },
      });

      const incomingHeader = new TextEncoder().encode(JSON.stringify({ ...incomingArchive, rows: [] }));
      const incomingLen = new Uint8Array(4);
      new DataView(incomingLen.buffer).setUint32(0, incomingHeader.byteLength);
      const pickedArchivePath = join(root, 'incoming-plain.readerbackup');
      await sealPlainRecoveryFile(pickedArchivePath, async emit => {
        await emit(incomingLen);
        await emit(incomingHeader);
      });

      let observerCalls = 0;
      let createCalls = 0;
      let observerCallsAtCreate = -1;
      const observeProof = async () => {
        observerCalls += 1;
        assert.ok(target);
        const { data } = await target.request('runtime.storage.backup.restore.status', {
          operationId: `probe-${randomUUID()}`,
        });
        return data['liveProof'] as never;
      };
      const runtime = {
        ...target,
        observeLiveDatabaseProof: observeProof,
        localBooks: {
          retainedLocalBookSourcePath: async () => undefined,
        },
        async request(method: string, params: Record<string, unknown>) {
          assert.ok(target);
          if (method === 'runtime.storage.backup.create') {
            createCalls += 1;
            observerCallsAtCreate = observerCalls;
          }
          return target.request(method, params);
        },
      };
      const gateway = new LocalRecoveryGateway(runtime as never);
      ReaderDocumentPickerActivity.bind(1);
      ReaderDocumentPickerActivity.setForeground(true);
      (globalThis as Record<string, unknown>).__testRecoveryPickUri = pickedArchivePath;
      try {
        assert.equal((await gateway.inspectLocalFile(() => true)).state, 'preview');
      } finally {
        delete (globalThis as Record<string, unknown>).__testRecoveryPickUri;
        ReaderDocumentPickerActivity.destroy();
      }
      const applyOutcome = await gateway.applyPackage('');
      assert.equal(applyOutcome.state, 'restored');
      assert.equal(createCalls, 1);
      // prepareJournal must NOT call observeLiveDatabaseProof during backup creation; only apply() observes postApplyLiveDb afterwards.
      assert.equal(observerCallsAtCreate, 0);
      assert.equal(observerCalls, 1);

      // Now test data-preservation rollback on a library with source, localBook, shelf book, reading progress, and bookmark.
      await importDownloadSource(target, sourceId);
      await target.request('local_book.import', {
        bookId: localBookId,
        bytesBase64: localBytes.toString('base64'),
        fileName: 'preserved.txt',
      });
      await target.request('bookshelf.add', {
        sourceId: 'local',
        bookId: localBookId,
        title: '保留本地书',
        author: '作者甲',
      });
      const ch0 = await target.request('local_book.chapter.content', { bookId: localBookId, chapterIndex: 0 });
      await target.request('reading.progress.update', {
        sourceId: 'local',
        bookId: localBookId,
        chapterIndex: 0,
        chapterOffset: 3,
        chapterProgress: 0.25,
        chapterTitle: '第一章 初始',
        expectedBodyVersion: ch0.data['bodyVersion'],
        expectedProcessingVersion: ch0.data['processingVersion'],
      });
      await target.request('bookmark.create', {
        operationId: `${randomUUID()}/1`,
        sequence: 1,
        bookName: '保留本地书',
        bookAuthor: '作者甲',
        chapterName: '第一章 初始',
        content: '保留书签',
        positionScope: {
          sourceId: 'local',
          bookId: localBookId,
          chapterIndex: 0,
          bodyVersion: ch0.data['bodyVersion'],
          processingVersion: ch0.data['processingVersion'],
        },
      });
      const { data: backup } = await target.request('runtime.storage.backup.create');
      // Add post-backup shelf book and advance reading progress to chapter 1.
      await target.request('bookshelf.add', { sourceId, bookId: 'post-backup-book', title: 'Should Be Discarded', author: '' });
      const ch1 = await target.request('local_book.chapter.content', { bookId: localBookId, chapterIndex: 1 });
      await target.request('reading.progress.update', {
        sourceId: 'local',
        bookId: localBookId,
        chapterIndex: 1,
        chapterOffset: 9,
        chapterProgress: 0.9,
        chapterTitle: '第二章 后续',
        expectedBodyVersion: ch1.data['bodyVersion'],
        expectedProcessingVersion: ch1.data['processingVersion'],
      });

      const journal = {
        schemaVersion: 1,
        operationId: `quarantined-v1-${randomUUID()}`,
        packageSha256: incomingArchive.packageSha256,
        bundleSha256: '',
        rollbackKind: 'physical',
        rollbackId: backup['backupId'],
        rollbackSha256: backup['sha256'],
        rollbackLiveDb: backup['liveProof'],
        rollbackRequested: true,
        unprotected: true,
      };
      // Write a clean pending archive so openPending passes bundleSha256 check if needed.
      const dummyHeader = new TextEncoder().encode(JSON.stringify({ ...incomingArchive, rows: [] }));
      const lenPrefix = new Uint8Array(4);
      new DataView(lenPrefix.buffer).setUint32(0, dummyHeader.byteLength);
      const packagePath = join(recoveryDir, 'pending.readerbackup');
      await sealPlainRecoveryFile(packagePath, async emit => {
        await emit(lenPrefix);
        await emit(dummyHeader);
      });
      journal.bundleSha256 = createHash('sha256').update(await readFile(packagePath)).digest('hex');
      await writeFile(join(recoveryDir, 'restore.json'), JSON.stringify(journal), 'utf8');

      const firstRollback = await gateway.rollbackPackage('');
      assert.equal(firstRollback.state, 'interrupted');
      assert.equal(firstRollback.rollbackDecision, 'liveProofStale');
      assert.ok(firstRollback.rollbackReobservedProof !== undefined);

      const confirmedRollback = await gateway.rollbackPackage('', undefined, {
        confirmDiscardChanges: true,
        expectedLiveProof: firstRollback.rollbackReobservedProof,
      });
      assert.deepEqual(confirmedRollback, { state: 'rolledBack' });

      // Verify pre-backup data is intact and post-backup writes were discarded.
      const shelf = (await target.request('bookshelf.list')).data['books'] as Array<Record<string, unknown>>;
      assert.deepEqual(
        shelf.map(b => [b['sourceId'], b['bookId']]).sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`)),
        [
          ['incoming-src', 'incoming-book'],
          ['local', localBookId],
        ],
      );
      const progressRes = (await target.request('reading.progress.get', { sourceId: 'local', bookId: localBookId })).data;
      assert.equal(progressRes['found'], true);
      const progress = progressRes['progress'] as Record<string, unknown>;
      assert.equal(progress['chapterIndex'], 0);
      assert.equal(progress['chapterOffset'], 3);
      const bookmarks = (await target.request('bookmark.list', { bookName: '保留本地书', bookAuthor: '作者甲' })).data['bookmarks'] as Array<Record<string, unknown>>;
      assert.equal(bookmarks.length, 1);
      assert.equal(bookmarks[0]['content'], '保留书签');
      const sources = (await target.request('source.list')).data['sources'] as Array<Record<string, unknown>>;
      assert.ok(sources.some(s => s['sourceId'] === sourceId));
      const toc = (await target.request('local_book.toc', { bookId: localBookId })).data['toc'] as unknown[];
      assert.ok(Array.isArray(toc) && toc.length >= 2);
    } finally {
      await target?.close();
      await source?.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('capability gate falls back to portable rollback when core.info reports physicalRestore=false (Library47)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-l47-cap-gate-'));
    const dataDirectory = join(root, 'l47-core');
    const sourceDataDir = join(root, 'source-core');
    const recoveryDir = join(root, 'reader-local-recovery');
    const password = resolveCoreRecoveryPassphrase('');
    let target: Runtime | undefined;
    let source: Runtime | undefined;
    try {
      await mkdir(recoveryDir, { recursive: true });
      source = await createRealCoreCliRuntime({ dataDirectory: sourceDataDir, freshStorageFormat: 'library50' });
      await source.request('bookshelf.add', { sourceId: 'l47-src', bookId: 'l47-book', title: 'L47', author: '' });
      const incoming = await exportPackage(source, password);
      await source.close();
      source = undefined;

      target = await createRealCoreCliRuntime({ dataDirectory, filesDir: root, freshStorageFormat: 'library50' });
      let backupCreateCalls = 0;
      let failBeforeApply = false;
      const runtime = {
        ...target,
        localBooks: { retainedLocalBookSourcePath: async () => undefined },
        async request(method: string, params: Record<string, unknown>) {
          assert.ok(target);
          if (method === 'core.info') {
            const info = await target.request(method, params);
            const sf = info.data['storageFormat'] as Record<string, unknown>;
            const caps = sf['capabilities'] as Record<string, unknown>;
            return {
              ...info,
              data: {
                ...info.data,
                storageFormat: {
                  ...sf,
                  format: 'library47',
                  capabilities: { ...caps, physicalBackup: true, physicalRestore: false },
                },
              },
            };
          }
          if (method === 'runtime.storage.backup.create') backupCreateCalls += 1;
          if (failBeforeApply && method === 'library.package.restore.apply') {
            throw new Error('stop after prepareJournal');
          }
          return target.request(method, params);
        },
      };
      const incomingHeader = new TextEncoder().encode(JSON.stringify({ ...incoming, rows: [] }));
      const incomingLen = new Uint8Array(4);
      new DataView(incomingLen.buffer).setUint32(0, incomingHeader.byteLength);
      const pickedArchivePath = join(root, 'l47-incoming.readerbackup');
      await sealPlainRecoveryFile(pickedArchivePath, async emit => {
        await emit(incomingLen);
        await emit(incomingHeader);
      });
      const gateway = new LocalRecoveryGateway(runtime as never);
      ReaderDocumentPickerActivity.bind(1);
      ReaderDocumentPickerActivity.setForeground(true);
      (globalThis as Record<string, unknown>).__testRecoveryPickUri = pickedArchivePath;
      try {
        assert.equal((await gateway.inspectLocalFile(() => true)).state, 'preview');
      } finally {
        delete (globalThis as Record<string, unknown>).__testRecoveryPickUri;
        ReaderDocumentPickerActivity.destroy();
      }
      failBeforeApply = true;
      const outcome = await gateway.applyPackage('');
      assert.equal(outcome.state, 'interrupted');
      assert.equal(backupCreateCalls, 0);
      const savedJournal = JSON.parse(await readFile(join(recoveryDir, 'restore.json'), 'utf8')) as Record<string, unknown>;
      assert.equal(savedJournal['rollbackKind'], 'portable');
    } finally {
      await target?.close();
      await source?.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  await t.test('apply() back-observes postApplyLiveDb when !applied.dispatched and postApplyLiveDb is missing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'reader-post-apply-backfill-'));
    const recoveryDir = join(root, 'reader-local-recovery');
    const dataDirectory = join(root, 'target-core');
    const password = resolveCoreRecoveryPassphrase('');
    let source: Runtime | undefined;
    let target: Runtime | undefined;
    try {
      await mkdir(recoveryDir, { recursive: true });
      source = await createRealCoreCliRuntime({ dataDirectory: join(root, 'source-core'), freshStorageFormat: 'library50' });
      const originalBytes = new Uint8Array(Buffer.from('第一章 原书\n正文。'));
      const originalSha = createHash('sha256').update(originalBytes).digest('hex');
      const bookId = `local:${originalSha}`;
      await source.request('local_book.import', {
        bookId,
        bytesBase64: Buffer.from(originalBytes).toString('base64'),
        fileName: 'orig.txt',
      });
      await source.request('bookshelf.add', { sourceId: 'local', bookId, title: 'Orig', author: '' });
      const exported = await source.request('library.package.export', { password });
      const inspected = await source.request('library.package.inspect', {
        content: exported.data['content'],
        password,
        includeLocalOriginals: true,
      });
      const rows = (inspected.data['localOriginals'] as Array<Record<string, unknown>>).map(item => ({
        ...item,
        included: true,
      }));
      await source.close();
      source = undefined;

      target = await createRealCoreCliRuntime({ dataDirectory, filesDir: root, freshStorageFormat: 'library50' });
      const { data: backup } = await target.request('runtime.storage.backup.create');
      const operationId = `quarantined-v1-${randomUUID()}`;
      const packageSha256 = exported.data['packageSha256'] as string;
      await target.request('library.package.restore.apply', {
        operationId,
        packageSha256,
        content: exported.data['content'],
        password,
        quarantineRestoredRules: true,
      });

      const header = new TextEncoder().encode(JSON.stringify({
        content: exported.data['content'],
        packageSha256,
        rows,
      }));
      const lenPrefix = new Uint8Array(4);
      new DataView(lenPrefix.buffer).setUint32(0, header.byteLength);
      const packagePath = join(recoveryDir, 'pending.readerbackup');
      await sealPlainRecoveryFile(packagePath, async emit => {
        await emit(lenPrefix);
        await emit(header);
        await emit(originalBytes);
      });

      const journalPath = join(recoveryDir, 'restore.json');
      await writeFile(journalPath, JSON.stringify({
        schemaVersion: 1,
        operationId,
        packageSha256,
        bundleSha256: createHash('sha256').update(await readFile(packagePath)).digest('hex'),
        rollbackKind: 'physical',
        rollbackId: backup['backupId'],
        rollbackSha256: backup['sha256'],
        rollbackLiveDb: backup['liveProof'],
        unprotected: true,
      }), 'utf8');

      const { data: statusData } = await target.request('runtime.storage.backup.restore.status', {
        operationId: `probe-${randomUUID()}`,
      });
      const expectedPostApply = statusData['liveProof'];
      const runtime = {
        ...target,
        observeLiveDatabaseProof: async () => expectedPostApply,
        localBooks: {
          prepareSystemLocalBookInput: async () => {
            throw new Error('pause during original restore after postApplyLiveDb saved');
          },
        },
      };
      const gateway = new LocalRecoveryGateway(runtime as never);
      assert.deepEqual(await gateway.resumePackage(''), { state: 'interrupted' });
      const updatedJournal = JSON.parse(await readFile(journalPath, 'utf8')) as Record<string, unknown>;
      assert.deepEqual(updatedJournal['postApplyLiveDb'], expectedPostApply);
    } finally {
      await target?.close();
      await source?.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
