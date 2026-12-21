import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { BookshelfHost } from '../application/BookshelfHost';
import { EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT, type BookshelfManagementSnapshot, type BookshelfBatchGroupResult,
  type BookshelfManagementOrchestrator, recoveredShelfGroup, uniqueBooksByIdentity } from '../application/BookshelfManagementOrchestrator';
import type { BookGroup } from '../application/BookshelfManagementGateway';
import type { ShelfBook, BookshelfState } from '../../../app/ReaderCoreGatewayTypes';
import type { PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { projectOperationFacts, type OperationFacts } from '../../../app/ReaderOperationFacts';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import {
  type BookshelfCatalogSnapshot,
  type BookshelfDataState,
  type BookshelfFilter,
  BookshelfFlowGateway,
  BookshelfProjectionSnapshot,
  sameBookshelfFilter,
  type BookshelfRemovalTarget,
  EMPTY_BOOKSHELF_OPERATION_SNAPSHOT,
  type BookshelfOperationOwner,
  type BookshelfOperationSnapshot,
  EMPTY_READABLE_ADMISSION,
  type BookshelfReadableAdmissionEffect,
  type BookshelfReadableAdmissionSnapshot,
} from '../application/BookshelfFlowGateway';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_FLOATING_HEADER_TOP_GAP } from '../../../ui/foundation/ReaderHeaderMetrics';
import { bookshelfSourceDisplayName, type BookshelfNamedSource, type BookshelfSourceNameCandidate } from '../../../common/BookshelfSourceNameProjection';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { ShelfBookPresentation } from './ShelfBookPresentation';
import type { BookshelfFileDrop } from '../application/LocalBookImportGateway';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { ReadingEntryMembership } from '../../reading/application/ReadingEntryLifecycle';

export type { BookshelfDetailReturnFocus } from '../../../app/navigation/ReaderNavigation';

interface BookRemovalDisclosureTarget {
  sourceId: string;
  title?: string;
}

const LOCAL_BOOK_CLEARED_FACTS = '应用内解析内容、阅读进度/历史、缓存章节、正文编辑、离线任务与恢复位置档案';
const ONLINE_BOOK_RETAINED_FACTS = '书源、阅读进度和已缓存正文将保留，可再次通过搜索加入书架。';

// Matches Core remove_bookshelf_rows + purge_local_book_materialization and Host releaseLocalBookAsset.
function bookRemovalConfirmationMessage(targets: BookRemovalDisclosureTarget[]): string {
  let localCount = 0;
  for (let index = 0; index < targets.length; index += 1) {
    if (targets[index].sourceId === 'local') localCount += 1;
  }
  const totalCount = targets.length;
  const onlineCount = totalCount - localCount;
  const singleTitle = totalCount === 1 ? (targets[0].title ?? '').trim() : '';
  if (onlineCount === 0) {
    const subject = singleTitle.length > 0 ? `移除“${singleTitle}”（1 本书）？` : `将选中的 ${localCount} 本本地书移出书架？`;
    const qualifier = totalCount === 1 ? '' : '这些书籍的';
    return `${subject}将同时清除${qualifier}${LOCAL_BOOK_CLEARED_FACTS}，如需继续阅读请重新导入。系统原始文件将保留。`;
  }
  if (localCount === 0) {
    const subject = singleTitle.length > 0 ? `移除“${singleTitle}”（1 本书）？` : `将选中的 ${onlineCount} 本在线书移出书架？`;
    return `${subject}${ONLINE_BOOK_RETAINED_FACTS}`;
  }
  return `将选中的 ${totalCount} 本书移出书架（本地 ${localCount} 本、在线 ${onlineCount} 本）：\n` +
    `• ${localCount} 本本地书：将同时清除${LOCAL_BOOK_CLEARED_FACTS}，如需继续阅读请重新导入；系统原始文件将保留。\n` +
    `• ${onlineCount} 本在线书：${ONLINE_BOOK_RETAINED_FACTS}`;
}

export interface BookRemovalOpening {
  id: number;
  message: string;
  current: () => boolean;
  action: () => void;
}

@Observed
export class BookRemovalDialogPresentation {
  opening: BookRemovalOpening | undefined;
  private sequence: number = 0;

  isOpen(): boolean { return this.opening !== undefined; }
  open(message: string, current: () => boolean, action: () => void): void {
    if (this.opening !== undefined || !current()) return;
    this.opening = { id: ++this.sequence, message, action, current };
  }
  dismiss(id?: number): boolean {
    if (this.opening === undefined || id !== undefined && this.opening.id !== id) return false;
    this.opening = undefined;
    return true;
  }
  confirm(id?: number): void {
    const opening = this.opening;
    if (opening !== undefined && this.dismiss(id) && opening.current()) opening.action();
  }
}

interface GroupOpening {
  books: ShelfBook[];
  applied: (group: string) => void;
  recovered?: (group: string) => void;
  notice: (message: string, current: () => boolean) => void;
  focus: BookshelfGroupFocusReturn;
}

export interface BookshelfGroupFocusReturn { target?: string; isCurrent: () => boolean; }
export interface BookshelfGroupRecoveryNoticeProps {
  readonly view: ReaderRecoveryView;
  readonly tag: string;
  readonly actionLabel: string;
  readonly secondaryActionLabel: string;
}

@Observed
export class BookshelfManagementPresentation {
  snapshot: BookshelfManagementSnapshot = EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT;
  assigning: boolean = false;
  private opening: string = '';
  private sequence: number = 0;
  private group: GroupOpening | undefined;
  private lane: BookshelfManagementOrchestrator | undefined;
  get identity(): string { return this.group === undefined ? this.opening : ''; }
  get groupIdentity(): string { return this.group === undefined ? '' : this.opening; }
  get book(): ShelfBook | undefined { return this.group?.books[0]; }

  open(owner: ReaderRuntimeOwner, host: BookshelfHost, identity: string, current: () => boolean): void {
    this.bind(host.management(owner), identity, current);
    if (this.opening === '') this.snapshot = EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT;
  }

  openGroup(owner: ReaderRuntimeOwner, book: ShelfBook, route: string, current: () => boolean, applied: (group: string) => void,
    notice: (message: string, current: () => boolean) => void, target?: string, canRestore?: () => boolean): void {
    // A single-book opening refreshes its projection on recovery. Multi-select's submit callback navigates.
    this.openMany(owner, [book], route, current, applied, notice, target, canRestore, applied);
  }

  openMany(owner: ReaderRuntimeOwner, books: ShelfBook[], route: string, current: () => boolean,
    applied: (group: string) => void, notice: (message: string, current: () => boolean) => void, target?: string,
    canRestore: () => boolean = (): boolean => true, recovered?: (group: string) => void): void {
    if (!current() || this.assigning || books.length === 0) return;
    const sequence = ++this.sequence;
    const group: GroupOpening = { books: uniqueBooksByIdentity(books), applied, recovered, notice,
      focus: { target, isCurrent: (): boolean => this.sequence === sequence && this.group === undefined && current() && canRestore() } };
    this.bind(new BookshelfHost().management(owner), JSON.stringify([route, sequence]), current, group);
  }

