import type { ReadingOperationContext } from '../application/ReadingLegacyOperationDrain';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { ReaderDirectoryOperation, ReaderOriginalBookmarkRecovery } from '../application/ReaderDirectoryHost';
import type { ReadingOfflineOperation } from '../application/ReadingOfflineHost';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readingOfflineFailureHint } from '../../../common/reading/ReadingOfflineFailure';

/** Presentation DTO only. Exact receipts/mutex/continuation authority remain in
 * the directory/offline owners. A canonical availability list is never an ACK. */
export interface ReadingDirectoryRecovery {
  presentationId: string;
  bookmarks: ReaderRecoveryView;
  offline: ReaderRecoveryView;
  canContinueBookmarks: boolean;
  canDiscardBookmarks?: boolean;
  canContinueOffline: boolean;
  canDiscardOffline?: boolean;
  bookmarkWriteEnabled: boolean;
  /** Read-only guidance about a foreign original operation. Never grants retry. */
  bookmarkWriteBlockReason?: string;
  originalBookmarks?: ReaderOriginalBookmarkRecovery;
  offlineBlocked?: boolean;
  bookmarksKind?: ReadingDirectoryMessageKind;
  offlineKind?: ReadingDirectoryMessageKind;
  bookmarksReadbackFailed?: boolean;
  offlineReadbackFailed?: boolean;
  offlineFeedbackHandled?: boolean;
  bookmarksBusy?: boolean;
  offlineBusy?: boolean;
  bookmarksRecoveryAction?: ReadingDirectoryRecoveryAction;
  offlineRecoveryAction?: ReadingDirectoryRecoveryAction;
}
export type ReadingDirectoryMessageKind = 'pending' | 'result' | 'readback' | 'none';
export type ReadingDirectoryRecoveryAction = 'reconcile' | 'continue';
const EMPTY_VIEW: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
export const EMPTY_READING_DIRECTORY_RECOVERY: ReadingDirectoryRecovery = { presentationId: '',
  bookmarks: EMPTY_VIEW, offline: EMPTY_VIEW, canContinueBookmarks: false, canContinueOffline: false,
  bookmarkWriteEnabled: false, bookmarksBusy: false, offlineBusy: false };

