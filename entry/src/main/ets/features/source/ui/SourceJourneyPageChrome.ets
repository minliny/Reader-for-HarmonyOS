import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import type { ReaderSecondaryAction, ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { readerMoreSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressScale, ReaderPressTarget, readerPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderLayoutTokens';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderImmersiveTopContent } from '../../../ui/layout/ReaderImmersiveTopVeil';
import { ReaderAppearanceFadeController } from '../../../ui/layout/ReaderPostLayoutFrame';
import { readerNativeSecondaryContentStartInset } from '../../../ui/layout/ReaderScrollLayout';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';

@Component
export struct SourceJourneyPageChrome {
  @StorageProp('readerNavigationAppearancePreferences') @Watch('onNavigationAppearanceChanged')
  private navigationAppearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @State private press: ReaderPressTarget | undefined = undefined;
  @State private headerAppearanceOpacity: number = 1;
  private mounted: boolean = false;
  private readonly appearanceFade: ReaderAppearanceFadeController = new ReaderAppearanceFadeController();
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
  @Prop @Watch('resetPress') batchMode: boolean = false;
  @Prop batchAllSelected: boolean = false;
  @Prop @Watch('resetPress') batchSelectAllEnabled: boolean = false;
  @Prop @Watch('resetPress') menuVisible: boolean = false;
  @Prop @Watch('resetPress') inputEnabled: boolean = true;
  @Prop @Watch('resetPress') contentCovered: boolean = false;
  @Prop topFadeProgress: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  onBack: () => void = (): void => {};
  onBatchCancel: () => void = (): void => {};
  onBatchToggleAll: () => void = (): void => {};
  onToggleMenu: () => void = (): void => {};
  @BuilderParam content: () => void = this.emptyContent;

  aboutToAppear(): void {
    this.mounted = true;
    this.appearanceFade.syncInitial(isReaderNativeChromeStyle(this.navigationAppearance));
  }
  aboutToDisappear(): void {
    this.mounted = false;
    this.appearanceFade.cancel();
    this.headerAppearanceOpacity = 1;
    this.resetPress();
  }
  private onNavigationAppearanceChanged(): void {
    const nextNative = isReaderNativeChromeStyle(this.navigationAppearance);
    this.appearanceFade.handleChromeChanged(
      nextNative,
      !nextNative,
      (): UIContext => this.getUIContext(),
      this.reduceMotion,
      (): boolean => this.mounted,
      (opacity: number): void => { this.headerAppearanceOpacity = opacity; },
    );
  }
  private resetPress(): void { this.press = undefined; }

  private canPress(): boolean { return this.inputEnabled && this.menuEnabled && !this.contentCovered; }

  @Builder private emptyContent() {}

  private menuAvailable(): boolean {
    return this.menuId.length > 0 && !this.contentCovered;
  }

  private actions(): ReaderSecondaryAction[] {
    if (this.contentCovered) return [];
    if (this.batchMode) {
      return [{
        id: 'reader-source-batch-all',
        label: this.batchAllSelected ? '取消全选' : '全选',
        enabled: this.batchSelectAllEnabled,
        emphasized: true,
        borderless: true,
        onAction: (): void => this.onBatchToggleAll(),
      }];
    }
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
    if (this.batchMode) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text(this.batchAllSelected ? '取消全选' : '全选')
          .fontSize(13).lineHeight('17fp').fontWeight(FontWeight.Medium)
          .minFontScale(1).maxFontScale(1.4)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
      }
      .id('reader-source-batch-all').constraintSize({ minWidth: 44 }).height(44).borderRadius(22).padding({ left: 8, right: 8 })
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 22, 22,
        this.inputEnabled && !this.contentCovered && this.batchSelectAllEnabled, this.press?.key === 'batchAll', false))
      .scale(readerPressScale(this.press?.key === 'batchAll', this.reduceMotion))
      .opacity(readerPressOpacity(this.press?.key === 'batchAll', this.reduceMotion, this.batchSelectAllEnabled ? 1 : 0.45))
      .animation(readerPressAnimation(this.reduceMotion))
      .accessibilityText(this.batchAllSelected ? '取消全选' : '全选').enabled(this.batchSelectAllEnabled)
      .onTouch((event: TouchEvent): void => {
        this.press = readerPressTarget(event, this.press, 'batchAll',
          this.inputEnabled && !this.contentCovered && this.batchSelectAllEnabled);
      })
      .onClick((): void => {
        if (this.inputEnabled && !this.contentCovered && this.batchSelectAllEnabled) this.onBatchToggleAll();
      });
    } else if (this.menuId.length > 0) {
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
  private page() {
    Column({ space: this.nativeTitle ? 0 : 10 }) {
      PageBackBar({
        title: this.title,
        showBack: (this.batchMode || this.showBack) && !(this.nativeTitle && this.contentCovered),
        leadingActionLabel: this.batchMode ? '取消' : '',
        backFocusId: this.batchMode ? 'reader-source-batch-cancel' : 'reader-source-back',
        balancedCenteredSlots: true, floating: true, centered: true,
        secondaryChrome: this.secondaryChrome, secondaryActions: this.actions(),
        secondaryHeaderCovered: this.contentCovered || this.menuVisible || !this.inputEnabled,
        trailingWidthVp: this.batchMode ? 76 : 44,
        onBack: (): void => this.onBack(),
        onLeadingAction: (): void => this.onBatchCancel(),
        trailing: (): void => { this.legacyMore(); },
      }).opacity(this.headerAppearanceOpacity);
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
    Column() {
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
      }.width('100%').layoutWeight(1);
    }.width('100%').height('100%');
  }
}
