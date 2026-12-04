import {
  readerControlSelectionOwnsReading, type ReaderControlSelectionOwner, type ReaderControlSelectionTicket,
} from '../application/ReaderControlSelectionTransaction.ts';
import { wholeBookAnchorForPercent } from '../application/LocalReadingWholeBookProgress.ts';
import type { LocalReadingContentMetrics, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReadingContentSearchResult } from '../application/ReadingSessionFlowGateway';
import {
  createRequestedRemoteReadingPositionContext, type RemoteReadingPositionContext, type RemoteReadingPositionScope,
} from '../../../common/reading/RemoteReadingPositionMigration.ts';
import { readerDirectoryProgressTarget } from './ReaderDirectoryProjection.ts';

export interface ReaderControlBookmarkSelection {
  sourceId: string;
  bookId: string;
  local: boolean;
  chapterIndex: number;
  chapterOffset: number;
  positionScope?: RemoteReadingPositionScope;
  directoryTargetProof?: ReaderDirectoryTargetProof;
}

/** A nonzero remote bookmark/search offset needs its own original position proof. */
export function readerControlBookmarkPosition(input: ReaderControlBookmarkSelection): RemoteReadingPositionContext | undefined {
  if (!input.local && input.chapterOffset > 0 && input.positionScope === undefined)
    throw new Error('READING_POSITION_SCOPE_UNAVAILABLE');
  const context = createRequestedRemoteReadingPositionContext(input.sourceId, input.bookId,
    input.chapterIndex, input.chapterOffset, input.positionScope);
  const proof = input.directoryTargetProof;
  if (proof === undefined) return context;
  if (proof.sourceId !== input.sourceId || proof.bookId !== input.bookId) throw new Error('DIRECTORY_SCOPE_CHANGED');
  if (context === undefined) return { anchors: [], directoryTargetProof: proof };
  context.directoryTargetProof = proof;
  return context;
}

export interface ReaderControlDeferredCatalogSelection {
  isCurrent(): boolean;
  dispatch(): void;
}

export type ReaderControlCatalogTarget =
  { kind: 'head'; chapterIndex: number } |
  { kind: 'exact'; chapterIndex: number; chapterOffset: number } |
  { kind: 'approximate'; position: number; chapterProgress: number };

export interface ReaderControlCatalogSelectionSpec {
  readonly chapterIndex: number;
  readonly chapterOffset: number;
  readonly requireChapterStart: boolean;
  readonly requestedProgress: number | undefined;
  readonly closeControlOnCommit: boolean;
}

/** Projects a chapter-step or progress-seek target while keeping the control panel open. */
export function resolveReaderControlCatalogSelection(
  target: ReaderControlCatalogTarget,
  readingToc: LocalReadingTocEntry[],
): ReaderControlCatalogSelectionSpec | undefined {
  if (target.kind === 'head') {
    return {
      chapterIndex: target.chapterIndex,
      chapterOffset: 0,
      requireChapterStart: true,
      requestedProgress: undefined,
      closeControlOnCommit: false,
    };
  }
  if (target.kind === 'exact') {
    return {
      chapterIndex: target.chapterIndex,
      chapterOffset: target.chapterOffset,
      requireChapterStart: false,
      requestedProgress: undefined,
      closeControlOnCommit: false,
    };
  }
  const entry = readingToc[target.position];
  if (entry === undefined) return undefined;
  return {
    chapterIndex: entry.index,
    chapterOffset: 0,
    requireChapterStart: false,
    requestedProgress: target.chapterProgress,
    closeControlOnCommit: false,
  };
}

/** Steps from an in-flight control selection's target chapter so consecutive taps advance cleanly. */
export function readerControlStepAnchorChapterIndex(
  currentChapterIndex: number,
  ticket: ReaderControlSelectionTicket | undefined,
  owner: ReaderControlSelectionOwner,
): number {
  return ticket !== undefined && readerControlSelectionOwnsReading(ticket, owner)
    ? ticket.targetChapterIndex
    : currentChapterIndex;
}

export type ReaderControlSliderMode = 'begin' | 'moving' | 'end' | 'click' | 'other';

export interface ReaderControlProgressSliderState {
  readonly previewPercent: number;
  readonly clickCommittedPercent: number;
}

