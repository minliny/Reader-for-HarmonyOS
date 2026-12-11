import { common } from '@kit.AbilityKit';
import { READER_EFFECT_SYS_OPTIONS, readerFrostedBarMaterial, readerFrostedSurfaceElevation, resolveSheetSpec,
  readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, readerCustomSurfaceBackground, readerCustomSurfaceEffect,
  readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { isReaderNativeChromeStyle,
  type ReaderCustomSurfacePaint, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderActionMenuSurface, type ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { detailChapterPreview } from '../presentation/DetailChapterPreview';
import { resolveReadingDetailShelfAction, type ReadingDetailShelfAction } from '../presentation/ReadingDetailShelfActionPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { bookAuthorLabel } from '../../../app/library/BookAuthorMetadata';
import { bookIntroText } from '../../../app/library/BookIntroText';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { TOK_BORDER_W, TOK_SPACE_MD, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_COMPACT_BADGE,
  TYPE_APP_COMPACT_PRIMARY_ACTION,
  TYPE_APP_PRIMARY_ACTION,
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_SEGMENT_LABEL,
  TYPE_BOOK_DETAIL_AUTHOR,
  TYPE_BOOK_DETAIL_SUMMARY,
  TYPE_BOOK_DETAIL_TAG,
  TYPE_BOOK_DETAIL_TITLE,
  TYPE_CARD_SECTION_HEADING,
  TYPE_READER_PANEL_LABEL,
  TYPE_READER_PANEL_META,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import { ReaderDocumentSaveHost, type ReaderDocumentSaveResult } from '../application/ReadingPlatformBridge';
import { readerCanShareOriginal, readerOriginalBookExtension, type ReaderShareResult, type RetainedShareFile } from '../application/ReaderShareActions';
import { readerDocumentSaveMessage, readerShareMessage, readerSystemShareActions } from './ReaderSharePresentation';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { READER_DETAIL_TRANSITION_HEADER, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import type { ReaderSecondaryAction, ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { DetailDirectoryFocusFrame, buildDetailMenuActions, detailBookIsAvailable, detailChapterCountText,
  detailChapterEmptyText, detailReadingActionText, type DetailDirectoryFocusContext } from './LocalBookDetailModel';

const DETAIL_COVER_HEIGHT_VP = 118;
const DETAIL_HERO_TOP_INSET_VP = 12;
const DETAIL_TITLE_FADE_VP = 32;

interface DetailMoreTriggerInput {
  action: ReaderSecondaryAction;
}

interface DetailCoverSize {
  width: number;
  height: number;
}

interface DetailPreviewRowInput {
  entry: LocalReadingTocEntry;
  wide: boolean;
  position: number;
}

interface DetailPreviewPairInput {
  left: LocalReadingTocEntry;
  right?: LocalReadingTocEntry;
}

@Component
struct LocalBookDetailTags {
  @Prop appThemeScheme: string = 'day';
  @Prop sourceId: string = '';
  @Prop contentKindLabel: string = '';

  build() {
    Row({ space: 6 }) {
      if (this.contentKindLabel.length > 0) {
        Text(this.contentKindLabel)
          .fontFamily(TYPE_BOOK_DETAIL_TAG.fontFamily)
          .fontWeight(TYPE_BOOK_DETAIL_TAG.fontWeight)
          .fontSize(TYPE_BOOK_DETAIL_TAG.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TAG.lineHeightFp, TYPE_BOOK_DETAIL_TAG.fontSizeFp))
          .padding({ left: 8, right: 8, top: 2, bottom: 2 })
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme))
          .borderRadius(6);
      }
      Text(this.sourceId === 'local' ? '本地藏书' : '连载中')
        .fontFamily(TYPE_BOOK_DETAIL_TAG.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_TAG.fontWeight)
        .fontSize(TYPE_BOOK_DETAIL_TAG.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TAG.lineHeightFp, TYPE_BOOK_DETAIL_TAG.fontSizeFp))
        .padding({ left: 8, right: 8, top: 2, bottom: 2 })
        .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
        .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme))
        .borderRadius(6);
    }
  }
}

@Component
export struct LocalBookDetail {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('onShareForegroundChanged') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onBookChanged') book: ReadingBookDetail;
  @Prop @Watch('onTocChanged') toc: LocalReadingTocEntry[] = [];
  @Prop sourceSwitchEnabled: boolean = false;
  @Prop groupEnabled: boolean = false;
  @Prop downloadsEnabled: boolean = false;
  @Prop @Watch('refreshChapterPreview') currentChapterIndex: number = -1;
  @Prop readingEnabled: boolean = true;
  @Prop readingBlockedReason: string = '';
  @Prop inBookshelf: boolean = true;
  @Prop removalEnabled: boolean = true;
  @Prop removing: boolean = false;
  @Prop adding: boolean = false;
  @Prop cancellingAdd: boolean = false;
  @Prop @Watch('onShelfMessageChanged') shelfMessage: string = '';
  @Prop @Watch('onDirectoryFocusIdentityChanged') admissionIdentity: string = '';
  @Prop @Watch('onDirectoryFocusContextChanged') directoryFocusContext: DetailDirectoryFocusContext = 'detail';
  @Prop loadingMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  isDetailActionCurrent: () => boolean = (): boolean => true;
  retainedShareFile: RetainedShareFile | undefined = undefined;
  captureDocumentSave: (() => (() => boolean)) | undefined = undefined;
  onContinue: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onOpenDirectory: () => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onOpenGroup: (focusId: string) => void = (_focusId: string): void => {};
  onMoreBack: (handler: (() => boolean) | undefined, lease: string) => void =
    (_handler: (() => boolean) | undefined, _lease: string): void => {};
  onRemove: (identity?: string) => void = (_identity?: string): void => {};
  onCancelAdd: (identity?: string) => void = (_identity?: string): void => {};
  onBack: () => void = (): void => {};
  @State private introExpanded: boolean = false;
  @State private detailTitleOpacity: number = 0;
  @State private previewChapters: LocalReadingTocEntry[] = [];
  @State private moreOpen: boolean = false;
  @State private moreSheetId: string = '';
  private moreRevision: number = 0;
  private moreRestoreFocus: boolean = false;
  private pendingMoreAction: string = '';
  private shownBookIdentity: string = '';
  @State private failedCoverUrls: string[] = [];
  private mounted: boolean = false;
  private shareGeneration: number = 0;
  private saveGeneration: number = 0;
  private savePresentationIdentity: string = '';
  @State private shareBusy: boolean = false;
  @State private savingOriginal: boolean = false;
  private pendingDirectoryFocus: string = '';
  private directoryFocusGeneration: number = 0;
  private lastShelfFeedback: string = '';

