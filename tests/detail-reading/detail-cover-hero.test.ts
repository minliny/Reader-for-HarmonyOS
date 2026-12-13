import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DETAIL_WIDE_CONTENT_MAX_WIDTH,
  detailCoverUsesDarkBackdrop, resolveDetailCoverBackdropHeight, resolveDetailCoverDecodeSize,
  resolveDetailCoverHeroGeometry, resolveDetailCoverHeroMotion, resolveDetailPaperMinHeight,
  resolveDetailViewportSize,
} from '../../entry/src/main/ets/features/reading/presentation/DetailCoverHeroPolicy.ts';

test('the placeholder has the reference portrait size and crosses into the paper sheet', () => {
  assert.deepEqual(resolveDetailCoverHeroGeometry(366, 809, 44), {
    coverWidth: 135,
    coverHeight: 188,
    coverTop: 60,
    coverBottom: 248,
    capHeight: 53,
    sheetTop: 195,
  });
});

test('portrait, square and album art follow their true aspect ratios', () => {
  const portrait = resolveDetailCoverHeroGeometry(366, 809, 44, 5 / 7);
  assert.equal(portrait.coverHeight, 188);
  assert.ok(Math.abs(portrait.coverWidth - 134.29) < 0.01);
  assert.equal(portrait.coverTop, 60);
  const narrowNovel = resolveDetailCoverHeroGeometry(366, 809, 44, 2 / 3);
  assert.ok(Math.abs(narrowNovel.coverWidth - 125.33) < 0.01);

  const square = resolveDetailCoverHeroGeometry(366, 809, 44, 1);
  assert.deepEqual([square.coverWidth, square.coverHeight, square.capHeight, square.sheetTop], [160, 160, 45, 175]);
  const nearSquare = resolveDetailCoverHeroGeometry(366, 809, 44, 1.125);
  assert.deepEqual([nearSquare.coverWidth, nearSquare.coverHeight], [160, 142.22222222222223]);
  assert.equal(resolveDetailCoverHeroGeometry(366, 809, 44, 0.9375).coverWidth, 150);

  const album = resolveDetailCoverHeroGeometry(366, 809, 44, 4 / 3);
  assert.deepEqual(album, {
    coverWidth: 188,
    coverHeight: 141,
    coverTop: 72,
    coverBottom: 213,
    capHeight: 44,
    sheetTop: 169,
  });
});

test('extreme covers preserve size limits and grow tall art when the window allows it', () => {
  const veryTall = resolveDetailCoverHeroGeometry(366, 809, 44, 0.5);
  assert.deepEqual([veryTall.coverWidth, veryTall.coverHeight], [120, 240]);
  const tall = resolveDetailCoverHeroGeometry(366, 900, 44, 0.6);
  assert.equal(tall.coverHeight, 200);
  const veryWide = resolveDetailCoverHeroGeometry(366, 809, 44, 2);
  assert.deepEqual([veryWide.coverWidth, veryWide.coverHeight], [188, 128]);
});

test('small windows constrain height and keep cover clear of the navigation buttons', () => {
  const short = resolveDetailCoverHeroGeometry(366, 250, 44, 0.8);
  assert.deepEqual([short.coverWidth, short.coverHeight, short.sheetTop], [64, 80, 96]);
  const narrow = resolveDetailCoverHeroGeometry(200, 809, 44, 4 / 3);
  assert.deepEqual([narrow.coverWidth, narrow.coverHeight, narrow.coverTop], [188, 141, 88]);
  const narrowAndShort = resolveDetailCoverHeroGeometry(200, 120, 44, 4 / 3);
  assert.ok(narrowAndShort.coverBottom <= 120);
  assert.ok(narrowAndShort.coverHeight <= 38.4);
  const compact = resolveDetailCoverHeroGeometry(116, 150, 28);
  assert.ok(compact.coverWidth < 58);
  assert.ok(compact.coverHeight <= 48);
  assert.equal(compact.coverTop, 72);
});

