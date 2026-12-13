import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAnimatePress, ReaderDelayedRowPress, readerPressOpacity, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { TYPE_APP_ROW_DETAIL, TYPE_APP_SEGMENT_LABEL, TYPE_CARD_SECTION_HEADING,
  readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { detailChapterEmptyText, detailDirectoryTargetIsCurrent, resolveDetailDirectorySummary,
  type DetailDirectoryShortcutKind, type DetailDirectorySummaryFacts,
  type DetailDirectorySummaryTarget } from '../presentation/DetailDirectorySummaryPolicy';

// All chapter buttons use the same layout-audit contract.
const DETAIL_DIRECTORY_SHORTCUT_ID = 'reader-detail-preview-';

interface DetailDirectoryOpening {
  opening: string;
}

interface DetailDirectoryReadingCard {
  opening: string;
  target: DetailDirectorySummaryTarget;
}

interface DetailDirectoryLatestRow {
  opening: string;
  target: DetailDirectorySummaryTarget;
  isNewest: boolean;
}

interface DetailLatestTag {
  label: string;
  accent: boolean;
}

// Scale the entire shortcut. Its ordinal and order hint retain their own theme contrast.
@Extend(Button)
function detailShortcutMotion(pressed: boolean, reduceMotion: boolean) {
  .scale(readerPressScale(pressed, reduceMotion))
  .opacity(readerPressOpacity(pressed, reduceMotion))
}

@Component
export struct DetailDirectorySummary {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  private cancelPress(): void { this.rowPress.cancel(); }
  aboutToDisappear(): void { this.cancelPress(); }
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop @Watch('refreshSummary') book: ReadingBookDetail;
  @Prop @Watch('refreshSummary') toc: LocalReadingTocEntry[] = [];
  @Prop @Watch('refreshSummary') currentChapterIndex: number = -1;
  @Prop @Watch('cancelPress') catalogBusy: boolean = false;
  @Prop loadingMessage: string = '';
  @Prop readingEnabled: boolean = true;
  @Prop readingBlockedReason: string = '';
  @Prop @Watch('cancelPress') directoryFocusId: string = '';
  @Prop @Watch('cancelPress') directoryEnabled: boolean = false;
  @Prop @Watch('cancelPress') chapterEnabled: boolean = false;
  canOpenDirectory: () => boolean = (): boolean => false;
  canSelectChapter: () => boolean = (): boolean => false;
  onOpenDirectory: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onRetryCatalog: () => void = (): void => {};
  @State private summary: DetailDirectorySummaryFacts = resolveDetailDirectorySummary({ toc: [],
    manga: false, currentChapterIndex: -1 });

  aboutToAppear(): void { this.refreshSummary(); }

  private refreshSummary(): void {
    this.cancelPress();
    this.summary = resolveDetailDirectorySummary({ toc: this.toc, manga: this.book.contentKind === 'manga',
      currentChapterIndex: this.currentChapterIndex, mangaPosition: this.book.mangaPosition });
  }

  private isCurrentChapter(target: DetailDirectorySummaryTarget): boolean {
    return target.chapterIndex !== undefined && target.chapterIndex === this.summary.currentChapterIndex;
  }

  private shortcutEnabled(target: DetailDirectorySummaryTarget): boolean {
    return target.chapterIndex === undefined ? this.directoryEnabled : this.chapterEnabled;
  }

  private openShortcut(opening: string, kind: DetailDirectoryShortcutKind, displayed: DetailDirectorySummaryTarget): void {
    if (opening !== this.directoryFocusId || this.catalogBusy || this.summary.chapterCount === 0 ||
      !detailDirectoryTargetIsCurrent(displayed, this.summary, kind)) return;
    if (displayed.chapterIndex === undefined) {
      if (this.canOpenDirectory()) this.onOpenDirectory();
    } else if (this.canSelectChapter()) this.onSelectChapter(displayed.chapterIndex);
  }

  private shortcutAccessibilityText(kind: DetailDirectoryShortcutKind, target: DetailDirectorySummaryTarget): string {
    if (kind === 'reading') {
      const meta = this.summary.readingMetaText.length > 0 ? `，${this.summary.readingMetaText}` : '';
      return `${this.summary.readingLabel}，${target.title}${meta}`;
    }
    return this.isCurrentChapter(target) ? `当前，${target.title}` : target.title;
  }

  private shortcutKey(target: DetailDirectorySummaryTarget, opening: string): string {
    return JSON.stringify([opening, target.chapterIndex, target.canonicalChapterTitle, target.title, target.ordinal]);
  }

  @Builder
  private heading() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center }) {
      Row({ space: 6 }) {
        Text('目录')
          .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
          .fontWeight(FontWeight.Bold).fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, TYPE_CARD_SECTION_HEADING.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(this.summary.chapterCountText)
          .flexShrink(1)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight).fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }.flexGrow(1).margin({ right: 8 });
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 4 }) {
          Text('完整目录')
            .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
            .fontWeight(FontWeight.Medium).fontSize(12).lineHeight('16fp')
            .fontColor(readerAppColor('TOK_GREEN', this.scheme));
          ReaderSymbolIcon({ symbol: readerUiSymbol('chevronRight'), iconSize: 12,
            iconColor: readerAppColor('TOK_GREEN', this.scheme) });
        }.scale(readerPressScale(this.pressedKey === 'directory', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressedKey === 'directory', this.reduceMotion))
          .hitTestBehavior(HitTestMode.None)
          .constraintSize({ minHeight: 30 }).padding({ top: 7, right: 10, bottom: 7, left: 10 })
          .alignItems(VerticalAlign.Center)
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme,
            15, 15, this.directoryEnabled, this.pressedKey === 'directory', false));
      }
      .constraintSize({ minWidth: 44, minHeight: 44 }).padding(0)
      .backgroundColor(Color.Transparent).borderRadius(0)
      .id(this.directoryFocusId)
      .enabled(this.directoryEnabled)
      .accessibilityText('完整目录')
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, 'directory', this.directoryEnabled && this.canOpenDirectory());
      })
      .onClick((): void => { if (this.canOpenDirectory()) this.onOpenDirectory(); });
    }.width('100%').padding({ top: 4, right: 14, bottom: 2, left: 14 });
  }

  @Builder
  private readingCard($$: DetailDirectoryReadingCard) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: 7 }) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, justifyContent: FlexAlign.SpaceBetween }) {
          Row({ space: 5 }) {
            ReaderSymbolIcon({ symbol: readerUiSymbol('source'), iconSize: 13,
              iconColor: readerAppColor('TOK_GREEN', this.scheme) });
            Text(this.summary.readingLabel).id('reader-detail-reading-label')
              .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily).fontWeight(FontWeight.Medium)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_GREEN', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }.margin({ right: 8 });
          if (this.summary.readingMetaText.length > 0) {
            Text(this.summary.readingMetaText).id('reader-detail-reading-meta')
              .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontSize(11).lineHeight('15fp').fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .textAlign(TextAlign.End);
          }
        }.width('100%');
        Row({ space: 8 }) {
          Text($$.target.title).id('reader-detail-reading-title')
            .layoutWeight(1)
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(FontWeight.Bold)
            .fontSize(14).lineHeight('20fp')
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          ReaderSymbolIcon({ symbol: readerUiSymbol('chevronRight'), iconSize: 12,
            iconColor: readerAppColor('TOK_GREEN', this.scheme) });
        }.width('100%').alignItems(VerticalAlign.Center);
        if (this.summary.percent !== undefined) {
          Progress({ value: this.summary.percent, total: 100, type: ProgressType.Linear })
            .id('reader-detail-reading-progress').width('100%').height(4).style({ strokeWidth: 4 })
            .color(readerAppColor('TOK_GREEN', this.scheme))
            .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
            .accessibilityLevel('no');
        }
      }.width('100%').padding({ top: 11, right: 12, bottom: 11, left: 12 }).alignItems(HorizontalAlign.Start);
    }
    .detailShortcutMotion(this.pressedKey === 'reading', this.reduceMotion)
    .id(`${DETAIL_DIRECTORY_SHORTCUT_ID}reading`)
    .width('100%').constraintSize({ minHeight: 44 }).padding(0).clip(true)
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_PRIMARY_BORDER', this.scheme) })
    .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme),
      this.scheme, 12, 12, this.shortcutEnabled($$.target), this.pressedKey === 'reading', false))
    .onTouch((event: TouchEvent): void => {
      this.rowPress.observe(event, 'reading', !this.catalogBusy && this.shortcutEnabled($$.target));
    })
    .enabled(this.shortcutEnabled($$.target))
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .accessibilityText(this.shortcutAccessibilityText('reading', $$.target))
    .onClick((): void => this.openShortcut($$.opening, 'reading', $$.target));
  }

  @Builder
  private latestTag($$: DetailLatestTag) {
    Text($$.label)
      .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
      .fontWeight($$.accent ? FontWeight.Bold : FontWeight.Medium)
      .fontSize(10).lineHeight('14fp')
      .fontColor(readerAppColor($$.accent ? 'TOK_ACCENT' : 'TOK_GREEN', this.scheme))
      .padding({ top: 2, right: 6, bottom: 2, left: 6 })
      .borderRadius($$.accent ? 5 : 6)
      .backgroundColor(readerAppColor($$.accent ? 'TOK_READ_CLAY_DOT' : 'TOK_PRIMARY_SOFT', this.scheme));
  }

  @Builder
  private latestRow($$: DetailDirectoryLatestRow) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 9 }) {
        Text($$.target.ordinal !== undefined ? `${$$.target.ordinal}` : '')
          .constraintSize({ minWidth: 32 })
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontSize(11).lineHeight('16fp').fontFeature('"tnum" 1')
          .fontWeight(this.isCurrentChapter($$.target) ? FontWeight.Medium : FontWeight.Normal)
          .fontColor(readerAppColor(this.isCurrentChapter($$.target) ? 'TOK_GREEN' : 'TOK_MUTED', this.scheme));
        Text($$.target.title).id(`reader-detail-latest-title:${$$.target.chapterIndex}`)
          .layoutWeight(1).fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontSize(13).lineHeight('18fp')
          .fontWeight(this.isCurrentChapter($$.target) ? FontWeight.Medium : FontWeight.Normal)
          .fontColor(readerAppColor(this.isCurrentChapter($$.target) ? 'TOK_GREEN' : 'TOK_INK', this.scheme))
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.isCurrentChapter($$.target)) {
          this.latestTag({ label: '当前', accent: false });
        } else if ($$.isNewest) {
          this.latestTag({ label: '新', accent: true });
        }
        ReaderSymbolIcon({ symbol: readerUiSymbol('chevronRight'), iconSize: 12,
          iconColor: readerAppColor('TOK_MUTED', this.scheme), iconOpacity: 0.45 });
      }.width('100%').padding({ top: 9, right: 14, bottom: 9, left: 14 }).alignItems(VerticalAlign.Center);
    }
    .detailShortcutMotion(this.pressedKey === `latest:${$$.target.chapterIndex}`, this.reduceMotion)
    .id(`${DETAIL_DIRECTORY_SHORTCUT_ID}latest:${$$.target.chapterIndex}`)
    .width('100%').constraintSize({ minHeight: 44 }).padding(0).borderRadius(0)
    .attributeModifier(new ReaderPressFeedback(readerAppColor(this.isCurrentChapter($$.target) ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme),
      this.scheme, 0, 0, this.shortcutEnabled($$.target), this.pressedKey === `latest:${$$.target.chapterIndex}`, false))
    .onTouch((event: TouchEvent): void => {
      this.rowPress.observe(event, `latest:${$$.target.chapterIndex}`, !this.catalogBusy && this.shortcutEnabled($$.target));
    })
    .enabled(this.shortcutEnabled($$.target))
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .accessibilityText(this.shortcutAccessibilityText('latest', $$.target))
    .accessibilitySelected(this.isCurrentChapter($$.target))
    .onClick((): void => this.openShortcut($$.opening, 'latest', $$.target));
  }

  @Builder
  private fullWidthSeparator() {
    Divider().strokeWidth(TOK_BORDER_W).color(readerAppColor('TOK_LINE', this.scheme))
      .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private separator() {
    Divider().strokeWidth(TOK_BORDER_W).color(readerAppColor('TOK_LINE', this.scheme))
      .margin({ left: 14, right: 14 }).accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private chapterShortcuts($$: DetailDirectoryOpening) {
    Column() {
      ForEach([this.summary.reading], (target: DetailDirectorySummaryTarget): void => {
        this.readingCard({ opening: $$.opening, target });
      }, (target: DetailDirectorySummaryTarget): string => this.shortcutKey(target, $$.opening));
    }.width('100%').padding({ left: 12, right: 12, bottom: 14 }).alignItems(HorizontalAlign.Start);
    this.fullWidthSeparator();
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, justifyContent: FlexAlign.SpaceBetween }) {
      Text('最新更新')
        .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily).fontWeight(FontWeight.Medium).fontSize(12).lineHeight('16fp')
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      Text(this.summary.latestOrderText)
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontSize(11).lineHeight('14fp')
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
    }.width('100%').padding({ top: 9, right: 14, bottom: 9, left: 14 })
      .backgroundColor(readerAppColor('TOK_SS_COLUMN_HEADER_BG', this.scheme));
    this.fullWidthSeparator();
    Column() {
      ForEach(this.summary.latest, (target: DetailDirectorySummaryTarget, index: number): void => {
        Column() {
          if (index > 0) this.separator();
          this.latestRow({ opening: $$.opening, target, isNewest: index === 0 });
        }.width('100%').alignItems(HorizontalAlign.Start);
      }, (target: DetailDirectorySummaryTarget, index: number): string => `${index}:${this.shortcutKey(target, $$.opening)}`);
    }.width('100%').padding({ bottom: 4 }).alignItems(HorizontalAlign.Start);
  }

  build() {
    Column() {
      this.heading();
      if (this.summary.chapterCount === 0 || this.catalogBusy) {
        Column() {
          ReaderPageState({ variant: 'inline', padded: false, loading: this.catalogBusy,
            message: detailChapterEmptyText(this.loadingMessage, this.readingEnabled, this.readingBlockedReason),
            actionLabel: !this.catalogBusy && !this.readingEnabled ? '重试加载' : '',
            onAction: (): void => { if (this.canOpenDirectory()) this.onRetryCatalog(); } });
        }.width('100%').padding({ left: 14, right: 14, top: 8, bottom: 16 });
      } else {
        Column() {
          this.chapterShortcuts({ opening: this.directoryFocusId });
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
    }
    .id('reader-detail-directory-summary')
    .width('100%').alignItems(HorizontalAlign.Start)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) }).borderRadius(16).clip(true);
  }
}
