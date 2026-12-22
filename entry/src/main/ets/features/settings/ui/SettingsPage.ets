import util from '@ohos.util';
import { DEFAULT_READER_SMART_GESTURES, type ReaderSmartGestureSettings, type ReaderSmartTapAction } from '@reader/foundation-contracts';
import type { ReaderRouteMotionKind, SettingsSection } from '../../../app/navigation/ReaderNavigation';
import { ReaderRouteStackSurface, type ReaderRouteSurfaceKey } from '../../../app/navigation/ReaderRouteStackSurface';
import { buildSurfaceTransitionPlan, resolveSettingsSubrouteMotion, type ReaderTransitionPlan } from '../../../app/navigation/ReaderTransitionPlan';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderControlPlacementPreferences } from '../../../app/ReaderControlPlacementPreferences';
import { ReaderNavigationAppearancePreferences } from '../../../app/ReaderNavigationAppearancePreferences';
import { ReaderSmartGesturePreferences } from '../../../app/ReaderSmartGesturePreferences';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { setReaderSystemMigrationIncludesOriginals } from '../../../app/ReaderSystemMigrationPreferences';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { CommitReadbackSummary } from '../../../app/ReaderOperationFacts';
import { LocalRecoveryPanel } from '../../bookshelf/ui/LocalRecoveryPanel';
import { ReaderWebDavConfigPage } from '../../sync/ui/ReaderWebDavConfigPage';
import { ReaderWebDavLibraryPanel } from '../../sync/ui/ReaderWebDavLibraryPanel';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import { isReaderNativeChromeStyle, resolveReaderAppearanceTransitionTiming, type ReaderNavigationPreferenceChange,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { ReaderControlAlignment } from '../../../common/reading/ReaderControlPlacement';
import { AppTopBar } from '../../../ui/chrome/AppTopBar';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSegmentedControl } from '../../../ui/controls/ReaderSegmentedControl';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderVisualChoiceOption, ReaderVisualChoiceStrip } from '../../../ui/controls/ReaderVisualChoiceStrip';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { readerAppColor, type ReaderAppThemeMode } from '../../../ui/foundation/ReaderAppColors';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { readerPageAreaLength, readerStandardPageContentEndInset } from '../../../ui/layout/ReaderPageShell';
import { readerHomeScrollRestore, type ReaderHomeScrollSnapshot } from '../../../ui/layout/ReaderScrollLayout';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { createDefaultSettingsSnapshot, type GeneralSettingsKey, type SettingsSnapshot, type SettingsOperationProjection,
  type SettingsCacheCleanupSnapshot } from '../application/SettingsGateway';
import { settingsNavigationGroups, type SettingsNavigationGroup, type SettingsNavigationItem, type SettingsPane } from '../presentation/SettingsNavigationItems';
import { settingsBackGestureBlocked, settingsBackMustConsume, type SettingsBackBusyState } from '../presentation/SettingsBackPolicy';
import {
  copyReaderBuildIdentity,
  emptyReaderAppBuildInfo,
  readReaderAppBuildInfo,
  readerAppBuildCopy,
  readerAppBuildDisplay,
  resolveSettingsRenderModeRow,
  resolveSettingsScrollTopRoute,
  SETTINGS_TTS_HIDE_TITLE_DESCRIPTION,
  type ReaderAppBuildInfo,
} from '../presentation/SettingsPresentation';

interface LicenseDocument { label: string; path: string; }
const LICENSES: LicenseDocument[] = [
  { label: '第三方组件声明', path: 'licenses/oss-reuse-NOTICE.txt' },
  { label: '字体来源', path: 'FONT-SOURCES.txt' },
  { label: 'Inter 字体许可', path: 'Inter-OFL.txt' },
  { label: '霞鹜文楷 GB Lite 字体许可', path: 'LXGWWenKaiGBLite-OFL.txt' },
  { label: '霞鹜文楷 Lite 字体许可', path: 'LXGWWenKaiLite-OFL.txt' },
  { label: 'Noto 字体许可', path: 'Noto-OFL.txt' },
  { label: '更纱黑体字体许可', path: 'SarasaGothic-OFL.txt' },
  { label: '朱雀仿宋字体许可', path: 'ZhuqueFangsong-OFL.txt' },
  { label: 'AOSP 亮度组件许可', path: 'licenses/aosp-brightness/LICENSE.txt' },
  { label: 'AOSP 亮度组件声明', path: 'licenses/aosp-brightness/NOTICE.txt' },
  { label: 'OpenHarmony NetStack 许可', path: 'licenses/openharmony-netstack/LICENSE.txt' },
  { label: 'OpenHarmony NetStack 声明', path: 'licenses/openharmony-netstack/NOTICE.txt' },
  { label: 'libmobi 声明', path: 'licenses/libmobi-NOTICE.txt' },
  { label: 'libmobi LGPL 3.0', path: 'licenses/libmobi-LGPL-3.0.txt' },
  { label: 'libmobi GPL 3.0', path: 'licenses/libmobi-GPL-3.0.txt' },
  { label: '漫画编解码组件声明', path: 'licenses/manga-codec-headers-NOTICE.txt' },
  { label: '漫画 EXIF 组件声明', path: 'licenses/manga-exif-NOTICE.txt' },
];
const ALIGNMENTS: ReaderControlAlignment[] = ['left', 'center', 'right'];
const THEMES: ReaderAppThemeMode[] = ['system', 'day', 'night'];
const THEME_VISUAL_OPTIONS: ReaderVisualChoiceOption[] = [
  new ReaderVisualChoiceOption('system', '跟随系统', 'app-theme-system'),
  new ReaderVisualChoiceOption('day', '浅色', 'app-theme-day'),
  new ReaderVisualChoiceOption('night', '深色', 'app-theme-night'),
];
const GESTURES: ReaderSmartTapAction[] = ['next', 'toggleControls'];
type SettingsSubpage = 'root' | 'webdav' | 'licenses' | 'license';

