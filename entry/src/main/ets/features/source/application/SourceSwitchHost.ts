import { hilog } from '@kit.PerformanceAnalysisKit';
import util from '@ohos.util';
import { ReaderCoreRequestError, isReaderCoreTransactionPendingError } from '@reader/core-harmony';
import { BookRequestNotDispatchedError } from '../../../common/BookRequestTypes';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationFence';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderCoreGateway, type ShelfBook } from '../../../app/ReaderCoreGateway';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { MangaAdmissionGateway } from '../../manga/application/MangaAdmissionGateway';
import { MangaSwitchOperations, type MangaSwitchRecoveryItem } from '../../manga/application/MangaSourceSwitchGateway';
import type { MangaSwitchProposal } from '../../manga/application/MangaSourceSwitchGateway';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ReadingPositionGateway } from '../../reading/application/ReadingPositionGateway';
import type { LocalReadingProgressState } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingBookSeed, RemoteReadingSession, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
import { remoteReadingFailureKindOf } from '../../../common/reading/RemoteContentAdmission';
import {
  remoteReadingPublicationFailureOf, remoteReadingRecoveryHintOf, type RemoteReadingIdentity,
} from '../../../common/reading/RemoteReadingContract';
import type { SourceSwitchPanelState } from '../../../common/SourceSwitchPresentationState';
import { sourceSwitchCanRefreshDiscovery, sourceSwitchDiscoveryState } from '../../../common/SourceSwitchPresentationState';
import { buildSourceSwitchCommitParams, listPendingSwitches, retainSourceSwitchSearchTiming, rollbackSwitch,
  sourceSwitchCandidateKey, sourceSwitchIsAlternative, SourceSwitchGateway,
  type PendingSourceSwitch, type SourceSwitchCandidate, type SourceSwitchCommitOutcome, type SourceSwitchCommitParams, type SourceSwitchSweepProgress,
  type SourceSwitchProbeQuery, type SourceSwitchTransactionProjection, type DiscoverySkippedSource } from './SourceSwitchGateway';

interface SourceSwitchCommand extends SourceSwitchCommitParams { operationId: string; sequence: number; }

class SourceSwitchReconciliationError extends Error {}

export interface SourceSwitchAnchor { chapterIndex: number; chapterTitle: string; }
export interface SourceSwitchPendingTransaction extends PendingSourceSwitch { targetChapterIndex: number; }
export interface SourceSwitchContext {
  query: SourceSwitchProbeQuery;
  inBookshelf: boolean;
  toc: SourceSwitchAnchor[];
  shelfBook?: ShelfBook;
  knownCandidates: SourceSwitchCandidate[];
  /** Current search publication, read only while the admitted lease is current. */
  readKnownCandidates?: () => SourceSwitchCandidate[];
}
export interface SourceSwitchWriteFact {
  generation: number;
  action: 'commit' | 'rollback';
  confirmation: 'undispatched' | 'confirmed' | 'unknown';
  message?: string;
  transactionId?: string;
  readbackFailed?: boolean;
  restoredBook?: RemoteReadingIdentity;
}
export interface SourceSwitchSnapshot {
  scopeId: number;
  visible: boolean;
  state: SourceSwitchPanelState;
  failureMessage: string;
  pending?: SourceSwitchPendingTransaction;
  rollbackInFlight: boolean;
  pendingCommand: boolean;
  write?: SourceSwitchWriteFact;
}
export interface PreviewChapterMatch {
  kind: 'matched' | 'ambiguous' | 'unmatched' | 'none';
  chapterIndex?: number;
}

const SOURCE_SWITCH_PUBLISH_THROTTLE_MS = 150;

/** Keeps existing visible candidate keys anchored while the user is pressing, scrolling, or inspecting. */
export function stabilizeSourceSwitchOrder(
  sortedKeys: readonly string[],
  frozenKeys: readonly string[],
  frozen: boolean,
): string[] {
  if (!frozen || frozenKeys.length === 0) return [...sortedKeys];
  const present = new Set<string>(sortedKeys);
  const result: string[] = [];
  const emitted = new Set<string>();
  for (const key of frozenKeys) {
    if (present.has(key) && !emitted.has(key)) {
      result.push(key);
      emitted.add(key);
    }
  }
  for (const key of sortedKeys) {
    if (!emitted.has(key)) {
      result.push(key);
      emitted.add(key);
    }
  }
  return result;
}

function normalizeChapterTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Matches an unshelved preview switch strictly by unique normalized chapter title; never guesses index 0. */
export function matchPreviewChapter(
  entries: readonly RemoteReadingTocEntry[],
  currentChapterTitle: string,
): PreviewChapterMatch {
  const target = normalizeChapterTitle(currentChapterTitle);
  if (target.length === 0) return { kind: 'none' };
  const matches: number[] = [];
  for (const entry of entries) {
    if (entry.navigable === false || entry.resumeOnly === true) continue;
    if (normalizeChapterTitle(entry.title) === target) matches.push(entry.index);
  }
  if (matches.length === 1) return { kind: 'matched', chapterIndex: matches[0] };
  if (matches.length > 1) return { kind: 'ambiguous' };
  return { kind: 'unmatched' };
}

export type SourceSwitchEffect =
  | {
    kind: 'previewReady';
    seed: RemoteReadingBookSeed;
    session: RemoteReadingSession;
    candidate: SourceSwitchCandidate;
    shelfSnapshot: ShelfBook | undefined;
    chapterMatch?: PreviewChapterMatch['kind'];
    chapterIndex?: number;
  }
  | { kind: 'targetReady'; book: ShelfBook; session: RemoteReadingSession; chapterIndex: number }
  | { kind: 'restoredForNextChoice'; book: ShelfBook }
  | { kind: 'rollbackReady'; book: ShelfBook }
  | { kind: 'canonicalReady'; book: ShelfBook }
  | { kind: 'acquisitionFailed'; identity: RemoteReadingIdentity; candidate: SourceSwitchCandidate; message: string }
  | { kind: 'closed' };
export interface SourceSwitchLease {
  /** Page navigation/lifecycle identity; the Host supplies its current book. */
  isCurrent: (identity: RemoteReadingIdentity) => boolean;
  changed: (snapshot: SourceSwitchSnapshot) => void;
  effect: (effect: SourceSwitchEffect) => void;
}

/** Owns the existing source-switch journey, never the reader component tree,
 * navigation, UI geometry, chapter matcher, or Core's before-image journal.
 * UI retirement stops delivery/acquisition. Accepted durable writes retain
 * their ACK/unknown fact; a matching shelf or pending list is never an ACK. */
export class SourceSwitchHost {
  private static readonly hosts = new WeakMap<ReaderRuntimeOwner, SourceSwitchHost>();
  private readonly runtime: ReaderRuntimeOwner;
  private readonly gateway: SourceSwitchGateway;
  private readonly shelf: ReaderCoreGateway;
  private readonly position: ReadingPositionGateway;
  // Only a book's unresolved command is retained for exact retry.
  private readonly commitCommands: SourceSwitchCommand[] = [];
  private libraryActivation?: () => boolean;
  private detachedRollback?: { identity: RemoteReadingIdentity; write: SourceSwitchWriteFact };
  private targetSession: RemoteReadingSession | undefined;
  private context: SourceSwitchContext | undefined;
  private lease: SourceSwitchLease | undefined;
  private generation: number = 0;
  private unsubscribe: (() => void) | undefined;
  private failedCandidate: SourceSwitchCandidate | undefined;
  private failedIdentity: RemoteReadingIdentity | undefined;
  private reconciliationGeneration: number = 0;
  private scopeGeneration: number = 0;
  private mangaIntents: MangaSwitchOperations | undefined;
  private previewPreparation: { generation: number; scopeId: number } | undefined;
  private pickQualification: { generation: number; scopeId: number } | undefined;
  private activePreviewTarget: { sourceId: string; bookId: string; match: PreviewChapterMatch } | undefined;
  private activeRollback: { token: number; transactionId: string; scopeId: number; generation: number } | undefined;
  private rollbackTokenSeq: number = 0;
  private discoveryPublishTimer: number | undefined;
  private snapshot: SourceSwitchSnapshot = { scopeId: 0, visible: false, state: { kind: 'discovering' },
    failureMessage: '', rollbackInFlight: false, pendingCommand: false };

  constructor(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtime = runtime;
    registerLibraryActivationCacheReset((): void => this.resetWarmRecoveryState(), runtime);
    this.gateway = new SourceSwitchGateway(runtime);
    this.shelf = new ReaderCoreGateway(runtime);
    this.position = new ReadingPositionGateway(runtime);
  }

  /** Typed manga preparation shares the feature's captured Runtime/gateway.
   * Manga's own progress transaction remains with its existing Core adapter. */
  mangaPreparationGateway(): SourceSwitchGateway {
    if (!ReaderRuntimeOwner.isCurrent(this.runtime)) throw new Error('MANGA_SESSION_CANCELLED');
    return this.gateway;
  }