test('classic header placement uses a compact gap below the floating bar without stacking native gaps', () => {
  const classicPortrait = resolveDetailCoverHeroGeometry(366, 809, 104, 0, true);
  assert.equal(classicPortrait.coverTop, 118);
  assert.equal(classicPortrait.coverHeight, 188);
  const classicAlbum = resolveDetailCoverHeroGeometry(366, 809, 104, 4 / 3, true);
  assert.equal(classicAlbum.coverTop, 118);
  assert.equal(classicAlbum.coverHeight, 141);
});

test('unavailable metrics and invalid image sizes use safe reference geometry', () => {
  const initial = resolveDetailCoverHeroGeometry(366, 809, 0);
  assert.deepEqual(resolveDetailCoverHeroGeometry(Number.NaN, Infinity, Number.NaN, Infinity), initial);
  assert.deepEqual(resolveDetailCoverHeroGeometry(-1, 0, -1, -1), initial);
  assert.equal(resolveDetailCoverHeroGeometry(100, 8, 0).sheetTop >= 0, true);
});

test('the upward scroll leaves the backdrop behind the cover and fades the cover as paper takes over', () => {
  const half = resolveDetailCoverHeroMotion(42.3, 188, false);
  assert.ok(Math.abs(half.backgroundY + 14.805) < 0.0001);
  assert.equal(half.backgroundScale, 1);
  assert.ok(Math.abs(half.coverY + 30.456) < 0.0001);
  assert.ok(Math.abs(half.coverScale - 0.92) < 0.0001);
  assert.ok(Math.abs(half.coverOpacity - 0.25) < 0.0001);

  const pastCover = resolveDetailCoverHeroMotion(280, 188, false);
  assert.equal(pastCover.coverScale, 0.84);
  assert.equal(pastCover.coverOpacity, 0);
});

test('visible covers stay above the scrolling title across the full upward range', () => {
  for (const ratio of [5 / 7, 2 / 3, 1, 4 / 3]) {
    const { coverTop, coverBottom, coverHeight } = resolveDetailCoverHeroGeometry(366, 809, 44, ratio);
    const fadeDistance = Math.max(72, Math.min(108, coverHeight * 0.45));
    const offsets = Array.from({ length: Math.floor(coverHeight * 4) + 1 }, (_, index) => index / 4);
    offsets.push(fadeDistance, coverHeight);
    for (const up of offsets) {
      const { coverY, coverScale, coverOpacity } = resolveDetailCoverHeroMotion(up, coverHeight, false);
      if (coverOpacity > 0) {
        const paintedBottom = coverTop + coverY + coverHeight * coverScale;
        const titleTop = coverBottom + 12 - up;
        assert.ok(paintedBottom <= titleTop, `ratio ${ratio}, scroll ${up}: ${paintedBottom} > ${titleTop}`);
      }
      if (up >= fadeDistance) assert.equal(coverOpacity, 0, `ratio ${ratio}, scroll ${up}`);
    }
  }
});

test('pulling down keeps the backdrop pinned, stretches it and moves the cover with damping', () => {
  const half = resolveDetailCoverHeroMotion(-36, 220, false);
  assert.equal(half.backgroundY, 0);
  assert.equal(half.backgroundScale, 1.045);
  assert.equal(half.coverY, 13.68);
  assert.equal(half.coverScale, 1.035);
  assert.equal(half.coverOpacity, 1);

  const deepPull = resolveDetailCoverHeroMotion(-120, 220, false);
  assert.equal(deepPull.backgroundScale, 1.09);
  assert.equal(deepPull.coverScale, 1.07);
});

