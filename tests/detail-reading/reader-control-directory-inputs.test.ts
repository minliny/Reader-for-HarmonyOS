import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_ARKUI_FRAME_CALLBACK_STUB,
  STRICT_ARKUI_WINDOW_METRICS_STUB,
  STRICT_BASIC_SERVICES_DEVICE_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    ...READING_COMMON_SPECIFIERS,
    '@kit.ArkUI': `${STRICT_ARKUI_WINDOW_METRICS_STUB}\n${STRICT_ARKUI_FRAME_CALLBACK_STUB}`,
    '@kit.BasicServicesKit': STRICT_BASIC_SERVICES_DEVICE_STUB,
    '@ohos.animator': 'export class AnimatorResult {}',
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}) };',
    '@ohos.vibrator': 'export default { startVibration: async () => undefined };',
    '../../../app/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { systemFontScale: 1.25 }; } }',
  },
  suffixes: {
    ...READING_COMMON_SUFFIXES,
    '/ReaderControlPanelHost': `
      export class ReaderControlPanelFrame {
        constructor(facts) {
          this.geometry = facts.geometry;
          this.launch = facts.launch;
          this.document = facts.document;
          this.preferences = facts.preferences;
          this.playback = facts.playback;
        }
      }
      export class ReaderControlPanel {}
    `,
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:' && parsed.pathname.endsWith('/ReaderControlDirectoryHost.ets')) {
      let source = readFileSync(fileURLToPath(parsed), 'utf8');
      source = source.replace(
        /@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
        '',
      );
      source = source.replace(
        /@Component\s+export\s+struct\s+ReaderControlDirectoryHost/,
        'export class ReaderControlDirectoryHost',
      );
      return {
        format: 'module',
        source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

const {
  ReaderControlDirectorySession,
  readerControlFrame,
  readerControlIntent,
} = await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryHost.ets');
const {
  ReadingRenderState,
} = await import('../../entry/src/main/ets/features/reading/ui/ReadingRenderState.ets');
const {
  advanceReaderControlSession,
  createReaderControlSessionState,
  openReaderControlSession,
} = await import('../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts');
const {
  createReaderTtsState,
} = await import('../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts');

hooks.deregister();

const hiddenTtsState = createReaderTtsState(false);

function visibleControlSession() {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  return advanceReaderControlSession(opened, 1, opened.epoch);
}

function createRenderState(controlSession: unknown) {
  const renderState = new ReadingRenderState();
  renderState.chrome.viewportWidth = 390;
  renderState.chrome.viewportHeight = 844;
  renderState.chrome.chapterTitle = '第二章 起航';
  renderState.chrome.controlSession = controlSession as never;
  renderState.chrome.tocEntries = [
    { index: 0, title: '第一章', navigable: true },
    { index: 1, title: '第二章', navigable: true },
  ];
  renderState.session.mounted = true;
  renderState.published.mounted = true;
  renderState.published.activeChapterIndex = 1;
  renderState.published.currentChapter = { chapterIndex: 1, chapterTitle: '第二章 起航' } as never;
  renderState.published.currentPage = { startScalar: 0, endScalar: 100 } as never;
  return renderState;
}

function createHarness() {
  const calls: unknown[][] = [];
  const routeState = {
    scheme: 'day',
    sourceId: 'remote-1',
    bookId: 'book-42',
    sourceName: '远程书源',
    bookTitle: '测试书名',
    reduceMotion: false,
    controlObscured: false,
    interactionBlocked: false,
    appForeground: true,
    windowChromeActive: true,
    externalInputCurrent: true,
    offline: false,
    bookmarkMessage: '',
    chapterStartBookmark: true,
    metricsRevision: 7,
    bookmarkIdentity: { sourceId: 'remote-1', bookId: 'book-42' },
    bookmarkRecovery: {
      bookmarks: { visible: false, generation: 0 },
      offline: { visible: false, generation: 0 },
      presentationId: '',
    },
  };
  const route = {
    readerAppScheme: () => routeState.scheme,
    readerWindowMetricsRevision: () => routeState.metricsRevision,
    reduceMotion: () => routeState.reduceMotion,
    controlObscured: () => routeState.controlObscured,
    interactionBlocked: () => routeState.interactionBlocked,
    appForeground: () => routeState.appForeground,
    windowChromeActive: () => routeState.windowChromeActive,
    externalInputCurrent: () => routeState.externalInputCurrent,
    bookmarkIdentity: () => routeState.bookmarkIdentity,
    bookmarkRecovery: () => routeState.bookmarkRecovery,
    sourceId: () => routeState.sourceId,
    bookId: () => routeState.bookId,
    sourceName: () => routeState.sourceName,
    bookTitle: () => routeState.bookTitle,
    chapterStartBookmarkCreationEnabled: () => routeState.chapterStartBookmark,
    bookmarkLoadMessage: () => routeState.bookmarkMessage,
    offlineBookOperationActive: () => routeState.offline,
    totalChapters: () => 2,
    onOpenBookInfo: () => {
      calls.push(['openBookInfo']);
      return 'opened';
    },
    onDeleteBookmarks: (times: number[]) => {
      calls.push(['deleteBookmarks', times]);
    },
    onCreateChapterStartBookmark: (request: unknown) => {
      calls.push(['createChapterStartBookmark', request]);
    },
  };
  const sharedState = {
    theme: {
      ink: '#1D1B18',
      muted: '#6E695F',
      primary: '#2F6F4E',
      panel: '#F8F5EE',
      panelSoft: '#EFEAE0',
      line: '#D8D1C5',
      lineStrong: '#BFB7A8',
    },
    layoutRevision: -1,
    layoutObject: undefined as object | undefined,
    brightnessAutomatic: true,
    auto: { status: 'stopped', speedSeconds: 8, remainingSeconds: 8, awaitingPageCommit: false },
    autoConfig: { timerMinutes: 15, timerSeconds: 0, speedSeconds: 8, followHighlight: false },
  };
  const shared = {
    pageGeometry: {
      sessionLayout: (_chrome: unknown, _route: unknown, metrics: { systemFontScale: number }) => {
        calls.push(['sessionLayout', metrics.systemFontScale]);
        return { systemFontScale: metrics.systemFontScale };
      },
    },
    controlGeometry: {
      panelTheme: (scheme: string) => {
        calls.push(['panelTheme', scheme]);
        return sharedState.theme;
      },
      layout: (revision: number) => {
        if (sharedState.layoutRevision !== revision) {
          sharedState.layoutRevision = revision;
          sharedState.layoutObject = { revision };
        }
        return sharedState.layoutObject;
      },
      onTemporaryLayerChanged: (active: boolean, layer: unknown) => {
        calls.push(['temporaryLayer', active, layer]);
        return 'temporary';
      },
      invalidateBackdrop: () => {
        calls.push(['invalidateBackdrop']);
        return 'invalidated';
      },
      acceptBackdropRegions: (regions: unknown, ready: boolean) => {
        calls.push(['backdropRegions', regions, ready]);
        return 'accepted';
      },
    },
    directoryOps: {
      selection: { ticket: undefined as { controlOpenRevision: number; targetChapterIndex: number } | undefined },
      catalogPosition: () => 4,
      catalogReadablePosition: () => 3,
      publication: { revision: 1 },
      loadBookmarks: () => {
        calls.push(['loadBookmarks']);
        return 'loaded';
      },
      requestDownload: (chapterIndex?: number) => {
        calls.push(['requestDownload', chapterIndex]);
        return 'download';
      },
      selectChapter: (chapterIndex: number) => {
        calls.push(['selectChapter', chapterIndex]);
        return true;
      },
      selectNavigationTarget: (chapterIndex: number, offset: number, scope: unknown, proof: unknown) => {
        calls.push(['selectNavigationTarget', chapterIndex, offset, scope, proof]);
        return true;
      },
      selectBookmarkAnchor: (chapterIndex: number, offset: number, scope: unknown) => {
        calls.push(['selectBookmarkAnchor', chapterIndex, offset, scope]);
        return true;
      },
      step: (delta: number) => {
        calls.push(['step', delta]);
        return delta;
      },
      seek: (percent: number) => {
        calls.push(['seek', percent]);
        return percent;
      },
    },
    autoPage: {
      snapshot: (revision: number) => {
        calls.push(['autoSnapshot', revision]);
        return sharedState.auto;
      },
      configurationAt: (revision: number) => {
        calls.push(['autoConfig', revision]);
        return sharedState.autoConfig;
      },
      setSessionTimer: (minutes: number, seconds: number) => {
        calls.push(['autoTimer', minutes, seconds]);
        return true;
      },
      setFollowHighlight: (enabled: boolean) => {
        calls.push(['autoFollow', enabled]);
        return true;
      },
    },
    brightnessSession: {
      automatic: () => sharedState.brightnessAutomatic,
      setManual: (percent: number) => {
        calls.push(['brightnessManual', percent]);
        return true;
      },
      toggleAutomatic: () => {
        calls.push(['brightnessAuto']);
        return true;
      },
      cancel: () => {
        calls.push(['brightnessCancel']);
        return 'cancelled';
      },
    },
    quickSearchPublication: { revision: 2 },
    replacePanel: {
      reload: (force: boolean, operationId?: string) => {
        calls.push(['reload', force, operationId]);
        return Promise.resolve();
      },
      save: (draft: unknown) => {
        calls.push(['save', draft]);
        return Promise.resolve();
      },
      toggle: (rule: unknown, value: boolean) => {
        calls.push(['toggle', rule, value]);
        return Promise.resolve();
      },
      delete: (rule: unknown) => {
        calls.push(['deleteRule', rule]);
        return Promise.resolve();
      },
      preview: () => {
        calls.push(['preview']);
        return Promise.resolve('preview');
      },
    },
    controlDirectory: {
      admitVisual: (session: unknown) => {
        calls.push(['admitVisual', session]);
        return 'visual';
      },
    },
  };
  const renderState = createRenderState(visibleControlSession());
  const inputs = {
    renderState,
    route: route as never,
    shared: shared as never,
    localSourceId: 'local',
  };
  return { calls, route, routeState, shared, sharedState, renderState, inputs };
}

test('readerControlFrame reads layout, permissions and document facts through live narrow inputs', () => {
  const harness = createHarness();
  const { inputs, renderState, routeState, sharedState, calls } = harness;
  const frame = readerControlFrame(inputs as never, undefined, hiddenTtsState);

  assert.equal(frame.geometry.directSheet, true);
  assert.equal(frame.geometry.fixedIsland, true);
  assert.equal(frame.geometry.allowsTextSelection, true);
  assert.equal(frame.geometry.fontScale, 1.25);
  assert.equal(frame.geometry.inputEnabled, true);
  assert.equal(frame.geometry.openRevision, renderState.chrome.controlOpenRevision);
  assert.equal(frame.geometry.theme, sharedState.theme);
  assert.equal(frame.geometry.layout, sharedState.layoutObject);
  assert.equal(frame.document.bookTitle, '测试书名');
  assert.equal(frame.document.chapterTitle, '第二章 起航');
  assert.deepEqual(frame.document.source, { id: 'remote-1', bookId: 'book-42', name: '远程书源' });
  assert.equal(frame.document.progressPercent, 50);
  assert.equal(frame.document.bookmarks.pageStatus, 'empty');
  assert.equal(frame.document.bookmarks.pageEnabled, true);
  assert.deepEqual(frame.document.catalog.defaultEntries, []);
  assert.equal(frame.document.totalChapters, 2);
  assert.equal(frame.document.readableChapterPosition, 1);
  assert.equal(frame.document.catalog.chapterCount, 2);
  assert.equal(frame.document.catalog.position, 4);
  assert.equal(frame.document.download.chapterEnabled, true);
  assert.equal(frame.document.download.bookEnabled, true);
  assert.equal(frame.document.download.bookActive, false);
  assert.equal(frame.preferences.brightness.automatic, true);
  assert.equal(frame.preferences.conversion.identity, 'remote-1:book-42');
  assert.equal(frame.playback.automatic.speedSeconds, 8);
  assert.equal(frame.playback.automatic.timerSummary, '15:00');
  assert.ok(calls.some((call) => call[0] === 'sessionLayout' && call[1] === 1.25));
  assert.ok(calls.some((call) => call[0] === 'panelTheme' && call[1] === 'day'));

  // Mutating the same referenced state updates the next frame without rebuilding inputs.
  renderState.chrome.chapterTitle = '第三章 新程';
  routeState.bookTitle = '更新后的书名';
  routeState.scheme = 'night';
  routeState.metricsRevision = 8;
  sharedState.theme = { ...sharedState.theme, primary: '#AA5500' };
  const updated = readerControlFrame(inputs as never, frame, hiddenTtsState);
  assert.notEqual(updated, frame);
  assert.notEqual(updated.document, frame.document);
  assert.equal(updated.document.catalog.defaultEntries, frame.document.catalog.defaultEntries);
  assert.equal(updated.document.chapterTitle, '第三章 新程');
  assert.equal(updated.document.bookTitle, '更新后的书名');
  assert.equal(updated.geometry.theme.primary, '#AA5500');
  assert.equal(updated.geometry.layout, sharedState.layoutObject);
  assert.equal((updated.geometry.layout as { revision: number }).revision, 8);

  // Unchanged facts reuse the previous frame object.
  assert.equal(readerControlFrame(inputs as never, updated, hiddenTtsState), updated);

  // Catalog navigation facts replace the local-window fallback when available.
  renderState.published.catalogNavigation = {
    readableChapterCount: 100,
    chapterCount: 120,
  } as never;
  const catalogFrame = readerControlFrame(inputs as never, updated, hiddenTtsState);
  assert.equal(catalogFrame.document.totalChapters, 100);
  assert.equal(catalogFrame.document.readableChapterPosition, 3);
  assert.equal(catalogFrame.document.catalog.chapterCount, 120);
  assert.equal(catalogFrame.document.catalog.position, 4);

  // Without catalog navigation the frame falls back to the loaded local entries.
  renderState.published.catalogNavigation = undefined;
  const fallbackFrame = readerControlFrame(inputs as never, catalogFrame, hiddenTtsState);
  assert.equal(fallbackFrame.document.totalChapters, 2);
  assert.equal(fallbackFrame.document.readableChapterPosition, 1);
  assert.equal(fallbackFrame.document.catalog.chapterCount, 2);
});

test('directory row feedback follows the admitted chapter through retained rendering until its receipt or failure', () => {
  const { inputs, renderState, shared } = createHarness();
  const capture = (previous?: ReturnType<typeof readerControlFrame>) => readerControlFrame(inputs as never, previous, hiddenTtsState);
  const opening = capture();
  assert.equal(opening.document.pendingChapterIndex, -1);
  shared.directoryOps.selection.ticket = { controlOpenRevision: renderState.chrome.controlOpenRevision, targetChapterIndex: 17 };
  const pending = capture(opening);
  assert.equal(pending.document.chapterSelectionPending, true);
  assert.equal(pending.document.pendingChapterIndex, 17);
  assert.equal(pending.document.chapterIndex, opening.document.chapterIndex, 'the old body remains active while the target loads');
  renderState.published.activeChapterIndex = 17;
  const beforeReceipt = capture(pending);
  assert.equal(beforeReceipt.document.pendingChapterIndex, 17);
  shared.directoryOps.selection.ticket = undefined;
  assert.equal(capture(beforeReceipt).document.pendingChapterIndex, -1);
  shared.directoryOps.selection.ticket = { controlOpenRevision: renderState.chrome.controlOpenRevision, targetChapterIndex: 18 };
  renderState.session.phase = 'failed';
  const failed = capture();
  assert.equal(failed.document.chapterSelectionPending, false);
  assert.equal(failed.document.pendingChapterIndex, -1);
});

test('ReaderControlDirectorySession builds and caches frames from the narrow inputs and cancels automatic start on visible control', () => {
  const harness = createHarness();
  const events: string[] = [];
  const lifecycle = {
    publish: (session: unknown) => {
      events.push(`publish:${String(session !== undefined)}`);
    },
    applyWindowPolicy: () => {
      events.push('applyWindowPolicy');
    },
    geometry: () => ({
      invalidateBackdrop: () => undefined,
      hideKeyboardIfVisible: () => undefined,
      dismissTemporaryLayers: () => undefined,
    }),
    cancelAutomaticStart: () => {
      events.push('cancelAutomaticStart');
    },
    scheduleSpeechFollow: () => {
      events.push('scheduleSpeechFollow');
    },
    publishClosing: () => undefined,
    windowOwnedByControl: () => true,
    preparation: () => ({
      suspend: () => {
        events.push('suspend');
      },
      drain: () => {
        events.push('drain');
      },
    }),
    search: () => ({ retirePresentation: () => false }),
    bumpSearchRevision: () => undefined,
    replace: () => ({ advancePanel: () => undefined }),
    preparePage: () => undefined,
    resetSearch: () => undefined,
    canResumeReading: () => false,
    resumeAutomatic: () => undefined,
  };
  const session = new ReaderControlDirectorySession(
    createReaderControlSessionState(),
    lifecycle as never,
    readerControlFrame as never,
  );
  const firstEpoch = session.syncPanelFrame(harness.inputs as never);
  assert.equal(firstEpoch, 1);
  const firstFrame = session.currentPanelFrame();
  assert.ok(firstFrame !== undefined);
  assert.equal(session.syncPanelFrame(harness.inputs as never), 1);
  assert.equal(session.currentPanelFrame(), firstFrame);

  harness.renderState.chrome.chapterTitle = '第四章';
  const secondEpoch = session.syncPanelFrame(harness.inputs as never);
  assert.equal(secondEpoch, 2);
  const secondFrame = session.currentPanelFrame();
  assert.notEqual(secondFrame, firstFrame);
  assert.equal((secondFrame as { document: { chapterTitle: string } }).document.chapterTitle, '第四章');

  session.request(visibleControlSession() as never);
  assert.ok(events.includes('cancelAutomaticStart'));
  assert.ok(events.includes('suspend'));

  const hidden = createReaderControlSessionState();
  session.request(hidden as never);
  assert.ok(events.includes('scheduleSpeechFollow'));
});

test('readerControlIntent preserves permissions, fallback forwarding, and cancellation actions', () => {
  const harness = createHarness();
  const { calls, inputs, routeState } = harness;
  const forwarded: unknown[] = [];
  const intent = readerControlIntent(inputs as never, (value: unknown) => {
    forwarded.push(value);
    return 'forwarded';
  }) as (value: unknown) => unknown;

  assert.equal(intent({ kind: 'inputCurrent' }), true);
  routeState.externalInputCurrent = false;
  assert.equal(intent({ kind: 'inputCurrent' }), false);
  routeState.externalInputCurrent = true;
  routeState.interactionBlocked = true;
  assert.equal(intent({ kind: 'inputCurrent' }), false);
  routeState.interactionBlocked = false;
  assert.equal(intent({ kind: 'inputCurrent' }), true);

  assert.equal(intent({ kind: 'selectChapter', chapterIndex: 5 }), true);
  assert.deepEqual(calls.at(-1), ['selectChapter', 5]);
  assert.equal(intent({ kind: 'progressChange', percent: 37 }), 37);
  assert.deepEqual(calls.at(-1), ['seek', 37]);
  assert.equal(intent({ kind: 'previousChapter' }), -1);
  assert.deepEqual(calls.at(-1), ['step', -1]);
  assert.equal(intent({ kind: 'nextChapter' }), 1);
  assert.deepEqual(calls.at(-1), ['step', 1]);

  assert.equal(intent({ kind: 'openBookInfo' }), 'opened');
  assert.deepEqual(calls.at(-1), ['openBookInfo']);
  assert.equal(intent({ kind: 'deleteBookmarks', bookmarkTimes: [10, 20] }), undefined);
  assert.deepEqual(calls.at(-1), ['deleteBookmarks', [10, 20]]);
  const bookmarkRequest = { title: '章首书签' };
  intent({ kind: 'createChapterStartBookmark', request: bookmarkRequest });
  assert.deepEqual(calls.at(-1), ['createChapterStartBookmark', bookmarkRequest]);

  assert.equal(intent({ kind: 'brightnessCancel' }), 'cancelled');
  assert.deepEqual(calls.at(-1), ['brightnessCancel']);
  assert.equal(intent({ kind: 'brightnessChange', percent: 62 }), true);
  assert.deepEqual(calls.at(-1), ['brightnessManual', 62]);
  assert.equal(intent({ kind: 'brightnessAuto' }), true);
  assert.deepEqual(calls.at(-1), ['brightnessAuto']);
  assert.equal(intent({ kind: 'autoPageFullTimerChange', minutes: 20, seconds: 30 }), true);
  assert.deepEqual(calls.at(-1), ['autoTimer', 20, 30]);
  assert.equal(intent({ kind: 'autoPageFollowHighlightChange', enabled: true }), true);
  assert.deepEqual(calls.at(-1), ['autoFollow', true]);

  assert.equal(intent({ kind: 'visualSessionChange', state: { epoch: 1 } }), 'visual');
  assert.deepEqual(calls.at(-1), ['admitVisual', { epoch: 1 }]);
  assert.equal(intent({ kind: 'temporaryLayerChange', active: true, layer: 'modal' }), 'temporary');
  assert.deepEqual(calls.at(-1), ['temporaryLayer', true, 'modal']);
  assert.equal(intent({ kind: 'inputActivity' }), 'invalidated');
  assert.deepEqual(calls.at(-1), ['invalidateBackdrop']);
  assert.equal(intent({ kind: 'backdropRegionsChange', regions: [{ left: 0 }], ready: true }), 'accepted');
  assert.deepEqual(calls.at(-1), ['backdropRegions', [{ left: 0 }], true]);
  assert.equal(intent({ kind: 'retryBookmarkLoad' }), 'loaded');
  assert.deepEqual(calls.at(-1), ['loadBookmarks']);
  assert.equal(intent({ kind: 'downloadBook' }), 'download');
  assert.deepEqual(calls.at(-1), ['requestDownload', undefined]);
  assert.equal(intent({ kind: 'downloadChapter', chapterIndex: 3 }), 'download');
  assert.deepEqual(calls.at(-1), ['requestDownload', 3]);
  assert.equal(intent({ kind: 'selectNavigationTarget', chapterIndex: 2, chapterOffsetScalar: 12, positionScope: 'local' }), true);
  assert.deepEqual(calls.at(-1), ['selectNavigationTarget', 2, 12, 'local', undefined]);
  assert.equal(intent({ kind: 'selectBookmark', chapterIndex: 2, chapterOffset: 34 }), true);
  assert.deepEqual(calls.at(-1), ['selectBookmarkAnchor', 2, 34, undefined]);

  const fallbackIntent = { kind: 'dismiss' };
  assert.equal(intent(fallbackIntent), 'forwarded');
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0], fallbackIntent);
});

