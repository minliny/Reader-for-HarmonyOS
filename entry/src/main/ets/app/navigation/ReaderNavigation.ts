import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { SharedDownloadOpeningIntent, SharedDownloadReturnState } from '../../features/downloads/presentation/SharedDownloadUiContract';
import type { RemoteReadingBookSeed } from '../../common/reading/ReadingFlowTypes';
import type { SettingsPane } from '../../features/settings/presentation/SettingsNavigationItems.ts';
import { isReaderProductSurfaceEnabled } from '../ReaderProductScope.ts';
import { APP_OVERLAY_BACK_ORDER } from './AppOverlayLayerOrder.ts';

export type ReaderRoute = 'bookshelf' | 'discover' | 'detail' | 'reading' | 'directory' | 'search' |
  'bookshelfManagement' | 'bookshelfMultiSelect' | 'bookshelfSettings' |
  'settings' | 'rulesManagement' | 'source' | 'sourceTools' | 'sync' | 'downloads';

export type DirectoryReturnTarget = 'detail' | 'readerControl';
export type RulesManagementReturnTarget = 'settings' | 'reader';
export type SettingsSection = 'home' | 'general' | 'backup' | 'about';
export type DetailOriginRoute = 'bookshelf' | 'search' | 'discover';
export type DetailReturnRoute = DetailOriginRoute | 'reader';
export type ReadingOriginRoute = 'bookshelf' | 'detail' | 'directory';
export type ReaderRouteMotionKind = 'push' | 'pop' | 'tab';
export type SourceManagementReturnTarget = 'settings' | 'search';
type PreparedReaderDestination = 'reading' | 'directory';
type DownloadReturnTarget = 'bookshelf' | 'settings' | 'reading' | 'detail' | 'directory';

export interface BookshelfDetailReturnFocus {
  readonly sourceId: string;
  readonly bookId: string;
  readonly listMore: boolean;
}

export interface ReaderReturnContext {
  readonly owner: ReaderRuntimeOwner;
  readonly originRoute: ReadingOriginRoute;
  readonly detailParent: DetailOriginRoute;
  readonly fromDownloads: boolean;
  readonly downloadParent?: DownloadReturnContext;
  readonly visitId?: number;
  readonly readerRoute?: 'reading' | 'directory';
  readonly directoryReturnTarget?: DirectoryReturnTarget;
  readonly detailSeed?: RemoteReadingBookSeed;
  readonly chapterIndex?: number;
  readonly mangaOfflineChapterId?: string;
}

export interface ReaderRouteVisit {
  readonly visitId: number;
  readonly route: ReaderRoute;
  readonly generation: number;
  readonly directoryReturnTarget: DirectoryReturnTarget;
  readonly settingsSection: SettingsSection;
  readonly parentVisitId?: number;
  readingOrigin?: ReadingOriginRoute;
  fromDownloads?: boolean;
  detailReturnRoute?: DetailReturnRoute;
  detailReaderReturn?: ReaderReturnContext;
  readonly source?: SourceOrigin;
  readonly download?: DownloadOrigin;
  readonly rulesOrigin?: RulesManagementReturnTarget;
  readonly pendingDownloadParentRestore?: PendingDownloadParentRestore;
}

export interface ReaderExitLease {
  readonly readerIdentity: string;
  readonly request: (intent?: 'navigation') => void;
}

interface ReaderReturnSnapshot {
  readonly readingOrigin: ReadingOriginRoute;
  readonly detailParent: DetailReturnRoute;
  readonly retainedReader?: ReaderReturnContext;
}

export interface DownloadOrigin {
  readonly target: DownloadReturnTarget;
  readonly book?: ShelfBook;
  readonly detailSeed?: RemoteReadingBookSeed;
  readonly detailParent: DetailReturnRoute;
  readonly readerReturn?: ReaderReturnContext;
  readonly detailReaderReturn?: ReaderReturnContext;
  readonly readerRoute?: 'reading' | 'directory';
  readonly chapterIndex?: number;
  readonly mangaOfflineChapterId?: string;
}

interface DownloadReturnContext {
  readonly owner: ReaderRuntimeOwner;
  readonly origin: DownloadOrigin;
  readonly presentation: SharedDownloadReturnState;
  readonly visitId?: number;
}

export interface DownloadReturnPorts {
  showBookshelf: () => void;
  showSettings: () => void;
  restoreReader: (context: ReaderReturnContext | undefined) => boolean;
  resumeReader: (book: ShelfBook, context?: ReaderReturnContext, origin?: DownloadOrigin) => boolean;
  revealReader?: (book: ShelfBook, context: ReaderReturnContext | undefined, origin: DownloadOrigin,
    commitReveal?: () => void) => boolean;
  showBook: (book: ShelfBook, parent: DetailReturnRoute, restoreDirectory: boolean, detailSeed?: RemoteReadingBookSeed) => void;
}

export interface DownloadChapterNavigationPorts {
  openBook: (parent: DetailReturnRoute) => void;
  readingActive: () => boolean;
  restoreDownloads: (intent: SharedDownloadOpeningIntent) => void;
  requestReaderHandoff?: () => void;
}

export interface DownloadReadingLaunchMeta {
  readonly readerRoute?: 'reading' | 'directory';
  readonly chapterIndex?: number;
  readonly mangaOfflineChapterId?: string;
}

interface DetailReturnPorts {
  resumeReader: () => void;
  leaveForSearch: () => void;
  restoreSearch: (snapshot: ReaderNavigationSnapshot) => void;
  showDiscover: () => void;
  showBookshelf: (focus: BookshelfDetailReturnFocus | undefined) => void;
}

interface SourceOrigin {
  readonly target: SourceManagementReturnTarget;
  readonly keyword: string;
}

interface SourceManagementReturn {
  readonly snapshot: ReaderNavigationSnapshot;
  readonly keyword?: string;
}

interface BookInfoExitDestination {
  readonly readerIdentity: string;
  readonly bookIdentity: string;
  readonly context: ReaderReturnContext;
  readonly afterOpen?: () => void;
}

interface DownloadExitDestination {
  readonly readerIdentity: string;
  readonly book: ShelfBook;
  readonly context?: ReaderReturnContext;
  readonly detailKey: string;
}

interface DownloadChapterExitDestination {
  readonly readerIdentity: string;
  readonly owner: ReaderRuntimeOwner;
  readonly run: () => boolean;
}

interface PendingDownloadParentRestore {
  readonly owner: ReaderRuntimeOwner;
  readonly origin: DownloadOrigin;
  readonly presentation: SharedDownloadReturnState;
  readonly visitId?: number;
}

export type BackGesturePreviewKind =
  | 'liveInstancePreview'
  | 'readonlySnapshotPreview'
  | 'backGestureCommitOnly'
  | 'awaitTargetReady'
  | 'blockedByActiveLayer'
  | 'targetInvalid';

export interface BackGesturePreviewContext {
  readonly targetVisitExists: boolean;
  readonly libraryCurrent: boolean;
  readonly blockedByExitOrModal: boolean;
  readonly targetRequiresReload: boolean;
  readonly targetReady: boolean;
  readonly sharedPresentationOverwritten: boolean;
  readonly liveInstanceMatches: boolean;
  readonly hasReliableReadonlySnapshot: boolean;
}

export interface BackGesturePreviewDecision {
  readonly kind: BackGesturePreviewKind;
  readonly allowInteractivePreview: boolean;
  readonly allowCommit: boolean;
}

/** Classifies edge-back gesture start state into the 6 exact admission categories. */
export function classifyBackGesturePreview(context: BackGesturePreviewContext): BackGesturePreviewDecision {
  if (context.blockedByExitOrModal) {
    return { kind: 'blockedByActiveLayer', allowInteractivePreview: false, allowCommit: false };
  }
  if (!context.targetVisitExists || !context.libraryCurrent) {
    return { kind: 'targetInvalid', allowInteractivePreview: false, allowCommit: false };
  }
  if (context.targetRequiresReload && !context.targetReady) {
    return { kind: 'awaitTargetReady', allowInteractivePreview: false, allowCommit: false };
  }
  if (context.sharedPresentationOverwritten) {
    return { kind: 'backGestureCommitOnly', allowInteractivePreview: false, allowCommit: true };
  }
  if (context.liveInstanceMatches) {
    return { kind: 'liveInstancePreview', allowInteractivePreview: true, allowCommit: true };
  }
  if (context.hasReliableReadonlySnapshot) {
    return { kind: 'readonlySnapshotPreview', allowInteractivePreview: true, allowCommit: true };
  }
  return { kind: 'backGestureCommitOnly', allowInteractivePreview: false, allowCommit: true };
}

export interface BackGesturePreviewInput {
  readonly route: ReaderRoute;
  readonly parentVisit: ReaderRouteVisit | undefined;
  readonly detailPresented: boolean;
  readonly hasDetailBack: boolean;
  readonly detailPopping: boolean;
  readonly recoveryInputAllowed: boolean;
  readonly routeModalPresented: boolean;
  readonly awaitingBookshelfPreparationExit: boolean;
  readonly libraryCurrent: boolean;
  readonly readingSessionActive: boolean;
  readonly sharedPresentationOverwritten: boolean;
}

