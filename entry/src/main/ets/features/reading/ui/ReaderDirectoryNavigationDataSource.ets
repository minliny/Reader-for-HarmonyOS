import { util } from '@kit.ArkTS';
import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { diffKeyedList } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import {
  ReaderDelayedRowPress,
  readerAnimatePress,
  readerPressOpacity,
  readerPressScale,
  readerPressSurface,
} from '../../../ui/foundation/ReaderPressMotion';
import { TYPE_READER_DIRECTORY_TITLE } from '../../../ui/foundation/ReaderTypography';
import {
  readerDirectoryScopeKey,
  type ReaderDirectoryNavigationNode,
  type ReaderDirectoryNavigationPage,
  type ReaderDirectoryNavigationReady,
} from '../application/ReaderDirectoryNavigation';

export const DIRECTORY_PAGE_SIZE: number = 256;
const DIRECTORY_RETAINED_PAGES: number = 12;

// One platform LRU across Quick, Full, detail and their prepared windows.
const directoryPages: util.LRUCache<string, ReaderDirectoryNavigationNode[]> =
  new util.LRUCache<string, ReaderDirectoryNavigationNode[]>(DIRECTORY_RETAINED_PAGES);

function directoryPagePrefix(view: ReaderDirectoryNavigationReady): string {
  const identity = view.identity;
  return `${JSON.stringify([readerDirectoryScopeKey(identity?.sourceId ?? 'local', identity?.bookId ?? ''), view.navigationRevision, view.viewId])}:`;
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

export class ReaderDirectoryPageWindow {
  private prefix: string = '';

  bind(view: ReaderDirectoryNavigationReady): void {
    this.prefix = directoryPagePrefix(view);
  }

  clear(): void {
    if (this.prefix.length === 0) return;
    for (const key of directoryPages.keys()) if (key.startsWith(this.prefix)) directoryPages.remove(key);
    this.prefix = '';
  }

  get(offset: number): ReaderDirectoryNavigationNode[] | undefined {
    return directoryPages.get(`${this.prefix}${offset}`);
  }

  put(offset: number, nodes: ReaderDirectoryNavigationNode[]): void {
    directoryPages.put(`${this.prefix}${offset}`, nodes);
  }

  keys(): number[] {
    return directoryPages.keys().filter((key: string): boolean => key.startsWith(this.prefix))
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

export interface ReaderDirectoryPositionPlan {
  viewId: string;
  index: number;
  rowFraction: number;
  leadingInsetProgress?: number;
  align: ScrollAlign;
  currentInset?: number;
  smooth?: boolean;
  startAtCatalogTop?: boolean;
}

export class ReaderDirectoryNavigationDataSource implements IDataSource {
  private view: ReaderDirectoryNavigationReady | undefined = undefined;
  private pages: ReaderDirectoryPageWindow = new ReaderDirectoryPageWindow();
  private pending: Set<number> = new Set<number>();
  /** Cache ownership and native publication are separate during motion. */
  private admittedPages: Set<number> = new Set<number>();
  private listeners: DataChangeListener[] = [];
  private itemsById: Map<string, ReaderDirectoryNavigationItem> = new Map();
  private deferredChanges: Map<number, number[]> = new Map();
  private viewportFirst: number = 0;
  private viewportLast: number = 0;
  private viewportNoticeQueued: boolean = false;
  private load: (offset: number) => void;

  constructor(load: (offset: number) => void) { this.load = load; }

  /** Quick changes the containing chrome, never the authoritative Core view. */
  totalCount(): number { return this.view?.visibleTotal ?? 0; }
  coreIndex(displayIndex: number): number { return displayIndex; }
  displayIndex(coreIndex: number): number | undefined {
    return Number.isInteger(coreIndex) && coreIndex >= 0 && coreIndex < this.totalCount() ? coreIndex : undefined;
  }

  private requestPage(index: number): void {
    if (index < 0 || index >= (this.view?.visibleTotal ?? 0)) return;
    const offset = Math.floor(index / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE;
    const cached = this.pages.get(offset);
    if (cached === undefined) this.admittedPages.delete(offset);
    if (this.admittedPages.has(offset) && cached !== undefined || this.pending.has(offset)) return;
    this.pending.add(offset);
    this.load(offset);
  }

  private notifyCoreChanged(index: number): void {
    const displayIndex = this.displayIndex(index);
    if (displayIndex === undefined) return;
    for (const listener of this.listeners) {
      listener.onDatasetChange([{ type: DataOperationType.CHANGE, index: displayIndex }]);
    }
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

  loadedPageAt(index: number): ReaderDirectoryLoadedPage | undefined {
    const offset = Math.floor(index / DIRECTORY_PAGE_SIZE) * DIRECTORY_PAGE_SIZE;
    if (!this.admittedPages.has(offset)) return undefined;
    const nodes = this.pages.get(offset);
    return nodes === undefined ? undefined : { offset, nodes };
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
    const coreIndex = this.coreIndex(index);
    const node = this.loadedNode(coreIndex);
    if (node === undefined) this.requestPage(coreIndex);
    return { key: node?.nodeId ?? `loading:${coreIndex}`, node, index: coreIndex };
  }

  registerDataChangeListener(listener: DataChangeListener): void { this.listeners.push(listener); }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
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

  private directoryNodeChanged(prev: ReaderDirectoryNavigationNode, next: ReaderDirectoryNavigationNode): boolean {
    return prev.expanded !== next.expanded || prev.title !== next.title || prev.displayTitle !== next.displayTitle ||
      prev.isVip !== next.isVip || prev.isPay !== next.isPay || prev.contextTitle !== next.contextTitle ||
      prev.parentTitle !== next.parentTitle || prev.readableDescendantCount !== next.readableDescendantCount ||
      prev.depth !== next.depth || prev.kind !== next.kind || prev.hasChildren !== next.hasChildren ||
      prev.chapterIndex !== next.chapterIndex;
  }

  replace(view: ReaderDirectoryNavigationReady): void {
    if (this.view?.viewId === view.viewId) return;
    const previousResident = this.residentOrderedNodes();
    this.itemsById.clear();
    this.deferredChanges.clear();
    this.view = view;
    this.pages.bind(view); this.pending.clear();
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
        if (prevNode !== undefined && nextNode !== undefined && this.directoryNodeChanged(prevNode, nextNode)) {
          changedKeys.add(key);
        }
      }
      const ops = diffKeyedList(previousResident.keys, nextResident.keys, changedKeys);
      notifyKeyedListDiff(this.listeners, ops);
      return;
    }
    for (const listener of this.listeners) listener.onDatasetChange([{ type: DataOperationType.RELOAD }]);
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
      if (previous?.nodeId === node.nodeId && previous.expanded === node.expanded && previous.title === node.title &&
        previous.displayTitle === node.displayTitle && previous.isVip === node.isVip && previous.isPay === node.isPay &&
        previous.contextTitle === node.contextTitle && previous.parentTitle === node.parentTitle &&
        previous.readableDescendantCount === node.readableDescendantCount && previous.depth === node.depth &&
        previous.kind === node.kind) return;
      needsNotification.add(offset + index);
    });
    if (this.inViewport(offset)) {
      this.deferredChanges.delete(offset);
      for (const index of needsNotification) this.notifyCoreChanged(index);
    } else if (needsNotification.size > 0) this.deferredChanges.set(offset, Array.from(needsNotification));
  }

  failed(offset: number): void { this.pending.delete(offset); }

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

/** Only the pressed text target repaints. Selection still belongs to the list. */
@Component
export struct ReaderDirectoryTreeTitle {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop title: string = '';
  @Prop label: string = '';
  @Prop focusId: string = '';
  @Prop rowHeight: number = 44;
  @Prop compactSheet: boolean = false;
  @Prop expandedLayout: boolean = false;
  @Prop leftPadding: number = 9;
  @Prop titleMaxLines: number = 1;
  @Prop scheme: string = 'day';
  @Prop active: boolean = false;
  @Prop showActiveBadge: boolean = false;
  @Prop dimmed: boolean = false;
  @Prop displayLevel: number = 1;
  @Prop isGroup: boolean = false;
  @Prop isBranchParent: boolean = false;
  @Prop collapsedChildCount: number = 0;
  @Prop @Watch('clearPress') inputEnabled: boolean = true;
  @Prop @Watch('clearPress') viewId: string = '';
  activate: () => void = (): void => {};
  @State private pressed: boolean = false;
  private readonly delayedPress: ReaderDelayedRowPress = new ReaderDelayedRowPress((key: string): void => {
    if (key.length === 0) this.pressed = false;
    else readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = true; });
  });

  private clearPress(): void {
    this.delayedPress.cancel();
  }
  aboutToDisappear(): void { this.clearPress(); }

  private titleFontFamily(): string | Resource {
    if (this.active) return READER_FONT_NOTO_SANS_SC_UI_BOLD;
    if (this.isGroup || this.isBranchParent) return READER_FONT_NOTO_SANS_SC_UI_MEDIUM;
    return TYPE_READER_DIRECTORY_TITLE.fontFamily;
  }

  private titleFontWeight(): number | FontWeight {
    if (this.active) return FontWeight.Bold;
    if (this.isGroup || this.isBranchParent) return FontWeight.Medium;
    return TYPE_READER_DIRECTORY_TITLE.fontWeight;
  }

  private titleFontSize(): number {
    if (this.expandedLayout || !this.compactSheet) {
      return this.displayLevel >= 3 && !this.isGroup ? 13 : 14;
    }
    return TYPE_READER_DIRECTORY_TITLE.fontSizeFp;
  }

  private titleFontColor(): string {
    if (this.dimmed) return readerAppColor('TOK_READ_MUTED', this.scheme);
    if (this.active) return readerAppColor('TOK_READ_PRIMARY', this.scheme);
    if (this.displayLevel >= 3 && !this.isGroup && !this.isBranchParent) {
      return readerAppColor('TOK_READ_MUTED', this.scheme);
    }
    return readerAppColor('TOK_READ_INK', this.scheme);
  }

  build() {
    Row({ space: 6 }) {
      if (this.displayLevel >= 4 && !this.isGroup) {
        Row()
          .width(4).height(4).borderRadius(2).flexShrink(0)
          .backgroundColor(readerAppColor(this.active ? 'TOK_READ_PRIMARY' : 'TOK_LINE_STRONG', this.scheme))
          .accessibilityLevel('no');
      }
      Text(this.title)
        .layoutWeight(this.showActiveBadge ? 0 : 1)
        .flexShrink(this.showActiveBadge ? 1 : 0)
        .constraintSize({ minWidth: 0 })
        .fontFamily(this.titleFontFamily())
        .fontSize(this.titleFontSize())
        .lineHeight(this.expandedLayout || !this.compactSheet ? '20fp' : undefined)
        .fontWeight(this.titleFontWeight())
        .fontColor(this.titleFontColor())
        .maxLines(this.titleMaxLines).textOverflow({ overflow: TextOverflow.Ellipsis });
      if (this.collapsedChildCount > 0) {
        Text(`${this.collapsedChildCount}章`)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
          .fontSize(11).lineHeight('14fp').halfLeading(true).fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
          .flexShrink(0).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      if (this.showActiveBadge) {
        Text('在读')
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
          .fontSize(11).lineHeight('14fp').halfLeading(true).fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme))
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .borderRadius(6)
          .padding({ left: 6, right: 6, top: 2, bottom: 2 })
          .flexShrink(0)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
    }.id(this.focusId).height(this.rowHeight).layoutWeight(1)
      .padding({ left: this.leftPadding, right: 9 })
      .alignItems(VerticalAlign.Center)
      .backgroundColor(readerPressSurface(Color.Transparent, this.scheme, this.pressed, this.reduceMotion))
      .scale(readerPressScale(this.pressed, this.reduceMotion)).opacity(readerPressOpacity(this.pressed, this.reduceMotion))
      .accessibilityText(this.label).responseRegion(readerActionTouchRegion('100%', '100%'))
      .attributeModifier(new ReaderActionAccessibility(this.label, !this.dimmed, false))
      .onTouch((event: TouchEvent): void => {
        this.delayedPress.observe(event, 'title', this.inputEnabled);
      })
      .onClick((): void => { if (this.inputEnabled) this.activate(); });
  }
}

