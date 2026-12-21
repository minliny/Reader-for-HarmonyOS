import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDefaultReaderSettingsSnapshot } from '../../entry/src/main/ets/common/reading/ReaderSettingsState.ts';
import { createDefaultReaderAppearanceSnapshot } from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { createReaderTtsState } from '../../entry/src/main/ets/features/reading/application/ReaderTtsState.ts';
import { createReaderControlReplaceState } from '../../entry/src/main/ets/features/reading/presentation/ReaderControlReplaceState.ts';
import { EMPTY_READING_DIRECTORY_RECOVERY } from '../../entry/src/main/ets/features/reading/presentation/ReadingDirectoryRecovery.ts';
import {
  READER_CONTROL_MOTION_CONTENT_TO_NAV_GAP,
  READER_CONTROL_MOTION_NAVIGATION_BOTTOM,
  READER_CONTROL_MOTION_NAVIGATION_HEIGHT,
  READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET,
  READER_CONTROL_MOTION_NAVIGATION_LEFT,
  READER_CONTROL_REGULAR_DOCK_HEIGHT,
  READER_ISLAND_PLAYBACK_HORIZONTAL_INSET,
  READER_ISLAND_PLAYBACK_RIGHT_INSET,
  READER_ISLAND_PLAYBACK_TRANSPORT_GAP,
  READER_ISLAND_PLAYBACK_TARGET,
  readerControlHasFullContentSurface,
  readerControlHasQuickContentSurface,
  readerPlaybackStripShowsBadge,
  ReaderControlGeometryHost,
  ReaderControlMotionFrameCache,
  ReaderControlPanelLayoutGeometry,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import {
  ReaderControlFactDelivery,
  advanceReaderControlSession,
  backReaderControlPanel,
  readerMoreDismissTarget,
  readerMoreSheetIntentHandler,
  createReaderControlSessionState,
  defaultReaderControlIntent,
  dismissReaderControlSession,
  enterReaderControlModule,
  openReaderControlMoreSheet,
  openReaderControlSession,
  normalizeTtsRatePreview,
  parseReaderReplaceDraftInt,
  readerControlAutoPageTimerEditable,
  readerControlContentLocation,
  readerControlHostInputEnabled,
  sampleReaderControlSession,
  shouldClearTtsRatePreview,
  type ReaderControlFontOrderPresentation,
  type ReaderControlPanelFacts,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { ReaderControlLayoutSnapshot, resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { createDefaultReaderWindowMetrics } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import {
  buildReaderSessionLaunchGeometry,
  sampleReaderSessionLaunch,
} from '../../entry/src/main/ets/features/reading/ui/ReaderSessionLaunchPresentation.ts';

function closedFacts(): ReaderControlPanelFacts {
  const tts = createReaderTtsState(false);
  return {
    geometry: {
      directSheet: true,
      fixedIsland: true,
      allowsTextSelection: true,
      fontScale: 1,
      theme: {
        ink: '#222222',
        muted: '#505050',
        primary: '#000000',
        panel: '#FFFFFF',
        panelSoft: '#F3F3F3',
        line: '#DADADA',
        lineStrong: '#AAAAAA',
      },
      layout: resolveReaderControlLayout(0, 0, false, createDefaultReaderWindowMetrics()),
      reduceMotion: false,
      inputEnabled: false,
      obscured: false,
      openRevision: 1,
      temporary: { dismissRevision: 0, retireRevision: 0, layer: '' },
    },
    launch: {
      sample: undefined,
      generation: 2,
      sourceKind: 'quickAutoPage',
      ownsControls: false,
      topBarOffsetY: 0,
      dockOffsetY: 0,
      recovering: true,
    },
    document: {
      bookTitle: 'Book',
      chapterTitle: 'One',
      source: { id: 'local', bookId: 'book', name: 'Local' },
      progressPercent: 0,
      chapterSelectionPending: false,
      pendingChapterIndex: -1,
      totalChapters: 1,
      readableChapterPosition: 0,
      chapterIndex: 0,
      bookmarks: {
        allowChapterStart: false,
        loadFailed: false,
        message: '',
        recovery: EMPTY_READING_DIRECTORY_RECOVERY,
        book: undefined,
        pageStatus: 'empty',
        pageEnabled: false,
      },
      catalog: {
        publication: undefined,
        revision: 0,
        complete: true,
        loading: false,
        loadFailed: false,
        chapterCount: 1,
        position: 0,
        defaultEntries: [],
      },
      search: {
        query: '',
        revision: 0,
        manga: false,
        publication: undefined as unknown as ReaderControlPanelFacts['document']['search']['publication'],
      },
      replace: createReaderControlReplaceState(),
      recovery: { available: false, identity: '' },
      download: { chapterEnabled: false, bookEnabled: false, bookActive: false },
      allowChapterRefresh: false,
      inBookshelf: true,
    },
    preferences: {
      brightness: { percent: 100, automatic: true, revision: 0 },
      appearance: createDefaultReaderAppearanceSnapshot(),
      conversion: { identity: '', mode: 'none' },
      settings: createDefaultReaderSettingsSnapshot(),
      widePageLayout: 'spread',
      pageTurnSimulationAvailable: true,
    },
    playback: {
      automatic: {
        status: 'stopped',
        speedSeconds: 8,
        timerMinutes: 15,
        timerSeconds: 0,
        timerSummary: '15:00',
        followHighlight: true,
      },
      speech: {
        state: tts,
        timerMode: 'duration',
        timerMinutes: 25,
        timerSeconds: 0,
        followHighlight: true,
        pauseOnInterruption: true,
        allowMixing: false,
        backgroundPlayback: true,
        keepScreenOn: false,
        failurePolicy: 'stop',
        engine: 'system',
        httpEngines: [],
        configurationRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
        configurationLoading: false,
        configurationLoadFailed: false,
        voiceOptions: [],
        language: 'zh-CN',
        person: 0,
      },
    },
  };
}

test('directory dismissal leaves no opacity in the settled control dock or top bar', () => {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  const directory = enterReaderControlModule(opened, 'directory', 0);
  const dismissing = dismissReaderControlSession(directory, 240);
  const frameCache = new ReaderControlMotionFrameCache();
  const easingWithTail = (fraction: number) => Math.min(fraction, 0.99986);
  const nearEnd = advanceReaderControlSession(dismissing, 239.99, dismissing.epoch, easingWithTail);
  assert.ok(sampleReaderControlSession(nearEnd).visibilityProgress > 0);

  const settled = advanceReaderControlSession(nearEnd, 1, nearEnd.epoch, easingWithTail);
  const { visibilityProgress, expansionProgress } = sampleReaderControlSession(settled);
  const frame = frameCache.sample(visibilityProgress, expansionProgress, 320, 300, 28, 190, undefined, 'home');
  assert.equal(settled.location.level, 'hidden');
  assert.equal(settled.transition, undefined);
  assert.equal(visibilityProgress, 0);
  assert.equal(expansionProgress, 0);
  assert.equal(frame.topBar.opacity, 0);
  assert.equal(frame.dock.opacity, 0);
});

test('readerControlHostInputEnabled suspends input when interaction is blocked or obscured', () => {
  const base = {
    mounted: true,
    exitRequested: false,
    appForeground: true,
    windowChromeActive: true,
    interactionBlocked: false,
    controlObscured: false,
  };
  assert.equal(readerControlHostInputEnabled(base), true);
  assert.equal(readerControlHostInputEnabled({ ...base, interactionBlocked: true }), false);
  assert.equal(readerControlHostInputEnabled({ ...base, controlObscured: true }), false);
});

test('moreSheetMode opens only on matching playback island and pops before the island on Back', () => {
  const opened = openReaderControlSession(createReaderControlSessionState(), 0);
  assert.equal(openReaderControlMoreSheet(opened, 'tts'), '');

  const ttsIsland = enterReaderControlModule(opened, 'tts', 0);
  assert.equal(openReaderControlMoreSheet(ttsIsland, 'tts'), 'tts');
  assert.equal(openReaderControlMoreSheet(ttsIsland, 'autoPage'), '');

  const timing = {
    showDurationMs: 220,
    dismissDurationMs: 180,
    morphDurationMs: 220,
    navigateDurationMs: 220,
    fixedIsland: true,
  };
  const closeMore = backReaderControlPanel(ttsIsland, timing, 'tts');
  assert.equal(closeMore.consumed, true);
  assert.equal(closeMore.moreSheetMode, '');
  assert.deepEqual(closeMore.state.location, ttsIsland.location);

  const popIsland = backReaderControlPanel(closeMore.state, timing, closeMore.moreSheetMode);
  assert.equal(popIsland.consumed, true);
  assert.equal(popIsland.state.transition?.toLocation.level, 'home');
});

test('the first 44vp target supplies the visual gutter beside the chapter and status', () => {
  // The rendered reference has a 10vp leading inset and an 8vp text-to-painted-button gap.
  const gutter = READER_ISLAND_PLAYBACK_TRANSPORT_GAP + (READER_ISLAND_PLAYBACK_TARGET - 26) / 2;
  assert.ok(gutter >= 8 && gutter <= 9);
  const referenceStrip = 311.7; // measured inner scroll width at 365.7vp
  assert.equal(readerPlaybackStripShowsBadge(referenceStrip, 1), true);
  const labels = referenceStrip - (10 + 2.5 + 8 + 34 + 8) - 4 * READER_ISLAND_PLAYBACK_TARGET -
    READER_ISLAND_PLAYBACK_TRANSPORT_GAP - READER_ISLAND_PLAYBACK_RIGHT_INSET;
  assert.ok(labels >= 5.5 * 12.5, 'the design chapter 第三章 客人 must fit');
});

test('a 320vp reader keeps four touch targets and status text before allocating the island badge', () => {
  const strip = 320 - 52 - 2;
  assert.equal(READER_ISLAND_PLAYBACK_TARGET, 44);
  assert.equal(readerPlaybackStripShowsBadge(strip, 1), false);
  assert.equal(READER_ISLAND_PLAYBACK_HORIZONTAL_INSET, 10);
  assert.equal(READER_ISLAND_PLAYBACK_RIGHT_INSET, 1);
  const compactStatusWidth = strip - 4 * READER_ISLAND_PLAYBACK_TARGET -
    READER_ISLAND_PLAYBACK_HORIZONTAL_INSET - READER_ISLAND_PLAYBACK_RIGHT_INSET - READER_ISLAND_PLAYBACK_TRANSPORT_GAP - 11;
  assert.ok(compactStatusWidth >= 4 * 11);
  assert.equal(readerPlaybackStripShowsBadge(308, 1), false);
  assert.equal(readerPlaybackStripShowsBadge(309, 1), true);
  assert.equal(readerPlaybackStripShowsBadge(320, 1.5), false);
  assert.equal(readerPlaybackStripShowsBadge(380, 1.5), true);
  assert.equal(readerPlaybackStripShowsBadge(Number.NaN, 1), false);
});

test('closing More rejects queued preference writes even after the same sheet opens again', () => {
  let active: number | undefined = 1;
  const accepted: string[] = [];
  const dispatch = readerMoreSheetIntentHandler(1, () => active, intent => { accepted.push(intent.kind); });
  dispatch({ kind: 'pageTurnStyleChange', style: 'cover' });
  dispatch({ kind: 'ttsAuditionStop' });
  active = undefined;
  dispatch({ kind: 'pageTurnStyleChange', style: 'slide' });
  active = 2;
  dispatch({ kind: 'ttsAuditionStop' });
  dispatch({ kind: 'appearanceAlignmentRequest', current: 'justify' });
  let declined = false;
  dispatch({ kind: 'ttsRateChange', rate: 1.5, onDeclined: () => { declined = true; } });
  assert.deepEqual(accepted, ['pageTurnStyleChange', 'ttsAuditionStop']);
  assert.equal(declined, true);
});

test('Back dismisses a nested More editor before its sheet and retirement clears both', () => {
  const session = enterReaderControlModule(openReaderControlSession(createReaderControlSessionState(), 0), 'tts', 0);
  const mode = openReaderControlMoreSheet(session, 'tts');
  assert.equal(readerMoreDismissTarget(mode, true, false), 'editor');
  assert.equal(readerMoreDismissTarget(mode, false, false), 'sheet');
  assert.equal(readerMoreDismissTarget(mode, true, true), 'sheet');
  assert.equal(readerMoreDismissTarget('', true, false), 'none');
});

test('retiring a visible control input releases the back gate and reports the dismissal to the mounted panel', () => {
  const session = openReaderControlSession(createReaderControlSessionState(), 0);
  const events: string[] = [];
  const geometry = new ReaderControlGeometryHost({
    width: () => 400, height: () => 820, expanded: () => false, controlInputEnabled: () => true,
    motionSession: () => session,
  }, {
    publishTemporaryDismiss: value => events.push('dismiss:' + value),
    publishTemporaryRetire: value => events.push('retire:' + value),
    publishTemporaryLayer: layer => events.push('layer:' + layer),
  }, { dismissFromBackdrop: () => assert.fail('unexpected backdrop event') });
  geometry.onTemporaryLayerChanged(true);
  assert.equal(geometry.consumeTemporaryBack(), true);
  geometry.dismissTemporaryLayers();
  assert.equal(geometry.consumeTemporaryBack(), false);
  assert.deepEqual(events, ['layer:modal', 'dismiss:1', 'retire:1', 'dismiss:2', 'layer:']);
});

test('control delivery advances the launch witness and layout without mutating previous facts', () => {
  const mountedBook = { libraryBookId: 'book', sourceId: 'old', bookId: 'source-book', bookName: 'Book', bookAuthor: '' };
  const initial = closedFacts();
  const before: ReaderControlPanelFacts = {
    ...initial,
    document: { ...initial.document, bookmarks: { ...initial.document.bookmarks, book: mountedBook } },
  };
  const geometry = buildReaderSessionLaunchGeometry({
    source: { kind: 'quickTts', left: 10, top: 20, width: 290, height: 190, revision: 3 },
    targetLeft: 60,
    targetTop: 130,
    dockExitDistance: 300,
    topBarExitDistance: 45,
    fixedIsland: true,
  });
  assert.ok(geometry);
  const linear = (p: number): number => p;
  const sample = sampleReaderSessionLaunch(100, geometry, { flight: linear, controlsExit: linear, expand: linear, easeOut: linear });
  const after: ReaderControlPanelFacts = {
    ...before,
    document: {
      ...before.document,
      bookmarks: { ...before.document.bookmarks, book: { ...mountedBook, sourceId: 'successor' } },
      inBookshelf: false,
    },
    launch: { ...before.launch, sample, generation: 3, sourceKind: 'quickTts' },
    geometry: {
      ...before.geometry,
      reduceMotion: true,
      layout: resolveReaderControlLayout(0, 0, false, createDefaultReaderWindowMetrics()),
      temporary: { ...before.geometry.temporary, dismissRevision: 1 },
    },
  };
  const delivery = new ReaderControlFactDelivery();
  const watched: unknown[][] = [];
  delivery.deliver(before, after, event => {
    const facts = delivery.active()!;
    assert.equal(facts.document.bookmarks.book, mountedBook);
    watched.push([event, facts.launch.generation, facts.launch.sourceKind, facts.geometry.reduceMotion, facts.geometry.temporary.dismissRevision]);
    if (watched.length === 1) {
      const nestedError = new Error('nested launch watcher');
      assert.throws(() => delivery.deliver(after, before, nestedEvent => {
        assert.equal(nestedEvent, 'launch');
        assert.notEqual(delivery.active(), facts);
        assert.equal(delivery.active()?.launch.sample, undefined);
        throw nestedError;
      }), { message: nestedError.message });
      assert.equal(delivery.active(), facts);
    }
  });
  assert.deepEqual(watched, [
    ['launch', 3, 'quickTts', false, 0],
    ['layout', 3, 'quickTts', true, 1],
  ]);
  assert.equal(before.launch.sample, undefined);
  assert.equal(before.geometry.reduceMotion, false);
  assert.equal(before.document.inBookshelf, true);
  assert.equal(delivery.active(), undefined);
});

test('direct sheets retain the base island frame and take over the editing offset', () => {
  const layout = new ReaderControlLayoutSnapshot('compact', 390, 800, 24, 364, 20, 13, 364, 88, 13, 364, 690, 300);
  const home = openReaderControlSession(createReaderControlSessionState(), 0);
  const directory = enterReaderControlModule(home, 'directory', 0);
  let sheet = false;
  const geometry = new ReaderControlPanelLayoutGeometry({
    layout: () => layout,
    visualVisibilityProgress: () => 1,
    visualExpansionProgress: () => 0,
    visualDirectSheet: () => sheet,
    controlPresented: () => true,
    directSheetEnabled: () => true,
    reduceMotion: () => false,
    dockAlignment: () => 'center',
    directSheetTranslateY: () => 0,
    dockTranslateY: () => 0,
    editingOffset: () => -30,
    contentLocation: () => readerControlContentLocation(sheet ? directory : home),
    baseContentLocation: () => readerControlContentLocation(home),
    rootScreenX: () => 0,
    rootScreenY: () => 0,
    nativeMotionActive: () => false,
    launchActive: () => false,
    launchFrame: () => assert.fail('unexpected launch frame'),
  });
  const base = geometry.baseLayoutFrame();
  assert.equal(geometry.baseDockLeft(), 13);
  assert.equal(base.shell.height, 330);
  assert.equal(geometry.basePresentedDockTop(), 420);
  assert.equal(geometry.directSheetVisible(), false);

  sheet = true;
  const direct = geometry.directSheetLayoutFrame();
  assert.equal(geometry.directSheetVisible(), true);
  assert.equal(geometry.baseLayoutFrame(), base);
  assert.equal(geometry.basePresentedDockTop(), 450);
  assert.equal(geometry.directSheetLeft(), 13);
  assert.equal(geometry.directSheetPresentedTop(), 146);
  assert.equal(direct.shell.height, 624);
  assert.equal(direct.progress, 1);
  assert.deepEqual(geometry.layoutFrame().shell, direct.shell);
});

test('unbound intents retain optional input, immediate decline and font plan, and asynchronous preview rejection', async () => {
  const declineCalls: string[] = [];
  assert.equal(defaultReaderControlIntent({ kind: 'inputCurrent' }), undefined);
  defaultReaderControlIntent({ kind: 'autoPageFullSpeedChange', seconds: 9, onDeclined: () => declineCalls.push('auto') });
  defaultReaderControlIntent({ kind: 'ttsRateChange', rate: 1.5, onDeclined: () => declineCalls.push('voice') });
  assert.deepEqual(declineCalls, ['auto', 'voice']);
  const font = defaultReaderControlIntent({ kind: 'appearanceFontOrderChange', fontOrder: ['serif'] }) as
    ReaderControlFontOrderPresentation;
  assert.equal(font.current(), false);
  font.retire();
  assert.equal(await font.displayed, false);
  const preview = defaultReaderControlIntent({ kind: 'previewControlReplace' });
  assert.ok(preview instanceof Promise);
  await assert.rejects(preview, /当前章节预览尚未就绪/);
  assert.equal(defaultReaderControlIntent({ kind: 'openDownloads' }), undefined);
  assert.equal(defaultReaderControlIntent({ kind: 'toggleShelf' }), undefined);
  assert.equal(defaultReaderControlIntent({ kind: 'openGroup', focusId: 'reader-control-more' }), undefined);
});

test('normalizeTtsRatePreview and shouldClearTtsRatePreview prevent floating-point preview lockups', () => {
  const quantized = normalizeTtsRatePreview(1.2000000000000002);
  assert.equal(quantized, 1.2);
  assert.equal(shouldClearTtsRatePreview(quantized, 1.2), true);
  assert.equal(shouldClearTtsRatePreview(1.2, 1.2000000000000002), true);
  assert.equal(shouldClearTtsRatePreview(1.2, 1.4), false);
});

test('parseReaderReplaceDraftInt validates integer strings cleanly without snapping transient inputs to zero', () => {
  assert.deepEqual(parseReaderReplaceDraftInt('-5'), { valid: true, value: -5 });
  assert.deepEqual(parseReaderReplaceDraftInt(' 42 '), { valid: true, value: 42 });
  assert.equal(parseReaderReplaceDraftInt('-').valid, false);
  assert.equal(parseReaderReplaceDraftInt('').valid, false);
  assert.equal(parseReaderReplaceDraftInt('1.5').valid, false);
  assert.equal(parseReaderReplaceDraftInt('0', 1).valid, false);
});

test('ReaderControlPanelHost owns the More bottom sheet through the bounded-surface seam', () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const topBarSource = readFileSync(
    resolve(repoRoot, 'entry/src/main/ets/features/reading/ui/ReaderControlTopBar.ets'),
    'utf8',
  );
  const panelSource = readFileSync(
    resolve(repoRoot, 'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets'),
    'utf8',
  );

  assert.doesNotMatch(topBarSource, /ReaderBoundedSurface\(/);
  assert.doesNotMatch(topBarSource, /\bReaderControlMoreSurface\b/);
  assert.doesNotMatch(topBarSource, /\.bindPopup\(/);
  assert.match(panelSource, /private\s+controlMoreMenu\(presentationId:\s*string\)/);
  assert.match(panelSource, /private\s+controlMoreSheetHeader\(/);
  assert.match(panelSource, /private\s+controlMoreSheetActions\(/);
  assert.match(panelSource, /ReaderBottomSheet\(\{[\s\S]*nativeId:\s*'reader-control-more-menu'/);
  assert.match(panelSource, /ReaderBoundedSurfaceHeader\(\{[\s\S]*title:\s*'更多'/);
  assert.match(panelSource, /ReaderActionMenuSurface\(\{[\s\S]*variant:\s*'grouped'/);
  assert.doesNotMatch(panelSource, /ReaderControlMoreSurface/);
  assert.doesNotMatch(panelSource, /buildMoreMenu:/);
});

test('circle dock follows the rendered reference while retaining the 108vp home card', () => {
  const home = new ReaderControlMotionFrameCache().sample(1, 0, 364, READER_CONTROL_REGULAR_DOCK_HEIGHT, 19,
    READER_CONTROL_REGULAR_DOCK_HEIGHT, undefined, 'home', false);
  const mod = new ReaderControlMotionFrameCache().sample(1, 0, 364, READER_CONTROL_REGULAR_DOCK_HEIGHT, 19,
    READER_CONTROL_REGULAR_DOCK_HEIGHT, undefined, 'module', false);

  assert.equal(home.navigation.x, READER_CONTROL_MOTION_NAVIGATION_LEFT);
  assert.equal(home.navigation.width, 364 - READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET);
  assert.equal(home.navigation.height, READER_CONTROL_MOTION_NAVIGATION_HEIGHT);
  assert.equal(mod.navigation.x, READER_CONTROL_MOTION_NAVIGATION_LEFT);
  assert.equal(mod.navigation.width, 364 - READER_CONTROL_MOTION_NAVIGATION_HORIZONTAL_INSET);
  assert.equal(mod.navigation.height, READER_CONTROL_MOTION_NAVIGATION_HEIGHT);
  assert.equal(home.navigation.y, mod.navigation.y);
  const quickToDockDeadGap = home.navigation.y - (home.content.y + home.content.height);
  assert.equal(READER_CONTROL_MOTION_NAVIGATION_HEIGHT, 78);
  assert.equal(READER_CONTROL_MOTION_CONTENT_TO_NAV_GAP, 10);
  assert.equal(quickToDockDeadGap, 10);
  // Current-app default circles + grabber. The frozen home card consumes two more vp than the HTML.
  assert.deepEqual([mod.content.y, mod.content.height, mod.navigation.y], [25, 192, 227]);
  assert.deepEqual([home.content.y, home.content.height, home.navigation.y], [23, 194, 227]);
  assert.equal(mod.content.height, home.navigation.y - mod.content.y - 10);
  const bottomMargin = (home.shell.y + home.shell.height) - (home.navigation.y + home.navigation.height);
  assert.equal(bottomMargin, 25);
  for (const h of [245, 310, 360]) {
    const frame = new ReaderControlMotionFrameCache().sample(1, 0, 364, h, 19, h, undefined, 'module', false);
    assert.equal(frame.content.height, h - 25 - 10 - 78 - 25);
    assert.equal(frame.navigation.y - frame.content.y - frame.content.height, 10);
  }
  assert.equal(bottomMargin, READER_CONTROL_MOTION_NAVIGATION_BOTTOM - READER_CONTROL_MOTION_NAVIGATION_HEIGHT);
  assert.equal(home.brightness.y, home.content.y);
  assert.equal(home.brightness.height, home.content.height);
});

test('readerControlAutoPageTimerEditable keeps autoPage timer controls stopped-only', () => {
  assert.equal(readerControlAutoPageTimerEditable('stopped', true), true);
  assert.equal(readerControlAutoPageTimerEditable('running', true), false);
  assert.equal(readerControlAutoPageTimerEditable('paused', true), false);
  assert.equal(readerControlAutoPageTimerEditable('stopped', false), false);
});

test('fallback panel layout reuses the published frame until viewport or safe metrics change', () => {
  let width = 390;
  const geometry = new ReaderControlGeometryHost({
    width: () => width, height: () => 844, expanded: () => false, controlInputEnabled: () => true,
    motionSession: () => createReaderControlSessionState(),
  }, { publishTemporaryDismiss() {}, publishTemporaryLayer() {}, publishTemporaryRetire() {} }, { dismissFromBackdrop() {} });
  const initial = geometry.layout(7);
  assert.equal(geometry.layout(7), initial);
  width = 820;
  assert.notEqual(geometry.layout(7).viewportWidth, initial.viewportWidth);
  assert.notEqual(geometry.layout(8), initial);
});

test('separated directSheetEditingOffset prevents baseDock jump and disables redundant quick/tts content fills', () => {
  const layout = new ReaderControlLayoutSnapshot('compact', 390, 800, 24, 364, 20, 13, 364, 88, 13, 364, 690, 300);
  const home = openReaderControlSession(createReaderControlSessionState(), 0);
  const directory = enterReaderControlModule(home, 'directory', 0);
  let sheet = true;
  let baseOffset = 0;
  let sheetOffset = -45;
  const geometry = new ReaderControlPanelLayoutGeometry({
    layout: () => layout,
    visualVisibilityProgress: () => 1,
    visualExpansionProgress: () => 0,
    visualDirectSheet: () => sheet,
    controlPresented: () => true,
    directSheetEnabled: () => true,
    reduceMotion: () => false,
    dockAlignment: () => 'center',
    directSheetTranslateY: () => 0,
    dockTranslateY: () => 0,
    editingOffset: () => baseOffset,
    directSheetEditingOffset: () => sheetOffset,
    contentLocation: () => readerControlContentLocation(sheet ? directory : home),
    baseContentLocation: () => readerControlContentLocation(home),
    rootScreenX: () => 0,
    rootScreenY: () => 0,
    nativeMotionActive: () => false,
    launchActive: () => false,
    launchFrame: () => assert.fail('unexpected launch frame'),
  });

  const baseTop = geometry.baseDockTop();
  assert.equal(geometry.directSheetPresentedTop(), geometry.directSheetTop() - 45);
  assert.equal(geometry.basePresentedDockTop(), baseTop);

  // Closing directSheet while sheetOffset is still non-zero must not jump baseDock.
  sheet = false;
  assert.equal(geometry.basePresentedDockTop(), baseTop);
  assert.equal(geometry.directSheetPresentedTop(), geometry.directSheetTop());

  assert.equal(readerControlHasQuickContentSurface('appearance'), false);
  assert.equal(readerControlHasQuickContentSurface('settings'), false);
  assert.equal(readerControlHasQuickContentSurface('directory'), true);
  assert.equal(readerControlHasFullContentSurface('tts'), false);
  assert.equal(readerControlHasFullContentSurface('appearance'), true);
});

test('catalog hydration advances the render revision and forwards the catalog update callback', () => {
  const experience = readFileSync(new URL('../../entry/src/main/ets/features/reading/ui/LocalReadingExperience.ets', import.meta.url), 'utf8');
  const catalogUpdated = experience.slice(experience.indexOf('onCatalogUpdated:'), experience.indexOf('onChapterWindowExpanded:'));
  assert.match(catalogUpdated, /advanceRenderRevision\s*\(\)/);

  const controller = readFileSync(
    new URL('../../entry/src/main/ets/features/reading/ui/ReaderChapterSessionController.ets', import.meta.url), 'utf8',
  );
  const hydrationCallback = controller.slice(controller.indexOf('afterAdmitted: (): void => {'), controller.indexOf('fail: (isCurrent'));
  assert.match(hydrationCallback, /this\.effects\.onCatalogUpdated\?\.\(\)/);
  assert.match(controller, /onCatalogUpdated\?: \(\) => void/);
  const sessionFailure = controller.slice(controller.indexOf('private onSessionFailure('), controller.indexOf('handleDirectoryOpenNavigation'));
  assert.match(sessionFailure, /readingFailureHint\(diagnosticCodeOf\(rawMessage\), kind, publicationFailure, recoveryHint\)/);
  assert.match(sessionFailure, /const retryable = canRetry && !terminal/);
});
