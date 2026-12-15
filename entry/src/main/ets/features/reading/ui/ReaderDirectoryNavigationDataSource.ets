import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerDirectoryNodeNeedsRebuild } from '../presentation/ReaderDirectoryProjection';
import { util } from '@kit.ArkTS';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { mangaDirectoryDisplay, type MangaDirectoryDisplayProjection } from '../../../ui/patterns/MangaDirectoryDisplay';
import { mangaDirectoryNodePlacements, mangaDirectorySameNodeRun, type MangaDirectoryNodePlacement } from '../../../ui/patterns/MangaDirectoryLayout';
import { mangaDirectoryDownloadStatusText, mangaDirectoryDownloadStatusWidth } from '../../../ui/patterns/MangaDirectoryState';
import { MANGA_DIRECTORY_VISUAL } from '../../../ui/patterns/MangaDirectoryVisual';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { ReaderBaseDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import {
  readerDirectoryScopeKey,
  registerReaderDirectoryStateReset,
  type ReaderDirectoryNavigationNode,
  type ReaderDirectoryNavigationPage,
  type ReaderDirectoryNavigationReady,
  type ReaderDirectoryViewportAnchor,
} from '../application/ReaderDirectoryNavigation';

export const DIRECTORY_PAGE_SIZE: number = 256;
const DIRECTORY_RETAINED_PAGES: number = 12;

// One platform LRU across Quick, Full, detail and their prepared windows.
const directoryPages: util.LRUCache<string, ReaderDirectoryNavigationNode[]> =
  new util.LRUCache<string, ReaderDirectoryNavigationNode[]>(DIRECTORY_RETAINED_PAGES);

export function clearReaderDirectoryPages(): void {
  directoryPages.clear();
}
registerReaderDirectoryStateReset(clearReaderDirectoryPages);

export function directoryPagePrefix(view: ReaderDirectoryNavigationReady): string {
  const identity = view.identity;
  const scope = identity !== undefined
    ? readerDirectoryScopeKey(identity.sourceId, identity.bookId)
    : (view.scopeKey ?? '');
  return `${JSON.stringify([
    scope,
    identity?.catalogRevision ?? '',
    identity?.structureRevision ?? '',
    view.navigationRevision,
    view.viewId,
    view.querySignature ?? '',
  ])}:`;
}

/** Prepared and motion-deferred pages consume the same global 12-page budget. */
export function cacheReaderDirectoryNavigationPage(
  view: ReaderDirectoryNavigationReady,
  offset: number,
  page: ReaderDirectoryNavigationPage,
): ReaderDirectoryNavigationPage {
  if (page.nodes.length > 0) directoryPages.put(`${directoryPagePrefix(view)}${offset}`, page.nodes);
  return { viewId: page.viewId, visibleTotal: page.visibleTotal, nextOffset: page.nextOffset, nodes: [] };
}

export function cachedDirectoryPage(
  view: ReaderDirectoryNavigationReady,
  offset: number,
): ReaderDirectoryNavigationPage | undefined {
  const nodes = directoryPages.get(`${directoryPagePrefix(view)}${offset}`);
  if (nodes === undefined) return undefined;
  return {
    viewId: view.viewId,
    visibleTotal: view.visibleTotal,
    nodes,
    nextOffset: offset + nodes.length < view.visibleTotal ? offset + nodes.length : undefined,
  };
}

class ReaderDirectoryPageWindow {
  private prefix: string = '';

  bind(view: ReaderDirectoryNavigationReady): void {
    this.prefix = directoryPagePrefix(view);
  }

  clear(): void {
    if (this.prefix.length === 0) return;
    for (const key of Array.from(directoryPages.keys())) {
      if (key.startsWith(this.prefix)) directoryPages.remove(key);
    }
    this.prefix = '';
  }

  get(offset: number): ReaderDirectoryNavigationNode[] | undefined {
    if (this.prefix.length === 0) return undefined;
    return directoryPages.get(`${this.prefix}${offset}`);
  }

  put(offset: number, nodes: ReaderDirectoryNavigationNode[]): void {
    if (this.prefix.length === 0) return;
    directoryPages.put(`${this.prefix}${offset}`, nodes);
  }

  keys(): number[] {
    if (this.prefix.length === 0) return [];
    return Array.from(directoryPages.keys()).filter((key: string): boolean => key.startsWith(this.prefix))
      .map((key: string): number => Number(key.substring(this.prefix.length)));
  }
}

export interface ReaderDirectoryNavigationItem {
  key: string;
  node?: ReaderDirectoryNavigationNode;
  index: number;
}

interface ReaderDirectoryResidentNodes {
  readonly keys: string[];
  readonly byKey: Map<string, ReaderDirectoryNavigationNode>;
}

export interface ReaderDirectoryNavigationPendingPage {
  offset: number;
  page: ReaderDirectoryNavigationPage;
}

export interface ReaderDirectoryLoadedPage {
  offset: number;
  nodes: ReaderDirectoryNavigationNode[];
}

export class ReaderDirectoryNavigationDataSource extends ReaderBaseDataSource<ReaderDirectoryNavigationItem> {
  private view: ReaderDirectoryNavigationReady | undefined = undefined;
  private pages: ReaderDirectoryPageWindow = new ReaderDirectoryPageWindow();
  private pending: Set<number> = new Set<number>();
  private failedOffsets: Set<number> = new Set<number>();
  /** Cache ownership and native publication are separate during motion. */
  private admittedPages: Set<number> = new Set<number>();
  private itemsById: Map<string, ReaderDirectoryNavigationItem> = new Map();
  private deferredChanges: Map<number, number[]> = new Map();
  private viewportFirst: number = 0;
  private viewportLast: number = 0;
  private viewportNoticeQueued: boolean = false;
  private load: (offset: number) => void;

  constructor(load: (offset: number) => void) {
    super();
    this.load = load;
  }

  /** Quick changes the containing chrome, never the authoritative Core view. */
  totalCount(): number { return this.view?.visibleTotal ?? 0; }
  containsIndex(index: number): boolean {
    return Number.isInteger(index) && index >= 0 && index < this.totalCount();
  }

  requestPage(index: number): void {
    if (!this.containsIndex(index)) return;
    const offset = Math.floor(index / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE;
    const cached = this.pages.get(offset);
    if (cached === undefined) this.admittedPages.delete(offset);
    if (this.admittedPages.has(offset) && cached !== undefined || this.pending.has(offset) || this.failedOffsets.has(offset)) return;
    this.pending.add(offset);
    this.load(offset);
  }

  private notifyCoreChanged(index: number): void {
    if (this.containsIndex(index)) this.notifyDiff([{ type: 'change', index }]);
  }

  currentView(): ReaderDirectoryNavigationReady | undefined { return this.view; }

  loadedNode(index: number): ReaderDirectoryNavigationNode | undefined {
    const offset = Math.floor(index / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE;
    const page = this.pages.get(offset);
    if (page === undefined) { this.admittedPages.delete(offset); return undefined; }
    return this.admittedPages.has(offset) ? page[index - offset] : undefined;
  }

  loadedPages(): ReaderDirectoryLoadedPage[] {
    const result: ReaderDirectoryLoadedPage[] = [];
    for (const offset of this.pages.keys()) {
      if (!this.admittedPages.has(offset)) continue;
      const nodes = this.pages.get(offset);
      if (nodes !== undefined) result.push({ offset, nodes });
    }
    return result;
  }

  loadedItemById(nodeId: string): ReaderDirectoryNavigationItem | undefined {
    const item = this.itemsById.get(nodeId);
    if (item === undefined) return undefined;
    const node = this.loadedNode(item.index);
    if (node?.nodeId === nodeId) return { key: item.key, index: item.index, node };
    this.itemsById.delete(nodeId);
    return undefined;
  }

  private indexPage(offset: number, nodes: ReaderDirectoryNavigationNode[]): void {
    nodes.forEach((node: ReaderDirectoryNavigationNode, index: number): void => {
      this.itemsById.set(node.nodeId, { key: node.nodeId, index: offset + index });
    });
  }

  setViewport(first: number, last: number): void {
    const changed = this.viewportFirst !== first || this.viewportLast !== last;
    this.viewportFirst = first;
    this.viewportLast = last;
    if (changed) {
      for (let index = Math.floor(first / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE; index <= last; index += DIRECTORY_PAGE_SIZE) {
        this.requestPage(index);
      }
    }
    if (this.viewportNoticeQueued || this.deferredChanges.size === 0) return;
    this.viewportNoticeQueued = true;
    setTimeout((): void => {
      this.viewportNoticeQueued = false;
      for (const entry of this.deferredChanges) {
        const offset = entry[0];
        if (!this.inViewport(offset)) continue;
        this.deferredChanges.delete(offset);
        for (const index of entry[1]) this.notifyCoreChanged(index);
      }
    }, 0);
  }

  inViewport(offset: number): boolean {
    return offset <= this.viewportLast && offset + DIRECTORY_PAGE_SIZE > this.viewportFirst;
  }

  getData(index: number): ReaderDirectoryNavigationItem {
    const node = this.loadedNode(index);
    if (node === undefined) this.requestPage(index);
    return { key: node?.nodeId ?? `loading:${index}`, node, index };
  }

  private residentOrderedNodes(): ReaderDirectoryResidentNodes | undefined {
    const total = this.totalCount();
    if (total <= 0) return undefined;
    const keys: string[] = [];
    const byKey = new Map<string, ReaderDirectoryNavigationNode>();
    for (let offset = 0; offset < total; offset += DIRECTORY_PAGE_SIZE) {
      if (!this.admittedPages.has(offset)) return undefined;
      const page = this.pages.get(offset);
      const expected = Math.min(DIRECTORY_PAGE_SIZE, total - offset);
      if (page === undefined || page.length < expected) return undefined;
      for (let i = 0; i < expected; i += 1) {
        const node = page[i];
        keys.push(node.nodeId);
        byKey.set(node.nodeId, node);
      }
    }
    return { keys, byKey };
  }

  clear(notify: boolean = true): void {
    this.view = undefined;
    this.pages.clear();
    this.pending.clear();
    this.failedOffsets.clear();
    this.itemsById.clear();
    this.admittedPages.clear();
    this.deferredChanges.clear();
    this.viewportFirst = 0;
    this.viewportLast = 0;
    if (notify) this.notifyReload();
  }

  replace(view: ReaderDirectoryNavigationReady): void {
    if (this.view !== undefined && directoryPagePrefix(this.view) === directoryPagePrefix(view)) return;
    const previousResident = this.residentOrderedNodes();
    this.itemsById.clear();
    this.deferredChanges.clear();
    this.view = view;
    this.pages.bind(view);
    this.pending.clear();
    this.failedOffsets.clear();
    if (view.nodes.length > 0) this.pages.put(0, view.nodes);
    for (const prepared of view.preparedPages ?? []) {
      if (prepared.offset <= 0 || prepared.page.viewId !== view.viewId ||
        prepared.page.visibleTotal !== view.visibleTotal) continue;
      if (prepared.page.nodes.length > 0) this.pages.put(prepared.offset, prepared.page.nodes);
    }
    this.admittedPages = new Set<number>(this.pages.keys());
    view.nodes = [];
    view.preparedPages = undefined;
    for (const offset of this.admittedPages) {
      const nodes = this.pages.get(offset);
      if (nodes !== undefined) this.indexPage(offset, nodes);
    }
    const nextResident = this.residentOrderedNodes();
    if (previousResident !== undefined && nextResident !== undefined) {
      const changedKeys = new Set<string>();
      for (const key of nextResident.keys) {
        const prevNode = previousResident.byKey.get(key);
        const nextNode = nextResident.byKey.get(key);
        if (prevNode !== undefined && nextNode !== undefined && readerDirectoryNodeNeedsRebuild(prevNode, nextNode)) {
          changedKeys.add(key);
        }
      }
      const ops = diffKeyedList(previousResident.keys, nextResident.keys, changedKeys);
      this.notifyDiff(ops);
      return;
    }
    this.notifyReload();
  }

  admit(offset: number, page: ReaderDirectoryNavigationPage): void {
    if (this.view === undefined || page.viewId !== this.view.viewId || page.visibleTotal !== this.view.visibleTotal) return;
    this.pending.delete(offset);
    if (page.nodes.length === 0) {
      const cached = this.pages.get(offset);
      if (cached === undefined) { this.load(offset); return; }
      page = { viewId: page.viewId, visibleTotal: page.visibleTotal, nextOffset: page.nextOffset, nodes: cached };
    }
    const previousPage = this.admittedPages.has(offset) ? this.pages.get(offset) : undefined;
    for (const old of previousPage ?? []) this.itemsById.delete(old.nodeId);
    if (page.nodes.length > 0) this.pages.put(offset, page.nodes);
    this.admittedPages.add(offset);
    this.indexPage(offset, page.nodes);
    const resident = this.pages.keys();
    for (const oldOffset of this.admittedPages) {
      if (resident.includes(oldOffset)) continue;
      this.admittedPages.delete(oldOffset);
      this.deferredChanges.delete(oldOffset);
      for (const entry of this.itemsById) {
        const item = entry[1];
        if (item.index >= oldOffset && item.index < oldOffset + DIRECTORY_PAGE_SIZE) this.itemsById.delete(entry[0]);
      }
    }
    const changed = this.deferredChanges.get(offset) ?? [];
    const needsNotification = new Set<number>(changed);
    page.nodes.forEach((node: ReaderDirectoryNavigationNode, index: number): void => {
      const previous = previousPage?.[index];
      if (previous !== undefined && previous.nodeId === node.nodeId && !readerDirectoryNodeNeedsRebuild(previous, node)) return;
      needsNotification.add(offset + index);
    });
    if (this.inViewport(offset)) {
      this.deferredChanges.delete(offset);
      for (const index of needsNotification) this.notifyCoreChanged(index);
    } else if (needsNotification.size > 0) this.deferredChanges.set(offset, Array.from(needsNotification));
  }

  failed(offset: number, blocked: boolean = false): void {
    this.pending.delete(offset);
    if (blocked) this.failedOffsets.add(offset);
  }

  hasFailure(): boolean { return this.failedOffsets.size > 0; }

  retryFailedPage(): void {
    const next = this.failedOffsets.values().next();
    if (next.done) return;
    this.failedOffsets.delete(next.value);
    this.requestPage(next.value);
  }

  changedChapters(chapters: Set<number>): void {
    if (chapters.size === 0) return;
    for (const offset of this.pages.keys()) {
      if (!this.admittedPages.has(offset)) continue;
      const page = this.pages.get(offset);
      page?.forEach((node: ReaderDirectoryNavigationNode, index: number): void => {
        if (node.chapterIndex === undefined || !chapters.has(node.chapterIndex)) return;
        this.notifyCoreChanged(offset + index);
      });
    }
  }
}

@Component
export struct ReaderDirectoryMangaEmptyState {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  @Prop scheme: string = 'day';
  @Prop actionEnabled: boolean = true;
  aboutToDisappear(): void { this.rowPress.cancel(); }
  @Prop viewId: string = '';
  @Prop searchActive: boolean = false;
  @Prop fontScale: number = 1;
  @Prop mutedColor: string = '';
  @Prop accentColor: string = '';
  @Prop lineColor: string = '';
  onClearSearch: () => void = (): void => {};

  @Builder
  private actions() {
    if (this.searchActive) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text('清除搜索').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(MANGA_DIRECTORY_VISUAL.bodyFontWeight)
          .fontSize(MANGA_DIRECTORY_VISUAL.quietEmptyFontSize).lineHeight(`${MANGA_DIRECTORY_VISUAL.quietEmptyLineHeight}fp`)
          .minFontScale(Math.min(1, this.fontScale)).maxFontScale(Math.max(1, this.fontScale)).halfLeading(true)
          .constraintSize({ minHeight: Math.max(44, MANGA_DIRECTORY_VISUAL.quietEmptyClearHeight) })
          .fontColor(this.accentColor).textAlign(TextAlign.Center).accessibilityLevel('no');
      }.padding(0).enabled(this.actionEnabled)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent,
          this.scheme === 'theme-dark' ? 'night' : this.scheme, 10, 10, this.actionEnabled, this.pressedKey === 'clear', false))
        .scale(readerPressScale(this.pressedKey === 'clear', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressedKey === 'clear', this.reduceMotion))
        .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'clear', this.actionEnabled); })
        .constraintSize({ minHeight: Math.max(44, MANGA_DIRECTORY_VISUAL.quietEmptyClearHeight) })
        .accessibilityText('清除搜索')
        .onClick((): void => { this.onClearSearch(); });
    }
  }

  build() {
    Column({ space: 10 }) {
      ForEach([this.viewId], (_viewId: string): void => {
        ReaderPageState({
          message: this.searchActive ? '没有匹配的章节' : '暂无章节信息',
          padded: false,
          mutedColor: this.mutedColor,
          customActions: true,
          actionContent: (): void => this.actions(),
        });
      }, (id: string): string => id);
    }.width('100%').constraintSize({ minHeight: MANGA_DIRECTORY_VISUAL.quietEmptyMinHeight })
      .padding({ top: MANGA_DIRECTORY_VISUAL.quietEmptyPaddingY, bottom: MANGA_DIRECTORY_VISUAL.quietEmptyPaddingY, left: MANGA_DIRECTORY_VISUAL.quietEmptyPaddingX, right: MANGA_DIRECTORY_VISUAL.quietEmptyPaddingX })
      .justifyContent(FlexAlign.Center).alignItems(HorizontalAlign.Center)
      .border({ width: { top: MANGA_DIRECTORY_VISUAL.gridBorder }, color: this.lineColor });
  }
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
  readonly node: ReaderDirectoryNavigationNode;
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
  const node = input.node;
  const path = input.contextTitle;
  const state = node.kind === 'group' ? `，分组，${node.expanded ? '已展开' : '已折叠'}` :
    node.kind === 'disabled' ? '，暂不可读' : '，打开章节';
  return `${path ? `${path}，` : ''}${input.title}${state}${input.isCurrent ? '，正在读' : ''}` +
    `${input.statusText ? `，${input.statusText}` : ''}${input.chapter?.downloadState === 'completed' && input.downloadable ? '，已下载' : ''}`;
}

function mangaLoadedRuns(residentPages: ReaderDirectoryLoadedPage[]): ReaderDirectoryLoadedPage[] {
  const resident = residentPages.slice().sort((left: ReaderDirectoryLoadedPage,
    right: ReaderDirectoryLoadedPage): number => left.offset - right.offset);
  const runs: ReaderDirectoryLoadedPage[] = [];
  for (const page of resident) {
    const previous = runs[runs.length - 1];
    if (previous !== undefined && previous.offset + previous.nodes.length === page.offset) {
      previous.nodes = previous.nodes.concat(page.nodes);
    } else {
      runs.push({ offset: page.offset, nodes: page.nodes });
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
  for (const page of mangaLoadedRuns(resident)) {
    const placements = mangaDirectoryNodePlacements(page.nodes, narrow, page.offset, fontScale, contentWidth,
      accessoryWidthOf, mangaSearchActive ? 'search' : '');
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
