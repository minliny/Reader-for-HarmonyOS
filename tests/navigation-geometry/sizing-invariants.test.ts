import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measuredTextReflowClips } from '../../entry/src/main/ets/app/diagnostics/LayoutInvariantNativeAudit.ts';
import { readerCompactSearchHeight } from '../../entry/src/main/ets/ui/foundation/ReaderSearchControlGeometry.ts';
import {
  TOK_CONTENT_MAX_W_PHONE,
  TOK_CONTENT_MAX_W_TABLET,
  TOK_CONTENT_RAIL_W_TABLET,
  TOK_SCREEN_INSET,
} from '../../entry/src/main/ets/ui/foundation/ReaderLayoutTokens.ts';
import {
  readerExpandedVerticalTouchBounds,
  readerScaledBarHeight,
  readerScaledControlHeight,
  readerScaledWidth,
  resolveSourceControlHeight,
} from '../../entry/src/main/ets/ui/foundation/ReaderSurfaceResolvers.ts';
import {
  readerStandardPageSpec,
  type ReaderStandardPageVariant,
} from '../../entry/src/main/ets/ui/layout/ReaderPageShell.ts';

const ALL_STANDARD_VARIANTS: ReaderStandardPageVariant[] = [
  'management',
  'settings',
  'tools',
  'sync',
  'sourceManagement',
  'settingsHome',
  'settingsGeneral',
];

test('every standard page variant enforces a finite tablet content cap <= 720vp', () => {
  assert.equal(TOK_SCREEN_INSET, 16);
  assert.ok(TOK_CONTENT_MAX_W_PHONE >= TOK_CONTENT_RAIL_W_TABLET);
  assert.equal(TOK_CONTENT_MAX_W_TABLET, 720);
  for (const variant of ALL_STANDARD_VARIANTS) {
    const spec = readerStandardPageSpec(variant);
    assert.ok(
      Number.isFinite(spec.maxWidth) && spec.maxWidth > 0 && spec.maxWidth <= TOK_CONTENT_MAX_W_TABLET,
      `${variant} maxWidth=${spec.maxWidth}`,
    );
  }
});

test('readerExpandedVerticalTouchBounds preserves >=44vp hit targets without shrinking oversized scaled controls', () => {
  for (const compactHeight of [26, 28, 30, 32, 34, 40]) {
    const bounds = readerExpandedVerticalTouchBounds(compactHeight);
    assert.equal(bounds.height, 44);
    assert.ok(bounds.y <= 0);
  }
  for (const tallHeight of [44, 52, 68, 84]) {
    const bounds = readerExpandedVerticalTouchBounds(tallHeight);
    assert.equal(bounds.height, tallHeight);
    assert.equal(bounds.y, 0);
  }
});

test('scaled control helpers expand monotonically with fontScale while preserving 1.0x baselines', () => {
  assert.equal(readerScaledWidth(58, 1, 96), 58);
  assert.equal(readerScaledWidth(58, 1.5, 96), 87);
  assert.equal(readerScaledWidth(58, 2.0, 96), 96);

  assert.equal(readerCompactSearchHeight(40, 18, 1), 40);
  assert.equal(readerCompactSearchHeight(40, 18, 1.5), 40);
  assert.equal(readerCompactSearchHeight(40, 18, 2.5), 47);

  const bar1 = readerScaledBarHeight(52, 24, 1, 3);
  const bar2 = readerScaledBarHeight(52, 24, 2, 3);
  assert.equal(bar1, 52);
  assert.ok(bar2 > bar1);
});

test('source management shared controls keep 44vp touch bounds at narrow-phone font scales', () => {
  const availableWidth = 365.7 - TOK_SCREEN_INSET * 2;
  let previousHeight = 0;
  for (const scale of [1, 1.5, 2]) {
    const height = readerScaledControlHeight(36, 18, scale);
    assert.ok(height >= previousHeight);
    assert.ok(readerExpandedVerticalTouchBounds(height).height >= 44);
    assert.ok(readerScaledWidth(58, scale, availableWidth) <= availableWidth);
    previousHeight = height;
  }
});

test('source check category badges admit the measured line at 2.0x without growing at default scale', () => {
  assert.equal(resolveSourceControlHeight('checkCategoryBadge', 1), 28);
  const measuredLine = { independentHeightVp: 34 };
  assert.equal(measuredTextReflowClips('source-check-category', 28, measuredLine), true);
  const height = resolveSourceControlHeight('checkCategoryBadge', 2);
  assert.equal(measuredTextReflowClips('source-check-category', height, measuredLine), false);
  assert.equal(height, 34);
});
