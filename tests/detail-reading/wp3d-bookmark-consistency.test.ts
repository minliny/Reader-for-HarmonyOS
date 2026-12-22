import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { LocalReadingBookmark, LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import {
  resolveReaderBookmarkEntryPresentation,
  resolveReaderPageBookmarkDecision,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderBookmarkProjection.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_OHOS_URL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence' }),
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@kit.ArkUI': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves': 'export default { initCurve: () => ({ interpolate: (x) => x }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '../../../app/ReaderTtsPrivacyPreferences':
      'export class ReaderTtsPrivacyPreferences { static isHidden() { return false; } static subscribe() { return () => {}; } static async read() { return {}; } }',
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { viewportWidth: 360, viewportHeight: 800, densityPixels: 3, scaledDensity: 3 }; } }',
    '../../../ui/foundation/ReaderMotionPolicy':
      'export function readerMotionReducedFadeParam() { return {}; } export function readerMotionAnimateParam() { return {}; }',
    '../../../ui/foundation/MotionSpec':
      'export function motionAnimateParam() { return {}; } export function readerMotionStandardCurve() { return {}; }',
    '../../../ui/foundation/ReaderTransitionSignals':
      'export function readerTransitionFrameSamplingEnabled() { return false; }',
    './ReaderAppearanceRenderStyle':
      'export function readerAppearanceSnapshotFontFamily() { return ""; } export function readerAppearanceChromeTone() { return "day"; }',
    './BookTurnNativeBridge':
      'export const BOOK_TURN_PROFILE_AUTOMATIC = 0; export const BOOK_TURN_PROFILE_MANUAL = 1; export const BOOK_TURN_PROFILE_RAPID = 2; ' +
      'export class BookTurnNativeBridge { session = { isReady: () => false }; scheduleTextures() {} surfaceLoaded() {} onNativeEvent() {} } export class BookTurnNativeEvent {} ' +
      'export function beginBookTurnMotion() {} export function bookTurnInput() { return {}; } ' +
      'export function stopBookTurnMotion() {} export function updateBookTurnMotionInPlace() {}',
    './ReaderPageGeometryHost': 'export function firstReaderParagraphStart() { return 0; }',
    './ReaderUIFrameCallback': 'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } }',
    '../application/ReadingPlatformBridge':
      'export class ReaderTtsCredentialStore { static instance = { load: async () => undefined, save: async () => {} }; }',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderRuntimeOwner':
      'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
  },
});

const { ReaderDirectoryHost } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryHost.ts');
const { BookmarkOperationIntentStore } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingLegacyOperationDrain.ts');
const { ReaderDirectoryOperations } =
  await import('../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryOperations.ts');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
const { ReaderChapterSessionController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets');
hooks.deregister();

const SOURCE_ID = 'source-wp3d';
const BOOK_ID = 'book-wp3d';

function makeBookmark(
  time: number,
  offset: number,
  bodyVersion: string | undefined = 'body-1',
  processingVersion: string | undefined = 'proc-1',
): LocalReadingBookmark {
  return {
    time,
    chapterIndex: 2,
    chapterOffset: offset,
    chapterTitle: 'Chapter 2',
    content: 'excerpt',
    positionScope: {
      sourceId: SOURCE_ID,
      bookId: BOOK_ID,
      chapterIndex: 2,
      bodyVersion,
      processingVersion,
    },
  };
}

function makeRenderState(
  bodyVersion: string | undefined,
  processingVersion: string | undefined,
) {
  const renderState = new ReadingRenderState();
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode: 'page',
  };
  renderState.session.mounted = true;
  renderState.published.mounted = true;
  renderState.published.ready = true;
  renderState.published.activeChapterIndex = 2;
  renderState.published.publishedSelectionToken = 1;
  renderState.published.materializedSelectionToken = 1;
  renderState.published.currentChapter = {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    chapterIndex: 2,
    chapterTitle: 'Chapter 2',
    bodyVersion,
    processingVersion,
    content: 'alpha beta gamma',
  } as never;
  renderState.published.currentPage = {
    startScalar: 100,
    endScalar: 200,
    fragments: [{ id: 'p1', text: 'alpha beta gamma', isParagraphStart: true, startScalar: 100, endScalar: 200 }],
  } as never;
  return renderState;
}

