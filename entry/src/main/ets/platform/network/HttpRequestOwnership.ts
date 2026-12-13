export class HttpActiveRequests<T> {
  private readonly byId = new Map<number, Set<T>>();

  track(id: number, operation: T): void {
    let active = this.byId.get(id);
    if (active === undefined) {
      active = new Set<T>();
      this.byId.set(id, active);
    }
    active.add(operation);
  }

  release(id: number, operation: T): void {
    const active = this.byId.get(id);
    if (active === undefined) return;
    active.delete(operation);
    if (active.size === 0) this.byId.delete(id);
  }

  forEach(id: number, visit: (operation: T) => void): void {
    this.byId.get(id)?.forEach(visit);
  }

  drainAll(visit: (operation: T) => void): void {
    const groups = Array.from(this.byId.values());
    this.byId.clear();
    for (const operations of groups) {
      for (const operation of operations) {
        visit(operation);
      }
    }
  }
}

export interface HttpDnsLookupCoordinatorOptions {
  readonly maxConcurrent?: number;
  readonly cacheTtlMs?: number;
  readonly negativeCacheTtlMs?: number;
  readonly maxCacheEntries?: number;
  readonly retryDelayMs?: number;
  readonly now?: () => number;
}

interface HttpDnsCacheEntry {
  readonly addresses: string[];
  readonly expiresAt: number;
}

interface HttpDnsNegativeCacheEntry {
  readonly error: unknown;
  readonly expiresAt: number;
}

/**
 * Serializes and bounds concurrent DNS lookups per network/host key with
 * single-flight coalescing, short-TTL positive/negative caching, and one transient retry.
 */
export class HttpDnsLookupCoordinator {
  private readonly maxConcurrent: number;
  private readonly cacheTtlMs: number;
  private readonly negativeCacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly retryDelayMs: number;
  private readonly now: () => number;
  private readonly inFlight = new Map<string, Promise<string[]>>();
  private readonly cache = new Map<string, HttpDnsCacheEntry>();
  private readonly negativeCache = new Map<string, HttpDnsNegativeCacheEntry>();
  private readonly waiters: (() => void)[] = [];
  private activeCount: number = 0;
  private generation: number = 0;

  constructor(options: HttpDnsLookupCoordinatorOptions = {}) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 6);
    this.cacheTtlMs = Math.max(0, options.cacheTtlMs ?? 30_000);
    this.negativeCacheTtlMs = Math.max(0, options.negativeCacheTtlMs ?? 30_000);
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? 256);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 250);
    this.now = options.now ?? ((): number => Date.now());
  }

  clearCache(): void {
    this.generation += 1;
    this.cache.clear();
    this.negativeCache.clear();
    this.inFlight.clear();
  }

  resolve(key: string, lookup: () => Promise<string[]>, onAsyncResolution?: () => void): Promise<string[]> {
    const cached = this.readPositiveCache(key);
    if (cached !== undefined) return Promise.resolve(cached);

    const cachedFailure = this.readNegativeCache(key);
    if (cachedFailure !== undefined) return Promise.reject(cachedFailure);

    const existing = this.inFlight.get(key);
    if (existing !== undefined) {
      onAsyncResolution?.();
      return existing.then((addresses: string[]): string[] => [...addresses]);
    }

    onAsyncResolution?.();
    const generation = this.generation;
    const execution = this.executeWithRetry(key, generation, lookup).finally((): void => {
      if (this.inFlight.get(key) === execution) {
        this.inFlight.delete(key);
      }
    });
    this.inFlight.set(key, execution);
    return execution.then((addresses: string[]): string[] => [...addresses]);
  }

  private readPositiveCache(key: string): string[] | undefined {
    if (this.cacheTtlMs <= 0) return undefined;
    const entry = this.cache.get(key);
    if (entry === undefined) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.cache.delete(key);
      return undefined;
    }
    return [...entry.addresses];
  }

  private writePositiveCache(key: string, addresses: string[]): void {
    this.negativeCache.delete(key);
    if (this.cacheTtlMs <= 0 || addresses.length === 0) return;
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      addresses: [...addresses],
      expiresAt: this.now() + this.cacheTtlMs,
    });
  }

  private readNegativeCache(key: string): unknown {
    if (this.negativeCacheTtlMs <= 0) return undefined;
    const entry = this.negativeCache.get(key);
    if (entry === undefined) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.negativeCache.delete(key);
      return undefined;
    }
    return entry.error;
  }

  private writeNegativeCache(key: string, error: unknown): void {
    if (this.negativeCacheTtlMs <= 0) return;
    if (this.negativeCache.has(key)) {
      this.negativeCache.delete(key);
    } else if (this.negativeCache.size >= this.maxCacheEntries) {
      const oldestKey = this.negativeCache.keys().next().value;
      if (oldestKey !== undefined) this.negativeCache.delete(oldestKey);
    }
    this.negativeCache.set(key, {
      error,
      expiresAt: this.now() + this.negativeCacheTtlMs,
    });
  }

  private async executeWithRetry(key: string, generation: number, lookup: () => Promise<string[]>): Promise<string[]> {
    try {
      const addresses = await this.runBounded(lookup);
      if (this.generation === generation) this.writePositiveCache(key, addresses);
      return addresses;
    } catch (firstError) {
      if (this.generation !== generation) throw firstError;
      if (this.retryDelayMs > 0) {
        await new Promise<void>((resolve): void => { setTimeout(resolve, this.retryDelayMs); });
      }
      if (this.generation !== generation) throw firstError;
      try {
        const addresses = await this.runBounded(lookup);
        if (this.generation === generation) this.writePositiveCache(key, addresses);
        return addresses;
      } catch (error) {
        if (this.generation === generation) this.writeNegativeCache(key, error);
        throw error;
      }
    }
  }

  private async runBounded(lookup: () => Promise<string[]>): Promise<string[]> {
    while (this.activeCount >= this.maxConcurrent) {
      await new Promise<void>((resolve): void => { this.waiters.push(resolve); });
    }
    this.activeCount += 1;
    try {
      return await lookup();
    } finally {
      this.activeCount -= 1;
      const next = this.waiters.shift();
      if (next !== undefined) next();
    }
  }
}
