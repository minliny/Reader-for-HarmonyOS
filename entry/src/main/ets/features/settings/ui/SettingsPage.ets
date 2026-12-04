import { createDefaultSettingsSnapshot, type SettingsSnapshot, type GeneralSettingsKey } from '../application/SettingsContracts';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { CommitReadbackSummary } from '../../../app/ReaderOperationFacts';
import type { SettingsOperationProjection } from '../application/SettingsOrchestrator';
import type { SettingsCacheCleanupSnapshot } from '../application/SettingsCacheCleanupOwner';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { readerAppColor, type ReaderAppThemeMode } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderRouteStackSurface, type ReaderRouteSurfaceKey } from '../../../app/navigation/ReaderRouteStackSurface';
import type { SettingsSection } from '../../../app/navigation/ReaderNavigation';
import type { SettingsPane } from '../presentation/SettingsNavigationItems';
import { ReaderControlPlacementPreferences } from '../../../app/ReaderControlPlacementPreferences';
import { setReaderSystemMigrationIncludesOriginals } from '../../../app/ReaderSystemMigrationPreferences';
import { readerControlAlignment } from '../../../common/reading/ReaderControlPlacement';
import { readerWidthClassWithHint } from '../../../ui/foundation/ReaderWidthClass';
import { ReaderAppearanceSaveUnconfirmedError, type ReaderAppearanceSaveState } from '../../../app/services/ReaderAppearanceStore';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerAppScrimmedStatusChrome } from '../../../app/ReaderOverlayChromeHelper';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderMessagePreviewPage } from './ReaderMessagePreviewPage';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import type { ReaderNavigationPreferenceChange, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderNavigationAppearancePreferences } from '../../../app/ReaderNavigationAppearancePreferences';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { LocalRecoveryPanel } from '../../../app/composition/LocalRecoveryPanelBridge';
import { ReaderWebDavConfigPage } from '../../../app/composition/ReaderWebDavConfigPageBridge';
import { ReaderWebDavLibraryPanel } from '../../../app/composition/ReaderWebDavLibraryPanelBridge';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import type { SettingsSelectField } from './SettingsSelectOverlay';
import { ReaderLayoutOverlayRoot } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { SettingsLicensesPage } from './SettingsLicensesPage';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import {
  copyReaderBuildIdentity,
  emptyReaderAppBuildInfo,
  readReaderAppBuildInfo,
  readerAppBuildCopy,
  readerAppBuildDisplay,
  type ReaderAppBuildInfo,
} from '../application/SettingsPlatformBridge';
import {
  SettingsAboutPage,
  SettingsDeveloperPage,
  SettingsResetDialogLayer,
  type SettingsAboutDisplayInfo,
} from './SettingsAboutAndDeveloperPages';
import {
  SettingsOperationFeedback,
  SettingsPendingFeedbackGroup,
  type SettingsToggleKey,
} from './SettingsGeneralSection';
import { SettingsMainShellHost, type SettingsMainShellState } from './SettingsMainShellHost';
import {
  settingsBuildPendingFeedbackProps,
  settingsCacheActionLabel,
  settingsCacheFeedbackIdentity,
  settingsHasPendingCleanup,
  settingsHasPendingSettings,
  settingsOperationFeedbackIdentity,
  settingsRecoveryActionGeneration,
  settingsRecoveryActionIdentities,
  settingsRecoveryActionKind,
} from './SettingsRecoveryHelpers';

let settingsSelectionGeneration: number = 0;

