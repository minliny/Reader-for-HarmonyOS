import { readerHostPreferencesName } from '../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../common/AsyncSerialLane';
import common from '@ohos.app.ability.common';
import preferences from '@ohos.data.preferences';
import {
  createDefaultReaderAppearanceSnapshot,
  normalizeReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../features/reading/application/ReaderAppearanceState';
import type { ReaderAppearancePersistence } from '../features/reading/application/ReaderAppearanceStore';

class ReaderAppearancePreferencesState {
  readonly ioLane: AsyncSerialLane = new AsyncSerialLane();
  unconfirmedSave: boolean = false;
  unconfirmedSnapshot: ReaderAppearanceSnapshot | undefined = undefined;
}

/** Existing v3 snapshot and preferences keys remain readable across upgrades. */
export class ReaderAppearancePreferences implements ReaderAppearancePersistence {
  private static readonly state: ReaderAppearancePreferencesState = new ReaderAppearancePreferencesState();
  private readonly context: common.UIAbilityContext;
  private store: preferences.Preferences | undefined = undefined;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  hasUnconfirmedSave(): boolean { return ReaderAppearancePreferences.state.unconfirmedSave; }

  async load(): Promise<ReaderAppearanceSnapshot> {
    return this.serialized(async (): Promise<ReaderAppearanceSnapshot> => {
      const store = await this.ensureStore();
      const pending = ReaderAppearancePreferences.state.unconfirmedSnapshot;
      if (pending !== undefined) return normalizeReaderAppearanceSnapshot(pending);
      const raw = (await store.get('snapshot', '')) as string;
      if (raw.length === 0) return createDefaultReaderAppearanceSnapshot();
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
      ReaderAppearancePreferences.state.unconfirmedSnapshot = normalizeReaderAppearanceSnapshot(
        JSON.parse(encoded) as ReaderAppearanceSnapshot);
      ReaderAppearancePreferences.state.unconfirmedSave = true;
      await store.put('snapshot', encoded);
      await store.flush();
      ReaderAppearancePreferences.state.unconfirmedSave = false;
      ReaderAppearancePreferences.state.unconfirmedSnapshot = undefined;
    });
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    return ReaderAppearancePreferences.state.ioLane.enqueue(operation);
  }

  private async ensureStore(): Promise<preferences.Preferences> {
    if (this.store === undefined) {
      this.store = await preferences.getPreferences(this.context, readerHostPreferencesName(this.context.filesDir, 'reader_appearance_v1'));
    }
    return this.store;
  }
}
