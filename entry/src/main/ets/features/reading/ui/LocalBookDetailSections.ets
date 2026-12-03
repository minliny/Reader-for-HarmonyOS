import type { ReaderSurfaceMaterialDecision } from '../../../app/HarmonyCapabilityPolicy';
import { bookAuthorLabel } from '../../../app/library/BookAuthorMetadata';
import { READER_ACTION_MIN_TARGET, ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderLabeledIconAction } from '../../../ui/controls/ReaderLabeledIconAction';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR, READER_FONT_NOTO_SANS_SC_UI_BOLD } from '../../../ui/foundation/ReaderFontFamilies';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderThemeRegistry';
import { READER_DETAIL_PRIMARY_ACTION } from '../../../ui/foundation/ReaderTransitionSignals';
import {
  TYPE_APP_COMPACT_BADGE,
  TYPE_APP_COMPACT_PRIMARY_ACTION,
  TYPE_APP_PRIMARY_ACTION,
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_SEGMENT_LABEL,
  TYPE_BOOK_DETAIL_SUMMARY,
  TYPE_BOOK_DETAIL_TAG,
  TYPE_BOOK_DETAIL_WIDE_TITLE,
  TYPE_CARD_SECTION_HEADING,
  TYPE_READER_PANEL_LABEL,
  TYPE_READER_PANEL_META,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { ReaderRaisedShape } from '../../../ui/layout/ReaderRaisedShape';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderPanelFrame, readerPanelOuterRadius, readerPanelOuterShadow } from '../../../ui/surfaces/ReaderPanelFrame';
import { defaultNavigationPreferences, readerSurfaceMaterialDecision } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceElevation, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { LocalReadingTocEntry } from '../application/LocalReadingFlowTypes';
import {
  DEFAULT_DETAIL_MANGA_GEOMETRY_SPEC,
  DETAIL_DOCK_HEIGHT,
  DETAIL_INFO_WIDTH,
  DETAIL_SUMMARY_BORDER,
  DETAIL_SUMMARY_PADDING,
  detailChapterPreviewKey,
  type DetailDirectoryFocusContext,
  type DetailMangaGeometrySpec,
  type DetailMangaSummaryVisual,
} from './LocalBookDetailModel';

const DEFAULT_MANGA_SUMMARY_VISUAL: DetailMangaSummaryVisual = {
  sectionFontWeight: 700,
  sectionFontSize: 15,
  sectionLineHeight: 22,
  bodyFontWeight: 400,
  introBodyFontSize: 14,
  introBodyLineHeight: 22,
  introBodyTop: 8,
  sectionActionGap: 4,
  sectionActionFontSize: 13,
  sectionActionLineHeight: 18,
  sectionActionIcon: 14,
  sectionActionHeight: 32,
  introExpandTop: 8,
  introMarginTop: 0,
  inkColor: '#000000',
  mutedColor: '#666666',
  accentColor: '#3FA374',
};

function detailSectionFeedback(
  role: ReaderAppColorRole,
  scheme: string,
  radius: number,
  pressed: boolean,
  enabled: boolean,
): ReaderPressFeedback {
  return new ReaderPressFeedback(readerAppColor(role, scheme), scheme, radius, radius, enabled, pressed);
}

@Component
export struct LocalBookDetailTags {
  @Prop appThemeScheme: string = 'day';
  @Prop sourceId: string = '';
  @Prop contentKindLabel: string = '';

  @Builder
  private metadataTag(kind: 'content' | 'origin') {
    Text(kind === 'origin' ? (this.sourceId === 'local' ? '本地藏书' : '在线') : this.contentKindLabel)
      .fontFamily(TYPE_BOOK_DETAIL_TAG.fontFamily)
      .fontWeight(TYPE_BOOK_DETAIL_TAG.fontWeight)
      .fontSize(TYPE_BOOK_DETAIL_TAG.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TAG.lineHeightFp, TYPE_BOOK_DETAIL_TAG.fontSizeFp))
      .padding({ left: 8, right: 8 })
      .fontColor(readerAppColor(kind === 'origin' ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.appThemeScheme))
      .backgroundColor(readerAppColor(kind === 'origin' ? 'TOK_PRIMARY_SOFT' : 'TOK_SURFACE_FIELD', this.appThemeScheme))
      .borderRadius(6);
  }

  build() {
    Row({ space: 6 }) {
      if (this.contentKindLabel.length > 0) {
        this.metadataTag('content');
      }
      this.metadataTag('origin');
    }
  }
}

