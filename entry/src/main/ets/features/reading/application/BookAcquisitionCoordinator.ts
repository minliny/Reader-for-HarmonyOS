import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { classifyReadingMutationEffects, mutationScopes, type PreparationMutationScope } from './ReadingPreparationEffects';
import { objectValue, stringValue } from './ReadingRpcCodec';
import { readBookAuthorIdentity, bookAuthorIdentity, bookIdentityText } from '../../../app/library/BookAuthorMetadata';
import { classifyReaderSource, readerSourceCategoryIsReadable, type ReaderSourceCategory } from '../../../common/ReaderSourceCategory';
import { readingImageResourcesOf } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { MangaAdmissionGateway } from '../../manga/application/MangaAdmissionGateway';
import { acquisitionFailureCategoryConfirmed } from '../../../app/library/BookAcquisitionPresentation';
import type { JsonObject, ReaderCoreResultEvent, RequestOptions } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, markPreDispatchReadableAddFailure } from '../../../common/BookRequestTypes';
import { BookRequestScheduler, usesBackgroundSourceCheckLane, type BookRequestExecutor, type BookRequestPriority, type BookRequestOptions } from '../../../app/BookRequestScheduler';
import { bookAdmissionNeedsBackgroundRefresh } from './BookAdmissionRefreshPolicy';
import { coreHttpResponseStatus, errorMessageOf, isDomainResolutionFailure } from '../../../common/ErrorMessage';
import { ReadingPreparationRunner, decodeReadingPreparationIntents, type ReadingPreparationIntent } from '../../../app/ReadingPreparationRunner';
import { isRemoteSourceFailureKind, remoteReadingFailureKindOf, RemoteReadingSourceError } from '../../../common/reading/RemoteContentAdmission';
import { preparedRemoteChapterMatches, withPreparedRemoteChapter } from './RemoteReadingEvidence';
import { ReadingSessionGateway } from './ReadingSessionGateway';
import { decodeRemoteReadingVariables, RemoteReadingGatewayError, classifyRemoteReadingCommandFailure,
  isRemoteReadingCacheRecoveryEligible,
  type RemoteReadingIdentity, type RemoteReadingVariable } from '../../../common/reading/RemoteReadingContract';
import type { BookAcquisitionAdmission, BookAcquisitionCandidate, BookAcquisitionChange, BookPreparationOpenOptions, RemoteReadingBookSeed, RemoteReadingOpenOptions, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
export type {
  BookAcquisitionAdmission,
  BookAcquisitionCandidate,
  BookAcquisitionChange,
  BookPreparationOpenOptions,
};

const CACHE_FRESH_MS = 24 * 60 * 60 * 1000;
const CANDIDATE_HEDGE_DELAY_MS = 800;
const HEDGED_CANDIDATE_LIMIT = 3;
export interface BookCandidateOpenOptions extends BookPreparationOpenOptions {
  /** Only the explicitly opened new-book group validates bodies. Viewport preparation stays catalog-only. */
  requireReadable?: boolean;
  /** The visible catalog is available while the bounded body probe continues. */
  onCatalog?: (session: RemoteReadingSession) => void;
  /** Whole foreground selection budget, including queueing and all candidates. */
  budgetMs?: number;
}
type CandidateProbeFailure = { kind: 'failed'; rank: number; error: Error };
type CandidateProbeResult = { kind: 'admitted'; rank: number; admission: BookAcquisitionAdmission } | CandidateProbeFailure;
type CandidateProbe = { active: boolean; catalog?: RemoteReadingSession };
type PendingCandidateProbe = { probe: CandidateProbe; completion: Promise<CandidateProbeResult> };
type Preparation = { candidates: BookAcquisitionCandidate[]; scope: number; forceRefresh: boolean };
type BookConsumer = { active: boolean; isCurrent?: () => boolean; canDispatch?: () => boolean };
type BookJob = { id: number; promise: Promise<RemoteReadingSession>; priority: BookRequestPriority;
  started: boolean; consumers: BookConsumer[]; sourceId: string; bookId: string; preempted: boolean; cancelled: boolean; preparationRevision?: number };
type ReadableBookAddition = { active: boolean; promise: Promise<ReaderCoreResultEvent>;
  begin?: Promise<ReaderCoreResultEvent> };
type PreparationRequest = { sourceId: string; bookId: string; requestId?: number; uncertain: boolean; recovery?: Promise<void> };
type ResolvedDetailTarget = { detailUrl: string; searchVariables: RemoteReadingVariable[] };

const LEGACY_METHOD_PREFIX_RE = /^\s*(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s*,/i;

const VOLATILE_AUTH_PARAM_KEYS = new Set<string>([
  'sign', 'signature', 'sig',
  'token', 'access_token', 'accesstoken', 'refresh_token',
  'auth', 'authorization',
  'timestamp', 'time', 't', 'ts', '_t', '_ts', '_',
  'nonce', 'noncestr', 'nonce_str',
  'qm-params', 'm-request-id', 'request_id', 'requestid', 'reqid',
  'x-sign', 'x-timestamp', 'x-token', 'x-nonce',
  'expires', 'expire', 'rnd', 'rand', 'random', 'hmac', 'checksum',
]);

const BOOK_ID_PARAM_KEYS = new Set<string>([
  'id', 'bookid', 'book_id', 'bid', 'aid', 'articleid', 'article_id',
  'novelid', 'novel_id', 'nid', 'tid', 'storyid', 'story_id',
  'comicid', 'comic_id', 'mid', 'worksid', 'works_id', 'bookno', 'book_no',
]);

const GENERIC_PATH_SEGMENTS = new Set<string>([
  'book', 'books', 'novel', 'novels', 'detail', 'info', 'index', 'index.html', 'api', 'v1', 'v2', 'v3',
]);

interface LegadoRequestDescriptor {
  baseUrl: string;
  pathname: string;
  queryParams: Array<[string, string]>;
  method: string;
  body: string | undefined;
  bodyParams: Array<[string, string]>;
  explicitBookIds: Array<[string, string]>;
  hasInlineOptions: boolean;
}

function findClosedJsonObjectEnd(text: string): number {
  let inDouble = false, inSingle = false, escaped = false, depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && (inDouble || inSingle)) { escaped = true; continue; }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; continue; }
    if (ch === '\'' && !inDouble) { inSingle = !inSingle; continue; }
    if (inDouble || inSingle) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}' && --depth === 0) return index;
  }
  return -1;
}

function splitLegadoInlineOptions(raw: string): { urlPart: string; optionsText: string } | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || LEGACY_METHOD_PREFIX_RE.test(trimmed)) return undefined;
  let inDouble = false, inSingle = false, escaped = false, bracketDepth = 0, braceDepth = 0, inJsTemplate = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (inJsTemplate) {
      if (ch === '}' && trimmed[index + 1] === '}') { inJsTemplate = false; index += 1; }
      continue;
    }
    if (escaped) { escaped = false; continue; }
    if (ch === '\\' && (inDouble || inSingle)) { escaped = true; continue; }
    if (ch === '"' && !inSingle) { inDouble = !inDouble; continue; }
    if (ch === '\'' && !inDouble) { inSingle = !inSingle; continue; }
    if (inDouble || inSingle) continue;
    if (ch === '{' && trimmed[index + 1] === '{') { inJsTemplate = true; index += 1; continue; }
    if (ch === '[') { bracketDepth += 1; continue; }
    if (ch === ']' && bracketDepth > 0) { bracketDepth -= 1; continue; }
    if (ch === '{') { braceDepth += 1; continue; }
    if (ch === '}' && braceDepth > 0) { braceDepth -= 1; continue; }
    if (ch === ',' && bracketDepth === 0 && braceDepth === 0) {
      const urlPart = trimmed.slice(0, index).trim();
      const rest = trimmed.slice(index + 1).trim();
      if (urlPart.length > 0 && rest.startsWith('{') && !rest.startsWith('{{')) {
        const closeIdx = findClosedJsonObjectEnd(rest);
        if (closeIdx >= 0 && rest.slice(closeIdx + 1).trim().length === 0) {
          return { urlPart, optionsText: rest };
        }
      }
    }
  }
  return undefined;
}

function safeDecodeComponent(raw: string): string {
  const normalized = raw.replace(/\+/g, ' ');
  try { return decodeURIComponent(normalized); }
  catch (_error) { return normalized; }
}

function sortPairs(pairs: Array<[string, string]>): Array<[string, string]> {
  return pairs.slice().sort((a, b): number => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
}

function samePairs(left: ReadonlyArray<readonly [string, string]>, right: ReadonlyArray<readonly [string, string]>): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i][0] !== right[i][0] || left[i][1] !== right[i][1]) return false;
  }
  return true;
}

function collectIdentityPairs(
  rawEntries: ReadonlyArray<readonly [string, string]>,
  paramsOut: Array<[string, string]>,
  explicitBookIdsOut: Array<[string, string]>,
): void {
  for (const [rawKey, rawValue] of rawEntries) {
    const key = rawKey.trim().toLowerCase();
    if (key.length === 0 || VOLATILE_AUTH_PARAM_KEYS.has(key)) continue;
    const value = rawValue.trim();
    paramsOut.push([key, value]);
    if (BOOK_ID_PARAM_KEYS.has(key) && value.length > 0) {
      explicitBookIdsOut.push([key, value]);
    }
  }
}

function parseKeyValuePairs(text: string): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const part of text.split('&')) {
    if (part.length === 0) continue;
    const eqIdx = part.indexOf('=');
    const key = safeDecodeComponent(eqIdx >= 0 ? part.slice(0, eqIdx) : part);
    const value = eqIdx >= 0 ? safeDecodeComponent(part.slice(eqIdx + 1)) : '';
    pairs.push([key, value]);
  }
  return pairs;
}

function extractObjectEntries(obj: JsonObject): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      entries.push([key, String(val)]);
    }
  }
  return entries;
}

function stripFragment(rawUrl: string): string {
  let inJsTemplate = false;
  for (let i = 0; i < rawUrl.length; i += 1) {
    const ch = rawUrl[i];
    if (inJsTemplate) {
      if (ch === '}' && rawUrl[i + 1] === '}') { inJsTemplate = false; i += 1; }
      continue;
    }
    if (ch === '{' && rawUrl[i + 1] === '{') { inJsTemplate = true; i += 1; continue; }
    if (ch === '#') return rawUrl.slice(0, i);
  }
  return rawUrl;
}

