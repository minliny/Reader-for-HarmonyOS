export interface ReaderOverlayChromeMeta {
  readonly owner?: string;
  readonly routeGeneration?: number;
  readonly mountId?: string;
  readonly accepts?: () => boolean;
}

export interface ReaderOverlayChromeEntry<T> {
  readonly token: string;
  readonly style: T;
  readonly leaseId: number;
  readonly owner: string;
  readonly routeGeneration?: number;
  readonly mountId: string;
  readonly accepts?: () => boolean;
}

/**
 * Tracks active app-level overlay chrome leases in LIFO order so nested
 * padded-route modals restore the prior overlay claim rather than clearing it.
 */
export class ReaderOverlayChromeStack<T> {
  private entries: ReaderOverlayChromeEntry<T>[] = [];
  private nextLeaseId: number = 1;

  upsert(token: string, style: T): T {
    return this.upsertLease(token, style, this.nextLeaseId++).style;
  }

  upsertLease(token: string, style: T, leaseId?: number, meta?: ReaderOverlayChromeMeta): ReaderOverlayChromeEntry<T> {
    const resolvedLeaseId = leaseId ?? this.nextLeaseId++;
    const index = this.entries.findIndex((entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token);
    if (index >= 0) {
      this.entries.splice(index, 1);
    }
    const entry: ReaderOverlayChromeEntry<T> = {
      token,
      style,
      leaseId: resolvedLeaseId,
      owner: meta?.owner ?? '',
      routeGeneration: meta?.routeGeneration,
      mountId: meta?.mountId ?? '',
      accepts: meta?.accepts,
    };
    this.entries.push(entry);
    return entry;
  }

  updateLeaseStyle(token: string, expectedLeaseId: number, style: T): boolean {
    const index = this.entries.findIndex((entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token);
    if (index < 0 || this.entries[index].leaseId !== expectedLeaseId) {
      return false;
    }
    const current = this.entries[index];
    this.entries[index] = {
      token: current.token,
      style,
      leaseId: current.leaseId,
      owner: current.owner,
      routeGeneration: current.routeGeneration,
      mountId: current.mountId,
      accepts: current.accepts,
    };
    return index === this.entries.length - 1;
  }

  remove(token: string): { changed: boolean; active: T | undefined } {
    return this.removeLease(token);
  }

  removeLease(token: string, expectedLeaseId?: number): { changed: boolean; active: T | undefined } {
    const index = this.entries.findIndex((entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token);
    if (index < 0) {
      return { changed: false, active: this.active() };
    }
    if (expectedLeaseId !== undefined && this.entries[index].leaseId !== expectedLeaseId) {
      return { changed: false, active: this.active() };
    }
    const wasTop = index === this.entries.length - 1;
    this.entries.splice(index, 1);
    return { changed: wasTop, active: this.active() };
  }

  removeWhere(predicate: (entry: ReaderOverlayChromeEntry<T>) => boolean): { changed: boolean; active: T | undefined } {
    const previousTop = this.activeEntry();
    const kept = this.entries.filter((entry: ReaderOverlayChromeEntry<T>): boolean => !predicate(entry));
    if (kept.length === this.entries.length) {
      return { changed: false, active: this.active() };
    }
    this.entries = kept;
    const nextTop = this.activeEntry();
    const changed = previousTop?.leaseId !== nextTop?.leaseId;
    return { changed, active: nextTop?.style };
  }

  activeEntry(): ReaderOverlayChromeEntry<T> | undefined {
    return this.entries.length === 0 ? undefined : this.entries[this.entries.length - 1];
  }

  entriesSnapshot(): readonly ReaderOverlayChromeEntry<T>[] {
    return this.entries.slice();
  }

  findEntry(token: string, leaseId: number): ReaderOverlayChromeEntry<T> | undefined {
    return this.entries.find(
      (entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token && entry.leaseId === leaseId,
    );
  }

  has(token: string): boolean {
    return this.entries.some((entry: ReaderOverlayChromeEntry<T>): boolean => entry.token === token);
  }

  size(): number {
    return this.entries.length;
  }

  active(): T | undefined {
    return this.entries.length === 0 ? undefined : this.entries[this.entries.length - 1].style;
  }

  clear(): void {
    this.entries = [];
  }
}
