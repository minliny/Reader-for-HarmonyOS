import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

interface NativeCallLog {
  startProgrammatic: Array<{ generation: number; direction: number; profile: number }>;
  startAutomaticTimeline: Array<{ generation: number; token: number }>;
  settle: Array<{ generation: number; commit: boolean }>;
  endGesture: Array<{ generation: number; commit: boolean }>;
  commitSlots: Array<{ generation: number; direction: number }>;
  releaseTerminalFrame: number[];
  clearSurface: number[];
  releaseHost: Array<{ componentId: string; suspend: boolean }>;
}

function createNativeBridgeMock() {
  let callback: ((event: number, generation: number, detail: number) => void) | undefined;
  let ready = true;
  let canStartResult = true;
  let startProgrammaticResult = true;
  let settleResult = true;
  let endGestureResult = true;
  let commitSlotsResult = true;
  let retainedTerminalGen = 0;
  let committedSlotsGen = 0;
  let completedTerminalGen = 0;

  const calls: NativeCallLog = {
    startProgrammatic: [],
    startAutomaticTimeline: [],
    settle: [],
    endGesture: [],
    commitSlots: [],
    releaseTerminalFrame: [],
    clearSurface: [],
    releaseHost: [],
  };

  const api = {
    setEventCallback(_id: string, cb: (event: number, generation: number, detail: number) => void) {
      callback = cb;
      return true;
    },
    releaseHost(componentId: string, suspend: boolean) {
      calls.releaseHost.push({ componentId, suspend });
    },
    setDynamicHighlights() { return true; },
    configure() { return true; },
    isReady() { return ready; },
    readyMask() { return ready ? 7 : 0; },
    canStart() { return canStartResult; },
    async uploadTexture() { return true; },
    updateInput() { return true; },
    endGesture(_id: string, generation: number, _dir: number, _vp: boolean, _w: number, _h: number,
      _sx: number, _sy: number, _px: number, _py: number, _t: number, commit: boolean) {
      calls.endGesture.push({ generation, commit });
      return endGestureResult;
    },
    regrab(_id: string, generation: number) {
      return { generation, edgeX: 120, edgeY: 200, theta: 0.1 };
    },
    settle(_id: string, generation: number, commit: boolean) {
      calls.settle.push({ generation, commit });
      return settleResult;
    },
    startProgrammatic(_id: string, generation: number, direction: number, profile: number) {
      calls.startProgrammatic.push({ generation, direction, profile });
      return startProgrammaticResult;
    },
    startAutomaticTimeline(_id: string, generation: number, token: number) {
      calls.startAutomaticTimeline.push({ generation, token });
      return true;
    },
    commitSlots(_id: string, generation: number, direction: number) {
      calls.commitSlots.push({ generation, direction });
      return commitSlotsResult;
    },
    retainTerminalFrame() { return true; },
    releaseTerminalFrame(_id: string, generation: number) {
      calls.releaseTerminalFrame.push(generation);
      if (retainedTerminalGen === generation) retainedTerminalGen = 0;
      return true;
    },
    clearSurface(_id: string, generation: number) {
      calls.clearSurface.push(generation);
      completedTerminalGen = generation;
      return true;
    },
    committedSlotsGeneration() { return committedSlotsGen; },
    completedTerminalGeneration() { return completedTerminalGen; },
    retainedTerminalGeneration() { return retainedTerminalGen; },
  };

  return {
    api,
    calls,
    emit(event: number, generation: number, detail: number = 0) {
      callback?.(event, generation, detail);
    },
    setReady(v: boolean) { ready = v; },
    setCanStart(v: boolean) { canStartResult = v; },
    setStartProgrammaticResult(v: boolean) { startProgrammaticResult = v; },
    setSettleResult(v: boolean) { settleResult = v; },
    setEndGestureResult(v: boolean) { endGestureResult = v; },
    setCommitSlotsResult(v: boolean) { commitSlotsResult = v; },
    setRetainedTerminalGeneration(v: number) { retainedTerminalGen = v; },
    setCommittedSlotsGeneration(v: number) { committedSlotsGen = v; },
    setCompletedTerminalGeneration(v: number) { completedTerminalGen = v; },
  };
}

const NATIVE_GLOBAL_KEY = '__readerPageTurnRecoveryNativeMock';

