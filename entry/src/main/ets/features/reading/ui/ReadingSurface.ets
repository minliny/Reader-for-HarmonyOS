import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderNativeParagraphRecipe } from './ReaderNativeParagraph';
import { readerNativeTextGeometryKey, READER_CHAPTER_TITLE_FONT_SIZE_FP } from './ReaderNativeTextMeasurement';
import { ReaderNativeParagraphView } from './ReaderNativeParagraphView';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerHighlightCanvasColor, readerDynamicHighlightRectsEqual, ReaderHighlightTextCache,
  type ReaderHighlightTextSlice, type ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import { FrameCallback } from '@kit.ArkUI';
import { text as graphicsText } from '@kit.ArkGraphics2D';
import type { image } from '@kit.ImageKit';
import { copyReaderSelection } from '../../../platform/clipboard/ReaderClipboardHost';
import { readerSelectedOriginalText } from './ReaderTextSelectionProjection';
import { readerQuoteSelection, readerSelectionShareAnchor, readerShareMessage, readerShareSelectionMenu, readerSystemShareActions } from './ReaderSharePresentation';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import { registerReaderFonts, readerRegisteredFontFamily } from '../../../ui/foundation/ReaderFonts';
import {
  createDefaultReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import {
  readerAppearanceSnapshotFontFamily,
  readerAppearanceChromeTone,
  readerAppearanceLineHeight,
  readerAppearanceParagraphIndentPrefix,
  readerAppearanceThemeStyle,
  readerAppearanceUsesJustify,
  type ReaderAppearanceThemeStyle,
} from './ReaderAppearanceRenderStyle';
import {
  ReaderReadingLayoutSnapshot,
  createDefaultReaderReadingLayout,
} from './ReaderLayoutGeometry';
import { ReaderPageChrome } from './ReaderPageChrome';
import { READER_BOOKMARK_RIBBON_HEIGHT, ReaderBookmarkRibbonFrame, readerBookmarkRibbonRest, type ReaderPageBookmarkMode,
  type ReaderPageBookmarkSnapshot } from '../presentation/ReaderPageBookmarkModel';
import { ReaderPageBookmarkRibbon } from './ReaderPageBookmarkRibbon';
import { ReaderPaperBackground } from './ReaderPaperBackground';
import { ReaderFacingChapterColumn } from './ReaderFacingChapter';
import type { ReaderFacingChapter } from './ReaderFacingChapterPreview';

export type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';

class ReaderHighlightFrame extends FrameCallback {
  private action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_time: number): void { this.action(); }
  onIdle(_time: number): void {}
}

/**
 * Figma-backed static reading body for `15 · Reader 2`:
 * - Phone `1023:18355` (390 × 844)
 * - TabletExpanded `1023:18371` (760 × 960)
 *
 * This is deliberately a presentation-only component. Its caller supplies
 * Core-materialized page text and the exact exported Figma PaperLayer assets;
 * it has no Core commands, navigation, controls, pagination, or motion.
 *
 * The paper texture and two lighting overlays are direct Figma exports for
 * each viewport. They are static paint layers, not a motion implementation.
 */
/**
 * One already-measured physical page fragment. `isParagraphStart` preserves
 * the Figma paragraph contract when a single Core paragraph crosses a page:
 * only the original first line receives the configured 2em indent, and the
 * 15.8px gap belongs only between original paragraphs.
 */
export class ReadingSurfacePageFragment {
  id: string;
  text: string;
  isParagraphStart: boolean;
  startScalar: number;
  endScalar: number;
  imageSource: image.PixelMap | undefined;
  fileUri: string | undefined;
  imageHeight: number;
  imageWidthBasisPoints: number;
  layoutHeight: number;
  nativeParagraph: ReaderNativeParagraphRecipe | undefined;
  nativeTitle: ReaderNativeParagraphRecipe | undefined;
  nativeParagraphFirst: boolean = false;
  continuousSpaceBefore: boolean | undefined = undefined;

  constructor(
    id: string,
    text: string,
    isParagraphStart: boolean,
    startScalar: number = 0,
    endScalar?: number,
    imageSource?: image.PixelMap,
    imageHeight: number = 0,
    fileUri?: string,
    layoutHeight: number = imageHeight,
    imageWidthBasisPoints: number = 10000,
  ) {
    this.id = id;
    this.text = text;
    this.isParagraphStart = isParagraphStart;
    this.startScalar = startScalar;
    this.endScalar = endScalar ?? startScalar + text.length;
    this.imageSource = imageSource;
    this.imageHeight = imageHeight;
    this.imageWidthBasisPoints = imageWidthBasisPoints;
    this.fileUri = fileUri;
    this.layoutHeight = layoutHeight;
  }
}

