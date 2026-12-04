import { decodeReaderDirectoryDisplayMetadata } from '../../../common/reading/ReaderDirectoryDisplayMetadata';
import { decodeBookSearchResult, type SearchSource } from '../../../app/services/SearchService';
import { BookSearchPageProgress, readBookSearchPageReceipt } from '../../../app/library/BookSearchPageProgress';
import { isReaderCoreTransactionPendingError, type JsonObject } from '@reader/core-harmony';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import {
  type PendingSourceSwitch,
  type RemoteReadingBookSeed,
  type RemoteReadingSession,
  type RemoteReadingTocEntry,
  type RemoteReadingVariable,
  type SourceSwitchCandidate,
  type SourceSwitchCommitOutcome,
  type SourceSwitchCommitParams,
  type SourceSwitchNewTocEntry,
  type SourceSwitchOperationHead,
  type SourceSwitchOperationQuery,
  type SourceSwitchProbeQuery,
  type SourceSwitchRegistryEntry,
  type SourceSwitchRollbackResult,
  type SourceSwitchTargetToc,
  type SourceSwitchTargetTocEntry,
  type SourceSwitchTransactionId,
} from '../../../common/SourceSwitchContracts';
import {
  assertNonBlankString,
  decodeMatchedChapter,
  decodeShelfBook,
  durableRequestOptions,
  matchesCandidateBook,
  normalizeBookName,
  normalizeChapterTitle,
  optionalNumber,
  optionalString,
  requestOptions,
  requireNonNegativeInteger,
  requireObject,
  requirePositiveSequence,
  requireString,
  requireStringMap,
} from './SourceSwitchWireDecoders';

/**
 * Resolves the target detail before fetching its chapter table. `book.toc`
 * cannot infer a TOC request from `{sourceId, bookId}` alone: the Core wire
 * contract requires the `tocUrl` and rule variables produced by
 * `book.detail`. Both remote commands need the `http.execute` host.
 */