function createRecoveryHooks() {
  return registerStrictHarmonyHooks({
    loadEts: true,
    stripEtsDecorators: true,
    load(url) {
      const parsed = new URL(url);
      if (parsed.protocol === 'file:' && parsed.pathname.endsWith('BookTurnNativeBridge.ets')) {
        parsed.search = '';
        parsed.hash = '';
        let source = readFileSync(fileURLToPath(parsed), 'utf8');
        const builderMarker = '@' + 'Builder';
        source = source.replace(new RegExp(`${builderMarker}\\s*\\r?\\n\\s*function\\s+BookTurnTextureBuilder[\\s\\S]*$`, 'm'),
          'function BookTurnTextureBuilder(_input: BookTurnTextureBuildInput) {}\n');
        return {
          format: 'module',
          source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
          shortCircuit: true,
        };
      }
      return undefined;
    },
    specifiers: {
      ...READING_COMMON_SPECIFIERS,
      '@ohos.url': STRICT_OHOS_URL_STUB,
      '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
      '@ohos.file.fs': createStrictHarmonyFsStub(),
      '@kit.ArkUI': 'export class FrameCallback {} export class ComponentContent { update() {} dispose() {} }',
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@ohos.animator': 'export class AnimatorResult {}',
      '@ohos.curves': 'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
      '@ohos.vibrator': 'export default { startVibration() {} };',
      '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 0 }, getUptime() { return Date.now(); } };',
      'libreader_bookturn_napi.so':
        `const target = () => globalThis[${JSON.stringify(NATIVE_GLOBAL_KEY)}];` +
        'export default new Proxy({}, { get(_t, prop) { return (...args) => target()[prop](...args); } });',
      '../../../app/ReaderWindowCoordinator':
        'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3 }; } }',
      '../../../app/ReaderMemoryTrim':
        'export function observeReaderMemoryTrim() { return () => {}; }',
      '../../../ui/foundation/ReaderMotionPolicy':
        'export function readerMotionReducedFadeParam() { return {}; } export function readerMotionAnimateParam() { return {}; }',
      '../../../ui/foundation/MotionSpec':
        'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
      './ReaderAppearanceRenderStyle':
        'export function readerAppearanceSnapshotFontFamily() { return ""; } export function readerAppearanceChromeTone() { return "day"; }',
      './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
      './ReaderPageTurnStage': 'export class ReaderPageTurnRenderPage {}',
      './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } onFrame(t) { this.cb(t); } }',
      './ReadingSurface': 'export function ReadingSurface() {}',
      './BookTurnTextureCapture':
        'export const BOOK_TURN_TEXTURE_CURRENT = 0; export const BOOK_TURN_TEXTURE_NEXT = 1; export const BOOK_TURN_TEXTURE_PREVIOUS = 2; ' +
        'export class BookTurnTextureCapture { schedule() {} invalidate() {} replaceSurface() {} async refresh() {} disposeAfterRefresh(fn) { fn?.(); } isCurrent() { return false; } } ' +
        'export function bookTurnTextureSnapshotScale() { return 1; } ' +
        'export async function captureDecodedBookTurnBitmap() { return undefined; }',
    },
    suffixes: {
      ...READING_COMMON_SUFFIXES,
      '/ReaderRuntimeOwner':
        'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
    },
  });
}

