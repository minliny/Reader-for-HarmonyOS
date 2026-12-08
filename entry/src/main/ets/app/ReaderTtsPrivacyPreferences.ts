import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { ReaderThemeHost } from './ReaderThemeHost';

const STORE_NAME = 'reader_tts_privacy_v1';
const PREFERENCE_KEY = 'hideLockScreenBookTitle';
export const TTS_HIDE_LOCK_SCREEN_TITLE_KEY = 'readerTtsHideLockScreenTitle';

class ReaderTtsPrivacyPreferencesState {
  generation: number = 0;
  context: common.UIAbilityContext | undefined = undefined;
  store: Promise<preferences.Preferences> | undefined = undefined;
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  readonly listeners: Set<(hidden: boolean) => void> = new Set();
}

/** Local host preference controlling whether AVSession lock-screen metadata exposes book/chapter titles. */
export class ReaderTtsPrivacyPreferences {
  private static readonly state: ReaderTtsPrivacyPreferencesState = new ReaderTtsPrivacyPreferencesState();

  static isHidden(): boolean {
    try {
      return AppStorage.get<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY) === true;
    } catch (_) {
      return false;
    }
  }

  static subscribe(listener: (hidden: boolean) => void): () => void {
    ReaderTtsPrivacyPreferences.state.listeners.add(listener);
    return (): void => {
      ReaderTtsPrivacyPreferences.state.listeners.delete(listener);
    };
  }

  private static openStore(context: common.UIAbilityContext, generation: number): Promise<preferences.Preferences> {
    if (generation !== ReaderTtsPrivacyPreferences.state.generation) {
      return Promise.reject(new Error('TTS_PRIVACY_PREFERENCES_RETIRED'));
    }
    const store = preferences.getPreferences(context, readerHostPreferencesName(context.filesDir, STORE_NAME))
      .then((prefs: preferences.Preferences): preferences.Preferences => {
        if (generation !== ReaderTtsPrivacyPreferences.state.generation) {
          throw new Error('TTS_PRIVACY_PREFERENCES_RETIRED');
        }
        return prefs;
      })
      .catch((error: Error): never => {
        if (ReaderTtsPrivacyPreferences.state.store === store) ReaderTtsPrivacyPreferences.state.store = undefined;
        throw error;
      });
    ReaderTtsPrivacyPreferences.state.store = store;
    return store;
  }

  static attach(context: common.UIAbilityContext): void {
    const generation = ++ReaderTtsPrivacyPreferences.state.generation;
    ReaderTtsPrivacyPreferences.state.context = context;
    AppStorage.setOrCreate<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY, false);
    const store = ReaderTtsPrivacyPreferences.state.ioLane.enqueue((): Promise<preferences.Preferences> =>
      ReaderTtsPrivacyPreferences.openStore(context, generation))
      .catch((error: Error): never => {
        if (ReaderTtsPrivacyPreferences.state.store === store) ReaderTtsPrivacyPreferences.state.store = undefined;
        throw error;
      });
    ReaderTtsPrivacyPreferences.state.store = store;
    void ReaderTtsPrivacyPreferences.state.ioLane.enqueue(async (): Promise<void> => {
      const owner = await store;
      const value = await owner.get(PREFERENCE_KEY, false);
      if (generation !== ReaderTtsPrivacyPreferences.state.generation) return;
      this.publish(value === true);
    }).catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS privacy preference load failed: %{private}s', error.message);
    });
  }

  static detach(): void {
    ReaderTtsPrivacyPreferences.state.generation += 1;
    ReaderTtsPrivacyPreferences.state.context = undefined;
    ReaderTtsPrivacyPreferences.state.store = undefined;
  }

  static resetDefaults(current: () => boolean): Promise<void> {
    return this.write(false, current, true);
  }

  static async setHidden(hidden: boolean, current: () => boolean): Promise<void> {
    if (!current()) return;
    await ReaderThemeHost.prepareUserChange();
    return this.write(hidden, current, false);
  }

  private static publish(hidden: boolean): void {
    AppStorage.setOrCreate<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY, hidden);
    for (const listener of ReaderTtsPrivacyPreferences.state.listeners) {
      try {
        listener(hidden);
      } catch (_) { /* Listener errors stay isolated from preference publication. */ }
    }
  }

  private static write(hidden: boolean, current: () => boolean, required: boolean): Promise<void> {
    const generation = ReaderTtsPrivacyPreferences.state.generation;
    const admitted = (): boolean => {
      if (generation === ReaderTtsPrivacyPreferences.state.generation && current()) return true;
      if (required) throw new Error('TTS_PRIVACY_PREFERENCES_RETIRED');
      return false;
    };
    return ReaderTtsPrivacyPreferences.state.ioLane.enqueue(async (): Promise<void> => {
      if (!admitted()) return;
      let store = ReaderTtsPrivacyPreferences.state.store;
      if (store === undefined) {
        const context = ReaderTtsPrivacyPreferences.state.context;
        if (context === undefined) throw new Error('TTS_PRIVACY_PREFERENCES_UNAVAILABLE');
        store = ReaderTtsPrivacyPreferences.openStore(context, generation);
      }
      const owner = await store;
      if (!admitted()) return;
      await owner.put(PREFERENCE_KEY, hidden);
      await owner.flush();
      if (required) admitted();
      if (generation === ReaderTtsPrivacyPreferences.state.generation) this.publish(hidden);
    });
  }
}
