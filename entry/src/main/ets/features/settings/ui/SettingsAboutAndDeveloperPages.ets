import type { ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TYPE_APP_INHERITED_BODY, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderDialogViewport } from '../../../ui/surfaces/ReaderDialogViewport';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { CategorySection } from './CategorySection';

const DEVELOPER_UNLOCK_TAPS: number = 5;
const DEVELOPER_UNLOCK_MAX_GAP_MS: number = 1500;

export interface SettingsAboutDisplayInfo {
  statusAvailable: boolean;
  versionName: string;
  versionDisplay: string;
  versionCode: string;
  appBuildId: string;
  appContentHash: string;
}

export const EMPTY_SETTINGS_ABOUT_DISPLAY_INFO: SettingsAboutDisplayInfo = {
  statusAvailable: false,
  versionName: '',
  versionDisplay: '',
  versionCode: '',
  appBuildId: '',
  appContentHash: '',
};

@Component
export struct SettingsAboutPage {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageLink('readerDeveloperToolsUnlocked') private developerToolsUnlocked: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop @Watch('onIdentityChanged') identity: string = '';
  @Prop aboutInfo: SettingsAboutDisplayInfo = EMPTY_SETTINGS_ABOUT_DISPLAY_INFO;
  @Prop developerModeValue: boolean = false;
  @Prop canUnlockDeveloper: boolean = false;
  @Prop boundedOverlayVisible: boolean = false;
  @State private paneOriginX: number = 0;
  @State private paneWidth: number = 0;
  private developerTapCount: number = 0;
  private developerLastTap: number = 0;

  isPageCurrent: (identity: string) => boolean = (_identity: string): boolean => false;
  isInputAllowed: () => boolean = (): boolean => false;
  onBack: (identity: string) => void = (_identity: string): void => {};
  onCopyBuild: (identity: string) => void = (_identity: string): void => {};
  onOpenLicenses: (identity: string) => void = (_identity: string): void => {};
  onOpenDeveloper: (identity: string) => void = (_identity: string): void => {};
  @BuilderParam boundedOverlayContent: () => void = this.emptyBuilder;
  @Builder private emptyBuilder() {}

  aboutToDisappear(): void {
    this.transientFeedback.reset();
    this.developerTapCount = 0;
    this.developerLastTap = 0;
  }

  private onIdentityChanged(): void {
    this.transientFeedback.reset();
    this.developerTapCount = 0;
    this.developerLastTap = 0;
  }

  private showAboutFeedback(message: string, identity: string): void {
    try {
      this.transientFeedback.show(() => this.getUIContext(), { message },
        (): boolean => this.isPageCurrent(identity) && this.isInputAllowed());
    } catch (_unavailable) { /* Feedback toast is best-effort; UI context may be gone. */ }
  }

  private tapAboutVersion(identity: string): void {
    if (!this.isPageCurrent(identity) || !this.isInputAllowed() || this.aboutInfo.versionName === '' ||
      this.developerToolsUnlocked || this.developerModeValue || !this.canUnlockDeveloper) return;
    const now = Date.now();
    this.developerTapCount = now - this.developerLastTap <= DEVELOPER_UNLOCK_MAX_GAP_MS ? this.developerTapCount + 1 : 1;
    this.developerLastTap = now;
    const remaining = DEVELOPER_UNLOCK_TAPS - this.developerTapCount;
    if (remaining === 0) {
      this.developerToolsUnlocked = true;
      this.showAboutFeedback('开发者模式入口已解锁', identity);
    } else if (remaining <= 2) {
      this.showAboutFeedback(`再点击 ${remaining} 次解锁开发者模式`, identity);
    }
  }

  build() {
    ReaderStandardPage({
      floatingHeader: true,
      embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      variant: 'settingsGeneral',
      header: (): void => { this.pageHeader(); },
      content: (): void => { this.pageContent(); },
      boundedOverlayVisible: this.boundedOverlayVisible,
      boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
    }).onAreaChange((_old: Area, next: Area): void => {
      const originX = readerPageAreaLength(next.globalPosition.x);
      const width = readerPageAreaLength(next.width);
      if (Number.isFinite(originX) && Math.abs(originX - this.paneOriginX) > 0.1) this.paneOriginX = originX;
      if (Number.isFinite(width) && width > 0 && Math.abs(width - this.paneWidth) > 0.5) this.paneWidth = width;
    });
  }

