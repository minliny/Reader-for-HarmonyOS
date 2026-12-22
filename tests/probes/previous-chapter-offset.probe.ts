// Node pre-check only (executes real ReaderChapterSessionController.ets via stripTypeScriptTypes);
// native ArkUI rendering, scroll presentation, and touch remain UNVERIFIED.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_HILOG_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  suffixes: READING_COMMON_SUFFIXES,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@kit.ArkUI': `${STRICT_ARKUI_FRAME_CALLBACK_STUB}\n${STRICT_ARKUI_WINDOW_METRICS_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }) };',
    '@ohos.vibrator': 'export default { startVibration() {} };',
    'libreader_bookturn_napi.so': 'export default {};',
    '../../../ui/foundation/MotionSpec': 'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderMotionClock': 'export function readerMotionNowMs() { return 0; }',
    '../../../ui/foundation/ReaderMotionPolicy': 'export function readerMotionReducedFadeParam(fn) { fn?.(); return {}; }',
    '../../../ui/foundation/ReaderThemeRegistry': 'export function readerAppColor() { return "#000"; } export function readerThemeDefinition() { return { scheme: "day", paperStart: "#fff", ink: "#000" }; }',
    '../../../ui/foundation/ReaderKeyboardBack': 'export function readerControlKeyboardVisible() { return false; }',
    '../../../ui/foundation/ReaderTransitionSignals': 'export function readerBeginTransition() {} export function readerTransitionsEnabled() { return false; }',
    '../../../ui/foundation/ReaderFonts': 'export function readerRegisteredFontFamily(_f, family) { return family; }',
    '../../../ui/platform/ReaderNativeAlertWindow': 'export class ReaderNativeAlertWindow { static isPresented() { return false; } }',
    '../application/ReadingPlatformBridge': 'export function readerHardwareKeyboardShortcut() { return undefined; }',
  },
});
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { ReadingChapterWindow } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts');
const { createDefaultReaderSettingsSnapshot } =
  await import('../../entry/src/main/ets/common/reading/ReaderSettingsState.ts');
const { createReaderTtsState } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts');
const { readingChapterLayoutMap } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts');
const { lastVisibleReadingScalar, resolveReadingChapterOpeningAnchor } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingFirstPageOpening.ts');
const { ReaderDeferredChapterSelection } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderChapterSelectionOwner.ts');
const { resolveReaderControlCatalogSelection } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlSelectionRouting.ts');
hooks.deregister();

// Multi-screen previous chapter containing supplementary-plane characters (surrogate pairs) and trailing whitespace.
const PREV_CONTENT =
  `${'𠀀😀第一屏测试内容。'.repeat(120)}\n末句𠀀收尾😀   \n\t  `;

function makePrevChapter() {
  return {
    sourceId: 'local',
    bookId: 'b',
    chapterIndex: 0,
    chapterTitle: '第 1 章',
    content: PREV_CONTENT,
    contentVersion: 'v1',
    bodyVersion: 'b1',
    processingVersion: 'p1',
    images: [],
  };
}

