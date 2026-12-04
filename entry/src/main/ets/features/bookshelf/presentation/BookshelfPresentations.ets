import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT, BookshelfHost, type BookshelfManagementSnapshot } from '../application/BookshelfHost';
import { type BookshelfBatchGroupResult, uniqueBooksByIdentity } from '../application/BookshelfManagementOrchestrator';
import type { BookGroup } from '../application/BookshelfManagementIntentStore';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ShelfBook, BookshelfState } from '../../../app/ReaderCoreGatewayTypes';
import { errorMessageOf, localReadFailureSummary } from '../../../common/ErrorMessage';
import { readerRecoveryView } from '../../../app/ReaderRecoveryProjection';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import {
  BookshelfCatalogOwner,
  type BookshelfCatalogBinding,
  type BookshelfCatalogSnapshot,
  type BookshelfDataState,
  type BookshelfFilter,
  BookshelfProjectionOwner,
  type BookshelfProjectionBinding,
  type BookshelfProjectionSnapshot,
  type BookshelfRemovalTarget,
  type BookshelfRemoveBatchOutcome,
  type BookshelfRemoveOutcome,
  EMPTY_BOOKSHELF_OPERATION_SNAPSHOT,
  type BookshelfOperationSnapshot,
  LOCAL_IMPORT_PRESENTATION_KEY,
  EMPTY_READABLE_ADMISSION,
  type BookshelfReadableAdmissionEffect,
  type BookshelfReadableAdmissionSnapshot,
} from '../application/BookshelfFlowGateway';
import { readerPageInitialHeaderHeight } from '../../../ui/foundation/ReaderHeaderSpecs';
import { bookshelfSourceDisplayName, type BookshelfNamedSource, type BookshelfSourceNameCandidate } from '../../../common/BookshelfSourceNameProjection';
import { ShelfBookPresentation } from './ShelfBookPresentation';
import type { BookshelfFileDrop } from '../application/LocalBookImportGateway';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import type { ReadingEntryMembership } from '../../reading/application/ReadingEntryHost';

export interface BookshelfDetailReturnFocus {
  readonly sourceId: string;
  readonly bookId: string;
  readonly listMore: boolean;
}

/** Route-owned transient viewport, separate from the durable projection choice. */
export class BookshelfViewState {
  // First entry keeps optional filters collapsed; subsequent route returns
  // preserve the user's explicit expand/collapse choice.
  filterExpanded: boolean = false;
  filterMeasuredHeight: number = 0;
  anchorKey: string = '';
  /** A native viewport sample exists; zero is also a valid saved offset. */
  anchorCaptured: boolean = false;
  anchorOffset: number = 0;
  anchorItemY: number = 0;
}

export interface BookRemovalDialogHandle {
  open: () => void;
  close: () => boolean;
}

export type BookRemovalDialogPhase = 'open' | 'close';
type BookRemovalDialogDiagnostic = (phase: BookRemovalDialogPhase, error: Object) => void;
type BookRemovalDialogFactory = (message: string, id: number) => BookRemovalDialogHandle;

interface BookRemovalOpening {
  readonly id: number;
  readonly current: () => boolean;
  readonly action: () => void;
  readonly diagnostic: BookRemovalDialogDiagnostic;
  dialog?: BookRemovalDialogHandle;
}

/** Owns the confirmation opening. Bookshelf operation owners still admit writes. */
export class BookRemovalDialogPresentation {
  private sequence: number = 0;
  private opening: BookRemovalOpening | undefined;
  private createDialog: BookRemovalDialogFactory | undefined;

  isOpen(): boolean {
    return this.opening !== undefined;
  }

  attach(createDialog: BookRemovalDialogFactory): () => void {
    this.dismiss();
    this.createDialog = createDialog;
    return (): void => {
      if (this.createDialog !== createDialog) return;
      this.createDialog = undefined;
      this.dismiss();
    };
  }

  open(message: string, current: () => boolean, action: () => void, diagnostic: BookRemovalDialogDiagnostic): void {
    const createDialog = this.createDialog;
    if (createDialog === undefined || this.opening !== undefined || !current()) return;
    const opening: BookRemovalOpening = { id: ++this.sequence, current, action, diagnostic };
    this.opening = opening;
    try {
      opening.dialog = createDialog(message, opening.id);
      opening.dialog.open();
    } catch (error) {
      this.dismiss(opening.id);
      diagnostic('open', error as Object);
    }
  }

  dismiss(id?: number): boolean {
    const opening = this.opening;
    if (opening === undefined || (id !== undefined && opening.id !== id)) return false;
    this.opening = undefined;
    try {
      return opening.dialog?.close() ?? true;
    } catch (error) {
      opening.diagnostic('close', error as Object);
      return false;
    }
  }

  nativeDismissed(id: number): void {
    if (this.opening?.id === id) this.opening = undefined;
  }

  confirm(id?: number): void {
    const opening = this.opening;
    if (opening === undefined || (id !== undefined && opening.id !== id)) return;
    if (this.dismiss(opening.id) && this.sequence === opening.id && opening.current()) opening.action();
  }
}

interface BookshelfManagementOpening {
  owner: ReaderRuntimeOwner;
  host: BookshelfHost;
  identity: string;
  routeCurrent: () => boolean;
}

@Observed
export class BookshelfManagementPresentation {
  snapshot: BookshelfManagementSnapshot = EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT;
  identity: string = '';
  private opening: BookshelfManagementOpening | undefined;

  open(owner: ReaderRuntimeOwner, host: BookshelfHost, identity: string, routeCurrent: () => boolean): void {
    this.retire();
    const opening: BookshelfManagementOpening = { owner, host, identity, routeCurrent };
    this.opening = opening;
    this.identity = identity;
    if (host.bindManagement(owner, identity, (): boolean => this.opening === opening && routeCurrent())) {
      host.openManagement(identity);
    } else {
      this.retire();
    }
  }

  host(identity: string): BookshelfHost | undefined {
    const opening = this.opening;
    if (opening === undefined || identity !== opening.identity || !opening.routeCurrent() ||
      !opening.host.isManagementPresentationCurrent(opening.owner, identity)) return undefined;
    return opening.host;
  }

