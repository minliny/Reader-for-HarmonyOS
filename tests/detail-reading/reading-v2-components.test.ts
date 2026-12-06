import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAppScopeFromHostDeps } from '../../entry/src/main/ets/app/AppScope.ts';
import type { BookshelfViewMode } from '../../entry/src/main/ets/common/BookshelfViewMode.ts';
import type {
  LocalReadingBookmark,
  LocalReadingChapter,
  LocalReadingLayout,
  LocalReadingProgress,
  LocalReadingProgressState,
  ReadingProgressOperationQueryResult,
} from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import { LOCAL_SOURCE_ID } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import {
  BookmarkCoordinator,
  type BookmarkGatewayPort,
} from '../../entry/src/main/ets/features/reading/application/BookmarkCoordinator.ts';
import {
  DEFAULT_CONTROL_FONT_OPTIONS,
  dispatchReadingControlIntent,
  projectReadingControlPresentation,
  projectReadingControlSnapshot,
  resolveReadingControlTtsToggleIntent,
  type ReadingControlActionHandlers,
} from '../../entry/src/main/ets/features/reading/application/ReadingControlIntentReducer.ts';
import { createReadingHostDeps, type ReadingTtsPort } from '../../entry/src/main/ets/features/reading/application/ReadingHostDeps.ts';
import { ReadingLayoutEngine } from '../../entry/src/main/ets/features/reading/application/ReadingLayoutEngine.ts';
import type {
  ChapterPaginationResult,
  TurnPresentationEvent,
  TurnStageHostSink,
} from '../../entry/src/main/ets/features/reading/application/ReadingSessionContractsV2.ts';
import { ReadingSessionCoordinator } from '../../entry/src/main/ets/features/reading/application/ReadingSessionCoordinator.ts';
import { ReadingTurnStageController } from '../../entry/src/main/ets/features/reading/application/ReadingTurnStageController.ts';
import { ReadingTtsControllerV2 } from '../../entry/src/main/ets/features/reading/application/ReadingTtsControllerV2.ts';

function sampleLayout(): LocalReadingLayout {
  return { viewportWidth: 390, viewportHeight: 844, fontScale: 1, lineHeight: 1.5 };
}

test('BookmarkCoordinator loads, toggles page bookmark, creates chapter bookmark, deletes, and drops stale loads', async () => {
  let stored: LocalReadingBookmark[] = [
    { time: 100, chapterIndex: 0, chapterOffset: 10, chapterTitle: 'Ch 0', content: 'note 0' },
  ];
  let resolveSlowList!: (items: LocalReadingBookmark[]) => void;
  let loadCalls = 0;

  const gateway: BookmarkGatewayPort = {
    async listBookmarks() {
      loadCalls += 1;
      if (loadCalls === 1) {
        return new Promise<LocalReadingBookmark[]>((resolve): void => {
          resolveSlowList = resolve;
        });
      }
      return [...stored];
    },
    async createBookmark(input) {
      const next: LocalReadingBookmark = {
        time: 200 + stored.length,
        chapterIndex: input.chapterIndex,
        chapterOffset: 'chapterOffset' in input ? input.chapterOffset : 0,
        chapterTitle: input.chapterTitle,
        content: 'bookText' in input && input.bookText ? input.bookText : input.chapterTitle,
      };
      stored.push(next);
      return next;
    },
    async deleteBookmarks(times) {
      const drop = new Set(times);
      stored = stored.filter((b) => !drop.has(b.time));
    },
  };

  const coord = new BookmarkCoordinator(gateway);
  const firstLoad = coord.load('Book A', 'Author A');
  const secondLoad = coord.load('Book A', 'Author A');
  await secondLoad;
  resolveSlowList([
    { time: 999, chapterIndex: 9, chapterOffset: 0, chapterTitle: 'Stale', content: 'stale' },
  ]);
  await firstLoad;

  assert.equal(coord.getState().bookmarks.length, 1);
  assert.equal(coord.getState().bookmarks[0]?.time, 100);

  const createdResult = await coord.togglePageBookmark({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 1,
    chapterOffset: 50,
    chapterTitle: 'Ch 1',
    bookText: 'excerpt',
  });
  assert.equal(createdResult, 'created');
  assert.equal(coord.getState().bookmarks.length, 2);

  const deletedResult = await coord.togglePageBookmark({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 1,
    chapterOffset: 50,
    chapterTitle: 'Ch 1',
  });
  assert.equal(deletedResult, 'deleted');
  assert.equal(coord.getState().bookmarks.length, 1);

  await coord.createChapterStartBookmark({
    bookName: 'Book A',
    bookAuthor: 'Author A',
    chapterIndex: 2,
    chapterTitle: 'Ch 2',
  });
  assert.equal(coord.getState().bookmarks.length, 2);

  await coord.deleteBookmarks([100]);
  assert.equal(coord.getState().bookmarks.length, 1);
  coord.dispose();
});

