import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { createCoreReadingLayout, type CoreReadingLayout } from '../application/ReadingMeasurementFacts';
import type { ReadingPaginationKey } from '../application/ReadingPaginationIndex';
import { readableReaderDirectoryEntries, readerDirectoryEntryRanks } from '../presentation/ReaderDirectoryProjection';
import { KnownReadingContentVersion, type ReaderControlSelectionDisplay } from '../presentation/ReaderPagePresentationModels';
import { createNativeReadingPaginationLayoutSignature, readerAppearanceFontScale,
  readerAppearanceLineHeight } from './ReaderAppearanceRenderStyle';
import type { ReaderMeasuredPagePublication } from './ReaderMeasuredPagePublication';
import type { ReaderReadingImageResidencyHost } from './ReaderReadingImageResidencyHost';
import type { ReaderReadingMountHost } from './ReaderReadingMountHost';
import type { ReaderReadingNavigationPorts } from './ReaderReadingHostContracts';
import type { ReaderReadingViewportHost } from './ReaderReadingViewportHost';

import type { ReaderControlSelectionStoredProgress } from '../application/ReaderControlSelectionTransaction';
import { lastVisibleReadingScalar } from '../application/ReadingChapterOpening';
import type { ReadingChapterWindow, ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReaderBookmarkAnchorRequest } from '../presentation/ReaderBookmarkAnchorRequest';
import type { ReaderDeferredChapterSelection } from '../presentation/ReaderChapterSelectionOwner';

/** Shares the mounted chapter window and physical layout keys across route requests,
 * directory selections and page turns. */
export class ReaderReadingNavigationHost {
  private readonly chapters: ReadingChapterWindow;
  private readonly measured: ReaderMeasuredPagePublication;
  private readonly mount: ReaderReadingMountHost;
  private readonly viewport: ReaderReadingViewportHost;
  private readonly images: ReaderReadingImageResidencyHost;
  private readonly ports: ReaderReadingNavigationPorts;
  private readonly knownContentVersions: KnownReadingContentVersion[] = [];
  private tocSource: LocalReadingTocEntry[] | undefined = undefined;
  private tocProjection: LocalReadingTocEntry[] = [];
  private tocRanks: Map<number, number> = new Map<number, number>();

  constructor(chapters: ReadingChapterWindow, measured: ReaderMeasuredPagePublication, mount: ReaderReadingMountHost,
    viewport: ReaderReadingViewportHost, images: ReaderReadingImageResidencyHost, ports: ReaderReadingNavigationPorts) {
    this.chapters = chapters;
    this.measured = measured;
    this.mount = mount;
    this.viewport = viewport;
    this.images = images;
    this.ports = ports;
  }

  coreLayout(): CoreReadingLayout {
    const layout = this.viewport.readingLayout();
    return createCoreReadingLayout(
      layout.viewportWidth,
      layout.viewportHeight,
      readerAppearanceFontScale(this.ports.chromeState().appearanceSnapshot) * layout.systemFontScale,
      readerAppearanceLineHeight(this.ports.chromeState().appearanceSnapshot),
    );
  }

  paginationLayoutSignature(): string {
    const layout = this.viewport.readingLayout();
    return createNativeReadingPaginationLayoutSignature(layout, this.ports.chromeState().appearanceSnapshot, this.measured.nativeMeasurement.punctuationOverflow);
  }

  currentPaginationKey(): ReadingPaginationKey {
    const chapter = this.measured.requireChapter();
    if (this.measured.materializedContentVersion.length === 0) throw new Error('READING_CONTENT_VERSION_NOT_READY');
    return {
      sourceId: this.ports.sourceId(),
      bookId: this.ports.bookId(),
      chapterIndex: chapter.chapterIndex,
      layoutSignature: this.paginationLayoutSignature(),
      contentVersion: this.measured.materializedContentVersion,
    };
  }

