import { affectsSnapshot, mutationScopes, type PreparationMutationScope } from './ReadingPreparationEffects';
import type { JsonObject, ReaderCoreResultEvent, RequestOptions } from '@reader/core-harmony';
import type { ReadingGatewayRuntime } from './ReadingGatewayRuntime';
import { BookRequestNotDispatchedError } from '../../../common/BookRequestTypes';
import type { LocalReadingProgressState, LocalReadingToc } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import { qualifyOrExtendReadingEntryWindow, readReadingEntrySnapshot, readingEntryToc, type ReadingEntryNavigation } from './ReadingEntrySnapshot';
import { readingParagraphBoundaryMode } from './ReadingParagraphProjection';
import type { ReadingSessionChapter } from './ReadingChapterWindow';
import {
  readPreparationNetworkAdmission,
  registerNetworkMetadataInvalidatedListener,
} from '../../../platform/network/NetworkRoutePolicy';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../../common/ErrorMessage';

export interface ReadingEntrySeed {
  sourceId: string;
  bookId: string;
  contentKind?: 'text' | 'manga' | 'audio';
  bookKind?: string;
  remoteBookSeed?: RemoteReadingBookSeed;
}

export interface PreparedReadingEntrySnapshot {
  sourceId: string;
  bookId: string;
  /** The mount reads this session hint while it constructs the actual foreground gateway. */
  gateway: ReadingPreparedSessionHint;
  toc: LocalReadingToc;
  /** True means toc contains only the entry window, never a complete catalog. */
  catalogPending?: boolean;
  navigation?: ReadingEntryNavigation;
  resumeOnly?: boolean;
  requestedScalar?: number;
  progress: LocalReadingProgressState;
  chapter: ReadingSessionChapter;
  /** Remains valid after take/pause, but never across a storage or rule mutation. */
  isCurrent: () => boolean;
}

/** Backward-compatible alias until UI callers switch to PreparedReadingEntrySnapshot. */
export type ReadingEntrySnapshot = PreparedReadingEntrySnapshot;

interface ReadingPreparedSessionHint {
  remoteSession(): RemoteReadingSession | undefined;
}

const cachedEntrySessionHint: ReadingPreparedSessionHint = {
  remoteSession: (): undefined => undefined,
};

interface PreparationChange {
  entry: number;
  content: number;
  images: number;
}

interface PersistentShelfPreparation {
  revision: string;
  loadSeeds: (current: () => boolean) => Promise<ReadingEntrySeed[] | undefined>;
  allowed: () => boolean;
}

interface PreparedShelfTargets {
  sourceId: string;
  offsets: number;
}

interface ReadingPreparationLifecycle {
  retired?: () => boolean;
  foregroundEntered?: () => void;
  maintainMangaExpiry?: () => void;
  networkChanged?: () => void;
  downloadStorage?: () => {
    canPrefetchTextChapter(current: () => boolean): Promise<boolean>;
  };
}

/** Core reports a successful command even when its bounded preparation could
 * not publish a document. Only a ready document or a nonexistent neighbour
 * satisfies this pass; other outcomes need a later shelf/idle admission. */
function persistentPreparationComplete(data: JsonObject, seed: ReadingEntrySeed, neighborOffset: number): boolean {
  if (data['sourceId'] !== seed.sourceId || data['bookId'] !== seed.bookId) {
    throw new Error('READING_ENTRY_PREPARATION_IDENTITY_MISMATCH');
  }
  const kind = data['kind'], reason = data['reason'], index = data['chapterIndex'];
  const hasIndex = typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index <= 0xFFFFFFFF;
  if (kind === 'ready' && (reason === 'alreadyPrepared' || reason === 'prepared') && hasIndex) return true;
  if (kind === 'missing') {
    if (reason === 'neighborAbsent' && neighborOffset !== 0 && index === null) return true;
    if ((reason === 'catalogMissing' && index === null) || (reason === 'contentMissing' && hasIndex)) return false;
  }
  if (kind === 'deferred' &&
    (((reason === 'catalogUnavailableOrOversize' || reason === 'catalogChanged' || reason === 'preparationInterrupted' || reason === 'localStyleChanged') && index === null) ||
      (reason === 'sourceSwitchPending' && (index === null || hasIndex)) ||
      ((reason === 'bodyOversize' || reason === 'publicationBudget' || reason === 'contentChanged') && hasIndex))) return false;
  if (kind === 'blocked' && (((reason === 'catalogInvalid' || reason === 'catalogResourceLimit') && index === null) ||
    ((reason === 'bodyResourceLimit' || reason === 'publicationCapacity') && hasIndex))) return false;
  throw new Error('READING_ENTRY_PREPARATION_INVALID_RESULT');
}