  accept(snapshot: BookshelfManagementSnapshot): void {
    if (this.host(this.identity) !== undefined) this.snapshot = snapshot;
  }

  retire(): void {
    const opening = this.opening;
    this.opening = undefined;
    this.identity = '';
    opening?.host.detachManagementPresentation();
  }
}

const MIXED_BOOKSHELF_GROUP = '\u0000mixed-bookshelf-group';

interface BookshelfGroupOpening {
  readonly owner: ReaderRuntimeOwner;
  readonly books: ShelfBook[];
  readonly identity: string;
  readonly isRouteCurrent: () => boolean;
  readonly onApplied: () => void;
  readonly onNotice: (message: string, isCurrent: () => boolean) => void;
  readonly focusTarget?: string;
  readonly canRestoreFocus: () => boolean;
}

export interface BookshelfGroupFocusReturn {
  readonly target?: string;
  readonly isCurrent: () => boolean;
}

/** The temporary group dialog attaches to the existing runtime management
 * lane. Its opening and recovery projection expire independently of the write. */
@Observed
export class BookshelfGroupPresentation {
  book: ShelfBook | undefined;
  identity: string = '';
  assigning: boolean = false;
  snapshot: BookshelfManagementSnapshot = EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT;
  private sequence: number = 0;
  private opening: BookshelfGroupOpening | undefined;
  private host: BookshelfHost | undefined;

  open(owner: ReaderRuntimeOwner, book: ShelfBook, routeIdentity: string, isRouteCurrent: () => boolean,
    onApplied: () => void, onNotice: (message: string, isCurrent: () => boolean) => void,
    focusTarget?: string, canRestoreFocus: () => boolean = (): boolean => true): void {
    this.openMany(owner, [book], routeIdentity, isRouteCurrent, onApplied, onNotice, focusTarget, canRestoreFocus);
  }

  openMany(owner: ReaderRuntimeOwner, books: ShelfBook[], routeIdentity: string, isRouteCurrent: () => boolean,
    onApplied: () => void, onNotice: (message: string, isCurrent: () => boolean) => void,
    focusTarget?: string, canRestoreFocus: () => boolean = (): boolean => true): void {
    if (books.length === 0 || this.assigning || !isRouteCurrent()) return;
    const uniqueBooks = uniqueBooksByIdentity(books);
    if (uniqueBooks.length === 0) return;
    this.retire();
    const identity = JSON.stringify([routeIdentity, ++this.sequence, ...uniqueBooks.map((book: ShelfBook): string => `${book.sourceId}\u0000${book.bookId}`)]);
    this.opening = { owner, books: uniqueBooks, identity, isRouteCurrent, onApplied, onNotice, focusTarget, canRestoreFocus };
    // Bind from the observed instance, so async snapshots use its reactive setter.
    const host = this.host ?? new BookshelfHost((snapshot: BookshelfManagementSnapshot): void => {
      if (this.opening?.isRouteCurrent() === true) this.snapshot = snapshot;
    }, (): boolean => this.opening?.isRouteCurrent() === true);
    this.host = host;
    if (!host.bindManagement(owner, identity, (): boolean => this.opening?.identity === identity && isRouteCurrent()))
      return this.retire();
    this.book = uniqueBooks[0];
    this.identity = identity;
    host.openManagement(identity);
  }

  retire(): void {
    this.opening = undefined;
    this.identity = '';
    this.book = undefined;
    this.assigning = false;
    this.snapshot = EMPTY_BOOKSHELF_MANAGEMENT_SNAPSHOT;
    this.host?.detachManagementPresentation();
  }

  back(): boolean {
    if (this.identity.length === 0) return false;
    if (!this.assigning) this.retire();
    return true;
  }

  dismiss(identity: string): void {
    if (!this.assigning && this.isCurrent(identity)) this.retire();
  }

  captureFocusReturn(identity: string): BookshelfGroupFocusReturn | undefined {
    const opening = this.opening;
    if (opening === undefined || opening.identity !== identity) return undefined;
    const sequence = this.sequence;
    return { target: opening.focusTarget, isCurrent: (): boolean =>
      this.sequence === sequence && this.opening === undefined && opening.isRouteCurrent() && opening.canRestoreFocus() };
  }

  private isCurrent(identity: string): boolean {
    const opening = this.opening;
    return opening !== undefined && opening.identity === identity && this.identity === identity &&
      opening.isRouteCurrent() && this.host?.isManagementPresentationCurrent(opening.owner, identity) === true;
  }

  canContinue(expected: number): boolean {
    const mutation = this.snapshot.managementMutation;
    return this.snapshot.receipt?.facts.generation === expected && !this.snapshot.busy &&
      mutation?.canContinueOriginal === true && mutation.method === 'bookshelf.group.assign' &&
      mutation.sourceId === this.book?.sourceId && mutation.bookId === this.book?.bookId;
  }

  recovery(expected: number): ReaderRecoveryView {
    const receipt = this.snapshot.receipt;
    const mutation = this.snapshot.managementMutation;
    if (receipt === undefined || receipt.facts.generation !== expected ||
      (receipt.receipt.confirmation === 'confirmed' && mutation?.blocked !== true))
      return { message: '', visible: false, canRetry: false, generation: expected };
    const view = readerRecoveryView(receipt, this.snapshot.readFacts);
    return mutation?.blocked === true && mutation.message.length > 0 ?
      { message: `${view.message}：${mutation.message}`, visible: true, canRetry: view.canRetry || !this.snapshot.busy, generation: expected } : view;
  }

  reconcile(identity: string, expected: number, continuing: boolean = false): void {
    if (!this.isCurrent(identity) || this.snapshot.receipt?.facts.generation !== expected) return;
    if (continuing) {
      if (this.canContinue(expected)) this.host?.continueOriginalManagement(expected, identity);
    } else {
      this.host?.reconcileManagement(expected, identity);
    }
  }

