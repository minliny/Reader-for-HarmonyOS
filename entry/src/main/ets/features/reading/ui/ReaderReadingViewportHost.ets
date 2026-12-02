import type { UIContext } from '@ohos.arkui.UIContext';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { resolveMeasuredReaderAppearanceSnapshot, type ReaderAppearanceSnapshot } from '../application/ReaderAppearanceState';
import type { ReadingPhase } from '../application/ReadingExperienceRenderSnapshots';
import { readingGestureInset, type ReadingWindowLayoutInput } from '../application/ReadingMeasurementCoordinator';
import { sameReaderAppearanceLayout } from './ReaderAppearanceRenderStyle';
import type { ReaderAuxiliarySessionHost } from './ReaderAuxiliarySessionHost';
import { ReaderPageGeometryHost } from './ReaderPageGeometryHost';
import { READER_PHONE_REFERENCE_HEIGHT, READER_PHONE_REFERENCE_WIDTH,
  READER_TABLET_REFERENCE_HEIGHT, READER_TABLET_REFERENCE_WIDTH, ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderMeasuredPagePublication } from './ReaderMeasuredPagePublication';
import type { ReaderPageTurnRuntimeHost } from './ReaderPageTurnRuntimeHost';
import type { ReaderReadingPreferencesHost } from './ReaderReadingPreferencesHost';
import type { ReaderReadingSurfaceHostPort as ReaderReadingSurfaceHost } from './ReaderReadingHostContracts';
import type { PhysicalReadingPage } from './ReadingMeasurementModels';
import type { ReadingChromeRenderSnapshot, ReadingChromeRenderUpdate,
  ReadingPageTurnRenderSnapshot, ReadingPageTurnRenderUpdate } from './ReadingRenderSnapshots';

export interface ReaderReadingViewportScope {
  readonly sourceId: string;
  readonly bookId: string;
}

export interface ReaderReadingViewportView {
  readonly scope: () => ReaderReadingViewportScope;
  readonly chrome: () => ReadingChromeRenderSnapshot;
  readonly projection: () => ReadingPageTurnRenderSnapshot;
  readonly phase: () => ReadingPhase;
  readonly lifecycle: () => number;
  readonly expanded: () => boolean;
  readonly paneWidth: () => number;
  readonly paneHeight: () => number;
  readonly bookTitle: () => string;
  readonly context: () => UIContext;
  readonly observeWindowMetrics: () => void;
  readonly paginationSignature: () => string;
  readonly hasCurrentChapter: () => boolean;
}

export interface ReaderReadingViewportEffects {
  readonly measured: () => ReaderMeasuredPagePublication;
  readonly runtime: () => ReaderPageTurnRuntimeHost;
  readonly surface: () => ReaderReadingSurfaceHost;
  readonly preferences: () => ReaderReadingPreferencesHost;
  readonly auxiliary: () => ReaderAuxiliarySessionHost;
  readonly publishChrome: (update: ReadingChromeRenderUpdate) => void;
  readonly publishTurn: (update: ReadingPageTurnRenderUpdate) => void;
}

/** Owns native window-space geometry and admits a reflow against a complete
 * published viewport. Running turns retain their prior frozen layout. */
export class ReaderReadingViewportHost {
  readonly geometry: ReaderPageGeometryHost = new ReaderPageGeometryHost();
  private readonly view: ReaderReadingViewportView;
  private readonly effects: ReaderReadingViewportEffects;

  constructor(view: ReaderReadingViewportView, effects: ReaderReadingViewportEffects) {
    this.view = view;
    this.effects = effects;
  }

  admitInitialWindowGeometry(): void {
    const metrics = ReaderWindowCoordinator.metrics();
    if (!metrics.ready || metrics.windowRect.width <= 0 || metrics.windowRect.height <= 0) return;
    this.effects.publishChrome({ viewportWidth: this.view.paneWidth() > 0 ? this.view.paneWidth() : metrics.windowRect.width });
    this.effects.publishChrome({ viewportHeight: this.view.paneHeight() > 0 ? this.view.paneHeight() : metrics.windowRect.height });
  }

