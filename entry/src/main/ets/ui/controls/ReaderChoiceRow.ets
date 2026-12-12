import type { ReaderAppColorRole } from '../foundation/ReaderAppColors';
import {
  readerLineHeightFp,
  ReaderTextStyle, TYPE_SELECT_DEFAULT_VALUE, TYPE_SELECT_OPTION, TYPE_SELECT_OPTION_SELECTED,
  TYPE_SELECT_VALUE_SELECTED,
} from '../foundation/ReaderTypography';

import { readerReadableFontScale } from '../foundation/ReaderSurfaceResolvers';
import { readerOverlayChoiceRowHeight } from '../layout/ReaderOverlayGeometry';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_ROTATION_ENVELOPE } from '../foundation/ReaderLayoutInvariantSignals';
import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import type { ReaderUiSymbolKind } from '../foundation/ReaderUiSymbolCatalog';
import { ReaderActionAccessibility } from './ReaderActionAccessibility';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerPressAnimation, readerPressOpacity, readerPressScale } from '../foundation/ReaderPressMotion';

type ReaderChoiceSpecId = 'default-selected' | 'default-option';
type ReaderChoiceLayout = 'row' | 'positioned';

interface ReaderChoiceSpec {
  height: number;
  padding: number;
  gap: number;
  radius: number;
  text: ReaderTextStyle;
  selectedText: ReaderTextStyle;
  textRole: ReaderAppColorRole;
  selectedTextRole: ReaderAppColorRole;
  selectedBackground: ReaderAppColorRole | undefined;
  dividerRole: ReaderAppColorRole | undefined;
  dividerHeight: number;
  iconKind: ReaderUiSymbolKind;
  iconSize: number;
  showIcon: 'always' | 'selected' | 'never';
  rotateIcon: boolean;
  layout: ReaderChoiceLayout;
  textLeft: number;
  iconRight: number;
  ellipsis: boolean;
  textAlignStart: boolean;
}

const COMMON_ROW: ReaderChoiceSpec = {
  height: 44, padding: 10, gap: 0, radius: 0,
  text: TYPE_SELECT_OPTION, selectedText: TYPE_SELECT_OPTION_SELECTED,
  textRole: 'TOK_CONTROL_INK', selectedTextRole: 'TOK_CONTROL_INK',
  selectedBackground: undefined, dividerRole: undefined, dividerHeight: 0,
  iconKind: 'chevronDown', iconSize: 0, showIcon: 'never', rotateIcon: false,
  layout: 'row', textLeft: 0, iconRight: 0,
  ellipsis: true, textAlignStart: true,
};

// A finite registry preserves every current geometry/typography tuple. It is
// not an arbitrary style bag exposed to page callers.
function copyReaderChoiceSpec(): ReaderChoiceSpec {
  return {
    height: COMMON_ROW.height,
    padding: COMMON_ROW.padding,
    gap: COMMON_ROW.gap,
    radius: COMMON_ROW.radius,
    text: COMMON_ROW.text,
    selectedText: COMMON_ROW.selectedText,
    textRole: COMMON_ROW.textRole,
    selectedTextRole: COMMON_ROW.selectedTextRole,
    selectedBackground: COMMON_ROW.selectedBackground,
    dividerRole: COMMON_ROW.dividerRole,
    dividerHeight: COMMON_ROW.dividerHeight,
    iconKind: COMMON_ROW.iconKind,
    iconSize: COMMON_ROW.iconSize,
    showIcon: COMMON_ROW.showIcon,
    rotateIcon: COMMON_ROW.rotateIcon,
    layout: COMMON_ROW.layout,
    textLeft: COMMON_ROW.textLeft,
    iconRight: COMMON_ROW.iconRight,
    ellipsis: COMMON_ROW.ellipsis,
    textAlignStart: COMMON_ROW.textAlignStart,
  };
}
const CHOICE_DEFAULT_SELECTED: ReaderChoiceSpec = copyReaderChoiceSpec();
CHOICE_DEFAULT_SELECTED.gap = 8;
CHOICE_DEFAULT_SELECTED.text = TYPE_SELECT_DEFAULT_VALUE;
CHOICE_DEFAULT_SELECTED.selectedText = TYPE_SELECT_VALUE_SELECTED;
CHOICE_DEFAULT_SELECTED.textRole = 'TOK_PRIMARY_TEXT';
CHOICE_DEFAULT_SELECTED.selectedTextRole = 'TOK_PRIMARY_TEXT';
CHOICE_DEFAULT_SELECTED.selectedBackground = 'app.select.selectedSurface';
CHOICE_DEFAULT_SELECTED.iconKind = 'chevronDown';
CHOICE_DEFAULT_SELECTED.iconSize = 12;
CHOICE_DEFAULT_SELECTED.showIcon = 'always';
CHOICE_DEFAULT_SELECTED.rotateIcon = true;