/** Builds the 6-class edge-back preview context from live navigation and surface state. */
export function buildBackGesturePreviewContext(input: BackGesturePreviewInput): BackGesturePreviewContext {
  const blockedByExitOrModal = input.detailPresented ||
    (input.route === 'detail' && input.hasDetailBack) ||
    !input.recoveryInputAllowed ||
    input.routeModalPresented ||
    input.awaitingBookshelfPreparationExit ||
    input.detailPopping;
  const targetRequiresReload = input.parentVisit !== undefined &&
    retainedReaderRoute(input.parentVisit.route, input.parentVisit.directoryReturnTarget) !== undefined;
  const targetReady = !targetRequiresReload || input.readingSessionActive;
  const liveInstanceMatches = input.parentVisit !== undefined &&
    (!targetRequiresReload || input.readingSessionActive) &&
    !input.sharedPresentationOverwritten;
  return {
    targetVisitExists: input.parentVisit !== undefined,
    libraryCurrent: input.libraryCurrent,
    blockedByExitOrModal,
    targetRequiresReload,
    targetReady,
    sharedPresentationOverwritten: input.sharedPresentationOverwritten,
    liveInstanceMatches,
    hasReliableReadonlySnapshot: false,
  };
}

export function resolvePreviewTargetVisitId(
  stackLength: number,
  destinationVisitIds: readonly number[],
  rootVisitId: number,
): number {
  if (stackLength >= 2 && destinationVisitIds.length >= stackLength - 1) {
    return destinationVisitIds[stackLength - 2] ?? 0;
  }
  return rootVisitId;
}

interface TokenBackEntry {
  readonly token: string;
  readonly handler: () => boolean;
}

/** LIFO handler stack keyed by unique mount/opening token. Unregistering removes only the matching token. */
export class TokenBackStack {
  private readonly stack: TokenBackEntry[] = [];

  push(token: string, handler: () => boolean): void {
    if (token.length === 0) return;
    this.remove(token);
    this.stack.push({ token, handler });
  }

  remove(token: string): boolean {
    if (token.length === 0) return false;
    for (let i = this.stack.length - 1; i >= 0; i -= 1) {
      if (this.stack[i].token === token) {
        this.stack.splice(i, 1);
        return true;
      }
    }
    return false;
  }

  set(token: string, handler: (() => boolean) | undefined): void {
    if (handler === undefined) this.remove(token);
    else this.push(token, handler);
  }

  hasAny(): boolean {
    return this.stack.length > 0;
  }

  consume(): boolean {
    const candidates: TokenBackEntry[] = [];
    for (let i = this.stack.length - 1; i >= 0; i -= 1) {
      candidates.push(this.stack[i]);
    }
    for (let i = 0; i < candidates.length; i += 1) {
      const entry = candidates[i];
      if (this.stack.indexOf(entry) < 0) continue;
      if (entry.handler()) return true;
    }
    return false;
  }

  clear(): void {
    this.stack.length = 0;
  }
}

export type SourceBackPreviewRoute = 'source' | 'sourceTools';

/** Tracks back-preview blocking independently per (route, openingIdentity) so stale unmounts cannot clear live pages. */
export class SourceBackPreviewState {
  private readonly blockedByKey: Map<string, boolean> = new Map<string, boolean>();

  private key(route: SourceBackPreviewRoute, identity: string): string {
    return `${route}\u0000${identity}`;
  }

  setBlocked(
    route: SourceBackPreviewRoute,
    identity: string,
    blocked: boolean,
    openingCurrent: boolean,
    identityCurrent: boolean,
  ): boolean {
    if (identity.length === 0) return false;
    const entryKey = this.key(route, identity);
    if (!blocked) {
      return this.blockedByKey.delete(entryKey);
    }
    if (!openingCurrent || !identityCurrent) return false;
    if (this.blockedByKey.get(entryKey) === true) return false;
    this.blockedByKey.set(entryKey, true);
    return true;
  }

  isBlocked(route: SourceBackPreviewRoute, identity: string): boolean {
    if (identity.length === 0) return false;
    return this.blockedByKey.get(this.key(route, identity)) === true;
  }

  clearAll(): void {
    this.blockedByKey.clear();
  }
}

interface ReturnRollbackExtras {
  readonly returnedBookshelfFocus: BookshelfDetailReturnFocus | undefined;
  readonly temporaryBackLeases: TemporaryBackLease[];
  readonly preparedReaderDestination: PreparedReaderDestination;
  readonly lastRouteMotion: ReaderRouteMotionKind;
  readonly lastPreTransitionVisitIds: number[];
}

export interface ReaderNavigationRollbackState {
  readonly trail: ReaderRouteVisit[];
  readonly bookshelfDetailFocus: BookshelfDetailReturnFocus | undefined;
  readonly extras: ReturnRollbackExtras | undefined;
}

type ReaderParentExitTarget = 'detailOrigin' | 'bookshelfPreparation';

interface ReaderParentExit {
  readonly readerIdentity: string;
  readonly target: ReaderParentExitTarget;
}

interface ReaderExitDecision {
  readonly target: ReaderExitTarget;
  readonly bookInfo?: BookInfoExitDestination;
  readonly downloadDetailKey?: string;
  readonly downloadChapter?: DownloadChapterExitDestination;
}

export interface AcceptedReaderExitPorts {
  claimSystemFileExit: () => boolean;
  deliverSystemFile: () => void;
  openDownloads: (intent: SharedDownloadOpeningIntent) => void;
  openDownloadChapter?: (run: () => boolean) => void;
  showReaderDetail: () => void;
  afterReaderDetail: (owner: ReaderRuntimeOwner, action: () => void) => void;
  openRules: () => void;
  returnFromDetail: () => void;
  returnFromBookshelfPreparation: () => void;
  returnToReadingOrigin: () => void;
}

const DEFAULT_SOURCE_ORIGIN: SourceOrigin = { target: 'settings', keyword: '' };
const DEFAULT_DOWNLOAD_ORIGIN: DownloadOrigin = { target: 'settings', detailParent: 'bookshelf' };

function cloneVisit(visit: ReaderRouteVisit): ReaderRouteVisit {
  return { ...visit };
}

function createInitialRouteVisit(): ReaderRouteVisit {
  return {
    visitId: 1,
    route: 'bookshelf',
    generation: 0,
    directoryReturnTarget: 'detail',
    settingsSection: 'home',
    readingOrigin: 'detail',
    detailReturnRoute: 'bookshelf',
    fromDownloads: false,
    source: DEFAULT_SOURCE_ORIGIN,
    download: DEFAULT_DOWNLOAD_ORIGIN,
  };
}

/** Return state survives ordinary route generations. Visit-owned metadata lives
 * directly on ReaderNavigation's routeTrail visits; pendingReaderExit and
 * bookshelfDetailFocus remain in place. Feature owners still control admission,
 * session handoff and the download view's retained data. */
export class ReaderReturnNavigation {
  private readonly nav: ReaderNavigation | undefined;
  private localTrail: ReaderRouteVisit[];
  private bookshelfDetailFocus: BookshelfDetailReturnFocus | undefined;
  private readerParentExit: ReaderParentExit | undefined;
  private rulesExitReader: string | undefined;
  private bookInfoAfterReaderExit: BookInfoExitDestination | undefined;
  private showingBookInfoFromReader = false;
  private downloadsAfterReaderExit: DownloadExitDestination | undefined;
  private downloadChapterAfterReaderExit: DownloadChapterExitDestination | undefined;
  private pushingNewReadingFromDownloads: boolean = false;

  constructor(nav?: ReaderNavigation) {
    this.nav = nav;
    this.localTrail = [createInitialRouteVisit()];
  }

  private get routeTrail(): ReaderRouteVisit[] {
    return this.nav !== undefined ? this.nav.getTrail() : this.localTrail;
  }

  private currentVisitNode(): ReaderRouteVisit {
    const trail = this.routeTrail;
    return trail[trail.length - 1];
  }