@Component
struct SettingsSwitchRow {
  @Prop label: string = '';
  @Prop secondaryText: string = '';
  @Prop value: boolean = false;
  @Prop blocked: boolean = false;
  @Prop isBusy: boolean = false;
  @Prop navigationGeneration: number = 0;
  isCurrent: () => boolean = (): boolean => false;
  onChange: (value: boolean) => void = (_value: boolean): void => {};

  build() {
    ReaderFormRow({ label: this.label, secondaryText: this.secondaryText, actionEnabled: !this.blocked,
      onLabelAction: (): void => { if (this.isCurrent() && !this.blocked) this.onChange(!this.value); } }) {
      ReaderToggle({ value: this.value, accessibilityLabel: this.label,
        inputIdentity: `${this.navigationGeneration}:${this.label}`,
        actionEnabled: !this.blocked,
        isBusy: this.isBusy,
        onToggle: (next: boolean): void => { if (this.isCurrent() && !this.blocked) this.onChange(next); } });
    }
  }
}

@Component
struct SettingsLicensePage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop paneWidth: number = 0;
  @Prop paneX: number = -1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @State private text: string = '';
  @State private loading: boolean = true;
  // These values belong to this destination instance through its final frame.
  document: LicenseDocument = LICENSES[0];
  opening: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  editingHost: ReaderEditingVisibility | undefined = undefined;
  isOpeningCurrent: (opening: number) => boolean = (_opening: number): boolean => false;
  isInputAllowed: () => boolean = (): boolean => false;
  onBack: () => void = (): void => {};
  private readonly scroller: Scroller = new Scroller();
  private request: number = 0;

  aboutToAppear(): void { void this.load(); }
  aboutToDisappear(): void { this.request += 1; }

  build() {
    Column() {
      ReaderStandardPage({ variant: 'settingsGeneral', floatingHeader: true,
        embeddedWide: this.embeddedWide, headerTopSafeInset: this.headerTopSafeInset, secondaryChrome: this.secondaryChrome,
        scroller: this.scroller, initialScrollY: 0, editingHost: this.editingHost,
        header: (): void => { this.header(); }, content: (): void => { this.content(); } }).layoutWeight(1);
    }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_PAPER', this.scheme));
  }

  @Builder private header() {
    PageBackBar({ title: this.document.label, floating: true, centered: true, secondaryChrome: this.secondaryChrome,
      embeddedWide: this.embeddedWide, paneOriginX: this.embeddedWide ? this.paneX : -1,
      paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
      onBack: (): void => { if (this.isOpeningCurrent(this.opening)) this.onBack(); } });
  }

  @Builder private content() {
    if (this.loading || this.text.length === 0) {
      ReaderPageState({ padded: false, loading: this.loading, message: this.loading ? '正在读取许可文件' : '许可文件暂时无法读取',
        actionLabel: this.loading ? '' : '重试', onAction: (): void => { if (this.isInputAllowed()) void this.load(); } }).padding({ top: 24, bottom: 24 });
    } else {
      Text(this.text).width('100%').padding(12).wordBreak(WordBreak.BREAK_WORD).fontColor(readerAppColor('TOK_INK', this.scheme));
    }
  }

  private async load(): Promise<void> {
    if (!this.isOpeningCurrent(this.opening)) return;
    const ticket = ++this.request;
    const current = (): boolean => ticket === this.request && this.isOpeningCurrent(this.opening);
    this.loading = true;
    try {
      const data = await this.getUIContext().getHostContext()?.resourceManager.getRawFileContent(this.document.path);
      if (data !== undefined && current()) this.text = util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(data);
    } catch (_) { /* The shared page state offers retry. */ }
    finally { if (current()) this.loading = false; }
  }
}

