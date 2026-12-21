import {
  COVER_CHANGE_APPLY_SPINNER_DELAY_MS,
  COVER_CHANGE_DECODE_CONCURRENCY_MAX,
  mergeCoverCandidates,
  nonBlank,
  type CoverCandidateView,
} from '../../../common/reading/CoverChangePolicy';
import type {
  CoverCommitInput,
  CoverCommitReceipt,
  CoverDiscoveryQuery,
  CoverDiscoveryResult,
  CoverDiscoverySource,
  CoverDiscoveryUpdate,
} from './CoverChangeGateway';

export type CoverChangePhase = 'idle' | 'searching' | 'ready' | 'empty' | 'offline' | 'noSources';
export type CoverCardImageState = 'idle' | 'loading' | 'decoding' | 'ready' | 'failed';

export interface CoverCardResolution {
  readonly state: CoverCardImageState;
  readonly displayUrl?: string;
  readonly transferId?: string;
}

export interface CoverChangeSnapshot {
  readonly phase: CoverChangePhase;
  readonly candidates: CoverCandidateView[];
  readonly completedSources: number;
  readonly totalSources: number;
  readonly cardStates: Record<string, CoverCardResolution>;
  readonly applyingKey: string;
  readonly showApplySpinner: boolean;
}

export interface CoverCandidateResolveResult {
  readonly url: string;
  readonly transferId?: string;
}

export interface CoverCommitTarget {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface CoverChangeScenePorts {
  discover(
    query: CoverDiscoveryQuery,
    sources: CoverDiscoverySource[],
    onProgress: (update: CoverDiscoveryUpdate) => void,
    shouldCancel: () => boolean,
  ): Promise<CoverDiscoveryResult>;
  commit(input: CoverCommitInput): Promise<CoverCommitReceipt>;
  listEnabledSources(contentKind: string | undefined, shouldCancel: () => boolean): Promise<CoverDiscoverySource[]>;
  resolveCandidateCover(
    candidate: CoverCandidateView,
    isCurrent: () => boolean,
  ): Promise<CoverCandidateResolveResult>;
  releaseDecodedCover(transferId: string): void;
  onCoverUpdated(receipt: CoverCommitReceipt, target?: CoverCommitTarget): void;
  onCommittedShelfRefresh?(target: CoverCommitTarget, receipt?: CoverCommitReceipt): void;
  openSourceManagement?: () => void;
  pasteClipboard?: (
    authorized: boolean,
    isCurrent: () => boolean,
    onText: (text: string) => void,
    onProblem: (message: string) => void,
  ) => Promise<void>;
  retireClipboardPaste?: () => void;
  dispose?: () => void;
}

export interface CoverChangeBookIdentity {
  readonly sourceId: string;
  readonly bookId: string;
  readonly title: string;
  readonly author?: string;
  readonly contentKind?: string;
}

export function isOfflineCoverError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null) {
    const eventError = (error as { event?: { error?: { details?: Record<string, unknown> } } }).event?.error;
    if (eventError?.details?.['category'] === 'NETWORK_ENVIRONMENT') return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  return lower.includes('network_environment') ||
    lower.includes('network_error') ||
    lower.includes('offline') ||
    lower.includes('unreachable') ||
    lower.includes('no network') ||
    lower.includes('dns');
}

export function emptyCoverChangeSnapshot(): CoverChangeSnapshot {
  return {
    phase: 'idle',
    candidates: [],
    completedSources: 0,
    totalSources: 0,
    cardStates: {},
    applyingKey: '',
    showApplySpinner: false,
  };
}

/**
 * Pure session state machine for streaming cover discovery, bounded visible
 * candidate decoding (max 3 concurrent), single-card retries, cancellation,
 * and delayed applying indicator (>300ms).
 */
export class CoverChangeSession {
  private readonly ports: CoverChangeScenePorts;
  private readonly onSnapshot: (snapshot: CoverChangeSnapshot) => void;
  private book: CoverChangeBookIdentity;
  private phase: CoverChangePhase = 'idle';
  private candidates: CoverCandidateView[] = [];
  private completedSources: number = 0;
  private totalSources: number = 0;
  private cardStates: Map<string, CoverCardResolution> = new Map<string, CoverCardResolution>();
  private visibleKeys: Set<string> = new Set<string>();
  private queue: CoverCandidateView[] = [];
  private inFlight: Map<string, number> = new Map<string, number>();
  private cardGeneration: Map<string, number> = new Map<string, number>();
  private discoveryGeneration: number = 0;
  private discoveryCancelled: boolean = false;
  private applyingKey: string = '';
  private showApplySpinner: boolean = false;
  private applyTimer: number | undefined = undefined;
  private disposed: boolean = false;
  private sessionEpoch: number = 0;

