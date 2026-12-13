import { common } from '@kit.AbilityKit';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from './ReaderHostPreferences';
import { ReaderThemeHost } from './ReaderThemeHost';
import { DEFAULT_READER_SMART_GESTURES, normalizeReaderSmartGestureSettings,
  type ReaderSmartGestureSettings } from '../features/reading/application/ReaderSmartGesturePolicy';

const STORE_NAME = 'reader_smart_gestures_v1';
const PREFERENCE_KEY = 'settings';
const STATE_KEY = 'readerSmartGestureSettings';

class ReaderSmartGesturePreferencesState {
  generation: number = 0;
  context: common.UIAbilityContext | undefined = undefined;
  readonly attachedContexts: common.UIAbilityContext[] = [];
  store: Promise<ReaderHostPreferencesStore> | undefined = undefined;
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
}

/** The host preference store is independent of the portable library. */
export class ReaderSmartGesturePreferences {
  private static readonly state: ReaderSmartGesturePreferencesState = new ReaderSmartGesturePreferencesState();

  private static openStore(context: common.UIAbilityContext, generation: number): Promise<ReaderHostPreferencesStore> {
    if (generation !== ReaderSmartGesturePreferences.state.generation) {
      return Promise.reject(new Error('SMART_GESTURE_PREFERENCES_RETIRED'));
    }
    const store = openReaderHostPreferences(context, STORE_NAME)
      .then((prefs: ReaderHostPreferencesStore): ReaderHostPreferencesStore => {
        if (generation !== ReaderSmartGesturePreferences.state.generation) {
          throw new Error('SMART_GESTURE_PREFERENCES_RETIRED');
        }
        return prefs;
      })
      .catch((error: Error): never => {
        if (ReaderSmartGesturePreferences.state.store === store) ReaderSmartGesturePreferences.state.store = undefined;
        throw error;
      });
    return store;
  }

  static attach(context: common.UIAbilityContext): void {
    const state = ReaderSmartGesturePreferences.state;
    const existingIndex = state.attachedContexts.indexOf(context);
    if (existingIndex >= 0) state.attachedContexts.splice(existingIndex, 1);
    state.attachedContexts.push(context);
    const generation = ++state.generation;
    state.context = context;
    AppStorage.setOrCreate(STATE_KEY, DEFAULT_READER_SMART_GESTURES);
    const store = state.ioLane.enqueue((): Promise<ReaderHostPreferencesStore> =>
      ReaderSmartGesturePreferences.openStore(context, generation))
      .catch((error: Error): never => {
        if (state.store === store) state.store = undefined;
        throw error;
      });
    state.store = store;
    void state.ioLane.enqueue(async (): Promise<void> => {
      const owner = await store;
      const encoded = await owner.get(PREFERENCE_KEY, '');
      if (generation !== state.generation || typeof encoded !== 'string' || encoded.length === 0) return;
      const settings = JSON.parse(encoded) as ReaderSmartGestureSettings;
      AppStorage.setOrCreate(STATE_KEY, normalizeReaderSmartGestureSettings(settings.enabled === true, settings.tapAction));
    }).catch((): void => {});
  }

  static detach(context?: common.UIAbilityContext): void {
    const state = ReaderSmartGesturePreferences.state;
    if (context === undefined) {
      state.attachedContexts.length = 0;
      state.generation += 1;
      state.context = undefined;
      state.store = undefined;
      return;
    }
    for (let i = state.attachedContexts.length - 1; i >= 0; i -= 1) {
      if (state.attachedContexts[i] === context) state.attachedContexts.splice(i, 1);
    }
    if (state.context !== context) return;
    state.generation += 1;
    state.store = undefined;
    state.context = state.attachedContexts.length > 0
      ? state.attachedContexts[state.attachedContexts.length - 1]
      : undefined;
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
        ReaderSmartGesturePreferences.state.store = store;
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
