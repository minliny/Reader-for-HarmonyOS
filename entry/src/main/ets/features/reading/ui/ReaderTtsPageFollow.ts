import type { ReadingIndexedPage } from '../application/ReadingPaginationIndex';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { ReaderTtsState, ReaderTtsContentVersion } from '../application/ReaderTtsState';
import type {
  ReaderPageTurnOrigin,
  ReaderTtsFollowLease,
  ReaderTtsFollowScope,
} from '../presentation/ReaderReadingFollowTypes';

export type { ReaderPageTurnOrigin, ReaderTtsFollowLease, ReaderTtsFollowScope };

export interface ReaderTtsFollowTarget extends ReaderTtsFollowLease {
  chapterKey: string;
  chapterIndex: number;
  contentVersion: ReaderTtsContentVersion;
  scalar: number;
  utteranceGeneration: number;
  allowBackward: boolean;
}

export function readerTtsFollowActive(state: ReaderTtsState): boolean {
  return state.status === 'playing' || state.status === 'preparing' || state.status === 'resuming';
}

/** Exactly one latest semantic target. This never queues physical next-page steps. */
export class ReaderTtsPageFollow {
  private generation: number = 0;
  private latest: ReaderTtsFollowTarget | undefined = undefined;
  private observed: ReaderTtsFollowTarget | undefined = undefined;
  private suppressed: ReaderTtsFollowTarget | undefined = undefined;
  private detachedTarget: ReaderTtsFollowTarget | undefined = undefined;
  private failedAttempts: number = 0;
  private resumeScheduled: boolean = false;
  positioning: ReaderTtsFollowLease | undefined = undefined;

  scheduleResume(post: (callback: () => void) => void, capture: () => (() => void)): void {
    if (this.resumeScheduled) return;
    this.resumeScheduled = true;
    const resume = capture();
    post((): void => {
      this.resumeScheduled = false;
      resume();
    });
  }

  lease(scope: ReaderTtsFollowScope, state: ReaderTtsState): ReaderTtsFollowLease {
    return {
      sourceId: scope.sourceId, bookId: scope.bookId, lifecycleToken: scope.lifecycleToken,
      generation: this.generation, sessionGeneration: state.sessionGeneration,
      positionGeneration: state.positionGeneration ?? 0,
    };
  }

  owns(lease: ReaderTtsFollowLease, scope: ReaderTtsFollowScope, state: ReaderTtsState): boolean {
    return lease.generation === this.generation && sameScope(lease, scope) &&
      lease.sessionGeneration === state.sessionGeneration &&
      lease.positionGeneration === (state.positionGeneration ?? 0);
  }

  pending(): ReaderTtsFollowTarget | undefined { return this.latest; }
  canAttempt(): boolean { return this.failedAttempts < 3; }

  failed(owner: ReaderTtsFollowLease): void {
    if (this.latest?.generation === owner.generation &&
      this.latest.sessionGeneration === owner.sessionGeneration &&
      this.latest.positionGeneration === owner.positionGeneration) this.failedAttempts += 1;
  }

  offer(scope: ReaderTtsFollowScope, state: ReaderTtsState): void {
    const positionGeneration = state.positionGeneration ?? 0;
    const prior = this.observed;
    const priorInScope = prior !== undefined && sameScope(prior, scope) ? prior : undefined;
    const sameSession = priorInScope?.sessionGeneration === state.sessionGeneration;
    if (priorInScope !== undefined && state.sessionGeneration < priorInScope.sessionGeneration) return;
    if (prior !== undefined && sameSession && (positionGeneration < prior.positionGeneration ||
      state.utteranceGeneration < prior.utteranceGeneration)) return;
    if (this.latest !== undefined && !this.owns(this.latest, scope, state)) this.latest = undefined;
    if (!readerTtsFollowActive(state)) {
      this.latest = undefined;
      this.detachedTarget = undefined;
      return;
    }
    if (state.charStart === undefined || state.chapterIndex === undefined ||
      !Number.isSafeInteger(state.charStart) || state.charStart < 0) return;
    const newPosition = !sameSession || (prior !== undefined && positionGeneration > prior.positionGeneration);
    if (newPosition) {
      this.detachedTarget = undefined;
    }
    const chapterKey = state.chapterKey ?? `${state.chapterIndex}`;
    if (!newPosition && prior !== undefined && prior.chapterKey === chapterKey && state.charStart < prior.scalar) return;
    const detached = this.detachedTarget;
    if (detached !== undefined && sameScope(detached, scope) &&
      detached.sessionGeneration === state.sessionGeneration &&
      detached.positionGeneration === positionGeneration) {
      this.observed = this.target(scope, state, chapterKey, state.chapterIndex, state.charStart, false);
      this.latest = undefined;
      return;
    }
    const suppressed = this.suppressed;
    if (suppressed !== undefined && sameScope(suppressed, scope) &&
      suppressed.sessionGeneration === state.sessionGeneration &&
      suppressed.positionGeneration === positionGeneration &&
      state.utteranceGeneration <= suppressed.utteranceGeneration) return;
    const target = this.target(scope, state, chapterKey, state.chapterIndex, state.charStart,
      newPosition || (prior?.allowBackward === true && prior.generation === this.generation));
    if (prior === undefined || newPosition || prior.scalar !== target.scalar ||
      prior.chapterKey !== target.chapterKey || prior.utteranceGeneration !== target.utteranceGeneration) this.failedAttempts = 0;
    this.observed = target;
    this.latest = target;
  }

