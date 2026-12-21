import { READER_SESSION_LAUNCH_DURATION_MS, READER_SESSION_LAUNCH_FLIGHT_MS,
  sampleReaderSessionLaunch } from './ReaderSessionLaunchPresentation.ts';
import type { ReaderSessionLaunchCurves, ReaderSessionLaunchGeometry, ReaderSessionLaunchSample } from './ReaderSessionLaunchPresentation';
import type { ReaderSessionCapsuleState } from './ReaderSessionCapsuleModel';

/** The launch timeline uses physical milliseconds. */
export const READER_SESSION_LAUNCH_TIME_SCALE = 1;

/** Identity captured from the same visible-source measurement transaction. */
export interface ReaderSessionLaunchIdentity {
  readonly lifecycle: number;
  readonly bookIdentity: string;
  readonly moduleVisit: number;
  readonly viewportRevision: number;
  readonly scrollRevision: number;
  readonly layoutRevision: number;
  readonly paletteRevision: number;
  readonly fontRevision: number;
  readonly sourceRevision: number;
  readonly sourceActorId: string;
}
export type ReaderSessionLaunchCancelReason = 'stop' | 'failure' | 'stopBarrierFailure' |
  'openControl' | 'background' | 'leave' | 'bookChanged' | 'sourceChanged';
export type ReaderSessionLaunchOwnership = 'stage' | 'handoffPending' | 'exitPending' | 'released';
export type ReaderSessionSourceTransfer = 'preparingProxy' | 'retiringSource' | 'presenting';
export type ReaderSessionSourceTransferResult = 'waiting' | 'retireSource' | 'present' | 'fallback' | 'stale';
export const READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS = 240;

export interface ReaderSessionLaunchTransaction {
  readonly generation: number;
  readonly identity: ReaderSessionLaunchIdentity;
  readonly geometry: ReaderSessionLaunchGeometry;
  readonly startTimeMs: number;
  readonly sample: ReaderSessionLaunchSample;
  readonly businessStatus: ReaderSessionCapsuleState;
  readonly desiredPlaying: boolean;
  readonly ownership: ReaderSessionLaunchOwnership;
  readonly sourceTransfer: ReaderSessionSourceTransfer;
  readonly cancelReason: ReaderSessionLaunchCancelReason | undefined;
}

export function sameReaderSessionLaunchIdentity(a: ReaderSessionLaunchIdentity, b: ReaderSessionLaunchIdentity): boolean {
  return a.lifecycle === b.lifecycle && a.bookIdentity === b.bookIdentity && a.moduleVisit === b.moduleVisit &&
    a.viewportRevision === b.viewportRevision && a.scrollRevision === b.scrollRevision &&
    a.layoutRevision === b.layoutRevision && a.paletteRevision === b.paletteRevision &&
    a.fontRevision === b.fontRevision && a.sourceRevision === b.sourceRevision && a.sourceActorId === b.sourceActorId;
}

function validIdentity(identity: ReaderSessionLaunchIdentity): boolean {
  return identity.bookIdentity.length > 0 && identity.sourceActorId.length > 0 &&
    Number.isFinite(identity.lifecycle) && Number.isFinite(identity.moduleVisit) &&
    Number.isFinite(identity.viewportRevision) && Number.isFinite(identity.scrollRevision) &&
    Number.isFinite(identity.layoutRevision) && Number.isFinite(identity.paletteRevision) &&
    Number.isFinite(identity.fontRevision) && Number.isFinite(identity.sourceRevision);
}

/**
 * Reader-specific presentation ownership, not a business/audio coordinator.
 * Native frame timestamps drive advance(); no timer or asynchronous IO lives
 * here. The host must obey desiredPlaying BEFORE issuing the first play call.
 */
export class ReaderSessionLaunchController {
  private generation: number = 0;
  private current: ReaderSessionLaunchTransaction | undefined = undefined;
  private lastTimeMs: number = 0;
  private presentationStartMs: number | undefined = undefined;
  private sourceTransferDeadlineMs: number = 0;
  private reducedMotion: boolean = false;
  private readonly curves: ReaderSessionLaunchCurves;
  private readonly timeScale: number;

  constructor(curves: ReaderSessionLaunchCurves, timeScale: number = READER_SESSION_LAUNCH_TIME_SCALE) {
    this.curves = curves;
    this.timeScale = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : READER_SESSION_LAUNCH_TIME_SCALE;
  }

  snapshot(): ReaderSessionLaunchTransaction | undefined { return this.current; }

  begin(identity: ReaderSessionLaunchIdentity, geometry: ReaderSessionLaunchGeometry,
    monotonicTimeMs: number, reduceMotion: boolean = false): ReaderSessionLaunchTransaction | undefined {
    if (!Number.isFinite(monotonicTimeMs) || !validIdentity(identity) || geometry.sourceRevision !== identity.sourceRevision ||
      geometry.sourceActorId !== identity.sourceActorId) return undefined;
    const previous = this.current;
    if (previous !== undefined && previous.ownership === 'stage' &&
      previous.geometry.kind === geometry.kind && sameReaderSessionLaunchIdentity(previous.identity, identity)) {
      return previous; // duplicate intent cannot restart the source flight
    }
    this.generation += 1;
    this.lastTimeMs = monotonicTimeMs;
    this.presentationStartMs = undefined;
    this.sourceTransferDeadlineMs = monotonicTimeMs + READER_SESSION_SOURCE_TRANSFER_DEADLINE_MS;
    this.reducedMotion = reduceMotion;
    this.current = {
      generation: this.generation, identity: { ...identity }, geometry: { ...geometry },
      startTimeMs: monotonicTimeMs, sample: sampleReaderSessionLaunch(0, geometry, this.curves, reduceMotion),
      businessStatus: 'preparing', desiredPlaying: true, ownership: 'stage', sourceTransfer: 'preparingProxy', cancelReason: undefined,
    };
    return this.current;
  }

