import fileIo from '@ohos.file.fs';
import type { common } from '@kit.AbilityKit';
import type { JsonObject } from '@reader/core-harmony';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { registerLibraryActivationCacheReset, registerRuntimeCloseReset } from '../../../common/ReaderLibraryActivationRegistry';
import { readerHostFilesDirectory, readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { openReaderHostPreferences, type ReaderHostPreferencesStore } from '../../../app/ReaderHostPreferences';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitConfirmationKind, type OperationFacts } from '../../../app/ReaderOperationFacts';
import type { PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { formatDownloadStorageBytes } from '../../downloads/application/DownloadCore';
import { CacheClearOperationIntentStore, ReadingOperationPendingError } from '../../reading/application/ReadingLegacyOperationDrain';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';

export interface SettingsSnapshot {
  autoCheckUpdate: boolean;
  tapBottomScrollTop: boolean;
  reduceMotion: boolean;
  developerMode: boolean;
  wideNavigationRail: boolean;
}
export type GeneralSettingsKey = 'autoCheckUpdate' | 'tapBottomScrollTop' | 'reduceMotion' |
  'developerMode' | 'wideNavigationRail';
export interface SettingsOperationProjection {
  action: string;
  receipt?: PersistedReceiptProjection<SettingsSnapshot>;
  readFacts?: OperationFacts<SettingsSnapshot>;
  canRetryAccepted?: boolean;
}
export function createDefaultSettingsSnapshot(): SettingsSnapshot {
  return { autoCheckUpdate: true, tapBottomScrollTop: true, reduceMotion: false, developerMode: false, wideNavigationRail: false };
}
export function settingsAfterToggle(source: SettingsSnapshot, key: GeneralSettingsKey, value: boolean): SettingsSnapshot {
  return { autoCheckUpdate: key === 'autoCheckUpdate' ? value : source.autoCheckUpdate,
    tapBottomScrollTop: key === 'tapBottomScrollTop' ? value : source.tapBottomScrollTop,
    reduceMotion: key === 'reduceMotion' ? value : source.reduceMotion,
    developerMode: key === 'developerMode' ? value : source.developerMode,
    wideNavigationRail: key === 'wideNavigationRail' ? value : source.wideNavigationRail };
}

export const RESTORE_DEFAULTS_STEPS = [
  'general',
  'readerSettings',
  'ttsPreferences',
  'bookshelfViewMode',
  'themeAppearance',
  'navigationAppearance',
  'controlPlacement',
  'smartGesture',
  'ttsPrivacy',
] as const;
export type RestoreDefaultsStepId = typeof RESTORE_DEFAULTS_STEPS[number];
export interface RestoreDefaultsCursorState {
  version: 1;
  completedSteps: RestoreDefaultsStepId[];
}

export interface RestoreDefaultsSteps {
  general: () => Promise<void>;
  readerSettings: () => Promise<void>;
  ttsPreferences: () => Promise<void>;
  bookshelfViewMode: () => Promise<void>;
  themeAppearance: () => Promise<void>;
  navigationAppearance: () => Promise<void>;
  controlPlacement: () => Promise<void>;
  smartGesture: () => Promise<void>;
  ttsPrivacy: () => Promise<void>;
}

export interface RestoreDefaultsRunOutcome {
  completed: RestoreDefaultsStepId[];
  failedStep?: RestoreDefaultsStepId;
  error?: Error;
}

export function runRestoreDefaultsStep(steps: RestoreDefaultsSteps, step: RestoreDefaultsStepId): Promise<void> {
  switch (step) {
    case 'general': return steps.general();
    case 'readerSettings': return steps.readerSettings();
    case 'ttsPreferences': return steps.ttsPreferences();
    case 'bookshelfViewMode': return steps.bookshelfViewMode();
    case 'themeAppearance': return steps.themeAppearance();
    case 'navigationAppearance': return steps.navigationAppearance();
    case 'controlPlacement': return steps.controlPlacement();
    case 'smartGesture': return steps.smartGesture();
    case 'ttsPrivacy': return steps.ttsPrivacy();
  }
}

/** Durable idempotent cursor for multi-store "restore defaults" so interrupted resets resume cleanly. */
export class SettingsRestoreDefaultsCursor {
  private readonly context?: { filesDir?: string };
  private readonly filesDir?: string;
  constructor(context?: { filesDir?: string }) {
    this.context = context;
    this.filesDir = context?.filesDir;
  }

  private hostDir(): string | undefined {
    return typeof this.filesDir === 'string' && this.filesDir.length > 0 ? readerHostFilesDirectory(this.filesDir) : undefined;
  }
  private path(): string | undefined {
    const dir = this.hostDir();
    return dir === undefined ? undefined : `${dir}/reader-restore-defaults-v1.json`;
  }

  private async readCursorFile(): Promise<RestoreDefaultsCursorState | undefined> {
    const target = this.path();
    if (target === undefined) return undefined;
    let raw: string;
    try { raw = await fileIo.readText(target); }
    catch (error) { if ((error as { code?: number }).code === 13900002) return undefined; throw error; }
    if (raw.trim().length === 0) return undefined;
    try {
      const parsed = JSON.parse(raw) as { version?: unknown; completedSteps?: unknown };
      if (parsed?.version !== 1 || !Array.isArray(parsed.completedSteps)) return { version: 1, completedSteps: [] };
      const valid = parsed.completedSteps.filter((step: unknown): step is RestoreDefaultsStepId =>
        typeof step === 'string' && (RESTORE_DEFAULTS_STEPS as readonly string[]).includes(step));
      return { version: 1, completedSteps: Array.from(new Set(valid)) };
    } catch (_) {
      // Corrupt cursor still triggers safe idempotent re-execution from step 0.
      return { version: 1, completedSteps: [] };
    }
  }

  async read(): Promise<RestoreDefaultsCursorState | undefined> {
    return this.readCursorFile();
  }

  async begin(fresh: boolean = false): Promise<RestoreDefaultsCursorState> {
    if (!fresh) {
      const existing = await this.readCursorFile();
      if (existing !== undefined) return existing;
    }
    const initial: RestoreDefaultsCursorState = { version: 1, completedSteps: [] };
    await this.write(initial);
    return initial;
  }

  async markCompleted(state: RestoreDefaultsCursorState, step: RestoreDefaultsStepId): Promise<RestoreDefaultsCursorState> {
    const completedSteps = state.completedSteps.includes(step)
      ? state.completedSteps.slice()
      : [...state.completedSteps, step];
    const next: RestoreDefaultsCursorState = { version: 1, completedSteps };
    await this.write(next);
    return next;
  }

  async clear(): Promise<void> {
    const target = this.path();
    const dir = this.hostDir();
    if (target !== undefined && dir !== undefined) {
      await replaceReaderAtomicSnapshot(target, dir, '');
    }
  }

  async runSteps(
    steps: RestoreDefaultsSteps,
    current: () => boolean,
    beforeClear?: () => Promise<void> | void,
    fresh: boolean = false,
  ): Promise<RestoreDefaultsRunOutcome> {
    let state = await this.begin(fresh);
    for (const step of RESTORE_DEFAULTS_STEPS) {
      if (state.completedSteps.includes(step)) continue;
      if (!current()) return { completed: state.completedSteps, failedStep: step, error: new Error('设置宿主已切换') };
      try {
        await runRestoreDefaultsStep(steps, step);
      } catch (error) {
        return {
          completed: state.completedSteps,
          failedStep: step,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
      state = await this.markCompleted(state, step);
    }
    if (!current()) {
      return { completed: state.completedSteps, error: new Error('设置宿主已切换') };
    }
    try {
      await beforeClear?.();
    } catch (error) {
      return {
        completed: state.completedSteps,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
    await this.clear();
    return { completed: state.completedSteps };
  }

  private async write(state: RestoreDefaultsCursorState): Promise<void> {
    const target = this.path();
    const dir = this.hostDir();
    if (target === undefined || dir === undefined) return;
    await replaceReaderAtomicSnapshot(target, dir, JSON.stringify(state));
  }
}

const restoreDefaultsRecoverySingleFlight = new WeakMap<ReaderRuntimeOwner, Promise<boolean>>();

/** Coalesces concurrent startup/barrier configuration-reset recovery probes without affecting explicit user resets. */
export async function runRestoreDefaultsRecoverySingleFlight(
  owner: ReaderRuntimeOwner,
  work: () => Promise<boolean>,
): Promise<boolean> {
  const existing = restoreDefaultsRecoverySingleFlight.get(owner);
  if (existing !== undefined) return existing;
  const run = work().finally((): void => {
    if (restoreDefaultsRecoverySingleFlight.get(owner) === run) {
      restoreDefaultsRecoverySingleFlight.delete(owner);
    }
  });
  restoreDefaultsRecoverySingleFlight.set(owner, run);
  return run;
}

/** Lets an explicit user reset settle any in-flight startup recovery probe before executing unconditionally. */
export async function awaitPendingRestoreDefaultsRecovery(owner: ReaderRuntimeOwner): Promise<void> {
  const existing = restoreDefaultsRecoverySingleFlight.get(owner);
  if (existing !== undefined) {
    try { await existing; } catch (_) { /* Caller proceeds to run the user's explicit reset or retry cleanly. */ }
  }
}

class SettingsWriteState {
  accepted: SettingsSnapshot | undefined;
  pendingSnapshot: SettingsSnapshot | undefined;
  revision: number = 0;
  saved: number = 0;
  epoch: number = 0;
  retired: boolean = false;
  activeInstances: number = 0;
  readonly lane: AsyncSerialLane = new AsyncSerialLane();
  readonly listeners: Set<(snapshot: SettingsSnapshot) => void> = new Set();
  readonly owners: WeakSet<object> = new WeakSet();
  readonly unregisterCallbacks: Set<() => void> = new Set();
}

/** The existing scoped Host preferences store is authoritative for platform choices. */
export class SettingsGateway {
  private static readonly sharedStates: Map<string, SettingsWriteState> = new Map();
  private static stateForStore(storeKey: string, owner?: ReaderRuntimeOwner): SettingsWriteState {
    let existing = SettingsGateway.sharedStates.get(storeKey);
    if (existing === undefined) {
      existing = new SettingsWriteState();
      SettingsGateway.sharedStates.set(storeKey, existing);
    }
    if (owner !== undefined && !existing.owners.has(owner)) {
      existing.owners.add(owner);
      const target = existing;
      const unregister = registerLibraryActivationCacheReset((): void => {
        SettingsGateway.resetStoreState(storeKey, target);
      }, owner);
      existing.unregisterCallbacks.add(unregister);
      registerRuntimeCloseReset(owner, (): void => {
        SettingsGateway.retireStoreState(storeKey, target);
      });
    }
    return existing;
  }
  private static resetStoreState(storeKey: string, target?: SettingsWriteState): void {
    const existing = SettingsGateway.sharedStates.get(storeKey);
    if (existing === undefined || (target !== undefined && existing !== target)) return;
    existing.epoch += 1;
    existing.accepted = undefined;
    existing.pendingSnapshot = undefined;
    existing.revision = 0;
    existing.saved = 0;
    if (existing.listeners.size === 0 && existing.activeInstances <= 0) {
      SettingsGateway.retireStoreState(storeKey, existing);
    }
  }
  private static retireStoreState(storeKey: string, target?: SettingsWriteState): void {
    const existing = SettingsGateway.sharedStates.get(storeKey);
    if (existing === undefined || (target !== undefined && existing !== target)) return;
    existing.epoch += 1;
    existing.retired = true;
    existing.accepted = undefined;
    existing.pendingSnapshot = undefined;
    existing.revision = 0;
    existing.saved = 0;
    existing.listeners.clear();
    for (const unregister of Array.from(existing.unregisterCallbacks)) {
      try { unregister(); } catch (_) { /* Unregister failure does not block state teardown. */ }
    }
    existing.unregisterCallbacks.clear();
    SettingsGateway.sharedStates.delete(storeKey);
  }
  private static storeKeyForContext(context: common.UIAbilityContext): string {
    const filesDir = context.filesDir ?? '';
    return `${filesDir}\u0000${readerHostPreferencesName(filesDir, 'reader_settings_v1')}`;
  }
  static clearForContext(context: common.UIAbilityContext | undefined): void {
    if (context === undefined) return;
    SettingsGateway.retireStoreState(SettingsGateway.storeKeyForContext(context));
  }
  private get lane(): AsyncSerialLane { return this.state.lane; }
  private get listeners(): Set<(snapshot: SettingsSnapshot) => void> { return this.state.listeners; }
  private readonly storeKey: string;
  private readonly state: SettingsWriteState;
  private readonly context: common.UIAbilityContext;
  private readonly ownListeners: Set<(snapshot: SettingsSnapshot) => void> = new Set();
  private disposed: boolean = false;
  constructor(context: common.UIAbilityContext, owner?: ReaderRuntimeOwner) {
    this.context = context;
    this.storeKey = SettingsGateway.storeKeyForContext(context);
    this.state = SettingsGateway.stateForStore(this.storeKey, owner);
    this.state.activeInstances += 1;
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const listener of Array.from(this.ownListeners)) {
      this.state.listeners.delete(listener);
    }
    this.ownListeners.clear();
    this.state.activeInstances = Math.max(0, this.state.activeInstances - 1);
    if (this.state.activeInstances === 0 && this.state.listeners.size === 0) {
      SettingsGateway.retireStoreState(this.storeKey, this.state);
    }
  }
  current(): SettingsSnapshot | undefined {
    return this.disposed || this.state.retired ? undefined : this.state.accepted;
  }
  pending(): boolean {
    return !this.disposed && !this.state.retired && this.state.revision !== this.state.saved;
  }
  subscribe(listener: (snapshot: SettingsSnapshot) => void): () => void {
    if (this.disposed || this.state.retired) return (): void => {};
    this.listeners.add(listener);
    this.ownListeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
      this.ownListeners.delete(listener);
    };
  }
  async load(current: () => boolean = (): boolean => true): Promise<SettingsSnapshot> {
    const state = this.state;
    const epoch = state.epoch;
    this.admitState(current, state, epoch);
    await ReaderThemeHost.prepareUserChange();
    this.admitState(current, state, epoch);
    const revision = state.revision;
    const snapshot = await this.read(await this.store());
    this.admitState(current, state, epoch);
    if (state.revision !== revision) {
      if (this.pending()) return state.pendingSnapshot ?? state.accepted ?? snapshot;
      if (state.accepted !== undefined) return state.accepted;
    }
    if (this.pending()) return snapshot;
    state.accepted = snapshot;
    this.publish(snapshot, state, epoch);
    return snapshot;
  }
  async set(key: GeneralSettingsKey, value: boolean, current: () => boolean, evidence: ReaderWriteEvidence): Promise<SettingsSnapshot> {
    const state = this.state;
    const epoch = state.epoch;
    this.admitState(current, state, epoch);
    await ReaderThemeHost.prepareUserChange();
    this.admitState(current, state, epoch);
    return this.lane.enqueue(async (): Promise<SettingsSnapshot> => {
      this.admitState(current, state, epoch);
      const store = await this.store();
      this.admitState(current, state, epoch);
      const previous = this.pending()
        ? (state.pendingSnapshot ?? state.accepted ?? await this.read(store))
        : await this.read(store);
      return this.save(store, settingsAfterToggle(previous, key, value), current, evidence, epoch);
    });
  }
  reset(current: () => boolean): Promise<SettingsSnapshot> {
    const state = this.state;
    const epoch = state.epoch;
    return this.lane.enqueue(async (): Promise<SettingsSnapshot> => {
      this.admitState(current, state, epoch);
      return this.save(await this.store(), createDefaultSettingsSnapshot(), current, undefined, epoch);
    });
  }
  async retry(current: () => boolean, evidence: ReaderWriteEvidence): Promise<SettingsSnapshot> {
    const state = this.state;
    const epoch = state.epoch;
    const pending = state.pendingSnapshot;
    const revision = state.revision;
    if (this.disposed || state.retired || !this.pending() || pending === undefined) throw new Error('没有待确认的设置');
    await ReaderThemeHost.prepareUserChange();
    this.admitState(current, state, epoch);
    return this.lane.enqueue(async (): Promise<SettingsSnapshot> =>
      this.save(await this.store(), pending,
        (): boolean => current() && !this.disposed && !state.retired && state.epoch === epoch && revision === state.revision,
        evidence, epoch));
  }
  private async save(store: ReaderHostPreferencesStore, snapshot: SettingsSnapshot, current: () => boolean,
    evidence?: ReaderWriteEvidence, expectedEpoch?: number): Promise<SettingsSnapshot> {
    const state = this.state;
    const epoch = expectedEpoch ?? state.epoch;
    this.admitState(current, state, epoch);
    if (state.revision >= Number.MAX_SAFE_INTEGER) throw new Error('设置版本已耗尽');
    const revision = ++state.revision;
    state.pendingSnapshot = snapshot;
    evidence?.dispatched();
    await store.put('autoCheckUpdate', snapshot.autoCheckUpdate);
    await store.put('tapBottomScrollTop', snapshot.tapBottomScrollTop);
    await store.put('reduceMotion', snapshot.reduceMotion);
    await store.put('developerMode', snapshot.developerMode);
    await store.put('wideNavigationRail', snapshot.wideNavigationRail);
    await store.flush();
    if (this.disposed || state.retired || state.epoch !== epoch) throw new Error('设置入口已关闭');
    state.saved = revision;
    state.accepted = snapshot;
    state.pendingSnapshot = undefined;
    evidence?.confirmed();
    this.publish(snapshot, state, epoch);
    return snapshot;
  }
  private async read(store: ReaderHostPreferencesStore): Promise<SettingsSnapshot> {
    return { autoCheckUpdate: await this.readBoolean(store, 'autoCheckUpdate', true),
      tapBottomScrollTop: await this.readBoolean(store, 'tapBottomScrollTop', true),
      reduceMotion: await this.readBoolean(store, 'reduceMotion', false),
      developerMode: await this.readBoolean(store, 'developerMode', false),
      wideNavigationRail: await this.readBoolean(store, 'wideNavigationRail', false) };
  }
  private async readBoolean(store: ReaderHostPreferencesStore, key: GeneralSettingsKey, fallback: boolean): Promise<boolean> {
    const value = await store.get(key, fallback);
    if (typeof value !== 'boolean') throw new Error('设置数据格式异常');
    return value;
  }
  private publish(snapshot: SettingsSnapshot, state: SettingsWriteState, epoch: number): void {
    if (this.disposed || state.retired || state.epoch !== epoch) return;
    for (const listener of Array.from(state.listeners)) {
      if (this.disposed || state.retired || state.epoch !== epoch) break;
      if (!state.listeners.has(listener)) continue;
      try { listener(snapshot); } catch (_) { /* Listener failure does not change a flush result. */ }
    }
  }
  private store(): Promise<ReaderHostPreferencesStore> {
    return openReaderHostPreferences(this.context, 'reader_settings_v1');
  }
  private admitState(current: () => boolean, state: SettingsWriteState, epoch: number): void {
    if (this.disposed || state.retired || state.epoch !== epoch || !current()) {
      throw new Error('设置入口已关闭');
    }
  }
}

interface SettingsCacheClearReport {
  scope: 'cache' | 'text';
  removedContentBytes: number;
  deletedBytes?: number;
  deletedFiles?: number;
  cleanupError?: string;
}
export interface SettingsCacheCleanupSnapshot {
  busy: boolean;
  confirmation?: CommitConfirmationKind;
  canContinueOriginal?: boolean;
  operation: OperationFacts<SettingsCacheClearReport>;
}
class CleanupOutcome extends Error {
  readonly confirmation: CommitConfirmationKind;
  readonly canContinueOriginal: boolean;
  constructor(message: string, confirmation: CommitConfirmationKind, canContinueOriginal: boolean = false) {
    super(message);
    this.confirmation = confirmation;
    this.canContinueOriginal = canContinueOriginal;
  }
}

/** Reuses the Runtime storage owner and reads back any old cleanup receipt. */
export class SettingsCacheCleanup {
  private static readonly owners: WeakMap<ReaderRuntimeOwner, SettingsCacheCleanup> = new WeakMap();
  static use(owner: ReaderRuntimeOwner): SettingsCacheCleanup {
    const existing = SettingsCacheCleanup.owners.get(owner);
    if (existing !== undefined) return existing;
    const cache = new SettingsCacheCleanup(owner);
    SettingsCacheCleanup.owners.set(owner, cache);
    return cache;
  }
  private readonly owner: ReaderRuntimeOwner;
  private readonly legacy: CacheClearOperationIntentStore;
  private active: Promise<SettingsCacheCleanupSnapshot> | undefined;
  snapshot: SettingsCacheCleanupSnapshot = { busy: false, operation: projectOperationFacts({ phase: 'idle' }) };
  private constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.legacy = new CacheClearOperationIntentStore(owner);
  }
  run(clear: boolean, current: () => boolean, changed: (snapshot: SettingsCacheCleanupSnapshot) => void,
    continuing: boolean = false): Promise<SettingsCacheCleanupSnapshot> {
    if (this.active !== undefined) return this.active;
    if (!current()) return Promise.resolve(this.snapshot);
    if (continuing && !this.snapshot.canContinueOriginal) return Promise.resolve(this.snapshot);
    const previous = this.snapshot;
    const generation = previous.operation.generation + 1;
    this.snapshot = { busy: true, confirmation: previous.confirmation, canContinueOriginal: previous.canContinueOriginal,
      operation: projectOperationFacts({ phase: clear ? 'loading' : 'refreshing', generation,
        value: previous.operation.value, message: clear ? '正在清理文字缓存' : continuing ? '正在继续原清理操作' : '正在核对原清理操作' }) };
    changed(this.snapshot);
    this.active = this.perform(clear, current, previous, generation, continuing).finally((): void => { this.active = undefined; });
    return this.active;
  }
  private async perform(clear: boolean, current: () => boolean, previous: SettingsCacheCleanupSnapshot,
    generation: number, continuing: boolean): Promise<SettingsCacheCleanupSnapshot> {
    const evidence = new ReaderWriteEvidence();
    try {
      const outcome = clear ? await this.clear(current, evidence) : await this.check(current, continuing, evidence, previous);
      if (outcome === 'idle') {
        this.snapshot = { busy: false, operation: projectOperationFacts({ phase: 'idle', generation, value: previous.operation.value }) };
        return this.snapshot;
      }
      if (outcome === undefined) { this.snapshot = previous; return this.snapshot; }
      BookCoverFailureCache.clear();
      this.snapshot = { busy: false, confirmation: 'confirmed', canContinueOriginal: false, operation: projectOperationFacts({
        phase: 'succeeded', generation, value: outcome, message: this.resultMessage(outcome) }) };
    } catch (error) {
      let confirmation: CommitConfirmationKind;
      let canContinueOriginal: boolean;
      if (error instanceof CleanupOutcome) {
        confirmation = error.confirmation;
        canContinueOriginal = error.canContinueOriginal;
      } else if (clear || (continuing && previous.confirmation === 'undispatched')) {
        confirmation = evidence.confirmation();
        canContinueOriginal = confirmation === 'undispatched' || confirmation === 'unknown';
      } else if (continuing && previous.confirmation === 'unknown') {
        try {
          const entry = await this.owner.downloads.readSettingsTextCleanup();
          confirmation = entry === undefined ? 'undispatched' : 'unknown';
        } catch (_) {
          confirmation = 'unknown';
        }
        canContinueOriginal = true;
      } else {
        confirmation = previous.confirmation ?? 'unknown';
        canContinueOriginal = previous.canContinueOriginal ?? (confirmation === 'undispatched' || confirmation === 'unknown');
      }
      const message = error instanceof Error ? error.message : '清理结果暂不可用';
      this.snapshot = { busy: false, confirmation, canContinueOriginal, operation: projectOperationFacts({
        phase: confirmation === 'unknown' ? 'pendingReconciliation' : confirmation === 'confirmed' ? 'refreshFailed' : 'failed',
        generation, value: previous.operation.value, message, canRetry: true }) };
    }
    return this.snapshot;
  }
  private async clear(current: () => boolean, evidence: ReaderWriteEvidence): Promise<SettingsCacheClearReport> {
    const previous = await this.owner.downloads.readSettingsTextCleanup();
    if (previous?.phase === 'pending') throw new CleanupOutcome('原清理结果尚待核对', 'unknown', true);
    if (previous !== undefined && previous.phase !== 'confirmed') {
      throw new CleanupOutcome('正文清理结果仍待保存', 'confirmed', previous.hasMore === true);
    }
    const result = await this.owner.downloads.clearTextRebuildableCache(evidence, current);
    return { scope: 'text', removedContentBytes: result.removedContentBytes, deletedBytes: result.deletedBytes,
      deletedFiles: result.deletedFiles, cleanupError: result.cleanupError };
  }
  private async reconcileAndProjectTextCleanup(
    current: () => boolean,
    continuePending: boolean,
  ): Promise<SettingsCacheClearReport | undefined> {
    const result = await this.owner.downloads.reconcileSettingsTextCleanup(current, continuePending);
    if (result === undefined) return undefined;
    const afterReconcile = await this.owner.downloads.readSettingsTextCleanup();
    if (afterReconcile !== undefined && afterReconcile.phase !== 'confirmed' && afterReconcile.hasMore === true) {
      throw new CleanupOutcome(result.cleanupError ?? '正文清理结果仍待保存', 'confirmed', true);
    }
    return {
      scope: 'text',
      removedContentBytes: result.removedContentBytes,
      deletedBytes: result.deletedBytes,
      deletedFiles: result.deletedFiles,
      cleanupError: result.cleanupError,
    };
  }
  private async check(current: () => boolean, continuing: boolean, evidence: ReaderWriteEvidence,
    previous: SettingsCacheCleanupSnapshot): Promise<SettingsCacheClearReport | 'idle' | undefined> {
    const entry = await this.owner.downloads.readSettingsTextCleanup();
    if (entry === undefined || entry.phase === 'confirmed') {
      const legacy = await this.drainLegacyTextCleanup(current, continuing, evidence);
      if (legacy !== undefined) return legacy;
    }
    if (continuing) {
      if (entry !== undefined && (entry.phase === 'pending' || entry.hasMore === true)) {
        return await this.reconcileAndProjectTextCleanup(current, true);
      }
      if (previous.confirmation === 'undispatched') return this.clear(current, evidence);
      if (entry === undefined) return 'idle';
    }
    if (previous.confirmation === 'undispatched' && (entry === undefined || entry.phase === 'confirmed')) return 'idle';
    if (entry === undefined) return previous.operation.fact === 'idle' ? undefined : 'idle';
    if (entry.version !== 2 || entry.scope !== 'text')
      throw new CleanupOutcome('原清理暂无可核对结果', 'unknown', true);
    if (entry.phase === 'pending') {
      if (entry.operationId === undefined) throw new CleanupOutcome('原清理暂无可核对结果', 'unknown', true);
      try {
        return await this.reconcileAndProjectTextCleanup(current, false);
      } catch (error) {
        if ((error as Error).message === 'TEXT_CACHE_CLEANUP_UNCONFIRMED') {
          throw new CleanupOutcome('原清理暂无可核对结果', 'unknown', true);
        }
        throw error as Error;
      }
    }
    if (entry.phase === 'confirmed') {
      return entry.result === undefined ? undefined : {
        scope: 'text',
        removedContentBytes: entry.result.removedContentBytes,
        deletedBytes: entry.result.deletedBytes,
        deletedFiles: entry.result.deletedFiles,
        cleanupError: entry.result.cleanupError,
      };
    }
    return await this.reconcileAndProjectTextCleanup(current, continuing);
  }
  private async drainLegacyTextCleanup(current: () => boolean, continuing: boolean,
    evidence: ReaderWriteEvidence): Promise<SettingsCacheClearReport | undefined> {
    try {
      const pending = await this.legacy.pending();
      if (pending?.params['scope'] !== 'cache' || pending.context.sourceId !== 'cache' ||
        pending.context.bookId !== 'global-text') return undefined;
      const qualify = (data: JsonObject): SettingsCacheClearReport => this.legacyReport(data);
      const receipt = continuing ? await this.legacy.continueOriginal(pending.context, qualify, evidence, current) :
        await this.legacy.reconcile(pending.context, qualify, current);
      return receipt === undefined ? undefined : this.legacyReport(receipt.data);
    } catch (error) {
      if (!(error instanceof ReadingOperationPendingError)) throw error as Error;
      if (error.intent !== undefined && !error.blocked && !error.confirmed)
        throw new CleanupOutcome(error.message, 'unknown', true);
      throw new CleanupOutcome(error.message, 'undispatched');
    }
  }
  private legacyReport(data: JsonObject): SettingsCacheClearReport {
    const bytes = data['removedContentBytes'];
    if (data['scope'] !== 'cache' || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0)
      throw new Error('历史清理回执无效');
    return { scope: 'cache', removedContentBytes: bytes };
  }
  private resultMessage(report: SettingsCacheClearReport): string {
    const body = formatDownloadStorageBytes(report.removedContentBytes);
    if (report.scope === 'cache') return `已核实历史清理：正文 ${body}`;
    return `已清理正文 ${body}、正文图片 ${formatDownloadStorageBytes(report.deletedBytes ?? 0)}（${report.deletedFiles ?? 0} 个文件）` +
      (report.cleanupError === undefined ? '' : '；部分清理未完成');
  }
}
