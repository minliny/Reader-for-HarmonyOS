import { FrameCallback } from '@kit.ArkUI';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { MeasureOptions } from '@ohos.measure';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { bookIntroText } from '../../../app/library/BookIntroText';
import { readerActionIcon } from '../../../ui/foundation/ReaderActionIconResources';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR, READER_FONT_NOTO_SANS_SC_UI_BOLD } from '../../../ui/foundation/ReaderFontFamilies';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_PRIMARY_ACTION,
  TYPE_APP_SEGMENT_LABEL,
  TYPE_BOOK_DETAIL_SUMMARY,
  TYPE_CARD_SECTION_HEADING,
} from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { DetailHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import {
  ReaderWindowMetricsSnapshot,
  readerStableInteractiveSafeBottom,
  readerStableInteractiveSafeTop,
} from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderFrameStyle, readerFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { resolveReaderPageChromeFrameStyle } from '../../../ui/layout/ReaderPageChromeFrame';
import {
  ReaderPageGeometry,
  ReaderPageGeometryInput,
  applyReaderPageChromeFooter,
  resolveReaderPageGeometry,
} from '../../../ui/layout/ReaderPageGeometry';
import { ReaderMeasurementStore } from '../../../ui/layout/ReaderMeasurements';
import {
  SurfaceHorizontalFrame,
  SurfaceWidthSpec,
  resolveHorizontalFrame,
} from '../../../ui/layout/SurfaceHorizontalGeometry';
import { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerCanShareOriginal, type RetainedShareFile } from '../application/ReaderShareActions';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';

export const DETAIL_INFO_WIDTH = 228;
export const DETAIL_COLUMN_GAP = 16;
export const DETAIL_DOCK_HEIGHT = 68;
export const DETAIL_DOCK_BOTTOM_GAP = 12;
export const DETAIL_DOCK_CONTENT_GAP = 24;
export const DETAIL_SUMMARY_PADDING = 12;
export const DETAIL_SUMMARY_BORDER = 1;

export type DetailDirectoryFocusContext = 'detail' | 'directory' | 'inactive';

export class DetailDirectoryFocusFrame extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}

export interface DetailMangaSummaryVisual {
  readonly sectionFontWeight: number;
  readonly sectionFontSize: number;
  readonly sectionLineHeight: number;
  readonly bodyFontWeight: number;
  readonly introBodyFontSize: number;
  readonly introBodyLineHeight: number;
  readonly introBodyTop: number;
  readonly sectionActionGap: number;
  readonly sectionActionFontSize: number;
  readonly sectionActionLineHeight: number;
  readonly sectionActionIcon: number;
  readonly sectionActionHeight: number;
  readonly introExpandTop: number;
  readonly introMarginTop: number;
  readonly inkColor: string;
  readonly mutedColor: string;
  readonly accentColor: string;
}

export interface DetailMangaGeometrySpec {
  readonly paperColor: string;
  readonly contentTop: number;
  readonly headerHeight: number;
  readonly scaledHeaderHeight: number;
  readonly contentWidthMax: number;
  readonly contentPaddingX: number;
  readonly headerInsetX: number;
  readonly detailDockHeight: number;
  readonly detailDockPadding: number;
  readonly detailDockGap: number;
  readonly detailSecondaryWidth: number;
  readonly detailDockBottom: number;
  readonly detailDockClearance: number;
  readonly detailDockInset: number;
  readonly detailPrimaryFontSize: number;
  readonly detailPrimaryLineHeight: number;
  readonly detailSecondaryFontSize: number;
  readonly detailSecondaryLineHeight: number;
  readonly groupFontWeight: number;
  readonly introBodyFontSize: number;
  readonly introBodyLineHeight: number;
  readonly bodyFontWeight: number;
  readonly disabledOpacity: number;
}