  /** Called only when the admitted visible page really contains this target. */
  aligned(target: ReaderTtsFollowTarget): void {
    if (this.latest !== target) return;
    this.latest = undefined;
    this.observed = { ...target, allowBackward: false };
    this.failedAttempts = 0;
  }

  /** Manual navigation detaches follow until explicit reattach or a new playback position;
   * non-manual invalidation rejects repeats of the current utterance only. */
  invalidate(scope: ReaderTtsFollowScope, state: ReaderTtsState, detachManual: boolean = false): void {
    this.generation += 1;
    this.latest = undefined;
    this.failedAttempts = 0;
    const chapterKey = state.chapterKey ?? '';
    const chapterIndex = state.chapterIndex ?? -1;
    const scalar = state.charStart ?? -1;
    const current = this.target(scope, state, chapterKey, chapterIndex, scalar, false);
    this.suppressed = current;
    if (detachManual && readerTtsFollowActive(state)) {
      this.detachedTarget = current;
    } else {
      this.detachedTarget = undefined;
    }
    if (this.observed !== undefined) this.observed = { ...this.observed, allowBackward: false };
  }

  isDetached(scope: ReaderTtsFollowScope, state: ReaderTtsState): boolean {
    const detached = this.detachedTarget;
    if (detached === undefined || !readerTtsFollowActive(state)) return false;
    return sameScope(detached, scope) &&
      detached.sessionGeneration === state.sessionGeneration &&
      detached.positionGeneration === (state.positionGeneration ?? 0);
  }

  reattach(scope: ReaderTtsFollowScope, state: ReaderTtsState): ReaderTtsFollowTarget | undefined {
    this.detachedTarget = undefined;
    this.suppressed = undefined;
    this.failedAttempts = 0;
    this.generation += 1;
    if (!readerTtsFollowActive(state)) {
      this.latest = undefined;
      return undefined;
    }
    const observed = this.observed;
    const hasObserved = observed !== undefined && sameScope(observed, scope) &&
      observed.sessionGeneration === state.sessionGeneration &&
      observed.positionGeneration === (state.positionGeneration ?? 0);
    const chapterIndex = state.chapterIndex ?? (hasObserved ? observed.chapterIndex : -1);
    const scalar = state.charStart ?? (hasObserved ? observed.scalar : -1);
    if (chapterIndex < 0 || !Number.isSafeInteger(scalar) || scalar < 0) {
      this.latest = undefined;
      return undefined;
    }
    const chapterKey = state.chapterKey ?? (hasObserved ? observed.chapterKey : `${chapterIndex}`);
    const target = this.target(scope, state, chapterKey, chapterIndex, scalar, true);
    this.observed = target;
    this.latest = target;
    return target;
  }

  private target(scope: ReaderTtsFollowScope, state: ReaderTtsState, chapterKey: string, chapterIndex: number,
    scalar: number, allowBackward: boolean): ReaderTtsFollowTarget {
    return { ...this.lease(scope, state), chapterKey, chapterIndex, scalar, contentVersion: state.contentVersion,
      utteranceGeneration: state.utteranceGeneration, allowBackward };
  }
}

export interface ReaderTtsPreparedPage {
  readonly chapterIndex: number;
  readonly startScalar: number;
  readonly endScalar: number;
}

export interface ReaderTtsFollowPagePlan {
  readonly action: 'aligned' | 'position' | 'prepare' | 'turn' | 'wait';
  readonly direction: ReaderPageTurnDirection;
}

/** Select one action from observed physical pages. Missing index evidence
 * leaves the semantic target available for a later attempt. */
export function planReaderTtsFollowPage(
  target: ReaderTtsFollowTarget, visibleStart: number, current: ReadingIndexedPage | undefined,
  destination: ReadingIndexedPage | undefined, readNeighbour: (direction: ReaderPageTurnDirection) => ReaderTtsPreparedPage | undefined,
): ReaderTtsFollowPagePlan {
  const direction: ReaderPageTurnDirection = target.scalar < visibleStart ? 'previous' : 'next';
  if (current === undefined) return { action: 'wait', direction };
  if (destination?.pageIndex === current.pageIndex || (target.scalar < visibleStart && !target.allowBackward)) {
    return { action: 'aligned', direction };
  }
  if (destination === undefined) {
    const neighbour = readNeighbour(direction);
    if (neighbour === undefined || neighbour.chapterIndex !== target.chapterIndex) {
      return { action: 'prepare', direction };
    }
    if (target.scalar >= neighbour.startScalar && target.scalar < neighbour.endScalar && !target.allowBackward) {
      return { action: 'turn', direction };
    }
    if (target.allowBackward || (direction === 'next' ? target.scalar >= neighbour.endScalar : target.scalar < neighbour.startScalar)) {
      return { action: 'position', direction };
    }
    return { action: 'wait', direction };
  }
  return { action: target.allowBackward || Math.abs(destination.pageIndex - current.pageIndex) > 1 ? 'position' : 'turn', direction };
}

function sameScope(left: ReaderTtsFollowScope, right: ReaderTtsFollowScope): boolean {
  return left.sourceId === right.sourceId && left.bookId === right.bookId &&
    left.lifecycleToken === right.lifecycleToken;
}