function parseLegadoRequestDescriptor(raw: string): LegadoRequestDescriptor {
  const split = splitLegadoInlineOptions(raw);
  let method = 'GET';
  let body: string | undefined;
  let bodyObject: JsonObject | undefined;
  let hasInlineOptions = false;
  if (split !== undefined) {
    try {
      const parsed = JSON.parse(split.optionsText) as unknown;
      const obj = objectValue(parsed);
      if (obj !== undefined) {
        hasInlineOptions = true;
        const rawMethod = stringValue(obj['method'])?.trim().toUpperCase();
        if (rawMethod !== undefined && rawMethod.length > 0) method = rawMethod;
        const rawBody = obj['body'];
        if (typeof rawBody === 'string') {
          const trimmedBody = rawBody.trim();
          if (trimmedBody.length > 0) body = trimmedBody;
        } else {
          const rawBodyObj = objectValue(rawBody);
          if (rawBodyObj !== undefined) {
            bodyObject = rawBodyObj;
            body = JSON.stringify(rawBodyObj);
          }
        }
        void objectValue(obj['headers']);
      }
    } catch (_invalidInlineJson) {
      hasInlineOptions = false;
    }
  }
  const urlPart = hasInlineOptions && split !== undefined ? split.urlPart : raw.trim();
  const withoutFragment = stripFragment(urlPart);
  const queryIdx = withoutFragment.indexOf('?');
  const baseRaw = (queryIdx >= 0 ? withoutFragment.slice(0, queryIdx) : withoutFragment).trim();
  const queryRaw = queryIdx >= 0 ? withoutFragment.slice(queryIdx + 1) : '';

  let baseUrl = baseRaw;
  let pathname = baseRaw;
  const httpMatch = /^(https?:\/\/)([^/?#]+)(\/.*)?$/i.exec(baseRaw);
  if (httpMatch !== null) {
    pathname = httpMatch[3] ?? '/';
    baseUrl = (httpMatch[1] + httpMatch[2]).toLowerCase() + pathname;
  }

  const queryParamsRaw: Array<[string, string]> = [];
  const explicitBookIds: Array<[string, string]> = [];
  if (queryRaw.length > 0) {
    collectIdentityPairs(parseKeyValuePairs(queryRaw), queryParamsRaw, explicitBookIds);
  }

  const bodyParamsRaw: Array<[string, string]> = [];
  if (bodyObject !== undefined) {
    collectIdentityPairs(extractObjectEntries(bodyObject), bodyParamsRaw, explicitBookIds);
  } else if (body !== undefined) {
    if (body.startsWith('{') && body.endsWith('}')) {
      try {
        const parsedBody = objectValue(JSON.parse(body) as unknown);
        if (parsedBody !== undefined) {
          collectIdentityPairs(extractObjectEntries(parsedBody), bodyParamsRaw, explicitBookIds);
        }
      } catch (_nonJsonBody) { /* Raw non-JSON body stays on `body`. */ }
    } else if (!body.startsWith('<') && body.includes('=')) {
      collectIdentityPairs(parseKeyValuePairs(body), bodyParamsRaw, explicitBookIds);
    }
  }

  return {
    baseUrl,
    pathname,
    queryParams: sortPairs(queryParamsRaw),
    method,
    body,
    bodyParams: sortPairs(bodyParamsRaw),
    explicitBookIds: sortPairs(explicitBookIds),
    hasInlineOptions,
  };
}

function pathSegmentsOf(pathname: string): string[] {
  return pathname.split('/').map((seg): string => seg.trim()).filter((seg): boolean => seg.length > 0);
}

function hasExplicitBookIdConflict(oldDesc: LegadoRequestDescriptor, candDesc: LegadoRequestDescriptor): boolean {
  for (const [oldKey, oldVal] of oldDesc.explicitBookIds) {
    for (const [candKey, candVal] of candDesc.explicitBookIds) {
      if (oldKey === candKey && oldVal !== candVal) return true;
    }
  }
  if (oldDesc.explicitBookIds.length > 0 && candDesc.explicitBookIds.length > 0) {
    const oldValues = new Set(oldDesc.explicitBookIds.map((entry): string => entry[1]));
    const sharesAny = candDesc.explicitBookIds.some((entry): boolean => oldValues.has(entry[1]));
    if (!sharesAny) return true;
  }
  if (oldDesc.explicitBookIds.length > 0 && candDesc.explicitBookIds.length === 0) {
    const candSegments = new Set(pathSegmentsOf(candDesc.pathname));
    if (!oldDesc.explicitBookIds.some((entry): boolean => candSegments.has(entry[1]))) return true;
  }
  if (candDesc.explicitBookIds.length > 0 && oldDesc.explicitBookIds.length === 0) {
    const oldSegments = new Set(pathSegmentsOf(oldDesc.pathname));
    if (!candDesc.explicitBookIds.some((entry): boolean => oldSegments.has(entry[1]))) return true;
  }
  return false;
}

function hasNonAuthParamConflict(left: ReadonlyArray<readonly [string, string]>, right: ReadonlyArray<readonly [string, string]>): boolean {
  for (const [k1, v1] of left) {
    for (const [k2, v2] of right) {
      if (k1 === k2 && v1 !== v2) return true;
    }
  }
  return false;
}

function hasBodyIdentityMatch(oldDesc: LegadoRequestDescriptor, candDesc: LegadoRequestDescriptor): boolean {
  if (oldDesc.bodyParams.length > 0 || candDesc.bodyParams.length > 0) {
    if (oldDesc.bodyParams.length > 0 && candDesc.bodyParams.length > 0) {
      return samePairs(oldDesc.bodyParams, candDesc.bodyParams);
    }
    return oldDesc.bodyParams.length === 0 && candDesc.bodyParams.length === 0;
  }
  return (oldDesc.body ?? '') === (candDesc.body ?? '');
}

function hasBodyIdentityConflict(oldDesc: LegadoRequestDescriptor, candDesc: LegadoRequestDescriptor): boolean {
  if (oldDesc.method !== 'POST' && candDesc.method !== 'POST' &&
    oldDesc.body === undefined && candDesc.body === undefined) {
    return false;
  }
  if (oldDesc.method === 'POST' && candDesc.method === 'POST') {
    return !hasBodyIdentityMatch(oldDesc, candDesc);
  }
  if (oldDesc.bodyParams.length > 0 && candDesc.bodyParams.length > 0) {
    return !samePairs(oldDesc.bodyParams, candDesc.bodyParams);
  }
  if (oldDesc.body !== undefined && candDesc.body !== undefined) {
    return oldDesc.body !== candDesc.body;
  }
  return false;
}

function classifyDetailCandidateMatch(
  oldDesc: LegadoRequestDescriptor,
  candDesc: LegadoRequestDescriptor,
): 'exact' | 'fallback' | 'reject' {
  if (hasExplicitBookIdConflict(oldDesc, candDesc)) return 'reject';
  if (hasBodyIdentityConflict(oldDesc, candDesc)) return 'reject';
  if (hasNonAuthParamConflict(oldDesc.queryParams, candDesc.queryParams)) return 'reject';

  const sameBase = oldDesc.baseUrl.length > 0 && candDesc.baseUrl === oldDesc.baseUrl;
  const sameMethod = oldDesc.method === candDesc.method;
  const sameQuery = samePairs(oldDesc.queryParams, candDesc.queryParams);
  const sameBody = oldDesc.method !== 'POST' && oldDesc.body === undefined && candDesc.body === undefined
    ? true : hasBodyIdentityMatch(oldDesc, candDesc);
  if (sameBase && sameMethod && sameQuery && sameBody) {
    return 'exact';
  }

  // Fallback requires positive identity proof and no conflicting path identifiers.
  if (oldDesc.explicitBookIds.length > 0 && candDesc.explicitBookIds.length > 0) {
    return 'fallback';
  }
  if (oldDesc.method === 'POST' && candDesc.method === 'POST' &&
    (oldDesc.bodyParams.length > 0 || (oldDesc.body !== undefined && oldDesc.body.length > 0)) && sameBody) {
    return 'fallback';
  }
  const oldSegs = pathSegmentsOf(oldDesc.pathname);
  const candSegs = pathSegmentsOf(candDesc.pathname);
  const oldNumeric = oldSegs.filter((seg): boolean => /^\d+$/.test(seg));
  const candNumeric = candSegs.filter((seg): boolean => /^\d+$/.test(seg));
  if (oldNumeric.length > 0 && candNumeric.length > 0) {
    const candNumSet = new Set(candNumeric);
    if (!oldNumeric.some((num): boolean => candNumSet.has(num))) return 'reject';
  }
  const oldTail = oldSegs.length > 0 ? oldSegs[oldSegs.length - 1] : undefined;
  const candTail = candSegs.length > 0 ? candSegs[candSegs.length - 1] : undefined;
  if (oldTail !== undefined && oldTail === candTail && !GENERIC_PATH_SEGMENTS.has(oldTail.toLowerCase())) {
    return 'fallback';
  }
  if (oldDesc.pathname.length > 0 && oldDesc.pathname === candDesc.pathname && sameQuery && sameBody) {
    return 'fallback';
  }
  return 'reject';
}

function nestedBookDetailHttpStatus(error: unknown): number | undefined {
  const raw = objectValue(error);
  const event = objectValue(raw?.['event']);
  const failure = objectValue(event?.['error']) ?? objectValue(raw?.['error']) ?? raw;
  const details = objectValue(failure?.['details']);
  if (details?.['category'] !== 'SOURCE_HTTP_FAILED') return undefined;
  const outer = details['outerStage'] ?? details['stage'];
  if (outer !== 'book.detail') return undefined;
  const cause = objectValue(details['cause']);
  if (cause !== undefined && cause['phase'] === 'response') {
    const nested = cause['httpStatus'] ?? cause['status'];
    if (typeof nested === 'number' && Number.isInteger(nested) && nested >= 400 && nested <= 599) return nested;
  }
  const top = details['httpStatus'] ?? details['status'];
  return typeof top === 'number' && Number.isInteger(top) && top >= 400 && top <= 599 ? top : undefined;
}

function isBookDetailHttpAuthRejection(error: unknown): boolean {
  if (!(error instanceof RemoteReadingGatewayError) || error.command !== 'book.detail') return false;
  if (error.category === 'SOURCE_AUTH_REQUIRED') return true;
  if (error.category !== 'SOURCE_HTTP_FAILED') return false;
  const status = error.diagnostic?.httpStatus ??
    coreHttpResponseStatus(error.causeValue, 'book.detail') ??
    nestedBookDetailHttpStatus(error.causeValue);
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function pickUnambiguousDetailTarget(matches: ResolvedDetailTarget[]): ResolvedDetailTarget | undefined {
  if (matches.length === 0) return undefined;
  const first = matches[0];
  return matches.every((candidate): boolean =>
    candidate.detailUrl === first.detailUrl &&
    sameRemoteVariables(candidate.searchVariables, first.searchVariables))
    ? first : undefined;
}

function sameRemoteVariables(left: RemoteReadingVariable[] | undefined, right: RemoteReadingVariable[] | undefined): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index].name !== b[index].name || a[index].value !== b[index].value) return false;
  }
  return true;
}

export function acquisitionBookKey(sourceId: string, bookId: string): string {
  return JSON.stringify([sourceId, bookId]);
}

function hasTerminalReceipt(error: Error, requestId?: number): boolean {
  if (error instanceof BookRequestNotDispatchedError) return true;
  const event = (error as Error & { event?: { type?: string; requestId?: number } }).event;
  if (error.name === 'ReaderCoreRequestError' && event?.type === 'error' && Number.isSafeInteger(event.requestId)) {
    return requestId === undefined || event.requestId === requestId;
  }
  return false;
}

