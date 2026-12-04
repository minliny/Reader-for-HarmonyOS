import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_READER_PANEL_CAPTION,
} from '../../../ui/foundation/ReaderTypography';
import {
  readerAppColor,
  readerThemeDefinition,
  type ReaderThemeScheme,
} from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  READER_CONTROL_APPEARANCE_THEMES,
  readerControlAppearanceThemeLabel,
  readerControlAppearanceThemeScheme,
  readerControlAppearanceThemeSwatch,
} from './ReaderControlAppearanceStyle';
import {
  readerControlAppearanceThemeActionLabel,
  readerControlAppearanceThemeSummary,
} from './ReaderControlAppearanceMinimum';
import { ReaderIslandAction, ReaderIslandControlFrame, ReaderIslandSwitchRow } from './ReaderIslandControlStyle';
import { ReaderIslandCapsuleStepper } from './ReaderIslandRefinedControls';
import {
  READER_CONTROL_ISLAND_FONT_TARGET_HEIGHT,
  readerControlIslandFontGrid,
  type ReaderControlIslandFontGrid,
} from './ReaderControlAppearanceGeometry';
import {
  createDefaultReaderAppearanceSnapshot,
  isReaderAppearanceFont,
  readerAppearanceCanStep,
  type ReaderAppearanceAlignment,
  type ReaderAppearanceFont,
  type ReaderAppearanceFontSlot,
  type ReaderAppearanceMetric,
  type ReaderAppearanceSnapshot,
  type ReaderAppearanceStepDirection,
  type ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontSlotLabel } from './ReaderAppearanceRenderStyle';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import {
  readerAppearanceMetricLabelText,
  readerAppearanceMetricStepNativeId,
  readerAppearanceMetricValueNativeId,
  readerAppearanceMetricValueText,
  readerAppearanceSelectOptions,
  type ReaderControlAppearancePoint,
} from './ReaderControlAppearanceHelpers';

@Component
export struct ReaderControlAppearanceMoreSheet {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop moreSheetMode: boolean = false;
  @Prop fontScale: number = 1;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop displaySnapshot: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop chineseConversionMode: ReaderChineseConversionMode = 'none';
  @Prop chineseConversionIdentity: string = '';
  @Prop indentValue: string = '';
  @Prop languageValue: string = '';
  @Prop fontOrder: ReaderAppearanceFontSlot[] = [];
  @Prop draggedFontId: string = '';
  @Prop draggedFontOffsetX: number = 0;
  @Prop draggedFontOffsetY: number = 0;
  @Prop fontMotionTimeMs: number = 0;
  @Prop readyPreviewFamilies: string[] = [];

  islandScroller: Scroller = new Scroller();
  moduleRootId: string = 'reader-control-module-appearance';
  fontGridId: string = 'reader-control-font-grid';

