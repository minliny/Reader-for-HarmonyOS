import type {
  ReaderNavigationPreferenceChange,
  ReaderNavigationPreferences,
  ReaderRenderMode,
} from '../../../common/HarmonyCapabilityPolicy';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerWidthClassWithHint } from '../../../ui/foundation/ReaderWidthClass';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { SettingsCacheCleanupSnapshot } from '../application/SettingsCacheCleanupOwner';
import type { SettingsOperationProjection } from '../application/SettingsOrchestrator';
import type { SettingsPane } from '../presentation/SettingsNavigationItems';
import { readerRenderModeLabel } from './NavigationAppearanceSettings';
import {
  SettingsGeneralSection,
  SettingsHomeSection,
  type SettingsGeneralViewModel,
  type SettingsToggleKey,
} from './SettingsGeneralSection';
import {
  settingsCacheActionLabel,
  settingsCacheActionSummary,
  settingsControlAlignmentLabel,
  settingsHasPendingCleanup,
  settingsSelectOptions,
} from './SettingsRecoveryHelpers';
import { SettingsSelectOverlay, type SettingsSelectField } from './SettingsSelectOverlay';
import { SettingsShell } from './SettingsShell';

export interface SettingsMainShellState {
  activeSection: 'home' | 'general';
  routeCurrent: boolean;
  embeddedWide: boolean;
  headerTopSafeInset: number;
  homeScrollY: number;
  navigationGeneration: number;
  sharedBottomNavigationHeight: number;
  homeScrollTopRequest: number;
  hostPaneWidth: number;
  expandedLayout: boolean;
  wideWindow: boolean;
  temporaryBackIdentity: string;
  appThemeControlIdentity: string;
  controlPlacementHostIdentity: string;
  tapBottomScrollTopValue: boolean;
  crashLogValue: boolean;
  wideNavigationRailValue: boolean;
  controlPlacementPending: number;
  controlPlacementSaving: boolean;
  toggleBusy: boolean;
  tapBottomCanToggle: boolean;
  reduceMotionCanToggle: boolean;
  wideRailCanToggle: boolean;
  crashLogCanToggle: boolean;
  resetInFlight: boolean;
  resetTriggerId: string;
  showReadRecovery: boolean;
  readRecoveryIdentities: string[];
  ttsHideLockScreenTitle: boolean;
  ttsPrivacySaving: boolean;
  boundedOverlayVisible: boolean;
  openSelect: SettingsSelectField | '';
  selectionField: SettingsSelectField | '';
  selectionId: string;
  controlAlignment: string;
  operation: SettingsOperationProjection;
  cacheCleanup: SettingsCacheCleanupSnapshot | undefined;
}

export const EMPTY_SETTINGS_MAIN_SHELL_STATE: SettingsMainShellState = {
  activeSection: 'home',
  routeCurrent: true,
  embeddedWide: false,
  headerTopSafeInset: 0,
  homeScrollY: 0,
  navigationGeneration: 0,
  sharedBottomNavigationHeight: -1,
  homeScrollTopRequest: 0,
  hostPaneWidth: 0,
  expandedLayout: false,
  wideWindow: false,
  temporaryBackIdentity: '',
  appThemeControlIdentity: '',
  controlPlacementHostIdentity: '',
  tapBottomScrollTopValue: true,
  crashLogValue: true,
  wideNavigationRailValue: false,
  controlPlacementPending: 0,
  controlPlacementSaving: false,
  toggleBusy: false,
  tapBottomCanToggle: true,
  reduceMotionCanToggle: true,
  wideRailCanToggle: true,
  crashLogCanToggle: true,
  resetInFlight: false,
  resetTriggerId: '',
  showReadRecovery: false,
  readRecoveryIdentities: [],
  ttsHideLockScreenTitle: false,
  ttsPrivacySaving: false,
  boundedOverlayVisible: false,
  openSelect: '',
  selectionField: '',
  selectionId: '',
  controlAlignment: 'center',
  operation: { action: 'load' },
  cacheCleanup: undefined,
};

@Component
export struct SettingsMainShellHost {
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerSystemReduceMotion') private systemReduceMotion: boolean = false;
  @StorageProp('readerAppThemeMode') private appThemeMode: string = 'system';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerNavigationAppearanceSavePending') private navigationSavePending: boolean = false;