export interface ReaderControlProgressSliderStep {
  readonly state: ReaderControlProgressSliderState;
  readonly commitPercent: number | undefined;
  readonly inputActivity: boolean;
}

export function createReaderControlProgressSliderState(): ReaderControlProgressSliderState {
  return { previewPercent: -1, clickCommittedPercent: -1 };
}

/** Reduces slider preview/commit state across drag, tap-click, and trailing end callbacks. */
export function reduceReaderControlProgressSlider(
  state: ReaderControlProgressSliderState,
  value: number,
  mode: ReaderControlSliderMode,
  min: number,
  max: number,
): ReaderControlProgressSliderStep {
  if (!Number.isFinite(value) || mode === 'other') {
    return { state, commitPercent: undefined, inputActivity: false };
  }
  const clamped = Math.max(min, Math.min(max, value));
  if (mode === 'begin' || mode === 'moving') {
    return {
      state: { previewPercent: clamped, clickCommittedPercent: -1 },
      commitPercent: undefined,
      inputActivity: mode === 'begin' || state.previewPercent < 0,
    };
  }
  if (mode === 'click') {
    return {
      state: { previewPercent: -1, clickCommittedPercent: clamped },
      commitPercent: clamped,
      inputActivity: true,
    };
  }
  if (state.previewPercent < 0 && state.clickCommittedPercent === clamped) {
    return {
      state: { previewPercent: -1, clickCommittedPercent: -1 },
      commitPercent: undefined,
      inputActivity: false,
    };
  }
  return {
    state: { previewPercent: -1, clickCommittedPercent: -1 },
    commitPercent: clamped,
    inputActivity: true,
  };
}

export const READER_CONTROL_PROGRESS_HAPTIC_MIN_INTERVAL_MS = 40;

export type ReaderControlProgressBoundaryEdge = 'none' | 'min' | 'max';

export type ReaderControlProgressHapticEffect = 'none' | 'tap' | 'tick' | 'boundary';

export interface ReaderControlProgressHapticState {
  readonly lastBucket: number;
  readonly lastBoundary: ReaderControlProgressBoundaryEdge;
  readonly lastHapticMs: number;
}

export interface ReaderControlProgressHapticStep {
  readonly state: ReaderControlProgressHapticState;
  readonly effect: ReaderControlProgressHapticEffect;
}

export function createReaderControlProgressHapticState(): ReaderControlProgressHapticState {
  return { lastBucket: -1, lastBoundary: 'none', lastHapticMs: -1 };
}

/** Emits semantic touch haptics on drag start, cooldown-gated integer-percent ticks, boundary entry, and track taps. */
export function reduceReaderControlProgressHaptic(
  state: ReaderControlProgressHapticState,
  value: number,
  mode: ReaderControlSliderMode,
  min: number,
  max: number,
  nowMs: number,
): ReaderControlProgressHapticStep {
  if (!Number.isFinite(value) || mode === 'other') {
    return { state, effect: 'none' };
  }
  const clamped = Math.max(min, Math.min(max, value));
  const bucket = Math.round(clamped);
  const boundary: ReaderControlProgressBoundaryEdge = clamped <= min ? 'min' : clamped >= max ? 'max' : 'none';
  if (mode === 'begin' || mode === 'click') {
    return {
      state: { lastBucket: bucket, lastBoundary: boundary, lastHapticMs: nowMs },
      effect: 'tap',
    };
  }
  if (mode === 'moving') {
    const enteredBoundary = boundary !== 'none' && boundary !== state.lastBoundary;
    const bucketChanged = bucket !== state.lastBucket;
    const intervalReady = state.lastHapticMs < 0 || !Number.isFinite(nowMs) ||
      (nowMs - state.lastHapticMs) >= READER_CONTROL_PROGRESS_HAPTIC_MIN_INTERVAL_MS;
    const effect: ReaderControlProgressHapticEffect = enteredBoundary
      ? 'boundary'
      : (bucketChanged && intervalReady) ? 'tick' : 'none';
    const fired = effect !== 'none';
    return {
      state: {
        lastBucket: fired ? bucket : state.lastBucket,
        lastBoundary: boundary,
        lastHapticMs: fired ? nowMs : state.lastHapticMs,
      },
      effect,
    };
  }
  return { state: createReaderControlProgressHapticState(), effect: 'none' };
}

