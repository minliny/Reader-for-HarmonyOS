import assert from 'node:assert/strict';
import test from 'node:test';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderAppColors.ts';
import {
  READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  READER_CONTROL_BRIGHTNESS_CONTROL_GAP, READER_CONTROL_BRIGHTNESS_ICON_SIZE,
  READER_CONTROL_BRIGHTNESS_ICON_TOP, READER_CONTROL_BRIGHTNESS_MAX, READER_CONTROL_BRIGHTNESS_MIN,
  READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT, READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT,
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT,
  READER_CONTROL_BRIGHTNESS_TRACK_WIDTH, readerControlBrightnessAutoMarginTop,
  readerControlBrightnessMinRailHeight, readerControlBrightnessTrackHeight,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts';
import {
  detectBrightnessAutoTransition,
  detectBrightnessBoundaryEdge,
  lerpReaderArgbColor,
  READER_BRIGHTNESS_AUTO_POP_SCALE,
  READER_BRIGHTNESS_AUTO_PRESSED_SCALE,
  READER_BRIGHTNESS_AUTO_RING_MAX_DIAMETER,
  READER_BRIGHTNESS_AUTO_UNLOCK_SCALE,
  READER_BRIGHTNESS_SUN_RAY_ANGLES,
  READER_BRIGHTNESS_TRACK_ACTIVE_WIDTH,
  readerBrightnessAutoImpulsePeak,
  readerBrightnessAutoRingTargetDiameter,
  readerBrightnessAutoScale,
  readerBrightnessNormalized,
  readerBrightnessTrackWidth,
  sampleBrightnessOverscroll,
  sampleBrightnessSunVisual,
} from '../../entry/src/main/ets/features/reading/ui/ReaderBrightnessSession.ts';

test('readerBrightnessNormalized clamps endpoints and handles non-finite input', () => {
  assert.equal(readerBrightnessNormalized(READER_CONTROL_BRIGHTNESS_MIN), 0);
  assert.equal(readerBrightnessNormalized(READER_CONTROL_BRIGHTNESS_MIN - 25), 0);
  assert.equal(readerBrightnessNormalized(READER_CONTROL_BRIGHTNESS_MAX), 1);
  assert.equal(readerBrightnessNormalized(READER_CONTROL_BRIGHTNESS_MAX + 30), 1);
  assert.equal(readerBrightnessNormalized(50.5), 0.5);
  assert.equal(readerBrightnessNormalized(Number.NaN), 0);
  assert.equal(readerBrightnessNormalized(Number.POSITIVE_INFINITY), 0);
});

test('readerBrightnessTrackWidth expands when active unless reduced motion is enabled', () => {
  assert.equal(readerBrightnessTrackWidth(false, false), READER_CONTROL_BRIGHTNESS_TRACK_WIDTH);
  assert.equal(readerBrightnessTrackWidth(true, false), READER_BRIGHTNESS_TRACK_ACTIVE_WIDTH);
  assert.equal(readerBrightnessTrackWidth(true, true), READER_CONTROL_BRIGHTNESS_TRACK_WIDTH);
  assert.equal(readerBrightnessTrackWidth(false, true), READER_CONTROL_BRIGHTNESS_TRACK_WIDTH);
});

test('detectBrightnessBoundaryEdge identifies min, max, and interior values', () => {
  assert.equal(detectBrightnessBoundaryEdge(READER_CONTROL_BRIGHTNESS_MIN), 'min');
  assert.equal(detectBrightnessBoundaryEdge(0), 'min');
  assert.equal(detectBrightnessBoundaryEdge(READER_CONTROL_BRIGHTNESS_MAX), 'max');
  assert.equal(detectBrightnessBoundaryEdge(120), 'max');
  assert.equal(detectBrightnessBoundaryEdge(50), 'none');
  assert.equal(detectBrightnessBoundaryEdge(Number.NaN), 'none');
});

test('sampleBrightnessOverscroll applies bounded elastic deformation only outside bounds', () => {
  const inside = sampleBrightnessOverscroll(50, 112, false);
  assert.deepEqual(inside, { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' });

  const slightlyOverMax = sampleBrightnessOverscroll(115, 112, false);
  const farOverMax = sampleBrightnessOverscroll(220, 112, false);
  assert.equal(slightlyOverMax.edge, 'max');
  assert.equal(farOverMax.edge, 'max');
  assert.ok(slightlyOverMax.translateY < 0);
  assert.ok(farOverMax.translateY < slightlyOverMax.translateY);
  assert.ok(farOverMax.translateY >= -4.5);
  assert.ok(farOverMax.scaleY > slightlyOverMax.scaleY && farOverMax.scaleY <= 1.04);
  assert.ok(farOverMax.scaleX < slightlyOverMax.scaleX && farOverMax.scaleX >= 0.97);

  const farUnderMin = sampleBrightnessOverscroll(-120, 112, false);
  assert.equal(farUnderMin.edge, 'min');
  assert.ok(farUnderMin.translateY > 0 && farUnderMin.translateY <= 4.5);
  assert.ok(farUnderMin.scaleY > 1 && farUnderMin.scaleY <= 1.04);
  assert.ok(farUnderMin.scaleX < 1 && farUnderMin.scaleX >= 0.97);

  assert.deepEqual(sampleBrightnessOverscroll(200, 112, true), { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' });
  assert.deepEqual(sampleBrightnessOverscroll(200, 0, false), { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' });
});

test('sampleBrightnessSunVisual expands hollow core and rays cleanly inside the 20x20vp icon box', () => {
  assert.equal(READER_BRIGHTNESS_SUN_RAY_ANGLES.length, 8);
  const low = sampleBrightnessSunVisual(READER_CONTROL_BRIGHTNESS_MIN, false);
  const high = sampleBrightnessSunVisual(READER_CONTROL_BRIGHTNESS_MAX, false);
  const highReduced = sampleBrightnessSunVisual(READER_CONTROL_BRIGHTNESS_MAX, true);

  assert.ok(low.coreDiameterVp < high.coreDiameterVp);
  assert.ok(low.coreBorderWidthVp < high.coreBorderWidthVp);
  assert.ok(low.rayLengthVp < high.rayLengthVp);
  assert.ok(low.rayOpacity < high.rayOpacity);
  assert.ok(high.rayRotationDeg > 0);
  assert.equal(highReduced.rayRotationDeg, 0);
  assert.ok(high.rayCenterRadiusVp + high.rayLengthVp / 2 <= 10);
  assert.ok(low.rayCenterRadiusVp - low.rayLengthVp / 2 > low.coreDiameterVp / 2);
  assert.ok(high.rayCenterRadiusVp - high.rayLengthVp / 2 > high.coreDiameterVp / 2);
});

test('lerpReaderArgbColor interpolates theme tokens cleanly across day and night', () => {
  for (const scheme of ['day', 'night'] as const) {
    const start = readerAppColor('TOK_READ_UNREAD', scheme);
    const end = readerAppColor('TOK_ACCENT', scheme);
    assert.equal(lerpReaderArgbColor(start, end, 0), start);
    assert.equal(lerpReaderArgbColor(start, end, 1), end);
    const mid = lerpReaderArgbColor(start, end, 0.5);
    assert.match(mid, /^#[0-9A-F]{8}$/);
    assert.notEqual(mid, start);
    assert.notEqual(mid, end);
  }
  assert.equal(lerpReaderArgbColor('#FF000000', '#FFFFFFFF', 0.5), '#FF808080');
  assert.equal(lerpReaderArgbColor('invalid', '#FF123456', 0.5), '#FF123456');
});

function assertBrightnessRailGeometry(railHeight: number, visualAutoHeight: number): {
  trackHeight: number;
  autoMarginTop: number;
} {
  const trackHeight = readerControlBrightnessTrackHeight(railHeight, visualAutoHeight);
  const hitHeight = Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, visualAutoHeight);
  const autoMarginTop = readerControlBrightnessAutoMarginTop(visualAutoHeight, hitHeight);
  const sunBottom = READER_CONTROL_BRIGHTNESS_ICON_TOP + READER_CONTROL_BRIGHTNESS_ICON_SIZE;
  const trackTop = sunBottom + READER_CONTROL_BRIGHTNESS_CONTROL_GAP;
  const trackBottom = trackTop + trackHeight;
  const buttonTop = trackBottom + autoMarginTop;
  const visualATop = buttonTop + (hitHeight - visualAutoHeight) / 2;
  const visualACenter = visualATop + visualAutoHeight / 2;

  assert.equal(trackTop - sunBottom, READER_CONTROL_BRIGHTNESS_CONTROL_GAP);
  assert.equal(visualATop - trackBottom, READER_CONTROL_BRIGHTNESS_CONTROL_GAP);
  assert.ok(buttonTop >= trackBottom);
  assert.equal(visualACenter, railHeight - READER_CONTROL_BRIGHTNESS_RAIL_WIDTH / 2);
  if (visualAutoHeight <= READER_CONTROL_BRIGHTNESS_RAIL_WIDTH) {
    assert.ok(buttonTop + hitHeight <= railHeight);
  }

  return { trackHeight, autoMarginTop };
}

test('brightness rail keeps symmetric 12vp visual gaps, zero hit overlap, and cap-centered endpoints', () => {
  assert.equal(READER_CONTROL_BRIGHTNESS_CONTROL_GAP, 12);
  assert.equal(READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT, 116);

  const regular = assertBrightnessRailGeometry(
    READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT,
    READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  );
  assert.deepEqual(regular, { trackHeight: 116, autoMarginTop: 4 });

  const compact = assertBrightnessRailGeometry(194, READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE);
  assert.deepEqual(compact, { trackHeight: 112, autoMarginTop: 4 });

  const scaledInsideHit = assertBrightnessRailGeometry(READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT, 24);
  assert.deepEqual(scaledInsideHit, { trackHeight: 114, autoMarginTop: 6 });

  const scaledPastHit = assertBrightnessRailGeometry(READER_CONTROL_BRIGHTNESS_RAIL_HEIGHT, 48);
  assert.deepEqual(scaledPastHit, { trackHeight: 102, autoMarginTop: 12 });
});

test('readerControlBrightnessMinRailHeight reserves the exact 44vp minimum track height', () => {
  const expectedMinRailHeights = new Map<number, number>([
    [20, 126],
    [24, 128],
    [36, 134],
    [48, 140],
  ]);
  for (const visualAutoHeight of [20, 24, 36, 48]) {
    const minRailHeight = readerControlBrightnessMinRailHeight(visualAutoHeight);
    assert.equal(minRailHeight, expectedMinRailHeights.get(visualAutoHeight));
    assert.equal(
      minRailHeight,
      38 + 10 + 10 + 24 + 44 + Math.max(0, visualAutoHeight - 20) / 2,
    );
    assert.equal(
      readerControlBrightnessTrackHeight(minRailHeight, visualAutoHeight),
      READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT,
    );
  }
});

test('detectBrightnessAutoTransition ignores initial admission and unchanged states', () => {
  assert.equal(detectBrightnessAutoTransition(undefined, true), 'none');
  assert.equal(detectBrightnessAutoTransition(undefined, false), 'none');
  assert.equal(detectBrightnessAutoTransition(true, true), 'none');
  assert.equal(detectBrightnessAutoTransition(false, false), 'none');
  assert.equal(detectBrightnessAutoTransition(false, true), 'enabled');
  assert.equal(detectBrightnessAutoTransition(true, false), 'disabled');
});

test('readerBrightnessAutoScale and impulse peak respect press, transition, and reduced motion', () => {
  assert.equal(readerBrightnessAutoScale(false, 1, false), 1);
  assert.equal(readerBrightnessAutoScale(true, 1.14, false), READER_BRIGHTNESS_AUTO_PRESSED_SCALE);
  assert.equal(readerBrightnessAutoScale(false, 1.14, false), 1.14);
  assert.equal(readerBrightnessAutoScale(false, 0.86, false), 0.86);
  assert.equal(readerBrightnessAutoScale(false, Number.NaN, false), 1);
  assert.equal(readerBrightnessAutoScale(false, 0, false), 1);
  assert.equal(readerBrightnessAutoScale(true, 1.14, true), 1);

  assert.equal(readerBrightnessAutoImpulsePeak('enabled', false), READER_BRIGHTNESS_AUTO_POP_SCALE);
  assert.equal(readerBrightnessAutoImpulsePeak('disabled', false), READER_BRIGHTNESS_AUTO_UNLOCK_SCALE);
  assert.equal(readerBrightnessAutoImpulsePeak('none', false), 1);
  assert.equal(readerBrightnessAutoImpulsePeak('enabled', true), 1);
  assert.equal(readerBrightnessAutoImpulsePeak('disabled', true), 1);
});

test('readerBrightnessAutoRingTargetDiameter stays within the 38vp brightness capsule', () => {
  assert.equal(readerBrightnessAutoRingTargetDiameter(20), READER_BRIGHTNESS_AUTO_RING_MAX_DIAMETER);
  assert.equal(readerBrightnessAutoRingTargetDiameter(28), READER_BRIGHTNESS_AUTO_RING_MAX_DIAMETER);
  assert.equal(readerBrightnessAutoRingTargetDiameter(36), READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - 4);
  assert.equal(readerBrightnessAutoRingTargetDiameter(Number.NaN), READER_BRIGHTNESS_AUTO_RING_MAX_DIAMETER);
});