  private findLastVisit(predicate: (visit: ReaderRouteVisit) => boolean): ReaderRouteVisit | undefined {
    const trail = this.routeTrail;
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      if (predicate(trail[i])) return trail[i];
    }
    return undefined;
  }

  private updateCurrentVisit(patch: Partial<ReaderRouteVisit>): void {
    const trail = this.routeTrail;
    const idx = trail.length - 1;
    trail[idx] = { ...trail[idx], ...patch };
    this.nav?.syncTrail();
  }

  private updateVisitById(visitId: number, patch: Partial<ReaderRouteVisit>): void {
    const trail = this.routeTrail;
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      if (trail[i].visitId === visitId) {
        trail[i] = { ...trail[i], ...patch };
        this.nav?.syncTrail();
        return;
      }
    }
  }

  private snapshotTrailNodes(): ReaderRouteVisit[] {
    return this.routeTrail.map(cloneVisit);
  }

  private restoreTrailNodes(next: ReaderRouteVisit[]): void {
    if (this.nav !== undefined) {
      this.nav.setTrail(next);
    } else {
      this.localTrail = next.map(cloneVisit);
    }
  }

  private readingOriginValue(): ReadingOriginRoute {
    return this.currentVisitNode().readingOrigin ?? 'detail';
  }

  private detailReturnValue(): DetailReturnRoute {
    return this.currentVisitNode().detailReturnRoute ?? 'bookshelf';
  }

  private detailReaderReturnValue(): ReaderReturnContext | undefined {
    const cur = this.currentVisitNode();
    return cur.detailReaderReturn;
  }

  private fromDownloadsValue(): boolean {
    const cur = this.currentVisitNode();
    return cur.fromDownloads === true;
  }

  private sourceValue(): SourceOrigin {
    return this.currentVisitNode().source ?? DEFAULT_SOURCE_ORIGIN;
  }

  private downloadValue(): DownloadOrigin {
    return this.currentVisitNode().download ?? DEFAULT_DOWNLOAD_ORIGIN;
  }

  snapshot(): ReaderReturnSnapshot {
    return {
      readingOrigin: this.readingOriginValue(),
      detailParent: this.detailReturnValue(),
      retainedReader: this.detailReaderReturnValue(),
    };
  }

  rememberBookshelfReaderOrigin(): void {
    this.updateCurrentVisit({ readingOrigin: 'bookshelf' });
  }

  rememberDirectoryReaderOrigin(): void {
    this.updateCurrentVisit({ readingOrigin: 'directory' });
  }

  beginDetailEntry(retainedParent: DetailReturnRoute | undefined): void {
    const patch: Partial<ReaderRouteVisit> = { fromDownloads: false };
    if (retainedParent !== 'reader') patch.detailReaderReturn = undefined;
    this.updateCurrentVisit(patch);
    if (retainedParent === undefined || retainedParent === 'search' || retainedParent === 'discover') {
      this.bookshelfDetailFocus = undefined;
    }
  }

  completeDetailEntry(origin: ReaderRoute, retainedParent: DetailReturnRoute | undefined,
    resumeImmediately: boolean): 'bookshelf' | 'detail' {
    const currentOrigin = this.readingOriginValue();
    const entry = resumeImmediately && currentOrigin === 'bookshelf' ? 'bookshelf' : 'detail';
    this.updateCurrentVisit({
      readingOrigin: entry,
      detailReturnRoute: retainedParent ?? (origin === 'search' ? 'search' : 'bookshelf'),
    });
    return entry;
  }

  leaveDetailJourney(): void {
    this.updateCurrentVisit({ fromDownloads: false, detailReaderReturn: undefined });
    this.bookshelfDetailFocus = undefined;
  }

  rememberBookshelfDetailFocus(focus: BookshelfDetailReturnFocus): void {
    this.bookshelfDetailFocus = focus;
  }

  takeBookshelfDetailFocus(): BookshelfDetailReturnFocus | undefined {
    const focus = this.bookshelfDetailFocus;
    this.bookshelfDetailFocus = undefined;
    return focus;
  }

  private showReaderBookInfo(context: ReaderReturnContext, showDetail: () => void): void {
    const readingVisit = this.currentVisitNode();
    const originalReadingOrigin = readingVisit.readingOrigin;
    this.updateCurrentVisit({ readingOrigin: 'detail' });
    this.showingBookInfoFromReader = true;
    try {
      showDetail();
    } finally {
      this.showingBookInfoFromReader = false;
    }
    if (readingVisit.route === 'reading' && readingVisit.visitId !== this.currentVisitNode().visitId) {
      this.updateVisitById(readingVisit.visitId, { readingOrigin: originalReadingOrigin });
    }
    this.updateCurrentVisit({ detailReaderReturn: context, detailReturnRoute: 'reader' });
  }

  readingOriginMotion(): ReaderRouteMotionKind {
    return this.showingBookInfoFromReader ? 'push' : 'pop';
  }

  captureRollbackState(): ReaderNavigationRollbackState {
    return {
      trail: this.snapshotTrailNodes(),
      bookshelfDetailFocus: this.bookshelfDetailFocus,
      extras: this.nav?.captureRollbackExtras(),
    };
  }

  restoreRollbackState(state: ReaderNavigationRollbackState): void {
    this.bookshelfDetailFocus = state.bookshelfDetailFocus;
    if (state.extras !== undefined) this.nav?.restoreRollbackExtras(state.extras);
    this.restoreTrailNodes(state.trail);
  }

  flushPendingDownloadViewRestore(owner: ReaderRuntimeOwner,
    restoreDownloadView: (state: SharedDownloadReturnState) => void): boolean {
    const visit = this.findLastVisit((v: ReaderRouteVisit): boolean => v.pendingDownloadParentRestore !== undefined);
    const pending = visit?.pendingDownloadParentRestore;
    if (visit === undefined || pending === undefined || pending.owner !== owner) return false;
    this.updateVisitById(visit.visitId, { pendingDownloadParentRestore: undefined });
    restoreDownloadView(pending.presentation);
    return true;
  }

  clearPendingDownloadParentRestore(): void {
    const trail = this.routeTrail;
    let changed = false;
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      if (trail[i].pendingDownloadParentRestore !== undefined) {
        trail[i] = { ...trail[i], pendingDownloadParentRestore: undefined };
        changed = true;
      }
    }
    if (changed) this.nav?.syncTrail();
  }

  restoreReaderBehindDetail(restore: (context: ReaderReturnContext | undefined) => boolean): boolean {
    const target = this.detailReturnValue();
    const context = this.detailReaderReturnValue();
    if (target !== 'reader' || !restore(context)) return false;
    this.updateCurrentVisit({ detailReaderReturn: undefined });
    if (context !== undefined) {
      const targetVisit = context.visitId !== undefined
        ? this.findLastVisit((v: ReaderRouteVisit): boolean => v.visitId === context.visitId)
        : this.findLastVisit((v: ReaderRouteVisit): boolean => v.route === 'reading');
      if (targetVisit !== undefined && targetVisit.visitId !== this.currentVisitNode().visitId) {
        this.updateVisitById(targetVisit.visitId, {
          readingOrigin: context.originRoute,
          detailReturnRoute: context.detailParent,
          fromDownloads: context.fromDownloads,
        });
      }
    }
    return true;
  }

  detailReturnTarget(owner: ReaderRuntimeOwner | undefined): DetailReturnRoute {
    const detailParent = this.detailReturnValue();
    const retained = this.detailReaderReturnValue();
    if (detailParent === 'reader' && owner !== undefined && retained?.owner === owner) return 'reader';
    return detailParent === 'reader' ? 'bookshelf' : detailParent;
  }

  setSourceOrigin(target: SourceManagementReturnTarget = 'settings', keyword: string = ''): void {
    this.updateCurrentVisit({ source: { target, keyword } });
  }

  sourceOrigin(): SourceOrigin { return this.sourceValue(); }

  takeSourceOrigin(): SourceOrigin {
    const origin = this.sourceValue();
    this.setSourceOrigin();
    return origin;
  }

  computeDownloadOrigin(route: ReaderRoute, currentBook: () => ShelfBook | undefined, detailSeed?: RemoteReadingBookSeed): DownloadOrigin {
    const target = route === 'bookshelf' || route === 'detail' || route === 'directory' ? route : 'settings';
    const book = target === 'detail' || target === 'directory' ? currentBook() : undefined;
    const seed = book !== undefined && detailSeed?.sourceId === book.sourceId && detailSeed.bookId === book.bookId ? detailSeed : undefined;
    const detailParent = this.detailReturnValue();
    return {
      target,
      book,
      detailSeed: seed,
      detailParent,
      detailReaderReturn: detailParent === 'reader' ? this.detailReaderReturnValue() : undefined,
    };
  }

  rememberDownloadOrigin(route: ReaderRoute, currentBook: () => ShelfBook | undefined, detailSeed?: RemoteReadingBookSeed): void {
    this.updateCurrentVisit({ download: this.computeDownloadOrigin(route, currentBook, detailSeed) });
  }

  bindActiveReaderDownloadOrigin(book: ShelfBook, readerReturn: ReaderReturnContext | undefined,
    detailSeed?: RemoteReadingBookSeed, meta?: DownloadReadingLaunchMeta): void {
    const detailParent = readerReturn?.detailParent ?? this.detailReturnValue();
    const seed = detailSeed?.sourceId === book.sourceId && detailSeed.bookId === book.bookId ? detailSeed : undefined;
    const origin: DownloadOrigin = {
      target: 'reading',
      book,
      detailSeed: seed,
      detailParent,
      readerReturn,
      readerRoute: meta?.readerRoute ?? 'reading',
      chapterIndex: meta?.chapterIndex,
      mangaOfflineChapterId: meta?.mangaOfflineChapterId,
    };
    this.updateCurrentVisit({ download: origin });
  }

  currentDownloadOrigin(): DownloadOrigin {
    return this.downloadValue();
  }

  currentReadingFromDownloads(): boolean {
    return this.fromDownloadsValue();
  }

  downloadsFromSettings(): boolean { return this.downloadValue().target === 'settings'; }

  requestDownloadsAfterExit(book: ShelfBook, context: ReaderReturnContext | undefined, lease: ReaderExitLease, detailKey: string): void {
    const pending = this.downloadsAfterReaderExit;
    if (pending?.readerIdentity === lease.readerIdentity && pending.detailKey === detailKey) return;
    this.downloadsAfterReaderExit = { readerIdentity: lease.readerIdentity, book, context, detailKey };
    lease.request('navigation');
  }

  requestDownloadChapterAfterExit(lease: ReaderExitLease, owner: ReaderRuntimeOwner, run: () => boolean): void {
    const pending = this.downloadChapterAfterReaderExit;
    if (pending?.readerIdentity === lease.readerIdentity && pending.owner === owner) return;
    this.downloadChapterAfterReaderExit = { readerIdentity: lease.readerIdentity, owner, run };
    lease.request('navigation');
  }

  private downloadReaderDetailParent(): DetailOriginRoute {
    const origin = this.downloadValue();
    if (origin.target === 'reading' && origin.readerReturn !== undefined) return origin.readerReturn.detailParent;
    if (origin.target !== 'reading' && origin.target !== 'detail' && origin.target !== 'directory') return 'bookshelf';
    return origin.detailParent === 'reader' ? origin.detailReaderReturn?.detailParent ?? 'bookshelf' : origin.detailParent;
  }

  openReadingFromDownloads(open: (parent: DetailReturnRoute) => boolean): boolean {
    const savedTrail = this.snapshotTrailNodes();
    const savedFocus = this.bookshelfDetailFocus;
    const parent = this.downloadReaderDetailParent();
    const downloadVisit = this.currentVisitNode();
    const parentDownload: DownloadOrigin | undefined = downloadVisit.download;
    this.updateCurrentVisit({ readingOrigin: 'detail', download: parentDownload });
    let admitted = false;
    this.pushingNewReadingFromDownloads = true;
    try {
      admitted = open(parent);
      if (admitted) {
        this.updateCurrentVisit({ fromDownloads: true });
      }
      return admitted;
    } finally {
      this.pushingNewReadingFromDownloads = false;
      if (!admitted) {
        this.restoreTrailNodes(savedTrail);
        this.bookshelfDetailFocus = savedFocus;
      }
    }
  }

  isPushingNewReadingFromDownloads(): boolean {
    return this.pushingNewReadingFromDownloads;
  }

  returnFromDownloads(ports: DownloadReturnPorts): void {
    // Read-only until target admission succeeds. Never clear fromDownloads,
    // readerReturn, or overwrite parent D1 before admission confirms.
    const origin = this.downloadValue();
    if (origin.target === 'bookshelf') {
      this.updateCurrentVisit({ fromDownloads: false });
      ports.showBookshelf();
      return;
    }
    if (origin.target === 'settings' || origin.book === undefined) {
      this.updateCurrentVisit({ fromDownloads: false });
      ports.showSettings();
      return;
    }
    if (origin.target === 'reading') {
      const context = origin.readerReturn;
      // Primary keep-alive path: directly reveal the live reading visit without
      // tearing down or re-calling ordinary bookshelf open flow.
      let revealedMetadataCommitted = false;
      const commitReveal = (): void => {
        if (revealedMetadataCommitted) return;
        revealedMetadataCommitted = true;
        if (context !== undefined && context.fromDownloads && context.downloadParent !== undefined) {
          // Defer restoring parent D1 into shared SharedDownloadPresentation until D2 finishes
          // sliding out / D1 resumes, so D2 never flashes D1's list/filter mid-exit.
          this.updateCurrentVisit({
            readingOrigin: context.originRoute,
            detailReturnRoute: context.detailParent,
            fromDownloads: context.fromDownloads,
            download: context.downloadParent.origin,
            pendingDownloadParentRestore: {
              owner: context.downloadParent.owner,
              origin: context.downloadParent.origin,
              presentation: context.downloadParent.presentation,
              visitId: context.downloadParent.visitId,
            },
          });
        } else if (context !== undefined) {
          this.updateCurrentVisit({
            readingOrigin: context.originRoute,
            detailReturnRoute: context.detailParent,
            fromDownloads: context.fromDownloads,
          });
        } else {
          this.updateCurrentVisit({ fromDownloads: false });
        }
      };
      if (ports.revealReader !== undefined && ports.revealReader(origin.book, context, origin, commitReveal)) {
        commitReveal();
        return;
      }
      // Rebuild path (session genuinely ended): snapshot full navigation state so a refusal
      // or thrown error leaves D2 and its entire parent chain intact.
      const savedState = this.captureRollbackState();
      let admitted = false;
      try {
        admitted = ports.resumeReader(origin.book, context, origin) === true;
      } finally {
        if (!admitted) {
          this.restoreRollbackState(savedState);
        }
      }
      if (!admitted) return;
      // Commit once after admission succeeds.
      if (context !== undefined) {
        if (context.fromDownloads && context.downloadParent !== undefined) {
          this.clearPendingDownloadParentRestore();
          if (!ports.restoreReader(context)) {
            this.updateCurrentVisit({
              readingOrigin: context.originRoute,
              detailReturnRoute: context.detailParent,
              fromDownloads: false,
            });
          }
        } else {
          this.updateCurrentVisit({
            readingOrigin: context.originRoute,
            detailReturnRoute: context.detailParent,
            fromDownloads: false,
          });
        }
      } else {
        this.updateCurrentVisit({ readingOrigin: 'detail', fromDownloads: false });
      }
      return;
    }
    this.updateCurrentVisit({ fromDownloads: false, detailReaderReturn: origin.detailReaderReturn });
    ports.showBook(origin.book, origin.detailParent, origin.target === 'directory', origin.detailSeed);
  }

  captureReaderReturn(owner: ReaderRuntimeOwner, captureDownloadView: () => SharedDownloadReturnState,
    meta?: { detailSeed?: RemoteReadingBookSeed; chapterIndex?: number; mangaOfflineChapterId?: string }): ReaderReturnContext {
    const cur = this.currentVisitNode();
    if (this.detailReturnValue() === 'reader' && this.detailReaderReturnValue()?.owner === owner) {
      return this.detailReaderReturnValue()!;
    }
    const fromDownloads = this.fromDownloadsValue();
    const pendingParent = cur.pendingDownloadParentRestore?.owner === owner
      ? cur.pendingDownloadParentRestore
      : undefined;
    const downloadOrigin = pendingParent?.origin ?? this.downloadValue();
    const downloadVisit = this.findLastVisit((v: ReaderRouteVisit): boolean => v.route === 'downloads');
    const detailParent = this.detailReturnValue();
    return {
      owner,
      originRoute: this.readingOriginValue(),
      detailParent: detailParent === 'reader' ? this.detailReaderReturnValue()?.detailParent ?? 'bookshelf' : detailParent,
      fromDownloads,
      visitId: cur.visitId,
      readerRoute: cur.route === 'directory' && cur.directoryReturnTarget === 'readerControl' ? 'directory' : 'reading',
      directoryReturnTarget: cur.directoryReturnTarget,
      detailSeed: meta?.detailSeed,
      chapterIndex: meta?.chapterIndex,
      mangaOfflineChapterId: meta?.mangaOfflineChapterId,
      downloadParent: fromDownloads
        ? {
            owner,
            origin: downloadOrigin,
            presentation: pendingParent?.presentation ?? captureDownloadView(),
            visitId: pendingParent?.visitId ?? downloadVisit?.visitId,
          }
        : undefined,
    };
  }

  restoreReaderReturn(context: ReaderReturnContext, restoreDownloadView: (state: SharedDownloadReturnState) => void): void {
    if (context.fromDownloads && context.downloadParent?.owner === context.owner) {
      this.updateCurrentVisit({
        readingOrigin: context.originRoute,
        detailReturnRoute: context.detailParent,
        fromDownloads: context.fromDownloads,
        download: context.downloadParent.origin,
      });
      restoreDownloadView(context.downloadParent.presentation);
      return;
    }
    this.updateCurrentVisit({
      readingOrigin: context.originRoute,
      detailReturnRoute: context.detailParent,
      fromDownloads: context.fromDownloads,
    });
  }

  reopenPreservingReaderReturn(capture: () => ReaderReturnContext | undefined,
    open: (parent: DetailReturnRoute) => void, restore: (context: ReaderReturnContext | undefined) => boolean): void {
    const parent = this.detailReturnValue();
    const context = capture();
    open(parent);
    restore(context);
  }

  requestBookInfoAfterExit(lease: ReaderExitLease, bookIdentity: string, context: ReaderReturnContext,
    afterOpen?: () => void): void {
    const readerIdentity = lease.readerIdentity;
    const pending = this.bookInfoAfterReaderExit;
    if (pending?.readerIdentity === readerIdentity && pending.context.owner === context.owner) return;
    this.bookInfoAfterReaderExit = { readerIdentity, bookIdentity, context, afterOpen };
    lease.request('navigation');
  }

  requestParentAfterExit(lease: ReaderExitLease, target: ReaderParentExitTarget): void {
    const pending = this.readerParentExit;
    if (pending?.readerIdentity === lease.readerIdentity && pending.target === target) return;
    this.readerParentExit = { readerIdentity: lease.readerIdentity, target };
    lease.request();
  }

  awaitingBookshelfPreparationExit(): boolean {
    return this.readerParentExit?.target === 'bookshelfPreparation';
  }

  requestRulesAfterExit(lease: ReaderExitLease): void {
    if (this.rulesExitReader === lease.readerIdentity) return;
    this.rulesExitReader = lease.readerIdentity;
    lease.request();
  }

  cancelReaderExit(): void {
    this.bookInfoAfterReaderExit = undefined;
    this.downloadsAfterReaderExit = undefined;
    this.downloadChapterAfterReaderExit = undefined;
    this.rulesExitReader = undefined;
    this.readerParentExit = undefined;
  }

  private consumeSystemFileExit(): void {
    this.cancelReaderExit();
    this.updateCurrentVisit({ fromDownloads: false, pendingDownloadParentRestore: undefined });
  }

  dispatchAcceptedReaderExit(readerIdentity: string, bookIdentity: string | undefined, owner: ReaderRuntimeOwner,
    ports: AcceptedReaderExitPorts): void {
    if (ports.claimSystemFileExit()) {
      this.consumeSystemFileExit();
      ports.deliverSystemFile();
      return;
    }
    const decision = this.takeReaderExit(readerIdentity, bookIdentity, owner);
    switch (decision.target) {
      case 'downloadChapter': {
        const pending = decision.downloadChapter;
        if (pending === undefined || ports.openDownloadChapter === undefined) return;
        ports.openDownloadChapter(pending.run);
        return;
      }
      case 'requestedDownloads': ports.openDownloads({ kind: 'readerRequest', detailKey: decision.downloadDetailKey ?? '' }); return;
      case 'returnToDownloads': ports.openDownloads({ kind: 'resume' }); return;
      case 'bookInfo': {
        const bookInfo = decision.bookInfo;
        if (bookInfo === undefined) break;
        this.showReaderBookInfo(bookInfo.context, ports.showReaderDetail);
        if (bookInfo.afterOpen !== undefined) ports.afterReaderDetail(bookInfo.context.owner, bookInfo.afterOpen);
        return;
      }
      case 'rules': ports.openRules(); return;
      case 'detailOrigin': ports.returnFromDetail(); return;
      case 'bookshelfPreparation': ports.returnFromBookshelfPreparation(); return;
      case 'readingOrigin': break;
    }
    ports.returnToReadingOrigin();
  }

  private takeReaderExit(readerIdentity: string, bookIdentity: string | undefined, owner: ReaderRuntimeOwner | undefined): ReaderExitDecision {
    const downloads = this.downloadsAfterReaderExit;
    const downloadChapter = this.downloadChapterAfterReaderExit;
    const parentExit = this.readerParentExit;
    const requestedParent = parentExit?.readerIdentity === readerIdentity ? parentExit.target : undefined;
    const pendingBookInfo = this.bookInfoAfterReaderExit;
    const bookInfo = pendingBookInfo?.readerIdentity === readerIdentity ? pendingBookInfo : undefined;
    const requestedDownloads = downloads !== undefined && downloads.readerIdentity === readerIdentity &&
      (downloads.context === undefined || downloads.context.owner === owner);
    const requestedDownloadChapter = downloadChapter !== undefined && downloadChapter.readerIdentity === readerIdentity &&
      downloadChapter.owner === owner;
    const target = readerExitTarget({
      requestedDownloads,
      requestedDownloadChapter,
      fromDownloads: this.fromDownloadsValue(),
      requestedBookInfo: bookInfo !== undefined,
      admittedBookInfo: bookInfo !== undefined && bookInfo.bookIdentity === bookIdentity && bookInfo.context.owner === owner,
      requestedRules: this.rulesExitReader === readerIdentity,
      requestedDetailOrigin: requestedParent === 'detailOrigin',
      requestedBookshelfPreparation: requestedParent === 'bookshelfPreparation',
    });
    this.cancelReaderExit();
    // An exit request can be cancelled while saving. Only an accepted exit
    // replaces the destination of Back in the downloads scene.
    if (target === 'requestedDownloads' && downloads !== undefined) {
      const existing = this.downloadValue();
      this.updateCurrentVisit({
        download: {
          ...existing,
          target: 'reading',
          book: downloads.book,
          readerReturn: downloads.context,
          detailSeed: downloads.context?.detailSeed ?? existing.detailSeed,
          readerRoute: downloads.context?.readerRoute ?? 'reading',
          chapterIndex: downloads.context?.chapterIndex,
          mangaOfflineChapterId: downloads.context?.mangaOfflineChapterId,
        },
      });
    }
    if (target === 'returnToDownloads') this.updateCurrentVisit({ fromDownloads: false });
    return {
      target,
      bookInfo: target === 'bookInfo' ? bookInfo : undefined,
      downloadDetailKey: target === 'requestedDownloads' ? downloads?.detailKey : undefined,
      downloadChapter: target === 'downloadChapter' ? downloadChapter : undefined,
    };
  }

  retire(): void {
    const existing = this.downloadValue();
    this.updateCurrentVisit({
      download: { ...existing, readerReturn: undefined, detailReaderReturn: undefined },
      detailReaderReturn: undefined,
      pendingDownloadParentRestore: undefined,
    });
    this.bookshelfDetailFocus = undefined;
    this.cancelReaderExit();
  }
}

