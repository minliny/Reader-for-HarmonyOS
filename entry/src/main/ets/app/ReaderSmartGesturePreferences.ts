import { common } from '@kit.AbilityKit';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { ReaderThemeHost } from './ReaderThemeHost';
import { DEFAULT_READER_SMART_GESTURES, normalizeReaderSmartGestureSettings,
  type ReaderSmartGestureSettings } from '../features/reading/application/ReaderSmartGesturePolicy';

const STORE_NAME = 'reader_smart_gestures_v1';
const PREFERENCE_KEY = 'settings';
const STATE_KEY = 'readerSmartGestureSettings';

class ReaderSmartGesturePreferencesState {
  generation: number = 0;
  context: common.UIAbilityContext | undefined = undefined;
  store: Promise<preferences.Preferences> | undefined = undefined;
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
}

/** The host preference store is independent of the portable library. */
export class ReaderSmartGesturePreferences {
  private static readonly state: ReaderSmartGesturePreferencesState = new ReaderSmartGesturePreferencesState();

  private static openStore(context: common.UIAbilityContext, generation: number): Promise<preferences.Preferences> {
    if (generation !== ReaderSmartGesturePreferences.state.generation) {
      return Promise.reject(new Error('SMART_GESTURE_PREFERENCES_RETIRED'));
    }
    const store = preferences.getPreferences(context, readerHostPreferencesName(context.filesDir, STORE_NAME))
      .then((prefs: preferences.Preferences): preferences.Preferences => {
        if (generation !== ReaderSmartGesturePreferences.state.generation) {
          throw new Error('SMART_GESTURE_PREFERENCES_RETIRED');
        }
        return prefs;
      })
      .catch((error: Error): never => {
        if (ReaderSmartGesturePreferences.state.store === store) ReaderSmartGesturePreferences.state.store = undefined;
        throw error;
      });
    ReaderSmartGesturePreferences.state.store = store;
    return store;
  }

  static attach(context: common.UIAbilityContext): void {
    const generation = ++ReaderSmartGesturePreferences.state.generation;
    ReaderSmartGesturePreferences.state.context = context;
    AppStorage.setOrCreate(STATE_KEY, DEFAULT_READER_SMART_GESTURES);
    const store = ReaderSmartGesturePreferences.state.ioLane.enqueue((): Promise<preferences.Preferences> =>
      ReaderSmartGesturePreferences.openStore(context, generation))
      .catch((error: Error): never => {
        if (ReaderSmartGesturePreferences.state.store === store) ReaderSmartGesturePreferences.state.store = undefined;
        throw error;
      });
    ReaderSmartGesturePreferences.state.store = store;
    void ReaderSmartGesturePreferences.state.ioLane.enqueue(async (): Promise<void> => {
      const owner = await store;
      const encoded = await owner.get(PREFERENCE_KEY, '');
      if (generation !== ReaderSmartGesturePreferences.state.generation || typeof encoded !== 'string' || encoded.length === 0) return;
      const settings = JSON.parse(encoded) as ReaderSmartGestureSettings;
      AppStorage.setOrCreate(STATE_KEY, normalizeReaderSmartGestureSettings(settings.enabled === true, settings.tapAction));
    }).catch((): void => {});
  }

  static detach(): void {
    ReaderSmartGesturePreferences.state.generation += 1;
    ReaderSmartGesturePreferences.state.context = undefined;
    ReaderSmartGesturePreferences.state.store = undefined;
  }

  static resetDefaults(current: () => boolean): Promise<void> {
    return this.write(DEFAULT_READER_SMART_GESTURES, current, true);
  }

  static async select(settings: ReaderSmartGestureSettings, current: () => boolean): Promise<void> {
    if (!current()) return;
    await ReaderThemeHost.prepareUserChange();
    return this.write(settings, current, false);
  }

  private static write(settings: ReaderSmartGestureSettings, current: () => boolean, required: boolean): Promise<void> {
    const generation = ReaderSmartGesturePreferences.state.generation;
    const admitted = (): boolean => {
      if (generation === ReaderSmartGesturePreferences.state.generation && current()) return true;
      if (required) throw new Error('SMART_GESTURE_PREFERENCES_RETIRED');
      return false;
    };
    return ReaderSmartGesturePreferences.state.ioLane.enqueue(async (): Promise<void> => {
      if (!admitted()) return;
      let store = ReaderSmartGesturePreferences.state.store;
      if (store === undefined) {
        const context = ReaderSmartGesturePreferences.state.context;
        if (context === undefined) throw new Error('SMART_GESTURE_PREFERENCES_UNAVAILABLE');
        store = ReaderSmartGesturePreferences.openStore(context, generation);
      }
      const owner = await store;
      if (!admitted()) return;
      await owner.put(PREFERENCE_KEY, JSON.stringify(settings));
      await owner.flush();
      if (required) admitted();
      if (generation === ReaderSmartGesturePreferences.state.generation) AppStorage.setOrCreate(STATE_KEY, settings);
    });
  }
}
