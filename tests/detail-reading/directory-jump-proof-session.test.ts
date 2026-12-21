import assert from 'node:assert/strict';
import test from 'node:test';
import { ReaderDirectoryJumpProof } from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryJumpProof.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import { readingChapterLayoutMap } from '../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts';
import type { LocalReadingAnchor, LocalReadingProgress } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../../../app/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return { width: 400, height: 800 }; } }',
    '../application/ReaderReadingImageResources': 'export class ReaderReadingImageResources { indexChapter() {} close() {} } export function sameReadingImageChapter() { return false; }',
    '../application/ReadingPageTurnCoordinator': 'export class ReadingPageTurnCoordinator {}',
    './ReaderPageTurnStage': 'export class ReaderPageTurnRenderPage {}',
    './ReaderPageTurnSurface': 'export {}',
    './ReaderNativeParagraph': 'export class ReaderNativeParagraphResources { retain() {} close() {} }',
    './ReaderPhysicalPaginationOwner': 'export class ReaderPhysicalPaginationOwner { reset() {} } export function readerPageOpensChapter() { return false; }',
    './ReaderReadingMeasurementNative': 'export class ReaderReadingMeasurementNative {}',
    './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback {}',
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '../../../app/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
    '../application/ReadingSessionGateway': 'export class ReadingSessionGateway {} export function recoverReadingProgress() {}',
    './ReaderPageGestureState': 'export function readerRenderStageKind() { return "settled"; }',
  },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReaderPaginationController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPaginationController.ets');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
hooks.deregister();