  @Prop shellState: SettingsMainShellState = EMPTY_SETTINGS_MAIN_SHELL_STATE;
  @State private languageValue: string = '简体中文';
  @State private startupValue: string = '书架';
  @State private selectAnchor: ReaderRectVp = new ReaderRectVp();
  @State private originX: number = 0;
  @State private originY: number = 0;
  @State private paneWidth: number = 0;
  private pendingOpenSelect: SettingsSelectField | '' = '';
  @State private paneHeight: number = 0;
  private selectAnchors: Map<SettingsSelectField, ReaderRectVp> = new Map();

  homeScroller: Scroller = new Scroller();

  isInputAllowed: () => boolean = (): boolean => false;
  isGeneralInputCurrent: () => boolean = (): boolean => false;
  onSectionChange: (section: 'home' | 'general') => void = (_section: 'home' | 'general'): void => {};
  onBack: () => void = (): void => {};
  onOpenSourceManagement: () => void = (): void => {};
  onOpenSync: () => void = (): void => {};
  onRssRequested: () => void = (): void => {};
  onDiscoverRequested: () => void = (): void => {};
  onPaneWidthChange: (width: number) => void = (_width: number): void => {};
  onDispatchRecovery: (identity: string) => void = (_identity: string): void => {};
  onOpenDestination: (pane: SettingsPane) => void = (_pane: SettingsPane): void => {};
  onSelectAppTheme: (index: number, identity: string) => void = (_index: number, _identity: string): void => {};
  onApplyNavigationPreference: (change: ReaderNavigationPreferenceChange, generation: number) => void =
    (_change: ReaderNavigationPreferenceChange, _generation: number): void => {};
  onToggleSetting: (key: SettingsToggleKey, value: boolean, identity: string) => void =
    (_key: SettingsToggleKey, _value: boolean, _identity: string): void => {};
  onToggleTtsPrivacy: (hidden: boolean, identity: string) => void =
    (_hidden: boolean, _identity: string): void => {};
  onShowSmartGestureFailure: () => void = (): void => {};
  onRequestClearTextCache: (identity: string) => void = (_identity: string): void => {};
  onOpenDownloads: () => void = (): void => {};
  onRequestRestoreDefaults: () => void = (): void => {};
  canOpenRenderMode: (generation: number) => boolean = (_generation: number): boolean => false;
  canOpenControlPlacement: (identity: string) => boolean = (_identity: string): boolean => false;
  ownsSelection: (identity: string | undefined) => boolean = (_identity: string | undefined): boolean => false;
  onToggleSelection: (field: SettingsSelectField) => void = (_field: SettingsSelectField): void => {};
  onRetireSelection: () => void = (): void => {};
  onFinishSelectionClose: (identity: string) => void = (_identity: string): void => {};
  onSelectControlPlacement: (index: number, identity: string) => void = (_index: number, _identity: string): void => {};
  @BuilderParam boundedOverlayContent: () => void = this.emptyBuilder;
  @Builder private emptyBuilder() {}

  private resolvedPaneWidth(): number {
    return this.paneWidth > 0 ? this.paneWidth : this.shellState.hostPaneWidth;
  }

  private paneExpanded(): boolean {
    return readerWidthClassWithHint(this.resolvedPaneWidth(), this.shellState.expandedLayout) === 'expanded';
  }

  private isWideSettings(): boolean {
    return this.shellState.embeddedWide || this.shellState.wideWindow || this.paneExpanded();
  }

  private recordShellArea(x: number, y: number, width: number, height: number): void {
    this.originX = x;
    this.originY = y;
    if (Number.isFinite(width) && width > 0) {
      this.paneWidth = width;
      this.onPaneWidthChange(width);
    }
    if (Number.isFinite(height) && height > 0) this.paneHeight = height;
  }

  private recordSelectAnchor(field: SettingsSelectField, anchor: ReaderRectVp): void {
    const prev = this.selectAnchors.get(field);
    if (prev !== undefined && Math.abs(prev.left - anchor.left) <= 0.5 && Math.abs(prev.top - anchor.top) <= 0.5 &&
      Math.abs(prev.width - anchor.width) <= 0.5 && Math.abs(prev.height - anchor.height) <= 0.5) {
      return;
    }
    this.selectAnchors.set(field, anchor);
    if (this.shellState.openSelect === field) {
      this.selectAnchor = anchor;
    } else if (this.pendingOpenSelect === field) {
      this.pendingOpenSelect = '';
      this.selectAnchor = anchor;
      this.onToggleSelection(field);
    }
  }

  private toggleSelectField(key: SettingsSelectField): void {
    const anchor = this.selectAnchors.get(key);
    if (this.shellState.openSelect !== key && anchor === undefined && this.paneExpanded()) {
      this.pendingOpenSelect = key;
      return;
    }
    this.pendingOpenSelect = '';
    if (anchor !== undefined) this.selectAnchor = anchor;
    this.onToggleSelection(key);
  }