  admitReaderViewportSize(width: number, height: number, lifecycleToken: number): void {
    if (width <= 0 || height <= 0) return;
    if (this.effects.runtime().inputPhase() !== 'idle') {
      this.effects.runtime().settlement.pageTurn.deferViewport(width, height);
      if (this.view.projection().pageTurnSettlementActive) this.admitPageTurnPresentationWidth(width);
      this.effects.runtime().rollbackForDeferredMutation();
      return;
    }
    if (Math.abs(width - this.view.chrome().viewportWidth) < 0.01 &&
      Math.abs(height - this.view.chrome().viewportHeight) < 0.01) return;
    this.effects.runtime().invalidate(true);
    const previousLayoutSignature = this.hasMeasuredViewport() ? this.view.paginationSignature() : undefined;
    this.effects.publishChrome({ viewportWidth: width });
    this.effects.publishChrome({ viewportHeight: height });
    this.effects.auxiliary().reconcileCapsuleLayout();
    if (this.effects.runtime().usesBookTurnSimulation()) {
      this.effects.runtime().presentation.session.configure(width, height);
    }
    this.effects.measured().measurementCoordinator.rememberWindowLayout(this.windowMetricsLayoutInput());
    if (previousLayoutSignature !== undefined && previousLayoutSignature !== this.view.paginationSignature()) {
      this.effects.measured().physicalPagination.index.invalidateLayout(
        this.view.scope().sourceId, this.view.scope().bookId, previousLayoutSignature);
      this.effects.measured().resetPaginationDraft();
    }
    if (this.view.hasCurrentChapter() && this.view.phase() !== 'failed') {
      if (this.effects.measured().measurementCompleting) {
        this.effects.measured().measurementCoordinator.deferMeasurement();
        return;
      }
      this.effects.measured().beginMeasurement(lifecycleToken);
    }
  }

  pageTurnStageViewportWidth(): number {
    return this.view.projection().pageTurnPresentationWidth > 0 ? this.view.projection().pageTurnPresentationWidth : this.view.chrome().viewportWidth;
  }

  reflowAfterWindowGeometryChange(): void {
    this.effects.measured().measurementCoordinator.reflowWindow({
      hasTurnInFlight: (): boolean => this.effects.runtime().inputPhase() !== 'idle',
      deferForTurn: (): void => {
        this.effects.runtime().settlement.pageTurn.deferWindowReflow();
        this.effects.runtime().rollbackForDeferredMutation();
      },
      windowLayout: (): ReadingWindowLayoutInput => this.windowMetricsLayoutInput(),
      invalidateTurn: (): void => this.effects.runtime().invalidate(true),
      invalidatePagination: (): void => {
        this.effects.measured().physicalPagination.index.invalidateBook(this.view.scope().sourceId, this.view.scope().bookId);
        this.effects.measured().resetPaginationDraft();
      },
      applyChrome: (): void => this.effects.preferences().applyWindowChrome(),
      hasMaterializedChapter: (): boolean => this.view.hasCurrentChapter() && this.view.phase() !== 'failed',
      isCompleting: (): boolean => this.effects.measured().measurementCompleting,
      deferMeasurement: (): void => { this.effects.measured().measurementCoordinator.deferMeasurement(); },
      beginMeasurement: (): void => this.effects.measured().beginMeasurement(this.view.lifecycle()),
    });
  }

  effectiveViewportWidth(): number {
    return this.view.chrome().viewportWidth > 0 ? this.view.chrome().viewportWidth :
      (this.view.expanded() ? READER_TABLET_REFERENCE_WIDTH : READER_PHONE_REFERENCE_WIDTH);
  }

  hasMeasuredViewport(): boolean {
    return this.view.chrome().viewportWidth > 0 && this.view.chrome().viewportHeight > 0;
  }

  effectiveViewportHeight(): number {
    return this.view.chrome().viewportHeight > 0 ? this.view.chrome().viewportHeight :
      (this.view.expanded() ? READER_TABLET_REFERENCE_HEIGHT : READER_PHONE_REFERENCE_HEIGHT);
  }

  readingLayout(): ReaderReadingLayoutSnapshot {
    this.view.observeWindowMetrics();
    const settlementLayout = this.effects.runtime().settlement.layout;
    if (settlementLayout !== undefined) return settlementLayout;
    const frozen = this.effects.runtime().settlement.pageTurn.frozen(this.view.projection().pageTurnRenderRevision);
    if (frozen !== undefined) return frozen.layout;
    const width = this.effectiveViewportWidth();
    const height = this.effectiveViewportHeight();
    const metrics = ReaderWindowCoordinator.metrics();
    return this.geometry.readingLayout(width, height, metrics, this.view.expanded(), this.view.chrome().readerSettingsSnapshot,
      this.view.chrome().appearanceSnapshot.pageMarginOffset ?? 0, (): number =>
        Math.max(this.effects.auxiliary().sessionCapsuleMetrics('autoPage').paintHeight, this.effects.auxiliary().sessionCapsuleMetrics('tts').paintHeight),
      (): UIContext => this.view.context(), (): string => this.view.bookTitle(), (): string => this.view.chrome().pageChromeClockText);
  }

