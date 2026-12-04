import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { diffKeyedList } from '../foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../foundation/ReaderKeyedListDiffArkUI';
import { READER_GLASS_BLUR_VP, readerFrostedPanelMaterial, readerFrostedSurfaceElevation, readerSurfaceElevation } from '../surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../surfaces/ReaderSurfaceMaterial';
import { FrameCallback } from '@kit.ArkUI';
import type { AnimatorResult } from '@ohos.animator';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { ReaderChoiceRow } from './ReaderChoiceRow';
import { registerReaderFonts } from '../foundation/ReaderFonts';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { READER_LAYOUT_ROTATION_ENVELOPE, READER_LAYOUT_SURFACE_HINT, ReaderLayoutOverlayRoot }
  from '../foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantSurfaceHint } from '../layout/LayoutInvariantNativeAudit';
import type { LayoutInvariantRect } from '../layout/LayoutInvariantEvaluator';
import { ReaderInsetsVp, ReaderRectVp, readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../foundation/ReaderWindowMetrics';
import { readerOverlayChoiceRowHeight, readerOverlayListHeight, readerOverlayPanel, readerOverlayViewport }
  from '../layout/ReaderOverlayGeometry';
import { readerReadableFontScale } from '../foundation/ReaderSurfaceResolvers';
import { ReaderSelectMenuKind, readerSelectMenuWidth,
  SOURCE_GROUP_SELECT_ARROW_TARGET, SOURCE_GROUP_SELECT_RADIUS } from '../foundation/ReaderSelectGeometry';
import {
  TOK_BORDER_W,
  TOK_SPACE_CONTROL_INLINE,
} from '../foundation/ReaderTokens';
import { motionAnimateParam, motionSpecGet } from '../foundation/MotionSpec';
import { readerMotionReducedFadeParam } from '../foundation/ReaderMotionPolicy';
import { readerTransitionFrameSamplingEnabled } from '../foundation/ReaderTransitionSignals';
import type { ReaderSelectVariant } from './ReaderSelect';
import {
  TYPE_SELECT_DEFAULT_VALUE,
  TYPE_SELECT_SETTINGS_VALUE,
  TYPE_SELECT_SOURCE_GROUP_VALUE,
  TYPE_SELECT_APPEARANCE_LIBRARY_OPTION_REGULAR,
  TYPE_SELECT_APPEARANCE_LIBRARY_OPTION_SELECTED,
  TYPE_SELECT_OPTION,
  TYPE_SELECT_VALUE_SELECTED,
} from '../foundation/ReaderTypography';

// 展开下拉面板 — 宿主页在全高 overlay Stack 内定位渲染, position 相对宿主 Stack。
// 全部选项行都落在宿主 Stack bounds 内 → 可点 (ArkUI 命中测试裁到父边界, 行内面板
// 下层选项不可点; 拆到全高容器即解决)。
// 面板 = 已选行置顶 (panel-soft 高亮 + Bold + chevron 上旋) + 其余选项 (透明 +
// Regular #41484C), 选项左对齐 px10, 对齐 motion 1506:8807。
// 默认菜单独立测量选项；书源分组在触发条宽度内折行。
const OPTION_H = 44;
const SELECT_PAD = TOK_SPACE_CONTROL_INLINE; // 10
const CHEVRON_GAP = 8;
const CHEVRON_W = 12;
const CHEVRON_H = 8;
const CHEVRON_ROTATION_BOX = Math.ceil(Math.hypot(CHEVRON_W, CHEVRON_H));
const SELECT_CHROME = SELECT_PAD * 2 + CHEVRON_GAP + CHEVRON_W; // 40

class ReaderSelectParentFrame extends FrameCallback {
  private readonly callback: () => void;
  constructor(callback: () => void) { super(); this.callback = callback; }
  onFrame(): void { this.callback(); }
}

interface ReaderSelectOptionItem {
  readonly option: string;
  readonly index: number;
  readonly key: string;
  readonly showDivider: boolean;
}

class ReaderSelectOptionDataSource implements IDataSource {
  private items: ReaderSelectOptionItem[] = [];
  private listeners: DataChangeListener[] = [];
  private revisions: Map<string, number> = new Map<string, number>();

  totalCount(): number { return this.items.length; }
  getData(index: number): ReaderSelectOptionItem { return this.items[index]; }

  renderKeyFor(item: ReaderSelectOptionItem): string {
    return `${item.key}#${this.revisions.get(item.key) ?? 0}`;
  }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    const idx = this.listeners.indexOf(listener);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  replace(next: ReaderSelectOptionItem[]): void {
    if (this.items.length === next.length &&
      this.items.every((item: ReaderSelectOptionItem, i: number): boolean =>
        item.key === next[i].key && item.option === next[i].option &&
        item.index === next[i].index && item.showDivider === next[i].showDivider)) {
      return;
    }
    const prevByKey = new Map<string, ReaderSelectOptionItem>();
    const oldKeys: string[] = [];
    for (const item of this.items) {
      prevByKey.set(item.key, item);
      oldKeys.push(item.key);
    }
    const newKeys: string[] = [];
    const changedKeys = new Set<string>();
    const nextRevisions = new Map<string, number>();
    const renderKeys = new Map<string, string>();
    for (const item of next) {
      newKeys.push(item.key);
      const prev = prevByKey.get(item.key);
      const changed = prev !== undefined &&
        (prev.option !== item.option || prev.index !== item.index || prev.showDivider !== item.showDivider);
      if (changed) changedKeys.add(item.key);
      const rev = prev === undefined ? 0 : (changed ? (this.revisions.get(item.key) ?? 0) + 1 : (this.revisions.get(item.key) ?? 0));
      nextRevisions.set(item.key, rev);
      renderKeys.set(item.key, `${item.key}#${rev}`);
    }
    const ops = diffKeyedList(oldKeys, newKeys, changedKeys, renderKeys);
    if (ops.length === 0) return;
    this.revisions = nextRevisions;
    this.items = next;
    notifyKeyedListDiff(this.listeners, ops);
  }
}

export function readerSelectPanelRadius(variant: ReaderSelectVariant): number {
  return variant === 'appearanceLibrary' ? 9 : (variant === 'sourceGroup' ? SOURCE_GROUP_SELECT_RADIUS : 14);
}

@Component
export struct ReaderSelectPanel {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') @Watch('onGeometryChanged') private readerWindowMetricsRevision: number = 0;

  @Prop @Watch('onGeometryChanged') value: string = '';
  @Prop @Watch('onGeometryChanged') options: string[] = [];
  @Prop @Watch('onGeometryChanged') selectedIndex: number = -1;
  @Prop hosting: 'overlay' | 'popup' = 'overlay';
  @Prop @Watch('onGeometryChanged') x: number = 0;
  @Prop y: number = 0;
  @Prop @Watch('onGeometryChanged') variant: ReaderSelectVariant = 'default';
  @Prop @Watch('onReduceMotionChanged') reduceMotion: boolean = false;
  @Prop @Watch('onClosingChanged') closing: boolean = false;
  @Prop @Watch('onIdentityChanged') selectionId: string = '';
  @Prop hostOwnsNativeMaterial: boolean = false;
  // 书源分组使用实测触发条宽。default 菜单独立测量选项。
  @Prop @Watch('onGeometryChanged') controlWidth: number = 0;
  @Prop @Watch('onGeometryChanged') menuHeaderHeight: number = 0;
  @Prop emptyOptionsText: string = '';
  @BuilderParam menuHeader: () => void = this.emptyMenuHeader;
  @Prop @Watch('onGeometryChanged') menuFooterHeight: number = 0;
  @BuilderParam menuFooter: () => void = this.emptyMenuHeader;
  onMenuHeaderCollapse: ((identity: string) => void) | undefined = undefined;
  /** Optional current appearance host budget. Zero keeps the original menu contract. */
  @Prop @Watch('onGeometryChanged') maxPanelHeight: number = 0;
  /** Overlay coordinates, or a popup's local height budget from its window owner. */
  @Prop @Watch('onGeometryChanged') hostTopVp: number = 0;
  @Prop @Watch('onGeometryChanged') hostLeftVp: number = 0;
  @Prop @Watch('onGeometryChanged') hostRightVp: number = -1;
  @Prop @Watch('onGeometryChanged') hostBottomVp: number = -1;
  @Prop @Watch('onGeometryChanged') menuKind: ReaderSelectMenuKind = 'standard';
  // true = x 为面板右缘 (宿主触发条整行右对齐场景, 如 RSS 筛选)。
  @Prop alignRight: boolean = false;
  /** Optional addresses for the selected row and its wrapping alternatives. */
  @Prop focusIdPrefix: string = '';
  @Prop nativeAnchorId: string = '';
  @Prop auditPopupAnchor: ReaderRectVp | undefined = undefined;
  @Prop auditOverlayAnchor: ReaderRectVp | undefined = undefined;
  // Production callers commit the immutable choice now; finish only unmounts.
  onCommit: ((option: string, identity: string, index?: number) => void) | undefined = undefined;
  inputCurrent: (() => boolean) | undefined = undefined;
  optionTextLayoutOptions: ((option: string, identity: string) => TextOptions | undefined) | undefined = undefined;
  onOptionsScrollStop: ((identity: string) => void) | undefined = undefined;
  onDismiss: (identity: string) => void = (_identity: string): void => {};
  @State private expandedHeight: number = OPTION_H;
  @State private panelOpacity: number = 1;
  @State private panelScaleY: number = 1;
  @State private chevronAngle: number = 0;
  @State private closeInFlight: boolean = false;
  @State private measuredHeightRevision: number = 0;
  private optionHeights: Map<string, number> = new Map<string, number>();
  private optionLayoutInputs: string = '';
  private optionLayoutIdentity: string = '';
  private optionHeightsLayoutIdentity: string = '';
  private optionsRevision: number = 0;
  private readonly optionDataSource: ReaderSelectOptionDataSource = new ReaderSelectOptionDataSource();
  private mounted: boolean = false;
  private readonly layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('select-panel');
  private generation: number = 0;
  private reducedEnterGeneration: number = -1;
  private closingValue: string = '';
  private closingOptions: string[] = [];
  private closingSelectedIndex: number = -1;
  private closeFinish: (() => void) | undefined = undefined;
  private appearanceHeightAnimator: AnimatorResult | undefined = undefined;
  private appearanceHeightTarget: number = 0;

  private renderedValue(): string { return this.closeInFlight ? this.closingValue : this.value; }
  private renderedOptions(): string[] { return this.closeInFlight ? this.closingOptions : this.options; }
  private renderedSelectedIndex(): number {
    if (this.closeInFlight) return this.closingSelectedIndex;
    return this.options[this.selectedIndex] === this.value ? this.selectedIndex : this.options.indexOf(this.value);
  }
  private showsSelectedRow(): boolean {
    return this.menuHeaderHeight === 0 || this.renderedOptions().includes(this.renderedValue());
  }

  private collapsedHeight(): number { return this.menuHeaderHeight > 0 ? this.menuHeaderHeight : OPTION_H; }

  aboutToAppear(): void {
    this.mounted = true;
    this.generation += 1;
    this.closeFinish = undefined;
    registerReaderFonts(this.getUIContext().getFont());
    this.syncOptionDataSource();
    if (this.hosting === 'popup') {
      this.panelOpacity = this.reduceMotion ? 0 : 1;
      this.panelScaleY = 1;
      this.expandedHeight = this.fullPanelHeight();
      this.chevronAngle = -180;
    } else if (this.usesCompositorTransition()) {
      this.expandedHeight = this.fullPanelHeight();
      this.panelOpacity = 0;
      this.panelScaleY = this.reduceMotion ? 1 : 0.96;
    } else {
      this.panelOpacity = this.reduceMotion ? 0 : 1;
      this.panelScaleY = 1;
    }
  }

  private usesCompositorTransition(): boolean {
    return this.hosting === 'overlay' && this.variant !== 'appearanceLibrary';
  }

  private syncOptionDataSource(): void {
    this.optionsRevision += 1;
    const raw = this.renderedOptions();
    const selected = this.renderedValue();
    const indexed = this.hosting === 'popup' || this.variant === 'appearanceLibrary';
    const items: ReaderSelectOptionItem[] = [];
    if (indexed) {
      for (let i = 0; i < raw.length; i += 1) {
        const option = raw[i];
        items.push({
          option,
          index: i,
          key: `ropt-${i}-${option}`,
          showDivider: false,
        });
      }
    } else {
      const filtered = raw.filter((o: string): boolean => o !== selected);
      for (let i = 0; i < filtered.length; i += 1) {
        items.push({
          option: filtered[i],
          index: -1,
          key: `ropt-${filtered[i]}`,
          showDivider: i + 1 < filtered.length,
        });
      }
    }
    this.optionDataSource.replace(items);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.generation += 1;
    this.closeFinish = undefined;
    if (this.appearanceHeightAnimator !== undefined) this.cancelAppearanceHeightAnimation();
  }

  private onIdentityChanged(): void {
    this.generation += 1;
    if (this.appearanceHeightAnimator !== undefined) this.cancelAppearanceHeightAnimation();
    this.closeInFlight = false;
    this.closeFinish = undefined;
    this.syncOptionDataSource();
    if (this.usesCompositorTransition()) {
      this.expandedHeight = this.fullPanelHeight();
      this.panelOpacity = 0;
      this.panelScaleY = this.reduceMotion ? 1 : 0.96;
    } else {
      this.panelOpacity = this.reduceMotion ? 0 : 1;
      this.panelScaleY = 1;
    }
    if (this.mounted) this.expandPanel();
  }

  private onReduceMotionChanged(): void {
    if (!this.mounted) return;
    if (!this.reduceMotion) {
      if (!this.closeInFlight) this.panelOpacity = 1;
      return;
    }
    const generation = ++this.generation;
    if (this.appearanceHeightAnimator !== undefined) this.cancelAppearanceHeightAnimation();
    if (this.closeInFlight) this.fadePanelOut(generation, true);
    else this.expandPanel();
  }

  private fadePanelIn(): void {
    const generation = this.generation;
    if (this.panelOpacity === 1 || this.reducedEnterGeneration === generation) return;
    this.reducedEnterGeneration = generation;
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderSelectParentFrame((): void => {
        if (!this.mounted || this.closeInFlight || !this.reduceMotion || generation !== this.generation) return;
        try {
          context.animateTo(readerMotionReducedFadeParam(), (): void => { this.panelOpacity = 1; });
        } catch (_) { this.panelOpacity = 1; }
      }));
    } catch (_) { this.panelOpacity = 1; }
  }

  private fadePanelOut(generation: number, deferParent: boolean): void {
    const finish = (): void => this.finishCollapse(generation, deferParent);
    try {
      this.getUIContext().animateTo(readerMotionReducedFadeParam(finish), (): void => { this.panelOpacity = 0; });
    } catch (_) { void Promise.resolve().then(finish); }
  }

  private finishCollapse(generation: number, deferParent: boolean = false): void {
    if (!this.mounted || generation !== this.generation || !this.closeInFlight) return;
    if (deferParent) {
      this.getUIContext().postFrameCallback(new ReaderSelectParentFrame((): void => this.finishCollapse(generation)));
      return;
    }
    const finish = this.closeFinish;
    this.closeFinish = undefined;
    finish?.();
  }

  private wrapsOptions(): boolean {
    return this.variant === 'default' || this.variant === 'sourceGroup' || this.variant === 'appearanceLibrary';
  }

  private onGeometryChanged(): void {
    if (this.variant !== 'appearanceLibrary' && this.appearanceHeightAnimator !== undefined) {
      this.cancelAppearanceHeightAnimation();
    }
    if (this.mounted && !this.closeInFlight) {
      this.syncOptionDataSource();
      if (this.wrapsOptions()) this.invalidateOptionHeights();
      this.expandPanel();
    }
  }

  private recordOptionHeight(option: string, selected: boolean, height: number): void {
    if (!this.mounted || this.closeInFlight || !Number.isFinite(height) || height <= 0) return;
    this.invalidateOptionHeights();
    const key = `${this.variant}:${selected}:${option}`;
    const measuredGroup = this.variant === 'sourceGroup' && this.controlWidth > 0;
    const nextHeight = measuredGroup ? Math.max(44, height) : height;
    if (Math.abs((this.optionHeights.get(key) ?? 0) - nextHeight) < .1) return;
    const previousPanelHeight = measuredGroup ? this.fullPanelHeight() : -1;
    this.optionHeights.set(key, nextHeight);
    if (measuredGroup && previousPanelHeight === this.fullPanelHeight()) return;
    this.measuredHeightRevision += 1;
    this.expandPanel();
  }

  private optionHeightHandler(option: string, selected: boolean): (height: number) => void {
    // Even a future host expansion cannot make these menus need row receipts.
    if (this.fillsMeasuredSourceGroupHeight(330)) return this.ignoreOptionHeight;
    const generation = this.generation;
    const identity = this.optionMeasurementIdentity();
    return (height: number): void => {
      if (this.fillsMeasuredSourceGroupHeight(330)) return;
      if (generation === this.generation && identity === this.optionMeasurementIdentity())
        this.recordOptionHeight(option, selected, height);
    };
  }

  private ignoreOptionHeight(_height: number): void {}

  private optionMeasurementIdentity(): string {
    this.readerWindowMetricsRevision;
    const metrics = readerWindowMetrics();
    const inputs = JSON.stringify([this.selectionId, this.variant, this.controlWidth, this.menuKind,
      this.renderedValue(), this.optionsRevision, this.renderedOptions().length,
      this.hosting === 'popup' ? this.renderedSelectedIndex() : -1,
      this.hostLeftVp, this.hostRightVp, metrics.windowRect.width,
      readerInteractiveSafeLeft(metrics), readerInteractiveSafeRight(metrics), metrics.systemFontScale, metrics.densityPixels,
      this.variant === 'sourceGroup' && this.controlWidth > 0 ? this.x : 0]);
    if (inputs !== this.optionLayoutInputs) {
      this.optionLayoutInputs = inputs;
      this.optionLayoutIdentity = JSON.stringify([inputs, this.resolvedWidth()]);
    }
    return this.optionLayoutIdentity;
  }

  private invalidateOptionHeights(): void {
    if (this.fillsMeasuredSourceGroupHeight(330)) {
      this.optionHeights.clear();
      this.optionHeightsLayoutIdentity = '';
      return;
    }
    const identity = this.optionMeasurementIdentity();
    if (identity === this.optionHeightsLayoutIdentity) return;
    this.optionHeights.clear();
    this.optionHeightsLayoutIdentity = identity;
  }

  private panelHeight(): number {
    const height = Math.max(this.menuHeaderHeight, this.menuFooterHeight, this.expandedHeight);
    return Math.min(height, this.panelViewport().height);
  }

  build() {
    if (this.hosting === 'popup') {
      this.panelBody();
    } else {
      Column() { this.panelBody(); }
        .width(this.resolvedWidth()).height(this.panelHeight())
        .position({ x: this.panelFrame().left, y: this.panelFrame().top }).zIndex(10);
    }
  }

  @Builder
  private emptyMenuHeader() {}

  private panelMaterial(): ReaderCustomSurfacePaint {
    if (this.hostOwnsNativeMaterial) {
      return { role: 'popoverMenu', frosted: false, performanceMode: false };
    }
    return readerCustomSurfacePaint('popoverMenu', this.appearancePreferences);
  }

  private panelLayoutHint(): LayoutInvariantSurfaceHint | undefined {
    if (this.layoutOverlay === undefined) return undefined;
    const source = this.hosting === 'popup' ? this.auditPopupAnchor : this.auditOverlayAnchor;
    const anchor: LayoutInvariantRect | undefined = source === undefined ? undefined :
      { x: source.left, y: source.top, width: source.width, height: source.height };
    if (this.hosting === 'popup') return { placement: 'anchor', dialog: true, nativeDismiss: true, contentMeasured: true, anchor };
    return anchor === undefined ? undefined : { placement: 'anchor-overlap', anchor };
  }

  @Builder
  private panelBody() {
    this.panelSurface();
  }

  @Builder
  private panelSurface() {
    Column({ space: 0 }) {
      Column({ space: 0 }) {
        if (this.menuHeaderHeight > 0) {
          this.searchableHeader(this.selectionId);
          Row().width('100%').height(TOK_BORDER_W)
            .backgroundColor(readerAppColor('app.sourceUi.border', this.appThemeScheme));
        }
        List({ space: 0 }) {
          this.optionContent();
        }.width('100%').layoutWeight(1).scrollBar(BarState.Auto)
          .onScrollStop(this.onOptionsScrollStop === undefined ? (): void => {} : this.optionsScrollStopAction());
        if (this.menuFooterHeight > 0) { this.menuFooter(); }
      }
      .width('100%')
      .height('100%')
      .padding(this.variant === 'appearanceLibrary' ? 3 : 0)
      .backgroundColor(this.hostOwnsNativeMaterial || this.panelMaterial().frosted ?
        Color.Transparent : this.panelBackgroundColor())
      .backgroundEffect(!this.hostOwnsNativeMaterial && this.panelMaterial().frosted ?
        readerFrostedPanelMaterial(this.appThemeScheme, READER_GLASS_BLUR_VP) : undefined)
      .border(this.hostOwnsNativeMaterial ? { width: 0, color: Color.Transparent } :
        { width: TOK_BORDER_W, color: this.panelBorderColor() })
      .borderRadius(this.panelRadius())
      .clip(true);
    }
    .id(this.layoutOverlay?.id(this.nativeAnchorId) ?? this.nativeAnchorId)
    .customProperty(READER_LAYOUT_SURFACE_HINT, this.panelLayoutHint())
    .width(this.resolvedWidth())
    .height(this.panelHeight())
    .zIndex(10)
    .borderRadius(this.panelRadius())
    .opacity(this.panelOpacity)
    .scale({ x: 1, y: this.panelScaleY, centerY: 0 })
    .shadow(this.hostOwnsNativeMaterial ? { radius: 0, color: Color.Transparent, offsetX: 0, offsetY: 0 } :
      this.panelMaterial().frosted ? readerFrostedSurfaceElevation('popover', this.appThemeScheme) :
        this.panelShadow())
    .clip(false)
    .onAppear((): void => {
      this.layoutOverlay?.mount(this.getUIContext(), this.nativeAnchorId);
      this.expandPanel();
    }).onDisAppear((): void => this.layoutOverlay?.unmount());
  }

  private panelRadius(): number {
    return readerSelectPanelRadius(this.variant);
  }

  private panelShadow(): ShadowOptions {
    return this.variant === 'appearanceLibrary' ? this.appearanceShadow() :
      readerSurfaceElevation(this.variant === 'sourceGroup' ? 'popover' : 'embedded', this.appThemeScheme);
  }

  @Builder
  private searchableHeader(identity: string) {
    Stack({ alignContent: Alignment.End }) {
      this.menuHeader();
      if (this.onMenuHeaderCollapse !== undefined) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Stack({ alignContent: Alignment.TopStart }) {
            // Keep the old glyph center while giving every intermediate rotation a measured paint envelope.
            Stack({ alignContent: Alignment.Center }) {
              Image(this.appThemeScheme === 'night' ? $r('app.media.reader_chevron_down_theme_night') : $r('app.media.reader_chevron_down'))
                .width(CHEVRON_W).height(CHEVRON_H)
                .id('reader-source-group-collapse-chevron')
                .rotate({ angle: this.chevronAngle }).accessibilityLevel('no')
                .customProperty(READER_LAYOUT_ROTATION_ENVELOPE, this.layoutOverlay !== undefined);
            }.width(CHEVRON_ROTATION_BOX).height(CHEVRON_ROTATION_BOX)
              .position({ x: SOURCE_GROUP_SELECT_ARROW_TARGET - SELECT_PAD - (CHEVRON_W + CHEVRON_ROTATION_BOX) / 2,
                y: (this.menuHeaderHeight - CHEVRON_ROTATION_BOX) / 2 });
          }.width('100%').height('100%');
        }.width(SOURCE_GROUP_SELECT_ARROW_TARGET).height(this.menuHeaderHeight)
          .padding(0)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme,
            SOURCE_GROUP_SELECT_RADIUS, SOURCE_GROUP_SELECT_RADIUS, !this.closing))
          .responseRegion({ x: 0, y: Math.min(0, (this.menuHeaderHeight - 44) / 2),
            width: SOURCE_GROUP_SELECT_ARROW_TARGET, height: Math.max(44, this.menuHeaderHeight) })
          .id('reader-source-group-collapse').accessibilityText('收起分组')
          .onClick((): void => { if (!this.closing && !this.closeInFlight) this.onMenuHeaderCollapse?.(identity); });
      }
    }.width('100%').height(this.menuHeaderHeight);
  }

  @Builder
  private optionContent() {
    if (this.hosting === 'popup') {
      if (this.variant !== 'appearanceLibrary') {
        ListItem() { this.selectedRow(this.renderedSelectedIndex()); }
      }
      LazyForEach(this.optionDataSource, (item: ReaderSelectOptionItem) => {
        ListItem() {
          if (this.variant === 'appearanceLibrary') {
            this.appearanceLibraryOption(item.option, item.index);
          } else if (item.index !== this.renderedSelectedIndex()) {
            this.optionRow(item.option, item.index, item.showDivider);
          }
        }
      }, (item: ReaderSelectOptionItem): string => this.optionDataSource.renderKeyFor(item));
    } else if (this.variant === 'appearanceLibrary') {
      LazyForEach(this.optionDataSource, (item: ReaderSelectOptionItem) => {
        ListItem() {
          this.appearanceLibraryOption(item.option, item.index);
        }
      }, (item: ReaderSelectOptionItem): string => this.optionDataSource.renderKeyFor(item));
    } else {
      if (this.showsSelectedRow()) {
        ListItem() { this.selectedRow(); }
      } else if (this.renderedOptions().length === 0) {
        ListItem() {
          Text(this.emptyOptionsText).width('100%').height(44).padding({ left: 14, right: 14 })
            .fontFamily(TYPE_SELECT_SOURCE_GROUP_VALUE.fontFamily)
            .fontWeight(TYPE_SELECT_SOURCE_GROUP_VALUE.fontWeight)
            .fontSize(TYPE_SELECT_SOURCE_GROUP_VALUE.fontSizeFp)
            .lineHeight(`${TYPE_SELECT_SOURCE_GROUP_VALUE.lineHeightFp ?? Math.round(TYPE_SELECT_SOURCE_GROUP_VALUE.fontSizeFp * 1.5)}fp`).halfLeading(true)
            .fontColor(readerAppColor('TOK_CONTROL_INK', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }
      LazyForEach(this.optionDataSource, (item: ReaderSelectOptionItem) => {
        ListItem() {
          this.optionRow(item.option, -1, item.showDivider);
        }
      }, (item: ReaderSelectOptionItem): string => this.optionDataSource.renderKeyFor(item));
    }
  }

  @Builder
  private appearanceLibraryOption(opt: string, index: number = -1) {
    ReaderChoiceRow({
      specId: 'appearance-library', label: opt,
      selected: this.appearanceOptionSelected(opt, index), scheme: this.appThemeScheme,
      actionEnabled: true,
      wrapLabel: true,
      focusId: this.optionFocusId(this.appearanceOptionSelected(opt, index) ? 'selected' : `option:${index < 0 ? opt : index}`),
      onHeightChange: this.optionHeightHandler(opt, this.appearanceOptionSelected(opt, index)),
      onChoose: (option: string): void => this.selectAndCollapse(option, index),
    });
  }

  private appearanceOptionSelected(opt: string, index: number): boolean {
    return index < 0 ? opt === this.renderedValue() : index === this.renderedSelectedIndex();
  }

  @Builder
  private selectedRow(index: number = -1) {
    ReaderChoiceRow({
      specId: this.variant === 'sourceGroup' ? 'source-group-selected' : 'default-selected',
      label: this.renderedValue(), selected: true, scheme: this.appThemeScheme,
      chevronAngle: this.chevronAngle,
      hideIcon: this.menuHeaderHeight > 0,
      actionEnabled: true,
      wrapLabel: this.wrapsOptions(),
      focusId: this.optionFocusId('selected'),
      onHeightChange: this.optionHeightHandler(this.renderedValue(), true),
      onChoose: (option: string): void => this.selectAndCollapse(option, index),
    });
  }

  @Builder
  private optionRow(opt: string, index: number = -1, showDivider: boolean = false) {
    ReaderChoiceRow({
      specId: this.variant === 'sourceGroup' ? 'source-group-option' : 'default-option',
      label: opt, scheme: this.appThemeScheme, actionEnabled: true,
      showDivider,
      textLayoutOptions: this.optionTextLayoutOptions?.(opt, this.selectionId),
      wrapLabel: this.wrapsOptions(),
      focusId: this.optionFocusId(`option:${index < 0 ? opt : index}`),
      onHeightChange: this.optionHeightHandler(opt, false),
      onChoose: (option: string): void => this.selectAndCollapse(option, index),
    });
  }

  private optionFocusId(key: string): string {
    return this.focusIdPrefix.length > 0 ? `${this.focusIdPrefix}:${key}` : '';
  }

  private optionsScrollStopAction(): () => void {
    const identity = this.selectionId;
    const generation = this.generation;
    const report = this.onOptionsScrollStop;
    return (): void => {
      if (this.mounted && !this.closing && !this.closeInFlight && this.selectionId === identity &&
        this.generation === generation) report?.(identity);
    };
  }

  private resolvedWidth(): number {
    const viewport = this.panelViewport();
    const searchableSourceGroup = this.variant === 'sourceGroup' && this.menuHeaderHeight > 0;
    if (this.controlWidth > 0 && this.variant !== 'default' && !searchableSourceGroup) {
      return Math.min(this.controlWidth, viewport.width);
    }
    const ctx = this.getUIContext();
    const utils = ctx.getMeasureUtils();
    let maxPx = 0;
    const texts: string[] = [this.renderedValue(), ...this.renderedOptions()];
    if (searchableSourceGroup) texts.push('管理分组', '搜索分组');
    for (let i = 0; i < texts.length; i++) {
      const w = utils.measureText({
        textContent: texts[i],
        fontSize: this.measureTextStyle().fontSizeFp,
        fontFamily: this.measureTextStyle().fontFamily,
        fontWeight: this.measureTextStyle().fontWeight,
      });
      if (w > maxPx) {
        maxPx = w;
      }
    }
    const naturalWidth = Math.ceil(ctx.px2vp(maxPx)) + this.resolvedChrome();
    if (this.variant !== 'default' && this.variant !== 'sourceGroup') return Math.min(naturalWidth, viewport.width);
    // The panel border consumes one vp on each side of the 44vp option lane.
    const minimum = searchableSourceGroup ? Math.max(184, this.controlWidth) : (44 + TOK_BORDER_W * 2);
    let contentWidth = this.variant === 'sourceGroup' && viewport.width >= minimum ?
      Math.max(minimum, naturalWidth) : naturalWidth;
    if (this.variant === 'default' && this.menuFooterHeight > 0 && this.controlWidth > 0) {
      contentWidth = Math.max(contentWidth, this.controlWidth);
    }
    const base = this.hostRightVp >= 0 ? this.hostRightVp - this.hostLeftVp : readerWindowMetrics().windowRect.width;
    return readerSelectMenuWidth(contentWidth, base, viewport.width, this.menuKind);
  }

  private panelViewport(): ReaderRectVp {
    this.readerWindowMetricsRevision;
    const window = readerOverlayViewport(readerWindowMetrics(), undefined, new ReaderInsetsVp(8, 0, 8, 0));
    const local = this.hosting === 'popup';
    const left = this.hostRightVp >= 0 ? this.hostLeftVp : local ? 0 : window.left;
    const width = this.hostRightVp >= 0 ? Math.max(0, this.hostRightVp - left) : window.width;
    const top = this.hostBottomVp >= 0 ? this.hostTopVp : local ? 0 : window.top;
    const height = this.hostBottomVp >= 0 ? Math.max(0, this.hostBottomVp - top) : window.height;
    return new ReaderRectVp(left, top, width, height);
  }

  private panelFrame(): ReaderRectVp {
    return readerOverlayPanel(this.panelViewport(), this.resolvedWidth(), this.fullPanelHeight(),
      this.alignRight ? 'anchor-overlap-end' : 'anchor-overlap-start', new ReaderRectVp(this.x, this.y));
  }

  private appearanceShadow(): ShadowOptions {
    const density = readerWindowMetrics().densityPixels;
    return { radius: 20 * density, offsetY: 8 * density,
      color: readerAppColor('app.shadow.select', this.appThemeScheme) };
  }

  private resolvedChrome(): number {
    if (this.variant === 'settingsPhone' || this.variant === 'settingsTablet') {
      return 10 + 8 + 6 + (this.variant === 'settingsTablet' ? 10 : 7);
    }
    return SELECT_CHROME + TOK_BORDER_W * 2;
  }

  private panelBackgroundColor(): ResourceColor {
    if (this.variant === 'appearanceLibrary') return readerAppColor('app.appearance.selectSurface', this.appThemeScheme);
    if (this.variant === 'sourceGroup') {
      return readerAppColor(this.menuHeaderHeight > 0 ? 'app.surface.menuSolid' : 'app.select.panelSolid', this.appThemeScheme);
    }
    return readerAppColor(this.variant === 'default' ? 'app.select.menuSurface' : 'TOK_FIELD_SURFACE', this.appThemeScheme);
  }

  private panelBorderColor(): ResourceColor {
    if (this.variant === 'appearanceLibrary') return readerAppColor('app.appearance.selectBorder', this.appThemeScheme);
    if (this.variant === 'sourceGroup') {
      return readerAppColor('app.border.sourceGroup', this.appThemeScheme);
    }
    return readerAppColor('TOK_BORDER', this.appThemeScheme);
  }

  private measureTextStyle() {
    if (this.variant === 'settingsPhone' || this.variant === 'settingsTablet') {
      return TYPE_SELECT_SETTINGS_VALUE;
    }
    if (this.variant === 'sourceGroup') {
      return TYPE_SELECT_SOURCE_GROUP_VALUE;
    }
    return TYPE_SELECT_DEFAULT_VALUE;
  }

  private expandPanel(): void {
    if (!this.mounted || this.closeInFlight) return;
    if (this.closing) { this.onClosingChanged(); return; }
    const targetHeight = this.fullPanelHeight();
    if (this.hosting === 'popup') {
      this.expandedHeight = targetHeight;
      this.chevronAngle = -180;
      if (this.reduceMotion) this.fadePanelIn();
      return;
    }
    if (this.reduceMotion) {
      this.expandedHeight = targetHeight;
      this.panelScaleY = 1;
      this.chevronAngle = -180;
      this.fadePanelIn();
      return;
    }
    if (this.usesCompositorTransition()) {
      this.expandedHeight = targetHeight;
      if (this.panelOpacity === 1 && this.panelScaleY === 1 && this.chevronAngle === -180) return;
      this.getUIContext().animateTo(motionAnimateParam('dropdown.menu.expand'), (): void => {
        this.panelOpacity = 1;
        this.panelScaleY = 1;
        this.chevronAngle = -180;
      });
      return;
    }
    if (this.expandedHeight === targetHeight && this.chevronAngle === -180) {
      if (this.appearanceHeightAnimator !== undefined && this.appearanceHeightTarget !== targetHeight) {
        this.cancelAppearanceHeightAnimation();
      }
      return;
    }
    if (readerTransitionFrameSamplingEnabled() && this.variant === 'appearanceLibrary' &&
      this.animateAppearanceHeight(targetHeight, -180)) return;
    this.getUIContext().animateTo(motionAnimateParam('dropdown.menu.expand'), (): void => {
      this.expandedHeight = targetHeight;
      this.chevronAngle = -180;
    });
  }

  private onClosingChanged(): void {
    if (!this.closing) {
      return;
    }
    const identity = this.selectionId;
    const dismiss = this.onDismiss;
    this.collapsePanel((): void => dismiss(identity), undefined, true);
  }

  private selectAndCollapse(option: string, index: number = -1): void {
    if (!this.mounted || this.closeInFlight || this.inputCurrent?.() === false) return;
    const identity = this.selectionId;
    const commit = this.onCommit;
    if (commit === undefined) return;
    const dismiss = this.onDismiss;
    this.collapsePanel((): void => dismiss(identity), (): void => {
      if (this.hosting === 'popup') commit(option, identity, index);
      else commit(option, identity);
    });
  }

  private collapsePanel(onFinish: () => void, onCommit?: () => void, deferParent: boolean = false): void {
    if (!this.mounted || this.closeInFlight) {
      return;
    }
    this.closingValue = this.value;
    this.closingOptions = this.options.slice();
    if (this.hosting === 'popup') this.closingSelectedIndex = this.renderedSelectedIndex();
    this.closeInFlight = true;
    this.closeFinish = onFinish;
    this.syncOptionDataSource();
    const generation = ++this.generation;
    if (this.appearanceHeightAnimator !== undefined) this.cancelAppearanceHeightAnimation();
    if (onCommit !== undefined) onCommit();
    if (!this.mounted || generation !== this.generation) return;
    if (this.reduceMotion) {
      this.fadePanelOut(generation, deferParent);
      return;
    }
    if (this.usesCompositorTransition()) {
      this.getUIContext().animateTo(
        motionAnimateParam('dropdown.menu.collapse', (): void => {
          this.finishCollapse(generation);
        }),
        (): void => {
          this.panelOpacity = 0;
          this.panelScaleY = 0.96;
          this.chevronAngle = 0;
        },
      );
      return;
    }
    if (readerTransitionFrameSamplingEnabled() && this.variant === 'appearanceLibrary' &&
      this.animateAppearanceHeight(OPTION_H, 0, (): void => this.finishCollapse(generation))) return;
    this.getUIContext().animateTo(
      motionAnimateParam('dropdown.menu.collapse', (): void => {
        this.finishCollapse(generation);
      }),
      (): void => {
        this.expandedHeight = this.collapsedHeight();
        this.chevronAngle = 0;
      },
    );
  }

  private cancelAppearanceHeightAnimation(): void {
    const animator = this.appearanceHeightAnimator;
    this.appearanceHeightAnimator = undefined;
    animator?.cancel();
  }

  private animateAppearanceHeight(height: number, angle: number, finish?: () => void): boolean {
    if (this.hosting !== 'overlay') return false;
    if (this.appearanceHeightAnimator !== undefined && this.appearanceHeightTarget === height) return true;
    this.cancelAppearanceHeightAnimation();
    const spec = motionSpecGet(finish === undefined ? 'dropdown.menu.expand' : 'dropdown.menu.collapse');
    const curve = spec?.curve;
    if (spec === undefined || typeof curve !== 'object') return false;
    const generation = this.generation;
    const fromHeight = this.expandedHeight;
    const fromAngle = this.chevronAngle;
    const context = this.getUIContext();
    try {
      const animator = context.createAnimator({
        duration: spec.durationMs, easing: 'linear', delay: 0, fill: 'forwards',
        direction: 'normal', iterations: 1, begin: 0, end: 1,
      });
      this.appearanceHeightAnimator = animator;
      this.appearanceHeightTarget = height;
      animator.onFrame = (fraction: number): void => {
        if (this.appearanceHeightAnimator !== animator || !this.mounted || generation !== this.generation) return;
        const progress = curve.interpolate(fraction);
        this.expandedHeight = fromHeight + (height - fromHeight) * progress;
        this.chevronAngle = fromAngle + (angle - fromAngle) * progress;
      };
      animator.onFinish = (): void => {
        if (this.appearanceHeightAnimator !== animator || !this.mounted || generation !== this.generation) return;
        this.appearanceHeightAnimator = undefined;
        this.expandedHeight = height;
        this.chevronAngle = angle;
        if (finish !== undefined) {
          context.postFrameCallback(new ReaderSelectParentFrame(finish));
        }
      };
      animator.play();
      return true;
    } catch (_) {
      this.appearanceHeightAnimator = undefined;
      return false;
    }
  }

  private fullPanelHeight(): number {
      this.measuredHeightRevision;
      const configured = Number.isFinite(this.maxPanelHeight) && this.maxPanelHeight > 0 ? Math.min(330, this.maxPanelHeight) : 330;
      const maximum = Math.min(configured + this.menuHeaderHeight, this.panelViewport().height);
      if (this.fillsMeasuredSourceGroupHeight(maximum - this.menuHeaderHeight)) return maximum;
      const appearance = this.variant === 'appearanceLibrary';
      const padding = appearance ? 3 : 0;
      const border = this.hostOwnsNativeMaterial ? 0 : TOK_BORDER_W;
      const headerDivider = this.menuHeaderHeight > 0 ? TOK_BORDER_W : 0;
      let height = readerOverlayListHeight(this.menuHeaderHeight, 0, 0, 0, padding, padding, border,
        this.menuFooterHeight + headerDivider);
      if (height >= maximum) return maximum;
      const width = this.resolvedWidth();
      const selected = this.renderedValue();
      const indexed = this.hosting === 'popup';
      const selectedIndex = indexed ? this.renderedSelectedIndex() : -1;
      // The identity includes the complete option list. Resolve it once per
      // panel height, since native row measurement can run this for every row.
      const heights = this.wrapsOptions() && this.optionHeightsLayoutIdentity === this.optionMeasurementIdentity() ? this.optionHeights : undefined;
      if (!appearance && (indexed || this.showsSelectedRow())) {
        height += heights?.get(`${this.variant}:true:${selected}`) ?? this.optionHeightEstimate(selected, true, width);
      } else if (this.menuHeaderHeight > 0 && this.renderedOptions().length === 0) {
        height += OPTION_H;
      }
      const options = this.renderedOptions();
      for (let i = 0; i < options.length; i++) {
        if (height >= maximum) return maximum;
        const option = options[i];
        const isSelected = indexed ? i === selectedIndex : option === selected;
        if (appearance || !isSelected) {
          height += heights?.get(`${this.variant}:${appearance && isSelected}:${option}`) ??
            this.optionHeightEstimate(option, appearance && isSelected, width);
        }
      }
      return Math.min(height, maximum);
  }

  private optionHeightEstimate(option: string, selected: boolean, panelWidth: number): number {
    const appearance = this.variant === 'appearanceLibrary';
    const style = appearance ? (selected ? TYPE_SELECT_APPEARANCE_LIBRARY_OPTION_SELECTED : TYPE_SELECT_APPEARANCE_LIBRARY_OPTION_REGULAR) :
      selected ? TYPE_SELECT_VALUE_SELECTED : this.variant === 'sourceGroup' ? TYPE_SELECT_SOURCE_GROUP_VALUE : TYPE_SELECT_OPTION;
    const fontScale = readerReadableFontScale(readerWindowMetrics().systemFontScale);
    const lineHeight = style.lineHeightFp ?? style.fontSizeFp * 1.5;
    if (!this.wrapsOptions()) return readerOverlayChoiceRowHeight(OPTION_H, lineHeight, fontScale);
    const width = Math.max(1, panelWidth - (appearance ? 26 : this.variant === 'sourceGroup' ? 30 : 22) -
      (selected && (appearance || this.menuHeaderHeight === 0) ? 21 : 0));
    const context = this.getUIContext();
    const text = context.getMeasureUtils().measureTextSize({ textContent: option, constraintWidth: width,
      fontSize: style.fontSizeFp, fontFamily: style.fontFamily, fontWeight: style.fontWeight,
      lineHeight: `${lineHeight}fp`, wordBreak: WordBreak.BREAK_WORD });
    const height = context.px2vp(Number(text.height));
    return Math.max(OPTION_H, Math.ceil((Number.isFinite(height) && height > 0 ? height : lineHeight * fontScale) + (appearance ? 12 : 20)));
  }

  private fillsMeasuredSourceGroupHeight(maximum: number): boolean {
    if (this.variant !== 'sourceGroup' || this.controlWidth <= 0) return false;
    if (this.menuHeaderHeight > 0) return Math.max(1, this.renderedOptions().length) * 44 + (this.menuFooterHeight || 0) + TOK_BORDER_W * 2 >= maximum;
    if (this.hosting === 'popup') return (this.renderedOptions().length + (this.renderedSelectedIndex() < 0 ? 1 : 0)) * 44 + TOK_BORDER_W * 2 >= maximum;
    // The selected row is always present, even if its value left the option list.
    let minimum = 44 + TOK_BORDER_W * 2;
    const selected = this.renderedValue();
    for (const option of this.renderedOptions()) {
      if (minimum >= maximum) return true;
      if (option !== selected) minimum += 44;
    }
    return minimum >= maximum;
  }
}
