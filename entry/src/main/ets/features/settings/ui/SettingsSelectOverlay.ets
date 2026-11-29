import { ReaderInsetsVp, ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport, readerOverlayListHeight, readerOverlayPanel, readerOverlayViewport,
  type ReaderBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { ReaderChoiceRow, readerSettingsTabletOptionHeight } from '../../../ui/controls/ReaderChoiceRow';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import {
  TYPE_SETTINGS_SELECT_PHONE_CANCEL,
  TYPE_SETTINGS_SELECT_TITLE,
} from '../../../ui/foundation/ReaderTypography';
import { PopupSurfaceSpec, READER_GLASS_BLUR_VP, readerFrostedInnerSurfaceColor, readerFrostedPanelMaterial, readerSurfaceElevation, resolvePopupSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, READER_NO_SHADOW, ReaderImmersiveMaterialModifier, ReaderModalScrimModifier, readerNativeSurfaceOutline,
  readerSurfaceMaterialDecision } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision } from '../../../app/HarmonyCapabilityPolicy';
import { readerReadableFontScale, readerScaledBarHeight, readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerAppScrimmedStatusChrome } from '../../../app/ReaderOverlayChromeHelper';

export type SettingsSelectField = 'language' | 'startup' | 'renderMode' | 'controlAlignment';

let settingsSelectOverlayChromeSeq: number = 0;

const PHONE_HORIZONTAL_INSET = 14;
const PHONE_BOTTOM_INSET = 20;
const PHONE_OPTION_HEIGHT = 52;
const PHONE_CANCEL_GAP = 10;
const PHONE_RADIUS = 12;
const PHONE_SHEET_CORNERS: OutlineRadiuses = { topLeft: 24, topRight: 24 };

/**
 * Settings-only responsive selector.
 *
 * Figma:
 * - Settings/SelectPanel `4106:64687`
 * - Settings/SelectOptionRow `4103:909`
 * - Phone references `4108:4622`, `4108:4956`, `4108:5231`
 * - Tablet references `4108:5502`, `4108:5827`, `4108:6093`
 *
 * Phone is a modal bottom sheet. Tablet is a trigger-right-aligned popover.
 * This deliberately does not reuse ReaderSelectPanel: that component's inline
 * dropdown geometry is a different Figma contract.
 */
@Component
export struct SettingsSelectOverlay {
  @StorageLink('readerAppScheme') @Watch('syncOverlayChrome') private appThemeScheme: string = 'day';
  @StorageLink('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageLink('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageLink('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;

  @Prop @Watch('syncOverlayChrome') visible: boolean = true;
  @Prop @Watch('syncOverlayChrome') expandedLayout: boolean = false;
  @Prop @Watch('onFieldChanged') field: SettingsSelectField = 'language';
  @Prop @Watch('onFieldChanged') selectionId: string = '';
  @Prop value: string = '';
  @Prop options: string[] = [];
  @Prop hostGeometry: ReaderRectVp = new ReaderRectVp();
  @Prop anchorGeometry: ReaderRectVp = new ReaderRectVp();
  onSelect: (option: string, identity?: string) => void = (_option: string, _identity?: string): void => {};
  onDismiss: (identity?: string) => void = (_identity?: string): void => {};
  onClosed: (identity: string) => void = (_identity: string): void => {};

  private mounted: boolean = false;
  private closed: boolean = false;
  private readonly chromeClaimToken: string = `settings-select-overlay:${++settingsSelectOverlayChromeSeq}`;
  private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;

  aboutToAppear(): void {
    this.mounted = true;
    this.closed = false;
    registerReaderFonts(this.getUIContext().getFont());
    this.syncOverlayChrome();
    if (!this.visible) this.onClosed(this.selectionId);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.closed = true;
    this.releaseOverlayLease();
  }

  private releaseOverlayLease(): void {
    const lease = this.chromeClaimLease;
    this.chromeClaimLease = undefined;
    lease?.release();
  }

  private syncOverlayChrome(): void {
    if (this.mounted && this.visible && !this.expandedLayout) {
      const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(this.chromeClaimToken,
        readerAppScrimmedStatusChrome(this.appThemeScheme, readerAppColor('app.scrim.select', this.appThemeScheme)), {
          owner: 'settings-select-overlay',
          mountId: this.chromeClaimToken,
          accepts: (): boolean => this.mounted && this.visible && !this.expandedLayout,
        });
      const previousLease = this.chromeClaimLease;
      this.chromeClaimLease = nextLease;
      previousLease?.release();
    } else {
      this.releaseOverlayLease();
    }
  }

  private onFieldChanged(): void { this.closed = false; }
  private ownsOpening(identity: string): boolean {
    return this.mounted && this.visible && !this.closed && identity.length > 0 && identity === this.selectionId;
  }
  private dismiss(identity: string): void {
    if (!this.ownsOpening(identity)) return;
    this.closed = true;
    this.onDismiss(identity);
  }
  private choose(option: string, identity: string): void {
    if (!this.ownsOpening(identity) || this.options.indexOf(option) < 0) return;
    this.closed = true;
    this.onSelect(option, identity);
  }

  private panelTransition(bottomSheet: boolean): TransitionEffect {
    if (this.reduceMotion) return TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam());
    return TransitionEffect.asymmetric(
      (bottomSheet ? TransitionEffect.move(TransitionEdge.BOTTOM) : TransitionEffect.OPACITY)
        .animation(readerMotionAnimateParam('app.sheet.open', false)),
      (bottomSheet ? TransitionEffect.move(TransitionEdge.BOTTOM) : TransitionEffect.OPACITY)
        .animation(readerMotionAnimateParam('app.sheet.close', false)));
  }

  private finishMotion(entering: boolean, identity: string): void {
    if (!entering && this.mounted && !this.visible && identity === this.selectionId) this.onClosed(identity);
  }

  private panelMaterial(role: 'modalSheet' | 'popoverMenu'): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision(role, this.appearancePreferences, this.appThemeScheme, this.systemScheme);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ForEach([this.selectionId], (identity: string) => {
        if (this.visible) {
          Stack().width('100%').height('100%')
            .attributeModifier(new ReaderModalScrimModifier(this.appearancePreferences, this.appThemeScheme,
              this.expandedLayout ? Color.Transparent : readerAppColor('app.scrim.select', this.appThemeScheme),
              this.panelMaterial('modalSheet').native, !this.expandedLayout))
            .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
              [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
            .hitTestBehavior(HitTestMode.Default)
            .accessibilityLevel('no')
            .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.sheet.scrim', this.reduceMotion)))
            .onClick((): void => this.dismiss(identity));

        }
        if (this.expandedLayout) {
          if (this.visible) this.tabletPanel(identity);
        } else {
          this.phonePanel(identity);
        }
      }, (identity: string): string => identity);
    }
    .width('100%')
    .height('100%')
    .hitTestBehavior(HitTestMode.Transparent)
    .zIndex(30);
  }

