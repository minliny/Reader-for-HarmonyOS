export type ReaderSessionMorphSourceKind =
  'quickAutoPage' | 'quickTts' | 'fullAutoPagePlayback' | 'fullTtsPlayback';

export type ReaderSessionLaunchDiagnosticOutcome =
  'started' | 'reduced_motion' | 'rejected_precondition' | 'fallback_timeout' | 'interrupted';

export type ReaderSessionLaunchRejectReason =
  'control_hidden' | 'page_mismatch' | 'missing_or_stale_measurement' |
  'missing_exit_distance' | 'invalid_geometry' | 'controller_rejected';

export interface ReaderSessionLaunchDiagnosticRecord {
  readonly timestampMs: number;
  readonly type: 'autoPage' | 'tts';
  readonly outcome: ReaderSessionLaunchDiagnosticOutcome;
  readonly rejectReason?: ReaderSessionLaunchRejectReason;
  readonly cancelReason?: string;
  readonly generation: number;
  readonly sourceKind?: ReaderSessionMorphSourceKind;
  readonly sourceActorId?: string;
  readonly layoutKey: string;
  readonly mountEpoch: number;
}

export class ReaderSessionMorphSourceMeasurement {
  readonly kind: ReaderSessionMorphSourceKind;
  readonly actorId: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
  readonly visibleLeft: number;
  readonly visibleTop: number;
  readonly visibleRight: number;
  readonly visibleBottom: number;
  readonly cornerRadius: number | undefined;

  constructor(
    kind: ReaderSessionMorphSourceKind,
    actorId: string,
    left: number,
    top: number,
    width: number,
    height: number,
    revision: number,
    visibleLeft: number = 0, visibleTop: number = 0,
    visibleRight: number = width, visibleBottom: number = height,
    cornerRadius?: number,
  ) {
    this.kind = kind;
    this.actorId = actorId;
    this.left = left;
    this.top = top;
    this.width = width;
    this.height = height;
    this.revision = revision;
    this.visibleLeft = visibleLeft; this.visibleTop = visibleTop;
    this.visibleRight = visibleRight; this.visibleBottom = visibleBottom;
    this.cornerRadius = cornerRadius;
  }
}

export function readerSessionMorphActorId(kind: ReaderSessionMorphSourceKind): string {
  return `reader-session-morph-${kind}`;
}

export function readerSessionMorphSourceKindForPage(
  page: string,
): ReaderSessionMorphSourceKind | undefined {
  if (page === 'quickAutoPage') return 'quickAutoPage';
  if (page === 'moduleTts') return 'quickTts';
  if (page === 'fullAutoPage') return 'fullAutoPagePlayback';
  if (page === 'fullTts') return 'fullTtsPlayback';
  return undefined;
}

/** Holds measurements separately by their actual source actor and geometry. */
export class ReaderSessionMorphMeasurements {
  private readonly measurements: Map<ReaderSessionMorphSourceKind, ReaderSessionMorphSourceMeasurement> =
    new Map<ReaderSessionMorphSourceKind, ReaderSessionMorphSourceMeasurement>();
  private readonly layouts: Map<ReaderSessionMorphSourceKind, string> = new Map<ReaderSessionMorphSourceKind, string>();
  private readonly mountEpochs: Map<ReaderSessionMorphSourceKind, number> = new Map<ReaderSessionMorphSourceKind, number>();

  admit(measurement: ReaderSessionMorphSourceMeasurement, layoutKey: () => string, mountEpoch: number = 0): boolean {
    const key = layoutKey();
    const existing = this.measurements.get(measurement.kind);
    if (existing !== undefined && this.layouts.get(measurement.kind) === key &&
      this.mountEpochs.get(measurement.kind) === mountEpoch && measurement.revision < existing.revision) {
      return false;
    }
    this.measurements.set(measurement.kind, measurement);
    this.layouts.set(measurement.kind, key);
    this.mountEpochs.set(measurement.kind, mountEpoch);
    return true;
  }

  current(kind: ReaderSessionMorphSourceKind, layoutKey: () => string, mountEpoch: number = 0): ReaderSessionMorphSourceMeasurement | undefined {
    const measurement = this.measurements.get(kind);
    if (measurement === undefined) return undefined;
    return this.mountEpochs.get(kind) === mountEpoch && this.layouts.get(kind) === layoutKey() ? measurement : undefined;
  }

  clear(): void {
    this.measurements.clear();
    this.layouts.clear();
    this.mountEpochs.clear();
  }
}