export type TemporaryBackScope = 'bookshelf' | 'settings' | 'source' | 'sourceTools' | 'downloads' | 'directory' | 'rulesManagement';

interface TemporaryBackLease {
  readonly token: string;
  readonly visitId: number;
  readonly scope: TemporaryBackScope;
  readonly generation: number;
  readonly owner: ReaderRuntimeOwner;
  readonly identity: string;
  readonly handler: () => boolean;
  readonly blocksSettingsSwitch?: () => boolean;
}

export interface ReaderNavigationSnapshot {
  readonly route: ReaderRoute;
  readonly generation: number;
  readonly directoryReturnTarget: DirectoryReturnTarget;
  readonly settingsSection: SettingsSection;
  readonly visitId?: number;
  readonly parentVisitId?: number;
  readonly motion?: ReaderRouteMotionKind;
}

export type ReaderBackTarget = 'bookshelf' | 'leaveSelection' | 'bookshelfSettingsOrigin' | 'generalSettingsHome' |
  'settings' | 'searchMode' | 'sourceManagement' | 'sourceOrigin' | 'downloadsOrigin' | 'rulesOrigin' |
  'directoryOrigin' | 'readerExit' | 'detailExit';

export interface ReaderBackPorts {
  wideSettings?: boolean;
  nativeSurface?: () => boolean;
  mangaSelection?: () => void;
  bookRemoval?: () => void;
  jsonImport?: () => void;
  sourceSwitch?: () => void;
  bookshelfImport?: () => void;
  bookshelfGroup: () => boolean;
  temporaryOwner: () => ReaderRuntimeOwner | undefined;
  onTemporaryFailure: (error: Error) => void;
  exitAdmission?: () => boolean;
  shelfPreparation?: () => void;
  destination: (target: ReaderBackTarget) => void;
}