  @Builder
  private phonePanel(identity: string) {
    Stack({ alignContent: Alignment.Bottom }) {
      if (this.visible) {
        Column() {
          Column() {
            if (this.phoneChoicesCapacity() > 0) {
              this.phoneSheet(true);
            } else {
              Scroll() { this.phoneSheet(false); }
                .width('100%').constraintSize({ maxHeight: this.phoneSheetBox().viewport.height }).scrollBar(BarState.Auto);
            }
          }.width('100%')
            .backgroundColor(this.panelMaterial('modalSheet').native ? Color.Transparent :
              this.panelMaterial('modalSheet').frosted ?
                (this.appThemeScheme === 'night' ? '#FF222824' : '#FFF7F4EE') :
                readerAppColor('app.bookshelf.sheetSurface', this.appThemeScheme))
            .backgroundEffect(undefined)
            .border(this.panelMaterial('modalSheet').native ? { width: 0, color: Color.Transparent } :
              this.panelMaterial('modalSheet').frosted ?
                { width: { top: 1 }, color: this.appThemeScheme === 'night' ? '#24FFFFFF' : '#1A1E2421' } :
                { width: { top: 1 }, color: readerAppColor('app.border.modalHighlight', this.appThemeScheme) })
            .borderRadius(PHONE_SHEET_CORNERS)
            .clip(true)
            .attributeModifier(new ReaderImmersiveMaterialModifier(this.panelMaterial('modalSheet'),
              readerNativeSurfaceOutline(this.appThemeScheme, PHONE_SHEET_CORNERS, 'top')));
        }.width('100%')
          .id(typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? `reader-settings-select-phone:${this.field}` : '')
          .borderRadius(PHONE_SHEET_CORNERS)
          .shadow(this.panelMaterial('modalSheet').native || this.panelMaterial('modalSheet').frosted ?
            READER_NO_SHADOW : readerSurfaceElevation('sheet', this.appThemeScheme))
          .clip(false)
          .transition(this.panelTransition(true), (entering: boolean): void => this.finishMotion(entering, identity));
      }
    }
    .position({
      x: this.phoneSheetBox().viewport.left - this.hostGeometry.left,
      y: this.phoneSheetBox().viewport.top - this.hostGeometry.top,
    })
    .width(this.phoneSheetBox().viewport.width)
    .height(this.phoneSheetBox().viewport.height)
    .hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private phoneSheet(scrollChoices: boolean) {
    Column() {
      Row() {
        Blank()
          .width(36)
          .height(4)
          .borderRadius(2)
          .backgroundColor(readerAppColor('app.select.sheetHandle', this.appThemeScheme));
      }
      .width('100%')
      .height(24)
      .justifyContent(FlexAlign.Center)
      .alignItems(VerticalAlign.Center);

      Row() {
        Text(this.title())
          .fontFamily(TYPE_SETTINGS_SELECT_TITLE.fontFamily)
          .fontWeight(TYPE_SETTINGS_SELECT_TITLE.fontWeight)
          .fontSize(TYPE_SETTINGS_SELECT_TITLE.fontSizeFp)
          .lineHeight(TYPE_SETTINGS_SELECT_TITLE.lineHeightFp as number)
          .letterSpacing(TYPE_SETTINGS_SELECT_TITLE.letterSpacingFp as number)
          .fontColor(readerAppColor('app.text.heading', this.appThemeScheme));
      }
      .width('100%')
      .height(this.phoneTitleHeight())
      .padding({ left: 6, bottom: 12 })
      .alignItems(VerticalAlign.Top);

      if (scrollChoices) {
        Scroll() { this.phoneChoices(); }
          .width('100%').constraintSize({ maxHeight: this.phoneChoicesCapacity() }).scrollBar(BarState.Auto);
      } else {
        this.phoneChoices();
      }

      Blank().width('100%').height(PHONE_CANCEL_GAP);

      ForEach([this.selectionId], (identity: string) => {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Text('取消')
            .fontFamily(TYPE_SETTINGS_SELECT_PHONE_CANCEL.fontFamily)
            .fontWeight(TYPE_SETTINGS_SELECT_PHONE_CANCEL.fontWeight)
            .fontSize(TYPE_SETTINGS_SELECT_PHONE_CANCEL.fontSizeFp)
            .lineHeight(TYPE_SETTINGS_SELECT_PHONE_CANCEL.lineHeightFp as number)
            .fontColor(readerAppColor('TOK_CONTROL_INK', this.appThemeScheme)).accessibilityLevel('no');
        }
        .width('100%')
        .id(typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? 'reader-settings-select-cancel' : '')
        .height(this.phoneCancelHeight())
        .padding(0)
        .border({ width: 1, color: readerAppColor('app.border.control', this.appThemeScheme) })
        .attributeModifier(new ReaderPressFeedback(this.panelMaterial('modalSheet').frosted ?
          readerFrostedInnerSurfaceColor('sheetGroup', this.appThemeScheme) :
          readerAppColor('app.surface.menuSolid', this.appThemeScheme),
          this.appThemeScheme, PHONE_RADIUS, PHONE_RADIUS, this.ownsOpening(identity)))
        .accessibilityRole(AccessibilityRoleType.BUTTON).accessibilityText('取消')
        .onClick((): void => this.dismiss(identity));
      }, (identity: string): string => identity);
    }
    .width('100%')
    .padding({
      left: PHONE_HORIZONTAL_INSET,
      right: PHONE_HORIZONTAL_INSET,
      bottom: this.phoneBottomInset(),
    })
    .borderRadius(PHONE_SHEET_CORNERS);
  }