  currentGroup(): string {
    const opening = this.opening;
    if (opening === undefined) return '';
    const currentGroup = (admitted: ShelfBook): string => {
      const book = this.snapshot.data.books.find((row: ShelfBook): boolean =>
        row.sourceId === admitted.sourceId && row.bookId === admitted.bookId);
      return ((book ?? admitted).group ?? '').trim();
    };
    const first = currentGroup(opening.books[0]);
    return opening.books.every((book: ShelfBook): boolean => currentGroup(book) === first) ? first : MIXED_BOOKSHELF_GROUP;
  }

  async assignGroup(identity: string, group: string): Promise<void> {
    const opening = this.opening;
    const host = this.host;
    const current = (): boolean => this.isCurrent(identity);
    if (opening === undefined || host === undefined || !current() || this.assigning ||
      this.snapshot.busy || this.snapshot.mutationBlocked === true) return;
    if (group === this.currentGroup()) { this.dismiss(identity); return; }
    if (group !== '' && !this.snapshot.data.groups.some((candidate: BookGroup): boolean => candidate.groupName === group)) return;
    const priorGeneration = this.snapshot.receipt?.facts.generation;
    this.assigning = true;
    try {
      const result = opening.books.length > 1
        ? await host.assignBooksGroup(opening.books, group, identity)
        : await host.assignBookGroup(opening.books[0], group, identity);
      if (!current() || result?.receipt?.receipt.confirmation !== 'confirmed' ||
        result.receipt.facts.generation === priorGeneration || result.managementMutation?.blocked === true ||
        (opening.books.length > 1 && (result.batchGroupResults.length !== opening.books.length ||
          result.batchGroupResults.some((row: BookshelfBatchGroupResult): boolean => row.confirmation !== 'confirmed')))) return;
      if (result.receipt.receipt.fact === 'confirmedRefreshFailed') opening.onNotice('分组已保存，列表刷新失败', current);
      opening.onApplied();
      this.retire();
    } catch (error) {
      if (!current()) return;
      hilog.error(0x5244, 'Reader', 'Group selection failed: %{private}s', errorMessageOf(error));
      opening.onNotice('分组操作暂不可用，请重新打开核对', current);
    } finally {
      if (this.identity === identity) this.assigning = false;
    }
  }
}

const DOMAIN = 0x5244;
const CATALOG_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

export interface BookshelfCatalogPorts {
  scene: () => BookshelfProjectionScene | undefined;
  catalog: (owner: ReaderRuntimeOwner) => BookshelfCatalogOwner | undefined;
  automaticAllowed: () => boolean;
  revision: () => string;
  filter: () => BookshelfFilter;
  project: (state: BookshelfDataState) => void;
  prefetch: (session: RemoteReadingSession, current: () => boolean, owner: ReaderRuntimeOwner) => Promise<void>;
  feedback: (message: string, current: () => boolean) => void;
}

@Observed
export class BookshelfCatalogPresentation {
  snapshot: BookshelfCatalogSnapshot = { generation: 0, manualRunning: false,
    automaticRunning: false, done: 0, total: 0, readbackFailed: false };
  private owner: BookshelfCatalogOwner | undefined;
  private binding: BookshelfCatalogBinding | undefined;
  private feedbackKey: string = '';

  private readonly ports: BookshelfCatalogPorts;
  constructor(ports: BookshelfCatalogPorts) { this.ports = ports; }

  private attach(): void {
    const ports = this.ports, scene = ports.scene();
    if (scene === undefined || scene.route !== 'bookshelf') return;
    const owner = ports.catalog(scene.owner);
    if (owner === undefined) return;
    const identity = JSON.stringify([scene.instance, scene.mounting, scene.navigation, 'shelf-catalog']);
    if (this.owner === owner && this.binding?.identity === identity) return;
    this.retire();
    const current = (): boolean => sameBookshelfProjectionScene(scene, ports.scene());
    const binding: BookshelfCatalogBinding = { identity, current,
      automaticAllowed: ports.automaticAllowed, revision: ports.revision, filter: ports.filter,
      project: ports.project,
      prefetch: (session: RemoteReadingSession, live: () => boolean): Promise<void> => ports.prefetch(session, live, scene.owner),
      diagnostic: (message: string): void => hilog.warn(DOMAIN, 'Reader', '%{private}s', message),
      emit: (snapshot: BookshelfCatalogSnapshot): void => this.publish(snapshot, current),
    };
    this.owner = owner;
    this.binding = binding;
    owner.attach(binding);
  }

  retire(): void {
    this.owner?.detach(this.binding?.identity ?? '');
    this.owner = undefined;
    this.binding = undefined;
    const snapshot = this.snapshot;
    if (snapshot.manualRunning || snapshot.automaticRunning) {
      this.snapshot = { generation: snapshot.generation, manualRunning: false, automaticRunning: false,
        done: snapshot.done, total: snapshot.total, readbackFailed: snapshot.readbackFailed,
        facts: snapshot.facts, seeds: snapshot.seeds };
    }
  }

  automatic(books: ShelfBook[]): void {
    this.attach();
    if (this.binding?.current() === true) this.owner?.automatic(books, this.binding, CATALOG_REFRESH_INTERVAL_MS);
  }

  manual(books: ShelfBook[]): void {
    this.attach();
    if (this.binding?.current() === true) this.owner?.manual(books, this.binding, CATALOG_REFRESH_INTERVAL_MS);
  }

  async reconcile(generation: number): Promise<void> {
    this.attach();
    if (this.binding?.current() === true) await this.owner?.reconcile(generation, this.binding);
  }

  private publish(snapshot: BookshelfCatalogSnapshot, current: () => boolean): void {
    this.snapshot = snapshot;
    const facts = snapshot.facts;
    if (snapshot.manualRunning || snapshot.automaticRunning || facts === undefined || facts.fact === 'current') {
      this.feedbackKey = '';
      return;
    }
    if (!current() || (facts.fact !== 'refreshFailed' && facts.fact !== 'failed' && facts.fact !== 'partial')) return;
    const message = facts.message ?? '刷新失败，保留已有书架';
    const key = `${facts.generation}:${message}`;
    if (key === this.feedbackKey) return;
    this.feedbackKey = key;
    try { this.ports.feedback(message, current); } catch (_) { /* Refresh-failure toast is best-effort; the shelf keeps its existing rows. */ }
  }
}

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
  projection: (owner: ReaderRuntimeOwner) => BookshelfProjectionOwner | undefined;
  sources: () => BookshelfNamedSource[][];
  membership: (books: ShelfBook[]) => void;
  accepted: (state: BookshelfDataState) => void;
  ready: () => void;
  beginRead: () => number;
  endRead: (startedAt: number, status: string) => void;
}