/** Resolves a route-level Back after the foreground surface has declined it. */
export function readerBackTarget(route: ReaderRoute, section: SettingsSection): ReaderBackTarget | undefined {
  switch (route) {
    case 'bookshelf': return undefined;
    case 'discover':
    case 'bookshelfManagement': return 'bookshelf';
    case 'bookshelfMultiSelect': return 'leaveSelection';
    case 'bookshelfSettings': return 'bookshelfSettingsOrigin';
    case 'settings': return section === 'home' ? 'bookshelf' : 'generalSettingsHome';
    case 'sync': return 'settings';
    case 'search': return 'searchMode';
    case 'sourceTools': return 'sourceManagement';
    case 'source': return 'sourceOrigin';
    case 'downloads': return 'downloadsOrigin';
    case 'rulesManagement': return 'rulesOrigin';
    case 'directory': return 'directoryOrigin';
    case 'reading': return 'readerExit';
    case 'detail': return 'detailExit';
  }
}

export interface ReaderExitNavigation {
  readonly requestedDownloads: boolean;
  readonly requestedDownloadChapter?: boolean;
  readonly fromDownloads: boolean;
  readonly requestedBookInfo: boolean;
  readonly admittedBookInfo: boolean;
  readonly requestedRules: boolean;
  readonly requestedDetailOrigin: boolean;
  readonly requestedBookshelfPreparation: boolean;
}

export type ReaderExitTarget = 'requestedDownloads' | 'downloadChapter' | 'returnToDownloads' | 'bookInfo' |
  'rules' | ReaderParentExitTarget | 'readingOrigin';

export function readerExitTarget(exit: ReaderExitNavigation): ReaderExitTarget {
  if (exit.requestedBookshelfPreparation) return 'bookshelfPreparation';
  if (exit.requestedDownloadChapter === true) return 'downloadChapter';
  if (exit.requestedDownloads) return 'requestedDownloads';
  if (exit.fromDownloads && !exit.requestedBookInfo && !exit.requestedRules) return 'returnToDownloads';
  if (exit.admittedBookInfo) return 'bookInfo';
  if (exit.requestedRules) return 'rules';
  if (exit.requestedDetailOrigin) return 'detailOrigin';
  return 'readingOrigin';
}

export function retainedReaderRoute(route: ReaderRoute, directoryTarget: DirectoryReturnTarget): 'reading' | 'directory' | undefined {
  if (route === 'reading') return 'reading';
  return route === 'directory' && directoryTarget === 'readerControl' ? 'directory' : undefined;
}

function isMainTabRoute(route: ReaderRoute): boolean {
  return route === 'bookshelf' || route === 'settings' || route === 'discover';
}

/** Owns destination, visit trail and presentation generation. The caller still decides
 * when a feature transition is admissible and when to retire its overlays. */
export class ReaderNavigation {
  readonly returns: ReaderReturnNavigation;
  private nextVisitId: number = 1;
  private routeTrail: ReaderRouteVisit[] = [{
    visitId: 1,
    route: 'bookshelf',
    generation: 0,
    directoryReturnTarget: 'detail',
    settingsSection: 'home',
    readingOrigin: 'detail',
    detailReturnRoute: 'bookshelf',
    fromDownloads: false,
    source: DEFAULT_SOURCE_ORIGIN,
    download: DEFAULT_DOWNLOAD_ORIGIN,
  }];
  private current: ReaderNavigationSnapshot = this.toSnapshot(this.routeTrail[0]);
  private returnedBookshelfFocus: BookshelfDetailReturnFocus | undefined;
  private temporaryBackLeases: TemporaryBackLease[] = [];
  private preparedReaderDestination: PreparedReaderDestination = 'reading';
  private lastRouteMotion: ReaderRouteMotionKind = 'tab';
  private lastPreTransitionVisitIds: number[] = [1];

  constructor() {
    this.returns = new ReaderReturnNavigation(this);
  }

  getTrail(): ReaderRouteVisit[] {
    return this.routeTrail;
  }

  setTrail(next: ReaderRouteVisit[]): void {
    this.routeTrail = next.length > 0 ? next.map(cloneVisit) : [this.createVisit('bookshelf', 0, 'detail', 'home')];
    this.pruneTemporaryBackLeases();
    this.syncCurrent();
  }

  syncTrail(): void {
    this.syncCurrent();
  }

  captureRollbackExtras(): ReturnRollbackExtras {
    return {
      returnedBookshelfFocus: this.returnedBookshelfFocus,
      temporaryBackLeases: this.temporaryBackLeases.slice(),
      preparedReaderDestination: this.preparedReaderDestination,
      lastRouteMotion: this.lastRouteMotion,
      lastPreTransitionVisitIds: this.lastPreTransitionVisitIds.slice(),
    };
  }

