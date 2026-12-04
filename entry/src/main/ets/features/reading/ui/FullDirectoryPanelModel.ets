import { DIRECTORY_TOOL_SIZE, readerFullDirectoryHeights, readerDirectoryToolbarBudget, type ReaderFullDirectoryHeights } from '../presentation/ReaderFullDirectoryBudget';
import type { ReaderBookmarkRowModel } from '../presentation/ReaderBookmarkProjection';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { readerReadableFontScale, readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerCompactSearchHeight } from '../../../ui/foundation/ReaderSearchControlGeometry';
import { TYPE_READER_DIRECTORY_COLLAPSE, TYPE_READER_DIRECTORY_TAB, TYPE_SEARCH_DIRECTORY_INPUT } from '../../../ui/foundation/ReaderTypography';
import { TOK_SPACE_CONTROL_INLINE, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { BOOKMARK_ROW_HEIGHT } from './ReaderBookmarkRow';
import {
  readerControlDirectoryTargetRow,
  readerControlNearestBookmarkRow,
  readerControlUniformListViewport,
  type ReaderControlBookmarkPosition,
  type ReaderControlDirectoryPosition,
  type ReaderControlListViewport,
} from './ReaderControlListPositioning';

export interface FullDirectoryBaseGeometrySpec {
  readonly detailPage: boolean;
  readonly expandedLayout: boolean;
  readonly activeTab: string;
  readonly panelWidthOverride: number;
  readonly panelHeightOverride: number;
  readonly systemFontScale: number;
  readonly standaloneFooterHeight: number;
}

export interface FullDirectoryMeasuredGeometrySpec extends FullDirectoryBaseGeometrySpec {
  readonly toolbarInputMinWidth: number;
  readonly standaloneBookmarkRowHeight?: number;
}

export interface FullDirectoryGeometrySpec extends FullDirectoryMeasuredGeometrySpec {
  readonly standaloneShort: boolean;
}

export function directoryFontScale(systemFontScale: number): number {
  return readerReadableFontScale(systemFontScale);
}

export function computePanelWidth(spec: FullDirectoryBaseGeometrySpec): number {
  if (spec.panelWidthOverride > 0) return spec.panelWidthOverride;
  return spec.expandedLayout ? 720 : 364;
}

export function computeInnerWidth(spec: FullDirectoryBaseGeometrySpec): number {
  const pw = computePanelWidth(spec);
  if (spec.detailPage) return pw;
  return Math.max(0, pw - 26);
}

export function computePanelHeight(spec: FullDirectoryBaseGeometrySpec): number {
  if (spec.panelHeightOverride >= 0) return spec.panelHeightOverride;
  return spec.expandedLayout ? 852 : 736;
}

export function computePanelHeaderHeight(fontScale: number): number {
  return readerScaledControlHeight(30, 20, fontScale);
}

export function computeCollapseHeight(fontScale: number): number {
  return readerScaledControlHeight(26, TYPE_READER_DIRECTORY_COLLAPSE.lineHeightFp as number, fontScale);
}

export function computeTabHeight(fontScale: number): number {
  return readerScaledControlHeight(44, TYPE_READER_DIRECTORY_TAB.lineHeightFp as number, fontScale);
}

export function computeQueryHeight(fontScale: number): number {
  return readerCompactSearchHeight(DIRECTORY_TOOL_SIZE, TYPE_SEARCH_DIRECTORY_INPUT.lineHeightFp as number, fontScale);
}

export function computeSearchControlsHeight(spec: FullDirectoryMeasuredGeometrySpec): number {
  const fontScale = directoryFontScale(spec.systemFontScale);
  const catalog = spec.activeTab === 'directory';
  return readerDirectoryToolbarBudget(
    computeInnerWidth(spec),
    spec.activeTab === 'directory',
    computeQueryHeight(fontScale),
    spec.toolbarInputMinWidth,
    0,
    catalog,
  ).height + 1;
}

export function computeDirectoryHeights(spec: FullDirectoryMeasuredGeometrySpec): ReaderFullDirectoryHeights {
  const fontScale = directoryFontScale(spec.systemFontScale);
  const heights = readerFullDirectoryHeights(computePanelHeight(spec));
  const headerGrowth = computePanelHeaderHeight(fontScale) - 30;
  const queryGrowth = computeSearchControlsHeight(spec) - 51;
  const tabGrowth = (computeTabHeight(fontScale) + 6) - 42;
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
  const tabStripHeight = spec.detailPage ? 0 : computeTabHeight(fontScale) + 6;
  return headerHeight + tabStripHeight + computeSearchControlsHeight(spec) + 2;
}

export function computeDirectoryRowHeight(spec: FullDirectoryBaseGeometrySpec): number {
  const base = spec.detailPage ? 48 : 44;
  return readerScaledControlHeight(base, 20, directoryFontScale(spec.systemFontScale));
}

export function computeStandaloneShort(spec: FullDirectoryMeasuredGeometrySpec): boolean {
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
    detailPage: base.detailPage,
    expandedLayout: base.expandedLayout,
    activeTab: base.activeTab,
    panelWidthOverride: base.panelWidthOverride,
    panelHeightOverride: base.panelHeightOverride,
    systemFontScale: base.systemFontScale,
    standaloneFooterHeight: base.standaloneFooterHeight,
    toolbarInputMinWidth,
    standaloneBookmarkRowHeight,
  };
  return {
    detailPage: measured.detailPage,
    expandedLayout: measured.expandedLayout,
    activeTab: measured.activeTab,
    panelWidthOverride: measured.panelWidthOverride,
    panelHeightOverride: measured.panelHeightOverride,
    systemFontScale: measured.systemFontScale,
    standaloneFooterHeight: measured.standaloneFooterHeight,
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
  const editorMinimum = Math.min(44, available / 2);
  const listMinimum = Math.min(available / 2, minimumRowHeight);
  return Math.min(natural, Math.max(editorMinimum, available - listMinimum));
}

export function computeChapterListHeight(spec: FullDirectoryGeometrySpec): number {
  if (spec.standaloneShort) return Math.max(0, computeStandaloneAvailableHeight(spec) - computeStandaloneEditorHeight(spec));
  if (spec.detailPage) return Math.max(0, computePanelHeight(spec) - computeStandaloneEditorHeight(spec) - spec.standaloneFooterHeight);
  return computeDirectoryHeights(spec).chapterList;
}

export function computeBookmarkListHeight(spec: FullDirectoryGeometrySpec): number {
  if (spec.standaloneShort) return Math.max(0, computeStandaloneAvailableHeight(spec) - computeStandaloneEditorHeight(spec));
  if (spec.detailPage) return Math.max(0, computePanelHeight(spec) - computeStandaloneEditorHeight(spec));
  return computeDirectoryHeights(spec).bookmarkList;
}

export function computeBookmarkRowWidth(spec: FullDirectoryBaseGeometrySpec): number {
  return Math.max(0, computeInnerWidth(spec) - 2 - 2 * TOK_SPACE_CONTROL_INLINE);
}

export function computeListRowHeight(spec: FullDirectoryMeasuredGeometrySpec, tab: string): number {
  if (tab !== 'bookmarks') return computeDirectoryRowHeight(spec);
  return spec.standaloneBookmarkRowHeight ?? BOOKMARK_ROW_HEIGHT;
}

export function buildOpenListViewport(
  tab: string,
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
  const padding = tab === 'bookmarks' ? 4 : 5;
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
