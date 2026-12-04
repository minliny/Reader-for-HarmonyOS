import { mangaDirectoryDisplay, type MangaDirectoryDisplayProjection } from '../../../ui/patterns/MangaDirectoryDisplay';
import { mangaDirectoryDownloadStatusText, mangaDirectoryDownloadStatusWidth } from '../../../ui/patterns/MangaDirectoryState';
import { mangaDirectoryNodePlacements, mangaDirectorySameNodeRun, type MangaDirectoryNodePlacement } from '../../../ui/patterns/MangaDirectoryLayout';
import type { ReaderDirectoryNavigationNode, ReaderDirectoryNavigationReady } from '../application/ReaderDirectoryNavigation';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryViewportAnchor } from '../presentation/ReaderDirectoryViewport';
import type { ReaderDirectoryLoadedPage, ReaderDirectoryNavigationDataSource, ReaderDirectoryNavigationItem } from './ReaderDirectoryNavigationDataSource';

export interface MangaGridProjectionVisual {
  readonly downloadGridWidth: number;
  readonly groupPaddingX: number;
  readonly namedPaddingX: number;
  readonly childPaddingLeft: number;
  readonly gridGap: number;
  readonly gridRunMargin: number;
  readonly gridBorder: number;
  readonly groupMinHeight: number;
  readonly groupPaddingY: number;
  readonly groupLineHeight: number;
  readonly namedMinHeight: number;
  readonly namedPaddingY: number;
  readonly namedLineHeight: number;
  readonly gridHeight: number;
}

export interface MangaGridProjectionState {
  layoutSignature: string;
  projectionRevision: number;
  gridSpans: Map<number, number>;
  layoutByNode: Map<string, MangaDirectoryNodePlacement>;
  layoutPageRefs: Map<number, ReaderDirectoryNavigationNode[]>;
  optionsRevision: number;
  optionsPrefix: number;
  optionsTail: number;
}

export interface MangaNodeAccessibilityInput {
  readonly item: ReaderDirectoryNavigationItem;
  readonly context: boolean;
  readonly quickDisplay: boolean;
  readonly isCurrent: boolean;
  readonly chapter: LocalReadingTocEntry | undefined;
  readonly downloadable: boolean;
  readonly title: string;
  readonly contextTitle: string;
  readonly statusText: string;
}

export type MangaNodeDisplayCache = WeakMap<ReaderDirectoryNavigationNode, MangaDirectoryDisplayProjection>;

export function createMangaNodeDisplayCache(): MangaNodeDisplayCache {
  return new WeakMap();
}

export function resetMangaGridProjectionState(state: MangaGridProjectionState): void {
  state.layoutByNode.clear();
  state.gridSpans.clear();
  state.layoutPageRefs.clear();
  state.layoutSignature = '';
}

export function createMangaGridProjectionState(): MangaGridProjectionState {
  return {
    layoutSignature: '',
    projectionRevision: 0,
    gridSpans: new Map<number, number>(),
    layoutByNode: new Map<string, MangaDirectoryNodePlacement>(),
    layoutPageRefs: new Map<number, ReaderDirectoryNavigationNode[]>(),
    optionsRevision: -1,
    optionsPrefix: -1,
    optionsTail: -1,
  };
}

export function mangaGridPlacementForNode(
  state: MangaGridProjectionState,
  nodeId: string,
): MangaDirectoryNodePlacement | undefined {
  return state.layoutByNode.get(nodeId);
}

export function resolveMangaCellColumns(placement: MangaDirectoryNodePlacement | undefined): number {
  return placement?.columns ?? 1;
}

export function resolveMangaFirstGridRun(placement: MangaDirectoryNodePlacement | undefined): boolean {
  if (placement === undefined || placement.kind === 'row') return false;
  return placement.startIndex === 0;
}

export function resolveMangaGridIrregularIndexes(state: MangaGridProjectionState, prefix: number, tail: number): number[] {
  const irregularIndexes = Array.from(state.gridSpans.keys()).map((index: number): number => index + prefix);
  if (prefix === 1) {
    irregularIndexes.unshift(0);
    irregularIndexes.push(tail);
  }
  return irregularIndexes;
}

export function resolveMangaGridSpanAt(state: MangaGridProjectionState, index: number, prefix: number, tail: number): number {
  return prefix === 1 && (index === 0 || index === tail) ? 12 : (state.gridSpans.get(index - prefix) ?? 12);
}

export function resolveMangaCellLabelNumber(
  placement: MangaDirectoryNodePlacement | undefined,
  ordinal: number,
  fallback: string,
): string {
  return placement?.labels[ordinal]?.numberText ?? fallback;
}

export function isMangaCellParts(placement: MangaDirectoryNodePlacement | undefined): boolean {
  return placement?.kind === 'parts';
}