  private bind(lane: BookshelfManagementOrchestrator | undefined, identity: string, current: () => boolean, group?: GroupOpening): void {
    this.retire();
    if (lane === undefined) return;
    this.lane = lane;
    this.group = group;
    // The shared lane synchronously replays its last snapshot on attach. It predates this opening.
    this.snapshot = lane.currentSnapshot();
    this.opening = identity;
    if (lane.attachPresentation(identity, (snapshot: BookshelfManagementSnapshot): void => this.accept(snapshot),
      (): boolean => this.opening === identity && this.lane === lane && current())) lane.open(identity, group === undefined);
    else this.retire();
  }

  host(identity: string): BookshelfManagementOrchestrator | undefined {
    return this.opening === identity && this.lane?.isPresentationCurrent(identity) === true ? this.lane : undefined;
  }

  accept(snapshot: BookshelfManagementSnapshot): void {
    if (this.host(this.opening) === undefined) return;
    const opening = this.group;
    const recovered = !this.assigning && opening?.recovered !== undefined && opening.books.length === 1 ?
      recoveredShelfGroup(opening.books[0], this.snapshot.managementMutation, snapshot.managementMutation) : undefined;
    this.snapshot = snapshot;
    if (recovered !== undefined) opening?.recovered?.(recovered);
  }

  retire(): void {
    this.lane?.detachPresentation(this.opening);
    this.lane = undefined;
    this.group = undefined;
    this.opening = '';
    this.assigning = false;
  }

  back(): boolean {
    if (this.group === undefined) return false;
    if (!this.assigning && !this.snapshot.busy) this.retire();
    return true;
  }
  dismiss(identity: string): void { if (!this.assigning && !this.snapshot.busy && this.usable(identity)) this.retire(); }
  captureFocusReturn(identity: string): BookshelfGroupFocusReturn | undefined {
    return this.groupIdentity === identity ? this.group?.focus : undefined;
  }
  private usable(identity: string): boolean { return this.groupIdentity === identity && this.host(identity) !== undefined; }

  canContinue(expected?: number): boolean {
    const m = this.snapshot.managementMutation;
    return (expected === undefined || this.snapshot.receipt?.facts.generation === expected) &&
      !this.snapshot.busy && m?.canContinueOriginal === true &&
      m.method === 'bookshelf.group.assign' && m.sourceId === this.book?.sourceId && m.bookId === this.book?.bookId;
  }
  recovery(expected?: number): ReaderRecoveryView {
    const snapshot = this.snapshot, receipt = snapshot.receipt, original = snapshot.managementMutation;
    const base = readerRecoveryView(receipt, snapshot.readFacts);
    let view: ReaderRecoveryView = base;
    if (original?.blocked === true && original.message !== '') {
      view = {
        message: original.message, visible: true, canRetry: base.canRetry || receipt !== undefined && !snapshot.busy,
        generation: receipt?.facts.generation ?? snapshot.readFacts?.generation ?? base.generation,
      };
    }
    if (expected !== undefined && view.generation !== expected) return readerRecoveryView();
    return view;
  }

  recoveryNoticeProps(): BookshelfGroupRecoveryNoticeProps {
    const writePending = this.snapshot.managementMutation?.blocked === true ||
      this.snapshot.receipt?.receipt.confirmation === 'unknown';
    return {
      view: this.recovery(),
      tag: writePending ? '待处理' : '读取失败',
      actionLabel: writePending ? '核对分组' : '重新读取',
      secondaryActionLabel: this.canContinue() ? '继续原分组操作' : '',
    };
  }

  reconcile(identity: string, expected: number, continuing: boolean = false): void {
    const lane = this.host(identity);
    if (lane === undefined) return;
    if (!continuing) lane.reconcile(expected, identity);
    else if (this.canContinue(expected)) lane.continueOriginal(expected, identity);
  }

  currentGroup(): string {
    const books = this.group?.books ?? [];
    const group = (book: ShelfBook): string => (this.snapshot.data.books.find((row: ShelfBook): boolean =>
      row.sourceId === book.sourceId && row.bookId === book.bookId) ?? book).group?.trim() ?? '';
    const first = books.length === 0 ? '' : group(books[0]);
    return books.every((book: ShelfBook): boolean => group(book) === first) ? first : '\u0000mixed-bookshelf-group';
  }

  async assignGroup(identity: string, group: string): Promise<void> {
    const opening = this.group, lane = this.host(identity);
    const current = (): boolean => this.usable(identity);
    if (opening === undefined || lane === undefined || !current() || this.assigning ||
      this.snapshot.busy || this.snapshot.mutationBlocked === true) return;
    if (group === this.currentGroup()) { this.dismiss(identity); return; }
    if (group !== '' && !this.snapshot.data.groups.some((row: BookGroup): boolean => row.groupName === group)) return;
    const previous = this.snapshot.receipt?.facts.generation, books = opening.books;
    this.assigning = true;
    try {
      const result = books.length > 1 ? await lane.assignBooksGroup(books, group, identity) :
        await lane.assignBookGroup(books[0], group, identity);
      if (!current() || result?.receipt?.receipt.confirmation !== 'confirmed' ||
        result.receipt.facts.generation === previous || result.managementMutation?.blocked === true) return;
      if (books.length > 1 && (result.batchGroupResults.length !== books.length ||
        result.batchGroupResults.some((row: BookshelfBatchGroupResult): boolean => row.confirmation !== 'confirmed'))) return;
      if (result.receipt.receipt.fact === 'confirmedRefreshFailed') opening.notice('分组已保存，列表刷新失败', current);
      opening.applied(group.trim());
      this.retire();
    } catch (_) {
      if (current()) opening.notice('分组操作暂不可用，请重新打开核对', current);
    } finally { if (this.groupIdentity === identity) this.assigning = false; }
  }
}

export type BookshelfGroupPresentation = BookshelfManagementPresentation;

export interface BookshelfProjectionScene {
  owner: ReaderRuntimeOwner;
  instance: number;
  mounting: number;
  navigation: number;
  route: string;
}

export function sameBookshelfProjectionScene(scene: BookshelfProjectionScene,
  current: BookshelfProjectionScene | undefined): boolean {
  return current !== undefined && scene.owner === current.owner && scene.instance === current.instance &&
    scene.mounting === current.mounting && scene.navigation === current.navigation && scene.route === current.route;
}

export interface BookshelfReadPorts {
  scene: () => BookshelfProjectionScene | undefined;
  sources: () => BookshelfNamedSource[][];
  membership: (books: ShelfBook[]) => void;
  accepted: (state: BookshelfDataState, filterOnly?: boolean, readGeneration?: number) => void;
  ready: () => void;
  beginRead: () => number;
  endRead: (startedAt: number, status: string) => void;
}

const ALL_BOOKS: BookshelfFilter = { readingState: 'all', sourceKind: 'all', contentKind: 'all' };
let nextBookshelfReadRequest: number = 0;

