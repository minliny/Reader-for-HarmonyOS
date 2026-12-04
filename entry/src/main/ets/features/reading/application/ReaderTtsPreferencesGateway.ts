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

const ttsPreferencesFile = new ReaderTtsPreferencesGatewayState();

export class ReaderTtsPreferencesGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private store: preferences.Preferences | undefined = undefined;


  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) { this.runtimeOwner = runtimeOwner; }

  writeFacts(): ReaderTtsPreferenceWriteFacts {
    return { acceptedRevision: ttsPreferencesFile.acceptedRevision,
      savedRevision: ttsPreferencesFile.savedRevision,
      pendingReconciliation: ttsPreferencesFile.acceptedRevision !== ttsPreferencesFile.savedRevision,
      accepted: ttsPreferencesFile.accepted === undefined ? undefined : copyReaderTtsPreferencesSnapshot(ttsPreferencesFile.accepted),
      saved: ttsPreferencesFile.saved === undefined ? undefined : copyReaderTtsPreferencesSnapshot(ttsPreferencesFile.saved) };
  }

  async load(): Promise<ReaderTtsPreferencesSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    // Warm re-entry consumes the accepted choice without waiting for an old
    // unreturned flush. This is current presentation, never a saved receipt.
    if (ttsPreferencesFile.accepted !== undefined)
      return copyReaderTtsPreferencesSnapshot(ttsPreferencesFile.accepted);
    return ttsPreferencesFile.writeLane.enqueue(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      if (ttsPreferencesFile.accepted !== undefined)
        return copyReaderTtsPreferencesSnapshot(ttsPreferencesFile.accepted);
      return this.readSnapshot(await this.ensureStore());
    });
  }

  update(snapshot: ReaderTtsPreferencesSnapshot, resetOwned: boolean = false,
    isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const requested = normalizeReaderTtsPreferencesSnapshot(snapshot);
    return this.mutate((): ReaderTtsPreferencesSnapshot => requested, isAdmitted, resetOwned);
  }

  patch(patch: ReaderTtsPreferencesPatch, isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const requested = copyReaderTtsPreferencesPatch(patch);
    return this.mutate((base: ReaderTtsPreferencesSnapshot): ReaderTtsPreferencesSnapshot =>
      mergeReaderTtsPreferencesPatch(ttsPreferencesFile.accepted ?? base, requested), isAdmitted);
  }

  private async mutate(resolve: (base: ReaderTtsPreferencesSnapshot) => ReaderTtsPreferencesSnapshot,
    isAdmitted?: () => boolean, resetOwned: boolean = false): Promise<ReaderTtsPreferencesSnapshot> {
    // Reset may acquire the same native file lane.
    if (!resetOwned) await ReaderThemeHost.prepareUserChange();
    return ttsPreferencesFile.writeLane.enqueue(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      const store = await this.ensureStore();
      const base = await this.readSnapshot(store);
      this.assertAdmitted(isAdmitted);
      return this.writeSnapshot(store, resolve(base));
    });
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
    if (ttsPreferencesFile.acceptedRevision >= Number.MAX_SAFE_INTEGER)
      throw new Error('TTS_PREFERENCE_REVISION_EXHAUSTED');
    const revision = ++ttsPreferencesFile.acceptedRevision;
    ttsPreferencesFile.accepted = copyReaderTtsPreferencesSnapshot(requested);
    // A dispatched put/flush settles independently of presentation retirement.
    await store.put(READER_TTS_SNAPSHOT_KEY, JSON.stringify(requested));
    await store.flush();
    ttsPreferencesFile.saved = copyReaderTtsPreferencesSnapshot(requested);
    ttsPreferencesFile.savedRevision = revision;
    return copyReaderTtsPreferencesSnapshot(requested);
  }

  /** A finite retry of the same accepted whole snapshot; no cached-get match
   * clears pendingReconciliation. Only its new actual flush ACK does. */
  async retryAccepted(isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const snapshot = ttsPreferencesFile.accepted;
    if (snapshot === undefined) return this.load();
    const revision = ttsPreferencesFile.acceptedRevision;
    return this.update(snapshot, false, (): boolean =>
      revision === ttsPreferencesFile.acceptedRevision && isAdmitted?.() !== false);
  }

  private async ensureStore(): Promise<preferences.Preferences> {
    if (this.store !== undefined) return this.store;
    const context = this.runtimeOwner.getUIAbilityContext();
    this.store = await preferences.getPreferences(context, readerHostPreferencesName(context.filesDir, READER_TTS_PREFERENCES_NAME));
    return this.store;
  }
}
