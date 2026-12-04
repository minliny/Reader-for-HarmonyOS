import { hilog } from '@kit.PerformanceAnalysisKit';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { readerHostPreferencesName } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import preferences from '@ohos.data.preferences';
import { common } from '@kit.AbilityKit';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';

export type SettingsSnapshot = {
  autoCheckUpdate: boolean;
  tapBottomScrollTop: boolean;
  reduceMotion: boolean;
  crashLog: boolean;
  /** Development-only layout guide. Kept in app preferences so it survives page recreation. */
  developerMode: boolean;
  /** Wide windows keep the left main-navigation rail instead of the bottom bar. */
  wideNavigationRail: boolean;
};

export type GeneralSettingsKey =
  | 'autoCheckUpdate'
  | 'tapBottomScrollTop'
  | 'reduceMotion'
  | 'crashLog'
  | 'developerMode'
  | 'wideNavigationRail';

export interface GeneralSettingsWriteFacts {
  acceptedRevision: number;
  savedRevision: number;
  pendingReconciliation: boolean;
  busy: boolean;
  action: string;
  accepted?: SettingsSnapshot;
  saved?: SettingsSnapshot;
}

export function createDefaultSettingsSnapshot(): SettingsSnapshot {
  return {
    autoCheckUpdate: true,
    tapBottomScrollTop: true,
    reduceMotion: false,
    crashLog: true,
    developerMode: false,
    wideNavigationRail: false,
  };
}

const DEFAULT_SNAPSHOT = createDefaultSettingsSnapshot();

const SETTINGS_PREFERENCES_NAME = 'reader_settings_v1';

/** One real Preferences file, one IO lane across Ability/Runtime contexts.
 * Accepted choices and flush-confirmed choices are separate facts. Cached get
 * cannot prove an old flush durable; no failure authorizes an old-value write. */
class SettingsGatewayState {
  readonly writeLane: AsyncSerialLane = new AsyncSerialLane();
  activeWrites: number = 0;
  accepted: SettingsSnapshot | undefined = undefined;
  saved: SettingsSnapshot | undefined = undefined;
  acceptedRevision: number = 0;
  savedRevision: number = 0;
  action: string = 'load';
  readonly listeners: Set<(snapshot: SettingsSnapshot) => void> = new Set();
}

export class SettingsGateway {
  private readonly context: common.UIAbilityContext;
  private store: preferences.Preferences | undefined;
  private static readonly state: SettingsGatewayState = new SettingsGatewayState();

  constructor(context: common.UIAbilityContext) { this.context = context; }

  /** Background consumers receive coherent reads and flush-confirmed writes;
   * the page separately presents the accepted snapshot with its pending fact. */
  subscribe(listener: (snapshot: SettingsSnapshot) => void): () => void {
    SettingsGateway.state.listeners.add(listener);
    return (): void => { SettingsGateway.state.listeners.delete(listener); };
  }
  private publish(snapshot: SettingsSnapshot): void {
    for (const listener of SettingsGateway.state.listeners) {
      try { listener(this.copySnapshot(snapshot)); } catch (error) { hilog.warn(0x5244, 'Reader', 'Settings snapshot listener failed: %{private}s', error instanceof Error ? error.message : String(error)); }
    }
  }
  current(): SettingsSnapshot | undefined {
    return SettingsGateway.state.accepted === undefined ? undefined : this.copySnapshot(SettingsGateway.state.accepted);
  }
  writeFacts(): GeneralSettingsWriteFacts {
    return { acceptedRevision: SettingsGateway.state.acceptedRevision, savedRevision: SettingsGateway.state.savedRevision,
      pendingReconciliation: SettingsGateway.state.acceptedRevision !== SettingsGateway.state.savedRevision,
      busy: SettingsGateway.state.activeWrites > 0, action: SettingsGateway.state.action,
      accepted: this.current(), saved: SettingsGateway.state.saved === undefined ? undefined : this.copySnapshot(SettingsGateway.state.saved) };
  }

  async load(isAdmitted?: () => boolean): Promise<SettingsSnapshot> {
    await ReaderThemeHost.prepareUserChange();
    this.assertAdmitted(isAdmitted);
    // Rebuilt UI can show the complete accepted choice while an old flush is
    // unsettled. It must not publish that choice as a confirmed background fact.
    const facts = this.writeFacts();
    if (facts.pendingReconciliation && facts.accepted !== undefined) return facts.accepted;
    return this.withSettingsAccess(async (): Promise<SettingsSnapshot> => {
      this.assertAdmitted(isAdmitted);
      const facts = this.writeFacts();
      if (facts.pendingReconciliation && facts.accepted !== undefined) return facts.accepted;
      const store = await this.ensureStore();
      const snapshot = await this.readSnapshot(store);
      this.assertAdmitted(isAdmitted);
      SettingsGateway.state.accepted = this.copySnapshot(snapshot);
      this.publish(snapshot);
      return snapshot;
    });
  }

  async update(snapshot: SettingsSnapshot, resetOwned: boolean = false,
    changedKey?: GeneralSettingsKey, evidence?: ReaderWriteEvidence,
    isAdmitted?: () => boolean): Promise<SettingsSnapshot> {
    const requested = this.copySnapshot(snapshot);
    if (!resetOwned) await ReaderThemeHost.prepareUserChange();
    return this.writeRequested(requested, changedKey, evidence, isAdmitted);
  }

  /** Explicit finite idempotent setter retry. A queued callback cannot borrow
   * a newer accepted revision, and it never replays a reset or unrelated field. */
  async retryAccepted(evidence?: ReaderWriteEvidence, isAdmitted?: () => boolean): Promise<SettingsSnapshot> {
    const facts = this.writeFacts();
    if (!facts.pendingReconciliation || facts.accepted === undefined) throw new Error('SETTINGS_NO_PENDING_SAVE');
    const revision = facts.acceptedRevision;
    await ReaderThemeHost.prepareUserChange();
    return this.writeRequested(facts.accepted, undefined, evidence, (): boolean =>
      revision === SettingsGateway.state.acceptedRevision && this.admitted(isAdmitted));
  }

