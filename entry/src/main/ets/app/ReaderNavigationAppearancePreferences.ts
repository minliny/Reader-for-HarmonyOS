import { hilog } from '@kit.PerformanceAnalysisKit';
import common from '@ohos.app.ability.common';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from './ReaderHostPreferences';
import { ReaderThemeHost } from './ReaderThemeHost';
import {
  normalizeReaderNavigationPreferences, type ReaderNavigationPreferenceChange, type ReaderNavigationPreferences,
  type ReaderNavigationPreferencesSnapshot,
} from '../common/HarmonyCapabilityPolicy';

export const NAVIGATION_APPEARANCE_STORAGE_KEY = 'readerNavigationAppearancePreferences';
export const NAVIGATION_APPEARANCE_SAVE_PENDING_KEY = 'readerNavigationAppearanceSavePending';

const PREFERENCES_NAME = 'reader_navigation_appearance_v1';
const SNAPSHOT_KEY = 'snapshot';

interface ReaderNavigationPreferenceWrite {
  change: ReaderNavigationPreferenceChange;
  snapshot?: ReaderNavigationPreferences;
}

class ReaderNavigationAppearanceState {
  context: common.UIAbilityContext | undefined = undefined;
  readonly attachedContexts: common.UIAbilityContext[] = [];
  store: ReaderHostPreferencesStore | undefined = undefined;
  readonly pendingWrites: Map<string, ReaderNavigationPreferenceWrite> = new Map();
  publishedDirectory: string | undefined = undefined;
  generation: number = 0;
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
}

/** Local visual preferences have their own domain and are never part of the
 * reading-theme snapshot, Core state or portable Host configuration. */
export class ReaderNavigationAppearancePreferences {
  private static readonly state: ReaderNavigationAppearanceState = new ReaderNavigationAppearanceState();

  static attach(context: common.UIAbilityContext): void {
    const state = ReaderNavigationAppearancePreferences.state;
    const existingIndex = state.attachedContexts.indexOf(context);
    if (existingIndex >= 0) state.attachedContexts.splice(existingIndex, 1);
    state.attachedContexts.push(context);
    const generation = ++state.generation;
    state.context = context;
    state.store = undefined;
    AppStorage.setOrCreate<boolean>(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY, state.pendingWrites.has(context.filesDir));
    if (state.publishedDirectory !== context.filesDir) this.publish(normalizeReaderNavigationPreferences(undefined));
    void this.reload(generation).catch((): void => {});
  }

  static detach(context: common.UIAbilityContext): void {
    const state = ReaderNavigationAppearancePreferences.state;
    for (let i = state.attachedContexts.length - 1; i >= 0; i -= 1) {
      if (state.attachedContexts[i] === context) state.attachedContexts.splice(i, 1);
    }
    if (state.context !== context) return;
    const generation = ++state.generation;
    state.store = undefined;
    state.context = state.attachedContexts.length > 0
      ? state.attachedContexts[state.attachedContexts.length - 1]
      : undefined;
    if (state.context !== undefined) {
      AppStorage.setOrCreate<boolean>(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY, state.pendingWrites.has(state.context.filesDir));
      if (state.publishedDirectory !== state.context.filesDir) this.publish(normalizeReaderNavigationPreferences(undefined));
      void this.reload(generation).catch((): void => {});
    }
  }

  static async save(change: ReaderNavigationPreferenceChange): Promise<void> {
    await ReaderThemeHost.prepareUserChange();
    const generation = ReaderNavigationAppearancePreferences.state.generation;
    return this.serialized(async (): Promise<void> => {
      this.current(generation);
      const directory = ReaderNavigationAppearancePreferences.state.context!.filesDir;
      if (ReaderNavigationAppearancePreferences.state.pendingWrites.has(directory)) {
        throw new Error('NAVIGATION_PREFERENCES_PENDING');
      }
      ReaderNavigationAppearancePreferences.state.pendingWrites.set(directory, { change: { ...change } });
      await this.apply(generation);
    });
  }

  static async retry(): Promise<void> {
    await ReaderThemeHost.prepareUserChange();
    const generation = ReaderNavigationAppearancePreferences.state.generation;
    return this.serialized(async (): Promise<void> => {
      this.current(generation);
      await this.apply(generation);
    });
  }

