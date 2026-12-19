import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

function logicPrefix(source: string, marker: string): string {
  const index = source.indexOf(marker);
  assert.ok(index > 0, `missing logic boundary ${marker}`);
  return source.slice(0, index);
}

function stripEtsDecorators(source: string): string {
  return source.replace(
    /@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g,
    '',
  );
}

// Only UI, haptic and system boundaries are replaced. Layout geometry, theme
// colors, press pointer logic, control state and selection routing all load
// from the real production modules.
const STUBS: Record<string, string> = {
  '/ReaderAccessibilityActions': 'export class ReaderAccessibilityActions { constructor() {} }',
  '/ReaderTouchHaptic': `
    export function triggerReaderHaptic(kind, reducedMotion) {
      globalThis.__wb03Haptics.push({ kind, reducedMotion });
    }
  `,
  '/ReaderSurfaceSpecs': `
    export function readerFrostedInnerSurfaceColor(kind, scheme) { return "frosted:" + kind + ":" + scheme; }
    export function readerSurfaceLayerSpec(kind, scheme, mode) {
      return { fill: "fill:" + kind + ":" + scheme + ":" + mode, outline: "outline:" + kind };
    }
  `,
  '/ReaderLayoutInvariantSignals': 'export const READER_LAYOUT_DEBUG_BUILD = false; export const READER_LAYOUT_INPUT_SUBTREE_BLOCKED = "readerLayoutInputSubtreeBlocked";',
  '/ReaderPanelFrame': 'export class ReaderPanelFrame { constructor() {} }',
  '/ReaderActionIconResources': `
    export function readerMoreSymbol() { return "more"; }
    export function readerUiSymbol(name) { return "sym:" + name; }
  `,
  '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
  '/ReaderPostLayoutFrame': 'export class ReaderPostLayoutFrame { constructor(context, callback) { this.context = context; this.callback = callback; } }',
  '/ReaderTokens': 'export const TOK_BORDER_W = 1;',
  '/ReaderTypography': `
    export const TYPE_READER_CONTROL_CHAPTER_TITLE = { lineHeightFp: 20, fontSizeFp: 16 };
    export const TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL = { fontFamily: "", fontWeight: 500, fontSizeFp: 12, lineHeightFp: 16 };
  `,
  '/ReaderMotionPolicy': `
    export function readerMotionAnimateParam(id, reduceMotion, onFinish) {
      return { id, duration: reduceMotion ? 0 : 160, onFinish };
    }
    export function readerMotionReducedFadeParam(onFinish) {
      return { id: 'app.motion.reduced.fade', duration: 0, onFinish };
    }
  `,
  '/ReaderPressFeedback': 'export class ReaderPressFeedback { constructor() {} pressedSurface() { return ""; } }',
  '/ReaderDelayedRowPress': `
    export class ReaderRowPressMachine { constructor() {} }
    export const ReaderRowPressTouchKind = {};
  `,
};

registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.curves':
      'export default { cubicBezierCurve: () => ({ interpolate: (p) => p }), initCurve: () => ({ interpolate: (p) => p }), springMotion: () => ({}), responsiveSpringMotion: () => ({}) };',
  },
  suffixes: STUBS,
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    if (parsed.pathname.endsWith('/ReaderControlQuickHome.ets')) {
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      const logic = logicPrefix(raw, '\ninterface ReaderQuickHomeProps');
      return {
        format: 'module',
        source: stripTypeScriptTypes(stripEtsDecorators(logic), { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    if (parsed.pathname.endsWith('/ReaderPressMotion.ets')) {
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      return {
        format: 'module',
        source: stripTypeScriptTypes(raw, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    }
    return undefined;
  },
});

globalThis['__wb03Haptics'] = [];
globalThis['TouchType'] = { Down: 0, Up: 1, Cancel: 2 };
globalThis['Curve'] = { EaseOut: 0, FastOutSlowIn: 1 };

const brightness = await import('../../entry/src/main/ets/features/reading/ui/ReaderBrightnessSession.ts');
const layout = await import('../../entry/src/main/ets/features/reading/ui/ReaderControlLayout.ts');
const pressMotion = await import('../../entry/src/main/ets/ui/foundation/ReaderPressMotion.ets');
const colors = await import('../../entry/src/main/ets/ui/foundation/ReaderAppColors.ts');
const { ReaderControlQuickHomeOwner, ReaderControlQuickHomePaint } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderControlQuickHome.ets'
);

const QUICK_HOME_SOURCE = readFileSync(
  fileURLToPath(new URL('../../entry/src/main/ets/features/reading/ui/ReaderControlQuickHome.ets', import.meta.url)),
  'utf8',
);

// Independent product-spec computations. They never call the production
// geometry or colour implementations that the expectations guard.
function expectedAutoVisualSize(fontScale: number): number {
  return Math.max(20, Math.ceil(16 * Math.max(1, fontScale)) + 4);
}

function expectedTrackHeight(railHeight: number, fontScale: number): number {
  const visual = expectedAutoVisualSize(fontScale);
  const visualGap = Math.max(0, visual - 20) / 2;
  return Math.max(0, railHeight - 38 - 10 - 10 - 24 - visualGap);
}

function expectedAutoMarginTop(fontScale: number): number {
  const visual = expectedAutoVisualSize(fontScale);
  const hit = Math.max(layout.READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, visual);
  const inset = Math.max(0, (hit - visual) / 2);
  return Math.max(0, 12 - inset);
}

function expectedArgbLerp(fromHex: string, toHex: string, t: number): string {
  const parse = (hex: string): number[] => {
    const body = hex.startsWith('#') ? hex.slice(1) : hex;
    if (body.length === 8) {
      return [
        parseInt(body.slice(0, 2), 16),
        parseInt(body.slice(2, 4), 16),
        parseInt(body.slice(4, 6), 16),
        parseInt(body.slice(6, 8), 16),
      ];
    }
    return [255, parseInt(body.slice(0, 2), 16), parseInt(body.slice(2, 4), 16), parseInt(body.slice(4, 6), 16)];
  };
  const from = parse(fromHex);
  const to = parse(toHex);
  const mix = Math.max(0, Math.min(1, t));
  const byte = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0').toUpperCase();
  return '#' + [0, 1, 2, 3].map((index: number): string => {
    const start = from[index] ?? 0;
    const end = to[index] ?? 0;
    return byte(start + (end - start) * mix);
  }).join('');
}

function expectedOverscroll(rawPercent: number, trackHeight: number): {
  scaleX: number;
  scaleY: number;
  translateY: number;
  edge: 'none' | 'min' | 'max';
} {
  const damping = 56;
  const span = 99;
  if (rawPercent > 100) {
    const overVp = ((rawPercent - 100) / span) * trackHeight;
    const norm = Math.tanh(overVp / damping);
    return { scaleX: 1 - norm * 0.03, scaleY: 1 + norm * 0.04, translateY: -norm * 4.5, edge: 'max' };
  }
  if (rawPercent < 1) {
    const overVp = ((1 - rawPercent) / span) * trackHeight;
    const norm = Math.tanh(overVp / damping);
    return { scaleX: 1 - norm * 0.03, scaleY: 1 + norm * 0.04, translateY: norm * 4.5, edge: 'min' };
  }
  return { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' };
}

function quickHomeHarness(options?: { railHeight?: number; fontScale?: number; scheme?: string }) {
  const paint = new ReaderControlQuickHomePaint();
  const geometry = {
    reducedMotion: false,
    topBarVisible: true,
    brightnessHeight: options?.railHeight ?? 180,
    brightnessOpacity: 1,
    scheme: options?.scheme ?? 'day',
    fontScale: options?.fontScale ?? 1,
    frosted: false,
  };
  const brightnessState = { percent: 60, automatic: false };
  const document = { progressPercent: 42, chapterIndex: 1, readableChapterPosition: 1, totalChapters: 3 };
  const entries = [{ index: 0, navigable: true }, { index: 1, navigable: true }];
  const mutable = { mounted: true, canUseContent: true, menuVisible: false, temporaryLayer: '', guardCurrent: true };
  const calls = {
    intents: [] as Array<Record<string, unknown>>,
    animate: [] as Array<{ param: Record<string, unknown>; action?: () => void }>,
    postFrame: [] as Array<{ callback: () => void }>,
    placement: 0,
  };
  const owner = new ReaderControlQuickHomeOwner({
    paint: () => paint,
    geometry: {
      topBarVisible: () => geometry.topBarVisible,
      brightnessFrame: () => ({ height: geometry.brightnessHeight, opacity: geometry.brightnessOpacity }),
      scheme: () => geometry.scheme,
      reducedMotion: () => geometry.reducedMotion,
      fontScale: () => geometry.fontScale,
      frosted: () => geometry.frosted,
    },
    reading: {
      document: () => document,
      directoryEntries: () => entries,
      brightness: () => brightnessState,
    },
    input: {
      openRevision: () => 1,
      lifecycle: () => 1,
      runtimeTicket: () => 1,
      temporaryLayer: () => mutable.temporaryLayer,
      mounted: () => mutable.mounted,
      canUseContent: () => mutable.canUseContent,
      menuVisible: () => mutable.menuVisible,
      pressed: () => '',
      location: () => ({ level: 'home', module: 'directory', directoryTab: 'directory', form: 'quick' }),
    },
    effects: {
      uiContext: () => ({
        animateTo: (param: Record<string, unknown>, action?: () => void) => {
          calls.animate.push({ param, action });
          if (action) action();
        },
        postFrameCallback: (frame: { callback: () => void }) => { calls.postFrame.push(frame); },
      }),
      observePress: () => {},
      captureAction: () => () => mutable.guardCurrent,
      placementChanged: () => { calls.placement += 1; },
      navigateDirectory: () => {},
      navigateSearch: () => {},
      intent: (intent: Record<string, unknown>) => { calls.intents.push(intent); return undefined; },
    },
  });
  return { owner, paint, geometry, brightnessState, mutable, calls };
}

function resetHaptics(): void {
  (globalThis['__wb03Haptics'] as unknown[]).length = 0;
}

function haptics(): Array<{ kind: string; reducedMotion: boolean }> {
  return globalThis['__wb03Haptics'] as Array<{ kind: string; reducedMotion: boolean }>;
}

test('QuickHome consumes the shared brightness visual helpers instead of local copies', () => {
  const importMatch = QUICK_HOME_SOURCE.match(/import\s*\{([^{}]*?)\}\s*from\s*'\.\/ReaderBrightnessSession(?:\.ts)?'/);
  assert.ok(importMatch, 'QuickHome must import its brightness visual helpers from ReaderBrightnessSession');
  const imported = importMatch[1].split(',').map(entry => entry.trim().replace(/^type\s+/, '')).filter(Boolean);
  for (const name of [
    'READER_BRIGHTNESS_AUTO_RING_START_OPACITY', 'READER_BRIGHTNESS_SUN_RAY_ANGLES',
  ]) {
    assert.ok(imported.includes(name), `QuickHome must import ${name}`);
    assert.match(QUICK_HOME_SOURCE, new RegExp(`\\b${name}\\b`), `QuickHome must reference ${name}`);
  }
  for (const name of [
    'detectBrightnessAutoTransition', 'detectBrightnessBoundaryEdge', 'lerpReaderArgbColor',
    'readerBrightnessAutoImpulsePeak', 'readerBrightnessAutoRingTargetDiameter', 'readerBrightnessAutoScale',
    'readerBrightnessNormalized', 'readerBrightnessTrackWidth', 'sampleBrightnessOverscroll', 'sampleBrightnessSunVisual',
  ]) {
    assert.ok(imported.includes(name), `QuickHome must import ${name}`);
    assert.match(QUICK_HOME_SOURCE, new RegExp(`\\b${name}\\(`), `QuickHome must call ${name}`);
  }
  assert.doesNotMatch(QUICK_HOME_SOURCE, /function\s+sampleBrightnessSunVisual\s*\(/);
  assert.doesNotMatch(QUICK_HOME_SOURCE, /function\s+lerpBrightnessHexColor\s*\(/);
  assert.doesNotMatch(QUICK_HOME_SOURCE, /const\s+READER_BRIGHTNESS_SUN_RAY_ANGLES\s*:/);
  assert.doesNotMatch(QUICK_HOME_SOURCE, /interface\s+ReaderBrightnessSunVisual\b/);
  assert.doesNotMatch(QUICK_HOME_SOURCE, /Math\.tanh/);
  assert.doesNotMatch(QUICK_HOME_SOURCE, /\b1\.14\b|\b0\.86\b|\b0\.88\b|\b5\.6\b|\b2\.6\b/);
});

test('QuickHome brightness sun geometry, rays and real theme colors follow the shared implementation', () => {
  const { owner, geometry } = quickHomeHarness();
  const t = (60 - 1) / 99;
  assert.deepEqual(brightness.READER_BRIGHTNESS_SUN_RAY_ANGLES, [0, 45, 90, 135, 180, 225, 270, 315]);
  const visual = owner.brightnessSunVisual();
  assert.deepEqual(visual, brightness.sampleBrightnessSunVisual(60, false));
  assert.equal(visual.coreDiameterVp, 5.6 + t * 2.6);
  assert.equal(visual.coreBorderWidthVp, 1.4 + t * 0.35);
  assert.equal(visual.rayLengthVp, 1.2 + t * 2.6);
  assert.equal(visual.rayThicknessVp, 1.4 + t * 0.5);
  assert.equal(visual.rayCenterRadiusVp, 4.9 + t * 2.7);
  assert.equal(visual.rayOpacity, 0.35 + t * 0.65);
  assert.equal(visual.rayRotationDeg, t * 90);
  assert.equal(visual.warmMix, t);
  assert.ok(visual.rayCenterRadiusVp + visual.rayLengthVp / 2 <= 10);
  assert.ok(visual.rayCenterRadiusVp - visual.rayLengthVp / 2 > visual.coreDiameterVp / 2);

  const dayMuted = colors.readerAppColor('TOK_READ_MUTED', 'day');
  const dayPrimary = colors.readerAppColor('TOK_READ_PRIMARY', 'day');
  assert.equal(dayMuted, '#FF5B5046');
  assert.equal(dayPrimary, '#FF1F3D31');
  assert.equal(owner.brightnessSunColor(), expectedArgbLerp(dayMuted, dayPrimary, t));
  assert.equal(owner.brightnessSunColor(), brightness.lerpReaderArgbColor(dayMuted, dayPrimary, t));
  assert.equal(owner.brightnessSunColor(), '#FF374539');

  geometry.scheme = 'night';
  const nightMuted = colors.readerAppColor('TOK_READ_MUTED', 'night');
  const nightPrimary = colors.readerAppColor('TOK_READ_PRIMARY', 'night');
  assert.equal(owner.brightnessSunColor(), expectedArgbLerp(nightMuted, nightPrimary, t));
  assert.equal(owner.brightnessSunColor(), brightness.lerpReaderArgbColor(nightMuted, nightPrimary, t));
  assert.equal(owner.brightnessSunColor(), '#FF8CAA95');

  geometry.reducedMotion = true;
  assert.deepEqual(owner.brightnessSunVisual(), brightness.sampleBrightnessSunVisual(60, true));
  assert.equal(owner.brightnessSunVisual().rayRotationDeg, 0);
  assert.equal(owner.brightnessSunVisual().coreDiameterVp, visual.coreDiameterVp);
});

test('QuickHome track height, width, fill and auto scale follow the real layout geometry at 180vp', () => {
  const { owner, paint, geometry, brightnessState } = quickHomeHarness();
  assert.equal(owner.brightnessContentHeight(), 180);
  assert.equal(owner.brightnessAutoVisualSize(), 20);
  assert.equal(owner.brightnessAutoHitHeight(), 36);
  assert.equal(owner.brightnessAutoMarginTop(), 4);

  const trackHeight = owner.brightnessTrackHeight();
  assert.equal(trackHeight, 98);
  assert.equal(trackHeight, expectedTrackHeight(180, 1));
  assert.equal(trackHeight, layout.readerControlBrightnessTrackHeight(180, 20));
  assert.equal(layout.READER_CONTROL_BRIGHTNESS_TRACK_HEIGHT, 116);
  assert.equal(layout.READER_CONTROL_BRIGHTNESS_TRACK_WIDTH, 8);
  assert.equal(layout.READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, 20);

  assert.equal(owner.brightnessTrackVisualWidth(), brightness.readerBrightnessTrackWidth(false, false));
  assert.equal(owner.brightnessTrackVisualWidth(), 8);
  paint.brightnessActive = true;
  assert.equal(owner.brightnessTrackVisualWidth(), brightness.readerBrightnessTrackWidth(true, false));
  assert.equal(owner.brightnessTrackVisualWidth(), 14);
  assert.equal(owner.brightnessTrackVisualWidth(), brightness.READER_BRIGHTNESS_TRACK_ACTIVE_WIDTH);
  paint.brightnessActive = false;
  paint.brightnessDragging = true;
  assert.equal(owner.brightnessTrackVisualWidth(), 14);
  geometry.reducedMotion = true;
  paint.brightnessActive = true;
  assert.equal(owner.brightnessTrackVisualWidth(), 8);
  paint.brightnessActive = false;
  paint.brightnessDragging = false;
  geometry.reducedMotion = false;

  assert.equal(owner.brightnessFillHeight(), 98 * (59 / 99));
  assert.equal(owner.brightnessFillHeight(), trackHeight * brightness.readerBrightnessNormalized(60));
  assert.ok(Math.abs(owner.brightnessFillHeight() - 58.4040404040404) < 1e-12);
  paint.brightnessPreviewPercent = 100;
  assert.equal(owner.brightnessFillHeight(), 98);
  paint.brightnessPreviewPercent = 1;
  assert.equal(owner.brightnessFillHeight(), 0);
  paint.brightnessPreviewPercent = 150;
  assert.equal(owner.effectiveBrightnessPercent(), 100);
  assert.equal(owner.brightnessFillHeight(), 98);
  paint.brightnessPreviewPercent = 0;
  assert.equal(owner.effectiveBrightnessPercent(), 1);
  assert.equal(owner.brightnessFillHeight(), 0);
  paint.brightnessPreviewPercent = -1;
  brightnessState.percent = 150;
  assert.equal(owner.effectiveBrightnessPercent(), 100);
  brightnessState.percent = -5;
  assert.equal(owner.effectiveBrightnessPercent(), 1);
  brightnessState.percent = 60;

  paint.brightnessAutoPressed = true;
  assert.equal(owner.brightnessAutoScale(), brightness.readerBrightnessAutoScale(true, 1, false));
  assert.equal(owner.brightnessAutoScale(), 0.88);
  paint.brightnessAutoPressed = false;
  paint.brightnessAutoImpulseScale = 1.14;
  assert.equal(owner.brightnessAutoScale(), 1.14);
  paint.brightnessAutoImpulseScale = 0.86;
  assert.equal(owner.brightnessAutoScale(), 0.86);
  paint.brightnessAutoImpulseScale = Number.NaN;
  assert.equal(owner.brightnessAutoScale(), 1);
  paint.brightnessAutoImpulseScale = 0;
  assert.equal(owner.brightnessAutoScale(), 1);
  paint.brightnessAutoPressed = true;
  geometry.reducedMotion = true;
  assert.equal(owner.brightnessAutoScale(), 1);
  paint.brightnessAutoPressed = false;
  paint.brightnessAutoImpulseScale = 1;
  geometry.reducedMotion = false;

  assert.equal(owner.brightnessAutoInkColor(), colors.readerAppColor('TOK_READ_INK', 'day'));
  assert.equal(owner.brightnessAutoSurfaceColor(), colors.readerAppColor('TOK_READ_ELEVATED', 'day'));
  assert.equal(owner.brightnessAutoBorderColor(), colors.readerAppColor('TOK_READ_STRIP_LINE', 'day'));
  brightnessState.automatic = true;
  assert.equal(owner.brightnessAutoInkColor(), colors.readerAppColor('TOK_READ_PRIMARY', 'day'));
  assert.equal(owner.brightnessAutoSurfaceColor(), colors.readerAppColor('TOK_READ_CIRCLE', 'day'));
  assert.equal(owner.brightnessAutoBorderColor(), colors.readerAppColor('TOK_READ_PRIMARY', 'day'));
  brightnessState.automatic = false;
  geometry.frosted = true;
  assert.equal(owner.brightnessAutoSurfaceColor(), 'frosted:elevated:day');
  geometry.frosted = false;
});

test('QuickHome brightness rail adapts to enlarged font scale using real layout bounds', () => {
  const scenarios = [
    { scale: 1, visual: 20, hit: 36, marginTop: 4, track: 98 },
    { scale: 1.3, visual: 25, hit: 36, marginTop: 6.5, track: 95.5 },
    { scale: 1.5, visual: 28, hit: 36, marginTop: 8, track: 94 },
    { scale: 2, visual: 36, hit: 36, marginTop: 12, track: 90 },
    { scale: 3, visual: 52, hit: 52, marginTop: 12, track: 82 },
  ];
  for (const scenario of scenarios) {
    const { owner, paint } = quickHomeHarness({ fontScale: scenario.scale });
    assert.equal(owner.brightnessAutoVisualSize(), scenario.visual, `scale ${scenario.scale} visual`);
    assert.equal(owner.brightnessAutoVisualSize(), expectedAutoVisualSize(scenario.scale));
    assert.equal(owner.brightnessAutoHitHeight(), scenario.hit, `scale ${scenario.scale} hit`);
    assert.equal(owner.brightnessAutoMarginTop(), scenario.marginTop, `scale ${scenario.scale} margin`);
    assert.equal(owner.brightnessAutoMarginTop(), expectedAutoMarginTop(scenario.scale));
    assert.equal(owner.brightnessAutoMarginTop(), layout.readerControlBrightnessAutoMarginTop(scenario.visual, scenario.hit));
    assert.equal(owner.brightnessTrackHeight(), scenario.track, `scale ${scenario.scale} track`);
    assert.equal(owner.brightnessTrackHeight(), expectedTrackHeight(180, scenario.scale));
    assert.equal(owner.brightnessTrackHeight(), layout.readerControlBrightnessTrackHeight(180, scenario.visual));
    assert.ok(Math.abs(owner.brightnessFillHeight() - scenario.track * (59 / 99)) < 1e-12);
    assert.equal(owner.brightnessTrackVisualWidth(), 8);
    paint.brightnessActive = true;
    assert.equal(owner.brightnessTrackVisualWidth(), 14);
    paint.brightnessActive = false;
  }

  const mid = quickHomeHarness({ fontScale: 1.5 });
  resetHaptics();
  mid.calls.animate.length = 0;
  mid.calls.postFrame.length = 0;
  mid.owner.toggleAutomaticBrightness();
  assert.equal(mid.paint.brightnessAutoImpulseScale, 1.14);
  assert.equal(mid.paint.brightnessAutoRingSize, 28);
  assert.equal(mid.paint.brightnessAutoRingOpacity, 0.5);
  assert.equal(mid.calls.postFrame.length, 1);
  mid.calls.postFrame[0].callback();
  assert.equal(mid.paint.brightnessAutoRingSize, 34);
  assert.equal(mid.calls.animate.at(-1)?.param.duration, 400);

  const large = quickHomeHarness({ fontScale: 2 });
  resetHaptics();
  large.calls.animate.length = 0;
  large.calls.postFrame.length = 0;
  large.owner.toggleAutomaticBrightness();
  assert.equal(large.paint.brightnessAutoImpulseScale, 1.14);
  assert.equal(large.paint.brightnessAutoRingSize, 20);
  assert.equal(large.paint.brightnessAutoRingOpacity, 0);
  assert.equal(large.calls.postFrame.length, 0);
  assert.equal(layout.readerControlBrightnessTrackHeight(180, 36), 90);
});

test('QuickHome clamps extreme small rail heights to the 44vp minimum track contract', () => {
  const zero = quickHomeHarness({ railHeight: 0 });
  assert.equal(zero.owner.brightnessContentHeight(), 0);
  assert.equal(zero.owner.brightnessTrackHeight(), 0);
  assert.equal(zero.owner.brightnessFillHeight(), 0);
  zero.owner.beginBrightnessDrag();
  assert.equal(zero.paint.brightnessDragging, true);
  zero.calls.intents.length = 0;
  zero.owner.updateBrightnessDrag(-80);
  assert.equal(zero.paint.brightnessPreviewPercent, -1);
  assert.deepEqual(zero.calls.intents, []);
  zero.owner.commitBrightnessTap({ fingerList: [{ localY: 10 }] } as never);
  assert.deepEqual(zero.calls.intents, []);
  zero.owner.finishBrightnessDrag(-80);
  assert.equal(zero.paint.brightnessDragging, false);

  const negative = quickHomeHarness({ railHeight: -12 });
  assert.equal(negative.owner.brightnessContentHeight(), 0);
  assert.equal(negative.owner.brightnessTrackHeight(), 0);

  assert.equal(layout.readerControlBrightnessMinRailHeight(20), 126);
  const minRail = quickHomeHarness({ railHeight: 126 });
  assert.equal(minRail.owner.brightnessTrackHeight(), 44);
  assert.equal(minRail.owner.brightnessTrackHeight(), layout.READER_CONTROL_BRIGHTNESS_MIN_TRACK_HEIGHT);
  assert.equal(minRail.owner.brightnessTrackHeight(), expectedTrackHeight(126, 1));
  const belowMin = quickHomeHarness({ railHeight: 125 });
  assert.equal(belowMin.owner.brightnessTrackHeight(), 43);

  assert.equal(layout.readerControlBrightnessMinRailHeight(36), 134);
  const scaledMin = quickHomeHarness({ railHeight: 134, fontScale: 2 });
  assert.equal(scaledMin.owner.brightnessAutoVisualSize(), 36);
  assert.equal(scaledMin.owner.brightnessTrackHeight(), 44);
  assert.equal(scaledMin.owner.brightnessTrackHeight(), layout.readerControlBrightnessTrackHeight(134, 36));
});

test('QuickHome drag overscroll pose, boundary haptics and real track geometry follow sampleBrightnessOverscroll', () => {
  const atMax = quickHomeHarness();
  atMax.brightnessState.percent = 100;
  resetHaptics();
  atMax.owner.beginBrightnessDrag();
  atMax.owner.updateBrightnessDrag(0);
  assert.equal(atMax.paint.brightnessPreviewPercent, 100);
  assert.deepEqual({
    scaleX: atMax.paint.brightnessOverscrollScaleX,
    scaleY: atMax.paint.brightnessOverscrollScaleY,
    translateY: atMax.paint.brightnessOverscrollShiftY,
  }, { scaleX: 1, scaleY: 1, translateY: 0 });
  assert.deepEqual(haptics(), []);

  const atMin = quickHomeHarness();
  atMin.brightnessState.percent = 1;
  resetHaptics();
  atMin.owner.beginBrightnessDrag();
  atMin.owner.updateBrightnessDrag(0);
  assert.equal(atMin.paint.brightnessPreviewPercent, 1);
  assert.deepEqual({
    scaleX: atMin.paint.brightnessOverscrollScaleX,
    scaleY: atMin.paint.brightnessOverscrollScaleY,
    translateY: atMin.paint.brightnessOverscrollShiftY,
  }, { scaleX: 1, scaleY: 1, translateY: 0 });
  assert.deepEqual(haptics(), []);

  const { owner, paint, geometry, calls } = quickHomeHarness();
  const trackHeight = owner.brightnessTrackHeight();
  assert.equal(trackHeight, 98);
  const range = 99;
  resetHaptics();
  owner.beginBrightnessDrag();
  assert.equal(paint.brightnessDragging, true);
  assert.equal(paint.brightnessActive, true);

  const overMaxRaw = 60 - (-200 / trackHeight) * range;
  owner.updateBrightnessDrag(-200);
  const maxPose = brightness.sampleBrightnessOverscroll(overMaxRaw, trackHeight, false);
  assert.equal(maxPose.edge, 'max');
  assert.deepEqual(expectedOverscroll(overMaxRaw, trackHeight), maxPose);
  assert.deepEqual({
    scaleX: paint.brightnessOverscrollScaleX,
    scaleY: paint.brightnessOverscrollScaleY,
    translateY: paint.brightnessOverscrollShiftY,
  }, { scaleX: maxPose.scaleX, scaleY: maxPose.scaleY, translateY: maxPose.translateY });
  assert.deepEqual(haptics(), [{ kind: 'boundary', reducedMotion: false }]);

  owner.updateBrightnessDrag(-210);
  assert.equal(haptics().length, 1);

  owner.updateBrightnessDrag(0);
  assert.deepEqual({
    scaleX: paint.brightnessOverscrollScaleX,
    scaleY: paint.brightnessOverscrollScaleY,
    translateY: paint.brightnessOverscrollShiftY,
  }, { scaleX: 1, scaleY: 1, translateY: 0 });

  const overMinRaw = 60 - (200 / trackHeight) * range;
  owner.updateBrightnessDrag(200);
  const minPose = brightness.sampleBrightnessOverscroll(overMinRaw, trackHeight, false);
  assert.equal(minPose.edge, 'min');
  assert.deepEqual(expectedOverscroll(overMinRaw, trackHeight), minPose);
  assert.deepEqual({
    scaleX: paint.brightnessOverscrollScaleX,
    scaleY: paint.brightnessOverscrollScaleY,
    translateY: paint.brightnessOverscrollShiftY,
  }, { scaleX: minPose.scaleX, scaleY: minPose.scaleY, translateY: minPose.translateY });
  assert.equal(haptics().length, 2);

  owner.updateBrightnessDrag(0);
  owner.updateBrightnessDrag(-200);
  assert.equal(haptics().length, 3);

  calls.animate.length = 0;
  const placementBefore = calls.placement;
  owner.finishBrightnessDrag(-200);
  assert.equal(paint.brightnessDragging, false);
  assert.equal(paint.brightnessActive, false);
  assert.equal(paint.brightnessPreviewPercent, 100);
  assert.equal(calls.animate.length, 1);
  assert.deepEqual(calls.animate[0].param.curve, {});
  assert.deepEqual({
    scaleX: paint.brightnessOverscrollScaleX,
    scaleY: paint.brightnessOverscrollScaleY,
    translateY: paint.brightnessOverscrollShiftY,
  }, { scaleX: 1, scaleY: 1, translateY: 0 });
  assert.ok(calls.placement > placementBefore);

  geometry.reducedMotion = true;
  paint.brightnessOverscrollScaleX = 1;
  paint.brightnessOverscrollScaleY = 1;
  paint.brightnessOverscrollShiftY = 0;
  paint.brightnessPreviewPercent = -1;
  calls.animate.length = 0;
  owner.beginBrightnessDrag();
  owner.updateBrightnessDrag(-200);
  assert.deepEqual({
    scaleX: paint.brightnessOverscrollScaleX,
    scaleY: paint.brightnessOverscrollScaleY,
    translateY: paint.brightnessOverscrollShiftY,
  }, { scaleX: 1, scaleY: 1, translateY: 0 });
  assert.equal(haptics().length, 3);
  assert.equal(calls.intents.at(-1)?.percent, 100);
  owner.finishBrightnessDrag(-200);
  assert.equal(calls.animate.length, 0);
});

test('QuickHome automatic toggle uses real transition, ring geometry, animation and cancels active drag', () => {
  const { owner, paint, calls, brightnessState } = quickHomeHarness();
  resetHaptics();
  calls.animate.length = 0;
  calls.postFrame.length = 0;
  calls.intents.length = 0;
  owner.beginBrightnessDrag();
  owner.updateBrightnessDrag(-20);
  const intentsBefore = calls.intents.length;
  brightnessState.automatic = false;
  owner.toggleAutomaticBrightness();
  assert.deepEqual(calls.intents.slice(intentsBefore), [{ kind: 'brightnessCancel' }, { kind: 'brightnessAuto' }]);
  assert.equal(paint.brightnessDragging, false);
  assert.equal(paint.brightnessActive, false);
  assert.deepEqual(haptics().at(-1), { kind: 'tap', reducedMotion: false });
  assert.equal(paint.brightnessAutoImpulseScale, brightness.readerBrightnessAutoImpulsePeak('enabled', false));
  assert.equal(paint.brightnessAutoImpulseScale, 1.14);
  assert.equal(calls.animate[0].param.duration, 120);
  assert.equal(calls.animate[0].param.curve, 0);
  assert.equal(paint.brightnessAutoRingSize, 20);
  assert.equal(paint.brightnessAutoRingOpacity, brightness.READER_BRIGHTNESS_AUTO_RING_START_OPACITY);
  assert.equal(paint.brightnessAutoRingOpacity, 0.5);
  assert.equal(calls.postFrame.length, 1);
  calls.postFrame[0].callback();
  assert.equal(paint.brightnessAutoRingSize, brightness.readerBrightnessAutoRingTargetDiameter(20));
  assert.equal(paint.brightnessAutoRingSize, 34);
  assert.equal(calls.animate.at(-1)?.param.duration, 400);
  assert.equal(calls.animate.at(-1)?.param.curve, 1);
  assert.equal(paint.brightnessAutoRingOpacity, 0);
  const finish = calls.animate[0].param.onFinish as (() => void) | undefined;
  assert.equal(typeof finish, 'function');
  finish?.();
  assert.equal(paint.brightnessAutoImpulseScale, 1);

  brightnessState.automatic = true;
  calls.postFrame.length = 0;
  calls.animate.length = 0;
  owner.toggleAutomaticBrightness();
  assert.equal(paint.brightnessAutoImpulseScale, brightness.readerBrightnessAutoImpulsePeak('disabled', false));
  assert.equal(paint.brightnessAutoImpulseScale, 0.86);
  assert.equal(calls.postFrame.length, 0);

  brightnessState.automatic = false;
  calls.postFrame.length = 0;
  calls.animate.length = 0;
  owner.toggleAutomaticBrightness();
  const staleFrame = calls.postFrame[0];
  owner.toggleAutomaticBrightness();
  const freshFrame = calls.postFrame[1];
  calls.animate.length = 0;
  staleFrame.callback();
  assert.equal(calls.animate.length, 0);
  freshFrame.callback();
  assert.equal(calls.animate.at(-1)?.param.duration, 400);

  const unmount = quickHomeHarness();
  resetHaptics();
  unmount.owner.toggleAutomaticBrightness();
  const pendingFrame = unmount.calls.postFrame[0];
  const pendingFinish = unmount.calls.animate[0].param.onFinish as () => void;
  unmount.mutable.mounted = false;
  unmount.calls.animate.length = 0;
  pendingFrame.callback();
  pendingFinish();
  assert.equal(unmount.calls.animate.length, 0);
  assert.equal(unmount.paint.brightnessAutoImpulseScale, 1.14);

  const reduced = quickHomeHarness();
  resetHaptics();
  reduced.geometry.reducedMotion = true;
  reduced.calls.animate.length = 0;
  reduced.calls.postFrame.length = 0;
  reduced.owner.toggleAutomaticBrightness();
  assert.equal(reduced.paint.brightnessAutoImpulseScale, 1);
  assert.equal(reduced.calls.animate.length, 0);
  assert.equal(reduced.calls.postFrame.length, 0);
  assert.deepEqual(reduced.calls.intents.at(-1), { kind: 'brightnessAuto' });
  assert.deepEqual(haptics().at(-1), { kind: 'tap', reducedMotion: true });
});

test('QuickHome automatic press feedback tracks the admitted pointer through real press helpers', () => {
  const { owner, paint, calls, mutable, geometry } = quickHomeHarness();
  resetHaptics();
  calls.animate.length = 0;
  assert.equal(pressMotion.readerPressPointer({ type: 0, changedTouches: [{ id: 7 }] }, -1, true), 7);
  owner.observeBrightnessAutoTouch({ type: 0, changedTouches: [{ id: 7 }] } as never);
  assert.equal(paint.brightnessAutoPressed, true);
  assert.equal(calls.animate.length, 1);
  assert.equal(owner.brightnessAutoScale(), 0.88);
  owner.observeBrightnessAutoTouch({ type: 1, changedTouches: [{ id: 9 }] } as never);
  assert.equal(paint.brightnessAutoPressed, true);
  owner.observeBrightnessAutoTouch({ type: 1, changedTouches: [{ id: 7 }] } as never);
  assert.equal(paint.brightnessAutoPressed, false);
  assert.equal(owner.brightnessAutoScale(), 1);

  calls.animate.length = 0;
  geometry.reducedMotion = true;
  owner.observeBrightnessAutoTouch({ type: 0, changedTouches: [{ id: 3 }] } as never);
  assert.equal(paint.brightnessAutoPressed, true);
  assert.equal(calls.animate.length, 0);
  assert.equal(owner.brightnessAutoScale(), 1);
  owner.observeBrightnessAutoTouch({ type: 1, changedTouches: [{ id: 3 }] } as never);
  assert.equal(paint.brightnessAutoPressed, false);
  assert.equal(calls.animate.length, 0);
  assert.equal(pressMotion.readerPressOpacity(true, true), 0.92);
  assert.equal(pressMotion.readerPressOpacity(true, false), 1);
  assert.equal(pressMotion.readerPressOpacity(false, true), 1);

  geometry.reducedMotion = false;
  calls.animate.length = 0;
  owner.observeBrightnessAutoTouch({ type: 0, changedTouches: [{ id: 5 }] } as never);
  assert.equal(paint.brightnessAutoPressed, true);
  mutable.mounted = false;
  owner.observeBrightnessAutoTouch({ type: 1, changedTouches: [{ id: 5 }] } as never);
  assert.equal(paint.brightnessAutoPressed, false);

  const track = quickHomeHarness();
  track.owner.observeBrightnessTrackTouch({ type: 0, changedTouches: [] } as never);
  assert.equal(track.paint.brightnessActive, true);
  assert.equal(track.owner.brightnessTrackVisualWidth(), 14);
  track.owner.observeBrightnessTrackTouch({ type: 1, changedTouches: [] } as never);
  assert.equal(track.paint.brightnessActive, false);
  assert.equal(track.owner.brightnessTrackVisualWidth(), 8);
  track.owner.beginBrightnessDrag();
  track.owner.observeBrightnessTrackTouch({ type: 1, changedTouches: [] } as never);
  assert.equal(track.paint.brightnessActive, true);
});

test('QuickHome step and tap boundary haptics follow detectBrightnessBoundaryEdge', () => {
  const { owner, paint, geometry, calls, brightnessState } = quickHomeHarness();
  resetHaptics();
  owner.stepBrightness(1);
  assert.deepEqual(calls.intents.slice(-2), [{ kind: 'inputActivity' }, { kind: 'brightnessChange', percent: 70 }]);
  assert.deepEqual(haptics(), [{ kind: 'tap', reducedMotion: false }]);
  owner.stepBrightness(4);
  assert.deepEqual(calls.intents.at(-1), { kind: 'brightnessChange', percent: 100 });
  assert.deepEqual(haptics().at(-1), { kind: 'boundary', reducedMotion: false });

  resetHaptics();
  paint.brightnessPreviewPercent = -1;
  owner.commitBrightnessTap({ fingerList: [{ localY: 0 }] } as never);
  assert.deepEqual(calls.intents.at(-1), { kind: 'brightnessChange', percent: 100 });
  assert.deepEqual(haptics(), [{ kind: 'boundary', reducedMotion: false }]);
  resetHaptics();
  owner.commitBrightnessTap({ fingerList: [{ localY: owner.brightnessTrackHeight() }] } as never);
  assert.deepEqual(calls.intents.at(-1), { kind: 'brightnessChange', percent: 1 });
  assert.deepEqual(haptics(), [{ kind: 'boundary', reducedMotion: false }]);
  resetHaptics();
  owner.commitBrightnessTap({ fingerList: [{ localY: owner.brightnessTrackHeight() / 2 }] } as never);
  assert.equal(haptics().length, 0);
  assert.equal(calls.intents.at(-1)?.kind, 'brightnessChange');
  assert.equal(calls.intents.at(-1)?.percent, Math.round(1 + (1 - 0.5) * 99));

  brightnessState.automatic = true;
  resetHaptics();
  owner.commitBrightnessTap({ fingerList: [{ localY: owner.brightnessTrackHeight() / 2 }] } as never);
  assert.deepEqual(haptics(), [{ kind: 'tap', reducedMotion: false }]);
  brightnessState.automatic = false;

  geometry.reducedMotion = true;
  resetHaptics();
  owner.stepBrightness(4);
  assert.deepEqual(haptics().at(-1), { kind: 'boundary', reducedMotion: true });
  resetHaptics();
  paint.brightnessPreviewPercent = 50;
  owner.commitBrightnessTap({ fingerList: [{ localY: 0 }] } as never);
  assert.deepEqual(haptics(), [{ kind: 'boundary', reducedMotion: true }]);
});

test('QuickHome brightness cancel emits cancel intent and a late confirmation cannot clear a newer gesture', () => {
  const { owner, paint, calls, mutable } = quickHomeHarness();
  resetHaptics();
  owner.beginBrightnessDrag();
  owner.updateBrightnessDrag(-120);
  const previewAfterDrag = paint.brightnessPreviewPercent;
  assert.ok(previewAfterDrag > 60);
  calls.intents.length = 0;
  calls.animate.length = 0;
  const placementBeforeCancel = calls.placement;
  owner.cancelBrightnessDrag();
  assert.deepEqual(calls.intents, [{ kind: 'brightnessCancel' }]);
  assert.equal(paint.brightnessDragging, false);
  assert.equal(paint.brightnessActive, false);
  assert.equal(paint.brightnessPreviewPercent, previewAfterDrag);
  assert.equal(owner.holdingPlacement(), false);
  assert.ok(calls.placement > placementBeforeCancel);

  owner.onBrightnessConfirmed();
  assert.equal(paint.brightnessPreviewPercent, -1);

  owner.beginBrightnessDrag();
  owner.updateBrightnessDrag(-100);
  const newerPreview = paint.brightnessPreviewPercent;
  assert.notEqual(newerPreview, -1);
  owner.onBrightnessConfirmed();
  assert.equal(paint.brightnessPreviewPercent, newerPreview);
  assert.equal(paint.brightnessDragging, true);
  owner.finishBrightnessDrag(-100);
  owner.onBrightnessConfirmed();
  assert.equal(paint.brightnessPreviewPercent, -1);

  mutable.guardCurrent = true;
  owner.beginBrightnessDrag();
  owner.updateBrightnessDrag(-100);
  assert.notEqual(paint.brightnessPreviewPercent, -1);
  const intentsBeforeStaleCancel = calls.intents.length;
  mutable.guardCurrent = false;
  owner.cancelBrightnessDrag();
  assert.equal(calls.intents.length, intentsBeforeStaleCancel);
  assert.equal(paint.brightnessPreviewPercent, -1);
  assert.equal(paint.brightnessDragging, false);
  mutable.guardCurrent = true;

  calls.animate.length = 0;
  paint.brightnessPreviewPercent = -1;
  owner.beginBrightnessDrag();
  owner.updateBrightnessDrag(-200);
  assert.notEqual(paint.brightnessOverscrollShiftY, 0);
  owner.cancelBrightnessDrag();
  assert.deepEqual({
    scaleX: paint.brightnessOverscrollScaleX,
    scaleY: paint.brightnessOverscrollScaleY,
    translateY: paint.brightnessOverscrollShiftY,
  }, { scaleX: 1, scaleY: 1, translateY: 0 });
  assert.equal(calls.animate.length, 1);
  assert.deepEqual(calls.animate[0].param.curve, {});
  assert.equal(paint.brightnessDragging, false);

  calls.intents.length = 0;
  calls.animate.length = 0;
  owner.cancelBrightnessDrag();
  assert.deepEqual(calls.intents, []);
  assert.equal(calls.animate.length, 0);
});
