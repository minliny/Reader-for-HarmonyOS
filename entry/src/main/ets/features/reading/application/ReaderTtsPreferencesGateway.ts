import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import preferences from '@ohos.data.preferences';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import {
  copyReaderTtsPreferencesSnapshot,
  copyReaderTtsPreferencesPatch,
  mergeReaderTtsPreferencesPatch,
  createDefaultReaderTtsPreferencesSnapshot,
  normalizeReaderTtsPreferencesSnapshot,
  type ReaderTtsPreferencesSnapshot,
  type ReaderTtsPreferencesPatch,
} from '../../../common/tts/ReaderTtsPreferencesState';

const READER_TTS_PREFERENCES_NAME = 'reader_tts_preferences_v1';
const READER_TTS_SNAPSHOT_KEY = 'snapshot';

export type ReaderTtsPreferenceWriteFacts = {
  acceptedRevision: number;
  savedRevision: number;
  pendingReconciliation: boolean;
  accepted: ReaderTtsPreferencesSnapshot | undefined;
  saved: ReaderTtsPreferencesSnapshot | undefined;
};

/** One Preferences-file domain across Runtime owners. A whole snapshot setter
 * is idempotent; unknown flush never warrants compensating to an old snapshot.
 * Core engine/queue and Coordinator playback keep their existing owners. */
class ReaderTtsPreferencesGatewayState {
  readonly writeLane: AsyncSerialLane = new AsyncSerialLane();
  accepted: ReaderTtsPreferencesSnapshot | undefined = undefined;
  saved: ReaderTtsPreferencesSnapshot | undefined = undefined;
  acceptedRevision: number = 0;
  savedRevision: number = 0;
}

export class ReaderTtsPreferencesGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private store: preferences.Preferences | undefined = undefined;
  private static readonly state: ReaderTtsPreferencesGatewayState = new ReaderTtsPreferencesGatewayState();

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) { this.runtimeOwner = runtimeOwner; }

  writeFacts(): ReaderTtsPreferenceWriteFacts {
    return { acceptedRevision: ReaderTtsPreferencesGateway.state.acceptedRevision,
      savedRevision: ReaderTtsPreferencesGateway.state.savedRevision,
      pendingReconciliation: ReaderTtsPreferencesGateway.state.acceptedRevision !== ReaderTtsPreferencesGateway.state.savedRevision,
      accepted: ReaderTtsPreferencesGateway.state.accepted === undefined ? undefined : copyReaderTtsPreferencesSnapshot(ReaderTtsPreferencesGateway.state.accepted),
      saved: ReaderTtsPreferencesGateway.state.saved === undefined ? undefined : copyReaderTtsPreferencesSnapshot(ReaderTtsPreferencesGateway.state.saved) };
  }

  async load(): Promise<ReaderTtsPreferencesSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    // Warm re-entry consumes the accepted choice without waiting for an old
    // unreturned flush. This is current presentation, never a saved receipt.
    if (ReaderTtsPreferencesGateway.state.accepted !== undefined)
      return copyReaderTtsPreferencesSnapshot(ReaderTtsPreferencesGateway.state.accepted);
    return this.withFileAccess(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      if (ReaderTtsPreferencesGateway.state.accepted !== undefined)
        return copyReaderTtsPreferencesSnapshot(ReaderTtsPreferencesGateway.state.accepted);
      return this.readSnapshot(await this.ensureStore());
    });
  }

  async update(snapshot: ReaderTtsPreferencesSnapshot, resetOwned: boolean = false,
    isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const requested = normalizeReaderTtsPreferencesSnapshot(snapshot);
    if (!resetOwned) await ReaderThemeHost.prepareUserChange();
    return this.withFileAccess(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      const store = await this.ensureStore();
      await store.get(READER_TTS_SNAPSHOT_KEY, '');
      this.assertAdmitted(isAdmitted);
      return this.writeSnapshot(store, requested);
    });
  }

  /** Merge accepted fields against the actual full base inside this file's
   * existing lane. An unread or failed base is never replaced by UI defaults. */
  async patch(patch: ReaderTtsPreferencesPatch,
    isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const requested = copyReaderTtsPreferencesPatch(patch);
    // Reset recovery can itself need this file lane, so wait outside it.
    await ReaderThemeHost.prepareUserChange();
    return this.withFileAccess(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      const store = await this.ensureStore();
      const read = await this.readSnapshot(store);
      this.assertAdmitted(isAdmitted);
      const base = ReaderTtsPreferencesGateway.state.accepted ?? read;
      return this.writeSnapshot(store, mergeReaderTtsPreferencesPatch(base, requested));
    });
  }

  private withFileAccess<T>(operation: () => Promise<T>): Promise<T> {
    return ReaderTtsPreferencesGateway.state.writeLane.enqueue(operation);
  }

  private assertAdmitted(isAdmitted?: () => boolean): void {
    if (isAdmitted?.() === false || !ReaderRuntimeOwner.isCurrent(this.runtimeOwner))
      throw new Error('TTS_PREFERENCE_OWNER_SUPERSEDED');
  }

  private async readSnapshot(store: preferences.Preferences): Promise<ReaderTtsPreferencesSnapshot> {
    const raw = (await store.get(READER_TTS_SNAPSHOT_KEY, '')) as string;
    if (raw.length === 0) return createDefaultReaderTtsPreferencesSnapshot();
    try { return normalizeReaderTtsPreferencesSnapshot(JSON.parse(raw) as ReaderTtsPreferencesSnapshot); }
    catch (_) { return createDefaultReaderTtsPreferencesSnapshot(); }
  }

  private async writeSnapshot(store: preferences.Preferences,
    requested: ReaderTtsPreferencesSnapshot): Promise<ReaderTtsPreferencesSnapshot> {
    if (ReaderTtsPreferencesGateway.state.acceptedRevision >= Number.MAX_SAFE_INTEGER)
      throw new Error('TTS_PREFERENCE_REVISION_EXHAUSTED');
    const revision = ++ReaderTtsPreferencesGateway.state.acceptedRevision;
    ReaderTtsPreferencesGateway.state.accepted = copyReaderTtsPreferencesSnapshot(requested);
    // A dispatched put/flush settles independently of presentation retirement.
    await store.put(READER_TTS_SNAPSHOT_KEY, JSON.stringify(requested));
    await store.flush();
    ReaderTtsPreferencesGateway.state.saved = copyReaderTtsPreferencesSnapshot(requested);
    ReaderTtsPreferencesGateway.state.savedRevision = revision;
    return copyReaderTtsPreferencesSnapshot(requested);
  }

  /** A finite retry of the same accepted whole snapshot; no cached-get match
   * clears pendingReconciliation. Only its new actual flush ACK does. */
  async retryAccepted(isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const snapshot = ReaderTtsPreferencesGateway.state.accepted;
    if (snapshot === undefined) return this.load();
    const revision = ReaderTtsPreferencesGateway.state.acceptedRevision;
    return this.update(snapshot, false, (): boolean =>
      revision === ReaderTtsPreferencesGateway.state.acceptedRevision && isAdmitted?.() !== false);
  }

  private async ensureStore(): Promise<preferences.Preferences> {
    if (this.store !== undefined) return this.store;
    const context = this.runtimeOwner.getUIAbilityContext();
    this.store = await preferences.getPreferences(context, readerHostPreferencesName(context.filesDir, READER_TTS_PREFERENCES_NAME));
    return this.store;
  }
}