const CHOICES: Record<ReaderChoiceSpecId, ReaderChoiceSpec> = {
  'default-option': COMMON_ROW,
  'default-selected': CHOICE_DEFAULT_SELECTED,
};

function resolveReaderChoiceSpec(id: ReaderChoiceSpecId): ReaderChoiceSpec { return CHOICES[id]; }

/** The finite row spec keeps AUTO attributes absent, rather than calling a
 * native setter with undefined (which has different platform semantics). */
class ReaderChoiceLabelModifier implements AttributeModifier<TextAttribute> {
  private id: ReaderChoiceSpecId;
  private selected: boolean;
  private multiline: boolean;
  constructor(id: ReaderChoiceSpecId, selected: boolean, multiline: boolean = false) {
    this.id = id;
    this.selected = selected;
    this.multiline = multiline;
  }
  applyNormalAttribute(instance: TextAttribute): void {
    const spec = resolveReaderChoiceSpec(this.id);
    const text = this.selected ? spec.selectedText : spec.text;
    instance.fontFamily(text.fontFamily);
    instance.fontWeight(text.fontWeight);
    instance.fontSize(text.fontSizeFp);
    if (text.lineHeightFp !== undefined || spec.showIcon !== 'never') {
      instance.lineHeight(readerLineHeightFp(text.lineHeightFp, text.fontSizeFp));
    }
    if (spec.showIcon !== 'never') instance.halfLeading(true);
    if (spec.textAlignStart) instance.textAlign(TextAlign.Start);
    if (this.multiline) instance.wordBreak(WordBreak.BREAK_WORD);
    else if (spec.ellipsis) instance.textOverflow({ overflow: TextOverflow.Ellipsis });
  }
}

/** Controlled option row shared by inline selectors and responsive Settings.
 * Caller owns choice identity/commit; the finite spec owns the whole row. */
