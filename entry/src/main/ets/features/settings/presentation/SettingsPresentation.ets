import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitReadbackSummary } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt } from '../../../app/ReaderPersistedReceiptProjection';
import { effectiveReaderWideNavigationRail, isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import type { ReaderHomeScrollSnapshot } from '../../../ui/layout/ReaderScrollLayout';
import { READER_REDUCE_MOTION_STORAGE_KEY, READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY } from '../../../ui/foundation/ReaderMotionPolicy';
import { watchReaderSystemReduceMotion } from '../../../platform/accessibility/ReaderSystemReduceMotion';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import {
  awaitPendingRestoreDefaultsRecovery, createDefaultSettingsSnapshot, settingsAfterToggle, SettingsGateway, SettingsCacheCleanup,
  SettingsRestoreDefaultsCursor,
  type GeneralSettingsKey, type RestoreDefaultsRunOutcome, type RestoreDefaultsSteps,
  type SettingsSnapshot, type SettingsOperationProjection, type SettingsCacheCleanupSnapshot,
} from '../application/SettingsGateway';
import { buildRestoreDefaultsSteps, resetBookshelfAppStorageFilters } from './SettingsRestoreDefaultsCoordinator';

import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';

export type SettingsRoute = 'settings' | 'bookshelfSettings';
export interface SettingsRenderModeRowPresentation {
  readonly enabled: boolean;
  readonly disclosure: boolean;
  readonly secondaryText: string;
}

export const SETTINGS_TTS_HIDE_TITLE_DESCRIPTION =
  '在锁屏与媒体中心隐藏书名、作者、章节名及封面，仅显示“Reader 朗读”与播放进度';

/** Classic solid chrome ignores renderMode; disable edits there while disclosing
 * the persisted preset that will apply when native chrome is enabled. */
export function resolveSettingsRenderModeRow(
  preferences: ReaderNavigationPreferences,
  busy: boolean,
): SettingsRenderModeRowPresentation {
  const nativeChrome = isReaderNativeChromeStyle(preferences);
  const presetLabel = preferences.renderMode === 'performance' ? '性能优先' : '效果优先';
  if (!nativeChrome) {
    return {
      enabled: false,
      disclosure: false,
      secondaryText: `当前为经典纯色外观，已保存预设：${presetLabel}（开启系统原生外观后生效）`,
    };
  }
  return {
    enabled: !busy,
    disclosure: true,
    secondaryText: preferences.renderMode === 'performance'
      ? '性能优先（减少动态模糊开销）'
      : '效果优先（启用完整纸感与模糊）',
  };
}

export function resolveSettingsScrollTopRoute(
  activeSection: 'home' | 'general' | 'backup' | 'about',
  subpage: 'root' | 'webdav' | 'licenses' | 'license',
): 'settings-home' | 'settings-general' | 'settings-backup' | 'settings-about' | 'settings-licenses' | undefined {
  if (subpage === 'webdav' || subpage === 'license') return undefined;
  if (activeSection === 'about' && subpage === 'licenses') return 'settings-licenses';
  if (activeSection === 'general') return 'settings-general';
  if (activeSection === 'backup') return 'settings-backup';
  if (activeSection === 'about') return 'settings-about';
  return 'settings-home';
}
interface SettingsOpening { owner: ReaderRuntimeOwner; route: SettingsRoute; identity: string; current: () => boolean; }

/** Presentation observes one route binding. The write lane drains accepted choices in order. */
@Observed
export class SettingsPresentation {
  snapshot: SettingsSnapshot = createDefaultSettingsSnapshot();
  operation: SettingsOperationProjection = { action: 'load' };
  cacheCleanup: SettingsCacheCleanupSnapshot | undefined;
  identity: string = '';
  homeScroll: ReaderHomeScrollSnapshot | undefined = undefined;
  private opening: SettingsOpening | undefined;
  private gateway: SettingsGateway | undefined;
  private confirmed: SettingsSnapshot | undefined;
  private unsubscribe: (() => void) | undefined;
  private stopSystemMotion: (() => void) | undefined;
  private systemMotion: boolean = false;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private revision: number = 0;
  private write: number = 0;
  private readGeneration: number = 0;
  private resetting: boolean = false;
  private retrying: boolean = false;

  mount(owner: ReaderRuntimeOwner, changed: () => void): void {
    this.dispose();
    this.homeScroll = undefined;
    this.systemMotion = false;
    const gateway = new SettingsGateway(owner.getUIAbilityContext(), owner);
    this.gateway = gateway;
    this.publishMotion();
    this.stopSystemMotion = watchReaderSystemReduceMotion((enabled: boolean): void => {
      if (this.gateway !== gateway) return;
      this.systemMotion = enabled;
      this.publishMotion();
    });
    this.unsubscribe = gateway.subscribe((snapshot: SettingsSnapshot): void => {
      if (this.gateway !== gateway || !ReaderRuntimeOwner.isCurrent(owner)) return;
      this.confirmed = snapshot;
      this.publishMotion();
      AppStorage.setOrCreate<boolean>('readerWideNavigationRail', effectiveReaderWideNavigationRail(snapshot.wideNavigationRail));
      AppStorage.setOrCreate<boolean>('readerDeveloperMode', snapshot.developerMode);
      if (!this.isCurrent(this.identity)) this.snapshot = snapshot;
      changed();
    });
    void gateway.load((): boolean => this.gateway === gateway && ReaderRuntimeOwner.isCurrent(owner)).catch((): void => {});
  }
  private publishMotion(): void {
    AppStorage.setOrCreate<boolean>(READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY, this.systemMotion);
    AppStorage.setOrCreate<boolean>(READER_REDUCE_MOTION_STORAGE_KEY, this.systemMotion || this.confirmed?.reduceMotion === true);
  }
  ready(): boolean { return this.confirmed !== undefined; }
  autoCheckUpdateEnabled(): boolean { return this.confirmed?.autoCheckUpdate === true && this.snapshot.autoCheckUpdate; }
  open(owner: ReaderRuntimeOwner, route: SettingsRoute, identity: string, current: () => boolean, freshHome: boolean = false): void {
    if (!current() || !ReaderRuntimeOwner.isCurrent(owner) || this.isCurrent(identity)) return;
    const opening: SettingsOpening = { owner, route, identity, current };
    this.opening = opening;
    this.identity = identity;
    if (freshHome && route === 'settings') this.homeScroll = undefined;
    const write = this.write;
    if (route === 'settings') {
      this.cacheCleanup = SettingsCacheCleanup.use(owner).snapshot;
      void this.reconcileCache(identity, undefined);
      void this.resumeInterruptedRestoreDefaults(identity).catch((error: Error): void => {
        if (this.isCurrent(identity)) {
          this.project('reset', 'unknown', 'failed', error.message);
        }
      });
    }
    void this.load(opening, write);
  }
  isCurrent(identity: string): boolean {
    const opening = this.opening;
    return identity.length > 0 && opening?.identity === identity && opening.current() && ReaderRuntimeOwner.isCurrent(opening.owner);
  }
  paintIdentity(route: SettingsRoute): string { return this.opening?.route === route && this.isCurrent(this.identity) ? this.identity : ''; }
  rememberHomeScroll(identity: string, snapshot: ReaderHomeScrollSnapshot): void {
    if (this.opening?.route === 'settings' && this.isCurrent(identity) && Number.isFinite(snapshot.offsetY)) {
      this.homeScroll = { offsetY: Math.max(0, snapshot.offsetY), nativeTitle: snapshot.nativeTitle };
    }
  }
  retire(): void { this.identity = ''; this.opening = undefined; }
  dispose(): void {
    this.retire();
    this.unsubscribe?.();
    this.stopSystemMotion?.();
    this.unsubscribe = undefined;
    this.stopSystemMotion = undefined;
    this.gateway?.dispose?.();
    this.gateway = undefined;
    this.confirmed = undefined;
  }

  toggle(identity: string, key: GeneralSettingsKey, value: boolean): void {
    const opening = this.opening;
    const gateway = this.gateway;
    if (opening === undefined || gateway === undefined || !this.isCurrent(identity) || this.resetting || this.retrying ||
      (key === 'wideNavigationRail' && !isReaderProductSurfaceEnabled('wideNavigationRail'))) return;
    const write = ++this.write;
    this.snapshot = settingsAfterToggle(this.snapshot, key, value);
    this.operation = { action: key };
    void this.lane.enqueue((): Promise<void> => this.save(opening, write, key, (evidence: ReaderWriteEvidence): Promise<SettingsSnapshot> =>
      gateway.set(key, value, (): boolean => ReaderRuntimeOwner.isCurrent(opening.owner), evidence)));
  }
  reconcile(identity: string, generation: number, retry: boolean = false): void {
    const opening = this.opening;
    const gateway = this.gateway;
    if (opening === undefined || gateway === undefined || !this.isCurrent(identity) || this.resetting || this.retrying) return;
    const receipt = this.operation.receipt;
    const read = this.operation.readFacts;
    if (generation !== receipt?.facts.generation && generation !== read?.generation) return;
    if (!retry) { void this.load(opening, this.write); return; }
    if (!this.operation.canRetryAccepted || receipt?.facts.generation !== generation) return;
    if (this.operation.action === 'reset') {
      void this.runRestoreDefaults(opening, gateway, identity, 'retry');
      return;
    }
    this.retrying = true;
    const write = ++this.write;
    void this.lane.enqueue(async (): Promise<void> => {
      try {
        await this.save(opening, write, this.operation.action, (evidence: ReaderWriteEvidence): Promise<SettingsSnapshot> =>
          gateway.retry((): boolean => write === this.write && ReaderRuntimeOwner.isCurrent(opening.owner), evidence));
      } finally { this.retrying = false; }
    });
  }
  private async load(opening: SettingsOpening, write: number): Promise<void> {
    const gateway = this.gateway;
    const read = ++this.readGeneration;
    const active = (): boolean => read === this.readGeneration && this.opening === opening &&
      write === this.write && this.isCurrent(opening.identity);
    if (gateway === undefined || !active()) return;
    const previous = this.operation;
    this.operation = { action: previous.action, receipt: previous.receipt, canRetryAccepted: previous.canRetryAccepted,
      readFacts: projectOperationFacts({ phase: 'loading', generation: ++this.revision, value: this.snapshot }) };
    try {
      const snapshot = await gateway.load(active);
      if (!active()) return;
      this.snapshot = snapshot;
      const latest = this.operation;
      this.operation = { action: latest.action, receipt: latest.receipt, canRetryAccepted: latest.canRetryAccepted,
        readFacts: projectOperationFacts({ phase: 'succeeded', generation: ++this.revision, value: snapshot }) };
      if (latest.receipt !== undefined && latest.receipt === previous.receipt)
        this.project(latest.action, latest.receipt.receipt.confirmation, 'succeeded');
    } catch (error) {
      if (!active()) return;
      const latest = this.operation;
      this.operation = { action: latest.action, receipt: latest.receipt, canRetryAccepted: latest.canRetryAccepted,
        readFacts: projectOperationFacts({ phase: 'failed', generation: ++this.revision, value: this.snapshot,
          message: (error as Error).message, canRetry: true }) };
      if (latest.receipt !== undefined && latest.receipt === previous.receipt &&
        (latest.receipt.receipt.confirmation === 'confirmed' || latest.receipt.receipt.confirmation === 'unknown')) {
        this.project(latest.action, latest.receipt.receipt.confirmation, 'failed', (error as Error).message);
      }
    }
  }
  private async save(opening: SettingsOpening, write: number, action: string,
    work: (evidence: ReaderWriteEvidence) => Promise<SettingsSnapshot>): Promise<void> {
    const evidence = new ReaderWriteEvidence();
    try {
      const snapshot = await work(evidence);
      if (write !== this.write || !ReaderRuntimeOwner.isCurrent(opening.owner)) return;
      this.snapshot = snapshot;
      this.project(action, 'confirmed', 'reading');
      if (this.opening !== undefined && this.opening.owner === opening.owner && this.isCurrent(this.opening.identity)) {
        await this.load(this.opening, write);
      } else {
        this.project(action, 'confirmed', 'succeeded');
      }
    } catch (error) {
      if (write !== this.write || !ReaderRuntimeOwner.isCurrent(opening.owner)) return;
      this.snapshot = this.gateway?.current() ?? this.confirmed ?? createDefaultSettingsSnapshot();
      this.project(action, this.gateway?.pending() === true ? 'unknown' : evidence.confirmation(), 'failed', (error as Error).message);
    }
  }
  private project(action: string, confirmation: 'confirmed' | 'unknown' | 'undispatched',
    readback: 'reading' | 'failed' | 'succeeded', message?: string): void {
    const canRetryOperation = readback !== 'reading' && (confirmation === 'unknown' || readback === 'failed');
    this.operation = { action, readFacts: this.operation.readFacts,
      canRetryAccepted: action === 'reset' ? (confirmation !== 'confirmed' && canRetryOperation) : this.gateway?.pending() === true,
      receipt: projectPersistedReceipt({ generation: ++this.revision, confirmation, readback, value: this.snapshot,
        refreshError: message, canRetry: canRetryOperation }) };
  }
  async resumeInterruptedRestoreDefaults(identity: string): Promise<CommitReadbackSummary | undefined> {
    const opening = this.opening;
    const gateway = this.gateway;
    if (opening === undefined || gateway === undefined || !this.isCurrent(identity) || this.resetting || this.retrying) {
      return undefined;
    }
    const cursor = new SettingsRestoreDefaultsCursor(opening.owner.getUIAbilityContext());
    const pending = await cursor.read();
    if (pending === undefined || this.opening !== opening || !this.isCurrent(identity) || this.resetting || this.retrying) {
      return undefined;
    }
    return this.runRestoreDefaults(opening, gateway, identity, 'resume');
  }
  restoreDefaults(identity: string): Promise<CommitReadbackSummary | undefined> {
    const opening = this.opening;
    const gateway = this.gateway;
    if (opening === undefined || gateway === undefined || !this.isCurrent(identity) || this.resetting || this.retrying)
      return Promise.resolve(undefined);
    return this.runRestoreDefaults(opening, gateway, identity, 'explicit');
  }
  private runRestoreDefaults(
    opening: SettingsOpening,
    gateway: SettingsGateway,
    identity: string,
    mode: 'explicit' | 'resume' | 'retry',
  ): Promise<CommitReadbackSummary | undefined> {
    if (mode === 'retry') this.retrying = true;
    else this.resetting = true;
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(opening.owner);
    return this.lane.enqueue(async (): Promise<CommitReadbackSummary | undefined> => {
      const cursor = new SettingsRestoreDefaultsCursor(opening.owner.getUIAbilityContext());
      try {
        if (this.opening !== opening || !this.isCurrent(identity)) return undefined;
        if (mode === 'resume') {
          const pending = await cursor.read();
          if (pending === undefined || this.opening !== opening || !this.isCurrent(identity)) return undefined;
        }
        await ReaderThemeHost.prepareUserChange();
        await awaitPendingRestoreDefaultsRecovery(opening.owner);
        if (this.opening !== opening || !this.isCurrent(identity)) return undefined;
        const write = ++this.write;
        this.operation = { action: 'reset' };
        await this.save(opening, write, 'reset', async (accepted: ReaderWriteEvidence): Promise<SettingsSnapshot> => {
          accepted.dispatched();
          let generalSnapshot: SettingsSnapshot | undefined;
          const steps: RestoreDefaultsSteps = buildRestoreDefaultsSteps(opening.owner, gateway, current,
            (snapshot: SettingsSnapshot): void => { generalSnapshot = snapshot; });
          const outcome: RestoreDefaultsRunOutcome = await cursor.runSteps(
            steps,
            current,
            resetBookshelfAppStorageFilters,
            mode === 'explicit',
          );
          if (outcome.error !== undefined) {
            throw new Error(`恢复默认未完成（${outcome.failedStep ?? 'unknown'}）：${outcome.error.message}`);
          }
          if (!current()) throw new Error('设置宿主已切换');
          accepted.confirmed();
          return generalSnapshot ?? gateway.current() ?? await gateway.load(current);
        });
      } catch (error) {
        if (this.isCurrent(identity)) {
          this.project('reset', mode === 'explicit' ? 'undispatched' : 'unknown', 'failed', (error as Error).message);
        }
      } finally {
        this.resetting = false;
        if (mode === 'retry') this.retrying = false;
      }
      return this.isCurrent(identity) ? this.operation.receipt?.receipt : undefined;
    });
  }
  async reconcileCache(identity: string, expected: number | undefined, continuing: boolean = false): Promise<void> {
    await this.cache(false, identity, expected, continuing);
  }
  async clearCache(identity: string): Promise<void> { await this.cache(true, identity); }
  private async cache(clear: boolean, identity: string, expected?: number, continuing: boolean = false): Promise<void> {
    const opening = this.opening;
    const current = (): boolean => this.isCurrent(identity);
    if (opening?.route !== 'settings' || !current()) return;
    const cache = SettingsCacheCleanup.use(opening.owner);
    if (expected !== undefined && expected !== cache.snapshot.operation.generation) return;
    const result = await cache.run(clear, current, (snapshot: SettingsCacheCleanupSnapshot): void => {
      if (current()) this.cacheCleanup = snapshot;
    }, continuing);
    if (current()) this.cacheCleanup = result;
  }
}

export { emptyReaderAppBuildInfo, readReaderAppBuildInfo, readerAppBuildCopy, readerAppBuildDisplay,
  type ReaderAppBuildInfo } from '../../../platform/bundle/ReaderAppBuildInfo';
export { copyReaderBuildIdentity } from '../../../platform/clipboard/ReaderClipboardHost';