interface VisibleBookPreparation {
  seed: ReadingEntrySeed;
  attempted: boolean;
  active: boolean;
  retainedBytes: number;
  snapshot?: PreparedReadingEntrySnapshot;
}

// Mirrors BookshelfFlowGateway.bookshelfLibraryClock locally to stay within the reading->bookshelf edge ratchet.
function libraryClockRevision(revision: string): string {
  return revision.slice(revision.lastIndexOf('/') + 1);
}

const VISIBLE_BOOK_LIMIT = 6;
const PREPARATION_CONCURRENCY = 2;
const PREPARATION_ITEM_BYTES = 1024 * 1024;
const PREPARATION_RETAINED_BYTES = 4 * 1024 * 1024;
const LOG_DOMAIN = 0x5244;

/** Optional work owned by the actual shelf viewport, never a navigation gate.
 * There is no age/LRU policy: callers supply the complete visible book window.
 */
export class ReadingEntryPreparation {
  private readonly runtime: ReadingGatewayRuntime;
  private readonly optionalMemoryEnabled: boolean;
  private visible: Map<string, VisibleBookPreparation> = new Map();
  /** The actual viewport's identities also prioritize durable work when RAM retention is disabled. */
  private visibleSeeds: ReadingEntrySeed[] = [];
  private visibleSeedsRevision: number = 0;
  private readonly changes = new Map<string, PreparationChange>();
  private changeRevision: number = 0;
  private pauseRevision: number = 0;
  private paused: boolean = false;
  private active: number = 0;
  private closed: boolean = false;
  private persistedTask: Promise<void> | undefined;
  private persistedPending: PersistentShelfPreparation | undefined;
  private persistedActive: PersistentShelfPreparation | undefined;
  private persistedCompletedRevision: string = "";
  private persistedMutationRevision: number = 0;
  private persistedTargetsRevision: string = "";
  private readonly persistedTargets: Map<string, PreparedShelfTargets> = new Map();
  private persistedSeeds: ReadingEntrySeed[] | undefined;
  private deepReadingPrefetchObservers?: Set<() => void>;
  private preparationWakeTimer: number = -1;
  private preparationForeground: boolean = false;
  private preparationCatalogAllowed: boolean = false;
  private preparationIntentEpoch: number = 0;
  private preparationNetworkEpoch: number = 0;
  private preparationNetworkAllowed: boolean = false;
  private preparationNetworkDeepAllowed: boolean = false;
  private unregisterPreparationNetwork: (() => void) | undefined;
  private readonly lifecycle: ReadingPreparationLifecycle;

  constructor(runtime: ReadingGatewayRuntime, optionalMemoryEnabled: boolean = true,
    lifecycle: ReadingPreparationLifecycle = {}) {
    this.runtime = runtime;
    this.optionalMemoryEnabled = optionalMemoryEnabled;
    this.lifecycle = lifecycle;

  }

  /** Persistent Core derivatives, independent of the six visible hot entries.
   * The complete identity set is fetched only after idle admission. Each request
   * prepares one bounded cached chapter and returns metadata, never chapter text. */
  async preparePersistedShelf(revision: string,
    loadSeeds: (current: () => boolean) => Promise<ReadingEntrySeed[] | undefined>,
    allowed: () => boolean): Promise<void> {
    // The diagnostic disables retained bodies, not durable content maintenance.
    // Legacy catalog/image upgrades must still run without an in-memory cache.
    const libraryClock = libraryClockRevision(revision);
    if (this.closed || this.paused || libraryClock.length === 0 ||
      this.persistedCompletedRevision === libraryClock ||
      this.runtime.supportsCoreCapability?.('reading.entry.prepare.v1') !== true) return;
    // Keep only the latest admission, including one arriving while cancelled
    // work is settling. Callers share the drain, never spawn another sweep.
    this.persistedPending = { revision: libraryClock, loadSeeds, allowed };
    if (this.persistedTask === undefined) {
      this.persistedTask = this.drainPersistedShelf();
    }
    await this.persistedTask;
  }

