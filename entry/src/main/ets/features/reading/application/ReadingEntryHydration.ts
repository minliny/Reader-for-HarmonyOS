import { errorMessageOf } from '../../../common/ErrorMessage';
import type { LocalReadingProgressState, LocalReadingToc, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderNavigationMode, ReaderScreenDirection } from '../../../common/reading/ReaderSettingsState';
import type { RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import {
  createRequestedRemoteReadingPositionContext, type RemoteReadingPositionContext,
} from '../../../common/reading/RemoteReadingPositionMigration';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkProjection';
import {
  hasKnownReadingImageGeometry, type ReadingChapterWindow, type ReadingSessionChapter, type ReadingSessionImage,
} from './ReadingChapterWindow';
import { readingEntryToc, type ReadingEntrySnapshot } from './ReadingEntrySnapshot';
import { ReaderOrdinaryFirstPagePersistence, type ReaderOrdinaryFirstPageReceipt } from './ReadingFirstPageOpening';
import { restartPreparedReadingEntry, type ReadingInitialChapterPorts } from './ReadingInitialChapter';
import type { ParagraphRange } from './ReadingMeasurementFacts';
import { completeReadingEntryWindow } from './ReadingMeasurementPipeline';
import type { ReadingParagraphBoundaryMode } from './ReadingParagraphProjection';
import type { ReaderProgressProducerHost, ReaderProgressProducerIntent } from './ReadingProgressCoordinator';
import { readingChapterLayoutMap, type ReadingSurfaceLayoutMap } from './ReadingSurfaceLayoutMap';
import { remoteReadingDirectoryRow, sameRemoteSessionEvidence } from './RemoteReadingEvidence';

export type ReadingFirstBuild = 'unavailable' | 'ready' | 'deferred' | 'failed';
export type ReadingEntryWindowLane = 'background' | 'foreground';

interface ReadingCatalogRequest {
  isCurrent: () => boolean;
  load: () => Promise<LocalReadingToc>;
}

interface ReadingEntryWindowOperation {
  chapter: ReadingSessionChapter;
  result: Promise<void>;
}

class ReadingEntryMount {
  readonly lifecycle: number;
  readonly startupTraceId: number;
  traceStartedAt: number = -1;
  traceDelivered: boolean = false;
  catalogTask: Promise<void> | undefined;
  catalogFrameQueued: boolean = false;
  queuedWindow: ReadingSessionChapter | undefined;
  activeWindow: ReadingEntryWindowOperation | undefined;
  completionRetries: number = 0;

  constructor(lifecycle: number, startupTraceId: number) {
    this.lifecycle = lifecycle;
    this.startupTraceId = startupTraceId;
  }
}

export interface ReadingFirstFrameReadiness {
  readonly appearanceReady: boolean;
  readonly settingsReady: boolean;
  readonly viewportReady: boolean;
  readonly fontReady: () => boolean;
  readonly sourceSwitchPending: boolean;
  readonly supportsPreparedEntry: () => boolean;
  readonly screenDirection: ReaderScreenDirection;
  readonly width: number;
  readonly height: number;
}

export interface ReadingFirstFrameRead {
  readonly sourceId: string;
  readonly bookId: string;
  readonly requestedChapter: number | undefined;
  readonly bookmark: ReaderBookmarkAnchorRequest | undefined;
  pendingProgress(): LocalReadingProgressState | undefined;
  readonly navigationMode: ReaderNavigationMode;
  isCurrent(): boolean;
  windowIsCurrent(): boolean;
  read(chapterIndex: number | undefined, isCurrent: () => boolean,
    context: RemoteReadingPositionContext | undefined): Promise<ReadingEntrySnapshot | undefined>;
  install(snapshot: ReadingEntrySnapshot): boolean;
  publish(entry: ReadingFirstFrameEntry): void;
  measure(): 'ready' | 'deferred' | 'failed';
  fail(error: Error): void;
}

interface ReadingFirstFrameEntry {
  readonly snapshot: ReadingEntrySnapshot;
  readonly map: ReadingSurfaceLayoutMap;
  readonly entries: LocalReadingTocEntry[];
  readonly progress: LocalReadingProgressState | undefined;
  readonly requestedScalar: number | undefined;
  readonly bookmarkRequestId: number | undefined;
}

interface ReadingFirstFrameTarget {
  readonly chapterIndex: number | undefined;
  readonly context: RemoteReadingPositionContext | undefined;
}

export interface ReadingEntryCatalogPort {
  pending(): boolean;
  startRequest(): ReadingCatalogRequest;
  currentChapter(): ReadingSessionChapter | undefined;
  resumeOnlyChapterIndex(): number | undefined;
  verifyResumeChapter?(entries: LocalReadingTocEntry[], current: ReadingSessionChapter): 'verified' | 'resume-only' | 'mismatch';
  installCatalog(entries: LocalReadingTocEntry[], current: ReadingSessionChapter): void;
  afterAdmitted(): void;
  fail(isCurrent: () => boolean): void;
  finish(): void;
  resumePaging(): void;
  reportDeferredFailure(error: Error): void;
}

interface ReadingEntryWindowPortRequest {
  isCurrent(): boolean;
  complete(isCurrent: () => boolean): Promise<ReadingSessionChapter>;
  boundaryMode(): ReadingParagraphBoundaryMode;
  admit(chapter: ReadingSessionChapter, ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap): void;
}

export interface ReadingEntryHydrationHost {
  isSessionActive(lifecycle: number): boolean;
  readonly chapterWindow: ReadingChapterWindow;
  readonly catalog: ReadingEntryCatalogPort;
  captureWindowSelection(chapter: ReadingSessionChapter): () => boolean;
  captureWindowRequest(chapter: ReadingSessionChapter, lane: ReadingEntryWindowLane): ReadingEntryWindowPortRequest;
  postFrame(run: () => void): void;
  reportWindowFailure(error: Error): void;
}

interface ReadingEntryDiagnostics {
  now(): number;
  mark(entryId: number, phase: string, status: string): void;
  phase(phase: string, lifecycle: number, elapsedMs: number): void;
  firstBuild(outcome: ReadingFirstBuild, elapsedMs: number): void;
}

const FIRST_PAGE_READY_TIMEOUT_MS = 30_000;
const FIRST_PAGE_COMPLETION_DEADLINE_MS = 10_000;
const FIRST_PAGE_COMPLETION_MAX_RETRIES = 3;

export interface ReadingEntryDeadlineHost {
  set(delay: number, callback: () => void): number;
  clear(handle: number): void;
  visibleBody(): boolean;
  ready(): boolean;
  activeSelection(lifecycle: number, selection: number): boolean;
  completing(): boolean;
  restartMeasurement(): void;
  fail(error: Error, lifecycle: number): void;
}

function preparedEntryUnavailable(input: ReadingFirstFrameReadiness): string {
  if (!input.appearanceReady) return 'appearanceNotReady';
  if (!input.settingsReady) return 'settingsNotReady';
  if (!input.viewportReady) return 'viewportNotReady';
  if (!input.fontReady()) return 'fontNotReady';
  if (input.sourceSwitchPending) return 'sourceSwitchPending';
  if (!input.supportsPreparedEntry()) return 'capabilityUnavailable';
  if ((input.screenDirection === 'portrait' && input.width > input.height) ||
    (input.screenDirection === 'landscape' && input.height > input.width)) return 'orientationNotReady';
  return '';
}

function firstFrameTarget(input: ReadingFirstFrameRead, progress: LocalReadingProgressState | undefined): ReadingFirstFrameTarget | undefined {
  const bookmark = input.bookmark;
  const requested = input.requestedChapter;
  if (bookmark !== undefined) {
    if (!Number.isSafeInteger(bookmark.chapterOffset) || bookmark.chapterOffset < 0 ||
      (requested !== undefined && requested !== bookmark.chapterIndex) ||
      (bookmark.chapterOffset > 0 && bookmark.positionScope === undefined)) return undefined;
    return {
      chapterIndex: bookmark.chapterIndex,
      context: createRequestedRemoteReadingPositionContext(
        input.sourceId, input.bookId, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.positionScope,
        bookmark.directoryTargetProof),
    };
  }
  const position = requested === undefined && progress?.kind === 'restored' ? progress.progress : undefined;
  if (position === undefined) return { chapterIndex: requested, context: undefined };
  if (position.bodyVersion === undefined || position.processingVersion === undefined) return undefined;
  return {
    chapterIndex: position.chapterIndex,
    context: {
      bodyVersion: position.bodyVersion,
      processingVersion: position.processingVersion,
      anchors: [{ id: 'presented', offset: position.chapterOffset }],
    },
  };
}

class ReaderEntryDeadline {
  private readonly host: ReadingEntryDeadlineHost;
  private pending: { handle: number } | undefined;

  constructor(host: ReadingEntryDeadlineHost) { this.host = host; }

  armed(): boolean { return this.pending !== undefined; }

  arm(delay: number, callback: () => void): void {
    this.cancel();
    const next = { handle: -1 };
    this.pending = next;
    next.handle = this.host.set(delay, (): void => {
      if (this.pending !== next) return;
      this.pending = undefined;
      callback();
    });
  }

  cancel(): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending !== undefined) this.host.clear(pending.handle);
  }
}