  private writeRequested(requested: SettingsSnapshot, changedKey?: GeneralSettingsKey,
    evidence?: ReaderWriteEvidence, isAdmitted?: () => boolean): Promise<SettingsSnapshot> {
    return this.withSettingsAccess(async (): Promise<SettingsSnapshot> => {
      const store = await this.ensureStore();
      let snapshot: SettingsSnapshot;
      if (changedKey === undefined) {
        snapshot = requested;
      } else {
        const previous = this.current() ?? await this.readSnapshot(store);
        snapshot = {
          autoCheckUpdate: changedKey === 'autoCheckUpdate' ? requested.autoCheckUpdate : previous.autoCheckUpdate,
          tapBottomScrollTop: changedKey === 'tapBottomScrollTop' ? requested.tapBottomScrollTop : previous.tapBottomScrollTop,
          reduceMotion: changedKey === 'reduceMotion' ? requested.reduceMotion : previous.reduceMotion,
          crashLog: changedKey === 'crashLog' ? requested.crashLog : previous.crashLog,
          developerMode: changedKey === 'developerMode' ? requested.developerMode : previous.developerMode,
          wideNavigationRail: changedKey === 'wideNavigationRail' ? requested.wideNavigationRail : previous.wideNavigationRail,
        };
      }
      // Actual first platform put is the dispatch boundary. Once dispatched,
      // retirement suppresses publication, not the already accepted flush.
      this.assertAdmitted(isAdmitted);
      if (SettingsGateway.state.acceptedRevision >= Number.MAX_SAFE_INTEGER) throw new Error('SETTINGS_REVISION_EXHAUSTED');
      const revision = ++SettingsGateway.state.acceptedRevision;
      SettingsGateway.state.accepted = this.copySnapshot(snapshot);
      SettingsGateway.state.action = changedKey ?? 'save';
      SettingsGateway.state.activeWrites += 1;
      try {
        evidence?.dispatched();
        await this.writeSnapshot(store, snapshot);
        await store.flush();
        evidence?.confirmed();
        SettingsGateway.state.saved = this.copySnapshot(snapshot);
        SettingsGateway.state.savedRevision = revision;
        this.publish(snapshot);
        return this.copySnapshot(snapshot);
      } finally { SettingsGateway.state.activeWrites -= 1; }
    });
  }

  private withSettingsAccess<T>(operation: () => Promise<T>): Promise<T> {
    return SettingsGateway.state.writeLane.enqueue(operation);
  }
  private admitted(isAdmitted?: () => boolean): boolean {
    try { return isAdmitted?.() !== false; } catch (_) { return false; }
  }
  private assertAdmitted(isAdmitted?: () => boolean): void {
    if (!this.admitted(isAdmitted)) throw new Error('SETTINGS_OWNER_SUPERSEDED');
  }
  private async writeSnapshot(store: preferences.Preferences, snapshot: SettingsSnapshot): Promise<void> {
    await store.put('autoCheckUpdate', snapshot.autoCheckUpdate);
    await store.put('tapBottomScrollTop', snapshot.tapBottomScrollTop);
    await store.put('reduceMotion', snapshot.reduceMotion);
    await store.put('crashLog', snapshot.crashLog);
    await store.put('developerMode', snapshot.developerMode);
    await store.put('wideNavigationRail', snapshot.wideNavigationRail);
  }
  private async readSnapshot(store: preferences.Preferences): Promise<SettingsSnapshot> {
    const snapshot: SettingsSnapshot = {
      autoCheckUpdate: (await store.get('autoCheckUpdate', DEFAULT_SNAPSHOT.autoCheckUpdate)) as boolean,
      tapBottomScrollTop: (await store.get('tapBottomScrollTop', DEFAULT_SNAPSHOT.tapBottomScrollTop)) as boolean,
      reduceMotion: (await store.get('reduceMotion', DEFAULT_SNAPSHOT.reduceMotion)) as boolean,
      crashLog: (await store.get('crashLog', DEFAULT_SNAPSHOT.crashLog)) as boolean,
      developerMode: (await store.get('developerMode', DEFAULT_SNAPSHOT.developerMode)) as boolean,
      wideNavigationRail: (await store.get('wideNavigationRail', DEFAULT_SNAPSHOT.wideNavigationRail)) as boolean,
    };
    if (typeof snapshot.autoCheckUpdate !== 'boolean' || typeof snapshot.tapBottomScrollTop !== 'boolean' ||
      typeof snapshot.reduceMotion !== 'boolean' || typeof snapshot.crashLog !== 'boolean' ||
      typeof snapshot.developerMode !== 'boolean' || typeof snapshot.wideNavigationRail !== 'boolean')
      throw new Error('设置数据格式异常');
    return snapshot;
  }
  private copySnapshot(snapshot: SettingsSnapshot): SettingsSnapshot {
    return { autoCheckUpdate: snapshot.autoCheckUpdate, tapBottomScrollTop: snapshot.tapBottomScrollTop,
      reduceMotion: snapshot.reduceMotion, crashLog: snapshot.crashLog, developerMode: snapshot.developerMode,
      wideNavigationRail: snapshot.wideNavigationRail };
  }
  private async ensureStore(): Promise<preferences.Preferences> {
    if (this.store === undefined) this.store = await preferences.getPreferences(this.context, readerHostPreferencesName(this.context.filesDir, SETTINGS_PREFERENCES_NAME));
    return this.store;
  }
}