  isCurrent(generation: number, identity?: ReaderSessionLaunchIdentity): boolean {
    const value = this.current;
    return value !== undefined && value.generation === generation && value.ownership === 'stage' &&
      (identity === undefined || sameReaderSessionLaunchIdentity(value.identity, identity));
  }

  advance(generation: number, monotonicTimeMs: number): ReaderSessionLaunchTransaction | undefined {
    const value = this.current;
    if (value === undefined || !this.isCurrent(generation)) return value;
    if (value.sourceTransfer !== 'presenting' || !Number.isFinite(monotonicTimeMs)) return value;
    if (this.presentationStartMs !== undefined && monotonicTimeMs <= this.lastTimeMs) return value;
    this.lastTimeMs = Math.max(this.lastTimeMs, monotonicTimeMs);
    // The first scheduled frame owns time zero. Native retirement can finish well
    // before the first drawable frame when startup or layout occupies the UI thread.
    this.presentationStartMs ??= this.lastTimeMs;
    const elapsed = (this.lastTimeMs - this.presentationStartMs) / this.timeScale;
    // Frame callbacks rarely land exactly at 220 ms. Publish the round pose
    // once on crossing, then resume the original clock, including its deadline.
    const landing = value.sample.timeMs < READER_SESSION_LAUNCH_FLIGHT_MS &&
      elapsed >= READER_SESSION_LAUNCH_FLIGHT_MS && elapsed < READER_SESSION_LAUNCH_DURATION_MS;
    const sample = sampleReaderSessionLaunch(landing ? READER_SESSION_LAUNCH_FLIGHT_MS : elapsed,
      value.geometry, this.curves, this.reducedMotion);
    this.current = { ...value, sample };
    return this.current;
  }

  /** The origin paints until the replacement has real layout, and the stage
   * paints only after that exact native origin stops painting. */
  confirmSourceTransfer(generation: number, nowMs: number, proxyReady: boolean,
    sourceRetired: boolean): ReaderSessionSourceTransferResult {
    const current = this.current;
    if (current === undefined || !this.isCurrent(generation) ||
      current.sourceTransfer === 'presenting' || !Number.isFinite(nowMs)) return 'stale';
    if (nowMs >= this.sourceTransferDeadlineMs) return 'fallback';
    if (!proxyReady) return 'waiting';
    if (current.sourceTransfer === 'preparingProxy') {
      this.current = { ...current, sourceTransfer: 'retiringSource' };
      return 'retireSource';
    }
    if (!sourceRetired) return 'waiting';
    this.lastTimeMs = nowMs;
    this.current = { ...current, sourceTransfer: 'presenting' };
    return 'present';
  }

  setDesiredPlaying(generation: number, desiredPlaying: boolean): boolean {
    const value = this.current;
    if (value === undefined || !this.isCurrent(generation)) return false;
    // Deliberately do not label preparing as paused: only a business ACK may.
    this.current = { ...value, desiredPlaying };
    return true;
  }

  /** Gate actual audio/timer activation; call before the first play operation. */
  mayStartBusiness(generation: number): boolean {
    return this.isCurrent(generation) && this.current?.desiredPlaying === true;
  }

  acknowledgeBusiness(generation: number, status: ReaderSessionCapsuleState): boolean {
    const value = this.current;
    if (value === undefined || !this.isCurrent(generation)) return false;
    // An old play ACK must not override a preparing pause intent.
    if (status === 'playing' && !value.desiredPlaying) return false;
    if (value.businessStatus !== status) this.current = { ...value, businessStatus: status };
    return true;
  }

  setReduceMotion(reduceMotion: boolean): ReaderSessionLaunchTransaction | undefined {
    if (this.current?.ownership !== 'stage') return undefined;
    if (!reduceMotion) return this.current;
    this.reducedMotion = true; // disabling it never replays an observed launch
    if (this.current.sourceTransfer !== 'presenting') {
      this.current = { ...this.current, sample: sampleReaderSessionLaunch(0, this.current.geometry, this.curves, true) };
      return this.current;
    }
    return this.advance(this.current.generation, this.lastTimeMs);
  }

  /** Freeze the exact screen pose until the receiving control owner is ready. */
  cancel(reason: ReaderSessionLaunchCancelReason): ReaderSessionLaunchTransaction | undefined {
    const value = this.current;
    if (value === undefined || value.ownership !== 'stage') return value;
    const needsHandoff = reason === 'failure' || reason === 'stopBarrierFailure' || reason === 'openControl' || reason === 'sourceChanged';
    this.current = { ...value, ownership: needsHandoff ? 'handoffPending' : reason === 'stop' ? 'exitPending' : 'released',
      desiredPlaying: reason === 'stop' || reason === 'failure' ? false : value.desiredPlaying, cancelReason: reason };
    return this.current;
  }

  /** New owner has mounted visible content at the frozen pose; old actor may fade. */
  confirmHandoffReady(generation: number): boolean {
    const value = this.current;
    if (value === undefined || value.generation !== generation || value.ownership !== 'handoffPending') return false;
    this.current = { ...value, ownership: 'exitPending' };
    return true;
  }

  finishExit(generation: number): boolean {
    const value = this.current;
    if (value === undefined || value.generation !== generation || value.ownership !== 'exitPending') return false;
    this.current = { ...value, ownership: 'released' };
    return true;
  }

  clear(generation?: number): void {
    if (this.current === undefined) return;
    if (generation !== undefined && this.current.generation !== generation) return;
    this.current = undefined;
  }

  dispose(): void {
    this.generation += 1;
    this.current = undefined;
  }
}
