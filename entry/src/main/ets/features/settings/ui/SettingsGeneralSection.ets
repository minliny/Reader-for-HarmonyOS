import type { ReaderNavigationPreferenceChange } from '../../../common/HarmonyCapabilityPolicy';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderSelect } from '../../../ui/controls/ReaderSelect';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderVisualChoiceOption, ReaderVisualChoiceStrip } from '../../../ui/controls/ReaderVisualChoiceStrip';
import { ReaderRecoveryAction } from '../../../ui/feedback/ReaderRecoveryAction';
import { ReaderRecoveryGroup } from '../../../ui/feedback/ReaderRecoveryGroup';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TYPE_SELECT_DEFAULT_VALUE, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderCard } from '../../../ui/surfaces/ReaderCard';
import {
  settingsNavigationGroups,
  type SettingsNavigationGroup,
  type SettingsNavigationItem,
  type SettingsPane,
} from '../presentation/SettingsNavigationItems';
import { CategorySection } from '../../../ui/patterns/CategorySection';
import { NavigationAppearanceSettings } from './NavigationAppearanceSettings';
import { ReaderSmartGestureSettingsRows } from './ReaderSmartGestureSettingsRows';
import {
  EMPTY_SETTINGS_PENDING_FEEDBACK_PROPS,
  settingsCapturedPendingAction,
  settingsRecoveryActionGeneration,
  type SettingsPendingFeedbackProps,
} from './SettingsRecoveryHelpers';
import type { SettingsSelectField } from './SettingsSelectOverlay';

export type { SettingsPendingFeedbackProps } from './SettingsRecoveryHelpers';

const APP_THEME_OPTIONS: ReaderVisualChoiceOption[] = [
  new ReaderVisualChoiceOption('system', '跟随', 'app-theme-system'),
  new ReaderVisualChoiceOption('day', '浅色', 'app-theme-day'),
  new ReaderVisualChoiceOption('night', '深色', 'app-theme-night'),
];

export type SettingsToggleKey = 'tapBottomScrollTop' | 'reduceMotion' | 'wideNavigationRail' | 'crashLog';

export interface SettingsGeneralViewModel {
  temporaryBackIdentity: string;
  appThemeControlIdentity: string;
  controlPlacementHostIdentity: string;
  navigationGeneration: number;
  wideSettings: boolean;
  paneExpanded: boolean;
  systemReduceMotion: boolean;
  appReduceMotion: boolean;
  appThemeMode: string;
  tapBottomScrollTopValue: boolean;
  crashLogValue: boolean;
  wideNavigationRailValue: boolean;
  languageValue: string;
  startupValue: string;
  controlAlignmentLabel: string;
  openSelect: SettingsSelectField | '';
  navigationSavePending: boolean;
  controlPlacementPending: number;
  controlPlacementSaving: boolean;
  toggleBusy: boolean;
  tapBottomCanToggle: boolean;
  reduceMotionCanToggle: boolean;
  wideRailCanToggle: boolean;
  crashLogCanToggle: boolean;
  cacheBusy: boolean;
  cacheMessage: string;
  cacheActionLabel: string;
  cacheActionSummary: string;
  canClearTextCacheBusiness: boolean;
  resetInFlight: boolean;
  resetTriggerId: string;
  showReadRecovery: boolean;
  readRecoveryIdentities: string[];
  ttsHideLockScreenTitle: boolean;
  ttsPrivacySaving: boolean;
}

export const EMPTY_SETTINGS_GENERAL_VIEW_MODEL: SettingsGeneralViewModel = {
  temporaryBackIdentity: '',
  appThemeControlIdentity: '',
  controlPlacementHostIdentity: '',
  navigationGeneration: 0,
  wideSettings: false,
  paneExpanded: false,
  systemReduceMotion: false,
  appReduceMotion: false,
  appThemeMode: 'system',
  tapBottomScrollTopValue: true,
  crashLogValue: true,
  wideNavigationRailValue: false,
  languageValue: '简体中文',
  startupValue: '书架',
  controlAlignmentLabel: '居中',
  openSelect: '',
  navigationSavePending: false,
  controlPlacementPending: 0,
  controlPlacementSaving: false,
  toggleBusy: false,
  tapBottomCanToggle: true,
  reduceMotionCanToggle: true,
  wideRailCanToggle: true,
  crashLogCanToggle: true,
  cacheBusy: false,
  cacheMessage: '',
  cacheActionLabel: '清理',
  cacheActionSummary: '',
  canClearTextCacheBusiness: true,
  resetInFlight: false,
  resetTriggerId: '',
  showReadRecovery: false,
  readRecoveryIdentities: [],
  ttsHideLockScreenTitle: false,
  ttsPrivacySaving: false,
};

