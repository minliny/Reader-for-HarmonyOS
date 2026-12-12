import { ReaderButtonLayout, ReaderButtonMatrixPaint, ReaderButtonMatrixSize, ReaderButtonSize, ReaderButtonSpecId, ReaderButtonVariant,
  READER_DIALOG_FORM_ACTION_SIZE, resolveReaderButtonMatrixPaint, resolveReaderButtonMatrixSize, resolveReaderButtonSpec } from './ReaderControlSpecs';
import { readerSearchHistoryControlHeight,
  SEARCH_CONTROL_MIN_TARGET, SEARCH_HISTORY_GAP } from '../foundation/ReaderSearchControlGeometry';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { TOK_BORDER_W, TOK_SPACE_XS } from '../foundation/ReaderTokens';
import { readerExpandedVerticalTouchBounds, readerReadableFontScale, readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { TYPE_APP_COMPACT_PRIMARY_ACTION, TYPE_APP_SEGMENT_LABEL } from '../foundation/ReaderTypography';
import { READER_LAYOUT_INVARIANT_PROPERTY } from '../foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../layout/LayoutInvariantEvaluator';

/** Shared action presentation. Admission and business work stay at the owner;
 * ArkUI owns pointer release/cancel and pressed state. A retained intent must
 * delegate to current parent state, or use a bounded parent identity key. */
class ReaderButtonLabelModifier implements AttributeModifier<TextAttribute> {
  private id: ReaderButtonSpecId;
  private primary: boolean;
  private scheme: string;
  private fontScale: number;
  constructor(id: ReaderButtonSpecId, primary: boolean, scheme: string, fontScale: number = 1) {
    this.id = id;
    this.primary = primary;
    this.scheme = scheme;
    this.fontScale = fontScale;
  }
  applyNormalAttribute(instance: TextAttribute): void {
    const spec = resolveReaderButtonSpec(this.id);
    const text = spec.text;
    if (text.fontFamily !== undefined) instance.fontFamily(text.fontFamily);
    const weight = this.primary ? (spec.selectedWeight ?? text.fontWeight) : text.fontWeight;
    if (weight !== undefined) instance.fontWeight(weight);
    instance.fontSize(text.fontSizeFp);
    if (this.id.startsWith('search-') || this.id.startsWith('source-management-') ||
      this.id === 'source-tools-action' || this.id === 'source-tools-compact') {
      instance.minFontScale(Math.min(1, this.fontScale));
      instance.maxFontScale(Math.max(1, this.fontScale));
    }
    if (text.lineHeightFp !== undefined) instance.lineHeight(`${text.lineHeightFp}fp`);
    // Split the line leading above/below the CJK glyphs inside compact actions.
    if (spec.leadingSlot || this.id === 'search-history-keyword') {
      instance.halfLeading(true);
      if (text.lineHeightFp === undefined) instance.lineHeight(`${Math.round(text.fontSizeFp * 1.5)}fp`);
    }
    if (text.letterSpacingFp !== undefined) instance.letterSpacing(text.letterSpacingFp);
    instance.fontColor(readerAppColor(this.primary ? spec.primaryText : spec.secondaryText, this.scheme));
    if (spec.centerText) instance.textAlign(TextAlign.Center);
    if (spec.maxLines > 0) instance.maxLines(spec.maxLines);
    if (spec.textEllipsis) instance.textOverflow({ overflow: TextOverflow.Ellipsis });
  }
}
class ReaderButtonFrameModifier implements AttributeModifier<CommonAttribute> {
  private id: ReaderButtonSpecId;
  private primary: boolean;
  private enabled: boolean;
  private layout: ReaderButtonLayout;
  private scheme: string;
  private fontScale: number;
  private busy: boolean;
  private availableWidth: number;
  private selectionSemantic: boolean;
  constructor(id: ReaderButtonSpecId, primary: boolean, enabled: boolean, layout: ReaderButtonLayout, scheme: string, busy: boolean = false, availableWidth: number = 0, fontScale: number = 1, selectionSemantic: boolean = false) {
    this.id = id;
    this.primary = primary;
    this.enabled = enabled;
    this.layout = layout;
    this.scheme = scheme;
    this.fontScale = fontScale;
    this.busy = busy;
    this.availableWidth = availableWidth;
    this.selectionSemantic = selectionSemantic;
  }
  applyNormalAttribute(instance: CommonAttribute): void {
    const spec = resolveReaderButtonSpec(this.id);
    const lineHeight = spec.text.lineHeightFp ?? spec.text.fontSizeFp * 1.5;
    if (this.layout === 'equal') instance.layoutWeight(1);
    if (this.layout === 'full') instance.width('100%');
    if (spec.height !== undefined) instance.height(readerScaledControlHeight(spec.height, lineHeight, this.fontScale));
    if (spec.fixedWidth > 0) {
      const width = spec.scaleWidth ? spec.fixedWidth * this.fontScale : spec.fixedWidth;
      instance.width(spec.responsiveStatusWidth ? width * Math.min(1, Math.max(0, this.availableWidth - TOK_SPACE_XS * 4) / 318) : width);
    }
    if (spec.minWidth !== undefined || spec.minHeight !== undefined) instance.constraintSize({
      minWidth: spec.minWidth, minHeight: spec.minHeight === undefined ? undefined :
        readerScaledControlHeight(spec.minHeight, lineHeight, this.fontScale) });
    if (spec.maxWidthKind === 'scope') instance.constraintSize({ maxWidth: 160 });
    else if (spec.maxWidthKind === 'history') instance.constraintSize({ maxWidth: this.availableWidth > 0 ? Math.max(0, this.availableWidth - TOK_SPACE_XS) : '100%' });
    if (spec.outerMargin !== undefined) instance.margin(spec.outerMargin);
    if (spec.allPadding !== undefined) instance.padding(spec.allPadding);
    else if (spec.verticalOnlyPadding) instance.padding({ top: spec.verticalPadding, bottom: spec.verticalPadding });
    else if (spec.verticalPadding > 0) instance.padding({ left: spec.horizontalPadding, right: spec.horizontalPadding, top: spec.verticalPadding, bottom: spec.verticalPadding });
    else if (spec.horizontalPadding > 0) instance.padding({ left: spec.horizontalPadding, right: spec.horizontalPadding });
    if (spec.hasBorder && (!this.primary || spec.primaryHasBorder)) instance.border({ width: TOK_BORDER_W, color: readerAppColor(this.primary ? spec.primaryBorder : spec.secondaryBorder, this.scheme) });
    const disabledOpacity = this.primary ? (spec.primaryDisabledOpacity ?? spec.disabledOpacity) : spec.disabledOpacity;
    const effectiveOpacity = !this.enabled && disabledOpacity < 1 ? disabledOpacity :
      (this.busy && spec.busyOpacity < 1 ? spec.busyOpacity : 1);
    if (effectiveOpacity < 1 || disabledOpacity < 1 || spec.busyOpacity < 1) instance.opacity(effectiveOpacity);
    if (spec.responseOffset !== undefined) instance.responseRegion({ x: 0, y: spec.responseOffset,
      width: '100%', height: Math.max(44, readerScaledControlHeight(spec.responseHeight, lineHeight, this.fontScale)) });
    if (spec.hasSurface) this.feedback().applyNormalAttribute(instance);
    else if (spec.outerRadius) instance.borderRadius(spec.radius);
    if (this.selectionSemantic) instance.accessibilityRole(AccessibilityRoleType.RADIO).accessibilitySelected(this.primary);
  }
  applyPressedAttribute(instance: CommonAttribute): void { this.applyNormalAttribute(instance); if (resolveReaderButtonSpec(this.id).hasSurface) this.feedback().applyPressedAttribute(instance); }
  applyDisabledAttribute(instance: CommonAttribute): void { this.applyNormalAttribute(instance); if (resolveReaderButtonSpec(this.id).hasSurface) this.feedback().applyDisabledAttribute(instance); }
  private feedback(): ReaderPressFeedback {
    const spec = resolveReaderButtonSpec(this.id);
    return new ReaderPressFeedback(readerAppColor(this.primary ? spec.primarySurface : spec.secondarySurface, this.scheme),
      this.scheme, spec.radius, spec.radius, this.enabled);
  }
}
// Compact capsules keep their painted frame inside the separate 44vp target.
// Their Text receives one combined modifier; ordinary actions put their frame
// on the native Button and keep only the label recipe on the child Text.
class ReaderButtonTextModifier implements AttributeModifier<TextAttribute> {
  private id: ReaderButtonSpecId;
  private primary: boolean;
  private enabled: boolean;
  private layout: ReaderButtonLayout;
  private scheme: string;
  private fontScale: number;
  private busy: boolean;
  private availableWidth: number;
  private pressed: boolean;
  constructor(id: ReaderButtonSpecId, primary: boolean, enabled: boolean, layout: ReaderButtonLayout, scheme: string,
    busy: boolean = false, availableWidth: number = 0, fontScale: number = 1, pressed: boolean = false) {
    this.id = id;
    this.primary = primary;
    this.enabled = enabled;
    this.layout = layout;
    this.scheme = scheme;
    this.fontScale = fontScale;
    this.busy = busy;
    this.availableWidth = availableWidth;
    this.pressed = pressed;
  }
  applyNormalAttribute(instance: TextAttribute): void {
    new ReaderButtonLabelModifier(this.id, this.primary, this.scheme, this.fontScale).applyNormalAttribute(instance);
    const frame = new ReaderButtonFrameModifier(this.id, this.primary, this.enabled, this.layout, this.scheme, this.busy,
      this.availableWidth, this.fontScale);
    if (this.enabled && this.pressed) frame.applyPressedAttribute(instance);
    else frame.applyNormalAttribute(instance);
    if (this.id === 'search-history-keyword') instance.align(Alignment.Center);
  }
  applyPressedAttribute(instance: TextAttribute): void {
    new ReaderButtonLabelModifier(this.id, this.primary, this.scheme, this.fontScale).applyNormalAttribute(instance);
    new ReaderButtonFrameModifier(this.id, this.primary, this.enabled, this.layout, this.scheme, this.busy, this.availableWidth, this.fontScale).applyPressedAttribute(instance);
  }
  applyDisabledAttribute(instance: TextAttribute): void { this.applyNormalAttribute(instance); }
}
/** Native Button keeps its default semantics until a caller declares a choice. */
class ReaderButtonSelectionModifier implements AttributeModifier<CommonAttribute> {
  private choice: boolean;
  private selected: boolean;
  constructor(choice: boolean, selected: boolean) {
    this.choice = choice;
    this.selected = selected;
  }
  applyNormalAttribute(instance: CommonAttribute): void {
    if (this.choice) instance.accessibilityRole(AccessibilityRoleType.RADIO).accessibilitySelected(this.selected);
  }
}
@Component
export struct ReaderButton {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop scheme: string = 'auto';
  @Prop specId: ReaderButtonSpecId = 'source-action';
  @Prop label: string = '';
  @Prop variant: ReaderButtonVariant | undefined = undefined;
  @Prop visualSize: ReaderButtonSize = 'medium';
  @Prop primary: boolean = false;
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  @Prop layout: ReaderButtonLayout = 'intrinsic';
  @Prop isBusy: boolean = false;
  // Available width remains an input for the variants that author a width cap.
  // Source management reserves its scaled status widths in the parent layout.
  @Prop availableWidth: number = 0;
  @Prop controlWidth: number = 0;
  /** An optional compact matrix slot with a centered 44vp minimum touch region. */
  @Prop controlHeight: number = 0;
  @Prop actionAccessibilityLabel: string = '';
  @Prop selectionSemantic: boolean = false;
  @Prop focusId: string = '';
  @Prop preferDefaultFocus: boolean = false;
  @Prop layoutInvariantTag: LayoutInvariantTag | undefined = undefined;
  @State private pressPointer: number = -1;
  textLayoutOptions: TextOptions | undefined = undefined;
  @BuilderParam leading: () => void = this.emptyLeading;
  onAction: () => void = (): void => {};
  onFocused: () => void = (): void => {};
  private mounted: boolean = false;
  private cachedLabelModifierKey: string = '';
  private cachedLabelModifier: ReaderButtonLabelModifier | undefined = undefined;
  private cachedFrameModifierKey: string = '';
  private cachedFrameModifier: ReaderButtonFrameModifier | undefined = undefined;
  private cachedTextModifierKey: string = '';
  private cachedTextModifier: ReaderButtonTextModifier | undefined = undefined;
  private cachedMatrixPressKey: string = '';
  private cachedMatrixPressModifier: ReaderPressFeedback | undefined = undefined;
  private cachedSelectionKey: string = '';
  private cachedSelectionModifier: ReaderButtonSelectionModifier | undefined = undefined;
  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; this.resetPress(); }
  @Builder
  private emptyLeading() {}
  private effectiveScheme(): string {
    return this.scheme === 'auto' || this.scheme.length === 0 ? this.appScheme : this.scheme;
  }
  private labelModifier(fontScale: number): ReaderButtonLabelModifier {
    const scheme = this.effectiveScheme();
    const key = `${this.specId}:${this.primary ? 1 : 0}:${scheme}:${fontScale}`;
    if (this.cachedLabelModifier === undefined || this.cachedLabelModifierKey !== key) {
      this.cachedLabelModifierKey = key;
      this.cachedLabelModifier = new ReaderButtonLabelModifier(this.specId, this.primary, scheme, fontScale);
    }
    return this.cachedLabelModifier;
  }
  private frameModifier(fontScale: number): ReaderButtonFrameModifier {
    const scheme = this.effectiveScheme();
    const key = `${this.specId}:${this.primary ? 1 : 0}:${this.actionEnabled ? 1 : 0}:${this.layout}:${scheme}:${this.isBusy ? 1 : 0}:${this.availableWidth}:${fontScale}:${this.selectionSemantic ? 1 : 0}`;
    if (this.cachedFrameModifier === undefined || this.cachedFrameModifierKey !== key) {
      this.cachedFrameModifierKey = key;
      this.cachedFrameModifier = new ReaderButtonFrameModifier(this.specId, this.primary, this.actionEnabled, this.layout,
        scheme, this.isBusy, this.availableWidth, fontScale, this.selectionSemantic);
    }
    return this.cachedFrameModifier;
  }
  private textModifier(layout: ReaderButtonLayout, fontScale: number, pressed: boolean): ReaderButtonTextModifier {
    const scheme = this.effectiveScheme();
    const key = `${this.specId}:${this.primary ? 1 : 0}:${this.actionEnabled ? 1 : 0}:${layout}:${scheme}:${this.isBusy ? 1 : 0}:${this.availableWidth}:${fontScale}:${pressed ? 1 : 0}`;
    if (this.cachedTextModifier === undefined || this.cachedTextModifierKey !== key) {
      this.cachedTextModifierKey = key;
      this.cachedTextModifier = new ReaderButtonTextModifier(this.specId, this.primary, this.actionEnabled, layout,
        scheme, this.isBusy, this.availableWidth, fontScale, pressed);
    }
    return this.cachedTextModifier;
  }
  private matrixPressModifier(pressed: boolean): ReaderPressFeedback {
    const surface = this.matrixPaint().surface;
    const scheme = this.effectiveScheme();
    const key = `${surface}:${scheme}:${this.actionEnabled ? 1 : 0}:${pressed ? 1 : 0}`;
    if (this.cachedMatrixPressModifier === undefined || this.cachedMatrixPressKey !== key) {
      this.cachedMatrixPressKey = key;
      this.cachedMatrixPressModifier = new ReaderPressFeedback(readerAppColor(surface, scheme),
        scheme, 999, 999, this.actionEnabled, pressed);
    }
    return this.cachedMatrixPressModifier;
  }
  private selectionModifier(): ReaderButtonSelectionModifier {
    const key = `${this.selectionSemantic ? 1 : 0}:${this.primary ? 1 : 0}`;
    if (this.cachedSelectionModifier === undefined || this.cachedSelectionKey !== key) {
      this.cachedSelectionKey = key;
      this.cachedSelectionModifier = new ReaderButtonSelectionModifier(this.selectionSemantic, this.primary);
    }
    return this.cachedSelectionModifier;
  }
  private historyTouchRegion(): Rectangle {
    const bounds = readerExpandedVerticalTouchBounds(readerSearchHistoryControlHeight(this.fontScale()),
      SEARCH_CONTROL_MIN_TARGET);
    return { x: 0, y: bounds.y, width: '100%', height: bounds.height };
  }
  build() {
    if (this.variant !== undefined || this.specId === 'form-action' || this.visualSize !== 'medium') {
      this.matrixButton();
    } else if (this.specId === 'search-history-keyword') {
      // A history chip fills its packed slot. Only the vertical touch target
      // borrows the free space between rows.
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Stack({ alignContent: Alignment.Center }) {
          Text(this.label, this.textLayoutOptions)
            .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
            .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .attributeModifier(this.textModifier(this.layout, this.fontScale(), this.pressPointer >= 0));
        }.accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
      }.padding(0).backgroundColor(Color.Transparent).borderRadius(0).opacity(1)
        .width(this.layout === 'full' ? '100%' : undefined)
        .height(readerSearchHistoryControlHeight(this.fontScale()))
        .constraintSize({ minWidth: SEARCH_CONTROL_MIN_TARGET })
        .responseRegion(this.historyTouchRegion())
        .enabled(this.actionEnabled)
        .id(this.focusId)
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, this.layoutInvariantTag)
        .onFocus((): void => { if (this.mounted) this.onFocused(); })
        .accessibilityRole(AccessibilityRoleType.BUTTON)
        .attributeModifier(this.selectionModifier())
        .accessibilityText(this.actionAccessibilityLabel.length > 0 ? this.actionAccessibilityLabel : this.label)
        .onTouch((event: TouchEvent): void => this.observePress(event))
        .onClick((): void => this.commit());
    } else if (resolveReaderButtonSpec(this.specId).stacked) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Stack({ alignContent: Alignment.Center }) {
          if (resolveReaderButtonSpec(this.specId).leadingSlot) {
            Row({ space: 5 }) { this.leading(); Text(this.label, this.textLayoutOptions).attributeModifier(this.labelModifier(this.fontScale())); }
              .width('100%').justifyContent(FlexAlign.Center).alignItems(VerticalAlign.Center);
          } else {
            Text(this.label, this.textLayoutOptions).attributeModifier(this.labelModifier(this.fontScale()));
          }
        }.opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
      }.padding(0).backgroundColor(Color.Transparent).borderRadius(0).opacity(1)
        .type(resolveReaderButtonSpec(this.specId).radius === 999 ? ButtonType.Capsule : ButtonType.Normal)
        .accessibilityRole(AccessibilityRoleType.BUTTON)
        .attributeModifier(this.frameModifier(this.fontScale()))
        .animation(null)
        .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .enabled(this.actionEnabled)
        .id(this.focusId)
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, this.layoutInvariantTag)
        .onFocus((): void => { if (this.mounted) this.onFocused(); })
        .onTouch((event: TouchEvent): void => this.observePress(event))
        .accessibilityText(this.actionAccessibilityLabel.length > 0 ? this.actionAccessibilityLabel : this.label).onClick((): void => this.commit());
    } else {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Stack({ alignContent: Alignment.Center }) {
          Text(this.label, this.textLayoutOptions)
            .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .attributeModifier(this.labelModifier(this.fontScale()));
        }.accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
      }.padding(0).backgroundColor(Color.Transparent).borderRadius(0).opacity(1)
        .type(resolveReaderButtonSpec(this.specId).radius === 999 ? ButtonType.Capsule : ButtonType.Normal)
        .accessibilityRole(AccessibilityRoleType.BUTTON)
        .attributeModifier(this.frameModifier(this.fontScale()))
        .animation(null)
        .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .enabled(this.actionEnabled)
        .id(this.focusId)
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, this.layoutInvariantTag)
        .onFocus((): void => { if (this.mounted) this.onFocused(); })
        .onTouch((event: TouchEvent): void => this.observePress(event))
        .accessibilityText(this.actionAccessibilityLabel.length > 0 ? this.actionAccessibilityLabel : this.label).onClick((): void => this.commit());
    }
  }
  @Builder
  private matrixButton() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 5 }) {
        this.leading();
        Text(this.label, this.textLayoutOptions)
          .fontFamily(this.matrixLabelStyle().fontFamily)
          .fontSize(this.matrixSize().fontSize)
          .lineHeight(`${this.matrixSize().lineHeight}fp`)
          .halfLeading(true)
          .fontWeight(this.matrixLabelStyle().fontWeight)
          .fontColor(readerAppColor(this.matrixPaint().ink, this.effectiveScheme()))
          .minFontScale(Math.min(1, this.fontScale())).maxFontScale(Math.max(1, this.fontScale()))
          .flexShrink(1)
          .maxLines(this.fontScale() >= 1.6 ? undefined :
            resolveReaderButtonSpec(this.specId).maxLines || (this.matrixSize().height <= 34 ? 1 : undefined))
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Center);
      }.width(this.layout === 'intrinsic' && this.matrixWidth() === undefined ? undefined : '100%')
        .constraintSize({ minHeight: readerScaledControlHeight(this.matrixSize().height,
          this.matrixSize().lineHeight, this.fontScale()) })
        .padding({ left: this.matrixPadding(), right: this.matrixPadding() })
        .alignItems(VerticalAlign.Center).justifyContent(FlexAlign.Center)
        .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.matrixOpacity()))
        .animation(readerPressAnimation(this.reduceMotion))
        .attributeModifier(this.matrixPressModifier(this.pressPointer >= 0))
        .border(this.matrixBorder())
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.padding(0).backgroundColor(Color.Transparent).borderRadius(0)
      .layoutWeight(this.layout === 'equal' ? 1 : undefined)
      .width(this.layout === 'full' ? '100%' : this.matrixWidth())
      .constraintSize({ minWidth: SEARCH_CONTROL_MIN_TARGET,
        minHeight: this.controlHeight > 0
          ? Math.max(this.fontScale() >= 1.6 ? SEARCH_CONTROL_MIN_TARGET : 0,
            readerScaledControlHeight(this.controlHeight, this.matrixSize().lineHeight, this.fontScale()))
          : SEARCH_CONTROL_MIN_TARGET })
      .responseRegion(this.controlHeight > 0 && this.fontScale() < 1.6 ? {
        x: 0,
        y: -Math.max(0, SEARCH_CONTROL_MIN_TARGET - readerScaledControlHeight(this.controlHeight, this.matrixSize().lineHeight, this.fontScale())) / 2,
        width: '100%',
        height: Math.max(SEARCH_CONTROL_MIN_TARGET, readerScaledControlHeight(this.controlHeight, this.matrixSize().lineHeight, this.fontScale())),
      } : {})
      .enabled(this.actionEnabled)
      .id(this.focusId)
      .defaultFocus(this.preferDefaultFocus)
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, this.layoutInvariantTag)
      .onFocus((): void => { if (this.mounted) this.onFocused(); })
      .accessibilityRole(AccessibilityRoleType.BUTTON)
      .attributeModifier(this.selectionModifier())
      .accessibilityText(this.actionAccessibilityLabel.length > 0 ? this.actionAccessibilityLabel : this.label)
      .onTouch((event: TouchEvent): void => this.observePress(event))
      .onClick((): void => this.commit());
  }

  private matrixVariant(): ReaderButtonVariant { return this.variant ?? (this.primary ? 'primary' : 'subtle'); }
  private matrixSize(): ReaderButtonMatrixSize {
    return this.variant === undefined && this.specId === 'form-action' && this.visualSize === 'medium'
      ? READER_DIALOG_FORM_ACTION_SIZE
      : resolveReaderButtonMatrixSize(this.visualSize);
  }
  private matrixPaint(): ReaderButtonMatrixPaint { return resolveReaderButtonMatrixPaint(this.matrixVariant(), this.actionEnabled); }

  private matrixBorder(): BorderOptions {
    const border = this.matrixPaint().border;
    return { width: border === undefined ? 0 : 1,
      color: border === undefined ? Color.Transparent : readerAppColor(border, this.effectiveScheme()) };
  }

  private matrixLabelStyle() {
    return this.matrixVariant() === 'subtle' || !this.actionEnabled ? TYPE_APP_SEGMENT_LABEL : TYPE_APP_COMPACT_PRIMARY_ACTION;
  }

  private matrixWidth(): number | undefined {
    if (this.controlWidth > 0) return Math.max(44, this.controlWidth);
    const spec = resolveReaderButtonSpec(this.specId);
    if (spec.fixedWidth <= 0) return undefined;
    const width = spec.fixedWidth * (spec.scaleWidth ? this.fontScale() : 1);
    return Math.max(44, spec.responsiveStatusWidth ?
      width * Math.min(1, Math.max(0, this.availableWidth - TOK_SPACE_XS * 4) / 318) : width);
  }

  private matrixPadding(): number {
    const spec = resolveReaderButtonSpec(this.specId);
    if (this.matrixWidth() === undefined) return this.matrixSize().horizontalPadding;
    // Reserved source-row slots also need enough room for their icon and label.
    return spec.leadingSlot ? 0 : Math.min(4, this.matrixSize().horizontalPadding);
  }

  private matrixOpacity(): number {
    const specBusy = resolveReaderButtonSpec(this.specId).busyOpacity;
    const busyOpacity = this.isBusy ? (specBusy < 1 ? specBusy : 0.72) : 1;
    return !this.actionEnabled && busyOpacity === 1 && this.matrixPaint().border === undefined ? 0.45 : busyOpacity;
  }

  private fontScale(): number {
    return readerReadableFontScale(this.systemFontScale);
  }
  private observePress(event: TouchEvent): void {
    this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && this.actionEnabled);
  }
  private resetPress(): void { this.pressPointer = -1; }
  private commit(): void { if (this.mounted && this.actionEnabled) this.onAction(); }
}