export function readingDirectoryRecovery(presentationId: string, book: ReadingBookDetail,
  directory?: ReaderDirectoryOperation, offline?: ReadingOfflineOperation, bookmarkWriteEnabled: boolean = false, blockingBookmarkBook?: ReadingOperationContext, originalBookmarks?: ReaderOriginalBookmarkRecovery): ReadingDirectoryRecovery {
  const dir = directory !== undefined && directory.book.sourceId === book.sourceId && directory.book.bookId === book.bookId &&
    directory.book.title === book.title && directory.book.author === book.author ? directory : undefined;
  const cached = offline !== undefined && offline.sourceId === book.sourceId && offline.bookId === book.bookId ? offline : undefined;
  const downloadProgress = cached?.action === 'clear' ? undefined : cached?.progress;
  let bookmarks = readerRecoveryView(dir?.projection, undefined, dir?.confirmedCount ?? 0);
  if (dir?.projection.receipt.confirmation === 'unknown') {
    // A successful list read cannot qualify the original write. Retain the
    // owner's exact recovery explanation after that independent read succeeds.
    const reason = dir.projection.facts.message;
    if (reason !== undefined && reason.trim().length > 0 && !bookmarks.message.includes(reason)) {
      bookmarks = { ...bookmarks, message: `${bookmarks.message}。${reason}` };
    }
  }
  if (dir?.completion === 'partial') bookmarks = { ...bookmarks, visible: true, generation: dir.generation,
    message: `部分书签已更新（已确认 ${dir.confirmedCount}/${dir.requestedCount} 项），后续操作未派发`,
    canRetry: dir.projection.facts.canRetry };
  let cache = readerRecoveryView(cached?.projection);
  if (cached !== undefined && cache.visible) {
    // Keep the original receipt and retry flags; refresh/failure diagnostics
    // may contain source URLs or credentials and do not belong in public copy.
    const confirmation = cached.projection.receipt.confirmation;
    cache = { ...cache, message: confirmation === 'unknown' ? '离线操作结果尚未确认，请重试核对；已有内容仍保留' :
      confirmation === 'confirmed' ? (cached.canContinueOriginal === true ? '原清理已确认，请确认是否清理当前图片缓存' :
        cached.projection.receipt.readback === 'failed' ? '缓存操作已确认，状态读取失败，请重试核对' :
        '缓存操作已确认，正在读取离线状态…') : '离线操作未派发，请稍后重试' };
  }
  if (cached?.materializationFailure !== undefined) cache = { ...cache, visible: true, generation: cached.generation,
    message: `${cached.projection.receipt.confirmation === 'confirmed' ? '缓存操作已确认；' : ''}${readingOfflineFailureHint(new Error(cached.materializationFailure)) || '离线操作已取消'}`,
    canRetry: cached.projection.facts.canRetry };
  else if (downloadProgress !== undefined && downloadProgress.failedChapters > 0) cache = { ...cache, visible: true,
    generation: cached!.generation, message: `离线下载部分完成：${downloadProgress.completedChapters}/${downloadProgress.totalChapters} 章已完成，${downloadProgress.failedChapters} 章失败` };
  const bookmarksReadbackFailed = dir?.canDiscardOriginal !== true &&
    dir?.projection.receipt.confirmation === 'confirmed' && dir.projection.receipt.readback === 'failed';
  const offlineReadbackFailed = cached?.canDiscardOriginal !== true &&
    cached?.projection.receipt.confirmation === 'confirmed' && cached.projection.receipt.readback === 'failed';
  // These are presentation channels, never a new confirmation or a retry
  // authority. Known outcomes must not inherit the pending-notice shell.
  let bookmarksKind: ReadingDirectoryMessageKind = 'none';
  if (bookmarks.visible) {
    if (dir === undefined || dir.projection.receipt.confirmation === 'unknown' ||
      dir.canContinueOriginal === true || dir.canDiscardOriginal === true) bookmarksKind = 'pending';
    else if (dir.completion === 'partial' ||
      (dir.projection.receipt.confirmation === 'undispatched' && dir.projection.receipt.readback === 'failed')) bookmarksKind = 'result';
    else if (bookmarksReadbackFailed || (dir.recoveryAction !== undefined && dir.projection.receipt.readback === 'reading')) bookmarksKind = 'readback';
  }
  let offlineKind: ReadingDirectoryMessageKind = 'none';
  if (cache.visible) {
    if (cached === undefined || cached.projection.receipt.confirmation === 'unknown' ||
      cached.canContinueOriginal === true || cached.canDiscardOriginal === true) offlineKind = 'pending';
    else if (cached.materializationFailure !== undefined || (downloadProgress?.failedChapters ?? 0) > 0 ||
      (cached.projection.receipt.confirmation === 'undispatched' && cached.projection.receipt.readback === 'failed')) offlineKind = 'result';
    else if (offlineReadbackFailed || (cached.recoveryAction !== undefined && cached.projection.receipt.readback === 'reading')) offlineKind = 'readback';
  }
  if (cached?.projection.receipt.confirmation === 'unknown' && offlineKind === 'pending' &&
    !cache.message.startsWith('离线操作结果尚未确认')) {
    cache = { ...cache, message: `离线操作结果尚未确认；${cache.message}` };
  }
  bookmarks = { ...bookmarks, visible: bookmarksKind !== 'none' };
  cache = { ...cache, visible: offlineKind !== 'none' };
  const pendingBook = blockingBookmarkBook ?? (directory !== undefined &&
    (directory.projection.receipt.confirmation === 'unknown' || directory.canContinueOriginal === true) ? directory.book : undefined);
  const foreignBookmarkPending = !bookmarkWriteEnabled && pendingBook !== undefined &&
    (pendingBook.sourceId !== book.sourceId || pendingBook.bookId !== book.bookId || pendingBook.title !== book.title || pendingBook.author !== book.author);
  const bookmarkWriteBlockReason = originalBookmarks !== undefined ?
    '存在旧版书签原操作记录。请在当前阅读页“更多 → 待处理事项”中核对原记录。' : foreignBookmarkPending ?
    `${pendingBook!.title?.trim() ? `《${pendingBook!.title}》` : '另一书籍'}${pendingBook!.author?.trim() ? `（${pendingBook!.author}）` : ''}的原书签操作尚未确认。请打开原书的阅读页，在“更多 → 待处理事项”中核对原记录。` : undefined;
  return { presentationId, bookmarks, offline: cache, bookmarksKind, offlineKind, bookmarkWriteEnabled, bookmarkWriteBlockReason, originalBookmarks,
    bookmarksReadbackFailed, offlineReadbackFailed, offlineFeedbackHandled: cached?.controlReadback !== undefined,
    bookmarksBusy: dir?.recoveryAction !== undefined || dir?.projection.receipt.readback === 'reading',
    offlineBusy: cached?.recoveryAction !== undefined || cached?.projection.receipt.readback === 'reading',
    bookmarksRecoveryAction: dir?.recoveryAction, offlineRecoveryAction: cached?.recoveryAction,
    canContinueBookmarks: dir?.canContinueOriginal === true,
    canDiscardBookmarks: dir?.canDiscardOriginal === true || originalBookmarks !== undefined,
    canContinueOffline: cached?.canContinueOriginal === true,
    canDiscardOffline: cached?.canDiscardOriginal === true,
    offlineBlocked: cached?.action === 'clear' && cached.projection.receipt.confirmation === 'unknown' &&
      (cached.canContinueOriginal === true || cached.canDiscardOriginal === true || cached.projection.receipt.readback !== 'succeeded') };
}

