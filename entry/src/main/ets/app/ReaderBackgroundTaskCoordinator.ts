/**
 * Coordinates single-flight background runtime tasks and active-set draining
 * without retaining settled promises.
 */
export class ReaderBackgroundTaskCoordinator {
  private readonly activeTasks: Set<Promise<void>> = new Set<Promise<void>>();
  private readonly singleFlight: Map<string, Promise<void>> = new Map<string, Promise<void>>();

  track(task: Promise<void>): void {
    const tracked: Promise<void> = task.finally((): void => {
      this.activeTasks.delete(tracked);
    });
    this.activeTasks.add(tracked);
  }

  runSingleFlight(key: string, work: () => Promise<void>, onError?: (error: Error) => void): boolean {
    if (this.singleFlight.has(key)) {
      return false;
    }
    const task: Promise<void> = work()
      .catch((error: Error): void => {
        onError?.(error);
      })
      .finally((): void => {
        if (this.singleFlight.get(key) === task) {
          this.singleFlight.delete(key);
        }
      });
    this.singleFlight.set(key, task);
    this.track(task);
    return true;
  }

  activeCount(): number {
    return this.activeTasks.size;
  }

  isRunning(key: string): boolean {
    return this.singleFlight.has(key);
  }

  async drain(): Promise<PromiseSettledResult<void>[]> {
    const results = await Promise.allSettled(Array.from(this.activeTasks));
    this.activeTasks.clear();
    this.singleFlight.clear();
    return results;
  }
}