test('ReadingControlIntentReducer projects snapshot and dispatches all 11 intents cleanly', () => {
  const projected = projectReadingControlSnapshot({
    visible: true,
    bookTitle: 'Test Book',
    chapterTitle: 'Chapter 3',
    totalChapters: 20,
    session: {
      phase: 'ready',
      currentChapterIndex: 2,
      currentPageIndex: 1,
      totalPages: 5,
      displayProgress: 0.4,
    },
    fontSize: 20,
    brightness: 0.7,
    turnMode: 'bookTurn',
    autoPageRunning: true,
    ttsStatus: 'playing',
    themeId: 'sepia',
  });
  assert.equal(projected.chapterIndex, 2);
  assert.equal(projected.pageIndex, 1);
  assert.equal(projected.totalPages, 5);
  assert.equal(projected.fontSize, 20);
  assert.equal(projected.autoPageRunning, true);

  const events: string[] = [];
  const handlers = {
    seekChapter: (idx: number) => events.push(`seek:${idx}`),
    setFontSize: (s: number) => events.push(`font:${s}`),
    setTheme: (id: string) => events.push(`theme:${id}`),
    setBrightness: (b: number) => events.push(`bright:${b}`),
    setTurnMode: (m: string) => events.push(`mode:${m}`),
    toggleAutoPage: () => events.push('autopage'),
    toggleTts: () => events.push('tts'),
    openDirectory: () => events.push('dir'),
    openReplaceRules: () => events.push('replace'),
    toggleBookmark: () => events.push('bookmark'),
    dismiss: () => events.push('dismiss'),
  };

  dispatchReadingControlIntent({ kind: 'SeekChapter', chapterIndex: 5 }, handlers);
  dispatchReadingControlIntent({ kind: 'SetFontSize', fontSize: 22 }, handlers);
  dispatchReadingControlIntent({ kind: 'SetTheme', themeId: 'night' }, handlers);
  dispatchReadingControlIntent({ kind: 'SetBrightness', brightness: 0.9 }, handlers);
  dispatchReadingControlIntent({ kind: 'SetTurnMode', turnMode: 'continuous' }, handlers);
  dispatchReadingControlIntent({ kind: 'ToggleAutoPage' }, handlers);
  dispatchReadingControlIntent({ kind: 'ToggleTts' }, handlers);
  dispatchReadingControlIntent({ kind: 'OpenDirectory' }, handlers);
  dispatchReadingControlIntent({ kind: 'OpenReplaceRules' }, handlers);
  dispatchReadingControlIntent({ kind: 'ToggleBookmark' }, handlers);
  dispatchReadingControlIntent({ kind: 'Dismiss' }, handlers);

  assert.deepEqual(events, [
    'seek:5',
    'font:22',
    'theme:night',
    'bright:0.9',
    'mode:continuous',
    'autopage',
    'tts',
    'dir',
    'replace',
    'bookmark',
    'dismiss',
  ]);
});