/** Shared scalar-aware text primitive for paged and continuous reading. */
@Component
export struct ReaderReadingTextFragment {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly selectionShareAnchor: string = readerSelectionShareAnchor();
  @Prop @Watch('scheduleHighlightGeometry') text: string = '';
  @Prop isParagraphStart: boolean = false;
  @Prop @Watch('scheduleHighlightGeometry') startScalar: number = 0;
  @Prop @Watch('scheduleHighlightGeometry') endScalar: number = 0;
  @Prop @Watch('scheduleHighlightGeometry') appearance: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop @Watch('scheduleHighlightGeometry') ttsHighlightStart: number | undefined = undefined;
  @Prop @Watch('scheduleHighlightGeometry') ttsHighlightEnd: number | undefined = undefined;
  @Prop @Watch('scheduleHighlightGeometry') autoPageHighlightStart: number | undefined = undefined;
  @Prop @Watch('scheduleHighlightGeometry') autoPageHighlightEnd: number | undefined = undefined;
  @Prop @Watch('onTextSelectionEnabledChanged') longPressSelectText: boolean = false;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  @Prop @Watch('scheduleHighlightGeometry') separateHighlight: boolean = false;
  onHighlightGeometry: (key: number, rects: ReaderDynamicHighlightRect[]) => void =
    (_key: number, _rects: ReaderDynamicHighlightRect[]): void => {};
  queueHighlightMeasurement: ((action: () => void) => void) | undefined = undefined;
  private highlightTextCache: ReaderHighlightTextCache = new ReaderHighlightTextCache();
  private highlightHadGeometry: boolean = false;
  private highlightLifecycle: number = 0;
  private selectionEpoch: number = 0;
  private highlightMounted: boolean = false;
  private highlightQueued: boolean = false;
  private highlightGlobalX: number = 0;
  private highlightGlobalY: number = 0;
  aboutToAppear(): void { this.highlightMounted = true; this.highlightLifecycle += 1; this.scheduleHighlightGeometry(); }
  private readonly textController: TextController = new TextController();

  aboutToDisappear(): void {
    this.transientFeedback.reset();
    this.highlightMounted = false; this.highlightLifecycle += 1; this.highlightQueued = false;
    this.highlightHadGeometry = false;
    if (this.separateHighlight) this.onHighlightGeometry(this.startScalar, []);
    this.onSelectionActivity?.(this.selectionShareAnchor, false);
    this.textController.closeSelectionMenu();
  }

  build() {
    Text(undefined, { controller: this.textController }) {
      if (this.indentPrefix().length > 0) {
        Span(this.indentPrefix());
      }
      if (this.highlightPrefix().length > 0) {
        Span(this.highlightPrefix());
      }
      if (this.highlightBody().length > 0) {
        if (this.separateHighlight) {
          Span(this.highlightBody());
        } else if (this.usesTtsHighlight()) {
          Span(this.highlightBody())
            .decoration({ type: TextDecorationType.Underline, color: this.themeStyle().ink });
        } else {
          Span(this.highlightBody())
            .textBackgroundStyle({ color: readerThemeDefinition(this.appearance.activeTheme).selection, radius: 2 });
        }
      }
      if (this.highlightSuffix().length > 0) {
        Span(this.highlightSuffix());
      }
    }
      .id(this.selectionShareAnchor)
      .width('100%')
      .fontFamily(readerRegisteredFontFamily(this.getUIContext().getFont(), readerAppearanceSnapshotFontFamily(this.appearance)))
      .fontWeight(FontWeight.Regular)
      .fontSize(this.appearance.fontSize)
      .lineHeight(readerAppearanceLineHeight(this.appearance))
      .halfLeading(true)
      .fontFeature('"chws" 1')
      .letterSpacing(this.appearance.letterSpacing)
      .fontColor(this.themeStyle().ink)
      .copyOption(this.longPressSelectText ? CopyOptions.InApp : CopyOptions.None)
      .editMenuOptions({
        onCreateMenu: (items: Array<TextMenuItem>): Array<TextMenuItem> =>
          readerShareSelectionMenu(items, this.quoteCardAction !== undefined),
        onMenuItemClick: (item: TextMenuItem, range: TextRange): boolean => this.onTextMenuItemClick(item, range),
      })
      .selectedBackgroundColor(readerThemeDefinition(this.appearance.activeTheme).selection)
      .onTextSelectionChange((start: number, end: number): void => {
        this.onSelectionActivity?.(this.selectionShareAnchor, this.highlightMounted && this.longPressSelectText &&
          this.selectionInputCurrent?.() !== false && start >= 0 && end > start);
      })
      .textAlign(readerAppearanceUsesJustify(this.appearance.alignment) ? TextAlign.JUSTIFY : TextAlign.Start)
      .onAreaChange((_old: Area, area: Area): void => {
        this.highlightGlobalX = Number.parseFloat(`${area.globalPosition.x}`);
        this.highlightGlobalY = Number.parseFloat(`${area.globalPosition.y}`);
        this.scheduleHighlightGeometry();
      });
  }

