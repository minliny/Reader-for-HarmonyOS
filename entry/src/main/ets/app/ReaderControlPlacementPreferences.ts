import common from '@ohos.app.ability.common';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from './ReaderHostPreferences';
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
  readonly retainedOwners: ReaderControlPlacementPreferences[] = [];
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  generation: number = 0;
  readonly pendingWrites: Map<string, ReaderControlPlacementSave> = new Map();
}

export class ReaderControlPlacementPreferences {
  private static readonly state: ReaderControlPlacementPreferencesState = new ReaderControlPlacementPreferencesState();
  private store: ReaderHostPreferencesStore | undefined;
  private readonly context: common.UIAbilityContext;
  private readonly ownerCurrent: () => boolean;

  private constructor(context: common.UIAbilityContext, ownerCurrent: () => boolean) {
    this.context = context;
    this.ownerCurrent = ownerCurrent;
  }

  static async install(context: common.UIAbilityContext, ownerCurrent: () => boolean): Promise<void> {
    if (!ownerCurrent()) return;
    const owner = new ReaderControlPlacementPreferences(context, ownerCurrent);
    const retained = ReaderControlPlacementPreferences.state.retainedOwners;
    for (let i = retained.length - 1; i >= 0; i -= 1) {
      if (retained[i].context === context) {
        retained[i].store = undefined;
        retained.splice(i, 1);
      }
    }
    retained.push(owner);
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
    const state = ReaderControlPlacementPreferences.state;
    if (context === undefined) {
      for (const entry of state.retainedOwners) entry.store = undefined;
      state.retainedOwners.length = 0;
      if (state.active !== undefined) {
        state.active.store = undefined;
        state.active = undefined;
      }
      return;
    }
    for (let i = state.retainedOwners.length - 1; i >= 0; i -= 1) {
      if (state.retainedOwners[i].context === context) {
        state.retainedOwners[i].store = undefined;
        state.retainedOwners.splice(i, 1);
      }
    }
    if (state.active?.context !== context) return;
    state.active.store = undefined;
    let fallback: ReaderControlPlacementPreferences | undefined = undefined;
    for (let i = state.retainedOwners.length - 1; i >= 0; i -= 1) {
      if (state.retainedOwners[i].ownerCurrent()) {
        fallback = state.retainedOwners[i];
        break;
      }
    }
    state.active = fallback;
  }

  static async select(alignment: ReaderControlAlignment, inputCurrent: () => boolean): Promise<ReaderControlPlacementSaveResult> {
    const owner = ReaderControlPlacementPreferences.state.active;
    if (owner === undefined || !owner.current() || !inputCurrent()) return 'ignored';
    await ReaderThemeHost.prepareUserChange();
    return this.enqueue(async (): Promise<ReaderControlPlacementSaveResult> => {
      if (ReaderControlPlacementPreferences.state.active !== owner || !owner.current() || !inputCurrent() ||
        ReaderControlPlacementPreferences.state.pendingWrites.has(owner.context.filesDir)) return 'ignored';
      let store: ReaderHostPreferencesStore;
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
      let store: ReaderHostPreferencesStore;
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

  private async open(): Promise<ReaderHostPreferencesStore> {
    if (this.store !== undefined) return this.store;
    const store = await openReaderHostPreferences(this.context, PREFERENCES_NAME);
    this.store = store;
    return store;
  }

  private async write(store: ReaderHostPreferencesStore, original: ReaderControlPlacementSave): Promise<ReaderControlPlacementSaveResult> {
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
