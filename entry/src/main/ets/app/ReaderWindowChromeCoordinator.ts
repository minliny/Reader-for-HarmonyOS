import { ReaderOverlayChromeStack, type ReaderOverlayChromeEntry, type ReaderOverlayChromeMeta } from './ReaderOverlayChromeStack';

export type ReaderWindowChromeOwner = 'app' | 'reader' | 'overlay';

export interface ReaderOverlayChromeLeaseContext {
  owner?: string;
  routeGeneration?: number;
  mountId?: string;
  accepts?: () => boolean;
}

export interface ReaderWindowChromeDesiredState<T> {
  readonly owner: ReaderWindowChromeOwner;
  readonly style: T;
}

/** Opaque handle for one app overlay chrome lease; idempotent on repeated release or stale epoch. */
export class ReaderOverlayChromeLease {
  readonly token: string;
  readonly leaseId: number;
  readonly installEpoch: number;
  readonly claimed: boolean;
  private released: boolean = false;
  private readonly onRelease: (token: string, leaseId: number, installEpoch: number) => void;

  constructor(
    token: string,
    leaseId: number,
    installEpoch: number,
    claimed: boolean,
    onRelease: (token: string, leaseId: number, installEpoch: number) => void = (): void => {},
  ) {
    this.token = token;
    this.leaseId = leaseId;
    this.installEpoch = installEpoch;
    this.claimed = claimed;
    this.onRelease = onRelease;
  }

  isActive(): boolean {
    return this.claimed && !this.released;
  }

  release(): void {
    if (!this.claimed || this.released) return;
    this.released = true;
    this.onRelease(this.token, this.leaseId, this.installEpoch);
  }
}

/**
 * Pure TypeScript owner state machine for window system-bar chrome & app overlay
 * LIFO leases. Enforces strict owner priority:
 *   1. Live top app overlay lease (pruning any dynamically invalidated entries)
 *   2. Active underlying baseState ('app' | 'reader' | reader-session 'overlay')
 */
export class ReaderWindowChromeCoordinator<T> {
  private readonly stack: ReaderOverlayChromeStack<T> = new ReaderOverlayChromeStack<T>();
  private appStyle: T;
  private baseState: ReaderWindowChromeDesiredState<T>;
  private desiredState: ReaderWindowChromeDesiredState<T>;
  private epoch: number = 0;
  private nextLeaseId: number = 1;
  private readonly onDesiredChange: (desired: ReaderWindowChromeDesiredState<T>) => void;

  constructor(
    initialAppStyle: T,
    onDesiredChange: (desired: ReaderWindowChromeDesiredState<T>) => void = (): void => {},
  ) {
    this.appStyle = initialAppStyle;
    this.baseState = { owner: 'app', style: initialAppStyle };
    this.desiredState = { owner: 'app', style: initialAppStyle };
    this.onDesiredChange = onDesiredChange;
  }

  desired(): ReaderWindowChromeDesiredState<T> {
    return this.desiredState;
  }

  installEpoch(): number {
    return this.epoch;
  }

  activeOverlayEntry(): ReaderOverlayChromeEntry<T> | undefined {
    return this.stack.activeEntry();
  }

  overlayStackSize(): number {
    return this.stack.size();
  }

  beginInstallEpoch(epoch: number): void {
    this.epoch = epoch;
  }

  private static safeAccepts(accepts?: () => boolean): boolean {
    if (accepts === undefined) return true;
    try {
      return accepts();
    } catch (_error) {
      return false;
    }
  }

  private emitDesired(owner: ReaderWindowChromeOwner, style: T): void {
    this.desiredState = { owner, style };
    this.onDesiredChange(this.desiredState);
  }

  private syncDesiredState(): void {
    const activeOverlay = this.stack.active();
    if (activeOverlay !== undefined) {
      this.emitDesired('overlay', activeOverlay);
      return;
    }
    this.emitDesired(this.baseState.owner, this.baseState.style);
  }

  pruneStaleLeases(): boolean {
    const sizeBefore = this.stack.size();
    const pruned = this.stack.removeWhere(
      (entry: ReaderOverlayChromeEntry<T>): boolean => !ReaderWindowChromeCoordinator.safeAccepts(entry.accepts),
    );
    const removedAny = this.stack.size() < sizeBefore;
    if (pruned.changed || (removedAny && this.stack.size() === 0 && this.desiredState.owner === 'overlay')) {
      this.syncDesiredState();
    }
    return removedAny;
  }

  requestAppChrome(): void {
    this.baseState = { owner: 'app', style: this.appStyle };
    this.pruneStaleLeases();
    this.syncDesiredState();
  }

  updateAppChromeStyle(style: T): void {
    this.appStyle = style;
    if (this.baseState.owner === 'app') {
      this.baseState = { owner: 'app', style };
      this.pruneStaleLeases();
      this.syncDesiredState();
    }
  }

  requestReaderChrome(style: T): void {
    this.baseState = { owner: 'reader', style };
    this.pruneStaleLeases();
    this.syncDesiredState();
  }

  requestOverlayChrome(inheritedReaderStyle: T): void {
    this.baseState = { owner: 'overlay', style: inheritedReaderStyle };
    this.pruneStaleLeases();
    this.syncDesiredState();
  }

  acquireAppOverlayChrome(
    token: string,
    style: T,
    context?: ReaderOverlayChromeLeaseContext,
  ): ReaderOverlayChromeLease {
    if (!ReaderWindowChromeCoordinator.safeAccepts(context?.accepts)) {
      return new ReaderOverlayChromeLease(token, 0, this.epoch, false);
    }
    const leaseId = this.nextLeaseId++;
    const meta: ReaderOverlayChromeMeta = {
      owner: context?.owner ?? '',
      routeGeneration: context?.routeGeneration,
      mountId: context?.mountId ?? '',
      accepts: context?.accepts,
    };
    this.stack.upsertLease(token, style, leaseId, meta);
    this.pruneStaleLeases();
    this.syncDesiredState();
    return new ReaderOverlayChromeLease(
      token,
      leaseId,
      this.epoch,
      true,
      (releaseToken: string, expectedLeaseId: number, expectedEpoch: number): void => {
        this.releaseOverlayLeaseIfCurrent(releaseToken, expectedLeaseId, expectedEpoch);
      },
    );
  }

  releaseOverlayLeaseIfCurrent(token: string, expectedLeaseId: number, expectedEpoch: number): void {
    if (expectedEpoch !== this.epoch) return;
    const result = this.stack.removeLease(token, expectedLeaseId);
    const pruned = this.stack.removeWhere(
      (entry: ReaderOverlayChromeEntry<T>): boolean => !ReaderWindowChromeCoordinator.safeAccepts(entry.accepts),
    );
    if (result.changed || pruned.changed || (this.stack.size() === 0 && this.desiredState.owner === 'overlay')) {
      this.syncDesiredState();
    }
  }

  detach(nextEpoch: number = this.epoch + 1): void {
    this.epoch = nextEpoch;
    this.stack.clear();
    this.baseState = { owner: 'app', style: this.appStyle };
    this.desiredState = { owner: 'app', style: this.appStyle };
  }
}
