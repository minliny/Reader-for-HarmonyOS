import { readerHarmonyCapabilities } from '../../common/HarmonyCapabilityProbe';
import { defaultNavigationPreferences } from '../../ui/surfaces/ReaderSurfaceMaterial';
import { motionAnimateParam, motionAnimateParamDelayed } from '../../ui/foundation/MotionSpec';
import { ReaderPostLayoutFrame } from '../../ui/layout/ReaderPostLayoutFrame';
import { READER_LAYOUT_INVARIANT_PROPERTY } from '../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';
import {
  adoptReaderNavigationAppearance, resolveReaderAppearanceTransitionTiming, resolveReaderNavigationAppearance,
  type ReaderNavigationAppearance, type ReaderNavigationPreferences,
} from '../../common/HarmonyCapabilityPolicy';

@Component
export struct ReaderNavigationAppearanceHost {
  @StorageLink('readerNavigationAppearancePreferences') @Watch('refreshAppearance')
  private preferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerAppScheme') @Watch('refreshAppearance') private appScheme: string = 'day';
  @StorageProp('readerSystemScheme') @Watch('refreshAppearance') private systemScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('refreshAppearance') private foreground: boolean = true;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop @Watch('refreshAppearance') inputEnabled: boolean = true;
  @Prop bottomInset: number = 0;
  @Prop translateX: number = 0;
  @Prop layoutInvariantTag: LayoutInvariantTag | undefined = undefined;
  @BuilderParam unifiedContent: () => void = this.emptyUnified;
  @BuilderParam nativeContent: (appearance: ReaderNavigationAppearance) => void = this.emptyNative;
  @Provide('readerNavigationAppearance') shown: ReaderNavigationAppearance = 'unified';
  @State private outgoing: ReaderNavigationAppearance | undefined = undefined;
  @State private outgoingOpacity: number = 0;
  @State private incomingOpacity: number = 1;
  onAppearanceChange: (appearance: ReaderNavigationAppearance) => void = (_appearance: ReaderNavigationAppearance): void => {};
  private mounted: boolean = false;
  private readonly touchIds: Set<number> = new Set<number>();
  private keyPressed: boolean = false;
  private navigationFocused: boolean = false;
  private releaseTimer: number = -1;
  private transitionTimer: number = -1;
  private transitionGeneration: number = 0;
  private initialized: boolean = false;

  @Builder private emptyUnified() {}
  @Builder private emptyNative(_appearance: ReaderNavigationAppearance) {}

  aboutToAppear(): void {
    this.mounted = true;
    this.refreshAppearance();
    this.initialized = true;
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.initialized = false;
    this.clearAppearanceTransition();
    this.releaseInteraction();
  }

  @Builder
  private renderOutgoing() {
    if (this.outgoing === 'unified') {
      this.unifiedContent();
    } else if (this.outgoing !== undefined) {
      ForEach([this.outgoing], (item: ReaderNavigationAppearance): void => {
        this.nativeContent(item);
      }, (item: ReaderNavigationAppearance): string => item);
    }
  }

  @Builder
  private renderShown() {
    if (this.shown === 'unified') {
      this.unifiedContent();
    } else {
      ForEach([this.shown], (item: ReaderNavigationAppearance): void => {
        this.nativeContent(item);
      }, (item: ReaderNavigationAppearance): string => item);
    }
  }

