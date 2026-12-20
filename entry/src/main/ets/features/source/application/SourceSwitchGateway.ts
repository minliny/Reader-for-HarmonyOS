import { BookSearchPageProgress, MAX_REBIND_SEARCH_PAGES, readBookSearchPageReceipt } from '../../../app/library/BookSearchPageProgress';
import { bookAuthorIdentity, readBookAuthorIdentity } from '../../../app/library/BookAuthorMetadata';
import {
  ReaderCoreRequestError,
  isReaderCoreTransactionPendingError,
  type JsonObject,
} from '@reader/core-harmony';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import type { BookAcquisitionChange } from '../../reading/application/BookAcquisitionCoordinator';
import { runBookSourceWorkers, type BookRequestOptions } from '../../../app/BookRequestScheduler';
import { isNetworkEnvironmentFailure } from '../../../common/ErrorMessage';
import { remoteReadingFailureMessageWithDetails } from '../../../common/reading/RemoteReadingContract';
import { decodeBookSearchResult, type SearchSource } from '../../search/application/SearchGateway';
import { bookSearchDuration } from '../../../app/library/BookSearchTiming';
import { decodeSwitchCommitReceipt, decodeSwitchRollbackReceipt, decodeMatchedChapter, decodeShelfBook, optionalString, requireObject } from './SourceWire';
import { acquisitionAttemptFailureCurrent, acquisitionBookFailureCurrent, acquisitionCandidateRank,
  acquisitionReadableCurrent } from '../../../app/library/BookAcquisitionPresentation';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  classifyReaderSource, readerSourceCategoryIsReadable,
} from '../../../common/ReaderSourceCategory';
import {
  buildSourceSwitchCommitParams, type PendingSourceSwitch,
  readSourceSwitchSearchTiming, type RemoteReadingSession, type RemoteReadingBookSeed, type RemoteReadingVariable, retainSourceSwitchSearchTiming,
  SOURCE_SWITCH_CACHE_TTL_MS, SOURCE_SWITCH_DISCOVERY_CONCURRENCY, type SourceSwitchCandidate,
  sourceSwitchCandidateKey, type SourceSwitchCommitOutcome, type SourceSwitchCommitParams,
  type SourceSwitchCommittedOutcome, type SourceSwitchDiscoveryOutcome, sourceSwitchIsAlternative,
  type SourceSwitchNewTocEntry, type SourceSwitchOperationHead, type SourceSwitchOperationQuery,
  type SourceSwitchProbeQuery, type SourceSwitchRegistryEntry, type SourceSwitchRollbackResult,
  type SourceSwitchCachedChapter, type SourceSwitchSweepProgress, type SourceSwitchTarget,
  type SourceSwitchTargetToc, type SourceSwitchTargetTocEntry, type SourceSwitchTransactionId,
  type SourceSwitchTransactionProjection,
  type DiscoverySkippedSource,
} from '../../../common/SourceSwitchContracts';

