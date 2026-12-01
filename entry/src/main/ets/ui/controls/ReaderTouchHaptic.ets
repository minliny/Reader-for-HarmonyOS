import vibrator from '@ohos.vibrator';
import {
  resolveReaderHapticCommand,
  type ReaderHapticCommand,
  type ReaderHapticStyle,
} from './ReaderTouchHapticPolicy';

const presetSupportCache: Map<string, boolean> = new Map<string, boolean>();

function isPresetEffectSupported(effectId: string): boolean {
  const cached = presetSupportCache.get(effectId);
  if (cached !== undefined) return cached;
  try {
    const supported = vibrator.isSupportEffectSync(effectId);
    presetSupportCache.set(effectId, supported);
    return supported;
  } catch (_) {
    presetSupportCache.set(effectId, false);
    return false;
  }
}

function toVibratorEffect(command: ReaderHapticCommand): vibrator.VibrateEffect {
  if (command.type === 'preset') {
    const effect: vibrator.VibratePreset = {
      type: 'preset',
      effectId: command.effectId,
      count: command.count,
      intensity: command.intensity,
    };
    return effect;
  }
  const effect: vibrator.VibrateTime = {
    type: 'time',
    duration: command.duration,
  };
  return effect;
}

/** Triggers a tiered preset haptic (falling back to duration when unsupported), respecting reduceMotion. */
export function triggerReaderHaptic(style: ReaderHapticStyle, reduceMotion: boolean): void {
  if (reduceMotion) return;
  try {
    const command = resolveReaderHapticCommand(style, isPresetEffectSupported);
    void vibrator.startVibration(toVibratorEffect(command), { usage: 'touch' }).catch((): void => {});
  } catch (_) { /* Vibrator may be unavailable or unpermitted; tiered haptics are optional feedback. */ }
}

/** Subtle 10ms tactile confirmation for discrete state changes, respecting reduceMotion. */
export function triggerReaderTouchHaptic(reduceMotion: boolean): void {
  if (reduceMotion) return;
  try {
    void vibrator.startVibration({ type: 'time', duration: 10 }, { usage: 'touch' }).catch((): void => {});
  } catch (_) { /* Vibrator may be unavailable or unpermitted; the touch tick is optional feedback. */ }
}
