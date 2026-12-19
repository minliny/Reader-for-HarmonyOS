import { ReaderSecondaryActionGroup, ReaderSecondaryChrome, readerSecondaryActionGroupWidth, readerSecondaryActionSideWidth,
  readerSecondaryBackAction, type ReaderSecondaryAction } from './ReaderSecondaryChrome';
import { isReaderNativeChromeStyle } from '../../common/HarmonyCapabilityPolicy';
import { READER_LAYOUT_DEBUG_BUILD } from '../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { ReaderBackgroundEffectModifier, readerLayoutCarrierResponseRegion } from '../layout/ReaderPageNativeAttributes';
import { DIRECTORY_CHROME_VISUAL as visual, mangaDirectoryScale, mangaDirectoryHeaderHeight } from '../foundation/ReaderDirectoryChromeVisual';
import { MangaDirectoryPressFeedback } from '../foundation/MangaDirectoryPressFeedback';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import {
  readerClassicFloatingSurface,
  readerFrostedBarMaterial,
  readerFrostedSurfaceElevation,
  readerSurfaceLayerSpec,
  readerSurfaceElevation,
} from '../surfaces/ReaderSurfaceSpecs';
import { ReaderRaisedShape, resolveReaderRaisedShape } from '../layout/ReaderRaisedShape';
import { readerPageAreaLength } from '../layout/ReaderPageShell';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../controls/ReaderActionAccessibility';
import { TOK_SPACE_CONTROL_INLINE } from '../foundation/ReaderTokens';
import { TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import {
  readerInteractiveSafeLeft,
  readerInteractiveSafeRight,
} from '../foundation/ReaderWindowMetrics';
import { readerPageSafeLeft, readerPageSafeRight } from '../layout/ReaderPageGeometry';
import { TYPE_DOWNLOAD_HEADER_TITLE, TYPE_PAGE_TITLE } from '../foundation/ReaderTypography';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../foundation/ReaderFontFamilies.ts';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_FLOATING_HEADER_TOP_GAP, APP_HEADER_BAR_HEIGHT, DOWNLOAD_HEADER_HEIGHT,
  DOWNLOAD_HEADER_ACTION_WIDTH, DOWNLOAD_HEADER_ACTION_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import { readerScaledBarHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import {
  defaultNavigationPreferences,
  READER_NO_SHADOW,
  readerCustomSurfacePaint,
} from '../surfaces/ReaderSurfaceMaterial';

const DOWNLOAD_HEADER_SLOT_WIDTH = 80;
const DOWNLOAD_HEADER_PADDING_Y = 3;
const DOWNLOAD_HEADER_RADIUS = 18;

// 二级页面共用返回栏和标题字阶。漫画目录沿用其独立视觉合同。
// 曾被 Settings/SourceManagement/Sync/Rss/LocalBookDetail 各自复制实现。
@Component
export struct PageBackBar {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationAppearance: ReaderNavigationPreferences = defaultNavigationPreferences();

  @StorageProp('readerWindowMetricsRevision') readerWindowMetricsRevision: number = 0;
  @Prop @Watch('publishSecondaryHeader') title: string = '';
  @Prop @Watch('publishSecondaryHeader') subtitle: string = '';
  @Prop trailingWidthVp: number = 44;
  @Prop @Watch('publishSecondaryHeader') leadingActionLabel: string = '';
  onLeadingAction: () => void = (): void => {};
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop @Watch('publishSecondaryHeader') secondaryTitleOpacity: number = 1;
  @Prop @Watch('publishSecondaryHeader') secondaryOverDarkBackdrop: boolean = false;
  @Prop @Watch('publishSecondaryHeader') secondaryHeaderCovered: boolean = false;
  @Prop @Watch('publishSecondaryHeader') secondaryActions: ReaderSecondaryAction[] = [];
  private secondaryPublishPending: boolean = false;
  @Prop balancedCenteredSlots: boolean = false;
  @Prop centered: boolean = false;
  @Prop chromeMode: 'auto' | 'nativeEdge' | 'floatingPill' = 'auto';
  @Prop paneOriginX: number = -1;
  @Prop paneWidthVp: number = -1;
  @Prop minimumBarHeightVp: number = 0;
  @Prop layoutExpectedTopGapVp: number = -1;
  @Prop @Watch('onRaisedRecipeChanged') floating: boolean = false;
  /** Rounded fixed bars keep their geometry without inheriting lift. */
  @Prop elevation: 'fixed' | 'floating' | 'raised' = 'fixed';
  @Prop embeddedWide: boolean = false;
  @Prop material: 'solid' | 'veil' = 'solid';
  @State private raisedShape: ReaderRaisedShape | undefined = undefined;
  @State private measuredTrailingWidthVp: number = -1;
  private mounted: boolean = false;
  private appearanceEpoch: number = 0;
  @Prop @Watch('onRaisedRecipeChanged') variant: 'standard' | 'mangaDirectory' | 'download' = 'standard';
  /**
   * Header surface is an explicit variant contract. Secondary pages are
   * fixed above a scrolling body, so the standard variant is solid by
   * default; callers that intentionally float over reader content must opt
   * into transparent explicitly. Manga and floating variants always retain
   * their own surface treatment below.
   */
  @Prop surface: 'solid' | 'transparent' = 'solid';
  /** 可选父页面颜色；默认颜色在渲染时读取当前主题，不能冻结在构造阶段。 */
  @Prop titleColor: string = '';
  @Prop @Watch('publishSecondaryHeader') backLabel: string = '返回';
  @Prop @Watch('publishSecondaryHeader') backSymbol: 'back' | 'close' = 'back';
  @Prop @Watch('publishSecondaryHeader') backFocusId: string = '';
  @Prop @Watch('publishSecondaryHeader') showBack: boolean = true;
  @Prop @Watch('publishSecondaryHeader') backEnabled: boolean = true;
  onBack: () => void = (): void => {};
  onHeightChange: (height: number) => void = (_height: number): void => {};
  /** 可选尾部槽 (如 SourceManagement 的 44×44 more 钮); 未传时不渲染。 */
  @BuilderParam trailing?: () => void;

  aboutToAppear(): void {
    this.appearanceEpoch += 1;
    this.raisedShape = undefined;
    this.measuredTrailingWidthVp = -1;
    this.mounted = true;
    this.publishSecondaryHeader();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.pressPointer = -1;
    this.secondaryChrome?.release(this);
  }

  private observePress(event: TouchEvent): void {
    this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && !this.secondaryHeaderCovered);
  }

  private secondaryLeadingAction(): ReaderSecondaryAction | undefined {
    if (this.leadingActionLabel.length > 0) {
      return { label: this.leadingActionLabel, id: this.backFocusId || 'reader-secondary-leading-action',
        borderless: true, onAction: (): void => this.onLeadingAction() };
    }
    return this.showBack ? readerSecondaryBackAction(this.backLabel, this.backFocusId || 'reader-secondary-back',
      (): void => this.triggerBack(), { symbol: this.backSymbol, enabled: this.backEnabled }) : undefined;
  }

  private triggerBack(): void {
    if (this.backEnabled) this.onBack();
  }

  private publishSecondaryHeader(): void {
    const chrome = this.secondaryChrome;
    if (chrome === undefined || !chrome.hdsAvailable || !this.mounted || this.secondaryPublishPending) return;
    this.secondaryPublishPending = true;
    void Promise.resolve().then((): void => {
      this.secondaryPublishPending = false;
      if (!this.mounted) return;
      chrome.publish(this, {
        title: this.title, subtitle: this.subtitle, opacity: this.secondaryTitleOpacity,
        covered: this.secondaryHeaderCovered, overDarkBackdrop: this.secondaryOverDarkBackdrop,
        leading: this.secondaryLeadingAction(), trailing: this.secondaryActions,
      });
    });
  }

  build() {
    if (this.secondaryNativeTitle()) {
      // The destination renders this mounted header's actions in its title bar.
      Blank().width(0).height(0).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
    } else if (this.raised()) {
      Stack({ alignContent: Alignment.TopStart }) {
        this.panel();
      }.width('100%').clip(false).hitTestBehavior(HitTestMode.Default)
        .responseRegion(readerLayoutCarrierResponseRegion());
    } else {
      this.panel();
    }
  }

  @Builder
  private panel() {
    Stack({ alignContent: Alignment.Center }) {
      Row({ space: this.variant === 'standard' ? TOK_SPACE_CONTROL_INLINE : 0 }) {
      if (this.leadingActionLabel.length > 0) {
        Row() {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Text(this.leadingActionLabel).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(13)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).minFontSize(10).maxFontSize(13)
              .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          }.id(this.backFocusId.length > 0 ? this.backFocusId : undefined)
            .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
            .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .constraintSize({ minWidth: 44 }).height(44).padding({ left: 8, right: 8 })
            .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 22))
            .accessibilityText(this.leadingActionLabel)
            .onTouch((event: TouchEvent): void => this.observePress(event))
            .onDisAppear((): void => { this.pressPointer = -1; })
            .onClick((): void => this.onLeadingAction());
        }.width(this.resolvedSlotWidth()).justifyContent(FlexAlign.Start);
      } else if (!this.showBack) {
        if (this.centered || this.variant === 'download') {
          Blank().width(this.variant === 'download' ? DOWNLOAD_HEADER_SLOT_WIDTH : this.resolvedSlotWidth()).height(44);
        }
      } else if (this.variant === 'download') {
        this.downloadBack();
      } else {
        if (this.centered && (this.secondaryContract() || this.balancedCenteredSlots)) {
          Row() { this.backButton(); }.width(this.resolvedSlotWidth());
        } else {
          this.backButton();
        }
      }

      if (this.variant === 'download') {
        Text(this.title).fontFamily(TYPE_DOWNLOAD_HEADER_TITLE.fontFamily).fontWeight(TYPE_DOWNLOAD_HEADER_TITLE.fontWeight)
          .fontSize(TYPE_DOWNLOAD_HEADER_TITLE.fontSizeFp).lineHeight(`${TYPE_DOWNLOAD_HEADER_TITLE.lineHeightFp ?? Math.round(TYPE_DOWNLOAD_HEADER_TITLE.fontSizeFp * 1.5)}fp`)
          .halfLeading(true).fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Center).layoutWeight(1)
          .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'header-content', id: 'back-bar-title' } as LayoutInvariantTag : undefined);
      } else if (this.subtitle.length > 0 && this.variant === 'standard') {
        Column({ space: 1 }) {
          Text(this.title)
            .fontFamily(TYPE_PAGE_TITLE.fontFamily)
            .fontWeight(TYPE_PAGE_TITLE.fontWeight)
            .fontSize(16)
            .lineHeight('20fp')
            .halfLeading(true)
            .minFontScale(0)
            .maxFontScale(Math.max(1, this.fontScale()))
            .fontColor(this.titleColor.length > 0 ? this.titleColor : readerAppColor('TOK_INK', this.appThemeScheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .accessibilityText(this.title)
            .textAlign(this.centered ? TextAlign.Center : TextAlign.Start)
            .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
              ? { role: 'header-content', id: 'back-bar-title' } as LayoutInvariantTag : undefined);
          Text(this.subtitle)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontWeight(FontWeight.Regular)
            .fontSize(11)
            .lineHeight('14fp')
            .halfLeading(true)
            .minFontScale(0)
            .maxFontScale(Math.max(1, this.fontScale()))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .textAlign(this.centered ? TextAlign.Center : TextAlign.Start);
        }
        .layoutWeight(1)
        .alignItems(this.centered ? HorizontalAlign.Center : HorizontalAlign.Start);
      } else {
        Text(this.title)
          .fontFamily(this.variant === 'mangaDirectory' ? READER_FONT_NOTO_SANS_SC_UI_BOLD : TYPE_PAGE_TITLE.fontFamily)
          .fontWeight(this.variant === 'mangaDirectory' ? visual.headerFontWeight : TYPE_PAGE_TITLE.fontWeight)
          .fontSize(this.variant === 'mangaDirectory' ? visual.headerFontSize : TYPE_PAGE_TITLE.fontSizeFp)
          .lineHeight(this.adaptsTitleSize() ? undefined :
            `${this.variant === 'mangaDirectory' ? visual.headerLineHeight : TYPE_PAGE_TITLE.lineHeightFp}fp`)
          .minFontSize(this.adaptsTitleSize() ? Math.round(TYPE_PAGE_TITLE.fontSizeFp * 0.75) : undefined)
          .maxFontSize(this.adaptsTitleSize() ? TYPE_PAGE_TITLE.fontSizeFp : undefined)
          .heightAdaptivePolicy(TextHeightAdaptivePolicy.LAYOUT_CONSTRAINT_FIRST)
          .constraintSize({ maxHeight: this.multilineTitle() ? this.standardTitleHeightLimit() : undefined })
          .halfLeading(true)
          .minFontScale(this.variant === 'mangaDirectory' ? Math.min(1, this.mangaFontScale()) : 0)
          .maxFontScale(this.variant === 'mangaDirectory' ? Math.max(1, this.mangaFontScale()) : Math.max(1, this.fontScale()))
          .fontColor(this.titleColor.length > 0 ? this.titleColor : readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(this.multilineTitle() ? 2 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .accessibilityText(this.title)
          .layoutWeight(1)
          .textAlign(this.centered ? TextAlign.Center : TextAlign.Start)
          .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'header-content', id: 'back-bar-title' } as LayoutInvariantTag : undefined);
      }

      if (this.variant === 'download') {
        Row() {
          Blank().layoutWeight(1);
          if (this.trailing !== undefined) { this.trailing(); }
        }.width(DOWNLOAD_HEADER_SLOT_WIDTH);
      } else if (this.usesSharedTextActions()) {
        Row() {
          ReaderSecondaryActionGroup({ actions: this.secondaryActions, widthLimit: this.textActionWidthLimit(),
            active: !this.secondaryHeaderCovered, nativeTitle: false });
        }.width(this.resolvedSlotWidth()).justifyContent(FlexAlign.End);
      } else if (this.trailing !== undefined) {
        if (this.variant === 'mangaDirectory') {
          Stack({ alignContent: Alignment.Center }) { this.trailing(); }
            .width(visual.headerSlot)
            .height(visual.headerSlot);
        } else {
          Stack({ alignContent: this.trailingWidthVp > 44 ? Alignment.End : Alignment.Center }) { this.trailing(); }
            .constraintSize({ minWidth: this.trailingWidthVp, minHeight: 44 })
            .onAreaChange((_old: Area, area: Area): void => {
              const width = readerPageAreaLength(area.width);
              if (this.mounted && Number.isFinite(width) && width > 0 &&
                Math.abs(width - this.measuredTrailingWidthVp) > 0.5) {
                this.measuredTrailingWidthVp = width;
              }
            });
        }
      } else if (this.centered) {
        Blank().width(this.variant === 'mangaDirectory' ? visual.headerSlot : 44).height(this.variant === 'mangaDirectory' ? visual.headerSlot : 44);
      }
      }
      .width('100%')
      .constraintSize({ minHeight: this.barHeight() })
      .padding({ left: this.leftInset(), right: this.rightInset(),
        top: this.verticalInset(),
        bottom: this.verticalInset() })
      .alignItems(VerticalAlign.Center)
      .attributeModifier(new ReaderBackgroundEffectModifier(this.panelBackground(),
        !this.nativeChrome() && this.surfaceMaterial()?.frosted === true ? readerFrostedBarMaterial(this.appThemeScheme) : undefined))
      .border(this.nativeChrome() ? { width: 0, color: Color.Transparent } :
        { width: !this.framed() ? 0 :
          this.variant === 'mangaDirectory' ? visual.borderWidth : 1,
          color: readerSurfaceLayerSpec('chromeBar', this.appThemeScheme,
            this.surfaceMaterial()?.frosted === true ? 'frosted' : 'solid').outline })
      .borderRadius(this.panelRadius())
      .clip(this.panelRadius() > 0 || (this.variant === 'download' && this.effectiveElevation() === 'fixed' && !this.veil() && this.surface === 'solid'));
    }
    .width('100%')
    .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: this.effectiveFloating() ? 'floating-header' : 'fixed-header', id: 'page-back-bar',
          expectedHeightVp: this.barHeight(), expectedTopGapVp: this.layoutExpectedTopGapVp >= 0
            ? this.layoutExpectedTopGapVp : this.effectiveFloating() ? APP_FLOATING_HEADER_TOP_GAP : 0 } as LayoutInvariantTag : undefined)
    .constraintSize({ minHeight: this.barHeight(),
      maxWidth: this.effectiveFloating() ? 580 : undefined })
    .borderRadius(this.panelRadius())
    .shadow(this.nativeChrome() ? READER_NO_SHADOW :
      this.surfaceMaterial()?.frosted === true ?
        (this.raised() || (this.effectiveFloating() && this.effectiveElevation() === 'floating') ?
          readerFrostedSurfaceElevation(this.raised() ? 'raised' : 'floating', this.appThemeScheme) : READER_NO_SHADOW) :
      readerSurfaceElevation(this.raised() || (this.effectiveFloating() && this.effectiveElevation() === 'floating') ?
        'raised' : 'fixed', this.appThemeScheme))
    .clip(false)
    .hitTestBehavior(this.secondaryHeaderCovered ? HitTestMode.None : HitTestMode.Default)
    .accessibilityLevel(this.secondaryHeaderCovered ? 'no-hide-descendants' : 'auto')
    .responseRegion(readerLayoutCarrierResponseRegion(this.nativeChrome() || this.veil() || this.surface === 'solid'))
    .onTouch((): void => {})
    .onAreaChange(this.panelAreaChangeHandler());
  }

  @Builder
  private backButton() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol(this.backSymbol),
        iconSize: this.variant === 'mangaDirectory' ? visual.headerIcon : this.backSymbol === 'close' ? 18 : 24,
        iconColor: readerAppColor(this.variant === 'mangaDirectory' ? 'TOK_DOWNLOAD_INK' : 'TOK_INK',
          this.appThemeScheme),
      });
    }
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion,
      this.backEnabled ? (this.variant === 'mangaDirectory' && this.pressPointer >= 0 && !this.reduceMotion ? visual.pressOpacity : 1) : 0.45))
    .animation(readerPressAnimation(this.reduceMotion))
    .width(this.variant === 'mangaDirectory' ? visual.headerSlot : 44)
    .height(this.variant === 'mangaDirectory' ? visual.headerSlot : 44)
    .padding(0)
    .enabled(this.backEnabled)
    .attributeModifier(new ReaderActionAccessibility(this.backLabel, this.backEnabled, false, true,
      new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, this.variant === 'mangaDirectory' ? visual.headerButtonRadius : 22),
      'nativeButton', new MangaDirectoryPressFeedback(this.backEnabled, this.variant === 'mangaDirectory', this.appThemeScheme, 'nativeButton', true)))
    .id(this.backFocusId)
    .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'key-control', id: 'page-back-button' } as LayoutInvariantTag : undefined)
    .onTouch((event: TouchEvent): void => this.observePress(event))
    .onDisAppear((): void => { this.pressPointer = -1; })
    .onClick((): void => this.triggerBack());
  }

  @Builder
  private downloadBack() {
    Row() {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol(this.backSymbol),
          iconSize: 18,
          iconColor: readerAppColor('TOK_DOWNLOAD_INK', this.appThemeScheme),
        });
      }.scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.backEnabled ? 1 : 0.45))
        .animation(readerPressAnimation(this.reduceMotion))
        .id(this.backFocusId).width(DOWNLOAD_HEADER_ACTION_WIDTH).height(DOWNLOAD_HEADER_ACTION_HEIGHT)
        .padding(0).attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme))
        .responseRegion(readerActionTouchRegion(DOWNLOAD_HEADER_ACTION_WIDTH, DOWNLOAD_HEADER_ACTION_HEIGHT))
        .onTouch((event: TouchEvent): void => this.observePress(event))
        .onDisAppear((): void => { this.pressPointer = -1; })
        .enabled(this.backEnabled).accessibilityText(this.backLabel).onClick((): void => this.triggerBack());
    }.width(DOWNLOAD_HEADER_SLOT_WIDTH);
  }

  private effectiveElevation(): 'fixed' | 'floating' | 'raised' {
    return this.embeddedWide ? 'floating' : this.elevation;
  }

  private secondaryContract(): boolean {
    this.readerWindowMetricsRevision;
    return this.secondaryChrome?.enabled() === true;
  }

  private secondaryNativeTitle(): boolean {
    return this.secondaryContract() && this.secondaryChrome?.nativeTitle(this.navigationAppearance) === true;
  }

  private nativeChrome(): boolean {
    if (this.secondaryContract()) return false;
    if (this.chromeMode === 'nativeEdge') return true;
    if (this.chromeMode === 'floatingPill') return false;
    return this.variant === 'standard' && this.floating && isReaderNativeChromeStyle(this.navigationAppearance);
  }
  private effectiveFloating(): boolean {
    return this.secondaryContract() || (this.floating && !this.nativeChrome());
  }
  private framed(): boolean { return this.effectiveFloating() || this.variant === 'download'; }
  private multilineTitle(): boolean { return this.variant === 'standard'; }
  private usesSharedTextActions(): boolean {
    return this.secondaryContract() && this.secondaryActions.length > 0 &&
      this.secondaryActions.every((action: ReaderSecondaryAction): boolean => action.symbol === undefined);
  }

  private textActionWidthLimit(): number {
    const metrics = readerWindowMetrics();
    const fallback = metrics.windowRect.width - Math.max(TOK_SCREEN_INSET, readerInteractiveSafeLeft(metrics)) -
      Math.max(TOK_SCREEN_INSET, readerInteractiveSafeRight(metrics));
    const measured = this.currentRaisedShape();
    const width = measured?.identity === this.raisedShapeIdentity() ? measured.width : fallback;
    return readerSecondaryActionSideWidth(width, this.leftInset() + this.rightInset() + 2 * TOK_SPACE_CONTROL_INLINE);
  }

  private resolvedSlotWidth(): number {
    if (this.usesSharedTextActions()) {
      return Math.max(44, readerSecondaryActionGroupWidth(this.getUIContext(), this.secondaryActions, this.textActionWidthLimit()));
    }
    return this.trailing !== undefined ? Math.max(44, this.trailingWidthVp, this.measuredTrailingWidthVp) : this.trailingWidthVp;
  }
  private adaptsTitleSize(): boolean { return this.multilineTitle() && this.fontScale() > 1; }
  private standardTitleHeightLimit(): number { return APP_HEADER_BAR_HEIGHT * 2; }
  private verticalInset(): number { return this.variant === 'download' ? DOWNLOAD_HEADER_PADDING_Y : 0; }
  private raised(): boolean {
    return this.secondaryContract() ||
      (this.variant === 'standard' && this.effectiveElevation() === 'raised' && !this.nativeChrome());
  }
  private veil(): boolean {
    return this.effectiveFloating() || (!this.nativeChrome() && this.variant === 'standard' && this.material === 'veil');
  }

  private surfaceMaterial(): ReaderCustomSurfacePaint | undefined {
    return !this.secondaryContract() && this.veil() ?
      readerCustomSurfacePaint('chromeBar', this.navigationAppearance) : undefined;
  }

  private panelBackground(): ResourceColor {
    if (this.nativeChrome()) {
      return Color.Transparent;
    }
    if (this.veil()) {
      return this.surfaceMaterial()?.frosted !== true ?
        readerClassicFloatingSurface(this.appThemeScheme) : Color.Transparent;
    }
    return this.surface === 'solid' ? readerAppColor('TOK_PAPER', this.appThemeScheme) : Color.Transparent;
  }

  private requestedRadius(): number {
    return this.variant === 'download' ? this.barHeight() / 2 : this.effectiveFloating() ? this.barHeight() / 2 : 0;
  }

  private raisedShapeIdentity(): string {
    return JSON.stringify(['page-back', this.appearanceEpoch, this.readerWindowMetricsRevision,
      this.variant, this.effectiveFloating(), this.effectiveElevation(), this.barHeight(), this.requestedRadius()]);
  }

  private currentRaisedShape(): ReaderRaisedShape | undefined {
    return this.mounted ? this.raisedShape : undefined;
  }

  private onRaisedRecipeChanged(): void {
    const shape = this.raisedShape;
    if (shape !== undefined) {
      const identity = this.secondaryChrome === undefined ? this.raisedShapeIdentity() : shape.identity;
      this.raisedShape = resolveReaderRaisedShape(identity, shape.width, shape.height, this.requestedRadius());
    }
  }

  private panelRadius(): number {
    return this.currentRaisedShape()?.radius ?? resolveReaderRaisedShape(this.raisedShapeIdentity(),
      readerWindowMetrics().windowRect.width, this.barHeight(), this.requestedRadius())?.radius ?? 0;
  }

  private panelAreaChangeHandler(): (_old: Area, next: Area) => void {
    const identity = this.raisedShapeIdentity();
    const variant = this.variant;
    return (_old: Area, next: Area): void => {
      if (!this.mounted || identity !== this.raisedShapeIdentity() || variant !== this.variant) return;
      if (this.raised()) this.captureRaisedArea(next, identity);
      this.onHeightChange(readerPageAreaLength(next.height));
    };
  }

  private captureRaisedArea(next: Area, identity: string): void {
    if (!this.mounted || identity !== this.raisedShapeIdentity()) return;
    const width = readerPageAreaLength(next.width);
    const height = readerPageAreaLength(next.height);
    const shape = resolveReaderRaisedShape(identity, width, height, this.requestedRadius());
    if (shape === undefined) return;
    const previous = this.raisedShape;
    if (previous?.identity === identity && Math.abs(width - previous.width) <= .25 && Math.abs(height - previous.height) <= .25) return;
    this.raisedShape = shape;
  }

  private mangaFontScale(): number {
    const revision = this.readerWindowMetricsRevision;
    return mangaDirectoryScale(revision < 0 ? 1 : readerWindowMetrics().systemFontScale);
  }

  private fontScale(): number {
    if (this.readerWindowMetricsRevision < 0) return 1;
    const scale = readerWindowMetrics().systemFontScale;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private barHeight(): number {
    if (this.variant === 'download') {
      return readerScaledBarHeight(DOWNLOAD_HEADER_HEIGHT,
        TYPE_DOWNLOAD_HEADER_TITLE.lineHeightFp ?? 24, this.fontScale(), DOWNLOAD_HEADER_PADDING_Y);
    }
    if (this.variant === 'mangaDirectory') return mangaDirectoryHeaderHeight(this.mangaFontScale());
    const baseHeight = this.effectiveFloating()
      ? readerScaledBarHeight(this.minimumBarHeightVp > 0 ? this.minimumBarHeightVp : APP_FLOATING_HEADER_BAR_HEIGHT, TYPE_PAGE_TITLE.lineHeightFp as number, this.fontScale(), 0)
      : Math.min(this.standardTitleHeightLimit(),
        readerScaledBarHeight(APP_HEADER_BAR_HEIGHT, TYPE_PAGE_TITLE.lineHeightFp as number, this.fontScale(), 0));
    return this.subtitle.length > 0 ? Math.max(baseHeight, Math.ceil(35 * this.fontScale()) + 12) : baseHeight;
  }

  private leftInset(): number {
    if (this.variant === 'mangaDirectory') return visual.headerPadding;
    // The floating frame's parent owns cutouts; keep internal slots symmetric.
    if (this.effectiveFloating() || this.variant === 'download') return 9;
    if (this.readerWindowMetricsRevision < 0) {
      return 20;
    }
    const metrics = readerWindowMetrics();
    const safeLeft = this.paneOriginX >= 0 ?
      readerPageSafeLeft(metrics, this.paneOriginX, true) : readerInteractiveSafeLeft(metrics);
    return Math.max(20, safeLeft);
  }

  private rightInset(): number {
    if (this.variant === 'mangaDirectory') return visual.headerPadding;
    if (this.effectiveFloating() || this.variant === 'download') return 9;
    if (this.readerWindowMetricsRevision < 0) {
      return 20;
    }
    const metrics = readerWindowMetrics();
    const safeRight = this.paneOriginX >= 0 ?
      readerPageSafeRight(metrics, this.paneOriginX, this.paneWidthVp, true) : readerInteractiveSafeRight(metrics);
    return Math.max(20, safeRight);
  }
}