@Observed
export class BookshelfReadPresentation {
  snapshot: BookshelfProjectionSnapshot = { generation: 0,
    filter: { readingState: 'all', sourceKind: 'all', contentKind: 'all' },
    booksFilter: { readingState: 'all', sourceKind: 'all', contentKind: 'all' },
    books: [], revision: '', matchedTotal: 0, offset: 0, hasOnlineBooks: false,
    pageLoading: false, visualAdmitted: false, coreEmpty: false };
  readonly viewState: BookshelfViewState = new BookshelfViewState();
  failed: boolean = false;
  headerBottom: number = readerPageInitialHeaderHeight('bookshelf');
  headerScrolled: boolean = false;
  noticeHeight: number = 0;
  scrollTopToken: number = 0;
  private owner: BookshelfProjectionOwner | undefined;
  private binding: BookshelfProjectionBinding | undefined;
  private deliveredIdentity: string = '';

  private readonly ports: BookshelfReadPorts;
  constructor(ports: BookshelfReadPorts) { this.ports = ports; }

  noticeTopInset(): number {
    return this.noticeHeight > 0 ? this.noticeHeight + 8 : 0;
  }

  canCheckUpdates(): boolean {
    const snapshot = this.snapshot;
    return snapshot.visualAdmitted && (snapshot.revision.length > 0 ?
      snapshot.hasOnlineBooks : snapshot.books.some((book: ShelfBook): boolean => book.sourceId !== 'local'));
  }

  filter(): BookshelfFilter {
    return { readingState: 'all', sourceKind: AppStorage.get<string>('readerBookshelfSourceFilter') ?? 'all',
      contentKind: AppStorage.get<string>('readerBookshelfContentFilter') ?? 'all' };
  }

  sourceDisplayName(sourceId: string, persistedName: string, candidate?: BookshelfSourceNameCandidate): string {
    return bookshelfSourceDisplayName(sourceId, persistedName, this.ports.sources(), candidate);
  }

  refreshForFilter(): void {
    if (this.ports.scene()?.route !== 'bookshelf') return;
    this.viewState.anchorKey = '';
    this.viewState.anchorOffset = 0;
    this.viewState.anchorCaptured = false;
    this.refresh();
  }

  attach(): void {
    const ports = this.ports, scene = ports.scene();
    if (scene === undefined) return;
    const owner = ports.projection(scene.owner);
    if (owner === undefined) return;
    const identity = JSON.stringify([scene.instance, scene.mounting, scene.navigation, scene.route, 'shelf-projection']);
    if (this.owner === owner && this.binding?.identity === identity) return;
    this.retire();
    this.owner = owner;
    const binding: BookshelfProjectionBinding = { identity,
      current: (): boolean => sameBookshelfProjectionScene(scene, ports.scene()),
      anchorKey: (): string => this.viewState.anchorKey, sources: ports.sources, membership: ports.membership,
      membershipNeeded: (): boolean => scene.route === 'search', accepted: ports.accepted,
      emit: (snapshot: BookshelfProjectionSnapshot): void => {
        if (!binding.current() || this.binding !== binding) return;
        const filter = this.filter();
        if (snapshot.filter.sourceKind !== filter.sourceKind ||
          (snapshot.filter.contentKind ?? 'all') !== (filter.contentKind ?? 'all')) return;
        const newlyAdmitted = !this.snapshot.visualAdmitted && snapshot.visualAdmitted;
        if (this.snapshot !== snapshot) this.snapshot = snapshot;
        this.deliveredIdentity = identity;
        this.failed = snapshot.facts?.fact === 'failed' || (snapshot.facts?.fact === 'partial' && !snapshot.visualAdmitted);
        if (newlyAdmitted) ports.ready();
      },
      failed: (error: Error): void => hilog.warn(DOMAIN, 'Reader', 'Bookshelf projection: %{private}s', error.message),
      readFailure: (error: Object, attempt: number): void => hilog.error(DOMAIN, 'Reader',
        'Bookshelf main read failed attempt=%{public}d summary=%{public}s detail=%{private}s',
        attempt, localReadFailureSummary(error), errorMessageOf(error)) };
    this.binding = binding;
    owner.attach(binding);
  }

  retire(): void {
    this.owner?.detach(this.binding?.identity ?? '');
    this.owner = undefined;
    this.binding = undefined;
    this.deliveredIdentity = '';
  }

  refresh(): void {
    void this.performRefresh();
  }

  async refreshAndWait(timeoutMs: number = 120): Promise<boolean> {
    const refreshPromise = this.performRefresh();
    if (timeoutMs <= 0) return refreshPromise;
    return await Promise.race([
      refreshPromise,
      new Promise<boolean>((resolve): void => {
        setTimeout((): void => resolve(false), timeoutMs);
      }),
    ]);
  }

  private async performRefresh(): Promise<boolean> {
    this.attach();
    const owner = this.owner, binding = this.binding, ports = this.ports;
    if (owner === undefined || binding === undefined || !binding.current()) return false;
    let startedAt = -1;
    try { startedAt = ports.beginRead(); } catch (_) { /* Read timing diagnostic is optional; startedAt stays -1 and refresh proceeds. */ }
    try {
      const result = await owner.refresh(this.filter(), binding,
        ports.scene()?.route === 'bookshelf' && !this.snapshot.visualAdmitted && !this.snapshot.coreEmpty, false);
      if (this.binding !== binding || !binding.current()) return false;
      const fact = result?.facts.fact;
      const ready = fact === 'current' || fact === 'empty';
      try { if (ready || fact === 'failed' || fact === 'refreshFailed') ports.endRead(startedAt, ready ? 'ready' : 'failed'); }
      catch (_) { /* A timing sink does not participate in the read. */ }
      return ready;
    } catch (_) { return false; }
  }