export function resolveMangaCellPartText(placement: MangaDirectoryNodePlacement | undefined, ordinal: number): string {
  return placement?.labels[ordinal]?.part ?? '';
}

export function isMangaGridRowPlacement(placement: MangaDirectoryNodePlacement | undefined): boolean {
  return placement?.kind === 'row';
}

export function resolveMangaDisplayProjection(
  cache: MangaNodeDisplayCache,
  node: ReaderDirectoryNavigationNode,
): MangaDirectoryDisplayProjection {
  const existing = cache.get(node);
  if (existing !== undefined) return existing;
  const projection = mangaDirectoryDisplay(node);
  cache.set(node, projection);
  return projection;
}

export function resolveMangaContextTitle(
  current: ReaderDirectoryNavigationNode,
  dataSource: ReaderDirectoryNavigationDataSource,
  titleOf: (node: ReaderDirectoryNavigationNode) => string,
): string {
  if (current.contextTitle?.trim().length) return current.contextTitle;
  const titles: string[] = [];
  const seen: Set<string> = new Set<string>([current.nodeId]);
  let parentId = current.parentId;
  let depth = current.depth;
  for (let steps = 0; steps < 64 && parentId !== undefined && !seen.has(parentId); steps += 1) {
    seen.add(parentId);
    const parent = dataSource.loadedItemById(parentId)?.node;
    if (parent === undefined || parent.depth < 1 || parent.depth >= depth) {
      if (titles.length === 0 && current.parentTitle !== undefined) titles.unshift(current.parentTitle);
      break;
    }
    titles.unshift(titleOf(parent));
    depth = parent.depth;
    parentId = parent.parentId;
  }
  return titles.join(' / ');
}

export function formatMangaStatusText(
  projection: MangaDirectoryDisplayProjection,
  chapter: LocalReadingTocEntry | undefined,
  downloadable: boolean,
): string {
  return [projection.statusText, mangaDirectoryDownloadStatusText(chapter?.downloadState, downloadable)]
    .filter((text: string): boolean => text.length > 0).join(' · ');
}

export function computeMangaAccessoryWidth(
  chapterDownloadEnabled: boolean,
  downloadGridWidth: number,
  chapter: LocalReadingTocEntry | undefined,
  downloadable: boolean,
  fontScale: number,
): number {
  return (chapterDownloadEnabled ? downloadGridWidth : 0) +
    mangaDirectoryDownloadStatusWidth(chapter?.downloadState, downloadable, fontScale);
}

export function formatMangaRowAccessibility(input: MangaNodeAccessibilityInput): string {
  if (input.item.node === undefined) return '目录加载中';
  const node = input.item.node;
  const path = input.context || input.quickDisplay ? input.contextTitle : '';
  const state = node.kind === 'group' ? `，分组，${node.expanded ? '已展开' : '已折叠'}` :
    node.kind === 'disabled' ? '，暂不可读' : '，打开章节';
  return `${path ? `${path}，` : ''}${input.title}${state}${input.isCurrent ? '，正在读' : ''}` +
    `${input.statusText ? `，${input.statusText}` : ''}${input.chapter?.downloadState === 'completed' && input.downloadable ? '，已下载' : ''}`;
}

export function formatTextRowAccessibility(node: ReaderDirectoryNavigationNode, currentAncestorNodeId: string | undefined): string {
  const depth = Math.max(1, node.depth);
  if (node.kind === 'disabled') return `${node.title}，目标不可用`;
  if (node.kind === 'group') {
    return `${node.nodeId === currentAncestorNodeId ? '当前章在此组，' : ''}第${depth}级分组：${node.title}，${node.expanded ? '已展开' : '已折叠'}`;
  }
  return `${node.nodeId === currentAncestorNodeId ? '当前章在此标题下，' : ''}第${depth}级，打开${node.title}`;
}

export function mangaLoadedRunsOps(
  residentPages: ReaderDirectoryLoadedPage[],
  displayNode: (node: ReaderDirectoryNavigationNode) => ReaderDirectoryNavigationNode,
): ReaderDirectoryLoadedPage[] {
  const resident = residentPages.slice().sort((left: ReaderDirectoryLoadedPage,
    right: ReaderDirectoryLoadedPage): number => left.offset - right.offset);
  const runs: ReaderDirectoryLoadedPage[] = [];
  for (const page of resident) {
    const previous = runs[runs.length - 1];
    const mapped = page.nodes.map((node: ReaderDirectoryNavigationNode): ReaderDirectoryNavigationNode => displayNode(node));
    if (previous !== undefined && previous.offset + previous.nodes.length === page.offset) {
      previous.nodes = previous.nodes.concat(mapped);
    } else {
      runs.push({ offset: page.offset, nodes: mapped });
    }
  }
  return runs;
}