test('ReadingTurnStageController handles paged turns, cross-chapter handoff, continuous scroll, cancel no-op, and retire silence', async () => {
  const presented: TurnPresentationEvent[] = [];
  const cancelled: Array<{ id: string; reason: string }> = [];
  const ch0: ChapterPaginationResult = {
    chapterIndex: 0,
    chapterTitle: 'Ch 0',
    content: 'ch0',
    totalPages: 2,
    pages: [
      { pageIndex: 0, startOffset: 0, endOffset: 50, chapterProgress: 0.5 },
      { pageIndex: 1, startOffset: 50, endOffset: 100, chapterProgress: 1 },
    ],
  };
  const ch1: ChapterPaginationResult = {
    chapterIndex: 1,
    chapterTitle: 'Ch 1',
    content: 'ch1',
    totalPages: 2,
    pages: [
      { pageIndex: 0, startOffset: 0, endOffset: 60, chapterProgress: 0.5 },
      { pageIndex: 1, startOffset: 60, endOffset: 120, chapterProgress: 1 },
    ],
  };

  let activeChapter = 0;
  const sink: TurnStageHostSink = {
    onNativeFramePresented(ev) {
      activeChapter = ev.chapterIndex;
      presented.push(ev);
    },
    onTurnCancelled(id, reason) {
      cancelled.push({ id, reason });
    },
    async requestAdjacentChapter(dir) {
      if (dir === 'next' && activeChapter === 0) return ch1;
      if (dir === 'prev' && activeChapter === 1) return ch0;
      return undefined;
    },
  };

  const stage = new ReadingTurnStageController({
    sink,
    layoutProvider: sampleLayout,
    initialMode: 'bookTurn',
  });
  stage.bindChapterPages(0, ch0, 0);

  // Page 0 -> 1 in ch0
  stage.stepPagedNext('tap');
  assert.equal(presented.at(-1)?.chapterIndex, 0);
  assert.equal(presented.at(-1)?.pageIndex, 1);

  // Page 1 -> cross-chapter to ch1 page 0
  stage.stepPagedNext('autopage');
  await stage.waitForPendingTransition();
  assert.equal(presented.at(-1)?.chapterIndex, 1);
  assert.equal(presented.at(-1)?.pageIndex, 0);
  assert.equal(presented.at(-1)?.trigger, 'autopage');

  // Continuous scroll backwards crosses back to ch0 last page (page 1)
  stage.setMode('continuous');
  stage.scrollByViewport('prev', 'tap');
  await stage.waitForPendingTransition();
  assert.equal(presented.at(-1)?.chapterIndex, 0);
  assert.equal(presented.at(-1)?.pageIndex, 1);

  // Cancellation notifies sink without altering current page
  const countBeforeCancel = presented.length;
  stage.cancelPendingTurn('turn-abort-1', 'gestureCancel');
  assert.equal(presented.length, countBeforeCancel);
  assert.deepEqual(cancelled, [{ id: 'turn-abort-1', reason: 'gestureCancel' }]);

  await stage.retireAndRelease();
  assert.equal(stage.scrollByViewport('next', 'tap'), '');
  assert.equal(presented.length, countBeforeCancel);
});