@Component
export struct ReaderDirectoryMangaEmptyState {
  @Prop viewId: string = '';
  @Prop searchActive: boolean = false;
  @Prop fontScale: number = 1;
  @Prop bodyFontWeight: number = 400;
  @Prop quietEmptyFontSize: number = 13;
  @Prop quietEmptyLineHeight: number = 18;
  @Prop quietEmptyClearHeight: number = 36;
  @Prop quietEmptyMinHeight: number = 120;
  @Prop quietEmptyPaddingY: number = 24;
  @Prop quietEmptyPaddingX: number = 16;
  @Prop gridBorder: number = 1;
  @Prop mutedColor: string = '';
  @Prop accentColor: string = '';
  @Prop lineColor: string = '';
  onClearSearch: () => void = (): void => {};

  @Builder
  private actions() {
    if (this.searchActive) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Text('清除搜索').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(this.bodyFontWeight)
          .fontSize(this.quietEmptyFontSize).lineHeight(`${this.quietEmptyLineHeight}fp`)
          .minFontScale(Math.min(1, this.fontScale)).maxFontScale(Math.max(1, this.fontScale)).halfLeading(true)
          .constraintSize({ minHeight: Math.max(44, this.quietEmptyClearHeight) })
          .fontColor(this.accentColor).textAlign(TextAlign.Center).accessibilityLevel('no');
      }.padding(0).borderRadius(0).backgroundColor(Color.Transparent)
        .constraintSize({ minHeight: Math.max(44, this.quietEmptyClearHeight) })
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
    }.width('100%').constraintSize({ minHeight: this.quietEmptyMinHeight })
      .padding({ top: this.quietEmptyPaddingY, bottom: this.quietEmptyPaddingY, left: this.quietEmptyPaddingX, right: this.quietEmptyPaddingX })
      .justifyContent(FlexAlign.Center).alignItems(HorizontalAlign.Center)
      .border({ width: { top: this.gridBorder }, color: this.lineColor });
  }
}