export async function fetchTargetToc(
  runtimeOwner: ReaderRuntimeOwner,
  sourceId: string,
  bookId: string,
  isCurrent: (() => boolean) | undefined = undefined,
  candidate: SourceSwitchCandidate | undefined = undefined,
): Promise<SourceSwitchTargetToc> {
  assertNonBlankString(sourceId, 'sourceId');
  assertNonBlankString(bookId, 'bookId');

  const coordinator = runtimeOwner.bookAcquisitions?.();
  if (coordinator !== undefined) {
    if (candidate !== undefined && (candidate.sourceId !== sourceId || candidate.bookUrl !== bookId)) {
      throw new Error('source switch candidate identity mismatch');
    }
    // Live candidates can precede their durable search row. The shared
    // coordinator already reconciles that row and its rule-bound variables.
    let seed: RemoteReadingBookSeed;
    if (candidate !== undefined) {
      seed = { sourceId, bookId, detailUrl: bookId, title: candidate.bookName,
        contentKind: candidate.category === 'comic' ? 'manga' : 'text',
        author: candidate.author ?? '', authorIdentity: candidate.authorIdentity,
        sourceVersion: candidate.sourceVersion, searchVariables: candidate.searchVariables,
        coverUrl: candidate.coverUrl, lastChapter: candidate.latestChapterTitle };
    } else {
      const stored = await runtimeOwner.request('search-book.get', { origin: sourceId, bookUrl: bookId });
      const book = requireObject(stored.data['book'], 'search-book.get');
      seed = { sourceId, bookId, detailUrl: bookId,
        title: requireString(book, 'name', 'search-book.get'), author: optionalString(book, 'author') ?? '' };
    }
    if (isCurrent?.() === false) throw new Error('source switch aborted');
    const session = await coordinator.acquireBook(seed, { isCurrent });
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

  const detail = await runtimeOwner.request(
    'book.detail',
    {
      sourceId,
      book: { bookId },
      bookUrl: bookId,
    },
    requestOptions(isCurrent),
  );
  const detailBook = requireObject(detail.data['book'], 'book.detail book');
  const detailSourceId = requireString(detail.data, 'sourceId', 'book.detail');
  const detailBookId = requireString(detailBook, 'bookId', 'book.detail book');
  if (detailSourceId !== sourceId || detailBookId !== bookId) {
    throw new Error('book.detail returned a mismatched composite key');
  }
  // An absent/blank TOC URL is not recoverable by `book.toc`; fail before a
  // knowingly invalid Core request instead of silently substituting bookId.
  const tocUrl = requireString(detail.data, 'tocUrl', 'book.detail');
  const bookName = requireString(detailBook, 'title', 'book.detail book');
  const author = optionalString(detailBook, 'author') ?? '';
  const coverUrl = optionalString(detailBook, 'coverUrl');
  const latestChapterTitle = optionalString(detailBook, 'lastChapter');
  const intro = optionalString(detailBook, 'intro');
  const kind = optionalString(detailBook, 'kind');
  // `book.toc` variables are optional in the Core contract (serde default
  // empty map); `book.detail` only emits them when the source's rules produce
  // any. Requiring an object here would fail-closed against real sources
  // whose detail rules carry no variables.
  const rawVariables = detail.data['variables'];
  const variables: JsonObject =
    rawVariables === undefined || rawVariables === null
      ? {}
      : requireStringMap(rawVariables, 'variables', 'book.detail');

  const result = await runtimeOwner.request(
    'book.toc',
    { sourceId, bookId, tocUrl, variables },
    requestOptions(isCurrent),
  );
  const rawSourceId = result.data['sourceId'];
  const rawBookId = result.data['bookId'];
  if (rawSourceId !== sourceId || rawBookId !== bookId) {
    throw new Error('book.toc returned a mismatched composite key');
  }
  const rawToc = result.data['toc'];
  if (!Array.isArray(rawToc)) {
    throw new Error('book.toc returned invalid data');
  }
  const entries: SourceSwitchTargetTocEntry[] = [];
  const readingEntries: RemoteReadingTocEntry[] = [];
  for (const raw of rawToc) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('book.toc returned a non-object entry');
    }
    const entry = raw as JsonObject;
    const index = requireNonNegativeInteger(entry, 'index', 'book.toc');
    const title = requireString(entry, 'title', 'book.toc');
    const url = requireString(entry, 'url', 'book.toc');
    const rawEntryVariables = entry['variables'];
    const entryVariables = rawEntryVariables === undefined || rawEntryVariables === null
      ? {}
      : requireStringMap(rawEntryVariables, 'variables', 'book.toc');
    entries.push({ index, title, url, variables: entryVariables });
    const level = optionalNumber(entry, 'level');
    if (level !== undefined && (!Number.isSafeInteger(level) || level < 1 || level > 32))
      throw new Error('invalid directory level');
    const readingVariables: RemoteReadingVariable[] = Object.keys(entryVariables)
      .map((name): RemoteReadingVariable => ({ name, value: entryVariables[name] as string }));
    readingEntries.push({ index, title, url, variables: readingVariables,
      ...decodeReaderDirectoryDisplayMetadata(entry), ...(level === undefined ? {} : { level }),
      ...(typeof entry['navigable'] === 'boolean' ? { navigable: entry['navigable'] as boolean } : {}),
      ...(typeof entry['proofState'] === 'string' ? { proofState: entry['proofState'] as string } : {}),
      ...(typeof entry['resumeOnly'] === 'boolean' ? { resumeOnly: entry['resumeOnly'] as boolean } : {}) });
  }
  const continuationVariables: RemoteReadingVariable[] = [];
  for (const name of Object.keys(variables)) {
    continuationVariables.push({ name, value: variables[name] as string });
  }
  const catalogAt = optionalNumber(result.data, 'catalogAt');
  if (catalogAt !== undefined && (!Number.isSafeInteger(catalogAt) || catalogAt < 0)) {
    throw new Error('book.toc returned invalid catalogAt');
  }
  const readingSession: RemoteReadingSession = {
    acquisitionMode: 'online', identity: { sourceId, bookId }, detailUrl: bookId, tocUrl,
    sourceVersion: optionalString(result.data, 'sourceVersion') ?? optionalString(detail.data, 'sourceVersion'),
    catalogAt, catalogVersion: optionalString(result.data, 'catalogVersion'),
    contextVersion: optionalString(result.data, 'contextVersion'),
    book: { title: bookName, author, coverUrl, lastChapter: latestChapterTitle, intro, kind },
    continuationVariables, hostRequirements: ['httpExecute'],
    entries: readingEntries,
  };
  const target: SourceSwitchTargetToc = {
    readingSession,
    sourceId,
    bookId,
    bookName,
    author,
    intro,
    kind,
    tocUrl,
    variables,
    entries,
  };
  if (coverUrl !== undefined) {
    target.coverUrl = coverUrl;
  }
  if (latestChapterTitle !== undefined) {
    target.latestChapterTitle = latestChapterTitle;
  }
  return target;
}

