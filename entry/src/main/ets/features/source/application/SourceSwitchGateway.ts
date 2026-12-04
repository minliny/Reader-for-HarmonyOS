import { BookSearchPageProgress } from '../../../app/library/BookSearchPageProgress';
import { readBookAuthorIdentity } from '../../../app/library/BookAuthorMetadata';
import { bookSearchDuration } from '../../../app/library/BookSearchTiming';
import type { JsonObject } from '@reader/core-harmony';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import type { BookAcquisitionChange } from '../../reading/application/BookAcquisitionCoordinator';
import { runBookSourceWorkers } from '../../../app/BookRequestScheduler';
import { errorMessageOf, isDomainResolutionFailure, isNetworkEnvironmentFailure } from '../../../common/ErrorMessage';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  classifyReaderSource, readerSourceCategoryIsText, readerSourceCategoryIsReadable,
} from '../../../common/ReaderSourceCategory';
import { SourceSwitchPublicationFlush } from './SourceSwitchPublicationFlush';
import {
  buildSourceSwitchCommitParams, deduplicateSourceSwitchCandidates, type PendingSourceSwitch,
  readSourceSwitchSearchTiming, type RemoteReadingSession, retainSourceSwitchSearchTiming,
  SOURCE_SWITCH_CACHE_TTL_MS, SOURCE_SWITCH_DISCOVERY_CONCURRENCY, type SourceSwitchCandidate,
  sourceSwitchCandidateKey, type SourceSwitchCommitOutcome, type SourceSwitchCommitParams,
  type SourceSwitchCommittedOutcome, type SourceSwitchDiscoveryOutcome, sourceSwitchIsAlternative,
  type SourceSwitchNewTocEntry, type SourceSwitchOperationHead, type SourceSwitchOperationQuery,
  type SourceSwitchProbeQuery, type SourceSwitchRegistryEntry, type SourceSwitchRollbackResult,
  type SourceSwitchSearchSample, sourceSwitchSourceCount, type SourceSwitchSweepProgress, type SourceSwitchTarget,
  type SourceSwitchTargetToc, type SourceSwitchTargetTocEntry, type SourceSwitchTransactionId,
  type SourceSwitchTransactionProjection,
} from '../../../common/SourceSwitchContracts';
import {
  assertNonBlankString, decodeCachedCandidate, matchesCandidateBook, normalizeBookName, optionalNumber,
  optionalString, requestOptions, requireObject, requireString, sortCandidates, validateProbeQuery,
} from './SourceSwitchWireDecoders';
import {
  commitSwitch, discoverFromSource, discoveryHttpStatus, fetchTargetToc, listPendingSwitches, queryTransaction,
  rollbackSwitch,
} from './SourceSwitchOperations';

/**
 * Display-only provider family normalization for source switching.
 *
 * A family is intentionally not an identity: sourceId and bookUrl remain the
 * selection key. It is display metadata only. The drawer must keep every
 * sourceId/bookUrl candidate selectable, even when several rules share a
 * host (for example the qimao/wtzw family).
 */
function sourceSwitchProviderFamilyKey(sourceName: string | undefined, baseUrl: string | undefined): string {
  const text = `${sourceName ?? ''} ${baseUrl ?? ''}`.trim().toLocaleLowerCase();
  if (/(七猫|奇猫|qimao|wtzw)/i.test(text)) return 'qimao';
  // A host is not a provider identity. Multiple unrelated rules can be
  // reverse-proxied through the same host, so never use it as a family key.
  // Keep a normalized source label for diagnostics and future presentation;
  // sourceId/bookUrl remain the only selection identity.
  const normalized = (sourceName ?? '').trim().replace(/[\s\-_()（）【】{}]+/g, '').toLocaleLowerCase();
  if (normalized.length > 0) return `source:${normalized}`;
  const normalizedUrl = (baseUrl ?? '').trim().toLocaleLowerCase();
  return normalizedUrl.length > 0 ? `unidentified:${normalizedUrl}` : 'unknown';
}