  @Builder
  private pageHeader() {
    PageBackBar({
      floating: true,
      centered: true,
      elevation: 'floating',
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
      showBack: !this.embeddedWide,
      title: '关于 Reader',
      onBack: (): void => { this.onBack(this.identity); },
    });
  }

  @Builder
  private pageContent() {
    CategorySection({ title: '版本与构建' }) {
      ReaderFormRow({
        label: '版本号',
        showTopDivider: false,
        secondaryText: this.aboutInfo.versionDisplay,
        actionEnabled: true,
        onAction: (): void => this.tapAboutVersion(this.identity),
      });
      if (this.aboutInfo.statusAvailable) {
        Column({ space: 12 }) {
          Text(`版本代码：${this.aboutInfo.versionCode}`).width('100%')
            .fontFamily(TYPE_APP_INHERITED_BODY.fontFamily).fontWeight(TYPE_APP_INHERITED_BODY.fontWeight)
            .fontSize(TYPE_APP_INHERITED_BODY.fontSizeFp).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(this.aboutInfo.appBuildId).width('100%').wordBreak(WordBreak.BREAK_ALL)
            .fontFamily(TYPE_APP_INHERITED_BODY.fontFamily).fontWeight(TYPE_APP_INHERITED_BODY.fontWeight)
            .fontSize(TYPE_APP_INHERITED_BODY.fontSizeFp).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(`内容摘要：\n${this.aboutInfo.appContentHash}`).width('100%').wordBreak(WordBreak.BREAK_ALL)
            .fontFamily(TYPE_APP_INHERITED_BODY.fontFamily).fontWeight(TYPE_APP_INHERITED_BODY.fontWeight)
            .fontSize(TYPE_APP_INHERITED_BODY.fontSizeFp).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        }.width('100%').padding(12);
      }
      ReaderFormRow({
        label: '复制完整构建信息',
        actionEnabled: this.aboutInfo.statusAvailable,
        onAction: (): void => this.onCopyBuild(this.identity),
      });
    }
    CategorySection({ title: '开源许可' }) {
      ReaderFormRow({
        label: '查看开源许可与声明',
        disclosure: true,
        showTopDivider: false,
        onAction: (): void => { if (this.isInputAllowed()) this.onOpenLicenses(this.identity); },
      });
    }
    if (this.developerToolsUnlocked || this.developerModeValue) {
      CategorySection({ title: '开发工具' }) {
        ReaderFormRow({
          label: '开发者模式',
          disclosure: true,
          showTopDivider: false,
          onAction: (): void => { if (this.isInputAllowed()) this.onOpenDeveloper(this.identity); },
        });
      }
    }
  }
}

@Component
export struct SettingsDeveloperPage {
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop identity: string = '';
  @Prop developerModeValue: boolean = false;
  @Prop actionEnabled: boolean = true;
  @Prop toggleBusy: boolean = false;
  @Prop boundedOverlayVisible: boolean = false;
  @State private paneOriginX: number = 0;
  @State private paneWidth: number = 0;

  isInputAllowed: () => boolean = (): boolean => false;
  onBack: (identity: string) => void = (_identity: string): void => {};
  onOpenMessagePreview: (identity: string) => void = (_identity: string): void => {};
  onToggleDeveloperBoundary: (value: boolean, identity: string) => void = (_value: boolean, _identity: string): void => {};
  onHideDeveloperTools: (identity: string) => void = (_identity: string): void => {};
  @BuilderParam operationFeedbackContent: () => void = this.emptyBuilder;
  @BuilderParam boundedOverlayContent: () => void = this.emptyBuilder;
  @Builder private emptyBuilder() {}

  build() {
    ReaderStandardPage({
      floatingHeader: true,
      embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      variant: 'settingsGeneral',
      header: (): void => { this.pageHeader(); },
      content: (): void => { this.pageContent(); },
      boundedOverlayVisible: this.boundedOverlayVisible,
      boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
    }).onAreaChange((_old: Area, next: Area): void => {
      const originX = readerPageAreaLength(next.globalPosition.x);
      const width = readerPageAreaLength(next.width);
      if (Number.isFinite(originX) && Math.abs(originX - this.paneOriginX) > 0.1) this.paneOriginX = originX;
      if (Number.isFinite(width) && width > 0 && Math.abs(width - this.paneWidth) > 0.5) this.paneWidth = width;
    });
  }