  aboutToAppear(): void {
    this.mounted = true;
    registerReaderFonts(this.getUIContext().getFont());
    this.onBookChanged();
    this.onShelfMessageChanged();
  }

  aboutToDisappear(): void {
    this.closeMore(false);
    this.mounted = false;
    this.retireShareAction();
    this.retireSaveOriginal();
    this.cancelDirectoryFocusRestore();
    this.transientFeedback.reset();
  }

  private onBookChanged(): void {
    this.onDirectoryFocusIdentityChanged();
    const identity = this.detailScrollIdentity();
    if (identity !== this.shownBookIdentity) {
      this.shownBookIdentity = identity;
      this.detailTitleOpacity = 0;
      this.failedCoverUrls = [];
      this.introExpanded = false;
    }
    this.refreshChapterPreview();
  }

  private refreshChapterPreview(): void {
    this.previewChapters = detailChapterPreview(this.toc, this.currentChapterIndex, this.book.contentKind === 'manga');
  }

  private onTocChanged(): void { this.refreshChapterPreview(); }

  private readingEnabledNow(): boolean { return this.detailKindConfirmed() && this.readingActionAvailable(); }

  private wideDetail(): boolean {
    this.metricsRevision;
    return readerIsExpandedWidth(readerWindowMetrics().windowRect.width);
  }

  private detailHeroTopInset(): number {
    return this.secondaryNativeTitle() && !this.wideDetail() ? 0 : DETAIL_HERO_TOP_INSET_VP;
  }

  private contentKindTag(): string {
    return this.book.contentKind === 'manga' ? '漫画' : '小说';
  }

  private chapterPreviewPairs(): DetailPreviewPairInput[] {
    const pairs: DetailPreviewPairInput[] = [];
    for (let i = 0; i < this.previewChapters.length; i += 2) {
      pairs.push({ left: this.previewChapters[i], right: this.previewChapters[i + 1] });
    }
    return pairs;
  }