export {
  buildSourceSwitchCommitParams,
  type PendingSourceSwitch,
  readSourceSwitchSearchTiming,
  retainSourceSwitchSearchTiming,
  type SourceSwitchCandidate,
  sourceSwitchCandidateKey,
  type SourceSwitchCommitOutcome,
  type SourceSwitchCommitParams,
  type SourceSwitchCommittedOutcome,
  type SourceSwitchDiscoveryOutcome,
  sourceSwitchIsAlternative,
  type SourceSwitchNewTocEntry,
  type SourceSwitchOperationHead,
  type SourceSwitchOperationQuery,
  type SourceSwitchProbeQuery,
  type SourceSwitchRollbackResult,
  sourceSwitchSourceCount,
  type SourceSwitchSweepProgress,
  type SourceSwitchTarget,
  type SourceSwitchTargetToc,
  type SourceSwitchTargetTocEntry,
  type SourceSwitchTransactionId,
  type SourceSwitchTransactionProjection,
};
export class SourceSwitchGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly normalizedMatchText = new Map<string, string>();
  private cachedSources: Map<string, SourceSwitchRegistryEntry> | undefined;
  private cachedNonReadableSourceIds = new Set<string>();
  private cachedSourceRevision: number | undefined;
  private confirmedScope: string = '';
  private confirmedCandidates = new Set<string>();
  private discoveryGeneration: number = 0;
  private discoveryFlush: SourceSwitchPublicationFlush | undefined;
  private discoveryScope: string = '';
  private discoverySamplesCurrent: boolean = false;
  private readonly discoveryPages: Map<string, BookSearchPageProgress> = new Map();
  private discoveryPageScope: string = '';
  private discoverySamples = new Map<string, SourceSwitchSearchSample>();

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtimeOwner = runtimeOwner;
  }

  /** Historical aliases can be polluted by a source misparsing another book
   * at the same URL. A relation snapshot scopes the read, but only current
   * exact title/author metadata authorizes a selectable source. */
  admitsCandidate(candidate: SourceSwitchCandidate, query: SourceSwitchProbeQuery): boolean {
    return matchesCandidateBook(candidate, query, this.normalizedMatchText);
  }

  /** A shelf projection can outlive its reading session. Recover only the
   * existing exact book's current rule proof; an alias or raw @ prefix never
   * authorizes stripping a pen-name character. This read performs no HTTP. */
  async resolveProbeQueryIdentity(query: SourceSwitchProbeQuery,
    isCurrent: (() => boolean) | undefined = undefined,
    expectedCandidate: SourceSwitchCandidate | undefined = undefined): Promise<SourceSwitchProbeQuery> {
    if (isCurrent?.() === false) return query;
    validateProbeQuery(query);
    const revision = this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision();
    let sources: Map<string, SourceSwitchRegistryEntry>;
    try {
      sources = new Map(await this.loadEnabledSources(isCurrent));
    } catch (error) {
      if (isCurrent?.() === false) return query;
      throw error;
    }
    if (isCurrent?.() === false) return query;
    if (revision !== this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision()) {
      throw new Error('书源配置已变更，请重试');
    }
    if (this.cachedNonReadableSourceIds.has(query.sourceId)) {
      throw new Error('当前书源提供书评或其他非阅读内容，请返回搜索选择小说正文书源。');
    }
    // A visible row may predate a registry update. Reuse this same snapshot
    // to qualify its exact target before acquisition or any progress write.
    if (expectedCandidate !== undefined) {
      const target = sources.get(expectedCandidate.sourceId);
      if (target === undefined || target.category !== expectedCandidate.category ||
        (target.category === 'comic') !== (query.contentKind === 'manga') ||
        target.sourceVersion !== expectedCandidate.sourceVersion) {
        throw new Error('候选书源已变更或不可用，请重新查找');
      }
    }
    const source = sources.get(query.sourceId);
    if (!query.author.startsWith('@')) return query;
    const currentVersion = source?.sourceVersion;
    const currentProof = readBookAuthorIdentity(query.authorIdentity, query.author, currentVersion);
    if (currentProof !== undefined) return query.sourceVersion === currentVersion ? query :
      { ...query, sourceVersion: currentVersion };
    // A proof bound only to the caller's old source hash cannot authorize an
    // author conversion after the registry changed or the source disappeared.
    const unproved = query.authorIdentity === undefined ? query :
      { ...query, authorIdentity: undefined, sourceVersion: currentVersion };
    if (currentVersion === undefined || currentVersion.length === 0) return unproved;
    let data: JsonObject;
    try {
      data = (await this.runtimeOwner.request('search-book.get', { origin: query.sourceId, bookUrl: query.bookId },
        requestOptions(isCurrent))).data;
    } catch (error) {
      if (isCurrent?.() === false) return unproved;
      throw error;
    }
    if (isCurrent?.() === false) return unproved;
    if (revision !== this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision()) {
      throw new Error('书源配置已变更，请重试');
    }
    const raw = data['book'];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return unproved;
    const book = raw as JsonObject;
    if (book['origin'] !== query.sourceId || book['bookUrl'] !== query.bookId ||
      book['name'] !== query.bookName || book['author'] !== query.author) return unproved;
    const acquisition = book['acquisition'];
    if (acquisition === null || typeof acquisition !== 'object' || Array.isArray(acquisition)) return unproved;
    const facts = acquisition as JsonObject;
    if (facts['sourceVersion'] !== currentVersion) return unproved;
    const proof = readBookAuthorIdentity(facts['authorIdentity'], query.author, currentVersion);
    return proof === undefined ? unproved : { ...query, authorIdentity: proof, sourceVersion: currentVersion };
  }

  /** A rule can return another book's detail at the requested URL. Compare
   * resolved metadata before delivering a preview or accepting a shelf write.
   * An existing canonical candidate or the current book supplies the allowed
   * title/author; an unobserved alias cannot authorize changing books. */
  assertAcquiredBook(candidate: SourceSwitchCandidate, session: RemoteReadingSession,
    query: SourceSwitchProbeQuery): void {
    const resolved: SourceSwitchCandidate = { ...candidate, bookName: session.book.title,
      author: session.book.author, authorIdentity: session.book.authorIdentity, sourceVersion: session.sourceVersion };
    const expected: SourceSwitchProbeQuery = { ...query, bookName: candidate.bookName,
      author: candidate.author ?? '', authorIdentity: candidate.authorIdentity, sourceVersion: candidate.sourceVersion };
    if (!matchesCandidateBook(resolved, expected, this.normalizedMatchText) && !matchesCandidateBook(resolved, query, this.normalizedMatchText)) {
      throw new Error('书源返回的书名或作者与当前书籍不一致，已阻止换源');
    }
  }

  /**
   * Legado-compatible first paint: read durable SearchBook rows, hide disabled
   * sources, and retain expired successes with an explicit stale state. No
   * source HTTP is attempted from this path.
   */
  async loadCachedCandidates(
    query: SourceSwitchProbeQuery,
    isCurrent: (() => boolean) | undefined = undefined,
    known: SourceSwitchCandidate[] = [],
    _change: BookAcquisitionChange | undefined = undefined,
  ): Promise<SourceSwitchCandidate[]> {
    validateProbeQuery(query);
    const enabledSources = new Map(await this.loadEnabledSources(isCurrent));
    for (const [id, source] of enabledSources) {
      if ((source.category === 'comic') !== (query.contentKind === 'manga')) enabledSources.delete(id);
    }
    const scope = sourceSwitchCandidateKey(query.sourceId, query.bookId);
    const confirmed = new Set(this.confirmedScope === scope ? this.confirmedCandidates : []);
    const revision = this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision();
    const knownByKey = new Map<string, SourceSwitchCandidate>();
    for (const candidate of known) {
      knownByKey.set(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl), candidate);
    }
    // Core owns the indexed alias closure. Stage a complete, version-consistent
    // relation before replacing the pane; a partial page never means deletion.
    const records = await this.loadRelatedBooks(query, enabledSources, isCurrent);
    if (isCurrent?.() === false) return [];
    const candidates: SourceSwitchCandidate[] = [];
    for (const book of records) {
      const sourceId = requireString(book, 'origin', 'search-book.related');
      const source = enabledSources.get(sourceId);
      confirmed.add(sourceSwitchCandidateKey(sourceId, requireString(book, 'bookUrl', 'search-book.related')));
      if (source !== undefined) {
        const decoded = decodeCachedCandidate(book, query, optionalNumber(book, 'time') ?? 0, source);
        if (!this.admitsCandidate(decoded, query)) continue;
        const previous = knownByKey.get(sourceSwitchCandidateKey(decoded.sourceId, decoded.bookUrl));
        // Preserve an in-memory timing while Core persistence catches up. A
        // source-version mismatch must never display timing from another rule.
        const previousLatency = previous === undefined ? undefined : bookSearchDuration(previous, true);
        candidates.push(previous !== undefined && decoded.latencyMs === undefined &&
          previousLatency !== undefined && previous.sourceVersion === source.sourceVersion ?
          retainSourceSwitchSearchTiming({ ...decoded, latencyMs: previousLatency, latencyKind: 'search',
            latencyMeasuredAt: previous.latencyMeasuredAt }) : decoded);
      }
    }
    const keys = new Set(candidates.map((candidate: SourceSwitchCandidate): string =>
      sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl)));
    // A live Search seed may lead its durable publication. Explicitly missing
    // rows may survive that race; persisted rows outside this relation may not.
    const unpersisted = new Set<string>();
    const extras = known.filter((candidate: SourceSwitchCandidate): boolean =>
      enabledSources.has(query.sourceId) && enabledSources.has(candidate.sourceId) &&
      matchesCandidateBook(candidate, query, this.normalizedMatchText) &&
      !keys.has(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl)));
    for (let start = 0; start < extras.length; start += 128) {
      const batch = extras.slice(start, start + 128);
      const expected = new Set(batch.map((candidate: SourceSwitchCandidate): string =>
        sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl)));
      const result = await this.runtimeOwner.request('search-book.batch.get', { identities: batch.map(
        (candidate: SourceSwitchCandidate): JsonObject => ({ sourceId: candidate.sourceId, bookId: candidate.bookUrl })) },
        requestOptions(isCurrent));
      if (isCurrent?.() === false) return [];
      if (result.data['complete'] !== true || !Array.isArray(result.data['books']) || !Array.isArray(result.data['missing'])) {
        throw new Error('候选身份快照不完整');
      }
      const returned = new Set<string>();
      for (const raw of result.data['books']) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('候选身份无效');
        const row = raw as JsonObject;
        const key = sourceSwitchCandidateKey(requireString(row, 'origin', 'search-book.batch.get'),
          requireString(row, 'bookUrl', 'search-book.batch.get'));
        if (!expected.has(key) || returned.has(key)) throw new Error('候选身份不匹配');
        returned.add(key); confirmed.add(key);
      }
      for (const raw of result.data['missing']) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('候选身份无效');
        const row = raw as JsonObject;
        const key = sourceSwitchCandidateKey(requireString(row, 'sourceId', 'search-book.batch.get'),
          requireString(row, 'bookId', 'search-book.batch.get'));
        if (!expected.has(key) || returned.has(key)) throw new Error('候选身份不匹配');
        returned.add(key); if (!confirmed.has(key)) unpersisted.add(key);
      }
      if (returned.size !== expected.size) throw new Error('候选身份快照缺失');
    }
    for (const candidate of known) {
      const source = enabledSources.get(candidate.sourceId);
      const key = sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl);
      if (source === undefined || keys.has(key) || !unpersisted.has(key)) continue;
      candidates.push({ ...candidate, sourceName: source.sourceName, sourceOrder: source.sourceOrder,
        providerFamily: source.providerFamily,
        acquisitionState: candidate.sourceVersion === source.sourceVersion ? candidate.acquisitionState : 'stale',
        isCurrent: candidate.sourceId === query.sourceId && candidate.bookUrl === query.bookId });
      keys.add(key);
    }
    if (isCurrent?.() === false) return [];
    if (revision !== this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision()) throw new Error('书源配置已变更，请重试');
    this.confirmedScope = scope; this.confirmedCandidates = confirmed;
    return sortCandidates(candidates.map((candidate: SourceSwitchCandidate): SourceSwitchCandidate =>
      this.withSweepTiming(scope, candidate, enabledSources.get(candidate.sourceId)?.sourceVersion)), !this.discoverySamplesCurrent);
  }

  private withSweepTiming(scope: string, candidate: SourceSwitchCandidate, version?: string): SourceSwitchCandidate {
    const sample = this.discoveryScope === scope ?
      this.discoverySamples.get(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl)) : undefined;
    if (sample !== undefined && sample.sourceVersion === version &&
      (this.discoverySamplesCurrent || sample.measuredAt >= (candidate.latencyMeasuredAt ?? 0))) {
      const measured: SourceSwitchCandidate = { ...candidate, latencyMs: sample.latencyMs, latencyKind: 'search',
        latencyMeasuredAt: sample.measuredAt, latencyFromCache: false };
      return this.discoverySamplesCurrent ? measured : retainSourceSwitchSearchTiming(measured);
    }
    return retainSourceSwitchSearchTiming(candidate);
  }

  retainPreviousSearchTimings(): void {
    this.discoverySamplesCurrent = false;
  }

  private async loadRelatedBooks(
    query: SourceSwitchProbeQuery,
    sources: Map<string, SourceSwitchRegistryEntry>,
    isCurrent: (() => boolean) | undefined,
  ): Promise<JsonObject[]> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const records: JsonObject[] = [];
      const identities = new Set<string>();
      const cursors = new Set<string>();
      const versions = new Map<string, string>();
      let snapshot: string | undefined = undefined;
      let relation: string | undefined = undefined;
      let relationRevision: string | undefined = undefined;
      let cursor: string | undefined = undefined;
      try {
        do {
          if (isCurrent?.() === false) return [];
          const params: JsonObject = { identity: { sourceId: query.sourceId, bookId: query.bookId },
            name: query.bookName, author: query.author, limit: 128 };
          // Manga candidates use the source-scoped relation projection. The
          // default relation mode remains strict for novel source switching.
          if (query.contentKind === 'manga') params['mode'] = 'mangaCandidates';
          if (cursor !== undefined) params['cursor'] = cursor;
          const response = await this.runtimeOwner.request('search-book.related', params, requestOptions(isCurrent));
          if (isCurrent?.() === false) return [];
          const data = response.data;
          if (!Array.isArray(data['books']) || data['books'].length > 128 ||
            !Array.isArray(data['sourceVersions']) || typeof data['complete'] !== 'boolean') {
            throw new Error('同书候选快照不完整');
          }
          const observed = requireString(data, 'snapshotRevision', 'search-book.related');
          if (snapshot !== undefined && snapshot !== observed) throw new Error('同书候选快照已变更，请重试');
          snapshot = observed;
          for (const value of data['sourceVersions']) {
            if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('候选书源版本无效');
            const stamp = value as JsonObject;
            const sourceId = requireString(stamp, 'sourceId', 'search-book.related');
            const version = requireString(stamp, 'sourceVersion', 'search-book.related');
            const old = versions.get(sourceId);
            if (old !== undefined && old !== version) throw new Error('候选书源版本已变更');
            const source = sources.get(sourceId);
            if (source !== undefined && (stamp['enabled'] !== true ||
              (source.sourceVersion !== undefined && source.sourceVersion !== version))) throw new Error('书源配置已变更，请重试');
            versions.set(sourceId, version);
          }
          for (const raw of data['books']) {
            if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('同书候选数据无效');
            const book = raw as JsonObject;
            const sourceId = requireString(book, 'origin', 'search-book.related');
            const bookId = requireString(book, 'bookUrl', 'search-book.related');
            const key = sourceSwitchCandidateKey(sourceId, bookId);
            const bookRelation = requireString(book, 'relationKey', 'search-book.related');
            const bookRevision = requireString(book, 'relationRevision', 'search-book.related');
            if (!versions.has(sourceId) || identities.has(key) ||
              (relation !== undefined && (relation !== bookRelation || relationRevision !== bookRevision))) {
              throw new Error('同书候选身份或关系版本不一致');
            }
            identities.add(key); relation = bookRelation; relationRevision = bookRevision;
            records.push(book);
          }
          cursor = data['complete'] === true ? undefined : requireString(data, 'nextCursor', 'search-book.related');
          if (cursor !== undefined) {
            if (cursors.has(cursor) || data['books'].length === 0) throw new Error('同书候选分页未推进');
            cursors.add(cursor);
            await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
          }
        } while (cursor !== undefined);
        return records;
      } catch (error) {
        const failure = error as Record<string, unknown>;
        const details = failure['details'] as Record<string, unknown> | undefined;
        if (attempt === 0 && details?.['reason'] === 'CURSOR_STALE' && isCurrent?.() !== false) continue;
        throw error;
      }
    }
    throw new Error('同书候选快照已过期，请重试');
  }

  /**
   * Explicit refresh discovers missing candidates without deleting successes.
   * Each completed source and existing acquisition publication can update the
   * pane before the sweep ends. Search timing never promotes readability.
   */
  async refreshCandidates(
    query: SourceSwitchProbeQuery,
    isCurrent: (() => boolean) | undefined = undefined,
    onProgress: ((candidates: SourceSwitchCandidate[], sweep?: SourceSwitchSweepProgress) => void) | undefined = undefined,
    initialCandidates: SourceSwitchCandidate[] = [],
    restartSweep: boolean = false,
    notification: SourceSwitchPublicationFlush = new SourceSwitchPublicationFlush(),
  ): Promise<SourceSwitchDiscoveryOutcome> {
    validateProbeQuery(query);
    if (isCurrent?.() === false) return { kind: 'noSources' };
    this.discoveryFlush?.cancel();
    this.discoveryFlush = notification;
    const generation = ++this.discoveryGeneration;
    if (restartSweep) this.discoveryPages.clear();
    const scope = sourceSwitchCandidateKey(query.sourceId, query.bookId);
    this.discoverySamples.clear();
    this.discoverySamplesCurrent = true;
    this.discoveryScope = scope;
    let finished = false;
    const current = (): boolean => !finished && !notification.isRetired() &&
      generation === this.discoveryGeneration && isCurrent?.() !== false;
    const candidateMap = new Map<string, SourceSwitchCandidate>();
    for (const candidate of initialCandidates) {
      if (!this.admitsCandidate(candidate, query)) continue;
      candidateMap.set(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl), candidate);
    }
    let candidates: SourceSwitchCandidate[] = sortCandidates(Array.from(candidateMap.values()));
    let enabledSources: Map<string, SourceSwitchRegistryEntry> | undefined;
    const pendingIdentityKeys = new Set<string>();
    const pendingIdentityValues = new Map<string, { sourceId: string; bookId: string }>();
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    let flushInFlight: Promise<void> = Promise.resolve();
    let queuedFlushes = 0;
    let sweep: SourceSwitchSweepProgress | undefined;

    const publish = (): void => {
      if (!current()) return;
      candidates = sortCandidates(Array.from(candidateMap.values()).map((candidate: SourceSwitchCandidate): SourceSwitchCandidate =>
        this.withSweepTiming(scope, candidate, candidate.sourceVersion)));
      onProgress?.(candidates, sweep);
    };

    const mergeCandidate = (candidate: SourceSwitchCandidate, queueProjection: boolean = true): void => {
      if (!this.admitsCandidate(candidate, query)) return;
      const key = sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl);
      const previous = candidateMap.get(key);
      if (previous === undefined && candidate.acquisitionState === undefined) {
        candidate = { ...candidate, acquisitionState: 'discovered' };
      }
      // Discovery and acquisition updates are partial facts. Preserve fields
      // already proven by the cache when a later event only carries identity
      // or timing, while allowing a newer failure/readability state through.
      candidateMap.set(key, previous === undefined ? candidate : { ...previous, ...candidate,
        acquisitionState: candidate.acquisitionState === undefined ? previous.acquisitionState : candidate.acquisitionState,
        latencyMs: candidate.latencyMs === undefined ? previous.latencyMs : candidate.latencyMs,
        latencyKind: candidate.latencyKind === undefined ? previous.latencyKind : candidate.latencyKind,
        latencyMeasuredAt: candidate.latencyMeasuredAt === undefined ? previous.latencyMeasuredAt : candidate.latencyMeasuredAt,
        searchVariables: candidate.searchVariables === undefined ? previous.searchVariables : candidate.searchVariables,
        authorIdentity: candidate.authorIdentity === undefined ? previous.authorIdentity : candidate.authorIdentity });
      if (queueProjection) {
        pendingIdentityKeys.add(key);
        pendingIdentityValues.set(key, { sourceId: candidate.sourceId, bookId: candidate.bookUrl });
      }
    };

    const mergeIdentities = (identities: { sourceId: string; bookId: string }[]): void => {
      for (const identity of identities) {
        if (typeof identity.sourceId !== 'string' || typeof identity.bookId !== 'string' ||
          identity.sourceId.trim().length === 0 || identity.bookId.trim().length === 0) continue;
        const key = sourceSwitchCandidateKey(identity.sourceId, identity.bookId);
        pendingIdentityKeys.add(key);
        pendingIdentityValues.set(key, { sourceId: identity.sourceId, bookId: identity.bookId });
      }
    };

    // A source sweep can be retired while the debounce timer or a batch RPC is
    // pending. Clear queued identities and release every waiter immediately;
    // the in-flight request still observes requestOptions(current) and is
    // allowed to settle independently.
    notification.onCancel((): void => {
      if (debounceTimer !== undefined) { clearTimeout(debounceTimer); debounceTimer = undefined; }
      pendingIdentityKeys.clear(); pendingIdentityValues.clear();
    });

    const flushDelta = async (): Promise<void> => {
      if (!current() || pendingIdentityKeys.size === 0) return;
      const keys = Array.from(pendingIdentityKeys);
      pendingIdentityKeys.clear();
      if (enabledSources === undefined) enabledSources = new Map(await this.loadEnabledSources(current));
      for (let start = 0; start < keys.length; start += 128) {
        if (!current()) return;
        const batch = keys.slice(start, start + 128);
        const result = await this.runtimeOwner.request('search-book.batch.get', {
          identities: batch.map((key: string): JsonObject => {
            const identity = pendingIdentityValues.get(key);
            if (identity !== undefined) return { sourceId: identity.sourceId, bookId: identity.bookId };
            const candidate = candidateMap.get(key);
            if (candidate !== undefined) return { sourceId: candidate.sourceId, bookId: candidate.bookUrl };
            throw new Error('候选身份索引缺失');
          }),
        }, requestOptions(current));
        if (!current()) return;
        if (result.data['complete'] !== true || !Array.isArray(result.data['books']) ||
          !Array.isArray(result.data['missing'])) throw new Error('候选身份快照不完整');
        const expected = new Set(batch);
        const returned = new Set<string>();
        for (const raw of result.data['books']) {
          if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('候选身份无效');
          const row = raw as JsonObject;
          const sourceId = requireString(row, 'origin', 'search-book.batch.get');
          const bookId = requireString(row, 'bookUrl', 'search-book.batch.get');
          const key = sourceSwitchCandidateKey(sourceId, bookId);
          if (!expected.has(key) || returned.has(key)) throw new Error('候选身份不匹配');
          returned.add(key);
          const source = enabledSources.get(sourceId);
          if (source !== undefined && (source.category === 'comic') === (query.contentKind === 'manga')) mergeCandidate(decodeCachedCandidate(row, query,
            optionalNumber(row, 'time') ?? Date.now(), source), false);
          if (!pendingIdentityKeys.has(key)) pendingIdentityValues.delete(key);
        }
        for (const raw of result.data['missing']) {
          if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('候选身份无效');
          const row = raw as JsonObject;
          const key = sourceSwitchCandidateKey(requireString(row, 'sourceId', 'search-book.batch.get'),
            requireString(row, 'bookId', 'search-book.batch.get'));
          if (!expected.has(key) || returned.has(key)) throw new Error('候选身份不匹配');
          returned.add(key);
          if (!pendingIdentityKeys.has(key)) pendingIdentityValues.delete(key);
        }
        if (returned.size !== expected.size) throw new Error('候选身份快照缺失');
        publish();
      }
    };

    let scheduleFlush: () => void = (): void => {};
    const runFlush = (): void => {
      queuedFlushes += 1;
      flushInFlight = flushInFlight.then(flushDelta).catch((): void => {
        // Partial acquisition failures retain the last known candidate. The
        // final complete relation check remains authoritative for deletion.
      }).finally((): void => {
        queuedFlushes -= 1;
        if (current() && pendingIdentityKeys.size > 0) scheduleFlush();
        notification.changed();
      });
    };

    scheduleFlush = (): void => {
      if (!current() || debounceTimer !== undefined || pendingIdentityKeys.size === 0) return;
      debounceTimer = setTimeout((): void => {
        debounceTimer = undefined;
        runFlush();
      }, 100);
    };

    const awaitFlush = async (): Promise<void> => {
      while (current() && (debounceTimer !== undefined || pendingIdentityKeys.size > 0 || queuedFlushes > 0)) {
        await notification.waitForChange();
      }
      if (!current()) notification.cancel();
    };

    const projectInitial = async (): Promise<void> => {
      const updated = await this.loadCachedCandidates(query, current, initialCandidates);
      if (!current()) return;
      candidateMap.clear();
      for (const candidate of updated) candidateMap.set(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl), candidate);
      candidates = updated;
      onProgress?.(candidates);
    };
    const coordinator = this.runtimeOwner.bookAcquisitions?.();
    const unsubscribe = onProgress === undefined ? undefined : coordinator?.subscribe?.((change: BookAcquisitionChange): void => {
      if (!current() || (!change.reset && change.identities.length === 0)) return;
      if (change.reset) mergeIdentities(Array.from(candidateMap.values()).map((candidate): { sourceId: string; bookId: string } =>
        ({ sourceId: candidate.sourceId, bookId: candidate.bookUrl })));
      mergeIdentities(change.identities);
      publish();
      scheduleFlush();
    });
    try {
      if (!current()) return { kind: 'noSources' };
      await projectInitial();
      const discovery = await this.discoverCandidates(query.sourceId, query.bookId, query.bookName, current, query.contentKind,
        async (discovered: SourceSwitchCandidate[]): Promise<void> => {
          if (!current()) return;
          for (const candidate of discovered) {
            const latency = bookSearchDuration(candidate);
            if (latency !== undefined && candidate.latencyMeasuredAt !== undefined) {
              this.discoverySamples.set(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl), {
                sourceVersion: candidate.sourceVersion, latencyMs: latency, measuredAt: candidate.latencyMeasuredAt });
            }
            mergeCandidate(candidate);
          }
          publish();
          scheduleFlush();
        }, query, (next: SourceSwitchSweepProgress): void => {
          if (!current()) return;
          sweep = next;
          onProgress?.(candidates, sweep);
        });
      if (!current()) return { kind: 'noSources' };
      await awaitFlush();
      if (!current()) return { kind: 'noSources' };
      // One complete relation read at the end owns membership/deletion. A
      // source completion never performs this read, so N source results do not
      // become N full relation scans.
      const finalCandidates = await this.loadCachedCandidates(query, current, Array.from(candidateMap.values()));
      if (!current()) return { kind: 'noSources' };
      candidateMap.clear();
      for (const candidate of finalCandidates) candidateMap.set(sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl), candidate);
      candidates = finalCandidates;
      onProgress?.(candidates, sweep);
      return candidates.length === 0 ? { kind: 'noSources', incompleteSourceCount: discovery.incompleteSourceCount } :
        { kind: 'sources', candidates, incompleteSourceCount: discovery.incompleteSourceCount };
    } catch (error) {
      if (!current()) return { kind: 'noSources' };
      throw error;
    } finally {
      finished = true;
      notification.cancel();
      if (this.discoveryFlush === notification) this.discoveryFlush = undefined;
      unsubscribe?.();
    }
  }

  /**
   * Search each enabled source through the shared `book.search` decoder.
   * Core's multi-source command soft-skips HTTP/parse failures, so a single
   * source search is required to distinguish failures from a valid empty list.
   */
  async discoverCandidates(
    sourceId: string,
    bookId: string,
    keyword: string,
    isCurrent: (() => boolean) | undefined = undefined,
    contentKind: 'text' | 'manga' = 'text',
    onSourceComplete: ((candidates: SourceSwitchCandidate[]) => Promise<void>) | undefined = undefined,
    expectedBook: SourceSwitchProbeQuery | undefined = undefined,
    onSweep: ((progress: SourceSwitchSweepProgress) => void) | undefined = undefined,
  ): Promise<SourceSwitchDiscoveryOutcome> {
    assertNonBlankString(sourceId, 'sourceId');
    assertNonBlankString(bookId, 'bookId');
    assertNonBlankString(keyword, 'keyword');
    const list = await this.runtimeOwner.request(
      'source.list',
      { enabledOnly: true },
      requestOptions(isCurrent),
    );
    if (isCurrent?.() === false) return { kind: 'noSources' };
    const rawSources = list.data['sources'];
    if (!Array.isArray(rawSources)) {
      throw new Error('source.list returned invalid data');
    }
    const sources: SourceSwitchRegistryEntry[] = [];
    for (let sourceOrder = 0; sourceOrder < rawSources.length; sourceOrder += 1) {
      const raw = rawSources[sourceOrder];
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        continue;
      }
      const source = raw as JsonObject;
      if (source['enabled'] !== true) {
        continue;
      }
      const sourceId = optionalString(source, 'sourceId');
      if (sourceId !== undefined && sourceId.length > 0) {
        const sourceName = optionalString(source, 'name');
        const rawBookSource = source['bookSource'];
        let bookSourceType: unknown = undefined;
        let group: string | undefined = undefined;
        if (rawBookSource !== null && typeof rawBookSource === 'object' && !Array.isArray(rawBookSource)) {
          const bookSource = rawBookSource as JsonObject;
          bookSourceType = bookSource['bookSourceType'];
          group = optionalString(bookSource, 'bookSourceGroup');
        }
        const category = classifyReaderSource({ bookSourceType, name: sourceName, group, sourceId,
          baseUrl: optionalString(source, 'baseUrl') });
        if (contentKind === 'manga' ? category !== 'comic' : !readerSourceCategoryIsText(category)) continue;
        const baseUrl = optionalString(source, 'baseUrl');
        sources.push({
          sourceId,
          sourceName: sourceName === undefined || sourceName.trim().length === 0 ? sourceId : sourceName,
          sourceOrder,
          sourceVersion: optionalString(source, 'sourceVersion'),
          category,
          baseUrl,
          providerFamily: sourceSwitchProviderFamilyKey(sourceName, baseUrl),
        });
      }
    }
    if (sources.length === 0) {
      return { kind: 'noSources' };
    }
    const pageScope = JSON.stringify([sourceId, bookId, keyword, contentKind, expectedBook?.author, expectedBook?.sourceVersion]);
    if (this.discoveryPageScope !== pageScope) { this.discoveryPages.clear(); this.discoveryPageScope = pageScope; }
    const progressFor = (source: SourceSwitchRegistryEntry): BookSearchPageProgress => {
      const key = JSON.stringify([source.sourceId, source.sourceVersion]);
      let progress = this.discoveryPages.get(key);
      if (progress === undefined) { progress = new BookSearchPageProgress(); this.discoveryPages.set(key, progress); }
      return progress;
    };
    const activePageKeys = new Set(sources.map((source: SourceSwitchRegistryEntry): string => JSON.stringify([source.sourceId, source.sourceVersion])));
    for (const key of this.discoveryPages.keys()) if (!activePageKeys.has(key)) this.discoveryPages.delete(key);
    const candidates: SourceSwitchCandidate[] = [];
    let domainFailures = 0;
    let sourceFailures = 0;
    const httpStatuses = new Map<number, number>();
    let pending = sources.filter((source: SourceSwitchRegistryEntry): boolean => progressFor(source).state === 'ready' || progressFor(source).state === 'unknown');
    const failed = new Set<string>();
    let checked = sources.length - pending.length;
    onSweep?.({ checked, total: sources.length });
    while (pending.length > 0 && isCurrent?.() !== false) {
    await runBookSourceWorkers(pending, SOURCE_SWITCH_DISCOVERY_CONCURRENCY,
      async (source: SourceSwitchRegistryEntry): Promise<void> => {
        let group: SourceSwitchCandidate[];
        try {
          group = await discoverFromSource(this.runtimeOwner, this.normalizedMatchText, keyword, source, isCurrent, expectedBook, progressFor(source));
        } catch (error) {
          if (isCurrent?.() === false) return;
          failed.add(source.sourceId);
          if (!isDomainResolutionFailure(error)) {
            if (isNetworkEnvironmentFailure(error)) throw error;
            sourceFailures += 1;
            const status = discoveryHttpStatus(error);
            if (status !== undefined) httpStatuses.set(status, (httpStatuses.get(status) ?? 0) + 1);
            return;
          }
          // A failed candidate hostname must not cancel independent sources.
          // Route/proxy configuration failures still stop the shared batch.
          domainFailures += 1;
          return;
        } finally {
          if (isCurrent?.() !== false && (failed.has(source.sourceId) || progressFor(source).state !== 'ready')) {
            onSweep?.({ checked: ++checked, total: sources.length });
          }
        }
        if (isCurrent?.() !== false) {
          candidates.push(...group);
          await onSourceComplete?.(group);
        }
      }, async (): Promise<boolean> => isCurrent?.() !== false);
      pending = sources.filter((source: SourceSwitchRegistryEntry): boolean =>
        !failed.has(source.sourceId) && progressFor(source).state === 'ready');
    }
    if (isCurrent?.() === false) return { kind: 'noSources' };
    const statuses = Array.from(httpStatuses.keys()).sort((left: number, right: number): number => left - right)
      .slice(0, 4).map((status: number): string => `HTTP ${status}：${httpStatuses.get(status)}个`);
    const responseSummary = statuses.length === 0 ? '' : `（${statuses.join('，')}）`;
    if (candidates.length === 0 && domainFailures > 0) {
      throw new Error(domainFailures === sources.length
        ? '本次换源搜索的书源均出现域名解析失败，请稍后重试或调整书源。'
        : `本次换源搜索未找到可用候选，其中${domainFailures}个书源域名解析失败${sourceFailures > 0 ? `，${sourceFailures}个书源请求或规则执行失败${responseSummary}` : ''}，请稍后重试或调整书源。`);
    }
    if (candidates.length === 0 && sourceFailures > 0) {
      throw new Error(`本次换源搜索未找到可用候选，${sourceFailures}个书源请求或规则执行失败${responseSummary}，请重试或调整书源。`);
    }
    candidates.sort((left: SourceSwitchCandidate, right: SourceSwitchCandidate): number =>
      (left.sourceOrder ?? 0) - (right.sourceOrder ?? 0));
    const uniqueCandidates = deduplicateSourceSwitchCandidates(candidates);
    const currentCandidateKey = sourceSwitchCandidateKey(sourceId, bookId);
    for (const candidate of uniqueCandidates) {
      candidate.isCurrent = sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl) === currentCandidateKey;
    }
    return { kind: 'sources', candidates: uniqueCandidates,
      incompleteSourceCount: sources.filter((source: SourceSwitchRegistryEntry): boolean =>
        failed.has(source.sourceId) || progressFor(source).state === 'unknown').length };
  }

  private async loadEnabledSources(
    isCurrent: (() => boolean) | undefined,
  ): Promise<Map<string, SourceSwitchRegistryEntry>> {
    const revision = this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision();
    if (revision !== undefined && this.cachedSourceRevision === revision && this.cachedSources !== undefined) return this.cachedSources;
    const result = await this.runtimeOwner.request(
      'source.list',
      { enabledOnly: true },
      requestOptions(isCurrent),
    );
    const rawSources = result.data['sources'];
    if (!Array.isArray(rawSources)) {
      throw new Error('source.list returned invalid data');
    }
    const sources = new Map<string, SourceSwitchRegistryEntry>();
    const nonReadable = new Set<string>();
    for (let sourceOrder = 0; sourceOrder < rawSources.length; sourceOrder += 1) {
      const raw = rawSources[sourceOrder];
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        continue;
      }
      const source = raw as JsonObject;
      const sourceId = optionalString(source, 'sourceId');
      const sourceVersion = source['sourceVersion'];
      if (sourceVersion !== undefined &&
        (typeof sourceVersion !== 'string' || sourceVersion.trim().length === 0)) continue;
      if (source['enabled'] === true && sourceId !== undefined && sourceId.trim().length > 0) {
        const sourceName = optionalString(source, 'name');
        const rawBookSource = source['bookSource'];
        let bookSourceType: unknown = undefined;
        let group: string | undefined = undefined;
        if (rawBookSource !== null && typeof rawBookSource === 'object' && !Array.isArray(rawBookSource)) {
          const bookSource = rawBookSource as JsonObject;
          bookSourceType = bookSource['bookSourceType'];
          group = optionalString(bookSource, 'bookSourceGroup');
        }
        const category = classifyReaderSource({ bookSourceType, name: sourceName, group, sourceId,
          baseUrl: optionalString(source, 'baseUrl') });
        if (!readerSourceCategoryIsReadable(category)) { nonReadable.add(sourceId); continue; }
        const baseUrl = optionalString(source, 'baseUrl');
        sources.set(sourceId, {
          sourceId,
          sourceName: sourceName === undefined || sourceName.trim().length === 0 ? sourceId : sourceName,
          sourceOrder,
          sourceVersion: optionalString(source, 'sourceVersion'),
          category,
          baseUrl,
          providerFamily: sourceSwitchProviderFamilyKey(sourceName, baseUrl),
        });
      }
    }
    if (revision !== this.runtimeOwner.bookAcquisitions?.().sourceRegistryRevision()) throw new Error('书源配置已变更，请重试');
    this.cachedSourceRevision = revision;
    this.cachedSources = sources;
    this.cachedNonReadableSourceIds = nonReadable;
    return sources;
  }


  async fetchTargetToc(
    sourceId: string,
    bookId: string,
    isCurrent: (() => boolean) | undefined = undefined,
    candidate: SourceSwitchCandidate | undefined = undefined,
  ): Promise<SourceSwitchTargetToc> {
    return fetchTargetToc(this.runtimeOwner, sourceId, bookId, isCurrent, candidate);
  }

  async commitSwitch(
    params: SourceSwitchCommitParams,
    isCurrent: (() => boolean) | undefined = undefined,
    evidence: ReaderWriteEvidence | undefined = undefined,
  ): Promise<SourceSwitchCommitOutcome> {
    return commitSwitch(this.runtimeOwner, params, isCurrent, evidence);
  }

  async rollbackSwitch(
    transactionId: SourceSwitchTransactionId,
    isCurrent: (() => boolean) | undefined = undefined,
    evidence: ReaderWriteEvidence | undefined = undefined,
  ): Promise<SourceSwitchRollbackResult> {
    return rollbackSwitch(this.runtimeOwner, transactionId, isCurrent, evidence);
  }

  async listPendingSwitches(
    isCurrent: (() => boolean) | undefined = undefined,
  ): Promise<PendingSourceSwitch[]> {
    return listPendingSwitches(this.runtimeOwner, isCurrent);
  }

  async queryTransaction(operationId: string, expected?: SourceSwitchCommitParams,
    isCurrent?: () => boolean): Promise<SourceSwitchOperationQuery> {
    return queryTransaction(this.runtimeOwner, operationId, expected, isCurrent);
  }
}
