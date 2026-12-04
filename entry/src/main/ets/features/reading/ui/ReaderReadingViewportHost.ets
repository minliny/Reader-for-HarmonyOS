import type { PhysicalReadingPage } from '../presentation/ReadingPhysicalPageModels';
import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { resolveMeasuredReaderAppearanceSnapshot, type ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import { readingGestureInset, type ReadingWindowLayoutInput } from '../application/ReadingMeasurementCoordinator';
import { sameReaderAppearanceLayout } from './ReaderAppearanceRenderStyle';
import { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import { READER_PHONE_REFERENCE_HEIGHT, READER_PHONE_REFERENCE_WIDTH,
  READER_TABLET_REFERENCE_HEIGHT, READER_TABLET_REFERENCE_WIDTH, ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderReadingNavigationPorts } from './ReaderReadingHostContracts';
/** Owns native window-space geometry and admits a reflow against a complete
 * published viewport. Running turns retain their prior frozen layout. */
export class ReaderReadingViewportHost {
  readonly geometry: ReaderPageGeometryHost = new ReaderPageGeometryHost();
  private readonly ports: ReaderReadingNavigationPorts;

  constructor(ports: ReaderReadingNavigationPorts) {
    this.ports = ports;
  }

  admitInitialWindowGeometry(): void {
    const metrics = ReaderWindowCoordinator.metrics();
    if (!metrics.ready || metrics.windowRect.width <= 0 || metrics.windowRect.height <= 0) return;
    this.ports.publishChromeState({
      viewportWidth: this.ports.paneWidthHint() > 0 ? this.ports.paneWidthHint() : metrics.windowRect.width,
      viewportHeight: this.ports.paneHeightHint() > 0 ? this.ports.paneHeightHint() : metrics.windowRect.height,
    });
  }

  admitReaderViewportSize(width: number, height: number, lifecycleToken: number): void {
    if (width <= 0 || height <= 0) return;
    if (this.ports.turnRuntime().inputPhase() !== 'idle') {
      this.ports.turnRuntime().settlement.pageTurn.deferViewport(width, height);
      if (this.ports.pageTurnProjection().pageTurnSettlementActive) this.admitPageTurnPresentationWidth(width);
      this.ports.turnRuntime().rollbackForDeferredMutation();
      return;
    }
    if (Math.abs(width - this.ports.chromeState().viewportWidth) < 0.01 &&
      Math.abs(height - this.ports.chromeState().viewportHeight) < 0.01) return;
    this.ports.turnRuntime().invalidate(true);
    const previousLayoutSignature = this.hasMeasuredViewport() ? this.ports.navigation().paginationLayoutSignature() : undefined;
    this.ports.publishChromeState({ viewportWidth: width, viewportHeight: height });
    this.ports.auxiliarySession().reconcileCapsuleLayout();
    if (this.ports.turnRuntime().usesBookTurnSimulation()) {
      this.ports.turnRuntime().presentation.session.configure(width, height);
    }
    this.ports.measuredPage().measurementCoordinator.rememberWindowLayout(this.windowMetricsLayoutInput());
    if (previousLayoutSignature !== undefined && previousLayoutSignature !== this.ports.navigation().paginationLayoutSignature()) {
      this.ports.measuredPage().physicalPagination.index.invalidateLayout(
        this.ports.sourceId(), this.ports.bookId(), previousLayoutSignature);
      this.ports.measuredPage().resetPaginationDraft();
    }
    if (this.ports.navigation().hasCurrentMaterializedChapter() && this.ports.sessionStatus().phase !== 'failed') {
      if (this.ports.measuredPage().measurementCompleting) {
        this.ports.measuredPage().measurementCoordinator.deferMeasurement();
        return;
      }
      this.ports.measuredPage().beginMeasurement(lifecycleToken);
    }
  }

  pageTurnStageViewportWidth(): number {
    return this.ports.pageTurnProjection().pageTurnPresentationWidth > 0 ? this.ports.pageTurnProjection().pageTurnPresentationWidth : this.ports.chromeState().viewportWidth;
  }

  reflowAfterWindowGeometryChange(): void {
    this.ports.measuredPage().measurementCoordinator.reflowWindow({
      hasTurnInFlight: (): boolean => this.ports.turnRuntime().inputPhase() !== 'idle',
      deferForTurn: (): void => {
        this.ports.turnRuntime().settlement.pageTurn.deferWindowReflow();
        this.ports.turnRuntime().rollbackForDeferredMutation();
      },
      windowLayout: (): ReadingWindowLayoutInput => this.windowMetricsLayoutInput(),
      invalidateTurn: (): void => this.ports.turnRuntime().invalidate(true),
      invalidatePagination: (): void => {
        this.ports.measuredPage().physicalPagination.index.invalidateBook(this.ports.sourceId(), this.ports.bookId());
        this.ports.measuredPage().resetPaginationDraft();
      },
      applyChrome: (): void => this.ports.preferences().applyWindowChrome(),
      hasMaterializedChapter: (): boolean => this.ports.navigation().hasCurrentMaterializedChapter() && this.ports.sessionStatus().phase !== 'failed',
      isCompleting: (): boolean => this.ports.measuredPage().measurementCompleting,
      deferMeasurement: (): void => { this.ports.measuredPage().measurementCoordinator.deferMeasurement(); },
      beginMeasurement: (): void => this.ports.measuredPage().beginMeasurement(this.ports.mountHost().lifecycleToken),
    });
  }

  effectiveViewportWidth(): number {
    return this.ports.chromeState().viewportWidth > 0 ? this.ports.chromeState().viewportWidth :
      (this.ports.expandedLayout() ? READER_TABLET_REFERENCE_WIDTH : READER_PHONE_REFERENCE_WIDTH);
  }

  hasMeasuredViewport(): boolean {
    return this.ports.chromeState().viewportWidth > 0 && this.ports.chromeState().viewportHeight > 0;
  }

  effectiveViewportHeight(): number {
    return this.ports.chromeState().viewportHeight > 0 ? this.ports.chromeState().viewportHeight :
      (this.ports.expandedLayout() ? READER_TABLET_REFERENCE_HEIGHT : READER_PHONE_REFERENCE_HEIGHT);
  }

  readingLayout(): ReaderReadingLayoutSnapshot {
    this.ports.readerWindowMetricsRevision();
    const settlementLayout = this.ports.turnRuntime().settlement.layout;
    if (settlementLayout !== undefined) return settlementLayout;
    const frozen = this.ports.turnRuntime().settlement.pageTurn.frozen(this.ports.pageTurnProjection().pageTurnRenderRevision);
    if (frozen !== undefined) return frozen.layout;
    const width = this.effectiveViewportWidth();
    const height = this.effectiveViewportHeight();
    const metrics = ReaderWindowCoordinator.metrics();
    return this.geometry.readingLayout(width, height, metrics, this.ports.expandedLayout(), this.ports.chromeState().readerSettingsSnapshot,
      this.ports.chromeState().appearanceSnapshot.pageMarginOffset ?? 0, (): number =>
        Math.max(this.ports.auxiliarySession().sessionCapsuleMetrics('autoPage').paintHeight, this.ports.auxiliarySession().sessionCapsuleMetrics('tts').paintHeight),
      (): UIContext => this.ports.uiContext(), (): string => this.ports.chromeState().pageChromeClockText);
  }

  windowMetricsLayoutInput(): ReadingWindowLayoutInput {
    return {
      layout: this.readingLayout(),
      extendIntoCutout: this.ports.chromeState().readerSettingsSnapshot.extendIntoCutout,
      hideNavigationBar: this.ports.chromeState().readerSettingsSnapshot.hideNavigationBar,
    };
  }

  readerSystemGestureLeftInset(): number {
    this.ports.readerWindowMetricsRevision();
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(16, metrics.gestureInsets.left, metrics.navigationInsets.left);
  }

  readerSystemGestureRightInset(): number {
    this.ports.readerWindowMetricsRevision();
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(16, metrics.gestureInsets.right, metrics.navigationInsets.right);
  }

  readerSystemGestureBottomInset(): number {
    this.ports.readerWindowMetricsRevision();
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(24, metrics.gestureInsets.bottom, metrics.navigationInsets.bottom);
  }

  numericAreaLength(value: Length): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  private admitPageTurnPresentationWidth(width: number): void {
    if (!Number.isFinite(width) || width <= 0) return;
    this.ports.publishPageTurnProjection({ pageTurnPresentationWidth: width });
    if (this.ports.turnRuntime().prepared.prepared !== undefined && this.ports.pageTurnProjection().pageTurnDirection !== undefined) {
      this.ports.publishPageTurnProjection({ pageTurnOffsetX: this.ports.pageTurnProjection().pageTurnDirection === 'next' ? -width : width });
    } else if (this.ports.pageTurnProjection().pageTurnSettlementActive) {
      this.ports.publishPageTurnProjection({ pageTurnOffsetX: 0 });
    }
  }

  admitAppearanceSnapshot(snapshot: ReaderAppearanceSnapshot): void {
    const previous = this.ports.chromeState().appearanceSnapshot;
    const layoutChanged = !sameReaderAppearanceLayout(previous, snapshot);
    const themeChanged = previous.activeTheme !== snapshot.activeTheme;
    if ((layoutChanged || themeChanged) && this.ports.turnRuntime().inputPhase() !== 'idle') {
      this.ports.turnRuntime().pageTurn.deferAppearance(snapshot);
      this.ports.turnRuntime().rollbackForDeferredMutation();
      return;
    }
    if (layoutChanged || themeChanged) this.ports.turnRuntime().invalidate(true);
    const previousLayoutSignature = layoutChanged && this.hasMeasuredViewport() ? this.ports.navigation().paginationLayoutSignature() : undefined;
    const measured = this.ports.measuredPage();
    const page = measured.page;
    const currentVisibleAnchor = this.ports.chromeState().readerSettingsSnapshot.navigationMode === 'continuous' ?
      this.ports.surface().continuousVisibleScalar : page !== undefined &&
      measured.selection === measured.materializedChapterSelectionToken ? page.startScalar : measured.desiredChapterOffset;

    this.ports.publishChromeState({ appearanceSnapshot: snapshot });
    if (layoutChanged || themeChanged) this.ports.auxiliarySession().reconcileCapsuleLayout();
    this.ports.preferences().applyWindowChrome();
    if (!layoutChanged) {
      if (themeChanged && this.ports.navigation().hasCurrentMaterializedChapter() && this.ports.sessionStatus().phase === 'ready') {
        this.ports.turnRuntime().preparation.schedule();
      }
      return;
    }
    if (previousLayoutSignature !== undefined && previousLayoutSignature !== this.ports.navigation().paginationLayoutSignature()) {
      this.ports.measuredPage().physicalPagination.index.invalidateLayout(this.ports.sourceId(), this.ports.bookId(), previousLayoutSignature);
    }
    this.ports.measuredPage().resetPaginationDraft();
    if (!this.ports.navigation().hasCurrentMaterializedChapter() || this.ports.sessionStatus().phase === 'failed') return;
    const scalarCount = this.ports.measuredPage().requireChapterLayoutMap().scalarCount();
    this.ports.measuredPage().desiredChapterOffset = Math.max(0, Math.min(scalarCount, currentVisibleAnchor));
    this.ports.measuredPage().desiredChapterProgress = scalarCount === 0 ? 0 : this.ports.measuredPage().desiredChapterOffset / scalarCount;
    if (this.ports.measuredPage().measurementCompleting) {
      this.ports.measuredPage().measurementCoordinator.deferMeasurement(true);
      return;
    }
    this.ports.measuredPage().beginMeasurement(this.ports.mountHost().lifecycleToken);
  }

  visibleReadingAppearance(): ReaderAppearanceSnapshot {
    return this.pageReadingAppearance(this.ports.measuredPage().page);
  }

  pageReadingAppearance(page: PhysicalReadingPage | undefined): ReaderAppearanceSnapshot {
    return resolveMeasuredReaderAppearanceSnapshot(page?.measuredAppearance, this.ports.chromeState().appearanceSnapshot);
  }
}