function showOfflineReadbackRetry(recovery: ReadingDirectoryRecovery): boolean {
  const busy = recovery.offlineBusy === true;
  return (recovery.offlineReadbackFailed === true || (recovery.offlineRecoveryAction === 'reconcile' && busy)) &&
    (recovery.offline.canRetry || busy);
}

/** Reader overlays and manga menus only host actionable offline work, including a retry on a partial result. */
export function projectReaderOfflineRecovery(recovery: ReadingDirectoryRecovery, inFullDirectory: boolean = false): ReadingDirectoryRecovery {
  if (!recovery.offline.visible || (recovery.offlineKind === 'result' && !showOfflineReadbackRetry(recovery))) {
    return EMPTY_READING_DIRECTORY_RECOVERY;
  }
  return { ...EMPTY_READING_DIRECTORY_RECOVERY, presentationId: recovery.presentationId,
    // A full directory keeps its own recovery surface mounted behind the popup.
    offline: recovery.offline, offlineKind: recovery.offlineKind, offlineFeedbackHandled: inFullDirectory || recovery.offlineFeedbackHandled,
    offlineReadbackFailed: recovery.offlineReadbackFailed, offlineBusy: recovery.offlineBusy,
    offlineRecoveryAction: recovery.offlineRecoveryAction, canContinueOffline: recovery.canContinueOffline,
    canDiscardOffline: recovery.canDiscardOffline };
}

export interface DirectoryRecoveryNoticeItem {
  identity: string;
  renderKey: string;
  presentationId: string;
  generation: number;
  kind: 'originalBookmark' | 'bookmark' | 'offline';
  tag: string;
  view: ReaderRecoveryView;
  busy: boolean;
  secondaryBusy: boolean;
  actionLabel: string;
  secondaryActionLabel: string;
  canReconcile: boolean;
  canContinue: boolean;
  canDiscard: boolean;
}

export interface DirectoryRecoveryResultItem {
  identity: string;
  renderKey: string;
  presentationId: string;
  generation: number;
  kind: 'bookmark' | 'offline';
  message: string;
  showDismiss: boolean;
  showReadbackRetry: boolean;
  readbackFailed: boolean;
  readbackRetryLabel: string;
  busy: boolean;
  canRetryReadback: boolean;
}

function noticeRenderKey(item: DirectoryRecoveryNoticeItem): string {
  return [
    item.identity,
    item.busy ? '1' : '0',
    item.secondaryBusy ? '1' : '0',
    item.actionLabel,
    item.secondaryActionLabel,
    item.canReconcile ? '1' : '0',
    item.canContinue ? '1' : '0',
    item.canDiscard ? '1' : '0',
    item.view.canRetry ? '1' : '0',
    item.view.message,
  ].join('\u0000');
}

function buildNoticeItem(item: DirectoryRecoveryNoticeItem): DirectoryRecoveryNoticeItem {
  item.renderKey = noticeRenderKey(item);
  return item;
}

function resultRenderKey(item: DirectoryRecoveryResultItem): string {
  // The mounted retry reads its live properties from the current projection.
  if (item.kind === 'offline' && item.showReadbackRetry) return item.identity;
  return [
    item.identity,
    item.showDismiss ? '1' : '0',
    item.showReadbackRetry ? '1' : '0',
    item.readbackFailed ? '1' : '0',
    item.busy ? '1' : '0',
    item.canRetryReadback ? '1' : '0',
    item.readbackRetryLabel,
    item.message,
  ].join('\u0000');
}

function buildResultItem(item: DirectoryRecoveryResultItem): DirectoryRecoveryResultItem {
  item.renderKey = resultRenderKey(item);
  return item;
}

export interface DirectoryRecoverySurfaceProjection {
  pendingItems: DirectoryRecoveryNoticeItem[];
  resultItems: DirectoryRecoveryResultItem[];
  /** Only failures this surface should announce. Retry eligibility stays on each result item. */
  readbackFailedIdentities: string[];
}

