import assert from 'node:assert/strict';
import test from 'node:test';
import { readerAppColor } from '../../entry/src/main/ets/ui/foundation/ReaderAppColors.ts';
import {
  READER_CONTROL_BRIGHTNESS_MAX,
  READER_CONTROL_BRIGHTNESS_MIN,
  READER_CONTROL_BRIGHTNESS_TRACK_WIDTH,
} from '../../entry/src/main/ets/features/reading/ui/ReaderControlGeometry.ts';
import {
  detectBrightnessBoundaryEdge,
  lerpReaderArgbColor,
  READER_BRIGHTNESS_SUN_RAY_ANGLES,
  READER_BRIGHTNESS_TRACK_ACTIVE_WIDTH,
  readerBrightnessNormalized,
  readerBrightnessTrackWidth,
  sampleBrightnessOverscroll,
  sampleBrightnessSunVisual,
} from '../../entry/src/main/ets/features/reading/ui/ReaderBrightnessRailMotion.ts';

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