  private async drainPersistedShelf(): Promise<void> {
    // Establish task ownership before executing callbacks from the admission.
    await Promise.resolve();
    let failure: Error | undefined;
    try {
      while (!this.closed && !this.paused && this.persistedPending !== undefined) {
        const request = this.persistedPending;
        this.persistedPending = undefined;
        if (this.persistedCompletedRevision === request.revision || !request.allowed()) continue;
        this.persistedActive = request;
        try { await this.runPersistedShelf(request); }
        catch (error) { failure = error as Error; }
        finally { this.persistedActive = undefined; }
      }
    } finally {
      this.persistedPending = undefined;
      this.persistedTask = undefined;
    }
    if (failure !== undefined) throw failure;
  }

  private async runPersistedShelf(request: PersistentShelfPreparation): Promise<void> {
    const { revision, loadSeeds, allowed } = request;
    const pause = this.pauseRevision;
    const mutation = this.persistedMutationRevision;
    let viewport = -1;
    const current = (): boolean => !this.closed && !this.paused && pause === this.pauseRevision &&
      mutation === this.persistedMutationRevision &&
      (viewport < 0 || viewport === this.visibleSeedsRevision) && allowed();
    await new Promise<void>((resolve): void => { setTimeout(resolve, 250); });
    if (!current()) return;
    if (this.persistedTargetsRevision !== revision) {
      this.persistedTargetsRevision = revision;
      this.persistedTargets.clear();
      this.persistedSeeds = undefined;
    }
    viewport = this.visibleSeedsRevision;
    // Viewport changes during the idle delay are already included below.
    // Consume only our automatic retry, preserving newer explicit admissions.
    if (this.persistedPending === request) this.persistedPending = undefined;
    const coordinator = this.runtime.bookAcquisitions?.();
    if (coordinator === undefined) return;
    let failure: Error | undefined;
    let complete = true;
    const prepareTargets = async (seeds: ReadingEntrySeed[], neighborOffset: number): Promise<void> => {
      for (const seed of seeds) {
        if (!this.textSeed(seed)) continue;
        const targetKey = this.key(seed.sourceId, seed.bookId);
        const offsetBit = 1 << (neighborOffset + 3);
        if (((this.persistedTargets.get(targetKey)?.offsets ?? 0) & offsetBit) !== 0) continue;
        if (!current()) return;
        const valid = this.captureValidity(seed.sourceId, seed.bookId);
        const requestCurrent = (): boolean => current() && valid();
        let styleWorkDispatched = false;
        try {
          const params: JsonObject = {
            sourceId: seed.sourceId, bookId: seed.bookId, neighborOffset,
          };
          if (neighborOffset === 0 && seed.sourceId === 'local' &&
            this.runtime.supportsCoreCapability?.('reading.entry.localImageStyle.v1') === true) {
            const sourcePath = await this.runtime.localBooks?.retainedLocalBookSourcePath(seed.bookId, requestCurrent);
            if (!requestCurrent()) return;
            if (sourcePath !== undefined) params['localSourcePath'] = sourcePath;
          }
          styleWorkDispatched = params['localSourcePath'] !== undefined;
          const result = await coordinator.request('reading.entry.prepare', params,
            { shouldCancel: (): boolean => !requestCurrent(), canDispatch: requestCurrent }, 'background');
          if (!requestCurrent()) return;
          if (persistentPreparationComplete(result.data, seed, neighborOffset)) {
            const previous = this.persistedTargets.get(targetKey);
            this.persistedTargets.set(targetKey, { sourceId: seed.sourceId,
              offsets: (previous?.offsets ?? 0) | offsetBit });
          } else complete = false;
        } catch (error) {
          if (!current()) return;
          // A failure in one book must not starve other current targets. Keep
          // the revision incomplete so a later admission can retry it.
          failure = error as Error;
        } finally {
          // Publication can succeed just before a cancelled response. Revoke
          // only this book's optional presentation even if that reply is lost;
          // canonical text, pending positions and the shelf pass stay current.
          if (styleWorkDispatched) this.invalidateImagePresentation(seed.sourceId, seed.bookId);
        }
        // One request at a time; give foreground intent a dispatch boundary.
        await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
      }
    };
    // The visible book's cached target must not wait for the whole-shelf
    // identity scan. This is the same bounded Core operation and owner as the
    // full pass; no extra body cache or network acquisition is introduced.
    const prioritySeeds = this.visibleSeeds.slice();
    await prepareTargets(prioritySeeds, 0);
    if (!current()) return;
    const suppliedSeeds = this.persistedSeeds ?? await loadSeeds(current);
    if (suppliedSeeds === undefined || !current()) return;
    const seeds = suppliedSeeds.filter((seed: ReadingEntrySeed): boolean => this.textSeed(seed)).slice(0, 12);
    if (this.persistedSeeds === undefined) this.persistedSeeds = seeds.map((seed: ReadingEntrySeed): ReadingEntrySeed =>
      ({ sourceId: seed.sourceId, bookId: seed.bookId, contentKind: seed.contentKind }));
    const prioritized = new Set(prioritySeeds.map((seed: ReadingEntrySeed): string => this.key(seed.sourceId, seed.bookId)));
    // Every book's current target still precedes every optional neighbour.
    for (const neighborOffset of [0, 1, -1]) {
      const targets = neighborOffset === 0 ? seeds.filter((seed: ReadingEntrySeed): boolean =>
        !prioritized.has(this.key(seed.sourceId, seed.bookId))) : seeds;
      await prepareTargets(targets, neighborOffset);
      if (!current()) return;
    }
    if (failure !== undefined) throw failure;
    // Do not spin on a cache miss or a budget deferral. The existing next
    // shelf/idle admission may retry this revision after its data changes.
    if (current() && complete) this.persistedCompletedRevision = revision;
  }

