import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { ReaderInsetsVp, ReaderRectVp } from '../foundation/ReaderWindowMetrics';
import { readerOverlayViewport } from '../layout/ReaderOverlayGeometry';
import { newReaderLayoutModalId } from '../foundation/ReaderLayoutInvariantSignals';
import { readerBeginTransition, readerTransitionsEnabled } from '../foundation/ReaderTransitionSignals';

/** Center natural dialog content in a full-window overlay's usable region.
 * The same viewport becomes scrollable when the keyboard or text size makes a dialog taller. */
@Component
export struct ReaderDialogViewport {
  @StorageProp('readerWindowMetricsRevision') @Watch('refreshViewport') private metricsRevision: number = 0;
  @Prop @Watch('refreshViewport') edgeGapY: number = 12;
  @Prop nativeId: string = '';
  @Prop @Watch('onTransitionSubjectChanged') transitionSubject: string = 'dialog';
  @Prop @Watch('refreshViewport') host: ReaderRectVp | undefined = undefined;
  @State private viewportWidthVp: number = 0;
  @State private viewportHeightVp: number = 0;
  scroller: Scroller = new Scroller();
  onViewportChange: (widthVp: number, heightVp: number) => void = (_widthVp: number, _heightVp: number): void => {};
  onScrollAppeared: () => void = (): void => {};
  onScrollDisappeared: () => void = (): void => {};
  onScrollChanged: () => void = (): void => {};
  @BuilderParam content: (widthVp: number, heightVp: number) => void = this.emptyContent;
  private readonly transitionId: number = readerTransitionsEnabled() ? newReaderLayoutModalId() : 0;
  private appeared: boolean = false;

  aboutToAppear(): void {
    this.refreshViewport();
  }

  aboutToDisappear(): void {
    this.appeared = false;
  }

  private onTransitionSubjectChanged(): void {
    if (this.appeared) this.observeMount();
  }

  private refreshViewport(): void {
    const next = this.viewport();
    if (Math.abs(next.width - this.viewportWidthVp) > 0.1 || Math.abs(next.height - this.viewportHeightVp) > 0.1) {
      this.viewportWidthVp = next.width;
      this.viewportHeightVp = next.height;
      this.onViewportChange(next.width, next.height);
    }
  }

  private transitionContentId(): string | undefined {
    return this.transitionId > 0 ? `reader-transition-dialog:${this.transitionId}` : undefined;
  }

  private observeMount(): void {
    const id = this.transitionContentId();
    if (id === undefined || !readerTransitionsEnabled()) return;
    readerBeginTransition({ kind: 'surface', action: 'mount', subject: this.transitionSubject,
      scope: id, nodes: [id], firstChildBounds: true, layoutBounds: true });
  }

  private viewport(): ReaderRectVp {
    this.metricsRevision;
    return readerOverlayViewport(readerWindowMetrics(), this.host, new ReaderInsetsVp(0, this.edgeGapY, 0, this.edgeGapY));
  }

  @Builder private emptyContent(_widthVp: number, _heightVp: number) {}

  build() {
    if (this.viewportWidthVp > 0 && this.viewportHeightVp > 0) {
      Scroll(this.scroller) {
        Column() {
          // The child tap takes priority over the host tap while Scroll can still recognize a drag.
          Stack() {
            this.content(this.viewportWidthVp, this.viewportHeightVp);
          }.gesture(TapGesture());
        }.id(this.transitionContentId()).width('100%').constraintSize({ minHeight: this.viewportHeightVp })
          .justifyContent(FlexAlign.Center).hitTestBehavior(HitTestMode.Transparent);
      }.id(this.nativeId).width(this.viewportWidthVp).height(this.viewportHeightVp)
        .position({ x: this.viewport().left - (this.host?.left ?? 0), y: this.viewport().top - (this.host?.top ?? 0) })
        .clip(true).scrollBar(BarState.Auto).hitTestBehavior(HitTestMode.Transparent)
        .onAppear((): void => { this.appeared = true; this.observeMount(); this.onScrollAppeared(); })
        .onDisAppear((): void => { this.appeared = false; this.onScrollDisappeared(); })
        .onAreaChange((): void => this.onScrollChanged());
    }
  }
}