@Component
export struct SettingsOperationFeedback {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @Prop resetInFlight: boolean = false;
  @Prop cacheBusy: boolean = false;
  @Prop cacheMessage: string = '';
  @Prop showReadRecovery: boolean = false;
  @Prop readRecoveryIdentities: string[] = [];
  onDispatchRecovery: (identity: string) => void = (_identity: string): void => {};

  build() {
    Column() {
      if (this.resetInFlight || this.cacheBusy) {
        Row({ space: 10 }) {
          LoadingProgress().width(32).height(32).color(readerAppColor('TOK_MESSAGE_SOFT_INK', this.appThemeScheme))
            .enableLoading(this.appForeground && !this.appReduceMotion);
          Text(this.resetInFlight ? '正在恢复界面与阅读设置' : this.cacheMessage.length > 0 ? this.cacheMessage : '正在清理文字缓存')
            .layoutWeight(1).fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight).fontSize(MESSAGE_BODY.fontSizeFp)
            .lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
            .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme));
        }.width('100%').padding(17);
      }
      if (this.showReadRecovery) {
        ForEach(this.readRecoveryIdentities, (identity: string): void => {
          ReaderRecoveryAction({
            label: '刷新设置',
            generation: settingsRecoveryActionGeneration(identity),
            actionEnabled: true,
            onReconcile: (): void => this.onDispatchRecovery(identity),
          });
        }, (identity: string): string => identity);
      }
    }.width('100%');
  }
}

@Component
export struct SettingsPendingFeedbackGroup {
  @Prop props: SettingsPendingFeedbackProps = EMPTY_SETTINGS_PENDING_FEEDBACK_PROPS;
  onDispatchRecovery: (identity: string) => void = (_identity: string): void => {};
  onRetryAppearance: (identity: string, generation: number) => void = (_identity: string, _generation: number): void => {};
  onRetryNavigationAppearance: (generation: number) => void = (_generation: number): void => {};
  onRetryControlPlacement: (ticket: string, generation: number) => void = (_ticket: string, _generation: number): void => {};

  build() {
    ReaderRecoveryGroup({ content: (): void => { this.items(); } });
  }

