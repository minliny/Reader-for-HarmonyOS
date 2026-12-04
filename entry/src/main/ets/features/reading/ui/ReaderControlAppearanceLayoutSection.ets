import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { ReaderSelect } from '../../../ui/controls/ReaderSelect';
import { ReaderSelectPanel } from '../../../ui/controls/ReaderSelectPanel';
import { APPEARANCE_SELECT_MENU_WIDTH } from '../../../ui/controls/ReaderSelectAppearanceStyle';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL,
  TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE,
  TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE,
  TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY,
  TYPE_READER_APPEARANCE_RETAINED_STEP_BUTTON_VALUE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import {
  createDefaultReaderAppearanceSnapshot,
  readerAppearanceCanStep,
  type ReaderAppearanceMetric,
  type ReaderAppearanceSnapshot,
  type ReaderAppearanceStepDirection,
} from '../application/ReaderAppearanceState';
import {
  ReaderAppearanceTextMaximum,
  readerAppearanceMetricLabelText,
  readerAppearanceMetricStepNativeId,
  readerAppearanceMetricValueNativeId,
  readerAppearanceMetricValueText,
  readerAppearanceSelectLabel,
  readerAppearanceSelectOptions,
} from './ReaderControlAppearanceHelpers';

@Component
export struct ReaderControlAppearanceLayoutSection {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop layoutWidth: number = 0;
  @Prop layoutHeight: number = 0;
  @Prop layoutOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop sectionWidth: number = 286;
  @Prop fullInputReady: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop openSelect: string = '';
  @Prop selectClosing: boolean = false;
  @Prop selectFocusId: string = '';
  @Prop displaySnapshot: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop indentValue: string = '';
  @Prop languageValue: string = '';

  @Prop hasMinimumProfile: boolean = false;
  @Prop layoutHeaderHeight: number = 17;
  @Prop selectRowHeight: number = 42;
  @Prop stepperRowHeight: number = 42;
  @Prop selectStacked: boolean = false;
  @Prop selectLabelHeight: number = 18;
  @Prop stepperStacked: boolean = false;
  @Prop stepperLabelHeight: number = 18;
  @Prop stepperValueWidth: number = 44;
  @Prop stepperValueHeight: number = 25;
  @Prop stepButtonWidth: number = 44;
  @Prop stepButtonTextWidth: number = 26;
  @Prop stepButtonTextHeight: number = 25;
  @Prop stepperOffset: number = 0;
  @Prop stepperLabelTop: number = 12;
  @Prop stepperValueTop: number = 8;
  @Prop stepperBgTop: number = 7;
  @Prop stepperPlusX: number = 0;
  @Prop stepperValueX: number = 0;
  @Prop stepperMinusX: number = 0;

  onToggleSelect: (kind: string, localY: number) => void = (_kind: string, _localY: number): void => {};
  onMetricStep: (metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection) => void =
    (_metric: ReaderAppearanceMetric, _direction: ReaderAppearanceStepDirection): void => {};

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  private layoutRowTop(index: number): number {
    return 10 + this.layoutHeaderHeight + 11 + Math.min(index, 2) * this.selectRowHeight +
      Math.max(0, index - 2) * this.stepperRowHeight;
  }