  restoreRollbackExtras(extras: ReturnRollbackExtras): void {
    this.returnedBookshelfFocus = extras.returnedBookshelfFocus;
    this.temporaryBackLeases = extras.temporaryBackLeases.slice();
    this.preparedReaderDestination = extras.preparedReaderDestination;
    this.lastRouteMotion = extras.lastRouteMotion;
    this.lastPreTransitionVisitIds = extras.lastPreTransitionVisitIds.slice();
  }

  captureRollbackState(): ReaderNavigationRollbackState {
    return this.returns.captureRollbackState();
  }

  restoreRollbackState(state: ReaderNavigationRollbackState): void {
    this.returns.restoreRollbackState(state);
  }

  private activeVisit(): ReaderRouteVisit {
    return this.routeTrail[this.routeTrail.length - 1];
  }

  private createVisit(route: ReaderRoute, generation: number, target: DirectoryReturnTarget,
    section: SettingsSection, parent?: ReaderRouteVisit): ReaderRouteVisit {
    return {
      visitId: ++this.nextVisitId,
      route,
      generation,
      directoryReturnTarget: target,
      settingsSection: section,
      parentVisitId: parent?.visitId,
      readingOrigin: parent?.readingOrigin,
      fromDownloads: false,
      detailReturnRoute: parent?.detailReturnRoute,
      detailReaderReturn: route === 'detail' ? parent?.detailReaderReturn : undefined,
      source: route === 'source' || route === 'sourceTools' ? parent?.source : undefined,
      download: route === 'downloads' ? parent?.download : undefined,
      rulesOrigin: route === 'rulesManagement' ? (parent?.rulesOrigin ?? (parent?.route === 'reading' || parent?.route === 'directory' ? 'reader' : 'settings')) : undefined,
    };
  }

  private toSnapshot(visit: ReaderRouteVisit): ReaderNavigationSnapshot {
    return {
      route: visit.route,
      generation: visit.generation,
      directoryReturnTarget: visit.directoryReturnTarget,
      settingsSection: visit.settingsSection,
      visitId: visit.visitId,
      parentVisitId: visit.parentVisitId,
      motion: this.lastRouteMotion,
    };
  }

  private syncCurrent(): void {
    const visit = this.activeVisit();
    if (this.current.route !== visit.route ||
      this.current.generation !== visit.generation ||
      this.current.directoryReturnTarget !== visit.directoryReturnTarget ||
      this.current.settingsSection !== visit.settingsSection ||
      this.current.visitId !== visit.visitId ||
      this.current.parentVisitId !== visit.parentVisitId ||
      this.current.motion !== this.lastRouteMotion) {
      this.current = this.toSnapshot(visit);
    }
  }

  currentVisit(): ReaderRouteVisit {
    return cloneVisit(this.activeVisit());
  }

  rootRoute(): ReaderRoute {
    return this.routeTrail[0].route;
  }

  stackVisitIds(): number[] {
    return this.routeTrail.map((visit: ReaderRouteVisit): number => visit.visitId);
  }

  preTransitionStackVisitIds(): number[] {
    return this.lastPreTransitionVisitIds.slice();
  }

  findVisitIndex(visitId: number): number {
    for (let i = this.routeTrail.length - 1; i >= 0; i -= 1) {
      if (this.routeTrail[i].visitId === visitId) return i;
    }
    return -1;
  }

  private bookshelfSettingsOriginRoute(): 'bookshelf' | 'settings' {
    const cur = this.activeVisit();
    if (cur.route !== 'bookshelfSettings') return 'bookshelf';
    const parent = this.routeTrail.length >= 2 ? this.routeTrail[this.routeTrail.length - 2] : undefined;
    return parent?.route === 'settings' ? 'settings' : 'bookshelf';
  }

  private rulesManagementOriginRoute(): RulesManagementReturnTarget {
    const cur = this.activeVisit();
    if (cur.route === 'rulesManagement') {
      if (cur.rulesOrigin !== undefined) return cur.rulesOrigin;
      const parent = this.routeTrail.length >= 2 ? this.routeTrail[this.routeTrail.length - 2] : undefined;
      return parent?.route === 'reading' || parent?.route === 'directory' ? 'reader' : 'settings';
    }
    return cur.rulesOrigin ?? 'settings';
  }

  prepareReaderDestination(route: PreparedReaderDestination): void {
    this.preparedReaderDestination = route;
  }

  readerDestinationWhenReady(): PreparedReaderDestination {
    return this.preparedReaderDestination;
  }

  rootVisitId(): number {
    return this.routeTrail[0]?.visitId ?? 0;
  }

  /** Returns the visitId occupying the shared native root lane when returning from a single destination above it. */
  rootLaneVisitId(): number {
    const trail = this.routeTrail;
    if (trail.length >= 2) {
      const parent = trail[trail.length - 2];
      if (parent.route === 'bookshelf' || parent.route === 'search') return parent.visitId;
    }
    return trail[0]?.visitId ?? 0;
  }

  parentVisit(): ReaderRouteVisit | undefined {
    return this.routeTrail.length >= 2 ? this.routeTrail[this.routeTrail.length - 2] : undefined;
  }

  hasParentVisit(): boolean {
    return this.routeTrail.length >= 2;
  }

  private isSharedPresentationRoute(route: ReaderRoute): boolean {
    return route === 'downloads' || route === 'detail' || route === 'source' || route === 'sourceTools';
  }

  underlyingVisitSharesPresentation(): boolean {
    if (this.routeTrail.length < 2) return false;
    const current = this.routeTrail[this.routeTrail.length - 1];
    const underlying = this.routeTrail[this.routeTrail.length - 2];
    if (underlying.pendingDownloadParentRestore !== undefined ||
      current.pendingDownloadParentRestore !== undefined) {
      return true;
    }
    if (this.isSharedPresentationRoute(current.route)) {
      for (let i = this.routeTrail.length - 2; i >= 0; i -= 1) {
        if (this.routeTrail[i].route === current.route) return true;
      }
    }
    if (this.isSharedPresentationRoute(underlying.route)) {
      for (let i = this.routeTrail.length - 3; i >= 0; i -= 1) {
        if (this.routeTrail[i].route === underlying.route) return true;
      }
    }
    return false;
  }

  private pruneTemporaryBackLeases(): void {
    if (this.temporaryBackLeases.length === 0) return;
    const liveVisitIds = new Set<number>();
    for (let i = 0; i < this.routeTrail.length; i += 1) {
      liveVisitIds.add(this.routeTrail[i].visitId);
    }
    this.temporaryBackLeases = this.temporaryBackLeases.filter(
      (lease: TemporaryBackLease): boolean => liveVisitIds.has(lease.visitId),
    );
  }

  setTemporaryBack(scope: TemporaryBackScope, generation: number, owner: ReaderRuntimeOwner,
    handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean): void {
    if (identity.length === 0) return;
    if (handler === undefined) {
      // Unregister unconditionally by (scope, generation, owner, identity) so child pushes
      // or generation advances never strand zombie leases.
      for (let i = this.temporaryBackLeases.length - 1; i >= 0; i -= 1) {
        const lease = this.temporaryBackLeases[i];
        if (lease.scope === scope && lease.generation === generation &&
          lease.owner === owner && lease.identity === identity) {
          this.temporaryBackLeases.splice(i, 1);
          return;
        }
      }
      return;
    }
    if (scope !== this.current.route || generation !== this.current.generation) return;
    const visitId = this.activeVisit().visitId;
    const token = `${scope}\u0000${visitId}\u0000${generation}\u0000${identity}`;
    for (let i = this.temporaryBackLeases.length - 1; i >= 0; i -= 1) {
      if (this.temporaryBackLeases[i].token === token) {
        this.temporaryBackLeases.splice(i, 1);
      }
    }
    this.temporaryBackLeases.push({ token, visitId, scope, generation, owner, identity, handler, blocksSettingsSwitch });
  }

  canSwitchSettingsPane(owner: ReaderRuntimeOwner | undefined): boolean {
    if (owner === undefined) return false;
    const activeVisitId = this.activeVisit().visitId;
    for (let i = this.temporaryBackLeases.length - 1; i >= 0; i -= 1) {
      const lease = this.temporaryBackLeases[i];
      if (lease.visitId === activeVisitId && lease.owner === owner && lease.blocksSettingsSwitch?.() === true) {
        return false;
      }
    }
    return true;
  }

  consumeTemporaryBack(isCurrentOwner: (owner: ReaderRuntimeOwner) => boolean,
    onFailure: (error: Error) => void): boolean {
    const activeVisitId = this.activeVisit().visitId;
    const candidates: TemporaryBackLease[] = [];
    for (let i = this.temporaryBackLeases.length - 1; i >= 0; i -= 1) {
      const lease = this.temporaryBackLeases[i];
      if (lease.visitId === activeVisitId) candidates.push(lease);
    }
    for (let i = 0; i < candidates.length; i += 1) {
      const lease = candidates[i];
      const liveIndex = this.temporaryBackLeases.indexOf(lease);
      if (liveIndex < 0) continue;
      if (!isCurrentOwner(lease.owner)) {
        this.temporaryBackLeases.splice(liveIndex, 1);
        continue;
      }
      try {
        if (lease.handler()) return true;
      } catch (error) {
        // Keep Back inside the foreground page if closing its surface failed.
        onFailure(error as Error);
        return true;
      }
    }
    return false;
  }

  retire(): void {
    this.temporaryBackLeases = [];
    this.returnedBookshelfFocus = undefined;
    this.returns.retire();
  }

  snapshot(): ReaderNavigationSnapshot {
    return this.current;
  }

