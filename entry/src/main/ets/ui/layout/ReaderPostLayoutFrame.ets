import { FrameCallback } from '@kit.ArkUI';
import type { UIContext } from '@ohos.arkui.UIContext';
import { resolveReaderAppearanceTransitionTiming } from '../../common/HarmonyCapabilityPolicy';
import { motionAnimateParamDelayed } from '../foundation/MotionSpec';

class ReaderPostLayoutFallbackFrame extends FrameCallback {
  private readonly action: () => void;

  constructor(action: () => void) {
    super();
    this.action = action;
  }

  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}

/** Runs once after the first frame's layout, even when its idle phase is deferred. */
export class ReaderPostLayoutFrame extends FrameCallback {
  private readonly context: UIContext;
  private readonly action: () => void;
  private readonly started: (() => void) | undefined;
  private pending: boolean = true;
  private fallbackScheduled: boolean = false;

  constructor(context: UIContext, action: () => void, started?: () => void) {
    super();
    this.context = context;
    this.action = action;
    this.started = started;
  }

  onFrame(_time: number): void {
    if (!this.pending || this.fallbackScheduled) return;
    this.fallbackScheduled = true;
    try { this.started?.(); }
    catch (_diagnostic) {
      // Optional tracing cannot suppress the original layout continuation.
    }
    try {
      this.context.postFrameCallback(new ReaderPostLayoutFallbackFrame((): void => this.deliver()));
    } catch (_detached) {
      // A still-delivered idle phase can finish the original request.
    }
  }

  onIdle(_remaining: number): void { this.deliver(); }

  private deliver(): void {
    if (!this.pending) return;
    this.pending = false;
    this.action();
  }
}

export function scheduleReaderPostLayoutScrollAnchor(
  getContext: () => UIContext,
  scroller: Scroller,
  targetY: number,
  active: () => boolean,
  onApplied?: (targetY: number) => void,
): void {
  const safeTargetY = Number.isFinite(targetY) ? targetY : 0;
  const apply = (): void => {
    if (!active()) return;
    try {
      scroller.scrollTo({ xOffset: 0, yOffset: safeTargetY, animation: false });
      onApplied?.(safeTargetY);
    } catch (_detached) { /* Scroller may be detached during teardown. */ }
  };
  try {
    const context = getContext();
    context.postFrameCallback(new ReaderPostLayoutFrame(context, apply));
  } catch (_detached) {
    apply();
  }
}

export function triggerReaderAppearanceFadeIn(
  getContext: () => UIContext,
  reduceMotion: boolean,
  active: () => boolean,
  setOpacity: (opacity: number) => void,
): void {
  const timing = resolveReaderAppearanceTransitionTiming(reduceMotion);
  if (!active() || timing.reducedMotion || timing.incomingDurationMs <= 0) {
    setOpacity(1);
    return;
  }
  setOpacity(0);
  try {
    const context = getContext();
    context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
      if (!active()) return;
      try {
        context.animateTo(motionAnimateParamDelayed('app.appearance.switch.in', timing.incomingDelayMs), (): void => {
          if (active()) setOpacity(1);
        });
      } catch (_detached) {
        if (active()) setOpacity(1);
      }
    }));
  } catch (_detached) {
    if (active()) setOpacity(1);
  }
}

export class ReaderAppearanceFadeController {
  private generation: number = 0;
  private lastNativeChrome: boolean = false;

  syncInitial(nativeChrome: boolean): void {
    this.lastNativeChrome = nativeChrome;
  }

  cancel(): void {
    this.generation += 1;
  }

  handleChromeChanged(
    nextNativeChrome: boolean,
    shouldFade: boolean,
    getContext: () => UIContext,
    reduceMotion: boolean,
    isMounted: () => boolean,
    setOpacity: (opacity: number) => void,
  ): void {
    if (nextNativeChrome === this.lastNativeChrome) return;
    this.lastNativeChrome = nextNativeChrome;
    const generation = ++this.generation;
    if (!isMounted() || !shouldFade) {
      setOpacity(1);
      return;
    }
    triggerReaderAppearanceFadeIn(
      getContext,
      reduceMotion,
      (): boolean => isMounted() && generation === this.generation,
      setOpacity,
    );
  }
}
