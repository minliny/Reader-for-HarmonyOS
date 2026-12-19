import { resolveReaderModalScrimColor, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { acquireAppOverlayChrome, ReaderOverlayChromeLease } from '../../common/ReaderOverlayChromePort';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY, ReaderLayoutOverlayRoot } from '../foundation/ReaderLayoutInvariantSignals';
import { ReaderRectVp } from '../foundation/ReaderWindowMetrics';
import type { LayoutInvariantTag } from '../layout/LayoutInvariantEvaluator';
import { ReaderDialogViewport } from './ReaderDialogViewport';
import { readerUiScrimmedStatusChrome } from './ReaderOverlayChromeHelper';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from './ReaderSurfaceMaterial';

/**
 * Shared full-window / pane-bounded dialog host. Co-owns the backdrop scrim,
 * ReaderDialogViewport, optional extra overlay layer, and optional overlay
 * chrome lease lifecycle so callers never detach scrim from card framing.
 */
@Component
export struct ReaderDialogHost {
  @StorageProp('readerAppScheme') @Watch('syncOverlayChrome') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') @Watch('syncOverlayChrome')
  private appearancePreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('syncOverlayChrome') scheme: string = '';
  @Prop @Watch('syncOverlayChrome') scrimRole: 'modal' | 'warmModal' = 'modal';
  @Prop @Watch('syncOverlayChrome') scrimColor: string = '';
  @Prop dismissible: boolean = true;
  @Prop hitTest: HitTestMode = HitTestMode.Default;
  @Prop host: ReaderRectVp | undefined = undefined;
  @Prop edgeGapY: number = 12;
  @Prop viewportNativeId: string = '';
  @Prop transitionSubject: string = 'dialog';
  scroller: Scroller = new Scroller();
  scrimTransition: TransitionEffect | undefined = undefined;
  cardTransition: TransitionEffect | undefined = undefined;
  @Prop @Watch('syncOverlayChrome') overlayChromeToken: string = '';
  @Prop overlayChromeOwner: string = '';
  @Prop overlayChromeRouteGeneration: number | undefined = undefined;
  @Prop overlayChromeMountId: string = '';
  overlayChromeAccepts: (() => boolean) | undefined = undefined;
  onDismiss: () => void = (): void => {};
  onViewportChange: (widthVp: number, heightVp: number) => void = (_widthVp: number, _heightVp: number): void => {};
  onScrollAppeared: () => void = (): void => {};
  onScrollDisappeared: () => void = (): void => {};
  onScrollChanged: () => void = (): void => {};
  @BuilderParam content: (widthVp: number, heightVp: number) => void = this.emptyContent;
  @BuilderParam extraOverlay: () => void = this.emptyOverlay;

  private mounted: boolean = false;
  private chromeLease: ReaderOverlayChromeLease | undefined = undefined;
  private readonly layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('dialog-host');

  aboutToAppear(): void {
    this.mounted = true;
    this.syncOverlayChrome();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.releaseOverlayChrome();
    this.layoutOverlay?.unmount();
  }

  private resolvedScheme(): string {
    return this.scheme.length > 0 ? this.scheme : this.appThemeScheme;
  }

  private resolvedScrimColor(): string {
    if (this.scrimColor.length > 0) {
      return this.scrimColor;
    }
    return readerAppColor(this.scrimRole === 'warmModal' ? 'app.scrim.warmModal' : 'app.scrim.modal',
      this.resolvedScheme());
  }

  private releaseOverlayChrome(): void {
    const lease = this.chromeLease;
    this.chromeLease = undefined;
    lease?.release();
  }

  private syncOverlayChrome(): void {
    if (!this.mounted || this.overlayChromeToken.length === 0) {
      this.releaseOverlayChrome();
      return;
    }
    const scheme = this.resolvedScheme();
    const color = resolveReaderModalScrimColor(this.appearancePreferences, scheme, this.resolvedScrimColor(),
      false, false, true, false);
    const nextLease = acquireAppOverlayChrome(
      this.overlayChromeToken,
      readerUiScrimmedStatusChrome(scheme, color),
      {
        owner: this.overlayChromeOwner.length > 0 ? this.overlayChromeOwner : 'dialog',
        routeGeneration: this.overlayChromeRouteGeneration,
        mountId: this.overlayChromeMountId.length > 0 ? this.overlayChromeMountId : this.overlayChromeToken,
        accepts: this.overlayChromeAccepts ?? ((): boolean => this.mounted),
      },
    );
    const previousLease = this.chromeLease;
    this.chromeLease = nextLease;
    previousLease?.release();
  }

  @Builder
  private emptyContent(_widthVp: number, _heightVp: number) {}

  @Builder
  private emptyOverlay() {}

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.appearancePreferences, this.resolvedScheme(),
          this.resolvedScrimColor()))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .transition(this.scrimTransition ?? TransitionEffect.IDENTITY);
      ReaderDialogViewport({
        host: this.host,
        edgeGapY: this.edgeGapY,
        scroller: this.scroller,
        nativeId: this.viewportNativeId,
        transitionSubject: this.transitionSubject,
        onViewportChange: (widthVp: number, heightVp: number): void => this.onViewportChange(widthVp, heightVp),
        onScrollAppeared: (): void => this.onScrollAppeared(),
        onScrollDisappeared: (): void => this.onScrollDisappeared(),
        onScrollChanged: (): void => this.onScrollChanged(),
        content: (widthVp: number, heightVp: number): void => { this.content(widthVp, heightVp); },
      }).transition(this.cardTransition ?? TransitionEffect.IDENTITY).hitTestBehavior(HitTestMode.Transparent);
      this.extraOverlay();
    }.width('100%').height('100%').hitTestBehavior(this.hitTest)
      .gesture(TapGesture().onAction((): void => { if (this.dismissible) this.onDismiss(); }))
      .id(this.layoutOverlay?.id() ?? '')
      .onAppear((): void => { this.layoutOverlay?.mount(this.getUIContext()); })
      .onDisAppear((): void => { this.layoutOverlay?.unmount(); })
      .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? {
          role: 'modal-overlay',
          id: this.overlayChromeOwner.length > 0 ? this.overlayChromeOwner : this.transitionSubject,
          active: this.hitTest !== HitTestMode.None,
          intercepts: this.hitTest !== HitTestMode.None,
        } as LayoutInvariantTag : undefined);
  }
}
