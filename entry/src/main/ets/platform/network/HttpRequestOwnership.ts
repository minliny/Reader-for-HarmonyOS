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
}

interface HttpDnsPin {
  adding: Promise<void>;
  removing?: Promise<void>;
}

/** Owns the actual native mutations separately from deadline-limited callers. */
export class HttpDnsPinOwnership {
  private readonly byHost = new Map<string, HttpDnsPin>();

  owns(host: string): boolean { return this.byHost.has(host); }

  add(host: string, dispatch: () => Promise<void>): Promise<void> {
    if (this.byHost.has(host)) return Promise.reject(new Error('HTTP DNS pin is still owned'));
    const adding = Promise.resolve().then(dispatch);
    this.byHost.set(host, { adding });
    return adding;
  }

  clear(host: string, dispatch: () => Promise<void>): Promise<void> {
    const pin = this.byHost.get(host);
    if (pin === undefined) return Promise.resolve();
    if (pin.removing !== undefined) return pin.removing;
    // An add that settles after its caller timed out may have installed a rule.
    // Dispatch removal only after that original add is no longer pending.
    const removing = pin.adding.then(dispatch, dispatch).then((): void => {
      if (this.byHost.get(host) === pin) this.byHost.delete(host);
    }, (error: Error): never => {
      pin.removing = undefined;
      throw error;
    });
    pin.removing = removing;
    return removing;
  }
}

