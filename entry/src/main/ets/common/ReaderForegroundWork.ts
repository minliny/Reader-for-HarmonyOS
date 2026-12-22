type ForegroundObserver = () => void;

const owners = new WeakMap<object, ReaderForegroundWork>();

export function readerForegroundWork(runtime: object): ReaderForegroundWork {
  let work = owners.get(runtime);
  if (work === undefined) {
    work = new ReaderForegroundWork();
    owners.set(runtime, work);
  }
  return work;
}

export class ReaderForegroundWork {
  private foreground: boolean = true;
  private closed: boolean = false;
  private localWork: number = 0;
  private readonly abilityVisibility = new Map<object, boolean>();
  private readonly observers = new Set<ForegroundObserver>();
  private readonly retire = new Set<ForegroundObserver>();
  private readonly waiters = new Set<ForegroundObserver>();

  isForeground(): boolean { return this.foreground && !this.closed; }
  hasLocalWork(): boolean { return this.localWork > 0; }

  setForeground(foreground: boolean): void {
    if (this.closed || this.foreground === foreground) return;
    this.foreground = foreground;
    this.notify();
  }

  registerAbility(lease: object): boolean {
    if (this.closed || this.abilityVisibility.has(lease)) return false;
    this.abilityVisibility.set(lease, false);
    this.updateAbilityVisibility();
    return true;
  }

  setAbilityForeground(lease: object, foreground: boolean): boolean {
    if (this.closed || !this.abilityVisibility.has(lease)) return false;
    const wasForeground = this.foreground;
    this.abilityVisibility.set(lease, foreground);
    this.updateAbilityVisibility();
    return wasForeground !== this.foreground;
  }

  hasAbility(lease: object): boolean { return this.abilityVisibility.has(lease); }

  releaseAbility(lease: object): boolean {
    if (!this.abilityVisibility.delete(lease)) return false;
    this.updateAbilityVisibility();
    return true;
  }

  private updateAbilityVisibility(): void {
    this.setForeground(Array.from(this.abilityVisibility.values()).includes(true));
  }

  observe(observer: ForegroundObserver): () => void {
    if (this.closed) return (): void => {};
    this.observers.add(observer);
    return (): void => { this.observers.delete(observer); };
  }

  async trackLocal<T>(work: () => Promise<T>): Promise<T> {
    this.localWork += 1;
    try {
      this.notify();
      return await work();
    } finally {
      this.localWork -= 1;
      this.notify();
    }
  }

  waitForForeground(current: () => boolean): Promise<boolean> {
    if (!current() || this.closed || this.foreground) return Promise.resolve(current() && this.isForeground());
    return new Promise<boolean>((resolve): void => {
      const check = (): void => {
        if (!this.closed && !this.foreground && current()) return;
        this.waiters.delete(check);
        resolve(current() && this.isForeground());
      };
      this.waiters.add(check);
    });
  }

  recheckWaiters(): void {
    for (const check of this.waiters) check();
  }

  onClose(callback: ForegroundObserver): void {
    if (this.closed) callback();
    else this.retire.add(callback);
  }

  close(): void {
    this.closed = true;
    this.abilityVisibility.clear();
    for (const callback of this.retire) callback();
    this.retire.clear();
    this.recheckWaiters();
    this.observers.clear();
  }

  private notify(): void {
    if (this.closed) return;
    this.recheckWaiters();
    for (const observer of this.observers) observer();
  }
}

export interface ReaderSuspendDelayPort {
  request(reason: string, expired: () => void): number;
  cancel(requestId: number): void;
}

/** One transient task per background period, shared by finite local and backup work. */
export class ReaderSuspendDelay {
  private release?: () => void;
  private deadlinePassed: boolean = false;
  private currentGeneration: number = 0;
  private readonly pendingCancelIds: number[] = [];

  private readonly port: ReaderSuspendDelayPort;
  private readonly reportFailure: (error: Error) => void;
  private readonly onExpired?: () => void;

  constructor(port: ReaderSuspendDelayPort, reportFailure: (error: Error) => void, onExpired?: () => void) {
    this.port = port;
    this.reportFailure = reportFailure;
    this.onExpired = onExpired;
  }

  private cancelId(id: number): boolean {
    try {
      this.port.cancel(id);
      const index = this.pendingCancelIds.indexOf(id);
      if (index >= 0) this.pendingCancelIds.splice(index, 1);
      return true;
    } catch (error) {
      if (!this.pendingCancelIds.includes(id)) this.pendingCancelIds.push(id);
      this.reportFailure(error as Error);
      return false;
    }
  }

  private retryPendingCancels(): void {
    if (this.pendingCancelIds.length === 0) return;
    const ids = this.pendingCancelIds.slice();
    for (const id of ids) {
      this.cancelId(id);
    }
  }

  acquire(): (() => boolean) | undefined {
    if (this.deadlinePassed) return undefined;
    const generation = this.currentGeneration;
    if (this.release !== undefined) return (): boolean => this.isCurrent(generation);
    this.retryPendingCancels();
    let id: number | undefined;
    let cancelled = false;
    const release = (): void => {
      if (cancelled) return;
      cancelled = true;
      if (id !== undefined) {
        this.cancelId(id);
      }
    };
    this.release = release;
    try {
      id = this.port.request('完成读库备份与本地文件操作', (): void => {
        if (this.release !== release) return;
        this.deadlinePassed = true;
        this.finish();
        this.onExpired?.();
      });
      // The injected port may report expiry during acquisition.
      if (id < 0) {
        id = undefined;
        this.finish();
        return undefined;
      }
      if (cancelled) {
        this.cancelId(id);
        return undefined;
      }
      return (): boolean => this.isCurrent(generation);
    } catch (error) {
      this.reportFailure(error as Error);
      this.finish();
      return undefined;
    }
  }

  finish(): void {
    const release = this.release;
    this.release = undefined;
    this.currentGeneration += 1;
    try {
      this.retryPendingCancels();
    } finally {
      release?.();
    }
  }

  foreground(): void {
    this.finish();
    this.deadlinePassed = false;
  }

  private isCurrent(generation: number): boolean {
    return this.currentGeneration === generation && this.release !== undefined && !this.deadlinePassed;
  }
}
