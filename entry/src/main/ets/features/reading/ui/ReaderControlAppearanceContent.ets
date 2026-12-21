import { LengthMetrics } from '@kit.ArkUI';
import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderSymbolStepButton } from '../../../ui/controls/ReaderSymbolStepButton';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress }
  from '../../../ui/foundation/ReaderPressMotion';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { prepareReaderFontFamily, registerReaderFonts, readerFontFamilyLoaded, readerFontFamilyReady,
  readerFontFamilyStatus } from '../../../ui/foundation/ReaderFonts';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  findReaderTheme,
  READER_THEME_DEFINITIONS,
  type ReaderThemeDefinition,
} from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import { isReaderPageTurnStyleAvailable, type ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import {
  createDefaultReaderAppearanceSnapshot, formatReaderAppearanceMetricValue, moveReaderAppearanceFontSlot,
  quickReaderAppearanceFontSlots, readerAppearanceCanStep, type ReaderAppearanceAlignment,
  type ReaderAppearanceFont, type ReaderAppearanceFontSlot, type ReaderAppearanceIndent,
  type ReaderAppearanceMetric, type ReaderAppearanceSnapshot, type ReaderAppearanceStepDirection,
  type ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontFallbackNotice, readerAppearanceFontSlotDisplayStatus,
  readerAppearanceFontSlotFamily, readerAppearanceFontSlotLabel,
  readerAppearanceRenderFontFamily, type ReaderFontAvailability } from './ReaderAppearanceRenderStyle';
import {
  READER_APPEARANCE_FONT_GRID_GAP,
  resolveReaderAppearanceFontGridLayout,
  resolveReaderAppearancePaperColumns,
  resolveReaderFontDragTarget,
  resolveReaderPanelControlMetrics,
  type ReaderAppearanceFontGridLayout,
} from './ReaderControlLayout';
import type { ReaderControlFontOrderPresentation } from '../presentation/ReaderControlState';

export function readerControlPageTurnOptionLabel(style: ReaderPageTurnStyle): string {
  if (style === 'slide') return '平移';
  if (style === 'simulation') return '仿真';
  if (style === 'scroll') return '滚动';
  if (style === 'none') return '无动画';
  return '覆盖';
}

function metricLabel(metric: ReaderAppearanceMetric): string {
  if (metric === 'fontSize') return '字号';
  if (metric === 'lineHeightMultiplier') return '行距';
  if (metric === 'paragraphSpacing') return '段距';
  if (metric === 'letterSpacing') return '字距';
  return '页边距';
}

function metricValueText(snapshot: ReaderAppearanceSnapshot, metric: ReaderAppearanceMetric): string {
  return formatReaderAppearanceMetricValue(snapshot, metric);
}

function themeSummaryText(snapshot: ReaderAppearanceSnapshot): string {
  const day = READER_THEME_DEFINITIONS.find((item: ReaderThemeDefinition): boolean => item.id === snapshot.dayTheme)?.displayName ?? snapshot.dayTheme;
  const night = READER_THEME_DEFINITIONS.find((item: ReaderThemeDefinition): boolean => item.id === snapshot.nightTheme)?.displayName ?? snapshot.nightTheme;
  return `日间 ${day} · 夜间 ${night}`;
}

const METRICS: ReaderAppearanceMetric[] = ['fontSize', 'lineHeightMultiplier', 'paragraphSpacing', 'letterSpacing', 'pageMarginOffset'];
const INDENTS: ReaderAppearanceIndent[] = ['none', 'single', 'firstLine'];
const CONVERSIONS: ReaderChineseConversionMode[] = ['none', 't2s', 's2t'];
const TRANSITIONS: ReaderPageTurnStyle[] = ['cover', 'slide', 'simulation', 'scroll', 'none'];

@Component
export struct ReaderPanelChoiceButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop icon: Resource | undefined = undefined;
  @Prop selected: boolean = false;
  @Prop available: boolean = true;
  @Prop actionEnabled: boolean = true;
  @Prop buttonId: string = '';
  @Prop equalWidth: boolean = false;
  @Prop disabledReason: string = '当前不可用';
  inputCurrent: () => boolean = (): boolean => false;
  onChoose: () => void = (): void => {};

  aboutToDisappear(): void { this.rowPress.cancel(); }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row() {
        if (this.icon !== undefined) {
          ReaderSymbolIcon({
            symbol: this.icon,
            iconSize: 16,
            iconColor: readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme),
          });
        } else {
          Text(this.label).fontSize(12.5).lineHeight('17fp')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontWeight(this.selected ? FontWeight.Bold : FontWeight.Medium)
            .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
            .textAlign(TextAlign.Center)
            .maxLines(this.systemFontScale >= 1.3 ? 2 : 1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }.width(this.equalWidth ? '100%' : undefined)
        .justifyContent(FlexAlign.Center).hitTestBehavior(HitTestMode.None)
        .padding({ left: this.equalWidth ? 6 : 10, right: this.equalWidth ? 6 : 10, top: 5, bottom: 5 })
        .constraintSize({
          minWidth: 44,
          minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).choiceVisualMinHeight,
        })
        .border({ width: TOK_BORDER_W, color: readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.scheme) })
        .borderRadius(10)
        .attributeModifier(new ReaderPressFeedback(readerAppColor(this.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_ELEVATED', this.scheme),
          this.scheme, 10, 10, this.actionEnabled && this.available, this.pressedKey === 'choice', false))
        .scale(readerPressScale(this.pressedKey === 'choice', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'choice', this.reduceMotion, this.available ? 1 : 0.45))
    }
      .layoutWeight(this.equalWidth ? 1 : undefined)
      .id(this.buttonId)
      .accessibilityText(this.label)
      .accessibilityDescription(this.available ? '' : this.disabledReason)
      .constraintSize({ minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).choiceTouchMinHeight })
      .padding(0).backgroundColor(Color.Transparent)
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'choice', this.actionEnabled && this.available && this.inputCurrent()); })
      .focusable(true).accessibilitySelected(this.selected).enabled(this.actionEnabled && this.available)
      .onClick((): void => { if (this.actionEnabled && this.available && this.inputCurrent()) this.onChoose(); })
  }
}