@Component
export struct LocalBookDetailMoreSheet {
  @Prop reduceMotion: boolean = false;
  @Prop actions: ReaderMenuActionView[] = [];
  onChoose: (id: string) => void = (_id: string): void => {};

  @Builder
  private moreHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      scheme: 'auto',
    });
  }

  @Builder
  private moreActions() {
    Column() {
      ReaderActionMenuSurface({
        variant: 'bookshelf',
        actions: this.actions,
        scheme: 'auto',
        actionIdPrefix: 'reader-detail-',
        reduceMotion: this.reduceMotion,
        onAction: (id: string): void => this.onChoose(id),
      });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  build() {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: 'auto',
      header: (): void => { this.moreHeader(); },
      actions: (): void => { this.moreActions(); },
    });
  }
}

@Component
export struct LocalBookDetailFactsCard {
  @Prop appThemeScheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop sourceId: string = '';
  @Prop sourceName: string = '';
  @Prop lastChapter: string = '';
  @Prop sourceSwitchEnabled: boolean = false;
  @Prop removing: boolean = false;
  @Prop sourceFocusId: string = '';
  @Prop pressedAction: string = '';
  onObservePress: (action: string, event: TouchEvent, enabled: boolean) => void =
    (_action: string, _event: TouchEvent, _enabled: boolean): void => {};
  onSwitchSource: () => void = (): void => {};

  build() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 2 }) {
          Text('当前书源')
            .fontFamily(TYPE_READER_PANEL_META.fontFamily)
            .fontWeight(TYPE_READER_PANEL_META.fontWeight)
            .fontSize(TYPE_READER_PANEL_META.fontSizeFp)
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          Text(this.sourceName.trim() || (this.sourceId === 'local' ? '本地文件' : '书源未知'))
            .width('100%')
            .fontFamily(TYPE_READER_PANEL_LABEL.fontFamily)
            .fontWeight(TYPE_READER_PANEL_LABEL.fontWeight)
            .fontSize(TYPE_READER_PANEL_LABEL.fontSizeFp)
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        }.layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);
        if (this.sourceId !== 'local') {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Row({ space: 3 }) {
              Image(this.appThemeScheme === 'night' ? $r('app.media.rc_switch_horizontal_theme_night') : $r('app.media.rc_switch_horizontal'))
                .width(14).height(14).accessibilityLevel('no');
              Text('换源')
                .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
                .fontWeight(TYPE_APP_SEGMENT_LABEL.fontWeight)
                .fontSize(TYPE_APP_SEGMENT_LABEL.fontSizeFp)
                .lineHeight(readerLineHeightFp(TYPE_APP_SEGMENT_LABEL.lineHeightFp, TYPE_APP_SEGMENT_LABEL.fontSizeFp))
                .halfLeading(true)
                .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
            }.constraintSize({ minHeight: 32 }).padding({ left: 8, right: 10 })
              .scale(readerPressScale(this.pressedAction === 'source', this.reduceMotion))
              .opacity(readerPressOpacity(this.pressedAction === 'source', this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .attributeModifier(detailSectionFeedback('TOK_PAPER', this.appThemeScheme, 999,
                this.pressedAction === 'source', this.sourceSwitchEnabled && !this.removing))
              .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
              .accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
          }.constraintSize({ minWidth: 44, minHeight: 32 }).flexShrink(0)
            .responseRegion(readerUnionTouchRegion('100%', 32))
            .padding(0).backgroundColor(Color.Transparent).borderRadius(999)
            .id(this.sourceFocusId)
            .enabled(this.sourceSwitchEnabled && !this.removing)
            .opacity(this.sourceSwitchEnabled && !this.removing ? 1 : .45).accessibilityText('换源')
            .onTouch((event: TouchEvent): void => this.onObservePress('source', event, this.sourceSwitchEnabled && !this.removing))
            .onClick((): void => { this.onSwitchSource(); });
        }
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(`最新：${this.lastChapter.trim() || '暂无最新章节'}`).width('100%')
        .padding({ top: 8 }).border({ width: { top: 1 }, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
    }.width('100%').padding(12).alignItems(HorizontalAlign.Start)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) }).borderRadius(14);
  }
}