async function createControllerFixture(options: {
  pageTransition?: 'simulation' | 'slide' | 'cover';
  observationTimeoutMs?: number;
} = {}) {
  const nativeMock = createNativeBridgeMock();
  (globalThis as Record<string, unknown>)[NATIVE_GLOBAL_KEY] = nativeMock.api;

  const { ReadingRenderState } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
  const { ReaderPageTurnController } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
  const { PreparedReaderPageTurn, ReaderMaterializedChapterContext } =
    await import('../../entry/src/main/ets/features/reading/presentation/ReaderPagePresentationModels.ets');
  const { createDefaultReaderSettingsSnapshot } =
    await import('../../entry/src/main/ets/common/reading/ReaderSettingsState.ts');
  const { ReadingExitProgressCoordinator } =
    await import('../../entry/src/main/ets/features/reading/application/ReadingProgressCoordinator.ts');
  const { readingChapterLayoutMap } =
    await import('../../entry/src/main/ets/features/reading/application/ReadingSurfaceLayoutMap.ts');
  const {
    BOOK_TURN_EVENT_FRAME_PRESENTED,
    BOOK_TURN_EVENT_ROLLBACK_COMPLETE,
    BOOK_TURN_EVENT_RENDER_FAILURE,
    BOOK_TURN_EVENT_SLOTS_COMMITTED,
    BOOK_TURN_EVENT_TERMINAL_RELEASED,
    BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT,
  } = await import('../../entry/src/main/ets/features/reading/ui/BookTurnNativeBridge.ets');

  const renderState = new ReadingRenderState();
  renderState.published.mounted = true;
  renderState.published.exiting = false;
  renderState.published.ready = true;
  renderState.published.lifecycleGeneration = 1;
  renderState.published.preparationGeneration = 1;
  renderState.published.publishedSelectionToken = 1;
  renderState.published.materializedSelectionToken = 1;
  renderState.published.renderedChapterIndex = 0;
  renderState.published.renderedPageStartScalar = 0;
  renderState.session.mounted = true;
  renderState.session.exitRequested = false;

  const chapter0 = {
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    sourceId: 'local',
    bookId: 'book-1',
    bodyVersion: 'v1',
    processingVersion: 'p1',
    contentVersion: 'v1',
    content: 'a'.repeat(500),
    paragraphs: [],
  };
  const layoutMap0 = readingChapterLayoutMap(chapter0 as never);
  renderState.published.currentChapter = chapter0 as never;
  renderState.published.currentPage = { startScalar: 0, endScalar: 100, fragments: [] } as never;
  renderState.published.currentLayoutMap = layoutMap0;
  renderState.published.chapterKeys.set(0, {
    sourceId: 'local',
    bookId: 'book-1',
    chapterIndex: 0,
    layoutSignature: 'sig',
    contentVersion: 'v1',
  });

  renderState.chrome.readerSettingsSnapshot = {
    ...createDefaultReaderSettingsSnapshot(),
    navigationMode: 'paged',
    pageTransition: options.pageTransition ?? 'simulation',
  };

  let foreground = true;
  let canPersistPresented = false;
  let writeResolver: ((stored: unknown) => void) | undefined;
  let writeRejecter: ((err: Error) => void) | undefined;
  const frameCallbacks: Array<() => void> = [];

  const autoState = {
    generation: 1,
    status: 'running' as 'running' | 'paused' | 'stopped',
    awaitingPageCommit: true,
  };
  const autoEvents: string[] = [];
  const effectCalls = {
    handoffPendingProgress: 0,
    onProgressConfirmed: 0,
    publishDestination: 0,
    requestExit: 0,
    prepareNeighbour: 0,
    openControl: 0,
    scheduleSpeechFollow: 0,
  };

  const exitProgress = new ReadingExitProgressCoordinator();
  exitProgress.admitCommitted(
    { sourceId: 'local', bookId: 'book-1' },
    {
      chapterIndex: 0,
      chapterOffset: 0,
      chapterProgress: 0,
      bodyVersion: 'v1',
      processingVersion: 'p1',
      updatedAt: 100,
      locationRevision: 'rev-0',
    },
    () => undefined,
    () => undefined,
  );

  const route = {
    sourceId: () => 'local',
    bookId: () => 'book-1',
    bookKind: () => undefined,
    appForeground: () => foreground,
    windowChromeActive: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    externalInputCurrent: () => true,
    chapterSelectionToken: () => 1,
    reduceMotion: () => false,
    matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'book-1',
    uiContext: () => ({
      postFrameCallback(cb: { onFrame?: (t: number) => void }) {
        frameCallbacks.push(() => cb.onFrame?.(0));
      },
      animateTo(_param: unknown, fn: () => void) {
        fn();
      },
      px2vp: (v: number) => v,
      vp2px: (v: number) => v * 3,
    }),
  };

  const pageGeometry = {
    sessionViewportWidth: () => 360,
    sessionViewportHeight: () => 800,
    sessionLayout: () => ({ viewportWidth: 360, viewportHeight: 800 }),
    sessionPaginationLayoutSignature: () => 'sig',
    chapterKey: (_rs: unknown, _rt: unknown, _m: unknown, chapterIndex: number, contentVersion: string) => ({
      sourceId: 'local',
      bookId: 'book-1',
      chapterIndex,
      layoutSignature: 'sig',
      contentVersion,
    }),
    existingChapterKey: (_rs: unknown, _rt: unknown, _m: unknown, chapterIndex: number) => ({
      sourceId: 'local',
      bookId: 'book-1',
      chapterIndex,
      layoutSignature: 'sig',
      contentVersion: 'v1',
    }),
  };

  const shared = {
    transientFeedback: { show: () => undefined },
    exitProgress,
    progressProducers: { continuousInFlight: false },
    pageGeometry,
    chapterWindow: { adjacentChapterIndex: () => undefined, get: () => undefined },
    directoryJumpProof: { forProgress: () => undefined, acknowledge: () => undefined },
    directoryOps: { notifyReadingReady: () => undefined },
    autoPage: {
      snapshot: () => ({ ...autoState }),
      pageCommitted: () => {
        autoEvents.push('pageCommitted');
        autoState.awaitingPageCommit = false;
      },
      resumePendingTurn: () => {
        autoEvents.push('resumePendingTurn');
      },
      retryTurn: (gen: number) => {
        autoEvents.push(`retryTurn:${gen}`);
        if (gen === autoState.generation && autoState.awaitingPageCommit && autoState.status !== 'stopped') {
          autoState.awaitingPageCommit = false;
          autoState.generation += 1;
        }
      },
      armPageTimer: (reset: boolean) => {
        autoEvents.push(`armPageTimer:${reset}`);
      },
    },
  };

  let controller: InstanceType<typeof ReaderPageTurnController>;
  controller = new ReaderPageTurnController(
    {
      localSourceId: 'local',
      bookTurnComponentId: 'book-turn-1',
      route,
      renderState,
      shared,
    } as never,
    () => undefined,
    () => undefined,
    () => undefined,
    {
      session: () => ({
        canPersistPresentedProgress: () => canPersistPresented,
        hasPendingSourceSwitch: () => false,
        runProgressCommitSerial: (op: () => Promise<void>) => op(),
        loadProgress: async () => ({} as never),
        persistPresentedProgress: () =>
          new Promise((resolve, reject) => {
            writeResolver = resolve;
            writeRejecter = reject;
          }),
      } as never),
      handoffPendingProgress: () => { effectCalls.handoffPendingProgress += 1; },
      onProgressConfirmed: () => { effectCalls.onProgressConfirmed += 1; },
      onChapterCommitted: () => undefined,
      requestCatalog: () => undefined,
      openNextChapter: () => undefined,
      retireChapterPlayback: () => undefined,
      requestExit: () => {
        effectCalls.requestExit += 1;
        renderState.published.exiting = true;
      },
      applyRequestedChapter: () => undefined,
      applyDeferredChapterSelection: () => undefined,
      renderPage: () => ({
        chapterTitle: 'Chapter 1',
        showChapterTitle: true,
        fragments: [],
        renderRevision: renderState.pageTurn.pageTurnRenderRevision,
        textureIdentity: 'tex-0',
      } as never),
      scheduleSpeechFollow: () => { effectCalls.scheduleSpeechFollow += 1; },
      invalidateSpeechFollow: () => undefined,
      onPageTurnCommitted: () => undefined,
      openControl: () => { effectCalls.openControl += 1; },
      stepContinuous: () => ({ kind: 'ignored' } as never),
      discardAdjacentMeasurement: () => undefined,
      publishDestination: (prepared: unknown) => {
        effectCalls.publishDestination += 1;
        const p = prepared as { page: { startScalar: number }; key: { chapterIndex: number } };
        renderState.published.currentPage = p.page as never;
        renderState.published.renderedChapterIndex = p.key.chapterIndex;
        renderState.published.renderedPageStartScalar = p.page.startScalar;
      },
      prepareNeighbour: () => { effectCalls.prepareNeighbour += 1; },
      measurePreviousChapter: () => undefined,
      measurePageAt: () => undefined,
      observeChapterTransition: () => undefined,
      flushDeferredImages: () => undefined,
      resumeDeferredMeasurement: () => undefined,
      reprojectChapter: () => undefined,
    },
  );

  controller.mount();

  function makePrepared(startScalar: number = 100) {
    const context = new ReaderMaterializedChapterContext(chapter0 as never, layoutMap0, 'v1', [], undefined, 0, 0, 0);
    return new PreparedReaderPageTurn(
      'next',
      { startScalar, endScalar: startScalar + 100, fragments: [] } as never,
      context,
      { sourceId: 'local', bookId: 'book-1', chapterIndex: 0, layoutSignature: 'sig', contentVersion: 'v1' },
      0,
      0,
      1,
    );
  }

  function flushFrames() {
    while (frameCallbacks.length > 0) {
      const cb = frameCallbacks.shift()!;
      cb();
    }
  }

  async function resolveWrite(startScalar: number = 100) {
    assert.ok(writeResolver, 'Expected pending persistence write');
    const resolve = writeResolver!;
    writeResolver = undefined;
    writeRejecter = undefined;
    resolve({
      bookId: 'book-1',
      chapterIndex: 0,
      chapterOffset: startScalar,
      chapterProgress: startScalar / 500,
      updatedAt: 200,
      locationRevision: `rev-${startScalar}`,
    });
    for (let i = 0; i < 8; i++) await Promise.resolve();
  }

  async function rejectWrite(err: Error) {
    assert.ok(writeRejecter, 'Expected pending persistence write');
    const reject = writeRejecter!;
    writeResolver = undefined;
    writeRejecter = undefined;
    reject(err);
    for (let i = 0; i < 8; i++) await Promise.resolve();
  }

  return {
    controller,
    renderState,
    nativeMock,
    exitProgress,
    autoState,
    autoEvents,
    effectCalls,
    frameCallbacks,
    makePrepared,
    flushFrames,
    resolveWrite,
    rejectWrite,
    setForeground(v: boolean) { foreground = v; },
    setCanPersistPresented(v: boolean) { canPersistPresented = v; },
    events: {
      BOOK_TURN_EVENT_FRAME_PRESENTED,
      BOOK_TURN_EVENT_ROLLBACK_COMPLETE,
      BOOK_TURN_EVENT_RENDER_FAILURE,
      BOOK_TURN_EVENT_SLOTS_COMMITTED,
      BOOK_TURN_EVENT_TERMINAL_RELEASED,
      BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT,
    },
    coordinator(): { generation: number; hasRapidWork: () => boolean; pendingDelta: number; inFlightDirection: string | undefined; request: Function; requestControl: Function } {
      return (controller as unknown as { coordinator: never }).coordinator;
    },
    settlementObj(): { prepared: unknown; commitStarted: boolean; commitFinished: boolean; commitSucceeded: boolean } {
      return (controller as unknown as { settlement: never }).settlement;
    },
    originReceipt(): unknown {
      return (controller as unknown as { originReceipt: unknown }).originReceipt;
    },
  };
}

