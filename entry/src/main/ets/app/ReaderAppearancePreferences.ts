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
  private readonly context: common.UIAbilityContext;
  private readonly state: ReaderAppearancePreferencesState;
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

  constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.state = ReaderAppearancePreferences.stateForContext(context);
  }

  hasUnconfirmedSave(): boolean { return this.state.unconfirmedSave; }

  async load(): Promise<ReaderAppearanceSnapshot> {
    return this.serialized(async (): Promise<ReaderAppearanceSnapshot> => {
      const store = await this.ensureStore();
      const pending = this.state.unconfirmedSnapshot;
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
      const store = await this.ensureStore();
      // Mark before dispatch: neither rejected put nor rejected flush proves
      // that the snapshot did not persist. Only a fulfilled flush confirms it.
      this.state.unconfirmedSnapshot = normalizeReaderAppearanceSnapshot(
        JSON.parse(encoded) as ReaderAppearanceSnapshot);
      this.state.unconfirmedSave = true;
      await store.put('snapshot', encoded);
      await store.flush();
      this.state.unconfirmedSave = false;
      this.state.unconfirmedSnapshot = undefined;
    });
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    return this.state.ioLane.enqueue(operation);
  }

  private async ensureStore(): Promise<ReaderHostPreferencesStore> {
    if (this.store === undefined) {
      this.store = await openReaderHostPreferences(this.context, READER_APPEARANCE_PREFERENCES_NAME);
    }
    return this.store;
  }
}