const SOURCE_SWITCH_PROGRESS_THROTTLE_MS = 150;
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
  type SourceSwitchSweepProgress,
  type SourceSwitchTarget,
  type SourceSwitchTargetToc,
  type SourceSwitchTargetTocEntry,
  type SourceSwitchTransactionId,
  type SourceSwitchTransactionProjection,
  type DiscoverySkippedSource,
};
export class SourceSwitchGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly normalizedMatchText = new Map<string, string>();
  private cachedSources: Map<string, SourceSwitchRegistryEntry> | undefined;
  private cachedNonReadableSourceIds = new Set<string>();
  private cachedSourceRevision: number | undefined;
  private sweepGeneration: number = 0;
  private pageScope: string = '';
  private readonly pages = new Map<string, BookSearchPageProgress>();
  private readonly observedSourceVersions = new Map<string, string>();

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtimeOwner = runtimeOwner;
  }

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
    // A discovery receipt pins pagination, but cannot authorize a switch.
    // An unversioned list row needs the active registry's independent proof.
    if (expectedCandidate !== undefined) {
      const target = sources.get(expectedCandidate.sourceId);
      if (target === undefined || target.category !== expectedCandidate.category ||
        (target.category === 'comic') !== (query.contentKind === 'manga')) {
        throw new Error('候选书源已变更或不可用，请重新查找');
      }
      let liveVersion = target.sourceVersion;
      if (liveVersion === undefined) {
        liveVersion = await this.runtimeOwner.bookAcquisitions().currentSourceVersion(target.sourceId);
        if (isCurrent?.() === false) return query;
        if (revision !== this.runtimeOwner.bookAcquisitions().sourceRegistryRevision()) {
          throw new Error('书源配置已变更，请重试');
        }
      }
      if (liveVersion === undefined || liveVersion.trim().length === 0 || liveVersion !== expectedCandidate.sourceVersion) {
        throw new Error('候选书源已变更或不可用，请重新查找');
      }
    }
    const source = sources.get(query.sourceId);
    if (!query.author.startsWith('@')) return query;
    const currentVersion = source?.sourceVersion;
    const currentProof = readBookAuthorIdentity(query.authorIdentity, query.author, currentVersion);
    if (currentProof !== undefined) return query.sourceVersion === currentVersion ? query :
      this.queryVersion(query, currentVersion, query.authorIdentity);
    // A proof bound only to the caller's old source hash cannot authorize an
    // author conversion after the registry changed or the source disappeared.
    const unproved = query.authorIdentity === undefined ? query :
      this.queryVersion(query, currentVersion);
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
    return proof === undefined ? unproved : this.queryVersion(query, currentVersion, proof);
  }

  /** A rule can return another book's detail at the requested URL. Compare
   * resolved metadata before delivering a preview or accepting a shelf write.
   * An existing canonical candidate or the current book supplies the allowed
   * title/author; an unobserved alias cannot authorize changing books. */
  assertAcquiredBook(candidate: SourceSwitchCandidate, session: RemoteReadingSession,
    query: SourceSwitchProbeQuery): void {
    const resolved: SourceSwitchCandidate = { sourceId: candidate.sourceId, bookUrl: candidate.bookUrl,
      category: candidate.category, bookName: session.book.title, author: session.book.author,
      authorIdentity: session.book.authorIdentity, sourceVersion: session.sourceVersion };
    const expected: SourceSwitchProbeQuery = { sourceId: query.sourceId, bookId: query.bookId, bookName: candidate.bookName,
      author: candidate.author ?? '', authorIdentity: candidate.authorIdentity, sourceVersion: candidate.sourceVersion,
      currentChapterIndex: query.currentChapterIndex, currentChapterTitle: query.currentChapterTitle };
    if (!matchesCandidateBook(resolved, expected, this.normalizedMatchText) && !matchesCandidateBook(resolved, query, this.normalizedMatchText)) {
      throw new Error('书源返回的书名或作者与当前书籍不一致，已阻止换源');
    }
  }

  private queryVersion(query: SourceSwitchProbeQuery, sourceVersion: string | undefined,
    authorIdentity?: SourceSwitchProbeQuery['authorIdentity']): SourceSwitchProbeQuery {
    return { sourceId: query.sourceId, bookId: query.bookId, bookName: query.bookName, author: query.author,
      contentKind: query.contentKind, currentChapterIndex: query.currentChapterIndex,
      currentChapterTitle: query.currentChapterTitle, sourceVersion, authorIdentity };
  }

  async loadCachedCandidates(query: SourceSwitchProbeQuery, current?: () => boolean,
    known: SourceSwitchCandidate[] = [], _change?: BookAcquisitionChange): Promise<SourceSwitchCandidate[]> {
    validateProbeQuery(query);
    const version = this.runtimeOwner.bookAcquisitions().sourceRegistryRevision();
    const sources = new Map(await this.loadEnabledSources(current));
    const matches = new Map<string, SourceSwitchCandidate>();
    const acceptsMedia = (source: SourceSwitchRegistryEntry): boolean =>
      (source.category === 'comic') === (query.contentKind === 'manga');
    for (const row of await this.loadRelatedBooks(query, sources, current)) {
      const source = sources.get(requireString(row, 'origin', 'search-book.related'));
      if (source === undefined || !acceptsMedia(source)) continue;
      const candidate = decodeCachedCandidate(row, query, optionalNumber(row, 'time') ?? 0, source);
      if (this.admitsCandidate(candidate, query)) matches.set(switchKey(candidate), candidate);
    }
    // Live seeds may precede Core publication. A persisted row outside this
    // exact relation is never admitted as a live seed.
    const extra = known.filter((candidate: SourceSwitchCandidate): boolean => {
      const source = sources.get(candidate.sourceId);
      return source !== undefined && acceptsMedia(source) && source.sourceVersion === candidate.sourceVersion &&
        !matches.has(switchKey(candidate)) && this.admitsCandidate(candidate, query);
    });
    const unique = new Map<string, SourceSwitchCandidate>();
    for (const candidate of extra) unique.set(switchKey(candidate), candidate);
    const pending = Array.from(unique.values());
    for (let start = 0; start < pending.length; start += 128) {
      if (current?.() === false) return [];
      const batch = pending.slice(start, start + 128);
      const expected = new Set(batch.map(switchKey));
      const result = await this.runtimeOwner.request('search-book.batch.get', { identities: batch.map(
        (candidate: SourceSwitchCandidate): JsonObject => ({ sourceId: candidate.sourceId, bookId: candidate.bookUrl })) },
        requestOptions(current));
      for (const key of unpersistedKeys(result.data, expected)) {
        const candidate = unique.get(key);
        if (candidate !== undefined) matches.set(key, retainSourceSwitchSearchTiming(candidate));
      }
    }
    if (current?.() === false) return [];
    if (version !== this.runtimeOwner.bookAcquisitions().sourceRegistryRevision()) throw new Error('书源配置已变更，请重试');
    return sortCandidates(Array.from(matches.values()), true);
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
        const reason = error instanceof ReaderCoreRequestError
          ? ((error as { reason?: string }).reason ?? (error.event.error.details?.['reason'] as string | undefined))
          : undefined;
        if (attempt === 0 && reason === 'CURSOR_STALE' && isCurrent?.() !== false) continue;
        throw error;
      }
    }
    throw new Error('同书候选快照已过期，请重试');
  }

  async refreshCandidates(query: SourceSwitchProbeQuery, current?: () => boolean,
    onProgress?: (candidates: SourceSwitchCandidate[], sweep?: SourceSwitchSweepProgress) => void,
    initial: SourceSwitchCandidate[] = [], restart: boolean = false): Promise<SourceSwitchDiscoveryOutcome> {
    validateProbeQuery(query);
    const generation = ++this.sweepGeneration;
    const revision = this.runtimeOwner.bookAcquisitions().sourceRegistryRevision();
    const scope = JSON.stringify([revision, query.sourceId, query.bookId, query.bookName, query.author, query.sourceVersion]);
    if (restart || scope !== this.pageScope) {
      this.pages.clear();
      this.observedSourceVersions.clear();
      this.pageScope = scope;
    }
    const active = (): boolean => generation === this.sweepGeneration && current?.() !== false &&
      revision === this.runtimeOwner.bookAcquisitions().sourceRegistryRevision();
    const sources = Array.from((await this.loadEnabledSources(active)).values()).filter((source: SourceSwitchRegistryEntry): boolean =>
      (source.category === 'comic') === (query.contentKind === 'manga'));
    const candidates = new Map<string, SourceSwitchCandidate>();
    const skipped = new Map<string, DiscoverySkippedSource>();
    const recordSkipped = (sourceId: string, reason?: string, category?: string): void => {
      if (skipped.has(sourceId)) return;
      const entry: { sourceId: string; reason?: string; category?: string } = { sourceId };
      if (reason !== undefined) entry.reason = reason;
      if (category !== undefined) entry.category = category;
      skipped.set(sourceId, entry);
    };
    for (const candidate of initial) {
      if (this.admitsCandidate(candidate, query) && sources.some((source: SourceSwitchRegistryEntry): boolean =>
        source.sourceId === candidate.sourceId && source.sourceVersion === candidate.sourceVersion)) {
        candidates.set(switchKey(candidate), retainSourceSwitchSearchTiming(candidate));
      }
    }
    const progress = (source: SourceSwitchRegistryEntry): BookSearchPageProgress => {
      const key = JSON.stringify([source.sourceId, source.sourceVersion]);
      const previous = this.pages.get(key);
      if (previous !== undefined) return previous;
      const page = new BookSearchPageProgress();
      this.pages.set(key, page);
      return page;
    };
    let pending = sources.filter((source: SourceSwitchRegistryEntry): boolean => progress(source).state === 'ready');
    const failed = new Set<string>();
    let done = sources.length - pending.length;
    let lastProgressAt = Date.now();
    let emittedCandidateHit = candidates.size > 0;
    onProgress?.(sortCandidates(Array.from(candidates.values())), { checked: done, total: sources.length });
    while (pending.length > 0 && active()) {
      await runBookSourceWorkers(pending, SOURCE_SWITCH_DISCOVERY_CONCURRENCY, async (source: SourceSwitchRegistryEntry): Promise<void> => {
        const page = progress(source);
        const beforePage = page.page;
        const observedVersion = source.sourceVersion ?? this.observedSourceVersions.get(source.sourceId);
        const scopedSource: SourceSwitchRegistryEntry = observedVersion === source.sourceVersion
          ? source : { ...source, sourceVersion: observedVersion };
        try {
          const rows = await discoverFromSource(
            this.runtimeOwner, this.normalizedMatchText, query.bookName, scopedSource, active, query, page,
            (version: string): void => {
              if (source.sourceVersion === undefined && !this.observedSourceVersions.has(source.sourceId)) {
                this.observedSourceVersions.set(source.sourceId, version);
              }
            },
          );
          if (!active()) return;
          if (page.state === 'ready' && page.page <= beforePage) {
            page.state = 'unknown';
            page.reason = 'pageNotAdvanced';
          }
          if (page.state === 'unknown') recordSkipped(source.sourceId, page.reason);
          for (const row of rows) {
            row.isCurrent = row.sourceId === query.sourceId && row.bookUrl === query.bookId;
            candidates.set(switchKey(row), row);
          }
        } catch (error) {
          if (!active()) return;
          if (isNetworkEnvironmentFailure(error)) throw error;
          failed.add(source.sourceId);
          const details = discoveryFailureDetails(error);
          recordSkipped(source.sourceId, details.reason, details.category);
        } finally {
          if (active() && (page.state !== 'ready' || failed.has(source.sourceId))) {
            done += 1;
            const now = Date.now();
            const firstHit = !emittedCandidateHit && candidates.size > 0;
            const isFinal = done >= sources.length;
            if (firstHit || isFinal || now - lastProgressAt >= SOURCE_SWITCH_PROGRESS_THROTTLE_MS) {
              lastProgressAt = now;
              if (candidates.size > 0) emittedCandidateHit = true;
              onProgress?.(sortCandidates(Array.from(candidates.values())), { checked: done, total: sources.length });
            }
          }
        }
      }, async (): Promise<boolean> => active());
      pending = pending.filter((source: SourceSwitchRegistryEntry): boolean =>
        !failed.has(source.sourceId) && progress(source).state === 'ready');
    }
    if (!active()) return { kind: 'noSources' };
    const incompleteSourceCount = sources.filter((source: SourceSwitchRegistryEntry): boolean =>
      failed.has(source.sourceId) || progress(source).state === 'unknown').length;
    const skippedSources: DiscoverySkippedSource[] = [];
    for (const source of sources) {
      if (!failed.has(source.sourceId) && progress(source).state !== 'unknown') continue;
      const entry = skipped.get(source.sourceId);
      if (entry !== undefined) skippedSources.push(entry);
      else {
        const retained: { sourceId: string; reason?: string } = { sourceId: source.sourceId };
        const reason = progress(source).reason;
        if (reason !== undefined && reason.length > 0) retained.reason = reason;
        skippedSources.push(retained);
      }
    }
    return { kind: 'sources', candidates: sortCandidates(Array.from(candidates.values())), incompleteSourceCount, skippedSources };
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
        let bookSourceType: unknown = source['bookSourceType'];
        let group: string | undefined = undefined;
        const topLevelGroup = optionalString(source, 'bookSourceGroup');
        if (topLevelGroup !== undefined && topLevelGroup.trim().length > 0) {
          group = topLevelGroup.trim();
        }
        if (rawBookSource !== null && typeof rawBookSource === 'object' && !Array.isArray(rawBookSource)) {
          const bookSource = rawBookSource as JsonObject;
          const nestedType = bookSource['bookSourceType'];
          if (bookSourceType === undefined || bookSourceType === null ||
            (typeof bookSourceType === 'string' && bookSourceType.trim().length === 0)) {
            bookSourceType = nestedType;
          }
          if (group === undefined) {
            const sourceGroup = optionalString(bookSource, 'bookSourceGroup');
            if (sourceGroup !== undefined && sourceGroup.trim().length > 0) {
              group = sourceGroup.trim();
            }
          }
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


  async fetchTargetToc(sourceId: string, bookId: string, isCurrent: () => boolean,
    candidate: SourceSwitchCandidate): Promise<SourceSwitchTargetToc> {
    assertNonBlankString(sourceId, 'sourceId');
    assertNonBlankString(bookId, 'bookId');

    if (candidate.sourceId !== sourceId || candidate.bookUrl !== bookId) {
      throw new Error('source switch candidate identity mismatch');
    }
    // The shared coordinator reconciles the candidate with its durable search row.
    const seed: RemoteReadingBookSeed = { sourceId, bookId, detailUrl: bookId, title: candidate.bookName,
      contentKind: candidate.category === 'comic' ? 'manga' : 'text',
      author: candidate.author ?? '', authorIdentity: candidate.authorIdentity,
      sourceVersion: candidate.sourceVersion, searchVariables: candidate.searchVariables,
      coverUrl: candidate.coverUrl, lastChapter: candidate.latestChapterTitle };
    if (!isCurrent()) throw new Error('source switch aborted');
    const session = await this.runtimeOwner.bookAcquisitions().acquireBook(seed, { isCurrent });
    if (session.identity.sourceId !== sourceId || session.identity.bookId !== bookId) {
      throw new Error('source switch returned a mismatched reading session');
    }
    const variables: JsonObject = {};
    for (const variable of session.continuationVariables) variables[variable.name] = variable.value;
    return { readingSession: session, sourceId, bookId, bookName: session.book.title, author: session.book.author,
      coverUrl: session.book.coverUrl, latestChapterTitle: session.book.lastChapter,
      intro: session.book.intro, kind: session.book.kind,
      tocUrl: session.tocUrl, variables,
      entries: session.entries.map((entry): SourceSwitchTargetTocEntry => {
        const entryVariables: JsonObject = {};
        for (const variable of entry.variables) entryVariables[variable.name] = variable.value;
        return { index: entry.index, title: entry.title, url: entry.url, variables: entryVariables };
      }) };
  }

  async commitSwitch(params: SourceSwitchCommitParams, isCurrent?: () => boolean,
    evidence?: ReaderWriteEvidence, onDispatch?: () => void): Promise<SourceSwitchCommitOutcome> {
    assertNonBlankString(params.from.sourceId, 'from.sourceId');
    assertNonBlankString(params.from.bookId, 'from.bookId');
    assertNonBlankString(params.target.sourceId, 'target.sourceId');
    assertNonBlankString(params.target.bookId, 'target.bookId');
    assertNonBlankString(params.target.title, 'target.title');
    if ((params.operationId === undefined) !== (params.sequence === undefined)) throw new Error('source switch caller identity must be complete');
    if (params.operationId !== undefined && (params.operationId.trim().length === 0 ||
      typeof params.sequence !== 'number' || !Number.isSafeInteger(params.sequence) || params.sequence <= 0)) {
      throw new Error('source switch caller identity is invalid');
    }
    // A durable chapter index remains usable when the old body's processing
    // context is stale and its title cannot be proven. Core owns index matching.
    if (typeof params.currentChapterTitle !== 'string') {
      throw new Error('currentChapterTitle must be a string');
    }
    if (params.newToc.length === 0) {
      throw new Error('source.switch.commit requires a non-empty newToc');
    }
    if (!Number.isSafeInteger(params.currentChapterIndex) || params.currentChapterIndex < 0) {
      throw new Error('source.switch.commit requires a non-negative currentChapterIndex');
    }
    let transactionId: string | undefined = undefined;
    try {
      const result = await this.runtimeOwner.request(
        'source.switch.commit',
        params as unknown as JsonObject,
        evidence === undefined ? requestOptions(isCurrent) : durableRequestOptions(this.runtimeOwner, isCurrent, evidence, onDispatch),
      );
      transactionId = optionalString(result.data, 'transactionId');
      const outcome = decodeSwitchCommitReceipt(result.data, params);
      evidence?.confirmed();
      return outcome;
    } catch (error) {
      const reason = error instanceof ReaderCoreRequestError ? error.event.error.details?.['reason'] : undefined;
      if (error instanceof ReaderCoreRequestError && error.event.error.code === 'BUSY' &&
        (reason === 'caller_pending_busy' || reason === 'legacy_pending_busy') && params.operationId !== undefined &&
        error.event.error.details?.['transactionId'] === params.operationId) {
        evidence?.rejectedBeforeExecution();
        return { status: 'failed', error: '还有换源待处理，请先返回对应书籍确认或撤销', rejectedBeforeExecution: true };
      }
      if (error instanceof ReaderCoreRequestError && error.event.error.code === 'INVALID_PARAMS' &&
        reason === 'caller_sequence_not_next' && params.operationId !== undefined && error.event.error.details?.['transactionId'] === params.operationId) {
        evidence?.rejectedBeforeExecution();
        return { status: 'failed', error: '原换源流水已变更，请重新选择书源', rejectedBeforeExecution: true };
      }
      if (isReaderCoreTransactionPendingError(error)) evidence?.rejectedBeforeExecution();
      const message = remoteReadingFailureMessageWithDetails(error);
      return transactionId === undefined
        ? { status: 'failed', error: message }
        : { status: 'failed', error: message, transactionId };
    }
  }

  /** Pure exact caller-lineage query. expected is the originally fixed full
   * payload; Core owns its SHA-256 comparison and all durable phase proof. */
  async queryTransaction(operationId: string, expected?: SourceSwitchCommitParams,
    isCurrent?: () => boolean): Promise<SourceSwitchOperationQuery> {
    assertNonBlankString(operationId, 'operationId');
    const params: JsonObject = { operationId };
    if (expected !== undefined) params['expected'] = expected as unknown as JsonObject;
    const result = await this.runtimeOwner.request('source.switch.transaction.query', params, requestOptions(isCurrent));
    const rawHead = result.data['head'];
    const head: SourceSwitchOperationHead | undefined = rawHead === null ? undefined : {
      operationId: requireString(requireObject(rawHead, 'source.switch.transaction.query head'), 'operationId', 'source.switch.transaction.query'),
      sequence: requirePositiveSequence(requireObject(rawHead, 'source.switch.transaction.query head'), 'sequence'),
    };
    const raw = result.data['transaction'];
    if (raw === null) return { head };
    const row = requireObject(raw, 'source.switch.transaction.query transaction');
    const sequence = requirePositiveSequence(row, 'sequence');
    const from = requireObject(row['from'], 'source.switch.transaction.query from');
    const target = requireObject(row['target'], 'source.switch.transaction.query target');
    const phase = row['phase'];
    const fingerprint = requireString(row, 'payloadFingerprint', 'source.switch.transaction.query');
    if (row['operationId'] !== operationId || !/^[0-9a-f]{64}$/.test(fingerprint) ||
      (phase !== 'pending' && phase !== 'finalized' && phase !== 'rolledBack') ||
      head === undefined || head.sequence < sequence ||
      (head.sequence === sequence && head.operationId !== operationId)) {
      throw new Error('source.switch.transaction.query returned invalid exact lineage');
    }
    const commit = requireObject(row['commit'], 'source.switch.transaction.query commit');
    const book = decodeShelfBook(commit['book']);
    const matchedChapter = decodeMatchedChapter(commit['matchedChapter']);
    const fromIdentity = { sourceId: requireString(from, 'sourceId', 'source.switch.transaction.query'),
      bookId: requireString(from, 'bookId', 'source.switch.transaction.query') };
    const targetIdentity = { sourceId: requireString(target, 'sourceId', 'source.switch.transaction.query'),
      bookId: requireString(target, 'bookId', 'source.switch.transaction.query') };
    if (commit['transactionId'] !== operationId || book.sourceId !== targetIdentity.sourceId || book.bookId !== targetIdentity.bookId ||
      (expected !== undefined && (expected.operationId !== operationId || expected.sequence !== sequence ||
        expected.from.sourceId !== fromIdentity.sourceId || expected.from.bookId !== fromIdentity.bookId ||
        expected.target.sourceId !== targetIdentity.sourceId || expected.target.bookId !== targetIdentity.bookId ||
        !expected.newToc.some((entry): boolean => entry.chapterId === matchedChapter.chapterId &&
          entry.chapterTitle === matchedChapter.chapterTitle && entry.chapterUrl === matchedChapter.chapterUrl && entry.order === matchedChapter.order)))) {
      throw new Error('source.switch.transaction.query returned mismatched exact payload');
    }
    const restoredBook = phase === 'rolledBack' ? decodeShelfBook(row['restoredBook']) : undefined;
    if (restoredBook !== undefined && (restoredBook.sourceId !== fromIdentity.sourceId || restoredBook.bookId !== fromIdentity.bookId)) {
      throw new Error('source.switch.transaction.query returned another restored identity');
    }
    return { head, transaction: { operationId, sequence, payloadFingerprint: fingerprint, from: fromIdentity,
      target: targetIdentity, phase, commit: { status: 'success', transactionId: operationId, book, matchedChapter }, restoredBook } };
  }
}

function switchKey(candidate: SourceSwitchCandidate): string { return sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl); }
function unpersistedKeys(data: JsonObject, expected: Set<string>): string[] {
  const books = data['books'], missing = data['missing'];
  if (data['complete'] !== true || !Array.isArray(books) || !Array.isArray(missing)) throw new Error('候选身份快照不完整');
  const take = (raw: unknown, sourceKey: string, bookKey: string): string => {
    const row = requireObject(raw, 'search-book.batch.get');
    const key = sourceSwitchCandidateKey(requireString(row, sourceKey, 'search-book.batch.get'),
      requireString(row, bookKey, 'search-book.batch.get'));
    if (!expected.delete(key)) throw new Error('候选身份不匹配');
    return key;
  };
  for (const row of books) take(row, 'origin', 'bookUrl');
  const keys = missing.map((row: unknown): string => take(row, 'sourceId', 'bookId'));
  if (expected.size > 0) throw new Error('候选身份快照缺失');
  return keys;
}