@Component
export struct LocalBookDetailSummaryCard {
  @Prop appThemeScheme: string = 'day';
  @Prop isManga: boolean = false;
  @Prop introText: string = '';
  @Prop introExpanded: boolean = false;
  @Prop introOverflow: boolean = false;
  @Prop introMeasured: boolean = false;
  @Prop mangaFontScaleValue: number = 1;
  @Prop mangaVisual: DetailMangaSummaryVisual = DEFAULT_MANGA_SUMMARY_VISUAL;
  onIntroAreaChange: (oldArea: Area, newArea: Area) => void = (_old: Area, _area: Area): void => {};
  onToggleIntro: () => void = (): void => {};

  @Builder
  private mangaIntro() {
    Column({ space: 0 }) {
      Text('简介').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD).fontWeight(this.mangaVisual.sectionFontWeight)
        .fontSize(this.mangaVisual.sectionFontSize).lineHeight(`${this.mangaVisual.sectionLineHeight}fp`).halfLeading(true)
        .minFontScale(Math.min(1, this.mangaFontScaleValue)).maxFontScale(Math.max(1, this.mangaFontScaleValue))
        .fontColor(this.mangaVisual.inkColor);
      Text(this.introText || '暂无简介').width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
        .fontWeight(this.mangaVisual.bodyFontWeight).fontSize(this.mangaVisual.introBodyFontSize).lineHeight(`${this.mangaVisual.introBodyLineHeight}fp`).halfLeading(false).wordBreak(WordBreak.BREAK_WORD)
        .minFontScale(Math.min(1, this.mangaFontScaleValue)).maxFontScale(Math.max(1, this.mangaFontScaleValue))
        .fontColor(this.mangaVisual.mutedColor).margin({ top: this.mangaVisual.introBodyTop })
        .maxLines(this.introExpanded || !this.introMeasured ? 10000 : 3).textOverflow({ overflow: TextOverflow.Ellipsis })
        .onAreaChange(this.onIntroAreaChange);
      if (this.introOverflow) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: this.mangaVisual.sectionActionGap }) {
            Text(this.introExpanded ? '收起' : '展开').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
              .fontWeight(this.mangaVisual.bodyFontWeight).fontSize(this.mangaVisual.sectionActionFontSize).lineHeight(`${this.mangaVisual.sectionActionLineHeight}fp`)
              .halfLeading(true).minFontScale(Math.min(1, this.mangaFontScaleValue)).maxFontScale(Math.max(1, this.mangaFontScaleValue))
              .fontColor(this.mangaVisual.accentColor);
            Image(this.appThemeScheme === 'night' ? $r('app.media.manga_directory_chevron_down_accent_theme_night') : $r('app.media.manga_directory_chevron_down_accent'))
              .width(this.mangaVisual.sectionActionIcon).height(this.mangaVisual.sectionActionIcon).rotate({ angle: this.introExpanded ? 180 : 0 })
              .accessibilityLevel('no');
          }.constraintSize({ minHeight: this.mangaVisual.sectionActionHeight });
        }.padding(0).backgroundColor(Color.Transparent).borderRadius(0)
          .constraintSize({ minWidth: READER_ACTION_MIN_TARGET, minHeight: this.mangaVisual.sectionActionHeight }).margin({ top: this.mangaVisual.introExpandTop })
          .attributeModifier(new ReaderActionAccessibility(this.introExpanded ? '收起简介' : '展开简介', true, false, true,
            new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 999), 'nativeButton'))
          .onClick((): void => this.onToggleIntro());
      }
    }.width('100%').alignItems(HorizontalAlign.Start).margin({ top: this.mangaVisual.introMarginTop })
      .padding(DETAIL_SUMMARY_PADDING).backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: DETAIL_SUMMARY_BORDER, color: readerAppColor('TOK_LINE', this.appThemeScheme) }).borderRadius(14);
  }

  @Builder
  private standardSummary() {
    Column({ space: 8 }) {
      Text('内容简介').fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily).fontWeight(TYPE_CARD_SECTION_HEADING.fontWeight)
        .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, TYPE_CARD_SECTION_HEADING.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      Stack({ alignContent: Alignment.Bottom }) {
        Text(this.introText || '暂无简介').width('100%').fontFamily(TYPE_BOOK_DETAIL_SUMMARY.fontFamily).fontWeight(TYPE_BOOK_DETAIL_SUMMARY.fontWeight).fontSize(TYPE_BOOK_DETAIL_SUMMARY.fontSizeFp)
          .lineHeight(`${TYPE_BOOK_DETAIL_SUMMARY.lineHeightFp}fp`)
          .halfLeading(false).wordBreak(WordBreak.BREAK_WORD)
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(this.introExpanded || !this.introMeasured ? 10000 : 4)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .onAreaChange(this.onIntroAreaChange);
        if (this.introOverflow && !this.introExpanded) {
          Row().width('100%').height(20)
            .linearGradient({ direction: GradientDirection.Bottom, colors: [
              [readerAppColor('app.detail.summaryFadeTransparent', this.appThemeScheme), 0],
              [readerAppColor('TOK_CARD_BG', this.appThemeScheme), 1],
            ] }).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
        }
      }.width('100%');
      if (this.introOverflow) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 4 }) {
            Text(this.introExpanded ? '收起' : '展开全部').fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily).fontWeight(TYPE_APP_SEGMENT_LABEL.fontWeight).fontSize(TYPE_APP_SEGMENT_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_SEGMENT_LABEL.lineHeightFp, TYPE_APP_SEGMENT_LABEL.fontSizeFp)).halfLeading(true)
              .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme));
            Image(this.appThemeScheme === 'night' ? $r('app.media.reader_chevron_down_primary_theme_night') :
              $r('app.media.reader_chevron_down_primary')).width(14).height(14)
              .rotate({ angle: this.introExpanded ? 180 : 0 }).accessibilityLevel('no');
          }
        }.id('reader-detail-summary-toggle').width('100%')
          .constraintSize({ minWidth: READER_ACTION_MIN_TARGET, minHeight: READER_ACTION_MIN_TARGET })
          .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
          .border({ width: { top: DETAIL_SUMMARY_BORDER }, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .attributeModifier(new ReaderActionAccessibility(this.introExpanded ? '收起简介' : '展开简介', true, false, true,
            new ReaderPressFeedback(Color.Transparent, this.appThemeScheme), 'nativeButton'))
          .onClick((): void => this.onToggleIntro());
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding(DETAIL_SUMMARY_PADDING)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: DETAIL_SUMMARY_BORDER, color: readerAppColor('TOK_LINE', this.appThemeScheme) }).borderRadius(14);
  }

  build() {
    if (this.isManga) this.mangaIntro();
    else this.standardSummary();
  }
}