  private currentValue(key: SettingsSelectField): string {
    if (key === 'language') return this.languageValue;
    if (key === 'renderMode') return readerRenderModeLabel(this.navigationPreferences.renderMode);
    if (key === 'controlAlignment') return settingsControlAlignmentLabel(this.shellState.controlAlignment);
    return this.startupValue;
  }

  private commitSelection(option: string, identity: string | undefined): void {
    this.pendingOpenSelect = '';
    if (!this.ownsSelection(identity) || this.shellState.openSelect === '' ||
      !settingsSelectOptions(this.shellState.openSelect).includes(option)) return;
    const field = this.shellState.openSelect;
    this.onRetireSelection();
    if (field === 'renderMode') {
      const renderMode: ReaderRenderMode = option === '性能优先' ? 'performance' : 'quality';
      if (renderMode !== this.navigationPreferences.renderMode) {
        this.onApplyNavigationPreference({ renderMode }, this.shellState.navigationGeneration);
      }
      return;
    }
    if (field === 'controlAlignment') {
      const index = option === '左' ? 0 : option === '右' ? 2 : 1;
      const target = ['left', 'center', 'right'][index];
      if (target !== this.shellState.controlAlignment) {
        this.onSelectControlPlacement(index, this.shellState.controlPlacementHostIdentity);
      }
      return;
    }
    if (field === 'language') this.languageValue = option;
    else this.startupValue = option;
  }

  private buildGeneralViewModel(): SettingsGeneralViewModel {
    return {
      temporaryBackIdentity: this.shellState.temporaryBackIdentity,
      appThemeControlIdentity: this.shellState.appThemeControlIdentity,
      controlPlacementHostIdentity: this.shellState.controlPlacementHostIdentity,
      navigationGeneration: this.shellState.navigationGeneration,
      wideSettings: this.isWideSettings(),
      paneExpanded: this.paneExpanded(),
      systemReduceMotion: this.systemReduceMotion,
      appReduceMotion: this.appReduceMotion,
      appThemeMode: this.appThemeMode,
      tapBottomScrollTopValue: this.shellState.tapBottomScrollTopValue,
      crashLogValue: this.shellState.crashLogValue,
      wideNavigationRailValue: this.shellState.wideNavigationRailValue,
      languageValue: this.languageValue,
      startupValue: this.startupValue,
      controlAlignmentLabel: settingsControlAlignmentLabel(this.shellState.controlAlignment),
      openSelect: this.shellState.openSelect,
      navigationSavePending: this.navigationSavePending,
      controlPlacementPending: this.shellState.controlPlacementPending,
      controlPlacementSaving: this.shellState.controlPlacementSaving,
      toggleBusy: this.shellState.toggleBusy,
      tapBottomCanToggle: this.shellState.tapBottomCanToggle,
      reduceMotionCanToggle: this.shellState.reduceMotionCanToggle,
      wideRailCanToggle: this.shellState.wideRailCanToggle,
      crashLogCanToggle: this.shellState.crashLogCanToggle,
      cacheBusy: this.shellState.cacheCleanup?.busy === true,
      cacheMessage: this.shellState.cacheCleanup?.operation.message ?? '',
      cacheActionLabel: settingsCacheActionLabel(this.shellState.cacheCleanup),
      cacheActionSummary: settingsCacheActionSummary(this.shellState.cacheCleanup),
      canClearTextCacheBusiness: this.shellState.cacheCleanup?.busy !== true &&
        !settingsHasPendingCleanup(this.shellState.cacheCleanup),
      resetInFlight: this.shellState.resetInFlight,
      resetTriggerId: this.shellState.resetTriggerId,
      showReadRecovery: this.shellState.showReadRecovery,
      readRecoveryIdentities: this.shellState.readRecoveryIdentities,
      ttsHideLockScreenTitle: this.shellState.ttsHideLockScreenTitle,
      ttsPrivacySaving: this.shellState.ttsPrivacySaving,
    };
  }