@Component
export struct SettingsPage {
  @Prop embeddedWide: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop wideWindow: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop homeScroll: ReaderHomeScrollSnapshot | undefined = undefined;
  @Prop @Watch('scrollHome') homeScrollTopRequest: number = 0;
  @Prop @Watch('sectionChanged') activeSection: SettingsSection = 'home';
  @Prop @Watch('sectionChanged') navigationGeneration: number = 0;
  @Prop snapshot: SettingsSnapshot = createDefaultSettingsSnapshot();
  @Prop operation: SettingsOperationProjection = { action: 'load' };
  @Prop cacheCleanup: SettingsCacheCleanupSnapshot | undefined = undefined;
  @StorageProp('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerAppThemeMode') private theme: string = 'system';
  @StorageProp('readerSystemReduceMotion') private systemMotion: boolean = false;
  @StorageProp('readerControlAlignment') private alignment: string = 'center';
  @StorageProp('readerControlPlacementPendingGeneration') private controlPending: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') private navigation: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerNavigationAppearanceSavePending') private navigationPending: boolean = false;
  @StorageProp('readerTtsHideLockScreenTitle') private hiddenTitle: boolean = false;
  @StorageProp('readerSmartGestureSettings') private gestures: ReaderSmartGestureSettings = DEFAULT_READER_SMART_GESTURES;
  @StorageProp('readerSystemMigrationOriginals') private migrationOriginals: boolean = false;
  @StorageProp('readerSystemMigrationState') private migrationState: string = 'none';
  @StorageLink('readerDeveloperToolsUnlocked') private developerToolsUnlocked: boolean = false;
  @State private subpage: SettingsSubpage = 'root';
  @State private subrouteMotion: ReaderRouteMotionKind = 'push';
  @State private subrouteTransitionPlan: ReaderTransitionPlan | undefined = undefined;
  private subrouteTransitionId: number = 0;
  private subrouteVisitId: number = 1;
  private subrouteVisitIds: Map<ReaderRouteSurfaceKey, number> = new Map<ReaderRouteSurfaceKey, number>();
  private lastSettingsRoute: ReaderRouteSurfaceKey = 'settings-home';
  @State private saving: boolean = false;
  @State private appearanceSwitching: boolean = false;
  @State private localBusy: boolean = false;
  @State private remoteBusy: boolean = false;
  @State private remoteRequestPending: boolean = false;
  @State private remoteRequestAbortable: boolean = false;
  @State private webdavBusy: boolean = false;
  private webdavBusyOpening: number = 0;
  @State private configRevision: number = 0;
  @State private restoreRevision: number = 0;
  private license: LicenseDocument = LICENSES[0];
  @State private buildInfo: ReaderAppBuildInfo = emptyReaderAppBuildInfo();
  @State private paneWidth: number = 0;
  @State private paneX: number = -1;
  private readonly homeScroller: Scroller = new Scroller();
  private readonly generalScroller: Scroller = new Scroller();
  private readonly backupScroller: Scroller = new Scroller();
  private readonly aboutScroller: Scroller = new Scroller();
  private readonly licensesScroller: Scroller = new Scroller();
  private readonly editing: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly alerts: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private readonly feedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private licenseOpening: number = 0;
  private versionTapCount: number = 0;
  private versionTapTimestamp: number = 0;
  private appearanceSwitchTimer: number = -1;
  private mounted: boolean = false;
  private bridge: string = '';
  private remoteBack: (() => boolean) | undefined;
  onDestinationPresenceChange: (present: boolean) => void = (_present: boolean): void => {};
  isOpeningCurrent: () => boolean = (): boolean => false;
  isInputAllowed: (() => boolean) | undefined = undefined;
  onSectionChange: (section: SettingsSection) => void = (_section: SettingsSection): void => {};
  onBack: () => void = (): void => {};
  onHomeScrollDeparture: (snapshot: ReaderHomeScrollSnapshot) => void = (_snapshot: ReaderHomeScrollSnapshot): void => {};
  onOpenSourceManagement: () => void = (): void => {};
  onOpenRulesManagement: () => void = (): void => {};
  onOpenBookshelfSettings: () => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onOpenSync: () => void = (): void => {};
  onDiscoverRequested: () => void = (): void => {};
  onToggle: (key: GeneralSettingsKey, value: boolean) => void = (_key: GeneralSettingsKey, _value: boolean): void => {};
  onSelectAppTheme: (mode: ReaderAppThemeMode) => Promise<void> = (_mode: ReaderAppThemeMode): Promise<void> => Promise.resolve();
  onClearCache: () => Promise<void> = (): Promise<void> => Promise.resolve();
  onRestoreDefaults: () => Promise<CommitReadbackSummary | undefined> = (): Promise<CommitReadbackSummary | undefined> => Promise.resolve(undefined);
  onReconcile: (generation: number) => void = (_generation: number): void => {};
  onRetryAccepted: (generation: number) => void = (_generation: number): void => {};
  onReconcileCache: (generation: number) => void = (_generation: number): void => {};
  onContinueCache: (generation: number) => void = (_generation: number): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.lastSettingsRoute = this.embeddedWide ? this.rootRoute() : 'settings-home';
    this.sectionChanged();
  }
  aboutToDisappear(): void {
    this.mounted = false;
    this.clearAppearanceSwitchCooldown();
    this.versionTapCount = 0;
    this.versionTapTimestamp = 0;
    this.alerts.retire();
    this.onTemporaryBackBridge(undefined, this.bridge);
  }
  private sectionChanged(): void {
    if (!this.mounted) return;
    this.clearAppearanceSwitchCooldown();
    this.versionTapCount = 0;
    this.versionTapTimestamp = 0;
    if (this.subpage === 'webdav') {
      this.webdavBusyOpening += 1;
      this.webdavBusy = false;
    }
    this.subpage = 'root';
    this.syncSubrouteMotion(this.route());
    this.alerts.retire();
    if (this.activeSection === 'about') this.buildInfo = readReaderAppBuildInfo();
    if (this.bridge.length > 0) this.onTemporaryBackBridge(undefined, this.bridge);
    const generation = this.navigationGeneration;
    const section = this.activeSection;
    this.bridge = `settings:${generation}:${section}`;
    this.onTemporaryBackBridge((): boolean => {
      if (!this.openingCurrent(generation, section)) return false;
      return this.consumeTemporaryBack();
    }, this.bridge,
    (): boolean => this.subpage !== 'root' || settingsBackMustConsume(this.busyState()));
  }
  private current(generation: number = this.navigationGeneration, section: SettingsSection = this.activeSection): boolean {
    return this.openingCurrent(generation, section) && this.isInputAllowed?.() !== false;
  }
  private openingCurrent(generation: number = this.navigationGeneration, section: SettingsSection = this.activeSection): boolean {
    return this.mounted && generation === this.navigationGeneration && section === this.activeSection &&
      this.isOpeningCurrent();
  }
  private busyState(): SettingsBackBusyState {
    return { saving: this.saving, localBusy: this.localBusy, remoteBusy: this.remoteBusy,
      webdavBusy: this.webdavBusy, remoteAbortable: this.remoteRequestAbortable };
  }
  private nativeHomeTitle(): boolean {
    return !this.embeddedWide && isReaderNativeChromeStyle(this.navigation);
  }
  private saveHome(): void {
    const y = this.homeScroller.currentOffset()?.yOffset;
    if (typeof y === 'number' && Number.isFinite(y)) {
      this.onHomeScrollDeparture({ offsetY: y, nativeTitle: this.nativeHomeTitle() });
    }
  }
  private scrollHome(): void {
    if (!this.mounted) return;
    const target = resolveSettingsScrollTopRoute(this.activeSection, this.subpage);
    if (target !== undefined) this.routeScroller(target).scrollEdge(Edge.Top);
  }
  private popSubpage(): boolean {
    if (this.subpage === 'root' || this.saving) return false;
    if (this.subpage === 'webdav') {
      this.webdavBusyOpening += 1;
      this.webdavBusy = false;
    }
    this.subpage = this.subpage === 'license' ? 'licenses' : 'root';
    this.syncSubrouteMotion(this.route());
    return true;
  }
  private updateWebDavBusy(opening: number | undefined, busy: boolean, abortable?: boolean): void {
    if (!this.current() || this.subpage !== 'webdav' || opening !== this.webdavBusyOpening) return;
    this.webdavBusy = busy && abortable !== true;
  }
  private syncSubrouteMotion(next: ReaderRouteSurfaceKey): void {
    const root = this.embeddedWide ? this.rootRoute() : 'settings-home';
    if (!this.subrouteVisitIds.has(root)) {
      this.subrouteVisitIds.set(root, 1);
    }
    if (next !== this.lastSettingsRoute) {
      const from = this.lastSettingsRoute;
      const motion = resolveSettingsSubrouteMotion(from, next);
      this.subrouteMotion = motion;
      const fromVisitId = this.subrouteVisitIds.get(from) ?? 1;
      let toVisitId = this.subrouteVisitIds.get(next);
      if (toVisitId === undefined || motion === 'push') {
        toVisitId = ++this.subrouteVisitId;
        this.subrouteVisitIds.set(next, toVisitId);
      }
      this.subrouteTransitionPlan = buildSurfaceTransitionPlan({
        transitionId: ++this.subrouteTransitionId,
        generation: this.navigationGeneration,
        fromRoute: from,
        fromVisitId,
        toRoute: next,
        toVisitId,
        rootRoute: root,
        motion,
        animated: true,
      });
      this.lastSettingsRoute = next;
    }
  }
  private consumeTemporaryBack(): boolean {
    const remoteBack = this.subpage === 'root' ? this.remoteBack : undefined;
    return settingsBackMustConsume(this.busyState(), remoteBack, (): boolean => this.remoteBusy) ||
      (this.current() && this.popSubpage());
  }
  private back(): void {
    if (!this.openingCurrent() || this.consumeTemporaryBack() || !this.current()) return;
    this.onBack();
  }
  private open(pane: SettingsPane): void {
    if (!this.current() || this.activeSection !== 'home') return;
    this.saveHome();
    switch (pane) {
      case 'general': this.onSectionChange('general'); break;
      case 'backup': this.onSectionChange('backup'); break;
      case 'about': this.onSectionChange('about'); break;
      case 'source': this.onOpenSourceManagement(); break;
      case 'rulesManagement': this.onOpenRulesManagement(); break;
      case 'bookshelfSettings': this.onOpenBookshelfSettings(); break;
      case 'downloads': this.onOpenDownloads(); break;
      case 'sync': this.onOpenSync(); break;
    }
  }
  private title(route: ReaderRouteSurfaceKey): string {
    if (route === 'settings-licenses') return '开源许可与声明';
    if (route === 'settings-general') return '通用设置';
    if (route === 'settings-backup') return '备份与恢复';
    if (route === 'settings-about') return '关于 Reader';
    return '设置';
  }
  private rootRoute(): ReaderRouteSurfaceKey {
    if (this.activeSection === 'general') return 'settings-general';
    if (this.activeSection === 'backup') return 'settings-backup';
    if (this.activeSection === 'about') return 'settings-about';
    return 'settings-home';
  }
  private route(): ReaderRouteSurfaceKey {
    if (this.subpage === 'webdav' && this.activeSection === 'backup') return 'settings-webdav-config';
    if (this.activeSection === 'about') {
      if (this.subpage === 'license') return 'settings-license';
      if (this.subpage === 'licenses') return 'settings-licenses';
    }
    return this.rootRoute();
  }
  private routeBack(): boolean {
    if (!this.openingCurrent()) return false;
    if (this.consumeTemporaryBack()) return true;
    if (!this.current()) return false;
    if (this.activeSection === 'home') return false;
    if (this.embeddedWide) this.onBack();
    else this.onSectionChange('home');
    return true;
  }
  build() {
    ReaderRouteStackSurface({ route: this.route(), initialRoot: this.embeddedWide ? this.rootRoute() : 'settings-home',
      rootVisitId: this.subrouteVisitIds.get(this.embeddedWide ? this.rootRoute() : 'settings-home') ?? 1,
      routeMotion: this.subrouteMotion,
      transitionPlan: this.subrouteTransitionPlan,
      surfaceId: this.embeddedWide ? `reader-wide-settings-${this.activeSection}-subroute-stack` : 'reader-settings-subroute-stack',
      extendsToWindowEdges: !this.embeddedWide, viewportWidth: this.paneWidth, reduceMotion: this.reduceMotion,
      backGestureEnabled: this.isOpeningCurrent() && !settingsBackGestureBlocked(this.busyState(), this.remoteRequestPending),
      secondaryChromeSafeTop: this.headerTopSafeInset,
      onDestinationPresenceChange: this.onDestinationPresenceChange,
      content: (route: ReaderRouteSurfaceKey, secondaryChrome?: ReaderSecondaryChrome): void => {
        this.scene(route, secondaryChrome);
      }, onBack: (): boolean => this.routeBack() })
      .onAreaChange((_old: Area, next: Area): void => {
        this.paneWidth = readerPageAreaLength(next.width);
        this.paneX = readerPageAreaLength(next.globalPosition.x);
      });
  }
  private routeScroller(route: ReaderRouteSurfaceKey): Scroller {
    if (route === 'settings-home') return this.homeScroller;
    if (route === 'settings-general') return this.generalScroller;
    if (route === 'settings-backup') return this.backupScroller;
    if (route === 'settings-about') return this.aboutScroller;
    return this.licensesScroller;
  }

  private reservesHomeBottomNavigation(route: ReaderRouteSurfaceKey): boolean {
    return !this.embeddedWide && route === 'settings-home' && this.sharedBottomNavigationHeight >= 0;
  }

  private homeContentEndInset(route: ReaderRouteSurfaceKey): number {
    if (!this.reservesHomeBottomNavigation(route)) return -1;
    this.readerWindowMetricsRevision;
    return readerStandardPageContentEndInset('settingsHome', readerWindowMetrics(), this.sharedBottomNavigationHeight);
  }

  @Builder private scene(route: ReaderRouteSurfaceKey, secondaryChrome: ReaderSecondaryChrome | undefined) {
    if (route === 'settings-webdav-config') {
      ReaderWebDavConfigPage({ current: this.subpage === 'webdav' && this.current(),
        opening: this.webdavBusyOpening,
        isOpeningCurrent: (opening: number): boolean =>
          this.mounted && opening === this.webdavBusyOpening && this.subpage === 'webdav' && this.isOpeningCurrent(),
        embeddedWide: this.embeddedWide,
        headerTopSafeInset: this.headerTopSafeInset, secondaryChrome, editingHost: this.editing, onBack: (): void => this.back(),
        onBusy: (busy: boolean, abortable?: boolean, opening?: number): void => {
          this.updateWebDavBusy(opening, busy, abortable);
        },
        onSaved: (): void => {
          if (this.current() && this.subpage === 'webdav') {
            this.configRevision += 1;
            this.popSubpage();
            this.notice('WebDAV 配置已保存');
          }
        } });
    } else if (route === 'settings-license') {
      SettingsLicensePage({ document: this.license, opening: this.licenseOpening, secondaryChrome,
        embeddedWide: this.embeddedWide, headerTopSafeInset: this.headerTopSafeInset, editingHost: this.editing,
        paneWidth: this.paneWidth, paneX: this.paneX,
        isOpeningCurrent: (opening: number): boolean =>
          this.mounted && opening === this.licenseOpening && this.route() === 'settings-license' && this.isOpeningCurrent(),
        isInputAllowed: (): boolean => this.current(),
        onBack: (): void => { this.routeBack(); } });
    } else {
      Column() {
        ReaderStandardPage({ variant: route === 'settings-home' ? 'settingsHome' : 'settingsGeneral', floatingHeader: true,
          embeddedWide: this.embeddedWide, headerTopSafeInset: this.headerTopSafeInset, secondaryChrome,
          immersiveTitle: route === 'settings-home' ? this.title(route) : '',
          contentEndInset: this.homeContentEndInset(route),
          auditFooterDock: !this.reservesHomeBottomNavigation(route),
          scroller: this.routeScroller(route),
          initialScrollY: route === 'settings-home' ? readerHomeScrollRestore(this.homeScroll, this.nativeHomeTitle()) : 0,
          editingHost: this.editing,
          boundedOverlayVisible: ((route === 'settings-general' && this.activeSection === 'general') ||
            (route === 'settings-about' && this.activeSection === 'about')) && !this.saving && this.hasRecovery(route),
          boundedOverlayContent: (): void => { this.recovery(route); },
          header: (): void => { this.header(route, secondaryChrome); }, content: (): void => { this.content(route); } }).layoutWeight(1);
      }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_PAPER', this.scheme));
    }
  }
  @Builder private header(route: ReaderRouteSurfaceKey, secondaryChrome: ReaderSecondaryChrome | undefined) {
    if (route === 'settings-home' && !this.embeddedWide) {
      AppTopBar({ title: this.title(route), floating: true, centered: true });
    } else {
      PageBackBar({ title: this.title(route), floating: true, centered: true, secondaryChrome, embeddedWide: this.embeddedWide,
        showBack: route === 'settings-licenses' || !this.embeddedWide && route !== 'settings-home',
        paneOriginX: this.embeddedWide ? this.paneX : -1, paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
        onBack: (): void => { if (this.route() === route) this.routeBack(); } });
    }
  }
  @Builder private content(route: ReaderRouteSurfaceKey) {
    if (route === 'settings-licenses') { this.licenses(); }
    else if (route === 'settings-home') {
      ForEach(settingsNavigationGroups(), (group: SettingsNavigationGroup): void => {
        CategorySection({ title: group.label, nativeId: `reader-settings-home-group:${group.id}` }) {
          ForEach(group.items, (row: SettingsNavigationItem, index: number): void => {
            ReaderFormRow({ label: row.label,
              secondaryText: row.id === 'general' ? '主题、外观、交互与缓存' : '',
              showTopDivider: index > 0, disclosure: true, actionId: row.actionId ?? '',
              symbol: readerUiSymbol(row.symbol),
              onAction: (): void => this.open(row.id) });
          }, (row: SettingsNavigationItem): string => row.id);
        }
      }, (group: SettingsNavigationGroup): string => group.id);
    } else if (route === 'settings-general') { this.general(); }
    else if (route === 'settings-backup') { this.backup(); }
    else { this.about(); }
  }
  private alignmentLabel(value: string): string {
    return value === 'left' ? '左侧' : value === 'right' ? '右侧' : '居中';
  }

  @Builder private general() {
    CategorySection({ title: '外观与显示' }) {
      ReaderVisualChoiceStrip({
        label: 'App 主题',
        options: THEME_VISUAL_OPTIONS,
        selectedId: this.theme === 'day' ? 'day' : this.theme === 'night' ? 'night' : 'system',
        actionEnabled: !this.saving,
        isBusy: this.saving,
        inputIdentity: `settings:${this.navigationGeneration}:app-theme`,
        onSelect: (index: number): void => {
          const generation = this.navigationGeneration;
          void this.change(generation, (): Promise<void> => this.onSelectAppTheme(THEMES[index]), '主题暂时无法修改');
        },
      });
      SettingsSwitchRow({ label: '系统原生外观',
        secondaryText: '使用系统导航栏材质与沉浸边框',
        value: isReaderNativeChromeStyle(this.navigation),
        isBusy: this.saving || this.appearanceSwitching,
        blocked: this.saving || this.navigationPending || this.appearanceSwitching,
        navigationGeneration: this.navigationGeneration,
        isCurrent: (): boolean => this.current(),
        onChange: (enabled: boolean): void => {
          const change: ReaderNavigationPreferenceChange = { override: enabled ? 'systemNative' : 'unset' };
          void this.saveNavigationAppearance(this.navigationGeneration, change, '原生外观暂未保存');
        } });
      ReaderFormRow({ label: '渲染模式',
        secondaryText: resolveSettingsRenderModeRow(
          this.navigation,
          this.saving || this.navigationPending || this.appearanceSwitching,
        ).secondaryText,
        disclosure: resolveSettingsRenderModeRow(
          this.navigation,
          this.saving || this.navigationPending || this.appearanceSwitching,
        ).disclosure,
        actionEnabled: resolveSettingsRenderModeRow(
          this.navigation,
          this.saving || this.navigationPending || this.appearanceSwitching,
        ).enabled,
        onAction: (): void => {
          if (!isReaderNativeChromeStyle(this.navigation)) return;
          const next = this.navigation.renderMode === 'performance' ? 'quality' : 'performance';
          const change: ReaderNavigationPreferenceChange = { renderMode: next };
          void this.saveNavigationAppearance(
            this.navigationGeneration,
            change,
            '渲染模式暂未保存',
            next === 'performance' ? '已切换为性能优先' : '已切换为效果优先',
          );
        } });
      SettingsSwitchRow({ label: '减少动态效果',
        secondaryText: this.systemMotion ? '已跟随系统减少动态效果' : '减弱过渡动画与微动效',
        value: this.systemMotion || this.snapshot.reduceMotion,
        blocked: this.saving || this.systemMotion, navigationGeneration: this.navigationGeneration,
        isCurrent: (): boolean => this.current(),
        onChange: (value: boolean): void => this.onToggle('reduceMotion', value) });
      if (this.navigationPending) {
        ReaderFormRow({ label: '继续保存导航外观', onAction: (): void => {
          void this.change(this.navigationGeneration, (): Promise<void> => ReaderNavigationAppearancePreferences.retry(), '导航外观暂未保存');
        } });
      }
    }
    CategorySection({ title: '交互与布局' }) {
      SettingsSwitchRow({ label: '点击当前底栏回顶部', value: this.snapshot.tapBottomScrollTop,
        blocked: this.saving, navigationGeneration: this.navigationGeneration,
        isCurrent: (): boolean => this.current(),
        onChange: (value: boolean): void => this.onToggle('tapBottomScrollTop', value) });
      if (this.wideWindow && isReaderProductSurfaceEnabled('wideNavigationRail')) {
        SettingsSwitchRow({ label: '宽屏使用侧边导航', value: this.snapshot.wideNavigationRail,
          blocked: this.saving, navigationGeneration: this.navigationGeneration,
          isCurrent: (): boolean => this.current(),
          onChange: (value: boolean): void => this.onToggle('wideNavigationRail', value) });
      }
      if (this.wideWindow) {
        ReaderFormRow({ label: '宽屏控制栏默认位置',
          secondaryText: this.alignmentLabel(this.alignment),
          disclosure: true,
          actionEnabled: !this.saving && this.controlPending === 0,
          onAction: (): void => {
            const curIdx = ALIGNMENTS.indexOf(this.alignment as ReaderControlAlignment);
            const next = ALIGNMENTS[(Math.max(0, curIdx) + 1) % ALIGNMENTS.length];
            const generation = this.navigationGeneration;
            void this.change(generation, async (): Promise<void> => {
              await ReaderControlPlacementPreferences.select(next, (): boolean => this.current(generation, 'general'));
            }, '控制栏位置暂未保存');
          } });
        if (this.controlPending > 0) {
          ReaderFormRow({ label: '继续保存控制栏位置', onAction: (): void => {
            const generation = this.navigationGeneration;
            const pending = this.controlPending;
            void this.change(generation, async (): Promise<void> => {
              await ReaderControlPlacementPreferences.retry(pending, (): boolean => this.current(generation, 'general'));
            }, '控制栏位置暂未保存');
          } });
        }
      }
      if (readerHarmonyCapabilities().api26) {
        SettingsSwitchRow({ label: '智慧手势', value: this.gestures.enabled,
          blocked: this.saving, navigationGeneration: this.navigationGeneration,
          isCurrent: (): boolean => this.current(),
          onChange: (enabled: boolean): void => this.saveGesture(enabled, this.gestures.tapAction) });
        if (this.gestures.enabled) {
          ReaderFormRow({ label: '敲一敲', contentMinWidth: 162 }) {
            ReaderSegmentedControl({ options: ['下一页', '控制栏'], optionIds: GESTURES,
              selectedIndex: this.gestures.tapAction === 'next' ? 0 : 1,
              inputIdentity: `settings:${this.navigationGeneration}:smart-tap`,
              actionEnabled: !this.saving, accessibilityLabel: '敲一敲',
              onSelect: (index: number): void => this.saveGesture(true, GESTURES[index]) });
          }
        }
      }
      SettingsSwitchRow({ label: '锁屏隐藏朗读书名',
        secondaryText: SETTINGS_TTS_HIDE_TITLE_DESCRIPTION,
        value: this.hiddenTitle,
        blocked: this.saving, navigationGeneration: this.navigationGeneration,
        isCurrent: (): boolean => this.current(),
        onChange: (hidden: boolean): void => {
          const generation = this.navigationGeneration;
          void this.change(generation, (): Promise<void> => ReaderTtsPrivacyPreferences.setHidden(hidden,
            (): boolean => this.current(generation, 'general')), '朗读隐私暂未保存');
        } });
    }
    CategorySection({ title: '存储与维护' }) {
      ReaderFormRow({ label: '清理阅读缓存', showTopDivider: false,
        secondaryText: this.cacheCleanup?.operation.message || '清理可重新获取的正文与图片缓存' }) {
        ReaderButton({
          label: '清理',
          scheme: this.scheme,
          variant: 'tonal',
          visualSize: 'small',
          controlHeight: 32,
          isBusy: this.cacheCleanup?.busy === true,
          actionEnabled: !this.saving && this.cacheCleanup?.busy !== true && this.cacheCleanup?.confirmation !== 'unknown',
          onAction: (): void => this.requestClearTextCache(),
        });
      }
      ReaderFormRow({ label: '下载管理', disclosure: true, onAction: (): void => { if (this.current()) this.onOpenDownloads(); } });
    }
    CategorySection({ title: '' }) {
      ReaderFormRow({ label: '恢复默认设置', kind: 'danger', showTopDivider: false, disclosure: true,
        actionId: 'reader-settings-restore-defaults',
        actionEnabled: !this.saving, onAction: (): void => this.requestRestoreDefaults() });
    }
  }
  private hasRecovery(route: ReaderRouteSurfaceKey): boolean {
    if (readerRecoveryView(this.operation.receipt, this.operation.readFacts).visible) return true;
    if (route !== 'settings-general') return false;
    return this.cacheCleanup?.operation.canRetry === true ||
      (this.cacheCleanup?.busy === true && (this.cacheCleanup?.operation.generation ?? 0) > 0 &&
        (this.cacheCleanup?.confirmation === 'unknown' || this.cacheCleanup?.confirmation === 'undispatched'));
  }
  @Builder private recovery(route: ReaderRouteSurfaceKey) {
    if (readerRecoveryView(this.operation.receipt, this.operation.readFacts).visible) {
      ReaderRecoveryNotice({ view: readerRecoveryView(this.operation.receipt, this.operation.readFacts), actionLabel: '核对设置',
        secondaryActionLabel: this.operation.canRetryAccepted ? '继续保存' : '',
        onReconcile: (generation: number): void => { if (this.current()) this.onReconcile(generation); },
        onSecondaryAction: (generation: number): void => { if (this.current()) this.onRetryAccepted(generation); } });
    }
    if (route === 'settings-general' && (this.cacheCleanup?.operation.canRetry === true ||
      (this.cacheCleanup?.busy === true && (this.cacheCleanup?.operation.generation ?? 0) > 0 &&
        (this.cacheCleanup?.confirmation === 'unknown' || this.cacheCleanup?.confirmation === 'undispatched')))) {
      ReaderRecoveryNotice({
        view: this.cacheRecovery(),
        tag: '缓存清理',
        busy: this.cacheCleanup?.busy === true,
        actionLabel: '核对原清理',
        secondaryActionLabel: this.cacheCleanup?.canContinueOriginal === true ?
          (this.cacheCleanup?.confirmation === 'undispatched' ? '重试清理' : '继续原清理') : '',
        onReconcile: (generation: number): void => { if (this.current()) this.onReconcileCache(generation); },
        onSecondaryAction: (generation: number): void => { if (this.current()) this.onContinueCache(generation); },
      });
    }
  }
  private cacheRecovery(): ReaderRecoveryView {
    const operation = this.cacheCleanup?.operation;
    return { visible: true, canRetry: operation?.canRetry === true, message: operation?.message ?? '', generation: operation?.generation ?? 0 };
  }
  @Builder private backup() {
    LocalRecoveryPanel({ navigationGeneration: this.navigationGeneration, showHeading: true, editingHost: this.editing,
      externalRestoreRevision: this.restoreRevision, externalBusy: this.remoteBusy || this.saving,
      isOpeningCurrent: (): boolean => this.isOpeningCurrent() && this.activeSection === 'backup',
      isInputAllowed: (): boolean => this.current() && this.subpage === 'root' && !this.remoteBusy && !this.saving,
      onBusyChange: (busy: boolean): void => { this.localBusy = busy; } });
    ReaderWebDavLibraryPanel({ navigationGeneration: this.navigationGeneration, configurationId: String(this.configRevision),
      editingHost: this.editing, externalBusy: this.localBusy || this.saving,
      isInputAllowed: (): boolean => this.current() && this.subpage === 'root' && !this.localBusy && !this.saving,
      onOpenConfig: (): void => {
        if (this.current() && !this.localBusy && !this.remoteBusy) {
          this.webdavBusyOpening += 1;
          this.webdavBusy = false;
          this.subpage = 'webdav';
          this.syncSubrouteMotion(this.route());
        }
      },
      onBackConsumer: (handler: (() => boolean) | undefined): void => { this.remoteBack = handler; },
      onBusyChange: (busy: boolean, requestPending: boolean, requestAbortable?: boolean): void => {
        this.remoteBusy = busy;
        this.remoteRequestPending = requestPending;
        this.remoteRequestAbortable = requestAbortable === true;
      },
      onRestoreStateChanged: (): void => { if (this.current()) this.restoreRevision += 1; } });
    CategorySection({ title: this.migrationState === 'interrupted' ? '系统迁移待完成' : '系统迁移' }) {
      SettingsSwitchRow({ label: '包含本地原书', value: this.migrationOriginals,
        blocked: this.saving || this.localBusy || this.remoteBusy, navigationGeneration: this.navigationGeneration,
        isCurrent: (): boolean => this.current(),
        onChange: (enabled: boolean): void => {
          void this.change(this.navigationGeneration, async (): Promise<void> => {
            const app = ReaderRuntimeOwner.current().getUIAbilityContext().getApplicationContext();
            await setReaderSystemMigrationIncludesOriginals(app, enabled);
          }, '系统迁移偏好暂未保存');
        } });
    }
  }
  @Builder private about() {
    CategorySection({ title: '版本与构建' }) {
      ReaderFormRow({ label: '版本', secondaryText: readerAppBuildDisplay(this.buildInfo), showTopDivider: false,
        onAction: (): void => this.tapVersion() });
      ReaderFormRow({ label: '复制完整构建信息', disclosure: true, onAction: (): void => this.copyBuild() });
    }
    CategorySection({ title: '开源与声明' }) {
      ReaderFormRow({ label: '查看开源许可与声明', showTopDivider: false, disclosure: true, onAction: (): void => {
        if (this.route() === 'settings-about' && this.current()) {
          this.subpage = 'licenses';
          this.syncSubrouteMotion(this.route());
        }
      } });
    }
    if (this.developerToolsUnlocked || this.snapshot.developerMode) {
      CategorySection({ title: '开发工具' }) {
        SettingsSwitchRow({ label: '开发者模式', value: this.snapshot.developerMode,
          blocked: this.saving, navigationGeneration: this.navigationGeneration,
          isCurrent: (): boolean => this.current(),
          onChange: (value: boolean): void => this.onToggle('developerMode', value) });
        if (this.snapshot.developerMode) {
          ReaderFormRow({ label: '关闭并隐藏开发者模式', kind: 'danger', onAction: (): void => {
            this.confirm('关闭开发者模式', '关闭后将隐藏开发工具入口，可再次连击版本号重新开启。', '关闭并隐藏', (): void => {
              this.developerToolsUnlocked = false;
              this.onToggle('developerMode', false);
            });
          } });
        }
      }
    }
  }
  @Builder private licenses() {
    CategorySection({ title: '许可文件' }) {
      ForEach(LICENSES, (document: LicenseDocument): void => {
        ReaderFormRow({ label: document.label, disclosure: true, onAction: (): void => { this.openLicense(document); } });
      }, (document: LicenseDocument): string => document.path);
    }
  }
  private openLicense(document: LicenseDocument): void {
    if (this.route() !== 'settings-licenses' || !this.current()) return;
    this.licenseOpening += 1;
    this.license = document;
    this.subpage = 'license';
    this.syncSubrouteMotion(this.route());
  }
  private tapVersion(): void {
    if (!this.current()) return;
    if (this.developerToolsUnlocked || this.snapshot.developerMode) {
      this.copyBuild();
      return;
    }
    const now = Date.now();
    if (now - this.versionTapTimestamp > 1500) this.versionTapCount = 0;
    this.versionTapTimestamp = now;
    this.versionTapCount += 1;
    const remaining = 5 - this.versionTapCount;
    if (remaining <= 0) {
      this.versionTapCount = 0;
      this.versionTapTimestamp = 0;
      this.developerToolsUnlocked = true;
      this.notice('已解锁开发者选项');
      return;
    }
    if (remaining <= 2) this.notice(`再点 ${remaining} 次解锁开发者选项`);
    else this.copyBuild();
  }
  private copyBuild(): void {
    const text = readerAppBuildCopy(this.buildInfo);
    if (!this.current() || text.length === 0) return;
    try { copyReaderBuildIdentity(text); this.notice('已复制构建信息'); }
    catch (_) { this.notice('暂时无法复制构建信息'); }
  }
  private saveGesture(enabled: boolean, tapAction: ReaderSmartTapAction): void {
    const generation = this.navigationGeneration;
    const value: ReaderSmartGestureSettings = { enabled, tapAction };
    void this.change(generation, (): Promise<void> => ReaderSmartGesturePreferences.select(value,
      (): boolean => this.current(generation, 'general')), '智慧手势暂未保存');
  }
  private clearAppearanceSwitchCooldown(): void {
    if (this.appearanceSwitchTimer >= 0) clearTimeout(this.appearanceSwitchTimer);
    this.appearanceSwitchTimer = -1;
    this.appearanceSwitching = false;
  }
  private startAppearanceSwitchCooldown(): void {
    this.clearAppearanceSwitchCooldown();
    const timing = resolveReaderAppearanceTransitionTiming(this.reduceMotion);
    if (!this.mounted || timing.reducedMotion || timing.totalMs <= 0) return;
    this.appearanceSwitching = true;
    this.appearanceSwitchTimer = setTimeout((): void => {
      this.appearanceSwitchTimer = -1;
      if (this.mounted) this.appearanceSwitching = false;
    }, timing.totalMs);
  }
  private async saveNavigationAppearance(
    generation: number,
    change: ReaderNavigationPreferenceChange,
    failure: string,
    successNotice?: string,
  ): Promise<void> {
    if (this.saving || this.appearanceSwitching || this.navigationPending || !this.current(generation, 'general')) return;
    let saved = false;
    await this.change(generation, async (): Promise<void> => {
      await ReaderNavigationAppearancePreferences.save(change);
      saved = true;
    }, failure);
    if (saved) {
      if (successNotice !== undefined && successNotice.length > 0 && this.current(generation, 'general')) {
        this.notice(successNotice);
      }
      this.startAppearanceSwitchCooldown();
    }
  }
  private async change(generation: number, action: () => Promise<void>, failure: string): Promise<void> {
    const section = this.activeSection;
    if (this.saving || !this.current(generation, section)) return;
    this.saving = true;
    try { await action(); }
    catch (_) { if (this.current(generation, section)) this.notice(failure); }
    finally { this.saving = false; }
  }
  private requestClearTextCache(): void {
    this.confirm('清理文字缓存', '清理可重新获取的文字正文与正文图片。保留下载、书籍、阅读进度和书签。', '清理',
      (): void => { if (this.cacheCleanup?.busy !== true && this.cacheCleanup?.confirmation !== 'unknown') void this.onClearCache(); });
  }
  private requestRestoreDefaults(): void {
    this.confirm('恢复默认设置', '恢复应用、阅读、书架和朗读的默认配置。', '恢复', (): void => {
      void this.change(this.navigationGeneration, async (): Promise<void> => {
        const receipt = await this.onRestoreDefaults();
        if (receipt?.confirmation === 'confirmed') this.notice('已恢复默认设置');
      }, '默认设置尚未全部恢复');
    });
  }
  private confirm(title: string, message: string, label: string, action: () => void): void {
    const generation = this.navigationGeneration;
    const section = this.activeSection;
    const current = (): boolean => this.current(generation, section) && !this.saving;
    if (!current()) return;
    try {
      this.alerts.present((options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options), 'confirmation', {
        title, message, primaryButton: { value: '取消', action: (): void => {} }, secondaryButton: { value: label, action },
      }, current);
    } catch (_) { /* UIContext may have been retired. */ }
  }
  private notice(message: string): void {
    const generation = this.navigationGeneration;
    const section = this.activeSection;
    try { this.feedback.show(() => this.getUIContext(), { message }, (): boolean => this.current(generation, section)); }
    catch (_) { /* An expired page does not show transient feedback. */ }
  }
}