/**
 * Compensates a previous commit via its opaque durable transaction id.
 * Finalized or stale transactions are rejected without overwriting progress.
 */
export async function rollbackSwitch(
  runtimeOwner: ReaderRuntimeOwner,
  transactionId: SourceSwitchTransactionId,
  isCurrent: (() => boolean) | undefined = undefined,
  evidence: ReaderWriteEvidence | undefined = undefined,
): Promise<SourceSwitchRollbackResult> {
  assertNonBlankString(transactionId, 'transactionId');
  const result = await runtimeOwner.request(
    'source.switch.rollback',
    { transactionId },
    evidence === undefined ? requestOptions(isCurrent) : durableRequestOptions(runtimeOwner, isCurrent, evidence),
  );
  const outcome = decodeSwitchRollbackReceipt(result.data, transactionId);
  evidence?.confirmed();
  return outcome;
}

/**
 * Reads Core's opaque pending-transaction projection for lifecycle
 * reconciliation. Harmony receives only the exact from/target identities
 * and transaction id; the durable journal remains owned by Core.
 */
export async function listPendingSwitches(
  runtimeOwner: ReaderRuntimeOwner,
  isCurrent: (() => boolean) | undefined = undefined,
): Promise<PendingSourceSwitch[]> {
  const result = await runtimeOwner.request(
    'source.switch.pending.list',
    {},
    requestOptions(isCurrent),
  );
  const rawPending = result.data['pending'];
  if (!Array.isArray(rawPending)) {
    throw new Error('source.switch.pending.list returned invalid pending');
  }
  const pending: PendingSourceSwitch[] = [];
  const transactionIds = new Set<string>();
  for (const value of rawPending) {
    const row = requireObject(value, 'source.switch.pending.list row');
    const transactionId = requireString(row, 'transactionId', 'source.switch.pending.list');
    if (row['phase'] !== 'pending' || transactionIds.has(transactionId)) {
      throw new Error('source.switch.pending.list returned an invalid transaction row');
    }
    const from = requireObject(row['from'], 'source.switch.pending.list from');
    const target = requireObject(row['target'], 'source.switch.pending.list target');
    transactionIds.add(transactionId);
    pending.push({
      transactionId,
      fromSourceId: requireString(from, 'sourceId', 'source.switch.pending.list from'),
      fromBookId: requireString(from, 'bookId', 'source.switch.pending.list from'),
      targetSourceId: requireString(target, 'sourceId', 'source.switch.pending.list target'),
      targetBookId: requireString(target, 'bookId', 'source.switch.pending.list target'),
    });
  }
  return pending;
}