function isBackgroundBookCommand(method: string): boolean {
  switch (method) {
    case 'source.supply':
    case 'cache.book.status':
    case 'manga.retention.list':
    case 'cache.download.operation.query':
    case 'cache.download.operation.settle':
    case 'cache.download.pause':
    case 'cache.download.resume':
    case 'cache.download.cancel':
    case 'cache.chapter.materialization.report':
    case 'manga.cache.materialization.prepare':
    case 'manga.cache.materialization.complete':
    case 'manga.pages.window':
    case 'manga.resource.requests':
    case 'local_book.content.metrics':
    case 'reading.entry.prepare':
    case 'reading.entry.snapshot':
    case 'reading.preparation':
    case 'bookshelf.get':
    case 'bookshelf.list': return true;
    default: return false;
  }
}

class AcquisitionUpdates {
  private readonly listeners = new Set<(change: BookAcquisitionChange) => void>();
  private readonly identities = new Map<string, RemoteReadingIdentity>();
  private reset = false;
  private shelf = false;
  private searchOnly = true;
  private timer: number = -1;
  private closed = false;

  subscribe(listener: (change: BookAcquisitionChange) => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }

  identify(sourceId: unknown, bookId: unknown): void {
    if (typeof sourceId === 'string' && sourceId.length > 0 && typeof bookId === 'string' && bookId.length > 0) {
      this.identities.set(acquisitionBookKey(sourceId, bookId), { sourceId, bookId });
    }
  }

  signal(reset: boolean = false, shelf: boolean = false, search: boolean = false): void {
    if (this.closed) return;
    this.reset = this.reset || reset;
    this.shelf = this.shelf || shelf;
    this.searchOnly = this.searchOnly && search;
    if (this.timer >= 0) return;
    this.timer = setTimeout((): void => {
      this.timer = -1;
      const change: BookAcquisitionChange = { reset: this.reset, identities: Array.from(this.identities.values()) };
      if (this.shelf) change.shelfChanged = true;
      if (this.searchOnly && !this.reset && !this.shelf && change.identities.length > 0) change.searchEcho = true;
      this.reset = false;
      this.shelf = false;
      this.searchOnly = true;
      this.identities.clear();
      for (const listener of this.listeners) {
        try { listener(change); } catch (_) { /* A retired consumer cannot block other projections. */ }
      }
    }, 16);
  }

  close(): void {
    this.closed = true;
    if (this.timer >= 0) clearTimeout(this.timer);
    this.identities.clear();
    this.listeners.clear();
  }
}

/** Process-owned tasks and notifications; all durable book facts live in Core. */
export class BookAcquisitionCoordinator {
  private scheduler: BookRequestScheduler;
  private versions: Map<string, string> = new Map();
  private sourceCategories: Map<string, ReaderSourceCategory> = new Map();
  private readonly sourceLoads = new Map<string | undefined, Promise<void>>();
  private knownSources: Set<string> = new Set();
  private readonly dirtySources = new Set<string>();
  private registryReady: boolean = false;
  private registryRevision: number = 0;
  private nextAcquisitionId: number = 0;
  private jobs: Map<string, BookJob> = new Map();
  private refreshes: Map<string, BookJob> = new Map();
  private pending: Map<string, Preparation> = new Map();
  private attempted: Set<string> = new Set();
  private preparationActive: number = 0;
  private foregroundRequests: number = 0;
  private foregroundReadingListeners: Set<() => void> = new Set();
  private preparationVisible: boolean = true;
  private preparationGroups: Set<string> = new Set();
  private scope: number = 0;
  private closed: boolean = false;
  private readonly books = new AcquisitionUpdates();
  private attemptClock: number = 0;
  private readingPreparations: ReadingPreparationRunner;
  private preparationGeneration: number = 0;
  private preparationMutations: number = 0;
  private readonly preparationRequests = new Map<Promise<ReaderCoreResultEvent>, PreparationRequest>();
  private addingBooks: Map<string, ReadableBookAddition> = new Map();
  private additionEpochs: Map<string, number> = new Map();
  private additionClock: number = 0;

  private execute: BookRequestExecutor;
  private supportsCapability: (capability: string) => boolean;
  private readonly runtime: ReadingGatewayRuntime | undefined;
  private readonly stopForegroundObservation?: () => void;

  constructor(execute: BookRequestExecutor, supportsCapability: (capability: string) => boolean = (): boolean => false,
    runtime?: ReadingGatewayRuntime) {
    this.runtime = runtime;
    this.execute = execute;
    this.supportsCapability = supportsCapability;
    this.scheduler = new BookRequestScheduler(execute);
    if (runtime !== undefined) this.stopForegroundObservation = readerForegroundWork(runtime).observe(
      (): void => this.scheduler.visibilityChanged());
    this.readingPreparations = new ReadingPreparationRunner({
      request: (method: string, params: JsonObject, options: BookRequestOptions, priority: BookRequestPriority): Promise<ReaderCoreResultEvent> =>
        this.request(method, params, options, priority),
      add: (intent: ReadingPreparationIntent, current: () => boolean, priority: BookRequestPriority): Promise<ReaderCoreResultEvent> =>
        this.completeReadableAdd(intent, current, priority),
      catalog: async (intent: ReadingPreparationIntent, book: JsonObject, current: () => boolean): Promise<void> => {
        await this.acquireBook(this.preparationSeed(book), { isCurrent: current, canDispatch: current,
          preparationRevision: intent.revision }, 'background');
      },
    });
  }

  subscribe(listener: (change: BookAcquisitionChange) => void): () => void {
    return this.books.subscribe(listener);
  }

  bundledSourcesChanged(reconciledSourceIds: string[]): void {
    // A source.list between a lost reply and the durable commit can cache the old version.
    for (const sourceId of reconciledSourceIds) this.invalidateSourceReceipt(sourceId);
    this.books.signal(true);
  }

  hasForegroundReadingWork(): boolean { return this.foregroundRequests > 0; }

  observeForegroundReadingWork(listener: () => void): () => void {
    this.foregroundReadingListeners.add(listener);
    return (): void => { this.foregroundReadingListeners.delete(listener); };
  }

  private notifyForegroundReadingWork(): void {
    for (const listener of this.foregroundReadingListeners) {
      try { listener(); } catch (_) { /* Optional preparation cannot interrupt foreground work. */ }
    }
  }

  /** A runtime progress owner has qualified its original background receipt.
   * Notify the existing shelf subscriber without changing acquisition epochs
   * or issuing another Core request for every foreground page turn. */
  backgroundReadingProgressConfirmed(sourceId: string, bookId: string): void {
    if (this.closed || sourceId.trim().length === 0 || bookId.trim().length === 0) return;
    this.books.identify(sourceId, bookId);
    this.books.signal(false, true);
  }

  /** Changes on both sides of a source mutation, including uncertain restore failures. */
  sourceRegistryRevision(): number { return this.registryRevision; }

  presentationContentKind(seed: RemoteReadingBookSeed): 'text' | 'manga' | 'audio' | undefined {
    if (seed.contentKind !== undefined) return seed.contentKind;
    const category = this.sourceCategories.get(seed.sourceId);
    if (category === 'comic') return 'manga';
    if (category === 'novel') return 'text';
    if (category === 'music') return 'audio';
    return undefined;
  }

  readingProjectionRevision(sourceId: string, bookId: string): number {
    return this.runtime?.readingEntryPreparations?.()?.readingProjectionRevision?.(sourceId, bookId) ?? 0;
  }

  /** Reuse a passed admission only while its exact Core catalog is current. */
  async hasCurrentCatalogProjection(session: RemoteReadingSession, current: () => boolean): Promise<boolean> {
    const { sourceId, bookId } = session.identity;
    if (!current() || this.closed || session.sourceVersion === undefined ||
      session.catalogVersion === undefined || session.contextVersion === undefined) return false;
    const revision = this.readingProjectionRevision(sourceId, bookId);
    try {
      const result = await this.request('search-book.get', { origin: sourceId, bookUrl: bookId },
        { shouldCancel: (): boolean => !current() });
      const book = objectValue(result.data['book']);
      const facts = objectValue(book?.['acquisition']);
      return current() && revision === this.readingProjectionRevision(sourceId, bookId) &&
        book?.['origin'] === sourceId && book?.['bookUrl'] === bookId && facts?.['stale'] !== true &&
        facts?.['sourceVersion'] === session.sourceVersion && facts?.['catalogVersion'] === session.catalogVersion &&
        facts?.['contextVersion'] === session.contextVersion &&
        (facts?.['contentKind'] ?? 'text') === (session.contentKind ?? 'text');
    } catch (_) {
      // A failed optional reuse falls through to the ordinary Core admission.
      return false;
    }
  }

  private invalidateSourceRegistry(): void {
    this.registryRevision += 1;
    this.registryReady = false;
    this.versions.clear();
    this.sourceCategories.clear();
    this.knownSources.clear();
    this.dirtySources.clear();
    this.attempted.clear();
  }

  private invalidateSourceReceipt(sourceId: string): void {
    this.registryRevision += 1;
    this.dirtySources.add(sourceId);
    this.versions.delete(sourceId);
    this.sourceCategories.delete(sourceId);
    this.knownSources.delete(sourceId);
    for (const key of Array.from(this.attempted)) {
      if (key.includes(`[${JSON.stringify(sourceId)},`)) this.attempted.delete(key);
    }
  }

