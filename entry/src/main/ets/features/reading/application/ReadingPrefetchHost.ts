import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReadingOfflineGateway, type DeepPrefetchOutcome } from './ReadingOfflineGateway';
import { RemoteReadingFlowGateway, type RemoteReadingSession, type RemoteReadingTocEntry } from './RemoteReadingFlowGateway';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import { sameRemoteSessionEvidence, canAppendRemoteReadingCatalog } from './RemoteReadingEvidence';
const CATALOG_REFRESH_NEAR_END = 3;
const CATALOG_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
const CATALOG_REFRESH_RETRY_INTERVAL_MS = 30 * 1000;
const DEEP_PREFETCH_CACHE_OBSERVATION_MS = 30_000;
const DEEP_PREFETCH_HEADROOM_CACHE_MS = 60_000;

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
interface ReadingWindowIntent {
  key: string;
  session: RemoteReadingSession;
  startInclusive: number;
  endExclusive: number;
  isCurrent: () => boolean;
  lease: ReadingPrefetchLease;
  retryAfter?: number;
}

/** Existing optional reader cache/catalog producer. Owns work selection,
 * coalescing, admission, backoff and publication; never Core's lease protocol,
 * retained reader trees or navigation. Explicit shelf jobs remain per book. */
export class ReadingPrefetchHost {
  private static readonly hosts: WeakMap<ReaderRuntimeOwner, ReadingPrefetchHost> = new WeakMap();
  private static readonly activeHosts: Set<ReadingPrefetchHost> = new Set();
  private readonly runtime: ReaderRuntimeOwner;
  private lifecycle: number = 0;
  private requestedKey: string = '';
  private pending: ReadingWindowIntent | undefined;
  private active: ReadingWindowIntent | undefined;
  private completed: ReadingWindowIntent | undefined;
  private task: Promise<void> | undefined;
  private readableToc: RemoteReadingTocEntry[] | undefined;
  private indexes: number[] = [];
  private positions: Map<number, number> = new Map();
  private refreshAt: Map<string, number> = new Map();
  private attemptAt: Map<string, number> = new Map();
  private refreshInFlight: Map<string, () => boolean> = new Map();
  private trial: ReadingTrialClock = new ReadingTrialClock();
  private breaker: ReadingDeepPrefetchBreaker = new ReadingDeepPrefetchBreaker();
  private deep: DeepReadingWindow | undefined;
  private deepTask: Promise<void> | undefined;
  private deepTimer: number = -1;
  private deepWakeAt: number = 0;
  private deepRevision: number = 0;
  private deepNextStepAt: number = 0;
  private stopDeepNetwork: (() => void) | undefined;
  private stopForegroundWork: (() => void) | undefined;
  private deepHeadroomCache: { at: number; allowed: boolean } | undefined;

  constructor(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) { this.runtime = runtime; }
  static forRuntime(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()): ReadingPrefetchHost {
    if (!ReaderRuntimeOwner.isCurrent(runtime)) throw new Error('READING_PREFETCH_OWNER_RETIRED');
    let host = ReadingPrefetchHost.hosts.get(runtime);
    if (host === undefined) {
      for (const previous of Array.from(ReadingPrefetchHost.activeHosts)) {
        previous.retire();
        ReadingPrefetchHost.activeHosts.delete(previous);
      }
      host = new ReadingPrefetchHost(runtime);
      ReadingPrefetchHost.hosts.set(runtime, host);
      ReadingPrefetchHost.activeHosts.add(host);
    }
    return host;
  }
  owns(runtime: ReaderRuntimeOwner): boolean { return this.runtime === runtime; }
  retire(): void {
    this.lifecycle += 1; this.requestedKey = ''; this.pending = undefined; this.completed = undefined;
    this.readableToc = undefined; this.indexes = []; this.positions.clear();
    this.deepHeadroomCache = undefined;
    this.pruneSettledTimes(Date.now());
    this.retireDeepReading();
    // Active native work remains with the existing Gateway until its actual
    // leases/reports settle. A later admission shares that drain, never spawns
    // a second concurrent reader-window producer.
  }