export async function discoverFromSource(
  runtimeOwner: ReaderRuntimeOwner,
  normalizedMatchText: Map<string, string>,
  keyword: string,
  source: SourceSwitchRegistryEntry,
  isCurrent: (() => boolean) | undefined,
  expectedBook: SourceSwitchProbeQuery | undefined,
  progress: BookSearchPageProgress = new BookSearchPageProgress(),
  onObservedVersion?: (version: string) => void,
): Promise<SourceSwitchCandidate[]> {
  if (isCurrent?.() === false || progress.state !== 'ready') return [];
  if (!Number.isSafeInteger(progress.page) || progress.page < 1) {
    progress.state = 'unknown';
    progress.reason = 'invalidPage';
    return [];
  }
  const startedAt = Date.now();
  const negotiated = runtimeOwner.supportsCoreCapability?.('book.search.page-receipt.v1') === true;
  const params: JsonObject = { sourceId: source.sourceId, keyword, page: progress.page };
  if (negotiated) { params['pageReceipt'] = true; if (source.sourceVersion !== undefined) params['expectedSourceVersion'] = source.sourceVersion; }
  const result = await runtimeOwner.request(
    'book.search', params,
    requestOptions(isCurrent),
  );
  if (isCurrent?.() === false) return [];
  const responseQuery = result.data['query'] ?? result.data['keyword'];
  if (typeof responseQuery === 'string' && responseQuery !== keyword) {
    throw new Error('book.search returned a mismatched query');
  }
  const responsePage = result.data['requestedPage'] ?? result.data['page'];
  if (typeof responsePage === 'number' && responsePage !== progress.page) {
    throw new Error('book.search returned a mismatched page');
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const measuredAt = Date.now();
  if (result.data['sourceId'] !== source.sourceId) throw new Error('book.search returned a mismatched sourceId');
  const returnedVersion = result.data['sourceVersion'];
  if (returnedVersion !== undefined && (typeof returnedVersion !== 'string' || returnedVersion.length === 0 ||
    (source.sourceVersion !== undefined && returnedVersion !== source.sourceVersion))) {
    throw new Error('book.search returned a mismatched sourceVersion');
  }
  const expectedVersion = source.sourceVersion ?? (typeof returnedVersion === 'string' ? returnedVersion : undefined);
  const receipt = negotiated ? readBookSearchPageReceipt(result.data['pageReceipt'], source.sourceId, expectedVersion, keyword, progress.page) : undefined;
  const effectiveVersion = expectedVersion ?? receipt?.sourceVersion;
  const decoded = await decodeDiscoveryCandidates(result.data, source, effectiveVersion, isCurrent);
  if (isCurrent?.() === false) return [];
  progress.accept(receipt, decoded.map((candidate: SourceSwitchCandidate): string => candidate.bookUrl));
  if (effectiveVersion !== undefined) onObservedVersion?.(effectiveVersion);
  if (decoded.length === 0 && progress.state === 'ready') {
    progress.state = 'unknown';
    progress.reason = 'emptyPage';
  }
  const candidates = decoded.filter((candidate): boolean =>
    expectedBook !== undefined ? matchesCandidateBook(candidate, expectedBook, normalizedMatchText) :
      normalizeBookName(candidate.bookName, normalizedMatchText) === normalizeBookName(keyword, normalizedMatchText));
  for (const candidate of candidates) {
    candidate.latencyMs = latencyMs;
    candidate.latencyKind = 'search';
    candidate.latencyMeasuredAt = measuredAt;
  }
  if (candidates.length > 0) progress.state = 'satisfied';
  else if (progress.state === 'ready' && progress.page > MAX_REBIND_SEARCH_PAGES) {
    progress.state = 'unknown';
    progress.reason = 'pageLimit';
  }
  for (const candidate of candidates) {
    await persistSearchTiming(runtimeOwner, candidate, candidate.sourceVersion, latencyMs, measuredAt, isCurrent);
  }
  return candidates;
}

async function persistSearchTiming(
  runtimeOwner: ReaderRuntimeOwner,
  candidate: SourceSwitchCandidate,
  sourceVersion: string | undefined,
  latencyMs: number,
  measuredAt: number,
  isCurrent: (() => boolean) | undefined,
): Promise<void> {
  if (sourceVersion === undefined || sourceVersion.trim().length === 0 || isCurrent?.() === false) return;
  try {
    await runtimeOwner.request('search-book.put', {
      bookUrl: candidate.bookUrl,
      origin: candidate.sourceId,
      acquisition: {
        schemaVersion: 2,
        sourceVersion,
        stage: 'search',
        checkedAt: measuredAt,
        searchTiming: { kind: 'search', sourceVersion, durationMs: latencyMs, measuredAt },
      },
    }, requestOptions(isCurrent));
  } catch (_error) {
    // Timing is an enrichment. Discovery remains usable when Core is an
    // older build, a legacy row is missing, or persistence is unavailable.
  }
}

async function decodeDiscoveryCandidates(
  data: JsonObject,
  source: SourceSwitchRegistryEntry,
  version: string | undefined,
  isCurrent: (() => boolean) | undefined,
): Promise<SourceSwitchCandidate[]> {
  if ((source.category === 'comic' && data['contentKind'] !== 'manga') ||
    (source.category === 'novel' && data['contentKind'] !== undefined && data['contentKind'] !== 'text')) {
    throw new Error('book.search returned a mismatched contentKind');
  }
  const rawCandidates = data['books'];
  if (!Array.isArray(rawCandidates)) {
    throw new Error('book.search returned invalid books');
  }
  const searchSource: SearchSource = { sourceId: source.sourceId, name: source.sourceName,
    enabled: true, category: source.category, baseUrl: source.baseUrl, sourceVersion: version };
  const candidates: SourceSwitchCandidate[] = [];
  let discarded = 0;
  let processed = 0;
  for (const raw of rawCandidates) {
    if (++processed % 32 === 0) {
      await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
      if (isCurrent?.() === false) return [];
    }
    try {
      const book = decodeBookSearchResult(raw, searchSource, { searchRequestId: `source-switch-${source.sourceId}`,
        bookSourceUrl: source.baseUrl ?? source.sourceId, sourceRuleVersion: version ?? '' });
      candidates.push({
        sourceId: book.sourceId,
        sourceName: source.sourceName,
        category: source.category,
        sourceOrder: source.sourceOrder,
        sourceVersion: version,
        providerFamily: source.providerFamily,
        bookUrl: book.bookId,
        bookName: book.title,
        author: book.author,
        authorIdentity: book.authorIdentity,
        coverUrl: book.coverUrl,
        latestChapterTitle: book.latestChapterTitle,
        searchVariables: book.variables,
      });
    } catch (_error) {
      discarded += 1;
    }
  }
  if (candidates.length === 0 && discarded > 0) throw new Error('book.search returned invalid books');
  return candidates;
}
export function requirePositiveSequence(row: JsonObject, key: string): number {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('source switch sequence is invalid');
  return value;
}

export function requestOptions(isCurrent: (() => boolean) | undefined): BookRequestOptions {
  return isCurrent === undefined ? {} : { canDispatch: isCurrent, shouldCancel: (): boolean => !isCurrent() };
}

export function durableRequestOptions(runtimeOwner: ReaderRuntimeOwner, isCurrent: (() => boolean) | undefined,
  evidence: ReaderWriteEvidence, onDispatch?: () => void): BookRequestOptions {
  // Runtime checks these after startup, immediately before the real SDK send.
  // shouldCancel is deliberately absent: UI retirement cannot cancel an
  // accepted storage transaction or discard its late exact ACK.
  const admitted = (): boolean => ReaderRuntimeOwner.isCurrent(runtimeOwner) && isCurrent?.() !== false;
  return { canContinue: admitted, canDispatch: admitted, onDispatch: (): void => { evidence.dispatched(); onDispatch?.(); } };
}

export function optionalNumber(value: JsonObject, key: string): number | undefined {
  const candidate = value[key];
  if (candidate === undefined || candidate === null) {
    return undefined;
  }
  if (typeof candidate !== 'number') {
    throw new Error(`source.switch protocol returned invalid ${key}`);
  }
  return candidate;
}

export function requireString(value: JsonObject, key: string, command: string): string {
  const candidate = value[key];
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    throw new Error(`${command} returned an invalid ${key}`);
  }
  return candidate;
}