export class ReadingEntryHydrationCoordinator {
  private mount: ReadingEntryMount | undefined;
  private readonly persistence = new ReaderOrdinaryFirstPagePersistence();
  private readonly readyDeadline: ReaderEntryDeadline;
  private readonly completionDeadline: ReaderEntryDeadline;
  private readonly host: ReadingEntryHydrationHost;
  private readonly deadlines: ReadingEntryDeadlineHost;
  private readonly diagnostics: ReadingEntryDiagnostics;

  constructor(host: ReadingEntryHydrationHost, diagnostics: ReadingEntryDiagnostics, deadlines: ReadingEntryDeadlineHost) {
    this.host = host;
    this.diagnostics = diagnostics;
    this.deadlines = deadlines;
    this.readyDeadline = new ReaderEntryDeadline(deadlines);
    this.completionDeadline = new ReaderEntryDeadline(deadlines);
  }

  beginMount(lifecycle: number, startupTraceId: number): void {
    this.retireMount();
    this.mount = new ReadingEntryMount(lifecycle, startupTraceId);
  }

  retireMount(): void {
    this.mount = undefined;
    this.readyDeadline.cancel();
    this.completionDeadline.cancel();
  }

  restartPreparedEntry(lifecycle: number, selection: number, layoutReady: Promise<void>,
    ports: ReadingInitialChapterPorts): Promise<void> {
    if (this.mount?.lifecycle !== lifecycle) return Promise.resolve();
    return restartPreparedReadingEntry(lifecycle, selection, layoutReady, ports);
  }