  @Builder
  private detailCover($$: DetailCoverSize) {
    Stack() {
      if (this.displayCoverUrl() !== undefined) {
        Image(this.displayCoverUrl() as string).width($$.width).height($$.height).objectFit(ImageFit.Cover).borderRadius(8)
          .autoResize(true).sourceSize({
            width: Math.max(1, Math.round(this.getUIContext().vp2px($$.width))),
            height: Math.max(1, Math.round(this.getUIContext().vp2px($$.height))),
          })
          .onError(this.coverErrorHandler(this.displayCoverUrl()));
      } else {
        NoCoverCover({ coverWidth: $$.width, coverHeight: $$.height, glyph: this.book.title,
          kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
          author: bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion), cornerRadius: 8 });
      }
    }
    .width($$.width).height($$.height).borderRadius(8).clip(true)
    .shadow(readerSurfaceElevation('cover', this.appThemeScheme));
  }

  @Builder
  private hero() {
    Row({ space: 16 }) {
      this.detailCover({ width: 86, height: DETAIL_COVER_HEIGHT_VP });
      Column({ space: 7 }) {
        Text(this.book.title)
          .width('100%')
          .fontFamily(TYPE_BOOK_DETAIL_TITLE.fontFamily)
          .fontWeight(TYPE_BOOK_DETAIL_TITLE.fontWeight)
          .fontSize(TYPE_BOOK_DETAIL_TITLE.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TITLE.lineHeightFp, TYPE_BOOK_DETAIL_TITLE.fontSizeFp))
          .id('detail-book-title')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion))
          .width('100%')
          .fontFamily(TYPE_BOOK_DETAIL_AUTHOR.fontFamily)
          .fontWeight(TYPE_BOOK_DETAIL_AUTHOR.fontWeight)
          .fontSize(TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_AUTHOR.lineHeightFp, TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        LocalBookDetailTags({
          appThemeScheme: this.appThemeScheme,
          sourceId: this.book.sourceId,
          contentKindLabel: this.contentKindTag(),
        });
      }.layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);
    }.width('100%').constraintSize({ minHeight: DETAIL_COVER_HEIGHT_VP }).alignItems(VerticalAlign.Center);
  }

  @Builder
  private widePinnedHero() {
    Column({ space: 12 }) {
      this.detailCover({ width: 104, height: 142 });
      Text(this.book.title)
        .width('100%').textAlign(TextAlign.Center)
        .fontFamily(TYPE_BOOK_DETAIL_TITLE.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_TITLE.fontWeight)
        .fontSize(TYPE_BOOK_DETAIL_TITLE.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_TITLE.lineHeightFp, TYPE_BOOK_DETAIL_TITLE.fontSizeFp))
        .id('detail-book-title')
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
        .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
      Text(bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion))
        .width('100%').textAlign(TextAlign.Center)
        .fontFamily(TYPE_BOOK_DETAIL_AUTHOR.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_AUTHOR.fontWeight)
        .fontSize(TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_BOOK_DETAIL_AUTHOR.lineHeightFp, TYPE_BOOK_DETAIL_AUTHOR.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      LocalBookDetailTags({
        appThemeScheme: this.appThemeScheme,
        sourceId: this.book.sourceId,
        contentKindLabel: this.contentKindTag(),
      });
    }
    .width(228)
    .padding(16)
    .alignItems(HorizontalAlign.Center)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(16);
  }

  @Builder
  private sourceCard() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 2 }) {
          Text('当前书源')
            .fontFamily(TYPE_READER_PANEL_META.fontFamily)
            .fontWeight(TYPE_READER_PANEL_META.fontWeight)
            .fontSize(TYPE_READER_PANEL_META.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_PANEL_META.lineHeightFp, TYPE_READER_PANEL_META.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          Text(this.book.sourceId === 'local' ? '本地文件' : ((this.book.sourceName ?? '').trim() || '书源未知'))
            .width('100%')
            .fontFamily(TYPE_READER_PANEL_LABEL.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(TYPE_READER_PANEL_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_PANEL_LABEL.lineHeightFp, TYPE_READER_PANEL_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }.layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start);

        if (this.sourceSwitchEnabled && this.book.sourceId !== 'local') {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Row({ space: 4 }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('switchHorizontal'), iconSize: 14,
                iconColor: readerAppColor('TOK_INK', this.appThemeScheme),
              });
              Text('换源')
                .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
                .fontWeight(FontWeight.Medium)
                .fontSize(12).lineHeight('16fp')
                .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
            }.alignItems(VerticalAlign.Center);
          }
          .height(32).padding({ left: 10, right: 12 }).borderRadius(16)
          .responseRegion({ x: 0, y: -6, width: '100%', height: 44 })
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme), this.appThemeScheme,
            16, 16, this.acceptsDetailInput() && !this.removing))
          .id(sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'))
          .enabled(this.acceptsDetailInput() && !this.removing)
          .accessibilityText('更换书源')
          .onClick((): void => {
            if (this.acceptsDetailInput() && this.sourceSwitchEnabled && !this.removing) {
              this.onSwitchSource(sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'));
            }
          });
        }
      }.width('100%').alignItems(VerticalAlign.Center);

      if ((this.book.lastChapter ?? '').trim().length > 0) {
        Column().width('100%').height(TOK_BORDER_W)
          .backgroundColor(readerAppColor('TOK_LINE', this.appThemeScheme))
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
        Text('最新：' + this.book.lastChapter)
          .width('100%')
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
    }
    .width('100%')
    .padding(12)
    .alignItems(HorizontalAlign.Start)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(14);
  }

  @Builder
  private introCard() {
    Column({ space: 8 }) {
      Text('内容简介')
        .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
        .fontWeight(FontWeight.Bold)
        .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, TYPE_CARD_SECTION_HEADING.fontSizeFp))
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      Text(this.displayIntro() || '暂无简介')
        .width('100%')
        .fontFamily(TYPE_BOOK_DETAIL_SUMMARY.fontFamily)
        .fontWeight(TYPE_BOOK_DETAIL_SUMMARY.fontWeight)
        .fontSize(TYPE_BOOK_DETAIL_SUMMARY.fontSizeFp)
        .lineHeight(`${TYPE_BOOK_DETAIL_SUMMARY.lineHeightFp ?? 22}fp`)
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .maxLines(this.introExpanded ? 2147483647 : 4)
        .textOverflow({ overflow: TextOverflow.Ellipsis });
      if (this.displayIntro().length > 70) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 4 }) {
            Text(this.introExpanded ? '收起' : '展开全部')
              .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme));
            ReaderSymbolIcon({
              symbol: readerUiSymbol('chevronDown'), iconSize: 12,
              iconColor: readerAppColor('TOK_GREEN', this.appThemeScheme),
              iconRotation: this.introExpanded ? 180 : 0,
            });
          }.alignItems(VerticalAlign.Center);
        }
        .id('reader-detail-summary-toggle')
        .width('100%').height(34)
        .responseRegion({ x: 0, y: -5, width: '100%', height: 44 })
        .backgroundColor(Color.Transparent)
        .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
        .onClick((): void => { if (this.acceptsDetailInput()) this.introExpanded = !this.introExpanded; });
      }
    }
    .width('100%')
    .padding(14)
    .alignItems(HorizontalAlign.Start)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(14);
  }

  @Builder
  private chapterPreviewRow($$: DetailPreviewRowInput) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 6 }) {
        Text($$.entry.displayTitle ?? $$.entry.title)
          .layoutWeight(1)
          .fontFamily(this.currentChapterIndex === $$.entry.index ? TYPE_APP_COMPACT_PRIMARY_ACTION.fontFamily : TYPE_APP_ROW_DETAIL.fontFamily)
          .fontWeight(this.currentChapterIndex === $$.entry.index ? FontWeight.Medium : FontWeight.Regular)
          .fontSize(13).lineHeight('18fp')
          .fontColor(readerAppColor(this.currentChapterIndex === $$.entry.index ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        if (this.currentChapterIndex === $$.entry.index) {
          Text('在读')
            .fontFamily(TYPE_APP_COMPACT_BADGE.fontFamily)
            .fontWeight(TYPE_APP_COMPACT_BADGE.fontWeight)
            .fontSize(TYPE_APP_COMPACT_BADGE.fontSizeFp)
            .lineHeight('14fp')
            .padding({ left: 6, right: 6, top: 2, bottom: 2 })
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme))
            .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme))
            .borderRadius(5);
        } else {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('chevronRight'), iconSize: 13,
            iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme),
          });
        }
      }
      .width('100%').constraintSize({ minHeight: $$.wide ? 42 : 46 })
      .padding({ left: $$.wide ? 12 : 14, right: $$.wide ? 12 : 14 })
      .backgroundColor(readerAppColor(this.currentChapterIndex === $$.entry.index ? 'TOK_PRIMARY_SOFT' :
        $$.wide ? 'TOK_CARD_BG' : 'app.surface.transparent', this.appThemeScheme))
      .border({
        width: $$.wide ? TOK_BORDER_W : { top: $$.position > 0 ? TOK_BORDER_W : 0 },
        color: readerAppColor(this.currentChapterIndex === $$.entry.index && $$.wide ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.appThemeScheme),
      })
      .borderRadius($$.wide ? 12 : 0)
      .alignItems(VerticalAlign.Center);
    }
    .width($$.wide ? undefined : '100%').layoutWeight($$.wide ? 1 : 0)
    .padding(0).backgroundColor(Color.Transparent)
    .id(`reader-detail-preview-${$$.entry.index}`)
    .enabled(this.readingEnabledNow() && $$.entry.navigable !== false)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .accessibilitySelected($$.entry.index === this.currentChapterIndex)
    .onClick((): void => {
      if (this.acceptsDetailInput() && this.readingEnabledNow() &&
        this.previewChapters.some((item: LocalReadingTocEntry): boolean => item.index === $$.entry.index &&
          item.title === $$.entry.title && item.navigable !== false)) this.onSelectChapter($$.entry.index);
    });
  }

  @Builder
  private catalogPreviewSection(wide: boolean) {
    Column({ space: 8 }) {
      Row({ space: 6 }) {
        Text('目录预览')
          .fontFamily(TYPE_CARD_SECTION_HEADING.fontFamily)
          .fontWeight(FontWeight.Bold)
          .fontSize(TYPE_CARD_SECTION_HEADING.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_CARD_SECTION_HEADING.lineHeightFp, TYPE_CARD_SECTION_HEADING.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        Text(detailChapterCountText(this.toc, this.book.contentKind === 'manga'))
          .layoutWeight(1)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 4 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('directory'), iconSize: 13,
              iconColor: readerAppColor('TOK_GREEN', this.appThemeScheme),
            });
            Text('完整目录')
              .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(12).lineHeight('16fp')
              .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme));
          }.alignItems(VerticalAlign.Center);
        }
        .height(30).padding({ left: 10, right: 12 }).borderRadius(15)
        .responseRegion({ x: 0, y: -7, width: '100%', height: 44 })
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme), this.appThemeScheme,
          15, 15, this.acceptsDetailInput() && !this.removing))
        .id(this.directoryFocusKey())
        .enabled(this.acceptsDetailInput() && !this.removing)
        .accessibilityText('完整目录')
        .onClick((): void => { if (this.acceptsDetailInput() && !this.removing) this.onOpenDirectory(); });
      }.width('100%').alignItems(VerticalAlign.Center);

      if (this.previewChapters.length === 0 || this.catalogBusy) {
        ReaderPageState({ variant: 'inline', loading: this.catalogBusy,
          message: detailChapterEmptyText(this.loadingMessage, this.readingEnabled, this.readingBlockedReason),
          actionLabel: !this.catalogBusy && !this.readingEnabled ? '重试加载' : '',
          onAction: (): void => { if (this.acceptsDetailInput() && !this.removing) this.onRetryCatalog(); } });
      } else if (wide) {
        Column({ space: 8 }) {
          ForEach(this.chapterPreviewPairs(), (pair: DetailPreviewPairInput): void => {
            Row({ space: 8 }) {
              this.chapterPreviewRow({ entry: pair.left, wide: true, position: 0 });
              if (pair.right !== undefined) {
                this.chapterPreviewRow({ entry: pair.right, wide: true, position: 1 });
              } else {
                Blank().layoutWeight(1);
              }
            }.width('100%');
          }, (pair: DetailPreviewPairInput): string => `${pair.left.index}:${pair.right?.index ?? -1}`);
        }.width('100%');
      } else {
        Column() {
          ForEach(this.previewChapters, (entry: LocalReadingTocEntry, index: number): void => {
            this.chapterPreviewRow({ entry, wide: false, position: index });
          }, (entry: LocalReadingTocEntry): string => JSON.stringify([entry.index, entry.title, entry.navigable]));
        }
        .width('100%')
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
        .borderRadius(14)
        .clip(true);
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private documents() {
    if (this.wideDetail()) {
      Row({ space: 20 }) {
        Column({ space: 12 }) {
          this.widePinnedHero();
        }.flexShrink(0).alignItems(HorizontalAlign.Start);
        Column({ space: 12 }) {
          this.sourceCard();
          this.introCard();
          this.catalogPreviewSection(true);
          if (!this.detailBookAvailable()) {
            ReaderPageState({ title: '书籍已移出书架', message: this.shelfMessage || '请返回书架重新导入本地文件后继续阅读。' });
          }
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      }.width('100%').constraintSize({ maxWidth: 880 }).alignItems(VerticalAlign.Top)
        .padding({ top: this.detailHeroTopInset(), bottom: 16 });
    } else {
      Column({ space: 14 }) {
        this.hero();
        this.sourceCard();
        this.introCard();
        this.catalogPreviewSection(false);
        if (!this.detailBookAvailable()) {
          ReaderPageState({ title: '书籍已移出书架', message: this.shelfMessage || '请返回书架重新导入本地文件后继续阅读。' });
        }
      }.width('100%').constraintSize({ maxWidth: 680 }).alignItems(HorizontalAlign.Start)
        .padding({ top: this.detailHeroTopInset(), bottom: 16 });
    }
  }

  private dockPaint(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('floatingDock', this.navigationPreferences);
  }

  @Builder
  private actionDock() {
    if (this.detailKindConfirmed()) {
      Stack({ alignContent: Alignment.Center }) {
        Row({ space: 10 }) {
          Button({ type: ButtonType.Capsule, stateEffect: false }) {
            Text(this.readingActionLabel())
              .fontFamily(TYPE_APP_PRIMARY_ACTION.fontFamily)
              .fontWeight(TYPE_APP_PRIMARY_ACTION.fontWeight)
              .fontSize(TYPE_APP_PRIMARY_ACTION.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_APP_PRIMARY_ACTION.lineHeightFp, TYPE_APP_PRIMARY_ACTION.fontSizeFp))
              .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          .layoutWeight(1).height(44).padding({ left: 16, right: 16 }).borderRadius(999)
          .id('reader-detail-primary-action')
          .enabled(this.readingEnabledNow())
          .opacity(this.readingEnabledNow() ? 1 : 0.48)
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme), this.appThemeScheme,
            999, 999, this.readingEnabledNow()))
          .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
            ? { role: 'key-control', id: 'detail-read', busy: this.removing, unavailable: !this.readingEnabledNow() } as LayoutInvariantTag
            : undefined)
          .onClick((): void => { if (this.acceptsDetailInput() && this.readingEnabledNow()) this.onContinue(); });

          Button({ type: ButtonType.Capsule, stateEffect: false }) {
            Text(this.shelfActionLabel())
              .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(TYPE_APP_SEGMENT_LABEL.fontSizeFp)
              .lineHeight(readerLineHeightFp(TYPE_APP_SEGMENT_LABEL.lineHeightFp, TYPE_APP_SEGMENT_LABEL.fontSizeFp))
              .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          .constraintSize({ minWidth: 96 }).height(44).padding({ left: 18, right: 18 }).borderRadius(999)
          .id(`reader-detail-shelf-action:${this.shelfActionLabel()}`)
          .enabled(this.shelfActionAvailable())
          .opacity(this.shelfActionAvailable() ? 1 : 0.45)
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme), this.appThemeScheme,
            999, 999, this.shelfActionAvailable()))
          .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
            ? { role: 'key-control', id: 'detail-shelf', busy: this.shelfAction().busy, unavailable: !this.shelfActionAvailable() } as LayoutInvariantTag
            : undefined)
          .onClick((): void => { if (this.acceptsDetailInput()) this.commitShelfAction(this.admissionIdentity); });
        }
        .width('100%').padding(6)
        .backgroundColor(readerCustomSurfaceBackground(this.dockPaint(),
          readerAppColor('TOK_SURFACE_ELEVATED', this.appThemeScheme)))
        .backgroundEffect(readerCustomSurfaceEffect(this.dockPaint(),
          readerFrostedBarMaterial(this.appThemeScheme)), READER_EFFECT_SYS_OPTIONS)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
        .borderRadius(999)
        .clip(true);
      }
      .width('100%').borderRadius(999)
      .shadow(this.dockPaint().frosted
        ? readerFrostedSurfaceElevation('floating', this.appThemeScheme)
        : readerSurfaceElevation('floating', this.appThemeScheme))
      .clip(false)
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
        ? { role: 'primary-dock', id: 'detail-dock' } as LayoutInvariantTag : undefined);
    }
  }

  @Builder
  private detailContent() {
    if (this.detailKindConfirmed()) this.documents();
    else this.kindPreparationContent();
  }

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      ReaderStandardPage({ headerTopSafeInset: Math.max(0, this.headerTopSafeInset), floatingHeader: true,
        secondaryChrome: this.secondaryChrome, onSecondaryScroll: (offset: number): void => this.updateDetailTitle(offset),
        footerMode: 'floatingActionBar', header: (): void => this.detailHeader(),
        content: (): void => { this.detailContent(); }, footer: (): void => this.actionDock(),
      }).id(ReaderUIVerificationProbe.enabled() ? 'reader-book-detail-verification' : '')
        .accessibilityLevel(this.moreSheetId.length > 0 ? 'no-hide-descendants' : 'auto')
        .onTouch((event: TouchEvent): void => {
          if (event.type === TouchType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        })
        .onKeyEvent((event: KeyEvent): void => {
          if (event.type === KeyType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        });
      if (this.moreSheetId.length > 0) {
        ForEach([this.moreSheetId], (id: string): void => {
          ReaderBottomSheet({ visible: this.moreOpen, specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth, scheme: this.appThemeScheme,
            reduceMotion: this.appReduceMotion, nativeId: 'reader-detail-more-sheet', drainPendingClose: true,
            content: (): void => this.detailMoreMenu(id),
            onRequestClose: (): void => { if (id === this.moreSheetId) this.closeMore(true); },
            onClosed: (): void => this.finishMoreSheet(id) });
        }, (id: string): string => id);
      }
    }.width('100%').height('100%');
  }

  @Builder
  private kindPreparationContent() {
    ReaderPageState({ title: this.book.contentKind === 'audio' ? '暂不支持此类阅读' :
      this.catalogBusy ? '正在确认书籍类型…' : '书籍类型尚未确认',
      message: this.catalogBusy ? '' : this.loadingMessage || this.readingBlockedReason,
      loading: this.book.contentKind !== 'audio' && this.catalogBusy,
      actionLabel: this.book.contentKind === undefined && !this.catalogBusy ? '重试' : '',
      onAction: (): void => { if (this.acceptsDetailInput() && !this.catalogBusy) this.onRetryCatalog(); } });
  }

  @Builder
  private detailMoreHeader(sheetId: string) {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      showCloseButton: true,
      scheme: 'auto',
      onClose: (): void => { if (sheetId === this.moreSheetId) this.closeMore(true); },
    });
  }

  @Builder
  private detailMoreActions(id: string) {
    Column() {
      ReaderActionMenuSurface({ variant: 'bookshelf', scheme: this.appThemeScheme, actions: this.detailMenuActions(),
        actionIdPrefix: 'reader-detail-', reduceMotion: this.appReduceMotion, onAction: (action: string): void => this.chooseMoreAction(action, id) });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  @Builder
  private detailMoreMenu(id: string) {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: 'auto',
      header: (): void => { this.detailMoreHeader(id); },
      actions: (): void => { this.detailMoreActions(id); },
    });
  }

  private displayIntro(): string { return bookIntroText(this.book.intro); }

  private detailKindConfirmed(): boolean {
    return this.book.contentKind === 'text' || this.book.contentKind === 'manga' ||
      (this.book.sourceId === 'local' && this.book.contentKind === undefined);
  }

  private shareActionAvailable(): boolean {
    return this.appForeground && !this.shareBusy && !this.savingOriginal && this.acceptsDetailInput() && this.detailBookAvailable();
  }

  private async saveOriginalBook(): Promise<void> {
    const book = this.book;
    const retained = this.retainedShareFile;
    const extension = readerOriginalBookExtension(book);
    if (!this.shareActionAvailable() || !readerCanShareOriginal(book) || retained === undefined || extension === undefined) return;
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
    const identity = this.detailScrollIdentity();
    const generation = ++this.saveGeneration;
    const routeCurrent = this.captureDocumentSave?.() ?? this.isDetailActionCurrent;
    const current = (): boolean => generation === this.saveGeneration && this.mounted && routeCurrent() && this.detailBookAvailable() &&
      this.detailScrollIdentity() === identity;
    this.savingOriginal = true;
    let result: ReaderDocumentSaveResult = 'failed';
    try {
      const path = await retained(book.bookId, current);
      if (context !== undefined && path !== undefined && current()) {
        result = await new ReaderDocumentSaveHost(context).saveOriginal(path, book.title, extension, current);
      }
    } catch (_) { /* The retained bytes were unavailable for this request. */ }
    finally {
      if (generation === this.saveGeneration) {
        this.savingOriginal = false;
      }
    }
    const message = readerDocumentSaveMessage(result, '原书');
    if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
  }

  private async runShareAction(action: 'book' | 'copy' | 'file'): Promise<void> {
    if (!this.shareActionAvailable()) return;
    const identity = this.detailScrollIdentity();
    const generation = ++this.shareGeneration;
    const current = (): boolean => generation === this.shareGeneration && this.appForeground &&
      this.acceptsDetailInput() && this.detailBookAvailable() && this.detailScrollIdentity() === identity;
    const actions = readerSystemShareActions(() => this.getUIContext(), this.moreFocusKey());
    const book = this.book;
    const retained = this.retainedShareFile;
    this.shareBusy = true;
    try {
      let result: ReaderShareResult;
      switch (action) {
        case 'book': result = await actions.shareBook(book, current); break;
        case 'copy': result = actions.copyBook(book, current); break;
        case 'file':
          if (retained === undefined) return;
          result = await actions.shareFile(book, retained, current);
          break;
      }
      const message = readerShareMessage(result, action === 'copy' ? '已复制书籍信息' : undefined);
      if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
    } finally {
      if (generation === this.shareGeneration) this.shareBusy = false;
    }
  }

  private retireShareAction(): void {
    this.shareGeneration += 1;
    this.shareBusy = false;
  }

  private retireSaveOriginal(): void {
    this.saveGeneration += 1;
    this.savingOriginal = false;
  }

  private onShareForegroundChanged(): void {
    if (!this.appForeground) {
      this.closeMore(false);
      this.retireShareAction();
    }
  }

  private detailScrollIdentity(): string {
    return `${this.admissionIdentity}\u0000${this.book.sourceId}\u0000${this.book.bookId}`;
  }

  private directoryFocusKey(): string {
    return `reader-detail-directory:${JSON.stringify([this.admissionIdentity, this.book.sourceId, this.book.bookId])}`;
  }

  private detailBackFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-back'); }

  private acceptsDetailInput(): boolean {
    return this.mounted && this.directoryFocusContext === 'detail' && this.isDetailActionCurrent();
  }

  private onDirectoryFocusContextChanged(): void {
    const generation = ++this.directoryFocusGeneration;
    if (!this.mounted) return;
    // An inactive interval cancels the frame, but preserves this directory's return target.
    if (this.directoryFocusContext === 'directory') this.pendingDirectoryFocus = this.directoryFocusKey();
    if (this.directoryFocusContext !== 'detail') {
      this.closeMore(false);
      this.retireShareAction();
      this.transientFeedback.reset();
      return;
    }
    if (this.pendingDirectoryFocus.length > 0) this.restoreDirectoryFocus(generation, this.pendingDirectoryFocus, true);
  }

  private onDirectoryFocusIdentityChanged(): void {
    const identity = this.detailScrollIdentity();
    if (this.savePresentationIdentity !== identity) {
      this.savePresentationIdentity = identity;
      this.retireSaveOriginal();
    }
    if (this.moreSheetId.length > 0 && !this.moreSheetId.startsWith(`${identity}:`)) this.closeMore(false);
    this.retireShareAction();
    if (this.pendingDirectoryFocus.length > 0 && this.pendingDirectoryFocus !== this.directoryFocusKey()) {
      this.cancelDirectoryFocusRestore();
    }
  }

  private cancelDirectoryFocusRestore(): void {
    if (this.pendingDirectoryFocus.length === 0) return;
    this.pendingDirectoryFocus = '';
    this.directoryFocusGeneration += 1;
  }

  private restoreDirectoryFocus(generation: number, target: string, canRetry: boolean): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new DetailDirectoryFocusFrame((): void => {
        if (!this.acceptsDetailInput() || generation !== this.directoryFocusGeneration ||
          target !== this.pendingDirectoryFocus || target !== this.directoryFocusKey()) return;
        if (!this.removing) {
          try {
            context.getFocusController().requestFocus(target);
            this.pendingDirectoryFocus = '';
            return;
          } catch (_unavailableTarget) {
            if (canRetry) { this.restoreDirectoryFocus(generation, target, false); return; }
          }
        }
        this.pendingDirectoryFocus = '';
        try { context.getFocusController().requestFocus(this.detailBackFocusKey()); } catch (_unavailableBack) { /* Detail back button may be unmounted; focus restoration is best-effort. */ }
      }));
    } catch (_unmounted) { /* Detail page may be unmounted before the focus frame can be scheduled. */ }
  }

  private updateDetailTitle(offset: number): void {
    const coverEnd = this.detailHeroTopInset() + DETAIL_COVER_HEIGHT_VP;
    const opacity = Number.isFinite(offset) ? Math.max(0, Math.min(1, (offset - coverEnd) / DETAIL_TITLE_FADE_VP)) : 0;
    if (opacity !== this.detailTitleOpacity) this.detailTitleOpacity = opacity;
  }

  private toggleDetailMore(): void {
    if (this.moreOpen) this.closeMore(true);
    else this.openMore();
  }

  private secondaryNativeTitle(): boolean {
    this.metricsRevision;
    return this.secondaryChrome?.nativeTitle(this.navigationPreferences) === true;
  }

  private detailMoreAction(): ReaderSecondaryAction {
    const native = this.secondaryChrome?.enabled() === true ? this.secondaryNativeTitle() :
      isReaderNativeChromeStyle(this.navigationPreferences);
    return {
      label: '更多操作', id: this.moreFocusKey(), symbol: readerMoreSymbol(native),
      presentation: readerMorePresentation(native), enabled: this.detailKindConfirmed() && this.acceptsDetailInput(),
      onAction: (): void => this.toggleDetailMore(),
    };
  }

  @Builder
  private detailHeader() {
    PageBackBar({
      title: this.secondaryNativeTitle() ? this.book.title : '书籍详情',
      floating: true, centered: true, backFocusId: this.detailBackFocusKey(),
      secondaryChrome: this.secondaryChrome, secondaryTitleOpacity: this.detailTitleOpacity,
      secondaryHeaderCovered: this.moreSheetId.length > 0,
      secondaryActions: [this.detailMoreAction()],
      trailing: (): void => { this.detailMoreTrigger({ action: this.detailMoreAction() }); },
      onBack: (): void => { if (this.moreOpen) this.closeMore(true); else this.onBack(); },
    }).id(readerTransitionsEnabled() && !this.secondaryNativeTitle() ?
      READER_DETAIL_TRANSITION_HEADER : undefined);
  }

  @Builder
  private detailMoreTrigger($$: DetailMoreTriggerInput) {
    ReaderIconButton({ symbol: $$.action.symbol!, presentation: $$.action.presentation, specId: 'toolbar-standard',
      accessibilityLabel: $$.action.label, focusId: $$.action.id, actionScope: this.admissionIdentity,
      actionEnabled: $$.action.enabled ?? true, selectionState: this.moreOpen ? 'selected' : 'none', onTap: $$.action.onAction });
  }

  private moreFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-more'); }

  private openMore(): void {
    if (!this.acceptsDetailInput() || !this.detailKindConfirmed() || this.moreOpen || this.moreSheetId.length > 0) return;

    const revision = ++this.moreRevision;
    const lease = `${this.detailScrollIdentity()}:${revision}`;
    this.moreSheetId = lease;
    this.moreRestoreFocus = false;
    this.pendingMoreAction = '';
    this.moreOpen = true;
    this.onMoreBack((): boolean => {
      if (this.moreSheetId !== lease || !this.acceptsDetailInput()) return false;
      if (this.moreOpen) this.closeMore(true);
      return true;
    }, lease);
  }

  private closeMore(restoreFocus: boolean): void {
    if (restoreFocus && !this.moreOpen) return;
    this.moreRevision += 1;
    this.pendingMoreAction = '';
    this.moreRestoreFocus = restoreFocus;
    this.moreOpen = false;
    if (!restoreFocus) this.retireMoreSheet();
  }

  private retireMoreSheet(): void {
    const lease = this.moreSheetId;
    this.moreSheetId = '';
    if (lease.length > 0) this.onMoreBack(undefined, lease);
  }

  private finishMoreSheet(id: string): void {
    if (id.length === 0 || id !== this.moreSheetId) return;
    const action = this.pendingMoreAction;
    const restoreFocus = this.moreRestoreFocus;
    const revision = this.moreRevision;
    this.pendingMoreAction = '';
    this.moreRestoreFocus = false;
    this.moreOpen = false;
    this.retireMoreSheet();
    if (!this.acceptsDetailInput()) return;
    if (action.length > 0) this.runMoreAction(action);
    else if (restoreFocus) this.scheduleMoreFocus(revision, this.moreFocusKey());
  }

  private scheduleMoreFocus(revision: number, id: string): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new DetailDirectoryFocusFrame((): void => {
        if (!this.acceptsDetailInput() || revision !== this.moreRevision) return;
        try { context.getFocusController().requestFocus(id); } catch (_) { /* More-menu trigger may be gone after the revision settles; focus is best-effort. */ }
      }));
    } catch (_) { /* Detail page may be unmounted before the focus frame can be scheduled. */ }
  }

  private detailMenuActions(): ReaderMenuActionView[] {
    return buildDetailMenuActions({
      scheme: this.appThemeScheme,
      book: this.book,
      sourceSwitchEnabled: this.sourceSwitchEnabled,
      downloadsEnabled: this.downloadsEnabled,
      groupEnabled: this.groupEnabled,
      inBookshelf: this.inBookshelf,
      removing: this.removing,
      bookAvailable: this.detailBookAvailable(),
      shareAvailable: this.shareActionAvailable(),
      retainedShareFile: this.retainedShareFile,
    });
  }

  private canChooseMoreAction(id: string): boolean {
    return this.acceptsDetailInput() && !this.removing &&
      this.detailMenuActions().some((action: ReaderMenuActionView): boolean => action.id === id && action.enabled);
  }

  private chooseMoreAction(id: string, sheetId: string): void {
    if (sheetId !== this.moreSheetId || !this.moreOpen || !this.canChooseMoreAction(id)) return;
    this.moreRevision += 1;
    this.pendingMoreAction = id;
    this.moreRestoreFocus = false;
    this.moreOpen = false;
  }

  private runMoreAction(id: string): void {
    if (!this.canChooseMoreAction(id)) return;
    switch (id) {
      case 'source': this.onSwitchSource(this.moreFocusKey()); break;
      case 'downloads': this.onOpenDownloads(); break;
      case 'group': this.onOpenGroup(this.moreFocusKey()); break;
      case 'share-book': void this.runShareAction('book'); break;
      case 'share-copy': void this.runShareAction('copy'); break;
      case 'share-file': void this.runShareAction('file'); break;
      case 'share-save': void this.saveOriginalBook(); break;
    }
  }

  private onShelfMessageChanged(): void {
    if (!this.shelfMessage) { this.lastShelfFeedback = ''; return; }
    const current = (): boolean => this.mounted && this.directoryFocusContext === 'detail' && this.detailBookAvailable();
    if (!current() || this.shelfMessage === this.lastShelfFeedback) return;
    this.lastShelfFeedback = this.shelfMessage;
    this.transientFeedback.show(() => this.getUIContext(), { message: this.shelfMessage, duration: READER_FEEDBACK_BRIEF_MS }, current);
  }

  private readingActionLabel(): string {
    return detailReadingActionText(this.book, this.inBookshelf);
  }

  private readingActionAvailable(): boolean {
    return !this.removing && this.detailBookAvailable() && (this.book.sourceId !== 'local' || this.readingEnabled);
  }

  private shelfAction(): ReadingDetailShelfAction {
    return resolveReadingDetailShelfAction({
      inBookshelf: this.inBookshelf,
      bookAvailable: this.detailBookAvailable(),
      removalEnabled: this.removalEnabled,
      removing: this.removing,
      adding: this.adding,
      cancellingAdd: this.cancellingAdd,
    });
  }

  private shelfActionLabel(): string { return this.shelfAction().label; }

  private shelfActionAvailable(): boolean { return this.shelfAction().enabled; }

  private commitShelfAction(identity: string): void {
    if (!this.shelfActionAvailable() || identity !== this.admissionIdentity) return;
    if (this.adding) this.onCancelAdd(identity); else this.onRemove(identity);
  }

  private detailBookAvailable(): boolean { return detailBookIsAvailable(this.book.sourceId, this.inBookshelf); }

  private displayCoverUrl(): string | undefined {
    return [bookCoverDisplayUrl(this.book.displayCoverUrl), bookCoverDisplayUrl(this.book.coverUrl)]
      .find((url: string | undefined): boolean => url !== undefined && !this.failedCoverUrls.includes(url));
  }

  private coverErrorHandler(url: string | undefined): () => void {
    const identity = this.shownBookIdentity;
    return (): void => {
      if (!this.mounted || url === undefined || identity !== this.shownBookIdentity ||
        url !== this.displayCoverUrl()) return;
      this.failedCoverUrls = [...this.failedCoverUrls, url];
    };
  }
}