export function updateMangaGridProjection(
  state: MangaGridProjectionState,
  resident: ReaderDirectoryLoadedPage[],
  viewId: string,
  visibleTotal: number,
  generation: number,
  rowPresentationRevision: number,
  windowMetricsRevision: number,
  contentWidth: number,
  fontScale: number,
  narrow: boolean,
  mangaSearchActive: boolean,
  chapterDownloadEnabled: boolean,
  displayNode: (node: ReaderDirectoryNavigationNode) => ReaderDirectoryNavigationNode,
  accessoryWidthOf: (node: ReaderDirectoryNavigationNode) => number,
): void {
  const signature = JSON.stringify([
    viewId, generation, rowPresentationRevision, windowMetricsRevision,
    contentWidth, fontScale, narrow, mangaSearchActive, chapterDownloadEnabled,
    resident.map((page: ReaderDirectoryLoadedPage): string => `${page.offset}:${page.nodes.length}`).sort(),
  ]);
  const samePages = resident.length === state.layoutPageRefs.size &&
    resident.every((page: ReaderDirectoryLoadedPage): boolean => state.layoutPageRefs.get(page.offset) === page.nodes);
  if (signature === state.layoutSignature && samePages) return;
  state.layoutSignature = signature;
  state.projectionRevision += 1;
  state.gridSpans.clear();
  state.layoutByNode.clear();
  state.layoutPageRefs.clear();
  for (const page of resident) state.layoutPageRefs.set(page.offset, page.nodes);
  const pages = mangaLoadedRunsOps(resident, displayNode);
  if (rowPresentationRevision >= 0) {
    for (const page of pages) {
      const placements = mangaDirectoryNodePlacements(
        page.nodes, narrow, page.offset, fontScale, contentWidth,
        accessoryWidthOf, mangaSearchActive ? 'search' : '',
      );
      placements.forEach((placement: MangaDirectoryNodePlacement, ordinal: number): void => {
        const node = page.nodes[ordinal];
        if (node !== undefined) state.layoutByNode.set(node.nodeId, placement);
        const position = page.offset + ordinal;
        const column = position - placement.startIndex;
        const span = placement.kind === 'row' ? 12 :
          (column === placement.rowLength - 1 ? placement.columns - column : 1) * (12 / placement.columns);
        state.gridSpans.set(position, span);
      });
    }
  }
  if (visibleTotal === 0) state.gridSpans.set(0, 12);
}

export function resolveMangaCellTop(
  placement: MangaDirectoryNodePlacement | undefined,
  dataSource: ReaderDirectoryNavigationDataSource,
  gridRunMargin: number,
): number {
  if (placement === undefined) return 0;
  const previous = dataSource.loadedNode(placement.startIndex - 1);
  const first = placement.nodes[0];
  return previous === undefined || first === undefined || !mangaDirectorySameNodeRun(previous, first) ? gridRunMargin : 0;
}

export function resolveMangaCellBottom(
  placement: MangaDirectoryNodePlacement | undefined,
  dataSource: ReaderDirectoryNavigationDataSource,
  gridRunMargin: number,
  gridGap: number,
): number {
  if (placement === undefined) return gridGap;
  const next = dataSource.loadedNode(placement.startIndex + placement.rowLength);
  const last = placement.nodes[placement.rowLength - 1];
  return next === undefined || last === undefined || !mangaDirectorySameNodeRun(last, next) ? gridRunMargin : gridGap;
}

export interface DirectoryPositionPlanSpec {
  readonly viewId: string;
  readonly index: number;
  readonly rowFraction: number;
  readonly leadingInsetProgress?: number;
  readonly alignKind: 'start' | 'center';
  readonly currentInset?: number;
  readonly smooth?: boolean;
  readonly startAtCatalogTop?: boolean;
}

export function resolveDirectoryPositionPlan(
  adoptingView: boolean,
  mangaDisplay: boolean,
  mangaQuickDisplay: boolean,
  nativeHeaderCount: number,
  view: ReaderDirectoryNavigationReady,
  anchor: ReaderDirectoryViewportAnchor | undefined,
): DirectoryPositionPlanSpec | undefined {
  if (adoptingView && mangaDisplay && view.startAtCatalogTop) {
    return { viewId: view.viewId, index: 0, rowFraction: 0, alignKind: 'start', startAtCatalogTop: true };
  }
  if (view.locateCurrent && view.currentVisibleIndex !== undefined) {
    return {
      viewId: view.viewId,
      index: view.currentVisibleIndex,
      rowFraction: 0,
      alignKind: mangaDisplay && view.currentDisplayCentered !== true ? 'start' : 'center',
      currentInset: mangaDisplay ? (view.currentDisplayInset ?? 12) : undefined,
      smooth: mangaDisplay && view.currentDisplaySmooth === true,
    };
  }
  if (anchor !== undefined && anchor.navigationRevision === view.navigationRevision) {
    const index = view.anchorVisibleIndex ?? (anchor.viewId === view.viewId ? anchor.visibleIndex : undefined);
    if (index !== undefined && index < view.visibleTotal) {
      return {
        viewId: view.viewId,
        index,
        rowFraction: anchor.rowFraction,
        leadingInsetProgress: anchor.leadingInsetProgress,
        alignKind: 'start',
      };
    }
  }
  if (view.currentVisibleIndex !== undefined) {
    return {
      viewId: view.viewId,
      index: view.currentVisibleIndex,
      rowFraction: 0,
      alignKind: mangaDisplay ? 'start' : 'center',
      currentInset: mangaDisplay ? (view.currentDisplayInset ?? 50) : undefined,
      smooth: false,
    };
  }
  if (mangaDisplay && nativeHeaderCount === 1) return undefined;
  if (view.visibleTotal > 0) {
    return {
      viewId: view.viewId,
      index: 0,
      rowFraction: 0,
      alignKind: 'start',
      startAtCatalogTop: mangaDisplay && !mangaQuickDisplay,
    };
  }
  return undefined;
}

