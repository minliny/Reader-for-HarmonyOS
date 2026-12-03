import { classifyStartupStorageFailure, type ReaderStartupStorageFailureReason } from './ReaderStartupStorageFailure';

export type ReaderStartupContentPhase = 'waiting' | 'loading' | 'recovery-loading' | 'recovery' | 'ready' | 'platform-unavailable' | 'retired';
export type ReaderStartupRecoveryReason =
  'admission-pending' | 'admission-failed' | 'main-load-failed' | 'main-load-pending' | 'recovery-load-failed' | 'recovery-load-pending' | 'exit-failed' |
  ReaderStartupStorageFailureReason;
export interface ReaderStartupContentState {
  phase: ReaderStartupContentPhase;
  reason: ReaderStartupRecoveryReason;
  loading: boolean;
  canRetry: boolean;
}
export interface ReaderStartupContentDriver {
  loadMain(done: (code: number) => void): void;
  loadRecovery(done: (code: number) => void): void;
  retryAdmission?: () => Promise<void>;
  ready(): void;
  unavailable(): void;
  exit(): Promise<void>;
  observerFailed?(error: Error): void;
}

/** One WindowStage's pre-Index admission. By default a retry observes the original
 * recovery barrier unless the driver provides an explicit idempotent retryAdmission(). */
export class ReaderStartupContentOwner {
  private static installed: ReaderStartupContentOwner | undefined = undefined;
  private admission: Promise<void>;
  private readonly driver: ReaderStartupContentDriver;
  private readonly deadlineMs: number;
  private timer: number = -1;
  private generation: number = 0;
  private retired: boolean = false;
  private exiting: boolean = false;
  private state: ReaderStartupContentState = { phase: 'waiting', reason: 'admission-pending', loading: true, canRetry: false };
  private observers: ((state: ReaderStartupContentState) => void)[] = [];

