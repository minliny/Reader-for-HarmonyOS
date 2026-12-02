import { readerKeyboardHostBottom } from '../../../ui/layout/ReaderKeyboardGeometry';
import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { MainTabShell } from '../../../app/navigation/MainTabShell';
import { registerReaderShelfFonts } from '../../../ui/foundation/ReaderFonts';
import { ReaderOverlayChromeLease, ReaderWindowChromeStyle, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { BookshelfMoreActionSheet } from './BookshelfMoreActionSheet';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerScrimmedOpaqueColor } from '../../../ui/surfaces/ReaderScrimColor';
import { SheetSurfaceSpec, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerStableInteractiveSafeBottom, readerVisualSafeLeft, readerVisualSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerSurfaceMaxHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { bookshelfHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import { ReaderMeasurementStore } from '../../../ui/layout/ReaderMeasurements';

let bookshelfTemporaryGeneration: number = 0;

// Index mounts this shell once for the bookshelf route. Core readiness only
// changes the content slot, preserving the title, navigation and sheet owner.
@Component
export struct BookshelfShell {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') @Watch('onFooterLayoutChanged') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerMainViewportRevision') @Watch('onFooterLayoutChanged') private mainViewportRevision: number = 0;
  @Prop @Watch('onRecoveryChanged') recovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @Prop recoveryBusy: boolean = false;
  @Prop @Watch('onReadRecoveryChanged') readRecovery: ReaderRecoveryView | undefined = undefined;
  onNoticeHeightChange: (height: number, generation?: number) => void = (_height: number, _generation?: number): void => {};
  private noticeHeight: number = 0;
  onRetryRead: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  onReconcile: (generation: number, navigation?: number) => void = (_generation: number): void => {};
  @Prop canContinueRemoval: boolean = false;
  @Prop removalActionLabel: string = '继续原删除操作';
  onContinueRemoval: (generation: number, navigation: number) => void = (_generation: number, _navigation: number): void => {};
  @Prop @Watch('onNavigationGenerationChanged') navigationGeneration: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  isCurrentShelfInput: ((navigation: number) => boolean) | undefined = undefined;
  @Prop populated: boolean = false;
  @Prop @Watch('onReadRecoveryChanged') feedbackEnabled: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop canBatchManage: boolean = false;
  @Prop canCheckUpdates: boolean = false;
  @Prop updateRunning: boolean = false;
  @Prop backgroundUpdateRunning: boolean = false;
  @Prop updateProgressDone: number = 0;
  @Prop updateProgressTotal: number = 0;
  onImportRequested: (generation?: number, focusTarget?: string) => void =
    (_generation?: number, _focusTarget?: string): void => {};
  onBatchManageRequested: (generation?: number) => void = (_generation?: number): void => {};
  onBookshelfSettingsRequested: (generation?: number) => void = (_generation?: number): void => {};
  onBookshelfManagementRequested: (generation?: number) => void = (_generation?: number): void => {};
  onDownloadsRequested: (generation?: number) => void = (_generation?: number): void => {};
  onCheckUpdatesRequested: (generation?: number) => void = (_generation?: number): void => {};
  onMainTab: (key: string, presentedNavigation?: number) => void = (_key: string): void => {};
  onCurrentTabTap: (presentedNavigation?: number) => void = (_presentedNavigation?: number): void => {};
  @BuilderParam content: (measuredFooterHeight: () => number) => void;
  private readonly footerMeasurements: ReaderMeasurementStore = new ReaderMeasurementStore();
  @State private footerMeasurementKey: number = 0;
  @State private measuredFooterHeight: number = 0;
  @State private recoveryViewportHeight: number = -1;
  @State private recoveryOriginY: number = 0;
  /** Presented header bottom (top + measured height), owned by the route. */
  @Prop headerBottom: number = bookshelfHeaderSpec().frameHeight;
  @State private moreMenuVisible: boolean = false;
  private moreSelectionId: string = '';
  @State private moreSheetCurrentId: string = '';
  private moreSheetNavigation: number = 0;
  private afterMoreClose: (() => void) | undefined = undefined;
  private moreSheetChromeId: string = '';
  private moreSheetChromeLease: ReaderOverlayChromeLease | undefined = undefined;
  private mounted: boolean = false;
  private temporaryBackIdentity: string = '';
  private temporaryBackGeneration: number = 0;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, generation?: number) => void =
    (_handler: (() => boolean) | undefined, _identity: string, _generation?: number): void => {};
  // The shared search surface may render the More actor, while the sheet and
  // its presentation identity remain owned here. A retired handler is inert.
  onMoreBridge: (handler: (() => void) | undefined, identity: string, generation?: number) => void =
    (_handler: (() => void) | undefined, _identity: string, _generation?: number): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.onFooterLayoutChanged();
    this.onReadRecoveryChanged();
    this.onRecoveryChanged();
    registerReaderShelfFonts(this.getUIContext().getFont());
    this.registerTemporaryBackGeneration();
  }

  aboutToDisappear(): void {
    this.transientFeedback.reset();
    const identity = this.temporaryBackIdentity;
    const generation = this.temporaryBackGeneration;
    this.releaseMoreSheetChrome(this.moreSheetCurrentId);
    this.mounted = false;
    this.footerMeasurementKey += 1;
    this.footerMeasurements.clear();
    this.measuredFooterHeight = 0;
    this.onNoticeHeightChange(0, this.navigationGeneration);
    this.temporaryBackIdentity = '';
    this.afterMoreClose = undefined;
    this.dismissMoreMenu();
    this.moreSheetCurrentId = '';
    this.moreSheetNavigation = 0;
    this.onTemporaryBackBridge(undefined, identity, generation);
    this.onMoreBridge(undefined, identity, generation);
  }

  private onNavigationGenerationChanged(): void {
    if (!this.mounted) return;
    this.onFooterLayoutChanged();
    this.afterMoreClose = undefined;
    this.dismissMoreMenu();
    this.registerTemporaryBackGeneration();
  }

  private onFooterLayoutChanged(): void {
    if (this.mounted) this.footerMeasurementKey += 1;
  }

  private recordFooterHeight(height: number, presentedKey: number): void {
    if (!this.mounted || presentedKey !== this.footerMeasurementKey) return;
    if (this.footerMeasurements.record('bookshelf:footer', height, presentedKey)) {
      this.measuredFooterHeight = this.footerMeasurements.read('bookshelf:footer');
    }
  }

  private registerTemporaryBackGeneration(): void {
    if (!this.mounted) return;
    const previousIdentity = this.temporaryBackIdentity;
    const previousGeneration = this.temporaryBackGeneration;
    const identity = `bookshelf-back:${++bookshelfTemporaryGeneration}`;
    const generation = this.navigationGeneration;
    this.temporaryBackIdentity = identity;
    this.temporaryBackGeneration = generation;
    if (previousIdentity.length > 0) {
      this.onTemporaryBackBridge(undefined, previousIdentity, previousGeneration);
      this.onMoreBridge(undefined, previousIdentity, previousGeneration);
    }
    this.onTemporaryBackBridge((): boolean => this.consumeTemporaryBack(identity), identity, generation);
    this.onMoreBridge(this.moreOpenAction(identity), identity, generation);
  }

  private consumeTemporaryBack(identity: string): boolean {
    if (identity !== this.temporaryBackIdentity || !this.isCurrentMoreSheet(this.moreSheetCurrentId)) return false;
    // Keep Back with the same presentation until the exit finishes.
    if (this.moreMenuVisible) this.dismissMoreMenu();
    return true;
  }

  private dismissMoreMenu(): void {
    this.moreMenuVisible = false;
    this.moreSelectionId = '';
  }

  private moreOpenAction(identity: string): () => void {
    return (): void => {
      if (!this.mounted || identity !== this.temporaryBackIdentity || this.moreMenuVisible ||
        this.moreSheetCurrentId.length > 0 || this.isCurrentShelfInput?.(this.navigationGeneration) === false) return;
      this.moreSelectionId = `bookshelf-more:${++bookshelfTemporaryGeneration}`;
      this.moreSheetCurrentId = this.moreSelectionId;
      this.moreSheetNavigation = this.navigationGeneration;
      this.moreMenuVisible = true;
    };
  }

  private isCurrentMoreSheet(presentationId: string): boolean {
    return this.mounted && presentationId.length > 0 && presentationId === this.moreSheetCurrentId &&
      this.moreSheetNavigation === this.navigationGeneration;
  }

  private releaseMoreSheetChrome(presentationId: string): void {
    if (presentationId.length === 0 || presentationId !== this.moreSheetChromeId) return;
    this.moreSheetChromeId = '';
    const lease = this.moreSheetChromeLease;
    this.moreSheetChromeLease = undefined;
    lease?.release();
  }

  private claimMoreSheetChrome(presentationId: string): void {
    if (!this.isCurrentMoreSheet(presentationId) || !this.moreMenuVisible) return;
    const spec = this.moreSheetSpec();
    const mask = readerAppColor(spec.hostMaskRole, this.appThemeScheme);
    const paper = readerScrimmedOpaqueColor(readerAppColor('app.window.background', this.appThemeScheme), mask);
    const ink = readerScrimmedOpaqueColor(readerAppColor('app.window.foreground', this.appThemeScheme), mask);
    const style = new ReaderWindowChromeStyle(paper, this.appThemeScheme === 'night' ? 'light' : 'dark', ink, '', true);
    style.navigationUnderlayColor = '#00000000';
    style.navigationContentColor = readerAppColor('app.window.foreground', this.appThemeScheme);
    this.moreSheetChromeId = presentationId;
    const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(`bookshelf-more:${presentationId}`, style, {
      owner: 'bookshelf-more',
      routeGeneration: this.navigationGeneration,
      mountId: presentationId,
      accepts: (): boolean => this.isCurrentMoreSheet(presentationId) && this.moreMenuVisible,
    });
    const previousLease = this.moreSheetChromeLease;
    this.moreSheetChromeLease = nextLease;
    previousLease?.release();
  }

  private moreSheetSpec(): SheetSurfaceSpec { return resolveSheetSpec('bookshelf-book-action'); }

  private finishMoreSheet(presentationId: string): void {
    if (presentationId.length === 0 || presentationId !== this.moreSheetCurrentId) return;
    const current = this.isCurrentMoreSheet(presentationId) && this.isCurrentShelfInput?.(this.moreSheetNavigation) !== false;
    const action = this.afterMoreClose;
    const focusTarget = this.temporaryBackIdentity;
    this.afterMoreClose = undefined;
    this.releaseMoreSheetChrome(presentationId);
    this.dismissMoreMenu();
    this.moreSheetCurrentId = '';
    this.moreSheetNavigation = 0;
    if (!current) return;
    if (action !== undefined) action();
    else if (focusTarget.length > 0) {
      try { this.getUIContext().getFocusController().requestFocus(focusTarget); } catch (_) { /* Focus target may be unmounted after the more sheet closed; restore is best-effort. */ }
    }
  }

  private moreIntentAction(identity: string, action: (generation: number) => void): () => void {
    const generation = this.navigationGeneration;
    return (): void => {
      if (!this.mounted || generation !== this.navigationGeneration || !this.moreMenuVisible ||
        identity.length === 0 || identity !== this.moreSelectionId || this.isCurrentShelfInput?.(generation) === false) return;
      action(generation);
    };
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      MainTabShell({
        activeTab: 'bookshelf', headerKind: 'floating', headerVisible: false,
        navigationGeneration: this.navigationGeneration,
        sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
        footerMeasurementKey: this.footerMeasurementKey,
        onFooterHeightChange: (height: number, presentedKey: number): void => this.recordFooterHeight(height, presentedKey),
        onMainTab: (key: string, generation?: number): void => this.requestMainTab(key, generation ?? this.navigationGeneration),
        onCurrentTabTap: (_key: string, generation?: number): void => {
          if (!this.mounted || (generation ?? this.navigationGeneration) !== this.navigationGeneration) return;
          this.onCurrentTabTap(generation);
        },
        content: (): void => { this.content((): number => this.measuredFooterHeight); },
        overlayContent: (): void => { this.shellOverlay(); },
      });
      if (this.moreSheetCurrentId.length > 0) {
        ForEach([this.moreSheetCurrentId], (id: string): void => {
          ReaderBottomSheet({ visible: this.moreMenuVisible, specId: 'bookshelf-book-action', surfaceWidth: this.moreSheetSpec().maxWidth,
            scheme: this.appThemeScheme, reduceMotion: this.reduceMotion, nativeId: 'reader-bookshelf-more-sheet', drainPendingClose: true,
            content: (): void => { this.moreSheetContent(id); },
            onRequestClose: (): void => { if (this.isCurrentMoreSheet(id)) this.dismissMoreMenu(); },
            onOpening: (): void => this.claimMoreSheetChrome(id),
            onClosed: (): void => this.finishMoreSheet(id),
          });
        }, (id: string): string => id);
      }
    }
    .width('100%').height('100%')
    .onAreaChange((_old: Area, area: Area): void => {
      const height = this.numericAreaLength(area.height);
      const originY = this.numericAreaLength(area.globalPosition?.y ?? 0);
      if (Number.isFinite(height) && height >= 0 && Math.abs(height - this.recoveryViewportHeight) > 0.1) {
        this.recoveryViewportHeight = height;
      }
      if (Number.isFinite(originY) && Math.abs(originY - this.recoveryOriginY) > 0.1) {
        this.recoveryOriginY = originY;
      }
    });
  }

  @Builder
  private shellOverlay() {
    if (this.recovery.visible) {
      Column() {
        Column() { this.recoveryNoticeContent(this.recovery, false); }.width('100%')
          .onAreaChange(this.noticeHeightHandler());
      }.width('100%')
        .padding({
          left: Math.max(17, readerVisualSafeLeft(ReaderWindowCoordinator.metrics())),
          right: Math.max(17, readerVisualSafeRight(ReaderWindowCoordinator.metrics())),
          top: this.headerBottom + bookshelfHeaderSpec().contentGap,
        })
        .hitTestBehavior(HitTestMode.Transparent);
    }
  }

  @Builder
  private moreSheetContent(presentationId: string) {
      BookshelfMoreActionSheet({
        presentationId,
        canBatchManage: this.canBatchManage,
        canCheckUpdates: this.canCheckUpdates,
        updateRunning: this.updateRunning,
        backgroundUpdateRunning: this.backgroundUpdateRunning,
        updateProgressDone: this.updateProgressDone,
        updateProgressTotal: this.updateProgressTotal,
        isCurrent: (candidate: string): boolean => this.isCurrentMoreSheet(candidate) &&
          this.isCurrentShelfInput?.(this.moreSheetNavigation) !== false,
        onCheckUpdates: this.moreIntentAction(presentationId, (generation: number): void => {
          this.requestCheckUpdates(generation);
          this.dismissMoreMenu();
        }),
        onBatchManage: this.moreIntentAction(presentationId, (generation: number): void => {
          if (!this.canBatchManage) return;
          this.afterMoreClose = (): void => this.onBatchManageRequested(generation);
          this.dismissMoreMenu();
        }),
        onLocalImport: this.moreIntentAction(presentationId, (generation: number): void => {
          const focusTarget = this.temporaryBackIdentity;
          this.afterMoreClose = (): void => this.onImportRequested(generation, focusTarget);
          this.dismissMoreMenu();
        }),
        onBookshelfSettings: this.moreIntentAction(presentationId, (generation: number): void => {
          this.afterMoreClose = (): void => this.onBookshelfSettingsRequested(generation);
          this.dismissMoreMenu();
        }),
        onBookshelfManagement: this.moreIntentAction(presentationId, (generation: number): void => {
          this.afterMoreClose = (): void => this.onBookshelfManagementRequested(generation);
          this.dismissMoreMenu();
        }),
        onDownloadsRequested: this.moreIntentAction(presentationId, (generation: number): void => {
          this.afterMoreClose = (): void => this.onDownloadsRequested(generation);
          this.dismissMoreMenu();
        }),
      });
  }

  private noticeHeightHandler(): (_old: Area, area: Area) => void {
    const navigation = this.navigationGeneration;
    const recoveryGeneration = this.recovery.generation;
    return (_old: Area, area: Area): void => {
      if (!this.mounted || navigation !== this.navigationGeneration || !this.recovery.visible ||
        recoveryGeneration !== this.recovery.generation) return;
      const height = this.numericAreaLength(area.height);
      if (Math.abs(height - this.noticeHeight) > .1) {
        this.noticeHeight = height; this.onNoticeHeightChange(height, navigation);
      }
    };
  }

  @Builder
  private recoveryNoticeContent(view: ReaderRecoveryView, read: boolean) {
    // Only the compact feedback actor changes identity; content stays mounted.
    ForEach([JSON.stringify([this.navigationGeneration, view.generation])], (identity: string): void => {
      ReaderRecoveryNotice({ maxHeightVp: this.recoveryMaxHeight(), view, tag: '书架待处理', actionLabel: '核对操作结果', busy: !read && this.recoveryBusy,
        secondaryActionLabel: !read && this.canContinueRemoval ? this.removalActionLabel : '',
        onSecondaryAction: (generation: number): void => {
          const tokens = JSON.parse(identity) as number[];
          if (!this.mounted || generation !== tokens[1] || this.navigationGeneration !== tokens[0]) return;
          this.onContinueRemoval(tokens[1], tokens[0]);
        },
        onReconcile: (generation: number): void => {
          const tokens = JSON.parse(identity) as number[];
          if (generation !== tokens[1] || this.navigationGeneration !== tokens[0]) return;
          if (read) this.onRetryRead(tokens[1], tokens[0]); else this.onReconcile(tokens[1], tokens[0]);
        } });
    }, (identity: string): string => identity);
  }

  private recoveryMaxHeight(): number {
    this.readerWindowMetricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    const windowHeight = Math.max(0, metrics.windowRect.height - this.recoveryOriginY);
    const height = Math.min(this.recoveryViewportHeight >= 0 ? this.recoveryViewportHeight : windowHeight, windowHeight);
    const bottom = Math.max(this.measuredFooterHeight, readerStableInteractiveSafeBottom(metrics, false));
    return readerSurfaceMaxHeight(Math.min(height - bottom,
      readerKeyboardHostBottom(metrics, this.recoveryOriginY, height)), this.headerBottom + bookshelfHeaderSpec().contentGap + 8);
  }

  private onRecoveryChanged(): void {
    if (!this.recovery.visible) { this.noticeHeight = 0; this.onNoticeHeightChange(0, this.navigationGeneration); }
  }
  private lastReadFeedback: string = '';
  private onReadRecoveryChanged(): void {
    const view = this.readRecovery;
    if (view?.visible !== true) { this.lastReadFeedback = ''; return; }
    if (!this.mounted || !this.feedbackEnabled || !this.populated || view.message === this.lastReadFeedback) return;
    this.lastReadFeedback = view.message;
    try { this.transientFeedback.show(() => this.getUIContext(), { message: view.message, duration: READER_FEEDBACK_BRIEF_MS }, (): boolean => this.mounted && this.feedbackEnabled && this.populated); } catch (_) { /* Read-recovery toast is advisory; the banner state remains authoritative. */ }
  }

  private requestMainTab(key: string, generation: number): void {
    if (!this.mounted || generation !== this.navigationGeneration) return;
    this.onMainTab(key, generation);
  }

  private requestCheckUpdates(generation: number = this.navigationGeneration): void {
    if (!this.mounted || generation !== this.navigationGeneration || !this.canCheckUpdates ||
      this.updateRunning) return;
    this.onCheckUpdatesRequested(generation);
  }

  private numericAreaLength(value: Length): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }
}