export function matchesCandidateBook(
  candidate: SourceSwitchCandidate,
  query: SourceSwitchProbeQuery,
  normalizedMatchText: Map<string, string>,
): boolean {
  return normalizeBookName(candidate.bookName, normalizedMatchText) === normalizeBookName(query.bookName, normalizedMatchText) &&
    bookAuthorIdentity(candidate.author ?? '', candidate.authorIdentity, candidate.sourceVersion) ===
      bookAuthorIdentity(query.author, query.authorIdentity, query.sourceVersion);
}

export function decodeCachedCandidate(
  book: JsonObject,
  query: SourceSwitchProbeQuery,
  checkedAt: number,
  source: SourceSwitchRegistryEntry,
): SourceSwitchCandidate {
  const sourceId = requireString(book, 'origin', 'search-book.related');
  const bookUrl = requireString(book, 'bookUrl', 'search-book.related');
  const bookName = requireString(book, 'name', 'search-book.related');
  const candidate: SourceSwitchCandidate = {
    sourceId,
    sourceName: source.sourceName,
    category: source.category,
    sourceOrder: source.sourceOrder,
    providerFamily: source.providerFamily,
    bookUrl,
    bookName,
    checkedAt,
    isCurrent: sourceSwitchCandidateKey(sourceId, bookUrl) ===
      sourceSwitchCandidateKey(query.sourceId, query.bookId),
  };
  const facts = book['acquisition'] as JsonObject | undefined;
  const version = facts === undefined ? undefined : optionalString(facts, 'sourceVersion');
  candidate.sourceVersion = version;
  const timing = readSourceSwitchSearchTiming(facts, source.sourceVersion);
  if (timing !== undefined) {
    candidate.latencyMs = timing.latencyMs;
    candidate.latencyKind = 'search';
    candidate.latencyMeasuredAt = timing.latencyMeasuredAt;
  }
  const catalogAt = facts === undefined ? checkedAt : optionalNumber(facts, 'catalogAt') ?? checkedAt;
  const stale = catalogAt <= 0 || Date.now() < catalogAt || Date.now() - catalogAt >= SOURCE_SWITCH_CACHE_TTL_MS ||
    facts?.['stale'] === true || (source.sourceVersion !== undefined && version !== source.sourceVersion);
  const failure = facts?.['failure'] as JsonObject | undefined;
  const rank = acquisitionCandidateRank(facts, source.sourceVersion ?? '');
  const unconfirmedFailure = acquisitionAttemptFailureCurrent(facts, source.sourceVersion ?? '') && rank !== 3;
  candidate.acquisitionState = stale ? 'stale' : rank === 3 ? 'failed' : unconfirmedFailure ? 'attemptFailed' : rank === 0 ? 'readable' :
    rank === 1 ? 'catalogReady' : 'discovered';
  candidate.verifiedChapterUrl = acquisitionReadableCurrent(facts, source.sourceVersion ?? '') && facts !== undefined ?
    optionalString(facts, 'readableChapterUrl') : undefined;
  candidate.acquisitionMessage = acquisitionBookFailureCurrent(facts, source.sourceVersion ?? '') && failure !== undefined ?
    optionalString(failure, 'message') : unconfirmedFailure ? '上次读取失败' : undefined;
  const variable = optionalString(book, 'variable');
  if (variable !== undefined) {
    try {
      const parsed = JSON.parse(variable) as JsonObject;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const variables: RemoteReadingVariable[] = [];
        for (const name of Object.keys(parsed)) {
          if (typeof parsed[name] !== 'string') throw new Error('候选续传变量无效');
          variables.push({ name, value: parsed[name] as string });
        }
        candidate.searchVariables = variables;
      }
    } catch (_error) { /* Legacy invalid variable JSON cannot authorize a request context. */ }
  }
  const author = optionalString(book, 'author');
  const coverUrl = optionalString(book, 'coverUrl');
  const latestChapterTitle = optionalString(book, 'latestChapterTitle');
  const chapterWordCount = optionalNumber(book, 'chapterWordCount');
  const cachedChapter = parseCachedChapter(optionalString(book, 'chapterWordCountText'));
  if (author !== undefined && author.length > 0) {
    candidate.author = author;
    candidate.authorIdentity = readBookAuthorIdentity(facts?.['authorIdentity'], author, source.sourceVersion);
  }
  if (coverUrl !== undefined && coverUrl.length > 0) {
    candidate.coverUrl = coverUrl;
  }
  if (latestChapterTitle !== undefined && latestChapterTitle.length > 0) {
    candidate.latestChapterTitle = latestChapterTitle;
  }
  if (chapterWordCount !== undefined && chapterWordCount >= 0) {
    candidate.chapterWordCount = chapterWordCount;
  }
  if (cachedChapter !== undefined) {
    candidate.currentChapterTitle = cachedChapter.title;
    if (cachedChapter.index !== undefined) {
      candidate.currentChapterIndex = cachedChapter.index;
    }
  }
  return retainSourceSwitchSearchTiming(candidate);
}