export function projectDirectoryRecoverySurface(
  recovery: ReadingDirectoryRecovery,
  dismissedResults: string[] = [],
): DirectoryRecoverySurfaceProjection {
  const pendingItems: DirectoryRecoveryNoticeItem[] = [];
  const resultItems: DirectoryRecoveryResultItem[] = [];
  const readbackFailedIdentities: string[] = [];

  if (recovery.originalBookmarks !== undefined) {
    const original = recovery.originalBookmarks;
    const identity = `${recovery.presentationId}\u0000originalBookmark\u0000${original.generation}`;
    const busy = original.busy === true;
    const view: ReaderRecoveryView = {
      visible: true,
      message: original.message,
      canRetry: !busy,
      generation: original.generation,
    };
    pendingItems.push(buildNoticeItem({
      identity,
      renderKey: '',
      presentationId: recovery.presentationId,
      generation: original.generation,
      kind: 'originalBookmark',
      tag: '原书签记录',
      view,
      busy,
      secondaryBusy: false,
      actionLabel: '核对原记录',
      secondaryActionLabel: '清除旧记录',
      canReconcile: view.canRetry,
      canContinue: false,
      canDiscard: true,
    }));
  }

  if (recovery.bookmarks.visible) {
    const identity = `${recovery.presentationId}\u0000bookmark\u0000${recovery.bookmarks.generation}`;
    const kind = recovery.bookmarksKind ?? 'pending';
    const busyState = recovery.bookmarksBusy === true;
    const action = recovery.bookmarksRecoveryAction;
    const canContinue = recovery.canContinueBookmarks === true;
    const canDiscard = recovery.canDiscardBookmarks === true && !canContinue;
    const readbackFailed = recovery.bookmarksReadbackFailed === true && kind !== 'pending';
    if (readbackFailed) {
      readbackFailedIdentities.push(identity);
    }
    if (kind === 'pending') {
      const secondaryActionLabel =
        canContinue || (busyState && action === 'continue' && !canDiscard)
          ? '继续原操作'
          : canDiscard
            ? '清除旧记录'
            : '';
      pendingItems.push(buildNoticeItem({
        identity,
        renderKey: '',
        presentationId: recovery.presentationId,
        generation: recovery.bookmarks.generation,
        kind: 'bookmark',
        tag: '书签',
        view: recovery.bookmarks,
        busy: busyState && action !== 'continue',
        secondaryBusy: busyState && action === 'continue',
        actionLabel: '重新载入核对书签',
        secondaryActionLabel,
        canReconcile: recovery.bookmarks.canRetry,
        canContinue,
        canDiscard,
      }));
    } else {
      resultItems.push(buildResultItem({
        identity,
        renderKey: '',
        presentationId: recovery.presentationId,
        generation: recovery.bookmarks.generation,
        kind: 'bookmark',
        message: recovery.bookmarks.message,
        showDismiss: kind === 'result' && !dismissedResults.includes(identity),
        showReadbackRetry: (readbackFailed || (action === 'reconcile' && busyState)) && (recovery.bookmarks.canRetry || busyState),
        readbackFailed,
        readbackRetryLabel: '重新读取书签',
        busy: busyState,
        canRetryReadback: recovery.bookmarks.canRetry,
      }));
    }
  }

  if (recovery.offline.visible) {
    const identity = `${recovery.presentationId}\u0000offline\u0000${recovery.offline.generation}`;
    const kind = recovery.offlineKind ?? 'pending';
    const busyState = recovery.offlineBusy === true;
    const action = recovery.offlineRecoveryAction;
    const canContinue = recovery.canContinueOffline === true;
    const canDiscard = recovery.canDiscardOffline === true && !canContinue;
    const readbackFailed = recovery.offlineReadbackFailed === true && kind !== 'pending';
    // The first control read or a parent directory can own feedback without taking away the retry.
    if (readbackFailed && recovery.offlineFeedbackHandled !== true) {
      readbackFailedIdentities.push(identity);
    }
    if (kind === 'pending') {
      const secondaryActionLabel =
        canContinue || (busyState && action === 'continue' && !canDiscard)
          ? '继续原操作'
          : canDiscard
            ? '清除旧记录'
            : '';
      pendingItems.push(buildNoticeItem({
        identity,
        renderKey: '',
        presentationId: recovery.presentationId,
        generation: recovery.offline.generation,
        kind: 'offline',
        tag: '离线',
        view: recovery.offline,
        busy: busyState && action !== 'continue',
        secondaryBusy: busyState && action === 'continue',
        actionLabel: '核对离线结果',
        secondaryActionLabel,
        canReconcile: recovery.offline.canRetry,
        canContinue,
        canDiscard,
      }));
    } else {
      resultItems.push(buildResultItem({
        identity,
        renderKey: '',
        presentationId: recovery.presentationId,
        generation: recovery.offline.generation,
        kind: 'offline',
        message: recovery.offline.message,
        showDismiss: false,
        showReadbackRetry: showOfflineReadbackRetry(recovery),
        readbackFailed,
        readbackRetryLabel: '重新读取离线状态',
        busy: busyState,
        canRetryReadback: recovery.offline.canRetry,
      }));
    }
  }

  return { pendingItems, resultItems, readbackFailedIdentities };
}