  @Builder
  private pageHeader() {
    PageBackBar({
      floating: true,
      centered: true,
      elevation: 'floating',
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1,
      paneWidthVp: this.embeddedWide ? this.paneWidth : -1,
      title: '开发者模式',
      onBack: (): void => { this.onBack(this.identity); },
    });
  }

  @Builder
  private pageContent() {
    CategorySection({ title: '开发工具' }) {
      ReaderFormRow({
        label: '消息预览',
        disclosure: true,
        showTopDivider: false,
        onAction: (): void => { if (this.isInputAllowed()) this.onOpenMessagePreview(this.identity); },
      });
      ReaderFormRow({
        label: '显示组件边界',
        actionEnabled: this.actionEnabled,
        isBusy: this.toggleBusy,
        onLabelAction: (): void => this.onToggleDeveloperBoundary(!this.developerModeValue, this.identity),
      }) {
        ReaderToggle({
          value: this.developerModeValue,
          specId: 'standard-toggle',
          inputIdentity: `${this.identity}:component-bounds`,
          accessibilityLabel: '显示组件边界',
          actionEnabled: this.actionEnabled,
          isBusy: this.toggleBusy,
          onToggle: (next: boolean): void => this.onToggleDeveloperBoundary(next, this.identity),
        });
      }
      ReaderFormRow({
        label: '关闭并隐藏开发者模式',
        actionEnabled: this.actionEnabled,
        onAction: (): void => this.onHideDeveloperTools(this.identity),
      });
    }
    this.operationFeedbackContent();
  }
}

@Component
export struct SettingsResetDialogLayer {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop ticket: number = 0;
  @Prop identity: string = '';

  onClose: (ticket: number) => void = (_ticket: number): void => {};
  onAction: (ticket: number, identity: string, action: string) => void =
    (_ticket: number, _identity: string, _action: string): void => {};
  onAppearDialog: (ticket: number, identity: string) => void = (_ticket: number, _identity: string): void => {};
  onDisappearDialog: (ticket: number) => void = (_ticket: number): void => {};
  onTransitionEnd: (entering: boolean, ticket: number) => void = (_entering: boolean, _ticket: number): void => {};

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.navigationPreferences, this.appThemeScheme,
          readerAppColor('app.scrim.warmModal', this.appThemeScheme)))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .onClick((): void => this.onClose(this.ticket));
      ReaderDialogViewport({
        content: (widthVp: number, _heightVp: number): void => {
          this.dialogSurface(widthVp);
        },
      });
    }.width('100%').height('100%')
      .onAppear((): void => this.onAppearDialog(this.ticket, this.identity))
      .onDisAppear((): void => this.onDisappearDialog(this.ticket))
      .transition(this.appReduceMotion ? TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()) :
        TransitionEffect.asymmetric(
          TransitionEffect.OPACITY.animation({ duration: 220, curve: readerMotionStandardCurve() }),
          TransitionEffect.OPACITY.animation({ duration: 180, curve: readerMotionStandardCurve() })),
        (entering: boolean): void => {
          this.onTransitionEnd(entering, this.ticket);
        });
  }

  @Builder
  private dialogSurface(widthVp: number) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: widthVp,
      title: '恢复界面与阅读设置',
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('confirm', '恢复默认', 'danger'),
      ],
      onAction: (action: string): void => this.onAction(this.ticket, this.identity, action),
      body: (): void => { this.dialogMessage(); },
    }).hitTestBehavior(HitTestMode.Default).transition(this.dialogMotion());
  }

  private dialogMotion(): TransitionEffect {
    if (this.appReduceMotion) return TransitionEffect.IDENTITY;
    const effect = TransitionEffect.scale({ x: 0.95, y: 0.95 }).combine(TransitionEffect.translate({ y: 8 }));
    return TransitionEffect.asymmetric(
      effect.animation({ duration: 220, curve: readerMotionStandardCurve() }),
      TransitionEffect.scale({ x: 0.95, y: 0.95 }).animation({ duration: 180, curve: readerMotionStandardCurve() }));
  }

  @Builder
  private dialogMessage() {
    Text('将重置通用偏好、界面外观与渲染模式、书架视图与筛选、阅读及朗读设置。书籍、书源、阅读进度、书签、导入字体文件及服务凭据会完整保留。')
      .width('100%').textAlign(TextAlign.Center)
      .fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight).fontSize(MESSAGE_BODY.fontSizeFp)
      .lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
      .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme));
  }
}
