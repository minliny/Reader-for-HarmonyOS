import { bookAuthorIdentity, readBookAuthorIdentity } from '../../../app/library/BookAuthorMetadata';
import { bookSearchDuration } from '../../../app/library/BookSearchTiming';
import type { JsonObject, RequestOptions } from '@reader/core-harmony';
import type { BookRequestOptions } from '../../../app/BookRequestScheduler';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import { acquisitionAttemptFailureCurrent, acquisitionBookFailureCurrent, acquisitionCandidateRank,
  acquisitionReadableCurrent } from '../../../app/library/BookAcquisitionPresentation';
import {
  type RemoteReadingVariable,
  retainSourceSwitchSearchTiming,
  readSourceSwitchSearchTiming,
  SOURCE_SWITCH_CACHE_TTL_MS,
  type SourceSwitchCachedChapter,
  type SourceSwitchCandidate,
  sourceSwitchCandidateKey,
  type SourceSwitchNewTocEntry,
  type SourceSwitchProbeQuery,
  type SourceSwitchRegistryEntry,
} from '../../../common/SourceSwitchContracts';

export function requirePositiveSequence(row: JsonObject, key: string): number {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('source switch sequence is invalid');
  return value;
}

export function decodeMatchedChapter(value: unknown): SourceSwitchNewTocEntry {
  const chapter = requireObject(value, 'source.switch matchedChapter');
  return {
    chapterId: requireString(chapter, 'chapterId', 'source.switch matchedChapter'),
    chapterTitle: requireString(chapter, 'chapterTitle', 'source.switch matchedChapter'),
    chapterUrl: requireString(chapter, 'chapterUrl', 'source.switch matchedChapter'),
    order: requireNonNegativeInteger(chapter, 'order', 'source.switch matchedChapter'),
  };
}

export function requestOptions(isCurrent: (() => boolean) | undefined): RequestOptions {
  if (isCurrent === undefined) {
    return {};
  }
  return {
    shouldCancel: (): boolean => !isCurrent(),
  };
}

export function durableRequestOptions(runtimeOwner: ReaderRuntimeOwner, isCurrent: (() => boolean) | undefined,
  evidence: ReaderWriteEvidence): BookRequestOptions {
  // Runtime checks these after startup, immediately before the real SDK send.
  // shouldCancel is deliberately absent: UI retirement cannot cancel an
  // accepted storage transaction or discard its late exact ACK.
  const admitted = (): boolean => ReaderRuntimeOwner.isCurrent(runtimeOwner) && isCurrent?.() !== false;
  return { canContinue: admitted, canDispatch: admitted, onDispatch: (): void => evidence.dispatched() };
}

export function decodeShelfBook(value: unknown): ShelfBook {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('source.switch returned a non-object book');
  }
  const book = value as JsonObject;
  const decoded: ShelfBook = {
    sourceId: requiredString(book, 'sourceId'),
    bookId: requiredString(book, 'bookId'),
    title: requiredString(book, 'title'),
    // BookshelfEntryData requires a string, but an unknown author is empty.
    author: requiredString(book, 'author', true),
    addedAt: requiredNumber(book, 'addedAt'),
  };
  const coverUrl = optionalString(book, 'coverUrl');
  const intro = optionalString(book, 'intro');
  const lastChapter = optionalString(book, 'lastChapter');
  const lastReadAt = optionalNumber(book, 'lastReadAt');
  if (coverUrl !== undefined) {
    decoded.coverUrl = coverUrl;
  }
  if (intro !== undefined) {
    decoded.intro = intro;
  }
  if (lastChapter !== undefined) {
    decoded.lastChapter = lastChapter;
  }
  if (lastReadAt !== undefined) {
    decoded.lastReadAt = lastReadAt;
  }
  return decoded;
}

export function requiredString(value: JsonObject, key: string, allowEmpty: boolean = false): string {
  const candidate = value[key];
  if (typeof candidate !== 'string' || (!allowEmpty && candidate.length === 0)) {
    throw new Error(`source.switch protocol returned invalid ${key}`);
  }
  return candidate;
}

export function optionalString(value: JsonObject, key: string): string | undefined {
  const candidate = value[key];
  if (candidate === undefined || candidate === null) {
    return undefined;
  }
  if (typeof candidate !== 'string') {
    throw new Error(`source.switch protocol returned invalid ${key}`);
  }
  return candidate;
}

export function requiredNumber(value: JsonObject, key: string): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isInteger(candidate)) {
    throw new Error(`source.switch protocol returned invalid ${key}`);
  }
  return candidate;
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

export function requireNonNegativeInteger(value: JsonObject, key: string, command: string): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isInteger(candidate) || candidate < 0) {
    throw new Error(`${command} returned an invalid ${key}`);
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

export function requireObject(value: unknown, context: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${context} returned a non-object value`);
  }
  return value as JsonObject;
}

export function requireStringMap(value: unknown, key: string, command: string): JsonObject {
  const raw = requireObject(value, `${command} ${key}`);
  const decoded: JsonObject = {};
  for (const variableName of Object.keys(raw)) {
    const variableValue = raw[variableName];
    if (typeof variableValue !== 'string') {
      throw new Error(`${command} returned invalid ${key}`);
    }
    decoded[variableName] = variableValue;
  }
  return decoded;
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

export function matchesAuthor(candidateAuthor: string | undefined, queryAuthor: string): boolean {
  const expected = normalizeAuthor(queryAuthor);
  return normalizeAuthor(candidateAuthor ?? '') === expected;
}

export function normalizeAuthor(value: string): string {
  return bookAuthorIdentity(value);
}

export function normalizeChapterTitle(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

export function mergeVariables(base: JsonObject, override: JsonObject): JsonObject {
  const merged: JsonObject = {};
  for (const key of Object.keys(base)) {
    merged[key] = base[key];
  }
  for (const key of Object.keys(override)) {
    merged[key] = override[key];
  }
  return merged;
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
