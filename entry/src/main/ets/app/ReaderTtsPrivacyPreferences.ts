import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from './ReaderHostPreferences';
import { ReaderThemeHost } from './ReaderThemeHost';

const STORE_NAME = 'reader_tts_privacy_v1';
const PREFERENCE_KEY = 'hideLockScreenBookTitle';
export const TTS_HIDE_LOCK_SCREEN_TITLE_KEY = 'readerTtsHideLockScreenTitle';

class ReaderTtsPrivacyPreferencesState {
  generation: number = 0;
  context: common.UIAbilityContext | undefined = undefined;
  loaded: boolean = false;
  readonly attachedContexts: common.UIAbilityContext[] = [];
  store: Promise<ReaderHostPreferencesStore> | undefined = undefined;
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  readonly listeners: Set<(hidden: boolean) => void> = new Set();
}

/** Local host preference controlling whether AVSession lock-screen metadata exposes book/chapter titles. */
export class ReaderTtsPrivacyPreferences {
  private static readonly state: ReaderTtsPrivacyPreferencesState = new ReaderTtsPrivacyPreferencesState();

  static isHidden(): boolean {
    if (!ReaderTtsPrivacyPreferences.state.loaded) return true;
    try {
      return AppStorage.get<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY) !== false;
    } catch (_) {
      return true;
    }
  }

  static subscribe(listener: (hidden: boolean) => void): () => void {
    ReaderTtsPrivacyPreferences.state.listeners.add(listener);
    return (): void => {
      ReaderTtsPrivacyPreferences.state.listeners.delete(listener);
    };
  }

  private static openStore(context: common.UIAbilityContext, generation: number): Promise<ReaderHostPreferencesStore> {
    if (generation !== ReaderTtsPrivacyPreferences.state.generation) {
      return Promise.reject(new Error('TTS_PRIVACY_PREFERENCES_RETIRED'));
    }
    const store = openReaderHostPreferences(context, STORE_NAME)
      .then((prefs: ReaderHostPreferencesStore): ReaderHostPreferencesStore => {
        if (generation !== ReaderTtsPrivacyPreferences.state.generation) {
          throw new Error('TTS_PRIVACY_PREFERENCES_RETIRED');
        }
        return prefs;
      })
      .catch((error: Error): never => {
        if (ReaderTtsPrivacyPreferences.state.store === store) ReaderTtsPrivacyPreferences.state.store = undefined;
        throw error;
      });
    return store;
  }

  private static loadForContext(context: common.UIAbilityContext, generation: number): void {
    const state = ReaderTtsPrivacyPreferences.state;
    state.loaded = false;
    try {
      AppStorage.setOrCreate<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY, true);
    } catch (_) { /* Fail closed when AppStorage is unavailable. */ }
    const store = state.ioLane.enqueue((): Promise<ReaderHostPreferencesStore> =>
      ReaderTtsPrivacyPreferences.openStore(context, generation))
      .catch((error: Error): never => {
        if (state.store === store) state.store = undefined;
        throw error;
      });
    state.store = store;
    void state.ioLane.enqueue(async (): Promise<void> => {
      const owner = await store;
      const value = await owner.get(PREFERENCE_KEY, false);
      if (generation !== state.generation) return;
      state.loaded = true;
      this.publish(value === true);
    }).catch((error: Error): void => {
      if (generation === state.generation) {
        state.loaded = false;
        this.publish(true);
      }
      hilog.warn(0x5244, 'Reader', 'TTS privacy preference load failed: %{private}s', error.message);
    });
  }

  static attach(context: common.UIAbilityContext): void {
    const state = ReaderTtsPrivacyPreferences.state;
    const existingIndex = state.attachedContexts.indexOf(context);
    if (existingIndex >= 0) state.attachedContexts.splice(existingIndex, 1);
    state.attachedContexts.push(context);
    const generation = ++state.generation;
    state.context = context;
    this.loadForContext(context, generation);
  }

  static detach(context?: common.UIAbilityContext): void {
    const state = ReaderTtsPrivacyPreferences.state;
    if (context === undefined) {
      state.attachedContexts.length = 0;
      state.generation += 1;
      state.context = undefined;
      state.loaded = false;
      state.store = undefined;
      return;
    }
    for (let i = state.attachedContexts.length - 1; i >= 0; i -= 1) {
      if (state.attachedContexts[i] === context) state.attachedContexts.splice(i, 1);
    }
    if (state.context !== context) return;
    const generation = ++state.generation;
    state.loaded = false;
    state.store = undefined;
    state.context = state.attachedContexts.length > 0
      ? state.attachedContexts[state.attachedContexts.length - 1]
      : undefined;
    if (state.context !== undefined) {
      this.loadForContext(state.context, generation);
    }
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
    try {
      AppStorage.setOrCreate<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY, hidden);
    } catch (_) { /* Keep listener notifications isolated when AppStorage is unavailable. */ }
    for (const listener of Array.from(ReaderTtsPrivacyPreferences.state.listeners)) {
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
        ReaderTtsPrivacyPreferences.state.store = store;
      }
      const owner = await store;
      if (!admitted()) return;
      await owner.put(PREFERENCE_KEY, hidden);
      await owner.flush();
      if (required) admitted();
      if (generation === ReaderTtsPrivacyPreferences.state.generation) {
        ReaderTtsPrivacyPreferences.state.loaded = true;
        this.publish(hidden);
      }
    });
  }
}