@Observed
export class BookshelfReadPresentation {
  snapshot: BookshelfProjectionSnapshot = new BookshelfProjectionSnapshot(0, ALL_BOOKS, false);
  groups: BookGroup[] = [];
  private groupsLoaded: boolean = false;
  catalogSnapshot: BookshelfCatalogSnapshot = { generation: 0, manualRunning: false, automaticRunning: false,
    reconciling: false, done: 0, total: 0, readbackFailed: false };
  anchorKey: string = '';
  headerBottom: number = APP_FLOATING_HEADER_BAR_HEIGHT + APP_FLOATING_HEADER_TOP_GAP;
  headerScrolled: boolean = false;
  scrollTopToken: number = 0;
  private attached: BookshelfProjectionScene | undefined;
  private request: number = nextBookshelfReadRequest;
  private membershipRequest: number = 0;

  private readonly ports: BookshelfReadPorts;

  constructor(ports: BookshelfReadPorts) { this.ports = ports; }

  get readGeneration(): number { return this.request; }

  preambleCount(hasLargeTitle: boolean, filtersVisible: boolean): number {
    const toolbar = this.snapshot.visualAdmitted;
    return 1 + Number(hasLargeTitle) + Number(this.snapshot.continueReading !== undefined) +
      Number(toolbar) + Number(toolbar && filtersVisible);
  }

  resetScrollPosition(): void {
    this.anchorKey = '';
    this.headerScrolled = false;
  }

  get failed(): boolean { return this.snapshot.facts?.fact === 'failed'; }
  canCheckUpdates(): boolean { return this.snapshot.visualAdmitted && (this.snapshot.hasOnlineBooks ||
    this.snapshot.revision === '' && this.snapshot.books.some((book: ShelfBook): boolean => book.sourceId !== 'local')); }
  visibleGroups(): BookGroup[] {
    return this.groups.filter((group: BookGroup): boolean => group.show && group.groupName.trim().length > 0)
      .slice()
      .sort((left: BookGroup, right: BookGroup): number => left.order - right.order);
  }
  hiddenGroupNames(): string[] {
    return this.groups.filter((group: BookGroup): boolean => !group.show && group.groupName.trim().length > 0)
      .map((group: BookGroup): string => group.groupName.trim());
  }
  filter(): BookshelfFilter {
    const rawGroup = AppStorage.get<string>('readerBookshelfGroupFilter') ?? 'all';
    const hidden = this.hiddenGroupNames();
    let group = rawGroup;
    if (group !== 'all' && group !== 'default') {
      const matched = this.groups.find((item: BookGroup): boolean => item.groupName.trim() === group);
      if (this.groupsLoaded && (matched === undefined || !matched.show)) {
        group = 'all';
      }
    }
    return { readingState: 'all', sourceKind: AppStorage.get<string>('readerBookshelfSourceFilter') ?? 'all',
      contentKind: AppStorage.get<string>('readerBookshelfContentFilter') ?? 'all',
      group, hiddenGroups: hidden.length > 0 ? hidden : undefined };
  }
  private async refreshGroups(scene: BookshelfProjectionScene): Promise<void> {
    if (scene.route !== 'bookshelf') return;
    try {
      const response = await scene.owner.request('book-group.list', {});
      const rawGroups: Object | undefined = response?.data?.['groups'] as Object | undefined;
      if (!Array.isArray(rawGroups)) return;
      const loaded: BookGroup[] = [];
      const groupRows: Object[] = rawGroups as Object[];
      for (const raw of groupRows) {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
        const row = raw as Record<string, Object>;
        const groupId = row['groupId'];
        const groupName = row['groupName'];
        const order = row['order'];
        const enableRefresh = row['enableRefresh'];
        const show = row['show'];
        if (typeof groupId === 'number' && Number.isSafeInteger(groupId) &&
          typeof groupName === 'string' && typeof order === 'number' && Number.isSafeInteger(order) &&
          typeof enableRefresh === 'boolean' && typeof show === 'boolean') {
          loaded.push({ groupId, groupName, order, enableRefresh, show });
        }
      }
      if (this.attached === scene && sameBookshelfProjectionScene(scene, this.ports.scene())) {
        this.groups = loaded;
        this.groupsLoaded = true;
        const selected = AppStorage.get<string>('readerBookshelfGroupFilter') ?? 'all';
        if (selected !== 'all' && selected !== 'default') {
          const matched = loaded.find((item: BookGroup): boolean => item.groupName.trim() === selected);
          if (matched === undefined || !matched.show) {
            AppStorage.setOrCreate<string>('readerBookshelfGroupFilter', 'all');
          }
        }
      }
    } catch (error) {
      // Keep the last known groups when Core does not support or temporarily fails book-group.list.
      hilog.warn(0x5244, 'Reader', 'Bookshelf group list refresh failed: %{private}s', errorMessageOf(error));
    }
  }
  sourceDisplayName(sourceId: string, persistedName: string, candidate?: BookshelfSourceNameCandidate): string {
    return bookshelfSourceDisplayName(sourceId, persistedName, this.ports.sources(), candidate);
  }

  refreshForFilter(): void {
    if (this.ports.scene()?.route !== 'bookshelf') return;
    this.anchorKey = '';
    void this.read(false, true);
  }

  attach(): void {
    const scene = this.ports.scene();
    if (this.attached !== undefined && sameBookshelfProjectionScene(this.attached, scene)) return;
    this.retire();
    this.attached = scene;
  }

  retire(): void { this.attached = undefined; this.invalidate(); }
  invalidate(): void { this.request = ++nextBookshelfReadRequest; if (this.snapshot.pageLoading) this.updateSnapshot(false); }
  refresh(): void { void this.read(); }

  refreshAndWait(timeoutMs: number = 120): Promise<boolean> {
    const work = this.read();
    return timeoutMs <= 0 ? work : Promise.race([work,
      new Promise<boolean>((resolve): void => { setTimeout((): void => resolve(false), timeoutMs); })]);
  }

  page(previous: boolean): void {
    if (this.ports.scene()?.route === 'bookshelf' && !this.snapshot.pageLoading) void this.read(true, false, previous);
  }

  selection(): Promise<BookshelfState | undefined> {
    this.attach();
    const scene = this.attached;
    if (scene === undefined) return Promise.resolve(undefined);
    const generation = this.request;
    return new BookshelfFlowGateway(scene.owner, this.filter()).loadAll((): boolean => this.current(scene, generation));
  }

  selectionMatches(selection: BookshelfState, admitted: () => boolean, filter: BookshelfFilter = this.filter()): Promise<boolean | undefined> {
    this.attach();
    const scene = this.attached;
    if (scene === undefined) return Promise.resolve(undefined);
    const generation = this.request;
    return new BookshelfFlowGateway(scene.owner, filter).selectionMatches(selection,
      (): boolean => admitted() && this.current(scene, generation));
  }

  containsVisibleBook(book: ShelfBook): boolean {
    return sameBookshelfFilter(this.snapshot.filter, this.filter()) && this.snapshot.books.some(
      (row: ShelfBook): boolean => row.sourceId === book.sourceId && row.bookId === book.bookId && row.addedAt === book.addedAt);
  }