  constructor(
    book: CoverChangeBookIdentity,
    ports: CoverChangeScenePorts,
    onSnapshot: (snapshot: CoverChangeSnapshot) => void,
  ) {
    this.book = book;
    this.ports = ports;
    this.onSnapshot = onSnapshot;
  }

  updateBook(book: CoverChangeBookIdentity): void {
    if (this.disposed) return;
    if (book.sourceId === this.book.sourceId && book.bookId === this.book.bookId) {
      this.book = book;
      return;
    }
    this.book = book;
    this.sessionEpoch += 1;
    this.discoveryCancelled = true;
    this.discoveryGeneration += 1;
    this.clearApplyTimer();
    this.applyingKey = '';
    this.showApplySpinner = false;
    this.phase = 'idle';
    this.candidates = [];
    this.completedSources = 0;
    this.totalSources = 0;
    this.queue = [];
    this.visibleKeys.clear();
    const toRelease: string[] = [];
    this.cardStates.forEach((entry: CoverCardResolution): void => {
      if (entry.transferId !== undefined) {
        toRelease.push(entry.transferId);
      }
    });
    this.cardStates.clear();
    for (const transferId of toRelease) {
      this.ports.releaseDecodedCover(transferId);
    }
    // Retain inFlight entries until their native decode promises settle so
    // concurrency never exceeds COVER_CHANGE_DECODE_CONCURRENCY_MAX.
    this.emit();
  }

  snapshot(): CoverChangeSnapshot {
    const record: Record<string, CoverCardResolution> = {};
    this.cardStates.forEach((value: CoverCardResolution, key: string): void => {
      record[key] = value;
    });
    return {
      phase: this.phase,
      candidates: this.candidates,
      completedSources: this.completedSources,
      totalSources: this.totalSources,
      cardStates: record,
      applyingKey: this.applyingKey,
      showApplySpinner: this.showApplySpinner,
    };
  }

  start(): void {
    if (this.disposed) return;
    this.discoveryGeneration += 1;
    const generation = this.discoveryGeneration;
    const epoch = this.sessionEpoch;
    this.discoveryCancelled = false;
    this.phase = 'searching';
    this.completedSources = 0;
    this.totalSources = 0;
    this.emit();
    const isCurrent = (): boolean => !this.disposed && epoch === this.sessionEpoch &&
      generation === this.discoveryGeneration && !this.discoveryCancelled;
    void this.runDiscovery(generation, epoch, isCurrent);
  }

  stop(): void {
    if (this.disposed || this.phase !== 'searching') return;
    this.discoveryCancelled = true;
    this.discoveryGeneration += 1;
    this.phase = this.candidates.length > 0 ? 'ready' : 'empty';
    this.emit();
  }

  setVisibleKeys(keys: string[]): void {
    if (this.disposed) return;
    this.visibleKeys = new Set<string>(keys);
    // Cancel pending queued work for scrolled-out cards and keep decoded URIs only for visible/active cards.
    this.queue = this.queue.filter((candidate: CoverCandidateView): boolean => this.visibleKeys.has(candidate.coverUrl));
    const toRelease: string[] = [];
    this.cardStates.forEach((entry: CoverCardResolution, key: string): void => {
      if (this.visibleKeys.has(key) || this.applyingKey === key) return;
      if (entry.state === 'loading' || entry.state === 'decoding') {
        this.bumpCardGeneration(key);
        // Keep inFlight until the underlying decode promise settles (D2-2.3).
        this.cardStates.set(key, { state: 'idle' });
      } else if (entry.transferId !== undefined) {
        toRelease.push(entry.transferId);
        this.cardStates.set(key, { state: 'idle' });
      }
    });
    for (const transferId of toRelease) {
      this.ports.releaseDecodedCover(transferId);
    }
    this.scheduleVisibleResolutions();
    this.emit();
  }

  enqueueCandidate(candidate: CoverCandidateView): void {
    if (this.disposed) return;
    const key = candidate.coverUrl;
    if (!candidate.needsDecode) {
      const existing = this.cardStates.get(key);
      if (existing === undefined || existing.state === 'idle') {
        this.cardStates.set(key, { state: 'ready', displayUrl: candidate.coverUrl });
        this.emit();
      }
      return;
    }
    if (this.visibleKeys.size > 0) {
      this.visibleKeys.add(key);
    }
    const existing = this.cardStates.get(key);
    if (existing !== undefined && (existing.state === 'ready' || existing.state === 'loading' || existing.state === 'decoding')) {
      return;
    }
    if (!this.queue.some((item: CoverCandidateView): boolean => item.coverUrl === key)) {
      this.queue.push(candidate);
    }
    this.pumpQueue();
  }

