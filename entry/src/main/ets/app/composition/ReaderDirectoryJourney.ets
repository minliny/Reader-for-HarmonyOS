import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ShelfBook } from '../ReaderCoreGatewayTypes';
import type { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import type { DirectoryReturnTarget, ReaderNavigation, ReaderNavigationSnapshot } from '../navigation/ReaderNavigation';
import type { LocalReadingTocEntry } from '../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryOperation } from '../../features/reading/application/ReaderDirectoryHost';
import type { ReaderDirectoryTargetProof } from '../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderBookmarkAnchorRequest } from '../../features/reading/presentation/ReaderBookmarkProjection';
import type { ReadingBookDetail } from '../../common/reading/ReadingBookDetail';
import type { ReadingOfflineOperation } from '../../features/reading/application/ReadingOfflineHost';
import { ReaderDirectoryOperations, type ReaderDirectoryDiagnostic, type ReaderDirectoryScene } from '../../features/reading/presentation/ReaderDirectoryOperations';
import type { ReadingDirectoryNavigationPorts, ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';

const DOMAIN = 0x5244;

export interface ReaderDirectoryJourneyScope {
  owner?: ReaderRuntimeOwner;
  mount: number;
  retired: boolean;
  foreground: boolean;
  covered: boolean;
}

export interface ReaderDirectoryJourneyPorts {
  scope: () => ReaderDirectoryJourneyScope;
  ownsRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  runtime: () => ReaderRuntimeOwner | undefined;
  entry: () => ReadingEntryPresentation;
  shelfBooks: () => ShelfBook[];
  removalPending: () => boolean;
  publish: (snapshot: ReaderNavigationSnapshot) => void;
  advance: () => void;
  openReading: (chapter: number, proof?: ReaderDirectoryTargetProof, bookmark?: ReaderBookmarkAnchorRequest) => void;
  bindReader: () => void;
  requestExit: () => void;
  showDownloads: (key: string) => void;
  afterReaderExitInDetail: (action: () => void) => void;
  confirmOfflineClear: (title: string, message: string, accept: () => void, current: () => boolean) => void;
  feedback: (message: string) => void;
  bookmarkFeedback: (book: ReadingBookDetail, message: string) => void;
}

export interface PendingPreviewChapterSelection {
  sourceId: string;
  bookId: string;
  settle: () => void;
}

/** Connects directory destinations to the same reading entry and operation owners. */
export class ReaderDirectoryJourney {
  readonly operations: ReaderDirectoryOperations;
  private readonly navigation: ReaderNavigation;
  private readonly ports: ReaderDirectoryJourneyPorts;
  private pendingPreviewSelection: PendingPreviewChapterSelection | undefined = undefined;

  constructor(navigation: ReaderNavigation, ports: ReaderDirectoryJourneyPorts) {
    this.navigation = navigation;
    this.ports = ports;
    this.operations = new ReaderDirectoryOperations({
      scene: (): ReaderDirectoryScene => this.operationScene(),
      ownsRuntime: (owner): boolean => ports.ownsRuntime(owner as ReaderRuntimeOwner),
      currentEntries: (): LocalReadingTocEntry[] => ports.entry().toc,
      replaceEntries: (entries: LocalReadingTocEntry[]): void => ports.entry().replaceOwnedDirectoryEntries(entries, () => {
        const owner = ports.runtime();
        return owner === undefined ? undefined : ports.entry().currentHost(owner);
      }),
      publishBookmarks: (operation: ReaderDirectoryOperation | undefined): void => { ports.entry().directoryOperation = operation; },
      publishBookmarkAdmission: (enabled: boolean): void => {
        ports.entry().bookmarkWriteEnabled = enabled;
        ports.entry().bookmarkRecoveryRevision += 1;
      },
      publishOffline: (operation: ReadingOfflineOperation | undefined, busy: boolean): void =>
        ports.entry().publishOfflineOperation(operation, busy),
      refreshMangaDirectory: (detailOnly: boolean): void => {
        const owner = ports.runtime();
        if (owner !== undefined) void ports.entry().currentHost(owner).refreshMangaDirectoryDisplay(true, detailOnly);
      },
      feedback: ports.feedback,
      openDownloadProgress: ports.showDownloads,
      canExitReader: (): boolean => ports.entry().currentExitRequest() !== undefined,
      afterReaderExitInDetail: ports.afterReaderExitInDetail,
      confirmOfflineClear: ports.confirmOfflineClear,
      diagnostic: logDirectoryOperation,
    });
  }

  private operationScene(): ReaderDirectoryScene {
    const scope = this.ports.scope(), route = this.navigation.snapshot();
    return this.ports.entry().directoryScene({ owner: scope.owner, route: route.route,
      retired: scope.retired, mount: scope.mount, navigation: route.generation,
      foreground: scope.foreground && !scope.covered,
      detailDirectory: route.route === 'directory' && route.directoryReturnTarget === 'detail' });
  }

  navigationPorts(): ReadingDirectoryNavigationPorts {
    const showReader = (): void => this.ports.publish(this.navigation.show('reading'));
    return {
      openReading: (chapter: number, proof?: ReaderDirectoryTargetProof, bookmark?: ReaderBookmarkAnchorRequest): void => {
        this.settlePendingPreview();
        this.ports.openReading(chapter, proof, bookmark);
      },
      revealReading: (): void => {
        this.settlePendingPreview();
        showReader();
      },
      changeChapter: (keepDirectoryUntilReady: boolean, beforePresent?: () => void, afterPresent?: () => void): void => {
        this.settlePendingPreview();
        this.ports.advance();
        beforePresent?.();
        this.navigation.prepareReaderDestination('reading');
        if (!keepDirectoryUntilReady) showReader();
        afterPresent?.();
        this.ports.bindReader();
      },
      unresolvedBookmark: this.ports.bookmarkFeedback,
    };
  }

  open(target: DirectoryReturnTarget, pendingPreview?: PendingPreviewChapterSelection): boolean {
    if (target === 'detail' && this.ports.removalPending()) return false;
    const entry = this.ports.entry();
    const next = this.navigation.openDirectory(target, (): boolean => entry.prepareDirectory(target === 'readerControl'));
    if (next === undefined) return false;
    this.settlePendingPreview();
    if (pendingPreview !== undefined) {
      this.pendingPreviewSelection = pendingPreview;
    }
    this.ports.publish(next);
    this.operations.loadDirectory();
    if (target === 'detail') this.refreshDetailPosition();
    return true;
  }

  refreshDetailPosition(): void {
    const entry = this.ports.entry();
    const bound = this.ports.scope();
    const opening = this.navigation.snapshot();
    if (opening.route !== 'directory' || opening.directoryReturnTarget !== 'detail') return;
    const current = (): boolean => {
      const scope = this.ports.scope(), route = this.navigation.snapshot();
      return scope.owner === bound.owner && this.ports.ownsRuntime(bound.owner) && !scope.retired && scope.mount === bound.mount &&
        route.generation === opening.generation && route.route === 'directory' && route.directoryReturnTarget === 'detail';
    };
    entry.projectDetailDirectoryPosition(bound.owner, this.ports.shelfBooks(), current);
  }

  close(): void {
    this.settlePendingPreview();
    const next = this.navigation.closeDirectory(this.ports.entry().sessionActive, this.ports.requestExit);
    if (next !== undefined) this.ports.publish(next);
  }

  private settlePendingPreview(): void {
    const pending = this.pendingPreviewSelection;
    if (pending === undefined) return;
    this.pendingPreviewSelection = undefined;
    pending.settle();
  }

  isOpeningCurrent(opening: number, target: DirectoryReturnTarget): boolean {
    const scope = this.ports.scope();
    return scope.foreground && !scope.covered && !scope.retired && this.ports.ownsRuntime(scope.owner) &&
      this.matchesOpening(opening, target);
  }

  registerBack(target: DirectoryReturnTarget, opening: number, handler: (() => boolean) | undefined, identity: string): void {
    const owner = this.ports.scope().owner;
    if (!this.matchesOpening(opening, target) || owner === undefined || this.ports.runtime() !== owner) return;
    this.navigation.setTemporaryBack('directory', this.navigation.snapshot().generation, owner, handler, identity);
  }

  retryDetailCatalog(): void {
    const owner = this.ports.runtime(), entry = this.ports.entry();
    if (owner !== undefined && this.isOpeningCurrent(entry.detailDirectoryPresentationGeneration, 'detail')) entry.retryDirectoryCatalog(owner);
  }

  private matchesOpening(opening: number, target: DirectoryReturnTarget): boolean {
    const route = this.navigation.snapshot();
    const entry = this.ports.entry();
    const activeOpening = target === 'detail' ? entry.detailDirectoryPresentationGeneration : entry.directoryPresentationGeneration;
    return route.route === 'directory' && route.directoryReturnTarget === target && activeOpening === opening;
  }
}

function logDirectoryOperation(kind: ReaderDirectoryDiagnostic, error: Error): void {
  if (kind === 'bookmarkDelivery') {
    try { hilog.error(DOMAIN, 'Reader', 'Directory delivery failed: %{private}s', error.message); } catch (_) { /* hilog itself failed; there is no further sink for the delivery error. */ }
  } else if (kind === 'bookmarkOperation') hilog.error(DOMAIN, 'Reader', 'Bookmark operation/projection: %{private}s', error.message);
  else if (kind === 'offlineDelivery') hilog.warn(DOMAIN, 'Reader', 'Offline presentation delivery failed: %{private}s', error.message);
  else if (kind === 'sourceCleanup') hilog.warn(DOMAIN, 'Reader', 'Old source book cache cleanup failed: %{private}s', error.message);
  else hilog.error(DOMAIN, 'Reader', 'Offline operation/projection: %{private}s', error.message);
}