@Component
export struct ReaderPanelMoreButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigation: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  @Prop buttonId: string = '';
  @Prop text: string = '更多设置';
  @Prop label: string = '';
  @Prop actionEnabled: boolean = true;
  onOpen: () => void = (): void => {};

  aboutToDisappear(): void { this.rowPress.cancel(); }

  private pillHeight(): number {
    return Math.max(32, resolveReaderPanelControlMetrics(this.systemFontScale).morePillMinHeight);
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 2 }) {
        Text(this.text)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
          .fontSize(11.5).lineHeight('16fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .maxLines(this.systemFontScale >= 1.3 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Center)
          .flexShrink(1);
        ReaderSymbolIcon({
          symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.navigation)), iconSize: 12,
          iconColor: readerAppColor('TOK_READ_PRIMARY', this.appScheme),
          presentation: readerMorePresentation(isReaderNativeChromeStyle(this.navigation)),
        });
      }.alignItems(VerticalAlign.Center).hitTestBehavior(HitTestMode.None)
        .constraintSize({ minHeight: this.pillHeight() })
        .padding({ left: 12, right: 10, top: 4, bottom: 4 })
        .borderRadius(this.pillHeight() / 2)
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_CIRCLE', this.appScheme),
          this.appScheme, this.pillHeight() / 2, this.pillHeight() / 2, this.actionEnabled, this.pressedKey === 'more', false))
        .scale(readerPressScale(this.pressedKey === 'more', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'more', this.reduceMotion))
    }
      .id(this.buttonId.length > 0 ? this.buttonId : undefined)
      .height(this.pillHeight())
      .responseRegion(readerActionTouchRegion('100%', this.pillHeight()))
      .padding(0).backgroundColor(Color.Transparent)
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'more', this.actionEnabled); })
      .enabled(this.actionEnabled)
      .accessibilityText(this.label)
      .onClick((): void => { if (this.actionEnabled) this.onOpen(); });
  }
}

