import { ReaderForegroundWork, ReaderSuspendDelay, type ReaderSuspendDelayPort } from './ReaderForegroundWork';

export type ReaderAutoBackupTrigger = 'foreground' | 'background';
export type ReaderAutoBackupResult = 'skipped' | 'unchanged' | 'exported' | 'failed';
export type ReaderAutoBackupRun = (trigger: ReaderAutoBackupTrigger, current: () => boolean,
  retryAttemptAt: number | undefined, recordAttempt: (at: number) => void) => Promise<ReaderAutoBackupResult>;

interface BackupAttempt {
  trigger: ReaderAutoBackupTrigger;
  recordedAt?: number;
  interrupted: boolean;
}

/** The same attempt owns its upload across Ability transitions. */
export class ReaderAutoBackupLifecycle {
  private readonly work: ReaderForegroundWork;
  private readonly delay: ReaderSuspendDelay;
  private readonly run?: ReaderAutoBackupRun;
  private readonly current: () => boolean;
  private readonly report: (error: Error) => void;
  private readonly unsubscribe: () => void;
  private active?: BackupAttempt;
  private retry?: BackupAttempt;
  private task?: Promise<void>;
  private closed = false;
  private draining = false;
  private pendingBackground = false;
  private observedForeground: boolean;

  constructor(work: ReaderForegroundWork, port: ReaderSuspendDelayPort, report: (error: Error) => void,
    current: () => boolean, run?: ReaderAutoBackupRun) {
    this.work = work;
    this.current = current;
    this.run = run;
    this.report = report;
    this.delay = new ReaderSuspendDelay(port, report, (): void => {
      if (this.active !== undefined) this.active.interrupted = true;
    });
    this.observedForeground = work.isForeground();
    this.unsubscribe = work.observe((): void => {
      const foreground = work.isForeground();
      if (this.observedForeground !== foreground) this.onVisibilityChanged(foreground);
      else this.updateDelay();
    });
  }

  setForeground(foreground: boolean): void {
    if (this.closed || (!this.draining && !this.current())) return;
    if (this.work.isForeground() === foreground) this.onVisibilityChanged(foreground);
    else this.work.setForeground(foreground);
  }

  private onVisibilityChanged(foreground: boolean): void {
    if (this.closed || (!this.draining && !this.current())) return;
    if (!foreground && this.observedForeground && this.active?.trigger === 'foreground') this.pendingBackground = true;
    this.observedForeground = foreground;
    if (foreground) this.delay.foreground();
    if (!this.draining && this.active === undefined && (foreground || this.retry?.interrupted !== true))
      this.start(this.retry?.trigger ?? (foreground ? 'foreground' : 'background'));
    this.updateDelay();
  }

  beginDrain(): void {
    if (this.closed || this.draining) return;
    this.draining = true;
    this.pendingBackground = false;
    this.retry = undefined;
    if (this.active !== undefined) this.active.interrupted = true;
    this.updateDelay();
  }

  async waitForIdle(): Promise<void> {
    while (this.task !== undefined) await this.task;
  }

  close(): void {
    this.closed = true;
    this.draining = false;
    this.pendingBackground = false;
    this.retry = undefined;
    this.unsubscribe();
    this.delay.finish();
  }

  private updateDelay(): void {
    const keepForDrain = this.draining;
    if (this.closed || (!keepForDrain && !this.current()) || this.work.isForeground() ||
      (!keepForDrain && this.active === undefined && !this.work.hasLocalWork())) {
      this.delay.finish();
      return;
    }
    if (this.delay.acquire() === undefined && this.active !== undefined) {
      this.active.interrupted = true;
    }
  }

  private start(trigger: ReaderAutoBackupTrigger): void {
    const run = this.run;
    if (run === undefined || this.closed || this.draining || !this.current()) return;
    const previous = this.retry;
    this.retry = undefined;
    const attempt: BackupAttempt = { trigger, interrupted: false, recordedAt: previous?.recordedAt };
    this.active = attempt;
    this.updateDelay();
    const current = (): boolean => !this.closed && !this.draining && this.current() && !attempt.interrupted;
    let skipped = false;
    const task = Promise.resolve().then((): Promise<ReaderAutoBackupResult> => {
      if (!current()) return Promise.resolve('skipped');
      return run(trigger, current, previous?.recordedAt, (at: number): void => { attempt.recordedAt = at; });
    }).then((result: ReaderAutoBackupResult): void => {
      skipped = result === 'skipped';
      if (!this.closed && result !== 'exported' && result !== 'unchanged' && attempt.interrupted) this.retry = attempt;
    }, (error: Error): void => {
      if (!this.closed && (attempt.interrupted || attempt.recordedAt !== undefined)) this.retry = attempt;
      this.report(error);
    }).finally((): void => {
      this.active = undefined;
      this.task = undefined;
      if (this.retry !== undefined) {
        if (!this.draining && this.retry.interrupted && this.work.isForeground()) this.start(this.retry.trigger);
      } else if (this.pendingBackground) {
        this.pendingBackground = false;
        if (!this.draining && trigger === 'foreground' && skipped) this.start('background');
      }
      this.updateDelay();
    });
    this.task = task;
  }
}
