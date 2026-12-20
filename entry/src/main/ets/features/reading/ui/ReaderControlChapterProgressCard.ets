import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INPUT_SUBTREE_BLOCKED } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { RectShape } from '@ohos.arkui.shape';
import { ReaderAccessibilityActions, type ReaderAccessibleAction } from '../../../ui/controls/ReaderAccessibilityActions';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerPressOpacity, readerPressScale, readerPressSurface } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TYPE_READER_CONTROL_CHAPTER_TITLE, TYPE_READER_CONTROLS_RETAINED_PROGRESS_ROW_LABEL,
  TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { READER_NO_SHADOW } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFloatingPlateShadow, readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  resolveReaderBookmarkEntryPresentation,
  resolveReaderControlPageBookmarkState,
  type ReaderBookmarkEntryPresentation,
  type ReaderPageBookmarkStateKind,
} from '../presentation/ReaderBookmarkProjection';
import { formatReaderPageProgress } from '../presentation/ReaderPageChromeModel';
import {
  READER_CONTROL_PROGRESS_MAX, READER_CONTROL_PROGRESS_MIN, READER_CONTROL_PROGRESS_STEP,
  readerControlBookmarkPillHitBounds,
} from './ReaderControlLayout';

/** The existing Home card surface. The panel provides measured extents, owns
 * press/preview state, and binds actions to the current control session. */
@Component
export struct ReaderControlChapterProgressCard {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop appScheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop chapterTitle: string = '';
  @Prop titleHeight: number = 34;
  @Prop titleLaneHeight: number = 36;
  @Prop cardHeight: number = 0;
  @Prop totalChapters: number = 0;
  @Prop readableChapterPosition: number = -1;
  @Prop previousEnabled: boolean = false;
  @Prop nextEnabled: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop actionScope: string = '';
  @Prop bookmarkLaneHeight: number = 34;
  @Prop bookmarkWidth: number = 86;
  @Prop bookmarkHeight: number = 28;
  @Prop sliderEnabled: boolean = true;
  @Prop pageBookmarkStatus: 'unknown' | 'empty' | 'bookmarked' = 'unknown';
  @Prop pageBookmarkEnabled: boolean = false;
  @Prop pageBookmarkState: ReaderPageBookmarkStateKind | undefined = undefined;
  @Prop pageBookmarkCount: number = 0;
  // Observe the panel's own animation targets, including its shared press state.
  @Link quickOrModulePress: string;
  @Link pageBookmarkFill: number;
  @Link pageBookmarkTuck: number;
  @Prop sessionFontScale: number = 1;
  @Prop reduceMotion: boolean = false;
  @Prop progressPercent: number = 0;
  @Prop progressLabelWidth: number = 26.23;
  @Prop progressLaneHeight: number = 36;
  @Prop progressInputRevision: number = 0;
  chapterActionsCurrent: (scope: string) => boolean = (_scope: string): boolean => false;
  onPreviousChapter: () => void = (): void => {};
  onNextChapter: () => void = (): void => {};
  onBookmarkPress: (event: TouchEvent) => void = (_event: TouchEvent): void => {};
  // Rebind the panel's guard when its presented action scope changes.
  bookmarkClickHandler: (scope: string) => () => void = (_scope: string): (() => void) => (): void => {};
  progressChangeHandler: (revision: number) => (value: number, mode: SliderChangeMode) => void =
    (_revision: number): ((value: number, mode: SliderChangeMode) => void) =>
    (_value: number, _mode: SliderChangeMode): void => {};

  private readonly paperMaterial: ReaderPaperMaterial = new ReaderPaperMaterial();
  private cachedProgressRevision: number = -1;
  private cachedProgressCallback: ((value: number, mode: SliderChangeMode) => void) | undefined = undefined;

  private boundProgressChangeHandler(): (value: number, mode: SliderChangeMode) => void {
    if (this.cachedProgressCallback === undefined || this.cachedProgressRevision !== this.progressInputRevision) {
      this.cachedProgressRevision = this.progressInputRevision;
      this.cachedProgressCallback = this.progressChangeHandler(this.progressInputRevision);
    }
    return this.cachedProgressCallback;
  }

  private resolvedCardHeight(): number {
    void this.metricsRevision;
    return this.cardHeight;
  }