export function parseCachedChapter(value: string | undefined): SourceSwitchCachedChapter | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }
  const firstLine = value.split('\n')[0].trim();
  const match = /^\[(\d+)]\s*(.*)$/.exec(firstLine);
  if (match === null) {
    return { title: firstLine };
  }
  const oneBasedIndex = Number(match[1]);
  const title = match[2].trim();
  if (!Number.isInteger(oneBasedIndex) || oneBasedIndex <= 0 || title.length === 0) {
    return { title: firstLine };
  }
  return { title, index: oneBasedIndex - 1 };
}

interface DiscoveryFailureDetails {
  reason?: string;
  category?: string;
}

/** Reads only Core's own structured reason/category without rewriting them. */
function discoveryFailureDetails(error: unknown): DiscoveryFailureDetails {
  if (error === null || typeof error !== 'object') return {};
  const raw = error as { event?: { error?: { details?: unknown } }; details?: unknown };
  const value = raw.event?.error?.details ?? raw.details;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  const details = value as JsonObject;
  const result: DiscoveryFailureDetails = {};
  const reason = details['reason'];
  const category = details['category'];
  if (typeof reason === 'string') result.reason = reason;
  if (typeof category === 'string') result.category = category;
  return result;
}

export function sortCandidates(candidates: SourceSwitchCandidate[], allowCachedLatency: boolean = false): SourceSwitchCandidate[] {
  return candidates.slice().sort((left: SourceSwitchCandidate, right: SourceSwitchCandidate): number => {
    const leftLatency = bookSearchDuration(left, allowCachedLatency) ?? Number.POSITIVE_INFINITY;
    const rightLatency = bookSearchDuration(right, allowCachedLatency) ?? Number.POSITIVE_INFINITY;
    if (leftLatency !== rightLatency) return leftLatency < rightLatency ? -1 : 1;
    const order = (left.sourceOrder ?? 0) - (right.sourceOrder ?? 0);
    if (order !== 0) {
      return order;
    }
    const leftKey = sourceSwitchCandidateKey(left.sourceId, left.bookUrl);
    const rightKey = sourceSwitchCandidateKey(right.sourceId, right.bookUrl);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
}

export function normalizeBookName(value: string, normalizedMatchText: Map<string, string>): string {
  const cached = normalizedMatchText.get(value);
  if (cached !== undefined) return cached;
  const normalized = value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  if (value.length <= 2048) {
    if (normalizedMatchText.size >= 2048) {
      for (const oldest of normalizedMatchText.keys()) { normalizedMatchText.delete(oldest); break; }
    }
    normalizedMatchText.set(value, normalized);
  }
  return normalized;
}

export function validateProbeQuery(query: SourceSwitchProbeQuery): void {
  assertNonBlankString(query.sourceId, 'sourceId');
  assertNonBlankString(query.bookId, 'bookId');
  assertNonBlankString(query.bookName, 'bookName');

  if (!Number.isInteger(query.currentChapterIndex) || query.currentChapterIndex < 0) {
    throw new Error('currentChapterIndex must be a non-negative integer');
  }
}

export function assertNonBlankString(value: string, field: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-blank string`);
  }
}