export interface ReaderControlPendingProgressState {
  readonly committedPercent: number;
  readonly observedPending: boolean;
}

export function createReaderControlPendingProgressState(): ReaderControlPendingProgressState {
  return { committedPercent: -1, observedPending: false };
}

export function commitReaderControlPendingProgress(percent: number): ReaderControlPendingProgressState {
  return { committedPercent: percent, observedPending: false };
}

/** Retains the optimistic seek percentage until an observed chapter-selection transition settles. */
export function reconcileReaderControlPendingProgress(
  state: ReaderControlPendingProgressState,
  chapterSelectionPending: boolean,
): ReaderControlPendingProgressState {
  if (state.committedPercent < 0) return state;
  if (chapterSelectionPending) {
    return state.observedPending ? state : { committedPercent: state.committedPercent, observedPending: true };
  }
  if (state.observedPending) {
    return createReaderControlPendingProgressState();
  }
  return state;
}

/** Resolves the displayed progress percent in priority order: active drag preview, pending commit, document progress. */
export function effectiveReaderControlProgressPercent(
  previewPercent: number,
  committedPercent: number,
  documentPercent: number,
  min: number,
  max: number,
): number {
  if (previewPercent >= 0) return previewPercent;
  if (committedPercent >= 0) return committedPercent;
  if (!Number.isFinite(documentPercent)) return min;
  return Math.max(min, Math.min(max, documentPercent));
}

export interface ReaderControlProgressChapterPreview {
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly readableChapterPosition: number;
}

export interface ReaderControlProgressChapterLookup {
  readonly entry: LocalReadingTocEntry;
  readonly readablePosition: number;
}

/** Resolves the preview chapter title and 0-based readable position for a progress slider percent. */
export function resolveReaderControlProgressChapterPreview(
  percent: number,
  catalogComplete: boolean,
  readableToc: LocalReadingTocEntry[],
  metrics?: LocalReadingContentMetrics,
  findByChapterIndex?: (chapterIndex: number) => ReaderControlProgressChapterLookup | undefined,
): ReaderControlProgressChapterPreview | undefined {
  if (!catalogComplete || !Number.isFinite(percent) || readableToc.length === 0) return undefined;
  const titleOf = (entry: LocalReadingTocEntry): string => entry.title.length > 0 ? entry.title : (entry.displayTitle ?? '');
  if (metrics !== undefined) {
    const anchor = wholeBookAnchorForPercent(metrics, percent);
    if (anchor === undefined) return undefined;
    if (findByChapterIndex !== undefined) {
      const hit = findByChapterIndex(anchor.chapterIndex);
      if (hit !== undefined) {
        return {
          chapterIndex: hit.entry.index,
          chapterTitle: titleOf(hit.entry),
          readableChapterPosition: hit.readablePosition,
        };
      }
    }
    for (let position = 0; position < readableToc.length; position += 1) {
      const entry = readableToc[position];
      if (entry.index === anchor.chapterIndex) {
        return {
          chapterIndex: entry.index,
          chapterTitle: titleOf(entry),
          readableChapterPosition: position,
        };
      }
    }
    return undefined;
  }
  const target = readerDirectoryProgressTarget(readableToc.length, percent);
  if (target === undefined) return undefined;
  const entry = readableToc[target.position];
  if (entry === undefined) return undefined;
  return {
    chapterIndex: entry.index,
    chapterTitle: titleOf(entry),
    readableChapterPosition: target.position,
  };
}

type ReaderControlCatalogAction = 'chapter step' | 'seek' | 'selection';

export interface ReaderControlCatalogRoutingHost {
  canDispatch(): boolean;
  isCatalogPending(): boolean;
  captureControlOwner(): () => boolean;
  hydrate(): Promise<void>;
  findAdjacent(delta: number): number | undefined;
  metrics(): LocalReadingContentMetrics | undefined;
  catalogLength(): number;
  dispatch(target: ReaderControlCatalogTarget): void;
  warn(action: ReaderControlCatalogAction, error: Error): void;
}

/** Shared latest-intent ordering for the three ways to wait for the entry catalog. */
export class ReaderControlCatalogRouting {
  private revision: number = 0;
  private readonly host: ReaderControlCatalogRoutingHost;

