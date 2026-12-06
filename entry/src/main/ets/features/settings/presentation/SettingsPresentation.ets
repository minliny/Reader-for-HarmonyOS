import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderThemeHost } from '../../../app/ReaderThemeHost';
import { ReaderNavigationAppearancePreferences } from '../../../app/ReaderNavigationAppearancePreferences';
import { ReaderControlPlacementPreferences } from '../../../app/ReaderControlPlacementPreferences';
import { ReaderSmartGesturePreferences } from '../../../app/ReaderSmartGesturePreferences';
import { ReaderTtsPrivacyPreferences } from '../../../app/ReaderTtsPrivacyPreferences';
import { ReaderSettingsGateway as ReaderSettingsStore } from '../../reading/application/ReaderSettingsGateway';
import { ReaderTtsPreferencesGateway } from '../../reading/application/ReaderTtsPreferencesGateway';
import { BookshelfViewModeHost } from '../../bookshelf/application/BookshelfFlowGateway';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitReadbackSummary } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt } from '../../../app/ReaderPersistedReceiptProjection';
import { effectiveReaderWideNavigationRail, isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { createDefaultReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import { createDefaultReaderTtsPreferencesSnapshot } from '../../../common/tts/ReaderTtsPreferencesState';
import { READER_REDUCE_MOTION_STORAGE_KEY, READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY } from '../../../ui/foundation/ReaderMotionPolicy';
import { watchReaderSystemReduceMotion } from '../../../platform/accessibility/ReaderSystemReduceMotion';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { createDefaultSettingsSnapshot, settingsAfterToggle, SettingsGateway, SettingsCacheCleanup, type GeneralSettingsKey,
  type SettingsSnapshot, type SettingsOperationProjection, type SettingsCacheCleanupSnapshot } from '../application/SettingsGateway';

export type SettingsRoute = 'settings' | 'bookshelfSettings';
interface SettingsOpening { owner: ReaderRuntimeOwner; route: SettingsRoute; identity: string; current: () => boolean; }

/** Presentation observes one route binding. The write lane drains accepted choices in order. */
@Observed
export class SettingsPresentation {
  snapshot: SettingsSnapshot = createDefaultSettingsSnapshot();
  operation: SettingsOperationProjection = { action: 'load' };
  cacheCleanup: SettingsCacheCleanupSnapshot | undefined;
  identity: string = '';
  homeScrollY: number = 0;
  private opening: SettingsOpening | undefined;
  private gateway: SettingsGateway | undefined;
  private confirmed: SettingsSnapshot | undefined;
  private unsubscribe: (() => void) | undefined;
  private stopSystemMotion: (() => void) | undefined;
  private systemMotion: boolean = false;
  private readonly lane: AsyncSerialLane = new AsyncSerialLane();
  private revision: number = 0;
  private write: number = 0;
  private resetting: boolean = false;
  private retrying: boolean = false;

  mount(owner: ReaderRuntimeOwner, changed: () => void): void {
    this.dispose();
    this.homeScrollY = 0;
    this.systemMotion = false;
    const gateway = new SettingsGateway(owner.getUIAbilityContext());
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
    if (freshHome && route === 'settings') this.homeScrollY = 0;
    if (route === 'settings') {
      this.cacheCleanup = SettingsCacheCleanup.use(owner).snapshot;
      void this.reconcileCache(identity, undefined);
    }
    const write = this.write;
    void this.lane.enqueue((): Promise<void> => this.load(opening, write));
  }
  isCurrent(identity: string): boolean {
    const opening = this.opening;
    return identity.length > 0 && opening?.identity === identity && opening.current() && ReaderRuntimeOwner.isCurrent(opening.owner);
  }
  paintIdentity(route: SettingsRoute): string { return this.opening?.route === route && this.isCurrent(this.identity) ? this.identity : ''; }
  rememberHomeScroll(identity: string, y: number): void {
    if (this.opening?.route === 'settings' && this.isCurrent(identity) && Number.isFinite(y)) this.homeScrollY = Math.max(0, y);
  }
  retire(): void { this.identity = ''; this.opening = undefined; }
  dispose(): void {
    this.retire();
    this.unsubscribe?.();
    this.stopSystemMotion?.();
    this.unsubscribe = undefined;
    this.stopSystemMotion = undefined;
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
    if (!retry) { void this.lane.enqueue((): Promise<void> => this.load(opening, this.write)); return; }
    if (!this.operation.canRetryAccepted || receipt?.facts.generation !== generation) return;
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
    const active = (): boolean => this.opening === opening && write === this.write && this.isCurrent(opening.identity);
    if (gateway === undefined || !active()) return;
    const previous = this.operation;
    this.operation = { action: previous.action, receipt: previous.receipt, canRetryAccepted: previous.canRetryAccepted,
      readFacts: projectOperationFacts({ phase: 'loading', generation: ++this.revision, value: this.snapshot }) };
    try {
      const snapshot = await gateway.load(active);
      if (!active()) return;
      this.snapshot = snapshot;
      this.operation = { action: previous.action, receipt: previous.receipt, canRetryAccepted: previous.canRetryAccepted,
        readFacts: projectOperationFacts({ phase: 'succeeded', generation: ++this.revision, value: snapshot }) };
      if (previous.receipt !== undefined) this.project(previous.action, previous.receipt.receipt.confirmation, 'succeeded');
    } catch (error) {
      if (!active()) return;
      this.operation = { action: previous.action, receipt: previous.receipt, canRetryAccepted: previous.canRetryAccepted,
        readFacts: projectOperationFacts({ phase: 'failed', generation: ++this.revision, value: this.snapshot,
          message: (error as Error).message, canRetry: true }) };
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
      if (this.opening?.owner === opening.owner) await this.load(this.opening, write);
    } catch (error) {
      if (write !== this.write || !ReaderRuntimeOwner.isCurrent(opening.owner)) return;
      this.snapshot = this.gateway?.current() ?? this.confirmed ?? createDefaultSettingsSnapshot();
      this.project(action, this.gateway?.pending() === true ? 'unknown' : evidence.confirmation(), 'failed', (error as Error).message);
    }
  }
  private project(action: string, confirmation: 'confirmed' | 'unknown' | 'undispatched',
    readback: 'reading' | 'failed' | 'succeeded', message?: string): void {
    this.operation = { action, readFacts: this.operation.readFacts, canRetryAccepted: action !== 'reset' && this.gateway?.pending() === true,
      receipt: projectPersistedReceipt({ generation: ++this.revision, confirmation, readback, value: this.snapshot,
        refreshError: message, canRetry: readback !== 'reading' && (confirmation === 'unknown' || readback === 'failed') }) };
  }
  restoreDefaults(identity: string): Promise<CommitReadbackSummary | undefined> {
    const opening = this.opening;
    const gateway = this.gateway;
    if (opening === undefined || gateway === undefined || !this.isCurrent(identity) || this.resetting || this.retrying)
      return Promise.resolve(undefined);
    this.resetting = true;
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(opening.owner);
    const write = ++this.write;
    return this.lane.enqueue(async (): Promise<CommitReadbackSummary | undefined> => {
      const evidence = new ReaderWriteEvidence();
      try {
        await ReaderThemeHost.prepareUserChange();
        if (!current()) return undefined;
        await this.save(opening, write, 'reset', async (accepted: ReaderWriteEvidence): Promise<SettingsSnapshot> => {
          accepted.dispatched();
          const snapshot = await gateway.reset(current);
          const stores: (() => Promise<void>)[] = [
            async (): Promise<void> => { await new ReaderSettingsStore(opening.owner).update(createDefaultReaderSettingsSnapshot(), true); },
            async (): Promise<void> => { await new ReaderTtsPreferencesGateway(opening.owner).update(createDefaultReaderTtsPreferencesSnapshot(), true); },
            async (): Promise<void> => { await BookshelfViewModeHost.instance.resetDefaults(opening.owner); },
            async (): Promise<void> => { await ReaderThemeHost.resetAppearanceDefaults(); },
            async (): Promise<void> => { await ReaderNavigationAppearancePreferences.resetDefaults(current); },
            async (): Promise<void> => { await ReaderControlPlacementPreferences.resetDefaults(); },
            async (): Promise<void> => { await ReaderSmartGesturePreferences.resetDefaults(current); },
            async (): Promise<void> => { await ReaderTtsPrivacyPreferences.resetDefaults(current); },
          ];
          for (const reset of stores) {
            if (!current()) throw new Error('设置宿主已切换');
            await reset();
          }
          if (!current()) throw new Error('设置宿主已切换');
          AppStorage.setOrCreate('readerBookshelfSelectedGroup', '');
          AppStorage.setOrCreate('readerBookshelfSourceFilter', 'all');
          AppStorage.setOrCreate('readerBookshelfContentFilter', 'all');
          accepted.confirmed();
          return snapshot;
        });
      } catch (error) { this.project('reset', evidence.confirmation(), 'failed', (error as Error).message); }
      finally { this.resetting = false; }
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
