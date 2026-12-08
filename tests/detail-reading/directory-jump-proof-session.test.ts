import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ReaderDirectoryJumpProof } from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryJumpProof.ts';
import type { ReadingSessionChapter } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';
import type { LocalReadingAnchor, LocalReadingProgress } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const etsLoader = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.ets')) {
      const code = stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'strip' });
      return { format: 'module', shortCircuit: true, source: code };
    }
    return nextLoad(url, context);
  },
});
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '../../../app/ReaderWindowCoordinator': 'export class ReaderWindowCoordinator { static metrics() { return { width: 400, height: 800 }; } }',
    '../application/ReaderReadingImageResources': 'export class ReaderReadingImageResources { indexChapter() {} close() {} } export function sameReadingImageChapter() { return false; }',
    '../application/ReadingPageTurnCoordinator': 'export class ReadingPageTurnCoordinator {}',
    './ReaderPageTurnStage': 'export class ReaderPageTurnRenderPage {}',
    './ReaderPageTurnSurface': 'export {}',
    './ReaderNativeParagraph': 'export class ReaderNativeParagraphResources { retain() {} close() {} }',
    './ReaderPhysicalPaginationOwner': 'export class ReaderPhysicalPaginationOwner { reset() {} }',
    './ReaderReadingMeasurementNative': 'export class ReaderReadingMeasurementNative {}',
    './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback {}',
    '@kit.ArkUI': 'export class FrameCallback {}',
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
etsLoader.deregister();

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
  const ctx = {
    route: {
      bookId: () => 'book-1',
      sourceId: () => 'src-1',
      chapterSelectionToken: () => 77,
      isReaderIdentityCurrent: () => true,
    },
    renderState: {
      published: { mounted: true, lifecycleGeneration: 3, continuousRenderContent: false },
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
        completeAfterCommit: () => {},
        notifyReadingReady: () => {},
      },
      pageGeometry: {
        sessionLayout: () => ({ viewportWidth: 400, viewportHeight: 800 }),
        sessionPaginationLayoutSignature: () => 'sig-1',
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
    controllers: {
      chapterSession: {
        progressGateway: () => ({
          hasPendingSourceSwitch: () => false,
          async persistPresentedProgress(_b: string, _t: string, anchor: LocalReadingAnchor) {
            persistedAnchors.push(anchor);
            return stored;
          },
          async persistCanonicalProgress(_b: string, _t: string, anchor: LocalReadingAnchor) {
            persistedAnchors.push(anchor);
            return stored;
          },
        }),
        recordCommittedProgress: () => {},
        shouldSuppressInitialProgressPersist: () => false,
        markReadingReady: () => {},
        onMeasurementFailed: (err: Error) => { throw err; },
      },
      pageChromeAndContinuous: {
        observeRetainedChapterCommit: () => {},
        finishRetainedChapterPresentation: () => {},
        updatePageChrome: () => {},
      },
      playbackAndControl: {
        syncAfterPagePublished: () => {},
      },
      pageTurn: {
        usesNoAnimationPageTurnRuntime: () => false,
        schedulePreparation: () => {},
        drain: () => {},
        scheduleBookTurnTextures: () => {},
      },
    },
  };

  const pagination = new ReaderPaginationController(ctx as never);
  const page = { startScalar: 0, endScalar: 10, fragments: [] };
  pagination.publishPageRenderState(page as never, admittedChapter, 77);
  await pagination.completeFirstPage(page as never, pagination.measurementGeneration(), 77, 3);

  assert.equal(persistedAnchors.length, 1);
  assert.equal(persistedAnchors[0].directoryTargetProof, proof);
  assert.equal(jumpProof.forProgress(admittedChapter, 77), undefined);
});

test('H-4169-2: ReaderChapterSessionController.commitCurrentProgress guards admitted predicate with captured lifecycleGeneration and chapterSelectionToken', () => {
  let selectionToken = 10;
  let capturedAdmitted: (() => boolean) | undefined;
  const sessionCtx = {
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
    controllers: {},
  };
  const controller = new ReaderChapterSessionController(sessionCtx as never);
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
