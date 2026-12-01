import { LengthMetrics } from '@kit.ArkUI';
import { ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W, TOK_SPACE_CONTROL_INLINE, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { TYPE_APP_INHERITED_BODY } from '../../../ui/foundation/ReaderTypography';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { bookshelfActiveFilterSummary } from '../presentation/BookshelfFilterModel';
import { BookshelfFilterContent } from './BookshelfFilterRow';

@Component
export struct BookshelfFilteredEmptyCard {
  @Prop appThemeScheme: string = 'day';
  @Prop navigationGeneration: number = 0;
  isShelfPresentationCurrent: (navigation: number) => boolean = (_navigation: number): boolean => false;
  onClearAndCollapse: (navigation: number) => void = (_navigation: number): void => {};
  onEmptySearch: (navigation: number) => void = (_navigation: number): void => {};
  onEmptyImport: (navigation: number, focusTarget: string) => void = (_navigation: number, _focusTarget: string): void => {};

  @Builder
  private filteredEmptyBadge() {
    Stack({ alignContent: Alignment.Center }) {
      Image(this.appThemeScheme === 'night' ? $r('app.media.bookshelf_library_outline_theme_night') :
        $r('app.media.bookshelf_library_outline')).width(24).height(24);
    }.width(48).height(48).borderRadius(16)
      .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme)).accessibilityLevel('no-hide-descendants');
  }

  @Builder
  private filteredEmptyActions() {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
      ReaderButton({ specId: 'shelf-action', scheme: this.appThemeScheme, label: '重置筛选', variant: 'tonal', visualSize: 'medium',
        onAction: (): void => {
          this.onClearAndCollapse(this.navigationGeneration);
        } });
      ReaderButton({ specId: 'search-primary', scheme: this.appThemeScheme, label: '搜索书籍', variant: 'primary', visualSize: 'medium',
        onAction: (): void => {
          const navigation = this.navigationGeneration;
          if (this.isShelfPresentationCurrent(navigation)) this.onEmptySearch(navigation);
        } });
      ReaderButton({ specId: 'shelf-action', scheme: this.appThemeScheme, label: '本地导入', variant: 'subtle', visualSize: 'medium',
        focusId: 'reader-bookshelf-filtered-import',
        onAction: (): void => {
          const navigation = this.navigationGeneration;
          if (this.isShelfPresentationCurrent(navigation)) this.onEmptyImport(navigation, 'reader-bookshelf-filtered-import');
        } });
    }.width('100%');
  }

  build() {
    ReaderPageState({ title: '没有符合筛选条件的书籍', message: '试试放宽类型或来源筛选条件', customActions: true,
      leading: (): void => { this.filteredEmptyBadge(); },
      actionContent: (): void => { this.filteredEmptyActions(); } })
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) }).borderRadius(18);
  }
}

@Component
export struct BookshelfFilterSection {
  @Prop contentFilter: string = 'all';
  @Prop sourceFilter: string = 'all';
  @Prop contentWidth: number = 0;
  @Prop appThemeScheme: string = 'day';
  @Prop filterRowVisible: boolean = false;
  @Prop hasActiveFilters: boolean = false;
  @Prop filterPanelHeight: number = 0;
  @Prop filterContentOpacity: number = 0;
  @Prop filterMotionRunning: boolean = false;
  @Prop filterPendingExpandAnimation: boolean = false;
  @Prop navigationGeneration: number = 0;
  onSetFilterExpanded: (expanded: boolean, navigation: number) => void = (_expanded: boolean, _navigation: number): void => {};
  onClearFilters: (navigation: number) => void = (_navigation: number): void => {};
  onSelectFilter: (dimension: string, value: string, navigation: number) => void = (_d: string, _v: string, _n: number): void => {};
  onFilterContentMeasured: (height: number) => void = (_height: number): void => {};

