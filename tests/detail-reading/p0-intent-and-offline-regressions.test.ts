import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_SHA256_CRYPTO_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type MockFsState = {
  atomicFailCount: number;
  renameFailure?: boolean;
  syncFailure?: boolean;
};

const fsMock: MockFsState = {
  atomicFailCount: 0,
};

(globalThis as Record<string, unknown>)['__p0RegressionsFsHooks'] = {
  beforeAtomicWrite() {
    if (fsMock.atomicFailCount > 0) {
      fsMock.atomicFailCount -= 1;
      throw new Error('DISK_WRITE_FAILED');
    }
  },
  beforeRename() {
    if (fsMock.renameFailure) throw Object.assign(new Error('EACCES'), { code: 13900013 });
  },
  beforeFsync() {
    if (fsMock.syncFailure) throw new Error('fsync failed');
  },
};

const portModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.hilog', STRICT_HILOG_STUB],
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'sequence', emptyEncodeReturnsUndefined: true })],
  ['@ohos.security.cryptoFramework', STRICT_SHA256_CRYPTO_STUB],
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__p0RegressionsFsHooks', rejectEmptyAtomicWrite: true })],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: portModules,
  suffixes: {
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
});

const { drainLegacyReadingProgress } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyProgressDrain.ts');
const { MangaSwitchOperations: MangaSourceSwitchIntents } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSourceSwitchGateway.ts');
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/app/BookRequestScheduler.ts');
const { registerRuntimeRequestPort } = await import('../../entry/src/main/ets/app/ReaderRuntimePort.ts');
const { ReadingOfflineGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { ReadingPrefetchHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPrefetchHost.ts');
const { ReadingEntryPreparation } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingEntryPreparation.ts');
const { ReadingPositionGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPositionGateway.ts');
const { ReadingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
const { ReaderRuntimeDirectExecutor } =
  await import('../../entry/src/main/ets/app/ReaderRuntimeDirectRequest.ts');
const { registerRuntimeOwnerAccessors } = await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const { ReaderDirectoryOperations } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { replaceReaderAtomicSnapshot, quarantineCorruptSnapshotFile } =
  await import('../../entry/src/main/ets/app/ReaderAtomicSnapshotFile.ts');
hooks.deregister();

function makeCheckpoint(sequence: number, chapterIndex: number) {
  return {
    sourceId: 'src-a',
    bookId: 'book-a',
    sequence,
    active: {
      sequence,
      title: `Chapter ${chapterIndex + 1}`,
      anchor: { chapterIndex, chapterOffset: 10, chapterProgress: 0.25 },
      layout: { viewportWidth: 360, viewportHeight: 780, fontScale: 1 },
      writeDispatched: false,
    },
  };
}

function makeMangaProposal(fromBookId: string, targetBookId: string) {
  const pageId = `mp1:${'0'.repeat(64)}`;
  return {
    fromSourceId: 'src-from',
    fromBookId,
    expectedFrom: { epoch: 1, revision: 0 },
    expectedTarget: { epoch: 1, revision: 0 },
    firstImage: {
      chapter: { sourceId: 'src-to', bookId: targetBookId, chapterId: `https://example.test/${targetBookId}/0` },
      chapterIndex: 0,
      manifestVersion: 'mv1',
      sourceRuleVersion: 'rv1',
      decodeRevision: 'id-v1',
      pageId,
      resourceRef: `manga:${pageId}`,
      imageRevision: 'img-1',
      width: 800,
      height: 1200,
    },
    targetPageOrdinal: 0,
    chapterTitle: '第1话',
    mapping: 'approximate' as const,
  };
}

function createLegacyRuntime() {
  const updates: Array<Record<string, unknown>> = [];
  const receipts = new Map<string, Record<string, unknown>>();
  const runtime = {
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'reading.progress.get') return { data: { found: false, progress: null, progressRevision: 'rev-0' } };
      if (method === 'reading.progress.operation.query') {
        const receipt = receipts.get(String(params.operationId));
        return { data: receipt === undefined ? { status: 'not_found' } : { status: 'committed', receipt } };
      }
      assert.equal(method, 'reading.progress.update');
      assert.ok(typeof params.operationId === 'string' && params.operationId.startsWith('legacy-journal:'));
      updates.push(params);
      const result = {
        sourceId: params.sourceId, bookId: params.bookId, operationId: params.operationId,
        chapterIndex: params.chapterIndex, chapterOffset: params.chapterOffset, chapterProgress: params.chapterProgress,
        progressRevision: 'rev-1', locationRevision: 'loc-1', operationReplayed: false, stored: true, updatedAt: 100,
      };
      receipts.set(params.operationId, {
        sourceId: params.sourceId, bookId: params.bookId, operationId: params.operationId,
        sequence: updates.length, committedRevision: 'rev-1', committedAt: 100, result,
      });
      return { data: result };
    },
  };
  return { runtime: runtime as never, updates };
}

test('P0-2a: a legacy file retirement failure preserves the checkpoint and rechecks Core on retry', async () => {
  const { runtime, updates } = createLegacyRuntime();
  const original = JSON.stringify({ version: 1, records: [makeCheckpoint(1, 0)] });
  let raw: string | undefined = original;
  let removalAttempts = 0;
  const storage = {
    async read() { return raw; },
    async remove() {
      removalAttempts += 1;
      if (removalAttempts === 1) throw new Error('ENOSPC');
      raw = undefined;
    },
    async quarantine() { assert.fail('valid checkpoint'); },
  };
  await assert.rejects(drainLegacyReadingProgress(runtime, storage, () => true), /ENOSPC/);
  assert.equal(raw, original);
  assert.equal(updates.length, 1);
  await drainLegacyReadingProgress(runtime, storage, () => true);
  assert.equal(raw, undefined);
  assert.equal(updates.length, 1, 'the Core receipt satisfies the retried checkpoint');
  assert.equal(removalAttempts, 2);
});

test('P0-2b: MangaSourceSwitchIntents pre-dispatch save failure must not poison warm cache', async (t) => {
  const filesDir = await mkdtemp(join(tmpdir(), 'p0-manga-switch-'));
  t.after(() => rm(filesDir, { recursive: true, force: true }));
  t.after(() => { fsMock.atomicFailCount = 0; });
  fsMock.atomicFailCount = 0;

  let headSequence = 0;
  let commitCalls = 0;
  let lastDispatch: Record<string, unknown> = {};
  const runtime = {
    async start() { return true; },
    getUIAbilityContext: () => ({ filesDir }),
    supportsCoreCapability: (cap: string) => cap === 'manga.sourceSwitch.receipt.v1',
    async request(method: string, params: Record<string, unknown>, options?: { onDispatch?: () => void }) {
      if (method === 'manga.sourceSwitch.operation.query.v1') {
        const expected = params['expected'] as Record<string, unknown> | undefined;
        if (expected !== undefined && (expected['sequence'] as number) > headSequence) return { data: { head: null, receipt: null } };
        if (expected !== undefined) {
          const opId = params['operationId'] as string;
          const firstImage = expected['firstImage'] as Record<string, unknown>;
          const chapter = firstImage['chapter'] as Record<string, unknown>;
          const expectedTarget = expected['expectedTarget'] as Record<string, unknown>;
          const progressRev = (expectedTarget['revision'] as number) + 1;
          const fpFor = (id: string) => id.replace(/[^0-9a-f]/g, '0').padEnd(64, 'a').slice(0, 64);
          const binding = {
            operationId: opId,
            sequence: expected['sequence'] as number,
            payloadFingerprint: fpFor(opId),
          };
          return {
            data: {
              head: binding,
              receipt: {
                mapping: 'approximate',
                binding,
                progress: {
                  token: { epoch: expectedTarget['epoch'], revision: progressRev },
                  location: {
                    kind: 'manga',
                    chapter: {
                      sourceId: chapter['sourceId'],
                      bookId: chapter['bookId'],
                      chapterId: chapter['chapterId'],
                    },
                    manifestVersion: firstImage['manifestVersion'],
                    pageId: firstImage['pageId'],
                    pageOrdinalFallback: 0,
                    x: 0,
                    y: 0,
                    progressRevision: progressRev,
                  },
                },
              },
            },
          };
        }
        return { data: { head: headSequence === 0 ? null : { operationId: 'prev', sequence: headSequence, payloadFingerprint: '0'.repeat(64) }, receipt: null } };
      }
      if (method === 'manga.sourceSwitch.commit.v2') {
        lastDispatch = structuredClone(params);
        commitCalls += 1;
        options?.onDispatch?.();
        headSequence = params['sequence'] as number;
        const firstImage = params['firstImage'] as Record<string, unknown>;
        const chapter = firstImage['chapter'] as Record<string, unknown>;
        const expectedTarget = params['expectedTarget'] as Record<string, unknown>;
        const progressRev = (expectedTarget['revision'] as number) + 1;
        return {
          data: {
            mapping: 'approximate',
            binding: {
              operationId: params['operationId'],
              sequence: headSequence,
              payloadFingerprint: String(params['operationId']).replace(/[^0-9a-f]/g, '0').padEnd(64, 'a').slice(0, 64),
            },
            progress: {
              token: { epoch: expectedTarget['epoch'], revision: progressRev },
              location: {
                kind: 'manga',
                chapter: {
                  sourceId: chapter['sourceId'],
                  bookId: chapter['bookId'],
                  chapterId: chapter['chapterId'],
                },
                manifestVersion: firstImage['manifestVersion'],
                pageId: firstImage['pageId'],
                pageOrdinalFallback: 0,
                x: 0,
                y: 0,
                progressRevision: progressRev,
              },
            },
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };
  registerRuntimeRequestPort(() => runtime as never, candidate => candidate === runtime);

  const intents = new MangaSourceSwitchIntents(runtime as never);

  // First pre-dispatch AtomicFile write fails -> must reject without poisoning static warm cache
  fsMock.atomicFailCount = 1;
  await assert.rejects(
    () => intents.commit(makeMangaProposal('book-1', 'target-1') as never, () => true),
    (err: unknown) => err instanceof BookRequestNotDispatchedError && err.message === 'MANGA_SWITCH_ORIGINAL_REQUEST_UNCONFIRMED',
  );
  assert.equal(commitCalls, 0);

  // Immediately retrying on the SAME book and switching an UNRELATED book must both succeed
  await intents.commit(makeMangaProposal('book-1', 'target-1') as never, () => true);
  await intents.commit(makeMangaProposal('book-2', 'target-2') as never, () => true);
  assert.equal(commitCalls, 2);
  const file = join(filesDir, 'reader-manga-source-switch-intent-v1.json');
  const { operationId: discardedId, sequence: discardedSequence, ...payload } = lastDispatch;
  const original = { version: 1, operationId: 'original/3', sequence: 3, phase: 'prepared', params: payload };
  await writeFile(file, JSON.stringify([original]), 'utf8');
  const restarted = new MangaSourceSwitchIntents(runtime as never);
  assert.equal((await restarted.inspectMangaRecovery())[0].fact, 'unknown');
  assert.equal(commitCalls, 2);
  assert.equal((await restarted.retryMangaRecovery(original.operationId))?.fact, 'confirmed');
  assert.deepEqual(lastDispatch, { ...payload, operationId: 'original/3', sequence: 3 });
  assert.equal(commitCalls, 3);
  assert.equal(await restarted.retryMangaRecovery(original.operationId), undefined);
  await restarted.commit(makeMangaProposal('unrelated', 'other') as never, () => true);
  assert.equal(commitCalls, 4);
});

test('P0-4: selected download keeps its confirmed text body when inline images fail and reads no whole-book projection', async () => {
  const session = {
    identity: { sourceId: 'src-text', bookId: 'book-text' },
    book: { sourceId: 'src-text', bookId: 'book-text', name: '测试书籍', author: '作者', origin: 'src-text', kind: 'text' },
    contentKind: 'text',
    acquisitionMode: 'online',
    sourceVersion: 'v1',
    detailUrl: 'https://example.test/book/1',
    hostRequirements: [],
    continuationVariables: [],
    entries: [{ index: 0, title: '第1章', url: 'https://example.test/ch/0', navigable: true, variables: [] }],
  };
  const bodyPrefix = '这是一段足够长的正常小说正文内容用于通过正文准入分类检查。'.repeat(6);
  const fullContent = `${bodyPrefix}\uFFFC`;
  const reportedOutcomes: Array<{ outcome: unknown; errorCode: unknown }> = [];
  let imagePrefetchShouldFail = true;
  let bookStatusCalls = 0;

  const runtime = {
    supportsCoreCapability: () => true,
    prefetchReadingImage: async () => {
      if (imagePrefetchShouldFail) throw new Error('HTTP status 504 network timeout');
    },
    markOfflineImageChapterComplete: async () => {},
    isOfflineImageChapterComplete: async () => !imagePrefetchShouldFail,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'cache.book.prefetch') {
        return {
          data: {
            sourceId: 'src-text',
            bookId: 'book-text',
            chapterRange: [0, 1],
            skippedCachedIndexes: [],
            materializations: [{ chapterIndex: 0, token: 'lease-0', hasImages: true, materializationCompleted: false }],
          },
        };
      }
      if (method === 'chapter.content') {
        return {
          data: {
            sourceId: 'src-text',
            bookId: 'book-text',
            chapterIndex: 0,
            chapterTitle: '第1章',
            content: fullContent,
            via: 'rule',
            blocks: [
              { kind: 'text', startScalar: 0, endScalar: bodyPrefix.length, text: bodyPrefix },
              { kind: 'image', startScalar: bodyPrefix.length, endScalar: bodyPrefix.length + 1, source: 'https://example.test/img/0.png' },
            ],
          },
        };
      }
      if (method === 'cache.chapter.materialization.report') {
        reportedOutcomes.push({ outcome: params['outcome'], errorCode: params['errorCode'] });
        return {
          data: {
            sourceId: params['sourceId'],
            bookId: params['bookId'],
            chapterIndex: params['chapterIndex'],
            state: params['outcome'],
            retainedCachedBody: params['manga'] === undefined,
          },
        };
      }
      if (method === 'cache.book.status') {
        bookStatusCalls += 1;
        return {
          data: {
            sourceId: 'src-text',
            bookId: 'book-text',
            chapters: [
              {
                chapterIndex: 0,
                state: imagePrefetchShouldFail ? 'failed' : 'completed',
                cachedBytes: 512,
                lastError: imagePrefetchShouldFail ? 'HTTP status 504 network timeout' : undefined,
              },
            ],
          },
        };
      }
      throw new Error(`unexpected method ${method}`);
    },
  };

  const gateway = new ReadingOfflineGateway(runtime as never);

  // Failed materialization retains the text body confirmed by the receipt.
  const failedResult = await gateway.prefetchSelectedChapter(session as never, 0, () => true);
  assert.deepEqual(reportedOutcomes, [{ outcome: 'failed', errorCode: 'host_materialization_failed' }]);
  assert.equal(failedResult.failedChapters, 1);
  assert.equal(failedResult.completedChapters, 0);
  assert.equal(failedResult.entries[0].downloadState, 'cached');
  assert.equal(failedResult.firstFailure?.chapterIndex, 0);
  assert.equal(bookStatusCalls, 0);

  // Host verification and the exact Core completion receipt prove the chapter.
  imagePrefetchShouldFail = false;
  reportedOutcomes.length = 0;
  bookStatusCalls = 0;
  const okResult = await gateway.prefetchSelectedChapter(session as never, 0, () => true);
  assert.deepEqual(reportedOutcomes, [{ outcome: 'completed', errorCode: undefined }]);
  assert.equal(okResult.failedChapters, 0);
  assert.equal(okResult.completedChapters, 1);
  assert.equal(okResult.entries[0].downloadState, 'completed');
  assert.equal(bookStatusCalls, 0);
});

test('directory downloads open progress only after shared queue acceptance', async () => {
  const identity = { sourceId: 'source', bookId: 'book' };
  const session = { identity, contentKind: 'text',
    entries: [{ index: 0, title: '正文', url: 'https://example.test/0', navigable: true }] };
  const admission = Promise.withResolvers<{ accepted: boolean; key: string }>();
  const opened: string[] = [];
  let submits = 0;
  const owner = {
    getDownloadCoordinator: () => ({
      submit: async (selected: unknown, indexes?: number[]) => {
        assert.equal(selected, session);
        assert.equal(indexes, undefined);
        submits++;
        return admission.promise;
      },
    }),
    request: async () => assert.fail('the reader cannot dispatch a second queue mutation'),
  };
  const scene = { owner, session, book: identity, directoryVisible: true, retired: false,
    mount: 1, navigation: 1, sessionGeneration: 1, presentation: 1, foreground: true, acceptsProjection: true };
  const operations = new ReaderDirectoryOperations({ scene: () => scene, ownsRuntime: () => true,
    openDownloadProgress: (key: string) => opened.push(key), diagnostic: assert.fail } as never);
  operations.downloadBook();
  assert.equal(submits, 1);
  assert.deepEqual(opened, []);
  admission.resolve({ accepted: true, key: 'accepted-download' });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(opened, ['accepted-download']);
});

test('reader prefetch settles retired window work before publishing the latest exact window', async () => {
  type Progress = Awaited<ReturnType<typeof ReadingOfflineGateway.prototype.prefetchWindow>>;
  type Session = Parameters<typeof ReadingPrefetchHost.prototype.prefetch>[0];
  const held = Promise.withResolvers<void>();
  const firstDispatched = Promise.withResolvers<void>();
  const runtime = { captureReadingContentValidity: () => () => true };
  registerRuntimeOwnerAccessors(() => runtime, (candidate) => candidate === runtime);
  const session: Session = {
    identity: { sourceId: 'source', bookId: 'book' }, book: { title: 'Novel', author: '' },
    sourceVersion: 'v1', acquisitionMode: 'online', contentKind: 'text',
    detailUrl: 'https://example.test/book', tocUrl: 'https://example.test/toc',
    hostRequirements: [], continuationVariables: [],
    entries: Array.from({ length: 12 }, (_, index) =>
      ({ index, title: `Chapter ${index}`, url: `https://example.test/${index}`, variables: [] })),
  };
  const ranges: Array<[number, number]> = [];
  const currentWindows: Array<boolean | undefined> = [];
  const publication: Progress['entries'][] = [];
  const host = new ReadingPrefetchHost(runtime as never, async (_session, start, end, current) => {
    ranges.push([start, end]);
    if (ranges.length === 1) {
      firstDispatched.resolve();
      await held.promise;
    }
    currentWindows.push(current?.());
    const entries = [{ index: start, title: `Chapter ${start}`, downloadState: 'completed' as const }];
    return { processedChapters: 1, completedChapters: 1, cachedChapters: 0,
      failedChapters: 0, totalChapters: 1, entries };
  });
  const lease = {
    isCurrent: () => true, displayedSession: () => session,
    directory: () => session.entries.map(({ index, title }) => ({ index, title })),
    projected: (entries: Progress['entries']) => publication.push(entries),
    refreshed: () => assert.fail('window fill should not refresh the catalog'),
    diagnostic: (_stage: string, message: string) => assert.fail(message),
  };
  const first = host.prefetch(session, 0, lease, 'reader');
  await firstDispatched.promise;
  const latest = host.prefetch(session, 9, lease, 'reader');
  const joined = host.prefetch(session, 9, lease, 'reader');
  assert.deepEqual(ranges, [[0, 3]]);
  held.resolve();
  await Promise.all([first, latest, joined]);
  await host.prefetch(session, 9, lease, 'reader');
  assert.deepEqual(ranges, [[0, 3], [7, 12]]);
  assert.deepEqual(currentWindows, [false, true]);
  assert.equal(publication.length, 1);
  assert.equal(publication[0][0].downloadState, undefined);
  assert.equal(publication[0][7].downloadState, 'completed');
});

test('legacy drain isolates duplicate and malformed books and preserves their original evidence', async () => {
  const { runtime, updates } = createLegacyRuntime();
  const good = makeCheckpoint(4, 2);
  const duplicate = { ...makeCheckpoint(3, 3), bookId: 'duplicate' };
  const malformed = { ...makeCheckpoint(0, 4), bookId: 'invalid' };
  const activeDocument = JSON.stringify({ version: 1, records: [duplicate, good, malformed, duplicate] });
  let raw: string | undefined = activeDocument;
  const archived: string[] = [];
  const storage = {
    async read() { return raw; },
    async remove() { assert.fail('malformed records must be preserved'); },
    async quarantine() {
      assert.equal(updates.length, 1, 'settle valid checkpoints before retiring the source file');
      assert.ok(raw !== undefined);
      archived.push(raw);
      raw = undefined;
    },
  };
  await drainLegacyReadingProgress(runtime, storage, () => true);
  assert.deepEqual(updates.map((params) => [params.sourceId, params.bookId, params.chapterIndex]), [['src-a', 'book-a', 2]]);
  assert.deepEqual(archived, [activeDocument]);
  await drainLegacyReadingProgress(runtime, storage, () => true);
  assert.equal(raw, undefined);
  assert.equal(updates.length, 1);
});

test('an unarchivable corrupt snapshot remains byte-for-byte available', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-corrupt-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'corrupt');
  await writeFile(path, '{invalid', 'utf8');
  fsMock.renameFailure = true;
  try {
    await assert.rejects(() => quarantineCorruptSnapshotFile(path, dir, ''), /EACCES/);
    assert.equal(await readFile(path, 'utf8'), '{invalid');
  } finally { fsMock.renameFailure = false; }
});

test('post-rename sync failure reports a visible write with unconfirmed durability', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-sync-fail-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const writtenPath = join(dir, 'written');
  fsMock.syncFailure = true;
  try {
    await assert.rejects(() => replaceReaderAtomicSnapshot(writtenPath, dir, 'new'),
      (error: Error) => error.name === 'ReaderSnapshotDurabilityError');
    assert.equal(await readFile(writtenPath, 'utf8'), 'new');
  } finally { fsMock.syncFailure = false; }
});

test('source-switch progress dispatch notifies persistedSeeds invalidation without invalidating content or manga fences', async () => {
  const { beginRequest, finishRequest, captureFence, createReadingMutationFenceRegistry } = await import(
    '../../entry/src/main/ets/features/reading/application/ReadingMutationFences.ts');
  const contents: boolean[] = [];
  const registry = createReadingMutationFenceRegistry((_scope, content) => contents.push(content));
  const entryValid = captureFence(registry, 'one', 'book', 'entry');
  const contentValid = captureFence(registry, 'one', 'book', 'content');
  const mangaValid = captureFence(registry, 'one', 'book', 'mangaImages');
  for (const extra of [{}, { transactionId: 'switch-1' }]) {
    const params = { sourceId: 'one', bookId: 'book', ...extra };
    assert.equal(beginRequest(registry, 'reading.progress.update', params), true);
    assert.equal(contentValid(), true);
    assert.equal(mangaValid(), true);
    finishRequest(registry, 'reading.progress.update', params);
  }
  assert.equal(entryValid(), false);
  assert.equal(contentValid(), true);
  assert.equal(mangaValid(), true);
  assert.deepEqual(contents, [false, false, true, true]);
});

test('ReaderRuntimeDirectExecutor + ReadingSessionProgressOwner complete source-switch transactionId writes across foreground, retry, tail, handoff, and external mutation rejection', async () => {
  let epochAdvances = 0;
  let retireCalls = 0;
  let wakeCalls = 0;
  let notifications = 0;
  let preparations!: InstanceType<typeof ReadingEntryPreparation>;
  let coreHandler: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>> =
    async () => ({ stored: true });
  const executor = new ReaderRuntimeDirectExecutor({
    defaultTimeoutMs: 5000,
    host: { registerSourceCheck: () => () => {} } as never,
    images: {
      retireInvalidDisplaySessions: () => { retireCalls += 1; },
      closeMangaPreparation: async () => {},
      waitForIdle: async () => {},
      storage: { withMangaStorageRestore: async (fn: () => Promise<unknown>) => fn() },
    } as never,
    mangaProbes: { beginRequest: () => undefined } as never,
    start: async () => {},
    currentRuntime: () => ({
      request: async (method: string, params: Record<string, unknown>) => ({ data: await coreHandler(method, params) }),
    }) as never,
    isReady: () => true,
    readingEntryPreparations: () => preparations,
    waitForDownloadStorageIdle: async () => {},
    closeMangaPreparation: async () => {},
    advancePreparationIntentEpoch: () => { epochAdvances += 1; },
    wakeReadingPreparations: () => { wakeCalls += 1; },
    notifySourceManagementChanged: () => {},
  });

  let lane: Promise<void> = Promise.resolve();
  const serialize = (op: () => Promise<void>): Promise<void> => {
    const run = lane.then(op);
    lane = run.then(() => {}, () => {});
    return run;
  };
  const runtime = {
    request: (method: string, params: Record<string, unknown>, opts: Record<string, unknown>) =>
      executor.execute(method, params as never, opts as never),
    captureReadingContentValidity: (sourceId: string, bookId: string) =>
      preparations.captureContentValidity(sourceId, bookId),
    supportsCoreCapability: (cap: string) => cap === 'reading.progress.compareAndSet.v1',
    notifyBackgroundReadingProgressConfirmed: () => { notifications += 1; },
  } as never;
  preparations = new ReadingEntryPreparation(runtime, true);

  const positions = new ReadingPositionGateway(runtime);
  const identity = { sourceId: 'https://novel-b.invalid', bookId: 'https://novel-b.invalid/book/1' };
  const anchor1 = { chapterIndex: 0, chapterOffset: 10, chapterProgress: 0.1, locationRevision: 'loc-1' };
  const anchor2 = { chapterIndex: 0, chapterOffset: 20, chapterProgress: 0.2, locationRevision: 'loc-2' };
  const layout = { viewportWidth: 360, viewportHeight: 780, fontScale: 1 };

  // 1) Foreground source-switch transactionId write dispatches cleanly, including provenNonExecution retry & handoff notification.
  let callCount = 0;
  let coreState1: { kind: 'missing' | 'restored'; progressRevision: string; progress?: typeof anchor1 & { bookId: string; updatedAt: number; progressRevision: string } } =
    { kind: 'missing', progressRevision: 'rev-init-1' };
  const call1Started = Promise.withResolvers<void>();
  const call1Release = Promise.withResolvers<void>();
  coreHandler = async (method, params) => {
    if (method === 'reading.progress.get') return {
      found: coreState1.kind === 'restored', progressRevision: coreState1.progressRevision,
      progress: coreState1.progress ?? null,
    };
    assert.equal(method, 'reading.progress.update');
    assert.equal(params['transactionId'], 'tx-j2-1');
    assert.equal(params.operationId, undefined);
    assert.equal(params.expectedProgressRevision, 'rev-init-1');
    callCount += 1;
    if (callCount === 1) {
      call1Started.resolve();
      await call1Release.promise;
      throw {
        nonExecution: true,
        event: {
          type: 'error',
          error: {
            code: 'TRANSACTION_PENDING',
            details: { nonExecution: true, transactionKind: 'persistenceMutation', pendingHostOperationCount: 1, retryAfterMillis: 1 },
          },
        },
      };
    }
    const stored = {
      stored: true,
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      chapterIndex: Number(params['chapterIndex']),
      chapterOffset: Number(params['chapterOffset']),
      chapterProgress: Number(params['chapterProgress']),
      updatedAt: 100 + callCount,
      progressRevision: `rev-${callCount}`,
      locationRevision: 'loc-1',
      transactionId: 'tx-j2-1',
      sourceSwitchFinalized: true,
    };
    coreState1 = { kind: 'restored', progressRevision: stored.progressRevision, progress: stored };
    return stored;
  };
  const owner = new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, serialize);
  const access1 = (txId?: string) => ({
    receiptIsCurrent: async () => true,
    write: (_t: string, a: typeof anchor1, _l: typeof layout, cur: () => boolean, expectedProgressRevision: string, dispatch: { canDispatch?: () => boolean }) =>
      positions.write(identity, { ...a, expectedProgressRevision }, cur, undefined, dispatch, txId),
  });
  const firstPromise = owner.persistPresented('Ch1', anchor1, layout, access1('tx-j2-1'), () => true);
  await call1Started.promise;
  // Hand off to background mid-flight before callCount===1 fails with TRANSACTION_PENDING.
  owner.handoff();
  call1Release.resolve();
  await assert.rejects(firstPromise);
  const settled = await owner.awaitPersistence();
  assert.equal(callCount, 2);
  assert.equal(settled?.progressRevision, 'rev-2');
  assert.equal(notifications, 1);

  // 2) Uncertain write failure with coalesced tail triggers immediate exact-replay reconciliation.
  let tailCalls = 0;
  let coreState2: { kind: 'missing' | 'restored'; progressRevision: string; progress?: typeof anchor1 & { bookId: string; updatedAt: number; progressRevision: string } } =
    { kind: 'missing', progressRevision: 'rev-init-2' };
  const tail1Started = Promise.withResolvers<void>();
  const tail1Release = Promise.withResolvers<void>();
  const tailRequests: Array<Record<string, unknown>> = [];
  coreHandler = async (method, params) => {
    if (method === 'reading.progress.get') {
      return {
        found: coreState2.kind === 'restored', progressRevision: coreState2.progressRevision,
        progress: coreState2.progress ?? null,
      };
    }
    assert.equal(method, 'reading.progress.update');
    tailRequests.push(structuredClone(params));
    tailCalls += 1;
    if (tailCalls === 1) {
      tail1Started.resolve();
      await tail1Release.promise;
      throw new Error('TRANSIENT_TIMEOUT_UNKNOWN_OUTCOME');
    }
    if (tailCalls === 2) {
      const stored = {
        stored: true,
        sourceId: identity.sourceId,
        bookId: identity.bookId,
        chapterIndex: anchor1.chapterIndex,
        chapterOffset: anchor1.chapterOffset,
        chapterProgress: anchor1.chapterProgress,
        updatedAt: 201,
        progressRevision: 'rev-tail-1',
        locationRevision: 'loc-1',
        transactionId: 'tx-j2-2',
        sourceSwitchFinalized: true,
      };
      coreState2 = { kind: 'restored', progressRevision: stored.progressRevision, progress: stored };
      return stored;
    }
    const stored = {
      stored: true,
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      chapterIndex: Number(params['chapterIndex']),
      chapterOffset: Number(params['chapterOffset']),
      chapterProgress: Number(params['chapterProgress']),
      updatedAt: 202,
      progressRevision: 'rev-tail-2',
      locationRevision: 'loc-2',
      operationId: params.operationId,
      operationReplayed: false,
    };
    coreState2 = { kind: 'restored', progressRevision: stored.progressRevision, progress: stored };
    return stored;
  };
  const owner2 = new ReadingSessionProgressOwner(runtime, identity.sourceId, identity.bookId, serialize);
  const access2 = (txId?: string) => ({
    receiptIsCurrent: async () => true,
    write: (_t: string, a: typeof anchor1, _l: typeof layout, cur: () => boolean, expectedProgressRevision: string, dispatch: { canDispatch?: () => boolean }) =>
      positions.write(identity, { ...a, expectedProgressRevision }, cur, undefined, dispatch, txId),
  });
  const p1 = owner2.persistPresented('Ch1', anchor1, layout, access2('tx-j2-2'), () => true);
  await tail1Started.promise;
  const p2 = owner2.persistPresented('Ch1', anchor2, layout, undefined, () => true);
  tail1Release.resolve();
  await assert.rejects(p1, /TRANSIENT_TIMEOUT_UNKNOWN_OUTCOME/);
  const p2Result = await p2;
  assert.equal(p2Result?.progressRevision, 'rev-tail-2');
  assert.equal(tailCalls, 3);
  assert.equal(tailRequests[0].transactionId, 'tx-j2-2');
  assert.deepEqual(tailRequests[1], tailRequests[0]);
  assert.equal(tailRequests[2].transactionId, undefined);
  assert.equal(typeof tailRequests[2].operationId, 'string');
  assert.equal(tailRequests[2].expectedProgressRevision, 'rev-tail-1');

  // 3) Unadmitted direct request must throw BookRequestNotDispatchedError WITHOUT mutating epoch, fences, or display sessions.
  const epochsBefore = epochAdvances;
  const retiresBefore = retireCalls;
  const wakesBefore = wakeCalls;
  const contentValidBefore = preparations.captureContentValidity(identity.sourceId, identity.bookId);
  await assert.rejects(
    () => executor.execute('cache.clear', {}, { canDispatch: () => false }),
    (err: unknown) => err instanceof BookRequestNotDispatchedError,
  );
  assert.equal(epochAdvances, epochsBefore);
  assert.equal(retireCalls, retiresBefore);
  assert.equal(wakeCalls, wakesBefore);
  assert.equal(contentValidBefore(), true);
});

test('replaceReaderAtomicSnapshot clears to empty file under real HarmonyOS SDK empty-chunk contract', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-clearable-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clearablePath = join(dir, 'clearable');
  await replaceReaderAtomicSnapshot(clearablePath, dir, '{"pending":1}');
  assert.equal(await readFile(clearablePath, 'utf8'), '{"pending":1}');
  await replaceReaderAtomicSnapshot(clearablePath, dir, '');
  assert.equal(await readFile(clearablePath, 'utf8'), '');
});