  refreshMembership(): void {
    this.attach();
    const scene = this.attached, request = ++this.membershipRequest;
    if (scene === undefined) return;
    const generation = this.request;
    const current = (): boolean => request === this.membershipRequest && this.current(scene, generation);
    void new BookshelfFlowGateway(scene.owner, ALL_BOOKS).loadAll(current, true).then((shelf: BookshelfState | undefined): void => {
      if (current() && shelf !== undefined) this.ports.membership(shelf.books);
    }).catch((): void => { /* A missing membership read leaves existing search labels. */ });
  }

  accept(value: BookshelfDataState, refreshOnly: boolean = false, preserveAnchor: boolean = true,
    expectedFilter?: BookshelfFilter): void {
    this.attach();
    const scene = this.attached, filter = this.filter();
    if (scene === undefined ||
      (expectedFilter !== undefined && !sameBookshelfFilter(expectedFilter, filter)) ||
      (refreshOnly && value.kind === 'empty' && this.snapshot.visualAdmitted)) return;
    const generation = ++nextBookshelfReadRequest;
    this.request = generation;
    void this.publish(value, scene, filter, generation, preserveAnchor, refreshOnly);
  }

  recovery(): ReaderRecoveryView {
    const facts = this.snapshot.facts;
    return this.attached?.route === 'bookshelf' && this.snapshot.visualAdmitted &&
      (facts?.fact === 'refreshFailed' || facts?.fact === 'partial') ? readerRecoveryView(undefined, facts) : readerRecoveryView();
  }
  retry(generation: number): void {
    if (this.attached?.route === 'bookshelf' && generation === this.snapshot.facts?.generation &&
      this.snapshot.facts?.canRetry === true) this.refresh();
  }

  private current(scene: BookshelfProjectionScene, generation: number): boolean {
    return this.attached === scene && this.request === generation && sameBookshelfProjectionScene(scene, this.ports.scene());
  }

  private async read(page: boolean = false, filterOnly: boolean = false, previous: boolean = false, enrich: boolean = true): Promise<boolean> {
    this.attach();
    const scene = this.attached, old = this.snapshot;
    if (scene === undefined) return false;
    const generation = ++nextBookshelfReadRequest;
    this.request = generation;
    if (!page) await this.refreshGroups(scene);
    const filter = this.filter();
    const current = (): boolean => this.current(scene, generation) && sameBookshelfFilter(this.filter(), filter);
    const gateway = new BookshelfFlowGateway(scene.owner, filter);
    const start = page ? -1 : this.ports.beginRead();
    if (page) this.updateSnapshot(true);
    try {
      let result: BookshelfDataState | undefined;
      if (page && old.value !== undefined) result = await gateway.pageFrom(old.value, previous, current);
      else {
        try { result = await gateway.load(current); }
        catch (error) {
          if (!current() || old.value !== undefined || scene.route !== 'bookshelf') throw error as Error;
          result = await gateway.load(current);
        }
      }
      if (!current() || result === undefined) return false;
      if (result.kind === 'empty' && old.value?.kind === 'populated') {
        this.publishReadFacts(old, generation, 'partial', '当前读回为空，暂保留原书架，可重新读取以核对');
        return false;
      }
      await this.publish(result, scene, filter, generation, !page && !filterOnly, filterOnly, enrich);
      if (start >= 0 && current()) this.ports.endRead(start, 'ready');
      return current();
    } catch (_) {
      if (current()) {
        this.publishReadFacts(old, generation, old.value === undefined ? 'failed' : 'refreshFailed', '无法读取书架内容，请重试。');
        if (start >= 0) this.ports.endRead(start, 'failed');
      }
      return false;
    } finally {
      if (page && current() && this.snapshot.pageLoading) this.updateSnapshot(false);
    }
  }

  private updateSnapshot(pageLoading: boolean, books: ShelfBook[] = this.snapshot.books): void {
    const old = this.snapshot;
    this.snapshot = new BookshelfProjectionSnapshot(old.generation, old.filter, pageLoading, old.value, old.facts, books);
  }

  private publishReadFacts(old: BookshelfProjectionSnapshot, generation: number,
    phase: 'partial' | 'failed' | 'refreshFailed', message: string): void {
    const facts: OperationFacts<BookshelfDataState> = projectOperationFacts({
      phase, generation, value: old.value, canRetry: true, message,
    });
    this.snapshot = new BookshelfProjectionSnapshot(generation, old.filter, false, old.value, facts, old.books);
  }

  private async publish(value: BookshelfDataState, scene: BookshelfProjectionScene, filter: BookshelfFilter,
    generation: number, preserveAnchor: boolean, filterOnly: boolean, enrich: boolean = true): Promise<void> {
    const current = (): boolean => this.current(scene, generation) && sameBookshelfFilter(this.filter(), filter);
    const gateway = new BookshelfFlowGateway(scene.owner, filter);
    let shelf = value.shelf;
    const anchor = this.anchorKey;
    if (preserveAnchor && value.kind === 'populated' && shelf.projectionRevision !== undefined && anchor !== '') {
      const key = (row: ShelfBook): string => JSON.stringify([row.sourceId, row.bookId]);
      const old = this.snapshot.books.find((row: ShelfBook): boolean => key(row) === anchor);
      if (old !== undefined && !shelf.books.some((row: ShelfBook): boolean => key(row) === anchor)) {
        try { shelf = await gateway.loadAnchor(old, this.snapshot.offset, current) ?? shelf; }
        catch (_) { /* The same confirmed first page remains usable. */ }
      }
    }
    if (!current()) return;
    const state: BookshelfDataState = value.kind === 'empty' ? value :
      { kind: 'populated', shelf, continueReading: value.continueReading };
    const newlyAdmitted = !this.snapshot.visualAdmitted && state.kind === 'populated';
    this.snapshot = new BookshelfProjectionSnapshot(generation, filter, false, state,
      projectOperationFacts({ phase: state.kind === 'empty' ? 'empty' : 'succeeded', generation, value: state }));
    if (newlyAdmitted) this.ports.ready();
    if (this.snapshot.revision === '' || sameBookshelfFilter(filter, ALL_BOOKS) && shelf.books.length === shelf.total)
      this.ports.membership(shelf.books);
    else if (scene.route === 'search') this.refreshMembership();
    this.ports.accepted(state, filterOnly, generation);
    if (!enrich || shelf.books.length === 0 || !current()) return;
    void gateway.resolveNames(shelf.books, this.ports.sources(), current).then((books: ShelfBook[]): void => {
      if (current() && books !== shelf.books) this.updateSnapshot(false, books);
    }).catch((): void => { /* The authoritative shelf remains visible. */ });
    void gateway.backfillLocalMetrics(shelf.books, this.snapshot.revision, current).then((changed: boolean): void => {
      if (changed && current()) void this.read(false, false, false, false);
    }).catch((): void => { /* Existing progress remains visible. */ });
  }
}

interface BookshelfRouteScope {
  owner: () => ReaderRuntimeOwner | undefined;
  isCurrentOwner: (owner: ReaderRuntimeOwner | undefined) => boolean;
  route: () => string;
  generation: () => number;
  mounting: () => number;
  retired: () => boolean;
}