  build() {
    Stack() {
      if (this.outgoing !== undefined) {
        Stack() {
          this.renderOutgoing();
        }
        .opacity(this.outgoingOpacity)
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no-hide-descendants');
      }
      Stack() {
        this.renderShown();
      }
      .opacity(this.incomingOpacity);
    }
    // The placement belongs to this touch observer so the safe-area margin
    // and the space beside the translated capsule stay outside its hit region.
    .margin({ bottom: this.bottomInset })
    .translate({ x: this.translateX })
    .clip(false)
    .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, this.layoutInvariantTag)
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((event: TouchEvent): void => this.onTouchActivity(event))
    .onFocus((): void => {
      if (this.mounted && this.inputEnabled && this.foreground) this.navigationFocused = true;
    })
    .onKeyEvent((event: KeyEvent): void => {
      if (!this.inputEnabled || !this.foreground) return;
      if (event.type === KeyType.Down) this.keyPressed = true;
      else if (event.type === KeyType.Up) {
        this.keyPressed = false;
        this.deferRefresh();
      }
    })
    .onBlur((): void => {
      if (!this.navigationFocused && !this.keyPressed) return;
      this.navigationFocused = false;
      this.keyPressed = false;
      this.deferRefresh();
    });
  }

  private onTouchActivity(event: TouchEvent): void {
    if (!this.inputEnabled || !this.foreground) return;
    if (event.type === TouchType.Down) {
      event.changedTouches.forEach((touch: TouchObject): void => { this.touchIds.add(touch.id); });
    } else if (event.type === TouchType.Up) {
      event.changedTouches.forEach((touch: TouchObject): void => { this.touchIds.delete(touch.id); });
      if (this.touchIds.size === 0) this.deferRefresh();
    } else if (event.type === TouchType.Cancel) {
      this.touchIds.clear();
      this.deferRefresh();
    }
  }

  private releaseInteraction(): void {
    if (this.releaseTimer >= 0) clearTimeout(this.releaseTimer);
    this.releaseTimer = -1;
    this.touchIds.clear();
    this.keyPressed = false;
    this.navigationFocused = false;
  }

  private deferRefresh(): void {
    if (this.releaseTimer >= 0) clearTimeout(this.releaseTimer);
    // Let the original Up/click pair finish inside its submitting view before
    // replacing the tab renderer. The content host is outside this Stack.
    this.releaseTimer = setTimeout((): void => {
      this.releaseTimer = -1;
      this.refreshAppearance();
    }, 0);
  }

  private clearAppearanceTransition(): void {
    this.transitionGeneration += 1;
    if (this.transitionTimer >= 0) clearTimeout(this.transitionTimer);
    this.transitionTimer = -1;
    this.outgoing = undefined;
    this.outgoingOpacity = 0;
    this.incomingOpacity = 1;
  }

  private refreshAppearance(): void {
    if (!this.mounted) return;
    const requested = resolveReaderNavigationAppearance(this.preferences, readerHarmonyCapabilities(),
      this.appScheme, this.systemScheme);
    if (!this.inputEnabled || !this.foreground || (requested === 'unified' && this.shown !== 'unified')) {
      // A disabled or retired renderer may never deliver the matching Up or Cancel.
      this.releaseInteraction();
    }
    const next = adoptReaderNavigationAppearance(this.shown, requested,
      !this.inputEnabled || !this.foreground || this.touchIds.size > 0 || this.keyPressed ||
      this.navigationFocused || this.releaseTimer >= 0);
    if (next !== this.shown) {
      const previous = this.shown;
      this.shown = next;
      if (this.initialized) this.transitionAppearance(previous);
      this.onAppearanceChange(next);
    }
  }

  private transitionAppearance(previous: ReaderNavigationAppearance): void {
    const timing = resolveReaderAppearanceTransitionTiming(this.reduceMotion);
    if (!this.mounted || !this.foreground || timing.reducedMotion || timing.totalMs <= 0) {
      this.clearAppearanceTransition();
      return;
    }
    if (this.transitionTimer >= 0) clearTimeout(this.transitionTimer);
    this.transitionTimer = -1;
    const generation = ++this.transitionGeneration;
    this.outgoing = previous;
    this.outgoingOpacity = 1;
    this.incomingOpacity = 0;
    const finish = (): void => {
      if (this.mounted && generation === this.transitionGeneration) this.clearAppearanceTransition();
    };
    this.transitionTimer = setTimeout(finish, timing.totalMs + 20);
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.mounted || generation !== this.transitionGeneration) return;
        try {
          context.animateTo(motionAnimateParam('app.appearance.switch.out'), (): void => {
            if (this.mounted && generation === this.transitionGeneration) this.outgoingOpacity = 0;
          });
          context.animateTo(motionAnimateParamDelayed('app.appearance.switch.in', timing.incomingDelayMs, finish), (): void => {
            if (this.mounted && generation === this.transitionGeneration) this.incomingOpacity = 1;
          });
        } catch (_detached) {
          finish();
        }
      }));
    } catch (_detached) {
      finish();
    }
  }
}