function makeController(options: {
  pageTurnSettlementActive?: boolean;
}) {
  const prevChapter = makePrevChapter();
  const prevMap = readingChapterLayoutMap(prevChapter);
  const expectedEndOffset = lastVisibleReadingScalar(prevChapter.content, prevMap);
  const measured: Array<{ chapterIndex: number; scalar: number; progress: number }> = [];
  const deferredSelections: InstanceType<typeof ReaderDeferredChapterSelection>[] = [];
  const directoryOpens: InstanceType<typeof ReaderDeferredChapterSelection>[] = [];
  let savedOffset = -1;
  const window = new ReadingChapterWindow();
  window.configure('local', 'b', [0, 1]);
  window.setCurrent({
    sourceId: 'local',
    bookId: 'b',
    chapterIndex: 1,
    chapterTitle: '第 2 章',
    content: '当前章正文',
    contentVersion: 'v1',
    bodyVersion: 'b1',
    processingVersion: 'p1',
    images: [],
  });
  const renderState = {
    published: {
      currentPage: { startScalar: 0 },
      currentChapter: { sourceId: 'local', bookId: 'b', chapterIndex: 1, chapterTitle: '第 2 章' },
      continuousVisibleScalar: 0,
      activeChapterIndex: 1,
      suppressInitialUnverifiedPersist: false,
      catalogPending: false,
      ready: true,
    },
    chrome: {
      controlOpenRevision: 0,
      readerSettingsSnapshot: createDefaultReaderSettingsSnapshot(),
    },
    pageTurn: { pageTurnSettlementActive: options.pageTurnSettlementActive === true },
    session: {
      mounted: false,
      exitRequested: false,
      phase: 'idle',
      loadingChapterIndex: undefined,
      ttsState: createReaderTtsState(false),
    },
    overlay: {
      readerRecoveryRequested: false,
      failureCode: '',
      readerRecoveryActionLabel: '重试',
      readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
    },
    continuousActive: () => true,
    syncLifecycle() {},
  };
  let selectionToken = 1;
  const gateway = {
    attachLiveSession: () => {},
    captureEntryContentValidity: () => () => true,
    observeRemoteSession: () => () => {},
    supportsExactContentMetrics: () => false,
    loadChapter: async (_bookId: string, chapterIndex: number) => {
      assert.equal(chapterIndex, 0);
      return prevChapter;
    },
  };
  const controller = new ReaderChapterSessionController(
    {
      localSourceId: 'local',
      renderState,
      route: {
        sourceId: () => 'local',
        bookId: () => 'b',
        bookKind: () => 'text',
        chapterSelectionToken: () => selectionToken,
        advanceChapterSelectionToken: () => ++selectionToken,
        isReaderIdentityCurrent: () => true,
        positionContextForScope: () => undefined,
        confirmChapterPay: undefined,
        onSessionFailure(error: unknown) { console.error('PROBE_SESSION_FAILURE:', error); },
        onReadingFailure(_s: string, _b: string, err: unknown) { console.error('PROBE_READING_FAILURE:', err, renderState.overlay.failureCode); },
        registerExit: () => () => {},
        appForeground: () => true,
        matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'b',
      },
      shared: {
        chapterWindow: window,
        replaceRuntime: { currentLibraryActivationChecker: () => () => true },
        exitProgress: { resetExitDelivery() {} },
        directoryOps: {
          selection: { ticket: undefined, recover() {}, reset() {} },
          selectAnchor: (
            chapterIndex: number,
            chapterOffset: number | undefined,
            requireStart: boolean,
            stopTts: boolean = true,
            requestedProgress?: number,
            controlOwnerRevision: number = -2,
            closeControlOnCommit: boolean = true,
            refreshContent: boolean = false,
            positionContext?: unknown,
            ttsOwner?: unknown,
          ) => {
            directoryOpens.push(new ReaderDeferredChapterSelection(
              chapterIndex,
              chapterOffset,
              requireStart,
              stopTts,
              requestedProgress,
              controlOwnerRevision,
              closeControlOnCommit,
              refreshContent,
              positionContext as never,
              ttsOwner as never,
            ));
          },
        },
        directoryJumpProof: { admit: (chapter: unknown) => chapter },
        pageGeometry: { sessionPaginationLayoutSignature: () => 'sig' },
        autoPage: { stop() {}, snapshot: () => ({ status: 'stopped', generation: 0 }) },
      },
    } as never,
    {
      admitCached: () => false,
      fontReady: () => true,
      loadAppearance: async () => {},
      loadSettings: async () => {},
      onChapterReady: () => {},
      restartEntry: () => {},
    },
    () => {},
    {
      retireNavigationPlayback() {},
      invalidateChapterTurn() {},
      sampleContinuousAnchor() {},
      beginChapterPresentation() {},
      chapterBodyReady() {},
      finishChapterPresentation() {},
      indexVisibleChapterImages() {},
      deferChapterSelection: (sel: unknown) => { deferredSelections.push(sel); },
      measureEntry: (chapter: { chapterIndex: number }, scalar: number, progress: number) => {
        measured.push({ chapterIndex: chapter.chapterIndex, scalar, progress });
        savedOffset = scalar;
      },
    } as never,
  );
  controller.beginMountSession();
  (controller as unknown as {
    installGateway: (g: unknown, id: { sourceId: string; bookId: string }, lc: number) => void;
    lifecycleToken: number;
  }).installGateway(gateway, { sourceId: 'local', bookId: 'b' }, (controller as unknown as { lifecycleToken: number }).lifecycleToken);
  return {
    controller,
    renderState,
    prevChapter,
    prevMap,
    expectedEndOffset,
    measured,
    deferredSelections,
    directoryOpens,
    getSavedOffset: () => savedOffset,
    getSelectionToken: () => selectionToken,
  };
}

test('[GREEN-CONTROL] resolveReadingChapterOpeningAnchor returns chapter start for explicit offset 0', () => {
  const chapter = makePrevChapter();
  const map = readingChapterLayoutMap(chapter);
  const anchor = resolveReadingChapterOpeningAnchor(chapter, map, undefined, 0, 1);
  assert.deepEqual(anchor, { offset: 0, progress: 0 });
  const endAnchor = resolveReadingChapterOpeningAnchor(chapter, map, undefined, undefined, 1);
  assert.equal(endAnchor.offset, lastVisibleReadingScalar(chapter.content, map));
  assert.ok(endAnchor.offset > 0);
});

test('[GREEN-CONTROL] explicit openChapterByIndex(0, 0, "toc") opens previous chapter at start (0)', async () => {
  const s = makeController({});
  s.controller.openChapterByIndex(0, 0, 'toc');
  await sleep(30);
  assert.equal(s.measured.at(-1)?.chapterIndex, 0);
  assert.equal(s.measured.at(-1)?.scalar, 0);
});