export function waitForHttpDnsMutation(operation: Promise<void>, timeoutMs: number, failure: () => Error): Promise<void> {
  let timer: number | undefined;
  const expiry = new Promise<void>((_resolve, reject): void => {
    timer = setTimeout((): void => reject(failure()), timeoutMs);
  });
  return Promise.race([operation, expiry]).finally((): void => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export interface HttpDnsAdmission {
  readonly route: 'direct' | 'systemProxy' | 'systemSynthetic';
  readonly addresses: string[];
  readonly directAdmissionScope?: string;
}

export interface HttpDnsHop<Target, Result> {
  assertCurrent: () => void;
  admit: () => Promise<Target>;
  send: (target: Target) => Promise<Result>;
}

export interface HttpDnsCohortPort<Target> {
  recover: (host: string) => Promise<void>;
  install: (host: string, target: Target) => Promise<void>;
  release: (host: string) => Promise<void>;
}

interface HttpDnsCohortMember<Target, Result> {
  hop: HttpDnsHop<Target, Result>;
  resolve: (result: Result) => void;
  reject: (error: unknown) => void;
}

interface HttpDnsCohortLane<Target, Result> {
  tail: Promise<void>;
  collecting?: HttpDnsCohortMember<Target, Result>[];
}

const MAX_DNS_COHORT_HOPS = 8;
const DNS_CLEAN_PROOF_WINDOW_MS = 100;

function sameDirectPin(left: HttpDnsAdmission, right: HttpDnsAdmission): boolean {
  return (left.route === 'direct' || left.route === 'systemSynthetic') &&
    left.route === right.route && left.directAdmissionScope !== undefined &&
    left.directAdmissionScope === right.directAdmissionScope && left.addresses.length === right.addresses.length &&
    left.addresses.every((address: string, index: number): boolean => address === right.addresses[index]);
}

/** Only a sealed cohort may share a pin. Later work has to wait for a clean resolver again. */
export class HttpDnsHopQueue<Target extends HttpDnsAdmission, Result> {
  private readonly lanes = new Map<string, HttpDnsCohortLane<Target, Result>>();
  private readonly port: HttpDnsCohortPort<Target>;

  constructor(port: HttpDnsCohortPort<Target>) {
    this.port = port;
  }

  enqueue(host: string, hop: HttpDnsHop<Target, Result>): Promise<Result> {
    let lane = this.lanes.get(host);
    if (lane === undefined) {
      lane = { tail: Promise.resolve() };
      this.lanes.set(host, lane);
    }
    const owned = lane;
    let members = owned.collecting;
    if (members === undefined) {
      const cohort: HttpDnsCohortMember<Target, Result>[] = [];
      owned.collecting = cohort;
      members = cohort;
      Promise.resolve().then((): void => this.seal(host, owned, cohort));
    }
    const cohort = members;
    return new Promise<Result>((resolve, reject): void => {
      cohort.push({ hop, resolve, reject });
      if (cohort.length >= MAX_DNS_COHORT_HOPS) this.seal(host, owned, cohort);
    });
  }

  private seal(host: string, lane: HttpDnsCohortLane<Target, Result>,
    members: HttpDnsCohortMember<Target, Result>[]): void {
    if (lane.collecting !== members) return;
    lane.collecting = undefined;
    const tail = lane.tail.then((): Promise<void> => this.runCohort(host, members)).catch((error: unknown): void => {
      for (const member of members) member.reject(error);
    });
    lane.tail = tail;
    void tail.then((): void => {
      if (lane.tail === tail && lane.collecting === undefined) this.lanes.delete(host);
    });
  }

  private async runCohort(host: string, members: HttpDnsCohortMember<Target, Result>[]): Promise<void> {
    if (members.length === 1) {
      await this.runSolo(host, members[0]);
      return;
    }
    // Process-wide rules affect the SDK's ordinary DNS lookups. No trial may
    // begin until the preceding group received a real native removal ACK.
    await this.port.recover(host);
    const proofs = await this.readCleanProofs(members);
    const first = proofs.findIndex((proof: Target | null | undefined): boolean => proof !== undefined && proof !== null);
    if (first >= 0) {
      const target = proofs[first]!;
      const shared: HttpDnsCohortMember<Target, Result>[] = [];
      for (let index = 0; index < proofs.length; index += 1) {
        const proof = proofs[index];
        if (proof === undefined || proof === null) continue;
        if (index === first || sameDirectPin(target, proof)) {
          shared.push(members[index]);
          proofs[index] = null;
        }
      }
      await this.sendAdmitted(host, shared, target);
    }
    // Unmatched or late read-only trials cannot lend authority after a pin.
    // Complete each of those requests with an independent clean lookup.
    for (let index = 0; index < members.length; index += 1) {
      if (proofs[index] !== null) await this.runSolo(host, members[index]);
    }
  }

  private async readCleanProofs(members: HttpDnsCohortMember<Target, Result>[]): Promise<(Target | null | undefined)[]> {
    const proofs = new Array<Target | null | undefined>(members.length).fill(undefined);
    let open = true;
    let timer: number | undefined;
    const reads = members.map(async (member: HttpDnsCohortMember<Target, Result>, index: number): Promise<void> => {
      try {
        member.hop.assertCurrent();
        const proof = await member.hop.admit();
        member.hop.assertCurrent();
        if (open) proofs[index] = proof;
      } catch (error) {
        if (open) {
          proofs[index] = null;
          member.reject(error);
        }
      }
    });
    await Promise.race([Promise.all(reads), new Promise<void>((resolve): void => {
      // A slow DNS read must not hold faster, already admitted hops.
      timer = setTimeout(resolve, DNS_CLEAN_PROOF_WINDOW_MS);
    })]);
    open = false;
    if (timer !== undefined) clearTimeout(timer);
    return proofs;
  }

  private async runSolo(host: string, member: HttpDnsCohortMember<Target, Result>): Promise<void> {
    try {
      member.hop.assertCurrent();
      await this.port.recover(host);
      member.hop.assertCurrent();
      const target = await member.hop.admit();
      await this.sendAdmitted(host, [member], target);
    } catch (error) {
      member.reject(error);
    }
  }

  private async sendAdmitted(host: string, members: HttpDnsCohortMember<Target, Result>[], target: Target): Promise<void> {
    const live = members.filter((member: HttpDnsCohortMember<Target, Result>): boolean => {
      try { member.hop.assertCurrent(); return true; }
      catch (error) { member.reject(error); return false; }
    });
    if (live.length === 0) return;
    const needsPin = target.route !== 'systemProxy';
    if (!needsPin) {
      for (const member of live) {
        void (async (): Promise<void> => {
          try {
            member.hop.assertCurrent();
            member.resolve(await member.hop.send(target));
          } catch (error) {
            member.reject(error);
          }
        })();
      }
      return;
    }
    try {
      await this.port.install(host, target);
    } catch (error) {
      for (const member of live) member.reject(error);
      await this.port.release(host);
      return;
    }
    let references = live.length;
    await Promise.all(live.map(async (member: HttpDnsCohortMember<Target, Result>): Promise<void> => {
      let settle: () => void;
      try {
        member.hop.assertCurrent();
        const result = await member.hop.send(target);
        settle = (): void => member.resolve(result);
      } catch (error) {
        settle = (): void => member.reject(error);
      }
      references -= 1;
      try {
        if (references === 0) await this.port.release(host);
      } finally {
        settle();
      }
    }));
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

  constructor(options: HttpDnsLookupCoordinatorOptions = {}) {
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 6);
    this.cacheTtlMs = Math.max(0, options.cacheTtlMs ?? 30_000);
    this.negativeCacheTtlMs = Math.max(0, options.negativeCacheTtlMs ?? 30_000);
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? 256);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 250);
    this.now = options.now ?? ((): number => Date.now());
  }

  clearCache(): void {
    this.cache.clear();
    this.negativeCache.clear();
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
    const execution = this.executeWithRetry(key, lookup).finally((): void => {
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

  private async executeWithRetry(key: string, lookup: () => Promise<string[]>): Promise<string[]> {
    try {
      const addresses = await this.runBounded(lookup);
      this.writePositiveCache(key, addresses);
      return addresses;
    } catch (_) {
      if (this.retryDelayMs > 0) {
        await new Promise<void>((resolve): void => { setTimeout(resolve, this.retryDelayMs); });
      }
      try {
        const addresses = await this.runBounded(lookup);
        this.writePositiveCache(key, addresses);
        return addresses;
      } catch (error) {
        this.writeNegativeCache(key, error);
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