  paginationKeyForChapter(chapterIndex: number): ReadingPaginationKey | undefined {
    const chapter = this.chapters.get(chapterIndex);
    const contentVersion = chapter?.contentVersion ?? this.knownContentVersion(chapterIndex);
    if (contentVersion === undefined) return undefined;
    return {
      sourceId: this.ports.sourceId(),
      bookId: this.ports.bookId(),
      chapterIndex,
      layoutSignature: this.paginationLayoutSignature(),
      contentVersion,
    };
  }

  admitChapterContentVersion(chapterIndex: number, contentVersion: string): void {
    for (const known of this.knownContentVersions) {
      if (known.chapterIndex !== chapterIndex) continue;
      if (known.contentVersion !== contentVersion) {
        // A replaced body invalidates every physical layout of that chapter.
        this.measured.physicalPagination.index.invalidateChapter(this.ports.sourceId(), this.ports.bookId(), chapterIndex);
        known.contentVersion = contentVersion;
        this.measured.resetPaginationDraft();
      }
      return;
    }
    this.knownContentVersions.push(new KnownReadingContentVersion(chapterIndex, contentVersion));
  }

  knownContentVersion(chapterIndex: number): string | undefined {
    for (const known of this.knownContentVersions) {
      if (known.chapterIndex === chapterIndex) return known.contentVersion;
    }
    return undefined;
  }

  retainCurrentChapterWindow(): void {
    const retained = this.chapters.retainedChapterIndexes();
    this.measured.physicalPagination.index.retainChapterWindow(this.ports.sourceId(), this.ports.bookId(), retained);
    for (let index = this.knownContentVersions.length - 1; index >= 0; index -= 1) {
      if (retained.indexOf(this.knownContentVersions[index].chapterIndex) < 0) {
        this.knownContentVersions.splice(index, 1);
      }
    }
    this.images.releaseUnretainedReadingImages();
  }

  /** A new processed document cannot reuse cached physical pages or bodies. */
  invalidateProcessedContent(): void {
    this.measured.physicalPagination.index.invalidateBook(this.ports.sourceId(), this.ports.bookId());
    this.chapters.clear();
    this.knownContentVersions.splice(0, this.knownContentVersions.length);
    this.measured.resetPaginationDraft();
  }

  readingTocEntries(): LocalReadingTocEntry[] {
    const source = this.ports.chromeState().tocEntries;
    if (this.tocSource !== source) {
      this.tocSource = source;
      this.tocProjection = readableReaderDirectoryEntries(source);
      this.tocRanks = readerDirectoryEntryRanks(this.tocProjection);
    }
    return this.tocProjection;
  }

  tocEntryAt(chapterIndex: number): LocalReadingTocEntry | undefined {
    return this.readingTocEntries()[this.tocRanks.get(chapterIndex) ?? -1];
  }

  readableChapterPosition(chapterIndex: number): number {
    const admitted = this.mount.entryChapterPosition(chapterIndex);
    if (admitted !== undefined) return admitted;
    if (this.mount.entryCatalogPending) return -1;
    this.readingTocEntries();
    return this.tocRanks.get(chapterIndex) ?? -1;
  }

  adjacentChapterIndex(chapterIndex: number, delta: number): number | undefined {
    return this.chapters.adjacentChapterIndex(chapterIndex, delta);
  }

  isKnownControlChapter(chapterIndex: number): boolean {
    return this.chapters.contains(chapterIndex);
  }

  requestedChapterChanged(chapterIndex: number | undefined): void {
    if (chapterIndex === undefined || !this.ports.sessionStatus().mounted) return;
    if (this.ports.pageTurnProjection().pageTurnSettlementActive) {
      this.ports.turnRuntime().pageTurn.deferRequestedChapter();
      return;
    }
    if (this.ports.measuredPage().chapter?.chapterIndex === chapterIndex && this.ports.sessionStatus().phase !== 'failed') return;
    this.ports.speech().clearTtsChapterEndTimer();
    const mount = this.ports.mountHost();
    const lifecycle = mount.lifecycleToken;
    // A slower chapter fetch cannot replace the newly selected chapter.
    this.ports.advanceChapterSelectionToken();
    const selection = this.ports.chapterSelectionToken();
    this.ports.chapterPresentation().beginRetainedChapterPresentation(chapterIndex, lifecycle, selection);
    this.ports.acquisition().resetForChapterSelection();
    this.ports.publishSessionStatus({ loadingChapterIndex: { value: chapterIndex } });
    // A directory selection starts at the chapter's natural first scalar.
    mount.recordRestoration(undefined);
    mount.hydration.armReadyDeadline(lifecycle, selection);
    if (mount.gateway === undefined) {
      void mount.loadInitialReading(lifecycle);
      return;
    }
    void this.ports.acquisition().openChapter(chapterIndex, false, lifecycle, selection);
  }