  private selectValue(kind: string): string {
    return kind === 'indent' ? this.indentValue : this.languageValue;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Row() {
        Text('排版库')
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL.fontFamily)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(
            TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL.lineHeightFp,
            TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL.fontSizeFp,
          ))
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_LAYOUT_LIBRARY_LABEL.fontWeight)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .attributeModifier(new ReaderAppearanceTextMaximum(
            !this.hasMinimumProfile ? undefined : Math.max(1, this.sectionWidth - 8),
          ))
          .wordBreak(WordBreak.BREAK_WORD);
      }
      .width(Math.max(0, this.sectionWidth - 8))
      .height(this.layoutHeaderHeight)
      .position({ x: 4, y: 10 });

      Row()
        .width(Math.max(0, this.sectionWidth - 4))
        .height(this.selectRowHeight * 2 + this.stepperRowHeight * 4 + 2)
        .backgroundColor(this.isFrostedInner() ?
          readerFrostedInnerSurfaceColor('card', this.appThemeScheme) :
          readerAppColor('app.appearance.layoutSurface', this.appThemeScheme))
        .border({ width: 1, color: readerAppColor('app.appearance.layoutBorder', this.appThemeScheme) })
        .borderRadius(12)
        .position({ x: 2, y: this.layoutRowTop(0) - 1 })
        .hitTestBehavior(HitTestMode.None);

      this.selectField('indent', this.layoutRowTop(0));
      this.selectField('language', this.layoutRowTop(1));
      this.stepperRow('fontSize', this.layoutRowTop(2));
      this.stepperRow('lineHeightMultiplier', this.layoutRowTop(3));
      this.stepperRow('paragraphSpacing', this.layoutRowTop(4));
      this.stepperRow('letterSpacing', this.layoutRowTop(5));
    }
    .width(this.layoutWidth)
    .height(this.layoutHeight)
    .opacity(this.layoutOpacity * this.contentOpacity)
    .blur(this.contentBlur)
    .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior(this.fullInputReady ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private selectField(kind: string, y: number) {
    if (this.selectStacked) {
      Column() {
        this.selectFieldContent(kind, y);
      }
      .width(Math.max(0, this.sectionWidth - 6))
      .height(this.selectRowHeight)
      .padding({ left: 13, right: 9, top: 6, bottom: 6 })
      .border({ width: { bottom: 1 }, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
      .position({ x: 3, y: y });
    } else {
      Row() {
        this.selectFieldContent(kind, y);
      }
      .width(Math.max(0, this.sectionWidth - 6))
      .height(this.selectRowHeight)
      .padding({ left: 13, right: 9 })
      .border({ width: { bottom: 1 }, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
      .position({ x: 3, y: y });
    }
  }

  @Builder
  private selectFieldContent(kind: string, y: number) {
    Text(readerAppearanceSelectLabel(kind))
      .fontFamily(TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE.fontFamily)
      .fontSize(TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE.fontSizeFp)
      .lineHeight(readerLineHeightFp(
        TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE.lineHeightFp,
        TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE.fontSizeFp,
      ))
      .height(this.selectLabelHeight)
      .fontWeight(TYPE_READER_APPEARANCE_RETAINED_SELECT_FIELD_VALUE.fontWeight)
      .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
      .maxLines(1)
      .textOverflow({ overflow: TextOverflow.Ellipsis });
    Blank();
    ReaderSelect({
      value: this.selectValue(kind),
      options: readerAppearanceSelectOptions(kind),
      isOpen: this.openSelect === kind && !this.selectClosing,
      variant: 'appearanceLibrary',
      focusId: `${this.selectFocusId}:${kind}`,
      nativeAnchorId: 'reader-control-appearance-select-' + kind,
      reduceMotion: this.reduceMotion,
      onToggle: (): void => this.onToggleSelect(kind, y),
    })
      .accessibilityText(`${readerAppearanceSelectLabel(kind)}，当前${this.selectValue(kind)}`);
  }

  @Builder
  private stepperRow(metric: ReaderAppearanceMetric, y: number) {
    Stack({ alignContent: Alignment.TopStart }) {
      Text(readerAppearanceMetricLabelText(metric))
        .height(this.stepperLabelHeight)
        .fontFamily(TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE.fontFamily)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE.fontSizeFp)
        .lineHeight(readerLineHeightFp(
          TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE.lineHeightFp,
          TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE.fontSizeFp,
        ))
        .fontWeight(TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE.fontWeight)
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
        .position({ x: 13, y: this.stepperStacked ? 12 : this.stepperLabelTop });
      Row()
        .width(this.stepperValueWidth + this.stepButtonTextWidth * 2 + 2)
        .height(Math.max(27, this.stepperValueHeight + 2, this.stepButtonTextHeight + 2))
        .backgroundColor(this.isFrostedInner() ?
          readerFrostedInnerSurfaceColor('elevated', this.appThemeScheme) :
          readerAppColor('app.appearance.selectSurface', this.appThemeScheme))
        .border({ width: 1, color: readerAppColor('app.appearance.selectBorder', this.appThemeScheme) })
        .borderRadius(8)
        .position({ x: Math.max(0, this.stepperValueX - this.stepButtonTextWidth - 1), y: this.stepperBgTop })
        .hitTestBehavior(HitTestMode.None);
      this.stepButton(metric, -1, Math.max(0, this.stepperMinusX));
      Text(readerAppearanceMetricValueText(this.displaySnapshot, metric))
        .id(readerAppearanceMetricValueNativeId(metric))
        .width(this.stepperValueWidth)
        .height(this.stepperValueHeight)
        .fontFamily(TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY.fontFamily)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY.fontSizeFp)
        .fontWeight(TYPE_READER_APPEARANCE_RETAINED_STEPPER_ROW_VALUE_SECONDARY.fontWeight)
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
        .textAlign(TextAlign.Center)
        .border({ width: { left: 1, right: 1 }, color: readerAppColor('app.border.stepper', this.appThemeScheme) })
        .position({ x: Math.max(0, this.stepperValueX), y: this.stepperValueTop })
        .hitTestBehavior(HitTestMode.None);
      this.stepButton(metric, 1, Math.max(0, this.stepperPlusX));
    }
    .width(Math.max(0, this.sectionWidth - 6))
    .height(this.stepperRowHeight)
    .border({ width: { bottom: metric === 'letterSpacing' ? 0 : 1 }, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .position({ x: 3, y: y });
  }

  @Builder
  private stepButton(metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection, x: number) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(direction < 0 ? '−' : '+')
        .width(this.stepButtonTextWidth)
        .height(this.stepButtonTextHeight)
        .fontFamily(TYPE_READER_APPEARANCE_RETAINED_STEP_BUTTON_VALUE.fontFamily)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_STEP_BUTTON_VALUE.fontSizeFp)
        .fontWeight(TYPE_READER_APPEARANCE_RETAINED_STEP_BUTTON_VALUE.fontWeight)
        .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
        .textAlign(TextAlign.Center);
    }
    .id(readerAppearanceMetricStepNativeId(metric, direction))
    .width(this.stepButtonWidth)
    .height(this.stepperRowHeight - this.stepperOffset)
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(0)
    .position({ x: x, y: this.stepperOffset })
    .opacity(readerAppearanceCanStep(this.displaySnapshot, metric, direction) ? 1 : 0.38)
    .enabled(readerAppearanceCanStep(this.displaySnapshot, metric, direction))
    .accessibilityText(`${readerAppearanceMetricLabelText(metric)}${direction < 0 ? '减小' : '增大'}`)
    .onClick((): void => {
      if (this.fullInputReady && readerAppearanceCanStep(this.displaySnapshot, metric, direction)) {
        this.onMetricStep(metric, direction);
      }
    });
  }
}

@Component
export struct ReaderControlAppearanceSelectOverlay {
  @Prop openSelect: string = '';
  @Prop selectClosing: boolean = false;
  @Prop actorIdentity: string = '';
  @Prop selectValue: string = '';
  @Prop selectAnchorX: number = 0;
  @Prop selectAnchorY: number = 0;
  @Prop selectAnchorHeight: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop reduceMotion: boolean = false;
  @Prop selectFocusId: string = '';

  onClose: () => void = (): void => {};
  onCommit: (value: string, identity: string) => void = (_value: string, _identity: string): void => {};
  onDismiss: (identity: string) => void = (_identity: string): void => {};

  build() {
    if (this.openSelect !== '') {
      Stack({ alignContent: Alignment.TopStart }) {
        Row()
          .width('100%')
          .height('100%')
          .backgroundColor(Color.Transparent)
          .zIndex(9)
          .accessibilityLevel('no')
          .onClick(this.onClose);
        ForEach([this.actorIdentity], (_actor: string): void => {
          ReaderSelectPanel({
            value: this.selectValue,
            options: readerAppearanceSelectOptions(this.openSelect),
            x: this.selectAnchorX,
            y: this.selectAnchorY,
            variant: 'appearanceLibrary',
            reduceMotion: this.reduceMotion,
            controlWidth: APPEARANCE_SELECT_MENU_WIDTH,
            hostRightVp: this.availableWidth,
            hostBottomVp: this.availableHeight,
            maxPanelHeight: this.selectAnchorHeight,
            focusIdPrefix: `${this.selectFocusId}:menu:${_actor}`,
            nativeAnchorId: 'reader-control-appearance-overlay',
            closing: this.selectClosing,
            selectionId: _actor,
            onCommit: this.onCommit,
            onDismiss: (identity: string): void => this.onDismiss(identity),
          });
        }, (actor: string): string => actor);
      }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
    }
  }
}
