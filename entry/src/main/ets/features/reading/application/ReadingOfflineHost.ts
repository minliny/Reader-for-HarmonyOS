import type { CacheClearOperationIntentStore, ReadingOperationPendingError } from './ReadingLegacyOperationDrain';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { readingDownloadsOf } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { ReadingOfflineGateway, type ReadingOfflineBookProgress } from './ReadingOfflineGateway';
import type { ReadingDownloadCoordinatorPort, ReadingDownloadExpectedChapter, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import { mergeReadingDownloadStates } from './RemoteReadingEvidence';
import { MangaDownloadActionsGateway } from '../../manga/application/MangaDownloadActionsGateway';
import type { MangaDownloadAction, MangaDownloadActionId, MangaDownloadOperation, MangaDownloadChapterStatus, MangaDownloadSnapshot, MangaDownloadDeleteOutcome } from '../../../common/MangaDownloadContracts';

interface MangaChapterUpdate {
  identity: RemoteReadingIdentity;
  chapterIndex: number;
  current: boolean;
  settled: Promise<void>;
}

export interface ReadingOfflineOperation {
  action: 'chapter' | 'book' | 'clear';
  /** The first read after a queue control. A later reconciliation is an independent read. */
  controlReadback?: MangaDownloadOperation;
  sourceId: string;
  bookId: string;
  chapterIndex?: number;
  generation: number;
  /** Queue/cache ACK is distinct from Host image materialization/cleanup. */
  materialization: 'idle' | 'running' | 'succeeded' | 'failed' | 'retired';
  materializationFailure?: string;
  operationFailure?: string;
  canContinueOriginal?: boolean;
  canDiscardOriginal?: boolean;
  recoveryAction?: 'reconcile' | 'continue';
  /** A foreign fixed intent is a capacity fact, not this book's write ACK. */
  progress?: ReadingOfflineBookProgress;
  projection: PersistedReceiptProjection<LocalReadingTocEntry[]>;
}

export interface ReadingOfflineBinding {
  session: RemoteReadingSession;
  /** Exact session pointer/generation, navigation and entity admission. */
  current: () => boolean;
  currentEntries: () => LocalReadingTocEntry[];
  emitEntries: (entries: LocalReadingTocEntry[]) => void;
  emitOperation?: (operation: ReadingOfflineOperation) => void;
  onProgress?: (progress: ReadingOfflineBookProgress, finished: boolean) => void;
  failed?: (error: Error) => void;
  readbackFailed?: (error: Error) => void;
}

export interface ReadingMangaDownloadMenu {
  actions: MangaDownloadAction[];
  expectedChapters?: ReadingDownloadExpectedChapter[];
}

export interface ReadingOfflineDependencies {
  gateway: ReadingOfflineGateway;
  mangaActions?: MangaDownloadActionsGateway;
  ownsRuntime: () => boolean;
  deliveryFailed?: (error: Error) => void;
  coordinator?: ReadingDownloadCoordinatorPort;
  activationScope?: object;
}

/** Finite manual-download/cache-clear coordination. Core retains its real
 * durable queue and lease algorithm; this owner has one mutex, one progress
 * snapshot and one receipt, with no body store or generic retry machinery. */
export class ReadingOfflineHost {
  private static readonly retainedHosts: WeakMap<ReadingGatewayRuntime, ReadingOfflineHost> = new WeakMap();

  /** A recreated Index in the same Runtime shares accepted writes/mutex.
   * A lookup from an obsolete Runtime must not replace the current cache. */
  static forRuntime(runtime: ReadingGatewayRuntime, ownsRuntime: () => boolean,
    deliveryFailed?: (error: Error) => void, intents?: CacheClearOperationIntentStore): ReadingOfflineHost | undefined {
    let current = false;
    try { current = ownsRuntime(); } catch (_error) { return undefined; }
    if (!current) return undefined;
    let host = ReadingOfflineHost.retainedHosts.get(runtime);
    if (host !== undefined) return host;
    host = new ReadingOfflineHost({ gateway: new ReadingOfflineGateway(runtime, intents),
      mangaActions: new MangaDownloadActionsGateway(runtime), ownsRuntime, deliveryFailed,
      coordinator: readingDownloadsOf(runtime).getDownloadCoordinator(), activationScope: runtime });
    ReadingOfflineHost.retainedHosts.set(runtime, host);
    return host;
  }

  private readonly dependencies: ReadingOfflineDependencies;
  private active: boolean = false;
  /** One latest captured read intent may join accepted work after UI recreation.
   * It never becomes a mutation or obtains a fresh operation identity. */
  private pendingRead: { binding: ReadingOfflineBinding; resolve: () => void; reject: (error: Error) => void } | undefined;
  private generation: number = 0;
  private recoveryAttempt: number = 0;
  private readGeneration: number = 0;
  private operation: ReadingOfflineOperation | undefined;
  private mangaUpdate: MangaChapterUpdate | undefined;
  private mangaActionActive: boolean = false;

  constructor(dependencies: ReadingOfflineDependencies) {
    this.dependencies = dependencies;
    registerLibraryActivationCacheReset((): void => {
      this.dependencies.gateway.retireLiveClears?.();
      this.active = false;
      const pendingRead = this.pendingRead;
      this.pendingRead = undefined;
      this.operation = undefined;
      this.mangaUpdate = undefined;
      this.mangaActionActive = false;
      this.generation += 1;
      this.readGeneration += 1;
      pendingRead?.resolve();
    }, dependencies.activationScope ?? this);
  }
  busy(): boolean { return this.active || this.mangaActionActive; }
  snapshot(): ReadingOfflineOperation | undefined { return this.operation; }

  /** The queue and exact physical projection jointly admit download actions.
   * A remembered Completed receipt alone cannot certify retained bytes. */
  async loadMangaActions(chapterIndex: number | undefined, binding: ReadingOfflineBinding): Promise<ReadingMangaDownloadMenu | undefined> {
    if (binding.session.contentKind !== 'manga' || !this.admitted(binding)) return undefined;
    const gateway = this.dependencies.mangaActions;
    if (gateway === undefined) throw new Error('MANGA_DOWNLOAD_ACTIONS_HOST_REQUIRED');
    const current = (): boolean => this.admitted(binding);
    const snapshot = await gateway.snapshot(binding.session, current);
    const projection = await this.dependencies.gateway.loadProjection(binding.session, current);
    if (!current()) return undefined;
    this.deliver(binding, (): void => binding.emitEntries(mergeReadingDownloadStates(binding.currentEntries(), projection)));
    const byIndex: Map<number, LocalReadingTocEntry> = new Map();
    for (const entry of projection) byIndex.set(entry.index, entry);
    const presentation: MangaDownloadSnapshot = {
      chapters: snapshot.chapters.map((chapter): MangaDownloadChapterStatus => {
        const state = byIndex.get(chapter.chapterIndex)?.downloadState;
        if (chapter.state === 'completed' && (state === undefined || state === 'unknown')) {
          throw new Error('漫画下载状态需要重新读取，请重试');
        }
        return { chapterIndex: chapter.chapterIndex, chapter: chapter.chapter, manifestVersion: chapter.manifestVersion,
          state: state === undefined || state === 'unknown' ? chapter.state : state,
          attempts: chapter.attempts, maxAttempts: chapter.maxAttempts };
      }), retentions: snapshot.retentions, downloadChapters: snapshot.downloadChapters,
    };
    const actions = gateway.actions(presentation, chapterIndex, this.busy());
    const catalog = new Map(snapshot.chapters.map(row => [row.chapterIndex, row]));
    const expectedChapters: ReadingDownloadExpectedChapter[] = [];
    for (const entry of binding.session.entries) {
      if ((chapterIndex !== undefined && chapterIndex !== entry.index) || entry.navigable === false || !entry.url.trim()) continue;
      const row = catalog.get(entry.index);
      if (row?.chapter.chapterId !== entry.url) {
        return { actions: actions.filter(action => action.id !== 'releaseRetention' && action.id !== 'deleteDownloads') };
      }
      expectedChapters.push({ chapterIndex: entry.index, chapterId: entry.url, manifestVersion: row.manifestVersion ?? null });
    }
    return { actions, expectedChapters };
  }

  /** SourceSwitch post-commit cleanup of one captured old identity. Its Core
   * and physical-image effects have independent facts. No current reader
   * session, source cookie or desired-book inference participates. */
  async cleanupRetiredSource(identity: RemoteReadingIdentity, isCurrent?: () => boolean): Promise<void> {
    const current = (): boolean => { try { return this.dependencies.ownsRuntime() && (isCurrent?.() ?? true); } catch (_) { return false; } };
    if (!current()) throw new Error('retired source cleanup Runtime is no longer current');
    if (identity.sourceId.trim() === '' || identity.bookId.trim() === '') throw new Error('retired source cleanup requires exact book identity');
    if (this.active) throw new Error('offline operation is running');
    this.active = true; ++this.readGeneration; const generation = ++this.generation;
    const evidence = new ReaderWriteEvidence();
    this.operation = { action: 'clear', sourceId: identity.sourceId, bookId: identity.bookId, generation,
      materialization: 'running', projection: projectPersistedReceipt({ confirmation: 'undispatched', readback: 'idle', generation }) };
    try {
      await this.dependencies.gateway.clearBookIdentity(identity.sourceId, identity.bookId, current, evidence);
      this.operation.materialization = current() ? 'succeeded' : 'retired';
      this.updateReceipt(evidence, 'idle');
    } catch (error) {
      this.operation.materialization = current() ? 'failed' : 'retired';
      this.operation.operationFailure = (error as Error).message;
      if (evidence.confirmation() === 'confirmed' && (error as ReadingOperationPendingError).intent === undefined)
        this.operation.materializationFailure = (error as Error).message;
      this.updateReceipt(evidence, 'failed', (error as Error).message);
      throw error as Error;
    } finally { if (this.generation === generation) this.active = false; this.drainPendingRead(); }
  }

  async clearBook(binding: ReadingOfflineBinding): Promise<void> {
    if (binding.session.contentKind === 'manga') await this.prepareMangaMutation(binding);
    await this.write('clear', binding);
  }

  async prepareMangaMutation(_binding: ReadingOfflineBinding, _chapterIndex?: number): Promise<void> {
    const update = this.mangaUpdate;
    if (update === undefined) return;
    // A newer mutation retires the active manga update even when the chapter,
    // page or book changed, and waits for its own write to settle before the
    // successor can start. The retired write keeps only its own facts.
    update.current = false;
    await update.settled;
  }

  /** Manual queue controls act on the same process-owned download as the Download page. */
  async operateManga(action: MangaDownloadActionId, chapterIndex: number | undefined,
    binding: ReadingOfflineBinding, expectedChapters?: ReadingDownloadExpectedChapter[]): Promise<MangaDownloadDeleteOutcome | undefined> {
    if (binding.session.contentKind !== 'manga' || !this.admitted(binding)) return undefined;
    // The directory admits submissions and clear confirmation before entering this control path.
    if (action === 'downloadChapter' || action === 'downloadBook' || action === 'clearCache') return undefined;
    if (action === 'updateChapter' || action === 'releaseRetention' || action === 'deleteDownloads') {
      if (this.mangaActionActive) return undefined;
      const gateway = this.dependencies.mangaActions;
      if (gateway === undefined) throw new Error('MANGA_DOWNLOAD_ACTIONS_HOST_REQUIRED');
      if (action !== 'updateChapter' && expectedChapters === undefined) throw new Error('漫画下载状态需要重新读取，请重试');
      if (action === 'updateChapter' && (chapterIndex === undefined || !binding.session.entries.some(entry =>
        entry.index === chapterIndex && entry.navigable !== false && entry.url.trim().length > 0))) return undefined;
      this.mangaActionActive = true;
      const current = (): boolean => this.admitted(binding);
      try {
        await this.prepareMangaMutation(binding, chapterIndex);
        if (!current()) return undefined;
        if (action !== 'updateChapter') {
          const selectedIndexes = chapterIndex === undefined ? undefined : [chapterIndex];
          let chapterOutcomes: { removedIndexes: number[]; protectedIndexes: number[] } | undefined;
          const outcome = action === 'deleteDownloads' ? await gateway.deleteSelectedDownloads(binding.session,
            selectedIndexes, expectedChapters, current, (details): void => { chapterOutcomes = details; }) : undefined;
          const releaseSnapshot = action === 'releaseRetention'
            ? await gateway.releaseRetention(binding.session, chapterIndex, current, expectedChapters)
            : undefined;
          let notifyError: string | undefined;
          const shouldNotify = action === 'releaseRetention' ||
            (outcome !== undefined && (outcome.removedVersions > 0 ||
              (chapterIndex === undefined && outcome.protectedVersions > 0 && chapterOutcomes !== undefined)));
          if (shouldNotify) {
            const notifiedOutcome = outcome === undefined ? undefined : chapterOutcomes === undefined ? outcome : {
              removedVersions: outcome.removedVersions,
              protectedVersions: outcome.protectedVersions,
              removedIndexes: chapterOutcomes.removedIndexes,
              protectedIndexes: chapterOutcomes.protectedIndexes,
            };
            try {
              await this.dependencies.coordinator?.notifyMangaBookChanged?.({
                ...binding.session.book,
                ...binding.session.identity,
                contentKind: binding.session.contentKind,
                addedAt: 0,
              }, action, selectedIndexes, notifiedOutcome);
            } catch (error) {
              notifyError = error instanceof Error ? error.message : String(error);
            }
          }
          try {
            const entries = await this.dependencies.gateway.loadProjection(binding.session, current);
            if (current()) this.deliver(binding, (): void => binding.emitEntries(mergeReadingDownloadStates(binding.currentEntries(), entries)));
            const postError = releaseSnapshot?.refreshError ?? notifyError;
            if (postError !== undefined && current()) {
              this.publishConfirmedMangaRefreshFailure(binding, chapterIndex, postError);
            }
          } catch (refreshError) {
            if (current()) {
              const message = refreshError instanceof Error ? refreshError.message : String(refreshError);
              this.publishConfirmedMangaRefreshFailure(binding, chapterIndex, notifyError ?? message);
            }
          }
          return outcome;
        }
      } finally { this.mangaActionActive = false; }
      if (action === 'updateChapter' && chapterIndex !== undefined && current()) void this.write('chapter', binding, chapterIndex);
    } else {
      const coordinator = this.dependencies.coordinator;
      if (coordinator === undefined) throw new Error('READING_DOWNLOAD_COORDINATOR_REQUIRED');
      const entry = chapterIndex === undefined ? undefined : binding.session.entries.find(row => row.index === chapterIndex);
      if (chapterIndex !== undefined && (entry === undefined || entry.navigable === false || !entry.url.trim()))
        throw new Error('目录已变化，目标章节操作已停止，请重新读取目录');
      await coordinator.operate(action, {
        book: { ...binding.session.book, ...binding.session.identity, contentKind: binding.session.contentKind, addedAt: 0 },
        chapterIndexes: chapterIndex === undefined ? undefined : [chapterIndex],
        expectedChapters: entry === undefined ? undefined : [{ chapterIndex: entry.index, chapterId: entry.url }],
      });
      if (!this.admitted(binding)) return undefined;
      // The Runtime shares one retry across books. Only replace settled work or a read-only download retry.
      const prior = this.operation;
      await this.load({ ...binding, readbackFailed: (error: Error): void => {
        const replaceable = prior === undefined || (!this.busy() && prior.recoveryAction === undefined &&
          prior.materialization === 'succeeded' && (
            (prior.projection.receipt.fact === 'confirmedCurrent' && !prior.projection.facts.canRetry) ||
            (prior.action !== 'clear' && prior.projection.receipt.fact === 'confirmedRefreshFailed')));
        if (replaceable && this.operation === prior) this.publishConfirmedMangaRefreshFailure(binding, chapterIndex, error.message, action);
        else if (this.operation !== undefined && this.matches(this.operation, binding)) this.operation.controlReadback = action;
        binding.readbackFailed?.(error);
      } });
    }
    return undefined;
  }

  /** Finish previously requested image work only after exact Core confirmation.
   * Reading current availability never issues a new cache mutation. */
  async load(binding: ReadingOfflineBinding): Promise<void> {
    if (!this.admitted(binding)) return;
    if (this.active) {
      if (this.operation !== undefined && this.matches(this.operation, binding))
        this.deliver(binding, (): void => binding.emitOperation?.(this.operation!));
      return new Promise<void>((resolve, reject): void => {
        this.pendingRead?.resolve();
        this.pendingRead = { binding, resolve, reject };
      });
    }
    // A newer directory load owns the read and its feedback, even if the old retry returns late.
    if (this.operation?.recoveryAction === 'reconcile') {
      ++this.recoveryAttempt;
      this.operation.recoveryAction = undefined;
    }
    await this.loadCurrent(binding);
  }

  private async loadCurrent(binding: ReadingOfflineBinding): Promise<void> {
    try {
      await this.recoverClear(binding, false);
      if (this.active || !this.admitted(binding)) return;
      const read = ++this.readGeneration;
      const generation = this.generation;
      const current = (): boolean => this.admitted(binding) && !this.active &&
        generation === this.generation && read === this.readGeneration;
      await this.read(binding, current);
    } finally { this.drainPendingRead(); }
  }

  private drainPendingRead(): void {
    if (this.active || this.pendingRead === undefined) return;
    const pending = this.pendingRead;
    this.pendingRead = undefined;
    if (!this.admitted(pending.binding)) { pending.resolve(); return; }
    void this.load(pending.binding).then(pending.resolve, pending.reject);
  }

  async reconcile(generation: number, binding: ReadingOfflineBinding): Promise<boolean> {
    if (this.busy() || !this.admitted(binding) || this.operation?.generation !== generation ||
      this.operation.recoveryAction !== undefined || !this.matches(this.operation, binding) ||
      !this.operation.projection.facts.canRetry) return false;
    const attempt = ++this.recoveryAttempt;
    this.setRecoveryAction(generation, 'reconcile', binding);
    try { await this.loadCurrent(binding); return attempt === this.recoveryAttempt; }
    finally {
      if (attempt === this.recoveryAttempt) this.setRecoveryAction(generation, undefined, binding);
    }
  }

  async continueOriginal(generation: number, binding: ReadingOfflineBinding): Promise<boolean> {
    if (this.busy() || !this.admitted(binding) || this.operation?.generation !== generation ||
      this.operation.recoveryAction !== undefined || !this.matches(this.operation, binding) ||
      !this.operation.canContinueOriginal) return false;
    const attempt = ++this.recoveryAttempt;
    this.setRecoveryAction(generation, 'continue', binding);
    try {
      await this.recoverClear(binding, true);
      if (!this.active && this.admitted(binding)) await this.load(binding);
      return true;
    } finally {
      if (attempt === this.recoveryAttempt) this.setRecoveryAction(generation, undefined, binding);
      this.drainPendingRead();
    }
  }

  async discardBlockedClear(generation: number, binding: ReadingOfflineBinding): Promise<boolean> {
    if (this.busy() || !this.admitted(binding) || this.operation?.action !== 'clear' ||
      this.operation.generation !== generation || this.operation.recoveryAction !== undefined ||
      !this.matches(this.operation, binding) || this.operation.canDiscardOriginal !== true) return false;
    const attempt = ++this.recoveryAttempt;
    this.setRecoveryAction(generation, 'continue', binding);
    this.active = true;
    try {
      const pending = await this.dependencies.gateway.pendingClearOperation(binding.session.identity);
      if (pending === undefined || !await this.dependencies.gateway.discardBlockedClearOperation(pending)) {
        return false;
      }
      this.operation = undefined;
      await this.read(binding, (): boolean => this.admitted(binding)).catch((): void => {});
      return true;
    } catch (_error) {
      return false;
    } finally {
      if (attempt === this.recoveryAttempt) this.setRecoveryAction(generation, undefined, binding);
      this.active = false;
      this.drainPendingRead();
    }
  }

  private setRecoveryAction(generation: number, action: ReadingOfflineOperation['recoveryAction'],
    binding: ReadingOfflineBinding): void {
    if (this.operation === undefined || this.operation.generation !== generation) return;
    this.operation.recoveryAction = action;
    this.publish(binding);
  }

  private async recoverClear(binding: ReadingOfflineBinding, continueOriginal: boolean): Promise<void> {
    if (this.active || !this.admitted(binding)) return;
    this.active = true; const previous = this.operation !== undefined && this.matches(this.operation, binding) ? this.operation : undefined;
    const context = { sourceId: binding.session.identity.sourceId, bookId: binding.session.identity.bookId };
    const current = (): boolean => this.admitted(binding);
    try {
      const pending = await this.dependencies.gateway.pendingClearOperation(binding.session.identity);
      if (pending === undefined || (pending.params['scope'] !== 'book' && pending.params['scope'] !== 'chapter') ||
        pending.context.sourceId !== context.sourceId || pending.context.bookId !== context.bookId) return;
      const generation = previous?.generation ?? ++this.generation;
      try {
        const recovered = await this.dependencies.gateway.reconcileClearOperation(context, current, undefined, continueOriginal, binding.session.contentKind === 'manga');
        if (recovered === undefined) return;
        const imagesCompleted = recovered.imagesCompleted === true;
        this.operation = { action: 'clear', ...context, generation,
          materialization: imagesCompleted ? 'succeeded' : previous?.materialization ?? 'idle',
          materializationFailure: imagesCompleted ? undefined : previous?.materializationFailure, canContinueOriginal: recovered.needsImageConfirmation === true,
          recoveryAction: previous?.recoveryAction,
          projection: projectPersistedReceipt({ confirmation: 'confirmed', readback: 'idle', generation, canRetry: true,
            message: imagesCompleted ? '原清理已完成' : '原清理已核实，请确认是否清理当前图片缓存' }) };
        this.publish(binding);
      } catch (error) {
        const issue = error as ReadingOperationPendingError;
        const confirmed = issue.confirmed === true || previous?.projection.receipt.confirmation === 'confirmed';
        const canContinueOriginal = !confirmed && issue.blocked !== true;
        this.operation = { action: 'clear', ...context, generation, materialization: previous?.materialization ?? 'idle',
          materializationFailure: previous?.materializationFailure, operationFailure: issue.message,
          canContinueOriginal,
          canDiscardOriginal: !canContinueOriginal && (!confirmed || issue.blocked === true),
          recoveryAction: previous?.recoveryAction,
          projection: projectPersistedReceipt({ confirmation: confirmed ? 'confirmed' : 'unknown', readback: 'failed', generation,
            message: previous?.materializationFailure ?? issue.message, blockedReason: issue.blocked ? issue.message : undefined, refreshError: issue.message, canRetry: true, stale: true }) };
        this.publish(binding); this.deliver(binding, (): void => binding.failed?.(error as Error));
      }
    } catch (error) {
      const issue = error as ReadingOperationPendingError; const generation = previous?.generation ?? ++this.generation;
      this.operation = { action: 'clear', ...context, generation, materialization: previous?.materialization ?? 'idle',
        materializationFailure: previous?.materializationFailure, operationFailure: issue.message, canContinueOriginal: false,
        recoveryAction: previous?.recoveryAction,
        projection: projectPersistedReceipt({ confirmation: previous?.projection.receipt.confirmation ?? 'unknown',
          readback: 'failed', generation, canRetry: true, blockedReason: issue.message, message: issue.message,
          value: binding.currentEntries(), stale: true }) };
      this.publish(binding); this.deliver(binding, (): void => binding.failed?.(error as Error));
    } finally { this.active = false; }
  }

  private async write(action: 'clear' | 'chapter', binding: ReadingOfflineBinding, chapterIndex?: number): Promise<void> {
    if (this.active || this.mangaActionActive || !this.admitted(binding)) return;
    if (this.operation?.action === 'clear' && this.matches(this.operation, binding) &&
      this.operation.projection.receipt.confirmation === 'unknown') {
      this.deliver(binding, (): void => binding.failed?.(new Error('本书缓存清理仍需核对')));
      return;
    }
    this.active = true;
    ++this.readGeneration;
    const generation = ++this.generation;
    const captured: RemoteReadingSession = { ...binding.session, identity: { ...binding.session.identity },
      book: { ...binding.session.book }, entries: binding.session.entries.map(entry => ({ ...entry })) };
    const evidence = new ReaderWriteEvidence();
    let finish = (): void => {};
    const update: MangaChapterUpdate | undefined = action === 'chapter' && chapterIndex !== undefined ? {
      identity: captured.identity, chapterIndex, current: true, settled: new Promise<void>(resolve => { finish = resolve; }),
    } : undefined;
    this.mangaUpdate = update;
    const current = (): boolean => generation === this.generation && this.active && this.admitted(binding) && update?.current !== false;
    this.operation = { action, sourceId: captured.identity.sourceId, bookId: captured.identity.bookId,
      chapterIndex, generation, materialization: 'running', projection: projectPersistedReceipt({
        confirmation: 'undispatched', readback: 'idle', generation }) };
    this.publish(binding);
    if (update !== undefined) this.deliver(binding, (): void => binding.emitEntries(binding.currentEntries().map(entry =>
      entry.index !== update.chapterIndex || entry.navigable === false || entry.downloadState === 'completed' ?
        entry : { ...entry, downloadState: 'queued' })));
    const coordinator = this.dependencies.coordinator;
    const clearFence = action === 'clear' && this.dependencies.ownsRuntime()
      ? coordinator?.fenceBookClear?.({ ...captured.book, ...captured.identity, contentKind: captured.contentKind, addedAt: 0 })
      : undefined;
    let queueRevokedBeforeClear = false;
    try {
      let entries: LocalReadingTocEntry[];
      if (update !== undefined) {
        entries = await this.dependencies.gateway.updateMangaChapter(captured, update.chapterIndex, current, evidence);
      } else {
        if (clearFence === undefined) {
          // Legacy coordinator fallback without reversible fence: withdraw and clear
          // queue before deleting disk files, and report queue withdrawal on failure.
          await this.notifyCoordinatorBookCleared(captured);
          queueRevokedBeforeClear = true;
        }
        if (clearFence?.ready !== undefined) await clearFence.ready;
        if (!current()) throw new Error('操作已取消');
        await this.dependencies.gateway.clearBook(captured, current, evidence);
        if (clearFence !== undefined) await clearFence.commit();
        entries = captured.contentKind === 'manga' ? await this.dependencies.gateway.loadProjection(captured, current) :
          binding.currentEntries().map(entry => ({ ...entry, downloadState: 'missing' }));
      }
      if (this.operation?.generation !== generation) return;
      const superseded = update !== undefined && !update.current;
      this.operation.materialization = current() ? 'succeeded' : 'retired';
      this.updateReceipt(evidence, current() ? 'succeeded' : 'idle', undefined, current() ? entries : undefined);
      if (superseded) return;
      this.publish(binding);
      this.deliver(binding, (): void => binding.emitEntries(mergeReadingDownloadStates(binding.currentEntries(), entries)));
      if (action !== 'clear') {
        const progress = this.progress(captured, entries, this.operation.progress);
        this.operation.progress = progress;
        this.deliver(binding, (): void => binding.onProgress?.(progress, true));
      }
    } catch (error) {
      let reportedError = error as Error;
      if (action === 'clear') {
        if (clearFence !== undefined) {
          if (evidence.confirmation() === 'confirmed') {
            try {
              await clearFence.commit();
            } catch (notifyError) {
              console.warn('ReadingOfflineHost clearBook coordinator notification failed', notifyError);
            }
          } else if (evidence.confirmation() === 'undispatched') {
            clearFence.rollback();
          } else if (clearFence.markUnknown !== undefined) {
            try {
              await clearFence.markUnknown();
            } catch (settleError) {
              console.warn('ReadingOfflineHost clearBook unknown fence settle failed', settleError);
            }
          }
        } else if (queueRevokedBeforeClear && evidence.confirmation() !== 'confirmed') {
          reportedError = new Error(`${reportedError.message}；下载队列已撤销，请核对或重新选择章节`);
        }
      }
      if (this.operation?.generation !== generation) return;
      const superseded = update !== undefined && !update.current;
      this.operation.materialization = current() ? 'failed' : 'retired';
      if (!superseded) this.operation.operationFailure = reportedError.message;
      if (evidence.confirmation() === 'confirmed' && (error as ReadingOperationPendingError).intent === undefined)
        this.operation.materializationFailure = reportedError.message;
      this.updateReceipt(evidence, 'failed', reportedError.message);
      if (!superseded) {
        this.publish(binding);
        this.deliver(binding, (): void => binding.failed?.(reportedError));
      }
      // Fresh canonical availability preserves cached bodies and partial
      // results; never flatten the whole requested range to failed/missing.
      if (current()) await this.read(binding, current);
    } finally {
      if (this.mangaUpdate === update) this.mangaUpdate = undefined;
      if (generation === this.generation) this.active = false;
      finish();
      this.drainPendingRead();
    }
  }

  private async read(binding: ReadingOfflineBinding, current: () => boolean): Promise<void> {
    if (!current()) return;
    const operation = this.operation;
    if (operation !== undefined && this.matches(operation, binding)) {
      // Only the current presentation is reading. Keep the last settled receipt if it retires.
      const projection = projectPersistedReceipt<LocalReadingTocEntry[]>({ confirmation: operation.projection.receipt.confirmation,
        readback: 'reading', generation: operation.generation, message: operation.materializationFailure ?? operation.operationFailure, blockedReason: operation.projection.facts.blockedReason });
      this.deliver(binding, (): void => binding.emitOperation?.({ ...operation, projection }));
    }
    try {
      const entries = await this.dependencies.gateway.loadDirectoryProjection(binding.session, current);
      if (!current()) return;
      this.deliver(binding, (): void => binding.emitEntries(mergeReadingDownloadStates(binding.currentEntries(), entries)));
      if (operation !== undefined && this.operation === operation && this.matches(operation, binding)) {
        operation.controlReadback = undefined;
        const effectiveReadback = operation.canDiscardOriginal === true ? 'failed' : 'succeeded';
        operation.projection = projectPersistedReceipt({ confirmation: operation.projection.receipt.confirmation,
          readback: effectiveReadback, generation: operation.generation, value: entries,
          message: operation.materializationFailure ?? operation.operationFailure, blockedReason: operation.projection.facts.blockedReason,
          canRetry: operation.projection.receipt.confirmation === 'unknown' || operation.materialization === 'failed' || operation.canContinueOriginal === true || operation.canDiscardOriginal === true });
        if (operation.action !== 'clear') operation.progress = this.progress(binding.session, entries, operation.progress);
        this.publish(binding);
      }
    } catch (error) {
      if (!current()) return;
      // Only this read's control may claim the notification, including on a retained clear result.
      if (operation !== undefined && this.operation === operation && this.matches(operation, binding)) operation.controlReadback = undefined;
      if (binding.readbackFailed !== undefined) this.deliver(binding, (): void => binding.readbackFailed?.(error as Error));
      if (operation !== undefined && this.operation === operation && this.matches(operation, binding)) {
        operation.projection = projectPersistedReceipt({ confirmation: operation.projection.receipt.confirmation,
          readback: 'failed', generation: operation.generation, refreshError: (error as Error).message, message: operation.materializationFailure ?? operation.operationFailure ?? (error as Error).message, blockedReason: operation.projection.facts.blockedReason, canRetry: true });
        this.publish(binding);
      }
      if (binding.readbackFailed === undefined) this.deliver(binding, (): void => binding.failed?.(error as Error));
    }
  }

  private progress(session: RemoteReadingSession, entries: LocalReadingTocEntry[], previous?: ReadingOfflineBookProgress): ReadingOfflineBookProgress {
    return { processedChapters: previous?.processedChapters ?? 0,
      totalChapters: session.entries.filter(entry => entry.navigable !== false && entry.url.trim().length > 0).length,
      completedChapters: entries.filter(entry => entry.navigable !== false && entry.downloadState === 'completed').length,
      cachedChapters: entries.filter(entry => entry.navigable !== false && entry.downloadState === 'cached').length,
      // A readable cached body and a failed image/materialization step overlap.
      // Canonical row availability cannot erase the same operation's failures.
      failedChapters: Math.max(previous?.failedChapters ?? 0,
        entries.filter(entry => entry.navigable !== false && entry.downloadState === 'failed').length),
      firstFailure: previous?.firstFailure, entries };
  }

  private updateReceipt(evidence: ReaderWriteEvidence, readback: 'idle' | 'reading' | 'failed' | 'succeeded',
    message?: string, value?: LocalReadingTocEntry[]): void {
    if (this.operation === undefined) return;
    this.operation.projection = projectPersistedReceipt({ confirmation: evidence.confirmation(), readback,
      generation: this.operation.generation, value, refreshError: message, message: this.operation.materializationFailure ?? this.operation.operationFailure ?? message,
      canRetry: readback !== 'reading' && (readback === 'failed' || evidence.confirmation() === 'unknown'), stale: readback === 'failed' });
  }
  private publishConfirmedMangaRefreshFailure(
    binding: ReadingOfflineBinding,
    chapterIndex: number | undefined,
    message: string,
    controlReadback?: MangaDownloadOperation,
  ): void {
    const generation = ++this.generation;
    this.operation = {
      action: chapterIndex !== undefined ? 'chapter' : 'book',
      controlReadback,
      sourceId: binding.session.identity.sourceId,
      bookId: binding.session.identity.bookId,
      chapterIndex,
      generation,
      materialization: 'succeeded',
      projection: projectPersistedReceipt({
        confirmation: 'confirmed',
        readback: 'failed',
        generation,
        value: binding.currentEntries(),
        refreshError: message,
        message,
        canRetry: true,
        stale: true,
      }),
    };
    this.publish(binding);
  }

  private async notifyCoordinatorBookCleared(captured: RemoteReadingSession): Promise<void> {
    if (!this.dependencies.ownsRuntime()) return;
    // ReadingOfflineGateway.clearBook / Core cache.clear return void without protectedVersions;
    // real protectedVersions flows through operateManga('deleteDownloads', ...).
    await this.dependencies.coordinator?.notifyMangaBookChanged?.(
      { ...captured.book, ...captured.identity, contentKind: captured.contentKind, addedAt: 0 },
      'deleteDownloads',
      undefined,
      { removedVersions: 1, protectedVersions: 0 },
    );
  }

  private matches(operation: ReadingOfflineOperation, binding: ReadingOfflineBinding): boolean {
    return operation.sourceId === binding.session.identity.sourceId && operation.bookId === binding.session.identity.bookId;
  }
  private admitted(binding: ReadingOfflineBinding): boolean {
    try { return this.dependencies.ownsRuntime() && binding.current(); } catch (_error) { return false; }
  }
  private publish(binding: ReadingOfflineBinding): void {
    const operation = this.operation;
    if (operation !== undefined) this.deliver(binding, (): void => binding.emitOperation?.(operation));
  }
  private deliver(binding: ReadingOfflineBinding, callback: () => void): void {
    if (!this.admitted(binding)) return;
    try { callback(); } catch (error) {
      try { this.dependencies.deliveryFailed?.(error as Error); } catch (_reportError) { /* UI-only reporting cannot change write facts. */ }
    }
  }
}
