import { LengthMetrics } from '@kit.ArkUI';
import { motionAnimateParam } from '../foundation/MotionSpec';
import { readerMotionReducedFadeParam } from '../foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerPressAnimation, readerPressOpacity, readerPressScale,
  ReaderPressTarget, readerPressTarget } from '../foundation/ReaderPressMotion';
import { readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../foundation/ReaderTokens';
import {
  TYPE_APP_SEGMENT_LABEL,
  TYPE_APP_SEGMENT_LABEL_SELECTED,
  TYPE_SHELF_FILTER_LABEL,
} from '../foundation/ReaderTypography';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { ReaderPostLayoutFrame } from '../layout/ReaderPostLayoutFrame';
import { readerPageAreaLength } from '../layout/ReaderPageShell';
import { ReaderActionAccessibility, readerUnionTouchRegion } from './ReaderActionAccessibility';
import { triggerReaderHaptic } from './ReaderTouchHaptic';
import {
  COMPACT_OPTION_CHIP_BORDER,
  COMPACT_OPTION_CHIP_GAP,
  COMPACT_OPTION_CHIP_PADDING,
  COMPACT_OPTION_CHIP_ROW_GAP,
  OPTION_STACKED_GAP,
  optionChipHeight,
  optionGroupMinRowWidth,
  resolveGrooveThumbTrackWidth,
  resolveSegmentThumbMetrics,
  resolveStackedOptionColumnCount,
  shouldStackOptionGroup,
  type ReaderOptionChoice,
  type SegmentThumbMetrics,
} from './ReaderOptionGroupGeometry';

export type { ReaderOptionChoice } from './ReaderOptionGroupGeometry';

export type ReaderOptionGroupVariant = 'groove' | 'chips';
export type ReaderOptionGroupRadiusKind = 'pill' | 'rect';
export type ReaderOptionGroupSurfaceContext = 'card' | 'paper';

const GROOVE_INSET_VP = 3;

interface StackedOptionSlot {
  readonly key: string;
  readonly choice?: ReaderOptionChoice;
  readonly placeholder: boolean;
}

@Component
export struct ReaderOptionGroup {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerReduceMotion') @Watch('syncThumb') private reduceMotion: boolean = false;
  @StorageLink('readerWindowLayoutRevision') private windowRevision: number = 0;

  @Prop @Watch('resetPress') variant: ReaderOptionGroupVariant = 'chips';
  @Prop radiusKind: ReaderOptionGroupRadiusKind = 'pill';
  @Prop surfaceContext: ReaderOptionGroupSurfaceContext = 'paper';
  @Prop @Watch('syncThumb') choices: ReaderOptionChoice[] = [];
  @Prop @Watch('moveThumb') selectedId: string = '';
  @Prop idPrefix: string = '';
  @Prop groupAccessibilityLabel: string = '';
  @Prop @Watch('resetPress') actionEnabled: boolean = true;
  @Prop controlWidth: number = 0;
  @Prop availableWidth: number = 0;
  /** Filter groups opt into content-sized compact chips that stay left-aligned. */
  @Prop compact: boolean = false;
  // A scrolling host owns the delay, release flash and cancellation for all of its rows.
  scrollPress: ReaderDelayedRowPress | undefined = undefined;
  @Prop scrollPressedKey: string = '';
  onSelect: (id: string) => void = (_id: string): void => {};

  @State private press: ReaderPressTarget | undefined = undefined;
  @State private thumbLane: number = 0;
  @State private thumbOpacity: number = 1;
  @State private measuredTrackWidth: number = 0;
  @State private measuredHostWidth: number = 0;
  private thumbGeneration: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.syncThumb();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.resetPress();
    this.thumbGeneration += 1;
  }

  private systemFontScale(): number {
    const scale = this.windowRevision < 0 ? 1 : readerWindowMetrics().systemFontScale;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private effectiveWidth(): number {
    return resolveGrooveThumbTrackWidth(0, this.controlWidth, this.availableWidth, this.measuredHostWidth);
  }

  private minSingleRowWidth(): number {
    return optionGroupMinRowWidth(
      this.choices,
      this.systemFontScale(),
      this.variant === 'chips',
      this.variant === 'groove' || !this.compact,
    );
  }

  private isStacked(): boolean {
    return shouldStackOptionGroup(this.systemFontScale(), this.effectiveWidth(), this.minSingleRowWidth());
  }

  private stackedColumnCount(): number {
    return resolveStackedOptionColumnCount(this.effectiveWidth(), this.systemFontScale());
  }

  private stackedRows(): StackedOptionSlot[][] {
    const columns = this.stackedColumnCount();
    const rows: StackedOptionSlot[][] = [];
    for (let start = 0; start < this.choices.length; start += columns) {
      const row: StackedOptionSlot[] = [];
      for (let offset = 0; offset < columns; offset += 1) {
        const choice = this.choices[start + offset];
        if (choice === undefined) {
          row.push({ key: `placeholder-${start + offset}`, placeholder: true });
        } else {
          row.push({ key: choice.id, choice, placeholder: false });
        }
      }
      rows.push(row);
    }
    return rows;
  }

  private chipHeight(stacked: boolean): number {
    return optionChipHeight(this.systemFontScale(), stacked);
  }

  private grooveHeight(): number {
    const scale = this.systemFontScale();
    const lh = TYPE_APP_SEGMENT_LABEL.lineHeightFp ?? 16;
    return readerScaledControlHeight(34, lh, scale);
  }

  private selectedIndex(): number {
    const index = this.choices.findIndex((item: ReaderOptionChoice): boolean => item.id === this.selectedId);
    return index >= 0 ? index : 0;
  }

  private resetPress(): void { this.press = undefined; }

  private choicePressKey(choice: ReaderOptionChoice): string {
    return this.choiceId(choice) || choice.id;
  }

  private choicePressed(choice: ReaderOptionChoice): boolean {
    if (!this.actionEnabled) return false;
    return this.scrollPress === undefined ? this.press?.key === choice.id :
      this.scrollPressedKey.length > 0 && this.scrollPressedKey === this.choicePressKey(choice);
  }

  private observeChoice(event: TouchEvent, choice: ReaderOptionChoice): void {
    if (!this.mounted || !this.actionEnabled) return;
    if (this.scrollPress !== undefined) {
      this.scrollPress.observe(event, this.choicePressKey(choice), true);
      return;
    }
    this.press = readerPressTarget(event, this.press, choice.id, true);
  }

  private syncThumb(): void {
    this.resetPress();
    this.thumbGeneration += 1;
    this.thumbLane = this.selectedIndex();
    this.thumbOpacity = 1;
  }

  private moveThumb(): void {
    if (!this.mounted) return;
    const lane = this.selectedIndex();
    if (lane === this.thumbLane) return;
    if (this.variant !== 'groove' || this.isStacked()) {
      this.syncThumb();
      return;
    }
    try {
      const context = this.getUIContext();
      if (!this.reduceMotion) {
        context.animateTo(motionAnimateParam('app.navigation.pill'), (): void => {
          this.thumbLane = lane;
        });
        return;
      }
      const generation = ++this.thumbGeneration;
      this.thumbOpacity = 0;
      this.thumbLane = lane;
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.mounted || generation !== this.thumbGeneration) return;
        try {
          context.animateTo(readerMotionReducedFadeParam(), (): void => {
            this.thumbOpacity = 1;
          });
        } catch (_) {
          this.thumbOpacity = 1;
        }
      }));
    } catch (_) {
      this.syncThumb();
    }
  }

  private thumbMetrics(): SegmentThumbMetrics {
    const trackWidth = resolveGrooveThumbTrackWidth(
      this.measuredTrackWidth,
      this.controlWidth,
      this.availableWidth,
      this.measuredHostWidth,
    );
    return resolveSegmentThumbMetrics(trackWidth, GROOVE_INSET_VP, this.choices.length, this.thumbLane);
  }

  private thumbShadow(): ShadowOptions {
    const observed = this.windowRevision < 0 ? 1 : readerWindowMetrics().densityPixels;
    const density = Number.isFinite(observed) && observed > 0 ? observed : 1;
    return {
      radius: 3.5 * density,
      color: readerAppColor('app.shadow.cover', this.appThemeScheme),
      offsetX: 0,
      offsetY: 1.5 * density,
    };
  }

  // ForEach retains the original chip while streaming counts change its label.
  private liveChoice(id: string): ReaderOptionChoice | undefined {
    return this.choices.find((item: ReaderOptionChoice): boolean => item.id === id);
  }

  private choiceId(choice: ReaderOptionChoice): string {
    const controlId = this.liveChoice(choice.id)?.controlId;
    if (controlId !== undefined && controlId.length > 0) {
      return controlId;
    }
    if (this.idPrefix.length > 0) {
      return `${this.idPrefix}-${choice.id}`;
    }
    return '';
  }

  private choiceAccessibility(choice: ReaderOptionChoice): string {
    if (choice.accessibilityLabel !== undefined && choice.accessibilityLabel.length > 0) {
      return choice.accessibilityLabel;
    }
    return this.groupAccessibilityLabel.length > 0
      ? `${this.groupAccessibilityLabel}：${choice.label}`
      : choice.label;
  }

  private choiceKey(choice: ReaderOptionChoice, index: number): string {
    return `${index}:${choice.id}:${choice.label}:${choice.accessibilityLabel ?? ''}:${choice.controlId ?? ''}`;
  }

  private selectChoice(choice: ReaderOptionChoice): void {
    if (!this.mounted || !this.actionEnabled) return;
    const liveChoice = this.liveChoice(choice.id);
    if (liveChoice === undefined) return;
    if (liveChoice.id !== this.selectedId) {
      triggerReaderHaptic('tick', this.reduceMotion);
    }
    this.onSelect(liveChoice.id);
  }

  @Builder
  private chipButton(choice: ReaderOptionChoice, stacked: boolean) {
    Button({ type: this.radiusKind === 'pill' ? ButtonType.Capsule : ButtonType.Normal, stateEffect: false }) {
      Text(this.liveChoice(choice.id)?.label ?? '')
        .fontFamily(TYPE_SHELF_FILTER_LABEL.fontFamily)
        .fontWeight(TYPE_SHELF_FILTER_LABEL.fontWeight)
        .fontSize(TYPE_SHELF_FILTER_LABEL.fontSizeFp)
        .lineHeight(`${TYPE_SHELF_FILTER_LABEL.lineHeightFp ?? 18}fp`)
        .fontColor(readerAppColor(
          choice.id === this.selectedId ? 'TOK_ON_PRIMARY' : 'TOK_INK',
          this.appThemeScheme,
        ))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(TextAlign.Center)
        .accessibilityLevel('no');
    }
    .scale(readerPressScale(this.choicePressed(choice), this.reduceMotion))
    .opacity(readerPressOpacity(this.choicePressed(choice), this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .layoutWeight(1)
    .padding({ left: stacked ? 12 : 8, right: stacked ? 12 : 8, top: 4, bottom: 4 })
    .constraintSize(stacked
      ? { minWidth: 44, minHeight: this.chipHeight(true) }
      : { minWidth: 44, minHeight: this.chipHeight(false) })
    .border({
      width: TOK_BORDER_W,
      color: readerAppColor(
        choice.id === this.selectedId ? 'TOK_PRIMARY_DARK' : 'TOK_LINE',
        this.appThemeScheme,
      ),
    })
    .borderRadius(this.radiusKind === 'pill' ? 999 : 8)
    .enabled(this.actionEnabled)
    .responseRegion(readerUnionTouchRegion(stacked ? '100%' : '100%', this.chipHeight(stacked)))
    .id(this.choiceId(choice))
    .attributeModifier(new ReaderActionAccessibility(
      this.choiceAccessibility(this.liveChoice(choice.id) ?? choice),
      this.actionEnabled,
      choice.id === this.selectedId,
      true,
      new ReaderPressFeedback(
        readerAppColor(
          choice.id === this.selectedId
            ? 'TOK_PRIMARY_DARK'
            : (this.surfaceContext === 'card' ? 'TOK_PAPER' : 'TOK_CARD_BG'),
          this.appThemeScheme,
        ),
        this.appThemeScheme,
        this.radiusKind === 'pill' ? 999 : 8,
        this.radiusKind === 'pill' ? 999 : 8,
        this.actionEnabled,
        this.choicePressed(choice),
        this.scrollPress === undefined,
      ),
      'nativeButton',
    ))
    .onTouch((event: TouchEvent): void => this.observeChoice(event, choice))
    .onClick((): void => this.selectChoice(choice));
  }

  @Builder
  private compactChipButton(choice: ReaderOptionChoice) {
    Button({ type: this.radiusKind === 'pill' ? ButtonType.Capsule : ButtonType.Normal, stateEffect: false }) {
      Text(this.liveChoice(choice.id)?.label ?? '')
        .fontFamily(TYPE_SHELF_FILTER_LABEL.fontFamily)
        .fontWeight(TYPE_SHELF_FILTER_LABEL.fontWeight)
        .fontSize(TYPE_SHELF_FILTER_LABEL.fontSizeFp)
        .lineHeight(`${TYPE_SHELF_FILTER_LABEL.lineHeightFp ?? 18}fp`)
        .fontColor(readerAppColor(
          choice.id === this.selectedId ? 'TOK_ON_PRIMARY' : 'TOK_INK',
          this.appThemeScheme,
        ))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(TextAlign.Center)
        .accessibilityLevel('no');
    }
    .flexShrink(0)
    .scale(readerPressScale(this.choicePressed(choice), this.reduceMotion))
    .opacity(readerPressOpacity(this.choicePressed(choice), this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .padding({ left: COMPACT_OPTION_CHIP_PADDING, right: COMPACT_OPTION_CHIP_PADDING, top: 4, bottom: 4 })
    .constraintSize({ minWidth: 44, minHeight: this.chipHeight(false) })
    .border({
      width: COMPACT_OPTION_CHIP_BORDER,
      color: readerAppColor(
        choice.id === this.selectedId ? 'TOK_PRIMARY_DARK' : 'TOK_LINE',
        this.appThemeScheme,
      ),
    })
    .borderRadius(this.radiusKind === 'pill' ? 999 : 8)
    .enabled(this.actionEnabled)
    .responseRegion(readerUnionTouchRegion('100%', this.chipHeight(false)))
    .id(this.choiceId(choice))
    .attributeModifier(new ReaderActionAccessibility(
      this.choiceAccessibility(this.liveChoice(choice.id) ?? choice),
      this.actionEnabled,
      choice.id === this.selectedId,
      true,
      new ReaderPressFeedback(
        readerAppColor(
          choice.id === this.selectedId
            ? 'TOK_PRIMARY_DARK'
            : (this.surfaceContext === 'card' ? 'TOK_PAPER' : 'TOK_CARD_BG'),
          this.appThemeScheme,
        ),
        this.appThemeScheme,
        this.radiusKind === 'pill' ? 999 : 8,
        this.radiusKind === 'pill' ? 999 : 8,
        this.actionEnabled,
        this.choicePressed(choice),
        this.scrollPress === undefined,
      ),
      'nativeButton',
    ))
    .onTouch((event: TouchEvent): void => this.observeChoice(event, choice))
    .onClick((): void => this.selectChoice(choice));
  }

  @Builder
  private chipsRow() {
    if (this.compact) {
      // Each chip already includes its group context in its accessible label.
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(COMPACT_OPTION_CHIP_GAP), cross: LengthMetrics.vp(COMPACT_OPTION_CHIP_ROW_GAP) } }) {
        ForEach(this.choices, (choice: ReaderOptionChoice): void => {
          this.compactChipButton(choice);
        }, (choice: ReaderOptionChoice): string => choice.id);
      }
      .width(this.controlWidth > 0 ? this.controlWidth : '100%');
    } else if (this.isStacked()) {
      Column({ space: OPTION_STACKED_GAP }) {
        ForEach(this.stackedRows(), (row: StackedOptionSlot[], rowIndex: number): void => {
          Row({ space: OPTION_STACKED_GAP }) {
            ForEach(row, (slot: StackedOptionSlot): void => {
              if (slot.placeholder || slot.choice === undefined) {
                Blank().layoutWeight(1).accessibilityLevel('no');
              } else {
                this.chipButton(slot.choice, true);
              }
            }, (slot: StackedOptionSlot): string => slot.key);
          }
          .width('100%')
          .alignItems(VerticalAlign.Center);
        }, (row: StackedOptionSlot[], rowIndex: number): string =>
          `row-${rowIndex}-${row.map((s: StackedOptionSlot): string => s.key).join('|')}`);
      }
      .width(this.controlWidth > 0 ? this.controlWidth : '100%')
      .accessibilityGroup(true)
      .accessibilityText(this.groupAccessibilityLabel);
    } else {
      Row({ space: 6 }) {
        ForEach(this.choices, (choice: ReaderOptionChoice): void => {
          this.chipButton(choice, false);
        }, (choice: ReaderOptionChoice): string => choice.id);
      }
      .width(this.controlWidth > 0 ? this.controlWidth : '100%')
      .alignItems(VerticalAlign.Center)
      .accessibilityGroup(true)
      .accessibilityText(this.groupAccessibilityLabel);
    }
  }

  private grooveSlotHeight(): number {
    return Math.max(16, this.grooveHeight() - GROOVE_INSET_VP * 2);
  }

  private grooveSlotRadius(): number {
    return this.radiusKind === 'pill' ? this.grooveSlotHeight() / 2 : 8;
  }

  @Builder
  private grooveControl() {
    Stack({ alignContent: Alignment.Center }) {
      // Layer 1: Subtle bottom catchlight under the recessed track.
      Row()
        .width('100%')
        .height(this.grooveHeight())
        .borderRadius(this.radiusKind === 'pill' ? this.grooveHeight() / 2 : 10)
        .translate({ y: 0.75 })
        .backgroundColor(readerAppColor(
          this.appThemeScheme === 'night' ? 'TOK_LINE' : 'TOK_SURFACE_ELEVATED',
          this.appThemeScheme,
        ))
        .opacity(this.appThemeScheme === 'night' ? 1 : 0.85)
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);

      // Layer 2: Solid groove base (separate from linearGradient so backgroundColor is preserved).
      Row()
        .width('100%')
        .height(this.grooveHeight())
        .borderRadius(this.radiusKind === 'pill' ? this.grooveHeight() / 2 : 10)
        .backgroundColor(readerAppColor('app.segment.surface', this.appThemeScheme))
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);

      // Layer 3: Inner top depth shade + perimeter rim border.
      Row()
        .width('100%')
        .height(this.grooveHeight())
        .borderRadius(this.radiusKind === 'pill' ? this.grooveHeight() / 2 : 10)
        .clip(true)
        .linearGradient({
          direction: GradientDirection.Bottom,
          colors: [
            [readerAppColor(
              this.appThemeScheme === 'night' ? 'app.segment.border' : 'app.chrome.raisedShadowAmbient',
              this.appThemeScheme,
            ), 0.0],
            [readerAppColor('app.surface.transparent', this.appThemeScheme), 0.42],
          ],
        })
        .border({ width: 0.75, color: readerAppColor('app.segment.border', this.appThemeScheme) })
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);

      // Layer 4: Elevated sliding thumb.
      if (this.thumbMetrics().visible) {
        Stack({ alignContent: Alignment.Start }) {
          Row()
            .width(this.thumbMetrics().width)
            .height(this.grooveSlotHeight())
            .borderRadius(this.grooveSlotRadius())
            .backgroundColor(readerAppColor('app.segment.selected', this.appThemeScheme))
            .border({ width: 0.5, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
            .shadow(this.thumbShadow())
            .translate({ x: this.thumbMetrics().offsetX })
            .opacity(this.thumbOpacity)
            .accessibilityLevel('no')
            .hitTestBehavior(HitTestMode.None);
        }
        .width('100%')
        .height(this.grooveSlotHeight())
        .padding({ left: GROOVE_INSET_VP, right: GROOVE_INSET_VP })
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);
      } else if (this.choices.length > 0) {
        Row() {
          if (this.thumbLane > 0) {
            Blank().layoutWeight(this.thumbLane).accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
          }
          Row()
            .layoutWeight(1)
            .height(this.grooveSlotHeight())
            .borderRadius(this.grooveSlotRadius())
            .backgroundColor(readerAppColor('app.segment.selected', this.appThemeScheme))
            .border({ width: 0.5, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
            .shadow(this.thumbShadow())
            .opacity(this.thumbOpacity)
            .accessibilityLevel('no')
            .hitTestBehavior(HitTestMode.None);
          if (this.choices.length - 1 - this.thumbLane > 0) {
            Blank().layoutWeight(this.choices.length - 1 - this.thumbLane).accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
          }
        }
        .width('100%')
        .height(this.grooveSlotHeight())
        .padding({ left: GROOVE_INSET_VP, right: GROOVE_INSET_VP })
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);
      }

      // Layer 5: Foreground option slots.
      Row() {
        ForEach(this.choices, (choice: ReaderOptionChoice): void => {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Text(choice.label)
              .fontFamily(
                choice.id === this.selectedId
                  ? TYPE_APP_SEGMENT_LABEL_SELECTED.fontFamily
                  : TYPE_APP_SEGMENT_LABEL.fontFamily,
              )
              .fontWeight(
                choice.id === this.selectedId
                  ? TYPE_APP_SEGMENT_LABEL_SELECTED.fontWeight
                  : TYPE_APP_SEGMENT_LABEL.fontWeight,
              )
              .fontSize(TYPE_APP_SEGMENT_LABEL.fontSizeFp)
              .lineHeight(`${TYPE_APP_SEGMENT_LABEL.lineHeightFp ?? 16}fp`)
              .fontColor(readerAppColor(
                choice.id === this.selectedId ? 'app.segment.activeText' : 'app.segment.inactiveText',
                this.appThemeScheme,
              ))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .textAlign(TextAlign.Center)
              .accessibilityLevel('no');
          }
          .scale(readerPressScale(this.choicePressed(choice), this.reduceMotion))
          .opacity(readerPressOpacity(this.choicePressed(choice), this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .layoutWeight(1)
          .height('100%')
          .padding({ left: 6, right: 6 })
          .attributeModifier(new ReaderPressFeedback(
            Color.Transparent,
            this.appThemeScheme,
            this.grooveSlotRadius(),
            this.grooveSlotRadius(),
            this.actionEnabled,
            this.choicePressed(choice),
            this.scrollPress === undefined,
          ))
          .enabled(this.actionEnabled)
          .responseRegion(readerUnionTouchRegion('100%', this.grooveSlotHeight()))
          .id(this.choiceId(choice))
          .accessibilityRole(AccessibilityRoleType.RADIO)
          .accessibilitySelected(choice.id === this.selectedId)
          .accessibilityText(this.choiceAccessibility(choice))
          .onTouch((event: TouchEvent): void => this.observeChoice(event, choice))
          .onClick((): void => this.selectChoice(choice));
        }, (choice: ReaderOptionChoice, index: number): string => this.choiceKey(choice, index));
      }
      .width('100%')
      .height(this.grooveHeight())
      .padding({
        left: GROOVE_INSET_VP,
        right: GROOVE_INSET_VP,
        top: GROOVE_INSET_VP,
        bottom: GROOVE_INSET_VP,
      })
      .alignItems(VerticalAlign.Center)
      .accessibilityGroup(true)
      .accessibilityText(this.groupAccessibilityLabel);
    }
    .width(this.controlWidth > 0 ? this.controlWidth : '100%')
    .height(this.grooveHeight())
    .onAreaChange((_oldArea: Area, newArea: Area): void => {
      const w = readerPageAreaLength(newArea.width);
      if (Number.isFinite(w) && w > 0 && Math.abs(w - this.measuredTrackWidth) >= 0.1) {
        this.measuredTrackWidth = w;
      }
    });
  }

  build() {
    Column() {
      if (this.variant === 'groove' && !this.isStacked()) {
        this.grooveControl();
      } else {
        this.chipsRow();
      }
    }
    .width(this.controlWidth > 0 ? this.controlWidth : '100%')
    .onAreaChange((_oldArea: Area, newArea: Area): void => {
      const w = readerPageAreaLength(newArea.width);
      if (Number.isFinite(w) && w > 0 && Math.abs(w - this.measuredHostWidth) >= 0.5) {
        this.measuredHostWidth = w;
      }
    });
  }
}
