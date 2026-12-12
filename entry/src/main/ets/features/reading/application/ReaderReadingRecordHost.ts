import type { ReadingRecordIntent } from './ReadingRecordGateway';

export interface ReaderReadingRecordDriver {
  createIntent(bookName: string, elapsedMillis: number, readAt: number): ReadingRecordIntent;
  handoff(intent: ReadingRecordIntent): Promise<void>;
  observeClockRetirement?(retire: () => void): () => void;
}

/** The component clock retains elapsed time until the driver confirms Core has recorded it. */
export class ReaderReadingRecordHost {
  activeSinceMs: number = 0;
  pendingMillis: number = 0;
  private timer: number = -1;
  private submittedMillis: number = 0;
  private disposeClock?: () => void;
  private readonly driver: ReaderReadingRecordDriver;
  private readonly title: () => string;
  private readonly log: (error: Error) => void;
  private readonly now: () => number;
  private readonly schedule: (callback: () => void, delay: number) => number;
  private readonly cancel: (timer: number) => void;

  constructor(driver: ReaderReadingRecordDriver, title: () => string, log: (error: Error) => void,
    now: () => number = (): number => Date.now(),
    schedule: (callback: () => void, delay: number) => number = (callback, delay): number => setTimeout(callback, delay),
    cancel: (timer: number) => void = (timer): void => clearTimeout(timer)) {
    this.driver = driver; this.title = title; this.log = log; this.now = now; this.schedule = schedule; this.cancel = cancel;
  }

  begin(isCurrent: () => boolean): void {
    if (!isCurrent()) return;
    if (this.activeSinceMs <= 0) this.activeSinceMs = this.now();
    this.disposeClock ??= this.driver.observeClockRetirement?.((): void => this.retire());
    this.clearTimer();
    this.timer = this.schedule((): void => {
      this.timer = -1;
      if (!isCurrent() || this.activeSinceMs <= 0) return;
      this.capture(true);
      void this.handoff().catch((error: Error): void => this.diagnose(error));
      this.begin(isCurrent);
    }, 30000);
  }

  capture(continueClock: boolean): void {
    if (this.activeSinceMs <= 0) return;
    const now = this.now();
    const elapsed = Math.max(0, now - this.activeSinceMs);
    this.activeSinceMs = continueClock ? now : 0;
    const accumulated = this.pendingMillis + elapsed;
    this.pendingMillis = Number.isSafeInteger(accumulated) ? accumulated : Number.MAX_SAFE_INTEGER;
  }

  clearTimer(): void {
    if (this.timer >= 0) { this.cancel(this.timer); this.timer = -1; }
  }

  retire(): void {
    this.disposeClock?.();
    this.disposeClock = undefined;
    this.clearTimer();
    this.capture(false);
    void this.handoff().catch((error: Error): void => this.diagnose(error));
  }

  async handoff(): Promise<void> {
    const elapsed = this.pendingMillis - this.submittedMillis;
    if (elapsed <= 0) return;
    const intent = this.driver.createIntent(this.title(), elapsed, this.now());
    this.submittedMillis += elapsed;
    try {
      await this.driver.handoff(intent);
      this.pendingMillis -= elapsed;
    } finally {
      this.submittedMillis -= elapsed;
    }
  }

  private diagnose(error: Error): void { try { this.log(error); } catch (_diagnosticError) { /* Diagnostic logger failure must not affect reading-record handoff. */ } }
}
