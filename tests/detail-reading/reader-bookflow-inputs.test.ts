import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SourceSwitchCompletionPresentation }
  from '../../entry/src/main/ets/common/SourceSwitchCompletionPresentation.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';

function stripReadingSurfaceHost(source: string): string {
  // Keep only the state/behavior surface under test: drop imports and the ArkUI
  // builder section, which cannot be parsed as plain TypeScript on the host.
  let transformed = source
    .replace(/^import\b[\s\S]*?from\s+['"][^'"]+['"];?[ \t]*\r?\n/gm, '');
  const cut = transformed.indexOf('  @Builder\n  private standingSessionCapsule');
  if (cut === -1) throw new Error('ReaderMountedReadingScene builder section not found');
  transformed = `${transformed.slice(0, cut)}}\n`
    .replace(/@(?:Observed|ObjectLink|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g, '')
    .replace(/@Builder\s*/g, '')
    .replace(
      /@Component\s+export\s+struct\s+ReaderMountedReadingScene/,
      'export class ReaderMountedReadingScene',
    )
    .replace(/=\s*EMPTY_READING_DIRECTORY_RECOVERY\b/g, '= undefined');
  return stripTypeScriptTypes(transformed, { mode: 'strip' });
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { windowRect: { width: 390, height: 844 }, ready: true, revision: 1, systemFontScale: 1 }; } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam(onFinish) { return { duration: 150, onFinish }; } export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../foundation/MotionSpec':
      'export function motionAnimateParamDelayed() { return {}; }',
    '../../../ui/foundation/ReaderTransitionSignals':
      'export function readerTransitionFrameSamplingEnabled() { return false; }',
    '../../../ui/foundation/ReaderThemeRegistry':
      'export function findReaderTheme() { return undefined; } export function readerAppColor() { return "#000"; } export function readerThemeDefinition(theme) { return { id: theme, scheme: "day" }; }',
    './ReaderAppearanceRenderStyle':
      'export function readerAppearanceSnapshotFontFamily() { return ""; } export function readerAppearanceChromeTone() { return "day"; }',
    './BookTurnNativeBridge':
      'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
      'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
      'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
      'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
    './ReaderPageGeometryHost':
      'export function firstReaderParagraphStart() { return 0; }',
    '../application/ReadingPrefetchHost':
      'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } createSessionToken() { return {}; } retireSession() {} retire() {} }',
    '../application/ReaderTtsConfigurationHost': 'export class ReaderTtsConfigurationHost {}',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
    '../application/ReaderTtsSessionCoordinator':
      'export class ReaderTtsRuntimeBinding {} export class ReaderTtsSessionCoordinator {} export async function loadNextReaderTtsChapter() {}',
    '../application/ReadingPlatformBridge':
      'export class ReaderTtsCredentialStore { static instance = { load: async () => undefined, save: async () => {} }; }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
    '/ReaderControlPanelHost': `
      export class ReaderControlPanelFrame {
        constructor(facts) { this.facts = facts; }
      }
      export class ReaderControlPanel {}
    `,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:' && parsed.pathname.endsWith('/ReaderReadingSurfaceHost.ets')) {
      const source = readFileSync(fileURLToPath(parsed), 'utf8');
      return {
        format: 'module',
        source: stripReadingSurfaceHost(source),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
const { ReaderPlaybackAndControlController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets');
const { ReaderMountedReadingScene } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderReadingSurfaceHost.ets');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const {
  createReaderControlSessionState,
  readerControlHostPage,
  readerControlHostVisible,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts');
const { ReaderControlDirectorySession } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlDirectorySession.ts');
hooks.deregister();

function recordingEffects(calls: unknown[][], overrides: Record<string, unknown> = {}) {
  const noop = (name: string) => (...args: unknown[]): void => { calls.push([name, ...args]); };
  return {
    measureEntry: noop('measureEntry'),
    admitExpandedWindow: () => true,
    indexVisibleChapterImages: noop('indexVisibleChapterImages'),
    reprojectRestoredChapter: noop('reprojectRestoredChapter'),
    discardCatalogPreparations: noop('discardCatalogPreparations'),
    drainTurnPreparation: noop('drainTurnPreparation'),
    resumePaging: noop('resumePaging'),
    onCatalogUpdated: noop('onCatalogUpdated'),
    onChapterWindowExpanded: noop('onChapterWindowExpanded'),
    finishChapterTurn: noop('finishChapterTurn'),
    onBookmarkDirectoryChanged: noop('onBookmarkDirectoryChanged'),
    deferRequestedChapter: noop('deferRequestedChapter'),
    deferChapterSelection: noop('deferChapterSelection'),
    cancelTurnPreparationRetry: noop('cancelTurnPreparationRetry'),
    deferExit: noop('deferExit'),
    releaseTurnRecoveryInput: noop('releaseTurnRecoveryInput'),
    cancelTracking: () => false,
    retireBookmarkGesture: noop('retireBookmarkGesture'),
    rollbackUncommittedTurn: () => false,
    retirePointer: noop('retirePointer'),
    retireNavigationPlayback: noop('retireNavigationPlayback'),
    retirePlaybackInput: noop('retirePlaybackInput'),
    rebuildContinuous: noop('rebuildContinuous'),
    beginChapterPresentation: noop('beginChapterPresentation'),
    chapterBodyReady: noop('chapterBodyReady'),
    finishChapterPresentation: noop('finishChapterPresentation'),
    observePrefetch: noop('observePrefetch'),
    captureExitSpeech: () => undefined,
    ...overrides,
  };
}

test('ReaderChapterSessionController consumes only its narrow session capabilities across chapter switches, progress, exit and reopen', () => {
  const calls: unknown[][] = [];
  const state = {
    sourceId: 'src-1',
    bookId: 'book-1',
    bookKind: 'txt',
    selectionToken: 10,
    isCurrent: true,
    requestedChapter: 2,
    requestedBookmark: undefined as unknown,
    appForeground: true,
    windowChromeActive: true,
    totalChapters: 5,
    sourceSwitchTransactionId: undefined as string | undefined,
    settlementActive: true,
    exitRegistrations: 0,
    autoStatus: 'running',
    autoGeneration: 9,
    exitConfig: undefined as Record<string, (...args: never[]) => unknown> | undefined,
    intents: [] as unknown[][],
  };
  const route = {
    expandedLayout: () => false,
    paneWidthHint: () => 390,
    paneHeightHint: () => 844,
    uiContext: () => ({ px2vp: (value: number) => value }),
    sourceId: () => state.sourceId,
    bookId: () => state.bookId,
    bookKind: () => state.bookKind,
    appForeground: () => state.appForeground,
    windowChromeActive: () => state.windowChromeActive,
    chapterSelectionToken: () => state.selectionToken,
    advanceChapterSelectionToken: () => {
      state.selectionToken += 1;
      calls.push(['advanceSelection', state.selectionToken]);
      return state.selectionToken;
    },
    isReaderIdentityCurrent: () => state.isCurrent,
    matchesReaderIdentity: (sourceId: string, bookId: string): boolean =>
      sourceId === state.sourceId && bookId === state.bookId,
    totalChapters: () => state.totalChapters,
    confirmChapterPay: async () => 'continue',
    directoryEntries: () => [],
    entryPresentationProvider: () => undefined,
    registerExit: () => {
      state.exitRegistrations += 1;
      const id = state.exitRegistrations;
      calls.push(['registerExit', id]);
      return (): void => { calls.push(['cleanupExit', id]); };
    },
    positionContextForScope: (_scope: unknown, chapterIndex: number, offset: number, proof: unknown) => {
      calls.push(['positionContext', state.sourceId, state.bookId, chapterIndex, offset]);
      return { sourceId: state.sourceId, bookId: state.bookId, chapterIndex, chapterOffset: offset, proof };
    },
    remoteBookSeed: () => undefined,
    remoteSession: () => undefined,
    requestedBookmarkAnchor: () => state.requestedBookmark,
    requestedChapterIndex: () => state.requestedChapter,
    resolveSourceSwitchTransactionId: async () => undefined,
    sourceSwitchTransactionId: () => state.sourceSwitchTransactionId,
    onChapterCommitted: (chapter: number, title: string): void => { calls.push(['chapterCommitted', chapter, title]); },
    onDirectoryProjectionChanged: (entries: unknown[]): void => { calls.push(['directoryProjection', entries.length]); },
    onExit: (): void => { calls.push(['exit']); },
    onReadingCommitted: (commit: unknown): void => { calls.push(['readingCommitted', commit]); },
    onReadingFailure: (...args: unknown[]): void => { calls.push(['readingFailure', ...args]); },
    onReadingReady: (chapter: number): void => { calls.push(['readingReady', chapter]); },
    onRemoteSessionReady: (session: unknown): void => { calls.push(['remoteSessionReady', session]); },
  };
  const shared = {
    autoPage: {
      snapshot: () => ({ status: state.autoStatus, generation: state.autoGeneration }),
      pause: (reason: string): void => { calls.push(['autoPagePause', reason]); },
      stop: (reason: string): void => { calls.push(['autoPageStop', reason]); },
      catalogLoadFailed: (): void => { calls.push(['catalogLoadFailed']); },
      retryTurn: (generation: number): void => { calls.push(['retryTurn', generation]); },
      cancelPendingTurn: (): void => { calls.push(['cancelPendingTurn']); },
      dispose: (): void => { calls.push(['autoPageDispose']); },
    },
    chapterWindow: {
      adjacentChapterIndex: (index: number, delta: number): number => {
        calls.push(['adjacent', index, delta]);
        return index + delta;
      },
      get: () => undefined,
      configure: (...args: unknown[]): void => { calls.push(['windowConfigure', ...args]); },
      setCurrent: (chapter: { chapterIndex: number }): void => { calls.push(['windowSetCurrent', chapter.chapterIndex]); },
      clear: (): void => { calls.push(['windowClear']); },
      admitNeighbour: (chapter: { chapterIndex: number }): void => { calls.push(['windowAdmit', chapter.chapterIndex]); },
    },
    directoryJumpProof: {
      clear: (): void => { calls.push(['proofClear']); },
      admit: (chapter: unknown): unknown => chapter,
      forProgress: () => undefined,
      acknowledge: (...args: unknown[]): void => { calls.push(['proofAcknowledge', ...args]); },
    },
    directoryOps: {
      selection: {
        ticket: undefined,
        recover: (...args: unknown[]): void => { calls.push(['selectionRecover', ...args]); },
        reset: (): void => { calls.push(['selectionReset']); },
      },
      selectAnchor: (...args: unknown[]): void => { calls.push(['selectAnchor', ...args]); },
      admitToc: (entries: unknown[], admit: (entries: unknown[]) => void): void => {
        calls.push(['admitToc', entries.length]);
        admit(entries);
      },
    },
    exitProgress: {
      resetExitDelivery: (): void => { calls.push(['resetExitDelivery']); },
      resetProgress: (): void => { calls.push(['resetProgress']); },
      invalidateWrite: (): void => { calls.push(['invalidateWrite']); },
      handoff: (...args: unknown[]): void => { calls.push(['handoff', ...args]); },
      admitCommitted: (identity: unknown, stored: unknown, _noop: () => void,
        commit: (stored: unknown) => void): void => {
        calls.push(['admitCommitted', identity, stored]);
        commit(stored);
      },
      intent: (...args: unknown[]): object => {
        state.intents.push(args);
        calls.push(['intent']);
        return { intent: state.intents.length };
      },
      beginExit: (config: Record<string, (...args: never[]) => unknown>): void => {
        calls.push(['beginExit']);
        state.exitConfig = config;
      },
      committed: undefined,
      writeActive: false,
    },
    pageGeometry: {
      progressLayout: (_chrome: unknown, routeArg: unknown, metrics: unknown): object => {
        calls.push(['progressLayout', routeArg === route, metrics]);
        return { viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 27 };
      },
      sessionLayout: (_chrome: unknown, routeArg: unknown): object => {
        calls.push(['sessionLayout', routeArg === route]);
        return { viewportWidth: 390, viewportHeight: 844 };
      },
      sessionPaginationLayoutSignature: (_chrome: unknown, routeArg: unknown): string => {
        calls.push(['paginationSignature', routeArg === route]);
        return 'sig-live';
      },
    },
    progressProducers: {
      commitVisible: async (intent: unknown): Promise<void> => { calls.push(['commitVisible', intent]); },
      commitTts: async (intent: unknown): Promise<void> => { calls.push(['commitTts', intent]); },
      retireContinuous: (): void => { calls.push(['retireContinuous']); },
      continuousInFlight: false,
    },
    readingRecordHost: {
      begin: (current: () => boolean): void => { calls.push(['recordBegin', current()]); },
      retire: (): void => { calls.push(['recordRetire']); },
    },
    replaceRuntime: {
      supportsCoreCapability: () => false,
      jsonDocuments: { selectRuleBundleJson: async () => undefined, saveRuleBundleJson: async () => undefined },
    },
  };
  const renderState = {
    chrome: {
      controlOpenRevision: 7,
      readerSettingsSnapshot: { navigationMode: 'paged' },
      appearanceSnapshot: { fontSize: 18, lineHeightMultiplier: 1.5, activeTheme: 'day' },
      tocEntries: [] as unknown[],
      chapterTitle: '',
    },
    published: {
      mounted: true,
      exiting: false,
      ready: false,
      lifecycleGeneration: 0,
      activeChapterIndex: 1,
      currentChapter: undefined as { chapterIndex: number; chapterTitle: string; bodyVersion?: string; processingVersion?: string; directoryTargetProof?: unknown } | undefined,
      currentPage: { startScalar: 42 },
      catalogPending: false,
      catalogNavigation: undefined,
      chapterBookmarks: [] as unknown[],
      suppressInitialUnverifiedPersist: false,
      paginationWork: { busy: false },
      continuousRenderContent: false,
      continuousVisibleScalar: 0,
    },
    session: {
      mounted: false,
      exitRequested: false,
      phase: 'loading',
      loadingChapterIndex: undefined as number | undefined,
      entryCatalogLoading: false,
      entryCatalogLoadFailed: false,
      contentMetrics: undefined,
      ttsState: { status: 'idle' },
      ttsTimerMode: 'off',
      ttsTimerMinutes: 0,
      ttsTimerSeconds: 0,
    },
    overlay: {
      readerRecoveryRequested: false,
      failureCode: '',
      failureHint: '',
      readerRecoveryActionLabel: '重试',
      readerRecoveryView: { message: '', visible: false, canRetry: false, generation: 0 },
    },
    pageTurn: { pageTurnSettlementActive: state.settlementActive, visibleFragments: [] as unknown[] },
    continuousActive: () => false,
    pageTurnInputPhase: () => 'idle',
    pageTurnInputBusy: () => false,
    isTtsFollowCurrent: () => false,
    ttsFollowActive: () => false,
  };
  let restarted = 0;
  const preferences = {
    admitCached: () => true,
    fontReady: () => true,
    loadAppearance: async () => undefined,
    loadSettings: async () => undefined,
    onChapterReady: () => undefined,
    restartEntry: (): void => { restarted += 1; },
  };
  const effects = recordingEffects(calls);
  const controller = new ReaderChapterSessionController(
    { renderState, route, shared, localSourceId: 'local' } as never,
    preferences as never,
    () => undefined,
    effects as never,
  );

  // Mount/unmount/reopen keeps the live exit registration and calls only the current cleanup.
  controller.beginMountSession();
  controller.unmountSession();
  controller.beginMountSession();
  controller.unmountSession();
  assert.deepEqual(calls.filter((call) => call[0] === 'cleanupExit'), [['cleanupExit', 1], ['cleanupExit', 2]]);
  assert.equal(state.exitRegistrations, 2);
  controller.beginMountSession();

  // Mount's initial chapter selection owns these props until the first page is ready.
  state.requestedBookmark = { chapterIndex: 2, chapterOffset: 10 };
  controller.onRequestedChapterChanged();
  controller.onRequestedBookmarkAnchorChanged();
  assert.equal(calls.some(call => call[0] === 'deferRequestedChapter' || call[0] === 'deferChapterSelection'), false);
  assert.equal(state.selectionToken, 10);
  state.requestedBookmark = undefined;
  controller.markReadingReady({
    sourceId: state.sourceId, bookId: state.bookId, chapterIndex: 1, chapterTitle: '首章',
  } as never, 0);

  // Chapter requests read live route identity and retain deferred selection details.
  controller.onRequestedChapterChanged();
  assert.ok(calls.some((call) => call[0] === 'deferRequestedChapter'));
  controller.openChapterByIndex(state.requestedChapter, 0, 'toc');
  let deferred = calls.filter((call) => call[0] === 'deferChapterSelection').at(-1)?.[1] as {
    chapterIndex: number; chapterOffset: number; positionContext?: { sourceId: string; bookId: string };
  };
  assert.equal(deferred.chapterIndex, 2);
  assert.equal(deferred.positionContext?.sourceId, 'src-1');
  state.sourceId = 'src-2';
  state.bookId = 'book-2';
  state.requestedChapter = 4;
  controller.onRequestedChapterChanged();
  controller.openChapterByIndex(state.requestedChapter, 0, 'toc');
  deferred = calls.filter((call) => call[0] === 'deferChapterSelection').at(-1)?.[1] as typeof deferred;
  assert.equal(deferred.chapterIndex, 4);
  assert.equal(deferred.positionContext?.sourceId, 'src-2');
  assert.equal(deferred.positionContext?.bookId, 'book-2');

  // Next-chapter navigation still calls the original deferred selection path.
  controller.nextChapter();
  deferred = calls.filter((call) => call[0] === 'deferChapterSelection').at(-1)?.[1] as typeof deferred;
  assert.equal(deferred.chapterIndex, 2);

  // Automatic playback request is only honored while the captured generation is current.
  controller.openChapterByIndex(5, 0, 'autoTimer', 9);
  const deferredCount = calls.filter((call) => call[0] === 'deferChapterSelection').length;
  state.autoStatus = 'stopped';
  controller.openChapterByIndex(5, 0, 'autoTimer', 9);
  assert.equal(calls.filter((call) => call[0] === 'deferChapterSelection').length, deferredCount);
  state.autoStatus = 'running';
  state.autoGeneration = 10;
  controller.openChapterByIndex(5, 0, 'autoTimer', 9);
  assert.equal(calls.filter((call) => call[0] === 'deferChapterSelection').length, deferredCount);

  // Applying a deferred selection keeps the original directory entry call.
  controller.applyDeferredChapterSelection({
    chapterIndex: 8,
    chapterOffset: 16,
    requireChapterStart: false,
    stopTts: true,
    requestedProgress: 0.25,
    controlOwnerRevision: 3,
    closeControlOnCommit: true,
    refreshContent: false,
    positionContext: { sourceId: 'src-2', bookId: 'book-2' },
    ttsOwner: 'speech',
  } as never);
  const anchorCall = calls.filter((call) => call[0] === 'selectAnchor').at(-1) as unknown[];
  assert.equal(anchorCall[1], 8);
  assert.equal(anchorCall[2], 16);
  assert.equal(anchorCall[4], true);
  assert.equal(anchorCall[6], 3);
  assert.equal(anchorCall[10], 'speech');

  // Refresh and progress commit read live route callbacks rather than a copied snapshot.
  const chapter = {
    sourceId: 'src-2', bookId: 'book-2', chapterIndex: 1, chapterTitle: '第一章',
    content: '正文', images: [], contentVersion: 'c1', bodyVersion: 'b1', processingVersion: 'p1',
  };
  renderState.published.currentChapter = chapter;
  renderState.pageTurn.pageTurnSettlementActive = false;
  controller.refreshCurrentChapter();
  assert.ok(calls.some((call) => call[0] === 'autoPagePause' && call[1] === 'touch'));
  const refreshAnchor = calls.filter((call) => call[0] === 'selectAnchor').at(-1) as unknown[];
  assert.equal(refreshAnchor[1], 1);
  assert.equal(refreshAnchor[2], 42);
  assert.equal(refreshAnchor[6], 7);

  controller.commitCurrentProgress(chapter as never, 77);
  assert.equal(state.intents.length, 1);
  const firstIntent = state.intents[0];
  assert.deepEqual((firstIntent[3] as () => unknown)(), { sourceId: 'src-2', bookId: 'book-2' });
  assert.equal((firstIntent[6] as () => boolean)(), true);
  state.sourceId = 'src-9';
  state.bookId = 'book-9';
  state.selectionToken = 99;
  // The earlier frame's identity reader stays live while its currentness expires on selection change.
  assert.deepEqual((firstIntent[3] as () => unknown)(), { sourceId: 'src-9', bookId: 'book-9' });
  assert.equal((firstIntent[6] as () => boolean)(), false);
  controller.commitCurrentProgress(chapter as never, 78);
  const secondIntent = state.intents[1];
  assert.deepEqual((secondIntent[3] as () => unknown)(), { sourceId: 'src-9', bookId: 'book-9' });
  assert.equal((secondIntent[6] as () => boolean)(), true);
  assert.ok(calls.some((call) => call[0] === 'commitVisible'));

  // Exit callback wiring remains intact with narrow shared actors.
  controller.requestExit();
  assert.ok(state.exitConfig !== undefined);
  const exitConfig = state.exitConfig!;
  assert.equal(exitConfig.isActive(), true);
  exitConfig.retireInputEffects();
  assert.ok(calls.some((call) => call[0] === 'cancelPendingTurn'));
  assert.ok(calls.some((call) => call[0] === 'autoPageDispose'));
  exitConfig.handoffDuration();
  assert.ok(calls.some((call) => call[0] === 'recordRetire'));
  exitConfig.exit();
  assert.ok(calls.some((call) => call[0] === 'exit'));

  // A recovery retry captured before close is not reused after reopen.
  let retried = 0;
  controller.showDirectoryRecovery('目录失败', '重试', () => { retried += 1; });
  controller.unmountSession();
  controller.beginMountSession();
  controller.retryLoad();
  assert.equal(retried, 0);
  assert.equal(restarted, 1);
});

test('ReaderPlaybackAndControlController consumes only its narrow session capabilities across control, media, prefetch and stale frames', async () => {
  type FrameCallback = { onFrame(time: number): void; onIdle(remaining: number): void };
  const calls: unknown[][] = [];
  const state = {
    sourceId: 'src-remote',
    bookId: 'book-1',
    bookTitle: '测试书',
    bookAuthor: '作者',
    bookCoverUrl: 'cover://book-1',
    chapterSelectionToken: 4,
    reduceMotion: false,
    hasPrefetchListener: true,
    isReaderIdentityCurrent: true,
    appForeground: true,
    windowChromeActive: true,
    externalInputCurrent: true,
    interactionBlocked: false,
    controlObscured: false,
    windowChromeOverlayActive: false,
    sourceSwitchTransactionId: undefined as string | undefined,
    sourceSwitchCompletion: undefined as SourceSwitchCompletionPresentation | undefined,
    sourceSwitchCompletionVisible: false,
    sourceSwitchPresentationVisible: false,
    sourceSwitchRollbackInFlight: false,
    lifecycleGeneration: 2,
    mounted: true,
    exiting: false,
    frameCallbacks: [] as FrameCallback[],
    prefetched: [] as unknown[],
  };
  const bookmarkRecovery = {
    bookmarks: { visible: false, generation: 0 },
    offline: { visible: false, generation: 0 },
    presentationId: 'pres-1',
  };
  const route = {
    expandedLayout: () => false,
    paneWidthHint: () => 390,
    paneHeightHint: () => 844,
    uiContext: () => ({
      postFrameCallback: (callback: FrameCallback): void => { state.frameCallbacks.push(callback); },
      animateTo: (_param: unknown, callback: () => void): void => { calls.push(['animateTo']); callback(); },
    }),
    sourceId: () => state.sourceId,
    bookId: () => state.bookId,
    bookTitle: () => state.bookTitle,
    bookAuthor: () => state.bookAuthor,
    bookCoverUrl: () => state.bookCoverUrl,
    chapterSelectionToken: () => state.chapterSelectionToken,
    hasPrefetchListener: () => state.hasPrefetchListener,
    isReaderIdentityCurrent: () => state.isReaderIdentityCurrent,
    publishPrefetchActivity: (activity: unknown): void => {
      state.prefetched.push(activity);
      calls.push(['publishPrefetch', activity]);
    },
    reduceMotion: () => state.reduceMotion,
    bookmarkRecovery: () => bookmarkRecovery,
    onContinueBookmarks: (generation: number, presentation: string): void => {
      calls.push(['continueBookmarks', generation, presentation]);
    },
    onContinueOffline: (generation: number, presentation: string): void => {
      calls.push(['continueOffline', generation, presentation]);
    },
    onReconcileBookmarks: (generation: number, presentation: string): void => {
      calls.push(['reconcileBookmarks', generation, presentation]);
    },
    onReconcileOffline: (generation: number, presentation: string): void => {
      calls.push(['reconcileOffline', generation, presentation]);
    },
    onRollbackReaderTarget: (transactionId: string, scopeId: number): void => {
      calls.push(['rollback', transactionId, scopeId]);
    },
    onSwitchSource: (focusId?: string): void => { calls.push(['switchSource', focusId]); },
    sourceSwitchCompletion: () => state.sourceSwitchCompletion,
    sourceSwitchCompletionVisible: () => state.sourceSwitchCompletionVisible,
    sourceSwitchPresentationVisible: () => state.sourceSwitchPresentationVisible,
    sourceSwitchRollbackInFlight: () => state.sourceSwitchRollbackInFlight,
    sourceSwitchTransactionId: () => state.sourceSwitchTransactionId,
    windowChromeOverlayActive: () => state.windowChromeOverlayActive,
    appForeground: () => state.appForeground,
    windowChromeActive: () => state.windowChromeActive,
    externalInputCurrent: () => state.externalInputCurrent,
    interactionBlocked: () => state.interactionBlocked,
    controlObscured: () => state.controlObscured,
  };
  const renderState = new ReadingRenderState();
  renderState.chrome.controlSession = createReaderControlSessionState();
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode: 'paged',
    hideStatusBar: false,
    hideNavigationBar: false,
    extendIntoCutout: false,
  } as never;
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.lifecycleGeneration = state.lifecycleGeneration;
  renderState.published.currentChapter = {
    sourceId: 'src-remote', bookId: 'book-1', chapterIndex: 2, chapterTitle: '第二章',
    content: '正文', images: [], contentVersion: 'c2', bodyVersion: 'b2', processingVersion: 'p2',
  } as never;
  renderState.session.mounted = true;
  renderState.session.exitRequested = false;
  renderState.published.currentPage = { startScalar: 10 } as never;
  renderState.session.ttsState = { status: 'idle' } as never;

  const autoPageState = { status: 'stopped', speedSeconds: 8, remainingSeconds: 8 };
  let visit = 0;
  const controlDirectory = {
    visitRevision: () => visit,
    request: (next: unknown): void => {
      calls.push(['controlRequest', next]);
      renderState.chrome.controlSession = next as never;
    },
    visualSession: () => renderState.chrome.controlSession,
  };
  const shared = {
    pageGeometry: {
      sessionLayout: () => ({ viewportWidth: 390, viewportHeight: 844, contentTop: 10, contentBottom: 800 }),
      progressLayout: () => ({ viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 27 }),
    },
    autoPage: {
      snapshot: () => autoPageState,
      pendingStart: () => false,
      cancelStart: (): void => { calls.push(['autoCancelStart']); },
      reset: (): void => { calls.push(['autoReset']); },
      pause: (reason: string): void => { calls.push(['autoPause', reason]); },
      beginStart: () => 1,
      admitStart: () => true,
      start: (): void => { autoPageState.status = 'running'; calls.push(['autoStart']); },
      resume: (): void => { autoPageState.status = 'running'; calls.push(['autoResume']); },
      armPageTimer: (): void => { calls.push(['autoArmPage']); },
      armSessionTimer: (): void => { calls.push(['autoArmSession']); },
      stop: (reason: string): void => { autoPageState.status = 'stopped'; calls.push(['autoStop', reason]); },
      configurationAt: () => ({ timerMinutes: 0, timerSeconds: 0, speedSeconds: 8, followHighlight: false }),
      highlightVisibleFragment: () => undefined,
      setSpeed: () => true,
      resumePendingTurn: (): void => { calls.push(['autoResumePending']); },
      pageCommitted: (): void => { calls.push(['autoPageCommitted']); },
      isStartCurrent: () => true,
      retryTurn: (generation: number): void => { calls.push(['autoRetryTurn', generation]); },
    },
    auxiliaryFlows: {
      retirePlayback: (config: { stopAutomaticPage: () => void }, owner?: string): void => {
        calls.push(['retirePlayback', owner]);
        config.stopAutomaticPage();
      },
      toggleAutomaticPaging: (config: { inputAllowed: () => boolean; start: (resuming: boolean) => void }): void => {
        calls.push(['toggleAutomaticPaging']);
        if (config.inputAllowed()) config.start(false);
      },
      reportPrefetch: (presentation: unknown, interacted: boolean, yieldToReading: boolean,
        publish: (activity: unknown) => void): void => {
        calls.push(['reportPrefetch', presentation, interacted, yieldToReading]);
        publish(presentation);
      },
    },
    chapterWindow: {
      get: () => undefined,
      adjacentChapterIndex: () => undefined,
      admitNeighbour: (): void => undefined,
    },
    controlDirectory,
    controlGeometry: {
      invalidateBackdrop: (): void => { calls.push(['invalidateBackdrop']); },
      consumeKeyboardBack: () => false,
      consumeTemporaryBack: () => false,
    },
    directoryJumpProof: {
      forProgress: () => undefined,
    },
    directoryOps: {
      retainDirectory: (): void => { calls.push(['retainDirectory']); },
      loadBookmarks: (): void => { calls.push(['loadBookmarks']); },
      observeQuickSelection: (...args: unknown[]): void => { calls.push(['observeQuickSelection', ...args]); },
    },
    exitProgress: { committed: undefined },
    quickSearchPublication: {
      cancel: (): void => { calls.push(['quickSearchCancel']); },
      run: (...args: unknown[]): void => { calls.push(['quickSearchRun', ...args]); },
      needMore: (...args: unknown[]): void => { calls.push(['quickSearchNeedMore', ...args]); },
      more: (...args: unknown[]): void => { calls.push(['quickSearchMore', ...args]); },
    },
    replacePanel: {
      open: (title: unknown): void => { calls.push(['replaceOpen', title]); },
      prepare: (identity: unknown): void => { calls.push(['replacePrepare', identity]); },
      importBundle: async () => undefined,
      exportBundle: async () => undefined,
    },
    replaceRuntime: {
      jsonDocuments: {
        selectRuleBundleJson: async () => undefined,
        saveRuleBundleJson: async () => undefined,
      },
      ttsHost: {},
    },
    transientFeedback: {
      show: (...args: unknown[]): void => { calls.push(['feedbackShow', args[1]]); },
    },
    ttsFollow: {
      invalidate: (...args: unknown[]): void => { calls.push(['followInvalidate', ...args]); },
      isDetached: () => false,
      positioning: undefined as unknown,
      scheduleResume: (...args: unknown[]): void => { calls.push(['followSchedule', ...args]); },
      offer: (...args: unknown[]): void => { calls.push(['followOffer', ...args]); },
      pending: () => undefined,
      owns: () => false,
      canAttempt: () => false,
      aligned: () => undefined,
    },
  };
  const launchMotion = {
    clearStaticCapsuleOrigin: (): void => undefined,
    prepareControlOpen: () => ({ intercepted: false, capsuleOrigin: undefined }),
    rememberCapsuleOriginOnHide: (location: unknown): void => { calls.push(['rememberCapsuleOrigin', location]); },
    cancel: (reason: string): void => { calls.push(['launchCancel', reason]); },
    beginSessionCapsuleMorph: (type: string): boolean => {
      calls.push(['beginMorph', type]);
      return true;
    },
    acknowledgeAutoPageLaunch: (status: string): void => { calls.push(['ackAutoPage', status]); },
    rememberStaticSessionCapsuleOrigin: (...args: unknown[]): void => { calls.push(['rememberStaticOrigin', ...args]); },
    onSessionStopped: (type: string): void => { calls.push(['onSessionStopped', type]); },
    syncTtsLaunchState: (status: string): void => { calls.push(['syncTtsLaunch', status]); },
    waitForLaunchMotion: async () => undefined,
  };
  const effects = {
    session: () => undefined,
    beginControlOpen: () => true,
    advanceControlRender: (): void => { calls.push(['advanceControlRender']); },
    retireTurnInput: (): void => { calls.push(['retireTurnInput']); },
    cancelAutomaticPageStart: (origin: string): void => { calls.push(['cancelAutoStart', origin]); },
    requestExit: (): void => { calls.push(['requestExit']); },
    refreshChapter: (): void => { calls.push(['refreshChapter']); },
    hydrateCatalog: () => undefined,
    advanceSpeechChapter: (): void => undefined,
    retireStalePlaybackChapter: (): void => { calls.push(['retireStalePlaybackChapter']); },
    commitSpeechProgress: async () => undefined,
    completeEntryWindow: async () => undefined,
    retryEntry: (): void => undefined,
    followContinuousScalar: () => false,
    followPagedSpeech: (): void => undefined,
  };
  let syncChrome = 0;
  const controller = new ReaderPlaybackAndControlController(
    { renderState, route, shared, localSourceId: 'local' } as never,
    launchMotion as never,
    effects as never,
    (): void => { syncChrome += 1; },
    (): void => undefined,
    (): void => undefined,
  );

  // Control open/close and live route identity.
  controller.openControl('moduleDirectory');
  assert.equal(readerControlHostVisible(renderState.chrome.controlSession), true);
  assert.equal(readerControlHostPage(renderState.chrome.controlSession), 'moduleDirectory');
  assert.ok(calls.some((call) => call[0] === 'retainDirectory'));
  assert.ok(calls.some((call) => call[0] === 'loadBookmarks'));
  renderState.overlay.readerRecoveryRequested = true;
  assert.equal(controller.requestBack(), true);
  assert.notEqual(readerControlHostPage(renderState.chrome.controlSession), 'moduleDirectory',
    'one native dismiss intent must leave the directory even when an offstage recovery is requested');
  assert.equal(renderState.overlay.readerRecoveryRequested, false);
  renderState.chrome.controlSession = createReaderControlSessionState();
  controller.openControl('moduleDirectory');
  controller.hideControl();
  assert.ok(calls.some((call) => call[0] === 'rememberCapsuleOrigin'));
  assert.ok(calls.some((call) => call[0] === 'advanceControlRender'));
  assert.ok(syncChrome >= 2);

  state.sourceId = 'src-a';
  controller.prepareControlReplacePage();
  state.sourceId = 'src-b';
  controller.prepareControlReplacePage();
  const replacePrepares = calls.filter((call) => call[0] === 'replacePrepare').map((call) => call[1]);
  assert.deepEqual(replacePrepares, ['src-a:book-1', 'src-b:book-1']);
  state.sourceId = 'local';
  controller.switchSource('focus-1');
  assert.ok(calls.some((call) => call[0] === 'switchSource' && call[1] === 'focus-1'));
  controller.rollbackSourceSwitch('tx-1', 9);
  assert.ok(calls.some((call) => call[0] === 'rollback' && call[1] === 'tx-1' && call[2] === 9));
  state.sourceId = 'src-remote';

  // A durable chapter commit lets the visible page lay out before dismissing its controls.
  renderState.chrome.controlSession = createReaderControlSessionState();
  controller.openControl('home');
  const controlRequests = (): number => calls.filter((call) => call[0] === 'controlRequest').length;
  const dismissRequests = controlRequests();
  state.frameCallbacks.length = 0;
  controller.hideControlAfterChapterCommit();
  assert.equal(state.frameCallbacks.length, 1);
  state.lifecycleGeneration = 3;
  renderState.published.lifecycleGeneration = 3;
  const stale = state.frameCallbacks.shift()!;
  stale.onFrame(0);
  stale.onIdle(0);
  state.frameCallbacks.shift()?.onFrame(0);
  assert.equal(controlRequests(), dismissRequests, 'old lifecycle must not close a reopened control');

  const revision = renderState.pageTurn.pageTurnRenderRevision;
  controller.hideControlAfterChapterCommit(true);
  assert.equal(state.frameCallbacks.length, 0, 'the retiring drawer must wait for the new slot frame');
  controller.onPagedChapterPresented(revision - 1);
  assert.equal(state.frameCallbacks.length, 0, 'a stale slot acknowledgement cannot release the retiring drawer');
  controller.onPagedChapterPresented(revision);
  assert.equal(state.frameCallbacks.length, 1);
  const committed = state.frameCallbacks.shift()!;
  committed.onFrame(0);
  assert.equal(controlRequests(), dismissRequests, 'dismiss must not flush the same frame as the slot acknowledgement');
  const withoutIdle = state.frameCallbacks.shift();
  assert.ok(withoutIdle, 'a native idle callback can be deferred indefinitely');
  withoutIdle.onFrame(0);
  assert.equal(controlRequests(), dismissRequests + 1, 'the after-layout frame closes the current drawer without idle');
  committed.onIdle(0);
  assert.equal(controlRequests(), dismissRequests + 1, 'late idle delivery cannot dismiss again');

  // Prefetch reporting follows live route identity and publish callback.
  state.prefetched.length = 0;
  controller.observePrefetchActivity(false, false, false);
  assert.equal(state.prefetched.length, 1);
  state.isReaderIdentityCurrent = false;
  controller.observePrefetchActivity(false, false, false);
  assert.equal(state.prefetched.length, 1);
  state.isReaderIdentityCurrent = true;
  state.hasPrefetchListener = false;
  controller.observePrefetchActivity(false, false, false);
  assert.equal(state.prefetched.length, 1);
  state.hasPrefetchListener = true;
  state.windowChromeOverlayActive = true;
  controller.observePrefetchActivity(false, false, false);
  assert.equal(state.prefetched.length, 2);
  assert.equal((state.prefetched.at(-1) as { active: boolean }).active, false);
  state.windowChromeOverlayActive = false;

  // Auto-page media control still drives the live shared coordinator and capsule motion.
  renderState.chrome.controlSession = createReaderControlSessionState();
  controller.openControl('home');
  controller.toggleAutoPage();
  assert.ok(calls.some((call) => call[0] === 'autoStart'));
  assert.ok(calls.some((call) => call[0] === 'autoArmPage'));
  assert.ok(calls.some((call) => call[0] === 'autoArmSession'));
  assert.ok(calls.some((call) => call[0] === 'beginMorph' && call[1] === 'autoPage'));
  controller.stopAutoPage();
  assert.ok(calls.some((call) => call[0] === 'autoStop' && call[1] === 'manual'));
  assert.ok(calls.some((call) => call[0] === 'onSessionStopped' && call[1] === 'autoPage'));

  // Speech follow invalidation and source-switch reveal keep their narrow shared wiring.
  controller.invalidateSpeechFollow();
  assert.ok(calls.some((call) => call[0] === 'followInvalidate'));
  assert.ok(calls.some((call) => call[0] === 'cancelAutoStart' && call[1] === 'ttsFollow'));
  assert.ok(calls.some((call) => call[0] === 'retireStalePlaybackChapter'));
  state.sourceSwitchCompletion = new SourceSwitchCompletionPresentation('orig', 'remote', 'book', 4, 'Source', 2, 10);
  state.sourceSwitchCompletionVisible = true;
  state.lifecycleGeneration = 4;
  renderState.published.lifecycleGeneration = 4;
  controller.onSourceSwitchCompletionChanged();
  state.frameCallbacks.length = 0;
  controller.onSourceSwitchPagePresented(6, false);
  const feedbackCount = calls.filter((call) => call[0] === 'feedbackShow').length;
  assert.ok(feedbackCount >= 1);
  assert.equal(state.frameCallbacks.length, 1);
  state.lifecycleGeneration = 5;
  renderState.published.lifecycleGeneration = 5;
  state.frameCallbacks.shift()!.onFrame(0);
  assert.equal(calls.filter((call) => call[0] === 'feedbackShow').length, feedbackCount);
});

test('ReaderMountedReadingScene reads only renderState and forwards narrow resources to the control directory session', () => {
  const calls: unknown[][] = [];
  const renderState = {
    published: { continuousRenderContent: true, currentChapter: { chapterTitle: '当前章' } },
  };
  const route = { sourceId: () => 'local', bookId: () => 'book-1' };
  const shared = { controlDirectory: undefined };
  const narrowResources = { renderState, route, shared, localSourceId: 'local' };
  let built = 0;
  const directorySession = new ReaderControlDirectorySession(
    createReaderControlSessionState(),
    {} as never,
    ((resources: unknown, previous: unknown) => {
      built += 1;
      return { resources, previous };
    }) as never,
  );
  const scene = new ReaderMountedReadingScene();
  scene.chrome = { tocEntries: [] } as never;
  scene.pageTurn = {} as never;
  scene.overlayState = {} as never;
  scene.session = {} as never;
  scene.bookmarkRecovery = {
    bookmarks: { generation: 0 }, offline: { generation: 0 }, presentationId: '',
  } as never;
  scene.directoryEntries = [] as never;
  scene.actors = {
    controlDirectory: directorySession,
  } as never;
  scene.view = { resources: narrowResources } as never;

  assert.equal(scene.hasContinuousContent(), true);
  renderState.published.continuousRenderContent = false;
  assert.equal(scene.hasContinuousContent(), false);
  renderState.published.continuousRenderContent = true;
  assert.equal(scene.hasContinuousContent(), true);

  const firstEpoch = scene.syncControlFrame();
  assert.equal(firstEpoch, 1);
  assert.equal(built, 1);
  assert.equal(directorySession.currentPanelFrame().resources, narrowResources);
  assert.equal(directorySession.currentPanelFrame().resources.renderState, renderState);

  // Cross-frame replacement passes the new live resource object without copying or widening it.
  const replacement = {
    renderState: { ...renderState, published: { continuousRenderContent: false, currentChapter: { chapterTitle: '新章' } } },
    route: { sourceId: () => 'remote-2', bookId: () => 'book-2' },
    shared,
    localSourceId: 'local',
  };
  scene.view = { resources: replacement } as never;
  const secondEpoch = scene.syncControlFrame();
  assert.equal(secondEpoch, 2);
  assert.equal(directorySession.currentPanelFrame().resources, replacement);
  assert.equal(directorySession.currentPanelFrame().resources.renderState.published.currentChapter?.chapterTitle, '新章');
  assert.equal(scene.hasContinuousContent(), false);
  assert.ok(calls.length === 0);
});