test('ReaderPaginationController passes stripped directoryJumpProof to first-page persistence and acknowledges on commit', async () => {
  const proof = {
    sourceId: 'src-1',
    bookId: 'book-1',
    chapterIndex: 5,
    chapterUrl: 'https://example.test/ch5',
    evidenceToken: 'jump-proof-1',
  };
  const rawChapter: ReadingSessionChapter = {
    sourceId: 'src-1',
    bookId: 'book-1',
    chapterIndex: 5,
    chapterTitle: 'Chapter 5',
    chapterUrl: 'https://example.test/ch5',
    content: 'Hello directory target proof world.',
    images: [],
    contentVersion: 'v1',
    extractionVia: 'rule',
    directoryTargetProof: proof as never,
  };
  const jumpProof = new ReaderDirectoryJumpProof();
  const admittedChapter = jumpProof.admit(rawChapter, 77, proof as never);
  assert.equal(admittedChapter.directoryTargetProof, undefined);

  const persistedAnchors: LocalReadingAnchor[] = [];
  const stored: LocalReadingProgress = {
    bookId: 'book-1',
    chapterIndex: 5,
    chapterOffset: 0,
    chapterProgress: 0,
    updatedAt: 1000,
  };
  const order: string[] = [];
  const gateway = {
    hasPendingSourceSwitch: () => false,
    async persistPresentedProgress(_bookId: string, _title: string, anchor: LocalReadingAnchor) {
      order.push('persist');
      persistedAnchors.push(anchor);
      return stored;
    },
    async persistCanonicalProgress() { assert.fail('ordinary directory jump must not finalize a source switch'); },
  };
  const ctx = {
    route: {
      bookId: () => 'book-1',
      sourceId: () => 'src-1',
      chapterSelectionToken: () => 77,
      reduceMotion: () => false,
      isReaderIdentityCurrent: () => true,
    },
    renderState: {
      published: {
        mounted: true, lifecycleGeneration: 3, continuousRenderContent: false,
        suppressInitialUnverifiedPersist: false,
        physicalPagination: { draft: undefined, index: { retainChapterWindow: () => 0 } },
        paginationWork: {},
        currentContentVersion: '',
        currentParagraphRanges: [],
        continuousProjection: { clear: () => {} },
        chapterStartsAt: (scalar: number) => scalar === 0,
      },
      noAnimationPageTurn: () => false,
      continuousActive: () => false,
      pageTurn: {
        pageTurnSettlementActive: false,
        visibleFragments: [],
        pageTurnRenderRevision: 0,
        promotePageTurnSlot: () => {},
      },
      chrome: {
        appearanceSnapshot: { fontSize: 18, lineHeightMultiplier: 1.5 },
        readerSettingsSnapshot: { navigationMode: 'simulation' },
        chapterTitle: '',
        showChapterTitle: true,
      },
    },
    shared: {
      directoryJumpProof: jumpProof,
      directoryOps: {
        selection: { ticket: { chapterIndex: 5 } },
        completeAfterCommit: () => { order.push('completeDirectory'); },
        notifyReadingReady: () => { order.push('notifyReady'); },
      },
      pageGeometry: {
        sessionLayout: () => ({ viewportWidth: 400, viewportHeight: 800 }),
        sessionPaginationLayoutSignature: () => 'sig-1',
        progressLayout: () => ({ viewportWidth: 400, viewportHeight: 800, fontScale: 1, lineHeight: 27 }),
      },
      chapterWindow: { get: () => admittedChapter },
      exitProgress: { committed: undefined },
      progressProducers: {
        async persistPresented(intent: { anchor: LocalReadingAnchor; publish: (p: LocalReadingProgress) => void }) {
          persistedAnchors.push(intent.anchor);
          intent.publish(stored);
          return stored;
        },
      },
    },
  };
  const unexpectedPaginationWork = (): never => assert.fail('unexpected first-page action');
  const pagination = new ReaderPaginationController(ctx as never, {
    session: () => gateway,
    loadAdjacent: unexpectedPaginationWork,
    onMeasurementFailed: (error: Error) => { throw error; },
    onProgressConfirmed: () => { order.push('confirmProgress'); },
    commitVisibleProgress: unexpectedPaginationWork,
    onPagePublished: () => { order.push('publishPage'); },
    onPreparedDestination: unexpectedPaginationWork,
    onReverseMeasurementFailed: unexpectedPaginationWork,
    onReversePrepared: unexpectedPaginationWork,
    onReverseCommitted: unexpectedPaginationWork,
    onFirstPagePublishing: () => { order.push('beforeFirstPage'); },
    onFirstPagePublished: () => { order.push('firstPageReady'); },
    onImageResolved: unexpectedPaginationWork,
    onPagePixelsUpdated: unexpectedPaginationWork,
  });
  const page = { startScalar: 0, endScalar: 10, fragments: [] };
  pagination.publishPageRenderState(page as never, admittedChapter, 77);
  order.length = 0;
  await pagination.completeFirstPage(page as never, admittedChapter, readingChapterLayoutMap(admittedChapter),
    pagination.measurementGeneration(), 77, 3);

  assert.equal(persistedAnchors.length, 1);
  assert.equal(persistedAnchors[0].directoryTargetProof, proof);
  assert.equal(jumpProof.forProgress(admittedChapter, 77), undefined);
  assert.deepEqual(order, ['persist', 'beforeFirstPage', 'publishPage', 'firstPageReady',
    'confirmProgress', 'completeDirectory', 'notifyReady']);
});