test('ReadingTtsControllerV2 checks privacy, speaks via coordinator text, reports trigger=tts, advances chapters, and releases cleanly', async () => {
  const spoken: string[] = [];
  const writtenOffsets: number[] = [];
  let privacyAllowed = false;
  let released = false;

  const chapters = new Map<number, LocalReadingChapter>([
    [
      0,
      {
        bookId: 'b-tts',
        chapterIndex: 0,
        chapterTitle: 'Ch 0',
        bodyVersion: 'bv0',
        processingVersion: 'pv0',
        content: 'First sentence. '.repeat(20),
      },
    ],
    [
      1,
      {
        bookId: 'b-tts',
        chapterIndex: 1,
        chapterTitle: 'Ch 1',
        bodyVersion: 'bv1',
        processingVersion: 'pv1',
        content: 'Second chapter sentence.',
      },
    ],
  ]);

  const coordinator = new ReadingSessionCoordinator({
    positionGateway: {
      async read(): Promise<LocalReadingProgressState> {
        return { kind: 'missing' };
      },
      async write(identity, update): Promise<LocalReadingProgress> {
        writtenOffsets.push(update.chapterOffset);
        return {
          bookId: identity.bookId,
          chapterIndex: update.chapterIndex,
          chapterOffset: update.chapterOffset,
          chapterProgress: update.chapterProgress,
          updatedAt: 100,
          progressRevision: `rev-${writtenOffsets.length}`,
          operationId: update.operationId,
          operationReplayed: false,
        };
      },
      async queryOperation(): Promise<ReadingProgressOperationQueryResult> {
        return { status: 'not_found' };
      },
    },
    chapterLoader: async (_t, idx) => chapters.get(idx)!,
    layoutEngine: new ReadingLayoutEngine(),
    initialViewport: { width: 390, height: 844 },
    initialTypography: { fontSize: 18, lineHeight: 1.5, fontScale: 1, paragraphSpacing: 8 },
  });

  await coordinator.openSession({ sourceId: LOCAL_SOURCE_ID, bookId: 'b-tts' });

  const ttsPort: ReadingTtsPort = {
    async isPrivacyAdmitted() {
      return privacyAllowed;
    },
    async speak(text) {
      spoken.push(text);
    },
    async pause() {},
    async stopAndReleaseSession() {
      released = true;
    },
    getPlaybackState: () => ({ status: 'idle', rate: 1 }),
  };

  const tts = new ReadingTtsControllerV2({
    coordinator,
    ttsPort,
    layoutProvider: sampleLayout,
    segmentSize: 160,
  });

  await assert.rejects(() => tts.start(1.2), /TTS_PRIVACY_DENIED/);
  assert.equal(spoken.length, 0);

  privacyAllowed = true;
  await tts.start(1.2);
  assert.equal(tts.isPlaying(), true);
  assert.equal(spoken.length, 1);

  assert.equal(await tts.stepNextUtterance(), true);
  assert.equal(spoken.length, 2);

  // Advance across chapter 0 boundary into chapter 1 seamlessly
  assert.equal(await tts.stepNextUtterance(), true);
  assert.equal(spoken[2], 'Second chapter sentence.');
  assert.ok(writtenOffsets.length >= 1);

  await tts.pauseAndDispose();
  assert.equal(released, true);
  assert.equal(tts.isPlaying(), false);
  await coordinator.dispose();
});

