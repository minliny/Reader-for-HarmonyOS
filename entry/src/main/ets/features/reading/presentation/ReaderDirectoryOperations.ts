import { readingDownloadsOf } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingDownloadExpectedChapter, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import {
  readerBookmarkMatchesChapterVersion,
  type ReaderCurrentPageBookmarkRequest,
  type ReaderDirectoryChapterStartBookmarkRequest,
  type ReaderPageBookmarkToggleRequest,
} from './ReaderBookmarkProjection';
import { ReaderDirectoryHost, type ReaderDirectoryBinding, type ReaderDirectoryOperation } from '../application/ReaderDirectoryHost';
import { ReadingOfflineHost, type ReadingOfflineBinding, type ReadingOfflineOperation } from '../application/ReadingOfflineHost';
import { BookmarkOperationIntentStore, CacheClearOperationIntentStore } from '../application/ReadingLegacyOperationDrain';
import { readingDirectoryRecovery, EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from './ReadingDirectoryRecovery';
import { readingOfflineFailureHint } from '../../../common/reading/ReadingOfflineFailure';
import type { ReadingOfflineBookProgress } from '../application/ReadingOfflineGateway';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';

export interface ReaderDirectoryScene {
  readonly owner?: ReadingGatewayRuntime;
  readonly retired: boolean;
  readonly mount: number;
  readonly navigation: number;
  readonly presentation: number;
  readonly sessionGeneration: number;
  readonly directoryVisible: boolean;
  readonly acceptsProjection: boolean;
  readonly foreground: boolean;
  readonly reading: boolean;
  readonly offlineBusy: boolean;
  readonly bookmarkWriteEnabled?: boolean;
  readonly book?: ReadingBookDetail;
  readonly session?: RemoteReadingSession;
}

export type ReaderDirectoryDiagnostic = 'bookmarkDelivery' | 'bookmarkOperation' | 'offlineDelivery' | 'offlineOperation' | 'sourceCleanup';

export interface ReaderDirectoryPorts {
  scene(): ReaderDirectoryScene;
  ownsRuntime(owner: ReadingGatewayRuntime): boolean;
  currentEntries(): LocalReadingTocEntry[];
  replaceEntries(entries: LocalReadingTocEntry[]): void;
  publishBookmarks(operation: ReaderDirectoryOperation | undefined): void;
  publishBookmarkAdmission?(enabled: boolean): void;
  publishOffline(operation: ReadingOfflineOperation | undefined, busy: boolean): void;
  refreshMangaDirectory(detailOnly: boolean): void;
  feedback(message: string): void;
  openDownloadProgress(key: string): void;
  canExitReader(): boolean;
  afterReaderExitInDetail(action: () => void): void;
  confirmOfflineClear(title: string, message: string, accept: () => void, current: () => boolean): void;
  diagnostic(kind: ReaderDirectoryDiagnostic, error: Error): void;
}

interface ReaderMangaMenuSelection {
  readonly session: RemoteReadingSession;
  readonly presentation: string;
  readonly chapterIndex?: number;
  readonly expectedChapters: ReadingDownloadExpectedChapter[];
}

/** Delivers the directory's projections and intents to their existing Runtime owners.
 * A retired scene rejects delivery while accepted writes keep their original identity. */
export class ReaderDirectoryOperations {
  private readonly ports: ReaderDirectoryPorts;
  private offlineOperation: ReadingOfflineOperation | undefined;
  private mangaActionActive: boolean = false;
  private mangaMenuRevision: number = 0;
  private mangaMenuSelection: ReaderMangaMenuSelection | undefined;

  constructor(ports: ReaderDirectoryPorts) { this.ports = ports; }

  downloadChapter(chapterIndex: number): void { void this.submitDownload(chapterIndex); }

  downloadBook(): void { void this.submitDownload(); }

  openCacheManagement(): void {
    const { owner, book, directoryVisible, retired, foreground } = this.ports.scene();
    if (owner !== undefined && book !== undefined && directoryVisible && !retired && foreground &&
      this.ports.ownsRuntime(owner)) this.ports.openDownloadProgress('');
  }

  private async submitDownload(chapterIndex?: number): Promise<void> {
    const scene = this.ports.scene();
    const { owner, session } = scene;
    if (owner === undefined || session === undefined) return;
    const current = this.downloadOpening(scene, owner, session);
    if (!current()) return;
    if (session.contentKind === 'manga' && owner.supportsCoreCapability?.('manga.offline.v1') !== true) {
      this.ports.feedback('漫画离线下载尚未开放');
      return;
    }
    const hasChapter = session.entries.some(entry => entry.navigable !== false && entry.url.trim().length > 0 &&
      (chapterIndex === undefined || entry.index === chapterIndex));
    if (!hasChapter) {
      if (chapterIndex === undefined) this.ports.feedback('当前书籍没有可下载的在线章节');
      return;
    }
    try {
      const coordinator = readingDownloadsOf(owner).getDownloadCoordinator();
      const receipt = await coordinator.submit(session, chapterIndex === undefined ? undefined : [chapterIndex]);
      if (!current()) return;
      if (!receipt.accepted) { this.ports.feedback('下载请求尚未确认，请重试'); return; }
      if (chapterIndex === undefined) this.ports.openDownloadProgress(receipt.key);
      else this.ports.feedback(receipt.alreadyRunning ? '本章已在下载中' : '已加入下载，可在下载管理查看进度');
    } catch (error) {
      if (current()) this.ports.feedback(`下载失败：${readingOfflineFailureHint(error as Error) || '请重试。'}`);
      this.ports.diagnostic('offlineOperation', error as Error);
    }
  }

  async loadMangaActions(chapter?: number): Promise<MangaDownloadAction[]> {
    const scene = this.ports.scene();
    const { owner, session } = scene;
    const revision = ++this.mangaMenuRevision;
    this.mangaMenuSelection = undefined;
    if (owner === undefined || session?.contentKind !== 'manga') return [];
    const binding = this.offlineBinding(owner, session);
    if (!binding.current()) return [];
    const presentation = this.presentationId(scene);
    const menu = await this.offlineHost(owner)?.loadMangaActions(chapter, binding);
    if (menu === undefined || revision !== this.mangaMenuRevision || !binding.current() ||
      presentation !== this.presentationId(this.ports.scene())) return [];
    if (menu.expectedChapters !== undefined) {
      this.mangaMenuSelection = { session, presentation, chapterIndex: chapter, expectedChapters: menu.expectedChapters };
    }
    return menu.actions;
  }

  async performMangaAction(action: MangaDownloadActionId, chapter?: number): Promise<void> {
    const scene = this.ports.scene();
    const { owner, session } = scene;
    if (owner === undefined || session?.contentKind !== 'manga') return;
    const binding = this.offlineBinding(owner, session);
    if (!binding.current()) return;
    if (action === 'downloadChapter') { if (chapter !== undefined) this.downloadChapter(chapter); return; }
    if (action === 'downloadBook') { this.downloadBook(); return; }
    if (action === 'clearCache') { this.requestClearOffline(); return; }
    let expectedChapters: ReadingDownloadExpectedChapter[] | undefined;
    if (action === 'deleteDownloads' || action === 'releaseRetention') {
      const menu = this.mangaMenuSelection;
      if (menu === undefined || menu.session !== session || menu.chapterIndex !== chapter ||
        menu.presentation !== this.presentationId(scene)) {
        this.ports.feedback('漫画下载状态需要重新读取，请重试');
        return;
      }
      expectedChapters = menu.expectedChapters;
      this.mangaMenuSelection = undefined;
    }
    if (action === 'deleteDownloads' && scene.reading) {
      if (!this.ports.canExitReader()) { this.ports.feedback('请先退出漫画阅读后再删除下载'); return; }
      const chapterUrl = session.entries.find(entry => entry.index === chapter)?.url;
      if (chapter !== undefined && !chapterUrl) return;
      this.ports.afterReaderExitInDetail((): void => {
        const latest = this.ports.scene(), current = latest.session;
        if (latest.owner !== owner || latest.mount !== scene.mount || latest.reading || current === undefined ||
          current.identity.sourceId !== session.identity.sourceId || current.identity.bookId !== session.identity.bookId ||
          current.sourceVersion !== session.sourceVersion || current.catalogVersion !== session.catalogVersion ||
          (chapter !== undefined && current.entries.find(entry => entry.index === chapter)?.url !== chapterUrl)) return;
        void this.operateManga(owner, 'deleteDownloads', chapter, this.offlineBinding(owner, current), expectedChapters);
      });
      return;
    }
    await this.operateManga(owner, action, chapter, binding, expectedChapters);
  }

  requestClearOffline(): void {
    const scene = this.ports.scene();
    const { owner, session } = scene;
    if (owner === undefined || session === undefined || scene.offlineBusy) return;
    const opening = this.downloadOpening(scene, owner, session);
    const current = (): boolean => opening() && !this.ports.scene().offlineBusy;
    if (!current()) return;
    const manga = session.contentKind === 'manga';
    this.ports.confirmOfflineClear(manga ? '清除本书普通阅读缓存' : '清除本书离线内容', manga ?
      '清除可清理的普通漫画缓存；永久保留的下载及正在使用的内容会保留，书架、阅读进度与书签不会受影响。' :
      '将删除本书已下载的正文和图片，书架、阅读进度与书签不会受影响。',
      (): void => { if (current()) this.clearOffline(); }, current);
  }

  private async operateManga(owner: ReadingGatewayRuntime, action: MangaDownloadActionId, chapter: number | undefined,
    binding: ReadingOfflineBinding, expectedChapters?: ReadingDownloadExpectedChapter[]): Promise<void> {
    let refreshFailed = false;
    let feedbackCurrent = binding.current;
    if (action === 'pause' || action === 'cancel' || action === 'resume') {
      // The original presentation must settle its read even when temporarily backgrounded.
      // Only the initial action and any short feedback require the foreground.
      const opening = this.ports.scene();
      binding.current = this.sameDownloadPresentation(opening, owner, binding.session);
      feedbackCurrent = (): boolean => this.ports.scene().foreground && binding.current();
      // The menu closes before control completes. Give its result here, even if a pending clear owns recovery.
      binding.failed = (error: Error): void => this.ports.diagnostic('offlineOperation', error);
      binding.readbackFailed = (error: Error): void => {
        refreshFailed = true;
        this.ports.diagnostic('offlineOperation', error);
      };
    }
    const host = this.offlineHost(owner);
    if (host === undefined || this.mangaActionActive || !feedbackCurrent()) return;
    this.mangaActionActive = true;
    try {
      const outcome = await host.operateManga(action, chapter, binding, expectedChapters);
      if (!feedbackCurrent()) return;
      if (refreshFailed) this.ports.feedback('下载状态已保存，列表刷新失败');
      else if (action === 'releaseRetention') this.ports.feedback('已解除永久保留，现有阅读缓存仍可使用');
      else if (action === 'pause') this.ports.feedback('下载已暂停，已获取的内容保留');
      else if (action === 'cancel') this.ports.feedback('下载任务已取消，已获取的下载内容保留');
      else if (action === 'deleteDownloads' && outcome !== undefined) this.ports.feedback(outcome.protectedVersions > 0 ?
        '部分内容仍在使用，已解除保留，退出使用后可清理普通缓存' :
        outcome.removedVersions > 0 ? '下载内容已删除' : '没有可删除的下载内容');
    } catch (error) {
      if (feedbackCurrent()) this.ports.feedback('下载操作未完成，请重新读取状态后重试');
      this.ports.diagnostic('offlineOperation', error as Error);
    } finally {
      this.mangaActionActive = false;
    }
  }

  private bindingId(scene: ReaderDirectoryScene): string {
    return JSON.stringify([scene.mount, scene.navigation, scene.book?.sourceId ?? '', scene.book?.bookId ?? '', scene.sessionGeneration]);
  }

  presentationId(scene: ReaderDirectoryScene): string {
    return JSON.stringify([this.bindingId(scene), scene.presentation]);
  }

  private acceptsBinding(scene: ReaderDirectoryScene, identity: string, owner: ReadingGatewayRuntime): boolean {
    return scene.owner === owner && this.ports.ownsRuntime(owner) && !scene.retired &&
      identity === this.bindingId(scene) && scene.book !== undefined && scene.acceptsProjection;
  }

  private downloadOpening(opening: ReaderDirectoryScene, owner: ReadingGatewayRuntime,
    session: RemoteReadingSession): () => boolean {
    const current = this.sameDownloadPresentation(opening, owner, session);
    return (): boolean => this.ports.scene().foreground && current();
  }

  private sameDownloadPresentation(opening: ReaderDirectoryScene, owner: ReadingGatewayRuntime,
    session: RemoteReadingSession): () => boolean {
    const identity = this.bindingId(opening);
    return (): boolean => {
      const scene = this.ports.scene();
      return this.acceptsBinding(scene, identity, owner) && scene.session === session &&
        scene.presentation === opening.presentation && scene.directoryVisible === opening.directoryVisible;
    };
  }

  private acceptsRecoveryPresentation(scene: ReaderDirectoryScene, identity: string, owner: ReadingGatewayRuntime): boolean {
    return scene.foreground && (scene.directoryVisible || scene.reading) && identity === this.presentationId(scene) &&
      this.acceptsBinding(scene, this.bindingId(scene), owner);
  }

  private bookmarkHost(owner: ReadingGatewayRuntime): ReaderDirectoryHost | undefined {
    const current = (): boolean => this.ports.ownsRuntime(owner);
    const host = ReaderDirectoryHost.forRuntime(owner, current,
      (error: Error): void => this.ports.diagnostic('bookmarkDelivery', error), new BookmarkOperationIntentStore(owner, current));
    this.ports.publishBookmarks(host?.snapshot());
    this.publishBookmarkAdmission(host?.bookmarkWriteEnabled() ?? false);
    return host;
  }

  private publishBookmarkAdmission(enabled: boolean): void {
    this.ports.publishBookmarkAdmission?.(enabled);
  }

  offlineHost(owner: ReadingGatewayRuntime): ReadingOfflineHost | undefined {
    const current = (): boolean => this.ports.ownsRuntime(owner);
    const host = ReadingOfflineHost.forRuntime(owner, current,
      (error: Error): void => this.ports.diagnostic('offlineDelivery', error), new CacheClearOperationIntentStore(owner, current));
    this.publishOffline(host?.snapshot(), host?.busy() ?? false);
    return host;
  }

  private publishOffline(operation: ReadingOfflineOperation | undefined, busy: boolean): void {
    this.offlineOperation = operation;
    this.ports.publishOffline(operation, busy);
  }

  bookmarkBinding(owner: ReadingGatewayRuntime, book: ReadingBookDetail,
    isRequestCurrent?: () => boolean, onSettled?: (confirmed: boolean) => void): ReaderDirectoryBinding {
    const identity = this.bindingId(this.ports.scene());
    return { book, current: (): boolean => {
      const scene = this.ports.scene();
      return this.acceptsBinding(scene, identity, owner) && (isRequestCurrent?.() ?? true) &&
        scene.book?.title === book.title && scene.book?.author === book.author;
    }, currentEntries: this.ports.currentEntries, emitEntries: this.ports.replaceEntries,
      emitOperation: (operation: ReaderDirectoryOperation): void => this.ports.publishBookmarks({ action: operation.action,
        book: operation.book, generation: operation.generation, requestedCount: operation.requestedCount,
        confirmedCount: operation.confirmedCount, completion: operation.completion,
        canContinueOriginal: operation.canContinueOriginal, canDiscardOriginal: operation.canDiscardOriginal,
        recoveryAction: operation.recoveryAction, projection: operation.projection }),
      emitWriteAdmission: (enabled: boolean): void => this.publishBookmarkAdmission(enabled),
      failed: (error: Error): void => this.ports.diagnostic('bookmarkOperation', error), onSettled };
  }

  offlineBinding(owner: ReadingGatewayRuntime, session: RemoteReadingSession): ReadingOfflineBinding {
    const identity = this.bindingId(this.ports.scene());
    const current = (): boolean => {
      const scene = this.ports.scene();
      return this.acceptsBinding(scene, identity, owner) && scene.session === session;
    };
    const binding: ReadingOfflineBinding = { session, current, currentEntries: this.ports.currentEntries, emitEntries: this.ports.replaceEntries,
      emitOperation: (operation: ReadingOfflineOperation): void => this.publishOffline({ action: operation.action,
        controlReadback: operation.controlReadback,
        sourceId: operation.sourceId, bookId: operation.bookId, chapterIndex: operation.chapterIndex, generation: operation.generation,
        materialization: operation.materialization, materializationFailure: operation.materializationFailure,
        operationFailure: operation.operationFailure, canContinueOriginal: operation.canContinueOriginal,
        canDiscardOriginal: operation.canDiscardOriginal, recoveryAction: operation.recoveryAction,
        progress: operation.progress, projection: operation.projection }, operation.materialization === 'running'),
      onProgress: (progress: ReadingOfflineBookProgress, finished: boolean): void => {
        if (finished && current()) this.ports.feedback(offlineDownloadFeedback(session, progress));
      }, failed: (error: Error): void => {
        if (!current() || !this.ports.scene().foreground) return;
        const hint = readingOfflineFailureHint(error);
        if (hint.length === 0) return;
        const operation = this.offlineOperation;
        if (operation?.recoveryAction !== undefined) {
          this.ports.diagnostic('offlineOperation', error);
          return;
        }
        if (operation?.projection.receipt.confirmation === 'unknown') {
          this.ports.feedback(operation.action === 'clear' ? '缓存清理结果尚未确认，请重试核对' : '下载结果尚未确认，请在目录中重试核对');
        } else if (operation?.action === 'clear') {
          this.ports.feedback(`缓存清理未完成：${hint}`);
        } else {
          this.ports.feedback(error.message === 'MANGA_DOWNLOAD_PAUSED_RESUME_REQUIRED' ? hint : `本章下载失败：${hint}`);
        }
        this.ports.diagnostic('offlineOperation', error);
      } };
    // A confirmed manga read failure belongs to the recovery surface, even after partial cleanup.
    // Keep the original clear/download failure on its own path.
    if (session.contentKind === 'manga') binding.readbackFailed = (error: Error): void => {
      const operation = this.offlineOperation;
      if (operation?.projection.receipt.confirmation === 'confirmed' && !operation.canContinueOriginal &&
        !operation.canDiscardOriginal && operation.sourceId === session.identity.sourceId && operation.bookId === session.identity.bookId) {
        this.ports.diagnostic('offlineOperation', error);
      } else binding.failed?.(error);
    };
    return binding;
  }

  deleteBookmarks(times: number[]): void {
    const { owner, book } = this.ports.scene();
    if (owner === undefined || book === undefined) return;
    const host = this.bookmarkHost(owner);
    if (host !== undefined) void host.deleteBookmarks(times, this.bookmarkBinding(owner, book));
  }

  createChapterStart(request: ReaderDirectoryChapterStartBookmarkRequest): void {
    const { owner, book } = this.ports.scene();
    if (owner === undefined || book === undefined || !this.ports.currentEntries().some(entry =>
      entry.index === request.chapterIndex && entry.title === request.chapterTitle)) return;
    const host = this.bookmarkHost(owner);
    if (host !== undefined) void host.createChapterStart(request.chapterIndex, this.bookmarkBinding(owner, book));
  }

  createCurrentPageBookmark(request: ReaderCurrentPageBookmarkRequest): void {
    const { owner, book } = this.ports.scene();
    const entry = this.ports.currentEntries().find(candidate => candidate.index === request.chapterIndex && candidate.title === request.chapterTitle);
    if (owner === undefined || book === undefined || entry?.bookmarks === undefined ||
      !Number.isSafeInteger(request.chapterOffset) || request.chapterOffset < 0) {
      request.onSettled?.(false);
      return;
    }
    const host = this.bookmarkHost(owner);
    if (host === undefined) {
      request.onSettled?.(false);
      return;
    }
    const binding = this.bookmarkBinding(owner, book, undefined, request.onSettled);
    void host.createPosition({ bookName: book.title, bookAuthor: book.author, chapterIndex: request.chapterIndex,
      chapterOffset: request.chapterOffset, chapterTitle: request.chapterTitle, bookText: request.bookText,
      positionScope: request.positionScope }, binding);
  }

  togglePageBookmark(request: ReaderPageBookmarkToggleRequest): void {
    const { owner, book } = this.ports.scene();
    const entry = this.ports.currentEntries().find(candidate => candidate.index === request.chapterIndex && candidate.title === request.chapterTitle);
    if (owner === undefined || book === undefined || entry?.bookmarks === undefined ||
      !Number.isSafeInteger(request.chapterOffset) || request.chapterOffset < 0 ||
      request.bookmarkTimes.length > 1) {
      request.onSettled?.(false);
      return;
    }
    const times: number[] = [];
    for (const time of request.bookmarkTimes) {
      if (!Number.isSafeInteger(time) || times.indexOf(time) >= 0) {
        request.onSettled?.(false); return;
      }
      const mark = entry.bookmarks.find(candidate => candidate.time === time);
      if (mark === undefined) {
        request.onSettled?.(false); return;
      }
      if (request.positionScope !== undefined && !readerBookmarkMatchesChapterVersion(mark, {
        sourceId: request.positionScope.sourceId,
        bookId: request.positionScope.bookId,
        chapterIndex: request.chapterIndex,
        bodyVersion: request.positionScope.bodyVersion,
        processingVersion: request.positionScope.processingVersion,
      })) {
        request.onSettled?.(false); return;
      }
      times.push(time);
    }
    const host = this.bookmarkHost(owner);
    if (host === undefined) { request.onSettled?.(false); return; }
    const binding = this.bookmarkBinding(owner, book, undefined, request.onSettled);
    if (times.length > 0) { void host.deleteBookmarks(times, binding); return; }
    void host.createPosition({ bookName: book.title, bookAuthor: book.author, chapterIndex: request.chapterIndex,
      chapterOffset: request.chapterOffset, chapterTitle: request.chapterTitle, bookText: request.bookText,
      positionScope: request.positionScope }, binding);
  }

  private feedbackCurrent(identity: string, bindingCurrent: () => boolean): boolean {
    const scene = this.ports.scene();
    return bindingCurrent() && scene.foreground && identity === this.presentationId(scene);
  }

  private recoveryFeedback(operation: ReaderDirectoryOperation | ReadingOfflineOperation | undefined,
    generation: number, kind: '书签' | '离线', confirmedMessage: string): void {
    if (operation === undefined || operation.generation !== generation || operation.recoveryAction !== undefined) return;
    const receipt = operation.projection.receipt;
    if (receipt.confirmation === 'unknown') {
      this.ports.feedback(operation.canContinueOriginal === true ?
        `${kind}操作仍未确认，可重新核对或继续原操作` : `${kind}操作仍未确认，请查看核对提示`);
    } else if (receipt.confirmation === 'confirmed') {
      if (receipt.readback !== 'failed') this.ports.feedback(confirmedMessage);
    } else this.ports.feedback(`${kind}操作未提交`);
  }

  reconcileBookmarks(generation: number, identity: string, continueOriginal: boolean): void {
    const scene = this.ports.scene();
    const { owner, book } = scene;
    if (owner === undefined || book === undefined || !this.acceptsRecoveryPresentation(scene, identity, owner)) return;
    const host = this.bookmarkHost(owner);
    if (host === undefined) return;
    const binding = this.bookmarkBinding(owner, book);
    const current = (): boolean => this.feedbackCurrent(identity, binding.current);
    const original = host.originalBookmarkRecovery();
    if (original?.generation === generation) {
      if (continueOriginal) {
        void host.discardOriginalBookmark(generation, original.identity, binding).then((discarded): void => {
          if (current()) this.ports.feedback(discarded ? '已清除阻塞的旧书签记录' : '未能清除旧书签记录，请重试');
        });
      } else {
        void host.reconcileOriginalBookmark(generation, original.identity, binding).then((result): void => {
          if (!current() || result === 'rejected') return;
          this.ports.feedback(result === 'confirmed' ? '原记录中的书签操作已确认，本次未再执行新操作。' :
            result === 'confirmedReadbackFailed' ? '书签操作已确认，当前书签读取失败，请重新打开目录。' :
            result === 'notDispatched' ? '原书签操作未执行。' : '这条书签记录尚未确认，可再次核对。');
        });
      }
      return;
    }
    const report = (): void => {
      if (!current()) return;
      const operation = host.snapshot();
      this.recoveryFeedback(operation, generation, '书签', operation?.completion === 'partial' ?
        '部分书签结果已确认，其余操作未继续' : '书签操作已确认');
    };
    const snapshot = host.snapshot();
    const discarding = continueOriginal && snapshot?.canContinueOriginal !== true && snapshot?.canDiscardOriginal === true;
    const attempt = continueOriginal ?
      (discarding ? host.discardBlockedBookmark(generation, binding) : host.continueOriginal(generation, binding)) :
      host.reconcile(generation, binding);
    void attempt.then((admitted: boolean): void => {
      if (!admitted) return;
      if (discarding && host.snapshot() === undefined) {
        if (binding.current()) this.ports.publishBookmarks(undefined);
        if (current()) this.ports.feedback('已清除阻塞的旧书签记录');
      } else report();
    }, report);
  }

  reconcileOffline(generation: number, identity: string, continueOriginal: boolean): void {
    const scene = this.ports.scene();
    const { owner, session } = scene;
    if (owner === undefined || session === undefined || !this.acceptsRecoveryPresentation(scene, identity, owner)) return;
    const host = this.offlineHost(owner);
    if (host === undefined) return;
    const binding = this.offlineBinding(owner, session);
    const report = (): void => {
      if (!this.feedbackCurrent(identity, binding.current)) return;
      const operation = host.snapshot();
      this.recoveryFeedback(operation, generation, '离线', operation?.materialization === 'failed' ?
        '离线操作已确认，缓存清理尚未完成' : '离线操作已确认');
    };
    const snapshot = host.snapshot();
    if (session.contentKind === 'manga' && !continueOriginal && snapshot?.projection.receipt.confirmation === 'confirmed' &&
      !snapshot.canContinueOriginal && !snapshot.canDiscardOriginal) {
      // Receipt and busy state survive a temporary background transition.
      // feedbackCurrent still requires the foreground for a returned message.
      binding.current = this.sameDownloadPresentation(scene, owner, session);
    }
    const discarding = continueOriginal && snapshot?.canContinueOriginal !== true && snapshot?.canDiscardOriginal === true;
    const attempt = continueOriginal ?
      (discarding ? host.discardBlockedClear(generation, binding) : host.continueOriginal(generation, binding)) :
      host.reconcile(generation, binding);
    void attempt.then((admitted: boolean): void => {
      if (!admitted) return;
      if (discarding && host.snapshot() === undefined) {
        if (binding.current()) this.publishOffline(undefined, host.busy());
        if (this.feedbackCurrent(identity, binding.current)) this.ports.feedback('已清除阻塞的旧离线清理记录');
      } else report();
    }, report);
  }

  loadDirectory(): void {
    const { owner, book, session, reading } = this.ports.scene();
    if (owner === undefined || book === undefined) return;
    if (session?.contentKind === 'manga') this.ports.refreshMangaDirectory(!reading);
    const directory = this.bookmarkHost(owner);
    if (directory !== undefined) void directory.load(this.bookmarkBinding(owner, book)).catch((): void => {});
    const offline = this.offlineHost(owner);
    if (offline !== undefined && session !== undefined) void offline.load(this.offlineBinding(owner, session)).catch((): void => {});
  }

  loadControlBookmarks(sourceId: string, bookId: string, isRequestCurrent: () => boolean): Promise<void> {
    const { owner, book, reading } = this.ports.scene();
    if (owner === undefined || book === undefined || book.sourceId !== sourceId || book.bookId !== bookId ||
      !reading || !isRequestCurrent()) return Promise.reject(new Error('Bookmark projection session superseded'));
    const host = this.bookmarkHost(owner);
    if (host === undefined) return Promise.reject(new Error('Bookmark projection Runtime retired'));
    return host.load(this.bookmarkBinding(owner, book, isRequestCurrent));
  }

  clearOffline(): void {
    const { owner, session, mount } = this.ports.scene();
    if (owner === undefined || session === undefined) return;
    const host = this.offlineHost(owner);
    if (host === undefined) return;
    const binding = this.offlineBinding(owner, session);
    void host.clearBook(binding).catch((error: Error): void => {
      if (binding.current()) this.ports.feedback(readingOfflineFailureHint(error) || '缓存清理未完成，请重试');
      this.ports.diagnostic('offlineOperation', error);
    }).finally((): void => {
      const scene = this.ports.scene();
      // The initiating directory can leave while the Runtime settles its receipt.
      if (!scene.retired && scene.owner === owner && scene.mount === mount && this.ports.ownsRuntime(owner)) {
        this.publishOffline(host.snapshot(), host.busy());
      }
    });
  }

  cleanupRetiredSource(sourceId: string, bookId: string): void {
    const { owner } = this.ports.scene();
    if (owner === undefined || !this.ports.ownsRuntime(owner)) return;
    void this.offlineHost(owner)?.cleanupRetiredSource({ sourceId, bookId })
      .catch((error: Error): void => this.ports.diagnostic('sourceCleanup', error));
  }

  recovery(bookmarks: ReaderDirectoryOperation | undefined,
    offline: ReadingOfflineOperation | undefined, _revision: number = 0): ReadingDirectoryRecovery {
    // The observed revision publishes changes owned by the global intent lane.
    const scene = this.ports.scene();
    return scene.book === undefined ? EMPTY_READING_DIRECTORY_RECOVERY :
      readingDirectoryRecovery(this.presentationId(scene), scene.book, bookmarks, offline, scene.bookmarkWriteEnabled === true,
        scene.owner === undefined ? undefined : ReaderDirectoryHost.currentForRuntime(scene.owner)?.blockingBookmarkBook(),
        scene.owner === undefined ? undefined : ReaderDirectoryHost.currentForRuntime(scene.owner)?.originalBookmarkRecovery());
  }

  bookmarkMessage(operation: ReaderDirectoryOperation | undefined): string {
    // The original write may remain unknown after a successful canonical list
    // read. Its recovery notice is independent from a list-loading error.
    return operation?.projection.receipt.fact === 'confirmedRefreshFailed' ?
      this.recovery(operation, undefined).bookmarks.message : '';
  }
}

function offlineDownloadFeedback(session: RemoteReadingSession, progress: ReadingOfflineBookProgress): string {
  const total = progress.totalChapters;
  if (progress.completedChapters === total) return `全部 ${total} 章下载完成`;
  let message = `下载结果：已完成 ${progress.completedChapters}/${total} 章`;
  if (progress.cachedChapters > 0) message += `，另有 ${progress.cachedChapters} 章正文已缓存`;
  if (progress.failedChapters > 0) {
    message += `，${progress.failedChapters} 章失败`;
    if (progress.firstFailure !== undefined) {
      const title = session.entries.find(entry => entry.index === progress.firstFailure?.chapterIndex)?.title.trim();
      const label = title === undefined || title.length === 0 ? `目录第 ${progress.firstFailure.chapterIndex + 1} 项` :
        (title.length > 32 ? `${title.slice(0, 32)}…` : title);
      message += `（${label}：${progress.firstFailure.reason}）`;
    }
  } else message += '，其余章节尚未完成';
  return message;
}
