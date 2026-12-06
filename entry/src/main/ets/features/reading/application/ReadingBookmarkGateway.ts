import type { JsonObject, RequestOptions } from '@reader/core-harmony';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import {
  LOCAL_SOURCE_ID,
  type LocalReadingBookmark,
  type LocalReadingChapterStartBookmarkInput,
  type LocalReadingPositionBookmarkInput,
  type LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import { readCacheBookStatus, type RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { decodeRemotePositionScope, encodeRemotePositionScope, type RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { createReadingGatewayRuntimeFromCorePort, type ReadingCorePort } from './ReadingHostDeps';
import type {
  BookmarkOperationIntentStore,
  ReadingOperationContext,
  ReadingOperationIntent,
  ReadingReconciliationResult,
  ReadingRecoveredOperation,
} from './ReadingOperationIntents';
import {
  assertNonBlankString,
  assertNonNegativeInteger,
  optionalString,
  requireNonNegativeInteger,
  requireObject,
  requireSafeInteger,
  requireString,
} from './ReadingRpcCodec';

export type BookmarkRequestGuard = () => boolean;

function resolveBookmarkGatewayRuntime(runtimeOwner: ReadingGatewayRuntime | ReadingCorePort): ReadingGatewayRuntime {
  const candidate = runtimeOwner as ReadingGatewayRuntime & ReadingCorePort;
  if (candidate.supportsCoreCapability !== undefined || candidate.supportsCapability === undefined) {
    return candidate;
  }
  return createReadingGatewayRuntimeFromCorePort(candidate);
}

/** Source-independent Core bookmark CRUD, projection, and durable operation authority. */
export class ReadingBookmarkGateway {
  private readonly runtimeOwner: ReadingGatewayRuntime;
  private bookmarkIntents?: BookmarkOperationIntentStore;

  constructor(runtimeOwner: ReadingGatewayRuntime | ReadingCorePort, bookmarkIntents?: BookmarkOperationIntentStore) {
    this.runtimeOwner = resolveBookmarkGatewayRuntime(runtimeOwner);
    this.bookmarkIntents = bookmarkIntents;
  }

  /** Read-only entry construction may precede the presentation. The production
   * mutation owner attaches its single finite authority before any writes. */
  installBookmarkAuthority(intents: BookmarkOperationIntentStore): void {
    this.bookmarkIntents ??= intents;
  }

  async listBookmarks(
    bookName: string,
    bookAuthor: string,
    isCurrent?: BookmarkRequestGuard,
  ): Promise<LocalReadingBookmark[]> {
    assertNonBlankString(bookName, 'bookName');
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
      const bookmark = requireObject(rawBookmark, 'bookmark.list bookmark');
      if (requireString(bookmark, 'bookName', 'bookmark.list bookmark') !== bookName ||
        requireString(bookmark, 'bookAuthor', 'bookmark.list bookmark') !== bookAuthor) {
        throw new Error('bookmark.list returned a bookmark for a different book');
      }
      const chapterIndex = requireSafeInteger(bookmark, 'chapterIndex', 'bookmark.list bookmark');
      if (chapterIndex < 0) {
        continue;
      }
      const positionScope = decodeRemotePositionScope(bookmark['positionScope']);
      if (positionScope !== undefined && positionScope.chapterIndex !== chapterIndex) {
        throw new Error('bookmark.list position scope chapter mismatch');
      }
      bookmarks.push({
        ...(positionScope === undefined ? {} : { positionScope }),
        time: requireSafeInteger(bookmark, 'time', 'bookmark.list bookmark'),
        chapterIndex,
        chapterOffset: requireNonNegativeInteger(bookmark, 'chapterPos', 'bookmark.list bookmark'),
        chapterTitle: requireString(bookmark, 'chapterName', 'bookmark.list bookmark'),
        content: requireString(bookmark, 'content', 'bookmark.list bookmark'),
        bookText: requireString(bookmark, 'bookText', 'bookmark.list bookmark'),
      });
    }
    return bookmarks;
  }

  toBookmarkGatewayPort(isCurrent?: BookmarkRequestGuard): {
    listBookmarks(bookName: string, bookAuthor: string): Promise<ReadonlyArray<LocalReadingBookmark>>;
    createBookmark(input: LocalReadingPositionBookmarkInput | LocalReadingChapterStartBookmarkInput): Promise<LocalReadingBookmark>;
    deleteBookmarks(times: ReadonlyArray<number>): Promise<void>;
  } {
    return {
      listBookmarks: (bookName: string, bookAuthor: string): Promise<ReadonlyArray<LocalReadingBookmark>> =>
        this.listBookmarks(bookName, bookAuthor, isCurrent),
      createBookmark: (
        input: LocalReadingPositionBookmarkInput | LocalReadingChapterStartBookmarkInput,
      ): Promise<LocalReadingBookmark> => {
        if ('chapterOffset' in input) {
          return this.createPositionBookmark(input, isCurrent);
        }
        return this.createChapterStartBookmark(input, isCurrent);
      },
      deleteBookmarks: async (times: ReadonlyArray<number>): Promise<void> => {
        for (const time of times) {
          await this.deleteBookmark(time, isCurrent);
        }
      },
    };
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
    isCurrent?: BookmarkRequestGuard,
  ): Promise<LocalReadingTocEntry[]> {
    const bookmarks = await this.listBookmarks(bookName, bookAuthor, isCurrent);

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
        displayTitle: entry.displayTitle,
        isVip: entry.isVip,
        isPay: entry.isPay,
        contextTitle: entry.contextTitle,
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
    isCurrent?: BookmarkRequestGuard,
    bookIdentity?: RemoteReadingIdentity,
    evidence?: ReaderWriteEvidence,
    context?: ReadingOperationContext,
  ): Promise<LocalReadingBookmark> {
    const captured: LocalReadingPositionBookmarkInput = {
      bookName: input.bookName,
      bookAuthor: input.bookAuthor,
      chapterIndex: input.chapterIndex,
      chapterOffset: 0,
      chapterTitle: input.chapterTitle,
      positionScope: input.positionScope === undefined ? undefined : decodeRemotePositionScope(encodeRemotePositionScope(input.positionScope)),
    };
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    if (bookIdentity !== undefined) {
      const identity: RemoteReadingIdentity = { sourceId: bookIdentity.sourceId, bookId: bookIdentity.bookId };
      if (captured.positionScope !== undefined && (captured.positionScope.sourceId !== identity.sourceId ||
        captured.positionScope.bookId !== identity.bookId)) {
        throw new Error('bookmark position scope identity mismatch');
      }
      if (identity.sourceId === LOCAL_SOURCE_ID) {
        const chapter = await this.loadLocalChapterMetadata(identity.bookId, captured.chapterIndex, isCurrent);
        if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
        if (chapter.chapterTitle !== captured.chapterTitle) throw new Error('bookmark local chapter title changed');
        const scope = decodeRemotePositionScope({
          sourceId: LOCAL_SOURCE_ID,
          bookId: identity.bookId,
          chapterIndex: chapter.chapterIndex,
          bodyVersion: chapter.bodyVersion,
          processingVersion: chapter.processingVersion,
        });
        if (scope === undefined) throw new Error('bookmark local position scope unavailable');
        if (captured.positionScope !== undefined && (captured.positionScope.bodyVersion !== scope.bodyVersion ||
          captured.positionScope.processingVersion !== scope.processingVersion)) {
          throw new Error('bookmark local position scope changed');
        }
        captured.positionScope = scope;
      } else if (captured.positionScope === undefined) {
        captured.positionScope = await this.loadChapterStartPositionScope(identity, captured.chapterIndex, isCurrent);
      }
    }
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    return this.createPositionBookmark(captured, isCurrent, evidence, context);
  }

  private async loadLocalChapterMetadata(
    bookId: string,
    chapterIndex: number,
    isCurrent?: BookmarkRequestGuard,
  ): Promise<{ chapterIndex: number; chapterTitle: string; bodyVersion?: string; processingVersion?: string }> {
    assertNonBlankString(bookId, 'bookId');
    assertNonNegativeInteger(chapterIndex, 'chapterIndex');
    const result = await this.runtimeOwner.request('local_book.chapter.content', { bookId, chapterIndex }, this.requestOptions(isCurrent));
    if (result.data['sourceId'] !== LOCAL_SOURCE_ID) throw new Error('local_book.chapter.content returned a non-local sourceId');
    if (result.data['bookId'] !== bookId) throw new Error('local_book.chapter.content returned a mismatched bookId');
    const returnedIndex = requireNonNegativeInteger(result.data, 'chapterIndex', 'local_book.chapter.content');
    if (returnedIndex !== chapterIndex) throw new Error('local_book.chapter.content returned a mismatched chapterIndex');
    return {
      chapterIndex: returnedIndex,
      chapterTitle: requireString(result.data, 'chapterTitle', 'local_book.chapter.content'),
      bodyVersion: optionalString(result.data, 'bodyVersion', 'local_book.chapter.content'),
      processingVersion: optionalString(result.data, 'processingVersion', 'local_book.chapter.content'),
    };
  }

  /** A new chapter-start anchor is always zero in the current Core body.
   * This proof is never attached to a persisted bookmark's historical offset.
   * Omit every fetch input so a cache race/miss cannot launch source HTTP.
   */
  private async loadChapterStartPositionScope(
    identity: RemoteReadingIdentity,
    chapterIndex: number,
    isCurrent?: BookmarkRequestGuard,
  ): Promise<RemoteReadingPositionScope | undefined> {
    assertNonBlankString(identity.sourceId, 'sourceId');
    assertNonBlankString(identity.bookId, 'bookId');
    assertNonNegativeInteger(chapterIndex, 'chapterIndex');
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    const { chapters } = await readCacheBookStatus((method, params) =>
      this.runtimeOwner.request(method, params, this.requestOptions(isCurrent)), identity);
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    const selected = chapters.find(chapter => chapter.index === chapterIndex);
    if (selected === undefined) return undefined;
    if (selected.cachedBytes === undefined) throw new Error('cache.book.status returned invalid cachedBytes');
    if (selected.cachedBytes === 0 && selected.state !== 'cached' && selected.state !== 'completed') return undefined;
    const result = await this.runtimeOwner.request('chapter.content', {
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      chapterIndex,
    }, this.requestOptions(isCurrent));
    if (isCurrent?.() === false) throw new Error('bookmark creation superseded');
    if (result.data['sourceId'] !== identity.sourceId || result.data['bookId'] !== identity.bookId ||
      result.data['via'] !== 'cache' || typeof result.data['content'] !== 'string') {
      throw new Error('bookmark cached body identity mismatch');
    }
    return decodeRemotePositionScope({
      sourceId: identity.sourceId,
      bookId: identity.bookId,
      chapterIndex,
      bodyVersion: result.data['bodyVersion'],
      processingVersion: result.data['processingVersion'],
    });
  }

  /** Creates a bookmark at one exact Core Unicode-scalar reading anchor. */
  async createPositionBookmark(
    input: LocalReadingPositionBookmarkInput,
    isCurrent?: BookmarkRequestGuard,
    evidence?: ReaderWriteEvidence,
    context?: ReadingOperationContext,
  ): Promise<LocalReadingBookmark> {
    assertNonBlankString(input.bookName, 'bookName');
    if (typeof input.bookAuthor !== 'string') {
      throw new Error('bookAuthor must be a string');
    }
    assertNonNegativeInteger(input.chapterIndex, 'chapterIndex');
    assertNonNegativeInteger(input.chapterOffset, 'chapterOffset');
    assertNonBlankString(input.chapterTitle, 'chapterTitle');
    const params: JsonObject = {
      bookName: input.bookName,
      bookAuthor: input.bookAuthor,
      chapterIndex: input.chapterIndex,
      chapterPos: input.chapterOffset,
      chapterName: input.chapterTitle,
      bookText: input.bookText ?? '',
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
    evidence?.dispatched();
    const result = await this.runtimeOwner.request('bookmark.create', params, {});
    const saved = this.decodeCreatedBookmark(result.data, input);
    evidence?.confirmed();
    return saved;
  }

  private decodeCreatedBookmark(data: JsonObject, input: LocalReadingPositionBookmarkInput): LocalReadingBookmark {
    const rawBookmark = requireObject(data['bookmark'], 'bookmark.create bookmark');
    const time = requireSafeInteger(rawBookmark, 'time', 'bookmark.create bookmark');
    const bookName = requireString(rawBookmark, 'bookName', 'bookmark.create bookmark');
    const bookAuthor = requireString(rawBookmark, 'bookAuthor', 'bookmark.create bookmark');
    const chapterIndex = requireSafeInteger(rawBookmark, 'chapterIndex', 'bookmark.create bookmark');
    const chapterOffset = requireNonNegativeInteger(rawBookmark, 'chapterPos', 'bookmark.create bookmark');
    const chapterTitle = requireString(rawBookmark, 'chapterName', 'bookmark.create bookmark');
    const bookText = requireString(rawBookmark, 'bookText', 'bookmark.create bookmark');
    const content = requireString(rawBookmark, 'content', 'bookmark.create bookmark');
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
    return {
      time, chapterIndex, chapterOffset, chapterTitle, content, bookText,
      ...(positionScope === undefined ? {} : { positionScope }),
    };
  }

  /** Deletes one already-projected bookmark by its Core-owned primary key. */
  async deleteBookmark(
    time: number,
    isCurrent?: BookmarkRequestGuard,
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
    const deleted = this.decodeDeletedBookmark(result.data, time);
    evidence?.confirmed();
    return deleted;
  }

  private decodeDeletedBookmark(data: JsonObject, time: number): boolean {
    const returnedTime = requireSafeInteger(data, 'time', 'bookmark.delete');
    if (returnedTime !== time) throw new Error('bookmark.delete returned a mismatched time');
    const deleted = data['deleted'];
    if (typeof deleted !== 'boolean') throw new Error('bookmark.delete returned invalid deleted');
    return deleted;
  }

  bookmarkAuthorityAvailable(): boolean {
    return this.bookmarkIntents !== undefined;
  }

  async pendingBookmarkOperation(): Promise<ReadingOperationIntent | undefined> {
    return this.bookmarkIntents?.pending();
  }

  async reconcileBookmarkOperation(
    context: ReadingOperationContext,
    current: () => boolean,
    evidence?: ReaderWriteEvidence,
    continueOriginal: boolean = false,
    expected?: ReadingOperationIntent,
  ): Promise<ReadingRecoveredOperation | undefined> {
    const qualify = (data: JsonObject, intent: ReadingOperationIntent): JsonObject => this.qualifyBookmarkRecovery(data, intent);
    if (expected !== undefined && continueOriginal) throw new Error('旧版原记录仅支持核对');
    return continueOriginal ? this.bookmarkIntents?.continueOriginal(context, qualify, evidence, current) :
      this.bookmarkIntents?.reconcile(context, qualify, current, expected);
  }

  async reconcileOriginalBookmarkOperation(
    expected: ReadingOperationIntent,
    current: () => boolean,
  ): Promise<ReadingReconciliationResult> {
    if (this.bookmarkIntents === undefined) return { kind: 'unavailable' };
    return this.bookmarkIntents.reconcileResult(expected.context,
      (data: JsonObject, intent: ReadingOperationIntent): JsonObject => this.qualifyBookmarkRecovery(data, intent), current, expected);
  }

  async discardBlockedBookmarkOperation(expected: ReadingOperationIntent): Promise<boolean> {
    if (this.bookmarkIntents === undefined) return false;
    return this.bookmarkIntents.discardBlocked(expected);
  }

  private qualifyBookmarkRecovery(data: JsonObject, intent: ReadingOperationIntent): JsonObject {
    if (intent.method === 'bookmark.delete') {
      this.decodeDeletedBookmark(data, intent.params['time'] as number);
    } else {
      const params = intent.params;
      this.decodeCreatedBookmark(data, {
        bookName: params['bookName'] as string,
        bookAuthor: (params['bookAuthor'] ?? '') as string,
        chapterIndex: (params['chapterIndex'] ?? 0) as number,
        chapterOffset: (params['chapterPos'] ?? 0) as number,
        chapterTitle: (params['chapterName'] ?? '') as string,
        bookText: (params['bookText'] ?? '') as string,
        positionScope: decodeRemotePositionScope(params['positionScope']),
      });
    }
    return data;
  }

  private requestOptions(isCurrent: BookmarkRequestGuard | undefined): RequestOptions {
    return isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() };
  }
}