test('[RED-PROBE][NEW-A1-15] real previousChapter() immediate selection lands at last visible scalar (supplementary plane + trailing ws), not 0', async () => {
  const s = makeController({ pageTurnSettlementActive: false });
  assert.ok(s.expectedEndOffset > 0, 'multi-screen chapter end scalar must be > 0');
  s.controller.previousChapter();
  await sleep(30);
  const last = s.measured.at(-1);
  assert.equal(last?.chapterIndex, 0, 'previousChapter must open chapter 0');
  assert.equal(
    last?.scalar,
    s.expectedEndOffset,
    `previousChapter() collapsed undefined offset to 0 instead of lastVisibleReadingScalar=${s.expectedEndOffset} (actual=${last?.scalar})`,
  );
  // Exit readback matches presented end-of-chapter scalar offset.
  assert.equal(s.getSavedOffset(), s.expectedEndOffset);
});

test('[GREEN-CONTROL] real previousChapter() during page-turn settlement is rescued by L353 on openDirectorySelection path', async () => {
  const s = makeController({ pageTurnSettlementActive: true });
  s.controller.previousChapter();
  assert.equal(s.deferredSelections.length, 1, 'settling turn must defer previousChapter selection');
  const deferred = s.deferredSelections[0] as {
    chapterIndex: number;
    chapterOffset: number;
    requireChapterStart: boolean;
    requestedProgress?: number;
  };
  assert.equal(deferred.chapterIndex, 0);
  assert.equal(deferred.chapterOffset, undefined, 'openChapterByIndex preserves undefined offset on deferral (NEW-A1-15)');
  assert.equal(deferred.requestedProgress, 1);

  // Settlement finishes: replay via applyDeferredChapterSelection -> real selectAnchor -> openDirectorySelection.
  s.renderState.pageTurn.pageTurnSettlementActive = false;
  s.controller.applyDeferredChapterSelection(deferred as never);
  assert.equal(s.directoryOpens.length, 1);
  const replayed = s.directoryOpens[0];
  assert.equal(replayed.chapterOffset, undefined, 'applyDeferredChapterSelection must preserve undefined offset');
  assert.equal(replayed.requestedProgress, 1);

  // Replay through real openDirectorySelection -> loadAndPresentChapter using the real ReaderDeferredChapterSelection.
  s.controller.openDirectorySelection(replayed, 1, s.getSelectionToken());
  await sleep(30);
  const last = s.measured.at(-1);
  assert.equal(last?.chapterIndex, 0);
  assert.equal(
    last?.scalar,
    s.expectedEndOffset,
    `replayed deferred previousChapter() requestedProgress=1 must land at ${s.expectedEndOffset} (actual=${last?.scalar})`,
  );
});

test('[GREEN-CONTROL] approximate catalog seek preserves undefined offset through selectAnchor -> openDirectorySelection -> resolveReadingChapterOpeningAnchor', async () => {
  const s = makeController({ pageTurnSettlementActive: false });
  const toc = [{ index: 0, title: '第 1 章', downloadState: 'unknown' as const }];
  const resolved = resolveReaderControlCatalogSelection(
    { kind: 'approximate', position: 0, chapterProgress: 0.5 },
    toc,
  );
  assert.ok(resolved !== undefined);
  assert.equal(resolved.chapterIndex, 0);
  assert.equal(resolved.chapterOffset, undefined);
  assert.equal(resolved.requestedProgress, 0.5);

  const directAnchor = resolveReadingChapterOpeningAnchor(
    s.prevChapter,
    s.prevMap,
    undefined,
    resolved.chapterOffset,
    resolved.requestedProgress,
  );
  assert.ok(directAnchor.offset > 0 && directAnchor.offset < s.expectedEndOffset,
    `expected mid-chapter scalar offset, got ${directAnchor.offset}`);

  const selectAnchor = (s.controller as unknown as {
    ctx: { shared: { directoryOps: { selectAnchor: (
      chapterIndex: number,
      chapterOffset: number | undefined,
      requireStart: boolean,
      stopTts?: boolean,
      requestedProgress?: number,
      controlOwnerRevision?: number,
      closeControlOnCommit?: boolean,
    ) => void } } };
  }).ctx.shared.directoryOps.selectAnchor;
  selectAnchor(
    resolved.chapterIndex,
    resolved.chapterOffset,
    resolved.requireChapterStart,
    true,
    resolved.requestedProgress,
    -2,
    resolved.closeControlOnCommit,
  );
  assert.equal(s.directoryOpens.length, 1);
  const request = s.directoryOpens[0];
  assert.equal(request.chapterOffset, undefined);
  assert.equal(request.requestedProgress, 0.5);

  s.controller.openDirectorySelection(request, 1, s.getSelectionToken());
  await sleep(30);
  const last = s.measured.at(-1);
  assert.equal(last?.chapterIndex, 0);
  assert.equal(last?.scalar, directAnchor.offset);
  assert.ok((last?.scalar ?? 0) > 0);
});
