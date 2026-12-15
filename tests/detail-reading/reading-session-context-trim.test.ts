import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

test('U01: ReadingRenderState and ReaderPageGeometryHost operate cleanly with trimmed ReadingSessionRoute omitting all 13 dead fields', async () => {
  const hooks = registerStrictHarmonyHooks({
    specifiers: {
      '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
      '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
      '@kit.ArkUI': STRICT_ARKUI_WINDOW_METRICS_STUB,
      '@ohos.arkui.UIContext': `export class UIContext {} ${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
      '@ohos.arkui.node': STRICT_ARKUI_FRAME_CALLBACK_STUB,
    },
    suffixes: READING_COMMON_SUFFIXES,
    loadEts: true,
    stripEtsDecorators: true,
  });
  try {
    const {
      ReadingChromeState,
      ReadingOverlayState,
      ReadingPageTurnState,
      ReadingRenderState,
      ReadingSessionState,
    } = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
    const { ReaderPageGeometryHost } = await import('../../entry/src/main/ets/features/reading/ui/ReaderPageGeometryHost.ets');

    const renderState = new ReadingRenderState(
      new ReadingChromeState(),
      new ReadingPageTurnState(),
      new ReadingOverlayState(),
      new ReadingSessionState(),
    );
    renderState.chrome.viewportWidth = 390;
    renderState.chrome.viewportHeight = 844;
    renderState.session.mounted = true;

    const trimmedRoute = {
      sourceId: () => 'local',
      bookId: () => 'book-u01',
      bookKind: () => 'txt',
      bookTitle: () => 'U01 Trim',
      bookAuthor: () => 'Author',
      bookCoverUrl: () => '',
      sourceName: () => 'Local',
      totalChapters: () => 10,
      remoteSession: () => undefined,
      remoteBookSeed: () => undefined,
      expandedLayout: () => false,
      paneWidthHint: () => 390,
      paneHeightHint: () => 844,
      appForeground: () => true,
      windowChromeActive: () => true,
      windowChromeOverlayActive: () => false,
      interactionBlocked: () => false,
      controlObscured: () => false,
      reduceMotion: () => false,
      readerAppScheme: () => 'day',
      sharedAppearanceRevision: () => 0,
      readerWindowMetricsRevision: () => 0,
      smartGestureSettings: () => ({ enabled: false }),
      sourceSwitchTransactionId: () => undefined,
      sourceSwitchFailureMessage: () => '',
      sourceSwitchRollbackInFlight: () => false,
      sourceSwitchCompletion: () => undefined,
      sourceSwitchCompletionVisible: () => false,
      sourceSwitchPresentationVisible: () => false,
      requestedChapterIndex: () => undefined,
      requestedBookmarkAnchor: () => undefined,
      bookmarkIdentity: () => ({ sourceId: 'local', bookId: 'book-u01' }),
      chapterStartBookmarkCreationEnabled: () => false,
      bookmarkLoadMessage: () => '',
      bookmarkRecovery: () => ({ bookmarks: { visible: false, generation: 0 }, offline: { visible: false, generation: 0 }, presentationId: '' }),
      directoryEntries: () => [],
      offlineBookOperationActive: () => false,
      isReaderIdentityCurrent: () => true,
      matchesReaderIdentity: (s: string, b: string) => s === 'local' && b === 'book-u01',
      externalInputCurrent: () => true,
      uiContext: () => ({
        px2vp: (v: number) => v,
        vp2px: (v: number) => v,
        fp2px: (v: number) => v,
        getMeasureUtils: () => ({
          measureTextSize: ({ textContent }: { textContent: string }) => ({ width: textContent.length * 10, height: 18 }),
          measureText: ({ textContent }: { textContent: string }) => textContent.length * 10,
        }),
      }),
      chapterSelectionToken: () => 1,
      advanceChapterSelectionToken: () => 2,
      entryPresentationProvider: () => undefined,
      registerExit: () => undefined,
      positionContextForScope: () => undefined,
      resolveSourceSwitchTransactionId: async () => undefined,
      onRemoteSessionReady: () => {},
      onDirectoryProjectionChanged: () => {},
      onChapterCommitted: () => {},
      onOpenBookInfo: () => {},
      onDeleteBookmarks: () => {},
      onCreateChapterStartBookmark: () => {},
      onCreateCurrentPageBookmark: () => {},
      onTogglePageBookmark: () => {},
      onReadingReady: () => {},
      onReadingCommitted: () => {},
      confirmChapterPay: async () => false,
      onReadingFailure: () => {},
      hasPrefetchListener: () => false,
      publishPrefetchActivity: () => {},
      onSwitchSource: () => {},
      onRollbackReaderTarget: () => {},
      onReconcileBookmarks: () => {},
      onContinueBookmarks: () => {},
      onReconcileOffline: () => {},
      onContinueOffline: () => {},
      onExit: () => {},
    };

    assert.equal(renderState.controlInputEnabled(trimmedRoute as never), true);
    assert.equal(renderState.pageInteractionEnabled(trimmedRoute as never), true);
    assert.equal(renderState.pageBookmarkEnabled(trimmedRoute as never), false);

    const geometry = new ReaderPageGeometryHost();
    const layout = geometry.progressLayout(renderState.chrome, trimmedRoute as never, {
      ready: true,
      revision: 0,
      densityPixels: 3,
      systemFontScale: 1,
      windowRect: { left: 0, top: 0, width: 390, height: 844 },
      statusBarHeight: 44,
      statusBarRect: { left: 0, top: 0, width: 390, height: 44 },
      statusBarCutoutRect: { left: 0, top: 0, width: 0, height: 0 },
      systemInsets: { top: 44, right: 0, bottom: 28, left: 0 },
      cutoutInsets: { top: 0, right: 0, bottom: 0, left: 0 },
      gestureInsets: { top: 0, right: 0, bottom: 28, left: 0 },
      navigationInsets: { top: 0, right: 0, bottom: 28, left: 0 },
      foldable: false,
      foldStatus: 0,
    } as never);
    assert.ok(layout.viewportWidth > 0 && layout.viewportHeight > 0);
  } finally {
    hooks.deregister();
  }
});
