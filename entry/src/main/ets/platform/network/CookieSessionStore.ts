import { hilog } from '@kit.PerformanceAnalysisKit';
import url from '@ohos.url';
import util from '@ohos.util';
import type { JsonObject } from '@reader/core-harmony';
import {
  interactiveCookieDomainScopes,
  isCookieVisibleToScript,
  isExactCookieDomainScope,
  isInteractiveCookieDomainScope,
  normalizeCookieHost,
} from './CookieSecurityPolicy';
import {
  migrateLegacyAssetStoreCookies,
  type CookieMigrationMarkerStore,
  type LegacyStoredCookie,
} from './CookieLegacyAssetMigration';
import { errorMessageOf } from '../../common/ErrorMessage';
import {
  READER_PUBLIC_FIXTURE_IDS,
  type ReaderPublicFixtureId,
  type ReaderPublicFixtureScope,
} from '../../common/diagnostics/ReaderPublicFixtureScope';

const LOG_DOMAIN = 0x5244;
const LOG_TAG = 'Reader';
const MAX_SESSION_ID_LENGTH = 2048;
const MAX_PERSISTED_COOKIES = 4096;
// Session cookies never enter SQLite, so in-memory quotas protect the jar
// from repeated unique Set-Cookie/cookie.set calls.
const MAX_COOKIE_NAME_LENGTH = 256;
const MAX_COOKIE_VALUE_LENGTH = 4096;
const MAX_COOKIE_PATH_LENGTH = 4096;
const MAX_SESSION_COOKIES = 256;
const MAX_SESSION_COOKIE_BYTES = 64 * 1024;
const MAX_TOTAL_COOKIES = MAX_PERSISTED_COOKIES;
const MAX_TOTAL_COOKIE_BYTES = 1024 * 1024;

type SameSiteValue = 'Strict' | 'Lax' | 'None' | null;
type StoredCookie = LegacyStoredCookie;

interface PendingAuxDeleteEntry {
  scope: string;
  domain: string;
  path: string;
  name: string;
  seq: number;
}

interface PendingAuxUpsertEntry {
  cookie: StoredCookie;
  seq: number;
}

type PendingResponseAuxOp =
  | { kind: 'delete'; item: { scope: string; domain: string; path: string; name: string } }
  | { kind: 'upsert'; cookie: StoredCookie };

export interface CookieAuxBackend {
  request(method: string, params: JsonObject, options?: { timeoutMs?: number }): Promise<{ data: JsonObject }>;
  hasMigrationMarker?: () => Promise<boolean>;
  writeMigrationMarker?: () => Promise<void>;
}

export type ArkWebCookieSeed = {
  name: string;
  domain: string;
  path: string;
  url: string;
  header: string;
};

export type ArkWebObservedCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expiresAt?: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  hostOnly: boolean;
};

/**
 * Host-owned cookie/session boundary shared by HTTP and the ArkWeb executor.
 * Core supplies only an opaque session id; ArkUI never sees or persists
 * credential plaintext.
 *
 * Session cookies (without Expires/Max-Age) stay in memory. Persistent
 * cookies are stored encrypted in Core `device_aux.db` via `aux.cookie.*`
 * using a single AssetStore-backed AES-256-GCM master key, with one-time
 * lossless migration from legacy chunked AssetStore jars.
 */
export class CookieSessionStore {
  static readonly instance: CookieSessionStore = new CookieSessionStore();
  private static assetScope: ReaderPublicFixtureId | null | undefined;

  private readonly cookies: StoredCookie[] = [];
  private readonly cookiesBySession: Map<string, StoredCookie[]> = new Map();
  private totalCookieBytes: number = 0;
  private auxBackend: CookieAuxBackend | undefined = undefined;
  private auxMigrationPromise: Promise<void> | null = null;
  private auxMigrationBackend: CookieAuxBackend | undefined = undefined;
  private auxWriteQueue: Promise<void> = Promise.resolve();
  private readonly pendingAuxDeletes = new Map<string, PendingAuxDeleteEntry>();
  private readonly pendingAuxUpserts = new Map<string, PendingAuxUpsertEntry>();
  private nextAuxOpSeq: number = 0;
  private creationSequence: number = Date.now();
  private readonly sessionGenerations: Map<string, number> = new Map();

  static configurePublicFixture(fixture?: ReaderPublicFixtureScope): void {
    if (fixture !== undefined && (fixture.kind !== 'fixture' ||
      !READER_PUBLIC_FIXTURE_IDS.includes(fixture.id))) {
      throw new Error('Invalid cookie public fixture');
    }
    const scope = fixture?.id ?? null;
    if (CookieSessionStore.assetScope !== undefined && CookieSessionStore.assetScope !== scope) {
      throw new Error('Cookies cannot change data scope in a live process');
    }
    CookieSessionStore.assetScope = scope;
  }

  attachAuxBackend(backend: CookieAuxBackend): void {
    this.auxBackend = backend;
    this.auxMigrationPromise = null;
    this.auxMigrationBackend = undefined;
  }

  detachAuxBackend(backend?: CookieAuxBackend): void {
    if (backend !== undefined && this.auxBackend !== backend) {
      return;
    }
    this.auxBackend = undefined;
    this.auxMigrationPromise = null;
    this.auxMigrationBackend = undefined;
  }

  async ensureAuxReady(): Promise<void> {
    const backend = this.auxBackend;
    if (backend === undefined) {
      return;
    }
    if (this.auxMigrationPromise !== null && this.auxMigrationBackend === backend) {
      return this.auxMigrationPromise;
    }
    if (CookieSessionStore.assetScope === undefined) {
      CookieSessionStore.assetScope = null;
    }
    const scope = CookieSessionStore.assetScope;
    const markers: CookieMigrationMarkerStore = {
      hasMarker: backend.hasMigrationMarker,
      writeMarker: backend.writeMigrationMarker,
    };
    const migrationTask = this.enqueueAuxWrite(async (): Promise<void> => {
      await migrateLegacyAssetStoreCookies(
        scope,
        markers,
        (candidate: unknown): candidate is StoredCookie => this.isStoredCookie(candidate),
        async (cookies: JsonObject[], nowMs: number): Promise<void> => {
          if (cookies.length === 0) {
            return;
          }
          await backend.request('aux.cookie.upsertBatch', { cookies, nowMs });
        },
      );
      // Flush any persistent cookies created in memory prior to backend attach.
      // Only remove each cookie from memory AFTER its aux.cookie.upsertBatch slice commits.
      const preAttachCookies: StoredCookie[] = [];
      const now = Date.now();
      for (let index = this.cookies.length - 1; index >= 0; index -= 1) {
        const item = this.cookies[index];
        if (item.expiresAtMs !== null && item.expiresAtMs > now) {
          preAttachCookies.push(item);
        } else if (item.expiresAtMs !== null) {
          this.removeCookieAt(index);
        }
      }
      for (let start = 0; start < preAttachCookies.length; start += MAX_PERSISTED_COOKIES) {
        const sliceCookies = preAttachCookies.slice(start, Math.min(preAttachCookies.length, start + MAX_PERSISTED_COOKIES));
        const sliceInputs = sliceCookies.map((item: StoredCookie): JsonObject => this.toAuxCookieInput(item));
        await backend.request('aux.cookie.upsertBatch', { cookies: sliceInputs, nowMs: now });
        for (const committed of sliceCookies) {
          this.removeMemoryCookieObject(committed);
        }
      }
    }).catch((error: Error): void => {
      if (this.auxMigrationPromise === migrationTask) {
        this.auxMigrationPromise = null;
        this.auxMigrationBackend = undefined;
      }
      throw error;
    });
    this.auxMigrationBackend = backend;
    this.auxMigrationPromise = migrationTask;
    return migrationTask;
  }

