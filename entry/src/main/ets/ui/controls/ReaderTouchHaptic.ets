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

/** Tactile confirmation for discrete control interactions, using preset soft haptic with 10ms fallback. */
export function triggerReaderTouchHaptic(reduceMotion: boolean): void {
  triggerReaderHaptic('tap', reduceMotion);
}