function makeControllerHarness(
  renderState: InstanceType<typeof ReadingRenderState>,
  options: {
    recoveryVisible?: boolean;
    writeEnabled?: boolean;
    presentationId?: string;
  } = {},
) {
  const toggles: Array<Record<string, unknown>> = [];
  const creates: Array<Record<string, unknown>> = [];
  let recoveryState = {
    presentationId: options.presentationId ?? '',
    bookmarks: { visible: options.recoveryVisible === true, generation: 1, message: '', canRetry: false },
    offline: { visible: false, generation: 0, message: '', canRetry: false },
    canContinueBookmarks: false,
    canContinueOffline: false,
    bookmarkWriteEnabled: options.writeEnabled ?? true,
  };
  const route = {
    sourceId: () => SOURCE_ID,
    bookId: () => BOOK_ID,
    bookmarkIdentity: () => ({ sourceId: SOURCE_ID, bookId: BOOK_ID }),
    bookTitle: () => 'Book',
    chapterSelectionToken: () => 1,
    isReaderIdentityCurrent: () => true,
    interactionBlocked: () => false,
    controlObscured: () => false,
    appForeground: () => true,
    windowChromeActive: () => true,
    externalInputCurrent: () => true,
    bookKind: () => 'novel',
    uiContext: () => ({}),
    reduceMotion: () => true,
    bookmarkRecovery: () => recoveryState,
    onCreateCurrentPageBookmark: (req: Record<string, unknown>) => {
      creates.push(req);
    },
    onTogglePageBookmark: (req: Record<string, unknown>) => {
      toggles.push(req);
    },
  };
  const pageGeometry = {
    sessionLayout: () => ({ pageWidth: 360, pageHeight: 800 }),
    bookmarkCornerLayout: () => ({}),
    bookmarkRibbonX: () => 0,
    bookmarkRibbonPaperTop: () => 0,
    bookmarkUnavailableHintFits: () => true,
  };
  const controller = new ReaderPageTurnController(
    {
      route,
      renderState,
      shared: {
        pageGeometry,
        transientFeedback: { show: () => undefined },
        exitProgress: { writeActive: false },
      },
    } as never,
    () => undefined,
    () => undefined,
    () => undefined,
    {
      session: () => ({} as never),
      handoffPendingProgress: () => undefined,
      onProgressConfirmed: () => undefined,
      onChapterCommitted: () => undefined,
      requestCatalog: () => undefined,
      openNextChapter: () => undefined,
      retireChapterPlayback: () => undefined,
      requestExit: () => undefined,
      applyRequestedChapter: () => undefined,
      applyDeferredChapterSelection: () => undefined,
      renderPage: () => ({} as never),
      scheduleSpeechFollow: () => undefined,
      invalidateSpeechFollow: () => undefined,
      onPageTurnCommitted: () => undefined,
      openControl: () => undefined,
      stepContinuous: () => ({ kind: 'ignored' } as never),
      discardAdjacentMeasurement: () => undefined,
      publishDestination: () => undefined,
      prepareNeighbour: () => undefined,
      measurePreviousChapter: () => undefined,
      measurePageAt: () => undefined,
      observeChapterTransition: () => undefined,
      flushDeferredImages: () => undefined,
      resumeDeferredMeasurement: () => undefined,
      reprojectChapter: () => undefined,
    },
  );
  return {
    controller,
    route,
    toggles,
    creates,
    setRecovery(next: Partial<typeof recoveryState>) {
      recoveryState = { ...recoveryState, ...next };
    },
  };
}