export const DEFAULT_DETAIL_MANGA_GEOMETRY_SPEC: DetailMangaGeometrySpec = {
  paperColor: '#FFFFFF',
  contentTop: 0,
  headerHeight: 44,
  scaledHeaderHeight: 44,
  contentWidthMax: 720,
  contentPaddingX: 16,
  headerInsetX: 16,
  detailDockHeight: 68,
  detailDockPadding: 9,
  detailDockGap: 12,
  detailSecondaryWidth: 94,
  detailDockBottom: 12,
  detailDockClearance: 24,
  detailDockInset: 16,
  detailPrimaryFontSize: 16,
  detailPrimaryLineHeight: 22,
  detailSecondaryFontSize: 14,
  detailSecondaryLineHeight: 20,
  groupFontWeight: 600,
  introBodyFontSize: 14,
  introBodyLineHeight: 22,
  bodyFontWeight: 400,
  disabledOpacity: 0.45,
};

export interface DetailMenuActionsInput {
  readonly scheme: string;
  readonly book: ReadingBookDetail;
  readonly sourceSwitchEnabled: boolean;
  readonly downloadsEnabled: boolean;
  readonly groupEnabled: boolean;
  readonly inBookshelf: boolean;
  readonly removing: boolean;
  readonly bookAvailable: boolean;
  readonly shareAvailable: boolean;
  readonly retainedShareFile: RetainedShareFile | undefined;
}

export function buildDetailMenuActions(input: DetailMenuActionsInput): ReaderMenuActionView[] {
  const scheme = input.scheme;
  const actions: ReaderMenuActionView[] = [
    new ReaderMenuActionView('source', '更换书源', input.sourceSwitchEnabled && !input.removing,
      readerActionIcon('source', scheme), '更换书源', '',
      input.book.sourceId === 'local' ? '本地书籍不支持换源' : '', '', 'default', true),
    new ReaderMenuActionView('downloads', '缓存与下载', input.downloadsEnabled && !input.removing,
      readerActionIcon('download', scheme), '缓存与下载', '', '', '', 'default', true),
    new ReaderMenuActionView('group', '编辑书籍分组', input.groupEnabled && !input.removing,
      readerActionIcon('folder', scheme), '编辑书籍分组', '',
      !input.inBookshelf ? '加入书架后可分组' : '', '', 'default', true),
  ];
  if (input.book.contentKind !== 'manga' && input.bookAvailable) {
    const shareEnabled = input.shareAvailable;
    actions.push(
      new ReaderMenuActionView('share-book', '分享书籍信息', shareEnabled,
        readerActionIcon('more', scheme), '分享书籍信息'),
      new ReaderMenuActionView('share-copy', '复制书籍信息', shareEnabled,
        readerActionIcon('check', scheme), '复制书籍信息'),
    );
    if (input.retainedShareFile !== undefined && readerCanShareOriginal(input.book)) {
      actions.push(
        new ReaderMenuActionView('share-file', '分享原文件', shareEnabled,
          readerActionIcon('import', scheme), '分享原文件'),
        new ReaderMenuActionView('share-save', '保存原书', shareEnabled,
          readerActionIcon('storage', scheme), '保存原书'),
      );
    }
  }
  return actions;
}

export interface DetailFrameStyleInput {
  readonly isManga: boolean;
  readonly appThemeScheme: string;
  readonly navigationAppearance: ReaderNavigationPreferences;
  readonly headerScrolled: boolean;
  readonly nativeHeaderTopSafeInset: number;
  readonly mangaPaperColor: string;
}

export function buildDetailFrameStyle(input: DetailFrameStyleInput): ReaderFrameStyle {
  const pageBackground = input.isManga ? input.mangaPaperColor :
    readerAppColor('TOK_PAPER', input.appThemeScheme);
  const nativeEdgeTop = !input.isManga && isReaderNativeChromeStyle(input.navigationAppearance);
  if (nativeEdgeTop) {
    return resolveReaderPageChromeFrameStyle({
      appThemeScheme: input.appThemeScheme,
      navigationPreferences: input.navigationAppearance,
      backgroundColor: pageBackground,
      floatingHeader: true,
      embeddedWide: false,
      scrolled: input.headerScrolled,
      topSafeInset: input.nativeHeaderTopSafeInset,
      edgeToEdgeNativeTop: true,
      alignment: 'top',
      footerBackground: pageBackground,
    });
  }
  return readerFrameStyle({
    backgroundColor: pageBackground,
    alignment: 'top',
    safeArea: 'none',
    headerBackground: pageBackground,
    headerTransparent: true,
    footerBackground: pageBackground,
  });
}