test('the backdrop covers the moving paper corners without painting below the hero', () => {
  for (const ratio of [5 / 7, 1, 4 / 3]) {
    const { sheetTop, coverHeight } = resolveDetailCoverHeroGeometry(366, 809, 44, ratio);
    for (const reduceMotion of [false, true]) {
      for (const offset of [-140, -36, 0, 49.5, sheetTop, sheetTop + 28, 809, 10000]) {
        const motion = resolveDetailCoverHeroMotion(offset, coverHeight, reduceMotion);
        const height = resolveDetailCoverBackdropHeight(sheetTop, offset, motion);
        const paperCornerBottom = sheetTop + 28 - offset;
        const paintedBottom = motion.backgroundY + height * motion.backgroundScale;
        if (paperCornerBottom > 0) {
          assert.ok(motion.backgroundY <= 0, 'the status-bar edge stays covered while pulling down');
          assert.ok(Math.abs(paintedBottom - paperCornerBottom) < 0.001, `offset ${offset}`);
        } else {
          assert.equal(height, 0);
          assert.ok(paintedBottom <= 0);
        }
      }
    }
  }
  const rest = resolveDetailCoverHeroMotion(NaN, 188, false);
  assert.equal(resolveDetailCoverBackdropHeight(195, NaN, rest), 223);
});

test('reduced motion follows the document with an anchored backdrop and no scale or opacity changes', () => {
  assert.deepEqual(resolveDetailCoverHeroMotion(110, 220, true),
    { backgroundY: -110, backgroundScale: 1, coverY: -110, coverScale: 1, coverOpacity: 1 });
  assert.deepEqual(resolveDetailCoverHeroMotion(-40, 220, true),
    { backgroundY: 0, backgroundScale: 1, coverY: 40, coverScale: 1, coverOpacity: 1 });
});

test('a stationary or unavailable scroll offset keeps the stage at rest', () => {
  const rest = { backgroundY: 0, backgroundScale: 1, coverY: 0, coverScale: 1, coverOpacity: 1 };
  assert.deepEqual(resolveDetailCoverHeroMotion(0, 0, false), rest);
  assert.deepEqual(resolveDetailCoverHeroMotion(NaN, 220, false), rest);
});

test('chrome changes contrast independently as the paper edge reaches each chrome probe', () => {
  assert.equal(detailCoverUsesDarkBackdrop(-20, 226, 22), true);
  assert.equal(detailCoverUsesDarkBackdrop(203.9, 226, 22), true);
  assert.equal(detailCoverUsesDarkBackdrop(204, 226, 22), false);
  assert.equal(detailCoverUsesDarkBackdrop(160, 226, 64), true);
  assert.equal(detailCoverUsesDarkBackdrop(162, 226, 64), false);
  assert.equal(detailCoverUsesDarkBackdrop(203.9, 196, 22), false);
  assert.equal(detailCoverUsesDarkBackdrop(NaN, 226, 22), true);
});

test('the initial decode uses the physical frame while measured covers preserve the authored shape', () => {
  assert.deepEqual(resolveDetailCoverDecodeSize(553, 770, 0), { width: 553, height: 770 });
  assert.deepEqual(resolveDetailCoverDecodeSize(728, 546, 4 / 3), { width: 728, height: 546 });
  assert.deepEqual(resolveDetailCoverDecodeSize(728, 490, 2), { width: 980, height: 490 });
  assert.deepEqual(resolveDetailCoverDecodeSize(476, 906, 0.5), { width: 476, height: 952 });
});

test('the decode preserves extreme aspect ratios without requesting an unbounded bitmap', () => {
  assert.deepEqual(resolveDetailCoverDecodeSize(476, 900, 0.015), { width: 27, height: 1800 });
  assert.deepEqual(resolveDetailCoverDecodeSize(728, 490, 8), { width: 1456, height: 182 });
  assert.deepEqual(resolveDetailCoverDecodeSize(NaN, 0, Infinity), { width: 1, height: 1 });
});

test('detail viewport prefers measured container size over global window fallback', () => {
  assert.equal(DETAIL_WIDE_CONTENT_MAX_WIDTH, 880);
  assert.deepEqual(resolveDetailViewportSize(480, 700, 1080, 900), { width: 480, height: 700 });
  assert.deepEqual(resolveDetailViewportSize(0, 0, 390, 844), { width: 390, height: 844 });
  assert.deepEqual(resolveDetailViewportSize(NaN, -1, 0, NaN), { width: 366, height: 809 });
  assert.equal(resolveDetailPaperMinHeight(700), 700);
  assert.equal(resolveDetailPaperMinHeight(0), 809);
});
