export interface ReaderOverlayChromeEntry<T> {
  readonly token: string;
  readonly style: T;
}

/**
 * Tracks active app-level overlay chrome claims in LIFO order so nested
 * padded-route modals restore the prior overlay claim rather than clearing it.
 */
export class ReaderOverlayChromeStack<T> {
  private entries: ReaderOverlayChromeEntry<T>[] = [];

  upsert(token: string, style: T): T {
    const index = this.entries.findIndex((entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token);
    if (index >= 0) {
      this.entries.splice(index, 1);
    }
    this.entries.push({ token, style });
    return style;
  }

  remove(token: string): { changed: boolean; active: T | undefined } {
    const index = this.entries.findIndex((entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token);
    if (index < 0) {
      return { changed: false, active: this.active() };
    }
    const wasTop = index === this.entries.length - 1;
    this.entries.splice(index, 1);
    return { changed: wasTop, active: this.active() };
  }

  active(): T | undefined {
    return this.entries.length === 0 ? undefined : this.entries[this.entries.length - 1].style;
  }

  clear(): void {
    this.entries = [];
  }
}