export function computeDetailDockFrame(
  isManga: boolean,
  content: SurfaceHorizontalFrame,
  liveWidth: number,
  safeLeft: number,
  safeRight: number,
  mangaSpec: DetailMangaGeometrySpec,
): SurfaceHorizontalFrame {
  if (!isManga) {
    const inset = Math.min(TOK_SPACE_SM, content.width / 2);
    return new SurfaceHorizontalFrame(content.left + inset, content.right + inset, content.width - 2 * inset);
  }
  return resolveHorizontalFrame(liveWidth, safeLeft, safeRight,
    new SurfaceWidthSpec(mangaSpec.contentWidthMax - 2 * (mangaSpec.detailDockInset - mangaSpec.contentPaddingX),
      mangaSpec.detailDockInset, mangaSpec.detailDockInset, 'center'));
}

export interface DetailRestingDockHeightInput {
  readonly isManga: boolean;
  readonly wideDetail: boolean;
  readonly detailKindConfirmed: boolean;
  readonly mangaFontsReady: boolean;
  readonly nativeFloatingDock: boolean;
  readonly dockPadding: number;
  readonly dockGap: number;
  readonly dockSecondaryWidth: number;
  readonly dockWidth: number;
  readonly readingActionLabel: string;
  readonly shelfActionLabel: string;
  readonly context: UIContext;
  readonly mangaSpec: DetailMangaGeometrySpec;
}

export function computeDetailRestingDockHeight(input: DetailRestingDockHeightInput): number {
  const manga = input.isManga;
  const baseline = manga ? input.mangaSpec.detailDockHeight : DETAIL_DOCK_HEIGHT;
  if (input.wideDetail || !input.detailKindConfirmed || (manga && !input.mangaFontsReady)) return 0;
  const border = input.nativeFloatingDock ? 0 : 1;
  const chrome = (input.dockPadding + border) * 2;
  const primaryWidth = Math.max(1, input.dockWidth - chrome - input.dockGap - input.dockSecondaryWidth - (manga ? 32 : 0));
  const secondaryWidth = Math.max(1, input.dockSecondaryWidth - (manga ? 12 : 0) - 2);
  try {
    const measure = input.context.getMeasureUtils();
    // Match the footer's actual type recipes at its resolved content width.
    const primary = measure.measureTextSize({
      textContent: input.readingActionLabel,
      constraintWidth: `${primaryWidth}vp`,
      fontFamily: manga ? READER_FONT_NOTO_SANS_SC_UI_BOLD : TYPE_APP_PRIMARY_ACTION.fontFamily,
      fontSize: manga ? input.mangaSpec.detailPrimaryFontSize : TYPE_CARD_SECTION_HEADING.fontSizeFp,
      fontWeight: manga ? input.mangaSpec.groupFontWeight : TYPE_APP_PRIMARY_ACTION.fontWeight,
      lineHeight: manga ? input.mangaSpec.detailPrimaryLineHeight : undefined,
    });
    const secondary = measure.measureTextSize({
      textContent: input.shelfActionLabel,
      constraintWidth: `${secondaryWidth}vp`,
      fontFamily: TYPE_APP_SEGMENT_LABEL.fontFamily,
      fontWeight: TYPE_APP_SEGMENT_LABEL.fontWeight,
      fontSize: manga ? input.mangaSpec.detailSecondaryFontSize : TYPE_APP_SEGMENT_LABEL.fontSizeFp,
      lineHeight: manga ? input.mangaSpec.detailSecondaryLineHeight : undefined,
    });
    const textHeight = input.context.px2vp(Math.max(Number(primary.height), Number(secondary.height)));
    return Number.isFinite(textHeight) ? Math.max(baseline, Math.max(44, textHeight) + chrome) : baseline;
  } catch (_) {
    return baseline;
  }
}