@Component
export struct ReaderChoiceRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop specId: ReaderChoiceSpecId = 'default-option';
  @Prop @Watch('resetPress') optionId: string = '';
  @Prop groupId: string = '';
  @Prop @Watch('resetPress') label: string = '';
  @Prop selected: boolean = false;
  @Prop showDivider: boolean = false;
  @Prop scheme: string = 'day';
  @Prop chevronAngle: number = 0;
  @Prop hideIcon: boolean = false;
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  @Prop reduceMotion: boolean = false;
  @State private pressed: boolean = false;
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    this.pressed = key.length > 0;
  });
  @Prop wrapLabel: boolean = false;
  @Prop minimumRowHeight: number = 0;
  /** Optional focus address on the wrapping option row. */
  @Prop focusId: string = '';
  textLayoutOptions: TextOptions | undefined = undefined;
  onHeightChange: (height: number) => void = (_height: number): void => {};
  onChoose: (value: string) => void = (): void => {};

  private mounted: boolean = false;
  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; this.resetPress(); }

  private resetPress(): void { this.rowPress.cancel(); }
  private observePress(event: TouchEvent): void {
    this.rowPress.observe(event, 'choice', this.mounted && this.actionEnabled);
  }
  private pressFeedback(): ReaderPressFeedback {
    const radius = this.spec().radius;
    return new ReaderPressFeedback(this.rowBackground(), this.scheme, radius, radius, this.actionEnabled, this.pressed, false);
  }

  build() {
    if (this.wrapLabel) {
      if (this.showDivider && this.spec().dividerRole !== undefined) {
        Column({ space: 0 }) { this.flowRow(); this.optionDivider(); }.width('100%');
      } else {
        this.flowRow();
      }
    } else {
      Column() {
        this.normalRow();
        if (this.showDivider && this.spec().dividerRole !== undefined) {
          this.optionDivider();
        }
      }.width('100%').height(this.outerHeight());
    }
  }

  @Builder
  private optionDivider() {
    Row() {
      Blank().layoutWeight(1).height(this.spec().dividerHeight)
        .backgroundColor(readerAppColor(this.spec().dividerRole!, this.scheme));
    }.width('100%').height(this.spec().dividerHeight)
      .padding({ left: this.spec().padding, right: this.spec().padding });
  }

  @Builder
  private flowRow() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: this.spec().gap }) {
        Text(this.label, this.textLayoutOptions).layoutWeight(1)
          .attributeModifier(new ReaderChoiceLabelModifier(this.specId, this.selected, true))
          .fontColor(this.textColor());
        if (this.hasIcon()) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: this.icon(),
              iconSize: this.spec().iconSize,
              iconColor: readerAppColor('TOK_MUTED', this.scheme),
              iconRotation: this.spec().rotateIcon ? this.chevronAngle : 0,
            });
          }.width(this.spec().iconSize).height(this.spec().iconSize).flexShrink(0)
            .customProperty(READER_LAYOUT_ROTATION_ENVELOPE,
              typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD && this.spec().rotateIcon ? true : undefined);
        }
      }.width('100%').alignItems(VerticalAlign.Center)
        .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .width('100%').constraintSize({ minHeight: Math.max(this.spec().height, this.minimumRowHeight) })
      .padding({ left: this.spec().padding, right: this.spec().padding, top: 10, bottom: 10 })
      .flexShrink(0)
      .enabled(this.actionEnabled)
      .id(this.focusId)
      .accessibilitySelected(this.selected)
      .attributeModifier(new ReaderActionAccessibility(this.accessibilityLabel(), this.actionEnabled, this.selected,
        this.focusId.length > 0, this.pressFeedback(), 'nativeButton'))
      .onTouch((event: TouchEvent): void => this.observePress(event))
      .accessibilityText(this.accessibilityLabel()).onClick((): void => this.choose())
      .onAreaChange(this.heightAreaHandler());
  }

  private heightAreaHandler(): (_old: Area, next: Area) => void {
    const report = this.onHeightChange;
    const spec = this.specId, label = this.label, selected = this.selected;
    return (_old: Area, next: Area): void => {
      if (!this.mounted || spec !== this.specId || label !== this.label || selected !== this.selected) return;
      const height = typeof next.height === 'number' ? next.height : Number.parseFloat(next.height as string);
      if (Number.isFinite(height) && height > 0) report(height);
    };
  }

  @Builder
  private normalRow() {
    Row({ space: this.spec().gap }) { this.normalRowContent(); }
      .scale(readerPressScale(this.pressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .width('100%').height(this.rowHeight())
      .padding({ left: this.spec().padding, right: this.spec().padding })
      .alignItems(VerticalAlign.Center)
      .attributeModifier(this.pressFeedback())
      .enabled(this.actionEnabled).accessibilityText(this.accessibilityLabel())
      .onTouch((event: TouchEvent): void => this.observePress(event))
      .onClick((): void => this.choose());
  }

  @Builder
  private normalRowContent() {
    Text(this.label).layoutWeight(1)
      .attributeModifier(new ReaderChoiceLabelModifier(this.specId, this.selected))
      .fontColor(this.textColor()).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    if (this.hasIcon()) {
      Stack({ alignContent: Alignment.Center }) {
        ReaderSymbolIcon({
          symbol: this.icon(),
          iconSize: this.spec().iconSize,
          iconColor: readerAppColor('TOK_MUTED', this.scheme),
          iconRotation: this.spec().rotateIcon ? this.chevronAngle : 0,
        });
      }.width(this.spec().iconSize).height(this.spec().iconSize)
        .customProperty(READER_LAYOUT_ROTATION_ENVELOPE,
          typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD && this.spec().rotateIcon ? true : undefined);
    }
  }

  private spec(): ReaderChoiceSpec { return resolveReaderChoiceSpec(this.specId); }
  private rowHeight(): number {
    const divider = this.showDivider ? this.spec().dividerHeight : 0;
    return readerOverlayChoiceRowHeight(this.spec().height - divider,
      this.spec().text.lineHeightFp ?? this.spec().text.fontSizeFp * 1.5, this.fontScale());
  }
  private outerHeight(): number {
    return this.rowHeight() + (this.showDivider ? this.spec().dividerHeight : 0);
  }
  private fontScale(): number {
    return readerReadableFontScale(this.systemFontScale);
  }
  private textColor(): ResourceColor { return readerAppColor(this.selected ? this.spec().selectedTextRole : this.spec().textRole, this.scheme); }
  private rowBackground(): ResourceColor {
    return this.selected && this.spec().selectedBackground !== undefined ?
      readerAppColor(this.spec().selectedBackground!, this.scheme) : Color.Transparent;
  }
  private hasIcon(): boolean {
    return !this.hideIcon && (this.spec().showIcon === 'always' || (this.spec().showIcon === 'selected' && this.selected));
  }
  private icon(): Resource { return readerUiSymbol(this.spec().iconKind); }
  private accessibilityLabel(): string { return this.label; }
  private choose(): void { if (this.mounted && this.actionEnabled) this.onChoose(this.optionId || this.label); }
}