  private scheduleHighlightGeometry(): void {
    if (!this.highlightMounted || !this.separateHighlight || this.highlightQueued) return;
    const range = this.highlightRange();
    if (range.endUtf16 <= range.startUtf16 && !this.highlightHadGeometry) return;
    this.highlightQueued = true;
    const lifecycle = this.highlightLifecycle;
    const action = (): void => {
      if (!this.highlightMounted || lifecycle !== this.highlightLifecycle) return;
      this.highlightQueued = false;
      if (this.separateHighlight) this.measureHighlightGeometry();
    };
    // All fragments measure and paint in their page owner's single frame.
    if (this.queueHighlightMeasurement !== undefined) this.queueHighlightMeasurement(action);
    else this.getUIContext().postFrameCallback(new ReaderHighlightFrame(action));
  }

  private measureHighlightGeometry(): void {
    const range = this.highlightRange();
    const rects: ReaderDynamicHighlightRect[] = [];
    if (range.endUtf16 > range.startUtf16) {
      try {
        const inset = this.indentPrefix().length;
        const boxes = this.textController.getLayoutManager().getRectsForRange(
          { start: range.startUtf16 + inset, end: range.endUtf16 + inset },
          graphicsText.RectWidthStyle.TIGHT, graphicsText.RectHeightStyle.TIGHT);
        const context = this.getUIContext();
        const underline = this.usesTtsHighlight();
        for (const box of boxes) {
          const rect = box.rect;
          const bottom = this.highlightGlobalY + context.px2vp(rect.bottom);
          rects.push({ left: this.highlightGlobalX + context.px2vp(rect.left),
            top: underline ? bottom - 1.5 : this.highlightGlobalY + context.px2vp(rect.top),
            right: this.highlightGlobalX + context.px2vp(rect.right), bottom,
            color: underline ? this.themeStyle().ink : readerThemeDefinition(this.appearance.activeTheme).selection, multiply: !underline });
        }
      } catch (_error) { /* The next layout callback supplies exact glyph bounds. */ }
    }
    this.highlightHadGeometry = rects.length > 0;
    this.onHighlightGeometry(this.startScalar, rects);
  }

  private onTextSelectionEnabledChanged(): void {
    this.selectionEpoch += 1;
    if (!this.longPressSelectText) {
      this.onSelectionActivity?.(this.selectionShareAnchor, false);
      this.textController.closeSelectionMenu();
    }
  }

  private onTextMenuItemClick(item: TextMenuItem, range: TextRange): boolean {
    const quote = this.quoteCardAction !== undefined && readerQuoteSelection(item.id);
    const share = item.id.equals(TextMenuItemId.SHARE);
    if (!share && !quote && !item.id.equals(TextMenuItemId.COPY)) return false;
    // A dismissed selection cannot act on a new fragment or the synthetic display text.
    const lifecycle = this.highlightLifecycle;
    const epoch = this.selectionEpoch;
    const text = this.text;
    const current = (): boolean => this.highlightMounted && this.highlightLifecycle === lifecycle && this.selectionEpoch === epoch &&
      this.text === text &&
      this.longPressSelectText && this.selectionInputCurrent?.() !== false;
    if (!current()) return true;
    const selected = readerSelectedOriginalText(this.text, this.indentPrefix().length, range.start, range.end);
    if (selected === undefined || selected.length === 0) return true;
    if (share || quote) {
      this.textController.closeSelectionMenu();
      void this.shareSelection(selected, current, quote);
      return true;
    }
    try {
      copyReaderSelection(selected);
      this.textController.closeSelectionMenu();
    } catch (_) {
      this.transientFeedback.show(() => this.getUIContext(), { message: '复制失败，请重试' }, current);
    }
    return true;
  }

  private async shareSelection(text: string, current: () => boolean, quoteRequested: boolean): Promise<void> {
    const result = quoteRequested && this.quoteCardAction !== undefined ?
      await this.quoteCardAction(text, this.selectionShareAnchor, current) :
      await readerSystemShareActions(() => this.getUIContext(), this.selectionShareAnchor).shareSelection(text, current);
    const message = readerShareMessage(result);
    if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
  }

  private indentPrefix(): string {
    return this.isParagraphStart ? readerAppearanceParagraphIndentPrefix(this.appearance.indent) : '';
  }

  private highlightPrefix(): string { return this.highlightRange().prefix; }
  private highlightBody(): string { return this.highlightRange().body; }
  private highlightSuffix(): string { return this.highlightRange().suffix; }