  ensureReadyDeadline(lifecycle: number, selection: number): void {
    const mount = this.mount;
    if (mount?.lifecycle !== lifecycle || this.deadlines.visibleBody() || this.deadlines.ready() || this.readyDeadline.armed()) return;
    this.readyDeadline.arm(FIRST_PAGE_READY_TIMEOUT_MS, (): void => {
      if (this.mount !== mount || !this.deadlines.activeSelection(lifecycle, selection) ||
        this.deadlines.ready() || this.deadlines.visibleBody()) return;
      this.deadlines.fail(new Error('PAGINATION_FIRST_PAGE_READY_TIMEOUT'), lifecycle);
    });
  }

  cancelReadyDeadline(): void { this.readyDeadline.cancel(); }

  armCompletionDeadline(): void {
    const mount = this.mount;
    if (mount === undefined) return;
    this.completionDeadline.arm(FIRST_PAGE_COMPLETION_DEADLINE_MS, (): void => {
      if (this.mount !== mount || !this.deadlines.completing()) return;
      if (mount.completionRetries >= FIRST_PAGE_COMPLETION_MAX_RETRIES) {
        mount.completionRetries = 0;
        this.deadlines.fail(new Error('READING_FIRST_PAGE_COMPLETION_TIMEOUT'), mount.lifecycle);
        return;
      }
      mount.completionRetries += 1;
      this.deadlines.restartMeasurement();
      this.armCompletionDeadline();
    });
  }

