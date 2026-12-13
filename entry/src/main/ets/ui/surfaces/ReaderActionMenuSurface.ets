import { PopupSurfaceSpec, resolvePopupSpec, ActionSheetSurfaceSpec, resolveActionSheetSpec, type ActionSheetSpecId } from './ReaderSurfaceSpecs';
import { readerReadableFontScale, readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerPressAnimation, readerPressOpacity, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerOverlayListHeight, readerOverlayViewport } from '../layout/ReaderOverlayGeometry';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_NATIVE_MATERIAL, READER_LAYOUT_SURFACE_HINT, ReaderLayoutOverlayRoot }
  from '../foundation/ReaderLayoutInvariantSignals';
import { readerNativeSurfaceOutline } from './ReaderSurfaceMaterial';
import type { ReaderRectVp } from '../foundation/ReaderWindowMetrics';
import type { LayoutInvariantSurfaceHint } from '../layout/LayoutInvariantTypes';

export type ReaderActionMenuVariant = 'menu' | ActionSheetSpecId;
export type ReaderActionTone = 'default' | 'danger';

export type ReaderActionMenuSpecId = 'reader-more-menu' | 'source-v9-more-menu';

/** Business identity, content and admission. Geometry and disabled treatment
 * belong to the finite menu specification, not individual callers. */
export class ReaderMenuActionView {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly symbol: Resource | undefined;
  readonly accessibilityLabel: string;
  readonly section: string;
  readonly secondary: string;
  readonly trailing: string;
  readonly tone: ReaderActionTone;
  readonly showChevron: boolean;
  readonly busy: boolean;
  constructor(
    id: string, label: string, enabled: boolean = true,
    symbol: Resource | undefined = undefined, accessibilityLabel: string = label,
    section: string = '', secondary: string = '', trailing: string = '',
    tone: ReaderActionTone = 'default', showChevron: boolean = false, busy: boolean = false,
  ) {
    this.id = id; this.label = label; this.enabled = enabled;
    this.symbol = symbol; this.accessibilityLabel = accessibilityLabel;
    this.section = section; this.secondary = secondary; this.trailing = trailing;
    this.tone = tone; this.showChevron = showChevron; this.busy = busy;
  }
}

/** One action renderer for anchored menus and action-sheet content. Platform
 * hosts keep their presentation lifecycle; finite registry variants own all
 * action layout and every physical callback reads live admission here. */
@Component
export struct ReaderActionMenuSurface {
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @State private pressedId: string = '';
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((id: string): void => {
    this.pressedId = id;
  });
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerAppForeground') @Watch('resetPress') private foreground: boolean = true;
  @Prop @Watch('resetPress') variant: ReaderActionMenuVariant = 'menu';
  @Prop specId: ReaderActionMenuSpecId = 'reader-more-menu';
  @Prop nativeId: string = '';
  @Prop auditAnchoredPopup: boolean = false;
  @Prop auditNativePopupBubble: boolean = false;
  @Prop auditPopupAnchor: ReaderRectVp | undefined = undefined;
  @Prop nativePopupMaterial: boolean = false;
  @Prop actionIdPrefix: string = '';
  @Prop scheme: string = 'auto';
  @Prop @Watch('resetPress') actions: ReaderMenuActionView[] = [];
  @Prop availableWidth: string | number = '100%';
  @Prop viewportHeight: number = -1;
  @Prop reduceMotion: boolean = false;
  onAction: (id: string) => void = (): void => {};