  private usesTtsHighlight(): boolean {
    const start = this.ttsHighlightStart;
    const end = this.ttsHighlightEnd;
    return start !== undefined && end !== undefined && Number.isFinite(start) &&
      Number.isFinite(end) && end > start;
  }

  private highlightRange(): ReaderHighlightTextSlice {
    return this.highlightTextCache.sample(this.text, this.startScalar, this.endScalar,
      this.usesTtsHighlight() ? this.ttsHighlightStart : this.autoPageHighlightStart,
      this.usesTtsHighlight() ? this.ttsHighlightEnd : this.autoPageHighlightEnd);
  }

  private themeStyle(): ReaderAppearanceThemeStyle {
    return readerAppearanceThemeStyle(this.appearance.activeTheme);
  }
}

@Component
export struct ReadingSurface {
  @Prop transitionBodyId: string = '';
  @Prop transitionChapterIndex: number = -1;
  // Only the idle offscreen snapshot lane opts in; ordinary reading remains asynchronous.
  @Prop snapshotSynchronousImages: boolean = false;
  @Prop reuseSharedParagraphResources: boolean = true;
  /** Core-materialized title for the current pagination-manifest page. */
  @Prop chapterTitle: string;
  /** The semantic chapter heading belongs only to the first physical page. */
  @Prop showChapterTitle: boolean = true;
  /**
   * Exact paragraph slices selected by the local pagination manifest for this
   * page. Each string is rendered verbatim: Core/newline/scalar normalization
   * is never repeated by the presentation layer.
   */
  @Prop pageParagraphs: string[] = [];
  /**
   * Preferred physical-page input. It is produced by the feature-local
   * measurement pass, rather than by this presentation component.
   */
  @Prop @Watch('onHighlightContentChanged') pageFragments: ReadingSurfacePageFragment[] = [];
  @Prop @Watch('onHighlightContentChanged') contentRevision: number = 0;
  private indexedFragments: ReadingSurfacePageFragment[] | undefined = undefined;
  private indexedContentRevision: number = -1;
  private readonly fragmentById: Map<string, ReadingSurfacePageFragment> = new Map();
  @Prop @Watch('onHighlightContentChanged') staticSnapshotId: string = '';
  @Prop @Watch('onHighlightContentChanged') highlightTextureIdentity: string = '';
  onDynamicHighlights: (identity: string, rects: ReaderDynamicHighlightRect[]) => void =
    (_identity: string, _rects: ReaderDynamicHighlightRect[]): void => {};
  private highlightRects: Map<string, ReaderDynamicHighlightRect[]> = new Map();
  private readonly highlightCanvas: CanvasRenderingContext2D = new CanvasRenderingContext2D(new RenderingContextSettings(true));
  private highlightCanvasReady: boolean = false;
  private highlightMounted: boolean = false;
  private highlightLifecycle: number = 0;
  private highlightDrawQueued: boolean = false;
  private highlightDraining: boolean = false;
  private highlightMeasurements: Array<() => void> = [];
  private highlightLiveRevision: number = -1;
  private highlightLiveFragments: ReadingSurfacePageFragment[] | undefined = undefined;
  private highlightLiveIds: Set<string> = new Set();
  private highlightPainted: ReaderDynamicHighlightRect[] = [];
  private highlightPaintWidth: number = -1;
  private highlightPaintHeight: number = -1;
  private highlightPublishedIdentity: string = '';
  private highlightPublished: ReaderDynamicHighlightRect[] = [];
  private highlightPublishWidth: number = -1;
  private highlightPublishHeight: number = -1;
  private highlightRootX: number = 0;
  private highlightRootY: number = 0;
  fragmentsProvider: (() => ReadingSurfacePageFragment[]) | undefined = undefined;
  /** One owner-computed viewport/safe-area contract shared with pagination. */
  @Prop @Watch('onHighlightContentChanged') layout: ReaderReadingLayoutSnapshot = createDefaultReaderReadingLayout();
  /** UI-owned persisted appearance snapshot; no business/content state lives here. */
  @Prop appearance: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  @Prop facingChapter: ReaderFacingChapter | undefined = undefined;
  @Prop ttsHighlightStart: number | undefined = undefined;
  @Prop ttsHighlightEnd: number | undefined = undefined;
  @Prop autoPageHighlightStart: number | undefined = undefined;
  @Prop autoPageHighlightEnd: number | undefined = undefined;
  /** Per-gap full-page adjustment; zero for short/image-ending pages. */
  @Prop bottomJustifyGap: number = 0;
  @Prop longPressSelectText: boolean = false;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  @Prop chromeTopStartText: string = '';
  @Prop chromeTopEndText: string = '';
  @Prop chromeBatteryPercent: number = -1;
  @Prop chromeTopTranslateY: number = 0;
  @Prop chromeBottomStartText: string = '';
  @Prop chromeBottomEndText: string = '';
  @Prop chromeSessionVisible: boolean = false;
  @Prop chromeSessionWidth: number = 0;
  @Prop chromeSessionHeight: number = 0;
  @Prop bookmark: ReaderPageBookmarkSnapshot | undefined = undefined;
  @Prop bookmarkMode: ReaderPageBookmarkMode | undefined = undefined;
  @Prop bookmarkOpacity: number | undefined = undefined;
  @Prop bookmarkRibbon: ReaderBookmarkRibbonFrame | undefined = undefined;
  @Prop bookmarkPaperTop: number | undefined = undefined;

