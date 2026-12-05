import { encodeReaderDirectoryTargetProof, type ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof.ts';
import { decodeReaderDirectoryDisplayMetadata } from '../../../common/reading/ReaderDirectoryDisplayMetadata.ts';
import type { BookmarkOperationIntentStore, ReadingOperationContext, ReadingOperationIntent, ReadingReconciliationResult, ReadingRecoveredOperation } from './ReadingOperationIntents';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import type { BookRequestOptions } from '../../../app/BookRequestScheduler';
import { appendExpectedPositionVersions, decodeRemotePositionScope, encodeRemotePositionScope, type RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { JsonObject, RequestOptions } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { ReadingPositionGateway } from './ReadingPositionGateway';
import { readCacheBookStatus, type RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingAtomicResolution,
  type LocalReadingBookmark,
  type LocalReadingChapter,
  type LocalReadingChapterContentMetric,
  type LocalReadingChapterStartBookmarkInput,
  type LocalReadingContentMetrics,
  type LocalReadingDownloadState,
  type LocalReadingLayout,
  type LocalReadingPositionBookmarkInput,
  type LocalReadingProgress,
  type LocalReadingProgressState,
  type LocalReadingProgressUpdate,
  type LocalReadingResolvedLocation,
  type LocalReadingRetainedProgressReceipt,
  type LocalReadingToc,
  type LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
export {
  LOCAL_SOURCE_ID,
  type LocalReadingAnchor,
  type LocalReadingAtomicResolution,
  type LocalReadingBookmark,
  type LocalReadingChapter,
  type LocalReadingChapterContentMetric,
  type LocalReadingChapterStartBookmarkInput,
  type LocalReadingContentMetrics,
  type LocalReadingDownloadState,
  type LocalReadingLayout,
  type LocalReadingPositionBookmarkInput,
  type LocalReadingProgress,
  type LocalReadingProgressState,
  type LocalReadingProgressUpdate,
  type LocalReadingResolvedLocation,
  type LocalReadingRetainedProgressReceipt,
  type LocalReadingToc,
  type LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';

/**
 * A reader transaction supplies this guard instead of exposing NAPI request
 * identifiers to ArkUI. Once it returns false, the SDK cancels a still-pending
 * Core command before it can delay a newer chapter selection.
 */
type LocalReadingRequestGuard = () => boolean;

/**
 * The only local-reading Core boundary for ArkUI pages. Local-book import
 * materializes the book in Core storage; this gateway reads that materialized
 * state and maps it to page data without exposing Core envelopes or protocol
 * fields that the pages do not need.
 */
export class LocalReadingFlowGateway {
  private readonly runtimeOwner: ReadingGatewayRuntime;
  private readonly position: ReadingPositionGateway;
  private bookmarkIntents?: BookmarkOperationIntentStore;

  constructor(runtimeOwner: ReadingGatewayRuntime, bookmarkIntents?: BookmarkOperationIntentStore) {
    this.runtimeOwner = runtimeOwner;
    this.position = new ReadingPositionGateway(runtimeOwner);
    this.bookmarkIntents = bookmarkIntents;
  }

  /** Read-only entry construction may precede the presentation. The production
   * mutation owner attaches its single finite authority before any writes. */
  installBookmarkAuthority(intents: BookmarkOperationIntentStore): void { this.bookmarkIntents ??= intents; }

  async loadToc(bookId: string, isCurrent?: LocalReadingRequestGuard): Promise<LocalReadingToc> {
    this.assertNonBlankString(bookId, 'bookId');
    const result = await this.runtimeOwner.request('local_book.toc', { bookId }, this.requestOptions(isCurrent));
    this.assertLocalSource(result.data, 'local_book.toc');
    this.assertMatchingBookId(result.data, bookId, 'local_book.toc');

    const rawToc = result.data['toc'];
    if (!Array.isArray(rawToc)) {
      throw new Error('local_book.toc returned invalid toc');
    }

    const entries: LocalReadingTocEntry[] = [];
    const seenIndices = new Set<number>();
    for (const rawEntry of rawToc) {
      const entry = this.requireObject(rawEntry, 'local_book.toc entry');
      const index = this.requireNonNegativeInteger(entry, 'index', 'local_book.toc entry');
      if (seenIndices.has(index)) {
        throw new Error('local_book.toc returned duplicate chapter index');
      }
      seenIndices.add(index);
      // Although the URL is not page state, validate the complete required
      // Core entry shape before using its title and index.
      this.requireString(entry, 'url', 'local_book.toc entry');
      const level = entry['level'] === undefined ? undefined :
        this.requireNonNegativeInteger(entry, 'level', 'local_book.toc entry');
      if (level === 0) throw new Error('local_book.toc returned invalid navigation level');
      entries.push({
        index,
        title: this.requireString(entry, 'title', 'local_book.toc entry'),
        ...decodeReaderDirectoryDisplayMetadata(entry),
        level,
        downloadState: 'unknown',
      });
    }
    return { bookId, entries };
  }

  /**
   * Joins the Core-owned bookmark and cache/download facts onto an already
   * validated local TOC. No absence is inferred before both commands return.
   */
  async loadDirectoryProjection(
    bookId: string,
    bookName: string,
    bookAuthor: string,
    entries: LocalReadingTocEntry[],
    isCurrent?: LocalReadingRequestGuard,
  ): Promise<LocalReadingTocEntry[]> {
    this.assertNonBlankString(bookId, 'bookId');
    this.assertNonBlankString(bookName, 'bookName');
    if (typeof bookAuthor !== 'string') {
      throw new Error('bookAuthor must be a string');
    }
    const requests = await Promise.all([
      this.loadDownloadProjection(bookId, entries, isCurrent),
      this.loadBookmarkProjection(bookName, bookAuthor, entries, isCurrent),
    ]);
    return requests[0].map((entry: LocalReadingTocEntry, index: number): LocalReadingTocEntry => ({
      ...entry, bookmarks: requests[1][index].bookmarks,
    }));
  }

  /** Local durable download facts only. Shared Directory owner separately
   * owns bookmark read/mutation admission; no second bookmark producer. */
  async loadDownloadProjection(bookId: string, entries: LocalReadingTocEntry[],
    isCurrent?: LocalReadingRequestGuard): Promise<LocalReadingTocEntry[]> {
    this.assertNonBlankString(bookId, 'bookId');
    const { chapters } = await readCacheBookStatus((method, params) =>
      this.runtimeOwner.request(method, params, this.requestOptions(isCurrent)), { sourceId: LOCAL_SOURCE_ID, bookId });
    const stateByChapter = new Map<number, LocalReadingDownloadState>();
    for (const chapter of chapters) {
      if (chapter.state === undefined) throw new Error('cache.book.status returned invalid chapter state');
      stateByChapter.set(chapter.index, chapter.state);
    }

    const projected: LocalReadingTocEntry[] = [];
    for (const entry of entries) {
      projected.push({
        index: entry.index,
        title: entry.title,
        displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
        level: entry.level,
        downloadState: stateByChapter.get(entry.index) ?? 'unknown',
        navigable: entry.navigable,
        bookmarks: entry.bookmarks,
      });
    }
    return projected;
  }

  /**
   * Joins source-independent Core bookmarks onto any validated reading TOC.
   * Existing download state is preserved because local and remote offline
   * projections have different owners.
   */
  async loadBookmarkProjection(
    bookName: string,
    bookAuthor: string,
    entries: LocalReadingTocEntry[],
    isCurrent?: LocalReadingRequestGuard,
  ): Promise<LocalReadingTocEntry[]> {
    this.assertNonBlankString(bookName, 'bookName');
    if (typeof bookAuthor !== 'string') {
      throw new Error('bookAuthor must be a string');
    }
    const result = await this.runtimeOwner.request('bookmark.list', {
      bookName,
      bookAuthor,
    }, this.requestOptions(isCurrent));
    const rawBookmarks = result.data['bookmarks'];
    if (!Array.isArray(rawBookmarks)) {
      throw new Error('bookmark.list returned invalid bookmarks');
    }
    const bookmarks: LocalReadingBookmark[] = [];
    for (const rawBookmark of rawBookmarks) {
      const bookmark = this.requireObject(rawBookmark, 'bookmark.list bookmark');
      if (this.requireString(bookmark, 'bookName', 'bookmark.list bookmark') !== bookName ||
        this.requireString(bookmark, 'bookAuthor', 'bookmark.list bookmark') !== bookAuthor) {
        throw new Error('bookmark.list returned a bookmark for a different book');
      }
      const chapterIndex = this.requireSafeInteger(bookmark, 'chapterIndex', 'bookmark.list bookmark');
      if (chapterIndex < 0) {
        continue;
      }
      const positionScope = decodeRemotePositionScope(bookmark['positionScope']);
      if (positionScope !== undefined && positionScope.chapterIndex !== chapterIndex) throw new Error('bookmark.list position scope chapter mismatch');
      bookmarks.push({
        ...(positionScope === undefined ? {} : { positionScope }),
        time: this.requireSafeInteger(bookmark, 'time', 'bookmark.list bookmark'),
        chapterIndex,
        chapterOffset: this.requireNonNegativeInteger(bookmark, 'chapterPos', 'bookmark.list bookmark'),
        chapterTitle: this.requireString(bookmark, 'chapterName', 'bookmark.list bookmark'),
        content: this.requireString(bookmark, 'content', 'bookmark.list bookmark'),
        bookText: this.requireString(bookmark, 'bookText', 'bookmark.list bookmark'),
      });
    }

    const bookmarksByChapter = new Map<number, LocalReadingBookmark[]>();
    for (const bookmark of bookmarks) {
      const grouped = bookmarksByChapter.get(bookmark.chapterIndex);
      if (grouped === undefined) {
        bookmarksByChapter.set(bookmark.chapterIndex, [bookmark]);
      } else {
        grouped.push(bookmark);
      }
    }

    const projected: LocalReadingTocEntry[] = [];
    for (const entry of entries) {
      projected.push({
        index: entry.index,
        title: entry.title,
        displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
        level: entry.level,
        downloadState: entry.downloadState,
        navigable: entry.navigable,
        bookmarks: bookmarksByChapter.get(entry.index) ?? [],
      });
    }
    return projected;
  }

  /**
   * Creates the exact chapter-start bookmark represented by an empty TOC-row
   * marker. `chapterPos: 0` is the unique Unicode-scalar anchor for the start
   * of that chapter; optional note/text fields retain Core's empty defaults.
   */
  async createChapterStartBookmark(
    input: LocalReadingChapterStartBookmarkInput,
    isCurrent?: LocalReadingRequestGuard,
    bookIdentity?: RemoteReadingIdentity,
    evidence?: ReaderWriteEvidence,
    context?: ReadingOperationContext,
  ): Promise<LocalReadingBookmark> {
    const captured: LocalReadingPositionBookmarkInput = {
      bookName: input.bookName, bookAuthor: input.bookAuthor, chapterIndex: input.chapterIndex,
      chapterOffset: 0, chapterTitle: input.chapterTitle,
      positionScope: input.positionScope === undefined ? undefined : decodeRemotePositionScope(encodeRemotePositionScope(input.positionScope)),
    };
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    if (bookIdentity !== undefined) {
      const identity: RemoteReadingIdentity = { sourceId: bookIdentity.sourceId, bookId: bookIdentity.bookId };
      if (captured.positionScope !== undefined && (captured.positionScope.sourceId !== identity.sourceId ||
        captured.positionScope.bookId !== identity.bookId)) throw new Error('bookmark position scope identity mismatch');
      if (identity.sourceId === LOCAL_SOURCE_ID) {
        const chapter = await this.loadChapter(identity.bookId, captured.chapterIndex, isCurrent);
        if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
        if (chapter.chapterTitle !== captured.chapterTitle) throw new Error('bookmark local chapter title changed');
        const scope = decodeRemotePositionScope({ sourceId: LOCAL_SOURCE_ID, bookId: chapter.bookId,
          chapterIndex: chapter.chapterIndex, bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion });
        if (scope === undefined) throw new Error('bookmark local position scope unavailable');
        if (captured.positionScope !== undefined && (captured.positionScope.bodyVersion !== scope.bodyVersion ||
          captured.positionScope.processingVersion !== scope.processingVersion)) throw new Error('bookmark local position scope changed');
        captured.positionScope = scope;
      } else if (captured.positionScope === undefined) captured.positionScope =
          await this.loadChapterStartPositionScope(identity, captured.chapterIndex, isCurrent);
    }
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    return this.createPositionBookmark(captured, isCurrent, evidence, context);
  }

  /** A new chapter-start anchor is always zero in the current Core body.
   * This proof is never attached to a persisted bookmark's historical offset.
   * Omit every fetch input so a cache race/miss cannot launch source HTTP.
   */
  private async loadChapterStartPositionScope(identity: RemoteReadingIdentity, chapterIndex: number,
    isCurrent?: LocalReadingRequestGuard): Promise<RemoteReadingPositionScope | undefined> {
    this.assertNonBlankString(identity.sourceId, 'sourceId');
    this.assertNonBlankString(identity.bookId, 'bookId');
    this.assertNonNegativeInteger(chapterIndex, 'chapterIndex');
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    const { chapters } = await readCacheBookStatus((method, params) =>
      this.runtimeOwner.request(method, params, this.requestOptions(isCurrent)), identity);
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    const selected = chapters.find(chapter => chapter.index === chapterIndex);
    if (selected === undefined) return undefined;
    if (selected.cachedBytes === undefined) throw new Error('cache.book.status returned invalid cachedBytes');
    if (selected.cachedBytes === 0 && selected.state !== 'cached' && selected.state !== 'completed') return undefined;
    const result = await this.runtimeOwner.request('chapter.content', { sourceId: identity.sourceId,
      bookId: identity.bookId, chapterIndex }, this.requestOptions(isCurrent));
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    if (result.data['sourceId'] !== identity.sourceId || result.data['bookId'] !== identity.bookId ||
      result.data['via'] !== 'cache' || typeof result.data['content'] !== 'string') throw new Error('bookmark cached body identity mismatch');
    return decodeRemotePositionScope({ sourceId: identity.sourceId, bookId: identity.bookId, chapterIndex,
      bodyVersion: result.data['bodyVersion'], processingVersion: result.data['processingVersion'] });
  }

  /** Creates a bookmark at one exact Core Unicode-scalar reading anchor. */
  async createPositionBookmark(
    input: LocalReadingPositionBookmarkInput,
    isCurrent?: LocalReadingRequestGuard,
    evidence?: ReaderWriteEvidence,
    context?: ReadingOperationContext,
  ): Promise<LocalReadingBookmark> {
    this.assertNonBlankString(input.bookName, 'bookName');
    if (typeof input.bookAuthor !== 'string') {
      throw new Error('bookAuthor must be a string');
    }
    this.assertNonNegativeInteger(input.chapterIndex, 'chapterIndex');
    this.assertNonNegativeInteger(input.chapterOffset, 'chapterOffset');
    this.assertNonBlankString(input.chapterTitle, 'chapterTitle');
    const params: JsonObject = {
      bookName: input.bookName, bookAuthor: input.bookAuthor, chapterIndex: input.chapterIndex,
      chapterPos: input.chapterOffset, chapterName: input.chapterTitle, bookText: input.bookText ?? '',
    };
    if (input.positionScope !== undefined) {
      if (input.positionScope.chapterIndex !== input.chapterIndex) throw new Error('bookmark position scope chapter mismatch');
      params['positionScope'] = encodeRemotePositionScope(input.positionScope);
    }
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded before dispatch');
    if (this.bookmarkIntents !== undefined) {
      if (context === undefined) throw new Error('bookmark mutation requires exact entity context');
      return this.bookmarkIntents.execute('bookmark.create', params, context,
        (data): LocalReadingBookmark => this.decodeCreatedBookmark(data, input), evidence, isCurrent ?? ((): boolean => true));
    }
    // Legacy API compatibility; production ReaderDirectoryHost supplies the
    // mandatory finite durable authority, including all page consumers.
    evidence?.dispatched();
    const result = await this.runtimeOwner.request('bookmark.create', params, {});
    const saved = this.decodeCreatedBookmark(result.data, input); evidence?.confirmed(); return saved;
  }
  private decodeCreatedBookmark(data: JsonObject, input: LocalReadingPositionBookmarkInput): LocalReadingBookmark {
    const rawBookmark = this.requireObject(data['bookmark'], 'bookmark.create bookmark');
    const time = this.requireSafeInteger(rawBookmark, 'time', 'bookmark.create bookmark');
    const bookName = this.requireString(rawBookmark, 'bookName', 'bookmark.create bookmark');
    const bookAuthor = this.requireString(rawBookmark, 'bookAuthor', 'bookmark.create bookmark');
    const chapterIndex = this.requireSafeInteger(rawBookmark, 'chapterIndex', 'bookmark.create bookmark');
    const chapterOffset = this.requireNonNegativeInteger(
      rawBookmark,
      'chapterPos',
      'bookmark.create bookmark',
    );
    const chapterTitle = this.requireString(rawBookmark, 'chapterName', 'bookmark.create bookmark');
    const bookText = this.requireString(rawBookmark, 'bookText', 'bookmark.create bookmark');
    const content = this.requireString(rawBookmark, 'content', 'bookmark.create bookmark');
    if (bookName !== input.bookName || bookAuthor !== input.bookAuthor ||
      chapterIndex !== input.chapterIndex || chapterOffset !== input.chapterOffset ||
      chapterTitle !== input.chapterTitle) {
      throw new Error('bookmark.create returned a mismatched position bookmark');
    }
    const positionScope = decodeRemotePositionScope(rawBookmark['positionScope']);
    if (input.positionScope !== undefined && (positionScope === undefined || positionScope.sourceId !== input.positionScope.sourceId ||
      positionScope.bookId !== input.positionScope.bookId || positionScope.chapterIndex !== input.positionScope.chapterIndex ||
      positionScope.bodyVersion !== input.positionScope.bodyVersion || positionScope.processingVersion !== input.positionScope.processingVersion)) {
      throw new Error('bookmark.create returned a mismatched position scope');
    }
    return { time, chapterIndex, chapterOffset, chapterTitle, content, bookText,
      ...(positionScope === undefined ? {} : { positionScope }) };
  }

  /** Deletes one already-projected bookmark by its Core-owned primary key. */
  async deleteBookmark(
    time: number,
    isCurrent?: LocalReadingRequestGuard,
    evidence?: ReaderWriteEvidence,
    context?: ReadingOperationContext,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(time)) {
      throw new Error('time must be a safe integer');
    }
    if (isCurrent?.() === false) throw new Error('bookmark deletion superseded before dispatch');
    if (this.bookmarkIntents !== undefined) {
      if (context === undefined) throw new Error('bookmark deletion requires exact entity context');
      return this.bookmarkIntents.execute('bookmark.delete', { time }, context,
        (data): boolean => this.decodeDeletedBookmark(data, time), evidence, isCurrent ?? ((): boolean => true));
    }
    evidence?.dispatched();
    const result = await this.runtimeOwner.request('bookmark.delete', { time }, {});
    const deleted = this.decodeDeletedBookmark(result.data, time); evidence?.confirmed(); return deleted;
  }
  private decodeDeletedBookmark(data: JsonObject, time: number): boolean {
    const returnedTime = this.requireSafeInteger(data, 'time', 'bookmark.delete');
    if (returnedTime !== time) throw new Error('bookmark.delete returned a mismatched time');
    const deleted = data['deleted']; if (typeof deleted !== 'boolean') throw new Error('bookmark.delete returned invalid deleted');
    return deleted;
  }
  bookmarkAuthorityAvailable(): boolean { return this.bookmarkIntents !== undefined; }
  async pendingBookmarkOperation(): Promise<ReadingOperationIntent | undefined> { return this.bookmarkIntents?.pending(); }
  async reconcileBookmarkOperation(context: ReadingOperationContext, current: () => boolean,
    evidence?: ReaderWriteEvidence, continueOriginal: boolean = false, expected?: ReadingOperationIntent): Promise<ReadingRecoveredOperation | undefined> {
    const qualify = (data: JsonObject, intent: ReadingOperationIntent): JsonObject => this.qualifyBookmarkRecovery(data, intent);
    if (expected !== undefined && continueOriginal) throw new Error('旧版原记录仅支持核对');
    return continueOriginal ? this.bookmarkIntents?.continueOriginal(context, qualify, evidence, current) :
      this.bookmarkIntents?.reconcile(context, qualify, current, expected);
  }

  async reconcileOriginalBookmarkOperation(expected: ReadingOperationIntent,
    current: () => boolean): Promise<ReadingReconciliationResult> {
    if (this.bookmarkIntents === undefined) return { kind: 'unavailable' };
    return this.bookmarkIntents.reconcileResult(expected.context,
      (data: JsonObject, intent: ReadingOperationIntent): JsonObject => this.qualifyBookmarkRecovery(data, intent), current, expected);
  }

  async discardBlockedBookmarkOperation(expected: ReadingOperationIntent): Promise<boolean> {
    if (this.bookmarkIntents === undefined) return false;
    return this.bookmarkIntents.discardBlocked(expected);
  }

  private qualifyBookmarkRecovery(data: JsonObject, intent: ReadingOperationIntent): JsonObject {
    if (intent.method === 'bookmark.delete') this.decodeDeletedBookmark(data, intent.params['time'] as number);
    else {
      const params = intent.params;
      this.decodeCreatedBookmark(data, { bookName: params['bookName'] as string, bookAuthor: (params['bookAuthor'] ?? '') as string,
        chapterIndex: (params['chapterIndex'] ?? 0) as number, chapterOffset: (params['chapterPos'] ?? 0) as number,
        chapterTitle: (params['chapterName'] ?? '') as string, bookText: (params['bookText'] ?? '') as string,
        positionScope: decodeRemotePositionScope(params['positionScope']) });
    }
    return data;
  }

  async loadChapter(
    bookId: string,
    chapterIndex: number,
    isCurrent?: LocalReadingRequestGuard,
    directoryTargetProof?: ReaderDirectoryTargetProof,
  ): Promise<LocalReadingChapter> {
    this.assertNonBlankString(bookId, 'bookId');
    this.assertNonNegativeInteger(chapterIndex, 'chapterIndex');
    const params: JsonObject = { bookId, chapterIndex };
    if (directoryTargetProof !== undefined) params['directoryTargetProof'] = encodeReaderDirectoryTargetProof(directoryTargetProof);
    const result = await this.runtimeOwner.request('local_book.chapter.content', params, this.requestOptions(isCurrent));
    this.assertLocalSource(result.data, 'local_book.chapter.content');
    this.assertMatchingBookId(result.data, bookId, 'local_book.chapter.content');
    const returnedIndex = this.requireNonNegativeInteger(
      result.data,
      'chapterIndex',
      'local_book.chapter.content',
    );
    if (returnedIndex !== chapterIndex) {
      throw new Error('local_book.chapter.content returned a mismatched chapterIndex');
    }
    const bodyVersion = this.optionalString(result.data, 'bodyVersion', 'local_book.chapter.content');
    const processingVersion = this.optionalString(result.data, 'processingVersion', 'local_book.chapter.content');
    appendExpectedPositionVersions({}, bodyVersion, processingVersion);
    return {
      bookId,
      chapterIndex: returnedIndex,
      chapterTitle: this.requireString(result.data, 'chapterTitle', 'local_book.chapter.content'),
      content: this.requireString(result.data, 'content', 'local_book.chapter.content'),
      blocks: this.optionalArray(result.data, 'blocks', 'local_book.chapter.content'),
      ...(bodyVersion === undefined ? {} : { bodyVersion }),
      ...(processingVersion === undefined ? {} : { processingVersion }),
    };
  }

  private optionalArray(value: JsonObject, field: string, context: string): unknown[] | undefined {
    const raw = value[field];
    if (raw === undefined) {
      return undefined;
    }
    if (!Array.isArray(raw)) {
      throw new Error(`${context} returned invalid ${field}`);
    }
    return raw;
  }

  /**
   * Reads exact whole-book progress metrics without loading chapter bodies
   * into ArkUI. Core applies the same canonical ContentProcessor path as
   * `local_book.chapter.content` before counting Unicode scalars.
   */
  async loadContentMetrics(
    bookId: string,
    isCurrent?: LocalReadingRequestGuard,
  ): Promise<LocalReadingContentMetrics> {
    this.assertNonBlankString(bookId, 'bookId');
    const result = await this.runtimeOwner.request(
      'local_book.content.metrics',
      { bookId },
      this.requestOptions(isCurrent),
    );
    this.assertLocalSource(result.data, 'local_book.content.metrics');
    this.assertMatchingBookId(result.data, bookId, 'local_book.content.metrics');
    const totalScalarLength = this.requireNonNegativeInteger(
      result.data,
      'totalScalarLength',
      'local_book.content.metrics',
    );
    const rawChapters = result.data['chapters'];
    if (!Array.isArray(rawChapters)) {
      throw new Error('local_book.content.metrics returned invalid chapters');
    }

    const chapters: LocalReadingChapterContentMetric[] = [];
    const seenIndices = new Set<number>();
    let expectedStart = 0;
    for (const rawChapter of rawChapters) {
      const chapter = this.requireObject(rawChapter, 'local_book.content.metrics chapter');
      const chapterIndex = this.requireNonNegativeInteger(
        chapter,
        'chapterIndex',
        'local_book.content.metrics chapter',
      );
      if (seenIndices.has(chapterIndex)) {
        throw new Error('local_book.content.metrics returned duplicate chapterIndex');
      }
      seenIndices.add(chapterIndex);
      const scalarLength = this.requireNonNegativeInteger(
        chapter,
        'scalarLength',
        'local_book.content.metrics chapter',
      );
      const cumulativeStart = this.requireNonNegativeInteger(
        chapter,
        'cumulativeStart',
        'local_book.content.metrics chapter',
      );
      const cumulativeEnd = this.requireNonNegativeInteger(
        chapter,
        'cumulativeEnd',
        'local_book.content.metrics chapter',
      );
      if (cumulativeStart !== expectedStart ||
        !Number.isSafeInteger(cumulativeStart + scalarLength) ||
        cumulativeEnd !== cumulativeStart + scalarLength) {
        throw new Error('local_book.content.metrics returned a non-contiguous scalar index');
      }
      chapters.push({
        chapterIndex,
        scalarLength,
        cumulativeStart,
        cumulativeEnd,
      });
      expectedStart = cumulativeEnd;
    }
    if (expectedStart !== totalScalarLength) {
      throw new Error('local_book.content.metrics returned a mismatched totalScalarLength');
    }
    return { bookId, totalScalarLength, chapters };
  }

  async loadProgress(bookId: string, isCurrent?: LocalReadingRequestGuard): Promise<LocalReadingProgressState> {
    this.assertNonBlankString(bookId, 'bookId');
    return this.position.read({ sourceId: LOCAL_SOURCE_ID, bookId }, isCurrent);
  }

  async resolveLocation(bookId: string, chapterTitle: string | undefined, anchor: LocalReadingAnchor,
    layout: LocalReadingLayout, isCurrent?: LocalReadingRequestGuard): Promise<LocalReadingResolvedLocation> {
    this.assertNonBlankString(bookId, 'bookId');
    return this.position.resolve({ sourceId: LOCAL_SOURCE_ID, bookId }, chapterTitle, anchor, layout, isCurrent);
  }

  async updateProgress(bookId: string, update: LocalReadingProgressUpdate, isCurrent?: LocalReadingRequestGuard,
    resolution?: LocalReadingAtomicResolution, dispatch?: BookRequestOptions): Promise<LocalReadingProgress> {
    this.assertNonBlankString(bookId, 'bookId');
    return this.position.write({ sourceId: LOCAL_SOURCE_ID, bookId }, update, isCurrent, resolution, dispatch);
  }

  runProgressCommitSerial(operation: () => Promise<void>): Promise<void> {
    return this.position.runSerial(operation);
  }

  private requestOptions(isCurrent: LocalReadingRequestGuard | undefined): RequestOptions {
    if (isCurrent === undefined) {
      return {};
    }
    return {
      shouldCancel: (): boolean => !isCurrent(),
    };
  }

  private assertLocalSource(value: JsonObject, command: string): void {
    if (value['sourceId'] !== LOCAL_SOURCE_ID) {
      throw new Error(`${command} returned a non-local sourceId`);
    }
  }

  private assertMatchingBookId(value: JsonObject, expectedBookId: string, command: string): void {
    if (value['bookId'] !== expectedBookId) {
      throw new Error(`${command} returned a mismatched bookId`);
    }
  }

  private requireObject(value: unknown, context: string): JsonObject {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${context} returned a non-object value`);
    }
    return value as JsonObject;
  }

  private requireString(value: JsonObject, key: string, context: string): string {
    const candidate = value[key];
    if (typeof candidate !== 'string') {
      throw new Error(`${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private optionalString(value: JsonObject, key: string, context: string): string | undefined {
    const candidate = value[key];
    if (candidate === undefined || candidate === null) {
      return undefined;
    }
    if (typeof candidate !== 'string') {
      throw new Error(`${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private requireNonNegativeInteger(value: JsonObject, key: string, context: string): number {
    const candidate = value[key];
    if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate < 0) {
      throw new Error(`${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private requireSafeInteger(value: JsonObject, key: string, context: string): number {
    const candidate = value[key];
    if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate)) {
      throw new Error(`${context} returned invalid ${key}`);
    }
    return candidate;
  }

  private assertNonBlankString(value: string, field: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`${field} must be a non-blank string`);
    }
  }

  private assertNonNegativeInteger(value: number, field: string): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`${field} must be a non-negative safe integer`);
    }
  }

}