function matchProbeChapter(
  entries: SourceSwitchTargetTocEntry[],
  query: SourceSwitchProbeQuery,
): SourceSwitchTargetTocEntry {
  for (const entry of entries) {
    if (entry.title === query.currentChapterTitle) {
      return entry;
    }
  }
  const normalizedTitle = normalizeChapterTitle(query.currentChapterTitle);
  for (const entry of entries) {
    if (normalizeChapterTitle(entry.title) === normalizedTitle) {
      return entry;
    }
  }
  for (const entry of entries) {
    if (entry.index === query.currentChapterIndex) {
      return entry;
    }
  }
  return entries[0];
}

/**
 * Atomically re-points an existing shelf book to the target source. This is
 * a storage-only command; its structured rollback journal remains inside
 * Core and Harmony receives only an opaque transaction id.
 */
export async function commitSwitch(
  runtimeOwner: ReaderRuntimeOwner,
  params: SourceSwitchCommitParams,
  isCurrent: (() => boolean) | undefined = undefined,
  evidence: ReaderWriteEvidence | undefined = undefined,
): Promise<SourceSwitchCommitOutcome> {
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
    const result = await runtimeOwner.request(
      'source.switch.commit',
      params as unknown as JsonObject,
      evidence === undefined ? requestOptions(isCurrent) : durableRequestOptions(runtimeOwner, isCurrent, evidence),
    );
    const rawBook = result.data['book'];
    transactionId = requireString(result.data, 'transactionId', 'source.switch.commit');
    if (params.operationId !== undefined && transactionId !== params.operationId) throw new Error('source switch returned another caller identity');
    if (result.data['phase'] !== 'pending') {
      throw new Error('source.switch.commit returned an invalid phase');
    }
    if (typeof rawBook !== 'object' || rawBook === null || Array.isArray(rawBook)) {
      throw new Error('source.switch.commit returned an invalid book');
    }
    const matchedChapter = decodeMatchedChapter(result.data['matchedChapter']);
    const book = decodeShelfBook(rawBook);
    if (book.sourceId !== params.target.sourceId || book.bookId !== params.target.bookId ||
      !params.newToc.some((entry): boolean => entry.chapterId === matchedChapter.chapterId &&
        entry.chapterTitle === matchedChapter.chapterTitle && entry.chapterUrl === matchedChapter.chapterUrl &&
        entry.order === matchedChapter.order)) {
      throw new Error('source.switch.commit returned another book or an unadmitted chapter');
    }
    const outcome: SourceSwitchCommitOutcome = {
      status: 'success',
      book,
      matchedChapter,
      transactionId,
    };
    evidence?.confirmed();
    return outcome;
  } catch (error) {
    if (isReaderCoreTransactionPendingError(error)) evidence?.rejectedBeforeExecution();
    const message = errorMessageOf(error);
    return transactionId === undefined
      ? { status: 'failed', error: message }
      : { status: 'failed', error: message, transactionId };
  }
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
  if (result.data['transactionId'] !== transactionId || result.data['phase'] !== 'rolledBack' ||
    typeof result.data['changed'] !== 'boolean') {
    throw new Error('source.switch.rollback returned an invalid transaction result');
  }
  const rawBook = result.data['restoredBook'];
  if (typeof rawBook !== 'object' || rawBook === null || Array.isArray(rawBook)) {
    throw new Error('source.switch.rollback returned an invalid restored book');
  }
  const outcome: SourceSwitchRollbackResult = {
    transactionId,
    changed: result.data['changed'] as boolean,
    restoredBook: decodeShelfBook(rawBook),
  };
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

/** Pure exact caller-lineage query. expected is the originally fixed full
 * payload; Core owns its SHA-256 comparison and all durable phase proof. */