  refreshMembership(): void {
    this.attach();
    if (this.binding?.current() === true) void this.owner?.refreshMembership(this.binding);
  }

  page(previous: boolean): void {
    if (this.ports.scene()?.route !== 'bookshelf') return;
    this.attach();
    if (this.binding?.current() === true) void this.owner?.page(previous, this.binding);
  }

  async selection(): Promise<BookshelfState | undefined> {
    if (this.binding !== undefined) return this.owner?.selection(this.binding, this.filter());
    return undefined;
  }

  containsVisibleBook(book: ShelfBook): boolean {
    const filter = this.filter();
    const candidate = this.snapshot.books.find((entry: ShelfBook): boolean =>
      entry.sourceId === book.sourceId && entry.bookId === book.bookId && entry.addedAt === book.addedAt);
    return candidate !== undefined &&
      ShelfBookPresentation.visible([candidate], '', filter.readingState, filter.sourceKind, filter.contentKind).length > 0;
  }

  async selectionMatches(selection: BookshelfState, current: () => boolean, filter?: BookshelfFilter): Promise<boolean | undefined> {
    if (this.binding !== undefined) return this.owner?.selectionMatches(selection, this.binding, current, filter);
    return undefined;
  }

  invalidate(): void {
    this.attach();
    if (this.binding?.current() === true) this.owner?.invalidate();
  }

  accept(state: BookshelfDataState, refreshOnly: boolean = false, preserveAnchor: boolean = true): void {
    this.attach();
    if (this.binding?.current() === true)
      this.owner?.accept(state, this.filter(), this.binding, refreshOnly, preserveAnchor);
  }

  recovery(): ReaderRecoveryView {
    const facts = this.snapshot.facts;
    if (this.hasCurrentRead() && this.snapshot.visualAdmitted && (facts?.fact === 'refreshFailed' || facts?.fact === 'partial'))
      return readerRecoveryView(undefined, facts);
    return readerRecoveryView();
  }

  retry(generation: number): void {
    if (this.hasCurrentRead() && generation === this.snapshot.generation && generation === this.snapshot.facts?.generation &&
      this.snapshot.facts?.canRetry === true) this.refresh();
  }

  private hasCurrentRead(): boolean {
    const binding = this.binding;
    return binding !== undefined && this.deliveredIdentity === binding.identity &&
      binding.current() && this.ports.scene()?.route === 'bookshelf';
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
}

export interface BookshelfRemovalDispatch {
  generation: number;
  outcome: Promise<BookshelfRemoveOutcome | BookshelfRemoveBatchOutcome | undefined>;
}

interface Selection {
  identity: number;
  books: ShelfBook[];
  initialKey: string;
  ready: boolean;
}
interface SelectionOpening {
  current: () => boolean;
  filter: BookshelfFilter;
  source?: BookshelfState;
}
interface BookshelfImportFocusReturn { target?: string; isCurrent: () => boolean; }

const EMPTY: Selection = { identity: 0, books: [], initialKey: '', ready: false };
const HIDDEN: ReaderRecoveryView = { message: '', visible: false, canRetry: false, generation: 0 };
function selectionKey(book: ShelfBook): string { return book.sourceId + '\u0000' + book.bookId; }

@Observed
export class BookshelfMutationPresentation {
  snapshot = EMPTY_BOOKSHELF_OPERATION_SNAPSHOT;
  selection: Selection = EMPTY;
  selectionVerifying = false;
  owner?: ReaderRuntimeOwner = undefined;
  private opening?: SelectionOpening = undefined;
  private identity = 0;
  private verifyingSingle = false;
  private focus?: BookshelfImportFocusReturn = undefined;
  private focusId = 0;

  constructor(private readonly scope: BookshelfMutationScope) {}

  accept(snapshot: BookshelfOperationSnapshot, owner: ReaderRuntimeOwner): void {
    if (!this.scope.isCurrentOwner(owner)) return;
    AppStorage.setOrCreate<string>(LOCAL_IMPORT_PRESENTATION_KEY, snapshot.importSerialized);
    if (this.scope.retired() || (snapshot.action === 'import' &&
      !this.scope.host().operations(owner).isImportPresentationInstance(this.scope.instance()))) return;
    const earlier = this.snapshot;
    this.owner = owner;
    this.snapshot = snapshot;
    if (snapshot.generation !== earlier.generation && snapshot.receipt !== undefined) this.scope.invalidate();
    if (snapshot.receipt !== earlier.receipt && snapshot.receipt?.value !== undefined && snapshot.action === 'import' &&
      snapshot.importPresentation?.state === 'result' && this.scope.route() === 'bookshelf' && this.filterCurrent(snapshot.filter))
      this.scope.apply(snapshot.receipt.value);
    if (!snapshot.busy && earlier.busy && snapshot.cleanupWarning !== '' && this.scope.route() === 'bookshelf')
      this.scope.feedback('书籍已移出书架；应用内文件清理未完成', captureBookshelfRoute(this.scope, owner, 'bookshelf'));
  }
  restore(): void {
    const owner = this.scope.owner();
    if (owner === undefined) return;
    const operation = this.scope.host().operations(owner);
    const current = captureBookshelfRoute(this.scope, owner, 'bookshelf');
    operation.restoreImport(AppStorage.get<string>(LOCAL_IMPORT_PRESENTATION_KEY) ?? '', current,
      this.scope.pickerInputAllowed, this.scope.instance());
    if (!operation.isImportPresentationInstance(this.scope.instance())) return;
    this.owner = owner;
    this.snapshot = operation.current();
    void operation.recoverRemoval(this.scope.filter(), current);
  }
  detach(): void {
    this.focus = undefined;
    this.retireSelection();
    this.scope.host().detachOperationPresentation();
  }