test('ReadingControlIntentReducer handles full PR-2b intents, clamping, TTS privacy gate (DEV-TTS-03), and compact vs wide/foldable layout (DEV-WIN-01)', () => {
  const compactSnapshot = projectReadingControlSnapshot({
    visible: true,
    bookTitle: 'Wide Book',
    chapterTitle: 'Chapter 1',
    totalChapters: 10,
    session: {
      phase: 'ready',
      currentChapterIndex: 0,
      currentPageIndex: 0,
      totalPages: 4,
      displayProgress: 0.25,
    },
    fontSize: 99,
    lineHeight: 0.5,
    activeFontId: 'lxgwWenKai',
    brightness: 0.01,
    brightnessAuto: true,
    turnMode: 'none',
    autoPageRunning: false,
    autoPageSpeedSeconds: 120,
    ttsStatus: 'idle',
    ttsRate: 5.0,
    ttsPrivacyAdmitted: false,
    ttsHideLockScreenTitle: true,
    themeId: 'green',
    bookmarked: true,
    viewportWidth: 390,
    activeModule: 'tts',
  });

  assert.equal(compactSnapshot.fontSize, 40);
  assert.equal(compactSnapshot.lineHeight, 1.2);
  assert.equal(compactSnapshot.brightness, 0.05);
  assert.equal(compactSnapshot.brightnessAuto, true);
  assert.equal(compactSnapshot.autoPageSpeedSeconds, 60);
  assert.equal(compactSnapshot.ttsRate, 2.0);
  assert.equal(compactSnapshot.ttsPrivacyAdmitted, false);
  assert.equal(compactSnapshot.ttsHideLockScreenTitle, true);
  assert.equal(compactSnapshot.bookmarked, true);
  assert.equal(compactSnapshot.activeModule, 'tts');
  assert.equal(compactSnapshot.fonts.length, DEFAULT_CONTROL_FONT_OPTIONS.length);

  const compactPres = projectReadingControlPresentation(compactSnapshot);
  assert.equal(compactPres.widthClass, 'compact');
  assert.equal(compactPres.isWideLayout, false);
  assert.equal(compactPres.panelMaxWidthVp, 420);
  assert.equal(compactPres.fontGridColumns, 3);
  assert.equal(compactPres.canPrevChapter, false);
  assert.equal(compactPres.canNextChapter, true);
  assert.equal(compactPres.ttsRequiresPrivacyAdmission, true);

  const widePres = projectReadingControlPresentation(compactSnapshot, 840);
  assert.equal(widePres.widthClass, 'expanded');
  assert.equal(widePres.isWideLayout, true);
  assert.equal(widePres.panelMaxWidthVp, 560);
  assert.equal(widePres.sheetMaxHeightVp, 460);
  assert.equal(widePres.fontGridColumns, 4);

  // DEV-TTS-03: un-admitted TTS toggle resolves to AdmitTtsPrivacy rather than ToggleTts
  assert.deepEqual(resolveReadingControlTtsToggleIntent(compactSnapshot), { kind: 'AdmitTtsPrivacy' });

  let privacyAdmitted = false;
  const events: string[] = [];
  const handlers: ReadingControlActionHandlers = {
    seekChapter: (idx) => events.push(`seek:${idx}`),
    setFontSize: (s) => events.push(`fontSize:${s}`),
    setLineHeight: (lh) => events.push(`lineHeight:${lh}`),
    setFont: (id) => events.push(`font:${id}`),
    setTheme: (id) => events.push(`theme:${id}`),
    setBrightness: (b) => events.push(`bright:${b}`),
    setBrightnessAuto: (auto) => events.push(`brightAuto:${auto}`),
    setTurnMode: (m) => events.push(`turn:${m}`),
    toggleAutoPage: () => events.push('autopage:toggle'),
    stopAutoPage: () => events.push('autopage:stop'),
    setAutoPageSpeed: (s) => events.push(`autopage:speed:${s}`),
    toggleTts: () => events.push('tts:toggle'),
    stopTts: () => events.push('tts:stop'),
    stepTts: (dir) => events.push(`tts:step:${dir}`),
    setTtsRate: (r) => events.push(`tts:rate:${r}`),
    admitTtsPrivacy: () => {
      privacyAdmitted = true;
      events.push('tts:admitPrivacy');
    },
    setTtsHideLockScreenTitle: (hidden) => events.push(`tts:lockHide:${hidden}`),
    isTtsPrivacyAdmitted: () => privacyAdmitted,
    openDirectory: () => events.push('dir'),
    openReplaceRules: () => events.push('replace'),
    openSearch: () => events.push('search'),
    toggleBookmark: () => events.push('bookmark'),
    selectModule: (mod) => events.push(`module:${mod}`),
    dismiss: () => events.push('dismiss'),
  };

  // Defense in depth: direct ToggleTts when privacy is not yet admitted redirects to admitTtsPrivacy
  dispatchReadingControlIntent({ kind: 'ToggleTts' }, handlers);
  dispatchReadingControlIntent({ kind: 'ToggleTts' }, handlers);
  dispatchReadingControlIntent({ kind: 'SetLineHeight', lineHeight: 2.15 }, handlers);
  dispatchReadingControlIntent({ kind: 'SetFont', fontId: 'kai' }, handlers);
  dispatchReadingControlIntent({ kind: 'SetBrightnessAuto', automatic: true }, handlers);
  dispatchReadingControlIntent({ kind: 'SetTurnMode', turnMode: 'none' }, handlers);
  dispatchReadingControlIntent({ kind: 'SetAutoPageSpeed', speedSeconds: 0 }, handlers);
  dispatchReadingControlIntent({ kind: 'StopAutoPage' }, handlers);
  dispatchReadingControlIntent({ kind: 'StepTts', direction: 'next' }, handlers);
  dispatchReadingControlIntent({ kind: 'SetTtsRate', rate: 1.5 }, handlers);
  dispatchReadingControlIntent({ kind: 'SetTtsHideLockScreenTitle', hidden: true }, handlers);
  dispatchReadingControlIntent({ kind: 'StopTts' }, handlers);
  dispatchReadingControlIntent({ kind: 'OpenSearch' }, handlers);
  dispatchReadingControlIntent({ kind: 'SelectModule', module: 'appearance' }, handlers);

  assert.deepEqual(events, [
    'tts:admitPrivacy',
    'tts:toggle',
    'lineHeight:2.15',
    'font:kai',
    'brightAuto:true',
    'turn:none',
    'autopage:speed:1',
    'autopage:stop',
    'tts:step:next',
    'tts:rate:1.5',
    'tts:lockHide:true',
    'tts:stop',
    'search',
    'module:appearance',
  ]);
});