test('resolveReaderPageBookmarkDecision and resolveReaderBookmarkEntryPresentation enforce all 6 states and priority order', () => {
  const baseInput = {
    marks: [] as LocalReadingBookmark[],
    startScalar: 100,
    endScalar: 200,
    hasValidLocation: true,
    writeEnabled: true,
    recoveryPending: false,
    submitting: false,
    matches: () => true,
  };

  // 1) empty
  const empty = resolveReaderPageBookmarkDecision(baseInput);
  assert.equal(empty.kind, 'empty');
  assert.equal(empty.status, 'empty');
  assert.equal(empty.canToggleSingle, true);
  assert.equal(empty.canCreateCurrentPage, true);
  assert.deepEqual(empty.matchingTimes, []);
  const emptyUi = resolveReaderBookmarkEntryPresentation(empty.kind, empty.matchingTimes.length);
  assert.equal(emptyUi.filled, false);
  assert.equal(emptyUi.pillLabel, '加书签');
  assert.equal(emptyUi.dockLabel, '添加当前页书签');

  // 2) bookmarked (single matching)
  const one = resolveReaderPageBookmarkDecision({
    ...baseInput,
    marks: [makeBookmark(101, 120)],
  });
  assert.equal(one.kind, 'bookmarked');
  assert.equal(one.status, 'bookmarked');
  assert.equal(one.canToggleSingle, true);
  assert.equal(one.canCreateCurrentPage, false);
  assert.deepEqual(one.matchingTimes, [101]);
  const oneUi = resolveReaderBookmarkEntryPresentation(one.kind, one.matchingTimes.length);
  assert.equal(oneUi.filled, true);
  assert.equal(oneUi.pillLabel, '已加书签');
  assert.equal(oneUi.dockLabel, '移出当前页书签');

  // 3) multipleHistory (>=2 matching, deduplicating duplicate timestamps)
  const dup = resolveReaderPageBookmarkDecision({
    ...baseInput,
    marks: [makeBookmark(101, 120), makeBookmark(101, 125)],
  });
  assert.equal(dup.kind, 'bookmarked');
  const multi = resolveReaderPageBookmarkDecision({
    ...baseInput,
    marks: [makeBookmark(101, 120), makeBookmark(202, 160)],
  });
  assert.equal(multi.kind, 'multipleHistory');
  assert.equal(multi.status, 'bookmarked');
  assert.equal(multi.canToggleSingle, false);
  assert.equal(multi.canCreateCurrentPage, false);
  assert.deepEqual(multi.matchingTimes, [101, 202]);
  const multiUi = resolveReaderBookmarkEntryPresentation(multi.kind, multi.matchingTimes.length);
  assert.equal(multiUi.filled, true);
  assert.equal(multiUi.pillLabel, '多条书签');
  assert.match(multiUi.dockLabel, /2 条书签/);

  // 4) submitting beats recoveryPending/unavailable-write
  const submitting = resolveReaderPageBookmarkDecision({
    ...baseInput,
    marks: [makeBookmark(101, 120)],
    submitting: true,
    recoveryPending: true,
    writeEnabled: false,
  });
  assert.equal(submitting.kind, 'submitting');
  assert.equal(submitting.canToggleSingle, false);
  assert.equal(resolveReaderBookmarkEntryPresentation('submitting', 1).pillLabel, '保存中');
  assert.equal(resolveReaderBookmarkEntryPresentation('submitting', 1).dockLabel, '书签保存中...');

  // 5) pendingVerification (unloaded marks or recoveryPending)
  for (const pendingInput of [
    { ...baseInput, marks: undefined, writeEnabled: false },
    { ...baseInput, recoveryPending: true, writeEnabled: false },
  ]) {
    const pending = resolveReaderPageBookmarkDecision(pendingInput);
    assert.equal(pending.kind, 'pendingVerification');
    assert.equal(pending.canToggleSingle, false);
    assert.equal(resolveReaderBookmarkEntryPresentation('pendingVerification', 0).pillLabel, '待核对');
    assert.equal(resolveReaderBookmarkEntryPresentation('pendingVerification', 0).dockLabel, '书签待核对');
  }

  // 6) unavailable (no valid location or write disabled)
  const noLocation = resolveReaderPageBookmarkDecision({
    ...baseInput,
    hasValidLocation: false,
    submitting: true,
  });
  assert.equal(noLocation.kind, 'unavailable');
  assert.equal(noLocation.status, 'unknown');
  const readOnly = resolveReaderPageBookmarkDecision({
    ...baseInput,
    writeEnabled: false,
  });
  assert.equal(readOnly.kind, 'unavailable');
  assert.equal(readOnly.canToggleSingle, false);
  assert.equal(readOnly.canCreateCurrentPage, false);
});