@Component
export struct SettingsPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop wideWindow: boolean = false;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerSystemReduceMotion') private systemReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerNavigationAppearanceSavePending') private navigationSavePending: boolean = false;
  @StorageLink('readerDeveloperToolsUnlocked') private developerToolsUnlocked: boolean = false;
  @StorageProp('readerTtsHideLockScreenTitle') private ttsHideLockScreenTitle: boolean = false;
  @State private navigationSaving: boolean = false;
  @State private ttsPrivacySaving: boolean = false;
  @State private backupBusy: boolean = false;
  @State private webdavBackupBusy: boolean = false;
  @State private backupRestoreRevision: number = 0;
  @StorageProp('readerSystemMigrationOriginals') private systemMigrationOriginals: boolean = false;
  @StorageProp('readerSystemMigrationState') private systemMigrationState: string = 'none';
  @State private systemMigrationSaving: boolean = false;

  @Prop @Watch('onActiveSectionChanged') activeSection: SettingsSection = 'home';
  @Prop @Watch('onAppearanceSaveHostChanged') navigationGeneration: number = 0;
  onSectionChange: (section: SettingsSection) => void = (_section: SettingsSection): void => {};
  isOpeningCurrent: () => boolean = (): boolean => false;
  isInputAllowed: (() => boolean) | undefined = undefined;
  onSelectAppTheme: (mode: ReaderAppThemeMode) => Promise<void> = (_mode: ReaderAppThemeMode): Promise<void> => Promise.resolve();

  @Prop @Watch('onSnapshotChanged') snapshot: SettingsSnapshot = createDefaultSettingsSnapshot();
  @Prop expandedLayout: boolean;
  @Prop @Watch('onOperationChanged') operation: SettingsOperationProjection = { action: 'load' };
  @Prop @Watch('onCacheCleanupChanged') cacheCleanup: SettingsCacheCleanupSnapshot | undefined = undefined;
  onReconcile: (generation: number) => void = (_generation: number): void => {};
  onRetryAccepted: (generation: number) => void = (_generation: number): void => {};
  onReconcileCache: (generation: number) => void = (_generation: number): void => {};
  onContinueCache: (generation: number) => void = (_generation: number): void => {};
  @StorageProp('readerControlAlignment') private controlAlignment: string = 'center';
  @StorageProp('readerControlPlacementPendingGeneration') private controlPlacementPending: number = 0;
  @State private controlPlacementSaving: boolean = false;
  @State private tapBottomScrollTopValue: boolean = true;
  @State private crashLogValue: boolean = true;
  @State private developerModeValue: boolean = false;
  @State private wideNavigationRailValue: boolean = false;
  @State private resetInFlight: boolean = false;
  @State private resetDialogTicket: number = 0;
  @State private resetCoverVisible: boolean = false;
  @State private resetFrameVisible: boolean = false;
  private resetDialogSerial: number = 0;
  private resetDialogWanted: boolean = false;
  private resetFrameAttached: boolean = false;
  private readonly nativeAlertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();
  private mounted: boolean = false;
  private readonly resetLayoutOverlay = ReaderLayoutOverlayRoot.diagnostic('settings-reset');
  private readonly resetDialogChromeLeases: Map<number, ReaderOverlayChromeLease> = new Map<number, ReaderOverlayChromeLease>();
  private themeOwner: ReaderRuntimeOwner | undefined = undefined;
  @State private appearanceSaveRecovery: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
  @State private appearanceSaveRecoveryBusy: boolean = false;
  private appearanceSaveRevision: number = 0;
  private appearanceSaveRecoveryIdentity: string = '';
  private appearanceSaveUnsubscribe: (() => void) | undefined = undefined;
  @State private temporaryBackIdentity: string = '';
  @State private appThemeControlGeneration: number = 0;
  @State private aboutPageId: string = '';
  @State private aboutInfo: ReaderAppBuildInfo = emptyReaderAppBuildInfo();
  @State private developerPageId: string = '';
  @State private messagePreviewId: string = '';
  @State private licensesPageId: string = '';
  private retainedLicensesId: string = '';
  private licensesBackHandler: (() => boolean) | undefined = undefined;
  @State private webdavConfigPageId: string = '';
  @State private webdavConfigRevision: number = 0;
  private retainedWebdavConfigId: string = '';
  private readonly backupEditingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private retainedAboutId: string = '';
  private retainedDeveloperId: string = '';
  private retainedMessagePreviewId: string = '';
  private messagePreviewBackHandler: (() => boolean) | undefined = undefined;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string): void => {};
  private resetRevision: number = 0;
  private resetSectionRevision: number = 0;
  private lastOperationFeedback: string = '';
  private lastOperationToast: string = '';
  private lastCacheFeedback: string = '';
  @State private openSelect: SettingsSelectField | '' = '';
  @State private selectionId: string = '';
  @State private selectionField: SettingsSelectField | '' = '';
  @State private paneWidth: number = 0;
  @State private paneOriginX: number = -1;
  @Prop homeScrollY: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop homeScrollTopRequest: number = 0;
  private readonly homeScroller: Scroller = new Scroller();
  private readonly backupScroller: Scroller = new Scroller();
  onBack: () => void = (): void => {};
  onHomeScrollDeparture: (y: number) => void = (_y: number): void => {};
  onOpenSourceManagement: () => void = (): void => {};
  onOpenRulesManagement: () => void = (): void => {};
  onOpenBookshelfSettings: () => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onOpenSync: () => void = (): void => {};
  onRssRequested: () => void = (): void => {};
  onDiscoverRequested: () => void = (): void => {};
  onClearCache: () => Promise<void> = (): Promise<void> => Promise.resolve();
  onRestoreDefaults: () => Promise<CommitReadbackSummary | undefined> =
    async (): Promise<CommitReadbackSummary | undefined> => undefined;
  onToggle: (key: GeneralSettingsKey, value: boolean) => void =
    (_key: string, _value: boolean): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    try { this.themeOwner = ReaderRuntimeOwner.current(); }
    catch (_unavailable) { this.themeOwner = undefined; }
    registerReaderFonts(this.getUIContext().getFont());
    this.aboutInfo = readReaderAppBuildInfo();
    this.syncSnapshotValues();
    this.prepareAboutSection();
    this.lastOperationFeedback = settingsOperationFeedbackIdentity(this.operation);
    this.lastCacheFeedback = settingsCacheFeedbackIdentity(this.cacheCleanup);
    const identity = `settings-back:${++settingsSelectionGeneration}`;
    this.temporaryBackIdentity = identity;
    this.onTemporaryBackBridge((): boolean => this.consumeTemporaryBack(identity), identity,
      (): boolean => this.mounted && identity === this.temporaryBackIdentity && (this.resetDialogTicket > 0 || this.anyBackupBusy()));
    const owner = this.themeOwner;
    this.appearanceSaveUnsubscribe?.();
    if (owner !== undefined) this.appearanceSaveUnsubscribe = owner.getAppearanceStore().subscribeSaveState(
      (state: ReaderAppearanceSaveState): void => this.updateAppearanceSaveRecovery(owner, state));
  }

  aboutToDisappear(): void {
    this.transientFeedback.reset();
    this.appearanceSaveUnsubscribe?.();
    this.appearanceSaveUnsubscribe = undefined;
    this.appearanceSaveRecoveryIdentity = '';
    this.appearanceSaveRecovery = { message: '', visible: false, canRetry: false,
      generation: this.appearanceSaveRecovery.generation + 1 };
    this.appearanceSaveRecoveryBusy = false;
    this.aboutPageId = '';
    this.closeLicensesPage();
    this.closeWebDavConfigPage();
    this.retireDeveloperPages();
    const identity = this.temporaryBackIdentity;
    this.mounted = false;
    this.themeOwner = undefined;
    this.temporaryBackIdentity = '';
    this.nativeAlertOwner.retire();
    this.retireResetDialog();
    this.resetRevision += 1;
    this.retireSelection(true);
    this.onTemporaryBackBridge(undefined, identity);
  }

  private consumeTemporaryBack(identity: string): boolean {
    if (!this.mounted || identity !== this.temporaryBackIdentity) return false;
    if (this.activeSection === 'backup' && this.anyBackupBusy()) return true;
    if (this.resetDialogTicket > 0) {
      this.closeResetDialog(this.resetDialogTicket);
      return true;
    }
    if (this.messagePreviewCurrent(this.messagePreviewId)) {
      if (this.messagePreviewBackHandler?.() !== true) this.closeMessagePreview(this.messagePreviewId);
      return true;
    }
    if (this.developerPageCurrent(this.developerPageId)) {
      this.retireDeveloperPages();
      return true;
    }
    if (this.licensesPageCurrent(this.licensesPageId)) {
      if (this.licensesBackHandler?.() !== true) this.closeLicensesPage();
      return true;
    }
    if (this.webdavConfigPageCurrent(this.webdavConfigPageId)) {
      this.closeWebDavConfigPage();
      return true;
    }
    if (!this.ownsSelection(this.selectionId)) return false;
    this.retireSelection();
    return true;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) { this.pageSurface(); }
        .width('100%').height('100%')
        .hitTestBehavior(this.resetDialogTicket === 0 ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.resetDialogTicket === 0 ? 'auto' : 'no-hide-descendants');
      Column().width(0).height(0).hitTestBehavior(HitTestMode.None).accessibilityLevel('no')
        .bindContentCover(this.resetCoverVisible, this.resetDialogCover,
          this.resetCoverOptions(this.resetDialogTicket, this.temporaryBackIdentity));
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent)
      .onAreaChange((_old: Area, next: Area): void => {
        const width = readerPageAreaLength(next.width);
        const originX = readerPageAreaLength(next.globalPosition.x);
        if (Number.isFinite(originX) && Math.abs(originX - this.paneOriginX) > 0.5) this.paneOriginX = originX;
        if (width > 0 && Math.abs(width - this.paneWidth) > 0.5) this.paneWidth = width;
      });
  }

  @Builder
  private pageSurface() {
    ReaderRouteStackSurface({
      route: this.settingsSubroute(), initialRoot: this.embeddedWide ? undefined : 'settings-home', routeMotion: 'push',
      surfaceId: this.settingsStackSurfaceId(),
      extendsToWindowEdges: !this.embeddedWide,
      viewportWidth: this.paneWidth, reduceMotion: this.appReduceMotion,
      backGestureEnabled: this.settingsInputIsCurrent() && !this.anyBackupBusy() && this.resetDialogTicket === 0 && this.openSelect === '',
      content: (route: ReaderRouteSurfaceKey): void => { this.settingsPageContent(route); },
      onBack: (): boolean => this.settingsRouteBack(),
    });
  }

  private settingsStackSurfaceId(): string {
    return this.embeddedWide ? `reader-wide-settings-${this.activeSection}-subroute-stack` : 'reader-settings-subroute-stack';
  }

  private settingsSubroute(): ReaderRouteSurfaceKey {
    if (this.messagePreviewId.length > 0) return 'settings-message-preview';
    if (this.developerPageId.length > 0) return 'settings-developer';
    if (this.licensesPageId.length > 0) return 'settings-licenses';
    if (this.webdavConfigPageId.length > 0 && this.activeSection === 'backup') return 'settings-webdav-config';
    if (this.activeSection === 'about') return 'settings-about';
    if (this.activeSection === 'backup') return 'settings-backup';
    return this.activeSection === 'home' ? 'settings-home' : 'settings-general';
  }

  private settingsRouteBack(): boolean {
    if (!this.settingsInputIsCurrent()) return false;
    if (this.consumeTemporaryBack(this.temporaryBackIdentity)) return true;
    if (this.embeddedWide) { this.onBack(); return true; }
    if (this.activeSection === 'home') return false;
    this.onSectionChange('home');
    return true;
  }

  @Builder
  private settingsPageContent(route: ReaderRouteSurfaceKey) {
    if (route === 'settings-about') {
      ForEach([this.retainedAboutId], (identity: string): void => {
        SettingsAboutPage({
          embeddedWide: this.embeddedWide,
          headerTopSafeInset: this.headerTopSafeInset,
          identity,
          aboutInfo: this.aboutDisplayInfo(),
          developerModeValue: this.developerModeValue,
          canUnlockDeveloper: this.settingsSubroute() === 'settings-about',
          boundedOverlayVisible: this.pendingFeedbackVisible(),
          isPageCurrent: (id: string): boolean => this.aboutPageCurrent(id),
          isInputAllowed: (): boolean => this.settingsInputIsCurrent(),
          onBack: (id: string): void => this.closeAboutPage(id),
          onCopyBuild: (id: string): void => this.copyAboutBuild(id),
          onOpenLicenses: (id: string): void => this.openLicensesPage(id),
          onOpenDeveloper: (id: string): void => this.openDeveloperPage(id),
          boundedOverlayContent: (): void => { this.pendingFeedback(); },
        });
      }, (identity: string): string => identity);
    } else if (route === 'settings-message-preview') {
      ForEach([this.retainedMessagePreviewId], (identity: string): void => {
        ReaderMessagePreviewPage({
          embeddedWide: this.embeddedWide,
          headerTopSafeInset: this.headerTopSafeInset,
          previewEnabled: this.messagePreviewCurrent(identity),
          onBack: (): void => this.closeMessagePreview(identity),
          onBackHandlerChange: (handler: (() => boolean) | undefined): void => {
            if (this.messagePreviewCurrent(identity)) this.messagePreviewBackHandler = handler;
          },
        });
      }, (identity: string): string => identity);
    } else if (route === 'settings-developer') {
      ForEach([this.retainedDeveloperId], (identity: string): void => {
        SettingsDeveloperPage({
          embeddedWide: this.embeddedWide,
          headerTopSafeInset: this.headerTopSafeInset,
          identity,
          developerModeValue: this.developerModeValue,
          actionEnabled: this.settingBusinessCanToggle(),
          toggleBusy: this.settingToggleBusy(),
          boundedOverlayVisible: this.pendingFeedbackVisible(),
          isInputAllowed: (): boolean => this.settingsInputIsCurrent(),
          onBack: (id: string): void => {
            if (this.developerPageCurrent(id)) this.retireDeveloperPages();
          },
          onOpenMessagePreview: (id: string): void => this.openMessagePreview(id),
          onToggleDeveloperBoundary: (next: boolean, id: string): void => this.toggleDeveloperBoundary(next, id),
          onHideDeveloperTools: (id: string): void => this.hideDeveloperTools(id),
          operationFeedbackContent: (): void => { this.operationFeedback(); },
          boundedOverlayContent: (): void => { this.pendingFeedback(); },
        });
      }, (identity: string): string => identity);
    } else if (route === 'settings-licenses') {
      ForEach([this.retainedLicensesId], (identity: string): void => {
        SettingsLicensesPage({
          current: this.licensesPageCurrent(identity),
          embeddedWide: this.embeddedWide,
          headerTopSafeInset: this.headerTopSafeInset,
          onBack: (): void => {
            if (this.licensesPageCurrent(identity)) this.closeLicensesPage();
          },
          onBackHandlerChange: (handler: (() => boolean) | undefined): void => {
            if (this.licensesPageCurrent(identity)) this.licensesBackHandler = handler;
          },
        });
      }, (identity: string): string => identity);
    } else if (route === 'settings-webdav-config') {
      ForEach([this.retainedWebdavConfigId], (identity: string): void => {
        ReaderWebDavConfigPage({
          current: this.webdavConfigPageCurrent(identity),
          embeddedWide: this.embeddedWide,
          headerTopSafeInset: this.headerTopSafeInset,
          editingHost: this.backupEditingHost,
          onBack: (): void => {
            if (this.webdavConfigPageCurrent(identity)) this.closeWebDavConfigPage();
          },
          onSaved: (): void => {
            if (this.webdavConfigPageCurrent(identity)) {
              this.webdavConfigRevision += 1;
              this.closeWebDavConfigPage();
              this.showFeedbackToast('WebDAV 配置已保存', 'backup', this.navigationGeneration);
            }
          },
        });
      }, (identity: string): string => identity);
    } else if (route === 'settings-backup') {
      this.backupPage();
    } else {
      SettingsMainShellHost({
        shellState: this.buildMainShellState(route),
        homeScroller: this.homeScroller,
        isInputAllowed: (): boolean => this.settingsInputIsCurrent(),
        isGeneralInputCurrent: (): boolean => this.activeSection === 'general' && this.settingsInputIsCurrent(),
        onSectionChange: (section: 'home' | 'general'): void => {
          if (route !== this.settingsSubroute() || !this.settingsInputIsCurrent()) return;
          if (section === 'home' && this.consumeTemporaryBack(this.temporaryBackIdentity)) return;
          this.onSectionChange(section);
        },
        onBack: this.onBack,
        onOpenSourceManagement: this.onOpenSourceManagement,
        onOpenSync: this.onOpenSync,
        onRssRequested: this.onRssRequested,
        onDiscoverRequested: this.onDiscoverRequested,
        onPaneWidthChange: (width: number): void => { this.paneWidth = width; },
        onDispatchRecovery: (identity: string): void => this.dispatchRecoveryAction(identity),
        onOpenDestination: (pane: SettingsPane): void => this.openHomeDestination(pane),
        onSelectAppTheme: (index: number, identity: string): void => this.selectAppTheme(index, identity),
        onApplyNavigationPreference: (change: ReaderNavigationPreferenceChange, generation: number): void => {
          void this.applyNavigationPreference(generation, change);
        },
        onToggleSetting: (key: SettingsToggleKey, value: boolean, identity: string): void =>
          this.toggleSetting(key, value, identity),
        onToggleTtsPrivacy: (hidden: boolean, identity: string): void => {
          void this.saveTtsPrivacy(hidden, identity);
        },
        onShowSmartGestureFailure: (): void => this.showFeedbackToast('智慧手势偏好保存失败，请重试'),
        onRequestClearTextCache: (identity: string): void => this.requestClearTextCache(identity),
        onOpenDownloads: this.onOpenDownloads,
        onRequestRestoreDefaults: (): void => this.requestRestoreDefaults(),
        canOpenRenderMode: (generation: number): boolean => this.navigationPreferenceActionCurrent(generation),
        canOpenControlPlacement: (identity: string): boolean =>
          this.controlPlacementCurrent(identity) && !this.controlPlacementSaving && this.controlPlacementPending === 0,
        ownsSelection: (identity: string | undefined): boolean => this.ownsSelection(identity),
        onToggleSelection: (field: SettingsSelectField): void => this.toggleSelection(field),
        onRetireSelection: (): void => this.retireSelection(),
        onFinishSelectionClose: (identity: string): void => this.finishSelectionClose(identity),
        onSelectControlPlacement: (index: number, identity: string): void => this.selectControlPlacement(index, identity),
        boundedOverlayContent: (): void => { this.pendingFeedback(); },
      });
    }
  }

  @Builder
  private backupPage() {
    ReaderStandardPage({ floatingHeader: true, embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset, variant: 'settingsGeneral',
      scroller: this.backupScroller,
      editingHost: this.backupEditingHost,
      header: (): void => { this.backupPageHeader(); },
      content: (): void => { this.backupPageContent(); },
    });
  }

  @Builder
  private backupPageHeader() {
    PageBackBar({ floating: true, centered: true, elevation: 'floating', showBack: !this.embeddedWide,
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1, paneWidthVp: this.embeddedWide && this.paneWidth > 0 ? this.paneWidth : -1,
      title: '备份与恢复', onBack: (): void => { this.settingsRouteBack(); } });
  }

  @Builder
  private backupPageContent() {
    LocalRecoveryPanel({ navigationGeneration: this.navigationGeneration, showHeading: true, editingHost: this.backupEditingHost,
      externalRestoreRevision: this.backupRestoreRevision,
      externalBusy: this.webdavBackupBusy || this.systemMigrationSaving,
      isOpeningCurrent: (): boolean => this.activeSection === 'backup' && this.isOpeningCurrent(),
      isInputAllowed: (): boolean => this.backupInputIsCurrent() && !this.webdavBackupBusy && !this.systemMigrationSaving,
      onBusyChange: (busy: boolean): void => {
        if (this.activeSection === 'backup') this.backupBusy = busy;
      } });
    ReaderWebDavLibraryPanel({
      navigationGeneration: this.navigationGeneration,
      configurationId: String(this.webdavConfigRevision),
      editingHost: this.backupEditingHost,
      externalBusy: this.backupBusy || this.systemMigrationSaving,
      isInputAllowed: (): boolean => this.backupInputIsCurrent() && !this.backupBusy && !this.systemMigrationSaving,
      onOpenConfig: (): void => this.openWebDavConfigPage(),
      onBusyChange: (busy: boolean): void => {
        if (this.activeSection === 'backup') this.webdavBackupBusy = busy;
      },
      onRestoreStateChanged: (): void => {
        if (this.activeSection === 'backup' && this.isOpeningCurrent()) this.backupRestoreRevision += 1;
      },
    });
    this.systemMigrationCard();
  }

  @Builder
  private systemMigrationCard() {
    CategorySection({ title: '系统迁移' }) {
      ReaderFormRow({ label: '包含本地原书', showTopDivider: false,
        secondaryText: this.systemMigrationState === 'interrupted' ? '迁移待完成' : '',
        actionEnabled: !this.anyBackupBusy() && !this.systemMigrationSaving,
        onLabelAction: (): void => { void this.setSystemMigrationOriginals(!this.systemMigrationOriginals); } }) {
        ReaderToggle({ value: this.systemMigrationOriginals, accessibilityLabel: '包含本地原书',
          actionEnabled: !this.anyBackupBusy() && !this.systemMigrationSaving,
          onToggle: (enabled: boolean): void => { void this.setSystemMigrationOriginals(enabled); } });
      }
    }
  }

  private anyBackupBusy(): boolean {
    return this.backupBusy || this.webdavBackupBusy;
  }

  private async setSystemMigrationOriginals(enabled: boolean): Promise<void> {
    if (this.systemMigrationSaving || this.anyBackupBusy() || !this.backupInputIsCurrent()) return;
    const generation = this.navigationGeneration;
    this.systemMigrationSaving = true;
    try {
      const application = ReaderRuntimeOwner.current().getUIAbilityContext().getApplicationContext();
      await setReaderSystemMigrationIncludesOriginals(application, enabled);
    } catch (_) {
      this.showFeedbackToast('系统备份偏好保存失败，请重试', 'backup', generation);
    } finally {
      this.systemMigrationSaving = false;
    }
  }

  private backupInputIsCurrent(): boolean {
    return this.activeSection === 'backup' && this.settingsInputIsCurrent();
  }

  private aboutDisplayInfo(): SettingsAboutDisplayInfo {
    return {
      statusAvailable: this.aboutInfo.status === 'available',
      versionName: this.aboutInfo.versionName,
      versionDisplay: readerAppBuildDisplay(this.aboutInfo),
      versionCode: `${this.aboutInfo.versionCode}`,
      appBuildId: this.aboutInfo.appBuildId,
      appContentHash: this.aboutInfo.appContentHash,
    };
  }

  private aboutPageCurrent(identity: string): boolean {
    return identity.length > 0 && identity === this.aboutPageId && this.mounted && this.activeSection === 'about' &&
      this.isOpeningCurrent() && ReaderRuntimeOwner.isCurrent(this.themeOwner);
  }

  private prepareAboutSection(): void {
    if (this.activeSection !== 'about') return;
    this.retainedAboutId = `about:${++settingsSelectionGeneration}`;
    this.aboutPageId = this.retainedAboutId;
  }

  private closeAboutPage(identity: string): void {
    if (!this.aboutPageCurrent(identity) || !this.settingsInputIsCurrent()) return;
    this.onSectionChange('home');
  }

  private showAboutFeedback(message: string, identity: string): void {
    this.transientFeedback.show(() => this.getUIContext(), { message },
      (): boolean => this.aboutPageCurrent(identity) && this.settingsInputIsCurrent());
  }

  private copyAboutBuild(identity: string): void {
    if (!this.aboutPageCurrent(identity) || !this.settingsInputIsCurrent()) return;
    const value = readerAppBuildCopy(this.aboutInfo);
    if (!value) return;
    try { copyReaderBuildIdentity(value); this.showAboutFeedback('已复制完整构建信息', identity); }
    catch (_) { if (this.aboutPageCurrent(identity)) this.showAboutFeedback('复制失败，请重试', identity); }
  }

  private licensesPageCurrent(identity: string): boolean {
    return identity !== '' && identity === this.licensesPageId && this.aboutPageCurrent(this.aboutPageId) &&
      this.settingsInputIsCurrent();
  }

  private openLicensesPage(identity: string): void {
    if (!this.aboutPageCurrent(identity) || !this.settingsInputIsCurrent() || this.settingsSubroute() !== 'settings-about') return;
    this.retainedLicensesId = `licenses:${++settingsSelectionGeneration}`;
    this.licensesPageId = this.retainedLicensesId;
  }

  private closeLicensesPage(): void {
    this.licensesPageId = '';
    this.licensesBackHandler = undefined;
  }

  private webdavConfigPageCurrent(identity: string): boolean {
    return identity !== '' && identity === this.webdavConfigPageId && this.activeSection === 'backup' &&
      this.settingsInputIsCurrent();
  }

  private openWebDavConfigPage(): void {
    if (!this.backupInputIsCurrent() || this.anyBackupBusy()) return;
    this.retainedWebdavConfigId = `webdav-config:${++settingsSelectionGeneration}`;
    this.webdavConfigPageId = this.retainedWebdavConfigId;
  }

  private closeWebDavConfigPage(): void {
    this.webdavConfigPageId = '';
  }

  private settingsNavigationCurrent(): boolean {
    return this.mounted && this.activeSection === 'general' && !this.resetInFlight &&
      ReaderRuntimeOwner.isCurrent(this.themeOwner);
  }

  private settingsInputIsCurrent(identity: string = this.temporaryBackIdentity): boolean {
    return this.appForeground && this.mounted && identity === this.temporaryBackIdentity && this.isOpeningCurrent() &&
      (this.isInputAllowed?.() ?? true);
  }

  private generalConfirmationCurrent(identity: string): boolean {
    return identity === this.temporaryBackIdentity && this.settingsNavigationCurrent() && this.developerPageId === '';
  }

  private developerPageCurrent(identity: string): boolean {
    return identity.length > 0 && identity === this.developerPageId && this.aboutPageCurrent(this.aboutPageId);
  }

  private messagePreviewCurrent(identity: string): boolean {
    return identity.length > 0 && identity === this.messagePreviewId && this.developerPageCurrent(this.developerPageId);
  }

  private openDeveloperPage(identity: string): void {
    if (!this.aboutPageCurrent(identity) || !this.settingsInputIsCurrent() || this.settingsSubroute() !== 'settings-about' ||
      (!this.developerToolsUnlocked && !this.developerModeValue)) return;
    this.nativeAlertOwner.retire();
    this.retireSelection(true);
    this.appThemeControlGeneration += 1;
    this.retainedDeveloperId = `developer:${++settingsSelectionGeneration}`;
    this.developerPageId = this.retainedDeveloperId;
  }

  private openMessagePreview(identity: string): void {
    if (!this.developerPageCurrent(identity) || this.messagePreviewId !== '') return;
    this.messagePreviewBackHandler = undefined;
    this.retainedMessagePreviewId = `message-preview:${++settingsSelectionGeneration}`;
    this.messagePreviewId = this.retainedMessagePreviewId;
  }

  private closeMessagePreview(identity: string): void {
    if (identity.length === 0 || identity !== this.messagePreviewId) return;
    this.messagePreviewId = '';
    this.messagePreviewBackHandler = undefined;
  }

  private retireDeveloperPages(): void {
    this.closeMessagePreview(this.messagePreviewId);
    this.developerPageId = '';
  }

  private onActiveSectionChanged(): void {
    this.backupBusy = false;
    this.webdavBackupBusy = false;
    if (this.activeSection === 'backup') {
      try { this.backupScroller.scrollEdge(Edge.Top); } catch (_unbound) { /* Backup Scroll may not be bound yet when the section switches. */ }
    }
    this.onAppearanceSaveHostChanged();
    this.appThemeControlGeneration += 1;
    this.resetSectionRevision += 1;
    if (this.aboutPageId.length > 0) this.transientFeedback.reset();
    this.aboutPageId = '';
    this.closeLicensesPage();
    this.closeWebDavConfigPage();
    this.nativeAlertOwner.retire();
    this.retireResetDialog();
    this.retireSelection(true);
    this.retireDeveloperPages();
    if (this.mounted) this.prepareAboutSection();
  }

  private toggleDeveloperBoundary(value: boolean, identity: string): void {
    if (!this.developerPageCurrent(identity) || this.messagePreviewId !== '') return;
    this.toggleSetting('developerMode', value);
  }

  private hideDeveloperTools(identity: string): void {
    if (!this.developerPageCurrent(identity) || this.messagePreviewId !== '' || !this.settingCanToggle(this.temporaryBackIdentity)) return;
    this.developerToolsUnlocked = false;
    if (this.developerModeValue) this.toggleSetting('developerMode', false);
    this.retireDeveloperPages();
  }

  private openHomeDestination(pane: SettingsPane): void {
    // Read before the destination retires this opening and detaches its Scroll.
    try { this.onHomeScrollDeparture(this.homeScroller.currentOffset().yOffset); }
    catch (_detached) { /* Home Scroll may already be detached; departure offset is optional. */ }
    switch (pane) {
      case 'general':
      case 'backup':
      case 'about': this.onSectionChange(pane); break;
      case 'source': this.onOpenSourceManagement(); break;
      case 'rulesManagement': this.onOpenRulesManagement(); break;
      case 'sync': this.onOpenSync(); break;
      case 'bookshelfSettings': this.onOpenBookshelfSettings(); break;
      case 'downloads': this.onOpenDownloads(); break;
    }
  }

  private recovery(): ReaderRecoveryView { return readerRecoveryView(this.operation.receipt, this.operation.readFacts); }

  private recoveryActionIdentities(): string[] {
    return settingsRecoveryActionIdentities(this.temporaryBackIdentity, this.recovery(), this.operation, this.cacheCleanup);
  }

  private showReadRecovery(): boolean {
    return !settingsHasPendingSettings(this.operation) && this.recovery().canRetry;
  }

  private readRecoveryIdentities(): string[] {
    return this.recoveryActionIdentities().filter((identity: string): boolean => settingsRecoveryActionKind(identity) === 'read');
  }

  private recoveryActionCurrent(identity: string): boolean {
    return this.mounted && ReaderRuntimeOwner.isCurrent(this.themeOwner) && this.recoveryActionIdentities().includes(identity);
  }

  private dispatchRecoveryAction(identity: string): void {
    if (!this.settingsInputIsCurrent() || this.openSelect !== '' || this.resetInFlight || !this.recoveryActionCurrent(identity)) return;
    const generation = settingsRecoveryActionGeneration(identity);
    const kind = settingsRecoveryActionKind(identity);
    if (kind === 'read') this.onReconcile(generation);
    else if (kind === 'accepted') this.onRetryAccepted(generation);
    else if (kind === 'cache-read') this.onReconcileCache(generation);
    else if (kind === 'cache-continue') this.onContinueCache(generation);
  }

  @Builder
  private operationFeedback() {
    SettingsOperationFeedback({
      resetInFlight: this.resetInFlight,
      cacheBusy: this.cacheCleanup?.busy === true,
      cacheMessage: this.cacheCleanup?.operation.message ?? '',
      showReadRecovery: this.showReadRecovery(),
      readRecoveryIdentities: this.readRecoveryIdentities(),
      onDispatchRecovery: (identity: string): void => this.dispatchRecoveryAction(identity),
    });
  }

  private onAppearanceSaveHostChanged(): void {
    const owner = this.themeOwner;
    if (this.mounted && owner !== undefined && ReaderRuntimeOwner.isCurrent(owner))
      this.updateAppearanceSaveRecovery(owner, owner.getAppearanceStore().saveState());
  }

  private updateAppearanceSaveRecovery(owner: ReaderRuntimeOwner, state: ReaderAppearanceSaveState): void {
    if (!this.mounted || owner !== this.themeOwner || !ReaderRuntimeOwner.isCurrent(owner)) return;
    const identity = JSON.stringify([this.temporaryBackIdentity, this.navigationGeneration, this.activeSection, state.revision]);
    const generation = identity === this.appearanceSaveRecoveryIdentity ? this.appearanceSaveRecovery.generation :
      this.appearanceSaveRecovery.generation + 1;
    this.appearanceSaveRecoveryIdentity = identity;
    this.appearanceSaveRevision = state.revision;
    this.appearanceSaveRecoveryBusy = state.retrying;
    this.appearanceSaveRecovery = { visible: state.unconfirmed,
      message: state.unconfirmed ? '外观设置保存尚未确认，当前选择已保留。' : '',
      canRetry: state.canRetry, generation };
  }

  private retryAppearanceSave(identity: string, generation: number): void {
    if (!this.settingsInputIsCurrent() || this.openSelect !== '' || this.resetInFlight ||
      identity !== this.appearanceSaveRecoveryIdentity || generation !== this.appearanceSaveRecovery.generation ||
      identity !== JSON.stringify([this.temporaryBackIdentity, this.navigationGeneration, this.activeSection, this.appearanceSaveRevision])) return;
    const owner = this.themeOwner;
    if (owner === undefined || !ReaderRuntimeOwner.isCurrent(owner)) return;
    const store = owner.getAppearanceStore();
    const state = store.saveState();
    if (!state.canRetry || state.revision !== this.appearanceSaveRevision) return;
    void store.retrySave(state.revision).catch((_error: Error): void => { /* The original Store retains and republishes recovery. */ });
  }

  private pendingFeedbackVisible(): boolean {
    return this.settingsInputIsCurrent() && !this.resetInFlight && this.openSelect === '' &&
      (settingsHasPendingSettings(this.operation) || settingsHasPendingCleanup(this.cacheCleanup) ||
        this.appearanceSaveRecovery.visible || this.hasPendingControlPlacement() || this.hasPendingNavigationAppearance());
  }

  private hasPendingNavigationAppearance(): boolean {
    return this.activeSection === 'general' && this.navigationSavePending;
  }

  private navigationPreferenceActionCurrent(generation: number): boolean {
    return generation === this.navigationGeneration && this.settingsInputIsCurrent() &&
      this.settingsNavigationCurrent() && this.openSelect === '' && this.resetDialogTicket === 0 && !this.navigationSaving;
  }

  private async applyNavigationPreference(generation: number, change?: ReaderNavigationPreferenceChange): Promise<void> {
    if (!this.navigationPreferenceActionCurrent(generation) || this.navigationSavePending !== (change === undefined)) return;
    this.navigationSaving = true;
    try {
      if (change === undefined) await ReaderNavigationAppearancePreferences.retry();
      else await ReaderNavigationAppearancePreferences.save(change);
    } catch (_) { /* The preference owner retains the original write for retry. */ }
    finally { this.navigationSaving = false; }
  }

  @Builder
  private pendingFeedback() {
    SettingsPendingFeedbackGroup({
      props: settingsBuildPendingFeedbackProps({
        temporaryBackIdentity: this.temporaryBackIdentity,
        navigationGeneration: this.navigationGeneration,
        operation: this.operation,
        cacheCleanup: this.cacheCleanup,
        recoveryView: this.recovery(),
        appearanceView: this.appearanceSaveRecovery,
        appearanceIdentity: this.appearanceSaveRecoveryIdentity,
        appearanceBusy: this.appearanceSaveRecoveryBusy,
        hasPendingNavigationAppearance: this.hasPendingNavigationAppearance(),
        navigationSaving: this.navigationSaving,
        hasPendingControlPlacement: this.hasPendingControlPlacement(),
        controlPlacementHostIdentity: this.controlPlacementHostIdentity(),
        controlPlacementPending: this.controlPlacementPending,
        controlPlacementSaving: this.controlPlacementSaving,
      }),
      onDispatchRecovery: (identity: string): void => this.dispatchRecoveryAction(identity),
      onRetryAppearance: (identity: string, generation: number): void => this.retryAppearanceSave(identity, generation),
      onRetryNavigationAppearance: (generation: number): void => { void this.applyNavigationPreference(generation); },
      onRetryControlPlacement: (ticket: string, generation: number): void => this.retryControlPlacement(ticket, generation),
    });
  }

  private buildMainShellState(route: ReaderRouteSurfaceKey): SettingsMainShellState {
    return {
      activeSection: route === 'settings-home' ? 'home' : 'general',
      routeCurrent: route === this.settingsSubroute(),
      embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      homeScrollY: this.homeScrollY,
      navigationGeneration: this.navigationGeneration,
      sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
      homeScrollTopRequest: this.homeScrollTopRequest,
      hostPaneWidth: this.paneWidth,
      expandedLayout: this.expandedLayout,
      wideWindow: this.wideWindow,
      temporaryBackIdentity: this.temporaryBackIdentity,
      appThemeControlIdentity: this.appThemeControlIdentity(),
      controlPlacementHostIdentity: this.controlPlacementHostIdentity(),
      tapBottomScrollTopValue: this.tapBottomScrollTopValue,
      crashLogValue: this.crashLogValue,
      wideNavigationRailValue: this.wideNavigationRailValue,
      controlPlacementPending: this.controlPlacementPending,
      controlPlacementSaving: this.controlPlacementSaving,
      toggleBusy: this.settingToggleBusy(),
      tapBottomCanToggle: this.settingBusinessCanToggle('tapBottomScrollTop'),
      reduceMotionCanToggle: this.settingBusinessCanToggle('reduceMotion'),
      wideRailCanToggle: this.settingBusinessCanToggle('wideNavigationRail'),
      crashLogCanToggle: this.settingBusinessCanToggle('crashLog'),
      resetInFlight: this.resetInFlight,
      resetTriggerId: this.resetTriggerId(this.temporaryBackIdentity),
      showReadRecovery: this.showReadRecovery(),
      readRecoveryIdentities: this.readRecoveryIdentities(),
      ttsHideLockScreenTitle: this.ttsHideLockScreenTitle,
      ttsPrivacySaving: this.ttsPrivacySaving,
      boundedOverlayVisible: route === this.settingsSubroute() && this.pendingFeedbackVisible(),
      openSelect: this.openSelect,
      selectionField: this.selectionField,
      selectionId: this.selectionId,
      controlAlignment: this.controlAlignment,
      operation: this.operation,
      cacheCleanup: this.cacheCleanup,
    };
  }

  private onOperationChanged(): void {
    const identity = settingsOperationFeedbackIdentity(this.operation);
    if (!this.mounted || identity === this.lastOperationFeedback) return;
    this.lastOperationFeedback = identity;
    if (this.operation.action === 'reset' && (this.activeSection !== 'general' || !this.isOpeningCurrent())) return;
    if (this.operation.receipt?.facts.fact === 'refreshing' || this.operation.readFacts?.fact === 'refreshing') {
      this.lastOperationToast = '';
      return;
    }
    const writeNotDispatched = this.operation.action !== 'reset' &&
      this.operation.receipt?.receipt.fact === 'notDispatched';
    if (!settingsHasPendingSettings(this.operation) && this.recovery().visible && (writeNotDispatched ||
      this.operation.readFacts?.fact === 'refreshFailed' || this.operation.receipt?.receipt.fact === 'confirmedRefreshFailed')) {
      const message = writeNotDispatched ? '当前设置未保存，请重试' : this.recovery().message;
      if (message !== this.lastOperationToast) { this.lastOperationToast = message; this.showFeedbackToast(message); }
    }
  }

  private showFeedbackToast(message: string, section: SettingsSection = 'general',
    generation: number = this.navigationGeneration): void {
    const identity = this.temporaryBackIdentity;
    const current = (): boolean => this.activeSection === section && this.navigationGeneration === generation &&
      this.settingsInputIsCurrent(identity);
    if (message.length === 0 || !current()) return;
    try { this.transientFeedback.show(() => this.getUIContext(), { message, duration: READER_FEEDBACK_EXTENDED_MS }, current); } catch (_) { /* Feedback toast is best-effort; the page may have lost its UI context. */ }
  }
  private selectControlPlacement(index: number, identity: string): void {
    const current = (): boolean => this.controlPlacementCurrent(identity);
    if (!current() || this.controlPlacementSaving || this.controlPlacementPending !== 0 ||
      !Number.isInteger(index) || index < 0 || index > 2) return;
    this.controlPlacementSaving = true;
    void ReaderControlPlacementPreferences.select(readerControlAlignment(['left', 'center', 'right'][index]), current)
      .then((result): void => {
        if (result === 'notDispatched' && current()) this.showFeedbackToast('控制栏位置未保存，请重试');
      }).finally((): void => { this.controlPlacementSaving = false; });
  }

  private hasPendingControlPlacement(): boolean {
    return this.controlPlacementPending > 0 && this.controlPlacementCurrent(this.controlPlacementHostIdentity());
  }

  private retryControlPlacement(ticket: string, generation: number): void {
    const identity = (JSON.parse(ticket) as string[])[0];
    const current = (): boolean => this.controlPlacementCurrent(identity) && this.controlPlacementPending === generation;
    if (this.controlPlacementSaving || generation <= 0 || generation !== Number((JSON.parse(ticket) as string[])[1]) || !current()) return;
    this.controlPlacementSaving = true;
    void ReaderControlPlacementPreferences.retry(generation, current)
      .finally((): void => { this.controlPlacementSaving = false; });
  }

  private controlPlacementHostIdentity(): string {
    return JSON.stringify([this.temporaryBackIdentity, this.navigationGeneration]);
  }

  private controlPlacementCurrent(identity: string): boolean {
    return identity === this.controlPlacementHostIdentity() && this.settingsInputIsCurrent() && this.settingsNavigationCurrent() &&
      this.developerPageId === '' && this.openSelect === '';
  }

  private async saveTtsPrivacy(hidden: boolean, identity: string): Promise<void> {
    const current = (): boolean => this.activeSection === 'general' && this.settingsInputIsCurrent(identity);
    if (!current() || this.ttsPrivacySaving) return;
    this.ttsPrivacySaving = true;
    try {
      await ReaderTtsPrivacyPreferences.setHidden(hidden, current);
    } catch (_) {
      if (current()) this.showFeedbackToast('锁屏隐私偏好保存失败，请重试');
    } finally {
      this.ttsPrivacySaving = false;
    }
  }
  private onSnapshotChanged(): void {
    this.syncSnapshotValues();
  }

  private syncSnapshotValues(): void {
    this.tapBottomScrollTopValue = this.snapshot.tapBottomScrollTop;
    this.crashLogValue = this.snapshot.crashLog;
    this.developerModeValue = this.snapshot.developerMode;
    this.wideNavigationRailValue = this.snapshot.wideNavigationRail;
  }

  private settingToggleBusy(): boolean {
    return this.operation.receipt?.facts.fact === 'refreshing';
  }

  private settingBusinessCanToggle(key?: GeneralSettingsKey): boolean {
    return (key !== 'reduceMotion' || !this.systemReduceMotion) &&
      !this.resetInFlight && !this.settingToggleBusy() && this.operation.receipt?.receipt.confirmation !== 'unknown';
  }

  private settingCanToggle(identity: string, key?: GeneralSettingsKey): boolean {
    return this.settingsInputIsCurrent(identity) && ReaderRuntimeOwner.isCurrent(this.themeOwner) &&
      this.settingBusinessCanToggle(key);
  }

  private toggleSetting(
    key: GeneralSettingsKey | SettingsToggleKey,
    value: boolean,
    identity: string = this.temporaryBackIdentity,
  ): void {
    if (!this.settingCanToggle(identity, key)) return;
    if (key === 'wideNavigationRail' && !isReaderProductSurfaceEnabled('wideNavigationRail')) return;
    // The Settings owner publishes the accepted snapshot before/after its
    // actual IO. The page never paints an unaccepted optimistic mirror.
    this.lastOperationToast = '';
    this.onToggle(key, value);
  }

  private appThemeControlIdentity(): string {
    return `${this.temporaryBackIdentity}:theme:${this.appThemeControlGeneration}`;
  }

  private appThemeControlIsCurrent(identity: string): boolean {
    return identity === this.appThemeControlIdentity() && this.settingsNavigationCurrent() &&
      this.developerPageId === '' && this.isOpeningCurrent();
  }

  private selectAppTheme(index: number, identity: string): void {
    const current = (): boolean => this.appThemeControlIsCurrent(identity);
    if (!this.settingsInputIsCurrent() || !current() || (index !== 0 && index !== 1 && index !== 2)) return;
    void this.onSelectAppTheme(index === 0 ? 'system' : index === 1 ? 'day' : 'night')
      .catch((error: Error): void => {
        if (!current() || error instanceof ReaderAppearanceSaveUnconfirmedError) return;
        try { this.transientFeedback.show(() => this.getUIContext(), {
          message: '主题暂时无法修改，请重试',
        }, (): boolean => current()); } catch (_notice) { /* Feedback cannot rewrite the accepted choice. */ }
      });
  }

  private requestClearTextCache(identity: string): void {
    const current = (): boolean => this.canClearTextCache(identity);
    if (!current()) return;
    try {
      this.nativeAlertOwner.present((native: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(native), 'confirmation', {
        title: '清理文字缓存',
        message: '清理可重新获取的文字正文与正文图片。保留下载任务、受保护内容、书籍、阅读进度和书签。',
        primaryButton: { value: '取消', action: (): void => {} },
        secondaryButton: { value: settingsCacheActionLabel(this.cacheCleanup), fontColor: readerAppColor('TOK_MESSAGE_DANGER', this.appThemeScheme),
          action: (): void => this.clearTextCache(identity) },
      }, current);
    } catch (_error) { /* Detached UIContext or native alert failure must not crash click handler. */ }
  }

  private canClearTextCacheBusiness(): boolean {
    return this.cacheCleanup?.busy !== true && !settingsHasPendingCleanup(this.cacheCleanup);
  }

  private canClearTextCache(identity: string): boolean {
    return this.settingsInputIsCurrent(identity) && this.generalConfirmationCurrent(identity) && this.isOpeningCurrent() &&
      this.canClearTextCacheBusiness();
  }

  private clearTextCache(identity: string): void {
    if (!this.canClearTextCache(identity)) return;
    void this.onClearCache().catch((): void => {
      if (this.generalConfirmationCurrent(identity) && this.isOpeningCurrent())
        this.showFeedbackToast('清理状态暂不可用，请稍后重试');
    });
  }

  private onCacheCleanupChanged(): void {
    const identity = settingsCacheFeedbackIdentity(this.cacheCleanup);
    if (!this.mounted || !this.isOpeningCurrent() || identity === this.lastCacheFeedback) return;
    this.lastCacheFeedback = identity;
    if (this.cacheCleanup !== undefined && !this.cacheCleanup.busy && !settingsHasPendingCleanup(this.cacheCleanup))
      this.showFeedbackToast(this.cacheCleanup.operation.message ?? '');
  }

  // 展开面板: SettingsShell 根 Stack 即全高 overlay 宿主, 面板相对位置 = 触发条全局坐标
  // - 宿主原点。面板落在宿主 bounds 内 → 所有选项可点。
  private toggleSelection(field: SettingsSelectField): void {
    if (this.openSelect === field) { this.retireSelection(); return; }
    this.openSelect = field;
    this.selectionField = field;
    this.selectionId = `${field}:${++settingsSelectionGeneration}`;
  }

  private retireSelection(immediate: boolean = false): void {
    this.openSelect = '';
    if (immediate) this.finishSelectionClose(this.selectionId);
  }

  private finishSelectionClose(identity: string): void {
    if (this.openSelect !== '' || identity !== this.selectionId) return;
    this.selectionField = '';
    this.selectionId = '';
  }

  private ownsSelection(identity: string | undefined): boolean {
    return this.mounted && identity !== undefined && identity.length > 0 && identity === this.selectionId &&
      this.selectionField !== '' && this.selectionField === this.openSelect;
  }

  private requestRestoreDefaults(): void {
    const identity = this.temporaryBackIdentity;
    if (!this.settingsInputIsCurrent(identity) || !this.generalConfirmationCurrent(identity) ||
      this.resetDialogTicket > 0 || this.openSelect.length > 0) return;
    this.resetDialogTicket = ++this.resetDialogSerial;
    this.resetDialogWanted = true;
    this.resetCoverVisible = true;
  }

  private resetCoverOptions(ticket: number, identity: string): ContentCoverOptions {
    return {
      modalTransition: ModalTransition.NONE, backgroundColor: Color.Transparent,
      onAppear: (): void => {
        if (!this.mounted || identity !== this.temporaryBackIdentity || ticket !== this.resetDialogTicket) return;
        if (this.resetDialogWanted) this.resetFrameVisible = true;
        else this.resetCoverVisible = false;
      },
      onWillDismiss: (_action: DismissContentCoverAction): void => this.closeResetDialog(ticket),
      onDisappear: (): void => {
        if (ticket <= 0 || ticket !== this.resetDialogTicket) return;
        this.retireResetDialog();
        this.restoreResetFocus(identity);
      },
    };
  }

  private resetTriggerId(identity: string): string { return `${identity}:restore-defaults`; }

  private restoreResetFocus(identity: string): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.settingsInputIsCurrent(identity) || this.activeSection !== 'general' ||
          this.resetDialogTicket > 0 || this.resetInFlight) return;
        try { context.getFocusController().requestFocus(this.resetTriggerId(identity)); } catch (_) { /* Reset trigger may be gone after the dialog closes; focus is best-effort. */ }
      }));
    } catch (_) { /* Page may be unmounted before the post-layout frame can be scheduled. */ }
  }

  private closeResetDialog(ticket: number): void {
    if (ticket <= 0 || ticket !== this.resetDialogTicket || !this.resetDialogWanted) return;
    this.resetDialogWanted = false;
    this.resetFrameVisible = false;
    if (!this.resetFrameAttached) this.resetCoverVisible = false;
  }

  private retireResetDialog(): void {
    for (const lease of this.resetDialogChromeLeases.values()) lease.release();
    this.resetDialogChromeLeases.clear();
    this.resetDialogTicket = 0;
    this.resetDialogWanted = false;
    this.resetFrameAttached = false;
    this.resetFrameVisible = false;
    this.resetCoverVisible = false;
  }

  private acquireResetDialogChrome(ticket: number, identity: string): void {
    if (ticket !== this.resetDialogTicket) return;
    this.resetFrameAttached = true;
    const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(`settings-reset-dialog:${ticket}`,
      readerAppScrimmedStatusChrome(this.appThemeScheme, readerAppColor('app.scrim.warmModal', this.appThemeScheme)), {
        owner: 'settings-reset-dialog',
        routeGeneration: this.navigationGeneration,
        mountId: identity,
        accepts: (): boolean => this.mounted && ticket === this.resetDialogTicket && identity === this.temporaryBackIdentity,
      });
    const previousLease = this.resetDialogChromeLeases.get(ticket);
    this.resetDialogChromeLeases.set(ticket, nextLease);
    previousLease?.release();
  }

  private releaseResetDialogChrome(ticket: number): void {
    const lease = this.resetDialogChromeLeases.get(ticket);
    if (lease !== undefined) {
      this.resetDialogChromeLeases.delete(ticket);
      lease.release();
    }
  }

  @Builder
  private resetDialogCover() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.resetFrameVisible) {
        ForEach([this.resetDialogTicket], (ticket: number): void => {
          SettingsResetDialogLayer({
            ticket,
            identity: this.temporaryBackIdentity,
            onClose: (dialogTicket: number): void => this.closeResetDialog(dialogTicket),
            onAction: (dialogTicket: number, identity: string, action: string): void =>
              this.chooseResetDialog(dialogTicket, identity, action),
            onAppearDialog: (dialogTicket: number, identity: string): void =>
              this.acquireResetDialogChrome(dialogTicket, identity),
            onDisappearDialog: (dialogTicket: number): void => this.releaseResetDialogChrome(dialogTicket),
            onTransitionEnd: (entering: boolean, dialogTicket: number): void => {
              if (!entering && dialogTicket === this.resetDialogTicket && !this.resetDialogWanted) this.resetCoverVisible = false;
            },
          });
        }, (ticket: number): string => ticket.toString());
      }
    }.id(this.resetLayoutOverlay?.id()).width('100%').height('100%').hitTestBehavior(HitTestMode.Default)
      .onAppear((): void => this.resetLayoutOverlay?.mount(this.getUIContext()))
      .onDisAppear((): void => this.resetLayoutOverlay?.unmount())
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL]);
  }

  private chooseResetDialog(ticket: number, identity: string, action: string): void {
    if (!this.resetDialogWanted || ticket !== this.resetDialogTicket ||
      !this.settingsInputIsCurrent(identity) || !this.generalConfirmationCurrent(identity)) return;
    if (action !== 'cancel' && action !== 'confirm') return;
    this.closeResetDialog(ticket);
    if (action === 'confirm') void this.performRestoreDefaults(identity);
  }

  private async performRestoreDefaults(identity: string): Promise<void> {
    if (!this.settingsInputIsCurrent(identity) || !this.generalConfirmationCurrent(identity) || !this.isOpeningCurrent()) return;
    this.resetInFlight = true;
    const revision = ++this.resetRevision;
    const sectionRevision = this.resetSectionRevision;
    let message = '';
    let result: CommitReadbackSummary | undefined;
    try {
      result = await this.onRestoreDefaults();
    } catch (_) { /* A missing reply supplies no reset receipt. */ }
    if (!this.mounted || identity !== this.temporaryBackIdentity || revision !== this.resetRevision) return;
    this.resetInFlight = false;
    if (!this.generalConfirmationCurrent(identity) || !this.isOpeningCurrent() || sectionRevision !== this.resetSectionRevision) return;
    if (result?.fact === 'confirmedCurrent') {
      this.developerToolsUnlocked = false;
      message = '已恢复界面与阅读设置';
    } else if (result === undefined || result.fact === 'notDispatched') {
      message = '恢复未完成，请重试';
    }
    // Pending writes and failed readback already use the owner's recovery projection.
    this.showFeedbackToast(message);
    if (this.resetDialogTicket === 0) this.restoreResetFocus(identity);
  }
}