  onOpenMore: () => void = (): void => {};
  onThemeChange: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};
  onRequestDefaultTheme: (day: boolean) => void = (_day: boolean): void => {};
  onFontChange: (font: ReaderAppearanceFont) => void = (_font: ReaderAppearanceFont): void => {};
  onCustomFontImport: () => void = (): void => {};
  onMetricStep: (metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection) => void =
    (_metric: ReaderAppearanceMetric, _direction: ReaderAppearanceStepDirection): void => {};
  onApplySelect: (kind: string, value: string, conversionIdentity: string) => void =
    (_kind: string, _value: string, _conversionIdentity: string): void => {};
  onAlignmentRequest: (current: ReaderAppearanceAlignment) => void =
    (_current: ReaderAppearanceAlignment): void => {};
  onRequestVisibleFontPreview: (font: ReaderAppearanceFontSlot) => void =
    (_font: ReaderAppearanceFontSlot): void => {};
  onFontTouch: (font: ReaderAppearanceFontSlot, event: TouchEvent) => void =
    (_font: ReaderAppearanceFontSlot, _event: TouchEvent): void => {};
  onBeginFontDrag: (font: ReaderAppearanceFontSlot) => void =
    (_font: ReaderAppearanceFontSlot): void => {};
  onCancelFontDrag: () => void = (): void => {};
  isFontInputEnabled: (font: ReaderAppearanceFontSlot) => boolean =
    (_font: ReaderAppearanceFontSlot): boolean => false;
  isSuppressFontClick: () => boolean = (): boolean => false;
  computeFontCellPosition: (font: ReaderAppearanceFontSlot) => ReaderControlAppearancePoint =
    (_font: ReaderAppearanceFontSlot): ReaderControlAppearancePoint => ({ x: 0, y: 0 });
  resolveVisiblePreviewFamily: (font: ReaderAppearanceFontSlot) => string =
    (_font: ReaderAppearanceFontSlot): string => 'HarmonyOS Sans';

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  private shouldScrollAppearanceIsland(): boolean {
    return this.availableHeight < 180 || this.fontScale >= 1.3;
  }

  private quickIslandFonts(): ReaderAppearanceFontSlot[] {
    return this.fontOrder.filter((slot: ReaderAppearanceFontSlot): boolean => slot !== 'import').slice(0, 4);
  }

  private activeFont(font: ReaderAppearanceFontSlot): boolean {
    return font !== 'import' && this.displaySnapshot.font === font;
  }

  private islandFontGrid(): ReaderControlIslandFontGrid {
    const inset = this.moreSheetMode ? 60 : 16;
    return readerControlIslandFontGrid(Math.max(0, this.availableWidth - inset - TOK_BORDER_W * 2));
  }

  private islandFontGridHeight(): number {
    const grid = this.islandFontGrid();
    const rows = Math.ceil(this.fontOrder.length / grid.columns);
    return Math.max(0, rows - 1) * grid.rowStride + READER_CONTROL_ISLAND_FONT_TARGET_HEIGHT;
  }

  private selectValue(kind: string): string {
    return kind === 'indent' ? this.indentValue : this.languageValue;
  }

  build() {
    if (this.moreSheetMode) {
      this.moreSheetContent();
    } else {
      this.islandContent();
    }
  }

  @Builder
  private compactIslandCard(fillHeight: boolean) {
    Column({ space: fillHeight ? 0 : 10 }) {
      Row({ space: 6 }) {
        Text('字号')
          .fontSize(12.5)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .lineHeight('16fp');
        ReaderIslandCapsuleStepper({
          scheme: this.appThemeScheme,
          valueLabel: readerAppearanceMetricValueText(this.displaySnapshot, 'fontSize'),
          minusLabel: 'A−',
          plusLabel: 'A+',
          minusAvailable: readerAppearanceCanStep(this.displaySnapshot, 'fontSize', -1),
          plusAvailable: readerAppearanceCanStep(this.displaySnapshot, 'fontSize', 1),
          enabledInput: this.inputEnabled,
          reduceMotion: this.reduceMotion,
          minusId: readerAppearanceMetricStepNativeId('fontSize', -1),
          valueId: readerAppearanceMetricValueNativeId('fontSize') ??
            'reader-control-appearance-metric-value-fontSize',
          plusId: readerAppearanceMetricStepNativeId('fontSize', 1),
          minusAccessibleLabel: '减小字号',
          plusAccessibleLabel: '增大字号',
          onMinus: (): void => {
            if (this.inputEnabled && readerAppearanceCanStep(this.displaySnapshot, 'fontSize', -1)) {
              this.onMetricStep('fontSize', -1);
            }
          },
          onPlus: (): void => {
            if (this.inputEnabled && readerAppearanceCanStep(this.displaySnapshot, 'fontSize', 1)) {
              this.onMetricStep('fontSize', 1);
            }
          },
        });
        Blank().layoutWeight(1);
        Button({ type: ButtonType.Normal, stateEffect: true }) {
          Row({ space: 2 }) {
            Text('更多')
              .fontSize(12)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme))
              .lineHeight('16fp');
            Text('›')
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme))
              .lineHeight('16fp');
          }
        }
        .id('reader-control-appearance-more')
        .height(32)
        .padding({ left: 11, right: 9 })
        .borderRadius(16)
        .backgroundColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appThemeScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
        .enabled(true)
        .accessibilityText('更多外观与排版设置')
        .onClick((): void => { if (this.inputEnabled) this.onOpenMore(); });
      }.width('100%').alignItems(VerticalAlign.Center);

      this.islandThemeRow(this.appThemeScheme === 'night' ? 'night' : 'day');

      Row({ space: 6 }) {
        ForEach(this.quickIslandFonts(), (font: ReaderAppearanceFontSlot) => {
          Button({ type: ButtonType.Normal, stateEffect: true }) {
            Text(readerAppearanceFontSlotLabel(this.displaySnapshot, font))
              .fontFamily(this.resolveVisiblePreviewFamily(font))
              .fontSize(12)
              .fontWeight(this.activeFont(font) ? FontWeight.Medium : FontWeight.Regular)
              .fontColor(readerAppColor(this.activeFont(font) ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appThemeScheme))
              .lineHeight('16fp')
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          .id('reader-control-font-' + font)
          .layoutWeight(1)
          .height(34)
          .padding({ left: 6, right: 6 })
          .borderRadius(10)
          .backgroundColor(readerAppColor(this.activeFont(font) ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appThemeScheme))
          .border({
            width: TOK_BORDER_W,
            color: readerAppColor(this.activeFont(font) ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appThemeScheme),
          })
          .enabled(true)
          .accessibilityText(readerAppearanceFontSlotLabel(this.displaySnapshot, font))
          .accessibilitySelected(this.activeFont(font))
          .onVisibleAreaChange([0, 0.25], (visible: boolean, ratio: number): void => {
            if (visible && ratio >= 0.25) this.onRequestVisibleFontPreview(font);
          })
          .onClick((): void => {
            if (this.inputEnabled && isReaderAppearanceFont(font)) this.onFontChange(font);
          });
        }, (font: ReaderAppearanceFontSlot): string => font);
      }.width('100%');
    }
    .width('100%')
    .height(fillHeight ? '100%' : undefined)
    .justifyContent(fillHeight ? FlexAlign.SpaceBetween : FlexAlign.Start)
    .padding({ left: 10, right: 10, top: 10, bottom: 10 })
    .borderRadius(14)
    .backgroundColor(this.isFrostedInner() ?
      readerFrostedInnerSurfaceColor('card', this.appThemeScheme) :
      readerAppColor('TOK_READ_SURFACE', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) });
  }

  @Builder
  private islandContent() {
    Column() {
      if (this.shouldScrollAppearanceIsland()) {
        Scroll(this.islandScroller) {
          this.compactIslandCard(false);
        }
        .width('100%').height('100%')
        .scrollBar(BarState.Off).edgeEffect(EdgeEffect.None);
      } else {
        this.compactIslandCard(true);
      }
    }
    .id(this.moduleRootId)
    .width(this.availableWidth)
    .height(this.availableHeight)
    .clip(true)
    .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private moreSheetContent() {
    Column({ space: 12 }) {
      Column({ space: 8 }) {
        Row() {
          Text('阅读纸底')
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
            .lineHeight('20fp')
            .layoutWeight(1);
          Text(readerControlAppearanceThemeSummary(this.displaySnapshot))
            .fontSize(12)
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
            .lineHeight('18fp')
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }.width('100%');
        this.islandThemeRow('day');
        this.islandThemeRow('night');
        Row({ space: 8 }) {
          this.islandDefaultTheme(true);
          this.islandDefaultTheme(false);
        }.width('100%');
      }
      .width('100%')
      .padding(14)
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) });

      Column({ space: 8 }) {
        Text('字体与排序（长按拖拽顺序）')
          .width('100%')
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .lineHeight('20fp');
        Stack({ alignContent: Alignment.TopStart }) {
          ForEach(this.fontOrder, (font: ReaderAppearanceFontSlot) => {
            this.islandFont(font);
          }, (font: ReaderAppearanceFontSlot): string => font);
        }.width('100%').height(this.islandFontGridHeight());
      }
      .id(this.fontGridId)
      .width('100%')
      .padding(14)
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) });

      Column({ space: 6 }) {
        Text('精细排版')
          .width('100%')
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .lineHeight('20fp');
        this.islandMetric('fontSize');
        this.islandMetric('lineHeightMultiplier');
        this.islandMetric('paragraphSpacing');
        this.islandMetric('letterSpacing');
        this.islandMetric('pageMarginOffset');
        this.islandSelect('indent');
        this.islandSelect('language');
        Row().height(2);
        ReaderIslandSwitchRow({
          scheme: this.appThemeScheme,
          label: '两端对齐',
          value: this.displaySnapshot.alignment === 'justify',
          actionReady: this.inputEnabled,
          onChange: (): void => {
            if (this.inputEnabled) this.onAlignmentRequest(this.displaySnapshot.alignment);
          },
        });
      }
      .width('100%')
      .padding(14)
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) });
    }.width('100%');
  }

  @Builder
  private islandThemeRow(scheme: ReaderThemeScheme) {
    Row({ space: 5 }) {
      ForEach(
        READER_CONTROL_APPEARANCE_THEMES.filter(
          (theme: ReaderAppearanceTheme): boolean => readerControlAppearanceThemeScheme(theme) === scheme,
        ),
        (theme: ReaderAppearanceTheme) => {
          this.islandTheme(theme);
        },
        (theme: ReaderAppearanceTheme): string => theme,
      );
    }.width('100%');
  }

  @Builder
  private islandTheme(theme: ReaderAppearanceTheme) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: 3 }) {
        Row() {
          Text('Aa')
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
            .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
            .fontColor(readerThemeDefinition(theme).ink);
        }
        .width('100%')
        .height(24)
        .justifyContent(FlexAlign.Center)
        .backgroundColor(readerControlAppearanceThemeSwatch(theme))
        .borderRadius(6)
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) });
        Text(readerControlAppearanceThemeLabel(theme))
          .fontFamily(TYPE_READER_PANEL_CAPTION.fontFamily)
          .fontWeight(TYPE_READER_PANEL_CAPTION.fontWeight)
          .fontSize(TYPE_READER_PANEL_CAPTION.fontSizeFp)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      }.width('100%').padding(3).accessibilityLevel('no-hide-descendants');
    }
    .id(`reader-control-theme-${theme}`)
    .layoutWeight(1)
    .constraintSize({ minHeight: 48 })
    .padding(0)
    .opacity(1)
    .attributeModifier(new ReaderIslandControlFrame(
      this.appThemeScheme,
      this.inputEnabled,
      this.displaySnapshot.activeTheme === theme ? 'marked' : 'normal',
      8,
      this.inputEnabled,
      false,
      this.isFrostedInner(),
    ))
    .accessibilityText(`切换到${readerControlAppearanceThemeLabel(theme)}主题`)
    .accessibilitySelected(this.displaySnapshot.activeTheme === theme)
    .onClick((): void => { if (this.inputEnabled) this.onThemeChange(theme); });
  }

  @Builder
  private islandDefaultTheme(day: boolean) {
    ReaderButton({
      scheme: this.appThemeScheme,
      label: readerControlAppearanceThemeActionLabel(this.displaySnapshot, day),
      layout: 'full',
      visualSize: 'small',
      variant: 'reader-island',
      actionEnabled: true,
      onAction: (): void => this.onRequestDefaultTheme(day),
    }).layoutWeight(1);
  }

  @Builder
  private islandFont(font: ReaderAppearanceFontSlot) {
    Stack() {
      ReaderIslandAction({
        scheme: this.appThemeScheme,
        kind: 'font',
        label: readerAppearanceFontSlotLabel(this.displaySnapshot, font),
        accessibleLabel: font === 'import' ? '导入自定义字体' : readerAppearanceFontSlotLabel(this.displaySnapshot, font),
        previewFamily: this.resolveVisiblePreviewFamily(font),
        tone: this.activeFont(font) ? 'selected' : 'normal',
        nativeId: 'reader-control-font-' + font,
        chosen: this.activeFont(font),
        actionReady: this.isFontInputEnabled(font),
        visualAvailable: true,
        onAction: (): void => {
          if (!this.isFontInputEnabled(font) || this.draggedFontId !== '' || this.isSuppressFontClick()) return;
          if (font === 'import') this.onCustomFontImport();
          else if (isReaderAppearanceFont(font)) this.onFontChange(font);
        },
      });
    }
    .width(this.islandFontGrid().cellWidth)
    .height(READER_CONTROL_ISLAND_FONT_TARGET_HEIGHT)
    .position(this.computeFontCellPosition(font))
    .zIndex(this.draggedFontId === font ? 3 : 1)
    .scale({
      x: this.draggedFontId === font && !this.reduceMotion ? 1.05 : 1,
      y: this.draggedFontId === font && !this.reduceMotion ? 1.05 : 1,
    })
    .onVisibleAreaChange([0, .25], (visible: boolean, ratio: number): void => {
      if (visible && ratio >= .25) this.onRequestVisibleFontPreview(font);
    })
    .onTouch((event: TouchEvent): void => this.onFontTouch(font, event))
    .gesture(LongPressGesture({ fingers: 1, repeat: false, duration: 160 })
      .onAction((): void => this.onBeginFontDrag(font))
      .onActionCancel((): void => { if (this.draggedFontId !== '') this.onCancelFontDrag(); }));
  }

  @Builder
  private islandMetric(metric: ReaderAppearanceMetric) {
    Row({ space: 4 }) {
      Text(readerAppearanceMetricLabelText(metric))
        .layoutWeight(1)
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      this.islandStep(metric, -1);
      Text(readerAppearanceMetricValueText(this.displaySnapshot, metric))
        .id(readerAppearanceMetricValueNativeId(metric))
        .width(46)
        .textAlign(TextAlign.Center)
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme));
      this.islandStep(metric, 1);
    }.width('100%').border({ width: { bottom: 1 }, color: readerAppColor('TOK_LINE', this.appThemeScheme) });
  }

  @Builder
  private islandStep(metric: ReaderAppearanceMetric, direction: ReaderAppearanceStepDirection) {
    ReaderIslandAction({
      scheme: this.appThemeScheme,
      label: direction < 0 ? '−' : '+',
      nativeId: readerAppearanceMetricStepNativeId(metric, direction),
      actionReady: this.inputEnabled && readerAppearanceCanStep(this.displaySnapshot, metric, direction),
      visualAvailable: readerAppearanceCanStep(this.displaySnapshot, metric, direction),
      accessibleLabel: `${direction < 0 ? '减少' : '增加'}${readerAppearanceMetricLabelText(metric)}`,
      onAction: (): void => {
        if (this.inputEnabled && readerAppearanceCanStep(this.displaySnapshot, metric, direction)) {
          this.onMetricStep(metric, direction);
        }
      },
    });
  }

  @Builder
  private islandSelect(kind: string) {
    Column({ space: 3 }) {
      Text(kind === 'indent' ? '首行缩进' : '简繁转换')
        .width('100%')
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme));
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(readerAppearanceSelectOptions(kind), (value: string) => {
          ReaderButton({
            scheme: this.appThemeScheme,
            label: value,
            visualSize: 'small',
            variant: this.selectValue(kind) === value ? 'reader-island-selected' : 'reader-island',
            primary: this.selectValue(kind) === value,
            selectionSemantic: true,
            actionEnabled: true,
            onAction: (): void => {
              if (this.inputEnabled) this.onApplySelect(kind, value, this.chineseConversionIdentity);
            },
          }).margin({ right: 4 });
        }, (value: string): string => value);
      }.width('100%');
    }.width('100%').padding({ top: 8 });
  }
}