@Component
export struct ReaderControlAppearanceContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop moreSheetMode: boolean = false;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop expandedLayout: boolean = false;
  @Prop @Watch('onInteractionEnabledChanged') interactionEnabled: boolean = true;
  @Prop @Watch('onSnapshotChanged') snapshot: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop chineseConversionMode: ReaderChineseConversionMode = 'none';
  @Prop chineseConversionIdentity: string = '';
  @Prop pageTurnStyle: ReaderPageTurnStyle = 'slide';
  @Prop pageTurnSimulationAvailable: boolean = true;
  inputCurrent?: () => boolean;
  onOpenMore: () => void = (): void => {};
  onThemeChange: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onSetDayTheme: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onSetNightTheme: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onFontChange: (font: ReaderAppearanceFont) => void = (_font: ReaderAppearanceFont): void => {};
  onFontOrderChange?: (order: ReaderAppearanceFontSlot[]) => ReaderControlFontOrderPresentation;
  onCustomFontImport: () => void = (): void => {};
  onIndentRequest: (indent: ReaderAppearanceIndent) => void = (_indent: ReaderAppearanceIndent): void => {};
  onAlignmentRequest: (current: ReaderAppearanceAlignment) => void = (_current: ReaderAppearanceAlignment): void => {};
  onMetricStep: (metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection) => void =
    (_metric: ReaderAppearanceMetric, _direction: ReaderAppearanceStepDirection): void => {};
  onChineseConversionChange: (mode: ReaderChineseConversionMode, identity?: string) => void = (_mode: ReaderChineseConversionMode): void => {};
  onPageTurnStyleChange: (style: ReaderPageTurnStyle) => void = (_style: ReaderPageTurnStyle): void => {};
  onFontReorderActivityChange: (active: boolean) => void = (_active: boolean): void => {};
  @State private reorderPending: boolean = false;
  @State private draggingFont: ReaderAppearanceFontSlot | undefined = undefined;
  @State private dragTargetFont: ReaderAppearanceFontSlot | undefined = undefined;
  @State private dragOutOfBounds: boolean = false;
  @State private dragOffsetX: number = 0;
  @State private dragOffsetY: number = 0;
  @State private measuredFontGridWidth: number = 0;
  @State private measuredForAvailableWidth: number = -1;
  private mounted: boolean = false;
  private fontRequest: ReaderControlFontOrderPresentation | undefined = undefined;
  private suppressedFont: ReaderAppearanceFontSlot | undefined = undefined;
  private suppressUntil: number = 0;
  @State private fontRevision: number = 0;
  private readonly previewRequested: Set<string> = new Set<string>();

  aboutToAppear(): void {
    registerReaderFonts(this.getUIContext().getFont());
    this.mounted = true;
    this.prepareFont(this.snapshot.font);
  }

  aboutToDisappear(): void {
    this.rowPress.cancel();
    this.mounted = false;
    this.fontRequest?.retire();
    this.fontRequest = undefined;
    const wasDragging = this.draggingFont !== undefined;
    this.resetFontDragVisuals();
    if (this.reorderPending || wasDragging) this.onFontReorderActivityChange(false);
  }

  private actionable(): boolean { return this.interactionEnabled && (this.inputCurrent?.() ?? true); }

  private onInteractionEnabledChanged(): void {
    if (this.actionable()) return;
    this.rowPress.cancel();
    this.pressedKey = '';
    if (this.draggingFont !== undefined) {
      this.cancelFontDrag(this.draggingFont);
    }
  }

  private scopedId(baseId: string): string {
    return this.moreSheetMode ? `${baseId}-more` : baseId;
  }

  private resetFontDragVisuals(): void {
    this.draggingFont = undefined;
    this.dragTargetFont = undefined;
    this.dragOutOfBounds = false;
    this.dragOffsetX = 0;
    this.dragOffsetY = 0;
  }

  private isDropTargetFont(font: ReaderAppearanceFontSlot): boolean {
    return this.draggingFont !== undefined && this.dragTargetFont === font;
  }

  private moveFont(index: number, target: number): void {
    if (!this.actionable() || this.reorderPending || this.onFontOrderChange === undefined) return;
    const fontOrder = this.snapshot.fontOrder;
    if (target === index || target < 0 || target >= fontOrder.length) return;
    const request = this.onFontOrderChange(moveReaderAppearanceFontSlot(fontOrder, index, target));
    if (request === undefined) return;
    this.fontRequest = request;
    this.reorderPending = true;
    this.onFontReorderActivityChange(true);
    request.displayed.finally((): void => {
      if (!this.mounted || request !== this.fontRequest) return;
      this.fontRequest = undefined;
      this.reorderPending = false;
      this.onFontReorderActivityChange(false);
    });
  }

  private metricValue(metric: ReaderAppearanceMetric): string {
    return metricValueText(this.snapshot, metric);
  }

  private onSnapshotChanged(): void {
    if (this.mounted) this.prepareFont(this.snapshot.font);
  }

  private fontStatus(font: ReaderAppearanceFontSlot, _revision: number): ReaderFontAvailability | 'action' {
    const family = readerAppearanceFontSlotFamily(this.snapshot, font);
    return readerAppearanceFontSlotDisplayStatus(font, readerFontFamilyStatus(family));
  }

  private selectedFontStatus(revision: number): ReaderFontAvailability {
    const status = this.fontStatus(this.snapshot.font, revision);
    return status === 'action' ? 'loaded' : status;
  }

  private missingVisibleFontCount(revision: number): number {
    let count = 0;
    for (const slot of this.visibleFontSlots()) {
      if (this.fontStatus(slot, revision) === 'fallback') count += 1;
    }
    return count;
  }

  private fontFallbackNotice(revision: number): string {
    return readerAppearanceFontFallbackNotice(
      this.snapshot,
      this.selectedFontStatus(revision),
      this.missingVisibleFontCount(revision),
    );
  }

  private fontFamily(font: ReaderAppearanceFontSlot, _revision: number): string {
    const family = readerAppearanceFontSlotFamily(this.snapshot, font);
    return readerAppearanceRenderFontFamily(family, readerFontFamilyLoaded(family));
  }

  private prepareFont(font: ReaderAppearanceFontSlot): void {
    if (font === 'import') return;
    const family = readerAppearanceFontSlotFamily(this.snapshot, font);
    if (this.previewRequested.has(family) || readerFontFamilyReady(family)) return;
    this.previewRequested.add(family);
    void prepareReaderFontFamily(family).then((): void => {
      if (!readerFontFamilyReady(family)) this.previewRequested.delete(family);
      if (this.mounted) this.fontRevision++;
    }).catch((): void => { this.previewRequested.delete(family); });
  }

  private visibleFontSlots(): ReaderAppearanceFontSlot[] {
    return this.moreSheetMode ? this.snapshot.fontOrder : quickReaderAppearanceFontSlots(this.snapshot.fontOrder);
  }

  private fontGridHorizontalInset(): number {
    // Card border (2vp) plus the card's own 12vp side padding on each edge.
    return 26;
  }

  private fontItemHeight(): number {
    return readerScaledBarHeight(34, 18, this.systemFontScale, 6);
  }

  private fontGridLayout(): ReaderAppearanceFontGridLayout {
    const layout = resolveReaderAppearanceFontGridLayout(
      this.availableWidth,
      this.measuredFontGridWidth,
      this.measuredForAvailableWidth,
      this.fontGridHorizontalInset(),
      this.systemFontScale,
    );
    return {
      gridWidth: layout.gridWidth,
      columns: layout.columns,
      itemWidth: layout.itemWidth,
      itemHeight: this.fontItemHeight(),
      gap: layout.gap,
    };
  }

  private updateFontGridWidth(width: number): void {
    if (!Number.isFinite(width) || width <= 0) return;
    if (Math.abs(width - this.measuredFontGridWidth) > 0.5 ||
      Math.abs(this.availableWidth - this.measuredForAvailableWidth) > 0.5) {
      this.measuredFontGridWidth = width;
      this.measuredForAvailableWidth = this.availableWidth;
    }
  }

  private startFontDrag(font: ReaderAppearanceFontSlot): void {
    if (!this.actionable() || this.reorderPending || font === 'import') return;
    this.rowPress.cancel();
    this.draggingFont = font;
    this.dragTargetFont = font;
    this.dragOutOfBounds = false;
    this.dragOffsetX = 0;
    this.dragOffsetY = 0;
    this.onFontReorderActivityChange(true);
  }

  private updateFontDrag(font: ReaderAppearanceFontSlot, event: GestureEvent): void {
    if (this.draggingFont !== font) return;
    if (!this.actionable() || this.reorderPending) {
      this.cancelFontDrag(font);
      return;
    }
    this.dragOffsetX = event.offsetX;
    this.dragOffsetY = event.offsetY;
    const visible = this.visibleFontSlots();
    const target = resolveReaderFontDragTarget(
      visible.indexOf(font),
      visible,
      this.snapshot.fontOrder,
      this.fontGridLayout(),
      event.offsetX,
      event.offsetY,
    );
    this.dragOutOfBounds = !target.inBounds;
    this.dragTargetFont = target.inBounds && target.visibleTargetIndex >= 0 && target.visibleTargetIndex < visible.length
      ? visible[target.visibleTargetIndex]
      : undefined;
  }

  private cancelFontDrag(font: ReaderAppearanceFontSlot): void {
    if (this.draggingFont !== font) return;
    this.resetFontDragVisuals();
    this.suppressedFont = font;
    this.suppressUntil = Date.now() + 220;
    if (!this.reorderPending) this.onFontReorderActivityChange(false);
  }

  private finishFontDrag(font: ReaderAppearanceFontSlot, event?: GestureEvent): void {
    if (this.draggingFont !== font) return;
    this.resetFontDragVisuals();
    this.suppressedFont = font;
    this.suppressUntil = Date.now() + 220;
    if (event !== undefined) {
      const visible = this.visibleFontSlots();
      const sourceOrderIndex = this.snapshot.fontOrder.indexOf(font);
      const target = resolveReaderFontDragTarget(
        visible.indexOf(font),
        visible,
        this.snapshot.fontOrder,
        this.fontGridLayout(),
        event.offsetX,
        event.offsetY,
      );
      if (target.inBounds && sourceOrderIndex >= 0 && target.targetSlotIndex !== sourceOrderIndex) {
        this.moveFont(sourceOrderIndex, target.targetSlotIndex);
      }
    }
    if (!this.reorderPending) this.onFontReorderActivityChange(false);
  }

  @Builder
  private Label(title: string) {
    Text(title)
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
      .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
      .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).width('100%')
  }

  private paperTileHeight(): number {
    const metrics = resolveReaderPanelControlMetrics(this.systemFontScale);
    return this.systemFontScale >= 1.3
      ? Math.max(metrics.paperTileMinHeight, readerScaledBarHeight(44, 32, this.systemFontScale, 4))
      : 38;
  }

  @Builder
  private Paper(theme: ReaderThemeDefinition) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: 3 }) {
        Stack()
          .width('100%')
          .height(24)
          .backgroundColor(theme.swatch || theme.paperStart)
          .border({
            width: this.snapshot.activeTheme === theme.id ? 2 : TOK_BORDER_W,
            color: readerAppColor(this.snapshot.activeTheme === theme.id ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.appScheme),
          })
          .borderRadius(8)
          .shadow(this.snapshot.activeTheme === theme.id
            ? { radius: 8, color: readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme), offsetX: 0, offsetY: 2 }
            : { radius: 0, color: Color.Transparent, offsetX: 0, offsetY: 0 })
        Text(theme.displayName)
          .fontColor(readerAppColor(this.snapshot.activeTheme === theme.id ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appScheme))
          .fontSize(11).lineHeight('14fp')
          .fontWeight(this.snapshot.activeTheme === theme.id ? FontWeight.Bold : FontWeight.Medium)
          .maxLines(this.systemFontScale >= 1.3 ? 2 : 1).textAlign(TextAlign.Center)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }.width('100%').alignItems(HorizontalAlign.Center).hitTestBehavior(HitTestMode.None)
    }.id(this.scopedId('reader-control-theme-' + theme.id))
      .width(resolveReaderAppearancePaperColumns(this.availableWidth, this.systemFontScale) === 2 ? '46%' : '22%')
      .constraintSize({
        minWidth: 44,
        minHeight: this.paperTileHeight(),
      })
      .flexGrow(1)
      .padding({ left: 2, right: 2, top: 2, bottom: 2 })
      .responseRegion(readerActionTouchRegion('100%', this.paperTileHeight()))
      .backgroundColor(Color.Transparent)
      .borderRadius(10)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appScheme, 10, 10,
        this.actionable(), this.pressedKey === 'paper:' + theme.id, false))
      .scale(readerPressScale(this.pressedKey === 'paper:' + theme.id, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressedKey === 'paper:' + theme.id, this.reduceMotion))
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'paper:' + theme.id, this.actionable()); })
      .focusable(true).accessibilityText(theme.displayName).accessibilitySelected(this.snapshot.activeTheme === theme.id)
      .enabled(this.actionable()).onClick((): void => { if (this.actionable()) this.onThemeChange(theme.id); })
  }

  private fontAccessibilityDescription(font: ReaderAppearanceFontSlot, revision: number): string {
    if (this.reorderPending) return '正在更新字体排序';
    const status = this.fontStatus(font, revision);
    if (status === 'fallback') return '缺少外置字体文件，当前由系统字体替代';
    if (status === 'pending') return '正在检测字体可用性';
    return '';
  }

  @Builder
  private FontAvailabilityNotice(compact: boolean) {
    if (compact ? this.selectedFontStatus(this.fontRevision) === 'fallback' :
      this.fontFallbackNotice(this.fontRevision).length > 0) {
      Row({ space: 8 }) {
        Text(this.fontFallbackNotice(this.fontRevision))
          .fontSize(11.5).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
          .maxLines(compact ? 2 : 3).textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1);
        Button('导入字体', { type: ButtonType.Normal, stateEffect: false })
          .id(this.scopedId('reader-control-font-import-hint'))
          .fontSize(11.5).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .backgroundColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme))
          .borderRadius(8)
          .padding({ left: 10, right: 10, top: 4, bottom: 4 })
          .constraintSize({ minHeight: 32 })
          .responseRegion(readerActionTouchRegion('100%', 32))
          .enabled(this.actionable())
          .accessibilityText('导入本地字体文件')
          .onClick((): void => {
            if (this.actionable()) this.onCustomFontImport();
          });
      }.id(this.scopedId('reader-control-font-fallback-notice')).width('100%')
        .padding({ left: 8, right: 8, top: 4, bottom: 4 })
        .borderRadius(8)
        .backgroundColor(readerAppColor('TOK_READ_ELEVATED', this.appScheme))
        .alignItems(VerticalAlign.Center);
    }
  }

  @Builder
  private Font(font: ReaderAppearanceFontSlot) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 2 }) {
        Text(readerAppearanceFontSlotLabel(this.snapshot, font))
          .fontFamily(this.fontFamily(font, this.fontRevision))
          .fontSize(13)
          .fontColor(readerAppColor(
            this.snapshot.font === font || this.draggingFont === font ? 'TOK_READ_PRIMARY' :
              (this.fontStatus(font, this.fontRevision) === 'fallback' ? 'TOK_READ_MUTED' : 'TOK_READ_INK'),
            this.appScheme,
          ))
          .textAlign(TextAlign.Center)
          .maxLines(1)
          .flexShrink(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.moreSheetMode && this.fontStatus(font, this.fontRevision) === 'fallback' &&
          this.fontGridLayout().itemWidth >= 78) {
          Text('替代')
            .fontSize(9.5).lineHeight('12fp')
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
            .flexShrink(0);
        }
      }.alignItems(VerticalAlign.Center).justifyContent(FlexAlign.Center).width('100%');
    }
      .id(this.scopedId('reader-control-font-' + font))
      .width(this.fontGridLayout().itemWidth)
      .height(this.fontGridLayout().itemHeight)
      .padding({ left: 4, right: 4 })
      .border({
        width: this.draggingFont === font ? 2 :
          (this.isDropTargetFont(font) ? 1.5 :
            (this.snapshot.font === font ? 1.5 : TOK_BORDER_W)),
        color: readerAppColor(
          this.draggingFont === font && this.dragOutOfBounds ? 'TOK_DANGER' :
            this.draggingFont === font || this.isDropTargetFont(font) ||
              this.snapshot.font === font ? 'TOK_READ_PRIMARY' : 'TOK_LINE',
          this.appScheme,
        ),
        style: this.fontStatus(font, this.fontRevision) === 'fallback' ? BorderStyle.Dashed : BorderStyle.Solid,
      })
      .borderRadius(10)
      .responseRegion(readerActionTouchRegion('100%', this.fontGridLayout().itemHeight))
      .attributeModifier(new ReaderPressFeedback(
        readerAppColor(
          this.draggingFont === font ||
            this.isDropTargetFont(font) ||
            this.snapshot.font === font ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_ELEVATED',
          this.appScheme,
        ),
        this.appScheme, 10, 10, this.actionable() && !this.reorderPending, this.pressedKey === 'font:' + font, false,
      ))
      .translate(this.draggingFont === font ? { x: this.dragOffsetX, y: this.dragOffsetY } : { x: 0, y: 0 })
      .scale(this.draggingFont === font ? { x: 1.04, y: 1.04 } :
        (this.isDropTargetFont(font) ? { x: 0.96, y: 0.96 } :
          readerPressScale(this.pressedKey === 'font:' + font, this.reduceMotion)))
      .opacity(this.draggingFont === font ? (this.dragOutOfBounds ? 0.65 : 0.96) :
        readerPressOpacity(this.pressedKey === 'font:' + font, this.reduceMotion, this.reorderPending ? 0.45 : 1))
      .shadow(this.draggingFont === font
        ? readerSurfaceElevation('popover', this.appScheme)
        : undefined)
      .zIndex(this.draggingFont === font ? 10 : 0)
      .onTouch((event: TouchEvent): void => {
        if (this.draggingFont !== undefined) return;
        this.rowPress.observe(event, 'font:' + font, this.actionable() && !this.reorderPending);
      })
      .accessibilityText(readerAppearanceFontSlotLabel(this.snapshot, font))
      .accessibilityDescription(this.fontAccessibilityDescription(font, this.fontRevision))
      .accessibilitySelected(this.snapshot.font === font).enabled(this.actionable() && !this.reorderPending)
      .onVisibleAreaChange([0, .25], (visible: boolean, ratio: number): void => { if (visible && ratio >= .25) this.prepareFont(font); })
      .onClick((): void => {
        if (!this.actionable() || this.draggingFont !== undefined ||
          (this.suppressedFont === font && Date.now() < this.suppressUntil)) return;
        if (font === 'import') this.onCustomFontImport();
        else this.onFontChange(font);
      })
      .gesture(GestureGroup(GestureMode.Sequence,
        LongPressGesture({ fingers: 1, duration: 160 }).onAction((): void => this.startFontDrag(font)),
        PanGesture({ fingers: 1, direction: PanDirection.All, distance: 0 })
          .onActionUpdate((event: GestureEvent): void => this.updateFontDrag(font, event))
          .onActionEnd((event: GestureEvent): void => this.finishFontDrag(font, event))
          .onActionCancel((): void => this.cancelFontDrag(font))
      ).onCancel((): void => this.cancelFontDrag(font)))
  }

  @Builder
  private FontGrid() {
    Flex({
      wrap: FlexWrap.Wrap,
      space: { main: LengthMetrics.vp(READER_APPEARANCE_FONT_GRID_GAP), cross: LengthMetrics.vp(READER_APPEARANCE_FONT_GRID_GAP) },
    }) {
      ForEach(this.visibleFontSlots(), (font: ReaderAppearanceFontSlot): void => {
        this.Font(font);
      }, (font: ReaderAppearanceFontSlot): string => font)
    }.id(this.scopedId('reader-control-font-grid')).width('100%').clip(false)
      .onAreaChange((_old: Area, area: Area): void => { this.updateFontGridWidth(Number(area.width)); })
  }

  @Builder
  private metricStepRow(metric: ReaderAppearanceMetric) {
    Flex({
      wrap: FlexWrap.Wrap,
      justifyContent: FlexAlign.SpaceBetween,
      alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) },
    }) {
      Text(metricLabel(metric)).fontSize(13.5).lineHeight('18fp')
        .maxLines(this.systemFontScale >= 1.3 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).flexShrink(1)
      Row({ space: 6 }) {
        ReaderSymbolStepButton({
          symbol: readerUiSymbol('minus'), scheme: this.appScheme,
          accessibilityLabel: '减少' + metricLabel(metric), disabledReason: '已达最小值',
          actionEnabled: readerAppearanceCanStep(this.snapshot, metric, -1),
          buttonId: this.scopedId('reader-control-appearance-metric-step-' + metric + '-minus'),
          inputCurrent: (): boolean => this.actionable(),
          onAction: (): void => this.onMetricStep(metric, -1),
        })
        Text(this.metricValue(metric)).id(this.scopedId('reader-control-appearance-metric-value-' + metric))
          .fontSize(13).lineHeight('18fp').fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .constraintSize({ minWidth: resolveReaderPanelControlMetrics(this.systemFontScale).metricValueMinWidth })
          .textAlign(TextAlign.Center)
        ReaderSymbolStepButton({
          symbol: readerUiSymbol('plus'), scheme: this.appScheme,
          accessibilityLabel: '增加' + metricLabel(metric), disabledReason: '已达最大值',
          actionEnabled: readerAppearanceCanStep(this.snapshot, metric, 1),
          buttonId: this.scopedId('reader-control-appearance-metric-step-' + metric + '-plus'),
          inputCurrent: (): boolean => this.actionable(),
          onAction: (): void => this.onMetricStep(metric, 1),
        })
      }.alignItems(VerticalAlign.Center).flexShrink(0)
    }.width('100%').constraintSize({ minHeight: 44 })
  }

  @Builder
  private Layout() {
    Column({ space: 8 }) {
      this.Label('排版')
      ForEach(METRICS, (metric: ReaderAppearanceMetric): void => {
        this.metricStepRow(metric)
      }, (metric: ReaderAppearanceMetric): string => metric)
    }
      .width('100%').padding(12)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme))

    Column({ space: 8 }) {
      this.Label('段首缩进')
      Row({ space: 6 }) {
        ForEach(INDENTS, (indent: ReaderAppearanceIndent, index: number): void => {
          ReaderPanelChoiceButton({
            scheme: this.appScheme, label: ['无', '1字符', '2字符'][index],
            buttonId: 'reader-control-appearance-indent-' + indent,
            selected: this.snapshot.indent === indent, available: true, actionEnabled: this.actionable(),
            equalWidth: true,
            inputCurrent: (): boolean => this.actionable(),
            onChoose: (): void => this.onIndentRequest(indent),
          })
        }, (indent: ReaderAppearanceIndent): string => indent)
      }.width('100%')
      ReaderPanelChoiceButton({
        scheme: this.appScheme, label: '文字两端对齐', selected: this.snapshot.alignment === 'justify',
        buttonId: 'reader-control-appearance-alignment-justify',
        available: true, actionEnabled: this.actionable(),
        inputCurrent: (): boolean => this.actionable(),
        onChoose: (): void => this.onAlignmentRequest(this.snapshot.alignment),
      })
      this.Label('简繁转换')
      Row({ space: 6 }) {
        ForEach(CONVERSIONS, (mode: ReaderChineseConversionMode, index: number): void => {
          ReaderPanelChoiceButton({
            scheme: this.appScheme, label: ['原文', '繁转简', '简转繁'][index],
            buttonId: 'reader-control-appearance-conversion-' + mode,
            selected: this.chineseConversionMode === mode, available: true, actionEnabled: this.actionable(),
            equalWidth: true,
            inputCurrent: (): boolean => this.actionable(),
            onChoose: (): void => this.onChineseConversionChange(mode, this.chineseConversionIdentity),
          })
        }, (mode: ReaderChineseConversionMode): string => mode)
      }.width('100%')
      this.Label('翻页方式')
      if (this.systemFontScale >= 1.3 || (this.availableWidth > 0 && this.availableWidth < 310)) {
        Column({ space: 6 }) {
          Row({ space: 6 }) {
            ForEach(TRANSITIONS.slice(0, 3), (style: ReaderPageTurnStyle): void => {
              ReaderPanelChoiceButton({
                scheme: this.appScheme, label: readerControlPageTurnOptionLabel(style),
                buttonId: 'reader-control-appearance-pageTurn-' + style,
                selected: this.pageTurnStyle === style,
                available: isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
                disabledReason: '当前不可用',
                actionEnabled: this.actionable(),
                equalWidth: true,
                inputCurrent: (): boolean => this.actionable(),
                onChoose: (): void => this.onPageTurnStyleChange(style),
              })
            }, (style: ReaderPageTurnStyle): string => style)
          }.width('100%')
          Row({ space: 6 }) {
            ForEach(TRANSITIONS.slice(3), (style: ReaderPageTurnStyle): void => {
              ReaderPanelChoiceButton({
                scheme: this.appScheme, label: readerControlPageTurnOptionLabel(style),
                buttonId: 'reader-control-appearance-pageTurn-' + style,
                selected: this.pageTurnStyle === style,
                available: isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
                disabledReason: '当前不可用',
                actionEnabled: this.actionable(),
                equalWidth: true,
                inputCurrent: (): boolean => this.actionable(),
                onChoose: (): void => this.onPageTurnStyleChange(style),
              })
            }, (style: ReaderPageTurnStyle): string => style)
            Blank().layoutWeight(1)
          }.width('100%')
        }.width('100%')
      } else {
        Row({ space: 6 }) {
          ForEach(TRANSITIONS, (style: ReaderPageTurnStyle): void => {
            ReaderPanelChoiceButton({
              scheme: this.appScheme, label: readerControlPageTurnOptionLabel(style),
              buttonId: 'reader-control-appearance-pageTurn-' + style,
              selected: this.pageTurnStyle === style,
              available: isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
              disabledReason: '当前不可用',
              actionEnabled: this.actionable(),
              equalWidth: true,
              inputCurrent: (): boolean => this.actionable(),
              onChoose: (): void => this.onPageTurnStyleChange(style),
            })
          }, (style: ReaderPageTurnStyle): string => style)
        }.width('100%')
      }
    }
      .width('100%').padding(12)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme))
  }

  @Builder
  private QuickContent() {
    Column({ space: 6 }) {
      Column({ space: 6 }) {
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.SpaceBetween,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) },
        }) {
          Row({ space: 6 }) {
            Text(metricLabel('fontSize')).fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
              .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            ReaderSymbolStepButton({
              symbol: readerUiSymbol('minus'), scheme: this.appScheme,
              accessibilityLabel: '减少' + metricLabel('fontSize'), disabledReason: '已达最小值',
              actionEnabled: readerAppearanceCanStep(this.snapshot, 'fontSize', -1),
              buttonId: 'reader-control-appearance-metric-step-fontSize-minus',
              inputCurrent: (): boolean => this.actionable(),
              onAction: (): void => this.onMetricStep('fontSize', -1),
            })
            Text(this.metricValue('fontSize')).id('reader-control-appearance-metric-value-fontSize')
              .fontSize(13).lineHeight('18fp').fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .constraintSize({ minWidth: resolveReaderPanelControlMetrics(this.systemFontScale).metricValueMinWidth })
              .textAlign(TextAlign.Center)
            ReaderSymbolStepButton({
              symbol: readerUiSymbol('plus'), scheme: this.appScheme,
              accessibilityLabel: '增加' + metricLabel('fontSize'), disabledReason: '已达最大值',
              actionEnabled: readerAppearanceCanStep(this.snapshot, 'fontSize', 1),
              buttonId: 'reader-control-appearance-metric-step-fontSize-plus',
              inputCurrent: (): boolean => this.actionable(),
              onAction: (): void => this.onMetricStep('fontSize', 1),
            })
          }.alignItems(VerticalAlign.Center)
          ReaderPanelMoreButton({
            buttonId: 'reader-control-appearance-more', text: '更多排版', label: '更多外观设置',
            actionEnabled: this.actionable(), onOpen: (): void => { if (this.actionable()) this.onOpenMore(); },
          })
        }.width('100%')

        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
          ForEach(READER_THEME_DEFINITIONS.slice(0, 8), (theme: ReaderThemeDefinition): void => { this.Paper(theme) },
            (theme: ReaderThemeDefinition): string => theme.id)
        }.width('100%')

        this.FontGrid()
        this.FontAvailabilityNotice(true)
      }
        .width('100%').padding({ left: 12, right: 12, top: 7, bottom: 7 })
    }.width('100%').padding(0).clip(false)
  }

  @Builder
  private MoreContent() {
    Column({ space: 8 }) {
      Column({ space: 8 }) {
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.SpaceBetween,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) },
        }) {
          Text('纸底主题').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          Text(themeSummaryText(this.snapshot)).fontSize(12).lineHeight('16fp')
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
        }.width('100%')
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
          ForEach(READER_THEME_DEFINITIONS.slice(0, 8), (theme: ReaderThemeDefinition): void => { this.Paper(theme) },
            (theme: ReaderThemeDefinition): string => theme.id)
        }.width('100%')
        Row({ space: 6 }) {
          ReaderPanelChoiceButton({
            scheme: this.appScheme, label: '设为日间主题',
            buttonId: 'reader-control-appearance-set-day-theme',
            selected: this.snapshot.dayTheme === this.snapshot.activeTheme,
            available: findReaderTheme(this.snapshot.activeTheme)?.scheme === 'day',
            disabledReason: '仅支持将日间主题设为默认',
            actionEnabled: this.actionable(),
            equalWidth: true,
            inputCurrent: (): boolean => this.actionable(),
            onChoose: (): void => this.onSetDayTheme(this.snapshot.activeTheme),
          })
          ReaderPanelChoiceButton({
            scheme: this.appScheme, label: '设为夜间主题',
            buttonId: 'reader-control-appearance-set-night-theme',
            selected: this.snapshot.nightTheme === this.snapshot.activeTheme,
            available: findReaderTheme(this.snapshot.activeTheme)?.scheme === 'night',
            disabledReason: '仅支持将夜间主题设为默认',
            actionEnabled: this.actionable(),
            equalWidth: true,
            inputCurrent: (): boolean => this.actionable(),
            onChoose: (): void => this.onSetNightTheme(this.snapshot.activeTheme),
          })
        }.width('100%')
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme))

      Column({ space: 8 }) {
        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.SpaceBetween,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) },
        }) {
          Text('字体').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          Text('长按拖拽可调整常用排序').fontSize(11.5).lineHeight('16fp')
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
        }.width('100%')
        this.FontGrid()
        this.FontAvailabilityNotice(false)
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
        .borderRadius(14).clip(false)
        .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme))

      this.Layout()
    }.width('100%').padding({ top: 0, bottom: 12 }).clip(false)
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Scroll() {
        if (this.moreSheetMode) {
          this.MoreContent()
        } else {
          this.QuickContent()
        }
      }.id(this.moreSheetMode ? 'reader-control-module-appearance-details' : 'reader-control-module-appearance')
        .width('100%')
        .height('100%')
        .align(Alignment.TopStart)
        .enableScrollInteraction(this.draggingFont === undefined)
        .scrollBar(BarState.Auto)
        .edgeEffect(this.moreSheetMode ? EdgeEffect.Spring : EdgeEffect.None)
        .borderRadius(this.moreSheetMode ? 0 : Math.max(0, 14 - TOK_BORDER_W))
        .clip(!this.moreSheetMode)
        .onScrollStart((): void => this.rowPress.cancel())
    }.width('100%')
      .height(this.moreSheetMode ? '100%' : this.availableHeight)
      .padding(this.moreSheetMode ? 0 : TOK_BORDER_W)
      .backgroundColor(this.moreSheetMode ? Color.Transparent : readerAppColor('TOK_READ_STRIP', this.appScheme))
      .border({ width: this.moreSheetMode ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
      .borderRadius(this.moreSheetMode ? 0 : 14)
      .clip(!this.moreSheetMode)
  }
}