export interface DetailGeometryComputeInput {
  readonly metrics: ReaderWindowMetricsSnapshot;
  readonly isManga: boolean;
  readonly liveWidth: number;
  readonly viewportHeight: number;
  readonly safeLeft: number;
  readonly safeRight: number;
  readonly measurementRevision: number;
  readonly navigationAppearance: ReaderNavigationPreferences;
  readonly headerTopSafeInset: number;
  readonly headerSpec: DetailHeaderSpec;
  readonly measurements: ReaderMeasurementStore;
  readonly measurementKey: number;
  readonly footerMeasurementKey: number;
  readonly wideDetail: boolean;
  readonly dockContentGap: number;
  readonly restingDockHeight: (dockWidth: number) => number;
  readonly mangaSpec: DetailMangaGeometrySpec;
}

export function computeDetailPageGeometry(params: DetailGeometryComputeInput): ReaderPageGeometry {
  const input = new ReaderPageGeometryInput(params.metrics);
  input.viewportWidth = params.liveWidth;
  input.viewportHeight = params.viewportHeight;
  input.measurementRevision = params.measurementRevision;
  const nativeEdgeTop = !params.isManga && isReaderNativeChromeStyle(params.navigationAppearance);
  const stableSafeTop = nativeEdgeTop && params.headerTopSafeInset >= 0 ?
    params.headerTopSafeInset : readerStableInteractiveSafeTop(params.metrics);
  input.headerTop = nativeEdgeTop ? 0 : params.headerSpec.headerTop(stableSafeTop);
  const minimumHeaderHeight = (params.isManga ? params.mangaSpec.scaledHeaderHeight : params.headerSpec.barHeight) +
    (nativeEdgeTop ? stableSafeTop : 0);
  input.headerHeight = Math.max(minimumHeaderHeight, params.measurements.readForGeneration('detail:header', params.measurementKey, minimumHeaderHeight));
  input.headerInsetLeft = nativeEdgeTop ? 0 : Math.max(14, params.safeLeft);
  input.headerInsetRight = nativeEdgeTop ? 0 : Math.max(14, params.safeRight);
  input.contentGap = params.isManga ? params.mangaSpec.contentTop - params.mangaSpec.headerHeight - params.headerSpec.topGap : params.headerSpec.contentGap;
  input.contentUnderlap = 0;
  input.contentMaxWidth = params.isManga ? params.mangaSpec.contentWidthMax : TOK_CONTENT_MAX_W_TABLET;
  input.contentHorizontalPadding = 16;
  const dock = computeDetailDockFrame(params.isManga, resolveReaderPageGeometry(input).content.frame,
    params.liveWidth, params.safeLeft, params.safeRight, params.mangaSpec);
  const restingDockHeight = params.restingDockHeight(dock.width);
  input.footerSafeBottom = readerStableInteractiveSafeBottom(params.metrics) +
    (params.isManga ? params.mangaSpec.detailDockBottom : DETAIL_DOCK_BOTTOM_GAP);
  const footerHeight = restingDockHeight > 0 ?
    params.measurements.readForGeneration('detail:dock', params.footerMeasurementKey, restingDockHeight) : 0;
  input.footerInsetLeft = dock.left;
  input.footerInsetRight = dock.right;
  applyReaderPageChromeFooter(input, 'floating', footerHeight, params.dockContentGap);
  if (params.wideDetail) {
    input.contentEndInset = readerStableInteractiveSafeBottom(params.metrics) + 16;
  }
  const geometry = resolveReaderPageGeometry(input);
  if (params.isManga) {
    const expansion = params.mangaSpec.contentPaddingX - params.mangaSpec.headerInsetX;
    geometry.header.insetLeft = Math.max(0, geometry.content.frame.left - expansion);
    geometry.header.insetRight = Math.max(0, geometry.content.frame.right - expansion);
  }
  return geometry;
}

export interface DetailIntroMeasureInput {
  readonly book: ReadingBookDetail;
  readonly contentWidth: number;
  readonly introMeasuredWidth: number;
  readonly mangaFontScale: number;
  readonly mangaFontGeneration: number;
  readonly previousSignature: string;
  readonly mangaSpec: DetailMangaGeometrySpec;
  readonly context: UIContext;
}

export interface DetailIntroMeasurePreparation {
  readonly status: 'unchanged' | 'unavailable' | 'empty' | 'ready';
  readonly signature: string;
  readonly overflow: boolean;
}

