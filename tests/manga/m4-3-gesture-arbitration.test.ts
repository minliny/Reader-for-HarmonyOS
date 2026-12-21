import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isMangaHorizontalDominantSwipe,
  resolveMangaBoundaryPageIndex,
  resolveMangaBoundaryPullDirection,
  resolveMangaBoundaryTurnDirection,
} from '../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts';

test('M4-3: horizontal swipe requires |offsetX| > |offsetY| (diagonal vertical scroll rejected)', () => {
  assert.equal(isMangaHorizontalDominantSwipe(-80, 90), false);
  assert.equal(isMangaHorizontalDominantSwipe(-80, -80), false);
  assert.equal(isMangaHorizontalDominantSwipe(NaN, 10), false);
  assert.equal(isMangaHorizontalDominantSwipe(-90, 40), true);
  assert.equal(isMangaHorizontalDominantSwipe(75, -20), true);
});

test('M4-3 (MANGA-05): pages 0 and 1 simultaneously visible strictly forbid pull-down previous chapter', () => {
  const pullDownPage = resolveMangaBoundaryPageIndex({
    continuous: true,
    ordinal: 1,
    firstVisiblePage: 0,
    lastVisiblePage: 1,
    isPullDown: true,
  });
  assert.equal(pullDownPage, 0, 'pull-down with page 0 on screen must resolve to page 0');
  assert.equal(
    resolveMangaBoundaryPullDirection({
      horizontal: false,
      isAtEnd: false,
      yOffset: 0,
      pageIndex: pullDownPage,
      totalPages: 5,
      zoom: 1,
      controlsVisible: false,
    }),
    0,
    'MANGA-05: must NOT arm pull-down previous chapter when page 0 and page 1 are both visible',
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: -1,
      distance: 180,
      pageIndex: pullDownPage,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 800,
    }),
    0,
    'MANGA-05: releasing pull-down at page 0 must NOT emit previous chapter turn',
  );
});

test('M4-3: explicit non-first page dual boundary allows intra-chapter previous page', () => {
  const pullDownPage = resolveMangaBoundaryPageIndex({
    continuous: true,
    ordinal: 1,
    firstVisiblePage: 1,
    lastVisiblePage: 2,
    isPullDown: true,
  });
  assert.equal(pullDownPage, 1);
  assert.equal(
    resolveMangaBoundaryPullDirection({
      horizontal: false,
      isAtEnd: false,
      yOffset: 0,
      pageIndex: pullDownPage,
      totalPages: 5,
      zoom: 1,
      controlsVisible: false,
    }),
    -1,
  );
  assert.equal(
    resolveMangaBoundaryTurnDirection({
      horizontal: false,
      boundaryDirection: -1,
      distance: 120,
      pageIndex: pullDownPage,
      totalPages: 5,
      zoom: 1,
      viewportHeight: 800,
    }),
    -1,
  );
});