function captureBookshelfRoute(scope: BookshelfRouteScope, owner: ReaderRuntimeOwner, route: string,
  navigation: number = scope.generation(), alternate?: string): () => boolean {
  const mount = scope.mounting();
  return (): boolean => {
    const currentRoute = scope.route();
    return (currentRoute === route || currentRoute === alternate) && scope.generation() === navigation &&
      scope.mounting() === mount && !scope.retired() && scope.owner() === owner && scope.isCurrentOwner(owner);
  };
}

export interface BookshelfMutationScope extends BookshelfRouteScope {
  host: () => BookshelfHost;
  instance: () => number;
  readRetainedImport: () => string;
  writeRetainedImport: (serialized: string) => void;
  pickerInputAllowed: () => boolean;
  filter: () => BookshelfFilter;
  invalidate: () => void;
  refreshShelf: () => void;
  apply: (shelf: BookshelfDataState) => void;
  feedback: (message: string, current: () => boolean) => void;
  readSelection: () => Promise<BookshelfState | undefined>;
  shelfProjection: () => BookshelfProjectionSnapshot;
  readingActive: () => boolean;
  selectionMatches: (selection: BookshelfState, current: () => boolean, filter?: BookshelfFilter) => Promise<boolean | undefined>;
  confirmRemoval: (message: string, action: () => void) => void;
  leaveSelection: () => void;
  finishSelection: () => void;
  detailBook: () => ReadingBookDetail | undefined;
  detailSession: () => RemoteReadingSession | undefined;
  inBookshelf: () => boolean;
  detailBlocked: (book: ReadingBookDetail) => boolean;
  detailRemovalSwitchPending: (book: ReadingBookDetail) => boolean;
  setMembership: (membership: boolean) => void;
  refreshSearchMembership: () => void;
  showFailure: (title: string, message: string) => void;
}

export interface BookshelfSelection {
  identity: number;
  navigation: number;
  books: ShelfBook[];
  initialKey: string;
  ready: boolean;
}
interface SelectionOpening { current: () => boolean; filter: BookshelfFilter; source?: BookshelfState; }
interface BookshelfImportFocusReturn { target?: string; isCurrent: () => boolean; }

const EMPTY: BookshelfSelection = { identity: 0, navigation: 0, books: [], initialKey: '', ready: false };
const HIDDEN: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
function selectionKey(book: ShelfBook): string { return book.sourceId + '\u0000' + book.bookId; }

@Observed
export class BookshelfMutationPresentation {
  snapshot = EMPTY_BOOKSHELF_OPERATION_SNAPSHOT;
  selection: BookshelfSelection = EMPTY;
  selectionVerifying = false;
  owner?: ReaderRuntimeOwner = undefined;
  private opening?: SelectionOpening = undefined;
  private selectionSequence = 0;
  private verifyingSingle = false;
  private focus?: BookshelfImportFocusReturn = undefined;
  private focusId = 0;
  private admissions: BookshelfReadableAdmissionSnapshot[] = [];
  private operation?: BookshelfOperationOwner = undefined;
  private unsubscribe?: () => void = undefined;

  private readonly scope: BookshelfMutationScope;
  private readonly navigationSettled: () => void;

  constructor(scope: BookshelfMutationScope, navigationSettled: () => void) {
    this.scope = scope;
    this.navigationSettled = navigationSettled;
  }

  mount(owner: ReaderRuntimeOwner): void {
    const operation = this.scope.host().operations(owner);
    if (operation === undefined || operation === this.operation && this.unsubscribe !== undefined) return;
    this.unsubscribe?.();
    this.unsubscribe = operation.observe(this.scope.instance(), (snapshot?: BookshelfOperationSnapshot,
      admissions?: BookshelfReadableAdmissionSnapshot[]): void => this.accept(owner, snapshot, admissions));
    this.owner = this.unsubscribe === undefined ? undefined : owner;
    this.operation = this.unsubscribe === undefined ? undefined : operation;
    if (this.operation !== undefined) this.accept(owner, this.operation.current());
  }
  private accept(owner: ReaderRuntimeOwner, snapshot?: BookshelfOperationSnapshot,
    admissions?: BookshelfReadableAdmissionSnapshot[]): void {
    if (!this.scope.isCurrentOwner(owner)) return;
    if (snapshot === undefined) {
      if (admissions !== undefined && !this.scope.retired() && this.scope.owner() === owner) this.admissions = admissions;
      return;
    }
    const imported = snapshot.importPresentation;
    // A new runtime has not yet adopted the process's retained import opening.
    if (snapshot.importIdentity !== 0)
      this.scope.writeRetainedImport(imported === undefined ? '' : JSON.stringify(imported));
    if (!this.bound()) return;
    const earlier = this.snapshot;
    this.snapshot = snapshot;
    if (snapshot.generation !== earlier.generation && snapshot.receipt !== undefined) this.scope.invalidate();
    if (snapshot.receipt !== earlier.receipt && snapshot.receipt?.value !== undefined && snapshot.action === 'import' &&
      snapshot.importPresentation?.state === 'result' && this.scope.route() === 'bookshelf' && this.filterCurrent(snapshot.filter))
      this.scope.apply(snapshot.receipt.value);
    if (!snapshot.busy && earlier.busy && snapshot.cleanupWarning !== '' && this.scope.route() === 'bookshelf')
      this.scope.feedback('书籍已移出书架；应用内文件清理未完成', captureBookshelfRoute(this.scope, owner, 'bookshelf'));
    if ((earlier.removalKey !== '' && this.snapshot.removalKey === '') ||
      (earlier.importPresentation !== undefined && this.snapshot.importPresentation === undefined)) this.navigationSettled();
  }
  restore(): void {
    const owner = this.scope.owner();
    if (owner === undefined || this.scope.retired()) return;
    this.mount(owner);
    const operation = this.operation;
    if (operation === undefined || !this.bound()) return;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf');
    const current = (): boolean => route() && this.operation === operation && this.bound();
    operation.presentImport(this.scope.instance(), current, this.scope.pickerInputAllowed, this.scope.readRetainedImport());
    void operation.recoverRemoval(this.scope.filter(), current);
  }
  detach(): void {
    this.focus = undefined;
    this.retireSelection();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.owner = undefined;
    this.operation = undefined;
    this.admissions = [];
  }
  private bound(): boolean {
    return !this.scope.retired() && this.operation?.isObservedBy(this.scope.instance()) === true;
  }

  openSelection(initial: ShelfBook | undefined, fallback: ShelfBook[]): void {
    const owner = this.scope.owner();
    if (owner === undefined) return;
    const navigation = this.scope.generation(), identity = ++this.selectionSequence;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelfMultiSelect', navigation);
    const opening: SelectionOpening = { current: (): boolean => this.selectionSequence === identity && route(), filter: this.scope.filter() };
    this.opening = opening;
    this.selectionVerifying = false;
    const initialKey = initial === undefined ? '' : selectionKey(initial);
    this.selection = { identity, navigation, books: this.visible(fallback, opening.filter), initialKey, ready: false };
    void this.scope.readSelection().then((source: BookshelfState | undefined): void => {
      if (!opening.current() || source === undefined) return;
      opening.source = source;
      this.selection = { identity, navigation, books: this.visible(source.books, opening.filter), initialKey, ready: true };
    }).catch((): void => {
      if (opening.current()) {
        this.scope.feedback('书架读取失败，请重试', opening.current);
        this.scope.leaveSelection();
      }
    });
  }
  retireSelection(): void {
    this.selectionSequence += 1;
    this.opening = undefined;
    this.selectionVerifying = false;
  }