@Component
export struct ReaderDirectoryTextChapterAccessories {
  @Prop showDownload: boolean = false;
  @Prop downloadCompleted: boolean = false;
  @Prop downloadLabel: string = '';
  @Prop downloadVisualEnabled: boolean = false;
  @Prop downloadTouchEnabled: boolean = false;
  @Prop downloadPressed: boolean = false;
  @Prop showBookmark: boolean = false;
  @Prop hasBookmark: boolean = false;
  @Prop bookmarkLabel: string = '';
  @Prop bookmarkVisualEnabled: boolean = false;
  @Prop bookmarkTouchEnabled: boolean = false;
  @Prop bookmarkPressed: boolean = false;
  @Prop compactSheet: boolean = false;
  @Prop rowHeight: number = 44;
  @Prop appThemeScheme: string = 'day';
  onTouchDownload: (event: TouchEvent) => void = (_e: TouchEvent): void => {};
  onPressDownload: () => void = (): void => {};
  onTouchBookmark: (event: TouchEvent) => void = (_e: TouchEvent): void => {};
  onPressBookmark: () => void = (): void => {};

  build() {
    Row({ space: 0 }) {
      if (this.showDownload) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          if (!this.compactSheet && this.downloadCompleted) {
            Row({ space: 3 }) {
              Image(this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_check_theme_night') :
                $r('app.media.reader_directory_marker_check'))
                .width(13).height(13).accessibilityLevel('no');
              Text('已缓存').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(FontWeight.Regular)
                .fontSize(11).lineHeight('14fp').halfLeading(true)
                .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme))
                .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
            }.padding({ left: 6, right: 2 });
          } else {
            Image(this.downloadCompleted ?
              (this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_check_theme_night') : $r('app.media.reader_directory_marker_check')) :
              (this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_download_theme_night') : $r('app.media.reader_directory_marker_download')))
              .width(this.compactSheet ? 14 : 15).height(this.compactSheet ? 14 : 15).accessibilityLevel('no');
          }
        }.constraintSize({ minWidth: this.compactSheet ? 34 : 44 })
          .width(this.compactSheet ? 34 : (this.downloadCompleted ? undefined : 44))
          .height(this.rowHeight).padding(0).borderRadius(0).backgroundColor(Color.Transparent)
          .accessibilityText(this.downloadLabel).enabled(this.downloadVisualEnabled)
          .responseRegion(readerActionTouchRegion(this.compactSheet ? 34 : 44, '100%'))
          .attributeModifier(new ReaderActionAccessibility(this.downloadLabel, this.downloadVisualEnabled, false, true,
            new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 0, 0, this.downloadTouchEnabled,
              this.downloadPressed, false), 'nativeButton'))
          .onTouch((event: TouchEvent): void => this.onTouchDownload(event))
          .onClick((): void => this.onPressDownload());
      }
      if (this.showBookmark) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Image(this.hasBookmark ?
            (this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_bookmark_active_theme_night') : $r('app.media.reader_directory_marker_bookmark_active')) :
            (this.appThemeScheme === 'night' ? $r('app.media.reader_directory_marker_bookmark_theme_night') : $r('app.media.reader_directory_marker_bookmark')))
            .width(this.compactSheet ? 14 : 15).height(this.compactSheet ? 14 : 15).accessibilityLevel('no');
        }.width(this.compactSheet ? 34 : 44).height(this.rowHeight).padding(0).borderRadius(0).backgroundColor(Color.Transparent)
          .accessibilityText(this.bookmarkLabel).enabled(this.bookmarkVisualEnabled)
          .responseRegion(readerActionTouchRegion(this.compactSheet ? 34 : 44, '100%'))
          .attributeModifier(new ReaderActionAccessibility(this.bookmarkLabel, this.bookmarkVisualEnabled, false, true,
            new ReaderPressFeedback(Color.Transparent, this.appThemeScheme, 0, 0, this.bookmarkTouchEnabled,
              this.bookmarkPressed, false), 'nativeButton'))
          .onTouch((event: TouchEvent): void => this.onTouchBookmark(event))
          .onClick((): void => this.onPressBookmark());
      }
    }
  }
}