  setVisibleBooks(seeds: ReadingEntrySeed[]): void {
    if (this.closed) return;
    const selected: Map<string, ReadingEntrySeed> = new Map();
    for (const seed of seeds) {
      if (!this.textSeed(seed)) continue;
      if (selected.size >= VISIBLE_BOOK_LIMIT) break;
      if (seed.sourceId.trim().length === 0 || seed.bookId.trim().length === 0) continue;
      const key = this.key(seed.sourceId, seed.bookId);
      if (!selected.has(key)) selected.set(key, seed);
    }
    const selectedSeeds = Array.from(selected.values());
    const changed = selectedSeeds.length !== this.visibleSeeds.length || selectedSeeds.some((seed: ReadingEntrySeed, index: number): boolean =>
      seed.sourceId !== this.visibleSeeds[index].sourceId || seed.bookId !== this.visibleSeeds[index].bookId);
    this.visibleSeeds = selectedSeeds;
    if (changed) {
      // Cancel only this idle sweep's work, never content/position validity.
      // The next viewport must not be swallowed by an old sweep completing
      // the same shelf revision while its whole-shelf query is still running.
      this.visibleSeedsRevision += 1;
      if (this.persistedActive !== undefined && this.persistedPending === undefined)
        this.persistedPending = this.persistedActive;
    }
    if (!this.optionalMemoryEnabled) return;
    const next: Map<string, VisibleBookPreparation> = new Map();
    for (const [key, seed] of selected) {
      next.set(key, this.visible.get(key) ??
        { seed, attempted: false, active: false, retainedBytes: 0 });
    }
    this.visible = next;
    this.drain();
  }

  /** Manga owns its image-first entry; optional text warm-up cannot acquire it. */
  private textSeed(seed: ReadingEntrySeed): boolean {
    return (seed.contentKind ?? seed.remoteBookSeed?.contentKind ?? 'text') === 'text';
  }

  setPaused(paused: boolean): void {
    if (this.closed || this.paused === paused) return;
    this.paused = paused;
    this.pauseRevision += 1;
    if (!paused) this.drain();
  }

  releaseOptionalMemory(): void {
    // Cancel optional in-flight work and release retained bodies. An already
    // taken page keeps its independent content/position validity and resources.
    this.pauseRevision += 1;
    this.visible.clear();
  }

