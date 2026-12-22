import { hilog } from '@kit.PerformanceAnalysisKit';
import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderReadingSystemEventHost } from '../../../app/ReaderReadingSystemEventHost';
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
  readerPageTurnStyle,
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
import { prepareReaderFontFamily, readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import {
  releaseReaderTopInfoSuppressed,
  setReaderTopInfoSuppressed,
} from '../presentation/ReaderPageChromeModel';
import { ReaderAppearanceGateway } from '../application/ReaderAppearanceGateway';
import {
  copyReaderAppearanceSnapshot,
  sameReaderAppearanceFont,
  setReaderAppearanceAlignment,
  setReaderAppearanceFont,
  setReaderAppearanceFontOrder,
  setReaderAppearanceIndent,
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
import type { ReaderAppearanceChange, ReaderAppearanceCommit, ReaderAppearanceSaveState } from '../application/ReaderAppearanceStore';
import { commitReadingAppearance, loadReadingAppearance, ReadingAppearanceRevision } from '../application/ReadingAppearanceAdmission';
import {
  ReaderChineseConversionGateway,
  type ReaderChineseConversionJsonObject,
} from '../application/ReaderChineseConversionGateway';
import type { ReadingGatewayRuntime } from '../application/ReadingGatewayRuntime';
import { readingGestureInset, type ReadingWindowLayoutInput } from '../application/ReadingMeasurementPipeline';
import { ReaderSettingsGateway } from '../application/ReaderSettingsGateway';
import { HarmonySmartGestureHost } from '../application/ReadingPlatformBridge';
import { readerSmartGestureAction, type ReaderSmartGesture,
  type ReaderSmartGestureAction } from '../application/ReaderSmartGesturePolicy';
import { ReaderNativeAlertWindow } from '../../../ui/platform/ReaderNativeAlertWindow';
import { completeReaderWindowSettingsCommit } from '../application/ReaderWindowSettingsCommit';
import {
  classifyReaderAppearanceUpdate,
  readerAppearanceSnapshotFontFamily,
  readerAppearanceChromeTone,
  readerAppearanceThemeStyle,
} from './ReaderAppearanceRenderStyle';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import { readerControlContentLocation, readerControlHostVisible } from '../presentation/ReaderControlState';
import { readerStatusBarTemporarilyVisible } from '../presentation/ReaderPagePresentationModels';
import type { ReaderViewportInputs } from './ReadingSessionContext';

export interface ReaderViewportEffects {
  readonly rememberWindowLayout: (layout: ReadingWindowLayoutInput) => void;
  readonly reflowWindow: (layout: () => ReadingWindowLayoutInput, applyChrome: () => void, scalar: number) => void;
  readonly reprojectChapter: (scalar: number) => void;
  readonly deferViewport: (width: number, height: number) => void;
  readonly invalidateTurn: (preserveTtsFollow: boolean) => void;
  readonly deferAppearance: (snapshot: ReaderAppearanceSnapshot) => void;
  readonly refreshPageAppearance: () => void;
  readonly settleContinuousProgress: () => Promise<void>;
  readonly deferWindowSettings: () => void;
  readonly resumeAutomaticPlayback: () => void;
  readonly retireNavigationPlayback: () => void;
  readonly stopTtsOnScreenOff: () => void;
  readonly pauseAutomaticForScreenLock: () => void;
  readonly observePrefetchActivity: () => void;
  readonly dispatchSmartGesture: (action: ReaderSmartGestureAction) => void;
  readonly requestPageTurn: (direction: ReaderPageTurnDirection) => void;
  readonly onConversionChanged: () => void;
  readonly awaitOrdinaryFirstPagePersistence: () => Promise<void>;
  readonly deferReplaceReload: () => void;
  readonly reloadCurrentChapter: (reason: string) => void;
  readonly reconcileLaunchLayout?: () => void;
}

/** Owns viewport layout geometry, reader appearance/settings/window policy/brightness and Chinese conversion/replace reloads. */
export class ReaderViewportAndPrefsController {
  private readonly ctx: ReaderViewportInputs;
  private readonly effects: ReaderViewportEffects;
  private appearanceGatewayValue: ReaderAppearanceGateway | undefined = undefined;
  private settingsGatewayValue: ReaderSettingsGateway | undefined = undefined;
  private hasLoadedAppearance: boolean = false;
  private hasLoadedSettings: boolean = false;
  private windowPolicyOwner: ReaderWindowPolicyOwner | undefined = undefined;
  private appearanceSaveUnsubscribe: (() => void) | undefined = undefined;
  private screenAwakeTimer: number = -1;
  private screenAwakeLease: boolean = false;
  private settingsMutationGeneration: number = 0;
  private windowPolicyGeneration: number = 0;
  private appearanceGeneration: number = 0;
  private readonly appearanceRevision: ReadingAppearanceRevision = new ReadingAppearanceRevision();
  private pageStyleChangeGeneration: number = 0;
  private conversionMutationGeneration: number = 0;
  private systemEvents: ReaderReadingSystemEventHost | undefined = undefined;
  private readonly smartGesture: HarmonySmartGestureHost = new HarmonySmartGestureHost();
  private deferredWindowSettings: ReaderSettingsSnapshot | undefined = undefined;
  private conversionLoaded: boolean = false;
  private continuousAnchorSampler: (() => void) | undefined = undefined;
  private continuousAnchorSamplerToken: object | undefined = undefined;

  constructor(ctx: ReaderViewportInputs, effects: ReaderViewportEffects) {
    this.ctx = ctx;
    this.effects = effects;
  }

  bindContinuousAnchorSampler(sample: (() => void) | undefined, mountToken?: object): void {
    if (sample === undefined) {
      if (mountToken !== undefined && this.continuousAnchorSamplerToken !== undefined &&
        this.continuousAnchorSamplerToken !== mountToken) {
        return;
      }
      this.continuousAnchorSampler = undefined;
      this.continuousAnchorSamplerToken = undefined;
      return;
    }
    this.continuousAnchorSampler = sample;
    this.continuousAnchorSamplerToken = mountToken;
  }

  sampleContinuousAnchor(): void {
    if (this.continuousAnchorSampler !== undefined) this.continuousAnchorSampler();
  }

  private appearanceGateway(): ReaderAppearanceGateway {
    if (this.appearanceGatewayValue === undefined) {
      this.appearanceGatewayValue = new ReaderAppearanceGateway(this.ctx.shared.replaceRuntime,
        (revision: number): void => this.appearanceRevision.acceptLocal(revision));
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
    this.beginWindowPolicyOwnership(this.ctx.renderState.published.lifecycleGeneration);
    this.attachSystemEvents();
    this.bindAppearanceSaveRecovery(this.ctx.renderState.published.lifecycleGeneration);
  }

  admitInitialWindowGeometry(): void {
    const metrics = ReaderWindowCoordinator.metrics();
    const width = this.ctx.route.paneWidthHint() > 0 ? this.ctx.route.paneWidthHint() : metrics.windowRect.width;
    const height = this.ctx.route.paneHeightHint() > 0 ? this.ctx.route.paneHeightHint() : metrics.windowRect.height;
    if (width > 0 && height > 0) {
      this.ctx.renderState.chrome.viewportWidth = width;
      this.ctx.renderState.chrome.viewportHeight = height;
      this.layoutSnapshot();
      this.effects.rememberWindowLayout(this.windowMetricsLayoutInput());
    }
  }

  updateViewportSize(width: number, height: number): void {
    if (!this.ctx.renderState.published.mounted || width <= 0 || height <= 0) return;
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.effects.deferViewport(width, height);
      return;
    }
    const prevW = this.ctx.renderState.chrome.viewportWidth;
    const prevH = this.ctx.renderState.chrome.viewportHeight;
    if (prevW === width && prevH === height) return;
    this.ctx.renderState.chrome.viewportWidth = width;
    this.ctx.renderState.chrome.viewportHeight = height;
    this.reflowAfterWindowGeometryChange();
  }

  reflowAfterWindowGeometryChange(): void {
    const published = this.ctx.renderState.published;
    if (!published.mounted || published.exiting) return;
    this.effects.reflowWindow(
      (): ReadingWindowLayoutInput => this.windowMetricsLayoutInput(),
      (): void => this.requestReaderWindowChrome(),
      this.visibleScalar(),
    );
    this.effects.reconcileLaunchLayout?.();
  }

  private visibleScalar(): number {
    const render = this.ctx.renderState;
    if (render.continuousActive()) {
      this.sampleContinuousAnchor();
      return render.published.continuousVisibleScalar;
    }
    return render.published.currentPage?.startScalar ?? 0;
  }

  applyDeferredWindowSettings(): void {
    const requested = this.deferredWindowSettings;
    this.deferredWindowSettings = undefined;
    if (requested !== undefined) this.commitReaderWindowSettings(requested);
  }

  viewportWidth(): number {
    return this.ctx.shared.pageGeometry.sessionViewportWidth(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
  }

  viewportHeight(): number {
    return this.ctx.shared.pageGeometry.sessionViewportHeight(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
  }

  appearanceSnapshot(): ReaderAppearanceSnapshot {
    return this.ctx.renderState.chrome.appearanceSnapshot;
  }

  settingsSnapshot(): ReaderSettingsSnapshot {
    return this.ctx.renderState.chrome.readerSettingsSnapshot;
  }

  layoutSnapshot(): ReaderReadingLayoutSnapshot {
    return this.ctx.shared.pageGeometry.sessionLayout(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
  }

  paginationLayoutSignature(): string {
    return this.ctx.shared.pageGeometry.sessionPaginationLayoutSignature(this.ctx.renderState.chrome, this.ctx.route, ReaderWindowCoordinator.metrics());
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

  admitCachedEntryPreferences(): boolean {
    const settings = this.settingsGateway().current();
    if (settings === undefined) return false;
    let appearance: ReaderAppearanceSnapshot;
    try { appearance = this.appearanceGateway().current(); }
    catch (_) { return false; }
    if (!readerFontFamilyReady(readerAppearanceSnapshotFontFamily(appearance))) return false;
    this.hasLoadedAppearance = true;
    this.hasLoadedSettings = true;
    this.admitAppearanceSnapshot(appearance);
    this.publishLoadedReaderSettings(settings);
    return true;
  }

  entryFontReady(): boolean {
    return this.hasLoadedAppearance && readerFontFamilyReady(readerAppearanceSnapshotFontFamily(this.appearanceSnapshot()));
  }

  async ensureAppearanceLoaded(): Promise<void> {
    if (this.hasLoadedAppearance) return;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const current = this.beginAppearanceMutation(lifecycle);
    await loadReadingAppearance(this.appearanceGateway(), (): void => this.refreshAppearanceSaveRecovery(lifecycle), {
      current,
      prepareFont: (snapshot: ReaderAppearanceSnapshot): Promise<void> =>
        prepareReaderFontFamily(readerAppearanceSnapshotFontFamily(snapshot)),
      registerCustomFont: (snapshot: ReaderAppearanceSnapshot): Promise<boolean> =>
        this.appearanceGateway().registerCustomFont(this.ctx.route.uiContext().getFont(), snapshot),
      admit: (snapshot: ReaderAppearanceSnapshot): void => {
        this.hasLoadedAppearance = true;
        this.admitAppearanceSnapshot(snapshot);
      },
      observeSave: (saved: Promise<void>): void => this.observeAppearanceSave(saved, lifecycle),
      loadFailed: (error: Error): void => {
        this.showAppearanceFailure('外观设置读取失败，已使用系统字体', error);
        this.hasLoadedAppearance = true;
        this.admitAppearanceSnapshot(setReaderAppearanceFont(this.appearanceSnapshot(), 'system'));
      },
    });
  }

  async ensureSettingsLoaded(): Promise<void> {
    if (this.hasLoadedSettings) return;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const generation = ++this.settingsMutationGeneration;
    const loaded = await this.settingsGateway().load();
    if (!this.ctx.renderState.published.mounted ||
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration ||
      generation !== this.settingsMutationGeneration) {
      return;
    }
    this.hasLoadedSettings = true;
    this.publishLoadedReaderSettings(loaded);
  }

  onSharedAppearanceChanged(revision: number): void {
    if (!this.ctx.renderState.published.mounted || !this.appearanceRevision.shouldReload(revision)) return;
    this.hasLoadedAppearance = false;
    void this.ensureAppearanceLoaded();
  }

  admitAppearanceSnapshot(snapshot: ReaderAppearanceSnapshot): void {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.effects.deferAppearance(snapshot);
      return;
    }
    const copy = copyReaderAppearanceSnapshot(snapshot);
    const update = classifyReaderAppearanceUpdate(this.appearanceSnapshot(), copy);
    this.ctx.renderState.chrome.appearanceSnapshot = copy;
    if (update === 'layout') this.layoutSnapshot();
    this.requestReaderWindowChrome();
    this.effects.reconcileLaunchLayout?.();
    if (update === 'layout') {
      this.effects.invalidateTurn(true);
      this.effects.reprojectChapter(this.visibleScalar());
    } else if (update === 'palette' && this.ctx.renderState.published.ready) {
      this.effects.refreshPageAppearance();
    }
  }

  commitAppearanceFontOrder(order: ReaderAppearanceFontSlot[]): Promise<ReaderAppearanceSnapshot | undefined> {
    return this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceFontOrder(cur, order));
  }

  changeAppearanceTheme(theme: ReaderAppearanceTheme): void {
    void this.commitAppearanceRunner((current: () => boolean): Promise<ReaderAppearanceCommit> =>
      this.appearanceGateway().selectReaderTheme(theme, current));
  }

  changeAppearanceDayTheme(theme: ReaderAppearanceTheme): void {
    if (readerThemeDefinition(theme).scheme === 'day') {
      this.changeAppearanceDefaultTheme(theme);
    }
  }

  changeAppearanceNightTheme(theme: ReaderAppearanceTheme): void {
    if (readerThemeDefinition(theme).scheme === 'night') {
      this.changeAppearanceDefaultTheme(theme);
    }
  }

  private changeAppearanceDefaultTheme(theme: ReaderAppearanceTheme): void {
    void this.commitAppearanceRunner((current: () => boolean): Promise<ReaderAppearanceCommit> =>
      this.appearanceGateway().selectReaderDefaultTheme(theme, current));
  }

  changeAppearanceFont(font: ReaderAppearanceFont): void {
    if (font === 'custom') {
      const snapshot = this.appearanceGateway().current();
      const current = this.beginAppearanceMutation(this.ctx.renderState.published.lifecycleGeneration);
      void this.appearanceGateway().registerCustomFont(this.ctx.route.uiContext().getFont(), snapshot)
        .then(async (registered: boolean): Promise<void> => {
          if (!current() || !sameReaderAppearanceFont(snapshot, this.appearanceGateway().current())) return;
          if (!registered || snapshot.customFont === undefined) throw new Error('CUSTOM_FONT_UNAVAILABLE');
          await this.commitAppearanceMutation((value: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
            setReaderAppearanceFont(value, 'custom'));
        }).catch((error: Error): void => {
          if (current()) this.showAppearanceFailure('字体文件不可用，请重新导入', error);
        });
      return;
    }
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceFont(cur, font));
  }

  importReaderCustomFont(): void {
    void this.commitAppearanceRunner((current: () => boolean): Promise<ReaderAppearanceCommit | undefined> =>
      this.appearanceGateway().importCustomFont(this.ctx.route.uiContext().getFont(), current), '字体导入失败');
  }

  changeAppearanceIndent(indent: ReaderAppearanceIndent): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceIndent(cur, indent));
  }

  toggleAppearanceAlignment(_current: ReaderAppearanceAlignment): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      setReaderAppearanceAlignment(cur, cur.alignment === 'start' ? 'justify' : 'start'));
  }

  stepAppearanceMetric(metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection): void {
    void this.commitAppearanceMutation((cur: ReaderAppearanceSnapshot): ReaderAppearanceSnapshot =>
      stepReaderAppearanceMetric(cur, metric, direction));
  }

  private async commitAppearanceMutation(change: ReaderAppearanceChange): Promise<ReaderAppearanceSnapshot | undefined> {
    const gateway = this.appearanceGateway();
    return this.commitAppearanceRunner(async (current: () => boolean): Promise<ReaderAppearanceCommit | undefined> => {
      await gateway.prepareThemeChange();
      return current() ? gateway.update(change, current) : undefined;
    });
  }

  private async commitAppearanceRunner(
    commitChange: (current: () => boolean) => Promise<ReaderAppearanceCommit | undefined>,
    failureMessage: string = '外观设置暂时无法修改，请重试',
  ): Promise<ReaderAppearanceSnapshot | undefined> {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const guard = this.beginAppearanceMutation(lifecycle);
    const gateway = this.appearanceGateway();
    return commitReadingAppearance(gateway, commitChange, {
      inputCurrent: guard,
      acceptedCurrent: (revision: number): boolean => this.isAppearanceSessionCurrent(lifecycle) &&
        gateway.currentRevision() === revision,
      prepareFont: (snapshot: ReaderAppearanceSnapshot): Promise<void> =>
        prepareReaderFontFamily(readerAppearanceSnapshotFontFamily(snapshot)),
      admit: (snapshot: ReaderAppearanceSnapshot): void => {
        this.hasLoadedAppearance = true;
        this.admitAppearanceSnapshot(snapshot);
      },
      observeSave: (saved: Promise<void>): void => this.observeAppearanceSave(saved, lifecycle),
      mutationFailed: (error: Error): void => this.showAppearanceFailure(failureMessage, error),
    });
  }

  private beginAppearanceMutation(lifecycleToken: number): () => boolean {
    this.appearanceGeneration = this.appearanceGeneration >= Number.MAX_SAFE_INTEGER ?
      1 : this.appearanceGeneration + 1;
    const generation = this.appearanceGeneration;
    return (): boolean => this.isAppearanceSessionCurrent(lifecycleToken) && generation === this.appearanceGeneration;
  }

  private isAppearanceSessionCurrent(lifecycle: number): boolean {
    const session = this.ctx.renderState.published;
    return session.mounted && !session.exiting && lifecycle === session.lifecycleGeneration;
  }

  private observeAppearanceSave(saved: Promise<void>, lifecycleToken: number): void {
    void saved.then((): void => {
      this.refreshAppearanceSaveRecovery(lifecycleToken);
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Appearance save failed: %{private}s', errorMessageOf(error));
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
    if (!this.ctx.renderState.published.mounted ||
      lifecycleToken !== this.ctx.renderState.published.lifecycleGeneration) {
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

  retryAppearanceSaveRecovery(generation: number): void {
    const view = this.ctx.renderState.overlay.appearanceSaveRecovery;
    if (!view.visible || !view.canRetry || generation !== view.generation) return;
    const expected = this.appearanceGateway().currentRevision();
    void this.appearanceGateway().retrySave(expected).catch((error: Error): void => {
      this.showAppearanceFailure('外观重试保存失败', error);
    });
  }

  private showAppearanceFailure(message: string, error: Error): void {
    hilog.warn(0x5244, 'Reader', '%{public}s: %{private}s', message, errorMessageOf(error));
    try {
      const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
      this.ctx.shared.transientFeedback.show((): UIContext => this.ctx.route.uiContext(), { message }, (): boolean =>
        this.ctx.renderState.published.mounted &&
        lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
        this.ctx.route.appForeground() &&
        this.ctx.route.windowChromeActive());
    } catch (toastError) {
      hilog.warn(0x5244, 'Reader', 'Appearance failure toast warning: %{private}s', errorMessageOf(toastError as Error));
    }
  }

  // ---- Reader Settings, Brightness, Window Policy, Smart Gestures & Keys ----

  private publishLoadedReaderSettings(snapshot: ReaderSettingsSnapshot): void {
    const copy = copyReaderSettingsSnapshot(snapshot);
    this.ctx.renderState.chrome.readerSettingsSnapshot = copy;
    this.syncSystemPreferences(copy);
    this.applyWindowPolicyForChromeOwner();
  }

  private syncSystemPreferences(snapshot: ReaderSettingsSnapshot): void {
    this.layoutSnapshot();
    this.syncVolumeKeyPolicy(snapshot);
    this.updateScreenAwakeLease(snapshot);
    this.systemEvents?.setScreenOffHandler(snapshot.stopTtsOnScreenOff ?
      (): void => this.effects.stopTtsOnScreenOff() : undefined);
    this.updateSmartGestureMonitor();
  }

  changeReaderSetting(key: ReaderSettingsToggleKey, value: boolean): void {
    const next = setReaderSettingsToggle(this.deferredWindowSettings ?? this.settingsSnapshot(), key, value);
    this.commitReaderWindowSettings(next);
  }

  changeReaderScreenDirection(direction: ReaderScreenDirection): void {
    const next = setReaderScreenDirection(this.deferredWindowSettings ?? this.settingsSnapshot(), direction);
    this.commitReaderWindowSettings(next);
  }

  changeWidePageLayout(value: ReaderWidePageLayout): void {
    const next = setReaderWidePageLayout(this.deferredWindowSettings ?? this.settingsSnapshot(), value);
    this.commitReaderWindowSettings(next);
  }

  changeReaderScreenTimeout(timeout: ReaderScreenTimeout): void {
    const next = setReaderScreenTimeout(this.deferredWindowSettings ?? this.settingsSnapshot(), timeout);
    this.commitReaderWindowSettings(next);
  }

  changeReaderPageTurnStyle(style: ReaderPageTurnStyle, continuousSaved: boolean = false): void {
    const changeGeneration = ++this.pageStyleChangeGeneration;
    const currentSettings = this.deferredWindowSettings ?? this.settingsSnapshot();
    if (!continuousSaved && currentSettings.navigationMode === 'continuous' && style !== 'scroll') {
      const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
      this.sampleContinuousAnchor();
      void this.effects.settleContinuousProgress().then((): void => {
        if (changeGeneration !== this.pageStyleChangeGeneration ||
          !this.ctx.renderState.published.mounted ||
          lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
          return;
        }
        this.changeReaderPageTurnStyle(style, true);
      }).catch((error: Error): void => {
        if (changeGeneration !== this.pageStyleChangeGeneration ||
          !this.ctx.renderState.published.mounted ||
          lifecycle !== this.ctx.renderState.published.lifecycleGeneration) {
          return;
        }
        hilog.warn(0x5244, 'Reader', 'Continuous pre-switch save failed: %{private}s', errorMessageOf(error));
        try {
          this.ctx.shared.transientFeedback.show((): UIContext => this.ctx.route.uiContext(), {
            message: '进度保存失败，请重试切换翻页效果',
          }, (): boolean => changeGeneration === this.pageStyleChangeGeneration &&
            this.ctx.renderState.published.mounted &&
            lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
            this.ctx.route.appForeground() && this.ctx.route.windowChromeActive());
        } catch (toastError) {
          hilog.warn(0x5244, 'Reader', 'Page style toast warning: %{private}s', errorMessageOf(toastError as Error));
        }
      });
      return;
    }
    const previous = currentSettings;
    const next = setReaderPageTurnStyle(currentSettings, style);
    if (readerPageTurnStyle(next) !== readerPageTurnStyle(previous) && style === 'simulation') {
      this.ctx.renderState.pageTurn.bookTurnRuntimeFailed = false;
    }
    this.commitReaderWindowSettings(next);
  }

  commitReaderWindowSettings(snapshot: ReaderSettingsSnapshot): void {
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.deferredWindowSettings = copyReaderSettingsSnapshot(snapshot);
      this.effects.deferWindowSettings();
      return;
    }
    const before = this.settingsSnapshot();
    const visibleScalar = this.visibleScalar();
    const copy = copyReaderSettingsSnapshot(snapshot);
    this.ctx.renderState.chrome.readerSettingsSnapshot = copy;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const generation = ++this.settingsMutationGeneration;
    this.windowPolicyGeneration = generation;
    this.ctx.renderState.chrome.readerWindowPolicyPending = true;
    const admitted = (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      generation === this.settingsMutationGeneration;
    this.refreshReaderWindowLayout(before, copy, visibleScalar);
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
        const rollbackScalar = this.visibleScalar();
        this.ctx.renderState.chrome.readerSettingsSnapshot = copyReaderSettingsSnapshot(before);
        this.refreshReaderWindowLayout(copy, before, rollbackScalar);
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
        hilog.warn(0x5244, 'Reader', 'Reader settings rollback warning: %{private}s', errorMessageOf(error));
      },
      finishPolicyRequest: (): void => {
        if (this.windowPolicyGeneration !== generation) return;
        this.ctx.renderState.chrome.readerWindowPolicyPending = false;
        if (admitted()) this.effects.resumeAutomaticPlayback();
      },
    });
  }

  private refreshReaderWindowLayout(before: ReaderSettingsSnapshot, after: ReaderSettingsSnapshot, scalar: number): void {
    if (before.navigationMode !== after.navigationMode) this.effects.retireNavigationPlayback();
    this.syncSystemPreferences(after);
    const bodyLayoutChanged =
      before.navigationMode !== after.navigationMode ||
      before.widePageLayout !== after.widePageLayout ||
      before.extendIntoCutout !== after.extendIntoCutout ||
      before.hideNavigationBar !== after.hideNavigationBar ||
      before.hideStatusBar !== after.hideStatusBar;
    if (bodyLayoutChanged && this.ctx.renderState.published.ready) {
      this.effects.invalidateTurn(true);
      this.effects.reprojectChapter(scalar);
    }
  }

  retryReaderSettingsRecovery(): void {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const generation = ++this.settingsMutationGeneration;
    const admitted = (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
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
      this.ctx.renderState.published.mounted &&
      !this.ctx.renderState.published.exiting &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration && this.ctx.route.isReaderIdentityCurrent() &&
      this.ctx.route.appForeground() && this.ctx.route.windowChromeActive());
  }

  releaseWindowPolicyOwnership(): void {
    if (this.windowPolicyOwner === undefined) return;
    void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner).catch((_error: Error): void => {
      // Window policy release on teardown is best-effort.
    });
    this.windowPolicyOwner = undefined;
  }

  requestReaderWindowChrome(): void {
    if (!this.ctx.renderState.published.mounted ||
      this.ctx.renderState.published.exiting ||
      !this.ctx.route.isReaderIdentityCurrent() ||
      !this.ctx.route.windowChromeActive()) {
      return;
    }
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
    if (!this.ctx.renderState.published.mounted || !this.ctx.route.isReaderIdentityCurrent()) return;
    const wasPresented = this.ctx.renderState.chrome.windowControlsPresented;
    const visualSession = this.ctx.shared.controlDirectory.visualSession();
    const controlsPresented = readerControlHostVisible(visualSession) ||
      this.ctx.renderState.chrome.sessionControlClosing;
    this.ctx.renderState.chrome.windowControlsPresented = controlsPresented;
    if (wasPresented && !controlsPresented) {
      this.requestReaderWindowChrome();
    }
    this.syncVolumeKeyPolicy();
    const statusBarTemporarilyVisible = readerStatusBarTemporarilyVisible({
      controlSession: visualSession,
      sessionControlClosing: this.ctx.renderState.chrome.sessionControlClosing,
      launchRenderWorkBlocked: this.ctx.renderState.overlay.launchRenderWorkBlocked(),
      windowControlsPresented: controlsPresented,
    });
    if (this.ctx.route.windowChromeActive()) {
      setReaderTopInfoSuppressed(statusBarTemporarilyVisible, this, true);
    } else {
      releaseReaderTopInfoSuppressed(this);
    }
    if (this.ctx.route.windowChromeActive() && this.ctx.route.appForeground()) {
      void this.applyReaderWindowPolicy(this.settingsSnapshot(), statusBarTemporarilyVisible)
        .catch((_error: Error): void => { /* Window policy update is best-effort on transition. */ });
      return;
    }
    if (this.windowPolicyOwner !== undefined) {
      void ReaderWindowCoordinator.requestAppWindowPolicy(this.windowPolicyOwner)
        .catch((_error: Error): void => { /* Window policy release is best-effort. */ });
    }
  }

  private shouldRequestOverlayChrome(): boolean {
    return readerControlHostVisible(this.ctx.renderState.chrome.controlSession) ||
      this.ctx.route.windowChromeOverlayActive();
  }

  private shouldForceStatusBarVisible(): boolean {
    return readerStatusBarTemporarilyVisible({
      controlSession: this.ctx.shared.controlDirectory.visualSession(),
      sessionControlClosing: this.ctx.renderState.chrome.sessionControlClosing,
      launchRenderWorkBlocked: this.ctx.renderState.overlay.launchRenderWorkBlocked(),
      windowControlsPresented: this.ctx.renderState.chrome.windowControlsPresented,
    });
  }

  applyReaderWindowPolicy(
    snapshot: ReaderSettingsSnapshot = this.settingsSnapshot(),
    forceStatusBarVisible: boolean = this.shouldForceStatusBarVisible(),
  ): Promise<void> {
    if (this.windowPolicyOwner === undefined || !this.ctx.route.windowChromeActive() || !this.ctx.route.appForeground()) {
      return Promise.resolve();
    }
    const hideStatusBar = !forceStatusBarVisible && snapshot.hideStatusBar === true;
    const hideNavigationBar = !forceStatusBarVisible && snapshot.hideNavigationBar === true;
    const keepScreenOn = this.screenAwakeLease || this.ttsKeepsScreenOn();
    const policy = new ReaderWindowPolicy(
      snapshot.screenDirection,
      keepScreenOn,
      hideStatusBar,
      hideNavigationBar,
      snapshot.extendIntoCutout,
      !this.ctx.route.expandedLayout() && !ReaderWindowCoordinator.isTabletDevice() ? 'local' : 'system',
    );
    return ReaderWindowCoordinator.requestReaderWindowPolicy(policy, this.windowPolicyOwner);
  }

  rearmScreenAwake(): void {
    this.updateScreenAwakeLease(this.settingsSnapshot());
    this.refreshTtsWindowPolicy();
  }

  refreshTtsWindowPolicy(): void {
    void this.applyReaderWindowPolicy().catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'Window policy update warning: %{private}s', errorMessageOf(error));
    });
  }

  syncControlWindowChrome(syncVolumeKey: boolean = false): void {
    this.requestReaderWindowChrome();
    this.refreshTtsWindowPolicy();
    if (syncVolumeKey) this.syncVolumeKeyPolicy();
  }

  private ttsKeepsScreenOn(): boolean {
    const state = this.ctx.renderState.session;
    const status = state.ttsState.status;
    return state.ttsKeepScreenOn && !this.ctx.renderState.published.screenLocked &&
      (status === 'playing' || status === 'preparing' || status === 'resuming');
  }

  private updateScreenAwakeLease(snapshot: ReaderSettingsSnapshot): void {
    this.clearScreenAwakeTimer();
    const timeout = snapshot.screenTimeout;
    this.screenAwakeLease = this.ctx.renderState.published.mounted && !this.ctx.renderState.published.exiting &&
      this.ctx.route.appForeground() && this.ctx.route.windowChromeActive() && !this.ctx.renderState.published.screenLocked && timeout !== 'system';
    if (!this.screenAwakeLease || timeout === 'alwaysOn') return;
    const minutes = timeout === 'oneMinute' ? 1 : timeout === 'fiveMinutes' ? 5 : 10;
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    this.screenAwakeTimer = setTimeout((): void => {
      if (lifecycle !== this.ctx.renderState.published.lifecycleGeneration) return;
      this.screenAwakeTimer = -1;
      this.screenAwakeLease = false;
      this.refreshTtsWindowPolicy();
    }, minutes * 60_000);
  }

  private clearScreenAwakeTimer(): void {
    if (this.screenAwakeTimer >= 0) {
      clearTimeout(this.screenAwakeTimer);
      this.screenAwakeTimer = -1;
    }
  }

  syncForegroundSystemPreferences(): void {
    this.rearmScreenAwake();
    this.syncVolumeKeyPolicy();
    this.updateSmartGestureMonitor();
    this.applyWindowPolicyForChromeOwner();
  }

  onWindowChromeActiveChanged(): void {
    this.requestReaderWindowChrome();
    this.rearmScreenAwake();
    this.updateSmartGestureMonitor();
    this.applyWindowPolicyForChromeOwner();
    if (!this.ctx.route.windowChromeActive()) {
      this.ctx.shared.brightnessSession.restore();
    } else if (this.ctx.route.appForeground() && this.ctx.renderState.published.mounted &&
      !this.ctx.renderState.published.exiting) {
      this.ctx.shared.brightnessSession.refresh();
    }
  }

  attachSystemEvents(): void {
    if (this.systemEvents !== undefined) return;
    const host = new ReaderReadingSystemEventHost();
    this.systemEvents = host;
    host.setScreenLockHandler((locked: boolean): void => {
      if (this.systemEvents !== host) return;
      this.ctx.renderState.published.screenLocked = locked;
      if (locked) this.effects.pauseAutomaticForScreenLock();
      this.rearmScreenAwake();
      this.syncVolumeKeyPolicy();
      this.effects.observePrefetchActivity();
    });
    this.syncSystemPreferences(this.settingsSnapshot());
    this.updateSmartGestureMonitor();
  }

  retireSystemEvents(): void {
    this.systemEvents?.dispose();
    this.systemEvents = undefined;
    this.smartGesture.detach();
    this.ctx.renderState.published.screenLocked = false;
    this.screenAwakeLease = false;
    this.clearScreenAwakeTimer();
  }

  syncVolumeKeyPolicy(snapshot: ReaderSettingsSnapshot = this.settingsSnapshot()): void {
    const available = snapshot.volumeKeysTurnPage && this.ctx.renderState.published.ready && !this.ctx.renderState.published.screenLocked &&
      this.ctx.renderState.pageInteractionEnabled(this.ctx.route) && !this.ctx.route.windowChromeOverlayActive() &&
      !this.ctx.renderState.overlay.launchControlsBlocking() && !ReaderNativeAlertWindow.isPresented();
    this.systemEvents?.setVolumeKeyHandler(available ? (direction: ReaderPageTurnDirection): void => this.onVolumeKeyPageTurn(direction) : undefined);
  }

  updateSmartGestureMonitor(): void {
    const session = this.ctx.renderState.published;
    if (!session.mounted || session.exiting || !this.ctx.route.appForeground() || !this.ctx.route.windowChromeActive() ||
      !this.ctx.route.isReaderIdentityCurrent() || !this.ctx.route.smartGestureSettings().enabled) {
      this.smartGesture.detach();
      return;
    }
    this.smartGesture.attach(this.ctx.route.uiContext(), {
      decide: (gesture: ReaderSmartGesture): ReaderSmartGestureAction => this.smartGestureDecision(gesture),
      dispatch: this.effects.dispatchSmartGesture,
    });
  }

  private smartGestureDecision(gesture: ReaderSmartGesture): ReaderSmartGestureAction {
    const route = this.ctx.route;
    const renderState = this.ctx.renderState;
    const controls = readerControlContentLocation(this.ctx.shared.controlDirectory.visualSession());
    return readerSmartGestureAction(gesture, route.smartGestureSettings(), {
      foreground: renderState.controlInputEnabled(route) && !this.ctx.renderState.published.screenLocked,
      controlsOpen: readerControlHostVisible(renderState.chrome.controlSession) || this.ctx.renderState.overlay.launchControlsBlocking(),
      directoryOpen: controls.level === 'secondary' && controls.module === 'directory',
      sourceSwitchOpen: route.sourceSwitchPresentationVisible() || route.windowChromeOverlayActive(),
      settingsOpen: controls.level === 'secondary' && (controls.module === 'settings' || controls.module === 'appearance'),
      dialogOpen: this.ctx.renderState.chrome.controlTemporaryLayerPresented.length > 0 || renderState.overlay.readerRecoveryRequested ||
        ReaderNativeAlertWindow.isPresented(),
      selectionActive: this.ctx.renderState.pageTurn.textSelectionActive,
      zoomed: false,
      chapterLoading: !this.ctx.renderState.published.ready || renderState.showChapterLoading(route.chapterSelectionToken()) || renderState.pageTurnInputBusy(),
      sourceSwitching: route.sourceSwitchRollbackInFlight() || route.sourceSwitchFailureMessage().length > 0,
      continuous: renderState.continuousActive(),
    });
  }

  onVolumeKeyPageTurn(direction: ReaderPageTurnDirection): void {
    if (!this.ctx.renderState.pageInteractionEnabled(this.ctx.route) || this.ctx.renderState.published.screenLocked) return;
    this.rearmScreenAwake();
    this.effects.requestPageTurn(direction);
  }

  // ---- Chinese Conversion & Replace Mutation Reload ----

  private chineseConversionSeq: number = 0;

  resetConversionLoad(): void {
    this.conversionLoaded = false;
    this.conversionMutationGeneration = this.conversionMutationGeneration >= Number.MAX_SAFE_INTEGER ?
      1 : this.conversionMutationGeneration + 1;
  }

  chineseConversionIdentity(): string {
    return `${this.ctx.route.sourceId()}:${this.ctx.route.bookId()}`;
  }

  dispatchChineseConversionAction(mode: ReaderChineseConversionMode, _identity?: string): void {
    const opId = `${this.chineseConversionIdentity()}:${Date.now()}:${++this.chineseConversionSeq}`;
    this.ctx.renderState.chrome.chineseConversionOperationId = opId;
    this.changeChineseConversionMode(mode, opId);
  }

  async loadChineseConversionMode(lifecycle: number): Promise<void> {
    if (this.conversionLoaded) return;
    const mutationGeneration = this.conversionMutationGeneration;
    const gateway = new ReaderChineseConversionGateway(this.ctx.shared.replaceRuntime as ReadingGatewayRuntime);
    try {
      const mode = await gateway.getMode((): boolean =>
        this.ctx.renderState.published.mounted &&
        lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
        mutationGeneration === this.conversionMutationGeneration);
      if (!this.ctx.renderState.published.mounted ||
        lifecycle !== this.ctx.renderState.published.lifecycleGeneration ||
        mutationGeneration !== this.conversionMutationGeneration) {
        return;
      }
      this.conversionLoaded = true;
      this.ctx.renderState.chrome.chineseConversionMode = mode;
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Chinese conversion mode load failed: %{private}s', errorMessageOf(error));
    }
  }

  private readConversionModeParam(params: ReaderChineseConversionJsonObject | undefined): ReaderChineseConversionMode | undefined {
    if (params === undefined) return undefined;
    if (params['mode'] === 'none') return 'none';
    if (params['mode'] === 't2s') return 't2s';
    if (params['mode'] === 's2t') return 's2t';
    return undefined;
  }

  private changeChineseConversionMode(mode: ReaderChineseConversionMode, _operationId: string): void {
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const gateway = new ReaderChineseConversionGateway(this.ctx.shared.replaceRuntime as ReadingGatewayRuntime);
    const original = gateway.snapshot();
    if (original.busy) return;
    const recovering = original.blocked && original.method === 'reader.chinese-conversion.put';
    if (mode === this.ctx.renderState.chrome.chineseConversionMode && !recovering) return;
    const generation = this.conversionMutationGeneration >= Number.MAX_SAFE_INTEGER ?
      1 : this.conversionMutationGeneration + 1;
    this.conversionMutationGeneration = generation;
    const isCurrent = (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      generation === this.conversionMutationGeneration;
    let recoveredConfirmed = false;
    const barrier = recovering ? Promise.resolve(isCurrent) : this.persistBeforeContentMutation();
    void barrier.then((positionCurrent: () => boolean): Promise<ReaderChineseConversionMode> => {
      if (!positionCurrent() || !isCurrent()) throw new Error('READING_CONTENT_MUTATION_SUPERSEDED');
      const admitted = (): boolean => positionCurrent() && isCurrent();
      if (recovering) {
        const originalMode: ReaderChineseConversionMode | undefined = this.readConversionModeParam(original.original?.params);
        return gateway.recoverOriginal(admitted, true).then(async (settled): Promise<ReaderChineseConversionMode> => {
          if (settled.blocked) throw new Error(settled.message);
          recoveredConfirmed = settled.confirmation === 'confirmed';
          try {
            return await gateway.getMode(admitted);
          } catch (readbackError) {
            const error: Error = readbackError instanceof Error ?
              readbackError : new Error(errorMessageOf(readbackError as Error));
            if (!admitted()) throw error;
            if (recoveredConfirmed) {
              const settledMode: ReaderChineseConversionMode | undefined =
                this.readConversionModeParam(settled.original?.params) ?? originalMode;
              if (settledMode !== undefined) {
                this.ctx.renderState.chrome.chineseConversionOperationId = '';
                this.ctx.renderState.chrome.chineseConversionMode = settledMode;
                this.conversionLoaded = true;
                this.effects.onConversionChanged();
              }
            }
            throw error;
          }
        });
      }
      return gateway.putMode(mode, admitted);
    }).then((updated: ReaderChineseConversionMode): void => {
      if (!isCurrent()) return;
      const settled = gateway.snapshot();
      this.ctx.renderState.chrome.chineseConversionOperationId = settled.blocked ? settled.operationId ?? '' : '';
      this.ctx.renderState.chrome.chineseConversionMode = updated;
      this.conversionLoaded = true;
      this.effects.onConversionChanged();
    }).catch((error: Error): void => {
      if (!isCurrent()) return;
      const fact = gateway.snapshot();
      this.ctx.renderState.chrome.chineseConversionOperationId =
        fact.blocked && fact.method === 'reader.chinese-conversion.put' ? fact.operationId ?? '' : '';
      hilog.warn(0x5244, 'Reader', 'Chinese conversion save failed: %{private}s', errorMessageOf(error));
      const confirmed = fact.confirmation === 'confirmed' || recoveredConfirmed;
      const message = fact.confirmation === 'unknown' || fact.blocked ?
        '转换原操作尚未确认，已保留原内容；再次选择只会核对/继续原操作' :
        confirmed ? '转换已保存，当前内容刷新尚未完成，请重试阅读' :
          '转换未能执行，请稍后重试；原内容已保留';
      try {
        this.ctx.shared.transientFeedback.show((): UIContext => this.ctx.route.uiContext(), { message }, (): boolean =>
          isCurrent() && this.ctx.route.appForeground() && this.ctx.route.windowChromeActive());
      } catch (toastError) {
        hilog.warn(0x5244, 'Reader', 'Conversion toast warning: %{private}s', errorMessageOf(toastError as Error));
      }
    });
  }

  async persistBeforeContentMutation(): Promise<() => boolean> {
    await this.effects.awaitOrdinaryFirstPagePersistence();
    const lifecycle = this.ctx.renderState.published.lifecycleGeneration;
    const sourceId = this.ctx.route.sourceId();
    const bookId = this.ctx.route.bookId();
    return (): boolean =>
      this.ctx.renderState.published.mounted &&
      lifecycle === this.ctx.renderState.published.lifecycleGeneration &&
      this.ctx.route.sourceId() === sourceId && this.ctx.route.bookId() === bookId && this.ctx.route.isReaderIdentityCurrent();
  }

  reloadCurrentPageAfterReplacePersist(lifecycle: number, bookId: string): void {
    if (!this.ctx.renderState.published.mounted ||
      lifecycle !== this.ctx.renderState.published.lifecycleGeneration ||
      bookId !== this.ctx.route.bookId()) {
      return;
    }
    if (this.ctx.renderState.pageTurn.pageTurnSettlementActive) {
      this.effects.deferReplaceReload();
      return;
    }
    this.effects.reloadCurrentChapter('replace');
  }

  dispose(): void {
    this.windowPolicyGeneration = 0;
    this.ctx.renderState.chrome.readerWindowPolicyPending = false;
    this.deferredWindowSettings = undefined;
    this.clearScreenAwakeTimer();
    this.retireSystemEvents();
    this.appearanceSaveUnsubscribe?.();
    this.appearanceSaveUnsubscribe = undefined;
    this.releaseWindowPolicyOwnership();
    releaseReaderTopInfoSuppressed(this);
    this.ctx.shared.brightnessSession.restore();
  }
}