  async flush(): Promise<void> {
    const backend = this.auxBackend;
    if (backend !== undefined && (this.pendingAuxDeletes.size > 0 || this.pendingAuxUpserts.size > 0)) {
      await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, Date.now()));
    } else {
      await this.auxWriteQueue.catch((): void => {
        // Flush waits for queued writes to settle; individual callers handle their own errors.
      });
    }
  }

  sessionGeneration(sessionId: string): number {
    return this.sessionGenerations.get(this.requireSessionId(sessionId)) ?? 0;
  }

  async cookieHeader(sessionId: string, requestUrl: string): Promise<string> {
    const normalizedSessionId = this.requireSessionId(sessionId);
    const parsed = this.parseHttpUrl(requestUrl);
    const now = Date.now();
    await this.ensureAuxReady();
    this.removeExpiredInMemory(now);

    const matchedMap = new Map<string, StoredCookie>();
    const backend = this.auxBackend;
    if (backend !== undefined) {
      await this.tryFlushPendingAuxOps(backend, now);
      const requestPath = parsed.pathname.length === 0 ? '/' : parsed.pathname;
      const result = await backend.request('aux.cookie.query', {
        scope: normalizedSessionId,
        domain: parsed.hostname.toLowerCase(),
        includeParentDomains: true,
        path: requestPath,
        nowMs: now,
      });
      for (const cookie of this.decodeAuxCookies(result.data['cookies'])) {
        const fullKey = this.fullCookieKey(cookie.sessionId, cookie.domain, cookie.path, cookie.name);
        if (!this.pendingAuxDeletes.has(fullKey) && this.cookieMatchesUrl(cookie, parsed, now)) {
          matchedMap.set(this.cookieIdentityKey(cookie), cookie);
        }
      }
      this.overlayPendingAuxUpserts(normalizedSessionId, matchedMap, (cookie: StoredCookie): boolean =>
        this.cookieMatchesUrl(cookie, parsed, now));
    }
    for (const cookie of (this.cookiesBySession.get(normalizedSessionId) ?? [])) {
      if (this.cookieMatchesUrl(cookie, parsed, now)) {
        matchedMap.set(this.cookieIdentityKey(cookie), cookie);
      }
    }
    const matched = Array.from(matchedMap.values());
    matched.sort((left: StoredCookie, right: StoredCookie): number => {
      const pathDifference = right.path.length - left.path.length;
      return pathDifference !== 0 ? pathDifference : left.createdAt - right.createdAt;
    });
    return matched.map((cookie: StoredCookie): string => `${cookie.name}=${cookie.value}`).join('; ');
  }

  async storeResponseCookies(
    sessionId: string,
    requestUrl: string,
    setCookieHeaders: string[],
    expectedGeneration?: number,
  ): Promise<JsonObject[]> {
    const normalizedSessionId = this.requireSessionId(sessionId);
    await this.ensureAuxReady();
    if (expectedGeneration !== undefined && expectedGeneration !== this.sessionGeneration(normalizedSessionId)) {
      return [];
    }
    const parsedUrl = this.parseHttpUrl(requestUrl);
    const observed: JsonObject[] = [];
    const now = Date.now();
    const backend = this.auxBackend;
    const finalOps = new Map<string, PendingResponseAuxOp>();

    for (const header of setCookieHeaders) {
      const parsed = this.parseSetCookie(normalizedSessionId, parsedUrl, header);
      if (parsed === null) {
        continue;
      }
      let accepted = true;
      try {
        if (backend !== undefined) {
          const fullKey = this.fullCookieKey(normalizedSessionId, parsed.domain, parsed.path, parsed.name);
          this.removeMemoryCookieByKey(normalizedSessionId, parsed.domain, parsed.path, parsed.name);
          if (parsed.expiresAtMs !== null && parsed.expiresAtMs <= now) {
            finalOps.set(fullKey, {
              kind: 'delete',
              item: { scope: normalizedSessionId, domain: parsed.domain, path: parsed.path, name: parsed.name },
            });
          } else if (parsed.expiresAtMs === null) {
            this.upsertInMemory(parsed, now);
            finalOps.set(fullKey, {
              kind: 'delete',
              item: { scope: normalizedSessionId, domain: parsed.domain, path: parsed.path, name: parsed.name },
            });
          } else {
            this.assertCookieShape(parsed);
            this.assertPendingAuxBudget(parsed, fullKey, finalOps, now);
            finalOps.set(fullKey, { kind: 'upsert', cookie: parsed });
          }
        } else {
          this.upsertInMemory(parsed, now);
        }
      } catch (_) {
        // Ignore over-quota response cookies, matching browser jar behavior.
        accepted = false;
      }
      if (accepted && isCookieVisibleToScript(parsed.httpOnly)) {
        observed.push(this.toWireCookie(parsed));
      }
    }

    if (backend !== undefined && finalOps.size > 0) {
      const flushUpToSeq = this.commitFinalAuxOps(finalOps);
      try {
        await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, now, flushUpToSeq));
      } catch (error) {
        // Uncommitted ops remain in pendingAuxDeletes/pendingAuxUpserts so reads see
        // the latest response cookies and subsequent ops retry persistence.
        hilog.warn(LOG_DOMAIN, LOG_TAG, 'cookie store persistence failed; queued retryable fallback: %{private}s', errorMessageOf(error));
      }
    }
    return observed;
  }

  async getCapability(params: JsonObject): Promise<JsonObject> {
    await this.ensureAuxReady();
    const requestUrl = typeof params['url'] === 'string' ? params['url'] : null;
    const domain = typeof params['domain'] === 'string' ? params['domain'] : null;
    const requestedName = typeof params['name'] === 'string' ? params['name'] : null;
    const sessionId = this.capabilitySessionId(params['sessionId'], requestUrl, domain);
    const now = Date.now();
    this.removeExpiredInMemory(now);

    let parsedUrl: url.URL | null = null;
    if (requestUrl !== null) {
      parsedUrl = this.parseHttpUrl(requestUrl);
    }
    const normalizedDomain = domain === null ? null : this.normalizeDomain(domain);

    const matchedMap = new Map<string, StoredCookie>();
    const matchesFilter = (cookie: StoredCookie): boolean => {
      if (cookie.httpOnly || (cookie.expiresAtMs !== null && cookie.expiresAtMs <= now)) {
        return false;
      }
      if (requestedName !== null && cookie.name !== requestedName) {
        return false;
      }
      if (parsedUrl !== null) {
        return this.cookieMatchesUrl(cookie, parsedUrl, now);
      }
      return normalizedDomain === null ||
        (cookie.hostOnly ? normalizedDomain === cookie.domain : this.domainMatches(normalizedDomain, cookie.domain));
    };

    const backend = this.auxBackend;
    if (backend !== undefined) {
      await this.tryFlushPendingAuxOps(backend, now);
      const queryParams: JsonObject = { scope: sessionId, nowMs: now };
      if (requestedName !== null && requestedName.trim().length > 0) {
        queryParams['name'] = requestedName.trim();
      }
      if (parsedUrl !== null) {
        queryParams['domain'] = parsedUrl.hostname.toLowerCase();
        queryParams['includeParentDomains'] = true;
        queryParams['path'] = parsedUrl.pathname.length === 0 ? '/' : parsedUrl.pathname;
      } else if (normalizedDomain !== null) {
        queryParams['domain'] = normalizedDomain;
        queryParams['includeParentDomains'] = true;
      }
      const result = await backend.request('aux.cookie.query', queryParams);
      for (const cookie of this.decodeAuxCookies(result.data['cookies'])) {
        const fullKey = this.fullCookieKey(cookie.sessionId, cookie.domain, cookie.path, cookie.name);
        if (!this.pendingAuxDeletes.has(fullKey) && matchesFilter(cookie)) {
          matchedMap.set(this.cookieIdentityKey(cookie), cookie);
        }
      }
      this.overlayPendingAuxUpserts(sessionId, matchedMap, matchesFilter);
    }

    for (const cookie of (this.cookiesBySession.get(sessionId) ?? [])) {
      if (matchesFilter(cookie)) {
        matchedMap.set(this.cookieIdentityKey(cookie), cookie);
      }
    }
    const matched = Array.from(matchedMap.values());
    matched.sort((left: StoredCookie, right: StoredCookie): number => left.createdAt - right.createdAt);
    return { cookies: matched.map((cookie: StoredCookie): JsonObject => this.toWireCookie(cookie)) };
  }

  async setCapability(params: JsonObject): Promise<JsonObject> {
    await this.ensureAuxReady();
    const wire = params['cookie'];
    if (wire === null || typeof wire !== 'object' || Array.isArray(wire)) {
      throw new Error('cookie.set requires cookie object');
    }
    const requestUrl = typeof params['url'] === 'string' ? params['url'] : null;
    const sessionId = this.capabilitySessionId(params['sessionId'], requestUrl, null);
    const parsedUrl = requestUrl === null ? null : this.parseHttpUrl(requestUrl);
    const record = wire as Record<string, unknown>;
    const name = this.requireCookieName(record['name']);
    const value = typeof record['value'] === 'string' ? record['value'] : '';
    if (!this.isSafeCookieValue(value)) {
      throw new Error('cookie value is invalid');
    }
    const rawDomain = typeof record['domain'] === 'string' ? record['domain'] : null;
    if (parsedUrl === null && rawDomain === null) {
      throw new Error('cookie.set requires url or cookie.domain');
    }
    const domain = rawDomain === null ? parsedUrl!.hostname.toLowerCase() : this.normalizeDomain(rawDomain);
    if (parsedUrl !== null && !isExactCookieDomainScope(parsedUrl.hostname, domain)) {
      throw new Error('cookie.set domain must exactly match url host');
    }
    const rawPath = typeof record['path'] === 'string' ? record['path'] : null;
    const path = rawPath === null ? this.defaultPath(parsedUrl?.pathname ?? '/') : this.normalizePath(rawPath);
    const expiresAtMs = this.parseWireExpiry(record['expiresAt']);
    const secure = record['secure'] === true;
    if (secure && (parsedUrl === null || parsedUrl.protocol.toLowerCase() !== 'https:')) {
      throw new Error('cookie.set rejects Secure cookies from non-HTTPS URLs');
    }
    const sameSite = this.normalizeSameSite(record['sameSite']);
    const hostOnly = true;
    if (record['httpOnly'] === true) {
      throw new Error('cookie.set cannot create HttpOnly credentials from script');
    }
    if (sameSite === 'None' && !secure) {
      throw new Error('cookie.set rejects SameSite=None without Secure');
    }
    if (name.startsWith('__Secure-') && !secure) {
      throw new Error('cookie.set rejects __Secure- cookie without Secure');
    }
    if (name.startsWith('__Host-') && (!secure || !hostOnly || path !== '/')) {
      throw new Error('cookie.set rejects invalid __Host- cookie scope');
    }
    const now = Date.now();
    const cookie: StoredCookie = {
      sessionId,
      name,
      value,
      domain,
      path,
      expiresAtMs,
      secure,
      httpOnly: false,
      sameSite,
      hostOnly,
      createdAt: this.nextCreationSequence(),
    };
    this.assertCookieShape(cookie);

    const backend = this.auxBackend;
    if (backend !== undefined) {
      const fullKey = this.fullCookieKey(sessionId, domain, path, name);
      this.removeMemoryCookieByKey(sessionId, domain, path, name);
      if (expiresAtMs !== null && expiresAtMs <= now) {
        this.pendingAuxUpserts.delete(fullKey);
        const seq = ++this.nextAuxOpSeq;
        this.pendingAuxDeletes.set(fullKey, { scope: sessionId, domain, path, name, seq });
        await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, now, seq));
      } else if (expiresAtMs === null) {
        this.upsertInMemory(cookie, now);
        this.pendingAuxUpserts.delete(fullKey);
        const seq = ++this.nextAuxOpSeq;
        this.pendingAuxDeletes.set(fullKey, { scope: sessionId, domain, path, name, seq });
        await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, now, seq));
      } else {
        this.assertPendingAuxBudget(cookie, fullKey, undefined, now);
        this.pendingAuxDeletes.delete(fullKey);
        const seq = ++this.nextAuxOpSeq;
        this.pendingAuxUpserts.set(fullKey, { cookie, seq });
        await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, now, seq));
      }
    } else {
      this.upsertInMemory(cookie, now);
    }
    return { stored: true };
  }

  async clearSession(sessionId: string): Promise<void> {
    const normalized = this.requireSessionId(sessionId);
    // Invalidate already admitted HTTP/WebView work before the first await.
    this.sessionGenerations.set(normalized, this.sessionGeneration(normalized) + 1);
    await this.ensureAuxReady();
    const bucket = this.cookiesBySession.get(normalized);
    if (bucket !== undefined && bucket.length > 0) {
      for (const removed of bucket) {
        this.totalCookieBytes = Math.max(0, this.totalCookieBytes - this.cookieBytes(removed));
      }
      this.cookiesBySession.delete(normalized);
      for (let index = this.cookies.length - 1; index >= 0; index -= 1) {
        if (this.cookies[index].sessionId === normalized) {
          this.cookies.splice(index, 1);
        }
      }
    }
    const backend = this.auxBackend;
    if (backend !== undefined) {
      const clearSeq = ++this.nextAuxOpSeq;
      for (const entry of Array.from(this.pendingAuxDeletes.entries())) {
        if (entry[1].scope === normalized && entry[1].seq <= clearSeq) {
          this.pendingAuxDeletes.delete(entry[0]);
        }
      }
      for (const entry of Array.from(this.pendingAuxUpserts.entries())) {
        if (entry[1].cookie.sessionId === normalized && entry[1].seq <= clearSeq) {
          this.pendingAuxUpserts.delete(entry[0]);
        }
      }
      await this.enqueueAuxWrite(async (): Promise<void> => {
        for (const entry of Array.from(this.pendingAuxDeletes.entries())) {
          if (entry[1].scope === normalized && entry[1].seq <= clearSeq) {
            this.pendingAuxDeletes.delete(entry[0]);
          }
        }
        for (const entry of Array.from(this.pendingAuxUpserts.entries())) {
          if (entry[1].cookie.sessionId === normalized && entry[1].seq <= clearSeq) {
            this.pendingAuxUpserts.delete(entry[0]);
          }
        }
        await backend.request('aux.cookie.clear', { scope: normalized });
      });
    }
  }

  /** Seed ArkWeb's incognito jar without exposing cookies to ArkUI. */
  async arkWebSeeds(sessionId: string, allowedDomains?: readonly string[]): Promise<ArkWebCookieSeed[]> {
    const normalizedSessionId = this.requireSessionId(sessionId);
    await this.ensureAuxReady();
    const now = Date.now();
    this.removeExpiredInMemory(now);

    const merged = new Map<string, StoredCookie>();
    const backend = this.auxBackend;
    if (backend !== undefined) {
      await this.tryFlushPendingAuxOps(backend, now);
      const result = await backend.request('aux.cookie.query', {
        scope: normalizedSessionId,
        nowMs: now,
      });
      for (const cookie of this.decodeAuxCookies(result.data['cookies'])) {
        const fullKey = this.fullCookieKey(cookie.sessionId, cookie.domain, cookie.path, cookie.name);
        if (!this.pendingAuxDeletes.has(fullKey) && (cookie.expiresAtMs === null || cookie.expiresAtMs > now)) {
          merged.set(this.cookieIdentityKey(cookie), cookie);
        }
      }
      this.overlayPendingAuxUpserts(normalizedSessionId, merged, (cookie: StoredCookie): boolean =>
        cookie.expiresAtMs === null || cookie.expiresAtMs > now);
    }
    for (const cookie of (this.cookiesBySession.get(normalizedSessionId) ?? [])) {
      if (cookie.expiresAtMs === null || cookie.expiresAtMs > now) {
        merged.set(this.cookieIdentityKey(cookie), cookie);
      }
    }

    const seeds: ArkWebCookieSeed[] = [];
    for (const cookie of merged.values()) {
      if (allowedDomains !== undefined && !allowedDomains.some((domain: string): boolean =>
        normalizeCookieHost(domain) === cookie.domain)) {
        continue;
      }
      const attributes: string[] = [`${cookie.name}=${cookie.value}`, `Path=${cookie.path}`];
      if (!cookie.hostOnly) {
        attributes.push(`Domain=${cookie.domain}`);
      }
      if (cookie.expiresAtMs !== null) {
        attributes.push(`Expires=${new Date(cookie.expiresAtMs).toUTCString()}`);
      }
      if (cookie.secure) {
        attributes.push('Secure');
      }
      if (cookie.httpOnly) {
        attributes.push('HttpOnly');
      }
      if (cookie.sameSite !== null) {
        attributes.push(`SameSite=${cookie.sameSite}`);
      }
      seeds.push({
        name: cookie.name,
        domain: cookie.domain,
        path: cookie.path,
        url: this.arkWebSeedUrl(cookie.domain, cookie.path),
        header: attributes.join('; '),
      });
    }
    return seeds;
  }

  /**
   * Reconcile the incognito ArkWeb task back into the same source-scoped jar.
   * Only identities seeded into this task are removed when absent; cookies on
   * unrelated source domains remain untouched.
   */
  async reconcileArkWebCookies(
    sessionId: string,
    seeds: ArkWebCookieSeed[],
    observed: ArkWebObservedCookie[],
    expectedGeneration?: number,
    observedHosts?: readonly string[],
  ): Promise<void> {
    const normalizedSessionId = this.requireSessionId(sessionId);
    await this.ensureAuxReady();
    if (expectedGeneration !== undefined && expectedGeneration !== this.sessionGeneration(normalizedSessionId)) {
      return;
    }
    const now = Date.now();
    const backend = this.auxBackend;
    const finalOps = new Map<string, PendingResponseAuxOp>();

    for (let index = this.cookies.length - 1; index >= 0; index -= 1) {
      const cookie = this.cookies[index];
      if (cookie.sessionId !== normalizedSessionId || !seeds.some((seed: ArkWebCookieSeed): boolean => {
        return seed.name === cookie.name && seed.domain === cookie.domain && seed.path === cookie.path;
      })) {
        continue;
      }
      this.removeCookieAt(index);
    }
    if (backend !== undefined) {
      for (const seed of seeds) {
        const fullKey = this.fullCookieKey(normalizedSessionId, seed.domain, seed.path, seed.name);
        finalOps.set(fullKey, {
          kind: 'delete',
          item: { scope: normalizedSessionId, domain: seed.domain, path: seed.path, name: seed.name },
        });
      }
    }

    for (const record of observed) {
      try {
        const domain = this.normalizeDomain(record.domain);
        if (observedHosts !== undefined && !observedHosts.some((host: string): boolean =>
          isInteractiveCookieDomainScope(host, domain, observedHosts))) {
          continue;
        }
        const path = this.normalizePath(record.path);
        const sameSite = this.normalizeSameSite(record.sameSite);
        if ((sameSite === 'None' && !record.secure) || !this.isSafeCookieValue(record.value)) {
          continue;
        }
        const cookie: StoredCookie = {
          sessionId: normalizedSessionId,
          name: this.requireCookieName(record.name),
          value: record.value,
          domain,
          path,
          expiresAtMs: this.parseWireExpiry(record.expiresAt),
          secure: record.secure,
          httpOnly: record.httpOnly,
          sameSite,
          // Interactive jobs may retain an ArkWeb parent-domain cookie, but
          // only when its domain was derived from a host observed by that same
          // user-triggered job. Ordinary HTTP responses remain exact-host.
          hostOnly: observedHosts === undefined ? true : record.hostOnly,
          createdAt: this.nextCreationSequence(),
        };
        if (backend !== undefined) {
          this.assertCookieShape(cookie);
          const fullKey = this.fullCookieKey(normalizedSessionId, domain, path, cookie.name);
          this.removeMemoryCookieByKey(normalizedSessionId, domain, path, cookie.name);
          if (cookie.expiresAtMs !== null && cookie.expiresAtMs <= now) {
            finalOps.set(fullKey, {
              kind: 'delete',
              item: { scope: normalizedSessionId, domain, path, name: cookie.name },
            });
          } else if (cookie.expiresAtMs === null) {
            this.upsertInMemory(cookie, now);
            finalOps.set(fullKey, {
              kind: 'delete',
              item: { scope: normalizedSessionId, domain, path, name: cookie.name },
            });
          } else {
            this.assertPendingAuxBudget(cookie, fullKey, finalOps, now);
            finalOps.set(fullKey, { kind: 'upsert', cookie });
          }
        } else {
          this.upsertInMemory(cookie, now);
        }
      } catch (_) {
        // Keep reconciliation fail-closed when ArkWeb returns a malformed,
        // oversized, or otherwise untrusted cookie record. One bad platform
        // row must not discard the other valid credentials from this job.
      }
    }

    if (backend !== undefined && finalOps.size > 0) {
      const flushUpToSeq = this.commitFinalAuxOps(finalOps);
      await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, now, flushUpToSeq));
    }
  }

  private enqueueAuxWrite(task: () => Promise<void>): Promise<void> {
    const run = this.auxWriteQueue.catch((): void => {
      // Earlier write failure must not stall subsequent cookie commits.
    }).then(task);
    this.auxWriteQueue = run.catch((): void => {
      // Error propagates to the returned `run` promise.
    });
    return run;
  }

  private async tryFlushPendingAuxOps(backend: CookieAuxBackend, now: number): Promise<void> {
    if (this.pendingAuxDeletes.size === 0 && this.pendingAuxUpserts.size === 0) {
      return;
    }
    const upToSeq = this.nextAuxOpSeq;
    try {
      await this.enqueueAuxWrite((): Promise<void> => this.flushPendingAuxOps(backend, now, upToSeq));
    } catch (error) {
      hilog.warn(LOG_DOMAIN, LOG_TAG, 'pending cookie flush deferred: %{private}s', errorMessageOf(error));
    }
  }

  private commitFinalAuxOps(finalOps: Map<string, PendingResponseAuxOp>): number {
    let maxSeq = this.nextAuxOpSeq;
    for (const entry of Array.from(finalOps.entries())) {
      const fullKey = entry[0];
      const op = entry[1];
      maxSeq = ++this.nextAuxOpSeq;
      if (op.kind === 'delete') {
        this.pendingAuxUpserts.delete(fullKey);
        this.pendingAuxDeletes.set(fullKey, {
          scope: op.item.scope,
          domain: op.item.domain,
          path: op.item.path,
          name: op.item.name,
          seq: maxSeq,
        });
      } else {
        this.pendingAuxDeletes.delete(fullKey);
        this.pendingAuxUpserts.set(fullKey, { cookie: op.cookie, seq: maxSeq });
      }
    }
    return maxSeq;
  }

  private pruneExpiredPendingAuxUpserts(now: number): void {
    for (const entry of Array.from(this.pendingAuxUpserts.entries())) {
      const expires = entry[1].cookie.expiresAtMs;
      if (expires !== null && expires <= now) {
        this.pendingAuxUpserts.delete(entry[0]);
      }
    }
  }

  private assertPendingAuxBudget(
    cookie: StoredCookie,
    targetFullKey: string,
    pendingInResponse: Map<string, PendingResponseAuxOp> | undefined,
    now: number,
  ): void {
    this.removeExpiredInMemory(now);
    this.pruneExpiredPendingAuxUpserts(now);

    const activeGlobal = new Map<string, StoredCookie>();
    for (const entry of Array.from(this.pendingAuxUpserts.entries())) {
      activeGlobal.set(entry[0], entry[1].cookie);
    }
    if (pendingInResponse !== undefined) {
      for (const entry of Array.from(pendingInResponse.entries())) {
        if (entry[1].kind === 'delete') {
          activeGlobal.delete(entry[0]);
        } else {
          activeGlobal.set(entry[0], entry[1].cookie);
        }
      }
    }

    const replacingPending = activeGlobal.get(targetFullKey);
    const incomingBytes = this.cookieBytes(cookie);

    const sessionBucket = this.cookiesBySession.get(cookie.sessionId) ?? [];
    let sessionCount = sessionBucket.length;
    let sessionBytes = 0;
    for (const current of sessionBucket) {
      sessionBytes += this.cookieBytes(current);
    }
    let totalCount = this.cookies.length;
    let totalBytes = this.totalCookieBytes;

    for (const entry of Array.from(activeGlobal.entries())) {
      if (entry[0] === targetFullKey) {
        continue;
      }
      const pending = entry[1];
      const bytes = this.cookieBytes(pending);
      totalCount += 1;
      totalBytes += bytes;
      if (pending.sessionId === cookie.sessionId) {
        sessionCount += 1;
        sessionBytes += bytes;
      }
    }

    const adding = replacingPending === undefined ? 1 : 0;
    if (sessionCount + adding > MAX_SESSION_COOKIES ||
      sessionBytes + incomingBytes > MAX_SESSION_COOKIE_BYTES ||
      totalCount + adding > MAX_TOTAL_COOKIES ||
      totalBytes + incomingBytes > MAX_TOTAL_COOKIE_BYTES) {
      throw new Error('cookie store quota exceeded');
    }
  }

  private async flushPendingAuxOps(
    backend: CookieAuxBackend,
    now: number,
    upToSeq: number = this.nextAuxOpSeq,
  ): Promise<void> {
    if (this.auxBackend !== backend) {
      return;
    }
    const deleteEntries = Array.from(this.pendingAuxDeletes.entries()).filter(
      (entry: [string, PendingAuxDeleteEntry]): boolean => entry[1].seq <= upToSeq,
    );
    for (const entry of deleteEntries) {
      const fullKey = entry[0];
      const item = entry[1];
      if (this.pendingAuxDeletes.get(fullKey) !== item) {
        continue;
      }
      await backend.request('aux.cookie.delete', {
        scope: item.scope,
        domain: item.domain,
        path: item.path,
        name: item.name,
      });
      if (this.pendingAuxDeletes.get(fullKey) === item) {
        this.pendingAuxDeletes.delete(fullKey);
      }
    }
    const upsertEntries = Array.from(this.pendingAuxUpserts.entries()).filter(
      (entry: [string, PendingAuxUpsertEntry]): boolean => entry[1].seq <= upToSeq,
    );
    for (let start = 0; start < upsertEntries.length; start += MAX_PERSISTED_COOKIES) {
      const slice = upsertEntries.slice(start, Math.min(upsertEntries.length, start + MAX_PERSISTED_COOKIES));
      const sliceInputs: JsonObject[] = [];
      const committedEntries: Array<[string, PendingAuxUpsertEntry]> = [];
      for (const entry of slice) {
        if (this.pendingAuxUpserts.get(entry[0]) !== entry[1]) {
          continue;
        }
        committedEntries.push(entry);
        sliceInputs.push(this.toAuxCookieInput(entry[1].cookie));
      }
      if (sliceInputs.length === 0) {
        continue;
      }
      await backend.request('aux.cookie.upsertBatch', { cookies: sliceInputs, nowMs: now });
      for (const entry of committedEntries) {
        if (this.pendingAuxUpserts.get(entry[0]) === entry[1]) {
          this.pendingAuxUpserts.delete(entry[0]);
        }
      }
    }
  }

  private overlayPendingAuxUpserts(
    sessionId: string,
    target: Map<string, StoredCookie>,
    predicate: (cookie: StoredCookie) => boolean,
  ): void {
    for (const entry of this.pendingAuxUpserts.values()) {
      const cookie = entry.cookie;
      if (cookie.sessionId !== sessionId) {
        continue;
      }
      const identityKey = this.cookieIdentityKey(cookie);
      // Pending replacements override any older persisted entry with the same
      // identity even when the newer cookie is invisible to this caller (e.g. HttpOnly).
      target.delete(identityKey);
      if (predicate(cookie)) {
        target.set(identityKey, cookie);
      }
    }
  }

  private fullCookieKey(sessionId: string, domain: string, path: string, name: string): string {
    return JSON.stringify([sessionId, domain, path, name]);
  }

  private removeMemoryCookieObject(target: StoredCookie): void {
    const globalIndex = this.cookies.indexOf(target);
    if (globalIndex >= 0) {
      this.removeCookieAt(globalIndex);
      return;
    }
    this.removeCookieFromSessionBucket(target);
  }

  private toAuxCookieInput(cookie: StoredCookie): JsonObject {
    const input: JsonObject = {
      scope: cookie.sessionId,
      domain: cookie.domain,
      path: cookie.path,
      name: cookie.name,
      value: cookie.value,
      hostOnly: cookie.hostOnly,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      persistent: true,
      expiresAtMs: cookie.expiresAtMs,
      createdAtMs: cookie.createdAt,
      updatedAtMs: cookie.createdAt,
    };
    if (cookie.sameSite !== null) {
      input['sameSite'] = cookie.sameSite;
    }
    return input;
  }

  private decodeAuxCookies(raw: unknown): StoredCookie[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    const decoded: StoredCookie[] = [];
    for (const item of raw) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        continue;
      }
      const row = item as Record<string, unknown>;
      if (typeof row['scope'] !== 'string' || typeof row['domain'] !== 'string' ||
        typeof row['path'] !== 'string' || typeof row['name'] !== 'string' ||
        typeof row['value'] !== 'string') {
        continue;
      }
      const expiresRaw = row['expiresAtMs'];
      const expiresAtMs = typeof expiresRaw === 'number' && Number.isFinite(expiresRaw) ? expiresRaw : null;
      const createdRaw = row['createdAtMs'];
      const createdAt = typeof createdRaw === 'number' && Number.isFinite(createdRaw)
        ? createdRaw
        : this.nextCreationSequence();
      const candidate: StoredCookie = {
        sessionId: row['scope'],
        name: row['name'],
        value: row['value'],
        domain: row['domain'],
        path: row['path'],
        expiresAtMs,
        secure: row['secure'] === true,
        httpOnly: row['httpOnly'] === true,
        sameSite: this.normalizeSameSite(row['sameSite']),
        hostOnly: row['hostOnly'] !== false,
        createdAt,
      };
      if (this.isStoredCookie(candidate)) {
        decoded.push(candidate);
      }
    }
    return decoded;
  }

  private cookieIdentityKey(cookie: StoredCookie): string {
    return `${cookie.domain}|${cookie.path}|${cookie.name}`;
  }

  private removeMemoryCookieByKey(sessionId: string, domain: string, path: string, name: string): void {
    const bucket = this.cookiesBySession.get(sessionId);
    if (bucket === undefined) {
      return;
    }
    for (let i = bucket.length - 1; i >= 0; i -= 1) {
      const candidate = bucket[i];
      if (candidate.domain === domain && candidate.path === path && candidate.name === name) {
        const globalIndex = this.cookies.indexOf(candidate);
        if (globalIndex >= 0) {
          this.removeCookieAt(globalIndex);
        } else {
          this.totalCookieBytes = Math.max(0, this.totalCookieBytes - this.cookieBytes(candidate));
          this.removeCookieFromSessionBucket(candidate);
        }
      }
    }
  }

  /**
   * ArkWeb requires a URL whose host accepts the Set-Cookie line. HTTPS is a
   * safe seed origin for both Secure and non-Secure cookies; later navigation
   * still applies each cookie's own Secure/Domain/Path constraints.
   */
  private arkWebSeedUrl(domain: string, path: string): string {
    const host = domain.indexOf(':') !== -1 && !domain.startsWith('[') ? `[${domain}]` : domain;
    return `https://${host}${path}`;
  }

  /**
   * Parse one untrusted response header. Browser cookie jars ignore malformed
   * Set-Cookie lines; do the same here so a single hostile header cannot turn
   * an otherwise successful HTTP response into a failed source request.
   */
  private parseSetCookie(sessionId: string, requestUrl: url.URL, header: string): StoredCookie | null {
    try {
      return this.parseSetCookieUnsafe(sessionId, requestUrl, header);
    } catch (_) {
      return null;
    }
  }

  private parseSetCookieUnsafe(sessionId: string, requestUrl: url.URL, header: string): StoredCookie | null {
    const sections = header.split(';');
    const first = sections.shift()?.trim() ?? '';
    const separator = first.indexOf('=');
    if (separator <= 0) {
      return null;
    }
    const rawName = first.substring(0, separator).trim();
    if (!this.isSafeCookieName(rawName)) {
      return null;
    }
    const name = rawName;
    const value = first.substring(separator + 1).trim();
    if (!this.isSafeCookieValue(value)) {
      return null;
    }
    let domain = requestUrl.hostname.toLowerCase();
    let hostOnly = true;
    let path = this.defaultPath(requestUrl.pathname);
    let expiresAtMs: number | null = null;
    let maxAge: number | null = null;
    let secure = false;
    let httpOnly = false;
    let sameSite: SameSiteValue = null;
    for (const section of sections) {
      const trimmed = section.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const equals = trimmed.indexOf('=');
      const attributeName = (equals < 0 ? trimmed : trimmed.substring(0, equals)).trim().toLowerCase();
      const attributeValue = equals < 0 ? '' : trimmed.substring(equals + 1).trim();
      if (attributeName === 'domain' && attributeValue.length > 0) {
        const requestedDomain = this.normalizeDomain(attributeValue);
        if (isExactCookieDomainScope(requestUrl.hostname, requestedDomain)) {
          domain = requestedDomain;
          hostOnly = true;
        } else if (interactiveCookieDomainScopes([requestUrl.hostname]).includes(requestedDomain)) {
          // Clamp non-PSL parent-domain Set-Cookie strictly to the request host
          // so same-host sessions work without widening cookie scope to sibling subdomains.
          domain = requestUrl.hostname.toLowerCase();
          hostOnly = true;
        } else {
          return null;
        }
      } else if (attributeName === 'path' && attributeValue.length > 0) {
        path = this.normalizePath(attributeValue);
      } else if (attributeName === 'expires' && attributeValue.length > 0) {
        const parsed = Date.parse(attributeValue);
        if (!Number.isNaN(parsed)) {
          expiresAtMs = parsed;
        }
      } else if (attributeName === 'max-age' && /^-?\d+$/.test(attributeValue)) {
        maxAge = Number.parseInt(attributeValue, 10);
      } else if (attributeName === 'secure') {
        secure = true;
      } else if (attributeName === 'httponly') {
        httpOnly = true;
      } else if (attributeName === 'samesite') {
        sameSite = this.normalizeSameSite(attributeValue);
      }
    }
    if (maxAge !== null) {
      expiresAtMs = maxAge <= 0 ? 0 : Date.now() + maxAge * 1000;
    }
    if (secure && requestUrl.protocol.toLowerCase() !== 'https:') {
      return null;
    }
    // RFC6265bis: SameSite=None is accepted only for Secure cookies. Dropping
    // invalid response cookies mirrors browser behavior and keeps the shared
    // HTTP/ArkWeb session on one security policy.
    if (sameSite === 'None' && !secure) {
      return null;
    }
    if (name.startsWith('__Secure-') && !secure) {
      return null;
    }
    if (name.startsWith('__Host-') && (!secure || !hostOnly || path !== '/')) {
      return null;
    }
    return {
      sessionId,
      name,
      value,
      domain,
      path,
      expiresAtMs,
      secure,
      httpOnly,
      sameSite,
      hostOnly,
      createdAt: this.nextCreationSequence(),
    };
  }

  private removeCookieFromSessionBucket(removed: StoredCookie): void {
    const bucket = this.cookiesBySession.get(removed.sessionId);
    if (bucket === undefined) return;
    const bucketIndex = bucket.indexOf(removed);
    if (bucketIndex >= 0) {
      bucket.splice(bucketIndex, 1);
      if (bucket.length === 0) this.cookiesBySession.delete(removed.sessionId);
    }
  }

  private removeCookieAt(index: number): void {
    const removed = this.cookies[index];
    this.totalCookieBytes = Math.max(0, this.totalCookieBytes - this.cookieBytes(removed));
    this.cookies.splice(index, 1);
    this.removeCookieFromSessionBucket(removed);
  }

  private upsertInMemory(cookie: StoredCookie, now: number): boolean {
    this.assertCookieShape(cookie);
    const bucket = this.cookiesBySession.get(cookie.sessionId);
    const existing = bucket?.find((candidate: StoredCookie): boolean => {
      return candidate.name === cookie.name && candidate.domain === cookie.domain &&
        candidate.path === cookie.path;
    });
    const previousPersistent = existing !== undefined && existing.expiresAtMs !== null;
    if (cookie.expiresAtMs !== null && cookie.expiresAtMs <= now) {
      if (existing !== undefined) {
        const globalIndex = this.cookies.indexOf(existing);
        if (globalIndex >= 0) {
          this.removeCookieAt(globalIndex);
        } else {
          this.totalCookieBytes = Math.max(0, this.totalCookieBytes - this.cookieBytes(existing));
          this.removeCookieFromSessionBucket(existing);
        }
      }
      return previousPersistent;
    }
    const existingBytes = existing === undefined ? 0 : this.cookieBytes(existing);
    const incomingBytes = this.cookieBytes(cookie);
    this.assertCookieBudget(cookie, existing, existingBytes, incomingBytes);
    if (existing !== undefined) {
      cookie.createdAt = existing.createdAt;
      const globalIndex = this.cookies.indexOf(existing);
      if (globalIndex >= 0) {
        this.cookies[globalIndex] = cookie;
      }
      if (bucket !== undefined) {
        const bucketIndex = bucket.indexOf(existing);
        if (bucketIndex >= 0) bucket[bucketIndex] = cookie;
      }
      this.totalCookieBytes = Math.max(0, this.totalCookieBytes - existingBytes) + incomingBytes;
    } else {
      this.cookies.push(cookie);
      if (bucket !== undefined) {
        bucket.push(cookie);
      } else {
        this.cookiesBySession.set(cookie.sessionId, [cookie]);
      }
      this.totalCookieBytes += incomingBytes;
    }
    return previousPersistent || cookie.expiresAtMs !== null;
  }

  private assertCookieBudget(
    cookie: StoredCookie,
    replacing: StoredCookie | undefined,
    existingBytes: number,
    incomingBytes: number,
  ): void {
    const bucket = this.cookiesBySession.get(cookie.sessionId) ?? [];
    let sessionCount = 0;
    let sessionBytes = 0;
    for (const current of bucket) {
      if (current === replacing) continue;
      sessionCount += 1;
      sessionBytes += this.cookieBytes(current);
    }
    const adding = replacing === undefined ? 1 : 0;
    const totalCount = this.cookies.length - (replacing === undefined ? 0 : 1);
    const totalBytes = Math.max(0, this.totalCookieBytes - existingBytes);
    if (sessionCount + adding > MAX_SESSION_COOKIES ||
      sessionBytes + incomingBytes > MAX_SESSION_COOKIE_BYTES ||
      totalCount + adding > MAX_TOTAL_COOKIES ||
      totalBytes + incomingBytes > MAX_TOTAL_COOKIE_BYTES) {
      throw new Error('cookie store quota exceeded');
    }
  }

  private cookieBytes(cookie: StoredCookie): number {
    return this.utf8(cookie.sessionId).byteLength + this.utf8(cookie.name).byteLength +
      this.utf8(cookie.value).byteLength + this.utf8(cookie.domain).byteLength +
      this.utf8(cookie.path).byteLength;
  }

  private isSafeCookieName(value: string): boolean {
    return value.length > 0 && value.length <= MAX_COOKIE_NAME_LENGTH &&
      !/[\s;,=\u0000-\u001f\u007f]/.test(value);
  }

  private isSafeCookieValue(value: string): boolean {
    return value.length <= MAX_COOKIE_VALUE_LENGTH &&
      !/[;\u0000-\u001f\u007f]/.test(value);
  }

  private isSafeCookiePath(value: string): boolean {
    return value.length > 0 && value.length <= MAX_COOKIE_PATH_LENGTH &&
      value.startsWith('/') && !/[;?#[\\]\u0000-\u001f\u007f]/.test(value);
  }

  private isSafeCookieDomain(value: string): boolean {
    return value.length > 0 && value.length <= 255 &&
      !/[\s/@?#\\[\],:;=\u0000-\u001f\u007f]/.test(value);
  }

  private assertCookieShape(cookie: StoredCookie): void {
    if (cookie.sessionId.trim() !== cookie.sessionId || cookie.sessionId.length === 0 ||
      cookie.sessionId.length > MAX_SESSION_ID_LENGTH || !this.isSafeCookieName(cookie.name) ||
      !this.isSafeCookieValue(cookie.value) || !this.isSafeCookieDomain(cookie.domain) ||
      !this.isSafeCookiePath(cookie.path) ||
      (cookie.expiresAtMs !== null && (!Number.isFinite(cookie.expiresAtMs) || cookie.expiresAtMs < 0)) ||
      !Number.isFinite(cookie.createdAt)) {
      throw new Error('cookie value or scope is invalid');
    }
  }

  private removeExpiredInMemory(now: number): boolean {
    let changed = false;
    for (let index = this.cookies.length - 1; index >= 0; index -= 1) {
      const cookie = this.cookies[index];
      if (cookie.expiresAtMs === null || cookie.expiresAtMs > now) {
        continue;
      }
      changed = true;
      this.removeCookieAt(index);
    }
    return changed;
  }

  private cookieMatchesUrl(cookie: StoredCookie, parsed: url.URL, now: number): boolean {
    if (cookie.expiresAtMs !== null && cookie.expiresAtMs <= now) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (cookie.hostOnly ? host !== cookie.domain : !this.domainMatches(host, cookie.domain)) {
      return false;
    }
    if (cookie.secure && parsed.protocol.toLowerCase() !== 'https:') {
      return false;
    }
    return this.pathMatches(parsed.pathname, cookie.path);
  }

  private pathMatches(requestPath: string, cookiePath: string): boolean {
    const normalizedRequest = requestPath.length === 0 ? '/' : requestPath;
    if (normalizedRequest === cookiePath) {
      return true;
    }
    if (!normalizedRequest.startsWith(cookiePath)) {
      return false;
    }
    return cookiePath.endsWith('/') || normalizedRequest.charAt(cookiePath.length) === '/';
  }

  private domainMatches(host: string, domain: string): boolean {
    const normalizedHost = host.toLowerCase();
    const normalizedDomain = this.normalizeDomain(domain);
    return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`);
  }

  private defaultPath(pathname: string): string {
    if (!pathname.startsWith('/') || pathname === '/') {
      return '/';
    }
    const finalSlash = pathname.lastIndexOf('/');
    return finalSlash <= 0 ? '/' : pathname.substring(0, finalSlash);
  }

  private normalizePath(path: string): string {
    const trimmed = path.trim();
    return trimmed.startsWith('/') ? trimmed : '/';
  }

  private normalizeDomain(domain: string): string {
    const normalized = domain.trim().toLowerCase().replace(/^\.+/, '');
    if (normalized.length === 0 || normalized.indexOf('/') >= 0 || normalized.indexOf(':') >= 0) {
      throw new Error('cookie domain is invalid');
    }
    return normalized;
  }

  private normalizeSameSite(value: unknown): SameSiteValue {
    if (typeof value !== 'string') {
      return null;
    }
    switch (value.trim().toLowerCase()) {
      case 'strict':
        return 'Strict';
      case 'lax':
        return 'Lax';
      case 'none':
        return 'None';
      default:
        return null;
    }
  }

  private parseWireExpiry(value: unknown): number | null {
    if (typeof value !== 'string') {
      return null;
    }
    const parsed = Date.parse(value);
    if (Number.isNaN(parsed)) {
      throw new Error('cookie expiresAt must be an ISO-compatible date');
    }
    return parsed;
  }

  private toWireCookie(cookie: StoredCookie): JsonObject {
    const wire: JsonObject = {
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
    };
    if (cookie.expiresAtMs !== null) {
      wire['expiresAt'] = new Date(cookie.expiresAtMs).toISOString();
    }
    if (cookie.sameSite !== null) {
      wire['sameSite'] = cookie.sameSite;
    }
    return wire;
  }

  private capabilitySessionId(value: unknown, requestUrl: string | null, domain: string | null): string {
    if (typeof value === 'string' && value.trim().length > 0) {
      return this.requireSessionId(value);
    }
    if (requestUrl !== null) {
      const parsed = this.parseHttpUrl(requestUrl);
      return this.requireSessionId(`legacy:${parsed.protocol}//${parsed.host}`);
    }
    if (domain !== null) {
      return this.requireSessionId(`legacy-domain:${this.normalizeDomain(domain)}`);
    }
    throw new Error('cookie capability requires sessionId, url, or domain');
  }

  private requireSessionId(value: string): string {
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_SESSION_ID_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(trimmed)) {
      throw new Error(`cookie session id must contain 1..${MAX_SESSION_ID_LENGTH} characters`);
    }
    return trimmed;
  }

  private requireCookieName(value: unknown): string {
    if (typeof value !== 'string') {
      throw new Error('cookie name must be a string');
    }
    const trimmed = value.trim();
    if (!this.isSafeCookieName(trimmed) || /[\s;,=]/.test(trimmed)) {
      throw new Error('cookie name is invalid');
    }
    return trimmed;
  }

  private parseHttpUrl(value: string): url.URL {
    let parsed: url.URL;
    try {
      parsed = url.URL.parseURL(value);
    } catch (error) {
      throw new Error(`cookie URL is invalid: ${errorMessageOf(error)}`);
    }
    const protocol = parsed.protocol.toLowerCase();
    if ((protocol !== 'http:' && protocol !== 'https:') || parsed.hostname.length === 0) {
      throw new Error('cookie URL must use http or https');
    }
    return parsed;
  }

  private nextCreationSequence(): number {
    this.creationSequence += 1;
    return this.creationSequence;
  }

  private utf8(value: string): Uint8Array {
    return new util.TextEncoder('utf-8').encodeInto(value);
  }

  private isStoredCookie(value: unknown): value is StoredCookie {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const cookie = value as Record<string, unknown>;
    return typeof cookie['sessionId'] === 'string' &&
      cookie['sessionId'].trim() === cookie['sessionId'] &&
      cookie['sessionId'].length > 0 && cookie['sessionId'].length <= MAX_SESSION_ID_LENGTH &&
      !/[\u0000-\u001f\u007f]/.test(cookie['sessionId']) &&
      typeof cookie['name'] === 'string' && this.isSafeCookieName(cookie['name']) &&
      typeof cookie['value'] === 'string' && this.isSafeCookieValue(cookie['value']) &&
      typeof cookie['domain'] === 'string' && this.isSafeCookieDomain(cookie['domain']) &&
      typeof cookie['path'] === 'string' && this.isSafeCookiePath(cookie['path']) &&
      (cookie['expiresAtMs'] === null || (typeof cookie['expiresAtMs'] === 'number' &&
        Number.isFinite(cookie['expiresAtMs']) && cookie['expiresAtMs'] >= 0)) &&
      typeof cookie['secure'] === 'boolean' && typeof cookie['httpOnly'] === 'boolean' &&
      (cookie['sameSite'] === null || cookie['sameSite'] === 'Strict' ||
        cookie['sameSite'] === 'Lax' || cookie['sameSite'] === 'None') &&
      typeof cookie['hostOnly'] === 'boolean' &&
      typeof cookie['createdAt'] === 'number' && Number.isFinite(cookie['createdAt']);
  }
}
