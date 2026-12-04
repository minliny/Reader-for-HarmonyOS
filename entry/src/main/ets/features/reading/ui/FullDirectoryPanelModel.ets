import { DIRECTORY_TOOL_SIZE, readerFullDirectoryHeights, readerDirectoryToolbarBudget, type ReaderFullDirectoryHeights } from '../presentation/ReaderFullDirectoryBudget';
import { projectReaderDirectoryEntries } from '../presentation/ReaderDirectoryProjection';
import {
  projectReaderBookmarkRows,
  readerBookmarkLoadState,
  type ReaderBookIdentity,
  type ReaderBookmarkRowModel,
} from '../presentation/ReaderBookmarkProjection';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { mangaDirectoryContextEntries } from '../../../ui/patterns/MangaDirectoryState';
import { mangaDirectoryPresentation } from '../../../common/MangaDirectoryPresentation';
import { readerReadableFontScale, readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerCompactSearchHeight } from '../../../ui/foundation/ReaderSearchControlGeometry';
import { TYPE_READER_DIRECTORY_COLLAPSE, TYPE_READER_DIRECTORY_TAB, TYPE_SEARCH_DIRECTORY_INPUT } from '../../../ui/foundation/ReaderTypography';
import { TOK_SPACE_CONTROL_INLINE, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { BOOKMARK_ROW_HEIGHT } from './ReaderBookmarkRow';
import { sampleReaderControlBookmark } from './ReaderControlBookmarkGeometry';
import {
  readerControlDirectoryTargetRow,
  readerControlNearestBookmarkRow,
  readerControlUniformListViewport,
  type ReaderControlBookmarkPosition,
  type ReaderControlDirectoryPosition,
  type ReaderControlListViewport,
} from './ReaderControlListPositioning';

export interface FullDirectoryBaseGeometrySpec {
  readonly embeddedInControl: boolean;
  readonly standaloneCatalog: boolean;
  readonly detailPage: boolean;
  readonly expandedLayout: boolean;
  readonly activeTab: string;
  readonly motionProgress: number;
  readonly motionDirectionIncreasing: boolean;
  readonly panelWidthOverride: number;
  readonly panelHeightOverride: number;
  readonly controlQuickContentWidth: number;
  readonly controlFullContentWidth: number;
  readonly controlQuickContentHeight: number;
  readonly controlFullContentHeight: number;
  readonly quickListWidth: number;
  readonly fullListWidth: number;
  readonly quickListHeight: number;
  readonly fullListHeight: number;
  readonly systemFontScale: number;
  readonly standaloneFooterHeight: number;
  readonly motionStableDirectoryRowHeight: number;
  readonly motionStableDirectoryViewportHeight: number;
  readonly motionStableDirectoryPaddingX: number;
  readonly motionStableBookmarkRowHeight: number;
  readonly motionStableBookmarkViewportWidth: number;
  readonly motionStableBookmarkViewportHeight: number;
  readonly motionStableBookmarkPaddingX: number;
}

export interface FullDirectoryMeasuredGeometrySpec extends FullDirectoryBaseGeometrySpec {
  readonly toolbarInputMinWidth: number;
  readonly standaloneBookmarkRowHeight?: number;
}

export interface FullDirectoryGeometrySpec extends FullDirectoryMeasuredGeometrySpec {
  readonly standaloneShort: boolean;
}

export interface FullDirectoryMotionState {
  motionStableDirectoryRowHeight: number;
  motionStableDirectoryViewportHeight: number;
  motionStableDirectoryPaddingX: number;
  motionStableBookmarkRowHeight: number;
  motionStableBookmarkViewportWidth: number;
  motionStableBookmarkViewportHeight: number;
  motionStableBookmarkPaddingX: number;
  bookmarkMotionDirection: number;
  previousMotionProgress: number;
  motionDirectionIncreasing: boolean;
  previousRowHeight: number;
}

export interface FullDirectoryProjectionResult {
  readonly mangaContextSource: LocalReadingTocEntry[] | undefined;
  readonly mangaContextEntries: LocalReadingTocEntry[];
  readonly projectedEntries: LocalReadingTocEntry[];
  readonly projectedBookmarks: ReaderBookmarkRowModel[];
  readonly bookmarkTabLoading: boolean;
  readonly projectedByIndex: Map<number, LocalReadingTocEntry>;
}

export function createFullDirectoryMotionState(defaultBookmarkRowHeight: number): FullDirectoryMotionState {
  return {
    motionStableDirectoryRowHeight: 44,
    motionStableDirectoryViewportHeight: 141,
    motionStableDirectoryPaddingX: 16,
    motionStableBookmarkRowHeight: defaultBookmarkRowHeight,
    motionStableBookmarkViewportWidth: 0,
    motionStableBookmarkViewportHeight: 0,
    motionStableBookmarkPaddingX: 10,
    bookmarkMotionDirection: 0,
    previousMotionProgress: 0,
    motionDirectionIncreasing: true,
    previousRowHeight: 40,
  };
}

export function clampControlProgress(motionProgress: number): number {
  return Number.isFinite(motionProgress) ? Math.max(0, Math.min(1, motionProgress)) : 1;
}

export function lerpControlValue(quick: number, full: number, progress: number): number {
  const p = clampControlProgress(progress);
  return quick + (full - quick) * p;
}

export function directoryFontScale(systemFontScale: number): number {
  return readerReadableFontScale(systemFontScale);
}

export function computePanelWidth(spec: FullDirectoryBaseGeometrySpec): number {
  if (spec.panelWidthOverride > 0) return spec.panelWidthOverride;
  const p = clampControlProgress(spec.motionProgress);
  return spec.embeddedInControl ? lerpControlValue(286, 338, p) : (spec.expandedLayout ? 720 : 364);
}

export function computeInnerWidth(spec: FullDirectoryBaseGeometrySpec): number {
  const pw = computePanelWidth(spec);
  if (spec.embeddedInControl || spec.detailPage) return pw;
  return Math.max(0, pw - 26);
}

export function computePanelHeight(spec: FullDirectoryBaseGeometrySpec): number {
  if (spec.panelHeightOverride >= 0) return spec.panelHeightOverride;
  const p = clampControlProgress(spec.motionProgress);
  return spec.embeddedInControl ? lerpControlValue(190, 666, p) : (spec.expandedLayout ? 852 : 736);
}

export function computePanelHeaderHeight(fontScale: number): number {
  return readerScaledControlHeight(30, 20, fontScale);
}

export function computeCollapseHeight(fontScale: number): number {
  return readerScaledControlHeight(26, TYPE_READER_DIRECTORY_COLLAPSE.lineHeightFp as number, fontScale);
}

export function computeTabHeight(embeddedInControl: boolean, fontScale: number): number {
  return readerScaledControlHeight(embeddedInControl ? 36 : 44, TYPE_READER_DIRECTORY_TAB.lineHeightFp as number, fontScale);
}

export function computeQueryHeight(fontScale: number): number {
  return readerCompactSearchHeight(DIRECTORY_TOOL_SIZE, TYPE_SEARCH_DIRECTORY_INPUT.lineHeightFp as number, fontScale);
}

export function computeSearchControlsHeight(spec: FullDirectoryMeasuredGeometrySpec): number {
  const fontScale = directoryFontScale(spec.systemFontScale);
  const catalog = spec.standaloneCatalog && !spec.embeddedInControl && spec.activeTab === 'directory';
  return readerDirectoryToolbarBudget(
    computeInnerWidth(spec),
    spec.activeTab === 'directory',
    computeQueryHeight(fontScale),
    spec.toolbarInputMinWidth,
    0,
    catalog,
  ).height + (spec.embeddedInControl ? 0 : 1);
}

export function computeDirectoryHeights(spec: FullDirectoryMeasuredGeometrySpec): ReaderFullDirectoryHeights {
  const fontScale = directoryFontScale(spec.systemFontScale);
  const heights = readerFullDirectoryHeights(computePanelHeight(spec));
  const headerGrowth = computePanelHeaderHeight(fontScale) - 30;
  const queryGrowth = computeSearchControlsHeight(spec) - (spec.embeddedInControl ? 52 : 51);
  const tabGrowth = (computeTabHeight(spec.embeddedInControl, fontScale) + 6) - 42;
  return {
    panel: heights.panel,
    content: heights.content,
    body: Math.max(0, heights.body - headerGrowth),
    chapterList: Math.max(0, heights.chapterList - headerGrowth - queryGrowth - tabGrowth - spec.standaloneFooterHeight + 48),
    bookmarkList: Math.max(0, heights.bookmarkList - headerGrowth - queryGrowth - tabGrowth),
  };
}

export function computeStandaloneAvailableHeight(spec: FullDirectoryGeometrySpec): number {
  const ph = computePanelHeight(spec);
  if (spec.detailPage) return ph;
  return Math.max(0, spec.standaloneShort ? ph - 12 : computeDirectoryHeights(spec).content);
}

export function computeStandaloneEditorNaturalHeight(spec: FullDirectoryMeasuredGeometrySpec): number {
  const fontScale = directoryFontScale(spec.systemFontScale);
  const headerHeight = spec.detailPage ? 0 : computePanelHeaderHeight(fontScale) + TOK_SPACE_XS;
  const tabStripHeight = spec.detailPage ? 0 : computeTabHeight(spec.embeddedInControl, fontScale) + 6;
  return headerHeight + tabStripHeight + computeSearchControlsHeight(spec) + 2;
}

export function computeDirectoryRowHeight(spec: FullDirectoryBaseGeometrySpec): number {
  const base = spec.detailPage ? 48 : 44;
  return readerScaledControlHeight(base, 20, directoryFontScale(spec.systemFontScale));
}

export function computeStandaloneShort(spec: FullDirectoryMeasuredGeometrySpec): boolean {
  if (spec.embeddedInControl) return false;
  if (spec.detailPage) {
    const needed = spec.activeTab === 'bookmarks'
      ? computeListRowHeight(spec, 'bookmarks')
      : computeDirectoryRowHeight(spec) + spec.standaloneFooterHeight;
    return computePanelHeight(spec) - computeStandaloneEditorNaturalHeight(spec) < needed;
  }
  const heights = computeDirectoryHeights(spec);
  return spec.activeTab === 'bookmarks'
    ? heights.bookmarkList < computeListRowHeight(spec, 'bookmarks')
    : heights.chapterList < computeDirectoryRowHeight(spec);
}

export function resolveFullDirectoryGeometrySpec(
  base: FullDirectoryBaseGeometrySpec,
  toolbarInputMinWidth: number,
  standaloneBookmarkRowHeight?: number,
): FullDirectoryGeometrySpec {
  const measured: FullDirectoryMeasuredGeometrySpec = {
    embeddedInControl: base.embeddedInControl,
    standaloneCatalog: base.standaloneCatalog,
    detailPage: base.detailPage,
    expandedLayout: base.expandedLayout,
    activeTab: base.activeTab,
    motionProgress: base.motionProgress,
    motionDirectionIncreasing: base.motionDirectionIncreasing,
    panelWidthOverride: base.panelWidthOverride,
    panelHeightOverride: base.panelHeightOverride,
    controlQuickContentWidth: base.controlQuickContentWidth,
    controlFullContentWidth: base.controlFullContentWidth,
    controlQuickContentHeight: base.controlQuickContentHeight,
    controlFullContentHeight: base.controlFullContentHeight,
    quickListWidth: base.quickListWidth,
    fullListWidth: base.fullListWidth,
    quickListHeight: base.quickListHeight,
    fullListHeight: base.fullListHeight,
    systemFontScale: base.systemFontScale,
    standaloneFooterHeight: base.standaloneFooterHeight,
    motionStableDirectoryRowHeight: base.motionStableDirectoryRowHeight,
    motionStableDirectoryViewportHeight: base.motionStableDirectoryViewportHeight,
    motionStableDirectoryPaddingX: base.motionStableDirectoryPaddingX,
    motionStableBookmarkRowHeight: base.motionStableBookmarkRowHeight,
    motionStableBookmarkViewportWidth: base.motionStableBookmarkViewportWidth,
    motionStableBookmarkViewportHeight: base.motionStableBookmarkViewportHeight,
    motionStableBookmarkPaddingX: base.motionStableBookmarkPaddingX,
    toolbarInputMinWidth,
    standaloneBookmarkRowHeight,
  };
  return {
    embeddedInControl: measured.embeddedInControl,
    standaloneCatalog: measured.standaloneCatalog,
    detailPage: measured.detailPage,
    expandedLayout: measured.expandedLayout,
    activeTab: measured.activeTab,
    motionProgress: measured.motionProgress,
    motionDirectionIncreasing: measured.motionDirectionIncreasing,
    panelWidthOverride: measured.panelWidthOverride,
    panelHeightOverride: measured.panelHeightOverride,
    controlQuickContentWidth: measured.controlQuickContentWidth,
    controlFullContentWidth: measured.controlFullContentWidth,
    controlQuickContentHeight: measured.controlQuickContentHeight,
    controlFullContentHeight: measured.controlFullContentHeight,
    quickListWidth: measured.quickListWidth,
    fullListWidth: measured.fullListWidth,
    quickListHeight: measured.quickListHeight,
    fullListHeight: measured.fullListHeight,
    systemFontScale: measured.systemFontScale,
    standaloneFooterHeight: measured.standaloneFooterHeight,
    motionStableDirectoryRowHeight: measured.motionStableDirectoryRowHeight,
    motionStableDirectoryViewportHeight: measured.motionStableDirectoryViewportHeight,
    motionStableDirectoryPaddingX: measured.motionStableDirectoryPaddingX,
    motionStableBookmarkRowHeight: measured.motionStableBookmarkRowHeight,
    motionStableBookmarkViewportWidth: measured.motionStableBookmarkViewportWidth,
    motionStableBookmarkViewportHeight: measured.motionStableBookmarkViewportHeight,
    motionStableBookmarkPaddingX: measured.motionStableBookmarkPaddingX,
    toolbarInputMinWidth: measured.toolbarInputMinWidth,
    standaloneBookmarkRowHeight: measured.standaloneBookmarkRowHeight,
    standaloneShort: computeStandaloneShort(measured),
  };
}

export function computeStandaloneEditorHeight(spec: FullDirectoryGeometrySpec): number {
  const minimumRowHeight = spec.detailPage && spec.activeTab === 'bookmarks'
    ? computeListRowHeight(spec, 'bookmarks')
    : computeDirectoryRowHeight(spec);
  const available = computeStandaloneAvailableHeight(spec);
  const natural = computeStandaloneEditorNaturalHeight(spec);
  if (!spec.standaloneShort) return Math.min(available, natural);
  const flowFooter = spec.standaloneCatalog && spec.standaloneShort;
  const editorMinimum = Math.min(44, flowFooter ? available / 2 : available);
  const listMinimum = flowFooter ? Math.min(available / 2, minimumRowHeight) : minimumRowHeight;
  return Math.min(natural, Math.max(editorMinimum, available - listMinimum));
}

export function computeChapterListHeight(spec: FullDirectoryGeometrySpec): number {
  const p = clampControlProgress(spec.motionProgress);
  if (spec.standaloneShort) return Math.max(0, computeStandaloneAvailableHeight(spec) - computeStandaloneEditorHeight(spec));
  if (spec.detailPage) return Math.max(0, computePanelHeight(spec) - computeStandaloneEditorHeight(spec) - spec.standaloneFooterHeight);
  if (spec.embeddedInControl) {
    const growth = (computeSearchControlsHeight(spec) - 52) * p;
    return Math.max(0, computePanelHeight(spec) - lerpControlValue(48, 99, p) - growth - 48 * p - 1);
  }
  return computeDirectoryHeights(spec).chapterList;
}

export function computeBookmarkListHeight(spec: FullDirectoryGeometrySpec): number {
  const p = clampControlProgress(spec.motionProgress);
  if (spec.standaloneShort) return Math.max(0, computeStandaloneAvailableHeight(spec) - computeStandaloneEditorHeight(spec));
  if (spec.detailPage) return Math.max(0, computePanelHeight(spec) - computeStandaloneEditorHeight(spec));
  if (spec.embeddedInControl) {
    const growth = (computeSearchControlsHeight(spec) - 52) * p;
    return Math.max(0, computePanelHeight(spec) - lerpControlValue(47, 99, p) - growth - 1);
  }
  return computeDirectoryHeights(spec).bookmarkList;
}

export function computeDirectoryPaddingXAt(embeddedInControl: boolean, progress: number): number {
  if (!embeddedInControl) return TOK_SPACE_CONTROL_INLINE;
  return progress >= 1 ? 10 : 16;
}

export function computeBookmarkPaddingXAt(embeddedInControl: boolean, progress: number): number {
  if (!embeddedInControl) return TOK_SPACE_CONTROL_INLINE;
  const p = clampControlProgress(progress);
  return 15 + (10 - 15) * p;
}

export function computeBookmarkRowWidth(spec: FullDirectoryBaseGeometrySpec): number {
  const p = clampControlProgress(spec.motionProgress);
  return Math.max(0, computeInnerWidth(spec) - 2 - 2 * (spec.embeddedInControl ? lerpControlValue(15, 10, p) : TOK_SPACE_CONTROL_INLINE));
}

export function computeBookmarkContentWidthAt(spec: FullDirectoryBaseGeometrySpec, progress: number): number {
  if (!spec.embeddedInControl) return computeInnerWidth(spec);
  const p = clampControlProgress(progress);
  const currentProgress = clampControlProgress(spec.motionProgress);
  const currentWidth = spec.panelWidthOverride > 0 ? spec.panelWidthOverride : lerpControlValue(286, 338, currentProgress);
  const quick = spec.controlQuickContentWidth > 0 ? spec.controlQuickContentWidth :
    (spec.panelWidthOverride > 0 ? currentWidth - 52 * currentProgress : 286);
  const full = spec.controlFullContentWidth > 0 ? spec.controlFullContentWidth :
    (spec.panelWidthOverride > 0 ? currentWidth + 52 * (1 - currentProgress) : 338);
  return Math.max(0, quick + (full - quick) * p);
}

export function computeBookmarkContentHeightAt(spec: FullDirectoryBaseGeometrySpec, progress: number): number {
  if (!spec.embeddedInControl) return computePanelHeight(spec);
  const p = clampControlProgress(progress);
  const currentProgress = clampControlProgress(spec.motionProgress);
  const quick = spec.controlQuickContentHeight > 0 ? spec.controlQuickContentHeight : 190;
  let full = spec.controlFullContentHeight;
  if (!(full > 0)) {
    const currentHeight = spec.panelHeightOverride > 0 ? spec.panelHeightOverride : (spec.expandedLayout ? 782 : 666);
    full = currentProgress > 0.0001 ? quick + (currentHeight - quick) / currentProgress : (spec.expandedLayout ? 782 : 666);
  }
  return Math.max(0, quick + (full - quick) * p);
}

export function computeBookmarkVisualRowWidthAt(spec: FullDirectoryBaseGeometrySpec, progress: number): number {
  const contentWidth = computeBookmarkContentWidthAt(spec, progress);
  const padding = spec.embeddedInControl ? computeBookmarkPaddingXAt(spec.embeddedInControl, progress) : TOK_SPACE_CONTROL_INLINE;
  return Math.max(0, contentWidth - 2 - 2 * padding);
}

export function computeBookmarkVisualRowHeight(spec: FullDirectoryBaseGeometrySpec, progress: number): number {
  return spec.embeddedInControl
    ? sampleReaderControlBookmark(progress, computeBookmarkVisualRowWidthAt(spec, progress)).card.height
    : BOOKMARK_ROW_HEIGHT;
}

export function computeBookmarkViewportHeightAt(spec: FullDirectoryBaseGeometrySpec, progress: number): number {
  if (!spec.embeddedInControl) return 0;
  const p = clampControlProgress(progress);
  return Math.max(0, computeBookmarkContentHeightAt(spec, p) - lerpControlValue(47, 99, p) - 1);
}

export function computeBookmarkBodyViewportHeight(spec: FullDirectoryGeometrySpec): number {
  if (!spec.embeddedInControl) return computeBookmarkListHeight(spec);
  const p = clampControlProgress(spec.motionProgress);
  const growth = (computeSearchControlsHeight(spec) - 52) * p;
  return Math.max(0, computeBookmarkContentHeightAt(spec, p) - lerpControlValue(47, 99, p) - growth - 1);
}

export function computeListRowHeight(spec: FullDirectoryMeasuredGeometrySpec, tab: string): number {
  if (tab !== 'bookmarks') return computeDirectoryRowHeight(spec);
  return spec.embeddedInControl
    ? sampleReaderControlBookmark(clampControlProgress(spec.motionProgress), computeBookmarkRowWidth(spec)).card.height
    : spec.standaloneBookmarkRowHeight ?? BOOKMARK_ROW_HEIGHT;
}

export function rebuildFullDirectoryProjectionOps(
  admittedEntries: LocalReadingTocEntry[],
  previousMangaContextSource: LocalReadingTocEntry[] | undefined,
  previousMangaContextEntries: LocalReadingTocEntry[],
  mangaSearch: boolean,
  tab: string,
  ascending: boolean,
  query: string,
  bookmarkIdentity: ReaderBookIdentity | undefined,
): FullDirectoryProjectionResult {
  let mangaContextSource = previousMangaContextSource;
  let mangaContextEntries = previousMangaContextEntries;
  if (mangaSearch && mangaContextSource !== admittedEntries) {
    mangaContextSource = admittedEntries;
    mangaContextEntries = mangaDirectoryContextEntries(admittedEntries, mangaDirectoryPresentation(admittedEntries));
  }
  const sourceEntries = mangaSearch ? mangaContextEntries : admittedEntries;
  const projectedByIndex = new Map<number, LocalReadingTocEntry>();
  if (tab === 'bookmarks') {
    return {
      mangaContextSource,
      mangaContextEntries,
      projectedEntries: [],
      projectedBookmarks: projectReaderBookmarkRows(sourceEntries, query, bookmarkIdentity),
      bookmarkTabLoading: readerBookmarkLoadState(sourceEntries) === 'loading',
      projectedByIndex,
    };
  }
  const projectedEntries = projectReaderDirectoryEntries(sourceEntries, query, ascending, mangaSearch);
  for (const entry of projectedEntries) projectedByIndex.set(entry.index, entry);
  return {
    mangaContextSource,
    mangaContextEntries,
    projectedEntries,
    projectedBookmarks: [],
    bookmarkTabLoading: false,
    projectedByIndex,
  };
}

export function buildOpenListViewport(
  tab: string,
  embeddedInControl: boolean,
  flowCatalogFooter: boolean,
  prefixHeight: number,
  footerHeight: number,
  rowHeight: number,
  viewportHeight: number,
  currentChapterOrdinal: number,
  ordinalByChapter: Map<number, number>,
  projectedEntries: LocalReadingTocEntry[],
  projectedBookmarks: ReaderBookmarkRowModel[],
): ReaderControlListViewport | undefined {
  const directoryRows: ReaderControlDirectoryPosition[] = [];
  const bookmarkRows: ReaderControlBookmarkPosition[] = [];
  if (tab === 'bookmarks') {
    for (const row of projectedBookmarks) {
      bookmarkRows.push({
        chapterOrdinal: ordinalByChapter.get(row.chapterIndex) ?? -1,
        chapterOffset: row.chapterOffset,
      });
    }
  } else {
    for (const row of projectedEntries) {
      directoryRows.push({ chapterOrdinal: ordinalByChapter.get(row.index) ?? -1 });
    }
  }
  const target = tab === 'bookmarks'
    ? readerControlNearestBookmarkRow(bookmarkRows, currentChapterOrdinal)
    : readerControlDirectoryTargetRow(directoryRows, currentChapterOrdinal);
  if (target === undefined) return undefined;
  const padding = embeddedInControl ? 0 : (tab === 'bookmarks' ? 4 : 5);
  return readerControlUniformListViewport({
    rowCount: tab === 'bookmarks' ? bookmarkRows.length : directoryRows.length,
    rowIndex: target,
    rowHeight,
    rowSpacing: 0,
    paddingTop: padding + prefixHeight,
    paddingBottom: padding + (tab === 'directory' && flowCatalogFooter ? footerHeight : 0),
    viewportHeight,
  });
}

export function formatDirectoryCurrentTitle(entry: LocalReadingTocEntry | undefined): string {
  if (entry === undefined) return '尚未开始阅读';
  return entry.title.trim().length > 0 && entry.title.trim() !== '第话' && entry.title.trim() !== '第 话'
    ? entry.title : `第${Math.max(1, entry.index + 1)}话`;
}

export interface FullDirectoryMotionTransitionResult {
  readonly shouldReturnEarly: boolean;
  readonly nextPreviousRowHeight: number;
  readonly rowHeightChanged: boolean;
  readonly rowHeight: number;
  readonly previousHeight: number;
}

export function applyFullDirectoryMotionState(
  motion: FullDirectoryMotionState,
  progress: number,
  embeddedInControl: boolean,
  positioningTab: string,
  spec: FullDirectoryGeometrySpec,
  directoryRowHeight: number,
  directoryViewportHeightAt: (p: number) => number,
  directoryPaddingXAt: (p: number) => number,
): FullDirectoryMotionTransitionResult {
  const previousProgress = motion.previousMotionProgress;
  const directionIncreasing = progress >= previousProgress;
  motion.motionDirectionIncreasing = directionIncreasing;
  motion.previousMotionProgress = progress;
  const rowHeight = computeListRowHeight(spec, positioningTab);
  const previousHeight = motion.previousRowHeight;
  const intermediate = progress > 0 && progress < 1;
  if (embeddedInControl && positioningTab === 'bookmarks' && intermediate) {
    const delta = progress - previousProgress;
    const direction = delta === 0 ? motion.bookmarkMotionDirection : (delta > 0 ? 1 : -1);
    if (direction !== 0 && direction !== motion.bookmarkMotionDirection) {
      motion.bookmarkMotionDirection = direction;
      const endpoint = direction > 0 ? 1 : 0;
      motion.motionStableBookmarkRowHeight = computeBookmarkVisualRowHeight(spec, endpoint);
      motion.motionStableBookmarkViewportWidth = Math.max(0, computeBookmarkContentWidthAt(spec, endpoint) - 2);
      motion.motionStableBookmarkViewportHeight = computeBookmarkViewportHeightAt(spec, endpoint);
      motion.motionStableBookmarkPaddingX = computeBookmarkPaddingXAt(embeddedInControl, endpoint);
    }
    return { shouldReturnEarly: true, nextPreviousRowHeight: previousHeight, rowHeightChanged: false, rowHeight, previousHeight };
  }
  if (embeddedInControl && positioningTab === 'directory' && intermediate) {
    motion.motionStableDirectoryViewportHeight = directoryViewportHeightAt(directionIncreasing ? 1 : 0);
    motion.motionStableDirectoryPaddingX = directoryPaddingXAt(directionIncreasing ? 1 : 0);
    return { shouldReturnEarly: true, nextPreviousRowHeight: previousHeight, rowHeightChanged: false, rowHeight, previousHeight };
  }
  motion.previousRowHeight = rowHeight;
  if (embeddedInControl && positioningTab === 'directory') {
    motion.motionStableDirectoryRowHeight = directoryRowHeight;
    motion.motionStableDirectoryPaddingX = directoryPaddingXAt(progress);
  }
  if (embeddedInControl && positioningTab === 'bookmarks') {
    motion.motionStableBookmarkRowHeight = computeBookmarkVisualRowHeight(spec, progress);
    motion.motionStableBookmarkViewportWidth = Math.max(0, computeBookmarkContentWidthAt(spec, progress) - 2);
    motion.motionStableBookmarkViewportHeight = computeBookmarkViewportHeightAt(spec, progress);
    motion.motionStableBookmarkPaddingX = computeBookmarkPaddingXAt(embeddedInControl, progress);
    motion.bookmarkMotionDirection = 0;
  }
  return {
    shouldReturnEarly: false,
    nextPreviousRowHeight: rowHeight,
    rowHeightChanged: previousHeight !== rowHeight,
    rowHeight,
    previousHeight,
  };
}