  markCardLoaded(key: string): void {
    if (this.disposed) return;
    const current = this.cardStates.get(key);
    if (current === undefined || current.state === 'ready') return;
    this.cardStates.set(key, { ...current, state: 'ready' });
    this.emit();
  }

  markCardFailed(key: string): void {
    if (this.disposed) return;
    const current = this.cardStates.get(key);
    if (current?.transferId !== undefined) {
      this.ports.releaseDecodedCover(current.transferId);
    }
    this.cardStates.set(key, { state: 'failed' });
    this.emit();
  }

  retryCard(candidate: CoverCandidateView): void {
    if (this.disposed) return;
    const key = candidate.coverUrl;
    if (this.visibleKeys.size > 0) this.visibleKeys.add(key);
    const existing = this.cardStates.get(key);
    if (existing?.transferId !== undefined) {
      this.ports.releaseDecodedCover(existing.transferId);
    }
    this.bumpCardGeneration(key);
    // Keep inFlight until the underlying decode promise settles (D2-2.3).
    this.queue = this.queue.filter((item: CoverCandidateView): boolean => item.coverUrl !== key);
    if (!candidate.needsDecode) {
      this.cardStates.set(key, { state: 'ready', displayUrl: candidate.coverUrl });
      this.emit();
      return;
    }
    this.cardStates.set(key, { state: 'idle' });
    this.queue.unshift(candidate);
    this.pumpQueue();
    this.emit();
  }

  async apply(input: CoverCommitInput, key: string): Promise<'applied' | 'failed' | 'busy'> {
    if (this.disposed || this.applyingKey.length > 0) return 'busy';
    const epoch = this.sessionEpoch;
    const target: CoverCommitTarget = { sourceId: input.sourceId, bookId: input.bookId };
    this.applyingKey = key;
    this.showApplySpinner = false;
    this.clearApplyTimer();
    this.applyTimer = setTimeout((): void => {
      if (this.disposed || epoch !== this.sessionEpoch || this.applyingKey !== key) return;
      this.showApplySpinner = true;
      this.emit();
    }, COVER_CHANGE_APPLY_SPINNER_DELAY_MS);
    this.emit();
    let receipt: CoverCommitReceipt;
    try {
      receipt = await this.ports.commit(input);
    } catch (_) {
      if (this.disposed || epoch !== this.sessionEpoch) return 'busy';
      return 'failed';
    } finally {
      if (!this.disposed && epoch === this.sessionEpoch) {
        this.clearApplyTimer();
        this.applyingKey = '';
        this.showApplySpinner = false;
        this.emit();
      }
    }
    if (this.disposed || epoch !== this.sessionEpoch) {
      this.ports.onCommittedShelfRefresh?.(target, receipt);
      return 'busy';
    }
    // Stop remaining discovery only after commit succeeds so a failed save never pauses search.
    if (this.phase === 'searching') {
      this.discoveryCancelled = true;
      this.discoveryGeneration += 1;
      this.phase = this.candidates.length > 0 ? 'ready' : 'empty';
      this.emit();
    }
    this.ports.onCoverUpdated(receipt, target);
    return 'applied';
  }

  dispose(): void {
    this.disposed = true;
    this.sessionEpoch += 1;
    this.discoveryCancelled = true;
    this.discoveryGeneration += 1;
    this.clearApplyTimer();
    this.queue = [];
    this.cardStates.forEach((entry: CoverCardResolution): void => {
      if (entry.transferId !== undefined) {
        this.ports.releaseDecodedCover(entry.transferId);
      }
    });
    this.cardStates.clear();
    this.visibleKeys.clear();
    this.ports.dispose?.();
  }