  startTrace(lifecycle: number): void {
    const mount = this.mount;
    if (mount?.lifecycle !== lifecycle) return;
    mount.traceStartedAt = this.diagnostics.now();
    mount.traceDelivered = false;
  }

  trace(lifecycle: number, phase: string): void {
    try {
      const mount = this.mount;
      if (mount?.lifecycle !== lifecycle || mount.traceStartedAt < 0 || mount.traceDelivered) return;
      this.mark(phase, 'event');
      this.diagnostics.phase(phase, lifecycle, this.elapsed(mount));
    } catch (_traceErr) { /* Diagnostics must not release a first-page admission barrier. */ }
  }

  finishTrace(lifecycle: number): void {
    const mount = this.mount;
    if (mount?.lifecycle === lifecycle) mount.traceDelivered = true;
  }

  async restoreFirstFrame(lifecycle: number, readiness: ReadingFirstFrameReadiness,
    capture: () => ReadingFirstFrameRead): Promise<ReadingFirstBuild> {
    const mount = this.mount;
    if (mount?.lifecycle !== lifecycle) return 'unavailable';
    const unavailable = preparedEntryUnavailable(readiness);
    if (unavailable.length > 0) {
      this.mark('prepared-admission', unavailable);
      return 'unavailable';
    }
    let accepted: ReadingFirstFrameRead | undefined;
    try {
      const request = capture();
      const pending = request.pendingProgress();
      const target = firstFrameTarget(request, pending);
      if (target === undefined) return 'unavailable';
      const isCurrent = (): boolean => this.mount === mount && request.isCurrent();
      this.startTrace(lifecycle);
      this.trace(lifecycle, 'persisted-entry-read');
      const snapshot = await request.read(target.chapterIndex, isCurrent, target.context);
      if (snapshot === undefined || !snapshot.isCurrent() || !isCurrent() || !request.windowIsCurrent()) return 'unavailable';
      if (request.bookmark === undefined && request.requestedChapter === undefined &&
        JSON.stringify(request.pendingProgress()) !== JSON.stringify(pending)) return 'unavailable';
      const chapter = snapshot.chapter;
      const map = readingChapterLayoutMap(chapter);
      if (map.scalarCount() === 0 || (request.navigationMode === 'continuous' &&
        chapter.images.some((image: ReadingSessionImage): boolean => !hasKnownReadingImageGeometry(image)))) return 'unavailable';
      const entries = readingEntryToc(snapshot);
      if (!request.install(snapshot)) return 'unavailable';
      accepted = request;
      const bookmark = request.bookmark;
      request.publish({
        snapshot,
        map,
        entries,
        progress: bookmark !== undefined || request.requestedChapter !== undefined ?
          undefined : pending ?? snapshot.progress,
        requestedScalar: bookmark?.chapterOffset ?? snapshot.requestedScalar,
        bookmarkRequestId: bookmark?.requestId,
      });
      this.trace(lifecycle, 'persisted-entry-decoded');
      const outcome = request.measure();
      if (this.mount === mount) {
        this.mark('first-build', outcome);
        this.diagnostics.firstBuild(outcome, this.elapsed(mount));
      }
      return outcome;
    } catch (error) {
      if (accepted !== undefined) {
        if (this.mount === mount) accepted.fail(error as Error);
        return 'failed';
      }
      if (this.mount === mount) this.trace(lifecycle, 'persisted-entry-rejected');
      return 'unavailable';
    }
  }

  persistFirstPage(lifecycle: number, producer: ReaderProgressProducerHost,
    capture: () => ReaderProgressProducerIntent, presentedTurn: boolean,
    receipt: ReaderOrdinaryFirstPageReceipt): Promise<void> {
    const mount = this.mount;
    return this.persistence.persist(producer, capture, presentedTurn, {
      traceIfReaderCurrent: (): boolean => {
        if (mount?.lifecycle !== lifecycle || this.mount !== mount || !receipt.traceIfReaderCurrent()) {
          return false;
        }
        this.trace(lifecycle, 'first-persist');
        return true;
      },
      isPresentationCurrent: receipt.isPresentationCurrent,
      layoutIsCurrent: receipt.layoutIsCurrent,
      requestRemeasurement: receipt.requestRemeasurement,
      ready: receipt.ready,
      failed: receipt.failed,
    });
  }

