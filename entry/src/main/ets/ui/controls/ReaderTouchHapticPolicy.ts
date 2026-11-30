export type ReaderHapticStyle = 'tap' | 'tick' | 'boundary';

export interface ReaderHapticPresetCommand {
  readonly type: 'preset';
  readonly effectId: string;
  readonly count: number;
  readonly intensity: number;
}

export interface ReaderHapticTimeCommand {
  readonly type: 'time';
  readonly duration: number;
}

export type ReaderHapticCommand = ReaderHapticPresetCommand | ReaderHapticTimeCommand;

export const READER_HAPTIC_EFFECT_CLOCK_TIMER = 'haptic.clock.timer';
export const READER_HAPTIC_EFFECT_SOFT = 'haptic.effect.soft';
export const READER_HAPTIC_EFFECT_HARD = 'haptic.effect.hard';

/** Resolves a semantic haptic style to a supported preset effect with duration fallback. */
export function resolveReaderHapticCommand(
  style: ReaderHapticStyle,
  isPresetSupported: (effectId: string) => boolean,
): ReaderHapticCommand {
  if (style === 'tick') {
    if (isPresetSupported(READER_HAPTIC_EFFECT_CLOCK_TIMER)) {
      return { type: 'preset', effectId: READER_HAPTIC_EFFECT_CLOCK_TIMER, count: 1, intensity: 50 };
    }
    if (isPresetSupported(READER_HAPTIC_EFFECT_SOFT)) {
      return { type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 45 };
    }
    return { type: 'time', duration: 6 };
  }
  if (style === 'boundary') {
    if (isPresetSupported(READER_HAPTIC_EFFECT_HARD)) {
      return { type: 'preset', effectId: READER_HAPTIC_EFFECT_HARD, count: 1, intensity: 80 };
    }
    if (isPresetSupported(READER_HAPTIC_EFFECT_SOFT)) {
      return { type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 90 };
    }
    return { type: 'time', duration: 12 };
  }
  if (isPresetSupported(READER_HAPTIC_EFFECT_SOFT)) {
    return { type: 'preset', effectId: READER_HAPTIC_EFFECT_SOFT, count: 1, intensity: 70 };
  }
  return { type: 'time', duration: 10 };
}