  setForeground(foreground: boolean, catalogAllowed?: boolean): void {
    if (this.closed || this.lifecycle.retired?.() === true) return;
    const changed = this.preparationForeground !== foreground;
    this.preparationForeground = foreground;
    if (catalogAllowed !== undefined) this.preparationCatalogAllowed = catalogAllowed;
    if (changed) {
      this.preparationNetworkEpoch += 1;
      this.publishPreparationNetwork(false, false);
      if (foreground) {
        this.unregisterPreparationNetwork ??= registerNetworkMetadataInvalidatedListener((): void => {
          void this.refreshPreparationNetwork();
        });
        void this.refreshPreparationNetwork();
      }
      this.lifecycle.networkChanged?.();
    }
    this.runtime.bookAcquisitions?.().visibilityChanged();
    this.wakeReadingPreparations();
    if (changed && foreground) {
      this.lifecycle.foregroundEntered?.();
      this.maintainMangaExpiry();
    }
  }

  noteReadingPreparationIntent(sourceId: string, bookId: string): void {
    if (sourceId === 'local' || this.runtime.supportsCoreCapability?.('reading.preparation.v1') !== true) return;
    const epoch = this.preparationIntentEpoch;
    const current = (): boolean => !this.closed && this.lifecycle.retired?.() !== true && epoch === this.preparationIntentEpoch;
    setTimeout((): void => {
      if (!current()) return;
      const params: JsonObject = { action: 'begin', sourceId, bookId, reason: 'read' };
      const options: RequestOptions = { shouldCancel: (): boolean => !current() };
      const request = this.runtime.requestBook === undefined
        ? this.runtime.request('reading.preparation', params, options)
        : this.runtime.requestBook('reading.preparation', params, options, 'background');
      void request.then((): void => { if (current()) this.wakeReadingPreparations(); })
        .catch((error: Error): void => {
          if (!current() || error instanceof BookRequestNotDispatchedError) return;
          hilog.warn(LOG_DOMAIN, 'Reader', 'Reading preparation intent: %{private}s', errorMessageOf(error));
        });
    }, 0);
  }

  advanceIntentEpoch(): void {
    this.preparationIntentEpoch += 1;
  }

  observeDeepReadingPrefetchNetwork(advance: () => void): () => void {
    if (this.closed || this.lifecycle.retired?.() === true) return (): void => {};
    const observers = this.deepReadingPrefetchObservers ??= new Set<() => void>();
    observers.add(advance);
    return (): void => { observers.delete(advance); };
  }

  deepReadingPrefetchNetworkAllowed(): boolean {
    return !this.closed && this.lifecycle.retired?.() !== true && this.preparationForeground &&
      this.preparationNetworkDeepAllowed;
  }

  canDeepReadingPrefetchWrite(current: () => boolean): Promise<boolean> {
    return this.lifecycle.downloadStorage?.().canPrefetchTextChapter(
      (): boolean => current() && this.deepReadingPrefetchNetworkAllowed(),
    ) ?? Promise.resolve(false);
  }

  isMangaPreparationForeground(): boolean {
    return !this.closed && this.lifecycle.retired?.() !== true && this.preparationForeground;
  }

  maintainMangaExpiry(): void {
    if (!this.closed && this.lifecycle.retired?.() !== true) this.lifecycle.maintainMangaExpiry?.();
  }

  take(sourceId: string, bookId: string): PreparedReadingEntrySnapshot | undefined {
    if (!this.optionalMemoryEnabled) return undefined;
    const key = this.key(sourceId, bookId);
    const entry = this.visible.get(key);
    const snapshot = entry?.snapshot;
    if (snapshot === undefined || !snapshot.isCurrent()) return undefined;
    this.visible.delete(key);
    return snapshot;
  }

  captureValidity(sourceId: string, bookId: string): () => boolean {
    return this.captureChange(sourceId, bookId, 'entry', true);
  }

  captureContentValidity(sourceId: string, bookId: string, allowTeardownDrain: boolean = false): () => boolean {
    return this.captureChange(sourceId, bookId, 'content', allowTeardownDrain);
  }

  captureMangaImageContentValidity(sourceId: string, bookId: string): () => boolean {
    return this.captureChange(sourceId, bookId, 'images', false);
  }

  readingProjectionRevision(sourceId: string, bookId: string): number {
    return this.changeFor(sourceId, bookId, 'images');
  }

  private changeFor(sourceId: string, bookId: string, kind: keyof PreparationChange): number {
    return Math.max(this.changes.get('')?.[kind] ?? 0, this.changes.get(this.key(sourceId, ''))?.[kind] ?? 0,
      this.changes.get(this.key(sourceId, bookId))?.[kind] ?? 0);
  }

