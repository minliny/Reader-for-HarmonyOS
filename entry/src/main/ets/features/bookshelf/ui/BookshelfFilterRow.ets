import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderOptionGroup, type ReaderOptionChoice } from '../../../ui/controls/ReaderOptionGroup';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_CARD_SECTION_HEADING,
  TYPE_SHELF_FILTER_LABEL,
} from '../../../ui/foundation/ReaderTypography';
import {
  BOOKSHELF_CONTENT_FILTER_OPTIONS,
  BOOKSHELF_SOURCE_FILTER_OPTIONS,
  type BookshelfFilterDimension,
  type BookshelfFilterLayout,
  type BookshelfFilterOption,
  hasActiveBookshelfFilters,
  normalizeBookshelfContentFilter,
  normalizeBookshelfSourceFilter,
  resolveBookshelfFilterLayout,
} from '../presentation/BookshelfFilterModel';

function toBookshelfChoices(
  dimension: BookshelfFilterDimension,
  groupLabel: string,
  options: readonly BookshelfFilterOption[],
): ReaderOptionChoice[] {
  return options.map((option: BookshelfFilterOption): ReaderOptionChoice => ({
    id: option.value,
    label: option.label,
    controlId: `reader-bookshelf-filter-${dimension}-${option.value}`,
    accessibilityLabel: `${groupLabel}：${option.label}`,
  }));
}

const CONTENT_CHOICES: ReaderOptionChoice[] = toBookshelfChoices(
  'content',
  '内容类型',
  BOOKSHELF_CONTENT_FILTER_OPTIONS,
);

const SOURCE_CHOICES: ReaderOptionChoice[] = toBookshelfChoices(
  'source',
  '来源',
  BOOKSHELF_SOURCE_FILTER_OPTIONS,
);

@Component
export struct BookshelfFilterContent {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private windowRevision: number = 0;

  @Prop contentFilter: string = 'all';
  @Prop sourceFilter: string = 'all';
  @Prop contentWidth: number = 0;
  onClearFilters: () => void = (): void => {};
  onSelectFilter: (dimension: string, value: string) => void = (_dimension: string, _value: string): void => {};

  private systemFontScale(): number {
    const scale = this.windowRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  private filterLayout(): BookshelfFilterLayout {
    return resolveBookshelfFilterLayout(this.contentWidth, this.systemFontScale());
  }

  private selectedValue(dimension: BookshelfFilterDimension): string {
    if (dimension === 'content') {
      return normalizeBookshelfContentFilter(this.contentFilter);
    }
    return normalizeBookshelfSourceFilter(this.sourceFilter);
  }

  private hasActiveFilters(): boolean {
    return hasActiveBookshelfFilters(this.contentFilter, this.sourceFilter);
  }

  private headingRowHeight(): number {
    return readerScaledControlHeight(20, TYPE_CARD_SECTION_HEADING.lineHeightFp ?? 20, this.systemFontScale());
  }

  @Builder
  private sectionHeading(label: string) {
    Text(label)
      .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
      .fontWeight(TYPE_CARD_SECTION_HEADING.fontWeight)
      .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp)
      .lineHeight(`${TYPE_CARD_SECTION_HEADING.lineHeightFp ?? 20}fp`)
      .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
  }