  constructor(host: ReaderControlCatalogRoutingHost) { this.host = host; }

  invalidate(): void { this.revision += 1; }

  step(delta: number): void {
    if (!this.host.canDispatch() || (delta !== -1 && delta !== 1)) return;
    const revision = ++this.revision;
    const target = this.host.findAdjacent(delta);
    if (target !== undefined) this.host.dispatch({ kind: 'head', chapterIndex: target });
    else if (this.host.isCatalogPending())
      this.waitControl(revision, 'chapter step', (): void => this.step(delta));
  }

  seek(percent: number): void {
    if (!this.host.canDispatch() || !Number.isFinite(percent)) return;
    const revision = ++this.revision;
    if (this.host.isCatalogPending()) {
      this.waitControl(revision, 'seek', (): void => this.seek(percent));
      return;
    }
    const metrics = this.host.metrics();
    if (metrics !== undefined) {
      const anchor = wholeBookAnchorForPercent(metrics, percent);
      if (anchor !== undefined) this.host.dispatch({ kind: 'exact', chapterIndex: anchor.chapterIndex,
        chapterOffset: anchor.chapterOffset });
      return;
    }
    const target = readerDirectoryProgressTarget(this.host.catalogLength(), percent);
    if (target !== undefined) this.host.dispatch({ kind: 'approximate', position: target.position,
      chapterProgress: target.chapterProgress });
  }

  deferSelection(capture: () => ReaderControlDeferredCatalogSelection): void {
    const revision = ++this.revision;
    this.waitForCatalog(revision, 'selection', capture());
  }

  private waitControl(revision: number, action: ReaderControlCatalogAction, dispatch: () => void): void {
    const owner = this.host.captureControlOwner();
    this.waitForCatalog(revision, action, {
      isCurrent: (): boolean => !this.host.isCatalogPending() && owner(), dispatch,
    });
  }

  private waitForCatalog(revision: number, action: ReaderControlCatalogAction,
    intent: ReaderControlDeferredCatalogSelection): void {
    void this.host.hydrate().then((): void => {
      if (revision === this.revision && intent.isCurrent()) intent.dispatch();
    }).catch((error: Error): void => this.host.warn(action, error));
  }
}

export interface ReaderQuickSearchSelectionFacts {
  scope: number;
  ordinal: number;
  form: 'quick';
  epoch: number;
  matchingChapter?: boolean;
  containsTarget?: boolean;
}

export interface ReaderDirectorySelectionFacts {
  fromChapterIndex: number;
  chapterIndex: number;
  selectionToken: number;
  openRevision: number;
  epoch: number;
  matchingChapter?: boolean;
  chapterStart?: boolean;
}

export interface ReaderControlQuickSearchSelection {
  readingId: string;
  target: ReadingContentSearchResult;
  scope: number;
  ordinal: number;
  epoch: number;
}

export interface ReaderControlDirectorySelection {
  readingId: string;
  chapterIndex: number;
  fromChapterIndex: number;
  readEpoch(): number;
}

interface ReaderQuickSearchObservation {
  ticket: ReaderControlSelectionTicket;
  readingId: string;
  scope: number;
  ordinal: number;
  epoch: number;
  targetOffset: number;
}

interface ReaderDirectoryObservation {
  ticket: ReaderControlSelectionTicket;
  readingId: string;
  facts: ReaderDirectorySelectionFacts;
}

export interface ReaderControlObservedCommit {
  phaseReady: boolean;
  materializedSelectionToken: number;
  visibleSelectionToken: number;
  visibleChapterIndex: number | undefined;
  storedChapterIndex: number;
  storedChapterOffset: number;
  pageStartScalar: number;
  pageEndScalar: number;
}

export interface ReaderControlSelectionObservationHost {
  selectionToken(): number;
  ticket(): ReaderControlSelectionTicket | undefined;
  owner(): ReaderControlSelectionOwner;
  readingIdentity(): string;
  publishQuick(stage: 'selection-admitted' | 'selection-committed', facts: ReaderQuickSearchSelectionFacts): void;
  publishDirectory(stage: 'selection-admitted' | 'selection-committed', facts: ReaderDirectorySelectionFacts): void;
}

