import { clearReaderDirectoryBookStatesForRuntime } from '../features/reading/application/ReaderDirectoryNavigation';
import { readerForegroundWork, type ReaderSuspendDelayPort } from '../common/ReaderForegroundWork';
import { ReaderAutoBackupLifecycle, type ReaderAutoBackupRun } from '../common/ReaderAutoBackupLifecycle';
import type { ShelfBook } from './ReaderCoreGatewayTypes';
import { ReaderCoreGateway } from './ReaderCoreGateway';
import { registerRuntimeOwnerAccessors } from './ReaderRuntimeIdentity';
import { registerRuntimeRequestPort, type ReaderRuntimeRequestPort } from './ReaderRuntimePort';
import { readLibraryActivationState, type ReaderRuntimeOwnerPort } from '../common/ReaderRuntimeOwnerPort';
import { ReaderLibraryActivationScope, reconcileLibraryScopedIntents } from './ReaderLibraryActivationFence';
import { clearLibraryActivationCacheResets, flushRegisteredLibraryCaches, flushRuntimeCloseResets, registerLibraryActivationCacheReset } from './ReaderLibraryActivationRegistry';
import { ReaderRuntimeImageResources } from './ReaderRuntimeImageResources';
import { BookAcquisitionCoordinator } from '../features/reading/application/BookAcquisitionCoordinator';
import { BookRequestNotDispatchedError, type BookRequestOptions } from './BookRequestScheduler';
export { BookRequestNotDispatchedError as ReaderCoreNotDispatchedError } from './BookRequestScheduler';
import common from '@ohos.app.ability.common';
import { hilog } from '@kit.PerformanceAnalysisKit';
import {
  observeLiveDatabaseProofAsync,
  readLibraryBackupIdentityAsync,
  type JsonObject,
  type ReaderCoreResultEvent,
  type ReaderCoreRuntime,
  type ReaderLiveDatabaseProof,
  type RequestOptions,
} from '@reader/core-harmony';
import {
  ReaderHostRegistry,
  type ReaderJsonDocumentHost,
  type ReaderLocalBookHost,
  type ReaderSourceHost,
} from './ReaderHostRegistry';
import { errorMessageOf } from '../common/ErrorMessage';
import { HarmonySystemTtsHost } from '../platform/tts/HarmonySystemTtsHost';
import { HarmonyHttpTtsHost } from '../platform/tts/HarmonyHttpTtsHost';
import { HarmonyTtsHostRouter } from '../platform/tts/HarmonyTtsHostRouter';
import { HarmonyTtsMediaSession } from '../platform/tts/HarmonyTtsMediaSession';
import { HarmonyTtsBackgroundSession } from '../platform/tts/HarmonyTtsBackgroundSession';
import { ReadingBodyImageHost, type ReadingBodyImagePayload } from '../platform/reading-resources/ReadingBodyImageHost';
import { HttpExecuteHost } from '../platform/network/HttpExecuteHost';
import { CookieSessionStore } from '../platform/network/CookieSessionStore';
import { ReaderAppearanceStore } from '../features/reading/application/ReaderAppearanceStore';
import { ReaderAppearancePreferences } from './ReaderAppearancePreferences';
import { ReadingEntryPreparation } from '../features/reading/application/ReadingEntryPreparation';
import { releaseReadingEntryMemory } from '../features/reading/application/ReadingEntryHandoff';
import { ReaderStartupTrace } from '../common/ReaderStartupTrace';
import { MangaBookPresentation } from '../common/MangaBookPresentation';
import type { MangaOfflineProbeScope, MangaProbeSelectionMode } from './MangaOfflineNetworkProbe';
import { MangaChapterPreparationCoordinator, MangaRetainedTileCache } from '../features/manga/application/MangaSession';
import { MangaNeighborMemoryAdmission, notifyReaderMemoryTrim } from './ReaderMemoryTrim';
import type { ReaderWriteEvidence } from './ReaderWriteEvidence';
import type {
  SharedDownloadStorageGateway,
} from '../features/downloads/application/SharedDownloadStorageGateway';
import { flushReadingSessionProgress, freezeReadingSessionProgress } from '../features/reading/application/ReadingSessionProgressOwner';
import { readerHostCacheDirectory, type ReaderPublicFixtureScope } from '../common/diagnostics/ReaderPublicFixtureScope';
import { ReaderPublicFixtureBridge } from './ReaderPublicFixtureBridge';
import { ReaderMangaProbeRegistry } from './ReaderMangaProbeRegistry';
import { ReaderRuntimeDownloadsBridge } from './ReaderRuntimeDownloadsBridge';
import { ReaderRuntimeDirectExecutor } from './ReaderRuntimeDirectRequest';
import { readerCoreRequestTimeoutMs } from './ReaderCoreRequestTimeout';
import type { ReaderSystemFileOpenHost } from './composition/system-open/ReaderSystemFileOpenHost';
import type { ReaderLibraryAcquisitionBinding } from './composition/ReaderLibraryAcquisitionBinding';
import { startReaderCoreRuntime, type ReaderLegacySnapshotRecovery } from './ReaderRuntimeStartup';
import { ReaderBackgroundTaskCoordinator } from './ReaderBackgroundTaskCoordinator';
import { ReaderBackgroundTasks } from './ReaderBackgroundTasks';
import { ReadingRecordSuccessorHandoff } from '../features/reading/application/ReadingRecordGateway';
import { createReadingDownloadServices } from '../features/reading/application/ReadingDownloadServices';
import type { ReadingDownloadServicesPort } from '../common/reading/ReadingDownloadServices';
import { CoverDecodeGateway } from './library/CoverDecodeGateway';
import { MangaImageTransferHost } from '../platform/reading-resources/MangaImagePlatform';

export type { ReaderLiveDatabaseProof } from '@reader/core-harmony';
export type { ReaderLegacySnapshotRecovery } from './ReaderRuntimeStartup';

type RuntimeState = 'new' | 'starting' | 'ready' | 'closing' | 'closed';

interface SystemFileOpenHostEntry {
  lease: object;
  host: ReaderSystemFileOpenHost;
}

interface AbilityContextEntry {
  lease?: object;
  context: common.UIAbilityContext;
}

interface StartupRecoveryRunnerEntry {
  lease: object;
  run: () => Promise<void>;
}

// The SDK's generic 2s default is unsuitable; callers may still opt into a
// narrower explicit limit.
const LOG_DOMAIN = 0x5244;
// BEGIN bundled-source-integrity (managed by tools/refresh-source-supply-manifest.mjs)
const BUNDLED_RAW_FILE_SHA256 = 'f8edb36cfa5572656c65007736b33a533f5f808bbaa5bf001a5aacea4b6299d6';
// END bundled-source-integrity

const READER_HOST_CAPABILITIES: string[] = [
  'persistence.get',
  'persistence.put',
  'http.execute',
  'manga.resource.transfer',
  'cookie.get',
  'cookie.set',
  'webview.evaluateJavaScript',
  'browser.interactive',
  'captcha.verify',
  'source.action',
];

