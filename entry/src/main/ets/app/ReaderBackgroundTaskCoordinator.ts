import type { ReaderBackgroundTaskScheduler } from '../common/ReaderRuntimeOwnerPort';

/** Tracks finite runtime tasks without retaining settled activity. */
export class ReaderBackgroundTaskCoordinator implements ReaderBackgroundTaskScheduler {
  private readonly activeTasks: Set<Promise<void>> = new Set<Promise<void>>();
  private readonly singleFlight: Map<string, Promise<void>> = new Map<string, Promise<void>>();

  track(task: Promise<void>): void {
    const tracked: Promise<void> = task.finally((): void => { this.activeTasks.delete(tracked); });
    this.activeTasks.add(tracked);
  }
  runSingleFlight(key: string, work: () => Promise<void>, onError?: (error: Error) => void): boolean {
    if (this.singleFlight.has(key)) return false;
    let release: () => void = (): void => {};
    const task: Promise<void> = new Promise<void>((resolve: () => void): void => { release = resolve; });
    this.singleFlight.set(key, task);
    this.track(task);
    let workPromise: Promise<void>;
    try {
      workPromise = Promise.resolve(work());
    } catch (error) {
      workPromise = Promise.reject(error);
    }
    void workPromise
      .catch((error: Error): void => { onError?.(error); })
      .finally((): void => {
        if (this.singleFlight.get(key) === task) this.singleFlight.delete(key);
        release();
      });
    return true;
  }

  activeCount(): number { return this.activeTasks.size; }
  isRunning(key: string): boolean { return this.singleFlight.has(key); }

  async drain(): Promise<PromiseSettledResult<void>[]> {
    const results: PromiseSettledResult<void>[] = [];
    while (this.activeTasks.size > 0) {
      results.push(...await Promise.allSettled(Array.from(this.activeTasks)));
    }
    this.singleFlight.clear();
    return results;
  }
}
