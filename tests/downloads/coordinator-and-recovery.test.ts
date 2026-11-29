import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import * as projection from '../../entry/src/main/ets/features/downloads/presentation/SharedDownloadProjection.ts';
import { readingOfflineFailureHint } from '../../entry/src/main/ets/features/reading/presentation/ReadingOfflineFailurePresentation.ts';

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(
    raw.replace(/^import[^;]*;\s*/gm, '').replace(/^@Observed\s*/gm, '').replace(/^@Track\s*/gm, ''),
  ).replace(/^export /gm, '');
};

function loadCoordinatorModule() {
  class StubPreferences {
    async load() { return []; }
    async save() {}
  }
  class StubWriteQueue<T> {
    private readonly snapshotFn: () => T;
    private readonly saveFn: (value: T) => Promise<void>;
    constructor(snapshotFn: () => T, saveFn: (value: T) => Promise<void>) {
      this.snapshotFn = snapshotFn;
      this.saveFn = saveFn;
    }
    async write() { await this.saveFn(this.snapshotFn()); }
  }
  class StubGateway {}
  class StubRemoteGateway {}
  class StubMangaGateway {}
  class StubClearStore {}
  return new Function(
    'SharedDownloadIntentPreferences',
    'SharedDownloadIntentWriteQueue',
    'ReadingOfflineGateway',
    'RemoteReadingFlowGateway',
    'MangaDownloadActionsGateway',
    'CacheClearOperationIntentStore',
    'readingOfflineFailureHint',
    'classifyReaderSource',
    stripped('features/downloads/application/SharedDownloadCoordinator.ts') +
      '; return { SharedDownloadCoordinator, SharedDownloadAdmissionError };',
  )(
    StubPreferences,
    StubWriteQueue,
    StubGateway,
    StubRemoteGateway,
    StubMangaGateway,
    StubClearStore,
    readingOfflineFailureHint,
    () => 'remote',
  ) as {
    SharedDownloadCoordinator: new (runtime: unknown, ownsRuntime: () => boolean, persistence?: unknown) => {
      submitBook(book: Record<string, unknown>): Promise<unknown>;
      operate(action: string, target: Record<string, unknown>): Promise<unknown>;
      hasPendingOperation(sourceId: string, bookId: string): boolean;
      hasDurableJob(sourceId: string, bookId: string): boolean;
    };
    SharedDownloadAdmissionError: new (message?: string) => Error;
  };
}

function loadPresentationModule() {
  const hilog = { warn() {}, info() {}, error() {}, debug() {} };
  class StubRemoteGateway {}
  return new Function(
    'hilog',
    'errorMessageOf',
    'RemoteReadingFlowGateway',
    'readingOfflineFailureHint',
    'withoutDownloadStorageSummary',
    ...Object.keys(projection),
    stripped('features/downloads/presentation/SharedDownloadPresentation.ets') +
      '; return { SharedDownloadPresentation };',
  )(
    hilog,
    (error: unknown) => error instanceof Error ? error.message : String(error),
    StubRemoteGateway,
    readingOfflineFailureHint,
    (summary: Record<string, unknown>) => ({ totalBytes: summary['totalBytes'] }),
    ...Object.values(projection),
  ) as {
    SharedDownloadPresentation: new () => {
      host: Record<string, unknown>;
      opening: Record<string, unknown>;
      identity: string;
      snapshot: { books: Array<Record<string, unknown>>; loading: boolean; error: string; storageSummary: Record<string, unknown> };
      batchRecovery: { message: string; visible: boolean; canRetry: boolean; generation: number };
      applyIntent(identity: string, intent: Record<string, unknown>, feedback: (msg: string) => void): Promise<void>;
      reconcileBatchRecovery(identity: string, generation: number, feedback: (msg: string) => void): Promise<void>;
    };
  };
}