export async function queryTransaction(runtimeOwner: ReaderRuntimeOwner, operationId: string, expected?: SourceSwitchCommitParams,
  isCurrent?: () => boolean): Promise<SourceSwitchOperationQuery> {
  assertNonBlankString(operationId, 'operationId');
  const params: JsonObject = { operationId };
  if (expected !== undefined) params['expected'] = expected as unknown as JsonObject;
  const result = await runtimeOwner.request('source.switch.transaction.query', params, requestOptions(isCurrent));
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

export async function discoverFromSource(
  runtimeOwner: ReaderRuntimeOwner,
  normalizedMatchText: Map<string, string>,
  keyword: string,
  source: SourceSwitchRegistryEntry,
  isCurrent: (() => boolean) | undefined,
  expectedBook: SourceSwitchProbeQuery | undefined,
  progress: BookSearchPageProgress = new BookSearchPageProgress(),
): Promise<SourceSwitchCandidate[]> {
  if (isCurrent?.() === false) return [];
  const startedAt = Date.now();
  // Keep capability gate: Core BookSearchParams currently sets deny_unknown_fields
  // and does not advertise or accept pageReceipt / expectedSourceVersion yet.
  const negotiated = runtimeOwner.supportsCoreCapability?.('book.search.page-receipt.v1') === true;
  const params: JsonObject = { sourceId: source.sourceId, keyword, page: progress.page };
  if (negotiated) { params['pageReceipt'] = true; if (source.sourceVersion !== undefined) params['expectedSourceVersion'] = source.sourceVersion; }
  const result = await runtimeOwner.request(
    'book.search', params,
    requestOptions(isCurrent),
  );
  if (isCurrent?.() === false) return [];
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const measuredAt = Date.now();
  const decoded = await decodeDiscoveryCandidates(result.data, source, isCurrent);
  const receipt = negotiated ? readBookSearchPageReceipt(result.data['pageReceipt'], source.sourceId, source.sourceVersion, keyword, progress.page) : undefined;
  progress.accept(receipt, decoded.map((candidate: SourceSwitchCandidate): string => candidate.bookUrl));
  const candidates = decoded.filter((candidate): boolean =>
    expectedBook !== undefined ? matchesCandidateBook(candidate, expectedBook, normalizedMatchText) :
      normalizeBookName(candidate.bookName, normalizedMatchText) === normalizeBookName(keyword, normalizedMatchText))
    .map((candidate: SourceSwitchCandidate): SourceSwitchCandidate =>
      ({ ...candidate, latencyMs, latencyKind: 'search', latencyMeasuredAt: measuredAt }));
  if (candidates.length > 0) progress.state = 'satisfied';
  for (const candidate of candidates) {
    await persistSearchTiming(runtimeOwner, candidate, candidate.sourceVersion, latencyMs, measuredAt, isCurrent);
  }
  if (isCurrent?.() !== false) runtimeOwner.observeSourceSearchPage?.('switch', params['page'] as number, decoded.length, candidates.length);
  return candidates;
}

/** Aggregate only numeric HTTP evidence; arbitrary source error text and
 * response bodies must not enter the discovery empty/error presentation. */
export function discoveryHttpStatus(error: unknown): number | undefined {
  if (error === null || typeof error !== 'object' || Array.isArray(error)) return undefined;
  const raw = error as JsonObject;
  const event = raw['event'] as JsonObject | undefined;
  const failure = (event?.['error'] ?? raw['error'] ?? raw) as JsonObject;
  const details = failure?.['details'] as JsonObject | undefined;
  if (details?.['category'] !== 'SOURCE_HTTP_FAILED') return undefined;
  const host = details['host'] as JsonObject | undefined;
  const diagnostics = host?.['diagnostics'] as JsonObject | undefined;
  const evidence = (details['cause'] ?? diagnostics?.['details'] ?? details) as JsonObject;
  const status = evidence?.['httpStatus'];
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599
    ? status : undefined;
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
  isCurrent: (() => boolean) | undefined,
): Promise<SourceSwitchCandidate[]> {
  if (data['sourceId'] !== source.sourceId) throw new Error('book.search returned a mismatched sourceId');
  const returnedVersion = data['sourceVersion'];
  if (returnedVersion !== undefined && (typeof returnedVersion !== 'string' || returnedVersion.length === 0 ||
    (source.sourceVersion !== undefined && returnedVersion !== source.sourceVersion))) {
    throw new Error('book.search returned a mismatched sourceVersion');
  }
  if ((source.category === 'comic' && data['contentKind'] !== 'manga') ||
    (source.category === 'novel' && data['contentKind'] !== undefined && data['contentKind'] !== 'text')) {
    throw new Error('book.search returned a mismatched contentKind');
  }
  const rawCandidates = data['books'];
  if (!Array.isArray(rawCandidates)) {
    throw new Error('book.search returned invalid books');
  }
  const searchSource: SearchSource = { sourceId: source.sourceId, name: source.sourceName,
    enabled: true, category: source.category, baseUrl: source.baseUrl, sourceVersion: source.sourceVersion };
  const version = typeof returnedVersion === 'string' ? returnedVersion : source.sourceVersion ?? '';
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
        bookSourceUrl: source.baseUrl ?? source.sourceId, sourceRuleVersion: version });
      candidates.push({
        sourceId: book.sourceId,
        sourceName: source.sourceName,
        category: source.category,
        sourceOrder: source.sourceOrder,
        sourceVersion: version.length > 0 ? version : undefined,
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

