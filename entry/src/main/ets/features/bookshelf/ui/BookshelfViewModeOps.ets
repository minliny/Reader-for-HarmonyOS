import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import { READER_FEEDBACK_BRIEF_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { type BookshelfViewMode } from '../../../common/BookshelfViewMode';
import { BookshelfViewModeHost, type BookshelfViewModeSnapshot } from '../application/BookshelfViewModeHost';

export function resolveBookshelfViewModeRecovery(snapshot: BookshelfViewModeSnapshot): ReaderRecoveryView {
  const view = readerRecoveryView(snapshot.receipt, snapshot.readFacts);
  if (snapshot.receipt?.facts.blockedReason === 'BOOKSHELF_RESTORE_PENDING') {
    return { message: '请先在同步设置中重试未完成的恢复', visible: true, canRetry: false, generation: view.generation };
  }
  return view;
}

export function isViewModePending(snapshot: BookshelfViewModeSnapshot): boolean {
  return snapshot.receipt?.receipt.confirmation === 'unknown' || snapshot.receipt?.facts.blocked === true;
}

export function emitViewModeFeedback(
  transientFeedback: ReaderTransientFeedback,
  contextProvider: () => UIContext,
  snapshot: BookshelfViewModeSnapshot,
  lastMessage: string,
  mounted: boolean,
  feedbackEnabled: boolean,
  isEnabled: () => boolean,
): string {
  if (!mounted || !feedbackEnabled) return lastMessage;
  const view = resolveBookshelfViewModeRecovery(snapshot);
  if (!view.visible || isViewModePending(snapshot)) return '';
  if (view.message === lastMessage) return lastMessage;
  try {
    transientFeedback.show(contextProvider, { message: view.message, duration: READER_FEEDBACK_BRIEF_MS }, isEnabled);
  } catch (_) { /* View-mode recovery toast is advisory; UI context may already be detached. */ }
  return view.message;
}

export function reconcileViewModeOp(
  viewModeHost: BookshelfViewModeHost,
  generation: number,
  isCurrent: () => boolean,
  onSnapshot: (snapshot: BookshelfViewModeSnapshot) => void,
  onDone: () => void,
): void {
  void viewModeHost.reconcile(generation, isCurrent)
    .then((snapshot): void => {
      if (snapshot !== undefined && isCurrent()) onSnapshot(snapshot);
    })
    .finally(onDone);
}

export function loadViewModeOp(
  viewModeHost: BookshelfViewModeHost,
  isCurrent: () => boolean,
  onSnapshot: (snapshot: BookshelfViewModeSnapshot) => void,
): void {
  void viewModeHost.load(isCurrent).then((snapshot): void => {
    if (snapshot !== undefined && isCurrent()) onSnapshot(snapshot);
  });
}

export async function saveViewModeOp(
  viewModeHost: BookshelfViewModeHost,
  mode: BookshelfViewMode,
  isSaveValid: () => boolean,
  isCurrentRevision: () => boolean,
  onRevert: () => void,
  onCanonicalConfirmed: (canonical: BookshelfViewMode) => void,
  onResolveSnapshot: (snapshot: BookshelfViewModeSnapshot) => void,
): Promise<boolean> {
  const snapshot = await viewModeHost.save(mode, isSaveValid);
  if (snapshot === undefined) {
    if (isCurrentRevision()) onRevert();
    return false;
  }
  if (snapshot.canonical !== undefined) onCanonicalConfirmed(snapshot.canonical);
  if (isCurrentRevision()) onResolveSnapshot(snapshot);
  return snapshot.receipt?.receipt.confirmation === 'confirmed';
}

export function viewModeSaveErrorMessage(error: Error): string {
  return error.message === 'BOOKSHELF_RESTORE_PENDING'
    ? '请先在同步设置中重试未完成的恢复'
    : '显示方式保存失败，点击重试';
}

export class BookshelfFilterMotionTracker {
  naturalHeight: number = 0;
  generation: number = 0;
  running: boolean = false;
  pendingExpandAnimation: boolean = false;

  reset(initialHeight: number): void {
    this.naturalHeight = initialHeight;
    this.running = false;
    this.pendingExpandAnimation = false;
  }

  dispose(): void {
    this.generation += 1;
    this.running = false;
    this.pendingExpandAnimation = false;
  }

  animate(
    context: UIContext,
    expanded: boolean,
    isActive: (gen: number) => boolean,
    onSetHeight: (height: number) => void,
    onSetOpacity: (opacity: number) => void,
  ): void {
    const gen = ++this.generation;
    this.running = true;
    const h = this.naturalHeight;
    context.animateTo(
      motionAnimateParam(expanded ? 'bookshelf.filter.expand' : 'bookshelf.filter.collapse', (): void => {
        if (isActive(gen)) this.running = false;
      }),
      (): void => { onSetHeight(expanded ? h : 0); },
    );
    context.animateTo(
      motionAnimateParam(expanded ? 'bookshelf.filter.content.in' : 'bookshelf.filter.content.out'),
      (): void => { onSetOpacity(expanded ? 1 : 0); },
    );
  }

  settle(
    context: UIContext,
    expanded: boolean,
    isActive: (gen: number) => boolean,
    onSetHeight: (height: number) => void,
    onSetOpacity: (opacity: number) => void,
  ): void {
    const gen = ++this.generation;
    this.running = true;
    if (expanded) onSetHeight(this.naturalHeight);
    context.animateTo(
      readerMotionReducedFadeParam((): void => {
        if (!isActive(gen)) return;
        if (!expanded) onSetHeight(0);
        this.running = false;
      }),
      (): void => { onSetOpacity(expanded ? 1 : 0); },
    );
  }
}
