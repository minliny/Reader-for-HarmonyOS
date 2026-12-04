import preferences from '@ohos.data.preferences';
import type { common } from '@kit.AbilityKit';
import type { JsonObject } from '@reader/core-harmony';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitConfirmationKind, type OperationFacts } from '../../../app/ReaderOperationFacts';
import type { PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { formatDownloadStorageBytes } from '../../../app/services/SharedDownloadProjection';
import { CacheClearOperationIntentStore } from '../../../app/services/ReadingOperationIntents';
import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';

export interface SettingsSnapshot {
  autoCheckUpdate: boolean;
  tapBottomScrollTop: boolean;
  reduceMotion: boolean;
  crashLog: boolean;
  developerMode: boolean;
  wideNavigationRail: boolean;
}
export type GeneralSettingsKey = 'autoCheckUpdate' | 'tapBottomScrollTop' | 'reduceMotion' | 'crashLog' |
  'developerMode' | 'wideNavigationRail';
export interface SettingsOperationProjection {
  action: string;
  receipt?: PersistedReceiptProjection<SettingsSnapshot>;
  readFacts?: OperationFacts<SettingsSnapshot>;
  canRetryAccepted?: boolean;
}
export function createDefaultSettingsSnapshot(): SettingsSnapshot {
  return { autoCheckUpdate: true, tapBottomScrollTop: true, reduceMotion: false, crashLog: true, developerMode: false, wideNavigationRail: false };
}
export function settingsAfterToggle(source: SettingsSnapshot, key: GeneralSettingsKey, value: boolean): SettingsSnapshot {
  return { autoCheckUpdate: key === 'autoCheckUpdate' ? value : source.autoCheckUpdate,
    tapBottomScrollTop: key === 'tapBottomScrollTop' ? value : source.tapBottomScrollTop,
    reduceMotion: key === 'reduceMotion' ? value : source.reduceMotion,
    crashLog: key === 'crashLog' ? value : source.crashLog,
    developerMode: key === 'developerMode' ? value : source.developerMode,
    wideNavigationRail: key === 'wideNavigationRail' ? value : source.wideNavigationRail };
}

class SettingsWriteState {
  accepted: SettingsSnapshot | undefined;
  revision: number = 0;
  saved: number = 0;
}

/** The existing scoped Host preferences store is authoritative for platform choices. */
export class SettingsGateway {
  private static readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private static readonly listeners: Set<(snapshot: SettingsSnapshot) => void> = new Set();
  private static readonly state: SettingsWriteState = new SettingsWriteState();
  private readonly context: common.UIAbilityContext;
  constructor(context: common.UIAbilityContext) { this.context = context; }
  current(): SettingsSnapshot | undefined { return SettingsGateway.state.accepted; }
  pending(): boolean { return SettingsGateway.state.revision !== SettingsGateway.state.saved; }
  subscribe(listener: (snapshot: SettingsSnapshot) => void): () => void {
    SettingsGateway.listeners.add(listener);
    return (): void => { SettingsGateway.listeners.delete(listener); };
  }
  async load(current: () => boolean = (): boolean => true): Promise<SettingsSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    return SettingsGateway.lane.enqueue(async (): Promise<SettingsSnapshot> => {
      this.admit(current);
      const accepted = this.current();
      if (this.pending() && accepted !== undefined) return accepted;
      const snapshot = await this.read(await this.store());
      this.admit(current);
      SettingsGateway.state.accepted = snapshot;
      this.publish(snapshot);
      return snapshot;
    });
  }
  async set(key: GeneralSettingsKey, value: boolean, current: () => boolean, evidence: ReaderWriteEvidence): Promise<SettingsSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    return SettingsGateway.lane.enqueue(async (): Promise<SettingsSnapshot> => {
      const store = await this.store();
      const previous = this.current() ?? await this.read(store);
      return this.save(store, settingsAfterToggle(previous, key, value), current, evidence);
    });
  }
  reset(current: () => boolean): Promise<SettingsSnapshot> {
    return SettingsGateway.lane.enqueue(async (): Promise<SettingsSnapshot> =>
      this.save(await this.store(), createDefaultSettingsSnapshot(), current));
  }
  async retry(current: () => boolean, evidence: ReaderWriteEvidence): Promise<SettingsSnapshot> {
    const accepted = this.current();
    const revision = SettingsGateway.state.revision;
    if (!this.pending() || accepted === undefined) throw new Error('没有待确认的设置');
    await ReaderThemeHost.prepareUserChange();
    return SettingsGateway.lane.enqueue(async (): Promise<SettingsSnapshot> =>
      this.save(await this.store(), accepted, (): boolean => current() && revision === SettingsGateway.state.revision, evidence));
  }
  private async save(store: preferences.Preferences, snapshot: SettingsSnapshot, current: () => boolean,
    evidence?: ReaderWriteEvidence): Promise<SettingsSnapshot> {
    this.admit(current);
    if (SettingsGateway.state.revision >= Number.MAX_SAFE_INTEGER) throw new Error('设置版本已耗尽');
    const revision = ++SettingsGateway.state.revision;
    SettingsGateway.state.accepted = snapshot;
    evidence?.dispatched();
    await store.put('autoCheckUpdate', snapshot.autoCheckUpdate);
    await store.put('tapBottomScrollTop', snapshot.tapBottomScrollTop);
    await store.put('reduceMotion', snapshot.reduceMotion);
    await store.put('crashLog', snapshot.crashLog);
    await store.put('developerMode', snapshot.developerMode);
    await store.put('wideNavigationRail', snapshot.wideNavigationRail);
    await store.flush();
    SettingsGateway.state.saved = revision;
    evidence?.confirmed();
    this.publish(snapshot);
    return snapshot;
  }
  private async read(store: preferences.Preferences): Promise<SettingsSnapshot> {
    return { autoCheckUpdate: await this.readBoolean(store, 'autoCheckUpdate', true),
      tapBottomScrollTop: await this.readBoolean(store, 'tapBottomScrollTop', true),
      reduceMotion: await this.readBoolean(store, 'reduceMotion', false), crashLog: await this.readBoolean(store, 'crashLog', true),
      developerMode: await this.readBoolean(store, 'developerMode', false),
      wideNavigationRail: await this.readBoolean(store, 'wideNavigationRail', false) };
  }
  private async readBoolean(store: preferences.Preferences, key: GeneralSettingsKey, fallback: boolean): Promise<boolean> {
    const value = await store.get(key, fallback);
    if (typeof value !== 'boolean') throw new Error('设置数据格式异常');
    return value;
  }
  private publish(snapshot: SettingsSnapshot): void {
    for (const listener of SettingsGateway.listeners) {
      try { listener(snapshot); } catch (_) { /* Listener failure does not change a flush result. */ }
    }
  }
  private store(): Promise<preferences.Preferences> {
    return preferences.getPreferences(this.context, readerHostPreferencesName(this.context.filesDir, 'reader_settings_v1'));
  }
  private admit(current: () => boolean): void { if (!current()) throw new Error('设置入口已关闭'); }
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
  constructor(message: string, confirmation: CommitConfirmationKind) { super(message); this.confirmation = confirmation; }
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
  run(clear: boolean, current: () => boolean, changed: (snapshot: SettingsCacheCleanupSnapshot) => void): Promise<SettingsCacheCleanupSnapshot> {
    if (this.active !== undefined) return this.active;
    if (!current() || clear && this.snapshot.confirmation === 'unknown') return Promise.resolve(this.snapshot);
    const previous = this.snapshot;
    const generation = previous.operation.generation + 1;
    this.snapshot = { busy: true, confirmation: previous.confirmation,
      operation: projectOperationFacts({ phase: clear ? 'loading' : 'refreshing', generation,
        value: previous.operation.value, message: clear ? '正在清理文字缓存' : '正在核对原清理操作' }) };
    changed(this.snapshot);
    this.active = this.perform(clear, current, previous, generation).finally((): void => { this.active = undefined; });
    return this.active;
  }
  private async perform(clear: boolean, current: () => boolean, previous: SettingsCacheCleanupSnapshot,
    generation: number): Promise<SettingsCacheCleanupSnapshot> {
    const evidence = new ReaderWriteEvidence();
    try {
      const report = clear ? await this.clear(current, evidence) : await this.check(current);
      if (report === undefined) { this.snapshot = previous; return this.snapshot; }
      BookCoverFailureCache.clear();
      this.snapshot = { busy: false, confirmation: 'confirmed', operation: projectOperationFacts({ phase: 'succeeded',
        generation, value: report, message: this.resultMessage(report) }) };
    } catch (error) {
      const confirmation = error instanceof CleanupOutcome ? error.confirmation : clear ? evidence.confirmation() : previous.confirmation ?? 'unknown';
      const message = error instanceof Error ? error.message : '清理结果暂不可用';
      this.snapshot = { busy: false, confirmation, operation: projectOperationFacts({
        phase: confirmation === 'unknown' ? 'pendingReconciliation' : confirmation === 'confirmed' ? 'refreshFailed' : 'failed',
        generation, value: previous.operation.value, message, canRetry: true }) };
    }
    return this.snapshot;
  }
  private async clear(current: () => boolean, evidence: ReaderWriteEvidence): Promise<SettingsCacheClearReport> {
    if (await this.legacy.pending() !== undefined) throw new CleanupOutcome('历史清理结果尚待核对', 'unknown');
    const previous = await this.owner.readSettingsTextCleanup();
    if (previous?.phase === 'pending') throw new CleanupOutcome('原清理结果尚待核对', 'unknown');
    if (previous !== undefined && previous.phase !== 'confirmed') throw new CleanupOutcome('正文清理结果仍待保存', 'confirmed');
    const result = await this.owner.clearTextRebuildableCache(evidence, current);
    return { scope: 'text', removedContentBytes: result.removedContentBytes, deletedBytes: result.deletedBytes,
      deletedFiles: result.deletedFiles, cleanupError: result.cleanupError };
  }
  private async check(current: () => boolean): Promise<SettingsCacheClearReport | undefined> {
    if (await this.legacy.pending() !== undefined) {
      const receipt = await this.legacy.reconcile({ sourceId: 'cache', bookId: 'global-text' },
        (data: JsonObject): SettingsCacheClearReport => this.legacyReport(data), current);
      return receipt === undefined ? undefined : this.legacyReport(receipt.data);
    }
    const entry = await this.owner.readSettingsTextCleanup();
    if (entry === undefined) return undefined;
    if (entry.version !== 2 || entry.scope !== 'text' || entry.phase === 'pending')
      throw new CleanupOutcome('原清理暂无可核对结果', 'unknown');
    const result = entry.phase === 'confirmed' ? entry.result : await this.owner.reconcileSettingsTextCleanup(current);
    return result === undefined ? undefined : { scope: 'text', removedContentBytes: result.removedContentBytes,
      deletedBytes: result.deletedBytes, deletedFiles: result.deletedFiles, cleanupError: result.cleanupError };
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
