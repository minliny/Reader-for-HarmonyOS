import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  ReaderWindowChromeStyle,
  ReaderWindowCoordinator,
  ReaderWindowPolicy,
  ReaderWindowPolicyOwner,
} from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import {
  copyReaderSettingsSnapshot,
  setReaderPageTurnStyle,
  setReaderScreenDirection,
  setReaderScreenTimeout,
  setReaderSettingsToggle,
  setReaderWidePageLayout,
  type ReaderPageTurnStyle,
  type ReaderScreenDirection,
  type ReaderScreenTimeout,
  type ReaderSettingsSnapshot,
  type ReaderSettingsToggleKey,
  type ReaderWidePageLayout,
} from '../../../common/reading/ReaderSettingsState';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderAppearanceGateway } from '../application/ReaderAppearanceGateway';
import {
  copyReaderAppearanceSnapshot,
  setReaderAppearanceAlignment,
  setReaderAppearanceDayTheme,
  setReaderAppearanceFont,
  setReaderAppearanceFontOrder,
  setReaderAppearanceIndent,
  setReaderAppearanceNightTheme,
  setReaderAppearanceTheme,
  stepReaderAppearanceMetric,
  type ReaderAppearanceAlignment,
  type ReaderAppearanceFont,
  type ReaderAppearanceFontSlot,
  type ReaderAppearanceIndent,
  type ReaderAppearanceMetric,
  type ReaderAppearanceSnapshot,
  type ReaderAppearanceStepDirection,
  type ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import type { ReaderAppearanceChange, ReaderAppearanceSaveState } from '../application/ReaderAppearanceStore';
import { ReaderChineseConversionGateway } from '../application/ReaderChineseConversionGateway';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import { readingGestureInset, type ReadingWindowLayoutInput } from '../application/ReadingMeasurementPipeline';
import { ReaderSettingsGateway } from '../application/ReaderSettingsGateway';
import { completeReaderWindowSettingsCommit } from '../application/ReaderWindowSettingsCommit';
import {
  createNativeReadingPaginationLayoutSignature,
  readerAppearanceChromeTone,
  readerAppearanceThemeStyle,
} from './ReaderAppearanceRenderStyle';
import {
  createDefaultReaderReadingLayout,
  ReaderReadingLayoutSnapshot,
} from './ReaderLayoutGeometry';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { ReadingSessionContext } from './ReadingSessionContext';

/** Owns viewport layout geometry, reader appearance/settings/window policy/brightness and Chinese conversion/replace reloads. */
export class ReaderViewportAndPrefsController {
  private readonly ctx: ReadingSessionContext;
  private appearanceGatewayValue: ReaderAppearanceGateway | undefined = undefined;
  private settingsGatewayValue: ReaderSettingsGateway | undefined = undefined;
  private cachedLayout: ReaderReadingLayoutSnapshot = createDefaultReaderReadingLayout();
  private hasLoadedAppearance: boolean = false;
  private hasLoadedSettings: boolean = false;
  private windowPolicyOwner: ReaderWindowPolicyOwner | undefined = undefined;
  private appearanceSaveUnsubscribe: (() => void) | undefined = undefined;
  private screenAwakeTimer: number = -1;
  private settingsMutationGeneration: number = 0;
  private screenLockObserved: boolean = false;
  private systemEventsAttached: boolean = false;
  private volumeKeyUnsubscribe: (() => void) | undefined = undefined;
  private screenLockUnsubscribe: (() => void) | undefined = undefined;
  private smartGestureUnsubscribe: (() => void) | undefined = undefined;
  private conversionLoaded: boolean = false;

  constructor(ctx: ReadingSessionContext) {
    this.ctx = ctx;
  }

  private appearanceGateway(): ReaderAppearanceGateway {
    if (this.appearanceGatewayValue === undefined) {
      this.appearanceGatewayValue = new ReaderAppearanceGateway(this.ctx.shared.replaceRuntime);
    }
    return this.appearanceGatewayValue;
  }

  private settingsGateway(): ReaderSettingsGateway {
    if (this.settingsGatewayValue === undefined) {
      this.settingsGatewayValue = new ReaderSettingsGateway(this.ctx.shared.replaceRuntime);
    }
    return this.settingsGatewayValue;
  }

  // ---- Viewport & Layout ----

  syncViewportOnMount(): void {
    this.admitInitialWindowGeometry();
    this.beginWindowPolicyOwnership(this.ctx.controllers.chapterSession.lifecycleGeneration());
    this.attachSystemEvents();
    this.bindAppearanceSaveRecovery(this.ctx.controllers.chapterSession.lifecycleGeneration());
  }

  admitInitialWindowGeometry(): void {
    const metrics = ReaderWindowCoordinator.metrics();
    const width = this.ctx.route.paneWidthHint() > 0 ? this.ctx.route.paneWidthHint() : metrics.windowRect.width;
    const height = this.ctx.route.paneHeightHint() > 0 ? this.ctx.route.paneHeightHint() : metrics.windowRect.height;
    if (width > 0 && height > 0) {
      this.ctx.renderState.chrome.viewportWidth = width;
      this.ctx.renderState.chrome.viewportHeight = height;
      this.refreshReadingLayoutSnapshot();
      this.ctx.controllers.pagination.measurementCoordinator.rememberWindowLayout(this.windowMetricsLayoutInput());
    }
  }

  updateViewportSize(width: number, height: number): void {
    this.admitReaderViewportSize(width, height, this.ctx.controllers.chapterSession.lifecycleGeneration());
  }

  admitReaderViewportSize(width: number, height: number, lifecycleToken: number): void {
    if (!this.ctx.controllers.chapterSession.mounted() ||
      lifecycleToken !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
      return;
    }
    if (width <= 0 || height <= 0) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.controllers.pageTurn.deferViewport(width, height);
      return;
    }
    const prevW = this.ctx.renderState.chrome.viewportWidth;
    const prevH = this.ctx.renderState.chrome.viewportHeight;
    if (prevW === width && prevH === height) return;
    this.ctx.renderState.chrome.viewportWidth = width;
    this.ctx.renderState.chrome.viewportHeight = height;
    this.refreshReadingLayoutSnapshot();
    this.ctx.controllers.pageTurn.invalidate(true, false, false);
    if (this.ctx.controllers.chapterSession.ready()) {
      this.ctx.controllers.pagination.reprojectChapter(this.ctx.controllers.chapterSession.activeChapterIndex());
    }
  }

  onExpandedLayoutChanged(): void {
    this.reflowAfterWindowGeometryChange();
  }

  onWindowMetricsChanged(): void {
    this.reflowAfterWindowGeometryChange();
  }

  reflowAfterWindowGeometryChange(): void {
    if (!this.ctx.controllers.chapterSession.mounted()) return;
    this.ctx.controllers.pagination.measurementCoordinator.reflowWindow({
      hasTurnInFlight: (): boolean => this.ctx.renderState.pageTurn.pageTurnSettlementActive,
      deferForTurn: (): void => this.ctx.controllers.pageTurn.deferWindowReflow(),
      windowLayout: (): ReadingWindowLayoutInput => this.windowMetricsLayoutInput(),
      applyChrome: (): void => {
        this.refreshReadingLayoutSnapshot();
        this.requestReaderWindowChrome();
      },
      invalidateTurn: (): void => this.ctx.controllers.pageTurn.invalidate(true, false, false),
      invalidatePagination: (): void => this.ctx.controllers.pagination.invalidateMeasurements(),
      hasMaterializedChapter: (): boolean => this.ctx.controllers.pagination.currentChapterMaybe() !== undefined,
      isCompleting: (): boolean => this.ctx.controllers.pagination.isMeasurementBusy(),
      deferMeasurement: (): void => this.ctx.controllers.pagination.measurementCoordinator.deferMeasurement(true),
      beginMeasurement: (): void => {
        const chapter = this.ctx.controllers.pagination.currentChapterMaybe();
        if (chapter !== undefined) {
          this.ctx.controllers.pagination.measureAndPublishFirstPage(
            chapter,
            this.ctx.controllers.pagination.visiblePageStartScalar(),
            0,
            this.ctx.route.chapterSelectionToken(),
            this.ctx.controllers.chapterSession.lifecycleGeneration(),
          );
        }
      },
    });
  }

  applyDeferredWindowReflow(): void {
    this.reflowAfterWindowGeometryChange();
  }

  applyDeferredWindowSettings(): void {
    this.commitReaderWindowSettings(this.settingsSnapshot());
  }

  viewportWidth(): number {
    if (this.ctx.renderState.chrome.viewportWidth > 0) return this.ctx.renderState.chrome.viewportWidth;
    if (this.ctx.route.paneWidthHint() > 0) return this.ctx.route.paneWidthHint();
    return ReaderWindowCoordinator.metrics().windowRect.width;
  }

  viewportHeight(): number {
    if (this.ctx.renderState.chrome.viewportHeight > 0) return this.ctx.renderState.chrome.viewportHeight;
    if (this.ctx.route.paneHeightHint() > 0) return this.ctx.route.paneHeightHint();
    return ReaderWindowCoordinator.metrics().windowRect.height;
  }

  hasMeasuredViewport(): boolean {
    return this.viewportWidth() > 0 && this.viewportHeight() > 0;
  }

  expandedLayout(): boolean {
    return this.ctx.route.expandedLayout();
  }

  reduceMotion(): boolean {
    return this.ctx.route.reduceMotion();
  }

  appearanceSnapshot(): ReaderAppearanceSnapshot {
    return this.ctx.renderState.chrome.appearanceSnapshot;
  }

  settingsSnapshot(): ReaderSettingsSnapshot {
    return this.ctx.renderState.chrome.readerSettingsSnapshot;
  }

  pageReadingAppearance(page: PhysicalReadingPage | undefined): ReaderAppearanceSnapshot {
    return page?.measuredAppearance ?? this.appearanceSnapshot();
  }

  layoutSnapshot(): ReaderReadingLayoutSnapshot {
    return this.refreshReadingLayoutSnapshot();
  }

  paginationLayoutSignature(): string {
    return createNativeReadingPaginationLayoutSignature(
      this.layoutSnapshot(),
      this.appearanceSnapshot(),
      false,
    );
  }

  private refreshReadingLayoutSnapshot(): ReaderReadingLayoutSnapshot {
    const metrics = ReaderWindowCoordinator.metrics();
    const width = this.viewportWidth();
    const height = this.viewportHeight();
    const settings = this.settingsSnapshot();
    const appearance = this.appearanceSnapshot();
    this.cachedLayout = this.ctx.shared.pageGeometry.readingLayout(
      width,
      height,
      metrics,
      this.ctx.route.expandedLayout(),
      settings,
      appearance.pageMarginOffset ?? 0,
      (): number => this.measureFooterBandHeight(),
      (): import('@ohos.arkui.UIContext').UIContext => this.ctx.route.uiContext(),
      (): string => this.ctx.renderState.chrome.pageChromeClockText,
    );
    return this.cachedLayout;
  }

  private measureFooterBandHeight(): number {
    return 24;
  }

  windowMetricsLayoutInput(): ReadingWindowLayoutInput {
    const settings = this.settingsSnapshot();
    return {
      layout: this.layoutSnapshot(),
      extendIntoCutout: settings.extendIntoCutout,
      hideNavigationBar: settings.hideNavigationBar === true,
    };
  }

  readerSystemGestureLeftInset(): number {
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(16, metrics.gestureInsets.left, metrics.navigationInsets.left);
  }

  readerSystemGestureRightInset(): number {
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(16, metrics.gestureInsets.right, metrics.navigationInsets.right);
  }

  readerSystemGestureBottomInset(): number {
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(24, metrics.gestureInsets.bottom, metrics.navigationInsets.bottom);
  }

  // ---- Appearance & Fonts ----

  async ensureAppearanceLoaded(): Promise<void> {
    if (this.hasLoadedAppearance) return;
    const loaded = await this.appearanceGateway().load();
    this.hasLoadedAppearance = true;
    this.admitAppearanceSnapshot(loaded);
  }

  async ensureSettingsLoaded(): Promise<void> {
    if (this.hasLoadedSettings) return;
    const loaded = await this.settingsGateway().load();
    this.hasLoadedSettings = true;
    this.publishLoadedReaderSettings(loaded);
  }

  onSharedAppearanceChanged(): void {
    const current = this.appearanceGateway().current();
    this.admitAppearanceSnapshot(current);
  }

  admitAppearanceSnapshot(snapshot: ReaderAppearanceSnapshot): void {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.controllers.pageTurn.deferAppearance(snapshot);
      return;
    }
    const copy = copyReaderAppearanceSnapshot(snapshot);
    this.ctx.renderState.chrome.appearanceSnapshot = copy;
    this.refreshReadingLayoutSnapshot();
    this.requestReaderWindowChrome();
    if (this.ctx.controllers.chapterSession.ready()) {
      this.ctx.controllers.pageTurn.invalidate(true, false, true);
      this.ctx.controllers.pagination.reprojectChapter(this.ctx.controllers.chapterSession.activeChapterIndex());
    }
  }

  applyAppearance(snapshot: ReaderAppearanceSnapshot): void {
    this.admitAppearanceSnapshot(snapshot);
  }

  appearanceFontOrder(): ReaderAppearanceFontSlot[] {
    return this.appearanceSnapshot().fontOrder.slice();
  }

  commitAppearanceFontOrder(order: ReaderAppearanceFontSlot[]): Promise<ReaderAppearanceSnapshot | undefined> {
    return this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceFontOrder(cur, order));
  }

  changeAppearanceTheme(theme: ReaderAppearanceTheme): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceTheme(cur, theme));
  }

  changeAppearanceDayTheme(theme: ReaderAppearanceTheme): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceDayTheme(cur, theme));
  }

  changeAppearanceNightTheme(theme: ReaderAppearanceTheme): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceNightTheme(cur, theme));
  }

  changeAppearanceFont(font: ReaderAppearanceFont): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceFont(cur, font));
  }

  importReaderCustomFont(): void {
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const guard = this.beginAppearanceMutation(lifecycle);
    void this.appearanceGateway().importCustomFont(this.ctx.route.uiContext().getFont(), guard)
      .then((commit): void => {
        if (commit === undefined || !guard()) return;
        this.admitAppearanceSnapshot(this.appearanceGateway().current());
        this.observeAppearanceSave(commit.saved, lifecycle);
      })
      .catch((error: Error): void => {
        this.showAppearanceFailure('字体导入失败', error);
      });
  }

  changeAppearanceIndent(indent: ReaderAppearanceIndent): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceIndent(cur, indent));
  }

  toggleAppearanceAlignment(current: ReaderAppearanceAlignment): void {
    const next: ReaderAppearanceAlignment = current === 'justify' ? 'start' : 'justify';
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceAlignment(cur, next));
  }

  stepAppearanceMetric(metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      stepReaderAppearanceMetric(cur, metric, direction));
  }

  private async commitAppearanceMutation(change: ReaderAppearanceChange): Promise<ReaderAppearanceSnapshot | undefined> {
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const guard = this.beginAppearanceMutation(lifecycle);
    try {
      const commit = await this.appearanceGateway().update(change, guard);
      if (commit === undefined || !guard()) return undefined;
      const snapshot = this.appearanceGateway().current();
      this.admitAppearanceSnapshot(snapshot);
      this.observeAppearanceSave(commit.saved, lifecycle);
      return snapshot;
    } catch (error) {
      this.showAppearanceFailure('外观设置保存失败', error as Error);
      return undefined;
    }
  }

  private beginAppearanceMutation(lifecycleToken: number): (cur?: ReaderAppearanceSnapshot) => boolean {
    return (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycleToken === this.ctx.controllers.chapterSession.lifecycleGeneration();
  }

  private observeAppearanceSave(saved: Promise<void>, lifecycleToken: number): void {
    void saved.then((): void => {
      this.refreshAppearanceSaveRecovery(lifecycleToken);
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Appearance save failed: %{public}s', errorMessageOf(error));
      this.refreshAppearanceSaveRecovery(lifecycleToken);
    });
  }

  bindAppearanceSaveRecovery(lifecycleToken: number): void {
    this.appearanceSaveUnsubscribe?.();
    this.appearanceSaveUnsubscribe = this.appearanceGateway().subscribeSaveState((state: ReaderAppearanceSaveState): void => {
      this.updateAppearanceSaveRecovery(state, lifecycleToken);
    });
  }

  refreshAppearanceSaveRecovery(lifecycleToken: number): void {
    this.updateAppearanceSaveRecovery(this.appearanceGateway().saveState(), lifecycleToken);
  }

  private updateAppearanceSaveRecovery(state: ReaderAppearanceSaveState, lifecycleToken: number): void {
    if (!this.ctx.controllers.chapterSession.mounted() ||
      lifecycleToken !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
      return;
    }
    this.ctx.renderState.overlay.appearanceSaveRecovery = {
      message: state.unconfirmed ? '外观设置尚未保存' : '',
      visible: state.unconfirmed,
      canRetry: state.canRetry,
      generation: this.ctx.renderState.overlay.appearanceSaveRecovery.generation + 1,
    };
    this.ctx.renderState.overlay.appearanceSaveRecoveryBusy = state.saving || state.retrying;
  }

  retryAppearanceSaveRecovery(_generation: number): void {
    const expected = this.appearanceGateway().currentRevision();
    void this.appearanceGateway().retrySave(expected).catch((error: Error): void => {
      this.showAppearanceFailure('外观重试保存失败', error);
    });
  }

  private showAppearanceFailure(message: string, error: Error): void {
    hilog.warn(0x5244, 'Reader', '%{public}s: %{public}s', message, errorMessageOf(error));
  }

  // ---- Reader Settings, Brightness, Window Policy, Smart Gestures & Keys ----

  private publishLoadedReaderSettings(snapshot: ReaderSettingsSnapshot): void {
    const copy = copyReaderSettingsSnapshot(snapshot);
    this.ctx.renderState.chrome.readerSettingsSnapshot = copy;
    this.applyLoadedSystemPreferences(copy);
  }

  applyLoadedSystemPreferences(snapshot: ReaderSettingsSnapshot = this.settingsSnapshot()): void {
    this.refreshReadingLayoutSnapshot();
    this.syncVolumeKeyPolicy(snapshot);
    this.rearmScreenAwake();
    this.updateSmartGestureMonitor();
    void this.applyReaderWindowPolicy(snapshot, this.shouldForceStatusBarVisible());
  }

  changeReaderSetting(key: ReaderSettingsToggleKey, value: boolean): void {
    const next = setReaderSettingsToggle(this.settingsSnapshot(), key, value);
    this.commitReaderWindowSettings(next);
  }

  changeReaderScreenDirection(direction: ReaderScreenDirection): void {
    const next = setReaderScreenDirection(this.settingsSnapshot(), direction);
    this.commitReaderWindowSettings(next);
  }

  changeWidePageLayout(value: ReaderWidePageLayout): void {
    const next = setReaderWidePageLayout(this.settingsSnapshot(), value);
    this.commitReaderWindowSettings(next);
  }

  changeReaderScreenTimeout(timeout: ReaderScreenTimeout): void {
    const next = setReaderScreenTimeout(this.settingsSnapshot(), timeout);
    this.commitReaderWindowSettings(next);
  }

  changeReaderPageTurnStyle(style: ReaderPageTurnStyle, _continuousSaved: boolean = false): void {
    const next = setReaderPageTurnStyle(this.settingsSnapshot(), style);
    this.commitReaderWindowSettings(next);
  }

  commitReaderWindowSettings(snapshot: ReaderSettingsSnapshot): void {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.controllers.pageTurn.deferWindowSettings(true);
      return;
    }
    const before = this.settingsSnapshot();
    const copy = copyReaderSettingsSnapshot(snapshot);
    this.ctx.renderState.chrome.readerSettingsSnapshot = copy;
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const generation = ++this.settingsMutationGeneration;
    const admitted = (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration() &&
      generation === this.settingsMutationGeneration;
    this.refreshReaderWindowLayout(before, copy);
    void completeReaderWindowSettingsCommit(before, copy, {
      current: admitted,
      applyPolicy: (next: ReaderSettingsSnapshot): Promise<void> => this.applyReaderWindowPolicy(next),
      acceptAppliedPolicy: (): void => {
        this.ctx.renderState.overlay.readerSettingsRecovery = {
          message: '',
          visible: false,
          canRetry: false,
          generation: this.ctx.renderState.overlay.readerSettingsRecovery.generation + 1,
        };
      },
      restorePreviousSettings: (): void => {
        this.ctx.renderState.chrome.readerSettingsSnapshot = copyReaderSettingsSnapshot(before);
        this.refreshReaderWindowLayout(copy, before);
      },
      save: (next: ReaderSettingsSnapshot): Promise<void> =>
        this.settingsGateway().update(next, false, admitted).then((): void => {}),
      notifySavePending: (error: Error): void => {
        this.ctx.renderState.overlay.readerSettingsRecovery = {
          message: errorMessageOf(error),
          visible: true,
          canRetry: true,
          generation: this.ctx.renderState.overlay.readerSettingsRecovery.generation + 1,
        };
      },
      notifyPolicyRestored: (error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Reader settings rollback warning: %{public}s', errorMessageOf(error));
      },
      finishPolicyRequest: (): void => {},
    });
  }

  private refreshReaderWindowLayout(before: ReaderSettingsSnapshot, after: ReaderSettingsSnapshot): void {
    this.applyLoadedSystemPreferences(after);
    const bodyLayoutChanged =
      before.navigationMode !== after.navigationMode ||
      before.widePageLayout !== after.widePageLayout ||
      before.extendIntoCutout !== after.extendIntoCutout ||
      before.hideNavigationBar !== after.hideNavigationBar ||
      before.hideStatusBar !== after.hideStatusBar;
    if (bodyLayoutChanged && this.ctx.controllers.chapterSession.ready()) {
      this.ctx.controllers.pageTurn.invalidate(true, false, true);
      this.ctx.controllers.pagination.reprojectChapter(this.ctx.controllers.chapterSession.activeChapterIndex());
    }
  }

  retryReaderSettingsRecovery(): void {
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const generation = ++this.settingsMutationGeneration;
    const admitted = (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration() &&
      generation === this.settingsMutationGeneration;
    this.ctx.renderState.overlay.readerSettingsRecoveryBusy = true;
    void this.settingsGateway().retryAccepted(admitted)
      .then((snapshot: ReaderSettingsSnapshot): void => {
        if (!admitted()) return;
        this.publishLoadedReaderSettings(snapshot);
        this.ctx.renderState.overlay.readerSettingsRecovery = {
          message: '',
          visible: false,
          canRetry: false,
          generation: this.ctx.renderState.overlay.readerSettingsRecovery.generation + 1,
        };
      })
      .catch((error: Error): void => {
        if (!admitted()) return;
        this.ctx.renderState.overlay.readerSettingsRecovery = {
          message: errorMessageOf(error),
          visible: true,
          canRetry: true,
          generation: this.ctx.renderState.overlay.readerSettingsRecovery.generation + 1,
        };
      })
      .finally((): void => {
        if (admitted()) this.ctx.renderState.overlay.readerSettingsRecoveryBusy = false;
      });
  }

  // ---- Window Policy & Overlay Chrome ----

  beginWindowPolicyOwnership(lifecycle: number): void {
    this.windowPolicyOwner = new ReaderWindowPolicyOwner((): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration());
  }

  releaseWindowPolicyOwnership(): void {
    if (this.windowPolicyOwner === undefined) return;
    void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner).catch((_error: Error): void => {
      // Window policy release on teardown is best-effort.
    });
    this.windowPolicyOwner = undefined;
  }

  requestReaderWindowChrome(): void {
    if (!this.ctx.controllers.chapterSession.mounted()) return;
    const activeTheme = this.appearanceSnapshot().activeTheme;
    const themeStyle = readerAppearanceThemeStyle(activeTheme);
    const tone = readerAppearanceChromeTone(activeTheme);
    const chromeStyle = new ReaderWindowChromeStyle(themeStyle.paperStart, tone, themeStyle.ink, activeTheme);
    if (this.shouldRequestOverlayChrome()) {
      ReaderWindowCoordinator.requestOverlayChrome(chromeStyle);
      return;
    }
    ReaderWindowCoordinator.requestReaderChrome(chromeStyle);
  }

  applyWindowPolicyForChromeOwner(): void {
    if (!this.ctx.controllers.chapterSession.mounted() || !this.ctx.route.isReaderIdentityCurrent()) return;
    const controlsPresented = this.ctx.controllers.playbackAndControl.controlMotionVisible() ||
      this.ctx.renderState.chrome.sessionControlClosing;
    this.ctx.renderState.chrome.windowControlsPresented = controlsPresented;
    this.syncVolumeKeyPolicy();
    AppStorage.setOrCreate<boolean>('readerTopInfoSuppressed',
      this.ctx.route.windowChromeActive() && controlsPresented);
    if (this.ctx.route.windowChromeActive() && this.ctx.route.appForeground()) {
      const stageFlying = this.ctx.controllers.auxiliarySession.sessionLaunchRenderWorkBlocked();
      void this.applyReaderWindowPolicy(this.settingsSnapshot(), controlsPresented || stageFlying)
        .catch((_error: Error): void => { /* Window policy update is best-effort on transition. */ });
      return;
    }
    if (this.windowPolicyOwner !== undefined) {
      void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner)
        .catch((_error: Error): void => { /* Window policy release is best-effort. */ });
    }
  }

  private shouldRequestOverlayChrome(): boolean {
    return this.ctx.controllers.playbackAndControl.controlVisible() ||
      this.ctx.route.windowChromeOverlayActive();
  }

  private shouldForceStatusBarVisible(): boolean {
    return this.ctx.controllers.playbackAndControl.controlVisible();
  }

  applyReaderWindowPolicy(
    snapshot: ReaderSettingsSnapshot = this.settingsSnapshot(),
    forceStatusBarVisible: boolean = this.shouldForceStatusBarVisible(),
  ): Promise<void> {
    const hideStatusBar = !forceStatusBarVisible && snapshot.hideStatusBar === true;
    const hideNavigationBar = !forceStatusBarVisible && snapshot.hideNavigationBar === true;
    const keepScreenOn = snapshot.screenTimeout === 'alwaysOn' || this.ctx.renderState.session.ttsKeepScreenOn;
    const policy = new ReaderWindowPolicy(
      snapshot.screenDirection,
      keepScreenOn,
      hideStatusBar,
      hideNavigationBar,
      snapshot.extendIntoCutout,
    );
    return ReaderWindowCoordinator.requestReaderWindowPolicy(policy, this.windowPolicyOwner)
      .catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Window policy update warning: %{public}s', errorMessageOf(error));
      });
  }

  rearmScreenAwake(): void {
    this.clearScreenAwakeTimer();
    const keepOn = this.settingsSnapshot().screenTimeout === 'alwaysOn' || this.ctx.renderState.session.ttsKeepScreenOn;
    void this.applyReaderWindowPolicy(this.settingsSnapshot(), this.shouldForceStatusBarVisible());
    if (!keepOn && this.settingsSnapshot().screenTimeout !== 'alwaysOn') {
      const minutes = this.settingsSnapshot().screenTimeout === 'oneMinute' ? 1
        : this.settingsSnapshot().screenTimeout === 'fiveMinutes' ? 5
        : this.settingsSnapshot().screenTimeout === 'tenMinutes' ? 10 : 0;
      if (minutes > 0) {
        this.screenAwakeTimer = setTimeout((): void => {
          this.screenAwakeTimer = -1;
        }, minutes * 60_000);
      }
    }
  }

  private clearScreenAwakeTimer(): void {
    if (this.screenAwakeTimer >= 0) {
      clearTimeout(this.screenAwakeTimer);
      this.screenAwakeTimer = -1;
    }
  }

  onAppForegroundChanged(): void {
    if (!this.ctx.controllers.chapterSession.mounted()) return;
    if (this.ctx.route.appForeground()) {
      this.ctx.shared.brightnessSession.refresh();
      this.rearmScreenAwake();
      this.requestReaderWindowChrome();
    } else {
      this.ctx.shared.brightnessSession.restore();
      this.ctx.controllers.pageTurn.backgroundBookmark();
    }
  }

  onWindowChromeActiveChanged(): void {
    this.requestReaderWindowChrome();
  }

  setBrightnessManual(percent: number): void {
    this.ctx.shared.brightnessSession.setManual(percent);
  }

  toggleBrightnessAutomatic(): void {
    this.ctx.shared.brightnessSession.toggleAutomatic();
  }

  attachSystemEvents(): void {
    if (this.systemEventsAttached) return;
    this.systemEventsAttached = true;
    this.updateSmartGestureMonitor();
  }

  retireSystemEvents(): void {
    if (!this.systemEventsAttached) return;
    this.systemEventsAttached = false;
    this.volumeKeyUnsubscribe?.();
    this.volumeKeyUnsubscribe = undefined;
    this.screenLockUnsubscribe?.();
    this.screenLockUnsubscribe = undefined;
    this.smartGestureUnsubscribe?.();
    this.smartGestureUnsubscribe = undefined;
  }

  syncVolumeKeyPolicy(_snapshot: ReaderSettingsSnapshot = this.settingsSnapshot()): void {
    // Volume-key interception delegates via shared runtime host when mounted.
  }

  updateSmartGestureMonitor(): void {
    const _settings = this.ctx.route.smartGestureSettings();
    if (!this.ctx.controllers.chapterSession.mounted()) return;
  }

  onVolumeKeyPageTurn(direction: ReaderPageTurnDirection): void {
    this.ctx.controllers.pageTurn.request(direction);
  }

  // ---- Chinese Conversion & Replace Mutation Reload ----

  resetConversionLoad(): void {
    this.conversionLoaded = false;
  }

  chineseConversionIdentity(): string {
    return `${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}`;
  }

  dispatchChineseConversionAction(mode: ReaderChineseConversionMode, _identity?: string): void {
    const opId = `${this.chineseConversionIdentity()}:${Date.now()}`;
    this.ctx.renderState.chrome.chineseConversionOperationId = opId;
    this.changeChineseConversionMode(mode, opId);
  }

  async loadChineseConversionMode(lifecycle: number): Promise<void> {
    if (this.conversionLoaded) return;
    const gateway = new ReaderChineseConversionGateway(this.ctx.shared.replaceRuntime as ReadingGatewayRuntime);
    try {
      const mode = await gateway.getMode((): boolean =>
        this.ctx.controllers.chapterSession.mounted() &&
        lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration());
      if (!this.ctx.controllers.chapterSession.mounted() ||
        lifecycle !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
        return;
      }
      this.conversionLoaded = true;
      this.ctx.renderState.chrome.chineseConversionMode = mode;
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Chinese conversion mode load failed: %{public}s', errorMessageOf(error));
    }
  }

  private changeChineseConversionMode(mode: ReaderChineseConversionMode, operationId: string): void {
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const gateway = new ReaderChineseConversionGateway(this.ctx.shared.replaceRuntime as ReadingGatewayRuntime);
    void gateway.putMode(mode, (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration() &&
      this.ctx.renderState.chrome.chineseConversionOperationId === operationId)
      .then((updated: ReaderChineseConversionMode): void => {
        if (!this.ctx.controllers.chapterSession.mounted() ||
          lifecycle !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
          return;
        }
        this.ctx.renderState.chrome.chineseConversionMode = updated;
        this.ctx.controllers.chapterSession.reloadCurrentChapter('conversion');
      })
      .catch((error: Error): void => {
        hilog.warn(0x5244, 'Reader', 'Chinese conversion save failed: %{public}s', errorMessageOf(error));
      });
  }

  async persistBeforeContentMutation(): Promise<() => boolean> {
    await this.ctx.controllers.pagination.awaitOrdinaryFirstPagePersistence();
    const lifecycle = this.ctx.controllers.chapterSession.lifecycleGeneration();
    const sourceId = this.ctx.route.sourceId();
    const bookId = this.ctx.route.bookId();
    return (): boolean =>
      this.ctx.controllers.chapterSession.mounted() &&
      lifecycle === this.ctx.controllers.chapterSession.lifecycleGeneration() &&
      this.ctx.controllers.chapterSession.isCurrentIdentity(sourceId, bookId);
  }

  reloadCurrentPageAfterReplacePersist(lifecycle: number, bookId: string): void {
    if (!this.ctx.controllers.chapterSession.mounted() ||
      lifecycle !== this.ctx.controllers.chapterSession.lifecycleGeneration() ||
      bookId !== this.ctx.route.bookId()) {
      return;
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.controllers.pageTurn.deferReplaceReload();
      return;
    }
    this.ctx.controllers.chapterSession.reloadCurrentChapter('replace');
  }

  applyPendingReplaceReload(): void {
    this.ctx.controllers.chapterSession.reloadCurrentChapter('deferred-replace');
  }

  reloadCurrentChapterAfterContentProjectionChange(lifecycle: number, chapterIndex: number): void {
    if (!this.ctx.controllers.chapterSession.mounted() ||
      lifecycle !== this.ctx.controllers.chapterSession.lifecycleGeneration()) {
      return;
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.ctx.controllers.pageTurn.deferContentProjection(chapterIndex);
      return;
    }
    this.ctx.controllers.chapterSession.reloadCurrentChapter('projection');
  }

  dispose(): void {
    this.clearScreenAwakeTimer();
    this.retireSystemEvents();
    this.appearanceSaveUnsubscribe?.();
    this.appearanceSaveUnsubscribe = undefined;
    this.releaseWindowPolicyOwnership();
    this.ctx.shared.brightnessSession.cancel();
  }
}
