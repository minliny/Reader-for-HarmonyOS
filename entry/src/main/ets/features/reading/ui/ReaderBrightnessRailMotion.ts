import {
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  READER_CONTROL_BRIGHTNESS_MAX,
  READER_CONTROL_BRIGHTNESS_MIN,
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_BRIGHTNESS_TRACK_WIDTH,
} from './ReaderControlGeometry';

export const READER_BRIGHTNESS_TRACK_ACTIVE_WIDTH = 14;
export const READER_BRIGHTNESS_AUTO_PRESSED_SCALE = 0.88;
export const READER_BRIGHTNESS_AUTO_POP_SCALE = 1.14;
export const READER_BRIGHTNESS_AUTO_UNLOCK_SCALE = 0.86;
export const READER_BRIGHTNESS_AUTO_RING_MAX_DIAMETER = 34;
export const READER_BRIGHTNESS_AUTO_RING_START_OPACITY = 0.5;
export const READER_BRIGHTNESS_SUN_RAY_ANGLES: number[] = [0, 45, 90, 135, 180, 225, 270, 315];

export type ReaderBrightnessBoundaryEdge = 'none' | 'min' | 'max';
export type ReaderBrightnessAutoTransition = 'none' | 'enabled' | 'disabled';

export interface ReaderBrightnessOverscrollPose {
  readonly scaleX: number;
  readonly scaleY: number;
  readonly translateY: number;
  readonly edge: ReaderBrightnessBoundaryEdge;
}

export interface ReaderBrightnessSunVisual {
  readonly coreDiameterVp: number;
  readonly coreBorderWidthVp: number;
  readonly rayLengthVp: number;
  readonly rayThicknessVp: number;
  readonly rayCenterRadiusVp: number;
  readonly rayOpacity: number;
  readonly rayRotationDeg: number;
  readonly warmMix: number;
}

const OVERSCROLL_DAMPING_VP = 56;
const OVERSCROLL_MAX_SCALE_X_DELTA = 0.03;
const OVERSCROLL_MAX_SCALE_Y_DELTA = 0.04;
const OVERSCROLL_MAX_SHIFT_VP = 4.5;

/** Normalizes brightness percent within [min, max] to [0, 1]. */
export function readerBrightnessNormalized(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  const span = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
  if (span <= 0) return 0;
  const clamped = Math.max(READER_CONTROL_BRIGHTNESS_MIN, Math.min(READER_CONTROL_BRIGHTNESS_MAX, percent));
  return (clamped - READER_CONTROL_BRIGHTNESS_MIN) / span;
}

/** Returns the target brightness track width in vp for resting or pressed/dragging states. */
export function readerBrightnessTrackWidth(active: boolean, reducedMotion: boolean): number {
  return active && !reducedMotion ? READER_BRIGHTNESS_TRACK_ACTIVE_WIDTH : READER_CONTROL_BRIGHTNESS_TRACK_WIDTH;
}

/** Classifies whether the brightness value is sitting at the minimum or maximum endpoint. */
export function detectBrightnessBoundaryEdge(percent: number): ReaderBrightnessBoundaryEdge {
  if (!Number.isFinite(percent)) return 'none';
  if (percent <= READER_CONTROL_BRIGHTNESS_MIN) return 'min';
  if (percent >= READER_CONTROL_BRIGHTNESS_MAX) return 'max';
  return 'none';
}