  openSelection(initial: ShelfBook | undefined, fallback: ShelfBook[]): void {
    const owner = this.scope.owner();
    if (owner === undefined) return;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelfMultiSelect'), identity = ++this.identity;
    const opening: SelectionOpening = { current: (): boolean => this.identity === identity && route(), filter: this.scope.filter() };
    this.opening = opening;
    this.selectionVerifying = false;
    const initialKey = initial === undefined ? '' : selectionKey(initial);
    this.selection = { identity, books: this.visible(fallback, opening.filter), initialKey, ready: false };
    void this.scope.readSelection().then((source: BookshelfState | undefined): void => {
      if (!opening.current() || source === undefined) return;
      opening.source = source;
      this.selection = { identity, books: this.visible(source.books, opening.filter), initialKey, ready: true };
    }).catch((): void => {
      if (opening.current()) {
        this.scope.feedback('书架读取失败，请重试', opening.current);
        this.scope.leaveSelection();
      }
    });
  }
  retireSelection(): void {
    this.identity += 1;
    this.opening = undefined;
    this.selectionVerifying = false;
    this.selection = EMPTY;
  }

  requestSingleRemoval(book: ShelfBook): void {
    const projection = this.scope.shelfProjection(), source = projection.value?.shelf, owner = this.scope.owner();
    if (owner === undefined || source === undefined || !this.available()) return;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf');
    const current = (): boolean => {
      const shelf = this.scope.shelfProjection();
      return route() && !this.scope.readingActive() && this.filterCurrent(projection.filter) &&
        shelf.generation === projection.generation && shelf.revision === projection.revision &&
        shelf.books.some((item: ShelfBook): boolean => selectionKey(item) === selectionKey(book) && item.addedAt === book.addedAt);
    };
    if (!current()) return;
    const message = book.sourceId === 'local' ?
      `移除“${book.title}”及应用内解析内容、进度和离线任务？系统原始文件将保留。` :
      `移除“${book.title}”？书源、进度和已有缓存将保留。`;
    this.scope.confirmRemoval(message, (): void => {
      void this.verifyRemoval(owner, source, projection.filter, [book], current, false);
    });
  }
  requestSelectionRemoval(identity: number, keys: string[]): void {
    const opening = this.opening, owner = this.scope.owner();
    const source = opening?.source;
    if (owner === undefined || opening === undefined || source === undefined || identity !== this.selection.identity ||
      !this.available() || keys.length === 0 || !opening.current() || !this.filterCurrent(opening.filter)) return;
    const selected = new Set<string>(keys);
    const books = this.selection.books.filter((book: ShelfBook): boolean => selected.has(selectionKey(book)));
    if (books.length !== keys.length) return;
    const current = (): boolean => opening.current() && opening.source === source && this.filterCurrent(opening.filter);
    this.scope.confirmRemoval(`将选中的 ${keys.length} 本书移出书架？系统原始文件将保留。`, (): void => {
      void this.verifyRemoval(owner, source, opening.filter, books, current, true);
    });
  }
  private async verifyRemoval(owner: ReaderRuntimeOwner, source: BookshelfState, filter: BookshelfFilter,
    books: ShelfBook[], current: () => boolean, batch: boolean): Promise<void> {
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
    const result = await this.remove(owner, books.map((book: ShelfBook): BookshelfRemovalTarget =>
      ({ sourceId: book.sourceId, bookId: book.bookId })), batch, current).outcome;
    if (!current() || result === undefined) return;
    if (result.shelf !== undefined) { this.scope.invalidate(); this.scope.apply(result.shelf); }
    if (batch) this.scope.finishSelection();
  }

  private available(): boolean {
    return !this.verifyingSingle && !this.selectionVerifying && !this.snapshot.busy &&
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
    return this.snapshot.busy || this.snapshot.reconcileBusy ? '上次书架操作仍在处理。' :
      this.hasUnknownWrite() ? '上次操作结果待核对，请先刷新书架。' : '';
  }

