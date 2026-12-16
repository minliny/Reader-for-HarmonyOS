import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../../app/BookRequestScheduler';
import { bookTitleAuthorKey, readBookAuthorIdentity } from '../../../app/library/BookAuthorMetadata';
import { readBookSearchPageReceipt, type BookSearchPageReceipt } from '../../../app/library/BookSearchPageProgress';
import { coreHttpResponseStatus, errorMessageOf, httpTransportFailureSummary } from '../../../common/ErrorMessage';
import { classifyReaderSource, readerMediaIdentity, readerSourceCategoryIsReadable } from '../../../common/ReaderSourceCategory';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { searchBookKey, type SearchBook, type SearchBookVariable, type SearchSource } from '../../../common/SearchContracts';

export type { SearchBook, SearchBookVariable, SearchSource, SearchSourceHealth } from '../../../common/SearchContracts';

export interface SearchCore {
  request(method: string, params: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent>;
  supportsCoreCapability?(name: string): boolean;
  visibilityChanged?(): void;
  bookAcquisitions?(): { visibilityChanged(): void };
}

export interface SearchHistory { keywords: string[]; count: number; }
export type SearchWorkCompletion = 'received-results' | 'decoded-results' | 'unverified' | 'other';
export interface SearchOutcome {
  ok: boolean;
  results: SearchBook[];
  pageReceipt?: BookSearchPageReceipt;
  error?: string;
  httpStatus?: number;
  transportFailure?: boolean;
  obsoleteCompletion?: SearchWorkCompletion;
}

interface SearchBookIdentity { searchRequestId: string; bookSourceUrl: string; sourceRuleVersion: string; }
type SearchGuard = () => boolean;

function objectField(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
}
function stringField(row: JsonObject, key: string): string | undefined {
  const value = row[key];
  return typeof value === 'string' ? value : undefined;
}
function nonEmpty(row: JsonObject, key: string): string {
  const value = stringField(row, key);
  if (value === undefined || value.trim().length === 0) throw new Error(`invalid Core field ${key}`);
  return value;
}
function currentOptions(current?: SearchGuard, canDispatch?: SearchGuard, timeoutMs?: number): BookRequestOptions {
  const dispatch = canDispatch === undefined ? current :
    current === undefined ? canDispatch : (): boolean => current() && canDispatch();
  return {
    shouldCancel: current === undefined ? undefined : (): boolean => !current(),
    canContinue: current,
    canDispatch: dispatch,
    timeoutMs,
  };
}

export function decodeBookSearchResult(value: unknown, source: SearchSource, identity: SearchBookIdentity): SearchBook {
  const row = objectField(value);
  if (row === undefined) throw new Error('invalid Core search book');
  const bookId = nonEmpty(row, 'bookId'), title = nonEmpty(row, 'title'), author = stringField(row, 'author') ?? '';
  const category = source.category ?? 'novel';
  const authorIdentity = readBookAuthorIdentity(row['authorIdentity'], author, identity.sourceRuleVersion);
  const rawVariables = objectField(row['variables']);
  if (row['variables'] !== undefined && rawVariables === undefined) throw new Error('invalid Core search variables');
  const variables: SearchBookVariable[] = [];
  if (rawVariables !== undefined) {
    for (const name of Object.keys(rawVariables).sort()) {
      const value = stringField(rawVariables, name);
      if (value === undefined) throw new Error('invalid Core search variable');
      variables.push({ name, value });
    }
  }
  const rawDetailUrl = stringField(row, 'detailUrl')?.trim();
  const detailUrl = rawDetailUrl !== undefined && rawDetailUrl.length > 0 ? rawDetailUrl : bookId;
  const acquisition = objectField(row['acquisition']);
  return {
    sourceId: source.sourceId, sourceName: source.name, bookSourceUrl: identity.bookSourceUrl,
    bookId, detailUrl, searchRequestId: identity.searchRequestId, sourceRuleVersion: identity.sourceRuleVersion,
    category, title, author, authorIdentity, variables, intro: stringField(row, 'intro'), kind: stringField(row, 'kind'),
    coverUrl: stringField(row, 'coverUrl'), latestChapterTitle: stringField(row, 'lastChapter'),
    groupKey: readerMediaIdentity(category === 'comic', bookTitleAuthorKey(title, author, authorIdentity, identity.sourceRuleVersion)),
    acquisition: acquisition?.['sourceVersion'] === identity.sourceRuleVersion ? acquisition : undefined,
  };
}

/** Search RPCs own wire decoding. Every remote hit comes from the requested source and page. */
export class SearchGateway {
  private readonly core: SearchCore;
  constructor(core: SearchCore) { this.core = core; }

