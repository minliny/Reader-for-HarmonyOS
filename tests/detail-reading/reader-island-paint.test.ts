import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveReaderModalScrimSpec } from '../../entry/src/main/ets/common/HarmonyCapabilityPolicy.ts';
import { READER_THEME_DEFINITIONS, readerAppColor, readerThemeDefinition } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
import { evaluateReaderIslandContrast, evaluateReaderSurfaceMatrix, evaluateReadingDialogBackdropContrast,
  readerIslandContrastPalette, readerIslandContrastRatio }
  from '../../entry/src/main/ets/ui/layout/ReaderIslandContrastEvaluator.ts';
import { readerSurfaceOutlinePaint } from '../../entry/src/main/ets/ui/surfaces/ReaderReadingPanelPaint.ts';
import { readerFrostedContentSheetFill, readerSurfaceLayerSpec, type ReaderSurfaceMaterialState, type ReaderSurfaceTier }
  from '../../entry/src/main/ets/ui/surfaces/ReaderReadingPanelPaint.ts';

test('runtime palette evaluates only the selected reading paper under the current application appearance', () => {
  const paper = readerThemeDefinition('greenNight');
  const checks = evaluateReaderIslandContrast(readerIslandContrastPalette('day'), [paper]);
  assert.deepEqual(checks.filter(check => check.id.startsWith('paper-outline:')).map(check => check.id),
    ['paper-outline:greenNight:start', 'paper-outline:greenNight:end']);
});

test('shared native surface outlines keep hairline separation against day and night paper surfaces', () => {
  for (const scheme of ['day', 'night']) {
    const outline = readerSurfaceOutlinePaint(scheme);
    assert.equal(outline.width, 1);
    assert.ok(readerIslandContrastRatio(outline.color, readerAppColor('TOK_PAPER', scheme)) >= 1.05);
  }
});