  constructor(admission: Promise<void>, driver: ReaderStartupContentDriver, deadlineMs: number = 15000) {
    this.admission = admission;
    this.driver = driver;
    this.deadlineMs = deadlineMs;
    // Observe a rejected barrier even if the WindowStage retires before start.
    void admission.catch((): void => {});
  }
  static current(): ReaderStartupContentOwner | undefined { return ReaderStartupContentOwner.installed; }
  snapshot(): ReaderStartupContentState {
    return { phase: this.state.phase, reason: this.state.reason, loading: this.state.loading, canRetry: this.state.canRetry };
  }
  subscribe(observer: (state: ReaderStartupContentState) => void): () => void {
    this.observers.push(observer); this.notify(observer);
    return (): void => { this.observers = this.observers.filter((current): boolean => current !== observer); };
  }
  start(): void {
    if (this.retired || ReaderStartupContentOwner.installed === this) return;
    ReaderStartupContentOwner.installed?.close();
    ReaderStartupContentOwner.installed = this;
    this.waitForAdmission();
  }
  retry(): void {
    if (this.retired || !this.state.canRetry || this.exiting) return;
    if (this.state.reason !== 'main-load-failed' &&
      this.state.reason !== 'main-load-pending' &&
      this.driver.retryAdmission !== undefined) {
      this.admission = this.driver.retryAdmission();
      void this.admission.catch((): void => {});
    }
    this.waitForAdmission();
  }
  async exit(): Promise<void> {
    if (this.retired || this.exiting || this.state.phase !== 'recovery') return;
    this.exiting = true;
    try { await this.driver.exit(); }
    catch (_) {
      if (!this.retired) this.publish('recovery', 'exit-failed', false, this.state.canRetry);
    } finally { this.exiting = false; }
  }
  close(): void {
    this.retired = true; this.generation += 1; this.clearTimer();
    this.publish('retired', this.state.reason, false, false);
    this.observers = [];
    if (ReaderStartupContentOwner.installed === this) ReaderStartupContentOwner.installed = undefined;
  }
  private waitForAdmission(): void {
    const generation = ++this.generation;
    this.clearTimer(); this.publish('waiting', 'admission-pending', true, false);
    this.timer = setTimeout((): void => {
      if (this.current(generation) && this.state.phase === 'waiting') this.showRecovery(generation, 'admission-pending', true);
    }, this.deadlineMs);
    void this.admission.then((): void => {
      if (!this.current(generation) || this.state.phase !== 'waiting') return;
      this.clearTimer(); this.publish('loading', 'admission-pending', true, false);
      this.armNativeDeadline(generation, 'loading', 'main-load-pending');
      try {
        this.driver.loadMain((code: number): void => {
          if (!this.current(generation) || this.state.phase !== 'loading') return;
          if (code !== 0) { this.showRecovery(generation, 'main-load-failed', true); return; }
          this.clearTimer(); this.publish('ready', 'admission-pending', false, false);
          try { this.driver.ready(); } catch (error) { this.reportObserverFailure(error as Error); }
        });
      } catch (_) { if (this.snapshot().phase === 'loading') this.showRecovery(generation, 'main-load-failed', true); }
    }, (error: unknown): void => {
      if (this.current(generation) && this.state.phase === 'waiting') {
        const storageFailure = classifyStartupStorageFailure(error);
        this.showRecovery(generation, storageFailure?.reason ?? 'admission-failed', storageFailure ? storageFailure.retryable : true);
      }
    });
  }
  private showRecovery(generation: number, reason: ReaderStartupRecoveryReason, retryable: boolean = true): void {
    if (!this.current(generation)) return;
    this.clearTimer(); this.publish('recovery-loading', reason, true, false);
    this.armNativeDeadline(generation, 'recovery-loading', 'recovery-load-pending');
    try {
      this.driver.loadRecovery((code: number): void => {
        if (!this.current(generation) || this.state.phase !== 'recovery-loading') return;
        if (code !== 0) { this.failRecovery(); return; }
        this.clearTimer(); this.publish('recovery', reason, false, retryable);
      });
    } catch (_) { if (this.state.phase === 'recovery-loading') this.failRecovery(); }
  }
  private armNativeDeadline(generation: number, phase: ReaderStartupContentPhase,
    reason: ReaderStartupRecoveryReason): void {
    this.timer = setTimeout((): void => {
      if (this.current(generation) && this.state.phase === phase) this.failRecovery(reason);
    }, this.deadlineMs);
  }
  private failRecovery(reason: ReaderStartupRecoveryReason = 'recovery-load-failed'): void {
    this.clearTimer(); this.publish('platform-unavailable', reason, false, false);
    // loadContent has no cancellation receipt. Never overlap a timed-out
    // request with another native load; end only this Ability attempt.
    try { this.driver.unavailable(); } catch (error) { this.reportObserverFailure(error as Error); }
    if (this.retired || this.exiting) return;
    this.exiting = true;
    const generation = this.generation;
    void Promise.resolve().then(async (): Promise<void> => {
      if (!this.current(generation)) return;
      await this.driver.exit();
    }).catch((error: Error): void => {
      this.reportObserverFailure(error);
    }).finally((): void => { this.exiting = false; });
  }
  private reportObserverFailure(error: Error): void {
    try { this.driver.observerFailed?.(error); } catch (_) { /* Diagnostic failure cannot alter startup settlement. */ }
  }
  private current(generation: number): boolean { return !this.retired && generation === this.generation; }
  private clearTimer(): void { if (this.timer >= 0) clearTimeout(this.timer); this.timer = -1; }
  private notify(observer: (state: ReaderStartupContentState) => void): void {
    try { observer(this.snapshot()); } catch (error) { this.reportObserverFailure(error as Error); }
  }
  private publish(phase: ReaderStartupContentPhase, reason: ReaderStartupRecoveryReason, loading: boolean, canRetry: boolean): void {
    this.state = { phase, reason, loading, canRetry };
    for (const observer of this.observers) this.notify(observer);
  }
}