  private captureChange(sourceId: string, bookId: string, kind: keyof PreparationChange, allowRetired: boolean): () => boolean {
    const revision = this.changeFor(sourceId, bookId, kind);
    return (): boolean => !this.closed && (allowRetired || this.lifecycle.retired?.() !== true) &&
      this.changeFor(sourceId, bookId, kind) === revision;
  }

  /** Apply dependency changes from a successful Core result. In-flight work
   * continues under Core's transaction and version checks. */
  observeCoreChange(method: string, params: JsonObject, data: JsonObject): boolean {
    const catalog = method === 'book.toc' && data['catalogInstalled'] !== false;
    const rollback = method === 'source.switch.rollback' && data['changed'] === true;
    if (!catalog && !rollback && !affectsSnapshot(method, params)) return false;
    const content = method !== 'reading.progress.update';
    const images = content && !catalog && method !== 'bookshelf.add';
    const membership = content || params['transactionId'] !== undefined;
    for (const scope of mutationScopes(method, rollback ? data : params)) {
      const key = scope.kind === 'global' ? '' : this.key(scope.sourceId, scope.kind === 'book' ? scope.bookId : '');
      this.invalidateScope(scope, membership);
      if (scope.kind === 'global' && images) this.changes.clear();
      this.recordChange(key, content, images);
    }
    this.drain();
    return true;
  }

  private recordChange(key: string, content: boolean, images: boolean): void {
    const old: PreparationChange = this.changes.get(key) ?? { entry: 0, content: 0, images: 0 };
    const revision = ++this.changeRevision;
    this.changes.set(key, { entry: revision, content: content ? revision : old.content, images: images ? revision : old.images });
  }

  /** A global cleanup receipt expires only matching cached preparation; it
   * never revokes another protected chapter or an owned download image epoch. */
  invalidateCachedChapters(chapters: { sourceId: string; bookId: string; chapterIndex: number }[]): void {
    for (const chapter of chapters) {
      if (!Number.isSafeInteger(chapter.chapterIndex) || chapter.chapterIndex < 0) continue;
      const key = this.key(chapter.sourceId, chapter.bookId);
      const entry = this.visible.get(key);
      if (entry?.snapshot?.chapter?.chapterIndex === chapter.chapterIndex) this.invalidateImagePresentation(chapter.sourceId, chapter.bookId);
      this.persistedTargets.delete(key);
    }
    if (chapters.length > 0) this.persistedCompletedRevision = '';
  }

  close(): void {
    this.closed = true;
    this.preparationForeground = false;
    this.preparationCatalogAllowed = false;
    this.preparationNetworkEpoch += 1;
    this.preparationNetworkAllowed = false;
    this.preparationNetworkDeepAllowed = false;
    this.unregisterPreparationNetwork?.();
    this.unregisterPreparationNetwork = undefined;
    this.deepReadingPrefetchObservers?.clear();
    if (this.preparationWakeTimer >= 0) clearTimeout(this.preparationWakeTimer);
    this.preparationWakeTimer = -1;
    this.persistedPending = undefined;
    this.changes.clear();
    this.visible.clear();
    this.visibleSeeds = [];
    this.persistedSeeds = undefined;
    this.persistedTargets.clear();
  }

  wakeReadingPreparations(): void {
    if (this.closed || !this.preparationForeground || this.preparationWakeTimer >= 0 ||
      this.runtime.supportsCoreCapability?.('reading.preparation.v1') !== true) return;
    this.preparationWakeTimer = setTimeout((): void => {
      this.preparationWakeTimer = -1;
      const allowed = (): boolean => !this.closed && this.preparationForeground &&
        this.preparationNetworkAllowed;
      if (!allowed()) return;
      const coordinator = this.runtime.bookAcquisitions?.();
      void coordinator?.resumeReadingPreparations(allowed,
        (): boolean => allowed() && this.preparationCatalogAllowed).catch((error: Error): void => {
        if (!this.closed) {
          hilog.warn(LOG_DOMAIN, 'Reader', 'Shelf preparation: %{private}s', errorMessageOf(error));
        }
      });
    }, 250);
  }