/**
 * Owns the one and only native Core runtime for the full application process.
 * Pages receive page state through gateways and never create or parse Core.
 */
export class ReaderRuntimeOwner implements ReaderRuntimeRequestPort, ReaderRuntimeOwnerPort {
  private static instance: ReaderRuntimeOwner | undefined = undefined;
  private static readonly readingRecordHandoff: ReadingRecordSuccessorHandoff = new ReadingRecordSuccessorHandoff();

  private readonly hostRegistry: ReaderHostRegistry;
  readonly jsonDocuments: ReaderJsonDocumentHost;
  readonly localBooks: ReaderLocalBookHost;
  readonly sourceHost: ReaderSourceHost;
  private readonly ttsRouter: HarmonyTtsHostRouter;
  private readonly activeTtsStoppers: Map<object, () => Promise<void>> = new Map<object, () => Promise<void>>();
  get ttsHost(): HarmonyTtsHostRouter { return this.liveTtsHost(); }
  readonly imageResources: ReaderRuntimeImageResources;
  readonly coverDecodeGateway: CoverDecodeGateway;
  readonly mangaProbes: ReaderMangaProbeRegistry;
  readonly downloads: ReaderRuntimeDownloadsBridge;
  private readonly downloadReadingServices: ReadingDownloadServicesPort = createReadingDownloadServices();
  private readonly directExecutor: ReaderRuntimeDirectExecutor;
  private readonly backgroundScheduler: ReaderBackgroundTaskCoordinator;
  readonly background: ReaderBackgroundTasks;
  private bookCoordinator: BookAcquisitionCoordinator | undefined = undefined;
  private entryPreparations: ReadingEntryPreparation | undefined = undefined;
  private coreProjectionBudget: number | undefined = undefined;
  private readonly mangaNeighborMemory: MangaNeighborMemoryAdmission = new MangaNeighborMemoryAdmission();
  private runtime: ReaderCoreRuntime | undefined = undefined;
  private appearanceStore: ReaderAppearanceStore | undefined = undefined;
  private startup: Promise<void> | undefined = undefined;
  /** Serializes background storage flushes with teardown. */
  private flushTail: Promise<void> = Promise.resolve();
  private closeTask: Promise<void> | undefined = undefined;
  private drainingReadingProgress: boolean = false;
  private drainingShelfRemoval: boolean = false;
  private postRecoveryBackgroundTasksStarted: boolean = false;
  private readonly activationScope: ReaderLibraryActivationScope = new ReaderLibraryActivationScope();
  private libraryOperations?: Promise<void>;
  private finishPendingShelfRemoval?: () => Promise<void>;
  private state: RuntimeState = 'new';
  private coreCapabilities: Set<string> = new Set<string>();
  private legacySnapshotRecoveryState: ReaderLegacySnapshotRecovery = 'none';
  private sourceManagementRevision: number = 0;
  private readonly sourceManagementObservers: Set<() => void> = new Set();

  get legacySnapshotRecovery(): ReaderLegacySnapshotRecovery { return this.legacySnapshotRecoveryState; }

  /** Teardown begins synchronously, while an admitted progress flush may still
   * use the existing Core runtime. No new owner or UI work may enter. */
  private acceptsNewWork(): boolean {
    return this.closeTask === undefined && this.state !== 'closing' && this.state !== 'closed';
  }

  private acceptsReadyWork(): boolean {
    return this.acceptsNewWork() && this.state === 'ready';
  }

  private acceptsDirectRequest(method: string, params: JsonObject): boolean {
    if (this.acceptsReadyWork()) return true;
    if (this.state !== 'ready') return false;
    if (this.drainingShelfRemoval) {
      return method === 'bookshelf.management.mutation.query' ||
        method === 'local_book.original.reclaim.verify';
    }
    return this.drainingReadingProgress && params['kind'] !== 'manga' &&
      (method === 'reading.progress.get' || method === 'reading.progress.update' ||
        method === 'reading.progress.operation.query' || method === 'read-record.accumulate' ||
        method === 'read-record.accumulate-receipt');
  }

  sourceManagementCatalogRevision(): number {
    return this.sourceManagementRevision;
  }

  observeSourceManagementChanges(listener: () => void): () => void {
    this.sourceManagementObservers.add(listener);
    return (): void => {
      this.sourceManagementObservers.delete(listener);
    };
  }

  private notifySourceManagementChanged(): void {
    this.sourceManagementRevision += 1;
    for (const listener of Array.from(this.sourceManagementObservers)) {
      try {
        listener();
      } catch (_) {
        // Source management UI refreshes must never break Core command completion.
      }
    }
  }

  supportsCoreCapability(capability: string): boolean { return this.coreCapabilities.has(capability); }

  systemFileOpenHost: ReaderSystemFileOpenHost | undefined = undefined;
  private readonly systemFileOpenHosts: SystemFileOpenHostEntry[] = [];
  private readonly abilityContexts: AbilityContextEntry[] = [];
  private readonly startupRecoveryRunners: StartupRecoveryRunnerEntry[] = [];
  private startupRecoveryGate: (() => Promise<void>) | undefined = undefined;
  private startupRecoveryCoreStarted: boolean = false;
  activeLibraryAcquisition: ReaderLibraryAcquisitionBinding | undefined = undefined;
  /** Number of live UIAbility instances sharing this process runtime. */
  private abilityLeases: number = 0;
  private autoBackup?: ReaderAutoBackupLifecycle;
  private closingAutoBackup?: Promise<void>;
  /** A successor never starts platform hosts before its predecessor is closed. */
  private readonly predecessorClose: Promise<void>;
  /** Fixed at process-owner construction; never a persisted user setting. */
  readonly optionalEntryMemoryEnabled: boolean;
  private readonly fixtures: ReaderPublicFixtureBridge;