export function resolvePositionStartExtraOffset(
  mangaDisplay: boolean,
  mangaQuickDisplay: boolean,
  nativeHeaderCount: number,
  mangaViewportHeight: number,
  mangaVisibleTopInset: number,
  contentStartOffset: number,
  rowHeight: number,
  planIndex: number,
  planCurrentInset: number | undefined,
  planLeadingInsetProgress: number | undefined,
  planRowFraction: number,
): number {
  const startOffset = mangaDisplay && nativeHeaderCount === 0 ? contentStartOffset : 0;
  const visibleTop = mangaDisplay ? Math.max(0, mangaVisibleTopInset) : 0;
  const currentInset = mangaDisplay && nativeHeaderCount === 1 && mangaViewportHeight > 0 && planCurrentInset !== undefined
    ? Math.min(planCurrentInset, Math.max(0, mangaViewportHeight - visibleTop - rowHeight))
    : planCurrentInset;
  if (currentInset !== undefined) return startOffset - visibleTop - currentInset;
  if (startOffset > 0 && !mangaQuickDisplay && planIndex === 0 && planLeadingInsetProgress !== undefined) {
    return startOffset * planLeadingInsetProgress;
  }
  return startOffset + planRowFraction * rowHeight;
}

export function formatNavigationRowKey(mangaDisplay: boolean, item: ReaderDirectoryNavigationItem): string {
  if (mangaDisplay && item.node?.kind === 'group') {
    return `reader-navigation:${JSON.stringify([item.key, 'manga-group'])}`;
  }
  if (mangaDisplay) {
    return `reader-navigation:${JSON.stringify([item.key, item.node?.kind,
      item.node?.hasChildren === true ? item.node.expanded : null])}`;
  }
  return `reader-navigation:${JSON.stringify([item.key,
    item.node?.hasChildren === true ? item.node.expanded : null])}`;
}

export interface ChapterEntriesDiffResult {
  readonly next: Map<number, LocalReadingTocEntry>;
  readonly changed: Set<number>;
}

export function collectChapterEntriesDiff(
  loadedPages: ReaderDirectoryLoadedPage[],
  previous: Map<number, LocalReadingTocEntry>,
  chapterAt: (index: number) => LocalReadingTocEntry | undefined,
  sameData: (a: LocalReadingTocEntry[], b: LocalReadingTocEntry[]) => boolean,
): ChapterEntriesDiffResult {
  const next = new Map<number, LocalReadingTocEntry>();
  const changed = new Set<number>();
  for (const page of loadedPages) {
    for (const node of page.nodes) {
      const index = node.chapterIndex;
      if (index === undefined || next.has(index)) continue;
      const chapter = chapterAt(index);
      const earlier = previous.get(index);
      if (chapter !== undefined) next.set(index, chapter);
      if (chapter === undefined || earlier === undefined) {
        if (chapter !== earlier) changed.add(index);
      } else if (chapter !== earlier && !sameData([earlier], [chapter])) {
        changed.add(index);
      }
    }
  }
  return { next, changed };
}

export function isDownloadStateVisualAllowed(
  chapterDownloadEnabled: boolean,
  chapterDownloadActionsEnabled: boolean,
  node: ReaderDirectoryNavigationNode,
  chapter: LocalReadingTocEntry | undefined,
): boolean {
  if (!chapterDownloadEnabled || node.kind !== 'target' || node.chapterIndex === undefined) return false;
  return chapter !== undefined && chapter.navigable !== false &&
    (chapterDownloadActionsEnabled && chapter.downloadState !== 'unknown' ||
      chapter.downloadState === 'missing' || chapter.downloadState === 'cached' ||
      chapter.downloadState === 'failed' || chapter.downloadState === 'cancelled');
}
