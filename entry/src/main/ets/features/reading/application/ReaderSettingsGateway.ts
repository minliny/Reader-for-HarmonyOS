import type common from '@ohos.app.ability.common';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { registerRuntimeCloseReset } from '../../../common/ReaderLibraryActivationRegistry';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from '../../../app/ReaderHostPreferences';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import {
  copyReaderSettingsSnapshot,
  createDefaultReaderSettingsSnapshot,
  normalizeReaderSettingsSnapshot,
  type ReaderSettingsSnapshot,
  type ReaderSettingsSnapshotV1,
  type ReaderSettingsSnapshotV2,
  type ReaderSettingsSnapshotV3,
  type ReaderSettingsSnapshotV4,
} from '../../../common/reading/ReaderSettingsState';

export interface ReaderMangaPreferences {
  mangaDirection?: 'vertical' | 'horizontal';
  mangaFit?: 'source' | 'width' | 'contain';
  mangaBackground?: 'paper' | 'white' | 'ink';
  mangaPageNumbers?: boolean;
}

const READER_SETTINGS_PREFERENCES_NAME = 'reader_reading_settings_v1';
const READER_SETTINGS_SNAPSHOT_KEY = 'snapshot';

export interface ReaderSettingsWriteFacts {
  acceptedRevision: number;
  savedRevision: number;
  pendingReconciliation: boolean;
  accepted?: ReaderSettingsSnapshot;
  saved?: ReaderSettingsSnapshot;
}

/** App-local whole-snapshot setters share one actual Preferences-file lane
 * across Ability/Runtime owners. Current presentation and flush ACK are
 * independent facts; an unknown flush never authorizes old compensation. */
class ReaderSettingsGatewayState {
  readonly writeLane: AsyncSerialLane = new AsyncSerialLane();
  readonly startupLoads = new WeakMap<ReaderRuntimeOwner, Promise<ReaderSettingsSnapshot>>();
  owner: ReaderRuntimeOwner | undefined = undefined;
  accepted: ReaderSettingsSnapshot | undefined = undefined;
  saved: ReaderSettingsSnapshot | undefined = undefined;
  acceptedRevision: number = 0;
  savedRevision: number = 0;
}