async function makeOperationsHarness(tempDir: string, initialBookmarks: LocalReadingBookmark[]) {
  const book = {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    title: 'Book',
    author: 'Author',
  };
  let entries: LocalReadingTocEntry[] = [{
    index: 2,
    title: 'Chapter 2',
    downloadState: 'unknown',
    bookmarks: [...initialBookmarks],
  }];
  const deletedTimes: number[] = [];
  let lastHead: { operationId: string; sequence: number; payloadFingerprint: string } | null = null;
  let lastReceipt: {
    binding: { operationId: string; sequence: number; payloadFingerprint: string };
    phase: string;
    outcome: { action: string; result: Record<string, unknown> };
  } | null = null;
  const runtime = {
    filesDir: tempDir,
    getUIAbilityContext: () => ({ filesDir: tempDir }),
    bookmarkAuthorityAvailable: () => true,
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'bookmark.operation.query') {
        const opId = params['operationId'];
        return {
          data: {
            head: lastHead,
            receipt: typeof opId === 'string' && lastReceipt?.binding.operationId === opId ? lastReceipt : null,
          },
        };
      }
      if (method === 'bookmark.operation.settle') {
        if (lastReceipt !== null) lastReceipt = { ...lastReceipt, phase: 'settled' };
        return { data: { phase: 'settled', binding: lastHead } };
      }
      if (method === 'bookmark.delete') {
        const time = Number(params['time']);
        deletedTimes.push(time);
        entries = [{
          ...entries[0],
          bookmarks: (entries[0].bookmarks ?? []).filter((mark) => mark.time !== time),
        }];
        const binding = {
          operationId: String(params['operationId']),
          sequence: Number(params['sequence']),
          payloadFingerprint: '0'.repeat(64),
        };
        lastHead = binding;
        lastReceipt = { binding, phase: 'committed', outcome: { action: 'delete', result: { time, deleted: true } } };
        return { data: { time, deleted: true } };
      }
      if (method === 'bookmark.list') {
        return {
          data: {
            bookmarks: (entries[0].bookmarks ?? []).map((mark) => ({
              time: mark.time,
              bookName: book.title,
              bookAuthor: book.author,
              chapterIndex: mark.chapterIndex,
              chapterPos: mark.chapterOffset,
              chapterName: mark.chapterTitle,
              content: mark.content ?? '',
              bookText: mark.bookText ?? '',
              positionScope: mark.positionScope,
            })),
          },
        };
      }
      return { data: {} };
    },
  };
  const intents = new BookmarkOperationIntentStore(runtime as never, () => true);
  const host = ReaderDirectoryHost.forRuntime(runtime as never, () => true, undefined, intents);
  assert.ok(host);
  const scene = {
    owner: runtime,
    session: { identity: book, contentKind: 'text' as const, entries },
    book,
    directoryVisible: true,
    retired: false,
    mount: 1,
    navigation: 1,
    sessionGeneration: 1,
    presentation: 1,
    foreground: true,
    reading: true,
    offlineBusy: false,
    acceptsProjection: true,
  };
  const operations = new ReaderDirectoryOperations({
    scene: () => scene as never,
    ownsRuntime: () => true,
    currentEntries: () => entries,
    replaceEntries: (next) => { entries = next; },
    publishBookmarks: () => undefined,
    publishOffline: () => undefined,
    refreshMangaDirectory: () => undefined,
    feedback: () => undefined,
    openDownloadProgress: () => undefined,
    canExitReader: () => true,
    diagnostic: (kind, error) => {
      throw new Error(`Unexpected diagnostic ${kind}: ${error instanceof Error ? error.message : String(error)}`);
    },
  });
  await host.load({
    book,
    current: () => true,
    currentEntries: () => entries,
    emitEntries: (next) => { entries = next; },
  });
  return { operations, deletedTimes, getEntries: () => entries };
}