  isSelectionCurrent(identity: number): boolean {
    return identity === this.selection.identity && this.opening?.current() === true;
  }

  requestSingleRemoval(book: ShelfBook): void {
    const projection = this.scope.shelfProjection(), source = projection.value?.shelf, owner = this.scope.owner();
    if (owner === undefined || source === undefined) return;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf');
    const current = (): boolean => {
      const shelf = this.scope.shelfProjection();
      return this.bound() && route() && !this.scope.readingActive() && this.filterCurrent(projection.filter) &&
        shelf.generation === projection.generation && shelf.revision === projection.revision &&
        shelf.books.some((item: ShelfBook): boolean => selectionKey(item) === selectionKey(book) && item.addedAt === book.addedAt);
    };
    if (!current()) return;
    if (!this.available()) {
      this.scope.feedback(this.unavailableRemovalMessage(), current);
      return;
    }
    this.confirmRemoval(bookRemovalConfirmationMessage([book]), source, projection.filter, [book], current, false);
  }
  requestSelectionRemoval(identity: number, keys: string[]): void {
    const opening = this.opening, owner = this.scope.owner();
    const source = opening?.source;
    if (owner === undefined || opening === undefined || source === undefined || !this.isSelectionCurrent(identity) ||
      keys.length === 0 || !this.filterCurrent(opening.filter)) return;
    const current = (): boolean => this.bound() && opening.current() && opening.source === source && this.filterCurrent(opening.filter);
    if (!this.available()) {
      this.scope.feedback(this.unavailableRemovalMessage(), current);
      return;
    }
    const selected = new Set<string>(keys);
    const books = this.selection.books.filter((book: ShelfBook): boolean => selected.has(selectionKey(book)));
    if (books.length !== keys.length) return;
    this.confirmRemoval(bookRemovalConfirmationMessage(books),
      source, opening.filter, books, current, true);
  }
  private unavailableRemovalMessage(): string {
    if (this.snapshot.busy || this.snapshot.batchRemovalBusy || this.snapshot.reconcileBusy) {
      return '书架操作仍在处理，请稍候。';
    }
    if (this.hasUnknownWrite()) {
      const message = this.snapshot.removalMutation?.message?.trim();
      return message !== undefined && message.length > 0 ? message : '上次移除结果待核对，请先核对书架。';
    }
    if (this.verifyingSingle || this.selectionVerifying) return '正在核对书架，请稍候。';
    return '当前无法移除书籍，请稍后重试。';
  }
  private confirmRemoval(prompt: string, source: BookshelfState, filter: BookshelfFilter,
    books: ShelfBook[], current: () => boolean, batch: boolean): void {
    const targets = books.map((book: ShelfBook): BookshelfRemovalTarget => ({ sourceId: book.sourceId, bookId: book.bookId }));
    this.scope.confirmRemoval(prompt,
      (): void => { void this.verifyRemoval(source, filter, targets, current, batch); });
  }
  private async verifyRemoval(source: BookshelfState, filter: BookshelfFilter,
    targets: BookshelfRemovalTarget[], current: () => boolean, batch: boolean): Promise<void> {
    if (!current() || !this.available()) return;
    if (batch) this.selectionVerifying = true;
    else this.verifyingSingle = true;
    let matches: boolean | undefined;
    try { matches = await this.scope.selectionMatches(source, current, filter); }
    catch (_) { if (current()) this.scope.feedback('暂时无法核对书架，请重试', current); }
    finally {
      if (batch && current()) this.selectionVerifying = false;
      if (!batch) this.verifyingSingle = false;
    }
    if (!current() || matches === undefined || !this.available()) return;
    if (!matches) {
      this.scope.feedback('书架已变化，请重新选择', current);
      if (batch) this.openSelection(undefined, source.books);
      else this.scope.refreshShelf();
      return;
    }
    const result = await this.operation?.remove(targets, batch, filter, current);
    if (!current() || result === undefined) return;
    if (result.shelf !== undefined) { this.scope.invalidate(); this.scope.apply(result.shelf); }
    if (batch && result.receipt.receipt.confirmation === 'confirmed') this.scope.finishSelection();
  }

  selectionBusy(): boolean {
    return this.snapshot.batchRemovalBusy || this.snapshot.busy || this.snapshot.reconcileBusy ||
      this.selectionVerifying;
  }
  selectionActionEnabled(identity: number): boolean {
    return this.isSelectionCurrent(identity) && !this.selectionBusy();
  }

  private available(): boolean {
    return this.bound() && !this.verifyingSingle && !this.selectionVerifying && !this.snapshot.busy &&
      !this.snapshot.reconcileBusy && !this.hasUnknownWrite();
  }
  hasUnknownWrite(): boolean {
    return this.scope.isCurrentOwner(this.owner) &&
      (this.snapshot.receipt?.receipt.confirmation === 'unknown' || this.snapshot.removalMutation?.blocked === true);
  }
  private isRemoval(): boolean {
    const method = this.snapshot.removalMutation?.method;
    return method === 'bookshelf.remove' || method === 'bookshelf.removeBatch';
  }
  canContinueRemoval(): boolean {
    return this.scope.isCurrentOwner(this.owner) && this.isRemoval() && !this.snapshot.busy && !this.snapshot.reconcileBusy &&
      this.snapshot.removalMutation?.canContinueOriginal === true;
  }
  recovery(): ReaderRecoveryView {
    if (!this.scope.isCurrentOwner(this.owner)) return HIDDEN;
    const original = this.snapshot.removalMutation;
    if (original?.blocked) return { message: original.message, visible: true,
      canRetry: this.isRemoval() && !this.snapshot.busy && !this.snapshot.reconcileBusy, generation: this.snapshot.generation };
    return this.hasUnknownWrite() ? readerRecoveryView(this.snapshot.receipt) : HIDDEN;
  }
  importRecovery(): ReaderRecoveryView {
    return this.snapshot.action === 'import' ? readerRecoveryView(this.snapshot.receipt) : HIDDEN;
  }
  importBlockMessage(): string {
    return this.snapshot.busy || this.snapshot.reconcileBusy ? '上次书架操作仍在处理，请稍候。' :
      this.hasUnknownWrite() ? '上次操作结果待核对，请先刷新书架。' : '';
  }