  async loadSources(): Promise<SearchSource[]> {
    const params: JsonObject = {};
    if (this.core.supportsCoreCapability?.('source.list.summary.v1') === true) params['includeBookSource'] = false;
    const data = (await this.core.request('source.list', params)).data;
    const rows = data['sources'];
    if (!Array.isArray(rows)) throw new Error('invalid Core source list');
    return rows.map((raw: unknown): SearchSource => {
      const row = objectField(raw);
      if (row === undefined || typeof row['enabled'] !== 'boolean') throw new Error('invalid Core source');
      const sourceId = nonEmpty(row, 'sourceId'), name = nonEmpty(row, 'name');
      const legacy = objectField(row['bookSource']);
      const group = (stringField(row, 'bookSourceGroup') ??
        (legacy === undefined ? undefined : stringField(legacy, 'bookSourceGroup')))?.trim();
      const baseUrl = stringField(row, 'baseUrl');
      return { sourceId, name, enabled: row['enabled'] as boolean, baseUrl, group,
        sourceVersion: stringField(row, 'sourceVersion'),
        category: classifyReaderSource({ sourceId, name, group, baseUrl, bookSourceType: row['bookSourceType'] ?? legacy?.['bookSourceType'] }) };
    });
  }

  async loadHistory(): Promise<SearchHistory> {
    const data = (await this.core.request('search.history.list', {})).data;
    const words = data['keywords'], count = data['count'];
    if (!Array.isArray(words) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 ||
      words.some((word: unknown): boolean => typeof word !== 'string' || word.trim().length === 0)) {
      throw new Error('invalid Core search history');
    }
    return { keywords: words as string[], count };
  }

  async addHistory(keyword: string): Promise<void> { await this.core.request('search.history.add', { keyword }); }
  async clearHistory(): Promise<void> { await this.core.request('search.history.clear', {}); }
  async deleteHistory(word: string): Promise<void> {
    const data = (await this.core.request('search-keyword.delete', { word })).data;
    if (data['word'] !== word || typeof data['deleted'] !== 'boolean') throw new Error('invalid Core keyword deletion');
  }