test('ReadingControlOverlay.ets preserves VM widget IDs, HDS material, TTS privacy gate, and uses zero pixel sampling', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const overlayPath = path.join(root, 'entry/src/main/ets/features/reading/ui/ReadingControlOverlay.ets');
  const source = fs.readFileSync(overlayPath, 'utf8');

  for (const requiredId of [
    'reader-control-panel-root',
    'reader-control-motion-topbar',
    'reader-control-motion-dock',
    'reader-control-chapter-progress-card',
    'reader-control-chapter-slider',
    'reader-control-brightness-slider',
    'reader-control-brightness-auto',
    'reader-control-module-home',
    'reader-control-module-appearance',
    'reader-control-module-tts',
    'reader-control-module-autoPage',
    'reader-control-module-settings',
    'reader-control-entry-directory',
    'reader-control-entry-replace',
    'reader-control-entry-appearance',
    'reader-control-entry-tts',
    'reader-control-entry-autoPage',
    'reader-control-entry-settings',
    'reader-control-font-grid',
    'reader-control-tts-privacy-gate',
    'reader-control-tts-privacy-admit',
    'reader-control-tts-transport-toggle',
    'reader-control-auto-speed-slider',
  ]) {
    assert.ok(source.includes(requiredId), `Expected ReadingControlOverlay.ets to include widget ID: ${requiredId}`);
  }

  assert.ok(source.includes('readerCustomSurfacePaint'), 'Expected adaptive surface material integration via readerCustomSurfacePaint');
  assert.ok(source.includes('ReaderPanelFrame'), 'Expected ReaderPanelFrame surface framing');
  assert.equal(source.includes('sampleReaderControlMotionComposition'), false, 'Declarative overlay must not use manual pixel sampling');
  assert.equal(source.includes('platform/'), false, 'features/reading/ui must not import platform/*');
});