  openImport(target?: string): number | undefined {
    const owner = this.owner, operation = this.operation;
    if (owner === undefined || operation === undefined) return undefined;
    const current = captureBookshelfRoute(this.scope, owner, 'bookshelf');
    const identity = operation.presentImport(this.scope.instance(), current, this.scope.pickerInputAllowed);
    if (identity === undefined) return undefined;
    this.focusId = identity;
    this.focus = { target, isCurrent: (): boolean => this.focusId === identity && this.snapshot.importPresentation === undefined && current() };
    return identity;
  }
  importFocusReturn(identity: number): BookshelfImportFocusReturn | undefined { return this.focusId === identity ? this.focus : undefined; }
  closeImport(): void {
    if (this.owner !== undefined && this.scope.isCurrentOwner(this.owner))
      this.operation?.closeImport(this.scope.instance());
  }
  closeImportOnRouteExit(): void {
    if (this.owner !== undefined && this.scope.isCurrentOwner(this.owner))
      this.operation?.closeImportOnRouteExit(this.scope.instance());
  }
  async selectImport(identity: number, navigation: number, mayOpen: () => boolean): Promise<void> {
    const owner = this.owner;
    if (owner === undefined) return;
    const current = (): boolean => mayOpen() && this.importCurrent(owner, identity, navigation);
    if (current()) await this.operation?.importFiles(this.scope.filter(), current);
  }
  importDroppedFiles(drop: BookshelfFileDrop, navigation: number): boolean {
    const owner = this.owner, operation = this.operation;
    if (owner === undefined || operation === undefined) return false;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf', navigation);
    const current = (): boolean => route() && this.scope.pickerInputAllowed();
    if (!current()) return false;
    if (drop.failure !== undefined || drop.uris.length === 0) {
      this.scope.feedback(drop.failure === 'tooManyFiles' ? '一次最多拖入 50 个文件，请分批导入' :
        '没有可读取的本地文件，请重试或从系统文件中选择', current);
      return false;
    }
    if (!operation.canMutate() || operation.current().importPresentation !== undefined) {
      const otherImport = operation.current().importPresentation !== undefined;
      this.scope.feedback(this.importBlockMessage() || (otherImport ? '请先完成当前本地导入，再拖入文件。' :
        '当前无法导入文件，请稍后重试。'), current);
      return false;
    }
    const identity = this.openImport();
    if (identity === undefined) {
      this.scope.feedback('暂时无法导入文件，请重试。', current);
      return false;
    }
    void operation.importFiles(this.scope.filter(),
      (): boolean => current() && this.importCurrent(owner, identity, navigation), drop.uris);
    return true;
  }
  dismissImport(identity: number, navigation: number): void {
    if (this.owner !== undefined && this.importCurrent(this.owner, identity, navigation)) this.closeImport();
  }
  async reconcile(generation: number, identity?: number, navigation: number = this.scope.generation()): Promise<void> {
    await this.readback(generation, navigation, identity, false);
  }
  async continueRemoval(generation: number): Promise<void> {
    if (generation === this.snapshot.generation && this.canContinueRemoval())
      await this.readback(generation, this.scope.generation(), undefined, true);
  }
  private async readback(generation: number, navigation: number, identity: number | undefined, continuing: boolean): Promise<void> {
    const owner = this.owner, operation = this.operation;
    if (owner === undefined || operation === undefined) return;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf', navigation);
    const current = (): boolean => this.bound() && route() && (identity === undefined || this.importCurrent(owner, identity, navigation));
    if (!current()) return;
    const filter = this.scope.filter();
    const read = continuing ? await operation.continueRemoval(generation, filter, current) : await operation.reconcile(generation, filter, current);
    if (current() && read?.value !== undefined) { this.scope.invalidate(); this.scope.apply(read.value); }
  }
  private importCurrent(owner: ReaderRuntimeOwner, identity: number, navigation: number): boolean {
    return this.bound() && captureBookshelfRoute(this.scope, owner, 'bookshelf', navigation)() &&
      this.snapshot.importIdentity === identity && this.snapshot.importPresentation !== undefined;
  }
  private filterCurrent(filter: BookshelfFilter): boolean { return sameBookshelfFilter(this.scope.filter(), filter); }
  private visible(books: ShelfBook[], filter: BookshelfFilter): ShelfBook[] {
    return ShelfBookPresentation.visible(books, '', filter.readingState, filter.sourceKind, filter.contentKind);
  }

  identity(): string {
    const book = this.scope.detailBook();
    return book === undefined ? '' : `${this.scope.mounting()}:${this.scope.generation()}:${JSON.stringify([book.sourceId, book.bookId])}`;
  }

  isCurrent(identity: string | undefined): boolean {
    return identity !== undefined && identity === this.identity() && this.bound() &&
      this.scope.isCurrentOwner(this.scope.owner()) && this.scope.route() === 'detail';
  }

  admission(book: ReadingBookDetail): BookshelfReadableAdmissionSnapshot {
    const key = this.key(book);
    return this.admissions.find((snapshot: BookshelfReadableAdmissionSnapshot): boolean => snapshot.key === key) ?? EMPTY_READABLE_ADMISSION;
  }

  readingMembership(): ReadingEntryMembership {
    const book = this.scope.detailBook();
    const admission = book === undefined ? EMPTY_READABLE_ADMISSION : this.admission(book);
    const operation = this.snapshot;
    return { generation: JSON.stringify([operation.generation, admission.generation]),
      blocked: operation.busy || operation.removalKey.length > 0 || admission.adding || admission.cancelling ||
        admission.confirmation === 'unknown', value: this.scope.inBookshelf() };
  }

  removing(): boolean { return this.snapshot.removalKey.length > 0; }

  mutationEnabled(book: ReadingBookDetail): boolean {
    return !this.scope.detailBlocked(book) && !this.removing() && !this.snapshot.busy && !this.snapshot.reconcileBusy && !this.hasUnknownWrite() &&
      !this.admission(book).canRetryCancellation;
  }

  sourceSwitchEnabled(book: ReadingBookDetail): boolean {
    return book.sourceId !== 'local' && !this.removing() && !this.admission(book).adding;
  }

  message(book: ReadingBookDetail): string {
    const admission = this.admission(book);
    if (admission.canRetryCancellation || admission.confirmation === 'unknown') return '';
    if (this.matchesRemoval(book) && this.recovery().visible) return '';
    if (book.sourceId === 'local' && !this.scope.inBookshelf()) return '本地书已移除，如需继续阅读，请重新导入文件。';
    return admission.message;
  }

  addRecovery(): ReaderRecoveryView | undefined {
    const book = this.scope.detailBook();
    if (book === undefined || this.scope.route() !== 'detail') return undefined;
    const admission = this.admission(book);
    const retry = admission.canRetryCancellation === true;
    return retry || admission.confirmation === 'unknown' ?
      { message: admission.message, visible: true, canRetry: retry, generation: admission.generation } : undefined;
  }

  retryCancellation(identity: string, generation: number): void {
    const recovery = this.addRecovery();
    if (recovery?.canRetry && recovery.generation === generation) this.cancel(identity);
  }

  removalRecovery(): ReaderRecoveryView | undefined {
    const book = this.scope.detailBook();
    return book !== undefined && this.scope.route() === 'detail' && this.matchesRemoval(book) && this.hasUnknownWrite() ?
      this.recovery() : undefined;
  }