test('the 18 active tier, scheme and material combinations have frozen cached runtime specs', () => {
  const tiers: ReaderSurfaceTier[] = ['chromeBar', 'controlPanel', 'modalSheet', 'innerCard', 'dialog'];
  const materials: ReaderSurfaceMaterialState[] = ['frosted', 'solid'];
  let states = 0;
  for (const tier of tiers) {
    for (const scheme of ['day', 'night']) {
      for (const material of materials) {
        if (tier === 'dialog' && material === 'frosted') continue;
        const spec = readerSurfaceLayerSpec(tier, scheme, material);
        assert.equal(readerSurfaceLayerSpec(tier, scheme, material), spec, `${tier}/${scheme}/${material} is cached`);
        assert.ok(Object.isFrozen(spec), `${tier}/${scheme}/${material} is frozen`);
        assert.ok(spec.blurBrightness <= 1.0, `${tier}/${scheme}/${material} must not wash bright`);
        assert.equal(spec.outlineWidth, 1);
        assert.match(spec.inactiveColor, /^#FF[0-9A-F]{6}$/i);
        assert.equal(spec.inactiveColor, readerSurfaceLayerSpec(tier, scheme, 'solid').fill);
        assert.ok((Number.parseInt(spec.outline.slice(1, 3), 16) / 255) >= 0.18, 'outline stays visible');
        assert.ok((Number.parseInt(spec.fill.slice(1, 3), 16) / 255) >= 0.75, 'fill stays material');
        assert.notEqual(spec.outline, '#00000000');
        assert.notEqual(spec.fill, spec.outline);
        if (material === 'frosted') {
          assert.ok(spec.blurRadiusVp >= 18 && spec.blurRadiusVp <= 22, 'frosted blur remains bounded');
        } else {
          assert.equal(spec.blurRadiusVp, 0);
        }
        states += 1;
      }
    }
  }
  assert.equal(states, 18);
});

test('the runtime matrix audits solid-only dialogs and the shared quick/full frosted content sheet', () => {
  const checks = evaluateReaderSurfaceMatrix();
  const surfaces = checks.filter(check => check.id.endsWith(':fill-alpha'));
  assert.equal(surfaces.filter(check => !check.id.startsWith('surface:contentSheet:')).length, 18);
  assert.deepEqual(surfaces.filter(check => check.id.startsWith('surface:dialog:')).map(check => check.id),
    ['surface:dialog:day:solid:fill-alpha', 'surface:dialog:night:solid:fill-alpha']);
  for (const scheme of ['day', 'night']) {
    const dialogId = `surface:dialog:${scheme}:solid`;
    assert.deepEqual(checks.filter(check => check.id.startsWith(`${dialogId}:`)).map(check => check.id.slice(dialogId.length + 1)),
      ['outline-width', 'fill-alpha', 'outline-alpha', 'outline-vs-fill', 'fill-vs-backdrop']);
    const id = `surface:contentSheet:${scheme}:frosted`;
    assert.deepEqual(checks.filter(check => check.id.startsWith(`${id}:`)).map(check => check.id.slice(id.length + 1)),
      ['outline-width', 'fill-alpha', 'outline-alpha', 'outline-vs-fill', 'panel-separation']);
    const alpha = Number.parseInt(readerFrostedContentSheetFill(scheme).slice(1, 3), 16) / 255;
    assert.equal(checks.find(check => check.id === `${id}:fill-alpha`)?.actual, alpha);
    const layer = checks.find(check => check.id === `${id}:panel-separation`);
    assert.ok(layer && layer.actual >= layer.minimum);
    assert.notEqual(layer.actual, checks.find(check => check.id === `surface:innerCard:${scheme}:frosted:panel-separation`)?.actual);
  }
});

test('day and night control islands pass the outline, card and action contrast checks', () => {
  for (const scheme of ['day', 'night']) {
    const checks = evaluateReaderIslandContrast(readerIslandContrastPalette(scheme));
    assert.equal(checks.filter(check => check.id.startsWith('paper-outline:')).length, 2 * READER_THEME_DEFINITIONS.length);
    for (const check of checks) {
      assert.ok(check.actual >= check.minimum, `${scheme} ${check.id}: ${check.actual} < ${check.minimum}`);
      if (check.maximum !== undefined) {
        assert.ok(check.actual <= check.maximum, `${scheme} ${check.id}: ${check.actual} > ${check.maximum}`);
      }
    }
  }
});

test('dialog contrast uses the resolved modal scrim for the current navigation preferences', () => {
  const quality = { override: 'systemNative', renderMode: 'quality' } as const;
  const performance = { override: 'systemNative', renderMode: 'performance' } as const;
  const qualityChecks = evaluateReaderSurfaceMatrix(quality);
  const performanceChecks = evaluateReaderSurfaceMatrix(performance);
  for (const [scheme, expectedScrim, scrimToPaper, dialogToScrim, performanceDialogToScrim] of [
    ['day', '#3D151715', 1.654458, 1.996553, 2.821352],
    ['night', '#6B000000', 1.047092, 1.411567, 1.433386],
  ] as const) {
    const scrim = resolveReaderModalScrimSpec(quality, scheme, readerAppColor('app.scrim.modal', scheme));
    assert.equal(scrim.scrimColor, expectedScrim);
    assert.ok(Math.abs(readerIslandContrastRatio(scrim.scrimColor, readerAppColor('TOK_PAPER', scheme)) - scrimToPaper) < 0.000001);
    const id = `surface:dialog:${scheme}:solid:fill-vs-backdrop`;
    const qualityContrast = qualityChecks.find(check => check.id === id);
    const performanceContrast = performanceChecks.find(check => check.id === id);
    assert.ok(qualityContrast && Math.abs(qualityContrast.actual - dialogToScrim) < 0.000001);
    assert.ok(performanceContrast && Math.abs(performanceContrast.actual - performanceDialogToScrim) < 0.000001);
  }
});

test('contrast calculations composite transparent paint over the actual background', () => {
  assert.equal(readerIslandContrastRatio('#00000000', '#FFF0E5D6'), 1);
  assert.equal(readerIslandContrastRatio('#FF000000', '#FFFFFFFF'), 21);
  assert.ok(Math.abs(readerIslandContrastRatio('#80FFFFFF', '#FF000000') - 5.31721) < 0.00001);
});

test('the live dialog check uses warm reading paper while the canonical matrix keeps app paper', () => {
  const quality = { override: 'systemNative', renderMode: 'quality' } as const;
  const warm = readerThemeDefinition('warm');
  const live = evaluateReadingDialogBackdropContrast('day', warm.paperStart, quality);
  const canonical = evaluateReaderSurfaceMatrix(quality).find(check => check.id === 'surface:dialog:day:solid:fill-vs-backdrop');
  assert.equal(live.id, 'live-dialog:day:fill-vs-backdrop');
  assert.ok(Math.abs(live.actual - 1.944317) < 0.000001);
  assert.ok(live.actual >= live.minimum);
  assert.ok(canonical && Math.abs(canonical.actual - 1.996553) < 0.000001);
});

test('collapsed native paint and visually identical action states fail the guard', () => {
  const day = readerIslandContrastPalette('day');
  const failures = evaluateReaderIslandContrast({ ...day, card: day.shell, nativeOutlineWidth: 0,
    nativeShadow: false, disabled: day.enabled }).filter(check => check.actual < check.minimum);
  assert.ok(failures.some(check => check.id.startsWith('shell-to-card-luminance:')));
  for (const id of ['native-outline-width', 'native-edge-paint', 'enabled-vs-disabled-fill',
    'enabled-vs-disabled-border', 'enabled-vs-disabled-ink']) {
    assert.ok(failures.some(check => check.id === id), id);
  }
});

test('strengthened island outlines preserve the existing divider palette', () => {
  assert.equal(readerAppColor('TOK_ROW_DIVIDER', 'day'), '#1A5C4F3F');
  assert.equal(readerAppColor('TOK_CHAPTER_DIVIDER', 'night'), '#17ECE8E0');
  assert.equal(readerAppColor('app.border.menuDivider', 'day'), '#1A5C4F3F');
});
