import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { LocalReadingBookmark, LocalReadingTocEntry } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { RemoteReadingPositionScope } from '../../entry/src/main/ets/common/reading/RemoteReadingPositionMigration.ts';
import {
  READER_APPEARANCE_DEFAULT_FONT_ORDER,
  formatReaderAppearanceMetricValue,
  stepReaderAppearanceMetric,
  type ReaderAppearanceSnapshot,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { readerTtsSupportedPlaybackRates } from '../../foundation-contracts/src/main/ets/contracts/ReaderTtsPlaybackRates.ts';
import {
  admitTtsDeleteConfirm,
  cancelTtsDeleteConfirmation,
  createReaderControlSessionState,
  normalizeTtsRatePreview,
  readerControlAutoPageTimerEditable,
  readerControlCanStepChapter,
  readerControlHostPage,
  readerControlHostVisible,
  requestTtsDeleteConfirmation,
  shouldClearTtsRatePreview,
  syncTtsDeleteCandidate,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import {
  ReaderControlDirectorySession,
  resolveReaderControlCatalogDocumentFacts,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlDirectorySession.ts';
import {
  readableTocCount,
  readableTocPosition,
  resolveReaderDirectoryLocateOrdinal,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderDirectoryProjection.ts';
import { findReaderTheme } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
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
    '../../../app/ReaderTtsPrivacyPreferences': 'export class ReaderTtsPrivacyPreferences { static async read() { return {}; } }',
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
    './ReaderPageGeometryHost':
      'export function firstReaderParagraphStart() { return 0; }',
    './ReaderUIFrameCallback':
      'export class ReaderUIFrameCallback { constructor(cb) { this.cb = cb; } }',
    '../application/ReadingPrefetchHost': 'export class ReadingPrefetchHost { static forRuntime() { return new ReadingPrefetchHost(); } }',
    '../application/ReaderTtsConfigurationHost': 'export class ReaderTtsConfigurationHost {}',
    '../application/ReadingPlatformBridge': 'export class ReaderTtsCredentialStore {}',
    '../application/ReaderTtsPreferenceHost': 'export class ReaderTtsPreferenceHost {}',
    '../application/ReaderTtsPreferencesGateway': 'export class ReaderTtsPreferencesGateway {}',
    '../application/ReaderTtsSessionCoordinator':
      'export class ReaderTtsRuntimeBinding {} export class ReaderTtsSessionCoordinator {} export async function loadNextReaderTtsChapter() {}',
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
const { ReaderControlDirectoryOperationsHost } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryOperationsHost.ets');
const { ReaderPlaybackAndControlController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPlaybackAndControlController.ets');
const { ReadingRenderState } =
  await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const { ReaderPageTurnController } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderPageTurnController.ets');
hooks.deregister();

test('all 31 valid TTS rates (0.50 to 2.00 step 0.05 including 1.25x) round-trip cleanly in preview', () => {
  const rates = readerTtsSupportedPlaybackRates();
  assert.equal(rates.length, 31);
  assert.equal(rates[0], 0.5);
  assert.equal(rates[15], 1.25);
  assert.equal(rates[30], 2.0);

  for (let index = 0; index < rates.length; index += 1) {
    const rate = rates[index];
    assert.equal(normalizeTtsRatePreview(rate), rate, `exact step ${rate}`);
    assert.equal(normalizeTtsRatePreview(rate + 0.004), rate, `upper jitter near ${rate}`);
    assert.equal(normalizeTtsRatePreview(rate - 0.004), rate, `lower jitter near ${rate}`);
    assert.equal(shouldClearTtsRatePreview(normalizeTtsRatePreview(rate), rate), true);
    if (index + 1 < rates.length) {
      assert.equal(shouldClearTtsRatePreview(rate, rates[index + 1]), false);
    }
  }
  assert.equal(normalizeTtsRatePreview(1.25), 1.25);
  assert.equal(normalizeTtsRatePreview(Number.NaN), -1);
});

test('partial catalog with volume headers separates catalog from local fallback and admits next-chapter stepping', () => {
  const partialWindow: LocalReadingTocEntry[] = [
    { index: 2, title: '第一卷', navigable: false, downloadState: 'unknown' },
    { index: 5, title: '当前章节', navigable: true, downloadState: 'unknown' },
    { index: 8, title: '下一章节', navigable: true, downloadState: 'unknown' },
  ];

  // Full catalog present with readablePosition: 3 (4th readable), readableCount: 7, chapterCount: 10.
  const fullCatalog = {
    revision: 'r1',
    chapterCount: 10,
    readableChapterCount: 7,
    current: { index: 5, title: '当前章节', position: 6, readablePosition: 3, navigable: true },
    before: [],
    after: [],
  };
  const catalogFacts = resolveReaderControlCatalogDocumentFacts(fullCatalog, partialWindow, 5, 6, 3);
  assert.deepEqual(catalogFacts, {
    totalChapters: 7,
    readableChapterPosition: 3,
    catalogChapterCount: 10,
    catalogPosition: 6,
  });

  // When full catalog exists but chapter is missing or a volume header (catalogReadablePosition === -1),
  // readableChapterPosition must remain -1 rather than falling back to local-window readableTocPosition.
  const volumeHeaderFacts = resolveReaderControlCatalogDocumentFacts(fullCatalog, partialWindow, 5, 5, -1);
  assert.deepEqual(volumeHeaderFacts, {
    totalChapters: 7,
    readableChapterPosition: -1,
    catalogChapterCount: 10,
    catalogPosition: 5,
  });

  // Only when catalog === undefined does host fall back to local tocEntries counts/positions.
  const localFallbackFacts = resolveReaderControlCatalogDocumentFacts(undefined, partialWindow, 5, -1, -1);
  assert.deepEqual(localFallbackFacts, {
    totalChapters: 2,
    readableChapterPosition: 0,
    catalogChapterCount: 3,
    catalogPosition: -1,
  });

  assert.equal(
    resolveReaderDirectoryLocateOrdinal({
      entries: partialWindow,
      currentChapterIndex: 5,
      catalogChapterCount: catalogFacts.catalogChapterCount,
      catalogReadablePosition: catalogFacts.readableChapterPosition,
      catalogReadableChapterCount: catalogFacts.totalChapters,
    }),
    '4/7',
  );
  // Full catalog count without readable metadata refuses to display mismatched raw/window ratios.
  assert.equal(
    resolveReaderDirectoryLocateOrdinal({
      entries: partialWindow,
      currentChapterIndex: 5,
      catalogChapterCount: 10,
    }),
    '',
  );
  // Local fallback without catalog count displays readable local ordinal.
  assert.equal(
    resolveReaderDirectoryLocateOrdinal({
      entries: partialWindow,
      currentChapterIndex: 5,
    }),
    '1/2',
  );
  assert.equal(readableTocCount(partialWindow), 2);
  assert.equal(readableTocPosition(partialWindow, 5), 0);

  assert.equal(
    readerControlCanStepChapter(
      { chapterIndex: 5, readableChapterPosition: catalogFacts.readableChapterPosition, totalChapters: catalogFacts.totalChapters },
      partialWindow,
      1,
    ),
    true,
  );
  assert.equal(
    readerControlCanStepChapter(
      { chapterIndex: 5, readableChapterPosition: catalogFacts.readableChapterPosition, totalChapters: catalogFacts.totalChapters },
      partialWindow,
      -1,
    ),
    true,
  );
  assert.equal(
    readerControlCanStepChapter(
      { chapterIndex: 0, readableChapterPosition: 0, totalChapters: 7 },
      partialWindow,
      -1,
    ),
    false,
  );
  assert.equal(
    readerControlCanStepChapter(
      { chapterIndex: 12, readableChapterPosition: 6, totalChapters: 7 },
      partialWindow,
      1,
    ),
    false,
  );
});

test('createCurrentPageBookmark writes real current page offset via createPosition and preserves existing bookmarks', async (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-bookmark-test-'));
  t.after(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });
  const positionScope: RemoteReadingPositionScope = {
    sourceId: 'source-a',
    bookId: 'book-1',
    chapterIndex: 5,
    bodyVersion: 'body-v1',
    processingVersion: 'proc-v1',
  };
  const existingMark: LocalReadingBookmark = {
    time: 1001,
    chapterIndex: 5,
    chapterOffset: 412,
    chapterTitle: '第三章 原标题',
    bookText: '旧书签正文',
    positionScope,
  };
  let entries: LocalReadingTocEntry[] = [
    {
      index: 5,
      title: '第三章 原标题',
      displayTitle: '第3章 展示改写标题',
      downloadState: 'unknown',
      bookmarks: [existingMark],
    },
  ];

  const createdCalls: Array<Record<string, unknown>> = [];
  const deletedCalls: number[] = [];
  let lastHead: { operationId: string; sequence: number; payloadFingerprint: string } | null = null;
  let lastReceipt: {
    binding: { operationId: string; sequence: number; payloadFingerprint: string };
    phase: string;
    outcome: { action: string; result: Record<string, unknown> };
  } | null = null;
  const runtime = {
    filesDir: tempDir,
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
        if (lastReceipt !== null) {
          lastReceipt = { ...lastReceipt, phase: 'settled' };
        }
        return {
          data: {
            phase: 'settled',
            binding: lastHead,
          },
        };
      }
      if (method === 'bookmark.create') {
        createdCalls.push(params);
        const created: LocalReadingBookmark = {
          time: 2002,
          chapterIndex: Number(params['chapterIndex']),
          chapterOffset: Number(params['chapterPos']),
          chapterTitle: String(params['chapterName']),
          bookText: String(params['bookText']),
          positionScope,
        };
        entries = [{ ...entries[0], bookmarks: [...(entries[0].bookmarks ?? []), created] }];
        const bookmarkPayload = {
          time: 2002,
          bookName: String(params['bookName']),
          bookAuthor: String(params['bookAuthor']),
          chapterIndex: Number(params['chapterIndex']),
          chapterPos: Number(params['chapterPos']),
          chapterName: String(params['chapterName']),
          content: '',
          bookText: String(params['bookText']),
          positionScope: params['positionScope'],
        };
        const binding = {
          operationId: String(params['operationId']),
          sequence: Number(params['sequence']),
          payloadFingerprint: '0'.repeat(64),
        };
        lastHead = binding;
        lastReceipt = { binding, phase: 'committed', outcome: { action: 'create', result: { bookmark: bookmarkPayload } } };
        return {
          data: {
            bookmark: bookmarkPayload,
          },
        };
      }
      if (method === 'bookmark.delete') {
        deletedCalls.push(Number(params['time']));
        return { data: {} };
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
      if (method === 'bookmark.intent.pending') {
        return { data: {} };
      }
      return { data: {} };
    },
  };

  const intents = new BookmarkOperationIntentStore(runtime as never, () => true);
  const host = ReaderDirectoryHost.forRuntime(runtime as never, () => true, undefined, intents);
  assert.ok(host);
  const book = {
    sourceId: 'source-a',
    bookId: 'book-1',
    title: '测试书名',
    author: '作者',
  };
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

  let publishedEntries: LocalReadingTocEntry[] = entries;
  const operations = new ReaderDirectoryOperations({
    scene: () => scene as never,
    ownsRuntime: () => true,
    currentEntries: () => entries,
    replaceEntries: (next) => {
      entries = next;
      publishedEntries = next;
    },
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

  // Load with valid ReaderDirectoryBinding keys (`current`, `currentEntries`, `emitEntries`).
  await host.load({
    book,
    current: () => true,
    currentEntries: () => entries,
    emitEntries: (next) => {
      entries = next;
      publishedEntries = next;
    },
  });
  assert.equal(host.bookmarkWriteEnabled(), true);

  // Passing displayTitle instead of original chapterTitle must settle false without dispatching bookmark.create.
  let wrongTitleSettled: boolean | undefined;
  operations.createCurrentPageBookmark({
    chapterIndex: 5,
    chapterOffset: 412,
    chapterTitle: '第3章 展示改写标题',
    bookText: '当前阅读页摘录',
    positionScope,
    onSettled: (confirmed) => {
      wrongTitleSettled = confirmed;
    },
  });
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  assert.equal(wrongTitleSettled, false);
  assert.equal(createdCalls.length, 0);

  // Real current page with original chapterTitle writes chapterOffset > 0 without deleting existing bookmark.
  let okSettled: boolean | undefined;
  operations.createCurrentPageBookmark({
    chapterIndex: 5,
    chapterOffset: 412,
    chapterTitle: '第三章 原标题',
    bookText: '当前阅读页摘录',
    positionScope,
    onSettled: (confirmed) => {
      okSettled = confirmed;
    },
  });
  await new Promise<void>((resolve) => setTimeout(resolve, 20));

  assert.equal(okSettled, true);
  assert.equal(createdCalls.length, 1);
  assert.equal(deletedCalls.length, 0);
  assert.equal(createdCalls[0]['chapterIndex'], 5);
  assert.equal(createdCalls[0]['chapterPos'], 412);
  assert.equal(createdCalls[0]['chapterName'], '第三章 原标题');
  assert.equal(createdCalls[0]['bookText'], '当前阅读页摘录');
  assert.deepEqual(createdCalls[0]['positionScope'], positionScope);
  assert.equal(publishedEntries[0].bookmarks?.length, 2);
});

test('ReaderPageTurnController.createCurrentPageBookmark supports both paged and continuous modes without pending-anchor collision on scroll', () => {
  const renderState = new ReadingRenderState();
  const capturedRequests: Array<Record<string, unknown>> = [];
  const route = {
    sourceId: () => 'source-a',
    bookId: () => 'book-1',
    bookmarkIdentity: () => ({ sourceId: 'source-a', bookId: 'book-1' }),
    onCreateCurrentPageBookmark: (req: Record<string, unknown>) => {
      capturedRequests.push(req);
    },
    onTogglePageBookmark: () => undefined,
  };
  const controller = new ReaderPageTurnController(
    {
      route,
      renderState,
      shared: { transientFeedback: { show: () => undefined } },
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
      reprojectChapter: () => undefined,
    },
  );

  // 1) Paged mode
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode: 'page',
  };
  renderState.published.currentChapter = {
    sourceId: 'source-a',
    bookId: 'book-1',
    chapterIndex: 3,
    chapterTitle: '第四章 翻页原名',
    bodyVersion: 'body-1',
    processingVersion: 'proc-1',
    content: '翻页正文首段内容',
  } as never;
  renderState.published.currentPage = {
    startScalar: 120,
    endScalar: 240,
    fragments: [{ id: 'p1', text: '翻页正文首段内容', isParagraphStart: true, startScalar: 120, endScalar: 240 }],
  } as never;

  assert.equal(renderState.pageBookmarkEnabled(route as never), true);
  assert.equal(renderState.pageBookmarkStatus(route as never), 'empty');
  controller.createCurrentPageBookmark();
  assert.equal(capturedRequests.length, 1);
  assert.equal(capturedRequests[0]['chapterIndex'], 3);
  assert.equal(capturedRequests[0]['chapterOffset'], 120);
  assert.equal(capturedRequests[0]['chapterTitle'], '第四章 翻页原名');
  assert.equal(capturedRequests[0]['bookText'], '翻页正文首段内容');
  assert.equal(renderState.bookmarkPendingAt(renderState.bookmarkFeedbackAnchor(route as never)), true);
  assert.equal(renderState.pageBookmarkEnabled(route as never), false);
  (capturedRequests[0]['onSettled'] as (ok: boolean) => void)(true);
  assert.equal(renderState.published.bookmarkPendingAnchor, '');
  assert.equal(renderState.pageBookmarkEnabled(route as never), true);

  // 2) Continuous scroll mode (`currentPage === undefined`)
  renderState.chrome.readerSettingsSnapshot = {
    ...renderState.chrome.readerSettingsSnapshot,
    navigationMode: 'continuous',
  };
  renderState.published.currentPage = undefined;
  const f1 = { id: 'c0', text: '首段不在视口', isParagraphStart: true, startScalar: 0, endScalar: 300 };
  const f2 = { id: 'c1', text: '连续滚动可见正文', isParagraphStart: true, startScalar: 300, endScalar: 600 };
  const f3 = { id: 'c2', text: '第二段可见正文', isParagraphStart: true, startScalar: 600, endScalar: 900 };
  renderState.published.continuousProjection.commit(
    {
      sourceId: 'source-a',
      bookId: 'book-1',
      chapterIndex: 3,
      chapterTitle: '第四章 翻页原名',
      contentVersion: 'cv-1',
    } as never,
    [f1, f2, f3],
    412,
    () => 'geom-1',
  );
  renderState.published.continuousProjection.admitVisibleRange(1, 2, 0.373);
  renderState.published.continuousVisibleScalar = 412;

  assert.equal(renderState.continuousActive(), true);
  assert.equal(renderState.pageBookmarkEnabled(route as never), true);
  assert.equal(renderState.pageBookmarkStatus(route as never), 'empty');

  controller.createCurrentPageBookmark();
  assert.equal(capturedRequests.length, 2);
  const continuousReq = capturedRequests[1];
  assert.equal(continuousReq['chapterIndex'], 3);
  assert.equal(continuousReq['chapterOffset'], 412);
  assert.equal(continuousReq['chapterTitle'], '第四章 翻页原名');
  assert.equal(continuousReq['bookText'], '连续滚动可见正文 第二段可见正文');
  const pendingAnchor = renderState.bookmarkFeedbackAnchor(route as never);
  assert.equal(pendingAnchor, 'source-a:book-1:3:c:412:900');
  assert.equal(renderState.bookmarkPendingAt(pendingAnchor), true);

  // Scrolling to a new scalar changes anchor cleanly so new viewport is not locked out by old pending anchor.
  renderState.published.continuousProjection.admitVisibleRange(2, 2, 0.5);
  renderState.published.continuousVisibleScalar = 750;
  const scrolledAnchor = renderState.bookmarkFeedbackAnchor(route as never);
  assert.notEqual(scrolledAnchor, pendingAnchor);
  assert.equal(renderState.bookmarkPendingAt(scrolledAnchor), false);
  assert.equal(renderState.pageBookmarkEnabled(route as never), true);

  // Settling the original continuous write does not clobber pending state if anchor changed, or clears if matching.
  renderState.published.continuousProjection.admitVisibleRange(1, 2, 0.373);
  renderState.published.continuousVisibleScalar = 412;
  (continuousReq['onSettled'] as (ok: boolean) => void)(true);
  assert.equal(renderState.published.bookmarkPendingAnchor, '');
});

test('appearance lineHeight 0.08 steps format distinctly with toFixed(2), theme scheme gates day/night, and auto-page lock policy holds', () => {
  const base: ReaderAppearanceSnapshot = {
    version: 4,
    appThemeMode: 'system',
    activeTheme: 'warm',
    dayTheme: 'warm',
    nightTheme: 'warmNight',
    font: 'serif',
    customFont: undefined,
    fontOrder: READER_APPEARANCE_DEFAULT_FONT_ORDER.slice(),
    fontSize: 20,
    lineHeightMultiplier: 1.76,
    paragraphSpacing: 12,
    letterSpacing: 0,
    indent: 'firstLine',
    alignment: 'justify',
    pageMarginOffset: 0,
  };
  assert.equal(formatReaderAppearanceMetricValue(base, 'lineHeightMultiplier'), '1.76');
  const stepped = stepReaderAppearanceMetric(base, 'lineHeightMultiplier', 1);
  assert.equal(formatReaderAppearanceMetricValue(stepped, 'lineHeightMultiplier'), '1.84');
  assert.notEqual(
    formatReaderAppearanceMetricValue(base, 'lineHeightMultiplier'),
    formatReaderAppearanceMetricValue(stepped, 'lineHeightMultiplier'),
  );

  assert.equal(findReaderTheme('warm')?.scheme, 'day');
  assert.equal(findReaderTheme('warmNight')?.scheme, 'night');
  assert.equal(findReaderTheme('green')?.scheme, 'day');
  assert.equal(findReaderTheme('greenNight')?.scheme, 'night');

  assert.equal(readerControlAutoPageTimerEditable('stopped', true), true);
  assert.equal(readerControlAutoPageTimerEditable('running', true), false);
  assert.equal(readerControlAutoPageTimerEditable('paused', true), false);
});

test('TTS delete confirmation state machine enforces busy lock, cancel cleanup, and engine refresh sync', () => {
  const engineA = {
    id: 101,
    name: 'TTS A',
    url: 'https://tts.example.test/a',
    readerProfile: '{}',
    lastUpdateTime: 1000,
  };
  const engineB = {
    id: 202,
    name: 'TTS B',
    url: 'https://tts.example.test/b',
    readerProfile: '{}',
    lastUpdateTime: 2000,
  };

  // Opening delete confirmation resets prior message and targets engineA.
  const opened = requestTtsDeleteConfirmation(false, true, engineA);
  assert.deepEqual(opened, { candidate: engineA, message: '' });
  assert.equal(requestTtsDeleteConfirmation(true, true, engineA), undefined);
  assert.equal(requestTtsDeleteConfirmation(false, false, engineA), undefined);

  // Confirm admission checks accepts, !busy, and candidate presence.
  assert.equal(admitTtsDeleteConfirm({ candidate: engineA, busy: false, message: '' }, true), engineA);
  assert.equal(admitTtsDeleteConfirm({ candidate: engineA, busy: true, message: '' }, true), undefined);
  assert.equal(admitTtsDeleteConfirm({ candidate: engineA, busy: false, message: '' }, false), undefined);

  // Cancelling while busy is ignored; cancelling when idle after an error clears both candidate and stale error.
  assert.deepEqual(
    cancelTtsDeleteConfirmation({ candidate: engineA, busy: true, message: 'deleting' }),
    { candidate: engineA, message: 'deleting' },
  );
  assert.deepEqual(
    cancelTtsDeleteConfirmation({ candidate: engineA, busy: false, message: '网络删除失败' }),
    { candidate: undefined, message: '' },
  );

  // Syncing refreshed engine list clears candidate if missing when idle, keeps it if busy or present.
  assert.deepEqual(
    syncTtsDeleteCandidate({ candidate: engineA, busy: false, message: '旧错误' }, [engineB]),
    { candidate: undefined, message: '' },
  );
  assert.deepEqual(
    syncTtsDeleteCandidate({ candidate: engineA, busy: true, message: '' }, [engineB]),
    { candidate: engineA, message: '' },
  );
  assert.deepEqual(
    syncTtsDeleteCandidate({ candidate: engineA, busy: false, message: 'err' }, [engineA, engineB]),
    { candidate: engineA, message: 'err' },
  );
});

test('real ReaderControlDirectorySession + ReaderPlaybackAndControlController cold-start openControl & setControlPage publish before loadBookmarks and avoid double-prepare', async () => {
  const chromeState = {
    controlSession: createReaderControlSessionState(),
    controlOpenRevision: 0,
    controlClosing: false,
    controlModuleVisit: 0,
  };
  const renderState = {
    chrome: chromeState,
    overlay: { sessionLaunch: undefined },
    published: { mounted: true, lifecycleGeneration: 1 },
    controlInputEnabled: () => true,
    pageInteractionEnabled: () => true,
  };

  const timeline: string[] = [];
  let controller!: InstanceType<typeof ReaderPlaybackAndControlController>;

  const directoryOps = new ReaderControlDirectoryOperationsHost(
    {
      parentEntries: () => [],
      publishEntriesRevision: () => undefined,
      tocEntries: () => [{ index: 0, title: '第一章', downloadState: 'unknown' }],
      catalogPending: () => false,
      catalogNavigation: () => undefined,
      readingToc: () => [{ index: 0, title: '第一章', downloadState: 'unknown' }],
      hydrateCatalog: async () => undefined,
      contentMetrics: () => undefined,
      chapterWindow: { applyEntries: () => undefined } as never,
      chapter: () => undefined,
      chapterMap: () => undefined,
      currentChapterIndex: () => 0,
      adjacentChapter: () => undefined,
      isKnownChapter: () => true,
    } as never,
    {
      scope: () => ({ lifecycleToken: 1, selectionToken: 1, sourceId: 'local', bookId: 'book-1' } as never),
      mounted: () => true,
      exiting: () => false,
      active: (lifecycle: number) => lifecycle === 1,
      selectionActive: () => true,
      nextSelection: () => 1,
      session: () => chromeState.controlSession,
      visualSession: () => chromeState.controlSession,
      controlVisible: () => readerControlHostVisible(chromeState.controlSession),
      controlInputEnabled: () => true,
      controlClosing: () => false,
      openRevision: () => chromeState.controlOpenRevision,
      moduleVisit: () => chromeState.controlModuleVisit,
      foreground: () => true,
      windowChromeActive: () => true,
      uiContext: () => ({} as never),
    },
    {
      message: () => '',
      read: async () => {
        const visible = readerControlHostVisible(chromeState.controlSession);
        const dirOpen = directoryOps.directoryOpen();
        timeline.push(`bookmarkRead:visible=${visible}:rev=${chromeState.controlOpenRevision}:dirOpen=${dirOpen}`);
        assert.equal(visible, true);
        assert.equal(chromeState.controlOpenRevision, 1);
        assert.equal(dirOpen, true);
      },
      publishFailed: () => undefined,
      reconcileChangedMarkers: () => undefined,
    },
    {
      gateway: () => ({} as never),
      yieldPrefetchForDownload: () => undefined,
      downloadBook: () => undefined,
      downloadChapter: () => undefined,
      clearChapterEndTimer: () => undefined,
      prepareSelection: () => false,
    },
    {} as never,
  );

  let windowOwned = false;
  let suspends = 0;
  const nativeWrites: unknown[] = [];
  const controlDirectory = new ReaderControlDirectorySession(chromeState.controlSession, {
    publish: (session) => {
      timeline.push(`publish:visible=${readerControlHostVisible(session)}:page=${readerControlHostPage(session)}:rev=${chromeState.controlOpenRevision}`);
      chromeState.controlSession = session;
      windowOwned = readerControlHostVisible(session);
    },
    applyWindowPolicy: () => undefined,
    geometry: () => ({
      invalidateBackdrop: () => undefined,
      hideKeyboardIfVisible: () => undefined,
      dismissTemporaryLayers: () => undefined,
    } as never),
    cancelAutomaticStart: () => undefined,
    scheduleSpeechFollow: () => undefined,
    publishClosing: (closing) => {
      chromeState.controlClosing = closing;
    },
    windowOwnedByControl: () => windowOwned,
    preparation: () => ({
      suspend: () => { suspends += 1; },
      drain: () => undefined,
    }),
    search: () => ({
      retirePresentation: () => false,
      cancel: () => undefined,
    } as never),
    bumpSearchRevision: () => undefined,
    replace: () => ({ advancePanel: () => undefined } as never),
    preparePage: (page) => {
      timeline.push(`preparePage:${page}:visible=${readerControlHostVisible(chromeState.controlSession)}`);
      controller.prepareControlPage(page);
    },
    resetSearch: () => undefined,
    canResumeReading: () => true,
    resumeAutomatic: () => undefined,
  });

  // Connect real nativeWrite listener to verify synchronous admit precedes nativeWrite without double-admit.
  const disconnect = controlDirectory.connect((written) => {
    nativeWrites.push(written);
  });

  const ctx = {
    route: {
      sourceId: () => 'local',
      bookId: () => 'book-1',
      bookTitle: () => '测试书籍',
      reduceMotion: () => true,
      sourceSwitchPresentationVisible: () => false,
    },
    renderState,
    shared: {
      controlDirectory,
      directoryOps,
      replaceRuntime: {},
      replacePanel: { open: () => undefined, prepare: () => undefined },
    },
  };

  controller = new ReaderPlaybackAndControlController(
    ctx as never,
    {
      prepareControlOpen: () => ({ intercepted: false, capsuleOrigin: undefined }),
      cancel: () => undefined,
    } as never,
    { beginControlOpen: () => true } as never,
    () => timeline.push('syncChrome'),
    () => undefined,
    () => undefined,
  );

  // Cold-start openControl('moduleDirectory')
  controller.openControl('moduleDirectory');
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(chromeState.controlOpenRevision, 1);
  assert.equal(controlDirectory.visitRevision(), 1);
  assert.equal(readerControlHostVisible(chromeState.controlSession), true);
  assert.equal(suspends >= 1, true);
  assert.equal(nativeWrites.length, 1);
  assert.equal(timeline[0], 'publish:visible=true:page=moduleDirectory:rev=1');
  assert.equal(timeline.filter((item) => item.startsWith('preparePage:moduleDirectory')).length, 1);
  const bookmarkReads = timeline.filter((entry) => entry.startsWith('bookmarkRead:'));
  assert.deepEqual(bookmarkReads, ['bookmarkRead:visible=true:rev=1:dirOpen=true']);

  // Calling admit() again with the exact same session must be an idempotent no-op.
  controlDirectory.admit(chromeState.controlSession);
  assert.equal(timeline.filter((item) => item.startsWith('publish:')).length, 1);

  // setControlPage('home') increments visit to 2; setControlPage('moduleDirectory') increments visit to 3 and prepares once.
  timeline.length = 0;
  controller.setControlPage('home');
  controller.setControlPage('moduleDirectory');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(controlDirectory.visitRevision(), 3);
  assert.equal(timeline.filter((item) => item.startsWith('preparePage:moduleDirectory')).length, 1);
  assert.equal(timeline.filter((entry) => entry.startsWith('bookmarkRead:')).length, 1);

  disconnect();
});
