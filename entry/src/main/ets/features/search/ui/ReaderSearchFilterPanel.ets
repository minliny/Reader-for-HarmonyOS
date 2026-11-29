import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import type { MeasureOptions } from '@ohos.measure';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { resolveReaderButtonSpec } from '../../../ui/controls/ReaderControlSpecs';
import { TYPE_CARD_SECTION_HEADING } from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { SheetSurfaceSpec, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { readerBottomSheetBottomPadding, readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { SearchFilterGeometry } from './SearchFilterGeometry';
import type { SearchContentType } from '../presentation/SearchViewState';

/** Bounded search filter content. SearchPage owns the current presentation and input. */
@Component
export struct ReaderSearchFilterPanel {
  @StorageLink('readerAppScheme') private scheme: string = 'day';
  @StorageLink('readerWindowMetricsRevision') @Watch('metricsChanged') private metricsRevision: number = 0;
  @Prop expanded: boolean = false;
  @Prop presentationIdentity: string = '';
  @Prop surfaceWidth: number = 0;
  @Prop selectedGroup: string = '全部';
  @Prop selectedType: SearchContentType = '全部类型';
  onReset: (identity: string) => void = (_identity: string): void => {};
  onDismiss: (identity: string) => void = (_identity: string): void => {};
  onGroup: (value: string, identity: string) => void = (_value: string, _identity: string): void => {};
  onType: (value: SearchContentType, identity: string) => void = (_value: SearchContentType, _identity: string): void => {};
  private mounted: boolean = false;
  private geometryKey: string = '';
  @State private measuredHeaderHeight: number = 0;
  private measuredGeometry: SearchFilterGeometry | undefined = undefined;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private systemFontScale(): number {
    const value = this.metricsRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
    return Number.isFinite(value) && value > 0 ? value : 1;
  }
  private active(): boolean { return this.selectedGroup !== '全部' || this.selectedType !== '全部类型'; }
  private accepts(identity: string): boolean {
    return this.mounted && this.expanded && identity === this.presentationIdentity;
  }
  private metricsChanged(): void {
    this.geometryKey = '';
    this.measuredHeaderHeight = 0;
  }
  // Native fp measurement already applies system scaling. The shared search
  // controls floor scales below one, so only that case uses unscaled vp.
  private measureLength(size: number): string {
    return `${size}${this.systemFontScale() < 1 ? 'vp' : 'fp'}`;
  }
  private sheetSpec(): SheetSurfaceSpec { return resolveSheetSpec('search-result-filter'); }
  private sheetGeometry(): SearchFilterGeometry {
    const windowHeight = ReaderWindowCoordinator.metrics().windowRect.height;
    const key = `${this.metricsRevision}:${this.surfaceWidth}:${windowHeight}:${this.measuredHeaderHeight}:${this.bodyHeightLimit()}`;
    if (key === this.geometryKey && this.measuredGeometry !== undefined) return this.measuredGeometry;
    const context = this.getUIContext();
    const measure = context.getMeasureUtils();
    const spec = resolveReaderButtonSpec('search-filter-option');
    const style = spec.text;
    const labels: string[] = ['全部', '小说', '漫画', '本地', '在线'];
    const widths: number[] = [];
    let optionHeight = 0;
    labels.forEach((label: string): void => {
      const options: MeasureOptions = { textContent: label, fontSize: this.measureLength(style.fontSizeFp),
        fontFamily: style.fontFamily, fontWeight: Math.max(style.fontWeight ?? 400, spec.selectedWeight ?? 400),
        lineHeight: this.measureLength(style.lineHeightFp ?? style.fontSizeFp * 1.5) };
      if (style.letterSpacingFp !== undefined) options.letterSpacing = this.measureLength(style.letterSpacingFp);
      const size = measure.measureTextSize(options);
      widths.push(Math.ceil(context.px2vp(Number(size.width))) + spec.horizontalPadding * 2 + TOK_BORDER_W * 2);
      optionHeight = Math.max(optionHeight, Math.ceil(context.px2vp(Number(size.height))));
    });
    const labelStyle = TYPE_CARD_SECTION_HEADING;
    let labelWidth = 0;
    let labelHeight = 0;
    ['内容', '来源'].forEach((label: string): void => {
      const size = measure.measureTextSize({ textContent: label, fontSize: this.measureLength(labelStyle.fontSizeFp),
        fontFamily: labelStyle.fontFamily, fontWeight: labelStyle.fontWeight,
        lineHeight: this.measureLength(labelStyle.lineHeightFp ?? labelStyle.fontSizeFp * 1.5) });
      labelWidth = Math.max(labelWidth, Math.ceil(context.px2vp(Number(size.width))));
      labelHeight = Math.max(labelHeight, Math.ceil(context.px2vp(Number(size.height))));
    });
    this.measuredGeometry = new SearchFilterGeometry(this.surfaceWidth, this.bodyHeightLimit(), labelWidth, labelHeight,
      [widths[0], Math.max(widths[1], widths[3]), Math.max(widths[2], widths[4])],
      optionHeight + spec.verticalPadding * 2 + TOK_BORDER_W * 2, this.sheetSpec().horizontalInset,
      this.systemFontScale());
    this.geometryKey = key;
    return this.measuredGeometry;
  }
  private bodyHeightLimit(): number {
    const metrics = ReaderWindowCoordinator.metrics();
    const spec = this.sheetSpec();
    const reset = resolveReaderButtonSpec('search-retry-progress');
    const resetHeight = readerScaledControlHeight(reset.minHeight ?? 44,
      reset.text.lineHeightFp ?? reset.text.fontSizeFp * 1.5, this.systemFontScale());
    const header = this.measuredHeaderHeight > 0 ? this.measuredHeaderHeight :
      spec.handleTop + spec.handleHeight + spec.handleBottom +
      Math.max(spec.titleHeight, spec.titleLineHeight * Math.max(1, this.systemFontScale()), resetHeight) + spec.titleBottom;
    const sheet = readerBottomSheetViewport(metrics);
    const available = Math.max(0, sheet.viewport.height - readerBottomSheetBottomPadding(sheet.bottomSafeInset, spec.contentBottom));
    return Math.max(0, Math.min(metrics.windowRect.height * .6, available - header - spec.hostBorderWidth));
  }
  private headerMeasurement(identity: string): (_old: Area, area: Area) => void {
    return (_old: Area, area: Area): void => {
      const height = readerPageAreaLength(area.height);
      if (this.accepts(identity) && Number.isFinite(height) && height > 0 &&
        Math.abs(height - this.measuredHeaderHeight) > .1) this.measuredHeaderHeight = height;
    };
  }
  private contentChoices(): ReaderOptionChoice[] {
    const types: SearchContentType[] = ['全部类型', '小说', '漫画'];
    return types.map((item: SearchContentType): ReaderOptionChoice => ({
      id: item,
      label: item === '全部类型' ? '全部' : item,
      controlId: `search-content-type-${item}`,
      accessibilityLabel: this.selectedType === item ? `当前内容:${item}` : `筛选内容:${item}`,
    }));
  }
  private sourceChoices(): ReaderOptionChoice[] {
    const groups: string[] = ['全部', '本地', '在线'];
    return groups.map((item: string): ReaderOptionChoice => ({
      id: item,
      label: item,
      controlId: item === '在线' ? 'reader-search-filter-online' : undefined,
      accessibilityLabel: this.selectedGroup === item ? `当前来源:${item}` : `筛选来源:${item}`,
    }));
  }
  private optionLaneWidth(): number {
    return this.sheetGeometry().innerWidth;
  }
  @Builder
  private groupLabel(label: string) {
    Text(label).fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily).fontWeight(TYPE_CARD_SECTION_HEADING.fontWeight)
      .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp).lineHeight(`${TYPE_CARD_SECTION_HEADING.lineHeightFp ?? 20}fp`)
      .minFontScale(1)
      .maxFontScale(Math.max(1, this.systemFontScale()))
      .width(this.sheetGeometry().innerWidth)
      .fontColor(readerAppColor('TOK_INK', this.scheme));
  }
  @Builder
  private choiceRows(isContent: boolean, identity: string) {
    ReaderOptionGroup({
      variant: 'chips',
      radiusKind: 'pill',
      surfaceContext: 'card',
      choices: isContent ? this.contentChoices() : this.sourceChoices(),
      selectedId: isContent ? this.selectedType : this.selectedGroup,
      groupAccessibilityLabel: isContent ? '内容' : '来源',
      controlWidth: this.optionLaneWidth(),
      availableWidth: this.optionLaneWidth(),
      onSelect: (id: string): void => {
        if (!this.accepts(identity)) return;
        if (isContent) this.onType(id as SearchContentType, identity);
        else this.onGroup(id, identity);
      },
    });
  }
  @Builder
  private optionGroup(label: string, isContent: boolean, identity: string) {
    Column({ space: this.sheetGeometry().groupGap }) {
      this.groupLabel(label);
      this.choiceRows(isContent, identity);
    }.width(this.sheetGeometry().innerWidth).alignItems(HorizontalAlign.Start);
  }
  @Builder
  private optionContent(identity: string) {
    Column({ space: this.sheetGeometry().sectionGap }) {
      this.optionGroup('内容', true, identity);
      this.optionGroup('来源', false, identity);
    }.width('100%').alignItems(HorizontalAlign.Start).padding(this.sheetGeometry().padding);
  }
  @Builder
  private resetAction(identity: string) {
    ReaderButton({ scheme: this.scheme, specId: 'search-retry-progress', label: '重置',
      focusId: 'reader-search-filter-reset',
      actionEnabled: this.active(), onAction: (): void => { if (this.accepts(identity)) this.onReset(identity); } });
  }
  @Builder
  private sheetHeader(identity: string) {
    ReaderBoundedSurfaceHeader({ specId: 'search-result-filter', title: '筛选',
      accessory: (): void => { this.resetAction(identity); },
      onClose: (): void => { if (this.accepts(identity)) this.onDismiss(identity); },
      onAreaChanged: this.headerMeasurement(identity) });
  }
  @Builder
  private sheetBody(identity: string) {
    if (this.sheetGeometry().naturalHeight > this.bodyHeightLimit()) {
      Scroll() { this.optionContent(identity); }
        .width('100%').constraintSize({ maxHeight: this.bodyHeightLimit() }).scrollBar(BarState.Auto);
    } else {
      this.optionContent(identity);
    }
  }
  build() {
    ForEach([this.presentationIdentity], (identity: string): void => {
      ReaderBoundedSurface({ specId: 'search-result-filter',
        header: (): void => { this.sheetHeader(identity); },
        body: (): void => { this.sheetBody(identity); } });
    }, (identity: string): string => identity);
  }
}
