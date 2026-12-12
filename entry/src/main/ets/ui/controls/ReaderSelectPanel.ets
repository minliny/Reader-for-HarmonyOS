import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { FrameCallback } from '@kit.ArkUI';
import { ReaderPostLayoutFrame } from '../layout/ReaderPostLayoutFrame';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { ReaderChoiceRow } from './ReaderChoiceRow';
import { registerReaderFonts } from '../foundation/ReaderFonts';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { READER_LAYOUT_SURFACE_HINT, ReaderLayoutOverlayRoot }
  from '../foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantRect, LayoutInvariantSurfaceHint } from '../layout/LayoutInvariantTypes';
import { ReaderInsetsVp, ReaderRectVp, readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../foundation/ReaderWindowMetrics';
import { readerOverlayChoiceRowHeight, readerOverlayListHeight, readerOverlayViewport }
  from '../layout/ReaderOverlayGeometry';
import { readerReadableFontScale } from '../foundation/ReaderSurfaceResolvers';
import { ReaderSelectMenuKind, readerSelectMenuWidth } from '../foundation/ReaderSelectGeometry';
import {
  TOK_BORDER_W,
  TOK_SPACE_CONTROL_INLINE,
} from '../foundation/ReaderTokens';
import { motionAnimateParam, motionSpecGet } from '../foundation/MotionSpec';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../foundation/ReaderMotionPolicy';
import type { ReaderSelectVariant } from './ReaderSelect';
import {
  TYPE_SELECT_DEFAULT_VALUE,
  TYPE_SELECT_OPTION,
  TYPE_SELECT_VALUE_SELECTED,
} from '../foundation/ReaderTypography';
import { diffKeyedList } from '../foundation/ReaderKeyedListDiff';
import { ReaderArrayDataSource } from '../foundation/ReaderKeyedListDiffArkUI';
import { READER_EFFECT_SYS_OPTIONS, readerFrostedSheetMaterial, readerFrostedSurfaceElevation,
  readerSurfaceElevation, readerSurfaceLayerSpec } from '../surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, readerCustomSurfacePaint, readerNativeSurfaceOutline } from '../surfaces/ReaderSurfaceMaterial';

// 展开下拉面板 — popup 托管选项，选项左对齐 px10, 对齐 motion 1506:8807。
const OPTION_H = 44;
const SELECT_PAD = TOK_SPACE_CONTROL_INLINE; // 10
const CHEVRON_GAP = 8;
const CHEVRON_W = 12;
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

class ReaderSelectOptionDataSource extends ReaderArrayDataSource<ReaderSelectOptionItem> {
  private revisions: Map<string, number> = new Map<string, number>();

  renderKeyFor(item: ReaderSelectOptionItem): string {
    return `${item.key}#${this.revisions.get(item.key) ?? 0}`;
  }

  replace(next: ReaderSelectOptionItem[]): void {
    if (this.rows.length === next.length &&
      this.rows.every((item: ReaderSelectOptionItem, i: number): boolean =>
        item.key === next[i].key && item.option === next[i].option &&
        item.index === next[i].index && item.showDivider === next[i].showDivider)) {
      return;
    }
    const prevByKey = new Map<string, ReaderSelectOptionItem>();
    const oldKeys: string[] = [];
    for (const item of this.rows) {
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
    this.rows = next;
    this.notifyDiff(ops);
  }
}

export function readerSelectPanelRadius(_variant: ReaderSelectVariant): number {
  return 14;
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
  @Prop @Watch('onGeometryChanged') x: number = 0;
  @Prop y: number = 0;
  @Prop @Watch('onGeometryChanged') variant: ReaderSelectVariant = 'default';
  @Prop @Watch('onReduceMotionChanged') reduceMotion: boolean = false;
  @Prop @Watch('onClosingChanged') closing: boolean = false;
  @Prop @Watch('onIdentityChanged') selectionId: string = '';
  @Prop hostOwnsNativeMaterial: boolean = false;
  @Prop @Watch('onGeometryChanged') controlWidth: number = 0;
  @Prop @Watch('onGeometryChanged') hostTopVp: number = 0;
  @Prop @Watch('onGeometryChanged') hostLeftVp: number = 0;
  @Prop @Watch('onGeometryChanged') hostRightVp: number = -1;
  @Prop @Watch('onGeometryChanged') hostBottomVp: number = -1;
  @Prop @Watch('onGeometryChanged') menuKind: ReaderSelectMenuKind = 'standard';
  @Prop focusIdPrefix: string = '';
  @Prop nativeAnchorId: string = '';
  @Prop auditPopupAnchor: ReaderRectVp | undefined = undefined;
  // Production callers commit the immutable choice now; finish only unmounts.
  onCommit: ((option: string, identity: string, index?: number) => void) | undefined = undefined;
  inputCurrent: (() => boolean) | undefined = undefined;
  optionTextLayoutOptions: ((option: string, identity: string) => TextOptions | undefined) | undefined = undefined;
  onOptionsScrollStop: ((identity: string) => void) | undefined = undefined;
  onDismiss: (identity: string) => void = (_identity: string): void => {};
  @State private expandedHeight: number = OPTION_H;
  @State private panelOpacity: number = 1;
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
  private entryPending: boolean = false;
  private closingValue: string = '';
  private closingOptions: string[] = [];
  private closingSelectedIndex: number = -1;
  private closeFinish: (() => void) | undefined = undefined;
  private closeFailsafeTimer: number = -1;

  private clearCloseFailsafe(): void {
    if (this.closeFailsafeTimer >= 0) {
      clearTimeout(this.closeFailsafeTimer);
      this.closeFailsafeTimer = -1;
    }
  }

  private renderedValue(): string {
    if (this.closeInFlight) return this.closingValue;
    if (this.value.length > 0) return this.value;
    if (this.selectedIndex >= 0 && this.selectedIndex < this.options.length) {
      return this.options[this.selectedIndex];
    }
    return this.options[0] ?? '';
  }
  private renderedOptions(): string[] { return this.closeInFlight ? this.closingOptions : this.options; }
  private renderedSelectedIndex(): number {
    if (this.closeInFlight) return this.closingSelectedIndex;
    const activeValue = this.renderedValue();
    return this.options[this.selectedIndex] === activeValue ? this.selectedIndex : this.options.indexOf(activeValue);
  }

  aboutToAppear(): void {
    this.mounted = true;
    this.generation += 1;
    this.closeFinish = undefined;
    registerReaderFonts(this.getUIContext().getFont());
    this.syncOptionDataSource();
    this.prepareExpansion();
  }

  private prepareExpansion(): void {
    this.entryPending = true;
    this.panelOpacity = this.reduceMotion ? 0 : 1;
    this.expandedHeight = this.reduceMotion ? this.fullPanelHeight() : OPTION_H;
    this.chevronAngle = this.reduceMotion ? -180 : 0;
  }

  private syncOptionDataSource(): void {
    this.optionsRevision += 1;
    const raw = this.renderedOptions();
    const selectedIdx = this.renderedSelectedIndex();
    const items: ReaderSelectOptionItem[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      if (i === selectedIdx) continue;
      const option = raw[i];
      items.push({
        option,
        index: i,
        key: `ropt-${i}-${option}`,
        showDivider: items.length > 0,
      });
    }
    this.optionDataSource.replace(items);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.generation += 1;
    this.clearCloseFailsafe();
    this.closeInFlight = false;
    this.closeFinish = undefined;
  }

  private onIdentityChanged(): void {
    this.generation += 1;
    this.clearCloseFailsafe();
    this.closeInFlight = false;
    this.closeFinish = undefined;
    this.syncOptionDataSource();
    if (this.mounted) {
      this.prepareExpansion();
      this.expandPanel();
    }
  }

  private onReduceMotionChanged(): void {
    if (!this.mounted) return;
    if (this.closeInFlight) {
      if (this.reduceMotion) this.fadePanelOut(++this.generation, true);
      return;
    }
    this.entryPending = false;
    this.expandedHeight = this.fullPanelHeight();
    this.chevronAngle = -180;
    this.panelOpacity = 1;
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
      try {
        this.getUIContext().postFrameCallback(new ReaderSelectParentFrame((): void => this.finishCollapse(generation)));
        return;
      } catch (_) { /* Detached UIContext finishes collapse directly below. */ }
    }
    this.clearCloseFailsafe();
    this.closeInFlight = false;
    const finish = this.closeFinish;
    this.closeFinish = undefined;
    finish?.();
  }

  private onGeometryChanged(): void {
    if (this.mounted && !this.closeInFlight) {
      this.syncOptionDataSource();
      this.invalidateOptionHeights();
      this.refreshPanelHeight();
    }
  }

  private recordOptionHeight(option: string, selected: boolean, height: number): void {
    if (!this.mounted || this.closeInFlight || !Number.isFinite(height) || height <= 0) return;
    this.invalidateOptionHeights();
    const key = `${this.variant}:${selected}:${option}`;
    if (Math.abs((this.optionHeights.get(key) ?? 0) - height) < .1) return;
    this.optionHeights.set(key, height);
    this.measuredHeightRevision += 1;
    this.refreshPanelHeight();
  }

  private optionHeightHandler(option: string, selected: boolean): (height: number) => void {
    const generation = this.generation;
    const identity = this.optionMeasurementIdentity();
    return (height: number): void => {
      if (generation === this.generation && identity === this.optionMeasurementIdentity())
        this.recordOptionHeight(option, selected, height);
    };
  }

  private optionMeasurementIdentity(): string {
    this.readerWindowMetricsRevision;
    const metrics = readerWindowMetrics();
    const inputs = JSON.stringify([this.selectionId, this.variant, this.controlWidth, this.menuKind,
      this.renderedValue(), this.optionsRevision, this.renderedOptions().length,
      this.renderedSelectedIndex(),
      this.hostLeftVp, this.hostRightVp, metrics.windowRect.width,
      readerInteractiveSafeLeft(metrics), readerInteractiveSafeRight(metrics), metrics.systemFontScale, metrics.densityPixels, 0]);
    if (inputs !== this.optionLayoutInputs) {
      this.optionLayoutInputs = inputs;
      this.optionLayoutIdentity = JSON.stringify([inputs, this.resolvedWidth()]);
    }
    return this.optionLayoutIdentity;
  }

  private invalidateOptionHeights(): void {
    const identity = this.optionMeasurementIdentity();
    if (identity === this.optionHeightsLayoutIdentity) return;
    this.optionHeights.clear();
    this.optionHeightsLayoutIdentity = identity;
  }

  private panelHeight(): number {
    return Math.min(this.expandedHeight, this.panelViewport().height);
  }

  build() {
    this.panelBody();
  }

  private panelMaterial(): ReaderCustomSurfacePaint {
    if (this.hostOwnsNativeMaterial) {
      return { role: 'popoverMenu', frosted: false, performanceMode: false };
    }
    return readerCustomSurfacePaint('popoverMenu', this.appearancePreferences);
  }

  private panelLayoutHint(): LayoutInvariantSurfaceHint | undefined {
    if (this.layoutOverlay === undefined) return undefined;
    const source = this.auditPopupAnchor;
    const anchor: LayoutInvariantRect | undefined = source === undefined ? undefined :
      { x: source.left, y: source.top, width: source.width, height: source.height };
    return { placement: 'anchor', dialog: true, nativeDismiss: true, contentMeasured: true, anchor };
  }

  @Builder
  private panelBody() {
    this.panelSurface();
  }

  @Builder
  private panelSurface() {
    Column({ space: 0 }) {
      Column({ space: 0 }) {
        List({ space: 0 }) {
          this.optionContent();
        }.width('100%').layoutWeight(1).scrollBar(BarState.Auto)
          .onScrollStop(this.onOptionsScrollStop === undefined ? (): void => {} : this.optionsScrollStopAction());
      }
      .width('100%')
      .height('100%')
      .backgroundColor(this.hostOwnsNativeMaterial || this.panelMaterial().frosted ?
        Color.Transparent : this.panelBackgroundColor())
      .backgroundEffect(!this.hostOwnsNativeMaterial && this.panelMaterial().frosted ?
        readerFrostedSheetMaterial(this.appThemeScheme) : undefined, READER_EFFECT_SYS_OPTIONS)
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
    .outline(this.hostOwnsNativeMaterial ? readerNativeSurfaceOutline(this.appThemeScheme, this.panelRadius()) : undefined)
    .opacity(this.panelOpacity)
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
    return readerSurfaceElevation('popover', this.appThemeScheme);
  }

  @Builder
  private optionContent() {
    ListItem() { this.selectedRow(); }
    LazyForEach(this.optionDataSource, (item: ReaderSelectOptionItem) => {
      ListItem() {
        this.optionRow(item.option, item.index, item.showDivider);
      }
    }, (item: ReaderSelectOptionItem): string => this.optionDataSource.renderKeyFor(item));
  }

  @Builder
  private selectedRow() {
    ReaderChoiceRow({
      specId: 'default-selected',
      reduceMotion: this.reduceMotion,
      label: this.renderedValue(), selected: true, scheme: this.appThemeScheme,
      chevronAngle: this.chevronAngle,
      hideIcon: false,
      actionEnabled: true,
      wrapLabel: true,
      focusId: this.optionFocusId('selected'),
      onHeightChange: this.optionHeightHandler(this.renderedValue(), true),
      onChoose: (option: string): void => this.selectAndCollapse(option, this.renderedSelectedIndex()),
    });
  }

  @Builder
  private optionRow(opt: string, index: number = -1, showDivider: boolean = false) {
    ReaderChoiceRow({
      specId: 'default-option',
      reduceMotion: this.reduceMotion,
      label: opt, scheme: this.appThemeScheme, actionEnabled: true,
      showDivider,
      textLayoutOptions: this.optionTextLayoutOptions?.(opt, this.selectionId),
      wrapLabel: true,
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
    const ctx = this.getUIContext();
    const utils = ctx.getMeasureUtils();
    let maxPx = 0;
    const texts: string[] = [this.renderedValue(), ...this.renderedOptions()];
    for (let i = 0; i < texts.length; i++) {
      const w = utils.measureText({
        textContent: texts[i],
        fontSize: TYPE_SELECT_DEFAULT_VALUE.fontSizeFp,
        fontFamily: TYPE_SELECT_DEFAULT_VALUE.fontFamily,
        fontWeight: TYPE_SELECT_DEFAULT_VALUE.fontWeight,
      });
      if (w > maxPx) {
        maxPx = w;
      }
    }
    const contentWidth = Math.ceil(ctx.px2vp(maxPx)) + SELECT_CHROME + TOK_BORDER_W * 2;
    const base = this.hostRightVp >= 0 ? this.hostRightVp - this.hostLeftVp : readerWindowMetrics().windowRect.width;
    return readerSelectMenuWidth(contentWidth, base, viewport.width, this.menuKind);
  }

  private panelViewport(): ReaderRectVp {
    this.readerWindowMetricsRevision;
    const window = readerOverlayViewport(readerWindowMetrics(), undefined, new ReaderInsetsVp(8, 0, 8, 0));
    const left = this.hostRightVp >= 0 ? this.hostLeftVp : 0;
    const width = this.hostRightVp >= 0 ? Math.max(0, this.hostRightVp - left) : window.width;
    const top = this.hostBottomVp >= 0 ? this.hostTopVp : 0;
    const height = this.hostBottomVp >= 0 ? Math.max(0, this.hostBottomVp - top) : window.height;
    return new ReaderRectVp(left, top, width, height);
  }

  private panelBackgroundColor(): ResourceColor {
    return readerSurfaceLayerSpec('modalSheet', this.appThemeScheme, 'solid').fill;
  }

  private panelBorderColor(): ResourceColor {
    return readerSurfaceLayerSpec('modalSheet', this.appThemeScheme, this.panelMaterial().frosted ? 'frosted' : 'solid').outline;
  }

  private refreshPanelHeight(): void {
    // A first row measurement can arrive before the entry frame. Keep the
    // collapsed height until then and resolve the latest measurements in it.
    if (!this.entryPending || this.reduceMotion) this.expandedHeight = this.fullPanelHeight();
  }

  private expandPanel(): void {
    if (!this.mounted || this.closeInFlight) return;
    if (this.closing) { this.onClosingChanged(); return; }
    if (!this.entryPending) return;
    const generation = this.generation;
    const reveal = (): void => {
      this.entryPending = false;
      if (!this.reduceMotion) {
        this.expandedHeight = this.fullPanelHeight();
        this.chevronAngle = -180;
      }
      this.panelOpacity = 1;
    };
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.mounted || this.closeInFlight || !this.entryPending || generation !== this.generation) return;
        try {
          context.animateTo(readerMotionAnimateParam('dropdown.menu.expand', this.reduceMotion), reveal);
        } catch (_) { reveal(); }
      }));
    } catch (_) { reveal(); }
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
      commit(option, identity, index);
    });
  }

  private collapsePanel(onFinish: () => void, onCommit?: () => void, deferParent: boolean = false): void {
    if (!this.mounted || this.closeInFlight) {
      return;
    }
    this.closingValue = this.value;
    this.closingOptions = this.options.slice();
    this.closingSelectedIndex = this.renderedSelectedIndex();
    this.closeInFlight = true;
    this.closeFinish = onFinish;
    this.syncOptionDataSource();
    const generation = ++this.generation;
    this.clearCloseFailsafe();
    const collapseMs = motionSpecGet('dropdown.menu.collapse')?.durationMs ?? 120;
    const watchdogMs = Math.max(collapseMs * 3, collapseMs + 120);
    this.closeFailsafeTimer = setTimeout((): void => {
      this.finishCollapse(generation, deferParent);
    }, watchdogMs);
    let commitError: Error | undefined = undefined;
    if (onCommit !== undefined) {
      try {
        onCommit();
      } catch (error) {
        commitError = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (!this.mounted || generation !== this.generation) {
      if (!this.mounted) {
        this.clearCloseFailsafe();
        this.closeInFlight = false;
        this.closeFinish = undefined;
      }
      if (commitError !== undefined) throw commitError;
      return;
    }
    if (this.reduceMotion) {
      this.fadePanelOut(generation, deferParent);
      if (commitError !== undefined) throw commitError;
      return;
    }
    try {
      this.getUIContext().animateTo(
        motionAnimateParam('dropdown.menu.collapse', (): void => {
          this.finishCollapse(generation);
        }),
        (): void => {
          this.expandedHeight = OPTION_H;
          this.chevronAngle = 0;
        },
      );
    } catch (_) {
      this.finishCollapse(generation);
    }
    if (commitError !== undefined) throw commitError;
  }

  private fullPanelHeight(): number {
      this.measuredHeightRevision;
      const maximum = Math.min(330, this.panelViewport().height);
      const border = this.hostOwnsNativeMaterial ? 0 : TOK_BORDER_W;
      let height = readerOverlayListHeight(0, 0, 0, 0, 0, 0, border, 0);
      if (height >= maximum) return maximum;
      const width = this.resolvedWidth();
      const selected = this.renderedValue();
      const selectedIndex = this.renderedSelectedIndex();
      // The identity includes the complete option list. Resolve it once per
      // panel height, since native row measurement can run this for every row.
      const heights = this.optionHeightsLayoutIdentity === this.optionMeasurementIdentity() ? this.optionHeights : undefined;
      height += heights?.get(`${this.variant}:true:${selected}`) ?? this.optionHeightEstimate(selected, true, width);
      const options = this.renderedOptions();
      for (let i = 0; i < options.length; i++) {
        if (height >= maximum) return maximum;
        const option = options[i];
        if (i !== selectedIndex) {
          height += heights?.get(`${this.variant}:false:${option}`) ??
            this.optionHeightEstimate(option, false, width);
        }
      }
      return Math.min(height, maximum);
  }

  private optionHeightEstimate(option: string, selected: boolean, panelWidth: number): number {
    const style = selected ? TYPE_SELECT_VALUE_SELECTED : TYPE_SELECT_OPTION;
    const fontScale = readerReadableFontScale(readerWindowMetrics().systemFontScale);
    const lineHeight = style.lineHeightFp ?? style.fontSizeFp * 1.5;
    const width = Math.max(1, panelWidth - 22 - (selected ? 21 : 0));
    const context = this.getUIContext();
    const text = context.getMeasureUtils().measureTextSize({ textContent: option, constraintWidth: width,
      fontSize: style.fontSizeFp, fontFamily: style.fontFamily, fontWeight: style.fontWeight,
      lineHeight: `${lineHeight}fp`, wordBreak: WordBreak.BREAK_WORD });
    const height = context.px2vp(Number(text.height));
    return Math.max(OPTION_H, Math.ceil((Number.isFinite(height) && height > 0 ? height : lineHeight * fontScale) + 20));
  }
}