export function measureDetailIntro(input: DetailIntroMeasureInput): DetailIntroMeasurePreparation {
  const text = bookIntroText(input.book.intro);
  const manga = input.book.contentKind === 'manga';
  const initialWidth = input.contentWidth - 2 * (DETAIL_SUMMARY_PADDING + DETAIL_SUMMARY_BORDER);
  const width = input.introMeasuredWidth > 0 ? input.introMeasuredWidth : Math.max(0, initialWidth);
  const fontFamily = manga ? READER_FONT_NOTO_SANS_SC_UI_REGULAR : TYPE_BOOK_DETAIL_SUMMARY.fontFamily;
  const fontSize = manga ? input.mangaSpec.introBodyFontSize : TYPE_BOOK_DETAIL_SUMMARY.fontSizeFp;
  const lineHeight = manga ? input.mangaSpec.introBodyLineHeight : TYPE_BOOK_DETAIL_SUMMARY.lineHeightFp as number;
  const fontWeight = manga ? input.mangaSpec.bodyFontWeight : TYPE_BOOK_DETAIL_SUMMARY.fontWeight;
  const foldedLines = manga ? 3 : 4;
  let vpUnit: number;
  let fpUnit: number;
  try {
    vpUnit = input.context.px2vp(1);
    fpUnit = input.context.fp2px(1);
  } catch (_) {
    return { status: 'unavailable', signature: '', overflow: false };
  }
  const signature = JSON.stringify([input.book.sourceId, input.book.bookId, text, width,
    input.mangaFontScale, fontFamily, fontSize, lineHeight, fontWeight, foldedLines, vpUnit, fpUnit, input.mangaFontGeneration]);
  if (signature === input.previousSignature) {
    return { status: 'unchanged', signature, overflow: false };
  }
  if (text.length === 0) {
    return { status: 'empty', signature, overflow: false };
  }
  const options: MeasureOptions = {
    textContent: text,
    constraintWidth: `${width}vp`,
    fontFamily,
    fontSize: `${fontSize}fp`,
    lineHeight: `${lineHeight}fp`,
    fontWeight,
    wordBreak: WordBreak.BREAK_WORD,
    overflow: TextOverflow.Ellipsis,
    maxLines: 10000,
  };
  try {
    const measure = input.context.getMeasureUtils();
    const full = Number(measure.measureTextSize(options).height);
    options.maxLines = foldedLines;
    const folded = Number(measure.measureTextSize(options).height);
    if (!Number.isFinite(full) || !Number.isFinite(folded) || full <= 0 || folded <= 0) {
      throw new Error('DETAIL_INTRO_MEASURE_INVALID');
    }
    return { status: 'ready', signature, overflow: full > folded + .5 };
  } catch (_) {
    hilog.warn(0xD003210, 'Reader', 'Detail synopsis platform measurement unavailable');
    return { status: 'unavailable', signature: '', overflow: false };
  }
}

export function detailBookIsAvailable(sourceId: string, inBookshelf: boolean): boolean {
  return sourceId !== 'local' || inBookshelf;
}

export function detailReadingActionText(book: ReadingBookDetail, inBookshelf: boolean): string {
  if (!detailBookIsAvailable(book.sourceId, inBookshelf)) return '请重新导入';
  if (book.contentKind === 'manga') return book.mangaPosition === undefined ? '开始阅读' : '继续阅读';
  return inBookshelf ? '继续阅读' : '开始阅读';
}

export function detailChapterCountText(toc: LocalReadingTocEntry[], isManga: boolean): string {
  const count = toc.filter((entry: LocalReadingTocEntry): boolean =>
    isManga ? entry.navigable === true : entry.navigable !== false).length;
  return `${count} ${isManga ? '话' : '章'}`;
}

export function detailChapterPreviewKey(admissionIdentity: string, entry: LocalReadingTocEntry | undefined): string {
  if (entry === undefined) return '';
  return JSON.stringify([admissionIdentity, entry.index, entry.title, entry.displayTitle, entry.level, entry.navigable]);
}

export function detailChapterEmptyText(loadingMessage: string, readingEnabled: boolean, readingBlockedReason: string): string {
  return loadingMessage.trim() || (!readingEnabled ? readingBlockedReason.trim() : '') || '暂无章节信息';
}
