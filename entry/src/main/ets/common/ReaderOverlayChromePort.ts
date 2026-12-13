export type ReaderWindowChromeOwner = 'app' | 'reader' | 'overlay';
export type ReaderWindowChromeTone = 'light' | 'dark';

export interface ReaderWindowChromeStyleSpec {
  underlayColor: string;
  tone: ReaderWindowChromeTone;
  contentColor: string;
  paperThemeId: string;
  transparentSystemBars: boolean;
  navigationUnderlayColor?: string;
  navigationContentColor?: string;
}

export interface ReaderOverlayChromeLeaseContext {
  owner?: string;
  routeGeneration?: number;
  mountId?: string;
  accepts?: () => boolean;
}

/** Opaque handle for one app overlay chrome lease; idempotent on repeated release or stale epoch. */
export class ReaderOverlayChromeLease<T = ReaderWindowChromeStyleSpec> {
  readonly token: string;
  readonly leaseId: number;
  readonly installEpoch: number;
  readonly claimed: boolean;
  private released: boolean = false;
  private readonly onRelease: (token: string, leaseId: number, installEpoch: number) => void;
  private readonly onUpdateStyle: (token: string, leaseId: number, installEpoch: number, style: T) => void;

  constructor(
    token: string,
    leaseId: number,
    installEpoch: number,
    claimed: boolean,
    onRelease: (token: string, leaseId: number, installEpoch: number) => void = (): void => {},
    onUpdateStyle: (token: string, leaseId: number, installEpoch: number, style: T) => void = (): void => {},
  ) {
    this.token = token;
    this.leaseId = leaseId;
    this.installEpoch = installEpoch;
    this.claimed = claimed;
    this.onRelease = onRelease;
    this.onUpdateStyle = onUpdateStyle;
  }

  isActive(): boolean {
    return this.claimed && !this.released;
  }

  updateStyle(style: T): void {
    if (!this.claimed || this.released) return;
    this.onUpdateStyle(this.token, this.leaseId, this.installEpoch, style);
  }

  release(): void {
    if (!this.claimed || this.released) return;
    this.released = true;
    this.onRelease(this.token, this.leaseId, this.installEpoch);
  }
}

export type OverlayChromeAcquirer = (
  token: string,
  style: ReaderWindowChromeStyleSpec,
  context?: ReaderOverlayChromeLeaseContext,
) => ReaderOverlayChromeLease;

let overlayChromeAcquirer: OverlayChromeAcquirer | undefined = undefined;

export function registerOverlayChromeAcquirer(acquirer: OverlayChromeAcquirer): void {
  overlayChromeAcquirer = acquirer;
}

export function acquireAppOverlayChrome(
  token: string,
  style: ReaderWindowChromeStyleSpec,
  context?: ReaderOverlayChromeLeaseContext,
): ReaderOverlayChromeLease {
  if (overlayChromeAcquirer === undefined) {
    return new ReaderOverlayChromeLease(token, 0, 0, false);
  }
  return overlayChromeAcquirer(token, style, context);
}
