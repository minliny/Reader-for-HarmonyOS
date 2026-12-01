import { hilog } from '@kit.PerformanceAnalysisKit';
import accessibility from '@ohos.accessibility';

/** API 23 Accessibility Kit. A stable listener belongs to the mounting page. */
export function watchReaderSystemReduceMotion(notify: (enabled: boolean) => void): () => void {
  let active = true;
  let listening = false;
  function changed(enabled: boolean): void {
    if (active) notify(enabled === true);
  }
  if (canIUse('SystemCapability.BarrierFree.Accessibility.Core')) {
    try {
      accessibility.onAnimationReduceStateChange(changed);
      listening = true;
    } catch (error) { hilog.warn(0x5244, 'Reader', 'Reduce-motion listener registration failed: %{private}s', error instanceof Error ? error.message : String(error)); }
    try { changed(accessibility.isAnimationReduceEnabledSync()); } catch (error) { hilog.warn(0x5244, 'Reader', 'Reduce-motion state read failed: %{private}s', error instanceof Error ? error.message : String(error)); }
  }
  return (): void => {
    active = false;
    if (!listening) return;
    listening = false;
    try { accessibility.offAnimationReduceStateChange(changed); } catch (_) { /* Listener may already be removed by the accessibility service during teardown. */ }
  };
}
