import type common from '@ohos.app.ability.common';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { registerRuntimeCloseReset } from '../../../common/ReaderLibraryActivationRegistry';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from '../../../app/ReaderHostPreferences';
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
  owner: ReaderRuntimeOwner | undefined = undefined;
  accepted: ReaderTtsPreferencesSnapshot | undefined = undefined;
  saved: ReaderTtsPreferencesSnapshot | undefined = undefined;
  acceptedRevision: number = 0;
  savedRevision: number = 0;
}

export class ReaderTtsPreferencesGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly state: ReaderTtsPreferencesGatewayState;
  private store: ReaderHostPreferencesStore | undefined = undefined;
  private static readonly sharedStates: Map<string, ReaderTtsPreferencesGatewayState> = new Map();
  private static readonly registeredOwners: WeakSet<object> = new WeakSet();

  private static stateKey(context: common.UIAbilityContext | undefined): string {
    const filesDir = context?.filesDir ?? '';
    return `${filesDir}\u0000${readerHostPreferencesName(filesDir, READER_TTS_PREFERENCES_NAME)}`;
  }

  private static stateForContext(context: common.UIAbilityContext | undefined): ReaderTtsPreferencesGatewayState {
    const key = ReaderTtsPreferencesGateway.stateKey(context);
    let existing = ReaderTtsPreferencesGateway.sharedStates.get(key);
    if (existing === undefined) {
      existing = new ReaderTtsPreferencesGatewayState();
      ReaderTtsPreferencesGateway.sharedStates.set(key, existing);
    }
    return existing;
  }

  static clearForContext(context: common.UIAbilityContext | undefined, owner?: ReaderRuntimeOwner): void {
    if (context === undefined) return;
    const key = ReaderTtsPreferencesGateway.stateKey(context);
    const state = ReaderTtsPreferencesGateway.sharedStates.get(key);
    if (state === undefined) return;
    if (owner !== undefined && state.owner !== undefined && state.owner !== owner) return;
    state.owner = undefined;
    state.accepted = undefined;
    state.saved = undefined;
    state.acceptedRevision = 0;
    state.savedRevision = 0;
    ReaderTtsPreferencesGateway.sharedStates.delete(key);
  }

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtimeOwner = runtimeOwner;
    const context = runtimeOwner.getUIAbilityContext();
    this.state = ReaderTtsPreferencesGateway.stateForContext(context);
    this.state.owner = runtimeOwner;
    if (!ReaderTtsPreferencesGateway.registeredOwners.has(runtimeOwner)) {
      ReaderTtsPreferencesGateway.registeredOwners.add(runtimeOwner);
      registerRuntimeCloseReset(runtimeOwner, (): void => {
        ReaderTtsPreferencesGateway.clearForContext(runtimeOwner.getUIAbilityContext(), runtimeOwner);
      });
    }
  }

  writeFacts(): ReaderTtsPreferenceWriteFacts {
    return { acceptedRevision: this.state.acceptedRevision,
      savedRevision: this.state.savedRevision,
      pendingReconciliation: this.state.acceptedRevision !== this.state.savedRevision,
      accepted: this.state.accepted === undefined ? undefined : copyReaderTtsPreferencesSnapshot(this.state.accepted),
      saved: this.state.saved === undefined ? undefined : copyReaderTtsPreferencesSnapshot(this.state.saved) };
  }

  async load(): Promise<ReaderTtsPreferencesSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    // Warm re-entry consumes the accepted choice without waiting for an old
    // unreturned flush. This is current presentation, never a saved receipt.
    if (this.state.accepted !== undefined)
      return copyReaderTtsPreferencesSnapshot(this.state.accepted);
    return this.state.writeLane.enqueue(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      if (this.state.accepted !== undefined)
        return copyReaderTtsPreferencesSnapshot(this.state.accepted);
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
      mergeReaderTtsPreferencesPatch(this.state.accepted ?? base, requested), isAdmitted);
  }

  private async mutate(resolve: (base: ReaderTtsPreferencesSnapshot) => ReaderTtsPreferencesSnapshot,
    isAdmitted?: () => boolean, resetOwned: boolean = false): Promise<ReaderTtsPreferencesSnapshot> {
    // Reset may acquire the same native file lane.
    if (!resetOwned) await ReaderThemeHost.prepareUserChange();
    return this.state.writeLane.enqueue(async (): Promise<ReaderTtsPreferencesSnapshot> => {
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

  private async readSnapshot(store: ReaderHostPreferencesStore): Promise<ReaderTtsPreferencesSnapshot> {
    const raw = (await store.get(READER_TTS_SNAPSHOT_KEY, '')) as string;
    if (raw.length === 0) return createDefaultReaderTtsPreferencesSnapshot();
    try { return normalizeReaderTtsPreferencesSnapshot(JSON.parse(raw) as ReaderTtsPreferencesSnapshot); }
    catch (_) { return createDefaultReaderTtsPreferencesSnapshot(); }
  }

  private async writeSnapshot(store: ReaderHostPreferencesStore,
    requested: ReaderTtsPreferencesSnapshot): Promise<ReaderTtsPreferencesSnapshot> {
    if (this.state.acceptedRevision >= Number.MAX_SAFE_INTEGER)
      throw new Error('TTS_PREFERENCE_REVISION_EXHAUSTED');
    const revision = ++this.state.acceptedRevision;
    this.state.accepted = copyReaderTtsPreferencesSnapshot(requested);
    // A dispatched put/flush settles independently of presentation retirement.
    await store.put(READER_TTS_SNAPSHOT_KEY, JSON.stringify(requested));
    await store.flush();
    this.state.saved = copyReaderTtsPreferencesSnapshot(requested);
    this.state.savedRevision = revision;
    return copyReaderTtsPreferencesSnapshot(requested);
  }

  /** A finite retry of the same accepted whole snapshot; no cached-get match
   * clears pendingReconciliation. Only its new actual flush ACK does. */
  async retryAccepted(isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const snapshot = this.state.accepted;
    if (snapshot === undefined) return this.load();
    const revision = this.state.acceptedRevision;
    return this.update(snapshot, false, (): boolean =>
      revision === this.state.acceptedRevision && isAdmitted?.() !== false);
  }

  private async ensureStore(): Promise<ReaderHostPreferencesStore> {
    if (this.store !== undefined) return this.store;
    this.store = await openReaderHostPreferences(this.runtimeOwner.getUIAbilityContext(), READER_TTS_PREFERENCES_NAME);
    return this.store;
  }
}
