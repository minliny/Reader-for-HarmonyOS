import { readingChapterLayoutMap, prepareReadingChapterLayoutMap } from './ReadingSurfaceLayoutMap';
import type { ReadingParagraphBoundaryMode } from './ReadingParagraphProjection';
import { readingSessionDocuments } from './ReadingSessionDocuments';
import { readingChapterMatchesDirectoryProof } from './ReadingChapterOpening';
import { extendReadingParagraphWindow, readReadingDocumentWindow, type ReadingDocumentWindow, type ReadingParagraphWindowDirection } from './ReadingDocumentWindow';
import { BookRequestNotDispatchedError, type BookRequestPriority, type BookRequestOptions } from '../../../app/BookRequestScheduler';
import { readReadingCatalog, readReadingEntrySnapshot, qualifyReadingEntryWindow, type ReadingEntrySnapshot } from './ReadingEntrySnapshot';
import { appendReadingSelectionContext, captureRemotePositionContext, encodeRemotePositionContext, decodeRemotePositionMigration, decodeRemotePositionScope, type RemoteReadingPositionScope, type RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import { diagnosticCodeOf } from '../../../app/LogPrivacy';
import type { JsonObject, RequestOptions, ReaderCoreResultEvent } from '@reader/core-harmony';
import { errorMessageOf } from '../../../common/ErrorMessage';
import {
  LocalReadingFlowGateway,
  type LocalReadingAnchor,
  type LocalReadingChapter,
  type LocalReadingContentMetrics,
  type LocalReadingDownloadState,
  type LocalReadingLayout,
  type LocalReadingProgress,
  type LocalReadingProgressState,
  type LocalReadingProgressUpdate,
  type LocalReadingResolvedLocation,
  type LocalReadingToc,
  type LocalReadingTocEntry,
} from './LocalReadingFlowGateway';
import {
  RemoteReadingFlowGateway,
  type RemoteReadingSession,
  type RemoteReadingBookSeed,
} from './RemoteReadingFlowGateway';
import { hasKnownReadingImageGeometry, type ReadingSessionChapter, type ReadingSessionImage } from './ReadingChapterWindow';
import { materializeReadingDocument } from './ReadingDocumentProjection';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { readingSessionProgressOwner, ReadingSessionProgressOwner, type ReadingSessionProgressAccess, type ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';
import type { image } from '@kit.ImageKit';
import { canAppendRemoteReadingCatalog, sameRemoteSessionEvidence, preparedRemoteChapterMatches, preparedRemoteChapterPositionMatches } from './RemoteReadingEvidence';
import { classifyRemoteReadingCommandFailure, readCacheBookStatus, RemoteReadingGatewayError } from '../../../common/reading/RemoteReadingContract';
import type {
  ReadingContentSearchCacheScope,
  ReadingContentSearchPage,
  ReadingContentSearchResult,
  ReadingSessionCommittedProgress,
  ReadingSessionOpenIntent,
  ReadingSessionSource,
} from './ReadingSessionContracts';

export type {
  ReadingContentSearchCacheScope,
  ReadingContentSearchPage,
  ReadingContentSearchResult,
  ReadingSessionCommittedProgress,
  ReadingSessionOpenIntent,
  ReadingSessionSource,
} from './ReadingSessionContracts';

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

export class ReadingSessionFlowGateway implements ReadingInitialEntryGateway {
  /** Mount first; acquisition and transaction admission belong to this flow.
   * Every awaited result checks the same selection/lifecycle intent before it
   * can publish a remote session or install a gateway in the visible reader.
   */
  static async open(intent: ReadingSessionOpenIntent, runtime: ReadingGatewayRuntime): Promise<ReadingSessionFlowGateway | undefined> {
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
        if (seed === undefined || seed.sourceId !== intent.sourceId || seed.bookId !== intent.bookId)
          throw new Error('READING_SESSION_IDENTITY_UNAVAILABLE');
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
      if (session !== undefined && (session.identity.sourceId !== intent.sourceId || session.identity.bookId !== intent.bookId))
        throw new Error('READING_SESSION_IDENTITY_MISMATCH');
      source = { kind: 'remote', session, seed: intent.remoteBookSeed, onSessionReady: intent.onRemoteSessionReady };
      if (session !== undefined) intent.onRemoteSessionReady(session);
      if (backgroundRefresh !== undefined) {
        void backgroundRefresh.then((refreshed: RemoteReadingSession): void => {
          if (!intent.isCurrent() || source.kind !== 'remote' || source.session === refreshed) return;
          if (refreshed.identity.sourceId !== intent.sourceId || refreshed.identity.bookId !== intent.bookId) return;
          source.session = refreshed;
          source.onSessionReady?.(refreshed);
        }, (): void => {});
      }
      if (!intent.isCurrent()) return undefined;
    }
    const deferTransaction = source.kind === 'remote' && intent.hasPreparedEntry !== true &&
      intent.sourceSwitchTransactionId === undefined &&
      runtime.supportsCoreCapability?.('reading.entry.snapshot.v1') === true;
    const transactionId = intent.sourceSwitchTransactionId ?? (source.kind === 'local' || deferTransaction ? undefined :
      await intent.resolveSourceSwitchTransactionId(intent.sourceId, intent.bookId));
    if (!intent.isCurrent()) return undefined;
    const gateway = new ReadingSessionFlowGateway(intent.sourceId, intent.bookId, source, runtime, transactionId);
    if (backgroundGate !== undefined) {
      const gate = backgroundGate;
      gateway.onInitialChapterSettled = (): void => { gate.settled = true; };
    }
    if (deferTransaction) gateway.pendingSourceSwitchResolver = async (): Promise<string | undefined> => {
      if (!intent.isCurrent()) throw new Error('reading source-switch admission cancelled');
      const resolved = await intent.resolveSourceSwitchTransactionId(intent.sourceId, intent.bookId);
      if (!intent.isCurrent()) throw new Error('reading source-switch admission cancelled');
      return resolved;
    };
    return gateway;
  }

  private readonly sourceId: string;
  private readonly bookId: string;
  private readonly source: ReadingSessionSource;
  private readonly runtimeOwner: ReadingGatewayRuntime;
  private readonly local: LocalReadingFlowGateway;
  private readonly remote: RemoteReadingFlowGateway;
  private sourceSwitchReceipt: ReadingSourceSwitchReceipt = { transactionId: undefined };
  private get sourceSwitchTransactionId(): string | undefined { return this.sourceSwitchReceipt.transactionId; }
  private set sourceSwitchTransactionId(value: string | undefined) { this.sourceSwitchReceipt.transactionId = value; }
  private pendingSourceSwitchResolver: (() => Promise<string | undefined>) | undefined;
  private sourceSwitchResolution: Promise<string | undefined> | undefined;
  private preparedChapterConsumed: boolean = false;
  private initialChapterSettled: boolean = false;
  private onInitialChapterSettled: (() => void) | undefined = undefined;
  private progressOwner: ReadingSessionProgressOwner;
  private retainedEntrySnapshot: ReadingEntrySnapshot | undefined;
  private resumeOnlyEntryScope: RemoteReadingPositionScope | undefined;

  constructor(
    sourceId: string,
    bookId: string,
    source: ReadingSessionSource,
    runtimeOwner: ReadingGatewayRuntime,
    sourceSwitchTransactionId: string | undefined = undefined,
  ) {
    requireNonBlank(sourceId, 'sourceId');
    requireNonBlank(bookId, 'bookId');
    if ((source.kind === 'local') !== (sourceId === 'local')) {
      throw new Error('reading session source kind does not match sourceId');
    }
    if (source.kind === 'remote' && source.session !== undefined &&
      (source.session.identity.sourceId !== sourceId || source.session.identity.bookId !== bookId)) {
      throw new Error('remote reading session identity mismatch');
    }
    if (sourceSwitchTransactionId !== undefined) {
      requireNonBlank(sourceSwitchTransactionId, 'sourceSwitchTransactionId');
      if (source.kind !== 'remote') {
        throw new Error('local reading session cannot finalize a source switch');
      }
    }
    this.sourceId = sourceId;
    this.bookId = bookId;
    this.source = source;
    this.runtimeOwner = runtimeOwner;
    this.local = new LocalReadingFlowGateway(runtimeOwner);
    this.remote = new RemoteReadingFlowGateway(runtimeOwner);
    this.sourceSwitchTransactionId = sourceSwitchTransactionId;
    // The existing serial lane retains only the small local gateway (runtime +
    // promise tail), never this session's catalog, prepared body or images.
    const lane = this.local;
    this.progressOwner = readingSessionProgressOwner(runtimeOwner, sourceId, bookId,
      (operation: () => Promise<void>): Promise<void> => lane.runProgressCommitSerial(operation));
    const ordinaryAccess = this.progressAccess();
    const receipt = this.sourceSwitchReceipt;
    void this.progressOwner.restore((transactionId?: string): ReadingSessionProgressAccess =>
      transactionId === undefined ? ordinaryAccess :
        sourceCanonicalProgressAccess(runtimeOwner, sourceId, bookId, receipt, transactionId)).catch((): void => {});
  }

  /** A cached document is usable before an optional remote fetch session exists. */
  async loadEntrySnapshot(chapterIndex: number | undefined, isCurrent: () => boolean,
    positionContext?: RemoteReadingPositionContext, windowMode?: ReadingParagraphBoundaryMode,
    knownDownloadState?: LocalReadingDownloadState): Promise<ReadingEntrySnapshot | undefined> {
    if (this.hasPendingSourceSwitch()) return undefined;
    await this.progressOwner.restorePendingState().catch((): void => {});
    const pending = chapterIndex === undefined ? this.progressOwner.pendingProgress() : undefined;
    if (pending?.kind === 'restored') chapterIndex = pending.progress.chapterIndex;
    let snapshot = await readReadingEntrySnapshot(this.runtimeOwner, this.sourceId, this.bookId,
      chapterIndex, isCurrent, positionContext, windowMode === undefined ? undefined : 8192, knownDownloadState);
    if (snapshot === undefined) {
      // Missing includes sourceSwitchPending. Resolve the original transaction
      // before any catalog/session fallback can select or persist its target.
      await this.ensureSourceSwitchAdmission(isCurrent);
      return undefined;
    }
    if (snapshot.chapter.sourceCorrectionRequired === true) {
      if (this.runtimeOwner.allowSourceContentCorrection === false) return undefined;
      snapshot = await this.repairEntrySourceCorrection(snapshot, isCurrent, positionContext,
        windowMode === undefined ? undefined : 8192);
    }
    if (snapshot !== undefined && windowMode !== undefined) {
      const qualified = qualifyReadingEntryWindow(snapshot, windowMode);
      if (qualified === undefined) {
        const original = snapshot;
        // A giant paragraph needs its original context, not a second whole
        // chapter RPC. Keep entry progress/navigation from the one snapshot.
        const chapter = await extendReadingParagraphWindow(this.runtimeOwner, original.chapter,
          original.requestedScalar ?? 0, 'after', windowMode,
          (): boolean => original.isCurrent() && isCurrent() && !this.hasPendingSourceSwitch(), false);
        snapshot = { ...original, chapter };
      } else snapshot = qualified;
    }
    if (snapshot !== undefined && snapshot.isCurrent() && isCurrent()) {
      if (pending?.kind === 'restored' && pending.progress.chapterIndex === snapshot.chapter.chapterIndex &&
        pending.progress.bodyVersion === snapshot.chapter.bodyVersion &&
        pending.progress.processingVersion === snapshot.chapter.processingVersion)
        snapshot = { ...snapshot, progress: pending };
      // Core checked this exact book's pending transaction in the same entry
      // snapshot. Its mutation/selection guard is the admission proof; no
      // preceding whole pending-list RPC is needed for this ordinary entry.
      this.pendingSourceSwitchResolver = undefined;
      this.retainedEntrySnapshot = snapshot;
      if (snapshot.resumeOnly === true) this.resumeOnlyEntryScope = {
        sourceId: this.sourceId, bookId: this.bookId, chapterIndex: snapshot.chapter.chapterIndex,
        bodyVersion: snapshot.chapter.bodyVersion as string, processingVersion: snapshot.chapter.processingVersion as string };
      const navigation = snapshot.navigation;
      this.configureDocuments(navigation === undefined ?
        [{ index: snapshot.chapter.chapterIndex, title: snapshot.chapter.chapterTitle, downloadState: 'unknown', navigable: snapshot.resumeOnly !== true }] :
        [...navigation.before, navigation.current, ...navigation.after]);
      readingSessionDocuments(this.runtimeOwner).admit(snapshot.chapter, true);
    }
    return snapshot;
  }

  private async repairEntrySourceCorrection(snapshot: ReadingEntrySnapshot, isCurrent: () => boolean,
    positionContext?: RemoteReadingPositionContext, windowScalarLimit?: number): Promise<ReadingEntrySnapshot> {
    const chapter = snapshot.chapter;
    if (chapter.bodyVersion === undefined || chapter.processingVersion === undefined)
      throw new Error('source correction requires the original content scope');
    const original = captureRemotePositionContext(positionContext);
    const captured: RemoteReadingPositionContext = original?.bodyVersion !== undefined ? original : {
      bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion, anchors: [],
      ...(original?.directoryTargetProof === undefined ? {} : { directoryTargetProof: original.directoryTargetProof }) };
    let repaired: JsonObject | undefined;
    // A source correction has no HTTP input. Earlier progress writes finish
    // before Core captures all durable positions; later writes use the receipt.
    await this.runProgressCommitSerial(async (): Promise<void> => {
      if (!isCurrent()) throw new Error('source correction was cancelled');
      const result = await this.runtimeOwner.request('chapter.content', {
        sourceId: this.sourceId, bookId: this.bookId, chapterIndex: chapter.chapterIndex,
        upgradeCachedContent: true, positionContext: encodeRemotePositionContext(captured),
        ...(captured.directoryTargetProof === undefined ? {} : { directoryTargetProof: captured.directoryTargetProof }),
      }, { shouldCancel: (): boolean => !isCurrent() });
      repaired = result.data;
    });
    if (!isCurrent() || repaired === undefined) throw new Error('source correction was cancelled');
    const data: JsonObject = repaired;
    if (data['sourceId'] !== this.sourceId || data['bookId'] !== this.bookId ||
      typeof data['bodyVersion'] !== 'string' || typeof data['processingVersion'] !== 'string')
      throw new Error('source correction identity mismatch');
    const bodyVersion = data['bodyVersion'] as string, processingVersion = data['processingVersion'] as string;
    const migration = decodeRemotePositionMigration(data['positionMigration'], this.sourceId, this.bookId,
      bodyVersion, processingVersion, captured);
    const nextContext: RemoteReadingPositionContext | undefined = positionContext === undefined ? undefined : {
      bodyVersion, processingVersion, ...(captured.directoryTargetProof === undefined ? {} : { directoryTargetProof: captured.directoryTargetProof }), anchors: migration?.anchors.map((anchor) => ({ id: anchor.id, offset: anchor.offset })) ?? captured.anchors };
    const fresh = await readReadingEntrySnapshot(this.runtimeOwner, this.sourceId, this.bookId,
      snapshot.resumeOnly === true ? undefined : chapter.chapterIndex, isCurrent,
      snapshot.resumeOnly === true ? undefined : nextContext, windowScalarLimit);
    if (fresh === undefined || fresh.chapter.sourceCorrectionRequired === true ||
      fresh.chapter.chapterIndex !== chapter.chapterIndex || (snapshot.resumeOnly === true && fresh.resumeOnly !== true) ||
      fresh.chapter.bodyVersion !== bodyVersion || fresh.chapter.processingVersion !== processingVersion)
      throw new Error('source correction publication changed before display');
    return { ...fresh, chapter: { ...fresh.chapter, positionMigration: migration } };
  }

  private entryPositionMatches(chapter: ReadingSessionChapter, context?: RemoteReadingPositionContext): boolean {
    if (context === undefined) return true;
    if (context.directoryTargetProof !== undefined && !readingChapterMatchesDirectoryProof(chapter, context)) return false;
    try {
      decodeRemotePositionMigration(chapter.positionMigration, this.sourceId, this.bookId,
        chapter.bodyVersion, chapter.processingVersion, context);
      return true;
    } catch (_) { return false; }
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
        if (transactionId !== undefined) requireNonBlank(transactionId, 'sourceSwitchTransactionId');
        this.sourceSwitchTransactionId = transactionId;
        this.pendingSourceSwitchResolver = undefined;
      }
    } finally {
      if (this.sourceSwitchResolution === operation) this.sourceSwitchResolution = undefined;
    }
  }

  captureEntryContentValidity(): () => boolean {
    return this.runtimeOwner.captureReadingContentValidity?.(this.sourceId, this.bookId) ?? ((): boolean => true);
  }

  /** Leaving the historical current body revokes its non-selectable receipt. */
  clearEntryResume(): void {
    this.resumeOnlyEntryScope = undefined;
  }

  /** The caller has synchronously validated the dedicated Core read receipt.
   * No catalog, source-switch query or acquisition is dispatched here. */
  admitPreparedEntry(snapshot: ReadingEntrySnapshot): void {
    if (!snapshot.isCurrent() || snapshot.chapter.sourceId !== this.sourceId || snapshot.chapter.bookId !== this.bookId ||
      this.hasPendingSourceSwitch()) throw new Error('READING_PREPARED_ENTRY_IDENTITY_MISMATCH');
    this.retainedEntrySnapshot = snapshot;
    if (snapshot.resumeOnly === true) this.resumeOnlyEntryScope = {
      sourceId: this.sourceId, bookId: this.bookId, chapterIndex: snapshot.chapter.chapterIndex,
      bodyVersion: snapshot.chapter.bodyVersion as string, processingVersion: snapshot.chapter.processingVersion as string };
    const navigation = snapshot.navigation;
    this.configureDocuments(navigation === undefined ?
      [{ index: snapshot.chapter.chapterIndex, title: snapshot.chapter.chapterTitle, downloadState: 'unknown', navigable: snapshot.resumeOnly !== true }] :
      [...navigation.before, navigation.current, ...navigation.after]);
    readingSessionDocuments(this.runtimeOwner).admit(snapshot.chapter, true);
  }

  /** Expand an admitted entry without acquisition or a second position read
   * becoming authoritative. The source mutation and chapter versions must
   * still match; a late expansion can never replace a newer selection. */
  async completeEntryChapter(chapter: ReadingSessionChapter, isCurrent: () => boolean,
    priority: BookRequestPriority = 'foreground'): Promise<ReadingSessionChapter> {
    this.assertBook(chapter.bookId);
    if (chapter.sourceId !== this.sourceId || !isCurrent() || this.hasPendingSourceSwitch())
      throw new Error('reading entry expansion was cancelled');
    if (chapter.documentRange === undefined) return chapter;
    if (chapter.bodyVersion === undefined || chapter.processingVersion === undefined)
      throw new Error('reading entry expansion scope is missing');
    const resumeScope = this.resumeOnlyEntryScope;
    const resume = resumeScope?.chapterIndex === chapter.chapterIndex &&
      resumeScope.bodyVersion === chapter.bodyVersion && resumeScope.processingVersion === chapter.processingVersion;
    const current = (): boolean => isCurrent() && !this.hasPendingSourceSwitch() &&
      (!resume || this.resumeOnlyEntryScope === resumeScope);
    const runtime = this.runtimeOwner, coordinator = runtime.bookAcquisitions?.();
    const projection: ReadingGatewayRuntime = {
      supportsCoreCapability: (capability: string): boolean => runtime.supportsCoreCapability?.(capability) === true,
      captureReadingContentValidity: (source: string, book: string): (() => boolean) =>
        runtime.captureReadingContentValidity?.(source, book) ?? ((): boolean => true),
      request: (method: string, params: JsonObject = {}, options: RequestOptions = {}): Promise<ReaderCoreResultEvent> =>
        coordinator === undefined ? runtime.request(method, params, options) :
          coordinator.request(method, params, { ...options, canContinue: current }, priority),
    };
    const snapshot = await readReadingEntrySnapshot(projection, this.sourceId, this.bookId,
      resume ? undefined : chapter.chapterIndex, current, resume ? undefined : {
        bodyVersion: chapter.bodyVersion, processingVersion: chapter.processingVersion,
        anchors: [{ id: 'entry', offset: chapter.documentRange.startScalar }] });
    if (snapshot === undefined || !snapshot.isCurrent() || !current()) throw new Error('reading entry expansion unavailable');
    if ((resume && snapshot.resumeOnly !== true) || snapshot.chapter.chapterIndex !== chapter.chapterIndex ||
      snapshot.chapter.bodyVersion !== chapter.bodyVersion || snapshot.chapter.processingVersion !== chapter.processingVersion)
      throw new Error('reading entry expansion scope changed');
    const full = snapshot.chapter;
    const map = await prepareReadingChapterLayoutMap(full, (): boolean => snapshot.isCurrent() && current());
    const range = chapter.documentRange;
    if (map.scalarCount() !== range.totalScalars ||
      map.sliceByScalar(range.startScalar, range.endScalar) !== chapter.content)
      throw new Error('reading entry expansion range changed');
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

  /** A live catalog append can extend navigation without replacing the page,
   * its progress owner, or any admitted body. Existing request identities must
   * remain exact; a reordered/retargeted catalog needs a fresh reader admission. */
  admitRemoteCatalog(session: RemoteReadingSession): boolean {
    if (this.source.kind !== 'remote' || this.hasPendingSourceSwitch() ||
      session.identity.sourceId !== this.sourceId || session.identity.bookId !== this.bookId) return false;
    const previous = this.source.session;
    if (previous === undefined) return false;
    if (sameRemoteSessionEvidence(previous, session)) {
      // A cold reader can still own a shorter local navigation projection even
      // though acquisition already installed this session before its observer.
      // Its current/in-flight immutable page stays with the view; unrelated
      // cached bodies gain no new request-context proof from this first session.
      const valid = this.runtimeOwner.captureReadingContentValidity?.(this.sourceId, this.bookId);
      if (valid !== undefined) readingSessionDocuments(this.runtimeOwner).configureOwnedCatalogWithoutBodies(
        this.sourceId, this.bookId, session.entries.filter((entry): boolean => entry.url.trim().length > 0)
          .map((entry): number => entry.index), valid);
      return true;
    } else if (!canAppendRemoteReadingCatalog(previous, session)) return false;
    this.source.session = session;
    this.configureDocuments(session.entries.map((entry): LocalReadingTocEntry => ({ index: entry.index,
      title: entry.title, navigable: entry.url.trim().length > 0, downloadState: 'unknown' })));
    return true;
  }

  async ensureRemoteSession(isCurrent?: () => boolean,
    priority: BookRequestPriority = 'foreground'): Promise<RemoteReadingSession> {
    if (this.source.kind !== 'remote') throw new Error('local reader has no remote acquisition');
    if (isCurrent?.() === false) throw new Error('reading acquisition cancelled');
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    if (this.source.session !== undefined) return this.source.session;
    const source = this.source;
    const seed = source.seed;
    const acquisition = this.runtimeOwner.bookAcquisitions?.();
    if (seed === undefined || acquisition === undefined) throw new Error('READING_SESSION_ACQUISITION_UNAVAILABLE');
    // The process coordinator already shares acquisition and owns independent
    // consumers. Do not add a promise owned by the first caller here: a cancelled
    // background neighbour must not cancel a foreground caller joining later.
    const admission = await acquisition.acquireBookWithBackgroundRefresh(seed, {
      isCurrent,
    }, priority, (): boolean => this.initialChapterSettled);
    if (isCurrent?.() === false) throw new Error('reading acquisition cancelled');
    // A newer published catalog may have arrived while this older acquisition
    // was awaiting I/O. Never downgrade it with the late result.
    if (source.session !== undefined) return source.session;
    const session = admission.session;
    if (session.identity.sourceId !== this.sourceId || session.identity.bookId !== this.bookId) throw new Error('READING_SESSION_IDENTITY_MISMATCH');
    if (source.session !== session) {
      source.session = session;
      source.onSessionReady?.(session);
    }
    if (admission.backgroundRefresh !== undefined) {
      void admission.backgroundRefresh.then((refreshed: RemoteReadingSession): void => {
        if (isCurrent?.() === false || source.session === refreshed) return;
        if (refreshed.identity.sourceId !== this.sourceId || refreshed.identity.bookId !== this.bookId) return;
        source.session = refreshed;
        source.onSessionReady?.(refreshed);
      }, (): void => {});
    }
    return session;
  }

  async loadDocumentWindow(scope: RemoteReadingPositionScope, startScalar: number, scalarLimit: number,
    isCurrent: () => boolean): Promise<ReadingDocumentWindow | undefined> {
    this.assertBook(scope.bookId);
    if (scope.sourceId !== this.sourceId || this.hasPendingSourceSwitch()) return undefined;
    return readReadingDocumentWindow(this.runtimeOwner, scope, startScalar, scalarLimit, isCurrent);
  }

  /** Preserve the admitted side while one page obtains its missing original
   * paragraph context. The resulting partial DTO never enters chapter cache. */
  async loadParagraphWindow(chapter: ReadingSessionChapter, anchorScalar: number,
    direction: ReadingParagraphWindowDirection, mode: ReadingParagraphBoundaryMode,
    isCurrent: () => boolean): Promise<ReadingSessionChapter> {
    this.assertBook(chapter.bookId);
    if (chapter.sourceId !== this.sourceId || this.hasPendingSourceSwitch())
      throw new Error('reading paragraph window was cancelled');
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

  supportsContentSearch(): boolean {
    return true;
  }

  private configureDocuments(entries: LocalReadingTocEntry[]): void {
    if (!entries.some((entry): boolean => entry.navigable !== false)) {
      readingSessionDocuments(this.runtimeOwner).clear();
      return;
    }
    const valid = this.runtimeOwner.captureReadingContentValidity?.(this.sourceId, this.bookId);
    if (valid === undefined || this.hasPendingSourceSwitch()) return;
    readingSessionDocuments(this.runtimeOwner).configure(this.sourceId, this.bookId,
      entries.filter((entry): boolean => entry.navigable !== false).map((entry): number => entry.index), valid);
  }

  async loadToc(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingToc> {
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const toc = await this.loadTocProjection(bookId, isCurrent);
    if (isCurrent?.() === false) throw new Error('reading catalog request was cancelled');
    this.configureDocuments(toc.entries);
    return toc;
  }

  private async loadTocProjection(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingToc> {
    this.assertBook(bookId);
    if (!this.hasPendingSourceSwitch()) {
      const catalog = await readReadingCatalog(this.runtimeOwner, this.sourceId, bookId, (): boolean => isCurrent?.() !== false);
      if (catalog !== undefined) return catalog;
    }
    if (this.source.kind === 'local') {
      return this.local.loadToc(bookId, isCurrent);
    }
    if (isCurrent?.() === false) throw new Error('reading catalog request was cancelled');
    const session = await this.ensureRemoteSession(isCurrent);
    const coordinator = this.runtimeOwner.bookAcquisitions?.();
    const currentProjection = this.runtimeOwner.hasCurrentCatalogProjection?.(session) ??
      coordinator?.hasCurrentCatalogProjection?.(session) === true;
    const entries = currentProjection ? session.entries :
      await this.remote.loadCachedTocProjection(session, isCurrent);
    return {
      bookId,
      entries: entries.map((entry) => ({
        index: entry.index,
        title: entry.title,
        displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
        ...(entry.level === undefined ? {} : { level: entry.level }),
        ...(entry.navigable === undefined && entry.url.trim().length > 0 ? {} : { navigable: entry.navigable !== false && entry.url.trim().length > 0 }),
        downloadState: 'unknown',
      })),
    };
  }

  async loadProgress(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingProgressState> {
    this.assertBook(bookId);
    if (isCurrent?.() === false) throw new Error('reading progress request was cancelled');
    await this.progressOwner.restorePendingState().catch((): void => {});
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const pending = this.sourceSwitchTransactionId === undefined ? this.progressOwner.pendingProgress() : undefined;
    return pending ?? this.loadDurableProgress(bookId, isCurrent);
  }

  private async loadDurableProgress(bookId: string, isCurrent?: () => boolean): Promise<LocalReadingProgressState> {
    this.assertBook(bookId);
    if (this.source.kind === 'local') {
      return this.local.loadProgress(bookId, isCurrent);
    }
    const state = await this.remote.loadProgress({ sourceId: this.sourceId, bookId: this.bookId }, isCurrent);
    if (state.kind === 'missing') {
      return state;
    }
    return {
      kind: 'restored',
      ...(state.progressRevision === undefined ? {} : { progressRevision: state.progressRevision }),
      progress: {
        bookId: state.progress.bookId,
        chapterIndex: state.progress.chapterIndex,
        chapterOffset: state.progress.chapterOffset,
        chapterProgress: state.progress.chapterProgress,
        updatedAt: state.progress.updatedAt,
        locationRevision: state.progress.locationRevision,
        ...(state.progressRevision === undefined ? {} : { progressRevision: state.progressRevision }),
        ...(state.progress.bodyVersion === undefined ? {} : { bodyVersion: state.progress.bodyVersion, processingVersion: state.progress.processingVersion }),
      },
    };
  }

  async loadContentMetrics(
    bookId: string,
    isCurrent?: () => boolean,
  ): Promise<LocalReadingContentMetrics | undefined> {
    this.assertBook(bookId);
    if (this.source.kind === 'remote') {
      return undefined;
    }
    return this.local.loadContentMetrics(bookId, isCurrent);
  }

  /** Optional neighbour work uses the shared background lane, never a new
   * progress owner or a force-refresh/source-switch transaction. */
  async prefetchChapter(bookId: string, chapterIndex: number,
    isCurrent: () => boolean): Promise<ReadingSessionChapter> {
    this.assertBook(bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    if (!isCurrent() || this.hasPendingSourceSwitch()) throw new Error('reading neighbour preparation cancelled');
    const documents = readingSessionDocuments(this.runtimeOwner);
    const retained = documents.read(this.sourceId, bookId, chapterIndex);
    if (retained !== undefined) {
      if (retained.sourceCorrectionRequired === true) throw new Error('source content correction requires foreground reading');
      return retained;
    }
    const runtime = this.runtimeOwner;
    const coordinator = runtime.bookAcquisitions?.();
    const revision = coordinator?.readingProjectionRevision();
    const contentValid = runtime.captureReadingContentValidity?.(this.sourceId, this.bookId);
    const valid = (): boolean => isCurrent() && contentValid?.() !== false &&
      coordinator?.readingProjectionRevision() === revision;
    const background: ReadingGatewayRuntime = {
      allowSourceContentCorrection: false,
      supportsCoreCapability: (capability: string): boolean => runtime.supportsCoreCapability?.(capability) === true,
      request: (method: string, params: JsonObject = {}, options: RequestOptions = {}): Promise<ReaderCoreResultEvent> => {
        if (!valid() || params['forceRefresh'] === true || params['upgradeCachedContent'] === true || method === 'reading.progress.update' ||
          method.startsWith('source.switch.')) return Promise.reject(new Error('reading neighbour preparation cancelled'));
        const guarded: RequestOptions = { ...options,
          shouldCancel: (): boolean => !valid() || options.shouldCancel?.() === true };
        return coordinator === undefined ? runtime.request(method, params, guarded) :
          coordinator.request(method, params, { ...guarded, canContinue: valid }, 'background');
      },
    };
    if (this.source.kind === 'remote' && this.source.session === undefined) {
      const cached = await readReadingEntrySnapshot(background, this.sourceId, bookId, chapterIndex, valid);
      if (cached !== undefined) {
        if (cached.chapter.sourceCorrectionRequired === true) throw new Error('source content correction requires foreground reading');
        documents.admit(cached.chapter, false); return cached.chapter;
      }
    }
    const chapter = this.source.kind === 'remote' ?
      await new RemoteReadingFlowGateway(background).loadChapter(await this.ensureRemoteSession(valid, 'background'), chapterIndex, valid) :
      await this.materializeLocalChapter(await new LocalReadingFlowGateway(background).loadChapter(bookId, chapterIndex, valid), valid);
    if (!valid()) throw new Error('reading neighbour preparation cancelled');
    if (chapter.sourceCorrectionRequired === true) throw new Error('source content correction requires foreground reading');
    documents.admit(chapter, false);
    return chapter;
  }

  async loadChapter(bookId: string, chapterIndex: number, isCurrent?: () => boolean,
    forceRefresh: boolean = false, positionContext?: RemoteReadingPositionContext,
    knownDownloadState?: LocalReadingDownloadState): Promise<ReadingSessionChapter> {
    this.assertBook(bookId);
    if (isCurrent?.() === false) throw new Error('reading chapter request was cancelled');
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const context = captureRemotePositionContext(positionContext);
    const documents = readingSessionDocuments(this.runtimeOwner);
    try {
      // Match an explicit directory proof against the admitted body revision.
      // Core still validates that proof on the first durable position commit.
      if (!forceRefresh && !this.hasPendingSourceSwitch() && this.retainedEntrySnapshot === undefined) {
        const retained = documents.read(this.sourceId, bookId, chapterIndex, context);
        if (retained !== undefined && retained.sourceCorrectionRequired !== true) { documents.admit(retained, true); return retained; }
      }
      const loaded = await this.loadChapterFresh(bookId, chapterIndex, isCurrent, forceRefresh, context, knownDownloadState);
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
  ): Promise<ReadingSessionChapter> {
    this.assertBook(bookId);
    if (this.source.kind === 'local' && !forceRefresh) {
      const retained = this.retainedEntrySnapshot;
      if (retained !== undefined && retained.chapter.chapterIndex === chapterIndex && retained.isCurrent() &&
        this.entryPositionMatches(retained.chapter, positionContext)) {
        this.retainedEntrySnapshot = undefined;
        return retained.chapter;
      }
    }
    if (this.source.kind === 'remote') {
      positionContext = captureRemotePositionContext(positionContext);
      if (!forceRefresh && !this.hasPendingSourceSwitch()) {
        const retained = this.retainedEntrySnapshot;
        if (retained !== undefined && retained.chapter.chapterIndex === chapterIndex && retained.isCurrent() &&
          this.entryPositionMatches(retained.chapter, positionContext)) {
          this.retainedEntrySnapshot = undefined;
          return retained.chapter;
        }
        if (this.source.session === undefined) {
          const snapshot = await this.loadEntrySnapshot(chapterIndex, isCurrent ?? ((): boolean => true), positionContext,
            undefined, knownDownloadState);
          if (snapshot !== undefined) return snapshot.chapter;
        }
      }
      const session = await this.ensureRemoteSession(isCurrent);
      const prepared = session.preparedChapter;
      const coordinator = this.runtimeOwner.bookAcquisitions?.();
      if (!forceRefresh && !this.preparedChapterConsumed && prepared !== undefined && prepared.chapter.sourceCorrectionRequired !== true &&
        this.preparedPositionMatches(prepared, positionContext) &&
        preparedRemoteChapterMatches(prepared, session, chapterIndex, coordinator?.readingProjectionRevision() ?? 0)) {
        const version = coordinator === undefined ? session.sourceVersion : await coordinator.currentSourceVersion(this.sourceId);
        if (isCurrent?.() === false) throw new Error('reading chapter request was cancelled');
        if (version === session.sourceVersion && this.preparedPositionMatches(prepared, positionContext) &&
          preparedRemoteChapterMatches(prepared, session, chapterIndex, coordinator?.readingProjectionRevision() ?? 0)) {
          this.preparedChapterConsumed = true;
          return prepared.chapter;
        }
      }
      let chapter: ReadingSessionChapter;
      if (forceRefresh) {
        // Refresh atomically replaces body AND positions in Core. Wait for
        // earlier dispatched progress writes before capturing its snapshot,
        // and keep later writes behind the whole HTTP/publication operation.
        let refreshed: ReadingSessionChapter | undefined;
        await this.runProgressCommitSerial(async (): Promise<void> => {
          refreshed = await this.remote.loadChapter(session, chapterIndex, isCurrent, true, positionContext);
        });
        if (refreshed === undefined) throw new Error('reading refresh returned no chapter');
        chapter = refreshed;
      } else {
        chapter = await this.remote.loadChapter(session, chapterIndex, isCurrent, false, positionContext);
        if (chapter.sourceCorrectionRequired === true && !this.hasPendingSourceSwitch()) {
          const corrected = await this.loadEntrySnapshot(chapterIndex, isCurrent ?? ((): boolean => true), positionContext);
          if (corrected !== undefined) chapter = corrected.chapter;
        }
      }
      if (prepared?.chapter.chapterIndex === chapterIndex) this.preparedChapterConsumed = true;
      return chapter;
    }
    const chapter = await this.local.loadChapter(bookId, chapterIndex, isCurrent, positionContext?.directoryTargetProof);
    // Local rule mutations migrate durable anchors atomically in Core. An old
    // bookmark/selection must not be relabelled with the newly processed body.
    decodeRemotePositionMigration(undefined, this.sourceId, bookId,
      chapter.bodyVersion, chapter.processingVersion, positionContext);
    return this.materializeLocalChapter(chapter, isCurrent);
  }

  private preparedPositionMatches(prepared: NonNullable<RemoteReadingSession['preparedChapter']>,
    context?: RemoteReadingPositionContext): boolean {
    return context?.directoryTargetProof === undefined ?
      preparedRemoteChapterPositionMatches(prepared, context) : readingChapterMatchesDirectoryProof(prepared.chapter, context);
  }

  private async materializeLocalChapter(chapter: LocalReadingChapter,
    isCurrent?: () => boolean): Promise<ReadingSessionChapter> {
    const documentData: JsonObject = { content: chapter.content };
    if (chapter.blocks !== undefined) {
      documentData['blocks'] = chapter.blocks;
    }
    const document = await materializeReadingDocument(
      documentData,
      this.sourceId,
      undefined,
      this.runtimeOwner,
      isCurrent,
    );
    return {
      sourceId: this.sourceId,
      bookId: chapter.bookId,
      chapterIndex: chapter.chapterIndex,
      chapterTitle: chapter.chapterTitle,
      chapterUrl: undefined,
      content: document.content,
      images: document.images,
      contentVersion: document.contentVersion,
      bodyVersion: chapter.bodyVersion,
      processingVersion: chapter.processingVersion,
      extractionVia: 'local',
    };
  }

  /**
   * Resolve only the image pagination has reached. A resource failure is a
   * stable failed block, not a failed chapter; stale requests still cancel.
   */
  async resolveReadingImage(
    chapter: ReadingSessionChapter,
    image: ReadingSessionImage,
    isCurrent?: () => boolean,
  ): Promise<ReadingSessionImage> {
    if (chapter.sourceId !== this.sourceId || chapter.bookId !== this.bookId) {
      throw new Error('reading image chapter identity mismatch');
    }
    if (image.state !== 'pending') {
      return image;
    }
    if (this.runtimeOwner.loadReadingImage === undefined) {
      return this.failedReadingImage(image);
    }
    try {
      const payload = await this.runtimeOwner.loadReadingImage(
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
        this.runtimeOwner.releaseReadingImage?.(payload.fileUri, payload.pixelMap);
        throw new Error('reading body image request was cancelled');
      }
      if (hasKnownReadingImageGeometry(image) &&
        (payload.intrinsicWidth !== image.intrinsicWidth || payload.intrinsicHeight !== image.intrinsicHeight)) {
        this.runtimeOwner.releaseReadingImage?.(payload.fileUri, payload.pixelMap);
        throw new Error('READING_IMAGE_INTRINSIC_GEOMETRY_MISMATCH');
      }
      return {
        source: image.source,
        baseUrl: image.baseUrl,
        startScalar: image.startScalar,
        endScalar: image.endScalar,
        state: 'ready',
        pixelMap: payload.pixelMap,
        fileUri: payload.fileUri,
        intrinsicWidth: payload.intrinsicWidth ?? payload.width,
        intrinsicHeight: payload.intrinsicHeight ?? payload.height,
        displayWidth: payload.width,
        displayHeight: payload.height,
        imageWidthBasisPoints: image.imageWidthBasisPoints,
        revision: payload.revision,
      };
    } catch (error) {
      if (isCurrent !== undefined && !isCurrent()) {
        throw error;
      }
      console.error(`reading image resolve failed: ${diagnosticCodeOf(errorMessageOf(error))}`);
      return this.failedReadingImage(image);
    }
  }

  releaseReadingImage(fileUri: string, pixelMap?: image.PixelMap): void {
    this.runtimeOwner.releaseReadingImage?.(fileUri, pixelMap);
  }

  async resolveLocation(
    bookId: string,
    chapterTitle: string | undefined,
    anchor: LocalReadingAnchor,
    layout: LocalReadingLayout,
    isCurrent?: () => boolean,
  ): Promise<LocalReadingResolvedLocation> {
    this.assertBook(bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    if (this.source.kind === 'local') {
      return this.local.resolveLocation(bookId, chapterTitle, anchor, layout, isCurrent);
    }
    return this.remote.resolveLocation(
      { sourceId: this.sourceId, bookId: this.bookId },
      chapterTitle,
      anchor,
      layout,
      isCurrent,
    );
  }

  async updateProgress(
    bookId: string,
    update: LocalReadingProgressUpdate,
    isCurrent?: () => boolean,
  ): Promise<ReadingSessionCommittedProgress> {
    this.assertBook(bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    if (this.source.kind === 'local') {
      const stored = await this.local.updateProgress(bookId, update, isCurrent);
      this.progressOwner.noteCommitted();
      return stored;
    }
    const transactionId = this.sourceSwitchTransactionId;
    const stored = await this.remote.updateProgress(
      { sourceId: this.sourceId, bookId: this.bookId },
      update,
      isCurrent,
      transactionId,
    );
    if (transactionId !== undefined && this.sourceSwitchTransactionId === transactionId) {
      this.sourceSwitchTransactionId = undefined;
    }
    this.progressOwner.noteCommitted();
    return {
      ...(transactionId === undefined ? {} : { sourceSwitchTransactionId: transactionId }),
      bookId: stored.bookId,
      chapterIndex: stored.chapterIndex,
      chapterOffset: stored.chapterOffset,
      chapterProgress: stored.chapterProgress,
      updatedAt: stored.updatedAt,
      locationRevision: stored.locationRevision,
      ...(stored.progressRevision === undefined ? {} : { progressRevision: stored.progressRevision }),
      ...(stored.bodyVersion === undefined ? {} : { bodyVersion: stored.bodyVersion, processingVersion: stored.processingVersion }),
    };
  }

  async resolveAndUpdateProgress(
    bookId: string,
    chapterTitle: string | undefined,
    anchor: LocalReadingAnchor,
    layout: LocalReadingLayout,
    isCurrent?: () => boolean,
  ): Promise<ReadingSessionCommittedProgress> {
    const stored = await this.resolveAndUpdateProgressUnowned(bookId, chapterTitle, anchor, layout, isCurrent);
    this.progressOwner.noteCommitted();
    return stored;
  }

  private async resolveAndUpdateProgressUnowned(bookId: string, chapterTitle: string | undefined,
    anchor: LocalReadingAnchor, layout: LocalReadingLayout, isCurrent?: () => boolean): Promise<ReadingSessionCommittedProgress> {
    this.assertBook(bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isCurrent);
    const update: LocalReadingProgressUpdate = {
      deviceId: anchor.deviceId,
      chapterIndex: anchor.chapterIndex,
      chapterOffset: anchor.chapterOffset,
      chapterProgress: anchor.chapterProgress,
      directoryTargetProof: anchor.directoryTargetProof, expectedBodyVersion: anchor.bodyVersion, expectedProcessingVersion: anchor.processingVersion,
    };
    const resolution = { chapterTitle, anchor, layout };
    if (this.source.kind === 'local') {
      return this.local.updateProgress(bookId, update, isCurrent, resolution);
    }
    const transactionId = this.sourceSwitchTransactionId;
    const stored = await this.remote.updateProgress(
      { sourceId: this.sourceId, bookId: this.bookId },
      update,
      isCurrent,
      transactionId,
      resolution,
    );
    if (transactionId !== undefined && this.sourceSwitchTransactionId === transactionId) {
      this.sourceSwitchTransactionId = undefined;
    }
    return {
      ...(transactionId === undefined ? {} : { sourceSwitchTransactionId: transactionId }),
      bookId: stored.bookId,
      chapterIndex: stored.chapterIndex,
      chapterOffset: stored.chapterOffset,
      chapterProgress: stored.chapterProgress,
      updatedAt: stored.updatedAt,
      locationRevision: stored.locationRevision,
      ...(stored.progressRevision === undefined ? {} : { progressRevision: stored.progressRevision }),
      ...(stored.bodyVersion === undefined ? {} : { bodyVersion: stored.bodyVersion, processingVersion: stored.processingVersion }),
    };
  }

  /** Read the online directory's durable body coverage on explicit search.
   * Download task state is distinct from whether Core has a searchable body. */
  async readContentSearchCacheScope(bookId: string,
    isCurrent: () => boolean): Promise<ReadingContentSearchCacheScope | undefined> {
    this.assertBook(bookId);
    if (this.sourceId === 'local' || this.runtimeOwner.supportsCoreCapability?.('reading.catalog.page.v1') !== true ||
      !isCurrent()) return undefined;
    const contentCurrent = this.runtimeOwner.captureReadingContentValidity?.(this.sourceId, bookId);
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

  async searchContent(
    bookId: string,
    keyword: string,
    limit: number,
    isCurrent?: () => boolean,
  ): Promise<ReadingContentSearchResult[]> {
    const page = await this.searchContentPage(bookId, keyword, limit, 0, isCurrent);
    if (page.nextCursor !== undefined) {
      void this.closeContentSearch(page.nextCursor).catch((_error: Error): void => {});
    }
    return page.results;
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
    requireNonBlank(keyword, 'keyword');
    requireNonNegativeInteger(limit, 'limit');
    requireNonNegativeInteger(offset, 'offset');
    const params: JsonObject = {
      keyword: keyword.trim(),
      sourceId: this.sourceId,
      bookId: this.bookId,
      maxResults: limit,
    };
    // New fields are sent only after Core capability negotiation.
    const useCursor = this.runtimeOwner.supportsCoreCapability?.('search.content.cursor.v1') === true;
    if (cursor !== undefined) {
      if (!useCursor) throw new Error('正文搜索会话已失效，请重新搜索。');
      params['cursor'] = cursor;
    } else if (offset > 0) params['offset'] = offset;
    else if (useCursor) params['useCursor'] = true;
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
        positionScope.chapterIndex !== match['chapterIndex'])) throw new Error('search.content returned a mismatched position scope');
      matches.push({
        ...(positionScope === undefined ? {} : { positionScope }),
        sourceId: this.sourceId,
        bookId: this.bookId,
        bookName: requireString(match, 'bookName', 'search.content result'),
        chapterIndex: requireNonNegativeIntegerValue(match, 'chapterIndex', 'search.content result'),
        chapterOffset: requireNonNegativeIntegerValue(match, 'chapterOffset', 'search.content result'),
        matchLength: requireNonNegativeIntegerValue(match, 'matchLength', 'search.content result'),
        snippetStart: requireNonNegativeIntegerValue(match, 'snippetStart', 'search.content result'),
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
    return { results: matches, offset, limit, hasMore: rawHasMore === true,
      ...(typeof nextCursor === 'string' ? { nextCursor } : {}) };
  }

  async closeContentSearch(cursor: string): Promise<void> {
    if (this.runtimeOwner.supportsCoreCapability?.('search.content.cursor.v1') !== true) return;
    await this.runtimeOwner.request('search.content', {
      keyword: 'close', sourceId: this.sourceId, bookId: this.bookId, cursor, closeCursor: true,
    }, { timeoutMs: 5000 });
  }

  async runProgressCommitSerial(operation: () => Promise<void>): Promise<void> {
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission();
    return this.progressOwner.runSerial(operation);
  }

  canPersistPresentedProgress(): boolean {
    return this.pendingSourceSwitchResolver === undefined && !this.hasPendingSourceSwitch() &&
      this.runtimeOwner.supportsCoreCapability?.('reading.progress.compareAndSet.v1') === true;
  }

  persistPresentedProgress(bookId: string, chapterTitle: string | undefined,
    anchor: LocalReadingAnchor, layout: LocalReadingLayout,
    isAdmitted?: () => boolean): Promise<LocalReadingProgress> {
    this.assertBook(bookId);
    if (this.sourceSwitchTransactionId !== undefined || this.pendingSourceSwitchResolver !== undefined) {
      if (anchor.retainedProgressReceipt !== undefined)
        throw new BookRequestNotDispatchedError('READING_RETAINED_RECENCY_NOT_DISPATCHED');
      throw new Error('READING_PRESENTED_PROGRESS_TRANSACTION_PENDING');
    }
    return this.progressOwner.persistPresented(chapterTitle, anchor, layout, this.progressAccess(), isAdmitted);
  }

  /** Navigation accepts the displayed target synchronously. AtomicFile and
   * Core receipt recovery continue under the runtime/book owner. */
  handoffPresentedProgress(bookId: string, chapterTitle: string | undefined,
    anchor: LocalReadingAnchor, layout: LocalReadingLayout, baseline?: LocalReadingProgressState): void {
    this.assertBook(bookId);
    // Tentative source-switch pages must keep their original canonical intent;
    // exit cannot invent a second target or finalize an unpresented candidate.
    if (this.hasPendingSourceSwitch() || this.pendingSourceSwitchResolver !== undefined) {
      this.handoffPendingProgress(); return;
    }
    void this.progressOwner.persistPresented(chapterTitle, anchor, layout, this.progressAccess(), undefined, baseline)
      .catch((): void => {});
    this.handoffPendingProgress();
  }

  handoffPendingProgress(): void {
    const owner = this.progressOwner;
    // No closure over the reader/component, chapter data or acquisition state.
    void owner.restorePendingState().then((): void => owner.handoff()).catch((): void => {});
  }

  async restorePendingProgress(): Promise<void> { await this.progressOwner.restorePendingState(); this.progressOwner.handoff(); }

  async persistCanonicalProgress(bookId: string, title: string | undefined, anchor: LocalReadingAnchor,
    layout: LocalReadingLayout, isAdmitted: () => boolean): Promise<ReadingSessionCommittedProgress> {
    this.assertBook(bookId);
    if (this.pendingSourceSwitchResolver !== undefined) await this.ensureSourceSwitchAdmission(isAdmitted);
    // Resolve the original unknown owner first. Its exact ACK can retire the
    // source transaction; a matching current row cannot do so.
    const expectedTransaction = this.sourceSwitchTransactionId;
    const recovered = await this.progressOwner.awaitPersistence() as ReadingSessionCommittedProgress | undefined;
    if (recovered?.sourceSwitchTransactionId !== undefined && expectedTransaction === recovered.sourceSwitchTransactionId) {
      // Same-Runtime reader re-entry shares the durable owner. Its exact
      // original ACK may retire this matching ID, never a successor ID.
      if (this.sourceSwitchTransactionId === recovered.sourceSwitchTransactionId) this.sourceSwitchTransactionId = undefined;
      if (!isAdmitted() || this.sourceSwitchTransactionId !== undefined)
        throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
      if (recovered.sourceCanonicalHistorical === true) throw new Error('READING_SOURCE_CANONICAL_HISTORICAL_RECEIPT');
      if (recovered.bookId === bookId && recovered.chapterIndex === anchor.chapterIndex &&
        recovered.chapterOffset === anchor.chapterOffset && recovered.bodyVersion === anchor.bodyVersion &&
        recovered.processingVersion === anchor.processingVersion) return recovered;
      throw new Error('READING_SOURCE_CANONICAL_ORIGINAL_TARGET_RECOVERED');
    }
    if (!isAdmitted()) throw new Error('READING_PRESENTED_PROGRESS_SUPERSEDED');
    const transactionId = this.sourceSwitchTransactionId;
    if (transactionId === undefined) return this.persistPresentedProgress(bookId, title, anchor, layout, isAdmitted);
    if (this.runtimeOwner.supportsCoreCapability?.('reading.progress.sourceFinalizeReceipt.v1') !== true ||
      this.runtimeOwner.supportsCoreCapability?.('reading.progress.compareAndSet.v1') !== true)
      throw new Error('READING_SOURCE_CANONICAL_RECEIPT_REQUIRED');
    return this.progressOwner.persistPresented(title, anchor, layout,
      this.sourceCanonicalProgressAccess(transactionId), isAdmitted);
  }

  private sourceCanonicalProgressAccess(transactionId: string): ReadingSessionProgressAccess {
    return sourceCanonicalProgressAccess(this.runtimeOwner, this.sourceId, this.bookId, this.sourceSwitchReceipt, transactionId);
  }

  async awaitPresentedProgressPersistence(): Promise<ReadingSessionCommittedProgress | undefined> {
    const receipt = await this.progressOwner.awaitPersistence() as ReadingSessionCommittedProgress | undefined;
    if (receipt?.sourceCanonicalHistorical === true) throw new Error('READING_SOURCE_CANONICAL_HISTORICAL_RECEIPT');
    return receipt;
  }

  pendingPresentedProgress(): LocalReadingProgressState | undefined {
    return this.sourceSwitchTransactionId === undefined ? this.progressOwner.pendingProgress() : undefined;
  }

  private progressAccess(): ReadingSessionProgressAccess {
    const bookId = this.bookId;
    const local = this.local;
    // A pending position owns only identity and the command adapter. Do not
    // capture this session (which may still have a prepared chapter/catalog).
    const remote = new RemoteReadingFlowGateway(this.runtimeOwner);
    const identity = this.source.kind === 'remote' ? { sourceId: this.sourceId, bookId: this.bookId } : undefined;
    return {
      read: (isCurrent: () => boolean): Promise<LocalReadingProgressState> => identity === undefined ?
        local.loadProgress(bookId, isCurrent) : remote.loadProgress(identity, isCurrent),
      write: (title: string | undefined, anchor: LocalReadingAnchor, layout: LocalReadingLayout,
        isCurrent: () => boolean, expectedProgressRevision?: string, dispatch?: BookRequestOptions): Promise<LocalReadingProgress> => {
        const update: LocalReadingProgressUpdate = { chapterIndex: anchor.chapterIndex,
          chapterOffset: anchor.chapterOffset, chapterProgress: anchor.chapterProgress,
          deviceId: anchor.deviceId,
          expectedProgressRevision,
          directoryTargetProof: anchor.directoryTargetProof, expectedBodyVersion: anchor.bodyVersion, expectedProcessingVersion: anchor.processingVersion };
        const resolution = { chapterTitle: title, anchor, layout };
        return identity === undefined ? local.updateProgress(bookId, update, isCurrent, resolution, dispatch) :
          remote.updateProgress(identity, update, isCurrent, undefined, resolution, dispatch);
      },
    };
  }

  private assertBook(bookId: string): void {
    if (bookId !== this.bookId) {
      throw new Error('reading session book identity mismatch');
    }
  }

  private failedReadingImage(image: ReadingSessionImage): ReadingSessionImage {
    return {
      source: image.source,
      baseUrl: image.baseUrl,
      startScalar: image.startScalar,
      endScalar: image.endScalar,
      state: 'failed',
      pixelMap: undefined,
      fileUri: '',
      intrinsicWidth: image.intrinsicWidth,
      intrinsicHeight: image.intrinsicHeight,
      imageWidthBasisPoints: image.imageWidthBasisPoints,
      revision: 'body-image-failed-v1',
    };
  }
}

/** Adapter factory captures only immutable identity, runtime and receipt cell. */
function sourceCanonicalProgressAccess(runtime: ReadingGatewayRuntime, sourceId: string, bookId: string,
  receipt: ReadingSourceSwitchReceipt, transactionId: string): ReadingSessionProgressAccess {
const identity = { sourceId, bookId };
  const remote = new RemoteReadingFlowGateway(runtime);
  // Only the finite receipt identity/command adapter survives an unknown
  // write. It retains neither the session catalog nor any reader component.
  return { requireWriteReceipt: true, transactionId,
    receiptIsCurrent: async (stored): Promise<boolean> => {
      const current = await remote.loadProgress(identity);
      const original = stored as ReadingSessionProgressReceipt;
      return current.kind === 'restored' && current.progressRevision === original.progressRevision &&
        current.progress.chapterIndex === stored.chapterIndex && current.progress.chapterOffset === stored.chapterOffset &&
        current.progress.bodyVersion === stored.bodyVersion && current.progress.processingVersion === stored.processingVersion;
    },
    read: (current: () => boolean): Promise<LocalReadingProgressState> => remote.loadProgress(identity, current),
    write: async (title, anchor, layout, current, expectedProgressRevision, dispatch): Promise<ReadingSessionCommittedProgress> => {
      const stored = await remote.updateProgress(identity, { chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset, chapterProgress: anchor.chapterProgress,
        expectedProgressRevision, expectedBodyVersion: anchor.bodyVersion,
        expectedProcessingVersion: anchor.processingVersion }, current, transactionId,
        { chapterTitle: title, anchor, layout }, dispatch);
      if (receipt.transactionId === transactionId) receipt.transactionId = undefined;
      return { ...stored, sourceSwitchTransactionId: transactionId };
    },
  };
}

/** Startup/foreground trigger only. It restores finite checkpoints and starts
 * independent owners; neither startup publication nor navigation awaits RPC. */
export async function recoverReadingProgress(runtime: ReadingGatewayRuntime): Promise<void> {
  const journal = runtime.getReadingProgressJournal?.();
  if (journal === undefined) return;
  for (const record of await journal.all()) {
    const gateway = new ReadingSessionFlowGateway(record.sourceId, record.bookId,
      record.sourceId === 'local' ? { kind: 'local' } : { kind: 'remote' }, runtime);
    await gateway.restorePendingProgress();
  }
}

function requireNonBlank(value: string, field: string): void {
  if (value.trim().length === 0) {
    throw new Error(`${field} must be non-blank`);
  }
}

function requireNonNegativeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative safe integer`);
  }
}

function requireObject(value: unknown, context: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${context} returned a non-object value`);
  }
  return value as JsonObject;
}

function requireString(value: JsonObject, key: string, context: string): string {
  const candidate = value[key];
  if (typeof candidate !== 'string') {
    throw new Error(`${context} returned invalid ${key}`);
  }
  return candidate;
}

function requireNonNegativeIntegerValue(value: JsonObject, key: string, context: string): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate < 0) {
    throw new Error(`${context} returned invalid ${key}`);
  }
  return candidate;
}