  @Builder
  private items() {
    if (this.props.hasPendingSettings) {
      ForEach([JSON.stringify([this.props.settingsReadIdentity, this.props.settingsAcceptedIdentity,
        `${this.props.settingsGeneration}`])], (identity: string) => {
        ReaderRecoveryNotice({
          grouped: true,
          view: {
            visible: true,
            message: this.props.settingsMessage.length > 0 ? this.props.settingsMessage : '当前设置尚未确认，请核对原保存结果。',
            canRetry: true,
            generation: this.props.settingsGeneration,
          },
          actionLabel: '核对',
          busy: this.props.settingsRefreshing,
          secondaryActionLabel: this.props.settingsAcceptedIdentity.length > 0 ? '继续保存' : '',
          onReconcile: (): void => this.onDispatchRecovery(settingsCapturedPendingAction(identity, 0)),
          onSecondaryAction: (): void => this.onDispatchRecovery(settingsCapturedPendingAction(identity, 1)),
        });
      }, (key: string): string => key);
    }
    if (this.props.hasPendingAppearanceSave) {
      ForEach([JSON.stringify([this.props.appearanceIdentity, `${this.props.appearanceGeneration}`])], (identity: string): void => {
        ReaderRecoveryNotice({
          grouped: true,
          follows: this.props.hasPendingSettings,
          view: this.props.appearanceView,
          tag: '外观设置',
          actionLabel: '重试保存',
          actionEnabled: this.props.appearanceView.canRetry,
          retainPrimaryAction: true,
          busy: this.props.appearanceBusy,
          onReconcile: (): void => this.onRetryAppearance(settingsCapturedPendingAction(identity, 0),
            Number(settingsCapturedPendingAction(identity, 1))),
        });
      }, (identity: string): string => `appearance:${identity}`);
    }
    if (this.props.hasPendingNavigationAppearance) {
      ForEach([this.props.navigationGeneration], (generation: number): void => {
        ReaderRecoveryNotice({
          grouped: true,
          follows: this.props.hasPendingSettings || this.props.hasPendingAppearanceSave,
          view: { visible: true, message: '界面外观与渲染模式的保存结果待确认。', canRetry: true, generation },
          tag: '界面与渲染',
          actionLabel: '重试保存',
          busy: this.props.navigationSaving,
          actionEnabled: true,
          retainPrimaryAction: true,
          onReconcile: (): void => { this.onRetryNavigationAppearance(generation); },
        });
      }, (generation: number): string => `navigation-appearance:${generation}`);
    }
    if (this.props.hasPendingCleanup) {
      ForEach([JSON.stringify([this.props.cleanupReadIdentity, this.props.cleanupContinueIdentity,
        `${this.props.cleanupGeneration}`])], (identity: string) => {
        ReaderRecoveryNotice({
          grouped: true,
          follows: this.props.hasPendingSettings || this.props.hasPendingAppearanceSave ||
            this.props.hasPendingNavigationAppearance,
          view: {
            visible: true,
            message: this.props.cleanupMessage.length > 0 ? this.props.cleanupMessage : '原清理结果尚未确认，请核对；已有正文仍可使用',
            canRetry: true,
            generation: this.props.cleanupGeneration,
          },
          actionLabel: '核对',
          busy: this.props.cleanupBusy,
          secondaryActionLabel: this.props.cleanupContinueIdentity.length > 0 ? '继续' : '',
          onReconcile: (): void => this.onDispatchRecovery(settingsCapturedPendingAction(identity, 0)),
          onSecondaryAction: (): void => this.onDispatchRecovery(settingsCapturedPendingAction(identity, 1)),
        });
      }, (key: string): string => key);
    }
    if (this.props.hasPendingControlPlacement) {
      ForEach([this.props.controlPlacementTicket], (ticket: string): void => {
        ReaderRecoveryNotice({
          grouped: true,
          follows: this.props.hasPendingSettings || this.props.hasPendingAppearanceSave ||
            this.props.hasPendingNavigationAppearance || this.props.hasPendingCleanup,
          view: {
            visible: true,
            message: '控制栏位置的保存结果待确认。',
            canRetry: true,
            generation: this.props.controlPlacementPending,
          },
          tag: '控制栏位置',
          actionLabel: '重试保存',
          busy: this.props.controlPlacementSaving,
          onReconcile: (generation: number): void => this.onRetryControlPlacement(ticket, generation),
        });
      }, (ticket: string): string => `control-placement:${ticket}`);
    }
  }
}

@Component
export struct SettingsHomeSection {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop resetInFlight: boolean = false;
  @Prop cacheBusy: boolean = false;
  @Prop cacheMessage: string = '';
  @Prop showReadRecovery: boolean = false;
  @Prop readRecoveryIdentities: string[] = [];

  isInputAllowed: () => boolean = (): boolean => false;
  onDispatchRecovery: (identity: string) => void = (_identity: string): void => {};
  onOpenDestination: (pane: SettingsPane) => void = (_pane: SettingsPane): void => {};

  build() {
    Column() {
      SettingsOperationFeedback({
        resetInFlight: this.resetInFlight,
        cacheBusy: this.cacheBusy,
        cacheMessage: this.cacheMessage,
        showReadRecovery: this.showReadRecovery,
        readRecoveryIdentities: this.readRecoveryIdentities,
        onDispatchRecovery: (identity: string): void => this.onDispatchRecovery(identity),
      });
      ForEach(settingsNavigationGroups(), (group: SettingsNavigationGroup): void => {
        this.homeNavigationGroup(group);
      }, (group: SettingsNavigationGroup): string => group.id);
    }.width('100%');
  }