  openImport(target?: string): void {
    const owner = this.scope.owner();
    if (owner === undefined) return;
    const current = captureBookshelfRoute(this.scope, owner, 'bookshelf');
    if (!current()) return;
    const operation = this.scope.host().operations(owner), prior = operation.current().importIdentity;
    operation.openImport(current, this.scope.pickerInputAllowed, this.scope.instance());
    const opened = operation.current();
    if (opened.importIdentity !== prior && opened.importPresentation !== undefined) {
      this.focusId = opened.importIdentity;
      this.focus = { target, isCurrent: (): boolean => this.focusId === opened.importIdentity &&
        this.snapshot.importPresentation === undefined && current() };
    }
  }
  importFocusReturn(identity: number): BookshelfImportFocusReturn | undefined { return this.focusId === identity ? this.focus : undefined; }
  closeImport(): void {
    if (this.owner !== undefined && this.scope.isCurrentOwner(this.owner))
      this.scope.host().operations(this.owner).closeImport(this.scope.instance());
  }
  async selectImport(identity: number, navigation: number, mayOpen: () => boolean): Promise<void> {
    const owner = this.owner;
    if (owner === undefined) return;
    const current = (): boolean => mayOpen() && this.importCurrent(owner, identity, navigation);
    if (current()) await this.scope.host().operations(owner).importFiles(this.scope.filter(), current);
  }
  importDroppedFiles(drop: BookshelfFileDrop, navigation: number): boolean {
    const owner = this.scope.owner();
    if (owner === undefined) return false;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf', navigation);
    const current = (): boolean => route() && this.scope.pickerInputAllowed();
    if (!current()) return false;
    if (drop.failure !== undefined || drop.uris.length === 0) {
      this.scope.feedback(drop.failure === 'tooManyFiles' ? '一次最多拖入 50 个文件，请分批导入' :
        '没有可读取的本地文件，请重试或从系统文件中选择', current);
      return false;
    }
    const operation = this.scope.host().operations(owner);
    if (!operation.canMutate() || operation.current().importPresentation !== undefined) return false;
    this.openImport();
    const opening = operation.current();
    if (opening.importPresentation?.state !== 'fileSelection') return false;
    void operation.importFiles(this.scope.filter(),
      (): boolean => current() && this.importCurrent(owner, opening.importIdentity, navigation), drop.uris);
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
    const owner = this.owner;
    if (owner === undefined) return;
    const route = captureBookshelfRoute(this.scope, owner, 'bookshelf', navigation);
    const current = (): boolean => route() && (identity === undefined || this.importCurrent(owner, identity, navigation));
    if (!current()) return;
    const operation = this.scope.host().operations(owner), filter = this.scope.filter();
    const read = continuing ? await operation.continueRemoval(generation, filter, current) : await operation.reconcile(generation, filter, current);
    if (current() && read?.value !== undefined) { this.scope.invalidate(); this.scope.apply(read.value); }
  }
  remove(owner: ReaderRuntimeOwner, targets: BookshelfRemovalTarget[], batch: boolean, current: () => boolean): BookshelfRemovalDispatch {
    const operation = this.scope.host().operations(owner);
    const outcome = operation.remove(targets, batch, this.scope.filter(), current);
    return { generation: operation.current().generation, outcome };
  }
  private importCurrent(owner: ReaderRuntimeOwner, identity: number, navigation: number): boolean {
    return captureBookshelfRoute(this.scope, owner, 'bookshelf', navigation)() && this.snapshot.importIdentity === identity &&
      this.snapshot.importPresentation !== undefined && this.scope.host().operations(owner).isImportPresentationInstance(this.scope.instance());
  }
  private filterCurrent(filter: BookshelfFilter): boolean {
    const active = this.scope.filter();
    return active.sourceKind === filter.sourceKind && active.readingState === filter.readingState &&
      (active.contentKind ?? 'all') === (filter.contentKind ?? 'all');
  }
  private visible(books: ShelfBook[], filter: BookshelfFilter): ShelfBook[] {
    return ShelfBookPresentation.visible(books, '', filter.readingState, filter.sourceKind, filter.contentKind);
  }
}

export interface BookshelfDetailScope extends BookshelfRouteScope {
  book: () => ReadingBookDetail | undefined;
  session: () => RemoteReadingSession | undefined;
  inBookshelf: () => boolean;
  blocked: (book: ReadingBookDetail) => boolean;
  host: () => BookshelfHost;
  mutations: () => BookshelfMutationPresentation;
  filter: () => BookshelfFilter;
  setMembership: (membership: boolean) => void;
  refreshBookshelf: () => void;
  refreshSearchMembership: () => void;
  invalidateProjection: () => void;
  applyProjection: (shelf: BookshelfDataState) => void;
  confirm: (message: string, action: () => void) => void;
  showFailure: (title: string, message: string) => void;
  postFrame: (action: () => void) => void;
}

/** Guards detail-side intent and projects receipts from the existing runtime owners. */
@Observed
export class BookshelfDetailPresentation {
  private admissions: BookshelfReadableAdmissionSnapshot[] = [];
  private removalKey: string = '';
  private removalGeneration: number = -1;
  private pendingReadbackKey: string = '';
  private readonly scope: BookshelfDetailScope;

  constructor(scope: BookshelfDetailScope) { this.scope = scope; }

  mount(owner: ReaderRuntimeOwner): void { this.scope.host().readable(owner); }
  detach(): void { this.scope.host().detachReadablePresentation(); }

  accept(snapshots: BookshelfReadableAdmissionSnapshot[], owner: ReaderRuntimeOwner): void {
    if (!this.scope.retired() && this.scope.owner() === owner && this.scope.isCurrentOwner(owner)) this.admissions = snapshots;
  }

  identity(): string {
    const book = this.scope.book();
    return book === undefined ? '' : `${this.scope.mounting()}:${this.scope.generation()}:${JSON.stringify([book.sourceId, book.bookId])}`;
  }

  isCurrent(identity: string | undefined): boolean {
    return identity !== undefined && identity === this.identity() && !this.scope.retired() &&
      this.scope.isCurrentOwner(this.scope.owner()) && this.scope.route() === 'detail';
  }

  admission(book: ReadingBookDetail): BookshelfReadableAdmissionSnapshot {
    const key = this.key(book);
    return this.admissions.find((snapshot: BookshelfReadableAdmissionSnapshot): boolean => snapshot.key === key) ?? EMPTY_READABLE_ADMISSION;
  }

  readingMembership(): ReadingEntryMembership {
    const book = this.scope.book();
    const admission = book === undefined ? EMPTY_READABLE_ADMISSION : this.admission(book);
    const operation = this.scope.mutations().snapshot;
    return { generation: JSON.stringify([operation.generation, admission.generation]),
      blocked: operation.busy || operation.removalKey.length > 0 || admission.adding || admission.cancelling ||
        admission.confirmation === 'unknown', value: this.scope.inBookshelf() };
  }

  removing(): boolean { return this.scope.mutations().snapshot.removalKey.length > 0; }

  mutationEnabled(book: ReadingBookDetail): boolean {
    const mutations = this.scope.mutations();
    return !this.scope.blocked(book) && !this.removing() && !mutations.snapshot.busy && !mutations.hasUnknownWrite();
  }

  sourceSwitchEnabled(book: ReadingBookDetail): boolean {
    return book.sourceId !== 'local' && !this.removing() && !this.admission(book).adding;
  }

  message(book: ReadingBookDetail): string {
    const admission = this.admission(book);
    const mutations = this.scope.mutations();
    if (admission.confirmation === 'unknown') return '';
    if (this.matchesRemoval(book) && mutations.snapshot.action === 'remove' &&
      this.scope.isCurrentOwner(mutations.owner) && mutations.recovery().visible) return '';
    if (book.sourceId === 'local' && !this.scope.inBookshelf()) return '本地书已移除，如需继续阅读，请重新导入文件。';
    return admission.message;
  }

  addRecovery(): ReaderRecoveryView | undefined {
    const book = this.scope.book();
    if (book === undefined || this.scope.route() !== 'detail') return undefined;
    const admission = this.admission(book);
    return admission.confirmation === 'unknown' ?
      { message: admission.message, visible: true, canRetry: false, generation: admission.generation } : undefined;
  }

  removalRecovery(): ReaderRecoveryView | undefined {
    const book = this.scope.book();
    const mutations = this.scope.mutations();
    return book !== undefined && this.scope.route() === 'detail' && this.matchesRemoval(book) && mutations.hasUnknownWrite() ?
      mutations.recovery() : undefined;
  }

  reconciliationBusy(): boolean { return this.scope.mutations().snapshot.reconcileBusy; }
  operationGeneration(): number { return this.scope.mutations().snapshot.generation; }