  async request(method: string, params: JsonObject = {}, options: BookRequestOptions = {},
    priority?: BookRequestPriority, acquisitionId?: number): Promise<ReaderCoreResultEvent> {
    if (this.closed) throw new Error('书籍任务已关闭');
    const { method: effectMethod, params: effectParams, changesSources, changesSourceReceipts, changesAddedBook } =
      classifyReadingMutationEffects(method, params);
    const sourceId = stringValue(params['sourceId']) ?? '';
    // Cancellation happens before a destructive/configuration request begins.
    // A completed clear/remove must never restart this optional acquisition.
    if (changesAddedBook) {
      this.preparationMutations += 1;
      this.preparationGeneration += 1;
      this.readingPreparations.suspend();
      this.scheduler.visibilityChanged();
    }
    if (changesSourceReceipts && sourceId.length > 0) this.invalidateSourceReceipt(sourceId);
    if (changesSources) { this.invalidateSourceRegistry(); this.books.signal(true); }
    const registryAtStart = this.registryRevision;
    let foregroundRequest = false;
    try {
      if (changesAddedBook) {
        await this.settleCancelledPreparations(mutationScopes(effectMethod, effectParams));
      }
      const network = method === 'book.search' || method === 'book.detail' || method === 'book.toc' ||
        method === 'chapter.content' || method === 'manga.chapter.get' || method === 'cache.book.prefetch' || method === 'change.bookSource';
      const sourceCheck = usesBackgroundSourceCheckLane(method);
      const owner = this.runtime;
      if (sourceCheck && owner !== undefined) {
        const previous = options.canDispatch;
        options = { ...options,
          canDispatch: (): boolean => readerForegroundWork(owner).isForeground() && previous?.() !== false };
      }
      const actualPriority = sourceCheck ? 'background' :
        priority ?? (method === 'book.search' || method === 'change.bookSource' ? 'search' : 'foreground');
      foregroundRequest = network && actualPriority === 'foreground';
      if (foregroundRequest) {
        this.foregroundRequests += 1;
        this.notifyForegroundReadingWork();
        const bookId = params['bookId'] ?? objectValue(params['book'])?.['bookId'];
        this.preemptBackgroundAcquisitions(sourceId, typeof bookId === 'string' ? bookId : '');
      }
      if (method === 'cache.book.prefetch' && params['preparationRevision'] === undefined) {
        // The original and the background receipt retry both need the
        // optional preparation to release its claim on this book first.
        this.readingPreparations.suspend();
        this.scheduler.visibilityChanged();
        await this.settleCancelledPreparations(mutationScopes('chapter.content', params));
      }
      // Cached-only preparation also consumes the single Core/SQLite resource.
      // A background label must reach the scheduler, not bypass it merely
      // because this work has no HTTP. Keep ordinary writes out of deduplication.
      const scheduled = sourceCheck || network || method === 'source.explore' || method === 'source.exploreKinds' ||
        (actualPriority === 'background' && isBackgroundBookCommand(method));
      const recordsPreparation = (network && typeof params['preparationRevision'] === 'number') ||
        (method === 'reading.preparation' && params['action'] === 'begin' && params['reason'] === 'read');
      const generation = this.preparationGeneration;
      const bookId = stringValue(params['bookId'] ?? objectValue(params['book'])?.['bookId']) ?? '';
      const original: PreparationRequest = { sourceId, bookId, uncertain: false };
      if (recordsPreparation) {
        if (Array.from(this.preparationRequests.values()).some((request: PreparationRequest): boolean =>
          request.uncertain && request.sourceId === sourceId && request.bookId === bookId)) {
          await this.settleCancelledPreparations([{ kind: 'book', sourceId, bookId }], true);
        }
        const previous = options;
        const current = (): boolean => this.preparationMutations === 0 && generation === this.preparationGeneration;
        options = { ...previous,
          shouldCancel: (): boolean => !current() || previous.shouldCancel?.() === true,
          onCoreAccepted: (requestId: number): void => { original.requestId = requestId; },
        };
      }
      const operation = scheduled ? this.scheduler.request(method, params, options,
        this.versions.get(sourceId) ?? '', actualPriority, acquisitionId) : this.execute(method, params, options);
      if (recordsPreparation) {
        this.preparationRequests.set(operation, original);
        void operation.then((): void => { this.preparationRequests.delete(operation); },
          (error: Error): void => {
            if (hasTerminalReceipt(error, original.requestId)) this.preparationRequests.delete(operation);
            else original.uncertain = true;
          });
      }
      const result = await operation;
      if (method === 'source.list' && registryAtStart === this.registryRevision) {
        const exactSource = stringValue(params['sourceId']);
        if (exactSource !== undefined) {
          const rows = result.data['sources'];
          if (!Array.isArray(rows) || rows.length > 1 ||
            (rows.length === 1 && objectValue(rows[0])?.['sourceId'] !== exactSource)) {
            throw new RemoteReadingGatewayError('invalidResponse', 'source.list returned a different source identity', 'source.list');
          }
          this.versions.delete(exactSource);
          this.sourceCategories.delete(exactSource);
        }
        this.observeSources(result.data, params['enabledOnly'] !== true && exactSource === undefined);
        if (exactSource !== undefined) {
          this.knownSources.add(exactSource);
          this.dirtySources.delete(exactSource);
        }
      }
      if (method === 'book.search' || method === 'book.detail' || method === 'book.toc' || method === 'bookshelf.add' ||
        method === 'search-book.put' || method === 'search-book.delete' || method === 'change.bookSource') {
        this.observeChangedBooks(method, params, result.data);
        this.books.signal(false, method === 'bookshelf.add', method === 'book.search');
      }
      if (effectMethod === 'manga.sourceSwitch.commit') this.books.signal(true, true);
      return result;
    } finally {
      if (changesAddedBook) {
        this.preparationGeneration += 1;
        this.preparationMutations -= 1;
      }
      if (foregroundRequest) {
        this.foregroundRequests -= 1;
        this.notifyForegroundReadingWork();
        this.scheduler.visibilityChanged();
        this.drainPreparations();
      }
      if (changesSourceReceipts && sourceId.length > 0) this.invalidateSourceReceipt(sourceId);
      if (changesSources) { this.invalidateSourceRegistry(); this.books.signal(true); }
    }
  }