  requestedBookmarkAnchorChanged(anchor: ReaderBookmarkAnchorRequest | undefined): void {
    if (anchor === undefined || !this.ports.sessionStatus().mounted) return;
    const mount = this.ports.mountHost();
    if (Number.isSafeInteger(anchor.requestId) && mount.hasConsumedBookmarkAnchor(anchor.requestId)) return;
    if (mount.gateway === undefined) {
      this.ports.advanceChapterSelectionToken();
      this.ports.chapterPresentation().beginRetainedChapterPresentation(anchor.chapterIndex, mount.lifecycleToken, this.ports.chapterSelectionToken());
      this.ports.acquisition().resetForChapterSelection();
      mount.hydration.armReadyDeadline(mount.lifecycleToken, this.ports.chapterSelectionToken());
      void mount.loadInitialReading(mount.lifecycleToken);
      return;
    }
    mount.consumeBookmarkAnchor(anchor.requestId);
    this.ports.directoryOps().selectBookmarkAnchor(anchor.chapterIndex, anchor.chapterOffset, anchor.positionScope, anchor.directoryTargetProof);
  }

  prepareChapterSelectionRequest(request: ReaderDeferredChapterSelection): boolean {
    const proof = request.positionContext?.directoryTargetProof;
    if (proof !== undefined && !this.ports.acquisition().matchesDirectoryTarget(request.chapterIndex, proof)) return false;
    const owner = request.ttsOwner;
    const playback = this.ports.playback();
    if (owner !== undefined && !playback.isTtsFollowCurrent(owner)) return false;
    if (owner === undefined) playback.invalidateTtsFollow();
    if (!this.ports.sessionStatus().mounted || !Number.isSafeInteger(request.chapterIndex) || request.chapterIndex < 0) return false;
    playback.reportPrefetch(owner === undefined, true);
    if (request.stopTts) playback.retirePendingStarts();
    return true;
  }

  queueChapterSelectionOnSettlement(request: ReaderDeferredChapterSelection): boolean {
    if (!this.ports.pageTurnProjection().pageTurnSettlementActive) return false;
    this.ports.turnRuntime().pageTurn.deferChapterSelection(request);
    return true;
  }

  loadAdmittedChapterSelection(request: ReaderDeferredChapterSelection, lifecycle: number, selection: number): void {
    this.ports.chapterPresentation().beginRetainedChapterPresentation(request.chapterIndex, lifecycle, selection,
      request.refreshContent, request.positionContext, request.ttsOwner);
    const acquisition = this.ports.acquisition();
    acquisition.resetForChapterSelection(false, request.ttsOwner !== undefined);
    this.ports.publishSessionStatus({ loadingChapterIndex: { value: request.chapterIndex } });
    const mount = this.ports.mountHost();
    mount.recordRestoration(undefined);
    mount.hydration.armReadyDeadline(lifecycle, selection);
    if (request.closeControlOnCommit && request.controlOwnerRevision === this.ports.chromeState().controlOpenRevision) {
      const control = this.ports.controlInteraction();
      if (control.controlVisible() && !control.controlShellExitArmed()) control.hideControl();
    }
    void acquisition.openChapter(request.chapterIndex, false, lifecycle, selection,
      request.requireChapterStart ? 0 : (request.requestedProgress === undefined ? request.chapterOffset : undefined),
      request.requestedProgress, request.refreshContent, request.positionContext);
  }