  request(identity: string | undefined): void {
    const book = this.scope.book();
    if (!this.isCurrent(identity) || book === undefined || !this.canMutate(book)) return;
    if (this.scope.inBookshelf()) {
      const message = book.sourceId === 'local' ?
        `确定将“${book.title}”从书架移除吗？应用内解析内容、阅读进度和离线任务将一并删除；系统中的原始文件不受影响。` :
        `确定将“${book.title}”从书架移除吗？书源、阅读进度和已缓存正文不会删除，可再次通过搜索加入书架。`;
      this.scope.confirm(message, (): void => {
        if (this.isCurrent(identity) && this.canMutate(book)) this.remove(book);
      });
    } else if (book.sourceId !== 'local') {
      this.add(book);
    }
  }

  cancel(identity: string | undefined): void {
    const book = this.scope.book(), owner = this.scope.owner();
    if (!this.isCurrent(identity) || book === undefined || owner === undefined || !this.scope.isCurrentOwner(owner)) return;
    const current = this.detailAdmission(owner, book, true);
    void this.scope.host().readable(owner).cancel(book.sourceId, book.bookId, current,
      (effect: BookshelfReadableAdmissionEffect): void => this.publishAdmission(effect));
  }

  async reconcile(expected: number, identity: string): Promise<void> {
    const mutations = this.scope.mutations();
    const owner = mutations.owner, book = this.scope.book();
    if (!this.isCurrent(identity) || owner === undefined || book === undefined || !mutations.hasUnknownWrite() ||
      expected !== mutations.snapshot.generation || this.removalKey !== this.key(book)) return;
    const admitted = this.detailAdmission(owner, book);
    const current = (): boolean => this.isCurrent(identity) && admitted() && expected === mutations.snapshot.generation;
    const read = await this.scope.host().operations(owner).reconcile(expected, this.scope.filter(), current);
    if (current() && read?.value !== undefined) this.scope.applyProjection(read.value);
  }

  readbackOnBookshelf(): void {
    const key = this.pendingReadbackKey;
    if (key.length === 0) return;
    const generation = this.scope.generation(), owner = this.scope.owner();
    this.scope.postFrame((): void => {
      if (this.scope.route() !== 'bookshelf' || generation !== this.scope.generation() || owner === undefined ||
        owner !== this.scope.owner() || this.scope.retired() || key !== this.pendingReadbackKey) return;
      this.scope.invalidateProjection();
      this.scope.refreshBookshelf();
      this.pendingReadbackKey = '';
    });
  }

  private key(book: ReadingBookDetail): string { return `${book.sourceId}\u0000${book.bookId}`; }

  private sameBook(book: ReadingBookDetail): boolean {
    const current = this.scope.book();
    return current?.sourceId === book.sourceId && current?.bookId === book.bookId;
  }

  private matchesRemoval(book: ReadingBookDetail): boolean {
    return this.removalKey === this.key(book) && this.removalGeneration === this.scope.mutations().snapshot.generation;
  }

  private canMutate(book: ReadingBookDetail): boolean {
    return this.scope.route() === 'detail' && this.sameBook(book) &&
      (book.sourceId !== 'local' || this.scope.inBookshelf()) && this.mutationEnabled(book);
  }

  private detailAdmission(owner: ReaderRuntimeOwner, book: ReadingBookDetail, retainThroughDirectory: boolean = false): () => boolean {
    const current = captureBookshelfRoute(this.scope, owner, 'detail', undefined, retainThroughDirectory ? 'directory' : undefined);
    return (): boolean => current() && this.sameBook(book);
  }

  private add(book: ReadingBookDetail): void {
    const session = this.scope.session();
    if (session !== undefined && (session.identity.sourceId !== book.sourceId || session.identity.bookId !== book.bookId)) {
      this.scope.showFailure('加入书架失败', '书籍详情已变更，请重新打开详情后再加入书架。');
      return;
    }
    const owner = this.scope.owner();
    if (owner === undefined || !this.scope.isCurrentOwner(owner)) return;
    this.removalKey = '';
    const metadata = session?.book ?? book;
    // The runtime owner prepares readability even if this detail has no catalog yet.
    void this.scope.host().readable(owner).add({ sourceId: book.sourceId, bookId: book.bookId, title: metadata.title,
      author: metadata.author, coverUrl: metadata.coverUrl, intro: metadata.intro,
      kind: metadata.kind, lastChapter: metadata.lastChapter }, this.detailAdmission(owner, book, true),
      (effect: BookshelfReadableAdmissionEffect): void => this.publishAdmission(effect));
  }

  private publishAdmission(effect: BookshelfReadableAdmissionEffect): void {
    const membership = effect.snapshot.membership;
    if (membership !== undefined) {
      this.scope.setMembership(membership);
      if (membership) {
        this.pendingReadbackKey = effect.snapshot.key;
        this.scope.refreshBookshelf();
        this.scope.refreshSearchMembership();
      } else if (effect.snapshot.key === this.pendingReadbackKey) {
        this.pendingReadbackKey = '';
      }
    } else if (effect.duplicate) this.scope.refreshSearchMembership();
  }

  private remove(book: ReadingBookDetail): void {
    const owner = this.scope.owner();
    if (owner === undefined || !this.scope.isCurrentOwner(owner)) return;
    const current = this.detailAdmission(owner, book);
    this.removalKey = this.key(book);
    const removal = this.scope.mutations().remove(owner, [{ sourceId: book.sourceId, bookId: book.bookId }], false, current);
    this.removalGeneration = removal.generation;
    void removal.outcome.then((outcome): void => {
      if (outcome === undefined || !current()) return;
      if (outcome.receipt.receipt.confirmation === 'confirmed') {
        this.scope.setMembership(false);
        if (outcome.shelf !== undefined) {
          this.scope.invalidateProjection();
          this.scope.applyProjection(outcome.shelf);
        } else this.scope.refreshBookshelf();
        this.scope.refreshSearchMembership();
      } else if (outcome.shelf !== undefined) this.scope.applyProjection(outcome.shelf);
    });
  }
}