  @Builder
  private resetAction(resetWidth: number) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text('重置')
        .width('100%')
        .fontFamily(TYPE_SHELF_FILTER_LABEL.fontFamily)
        .fontWeight(TYPE_SHELF_FILTER_LABEL.fontWeight)
        .fontSize(TYPE_SHELF_FILTER_LABEL.fontSizeFp)
        .lineHeight(`${TYPE_SHELF_FILTER_LABEL.lineHeightFp ?? 18}fp`)
        .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(TextAlign.End)
        .accessibilityLevel('no');
    }
    .padding({ left: 8, right: 0 })
    .width(Math.max(40, resetWidth))
    .constraintSize({ minHeight: this.headingRowHeight() })
    .backgroundColor(Color.Transparent)
    .borderRadius(999)
    .responseRegion(readerUnionTouchRegion(Math.max(40, resetWidth), this.headingRowHeight()))
    .opacity(this.hasActiveFilters() ? 1 : 0.45)
    .attributeModifier(new ReaderActionAccessibility(
      '重置内容类型和来源筛选',
      this.hasActiveFilters(),
      false,
      true,
      new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 999, 999, this.hasActiveFilters()),
      'nativeButton',
    ))
    .onClick((): void => {
      if (this.hasActiveFilters()) this.onClearFilters();
    });
  }

  @Builder
  private twoColumnCard(layout: BookshelfFilterLayout) {
    Column({ space: layout.rowGap }) {
      Row() {
        Text('类型')
          .width(layout.groupW)
          .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
          .fontWeight(TYPE_CARD_SECTION_HEADING.fontWeight)
          .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp)
          .lineHeight(`${TYPE_CARD_SECTION_HEADING.lineHeightFp ?? 20}fp`)
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Row().width(layout.groupGap).accessibilityLevel('no');
        this.sectionHeading('来源');
        Blank();
        this.resetAction(layout.resetW);
      }
      .width('100%')
      .alignItems(VerticalAlign.Center);

      Row({ space: layout.groupGap }) {
        ReaderOptionGroup({
          variant: 'chips',
          radiusKind: 'pill',
          surfaceContext: 'card',
          choices: CONTENT_CHOICES,
          selectedId: this.selectedValue('content'),
          groupAccessibilityLabel: '内容类型',
          controlWidth: layout.groupW,
          availableWidth: layout.groupW,
          onSelect: (id: string): void => this.onSelectFilter('content', id),
        });
        ReaderOptionGroup({
          variant: 'chips',
          radiusKind: 'pill',
          surfaceContext: 'card',
          choices: SOURCE_CHOICES,
          selectedId: this.selectedValue('source'),
          groupAccessibilityLabel: '来源',
          controlWidth: layout.groupW,
          availableWidth: layout.groupW,
          onSelect: (id: string): void => this.onSelectFilter('source', id),
        });
      }
      .width('100%')
      .alignItems(VerticalAlign.Center);
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start);
  }

  @Builder
  private singleColumnCard(layout: BookshelfFilterLayout) {
    Column({ space: layout.rowGap }) {
      Column({ space: 8 }) {
        Row() {
          this.sectionHeading('类型');
          Blank();
          this.resetAction(layout.resetW);
        }
        .width('100%')
        .alignItems(VerticalAlign.Center);
        ReaderOptionGroup({
          variant: 'chips',
          radiusKind: 'pill',
          surfaceContext: 'card',
          choices: CONTENT_CHOICES,
          selectedId: this.selectedValue('content'),
          groupAccessibilityLabel: '内容类型',
          controlWidth: 0,
          availableWidth: layout.groupW,
          onSelect: (id: string): void => this.onSelectFilter('content', id),
        });
      }
      .width('100%')
      .alignItems(HorizontalAlign.Start);

      Column({ space: 8 }) {
        this.sectionHeading('来源');
        ReaderOptionGroup({
          variant: 'chips',
          radiusKind: 'pill',
          surfaceContext: 'card',
          choices: SOURCE_CHOICES,
          selectedId: this.selectedValue('source'),
          groupAccessibilityLabel: '来源',
          controlWidth: 0,
          availableWidth: layout.groupW,
          onSelect: (id: string): void => this.onSelectFilter('source', id),
        });
      }
      .width('100%')
      .alignItems(HorizontalAlign.Start);
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start);
  }

  build() {
    Column() {
      if (this.filterLayout().mode === 'two-column') {
        this.twoColumnCard(this.filterLayout());
      } else {
        this.singleColumnCard(this.filterLayout());
      }
    }
    .width('100%')
    .padding(12)
    .borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) });
  }
}
