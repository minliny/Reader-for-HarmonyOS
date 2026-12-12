import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import type { ReaderSecondaryAction, ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { readerMoreSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressScale, ReaderPressTarget, readerPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderLayoutTokens';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderImmersiveTopContent } from '../../../ui/layout/ReaderImmersiveTopVeil';
import { readerNativeSecondaryContentStartInset } from '../../../ui/layout/ReaderScrollLayout';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';

export type SourceJourneyMenuAction = 'groups' | 'subscriptions' | 'export';

export function sourceDropdownTransition(reduceMotion: boolean): TransitionEffect {
  if (reduceMotion) return TransitionEffect.OPACITY.animation(readerMotionAnimateParam('dropdown.menu.expand', true));
  return TransitionEffect.asymmetric(
    TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: -6 }))
      .animation(readerMotionAnimateParam('dropdown.menu.expand', false)),
    TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: -6 }))
      .animation(readerMotionAnimateParam('dropdown.menu.collapse', false)));
}

@Component
export struct SourceJourneyPageChrome {
  @StorageProp('readerNavigationAppearancePreferences') private navigationAppearance: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @State private press: ReaderPressTarget | undefined = undefined;
  @Prop title: string = '';
  @Prop topSafeInset: number = 0;
  @Prop bottomSafeInset: number = 0;
  @Prop leftSafeInset: number = 0;
  @Prop rightSafeInset: number = 0;
  @Prop expandedLayout: boolean = false;
  @Prop nativeTitle: boolean = false;
  @Prop showBack: boolean = true;
  @Prop menuId: string = '';
  @Prop @Watch('resetPress') menuEnabled: boolean = false;
  @Prop exportEnabled: boolean = false;
  @Prop @Watch('resetPress') menuVisible: boolean = false;
  @Prop @Watch('resetPress') inputEnabled: boolean = true;
  @Prop @Watch('resetPress') contentCovered: boolean = false;
  @Prop topFadeProgress: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  onBack: () => void = (): void => {};
  onToggleMenu: () => void = (): void => {};
  onDismissMenu: () => void = (): void => {};
  onMenuAction: (action: SourceJourneyMenuAction) => void = (_action: SourceJourneyMenuAction): void => {};
  @BuilderParam content: () => void = this.emptyContent;

  aboutToDisappear(): void { this.resetPress(); }
  private resetPress(): void { this.press = undefined; }

  private canPress(): boolean { return this.inputEnabled && this.menuEnabled && !this.contentCovered; }

  @Builder private emptyContent() {}

  private menuAvailable(): boolean {
    return this.menuId.length > 0 && !this.contentCovered;
  }

  private actions(): ReaderSecondaryAction[] {
    if (!this.menuAvailable()) return [];
    return [{
      id: this.menuId, label: '书源管理更多操作', enabled: this.menuEnabled,
      symbol: readerMoreSymbol(true), presentation: readerMorePresentation(true),
      onAction: (): void => this.onToggleMenu(),
    }];
  }

  private legacyNativeSymbol(): boolean {
    return this.secondaryChrome?.enabled() !== true && isReaderNativeChromeStyle(this.navigationAppearance);
  }

