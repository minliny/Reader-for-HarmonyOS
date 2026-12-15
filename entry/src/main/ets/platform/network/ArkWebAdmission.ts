import { httpUrlHostname, isPrivateNetworkTarget } from './HttpTransportPolicy.ts';
export interface ArkWebQueuedJobOptions {
  readonly key?: unknown;
  readonly deadlineAt?: number;
  readonly onTimeout?: () => unknown;
}

interface PendingArkWebJob<T> {
  run: () => Promise<T>;
  resolve: (result: T) => void;
  reject: (error: unknown) => void;
  preempt?: () => void;
  key?: unknown;
  queueTimer?: ReturnType<typeof setTimeout>;
}

/** Interactive work cancels a background owner and takes over after its teardown. */
export class ArkWebJobQueue<T> {
  private readonly interactive: PendingArkWebJob<T>[] = [];
  private readonly background: PendingArkWebJob<T>[] = [];
  private running?: PendingArkWebJob<T>;

  submit(
    interactive: boolean,
    run: () => Promise<T>,
    preempt?: () => void,
    options?: ArkWebQueuedJobOptions,
  ): Promise<T> {
    return new Promise<T>((resolve, reject): void => {
      const queue = interactive ? this.interactive : this.background;
      const entry: PendingArkWebJob<T> = {
        run,
        resolve,
        reject,
        preempt: interactive ? undefined : preempt,
        key: options?.key,
      };
      if (options?.deadlineAt !== undefined && options.onTimeout !== undefined) {
        const onTimeout = options.onTimeout;
        const delayMs = Math.max(0, options.deadlineAt - Date.now());
        entry.queueTimer = setTimeout((): void => {
          if (this.removeQueuedEntry(entry)) {
            entry.reject(onTimeout());
          }
        }, delayMs);
      }
      queue.push(entry);
      if (interactive && this.running?.preempt !== undefined) {
        const cancel = this.running.preempt;
        this.running.preempt = undefined;
        cancel();
      }
      this.startNext();
    });
  }

  cancelQueued(key: unknown, error: unknown): boolean {
    if (key === undefined) return false;
    for (const queue of [this.interactive, this.background]) {
      const index = queue.findIndex((entry): boolean => entry.key === key);
      if (index >= 0) {
        const [entry] = queue.splice(index, 1);
        this.clearEntryTimer(entry);
        entry.reject(error);
        return true;
      }
    }
    return false;
  }

  private removeQueuedEntry(target: PendingArkWebJob<T>): boolean {
    for (const queue of [this.interactive, this.background]) {
      const index = queue.indexOf(target);
      if (index >= 0) {
        queue.splice(index, 1);
        this.clearEntryTimer(target);
        return true;
      }
    }
    return false;
  }

  private clearEntryTimer(entry: PendingArkWebJob<T>): void {
    if (entry.queueTimer !== undefined) {
      clearTimeout(entry.queueTimer);
      entry.queueTimer = undefined;
    }
  }

  private startNext(): void {
    if (this.running) return;
    const job = this.interactive.shift() ?? this.background.shift();
    if (job === undefined) return;
    this.clearEntryTimer(job);
    this.running = job;
    void Promise.resolve().then(job.run).then(job.resolve, job.reject).finally((): void => {
      this.running = undefined;
      this.startNext();
    });
  }
}

export type ArkWebProxyPhase = 'configuring' | 'ready' | 'removing' | 'retired' | 'failed';
export interface ArkWebProxyAttempt {
  readonly phase: 'configuring' | 'removing';
}

/** Tracks native acknowledgements by dispatch identity on a single process-wide proxy lease. */
export class ArkWebProxyAdmission {
  private state: ArkWebProxyPhase = 'configuring';
  readonly configuration: ArkWebProxyAttempt = { phase: 'configuring' };
  private pending: ArkWebProxyAttempt | undefined = this.configuration;

  get phase(): ArkWebProxyPhase { return this.state; }

  beginRestore(): ArkWebProxyAttempt | undefined {
    if (this.state !== 'ready' && this.state !== 'failed') return undefined;
    this.state = 'removing';
    const attempt: ArkWebProxyAttempt = { phase: 'removing' };
    this.pending = attempt;
    return attempt;
  }

  acknowledge(attempt: ArkWebProxyAttempt): boolean {
    if (this.pending !== attempt) return false;
    this.pending = undefined;
    this.state = attempt.phase === 'configuring' ? 'ready' : 'retired';
    return true;
  }

  fail(attempt: ArkWebProxyAttempt): boolean {
    if (this.pending !== attempt) return false;
    this.pending = undefined;
    this.state = 'failed';
    return true;
  }

  retireWithoutRestore(): void {
    if (this.state === 'ready') this.state = 'retired';
  }
}

export type ArkWebUrlDisposition = 'allow' | 'denyPage' | 'denyResource';

export function arkWebMatchesLoadedHtml(value: string, html: string): boolean {
  const delimiter = value.indexOf(',');
  if (delimiter < 0 || value.length - delimiter - 1 > html.length * 12) return false;
  const mime = value.slice(0, delimiter).toLowerCase();
  if (mime !== 'data:text/html' && mime !== 'data:text/html;charset=utf-8') return false;
  const payload = value.slice(delimiter + 1);
  if (payload === html) return true;
  try { return decodeURIComponent(payload) === html; }
  catch (_) { return false; }
}

export function arkWebUrlDisposition(value: string, admittedHost: string | undefined,
  mainFrame: boolean, bootstrapping: boolean = false): ArkWebUrlDisposition {
  const normalized = value.trim().toLowerCase();
  if ((bootstrapping && normalized === 'about:blank') ||
    (!mainFrame && (normalized.startsWith('data:') || normalized.startsWith('blob:')))) return 'allow';
  const host = httpUrlHostname(value);
  return host === undefined || isPrivateNetworkTarget(host) || admittedHost === undefined || host !== admittedHost ?
    (mainFrame ? 'denyPage' : 'denyResource') : 'allow';
}

export function arkWebEvaluationReady(value: unknown): boolean {
  return value !== null;
}
