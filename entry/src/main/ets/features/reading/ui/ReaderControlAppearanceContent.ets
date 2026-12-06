import { prepareReaderFontFamily, registerReaderFonts, readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import { READER_THEME_DEFINITIONS, readerAppColor, type ReaderThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReaderChineseConversionMode } from '../../../common/reading/ReaderChineseConversionTypes';
import { isReaderPageTurnStyleAvailable, type ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import {
  createDefaultReaderAppearanceSnapshot, moveReaderAppearanceFontSlot, readerAppearanceCanStep,
  type ReaderAppearanceAlignment, type ReaderAppearanceFont, type ReaderAppearanceFontSlot, type ReaderAppearanceIndent,
  type ReaderAppearanceMetric, type ReaderAppearanceSnapshot, type ReaderAppearanceStepDirection, type ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import { readerAppearanceFontSlotFamily, readerAppearanceFontSlotLabel } from './ReaderAppearanceRenderStyle';
import type { ReaderControlFontOrderPresentation } from './ReaderControlState';
import { readerControlSettingsOptionLabel } from './ReaderControlTtsFormatting';
import { ReaderPaperBackground } from './ReaderPaperBackground';

export type { ReaderControlFontOrderPresentation } from './ReaderControlState';

function metricLabel(metric: ReaderAppearanceMetric): string {
  if (metric === 'fontSize') return '字号';
  if (metric === 'lineHeightMultiplier') return '行距';
  if (metric === 'paragraphSpacing') return '段距';
  if (metric === 'letterSpacing') return '字距';
  return '页边距';
}

function metricValueText(snapshot: ReaderAppearanceSnapshot, metric: ReaderAppearanceMetric): string {
  if (metric === 'fontSize') return `${snapshot.fontSize}`;
  if (metric === 'lineHeightMultiplier') return snapshot.lineHeightMultiplier.toFixed(1);
  if (metric === 'paragraphSpacing') return `${snapshot.paragraphSpacing}`;
  if (metric === 'letterSpacing') return snapshot.letterSpacing.toFixed(1);
  return `${snapshot.pageMarginOffset ?? 0}`;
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
struct ReaderAppearanceChoiceButton {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop available: boolean = true;
  @Prop actionEnabled: boolean = true;
  @Prop buttonId: string = '';
  onChoose: () => void = (): void => {};

  build() {
    Button(this.label).id(this.buttonId).fontSize(13).fontWeight(this.selected ? FontWeight.Bold : FontWeight.Medium)
      .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
      .padding({ left: 9, right: 9 }).constraintSize({ minHeight: 36 })
      .borderRadius(8).backgroundColor(this.selected ? readerAppColor('TOK_READ_ELEVATED', this.scheme) : Color.Transparent)
      .focusable(true).accessibilitySelected(this.selected).enabled(this.actionEnabled && this.available)
      .opacity(this.available ? 1 : .45)
      .onClick((): void => { if (this.actionEnabled && this.available) this.onChoose(); })
  }
}

@Component
export struct ReaderControlAppearanceContent {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop expandedLayout: boolean = false;
  @Prop interactionEnabled: boolean = true;
  @Prop snapshot: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop chineseConversionMode: ReaderChineseConversionMode = 'none';
  @Prop chineseConversionIdentity: string = '';
  @Prop pageTurnStyle: ReaderPageTurnStyle = 'slide';
  @Prop pageTurnSimulationAvailable: boolean = true;
  inputCurrent?: () => boolean;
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
  private mounted: boolean = false;
  private fontRequest: ReaderControlFontOrderPresentation | undefined = undefined;
  private draggingFont: ReaderAppearanceFontSlot | undefined = undefined;
  private suppressedFont: ReaderAppearanceFontSlot | undefined = undefined;
  private suppressUntil: number = 0;
  @State private fontRevision: number = 0;
  private readonly previewRequested: Set<string> = new Set<string>();

  aboutToAppear(): void {
    registerReaderFonts(this.getUIContext().getFont());
    this.mounted = true;
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.fontRequest?.retire();
    this.fontRequest = undefined;
    if (this.reorderPending || this.draggingFont !== undefined) this.onFontReorderActivityChange(false);
  }

  private actionable(): boolean { return this.interactionEnabled && (this.inputCurrent?.() ?? true); }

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

  private fontFamily(font: ReaderAppearanceFontSlot, _revision: number): string {
    const family = readerAppearanceFontSlotFamily(this.snapshot, font);
    return readerFontFamilyReady(family) ? family : 'HarmonyOS Sans';
  }

  private prepareFont(font: ReaderAppearanceFontSlot): void {
    const family = readerAppearanceFontSlotFamily(this.snapshot, font);
    if (this.previewRequested.has(family) || readerFontFamilyReady(family)) return;
    this.previewRequested.add(family);
    void prepareReaderFontFamily(family).then((): void => {
      if (this.mounted) this.fontRevision++;
    }).catch((): void => { this.previewRequested.delete(family); });
  }

  private fontColumns(): number { return this.availableWidth >= 420 ? 4 : this.availableWidth >= 280 ? 3 : 2; }

  private fontWidth(): number {
    return Math.max(48, (this.availableWidth - 24) / this.fontColumns() - 6);
  }

  private startFontDrag(font: ReaderAppearanceFontSlot): void {
    if (!this.actionable() || this.reorderPending || font === 'import') return;
    this.draggingFont = font;
    this.onFontReorderActivityChange(true);
  }

  private finishFontDrag(font: ReaderAppearanceFontSlot, event?: GestureEvent): void {
    if (this.draggingFont !== font) return;
    this.draggingFont = undefined;
    this.suppressedFont = font;
    this.suppressUntil = Date.now() + 220;
    if (event !== undefined) {
      const index = this.snapshot.fontOrder.indexOf(font);
      const delta = Math.round(event.offsetY / 44) * this.fontColumns() + Math.round(event.offsetX / (this.fontWidth() + 6));
      if (index >= 0) this.moveFont(index, index + delta);
    }
    if (!this.reorderPending) this.onFontReorderActivityChange(false);
  }

  @Builder
  private Label(title: string) {
    Text(title).fontSize(14).fontWeight(FontWeight.Medium)
      .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).width('100%')
  }

  @Builder
  private Paper(theme: ReaderThemeDefinition) {
    Stack({ alignContent: Alignment.Center }) {
      ReaderPaperBackground({ theme: theme.id, expanded: this.expandedLayout })
      Text(theme.displayName).fontColor(theme.ink).fontSize(13).fontWeight(FontWeight.Medium)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
    }.id('reader-control-theme-' + theme.id).width(this.availableWidth >= 360 ? 80 : 65).height(39).margin({ right: 6, bottom: 6 }).clip(true).borderRadius(8)
      .border({ width: this.snapshot.activeTheme === theme.id ? 2 : 0, color: readerAppColor('TOK_READ_PRIMARY', this.appScheme) })
      .focusable(true).accessibilityText(theme.displayName).accessibilitySelected(this.snapshot.activeTheme === theme.id)
      .enabled(this.actionable()).onClick((): void => { if (this.actionable()) this.onThemeChange(theme.id); })
  }

  @Builder
  private Font(font: ReaderAppearanceFontSlot) {
    Button(readerAppearanceFontSlotLabel(this.snapshot, font))
      .id('reader-control-font-' + font).width(this.fontWidth()).height(38).margin({ right: 6, bottom: 6 })
      .fontFamily(this.fontFamily(font, this.fontRevision)).fontSize(13).padding({ left: 3, right: 3 })
      .fontColor(readerAppColor(this.snapshot.font === font ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
      .backgroundColor(readerAppColor('TOK_READ_ELEVATED', this.appScheme))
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
          .onActionEnd((event: GestureEvent): void => this.finishFontDrag(font, event))
      ).onCancel((): void => this.finishFontDrag(font)))
  }

  @Builder
  private Layout() {
    this.Label('排版')
    ForEach(METRICS, (metric: ReaderAppearanceMetric): void => {
      Row({ space: 4 }) {
        Text(metricLabel(metric)).fontSize(14).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).layoutWeight(1)
        ReaderAppearanceChoiceButton({
          scheme: this.appScheme, label: '−', selected: false,
          available: readerAppearanceCanStep(this.snapshot, metric, -1), actionEnabled: this.actionable(),
          buttonId: 'reader-control-appearance-metric-step-' + metric + '-minus',
          onChoose: (): void => this.onMetricStep(metric, -1),
        })
        Text(this.metricValue(metric)).id('reader-control-appearance-metric-value-' + metric).fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).width(50).textAlign(TextAlign.Center)
        ReaderAppearanceChoiceButton({
          scheme: this.appScheme, label: '+', selected: false,
          available: readerAppearanceCanStep(this.snapshot, metric, 1), actionEnabled: this.actionable(),
          buttonId: 'reader-control-appearance-metric-step-' + metric + '-plus',
          onChoose: (): void => this.onMetricStep(metric, 1),
        })
      }.width('100%')
    }, (metric: ReaderAppearanceMetric): string => metric)
    this.Label('段首缩进')
    Row({ space: 4 }) {
      ForEach(INDENTS, (indent: ReaderAppearanceIndent, index: number): void => {
        ReaderAppearanceChoiceButton({
          scheme: this.appScheme, label: ['无', '1字符', '2字符'][index],
          selected: this.snapshot.indent === indent, available: true, actionEnabled: this.actionable(),
          onChoose: (): void => this.onIndentRequest(indent),
        })
      }, (indent: ReaderAppearanceIndent): string => indent)
    }.width('100%')
    ReaderAppearanceChoiceButton({
      scheme: this.appScheme, label: '文字两端对齐', selected: this.snapshot.alignment === 'justify',
      available: true, actionEnabled: this.actionable(),
      onChoose: (): void => this.onAlignmentRequest(this.snapshot.alignment),
    })
    this.Label('简繁转换')
    Row({ space: 4 }) {
      ForEach(CONVERSIONS, (mode: ReaderChineseConversionMode, index: number): void => {
        ReaderAppearanceChoiceButton({
          scheme: this.appScheme, label: ['原文', '繁转简', '简转繁'][index],
          selected: this.chineseConversionMode === mode, available: true, actionEnabled: this.actionable(),
          onChoose: (): void => this.onChineseConversionChange(mode, this.chineseConversionIdentity),
        })
      }, (mode: ReaderChineseConversionMode): string => mode)
    }.width('100%')
    this.Label('翻页方式')
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(TRANSITIONS, (style: ReaderPageTurnStyle): void => {
        ReaderAppearanceChoiceButton({
          scheme: this.appScheme, label: readerControlSettingsOptionLabel('pageTurn', style),
          selected: this.pageTurnStyle === style,
          available: isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
          actionEnabled: this.actionable(),
          onChoose: (): void => this.onPageTurnStyleChange(style),
        })
      }, (style: ReaderPageTurnStyle): string => style)
    }
  }

  build() {
    Scroll() {
      Column({ space: 8 }) {
        this.Label('纸底')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(READER_THEME_DEFINITIONS, (theme: ReaderThemeDefinition): void => { this.Paper(theme) },
            (theme: ReaderThemeDefinition): string => theme.id)
        }
        Text(themeSummaryText(this.snapshot)).fontSize(13).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).width('100%')
        Row({ space: 5 }) {
          ReaderAppearanceChoiceButton({
            scheme: this.appScheme, label: '设为日间主题',
            selected: this.snapshot.dayTheme === this.snapshot.activeTheme, available: true,
            actionEnabled: this.actionable(),
            onChoose: (): void => this.onSetDayTheme(this.snapshot.activeTheme),
          })
          ReaderAppearanceChoiceButton({
            scheme: this.appScheme, label: '设为夜间主题',
            selected: this.snapshot.nightTheme === this.snapshot.activeTheme, available: true,
            actionEnabled: this.actionable(),
            onChoose: (): void => this.onSetNightTheme(this.snapshot.activeTheme),
          })
        }.width('100%')
        this.Label('字体')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.snapshot.fontOrder, (font: ReaderAppearanceFontSlot): void => { this.Font(font) },
            (font: ReaderAppearanceFontSlot): string => font)
        }.id('reader-control-font-grid').width('100%')
        this.Layout()
      }.width('100%').padding({ left: 12, right: 12, top: 4, bottom: 12 })
    }.id('reader-control-module-appearance').width('100%').height(this.availableHeight).scrollBar(BarState.Auto)
  }
}