  restoreVerifiedControlSelection(display: ReaderControlSelectionDisplay,
    stored: ReaderControlSelectionStoredProgress): void {
    this.ports.chapterPresentation().observeRetainedChapterCommit(display.context.chapter.chapterIndex,
      this.ports.mountHost().lifecycleToken, this.ports.chapterSelectionToken());
    const measured = this.ports.measuredPage();
    measured.restoreMaterializedChapterContext(display.context, true);
    measured.admit(display.page, this.ports.chapterSelectionToken());
    this.ports.publishPageTurnProjection({ visibleFragments: display.page.fragments });
    this.ports.publishChromeState({ chapterTitle: display.context.chapter.chapterTitle });
    measured.desiredChapterOffset = stored.chapterOffset;
    measured.desiredChapterProgress = stored.chapterProgress;
    this.ports.publishChromeState({ showChapterTitle: measured.isChapterFirstPageStart(stored.chapterOffset) });
    if (display.continuous) this.ports.surface().rebuildContinuousFragments(false, stored.chapterOffset);
    this.ports.chapterPresentation().finishRetainedChapterPresentation(this.ports.mountHost().lifecycleToken, this.ports.chapterSelectionToken());
    this.ports.publishPresentationPhase('ready');
    this.ports.turnRuntime().preparation.schedule();
    this.ports.readingProgress().admitCommittedProgress(stored);
  }

  measureCommittedPageAt(chapterOffset: number): void {
    const measured = this.ports.measuredPage();
    const chapterMap = measured.requireChapterLayoutMap();
    const chapter = measured.requireChapter();
    const mount = this.ports.mountHost();
    this.ports.firstPageAdmission().markOrdinaryPageMeasurement(chapter.chapterIndex, this.ports.chapterSelectionToken(), mount.lifecycleToken);
    const lastVisible = lastVisibleReadingScalar(chapter.content, chapterMap);
    measured.desiredChapterOffset = Math.max(0, Math.min(lastVisible, chapterOffset));
    measured.desiredChapterProgress = chapterMap.scalarCount() === 0 ? 0 : measured.desiredChapterOffset / chapterMap.scalarCount();
    measured.beginMeasurement(mount.lifecycleToken);
  }

  openPageTurnChapter(chapterIndex: number, chapterOffset: number): boolean {
    if (!this.ports.sessionStatus().mounted || !this.chapters.contains(chapterIndex)) return false;
    const mount = this.ports.mountHost();
    const lifecycle = mount.lifecycleToken;
    this.ports.advanceChapterSelectionToken();
    const selection = this.ports.chapterSelectionToken();
    this.ports.chapterPresentation().beginRetainedChapterPresentation(chapterIndex, lifecycle, selection);
    const acquisition = this.ports.acquisition();
    acquisition.resetForChapterSelection(true);
    this.ports.firstPageAdmission().markOrdinaryPageMeasurement(chapterIndex, this.ports.chapterSelectionToken(), mount.lifecycleToken);
    mount.recordRestoration(undefined);
    mount.hydration.armReadyDeadline(lifecycle, selection);
    void acquisition.openChapter(chapterIndex, false, lifecycle, selection, chapterOffset);
    return true;
  }

  isSelectionCurrent(selection: number): boolean {
    return selection === this.ports.chapterSelectionToken();
  }

  hasCurrentMaterializedChapter(): boolean {
    const measured = this.ports.measuredPage();
    return measured.chapter !== undefined && measured.chapterLayoutMap !== undefined &&
      this.isSelectionCurrent(measured.materializedChapterSelectionToken);
  }

  isStableVisiblePageOwner(page: PhysicalReadingPage, chapter: ReadingSessionChapter,
    selection: number, lifecycle: number): boolean {
    const preparationOrigin = this.ports.turnRuntime().preparation.pending?.origin.chapter;
    const measured = this.ports.measuredPage();
    return this.ports.mountHost().isMountedToken(lifecycle) && !this.ports.sessionStatus().exitRequested && measured.owns(page, selection) &&
      this.isSelectionCurrent(selection) && (measured.chapter === chapter || preparationOrigin === chapter);
  }
}
