import type { image } from '@kit.ImageKit';
import { ReaderPageChromeSnapshot, type ReaderFacingChapter } from '../presentation/ReaderPageChromeModel';
import { readerNativeTextGeometryKey, READER_CHAPTER_TITLE_FONT_SIZE_FP } from './ReaderNativeTextMeasurement';
import { ReaderNativeParagraphView } from './ReaderNativeParagraphView';
import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';
import { readerHighlightCanvasColor, readerDynamicHighlightRectsEqual } from './ReaderDynamicHighlight';
import { ReaderUIFrameCallback } from './ReaderUIFrameCallback';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';
import { registerReaderFonts, readerRegisteredFontFamily } from '../../../ui/foundation/ReaderFonts';
import {
  createDefaultReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import {
  readerAppearanceSnapshotFontFamily,
  readerAppearanceChromeTone,
  readerAppearanceThemeStyle,
  type ReaderAppearanceThemeStyle,
} from './ReaderAppearanceRenderStyle';
import {
  ReaderReadingLayoutSnapshot,
  createDefaultReaderReadingLayout,
} from './ReaderLayoutGeometry';
import { ReaderPageChrome } from './ReaderPageChrome';
import { readerBookmarkRibbonSuppressed } from './ReaderPageGeometryHost';
import { ReaderBookmarkRibbonFrame, readerBookmarkRibbonRest, type ReaderPageBookmarkMode,
  type ReaderPageBookmarkSnapshot } from '../presentation/ReaderBookmarkProjection';
import { ReaderPageBookmarkRibbon } from './ReaderPageBookmarkRibbon';
import { ReaderPaperBackground } from './ReaderPaperBackground';
import { ReaderFacingChapterColumn } from './ReaderFacingChapter';
import { ReadingSurfacePageFragment } from '../presentation/ReadingPhysicalPageModels';

export type { ReaderDynamicHighlightRect } from './ReaderDynamicHighlight';

export { ReadingSurfacePageFragment } from '../presentation/ReadingPhysicalPageModels';

export function readerReadingImageSource(fragment: ReadingSurfacePageFragment): string | image.PixelMap | undefined {
  return fragment.fileUri !== undefined && fragment.fileUri.length > 0 ? fragment.fileUri : fragment.imageSource;
}

@Component
export struct ReaderUnavailableReadingFragment {
  @Prop kind: string = '';
  @Prop heightVp: number = 0;
  @Prop ink: ResourceColor = Color.Black;

  build() {
    Text(this.kind === 'chapter' ? '本章暂无正文' : '图片加载失败')
      .fontColor(this.ink)
      .width('100%')
      .height(this.heightVp)
      .textAlign(TextAlign.Center)
      .textOverflow({ overflow: TextOverflow.Ellipsis })
      .maxLines(1);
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
  @Prop @Watch('onHighlightContentChanged') ttsHighlightStart: number | undefined = undefined;
  @Prop ttsHighlightEnd: number | undefined = undefined;
  @Prop @Watch('onHighlightContentChanged') autoPageHighlightStart: number | undefined = undefined;
  @Prop autoPageHighlightEnd: number | undefined = undefined;
  /** Per-gap full-page adjustment; zero for short/image-ending pages. */
  @Prop bottomJustifyGap: number = 0;
  @Prop longPressSelectText: boolean = false;
  @Prop clearTextSelectionRevision: number = 0;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  @StorageProp('readerTopInfoSuppressed') private topInfoSuppressed: boolean = false;
  @Prop pageChrome: ReaderPageChromeSnapshot = new ReaderPageChromeSnapshot();
  @Prop showSessionChrome: boolean = true;
  @Prop chromeTopTranslateY: number = 0;
  @Prop bookmark: ReaderPageBookmarkSnapshot | undefined = undefined;
  @Prop bookmarkMode: ReaderPageBookmarkMode | undefined = undefined;
  @Prop bookmarkOpacity: number | undefined = undefined;
  @Prop bookmarkRibbon: ReaderBookmarkRibbonFrame | undefined = undefined;
  @Prop bookmarkRibbonHidden: boolean = false;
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
          ForEach(this.renderFragments(), (fragment: ReadingSurfacePageFragment, index: number) => {
            if (this.currentFragment(fragment).nativeParagraph === undefined || this.currentFragment(fragment).nativeParagraphFirst) {
              if (index > 0 && this.bottomJustifyGap > 0) {
                Blank().height(this.bottomJustifyGap);
              }
              if (index > 0 && this.currentFragment(fragment).isParagraphStart) {
                Blank().height(this.appearance.paragraphSpacing);
              }
              if (this.currentFragment(fragment).unavailable !== undefined) {
                ReaderUnavailableReadingFragment({ kind: this.currentFragment(fragment).unavailable ?? '',
                  heightVp: this.currentFragment(fragment).layoutHeight, ink: this.themeStyle().ink });
              } else if (readerReadingImageSource(this.currentFragment(fragment)) !== undefined) {
                Image(readerReadingImageSource(this.currentFragment(fragment))!)
                  .syncLoad(this.snapshotSynchronousImages)
                  .width(`${this.currentFragment(fragment).imageWidthBasisPoints / 100}%`)
                  .height(this.currentFragment(fragment).imageHeight)
                  .objectFit(ImageFit.Contain)
                  .interpolation(ImageInterpolation.High);
              } else if (this.currentFragment(fragment).imageHeight > 0) {
                Blank().height(this.currentFragment(fragment).imageHeight);
              } else if (this.currentFragment(fragment).nativeParagraph !== undefined) {
                ReaderNativeParagraphView({
                  recipe: this.currentFragment(fragment).nativeParagraph!,
                  reuseSharedParagraphResources: this.reuseSharedParagraphResources,
                  inkColor: this.themeStyle().ink,
                  gapVp: this.bottomJustifyGap,
                  selectionEnabled: this.longPressSelectText,
                  clearSelectionRevision: this.clearTextSelectionRevision,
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
              }
            }
          }, (fragment: ReadingSurfacePageFragment): string => fragment.text.length === 0 && fragment.imageHeight > 0 ?
            `${fragment.id}:image:${fragment.fileUri ?? ''}:${fragment.imageSource === undefined ? 'file' : 'pixel'}` : fragment.id);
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
        topStartText: this.pageChrome.topStartText,
        topEndText: this.pageChrome.topEndText,
        batteryPercent: this.pageChrome.batteryPercent,
        topTranslateY: this.chromeTopTranslateY,
        bottomStartText: this.pageChrome.bottomStartText,
        bottomEndText: this.pageChrome.bottomEndText,
        sessionVisible: this.showSessionChrome && this.pageChrome.sessionVisible,
        sessionWidth: this.showSessionChrome ? this.pageChrome.sessionWidth : 0,
        sessionHeight: this.showSessionChrome ? this.pageChrome.sessionHeight : 0,
        layout: this.layout,
        appearance: this.appearance,
      });
      if (this.bookmark !== undefined && !this.bookmarkRibbonHidden &&
        !readerBookmarkRibbonSuppressed(this.topInfoSuppressed, this.bookmark.topAccessoryY, this.layout)) {
        ReaderPageBookmarkRibbon({
          x: this.bookmark.topAccessoryX,
          paperTop: this.bookmark.topAccessoryY,
          stretchY: this.pageBookmarkRibbonFrame().stretchY,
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
    return new ReaderBookmarkRibbonFrame(rest.y, rest.fillHeight, this.bookmarkOpacity ?? this.bookmark?.opacity ?? rest.opacity, 1);
  }

  private usesHighlightCanvas(): boolean {
    return this.ttsHighlightStart !== undefined || this.autoPageHighlightStart !== undefined;
  }

  private onHighlightContentChanged(): void {
    if (!this.usesHighlightCanvas()) {
      this.highlightCanvasReady = false;
      this.highlightMeasurements = [];
      this.highlightRects.clear();
      if (this.highlightPublished.length > 0) {
        this.highlightPublished = [];
        this.highlightPublishWidth = -1;
        this.highlightPublishHeight = -1;
        this.onDynamicHighlights(this.highlightTextureIdentity, []);
      }
    }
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
    this.getUIContext().postFrameCallback(new ReaderUIFrameCallback((): void => {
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
    if (start !== undefined && end !== undefined && Number.isFinite(start) &&
      Number.isFinite(end) && end > start) return BlendMode.SRC_OVER;
    return readerAppearanceChromeTone(this.appearance.activeTheme) === 'light'
      ? BlendMode.SRC_OVER : BlendMode.MULTIPLY;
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