@Component
export struct LocalBookDetailCatalogSection {
  @Prop appThemeScheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop admissionIdentity: string = '';
  @Prop wide: boolean = false;
  @Prop previewChapters: LocalReadingTocEntry[] = [];
  @Prop chapterCountText: string = '';
  @Prop emptyMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop removing: boolean = false;
  @Prop readingAvailable: boolean = true;
  @Prop currentChapterIndex: number = -1;
  @Prop directoryFocusId: string = '';
  @Prop pressedAction: string = '';
  @Prop retryLabel: string = '';
  canActOnPreview: (entry: LocalReadingTocEntry) => boolean = (_entry: LocalReadingTocEntry): boolean => false;
  onOpenDirectory: () => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onObservePress: (action: string, event: TouchEvent, enabled: boolean) => void =
    (_action: string, _event: TouchEvent, _enabled: boolean): void => {};

  @Builder
  private standardCatalogHeading() {
    Row({ space: 6 }) {
      Text('目录预览').fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily).fontWeight(TYPE_CARD_SECTION_HEADING.fontWeight).fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, TYPE_CARD_SECTION_HEADING.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      Text(this.chapterCountText)
        .layoutWeight(1).fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight).fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp)).fontFeature('"tnum" 1').fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
      ReaderLabeledIconAction({ specId: 'detail-directory', label: '完整目录', scheme: this.appThemeScheme,
        icon: this.appThemeScheme === 'night' ? $r('app.media.book_detail_directory_theme_night') : $r('app.media.book_detail_directory'),
        focusId: this.directoryFocusId, actionEnabled: !this.removing,
        onAction: (): void => { this.onOpenDirectory(); } });
    }.width('100%').constraintSize({ minHeight: 44 });
  }

  @Builder
  private chapterPreviewRow(entry: LocalReadingTocEntry, wide: boolean, position: number) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 6 }) {
        Text(entry.displayTitle ?? entry.title)
          .layoutWeight(1)
          .fontFamily(this.currentChapterIndex === entry.index ? TYPE_APP_COMPACT_PRIMARY_ACTION.fontFamily : TYPE_APP_ROW_DETAIL.fontFamily)
          .fontWeight(this.currentChapterIndex === entry.index ? TYPE_APP_COMPACT_PRIMARY_ACTION.fontWeight : TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(wide ? TYPE_APP_ROW_DETAIL.fontSizeFp : TYPE_READER_PANEL_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp)).halfLeading(true)
          .fontColor(readerAppColor(this.currentChapterIndex === entry.index ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.currentChapterIndex === entry.index) {
          Text('在读').fontFamily(TYPE_APP_COMPACT_BADGE.fontFamily).fontWeight(TYPE_APP_COMPACT_BADGE.fontWeight).fontSize(TYPE_APP_COMPACT_BADGE.fontSizeFp).lineHeight('14fp').halfLeading(true).padding({ left: 6, right: 6, top: 2, bottom: 2 })
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme))
            .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme)).borderRadius(5);
        } else {
          Image(this.appThemeScheme === 'night' ? $r('app.media.reader_chevron_right_theme_night') : $r('app.media.reader_chevron_right'))
            .width(wide ? 13 : 14).height(wide ? 13 : 14);
        }
      }.width('100%').constraintSize({ minHeight: wide ? 40 : 46 }).padding({ left: wide ? 12 : 14, right: wide ? 12 : 14 })
        .scale(readerPressScale(this.pressedAction === `chapter:${entry.index}`, this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedAction === `chapter:${entry.index}`, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .attributeModifier(detailSectionFeedback(this.currentChapterIndex === entry.index ? 'TOK_PRIMARY_SOFT' :
          wide ? 'TOK_CARD_BG' : 'app.surface.transparent', this.appThemeScheme, wide ? 12 : 0,
          this.pressedAction === `chapter:${entry.index}`, this.readingAvailable))
        .border({ width: wide ? 1 : { top: position > 0 ? 1 : 0 }, color: readerAppColor(
          this.currentChapterIndex === entry.index && wide ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.appThemeScheme) })
        .borderRadius(wide ? 12 : 0).accessibilityLevel('no-hide-descendants').hitTestBehavior(HitTestMode.None);
    }.width(wide ? undefined : '100%').layoutWeight(wide ? 1 : undefined)
      .constraintSize({ minWidth: 44, minHeight: 44 }).padding(0).backgroundColor(Color.Transparent).borderRadius(wide ? 12 : 0)
      .enabled(this.readingAvailable)
      .id(`reader-detail-preview-${entry.index}`)
      .accessibilityText(`${entry.displayTitle ?? entry.title}${this.currentChapterIndex === entry.index ? '，在读' : ''}`)
      .onTouch((event: TouchEvent): void => this.onObservePress(`chapter:${entry.index}`, event, this.canActOnPreview(entry)))
      .onClick((): void => { if (this.canActOnPreview(entry)) this.onSelectChapter(entry.index); });
  }

  build() {
    Column({ space: 8 }) {
      this.standardCatalogHeading();
      if (this.previewChapters.length === 0) {
        ReaderPageState({
          title: this.emptyMessage,
          loading: this.catalogBusy,
          actionLabel: !this.catalogBusy ? this.retryLabel : '',
          onAction: (): void => { this.onRetryCatalog(); },
        }).padding({ top: 24, bottom: 24 });
      } else if (this.wide) {
        Column({ space: 8 }) {
          ForEach([0, 2, 4], (start: number): void => {
            if (start < this.previewChapters.length) {
              Row({ space: 8 }) {
                this.chapterPreviewRow(this.previewChapters[start], true, start);
                if (start + 1 < this.previewChapters.length) this.chapterPreviewRow(this.previewChapters[start + 1], true, start + 1);
                else Blank().layoutWeight(1);
              }.width('100%');
            }
          }, (start: number): string => JSON.stringify([
            detailChapterPreviewKey(this.admissionIdentity, this.previewChapters[start]),
            detailChapterPreviewKey(this.admissionIdentity, this.previewChapters[start + 1]),
          ]));
        }.width('100%');
      } else {
        Column() {
          ForEach(this.previewChapters, (entry: LocalReadingTocEntry, position: number): void => {
            this.chapterPreviewRow(entry, false, position);
          }, (entry: LocalReadingTocEntry): string => detailChapterPreviewKey(this.admissionIdentity, entry));
        }.width('100%').backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
          .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) }).borderRadius(14).clip(true);
      }
    }.width('100%');
  }
}