  @Builder
  private phoneChoices() {
    Column({ space: 0 }) {
      ForEach(this.options, (option: string, index: number) => {
        this.phoneOption(option, index);
      }, (option: string): string => `settings-phone-option-${this.field}-${option}`);
    }.width('100%')
      .id(typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? 'reader-settings-select-options' : '')
      .backgroundColor(this.panelMaterial('modalSheet').frosted ?
        readerFrostedInnerSurfaceColor('sheetGroup', this.appThemeScheme) :
        readerAppColor('app.surface.menuSolid', this.appThemeScheme))
      .border({ width: 1, color: readerAppColor('app.border.control', this.appThemeScheme) })
      .borderRadius(PHONE_RADIUS).clip(true);
  }

  @Builder
  private phoneOption(option: string, index: number) {
    ForEach([this.selectionId], (identity: string) => {
      ReaderChoiceRow({
        specId: 'settings-phone', wrapLabel: true, label: option, selected: this.isSelected(option),
        showDivider: index < this.options.length - 1, scheme: this.appThemeScheme,
        onChoose: (value: string): void => this.choose(value, identity),
      });
    }, (identity: string): string => identity);
  }

  @Builder
  private tabletPanel(identity: string) {
    Column() {
      Scroll() {
      Column() {
        ForEach(this.options, (option: string, index: number) => {
          this.tabletOption(option, index);
        }, (option: string): string => `settings-tablet-option-${this.field}-${option}`);
      }
      .width('100%')
        .id(typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? 'reader-settings-select-options' : '');
      }
      .width('100%').height('100%').scrollBar(BarState.Auto)
      .backgroundColor(this.panelMaterial('popoverMenu').native || this.panelMaterial('popoverMenu').frosted ? Color.Transparent :
        readerAppColor(this.tabletSpec().surfaceBackgroundRole, this.appThemeScheme))
      .backgroundEffect(this.panelMaterial('popoverMenu').frosted ?
        readerFrostedPanelMaterial(this.appThemeScheme, READER_GLASS_BLUR_VP) : undefined)
      .border(this.panelMaterial('popoverMenu').native ? { width: 0, color: Color.Transparent } :
        { width: this.tabletSpec().borderWidth, color: readerAppColor(this.tabletSpec().surfaceBorderRole, this.appThemeScheme) })
      .borderRadius(this.tabletSpec().borderRadius)
      .clip(true)
      .attributeModifier(new ReaderImmersiveMaterialModifier(this.panelMaterial('popoverMenu'),
        readerNativeSurfaceOutline(this.appThemeScheme, this.tabletSpec().borderRadius)));
    }
    .width(this.tabletFrame().width).height(this.tabletFrame().height)
    .id(typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? `reader-settings-select-tablet:${this.field}` : '')
    .borderRadius(this.tabletSpec().borderRadius)
    .shadow(this.panelMaterial('popoverMenu').native || this.panelMaterial('popoverMenu').frosted ?
      READER_NO_SHADOW : readerSurfaceElevation('popover', this.appThemeScheme))
    .clip(false)
    .position({
      x: this.tabletFrame().left - this.hostGeometry.left,
      y: this.tabletFrame().top - this.hostGeometry.top,
    }).transition(this.panelTransition(false), (entering: boolean): void => this.finishMotion(entering, identity));
  }