  backTarget(): ReaderBackTarget | undefined {
    return readerBackTarget(this.current.route, this.current.settingsSection);
  }

  dispatchBack(ports: ReaderBackPorts): boolean {
    // Fixed synchronous boolean chain:
    // 1. Native interaction -> 2. App modals & overlays -> 3. Page local state
    // -> 4. Page exit admission -> 5. Global navigation back decision.
    if (ports.nativeSurface?.() === true) return true;
    for (const layer of APP_OVERLAY_BACK_ORDER) {
      if (layer === 'bookRemoval' && ports.bookRemoval !== undefined) {
        ports.bookRemoval();
        return true;
      }
      if (layer === 'mangaSelection' && ports.mangaSelection !== undefined) {
        ports.mangaSelection();
        return true;
      }
      if (layer === 'sourceSwitch' && ports.sourceSwitch !== undefined) {
        ports.sourceSwitch();
        return true;
      }
      if (layer === 'jsonImport' && ports.jsonImport !== undefined) {
        ports.jsonImport();
        return true;
      }
      if (layer === 'bookshelfImport' &&
        (this.current.route === 'bookshelf' || this.current.route === 'bookshelfMultiSelect') &&
        ports.bookshelfImport !== undefined) {
        ports.bookshelfImport();
        return true;
      }
      if (layer === 'bookshelfGroup') {
        if (ports.bookshelfGroup()) return true;
      }
    }
    if (this.consumeTemporaryBack((owner: ReaderRuntimeOwner): boolean => owner === ports.temporaryOwner(),
      ports.onTemporaryFailure)) return true;
    if (ports.exitAdmission?.() === true) return true;
    if (this.current.route === 'bookshelf') {
      if (this.returns.awaitingBookshelfPreparationExit()) return true;
      if (ports.shelfPreparation !== undefined) {
        ports.shelfPreparation();
        return true;
      }
    }
    const target = ports.wideSettings === true && this.settingsPane() !== undefined && this.current.route !== 'sourceTools' ?
      'bookshelf' : this.backTarget();
    if (target === undefined) return false;
    ports.destination(target);
    return true;
  }

  routeMotion(): ReaderRouteMotionKind { return this.lastRouteMotion; }

  settingsPane(): SettingsPane | undefined {
    const route = this.current.route;
    if (route === 'settings') return this.current.settingsSection === 'home' ? 'general' : this.current.settingsSection;
    if ((route === 'source' || route === 'sourceTools') && this.returns.sourceOrigin().target === 'settings') return 'source';
    if (route === 'sync' && isReaderProductSurfaceEnabled('sync')) return route;
    if (route === 'bookshelfSettings' && this.bookshelfSettingsOriginRoute() === 'settings') return route;
    if (route === 'downloads' && this.returns.downloadsFromSettings()) return route;
    if (route === 'rulesManagement' && this.rulesManagementOriginRoute() === 'settings') return route;
    return undefined;
  }

  retainsDetailDirectory(): boolean {
    const retained = this.returns.snapshot();
    if (this.current.route === 'detail') return retained.retainedReader?.originRoute === 'directory';
    return (this.current.route === 'reading' || this.current.route === 'directory') &&
      retained.readingOrigin === 'directory';
  }

  show(route: ReaderRoute, motion?: ReaderRouteMotionKind): ReaderNavigationSnapshot {
    if (this.current.route === 'directory' && this.current.directoryReturnTarget === 'detail' && route === 'reading')
      this.returns.rememberDirectoryReaderOrigin();
    const resolved = motion ?? (this.current.route === 'downloads' && route === 'reading' &&
      this.returns.isPushingNewReadingFromDownloads() ? 'push' : undefined);
    return this.presentRoute(route, this.current.directoryReturnTarget, resolved);
  }

  private lastIndexOfRoute(route: ReaderRoute): number {
    for (let i = this.routeTrail.length - 1; i >= 0; i -= 1) {
      if (this.routeTrail[i].route === route) return i;
    }
    return -1;
  }

  private presentRoute(route: ReaderRoute, target: DirectoryReturnTarget,
    preferredMotion?: ReaderRouteMotionKind, targetVisitId?: number): ReaderNavigationSnapshot {
    const previous = this.activeVisit();
    if (route !== previous.route || (targetVisitId !== undefined && targetVisitId !== previous.visitId)) {
      this.lastPreTransitionVisitIds = this.stackVisitIds();
      const parentIdx = targetVisitId !== undefined
        ? this.findVisitIndex(targetVisitId)
        : this.lastIndexOfRoute(route);
      const tabs = isMainTabRoute(previous.route) && isMainTabRoute(route);
      const resolvedMotion: ReaderRouteMotionKind = preferredMotion ?? (tabs ? 'tab' : parentIdx >= 0 ? 'pop' : 'push');
      this.lastRouteMotion = resolvedMotion;
      switch (resolvedMotion) {
        case 'tab': {
          const tabVisit = this.createVisit(route, previous.generation, target, previous.settingsSection);
          tabVisit.readingOrigin = previous.readingOrigin;
          tabVisit.detailReturnRoute = previous.detailReturnRoute;
          this.routeTrail = [tabVisit];
          break;
        }
        case 'pop': {
          if (parentIdx >= 0) {
            const targetVisit = this.routeTrail[parentIdx];
            this.routeTrail = this.routeTrail.slice(0, parentIdx + 1);
            this.routeTrail[parentIdx] = {
              ...targetVisit,
              generation: previous.generation,
              directoryReturnTarget: target,
              settingsSection: previous.settingsSection,
            };
          } else {
            const fallback = this.createVisit(route, previous.generation, target, previous.settingsSection, previous);
            this.routeTrail = [fallback];
          }
          break;
        }
        case 'push': {
          const next = this.createVisit(route, previous.generation, target, previous.settingsSection, previous);
          this.routeTrail.push(next);
          break;
        }
      }
      this.pruneTemporaryBackLeases();
      if (previous.route === 'bookshelf') this.returnedBookshelfFocus = undefined;
      this.syncCurrent();
      return this.current;
    }
    if (target !== previous.directoryReturnTarget) {
      this.routeTrail[this.routeTrail.length - 1] = { ...previous, directoryReturnTarget: target };
      this.syncCurrent();
    }
    return this.current;
  }

  advance(): ReaderNavigationSnapshot {
    const prev = this.activeVisit();
    this.temporaryBackLeases = this.temporaryBackLeases.filter(
      (lease: TemporaryBackLease): boolean => !(lease.visitId === prev.visitId && lease.generation === prev.generation),
    );
    this.returnedBookshelfFocus = undefined;
    this.returns.cancelReaderExit();
    this.routeTrail[this.routeTrail.length - 1] = { ...prev, generation: prev.generation + 1 };
    this.syncCurrent();
    return this.current;
  }

  openDirectory(target: DirectoryReturnTarget, prepare: () => boolean): ReaderNavigationSnapshot | undefined {
    const origin = target === 'readerControl' ? 'reading' : 'detail';
    const opening = this.current;
    if (opening.route !== origin || !prepare() || this.current !== opening) return undefined;
    this.preparedReaderDestination = target === 'readerControl' ? 'directory' : 'reading';
    return this.presentRoute('directory', target, 'push');
  }

  closeDirectory(reading: boolean, requestReaderExit: () => void): ReaderNavigationSnapshot | undefined {
    if (this.current.route !== 'directory') return undefined;
    if (reading && this.current.directoryReturnTarget !== 'readerControl') {
      requestReaderExit();
      return undefined;
    }
    this.preparedReaderDestination = 'reading';
    return this.presentRoute(reading ? 'reading' : 'detail', this.current.directoryReturnTarget, 'pop');
  }

  backFromDetail(exit: ReaderExitLease | undefined, returnToParent: () => void): void {
    if (this.current.route !== 'detail') return;
    if (exit !== undefined) {
      // A reader may still be preparing behind the detail. Its own exit
      // settles the session before leaving the journey.
      this.returns.requestParentAfterExit(exit, 'detailOrigin');
    } else {
      returnToParent();
    }
  }

  returnFromDetail(owner: ReaderRuntimeOwner | undefined, ports: DetailReturnPorts): void {
    const opening = this.current;
    if (opening.route !== 'detail') return;
    switch (this.returns.detailReturnTarget(owner)) {
      case 'reader':
        ports.resumeReader();
        return;
      case 'search':
        this.returns.leaveDetailJourney();
        if (!this.advanceOpening(opening, ports.leaveForSearch)) return;
        this.prepareReaderDestination('reading');
        ports.restoreSearch(this.show('search', 'pop'));
        return;
      case 'bookshelf':
        ports.showBookshelf(this.returns.takeBookshelfDetailFocus());
        return;
      case 'discover':
        this.returns.leaveDetailJourney();
        ports.showDiscover();
        return;
    }
  }

  isSearchDetailJourney(): boolean {
    const route = this.current.route;
    return (route === 'detail' || route === 'reading' || route === 'directory') &&
      this.returns.snapshot().detailParent === 'search';
  }

  admitDetailFrom(origin: DetailOriginRoute, open: () => void): boolean {
    const opening = this.current;
    if (opening.route !== origin) return false;
    open();
    return this.current.route === 'detail' && this.current.generation === opening.generation + 1;
  }

  openBookshelfDetail(focus: BookshelfDetailReturnFocus | undefined, open: () => void): void {
    if (this.admitDetailFrom('bookshelf', open) && focus !== undefined)
      this.returns.rememberBookshelfDetailFocus(focus);
  }