@Component
export struct LocalBookDetailPinnedCard {
  @Prop appThemeScheme: string = 'day';
  @Prop appForeground: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop title: string = '';
  @Prop author: string = '';
  @Prop sourceId: string = '';
  @Prop contentKindLabel: string = '';
  @Prop readingLabel: string = '';
  @Prop readingAvailable: boolean = true;
  @Prop shelfLabel: string = '';
  @Prop shelfAvailable: boolean = true;
  @Prop shelfBusy: boolean = false;
  @Prop removing: boolean = false;
  @Prop catalogBusy: boolean = false;
  @Prop bookAvailable: boolean = true;
  @Prop readingEnabled: boolean = true;
  @Prop directoryFocusContext: DetailDirectoryFocusContext = 'detail';
  @Prop pressedAction: string = '';
  @BuilderParam cover: () => void = this.emptyBuilder;
  onObservePress: (action: string, event: TouchEvent, enabled: boolean) => void =
    (_action: string, _event: TouchEvent, _enabled: boolean): void => {};
  onTriggerAction: (primary: boolean) => void = (_primary: boolean): void => {};

  @Builder
  private emptyBuilder() {}

  @Builder
  private pinnedAction(primary: boolean) {
    Stack() {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text(primary ? this.readingLabel : this.shelfLabel).width('100%')
          .constraintSize({ minHeight: primary ? 40 : 36 })
          .fontFamily(TYPE_APP_PRIMARY_ACTION.fontFamily).fontWeight(TYPE_APP_PRIMARY_ACTION.fontWeight)
          .fontSize(TYPE_APP_PRIMARY_ACTION.fontSizeFp)
          .fontColor(!primary && this.shelfBusy ? Color.Transparent :
            readerAppColor(primary ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.appThemeScheme))
          .scale(readerPressScale(this.pressedAction === (primary ? 'read' : 'shelf'), this.reduceMotion))
          .opacity(readerPressOpacity(this.pressedAction === (primary ? 'read' : 'shelf'), this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .attributeModifier(detailSectionFeedback(primary ? 'TOK_PRIMARY_DARK' : 'TOK_SURFACE_FIELD',
            this.appThemeScheme, 999, this.pressedAction === (primary ? 'read' : 'shelf'),
            primary ? this.readingAvailable : this.shelfAvailable))
          .textAlign(TextAlign.Center).accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }.width('100%').constraintSize({ minWidth: 44, minHeight: 44 })
        .id(primary ? READER_DETAIL_PRIMARY_ACTION : `reader-detail-shelf-action:${this.shelfLabel}`)
        .padding(0).backgroundColor(Color.Transparent).borderRadius(999)
        .enabled(primary ? this.readingAvailable : this.shelfAvailable)
        .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'key-control', id: primary ? 'detail-read' : 'detail-shelf',
            busy: primary ? this.removing || this.catalogBusy : this.shelfBusy,
            unavailable: !this.bookAvailable || (primary && this.sourceId === 'local' && !this.readingEnabled) } as LayoutInvariantTag : undefined)
        .opacity((primary ? this.readingAvailable : this.shelfAvailable) ? 1 : .45)
        .accessibilityText(primary ? this.readingLabel : this.shelfLabel)
        .onTouch((event: TouchEvent): void => this.onObservePress(primary ? 'read' : 'shelf', event,
          primary ? this.readingAvailable : this.shelfAvailable))
        .onClick((): void => { this.onTriggerAction(primary); });
      if (!primary && this.shelfBusy) {
        LoadingProgress().width(18).height(18).color(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme))
          .enableLoading(this.appForeground && this.directoryFocusContext === 'detail' && !this.reduceMotion)
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }
    }.width('100%');
  }

  build() {
    Column({ space: 12 }) {
      Scroll() {
        Column({ space: 8 }) {
          this.cover();
          Text(this.title).width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_BOOK_DETAIL_WIDE_TITLE.fontFamily).fontWeight(TYPE_BOOK_DETAIL_WIDE_TITLE.fontWeight).fontSize(TYPE_BOOK_DETAIL_WIDE_TITLE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_WIDE_TITLE.lineHeightFp, TYPE_BOOK_DETAIL_WIDE_TITLE.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).textAlign(TextAlign.Center);
          Text(bookAuthorLabel(this.author)).width('100%').fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight).fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).textAlign(TextAlign.Center)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          LocalBookDetailTags({
            appThemeScheme: this.appThemeScheme,
            sourceId: this.sourceId,
            contentKindLabel: this.contentKindLabel,
          });
        }.width('100%').alignItems(HorizontalAlign.Center);
      }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Off)
        .id('reader-detail-info-card-content');
      Column({ space: 8 }) {
        this.pinnedAction(true);
        this.pinnedAction(false);
      }.width('100%').padding({ top: 12 })
        .border({ width: { top: 1 }, color: readerAppColor('TOK_LINE', this.appThemeScheme) });
    }.width(DETAIL_INFO_WIDTH).height('100%').padding(16)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .borderRadius(18).border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
      .shadow(readerSurfaceElevation('card', this.appThemeScheme)).id('reader-detail-info-card');
  }
}

