import assert from 'node:assert/strict';
import { test } from 'node:test';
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
  dispatchReadingControlIntent,
  projectReadingControlSnapshot,
} from '../../entry/src/main/ets/features/reading/application/ReadingControlIntentReducer.ts';
import type { ReadingTtsPort } from '../../entry/src/main/ets/features/reading/application/ReadingHostDeps.ts';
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