  scheduleWindow(chapter: ReadingSessionChapter | undefined, navigation: ReaderNavigationMode,
    continuousPositionReady: boolean): void {
    const mount = this.mount;
    if (mount === undefined || chapter?.documentRange === undefined || mount.activeWindow?.chapter === chapter ||
      mount.queuedWindow === chapter || (navigation === 'continuous' && !continuousPositionReady)) return;
    mount.queuedWindow = chapter;
    const current = this.host.captureWindowSelection(chapter);
    this.host.postFrame((): void => {
      if (this.mount !== mount) return;
      if (mount.queuedWindow === chapter) mount.queuedWindow = undefined;
      if (current()) void this.expandWindow(chapter, 'background').catch((error: Error): void =>
        this.host.reportWindowFailure(error));
    });
  }

  async expandWindow(chapter: ReadingSessionChapter, lane: ReadingEntryWindowLane = 'foreground'): Promise<void> {
    const mount = this.mount;
    if (mount === undefined || chapter.documentRange === undefined) return;
    const active = mount.activeWindow;
    if (active !== undefined && active.chapter === chapter) return active.result;
    const request = this.host.captureWindowRequest(chapter, lane);
    const current = (): boolean => this.mount === mount && request.isCurrent();
    const result = completeReadingEntryWindow(request.complete(current), chapter, current, {
      firstPagePersistence: (): Promise<void> | undefined => this.persistence.pending(),
      boundaryMode: (): ReadingParagraphBoundaryMode => request.boundaryMode(),
      admit: (expanded: ReadingSessionChapter, ranges: ParagraphRange[], map: ReadingSurfaceLayoutMap): void =>
        request.admit(expanded, ranges, map),
    });
    const operation: ReadingEntryWindowOperation = { chapter, result };
    mount.activeWindow = operation;
    try { await result; }
    finally { if (mount.activeWindow === operation) mount.activeWindow = undefined; }
  }

  catalogInFlight(): boolean { return this.mount?.catalogTask !== undefined; }

  scheduleCatalog(): void {
    const mount = this.mount;
    const catalog = this.host.catalog;
    if (mount === undefined || !catalog.pending() || mount.catalogTask !== undefined || mount.catalogFrameQueued) return;
    mount.catalogFrameQueued = true;
    this.host.postFrame((): void => {
      if (this.mount !== mount) return;
      mount.catalogFrameQueued = false;
      if (!this.host.isSessionActive(mount.lifecycle)) return;
      void this.hydrateCatalog().catch((error: Error): void => catalog.reportDeferredFailure(error));
    });
  }

  async hydrateCatalog(): Promise<void> {
    const mount = this.mount;
    const catalog = this.host.catalog;
    if (mount === undefined || !catalog.pending()) return;
    if (mount.catalogTask !== undefined) return mount.catalogTask;
    const window = this.host.chapterWindow;
    const request = catalog.startRequest();
    const isCurrent = (): boolean => this.mount === mount && request.isCurrent();
    const operation = request.load().then((toc: LocalReadingToc): void => {
      if (!isCurrent()) return;
      const current = catalog.currentChapter();
      if (current === undefined || !toc.entries.some((entry: LocalReadingTocEntry): boolean =>
        entry.index === current.chapterIndex &&
        (entry.navigable !== false || entry.index === catalog.resumeOnlyChapterIndex()))) {
        throw new Error('READING_CATALOG_CURRENT_CHAPTER_MISSING');
      }
      if (catalog.resumeOnlyChapterIndex() === current.chapterIndex &&
        catalog.verifyResumeChapter?.(toc.entries, current) === 'mismatch') {
        throw new Error('READING_CATALOG_CURRENT_CHAPTER_IDENTITY_MISMATCH');
      }
      const readmit = retainNeighbours(window, current.chapterIndex);
      catalog.installCatalog(toc.entries, current);
      readmit();
      catalog.afterAdmitted();
    });
    mount.catalogTask = operation;
    try { await operation; }
    catch (error) {
      catalog.fail(isCurrent);
      throw error instanceof Error ? error : new Error(errorMessageOf(error));
    } finally {
      if (mount.catalogTask === operation) {
        mount.catalogTask = undefined;
        if (this.mount === mount) catalog.finish();
      }
    }
    if (isCurrent()) catalog.resumePaging();
  }

