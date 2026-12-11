import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { createReadingImageResourcesFixture } from '../helpers/reading-image-resources-fixture.ts';
import {
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type MockFsState = {
  renameFailure?: boolean;
  syncFailure?: boolean;
};

const fsMock: MockFsState = {};

(globalThis as Record<string, unknown>)['__p0RegressionsFsHooks'] = {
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
  ['@ohos.file.fs', createStrictHarmonyFsStub({ hooksGlobal: '__p0RegressionsFsHooks', rejectEmptyAtomicWrite: true })],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: portModules,
  suffixes: {
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
});

const { ReadingOfflineGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineGateway.ts');
const { ReadingPrefetchHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingPrefetchHost.ts');
const { registerRuntimeOwnerAccessors } = await import('../../entry/src/main/ets/app/ReaderRuntimeIdentity.ts');
const { ReaderDirectoryOperations } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { replaceReaderAtomicSnapshot, quarantineCorruptSnapshotFile } =
  await import('../../entry/src/main/ets/app/ReaderAtomicSnapshotFile.ts');
hooks.deregister();

test('directory downloads open progress only after shared queue acceptance', async () => {
  const identity = { sourceId: 'source', bookId: 'book' };
  const session = { identity, contentKind: 'text',
    entries: [{ index: 0, title: '正文', url: 'https://example.test/0', navigable: true }] };
  const admission = Promise.withResolvers<{ accepted: boolean; key: string }>();
  const opened: string[] = [];
  let submits = 0;
  const owner = {
    downloads: {
      getDownloadCoordinator: () => ({
        submit: async (selected: unknown, indexes?: number[]) => {
          assert.equal(selected, session);
          assert.equal(indexes, undefined);
          submits++;
          return admission.promise;
        },
      }),
    },
    request: async () => assert.fail('the reader cannot dispatch a second queue mutation'),
  };
  const scene = { owner, session, book: identity, directoryVisible: true, retired: false,
    mount: 1, navigation: 1, sessionGeneration: 1, presentation: 1, foreground: true, acceptsProjection: true };
  const operations = new ReaderDirectoryOperations({ scene: () => scene, ownsRuntime: () => true,
    feedback: assert.fail, openDownloadProgress: (key: string) => opened.push(key),
    diagnostic: assert.fail } as never);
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
  const runtime = {
    imageResources: createReadingImageResourcesFixture(),
    readingEntryPreparations: () => ({ captureContentValidity: () => () => true }),
  };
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

test('replaceReaderAtomicSnapshot clears to empty file under real HarmonyOS SDK empty-chunk contract', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'p0-clearable-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const clearablePath = join(dir, 'clearable');
  await replaceReaderAtomicSnapshot(clearablePath, dir, '{"pending":1}');
  assert.equal(await readFile(clearablePath, 'utf8'), '{"pending":1}');
  await replaceReaderAtomicSnapshot(clearablePath, dir, '');
  assert.equal(await readFile(clearablePath, 'utf8'), '');
});
