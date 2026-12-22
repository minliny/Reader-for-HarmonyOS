import {
  admitChapterPay,
  authorizeChapterPay,
  needsChapterPayConfirmation,
  type ChapterPayDecision,
} from '../../../common/reading/ChapterPayActionPolicy';
import type { image } from '@kit.ImageKit';
import { loadLocalReadingToc, requestLocalBook } from '../../../common/reading/LocalReadingToc';
import type { JsonObject, ReaderCoreResultEvent, RequestOptions } from '@reader/core-harmony';
import { BookRequestNotDispatchedError, type BookRequestPriority } from '../../../common/BookRequestTypes';
import { readBookAuthorIdentity } from '../../../app/library/BookAuthorMetadata';
import { isSameLegadoBookRequestIdentity, isStaticLegadoBookUrl } from './LegadoBookRequestIdentity';
import { diagnosticCodeOf, errorMessageOf } from '../../../common/ErrorMessage';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingChapterContentMetric,
  type LocalReadingContentMetrics,
  type LocalReadingDownloadState,
  type LocalReadingLayout,
  type LocalReadingProgress,
  type LocalReadingProgressState,
  type LocalReadingToc,
  type LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import { decodeReaderDirectoryDisplayMetadata, type ReaderDirectoryDisplayMetadata } from '../../../common/reading/ReaderDirectoryDisplayMetadata';
import { encodeReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type {
  RemoteReadingBookDetail,
  RemoteReadingBookSeed,
  RemoteReadingOpenOptions,
  RemoteReadingSession,
  RemoteReadingTocEntry,
} from '../../../common/reading/ReadingFlowTypes';
import {
  assertRemoteReadingHostRequirements,
  assertRemoteReadingNonBlankString,
  classifyRemoteReadingCommandFailure,
  createRemoteReadingIdentity,
  decodeRemoteReadingVariables,
  encodeRemoteReadingVariables,
  mergeRemoteReadingVariables,
  readCacheBookStatus,
  READING_CATALOG_SOURCE_SWITCH_PENDING,
  remoteReadingHttpSummary,
  RemoteReadingGatewayError,
  type CacheBookStatus,
  type CacheChapterStatus,
  type RemoteReadingCommand,
  type RemoteReadingHostCapabilityId,
  type RemoteReadingIdentity,
  type RemoteReadingTocDiagnostic,
  type RemoteReadingVariable,
} from '../../../common/reading/RemoteReadingContract';
import { ChapterPayDeclinedError, RemoteChapterCacheRefreshError } from '../../../common/reading/RemoteReadingErrors';
import {
  appendExpectedPositionVersions,
  appendReadingSelectionContext,
  captureRemotePositionContext,
  decodeRemotePositionMigration,
  decodeRemotePositionScope,
  encodeRemotePositionContext,
  type RemoteReadingPositionContext,
  type RemoteReadingPositionScope,
} from '../../../common/reading/RemoteReadingPositionMigration';
import { hasKnownReadingImageGeometry, readingChapterMatchesDirectoryProof, readingSessionDocuments, type ReadingSessionChapter, type ReadingSessionImage } from './ReadingChapterWindow';
import { failedReaderReadingImage } from './ReaderReadingImageResources';
import { extendReadingParagraphWindow, materializeReadingDocument, type ReadingParagraphWindowDirection } from './ReadingDocumentWindow';
import { qualifyOrExtendReadingEntryWindow, readReadingCatalog, readReadingEntrySnapshot, readingEntryToc, type ReadingEntrySnapshot } from './ReadingEntrySnapshot';
import { readingImageResourcesOf } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import type { ReadingParagraphBoundaryMode } from './ReadingParagraphProjection';
import { ReadingPositionGateway } from './ReadingPositionGateway';
import {
  assertIdentity,
  assertNonBlankString,
  assertNonNegativeInteger,
  optionalArray,
  optionalString,
  requireChapterIndex,
  requireNonBlankString,
  requireNonNegativeInteger,
  requireObject,
  requireString,
  type ReadingRpcErrorFactory,
  type ReadingRpcErrorKind,
} from '../../../common/reading/ReadingRpcCodec';
import type {
  ReadingContentSearchCacheScope,
  ReadingContentSearchPage,
  ReadingContentSearchResult,
  ReadingSessionCommittedProgress,
  ReadingSessionOpenIntent,
  ReadingSessionSource,
} from './ReadingSessionContracts';
import { readingSessionProgressOwner, ReadingSessionProgressOwner, type ReadingSessionProgressAccess, type ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';
import { prepareReadingChapterLayoutMap } from './ReadingSurfaceLayoutMap';
import { classifyChapterBody, RemoteReadingSourceError } from '../../../common/reading/RemoteContentAdmission';
import { preparedRemoteChapterMatches, preparedRemoteChapterPositionMatches, remoteReadingDirectoryRow, sameRemoteSessionEvidence } from './RemoteReadingEvidence';

export type {
  ReadingContentSearchCacheScope,
  ReadingContentSearchPage,
  ReadingContentSearchResult,
  ReadingSessionCommittedProgress,
  ReadingSessionSource,
} from './ReadingSessionContracts';

type ReadingRequestGuard = () => boolean;
interface ReadingSourceSwitchReceipt { transactionId: string | undefined; }

/** Reads used to resolve the initial chapter. The session retains all Core request ownership. */
export interface ReadingInitialEntryGateway {
  captureEntryContentValidity?(): () => boolean;
  loadEntrySnapshot?(chapterIndex: number | undefined, isCurrent: () => boolean,
    positionContext?: RemoteReadingPositionContext, windowMode?: ReadingParagraphBoundaryMode): Promise<ReadingEntrySnapshot | undefined>;
  loadProgress(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingProgressState>;
  hasPendingSourceSwitch(): boolean;
  pendingPresentedProgress?(): LocalReadingProgressState | undefined;
  awaitPresentedProgressPersistence?(): Promise<ReadingSessionCommittedProgress | undefined>;
}

function remoteRpcError(command?: RemoteReadingCommand): ReadingRpcErrorFactory {
  return (kind: ReadingRpcErrorKind, message: string): Error =>
    new RemoteReadingGatewayError(kind, message, command);
}

function guardOptions(isCurrent?: ReadingRequestGuard): RequestOptions {
  return isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() };
}

async function remoteRequest(
  runtimeOwner: ReadingGatewayRuntime,
  command: RemoteReadingCommand,
  params: JsonObject,
  isCurrent?: () => boolean,
): Promise<ReaderCoreResultEvent> {
  try {
    if (isCurrent?.() === false) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消', command);
    return await runtimeOwner.request(command, params, guardOptions(isCurrent));
  } catch (error) {
    throw classifyRemoteReadingCommandFailure(command, error);
  }
}

function readCachedCatalog(runtime: ReadingGatewayRuntime, identity: RemoteReadingIdentity,
  isCurrent?: ReadingRequestGuard): Promise<CacheBookStatus> {
  return readCacheBookStatus((method, params) => remoteRequest(runtime, method, params, isCurrent), identity, false);
}

function assertTextContentKind(value: unknown, command: RemoteReadingCommand, allowMangaCatalog: boolean = false): void {
  if (value === undefined || value === null || value === 'text') return;
  if (value === 'manga' && allowMangaCatalog) return;
  if (value === 'manga' || value === 'audio') {
    throw new RemoteReadingGatewayError('nonTextChapter', '当前版本未接入此类阅读器，书籍和已下载内容仍保留。', command);
  }
  throw new RemoteReadingGatewayError('invalidResponse', 'Core returned an invalid contentKind', command);
}

function decodeDirectoryMetadata(raw: JsonObject, command: RemoteReadingCommand): ReaderDirectoryDisplayMetadata {
  try { return decodeReaderDirectoryDisplayMetadata(raw); }
  catch (error) {
    throw new RemoteReadingGatewayError('invalidResponse',
      error instanceof Error ? error.message : 'directory metadata is invalid', command, undefined, undefined, error);
  }
}

function decodeCatalogSnapshot(data: JsonObject, command: RemoteReadingCommand): {
  catalogAt?: number; catalogVersion?: string; contextVersion?: string;
} {
  const fail = remoteRpcError(command);
  const at = data['catalogAt'];
  if (at !== undefined && (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0)) {
    throw new RemoteReadingGatewayError('invalidResponse', `${command} returned invalid catalogAt`, command);
  }
  return {
    catalogAt: typeof at === 'number' ? at : undefined,
    catalogVersion: optionalString(data, 'catalogVersion', command, fail),
    contextVersion: optionalString(data, 'contextVersion', command, fail),
  };
}

function copyOptionalRemoteString(target: JsonObject, key: string, value: string | undefined): void {
  if (value === undefined) return;
  if (typeof value !== 'string') {
    throw new RemoteReadingGatewayError('invalidInput', `${key} must be a string when provided`);
  }
  target[key] = value;
}

function bookSeedParams(seed: RemoteReadingBookSeed, variables: RemoteReadingVariable[]): JsonObject {
  const book: JsonObject = {
    bookId: seed.bookId,
    title: seed.title,
    author: seed.author,
  };
  copyOptionalRemoteString(book, 'coverUrl', seed.coverUrl);
  copyOptionalRemoteString(book, 'intro', seed.intro);
  copyOptionalRemoteString(book, 'kind', seed.kind);
  copyOptionalRemoteString(book, 'lastChapter', seed.lastChapter);
  if (variables.length > 0) {
    book['variables'] = encodeRemoteReadingVariables(variables);
  }
  return book;
}

function decodeRemoteBookDetail(value: JsonObject): RemoteReadingBookDetail {
  const fail = remoteRpcError('book.detail');
  const detail: RemoteReadingBookDetail = {
    title: requireNonBlankString(value, 'title', 'book.detail book', fail),
    author: requireString(value, 'author', 'book.detail book', fail),
  };
  const coverUrl = optionalString(value, 'coverUrl', 'book.detail book', fail);
  const intro = optionalString(value, 'intro', 'book.detail book', fail);
  const kind = optionalString(value, 'kind', 'book.detail book', fail);
  const lastChapter = optionalString(value, 'lastChapter', 'book.detail book', fail);
  if (coverUrl !== undefined) detail.coverUrl = coverUrl;
  if (intro !== undefined) detail.intro = intro;
  if (kind !== undefined) detail.kind = kind;
  if (lastChapter !== undefined) detail.lastChapter = lastChapter;
  return detail;
}

function decodeRemoteToc(value: unknown): RemoteReadingTocEntry[] {
  const fail = remoteRpcError('book.toc');
  if (!Array.isArray(value)) {
    throw new RemoteReadingGatewayError('invalidResponse', 'book.toc returned invalid toc', 'book.toc');
  }
  const entries: RemoteReadingTocEntry[] = [];
  for (let position = 0; position < value.length; position += 1) {
    const raw = requireObject(value[position], 'book.toc entry', fail);
    const index = requireChapterIndex(raw, 'index', 'book.toc entry', fail);
    if (index !== position) {
      throw new RemoteReadingGatewayError('invalidResponse', 'book.toc returned a non-contiguous chapter index', 'book.toc');
    }
    const level = raw['level'] === null || raw['level'] === undefined ? undefined :
      requireChapterIndex(raw, 'level', 'book.toc entry', fail);
    if (level !== undefined && (level < 1 || level > 32)) throw new Error('invalid directory level');
    entries.push({
      ...(level === undefined ? {} : { level }),
      index,
      title: requireString(raw, 'title', 'book.toc entry', fail),
      ...decodeDirectoryMetadata(raw, 'book.toc'),
      url: requireString(raw, 'url', 'book.toc entry', fail),
      variables: decodeRemoteReadingVariables(raw['variables'], 'book.toc entry', true),
    });
  }
  return entries;
}

function validateRemoteSeed(seed: RemoteReadingBookSeed, command: RemoteReadingCommand,
  allowMangaCatalog: boolean): RemoteReadingIdentity {
  assertTextContentKind(seed.contentKind, command, allowMangaCatalog);
  const identity = createRemoteReadingIdentity(seed.sourceId, seed.bookId);
  assertRemoteReadingNonBlankString(seed.detailUrl, 'detailUrl');
  assertRemoteReadingNonBlankString(seed.title, 'title');
  if (typeof seed.author !== 'string') throw new RemoteReadingGatewayError('invalidInput', 'author must be a string');
  return identity;
}

async function readCachedSession(
  runtimeOwner: ReadingGatewayRuntime,
  seed: RemoteReadingBookSeed,
  isCurrent?: () => boolean,
  requireDirectoryProof: boolean = false,
  allowMangaCatalog: boolean = false,
): Promise<RemoteReadingSession> {
  const fail = remoteRpcError('cache.book.status');
  const identity = validateRemoteSeed(seed, 'cache.book.status', requireDirectoryProof || allowMangaCatalog);
  const { raw: data, chapters } = await readCachedCatalog(runtimeOwner, identity, isCurrent);
  if (requireDirectoryProof && ['sourceVersion', 'catalogVersion', 'contextVersion'].some((field: string): boolean =>
    typeof data[field] !== 'string' || (data[field] as string).trim().length === 0)) {
    throw new RemoteReadingGatewayError('sourceVersionChanged', '目录展示缺少当前来源证明', 'cache.book.status');
  }
  if (data['tocAvailable'] !== true || chapters.length === 0) {
    throw new RemoteReadingGatewayError('cachedSessionUnavailable', 'REMOTE_TOC_NOT_DOWNLOADED', 'cache.book.status');
  }
  const entries: RemoteReadingTocEntry[] = [];
  let invalidVariables = false;
  const cachedVariables = (value: unknown): RemoteReadingVariable[] => {
    try { return decodeRemoteReadingVariables(value, 'cache.book.status', true); }
    catch (_parseErr) {
      // Corrupt cached variables mark the session for background refresh.
      invalidVariables = true;
      return [];
    }
  };
  const continuationVariables = cachedVariables(data['continuationVariables']);
  const cachedSourceVersion = optionalString(data, 'sourceVersion', 'cache.book.status', fail);
  const sourceVersion = cachedSourceVersion ?? seed.sourceVersion;
  const snapshot = decodeCatalogSnapshot(data, 'cache.book.status');
  for (let position = 0; position < chapters.length; position += 1) {
    const chapter = chapters[position];
    if (requireDirectoryProof && chapter.proofState !== 'verified') {
      throw new RemoteReadingGatewayError('sourceVersionChanged', '目录展示来源尚未验证', 'cache.book.status');
    }
    const index = chapter.index;
    if (index !== position) {
      throw new RemoteReadingGatewayError('invalidResponse', 'cache.book.status returned a non-contiguous cached TOC', 'cache.book.status');
    }
    const level = chapter.raw['level'] == null ? undefined : requireChapterIndex(chapter.raw, 'level', 'book.toc entry', fail);
    if (level !== undefined && (level < 1 || level > 32)) throw new Error('invalid directory level');
    const displayFactsCurrent = !allowMangaCatalog || (chapter.proofState === 'verified' &&
      cachedSourceVersion !== undefined && cachedSourceVersion.trim().length > 0 &&
      snapshot.catalogVersion !== undefined && snapshot.catalogVersion.trim().length > 0 &&
      snapshot.contextVersion !== undefined && snapshot.contextVersion.trim().length > 0 &&
      (seed.sourceVersion === undefined || seed.sourceVersion === cachedSourceVersion));
    entries.push({
      ...(level === undefined || !displayFactsCurrent ? {} : { level }),
      index,
      title: requireString(chapter.raw, 'title', 'cache.book.status chapter', fail),
      ...(displayFactsCurrent ? decodeDirectoryMetadata(chapter.raw, 'cache.book.status') : {}),
      url: requireString(chapter.raw, 'url', 'cache.book.status chapter', fail),
      navigable: chapter.navigable,
      proofState: chapter.proofState,
      resumeOnly: chapter.resumeOnly,
      variables: cachedVariables(chapter.variables),
    });
  }
  if (!entries.some((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)) {
    throw new RemoteReadingGatewayError('cachedSessionUnavailable', 'REMOTE_TOC_NOT_DOWNLOADED', 'cache.book.status');
  }
  if (requireDirectoryProof && invalidVariables) {
    throw new RemoteReadingGatewayError('invalidResponse', '目录展示包含无效章节变量', 'cache.book.status');
  }
  return {
    acquisitionMode: 'offline',
    sourceVersion,
    ...snapshot,
    identity,
    detailUrl: seed.detailUrl,
    tocUrl: '',
    book: {
      title: seed.title,
      author: seed.author,
      authorIdentity: readBookAuthorIdentity(seed.authorIdentity, seed.author, sourceVersion),
      coverUrl: seed.coverUrl,
      customCoverUrl: seed.customCoverUrl,
      customCoverSourceId: seed.customCoverSourceId,
      effectiveCoverUrl: seed.effectiveCoverUrl,
      effectiveCoverSourceId: seed.effectiveCoverSourceId,
      intro: seed.intro,
      kind: seed.kind,
      lastChapter: seed.lastChapter,
    },
    continuationVariables: snapshot.contextVersion !== undefined || cachedSourceVersion !== seed.sourceVersion ?
      continuationVariables : mergeRemoteReadingVariables(seed.searchVariables ?? [], continuationVariables),
    continuationSourceVersion: cachedSourceVersion ?? null,
    entries,
    hostRequirements: [],
    requiresContextRefresh: invalidVariables || (!requireDirectoryProof && sourceVersion !== seed.sourceVersion),
  };
}

function observeCatalogRefresh(source: Extract<ReadingSessionSource, { kind: 'remote' }>,
  identity: RemoteReadingIdentity, refresh?: Promise<RemoteReadingSession>, isCurrent?: ReadingRequestGuard): void {
  const original = source.session;
  void refresh?.then((session: RemoteReadingSession): void => {
    if (isCurrent?.() === false || source.session !== original || source.session === session ||
      session.identity.sourceId !== identity.sourceId || session.identity.bookId !== identity.bookId) return;
    source.session = session;
    source.onSessionReady?.(session);
  }, (): void => {
    // Optional background catalog refresh failure never fails the active session.
  });
}

export function remoteReadingRefreshSeed(session: RemoteReadingSession, currentVersion: string | undefined): RemoteReadingBookSeed {
  const detailCurrent = currentVersion !== undefined && session.sourceVersion === currentVersion;
  const variableVersion = session.continuationSourceVersion === undefined ? session.sourceVersion : session.continuationSourceVersion;
  return {
    ...session.book,
    ...session.identity,
    detailUrl: detailCurrent ? session.detailUrl : session.identity.bookId,
    detailUrlSourceVersion: detailCurrent ? session.sourceVersion : undefined,
    sourceVersion: currentVersion,
    searchVariables: currentVersion !== undefined && variableVersion === currentVersion ? session.continuationVariables : [],
  };
}

/** Core only relaxes stale position/processing context or a missing old
 * chapter under an explicit force_refresh request. */
function remoteChapterRefreshRequired(error: unknown): boolean {
  if (error instanceof RemoteReadingGatewayError &&
    (error.code === 'positionContextStale' || error.category === 'POSITION_CONTEXT_STALE')) return true;
  const message = errorMessageOf(error).toLowerCase();
  return message.includes('position_context_stale') || message.includes('processing_context_stale') ||
    message.includes('old_chapter_missing');
}

export class ReadingSessionGateway implements ReadingInitialEntryGateway {
  /** Mount first; acquisition and transaction admission belong to this flow.
   * Every awaited result checks the same selection/lifecycle intent before it
   * can publish a remote session or install a gateway in the visible reader.
   */
  static async open(intent: ReadingSessionOpenIntent, runtime: ReadingGatewayRuntime): Promise<ReadingSessionGateway | undefined> {
    if (!intent.isCurrent()) return undefined;
    let source: ReadingSessionSource;
    let backgroundGate: { settled: boolean } | undefined;
    let backgroundRefresh: Promise<RemoteReadingSession> | undefined;
    if (intent.sourceId === 'local') {
      if (intent.remoteSession !== undefined) throw new Error('local reading session must not carry remote acquisition state');
      source = { kind: 'local' };
    } else {
      let session = intent.remoteSession;
      if (session === undefined) {
        const seed = intent.remoteBookSeed;
        if (seed === undefined || seed.sourceId !== intent.sourceId || seed.bookId !== intent.bookId) {
          throw new Error('READING_SESSION_IDENTITY_UNAVAILABLE');
        }
        if (runtime.supportsCoreCapability?.('reading.entry.snapshot.v1') !== true) {
          const acquisition = runtime.bookAcquisitions?.();
          if (acquisition === undefined) throw new Error('READING_SESSION_ACQUISITION_UNAVAILABLE');
          const gate = { settled: false };
          backgroundGate = gate;
          const admission = await acquisition.acquireBookWithBackgroundRefresh(seed, {
            isCurrent: intent.isCurrent,
          }, 'foreground', (): boolean => gate.settled);
          if (!intent.isCurrent()) return undefined;
          session = admission.session;
          backgroundRefresh = admission.backgroundRefresh;
        }
      }
      if (session !== undefined && (session.identity.sourceId !== intent.sourceId || session.identity.bookId !== intent.bookId)) {
        throw new Error('READING_SESSION_IDENTITY_MISMATCH');
      }
      source = { kind: 'remote', session, seed: intent.remoteBookSeed, onSessionReady: intent.onRemoteSessionReady };
      if (session !== undefined) intent.onRemoteSessionReady(session);
      observeCatalogRefresh(source, intent, backgroundRefresh, (): boolean => intent.isCurrent());
      if (!intent.isCurrent()) return undefined;
    }
    const deferTransaction = source.kind === 'remote' && intent.hasPreparedEntry !== true &&
      intent.sourceSwitchTransactionId === undefined &&
      runtime.supportsCoreCapability?.('reading.entry.snapshot.v1') === true;
    const transactionId = intent.sourceSwitchTransactionId ?? (source.kind === 'local' || deferTransaction ? undefined :
      await intent.resolveSourceSwitchTransactionId(intent.sourceId, intent.bookId));
    if (!intent.isCurrent()) return undefined;
    const gateway = new ReadingSessionGateway(intent.sourceId, intent.bookId, source, runtime, transactionId);
    if (backgroundGate !== undefined) {
      const gate = backgroundGate;
      gateway.onInitialChapterSettled = (): void => { gate.settled = true; };
    }
    if (deferTransaction) {
      gateway.pendingSourceSwitchResolver = async (): Promise<string | undefined> => {
        if (!intent.isCurrent()) throw new Error('reading source-switch admission cancelled');
        const resolved = await intent.resolveSourceSwitchTransactionId(intent.sourceId, intent.bookId);
        if (!intent.isCurrent()) throw new Error('reading source-switch admission cancelled');
        return resolved;
      };
    }
    return gateway;
  }

  static async loadLocalToc(
    runtimeOwner: ReadingGatewayRuntime,
    bookId: string,
    isCurrent?: ReadingRequestGuard,
  ): Promise<LocalReadingToc> {
    return loadLocalReadingToc(runtimeOwner, bookId, isCurrent);
  }

  static async loadLocalDownloadProjection(
    runtimeOwner: ReadingGatewayRuntime,
    bookId: string,
    entries: LocalReadingTocEntry[],
    isCurrent?: ReadingRequestGuard,
  ): Promise<LocalReadingTocEntry[]> {
    assertNonBlankString(bookId, 'bookId');
    const chapters = await ReadingSessionGateway.loadDownloadStatuses(
      (method, params) => runtimeOwner.request(method, params, guardOptions(isCurrent)), { sourceId: LOCAL_SOURCE_ID, bookId }, false);
    const stateByChapter = new Map(chapters.map(chapter => [chapter.index, chapter.state] as const));
    return entries.map((entry): LocalReadingTocEntry =>
      ({ ...entry, downloadState: stateByChapter.get(entry.index) ?? 'unknown' }));
  }

  static async loadDownloadStatuses(
    request: (method: 'cache.book.status', params: JsonObject) => Promise<ReaderCoreResultEvent>,
    identity: RemoteReadingIdentity,
    validateCachedBytesIfPresent: boolean,
  ): Promise<CacheChapterStatus[]> {
    const { chapters } = await readCacheBookStatus(request, identity);
    for (const chapter of chapters) {
      if (chapter.state === undefined ||
        (validateCachedBytesIfPresent && chapter.raw['cachedBytes'] != null && chapter.cachedBytes === undefined)) {
        throw new Error(validateCachedBytesIfPresent ? 'cache.book.status returned invalid chapter state or cachedBytes' :
          'cache.book.status returned invalid chapter state');
      }
    }
    return chapters;
  }

  private static async loadLocalContentMetrics(
    runtimeOwner: ReadingGatewayRuntime,
    bookId: string,
    isCurrent?: ReadingRequestGuard,
  ): Promise<LocalReadingContentMetrics> {
    assertNonBlankString(bookId, 'bookId');
    const data = await requestLocalBook(runtimeOwner, 'local_book.content.metrics', bookId, {}, isCurrent);
    const totalScalarLength = requireNonNegativeInteger(data, 'totalScalarLength', 'local_book.content.metrics');
    const rawChapters = data['chapters'];
    if (!Array.isArray(rawChapters)) {
      throw new Error('local_book.content.metrics returned invalid chapters');
    }
    const chapters: LocalReadingChapterContentMetric[] = [];
    const seenIndices = new Set<number>();
    let expectedStart = 0;
    for (const rawChapter of rawChapters) {
      const chapter = requireObject(rawChapter, 'local_book.content.metrics chapter');
      const chapterIndex = requireNonNegativeInteger(chapter, 'chapterIndex', 'local_book.content.metrics chapter');
      if (seenIndices.has(chapterIndex)) {
        throw new Error('local_book.content.metrics returned duplicate chapterIndex');
      }
      seenIndices.add(chapterIndex);
      const scalarLength = requireNonNegativeInteger(chapter, 'scalarLength', 'local_book.content.metrics chapter');
      const cumulativeStart = requireNonNegativeInteger(chapter, 'cumulativeStart', 'local_book.content.metrics chapter');
      const cumulativeEnd = requireNonNegativeInteger(chapter, 'cumulativeEnd', 'local_book.content.metrics chapter');
      if (cumulativeStart !== expectedStart || !Number.isSafeInteger(cumulativeStart + scalarLength) ||
        cumulativeEnd !== cumulativeStart + scalarLength) {
        throw new Error('local_book.content.metrics returned a non-contiguous scalar index');
      }
      chapters.push({ chapterIndex, scalarLength, cumulativeStart, cumulativeEnd });
      expectedStart = cumulativeEnd;
    }
    if (expectedStart !== totalScalarLength) {
      throw new Error('local_book.content.metrics returned a mismatched totalScalarLength');
    }
    return { bookId, totalScalarLength, chapters };
  }

  static acquireRemoteSession(runtime: ReadingGatewayRuntime, seed: RemoteReadingBookSeed,
    options: RemoteReadingOpenOptions = {}): Promise<RemoteReadingSession> {
    const coordinator = runtime.bookAcquisitions?.();
    return coordinator === undefined ? ReadingSessionGateway.openRemoteSession(runtime, seed, options) :
      coordinator.acquireBook(seed, options);
  }

  /** Direct detail -> TOC Core acquisition without delegating back to BookAcquisitionCoordinator. */
  static async openRemoteSession(
    runtimeOwner: ReadingGatewayRuntime,
    seed: RemoteReadingBookSeed,
    options: RemoteReadingOpenOptions = {},
  ): Promise<RemoteReadingSession> {
    const identity = validateRemoteSeed(seed, 'book.detail', options.allowMangaCatalog === true);
    if (options.authorizedDetailUrl !== undefined &&
      !isSameLegadoBookRequestIdentity(seed.detailUrl, options.authorizedDetailUrl)) {
      throw new RemoteReadingGatewayError('identityMismatch', 'book.detail target conflicts with authorized book identity', 'book.detail');
    }
    const hostRequirements = options.hostRequirements === undefined ?
      ['httpExecute'] as RemoteReadingHostCapabilityId[] : options.hostRequirements.slice();
    assertRemoteReadingHostRequirements(hostRequirements);

    const searchVariables = mergeRemoteReadingVariables([], seed.searchVariables ?? []);
    const baseBook = bookSeedParams(seed, searchVariables);
    const detailFail = remoteRpcError('book.detail');
    const detailResult = await remoteRequest(runtimeOwner, 'book.detail', {
      sourceId: identity.sourceId,
      book: baseBook,
      bookUrl: seed.detailUrl,
    }, options.isCurrent);
    if (detailResult.data['sourceId'] !== identity.sourceId) {
      throw new RemoteReadingGatewayError('identityMismatch', 'book.detail returned a mismatched sourceId', 'book.detail');
    }
    const rawBook = requireObject(detailResult.data['book'], 'book.detail book', detailFail);
    const declaredKind = detailResult.data['contentKind'];
    if (declaredKind !== undefined && declaredKind !== 'text' && declaredKind !== 'manga' && declaredKind !== 'audio') {
      throw new RemoteReadingGatewayError('invalidInput', 'unsupported contentKind', 'book.detail');
    }
    if (requireNonBlankString(rawBook, 'bookId', 'book.detail book', detailFail) !== identity.bookId) {
      throw new RemoteReadingGatewayError('identityMismatch', 'book.detail returned a mismatched bookId', 'book.detail');
    }
    if (rawBook['bookUrl'] !== undefined &&
      requireNonBlankString(rawBook, 'bookUrl', 'book.detail book', detailFail) !== identity.bookId) {
      throw new RemoteReadingGatewayError('identityMismatch', 'book.detail returned a mismatched bookUrl', 'book.detail');
    }
    const returnedDetailUrl = optionalString(detailResult.data, 'detailUrl', 'book.detail', detailFail) ??
      optionalString(rawBook, 'detailUrl', 'book.detail book', detailFail);
    if (returnedDetailUrl !== undefined && returnedDetailUrl.trim().length > 0 && isStaticLegadoBookUrl(seed.detailUrl) &&
      !isSameLegadoBookRequestIdentity(returnedDetailUrl, seed.detailUrl)) {
      throw new RemoteReadingGatewayError('identityMismatch', 'book.detail returned a mismatched detailUrl', 'book.detail');
    }
    assertTextContentKind(detailResult.data['contentKind'], 'book.detail', options.allowMangaCatalog === true);
    const book = decodeRemoteBookDetail(rawBook);
    if (detailResult.data['contentKind'] === 'text') book.contentKind = 'text';
    const detailVersion = optionalString(detailResult.data, 'sourceVersion', 'book.detail', detailFail) ?? seed.sourceVersion;
    book.authorIdentity = readBookAuthorIdentity(rawBook['authorIdentity'], book.author, detailVersion);
    const tocUrl = optionalString(detailResult.data, 'tocUrl', 'book.detail', detailFail);
    if (tocUrl === undefined || tocUrl.trim().length === 0) {
      throw new RemoteReadingGatewayError('missingTocUrl', 'book.detail did not return the TOC URL required by book.toc', 'book.detail');
    }
    const detailVariables = decodeRemoteReadingVariables(detailResult.data['variables'], 'book.detail', true);
    const continuationVariables = mergeRemoteReadingVariables(searchVariables, detailVariables);

    const tocFail = remoteRpcError('book.toc');
    const tocResult = await remoteRequest(runtimeOwner, 'book.toc', {
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      tocUrl,
      variables: encodeRemoteReadingVariables(continuationVariables),
    }, options.isCurrent);
    assertIdentity(tocResult.data, identity.sourceId, identity.bookId, 'book.toc', tocFail);
    const tocVersion = optionalString(tocResult.data, 'sourceVersion', 'book.toc', tocFail);
    if (tocVersion !== undefined && detailVersion !== undefined && tocVersion !== detailVersion) {
      throw new RemoteReadingGatewayError('sourceVersionChanged', '详情与目录的书源版本不一致', 'book.toc');
    }
    const pendingSourceSwitch = tocResult.data['catalogInstalled'] === false &&
      tocResult.data['catalogDeferredReason'] === 'sourceSwitchPending';
    const snapshot = decodeCatalogSnapshot(tocResult.data, 'book.toc');
    const entries = decodeRemoteToc(tocResult.data['toc']);
    const readableIndexes = tocResult.data['readableChapterIndexes'];
    if (readableIndexes !== undefined) {
      const indexes = new Set<number>(entries.map((entry): number => entry.index));
      if (!Array.isArray(readableIndexes) || readableIndexes.some((value): boolean =>
        typeof value !== 'number' || !Number.isSafeInteger(value) || !indexes.has(value as number))) {
        throw new Error('invalid readable chapter indexes');
      }
      const readable = new Set<number>(readableIndexes as number[]);
      for (const entry of entries) entry.navigable = readable.has(entry.index);
    }
    const readableEntryCount = entries.filter((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0).length;
    if (readableEntryCount === 0) {
      if (pendingSourceSwitch) {
        throw new RemoteReadingGatewayError('sourceSwitchPending', READING_CATALOG_SOURCE_SWITCH_PENDING, 'book.toc');
      }
      const diagnostic: RemoteReadingTocDiagnostic = {
        sourceId: identity.sourceId,
        bookId: identity.bookId,
        tocUrl,
        returnedEntryCount: entries.length,
        readableEntryCount,
        requestId: tocResult.requestId,
        ...remoteReadingHttpSummary(tocResult.data['http']),
      };
      throw new RemoteReadingGatewayError('emptyToc', 'book.toc returned no readable chapters', 'book.toc', undefined, diagnostic);
    }
    // A pending source-switch target returns a read-only remote catalog view.
    // It is intentionally not installed into cache.book.status; the reader
    // must use these entries directly to load the first chapter and finalize.
    if (tocResult.data['catalogInstalled'] === false && !pendingSourceSwitch) {
      throw new RemoteReadingGatewayError('sourceVersionChanged', '目录已被更新的请求替换，请重试', 'book.toc');
    }
    return {
      acquisitionMode: 'online',
      contentKind: detailResult.data['contentKind'] === 'manga' ? 'manga' :
        detailResult.data['contentKind'] === 'audio' ? 'audio' : 'text',
      sourceVersion: tocVersion ?? detailVersion,
      ...snapshot,
      identity,
      detailUrl: seed.detailUrl,
      tocUrl,
      book,
      continuationVariables: tocResult.data['continuationVariables'] === undefined ? continuationVariables :
        decodeRemoteReadingVariables(tocResult.data['continuationVariables'], 'book.toc', true),
      entries,
      hostRequirements,
    };
  }

  static async openCachedCatalogSession(
    runtimeOwner: ReadingGatewayRuntime,
    seed: RemoteReadingBookSeed,
    isCurrent?: () => boolean,
    contextIsCurrent: boolean = false,
    allowMangaCatalog: boolean = false,
    requireDirectoryProof: boolean = false,
  ): Promise<RemoteReadingSession> {
    let cached: RemoteReadingSession;
    try {
      cached = await readCachedSession(runtimeOwner, seed, isCurrent, requireDirectoryProof, allowMangaCatalog);
    } catch (error) {
      if (error instanceof RemoteReadingGatewayError && error.code === 'invalidResponse') {
        throw new RemoteReadingGatewayError('cacheDerivedCorrupt', error.message, 'cache.book.status',
          undefined, error.diagnostic, error);
      }
      throw error;
    }
    if (allowMangaCatalog && seed.contentKind === 'manga') cached.contentKind = 'manga';
    return {
      ...cached,
      acquisitionMode: contextIsCurrent && !cached.requiresContextRefresh ? 'online' : 'offline',
      hostRequirements: contextIsCurrent && !cached.requiresContextRefresh ? ['httpExecute'] : [],
      requiresContextRefresh: !contextIsCurrent || cached.requiresContextRefresh,
    };
  }

  static async refreshMangaDirectoryDisplaySession(
    runtimeOwner: ReadingGatewayRuntime,
    session: RemoteReadingSession,
    isCurrent?: () => boolean,
    allowNetwork: boolean = true,
  ): Promise<RemoteReadingSession> {
    if (session.contentKind !== 'manga') return session;
    const seed: RemoteReadingBookSeed = {
      ...session.book,
      contentKind: 'manga',
      sourceId: session.identity.sourceId,
      bookId: session.identity.bookId,
      detailUrl: session.detailUrl,
      sourceVersion: session.sourceVersion,
      searchVariables: session.continuationVariables,
    };
    try {
      const cached = await readCachedSession(runtimeOwner, seed, isCurrent, true);
      if (isCurrent?.() === false) throw new RemoteReadingGatewayError('cancelled', '目录展示请求已取消');
      if ((session.sourceVersion !== undefined && session.sourceVersion.trim().length > 0 && cached.sourceVersion !== session.sourceVersion) ||
        (session.catalogVersion !== undefined && session.catalogVersion.trim().length > 0 && cached.catalogVersion !== session.catalogVersion) ||
        (session.contextVersion !== undefined && session.contextVersion.trim().length > 0 && cached.contextVersion !== session.contextVersion) ||
        cached.requiresContextRefresh === true || !sameRemoteSessionEvidence(session, cached)) {
        throw new RemoteReadingGatewayError('sourceVersionChanged', '目录展示绑定已更新', 'cache.book.status');
      }
      return {
        ...cached,
        contentKind: 'manga',
        acquisitionMode: session.acquisitionMode,
        hostRequirements: session.hostRequirements,
        tocUrl: session.tocUrl,
        book: session.book,
        requiresContextRefresh: false,
      };
    } catch (error) {
      if (isCurrent?.() === false || !allowNetwork ||
        (error instanceof RemoteReadingGatewayError && (error.code === 'identityMismatch' || error.code === 'cancelled'))) {
        throw error;
      }
      const coordinator = runtimeOwner.bookAcquisitions?.();
      if (coordinator === undefined) throw error;
      const refreshed = await coordinator.acquireBook(seed, { forceRefresh: true, isCurrent }, 'background');
      if (isCurrent?.() === false) throw new RemoteReadingGatewayError('cancelled', '目录展示请求已取消');
      if (refreshed.contentKind !== 'manga' || refreshed.identity.sourceId !== session.identity.sourceId ||
        refreshed.identity.bookId !== session.identity.bookId ||
        [refreshed.sourceVersion, refreshed.catalogVersion, refreshed.contextVersion].some((value: string | undefined): boolean =>
          value === undefined || value.trim().length === 0) || !sameRemoteSessionEvidence(session, refreshed)) {
        throw new RemoteReadingGatewayError('sourceVersionChanged', '目录展示未能保留原章节快照', 'book.toc');
      }
      return { ...refreshed, book: session.book, detailUrl: session.detailUrl };
    }
  }

  private static async loadCachedTocProjection(
    runtimeOwner: ReadingGatewayRuntime,
    session: RemoteReadingSession,
    isCurrent?: () => boolean,
  ): Promise<RemoteReadingTocEntry[]> {
    const fail = remoteRpcError('cache.book.status');
    const identity = createRemoteReadingIdentity(session.identity.sourceId, session.identity.bookId);
    const { raw: data, chapters } = await readCachedCatalog(runtimeOwner, identity, isCurrent);
    if ((session.catalogVersion !== undefined && data['catalogVersion'] !== session.catalogVersion) ||
      (session.contextVersion !== undefined && data['contextVersion'] !== session.contextVersion)) {
      throw new RemoteReadingGatewayError('sourceVersionChanged', '目录投影已更新', 'cache.book.status');
    }
    if (chapters.length !== session.entries.length) {
      throw new RemoteReadingGatewayError('invalidResponse', 'cache.book.status returned an incomplete cached TOC projection', 'cache.book.status');
    }
    return chapters.map((chapter, position): RemoteReadingTocEntry => {
      const index = chapter.index;
      if (index !== position || session.entries[position].index !== index) {
        throw new RemoteReadingGatewayError('invalidResponse', 'cache.book.status returned a non-contiguous cached TOC projection', 'cache.book.status');
      }
      if (chapter.url !== session.entries[position].url) {
        throw new RemoteReadingGatewayError('sourceVersionChanged', '目录章节已更新', 'cache.book.status');
      }
      return {
        index,
        title: requireString(chapter.raw, 'title', 'cache.book.status chapter', fail),
        ...decodeDirectoryMetadata(chapter.raw, 'cache.book.status'),
        url: requireString(chapter.raw, 'url', 'cache.book.status chapter', fail),
        variables: session.entries[position].variables,
        level: session.entries[position].level,
        navigable: chapter.navigable ?? session.entries[position].navigable,
        proofState: chapter.proofState,
        resumeOnly: chapter.resumeOnly,
      };
    });
  }

  static async loadRemoteChapter(
    runtimeOwner: ReadingGatewayRuntime,
    session: RemoteReadingSession,
    chapterIndex: number,
    isCurrent?: () => boolean,
    forceRefresh: boolean = false,
    capturedPosition?: RemoteReadingPositionContext,
    onFreshSession?: (session: RemoteReadingSession) => void,
    confirmPay?: ChapterPayDecision,
    pendingSourceSwitch: boolean = false,
  ): Promise<ReadingSessionChapter> {
    const positionContext = captureRemotePositionContext(capturedPosition);
    const coordinator = runtimeOwner.bookAcquisitions?.();
    const attemptAt = coordinator?.beginAttempt() ?? Date.now();
    const identity = createRemoteReadingIdentity(session.identity.sourceId, session.identity.bookId);
    if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0 || chapterIndex > 0x7fffffff) {
      throw new RemoteReadingGatewayError('invalidInput', 'chapterIndex must be a non-negative int32');
    }
    assertRemoteReadingHostRequirements(session.hostRequirements);
    const selected = session.entries.find((entry): boolean => entry.index === chapterIndex);
    if (selected === undefined || selected.navigable === false || selected.url.trim().length === 0) {
      throw new RemoteReadingGatewayError('chapterNotFound', `chapter ${chapterIndex} is not present in the remote session TOC`);
    }
    const currentVersion = coordinator === undefined ? session.sourceVersion : await coordinator.currentSourceVersion(identity.sourceId);
    const contextStale = session.requiresContextRefresh === true || currentVersion !== session.sourceVersion;
    const canRefresh = currentVersion !== undefined;
    if (forceRefresh && currentVersion === undefined && coordinator !== undefined) {
      throw new RemoteReadingGatewayError('cachedSessionUnavailable', '书源已停用或删除，无法刷新；已保留本机正文', 'chapter.content');
    }
    if (!(forceRefresh && contextStale && canRefresh)) {
      const cacheOnly = !forceRefresh && (contextStale || session.acquisitionMode === 'offline');
      try {
        return await ReadingSessionGateway.requestRemoteChapter(runtimeOwner, session, selected, cacheOnly,
          forceRefresh, positionContext, isCurrent, attemptAt, confirmPay, pendingSourceSwitch);
      } catch (error) {
        if (!cacheOnly || !contextStale || !canRefresh || !(error instanceof RemoteReadingGatewayError) ||
          error.code !== 'chapterNotDownloaded') throw error;
      }
    }
    if (currentVersion === undefined) throw new RemoteReadingGatewayError('sourceVersionChanged', '书源上下文已失效', 'book.toc');
    return ReadingSessionGateway.reloadChapterWithCurrentSource(runtimeOwner, session, selected, currentVersion,
      forceRefresh, positionContext, isCurrent, onFreshSession, confirmPay, pendingSourceSwitch);
  }

  private static async requestRemoteChapter(
    runtimeOwner: ReadingGatewayRuntime,
    session: RemoteReadingSession,
    selected: RemoteReadingTocEntry,
    cacheOnly: boolean,
    forceRefresh: boolean,
    positionContext: RemoteReadingPositionContext | undefined,
    isCurrent: (() => boolean) | undefined,
    attemptAt: number,
    confirmPay?: ChapterPayDecision,
    pendingSourceSwitch: boolean = false,
  ): Promise<ReadingSessionChapter> {
    const identity = session.identity;
    const chapterIndex = selected.index;
    const fail = remoteRpcError('chapter.content');
    const valid = cacheOnly ? undefined : runtimeOwner.readingEntryPreparations?.()?.captureContentValidity(identity.sourceId, identity.bookId);
    const contentCurrent = (): boolean => isCurrent?.() !== false && (cacheOnly || valid?.() !== false);
    if (!cacheOnly) {
      if (pendingSourceSwitch) {
        // Pending source-switch targets have a read-only catalog that is not
        // installed into cache.book.status; qualify pay from the session entry.
        if (!contentCurrent()) {
          throw new RemoteReadingGatewayError('sourceVersionChanged', '目录章节已更新，请重新打开本章', 'book.toc');
        }
        const facts = { isVip: selected.isVip === true, isPay: selected.isPay === true };
        if (needsChapterPayConfirmation('text', facts)) {
          if (confirmPay === undefined && !forceRefresh) {
            cacheOnly = true;
          } else if (!await authorizeChapterPay('text', facts, selected.title, contentCurrent, confirmPay)) {
            throw new ChapterPayDeclinedError();
          }
        }
      } else {
        cacheOnly = !await admitChapterPay('text', async (): Promise<CacheChapterStatus | undefined> =>
          (await readCachedCatalog(runtimeOwner, identity, contentCurrent)).chapters
            .find(row => row.index === chapterIndex && row.url === selected.url), contentCurrent, !forceRefresh, confirmPay);
      }
    }
    if (forceRefresh) assertRemoteReadingHostRequirements(['httpExecute']);
    assertRemoteReadingNonBlankString(selected.title, 'session chapter title');
    assertRemoteReadingNonBlankString(selected.url, 'session chapter URL');
    const variables = mergeRemoteReadingVariables(session.continuationVariables, selected.variables);
    const params: JsonObject = {
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      chapterTitle: selected.title,
      chapterIndex: selected.index,
      chapterUrl: selected.url,
      variables: encodeRemoteReadingVariables(variables),
    };
    if (forceRefresh) params['forceRefresh'] = true;
    appendReadingSelectionContext(params, positionContext);
    if (cacheOnly) params['cacheOnly'] = true;
    const result = await remoteRequest(runtimeOwner, 'chapter.content', params, contentCurrent);
    assertIdentity(result.data, identity.sourceId, identity.bookId, 'chapter.content', fail);
    const bodyVersion = optionalString(result.data, 'bodyVersion', 'chapter.content', fail);
    const processingVersion = optionalString(result.data, 'processingVersion', 'chapter.content', fail);
    const positionMigration = decodeRemotePositionMigration(result.data['positionMigration'], identity.sourceId, identity.bookId,
      bodyVersion, processingVersion, positionContext);
    const returnedTitle = requireNonBlankString(result.data, 'chapterTitle', 'chapter.content', fail);
    if (typeof result.data['content'] !== 'string') {
      throw new RemoteReadingGatewayError('nonTextChapter', 'chapter.content returned structured JS data that the text reader cannot render', 'chapter.content');
    }
    const via = result.data['via'];
    if (via !== 'rule' && via !== 'js' && via !== 'cache') {
      throw new RemoteReadingGatewayError('invalidResponse', 'chapter.content returned invalid via', 'chapter.content');
    }
    const refreshContext: RemoteReadingPositionContext | undefined = positionContext ?? (bodyVersion !== undefined && processingVersion !== undefined ?
      { bodyVersion, processingVersion, anchors: [] } : undefined);
    const cacheRefreshRequired = result.data['contentRefreshRequired'] === true;
    const rawHttp = result.data['http'];
    const baseUrl = rawHttp !== null && typeof rawHttp === 'object' && !Array.isArray(rawHttp) ?
      optionalString(rawHttp as JsonObject, 'finalUrl', 'chapter.content http', fail) : undefined;
    const document = await materializeReadingDocument(result.data, identity.sourceId, baseUrl ?? selected.url, isCurrent);
    if (isCurrent?.() === false) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消', 'chapter.content');
    const bodyVerdict = classifyChapterBody(document.content, document.images.length > 0);
    const rejected = bodyVerdict.kind === 'readable' ? undefined : bodyVerdict;
    if (rejected !== undefined && via === 'cache') {
      throw new RemoteChapterCacheRefreshError(session, chapterIndex, refreshContext, positionMigration?.status === 'preserved');
    }
    const coordinator = runtimeOwner.bookAcquisitions?.();
    if (coordinator !== undefined && (rejected !== undefined || !cacheRefreshRequired)) {
      void coordinator.reportVerdict(session, selected.index, selected.url, document.contentVersion,
        bodyVersion, processingVersion, rejected?.reason, attemptAt, isCurrent).catch((): void => {
          // Best-effort acquisition verdict reporting must not fail chapter display.
        });
    }
    if (rejected !== undefined) {
      throw new RemoteReadingSourceError(rejected.kind, `chapter ${chapterIndex} body was rejected: ${rejected.reason}`, 'chapter.content');
    }
    return {
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      chapterIndex,
      chapterTitle: returnedTitle,
      chapterUrl: selected.url,
      ...document,
      bodyVersion,
      processingVersion,
      positionMigration,
      cacheRefreshRequired,
      sourceCorrectionRequired: result.data['sourceCorrectionRequired'] === true,
      extractionVia: via === 'cache' ? 'rule' : via,
    };
  }

  private static async reloadChapterWithCurrentSource(
    runtimeOwner: ReadingGatewayRuntime,
    session: RemoteReadingSession,
    selected: RemoteReadingTocEntry,
    currentVersion: string,
    force: boolean,
    position?: RemoteReadingPositionContext,
    current?: () => boolean,
    onFreshSession?: (session: RemoteReadingSession) => void,
    confirmPay?: ChapterPayDecision,
    pendingSourceSwitch: boolean = false,
  ): Promise<ReadingSessionChapter> {
    const seed = remoteReadingRefreshSeed(session, currentVersion);
    const fresh = await ReadingSessionGateway.acquireRemoteSession(runtimeOwner, seed, { forceRefresh: true, isCurrent: current });
    if (current?.() === false) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    if (fresh.acquisitionMode !== 'online' || fresh.requiresContextRefresh === true || fresh.sourceVersion !== currentVersion) {
      throw new RemoteReadingGatewayError('cachedSessionUnavailable', '当前书源上下文尚未更新', 'book.toc');
    }
    const target = fresh.entries.find(entry => entry.index === selected.index && entry.url === selected.url);
    if (target === undefined || target.navigable === false) {
      const message = force ? '目录已更新，已保留当前阅读位置，请重新打开本书' : '目录已更新，请重新打开本书以恢复阅读位置';
      throw new RemoteReadingGatewayError('sourceVersionChanged', message, 'book.toc');
    }
    const attemptAt = runtimeOwner.bookAcquisitions?.()?.beginAttempt() ?? Date.now();
    const chapter = await ReadingSessionGateway.requestRemoteChapter(runtimeOwner, fresh, target, false, force, position, current, attemptAt, confirmPay,
      pendingSourceSwitch);
    if (current?.() === false) throw new RemoteReadingGatewayError('cancelled', '书籍请求已取消');
    onFreshSession?.(fresh);
    return chapter;
  }

  private readonly sourceId: string;
  private readonly bookId: string;
  private readonly source: ReadingSessionSource;
  private readonly runtimeOwner: ReadingGatewayRuntime;
  private readonly position: ReadingPositionGateway;
  private readonly identity: RemoteReadingIdentity;
  private sourceSwitchReceipt: ReadingSourceSwitchReceipt = { transactionId: undefined };
  private get sourceSwitchTransactionId(): string | undefined { return this.sourceSwitchReceipt.transactionId; }
  private set sourceSwitchTransactionId(value: string | undefined) { this.sourceSwitchReceipt.transactionId = value; }
  private pendingSourceSwitchResolver: (() => Promise<string | undefined>) | undefined;
  private sourceSwitchResolution: Promise<string | undefined> | undefined;
  private preparedChapterConsumed: boolean = false;
  private initialChapterSettled: boolean = false;
  private onInitialChapterSettled: (() => void) | undefined = undefined;
  private progressOwner: ReadingSessionProgressOwner;
  private readonly progressSessionId: string;
  private sessionAttached: boolean = false;
  private retainedEntrySnapshot: ReadingEntrySnapshot | undefined;
  private resumeOnlyEntryScope: RemoteReadingPositionScope | undefined;

  constructor(
    sourceId: string,
    bookId: string,
    source: ReadingSessionSource,
    runtimeOwner: ReadingGatewayRuntime,
    sourceSwitchTransactionId: string | undefined = undefined,
  ) {
    assertNonBlankString(sourceId, 'sourceId');
    assertNonBlankString(bookId, 'bookId');
    if ((source.kind === 'local') !== (sourceId === 'local')) {
      throw new Error('reading session source kind does not match sourceId');
    }
    if (source.kind === 'remote' && source.session !== undefined &&
      (source.session.identity.sourceId !== sourceId || source.session.identity.bookId !== bookId)) {
      throw new Error('remote reading session identity mismatch');
    }
    if (sourceSwitchTransactionId !== undefined) {
      assertNonBlankString(sourceSwitchTransactionId, 'sourceSwitchTransactionId');
      if (source.kind !== 'remote') {
        throw new Error('local reading session cannot finalize a source switch');
      }
    }
    this.sourceId = sourceId;
    this.bookId = bookId;
    this.source = source;
    this.runtimeOwner = runtimeOwner;
    this.position = new ReadingPositionGateway(runtimeOwner);
    this.identity = { sourceId, bookId };
    this.sourceSwitchTransactionId = sourceSwitchTransactionId;
    this.progressOwner = readingSessionProgressOwner(runtimeOwner, sourceId, bookId);
    this.progressSessionId = this.progressOwner.allocateSessionId();
  }

  /** A cached document is usable before an optional remote fetch session exists. */
  async loadEntrySnapshot(chapterIndex: number | undefined, isCurrent: () => boolean,
    positionContext?: RemoteReadingPositionContext, windowMode?: ReadingParagraphBoundaryMode,
    knownDownloadState?: LocalReadingDownloadState): Promise<ReadingEntrySnapshot | undefined> {
    if (this.hasPendingSourceSwitch()) return undefined;
    await this.runtimeOwner.background?.drainLegacyReadingProgress(this.sourceId, this.bookId);
    const pending = chapterIndex === undefined ? this.activeProgressOwner().pendingProgress() : undefined;
    if (pending?.kind === 'restored') chapterIndex = pending.progress.chapterIndex;
    let snapshot = await readReadingEntrySnapshot(this.runtimeOwner, this.sourceId, this.bookId,
      chapterIndex, isCurrent, positionContext, windowMode === undefined ? undefined : 8192, knownDownloadState);
    if (snapshot === undefined) {
      await this.ensureSourceSwitchAdmission(isCurrent);
      return undefined;
    }
    if (snapshot.chapter.sourceCorrectionRequired === true) {
      if (this.runtimeOwner.allowSourceContentCorrection === false) return undefined;
      snapshot = await this.repairEntrySourceCorrection(snapshot, isCurrent, positionContext,
        windowMode === undefined ? undefined : 8192);
    }
    if (snapshot !== undefined && windowMode !== undefined) {
      snapshot = await qualifyOrExtendReadingEntryWindow(this.runtimeOwner, snapshot, windowMode,
        (): boolean => isCurrent() && !this.hasPendingSourceSwitch());
    }
    if (snapshot !== undefined && snapshot.isCurrent() && isCurrent()) {
      if (pending?.kind === 'restored' && pending.progress.chapterIndex === snapshot.chapter.chapterIndex &&
        pending.progress.bodyVersion === snapshot.chapter.bodyVersion &&
        pending.progress.processingVersion === snapshot.chapter.processingVersion) {
        snapshot = { ...snapshot, progress: pending };
      }
      this.pendingSourceSwitchResolver = undefined;
      this.retainEntrySnapshot(snapshot);
    }
    return snapshot;
  }

  private async repairEntrySourceCorrection(snapshot: ReadingEntrySnapshot, isCurrent: () => boolean,
    positionContext?: RemoteReadingPositionContext, windowScalarLimit?: number): Promise<ReadingEntrySnapshot> {
    const chapter = snapshot.chapter;
    if (chapter.bodyVersion === undefined || chapter.processingVersion === undefined) {
      throw new Error('source correction requires the original content scope');
    }
    const original = captureRemotePositionContext(positionContext);
    const captured: RemoteReadingPositionContext = original?.bodyVersion !== undefined ? original : {
      bodyVersion: chapter.bodyVersion,
      processingVersion: chapter.processingVersion,
      anchors: [],
      ...(original?.directoryTargetProof === undefined ? {} : { directoryTargetProof: original.directoryTargetProof }),
    };
    let repaired: JsonObject | undefined;
    await this.runProgressCommitSerial(async (): Promise<void> => {
      if (!isCurrent()) throw new Error('source correction was cancelled');
      const result = await this.runtimeOwner.request('chapter.content', {
        sourceId: this.sourceId,
        bookId: this.bookId,
        chapterIndex: chapter.chapterIndex,
        upgradeCachedContent: true,
        positionContext: encodeRemotePositionContext(captured),
        ...(captured.directoryTargetProof === undefined ? {} : { directoryTargetProof: captured.directoryTargetProof }),
      }, { shouldCancel: (): boolean => !isCurrent() });
      repaired = result.data;
    });
    if (!isCurrent() || repaired === undefined) throw new Error('source correction was cancelled');
    const data: JsonObject = repaired;
    if (data['sourceId'] !== this.sourceId || data['bookId'] !== this.bookId ||
      typeof data['bodyVersion'] !== 'string' || typeof data['processingVersion'] !== 'string') {
      throw new Error('source correction identity mismatch');
    }
    const bodyVersion = data['bodyVersion'] as string;
    const processingVersion = data['processingVersion'] as string;
    const migration = decodeRemotePositionMigration(data['positionMigration'], this.sourceId, this.bookId,
      bodyVersion, processingVersion, captured);
    const nextContext: RemoteReadingPositionContext | undefined = positionContext === undefined ? undefined : {
      bodyVersion,
      processingVersion,
      ...(captured.directoryTargetProof === undefined ? {} : { directoryTargetProof: captured.directoryTargetProof }),
      anchors: migration?.anchors.map((anchor) => ({ id: anchor.id, offset: anchor.offset })) ?? captured.anchors,
    };
    const fresh = await readReadingEntrySnapshot(this.runtimeOwner, this.sourceId, this.bookId,
      snapshot.resumeOnly === true ? undefined : chapter.chapterIndex, isCurrent,
      snapshot.resumeOnly === true ? undefined : nextContext, windowScalarLimit);
    if (fresh === undefined || fresh.chapter.sourceCorrectionRequired === true ||
      fresh.chapter.chapterIndex !== chapter.chapterIndex || (snapshot.resumeOnly === true && fresh.resumeOnly !== true) ||
      fresh.chapter.bodyVersion !== bodyVersion || fresh.chapter.processingVersion !== processingVersion) {
      throw new Error('source correction publication changed before display');
    }
    return { ...fresh, chapter: { ...fresh.chapter, positionMigration: migration } };
  }

  private entryPositionMatches(chapter: ReadingSessionChapter, context?: RemoteReadingPositionContext): boolean {
    if (context === undefined) return true;
    if (context.directoryTargetProof !== undefined && !readingChapterMatchesDirectoryProof(chapter, context)) return false;
    try {
      decodeRemotePositionMigration(chapter.positionMigration, this.sourceId, this.bookId,
        chapter.bodyVersion, chapter.processingVersion, context);
      return true;
    } catch (_mismatch) {
      return false;
    }
  }

  private async ensureSourceSwitchAdmission(isCurrent?: () => boolean): Promise<void> {
    if (isCurrent?.() === false) throw new Error('reading source-switch admission cancelled');
    const resolver = this.pendingSourceSwitchResolver;
    if (resolver === undefined) return;
    const operation = this.sourceSwitchResolution ?? resolver();
    this.sourceSwitchResolution = operation;
    try {
      const transactionId = await operation;
      if (isCurrent?.() === false) throw new Error('reading source-switch admission cancelled');
      if (this.pendingSourceSwitchResolver === resolver) {
        if (transactionId !== undefined) assertNonBlankString(transactionId, 'sourceSwitchTransactionId');
        this.sourceSwitchTransactionId = transactionId;
        this.pendingSourceSwitchResolver = undefined;
      }
    } finally {
      if (this.sourceSwitchResolution === operation) this.sourceSwitchResolution = undefined;
    }
  }

  captureEntryContentValidity(): () => boolean {
    return this.runtimeOwner.readingEntryPreparations?.().captureContentValidity(this.sourceId, this.bookId) ??
      ((): boolean => true);
  }

  /** The caller has synchronously validated the dedicated Core read receipt.
   * No catalog, source-switch query or acquisition is dispatched here. */
  admitPreparedEntry(snapshot: ReadingEntrySnapshot): void {
    if (!snapshot.isCurrent() || snapshot.chapter.sourceId !== this.sourceId || snapshot.chapter.bookId !== this.bookId ||
      this.hasPendingSourceSwitch()) {
      throw new Error('READING_PREPARED_ENTRY_IDENTITY_MISMATCH');
    }
    this.retainEntrySnapshot(snapshot);
  }

  private retainEntrySnapshot(snapshot: ReadingEntrySnapshot): void {
    this.retainedEntrySnapshot = snapshot;
    if (snapshot.resumeOnly === true) {
      this.resumeOnlyEntryScope = {
        sourceId: this.sourceId,
        bookId: this.bookId,
        chapterIndex: snapshot.chapter.chapterIndex,
        bodyVersion: snapshot.chapter.bodyVersion as string,
        processingVersion: snapshot.chapter.processingVersion as string,
      };
    }
    this.configureDocuments(readingEntryToc(snapshot));
    readingSessionDocuments(this.runtimeOwner).admit(snapshot.chapter, true);
  }

  async completeEntryChapter(chapter: ReadingSessionChapter, isCurrent: () => boolean,
    priority: BookRequestPriority = 'foreground'): Promise<ReadingSessionChapter> {
    this.assertBook(chapter.bookId);
    if (chapter.sourceId !== this.sourceId || !isCurrent() || this.hasPendingSourceSwitch()) {
      throw new Error('reading entry expansion was cancelled');
    }
    if (chapter.documentRange === undefined) return chapter;
    if (chapter.bodyVersion === undefined || chapter.processingVersion === undefined) {
      throw new Error('reading entry expansion scope is missing');
    }
    const resumeScope = this.resumeOnlyEntryScope;
    const resume = resumeScope?.chapterIndex === chapter.chapterIndex &&
      resumeScope.bodyVersion === chapter.bodyVersion && resumeScope.processingVersion === chapter.processingVersion;
    const current = (): boolean => isCurrent() && !this.hasPendingSourceSwitch() &&
      (!resume || this.resumeOnlyEntryScope === resumeScope);
    const runtime = this.runtimeOwner;
    const coordinator = runtime.bookAcquisitions?.();
    const readingEntryPreparations = runtime.readingEntryPreparations;
    const projection: ReadingGatewayRuntime = {
      supportsCoreCapability: (capability: string): boolean => runtime.supportsCoreCapability?.(capability) === true,
      ...(readingEntryPreparations === undefined ? {} : {
        readingEntryPreparations: () => readingEntryPreparations.call(runtime),
      }),
      request: (method: string, params: JsonObject = {}, options: RequestOptions = {}): Promise<ReaderCoreResultEvent> =>
        coordinator === undefined ? runtime.request(method, params, options) :
          coordinator.request(method, params, { ...options, canContinue: current }, priority),
    };
    const snapshot = await readReadingEntrySnapshot(projection, this.sourceId, this.bookId,
      resume ? undefined : chapter.chapterIndex, current, resume ? undefined : {
        bodyVersion: chapter.bodyVersion,
        processingVersion: chapter.processingVersion,
        anchors: [{ id: 'entry', offset: chapter.documentRange.startScalar }],
      });
    if (snapshot === undefined || !snapshot.isCurrent() || !current()) throw new Error('reading entry expansion unavailable');
    if ((resume && snapshot.resumeOnly !== true) || snapshot.chapter.chapterIndex !== chapter.chapterIndex ||
      snapshot.chapter.bodyVersion !== chapter.bodyVersion || snapshot.chapter.processingVersion !== chapter.processingVersion) {
      throw new Error('reading entry expansion scope changed');
    }
    const full = snapshot.chapter;
    const map = await prepareReadingChapterLayoutMap(full, (): boolean => snapshot.isCurrent() && current());
    const range = chapter.documentRange;
    if (map.scalarCount() !== range.totalScalars ||
      map.sliceByScalar(range.startScalar, range.endScalar) !== chapter.content) {
      throw new Error('reading entry expansion range changed');
    }
    if (full.contentVersion !== chapter.contentVersion) throw new Error('reading entry expansion identity changed');
    readingSessionDocuments(this.runtimeOwner).admit(full, true);
    return full;
  }

  /** Mounted UI owns this observer; a retained session must not retain an old page. */
  observeRemoteSession(observer: (session: RemoteReadingSession) => void): () => void {
    if (this.source.kind !== 'remote') return (): void => {};
    const source = this.source;
    source.onSessionReady = observer;
    return (): void => { if (source.onSessionReady === observer) source.onSessionReady = undefined; };
  }

  private adoptRefreshedSession(original: RemoteReadingSession, session: RemoteReadingSession): void {
    if (this.source.kind !== 'remote' || this.source.session !== original || session.identity.sourceId !== this.sourceId ||
      session.identity.bookId !== this.bookId) return;
    this.source.session = session;
    this.configureDocumentIndexes(session.entries.filter(entry => entry.url.trim().length > 0).map(entry => entry.index));
    this.source.onSessionReady?.(session);
  }

  async ensureRemoteSession(isCurrent?: () => boolean,
    priority: BookRequestPriority = 'foreground',
    forceRefresh: boolean = false): Promise<RemoteReadingSession> {
    if (this.source.kind !== 'remote') throw new Error('local reader has no remote acquisition');
    if (isCurrent?.() === false) throw new Error('reading acquisition cancelled');
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const source = this.source;
    if (!forceRefresh && source.session !== undefined) return source.session;
    const acquisition = this.runtimeOwner.bookAcquisitions?.();
    if (acquisition === undefined) throw new Error('READING_SESSION_ACQUISITION_UNAVAILABLE');
    let session: RemoteReadingSession;
    let backgroundRefresh: Promise<RemoteReadingSession> | undefined;
    if (forceRefresh) {
      const previous = source.session;
      const version = previous !== undefined ? await acquisition.currentSourceVersion(this.sourceId) : undefined;
      if (isCurrent?.() === false || previous !== source.session) throw new Error('reading acquisition cancelled');
      const seed = previous === undefined ? source.seed : remoteReadingRefreshSeed(previous, version);
      if (seed === undefined) throw new Error('READING_SESSION_ACQUISITION_UNAVAILABLE');
      session = await acquisition.acquireBook(seed, { forceRefresh: true, isCurrent }, priority);
    } else {
      const seed = source.seed;
      if (seed === undefined) throw new Error('READING_SESSION_ACQUISITION_UNAVAILABLE');
      const admission = await acquisition.acquireBookWithBackgroundRefresh(seed, {
        isCurrent,
      }, priority, (): boolean => this.initialChapterSettled);
      if (isCurrent?.() === false) throw new Error('reading acquisition cancelled');
      if (source.session !== undefined) return source.session;
      session = admission.session;
      backgroundRefresh = admission.backgroundRefresh;
    }
    if (isCurrent?.() === false) throw new Error('reading acquisition cancelled');
    if (session.identity.sourceId !== this.sourceId || session.identity.bookId !== this.bookId) {
      throw new Error('READING_SESSION_IDENTITY_MISMATCH');
    }
    if (source.session !== session) {
      source.session = session;
      source.onSessionReady?.(session);
    }
    if (backgroundRefresh !== undefined) {
      observeCatalogRefresh(source, this.identity, backgroundRefresh, isCurrent);
    }
    return session;
  }

  async loadParagraphWindow(chapter: ReadingSessionChapter, anchorScalar: number,
    direction: ReadingParagraphWindowDirection, mode: ReadingParagraphBoundaryMode,
    isCurrent: () => boolean): Promise<ReadingSessionChapter> {
    this.assertBook(chapter.bookId);
    if (chapter.sourceId !== this.sourceId || this.hasPendingSourceSwitch()) {
      throw new Error('reading paragraph window was cancelled');
    }
    return extendReadingParagraphWindow(this.runtimeOwner, chapter, anchorScalar, direction, mode,
      (): boolean => isCurrent() && !this.hasPendingSourceSwitch());
  }

  supportsExactContentMetrics(): boolean {
    return this.source.kind === 'local';
  }

  remoteSession(): RemoteReadingSession | undefined {
    return this.source.kind === 'remote' ? this.source.session : undefined;
  }

  hasPendingSourceSwitch(): boolean {
    return this.sourceSwitchTransactionId !== undefined;
  }

  private configureDocuments(entries: LocalReadingTocEntry[]): void {
    this.configureDocumentIndexes(entries.filter(entry => entry.navigable !== false).map(entry => entry.index));
  }

  private configureDocumentIndexes(indexes: number[]): void {
    if (indexes.length === 0) {
      readingSessionDocuments(this.runtimeOwner).clear();
      return;
    }
    const valid = this.runtimeOwner.readingEntryPreparations?.().captureContentValidity(this.sourceId, this.bookId);
    if (valid === undefined || this.hasPendingSourceSwitch()) return;
    readingSessionDocuments(this.runtimeOwner).configure(this.sourceId, this.bookId, indexes, valid);
  }

  async loadToc(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingToc> {
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const toc = await this.loadTocProjection(bookId, isCurrent);
    if (isCurrent?.() === false) throw new Error('reading catalog request was cancelled');
    this.configureDocuments(toc.entries);
    return toc;
  }

  reconcileResumeChapter(chapter: ReadingSessionChapter, entries: LocalReadingTocEntry[]): 'verified' | 'resume-only' | 'mismatch' {
    const entry = entries.find((item): boolean => item.index === chapter.chapterIndex);
    if (entry === undefined) return 'mismatch';
    if (entry.navigable === false) return 'resume-only';
    if (this.source.kind === 'remote' && chapter.chapterUrl !== undefined && chapter.chapterUrl.trim().length > 0 &&
      this.source.session !== undefined) {
      const remoteEntry = this.source.session.entries.find((item): boolean => item.index === chapter.chapterIndex);
      if (remoteEntry === undefined || remoteEntry.url !== chapter.chapterUrl) return 'mismatch';
    }
    if (this.resumeOnlyEntryScope?.chapterIndex === chapter.chapterIndex) {
      this.resumeOnlyEntryScope = undefined;
    }
    return 'verified';
  }

  private async loadTocProjection(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingToc> {
    this.assertBook(bookId);
    let stalePersistedCatalog = false;
    if (!this.hasPendingSourceSwitch()) {
      const catalog = await readReadingCatalog(this.runtimeOwner, this.sourceId, bookId, (): boolean => isCurrent?.() !== false);
      if (catalog !== undefined && (this.source.kind === 'local' ||
        (catalog.readableChapterCount > 0 && catalog.entries.some((entry): boolean => entry.navigable !== false)))) {
        return catalog;
      }
      stalePersistedCatalog = catalog !== undefined && this.source.kind === 'remote';
    }
    if (this.source.kind === 'local') {
      return ReadingSessionGateway.loadLocalToc(this.runtimeOwner, bookId, isCurrent);
    }
    if (isCurrent?.() === false) throw new Error('reading catalog request was cancelled');
    const pendingSourceSwitch = this.hasPendingSourceSwitch();
    let session: RemoteReadingSession;
    if (pendingSourceSwitch && this.source.kind === 'remote' && this.source.session === undefined) {
      session = await this.ensureRemoteSession(isCurrent, 'foreground', true);
    } else {
      session = await this.ensureRemoteSession(isCurrent, 'foreground', stalePersistedCatalog);
    }
    if (pendingSourceSwitch) {
      if (session.acquisitionMode !== 'online' || session.requiresContextRefresh === true ||
        !session.entries.some((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)) {
        session = await this.ensureRemoteSession(isCurrent, 'foreground', true);
      }
      // Pending source-switch targets publish a read-only remote catalog that
      // is intentionally not installed into cache.book.status. Project that
      // catalog directly so the first chapter can load and finalize the switch.
      const pendingEntries = session.entries;
      if (!pendingEntries.some((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)) {
        throw new RemoteReadingGatewayError('cachedSessionUnavailable', 'REMOTE_TOC_NOT_DOWNLOADED', 'cache.book.status');
      }
      return { bookId, entries: pendingEntries.map(entry => remoteReadingDirectoryRow(entry, 'unknown', true)) };
    }
    let entries: RemoteReadingTocEntry[];
    try {
      entries = await ReadingSessionGateway.loadCachedTocProjection(this.runtimeOwner, session, isCurrent);
    } catch (error) {
      if (stalePersistedCatalog || isCurrent?.() === false || !(error instanceof RemoteReadingGatewayError) ||
        (error.code !== 'sourceVersionChanged' && error.code !== 'cachedSessionUnavailable')) {
        throw error;
      }
      session = await this.ensureRemoteSession(isCurrent, 'foreground', true);
      entries = await ReadingSessionGateway.loadCachedTocProjection(this.runtimeOwner, session, isCurrent);
    }
    if (!entries.some((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)) {
      if (!stalePersistedCatalog) {
        session = await this.ensureRemoteSession(isCurrent, 'foreground', true);
        entries = await ReadingSessionGateway.loadCachedTocProjection(this.runtimeOwner, session, isCurrent);
      }
      if (!entries.some((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)) {
        throw new RemoteReadingGatewayError('cachedSessionUnavailable', 'REMOTE_TOC_NOT_DOWNLOADED', 'cache.book.status');
      }
    }
    return { bookId, entries: entries.map(entry => remoteReadingDirectoryRow(entry, 'unknown', true)) };
  }

  async loadProgress(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingProgressState> {
    this.assertBook(bookId);
    if (isCurrent?.() === false) throw new Error('reading progress request was cancelled');
    await this.runtimeOwner.background?.drainLegacyReadingProgress(this.sourceId, this.bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const pending = this.sourceSwitchTransactionId === undefined ? this.activeProgressOwner().pendingProgress() : undefined;
    return pending ?? this.position.read(this.identity, isCurrent);
  }

  async loadContentMetrics(
    bookId: string,
    isCurrent?: () => boolean,
  ): Promise<LocalReadingContentMetrics | undefined> {
    this.assertBook(bookId);
    if (this.source.kind === 'remote') return undefined;
    return ReadingSessionGateway.loadLocalContentMetrics(this.runtimeOwner, bookId, isCurrent);
  }

  async loadChapter(bookId: string, chapterIndex: number, isCurrent?: () => boolean,
    forceRefresh: boolean = false, positionContext?: RemoteReadingPositionContext,
    knownDownloadState?: LocalReadingDownloadState, confirmPay?: ChapterPayDecision): Promise<ReadingSessionChapter> {
    this.assertBook(bookId);
    if (isCurrent?.() === false) throw new Error('reading chapter request was cancelled');
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const context = captureRemotePositionContext(positionContext);
    const documents = readingSessionDocuments(this.runtimeOwner);
    try {
      if (!forceRefresh && !this.hasPendingSourceSwitch() && this.retainedEntrySnapshot === undefined) {
        const retained = documents.read(this.sourceId, bookId, chapterIndex, context);
        if (retained !== undefined && retained.sourceCorrectionRequired !== true) {
          documents.admit(retained, true);
          return retained;
        }
      }
      const loaded = await this.loadChapterFresh(bookId, chapterIndex, isCurrent, forceRefresh, context, knownDownloadState, confirmPay);
      if (isCurrent?.() === false) throw new Error('reading chapter request was cancelled');
      const proof = context?.directoryTargetProof;
      const chapter: ReadingSessionChapter = proof === undefined ? loaded :
        { ...loaded, catalogRevision: proof.catalogRevision };
      if (!this.hasPendingSourceSwitch()) documents.admit(chapter, true);
      return proof === undefined ? chapter : { ...chapter, directoryTargetProof: proof };
    } finally {
      if (!this.initialChapterSettled) {
        this.initialChapterSettled = true;
        this.onInitialChapterSettled?.();
        this.runtimeOwner.bookAcquisitions?.()?.visibilityChanged?.();
      }
    }
  }

  private async loadChapterFresh(
    bookId: string,
    chapterIndex: number,
    isCurrent?: () => boolean,
    forceRefresh: boolean = false,
    positionContext?: RemoteReadingPositionContext,
    knownDownloadState?: LocalReadingDownloadState,
    confirmPay?: ChapterPayDecision,
  ): Promise<ReadingSessionChapter> {
    if (!forceRefresh && !this.hasPendingSourceSwitch()) {
      const retained = this.retainedEntrySnapshot;
      if (retained !== undefined && retained.chapter.chapterIndex === chapterIndex && retained.isCurrent() &&
        this.entryPositionMatches(retained.chapter, positionContext)) {
        this.retainedEntrySnapshot = undefined;
        return retained.chapter;
      }
      if (this.source.kind === 'remote' && this.source.session === undefined) {
        const snapshot = await this.loadEntrySnapshot(chapterIndex, isCurrent ?? ((): boolean => true), positionContext,
          undefined, knownDownloadState);
        if (snapshot !== undefined) return snapshot.chapter;
      }
    }
    if (this.source.kind === 'remote') {
      const session = await this.ensureRemoteSession(isCurrent);
      const prepared = session.preparedChapter;
      const coordinator = this.runtimeOwner.bookAcquisitions?.();
      if (!forceRefresh && !this.preparedChapterConsumed && prepared !== undefined && prepared.chapter.sourceCorrectionRequired !== true &&
        this.preparedPositionMatches(prepared, positionContext) &&
        preparedRemoteChapterMatches(prepared, session, chapterIndex, coordinator?.readingProjectionRevision(this.sourceId, this.bookId) ?? 0)) {
        const version = coordinator === undefined ? session.sourceVersion : await coordinator.currentSourceVersion(this.sourceId);
        if (isCurrent?.() === false) throw new Error('reading chapter request was cancelled');
        if (version === session.sourceVersion && this.preparedPositionMatches(prepared, positionContext) &&
          preparedRemoteChapterMatches(prepared, session, chapterIndex, coordinator?.readingProjectionRevision(this.sourceId, this.bookId) ?? 0)) {
          this.preparedChapterConsumed = true;
          return prepared.chapter;
        }
      }
      const acceptRefresh = (fresh: RemoteReadingSession): void => {
        if (isCurrent?.() !== false) this.adoptRefreshedSession(session, fresh);
      };
      let chapter: ReadingSessionChapter;
      const pendingSourceSwitch = this.hasPendingSourceSwitch();
      if (forceRefresh) {
        let refreshed: ReadingSessionChapter | undefined;
        await this.runProgressCommitSerial(async (): Promise<void> => {
          refreshed = await ReadingSessionGateway.loadRemoteChapter(this.runtimeOwner, session, chapterIndex, isCurrent, true,
            positionContext, acceptRefresh, confirmPay, pendingSourceSwitch);
        });
        if (refreshed === undefined) throw new Error('reading refresh returned no chapter');
        chapter = refreshed;
      } else {
        try {
          chapter = await ReadingSessionGateway.loadRemoteChapter(this.runtimeOwner, session, chapterIndex, isCurrent, false,
            positionContext, acceptRefresh, confirmPay, pendingSourceSwitch);
        } catch (error) {
          if (!remoteChapterRefreshRequired(error)) throw error;
          let refreshed: ReadingSessionChapter | undefined;
          await this.runProgressCommitSerial(async (): Promise<void> => {
            refreshed = await ReadingSessionGateway.loadRemoteChapter(this.runtimeOwner, session, chapterIndex, isCurrent, true,
              positionContext, acceptRefresh, confirmPay, pendingSourceSwitch);
          });
          if (refreshed === undefined) throw error;
          chapter = refreshed;
        }
        if (chapter.sourceCorrectionRequired === true && !this.hasPendingSourceSwitch()) {
          const corrected = await this.loadEntrySnapshot(chapterIndex, isCurrent ?? ((): boolean => true), positionContext);
          if (corrected !== undefined) chapter = corrected.chapter;
        }
      }
      if (prepared?.chapter.chapterIndex === chapterIndex) this.preparedChapterConsumed = true;
      return chapter;
    }
    return this.loadLocalChapter(this.runtimeOwner, chapterIndex, isCurrent, positionContext);
  }

  private preparedPositionMatches(prepared: NonNullable<RemoteReadingSession['preparedChapter']>,
    context?: RemoteReadingPositionContext): boolean {
    return context?.directoryTargetProof === undefined ?
      preparedRemoteChapterPositionMatches(prepared, context) : readingChapterMatchesDirectoryProof(prepared.chapter, context);
  }

  private async loadLocalChapter(runtime: ReadingGatewayRuntime, chapterIndex: number,
    isCurrent?: ReadingRequestGuard, positionContext?: RemoteReadingPositionContext): Promise<ReadingSessionChapter> {
    const command = 'local_book.chapter.content';
    assertNonNegativeInteger(chapterIndex, 'chapterIndex');
    const params: JsonObject = { chapterIndex };
    const proof = positionContext?.directoryTargetProof;
    if (proof !== undefined) params['directoryTargetProof'] = encodeReaderDirectoryTargetProof(proof);
    const data = await requestLocalBook(runtime, command, this.bookId, params, isCurrent);
    if (requireNonNegativeInteger(data, 'chapterIndex', command) !== chapterIndex) {
      throw new Error('local_book.chapter.content returned a mismatched chapterIndex');
    }
    const bodyVersion = optionalString(data, 'bodyVersion', command);
    const processingVersion = optionalString(data, 'processingVersion', command);
    appendExpectedPositionVersions({}, bodyVersion, processingVersion);
    const chapterTitle = requireString(data, 'chapterTitle', command);
    const content = requireString(data, 'content', command);
    const blocks = optionalArray(data, 'blocks', command);
    decodeRemotePositionMigration(undefined, this.sourceId, this.bookId, bodyVersion, processingVersion, positionContext);
    const document = await materializeReadingDocument({ content, ...(blocks === undefined ? {} : { blocks }) },
      this.sourceId, undefined, isCurrent);
    return {
      ...document, sourceId: this.sourceId, bookId: this.bookId, chapterIndex, chapterTitle,
      chapterUrl: undefined, bodyVersion, processingVersion, extractionVia: 'local',
    };
  }

  async resolveReadingImage(
    chapter: ReadingSessionChapter,
    image: ReadingSessionImage,
    isCurrent?: () => boolean,
  ): Promise<ReadingSessionImage> {
    if (chapter.sourceId !== this.sourceId || chapter.bookId !== this.bookId) {
      throw new Error('reading image chapter identity mismatch');
    }
    if (image.state !== 'pending') return image;
    const resources = this.runtimeOwner.imageResources;
    try {
      if (resources === undefined) throw new Error('READING_IMAGE_RESOURCES_UNAVAILABLE');
      const payload = await resources.loadReadingImage(
        this.sourceId,
        this.bookId,
        chapter.chapterIndex,
        chapter.contentVersion,
        image.source,
        image.baseUrl,
        this.source.kind !== 'remote' || this.source.session?.acquisitionMode !== 'offline',
        isCurrent,
      );
      if (isCurrent !== undefined && !isCurrent()) {
        resources.releaseReadingImage(payload.fileUri, payload.pixelMap);
        throw new Error('reading body image request was cancelled');
      }
      if (hasKnownReadingImageGeometry(image) &&
        (payload.intrinsicWidth !== image.intrinsicWidth || payload.intrinsicHeight !== image.intrinsicHeight)) {
        resources.releaseReadingImage(payload.fileUri, payload.pixelMap);
        throw new Error('READING_IMAGE_INTRINSIC_GEOMETRY_MISMATCH');
      }
      return {
        ...image,
        state: 'ready',
        pixelMap: payload.pixelMap,
        fileUri: payload.fileUri,
        intrinsicWidth: payload.intrinsicWidth ?? payload.width,
        intrinsicHeight: payload.intrinsicHeight ?? payload.height,
        displayWidth: payload.width,
        displayHeight: payload.height,
        revision: payload.revision,
      };
    } catch (error) {
      if (isCurrent !== undefined && !isCurrent()) throw error;
      console.error(`reading image resolve failed: ${diagnosticCodeOf(errorMessageOf(error))}`);
      return failedReaderReadingImage(image);
    }
  }

  releaseReadingImage(fileUri: string, pixelMap?: image.PixelMap): void {
    readingImageResourcesOf(this.runtimeOwner).releaseReadingImage(fileUri, pixelMap);
  }

  async readContentSearchCacheScope(bookId: string,
    isCurrent: () => boolean): Promise<ReadingContentSearchCacheScope | undefined> {
    this.assertBook(bookId);
    if (this.sourceId === 'local' || this.runtimeOwner.supportsCoreCapability?.('reading.catalog.page.v1') !== true ||
      !isCurrent()) return undefined;
    const contentCurrent = this.runtimeOwner.readingEntryPreparations?.().captureContentValidity(this.sourceId, bookId);
    const current = (): boolean => isCurrent() && contentCurrent?.() !== false;
    const status = await readCacheBookStatus((method, params) => this.runtimeOwner.request(method, params,
      { timeoutMs: 1500, shouldCancel: (): boolean => !current() }), { sourceId: this.sourceId, bookId }).catch((error: Error) => {
      if (error instanceof RemoteReadingGatewayError && error.code === 'identityMismatch') return undefined;
      throw error;
    });
    if (!current() || status === undefined || status.raw['tocAvailable'] !== true ||
      status.chapters.length !== status.raw['chapterCount']) return undefined;
    let totalChapters = 0;
    let cachedChapters = 0;
    for (const chapter of status.chapters) {
      if (chapter.navigable === undefined) return undefined;
      if (!chapter.navigable) continue;
      totalChapters += 1;
      if (chapter.cachedBytes === undefined) throw new Error('cache.book.status returned invalid cachedBytes');
      if (chapter.cachedBytes > 0) cachedChapters += 1;
    }
    const reportedTotal = status.raw['readableChapterCount'];
    if (totalChapters === 0 || (reportedTotal !== undefined && reportedTotal !== totalChapters)) return undefined;
    return { cachedChapters, totalChapters };
  }

  async searchContentPage(
    bookId: string,
    keyword: string,
    limit: number,
    offset: number = 0,
    isCurrent?: () => boolean,
    cursor?: string,
  ): Promise<ReadingContentSearchPage> {
    this.assertBook(bookId);
    assertNonBlankString(keyword, 'keyword');
    assertNonNegativeInteger(limit, 'limit');
    assertNonNegativeInteger(offset, 'offset');
    const params: JsonObject = {
      keyword: keyword.trim(),
      sourceId: this.sourceId,
      bookId: this.bookId,
      maxResults: limit,
    };
    if (cursor !== undefined) params['cursor'] = cursor;
    else if (offset > 0) params['offset'] = offset;
    else params['useCursor'] = true;
    const result = await this.runtimeOwner.request('search.content', params,
      isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() })
      .catch((error: Error): never => { throw classifyRemoteReadingCommandFailure('search.content', error); });
    const rawResults = result.data['results'];
    if (!Array.isArray(rawResults)) {
      throw new Error('search.content returned invalid results');
    }
    const matches: ReadingContentSearchResult[] = [];
    for (const rawMatch of rawResults) {
      const match = requireObject(rawMatch, 'search.content result');
      if (match['sourceId'] !== this.sourceId || match['bookId'] !== this.bookId) {
        throw new Error('search.content returned a mismatched reading identity');
      }
      const positionScope = decodeRemotePositionScope(match['positionScope']);
      if (positionScope !== undefined && (positionScope.sourceId !== this.sourceId || positionScope.bookId !== this.bookId ||
        positionScope.chapterIndex !== match['chapterIndex'])) {
        throw new Error('search.content returned a mismatched position scope');
      }
      matches.push({
        ...(positionScope === undefined ? {} : { positionScope }),
        sourceId: this.sourceId,
        bookId: this.bookId,
        bookName: requireString(match, 'bookName', 'search.content result'),
        chapterIndex: requireNonNegativeInteger(match, 'chapterIndex', 'search.content result'),
        chapterOffset: requireNonNegativeInteger(match, 'chapterOffset', 'search.content result'),
        matchLength: requireNonNegativeInteger(match, 'matchLength', 'search.content result'),
        snippetStart: requireNonNegativeInteger(match, 'snippetStart', 'search.content result'),
        chapterTitle: requireString(match, 'chapterTitle', 'search.content result'),
        snippet: requireString(match, 'snippet', 'search.content result'),
      });
    }
    const rawHasMore = result.data['hasMore'];
    if (rawHasMore !== undefined && typeof rawHasMore !== 'boolean') {
      throw new Error('search.content returned invalid hasMore');
    }
    const nextCursor = result.data['nextCursor'];
    if (nextCursor !== undefined && (typeof nextCursor !== 'string' || nextCursor.length > 64)) {
      throw new Error('search.content returned invalid nextCursor');
    }
    return {
      results: matches,
      offset,
      limit,
      hasMore: rawHasMore === true,
      ...(typeof nextCursor === 'string' ? { nextCursor } : {}),
    };
  }

  async closeContentSearch(cursor: string): Promise<void> {
    await this.runtimeOwner.request('search.content', {
      keyword: 'close',
      sourceId: this.sourceId,
      bookId: this.bookId,
      cursor,
      closeCursor: true,
    }, { timeoutMs: 5000 });
  }

  private activeProgressOwner(): ReadingSessionProgressOwner {
    if (this.progressOwner.isDetachedIdleSameActivation()) {
      this.progressOwner = readingSessionProgressOwner(this.runtimeOwner, this.sourceId, this.bookId);
    }
    return this.progressOwner;
  }

  attachLiveSession(): void {
    if (this.sessionAttached) return;
    const owner = this.activeProgressOwner();
    owner.acquireSession(this.progressSessionId);
    this.sessionAttached = true;
  }

  async runProgressCommitSerial(operation: () => Promise<void>): Promise<void> {
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission();
    return this.activeProgressOwner().runSerial(operation);
  }

  canPersistPresentedProgress(): boolean {
    return this.pendingSourceSwitchResolver === undefined && !this.hasPendingSourceSwitch() &&
      this.runtimeOwner.supportsCoreCapability?.('reading.progress.compareAndSet.v1') === true;
  }

  persistPresentedProgress(bookId: string, chapterTitle: string | undefined,
    anchor: LocalReadingAnchor, layout: LocalReadingLayout,
    isAdmitted?: () => boolean, transferOnHandoff: boolean = true): Promise<LocalReadingProgress> {
    this.assertBook(bookId);
    if (this.sourceSwitchTransactionId !== undefined || this.pendingSourceSwitchResolver !== undefined) {
      if (anchor.retainedProgressReceipt !== undefined) {
        throw new BookRequestNotDispatchedError('READING_RETAINED_RECENCY_NOT_DISPATCHED');
      }
      throw new Error('READING_PRESENTED_PROGRESS_TRANSACTION_PENDING');
    }
    return this.activeProgressOwner().persistPresented(chapterTitle, anchor, layout, undefined, isAdmitted,
      undefined, transferOnHandoff, this.progressSessionId);
  }

  handoffPresentedProgress(bookId: string, chapterTitle: string | undefined,
    anchor: LocalReadingAnchor, layout: LocalReadingLayout,
    baseline?: LocalReadingProgressState,
    onFailure?: (error: Error) => void): void {
    this.assertBook(bookId);
    if (this.hasPendingSourceSwitch() || this.pendingSourceSwitchResolver !== undefined) {
      this.handoffPendingProgress();
      return;
    }
    void this.activeProgressOwner().persistPresented(chapterTitle, anchor, layout, undefined, undefined, baseline,
      true, this.progressSessionId)
      .catch((error: unknown): void => {
        const err = error instanceof Error ? error : new Error(String(error));
        if (onFailure !== undefined) {
          onFailure(err);
        } else {
          console.warn(`progress handoff failed: ${diagnosticCodeOf(errorMessageOf(err))}`);
        }
      });
    this.handoffPendingProgress();
  }

  handoffPendingProgress(): void {
    this.activeProgressOwner().handoff(this.progressSessionId);
  }

  async persistCanonicalProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: LocalReadingLayout, isAdmitted: () => boolean, transferOnHandoff: boolean = true): Promise<ReadingSessionCommittedProgress> {
    this.assertBook(bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isAdmitted);
    const expectedTransaction = this.sourceSwitchTransactionId;
    const legacy = expectedTransaction === undefined ? undefined :
      await this.runtimeOwner.background?.drainLegacyReadingProgress(this.sourceId, this.bookId);
    const fromLegacy = legacy !== undefined && legacy.sourceSwitchTransactionId === expectedTransaction;
    const recovered = fromLegacy ? legacy :
      await this.activeProgressOwner().awaitPersistence() as ReadingSessionCommittedProgress | undefined;
    if (recovered?.sourceSwitchTransactionId !== undefined && expectedTransaction === recovered.sourceSwitchTransactionId) {
      if (this.sourceSwitchTransactionId === recovered.sourceSwitchTransactionId) this.sourceSwitchTransactionId = undefined;
      if (!isAdmitted() || this.sourceSwitchTransactionId !== undefined) {
        throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
      }
      if (recovered.sourceCanonicalHistorical === true || (fromLegacy &&
        !await this.sourceCanonicalProgressAccess(recovered.sourceSwitchTransactionId).receiptIsCurrent(recovered))) {
        throw new Error('READING_SOURCE_CANONICAL_HISTORICAL_RECEIPT');
      }
      if (!isAdmitted()) throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
      if (recovered.bookId === bookId && recovered.chapterIndex === anchor.chapterIndex &&
        recovered.chapterOffset === anchor.chapterOffset && recovered.bodyVersion === anchor.bodyVersion &&
        recovered.processingVersion === anchor.processingVersion) return recovered;
      throw new Error('READING_SOURCE_CANONICAL_ORIGINAL_TARGET_RECOVERED');
    }
    if (!isAdmitted()) throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
    const transactionId = this.sourceSwitchTransactionId;
    if (transactionId === undefined) {
      return this.persistPresentedProgress(bookId, title, anchor, layout, isAdmitted, transferOnHandoff);
    }
    if (this.runtimeOwner.supportsCoreCapability?.('reading.progress.sourceFinalizeReceipt.v1') !== true ||
      this.runtimeOwner.supportsCoreCapability?.('reading.progress.compareAndSet.v1') !== true) {
      throw new Error('READING_SOURCE_CANONICAL_RECEIPT_REQUIRED');
    }
    return this.activeProgressOwner().persistPresented(title, anchor, layout,
      this.sourceCanonicalProgressAccess(transactionId), isAdmitted, undefined, transferOnHandoff,
      this.progressSessionId);
  }

  private sourceCanonicalProgressAccess(transactionId: string): ReadingSessionProgressAccess {
    return sourceCanonicalProgressAccess(this.runtimeOwner, this.sourceId, this.bookId, this.sourceSwitchReceipt, transactionId);
  }

  async awaitPresentedProgressPersistence(): Promise<ReadingSessionCommittedProgress | undefined> {
    const receipt = await this.activeProgressOwner().awaitPersistence() as ReadingSessionCommittedProgress | undefined;
    if (receipt?.sourceCanonicalHistorical === true) throw new Error('READING_SOURCE_CANONICAL_HISTORICAL_RECEIPT');
    return receipt;
  }

  pendingPresentedProgress(): LocalReadingProgressState | undefined {
    return this.sourceSwitchTransactionId === undefined ? this.activeProgressOwner().pendingProgress() : undefined;
  }

  releaseProgressOwnerIfIdle(): void {
    if (this.sessionAttached) {
      this.sessionAttached = false;
      this.progressOwner.releaseSession(this.progressSessionId);
      return;
    }
    this.progressOwner.releaseIfIdle();
  }

  private assertBook(bookId: string): void {
    if (bookId !== this.bookId) {
      throw new Error('reading session book identity mismatch');
    }
  }

}

function sourceCanonicalProgressAccess(runtime: ReadingGatewayRuntime, sourceId: string, bookId: string,
  receipt: ReadingSourceSwitchReceipt, transactionId: string): ReadingSessionProgressAccess {
  const identity: RemoteReadingIdentity = { sourceId, bookId };
  const position = new ReadingPositionGateway(runtime);
  return {
    receiptIsCurrent: async (stored): Promise<boolean> => {
      const current = await position.read(identity);
      const original = stored as ReadingSessionProgressReceipt;
      return current.kind === 'restored' && current.progressRevision === original.progressRevision &&
        current.progress.chapterIndex === stored.chapterIndex && current.progress.chapterOffset === stored.chapterOffset &&
        current.progress.bodyVersion === stored.bodyVersion && current.progress.processingVersion === stored.processingVersion;
    },
    write: async (title, anchor, layout, current, expectedProgressRevision, dispatch): Promise<ReadingSessionCommittedProgress> => {
      const stored = await position.write(identity, {
        chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset,
        chapterProgress: anchor.chapterProgress,
        expectedProgressRevision,
        expectedBodyVersion: anchor.bodyVersion,
        expectedProcessingVersion: anchor.processingVersion,
      }, current, { chapterTitle: title, anchor, layout }, dispatch, transactionId);
      if (receipt.transactionId === transactionId) receipt.transactionId = undefined;
      return { ...stored, sourceSwitchTransactionId: transactionId };
    },
  };
}