test('AppScope.createAppScopeFromHostDeps and EntryAbility/ReaderRuntimeOwner lifecycle wire cleanly with idempotent shutdown', async () => {
  const teardownOrder: string[] = [];
  let viewMode: BookshelfViewMode = 'cover';
  let shutdownCount = 0;

  const deps = createReadingHostDeps({
    core: {
      request: async () => ({ type: 'result', protocolVersion: 1, requestId: 1, data: {} }),
    },
    images: {
      loadImage: async () => undefined,
      releaseUnretained: async () => { teardownOrder.push('images'); },
    },
    windowAndInteraction: {
      getViewport: () => ({ width: 390, height: 844, topInset: 0, bottomInset: 0, isCompactWidth: true }),
      subscribeViewport: () => (): void => {},
    },
    preferences: {
      getAppearance: () => ({ fontSize: 18, lineHeight: 1.76, fontScale: 1, paragraphSpacing: 12, turnMode: 'flat' }),
      updateAppearance: async () => {},
      subscribeAppearance: () => (): void => {},
    },
    theme: {
      getTheme: () => ({ themeId: 'paper', backgroundColor: '#fff', textColor: '#111', isDark: false }),
      subscribeTheme: () => (): void => {},
    },
    fonts: { listFonts: () => [], getActiveFontId: () => 'serif', setActiveFontId: async () => {} },
    tts: {
      isPrivacyAdmitted: async () => true,
      speak: async () => {},
      pause: async () => {},
      stopAndReleaseSession: async () => { teardownOrder.push('tts'); },
      getPlaybackState: () => ({ status: 'idle', rate: 1 }),
    },
    brightness: { getBrightness: async () => 0.5, setBrightness: async () => {}, restoreSystemBrightness: async () => {} },
    shareAndRecords: { shareText: async () => {}, copyText: async () => {}, recordReadingTime: async () => {} },
  });

  const scope = createAppScopeFromHostDeps({
    deps,
    bookshelfPreferences: {
      getBookshelfViewMode: async () => viewMode,
      setBookshelfViewMode: async (next) => { viewMode = next; },
    },
    shutdownCore: async () => {
      shutdownCount += 1;
      teardownOrder.push('core');
    },
    onDispose: async () => {
      teardownOrder.push('scope');
    },
  });

  assert.equal(scope.getReadingHostDeps().theme.getTheme().themeId, 'paper');
  assert.equal(await scope.preferences.getBookshelfViewMode(), 'cover');
  await scope.preferences.setBookshelfViewMode('list');
  assert.equal(await scope.preferences.getBookshelfViewMode(), 'list');

  // Concurrent + sequential dispose calls must be strictly idempotent
  await Promise.all([scope.dispose(), scope.dispose()]);
  await scope.dispose();
  assert.equal(shutdownCount, 1);
  assert.deepEqual(teardownOrder, ['tts', 'images', 'scope', 'core']);

  // Verify EntryAbility and ReaderRuntimeOwner wire AppScope lifecycle cleanly
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const entryAbilitySource = fs.readFileSync(path.join(root, 'entry/src/main/ets/entryability/EntryAbility.ets'), 'utf8');
  const runtimeOwnerSource = fs.readFileSync(path.join(root, 'entry/src/main/ets/app/ReaderRuntimeOwner.ts'), 'utf8');

  assert.ok(entryAbilitySource.includes('owner.installAppScope('), 'EntryAbility.onCreate must install AppScope');
  assert.ok(entryAbilitySource.includes('getAppScope(): AppScope | undefined'), 'EntryAbility must expose explicit AppScope accessor');
  assert.ok(entryAbilitySource.includes('scope.dispose()'), 'EntryAbility.onDestroy must dispose AppScope when releasing final ability');
  assert.ok(runtimeOwnerSource.includes('installAppScope('), 'ReaderRuntimeOwner must expose installAppScope');
  assert.ok(runtimeOwnerSource.includes('getAppScope(): AppScope'), 'ReaderRuntimeOwner must expose getAppScope');
  assert.ok(runtimeOwnerSource.includes('appScopeShuttingDown'), 'ReaderRuntimeOwner must guard against circular AppScope/close reentrancy');
});
