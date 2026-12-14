import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDefaultReaderAppearanceSnapshot,
  ReaderCustomFontDescriptor,
  stepReaderAppearanceMetric,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState.ts';
import { createCoreReadingLayout } from '../../entry/src/main/ets/features/reading/application/ReadingMeasurementFacts.ts';
import {
  createNativeReadingPaginationLayoutSignature,
  readerAppearanceParagraphOpticalIndent,
} from '../../entry/src/main/ets/features/reading/ui/ReaderAppearanceRenderStyle.ts';
import {
  createReaderWindowMetricsLayoutKey,
  ReaderReadingLayoutSnapshot,
} from '../../entry/src/main/ets/features/reading/ui/ReaderLayoutGeometry.ts';
import { readerPageBottomJustifyGap } from '../../entry/src/main/ets/features/reading/ui/ReaderPageChromeLayout.ts';
import {
  ReaderPageChromeMeasurements,
  resolveReaderPageChromeLayout,
} from '../../entry/src/main/ets/features/reading/ui/ReaderPageChromeLayout.ts';
import { ReaderWindowMetricsSnapshot } from '../../entry/src/main/ets/ui/foundation/ReaderWindowMetrics.ts';

test('appearance steps preserve the five interaction bounds', () => {
  const appearance = createDefaultReaderAppearanceSnapshot();
  assert.equal(stepReaderAppearanceMetric({ ...appearance, fontSize: 13 }, 'fontSize', -1).fontSize, 12);
  assert.equal(stepReaderAppearanceMetric({ ...appearance, fontSize: 39 }, 'fontSize', 1).fontSize, 40);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, lineHeightMultiplier: 1.23 }, 'lineHeightMultiplier', -1,
  ).lineHeightMultiplier, 1.2);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, lineHeightMultiplier: 2.77 }, 'lineHeightMultiplier', 1,
  ).lineHeightMultiplier, 2.8);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, paragraphSpacing: 0 }, 'paragraphSpacing', -1,
  ).paragraphSpacing, 0);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, paragraphSpacing: 31 }, 'paragraphSpacing', 1,
  ).paragraphSpacing, 32);
  assert.equal(stepReaderAppearanceMetric({ ...appearance, letterSpacing: -1.75 }, 'letterSpacing', -1).letterSpacing, -2);
  assert.equal(stepReaderAppearanceMetric({ ...appearance, letterSpacing: 3.75 }, 'letterSpacing', 1).letterSpacing, 4);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, pageMarginOffset: -11 }, 'pageMarginOffset', -1,
  ).pageMarginOffset, -12);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, pageMarginOffset: 23 }, 'pageMarginOffset', 1,
  ).pageMarginOffset, 24);
});

test('appearance steps preserve rounding, missing margin defaults, and invalid-value handling', () => {
  const appearance = createDefaultReaderAppearanceSnapshot();
  assert.equal(stepReaderAppearanceMetric(appearance, 'fontSize', 1).fontSize, 20);
  assert.equal(stepReaderAppearanceMetric(appearance, 'paragraphSpacing', -1).paragraphSpacing, 10);
  assert.equal(stepReaderAppearanceMetric(appearance, 'lineHeightMultiplier', 1).lineHeightMultiplier, 1.84);
  assert.equal(stepReaderAppearanceMetric(
    { ...appearance, letterSpacing: 0.123 }, 'letterSpacing', -1,
  ).letterSpacing, -0.38);
  assert.equal(stepReaderAppearanceMetric(appearance, 'pageMarginOffset', 1).pageMarginOffset, 2);
  assert.equal(stepReaderAppearanceMetric(appearance, 'pageMarginOffset', -1).pageMarginOffset, -2);
  assert.equal(appearance.pageMarginOffset, undefined);
  assert.equal(stepReaderAppearanceMetric({ ...appearance, fontSize: Infinity }, 'fontSize', 1).fontSize, 40);
  assert.throws(
    () => stepReaderAppearanceMetric({ ...appearance, letterSpacing: NaN }, 'letterSpacing', 1),
    { name: 'RangeError', message: 'letterSpacing must be a finite number' },
  );
});