  private async settleCancelledPreparations(scopes: PreparationMutationScope[], uncertainOnly: boolean = false): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const [operation, original] of this.preparationRequests) {
      if (uncertainOnly && !original.uncertain) continue;
      if (!scopes.some((scope: PreparationMutationScope): boolean => scope.kind === 'global' ||
        (scope.sourceId === original.sourceId && (scope.kind === 'source' || scope.bookId === original.bookId)))) continue;
      pending.push(operation.then((): void => {}, async (error: Error): Promise<void> => {
        if (hasTerminalReceipt(error, original.requestId)) return;
        let recovery = original.recovery;
        if (recovery === undefined) {
          recovery = this.reconcilePreparation(original.requestId).then((): void => {
            this.preparationRequests.delete(operation);
          }).finally((): void => { original.recovery = undefined; });
          original.recovery = recovery;
        }
        await recovery;
      }));
    }
    await Promise.all(pending);
  }

  private async reconcilePreparation(requestId: number | undefined): Promise<void> {
    if (requestId !== undefined && !this.closed) {
      const options: BookRequestOptions = { timeoutMs: 5000, shouldCancel: (): boolean => this.closed };
      const cancelled = await this.execute('runtime.cancel', { requestId }, options);
      if (typeof cancelled.data['cancelled'] === 'boolean') {
        const status = (await this.execute('runtime.status', {}, options)).data;
        const ids = status['activeRequestIds'];
        if (!this.closed && status['shuttingDown'] === false && Array.isArray(ids) &&
          ids.length === status['activeRequestCount'] && ids.every((id): boolean =>
            typeof id === 'number' && Number.isSafeInteger(id) && id > 0) &&
          !ids.includes(requestId)) return;
      }
    }
    throw new Error('后台书籍请求尚未确认终止，请稍后重试');
  }

  beginSearch(): void {
    this.scope += 1;
    this.pending.clear();
    this.attempted.clear();
    this.preparationGroups.clear();
    this.preparationVisible = true;
    this.scheduler.visibilityChanged();
  }

  endSearch(): void {
    this.scope += 1;
    this.pending.clear();
    this.preparationGroups.clear();
    this.preparationVisible = false;
    this.scheduler.visibilityChanged();
    // Shared consumers retain their work; requests with no live consumer cancel.
  }

  visibilityChanged(): void { this.scheduler.visibilityChanged(); }

  /** Explicit add succeeds only after Core confirms a locally readable body. */
  addReadableBook(book: JsonObject): Promise<ReaderCoreResultEvent> {
    const seed = this.preparationSeed(book);
    if (seed.sourceId === 'local') return this.request('bookshelf.add', book);
    const key = acquisitionBookKey(seed.sourceId, seed.bookId);
    const existing = this.addingBooks.get(key);
    if (existing?.active === true) return existing.promise;
    const addition: ReadableBookAddition = { active: true, promise: Promise.resolve(undefined as unknown as ReaderCoreResultEvent) };
    const additionEpoch = ++this.additionClock;
    this.additionEpochs.set(key, additionEpoch);
    const generation = this.preparationGeneration;
    const current = (): boolean => !this.closed && this.preparationMutations === 0 &&
      generation === this.preparationGeneration && addition.active &&
      this.additionEpochs.get(key) === additionEpoch;
    const run = async (): Promise<ReaderCoreResultEvent> => {
      try {
        await this.settleCancelledPreparations([{ kind: 'book', sourceId: seed.sourceId, bookId: seed.bookId }], true);
        if (!current()) throw new RemoteReadingGatewayError('cancelled', '书籍准备已取消');
      } catch (error) {
        markPreDispatchReadableAddFailure(error);
        throw error;
      }
      // Publish the begin owner before dispatch, including reentrant adapters.
      // Cancel waits for this metadata request only, never for chapter HTTP.
      let beginDispatched = false;
      addition.begin = Promise.resolve().then((): Promise<ReaderCoreResultEvent> => {
        if (!current()) throw new RemoteReadingGatewayError('cancelled', '书籍准备已取消');
        beginDispatched = true;
        return this.request('reading.preparation', { action: 'begin', sourceId: seed.sourceId,
          bookId: seed.bookId, reason: 'add', pendingAdd: book });
      });
      let result: ReaderCoreResultEvent;
      try {
        result = await addition.begin;
      } catch (error) {
        if (!beginDispatched || error instanceof BookRequestNotDispatchedError) {
          markPreDispatchReadableAddFailure(error);
        }
        throw error;
      }
      const intent = decodeReadingPreparationIntents(result.data).find((row: ReadingPreparationIntent): boolean =>
        row.sourceId === seed.sourceId && row.bookId === seed.bookId && row.state === 'active');
      if (intent === undefined) {
        const missing = new Error('READING_PREPARATION_ADD_INTENT_MISSING');
        markPreDispatchReadableAddFailure(missing);
        throw missing;
      }
      try { return await this.completeReadableAdd(intent, current, 'foreground'); }
      catch (error) { await this.readingPreparations.block(intent, error as Error, current); throw error; }
    };
    addition.promise = Promise.resolve().then(run).finally((): void => {
      if (this.addingBooks.get(key) === addition) this.addingBooks.delete(key);
    });
    this.addingBooks.set(key, addition);
    return addition.promise;
  }

  async cancelReadableBook(sourceId: string, bookId: string): Promise<void> {
    if (sourceId.trim().length === 0 || bookId.trim().length === 0) throw new Error('READING_PREPARATION_INVALID_BOOK');
    const key = acquisitionBookKey(sourceId, bookId);
    const addition = this.addingBooks.get(key);
    if (addition !== undefined) addition.active = false;
    const cancellationEpoch = ++this.additionClock;
    this.additionEpochs.set(key, cancellationEpoch);
    this.scheduler.visibilityChanged();
    let uncertainBegin: Error | undefined;
    if (addition?.begin !== undefined) {
      try { await addition.begin; }
      catch (error) {
        const failure = error as Error;
        if (!(failure instanceof RemoteReadingGatewayError && failure.code === 'cancelled') && !hasTerminalReceipt(failure)) {
          uncertainBegin = failure;
        }
      }
    }
    // A competing strict add or failure can advance the revision once while
    // cancellation is dispatched. Re-read its fact; never cancel read intent.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (this.additionEpochs.get(key) !== cancellationEpoch) return;
      const status = await this.request('reading.preparation', { action: 'status', sourceId, bookId });
      if (this.additionEpochs.get(key) !== cancellationEpoch) return;
      const intent = decodeReadingPreparationIntents(status.data).find((row: ReadingPreparationIntent): boolean =>
        row.sourceId === sourceId && row.bookId === bookId);
      if (intent === undefined) {
        if (uncertainBegin !== undefined) throw new Error('入架请求终止状态尚未确认，请稍后重试取消');
        return;
      }
      if (intent.reason !== 'add' || intent.pendingAdd === undefined || intent.state === 'cancelled') return;
      try {
        await this.request('reading.preparation', { action: 'cancel', sourceId, bookId, revision: intent.revision });
        return;
      } catch (error) { if (attempt > 0) throw error; }
    }
  }

  resumeReadingPreparations(allowed: () => boolean,
    allowCatalogAcquisition: () => boolean = (): boolean => true): Promise<void> {
    if (!this.supportsCapability('reading.preparation.v1')) return Promise.resolve();
    return this.readingPreparations.resume((): boolean => allowed() && !this.closed &&
      this.preparationMutations === 0 && this.foregroundRequests === 0,
      allowCatalogAcquisition);
  }

  private preparationSeed(book: JsonObject): RemoteReadingBookSeed {
    const sourceId = book['sourceId'], bookId = book['bookId'], title = book['title'], author = book['author'];
    if (typeof sourceId !== 'string' || sourceId.trim().length === 0 || typeof bookId !== 'string' ||
      bookId.trim().length === 0 || typeof title !== 'string' || title.trim().length === 0 || typeof author !== 'string')
      throw new Error('READING_PREPARATION_INVALID_BOOK');
    return { sourceId, bookId, title, author, detailUrl: bookId,
      contentKind: book['contentKind'] === 'text' || book['contentKind'] === 'manga' || book['contentKind'] === 'audio' ? book['contentKind'] : undefined,
      coverUrl: stringValue(book['coverUrl']), intro: stringValue(book['intro']), kind: stringValue(book['kind']),
      lastChapter: stringValue(book['lastChapter']) };
  }

  private async completeReadableAdd(intent: ReadingPreparationIntent, current: () => boolean,
    priority: BookRequestPriority): Promise<ReaderCoreResultEvent> {
    const key = acquisitionBookKey(intent.sourceId, intent.bookId);
    const epoch = this.additionEpochs.get(key);
    const ownerCurrent = current;
    current = (): boolean => ownerCurrent() && this.additionEpochs.get(key) === epoch;
    let shelfAddDispatched = false;
    try {
      const book = intent.pendingAdd;
      if (book === undefined) throw new Error('READING_PREPARATION_PENDING_ADD_MISSING');
      const options: BookPreparationOpenOptions = { isCurrent: current, canDispatch: current,
        preparationRevision: intent.revision };
      const session = await this.acquireBook(this.preparationSeed(book), options, priority);
      this.assertCandidateCurrent(options, Number.POSITIVE_INFINITY);
      if (session.contentKind === 'manga') {
        return await this.mangaGateway(options, priority, current).admit(session, book, intent.revision, current,
          (): void => { shelfAddDispatched = true; });
      }
      if (session.contentKind === 'audio') throw new Error('UNSUPPORTED_CONTENT_KIND');
      const readable = await this.verifyCandidateBody(session, options, priority);
      this.assertCandidateCurrent(options, Number.POSITIVE_INFINITY);
      const chapterIndex = readable.preparedChapter?.chapter.chapterIndex;
      if (chapterIndex === undefined) throw new Error('READING_PREPARATION_READABLE_BODY_MISSING');
      const prepared = await this.request('reading.entry.prepare', { sourceId: intent.sourceId, bookId: intent.bookId,
        chapterIndex, neighborOffset: 0 }, { shouldCancel: (): boolean => !current(), canContinue: current, canDispatch: current }, priority);
      this.assertCandidateCurrent(options, Number.POSITIVE_INFINITY);
      if (prepared.data['sourceId'] !== intent.sourceId || prepared.data['bookId'] !== intent.bookId ||
        prepared.data['chapterIndex'] !== chapterIndex || prepared.data['kind'] !== 'ready')
        throw new Error(`READING_PREPARATION_ADD_NOT_READY:${prepared.data['reason'] ?? 'invalidResult'}`);
      shelfAddDispatched = true;
      return await this.request('bookshelf.add', { ...book, requireReadable: true, preparationRevision: intent.revision },
        { shouldCancel: (): boolean => !current(), canContinue: current, canDispatch: current }, priority);
    } catch (error) {
      if (!shelfAddDispatched || error instanceof BookRequestNotDispatchedError) {
        markPreDispatchReadableAddFailure(error);
      }
      throw error;
    }
  }

  prepare(seeds: RemoteReadingBookSeed[], forceRefresh: boolean = false): void {
    this.prepareGroups(seeds.slice(0, 6).map((seed): BookAcquisitionCandidate[] =>
      [{ seed, catalogReady: false, failed: false }]), forceRefresh);
  }

  /** Only the visible book groups own speculative catalog work; never fetch bodies. */
  prepareGroups(groups: BookAcquisitionCandidate[][], forceRefresh: boolean = false): void {
    this.pending.clear();
    this.preparationGroups.clear();
    for (const candidates of groups.slice(0, 6)) {
      if (candidates.length === 0 || candidates[0].seed.sourceId === 'local') continue;
      const key = JSON.stringify(candidates.map((candidate: BookAcquisitionCandidate): (string | undefined)[] =>
        [candidate.seed.sourceId, candidate.seed.bookId, candidate.seed.sourceVersion]));
      this.preparationGroups.add(key);
      if (!forceRefresh && this.attempted.has(key)) continue;
      this.pending.set(key, { candidates, scope: this.scope, forceRefresh });
    }
    this.scheduler.visibilityChanged();
    this.drainPreparations();
  }

  setPreparationVisible(visible: boolean): void {
    this.preparationVisible = visible;
    this.scheduler.visibilityChanged();
    if (visible) this.drainPreparations();
  }

  /** Business fallback for an admitted same-book group, never for a fixed shelf identity. */
  async acquireCandidateGroup(candidates: BookAcquisitionCandidate[], options: BookCandidateOpenOptions = {},
    priority: BookRequestPriority = 'foreground'): Promise<BookAcquisitionAdmission> {
    const deadline = priority === 'background' ? Number.POSITIVE_INFINITY :
      Date.now() + Math.max(1, options.budgetMs ?? 45000);
    const isCurrent = (): boolean => !this.closed && options.isCurrent?.() !== false && Date.now() < deadline;
    this.assertCandidateCurrent(options, deadline);
    const primary = candidates[0]?.seed;
    const title = bookIdentityText(primary?.title ?? '');
    const author = bookAuthorIdentity(primary?.author ?? '', primary?.authorIdentity, primary?.sourceVersion);
    const contentKind = primary?.contentKind ?? 'text';
    const seen = new Set<string>();
    let unverifiedAttempts = 0;
    const ordered = candidates.slice().sort((a: BookAcquisitionCandidate, b: BookAcquisitionCandidate): number =>
      (a.failed ? 2 : a.catalogReady ? 0 : 1) - (b.failed ? 2 : b.catalogReady ? 0 : 1)).filter((candidate: BookAcquisitionCandidate): boolean => {
      const seed = candidate.seed;
      if ((seed.contentKind ?? 'text') !== contentKind) return false;
      // A display grouping is not proof of identity. Blank authors cannot authorize source substitution.
      if (primary !== undefined && (seed.sourceId !== primary.sourceId || seed.bookId !== primary.bookId) &&
        (author.length === 0 || bookIdentityText(seed.title) !== title ||
          bookAuthorIdentity(seed.author, seed.authorIdentity, seed.sourceVersion) !== author)) return false;
      const key = acquisitionBookKey(seed.sourceId, seed.bookId);
      if (seen.has(key)) return false;
      seen.add(key);
      if (priority === 'background' && (candidate.failed && !options.forceRefresh ||
        !candidate.catalogReady && unverifiedAttempts >= 3)) return false;
      if (!candidate.catalogReady) unverifiedAttempts += 1;
      return true;
    });

    const hedgeLimit = priority === 'foreground' && options.requireReadable === true ? HEDGED_CANDIDATE_LIMIT : 1;
    const pending = new Map<number, PendingCandidateProbe>();
    let catalogOwner: CandidateProbe | undefined;
    let nextRank = 0;
    let nextHedgeAt = 0;
    let lastFailureRank = -1;
    let failure: Error = new Error('没有可用的同书候选');
    let terminalFailure: CandidateProbeFailure | undefined;
    const publishCatalog = (): void => {
      // Keep a provisional catalog stable until its probe fails or the
      // caller installs the winner. A later catalog alone cannot seize it.
      if (catalogOwner?.active === true || !isCurrent()) return;
      for (const attempt of pending.values()) {
        if (attempt.probe.catalog === undefined) continue;
        catalogOwner = attempt.probe;
        options.onCatalog?.(attempt.probe.catalog);
        return;
      }
    };
    const startProbe = (candidate: BookAcquisitionCandidate): void => {
      const rank = nextRank++;
      const probe: CandidateProbe = { active: true };
      nextHedgeAt = Date.now() + CANDIDATE_HEDGE_DELAY_MS;
      const current = (): boolean => probe.active && isCurrent();
      const actualOptions: BookPreparationOpenOptions = { ...options, isCurrent: current };
      const acquire = async (): Promise<BookAcquisitionAdmission> => {
        const admission = await this.acquireBookWithBackgroundRefresh(candidate.seed, actualOptions, priority);
        this.assertCandidateCurrent(actualOptions, deadline);
        if ((admission.session.contentKind ?? 'text') !== contentKind ||
          bookIdentityText(admission.session.book.title) !== title ||
          (author.length > 0 && bookAuthorIdentity(admission.session.book.author, admission.session.book.authorIdentity,
            admission.session.sourceVersion) !== author)) {
          throw new RemoteReadingGatewayError('invalidResponse', '详情书名或作者与所选书籍不一致', 'book.detail');
        }
        probe.catalog = admission.session;
        publishCatalog();
        if (options.requireReadable !== true) return admission;
        return { ...admission, session: await this.verifyCandidateBody(admission.session, actualOptions, priority) };
      };
      const completion = acquire().then(
        (admission): CandidateProbeResult => ({ kind: 'admitted', rank, admission }),
        (error: Error): CandidateProbeResult => ({ kind: 'failed', rank, error }),
      );
      pending.set(rank, { probe, completion });
    };

    try {
      while (pending.size > 0 || (terminalFailure === undefined && nextRank < ordered.length)) {
        this.assertCandidateCurrent(options, deadline);
        // An outright failure can advance immediately. Once the hedged group
        // drains, the remaining candidates use the original serial fallback.
        if (pending.size === 0) startProbe(ordered[nextRank]);
        const canHedge = terminalFailure === undefined && nextRank < hedgeLimit && nextRank < ordered.length;
        const outcome = await this.waitForCandidateProbe(pending, options, deadline, canHedge ? nextHedgeAt : undefined);
        this.assertCandidateCurrent(options, deadline);
        if (outcome === undefined) {
          startProbe(ordered[nextRank]);
          continue;
        }
        const completed = pending.get(outcome.rank);
        pending.delete(outcome.rank);
        // Leave the winner's optional background refresh under the original
        // session guard. Only this race's other consumers are retired.
        if (outcome.kind === 'admitted') return outcome.admission;
        if (completed !== undefined) completed.probe.active = false;
        if (!(outcome.error instanceof RemoteReadingGatewayError) || !this.canTryAnotherCandidate(outcome.error)) {
          // Keep the serial terminal boundary. A speculative error cannot
          // retire an earlier probe that may still yield a readable chapter.
          terminalFailure = outcome;
          for (const [rank, attempt] of pending) {
            if (rank < outcome.rank) continue;
            attempt.probe.active = false;
            pending.delete(rank);
          }
        } else if (outcome.rank > lastFailureRank) {
          failure = outcome.error;
          lastFailureRank = outcome.rank;
        }
        this.scheduler.visibilityChanged();
        publishCatalog();
      }
      throw terminalFailure === undefined ? failure : terminalFailure.error;
    } finally {
      for (const attempt of pending.values()) attempt.probe.active = false;
      this.scheduler.visibilityChanged();
    }
  }

  private async waitForCandidateProbe(pending: Map<number, PendingCandidateProbe>, options: BookCandidateOpenOptions,
    deadline: number, nextHedgeAt?: number): Promise<CandidateProbeResult | undefined> {
    const completions: Promise<CandidateProbeResult | undefined>[] = Array.from(pending.values(),
      (attempt: PendingCandidateProbe): Promise<CandidateProbeResult> => attempt.completion);
    let timer = -1;
    if (nextHedgeAt !== undefined) {
      completions.push(new Promise<CandidateProbeResult | undefined>((resolve): void => {
        timer = setTimeout((): void => resolve(undefined), Math.max(0, nextHedgeAt - Date.now()));
      }));
    }
    try { return await this.waitForCandidate(Promise.race(completions), options, deadline); }
    finally { if (timer >= 0) clearTimeout(timer); }
  }

  private canTryAnotherCandidate(error: RemoteReadingGatewayError): boolean {
    if (error.category === 'NETWORK_ENVIRONMENT') return isDomainResolutionFailure(error);
    // Contract/storage/cancellation failures are never masked by another source.
    if (['cancelled', 'identityMismatch', 'sourceVersionChanged', 'storageFailure', 'positionContextStale'].includes(error.code)) return false;
    if (error.capability !== undefined || error.code === 'unsupportedHostCapability') return true;
    return error.code === 'emptyToc' || error.code === 'missingTocUrl' ||
      (error.command === 'chapter.content' && isRemoteSourceFailureKind(remoteReadingFailureKindOf(error))) ||
      ((error.command === 'book.detail' || error.command === 'book.toc') &&
        (error.code === 'commandFailed' || error.code === 'invalidResponse'));
  }

  private assertCandidateCurrent(options: BookCandidateOpenOptions, deadline: number): void {
    if (this.closed || options.isCurrent?.() === false) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    if (Date.now() >= deadline) throw new RemoteReadingGatewayError('cancelled', '验证可用书源超时，已保留已获取的目录，请重试或手动选择书源');
  }

  private async waitForCandidate<T>(operation: Promise<T>, options: BookCandidateOpenOptions, deadline: number): Promise<T> {
    let timer: number = -1;
    const cancelled = new Promise<T>((_resolve, reject): void => {
      const check = (): void => {
        try { this.assertCandidateCurrent(options, deadline); }
        catch (error) { reject(error); return; }
        timer = setTimeout(check, Math.min(100, Math.max(1, deadline - Date.now())));
      };
      check();
    });
    try { return await Promise.race([operation, cancelled]); }
    finally { if (timer >= 0) clearTimeout(timer); }
  }

  private async verifyCandidateBody(session: RemoteReadingSession, options: BookPreparationOpenOptions,
    priority: BookRequestPriority): Promise<RemoteReadingSession> {
    this.assertReadableSource(session.identity.sourceId);
    const { sourceId, bookId } = session.identity;
    const revision = this.readingProjectionRevision(sourceId, bookId);
    const isCurrent = (): boolean => options.isCurrent?.() !== false && this.sourceIsReadable(sourceId) &&
      revision === this.readingProjectionRevision(sourceId, bookId);
    if (session.contentKind === 'manga') {
      await this.mangaGateway(options, priority, isCurrent).verify(session, isCurrent, options.preparationRevision);
      return session;
    }
    if (session.contentKind === 'audio') throw new Error('UNSUPPORTED_CONTENT_KIND');
    if (preparedRemoteChapterMatches(session.preparedChapter, session, undefined, revision)) return session;
    const gatewayRuntime: ReadingGatewayRuntime = {
      bookAcquisitions: (): BookAcquisitionCoordinator => this,
      supportsCoreCapability: (capability: string): boolean => this.supportsCapability(capability),
      request: (method: string, params: JsonObject = {}, requestOptions: RequestOptions = {}): Promise<ReaderCoreResultEvent> =>
        this.request(method, this.withPreparationRevision(method, params, options.preparationRevision), { ...requestOptions, canContinue: isCurrent,
          canDispatch: options.canDispatch }, priority),
    };
    const entries = session.entries
      .filter((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)
      .slice(0, 3);
    for (let index = 0; index < entries.length; index += 1) {
      try {
        const chapter = await ReadingSessionGateway.loadRemoteChapter(gatewayRuntime, session, entries[index].index, isCurrent);
        if (!isCurrent()) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
        return withPreparedRemoteChapter(session, chapter, revision);
      } catch (error) {
        if (!isCurrent()) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
        if (remoteReadingFailureKindOf(error) === 'SOURCE_CONTENT_EMPTY' && index + 1 < entries.length) continue;
        throw error;
      }
    }
    throw new RemoteReadingSourceError('SOURCE_CONTENT_EMPTY', '目录没有可验证的正文章节', 'chapter.content');
  }

  private mangaGateway(options: BookPreparationOpenOptions, priority: BookRequestPriority,
    current: () => boolean): MangaAdmissionGateway {
    const owner = this.runtime;
    if (owner === undefined) throw new Error('MANGA_ADMISSION_HOST_REQUIRED');
    return new MangaAdmissionGateway({
      supportsCoreCapability: (capability: string): boolean => this.supportsCapability(capability),
      request: (method: string, params: JsonObject = {}, requestOptions: RequestOptions = {}): Promise<ReaderCoreResultEvent> =>
        this.request(method, params, { ...requestOptions, canContinue: current, canDispatch: options.canDispatch }, priority),
      imageResources: readingImageResourcesOf(owner),
    });
  }

  async acquireBook(seed: RemoteReadingBookSeed, options: BookPreparationOpenOptions = {},
    priority: BookRequestPriority = 'foreground'): Promise<RemoteReadingSession> {
    if (options.isCurrent?.() === false || this.closed) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    if (priority === 'foreground') this.preemptBackgroundAcquisitions(seed.sourceId, seed.bookId);
    // Register a known-source join before yielding: another caller may leave
    // in this same turn, but must not orphan a request this caller now needs.
    if (!this.registryReady || this.dirtySources.has(seed.sourceId)) await this.ensureSources(seed.sourceId);
    if (options.isCurrent?.() === false || this.closed) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    // Apply the same category boundary before on-disk cache reuse.
    // A type-0 review directory is not a novel even when its old body is cached.
    this.assertReadableSource(seed.sourceId);
    const declaredContentKind = seed.contentKind;
    // New candidates may borrow a current source hint. Shelf owners first
    // supply the exact durable type through their existing Core read.
    const contentKind = this.presentationContentKind(seed);
    if (contentKind !== seed.contentKind) seed = { ...seed, contentKind };
    const version = this.versions.get(seed.sourceId);
    const key = JSON.stringify([seed.sourceId, seed.bookId, version, options.preparationRevision ?? null]);
    const consumer: BookConsumer = { active: true, isCurrent: options.isCurrent, canDispatch: options.canDispatch };
    const jobs = options.forceRefresh ? this.refreshes : this.jobs;
    let job = jobs.get(key) ?? (!options.forceRefresh ? this.refreshes.get(key) : undefined);
    if (job !== undefined && this.bookJobCancelled(job)) {
      await this.waitForCandidate(job.promise.catch((_error: Error): void => {}), options, Number.POSITIVE_INFINITY);
      return this.acquireBook(seed, options, priority);
    }
    const admission = options.forceRefresh && job === undefined ? this.jobs.get(key) : undefined;
    if (admission !== undefined) {
      // Finish the cache-first acquisition before starting the refresh. A
      // foreground waiter can keep that dependency alive and dispatch it.
      const pending = priority === 'foreground' && !this.bookJobCancelled(admission) ?
        this.joinBookJob(admission, consumer, priority) : this.waitForCandidate(admission.promise, options, Number.POSITIVE_INFINITY);
      await pending.catch((_error: Error): void => {});
      return this.acquireBook(seed, options, priority);
    }
    if (job !== undefined) {
      const session = await this.joinBookJob(job, consumer, priority);
      if ((session.contentKind ?? 'text') !== (seed.contentKind ?? 'text')) return this.acquireBook(seed, options, priority);
      return session;
    }
    const next: BookJob = { id: ++this.nextAcquisitionId, priority,
      started: false, consumers: [consumer], sourceId: seed.sourceId, bookId: seed.bookId, preempted: false, cancelled: false,
      preparationRevision: options.preparationRevision,
      promise: Promise.resolve(undefined as unknown as RemoteReadingSession) };
    // The process shares one detail→TOC chain only while a real consumer owns it.
    // Starting a request does not grant it a lifetime beyond every caller.
    next.promise = this.openBook(seed, version, next, options.forceRefresh === true)
      .then((session: RemoteReadingSession): RemoteReadingSession => {
        if (declaredContentKind !== undefined && (session.contentKind ?? 'text') !== declaredContentKind)
          throw new RemoteReadingGatewayError('invalidInput', '书籍类型与当前请求不一致，请重新打开书籍。');
        return session;
      }).finally((): void => {
        if (jobs.get(key) === next) jobs.delete(key);
        this.scheduler.visibilityChanged();
        this.drainPreparations();
      });
    jobs.set(key, next);
    return this.consumeJob(next, consumer);
  }

  private joinBookJob(job: BookJob, consumer: BookConsumer, priority: BookRequestPriority): Promise<RemoteReadingSession> {
    job.consumers.push(consumer);
    if (priority === 'foreground') {
      job.priority = priority;
      this.scheduler.promote(job.id);
    }
    this.scheduler.visibilityChanged();
    return this.consumeJob(job, consumer);
  }

  private async consumeJob(job: BookJob, consumer: BookConsumer): Promise<RemoteReadingSession> {
    try {
      const session = await this.waitForCandidate(job.promise,
        { isCurrent: consumer.isCurrent }, Number.POSITIVE_INFINITY);
      if (this.closed || consumer.isCurrent?.() === false) {
        throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
      }
      return session;
    } finally {
      consumer.active = false;
      this.scheduler.visibilityChanged();
    }
  }

  private bookJobCancelled(job: BookJob): boolean {
    if (this.closed || job.preempted || job.cancelled) return true;
    if (!job.consumers.some((consumer: BookConsumer): boolean =>
      consumer.active && consumer.isCurrent?.() !== false)) {
      job.cancelled = true;
      return true;
    }
    return false;
  }

  private preemptBackgroundAcquisitions(sourceId: string, bookId: string): void {
    for (const jobs of [this.jobs, this.refreshes]) {
      for (const job of jobs.values()) {
        if (this.bookJobCancelled(job) || job.priority !== 'background') continue;
        if (job.started && (job.sourceId !== sourceId || job.bookId !== bookId)) {
          // Unlike navigation detachment, a foreground preemption explicitly
          // cancels speculative Core/JS work so the reading lane is released.
          job.preempted = true;
        }
      }
    }
    this.scheduler.visibilityChanged();
  }

  private hasForegroundAcquisition(): boolean {
    if (this.foregroundRequests > 0) return true;
    for (const jobs of [this.jobs, this.refreshes]) {
      for (const job of jobs.values()) if (!this.bookJobCancelled(job) && job.priority === 'foreground') return true;
    }
    return false;
  }

  private withCatalogFreshness(session: RemoteReadingSession): RemoteReadingSession {
    const at = session.catalogAt;
    const now = Date.now();
    const refreshRecommended = at === undefined || !Number.isFinite(at) || at > now || now - at >= CACHE_FRESH_MS;
    return session.refreshRecommended === refreshRecommended ? session : { ...session, refreshRecommended };
  }

  /**
   * Admit the fastest known session and refresh it in the background only
   * when the admitted catalog recommends a refresh. Keeping this decision in
   * the process coordinator prevents page layers from peeking at cache state.
   */
  async acquireBookWithBackgroundRefresh(seed: RemoteReadingBookSeed,
    options: RemoteReadingOpenOptions = {}, priority: BookRequestPriority = 'foreground',
    canDispatchBackground?: () => boolean):
    Promise<BookAcquisitionAdmission> {
    const session = await this.acquireBook(seed, options, priority);
    if (options.isCurrent?.() === false || this.closed) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    if (!bookAdmissionNeedsBackgroundRefresh(session, options.forceRefresh === true) ||
      this.versions.get(seed.sourceId) === undefined) return { session };
    const backgroundRefresh = this.acquireBook(seed,
      { forceRefresh: true, isCurrent: options.isCurrent, canDispatch: canDispatchBackground ?? options.canDispatch }, 'background');
    // The process owns failure recording even if its page/viewport subscriber
    // has gone away. Keep the original promise rejectable for active callers.
    void backgroundRefresh.catch((_error: Error): void => {});
    return { session, backgroundRefresh };
  }

  async currentSourceVersion(sourceId: string): Promise<string | undefined> {
    await this.ensureSources(sourceId);
    return this.versions.get(sourceId);
  }

  beginAttempt(): number {
    this.attemptClock = Math.max(Date.now(), this.attemptClock + 1);
    return this.attemptClock;
  }

  async reportVerdict(session: RemoteReadingSession, chapterIndex: number, chapterUrl: string,
    contentVersion: string, bodyVersion: string | undefined, processingVersion: string | undefined,
    message?: string, checkedAt: number = this.beginAttempt(), isCurrent?: () => boolean): Promise<void> {
    const version = session.sourceVersion;
    if (version === undefined || version.length === 0 || session.acquisitionMode === 'offline' ||
      session.catalogVersion === undefined || session.contextVersion === undefined ||
      bodyVersion === undefined || processingVersion === undefined) return;
    const acquisition: JsonObject = { schemaVersion: 2, sourceVersion: version,
      catalogVersion: session.catalogVersion, contextVersion: session.contextVersion,
      chapterIndex, chapterUrl, contentVersion, projectionVersion: 'reader-document-v1',
      bodyVersion, processingVersion,
      stage: message === undefined ? 'readable' : 'failed', checkedAt };
    if (message !== undefined) { acquisition['message'] = message; acquisition['failureStage'] = 'chapter'; }
    // Runtime startup yields before dispatch. Preserve the owner's guard up
    // to Core admission so a retired probe cannot publish a queued verdict.
    const options: BookRequestOptions = isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() };
    await this.request('search-book.put', { origin: session.identity.sourceId, bookUrl: session.identity.bookId, acquisition }, options);
  }

  close(): void {
    this.closed = true;
    this.preparationGeneration += 1;
    this.preparationRequests.clear();
    this.readingPreparations.close();
    this.scope += 1;
    this.pending.clear();
    this.stopForegroundObservation?.();
    this.scheduler.close();
    this.jobs.clear();
    this.refreshes.clear();
    this.books.close();
    this.foregroundReadingListeners.clear();
  }

  private withPreparationRevision(method: string, params: JsonObject, revision: number | undefined): JsonObject {
    return revision !== undefined && (method === 'book.detail' || method === 'book.toc' || method === 'chapter.content' ||
      method === 'cache.book.prefetch') ? { ...params, preparationRevision: revision } : params;
  }

  private async openBook(seed: RemoteReadingBookSeed, version: string | undefined, job: BookJob,
    forceRefresh: boolean): Promise<RemoteReadingSession> {
    const attemptId = this.beginAttempt();
    const started = Date.now();
    const processCurrent = (): boolean => !this.bookJobCancelled(job) && this.versions.get(seed.sourceId) === version &&
      this.sourceIsReadable(seed.sourceId);
    const stored = await this.request('search-book.get', { origin: seed.sourceId, bookUrl: seed.bookId },
      { shouldCancel: (): boolean => !processCurrent() });
    const row = objectValue(stored.data['book']);
    if ((typeof row?.['origin'] === 'string' && row['origin'] !== seed.sourceId) ||
      (typeof row?.['bookUrl'] === 'string' && row['bookUrl'] !== seed.bookId)) {
      throw new RemoteReadingGatewayError('identityMismatch', 'search-book.get returned a different identity');
    }
    const facts = objectValue(row?.['acquisition']);
    const current = version !== undefined && facts?.['sourceVersion'] === version;
    const currentRow = current ? row : undefined;
    const persistedDetailUrl = current ? stringValue(facts?.['detailUrl'])?.trim() : undefined;
    const effectiveDetailUrl = persistedDetailUrl !== undefined && persistedDetailUrl.length > 0 &&
      seed.detailUrl === seed.bookId ? persistedDetailUrl : seed.detailUrl;
    const actual: RemoteReadingBookSeed = { sourceId: seed.sourceId, bookId: seed.bookId,
      detailUrl: effectiveDetailUrl, contentKind: seed.contentKind,
      title: stringValue(currentRow?.['name']) ?? seed.title, author: stringValue(currentRow?.['author']) ?? seed.author,
      coverUrl: stringValue(currentRow?.['coverUrl']) ?? seed.coverUrl, intro: stringValue(currentRow?.['intro']) ?? seed.intro,
      kind: stringValue(currentRow?.['kind']) ?? seed.kind, lastChapter: stringValue(currentRow?.['latestChapterTitle']) ?? seed.lastChapter,
      searchVariables: version !== undefined && seed.sourceVersion === version ? seed.searchVariables : [],
      sourceVersion: version };
    actual.authorIdentity = readBookAuthorIdentity(current ? facts?.['authorIdentity'] : seed.authorIdentity, actual.author, version);
    let storedVariablesValid = true;
    if (current && typeof row?.['variable'] === 'string') {
      try {
        actual.searchVariables = decodeRemoteReadingVariables(
          JSON.parse(row['variable'] as string),
          'search-book.get',
          true,
        );
      } catch (_) {
        // A legacy or partially-written continuation is a cache miss, not a
        // permanent book-open failure. The fresh detail response replaces it.
        storedVariablesValid = false;
        actual.searchVariables = seed.sourceVersion === version ? seed.searchVariables : [];
      }
    }
    const isCurrent = (): boolean => processCurrent();
    const canDispatch = (): boolean => (job.priority !== 'background' || !this.hasForegroundAcquisition()) &&
      (job.started || job.consumers.some((consumer: BookConsumer): boolean =>
      consumer.active && consumer.isCurrent?.() !== false && consumer.canDispatch?.() !== false));
    const gatewayRuntime: ReadingGatewayRuntime = {
      request: (method: string, params?: JsonObject, options?: RequestOptions): Promise<ReaderCoreResultEvent> =>
        this.request(method, this.withPreparationRevision(method, params ?? {}, job.preparationRevision), { ...options, shouldCancel: (): boolean => !isCurrent(),
          canContinue: processCurrent, canDispatch, onDispatch: (): void => { job.started = true; } }, job.priority, job.id),
    };
    let cacheFailure: RemoteReadingGatewayError | undefined;
    if (!forceRefresh) {
      try {
        const contextIsCurrent = current && storedVariablesValid && typeof facts?.['catalogAt'] === 'number';
        const cached = await ReadingSessionGateway.openCachedCatalogSession(
          gatewayRuntime, actual, isCurrent, contextIsCurrent, seed.contentKind === 'manga');
        if (this.closed) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消', 'cache.book.status');
        if (this.bookJobCancelled(job)) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消', 'cache.book.status');
        if (!isCurrent()) throw new RemoteReadingGatewayError('sourceVersionChanged', '书源规则已更新，请重试', 'cache.book.status');
        return this.withCatalogFreshness({ ...cached, sourceVersion: version ?? (seed.contentKind === 'manga' ? cached.sourceVersion : undefined),
          contentKind: current && facts?.['contentKind'] === 'manga' ? 'manga' :
            current && facts?.['contentKind'] === 'audio' ? 'audio' : seed.contentKind ?? 'text',
          catalogAt: cached.catalogAt ?? (typeof facts?.['catalogAt'] === 'number' ? facts['catalogAt'] as number : undefined),
          requiresContextRefresh: (!contextIsCurrent || cached.requiresContextRefresh === true) && version !== undefined });
      } catch (error) {
        if (this.bookJobCancelled(job)) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
        const classified = classifyRemoteReadingCommandFailure('cache.book.status', error);
        if (classified.code !== 'cachedSessionUnavailable') this.books.signal();
        if (!isRemoteReadingCacheRecoveryEligible(classified)) throw classified;
        cacheFailure = classified;
      }
    }
    if (version === undefined) {
      throw new RemoteReadingGatewayError('cachedSessionUnavailable', '书源已停用或删除，且本机没有可读目录',
        'cache.book.status', undefined, undefined, cacheFailure);
    }
    let targetSeed = actual;
    let searchedFreshDetail = false;
    if (!current && parseLegadoRequestDescriptor(actual.detailUrl).hasInlineOptions) {
      searchedFreshDetail = true;
      const fresh = await this.tryResolveFreshDetailTarget(gatewayRuntime, seed, actual, version, isCurrent, job);
      if (fresh !== undefined) {
        targetSeed = { ...actual, detailUrl: fresh.detailUrl, searchVariables: fresh.searchVariables };
      }
    }
    let session: RemoteReadingSession;
    try {
      try {
        session = await ReadingSessionGateway.openRemoteSession(
          gatewayRuntime, targetSeed, { isCurrent, allowMangaCatalog: seed.contentKind === 'manga' });
      } catch (detailError) {
        if (this.bookJobCancelled(job)) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
        if (searchedFreshDetail || !isCurrent() || !isBookDetailHttpAuthRejection(detailError)) {
          throw detailError;
        }
        searchedFreshDetail = true;
        const fresh = await this.tryResolveFreshDetailTarget(gatewayRuntime, seed, actual, version, isCurrent, job);
        if (fresh === undefined || (fresh.detailUrl === targetSeed.detailUrl &&
          sameRemoteVariables(fresh.searchVariables, targetSeed.searchVariables))) {
          throw detailError;
        }
        targetSeed = { ...actual, detailUrl: fresh.detailUrl, searchVariables: fresh.searchVariables };
        session = await ReadingSessionGateway.openRemoteSession(
          gatewayRuntime, targetSeed, { isCurrent, allowMangaCatalog: seed.contentKind === 'manga' });
      }
    } catch (error) {
      if (this.bookJobCancelled(job)) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
      const classified = classifyRemoteReadingCommandFailure('book.toc', error);
      const failure = cacheFailure === undefined ? classified : new RemoteReadingGatewayError(classified.code,
        classified.message, classified.command, classified.capability, classified.diagnostic, classified, classified.category,
        classified.transientTransport, cacheFailure.category);
      this.books.signal();
      if (isCurrent() && version !== undefined && !failure.transientTransport &&
        acquisitionFailureCategoryConfirmed(failure.category) && this.canTryAnotherCandidate(failure)) {
        try {
          await this.request('search-book.put', { origin: seed.sourceId, bookUrl: seed.bookId,
            acquisition: { schemaVersion: 2, sourceVersion: version, checkedAt: attemptId,
              failureStage: forceRefresh ? 'refresh' : failure.command === 'book.detail' ? 'detail' : 'catalog',
              stage: 'failed', failureCategory: failure.category, message: errorMessageOf(failure) } },
            { shouldCancel: (): boolean => !isCurrent() });
        } catch (_publicationError) { /* A failed fact publication never erases the original source failure. */ }
      }
      throw failure;
    }
    if (this.bookJobCancelled(job)) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    if (!isCurrent() || (session.sourceVersion !== undefined && session.sourceVersion !== version)) {
      this.registryReady = false;
      throw new RemoteReadingGatewayError('sourceVersionChanged', '书源规则已更新，请重试');
    }
    return this.withCatalogFreshness({ ...session, sourceVersion: version, catalogAt: session.catalogAt ?? started });
  }

  private async tryResolveFreshDetailTarget(gatewayRuntime: ReadingGatewayRuntime, seed: RemoteReadingBookSeed,
    actual: RemoteReadingBookSeed, version: string, isCurrent: () => boolean, job: BookJob): Promise<ResolvedDetailTarget | undefined> {
    try {
      return await this.resolveFreshDetailTarget(gatewayRuntime, seed, actual, version, isCurrent, job);
    } catch (searchError) {
      if (this.bookJobCancelled(job)) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
      if (searchError instanceof RemoteReadingGatewayError &&
        (searchError.code === 'cancelled' || searchError.code === 'sourceVersionChanged')) {
        throw searchError;
      }
      return undefined;
    }
  }

  private async resolveFreshDetailTarget(gatewayRuntime: ReadingGatewayRuntime, seed: RemoteReadingBookSeed,
    actual: RemoteReadingBookSeed, version: string, isCurrent: () => boolean, job: BookJob): Promise<ResolvedDetailTarget | undefined> {
    const expectedTitle = bookIdentityText(actual.title);
    const expectedAuthor = bookAuthorIdentity(actual.author, actual.authorIdentity, version);
    if (expectedTitle.length === 0 || expectedAuthor.length === 0) return undefined;
    const searchResult = await gatewayRuntime.request('book.search', {
      sourceId: seed.sourceId,
      keyword: actual.title,
      page: 1,
    });
    if (!isCurrent() || this.bookJobCancelled(job)) {
      throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    }
    if (searchResult.data['sourceId'] !== undefined && searchResult.data['sourceId'] !== seed.sourceId) return undefined;
    const searchVersion = stringValue(searchResult.data['sourceVersion']);
    if (searchVersion !== undefined && searchVersion !== version) {
      throw new RemoteReadingGatewayError('sourceVersionChanged', '书源规则已更新，请重试');
    }
    const rawBooks = searchResult.data['books'];
    if (!Array.isArray(rawBooks)) return undefined;
    const oldDescriptor = parseLegadoRequestDescriptor(actual.detailUrl);
    const exactCanonicalMatches: ResolvedDetailTarget[] = [];
    const fallbackMatches: ResolvedDetailTarget[] = [];
    for (const item of rawBooks) {
      const row = objectValue(item);
      if (row === undefined) continue;
      const candDetailUrl = (stringValue(row['detailUrl']) ?? stringValue(row['bookUrl']) ?? stringValue(row['bookId']))?.trim();
      if (candDetailUrl === undefined || candDetailUrl.length === 0) continue;
      const candTitle = stringValue(row['title']);
      if (candTitle === undefined || bookIdentityText(candTitle) !== expectedTitle) continue;
      const candAuthorRaw = stringValue(row['author']) ?? '';
      const candAuthorProof = readBookAuthorIdentity(row['authorIdentity'], candAuthorRaw, searchVersion ?? version);
      const candAuthor = bookAuthorIdentity(candAuthorRaw, candAuthorProof, searchVersion ?? version);
      if (candAuthor.length === 0 || candAuthor !== expectedAuthor) continue;
      if (typeof row['contentKind'] === 'string' && actual.contentKind !== undefined && row['contentKind'] !== actual.contentKind) continue;
      let candVariables: RemoteReadingVariable[];
      try {
        candVariables = decodeRemoteReadingVariables(row['variables'], 'book.detail', true);
      } catch (_invalidVars) {
        continue;
      }
      const candDescriptor = parseLegadoRequestDescriptor(candDetailUrl);
      const matchKind = classifyDetailCandidateMatch(oldDescriptor, candDescriptor);
      if (matchKind === 'reject') continue;
      const target: ResolvedDetailTarget = { detailUrl: candDetailUrl, searchVariables: candVariables };
      if (matchKind === 'exact') {
        exactCanonicalMatches.push(target);
      } else {
        fallbackMatches.push(target);
      }
    }
    if (exactCanonicalMatches.length > 0) {
      return pickUnambiguousDetailTarget(exactCanonicalMatches);
    }
    return pickUnambiguousDetailTarget(fallbackMatches);
  }

  private drainPreparations(): void {
    while (!this.closed && !this.hasForegroundAcquisition() && this.preparationVisible && this.preparationActive < 2 && this.pending.size > 0) {
      const key = this.pending.keys().next().value;
      if (key === undefined) return;
      const task = this.pending.get(key);
      this.pending.delete(key);
      if (task === undefined || task.scope !== this.scope) continue;
      this.attempted.add(key);
      this.preparationActive += 1;
      void this.prepareOne(task, key).catch((error: Error): void => {
        if (error instanceof RemoteReadingGatewayError && error.code === 'cancelled' && task.scope === this.scope) {
          this.attempted.delete(key);
          if (this.preparationGroups.has(key)) this.pending.set(key, task);
        }
      }).finally((): void => {
        this.preparationActive -= 1;
        this.drainPreparations();
      });
    }
  }

  private async prepareOne(task: Preparation, key: string): Promise<void> {
    const isCurrent = (): boolean => !this.closed && task.scope === this.scope && this.preparationGroups.has(key);
    await this.acquireCandidateGroup(task.candidates, { forceRefresh: task.forceRefresh, isCurrent,
      canDispatch: (): boolean => this.preparationVisible }, 'background');
  }

  private async ensureSources(sourceId: string): Promise<void> {
    if (!this.dirtySources.has(sourceId) && (this.registryReady || this.knownSources.has(sourceId))) return;
    const exactSource = this.supportsCapability('source.list.byId.v1') ? sourceId : undefined;
    let pending = this.sourceLoads.get(exactSource);
    if (pending === undefined) {
      const params: JsonObject = exactSource !== undefined ? { sourceId: exactSource } :
        this.supportsCapability('source.list.summary.v1') ? { includeBookSource: false } : {};
      pending = this.request('source.list', params).then((result): void => {
        if (!Array.isArray(result.data['sources'])) throw new Error('书源列表回执无效');
      }).finally((): void => {
        this.sourceLoads.delete(exactSource);
      });
      this.sourceLoads.set(exactSource, pending);
    }
    await pending;
    if (this.closed) throw new Error('书籍任务已关闭');
    if (this.dirtySources.has(sourceId) || (!this.registryReady && !this.knownSources.has(sourceId)))
      await this.ensureSources(sourceId);
  }

  private observeSources(data: JsonObject, complete: boolean): void {
    const rows = data['sources'];
    if (!Array.isArray(rows)) return;
    const versions = complete ? new Map<string, string>() : new Map(this.versions);
    const categories = complete ? new Map<string, ReaderSourceCategory>() : new Map(this.sourceCategories);
    for (const value of rows) {
      const source = objectValue(value);
      if (source === undefined || typeof source['sourceId'] !== 'string') continue;
      const id = source['sourceId'] as string;
      const raw = objectValue(source['bookSource']);
      categories.set(id, classifyReaderSource({ bookSourceType: source['bookSourceType'] ?? raw?.['bookSourceType'], sourceId: id,
        name: stringValue(source['name']) ?? stringValue(raw?.['bookSourceName']),
        group: stringValue(source['bookSourceGroup']) ?? stringValue(raw?.['bookSourceGroup']),
        baseUrl: stringValue(source['baseUrl']) ?? stringValue(raw?.['bookSourceUrl']) }));
      if (source['enabled'] !== true || typeof source['sourceVersion'] !== 'string') { versions.delete(id); continue; }
      versions.set(id, source['sourceVersion'] as string);
    }
    this.versions = versions;
    this.sourceCategories = categories;
    if (complete) {
      this.registryReady = true;
      this.dirtySources.clear();
    }
  }

  private sourceIsReadable(sourceId: string): boolean {
    const category = this.sourceCategories.get(sourceId);
    // A stopped/deleted ordinary source may still have a readable offline book.
    return category === undefined || readerSourceCategoryIsReadable(category);
  }

  private assertReadableSource(sourceId: string): void {
    if (!this.sourceIsReadable(sourceId)) throw new RemoteReadingGatewayError('invalidInput',
      '此书源提供书评或其他非阅读内容，请返回搜索选择小说正文书源', 'source.list');
  }

  private observeChangedBooks(method: string, params: JsonObject, data: JsonObject): void {
    if (method === 'book.search' && Array.isArray(data['books'])) {
      for (const value of data['books']) this.books.identify(data['sourceId'] ?? params['sourceId'], objectValue(value)?.['bookId']);
    } else if (method === 'change.bookSource' && Array.isArray(data['candidates'])) {
      for (const value of data['candidates']) {
        const row = objectValue(value);
        this.books.identify(row?.['sourceId'], row?.['bookUrl']);
      }
    } else {
      this.books.identify(params['sourceId'] ?? params['origin'], params['bookId'] ?? params['bookUrl'] ?? objectValue(params['book'])?.['bookId']);
    }
  }
}