  @Builder
  private homeNavigationGroup(group: SettingsNavigationGroup) {
    CategorySection({ title: group.label, nativeId: READER_LAYOUT_DEBUG_BUILD ? `reader-settings-home-group:${group.id}` : '' }) {
      ForEach(group.items, (item: SettingsNavigationItem, index: number): void => {
        ReaderFormRow({
          icon: $r(`app.media.${item.icon}${this.appThemeScheme === 'night' ? '_theme_night' : ''}`),
          label: item.label,
          disclosure: true,
          showTopDivider: index > 0,
          actionId: item.actionId ?? '',
          onAction: (): void => { if (this.isInputAllowed()) this.onOpenDestination(item.id); },
        });
      }, (item: SettingsNavigationItem): string => item.id);
    }
  }
}

@Component
export struct SettingsGeneralSection {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop model: SettingsGeneralViewModel = EMPTY_SETTINGS_GENERAL_VIEW_MODEL;

  isInputAllowed: () => boolean = (): boolean => false;
  isGeneralInputCurrent: () => boolean = (): boolean => false;
  onSelectAppTheme: (index: number, identity: string) => void = (_index: number, _identity: string): void => {};
  onApplyNavigationPreference: (change: ReaderNavigationPreferenceChange, generation: number) => void =
    (_change: ReaderNavigationPreferenceChange, _generation: number): void => {};
  onOpenRenderMode: (generation: number) => void = (_generation: number): void => {};
  onRecordSelectAnchor: (field: SettingsSelectField, anchor: ReaderRectVp) => void =
    (_field: SettingsSelectField, _anchor: ReaderRectVp): void => {};
  onToggleSetting: (key: SettingsToggleKey, value: boolean, identity: string) => void =
    (_key: SettingsToggleKey, _value: boolean, _identity: string): void => {};
  onToggleTtsPrivacy: (hidden: boolean, identity: string) => void =
    (_hidden: boolean, _identity: string): void => {};
  onOpenControlPlacement: (identity: string) => void = (_identity: string): void => {};
  onShowSmartGestureFailure: () => void = (): void => {};
  onToggleSelect: (key: SettingsSelectField) => void = (_key: SettingsSelectField): void => {};
  onRequestClearTextCache: (identity: string) => void = (_identity: string): void => {};
  onOpenDownloads: () => void = (): void => {};
  onRequestRestoreDefaults: () => void = (): void => {};
  onDispatchRecovery: (identity: string) => void = (_identity: string): void => {};

  build() {
    Column() {
      this.preferenceCard();
      this.behaviorCard();
      this.maintenanceCard();
      this.dangerRow();
      SettingsOperationFeedback({
        resetInFlight: this.model.resetInFlight,
        cacheBusy: this.model.cacheBusy,
        cacheMessage: this.model.cacheMessage,
        showReadRecovery: this.model.showReadRecovery,
        readRecoveryIdentities: this.model.readRecoveryIdentities,
        onDispatchRecovery: (identity: string): void => this.onDispatchRecovery(identity),
      });
    }.width('100%');
  }

  @Builder
  private preferenceCard() {
    CategorySection({ title: '外观与显示' }) {
      ForEach([this.model.appThemeControlIdentity], (capturedIdentity: string): void => {
        ReaderVisualChoiceStrip({
          label: 'App 主题',
          options: APP_THEME_OPTIONS,
          selectedId: this.model.appThemeMode === 'day' ? 'day' : this.model.appThemeMode === 'night' ? 'night' : 'system',
          inputIdentity: capturedIdentity,
          actionEnabled: true,
          onSelect: (index: number): void => this.onSelectAppTheme(index, capturedIdentity),
        });
      }, (capturedIdentity: string): string => capturedIdentity);
      NavigationAppearanceSettings({
        generation: this.model.navigationGeneration,
        actionEnabled: !this.model.navigationSavePending,
        onChange: (change: ReaderNavigationPreferenceChange, generation: number): void => {
          this.onApplyNavigationPreference(change, generation);
        },
        onOpenRenderMode: (generation: number): void => this.onOpenRenderMode(generation),
        onRenderModeAnchor: (anchor: ReaderRectVp): void => this.onRecordSelectAnchor('renderMode', anchor),
      });
      this.switchRow(
        '减少动态效果',
        'reduceMotion',
        this.model.appReduceMotion,
        this.model.reduceMotionCanToggle,
        this.model.systemReduceMotion ? '已由系统辅助功能开启' : '',
        true,
      );
    }
  }