test('H-4169-2: ReaderChapterSessionController.commitCurrentProgress guards admitted predicate with captured lifecycleGeneration and chapterSelectionToken', () => {
  let selectionToken = 10;
  let capturedAdmitted: (() => boolean) | undefined;
  const sessionResources = {
    route: {
      sourceId: () => 'src-1',
      bookId: () => 'book-1',
      chapterSelectionToken: () => selectionToken,
      isReaderIdentityCurrent: () => true,
    },
    renderState: {
      chrome: { appearanceSnapshot: { fontSize: 18, lineHeightMultiplier: 1.5 } },
      published: {},
    },
    shared: {
      pageGeometry: { sessionLayout: () => ({ viewportWidth: 400, viewportHeight: 800 }) },
      directoryJumpProof: { forProgress: () => undefined, acknowledge: () => {} },
      exitProgress: {
        intent: (
          _chapter: unknown,
          _anchor: unknown,
          _layout: unknown,
          _id: unknown,
          _gw: unknown,
          _valid: () => boolean,
          admitted: () => boolean,
        ) => {
          capturedAdmitted = admitted;
          return {};
        },
      },
      progressProducers: { commitVisible: async () => undefined },
    },
  };
  const unexpectedEntryWork = (): never => { assert.fail('progress dispatch must not configure entry or cancel launch'); };
  const controller = new ReaderChapterSessionController(sessionResources as never, {
    admitCached: unexpectedEntryWork,
    fontReady: unexpectedEntryWork,
    loadAppearance: unexpectedEntryWork,
    loadSettings: unexpectedEntryWork,
    onChapterReady: unexpectedEntryWork,
    restartEntry: unexpectedEntryWork,
  }, unexpectedEntryWork, {
    measureEntry: unexpectedEntryWork,
    admitExpandedWindow: unexpectedEntryWork,
    invalidateChapterTurn: unexpectedEntryWork,
    discardCatalogPreparations: unexpectedEntryWork,
    drainTurnPreparation: unexpectedEntryWork,
    resumePaging: unexpectedEntryWork,
    onCatalogUpdated: unexpectedEntryWork,
    onChapterWindowExpanded: unexpectedEntryWork,
    finishChapterTurn: unexpectedEntryWork,
    onBookmarkDirectoryChanged: unexpectedEntryWork,
    deferRequestedChapter: unexpectedEntryWork,
    deferChapterSelection: unexpectedEntryWork,
    cancelTurnPreparationRetry: unexpectedEntryWork,
    deferExit: unexpectedEntryWork,
    releaseTurnRecoveryInput: unexpectedEntryWork,
    cancelTracking: unexpectedEntryWork,
    retireBookmarkGesture: unexpectedEntryWork,
    rollbackUncommittedTurn: unexpectedEntryWork,
    retirePointer: unexpectedEntryWork,
    rebuildContinuous: unexpectedEntryWork,
    beginChapterPresentation: unexpectedEntryWork,
    chapterBodyReady: unexpectedEntryWork,
    finishChapterPresentation: unexpectedEntryWork,
    observePrefetch: unexpectedEntryWork,
    captureExitSpeech: unexpectedEntryWork,
  });
  (controller as unknown as { mountedState: boolean }).mountedState = true;
  const chapter: ReadingSessionChapter = {
    sourceId: 'src-1',
    bookId: 'book-1',
    chapterIndex: 1,
    chapterTitle: 'Ch 1',
    content: 'Body text',
    images: [],
    extractionVia: 'rule',
    contentVersion: 'v1',
    bodyVersion: 'b1',
    processingVersion: 'p1',
  };
  controller.commitCurrentProgress(chapter, 0);
  assert.ok(capturedAdmitted !== undefined);
  assert.equal(capturedAdmitted(), true);

  // Advancing chapterSelectionToken invalidates the captured admitted predicate.
  selectionToken = 11;
  assert.equal(capturedAdmitted(), false);
  selectionToken = 10;
  assert.equal(capturedAdmitted(), true);

  // Advancing lifecycleGeneration invalidates the captured admitted predicate.
  (controller as unknown as { lifecycleToken: number }).lifecycleToken += 1;
  assert.equal(capturedAdmitted(), false);
});