  @Builder
  private legacyMore() {
    if (this.menuId.length > 0) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerMoreSymbol(this.legacyNativeSymbol()), iconSize: 20,
          iconColor: readerAppColor('TOK_INK', this.scheme),
          presentation: readerMorePresentation(this.legacyNativeSymbol()),
        });
      }
      .id(this.menuId).width(44).height(44).borderRadius(22).padding(0)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22, this.canPress(),
        this.press?.key === 'more', false))
      .scale(readerPressScale(this.press?.key === 'more', this.reduceMotion))
      .opacity(readerPressOpacity(this.press?.key === 'more', this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .accessibilityText('书源管理更多操作').enabled(this.menuEnabled)
      .onTouch((event: TouchEvent): void => {
        this.press = readerPressTarget(event, this.press, 'more', this.canPress() && !this.menuVisible);
      })
      .onClick((): void => { if (this.canPress() && !this.menuVisible) this.onToggleMenu(); });
    }
  }

  @Builder
  private menuItem(label: string, id: string, action: SourceJourneyMenuAction) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(label).fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
        .width('100%').textAlign(TextAlign.Start).wordBreak(WordBreak.BREAK_ALL)
        .fontColor(readerAppColor('TOK_INK', this.scheme));
    }.id(id).width('100%').constraintSize({ minHeight: 44 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
      .borderRadius(10)
      .enabled(this.canPress() && (action !== 'export' || this.exportEnabled))
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 10, 10,
        this.canPress() && (action !== 'export' || this.exportEnabled), this.press?.key === action, false))
      .scale(readerPressScale(this.press?.key === action, this.reduceMotion))
      .opacity(readerPressOpacity(this.press?.key === action, this.reduceMotion,
        this.menuEnabled && (action !== 'export' || this.exportEnabled) ? 1 : 0.45))
      .animation(readerPressAnimation(this.reduceMotion))
      .onTouch((event: TouchEvent): void => {
        this.press = readerPressTarget(event, this.press, action,
          this.canPress() && (action !== 'export' || this.exportEnabled) && this.menuVisible);
      })
      .onClick((): void => {
        if (this.canPress() && (action !== 'export' || this.exportEnabled) && this.menuVisible) this.onMenuAction(action);
      });
  }

  @Builder
  private menu() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Column().width('100%').height('100%').backgroundColor(Color.Transparent)
        .onClick((): void => this.onDismissMenu());
      Scroll() {
        Column({ space: 2 }) {
          this.menuItem('分组管理', 'reader-source-v9-open-groups', 'groups');
          Row().width('100%').height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_LINE', this.scheme));
          this.menuItem('书源订阅', '', 'subscriptions');
          Row().width('100%').height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_LINE', this.scheme));
          this.menuItem('导出全部书源', '', 'export');
        }.width('100%');
      }
      .width(208).constraintSize({ maxWidth: '92%', maxHeight: '65%' }).scrollBar(BarState.Auto)
      .padding(6).borderRadius(14)
      .margin({ top: this.topSafeInset + 50, right: Math.max(TOK_SCREEN_INSET, this.rightSafeInset), bottom: this.bottomSafeInset })
      .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
      .transition(sourceDropdownTransition(this.reduceMotion));
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Default);
  }

  @Builder
  private page() {
    Column({ space: this.nativeTitle ? 0 : 10 }) {
      PageBackBar({
        title: this.title, showBack: this.showBack && !(this.nativeTitle && this.contentCovered),
        backFocusId: 'reader-source-back', balancedCenteredSlots: true, floating: true, centered: true,
        secondaryChrome: this.secondaryChrome, secondaryActions: this.actions(),
        secondaryHeaderCovered: this.contentCovered || this.menuVisible || !this.inputEnabled,
        trailingWidthVp: 44, onBack: (): void => this.onBack(),
        trailing: (): void => { this.legacyMore(); },
      });
      this.content();
    }.width('100%').height('100%').constraintSize({ maxWidth: this.expandedLayout ? TOK_CONTENT_MAX_W_TABLET : 640 })
      .padding({ left: Math.max(TOK_SCREEN_INSET, this.leftSafeInset), right: Math.max(TOK_SCREEN_INSET, this.rightSafeInset),
        top: this.nativeTitle ? readerNativeSecondaryContentStartInset(this.topSafeInset) : this.topSafeInset,
        bottom: this.bottomSafeInset })
      .accessibilityLevel(this.contentCovered || this.menuVisible ? 'no-hide-descendants' : 'auto')
      .hitTestBehavior(this.inputEnabled && !this.contentCovered && !this.menuVisible ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private centeredPage() {
    Stack({ alignContent: Alignment.Center }) {
      this.page();
    }.width('100%').height('100%');
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.secondaryChrome !== undefined) {
        ReaderImmersiveTopContent({
          immersiveEnabled: this.nativeTitle, safeTop: this.topSafeInset, progress: this.topFadeProgress,
          scheme: this.scheme, effects: isReaderRealtimeBlurEnabled(this.navigationAppearance),
          content: (): void => { this.centeredPage(); },
        });
      } else {
        this.page();
      }
      if (this.menuVisible) this.menu();
    }.width('100%').height('100%');
  }
}