  returnToBookshelf(focus: BookshelfDetailReturnFocus | undefined, advance: () => void,
    motion?: 'tab'): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    this.returns.leaveDetailJourney();
    if (!this.advanceOpening(opening, advance)) return undefined;
    this.prepareReaderDestination('reading');
    this.returns.setSourceOrigin();
    this.returnedBookshelfFocus = focus;
    return this.show('bookshelf', motion);
  }

  showReadingOrigin(): ReaderNavigationSnapshot {
    this.prepareReaderDestination('reading');
    const origin = this.returns.snapshot().readingOrigin;
    return this.presentRoute(origin, origin === 'directory' ? 'detail' : this.current.directoryReturnTarget,
      this.returns.readingOriginMotion());
  }

  openBookshelfMultiSelect(advance: () => void): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    if (opening.route !== 'bookshelf' || !this.advanceOpening(opening, advance)) return undefined;
    return this.show('bookshelfMultiSelect');
  }

  finishBookshelfMultiSelect(advance: () => void): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    if (opening.route !== 'bookshelfMultiSelect' || !this.advanceOpening(opening, advance)) return undefined;
    return this.show('bookshelf');
  }

  openLibrarySearch(advance: () => void, admit: () => boolean): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    if (opening.route !== 'bookshelf' || !this.advanceOpening(opening, advance)) return undefined;
    const prepared = this.current;
    if (!admit() || this.current !== prepared) return undefined;
    return this.show('search');
  }

  takeReturnedBookshelfFocus(generation: number): BookshelfDetailReturnFocus | undefined {
    if (this.current.route !== 'bookshelf' || generation !== this.current.generation) return undefined;
    const focus = this.returnedBookshelfFocus;
    this.returnedBookshelfFocus = undefined;
    return focus;
  }

  openDownloadChapter(ports: DownloadChapterNavigationPorts): boolean {
    const opening = this.current;
    if (opening.route !== 'downloads') return false;
    if (ports.readingActive()) {
      // Switch-book from downloads while a covered reading session is still alive:
      // ask the covered reader to save and hand off first; never drop D1 or A on refusal/cancel,
      // and never fall through to a second openBook call after handoff.
      ports.requestReaderHandoff?.();
      return false;
    }
    const admitted = this.returns.openReadingFromDownloads((parent: DetailReturnRoute): boolean => {
      ports.openBook(parent);
      return this.current.generation !== opening.generation && this.current.route === 'reading' && ports.readingActive();
    });
    // Detail admission may retire the downloads opening before starting the reader.
    // A refusal without a generation change leaves the opening intact.
    if (!admitted && this.current.generation !== opening.generation &&
      (this.current.route === 'downloads' || this.current.route === 'detail') && !ports.readingActive())
      ports.restoreDownloads({ kind: 'resume' });
    return admitted;
  }

  openDownloads(intent: SharedDownloadOpeningIntent, currentBook: () => ShelfBook | undefined,
    advance: () => void, detailSeed?: RemoteReadingBookSeed,
    captureReaderReturn?: () => ReaderReturnContext | undefined,
    launchMeta?: DownloadReadingLaunchMeta): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    const origin = opening.route;
    const originDirTarget = opening.directoryReturnTarget;
    const fromActiveReader = intent.kind === 'readerRequest' &&
      retainedReaderRoute(origin, originDirTarget) !== undefined;
    if (intent.kind === 'fresh' && origin !== 'bookshelf' && origin !== 'settings' &&
      origin !== 'detail' && origin !== 'directory') return undefined;
    const book = (intent.kind === 'fresh' && (origin === 'detail' || origin === 'directory')) || fromActiveReader
      ? currentBook()
      : undefined;
    if (fromActiveReader && captureReaderReturn !== undefined && book === undefined) return undefined;
    if (!this.advanceOpening(opening, advance)) return undefined;
    const readerReturn = fromActiveReader && captureReaderReturn !== undefined ? captureReaderReturn() : undefined;
    if (intent.kind === 'resume') {
      const openingPendingRestore = this.routeTrail[this.routeTrail.length - 1]?.pendingDownloadParentRestore;
      const parentDownloadVisit = this.routeTrail.length >= 2 ?
        this.routeTrail[this.routeTrail.length - 2] : undefined;
      const existingDownloadIndex = this.lastIndexOfRoute('downloads');
      const targetVisitId = parentDownloadVisit?.route === 'downloads'
        ? parentDownloadVisit.visitId
        : (existingDownloadIndex >= 0 ? this.routeTrail[existingDownloadIndex].visitId : undefined);
      const next = targetVisitId !== undefined
        ? this.presentRoute('downloads', originDirTarget, 'pop', targetVisitId)
        : this.show('downloads', 'pop');
      if (openingPendingRestore !== undefined && this.routeTrail.length > 0) {
        const lastIdx = this.routeTrail.length - 1;
        this.routeTrail[lastIdx] = {
          ...this.routeTrail[lastIdx],
          pendingDownloadParentRestore: openingPendingRestore,
        };
        this.syncTrail();
      }
      return next;
    }
    const next = this.show('downloads', 'push');
    // Bind origin/book/parent strictly AFTER admission succeeded.
    if (intent.kind === 'fresh') {
      this.returns.rememberDownloadOrigin(origin, (): ShelfBook | undefined => book, detailSeed);
    } else if (fromActiveReader && book !== undefined && captureReaderReturn !== undefined) {
      this.returns.bindActiveReaderDownloadOrigin(book, readerReturn, detailSeed, {
        readerRoute: origin === 'directory' && originDirTarget === 'readerControl' ? 'directory' : 'reading',
        chapterIndex: launchMeta?.chapterIndex,
        mangaOfflineChapterId: launchMeta?.mangaOfflineChapterId,
      });
      this.returns.clearPendingDownloadParentRestore();
    }
    return next;
  }

  returnFromDownloads(ports: DownloadReturnPorts): void {
    if (this.current.route === 'downloads') this.returns.returnFromDownloads(ports);
  }

  openSourceManagement(target: SourceManagementReturnTarget, keyword: string,
    advance: () => void): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    if (opening.route !== target || !this.advanceOpening(opening, advance)) return undefined;
    this.returns.setSourceOrigin(target, keyword);
    return this.show('source');
  }

  openSourceTools(advance: () => void): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    if (opening.route !== 'source' || !this.advanceOpening(opening, advance)) return undefined;
    return this.show('sourceTools');
  }

  backFromSourceTools(advance: () => void): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    if (opening.route !== 'sourceTools' || !this.advanceOpening(opening, advance)) return undefined;
    return this.show('source', 'pop');
  }

  sourceImportSearchAction(current: () => boolean, submit: () => void): (() => void) | undefined {
    const opening = this.current;
    const origin = this.returns.sourceOrigin();
    if (opening.route !== 'source' || origin.target !== 'search' || origin.keyword.length === 0) return undefined;
    let submitted = false;
    return (): void => {
      if (submitted || this.current !== opening || this.returns.sourceOrigin() !== origin || !current()) return;
      submitted = true;
      submit();
    };
  }

  closeSourceManagement(autoSearch: boolean, advance: () => void): SourceManagementReturn | undefined {
    const opening = this.current;
    if (opening.route !== 'source') return undefined;
    const origin = this.returns.sourceOrigin();
    if (!this.advanceOpening(opening, advance) || this.returns.sourceOrigin() !== origin) return undefined;
    this.returns.takeSourceOrigin();
    const snapshot = this.show(origin.target, 'pop');
    return origin.target === 'search' && autoSearch && origin.keyword.length > 0 ?
      { snapshot, keyword: origin.keyword } : { snapshot };
  }

  setSettingsSection(section: SettingsSection): ReaderNavigationSnapshot {
    const prev = this.activeVisit();
    if (section !== prev.settingsSection) {
      this.routeTrail[this.routeTrail.length - 1] = { ...prev, settingsSection: section };
      this.syncCurrent();
    }
    return this.current;
  }

  openSettingsHome(): ReaderNavigationSnapshot {
    this.setSettingsSection('home');
    return this.show('settings', 'tab');
  }

  selectSettingsSection(section: SettingsSection, back: () => void): ReaderNavigationSnapshot | undefined {
    if (this.current.route !== 'settings' || section === this.current.settingsSection) return undefined;
    if (section === 'home') {
      back();
      return undefined;
    }
    return this.setSettingsSection(section);
  }

  openBookshelfSettings(advance: () => void): ReaderNavigationSnapshot | undefined {
    const opening = this.current;
    const origin = opening.route;
    if (origin !== 'settings' && origin !== 'bookshelf') return undefined;
    if (!this.advanceOpening(opening, advance)) return undefined;
    return this.show('bookshelfSettings', 'push');
  }

  backFromBookshelfSettings(showSettings: () => void, showBookshelf: () => void): void {
    if (this.current.route !== 'bookshelfSettings') return;
    if (this.bookshelfSettingsOriginRoute() === 'settings') showSettings();
    else showBookshelf();
  }

  setRulesManagementOrigin(target: RulesManagementReturnTarget): void {
    const prev = this.activeVisit();
    this.routeTrail[this.routeTrail.length - 1] = { ...prev, rulesOrigin: target };
    this.syncCurrent();
  }

  takeRulesManagementOrigin(): RulesManagementReturnTarget {
    const target = this.rulesManagementOriginRoute();
    const prev = this.activeVisit();
    this.routeTrail[this.routeTrail.length - 1] = { ...prev, rulesOrigin: 'settings' };
    this.syncCurrent();
    return target;
  }

  private advanceOpening(opening: ReaderNavigationSnapshot, advance: () => void): boolean {
    if (this.current !== opening) return false;
    advance();
    return this.current.route === opening.route && this.current.generation === opening.generation + 1;
  }
}
