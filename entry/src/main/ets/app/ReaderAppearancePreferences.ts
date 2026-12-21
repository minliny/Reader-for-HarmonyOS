import { AsyncSerialLane } from '../common/AsyncSerialLane';
import common from '@ohos.app.ability.common';
import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from './ReaderHostPreferences';
import {
  createDefaultReaderAppearanceSnapshot,
  normalizeReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../features/reading/application/ReaderAppearanceState';
import type { ReaderAppearancePersistence } from '../features/reading/application/ReaderAppearanceStore';

const READER_APPEARANCE_PREFERENCES_NAME = 'reader_appearance_v1';

class ReaderAppearancePreferencesState {
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  unconfirmedSave: boolean = false;
  unconfirmedSnapshot: ReaderAppearanceSnapshot | undefined = undefined;
}

/** Existing v3 snapshot and preferences keys remain readable across upgrades. */
export class ReaderAppearancePreferences implements ReaderAppearancePersistence {
  private static readonly sharedStates: Map<string, ReaderAppearancePreferencesState> = new Map();
  private readonly contextProvider: () => common.UIAbilityContext;
  private storeContext: common.UIAbilityContext | undefined = undefined;
  private store: ReaderHostPreferencesStore | undefined = undefined;

  private static stateKey(context: common.UIAbilityContext): string {
    const filesDir = context.filesDir ?? '';
    return `${filesDir}\u0000${readerHostPreferencesName(filesDir, READER_APPEARANCE_PREFERENCES_NAME)}`;
  }

  private static stateForContext(context: common.UIAbilityContext): ReaderAppearancePreferencesState {
    const key = ReaderAppearancePreferences.stateKey(context);
    let existing = ReaderAppearancePreferences.sharedStates.get(key);
    if (existing === undefined) {
      existing = new ReaderAppearancePreferencesState();
      ReaderAppearancePreferences.sharedStates.set(key, existing);
    }
    return existing;
  }

  static clearForContext(context: common.UIAbilityContext | undefined): void {
    if (context === undefined) return;
    const key = ReaderAppearancePreferences.stateKey(context);
    const existing = ReaderAppearancePreferences.sharedStates.get(key);
    if (existing === undefined) return;
    existing.unconfirmedSave = false;
    existing.unconfirmedSnapshot = undefined;
    ReaderAppearancePreferences.sharedStates.delete(key);
  }

  constructor(context: common.UIAbilityContext | (() => common.UIAbilityContext)) {
    this.contextProvider = typeof context === 'function' ? context : (): common.UIAbilityContext => context;
  }

  private currentContext(): common.UIAbilityContext {
    return this.contextProvider();
  }

  private currentState(): ReaderAppearancePreferencesState {
    return ReaderAppearancePreferences.stateForContext(this.currentContext());
  }

  hasUnconfirmedSave(): boolean { return this.currentState().unconfirmedSave; }

  async load(): Promise<ReaderAppearanceSnapshot> {
    return this.serialized(async (): Promise<ReaderAppearanceSnapshot> => {
      const state = this.currentState();
      const store = await this.ensureStore();
      const pending = state.unconfirmedSnapshot;
      if (pending !== undefined) return normalizeReaderAppearanceSnapshot(pending);
      const raw = await store.get('snapshot', '');
      if (typeof raw !== 'string' || raw.length === 0) return createDefaultReaderAppearanceSnapshot();
      try {
        return normalizeReaderAppearanceSnapshot(JSON.parse(raw) as ReaderAppearanceSnapshot);
      } catch (_) {
        return createDefaultReaderAppearanceSnapshot();
      }
    });
  }

  async save(snapshot: ReaderAppearanceSnapshot): Promise<void> {
    const encoded = JSON.stringify(normalizeReaderAppearanceSnapshot(snapshot));
    return this.serialized(async (): Promise<void> => {
      const state = this.currentState();
      const store = await this.ensureStore();
      // Mark before dispatch: neither rejected put nor rejected flush proves
      // that the snapshot did not persist. Only a fulfilled flush confirms it.
      state.unconfirmedSnapshot = normalizeReaderAppearanceSnapshot(
        JSON.parse(encoded) as ReaderAppearanceSnapshot);
      state.unconfirmedSave = true;
      await store.put('snapshot', encoded);
      await store.flush();
      state.unconfirmedSave = false;
      state.unconfirmedSnapshot = undefined;
    });
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    return this.currentState().ioLane.enqueue(operation);
  }

  private async ensureStore(): Promise<ReaderHostPreferencesStore> {
    const ctx = this.currentContext();
    if (this.store === undefined || this.storeContext !== ctx) {
      this.store = await openReaderHostPreferences(ctx, READER_APPEARANCE_PREFERENCES_NAME);
      this.storeContext = ctx;
    }
    return this.store;
  }
}
