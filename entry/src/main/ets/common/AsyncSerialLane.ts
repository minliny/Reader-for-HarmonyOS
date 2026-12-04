/** Serializes asynchronous operations onto a FIFO tail without stalling on prior rejections. */
export class AsyncSerialLane {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.tail.then(operation, operation);
    this.tail = next.then((): void => undefined, (): void => undefined);
    return next;
  }
}