test('readerControlFrame exposes 6-state pageState and pageCount matching ReadingRenderState decision across all states', () => {
  const harness = createHarness();
  const { inputs, renderState, routeState } = harness;
  renderState.published.currentChapter = {
    sourceId: 'remote-1',
    bookId: 'book-42',
    chapterIndex: 1,
    chapterTitle: '第二章 起航',
    bodyVersion: 'body-1',
    processingVersion: 'proc-1',
  } as never;

  const mark = (time: number, offset: number) => ({
    time,
    chapterIndex: 1,
    chapterOffset: offset,
    chapterTitle: '第二章 起航',
    positionScope: {
      sourceId: 'remote-1',
      bookId: 'book-42',
      chapterIndex: 1,
      bodyVersion: 'body-1',
      processingVersion: 'proc-1',
    },
  });

  // 1) empty
  renderState.published.chapterBookmarks = [];
  let frame = readerControlFrame(inputs as never, undefined, hiddenTtsState);
  assert.equal(frame.document.bookmarks.pageStatus, 'empty');
  assert.equal(frame.document.bookmarks.pageEnabled, true);
  assert.equal(frame.document.bookmarks.pageState, 'empty');
  assert.equal(frame.document.bookmarks.pageCount, 0);

  // 2) bookmarked (1 bookmark)
  renderState.published.chapterBookmarks = [mark(101, 20)] as never;
  frame = readerControlFrame(inputs as never, frame as never, hiddenTtsState);
  assert.equal(frame.document.bookmarks.pageStatus, 'bookmarked');
  assert.equal(frame.document.bookmarks.pageEnabled, true);
  assert.equal(frame.document.bookmarks.pageState, 'bookmarked');
  assert.equal(frame.document.bookmarks.pageCount, 1);

  // 3) multipleHistory (>=2 bookmarks)
  renderState.published.chapterBookmarks = [mark(101, 20), mark(202, 50)] as never;
  frame = readerControlFrame(inputs as never, frame as never, hiddenTtsState);
  assert.equal(frame.document.bookmarks.pageStatus, 'bookmarked');
  assert.equal(frame.document.bookmarks.pageEnabled, false);
  assert.equal(frame.document.bookmarks.pageState, 'multipleHistory');
  assert.equal(frame.document.bookmarks.pageCount, 2);

  // 4) submitting
  renderState.published.bookmarkPendingAnchor = 'remote-1:book-42:1:0:100';
  renderState.pageTurn.bookmarkPendingTarget = 'empty';
  frame = readerControlFrame(inputs as never, frame as never, hiddenTtsState);
  assert.equal(frame.document.bookmarks.pageState, 'submitting');
  assert.equal(frame.document.bookmarks.pageEnabled, false);
  renderState.published.bookmarkPendingAnchor = '';
  renderState.pageTurn.bookmarkPendingTarget = '';

  // 5) pendingVerification (recovery visible)
  routeState.bookmarkRecovery = {
    bookmarks: { visible: true, generation: 1 },
    offline: { visible: false, generation: 0 },
    presentationId: 'pres-1',
    bookmarkWriteEnabled: true,
  } as never;
  frame = readerControlFrame(inputs as never, frame as never, hiddenTtsState);
  assert.equal(frame.document.bookmarks.pageState, 'pendingVerification');
  assert.equal(frame.document.bookmarks.pageEnabled, false);

  // 6) unavailable (write disabled under active recovery presentation)
  routeState.bookmarkRecovery = {
    bookmarks: { visible: false, generation: 0 },
    offline: { visible: false, generation: 0 },
    presentationId: 'pres-1',
    bookmarkWriteEnabled: false,
  } as never;
  frame = readerControlFrame(inputs as never, frame as never, hiddenTtsState);
  assert.equal(frame.document.bookmarks.pageState, 'unavailable');
  assert.equal(frame.document.bookmarks.pageEnabled, false);
});