  @Builder
  private behaviorCard() {
    CategorySection({ title: '交互与布局' }) {
      this.switchRow(
        '点击当前底栏回顶部',
        'tapBottomScrollTop',
        this.model.tapBottomScrollTopValue,
        this.model.tapBottomCanToggle,
        '',
        false,
      );
      if (this.model.wideSettings && isReaderProductSurfaceEnabled('wideNavigationRail')) {
        this.switchRow(
          '宽屏使用侧边导航',
          'wideNavigationRail',
          this.model.wideNavigationRailValue,
          this.model.wideRailCanToggle,
          '',
          true,
        );
      }
      if (this.model.wideSettings) this.controlPlacementRow();
      if (readerHarmonyCapabilities().api26) {
        ReaderSmartGestureSettingsRows({
          generation: this.model.navigationGeneration,
          inputCurrent: (): boolean => this.isGeneralInputCurrent(),
          onFailure: (): void => this.onShowSmartGestureFailure(),
        });
      }
      this.ttsPrivacyRow();
      if (isReaderProductSurfaceEnabled('unimplementedSettings')) {
        this.selectRow('语言', 'language', this.model.languageValue, ['简体中文', '繁體中文', 'English', '日本語', '한국어']);
        this.selectRow('启动时打开', 'startup', this.model.startupValue, ['书架', '发现', 'RSS', '设置']);
        this.switchRow('崩溃日志', 'crashLog', this.model.crashLogValue, this.model.crashLogCanToggle, '', true);
      }
    }
  }

  @Builder
  private ttsPrivacyRow() {
    ForEach([this.model.temporaryBackIdentity], (identity: string): void => {
      ReaderFormRow({
        label: '锁屏隐藏朗读书名',
        secondaryText: '开启后仅在系统播控中心显示通用提示',
        actionEnabled: !this.model.ttsPrivacySaving && !this.model.resetInFlight,
        isBusy: this.model.ttsPrivacySaving,
        onLabelAction: (): void => { this.onToggleTtsPrivacy(!this.model.ttsHideLockScreenTitle, identity); },
      }) {
        ReaderToggle({
          value: this.model.ttsHideLockScreenTitle,
          specId: 'standard-toggle',
          inputIdentity: `${identity}:ttsHideLockScreenTitle`,
          accessibilityLabel: '锁屏隐藏朗读书名',
          actionEnabled: !this.model.ttsPrivacySaving && !this.model.resetInFlight,
          isBusy: this.model.ttsPrivacySaving,
          onToggle: (next: boolean): void => { this.onToggleTtsPrivacy(next, identity); },
        });
      }
    }, (identity: string): string => identity);
  }