export class ReaderSettingsGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly state: ReaderSettingsGatewayState;
  private store: ReaderHostPreferencesStore | undefined = undefined;
  private static readonly sharedStates: Map<string, ReaderSettingsGatewayState> = new Map();
  private static readonly registeredOwners: WeakSet<object> = new WeakSet();

  private static stateKey(context: common.UIAbilityContext | undefined): string {
    const filesDir = context?.filesDir ?? '';
    return `${filesDir}\u0000${readerHostPreferencesName(filesDir, READER_SETTINGS_PREFERENCES_NAME)}`;
  }

  private static stateForContext(context: common.UIAbilityContext | undefined): ReaderSettingsGatewayState {
    const key = ReaderSettingsGateway.stateKey(context);
    let existing = ReaderSettingsGateway.sharedStates.get(key);
    if (existing === undefined) {
      existing = new ReaderSettingsGatewayState();
      ReaderSettingsGateway.sharedStates.set(key, existing);
    }
    return existing;
  }

  static clearForContext(context: common.UIAbilityContext | undefined, owner?: ReaderRuntimeOwner): void {
    if (context === undefined) return;
    const key = ReaderSettingsGateway.stateKey(context);
    const state = ReaderSettingsGateway.sharedStates.get(key);
    if (state === undefined) return;
    if (owner !== undefined) state.startupLoads.delete(owner);
    if (owner !== undefined && state.owner !== undefined && state.owner !== owner) return;
    state.owner = undefined;
    state.accepted = undefined;
    state.saved = undefined;
    state.acceptedRevision = 0;
    state.savedRevision = 0;
    ReaderSettingsGateway.sharedStates.delete(key);
  }

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtimeOwner = runtimeOwner;
    const context = runtimeOwner.getUIAbilityContext();
    this.state = ReaderSettingsGateway.stateForContext(context);
    this.state.owner = runtimeOwner;
    if (!ReaderSettingsGateway.registeredOwners.has(runtimeOwner)) {
      ReaderSettingsGateway.registeredOwners.add(runtimeOwner);
      registerRuntimeCloseReset(runtimeOwner, (): void => {
        ReaderSettingsGateway.clearForContext(runtimeOwner.getUIAbilityContext(), runtimeOwner);
      });
    }
  }

  /** Last admitted application snapshot, available before the reader's first build. */
  current(): ReaderSettingsSnapshot | undefined {
    const snapshot = this.state.accepted;
    return snapshot === undefined ? undefined : copyReaderSettingsSnapshot(snapshot);
  }

  writeFacts(): ReaderSettingsWriteFacts {
    return { acceptedRevision: this.state.acceptedRevision,
      savedRevision: this.state.savedRevision,
      pendingReconciliation: this.state.acceptedRevision !== this.state.savedRevision,
      accepted: this.current(), saved: this.state.saved === undefined ? undefined :
        copyReaderSettingsSnapshot(this.state.saved) };
  }

  async load(): Promise<ReaderSettingsSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    return this.loadAdmittedSnapshot((): boolean => true);
  }

  /** Startup has already completed configuration recovery. Re-entering its
   * user-change barrier here would recursively wait on the same recovery. */
  loadAfterConfigurationRecovery(isCurrentOwner: () => boolean): Promise<ReaderSettingsSnapshot> {
    const state = this.state;
    const existing = state.startupLoads.get(this.runtimeOwner);
    if (existing !== undefined) return existing;
    const load = this.loadAdmittedSnapshot(isCurrentOwner);
    state.startupLoads.set(this.runtimeOwner, load);
    void load.catch((): void => {
      if (state.startupLoads.get(this.runtimeOwner) === load) state.startupLoads.delete(this.runtimeOwner);
    });
    return load;
  }

  async waitForMangaSettings(current: () => boolean): Promise<boolean> {
    if (!this.admitted(current)) return false;
    const state = this.state;
    try {
      await (state.startupLoads.get(this.runtimeOwner) ?? this.load());
      if (state.acceptedRevision !== state.savedRevision) {
        await this.withSettingsAccess(async (): Promise<void> => {});
      }
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Manga reading settings unavailable: %{private}s', (error as Error).message);
    }
    return this.admitted(current);
  }

  private loadAdmittedSnapshot(isCurrentOwner: () => boolean): Promise<ReaderSettingsSnapshot> {
    if (!this.admitted(isCurrentOwner)) return Promise.reject(new Error('READER_SETTINGS_OWNER_SUPERSEDED'));
    // Warm re-entry must not wait for an old unreturned flush. A current
    // snapshot here is not a confirmation of that pending durable operation.
    const current = this.current();
    if (current !== undefined) return Promise.resolve(current);
    return this.withSettingsAccess(async (): Promise<ReaderSettingsSnapshot> => {
      this.assertAdmitted(isCurrentOwner);
      const current = this.current();
      if (current !== undefined) return current;
      const store = await this.ensureStore();
      this.assertAdmitted(isCurrentOwner);
      return this.readSnapshot(store, isCurrentOwner);
    });
  }

  async update(snapshot: ReaderSettingsSnapshot, resetOwned: boolean = false,
    isAdmitted?: () => boolean): Promise<ReaderSettingsSnapshot> {
    const requestedSnapshot = normalizeReaderSettingsSnapshot(snapshot);
    if (!resetOwned) await ReaderThemeHost.prepareUserChange();
    return this.withSettingsAccess(async (): Promise<ReaderSettingsSnapshot> => {
      const store = await this.ensureStore();
      await store.get(READER_SETTINGS_SNAPSHOT_KEY, '');
      this.assertAdmitted(isAdmitted);
      // Text forms own the text fields. Their whole-snapshot setter must not
      // erase already accepted manga choices, including an unconfirmed flush.
      // An explicitly admitted full reading reset retains its original scope.
      if (!resetOwned) {
        const latest = this.current() ?? await this.readSnapshot(store, (): boolean => isAdmitted?.() !== false);
        if (latest.mangaDirection !== undefined) requestedSnapshot.mangaDirection = latest.mangaDirection;
        if (latest.mangaFit !== undefined) requestedSnapshot.mangaFit = latest.mangaFit;
        if (latest.mangaBackground !== undefined) requestedSnapshot.mangaBackground = latest.mangaBackground;
        if (latest.mangaPageNumbers !== undefined) requestedSnapshot.mangaPageNumbers = latest.mangaPageNumbers;
      }
      this.assertAdmitted(isAdmitted);
      return this.writeSnapshot(store, requestedSnapshot);
    });
  }

  /** Manga choices use the same finite accepted/saved write lane as text settings. */
  async updateMangaDirection(horizontal: boolean): Promise<void> {
    await this.updateMangaPreferences({ mangaDirection: horizontal ? 'horizontal' : 'vertical' });
  }

  async updateMangaFit(fit: 'source' | 'width' | 'contain'): Promise<void> {
    await this.updateMangaPreferences({ mangaFit: fit });
  }

  async updateMangaPreferences(patch: ReaderMangaPreferences, isAdmitted?: () => boolean): Promise<void> {
    await ReaderThemeHost.prepareUserChange();
    return this.withSettingsAccess(async (): Promise<void> => {
      const store = await this.ensureStore();
      this.assertAdmitted(isAdmitted);
      const previousAccepted = this.current();
      const base = previousAccepted ?? await this.readSnapshot(store, (): boolean => isAdmitted?.() !== false);
      const baseline = copyReaderSettingsSnapshot(base);
      const preWriteAcceptedRevision = this.state.acceptedRevision;
      const hadPendingTextWrite = this.state.acceptedRevision !== this.state.savedRevision;
      const snapshot = copyReaderSettingsSnapshot(base);
      if (patch.mangaDirection !== undefined) snapshot.mangaDirection = patch.mangaDirection;
      if (patch.mangaFit !== undefined) snapshot.mangaFit = patch.mangaFit;
      if (patch.mangaBackground !== undefined) snapshot.mangaBackground = patch.mangaBackground;
      if (patch.mangaPageNumbers !== undefined) snapshot.mangaPageNumbers = patch.mangaPageNumbers;
      this.assertAdmitted(isAdmitted);
      try {
        await this.writeSnapshot(store, normalizeReaderSettingsSnapshot(snapshot));
      } catch (error) {
        this.rollbackMangaAccepted(baseline, preWriteAcceptedRevision, hadPendingTextWrite);
        throw error;
      }
    });
  }

  private rollbackMangaAccepted(
    baseline: ReaderSettingsSnapshot,
    preWriteAcceptedRevision: number,
    hadPendingTextWrite: boolean,
  ): void {
    if (!hadPendingTextWrite && this.state.saved !== undefined) {
      this.state.accepted = copyReaderSettingsSnapshot(this.state.saved);
      this.state.acceptedRevision = this.state.savedRevision;
      return;
    }
    const restored = copyReaderSettingsSnapshot(this.state.accepted ?? baseline);
    restored.mangaDirection = baseline.mangaDirection;
    restored.mangaFit = baseline.mangaFit;
    restored.mangaBackground = baseline.mangaBackground;
    restored.mangaPageNumbers = baseline.mangaPageNumbers;
    this.state.accepted = restored;
    this.state.acceptedRevision = hadPendingTextWrite ? preWriteAcceptedRevision : this.state.savedRevision;
  }

  /** One finite idempotent retry. A cached get cannot settle an unknown ACK;
   * a queued retry may not borrow a newer accepted revision. */
  async retryAccepted(isAdmitted?: () => boolean): Promise<ReaderSettingsSnapshot> {
    const snapshot = this.current();
    if (snapshot === undefined) return this.load();
    const revision = this.state.acceptedRevision;
    return this.update(snapshot, false, (): boolean => revision === this.state.acceptedRevision && isAdmitted?.() !== false);
  }

  /** Initial migration and writes reuse the same file-local lane. Retirement
   * rejects first dispatch, while an actual put retains the lane through flush. */
  private withSettingsAccess<T>(operation: () => Promise<T>): Promise<T> {
    return this.state.writeLane.enqueue(operation);
  }

  private async readSnapshot(store: ReaderHostPreferencesStore, isCurrentOwner: () => boolean): Promise<ReaderSettingsSnapshot> {
    const fallback = createDefaultReaderSettingsSnapshot();
    const raw = (await store.get(READER_SETTINGS_SNAPSHOT_KEY, '')) as string;
    this.assertAdmitted(isCurrentOwner);
    if (raw.length === 0) { this.state.accepted = fallback; return copyReaderSettingsSnapshot(fallback); }
    let decoded: ReaderSettingsSnapshot | ReaderSettingsSnapshotV4 | ReaderSettingsSnapshotV3 | ReaderSettingsSnapshotV2 | ReaderSettingsSnapshotV1;
    try {
      decoded = JSON.parse(raw) as
        ReaderSettingsSnapshot | ReaderSettingsSnapshotV4 | ReaderSettingsSnapshotV3 | ReaderSettingsSnapshotV2 | ReaderSettingsSnapshotV1;
    } catch (error) {
      hilog.warn(0x5244, 'Reader', 'Corrupt reader settings JSON; resetting to defaults: %{private}s',
        error instanceof Error ? error.message : String(error));
      this.state.accepted = fallback; return copyReaderSettingsSnapshot(fallback);
    }
    const normalized = normalizeReaderSettingsSnapshot(decoded);
    this.assertAdmitted(isCurrentOwner);
    this.state.accepted = copyReaderSettingsSnapshot(normalized);
    if (decoded !== null && decoded.version !== 5) {
      try { await this.writeSnapshot(store, normalized); }
      catch (error) {
        hilog.warn(0x5244, 'Reader', 'Failed to persist migrated reader settings snapshot: %{private}s',
          error instanceof Error ? error.message : String(error));
      }
    }
    return copyReaderSettingsSnapshot(normalized);
  }

  private async writeSnapshot(store: ReaderHostPreferencesStore, snapshot: ReaderSettingsSnapshot): Promise<ReaderSettingsSnapshot> {
    if (this.state.acceptedRevision >= Number.MAX_SAFE_INTEGER)
      throw new Error('READER_SETTINGS_REVISION_EXHAUSTED');
    const revision = ++this.state.acceptedRevision;
    this.state.accepted = copyReaderSettingsSnapshot(snapshot);
    await store.put(READER_SETTINGS_SNAPSHOT_KEY, JSON.stringify(snapshot));
    await store.flush();
    this.state.saved = copyReaderSettingsSnapshot(snapshot);
    this.state.savedRevision = revision;
    return copyReaderSettingsSnapshot(snapshot);
  }

  private admitted(isAdmitted?: () => boolean): boolean {
    return ReaderRuntimeOwner.isCurrent(this.runtimeOwner) && isAdmitted?.() !== false;
  }
  private assertAdmitted(isAdmitted?: () => boolean): void {
    if (!this.admitted(isAdmitted)) throw new Error('READER_SETTINGS_OWNER_SUPERSEDED');
  }

  private async ensureStore(): Promise<ReaderHostPreferencesStore> {
    if (this.store !== undefined) {
      return this.store;
    }
    this.store = await openReaderHostPreferences(
      this.runtimeOwner.getUIAbilityContext(),
      READER_SETTINGS_PREFERENCES_NAME,
    );
    return this.store;
  }
}