  private async refreshPreparationNetwork(): Promise<void> {
    const epoch = ++this.preparationNetworkEpoch;
    this.publishPreparationNetwork(false, false);
    if (this.closed || !this.preparationForeground || this.lifecycle.retired?.() === true) return;
    try {
      const admission = await readPreparationNetworkAdmission();
      if (this.closed || !this.preparationForeground || epoch !== this.preparationNetworkEpoch) return;
      this.publishPreparationNetwork(admission.allowed, admission.deep);
    } catch (_) {
      // Optional preparation remains denied while platform network facts are unavailable.
      if (epoch === this.preparationNetworkEpoch) this.publishPreparationNetwork(false, false);
    }
  }

  private publishPreparationNetwork(allowed: boolean, deep: boolean): void {
    if (this.closed || this.preparationNetworkAllowed === allowed && this.preparationNetworkDeepAllowed === deep) return;
    this.preparationNetworkAllowed = allowed;
    this.preparationNetworkDeepAllowed = deep;
    this.runtime.bookAcquisitions?.().visibilityChanged();
    this.lifecycle.networkChanged?.();
    this.wakeReadingPreparations();
    this.deepReadingPrefetchObservers?.forEach((observer: () => void): void => {
      try { observer(); } catch (_) { /* A network observer cannot break the runtime. */ }
    });
  }

  private invalidateImagePresentation(sourceId: string, bookId: string): void {
    this.recordChange(this.key(sourceId, bookId), false, false);
    const entry = this.visible.get(this.key(sourceId, bookId));
    if (entry !== undefined) {
      entry.snapshot = undefined;
      entry.retainedBytes = 0;
      entry.attempted = false;
    }
  }

  private invalidateScope(scope: PreparationMutationScope, membership: boolean): void {
    this.persistedCompletedRevision = '';
    this.persistedMutationRevision += 1;
    if (scope.kind === 'global') this.persistedTargets.clear();
    else if (scope.kind === 'book') this.persistedTargets.delete(this.key(scope.sourceId, scope.bookId));
    else for (const [key, target] of this.persistedTargets) {
      if (target.sourceId === scope.sourceId) this.persistedTargets.delete(key);
    }
    // Ordinary progress changes a book's target chapter, not shelf membership.
    // Other writes can change membership even before its page revision arrives.
    if (membership) this.persistedSeeds = undefined;
    for (const entry of this.visible.values()) {
      if (scope.kind !== 'global' && (scope.sourceId !== entry.seed.sourceId ||
        (scope.kind === 'book' && scope.bookId !== entry.seed.bookId))) continue;
      entry.snapshot = undefined;
      entry.retainedBytes = 0;
      entry.attempted = false;
    }
  }

  private retainedBytes(): number {
    let bytes = 0;
    for (const entry of this.visible.values()) bytes += entry.retainedBytes;
    return bytes;
  }

  private drain(): void {
    if (!this.optionalMemoryEnabled || this.closed || this.paused ||
      this.runtime.supportsCoreCapability?.('reading.entry.snapshot.v1') !== true) return;
    for (const [key, entry] of this.visible) {
      if (this.active >= PREPARATION_CONCURRENCY) return;
      if (entry.attempted || entry.active) continue;
      const validity = this.captureValidity(entry.seed.sourceId, entry.seed.bookId);
      entry.attempted = true;
      entry.active = true;
      this.active += 1;
      const pauseRevision = this.pauseRevision;
      const current = (): boolean => !this.paused && this.pauseRevision === pauseRevision &&
        this.visible.get(key) === entry && validity();
      void this.prepare(entry.seed, current, validity).then((snapshot: PreparedReadingEntrySnapshot | undefined): void => {
        if (snapshot !== undefined && current()) {
          const bytes = preparationSnapshotBytes(snapshot);
          if (bytes <= PREPARATION_ITEM_BYTES && bytes + this.retainedBytes() <= PREPARATION_RETAINED_BYTES) {
            entry.snapshot = snapshot;
            entry.retainedBytes = bytes;
            entry.attempted = true;
          }
        }
      }).catch((_error: Error): void => {
        // A failed optional preparation is one miss; normal reader entry owns error handling.
      }).finally((): void => {
        this.active -= 1;
        entry.active = false;
        if (this.visible.get(key) === entry && entry.snapshot === undefined &&
          (!validity() || this.pauseRevision !== pauseRevision)) entry.attempted = false;
        this.drain();
      });
    }
  }

