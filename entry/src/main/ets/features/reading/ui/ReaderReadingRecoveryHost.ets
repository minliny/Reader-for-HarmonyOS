import type { ReadingExitProgressCoordinator } from '../application/ReadingExitProgressCoordinator';
import type { ReaderReadingRecordHost } from '../application/ReaderReadingRecordHost';
import type { ReaderReadingMountHostPort as ReaderReadingMountHost } from './ReaderReadingHostContracts';
import type { ReaderReadingChapterPresentationHost } from './ReaderReadingChapterPresentationHost';
import type { ReaderReadingChapterAcquisitionHost } from './ReaderReadingChapterAcquisitionHost';
import type { ReaderReadingPreferencesHost } from './ReaderReadingPreferencesHost';
import type { ReaderReadingPlaybackFlowHost } from './ReaderReadingPlaybackFlowHost';
import type { ReadingOverlayRenderSnapshot, ReadingOverlayRenderUpdate, ReadingSessionRenderSnapshot,
  ReadingSessionRenderUpdate } from './ReadingRenderSnapshots';
import type { ReaderReadingViewportHost } from './ReaderReadingViewportHost';
import type { ReaderMeasuredPagePublication } from './ReaderMeasuredPagePublication';
import type { ReaderPageTurnRuntimeHost } from './ReaderPageTurnRuntimeHost';
import type { ReaderControlDirectoryOperationsHost } from './ReaderControlDirectoryOperationsHost';
import type { UIContext } from '@ohos.arkui.UIContext';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerReadingTopBarFontsReady, readerReadingTopBarHeight } from '../../../ui/chrome/ReaderReadingTopBar';
import { readerInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import { remoteReadingFailureKindOf, type RemoteReadingFailureKind } from '../application/RemoteContentAdmission';
import { RemoteReadingGatewayError } from '../../../common/reading/RemoteReadingContract';
import type { ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import { readingFailureHint } from '../presentation/ReadingFailurePresentation';
import { READER_CONTROL_TOP_BAR_HEIGHT } from './ReaderControlMotionGeometry';
import { READER_CONTROL_SAFE_TOP_GAP, resolveReaderControlLayout, type ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderSourceSwitchRecoveryTarget } from './ReaderReadingFailureSurface';

export type ReaderReadingRecoveryKind = 'general' | 'progress' | 'presentation';

export interface ReaderReadingRecoveryScope {
  readonly sourceId: string;
  readonly bookId: string;
  readonly lifecycleToken: number;
  readonly selectionToken: number;
}

export interface ReaderReadingDirectoryRecovery {
  readonly current: () => ReadingDirectoryRecovery;
  readonly reconcileBookmarks: (generation: number, presentation: string) => void;
  readonly continueBookmarks: (generation: number, presentation: string) => void;
  readonly reconcileOffline: (generation: number, presentation: string) => void;
  readonly continueOffline: (generation: number, presentation: string) => void;
}

export interface ReaderReadingSourceRecovery {
  readonly presentationVisible: () => boolean;
  readonly rollbackInFlight: () => boolean;
  readonly scopeId: () => number;
  readonly transactionId: () => string | undefined;
  readonly rollback: (transactionId: string, scopeId: number) => void;
}

/** Admits native recovery actions only for the input owner that presented them.
 * The original bookmark, offline and source-switch actors own their writes and receipts. */
export class ReaderReadingRecoveryHost {
  private readonly actors: ReaderNativeRecoveryActors;
  private readonly view: ReaderNativeRecoveryView;
  private readonly directory: ReaderReadingDirectoryRecovery;
  private readonly source: ReaderReadingSourceRecovery;
  private kind: ReaderReadingRecoveryKind = 'general';
  private identity: string = '';
  private progressRevision: string | undefined = undefined;
  private action: (() => void) | undefined = undefined;
  private requestIdentity: string = '';
  private topBarRevision: number = -1;
  private topBarHeight: number = READER_CONTROL_TOP_BAR_HEIGHT;

  constructor(actors: ReaderNativeRecoveryActors, view: ReaderNativeRecoveryView,
    directory: ReaderReadingDirectoryRecovery, source: ReaderReadingSourceRecovery) {
    this.actors = actors;
    this.view = view;
    this.directory = directory;
    this.source = source;
  }

  show(message: string, actionLabel: string = '', action?: () => void,
    kind: ReaderReadingRecoveryKind = 'general'): void {
    this.kind = kind;
    this.identity = this.noticeOwnerKey();
    this.progressRevision = this.actors.exitProgress.committed?.progressRevision;
    this.action = action;
    this.view.publishOverlay({ readerRecoveryActionLabel: actionLabel });
    this.view.publishOverlay({ readerRecoveryView: { message, visible: message.length > 0, canRetry: action !== undefined,
      generation: (this.view.overlay().readerRecoveryView?.generation ?? 0) + 1 } });
  }

  settle(kind: 'progress' | 'presentation', progressRevision: string | undefined = undefined): void {
    if (this.kind !== kind || this.identity !== this.noticeOwnerKey() ||
      !this.mounted() ||
      (kind === 'progress' && (progressRevision === undefined || progressRevision === this.progressRevision))) return;
    this.show('');
  }

  reconcile(generation: number): void {
    if (!this.mounted()) return;
    const notice = this.view.overlay().readerRecoveryView;
    if (!notice.visible || !notice.canRetry || generation !== notice.generation ||
      this.identity !== this.noticeOwnerKey()) return;
    // Clear the old presentation before the original effect can publish a
    // replacement. Repeated taps with the old generation then fail admission.
    const action = this.action;
    this.show('');
    action?.();
  }

  open(identity: string): void {
    this.actors.preferences.refreshAppearanceSaveRecovery(this.view.scope().lifecycleToken);
    if (!this.mounted() || identity !== this.overlayId() || !this.hasContent() || !this.view.controlInputEnabled()) return;
    this.view.hideControl();
    this.requestIdentity = identity;
    this.view.publishOverlay({ readerRecoveryRequested: true });
  }

  retire(): void {
    this.view.publishOverlay({ readerRecoveryRequested: false });
    this.requestIdentity = '';
  }

  requestCurrent(): boolean {
    return this.view.overlay().readerRecoveryRequested && this.requestIdentity === this.overlayId();
  }

  inputCurrent(): boolean {
    return this.mounted() && this.requestCurrent() && !this.view.controlVisible() && !this.view.controlMotionVisible() &&
      this.view.controlInputEnabled() && !this.source.presentationVisible();
  }

  hasContent(): boolean {
    const overlay = this.view.overlay();
    if (overlay.readerRecoveryView.visible || overlay.readerSettingsRecovery.visible ||
      overlay.appearanceSaveRecovery.visible || overlay.ttsPreferencesRecovery.visible ||
      (overlay.ttsConfigurationRecovery.visible && this.view.preferenceModule() !== 'tts') ||
      (overlay.replaceRecovery.visible && this.view.preferenceModule() !== 'replace')) return true;
    const recovery = this.directory.current();
    return recovery.bookmarks.visible || recovery.originalBookmarks !== undefined || this.offlineRecoveryVisible(recovery);
  }

  overlayId(): string {
    const scope = this.view.scope();
    return `reader-recovery-overlay:${JSON.stringify([scope.sourceId, scope.bookId, scope.lifecycleToken])}`;
  }

  bookmarkIdentity(): string {
    const lifecycle = this.view.scope().lifecycleToken;
    const recovery = this.directory.current();
    return `${lifecycle}:${recovery.presentationId}:${recovery.bookmarks.generation}:${recovery.originalBookmarks?.identity ?? ''}`;
  }

  offlineIdentity(): string {
    return `${this.view.scope().lifecycleToken}:${this.directory.current().presentationId}`;
  }

  reconcileBookmarks(identity: string, continuing: boolean): void {
    const recovery = this.directory.current();
    const original = recovery.originalBookmarks;
    if (!this.actors.mount.isSessionActive(this.view.scope().lifecycleToken) || !this.view.controlInputEnabled() ||
      identity !== this.bookmarkIdentity()) return;
    if (original !== undefined) {
      if (!original.busy) {
        if (continuing) this.directory.continueBookmarks(original.generation, recovery.presentationId);
        else this.directory.reconcileBookmarks(original.generation, recovery.presentationId);
      }
      return;
    }
    if (!recovery.bookmarks.visible || recovery.bookmarksBusy === true ||
      (continuing ? (!recovery.canContinueBookmarks && recovery.canDiscardBookmarks !== true) : !recovery.bookmarks.canRetry)) return;
    if (continuing) this.directory.continueBookmarks(recovery.bookmarks.generation, recovery.presentationId);
    else this.directory.reconcileBookmarks(recovery.bookmarks.generation, recovery.presentationId);
  }

  reconcileOffline(identity: string, generation: number, presentation: string, continuing: boolean): void {
    const recovery = this.directory.current();
    if (!this.inputCurrent() || identity !== `${this.view.scope().lifecycleToken}:${recovery.presentationId}` ||
      presentation !== recovery.presentationId || !this.offlineRecoveryVisible(recovery) || recovery.offlineBusy === true ||
      generation !== recovery.offline.generation ||
      (continuing ? !recovery.canContinueOffline : !recovery.offline.canRetry)) return;
    if (continuing) this.directory.continueOffline(generation, presentation);
    else this.directory.reconcileOffline(generation, presentation);
  }

  overlayTop(): number {
    // The floating notice is anchored to the ordinary top bar independently
    // of the body and control layouts underneath it.
    const viewport = this.actors.viewport();
    const base = resolveReaderControlLayout(viewport.effectiveViewportWidth(), viewport.effectiveViewportHeight(),
      this.view.expanded(), ReaderWindowCoordinator.metrics());
    const layout = this.view.controlLayout();
    const headerHeight = layout.topBarVisible ? Math.max(this.measuredTopBarHeight(), layout.topBarHeight) : 0;
    return base.topBarTop + (this.view.controlVisible() ? headerHeight + READER_CONTROL_SAFE_TOP_GAP : 10);
  }

  overlayMaxHeight(): number {
    const height = this.actors.viewport().effectiveViewportHeight();
    const remaining = height - this.overlayTop() -
      readerInteractiveSafeBottom(ReaderWindowCoordinator.metrics(), false);
    return Math.max(0, Math.min(height / 3, remaining));
  }

  retryNoticeFromFailureSurface(generation: number): void {
    if (this.view.readerInputCurrent()) this.reconcile(generation);
  }

  retryReadingFromFailureSurface(): void {
    if (!this.source.rollbackInFlight() && this.view.readerInputCurrent()) this.retryReading();
  }

  rollbackSourceSwitch(target: ReaderSourceSwitchRecoveryTarget): void {
    if (!this.view.readerInputCurrent() || this.view.session().phase !== 'failed' || this.source.rollbackInFlight() ||
      target.scopeId !== this.source.scopeId() || target.selectionToken !== this.view.scope().selectionToken ||
      target.transactionId === undefined || target.transactionId !== this.source.transactionId()) return;
    this.source.rollback(target.transactionId, target.scopeId);
  }

  fail(error: Error, lifecycle: number): void {
    if (!this.actors.mount.isSessionActive(lifecycle)) return;
    const runtime = this.actors.runtime();
    const measured = this.actors.measured;
    if (runtime.preparation.pending !== undefined) {
      runtime.preparation.recover(error, lifecycle);
      return;
    }
    if (measured.previousChapterMeasurement !== undefined) {
      measured.recoverPreviousChapterMeasurement(error, lifecycle);
      return;
    }
    if (this.actors.directory().selection.recover(error, lifecycle)) return;
    this.actors.chapterPresentation().clearChapterPresentation();
    const failedPhase = this.view.session().phase;
    this.view.publishOverlay({ failureCode: error.message });
    const failureKind = remoteReadingFailureKindOf(error);
    const publicationFailure = error instanceof RemoteReadingGatewayError ?
      error.diagnostic?.chapterPublicationFailure : undefined;
    this.view.publishOverlay({ failureHint: readingFailureHint(this.view.overlay().failureCode, failureKind, publicationFailure) });
    runtime.finishPerformance('failed');
    const record = this.actors.record();
    record.capture(false);
    record.clearTimer();
    this.actors.playback.auto.stop('lifecycle');
    this.actors.playback.auto.clearPageTimer();
    this.actors.playback.auto.clearSessionTimer();
    measured.measurementRun.cancelDeadline();
    const hydration = this.actors.mount.hydration;
    hydration.cancelReadyDeadline();
    hydration.cancelCompletionDeadline();
    hydration.resetCompletionRetries();
    runtime.preparation.cancelRetry();
    this.view.markFailed();
    // A late acquisition or measurement cannot revive this still-mounted selection.
    this.view.advanceSelection();
    this.view.publishSession({ loadingChapterIndex: { value: undefined } });
    measured.measurementCompleting = false;
    measured.measurementCoordinator.clearDeferredRequest();
    measured.resetPaginationDraft();
    measured.physicalPagination.index.invalidateMeasurement();
    const gatewayFacts = error instanceof RemoteReadingGatewayError ?
      ` code=${error.code} command=${error.command ?? ''} category=${error.category}` : '';
    const publicationFact = publicationFailure === undefined ? '' : ` chapterPublicationFailure=${publicationFailure}`;
    const code = this.view.overlay().failureCode;
    const stableCode = /^[A-Z][A-Z0-9_]{0,95}$/.test(code) ? code : 'UNCLASSIFIED';
    // The public log accepts bounded diagnostic codes and excludes book content.
    hilog.error(0x5244, 'Reader', '%{public}s',
      `reader-failure phase=${failedPhase} kind=${failureKind} guard=${stableCode}${gatewayFacts}${publicationFact}`);
    hilog.error(0x5244, 'Reader', '%{private}s',
      `ReadingExperience failed: kind=${failureKind}${gatewayFacts} message=${code}`);
    const scope = this.view.scope();
    this.view.reportFailure(scope.sourceId, scope.bookId, code, failureKind);
  }

  retryReading(): void {
    if (!this.mounted() || this.view.session().phase !== 'failed' || this.actors.directory().selection.retryCurrent()) return;
    this.view.advanceSelection();
    this.actors.acquisition.resetForChapterSelection();
    this.view.publishOverlay({ failureCode: '' });
    const scope = this.view.scope();
    this.actors.mount.hydration.armReadyDeadline(scope.lifecycleToken, scope.selectionToken);
    void this.actors.mount.loadInitialReading(this.view.scope().lifecycleToken);
  }

  showSelectionFailure(error: Error, detail: string, refreshContent: boolean,
    retryAction: () => () => void): void {
    this.view.publishOverlay({ failureCode: error.message });
    this.view.publishOverlay({ failureHint: readingFailureHint(this.view.overlay().failureCode, remoteReadingFailureKindOf(error)) });
    this.actors.runtime().finishPerformance('failed');
    const retry = retryAction();
    hilog.error(0x5244, 'Reader', '%{private}s',
      `ReadingExperience control selection failed: ${this.view.overlay().failureCode}; ${detail}`);
    this.show(refreshContent ? '本章暂未刷新，原书签和记录已保留。' : '暂未跳转，原阅读位置已保留。', '重试', retry);
  }

  private noticeOwnerKey(): string {
    const scope = this.view.scope();
    return JSON.stringify([scope.sourceId, scope.bookId, scope.lifecycleToken, scope.selectionToken]);
  }

  private mounted(): boolean {
    const session = this.view.session();
    return session.mounted && !session.exitRequested;
  }

  private offlineRecoveryVisible(recovery: ReadingDirectoryRecovery): boolean {
    return recovery.offline.visible && recovery.offlineKind !== 'result';
  }

  private measuredTopBarHeight(): number {
    const revision = ReaderWindowCoordinator.metrics().revision;
    const ready = readerReadingTopBarFontsReady('reading');
    if (!ready || this.topBarRevision !== revision) {
      this.topBarHeight = readerReadingTopBarHeight(this.view.uiContext(), 'reading', READER_CONTROL_TOP_BAR_HEIGHT);
      this.topBarRevision = ready ? revision : -1;
    }
    return this.topBarHeight;
  }
}

export interface ReaderNativeRecoveryActors {
  readonly mount: ReaderReadingMountHost;
  readonly measured: ReaderMeasuredPagePublication;
  readonly preferences: ReaderReadingPreferencesHost;
  readonly exitProgress: ReadingExitProgressCoordinator;
  readonly acquisition: ReaderReadingChapterAcquisitionHost;
  readonly playback: ReaderReadingPlaybackFlowHost;
  readonly runtime: () => ReaderPageTurnRuntimeHost;
  readonly directory: () => ReaderControlDirectoryOperationsHost;
  readonly chapterPresentation: () => ReaderReadingChapterPresentationHost;
  readonly viewport: () => ReaderReadingViewportHost;
  readonly record: () => ReaderReadingRecordHost;
}

export interface ReaderNativeRecoveryView {
  readonly scope: () => ReaderReadingRecoveryScope;
  readonly session: () => ReadingSessionRenderSnapshot;
  readonly overlay: () => ReadingOverlayRenderSnapshot;
  readonly publishOverlay: (update: ReadingOverlayRenderUpdate) => void;
  readonly publishSession: (update: ReadingSessionRenderUpdate) => void;
  readonly markFailed: () => void;
  readonly preferenceModule: () => string;
  readonly uiContext: () => UIContext;
  readonly expanded: () => boolean;
  readonly controlLayout: () => ReaderControlLayoutSnapshot;
  readonly controlVisible: () => boolean;
  readonly controlMotionVisible: () => boolean;
  readonly controlInputEnabled: () => boolean;
  readonly hideControl: () => void;
  readonly readerInputCurrent: () => boolean;
  readonly advanceSelection: () => void;
  readonly reportFailure: (sourceId: string, bookId: string, code: string, kind: RemoteReadingFailureKind) => void;
}

/** Builds recovery from live mounted presentation and the actual measurement,
 * progress, and chapter actors. Each retry still uses its original owner. */
export function readerNativeReadingRecovery(actors: ReaderNativeRecoveryActors, native: ReaderNativeRecoveryView,
  directory: ReaderReadingDirectoryRecovery, source: ReaderReadingSourceRecovery): ReaderReadingRecoveryHost {
  return new ReaderReadingRecoveryHost(actors, native, directory, source);
}