  aboutToAppear(): void {
    this.highlightMounted = true; this.highlightLifecycle += 1;
    registerReaderFonts(this.getUIContext().getFont());
  }

  aboutToDisappear(): void {
    this.highlightMounted = false; this.highlightLifecycle += 1;
    this.highlightDrawQueued = false; this.highlightCanvasReady = false;
    this.highlightMeasurements = []; this.highlightRects.clear();
    this.highlightLiveFragments = undefined; this.highlightLiveIds.clear();
    this.indexedFragments = undefined; this.fragmentById.clear();
    this.highlightPublishedIdentity = ''; this.highlightPaintWidth = -1;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
      ReaderPaperBackground({
        theme: this.appearance.activeTheme,
        expanded: this.layout.widthClass === 'expanded',
        synchronousImages: this.snapshotSynchronousImages,
      });

      Column({ space: this.layout.titleToBodySpacingVp }) {
        if (this.showChapterTitle) {
          if (this.renderFragments()[0]?.nativeTitle !== undefined) {
            // An outgoing title may update before ArkUI removes its branch.
            // Bind its recipe to its keyed fragment, just like body actors;
            // the live provider may already point to a page without a title.
            ForEach(this.renderFragments().slice(0, 1).filter((fragment: ReadingSurfacePageFragment): boolean =>
              fragment.nativeTitle !== undefined), (fragment: ReadingSurfacePageFragment) => {
              ReaderNativeParagraphView({ recipe: fragment.nativeTitle!, inkColor: this.themeStyle().ink,
                reuseSharedParagraphResources: this.reuseSharedParagraphResources, selectionEnabled: false });
            }, (fragment: ReadingSurfacePageFragment): string => fragment.nativeTitle!.key);
          } else {
          Text(this.chapterTitle)
            .width('100%')
            .fontFamily(readerRegisteredFontFamily(this.getUIContext().getFont(),
              readerAppearanceSnapshotFontFamily(this.appearance)))
            .fontWeight(FontWeight.Bold)
            .fontSize(READER_CHAPTER_TITLE_FONT_SIZE_FP)
            .lineHeight(`${this.layout.titleLineHeightFp}fp`)
            .fontColor(this.themeStyle().ink)
            .textAlign(TextAlign.Center)
            .wordBreak(WordBreak.BREAK_ALL);
          }
        }

        Column() {
          if (this.renderFragments().length > 0) {
            ForEach(this.renderFragments(), (fragment: ReadingSurfacePageFragment, index: number) => {
              if (this.currentFragment(fragment).nativeParagraph === undefined || this.currentFragment(fragment).nativeParagraphFirst) {
              if (index > 0 && this.bottomJustifyGap > 0) {
                Blank().height(this.bottomJustifyGap);
              }
              // A continuation is not a new semantic paragraph: it must not
              // acquire either a fresh 15.8px gap or a second 2em indent.
              if (index > 0 && this.currentFragment(fragment).isParagraphStart) {
                Blank().height(this.appearance.paragraphSpacing);
              }
              if (this.currentFragment(fragment).fileUri !== undefined && this.currentFragment(fragment).fileUri!.length > 0) {
                Image(this.currentFragment(fragment).fileUri)
          .syncLoad(this.snapshotSynchronousImages)
                  .width(`${this.currentFragment(fragment).imageWidthBasisPoints / 100}%`)
                  .height(this.currentFragment(fragment).imageHeight)
                  .objectFit(ImageFit.Contain)
                  .interpolation(ImageInterpolation.High);
              } else if (this.currentFragment(fragment).imageSource !== undefined) {
                Image(this.currentFragment(fragment).imageSource)
          .syncLoad(this.snapshotSynchronousImages)
                  .width(`${this.currentFragment(fragment).imageWidthBasisPoints / 100}%`)
                  .height(this.currentFragment(fragment).imageHeight)
                  .objectFit(ImageFit.Contain)
                  .interpolation(ImageInterpolation.High);
              } else if (this.currentFragment(fragment).imageHeight > 0) {
                // One stable, measurable failed-resource block. Resource
                // failure must not discard the rest of the chapter.
                Blank().height(this.currentFragment(fragment).imageHeight);
              } else if (this.currentFragment(fragment).nativeParagraph !== undefined) {
                ReaderNativeParagraphView({
                  recipe: this.currentFragment(fragment).nativeParagraph!,
                  reuseSharedParagraphResources: this.reuseSharedParagraphResources,
                  inkColor: this.themeStyle().ink,
                  gapVp: this.bottomJustifyGap,
                  selectionEnabled: this.longPressSelectText,
                  selectionInputCurrent: (): boolean => this.selectionInputCurrent?.() !== false,
                  quoteCardAction: this.quoteCardAction,
                  onSelectionActivity: this.onSelectionActivity,
                  selectionColor: readerThemeDefinition(this.appearance.activeTheme).selection,
                  highlightStart: this.ttsHighlightStart ?? this.autoPageHighlightStart,
                  highlightEnd: this.ttsHighlightEnd ?? this.autoPageHighlightEnd,
                  highlightColor: this.ttsHighlightStart !== undefined ? this.themeStyle().ink :
                    readerThemeDefinition(this.appearance.activeTheme).selection,
                  underline: this.ttsHighlightStart !== undefined,
                  highlightLayoutKey: readerNativeTextGeometryKey(this.currentFragment(fragment).nativeParagraph!.style),
                  queueHighlightMeasurement: (action: () => void): void => this.enqueueHighlightMeasurement(action),
                  onHighlightGeometry: (rects: ReaderDynamicHighlightRect[]): void => this.acceptHighlightGeometry(fragment.id, rects),
                });
              } else {
                ReaderReadingTextFragment({
                  text: this.currentFragment(fragment).text,
                  isParagraphStart: this.currentFragment(fragment).isParagraphStart,
                  startScalar: this.currentFragment(fragment).startScalar,
                  endScalar: this.currentFragment(fragment).endScalar,
                  appearance: this.appearance,
                  ttsHighlightStart: this.ttsHighlightStart,
                  ttsHighlightEnd: this.ttsHighlightEnd,
                  autoPageHighlightStart: this.autoPageHighlightStart,
                  autoPageHighlightEnd: this.autoPageHighlightEnd,
                  longPressSelectText: this.longPressSelectText,
                  selectionInputCurrent: (): boolean => this.selectionInputCurrent?.() !== false,
                  quoteCardAction: this.quoteCardAction,
                  onSelectionActivity: this.onSelectionActivity,
                  separateHighlight: this.staticSnapshotId.length > 0,
                  queueHighlightMeasurement: (action: () => void): void => this.enqueueHighlightMeasurement(action),
                  onHighlightGeometry: (key: number, rects: ReaderDynamicHighlightRect[]): void => {
                    this.acceptHighlightGeometry(fragment.id, rects);
                  },
                });
              }
              }
            }, (fragment: ReadingSurfacePageFragment): string => fragment.text.length === 0 && fragment.imageHeight > 0 ?
              `${fragment.id}:image:${fragment.fileUri ?? ''}:${fragment.imageSource === undefined ? 'file' : 'pixel'}` : fragment.id);
          } else {
            // Retain the original public input for existing static callers.
            ForEach(this.pageParagraphs, (paragraph: string, index: number) => {
              if (index > 0) {
                Blank().height(this.appearance.paragraphSpacing);
              }
              ReaderReadingTextFragment({
                text: paragraph,
                isParagraphStart: true,
                startScalar: 0,
                endScalar: Array.from(paragraph).length,
                appearance: this.appearance,
                ttsHighlightStart: this.ttsHighlightStart,
                ttsHighlightEnd: this.ttsHighlightEnd,
                autoPageHighlightStart: this.autoPageHighlightStart,
                autoPageHighlightEnd: this.autoPageHighlightEnd,
                longPressSelectText: this.longPressSelectText,
                selectionInputCurrent: (): boolean => this.selectionInputCurrent?.() !== false,
                quoteCardAction: this.quoteCardAction,
                  onSelectionActivity: this.onSelectionActivity,
              });
            }, (paragraph: string, index: number): string => `${index}:${paragraph}`);
          }
        }
        .width('100%')
        .id(this.transitionBodyId.length > 0 ? this.transitionBodyId : undefined)
        .customProperty('readerTransitionChapterIndex', this.transitionChapterIndex)
        .alignItems(HorizontalAlign.Start);
      }
      .width('100%')
      .height('100%')
      .padding(this.contentInsets())
      .clip(true);
      if (this.layout.facingChapterWidth > 0) {
        ReaderFacingChapterColumn({ chapter: this.facingChapter, layout: this.layout, appearance: this.appearance });
      }
      }
      .width('100%')
      .height('100%')
      .clip(true);