  @Builder
  private collapsedFilterSummary() {
    Row({ space: TOK_SPACE_XS }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text(`筛选：${bookshelfActiveFilterSummary(this.contentFilter, this.sourceFilter)}`)
          .width('100%')
          .fontFamily(TYPE_APP_INHERITED_BODY.fontFamily)
          .fontWeight(TYPE_APP_INHERITED_BODY.fontWeight)
          .fontSize(TYPE_APP_INHERITED_BODY.fontSizeFp)
          .lineHeight(`${TYPE_APP_INHERITED_BODY.lineHeightFp}fp`)
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Start)
          .accessibilityLevel('no');
      }
      .layoutWeight(1)
      .padding(0)
      .constraintSize({ minHeight: 30 })
      .backgroundColor(Color.Transparent)
      .borderRadius(8)
      .responseRegion(readerUnionTouchRegion(44, 30))
      .attributeModifier(new ReaderActionAccessibility(
        `已选筛选：${bookshelfActiveFilterSummary(this.contentFilter, this.sourceFilter)}，点击展开筛选`,
        true,
        false,
        true,
        new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 8, 8, true),
        'nativeButton',
      ))
      .onClick((): void => this.onSetFilterExpanded(true, this.navigationGeneration));

      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text('重置')
          .fontFamily(TYPE_APP_INHERITED_BODY.fontFamily)
          .fontWeight(FontWeight.Medium)
          .fontSize(TYPE_APP_INHERITED_BODY.fontSizeFp)
          .lineHeight(`${TYPE_APP_INHERITED_BODY.lineHeightFp}fp`)
          .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Center)
          .accessibilityLevel('no');
      }
      .padding({ left: 8, right: 8 })
      .constraintSize({ minWidth: 44, minHeight: 30 })
      .backgroundColor(Color.Transparent)
      .borderRadius(999)
      .responseRegion(readerUnionTouchRegion(44, 30))
      .attributeModifier(new ReaderActionAccessibility(
        '重置内容类型和来源筛选',
        true,
        false,
        true,
        new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 999, 999, true),
        'nativeButton',
      ))
      .onClick((): void => this.onClearFilters(this.navigationGeneration));
    }
    .width('100%')
    .margin({ top: 8 })
    .padding({ left: 12, right: 8, top: 6, bottom: 6 })
    .borderRadius(12)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private filterPanel() {
    // Scroll measures its content with an unbounded vertical constraint even
    // when the viewport is zero high. It is only a clip host: users cannot
    // scroll it. One live content tree therefore supplies the current height
    // after wrapping, window and font changes without a duplicate measure tree.
    Scroll() {
      Column() {
        BookshelfFilterContent({
          contentFilter: this.contentFilter,
          sourceFilter: this.sourceFilter,
          contentWidth: this.contentWidth,
          onClearFilters: (): void => this.onClearFilters(this.navigationGeneration),
          onSelectFilter: (dimension: string, value: string): void => this.onSelectFilter(dimension, value, this.navigationGeneration),
        });
      }
      .width('100%')
      .padding({ top: TOK_SPACE_CONTROL_INLINE })
      .opacity(this.filterContentOpacity)
      .onAreaChange((_oldValue: Area, newValue: Area): void => {
        this.onFilterContentMeasured(readerPageAreaLength(newValue.height));
      });
    }
    .width('100%')
    .height(this.filterRowVisible && this.filterPanelHeight <= 0 &&
      !this.filterMotionRunning && !this.filterPendingExpandAnimation ? undefined : this.filterPanelHeight)
    .align(Alignment.Top)
    .scrollable(ScrollDirection.Vertical)
    .enableScrollInteraction(false)
    .scrollBar(BarState.Off)
    .edgeEffect(EdgeEffect.None)
    .clip(true)
    .enabled(this.filterRowVisible)
    .focusable(false)
    .accessibilityLevel(this.filterRowVisible ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior(this.filterRowVisible ? HitTestMode.Default : HitTestMode.None);
  }

  build() {
    Column() {
      this.filterPanel();
      if (!this.filterRowVisible && this.hasActiveFilters) {
        this.collapsedFilterSummary();
      }
    }.width('100%');
  }
}
