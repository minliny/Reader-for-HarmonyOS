interface PendingCookieCommit {
  completion: Promise<void>;
  bestEffort: Promise<void>;
}

/** Holds one pending dirty batch while a secure-store commit is in flight. */
export class CookiePersistenceQueue {
  private tail: Promise<void> = Promise.resolve();
  private pending: PendingCookieCommit | undefined;
  private readonly persist: () => Promise<void>;
  private readonly onError: () => void;

  constructor(persist: () => Promise<void>, onError: () => void) {
    this.persist = persist;
    this.onError = onError;
  }

  schedule(required: boolean = false): Promise<void> {
    if (this.pending === undefined) {
      this.pending = this.enqueue(this.persist);
    }
    return required ? this.pending.completion : this.pending.bestEffort;
  }

  /** Interactive credentials must not coalesce into a regular HTTP snapshot. */
  commit(action: () => Promise<void>): Promise<void> {
    this.pending = undefined;
    return this.enqueue(action).completion;
  }

  private enqueue(action: () => Promise<void>): PendingCookieCommit {
    let completion: Promise<void>;
    completion = this.tail.then((): Promise<void> => {
      // An intervening interactive commit may already have split the next batch.
      if (this.pending?.completion === completion) this.pending = undefined;
      return action();
    });
    const bestEffort = completion.catch((): void => {
      try { this.onError(); } catch (_) { /* Keep the queue usable when diagnostics fail. */ }
    });
    this.tail = bestEffort;
    return { completion, bestEffort };
  }

  drain(): Promise<void> {
    return this.tail;
  }
}