test('ReaderChapterSessionController preserves directory recovery retry callback and updates failureHint behaviorally', () => {
  let restarted = false;
  let retriedTarget = -1;
  const sessionResources = {
    route: {
      sourceId: () => 'src-1',
      bookId: () => 'book-1',
      chapterSelectionToken: () => 1,
      isReaderIdentityCurrent: () => true,
    },
    renderState: {
      session: { loadingChapterIndex: 10, phase: 'loading' },
      overlay: {
        failureCode: '',
        failureHint: '',
        readerRecoveryActionLabel: '重试',
        readerRecoveryView: { message: '', visible: false, canRetry: true, generation: 0 },
      },
      published: {},
    },
    shared: {
      pageGeometry: { sessionLayout: () => ({ viewportWidth: 400, viewportHeight: 800 }) },
    },
  };
  const unexpectedEntryWork = (): never => { assert.fail('unexpected call'); };
  const controller = new ReaderChapterSessionController(sessionResources as never, {
    admitCached: unexpectedEntryWork,
    fontReady: unexpectedEntryWork,
    loadAppearance: unexpectedEntryWork,
    loadSettings: unexpectedEntryWork,
    onChapterReady: unexpectedEntryWork,
    restartEntry: () => { restarted = true; },
  }, unexpectedEntryWork, {
    measureEntry: unexpectedEntryWork,
    admitExpandedWindow: unexpectedEntryWork,
    invalidateChapterTurn: unexpectedEntryWork,
    discardCatalogPreparations: unexpectedEntryWork,
    drainTurnPreparation: unexpectedEntryWork,
    resumePaging: unexpectedEntryWork,
    onCatalogUpdated: unexpectedEntryWork,
    onChapterWindowExpanded: unexpectedEntryWork,
    finishChapterTurn: unexpectedEntryWork,
    onBookmarkDirectoryChanged: unexpectedEntryWork,
    deferRequestedChapter: unexpectedEntryWork,
    deferChapterSelection: unexpectedEntryWork,
    cancelTurnPreparationRetry: unexpectedEntryWork,
    deferExit: unexpectedEntryWork,
    releaseTurnRecoveryInput: unexpectedEntryWork,
    cancelTracking: unexpectedEntryWork,
    retireBookmarkGesture: unexpectedEntryWork,
    rollbackUncommittedTurn: unexpectedEntryWork,
    retirePointer: unexpectedEntryWork,
    rebuildContinuous: unexpectedEntryWork,
    beginChapterPresentation: unexpectedEntryWork,
    chapterBodyReady: unexpectedEntryWork,
    finishChapterPresentation: unexpectedEntryWork,
    observePrefetch: unexpectedEntryWork,
    captureExitSpeech: unexpectedEntryWork,
  });
  (controller as unknown as { mountedState: boolean }).mountedState = true;

  controller.publishDirectoryFailure('err_toc', '目录拉取失败');
  assert.equal(sessionResources.renderState.overlay.failureHint, '目录拉取失败');
  assert.equal(sessionResources.renderState.overlay.readerRecoveryView.canRetry, true);

  controller.showDirectoryRecovery('网络恢复后重试第100章', '重试跳转', () => { retriedTarget = 100; });
  assert.equal(sessionResources.renderState.overlay.readerRecoveryActionLabel, '重试跳转');
  assert.equal(sessionResources.renderState.overlay.readerRecoveryView.canRetry, true);
  controller.retryLoad();
  assert.equal(retriedTarget, 100);
  assert.equal(restarted, false);

  retriedTarget = -1;
  controller.showDirectoryRecovery('stale', '重试跳转', () => { retriedTarget = 200; });
  (controller as unknown as { lifecycleToken: number }).lifecycleToken += 1;
  controller.retryLoad();
  assert.equal(retriedTarget, -1);

  controller.showDirectoryRecovery('无可重试动作', '关闭');
  assert.equal(sessionResources.renderState.overlay.readerRecoveryActionLabel, '关闭');
  assert.equal(sessionResources.renderState.overlay.readerRecoveryView.canRetry, false);

  const previousNotice = sessionResources.renderState.overlay.readerRecoveryView;
  controller.publishDirectoryFailure('err_toc_after_close', '目录重试恢复');
  assert.equal(sessionResources.renderState.overlay.failureHint, '目录重试恢复');
  assert.equal(sessionResources.renderState.overlay.readerRecoveryView, previousNotice,
    'failure metadata must not advertise a retry before its action has been installed');
  controller.showDirectoryRecovery('网络恢复后重试第300章', '重试', () => { retriedTarget = 300; });
  assert.equal(sessionResources.renderState.overlay.readerRecoveryActionLabel, '重试');
  assert.equal(sessionResources.renderState.overlay.readerRecoveryView.canRetry, true);
  assert.equal(sessionResources.renderState.overlay.readerRecoveryView.generation, previousNotice.generation + 1);
  controller.retryLoad();
  assert.equal(retriedTarget, 300);
});