  static resetDefaults(ownerCurrent: () => boolean): Promise<void> {
    const generation = ReaderNavigationAppearancePreferences.state.generation;
    return this.serialized(async (): Promise<void> => {
      this.current(generation);
      const directory = ReaderNavigationAppearancePreferences.state.context!.filesDir;
      const store = await this.open(generation);
      if (!ownerCurrent()) throw new Error('NAVIGATION_PREFERENCES_RETIRED');
      const defaults = normalizeReaderNavigationPreferences(undefined);
      await store.put(SNAPSHOT_KEY, JSON.stringify(defaults));
      await store.flush();
      ReaderNavigationAppearancePreferences.state.pendingWrites.delete(directory);
      this.current(generation);
      if (!ownerCurrent()) throw new Error('NAVIGATION_PREFERENCES_RETIRED');
      this.publish(defaults);
      AppStorage.setOrCreate<boolean>(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY, false);
    });
  }

  private static async apply(generation: number): Promise<void> {
    const directory = ReaderNavigationAppearancePreferences.state.context!.filesDir;
    const pending = ReaderNavigationAppearancePreferences.state.pendingWrites.get(directory);
    if (pending === undefined) return;
    let storePutDispatched = false;
    try {
      const store = await this.open(generation);
      let next = pending.snapshot;
      if (next === undefined) {
        const current = await this.read(store);
        this.current(generation);
        next = normalizeReaderNavigationPreferences({ override: pending.change.override ?? current.override,
          renderMode: pending.change.renderMode ?? current.renderMode });
        pending.snapshot = next;
      }
      this.current(generation);
      storePutDispatched = true;
      await store.put(SNAPSHOT_KEY, JSON.stringify(next));
      await store.flush();
      ReaderNavigationAppearancePreferences.state.pendingWrites.delete(directory);
      this.current(generation);
      this.publish(next);
      AppStorage.setOrCreate<boolean>(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY, false);
    } catch (error) {
      if (!storePutDispatched) {
        ReaderNavigationAppearancePreferences.state.pendingWrites.delete(directory);
      }
      if (generation === ReaderNavigationAppearancePreferences.state.generation) AppStorage.setOrCreate<boolean>(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY, storePutDispatched);
      throw error;
    }
  }

  private static reload(generation: number): Promise<void> {
    return this.serialized(async (): Promise<void> => {
      this.current(generation);
      const pending = ReaderNavigationAppearancePreferences.state.pendingWrites.has(ReaderNavigationAppearancePreferences.state.context!.filesDir);
      AppStorage.setOrCreate<boolean>(NAVIGATION_APPEARANCE_SAVE_PENDING_KEY, pending);
      if (pending) return; // The SDK cache may contain the original, unconfirmed put.
      const store = await this.open(generation);
      const value = await this.read(store);
      this.current(generation);
      this.publish(value);
    });
  }

  private static async read(store: ReaderHostPreferencesStore): Promise<ReaderNavigationPreferences> {
    const raw = await store.get(SNAPSHOT_KEY, '');
    let decoded: ReaderNavigationPreferencesSnapshot | undefined;
    if (typeof raw === 'string' && raw.length > 0) {
      try { decoded = JSON.parse(raw) as ReaderNavigationPreferencesSnapshot; } catch (error) { hilog.warn(0x5244, 'Reader', 'Navigation preferences snapshot parse failed: %{private}s', error instanceof Error ? error.message : String(error)); }
    }
    return normalizeReaderNavigationPreferences(decoded);
  }

  private static async open(generation: number): Promise<ReaderHostPreferencesStore> {
    this.current(generation);
    if (ReaderNavigationAppearancePreferences.state.store !== undefined) return ReaderNavigationAppearancePreferences.state.store;
    const context = ReaderNavigationAppearancePreferences.state.context!;
    const store = await openReaderHostPreferences(context, PREFERENCES_NAME);
    this.current(generation);
    ReaderNavigationAppearancePreferences.state.store = store;
    return store;
  }

  private static current(generation: number): void {
    if (generation !== ReaderNavigationAppearancePreferences.state.generation || ReaderNavigationAppearancePreferences.state.context === undefined) throw new Error('NAVIGATION_PREFERENCES_RETIRED');
  }

  private static publish(value: ReaderNavigationPreferences): void {
    ReaderNavigationAppearancePreferences.state.publishedDirectory = ReaderNavigationAppearancePreferences.state.context?.filesDir;
    AppStorage.setOrCreate<ReaderNavigationPreferences>(NAVIGATION_APPEARANCE_STORAGE_KEY, value);
  }

  private static serialized(operation: () => Promise<void>): Promise<void> {
    return ReaderNavigationAppearancePreferences.state.ioLane.enqueue(operation);
  }
}
