import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';

const STORE_NAME = 'reader_tts_privacy_v1';
const PREFERENCE_KEY = 'hideLockScreenBookTitle';
export const TTS_HIDE_LOCK_SCREEN_TITLE_KEY = 'readerTtsHideLockScreenTitle';

/** Local host preference controlling whether AVSession lock-screen metadata exposes book/chapter titles. */
export class ReaderTtsPrivacyPreferences {
  private static generation: number = 0;
  private static store: Promise<preferences.Preferences> | undefined;
  private static tail: Promise<void> = Promise.resolve();
  private static listeners: Set<(hidden: boolean) => void> = new Set();

  static isHidden(): boolean {
    try {
      return AppStorage.get<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY) === true;
    } catch (_) {
      return false;
    }
  }

  static subscribe(listener: (hidden: boolean) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  static attach(context: common.UIAbilityContext): void {
    const generation = ++this.generation;
    AppStorage.setOrCreate<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY, false);
    const store = this.tail.then((): Promise<preferences.Preferences> =>
      preferences.getPreferences(context, readerHostPreferencesName(context.filesDir, STORE_NAME)))
      .catch((error: Error): never => {
        if (this.store === store) this.store = undefined;
        throw error;
      });
    this.store = store;
    const read = store.then(async (owner): Promise<void> => {
      const value = await owner.get(PREFERENCE_KEY, false);
      if (generation !== this.generation) return;
      this.publish(value === true);
    });
    this.tail = read.catch((error: Error): void => {
      hilog.warn(0x5244, 'Reader', 'TTS privacy preference load failed: %{private}s', error.message);
    });
  }

  static detach(): void {
    this.generation += 1;
    this.store = undefined;
  }

  static resetDefaults(current: () => boolean): Promise<void> {
    return this.write(false, current, true);
  }

  static setHidden(hidden: boolean, current: () => boolean): Promise<void> {
    return this.write(hidden, current, false);
  }

  private static publish(hidden: boolean): void {
    AppStorage.setOrCreate<boolean>(TTS_HIDE_LOCK_SCREEN_TITLE_KEY, hidden);
    for (const listener of this.listeners) {
      try {
        listener(hidden);
      } catch (_) { /* Listener errors stay isolated from preference publication. */ }
    }
  }

  private static write(hidden: boolean, current: () => boolean, required: boolean): Promise<void> {
    const generation = this.generation;
    const store = this.store;
    const admitted = (): boolean => {
      if (generation === this.generation && current()) return true;
      if (required) throw new Error('TTS_PRIVACY_PREFERENCES_RETIRED');
      return false;
    };
    const operation = this.tail.then(async (): Promise<void> => {
      if (!admitted()) return;
      if (store === undefined) throw new Error('TTS_PRIVACY_PREFERENCES_UNAVAILABLE');
      const owner = await store;
      if (!admitted()) return;
      await owner.put(PREFERENCE_KEY, hidden);
      await owner.flush();
      if (required) admitted();
      if (generation === this.generation) this.publish(hidden);
    });
    this.tail = operation.catch((): void => {});
    return operation;
  }
}
