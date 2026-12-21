import type { ReaderBrightnessWriter } from '../../../app/ReaderBrightnessWriter';
import { readerBrightnessWindowValue, readerBrightnessControlPercent, readerBrightnessSystemValue } from '../../../common/reading/ReaderBrightnessCurve';
import {
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  READER_CONTROL_BRIGHTNESS_MAX,
  READER_CONTROL_BRIGHTNESS_MIN,
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_BRIGHTNESS_TRACK_WIDTH,
} from './ReaderControlLayout';

export interface ReaderBrightnessSessionHost {
  writer(): ReaderBrightnessWriter;
  isMounted(): boolean;
  observeSystemBrightness(): Promise<string> | undefined;
  readAutomatic(): boolean;
  readPercent(): number;
  publishAutomatic(automatic: boolean): void;
  publishPercent(percent: number): void;
  publishRevision(): void;
  reportFailure(operation: string, error: Error): void;
}

/** Holds the reader's current brightness intent. The window writer owns the
 * native write queue and restoration baseline, while the page owns the rail. */
export class ReaderBrightnessSession {
  private brightnessRequestGeneration: number = 0;
  private brightnessOwner: number = 0;
  private brightnessAutomaticIntent: boolean | undefined = undefined;
  private systemBrightnessRead: Promise<number | undefined> | undefined = undefined;
  private readonly host: ReaderBrightnessSessionHost;

  constructor(host: ReaderBrightnessSessionHost) { this.host = host; }

  automatic(): boolean {
    return this.brightnessAutomaticIntent ?? this.host.readAutomatic();
  }

  private claim(): number {
    const writer = this.host.writer();
    if (this.brightnessOwner === 0 || !writer.isCurrent(this.brightnessOwner)) {
      this.brightnessOwner = writer.claim();
    }
    return this.brightnessOwner;
  }

  refresh(): void {
    // Opening controls observes the window; it must not cancel a pending user intent.
    const generation = this.brightnessRequestGeneration;
    const owner = this.claim();
    void this.host.writer().read(owner).then((result): void => {
      if (result.applied && this.host.isMounted() && generation === this.brightnessRequestGeneration &&
        this.brightnessAutomaticIntent === undefined) {
        this.admit(result.value);
        this.host.publishRevision();
        if (result.value < 0) this.refreshSystemBrightness(generation);
      }
    }).catch((error: Error): void => {
      this.host.reportFailure('read', error);
    });
  }

  private readSystemBrightnessValue(): Promise<number | undefined> {
    if (this.systemBrightnessRead !== undefined) return this.systemBrightnessRead;
    try {
      const rawReading = this.host.observeSystemBrightness();
      if (rawReading === undefined) return Promise.resolve(undefined);
      const observation = rawReading
        .then((raw: string): number | undefined => readerBrightnessSystemValue(raw))
        .catch((_error: Error): undefined => undefined);
      this.systemBrightnessRead = observation;
      void observation.then((): void => {
        if (this.systemBrightnessRead === observation) this.systemBrightnessRead = undefined;
      });
      return observation;
    } catch (_error) { return Promise.resolve(undefined); }
  }

  private refreshSystemBrightness(generation: number): void {
    void this.readSystemBrightnessValue().then((value: number | undefined): void => {
      if (value !== undefined && this.host.isMounted() && generation === this.brightnessRequestGeneration &&
        this.host.readAutomatic() && this.brightnessAutomaticIntent !== false) {
        this.host.publishPercent(readerBrightnessControlPercent(value));
        this.host.publishRevision();
      }
    });
  }

  setManual(percent: number): void {
    if (!Number.isFinite(percent)) return;
    this.enqueue(readerBrightnessWindowValue(percent), 'manual');
  }

  toggleAutomatic(): void {
    const automatic = this.automatic();
    if (!automatic) { this.enqueue(-1, 'automatic'); return; }
    // Do not jump to the initial/old rail position while the first system read
    // is pending. A second tap or manual drag invalidates this pending intent.
    const generation = ++this.brightnessRequestGeneration;
    this.brightnessAutomaticIntent = false;
    void this.readSystemBrightnessValue().then((value: number | undefined): void => {
      if (this.host.isMounted() && generation === this.brightnessRequestGeneration &&
        this.brightnessAutomaticIntent === false) {
        this.enqueue(value ?? readerBrightnessWindowValue(this.host.readPercent()), 'manual');
      }
    });
  }

  cancel(): void {
    const generation = ++this.brightnessRequestGeneration;
    const owner = this.brightnessOwner;
    const writer = this.host.writer();
    if (owner === 0) return;
    if (!writer.isCurrent(owner)) {
      this.brightnessOwner = 0;
      this.brightnessAutomaticIntent = undefined;
      return;
    }
    // Cancel removes only unsent pointer samples. The shared writer must first
    // account for an issued native call before the preview admits its final ACK.
    void writer.cancelAndSettle(owner)
      .then((result): void => {
        if (result.applied && this.host.isMounted() && generation === this.brightnessRequestGeneration) {
          this.brightnessAutomaticIntent = undefined;
          this.admit(result.value);
          this.host.publishRevision();
        }
      }).catch((error: Error): void => {
        if (this.host.isMounted() && generation === this.brightnessRequestGeneration) {
          this.brightnessAutomaticIntent = undefined;
          this.host.reportFailure('cancel', error);
          this.refresh();
        }
      });
  }

  private enqueue(target: number, mode: 'manual' | 'automatic'): void {
    this.brightnessAutomaticIntent = mode === 'automatic';
    const generation = ++this.brightnessRequestGeneration;
    const owner = this.claim();
    // The window-wide writer merges pending samples while retaining an active
    // lookup/write. Request IDs only guard UI acknowledgements, not native work.
    void this.host.writer().request(owner, target)
      .then((result): void => {
        if (result.applied && this.host.isMounted() && generation === this.brightnessRequestGeneration) {
          this.brightnessAutomaticIntent = undefined;
          this.admit(result.value);
          this.host.publishRevision();
          if (result.value < 0) this.refreshSystemBrightness(generation);
        }
      }).catch((error: Error): void => {
        if (this.host.isMounted() && generation === this.brightnessRequestGeneration) {
          this.brightnessAutomaticIntent = undefined;
          this.host.reportFailure(mode, error);
          this.refresh();
        }
      });
  }

  private admit(brightness: number): void {
    if (!Number.isFinite(brightness)) return;
    this.host.publishAutomatic(brightness < 0);
    if (brightness >= 0) {
      this.host.publishPercent(readerBrightnessControlPercent(brightness));
    }
  }

  restore(): void {
    this.brightnessRequestGeneration += 1;
    this.brightnessAutomaticIntent = undefined;
    const owner = this.brightnessOwner;
    this.brightnessOwner = 0;
    if (owner === 0) return;
    void this.host.writer().release(owner)
      .then((): void => {}).catch((error: Error): void => {
        this.host.reportFailure('exit restore', error);
      });
  }
}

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
