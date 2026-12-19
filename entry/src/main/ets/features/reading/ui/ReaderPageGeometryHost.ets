import type { UIContext } from '@ohos.arkui.UIContext';
import type { MeasureOptions } from '@ohos.measure';
import {
  type ReaderTextStyle,
  TYPE_READER_IMMERSIVE_TIME,
  TYPE_READER_IMMERSIVE_TOP_TITLE,
} from '../../../ui/foundation/ReaderTypography';
import type { ReaderWindowMetricsSnapshot } from '../../../ui/foundation/ReaderWindowMetrics';
import { MESSAGE_META } from '../../../ui/foundation/ReaderMessageStyle';
import { createCoreReadingLayout, type CoreReadingLayout } from '../application/ReadingMeasurementFacts';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import { collectReadingParagraphUtf16Ranges, readingParagraphBoundaryMode } from '../application/ReadingParagraphProjection';
import { readingChapterLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import type { ReaderSettingsSnapshot, ReaderWidePageLayout } from '../../../common/reading/ReaderSettingsState';
import { READER_BOOKMARK_RIBBON_REST_EXPOSED_VP, READER_BOOKMARK_RIBBON_WIDTH }
  from '../presentation/ReaderBookmarkProjection';
import {
  ReaderPageChromeMeasurements,
  READER_PAGE_CHROME_BOOKMARK_SIZE,
  READER_PAGE_CHROME_TOP_TITLE_LINES,
  readerPageChromeHasBattery,
  resolveReaderPageChromeLayout,
  resolveReaderPageChromeTopEndSize,
  type ReaderPageChromeLayoutSnapshot,
} from './ReaderPageChromeLayout';
import { createNativeReadingPaginationLayoutSignature } from './ReaderAppearanceRenderStyle';
import { READER_PAGE_CHROME_TOP_ROW_PADDING_VP, resolveReaderReadingLayout, type ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReadingChromeState, ReadingRenderState } from './ReadingRenderState';

export interface ReaderPageLayoutRoute {
  readonly expandedLayout: () => boolean;
  readonly paneWidthHint: () => number;
  readonly paneHeightHint: () => number;
  readonly uiContext: () => UIContext;
}

export interface ReaderBookKeyRoute {
  readonly sourceId: () => string;
  readonly bookId: () => string;
}

export interface ReaderPageGeometryRoute extends ReaderPageLayoutRoute, ReaderBookKeyRoute {}

export interface ReaderBodyTextHorizontalGeometry {
  readonly punctuationOverflow: boolean;
  readonly rightPaintOutsetVp: number;
}

export function firstReaderParagraphStart(chapter: ReadingSessionChapter, bookKind: string | undefined): number {
  const ranges = collectReadingParagraphUtf16Ranges(chapter.content, readingParagraphBoundaryMode(chapter.sourceId, bookKind));
  return ranges.length === 0 ? 0 : readingChapterLayoutMap(chapter).scalarForUtf16(ranges[0].startUtf16);
}

// Only font metrics are shared, never page/bookmark state. The bounded cache
// serves both page-owned chrome rasters and the live bookmark overlay.
const readerPageChromeTextMeasurements: Map<string, Size> = new Map<string, Size>();

export function measureReaderPageChromeText(text: string, style: ReaderTextStyle,
  layout: ReaderReadingLayoutSnapshot, context: UIContext): Size {
  const cache = readerPageChromeTextMeasurements;
  if (text.length === 0) {
    return { width: 0, height: 0 };
  }
  const key = JSON.stringify([text, style.fontSizeFp, style.fontFamily,
    style.fontWeight, style.lineHeightFp, style.letterSpacingFp, layout.systemFontScale,
    context.px2vp(1), context.fp2px(1)]);
  const cached = cache.get(key);
  if (cached !== undefined) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const options: MeasureOptions = {
    textContent: text,
    fontSize: style.fontSizeFp,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    letterSpacing: style.letterSpacingFp,
  };
  const automatic = style.lineHeightFp === undefined ? context.getMeasureUtils().measureTextSize(options) : undefined;
  const widthPx = automatic === undefined ? context.getMeasureUtils().measureText(options) : Number(automatic.width ?? 0);
  const measured: Size = {
    width: Math.max(0, context.px2vp(widthPx)),
    height: automatic === undefined ?
      Math.max(0, context.px2vp(context.fp2px(style.lineHeightFp ?? style.fontSizeFp))) :
      Math.max(0, context.px2vp(Number(automatic.height ?? 0))),
  };
  if (cache.size >= 64) {
    for (const oldest of cache.keys()) {
      cache.delete(oldest);
      break;
    }
  }
  cache.set(key, measured);
  return measured;
}

export function readerPageTitleTrackHeight(context: UIContext): number {
  const style = TYPE_READER_IMMERSIVE_TOP_TITLE;
  return context.px2vp(context.fp2px((style.lineHeightFp ?? style.fontSizeFp) * READER_PAGE_CHROME_TOP_TITLE_LINES));
}

const READER_BOOKMARK_REST_CONTENT_GAP_VP = 4;
const READER_BOOKMARK_HINT_BODY_GAP_VP = 6;

export function readerBookmarkFeedbackTopBoundary(layout: ReaderReadingLayoutSnapshot): number {
  const metrics = layout.pageChromeStatusMetrics;
  const status = metrics?.statusBarRect;
  const cutout = metrics?.statusBarCutoutRect;
  return Math.max(0, layout.pageChromeVisualSafeTop + layout.pageChromeTopRegionHeight,
    metrics?.ready === true && status !== undefined && status.height > 0 ? status.top + status.height : 0,
    metrics?.ready === true && cutout !== undefined && cutout.height > 0 ? cutout.top + cutout.height : 0);
}

export function readerBookmarkRibbonSuppressed(
  topInfoSuppressed: boolean,
  ribbonPaperTop: number,
  layout: ReaderReadingLayoutSnapshot,
): boolean {
  if (!topInfoSuppressed) return false;
  const boundary = readerBookmarkFeedbackTopBoundary(layout);
  return boundary > 0 && ribbonPaperTop < boundary;
}

interface ReaderReadingLayoutCache {
  layout: ReaderReadingLayoutSnapshot;
  width: number;
  height: number;
  windowRevision: number;
  expanded: boolean;
  cutout: boolean;
  hideStatusBar: boolean;
  hideNavigationBar: boolean;
  paged: boolean;
  wide: ReaderWidePageLayout;
  margin: number;
}

/** Retains geometry and native text measurements for the reading paper and bookmark chrome. */
export class ReaderPageGeometryHost {
  private readingLayoutCache: ReaderReadingLayoutCache | undefined;
  private bookmarkCornerLayoutCacheKey: string = '';
  private bookmarkCornerLayoutCache: ReaderPageChromeLayoutSnapshot | undefined = undefined;
  bookmarkHintX: number = 0;
  bookmarkHintY: number = 0;
  bookmarkHintWidth: number = 0;
  bookmarkHintHeight: number = 0;
  private bookmarkHintBodyTop: number = 0;
  private readonly nativePunctuationAvailable: boolean;

  constructor(nativePunctuationAvailable: boolean = false) {
    this.nativePunctuationAvailable = nativePunctuationAvailable;
  }

  private rightPaperMargin(layout: ReaderReadingLayoutSnapshot): number {
    const windowMargin = layout.contentRight - layout.pageChromeVisualSafeRight;
    return Math.max(0, layout.facingChapterWidth > 0 ? Math.min(windowMargin, layout.facingChapterGap / 2) : windowMargin);
  }

  bodyTextHorizontalGeometry(layout: ReaderReadingLayoutSnapshot, fontSize: number, ui: UIContext): ReaderBodyTextHorizontalGeometry {
    const em = ui.px2vp(ui.fp2px(fontSize));
    const rightMargin = this.rightPaperMargin(layout);
    const validEm = Number.isFinite(em) && em > 0;
    // The shaped line keeps its width. Native glyph runs can use one em of
    // safe paper margin, while hanging punctuation needs the entire em.
    return { rightPaintOutsetVp: validEm ? Math.min(em, rightMargin) : 0,
      punctuationOverflow: this.nativePunctuationAvailable && validEm && em <= rightMargin };
  }

  sessionViewportWidth(chrome: ReadingChromeState, route: ReaderPageLayoutRoute,
    metrics: ReaderWindowMetricsSnapshot): number {
    if (chrome.viewportWidth > 0) return chrome.viewportWidth;
    if (route.paneWidthHint() > 0) return route.paneWidthHint();
    return metrics.windowRect.width;
  }

  sessionViewportHeight(chrome: ReadingChromeState, route: ReaderPageLayoutRoute,
    metrics: ReaderWindowMetricsSnapshot): number {
    if (chrome.viewportHeight > 0) return chrome.viewportHeight;
    if (route.paneHeightHint() > 0) return route.paneHeightHint();
    return metrics.windowRect.height;
  }

  sessionLayout(
    chrome: ReadingChromeState,
    route: ReaderPageLayoutRoute,
    metrics: ReaderWindowMetricsSnapshot,
  ): ReaderReadingLayoutSnapshot {
    const width = this.sessionViewportWidth(chrome, route, metrics);
    const height = this.sessionViewportHeight(chrome, route, metrics);
    return this.readingLayout(
      width,
      height,
      metrics,
      route.expandedLayout(),
      chrome.readerSettingsSnapshot,
      chrome.appearanceSnapshot.pageMarginOffset ?? 0,
      (): number => 24,
      (): UIContext => route.uiContext(),
      (): string => chrome.pageChromeClockText,
    );
  }

  progressLayout(chrome: ReadingChromeState, route: ReaderPageLayoutRoute,
    metrics: ReaderWindowMetricsSnapshot): CoreReadingLayout {
    const layout = this.sessionLayout(chrome, route, metrics);
    const appearance = chrome.appearanceSnapshot;
    return createCoreReadingLayout(layout.viewportWidth, layout.viewportHeight, appearance.fontSize, appearance.lineHeightMultiplier);
  }

  sessionPaginationLayoutSignature(
    chrome: ReadingChromeState,
    route: ReaderPageLayoutRoute,
    metrics: ReaderWindowMetricsSnapshot,
  ): string {
    const layout = this.sessionLayout(chrome, route, metrics);
    const appearance = chrome.appearanceSnapshot;
    const punctuationOverflow = this.nativePunctuationAvailable &&
      this.bodyTextHorizontalGeometry(layout, appearance.fontSize, route.uiContext()).punctuationOverflow;
    return createNativeReadingPaginationLayoutSignature(layout, appearance, punctuationOverflow) +
      `|rightPaperMargin=${this.rightPaperMargin(layout)}`;
  }

  chapterKey(render: ReadingRenderState, route: ReaderPageGeometryRoute, metrics: ReaderWindowMetricsSnapshot,
    chapterIndex: number, contentVersion: string): ReadingPaginationKey {
    const key: ReadingPaginationKey = { sourceId: route.sourceId(), bookId: route.bookId(), chapterIndex,
      layoutSignature: this.sessionPaginationLayoutSignature(render.chrome, route, metrics), contentVersion };
    render.published.chapterKeys.set(chapterIndex, key);
    return key;
  }

  existingChapterKey(render: ReadingRenderState, route: ReaderPageLayoutRoute, metrics: ReaderWindowMetricsSnapshot,
    chapterIndex: number): ReadingPaginationKey | undefined {
    const key = render.published.chapterKeys.get(chapterIndex);
    if (key === undefined) return undefined;
    return key.layoutSignature === this.sessionPaginationLayoutSignature(render.chrome, route, metrics) ? key : undefined;
  }

  readingLayout(width: number, height: number, metrics: ReaderWindowMetricsSnapshot, expanded: boolean,
    settings: ReaderSettingsSnapshot, margin: number, measureFooter: () => number,
    getUIContext: () => UIContext, clockText: () => string): ReaderReadingLayoutSnapshot {
    const cutout = settings.extendIntoCutout;
    const hideStatusBar = settings.hideStatusBar === true;
    const hideNavigationBar = settings.hideNavigationBar === true;
    const paged = settings.navigationMode === 'paged';
    const wide = settings.widePageLayout ?? 'spread';
    const cache = this.readingLayoutCache;
    if (cache !== undefined && cache.width === width && cache.height === height &&
      cache.windowRevision === metrics.revision && cache.expanded === expanded &&
      cache.cutout === cutout && cache.hideStatusBar === hideStatusBar &&
      cache.hideNavigationBar === hideNavigationBar && cache.paged === paged &&
      cache.wide === wide && cache.margin === margin) {
      return cache.layout;
    }
    // Size the shared footer for accessible text once per layout. A session
    // changes only the occupants of this band, so pagination stays stable.
    const footerHeight = measureFooter();
    let layout = resolveReaderReadingLayout(width, height, expanded, metrics, cutout,
      undefined, 0, 0, wide, margin, footerHeight, hideNavigationBar);
    if (metrics.ready && layout.pageChromeTopRegionHeight > 0) {
      const context = getUIContext();
      const titleTrackHeight = readerPageTitleTrackHeight(context);
      const clock = measureReaderPageChromeText(clockText(), TYPE_READER_IMMERSIVE_TIME, layout, context);
      const informationHeight = Math.max(titleTrackHeight, clock.height);
      const statusOrigin = Math.max(0, metrics.statusBarRect.top);
      const cutoutBand = metrics.statusBarCutoutRect.height > 0 && metrics.statusBarCutoutRect.top > statusOrigin;
      if (cutoutBand) {
        const cutoutTop = metrics.statusBarCutoutRect.top;
        const cutoutHeight = metrics.statusBarCutoutRect.height;
        const centeredTop = Math.max(statusOrigin, cutoutTop + (cutoutHeight - informationHeight) / 2);
        const requiredBottom = Math.max(cutoutTop + cutoutHeight, centeredTop + informationHeight) - statusOrigin;
        if (requiredBottom > layout.pageChromeTopRegionHeight) {
          const requiredHeight = Math.max(0, requiredBottom - READER_PAGE_CHROME_TOP_ROW_PADDING_VP * 2);
          layout = resolveReaderReadingLayout(width, height, expanded, metrics, cutout,
            undefined, requiredHeight, 0, wide, margin, footerHeight, hideNavigationBar);
        }
      } else {
        const measuredInformationLane = informationHeight + READER_PAGE_CHROME_TOP_ROW_PADDING_VP * 2;
        if (measuredInformationLane > layout.pageChromeTopRegionHeight) {
          layout = resolveReaderReadingLayout(width, height, expanded, metrics, cutout,
            undefined, informationHeight, 0, wide, margin, footerHeight, hideNavigationBar);
        }
      }
    }
    // Reserve the resting ribbon tail plus breathing gap below the system status crop.
    // Pagination and every retained page share this settings-sensitive layout snapshot.
    layout.contentTop = Math.max(layout.contentTop,
      this.bookmarkRibbonPaperTop(layout, hideStatusBar) + READER_BOOKMARK_RIBBON_REST_EXPOSED_VP + READER_BOOKMARK_REST_CONTENT_GAP_VP);
    this.readingLayoutCache = {
      layout, width, height, windowRevision: metrics.revision, expanded,
      cutout, hideStatusBar, hideNavigationBar, paged, wide, margin,
    };
    return layout;
  }

  bookmarkRibbonX(cornerLayout: ReaderPageChromeLayoutSnapshot,
    readingLayout?: ReaderReadingLayoutSnapshot, hideStatusBar: boolean = true): number {
    if (!hideStatusBar && readingLayout !== undefined) {
      const visualLeft = Math.max(readingLayout.contentLeft, readingLayout.pageChromeVisualSafeLeft);
      const visualRight = Math.max(visualLeft, readingLayout.viewportWidth -
        Math.max(readingLayout.contentLeft, readingLayout.pageChromeVisualSafeRight));
      return Math.max(visualLeft, visualRight - READER_BOOKMARK_RIBBON_WIDTH);
    }
    return cornerLayout.topAccessoryX + Math.max(0, (cornerLayout.topAccessoryWidth - READER_BOOKMARK_RIBBON_WIDTH) / 2);
  }

  bookmarkPullPaperTop(layout: ReaderReadingLayoutSnapshot, hideStatusBar: boolean): number {
    return hideStatusBar ? layout.pageChromeVisualSafeTop : readerBookmarkFeedbackTopBoundary(layout);
  }

  bookmarkRibbonPaperTop(
    layout: ReaderReadingLayoutSnapshot,
    hideStatusBar: boolean,
    cornerLayout?: ReaderPageChromeLayoutSnapshot,
  ): number {
    if (!hideStatusBar) return readerBookmarkFeedbackTopBoundary(layout);
    return cornerLayout !== undefined
      ? Math.max(layout.pageChromeVisualSafeTop, cornerLayout.topAccessoryY)
      : layout.pageChromeVisualSafeTop;
  }

  bookmarkPullHintTopInset(
    layout: ReaderReadingLayoutSnapshot,
    hideStatusBar: boolean,
  ): number {
    if (!hideStatusBar) return 0;
    const metrics = layout.pageChromeStatusMetrics;
    const cutout = metrics?.statusBarCutoutRect;
    if (metrics?.ready !== true || cutout === undefined || cutout.width <= 0 || cutout.height <= 0) return 0;
    const overlapsCenter = cutout.left < layout.viewportWidth * 0.65 &&
      cutout.left + cutout.width > layout.viewportWidth * 0.35;
    if (!overlapsCenter) return 0;
    return Math.max(0, cutout.top + cutout.height - this.bookmarkPullPaperTop(layout, hideStatusBar));
  }

  bookmarkCornerLayout(layout: ReaderReadingLayoutSnapshot, context: UIContext,
    bookTitle: string, clockText: string, settings: ReaderSettingsSnapshot,
    batteryPercent: number = -1): ReaderPageChromeLayoutSnapshot {
    const topStyle = TYPE_READER_IMMERSIVE_TIME;
    const topTitleStyle = TYPE_READER_IMMERSIVE_TOP_TITLE;
    const titleTrackHeight = readerPageTitleTrackHeight(context);
    const hasBattery = readerPageChromeHasBattery(batteryPercent);
    const key = JSON.stringify([bookTitle, clockText, hasBattery, layout.viewportWidth,
      layout.viewportHeight, layout.contentTop, layout.contentLeft, layout.contentRight, layout.systemFontScale,
      layout.pageChromeVisualSafeTop, layout.pageChromeVisualSafeLeft, layout.pageChromeVisualSafeRight,
      layout.pageChromeTopRegionHeight, layout.pageChromeStatusMetrics?.revision,
      settings.hideStatusBar === true,
      settings.navigationMode,
      context.px2vp(1), context.fp2px(1), topStyle.fontFamily, topStyle.fontSizeFp,
      topStyle.fontWeight, topStyle.lineHeightFp, topStyle.letterSpacingFp,
      topTitleStyle.fontSizeFp, topTitleStyle.lineHeightFp]);
    if (key === this.bookmarkCornerLayoutCacheKey && this.bookmarkCornerLayoutCache !== undefined)
      return this.bookmarkCornerLayoutCache;
    const clock = measureReaderPageChromeText(clockText, topStyle, layout, context);
    const topEndSize = resolveReaderPageChromeTopEndSize(clockText, clock.width, clock.height, batteryPercent);
    const title = measureReaderPageChromeText(bookTitle, topTitleStyle, layout, context);
    const titleHeight = Math.max(title.height, titleTrackHeight);
    const result = resolveReaderPageChromeLayout(layout, new ReaderPageChromeMeasurements(
      title.width, titleHeight, topEndSize.width, topEndSize.height, 0, 0, 0, 0, false, 0, 0,
      READER_PAGE_CHROME_BOOKMARK_SIZE, READER_PAGE_CHROME_BOOKMARK_SIZE));
    const hint = measureReaderPageChromeText('松手移出书签', MESSAGE_META, layout, context);
    const hintHeight = hint.height;
    this.bookmarkHintX = Math.max(layout.contentLeft, layout.pageChromeVisualSafeLeft);
    this.bookmarkHintWidth = Math.max(0, layout.viewportWidth - this.bookmarkHintX -
      Math.max(layout.contentRight, layout.pageChromeVisualSafeRight));
    this.bookmarkHintHeight = hintHeight;
    this.bookmarkHintBodyTop = layout.contentTop;
    const hideStatusBar = settings.hideStatusBar === true;
    const hintTopFloor = Math.max(
      layout.pageChromeVisualSafeTop + layout.pageChromeTopRegionHeight,
      hideStatusBar ? result.topStartY + titleHeight : 0,
      hideStatusBar ? result.topEndY + topEndSize.height : 0,
      hideStatusBar ? result.topAccessoryY + result.topAccessoryHeight : 0,
    );
    const availableBand = layout.contentTop - READER_BOOKMARK_HINT_BODY_GAP_VP - hintTopFloor;
    this.bookmarkHintY = availableBand >= hintHeight ?
      hintTopFloor + (availableBand - hintHeight) / 2 :
      hintTopFloor;
    this.bookmarkCornerLayoutCacheKey = key;
    this.bookmarkCornerLayoutCache = result;
    return result;
  }

  bookmarkUnavailableHintFits(): boolean {
    return this.bookmarkHintWidth > 0 && this.bookmarkHintHeight > 0 &&
      this.bookmarkHintY + this.bookmarkHintHeight + READER_BOOKMARK_HINT_BODY_GAP_VP <= this.bookmarkHintBodyTop;
  }
}
