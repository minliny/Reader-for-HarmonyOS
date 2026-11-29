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
 * LIFO leases. Shared directly between ArkTS runtime and Node host unit tests.
 */
export class ReaderWindowChromeCoordinator<T> {
  private readonly stack: ReaderOverlayChromeStack<T> = new ReaderOverlayChromeStack<T>();
  private appStyle: T;
  private desiredState: ReaderWindowChromeDesiredState<T>;
  private epoch: number = 0;
  private nextLeaseId: number = 1;
  private readonly onDesiredChange: (desired: ReaderWindowChromeDesiredState<T>) => void;

  constructor(
    initialAppStyle: T,
    onDesiredChange: (desired: ReaderWindowChromeDesiredState<T>) => void = (): void => {},
  ) {
    this.appStyle = initialAppStyle;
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

  private emitDesired(owner: ReaderWindowChromeOwner, style: T): void {
    this.desiredState = { owner, style };
    this.onDesiredChange(this.desiredState);
  }

  requestAppChrome(): void {
    const activeOverlay = this.stack.active();
    if (activeOverlay !== undefined) {
      this.emitDesired('overlay', activeOverlay);
      return;
    }
    this.emitDesired('app', this.appStyle);
  }

  updateAppChromeStyle(style: T): void {
    this.appStyle = style;
    if (this.desiredState.owner === 'app') {
      this.requestAppChrome();
    }
  }

  requestReaderChrome(style: T): void {
    this.emitDesired('reader', style);
  }

  requestOverlayChrome(inheritedReaderStyle: T): void {
    this.emitDesired('overlay', inheritedReaderStyle);
  }

  acquireAppOverlayChrome(
    token: string,
    style: T,
    context?: ReaderOverlayChromeLeaseContext,
  ): ReaderOverlayChromeLease {
    if (context?.accepts !== undefined && !context.accepts()) {
      return new ReaderOverlayChromeLease(token, 0, this.epoch, false);
    }
    const leaseId = this.nextLeaseId++;
    const meta: ReaderOverlayChromeMeta = {
      owner: context?.owner ?? '',
      routeGeneration: context?.routeGeneration,
      mountId: context?.mountId ?? '',
    };
    const entry = this.stack.upsertLease(token, style, leaseId, meta);
    this.emitDesired('overlay', entry.style);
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
    if (!result.changed || this.desiredState.owner !== 'overlay') return;
    if (result.active !== undefined) {
      this.emitDesired('overlay', result.active);
    } else {
      this.emitDesired('app', this.appStyle);
    }
  }

  detach(nextEpoch: number = this.epoch + 1): void {
    this.epoch = nextEpoch;
    this.stack.clear();
  }
}