  @Builder
  private controlPlacementRow() {
    ForEach([this.model.controlPlacementHostIdentity], (identity: string): void => {
      Stack() {
        ReaderFormRow({
          label: '宽屏控制栏默认位置',
          disclosure: true,
          actionEnabled: this.model.controlPlacementPending === 0 && !this.model.controlPlacementSaving,
          onAction: (): void => this.onOpenControlPlacement(identity),
        }) {
          Text(this.model.controlAlignmentLabel)
            .fontFamily(TYPE_SELECT_DEFAULT_VALUE.fontFamily)
            .fontWeight(TYPE_SELECT_DEFAULT_VALUE.fontWeight)
            .fontSize(TYPE_SELECT_DEFAULT_VALUE.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SELECT_DEFAULT_VALUE.lineHeightFp, TYPE_SELECT_DEFAULT_VALUE.fontSizeFp))
            .halfLeading(true)
            .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
            .flexShrink(0);
        }
      }.width('100%')
        .onAreaChange((_old: Area, next: Area): void => {
          this.onRecordSelectAnchor('controlAlignment', new ReaderRectVp(
            readerPageAreaLength(next.globalPosition.x),
            readerPageAreaLength(next.globalPosition.y),
            readerPageAreaLength(next.width),
            readerPageAreaLength(next.height),
          ));
        });
    }, (identity: string): string => identity);
  }

  @Builder
  private maintenanceCard() {
    CategorySection({ title: '存储维护' }) {
      ForEach([this.model.temporaryBackIdentity], (capturedIdentity: string): void => {
        ReaderFormRow({
          label: '清理阅读缓存',
          showTopDivider: false,
          secondaryText: this.model.cacheActionSummary,
          actionEnabled: this.model.canClearTextCacheBusiness,
          isBusy: this.model.cacheBusy,
          onLabelAction: (): void => this.onRequestClearTextCache(capturedIdentity),
        }) {
          ReaderButton({
            scheme: this.appThemeScheme,
            variant: 'tonal',
            visualSize: 'small',
            label: this.model.cacheActionLabel,
            actionAccessibilityLabel: this.model.cacheActionLabel === '清理' ? '清理文字缓存' : this.model.cacheActionLabel,
            actionEnabled: this.model.canClearTextCacheBusiness,
            isBusy: this.model.cacheBusy,
            onAction: (): void => this.onRequestClearTextCache(capturedIdentity),
          });
        }
      }, (capturedIdentity: string): string => capturedIdentity);
      ReaderFormRow({
        label: '下载管理',
        disclosure: true,
        showTopDivider: true,
        onAction: (): void => { if (this.isInputAllowed()) this.onOpenDownloads(); },
      });
    }
  }

  @Builder
  private switchRow(
    label: string,
    key: SettingsToggleKey,
    value: boolean,
    canToggle: boolean,
    secondaryText: string,
    showTopDivider: boolean,
  ) {
    ForEach([this.model.temporaryBackIdentity], (identity: string): void => {
      ReaderFormRow({
        label,
        secondaryText,
        showTopDivider,
        actionEnabled: canToggle,
        isBusy: this.model.toggleBusy,
        onLabelAction: (): void => this.onToggleSetting(key, !value, identity),
      }) {
        ReaderToggle({
          value,
          specId: 'standard-toggle',
          inputIdentity: `${identity}:${key}`,
          accessibilityLabel: label,
          actionEnabled: canToggle,
          isBusy: this.model.toggleBusy,
          onToggle: (next: boolean): void => this.onToggleSetting(key, next, identity),
        });
      }
    }, (identity: string): string => identity);
  }

  @Builder
  private selectRow(label: string, key: SettingsSelectField, currentValue: string, options: string[]) {
    ReaderFormRow({ label }) {
      ReaderSelect({
        value: currentValue,
        options,
        isOpen: this.model.openSelect === key,
        variant: this.model.paneExpanded ? 'settingsTablet' : 'settingsPhone',
        nativeAnchorId: typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ?
          `reader-settings-select-trigger:${key}` : '',
        reduceMotion: this.model.appReduceMotion,
        onToggle: (): void => this.onToggleSelect(key),
      })
        .onAreaChange((_oldValue: Area, newValue: Area): void => {
          this.onRecordSelectAnchor(key, new ReaderRectVp(
            readerPageAreaLength(newValue.globalPosition.x),
            readerPageAreaLength(newValue.globalPosition.y),
            readerPageAreaLength(newValue.width),
            readerPageAreaLength(newValue.height),
          ));
        });
    }
  }

  @Builder
  private dangerRow() {
    ReaderCard({ specId: 'settings-category' }) {
      ReaderFormRow({
        kind: 'danger',
        label: '恢复默认设置',
        showTopDivider: false,
        isBusy: this.model.resetInFlight,
        actionId: this.model.resetTriggerId,
        onAction: (): void => this.onRequestRestoreDefaults(),
      });
    }
  }
}