test('Bug 1: releaseRecoveryInput releases settlement ownership, unblocks beginControlOpen/beginExit, and fences late writes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hooks = createRecoveryHooks();
  try {
    const fx = await createControllerFixture({ pageTransition: 'simulation' });
    const prepared = fx.makePrepared(100);
    fx.controller.acquirePointer(1);
    assert.equal(fx.controller.start('next', prepared).kind, 'started');
    const gen = fx.coordinator().generation;

    // Native reports FRAME_PRESENTED and commitEndpoint; persistence starts and stays in flight.
    fx.controller.onNativeEvent({ event: fx.events.BOOK_TURN_EVENT_FRAME_PRESENTED, generation: gen, detail: 1 });
    assert.equal(fx.renderState.pageTurn.bookTurnSurfaceOpacity, 1);
    fx.controller.onNativeEvent({ event: fx.events.BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT, generation: gen, detail: 0 });
    await Promise.resolve();
    assert.equal(fx.settlementObj().commitStarted, true);
    assert.equal(fx.settlementObj().commitFinished, false);
    assert.equal(fx.renderState.pageTurn.pageTurnSettlementActive, true);

    // Control open during mid-commit triggers unknown handoff + releaseRecoveryInput().
    const inputRevBefore = fx.renderState.pageTurn.pageTurnInputRevision;
    assert.equal(fx.controller.beginControlOpen(), true);
    assert.equal(fx.effectCalls.handoffPendingProgress, 1);
    assert.equal(fx.coordinator().generation, gen + 1);
    assert.equal(fx.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(fx.settlementObj().prepared, undefined);
    assert.equal(fx.controller.bridge.phase, 'idle');
    assert.equal(fx.renderState.pageTurn.bookTurnSurfaceOpacity, 0);
    assert.equal(fx.renderState.pageTurn.pageTurnInputOwned, false);
    assert.equal(fx.renderState.pageTurn.pageTurnInputRevision, inputRevBefore + 1);
    assert.equal(fx.controller.inputPhase(), 'idle');
    // Displayed page was neither promoted nor rolled back.
    assert.equal(fx.effectCalls.publishDestination, 0);
    assert.equal(fx.renderState.published.renderedPageStartScalar, 0);

    // Late write resolves after handoff -> rejected by settlementCurrent() (no promotion, no confirmation).
    await fx.resolveWrite(100);
    assert.equal(fx.effectCalls.onProgressConfirmed, 0);
    assert.equal(fx.effectCalls.publishDestination, 0);

    // Also verify beginExit() unblocks immediately via releaseRecoveryInput().
    const prepared2 = fx.makePrepared(100);
    assert.equal(fx.controller.start('next', prepared2).kind, 'started');
    const gen2 = fx.coordinator().generation;
    fx.controller.onNativeEvent({ event: fx.events.BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT, generation: gen2, detail: 0 });
    let exitMarked = false;
    fx.exitProgress.beginExit({
      isActive: () => !fx.renderState.published.exiting,
      isMounted: () => fx.renderState.published.mounted,
      cancelRapidInput: () => {
        fx.controller.cancelRapid();
        fx.controller.cancelPreparationRetry();
      },
      unknownTurnWrite: () => fx.exitProgress.writeActive,
      handoffTurnWrite: () => fx.effectCalls.handoffPendingProgress += 1,
      deferExit: (p) => fx.controller.deferExit(p),
      releaseTurnRecoveryInput: () => fx.controller.releaseRecoveryInput(),
      inputPhase: () => fx.controller.inputPhase(),
      cancelTracking: () => false,
      rollbackUncommittedTurn: () => fx.controller.rollbackUncommittedBookTurnSettlement(),
      markRequested: () => { exitMarked = true; fx.renderState.published.exiting = true; },
      observePrefetch: () => undefined,
      retireInputEffects: () => undefined,
      handoffDuration: () => undefined,
      speech: () => undefined,
      handoffProgress: () => undefined,
      retainEntry: () => undefined,
      reportFailure: () => undefined,
      exit: () => undefined,
    });
    assert.equal(exitMarked, true);
    assert.equal(fx.controller.inputPhase(), 'idle');
  } finally {
    t.mock.timers.reset();
    hooks.deregister();
  }
});