test('SharedDownloadCoordinator rejects pre-persist failures as SharedDownloadAdmissionError without marking unconfirmed failed intent', async () => {
  const { SharedDownloadCoordinator, SharedDownloadAdmissionError } = loadCoordinatorModule();
  const coordinator = new SharedDownloadCoordinator(
    { async waitForDownloadStorageIdle() {} },
    () => true,
    { async load() { return []; }, async save() {} },
  );
  // Force resolve failure before accept reaches persist()
  (coordinator as unknown as Record<string, unknown>)['resolve'] = async () => {
    throw new Error('网络超时');
  };
  const remoteBook = { sourceId: 'src-1', bookId: 'book-1', title: '测试', author: '作者', contentKind: 'text', addedAt: 1 };
  await assert.rejects(
    () => coordinator.submitBook(remoteBook),
    (err: unknown) => err instanceof SharedDownloadAdmissionError,
  );
  assert.equal(coordinator.hasDurableJob('src-1', 'book-1'), false);
  assert.equal(coordinator.hasPendingOperation('src-1', 'book-1'), false);

  await assert.rejects(
    () => coordinator.operate('pause', { book: remoteBook }),
    (err: unknown) => err instanceof SharedDownloadAdmissionError,
  );
  assert.equal(coordinator.hasDurableJob('src-1', 'book-1'), false);

  await assert.rejects(
    () => coordinator.operate('download', { book: remoteBook, chapterIndices: [0] }),
    (err: unknown) => err instanceof SharedDownloadAdmissionError,
  );
  assert.equal(coordinator.hasDurableJob('src-1', 'book-1'), false);
  assert.equal(coordinator.hasPendingOperation('src-1', 'book-1'), false);
});

test('SharedDownloadHost.resume preserves storageSummaryMeasured and withAcceptedIntent skips local books', () => {
  class StubAdmissionError extends Error {}
  class StubRefreshError extends Error {}
  class StubBookshelfGateway {}
  class StubCoreGateway {}
  class StubDownloadGateway {}
  const Host = new Function(
    'BookshelfFlowGateway',
    'SharedDownloadGateway',
    'ReaderCoreGateway',
    'SharedDownloadAdmissionError',
    'SharedDownloadProjectionRefreshError',
    ...Object.keys(projection),
    stripped('features/downloads/application/SharedDownloadHost.ts') + '; return SharedDownloadHost;',
  )(
    StubBookshelfGateway,
    StubDownloadGateway,
    StubCoreGateway,
    StubAdmissionError,
    StubRefreshError,
    ...Object.values(projection),
  ) as new (owner: Record<string, unknown>, publish: (snap: Record<string, unknown>) => void) => {
    resume(snap: Record<string, unknown>, current: () => boolean): void;
    storageSummaryMeasured: boolean;
    withAcceptedIntent(view: projection.DownloadBookView): projection.DownloadBookView;
  };

  let published: Record<string, unknown> | undefined;
  const host = new Host({
    getDownloadCoordinator: () => ({
      async restore() {},
      job: () => ({ status: 'failed', requestedIndexes: [0], pausedIndexes: [], error: 'err' }),
      subscribe: () => () => {},
      hasPendingOperation: () => false,
    }),
  }, snap => { published = snap; });

  host.resume({
    books: [],
    loading: false,
    error: '',
    storageSummary: { totalBytes: 4096, cleanableBytes: 512 },
  }, () => true);
  assert.equal(host.storageSummaryMeasured, true);
  assert.ok(published !== undefined);

  const localView = projection.createDownloadBookView({
    sourceId: 'local', bookId: 'l-1', title: '本地', author: '甲', contentKind: 'text', addedAt: 1,
  });
  const afterIntent = host.withAcceptedIntent(localView);
  assert.equal(afterIntent.statusAction, 'local');
  assert.equal(afterIntent.stateLabel, '本地导入');

  const remoteView = {
    ...projection.createDownloadBookView({
      sourceId: 'src-1', bookId: 'b-1', title: '远端', author: '乙', contentKind: 'text', addedAt: 2,
    }),
    projectionStatus: 'ready' as const,
    totalChapters: 2,
    chapters: [
      { index: 0, chapterId: 'c-0', title: '第一章', stateLabel: '未下载', queueState: 'missing' as const, localComplete: false, navigable: true },
      { index: 1, chapterId: 'c-1', title: '第二章', stateLabel: '未下载', queueState: 'missing' as const, localComplete: false, navigable: true },
    ],
  };
  const failedRemote = host.withAcceptedIntent(remoteView);
  assert.equal(failedRemote.statusAction, 'retry');
  assert.equal(failedRemote.chapters[0]?.queueState, 'failed');
  assert.equal(failedRemote.chapters[0]?.stateLabel, '下载失败');
  assert.equal(failedRemote.chapters[1]?.queueState, 'missing');
});