  @Builder
  private tabletOption(option: string, index: number) {
    ForEach([this.selectionId], (identity: string) => {
      ReaderChoiceRow({
        specId: 'settings-tablet', wrapLabel: true, minimumRowHeight: readerSettingsTabletOptionHeight(this.fontScale()),
        label: option, selected: this.isSelected(option),
        showDivider: index < this.options.length - 1, scheme: this.appThemeScheme,
        onChoose: (value: string): void => this.choose(value, identity),
      });
    }, (identity: string): string => identity);
  }

  private phoneSheetBox(): ReaderBottomSheetViewport {
    this.readerWindowMetricsRevision;
    const host = this.hostGeometry.width > 0 && this.hostGeometry.height > 0 ? this.hostGeometry : undefined;
    return readerBottomSheetViewport(ReaderWindowCoordinator.metrics(), host);
  }

  private phoneBottomInset(): number {
    return readerBottomSheetBottomPadding(this.phoneSheetBox().bottomSafeInset, PHONE_BOTTOM_INSET);
  }

  private viewport(): ReaderRectVp {
    this.readerWindowMetricsRevision;
    const host = this.hostGeometry.width > 0 && this.hostGeometry.height > 0 ? this.hostGeometry : undefined;
    return readerOverlayViewport(ReaderWindowCoordinator.metrics(), host,
      this.expandedLayout ? new ReaderInsetsVp(8, 4, 8, 4) : undefined);
  }
  private phoneTitleHeight(): number {
    return readerScaledBarHeight(26, TYPE_SETTINGS_SELECT_TITLE.lineHeightFp as number, this.fontScale(), 0) + 12;
  }
  private phoneCancelHeight(): number {
    return readerScaledControlHeight(PHONE_OPTION_HEIGHT, TYPE_SETTINGS_SELECT_PHONE_CANCEL.lineHeightFp as number, this.fontScale());
  }
  private phoneChoicesCapacity(): number {
    return Math.max(0, this.phoneSheetBox().viewport.height - 24 - this.phoneTitleHeight() - PHONE_CANCEL_GAP -
      this.phoneBottomInset() - this.phoneCancelHeight());
  }
  private tabletFrame(): ReaderRectVp {
    const spec = this.tabletSpec();
    const natural = readerOverlayListHeight(0, readerSettingsTabletOptionHeight(this.fontScale()), this.options.length,
      spec.dividerHeight, 0, 0, this.panelMaterial('popoverMenu').native ? 0 : spec.borderWidth, 0);
    return readerOverlayPanel(this.viewport(), spec.width, natural, 'anchor-end', this.anchorGeometry, spec.anchorOverlap);
  }

  private tabletSpec(): PopupSurfaceSpec {
    return resolvePopupSpec('settings-select-tablet');
  }

  private fontScale(): number {
    if (this.readerWindowMetricsRevision < 0) return 1;
    return readerReadableFontScale(ReaderWindowCoordinator.metrics().systemFontScale);
  }

  private isSelected(option: string): boolean {
    return option === this.value;
  }

  private title(): string {
    if (this.field === 'language') return '选择语言';
    if (this.field === 'renderMode') return '选择渲染模式';
    if (this.field === 'controlAlignment') return '选择宽屏控制栏位置';
    return '选择启动页';
  }
}