  async searchBySource(source: SearchSource, keyword: string, current?: SearchGuard, requestId?: string,
    canDispatch?: SearchGuard, page: number = 1): Promise<SearchOutcome> {
    const category = source.category ?? 'novel';
    const failure: SearchOutcome = { ok: false, results: [] };
    if (keyword.trim().length === 0 || !readerSourceCategoryIsReadable(category) || !Number.isSafeInteger(page) || page < 1) {
      failure.error = 'invalid search request';
      return failure;
    }
    const negotiated = this.core.supportsCoreCapability?.('book.search.page-receipt.v1') === true;
    const params: JsonObject = { sourceId: source.sourceId, keyword, page };
    if (negotiated) {
      params['pageReceipt'] = true;
      if (source.sourceVersion !== undefined) params['expectedSourceVersion'] = source.sourceVersion;
    }
    try {
      const data = (await this.core.request('book.search', params, currentOptions(current, canDispatch, 10000))).data;
      const version = data['sourceVersion'];
      if (data['sourceId'] !== source.sourceId || (version !== undefined &&
        (typeof version !== 'string' || version.length === 0 || (source.sourceVersion !== undefined && version !== source.sourceVersion)))) {
        throw new Error('Core search source identity changed');
      }
      const rawBooks = data['books'];
      const contentKind = data['contentKind'];
      const validComicKind = contentKind === 'manga' ||
        (contentKind === undefined && Array.isArray(rawBooks) && rawBooks.length === 0);
      if (!Array.isArray(rawBooks) || (category === 'comic' && !validComicKind) ||
        (category === 'novel' && contentKind !== undefined && contentKind !== 'text')) {
        throw new Error('invalid Core search books');
      }
      const effectiveVersion = source.sourceVersion ?? stringField(data, 'sourceVersion');
      const pageReceipt = negotiated ? readBookSearchPageReceipt(data['pageReceipt'], source.sourceId, effectiveVersion, keyword, page) : undefined;
      if (current?.() === false) {
        const plausible = rawBooks.some((raw: unknown): boolean => {
          const row = objectField(raw);
          return row !== undefined && typeof row['bookId'] === 'string' && typeof row['title'] === 'string';
        });
        failure.obsoleteCompletion = plausible ? 'received-results' : 'unverified';
        return failure;
      }
      const identity: SearchBookIdentity = { searchRequestId: requestId ?? `search-${Date.now().toString(36)}`,
        bookSourceUrl: source.baseUrl?.trim() || source.sourceId, sourceRuleVersion: effectiveVersion ?? pageReceipt?.sourceVersion ?? '' };
      const results: SearchBook[] = [];
      for (const raw of rawBooks) {
        try { results.push(decodeBookSearchResult(raw, source, identity)); }
        catch (_error) { /* Keep independently valid hits. */ }
      }
      if (rawBooks.length !== 0 && results.length === 0) throw new Error('Core search contained no valid books');
      return { ok: true, results, pageReceipt };
    } catch (error) {
      failure.error = errorMessageOf(error);
      failure.httpStatus = coreHttpResponseStatus(error, 'book.search');
      failure.transportFailure = httpTransportFailureSummary(error)?.phase === 'transport';
      if (current?.() === false) failure.obsoleteCompletion = 'unverified';
      return failure;
    }
  }

  async refreshAdmitted(books: SearchBook[], current: SearchGuard): Promise<SearchBook[]> {
    const identities = books.map((book: SearchBook): RemoteReadingIdentity => ({ sourceId: book.sourceId, bookId: book.bookId }));
    const data = (await this.core.request('search-book.batch.get', { identities }, currentOptions(current))).data;
    if (!current() || data['complete'] !== true || !Array.isArray(data['books']) || !Array.isArray(data['sourceVersions'])) return [];
    const versions = new Map<string, string>();
    for (const value of data['sourceVersions']) {
      const row = objectField(value);
      if (row?.['enabled'] === true) versions.set(nonEmpty(row, 'sourceId'), nonEmpty(row, 'sourceVersion'));
    }
    const admitted = new Map<string, SearchBook>();
    for (const book of books) admitted.set(searchBookKey(book.sourceId, book.bookId), book);
    const updates: SearchBook[] = [];
    for (const value of data['books']) {
      const row = objectField(value);
      if (row === undefined) continue;
      const sourceId = stringField(row, 'origin'), bookId = stringField(row, 'bookUrl');
      if (sourceId === undefined || bookId === undefined) continue;
      const previous = admitted.get(searchBookKey(sourceId, bookId));
      if (previous === undefined || versions.get(previous.sourceId) !== previous.sourceRuleVersion) continue;
      const acquisition = objectField(row['acquisition']);
      if (acquisition?.['sourceVersion'] !== previous.sourceRuleVersion ||
        JSON.stringify(acquisition) === JSON.stringify(previous.acquisition)) continue;
      updates.push({ sourceId: previous.sourceId, sourceName: previous.sourceName, bookSourceUrl: previous.bookSourceUrl,
        bookId: previous.bookId, detailUrl: previous.detailUrl, searchRequestId: previous.searchRequestId,
        sourceRuleVersion: previous.sourceRuleVersion, category: previous.category, title: previous.title,
        author: previous.author, authorIdentity: previous.authorIdentity, groupKey: previous.groupKey,
        coverUrl: previous.coverUrl, intro: previous.intro, kind: previous.kind, latestChapterTitle: previous.latestChapterTitle,
        admittedOrder: previous.admittedOrder, variables: previous.variables, acquisition });
    }
    return updates;
  }