  private constructor(context: common.UIAbilityContext, predecessorClose: Promise<void> = Promise.resolve(),
    disableOptionalEntryMemory: boolean = false, mangaOfflineScope?: MangaOfflineProbeScope,
    mangaReadingScope?: MangaOfflineProbeScope, mangaSelectionMode?: MangaProbeSelectionMode,
    publicFixture?: ReaderPublicFixtureScope) {
    this.predecessorClose = predecessorClose;
    registerLibraryActivationCacheReset((): void => {
      if (ReaderRuntimeOwner.isCurrent(this)) {
        clearReaderDirectoryBookStatesForRuntime(this);
        MangaBookPresentation.resetForOwner(this);
      }
    }, this);
    this.optionalEntryMemoryEnabled = !disableOptionalEntryMemory;
    this.fixtures = new ReaderPublicFixtureBridge(publicFixture,
      (): boolean => this.acceptsReadyWork() && ReaderRuntimeOwner.isCurrent(this));
    this.mangaProbes = new ReaderMangaProbeRegistry((): ReadingBodyImageHost => ReadingBodyImageHost.instance,
      (label: string, state: string): void => hilog.info(LOG_DOMAIN, 'Reader', label, state),
      mangaOfflineScope, mangaReadingScope, mangaSelectionMode);
    this.hostRegistry = new ReaderHostRegistry(context, this.mangaProbes.network, publicFixture,
      (): boolean => this.fixtures.searchHttpReady(),
      (): boolean => this.acceptsNewWork(), this);
    this.jsonDocuments = this.hostRegistry;
    this.localBooks = this.hostRegistry.localBooks;
    this.sourceHost = this.hostRegistry;
    this.ttsRouter = new HarmonyTtsHostRouter(
      new HarmonySystemTtsHost(),
      new HarmonyHttpTtsHost(this),
      new HarmonyTtsMediaSession(context),
      new HarmonyTtsBackgroundSession(context),
      (): boolean => AppStorage.get<boolean>('readerAppForeground') !== false,
    );
    this.downloads = new ReaderRuntimeDownloadsBridge({
      runtime: this,
      shelf: (current: () => boolean, background: boolean): Promise<ShelfBook[]> =>
        new ReaderCoreGateway(this).loadDownloadShelf(current, background),
      storage: (): typeof this.imageResources.storage => this.imageResources.storage,
      isCurrentReady: (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.acceptsReadyWork(),
      request: (method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> =>
        this.request(method, params, options),
    });
    this.imageResources = new ReaderRuntimeImageResources(context, {
      request: (method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> =>
        this.request(method, params, options),
      fetchImageBytes: (request: JsonObject, current: () => boolean): Promise<Uint8Array> =>
        this.hostRegistry.fetchReadingImageBytes(request, current),
      captureMangaContentValidity: (sourceId: string, bookId: string): (() => boolean) => {
        const contentCurrent = this.readingEntryPreparations().captureMangaImageContentValidity(sourceId, bookId);
        return (): boolean => this.acceptsNewWork() && contentCurrent();
      },
      downloadStorage: (): SharedDownloadStorageGateway | undefined => this.downloads.currentStorageGateway(),
      retired: (): boolean => !this.acceptsNewWork(),
    }, this.mangaProbes);
    this.downloads.getDownloadStorageGateway();
    if (typeof context.cacheDir === 'string' && context.cacheDir.trim().length > 0) {
      MangaImageTransferHost.instance.coverStore.configure(readerHostCacheDirectory(context.cacheDir));
    }
    this.coverDecodeGateway = new CoverDecodeGateway(this, MangaImageTransferHost.instance.coverStore,
      (transferId: string): void => MangaImageTransferHost.instance.releaseCoverPending(transferId));
    this.backgroundScheduler = new ReaderBackgroundTaskCoordinator();
    const readingRecordCurrent = (): boolean => this.activationScope.isCurrent() &&
      (this.drainingReadingProgress || ReaderRuntimeOwner.isCurrent(this) && this.acceptsReadyWork());
    this.background = new ReaderBackgroundTasks({
      scheduler: this.backgroundScheduler, runtime: this, host: this.hostRegistry,
      fixtures: this.fixtures, downloads: this.downloads, activation: this.activationScope,
      ready: (): boolean => this.acceptsReadyWork(),
      current: (): boolean => ReaderRuntimeOwner.isCurrent(this),
      readingRecordCurrent,
      readingRecordSuccessor: {
        handoff: ReaderRuntimeOwner.readingRecordHandoff,
        readIdentity: () => this.readLibraryBackupIdentityWhile(readingRecordCurrent),
      },
      requestBundledSource: (params, options) => this.requestBook('source.supply', params, options, 'background'),
      onBundledSourcesChanged: (sourceIds: string[]): void => {
        this.bookAcquisitions().bundledSourcesChanged(sourceIds);
        this.notifySourceManagementChanged();
      },
      trackLibraryTask: (task: Promise<void>): Promise<void> => this.trackLibraryOperation(task),
      bundledSourceSha256: BUNDLED_RAW_FILE_SHA256,
    });
    this.directExecutor = new ReaderRuntimeDirectExecutor({
      host: this.hostRegistry,
      images: this.imageResources,
      mangaProbes: this.mangaProbes,
      start: (): Promise<void> => this.start(),
      currentRuntime: (): ReaderCoreRuntime | undefined => this.runtime,
      isReady: (method: string, params: JsonObject): boolean => this.acceptsDirectRequest(method, params),
      readingEntryPreparations: (): ReadingEntryPreparation => this.readingEntryPreparations(),
      waitForDownloadStorageIdle: (): Promise<void> => this.downloads.waitForDownloadStorageIdle(),
      closeMangaPreparation: (): Promise<void> => MangaChapterPreparationCoordinator.forRuntime(this).close(),
      advancePreparationIntentEpoch: (): void => this.readingEntryPreparations().advanceIntentEpoch(),
      wakeReadingPreparations: (): void => this.readingEntryPreparations().wakeReadingPreparations(),
      notifySourceManagementChanged: (): void => this.notifySourceManagementChanged(),
      withLibraryReplacement: (work, originalLibraryIsSafe) => this.withLibraryReplacement(work, originalLibraryIsSafe),
    });
    this.mangaProbes.bindReadingBody();
  }

  static install(context: common.UIAbilityContext, disableOptionalEntryMemory: boolean = false,
    mangaOfflineScope?: MangaOfflineProbeScope, mangaReadingScope?: MangaOfflineProbeScope,
    mangaSelectionMode?: MangaProbeSelectionMode, publicFixture?: ReaderPublicFixtureScope, abilityLease?: object): ReaderRuntimeOwner {
    const current = ReaderRuntimeOwner.instance;
    if (current === undefined || current.closeTask !== undefined || current.state === 'closed') {
      const predecessorClose = current?.closeTask ?? Promise.resolve();
      if (current !== undefined) clearReaderDirectoryBookStatesForRuntime(current);
      ReaderRuntimeOwner.instance = new ReaderRuntimeOwner(context, predecessorClose, disableOptionalEntryMemory,
        mangaOfflineScope, mangaReadingScope, mangaSelectionMode, publicFixture);
      ReaderRuntimeOwner.instance.recordAbilityContext(abilityLease, context);
      if (disableOptionalEntryMemory) {
        ReaderRuntimeOwner.instance.readingEntryPreparations().releaseOptionalMemory();
        releaseReadingEntryMemory(ReaderRuntimeOwner.instance);
      }
    } else {
      current.recordAbilityContext(abilityLease, context);
      current.attachAbilityContextToHosts(context);
      if (typeof context.cacheDir === 'string' && context.cacheDir.trim().length > 0) {
        MangaImageTransferHost.instance.coverStore.configure(readerHostCacheDirectory(context.cacheDir));
      }
      current.mangaProbes.network?.release('ability-reinstalled');
    }
    const owner = ReaderRuntimeOwner.instance;
    if (abilityLease === undefined || readerForegroundWork(owner).registerAbility(abilityLease)) owner.abilityLeases += 1;
    return owner;
  }

  private recordAbilityContext(lease: object | undefined, context: common.UIAbilityContext): void {
    if (lease !== undefined) {
      for (let i = this.abilityContexts.length - 1; i >= 0; i -= 1) {
        if (this.abilityContexts[i].lease === lease) this.abilityContexts.splice(i, 1);
      }
    }
    this.abilityContexts.push({ lease, context });
  }

  private attachAbilityContextToHosts(context: common.UIAbilityContext): void {
    this.hostRegistry.attachAbilityContext(context);
    this.ttsRouter.attachAbilityContext(context);
    this.imageResources.attachAbilityContext(context);
  }

  installSystemFileOpenHost(lease: object, host: ReaderSystemFileOpenHost): void {
    let previousForLease: ReaderSystemFileOpenHost | undefined = undefined;
    for (let i = this.systemFileOpenHosts.length - 1; i >= 0; i -= 1) {
      if (this.systemFileOpenHosts[i].lease === lease) {
        previousForLease = this.systemFileOpenHosts[i].host;
        this.systemFileOpenHosts.splice(i, 1);
      }
    }
    this.systemFileOpenHosts.push({ lease, host });
    this.systemFileOpenHost = host;
    if (previousForLease !== undefined && previousForLease !== host) {
      previousForLease.dispose();
    }
  }

  releaseSystemFileOpenHost(lease: object, host: ReaderSystemFileOpenHost): void {
    for (let i = this.systemFileOpenHosts.length - 1; i >= 0; i -= 1) {
      const entry = this.systemFileOpenHosts[i];
      if (entry.lease === lease && entry.host === host) {
        this.systemFileOpenHosts.splice(i, 1);
      }
    }
    // Restore the surviving live Ability's host BEFORE disposing this host so
    // any navigation observer bound here rebinds to a live queue cleanly.
    if (this.systemFileOpenHost === host) {
      this.systemFileOpenHost = this.systemFileOpenHosts.length > 0
        ? this.systemFileOpenHosts[this.systemFileOpenHosts.length - 1].host
        : undefined;
    }
    host.dispose();
  }

  registerStartupRecovery(lease: object, run: () => Promise<void>): void {
    this.unregisterStartupRecovery(lease);
    this.startupRecoveryRunners.push({ lease, run });
  }

  unregisterStartupRecovery(lease: object): void {
    for (let i = this.startupRecoveryRunners.length - 1; i >= 0; i -= 1) {
      if (this.startupRecoveryRunners[i].lease === lease) {
        this.startupRecoveryRunners.splice(i, 1);
      }
    }
  }

  installStartupRecoveryGate(createGate: (run: () => Promise<void>) => () => Promise<void>): void {
    if (this.startupRecoveryGate !== undefined) return;
    this.startupRecoveryGate = createGate(async (): Promise<void> => {
      if (!ReaderRuntimeOwner.isCurrent(this)) {
        throw new Error('CONFIGURATION_OWNER_CHANGED');
      }
      const entry = this.startupRecoveryRunners.length > 0
        ? this.startupRecoveryRunners[this.startupRecoveryRunners.length - 1]
        : undefined;
      if (entry === undefined) {
        throw new Error('CONFIGURATION_OWNER_CHANGED');
      }
      await entry.run();
      if (!ReaderRuntimeOwner.isCurrent(this)) {
        throw new Error('CONFIGURATION_OWNER_CHANGED');
      }
    });
  }

  ensureStartupRecovery(): Promise<void> {
    if (this.startupRecoveryGate === undefined) {
      return Promise.reject(new Error('CONFIGURATION_OWNER_CHANGED'));
    }
    return this.startupRecoveryGate();
  }

  markStartupCoreStarted(): void {
    this.startupRecoveryCoreStarted = true;
  }

  hasStartupCoreStarted(): boolean {
    return this.startupRecoveryCoreStarted;
  }

  hasOtherLiveAbilities(): boolean {
    return this.abilityLeases > 1;
  }

  hasForegroundAbility(): boolean { return readerForegroundWork(this).isForeground(); }

  setAbilityForeground(lease: object, foreground: boolean): boolean {
    if (!ReaderRuntimeOwner.isCurrent(this) || !this.acceptsNewWork() ||
      !readerForegroundWork(this).setAbilityForeground(lease, foreground)) return false;
    this.readingEntryPreparations().setForeground(this.hasForegroundAbility());
    return true;
  }

  configureAutoBackup(port: ReaderSuspendDelayPort, report: (error: Error) => void, run?: ReaderAutoBackupRun): void {
    if (this.autoBackup !== undefined || !ReaderRuntimeOwner.isCurrent(this) || !this.acceptsNewWork()) return;
    this.autoBackup = new ReaderAutoBackupLifecycle(readerForegroundWork(this), port, report,
      (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.acceptsNewWork(), run);
  }

  static directoryStateOwner(): ReaderRuntimeOwner | undefined { return ReaderRuntimeOwner.instance; }

  admitsDirectoryState(): boolean { return ReaderRuntimeOwner.isCurrent(this) && this.acceptsNewWork(); }

  /** Identity-only admission for late callbacks. Teardown means false; callers
   * that require an installed owner still use the throwing current() getter. */
  static isCurrent(owner: ReaderRuntimeOwner): boolean {
    return ReaderRuntimeOwner.instance === owner;
  }

  isCurrentPublicFixture(fixture: ReaderPublicFixtureScope): boolean {
    return this.fixtures.isCurrent(fixture);
  }

  confirmPublicSearchHttpFixture(fixture: ReaderPublicFixtureScope, sourceSwitch: boolean = false): void {
    this.fixtures.confirmSearchHttp(fixture, sourceSwitch);
  }

  static current(): ReaderRuntimeOwner {
    if (ReaderRuntimeOwner.instance === undefined) {
      throw new Error('ReaderRuntimeOwner must be installed by EntryAbility');
    }
    return ReaderRuntimeOwner.instance;
  }

  /** Theme preferences share platform storage with the previous Ability.
   * Loading a successor snapshot is subject to the same close boundary as
   * native startup; a rejected close never silently admits new writes. */
  async waitForPredecessorClose(): Promise<void> {
    try {
      await this.predecessorClose;
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Predecessor runtime close failed before successor admission: %{private}s',
        errorMessageOf(error));
    }
    if (this.state === 'closing' || this.state === 'closed') {
      throw new Error('Reader Host was closed before successor admission');
    }
  }

  async start(): Promise<void> {
    if ((this.closeTask !== undefined && this.state !== 'ready') || this.state === 'closing' || this.state === 'closed') {
      throw new Error('Reader Core runtime is no longer available after teardown');
    }
    if (this.state === 'ready') {
      return;
    }
    if (this.startup !== undefined) {
      return this.startup;
    }
    this.state = 'starting';
    this.startup = this.startAfterPredecessor();
    try {
      await this.startup;
    } catch (error) {
      if (this.state === 'starting') {
        this.state = 'new';
      }
      throw error;
    } finally {
      this.startup = undefined;
    }
  }

  /** Release one UIAbility lease; only the final owner tears the runtime down. */
  async release(lease?: object): Promise<void> {
    if (lease !== undefined) {
      const work = readerForegroundWork(this);
      if (!work.hasAbility(lease)) return;
      if (this.abilityLeases === 1) this.autoBackup?.beginDrain();
      const wasForeground = work.isForeground();
      work.releaseAbility(lease);
      this.unregisterStartupRecovery(lease);
      const previousTop = this.abilityContexts.length > 0
        ? this.abilityContexts[this.abilityContexts.length - 1].context
        : undefined;
      for (let i = this.abilityContexts.length - 1; i >= 0; i -= 1) {
        if (this.abilityContexts[i].lease === lease) this.abilityContexts.splice(i, 1);
      }
      const nextTop = this.abilityContexts.length > 0
        ? this.abilityContexts[this.abilityContexts.length - 1].context
        : undefined;
      if (this.abilityLeases > 1 && nextTop !== undefined && nextTop !== previousTop &&
        ReaderRuntimeOwner.isCurrent(this) && this.acceptsNewWork()) {
        this.attachAbilityContextToHosts(nextTop);
      }
      if (this.abilityLeases > 1 && wasForeground !== work.isForeground() &&
        ReaderRuntimeOwner.isCurrent(this) && this.acceptsNewWork())
        this.readingEntryPreparations().setForeground(work.isForeground());
    }
    if (this.abilityLeases > 0) {
      this.abilityLeases -= 1;
    }
    if (this.abilityLeases > 0) {
      return;
    }
    await this.close();
  }

  bookAcquisitions(): BookAcquisitionCoordinator {
    if (this.bookCoordinator === undefined) {
      this.bookCoordinator = new BookAcquisitionCoordinator(
        (method: string, params: JsonObject, options: BookRequestOptions): Promise<ReaderCoreResultEvent> =>
          this.directExecutor.execute(method, params, options),
        (capability: string): boolean => this.supportsCoreCapability(capability),
        this,
      );
    }
    return this.bookCoordinator;
  }

  private shouldTrackLocalRequest(method: string): boolean {
    return method === 'reading.progress.update' ||
      method === 'read-record.accumulate' ||
      method === 'runtime.storage.flush';
  }

  async request(method: string, params: JsonObject = {}, options: BookRequestOptions = {}): Promise<ReaderCoreResultEvent> {
    if (this.state === 'closing' && this.runtime !== undefined &&
      (method === 'manga.cache.materialization.abort' || method === 'manga.session.release')) {
      return this.runtime.request(method, params, { ...options, timeoutMs: options.timeoutMs ?? readerCoreRequestTimeoutMs(method) });
    }
    const dispatch = (): Promise<ReaderCoreResultEvent> => this.bookAcquisitions().request(method, params, options);
    const result = this.shouldTrackLocalRequest(method) ? readerForegroundWork(this).trackLocal(dispatch) : dispatch();
    return this.fixtures.hasPublicFixture() ? this.fixtures.deliverRead(method, params, result, options.shouldCancel) : result;
  }

  async requestBook(method: string, params: JsonObject = {}, options: RequestOptions = {},
    priority: 'foreground' | 'background' = 'foreground'): Promise<ReaderCoreResultEvent> {
    if (this.state === 'closing' && this.runtime !== undefined &&
      (method === 'manga.cache.materialization.abort' || method === 'manga.session.release')) {
      return this.runtime.request(method, params, { ...options, timeoutMs: options.timeoutMs ?? readerCoreRequestTimeoutMs(method) });
    }
    const dispatch = (): Promise<ReaderCoreResultEvent> => this.bookAcquisitions().request(method, params, options, priority);
    return this.shouldTrackLocalRequest(method) ? readerForegroundWork(this).trackLocal(dispatch) : dispatch();
  }

  async readPreparedEntryAsync(params: JsonObject): Promise<JsonObject> {
    const trace = ReaderStartupTrace.current();
    const entryId = trace?.currentEntryId() ?? 0;
    const traceStartedAt = trace?.begin('reader.prepared-storage', entryId) ?? -1;
    const runtime = this.runtime;
    const activationCurrent = this.currentLibraryActivationChecker();
    const current = (): boolean => this.acceptsReadyWork() && this.runtime === runtime &&
      ReaderRuntimeOwner.isCurrent(this) && activationCurrent();
    const unavailable: JsonObject = { kind: 'unavailable', sourceId: params['sourceId'], bookId: params['bookId'],
      reason: 'runtimeClosed' };
    if (runtime === undefined || !current() || !this.supportsCoreCapability('reading.entry.firstFrame.v1')) {
      trace?.end('reader.prepared-storage', traceStartedAt, 'unavailable.runtimeClosed', entryId);
      return unavailable;
    }
    // Use the dedicated storage read without starting the runtime or joining the command queue.
    const started = Date.now();
    let result = unavailable;
    try {
      const prepared = await runtime.readPreparedEntryAsync(params);
      if (current()) result = prepared;
    } catch (error) {
      if (current()) {
        trace?.end('reader.prepared-storage', traceStartedAt, 'failed', entryId);
        throw error;
      }
    }
    const kind = String(result['kind'] ?? '');
    // Only the unavailable branch validates reason against the SDK's closed set.
    const reason = kind === 'unavailable' ? String(result['reason'] ?? '') : '';
    trace?.end('reader.prepared-storage', traceStartedAt, `${kind}.${reason}`, entryId);
    hilog.info(LOG_DOMAIN, 'Reader', 'PERF reader-entry prepared-storage kind=%{public}s reason=%{public}s elapsedMs=%{public}d',
      kind, reason, Math.max(0, Date.now() - started));
    return result;
  }

  readingDownloadServices(): ReadingDownloadServicesPort {
    return this.downloadReadingServices;
  }

  readingEntryPreparations(): ReadingEntryPreparation {
    if (this.entryPreparations === undefined) {
      this.entryPreparations = new ReadingEntryPreparation(this, this.optionalEntryMemoryEnabled, {
        retired: (): boolean => !this.acceptsNewWork(),
        foregroundEntered: (): void => this.background.foregroundEntered(),
        maintainMangaExpiry: (): void => {
          if (!this.postRecoveryBackgroundTasksStarted) return;
          this.backgroundScheduler.runSingleFlight('mangaExpiry',
            (): Promise<void> => this.downloads.getDownloadStorageGateway().maintainRoutineMangaExpiry(
              (): Promise<void> => this.imageResources.storage.maintainMangaStorage('expiry')),
            (error: Error): void => hilog.warn(LOG_DOMAIN, 'Reader', 'Manga cache maintenance: %{private}s', error.message));
        },
        networkChanged: (): void => {
          this.bookCoordinator?.visibilityChanged();
          MangaChapterPreparationCoordinator.forRuntime(this).networkChanged();
        },
        downloadStorage: () => this.downloads.getDownloadStorageGateway(),
      });
    }
    return this.entryPreparations;
  }

  trimMemory(level: 'background' | 'moderate' | 'low' | 'critical'): void {
    if (!ReaderRuntimeOwner.isCurrent(this) || !this.acceptsNewWork()) return;
    if (level === 'background') this.downloads.stopScheduledMaintenance?.();
    this.readingEntryPreparations().releaseOptionalMemory();
    releaseReadingEntryMemory(this);
    if (level !== 'background') {
      const targetBytes = level === 'critical' ? 0 : (level === 'low' ? 4 : 12) * 1024 * 1024;
      if (this.coreProjectionBudget === undefined || targetBytes < this.coreProjectionBudget) {
        this.applyCoreProjectionBudget(targetBytes);
      }
      this.mangaNeighborMemory.update(level);
      MangaRetainedTileCache.setMemoryBudget(level === 'moderate' ? 'normal' : level, this);
      if (level !== 'moderate') {
        MangaChapterPreparationCoordinator.forRuntime(this).trimOptionalAdjacentPreparation();
        this.imageResources.retireInvalidDisplaySessions();
      }
    }
    MangaRetainedTileCache.trimUnprotectedAll(this);
    try { notifyReaderMemoryTrim(); } catch (_) { /* Trim observer failures must not abort background storage flushes. */ }
    this.imageResources.trimVerifiedImageFacts();
  }

  restoreCoreMemoryBudget(): void {
    if (!ReaderRuntimeOwner.isCurrent(this) || !this.acceptsNewWork() || this.coreProjectionBudget === undefined) return;
    this.applyCoreProjectionBudget(undefined);
  }

  private applyCoreProjectionBudget(targetBytes: number | undefined): void {
    try {
      this.runtime?.trimMemory(targetBytes);
      this.coreProjectionBudget = targetBytes;
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Core projection cache trim failed: %{private}s', errorMessageOf(error));
    }
  }

  async flush(): Promise<void> {
    return readerForegroundWork(this).trackLocal(async (): Promise<void> => {
      const previousFlush = this.flushTail;
      let releaseFlush: (() => void) | undefined = undefined;
      this.flushTail = new Promise<void>((resolve: () => void): void => {
        releaseFlush = resolve;
      });
      try {
        // A failed earlier flush must not strand this queue (and teardown) behind
        // an unresolved successor. Preserve that earlier caller's rejection but
        // always release this slot in `finally`.
        await previousFlush;
        try {
          const runtime = this.runtime;
          if (runtime !== undefined && this.acceptsReadyWork()) {
            try {
              await Promise.all([flushReadingSessionProgress(this), this.background.flushReadingRecord()]);
            } finally {
              await runtime.request('runtime.storage.flush', {}, { timeoutMs: readerCoreRequestTimeoutMs('runtime.storage.flush') });
            }
          }
        } finally {
          try {
            if (this.appearanceStore !== undefined) await this.appearanceStore.flush();
          } finally {
            await CookieSessionStore.instance.flushPendingPersist();
          }
        }
      } finally {
        if (releaseFlush !== undefined) {
          releaseFlush();
        }
      }
    });
  }

  /**
   * Exposes the stored UIAbilityContext for Host-side persistence
   * (e.g. app-level settings stored via HarmonyOS Preferences). Core
   * itself does not own app-level settings, so this is intentionally
   * kept separate from the Core protocol boundary.
   */
  getUIAbilityContext(): common.UIAbilityContext {
    return this.hostRegistry.getContext();
  }

  private liveTtsHost(): HarmonyTtsHostRouter {
    if (!this.acceptsNewWork()) throw new Error('Reader system TTS Host is no longer available after teardown');
    return this.ttsRouter;
  }

  readLibraryBackupIdentity(): Promise<{ libraryId: string; writerInstanceId: string } | undefined> {
    return this.readLibraryBackupIdentityWhile((): boolean => ReaderRuntimeOwner.isCurrent(this) && this.acceptsReadyWork());
  }

  private async readLibraryBackupIdentityWhile(current: () => boolean): Promise<{ libraryId: string; writerInstanceId: string } | undefined> {
    const filesDir = this.hostRegistry.getContext().filesDir;
    const directory = this.fixtures.dataDirectory(filesDir);
    if (directory === undefined) throw new Error('Reader library identity directory unavailable');
    return readLibraryBackupIdentityAsync(directory, current);
  }

  currentLibraryActivationChecker(): () => boolean {
    return this.activationScope.current();
  }

  isLibraryReplacementInProgress(): boolean { return !this.activationScope.isCurrent(); }

  libraryReplacementSettled(): Promise<void> | undefined {
    return this.isLibraryReplacementInProgress() ? this.libraryOperations : undefined;
  }

  registerActiveTtsStopper(owner: object, stop: () => Promise<void>): () => void {
    this.activeTtsStoppers.set(owner, stop);
    return (): void => {
      if (this.activeTtsStoppers.get(owner) === stop) {
        this.activeTtsStoppers.delete(owner);
      }
    };
  }

  private async stopRegisteredTtsStoppers(reason: string): Promise<void> {
    const stoppers = Array.from(this.activeTtsStoppers.values());
    for (const stop of stoppers) {
      try {
        await stop();
      } catch (error) {
        hilog.warn(LOG_DOMAIN, 'Reader', 'TTS coordinator stop warning %{private}s: %{private}s',
          reason, errorMessageOf(error));
      }
    }
  }

  private async stopActiveTtsForLibraryReplacement(): Promise<void> {
    await this.stopRegisteredTtsStoppers('before library replacement');
    try {
      await this.ttsRouter.stop?.();
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'TTS stop warning before library replacement: %{private}s', errorMessageOf(error));
    }
    try {
      await this.ttsRouter.deactivateAudioSession?.();
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'TTS audio session release warning before library replacement: %{private}s',
        errorMessageOf(error));
    }
  }

  private async withLibraryReplacement(work: (confirm: () => Promise<void>, current: () => boolean) => Promise<ReaderCoreResultEvent>,
    originalLibraryIsSafe: () => boolean): Promise<ReaderCoreResultEvent> {
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.closeTask === undefined;
    if (current() && !this.isLibraryReplacementInProgress()) {
      await this.finishShelfRemovalBeforeRetirement();
      await this.background.flushReadingRecord();
    }
    while (this.libraryOperations !== undefined && !this.isLibraryReplacementInProgress()) await this.libraryOperations;
    if (!current()) throw new BookRequestNotDispatchedError('Reader library replacement was retired');
    const release = this.activationScope.holdForRestore();
    if (release === undefined) throw new BookRequestNotDispatchedError('A library replacement is already in progress');
    this.downloads.stopScheduledMaintenance?.();
    return this.trackLibraryOperation((async (): Promise<ReaderCoreResultEvent> => {
      let reconciled = false;
      try {
        await this.stopActiveTtsForLibraryReplacement();
        return await work(async (): Promise<void> => {
          await this.reconcileLibraryActivationFence(true);
          reconciled = true;
        }, current);
      } finally {
        const retire = !originalLibraryIsSafe();
        release(retire);
        if (retire && current()) {
          if (reconciled) void this.background.drainLegacyReadingProgress();
          else this.resetLibraryActivationCaches();
        }
      }
    })());
  }

  private resetLibraryActivationCaches(): void {
    flushRegisteredLibraryCaches((error: unknown): void => {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Library activation cache reset warning: %{private}s', errorMessageOf(error));
    }, this);
  }

  async reconcileLibraryActivationFence(quarantineUnscopedOnRestore: boolean = false): Promise<string[]> {
    // The caller has already confirmed the Core replacement on this path.
    // Retire prior work before reading identity or recovery sidecars.
    const active = this.activationScope.isCurrent();
    if (quarantineUnscopedOnRestore && active) this.activationScope.rotate();
    const activation = await readLibraryActivationState(this);
    if (activation.status !== 'ok' || activation.identity === undefined) {
      if (quarantineUnscopedOnRestore) {
        if (ReaderRuntimeOwner.isCurrent(this)) this.resetLibraryActivationCaches();
        throw new Error(`Library activation identity unavailable after restore: ${activation.reason ?? 'unknown'}`);
      }
      return [];
    }
    const quarantined = await reconcileLibraryScopedIntents(
      this.hostRegistry.getContext().filesDir,
      activation.identity,
      quarantineUnscopedOnRestore,
      this,
    );
    if (!quarantineUnscopedOnRestore && quarantined.length > 0) this.activationScope.rotate();
    if (active && (quarantined.length > 0 || quarantineUnscopedOnRestore))
      void this.background.drainLegacyReadingProgress();
    return quarantined;
  }

  async observeLiveDatabaseProof(): Promise<ReaderLiveDatabaseProof | undefined> {
    const filesDir = this.hostRegistry.getContext().filesDir;
    const directory = this.fixtures.dataDirectory(filesDir);
    if (directory === undefined) return undefined;
    return observeLiveDatabaseProofAsync(directory, (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.acceptsReadyWork());
  }

  getAppearanceStore(): ReaderAppearanceStore {
    if (this.appearanceStore === undefined) {
      this.appearanceStore = new ReaderAppearanceStore(
        new ReaderAppearancePreferences((): common.UIAbilityContext => this.hostRegistry.getContext()),
      );
    }
    return this.appearanceStore;
  }

  async releaseLocalBookAsset(
    bookId: string,
    originalLibrary?: () => boolean,
    beforeUnlink?: () => Promise<boolean>,
  ): Promise<void> {
    // A tracked removal with an exact Core receipt may finish while its Runtime drains.
    const current = originalLibrary === undefined
      ? ReaderRuntimeOwner.isCurrent(this) && this.acceptsReadyWork() && this.activationScope.isCurrent()
      : this.libraryOperations !== undefined && this.runtime !== undefined && originalLibrary();
    if (!current) throw new Error('BOOKSHELF_REMOVAL_CLEANUP_RETIRED');
    return this.trackLibraryOperation(this.hostRegistry.localBooks.releaseLocalBookAsset(bookId, beforeUnlink));
  }

  trackLibraryOperation<T>(task: Promise<T>, finishShelfRemoval?: () => Promise<void>): Promise<T> {
    if (finishShelfRemoval !== undefined) this.finishPendingShelfRemoval = finishShelfRemoval;
    const pending: Promise<void> = Promise.allSettled([this.libraryOperations, task]).then((): void => {
      if (this.libraryOperations === pending) this.libraryOperations = undefined;
    });
    this.libraryOperations = pending;
    return task;
  }

  private async finishShelfRemovalBeforeRetirement(): Promise<void> {
    while (this.libraryOperations !== undefined) await this.libraryOperations;
    if (this.finishPendingShelfRemoval !== undefined) await this.trackLibraryOperation(this.finishPendingShelfRemoval());
  }

  /**
   * Persist an opaque local-import cleanup token after the shelf commit. This
   * is deliberately a Host-only operation; callers never receive the queue
   * path or token contents back.
   */
  async enqueuePendingLocalImportFinalize(rollbackToken: JsonObject): Promise<void> {
    // Host app-private storage remains valid during teardown; allowing this
    // write while the Core runtime is closing closes the last crash window
    // between the visible shelf commit and the deferred cleanup enqueue.
    await this.hostRegistry.localBooks.enqueuePendingLocalImportFinalize(rollbackToken);
  }

  async close(): Promise<void> {
    if (this.closeTask !== undefined) return this.closeTask;
    if (this.state === 'closed') return;
    MangaImageTransferHost.instance.releaseAllCoverPending();
    const autoBackup = this.autoBackup;
    autoBackup?.beginDrain();
    this.closingAutoBackup = autoBackup?.waitForIdle().catch((error: unknown): void => {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Auto backup teardown drain failed: %{private}s', errorMessageOf(error));
    });
    freezeReadingSessionProgress(this);
    this.drainingReadingProgress = this.state === 'ready';
    this.closeTask = readerForegroundWork(this).trackLocal(async (): Promise<void> => {
      try {
        await this.closeAfterReadingProgress();
      } finally {
        const autoBackup = this.autoBackup;
        this.autoBackup = undefined;
        autoBackup?.close();
      }
    });
    return this.closeTask;
  }

  private async closeAfterReadingProgress(): Promise<void> {
    try {
      const settled = await Promise.allSettled([
        this.state === 'ready' ? flushReadingSessionProgress(this, true) : Promise.resolve(),
        this.background.stop(),
      ]);
      for (const result of settled) if (result.status === 'rejected')
        hilog.warn(LOG_DOMAIN, 'Reader', 'Reading teardown flush failed: %{private}s', errorMessageOf(result.reason));
    } finally {
      this.drainingReadingProgress = false;
    }
    this.drainingShelfRemoval = this.state === 'ready';
    try {
      await this.finishShelfRemovalBeforeRetirement();
    } finally {
      this.drainingShelfRemoval = false;
    }
    while (this.libraryOperations !== undefined) await this.libraryOperations;
    this.mangaProbes.network?.release('runtime-close');
    this.entryPreparations?.close();
    this.bookCoordinator?.close();
    this.bookCoordinator = undefined;
    const libraryAcquisition = this.activeLibraryAcquisition;
    this.activeLibraryAcquisition = undefined;
    libraryAcquisition?.dispose();
    const systemFileOpenHosts = new Set<ReaderSystemFileOpenHost>();
    if (this.systemFileOpenHost !== undefined) systemFileOpenHosts.add(this.systemFileOpenHost);
    for (const entry of this.systemFileOpenHosts) systemFileOpenHosts.add(entry.host);
    this.systemFileOpenHosts.length = 0;
    this.systemFileOpenHost = undefined;
    for (const host of systemFileOpenHosts) host.dispose();
    this.abilityContexts.length = 0;
    this.startupRecoveryRunners.length = 0;
    this.startupRecoveryGate = undefined;
    this.sourceManagementObservers.clear();
    this.state = 'closing';
    readerForegroundWork(this).close();
    ReadingBodyImageHost.instance.setMangaMetadataInspector(undefined);
    await this.closeDownloadsAndRuntime();
  }

  private async closeDownloadsAndRuntime(): Promise<void> {
    const backgroundDrained = await this.backgroundScheduler.drain();
    for (const result of backgroundDrained) if (result.status === 'rejected')
      hilog.warn(LOG_DOMAIN, 'Reader', '%{private}s',
        `Runtime background drain failed: ${errorMessageOf(result.reason)}`);
    let teardownFailure: unknown;
    try { await this.downloads.closeCoordinator(); }
    catch (error) { teardownFailure = error; }
    try { await this.downloads.waitForDownloadStorageIdle(); }
    catch (error) { teardownFailure ??= error; }
    finally {
      // Already dispatched transactions own their exact file handoff. Close
      // physical admission only after those finite owners have settled.
      this.imageResources.storage.close();
    }
    try { await this.closeRuntime(); }
    catch (error) { teardownFailure ??= error; }
    if (teardownFailure !== undefined) throw teardownFailure;
  }

  private async closeRuntime(): Promise<void> {
    try {
      // An owner can retire before start() is called. Preserve the whole
      // predecessor chain so a third Ability cannot overtake the first one.
      try {
        await this.predecessorClose;
      } catch (error) {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Predecessor runtime close failed during closeRuntime: %{private}s',
          errorMessageOf(error));
      }
      while (this.libraryOperations !== undefined) await this.libraryOperations;
      this.activationScope.rotate();
      if (this.startup !== undefined) {
        try {
          await this.startup;
        } catch (_) {
          // Startup has already closed its candidate runtime on failure.
        }
      }
      const drained = await Promise.allSettled([this.imageResources.waitForIdle(),
        MangaChapterPreparationCoordinator.forRuntime(this).close()]);
      for (const result of drained) if (result.status === 'rejected')
        hilog.warn(LOG_DOMAIN, 'Reader', '%{private}s', `Runtime teardown drain failed: ${errorMessageOf(result.reason)}`);
      // A foreground/background flush that began before `closing` must finish
      // before the runtime is released. Later flush calls see `closing` and
      // become no-ops, so they cannot race this final flush/close pair.
      await this.flushTail;
      try {
        if (this.appearanceStore !== undefined) await this.appearanceStore.flush();
      } catch (error) {
        hilog.warn(LOG_DOMAIN, 'Reader', '%{private}s', `Appearance teardown save failed: ${errorMessageOf(error)}`);
      }
      try {
        await CookieSessionStore.instance.flushPendingPersist();
      } catch (error) {
        hilog.warn(LOG_DOMAIN, 'Reader', '%{private}s', `Cookie teardown save failed: ${errorMessageOf(error)}`);
      }
      // Host callbacks must be invalidated before Core is released, otherwise
      // a late platform completion could attempt to advance a closed queue.
      try {
        await this.stopRegisteredTtsStoppers('during runtime close');
        this.activeTtsStoppers.clear();
        await this.ttsRouter.close();
      } finally {
        const runtime = this.runtime;
        this.runtime = undefined;
        if (runtime !== undefined) {
          try {
            await runtime.request('runtime.storage.flush', {}, { timeoutMs: readerCoreRequestTimeoutMs('runtime.storage.flush') });
          } finally {
            this.hostRegistry.setResponseAssetBridge(undefined);
            runtime.close();
          }
        }
      }
    } finally {
      clearLibraryActivationCacheResets(this);
      clearReaderDirectoryBookStatesForRuntime(this);
      MangaBookPresentation.resetForOwner(this);
      MangaRetainedTileCache.trimUnprotectedAll(this);
      HttpExecuteHost.instance.clearRuntimeState();
      this.appearanceStore = undefined;
      ReaderAppearancePreferences.clearForContext(this.hostRegistry.getContext());
      flushRuntimeCloseResets(this, (error: unknown): void => {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Runtime close reset warning: %{private}s', errorMessageOf(error));
      });
      this.imageResources.retireAllDisplaySessions();
      ReadingBodyImageHost.instance.releaseAllDisplayFiles(this.imageResources.storage);
      MangaImageTransferHost.instance.releaseAllCoverPending();
      MangaImageTransferHost.instance.coverStore.releaseAll();
      const closingAutoBackup = this.closingAutoBackup;
      this.closingAutoBackup = undefined;
      if (closingAutoBackup !== undefined) await closingAutoBackup;
      // Runs even when flush throws, so a rebuilt UIAbility in the same
      // process gets a fresh runtime rather than a half-closed one.
      this.state = 'closed';
      if (ReaderRuntimeOwner.instance === this) {
        ReaderRuntimeOwner.instance = undefined;
      }
    }
  }

  private async startAfterPredecessor(): Promise<void> {
    const trace = ReaderStartupTrace.current();
    const startedAt = trace?.begin('startup.predecessor-close') ?? -1;
    await this.waitForPredecessorClose();
    trace?.end('startup.predecessor-close', startedAt);
    if (this.state !== 'starting' || !this.acceptsNewWork()) {
      throw new Error('Reader Core runtime was closed before successor startup');
    }
    await this.startRuntime();
  }

  private async startRuntime(): Promise<void> {
    const started = await startReaderCoreRuntime({
      host: this.hostRegistry,
      fixtures: this.fixtures,
      capabilities: READER_HOST_CAPABILITIES,
      isCurrentStarting: (): boolean => this.state === 'starting' && this.acceptsNewWork() && ReaderRuntimeOwner.isCurrent(this),
      resetToNewOnOpenFailure: (): void => { if (this.state === 'starting' && this.acceptsNewWork()) this.state = 'new'; },
    });
    if (this.state !== 'starting' || !this.acceptsNewWork() || !ReaderRuntimeOwner.isCurrent(this)) {
      try { started.runtime.close(); } catch (_) { /* Teardown already closed or superseded this runtime. */ }
      throw new Error('Reader Core runtime was closed before startup completed');
    }
    this.coreCapabilities = new Set(started.capabilities);
    this.legacySnapshotRecoveryState = started.legacySnapshotRecovery;
    this.runtime = started.runtime;
    if (this.coreProjectionBudget !== undefined) this.applyCoreProjectionBudget(this.coreProjectionBudget);
    this.state = 'ready';
    ReaderStartupTrace.current()?.mark('startup.runtime-published', 'ready');
  }

  /** Deferred DB writers and background reconcilers must only start after systemMigrationReady completes. */
  startPostRecoveryBackgroundTasks(): void {
    const runtime = this.runtime;
    if (runtime === undefined || !this.acceptsReadyWork() || !ReaderRuntimeOwner.isCurrent(this) ||
      this.postRecoveryBackgroundTasksStarted) return;
    this.postRecoveryBackgroundTasksStarted = true;
    this.background.start(runtime);
    if (this.entryPreparations?.isMangaPreparationForeground() === true) this.entryPreparations.maintainMangaExpiry();
  }
}

registerRuntimeOwnerAccessors(
  (): ReaderRuntimeOwner => ReaderRuntimeOwner.current(),
  (candidate: object): boolean => ReaderRuntimeOwner.isCurrent(candidate as ReaderRuntimeOwner),
);
registerRuntimeRequestPort(
  (): ReaderRuntimeRequestPort => ReaderRuntimeOwner.current(),
  (candidate: object): boolean => ReaderRuntimeOwner.isCurrent(candidate as ReaderRuntimeOwner),
);
