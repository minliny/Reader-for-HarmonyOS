import { localBookRematerializeFailureMessage } from '../../../common/LocalBookImportContracts';
import type {
  LocalReadingProgressState,
  LocalReadingToc,
  LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingSession, RemoteReadingTocEntry } from '../../../common/reading/ReadingFlowTypes';
import { isLocalBookUnmaterializedError, RemoteReadingSourceError } from '../../../common/reading/RemoteContentAdmission';
import { RemoteReadingGatewayError } from '../../../common/reading/RemoteReadingContract';
import type { RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkProjection';
import type { ReadingEntrySnapshot } from './ReadingEntrySnapshot';
import type { ReadingParagraphBoundaryMode } from './ReadingParagraphProjection';
import type { ReadingInitialEntryGateway } from './ReadingSessionGateway';

export interface InitialReadingSelection {
  chapterIndex: number | undefined;
  bookmark: ReaderBookmarkAnchorRequest | undefined;
}

export interface InitialReadingOpenRequest {
  chapterIndex: number;
  lifecycleToken: number;
  selectionToken: number;
  offset: number | undefined;
  positionContext: RemoteReadingPositionContext | undefined;
  layoutReady: Promise<void>;
}

interface ReadingInitialChapterSelectionPort {
  readonly token: () => number;
  readonly isActive: (lifecycleToken: number, selectionToken: number) => boolean;
  readonly hasFailed: () => boolean;
  readonly target: () => InitialReadingSelection;
  readonly positionContext: (bookmark: ReaderBookmarkAnchorRequest) => RemoteReadingPositionContext | undefined;
}

interface ReadingInitialChapterSessionPort {
  readonly bookId: () => string;
  readonly isLocal: () => boolean;
  readonly sourceSwitchRequested: () => boolean;
  readonly remoteSession: () => RemoteReadingSession | undefined;
  readonly activeGateway: () => ReadingInitialEntryGateway;
  readonly ensureSession: (lifecycleToken: number, selectionToken: number, discardPreparedSession?: boolean) => Promise<void>;
  readonly retirePreparedSession: () => void;
  readonly waitForContentIdle: () => Promise<void>;
  readonly rematerializeLocalBook?: (isCurrent: () => boolean) => Promise<boolean>;
}

interface ReadingInitialChapterLayoutPort {
  readonly loadAppearance: (lifecycleToken: number) => Promise<void>;
  readonly loadSettings: (lifecycleToken: number) => Promise<void>;
  readonly paragraphBoundaryMode: () => ReadingParagraphBoundaryMode;
  readonly startTrace: (lifecycleToken: number) => void;
  readonly trace: (phase: string, lifecycleToken: number) => void;
}

interface ReadingInitialChapterCatalogPort {
  readonly discardPreparedEntry?: () => void;
  readonly clearChapterWindow: () => void;
  readonly loadToc: (isCurrent: () => boolean) => Promise<LocalReadingToc>;
  readonly admitFullToc: (entries: LocalReadingTocEntry[]) => void;
  readonly admitSnapshotToc: (snapshot: ReadingEntrySnapshot) => boolean;
  readonly configureChapterWindow: () => void;
  readonly readableToc: () => LocalReadingTocEntry[];
}

interface ReadingInitialChapterOpeningPort {
  readonly restoreProgress: (progress: LocalReadingProgressState | undefined, consumedBookmark: ReaderBookmarkAnchorRequest | undefined) => void;
  readonly openInitialChapter: (request: InitialReadingOpenRequest) => Promise<void>;
  readonly fail: (error: Error, lifecycleToken: number) => void;
}

export interface ReadingInitialChapterPorts {
  readonly selection: ReadingInitialChapterSelectionPort;
  readonly session: ReadingInitialChapterSessionPort;
  readonly layout: ReadingInitialChapterLayoutPort;
  readonly catalog: ReadingInitialChapterCatalogPort;
  readonly opening: ReadingInitialChapterOpeningPort;
}

export async function loadInitialReading(lifecycleToken: number, ports: ReadingInitialChapterPorts): Promise<void> {
  const selectionToken = ports.selection.token();
  ports.layout.startTrace(lifecycleToken);
  const layoutReady = Promise.all([ports.layout.loadAppearance(lifecycleToken), ports.layout.loadSettings(lifecycleToken)])
    .then((): void => ports.layout.trace('layout-ready', lifecycleToken));
  // The original promise carries any layout failure to chapter opening.
  void layoutReady.catch((): void => undefined);
  try {
    await ports.session.ensureSession(lifecycleToken, selectionToken);
    if (!ports.selection.isActive(lifecycleToken, selectionToken) || ports.selection.hasFailed()) return;
    await loadInitialChapter(lifecycleToken, layoutReady, ports);
  } catch (error) {
    if (ports.selection.isActive(lifecycleToken, selectionToken)) ports.opening.fail(error as Error, lifecycleToken);
  }
}

export async function restartPreparedReadingEntry(
  lifecycleToken: number,
  selectionToken: number,
  layoutReady: Promise<void>,
  ports: ReadingInitialChapterPorts,
): Promise<void> {
  ports.session.retirePreparedSession();
  await ports.session.ensureSession(lifecycleToken, selectionToken, true);
  if (ports.selection.isActive(lifecycleToken, selectionToken)) {
    void layoutReady.catch((): void => undefined);
    await loadInitialChapter(lifecycleToken, layoutReady, ports);
  }
}

async function loadInitialChapter(
  lifecycleToken: number,
  layoutReady: Promise<void>,
  ports: ReadingInitialChapterPorts,
  contentRetryCount: number = 0,
  rematerializeRetried: boolean = false,
): Promise<void> {
  const selectionToken = ports.selection.token();
  const isCurrent = (): boolean => ports.selection.isActive(lifecycleToken, selectionToken);
  const gateway = ports.session.activeGateway();
  const contentCurrent = gateway.captureEntryContentValidity?.();
  let attemptedRematerialize = rematerializeRetried;
  const attemptRematerialize = async (): Promise<boolean> => {
    if (attemptedRematerialize || ports.session.rematerializeLocalBook === undefined) return false;
    attemptedRematerialize = true;
    return await ports.session.rematerializeLocalBook(isCurrent) === true;
  };
  const unmaterializedFailure = (): RemoteReadingSourceError => new RemoteReadingSourceError(
    'LOCAL_BOOK_UNMATERIALIZED', localBookRematerializeFailureMessage(ports.session.bookId()));
  try {
    if (gateway.loadEntrySnapshot !== undefined && !gateway.hasPendingSourceSwitch() &&
      await tryInitialEntrySnapshot(lifecycleToken, selectionToken, layoutReady, ports, isCurrent, gateway)) return;
    if (!isCurrent()) return;
    const loadTocWithRecovery = async (): Promise<LocalReadingToc> => {
      let toc: LocalReadingToc | undefined;
      try { toc = await ports.catalog.loadToc(isCurrent); }
      catch (error) { if (!ports.session.isLocal() || !isLocalBookUnmaterializedError(error)) throw error; }
      if (toc !== undefined && (!ports.session.isLocal() || toc.entries.length !== 0)) return toc;
      if (await attemptRematerialize() && isCurrent()) {
        try {
          const restored = await ports.catalog.loadToc(isCurrent);
          if (restored.entries.length > 0) return restored;
        } catch (error) { if (!isLocalBookUnmaterializedError(error)) throw error; }
        throw unmaterializedFailure();
      }
      if (toc === undefined) throw unmaterializedFailure();
      return toc;
    };
    const [toc, loadedProgress] = await Promise.all([
      loadTocWithRecovery(),
      ports.session.activeGateway().loadProgress(ports.session.bookId(), isCurrent)
        .then((progress: LocalReadingProgressState): LocalReadingProgressState => {
          if (isCurrent()) ports.layout.trace('initial-progress', lifecycleToken);
          return progress;
        }),
    ]);
    if (!isCurrent()) return;
    const pendingPresentation = ports.session.activeGateway().pendingPresentedProgress?.();
    const progress = pendingPresentation ?? loadedProgress;
    if (pendingPresentation !== undefined) ports.catalog.discardPreparedEntry?.();
    ports.catalog.admitFullToc(toc.entries);
    if (!isCurrent()) return;
    ports.catalog.configureChapterWindow();
    const { chapterIndex: requested, bookmark } = ports.selection.target();
    const context = bookmark === undefined ? undefined : initialBookmarkContext(bookmark, requested, ports);
    const restored = progress.kind === 'restored' ? progress.progress : undefined;
    let target = bookmark?.chapterIndex ?? requested ?? restored?.chapterIndex;
    const remoteSession = ports.session.remoteSession();
    if (!ports.session.isLocal() && remoteSession !== undefined &&
      progress.kind === 'missing' && requested === undefined && bookmark === undefined &&
      !ports.session.sourceSwitchRequested() && !ports.session.activeGateway().hasPendingSourceSwitch()) {
      target = readerUnreadDirectoryCandidates(ports.catalog.readableToc(), remoteSession.entries)[0];
      if (target === undefined) throw new RemoteReadingSourceError('SOURCE_TOC_EMPTY', '目录没有可阅读的章节');
    }
    const chapterIndex = target !== undefined && target >= 0 ? target : ports.catalog.readableToc()[0]?.index ?? 0;
    ports.opening.restoreProgress(bookmark !== undefined || requested !== undefined ? undefined : progress, bookmark);
    await ports.opening.openInitialChapter({
      chapterIndex,
      lifecycleToken,
      selectionToken,
      offset: bookmark?.chapterOffset,
      positionContext: context,
      layoutReady,
    });
  } catch (error) {
    if (!isCurrent()) return;
    const failure = error as Error;
    if (ports.session.isLocal() && isLocalBookUnmaterializedError(failure)) {
      if (!(await attemptRematerialize()) || !isCurrent()) {
        ports.opening.fail(failure instanceof RemoteReadingSourceError && failure.kind === 'LOCAL_BOOK_UNMATERIALIZED' ?
          failure : unmaterializedFailure(), lifecycleToken);
        return;
      }
    } else {
      if (contentCurrent?.() !== false || contentRetryCount >= 2 ||
        (failure instanceof RemoteReadingGatewayError && (failure.code === 'storageFailure' || failure.code === 'identityMismatch'))) {
        ports.opening.fail(failure, lifecycleToken);
        return;
      }
      if (ports.selection.target().bookmark?.directoryTargetProof !== undefined) {
        ports.opening.fail(failure instanceof RemoteReadingGatewayError && failure.code === 'positionContextStale' ?
          failure : new RemoteReadingGatewayError('positionContextStale', 'READING_DIRECTORY_TARGET_STALE'), lifecycleToken);
        return;
      }
      await ports.session.waitForContentIdle();
      if (!isCurrent()) return;
      contentRetryCount += 1;
    }
    ports.catalog.discardPreparedEntry?.();
    ports.catalog.clearChapterWindow();
    await loadInitialChapter(lifecycleToken, layoutReady, ports, contentRetryCount, attemptedRematerialize);
  }
}

async function tryInitialEntrySnapshot(
  lifecycleToken: number,
  selectionToken: number,
  layoutReady: Promise<void>,
  ports: ReadingInitialChapterPorts,
  isCurrent: () => boolean,
  gateway: ReadingInitialEntryGateway,
): Promise<boolean> {
  const { chapterIndex: requested, bookmark } = ports.selection.target();
  const explicitSelection = bookmark !== undefined || requested !== undefined;
  let pending = gateway.pendingPresentedProgress?.();
  const pendingPosition = pending?.kind === 'restored' ? pending.progress : undefined;
  const versionedPending = pendingPosition?.bodyVersion !== undefined && pendingPosition.processingVersion !== undefined ?
    pendingPosition : undefined;
  let context: RemoteReadingPositionContext | undefined;
  if (bookmark !== undefined) {
    context = initialBookmarkContext(bookmark, requested, ports);
  } else if (!explicitSelection && versionedPending !== undefined) {
    context = {
      bodyVersion: versionedPending.bodyVersion,
      processingVersion: versionedPending.processingVersion,
      anchors: [{ id: 'presented', offset: versionedPending.chapterOffset }],
    };
  }
  const target = bookmark?.chapterIndex ?? requested ?? pendingPosition?.chapterIndex;
  ports.layout.trace('entry-core-read', lifecycleToken);
  ports.catalog.discardPreparedEntry?.();
  const readSnapshot = async (chapterIndex?: number, scope?: RemoteReadingPositionContext): Promise<ReadingEntrySnapshot | undefined> => {
    try { return await gateway.loadEntrySnapshot!(chapterIndex, isCurrent, scope, ports.layout.paragraphBoundaryMode()); }
    catch (error) {
      const failure = error as Error;
      if (failure instanceof RemoteReadingGatewayError && failure.code === 'cacheDerivedCorrupt') return undefined;
      throw error;
    }
  };
  let snapshot = await readSnapshot(target, context);
  if (!isCurrent()) return true;
  if (snapshot === undefined && !explicitSelection &&
    !ports.session.sourceSwitchRequested() && !gateway.hasPendingSourceSwitch() &&
    pending?.kind === 'restored' && pending.presentationPending === true && versionedPending !== undefined &&
    gateway.awaitPresentedProgressPersistence !== undefined) {
    if (JSON.stringify(gateway.pendingPresentedProgress?.()) !== JSON.stringify(pending)) return false;
    const confirmed = await gateway.awaitPresentedProgressPersistence() ?? versionedPending;
    if (!isCurrent()) return true;
    if (gateway.pendingPresentedProgress?.() !== undefined || confirmed.chapterIndex !== versionedPending.chapterIndex ||
      confirmed.chapterOffset !== versionedPending.chapterOffset || confirmed.bodyVersion !== versionedPending.bodyVersion ||
      confirmed.processingVersion !== versionedPending.processingVersion) return false;
    snapshot = await readSnapshot();
    if (!isCurrent()) return true;
    if (snapshot?.resumeOnly !== true || snapshot.progress.kind !== 'restored' ||
      snapshot.chapter.chapterIndex !== confirmed.chapterIndex) return false;
    const restored = snapshot.progress.progress;
    const migration = snapshot.chapter.positionMigration;
    const samePosition = restored.bodyVersion === confirmed.bodyVersion && restored.processingVersion === confirmed.processingVersion &&
      restored.chapterOffset === confirmed.chapterOffset;
    const correctedPosition = migration?.status === 'committed' && migration.previousBodyVersion === confirmed.bodyVersion &&
      migration.previousProcessingVersion === confirmed.processingVersion && migration.progress?.chapterIndex === confirmed.chapterIndex &&
      migration.progress.bodyVersion === restored.bodyVersion && migration.progress.processingVersion === restored.processingVersion &&
      migration.progress.chapterOffset === restored.chapterOffset;
    if (!samePosition && !correctedPosition) return false;
    pending = undefined;
    context = undefined;
  }
  if (snapshot === undefined || !snapshot.isCurrent()) return false;
  if (JSON.stringify(gateway.pendingPresentedProgress?.()) !== JSON.stringify(pending)) return false;
  if (!ports.catalog.admitSnapshotToc(snapshot)) return false;
  ports.catalog.configureChapterWindow();
  ports.opening.restoreProgress(explicitSelection ? undefined : pending ?? snapshot.progress, bookmark);
  ports.layout.trace('entry-snapshot', lifecycleToken);
  await ports.opening.openInitialChapter({
    chapterIndex: snapshot.chapter.chapterIndex,
    lifecycleToken,
    selectionToken,
    offset: bookmark?.chapterOffset ?? (snapshot.chapter.documentRange === undefined ? undefined : snapshot.requestedScalar),
    positionContext: context,
    layoutReady,
  });
  return true;
}

function initialBookmarkContext(
  bookmark: ReaderBookmarkAnchorRequest,
  requested: number | undefined,
  ports: ReadingInitialChapterPorts,
): RemoteReadingPositionContext | undefined {
  if (!Number.isSafeInteger(bookmark.chapterOffset) || bookmark.chapterOffset < 0 ||
    (requested !== undefined && requested !== bookmark.chapterIndex)) {
    throw new Error('READING_POSITION_SCOPE_MISMATCH');
  }
  if (!ports.session.isLocal() && bookmark.chapterOffset > 0 && bookmark.positionScope === undefined) {
    throw new Error('READING_POSITION_SCOPE_UNAVAILABLE');
  }
  return ports.selection.positionContext(bookmark);
}

/** Remote unread entry tries at most three readable chapters, in session order. */
export function readerUnreadDirectoryCandidates(
  readableEntries: LocalReadingTocEntry[],
  remoteEntries: RemoteReadingTocEntry[],
): number[] {
  const navigable = new Set<number>(readableEntries.map((entry: LocalReadingTocEntry): number => entry.index));
  const candidates: number[] = [];
  for (const entry of remoteEntries) {
    if (!navigable.has(entry.index) || entry.url.trim().length === 0) continue;
    candidates.push(entry.index);
    if (candidates.length === 3) break;
  }
  return candidates;
}