      ReaderPageChrome({
        topStartText: this.chromeTopStartText,
        topEndText: this.chromeTopEndText,
        batteryPercent: this.chromeBatteryPercent,
        topTranslateY: this.chromeTopTranslateY,
        bottomStartText: this.chromeBottomStartText,
        bottomEndText: this.chromeBottomEndText,
        sessionVisible: this.chromeSessionVisible,
        sessionWidth: this.chromeSessionWidth,
        sessionHeight: this.chromeSessionHeight,
        layout: this.layout,
        appearance: this.appearance,
      });
      if (this.bookmark !== undefined) {
        ReaderPageBookmarkRibbon({
          x: this.bookmark.topAccessoryX,
          paperTop: this.bookmarkPaperTop ?? this.bookmark.topAccessoryY,
          paperScale: this.pageBookmarkRibbonScale(),
          offsetY: this.pageBookmarkRibbonFrame().y,
          fillHeight: this.pageBookmarkRibbonFrame().fillHeight,
          alpha: this.pageBookmarkRibbonFrame().opacity,
          bookmarked: this.pageBookmarkMode() === 'filled' && this.bookmarkRibbon === undefined,
          night: readerAppearanceChromeTone(this.appearance.activeTheme) === 'light',
        });
      }
      }
      .width('100%').height('100%')
      .backgroundColor(this.themeStyle().paperStart)
      .id(this.staticSnapshotId.length > 0 ? this.staticSnapshotId : undefined);
      // Offscreen static rasters and ordinary inline-highlight pages do not
      // need a full-viewport Canvas. Hidden Canvas nodes still carry native
      // backing resources and add GC/disposal work after texture capture.
      if (this.usesHighlightCanvas()) {
      Canvas(this.highlightCanvas)
        .blendMode(this.dynamicHighlightBlend(), BlendApplyType.FAST)
        .width('100%').height('100%').enabled(false).hitTestBehavior(HitTestMode.None)
        .onReady((): void => {
          this.highlightCanvasReady = true; this.highlightPaintWidth = -1; this.scheduleDynamicHighlights();
        });
      }
    }
    .width('100%')
    .height('100%')
    .onAreaChange((_old: Area, area: Area): void => {
      this.highlightRootX = Number.parseFloat(`${area.globalPosition.x}`);
      this.highlightRootY = Number.parseFloat(`${area.globalPosition.y}`);
      this.scheduleDynamicHighlights();
    })
    // Keep the reading surface opaque while text/images are being reconciled.
    // This theme-owned paper base prevents a transient empty child tree from
    // revealing the Index/root background during page promotion.
    .backgroundColor(this.themeStyle().paperStart)
    .clip(true);
  }

  private pageBookmarkMode(): ReaderPageBookmarkMode {
    return this.bookmarkMode ?? this.bookmark?.mode ?? 'hidden';
  }

  private pageBookmarkRibbonFrame(): ReaderBookmarkRibbonFrame {
    if (this.bookmarkRibbon !== undefined) return this.bookmarkRibbon;
    const rest = readerBookmarkRibbonRest(this.pageBookmarkMode() === 'filled');
    return new ReaderBookmarkRibbonFrame(rest.y, rest.fillHeight, this.bookmarkOpacity ?? this.bookmark?.opacity ?? rest.opacity);
  }

  private pageBookmarkRibbonScale(): number {
    if (this.bookmarkPaperTop === undefined) return 1;
    const room = this.layout.contentTop - this.bookmarkPaperTop;
    // The hidden-bar cutout can move the painted edge below the resting
    // ribbon's anchor. Keep its entire silhouette above the existing text.
    return Math.max(0, Math.min(1, room / READER_BOOKMARK_RIBBON_HEIGHT));
  }

  private usesHighlightCanvas(): boolean {
    return this.staticSnapshotId.length > 0 || (!this.snapshotSynchronousImages &&
      this.renderFragments().some((fragment: ReadingSurfacePageFragment): boolean => fragment.nativeParagraph !== undefined));
  }

  private onHighlightContentChanged(): void {
    if (!this.usesHighlightCanvas()) this.highlightCanvasReady = false;
    this.scheduleDynamicHighlights();
  }

  private enqueueHighlightMeasurement(action: () => void): void {
    if (!this.highlightMounted) return;
    this.highlightMeasurements.push(action);
    this.scheduleDynamicHighlights();
  }

  private acceptHighlightGeometry(key: string, rects: ReaderDynamicHighlightRect[]): void {
    const previous = this.highlightRects.get(key);
    if (rects.length === 0 && previous === undefined) return;
    if (previous !== undefined && readerDynamicHighlightRectsEqual(previous, rects)) return;
    if (rects.length === 0) this.highlightRects.delete(key);
    else this.highlightRects.set(key, rects);
    if (!this.highlightDraining) this.scheduleDynamicHighlights();
  }

  private scheduleDynamicHighlights(): void {
    if (!this.highlightMounted || !this.highlightCanvasReady || !this.usesHighlightCanvas() ||
      this.highlightDrawQueued || this.highlightDraining) return;
    this.highlightDrawQueued = true;
    const lifecycle = this.highlightLifecycle;
    this.getUIContext().postFrameCallback(new ReaderHighlightFrame((): void => {
      if (!this.highlightMounted || lifecycle !== this.highlightLifecycle) return;
      this.highlightDrawQueued = false;
      const pending = this.highlightMeasurements;
      this.highlightMeasurements = [];
      this.highlightDraining = true;
      try {
        for (const action of pending) action();
        this.drawDynamicHighlights();
      } finally { this.highlightDraining = false; }
    }));
  }

  private dynamicHighlightBlend(): BlendMode {
    const start = this.ttsHighlightStart;
    const end = this.ttsHighlightEnd;
    return start !== undefined && end !== undefined && Number.isFinite(start) &&
      Number.isFinite(end) && end > start ? BlendMode.SRC_OVER : BlendMode.MULTIPLY;
  }

  private drawDynamicHighlights(): void {
    if (!this.highlightCanvasReady || !this.usesHighlightCanvas()) return;
    const canvas = this.highlightCanvas;
    const result: ReaderDynamicHighlightRect[] = [];
    if (this.highlightRects.size > 0) {
      const fragments = this.renderFragments();
      if (this.highlightLiveRevision !== this.contentRevision || this.highlightLiveFragments !== fragments) {
        this.highlightLiveRevision = this.contentRevision; this.highlightLiveFragments = fragments;
        this.highlightLiveIds = new Set<string>(fragments.map((fragment: ReadingSurfacePageFragment): string => fragment.id));
      }
      const live = this.highlightLiveIds;
      this.highlightRects.forEach((rects: ReaderDynamicHighlightRect[], key: string): void => {
        if (!live.has(key)) { this.highlightRects.delete(key); return; }
        for (const source of rects) {
          const rect: ReaderDynamicHighlightRect = {
            left: Math.max(0, source.left - this.highlightRootX), top: Math.max(0, source.top - this.highlightRootY),
            right: Math.min(this.layout.viewportWidth, source.right - this.highlightRootX),
            bottom: Math.min(this.layout.viewportHeight, source.bottom - this.highlightRootY),
            color: source.color, multiply: source.multiply };
          if (rect.right <= rect.left || rect.bottom <= rect.top) continue;
          result.push(rect);
        }
      });
    }
    const width = this.layout.viewportWidth;
    const height = this.layout.viewportHeight;
    if (this.highlightPaintWidth !== width || this.highlightPaintHeight !== height ||
      !readerDynamicHighlightRectsEqual(this.highlightPainted, result)) {
      canvas.clearRect(0, 0, width, height);
      for (const rect of result) {
        canvas.globalCompositeOperation = 'source-over';
        canvas.fillStyle = readerHighlightCanvasColor(rect.color);
        canvas.fillRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      }
      this.highlightPainted = result; this.highlightPaintWidth = width; this.highlightPaintHeight = height;
    }
    if (this.highlightPublishedIdentity !== this.highlightTextureIdentity || this.highlightPublishWidth !== width ||
      this.highlightPublishHeight !== height || !readerDynamicHighlightRectsEqual(this.highlightPublished, result)) {
      this.highlightPublishedIdentity = this.highlightTextureIdentity; this.highlightPublished = result;
      this.highlightPublishWidth = width; this.highlightPublishHeight = height;
      this.onDynamicHighlights(this.highlightTextureIdentity, result);
    }
  }

  private renderFragments(): ReadingSurfacePageFragment[] {
    // Retained offscreen pages can change fragments without changing revision.
    // Read the reactive prop even when the provider owns the current content.
    const fragments = this.pageFragments;
    return this.contentRevision >= 0 && this.fragmentsProvider !== undefined ?
      this.fragmentsProvider() : fragments;
  }

  private currentFragment(snapshot: ReadingSurfacePageFragment): ReadingSurfacePageFragment {
    const fragments = this.renderFragments();
    if (fragments !== this.indexedFragments || this.contentRevision !== this.indexedContentRevision) {
      this.indexedFragments = fragments;
      this.indexedContentRevision = this.contentRevision;
      this.fragmentById.clear();
      for (const fragment of fragments) {
        if (!this.fragmentById.has(fragment.id)) this.fragmentById.set(fragment.id, fragment);
      }
    }
    return this.fragmentById.get(snapshot.id) ?? snapshot;
  }

  private contentInsets(): Padding {
    return {
      top: this.layout.contentTop,
      right: this.layout.contentRight,
      bottom: this.layout.contentBottom,
      left: this.layout.contentLeft,
    };
  }

  private themeStyle(): ReaderAppearanceThemeStyle {
    return readerAppearanceThemeStyle(this.appearance.activeTheme);
  }
}