@Component
export struct LocalBookDetailActionDock {
  @Prop appThemeScheme: string = 'day';
  @Prop appForeground: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop isManga: boolean = false;
  @Prop sourceId: string = '';
  @Prop admissionIdentity: string = '';
  @Prop liveWidth: number = 0;
  @Prop footerHeight: number = 0;
  @Prop footerBottom: number = 0;
  @Prop footerInsetLeft: number = 0;
  @Prop dockContentGap: number = 0;
  @Prop dockPadding: number = 9;
  @Prop dockGap: number = 12;
  @Prop dockSecondaryWidth: number = 94;
  @Prop mangaFontScaleValue: number = 1;
  @Prop readingLabel: string = '';
  @Prop readingAvailable: boolean = true;
  @Prop shelfLabel: string = '';
  @Prop shelfAvailable: boolean = true;
  @Prop shelfBusy: boolean = false;
  @Prop shelfColor: ResourceColor = '#000000';
  @Prop primaryTextColor: string = '#FFFFFF';
  @Prop primaryPressColor: string = '#3FA374';
  @Prop secondaryBorderColor: string = '#E0E0E0';
  @Prop secondaryPressColor: string = '#F5F5F5';
  @Prop removing: boolean = false;
  @Prop catalogBusy: boolean = false;
  @Prop bookAvailable: boolean = true;
  @Prop readingEnabled: boolean = true;
  @Prop mangaSpec: DetailMangaGeometrySpec = DEFAULT_DETAIL_MANGA_GEOMETRY_SPEC;
  @Prop dockNativeShape: ReaderRaisedShape | undefined = undefined;
  @Prop floatingDockMaterial: ReaderSurfaceMaterialDecision =
    readerSurfaceMaterialDecision('floatingDock', defaultNavigationPreferences(), 'day', 'day');
  onContinue: () => void = (): void => {};
  onCommitShelf: (identity: string) => void = (_identity: string): void => {};
  onDockAreaChange: (oldArea: Area, nextArea: Area) => void = (_old: Area, _next: Area): void => {};

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      // Keep the fade out of the scaffold's footer measurement loop.
      Stack({ alignContent: Alignment.TopStart }) {
        Column().width(this.liveWidth).height(this.footerHeight + this.footerBottom + this.dockContentGap)
          .position({ x: -this.footerInsetLeft, y: -this.dockContentGap })
          .linearGradient({ direction: GradientDirection.Top, colors: [
            [readerAppColor('app.detail.footerFadeSolid', this.appThemeScheme), 0],
            [readerAppColor('app.detail.footerFadeSoft', this.appThemeScheme), .68],
            [readerAppColor('app.detail.footerFadeTransparent', this.appThemeScheme), 1],
          ] }).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
      }.width(0).height(0).clip(false).hitTestBehavior(HitTestMode.None);