  windowMetricsLayoutInput(): ReadingWindowLayoutInput {
    return {
      layout: this.readingLayout(),
      extendIntoCutout: this.view.chrome().readerSettingsSnapshot.extendIntoCutout,
      hideNavigationBar: this.view.chrome().readerSettingsSnapshot.hideNavigationBar,
    };
  }

  readerSystemGestureLeftInset(): number {
    this.view.observeWindowMetrics();
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(16, metrics.gestureInsets.left, metrics.navigationInsets.left);
  }

  readerSystemGestureRightInset(): number {
    this.view.observeWindowMetrics();
    const metrics = ReaderWindowCoordinator.metrics();
    return readingGestureInset(16, metrics.gestureInsets.right, metrics.navigationInsets.right);
  }

  readerSystemGestureBottomInset(): number {
    this.view.observeWindowMetrics();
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
    this.effects.publishTurn({ pageTurnPresentationWidth: width });
    if (this.effects.runtime().prepared.prepared !== undefined && this.view.projection().pageTurnDirection !== undefined) {
      this.effects.publishTurn({ pageTurnOffsetX: this.view.projection().pageTurnDirection === 'next' ? -width : width });
    } else if (this.view.projection().pageTurnSettlementActive) {
      this.effects.publishTurn({ pageTurnOffsetX: 0 });
    }
  }

  admitAppearanceSnapshot(snapshot: ReaderAppearanceSnapshot): void {
    const previous = this.view.chrome().appearanceSnapshot;
    const layoutChanged = !sameReaderAppearanceLayout(previous, snapshot);
    const themeChanged = previous.activeTheme !== snapshot.activeTheme;
    if ((layoutChanged || themeChanged) && this.effects.runtime().inputPhase() !== 'idle') {
      this.effects.runtime().pageTurn.deferAppearance(snapshot);
      this.effects.runtime().rollbackForDeferredMutation();
      return;
    }
    if (layoutChanged || themeChanged) this.effects.runtime().invalidate(true);
    const previousLayoutSignature = layoutChanged && this.hasMeasuredViewport() ? this.view.paginationSignature() : undefined;
    const measured = this.effects.measured();
    const page = measured.page;
    const currentVisibleAnchor = this.view.chrome().readerSettingsSnapshot.navigationMode === 'continuous' ?
      this.effects.surface().continuousVisibleScalar : page !== undefined &&
      measured.selection === measured.materializedChapterSelectionToken ? page.startScalar : measured.desiredChapterOffset;

    this.effects.publishChrome({ appearanceSnapshot: snapshot });
    if (layoutChanged || themeChanged) this.effects.auxiliary().reconcileCapsuleLayout();
    this.effects.preferences().applyWindowChrome();
    if (!layoutChanged) {
      if (themeChanged && this.view.hasCurrentChapter() && this.view.phase() === 'ready') {
        this.effects.runtime().preparation.schedule();
      }
      return;
    }
    if (previousLayoutSignature !== undefined && previousLayoutSignature !== this.view.paginationSignature()) {
      this.effects.measured().physicalPagination.index.invalidateLayout(this.view.scope().sourceId, this.view.scope().bookId, previousLayoutSignature);
    }
    this.effects.measured().resetPaginationDraft();
    if (!this.view.hasCurrentChapter() || this.view.phase() === 'failed') return;
    const scalarCount = this.effects.measured().requireChapterLayoutMap().scalarCount();
    this.effects.measured().desiredChapterOffset = Math.max(0, Math.min(scalarCount, currentVisibleAnchor));
    this.effects.measured().desiredChapterProgress = scalarCount === 0 ? 0 : this.effects.measured().desiredChapterOffset / scalarCount;
    if (this.effects.measured().measurementCompleting) {
      this.effects.measured().measurementCoordinator.deferMeasurement(true);
      return;
    }
    this.effects.measured().beginMeasurement(this.view.lifecycle());
  }

  visibleReadingAppearance(): ReaderAppearanceSnapshot {
    return this.pageReadingAppearance(this.effects.measured().page);
  }

  pageReadingAppearance(page: PhysicalReadingPage | undefined): ReaderAppearanceSnapshot {
    return resolveMeasuredReaderAppearanceSnapshot(page?.measuredAppearance, this.view.chrome().appearanceSnapshot);
  }
}