test('Core rounds viewport axes while native pagination retains the original measurements', () => {
  const layout = new ReaderReadingLayoutSnapshot('expanded', 760.25, 960.75, 28, 11, 35, 12, 1.5);
  const appearance = {
    ...createDefaultReaderAppearanceSnapshot(),
    font: 'custom' as const,
    customFont: new ReaderCustomFontDescriptor('Example', 'ExampleFamily', '/private/example.otf', 'fixture'),
    lineHeightMultiplier: 2,
    paragraphSpacing: 9,
    indent: 'firstLine' as const,
    letterSpacing: -0.5,
    alignment: 'start' as const,
  };
  const core = createCoreReadingLayout(layout.viewportWidth, layout.viewportHeight, 1.5, 36);
  assert.deepEqual([core.viewportWidth, core.viewportHeight, core.fontScale, core.lineHeight], [760, 961, 1.5, 36]);
  const minimum = createCoreReadingLayout(0, 0.25, 1, 18);
  assert.deepEqual([minimum.viewportWidth, minimum.viewportHeight], [1, 1]);
  assert.equal(createNativeReadingPaginationLayoutSignature(layout, appearance),
    'native-paragraph-v4|reader-layout-v2|device=tablet|viewport=760.25x960.75|font=ExampleFamily|' +
    'weight=regular|size=18|scale=1.5|line=36|insets=28,11,35,12|title=28.75,18|paragraph=9,36|' +
    'letter=-0.5|align=start|writing=horizontal-tb');
  assert.equal(createNativeReadingPaginationLayoutSignature(layout, appearance, true),
    createNativeReadingPaginationLayoutSignature(layout, appearance).replace(
      'native-paragraph-v4|', 'native-paragraph-v4|punctuation-overflow|'));
  assert.throws(
    () => createNativeReadingPaginationLayoutSignature(
      new ReaderReadingLayoutSnapshot('compact', 0, 843.75, 28, 11, 35, 12, 1.5), appearance,
    ),
    { name: 'RangeError', message: 'viewportWidth must be a positive finite number' },
  );
});

test('window layout keys include current settings and preserve asymmetric insets', () => {
  const layout = new ReaderReadingLayoutSnapshot('compact', 390.25, 843.75, 28, 11, 35, 12, 1.5);
  assert.equal(createReaderWindowMetricsLayoutKey(layout, true, false),
    'compact|390.25|843.75|28|11|35|12|0|61.125|1.5|true|false');
  assert.equal(createReaderWindowMetricsLayoutKey(layout, false, true),
    'compact|390.25|843.75|28|11|35|12|0|61.125|1.5|false|true');
});

test('optical quote indent, bottom justify cap, and top chrome vertical centering behave as specified', () => {
  assert.equal(readerAppearanceParagraphOpticalIndent(18, 'firstLine', '“这是糖葫芦'), 27);
  assert.equal(readerAppearanceParagraphOpticalIndent(18, 'firstLine', '这些来的人'), 36);
  assert.equal(readerAppearanceParagraphOpticalIndent(18, 'single', '「测试'), 9);
  assert.equal(readerAppearanceParagraphOpticalIndent(18, 'none', '“这是糖葫芦'), 0);

  assert.equal(readerPageBottomJustifyGap(true, 6, 480, 520, 32, false, 0), 6);
  assert.equal(readerPageBottomJustifyGap(true, 6, 495, 520, 32, false, 0), 5);
  assert.equal(readerPageBottomJustifyGap(true, 6, 420, 520, 32, false, 0), 0);
  assert.equal(readerPageBottomJustifyGap(true, 6, 445, 520, 32, false, 0), 0);
  assert.equal(readerPageBottomJustifyGap(true, 6, 445, 520, 32, false, 12), 6);
  assert.equal(readerPageBottomJustifyGap(true, 6, 445, 520, 32, false, Number.NaN), 0);

  const mateMetrics = new ReaderWindowMetricsSnapshot(
    1, true, false, 3.5,
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    34.86, 1, 1,
    { left: 0, top: 0, width: 365.7, height: 34.86 },
    { left: 132.57, top: 10.86, width: 100.57, height: 24 },
  );
  const mateLayout = new ReaderReadingLayoutSnapshot('compact', 365.7, 809.1, 44, 22, 50, 22, 1, 0, 0, 0, 0, 0, 0, 34.86, mateMetrics);
  const mateChrome = resolveReaderPageChromeLayout(mateLayout, new ReaderPageChromeMeasurements(
    80, 28, 50, 16, 100, 16, 60, 16, false, 0, 0, 24, 24));
  assert.ok(Math.abs(mateChrome.topStartY - 8.86) < 1e-6);
  assert.ok(Math.abs(mateChrome.topEndY - 14.86) < 1e-6);
  assert.ok(Math.abs(mateChrome.topAccessoryY - 10.86) < 1e-6);
  assert.ok(Math.abs((mateChrome.topStartY + 28 / 2) - (mateChrome.topEndY + 16 / 2)) < 1e-6);

  const noCutoutMetrics = new ReaderWindowMetricsSnapshot(
    1, true, false, 3,
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    { top: 0, right: 0, bottom: 0, left: 0 },
    38, 1, 1,
    { left: 0, top: 0, width: 365.7, height: 38 },
    { left: 0, top: 0, width: 0, height: 0 },
  );
  const noCutoutLayout = new ReaderReadingLayoutSnapshot('compact', 365.7, 809.1, 46, 22, 50, 22, 1, 0, 0, 0, 0, 0, 0, 38, noCutoutMetrics);
  const noCutoutChrome = resolveReaderPageChromeLayout(noCutoutLayout, new ReaderPageChromeMeasurements(
    80, 25, 50, 14, 100, 14, 60, 14, false, 0, 0, 24, 24));
  assert.ok(Math.abs(noCutoutChrome.topStartY - 9.3) < 1e-6);
  assert.ok(Math.abs(noCutoutChrome.topEndY - 14.8) < 1e-6);
  assert.ok(Math.abs((noCutoutChrome.topStartY + 25 / 2) - (noCutoutChrome.topEndY + 14 / 2)) < 1e-6);
});