      Stack({ alignContent: Alignment.Center }) {
        Stack({ alignContent: Alignment.Center }) {
          Row({ space: this.dockGap }) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Text(this.readingLabel).width('100%')
              .constraintSize({ minHeight: 44 })
              .padding({ left: this.isManga ? 16 : 0, right: this.isManga ? 16 : 0 })
              .fontFamily(this.isManga ? READER_FONT_NOTO_SANS_SC_UI_BOLD : TYPE_APP_PRIMARY_ACTION.fontFamily)
              .fontSize(this.isManga ? this.mangaSpec.detailPrimaryFontSize : TYPE_CARD_SECTION_HEADING.fontSizeFp)
              .lineHeight(this.isManga ? `${this.mangaSpec.detailPrimaryLineHeight}fp` : undefined)
              .minFontScale(Math.min(1, this.mangaFontScaleValue))
              .maxFontScale(Math.max(1, this.mangaFontScaleValue))
              .halfLeading(this.isManga)
              .fontWeight(this.isManga ? this.mangaSpec.groupFontWeight : TYPE_APP_PRIMARY_ACTION.fontWeight)
              .fontColor(this.primaryTextColor)
              .textAlign(TextAlign.Center).accessibilityLevel('no');
          }.layoutWeight(1)
            .id(READER_DETAIL_PRIMARY_ACTION)
            .height(44).constraintSize({ minHeight: 44 })
            .padding(0).borderRadius(999)
            .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
              ? { role: 'key-control', id: 'detail-read', busy: this.removing || this.catalogBusy,
                unavailable: !this.bookAvailable || (this.sourceId === 'local' && !this.readingEnabled) } as LayoutInvariantTag : undefined)
            .opacity(this.readingAvailable ? 1 : this.isManga ? this.mangaSpec.disabledOpacity : 0.5)
            .attributeModifier(new ReaderActionAccessibility(this.readingLabel, this.readingAvailable, false, true,
              new ReaderPressFeedback(this.primaryPressColor, this.appThemeScheme,
                999, 999, this.readingAvailable), 'nativeButton'))
            .onClick((): void => { this.onContinue(); });
          ForEach([this.admissionIdentity], (identity: string) => {
            Stack({ alignContent: Alignment.Center }) {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Text(this.shelfLabel).width(this.dockSecondaryWidth)
                  .constraintSize({ minHeight: 44 })
                  .padding({ left: this.isManga ? 6 : 0, right: this.isManga ? 6 : 0 })
                  .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
                  .fontSize(this.isManga ? this.mangaSpec.detailSecondaryFontSize : TYPE_APP_SEGMENT_LABEL.fontSizeFp)
                  .lineHeight(this.isManga ? `${this.mangaSpec.detailSecondaryLineHeight}fp` : undefined)
                  .minFontScale(Math.min(1, this.mangaFontScaleValue))
                  .maxFontScale(Math.max(1, this.mangaFontScaleValue))
                  .halfLeading(this.isManga).fontWeight(TYPE_APP_SEGMENT_LABEL.fontWeight)
                  .textAlign(TextAlign.Center).fontColor(this.shelfColor)
                  .accessibilityLevel('no');
              }.width(this.dockSecondaryWidth)
                .id(`reader-detail-shelf-action:${this.shelfLabel}`)
                .height(44).constraintSize({ minHeight: 44 })
                .padding(0).borderRadius(999)
                .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
                  ? { role: 'key-control', id: 'detail-shelf', busy: this.shelfBusy, unavailable: !this.bookAvailable } as LayoutInvariantTag : undefined)
                .opacity(this.shelfAvailable ? 1 : this.isManga ? this.mangaSpec.disabledOpacity : 0.4)
                .border({ width: 1, color: this.secondaryBorderColor })
                .attributeModifier(new ReaderActionAccessibility(this.shelfLabel, this.shelfAvailable, false, true,
                  new ReaderPressFeedback(this.secondaryPressColor, this.appThemeScheme,
                    999, 999, this.shelfAvailable), 'nativeButton'))
                .onClick((): void => { this.onCommitShelf(identity); });
              if (this.shelfBusy) {
                LoadingProgress().width(18).height(18).color(readerAppColor('TOK_MESSAGE_MUTED', this.appThemeScheme))
                  .enableLoading(this.appForeground && !this.reduceMotion);
              }
            }
          }, (identity: string): string => identity);
        }.width('100%')
          .constraintSize({ minHeight: 44 }).alignItems(VerticalAlign.Center);
        // The viewport-bottom owner aligns this complete measured surface.
        }.width('100%')
          .constraintSize({ minHeight: this.isManga ? this.mangaSpec.detailDockHeight : DETAIL_DOCK_HEIGHT })
          .padding(this.dockPadding)
          .attributeModifier(new ReaderPanelFrame('floating-action-dock', this.appThemeScheme, false, this.dockNativeShape,
            this.floatingDockMaterial));
      }.width('100%')
        .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'primary-dock', id: 'detail-dock' } as LayoutInvariantTag : undefined)
        .borderRadius(readerPanelOuterRadius('floating-action-dock', false, this.dockNativeShape))
        .shadow(readerPanelOuterShadow('floating-action-dock', this.appThemeScheme, this.floatingDockMaterial))
        .clip(false)
        .hitTestBehavior(HitTestMode.Default)
        .onTouch((): void => {})
        .onAreaChange(this.onDockAreaChange);
    }.width('100%').clip(false);
  }
}
