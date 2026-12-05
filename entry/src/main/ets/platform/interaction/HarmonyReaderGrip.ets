import lazy { motion } from '@kit.MultimodalAwarenessKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { readerHarmonyCapabilities } from '../../common/HarmonyCapabilityProbe';
import type { ReaderHoldingHand } from '../../common/ReaderHoldingHand';

export type ReaderHoldingHandSubscriptionStatus = 'subscribed' | 'unsupported' | 'retired-busy' | 'failed';

const retiringListeners: Set<(status: motion.HoldingHandStatus) => void> =
  new Set<(status: motion.HoldingHandStatus) => void>();

function readerHoldingHand(status: motion.HoldingHandStatus): ReaderHoldingHand {
  if (typeof canIUse === 'function' && !canIUse('SystemCapability.MultimodalAwareness.Motion')) return undefined;
  if (status === motion.HoldingHandStatus.LEFT_HAND_HELD) return 'left';
  if (status === motion.HoldingHandStatus.RIGHT_HAND_HELD) return 'right';
  return undefined;
}

function removeHoldingHandListener(listener: (status: motion.HoldingHandStatus) => void): boolean {
  if (typeof canIUse === 'function' && !canIUse('SystemCapability.MultimodalAwareness.Motion')) return false;
  try {
    motion.off('holdingHandChanged', listener);
    retiringListeners.delete(listener);
    return true;
  } catch (error) {
    retiringListeners.add(listener);
    hilog.warn(0x5244, 'Reader', 'HoldingHand unsubscribe failed: %{private}s', String(error));
    return false;
  }
}

/** Registration verifies device support and the system-granted permission. */
export function subscribeReaderHoldingHand(
  publish: (hand: ReaderHoldingHand) => void,
  onStatus?: (status: ReaderHoldingHandSubscriptionStatus, detail?: string) => void,
): (() => void) | undefined {
  if ((typeof canIUse === 'function' && !canIUse('SystemCapability.MultimodalAwareness.Motion')) ||
    !readerHarmonyCapabilities().grip) {
    onStatus?.('unsupported');
    return undefined;
  }
  for (const retiring of retiringListeners) {
    if (!removeHoldingHandListener(retiring)) {
      onStatus?.('retired-busy');
      return undefined;
    }
  }
  let current: ((hand: ReaderHoldingHand) => void) | undefined = publish;
  const onChange = (status: motion.HoldingHandStatus): void => {
    current?.(readerHoldingHand(status));
  };
  try {
    motion.on('holdingHandChanged', onChange);
    onStatus?.('subscribed');
  } catch (error) {
    current = undefined;
    const detail = String(error);
    hilog.warn(0x5244, 'Reader', 'HoldingHand subscribe failed: %{private}s', detail);
    onStatus?.('failed', detail);
    return undefined;
  }
  return (): void => {
    if (current === undefined) return;
    current = undefined;
    removeHoldingHandListener(onChange);
  };
}