  reconciliationBusy(): boolean { return this.snapshot.reconcileBusy; }
  operationGeneration(): number { return this.snapshot.generation; }

  request(identity: string | undefined): void {
    const book = this.scope.detailBook();
    if (!this.isCurrent(identity) || book === undefined) return;
    if (!this.canMutate(book)) {
      if (this.scope.inBookshelf()) this.scope.showFailure('未能移除书籍', this.unavailableRemovalMessage());
      return;
    }
    if (this.scope.inBookshelf()) {
      if (!this.admitDetailRemoval(identity, book)) return;
      this.scope.confirmRemoval(bookRemovalConfirmationMessage([book]), (): void => {
        if (!this.isCurrent(identity) || !this.scope.inBookshelf()) return;
        if (!this.canMutate(book)) {
          this.scope.showFailure('未能移除书籍', this.unavailableRemovalMessage());
          return;
        }
        if (this.admitDetailRemoval(identity, book)) this.removeDetail(book);
      });
    } else if (book.sourceId !== 'local') {
      this.operateReadable(book, false);
    }
  }

  private admitDetailRemoval(identity: string | undefined, book: ReadingBookDetail): boolean {
    if (!this.scope.detailRemovalSwitchPending(book)) return true;
    this.scope.feedback('此书正在确认换源。打开正文完成切换后，即可移出书架。', (): boolean => this.isCurrent(identity));
    return false;
  }

  cancel(identity: string | undefined): void {
    const book = this.scope.detailBook();
    if (book !== undefined && this.isCurrent(identity)) this.operateReadable(book, true);
  }

  canContinueDetailRemoval(): boolean {
    const book = this.scope.detailBook();
    return book !== undefined && this.scope.route() === 'detail' && this.matchesRemoval(book) &&
      this.canContinueRemoval();
  }

  async continueDetailRemoval(expected: number, identity: string): Promise<void> {
    if (!this.canContinueDetailRemoval()) return;
    await this.settleDetailRemovalRead(expected, identity, (current) =>
      this.operation?.continueRemoval(expected, this.scope.filter(), current));
  }

  async reconcileDetail(expected: number, identity: string): Promise<void> {
    const book = this.scope.detailBook();
    if (book === undefined || !this.hasUnknownWrite() || !this.matchesRemoval(book)) return;
    await this.settleDetailRemovalRead(expected, identity, (current) =>
      this.operation?.reconcile(expected, this.scope.filter(), current));
  }

  private async settleDetailRemovalRead(
    expected: number,
    identity: string,
    execute: (current: () => boolean) => Promise<PersistedReceiptProjection<BookshelfDataState> | undefined> | undefined,
  ): Promise<void> {
    const owner = this.owner, book = this.scope.detailBook();
    if (!this.isCurrent(identity) || owner === undefined || book === undefined ||
      expected !== this.snapshot.generation) return;
    const admitted = this.detailAdmission(owner, book);
    const current = (): boolean => this.isCurrent(identity) && admitted() && expected === this.snapshot.generation;
    const read = await execute(current);
    if (!current() || read === undefined) return;
    this.projectRemovalConfirmation(read.receipt.confirmation === 'confirmed', read.value);
  }

  private projectRemovalConfirmation(confirmed: boolean, shelf: BookshelfDataState | undefined): void {
    if (confirmed) {
      this.scope.setMembership(false);
      if (shelf !== undefined) {
        this.scope.invalidate();
        this.scope.apply(shelf);
      } else this.scope.refreshShelf();
      this.scope.refreshSearchMembership();
    } else if (shelf !== undefined) this.scope.apply(shelf);
  }

  private key(book: ReadingBookDetail): string { return `${book.sourceId}\u0000${book.bookId}`; }

  private sameBook(book: ReadingBookDetail): boolean {
    const current = this.scope.detailBook();
    return current?.sourceId === book.sourceId && current?.bookId === book.bookId;
  }

  private matchesRemoval(book: ReadingBookDetail): boolean {
    const original = this.snapshot.removalMutation;
    return this.snapshot.action === 'remove' && original?.method === 'bookshelf.remove' &&
      original.sourceId === book.sourceId && original.bookId === book.bookId;
  }

  private canMutate(book: ReadingBookDetail): boolean {
    return this.scope.route() === 'detail' && this.sameBook(book) &&
      (book.sourceId !== 'local' || this.scope.inBookshelf()) && this.mutationEnabled(book);
  }

  private detailAdmission(owner: ReaderRuntimeOwner, book: ReadingBookDetail, retainThroughDirectory: boolean = false): () => boolean {
    const current = captureBookshelfRoute(this.scope, owner, 'detail', undefined, retainThroughDirectory ? 'directory' : undefined);
    return (): boolean => this.bound() && current() && this.sameBook(book);
  }

  private operateReadable(book: ReadingBookDetail, cancel: boolean): void {
    const owner = this.owner, operation = this.operation;
    if (owner === undefined || operation === undefined || !this.scope.isCurrentOwner(owner)) return;
    const session = this.scope.detailSession();
    if (!cancel && session !== undefined && (session.identity.sourceId !== book.sourceId || session.identity.bookId !== book.bookId)) {
      this.scope.showFailure('加入书架失败', '书籍详情已变更，请重新打开详情后再加入书架。');
      return;
    }
    const current = this.detailAdmission(owner, book, true);
    const project = (effect: BookshelfReadableAdmissionEffect): void => {
      const membership = effect.membership;
      if (membership !== undefined) this.scope.setMembership(membership);
      if (membership === true) this.scope.refreshShelf();
      if (membership === true || effect.duplicate) this.scope.refreshSearchMembership();
    };
    if (cancel) { void operation.cancelReadable(book.sourceId, book.bookId, current, project); return; }
    const metadata = session?.book ?? book;
    void operation.addReadable({ sourceId: book.sourceId, bookId: book.bookId, title: metadata.title, author: metadata.author,
      coverUrl: metadata.coverUrl, intro: metadata.intro, kind: metadata.kind, lastChapter: metadata.lastChapter }, current, project);
  }

  private removeDetail(book: ReadingBookDetail): void {
    const owner = this.scope.owner();
    if (owner === undefined || !this.scope.isCurrentOwner(owner)) return;
    const current = this.detailAdmission(owner, book);
    const operation = this.operation;
    if (operation === undefined) {
      if (current()) this.scope.showFailure('未能移除书籍', this.unavailableRemovalMessage());
      return;
    }
    void operation.remove([{ sourceId: book.sourceId, bookId: book.bookId }], false, this.scope.filter(), current).then((outcome): void => {
      if (!current()) return;
      if (outcome === undefined || outcome.receipt.receipt.confirmation === 'undispatched') {
        this.scope.showFailure('未能移除书籍', outcome?.receipt.receipt.message || this.unavailableRemovalMessage());
        return;
      }
      this.projectRemovalConfirmation(outcome.receipt.receipt.confirmation === 'confirmed', outcome.shelf);
    }).catch((): void => {
      if (current()) this.scope.showFailure('未能移除书籍', this.unavailableRemovalMessage());
    });
  }
}

export type BookshelfDetailPresentation = BookshelfMutationPresentation;
