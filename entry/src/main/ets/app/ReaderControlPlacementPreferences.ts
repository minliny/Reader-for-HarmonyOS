import common from '@ohos.app.ability.common';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { ReaderThemeHost } from './ReaderThemeHost';
import { readerControlAlignment, type ReaderControlAlignment } from '../common/reading/ReaderControlPlacement';

const STORAGE_KEY = 'readerControlAlignment';
const PENDING_GENERATION_KEY = 'readerControlPlacementPendingGeneration';
const PREFERENCES_NAME = 'reader_control_placement_v1';
const ALIGNMENT_KEY = 'alignment';

interface ReaderControlPlacementSave {
  generation: number;
  alignment: ReaderControlAlignment;
}

export type ReaderControlPlacementSaveResult = 'ignored' | 'notDispatched' | 'pending' | 'confirmed';

class ReaderControlPlacementPreferencesState {
  active: ReaderControlPlacementPreferences | undefined = undefined;
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  generation: number = 0;
  readonly pendingWrites: Map<string, ReaderControlPlacementSave> = new Map();
}

export class ReaderControlPlacementPreferences {
  private static readonly state: ReaderControlPlacementPreferencesState = new ReaderControlPlacementPreferencesState();
  private store: preferences.Preferences | undefined;
  private readonly context: common.UIAbilityContext;
  private readonly ownerCurrent: () => boolean;

  private constructor(context: common.UIAbilityContext, ownerCurrent: () => boolean) {
    this.context = context;
    this.ownerCurrent = ownerCurrent;
  }

  static async install(context: common.UIAbilityContext, ownerCurrent: () => boolean): Promise<void> {
    if (!ownerCurrent()) return;
    const owner = new ReaderControlPlacementPreferences(context, ownerCurrent);
    const sameDirectory = ReaderControlPlacementPreferences.state.active?.context.filesDir === context.filesDir;
    ReaderControlPlacementPreferences.state.active = owner;
    if (!sameDirectory) AppStorage.setOrCreate(STORAGE_KEY, 'center');
    AppStorage.setOrCreate(PENDING_GENERATION_KEY, ReaderControlPlacementPreferences.state.pendingWrites.get(context.filesDir)?.generation ?? 0);
    await this.enqueue(async (): Promise<void> => {
      if (!owner.current()) return;
      const pending = ReaderControlPlacementPreferences.state.pendingWrites.get(context.filesDir);
      AppStorage.setOrCreate(PENDING_GENERATION_KEY, pending?.generation ?? 0);
      if (pending !== undefined) return;
      const value = await (await owner.open()).get(ALIGNMENT_KEY, 'center');
      if (owner.current()) AppStorage.setOrCreate(STORAGE_KEY, readerControlAlignment(typeof value === 'string' ? value : undefined));
    });
  }

  static detach(context?: common.UIAbilityContext): void {
    const active = ReaderControlPlacementPreferences.state.active;
    if (active === undefined) return;
    if (context === undefined || active.context === context) {
      active.store = undefined;
      ReaderControlPlacementPreferences.state.active = undefined;
    }
  }

  static async select(alignment: ReaderControlAlignment, inputCurrent: () => boolean): Promise<ReaderControlPlacementSaveResult> {
    const owner = ReaderControlPlacementPreferences.state.active;
    if (owner === undefined || !owner.current() || !inputCurrent()) return 'ignored';
    await ReaderThemeHost.prepareUserChange();
    return this.enqueue(async (): Promise<ReaderControlPlacementSaveResult> => {
      if (ReaderControlPlacementPreferences.state.active !== owner || !owner.current() || !inputCurrent() ||
        ReaderControlPlacementPreferences.state.pendingWrites.has(owner.context.filesDir)) return 'ignored';
      let store: preferences.Preferences;
      try { store = await owner.open(); }
      catch (_) { return owner.current() && inputCurrent() ? 'notDispatched' : 'ignored'; }
      if (!owner.current() || !inputCurrent()) return 'ignored';
      const original: ReaderControlPlacementSave = { generation: ++ReaderControlPlacementPreferences.state.generation, alignment };
      return owner.write(store, original);
    });
  }

  static async retry(generation: number, inputCurrent: () => boolean): Promise<ReaderControlPlacementSaveResult> {
    const owner = ReaderControlPlacementPreferences.state.active;
    if (owner === undefined || !owner.current() || !inputCurrent()) return 'ignored';
    await ReaderThemeHost.prepareUserChange();
    return this.enqueue(async (): Promise<ReaderControlPlacementSaveResult> => {
      if (ReaderControlPlacementPreferences.state.active !== owner || !owner.current() || !inputCurrent()) return 'ignored';
      const original = ReaderControlPlacementPreferences.state.pendingWrites.get(owner.context.filesDir);
      if (original === undefined || original.generation !== generation) return 'ignored';
      let store: preferences.Preferences;
      try { store = await owner.open(); }
      catch (_) { return owner.current() && inputCurrent() ? 'pending' : 'ignored'; }
      if (!owner.current() || !inputCurrent()) return 'ignored';
      return owner.write(store, original);
    });
  }

  static resetDefaults(): Promise<void> {
    const owner = ReaderControlPlacementPreferences.state.active;
    return this.enqueue(async (): Promise<void> => {
      if (owner === undefined || !owner.current()) throw new Error('CONTROL_PLACEMENT_RETIRED');
      const store = await owner.open();
      if (!owner.current()) throw new Error('CONTROL_PLACEMENT_RETIRED');
      const original: ReaderControlPlacementSave = { generation: ++ReaderControlPlacementPreferences.state.generation, alignment: 'center' };
      if (await owner.write(store, original) !== 'confirmed') throw new Error('CONTROL_PLACEMENT_RESET_UNCONFIRMED');
    });
  }

  private async open(): Promise<preferences.Preferences> {
    if (this.store !== undefined) return this.store;
    const store = await preferences.getPreferences(this.context, readerHostPreferencesName(this.context.filesDir, PREFERENCES_NAME));
    this.store = store;
    return store;
  }

  private async write(store: preferences.Preferences, original: ReaderControlPlacementSave): Promise<ReaderControlPlacementSaveResult> {
    const directory = this.context.filesDir;
    ReaderControlPlacementPreferences.state.pendingWrites.set(directory, original);
    try {
      await store.put(ALIGNMENT_KEY, original.alignment);
      await store.flush();
    } catch (_) {
      if (!this.current()) return 'ignored';
      AppStorage.setOrCreate(PENDING_GENERATION_KEY, original.generation);
      return 'pending';
    }
    ReaderControlPlacementPreferences.state.pendingWrites.delete(directory);
    if (!this.current()) return 'ignored';
    AppStorage.setOrCreate(STORAGE_KEY, original.alignment);
    AppStorage.setOrCreate(PENDING_GENERATION_KEY, 0);
    return 'confirmed';
  }

  private current(): boolean {
    return ReaderControlPlacementPreferences.state.active === this && this.ownerCurrent();
  }

  private static enqueue<T>(operation: () => Promise<T>): Promise<T> {
    return ReaderControlPlacementPreferences.state.ioLane.enqueue(operation);
  }
}