  build() {
    SettingsShell({
      activeSection: this.shellState.activeSection,
      routeCurrent: this.shellState.routeCurrent,
      embeddedWide: this.shellState.embeddedWide,
      headerTopSafeInset: this.shellState.headerTopSafeInset,
      homeScroller: this.homeScroller,
      homeScrollY: this.shellState.homeScrollY,
      navigationGeneration: this.shellState.navigationGeneration,
      sharedBottomNavigationHeight: this.shellState.sharedBottomNavigationHeight,
      homeScrollTopRequest: this.shellState.homeScrollTopRequest,
      tapBottomScrollTop: this.shellState.tapBottomScrollTopValue,
      reduceMotion: this.appReduceMotion,
      onSectionChange: (section: 'home' | 'general'): void => this.onSectionChange(section),
      onBack: this.onBack,
      onOpenSourceManagement: this.onOpenSourceManagement,
      onOpenSync: this.onOpenSync,
      onRssRequested: this.onRssRequested,
      onDiscoverRequested: this.onDiscoverRequested,
      showOverlay: this.shellState.routeCurrent && this.shellState.selectionField !== '',
      boundedOverlayVisible: this.shellState.boundedOverlayVisible,
      boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
      onOverlayOriginChange: (x: number, y: number, width: number, height: number): void => {
        if (this.shellState.routeCurrent) this.recordShellArea(x, y, width, height);
      },
      homeContent: (): void => { this.buildHomeContent(); },
      generalContent: (): void => { this.buildGeneralContent(); },
      overlayContent: (): void => { this.buildOverlay(); },
    }).enabled(!this.shellState.resetInFlight);
  }

  @Builder
  private buildHomeContent() {
    SettingsHomeSection({
      resetInFlight: this.shellState.resetInFlight,
      cacheBusy: this.shellState.cacheCleanup?.busy === true,
      cacheMessage: this.shellState.cacheCleanup?.operation.message ?? '',
      showReadRecovery: this.shellState.showReadRecovery,
      readRecoveryIdentities: this.shellState.readRecoveryIdentities,
      isInputAllowed: (): boolean => this.isInputAllowed(),
      onDispatchRecovery: (identity: string): void => this.onDispatchRecovery(identity),
      onOpenDestination: (pane: SettingsPane): void => this.onOpenDestination(pane),
    });
  }

  @Builder
  private buildGeneralContent() {
    SettingsGeneralSection({
      model: this.buildGeneralViewModel(),
      isInputAllowed: (): boolean => this.isInputAllowed(),
      isGeneralInputCurrent: (): boolean => this.isGeneralInputCurrent(),
      onSelectAppTheme: (index: number, identity: string): void => this.onSelectAppTheme(index, identity),
      onApplyNavigationPreference: (change: ReaderNavigationPreferenceChange, generation: number): void => {
        this.onApplyNavigationPreference(change, generation);
      },
      onOpenRenderMode: (generation: number): void => {
        if (this.canOpenRenderMode(generation) && !this.navigationSavePending) this.toggleSelectField('renderMode');
      },
      onRecordSelectAnchor: (field: SettingsSelectField, anchor: ReaderRectVp): void =>
        this.recordSelectAnchor(field, anchor),
      onToggleSetting: (key: SettingsToggleKey, value: boolean, identity: string): void =>
        this.onToggleSetting(key, value, identity),
      onToggleTtsPrivacy: (hidden: boolean, identity: string): void => this.onToggleTtsPrivacy(hidden, identity),
      onOpenControlPlacement: (identity: string): void => {
        if (this.canOpenControlPlacement(identity)) this.toggleSelectField('controlAlignment');
      },
      onShowSmartGestureFailure: (): void => this.onShowSmartGestureFailure(),
      onToggleSelect: (key: SettingsSelectField): void => this.toggleSelectField(key),
      onRequestClearTextCache: (identity: string): void => this.onRequestClearTextCache(identity),
      onOpenDownloads: this.onOpenDownloads,
      onRequestRestoreDefaults: (): void => this.onRequestRestoreDefaults(),
      onDispatchRecovery: (identity: string): void => this.onDispatchRecovery(identity),
    });
  }

  @Builder
  private buildOverlay() {
    if (this.shellState.selectionField !== '') {
      SettingsSelectOverlay({
        visible: this.shellState.openSelect !== '',
        expandedLayout: this.paneExpanded(),
        field: this.shellState.selectionField,
        value: this.currentValue(this.shellState.selectionField),
        options: settingsSelectOptions(this.shellState.selectionField),
        hostGeometry: new ReaderRectVp(this.originX, this.originY, this.resolvedPaneWidth(), this.paneHeight),
        anchorGeometry: this.selectAnchor,
        selectionId: this.shellState.selectionId,
        onSelect: (opt: string, identity?: string): void => this.commitSelection(opt, identity),
        onDismiss: (identity?: string): void => {
          if (this.ownsSelection(identity)) this.onRetireSelection();
        },
        onClosed: (identity: string): void => this.onFinishSelectionClose(identity),
      });
    }
  }
}