/** A real dispatch ticket can report admission and at most one committed observation. */
export class ReaderControlSelectionObservations {
  private quick: ReaderQuickSearchObservation | undefined = undefined;
  private directory: ReaderDirectoryObservation | undefined = undefined;
  private readonly host: ReaderControlSelectionObservationHost;

  constructor(host: ReaderControlSelectionObservationHost) { this.host = host; }

  reset(): void { this.quick = undefined; this.directory = undefined; }

  observeQuick(input: ReaderControlQuickSearchSelection, dispatch: () => void): void {
    const previousToken = this.host.selectionToken();
    dispatch();
    const ticket = this.host.ticket();
    if (input.readingId.length === 0 || this.host.readingIdentity() !== input.readingId ||
      ticket === undefined || ticket.selectionToken === previousToken || ticket.targetChapterIndex !== input.target.chapterIndex ||
      !readerControlSelectionOwnsReading(ticket, this.host.owner())) return;
    this.quick = { ticket, readingId: input.readingId, scope: input.scope, ordinal: input.ordinal,
      epoch: input.epoch, targetOffset: input.target.chapterOffset };
    this.host.publishQuick('selection-admitted', { scope: input.scope, ordinal: input.ordinal, form: 'quick', epoch: input.epoch });
  }

  observeDirectory(input: ReaderControlDirectorySelection, dispatch: () => void): void {
    const previousToken = this.host.selectionToken();
    dispatch();
    const ticket = this.host.ticket();
    if (input.readingId.length === 0 || this.host.readingIdentity() !== input.readingId ||
      input.fromChapterIndex < 0 || input.fromChapterIndex === input.chapterIndex || ticket === undefined ||
      ticket.selectionToken <= previousToken || ticket.targetChapterIndex !== input.chapterIndex ||
      !readerControlSelectionOwnsReading(ticket, this.host.owner())) return;
    const facts: ReaderDirectorySelectionFacts = { fromChapterIndex: input.fromChapterIndex,
      chapterIndex: input.chapterIndex, selectionToken: ticket.selectionToken, openRevision: ticket.controlOpenRevision,
      epoch: input.readEpoch() };
    this.directory = { ticket, readingId: input.readingId, facts };
    this.host.publishDirectory('selection-admitted', facts);
  }

  complete(ticket: ReaderControlSelectionTicket, owner: ReaderControlSelectionOwner,
    readCommit: () => ReaderControlObservedCommit): void {
    const quick = this.quick;
    if (quick?.ticket === ticket) {
      this.quick = undefined;
      if (readerControlSelectionOwnsReading(ticket, owner) && this.host.readingIdentity() === quick.readingId) {
        const commit = readCommit();
        const matchingChapter = this.matchesChapter(ticket, commit);
        this.host.publishQuick('selection-committed', { scope: quick.scope, ordinal: quick.ordinal, form: 'quick',
          epoch: quick.epoch, matchingChapter, containsTarget: matchingChapter &&
            commit.storedChapterOffset === commit.pageStartScalar && commit.pageStartScalar <= quick.targetOffset &&
            quick.targetOffset < commit.pageEndScalar });
      }
    }
    const directory = this.directory;
    if (directory?.ticket === ticket) {
      this.directory = undefined;
      if (readerControlSelectionOwnsReading(ticket, owner) && this.host.readingIdentity() === directory.readingId) {
        const commit = readCommit();
        const matchingChapter = this.matchesChapter(ticket, commit);
        const facts = directory.facts;
        this.host.publishDirectory('selection-committed', { fromChapterIndex: facts.fromChapterIndex,
          chapterIndex: facts.chapterIndex, selectionToken: facts.selectionToken, openRevision: facts.openRevision,
          epoch: facts.epoch, matchingChapter,
          chapterStart: matchingChapter && commit.pageStartScalar === 0 && commit.storedChapterOffset === 0 });
      }
    }
  }

  private matchesChapter(ticket: ReaderControlSelectionTicket, commit: ReaderControlObservedCommit): boolean {
    return commit.phaseReady && commit.materializedSelectionToken === ticket.selectionToken &&
      commit.visibleSelectionToken === ticket.selectionToken && commit.visibleChapterIndex === ticket.targetChapterIndex &&
      commit.storedChapterIndex === ticket.targetChapterIndex;
  }
}