test('multi-history protection: 2+ matching bookmarks block toggle, gesture, create, and directory bulk-toggle while single delete restores toggle', async (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-wp3d-multi-'));
  t.after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  const renderState = makeRenderState('body-1', 'proc-1');
  const m1 = makeBookmark(101, 120, 'body-1', 'proc-1');
  const m2 = makeBookmark(202, 175, 'body-1', 'proc-1');
  renderState.published.chapterBookmarks = [m1, m2];
  const { controller, route, toggles, creates } = makeControllerHarness(renderState);

  // Corner ribbon / status remains bookmarked visually, but toggle/create capability is blocked under multipleHistory
  assert.equal(renderState.pageBookmarkStatus(route as never), 'bookmarked');
  const decision = renderState.pageBookmarkDecision(route as never);
  assert.equal(decision.kind, 'multipleHistory');
  assert.deepEqual(decision.matchingTimes, [101, 202]);
  assert.equal(renderState.pageBookmarkEnabled(route as never), false);

  // Pull-down gesture blocked with explicit guidance
  assert.equal(controller.canStartBookmarkGesture(), false);
  assert.equal(renderState.overlay.bookmarkUnavailableMessage, '当前页有多条历史书签，请在目录书签页逐条管理');

  // Direct controller calls refuse both toggle and duplicate create
  controller.toggleBookmark();
  controller.createCurrentPageBookmark();
  assert.equal(toggles.length, 0);
  assert.equal(creates.length, 0);

  // Directory operations layer also refuses multi-bookmark toggle while permitting explicit deleteBookmarks([101])
  const { operations, deletedTimes } = await makeOperationsHarness(tempDir, [m1, m2]);

  let settledMulti: boolean | undefined;
  operations.togglePageBookmark({
    chapterIndex: 2,
    chapterOffset: 100,
    chapterTitle: 'Chapter 2',
    bookText: 'excerpt',
    bookmarkTimes: [101, 202],
    positionScope: { sourceId: SOURCE_ID, bookId: BOOK_ID, chapterIndex: 2, bodyVersion: 'body-1', processingVersion: 'proc-1' },
    onSettled: (ok) => { settledMulti = ok; },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(settledMulti, false);
  assert.deepEqual(deletedTimes, [], 'bulk toggle with >1 bookmarkTimes must never delete');

  // Explicit single delete in directory leaves m2 -> returns page to 'bookmarked' -> single toggle now succeeds
  operations.deleteBookmarks([101]);
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(deletedTimes, [101]);

  renderState.published.chapterBookmarks = [m2];
  assert.equal(renderState.pageBookmarkDecision(route as never).kind, 'bookmarked');
  assert.equal(renderState.pageBookmarkEnabled(route as never), true);
  assert.equal(controller.canStartBookmarkGesture(), true);
  controller.toggleBookmark();
  assert.equal(toggles.length, 1);
  assert.deepEqual(toggles[0]['bookmarkTimes'], [202]);
});

test('partial version-scope parity: chapter without processingVersion matches stored bookmark identically in RenderState, PageTurnController, and DirectoryOperations', async (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-wp3d-partial-'));
  t.after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  const renderState = makeRenderState('body-2', undefined);
  const stored = makeBookmark(303, 140, 'body-2', 'proc-legacy');
  const stale = makeBookmark(304, 150, 'body-1', 'proc-legacy');
  renderState.published.chapterBookmarks = [stored, stale];
  const { controller, route, toggles } = makeControllerHarness(renderState);

  assert.equal(renderState.pageBookmarkStatus(route as never), 'bookmarked');
  const decision = renderState.pageBookmarkDecision(route as never);
  assert.equal(decision.kind, 'bookmarked');
  assert.deepEqual(decision.matchingTimes, [303]);

  controller.toggleBookmark();
  assert.equal(toggles.length, 1);
  assert.deepEqual(toggles[0]['bookmarkTimes'], [303]);

  const { operations, deletedTimes } = await makeOperationsHarness(tempDir, [stored, stale]);

  let okPartial: boolean | undefined;
  operations.togglePageBookmark({
    chapterIndex: 2,
    chapterOffset: 100,
    chapterTitle: 'Chapter 2',
    bookText: 'excerpt',
    bookmarkTimes: [303],
    positionScope: { sourceId: SOURCE_ID, bookId: BOOK_ID, chapterIndex: 2, bodyVersion: 'body-2', processingVersion: undefined },
    onSettled: (ok) => { okPartial = ok; },
  });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(okPartial, true);
  assert.deepEqual(deletedTimes, [303]);
});

test('unavailable write-disabled state surfaces dedicated pull-down message instead of page-not-ready', () => {
  const renderState = makeRenderState('body-1', 'proc-1');
  renderState.published.chapterBookmarks = [];
  const { controller } = makeControllerHarness(renderState, {
    presentationId: 'pres-readonly',
    writeEnabled: false,
    recoveryVisible: false,
  });
  assert.equal(controller.canStartBookmarkGesture(), false);
  assert.equal(renderState.overlay.bookmarkUnavailableMessage, '当前位置暂不可操作书签');
});

test('bodyVersion and processingVersion change defers refreshBookmarks until markReadingReady commits currentChapter (zero dropped refreshes)', async () => {
  const renderState = makeRenderState('body-1', 'proc-1');
  const refreshed: Array<{ chapterIndex: number; bodyVersion?: string; processingVersion?: string; selection: number }> = [];
  let droppedStale = 0;
  let selectionToken = 4;
  const nextChapter = {
    sourceId: SOURCE_ID,
    bookId: BOOK_ID,
    chapterIndex: 2,
    chapterTitle: 'Chapter 2',
    chapterUrl: undefined,
    content: 'updated chapter body',
    images: [],
    extractionVia: 'rule',
    contentVersion: 'cv-2',
    bodyVersion: 'body-2',
    processingVersion: 'proc-1',
  };
  const controller = new ReaderChapterSessionController(
    {
      renderState,
      route: {
        sourceId: () => SOURCE_ID,
        bookId: () => BOOK_ID,
        bookKind: () => 'novel',
        chapterSelectionToken: () => selectionToken,
        advanceChapterSelectionToken: () => {
          selectionToken += 1;
          return selectionToken;
        },
        isReaderIdentityCurrent: () => true,
        confirmChapterPay: async () => true,
        positionContextForScope: () => undefined,
        matchesReaderIdentity: () => true,
        onRemoteSessionReady: () => undefined,
        onReadingReady: () => undefined,
        onChapterCommitted: () => undefined,
        reduceMotion: () => false,
      },
      shared: {
        chapterWindow: { get: () => undefined, setCurrent: () => undefined, clear: () => undefined, admitNeighbour: () => undefined, configure: () => undefined },
        autoPage: { pause: () => undefined, stop: () => undefined, catalogLoadFailed: () => undefined },
        directoryOps: {
          refreshBookmarks: (ch: { sourceId: string; bookId: string; chapterIndex: number; bodyVersion?: string; processingVersion?: string }, _lifecycle: number, selection: number) => {
            const active = renderState.published.currentChapter as { sourceId: string; bookId: string; chapterIndex: number; bodyVersion?: string; processingVersion?: string } | undefined;
            if (active === undefined || active.sourceId !== ch.sourceId || active.bookId !== ch.bookId ||
              active.chapterIndex !== ch.chapterIndex || active.bodyVersion !== ch.bodyVersion ||
              active.processingVersion !== ch.processingVersion) {
              droppedStale += 1;
              return;
            }
            refreshed.push({
              chapterIndex: ch.chapterIndex,
              bodyVersion: ch.bodyVersion,
              processingVersion: ch.processingVersion,
              selection,
            });
          },
          selection: { ticket: undefined, reset: () => undefined, recover: () => undefined },
          selectAnchor: () => undefined,
          admitToc: (_entries: unknown, callback: (entries: unknown[]) => void) => callback([]),
          loadBookmarks: () => undefined,
        },
        directoryJumpProof: { admit: (admitted: unknown) => admitted, clear: () => undefined },
        exitProgress: { resetExitDelivery: () => undefined },
        pageGeometry: { progressLayout: () => ({}) },
      },
      localSourceId: 'local',
    } as never,
    {
      admitCached: () => true,
      fontReady: () => true,
      loadAppearance: async () => undefined,
      loadSettings: async () => undefined,
      onChapterReady: () => undefined,
      restartEntry: () => undefined,
    } as never,
    () => undefined,
    new Proxy({
      beginChapterPresentation: () => undefined,
      invalidateChapterTurn: () => undefined,
      measureEntry: () => undefined,
      resumePaging: () => undefined,
    } as Record<string, unknown>, {
      get: (target, property) => (property in target ? target[property] : () => undefined),
    }) as never,
  );
  (controller as unknown as { mountedState: boolean }).mountedState = true;
  (controller as unknown as { gateway: unknown }).gateway = {
    captureEntryContentValidity: () => () => true,
    loadChapter: async () => nextChapter,
    supportsExactContentMetrics: () => false,
    observeRemoteSession: () => () => undefined,
  };

  // Async measurement: published.currentChapter is still body-1 when loadAndPresentChapter finishes
  await controller.reopenRefreshedChapter(2, 10, undefined);
  assert.equal(droppedStale, 0, 'must NOT call refreshBookmarks prematurely against unmaterialized body-1 currentChapter');
  assert.deepEqual(refreshed, []);

  // Measurement finishes and commits published.currentChapter = nextChapter before markReadingReady
  renderState.published.currentChapter = nextChapter as never;
  controller.markReadingReady(nextChapter as never, 10);
  assert.equal(droppedStale, 0);
  assert.deepEqual(refreshed, [{ chapterIndex: 2, bodyVersion: 'body-2', processingVersion: 'proc-1', selection: 5 }]);

  // Also verify refreshContent=true path via openDirectorySelection when processingVersion changes
  refreshed.length = 0;
  const v3Chapter = { ...nextChapter, bodyVersion: 'body-2', processingVersion: 'proc-2' };
  (controller as unknown as { gateway: unknown }).gateway = {
    captureEntryContentValidity: () => () => true,
    loadChapter: async () => v3Chapter,
    supportsExactContentMetrics: () => false,
    observeRemoteSession: () => () => undefined,
  };
  controller.openDirectorySelection({
    chapterIndex: 2,
    chapterOffset: 10,
    refreshContent: true,
  } as never, 0, selectionToken);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(droppedStale, 0);
  assert.deepEqual(refreshed, []);

  renderState.published.currentChapter = v3Chapter as never;
  controller.markReadingReady(v3Chapter as never, 10);
  assert.equal(droppedStale, 0);
  assert.deepEqual(refreshed, [{ chapterIndex: 2, bodyVersion: 'body-2', processingVersion: 'proc-2', selection: 5 }]);
});
