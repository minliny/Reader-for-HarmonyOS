import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import { RemoteReadingGatewayError } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';
import {
  ReaderContentSearchPublication,
  projectReaderControlSearchContinuation,
  readerControlSearchCacheScopeText,
  type ReaderContentSearchGateway,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderContentSearchPublication.ts';
import {
  createReaderControlSessionState,
  enterReaderControlModule,
  openReaderControlSession,
  readerControlCanSeekProgress,
  readerControlCanStepChapter,
  readerControlContentLocation,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import {
  READER_CONTROL_DIRECTORY_TAB_GAP,
  readerControlDirectoryCatalogViewportHeight,
  resolveReaderControlSearchEditingContext,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryGeometry.ts';
import {
  READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT,
  READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH,
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH,
  READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT,
  ReaderControlPanelLayoutGeometry,
  readerControlBookmarkPillHitBounds,
  readerControlBrightnessAutoHitRegion,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import { resolveReaderControlLayout } from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { bindReaderWindowMetricsSource } from '../../entry/src/main/ets/ui/foundation/ReaderWindowEnvironment.ts';
import {
  ReaderInsetsVp,
  ReaderKeyboardAreaVp,
  ReaderRectVp,
  ReaderWindowMetricsSnapshot,
  createDefaultReaderWindowMetrics,
} from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';
import {
  ReaderEditingVisibility,
  readerEditableLocalAreaChanged,
  type ReaderEditingTarget,
} from '../../entry/src/main/ets/ui/layout/ReaderEditingVisibility.ts';
import {
  readerEditingReveal,
  readerKeyboardViewport,
} from '../../entry/src/main/ets/ui/layout/ReaderKeyboardGeometry.ts';

let liveMetrics: ReaderWindowMetricsSnapshot = createDefaultReaderWindowMetrics();
bindReaderWindowMetricsSource((): ReaderWindowMetricsSnapshot => liveMetrics);

function makeMetrics(
  width: number,
  height: number,
  options?: {
    systemFontScale?: number;
    safeTop?: number;
    safeBottom?: number;
    keyboardTop?: number;
  },
): ReaderWindowMetricsSnapshot {
  const safeTop = options?.safeTop ?? 0;
  const safeBottom = options?.safeBottom ?? 0;
  const keyboardTop = options?.keyboardTop;
  const metrics = new ReaderWindowMetricsSnapshot(
    new ReaderRectVp(0, 0, width, height),
    new ReaderRectVp(0, 0, width, height),
    new ReaderInsetsVp(0, safeTop, 0, safeBottom),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    new ReaderInsetsVp(),
    3,
    options?.systemFontScale ?? 1,
    1,
    true,
    safeTop,
    new ReaderRectVp(0, 0, width, safeTop),
  );
  metrics.ready = true;
  if (keyboardTop !== undefined && keyboardTop < height) {
    metrics.keyboardArea = new ReaderKeyboardAreaVp(true, true, [
      new ReaderRectVp(0, keyboardTop, width, height - keyboardTop),
    ]);
  }
  return metrics;
}

test('QuickHome bookmark pill, brightness rail hit width, and domain slider availability stay bounded and accessible', () => {
  // Bookmark lane [32, 36] & card [104, 112]: bookmark pill hit region must stay inside bookmarkLaneHeight (34vp)
  // and never bleed into chapterRow above or progressRow slider below.
  assert.equal(READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, 108);
  const pillHit = readerControlBookmarkPillHitBounds(24, 34);
  assert.equal(pillHit.y, -5);
  assert.equal(pillHit.height, 34);
  // Relative to the 34vp lane (pill centered at top=5..29), top edge is 5 + (-5) = 0 and bottom is 0 + 34 = 34.
  const pillTopInLane = (34 - 24) / 2 + pillHit.y;
  assert.equal(pillTopInLane, 0);
  assert.equal(pillTopInLane + pillHit.height, 34);

  // Larger font scale increases lane height; hit region grows up to 44vp while never exceeding the lane.
  const scaledPillHit = readerControlBookmarkPillHitBounds(36, 42);
  assert.equal(scaledPillHit.height, 42);
  assert.equal((42 - 36) / 2 + scaledPillHit.y, 0);

  // Brightness rail touch hit width aligns with the 38vp rail capsule rather than overflowing at 44vp.
  assert.equal(READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  assert.equal(READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  const autoHit = readerControlBrightnessAutoHitRegion(
    READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH,
    READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT,
  );
  assert.equal(autoHit.x, 0);
  assert.equal(autoHit.width, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH);
  assert.ok(autoHit.height >= 44);

  // Domain slider availability disables seeking when no readable chapters exist, without transient tokens.
  assert.equal(readerControlCanSeekProgress({ totalChapters: 0 }, []), false);
  assert.equal(readerControlCanSeekProgress({ totalChapters: 0 }, [{ navigable: false }]), false);
  assert.equal(readerControlCanSeekProgress({ totalChapters: 0 }, [{ navigable: true }]), true);
  assert.equal(readerControlCanSeekProgress({ totalChapters: 1 }, []), true);
  assert.equal(readerControlCanStepChapter({ chapterIndex: 0, readableChapterPosition: -1, totalChapters: 0 }, [], 1), false);
});

test('Directory catalog viewport height deducts the 6vp tab-to-catalog gap across normal sheets and short windows', () => {
  try {
    const session = openReaderControlSession(createReaderControlSessionState(), 0);
    const directory = enterReaderControlModule(session, 'directory', 0);

    for (const scenario of [
      { width: 390, height: 844, expanded: false, safeBottom: 24, tabHeight: 32 },
      { width: 580, height: 340, expanded: false, safeBottom: 0, tabHeight: 32 },
      { width: 820, height: 844, expanded: true, safeBottom: 24, tabHeight: 56 },
    ]) {
      liveMetrics = makeMetrics(scenario.width, scenario.height, { safeBottom: scenario.safeBottom });
      const layout = resolveReaderControlLayout(
        scenario.width,
        scenario.height,
        scenario.expanded,
        liveMetrics,
        0,
        undefined,
        true,
      );
      const geometry = new ReaderControlPanelLayoutGeometry({
        layout: () => layout,
        visualVisibilityProgress: () => 1,
        visualExpansionProgress: () => 1,
        visualDirectSheet: () => true,
        controlPresented: () => true,
        directSheetEnabled: () => true,
        reduceMotion: () => false,
        dockAlignment: () => 'center',
        directSheetTranslateY: () => 0,
        dockTranslateY: () => 0,
        editingOffset: () => 0,
        contentLocation: () => readerControlContentLocation(directory),
        baseContentLocation: () => readerControlContentLocation(session),
        rootScreenX: () => 0,
        rootScreenY: () => 0,
        nativeMotionActive: () => false,
        launchActive: () => false,
        launchFrame: () => assert.fail('unexpected launch frame'),
      });
      const availableHeight = geometry.directSheetContentEditingHeight();
      const tabStripHeight = Math.max(44, scenario.tabHeight + 12);
      const catalogHeight = readerControlDirectoryCatalogViewportHeight(availableHeight, scenario.tabHeight);
      assert.equal(READER_CONTROL_DIRECTORY_TAB_GAP, 6);
      assert.ok(
        Math.abs((tabStripHeight + READER_CONTROL_DIRECTORY_TAB_GAP + catalogHeight) - availableHeight) < 1e-6,
        `expected exact sheet budget for ${scenario.width}x${scenario.height}`,
      );
    }
  } finally {
    liveMetrics = createDefaultReaderWindowMetrics();
  }
});

test('Directory editingHost dismisses reveal capacity cleanly on blur/tab switch', () => {
  const editing = new ReaderEditingVisibility();
  const metrics = makeMetrics(390, 844, { keyboardTop: 500 });
  let focused = true;
  let translated = 0;
  let queued: Array<() => void> = [];
  let measureCount = 0;

  editing.mount({
    current: () => true,
    metrics: () => metrics,
    viewport: () => new ReaderRectVp(0, 0, 390, 844),
    scroll: () => {},
    translate: (delta: number) => { translated += delta; },
  });

  const target: ReaderEditingTarget = {
    id: 'reader-directory-filter:test',
    current: () => focused,
    measure: () => {
      measureCount += 1;
      return { field: new ReaderRectVp(24, 520 - translated, 300, 30) };
    },
    afterLayout: (action: () => void) => {
      queued.push(action);
      return true;
    },
  };

  editing.focus(target);
  // First queued frame must measure and reveal directly (no intermediate revealText hop).
  assert.equal(queued.length, 1);
  queued.shift()!();
  assert.equal(measureCount, 1);
  while (queued.length > 0) {
    const next = queued.shift()!;
    next();
  }
  assert.ok(translated > 0);
  assert.equal(editing.capacity, 'visible');

  // Dismissing (on tab switch / back) clears editing capacity and resets host target.
  focused = false;
  editing.dismiss();
  assert.equal(editing.capacity, 'geometry-unknown');
});

test('Search editing context height avoids overestimation and upward-push oscillation loops', () => {
  // Simulate directSheet search where availableHeight is 400vp when keyboard opens at y=500.
  const metrics = makeMetrics(390, 844, { safeTop: 44, keyboardTop: 500 });
  const viewportRect = new ReaderRectVp(0, 0, 390, 844);
  const keyboardLane = readerKeyboardViewport(metrics, viewportRect);

  // DirectSheet case: SearchBar starts at y=160, availableHeight=400.
  // Old bug used height=max(field+12, availableHeight)=400, pushing 160+400=560 past keyboardTop(500).
  // Fixed context uses intrinsic bar+task height (around 122vp), fitting comfortably above keyboardTop.
  const sheetField = new ReaderRectVp(20, 160, 260, 36);
  const sheetContext = resolveReaderControlSearchEditingContext(
    sheetField,
    340,
    true,
    1,
    keyboardLane.rect.height,
  );
  assert.ok(sheetContext.height < 150, `expected bounded context height, got ${sheetContext.height}`);
  const sheetReveal = readerEditingReveal(keyboardLane, sheetContext);
  assert.equal(sheetReveal.capacity, 'visible');
  assert.equal(sheetReveal.scrollDeltaVp, 0);

  // Quick-dock case near bottom: field at y=520 is occluded by keyboard at y=500.
  // First reveal lifts once; second verify pass must see scrollDeltaVp=0 (no oscillation loop).
  const quickField = new ReaderRectVp(20, 520, 260, 36);
  const firstContext = resolveReaderControlSearchEditingContext(
    quickField,
    286,
    true,
    1,
    keyboardLane.rect.height,
  );
  const firstReveal = readerEditingReveal(keyboardLane, firstContext);
  assert.equal(firstReveal.capacity, 'reveal');
  assert.ok(firstReveal.scrollDeltaVp > 0);

  const liftedField = new ReaderRectVp(
    quickField.left,
    quickField.top - firstReveal.scrollDeltaVp,
    quickField.width,
    quickField.height,
  );
  const secondContext = resolveReaderControlSearchEditingContext(
    liftedField,
    286,
    true,
    1,
    keyboardLane.rect.height,
  );
  // Context height remains invariant across upward sheet movement even if availableHeight grows.
  assert.equal(secondContext.height, firstContext.height);
  const secondReveal = readerEditingReveal(keyboardLane, secondContext);
  assert.equal(secondReveal.capacity, 'visible');
  assert.ok(Math.abs(secondReveal.scrollDeltaVp) < 1e-6);
});

test('Search publication & projections clarify cached scope, loadingMore, retryable errors, and retired pagination', async () => {
  assert.equal(
    readerControlSearchCacheScopeText({ cachedChapters: 0, totalChapters: 120 }, true),
    '仅在已缓存章节中搜索：当前已缓存 0 / 120 章，请先缓存章节',
  );
  assert.equal(
    readerControlSearchCacheScopeText({ cachedChapters: 12, totalChapters: 120 }, true),
    '仅在已缓存章节中搜索：已缓存 12 / 120 章',
  );
  assert.equal(
    readerControlSearchCacheScopeText({ cachedChapters: 120, totalChapters: 120 }, true),
    '已缓存全部 120 章（已覆盖全书正文）',
  );

  const pub = new ReaderContentSearchPublication();
  let callIndex = 0;
  let resolvePage2!: (value: { results: never[]; offset: number; limit: number; hasMore: boolean; nextCursor?: string }) => void;
  let rejectPage2!: (err: Error) => void;
  const gateway: ReaderContentSearchGateway = {
    readContentSearchCacheScope: async () => ({ cachedChapters: 5, totalChapters: 20 }),
    searchContentPage: async (_bookId, _keyword, _limit, offset, _isCurrent, _cursor) => {
      callIndex += 1;
      if (callIndex === 1) {
        return Promise.reject(new RemoteReadingGatewayError('unavailable', '网络连接失败'));
      }
      if (callIndex === 2) {
        return {
          results: [{
            sourceId: 'src',
            bookId: 'book-1',
            bookName: 'Book',
            chapterIndex: 0,
            chapterOffset: 10,
            matchLength: 2,
            snippetStart: 0,
            chapterTitle: '第一章',
            snippet: '测试内容',
          }],
          offset,
          limit: 30,
          hasMore: true,
          nextCursor: 'cursor-1',
        };
      }
      if (callIndex === 3) {
        return new Promise((_resolve, reject) => {
          rejectPage2 = reject;
        });
      }
      if (callIndex === 4) {
        return new Promise((resolve) => {
          resolvePage2 = resolve as unknown as typeof resolvePage2;
        });
      }
      return {
        results: [{
          sourceId: 'src',
          bookId: 'book-1',
          bookName: 'Book',
          chapterIndex: 1,
          chapterOffset: 5,
          matchLength: 2,
          snippetStart: 0,
          chapterTitle: '第二章',
          snippet: '单页结果',
        }],
        offset,
        limit: 30,
        hasMore: false,
      };
    },
    closeContentSearch: async () => {},
  };

  // 1) Initial error retains keyword so retry can re-run seamlessly.
  pub.run(gateway, 'book-1', '测试', 30, () => true, () => {});
  await drainTasks();
  const errState = pub.stateAt(0);
  assert.equal(errState.kind, 'error');
  if (errState.kind === 'error') {
    assert.equal(errState.keyword, '测试');
    assert.equal(errState.message, '网络连接失败');
  }

  // 2) Successful first page with hasMore exposes loadMore affordance + cacheScope.
  pub.run(gateway, 'book-1', '测试', 30, () => true, () => {});
  await drainTasks();
  const page1 = pub.stateAt(0);
  assert.equal(page1.kind, 'results');
  if (page1.kind === 'results') {
    assert.deepEqual(page1.cacheScope, { cachedChapters: 5, totalChapters: 20 });
    const cont = projectReaderControlSearchContinuation(page1);
    assert.equal(cont.actionKind, 'loadMore');
    assert.equal(cont.actionLabel, '加载更多');
    assert.equal(cont.isError, false);
  }

  // 3) Transient continuation error exposes retryable error detail.
  pub.needMore('book-1', 30, () => true, () => {});
  rejectPage2(new RemoteReadingGatewayError('unavailable', '超时请重试'));
  await drainTasks();
  const failedMore = pub.stateAt(0);
  assert.equal(failedMore.kind, 'results');
  if (failedMore.kind === 'results') {
    const cont = projectReaderControlSearchContinuation(failedMore);
    assert.equal(cont.actionKind, 'retry');
    assert.equal(cont.actionLabel, '重试');
    assert.equal(cont.isError, true);
    assert.match(cont.statusText, /超时请重试/);
  }

  // 4) In-flight retry enters loadingMore cleanly without flipping to '重新搜索' or keeping error banner.
  pub.more('book-1', 30, () => true, () => {});
  const retrying = pub.stateAt(0);
  assert.equal(retrying.kind, 'results');
  if (retrying.kind === 'results') {
    const cont = projectReaderControlSearchContinuation(retrying);
    assert.equal(cont.isLoadingMore, true);
    assert.equal(cont.isError, false);
    assert.equal(cont.actionKind, 'none');
    assert.equal(cont.statusText, '正在加载更多结果…');
  }
  resolvePage2({ results: [], offset: 1, limit: 30, hasMore: true, nextCursor: 'cursor-2' });
  await drainTasks();

  // 5) Retiring presentation transitions cleanly to reSearch while preserving loaded results and clickable scope.
  const visit = pub.attachResultScroll();
  const activeScope = pub.resultScrollScopeFor(retiredOrLive(pub));
  assert.ok(activeScope > 0);
  pub.rememberResultScroll(visit, activeScope, 6);
  assert.equal(pub.retirePresentation(), true);
  const retired = pub.stateAt(0);
  assert.equal(retired.kind, 'results');
  assert.equal(pub.resultScrollScopeFor(retired), activeScope);
  assert.equal(pub.resultScrollAnchor(visit, activeScope), 6);
  if (retired.kind === 'results') {
    assert.equal(retired.results.length, 1);
    const cont = projectReaderControlSearchContinuation(retired);
    assert.equal(cont.actionKind, 'reSearch');
    assert.equal(cont.actionLabel, '重新搜索');
  }

  // Retiring a single-page result set (no hasMore) also keeps results + active scope intact.
  pub.run(gateway, 'book-1', '单页', 30, () => true, () => {});
  await drainTasks();
  const singlePage = pub.stateAt(0);
  assert.equal(singlePage.kind, 'results');
  const singleScope = pub.resultScrollScopeFor(singlePage);
  assert.ok(singleScope > 0);
  assert.equal(pub.retirePresentation(), false);
  assert.equal(pub.stateAt(0), singlePage);
  assert.equal(pub.resultScrollScopeFor(singlePage), singleScope);

  // Full cancel() resets state to idle, clears results/anchors, and zeroes scroll scope.
  pub.cancel();
  const cancelled = pub.stateAt(0);
  assert.deepEqual(cancelled, { kind: 'idle' });
  assert.equal(pub.resultScrollScopeFor(cancelled), 0);
  assert.equal(pub.resultScrollScopeFor(singlePage), 0);
  assert.equal(pub.resultScrollAnchor(visit, singleScope), 0);
});

function retiredOrLive(pub: ReaderContentSearchPublication) {
  return pub.stateAt(0);
}

test('readerEditableLocalAreaChanged ignores pure ancestor scroll and sub-epsilon jitter', () => {
  const base = { width: 294, height: 44, x: 0, y: 0 };
  // Pure ancestor scroll moves globalPosition only; local width/height/position stay identical.
  assert.equal(readerEditableLocalAreaChanged(base, { width: 294, height: 44, x: 0, y: 0 }), false);
  // Sub-epsilon rounding jitter (<= 0.5vp) is ignored.
  assert.equal(readerEditableLocalAreaChanged(base, { width: 294.5, height: 43.5, x: 0.4, y: -0.5 }), false);
  // Multiline height growth, width resize, initial layout from 0, and local sibling shift trigger reveal.
  assert.equal(readerEditableLocalAreaChanged(base, { width: 294, height: 68, x: 0, y: 0 }), true);
  assert.equal(readerEditableLocalAreaChanged(base, { width: 260, height: 44, x: 0, y: 0 }), true);
  assert.equal(readerEditableLocalAreaChanged({ width: 0, height: 0, x: 0, y: 0 }, base), true);
  assert.equal(readerEditableLocalAreaChanged(base, { width: 294, height: 44, x: 0, y: 12 }), true);
  assert.equal(readerEditableLocalAreaChanged(base, { width: 294, height: 44, x: 8, y: 0 }), true);
  // Non-finite dimensions trigger reveal rather than suppressing a layout transition.
  assert.equal(readerEditableLocalAreaChanged({ width: Number.NaN, height: 44, x: 0, y: 0 }, base), true);
  assert.equal(readerEditableLocalAreaChanged(base, { width: 294, height: Number.NaN, x: 0, y: 0 }), true);
});