  build() {
    Column({ space: 0 }) {
      this.chapterRow();
      this.chapterBookmarkRow();
      this.progressRow();
    }
    .width('100%')
    .id('reader-control-chapter-progress-card')
    .height(this.resolvedCardHeight())
    .justifyContent(FlexAlign.SpaceEvenly)
    .alignItems(HorizontalAlign.Start)
    // Suppress input at the card so ArkUI keeps the Slider's authored paint.
    .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.BLOCK_DESCENDANTS)
    .customProperty(READER_LAYOUT_INPUT_SUBTREE_BLOCKED, READER_LAYOUT_DEBUG_BUILD ? !this.inputEnabled : undefined)
    .accessibilityLevel(this.inputEnabled ? 'auto' : 'no-hide-descendants')
    .attributeModifier(new ReaderPanelFrame('reader-card', this.appScheme, false, undefined, undefined, this.frosted));
  }

  @Builder
  private chapterRow() {
    Row({ space: 8 }) {
      ReaderIconButton({ specId: 'reader-chapter-step', scheme: this.appScheme,
        symbol: readerUiSymbol('chevronLeft'),
        verticalTargetLimit: this.titleLaneHeight,
        focusId: this.previousChapterFocusId(), accessibilityLabel: '上一章', actionEnabled: this.previousEnabled,
        actionScope: this.actionScope,
        onTap: this.onPreviousChapter,
      });

      // ChapterTitle Inter Bold 13 居中 (layoutWeight 吃剩余宽)。
      Text(this.chapterTitle)
        .layoutWeight(1)
        .height(this.titleHeight)
        .fontFamily(TYPE_READER_CONTROL_CHAPTER_TITLE.fontFamily)
        .fontWeight(TYPE_READER_CONTROL_CHAPTER_TITLE.fontWeight)
        .fontSize(TYPE_READER_CONTROL_CHAPTER_TITLE.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_READER_CONTROL_CHAPTER_TITLE.lineHeightFp, TYPE_READER_CONTROL_CHAPTER_TITLE.fontSizeFp))
        .letterSpacing(TYPE_READER_CONTROL_CHAPTER_TITLE.letterSpacingFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .attributeModifier(this.chapterAccessibility())
        .textAlign(TextAlign.Center)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis });

      ReaderIconButton({ specId: 'reader-chapter-step', scheme: this.appScheme,
        symbol: readerUiSymbol('chevronRight'),
        verticalTargetLimit: this.titleLaneHeight,
        focusId: this.nextChapterFocusId(), accessibilityLabel: '下一章', actionEnabled: this.nextEnabled,
        actionScope: this.actionScope,
        onTap: this.onNextChapter,
      });
    }
    .width('100%')
    .id('reader-control-chapter-title-lane')
    .height(this.titleLaneHeight)
    .padding({ left: 11, right: 11 })
    .alignItems(VerticalAlign.Center);
  }

  private previousChapterFocusId(): string { return `reader-control-previous-chapter:${this.actionScope}`; }

  private nextChapterFocusId(): string { return `reader-control-next-chapter:${this.actionScope}`; }

  private chapterAccessibility(): ReaderAccessibilityActions {
    const scope = this.actionScope;
    const actions: ReaderAccessibleAction[] = [];
    if (this.previousEnabled) actions.push({ label: '上一章', run: (): void => this.onPreviousChapter() });
    if (this.nextEnabled) actions.push({ label: '下一章', run: (): void => this.onNextChapter() });
    return new ReaderAccessibilityActions(actions, this.nextEnabled ? this.nextChapterFocusId() : '',
      (): boolean => this.actionScope === scope && this.chapterActionsCurrent(scope));
  }

  private chapterOrdinal(): string {
    return this.readableChapterPosition >= 0 ? String(this.readableChapterPosition + 1) : '—';
  }

  private bookmarkEntry(): ReaderBookmarkEntryPresentation {
    const effectiveState = resolveReaderControlPageBookmarkState(this.pageBookmarkStatus, this.pageBookmarkState);
    return resolveReaderBookmarkEntryPresentation(effectiveState, this.pageBookmarkCount);
  }

  @Builder
  private chapterBookmarkRow() {
    Row({ space: 8 }) {
      Text(this.sessionFontScale >= 1.6 ?
        `${this.chapterOrdinal()}/${this.totalChapters}` :
        `第 ${this.chapterOrdinal()} / 共 ${this.totalChapters} 章`)
        .accessibilityText(`第 ${this.chapterOrdinal()} 章，共 ${this.totalChapters} 章`)
        .layoutWeight(1).fontFamily(TYPE_READER_CONTROLS_RETAINED_PROGRESS_ROW_LABEL.fontFamily)
        .fontWeight(TYPE_READER_CONTROLS_RETAINED_PROGRESS_ROW_LABEL.fontWeight)
        .fontSize(11).fontFeature('"tnum" 1').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme));
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Row({ space: 4 }) {
          Stack({ alignContent: Alignment.TopStart }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('bookmark'), iconSize: 14,
              iconColor: readerAppColor('TOK_READ_INK', this.appScheme),
            });
            Stack({ alignContent: Alignment.TopStart }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('bookmarkFill'), iconSize: 14,
                iconColor: readerAppColor('TOK_READ_PRIMARY', this.appScheme),
              });
            }.width(14).height(14)
              .clipShape(this.reduceMotion ? undefined :
                new RectShape().width('14vp').height(`${14 * Math.max(0, Math.min(1, this.pageBookmarkFill))}vp`))
              .opacity(this.reduceMotion ? this.pageBookmarkFill : (this.pageBookmarkFill > 0.01 ? 1 : 0))
              .scale({ x: 1, y: this.pageBookmarkTuck, centerY: 0 });
          }.width(14).height(14).accessibilityLevel('no');
          Text(this.bookmarkEntry().pillLabel)
            .fontFamily(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontFamily)
            .fontWeight(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontWeight)
            .fontSize(11).lineHeight(`${15 * Math.max(1, this.sessionFontScale)}vp`).halfLeading(true).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor(this.bookmarkEntry().filled ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme));
        }.width(this.bookmarkWidth).height(this.bookmarkHeight).justifyContent(FlexAlign.Center)
          .backgroundColor(readerPressSurface(this.bookmarkEntry().filled ?
            readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme) :
            this.frosted ? readerFrostedInnerSurfaceColor('elevated', this.appScheme) :
            readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme),
          this.appScheme, this.quickOrModulePress === 'bookmark', this.reduceMotion))
          .scale(readerPressScale(this.quickOrModulePress === 'bookmark', this.reduceMotion))
          .opacity(readerPressOpacity(this.quickOrModulePress === 'bookmark', this.reduceMotion))
          .border({ width: 1, color: readerAppColor(this.bookmarkEntry().filled ? 'TOK_READ_PRIMARY' :
            'app.border.readerConfig', this.appScheme) })
          .borderRadius(this.bookmarkHeight / 2)
          .shadow(this.frosted && !this.bookmarkEntry().filled ?
            readerFloatingPlateShadow(this.appScheme) : READER_NO_SHADOW)
          .accessibilityLevel('no-hide-descendants');
      }.id('novel-bookmark-pill').width(this.bookmarkWidth).height(this.bookmarkHeight)
        .responseRegion({
          x: 0,
          y: readerControlBookmarkPillHitBounds(this.bookmarkHeight, this.bookmarkLaneHeight).y,
          width: '100%',
          height: readerControlBookmarkPillHitBounds(this.bookmarkHeight, this.bookmarkLaneHeight).height,
        })
        .padding(0).backgroundColor(Color.Transparent)
        .accessibilityGroup(true)
        .accessibilityText(this.bookmarkEntry().pillAccessibility)
        .enabled(this.pageBookmarkEnabled)
        .onTouch(this.onBookmarkPress)
        .opacity(this.pageBookmarkEnabled ? 1 : .45)
        .onClick(this.bookmarkClickHandler(this.actionScope));
    }.width('100%').id('reader-control-chapter-bookmark-lane').height(this.bookmarkLaneHeight).padding({ left: 11, right: 11 });
  }

  @Builder
  private progressRow() {
    Row() {
      // Keep the slider origin stable across 0–100% at the effective system scale.
      Text(formatReaderPageProgress(this.progressPercent))
        .width(Math.max(32 * Math.max(1, this.sessionFontScale), this.progressLabelWidth))
        .fontFamily(TYPE_READER_CONTROLS_RETAINED_PROGRESS_ROW_LABEL.fontFamily)
        .fontWeight(TYPE_READER_CONTROLS_RETAINED_PROGRESS_ROW_LABEL.fontWeight)
        .fontSize(11)
        .lineHeight('15fp')
        .fontFeature('"tnum" 1')
        .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });

      // Native Slider owns pointer/keyboard semantics; its visual parameters
      // retain the Figma 5vp track and 18vp bordered thumb. The owner receives
      // only the final value and resolves it to a real chapter/scalar anchor.
      Slider({
        value: this.progressPercent,
        min: READER_CONTROL_PROGRESS_MIN,
        max: READER_CONTROL_PROGRESS_MAX,
        step: READER_CONTROL_PROGRESS_STEP,
        style: SliderStyle.OutSet,
        direction: Axis.Horizontal,
        reverse: false,
      })
      .trackThickness(5)
      .blockSize({ width: 18, height: 18 })
      .blockColor(readerAppColor(this.sliderEnabled ? 'TOK_SURFACE_SOLID_OPAQUE' : 'TOK_READ_DISABLED_BG', this.appScheme))
      .blockBorderColor(readerAppColor(this.sliderEnabled ? 'TOK_ACCENT' : 'TOK_READ_MUTED', this.appScheme))
      .blockBorderWidth(2.778)
      .selectedColor(readerAppColor(this.sliderEnabled ? 'TOK_ACCENT' : 'TOK_READ_MUTED', this.appScheme))
      .trackColor(readerAppColor(this.sliderEnabled ? 'TOK_BORDER' : 'TOK_READ_SLIDER_TRACK', this.appScheme))
      .showSteps(false)
      .showTips(false)
      .enableHapticFeedback(false)
      .opacity(this.sliderEnabled ? 1 : 0.45)
      .enabled(this.sliderEnabled)
      .hitTestBehavior(this.sliderEnabled ? HitTestMode.Default : HitTestMode.None)
      .accessibilityText('阅读进度')
      .accessibilityDescription(this.sliderEnabled ? `当前${formatReaderPageProgress(this.progressPercent)}` : '当前不可调节')
      .attributeModifier(this.paperMaterial)
      .onChange(this.boundProgressChangeHandler())
      .layoutWeight(1)
      .height(this.progressLaneHeight);

    }
    .width('100%')
    .id('reader-control-chapter-progress-lane')
    .height(this.progressLaneHeight)
    .padding({ left: 11, right: 11 })
    .alignItems(VerticalAlign.Center);
  }
}