  private async prepare(seed: ReadingEntrySeed, current: () => boolean,
    valid: () => boolean): Promise<PreparedReadingEntrySnapshot | undefined> {
    const coordinator = this.runtime.bookAcquisitions?.();
    const background: ReadingGatewayRuntime = {
      allowSourceContentCorrection: false,
      supportsCoreCapability: (capability: string): boolean => this.runtime.supportsCoreCapability?.(capability) === true,
      request: (method: string, params: JsonObject = {}, options: RequestOptions = {}): Promise<ReaderCoreResultEvent> => {
        if (!current() || (method !== 'reading.entry.snapshot' && method !== 'reading.document.window'))
          return Promise.reject(new Error('READING_ENTRY_PREPARATION_CANCELLED'));
        const guarded: RequestOptions = { ...options, shouldCancel: (): boolean => !current() || options.shouldCancel?.() === true };
        return coordinator === undefined ? this.runtime.request(method, params, guarded) :
          coordinator.request(method, params, { ...guarded, canContinue: current }, 'background');
      },
    };
    if (seed.sourceId !== 'local' &&
      (seed.remoteBookSeed?.sourceId !== seed.sourceId || seed.remoteBookSeed.bookId !== seed.bookId)) return undefined;
    const cached = await readReadingEntrySnapshot(background, seed.sourceId, seed.bookId, undefined, current, undefined, 8192);
    if (cached === undefined || cached.chapter.sourceCorrectionRequired === true || !current()) return undefined;
    const mode = readingParagraphBoundaryMode(seed.sourceId, seed.bookKind);
    const snapshot = await qualifyOrExtendReadingEntryWindow(background, cached, mode, current);
    if (!current()) return undefined;
    return { ...snapshot, sourceId: seed.sourceId, bookId: seed.bookId, gateway: cachedEntrySessionHint,
      toc: { bookId: seed.bookId, entries: readingEntryToc(snapshot) }, catalogPending: true, isCurrent: valid };
  }

  private key(sourceId: string, bookId: string): string { return JSON.stringify([sourceId, bookId]); }
}

function preparationTextBytes(value: string | undefined): number { return value === undefined ? 0 : value.length * 2; }

/** Retained UTF-16 payload plus DTO/reference allowances, not a VM heap claim.
 * Counting typed fields avoids allocating another full JSON copy of a chapter.
 * The pool never owns decoded/native image handles. Core/RPC transient response
 * allocation and the foreground reader's separate working set are not this pool.
 */
function preparationMetadataBytes(toc: LocalReadingToc, progress: LocalReadingProgressState): number {
  let bytes = 1024 + preparationTextBytes(toc.bookId);
  for (const entry of toc.entries) {
    bytes += 128 + preparationTextBytes(entry.title);
    for (const mark of entry.bookmarks ?? []) {
      bytes += 256 + preparationTextBytes(mark.chapterTitle) + preparationTextBytes(mark.content) +
        preparationTextBytes(mark.bookText);
    }
  }
  if (progress.kind === 'restored') bytes += preparationTextBytes(progress.progress.bodyVersion) +
    preparationTextBytes(progress.progress.processingVersion) + preparationTextBytes(progress.progress.locationRevision);
  return bytes;
}

function preparationSnapshotBytes(snapshot: PreparedReadingEntrySnapshot): number {
  const chapter = snapshot.chapter;
  let bytes = preparationMetadataBytes(snapshot.toc, snapshot.progress) + 512 +
    preparationTextBytes(chapter.sourceId) + preparationTextBytes(chapter.bookId) +
    preparationTextBytes(chapter.chapterTitle) + preparationTextBytes(chapter.chapterUrl) + preparationTextBytes(chapter.content) +
    preparationTextBytes(chapter.contentVersion) + preparationTextBytes(chapter.bodyVersion) + preparationTextBytes(chapter.processingVersion);
  for (const bodyImage of chapter.images) {
    if (bodyImage.pixelMap !== undefined) return Number.POSITIVE_INFINITY;
    bytes += 256 + preparationTextBytes(bodyImage.source) + preparationTextBytes(bodyImage.baseUrl) +
      preparationTextBytes(bodyImage.fileUri) + preparationTextBytes(bodyImage.revision);
  }
  return bytes;
}