  private mark(phase: string, status: string): void {
    const entryId = this.mount?.startupTraceId ?? 0;
    if (entryId > 0) this.diagnostics.mark(entryId, phase, status);
  }

  private elapsed(mount: ReadingEntryMount): number {
    return Math.max(0, this.diagnostics.now() - mount.traceStartedAt);
  }
}

export interface ReadingCatalogProtectedWindow {
  bodies: (ReadingSessionChapter | undefined)[];
  discardUnprotectedPreparations(): void;
}

export interface ReadingObservedCatalogHost {
  catalogPending(): boolean;
  currentToc(): LocalReadingTocEntry[];
  protectedWindow(): ReadingCatalogProtectedWindow;
  admitSession(): boolean;
  beginCatalogUpdate(): void;
  installCatalog(entries: LocalReadingTocEntry[], current: ReadingSessionChapter): void;
  afterAdmitted(): void;
}

export function admitObservedReadingCatalog(
  session: RemoteReadingSession,
  ownerSession: RemoteReadingSession | undefined,
  current: ReadingSessionChapter,
  sourceId: string,
  bookId: string,
  window: ReadingChapterWindow,
  host: ReadingObservedCatalogHost,
): void {
  const alreadyInstalled = sameRemoteSessionEvidence(ownerSession, session);
  if (alreadyInstalled) {
    const pending = host.catalogPending();
    const toc = host.currentToc();
    if (toc.length > session.entries.length || (!pending && toc.length === session.entries.length)) return;
    for (let position = 0; position < toc.length; position += 1) {
      const before = toc[position];
      const after = pending ? session.entries.find((item): boolean => item.index === before.index) : session.entries[position];
      if (after === undefined || before.index !== after.index || before.title !== after.title ||
        (before.navigable !== false) !== (after.url.trim().length > 0)) return;
    }
  }
  const protection = host.protectedWindow();
  const protectedIndexes = new Set<number>();
  for (const body of protection.bodies) {
    if (body === undefined) continue;
    const entry = session.entries.find((item): boolean => item.index === body.chapterIndex);
    if (body.sourceId !== sourceId || body.bookId !== bookId || entry === undefined ||
      entry.url.trim().length === 0 || body.chapterUrl !== entry.url ||
      (alreadyInstalled && body.chapterTitle !== entry.title)) return;
    protectedIndexes.add(body.chapterIndex);
  }
  if (!host.admitSession()) return;
  const readmit = retainNeighbours(window, current.chapterIndex, alreadyInstalled ? protectedIndexes : undefined);
  if (alreadyInstalled) protection.discardUnprotectedPreparations();
  host.beginCatalogUpdate();
  host.installCatalog(session.entries.map((item): LocalReadingTocEntry => remoteReadingDirectoryRow(item)), current);
  readmit();
  host.afterAdmitted();
}

function retainNeighbours(window: ReadingChapterWindow, currentChapterIndex: number, protectedIndexes?: ReadonlySet<number>): () => void {
  const retained: ReadingSessionChapter[] = [];
  for (const index of window.retainedChapterIndexes()) {
    if (index === currentChapterIndex || (protectedIndexes !== undefined && !protectedIndexes.has(index))) continue;
    const chapter = window.get(index);
    if (chapter !== undefined) retained.push(chapter);
  }
  return (): void => {
    for (const chapter of retained) window.admitNeighbour(chapter);
  };
}