  private async runDiscovery(
    generation: number,
    epoch: number,
    isCurrent: () => boolean,
  ): Promise<void> {
    let sources: CoverDiscoverySource[] = [];
    try {
      sources = await this.ports.listEnabledSources(this.book.contentKind, (): boolean => !isCurrent());
    } catch (error) {
      if (!isCurrent()) return;
      this.phase = this.candidates.length > 0 ? 'ready' : (isOfflineCoverError(error) ? 'offline' : 'empty');
      this.emit();
      return;
    }
    if (!isCurrent()) return;
    if (sources.length === 0) {
      this.totalSources = 0;
      this.completedSources = 0;
      this.phase = this.candidates.length > 0 ? 'ready' : 'noSources';
      this.emit();
      return;
    }
    this.totalSources = sources.length;
    this.emit();
    const query: CoverDiscoveryQuery = {
      sourceId: this.book.sourceId,
      bookId: this.book.bookId,
      title: this.book.title,
      author: this.book.author,
      contentKind: this.book.contentKind,
    };
    try {
      const result = await this.ports.discover(
        query,
        sources,
        (update: CoverDiscoveryUpdate): void => {
          if (!isCurrent()) return;
          this.candidates = mergeCoverCandidates(this.candidates, update.candidates);
          this.completedSources = Math.max(this.completedSources, update.completedSources);
          if (update.totalSources > 0) this.totalSources = update.totalSources;
          this.scheduleVisibleResolutions();
          this.emit();
        },
        (): boolean => !isCurrent(),
      );
      if (this.disposed || epoch !== this.sessionEpoch || generation !== this.discoveryGeneration) return;
      this.candidates = mergeCoverCandidates(this.candidates, result.candidates);
      this.completedSources = this.totalSources;
      this.phase = this.candidates.length > 0 ? 'ready' : 'empty';
      this.scheduleVisibleResolutions();
      this.emit();
    } catch (error) {
      if (!isCurrent()) return;
      this.phase = this.candidates.length > 0 ? 'ready' : (isOfflineCoverError(error) ? 'offline' : 'empty');
      this.emit();
    }
  }

  private scheduleVisibleResolutions(): void {
    for (const candidate of this.candidates) {
      const existing = this.cardStates.get(candidate.coverUrl);
      if (!candidate.needsDecode) {
        if (existing === undefined || existing.state === 'idle') {
          this.cardStates.set(candidate.coverUrl, { state: 'ready', displayUrl: candidate.coverUrl });
        }
        continue;
      }
      if (this.visibleKeys.size > 0 && !this.visibleKeys.has(candidate.coverUrl)) continue;
      if (existing === undefined || existing.state === 'idle') {
        this.enqueueCandidate(candidate);
      }
    }
  }

  private pumpQueue(): void {
    if (this.disposed) return;
    while (this.inFlight.size < COVER_CHANGE_DECODE_CONCURRENCY_MAX && this.queue.length > 0) {
      if (this.visibleKeys.size > 0) {
        this.queue = this.queue.filter((item: CoverCandidateView): boolean => this.visibleKeys.has(item.coverUrl));
      }
      const nextIndex = this.queue.findIndex((item: CoverCandidateView): boolean => !this.inFlight.has(item.coverUrl));
      if (nextIndex < 0) break;
      const next = this.queue.splice(nextIndex, 1)[0];
      const key = next.coverUrl;
      const gen = this.bumpCardGeneration(key);
      const epoch = this.sessionEpoch;
      this.inFlight.set(key, gen);
      this.cardStates.set(key, { state: next.needsDecode ? 'decoding' : 'loading' });
      this.emit();
      void this.resolveOne(next, key, gen, epoch);
    }
  }

  private async resolveOne(
    candidate: CoverCandidateView,
    key: string,
    generation: number,
    epoch: number,
  ): Promise<void> {
    const current = (): boolean => !this.disposed && epoch === this.sessionEpoch &&
      this.cardGeneration.get(key) === generation &&
      (this.visibleKeys.size === 0 || this.visibleKeys.has(key));
    try {
      const resolved = await this.ports.resolveCandidateCover(candidate, current);
      if (!current()) {
        if (resolved.transferId !== undefined) this.ports.releaseDecodedCover(resolved.transferId);
        return;
      }
      const previous = this.cardStates.get(key);
      if (previous?.transferId !== undefined && previous.transferId !== resolved.transferId) {
        this.ports.releaseDecodedCover(previous.transferId);
      }
      this.cardStates.set(key, {
        state: 'ready',
        displayUrl: resolved.url,
        transferId: resolved.transferId,
      });
    } catch (_) {
      if (!current()) return;
      this.cardStates.set(key, { state: 'failed' });
    } finally {
      if (this.inFlight.get(key) === generation) {
        this.inFlight.delete(key);
      }
      if (this.disposed) return;
      this.emit();
      this.pumpQueue();
    }
  }

  private bumpCardGeneration(key: string): number {
    const next = (this.cardGeneration.get(key) ?? 0) + 1;
    this.cardGeneration.set(key, next);
    return next;
  }

  private clearApplyTimer(): void {
    if (this.applyTimer === undefined) return;
    clearTimeout(this.applyTimer);
    this.applyTimer = undefined;
  }

  private emit(): void {
    if (this.disposed) return;
    this.onSnapshot(this.snapshot());
  }
}