  retireDeepReading(): void {
    this.trial.pause(Date.now());
    this.deep = undefined;
    this.interruptDeep();
    this.stopDeepNetwork?.(); this.stopDeepNetwork = undefined;
    this.stopForegroundWork?.(); this.stopForegroundWork = undefined;
  }

  observeReading(session: RemoteReadingSession, activity: ReadingPrefetchActivity,
    lease: ReadingPrefetchLease, onShelf: () => boolean): void {
    if (!deepPrefetchAllowed(session.contentKind, session.identity.sourceId, true, true) ||
      session.acquisitionMode !== 'online' || !lease.isCurrent()) return;
    const now = Date.now(), prior = this.deep;
    if (prior === undefined || !prior.current() || !sameRemoteSessionEvidence(prior.session, session)) {
      if (!activity.active) return;
      this.interruptDeep();
      const contentCurrent = this.runtime.captureReadingContentValidity(session.identity.sourceId, session.identity.bookId);
      this.deep = { session, lease, onShelf, chapterIndex: activity.chapterIndex, progressChapterIndex: activity.chapterIndex,
        chapterOffset: activity.chapterOffset,
        active: false, playing: false, refilling: false, settled: false, attempted: new Set<number>(),
        current: (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime) && contentCurrent() &&
          lease.isCurrent() && sameRemoteSessionEvidence(lease.displayedSession(), session) };
      this.stopDeepNetwork ??= this.runtime.observeDeepReadingPrefetchNetwork((): void => {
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
    if (needsImmediateWindow) void this.prefetch(session, activity.chapterIndex, lease, 'reader')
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
    this.readableIndexes(work.session);
    const prior = this.positions.get(work.chapterIndex), next = this.positions.get(chapterIndex);
    if (work.settled || prior === undefined || next === undefined || Math.abs(prior - next) !== 1) {
      work.refilling = false;
      work.attempted.clear();
    }
    work.chapterIndex = chapterIndex;
    work.settled = false;
  }

  private interruptDeep(): void {
    this.deepRevision += 1;
    if (this.deepTimer >= 0) clearTimeout(this.deepTimer);
    this.deepTimer = -1;
    this.deepWakeAt = 0;
    this.deepNextStepAt = Date.now() + DEEP_PREFETCH_STEP_INTERVAL_MS;
  }

  private wakeDeep(): void {
    const work = this.deep;
    if (work === undefined || !work.active || !work.current()) {
      this.trial.pause(Date.now());
      return;
    }
    if (work.settled || work.lease.manualBusy?.() === true || this.task !== undefined || this.deepTask !== undefined ||
      this.runtime.bookAcquisitions().hasForegroundReadingWork() ||
      !this.runtime.deepReadingPrefetchNetworkAllowed()) return;
    this.readableIndexes(work.session);
    const position = this.positions.get(work.chapterIndex);
    if (position === undefined || position + 3 >= this.indexes.length) return;
    const now = Date.now(), key = this.key(work.session.identity);
    const observed = work.cacheObservation;
    if (!work.refilling && observed !== undefined && now >= observed.at && now - observed.at < DEEP_PREFETCH_CACHE_OBSERVATION_MS &&
      !hasDeepPrefetchLowWater(this.indexes, position, (index: number): boolean => observed.indexes.has(index))) return;
    const delay = this.trial.isUnlocked(key, now, work.onShelf(), position) ? 0 : this.trial.unlockDelay(key, now);
    if (delay === undefined) return;
    const wakeAt = Math.max(now + delay, this.deepNextStepAt, this.breaker.blockedUntil(work.session.identity.sourceId, now) ?? 0);
    if (this.deepTimer >= 0 && this.deepWakeAt <= wakeAt) return;
    if (this.deepTimer >= 0) clearTimeout(this.deepTimer);
    this.deepWakeAt = wakeAt;
    this.deepTimer = setTimeout((): void => {
      this.deepTimer = -1;
      this.deepWakeAt = 0;
      if (!work.current() || work !== this.deep || !work.active) {
        this.wakeDeep();
        return;
      }
      const at = Date.now();
      if (at < wakeAt || !this.trial.isUnlocked(key, at, work.onShelf(), position)) {
        this.wakeDeep();
        return;
      }
      const revision = this.deepRevision;
      const current = (): boolean => work === this.deep && work.active && work.current() && revision === this.deepRevision &&
        work.lease.manualBusy?.() !== true && this.task === undefined && !this.runtime.bookAcquisitions().hasForegroundReadingWork() &&
        this.runtime.deepReadingPrefetchNetworkAllowed();
      if (!current()) { this.wakeDeep(); return; }
      this.deepTask = this.runDeepStep(work, position, current).finally((): void => {
        this.deepTask = undefined;
        this.deepNextStepAt = Math.max(this.deepNextStepAt, Date.now() + DEEP_PREFETCH_STEP_INTERVAL_MS);
        this.wakeDeep();
      });
    }, Math.max(0, wakeAt - now));
  }

  private async runDeepStep(work: DeepReadingWindow, position: number, current: () => boolean): Promise<void> {
    const gateway = new ReadingOfflineGateway(this.runtime);
    let index: number | undefined;
    try {
      const availability = await gateway.loadTextPrefetchAvailability(work.session, current);
      if (!current()) return;
      work.cacheObservation = { at: Date.now(), indexes: availability.cached };
      const excluded = new Set<number>([...work.attempted, ...availability.reserved]);
      index = nextDeepPrefetchChapter(this.readableIndexes(work.session), position,
        (item: number): boolean => availability.cached.has(item), excluded, work.refilling, false);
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
        admitted = await this.runtime.canDeepReadingPrefetchWrite(current).catch((): boolean => false);
        if (current()) this.deepHeadroomCache = { at: Date.now(), allowed: admitted };
      }
      if (!admitted) {
        this.deepNextStepAt = Date.now() + CATALOG_REFRESH_RETRY_INTERVAL_MS;
        return;
      }
      if (!current()) return;
      work.refilling = true;
      const chapter = await gateway.prefetchTextChapter(work.session, index, current);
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
      const outcome: DeepPrefetchOutcome = gateway.deepPrefetchFailure(error as Error);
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
    this.refreshAt.set(key, Math.max(this.refreshAt.get(key) ?? 0, lastCheckAt * 1000));
  }

  async prefetch(session: RemoteReadingSession, preferredChapterIndex: number | undefined,
    lease: ReadingPrefetchLease, mode: ReadingPrefetchMode = 'opportunistic'): Promise<void> {
    if (session.contentKind === 'manga') return;
    const readerOwned = mode === 'reader';
    const lifecycle = this.lifecycle;
    const contentCurrent = this.runtime.captureReadingContentValidity?.(session.identity.sourceId, session.identity.bookId);
    const current = (): boolean => session.contentKind !== 'manga' && lifecycle === this.lifecycle && ReaderRuntimeOwner.isCurrent(this.runtime) &&
      contentCurrent?.() !== false && lease.isCurrent() &&
      (!readerOwned || (lease.displayedSession()?.contentKind !== 'manga' && sameRemoteSessionEvidence(lease.displayedSession(), session)));
    if (!current() || session.entries.length === 0) return;
    const indexes = readerOwned ? this.readableIndexes(session) : session.entries
      .filter((entry): boolean => entry.navigable !== false && entry.url.trim().length > 0)
      .map((entry): number => entry.index);
    let chapterIndex = preferredChapterIndex;
    if (chapterIndex === undefined) {
      const progress = await new RemoteReadingFlowGateway(this.runtime).loadProgress(session.identity, current);
      if (!current()) return;
      chapterIndex = progress.kind === 'restored' ? progress.progress.chapterIndex : indexes[0];
    }
    if (chapterIndex === undefined) return;
    const position = readerOwned ? this.positions.get(chapterIndex) : indexes.indexOf(chapterIndex);
    if (position === undefined) return;
    const window = immediateReadingPrefetchWindow(indexes, position);
    if (window === undefined) return;
    const { startInclusive, endExclusive } = window;
    if (!readerOwned) {
      const result = await new ReadingOfflineGateway(this.runtime).prefetchWindow(session, startInclusive, endExclusive, current);
      this.publish(result.entries, session, current, lease);
      if (mode === 'shelf' && current() && result.failedChapters > 0) throw new Error('部分章节预加载未完成');
      return;
    }
    const key = JSON.stringify([session.identity.sourceId, session.identity.bookId, session.sourceVersion,
      session.catalogVersion, session.contextVersion, lifecycle, startInclusive, endExclusive]);
    if (this.completed?.key === key && this.completed.isCurrent() &&
      (this.completed.retryAfter === undefined || Date.now() < this.completed.retryAfter)) return;
    if ((this.pending?.key === key && this.pending.isCurrent()) || (this.active?.key === key && this.active.isCurrent())) return this.task;
    this.requestedKey = key;
    this.pending = { key, session, startInclusive, endExclusive, lease,
      isCurrent: (): boolean => current() && this.requestedKey === key };
    if (this.task === undefined) {
      if (this.deep !== undefined) this.interruptDeep();
      this.task = this.drain();
    }
    return this.task;
  }

  nearEnd(session: RemoteReadingSession, chapterIndex: number): boolean {
    if (session.contentKind === 'manga') return false;
    const indexes = this.readableIndexes(session), position = this.positions.get(chapterIndex);
    return position !== undefined && indexes.length - position - 1 <= CATALOG_REFRESH_NEAR_END;
  }

  async refreshNearEnd(session: RemoteReadingSession, lease: ReadingPrefetchLease): Promise<void> {
    if (session.contentKind === 'manga') return;
    const lifecycle = this.lifecycle;
    const current = (): boolean => session.contentKind !== 'manga' && lifecycle === this.lifecycle && ReaderRuntimeOwner.isCurrent(this.runtime) &&
      lease.isCurrent() && lease.displayedSession()?.contentKind !== 'manga' && sameRemoteSessionEvidence(lease.displayedSession(), session);
    if (!current()) return;
    const key = this.key(session.identity), now = Date.now();
    this.pruneSettledTimes(now);
    const last = this.refreshAt.get(key), attempt = this.attemptAt.get(key);
    if (this.refreshInFlight.has(key) ||
      (last !== undefined && now - last < CATALOG_REFRESH_INTERVAL_MS) ||
      (attempt !== undefined && now - attempt < CATALOG_REFRESH_RETRY_INTERVAL_MS)) return;
    this.attemptAt.set(key, now); this.refreshInFlight.set(key, current);
    try {
      const refreshed = await new RemoteReadingFlowGateway(this.runtime).openSession({
        sourceId: session.identity.sourceId, bookId: session.identity.bookId, detailUrl: session.detailUrl,
        title: session.book.title, author: session.book.author, coverUrl: session.book.coverUrl,
        intro: session.book.intro, kind: session.book.kind, lastChapter: session.book.lastChapter,
        sourceVersion: session.sourceVersion, searchVariables: session.continuationVariables,
      }, { isCurrent: current, forceRefresh: true });
      if (!current()) return;
      if (refreshed.contentKind === 'manga' || !canAppendRemoteReadingCatalog(session, refreshed)) throw new Error('READING_CATALOG_REFRESH_REQUIRES_REOPEN');
      this.refreshAt.set(key, Date.now());
      try { lease.refreshed(refreshed); } catch (_) { /* UI delivery cannot undo actual catalog acceptance. */ }
    } catch (error) { if (current()) this.diagnostic(lease, 'catalog', errorMessageOf(error)); }
    finally { if (this.refreshInFlight.get(key) === current) this.refreshInFlight.delete(key); }
  }

  private async drain(): Promise<void> {
    await Promise.resolve();
    try {
      while (this.pending !== undefined) {
        const work = this.pending; this.pending = undefined; this.active = work;
        let incomplete = true;
        try {
          if (!work.isCurrent()) continue;
          const result = await new ReadingOfflineGateway(this.runtime).prefetchWindow(
            work.session, work.startInclusive, work.endExclusive, work.isCurrent);
          incomplete = result.failedChapters > 0 || result.entries.some((entry): boolean =>
            entry.navigable !== false && entry.downloadState !== 'completed');
          this.publish(result.entries, work.session, work.isCurrent, work.lease);
        } catch (error) { if (work.isCurrent()) this.diagnostic(work.lease, 'window', errorMessageOf(error)); }
        finally {
          if (work.isCurrent()) this.completed = { ...work,
            retryAfter: incomplete ? Date.now() + CATALOG_REFRESH_RETRY_INTERVAL_MS : undefined };
          this.active = undefined;
        }
      }
    } finally { this.task = undefined; this.wakeDeep(); }
  }

  private readableIndexes(session: RemoteReadingSession): number[] {
    if (this.readableToc === session.entries) return this.indexes;
    this.readableToc = session.entries; this.indexes = []; this.positions.clear();
    for (const entry of session.entries) {
      if (entry.navigable === false || entry.url.trim().length === 0) continue;
      this.positions.set(entry.index, this.indexes.length); this.indexes.push(entry.index);
    }
    return this.indexes;
  }

  private publish(entries: LocalReadingTocEntry[], session: RemoteReadingSession,
    current: () => boolean, lease: ReadingPrefetchLease): void {
    if (!current() || !sameRemoteSessionEvidence(lease.displayedSession(), session)) return;
    const directory = lease.directory(); let next: LocalReadingTocEntry[] | undefined;
    let indexMap: Map<number, number> | undefined;
    if (entries.length > 1 && directory.length > 16) {
      indexMap = new Map<number, number>();
      for (let i = 0; i < directory.length; i += 1) indexMap.set(directory[i].index, i);
    }
    for (const entry of entries) {
      const position = indexMap !== undefined ? (indexMap.get(entry.index) ?? -1) :
        directory.findIndex((item): boolean => item.index === entry.index);
      if (position < 0 || directory[position].downloadState === entry.downloadState) continue;
      if (next === undefined) next = directory.slice();
      const prior = directory[position], updated: LocalReadingTocEntry = { ...prior, downloadState: entry.downloadState };
      next[position] = updated;
    }
    if (next !== undefined && current()) { try { lease.projected(next); } catch (error) { hilog.warn(0x5244, 'Reader', 'Prefetch directory download-state projection failed: %{private}s', errorMessageOf(error)); } }
  }
  private diagnostic(lease: ReadingPrefetchLease, stage: 'window' | 'catalog', message: string): void {
    try { lease.diagnostic(stage, message); } catch (_) { /* Diagnostic sink failure must not disturb prefetch progress. */ }
  }
  /** These are existing eligibility deadlines, not a cache age/LRU budget.
   * A backwards clock or a still-settling native refresh is never expiry proof. */
  private pruneSettledTimes(now: number): void {
    for (const [key, at] of this.refreshAt) {
      if (!this.refreshInFlight.has(key) && now >= at && now - at >= CATALOG_REFRESH_INTERVAL_MS) this.refreshAt.delete(key);
    }
    for (const [key, at] of this.attemptAt) {
      if (!this.refreshInFlight.has(key) && now >= at && now - at >= CATALOG_REFRESH_RETRY_INTERVAL_MS) this.attemptAt.delete(key);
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

interface ReadingTrialProgress {
  elapsedMs: number;
  advanced: boolean;
}

interface ActiveReadingTrial {
  bookKey: string;
  observedAt: number;
  lastInteractionAt?: number;
  playing: boolean;
}

/** Accumulates per-book foreground time from Host activity and playback observations. */
class ReadingTrialClock {
  private readonly progress: Map<string, ReadingTrialProgress> = new Map();
  private active?: ActiveReadingTrial;

  observe(bookKey: string, now: number, active: boolean, playing: boolean,
    advanced: boolean = false, interacted: boolean = advanced): void {
    now = Math.max(now, this.active?.observedAt ?? now);
    const prior = this.active?.bookKey === bookKey ? this.active : undefined;
    this.pause(now);
    if (!active) return;

    let progress = this.progress.get(bookKey);
    const firstObservation = progress === undefined;
    if (progress === undefined) {
      progress = { elapsedMs: 0, advanced: false };
      this.progress.set(bookKey, progress);
    }
    progress.advanced = progress.advanced || advanced;
    this.active = {
      bookKey, observedAt: now, playing,
      lastInteractionAt: interacted || advanced || firstObservation ? now : prior?.lastInteractionAt,
    };
  }

  pause(now: number): void {
    if (this.active === undefined) return;
    const progress = this.progress.get(this.active.bookKey);
    if (progress !== undefined) {
      progress.elapsedMs = Math.min(READING_TRIAL_DURATION_MS,
        progress.elapsedMs + this.elapsedSinceObservation(this.active, now));
    }
    this.active = undefined;
  }

  isUnlocked(bookKey: string, now: number, isOnShelf: boolean, readablePosition: number): boolean {
    if (isOnShelf && readablePosition >= 2) return true;
    const progress = this.progress.get(bookKey);
    return progress?.advanced === true && this.elapsedFor(bookKey, now, progress) >= READING_TRIAL_DURATION_MS;
  }

  unlockDelay(bookKey: string, now: number): number | undefined {
    const active = this.active;
    const progress = this.progress.get(bookKey);
    if (active?.bookKey !== bookKey || progress?.advanced !== true) return undefined;
    const remaining = Math.max(0, READING_TRIAL_DURATION_MS - this.elapsedFor(bookKey, now, progress));
    return remaining === 0 || now + remaining <= this.activityEndsAt(active) ? remaining : undefined;
  }

  private elapsedFor(bookKey: string, now: number, progress: ReadingTrialProgress): number {
    return progress.elapsedMs + (this.active?.bookKey === bookKey ? this.elapsedSinceObservation(this.active, now) : 0);
  }

  private elapsedSinceObservation(active: ActiveReadingTrial, now: number): number {
    return Math.max(0, Math.min(now, this.activityEndsAt(active)) - active.observedAt);
  }

  private activityEndsAt(active: ActiveReadingTrial): number {
    if (active.playing) return Number.POSITIVE_INFINITY;
    return active.lastInteractionAt === undefined ? active.observedAt : active.lastInteractionAt + READING_TRIAL_IDLE_MS;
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
  isCached: (chapterIndex: number) => boolean, attempted: ReadonlySet<number>, refilling: boolean,
  highPriorityBusy: boolean): number | undefined {
  if (highPriorityBusy || !Number.isInteger(currentPosition) || currentPosition < 0 || currentPosition >= readableIndexes.length) {
    return undefined;
  }
  if (!refilling && !hasDeepPrefetchLowWater(readableIndexes, currentPosition, isCached)) return undefined;
  const end = Math.min(readableIndexes.length, currentPosition + 1 + DEEP_PREFETCH_MAX_AHEAD);
  for (let position = currentPosition + IMMEDIATE_PREFETCH_RADIUS + 1; position < end; position += 1) {
    const chapterIndex = readableIndexes[position];
    if (!attempted.has(chapterIndex) && !isCached(chapterIndex)) return chapterIndex;
  }
  return undefined;
}

function deepPrefetchAllowed(contentKind: string | undefined, sourceId: string,
  unmeteredNetwork: boolean, storageAvailable: boolean): boolean {
  return contentKind === 'text' && sourceId !== 'local' && unmeteredNetwork && storageAvailable;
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
