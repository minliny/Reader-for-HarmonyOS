import { audio } from '@kit.AudioKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../common/ErrorMessage.ts';
import type { ReaderTtsHostEvent } from '../contracts/ReaderTtsHostContract';

export interface HarmonyTtsAudioSessionCallbacks {
  readonly deactivated: (event: audio.AudioSessionDeactivatedEvent) => void;
  readonly stateChanged: (event: audio.AudioSessionStateChangedEvent) => void;
  readonly outputDeviceChanged: (event: audio.CurrentOutputDeviceChangedEvent) => void;
}

export class HarmonyTtsEventChannel {
  private listener: ((event: ReaderTtsHostEvent) => void) | undefined = undefined;
  private listenerOwner: string | undefined = undefined;

  setEventListener(listener: ((event: ReaderTtsHostEvent) => void) | undefined, owner: string): void {
    this.listener = listener;
    this.listenerOwner = owner;
  }

  clearEventListener(owner: string): void {
    if (this.listenerOwner !== owner) return;
    this.listener = undefined;
    this.listenerOwner = undefined;
  }

  clear(): void {
    this.listener = undefined;
    this.listenerOwner = undefined;
  }

  dispatch(event: ReaderTtsHostEvent): void {
    this.listener?.(event);
  }
}

export function createHarmonyTtsAudioSessionCallbacks(
  emit: (event: ReaderTtsHostEvent) => void,
): HarmonyTtsAudioSessionCallbacks {
  return {
    deactivated: (_event: audio.AudioSessionDeactivatedEvent): void => {
      emit({ type: 'interruption', action: 'stop' });
    },
    stateChanged: (event: audio.AudioSessionStateChangedEvent): void => {
      handleHarmonyTtsAudioStateHint(event.stateChangeHint, emit);
    },
    outputDeviceChanged: (event: audio.CurrentOutputDeviceChangedEvent): void => {
      if (typeof canIUse === 'function' && !canIUse('SystemCapability.Multimedia.Audio.Core')) {
        emit({ type: 'deviceChange', action: 'continue' });
        return;
      }
      const action = event.recommendedAction ===
        audio.OutputDeviceChangeRecommendedAction.DEVICE_CHANGE_RECOMMEND_TO_STOP ? 'stop' : 'continue';
      emit({ type: 'deviceChange', action });
    },
  };
}

export function handleHarmonyTtsAudioStateHint(
  hint: audio.AudioSessionStateChangeHint,
  emit: (event: ReaderTtsHostEvent) => void,
): void {
  if (typeof canIUse === 'function' && !canIUse('SystemCapability.Multimedia.Audio.Core')) return;
  if (hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_RESUME) {
    emit({ type: 'interruption', action: 'resume' });
  } else if (hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_PAUSE) {
    emit({ type: 'interruption', action: 'pause' });
  } else if (hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_STOP ||
    hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_TIME_OUT_STOP) {
    emit({ type: 'interruption', action: 'stop' });
  } else if (hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_DUCK ||
    hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_MUTE_SUGGESTION) {
    emit({ type: 'interruption', action: 'duck' });
  } else if (hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_UNDUCK ||
    hint === audio.AudioSessionStateChangeHint.AUDIO_SESSION_STATE_CHANGE_HINT_UNMUTE_SUGGESTION) {
    emit({ type: 'interruption', action: 'unduck' });
  }
}

export function logHarmonyTtsHostError(logDomain: number, message: string, error: Object): void {
  try {
    hilog.error(logDomain, 'Reader', '%{private}s: %{private}s', message, errorMessageOf(error));
  } catch (_) { /* Diagnostics must not reject transport teardown. */ }
}