/** Computes damped elastic deformation when dragging past the top or bottom brightness bounds. */
export function sampleBrightnessOverscroll(
  rawPercent: number,
  trackHeight: number,
  reducedMotion: boolean,
): ReaderBrightnessOverscrollPose {
  if (reducedMotion || !Number.isFinite(rawPercent) || !Number.isFinite(trackHeight) || trackHeight <= 0) {
    return { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' };
  }
  const span = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
  if (span <= 0) {
    return { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' };
  }
  if (rawPercent > READER_CONTROL_BRIGHTNESS_MAX) {
    const overVp = ((rawPercent - READER_CONTROL_BRIGHTNESS_MAX) / span) * trackHeight;
    const norm = Math.tanh(overVp / OVERSCROLL_DAMPING_VP);
    return {
      scaleX: 1 - norm * OVERSCROLL_MAX_SCALE_X_DELTA,
      scaleY: 1 + norm * OVERSCROLL_MAX_SCALE_Y_DELTA,
      translateY: -norm * OVERSCROLL_MAX_SHIFT_VP,
      edge: 'max',
    };
  }
  if (rawPercent < READER_CONTROL_BRIGHTNESS_MIN) {
    const overVp = ((READER_CONTROL_BRIGHTNESS_MIN - rawPercent) / span) * trackHeight;
    const norm = Math.tanh(overVp / OVERSCROLL_DAMPING_VP);
    return {
      scaleX: 1 - norm * OVERSCROLL_MAX_SCALE_X_DELTA,
      scaleY: 1 + norm * OVERSCROLL_MAX_SCALE_Y_DELTA,
      translateY: norm * OVERSCROLL_MAX_SHIFT_VP,
      edge: 'min',
    };
  }
  return { scaleX: 1, scaleY: 1, translateY: 0, edge: 'none' };
}

/** Samples parameterized sun glyph dimensions and ray geometry inside the 20x20vp icon box. */
export function sampleBrightnessSunVisual(percent: number, reducedMotion: boolean): ReaderBrightnessSunVisual {
  const t = readerBrightnessNormalized(percent);
  return {
    coreDiameterVp: 5.6 + t * 2.6,
    coreBorderWidthVp: 1.4 + t * 0.35,
    rayLengthVp: 1.2 + t * 2.6,
    rayThicknessVp: 1.4 + t * 0.5,
    rayCenterRadiusVp: 4.9 + t * 2.7,
    rayOpacity: 0.35 + t * 0.65,
    rayRotationDeg: reducedMotion ? 0 : t * 90,
    warmMix: t,
  };
}

/** Classifies a confirmed automatic-brightness transition while ignoring initial admission. */
export function detectBrightnessAutoTransition(
  previous: boolean | undefined,
  next: boolean,
): ReaderBrightnessAutoTransition {
  if (previous === undefined || previous === next) return 'none';
  return next ? 'enabled' : 'disabled';
}

/** Resolves the visual pill scale for resting, pressed, or impulse states. */
export function readerBrightnessAutoScale(
  pressed: boolean,
  impulseScale: number,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return 1;
  if (pressed) return READER_BRIGHTNESS_AUTO_PRESSED_SCALE;
  return Number.isFinite(impulseScale) && impulseScale > 0 ? impulseScale : 1;
}

/** Returns the transient impulse scale target when automatic mode toggles. */
export function readerBrightnessAutoImpulsePeak(
  transition: ReaderBrightnessAutoTransition,
  reducedMotion: boolean,
): number {
  if (reducedMotion || transition === 'none') return 1;
  return transition === 'enabled' ? READER_BRIGHTNESS_AUTO_POP_SCALE : READER_BRIGHTNESS_AUTO_UNLOCK_SCALE;
}

/** Clamps the concentric pulse ring expansion inside the 38vp brightness capsule. */
export function readerBrightnessAutoRingTargetDiameter(visualDiameter: number): number {
  const railInner = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - 4;
  const visual = Number.isFinite(visualDiameter)
    ? Math.max(READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, visualDiameter)
    : READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE;
  return Math.min(railInner, Math.max(visual, READER_BRIGHTNESS_AUTO_RING_MAX_DIAMETER));
}

function parseHexArgb(hex: string): number[] | undefined {
  if (typeof hex !== 'string' || !hex.startsWith('#')) return undefined;
  const body = hex.slice(1);
  if (body.length === 8 && /^[0-9a-fA-F]{8}$/.test(body)) {
    return [
      parseInt(body.slice(0, 2), 16),
      parseInt(body.slice(2, 4), 16),
      parseInt(body.slice(4, 6), 16),
      parseInt(body.slice(6, 8), 16),
    ];
  }
  if (body.length === 6 && /^[0-9a-fA-F]{6}$/.test(body)) {
    return [
      255,
      parseInt(body.slice(0, 2), 16),
      parseInt(body.slice(2, 4), 16),
      parseInt(body.slice(4, 6), 16),
    ];
  }
  return undefined;
}

function toHexByte(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(value)));
  return clamped.toString(16).padStart(2, '0').toUpperCase();
}

/** Linearly interpolates between two #AARRGGBB or #RRGGBB theme colors. */
export function lerpReaderArgbColor(fromHex: string, toHex: string, t: number): string {
  const from = parseHexArgb(fromHex);
  const to = parseHexArgb(toHex);
  if (from === undefined || to === undefined) return toHex;
  const mix = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
  const a = toHexByte(from[0] + (to[0] - from[0]) * mix);
  const r = toHexByte(from[1] + (to[1] - from[1]) * mix);
  const g = toHexByte(from[2] + (to[2] - from[2]) * mix);
  const b = toHexByte(from[3] + (to[3] - from[3]) * mix);
  return `#${a}${r}${g}${b}`;
}