  async searchLocalBooks(keyword: string, requestId: string, current: SearchGuard): Promise<SearchBook[]> {
    const query = keyword.toLocaleLowerCase();
    if (this.core.supportsCoreCapability?.('bookshelf.pageProjection.v1') !== true) {
      const data = (await this.core.request('bookshelf.list', {}, currentOptions(current))).data;
      return current() ? this.localMatches(data['books'], query, requestId) : [];
    }
    for (let attempt = 0; attempt < 2 && current(); attempt += 1) {
      const result = await this.localSnapshot(query, requestId, current);
      if (result !== undefined) return result;
    }
    if (!current()) return [];
    throw new Error('local search shelf changed while reading');
  }

  private async localSnapshot(query: string, requestId: string, current: SearchGuard): Promise<SearchBook[] | undefined> {
    const results: SearchBook[] = [];
    const options = currentOptions(current);
    let revision: string | undefined;
    let offset = 0;
    while (current()) {
      const params: JsonObject = { pageProjection: true, membershipOnly: true, sourceKind: 'local', limit: 128, offset };
      if (revision !== undefined) params['projectionRevision'] = revision;
      const page = (await this.core.request('bookshelf.list', params, options)).data;
      if (!current() || page['changed'] === true) return undefined;
      const receivedRevision = nonEmpty(page, 'projectionRevision');
      if (revision !== undefined && receivedRevision !== revision) return undefined;
      revision = receivedRevision;
      const raw = page['books'], total = page['total'];
      if (!Array.isArray(raw) || typeof total !== 'number' || !Number.isSafeInteger(total) ||
        total < offset + raw.length || (raw.length === 0 && offset < total) || page['offset'] !== offset) {
        throw new Error('invalid Core local shelf projection');
      }
      const matches = this.localMatches(raw, query, requestId);
      if (matches.length >= 32) {
        const full = (await this.core.request('bookshelf.list', { sourceKind: 'local', limit: 128, offset }, options)).data;
        const hydrated = this.localMatches(full['books'], query, requestId);
        if (full['total'] !== total || hydrated.length !== matches.length ||
          hydrated.some((book: SearchBook, index: number): boolean => book.bookId !== matches[index].bookId)) return undefined;
        results.push(...hydrated);
      } else for (const candidate of matches) {
        if (!current()) return undefined;
        const data = (await this.core.request('bookshelf.get', { sourceId: 'local', bookId: candidate.bookId }, options)).data;
        const exact = this.localMatches([data['book']], query, requestId);
        if (exact.length !== 1 || exact[0].bookId !== candidate.bookId) return undefined;
        results.push(exact[0]);
      }
      offset += raw.length;
      if (offset >= total) {
        const confirmed = (await this.core.request('bookshelf.list', { pageProjection: true, membershipOnly: true,
          sourceKind: 'local', projectionRevision: revision, limit: 1, offset: 0 }, options)).data;
        return current() && confirmed['changed'] === false && confirmed['projectionRevision'] === revision ? results : undefined;
      }
    }
    return undefined;
  }

  private localMatches(value: unknown, query: string, requestId: string): SearchBook[] {
    if (!Array.isArray(value)) throw new Error('invalid Core shelf books');
    const result: SearchBook[] = [];
    for (const raw of value) {
      const row = objectField(raw);
      if (row?.['sourceId'] !== 'local') continue;
      const title = nonEmpty(row, 'title'), author = stringField(row, 'author') ?? '';
      if (!title.toLocaleLowerCase().includes(query) && !author.toLocaleLowerCase().includes(query)) continue;
      result.push({ sourceId: 'local', sourceName: '本地导入', bookSourceUrl: '', bookId: nonEmpty(row, 'bookId'),
        detailUrl: '', searchRequestId: requestId, sourceRuleVersion: 'local',
        category: row['contentKind'] === 'manga' ? 'comic' : 'novel', title, author,
        coverUrl: stringField(row, 'coverUrl'), intro: stringField(row, 'intro'), kind: stringField(row, 'kind'), variables: [] });
    }
    return result;
  }
}
