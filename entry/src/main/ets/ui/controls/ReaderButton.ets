import { ReaderButtonLayout, ReaderButtonMatrixPaint, ReaderButtonMatrixSize, ReaderButtonSize, ReaderButtonSpec, ReaderButtonSpecId, ReaderButtonVariant,
  READER_DIALOG_FORM_ACTION_SIZE, resolveReaderButtonMatrixPaint, resolveReaderButtonMatrixSize, resolveReaderButtonSpec } from './ReaderControlSpecs';
import { resolveReaderButtonEffectiveEnabled, resolveReaderLegacyMinWidth } from '../../common/ReaderButtonState';
import { SEARCH_CONTROL_MIN_TARGET } from '../foundation/ReaderSearchControlGeometry';
import { readerUnionTouchRegion } from './ReaderActionAccessibility';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../foundation/ReaderPressMotion';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { TOK_BORDER_W, TOK_SPACE_XS } from '../foundation/ReaderTokens';
import { readerReadableFontScale, readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { TYPE_APP_COMPACT_PRIMARY_ACTION, TYPE_APP_SEGMENT_LABEL } from '../foundation/ReaderTypography';
import { READER_LAYOUT_INVARIANT_PROPERTY } from '../foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../layout/LayoutInvariantEvaluator';

function readerButtonVisualHeight(spec: ReaderButtonSpec, fontScale: number): number {
  const lineHeight = spec.text.lineHeightFp ?? spec.text.fontSizeFp * 1.5;
  if (spec.height !== undefined) return readerScaledControlHeight(spec.height, lineHeight, fontScale);
  const vPad = spec.allPadding ?? spec.verticalPadding;
  const contentHeight = Math.ceil(lineHeight * fontScale + vPad * 2);
  const minHeight = spec.minHeight === undefined ? 0 : readerScaledControlHeight(spec.minHeight, lineHeight, fontScale);
  return Math.max(minHeight, contentHeight);
}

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
    if (this.id.startsWith('source-management-') ||
      this.id === 'source-tools-action' || this.id === 'source-tools-compact') {
      instance.minFontScale(Math.min(1, this.fontScale));
      instance.maxFontScale(Math.max(1, this.fontScale));
    }
    if (text.lineHeightFp !== undefined) instance.lineHeight(`${text.lineHeightFp}fp`);
    // Split the line leading above/below the CJK glyphs inside compact actions.
    if (spec.leadingSlot) {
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
    const visualHeight = readerButtonVisualHeight(spec, this.fontScale);
    if (this.layout === 'equal') instance.layoutWeight(1);
    if (this.layout === 'full') instance.width('100%');
    if (spec.height !== undefined) instance.height(visualHeight);
    if (spec.fixedWidth > 0) {
      const width = spec.scaleWidth ? spec.fixedWidth * this.fontScale : spec.fixedWidth;
      instance.width(spec.responsiveStatusWidth ? width * Math.min(1, Math.max(0, this.availableWidth - TOK_SPACE_XS * 4) / 318) : width);
    }
    instance.constraintSize({
      minWidth: resolveReaderLegacyMinWidth(spec.minWidth, SEARCH_CONTROL_MIN_TARGET),
      minHeight: spec.minHeight === undefined ? undefined :
        readerScaledControlHeight(spec.minHeight, lineHeight, this.fontScale),
    });
    if (spec.outerMargin !== undefined) instance.margin(spec.outerMargin);
    if (spec.allPadding !== undefined) instance.padding(spec.allPadding);
    else if (spec.verticalOnlyPadding) instance.padding({ top: spec.verticalPadding, bottom: spec.verticalPadding });
    else if (spec.verticalPadding > 0) instance.padding({ left: spec.horizontalPadding, right: spec.horizontalPadding, top: spec.verticalPadding, bottom: spec.verticalPadding });
    else if (spec.horizontalPadding > 0) instance.padding({ left: spec.horizontalPadding, right: spec.horizontalPadding });
    else instance.padding(0);
    if (spec.hasBorder && (!this.primary || spec.primaryHasBorder)) instance.border({ width: TOK_BORDER_W, color: readerAppColor(this.primary ? spec.primaryBorder : spec.secondaryBorder, this.scheme) });
    const effectiveOpacity = this.busy && spec.busyOpacity < 1 ? spec.busyOpacity : 1;
    if (effectiveOpacity < 1 || spec.busyOpacity < 1) instance.opacity(effectiveOpacity);
    instance.responseRegion(readerUnionTouchRegion('100%', visualHeight));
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
  @Prop @Watch('resetPress') isBusy: boolean = false;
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
  private effectiveEnabled(): boolean {
    return resolveReaderButtonEffectiveEnabled(this.actionEnabled, this.isBusy);
  }
  private frameModifier(fontScale: number): ReaderButtonFrameModifier {
    const scheme = this.effectiveScheme();
    const enabled = this.effectiveEnabled();
    const key = `${this.specId}:${this.primary ? 1 : 0}:${this.actionEnabled ? 1 : 0}:${this.layout}:${scheme}:${this.isBusy ? 1 : 0}:${this.availableWidth}:${fontScale}:${this.selectionSemantic ? 1 : 0}`;
    if (this.cachedFrameModifier === undefined || this.cachedFrameModifierKey !== key) {
      this.cachedFrameModifierKey = key;
      this.cachedFrameModifier = new ReaderButtonFrameModifier(this.specId, this.primary, enabled, this.layout,
        scheme, this.isBusy, this.availableWidth, fontScale, this.selectionSemantic);
    }
    return this.cachedFrameModifier;
  }
  private matrixPressModifier(pressed: boolean): ReaderPressFeedback {
    const surface = this.matrixPaint().surface;
    const scheme = this.effectiveScheme();
    const enabled = this.effectiveEnabled();
    const key = `${surface}:${scheme}:${enabled ? 1 : 0}:${pressed ? 1 : 0}`;
    if (this.cachedMatrixPressModifier === undefined || this.cachedMatrixPressKey !== key) {
      this.cachedMatrixPressKey = key;
      this.cachedMatrixPressModifier = new ReaderPressFeedback(readerAppColor(surface, scheme),
        scheme, 999, 999, enabled, pressed);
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
  build() {
    if (this.variant !== undefined || this.specId === 'form-action' || this.visualSize !== 'medium') {
      this.matrixButton();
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
      }.controlSize(this.legacyControlSize())
        .type(resolveReaderButtonSpec(this.specId).radius === 999 ? ButtonType.Capsule : ButtonType.Normal)
        .padding(0).backgroundColor(Color.Transparent).borderRadius(0).opacity(1)
        .accessibilityRole(AccessibilityRoleType.BUTTON)
        .attributeModifier(this.frameModifier(this.fontScale()))
        .animation(null)
        .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .enabled(this.effectiveEnabled())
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
      }.controlSize(this.legacyControlSize())
        .type(resolveReaderButtonSpec(this.specId).radius === 999 ? ButtonType.Capsule : ButtonType.Normal)
        .padding(0).backgroundColor(Color.Transparent).borderRadius(0).opacity(1)
        .accessibilityRole(AccessibilityRoleType.BUTTON)
        .attributeModifier(this.frameModifier(this.fontScale()))
        .animation(null)
        .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .enabled(this.effectiveEnabled())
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
        .constraintSize({ minHeight: this.matrixVisualHeight() })
        .padding({ left: this.matrixPadding(), right: this.matrixPadding() })
        .alignItems(VerticalAlign.Center).justifyContent(FlexAlign.Center)
        .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
        .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.matrixOpacity()))
        .animation(readerPressAnimation(this.reduceMotion))
        .border(this.matrixBorder())
        .attributeModifier(this.matrixPressModifier(this.pressPointer >= 0))
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.controlSize(this.matrixVisualHeight() < SEARCH_CONTROL_MIN_TARGET ? ControlSize.SMALL : ControlSize.NORMAL)
      .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
      .layoutWeight(this.layout === 'equal' ? 1 : undefined)
      .width(this.layout === 'full' ? '100%' : this.matrixWidth())
      .constraintSize({ minWidth: SEARCH_CONTROL_MIN_TARGET, minHeight: this.matrixVisualHeight() })
      .responseRegion(readerUnionTouchRegion('100%', this.matrixVisualHeight()))
      .enabled(this.effectiveEnabled())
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
  private matrixVisualHeight(): number {
    const baseHeight = this.controlHeight > 0 ? this.controlHeight : this.matrixSize().height;
    return readerScaledControlHeight(baseHeight, this.matrixSize().lineHeight, this.fontScale());
  }
  private legacyControlSize(): ControlSize {
    return readerButtonVisualHeight(resolveReaderButtonSpec(this.specId), this.fontScale()) < SEARCH_CONTROL_MIN_TARGET
      ? ControlSize.SMALL : ControlSize.NORMAL;
  }
  private matrixPaint(): ReaderButtonMatrixPaint { return resolveReaderButtonMatrixPaint(this.matrixVariant(), this.actionEnabled); }

  private matrixBorder(): BorderOptions {
    const border = this.matrixPaint().border;
    return {
      width: border === undefined ? 0 : 1,
      color: border === undefined ? Color.Transparent : readerAppColor(border, this.effectiveScheme()),
      radius: 999,
    };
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
    return this.isBusy ? (specBusy < 1 ? specBusy : 0.72) : 1;
  }

  private fontScale(): number {
    return readerReadableFontScale(this.systemFontScale);
  }
  private observePress(event: TouchEvent): void {
    this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && this.effectiveEnabled());
  }
  private resetPress(): void { this.pressPointer = -1; }
  private commit(): void { if (this.mounted && this.effectiveEnabled()) this.onAction(); }
}