  private mounted: boolean = false;
  private readonly layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('action-menu');

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; this.resetPress(); }
  private resetPress(): void { this.rowPress.cancel(); }

  private motionReduced(): boolean { return this.reduceMotion || this.appReduceMotion; }

  private observePress(event: TouchEvent, id: string): void {
    this.rowPress.observe(event, id, this.mounted && this.foreground && this.action(id).enabled);
  }

  private pressed(id: string): boolean { return id.length > 0 && this.pressedId === id; }

  build() {
    if (this.variant === 'menu') {
      this.menuActions();
    } else {
      this.actionRows();
    }
  }

  private popupLayoutHint(): LayoutInvariantSurfaceHint | undefined {
    const anchor = this.auditPopupAnchor;
    if (this.layoutOverlay === undefined || !this.auditAnchoredPopup) return undefined;
    return { placement: 'anchor', dialog: true, nativeDismiss: true, contentMeasured: true,
      nativePopupBubble: this.auditNativePopupBubble,
      anchor: anchor === undefined ? undefined : { x: anchor.left, y: anchor.top, width: anchor.width, height: anchor.height } };
  }

  @Builder
  private menuActions() {
    Scroll() {
      Column() {
        ForEach(this.actions, (action: ReaderMenuActionView, index: number): void => {
          this.actionRow(action.id);
        }, (action: ReaderMenuActionView): string => action.id);
      }.width('100%').height(this.menuListHeight());
    }.width(this.menuWidth())
      .id(this.layoutOverlay?.id(this.nativeId) ?? this.nativeId)
      .customProperty(READER_LAYOUT_SURFACE_HINT, this.popupLayoutHint())
      .customProperty(READER_LAYOUT_NATIVE_MATERIAL, READER_LAYOUT_DEBUG_BUILD ? this.nativePopupMaterial : undefined)
      .outline(this.nativePopupMaterial ? readerNativeSurfaceOutline(this.effectiveScheme(), this.spec().borderRadius) : undefined)
      .height(this.menuHeight())
      .clip(true).scrollBar(BarState.Auto).align(Alignment.TopStart)
      .onScrollStart((): void => this.rowPress.cancel())
      .onAppear((): void => this.layoutOverlay?.mount(this.getUIContext(), this.nativeId))
      .onDisAppear((): void => this.layoutOverlay?.unmount());
  }

  @Builder
  private actionRow(id: string) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
    Stack({ alignContent: Alignment.TopStart }) {
      Row({ space: this.spec().actionIconSize > 0 ? this.spec().actionIconGap : 0 }) {
        if (this.spec().actionIconSize > 0 && this.action(id).symbol !== undefined) {
          if (this.action(id).busy) {
            LoadingProgress().width(this.spec().actionIconSize).height(this.spec().actionIconSize)
              .color(readerAppColor(this.spec().actionTextRole, this.effectiveScheme()))
              .enableLoading(this.foreground && !this.motionReduced()).accessibilityLevel('no');
          } else {
            ReaderSymbolIcon({
              symbol: this.action(id).symbol!,
              iconSize: this.spec().actionIconSize,
              iconColor: readerAppColor(this.spec().actionTextRole, this.effectiveScheme()),
            });
          }
        }
        Text(this.action(id).label)
          .fontFamily(this.spec().actionFontFamily).fontWeight(this.spec().actionFontWeight)
          .fontSize(this.spec().actionFontSize).lineHeight(`${this.spec().actionLineHeight}fp`).halfLeading(true)
          .fontColor(readerAppColor(this.spec().actionTextRole, this.effectiveScheme()))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(this.spec().actionIconSize > 0 ? 1 : undefined);
      }.width('100%').height(this.menuActionHeight())
        .padding({ left: this.spec().actionPaddingLeft, right: this.spec().actionPaddingRight });
      if (this.hasFollowingAction(id)) {
        Row().width(this.dividerWidth()).height(this.spec().dividerHeight)
          .backgroundColor(readerAppColor(this.spec().dividerRole, this.effectiveScheme()))
          .position({ x: this.spec().dividerInset, y: this.menuActionHeight() - this.spec().dividerHeight });
      }
    }.width('100%').height(this.menuActionHeight()).accessibilityLevel('no-hide-descendants');
    }
      .scale(readerPressScale(this.pressed(id), this.motionReduced()))
      .opacity(readerPressOpacity(this.pressed(id), this.motionReduced(), this.action(id).enabled || this.action(id).busy ? 1 : 0.45))
      .animation(readerPressAnimation(this.motionReduced()))
      .width('100%').height(this.menuActionHeight()).padding(0).borderRadius(0)
      .id(this.actionIdPrefix.length > 0 ? this.actionIdPrefix + id : this.nativeId.length > 0 ? this.nativeId + '-item-' + id : '')
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.effectiveScheme(), 0, 0,
        this.action(id).enabled, this.pressed(id), false))
      .onTouch((event: TouchEvent): void => this.observePress(event, id))
      .enabled(this.action(id).enabled)
      .accessibilityGroup(true)
      .accessibilityText(this.action(id).accessibilityLabel)
      .onClick((): void => this.commitAction(id));
  }

  @Builder
  private actionRows() {
    Column({ space: 0 }) {
      ForEach(this.actions, (action: ReaderMenuActionView, index: number): void => {
        this.row(action.id);
      }, (action: ReaderMenuActionView): string => action.id);
    }.width('100%');
  }

  @Builder
  private row(id: string) {
    Column({ space: 0 }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: this.actionSheetSpec().rowGap }) {
        if (this.action(id).symbol !== undefined) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: this.action(id).symbol!,
              iconSize: this.actionSheetSpec().iconSize,
              iconColor: readerAppColor('TOK_ON_PRIMARY', this.effectiveScheme()),
            });
          }.width(this.actionSheetSpec().iconContainer).height(this.actionSheetSpec().iconContainer)
            .backgroundColor(readerAppColor(this.action(id).tone === 'danger' ? 'TOK_DOWNLOAD_DANGER' : 'TOK_GREEN', this.effectiveScheme()))
            .borderRadius(this.actionSheetSpec().iconRadius);
        }
        Text(this.action(id).label).fontSize(this.actionSheetSpec().labelFontSize).lineHeight(`${this.actionSheetSpec().labelLineHeight}fp`).halfLeading(true)
          .fontFamily(this.actionSheetSpec().labelFontFamily).fontWeight(this.actionSheetSpec().labelFontWeight)
          .fontColor(this.color(this.action(id).tone === 'danger' ? 'danger' : 'ink'))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1);
        if ((!this.action(id).enabled && this.action(id).secondary.length > 0) || this.action(id).trailing.length > 0) {
          Column({ space: 1 }) {
            if (!this.action(id).enabled && this.action(id).secondary.length > 0) {
              Text(this.action(id).secondary).fontSize(this.actionSheetSpec().secondaryFontSize).lineHeight(`${this.actionSheetSpec().secondaryLineHeight}fp`)
                .fontFamily(this.actionSheetSpec().regularFontFamily).fontWeight(this.actionSheetSpec().regularFontWeight)
                .fontColor(this.color('muted')).textAlign(TextAlign.End)
                .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
            }
            if (this.action(id).trailing.length > 0) {
              Text(this.action(id).trailing).fontSize(this.actionSheetSpec().trailingFontSize).lineHeight(`${this.actionSheetSpec().trailingLineHeight}fp`)
                .fontFamily(this.actionSheetSpec().regularFontFamily).fontWeight(this.actionSheetSpec().regularFontWeight)
                .fontColor(this.color('muted')).textAlign(TextAlign.End)
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
            }
          }.alignItems(HorizontalAlign.End).constraintSize({ maxWidth: '42%' }).flexShrink(1);
        }
        if (this.action(id).showChevron) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('chevronRight'),
            iconSize: this.actionSheetSpec().chevronSize,
            iconColor: this.color('muted'),
          });
        }
      }.width('100%').constraintSize({ minHeight: readerScaledControlHeight(this.actionSheetSpec().rowHeight,
        this.actionSheetSpec().labelLineHeight, this.fontScale()) })
        .padding({ left: this.actionSheetSpec().rowInsetLeft, right: this.actionSheetSpec().rowInsetRight,
          top: this.actionSheetSpec().rowPaddingY, bottom: this.actionSheetSpec().rowPaddingY });
      }
        .scale(readerPressScale(this.pressed(id), this.motionReduced()))
        .opacity(readerPressOpacity(this.pressed(id), this.motionReduced(), this.action(id).enabled ? 1 : 0.45))
        .animation(readerPressAnimation(this.motionReduced()))
        .id(this.actionIdPrefix.length > 0 ? this.actionIdPrefix + id : '').width('100%').padding(0)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.effectiveScheme(), 0, 0,
          this.action(id).enabled, this.pressed(id), false))
        .onTouch((event: TouchEvent): void => this.observePress(event, id))
        .enabled(this.action(id).enabled)
        .accessibilityGroup(true).accessibilityText(this.accessibilityLabel(this.action(id))).onClick((): void => this.commitAction(id));
      if (this.hasFollowingAction(id)) {
        Row().width(`calc(100% - ${this.actionSheetSpec().dividerInset}vp)`).height(this.actionSheetSpec().dividerHeight)
          .backgroundColor(readerAppColor(this.actionSheetSpec().lineRole, this.effectiveScheme()))
          .margin({ left: this.actionSheetSpec().dividerInset });
      }
    }.width('100%');
  }

  private hasFollowingAction(id: string): boolean {
    const index = this.actions.findIndex((action: ReaderMenuActionView): boolean => action.id === id);
    return index >= 0 && index < this.actions.length - 1;
  }

  private actionSheetSpec(): ActionSheetSurfaceSpec {
    return resolveActionSheetSpec(this.variant === 'bookshelf' ? 'bookshelf' : this.variant === 'quick' ? 'quick' : 'grouped');
  }

  private spec(): PopupSurfaceSpec { return resolvePopupSpec(this.specId); }

  private menuActionHeight(): number {
    const spec = this.spec();
    return readerScaledControlHeight(spec.actionHeight, spec.actionLineHeight, this.fontScale());
  }

  private menuListHeight(): number {
    // Menu dividers are drawn at the bottom of their rows.
    return readerOverlayListHeight(0, this.menuActionHeight(), this.actions.length, 0, 0, 0, 0, 0);
  }

  private menuHeight(): number {
    this.readerWindowMetricsRevision;
    const available = readerOverlayViewport(readerWindowMetrics()).height;
    return Math.min(this.menuListHeight(), this.viewportHeight >= 0 ? Math.min(available, this.viewportHeight) : available);
  }

  private menuWidth(): string | number {
    this.readerWindowMetricsRevision;
    return typeof this.availableWidth === 'number' ?
      Math.min(this.availableWidth, readerOverlayViewport(readerWindowMetrics()).width) : this.availableWidth;
  }

  private fontScale(): number {
    if (this.readerWindowMetricsRevision < 0) return 1;
    return readerReadableFontScale(readerWindowMetrics().systemFontScale);
  }

  private action(id: string): ReaderMenuActionView {
    return this.actions.find((action: ReaderMenuActionView): boolean => action.id === id) ??
      new ReaderMenuActionView(id, '', false);
  }

  private dividerWidth(): string | number {
    const width = this.menuWidth();
    return typeof width === 'number' ?
      Math.max(0, width - this.spec().dividerInset * 2) :
      `calc(100% - ${this.spec().dividerInset * 2}vp)`;
  }

  private effectiveScheme(): string { return this.scheme === 'auto' ? this.appThemeScheme : this.scheme; }

  private color(role: 'ink' | 'muted' | 'danger'): string {
    const spec = this.actionSheetSpec();
    return readerAppColor(role === 'ink' ? spec.inkRole : role === 'muted' ? spec.mutedRole : spec.dangerRole,
      this.effectiveScheme());
  }

  private accessibilityLabel(action: ReaderMenuActionView): string {
    const state = action.enabled ? '' : '，当前不可用';
    const detail = action.secondary.length > 0 ? `，${action.secondary}` : '';
    const trailing = action.trailing.length > 0 ? `，${action.trailing}` : '';
    return `${action.label}${detail}${trailing}${state}`;
  }

  private commitAction(id: string): void {
    if (this.mounted && this.action(id).enabled) this.onAction(id);
  }
}
