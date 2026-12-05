import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { readerBeginTransition, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import {
  findReusableReadingWindowChapter, normalizeReadingProgressRatio,
} from '../application/ReadingChapterOpening';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { RemoteReadingPositionContext } from '../../../common/reading/RemoteReadingPositionMigration';
import {
  READER_CHAPTER_LOADING_DELAY_MS, ReaderChapterPresentationGate, type ReaderChapterLoadSource,
  type ReaderChapterPresentationLease,
} from '../presentation/ReaderChapterPresentationGate';
import { READER_PAGE_TURN_SLOT_A, READER_PAGE_TURN_SLOT_B, ReaderPageTurnRenderPage } from './ReaderPageTurnStage';
import type { ReaderTtsFollowLease } from './ReaderTtsPageFollow';
import type { ReaderReadingSessionInput } from './ReaderReadingSessionComposition';
import type { ReadingEntryNavigation } from '../application/ReadingEntrySnapshot';
import type {
  LocalReadingContentMetrics, LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';
import { formatReaderPageClock } from '../application/ReaderPageClock';
import type { ReadingPaginationKey, ReadingPaginationPrefix } from '../application/ReadingPaginationIndex';
import { batteryInfo } from '@kit.BasicServicesKit';
import {
  ReaderPageChromeSnapshot, ReaderPageOrdinal, formatReaderPageBottomProgress, formatReaderPageProgress,
  readerPageSurfaceIdentity, readerPageTextureIdentity, ReaderFacingChapterPreview, type ReaderFacingChapter,
} from '../presentation/ReaderPageChromeModel';
import { READER_CONTROL_PROGRESS_MAX, READER_CONTROL_PROGRESS_MIN } from './ReaderControlMotionGeometry';
import { readerPageBottomJustifyGap } from './ReaderPageChromeLayout';
import type { ReaderPageTurnDirection } from './ReaderPageGestureState';
import type { ReaderRetainedChapterFrame } from './ReaderReadingHostContracts';
export type { ReaderRetainedChapterFrame } from './ReaderReadingHostContracts';

interface ReaderContinuousChromeCatalogWitness {
  readonly toc: LocalReadingTocEntry[];
  readonly revision: number;
  readonly navigation: ReadingEntryNavigation | undefined;
}

interface ReaderContinuousChromeCache {
  readonly revision: number;
  readonly chapter: ReadingSessionChapter | undefined;
  readonly chapterTitle: string;
  readonly bookTitle: string;
  readonly clock: string;
  readonly scalar: number;
  readonly scalarCount: number;
  readonly catalog: ReaderContinuousChromeCatalogWitness;
  readonly catalogPending: boolean;
  readonly metrics: LocalReadingContentMetrics | undefined;
  readonly snapshot: ReaderPageChromeSnapshot;
}

/** Keeps the page-owned title/footer and drawing identities on the same
 * admitted frame. A retained chapter and a frozen turn can both outlive the
 * current measurement, but neither can change the durable page position. */
export class ReaderReadingPresentationHost {
  private readonly facingPreview: ReaderFacingChapterPreview = new ReaderFacingChapterPreview();
  private continuousChrome: ReaderContinuousChromeCache | undefined = undefined;
  private clockTimer: number = -1;
  private pendingClockText: string | undefined = undefined;
  private pendingBatteryPercent: number | undefined = undefined;

  private readonly gate: ReaderChapterPresentationGate<ReaderRetainedChapterFrame> =
    new ReaderChapterPresentationGate<ReaderRetainedChapterFrame>();
  private loadingDelayTimer: number = -1;
  private retainedSpeech: ReaderTtsFollowLease | undefined = undefined;
  private speechCommitAdmitted: boolean = false;
  private lastReadyPage: PhysicalReadingPage | undefined = undefined;
  private lastReadySelection: number = -1;

  private readonly host: ReaderReadingSessionInput;

  constructor(host: ReaderReadingSessionInput) {
    this.host = host;
  }

  captureRetained(): ReaderRetainedChapterFrame | undefined {
    const measured = this.host.measuredPage();
    const page = measured.page;
    if (page === undefined || this.host.pageTurnProjection().visibleFragments.length === 0) return undefined;
    const preparedOrigin = this.host.turnRuntime().preparation.pending?.origin ?? measured.previousChapterMeasurement?.origin;
    const materialized = measured.chapter !== undefined && measured.chapterLayoutMap !== undefined &&
      measured.materializedChapterSelectionToken === measured.selection;
    const context = preparedOrigin ?? (materialized ? this.host.measuredPage().captureMaterializedChapterContext() : undefined);
    if (context === undefined) return undefined;
    const continuousChrome = this.continuousFrameChrome();
    return { renderPage: this.currentPage(), page, context, continuousChrome };
  }

  currentPage(): ReaderPageTurnRenderPage {
    const retained = this.retainedChapterFrame();
    if (retained !== undefined) return retained.renderPage;
    const frozen = this.host.turnRuntime().settlement.pageTurn.frozen(this.host.pageTurnProjection().pageTurnRenderRevision);
    if (frozen !== undefined) return frozen.current;
    const revision = this.host.pageTurnProjection().pageTurnRenderRevision;
    const origin = this.host.turnRuntime().preparation.pending?.origin;
    const measured = this.host.measuredPage();
    const chapterIndex = origin?.chapter.chapterIndex ?? measured.chapter?.chapterIndex ?? -1;
    const pageStart = measured.page?.startScalar ?? -1;
    const contentVersion = origin?.contentVersion ?? measured.materializedContentVersion;
    const scalarCount = origin?.layoutMap.scalarCount() ?? measured.chapterLayoutMap?.scalarCount() ?? 0;
    const key = this.paginationKey(chapterIndex, contentVersion);
    const ordinal = this.pageChromeOrdinal(key, pageStart, measured.physicalPagination.draft);
    const chrome = this.snapshot(chapterIndex, pageStart, scalarCount, ordinal);
    const bottomJustifyGap = measured.page === undefined ? 0 : this.bottomJustifyGap(measured.page);
    const bookmark = this.host.readerBookmark().snapshotCurrent(this.host.pageTurnProjection().pageTurnRenderRevision);
    const facingChapter = this.facingChapter(chapterIndex);
    const layoutSignature = key?.layoutSignature ?? '';
    const textureIdentity = readerPageTextureIdentity(this.host.sourceId(), this.host.bookId(),
      this.host.chromeState().appearanceSnapshot.activeTheme, this.host.chromeState().readerSettingsSnapshot.hideStatusBar === true,
      this.host.overlayState().sessionLaunch !== undefined, chapterIndex, pageStart, contentVersion, layoutSignature,
      bottomJustifyGap, chrome, bookmark.mode, facingChapter?.identity);
    return new ReaderPageTurnRenderPage(
      readerPageSurfaceIdentity(this.host.sourceId(), this.host.bookId(), this.host.chromeState().appearanceSnapshot.activeTheme,
        'current', chapterIndex, pageStart, contentVersion, layoutSignature),
      textureIdentity, revision, origin?.chapter.chapterTitle ?? measured.chapter?.chapterTitle ?? this.host.chromeState().chapterTitle,
      this.host.chromeState().showChapterTitle, this.host.pageTurnProjection().visibleFragments, bottomJustifyGap, chrome,
      this.host.readingViewport().visibleReadingAppearance(), bookmark, facingChapter, chapterIndex);
  }

  preparedPage(direction: ReaderPageTurnDirection): ReaderPageTurnRenderPage | undefined {
    const turn = this.host.turnRuntime().settlement.pageTurn;
    const frozen = turn.frozen(this.host.pageTurnProjection().pageTurnRenderRevision);
    if (frozen !== undefined) return direction === 'previous' ? frozen.previous : frozen.next;
    const revision = this.host.pageTurnProjection().pageTurnRenderRevision;
    const prepared = turn.neighbour(direction);
    if (prepared === undefined || !this.host.turnRuntime().input.preparedIsFresh(prepared)) return undefined;
    const ranges = prepared.context.paragraphRanges;
    const chapter = prepared.context.chapter;
    const page = prepared.page;
    const key = prepared.key;
    const showTitle = (chapter.documentRange?.startScalar ?? 0) === 0 && ranges.length > 0 && page.startScalar === ranges[0].startScalar;
    const bottomJustifyGap = this.bottomJustifyGap(page);
    const ordinal = this.pageChromeOrdinal(key, page.startScalar, this.host.measuredPage().physicalPagination.draft);
    const chrome = this.snapshot(key.chapterIndex, page.startScalar, prepared.context.layoutMap.scalarCount(), ordinal);
    const bookmark = this.host.readerBookmark().snapshotPrepared(key.chapterIndex, chapter.sourceId, chapter.bookId,
      chapter.bodyVersion, chapter.processingVersion, page.startScalar, page.endScalar);
    const facingChapter = this.facingChapter(key.chapterIndex);
    const textureIdentity = readerPageTextureIdentity(this.host.sourceId(), this.host.bookId(),
      this.host.chromeState().appearanceSnapshot.activeTheme, this.host.chromeState().readerSettingsSnapshot.hideStatusBar === true,
      this.host.overlayState().sessionLaunch !== undefined, key.chapterIndex, page.startScalar, key.contentVersion, key.layoutSignature,
      bottomJustifyGap, chrome, bookmark.mode, facingChapter?.identity);
    return new ReaderPageTurnRenderPage(
      readerPageSurfaceIdentity(this.host.sourceId(), this.host.bookId(), this.host.chromeState().appearanceSnapshot.activeTheme,
        direction, key.chapterIndex, page.startScalar, key.contentVersion, key.layoutSignature),
      textureIdentity, revision, chapter.chapterTitle, showTitle, page.fragments, bottomJustifyGap, chrome,
      this.host.readingViewport().pageReadingAppearance(page), bookmark, facingChapter, key.chapterIndex);
  }

  currentFacing(_renderRevision: number): ReaderFacingChapter | undefined {
    const retained = this.retainedChapterFrame();
    if (retained !== undefined) return retained.renderPage.facingChapter;
    return this.facingChapter(this.host.measuredPage().chapter?.chapterIndex ?? -1);
  }

  private facingChapter(chapterIndex: number): ReaderFacingChapter | undefined {
    if (this.host.readingViewport().readingLayout().facingChapterWidth <= 0 || chapterIndex < 0) return undefined;
    const nextIndex = this.host.navigation().adjacentChapterIndex(chapterIndex, 1);
    if (nextIndex === undefined) return undefined;
    return this.facingPreview.current(this.host.sourceId(), this.host.bookId(), nextIndex,
      this.host.chapterWindow().get(nextIndex), (): LocalReadingTocEntry | undefined => this.host.navigation().tocEntryAt(nextIndex));
  }

  private bottomJustifyGap(page: PhysicalReadingPage): number {
    const last = page.fragments[page.fragments.length - 1];
    return readerPageBottomJustifyGap(this.host.chromeState().readerSettingsSnapshot.alignPageBottom, page.fragments.length,
      page.contentHeight, page.bodyCapacity, last?.layoutHeight ?? 0, (last?.imageHeight ?? 0) > 0);
  }

  /** Core supplies exact processed-scalar totals for local books. Remote
   * percentages use the admitted readable TOC and one chapter's progress. */
  controlProgress(): number {
    const metrics = this.host.sessionStatus().contentMetrics;
    const measured = this.host.measuredPage();
    const retained = measured.chapter === undefined ? this.retainedChapterFrame() : undefined;
    const chapterIndex = measured.chapter?.chapterIndex ?? retained?.context.chapter.chapterIndex ?? -1;
    const chapterOffset = measured.chapter !== undefined ? measured.desiredChapterOffset : (retained?.page.startScalar ?? 0);
    if (metrics !== undefined) {
      return this.host.acquisition().metricsPercent(metrics, chapterIndex, chapterOffset);
    }
    if (this.host.mountHost().entryCatalogPending && this.host.mountHost().entryCatalogNavigation?.readableChapterCount === undefined) return 0;
    const count = this.host.mountHost().entryCatalogNavigation?.readableChapterCount ?? this.host.navigation().readingTocEntries().length;
    if (count === 0) return 0;
    const position = this.host.navigation().readableChapterPosition(chapterIndex);
    if (position < 0) return 0;
    const chapterProgress = measured.chapter !== undefined ? measured.desiredChapterProgress :
      (retained !== undefined && retained.context.layoutMap.scalarCount() > 0 ?
        retained.page.startScalar / retained.context.layoutMap.scalarCount() : 0);
    return Math.max(READER_CONTROL_PROGRESS_MIN, Math.min(READER_CONTROL_PROGRESS_MAX,
      ((position + normalizeReadingProgressRatio(chapterProgress)) / count) * READER_CONTROL_PROGRESS_MAX));
  }

  currentBodyChrome(): ReaderPageChromeSnapshot {
    const measured = this.host.measuredPage();
    const chapter = measured.chapter;
    const chapterIndex = chapter?.chapterIndex ?? -1;
    // The launch refresh follows the same layout read as the page stage.
    const key = this.paginationKey(chapterIndex, measured.materializedContentVersion);
    const pageStart = measured.page?.startScalar ?? -1;
    const ordinal = this.pageChromeOrdinal(key, pageStart, measured.physicalPagination.draft);
    return this.snapshot(chapterIndex, pageStart, measured.chapterLayoutMap?.scalarCount() ?? 0, ordinal);
  }

  /** Keep the rendered page's actual scalar anchor independent from the
   * control slider's desired destination. */
  snapshot(chapterIndex: number, pageStartScalar: number, chapterScalarCount: number,
    ordinal?: ReaderPageOrdinal): ReaderPageChromeSnapshot {
    const sessionVisible = this.host.auxiliarySession().shouldShowSessionCapsule();
    const title = this.chapterTitle(chapterIndex);
    const progressText = this.host.mountHost().entryCatalogPending && this.host.mountHost().entryCatalogNavigation?.readableChapterCount === undefined &&
      this.host.sessionStatus().contentMetrics === undefined ?
      '—' : formatReaderPageProgress(this.progressAt(chapterIndex, pageStartScalar, chapterScalarCount));
    return new ReaderPageChromeSnapshot(
      this.host.bookTitle(), this.host.chromeState().pageChromeClockText, title.length > 0 ? title : '—',
      formatReaderPageBottomProgress(ordinal, progressText),
      sessionVisible, sessionVisible ? this.host.auxiliarySession().activeSessionCapsuleWidth() : 0, sessionVisible ? this.host.auxiliarySession().activeSessionCapsuleHeight() : 0,
      this.host.chromeState().pageChromeBatteryPercent);
  }

  private continuousFrameChrome(): ReaderPageChromeSnapshot | undefined {
    const surface = this.host.surface();
    return surface.hasContinuousRenderContent() ?
      surface.continuousPageChromeSnapshot(this.host.pageTurnProjection().continuousRenderRevision,
        this.host.chromeState().continuousChromeProgressText) : undefined;
  }

  private continuousCatalog(): ReaderContinuousChromeCatalogWitness {
    return {
      toc: this.host.chromeState().tocEntries, revision: this.host.directoryOps().sourceRevision(),
      navigation: this.host.mountHost().entryCatalogNavigation,
    };
  }

  private advanceRenderRevision(): void {
    this.host.publishPageTurnProjection({ pageTurnRenderRevision: this.host.pageTurnProjection().pageTurnRenderRevision + 1 });
  }

  resetContinuousSnapshot(): void { this.continuousChrome = undefined; }

  continuousSnapshot(revision: number, scalar: number, scalarCount: number): ReaderPageChromeSnapshot {
    const chapter = this.host.measuredPage().chapter;
    const chrome = this.host.chromeState();
    const bookTitle = this.host.bookTitle(), clock = chrome.pageChromeClockText;
    const batteryPercent = chrome.pageChromeBatteryPercent;
    const visible = this.host.auxiliarySession().shouldShowSessionCapsule();
    const width = visible ? this.host.auxiliarySession().activeSessionCapsuleWidth() : 0;
    const height = visible ? this.host.auxiliarySession().activeSessionCapsuleHeight() : 0;
    const catalog = this.continuousCatalog(), catalogPending = this.host.mountHost().entryCatalogPending;
    const metrics = this.host.sessionStatus().contentMetrics;
    const previous = this.continuousChrome;
    if (previous !== undefined && previous.revision === revision && previous.chapter === chapter &&
      previous.chapterTitle === chrome.chapterTitle && previous.bookTitle === bookTitle && previous.clock === clock &&
      previous.snapshot.batteryPercent === batteryPercent &&
      previous.scalar === scalar && previous.scalarCount === scalarCount &&
      previous.catalog.toc === catalog.toc && previous.catalog.revision === catalog.revision &&
      previous.catalog.navigation === catalog.navigation && previous.catalogPending === catalogPending &&
      previous.metrics === metrics && previous.snapshot.sessionVisible === visible &&
      previous.snapshot.sessionWidth === width && previous.snapshot.sessionHeight === height) return previous.snapshot;
    const index = chapter?.chapterIndex ?? -1;
    const title = this.chapterTitle(index);
    const progress = catalogPending && catalog.navigation === undefined && metrics === undefined ?
      '—' : formatReaderPageProgress(this.progressAt(index, scalar, scalarCount));
    const snapshot = new ReaderPageChromeSnapshot(bookTitle, clock, title.length > 0 ? title : '—', progress,
      visible, width, height, batteryPercent);
    this.continuousChrome = { revision, chapter, chapterTitle: chrome.chapterTitle, bookTitle, clock,
      scalar, scalarCount, catalog, catalogPending, metrics, snapshot };
    return snapshot;
  }

  private chapterTitle(chapterIndex: number): string {
    const measured = this.host.measuredPage();
    const chapter = measured.chapter;
    if (chapter !== undefined && chapter.chapterIndex === chapterIndex && chapter.chapterTitle.length > 0) return chapter.chapterTitle;
    const entry = this.host.navigation().readingTocEntries().find((candidate: LocalReadingTocEntry): boolean => candidate.index === chapterIndex);
    if (entry?.title !== undefined && entry.title.length > 0) return entry.title;
    return measured.chapter !== undefined && measured.chapter.chapterIndex === chapterIndex ? this.host.chromeState().chapterTitle : '';
  }

  private paginationKey(chapterIndex: number, contentVersion: string): ReadingPaginationKey | undefined {
    if (!Number.isSafeInteger(chapterIndex) || chapterIndex < 0 || contentVersion.length === 0) return undefined;
    return { sourceId: this.host.sourceId(), bookId: this.host.bookId(), chapterIndex,
      layoutSignature: this.host.navigation().paginationLayoutSignature(), contentVersion };
  }

  private pageChromeOrdinal(key: ReadingPaginationKey | undefined, pageStartScalar: number,
    prefix: ReadingPaginationPrefix | undefined): ReaderPageOrdinal | undefined {
    if (key === undefined || !Number.isSafeInteger(pageStartScalar) || pageStartScalar < 0) return undefined;
    if (prefix?.matches(key) === true && prefix.observationForPageStart(pageStartScalar) !== undefined &&
      !prefix.isCanonicalPrefixForChapterStart(0)) return undefined;
    const pagination = this.host.measuredPage().physicalPagination;
    const page = pagination.index.findContainingPage(key, pageStartScalar);
    const last = pagination.index.findLastPage(key);
    if (page !== undefined && last !== undefined) return new ReaderPageOrdinal(page.pageIndex, last.pageIndex + 1);
    if (prefix === undefined || !prefix.matches(key) || !prefix.isCanonicalPrefixForChapterStart(0)) return undefined;
    const pageIndex = prefix.pageIndexAtOrBefore(pageStartScalar);
    return pageIndex >= 0 ? new ReaderPageOrdinal(pageIndex) : undefined;
  }

  private progressAt(chapterIndex: number, pageStartScalar: number, chapterScalarCount: number): number {
    if (chapterIndex < 0 || pageStartScalar < 0) return 0;
    const metrics = this.host.sessionStatus().contentMetrics;
    if (metrics !== undefined) return this.host.acquisition().metricsPercent(metrics, chapterIndex, pageStartScalar);
    if (this.host.mountHost().entryCatalogPending && this.host.mountHost().entryCatalogNavigation?.readableChapterCount === undefined) return 0;
    const count = this.host.mountHost().entryCatalogNavigation?.readableChapterCount ?? this.host.navigation().readingTocEntries().length;
    if (count === 0) return 0;
    const position = this.host.navigation().readableChapterPosition(chapterIndex);
    if (position < 0) return 0;
    const chapterProgress = chapterScalarCount > 0 ? normalizeReadingProgressRatio(pageStartScalar / chapterScalarCount) : 0;
    return ((position + chapterProgress) / count) * READER_CONTROL_PROGRESS_MAX;
  }

  frozen(): boolean {
    const turn = this.host.turnRuntime().settlement.pageTurn;
    return this.host.pageTurnProjection().pageTurnSettlementActive || turn.gesture.phase === 'tracking' ||
      turn.gesture.phase === 'dragging' || turn.gesture.phase === 'settling';
  }

  startClock(lifecycle: number): void {
    this.refreshClock(lifecycle);
    this.armClock(lifecycle);
  }

  retireClock(): void {
    this.clearClockTimer();
    this.pendingClockText = undefined;
    this.pendingBatteryPercent = undefined;
  }

  private refreshClock(lifecycle: number): void {
    if (!this.host.mountHost().isSessionActive(lifecycle)) return;
    const text = formatReaderPageClock(Date.now());
    const batteryPercent = readBatteryPercentSafe();
    if (this.frozen()) {
      this.pendingClockText = text;
      this.pendingBatteryPercent = batteryPercent;
      return;
    }
    this.admitClock(text, batteryPercent);
  }

  private armClock(lifecycle: number): void {
    this.clearClockTimer();
    const nextMinuteDelay = 60050 - (Date.now() % 60000);
    this.clockTimer = setTimeout((): void => {
      this.clockTimer = -1;
      if (!this.host.mountHost().isSessionActive(lifecycle)) return;
      this.refreshClock(lifecycle);
      this.armClock(lifecycle);
    }, nextMinuteDelay);
  }

  private clearClockTimer(): void {
    if (this.clockTimer < 0) return;
    clearTimeout(this.clockTimer);
    this.clockTimer = -1;
  }

  private admitClock(text: string, batteryPercent: number): void {
    if (this.host.chromeState().pageChromeClockText === text &&
      this.host.chromeState().pageChromeBatteryPercent === batteryPercent) return;
    this.host.publishChromeState({ pageChromeClockText: text });
    this.advanceRenderRevision();
    this.host.turnRuntime().presentation.texture.schedule();
  }

  flushDeferred(): void {
    if (this.frozen()) return;
    this.host.imageResidency().flushDeferredReadingImagePixels();
    this.host.turnRuntime().input.clearCapsule();
    const text = this.pendingClockText;
    const batteryPercent = this.pendingBatteryPercent;
    this.pendingClockText = undefined;
    this.pendingBatteryPercent = undefined;
    if (text !== undefined) {
      this.admitClock(text, batteryPercent ?? this.host.chromeState().pageChromeBatteryPercent);
    }
    this.host.auxiliarySession().flushCapsuleMeasurement();
  }

  get readyPage(): PhysicalReadingPage | undefined { return this.lastReadyPage; }

  resetReadyReceipt(): void {
    this.lastReadyPage = undefined;
    this.lastReadySelection = -1;
  }

  shouldShowChapterLoading(): boolean {
    if (!this.loadingPermitted()) return false;
    this.host.pageTurnProjection().chapterPresentationRevision;
    const lease = this.currentLease();
    return lease === undefined || this.gate.shouldShowLoading(lease, readerMotionNowMs());
  }

  retainedChapterFrame(): ReaderRetainedChapterFrame | undefined {
    const lease = this.currentLease();
    return lease === undefined ? undefined : this.gate.visibleOrigin(lease);
  }

  beginRetainedChapterPresentation(chapterIndex: number, lifecycle: number, selection: number,
    refresh: boolean = false, context?: RemoteReadingPositionContext, ttsOwner?: ReaderTtsFollowLease,
    recovery: boolean = false): void {
    this.cancelChapterLoadingDelay();
    const source: ReaderChapterLoadSource = this.host.sourceId() === this.host.localSourceId ? 'local' :
      recovery || findReusableReadingWindowChapter(this.host.chapterWindow(), chapterIndex, refresh, context) !== undefined ?
        'cache' : 'coldRemote';
    const retained = this.captureRetained();
    const lease = this.gate.begin(lifecycle, selection, source, retained, readerMotionNowMs());
    this.retainedSpeech = ttsOwner;
    this.speechCommitAdmitted = false;
    this.publishChapterRevision();
    if (source === 'coldRemote') this.armChapterLoadingDelay(lease, lifecycle, selection);
  }

  markRetainedChapterBodyReady(lifecycle: number, selection: number): void {
    const lease = this.gate.current(lifecycle, selection);
    if (lease === undefined || !this.gate.markBodyReady(lease, readerMotionNowMs())) return;
    this.publishChapterRevision();
  }

  finishRetainedChapterPresentation(lifecycle: number, selection: number): void {
    const lease = this.gate.current(lifecycle, selection);
    if (lease !== undefined && this.gate.complete(lease)) this.clearChapterPresentation();
  }

  clearChapterPresentation(): void {
    this.cancelChapterLoadingDelay();
    this.gate.clear();
    this.retainedSpeech = undefined;
    this.speechCommitAdmitted = false;
    this.publishChapterRevision();
  }

  admitTtsCommit(): void {
    if (this.retainedSpeech !== undefined) this.speechCommitAdmitted = true;
  }

  continuousChapterCommitScalar(page: PhysicalReadingPage): number {
    const owner = this.retainedSpeech;
    const offset = this.host.sessionStatus().ttsState.charStart;
    if (owner === undefined || !this.host.sessionStatus().ttsFollowHighlight || offset === undefined ||
      !this.host.playback().holdsTtsLease(owner) || !this.speechMatchesMaterializedChapter()) return page.startScalar;
    return Number.isSafeInteger(offset) && offset >= page.startScalar && offset < page.endScalar ? offset : page.startScalar;
  }

  cancelUncommittedTtsChapter(): void {
    const owner = this.retainedSpeech;
    if (owner === undefined || this.speechCommitAdmitted || this.host.sessionStatus().exitRequested || !this.host.sessionStatus().mounted ||
      this.host.playback().holdsTtsLease(owner)) return;
    const frame = this.retainedChapterFrame();
    if (frame === undefined) return;
    // An abandoned TTS measurement has no admitted progress write. Drop its
    // lease before advancing selection and republishing the retained source.
    this.clearChapterPresentation();
    this.retireAbandonedSelection();
    this.restoreRetainedOrigin(frame);
    this.host.turnRuntime().preparation.schedule();
  }

  notifyReadingPresentationReady(chapter: ReadingSessionChapter, page: PhysicalReadingPage,
    selection: number, lifecycle: number): boolean {
    const isCurrent = (): boolean => this.host.sessionStatus().phase === 'ready' &&
      this.host.navigation().isStableVisiblePageOwner(page, chapter, selection, lifecycle);
    if (!isCurrent()) return false;
    this.host.imageResidency().resolvePageImagePixels(chapter, page.fragments);
    if (this.lastReadyPage === page && this.lastReadySelection === selection) return true;
    this.lastReadyPage = page;
    this.lastReadySelection = selection;
    this.host.traceInitialReadingPhase('ready-deliver', lifecycle);
    // Consumers can request only the next missing original paragraph range.
    this.host.mountHost().hydration.scheduleCatalog();
    this.host.recovery().settle('presentation');
    try { this.host.onReadingReady(chapter.chapterIndex); }
    catch (error) {
      hilog.error(0x5244, 'Reader', '%{private}s', `ReadingExperience ready observer failed: ${(error as Error).message}`);
    }
    if (!isCurrent()) return false;
    this.host.playback().reportPrefetch();
    this.host.mountHost().prepareRemoteCatalogNearEnd();
    this.host.playback().clearTtsPositioning();
    this.host.playback().scheduleTtsFollow();
    try { this.host.speech().scheduleTtsPresentationWarmup(); }
    catch (error) {
      hilog.error(0x5244, 'Reader', '%{private}s', `ReadingExperience TTS warmup scheduling failed: ${(error as Error).message}`);
    }
    return isCurrent();
  }

  private loadingPermitted(): boolean {
    const host = this.host;
    if (!host.windowChromeActive() || host.sessionStatus().phase === 'failed' ||
      host.sourceSwitchFailureMessage().length > 0 || host.sourceSwitchOverlay().shouldShowPreparation() ||
      (host.directoryOps().selection.ticket?.closeOnCommit === false && host.controlInteraction().controlVisible())) return false;
    const measured = host.measuredPage();
    return measured.page === undefined || measured.selection !== host.chapterSelectionToken();
  }

  private publishChapterRevision(): void {
    this.host.publishPageTurnProjection({
      chapterPresentationRevision: this.host.pageTurnProjection().chapterPresentationRevision + 1,
    });
  }

  private speechMatchesMaterializedChapter(): boolean {
    const speech = this.host.sessionStatus().ttsState;
    const measured = this.host.measuredPage();
    return speech.chapterIndex === measured.chapter?.chapterIndex && speech.contentVersion === measured.materializedContentVersion;
  }

  private retireAbandonedSelection(): void {
    this.host.advanceChapterSelectionToken();
    this.host.directoryOps().selection.reset();
    this.host.acquisition().resetForChapterSelection(false, true, true);
  }

  private restoreRetainedOrigin(frame: ReaderRetainedChapterFrame): void {
    const measured = this.host.measuredPage();
    measured.restoreMaterializedChapterContext(frame.context, true);
    measured.admit(frame.page, this.host.chapterSelectionToken());
    this.host.publishPageTurnProjection({ visibleFragments: frame.page.fragments });
    this.host.publishPresentationPhase('ready');
    this.advanceRenderRevision();
  }

  private currentLease(): ReaderChapterPresentationLease | undefined {
    return this.gate.current(this.host.mountHost().lifecycleToken, this.host.chapterSelectionToken());
  }

  private armChapterLoadingDelay(lease: ReaderChapterPresentationLease, lifecycle: number, selection: number): void {
    this.loadingDelayTimer = setTimeout((): void => {
      this.loadingDelayTimer = -1;
      if (this.host.mountHost().isSelectionActive(lifecycle, selection) && this.gate.owns(lease)) this.publishChapterRevision();
    }, READER_CHAPTER_LOADING_DELAY_MS);
  }

  private cancelChapterLoadingDelay(): void {
    if (this.loadingDelayTimer < 0) return;
    clearTimeout(this.loadingDelayTimer);
    this.loadingDelayTimer = -1;
  }

  observeRetainedChapterCommit(targetChapterIndex: number, lifecycle: number, selection: number): void {
    if (!readerTransitionsEnabled()) return;
    const lease = this.gate.current(lifecycle, selection);
    if (lease === undefined || lease.source === 'coldRemote') return;
    const origin = this.gate.visibleOrigin(lease)?.context.chapter.chapterIndex;
    if (origin !== undefined && origin !== targetChapterIndex) {
      this.observeChapterTransition(lease.source, targetChapterIndex, origin);
    }
  }

  observeChapterTransition(source: 'local' | 'cache', targetChapterIndex: number, originChapterIndex?: number): void {
    if (!readerTransitionsEnabled()) return;
    const nodes = this.host.chromeState().readerSettingsSnapshot.navigationMode === 'continuous' ? ['reader-reading-interaction-host-continuous'] :
      [READER_PAGE_TURN_SLOT_A + ':transition-body', READER_PAGE_TURN_SLOT_B + ':transition-body'];
    const chapterBodyCount = nodes.length;
    nodes.push('reader-chapter-loading-state');
    readerBeginTransition({ kind: 'chapter', action: 'advance', subject: 'reader-chapter-' + source,
      scope: 'reader-chapter', nodes, chapterBodyCount, originChapterIndex, targetChapterIndex });
  }
}

function readBatteryPercentSafe(): number {
  try {
    return Number.isFinite(batteryInfo.batterySOC) && batteryInfo.batterySOC >= 0 ?
      Math.max(0, Math.min(100, Math.round(batteryInfo.batterySOC))) : -1;
  } catch (_error) {
    return -1;
  }
}

export type ReaderReadingPageChromeHost = ReaderReadingPresentationHost;
