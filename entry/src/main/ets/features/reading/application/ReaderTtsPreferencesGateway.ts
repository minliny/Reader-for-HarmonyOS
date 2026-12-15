import type common from '@ohos.app.ability.common';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { registerLibraryActivationCacheReset, registerRuntimeCloseReset } from '../../../common/ReaderLibraryActivationRegistry';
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

interface TtsFileWrites {
  lane: AsyncSerialLane;
  pending: number;
}

/** One Preferences-file domain across Runtime owners. A whole snapshot setter
 * is idempotent; unknown flush never warrants compensating to an old snapshot.
 * Core engine/queue and Coordinator playback keep their existing owners. */
class ReaderTtsPreferencesGatewayState {
  readonly writes: TtsFileWrites;
  owner: ReaderRuntimeOwner | undefined = undefined;
  accepted: ReaderTtsPreferencesSnapshot | undefined = undefined;
  saved: ReaderTtsPreferencesSnapshot | undefined = undefined;
  acceptedRevision: number = 0;
  savedRevision: number = 0;
  epoch: number = 0;
  retired: boolean = false;
  activeInstances: number = 0;
  readonly owners: WeakSet<object> = new WeakSet();
  readonly unregisterCallbacks: Set<() => void> = new Set();

  constructor(writes?: TtsFileWrites) {
    this.writes = writes ?? { lane: new AsyncSerialLane(), pending: 0 };
  }

  invalidate(): void {
    this.epoch += 1;
    this.accepted = undefined;
    this.saved = undefined;
    this.acceptedRevision = 0;
    this.savedRevision = 0;
  }
}

export class ReaderTtsPreferencesGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private readonly storeKey: string;
  private readonly state: ReaderTtsPreferencesGatewayState;
  private store: ReaderHostPreferencesStore | undefined = undefined;
  private disposed: boolean = false;
  private static readonly sharedStates: Map<string, ReaderTtsPreferencesGatewayState> = new Map();
  private static readonly registeredCloseOwners: WeakSet<object> = new WeakSet();

  private static stateKey(context: common.UIAbilityContext | undefined): string {
    const filesDir = context?.filesDir ?? '';
    return `${filesDir}\u0000${readerHostPreferencesName(filesDir, READER_TTS_PREFERENCES_NAME)}`;
  }

  private static canRetireIdleState(state: ReaderTtsPreferencesGatewayState): boolean {
    return state.activeInstances === 0 &&
      state.writes.pending === 0 &&
      state.acceptedRevision === state.savedRevision;
  }

  private static stateForStore(storeKey: string, owner?: ReaderRuntimeOwner): ReaderTtsPreferencesGatewayState {
    let existing = ReaderTtsPreferencesGateway.sharedStates.get(storeKey);
    if (existing === undefined || existing.retired) {
      // A new owner inherits only file ordering, never a retired owner's accepted choice.
      existing = new ReaderTtsPreferencesGatewayState(existing?.writes);
      ReaderTtsPreferencesGateway.sharedStates.set(storeKey, existing);
    }
    if (owner !== undefined) {
      if (existing.owner !== undefined && existing.owner !== owner) existing.invalidate();
      existing.owner = owner;
      if (!existing.owners.has(owner)) {
        existing.owners.add(owner);
        const target = existing;
        const unregister = registerLibraryActivationCacheReset((): void => {
          if (target.owner === owner) ReaderTtsPreferencesGateway.resetStoreState(storeKey, target);
        }, owner);
        existing.unregisterCallbacks.add(unregister);
      }
      if (!ReaderTtsPreferencesGateway.registeredCloseOwners.has(owner)) {
        ReaderTtsPreferencesGateway.registeredCloseOwners.add(owner);
        registerRuntimeCloseReset(owner, (): void => {
          ReaderTtsPreferencesGateway.registeredCloseOwners.delete(owner);
          ReaderTtsPreferencesGateway.clearForContext(owner.getUIAbilityContext(), owner);
        });
      }
    }
    return existing;
  }

  private static resetStoreState(storeKey: string, target?: ReaderTtsPreferencesGatewayState): void {
    const existing = ReaderTtsPreferencesGateway.sharedStates.get(storeKey);
    if (existing === undefined || (target !== undefined && existing !== target)) return;
    existing.invalidate();
    if (ReaderTtsPreferencesGateway.canRetireIdleState(existing)) {
      ReaderTtsPreferencesGateway.retireStoreState(storeKey, existing);
    }
  }

  private static retireStoreState(
    storeKey: string,
    target?: ReaderTtsPreferencesGatewayState,
    expectedOwner?: ReaderRuntimeOwner,
  ): void {
    const existing = ReaderTtsPreferencesGateway.sharedStates.get(storeKey);
    if (existing === undefined || (target !== undefined && existing !== target)) return;
    if (expectedOwner !== undefined && existing.owner !== undefined && existing.owner !== expectedOwner) {
      existing.owners.delete(expectedOwner);
      return;
    }
    existing.invalidate();
    existing.retired = true;
    existing.owner = undefined;
    for (const unregister of Array.from(existing.unregisterCallbacks)) {
      try { unregister(); } catch (_) { /* Unregister failure does not block state teardown. */ }
    }
    existing.unregisterCallbacks.clear();
    // Native put/flush cannot be cancelled. Keep their lane reachable until the last IO settles.
    if (existing.writes.pending === 0) ReaderTtsPreferencesGateway.sharedStates.delete(storeKey);
  }

  static clearForContext(context: common.UIAbilityContext | undefined, owner?: ReaderRuntimeOwner): void {
    if (context === undefined) return;
    const key = ReaderTtsPreferencesGateway.stateKey(context);
    const state = ReaderTtsPreferencesGateway.sharedStates.get(key);
    if (state === undefined) return;
    ReaderTtsPreferencesGateway.retireStoreState(key, state, owner);
  }

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    if (!ReaderRuntimeOwner.isCurrent(runtimeOwner)) throw new Error('TTS_PREFERENCE_OWNER_SUPERSEDED');
    this.runtimeOwner = runtimeOwner;
    const context = runtimeOwner.getUIAbilityContext();
    this.storeKey = ReaderTtsPreferencesGateway.stateKey(context);
    this.state = ReaderTtsPreferencesGateway.stateForStore(this.storeKey, runtimeOwner);
    this.state.activeInstances += 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.store = undefined;
    this.state.activeInstances = Math.max(0, this.state.activeInstances - 1);
    if (ReaderTtsPreferencesGateway.canRetireIdleState(this.state)) {
      ReaderTtsPreferencesGateway.retireStoreState(this.storeKey, this.state);
    }
  }

  writeFacts(): ReaderTtsPreferenceWriteFacts {
    if (this.disposed || this.state.retired || this.state.owner !== this.runtimeOwner) {
      return {
        acceptedRevision: 0,
        savedRevision: 0,
        pendingReconciliation: false,
        accepted: undefined,
        saved: undefined,
      };
    }
    return { acceptedRevision: this.state.acceptedRevision,
      savedRevision: this.state.savedRevision,
      pendingReconciliation: this.state.acceptedRevision !== this.state.savedRevision,
      accepted: this.state.accepted === undefined ? undefined : copyReaderTtsPreferencesSnapshot(this.state.accepted),
      saved: this.state.saved === undefined ? undefined : copyReaderTtsPreferencesSnapshot(this.state.saved) };
  }

  async load(): Promise<ReaderTtsPreferencesSnapshot> {
    const state = this.state;
    const epoch = state.epoch;
    this.assertAdmitted(undefined, state, epoch);
    await ReaderThemeHost.prepareUserChange();
    this.assertAdmitted(undefined, state, epoch);
    // Warm re-entry consumes the accepted choice without waiting for an old
    // unreturned flush. This is current presentation, never a saved receipt.
    if (state.accepted !== undefined)
      return copyReaderTtsPreferencesSnapshot(state.accepted);
    return state.writes.lane.enqueue(async (): Promise<ReaderTtsPreferencesSnapshot> => {
      this.assertAdmitted(undefined, state, epoch);
      if (state.accepted !== undefined)
        return copyReaderTtsPreferencesSnapshot(state.accepted);
      const snapshot = await this.readSnapshot(await this.ensureStore(state, epoch));
      this.assertAdmitted(undefined, state, epoch);
      return snapshot;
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
    const state = this.state;
    const epoch = state.epoch;
    this.assertAdmitted(isAdmitted, state, epoch);
    state.writes.pending += 1;
    try {
      // Reset may acquire the same native file lane.
      if (!resetOwned) {
        await ReaderThemeHost.prepareUserChange();
        this.assertAdmitted(isAdmitted, state, epoch);
      }
      return await state.writes.lane.enqueue(async (): Promise<ReaderTtsPreferencesSnapshot> => {
        this.assertAdmitted(isAdmitted, state, epoch);
        const store = await this.ensureStore(state, epoch);
        this.assertAdmitted(isAdmitted, state, epoch);
        const base = await this.readSnapshot(store);
        this.assertAdmitted(isAdmitted, state, epoch);
        return this.writeSnapshot(store, resolve(base), state, epoch);
      });
    } finally {
      state.writes.pending -= 1;
      const bound = ReaderTtsPreferencesGateway.sharedStates.get(this.storeKey);
      if (bound !== undefined && bound.writes === state.writes && bound.writes.pending === 0 &&
        (bound.retired || ReaderTtsPreferencesGateway.canRetireIdleState(bound))) {
        ReaderTtsPreferencesGateway.retireStoreState(this.storeKey, bound);
      }
    }
  }

  private assertAdmitted(
    isAdmitted?: () => boolean,
    state: ReaderTtsPreferencesGatewayState = this.state,
    epoch: number = state.epoch,
  ): void {
    if (this.disposed || state.retired || state.owner !== this.runtimeOwner || state.epoch !== epoch ||
      isAdmitted?.() === false || !ReaderRuntimeOwner.isCurrent(this.runtimeOwner)) {
      throw new Error('TTS_PREFERENCE_OWNER_SUPERSEDED');
    }
  }

  private async readSnapshot(store: ReaderHostPreferencesStore): Promise<ReaderTtsPreferencesSnapshot> {
    const raw = (await store.get(READER_TTS_SNAPSHOT_KEY, '')) as string;
    if (raw.length === 0) return createDefaultReaderTtsPreferencesSnapshot();
    try { return normalizeReaderTtsPreferencesSnapshot(JSON.parse(raw) as ReaderTtsPreferencesSnapshot); }
    catch (_) { return createDefaultReaderTtsPreferencesSnapshot(); }
  }

  private async writeSnapshot(store: ReaderHostPreferencesStore,
    requested: ReaderTtsPreferencesSnapshot, state: ReaderTtsPreferencesGatewayState,
    epoch: number): Promise<ReaderTtsPreferencesSnapshot> {
    if (state.acceptedRevision >= Number.MAX_SAFE_INTEGER)
      throw new Error('TTS_PREFERENCE_REVISION_EXHAUSTED');
    const revision = ++state.acceptedRevision;
    state.accepted = copyReaderTtsPreferencesSnapshot(requested);
    // A dispatched put/flush settles independently of presentation retirement.
    await store.put(READER_TTS_SNAPSHOT_KEY, JSON.stringify(requested));
    await store.flush();
    if (!state.retired && state.epoch === epoch && revision > state.savedRevision) {
      state.saved = copyReaderTtsPreferencesSnapshot(requested);
      state.savedRevision = revision;
    }
    if (this.disposed || state.retired || state.epoch !== epoch) {
      throw new Error('TTS_PREFERENCE_OWNER_SUPERSEDED');
    }
    return copyReaderTtsPreferencesSnapshot(requested);
  }

  /** A finite retry of the same accepted whole snapshot; no cached-get match
   * clears pendingReconciliation. Only its new actual flush ACK does. */
  async retryAccepted(isAdmitted?: () => boolean): Promise<ReaderTtsPreferencesSnapshot> {
    const state = this.state;
    const epoch = state.epoch;
    this.assertAdmitted(isAdmitted, state, epoch);
    const snapshot = state.accepted;
    if (snapshot === undefined) return this.load();
    const revision = state.acceptedRevision;
    return this.update(snapshot, false, (): boolean =>
      !this.disposed && !state.retired && state.epoch === epoch &&
      revision === state.acceptedRevision && isAdmitted?.() !== false);
  }

  private async ensureStore(state: ReaderTtsPreferencesGatewayState, epoch: number): Promise<ReaderHostPreferencesStore> {
    if (this.store !== undefined) return this.store;
    const store = await openReaderHostPreferences(this.runtimeOwner.getUIAbilityContext(), READER_TTS_PREFERENCES_NAME);
    this.assertAdmitted(undefined, state, epoch);
    this.store = store;
    return store;
  }
}
