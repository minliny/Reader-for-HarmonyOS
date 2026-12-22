import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { getCurrentRuntimeOwner, isCurrentRuntimeOwner } from '../../../app/ReaderRuntimeIdentity';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReadingOfflineGateway, type DeepPrefetchOutcome, type ReadingOfflineBookProgress } from './ReadingOfflineGateway';
import type { RemoteReadingSession, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
import { ReadingPositionGateway } from './ReadingPositionGateway';
import { ReadingSessionGateway } from './ReadingSessionGateway';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { createRemoteReadingIdentity, type RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { sameRemoteSessionEvidence, canAppendRemoteReadingCatalog, mergeReadingDownloadStates } from './RemoteReadingEvidence';
const CATALOG_REFRESH_NEAR_END = 3;
const CATALOG_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
const CATALOG_REFRESH_RETRY_INTERVAL_MS = 30 * 1000;
const READING_WINDOW_RETRY_INTERVAL_MS = 30_000;
const DEEP_PREFETCH_CACHE_OBSERVATION_MS = 30_000;
const DEEP_PREFETCH_HEADROOM_CACHE_MS = 60_000;

export class ReadingPrefetchSessionToken {
  private active: boolean = true;

  isActive(): boolean {
    return this.active;
  }

  cancel(): void {
    this.active = false;
  }
}

export interface ReadingPrefetchLease {
  /** Captured page navigation/session/lifecycle admission, never a fresh ID. */
  isCurrent: () => boolean;
  displayedSession: () => RemoteReadingSession | undefined;
  directory: () => LocalReadingTocEntry[];
  projected: (entries: LocalReadingTocEntry[]) => void;
  refreshed: (session: RemoteReadingSession) => void;
  diagnostic: (stage: 'window' | 'catalog', message: string) => void;
  manualBusy?: () => boolean;
}
export type ReadingPrefetchMode = 'reader' | 'shelf' | 'opportunistic';
export interface ReadingPrefetchActivity {
  chapterIndex: number;
  chapterOffset: number;
  active: boolean;
  playing: boolean;
  interacted?: boolean;
  yieldToReading?: boolean;
}
interface DeepReadingWindow {
  session: RemoteReadingSession;
  lease: ReadingPrefetchLease;
  sessionToken?: ReadingPrefetchSessionToken;
  current: () => boolean;
  onShelf: () => boolean;
  chapterIndex: number;
  progressChapterIndex: number;
  chapterOffset: number;
  active: boolean;
  playing: boolean;
  refilling: boolean;
  attempted: Set<number>;
  settled: boolean;
  cacheObservation?: { at: number; indexes: Set<number> };
}
interface ReadingWindowConsumer {
  session: RemoteReadingSession;
  lease: ReadingPrefetchLease;
  sessionToken?: ReadingPrefetchSessionToken;
  current: () => boolean;
}
interface ReadingWindowIntent {
  key: string;
  session: RemoteReadingSession;
  startInclusive: number;
  endExclusive: number;
  consumers: Set<ReadingWindowConsumer>;
  isCurrent: () => boolean;
  canDispatch?: () => boolean;
}

interface ReadableCatalog {
  entries: RemoteReadingTocEntry[];
  indexes: number[];
  positions: Map<number, number>;
}

interface CatalogRefresh {
  confirmedAt?: number;
  attemptedAt?: number;
  sessionToken?: ReadingPrefetchSessionToken;
  current?: () => boolean;
}

interface WindowCompletion {
  intent: ReadingWindowIntent;
  retryAt: number;
  readonly entries: LocalReadingTocEntry[];
}

/** Existing optional reader cache/catalog producer. Owns work selection,
 * coalescing, admission, backoff and publication; never Core's lease protocol,
 * retained reader trees or navigation. Explicit shelf jobs remain per book. */
export class ReadingPrefetchHost {
  private static readonly hosts = new WeakMap<ReaderRuntimeOwner, ReadingPrefetchHost>();
  private readonly runtime: ReaderRuntimeOwner;
  private readonly offline: ReadingOfflineGateway;
  private readonly loadWindow: ReadingOfflineGateway['prefetchWindow'];
  private lifecycle: number = 0;
  private latest: ReadingWindowIntent | undefined;
  private pending: ReadingWindowIntent | undefined;
  private completed: WindowCompletion | undefined;
  private task: Promise<void> | undefined;
  private catalog: ReadableCatalog | undefined;
  private catalogRefresh: Map<string, CatalogRefresh> = new Map();
  private trial: ReadingTrialClock = new ReadingTrialClock();
  private breaker: ReadingDeepPrefetchBreaker = new ReadingDeepPrefetchBreaker();
  private deep: DeepReadingWindow | undefined;
  private deepTask: Promise<void> | undefined;
  private deepWake: { at: number; timer: number } | undefined;
  private deepRevision: number = 0;
  private deepNextStepAt: number = 0;
  private stopDeepNetwork: (() => void) | undefined;
  private stopForegroundWork: (() => void) | undefined;
  private deepHeadroomCache: { at: number; allowed: boolean } | undefined;

  constructor(runtime: ReaderRuntimeOwner = getCurrentRuntimeOwner() as ReaderRuntimeOwner,
    loadWindow?: ReadingOfflineGateway['prefetchWindow']) {
    this.runtime = runtime;
    this.offline = new ReadingOfflineGateway(runtime);
    this.loadWindow = loadWindow ?? ((session, start, end, current, canDispatch): Promise<ReadingOfflineBookProgress> =>
      this.offline.prefetchWindow(session, start, end, current, canDispatch));
  }

  static forRuntime(runtime: ReaderRuntimeOwner = getCurrentRuntimeOwner() as ReaderRuntimeOwner): ReadingPrefetchHost {
    if (!isCurrentRuntimeOwner(runtime)) throw new Error('READING_PREFETCH_OWNER_RETIRED');
    let host = ReadingPrefetchHost.hosts.get(runtime);
    if (host === undefined) {
      host = new ReadingPrefetchHost(runtime);
      const owned = host;
      ReadingPrefetchHost.hosts.set(runtime, owned);
      registerLibraryActivationCacheReset((): void => owned.retire(), runtime);
      readerForegroundWork(runtime).onClose((): void => owned.retire());
    }
    return host;
  }

  createSessionToken(): ReadingPrefetchSessionToken {
    return new ReadingPrefetchSessionToken();
  }

  retireSession(token: ReadingPrefetchSessionToken): void {
    token.cancel();
    if (this.removeTokenFromIntent(this.latest, token)) this.latest = undefined;
    if (this.removeTokenFromIntent(this.pending, token)) this.pending = undefined;
    if (this.removeTokenFromIntent(this.completed?.intent, token)) this.completed = undefined;
    for (const [key, refresh] of this.catalogRefresh) {
      if (refresh.sessionToken === token) {
        refresh.current = undefined;
        refresh.sessionToken = undefined;
        if (refresh.confirmedAt === undefined) {
          this.catalogRefresh.delete(key);
        }
      }
    }
    if (this.deep?.sessionToken === token) this.retireDeepReading();
  }

  retire(): void {
    this.lifecycle += 1;
    this.latest = undefined;
    this.pending = undefined;
    this.completed = undefined;
    this.catalog = undefined;
    this.deepHeadroomCache = undefined;
    for (const refresh of this.catalogRefresh.values()) {
      refresh.current = undefined;
    }
    this.catalogRefresh.clear();
    this.retireDeepReading();
    // Leave the current drain in charge until Core's exact lease reports settle.
  }

  retireDeepReading(): void {
    this.trial.pause(Date.now());
    this.deep = undefined;
    this.interruptDeep();
    this.stopDeepNetwork?.(); this.stopDeepNetwork = undefined;
    this.stopForegroundWork?.(); this.stopForegroundWork = undefined;
  }

  observeReading(session: RemoteReadingSession, activity: ReadingPrefetchActivity,
    lease: ReadingPrefetchLease, onShelf: () => boolean, sessionToken?: ReadingPrefetchSessionToken): void {
    if ((session.contentKind !== 'text' || session.identity.sourceId === 'local') ||
      session.acquisitionMode !== 'online' || !lease.isCurrent() ||
      (sessionToken !== undefined && !sessionToken.isActive())) return;
    const now = Date.now(), prior = this.deep;
    if (prior === undefined || !prior.current() || !sameRemoteSessionEvidence(prior.session, session) ||
      prior.sessionToken !== sessionToken) {
      if (!activity.active) return;
      this.interruptDeep();
      const contentCurrent = this.runtime.readingEntryPreparations?.().captureContentValidity(
        session.identity.sourceId, session.identity.bookId) ?? ((): boolean => true);
      this.deep = { session, lease, sessionToken, onShelf, chapterIndex: activity.chapterIndex, progressChapterIndex: activity.chapterIndex,
        chapterOffset: activity.chapterOffset,
        active: false, playing: false, refilling: false, settled: false, attempted: new Set<number>(),
        current: (): boolean => isCurrentRuntimeOwner(this.runtime) && contentCurrent() &&
          (sessionToken === undefined || sessionToken.isActive()) &&
          lease.isCurrent() && sameRemoteSessionEvidence(lease.displayedSession(), session) };
      this.stopDeepNetwork ??= this.runtime.readingEntryPreparations().observeDeepReadingPrefetchNetwork((): void => {
        this.interruptDeep();
        this.wakeDeep();
      });
      this.stopForegroundWork ??= this.runtime.bookAcquisitions().observeForegroundReadingWork((): void => {
        if (this.runtime.bookAcquisitions().hasForegroundReadingWork()) this.interruptDeep();
        this.wakeDeep();
      });
    }
    const work = this.deep;
    if (work === undefined) return;
    const needsImmediateWindow = activity.active && (!work.active || activity.chapterIndex !== work.chapterIndex);
    if (!activity.active || activity.yieldToReading === true || lease.manualBusy?.() === true) this.interruptDeep();
    if (activity.active) this.moveDeepWindow(work, activity.chapterIndex);
    work.active = activity.active;
    work.playing = activity.playing;
    this.trial.observe(this.key(session.identity), now, activity.active, activity.playing, false, activity.interacted);
    if (needsImmediateWindow) void this.prefetch(session, activity.chapterIndex, lease, 'reader', undefined, sessionToken)
      .catch((error: Error): void => this.diagnostic(lease, 'window', errorMessageOf(error)));
    this.wakeDeep();
  }

  /** Only accepted position changes count as reading advancement. A ready or
   * repeated persistence receipt alone cannot qualify a trial. */
  noteReadingProgress(session: RemoteReadingSession, chapterIndex: number, chapterOffset: number): void {
    const work = this.deep;
    if (work === undefined || !work.active || !work.current() || !sameRemoteSessionEvidence(work.session, session)) return;
    const advanced = chapterIndex !== work.progressChapterIndex || chapterOffset !== work.chapterOffset;
    work.progressChapterIndex = chapterIndex;
    work.chapterOffset = chapterOffset;
    if (advanced) this.trial.observe(this.key(session.identity), Date.now(), true, work.playing, true);
    this.wakeDeep();
  }

  private moveDeepWindow(work: DeepReadingWindow, chapterIndex: number): void {
    if (work.chapterIndex === chapterIndex) return;
    this.interruptDeep();
    const positions = this.readableCatalog(work.session).positions;
    const prior = positions.get(work.chapterIndex), next = positions.get(chapterIndex);
    if (work.settled || prior === undefined || next === undefined || Math.abs(prior - next) !== 1) {
      work.refilling = false;
      work.attempted.clear();
    }
    work.chapterIndex = chapterIndex;
    work.settled = false;
  }

  private interruptDeep(): void {
    this.deepRevision += 1;
    if (this.deepWake !== undefined) clearTimeout(this.deepWake.timer);
    this.deepWake = undefined;
    this.deepNextStepAt = Date.now() + DEEP_PREFETCH_STEP_INTERVAL_MS;
  }

  private wakeDeep(): void {
    const work = this.deep;
    if (work === undefined || !work.active || !work.current()) {
      this.trial.pause(Date.now());
      return;
    }
    if (work.settled || this.deepTask !== undefined || !this.deepEligible(work)) return;
    const { indexes, positions } = this.readableCatalog(work.session);
    const position = positions.get(work.chapterIndex);
    if (position === undefined || position + 3 >= indexes.length) return;
    const now = Date.now(), key = this.key(work.session.identity);
    const observed = work.cacheObservation;
    if (!work.refilling && observed !== undefined && now >= observed.at && now - observed.at < DEEP_PREFETCH_CACHE_OBSERVATION_MS &&
      !hasDeepPrefetchLowWater(indexes, position, (index: number): boolean => observed.indexes.has(index))) return;
    const delay = this.trial.delay(key, now, work.onShelf(), position);
    if (delay === undefined) return;
    const wakeAt = Math.max(now + delay, this.deepNextStepAt, this.breaker.blockedUntil(work.session.identity.sourceId, now) ?? 0);
    if (this.deepWake !== undefined && this.deepWake.at <= wakeAt) return;
    if (this.deepWake !== undefined) clearTimeout(this.deepWake.timer);
    const timer = setTimeout((): void => {
      this.deepWake = undefined;
      if (!work.current() || work !== this.deep || !work.active) {
        this.wakeDeep();
        return;
      }
      const at = Date.now();
      if (at < wakeAt || this.trial.delay(key, at, work.onShelf(), position) !== 0) {
        this.wakeDeep();
        return;
      }
      const revision = this.deepRevision;
      const current = (): boolean => revision === this.deepRevision && this.deepEligible(work);
      if (!current()) { this.wakeDeep(); return; }
      this.deepTask = this.runDeepStep(work, position, current).finally((): void => {
        this.deepTask = undefined;
        this.deepNextStepAt = Math.max(this.deepNextStepAt, Date.now() + DEEP_PREFETCH_STEP_INTERVAL_MS);
        this.wakeDeep();
      });
    }, wakeAt - now);
    this.deepWake = { at: wakeAt, timer };
  }

  private deepEligible(work: DeepReadingWindow): boolean {
    return work === this.deep && work.active && work.current() && work.lease.manualBusy?.() !== true &&
      this.task === undefined && !this.runtime.bookAcquisitions().hasForegroundReadingWork() &&
      this.runtime.readingEntryPreparations().deepReadingPrefetchNetworkAllowed();
  }

  private async runDeepStep(work: DeepReadingWindow, position: number, current: () => boolean): Promise<void> {
    let index: number | undefined;
    try {
      const availability = await this.offline.loadTextPrefetchAvailability(work.session, current);
      if (!current()) return;
      work.cacheObservation = { at: Date.now(), indexes: availability.cached };
      const excluded = new Set<number>([...work.attempted, ...availability.reserved]);
      index = nextDeepPrefetchChapter(this.readableCatalog(work.session).indexes, position,
        (item: number): boolean => availability.cached.has(item), excluded, work.refilling);
      if (index === undefined) {
        work.refilling = false;
        work.settled = true;
        return;
      }
      const headroomNow = Date.now();
      let admitted: boolean;
      if (this.deepHeadroomCache !== undefined && headroomNow >= this.deepHeadroomCache.at &&
        headroomNow - this.deepHeadroomCache.at < DEEP_PREFETCH_HEADROOM_CACHE_MS) {
        admitted = this.deepHeadroomCache.allowed;
      } else {
        admitted = await this.runtime.readingEntryPreparations().canDeepReadingPrefetchWrite(current)
          .catch((): boolean => false);
        if (current()) this.deepHeadroomCache = { at: Date.now(), allowed: admitted };
      }
      if (!admitted) {
        this.deepNextStepAt = Date.now() + CATALOG_REFRESH_RETRY_INTERVAL_MS;
        return;
      }
      if (!current()) return;
      work.refilling = true;
      const chapter = await this.offline.prefetchTextChapter(work.session, index, current);
      if (!current()) return;
      availability.cached.add(index);
      this.breaker.record(work.session.identity.sourceId, Date.now(), 'success');
      this.publish([chapter], work.session, current, work.lease);
    } catch (error) {
      if (!current()) return;
      if (index === undefined) {
        this.deepNextStepAt = Date.now() + CATALOG_REFRESH_RETRY_INTERVAL_MS;
        return;
      }
      work.attempted.add(index);
      const outcome: DeepPrefetchOutcome = this.offline.deepPrefetchFailure(error as Error);
      const sourceId = work.session.identity.sourceId, now = Date.now();
      this.breaker.record(sourceId, now, outcome);
      if (this.breaker.blockedUntil(sourceId, now) !== undefined) {
        work.refilling = false;
        work.attempted.clear();
      }
    }
  }

  noteCatalogRefresh(identity: RemoteReadingIdentity, lastCheckAt: number | undefined): void {
    if (lastCheckAt === undefined || !Number.isFinite(lastCheckAt)) return;
    const key = this.key(identity);
    this.pruneSettledTimes(Date.now());
    const refresh = this.catalogRefresh.get(key) ?? {};
    refresh.confirmedAt = Math.max(refresh.confirmedAt ?? 0, lastCheckAt * 1000);
    this.catalogRefresh.set(key, refresh);
  }

  async prefetch(session: RemoteReadingSession, preferredChapterIndex: number | undefined,
    lease: ReadingPrefetchLease, mode: ReadingPrefetchMode = 'opportunistic', canDispatch?: () => boolean,
    sessionToken?: ReadingPrefetchSessionToken): Promise<void> {
    if (session.contentKind === 'manga') return;
    const readerOwned = mode === 'reader';
    const current = this.captureCurrent(session, lease, readerOwned, true, sessionToken);
    if (!current()) return;
    const catalog = this.readableCatalog(session);
    let chapterIndex = preferredChapterIndex;
    if (chapterIndex === undefined) {
      const identity = createRemoteReadingIdentity(session.identity.sourceId, session.identity.bookId);
      const progress = await new ReadingPositionGateway(this.runtime).read(identity, current);
      if (!current()) return;
      chapterIndex = progress.kind === 'restored' ? progress.progress.chapterIndex : catalog.indexes[0];
    }
    const position = chapterIndex === undefined ? undefined : catalog.positions.get(chapterIndex);
    if (position === undefined) return;
    const window = immediateReadingPrefetchWindow(catalog.indexes, position);
    if (window === undefined) return;
    const key = JSON.stringify([this.key(session.identity), session.sourceVersion, session.catalogVersion,
      session.contextVersion, this.lifecycle, window.startInclusive, window.endExclusive]);
    const consumer: ReadingWindowConsumer = { session, lease, sessionToken, current };
    if (!readerOwned) {
      const foreground = readerForegroundWork(this.runtime);
      while (canDispatch?.() === false && !foreground.isForeground()) {
        if (!await foreground.waitForForeground(current)) return;
      }
      if (!current()) return;
      const singleIntent: ReadingWindowIntent = {
        key,
        ...window,
        session,
        consumers: new Set<ReadingWindowConsumer>([consumer]),
        isCurrent: (): boolean => this.pruneConsumers(singleIntent).length > 0,
        canDispatch,
      };
      const result = await this.readWindow(singleIntent);
      if (mode === 'shelf' && current() && result.failedChapters > 0) throw new Error('部分章节预加载未完成');
      return;
    }
    const completed = this.completed;
    if (completed?.intent.key === key && this.hasActiveConsumer(completed.intent) && Date.now() < completed.retryAt) {
      if (this.addConsumer(completed.intent, consumer)) {
        this.publish(completed.entries, session, current, lease);
      }
      return;
    }
    if (this.task !== undefined && this.latest?.key === key && this.latest.isCurrent()) {
      this.addConsumer(this.latest, consumer);
      return this.task;
    }
    const intent: ReadingWindowIntent = {
      key,
      ...window,
      session,
      consumers: new Set<ReadingWindowConsumer>([consumer]),
      isCurrent: (): boolean => this.latest === intent && this.pruneConsumers(intent).length > 0,
    };
    this.latest = intent;
    this.pending = intent;
    if (this.task === undefined) {
      if (this.deep !== undefined) this.interruptDeep();
      this.task = this.drain();
    }
    return this.task;
  }

  nearEnd(session: RemoteReadingSession, chapterIndex: number): boolean {
    if (session.contentKind === 'manga') return false;
    const { indexes, positions } = this.readableCatalog(session);
    const position = positions.get(chapterIndex);
    return position !== undefined && indexes.length - position - 1 <= CATALOG_REFRESH_NEAR_END;
  }

  async refreshNearEnd(session: RemoteReadingSession, lease: ReadingPrefetchLease,
    sessionToken?: ReadingPrefetchSessionToken): Promise<void> {
    if (session.contentKind === 'manga') return;
    const current = this.captureCurrent(session, lease, true, false, sessionToken);
    if (!current()) return;
    const key = this.key(session.identity), now = Date.now();
    this.pruneSettledTimes(now);
    const refresh = this.catalogRefresh.get(key) ?? {};
    if (refresh.current !== undefined ||
      (refresh.confirmedAt !== undefined && now - refresh.confirmedAt < CATALOG_REFRESH_INTERVAL_MS) ||
      (refresh.attemptedAt !== undefined && now - refresh.attemptedAt < CATALOG_REFRESH_RETRY_INTERVAL_MS)) return;
    refresh.attemptedAt = now;
    refresh.sessionToken = sessionToken;
    refresh.current = current;
    this.catalogRefresh.set(key, refresh);
    try {
      const refreshed = await ReadingSessionGateway.acquireRemoteSession(this.runtime, { ...session.identity, detailUrl: session.detailUrl,
        title: session.book.title, author: session.book.author, coverUrl: session.book.coverUrl,
        intro: session.book.intro, kind: session.book.kind, lastChapter: session.book.lastChapter,
        sourceVersion: session.sourceVersion,
        searchVariables: session.continuationVariables,
      }, { isCurrent: current, forceRefresh: true });
      if (!current() || this.catalogRefresh.get(key) !== refresh) return;
      if (refreshed.contentKind === 'manga' || !canAppendRemoteReadingCatalog(session, refreshed))
        throw new Error('READING_CATALOG_REFRESH_REQUIRES_REOPEN');
      refresh.confirmedAt = Date.now();
      try { lease.refreshed(refreshed); } catch (_) { /* UI delivery cannot undo catalog acceptance. */ }
    } catch (error) { if (current()) this.diagnostic(lease, 'catalog', errorMessageOf(error)); }
    finally { if (this.catalogRefresh.get(key) === refresh) refresh.current = undefined; }
  }

  private captureCurrent(session: RemoteReadingSession, lease: ReadingPrefetchLease, readerOwned: boolean,
    protectContent: boolean, sessionToken?: ReadingPrefetchSessionToken): () => boolean {
    const lifecycle = this.lifecycle;
    const valid = protectContent ?
      this.runtime.readingEntryPreparations?.().captureContentValidity(session.identity.sourceId, session.identity.bookId) : undefined;
    return (): boolean => {
      if (lifecycle !== this.lifecycle || !isCurrentRuntimeOwner(this.runtime) || session.contentKind === 'manga' ||
        (sessionToken !== undefined && !sessionToken.isActive()) ||
        valid?.() === false || !lease.isCurrent()) return false;
      if (!readerOwned) return true;
      const displayed = lease.displayedSession();
      return displayed?.contentKind !== 'manga' && sameRemoteSessionEvidence(displayed, session);
    };
  }

  private addConsumer(intent: ReadingWindowIntent, next: ReadingWindowConsumer): boolean {
    for (const existing of intent.consumers) {
      if (existing.lease === next.lease && existing.sessionToken === next.sessionToken) return false;
    }
    intent.consumers.add(next);
    return true;
  }

  private pruneConsumers(intent: ReadingWindowIntent): ReadingWindowConsumer[] {
    const active: ReadingWindowConsumer[] = [];
    for (const consumer of Array.from(intent.consumers)) {
      if (consumer.current()) active.push(consumer);
      else intent.consumers.delete(consumer);
    }
    return active;
  }

  private hasActiveConsumer(intent: ReadingWindowIntent): boolean {
    return this.pruneConsumers(intent).length > 0;
  }

  private removeTokenFromIntent(intent: ReadingWindowIntent | undefined, token: ReadingPrefetchSessionToken): boolean {
    if (intent === undefined) return false;
    for (const consumer of Array.from(intent.consumers)) {
      if (consumer.sessionToken === token) intent.consumers.delete(consumer);
    }
    return this.pruneConsumers(intent).length === 0;
  }

  private async readWindow(work: ReadingWindowIntent): Promise<ReadingOfflineBookProgress> {
    const result = await this.loadWindow(work.session, work.startInclusive, work.endExclusive, work.isCurrent, work.canDispatch);
    if (work.isCurrent()) {
      for (const consumer of this.pruneConsumers(work)) {
        this.publish(result.entries, consumer.session, consumer.current, consumer.lease);
      }
    }
    return result;
  }

  private async drain(): Promise<void> {
    await Promise.resolve();
    try {
      while (this.pending !== undefined) {
        const work = this.pending;
        this.pending = undefined;
        if (!work.isCurrent()) continue;
        let retryAt = Number.POSITIVE_INFINITY;
        let completedEntries: LocalReadingTocEntry[] = [];
        try {
          const result = await this.readWindow(work);
          completedEntries = result.entries;
          if (result.failedChapters > 0 || result.entries.some((entry): boolean =>
            entry.navigable !== false && entry.downloadState !== 'completed')) {
            retryAt = Date.now() + READING_WINDOW_RETRY_INTERVAL_MS;
          }
        } catch (error) {
          retryAt = Date.now() + READING_WINDOW_RETRY_INTERVAL_MS;
          if (work.isCurrent()) {
            const message = errorMessageOf(error);
            for (const consumer of this.pruneConsumers(work)) {
              this.diagnostic(consumer.lease, 'window', message);
            }
          }
        }
        if (work.isCurrent()) this.completed = { intent: work, retryAt, entries: completedEntries };
      }
    } finally { this.task = undefined; this.wakeDeep(); }
  }

  private readableCatalog(session: RemoteReadingSession): ReadableCatalog {
    if (this.catalog?.entries === session.entries) return this.catalog;
    const indexes: number[] = [];
    const positions = new Map<number, number>();
    for (const entry of session.entries) {
      if (entry.navigable === false || entry.url.trim().length === 0) continue;
      positions.set(entry.index, indexes.length);
      indexes.push(entry.index);
    }
    this.catalog = { entries: session.entries, indexes, positions };
    return this.catalog;
  }

  private publish(entries: LocalReadingTocEntry[], session: RemoteReadingSession,
    current: () => boolean, lease: ReadingPrefetchLease): void {
    if (!current() || !sameRemoteSessionEvidence(lease.displayedSession(), session)) return;
    const directory = lease.directory();
    const next = mergeReadingDownloadStates(directory, entries);
    if (next !== directory && current()) {
      try { lease.projected(next); }
      catch (error) { hilog.warn(0x5244, 'Reader', 'Prefetch directory download-state projection failed: %{private}s', errorMessageOf(error)); }
    }
  }
  private diagnostic(lease: ReadingPrefetchLease, stage: 'window' | 'catalog', message: string): void {
    try { lease.diagnostic(stage, message); } catch (_) { /* Diagnostic sink failure must not disturb prefetch progress. */ }
  }
  /** These are existing eligibility deadlines, not a cache age/LRU budget.
   * A backwards clock or a still-settling native refresh is never expiry proof. */
  private pruneSettledTimes(now: number): void {
    for (const [key, refresh] of this.catalogRefresh) {
      if (refresh.current !== undefined) continue;
      const deadline = Math.max((refresh.confirmedAt ?? -Infinity) + CATALOG_REFRESH_INTERVAL_MS,
        (refresh.attemptedAt ?? -Infinity) + CATALOG_REFRESH_RETRY_INTERVAL_MS);
      if (now >= deadline) this.catalogRefresh.delete(key);
    }
  }
  private key(identity: RemoteReadingIdentity): string { return `${identity.sourceId}\u0000${identity.bookId}`; }
}

const READING_TRIAL_DURATION_MS = 300_000;
const READING_TRIAL_IDLE_MS = 60_000;
const IMMEDIATE_PREFETCH_RADIUS = 2;
const DEEP_PREFETCH_MAX_AHEAD = 15;
const DEEP_PREFETCH_LOW_WATER = 10;
const DEEP_PREFETCH_STEP_INTERVAL_MS = 800;
const DEEP_PREFETCH_COOLDOWN_MS = 10 * 60 * 1000;

interface ReadingTrial {
  elapsedMs: number;
  advanced: boolean;
  observedAt?: number;
  idleAt: number;
  playing: boolean;
}

class ReadingTrialClock {
  private readonly trials = new Map<string, ReadingTrial>();
  private active?: ReadingTrial;

  observe(key: string, now: number, active: boolean, playing: boolean,
    advanced: boolean = false, interacted: boolean = advanced): void {
    now = Math.max(now, this.active?.observedAt ?? now);
    let trial = this.trials.get(key);
    const previousActive = this.active;
    this.pause(now);
    if (!active) return;
    if (trial === undefined) {
      trial = { elapsedMs: 0, advanced: false, idleAt: now + READING_TRIAL_IDLE_MS, playing };
      this.trials.set(key, trial);
    } else if (interacted || advanced) trial.idleAt = now + READING_TRIAL_IDLE_MS;
    else if (trial !== previousActive) trial.idleAt = now;
    trial.advanced ||= advanced;
    trial.observedAt = now;
    trial.playing = playing;
    this.active = trial;
  }

  pause(now: number): void {
    const trial = this.active;
    if (trial === undefined) return;
    trial.elapsedMs = Math.min(READING_TRIAL_DURATION_MS, trial.elapsedMs + this.elapsed(trial, now));
    trial.observedAt = undefined;
    this.active = undefined;
  }

  delay(key: string, now: number, onShelf: boolean, position: number): number | undefined {
    if (onShelf && position >= 2) return 0;
    const trial = this.trials.get(key);
    if (trial?.advanced !== true) return undefined;
    const remaining = Math.max(0, READING_TRIAL_DURATION_MS - trial.elapsedMs - this.elapsed(trial, now));
    return remaining === 0 || (trial === this.active && now + remaining <= this.endsAt(trial)) ? remaining : undefined;
  }

  private elapsed(trial: ReadingTrial, now: number): number {
    return trial.observedAt === undefined ? 0 : Math.max(0, Math.min(now, this.endsAt(trial)) - trial.observedAt);
  }

  private endsAt(trial: ReadingTrial): number {
    return trial.playing ? Number.POSITIVE_INFINITY : trial.idleAt;
  }
}

interface ReadingPrefetchRange {
  startInclusive: number;
  endExclusive: number;
}

function immediateReadingPrefetchWindow(readableIndexes: number[], currentPosition: number): ReadingPrefetchRange | undefined {
  if (!Number.isInteger(currentPosition) || currentPosition < 0 || currentPosition >= readableIndexes.length) return undefined;
  const start = Math.max(0, currentPosition - IMMEDIATE_PREFETCH_RADIUS);
  const end = Math.min(readableIndexes.length, currentPosition + IMMEDIATE_PREFETCH_RADIUS + 1);
  return { startInclusive: readableIndexes[start], endExclusive: readableIndexes[end - 1] + 1 };
}

function hasDeepPrefetchLowWater(readableIndexes: number[], currentPosition: number,
  isCached: (chapterIndex: number) => boolean): boolean {
  const first = currentPosition + 1;
  const end = first + DEEP_PREFETCH_LOW_WATER;
  return end > readableIndexes.length || !readableIndexes.slice(first, end).every(isCached);
}

/** Selects a single miss in [+3, +15]. A refill already in progress can
 * advance past the low-water boundary if foreground work remains idle. */
function nextDeepPrefetchChapter(readableIndexes: number[], currentPosition: number,
  isCached: (chapterIndex: number) => boolean, attempted: ReadonlySet<number>, refilling: boolean): number | undefined {
  if (!refilling && !hasDeepPrefetchLowWater(readableIndexes, currentPosition, isCached)) return undefined;
  const end = Math.min(readableIndexes.length, currentPosition + 1 + DEEP_PREFETCH_MAX_AHEAD);
  for (let position = currentPosition + IMMEDIATE_PREFETCH_RADIUS + 1; position < end; position += 1) {
    const chapterIndex = readableIndexes[position];
    if (!attempted.has(chapterIndex) && !isCached(chapterIndex)) return chapterIndex;
  }
  return undefined;
}

interface DeepPrefetchFailures {
  failures: number;
  coolingUntil?: number;
}

/** Per-source circuit breaker. A successful chapter clears a failure streak. */
class ReadingDeepPrefetchBreaker {
  private readonly states: Map<string, DeepPrefetchFailures> = new Map();

  blockedUntil(sourceId: string, now: number): number | undefined {
    const until = this.states.get(sourceId)?.coolingUntil;
    if (until !== undefined && now >= until) {
      this.states.delete(sourceId);
      return undefined;
    }
    return until;
  }

  record(sourceId: string, now: number, outcome: DeepPrefetchOutcome): void {
    if (this.blockedUntil(sourceId, now) !== undefined) return;
    if (outcome === 'success') {
      this.states.delete(sourceId);
      return;
    }
    const failures = (this.states.get(sourceId)?.failures ?? 0) + 1;
    this.states.set(sourceId, outcome === 'throttled' || failures >= 3 ?
      { failures: 0, coolingUntil: now + DEEP_PREFETCH_COOLDOWN_MS } : { failures });
  }
}