test('SharedDownloadPresentation emits feedback on locked batch overlap and clears recovery only once coordinator settles', async () => {
  const { SharedDownloadPresentation } = loadPresentationModule();
  const pres = new SharedDownloadPresentation();
  const feedbacks: string[] = [];
  let settled = false;

  const host = {
    async runAction() {
      return { requested: 1, confirmed: 0, unavailable: 0, stop: 'operationUnconfirmed' };
    },
    async reload() {},
    isOperationSettled() { return settled; },
  };
  pres.identity = 'id-1';
  (pres as unknown as Record<string, unknown>)['host'] = host;
  (pres as unknown as Record<string, unknown>)['opening'] = {
    owner: {},
    identity: 'id-1',
    isRouteCurrent: () => true,
  };

  await pres.applyIntent('id-1', {
    action: 'download',
    scope: 'books',
    books: [{ sourceId: 's1', bookId: 'b1' }],
  }, msg => feedbacks.push(msg));
  assert.equal(pres.batchRecovery.visible, true);

  // Overlapping locked action now informs the user instead of silent no-op
  await pres.applyIntent('id-1', {
    action: 'download',
    scope: 'books',
    books: [{ sourceId: 's1', bookId: 'b1' }],
  }, msg => feedbacks.push(msg));
  assert.equal(feedbacks[feedbacks.length - 1], '上次下载操作结果未确认，请先在顶部提示中核对');

  // Reconcile while still pending keeps recovery notice visible
  await pres.reconcileBatchRecovery('id-1', pres.batchRecovery.generation, msg => feedbacks.push(msg));
  assert.equal(pres.batchRecovery.visible, true);
  assert.equal(feedbacks[feedbacks.length - 1], '仍有下载操作正在处理或读取未完成，请稍后再核对');

  // Settled coordinator with read error or unavailable projection still keeps recovery visible
  settled = true;
  pres.snapshot = { books: [], loading: false, error: '读取失败', storageSummary: {} };
  await pres.reconcileBatchRecovery('id-1', pres.batchRecovery.generation, msg => feedbacks.push(msg));
  assert.equal(pres.batchRecovery.visible, true);
  assert.equal(feedbacks[feedbacks.length - 1], '核对失败，请重试');

  pres.snapshot = {
    books: [{ sourceId: 's1', bookId: 'b1', key: 's1:b1', projectionStatus: 'unavailable' }],
    loading: false,
    error: '',
    storageSummary: {},
  };
  await pres.reconcileBatchRecovery('id-1', pres.batchRecovery.generation, msg => feedbacks.push(msg));
  assert.equal(pres.batchRecovery.visible, true);
  assert.equal(feedbacks[feedbacks.length - 1], '仍有下载操作正在处理或读取未完成，请稍后再核对');

  // Once settled, clean snapshot, and target projection ready, reconcile clears recovery & unlocks target
  pres.snapshot = {
    books: [{ sourceId: 's1', bookId: 'b1', key: 's1:b1', projectionStatus: 'ready' }],
    loading: false,
    error: '',
    storageSummary: {},
  };
  await pres.reconcileBatchRecovery('id-1', pres.batchRecovery.generation, msg => feedbacks.push(msg));
  assert.equal(pres.batchRecovery.visible, false);
  assert.equal(feedbacks[feedbacks.length - 1], '已核对下载状态');
});