test('Bug 2: invalidate bumps coordinator.generation, clears staticFallbackPending, originReceipt, and active native surface without duplicate bumps', async () => {
  const hooks = createRecoveryHooks();
  try {
    const fx = await createControllerFixture({ pageTransition: 'simulation' });
    const prepared = fx.makePrepared(100);
    assert.equal(fx.controller.start('next', prepared).kind, 'started');
    const gen = fx.coordinator().generation;
    assert.notEqual(fx.originReceipt(), undefined);

    fx.controller.onNativeEvent({ event: fx.events.BOOK_TURN_EVENT_FRAME_PRESENTED, generation: gen, detail: 1 });
    fx.controller.bridge.staticFallbackPending = true;
    fx.controller.bridge.phase = 'logicalPromoted';
    const inputRevBefore = fx.renderState.pageTurn.pageTurnInputRevision;
    const slideTokenBefore = (fx.controller as unknown as { nativeSlideToken: number }).nativeSlideToken;

    fx.controller.invalidate(false);

    assert.equal(fx.coordinator().generation, gen + 1);
    assert.equal(fx.controller.bridge.staticFallbackPending, false);
    assert.equal(fx.controller.bridge.phase, 'idle');
    assert.equal(fx.controller.bridge.surfaceGeneration, 0);
    assert.equal(fx.originReceipt(), undefined);
    assert.equal(fx.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(fx.renderState.pageTurn.bookTurnSurfaceOpacity, 0);
    // Single bump each (no duplicates).
    assert.equal(fx.renderState.pageTurn.pageTurnInputRevision, inputRevBefore + 1);
    assert.equal((fx.controller as unknown as { nativeSlideToken: number }).nativeSlideToken, slideTokenBefore + 1);
    // Active native surface was released and cleared for gen.
    assert.deepEqual(fx.nativeMock.calls.releaseTerminalFrame, [gen]);
    assert.deepEqual(fx.nativeMock.calls.clearSurface, [gen]);

    // Late finishPresentation / onFrameScheduled for stale generation are ignored.
    fx.controller.finishPresentation(gen);
    fx.controller.bridge.onFrameScheduled(fx.renderState.pageTurn.pageTurnRenderRevision);
    assert.equal(fx.coordinator().generation, gen + 1);
  } finally {
    hooks.deregister();
  }
});

test('Bug 3: finishRollback escalates 2nd deadline fire for same rollbackRevisionGeneration to bookTurnRuntimeFailed + completeRollback', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hooks = createRecoveryHooks();
  try {
    const fx = await createControllerFixture({ pageTransition: 'simulation' });
    const prepared = fx.makePrepared(100);
    assert.equal(fx.controller.start('next', prepared).kind, 'started');
    const gen = fx.coordinator().generation;

    fx.nativeMock.setRetainedTerminalGeneration(gen);
    // 1st rollbackComplete bumps renderRevision and arms 2s deadline + surface release.
    fx.controller.onNativeEvent({ event: fx.events.BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation: gen, detail: 0 });
    assert.equal(fx.renderState.pageTurn.bookTurnRuntimeFailed, false);
    assert.equal(fx.renderState.pageTurn.pageTurnSettlementActive, true);

    // Simulate stalled ArkUI frame: 2s deadline fires WITHOUT onContentReady/onFrameScheduled.
    // 2nd fire for same rollbackRevisionGeneration must escalate instead of looping!
    t.mock.timers.tick(2000);
    assert.equal(fx.renderState.pageTurn.bookTurnRuntimeFailed, true);
    assert.equal(fx.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(fx.controller.bridge.phase, 'idle');
    assert.equal(fx.coordinator().generation, gen + 1);
    assert.deepEqual(fx.nativeMock.calls.releaseTerminalFrame, [gen]);
    assert.deepEqual(fx.nativeMock.calls.clearSurface, [gen]);
  } finally {
    t.mock.timers.reset();
    hooks.deregister();
  }
});

test('Bug 4: suspendBookTurnSurface gates on shouldMountBookTurnSurface, finalizes mid-commit backgrounding, and blocks background prep', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hooks = createRecoveryHooks();
  try {
    // 4a: slide/cover mode must NEVER set bookTurnRuntimeFailed = true or release native host.
    const slideFx = await createControllerFixture({ pageTransition: 'slide' });
    const slidePrepared = slideFx.makePrepared(100);
    assert.equal(slideFx.controller.start('next', slidePrepared).kind, 'started');
    const slideGen = slideFx.coordinator().generation;
    // Complete visual slide so persistence starts (`commitStarted === true`, `commitFinished === false`).
    (slideFx.controller as unknown as { coordinator: { finishSlide: (g: number, l: number) => string } }).coordinator.finishSlide(slideGen, 1);
    await Promise.resolve();
    assert.equal(slideFx.settlementObj().commitStarted, true);

    slideFx.setForeground(false);
    slideFx.controller.suspendBookTurnSurface();
    assert.equal(slideFx.renderState.pageTurn.bookTurnRuntimeFailed, false);
    assert.equal(slideFx.nativeMock.calls.releaseHost.length, 0);
    assert.equal(slideFx.renderState.pageTurn.pageTurnSettlementActive, false);

    // 4b: simulation mid-commit backgrounding must NOT silently return on !appForeground() inside requestStaticFallback().
    const simFx = await createControllerFixture({ pageTransition: 'simulation' });
    const simPrepared = simFx.makePrepared(100);
    assert.equal(simFx.controller.start('next', simPrepared).kind, 'started');
    const simGen = simFx.coordinator().generation;
    simFx.controller.onNativeEvent({ event: simFx.events.BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT, generation: simGen, detail: 0 });
    await simFx.resolveWrite(100);
    // promote() ran, phase === 'logicalPromoted', awaitingSlots === true, readyRevision !== renderRevision.
    assert.equal(simFx.controller.bridge.phase, 'logicalPromoted');
    assert.equal(simFx.renderState.pageTurn.pageTurnSettlementActive, true);

    simFx.setForeground(false);
    simFx.controller.suspendBookTurnSurface();
    assert.equal(simFx.nativeMock.calls.releaseHost.length, 1);
    assert.equal(simFx.effectCalls.handoffPendingProgress, 1);
    assert.equal(simFx.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(simFx.controller.bridge.phase, 'idle');
    assert.equal(simFx.controller.bridge.staticFallbackPending, false);
    assert.equal(simFx.renderState.pageTurn.bookTurnSurfaceOpacity, 0);

    // 4c: preparationPort().laneBlocked() blocks preparation while backgrounded.
    simFx.controller.schedulePreparation();
    assert.equal(simFx.effectCalls.prepareNeighbour, 0);
    simFx.setForeground(true);
    simFx.controller.drainPreparation();
    assert.equal(simFx.effectCalls.prepareNeighbour, 1);
    // 4d: simulation mid-commit backgrounding while write is still in flight (!commitFinished).
    const simInFlightFx = await createControllerFixture({ pageTransition: 'simulation' });
    const inFlightPrep = simInFlightFx.makePrepared(100);
    assert.equal(simInFlightFx.controller.start('next', inFlightPrep).kind, 'started');
    const inFlightGen = simInFlightFx.coordinator().generation;
    simInFlightFx.controller.onNativeEvent({ event: simInFlightFx.events.BOOK_TURN_EVENT_VISUAL_COMMIT_ENDPOINT, generation: inFlightGen, detail: 0 });
    await Promise.resolve();
    assert.equal(simInFlightFx.settlementObj().commitStarted, true);
    assert.equal(simInFlightFx.settlementObj().commitFinished, false);
    simInFlightFx.setForeground(false);
    simInFlightFx.controller.suspendBookTurnSurface();
    assert.equal(simInFlightFx.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(simInFlightFx.controller.bridge.phase, 'idle');
    await simInFlightFx.resolveWrite(100);
    assert.equal(simInFlightFx.effectCalls.publishDestination, 0);
  } finally {
    t.mock.timers.reset();
    hooks.deregister();
  }
});

test('Bug 5: uncommitted auto-page retries & rearms on native failures, does not rearm on background/exit, and guards post-exit tail', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hooks = createRecoveryHooks();
  try {
    // 5a: startProgrammatic() === false retries & rearms auto-page.
    const fx1 = await createControllerFixture({ pageTransition: 'simulation' });
    const prep1 = fx1.makePrepared(100);
    fx1.coordinator();
    (fx1.controller as unknown as { coordinator: { setNeighbour: (d: string, p: unknown) => void } }).coordinator.setNeighbour('next', prep1);
    fx1.nativeMock.setStartProgrammaticResult(false);
    const out1 = fx1.controller.perform('next', 'autoTimer', 1);
    assert.equal(out1.kind, 'busy');
    assert.equal(fx1.renderState.pageTurn.bookTurnRuntimeFailed, true);
    assert.equal(fx1.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.ok(fx1.autoEvents.includes('retryTurn:1'));
    assert.ok(fx1.autoEvents.includes('armPageTimer:true'));

    // 5b: 2s deadline while automaticStartPending -> cancelAutomaticPageStart -> retries & rearms.
    const fx2 = await createControllerFixture({ pageTransition: 'simulation' });
    const prep2 = fx2.makePrepared(100);
    assert.equal(fx2.controller.start('next', prep2, 'autoTimer', 1).kind, 'started');
    fx2.nativeMock.setSettleResult(false);
    t.mock.timers.tick(2000);
    assert.equal(fx2.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.ok(fx2.autoEvents.includes('retryTurn:1'));
    assert.ok(fx2.autoEvents.includes('armPageTimer:true'));

    // 5c: suspendBookTurnSurface() on uncommitted auto-page AND failed-commit backgrounding retry WITHOUT rearming timer.
    const fx3 = await createControllerFixture({ pageTransition: 'simulation' });
    const prep3 = fx3.makePrepared(100);
    assert.equal(fx3.controller.start('next', prep3, 'autoTimer', 1).kind, 'started');
    fx3.setForeground(false);
    fx3.controller.suspendBookTurnSurface();
    assert.equal(fx3.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.ok(fx3.autoEvents.includes('retryTurn:1'));
    assert.equal(fx3.autoEvents.includes('armPageTimer:true'), false);

    // Aborting a rearmAuto=false rollback via invalidate() resets pendingRollbackRearmAuto so future native fail still rearms.
    const fx3b = await createControllerFixture({ pageTransition: 'simulation' });
    assert.equal(fx3b.controller.start('next', fx3b.makePrepared(100), 'autoTimer', 1).kind, 'started');
    assert.equal(fx3b.controller.rollbackUncommittedBookTurnSettlement(), true);
    fx3b.controller.invalidate(false);
    fx3b.autoState.awaitingPageCommit = true;
    assert.equal(fx3b.controller.start('next', fx3b.makePrepared(100), 'autoTimer', 1).kind, 'started');
    fx3b.controller.onNativeEvent({ event: fx3b.events.BOOK_TURN_EVENT_RENDER_FAILURE, generation: fx3b.coordinator().generation, detail: 0 });
    assert.ok(fx3b.autoEvents.includes('armPageTimer:true'));

    // 5d: exit re-entrancy guard in completeRollback stops post-resumeDeferred tail when exiting === true.
    const fx4 = await createControllerFixture({ pageTransition: 'simulation' });
    const prep4 = fx4.makePrepared(100);
    assert.equal(fx4.controller.start('next', prep4, 'autoTimer', 1).kind, 'started');
    const gen4 = fx4.coordinator().generation;
    fx4.controller.deferExit(true);
    assert.equal(fx4.controller.rollbackUncommittedBookTurnSettlement(), true);
    // Simulate async native rollback completing after beginExit deferred exit.
    fx4.controller.onNativeEvent({ event: fx4.events.BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation: gen4, detail: 0 });
    assert.equal(fx4.effectCalls.requestExit, 1);
    assert.equal(fx4.renderState.published.exiting, true);
    assert.equal(fx4.autoEvents.includes('armPageTimer:true'), false);
    assert.equal(fx4.autoEvents.includes('resumePendingTurn'), false);
    assert.equal(fx4.effectCalls.scheduleSpeechFollow, 0);
    assert.equal(fx4.effectCalls.prepareNeighbour, 0);
  } finally {
    t.mock.timers.reset();
    hooks.deregister();
  }
});

test('Bug 6: beginExit.cancelRapidInput cancels both coordinator rapid state and preparationQueue retry', async () => {
  const hooks = createRecoveryHooks();
  try {
    const fx = await createControllerFixture({ pageTransition: 'simulation' });
    // Queue rapid control work on coordinator and schedule a preparationQueue retry timer.
    const coord = fx.coordinator() as unknown as {
      requestControl: () => void;
      hasRapidWork: () => boolean;
      pendingDelta: number;
    };
    coord.requestControl();
    assert.equal(coord.hasRapidWork(), true);

    const savedPage = fx.renderState.published.currentPage;
    fx.renderState.published.currentPage = undefined;
    fx.controller.schedulePreparation();
    fx.renderState.published.currentPage = savedPage;
    const prepQueue = (fx.controller as unknown as { preparationQueue: { retryTimer: number } }).preparationQueue;
    assert.ok(prepQueue.retryTimer >= 0, 'Expected preparationQueue retry timer to be armed');

    let exitMarked = false;
    fx.exitProgress.beginExit({
      isActive: () => !fx.renderState.published.exiting,
      isMounted: () => fx.renderState.published.mounted,
      cancelRapidInput: () => {
        fx.controller.cancelRapid();
        fx.controller.cancelPreparationRetry();
      },
      unknownTurnWrite: () => fx.exitProgress.writeActive,
      handoffTurnWrite: () => undefined,
      deferExit: (p) => fx.controller.deferExit(p),
      releaseTurnRecoveryInput: () => fx.controller.releaseRecoveryInput(),
      inputPhase: () => fx.controller.inputPhase(),
      cancelTracking: () => false,
      rollbackUncommittedTurn: () => fx.controller.rollbackUncommittedBookTurnSettlement(),
      markRequested: () => { exitMarked = true; fx.renderState.published.exiting = true; },
      observePrefetch: () => undefined,
      retireInputEffects: () => undefined,
      handoffDuration: () => undefined,
      speech: () => undefined,
      handoffProgress: () => undefined,
      retainEntry: () => undefined,
      reportFailure: () => undefined,
      exit: () => undefined,
    });

    assert.equal(exitMarked, true);
    assert.equal(coord.hasRapidWork(), false);
    assert.equal(coord.pendingDelta, 0);
    assert.equal(prepQueue.retryTimer, -1);
    assert.equal(fx.effectCalls.openControl, 0);
  } finally {
    hooks.deregister();
  }
});

test('Atomic resetTurnSettlement fences stale finishPresentation and preserves regrab tracking in simulation mode', async () => {
  const hooks = createRecoveryHooks();
  try {
    // finishPresentation increments coordinator.generation and fences duplicate frame callbacks.
    const fx = await createControllerFixture({ pageTransition: 'slide' });
    const prep = fx.makePrepared(100);
    assert.equal(fx.controller.start('next', prep).kind, 'started');
    const gen = fx.coordinator().generation;
    fx.controller.finishPresentation(gen);
    assert.equal(fx.coordinator().generation, gen + 1);
    assert.equal(fx.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(fx.controller.bridge.phase, 'idle');
    // Stale second finishPresentation(gen) is a no-op.
    fx.controller.finishPresentation(gen);
    assert.equal(fx.coordinator().generation, gen + 1);

    // Simulation regrab resets settlement atomically and installs new tracking generation + motion.
    const simFx = await createControllerFixture({ pageTransition: 'simulation' });
    const simPrep = simFx.makePrepared(100);
    assert.equal(simFx.controller.start('next', simPrep).kind, 'started');
    const simGen = simFx.coordinator().generation;
    simFx.controller.onNativeEvent({ event: simFx.events.BOOK_TURN_EVENT_FRAME_PRESENTED, generation: simGen, detail: 1 });
    const resumed = simFx.controller.regrab(360, 800, 120, 200, 1000, 'previous');
    assert.ok(resumed);
    assert.equal(simFx.coordinator().generation, simGen + 1);
    assert.equal(simFx.controller.bridge.phase, 'tracking');
    assert.equal(simFx.controller.bridge.surfaceGeneration, simGen + 1);
    assert.equal(simFx.renderState.pageTurn.pageTurnSettlementActive, true);
    assert.equal(simFx.settlementObj().prepared, undefined);
  } finally {
    hooks.deregister();
  }
});

test('a turn keeps the next preparation queued until rollback releases the measurement lane', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hooks = createRecoveryHooks();
  try {
    const h = await createControllerFixture();
    assert.equal(h.controller.start('next', h.makePrepared()).kind, 'started');
    const generation = h.nativeMock.calls.startProgrammatic.at(-1)!.generation;
    h.controller.enqueuePreparation('next');
    assert.equal(h.effectCalls.prepareNeighbour, 0);
    assert.equal(h.controller.rollbackUncommittedBookTurnSettlement(), true);
    h.nativeMock.emit(h.events.BOOK_TURN_EVENT_ROLLBACK_COMPLETE, generation);
    h.flushFrames();
    assert.equal(h.renderState.pageTurn.pageTurnSettlementActive, false);
    assert.equal(h.effectCalls.prepareNeighbour, 1);
  } finally {
    t.mock.timers.reset();
    hooks.deregister();
  }
});

test('preparation blocked by settlement and background restarts when the reader returns', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hooks = createRecoveryHooks();
  try {
    const h = await createControllerFixture();
    assert.equal(h.controller.start('next', h.makePrepared()).kind, 'started');
    h.controller.enqueuePreparation('next');
    h.setForeground(false);
    h.controller.suspendBookTurnSurface();
    assert.equal(h.effectCalls.prepareNeighbour, 0);
    h.setForeground(true);
    h.controller.mount();
    assert.equal(h.effectCalls.prepareNeighbour, 1);
  } finally {
    t.mock.timers.reset();
    hooks.deregister();
  }
});