  private mangaSwitchIntents(): MangaSwitchOperations {
    if (this.mangaIntents === undefined) this.mangaIntents = new MangaSwitchOperations(this.runtime);
    return this.mangaIntents;
  }

  commitMangaSwitch(proposal: MangaSwitchProposal, current: () => boolean): Promise<void> {
    return this.mangaSwitchIntents().commit(proposal, current);
  }

  reconcileMangaSwitch(from: RemoteReadingIdentity, target: RemoteReadingIdentity): Promise<boolean> {
    return this.mangaSwitchIntents().reconcile({ from, target });
  }

  mangaWriteWasNotDispatched(error: unknown): boolean {
    return error instanceof BookRequestNotDispatchedError || isReaderCoreTransactionPendingError(error);
  }

  async readMangaShelf(sourceId: string, bookId: string, isCurrent: () => boolean): Promise<ShelfBook | undefined> {
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime) && isCurrent();
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    const book = await this.shelf.loadShelfBook(sourceId, bookId, current);
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    return book;
  }

  async prepareMangaPreview(candidate: SourceSwitchCandidate, isCurrent: () => boolean,
    qualifiedQuery?: SourceSwitchProbeQuery): Promise<RemoteReadingSession> {
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtime) && isCurrent();
    if (!current() || candidate.category !== 'comic') throw new Error('MANGA_SESSION_CANCELLED');
    if (qualifiedQuery !== undefined && !this.gateway.admitsCandidate(candidate, qualifiedQuery)) {
      throw new Error('书籍身份已变更，请重新查找书源');
    }
    const seed: RemoteReadingBookSeed = this.seed(candidate);
    seed.contentKind = 'manga';
    const session = await this.runtime.bookAcquisitions().acquireBook(seed, { isCurrent: current, canDispatch: current });
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    if (session.contentKind !== 'manga' || !this.sameIdentity(session.identity, seed))
      throw new Error('漫画换源返回了其他书籍的阅读会话');
    const query = qualifiedQuery ?? this.context?.query ?? { sourceId: candidate.sourceId, bookId: candidate.bookUrl,
      bookName: candidate.bookName, author: candidate.author ?? '', authorIdentity: candidate.authorIdentity,
      sourceVersion: candidate.sourceVersion, currentChapterIndex: 0, currentChapterTitle: '' };
    this.gateway.assertAcquiredBook(candidate, session, query);
    await new MangaAdmissionGateway(this.runtime).verify(session, current);
    if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
    return session;
  }

  async readPreviewShelf(session: RemoteReadingSession, current: () => boolean): Promise<ShelfBook | undefined> {
    const book = await this.shelf.loadShelfBook(session.identity.sourceId, session.identity.bookId, current);
    if (book !== undefined && book.contentKind !== (session.contentKind ?? 'text')) {
      throw new Error('书籍类型与书架记录不一致，请重新打开书籍。');
    }
    return book;
  }

  /** One finite feature owner survives Index remounts for this exact Runtime.
   * A retired Runtime cannot evict a successor or borrow its pending work. */
  static forRuntime(runtime: ReaderRuntimeOwner = ReaderRuntimeOwner.current()): SourceSwitchHost {
    if (!ReaderRuntimeOwner.isCurrent(runtime)) throw new Error('换源服务已退役，请使用当前服务核对');
    let host = SourceSwitchHost.hosts.get(runtime);
    if (host === undefined) {
      host = new SourceSwitchHost(runtime);
      SourceSwitchHost.hosts.set(runtime, host);
    }
    return host;
  }

  current(): SourceSwitchSnapshot {
    if (this.libraryActivation?.() === false && !this.runtime.isLibraryReplacementInProgress()) this.resetWarmRecoveryState();
    return this.snapshot;
  }
  owns(runtime: ReaderRuntimeOwner): boolean { return this.runtime === runtime; }

  /** Rebind only the existing pending or failed acquisition journey after
   * Index's navigation seam. This does not open UI, execute IO, or mount trees. */
  bindReader(context: SourceSwitchContext, lease: SourceSwitchLease): boolean {
    const pending = this.current().pending;
    const ownsPending = pending !== undefined &&
      ((pending.targetSourceId === context.query.sourceId && pending.targetBookId === context.query.bookId) ||
        (pending.fromSourceId === context.query.sourceId && pending.fromBookId === context.query.bookId));
    const ownsFailure = this.failedCandidate !== undefined && this.failedIdentity !== undefined &&
      this.snapshot.failureMessage.length > 0 && this.sameIdentity(this.failedIdentity, context.query);
    const previewTarget = this.activePreviewTarget;
    const ownsPreview = previewTarget !== undefined &&
      previewTarget.sourceId === context.query.sourceId &&
      previewTarget.bookId === context.query.bookId &&
      (previewTarget.match.kind === 'ambiguous' || previewTarget.match.kind === 'unmatched');
    if ((!ownsPending && !ownsFailure && !ownsPreview) || this.snapshot.visible || this.snapshot.state.kind === 'switching' ||
      !ReaderRuntimeOwner.isCurrent(this.runtime)) return false;
    if (ownsPreview && !ownsPending && !ownsFailure && this.context !== undefined &&
      this.sameIdentity(this.context.query, context.query) && this.lease !== undefined && this.currentLease()) {
      this.context = context;
      this.lease = lease;
      if (!this.currentLease()) { this.retire(); return false; }
      this.publish();
      return true;
    }
    this.retire(); this.context = context; this.lease = lease;
    if (!this.currentLease()) { this.retire(); return false; }
    this.patch({ scopeId: ++this.scopeGeneration });
    this.publish(); return true;
  }

  open(context: SourceSwitchContext, lease: SourceSwitchLease, forceDiscovery: boolean = false): boolean {
    if (this.captureLibrary() === undefined) return false;
    const sameBook = this.context !== undefined && this.sameIdentity(context.query, this.context.query);
    if (context.query.sourceId === 'local' || this.snapshot.visible || this.snapshot.state.kind === 'switching' ||
      this.snapshot.rollbackInFlight) return false;
    this.retire();
    if (!sameBook) {
      this.failedIdentity = undefined; this.failedCandidate = undefined;
      const write = this.snapshot.write;
      if (this.context !== undefined && write?.action === 'rollback' && (write.confirmation === 'unknown' || write.readbackFailed)) {
        this.detachedRollback = { identity: this.identity(), write };
      }
      const pending = this.detachedRollback;
      const matches = pending !== undefined && this.sameIdentity(context.query, pending.identity);
      this.patch({ write: matches ? pending?.write : undefined });
      if (matches) this.detachedRollback = undefined;
      if (this.commandFor(context.query) === undefined) this.targetSession = undefined;
    }
    const write = this.snapshot.write;
    const reconciling = this.commandFor(context.query) !== undefined ||
      write?.confirmation === 'unknown' || write?.readbackFailed === true;
    this.context = context;
    this.lease = lease;
    if (!this.currentLease()) { this.retire(); return false; }
    this.patch({ scopeId: ++this.scopeGeneration, visible: true,
      state: reconciling ? this.snapshot.state : { kind: 'discovering' }, failureMessage: '' });
    this.publish();
    void this.openJourney(forceDiscovery);
    return true;
  }

  retry(scopeId: number): void {
    if (!this.currentScope(scopeId) || !this.snapshot.visible || this.snapshot.rollbackInFlight) return;
    if (this.snapshot.state.kind === 'failure' && this.failedCandidate !== undefined) {
      this.retryFailed(scopeId); return;
    }
    const write = this.snapshot.write;
    if (write?.action === 'rollback' && (write.confirmation === 'unknown' || write.readbackFailed)) {
      void this.reconcileRollback(true); return;
    }
    if (this.commandFor(this.identity()) !== undefined || write?.readbackFailed) {
      void this.reconcileCommit(true); return;
    }
    if (this.snapshot.state.kind === 'discoveryError' || this.snapshot.state.kind === 'empty') void this.openJourney(true);
  }

  stop(scopeId: number): void {
    if (!this.currentScope(scopeId) || !this.snapshot.visible || this.busyOrUnknown() ||
      this.snapshot.write?.readbackFailed === true || this.hasPendingCommand()) return;
    this.generation += 1; this.stopDiscovery();
    const state = this.snapshot.state;
    const skipped = state.kind === 'candidates' || state.kind === 'empty' ? state.skippedSources : undefined;
    this.patch({ state: state.kind === 'candidates' ?
      { kind: 'candidates', candidates: state.candidates, allowCachedLatency: state.allowCachedLatency, refreshing: false, stopped: true,
        ...(skipped === undefined ? {} : { skippedSources: skipped }) } :
      { kind: 'empty', stopped: true, ...(skipped === undefined ? {} : { skippedSources: skipped }) } });
    this.publish();
  }

  refresh(scopeId: number): void {
    if (!this.currentScope(scopeId) || !this.snapshot.visible || this.busyOrUnknown() ||
      this.snapshot.write?.readbackFailed === true || this.commandFor(this.identity()) !== undefined ||
      !sourceSwitchCanRefreshDiscovery(this.snapshot.state)) return;
    if (this.snapshot.state.kind === 'candidates') {
      void this.discover(true);
      return;
    }
    this.generation += 1;
    this.failedCandidate = undefined;
    this.failedIdentity = undefined;
    this.patch({ state: { kind: 'discovering' }, failureMessage: '' });
    this.publish();
    void this.openJourney(true);
  }

  consumeBack(scopeId: number): boolean { return this.close(scopeId); }

  canClose(scopeId: number): boolean {
    return this.snapshot.visible && scopeId === this.snapshot.scopeId && this.currentLibrary(this.libraryActivation);
  }

  /** Closing revokes UI delivery. Accepted Core writes and their recovery facts survive. */
  close(scopeId: number): boolean {
    if (!this.canClose(scopeId)) return false;
    this.generation += 1;
    this.pickQualification = undefined;
    this.previewPreparation = undefined;
    const acquisitionFailure = this.snapshot.state.kind === 'failure' && this.failedCandidate !== undefined;
    if (acquisitionFailure) { this.failedCandidate = undefined; this.failedIdentity = undefined; }
    this.stopDiscovery();
    this.patch({ visible: false, state: { kind: 'discovering' },
      failureMessage: acquisitionFailure ? '' : this.snapshot.failureMessage });
    this.publish();
    this.deliver({ kind: 'closed' });
    return true;
  }

  /** Page teardown cannot cancel or erase a command already sent to Core. */
  retire(): void {
    this.generation += 1;
    this.reconciliationGeneration += 1;
    this.stopDiscovery();
    // Qualification and unshelved preview own only cancellable read consumers.
    // Revoke their lease immediately; old IO cannot own a successor scope.
    if (this.pickQualification !== undefined || this.previewPreparation !== undefined) {
      this.pickQualification = undefined;
      this.previewPreparation = undefined;
      this.patch({ state: { kind: 'discovering' } });
    }
    this.patch({ visible: false });
    this.lease = undefined;
  }

  blocksExit(identity: RemoteReadingIdentity): boolean {
    return this.snapshot.visible && this.currentLease() &&
      (this.commandFor(identity) !== undefined ||
        (this.sameIdentity(identity, this.identity()) && this.busyOrUnknown()));
  }

  currentTransactionId(identity: RemoteReadingIdentity): string | undefined {
    if (!this.currentLibrary(this.libraryActivation)) return undefined;
    const pending = this.snapshot.pending;
    return pending?.targetSourceId === identity.sourceId && pending.targetBookId === identity.bookId
      ? pending.transactionId : undefined;
  }

  dismissFailure(scopeId: number): void {
    if (!this.currentScope(scopeId)) return;
    this.failedCandidate = undefined; this.failedIdentity = undefined;
    this.patch({ failureMessage: '' }); this.publish();
  }

  showAcquisitionFailure(scopeId: number): void {
    if (!this.currentScope(scopeId) || this.snapshot.visible || this.failedCandidate === undefined ||
      this.failedIdentity === undefined || !this.sameIdentity(this.failedIdentity, this.identity()) ||
      this.snapshot.failureMessage.length === 0 || this.busyOrUnknown()) return;
    this.patch({ visible: true,
      state: { kind: 'failure', message: this.snapshot.failureMessage } });
    this.publish();
  }

  retryFailed(scopeId: number): void {
    const candidate = this.failedCandidate, identity = this.failedIdentity;
    if (!this.currentScope(scopeId) || (this.snapshot.visible && this.snapshot.state.kind !== 'failure') ||
      candidate === undefined || identity === undefined ||
      !this.sameIdentity(identity, this.identity()) || this.busyOrUnknown()) return;
    this.patch({ visible: true, state: { kind: 'candidates', candidates: [candidate] } });
    this.publish(); void this.pick(candidate, scopeId);
  }

  async pick(candidate: SourceSwitchCandidate, scopeId: number): Promise<void> {
    const initialContext = this.context;
    if (initialContext === undefined || !this.currentScope(scopeId) || !this.snapshot.visible ||
      this.snapshot.state.kind !== 'candidates' || this.busyOrUnknown() ||
      sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl) ===
        sourceSwitchCandidateKey(initialContext.query.sourceId, initialContext.query.bookId)) return;
    let context: SourceSwitchContext = initialContext;
    const canonical = this.snapshot.state.candidates.find((value): boolean =>
      sourceSwitchCandidateKey(value.sourceId, value.bookUrl) === sourceSwitchCandidateKey(candidate.sourceId, candidate.bookUrl) &&
      value.sourceVersion === candidate.sourceVersion);
    if (canonical === undefined) return;
    candidate = canonical;
    if (!this.gateway.admitsCandidate(candidate, context.query)) return;
    const generation = ++this.generation;
    this.stopDiscovery();
    this.failedCandidate = undefined; this.failedIdentity = undefined;
    this.patch({ failureMessage: '', state: { kind: 'switching', targetSourceId: candidate.sourceId } });
    const qualification = { generation, scopeId };
    this.pickQualification = qualification;
    this.publish();
    const admitted = (): boolean => this.admitted(generation);
    try {
      // Known rows can paint before registry IO finishes; a click still must
      // qualify the current query before acquisition or any durable write.
      const query = await this.gateway.resolveProbeQueryIdentity(context.query, admitted, candidate);
      if (!admitted()) return;
      if (!this.gateway.admitsCandidate(candidate, query)) throw new Error('书籍身份已变更，请重新查找书源');
      context = { ...context, query }; this.context = context;
    } catch (error) {
      if (admitted()) {
        this.patch({ state: { kind: 'discoveryError', message: this.publicFailure(error) } });
        this.publish();
      }
      return;
    } finally {
      if (this.pickQualification === qualification) {
        this.pickQualification = undefined;
        this.settleRetired(generation, scopeId);
      }
    }
    if (!context.inBookshelf) {
      const preparation = { generation, scopeId };
      this.previewPreparation = preparation;
      try {
        const seed = this.seed(candidate);
        const session = await this.runtime.bookAcquisitions().acquireBook(seed, { isCurrent: admitted });
        if (!admitted()) return;
        if (!this.sameIdentity(session.identity, seed)) throw new Error('换源返回了其他书籍的阅读会话');
        this.gateway.assertAcquiredBook(candidate, session, context.query);
        const shelfSnapshot = await this.readPreviewShelf(session, admitted);
        if (!admitted()) return;
        const chapterMatch = matchPreviewChapter(session.entries, context.query.currentChapterTitle);
        this.hide();
        this.activePreviewTarget = { sourceId: seed.sourceId, bookId: seed.bookId, match: chapterMatch };
        try {
          this.deliver({
            kind: 'previewReady',
            seed,
            session,
            candidate,
            shelfSnapshot,
            chapterMatch: chapterMatch.kind,
            chapterIndex: chapterMatch.chapterIndex,
          });
        } finally {
          if (chapterMatch.kind !== 'ambiguous' && chapterMatch.kind !== 'unmatched' &&
            this.activePreviewTarget?.sourceId === seed.sourceId && this.activePreviewTarget?.bookId === seed.bookId) {
            this.activePreviewTarget = undefined;
          }
        }
      } catch (error) { if (admitted()) this.acquisitionFailed(candidate, this.publicFailure(error)); }
      finally {
        if (this.previewPreparation === preparation) {
          this.previewPreparation = undefined;
          this.settleRetired(generation, scopeId);
        }
      }
      return;
    }
    const evidence = new ReaderWriteEvidence();
    try {
      const restored = await this.runtime.trackLibraryOperation(this.prepareNextChoice(generation));
      if (!admitted()) return;
      if (restored?.sourceId === candidate.sourceId && restored.bookId === candidate.bookUrl) {
        this.hide();
        this.deliver({ kind: 'closed' });
        return;
      }
      const toc = await this.gateway.fetchTargetToc(candidate.sourceId, candidate.bookUrl, admitted, candidate);
      if (!admitted()) return;
      this.gateway.assertAcquiredBook(candidate, toc.readingSession, context.query);
      this.targetSession = toc.readingSession;
      const identity = this.identity();
      let outcome: SourceSwitchCommitOutcome | undefined;
      await this.position.runSerial(async (): Promise<void> => {
        if (!admitted()) return;
        const anchor = await this.loadAnchor(generation, restored);
        if (!admitted()) return;
        const nonce = util.generateRandomUUID();
        const head = await this.gateway.queryTransaction(nonce, undefined, admitted);
        if (!admitted()) return;
        const sequence = (head.head?.sequence ?? 0) + 1;
        if (head.transaction !== undefined || !Number.isSafeInteger(sequence) || sequence <= 0) {
          throw new SourceSwitchReconciliationError('无法分配换源流水，请稍后重新打开书籍');
        }
        const params = buildSourceSwitchCommitParams(identity, candidate, toc, anchor.chapterTitle,
          anchor.chapterIndex, Math.floor(Date.now() / 1000));
        const command: SourceSwitchCommand = { ...params, operationId: `${nonce}/${sequence}`, sequence };
        this.commitCommands.push(command);
        outcome = await this.dispatchCommit(command, admitted, generation, evidence);
      });
      if (outcome === undefined || !admitted()) return;
      if (outcome.status === 'success' || evidence.confirmation() === 'unknown') {
        await this.reconcileCommit(false);
      } else {
        this.patch({ state: { kind: 'discoveryError', message: this.publicFailure(outcome.error) } });
        this.publish();
      }
    } catch (error) {
      if (!admitted()) return;
      const write = this.snapshot.write;
      if (error instanceof SourceSwitchReconciliationError) {
        this.patch({ state: { kind: 'discoveryError', message: error.message } });
        this.publish();
      } else if (write?.generation === generation && write.action === 'rollback' && write.transactionId !== undefined) {
        this.writeFailure(this.publicFailure(error), write);
        if (write.confirmation === 'unknown') await this.reconcileRollback(false);
      } else {
        this.acquisitionFailed(candidate, this.publicFailure(error));
      }
    } finally { this.settleRetired(generation, scopeId); }
  }

  private dispatchCommit(command: SourceSwitchCommand, current: () => boolean, generation: number,
    evidence: ReaderWriteEvidence, retry: boolean = false): Promise<SourceSwitchCommitOutcome> {
    const activation = this.libraryActivation;
    const task: Promise<SourceSwitchCommitOutcome> = Promise.resolve().then(async (): Promise<SourceSwitchCommitOutcome> => {
      try {
        const outcome = await this.gateway.commitSwitch(command, current, evidence, (): void => { this.runtime.trackLibraryOperation(task); });
        if (this.currentLibrary(activation) && this.context !== undefined &&
          this.ownsCommand(this.context.query, command) && (!retry || evidence.confirmation() === 'confirmed') &&
          (evidence.confirmation() !== 'undispatched' || generation === this.generation)) {
          this.recordWrite(generation, 'commit', evidence, outcome.status === 'failed' ? this.publicFailure(outcome.error) : undefined, command.operationId);
        }
        return outcome;
      } finally {
        if (!retry && evidence.confirmation() === 'undispatched') this.releaseCommand(command.operationId);
      }
    });
    return task;
  }

  /** Existing exact journal, selected by an explicit user recovery action. */
  async rollback(scopeId: number): Promise<void> {
    if (!this.currentScope(scopeId) || this.snapshot.rollbackInFlight || this.snapshot.state.kind !== 'failure' ||
      this.snapshot.state.transactionId === undefined) return;
    await this.rollbackTransaction(this.snapshot.state.transactionId);
  }

  async rollbackReaderTarget(identity: RemoteReadingIdentity, transactionId: string, scopeId: number): Promise<void> {
    if (!this.currentScope(scopeId) || this.snapshot.visible || this.busyOrUnknown() ||
      !this.sameIdentity(identity, this.identity()) || this.currentTransactionId(identity) !== transactionId) return;
    await this.rollbackTransaction(transactionId, identity);
  }

  async inspectPending(isCurrent: () => boolean): Promise<PendingSourceSwitch[] | undefined> {
    const library = this.captureLibrary();
    if (library === undefined) return undefined;
    const generation = ++this.reconciliationGeneration;
    const current = (): boolean => generation === this.reconciliationGeneration && this.currentLibrary(library) && isCurrent();
    const records = await listPendingSwitches(this.runtime, current);
    return current() ? records : undefined;
  }

  inspectMangaRecovery(): Promise<MangaSwitchRecoveryItem[]> {
    return this.mangaSwitchIntents().inspectMangaRecovery();
  }

  reconcileMangaRecovery(operationId: string): Promise<MangaSwitchRecoveryItem | undefined> {
    return this.mangaSwitchIntents().reconcileMangaRecovery(operationId);
  }

  replayMangaRecovery(operationId: string): Promise<MangaSwitchRecoveryItem | undefined> {
    return this.mangaSwitchIntents().replayMangaRecovery(operationId);
  }

  retryMangaRecovery(operationId: string): Promise<MangaSwitchRecoveryItem | undefined> {
    return this.replayMangaRecovery(operationId);
  }

  discardMangaRecovery(operationId: string): Promise<boolean> {
    return this.mangaSwitchIntents().discardMangaRecovery(operationId);
  }

  async resolveTransaction(identity: RemoteReadingIdentity, isCurrent: () => boolean): Promise<string | undefined> {
    if (identity.sourceId === 'local' || !isCurrent()) return undefined;
    const library = this.captureLibrary();
    if (library === undefined) return undefined;
    const active = this.currentTransactionId(identity);
    if (active !== undefined) return active;
    const current = (): boolean => this.currentLibrary(library) && isCurrent();
    const records = await listPendingSwitches(this.runtime, current);
    if (!current()) return undefined;
    const pending = this.pendingFor(records, identity);
    if (pending === undefined) return undefined;
    this.patch({ pending });
    this.publish();
    return pending.transactionId;
  }

  /** Called only by the existing Core-confirmed first canonical anchor commit. */
  targetCommitted(identity: RemoteReadingIdentity, transactionId: string): SourceSwitchPendingTransaction | undefined {
    const pending = this.snapshot.pending;
    if (pending === undefined || pending.transactionId !== transactionId || this.currentTransactionId(identity) === undefined) return undefined;
    this.patch({ pending: undefined });
    this.publish();
    return pending;
  }

  private beginRollback(transactionId: string, scopeId: number, generation: number):
    { token: number; transactionId: string; scopeId: number; generation: number } | undefined {
    if (this.activeRollback !== undefined) return undefined;
    const owner = { token: ++this.rollbackTokenSeq, transactionId, scopeId, generation };
    this.activeRollback = owner;
    this.patch({ rollbackInFlight: true });
    return owner;
  }

  private endRollback(owner: { token: number; transactionId: string; scopeId: number; generation: number }): boolean {
    if (this.activeRollback !== owner) return false;
    this.activeRollback = undefined;
    this.patch({ rollbackInFlight: false });
    return true;
  }

  private rollbackTransaction(transactionId: string, readerTarget?: RemoteReadingIdentity): Promise<void> {
    return this.runtime.trackLibraryOperation(this.executeRollback(transactionId, readerTarget));
  }

  private async executeRollback(transactionId: string, readerTarget?: RemoteReadingIdentity): Promise<void> {
    if (this.activeRollback !== undefined) return;
    const scope = this.snapshot.scopeId, activation = this.libraryActivation, previous = this.snapshot.write;
    const generation = ++this.generation, evidence = new ReaderWriteEvidence();
    const rollbackOwner = this.beginRollback(transactionId, scope, generation);
    if (rollbackOwner === undefined) return;
    const admitted = (): boolean => this.admitted(generation);
    const stillPending = (): boolean => readerTarget === undefined || this.currentTransactionId(readerTarget) === transactionId;
    this.stopDiscovery();
    this.patch({ state: { kind: 'switching', targetSourceId: '' } });
    this.publish();
    try {
      const result = await rollbackSwitch(this.runtime, transactionId, (): boolean => admitted() && stillPending(), evidence);
      if (!this.currentLibrary(activation)) return;
      this.confirmRollback(transactionId, generation, result.restoredBook);
      if (!admitted()) return;
      this.hide(); this.deliver({ kind: 'rollbackReady', book: result.restoredBook });
    } catch (error) {
      if (!this.currentLibrary(activation)) return;
      if (error instanceof ReaderCoreRequestError && error.event.error.details?.['reason'] === 'already_finalized' &&
        error.event.error.details?.['transactionId'] === transactionId) {
        this.rollbackAlreadyFinalized(transactionId, generation);
        return;
      }
      if (evidence.confirmation() === 'undispatched' && previous?.action === 'rollback' &&
        previous.transactionId === transactionId && previous.confirmation === 'unknown') {
        this.patch({ write: { ...previous, generation } });
      } else {
        if (admitted() && !stillPending() && evidence.confirmation() === 'undispatched') { this.hide(); return; }
        this.recordWrite(generation, 'rollback', evidence, this.publicFailure(error), transactionId);
      }
      if (!admitted()) return;
      this.patch({ visible: true });
      this.writeFailure(this.publicFailure(error), this.snapshot.write!);
      if (evidence.confirmation() === 'unknown') await this.reconcileRollback(false);
    } finally {
      if (this.endRollback(rollbackOwner)) {
        this.publish();
        if (scope === this.snapshot.scopeId) this.settleRetired(generation, scope);
      }
    }
  }

  private async prepareNextChoice(generation: number): Promise<ShelfBook | undefined> {
    const current = (): boolean => this.admitted(generation);
    const identity = this.identity();
    let pending = this.snapshot.pending;
    if (pending?.targetSourceId !== identity.sourceId || pending.targetBookId !== identity.bookId) {
      const records = await listPendingSwitches(this.runtime, current);
      if (!current()) throw new Error('source switch aborted');
      pending = this.pendingFor(records, identity);
      if (pending === undefined) return undefined;
      this.patch({ pending });
    }
    const transaction = pending, evidence = new ReaderWriteEvidence(), activation = this.libraryActivation;
    let restored: ShelfBook;
    try {
      const result = await rollbackSwitch(this.runtime, transaction.transactionId, current, evidence);
      if (!this.currentLibrary(activation)) throw new Error('source switch aborted');
      restored = result.restoredBook;
      this.confirmRollback(transaction.transactionId, generation, restored);
    } catch (error) {
      if (!this.currentLibrary(activation)) throw error as Error;
      if (!(error instanceof ReaderCoreRequestError) || error.event.error.details?.['reason'] !== 'already_finalized' ||
        error.event.error.details?.['transactionId'] !== transaction.transactionId) {
        this.recordWrite(generation, 'rollback', evidence, this.publicFailure(error), transaction.transactionId);
        throw error as Error;
      }
      this.rollbackAlreadyFinalized(transaction.transactionId, generation, current());
      if (!current()) throw error as Error;
      const target = { sourceId: transaction.targetSourceId, bookId: transaction.targetBookId };
      this.patch({ write: { ...this.snapshot.write!, restoredBook: target, readbackFailed: true } });
      const canonical = await this.shelf.loadShelfBook(transaction.targetSourceId, transaction.targetBookId, current)
        .catch((): never => { throw new SourceSwitchReconciliationError('换源已完成，暂时无法读取书架，请重试'); });
      if (!current()) throw error as Error;
      if (canonical === undefined) {
        this.patch({ write: undefined });
        throw new SourceSwitchReconciliationError('换源已完成，目标书籍已移出书架');
      }
      restored = canonical;
    }
    if (!current()) throw new Error('source switch aborted');
    this.clearPending(transaction.transactionId);
    this.patch({ write: undefined });
    this.deliver({ kind: 'restoredForNextChoice', book: restored });
    const context = this.context;
    if (context === undefined) throw new Error('source switch aborted');
    const same = this.sameIdentity(identity, restored);
    const query: SourceSwitchProbeQuery = { sourceId: restored.sourceId, bookId: restored.bookId, bookName: restored.title,
      author: restored.author, contentKind: context.query.contentKind,
      currentChapterIndex: context.query.currentChapterIndex, currentChapterTitle: context.query.currentChapterTitle };
    this.context = { ...context, query, toc: same ? context.toc : [], shelfBook: restored };
    if (!current()) throw new Error('source switch aborted');
    return restored;
  }

  private async loadAnchor(generation: number, restored?: ShelfBook): Promise<SourceSwitchAnchor> {
    const context = this.context;
    if (context === undefined) throw new Error('source switch aborted');
    const current = (): boolean => this.admitted(generation), identity = this.identity();
    try {
      const progress = await this.position.read(identity, current);
      if (!current()) throw new Error('source switch aborted');
      return this.resolveAnchor(progress, restored);
    } catch (error) {
      if (!current() || remoteReadingFailureKindOf(error) !== 'POSITION_CONTEXT_STALE') throw error as Error;
      const canonical = await this.shelf.loadShelfBook(identity.sourceId, identity.bookId, current);
      if (!current() || canonical?.sourceId !== identity.sourceId || canonical.bookId !== identity.bookId ||
        canonical.currentChapterIndex === undefined || !Number.isSafeInteger(canonical.currentChapterIndex) ||
        canonical.currentChapterIndex < 0) throw error as Error;
      return { chapterIndex: canonical.currentChapterIndex,
        chapterTitle: context.toc.find((entry): boolean => entry.chapterIndex === canonical.currentChapterIndex)?.chapterTitle ?? '' };
    }
  }

  private resolveAnchor(progress: LocalReadingProgressState, restored?: ShelfBook): SourceSwitchAnchor {
    const context = this.context;
    if (context === undefined) throw new Error('source switch aborted');
    for (const book of [restored, context.shelfBook]) {
      if (book?.currentChapterTitle !== undefined && book.currentChapterIndex !== undefined &&
        (progress.kind === 'missing' || progress.progress.chapterIndex === book.currentChapterIndex) &&
        (book === restored || context.toc.length === 0)) {
        return { chapterIndex: book.currentChapterIndex, chapterTitle: book.currentChapterTitle };
      }
    }
    const index = progress.kind === 'restored' ? progress.progress.chapterIndex : context.toc[0]?.chapterIndex;
    const entry = context.toc.find((value): boolean => value.chapterIndex === index);
    if (entry !== undefined) return entry;
    if (progress.kind === 'restored' && Number.isSafeInteger(index) && index !== undefined && index >= 0) {
      return { chapterIndex: index, chapterTitle: '' };
    }
    if (context.toc.length === 0) {
      return { chapterIndex: 0, chapterTitle: '' };
    }
    throw new Error('当前目录不可用，且没有可核对的阅读位置，请先恢复目录');
  }

  private async discover(force: boolean): Promise<void> {
    const context = this.context;
    if (context === undefined || !this.currentLease()) return;
    const generation = ++this.generation, scopeId = this.snapshot.scopeId;
    const current = (): boolean => this.admitted(generation);
    this.stopDiscovery();
    const known = (): SourceSwitchCandidate[] => context.readKnownCandidates?.() ?? context.knownCandidates;
    const previous = this.snapshot.state.kind === 'candidates'
      ? this.snapshot.state.candidates.map(retainSourceSwitchSearchTiming) : [];
    const immediate = force ? previous : known().filter((row: SourceSwitchCandidate): boolean => this.gateway.admitsCandidate(row, context.query));
    const publish = (rows: SourceSwitchCandidate[], refreshing: boolean, sweep?: SourceSwitchSweepProgress,
      error?: string, allowCachedLatency: boolean = false,
      skippedSources?: DiscoverySkippedSource[]): void => {
      if (!current()) return;
      const state: SourceSwitchPanelState = sourceSwitchDiscoveryState({
        candidates: rows, skippedSources, refreshing, sweep, refreshError: error, allowCachedLatency,
      });
      this.patch({ state });
      this.publish();
    };
    publish(immediate, force || immediate.length === 0);
    let lastPublishedAt = Date.now();
    let publishedCount = immediate.length;
    let pendingPublish: {
      rows: SourceSwitchCandidate[];
      refreshing: boolean;
      sweep?: SourceSwitchSweepProgress;
      allowCachedLatency: boolean;
      skippedSources: DiscoverySkippedSource[];
    } | undefined = undefined;
    const flushPendingPublish = (): void => {
      this.clearDiscoveryPublishTimer();
      const pending = pendingPublish;
      pendingPublish = undefined;
      if (pending === undefined || !current()) return;
      lastPublishedAt = Date.now();
      publishedCount = pending.rows.length;
      publish(pending.rows, pending.refreshing, pending.sweep, undefined, pending.allowCachedLatency, pending.skippedSources);
    };
    const publishCoalesced = (rows: SourceSwitchCandidate[], refreshing: boolean, sweep?: SourceSwitchSweepProgress,
      allowLatency: boolean = false, skipped: DiscoverySkippedSource[] = []): void => {
      if (!current()) return;
      const now = Date.now();
      const firstHit = publishedCount === 0 && rows.length > 0;
      const isFinalSweep = sweep !== undefined && sweep.checked >= sweep.total;
      if (firstHit || isFinalSweep || now - lastPublishedAt >= SOURCE_SWITCH_PUBLISH_THROTTLE_MS) {
        this.clearDiscoveryPublishTimer();
        pendingPublish = undefined;
        lastPublishedAt = now;
        publishedCount = rows.length;
        publish(rows, refreshing, sweep, undefined, allowLatency, skipped);
        return;
      }
      pendingPublish = { rows, refreshing, sweep, allowCachedLatency: allowLatency, skippedSources: skipped };
      if (this.discoveryPublishTimer === undefined) {
        const waitMs = Math.max(0, SOURCE_SWITCH_PUBLISH_THROTTLE_MS - (now - lastPublishedAt));
        this.discoveryPublishTimer = setTimeout(flushPendingPublish, waitMs);
      }
    };
    let admittedQuery: SourceSwitchProbeQuery | undefined;
    try {
      const query = await this.gateway.resolveProbeQueryIdentity(context.query, current);
      if (!current()) return;
      admittedQuery = query;
      this.context = { ...context, query };
      const cached = await this.gateway.loadCachedCandidates(query, current, known());
      if (!current()) return;
      let rows = cached;
      let skippedSources: DiscoverySkippedSource[] = [];
      let allowCachedLatency = !force && cached.some(sourceSwitchIsAlternative);
      if (!allowCachedLatency) {
        const progress = (values: SourceSwitchCandidate[], sweep?: SourceSwitchSweepProgress): void =>
          publishCoalesced(values, true, sweep, false, skippedSources);
        const outcome = await this.gateway.refreshCandidates(query, current, progress, cached, force);
        if (!current()) return;
        this.clearDiscoveryPublishTimer();
        pendingPublish = undefined;
        if (outcome.kind === 'sources') {
          rows = outcome.candidates;
          skippedSources = outcome.skippedSources ?? [];
        }
      }
      publishedCount = rows.length;
      lastPublishedAt = Date.now();
      publish(rows, false, undefined, undefined, allowCachedLatency, skippedSources);
      // Each acquisition publication can upgrade a visible result to current
      // directory or readable evidence. Coalesce work until the current read ends.
      let reading = false, dirty = false;
      const refresh = (): void => {
        if (!current()) return;
        if (reading) { dirty = true; return; }
        reading = true;
        void this.gateway.loadCachedCandidates(query, current, known()).then((latest: SourceSwitchCandidate[]): void => {
          if (!current()) return;
          const merged = new Map<string, SourceSwitchCandidate>();
          const state = this.snapshot.state;
          if (state.kind === 'candidates') for (const row of state.candidates) merged.set(sourceSwitchCandidateKey(row.sourceId, row.bookUrl), row);
          for (const row of latest) merged.set(sourceSwitchCandidateKey(row.sourceId, row.bookUrl), row);
          publishCoalesced(Array.from(merged.values()), false, undefined, allowCachedLatency, skippedSources);
        }).catch((): void => { /* The admitted sweep remains actionable until another publication. */ }).finally((): void => {
          reading = false;
          if (dirty) { dirty = false; refresh(); }
        });
      };
      this.unsubscribe = this.runtime.bookAcquisitions().subscribe(refresh);
    } catch (error) {
      this.clearDiscoveryPublishTimer();
      pendingPublish = undefined;
      const retained = this.snapshot.state;
      publish(admittedQuery !== undefined && retained.kind === 'candidates' ? retained.candidates : [],
        false, undefined, this.publicFailure(error));
    } finally { this.publishInterruptedDiscovery(generation, scopeId); }
  }

  private hasPendingCommand(): boolean {
    return this.context !== undefined && this.commandFor(this.identity()) !== undefined;
  }

  private patch(value: Partial<SourceSwitchSnapshot>): void {
    const next: SourceSwitchSnapshot = { ...this.snapshot, ...value };
    this.snapshot = { ...next, pendingCommand: this.hasPendingCommand() };
  }

  private recordWrite(generation: number, action: 'commit' | 'rollback', evidence: ReaderWriteEvidence,
    message?: string, transactionId?: string): void {
    this.patch({ write: { generation, action, confirmation: evidence.confirmation(), message, transactionId } });
  }

  private async openJourney(forceDiscovery: boolean): Promise<void> {
    const generation = this.generation, scopeId = this.snapshot.scopeId, current = (): boolean => this.admitted(generation);
    try {
      if (this.snapshot.write?.action === 'rollback' &&
        (this.snapshot.write.confirmation === 'unknown' || this.snapshot.write.readbackFailed)) {
        await this.reconcileRollback(false); return;
      }
      if (this.commandFor(this.identity()) !== undefined || this.snapshot.write?.readbackFailed) {
        const releasedBeforeReconcile = await this.reconcileCommit(false, forceDiscovery);
        if (!releasedBeforeReconcile || !current()) return;
      }
      if (this.context?.inBookshelf === true) {
        const identity = this.identity();
        const records = await listPendingSwitches(this.runtime, current);
        if (!current()) return;
        const pending = this.pendingFor(records, identity, true);
        this.patch({ pending });
        if (pending?.fromSourceId === identity.sourceId && pending.fromBookId === identity.bookId) {
          const query = await this.gateway.queryTransaction(pending.transactionId, undefined, current);
          if (!current()) return;
          if (query.transaction !== undefined) {
            this.publishRecovered(query.transaction, generation);
            await this.deliverRecovered(query.transaction, generation);
          } else {
            this.patch({ state: { kind: 'failure', message: '已有待处理换源，可撤销后继续', transactionId: pending.transactionId } });
            this.publish();
          }
          return;
        }
      }
      await this.discover(forceDiscovery);
    } catch (error) {
      if (!current()) return;
      if (this.snapshot.write?.confirmation === 'confirmed') this.writeFailure(this.publicFailure(error), this.snapshot.write);
      else {
        this.patch({ state: { kind: 'discoveryError', message: this.publicFailure(error) } });
        this.publish();
      }
    } finally { this.publishInterruptedDiscovery(generation, scopeId); }
  }

  private pendingFor(records: PendingSourceSwitch[], identity: RemoteReadingIdentity, includeOrigin: boolean = false):
    SourceSwitchPendingTransaction | undefined {
    const matches = records.filter((record): boolean =>
      (record.targetSourceId === identity.sourceId && record.targetBookId === identity.bookId) ||
      (includeOrigin && record.fromSourceId === identity.sourceId && record.fromBookId === identity.bookId));
    if (matches.length > 1) throw new SourceSwitchReconciliationError('当前书籍存在多个未完成的换源记录，请重试');
    return matches[0] === undefined ? undefined : { ...matches[0], targetChapterIndex: -1 };
  }

  private async reconcileCommit(retry: boolean, discoverOnTarget?: boolean): Promise<boolean> {
    const generation = this.generation, current = (): boolean => this.admitted(generation);
    const command = this.commandFor(this.identity());
    const original = this.snapshot.write;
    const operationId = command?.operationId ?? original?.transactionId;
    if (operationId === undefined) return false;
    try {
      let recovered: SourceSwitchTransactionProjection | undefined;
      let rejected: string | undefined;
      let commandReleased = false;
      await this.position.runSerial(async (): Promise<void> => {
        if (!current()) return;
        if (this.commandFor(this.identity()) !== command) {
          commandReleased = true;
          return;
        }
        let result = await this.gateway.queryTransaction(operationId, command, current);
        if (!current()) return;
        if (result.transaction === undefined && command !== undefined) {
          // Core reads the receipt before reading the head. A second read can
          // recover an operation that committed between those two reads.
          if ((result.head?.sequence ?? 0) >= command.sequence) {
            result = await this.gateway.queryTransaction(operationId, command, current);
            if (!current()) return;
            if (result.transaction === undefined && result.head?.operationId !== operationId) {
              rejected = '原换源流水已变更，请重新选择书源';
            }
          } else if (retry && (result.head?.sequence ?? 0) === command.sequence - 1 &&
            this.sameIdentity(this.identity(), command.from)) {
            const evidence = new ReaderWriteEvidence();
            const outcome = await this.dispatchCommit(command, current, generation, evidence, true);
            if (!current()) return;
            if (outcome.status === 'failed' && evidence.confirmation() === 'undispatched') {
              if (!outcome.rejectedBeforeExecution) throw new SourceSwitchReconciliationError(this.publicFailure(outcome.error));
              rejected = this.publicFailure(outcome.error);
            }
            result = await this.gateway.queryTransaction(operationId, command, current);
            if (!current()) return;
          }
        }
        recovered = result.transaction;
        if (recovered === undefined && rejected === undefined) {
          throw new SourceSwitchReconciliationError('尚未取得换源精确回执，请重试核对原操作');
        }
      });
      if (!current()) return false;
      if (commandReleased && command !== undefined && this.snapshot.write?.readbackFailed !== true) {
        return true;
      }
      if (recovered === undefined) {
        if (rejected === undefined) return false;
        this.releaseCommand(operationId);
        this.patch({ write: undefined, state: { kind: 'discoveryError', message: rejected } });
        this.publish();
        return false;
      }
      this.publishRecovered(recovered, generation);
      if (discoverOnTarget !== undefined && recovered.phase === 'pending' && this.sameIdentity(this.identity(), recovered.target)) {
        this.finishReadback();
        await this.discover(discoverOnTarget);
      } else {
        await this.deliverRecovered(recovered, generation);
      }
      return false;
    } catch (error) {
      if (!current()) return false;
      const write = this.snapshot.write;
      this.writeFailure(this.publicFailure(error), write?.transactionId === operationId ? write :
        { generation, action: 'commit', confirmation: 'unknown', transactionId: operationId });
      return false;
    }
  }

  private publishRecovered(transaction: SourceSwitchTransactionProjection, generation: number): void {
    this.patch({ write: { generation, action: transaction.phase === 'rolledBack' ? 'rollback' : 'commit',
      confirmation: 'confirmed', transactionId: transaction.operationId, readbackFailed: true },
      pending: transaction.phase === 'pending' ? { fromSourceId: transaction.from.sourceId, fromBookId: transaction.from.bookId,
        targetSourceId: transaction.target.sourceId, targetBookId: transaction.target.bookId,
        targetChapterIndex: transaction.commit.matchedChapter.order, transactionId: transaction.operationId } : undefined });
  }

  private async deliverRecovered(transaction: SourceSwitchTransactionProjection, generation: number): Promise<void> {
    if (!this.admitted(generation) || this.snapshot.write?.transactionId !== transaction.operationId) return;
    const contextIdentity = this.identity();
    if (transaction.phase === 'rolledBack') {
      const history = transaction.restoredBook;
      if (history === undefined) throw new SourceSwitchReconciliationError('换源回滚缺少精确恢复书籍');
      await this.deliverRestoredBook(history, generation);
    } else if (this.sameIdentity(contextIdentity, transaction.target)) {
      this.finishReadback({ kind: 'closed' });
    } else if (transaction.phase === 'pending' && this.targetSession !== undefined &&
      this.sameIdentity(this.targetSession.identity, transaction.target)) {
      this.finishReadback({ kind: 'targetReady', book: transaction.commit.book, session: this.targetSession,
        chapterIndex: transaction.commit.matchedChapter.order });
    } else {
      const canonical = await this.shelf.loadShelfBook(transaction.target.sourceId, transaction.target.bookId,
        (): boolean => this.admitted(generation));
      if (!this.admitted(generation)) return;
      if (canonical !== undefined) this.finishReadback({ kind: 'canonicalReady', book: canonical });
      else if (transaction.phase === 'finalized') {
        this.finishReadback();
        this.patch({ state: { kind: 'discoveryError', message: '换源已完成，目标书籍已移出书架' } });
        this.publish();
      } else throw new SourceSwitchReconciliationError('换源已确认，当前书架投影尚未恢复，请重试核对');
    }
  }

  private async deliverRestoredBook(identity: RemoteReadingIdentity, generation: number): Promise<void> {
    const restored = await this.shelf.loadShelfBook(identity.sourceId, identity.bookId, (): boolean => this.admitted(generation));
    if (!this.admitted(generation)) return;
    if (restored === undefined) throw new SourceSwitchReconciliationError('换源已撤销，当前书架投影尚未恢复，请重试核对');
    this.finishReadback(this.sameIdentity(this.identity(), restored) ? { kind: 'closed' } : { kind: 'rollbackReady', book: restored });
  }

  private finishReadback(effect?: SourceSwitchEffect): void {
    const write = this.snapshot.write;
    if (write !== undefined) {
      if (write.transactionId !== undefined) this.releaseCommand(write.transactionId);
      this.patch({ write: { ...write, readbackFailed: false, restoredBook: undefined } });
    }
    if (effect !== undefined) { this.hide(); this.deliver(effect); }
  }

  private confirmRollback(transactionId: string, generation: number, restored: RemoteReadingIdentity): void {
    this.clearPending(transactionId);
    const retired = !this.admitted(generation);
    this.patch({ write: { generation, action: 'rollback', confirmation: 'confirmed', transactionId,
      restoredBook: retired ? { sourceId: restored.sourceId, bookId: restored.bookId } : undefined, readbackFailed: retired } });
  }

  private rollbackAlreadyFinalized(transactionId: string, generation: number, keepSwitching: boolean = false): void {
    this.clearPending(transactionId);
    if (keepSwitching) {
      this.patch({ write: { generation, action: 'rollback', confirmation: 'undispatched', transactionId },
        state: this.snapshot.state });
    } else {
      const message = '阅读位置已经确认，换源不能再撤销，当前阅读已保留';
      this.patch({ write: { generation, action: 'rollback', confirmation: 'undispatched', transactionId },
        state: { kind: 'discoveryError', message }, failureMessage: message });
    }
    this.publish();
  }

  private async reconcileRollback(retry: boolean): Promise<void> {
    const write = this.snapshot.write, generation = this.generation;
    const finalized = write?.confirmation === 'undispatched' && write.restoredBook !== undefined;
    const current = (): boolean => this.admitted(generation) && this.snapshot.write?.generation === write?.generation &&
      this.snapshot.write?.action === 'rollback' && this.snapshot.write?.transactionId === write?.transactionId;
    const transactionId = write?.transactionId;
    if (write?.action !== 'rollback' || transactionId === undefined || !current()) return;
    if (finalized) {
      if (!retry) {
        this.patch({ state: { kind: 'discoveryError', message: '换源已完成，暂时无法读取书架，请重试' } });
        this.publish(); return;
      }
      const rollbackOwner = this.beginRollback(transactionId, this.snapshot.scopeId, generation);
      if (rollbackOwner === undefined) return;
      this.publish();
      try {
        const restored = await this.shelf.loadShelfBook(write.restoredBook.sourceId, write.restoredBook.bookId, current);
        if (!this.admitted(generation)) return;
        if (restored === undefined) {
          this.patch({ write: undefined,
            state: { kind: 'discoveryError', message: '换源已完成，目标书籍已移出书架' } });
          this.endRollback(rollbackOwner);
          this.publish(); return;
        }
        this.patch({ write: undefined });
        this.endRollback(rollbackOwner);
        this.publish();
        this.deliver({ kind: 'restoredForNextChoice', book: restored });
        await this.discover(true);
      } catch (error) {
        if (this.admitted(generation)) {
          this.endRollback(rollbackOwner);
          this.patch({ state: { kind: 'discoveryError', message: '换源已完成，暂时无法读取书架，请重试' } });
          this.publish();
        }
      } finally {
        if (this.endRollback(rollbackOwner)) this.publish();
      }
      return;
    }
    try {
      if (write.restoredBook !== undefined) {
        await this.deliverRestoredBook(write.restoredBook, generation);
        return;
      }
      const query = await this.gateway.queryTransaction(transactionId, undefined, current);
      if (!current()) return;
      const transaction = query.transaction;
      if (transaction?.phase === 'rolledBack') {
        this.publishRecovered(transaction, generation);
        await this.deliverRecovered(transaction, generation);
      } else if (transaction?.phase === 'finalized') {
        this.rollbackAlreadyFinalized(transactionId, generation);
      } else if (retry) {
        // Rollback is atomic and idempotent for the exact transaction ID,
        // including legacy journals without a caller-bound commit receipt.
        await this.rollbackTransaction(transactionId);
      } else {
        this.writeFailure(write.message ?? '撤销结果尚未确认，请重试核对原交易', write);
      }
    } catch (error) {
      if (current() || (this.admitted(generation) && this.snapshot.write?.transactionId === transactionId)) {
        this.writeFailure(this.publicFailure(error), this.snapshot.write ?? write);
      }
    }
  }

  private writeFailure(message: string, write: SourceSwitchWriteFact): void {
    this.patch({ write: { ...write, message, readbackFailed: true },
      state: { kind: 'failure', message, confirmation: write.confirmation, reconcile: true,
        transactionId: this.snapshot.pending?.transactionId === write.transactionId ||
          (write.action === 'rollback' && write.confirmation === 'unknown') ? write.transactionId : undefined } });
    this.publish();
  }

  private clearPending(transactionId: string): void {
    if (this.snapshot.pending?.transactionId === transactionId) this.patch({ pending: undefined });
  }

  private captureLibrary(): (() => boolean) | undefined {
    if (!ReaderRuntimeOwner.isCurrent(this.runtime) || this.runtime.isLibraryReplacementInProgress()) return undefined;
    this.current();
    this.libraryActivation ??= this.runtime.currentLibraryActivationChecker();
    return this.libraryActivation() ? this.libraryActivation : undefined;
  }

  private currentLibrary(activation: (() => boolean) | undefined): boolean {
    return activation === this.libraryActivation && activation?.() === true && ReaderRuntimeOwner.isCurrent(this.runtime);
  }

  private publishInterruptedDiscovery(generation: number, scopeId: number): void {
    if (generation === this.generation && this.runtime.isLibraryReplacementInProgress()) this.settleRetired(generation, scopeId);
  }

  private settleRetired(generation: number, scopeId: number): void {
    if (scopeId !== this.snapshot.scopeId || this.admitted(generation)) return;
    if (generation === this.generation && this.runtime.isLibraryReplacementInProgress() && this.currentPage()) {
      this.patch({ state: { kind: 'discoveryError', message: '书库恢复期间已暂停换源，请重试' } });
      this.publish(true);
      return;
    }
    const write = this.snapshot.write;
    this.patch({ visible: false, state: write?.confirmation === 'unknown'
      ? { kind: 'failure', message: `换源结果尚未确认：${write.message ?? '请核对待处理记录'}`,
        transactionId: write.transactionId } : { kind: 'discovering' } });
  }
  private busyOrUnknown(): boolean {
    return this.snapshot.state.kind === 'switching' || this.snapshot.rollbackInFlight ||
      this.snapshot.write?.confirmation === 'unknown';
  }
  private admitted(generation: number): boolean { return generation === this.generation && this.currentLease(); }
  private identity(): RemoteReadingIdentity {
    if (this.context === undefined) throw new Error('source switch has no admitted book');
    return { sourceId: this.context.query.sourceId, bookId: this.context.query.bookId };
  }
  private commandFor(identity: RemoteReadingIdentity): SourceSwitchCommand | undefined {
    return this.commitCommands.find((command: SourceSwitchCommand): boolean => this.ownsCommand(identity, command));
  }
  private releaseCommand(operationId: string): void {
    const index = this.commitCommands.findIndex((command: SourceSwitchCommand): boolean => command.operationId === operationId);
    if (index >= 0) this.commitCommands.splice(index, 1);
  }
  private ownsCommand(identity: RemoteReadingIdentity, command: SourceSwitchCommand | undefined): boolean {
    return command !== undefined && (this.sameIdentity(identity, command.from) || this.sameIdentity(identity, command.target));
  }
  private currentPage(): boolean {
    return ReaderRuntimeOwner.isCurrent(this.runtime) && this.context !== undefined && this.lease?.isCurrent(this.identity()) === true;
  }
  private currentLease(): boolean { return this.currentLibrary(this.libraryActivation) && this.currentPage(); }
  private currentScope(scopeId: number): boolean { return scopeId === this.snapshot.scopeId && this.currentLease(); }
  private sameIdentity(left: RemoteReadingIdentity, right: RemoteReadingIdentity): boolean {
    return left.sourceId === right.sourceId && left.bookId === right.bookId;
  }
  private seed(candidate: SourceSwitchCandidate): RemoteReadingBookSeed {
    return { sourceId: candidate.sourceId, bookId: candidate.bookUrl, detailUrl: candidate.bookUrl,
      title: candidate.bookName, author: candidate.author ?? '', sourceVersion: candidate.sourceVersion,
      authorIdentity: candidate.authorIdentity, coverUrl: candidate.coverUrl, searchVariables: candidate.searchVariables };
  }
  /** Reads the pending preview chapter match without clearing it. */
  peekPendingPreviewTarget(sourceId: string, bookId: string): PreviewChapterMatch | undefined {
    const target = this.activePreviewTarget;
    if (target === undefined || target.sourceId !== sourceId || target.bookId !== bookId) return undefined;
    return target.match;
  }

  /** Read-once chapter match consumed after unique match or user directory selection/cancel. */
  consumePendingPreviewTarget(sourceId: string, bookId: string): PreviewChapterMatch | undefined {
    const target = this.activePreviewTarget;
    if (target === undefined || target.sourceId !== sourceId || target.bookId !== bookId) return undefined;
    this.activePreviewTarget = undefined;
    return target.match;
  }

  private clearDiscoveryPublishTimer(): void {
    if (this.discoveryPublishTimer !== undefined) {
      clearTimeout(this.discoveryPublishTimer);
      this.discoveryPublishTimer = undefined;
    }
  }

  private stopDiscovery(): void {
    this.clearDiscoveryPublishTimer();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
  private publish(duringRestore: boolean = false): void {
    if (!(duringRestore ? this.currentPage() : this.currentLease())) return;
    this.snapshot = { ...this.snapshot, pendingCommand: this.hasPendingCommand() };
    // An observer failure must not turn a confirmed Core write into failure.
    try { this.lease?.changed(this.snapshot); } catch (error) { hilog.warn(0x5244, 'Reader', 'Source switch snapshot observer failed: %{private}s', errorMessageOf(error)); }
  }
  private deliver(effect: SourceSwitchEffect): void {
    if (!this.currentLease()) return;
    try { this.lease?.effect(effect); } catch (error) { hilog.warn(0x5244, 'Reader', 'Source switch effect delivery failed: %{private}s', errorMessageOf(error)); }
  }
  private hide(): void {
    this.stopDiscovery(); this.patch({ visible: false, state: { kind: 'discovering' }, failureMessage: '' });
    this.publish();
  }
  private publicFailure(error: unknown): string {
    if (error instanceof SourceSwitchReconciliationError) return error.message;
    const message = errorMessageOf(error);
    switch (message) {
      case '还有换源待处理，请先返回对应书籍确认或撤销':
      case '原换源流水已变更，请重新选择书源':
      case '候选书源已变更或不可用，请重新查找':
      case '书籍身份已变更，请重新查找书源':
      case '书源配置已变更，请重试':
      case '书源返回的书名或作者与当前书籍不一致，已阻止换源':
      case '换源返回了其他书籍的阅读会话':
      case '漫画换源返回了其他书籍的阅读会话':
      case '换源暂时未完成，请重试或选择其他书源。':
        return message;
    }
    const kind = remoteReadingFailureKindOf(error);
    const publicationFailure = remoteReadingPublicationFailureOf(error);
    const recoveryHint = remoteReadingRecoveryHintOf(error);
    if (publicationFailure === 'SOURCE_SWITCH_POSITION_PROTECTION') {
      return '为保留原书源的阅读进度，暂时无法加载当前书源的正文。你可以换回原书源，或另选书源。';
    }
    if (publicationFailure === 'SQLITE_WRITE_FAILURE' || publicationFailure === 'OTHER_STORAGE_FAILURE') {
      return '本地内容写入失败，请检查存储空间或稍后重试。';
    }
    if (recoveryHint === 'reimport_original_with_position_migration') {
      return '当前正文处理结果与原阅读位置暂时无法核对，原位置已保留。请重新导入本地原书以迁移位置，或检查简繁转换和正文替换后重试。';
    }
    if (recoveryHint === 'check_processing_settings') {
      return '当前正文处理结果与原阅读位置暂时无法核对，原位置已保留。可在阅读设置中检查简繁转换和正文替换后重试，或切换书源。';
    }
    if (recoveryHint === 'SOURCE_SWITCH_PENDING') return '正在处理换源，请在换源完成后重试。';
    if (recoveryHint === 'SOURCE_SWITCH_CONFLICT') return '换源状态发生冲突，请返回换源页面确认后重试。';
    if (recoveryHint === 'CATALOG_PUBLICATION_CHANGED') return '目录已更新，请重新打开书籍后重试。';
    if (recoveryHint === 'READING_PREPARATION_FENCE_REJECTED') return '阅读准备状态已更新，请重新打开本章后重试。';
    if (recoveryHint === 'LIBRARY_WRITE_SCOPE_STALE') return '书库写入范围已变化，请重新打开书籍后重试。';
    switch (kind) {
      case 'NETWORK_ENVIRONMENT': return '当前网络不可用，请检查网络连接后重试。';
      case 'SOURCE_UNAVAILABLE': return '目标书源已停用或删除，请选择其他书源。';
      case 'POSITION_CONTEXT_STALE': return '阅读位置校验已变更，已保留原进度，请重试。';
      case 'STORAGE_FAILED': return '本地数据读写异常，请重试或重启应用后再试。';
      case 'SOURCE_AUTH_REQUIRED': return '书源需要登录或验证，请完成验证后重试。';
      case 'SOURCE_PAYWALL': return '此章节需要书源授权，请检查购买或登录状态。';
      case 'SOURCE_HTTP_FAILED': return '当前网络无法获取书籍，请检查网络连接后重试。';
      case 'SOURCE_PARSE_FAILED': return '书源暂时无法解析本书，请重试或选择其他书源。';
      case 'SOURCE_TOC_EMPTY': return '目标书源暂未获取到目录，请重试或选择其他书源。';
      case 'SOURCE_CONTENT_EMPTY': return '目标书源暂未获取到正文，请重试或选择其他书源。';
      case 'SOURCE_SWITCH_PENDING': return '还有换源待处理，请先返回对应书籍确认或撤销';
      case 'SOURCE_SWITCH_CONFLICT': return '换源状态发生冲突，请返回换源页面确认后重试。';
      case 'CATALOG_PUBLICATION_CHANGED': return '目录已更新，请重新打开书籍后重试。';
      case 'SOURCE_VERSION_CHANGED': return '书源或目录已更新，请重新选择书源。';
      case 'NON_TEXT_CHAPTER': return '当前版本暂未接入此类阅读器，无法换源。';
      case 'PREPARATION_STALE': return '阅读准备状态已更新，请重试或选择其他书源。';
      case 'CACHE_MISSING': return '目标书源内容尚未缓存，请联网后重试或选择其他书源。';
      case 'BUSY': return '换源服务正忙，请稍后重试。';
      case 'TIMEOUT': return '换源请求超时，请检查网络后重试。';
      case 'RESOURCE_EXHAUSTED': return '当前资源占用过高，请稍后重试。';
      case 'LIBRARY_WRITE_SCOPE_STALE': return '书库写入范围已变化，请重新打开书籍后重试。';
    }
    return '换源暂时未完成，请重试或选择其他书源。';
  }

  private acquisitionFailed(candidate: SourceSwitchCandidate, message: string): void {
    this.failedCandidate = candidate; this.failedIdentity = this.identity();
    this.stopDiscovery(); this.patch({ visible: false, state: { kind: 'discovering' }, failureMessage: message });
    this.publish(); this.deliver({ kind: 'acquisitionFailed', identity: this.identity(), candidate, message });
  }

  private resetWarmRecoveryState(): void {
    this.libraryActivation = undefined;
    this.detachedRollback = undefined;
    this.commitCommands.length = 0;
    this.targetSession = undefined;
    this.context = undefined;
    this.mangaIntents = undefined;
    this.failedCandidate = undefined;
    this.failedIdentity = undefined;
    this.activePreviewTarget = undefined;
    this.activeRollback = undefined;
    this.retire();
    this.snapshot = { scopeId: ++this.scopeGeneration, visible: false, state: { kind: 'discovering' },
      failureMessage: '', rollbackInFlight: false, pendingCommand: false };
  }

}
