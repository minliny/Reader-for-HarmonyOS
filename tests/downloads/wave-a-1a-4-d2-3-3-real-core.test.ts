import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ShelfBook } from '../../entry/src/main/ets/app/ReaderCoreGatewayTypes.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { downloadChapterUrl, importDownloadSource, installDownloadCatalog } from '../helpers/download-book-fixture.ts';
import { createDownloadRuntimePortFixture, setDefaultDownloadReadingServices } from '../helpers/download-runtime-ports-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB],
    ['@ohos.file.fs', createStrictHarmonyFsStub({ rejectEmptyAtomicWrite: true })],
    ['@kit.RemoteCommunicationKit', STRICT_EMPTY_RCP_STUB],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
  ]),
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { readerForegroundWork } = await import('../../entry/src/main/ets/common/ReaderForegroundWork.ts');
const { SharedDownloadCoordinator, SharedDownloadAdmissionError } = await import(
  '../../entry/src/main/ets/features/downloads/application/SharedDownloadCoordinator.ts'
);
const { DownloadCore } = await import(
  '../../entry/src/main/ets/features/downloads/application/DownloadCore.ts'
);
const { ReaderCoreRequestError } = await import('@reader/core-harmony');
const { createReadingDownloadServices } = await import(
  '../../entry/src/main/ets/features/reading/application/ReadingDownloadServices.ts'
);
hooks.deregister();
setDefaultDownloadReadingServices(createReadingDownloadServices());

test('D2-3.3 (real Core contract ratification): remote shelf removal retains cached downloads and rejects rebuilt addedAt; explicit cancel/delete clears task & persisted queue', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-d2-33-'));
  const dataDirectory = join(dir, 'core-data');
  await mkdir(dataDirectory, { recursive: true });
  const cli = await createRealCoreCliRuntime({ dataDirectory, filesDir: dir, ErrorClass: ReaderCoreRequestError as never });
  t.after(async () => {
    await cli.close();
    await rm(dir, { recursive: true, force: true });
  });
  const sourceId = 'd233-src';
  const bookId = 'd233-book';
  const bookSeed = { sourceId, bookId, title: 'D2-3.3 Book', author: 'Author' };
  await importDownloadSource(cli, sourceId);
  await installDownloadCatalog(cli, bookSeed, 2);
  await cli.request('bookshelf.add', bookSeed);
  const original = (await cli.request('bookshelf.get', { sourceId, bookId })).data['book'] as ShelfBook;
  const persisted = new Map<string, { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }>();
  const queueStore = {
    loadPendingQueueEntry: async (b: ShelfBook) => {
      const row = persisted.get(`${b.sourceId}:${b.bookId}`);
      return row && row.addedAt === b.addedAt ? row : undefined;
    },
    savePendingQueueEntry: async (entry: { sourceId: string; bookId: string; addedAt: number; remainingIndexes: number[] }) => {
      persisted.set(`${entry.sourceId}:${entry.bookId}`, { ...entry, remainingIndexes: entry.remainingIndexes.slice() });
    },
    removePendingQueueEntry: async (sid: string, bid: string) => {
      persisted.delete(`${sid}:${bid}`);
    },
  };
  const runtime = createDownloadRuntimePortFixture({
    ...cli,
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: (cap: string) => cli.supportsCoreCapability(cap),
  }, {
    downloads: {
      getDownloadStorageGateway: () => queueStore,
      waitForDownloadStorageIdle: async () => {},
      releaseLegacyDownloadProtection: async () => {},
    },
  });
  readerForegroundWork(runtime).setForeground(false);
  const coordinator = new SharedDownloadCoordinator(runtime as never, () => true, async () => []);
  const core = new DownloadCore(runtime as never);
  t.after(async () => {
    core.dispose();
    await coordinator.close();
  });
  await coordinator.submit({
    identity: { sourceId, bookId },
    contentKind: 'text',
    acquisitionMode: 'online',
    detailUrl: `https://example.test/${bookId}`,
    tocUrl: `https://example.test/${bookId}`,
    book: bookSeed,
    hostRequirements: [],
    continuationVariables: [],
    entries: [
      { index: 0, title: 'Ch 0', url: downloadChapterUrl(bookId, 0), variables: [], navigable: true },
      { index: 1, title: 'Ch 1', url: downloadChapterUrl(bookId, 1), variables: [], navigable: true },
    ],
  });
  assert.equal(persisted.has(`${sourceId}:${bookId}`), true);
  assert.equal((await cli.request('bookshelf.remove', { sourceId, bookId })).data['removed'], true);
  // Retained record remains queryable under addedAt: 0 after shelf removal.
  const retained = await core.rows({ ...original, addedAt: 0 }, () => true);
  assert.equal(retained.kind, 'text');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), true, 'shelf removal alone retains persisted queue until explicit clear');
  await cli.request('bookshelf.add', { ...bookSeed, title: 'D2-3.3 Rebuilt' });
  const rebuilt = (await cli.request('bookshelf.get', { sourceId, bookId })).data['book'] as ShelfBook;
  assert.notEqual(rebuilt.addedAt, original.addedAt);
  await assert.rejects(
    () => coordinator.operate('cancel', { book: rebuilt, expectedAddedAt: rebuilt.addedAt }),
    (err: unknown) => err instanceof SharedDownloadAdmissionError && /重建/.test(err.message),
  );
  await coordinator.operate('cancel', { book: original, expectedAddedAt: original.addedAt });
  assert.equal(coordinator.job(sourceId, bookId)?.status, 'cancelled');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), false, 'explicit cancel clears persisted queue');
  await coordinator.operate('delete', { book: original, expectedAddedAt: original.addedAt });
  assert.equal(coordinator.job(sourceId, bookId), undefined, 'explicit delete removes job');
  assert.equal(persisted.has(`${sourceId}:${bookId}`), false, 'explicit delete keeps persisted queue cleared');
});
