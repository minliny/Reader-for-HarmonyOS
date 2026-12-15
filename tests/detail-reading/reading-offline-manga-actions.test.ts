import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import type { MangaDownloadDeleteOutcome } from '../../entry/src/main/ets/common/MangaDownloadContracts.ts';
import type { RemoteReadingSession } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type { LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }',
  },
});

const { ReadingOfflineHost } = await import('../../entry/src/main/ets/features/reading/application/ReadingOfflineHost.ts');
hooks.deregister();

test('Audit A 5.4/8.3: ReadingOfflineHost.operateManga preserves confirmed deleteDownloads/releaseRetention outcome when loadProjection fails', async () => {
  const session: RemoteReadingSession = {
    identity: { sourceId: 's', bookId: 'b' },
    contentKind: 'manga',
    acquisitionMode: 'offline',
    sourceVersion: 'v1',
    catalogVersion: 'cat-1',
    detailUrl: 'https://example.test/book',
    tocUrl: 'https://example.test/toc',
    book: { title: 'Comic', author: 'Author' },
    continuationVariables: [],
    hostRequirements: [],
    entries: [{ index: 0, title: 'Ch 0', url: 'https://example.test/0', variables: [], navigable: true }],
  };

  let entries: LocalReadingTocEntry[] = [{ index: 0, title: 'Ch 0', downloadState: 'completed' }];
  const failedCallbacks: Error[] = [];
  const emittedOperations: Array<Record<string, unknown>> = [];

  const host = new ReadingOfflineHost({
    ownsRuntime: () => true,
    gateway: {
      loadProjection: async () => {
        throw new Error('PROJECTION_REFRESH_FAILED');
      },
      loadDirectoryProjection: async () => entries,
    } as never,
    mangaActions: {
      deleteSelectedDownloads: async (): Promise<MangaDownloadDeleteOutcome> => ({
        removedVersions: 1,
        protectedVersions: 0,
      }),
      releaseRetention: async () => ({
        chapters: [],
        retentions: [],
        downloadChapters: [],
      }),
    } as never,
  });

  const binding = {
    session,
    current: () => true,
    currentEntries: () => entries,
    emitEntries: (next: LocalReadingTocEntry[]) => { entries = next; },
    emitOperation: (op: Record<string, unknown>) => { emittedOperations.push(op); },
    failed: (err: Error) => { failedCallbacks.push(err); },
  };

  const expected = [{ chapterIndex: 0, chapterId: 'https://example.test/0', manifestVersion: 'mv-1' }];

  const outcome = await host.operateManga('deleteDownloads', 0, binding, expected);
  assert.deepEqual(outcome, { removedVersions: 1, protectedVersions: 0 });
  assert.equal(failedCallbacks.length, 0, 'must not trigger download-failed toast callback on readback failure');
  const deleteOp = emittedOperations.at(-1) as {
    projection?: { receipt?: { confirmation?: string; readback?: string; fact?: string }; facts?: { canRetry?: boolean } };
  } | undefined;
  assert.equal(deleteOp?.projection?.receipt?.confirmation, 'confirmed');
  assert.equal(deleteOp?.projection?.receipt?.readback, 'failed');
  assert.equal(deleteOp?.projection?.receipt?.fact, 'confirmedRefreshFailed');
  assert.equal(deleteOp?.projection?.facts?.canRetry, true);

  await host.operateManga('releaseRetention', 0, binding, expected);
  assert.equal(failedCallbacks.length, 0);
  const releaseOp = emittedOperations.at(-1) as {
    projection?: { receipt?: { confirmation?: string; readback?: string; fact?: string }; facts?: { canRetry?: boolean } };
  } | undefined;
  assert.equal(releaseOp?.projection?.receipt?.confirmation, 'confirmed');
  assert.equal(releaseOp?.projection?.receipt?.fact, 'confirmedRefreshFailed');
  assert.equal(releaseOp?.projection?.facts?.canRetry, true);
});
