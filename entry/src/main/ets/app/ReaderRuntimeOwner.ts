import type { ShelfBook } from './ReaderCoreGatewayTypes';
import { ReaderCoreGateway } from './ReaderCoreGateway';
import { registerRuntimeOwnerAccessors } from './ReaderRuntimeIdentity';
import { registerRuntimeRequestPort, type ReaderRuntimeRequestPort } from './ReaderRuntimePort';
import { readLibraryActivationState, type ReaderRuntimeOwnerPort } from '../common/ReaderRuntimeOwnerPort';
import { ReaderLibraryActivationScope, reconcileLibraryScopedIntents } from './ReaderLibraryActivationFence';
import { clearLibraryActivationCacheResets, flushRegisteredLibraryCaches } from './ReaderLibraryActivationRegistry';
import { ReaderRuntimeImageResources, type MangaImagePriority } from './ReaderRuntimeImageResources';
import { ReaderBundledBookSourceInstaller, type BundledSourceInstallSummary } from './ReaderBundledBookSourceInstaller';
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
  type BookSourceJsonSelection,
  type LocalBookAssetCommit,
  type LocalBookInput,
  type LocalBookPreparation,
  ReaderHostRegistry,
} from './ReaderHostRegistry';
import { errorMessageOf } from '../common/ErrorMessage';
import { HarmonySystemTtsHost } from '../platform/tts/HarmonySystemTtsHost';
import { HarmonyHttpTtsHost } from '../platform/tts/HarmonyHttpTtsHost';
import { HarmonyTtsHostRouter } from '../platform/tts/HarmonyTtsHostRouter';
import { HarmonyTtsMediaSession } from '../platform/tts/HarmonyTtsMediaSession';
import { HarmonyTtsBackgroundSession } from '../platform/tts/HarmonyTtsBackgroundSession';
import { ReadingBodyImageHost, type ReadingBodyImagePayload } from '../platform/reading-resources/ReadingBodyImageHost';
import {
  type ReadingImageCacheIdentity,
  type ReadingImageChapterIdentity,
  type ReadingTextStorageChapter,
} from '../platform/reading-resources/ReadingImageDiskCache';
import { ArkWebExecutor, type ArkWebLoginClearOutcome } from '../platform/network/ArkWebExecutor';
import { CookieSessionStore } from '../platform/network/CookieSessionStore';
import { sourceLoginPageUrl } from './SourceLoginPageProjection';
import { approvedInteractiveSubresourceUrls } from '../platform/network/InteractiveNetworkPolicy';
import type { SourceHttpDiagnosticRecord } from '../platform/network/HttpExecuteHost';
import { image } from '@kit.ImageKit';
import { ReaderAppearanceStore } from '../features/reading/application/ReaderAppearanceStore';
import { ReaderAppearancePreferences } from './ReaderAppearancePreferences';
import { ReadingEntryPreparation } from '../features/reading/application/ReadingEntryPreparation';
import { releaseReadingEntryMemory } from '../features/reading/application/ReadingEntryHandoff';
import { ReaderPreparationNetworkHost } from './ReaderPreparationNetworkHost';
import { ReaderStartupTrace } from '../common/ReaderStartupTrace';
import type { MangaOfflineProbeScope, MangaProbeSelectionMode } from './MangaOfflineNetworkProbe';
import { MangaChapterPreparationCoordinator, MangaRetainedTileCache } from '../features/manga/application/MangaSession';
import { MangaNeighborMemoryAdmission, notifyReaderMemoryTrim } from './ReaderMemoryTrim';
import type { MangaDisplaySessionScope } from '../features/reading/application/ReadingGatewayRuntime';
import type { SharedDownloadCoordinator } from '../features/downloads/application/SharedDownloadCoordinator';
import type { ReaderWriteEvidence } from './ReaderWriteEvidence';
import type {
  SettingsTextCleanupJournal,
  SharedDownloadCleanupResult,
  SharedDownloadStorageBindings,
  SharedDownloadStorageGateway,
  SharedDownloadStoragePolicyResult,
  DownloadStorageSummary,
} from '../features/downloads/application/SharedDownloadStorageGateway';
import { flushReadingSessionProgress } from '../features/reading/application/ReadingSessionProgressOwner';
import { ReadingRecordGateway } from '../features/reading/application/ReadingRecordGateway';
import { ReadingLegacyProgressDrain, readingLegacyProgressStorage } from '../features/reading/application/ReadingLegacyProgressDrain';
import type { ReadingSessionProgressReceipt } from '../features/reading/application/ReadingSessionProgressOwner';
import { readerHostFilesDirectory, type ReaderPublicFixtureScope } from '../common/diagnostics/ReaderPublicFixtureScope';
import { ReaderPublicFixtureBridge } from './ReaderPublicFixtureBridge';
import { ReaderMangaProbeRegistry } from './ReaderMangaProbeRegistry';
import { ReaderRuntimeDownloadsBridge } from './ReaderRuntimeDownloadsBridge';
import { ReaderRuntimeDirectExecutor } from './ReaderRuntimeDirectRequest';
import { readerCoreRequestTimeoutMs } from './ReaderCoreRequestTimeout';
import { ReaderBackgroundTaskCoordinator } from './ReaderBackgroundTaskCoordinator';
import type { ReaderSystemFileOpenHost } from './composition/system-open/ReaderSystemFileOpenHost';
import type { ReaderSystemFileOpenNavigationHost } from './navigation/ReaderSystemFileOpenNavigationHost';
import type { ReaderLibraryAcquisitionBinding } from './composition/ReaderLibraryAcquisitionBinding';
import {
  recoverPendingLocalImportFinalizes,
  startReaderCoreRuntime,
  type ReaderLegacySnapshotRecovery,
} from './ReaderRuntimeStartup';

export type { ReaderLiveDatabaseProof } from '@reader/core-harmony';
export type { ReaderLegacySnapshotRecovery } from './ReaderRuntimeStartup';

type RuntimeState = 'new' | 'starting' | 'ready' | 'closing' | 'closed';

const LOG_DOMAIN = 0x5244;
// BEGIN bundled-source-integrity (managed by tools/refresh-source-supply-manifest.mjs)
const BUNDLED_RAW_FILE_SHA256 = '405661f1a7308c95e922eddea876ec10888563fde36d7e814064f585bb2142b9';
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

  private readonly host: ReaderHostRegistry;
  private readonly ttsHost: HarmonyTtsHostRouter;
  private readonly images: ReaderRuntimeImageResources;
  private readonly mangaProbes: ReaderMangaProbeRegistry;
  private readonly downloads: ReaderRuntimeDownloadsBridge;
  private readonly directExecutor: ReaderRuntimeDirectExecutor;
  private runtime: ReaderCoreRuntime | undefined = undefined;
  private searchPageEvidenceCount: number = 0;
  private switchPageEvidenceCount: number = 0;
  private appearanceStore: ReaderAppearanceStore | undefined = undefined;
  private startup: Promise<void> | undefined = undefined;
  /** Serializes background storage flushes with teardown. */
  private flushTail: Promise<void> = Promise.resolve();
  private closeTask: Promise<void> | undefined = undefined;
  /** Background source seeding never gates page availability. */
  private sourceSupplyTask: Promise<void> = Promise.resolve();
  private importFinalizeTask: Promise<void> = Promise.resolve();
  private automaticStorageMaintenanceTimer: number = -1;
  private downloadRestoreScheduled: boolean = false;
  private postRecoveryTasksStarted: boolean = false;
  private readonly activationScope: ReaderLibraryActivationScope = new ReaderLibraryActivationScope();
  private libraryOperations?: Promise<void>;
  private finishPendingShelfRemoval?: () => Promise<void>;
  private state: RuntimeState = 'new';
  private coreCapabilities: Set<string> = new Set<string>();
  private legacySnapshotRecovery: ReaderLegacySnapshotRecovery = 'none';
  private readingRecordGateway: ReadingRecordGateway | undefined;
  private legacyProgressActivation = -1;
  private legacyProgressDrain: ReadingLegacyProgressDrain | undefined;
  private sourceManagementRevision: number = 0;
  private readonly sourceManagementObservers: Set<() => void> = new Set();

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

  /** One application-owned duration outbox, independent of reading routes. */
  getReadingRecordGateway(): ReadingRecordGateway {
    if (this.readingRecordGateway === undefined) this.readingRecordGateway = new ReadingRecordGateway(this);
    return this.readingRecordGateway;
  }

  drainLegacyReadingProgress(sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined> {
    if (!this.postRecoveryTasksStarted || this.state !== 'ready' || !ReaderRuntimeOwner.isCurrent(this) ||
      !this.activationScope.isCurrent()) return Promise.resolve(undefined);
    const generation = this.activationScope.generation();
    if (this.legacyProgressActivation !== generation) {
      this.legacyProgressActivation = generation;
      const current = (): boolean => this.activationScope.isCurrent(generation) &&
        ReaderRuntimeOwner.isCurrent(this) && this.state === 'ready';
      const storage = readingLegacyProgressStorage(readerHostFilesDirectory(this.getUIAbilityContext().filesDir));
      const drain = new ReadingLegacyProgressDrain(this, storage, current);
      this.legacyProgressDrain = drain;
      this.backgroundTasks.track(this.trackLibraryOperation(drain.completion.catch((error: Error): void => {
        if (current()) hilog.warn(LOG_DOMAIN, 'Reader', 'Reading progress recovery deferred: %{private}s', errorMessageOf(error));
      })));
    }
    if (sourceId === undefined || bookId === undefined) return Promise.resolve(undefined);
    return this.legacyProgressDrain?.forBook(sourceId, bookId)
      .then((receipt): ReadingSessionProgressReceipt | undefined =>
        this.activationScope.isCurrent(generation) && this.state === 'ready' ? receipt : undefined)
      .catch((): undefined => {
        // The background completion reports the failure and the old file stays available.
        return undefined;
      }) ?? Promise.resolve(undefined);
  }

  notifyBackgroundReadingProgressConfirmed(sourceId: string, bookId: string): void {
    if (this.state !== 'ready' || !ReaderRuntimeOwner.isCurrent(this)) return;
    this.bookCoordinator?.backgroundReadingProgressConfirmed(sourceId, bookId);
  }

  private recoverReadingRecordInBackground(): void {
    this.backgroundTasks.runSingleFlight(
      'readingRecord',
      (): Promise<void> => this.getReadingRecordGateway().recover(),
      (error: Error): void => {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Reading record recovery: %{private}s', errorMessageOf(error));
      },
    );
  }

  private maintainMangaExpiryInBackground(): void {
    this.backgroundTasks.runSingleFlight(
      'mangaExpiry',
      (): Promise<void> => this.images.storage.maintainMangaStorage('expiry'),
      (error: Error): void => {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Manga cache maintenance: %{private}s', error.message);
      },
    );
  }

  supportsCoreCapability(capability: string): boolean { return this.coreCapabilities.has(capability); }

  /** Deferred migration is not a failed current SQLite store or a completed import. */
  legacySnapshotMigrationRecovery(): ReaderLegacySnapshotRecovery { return this.legacySnapshotRecovery; }
  private readonly backgroundTasks: ReaderBackgroundTaskCoordinator = new ReaderBackgroundTaskCoordinator();
  private bookCoordinator: BookAcquisitionCoordinator | undefined = undefined;
  private entryPreparations: ReadingEntryPreparation | undefined = undefined;
  private preparationNetwork: ReaderPreparationNetworkHost | undefined;
  private deepReadingPrefetchObservers?: Set<() => void>;
  private preparationWakeTimer: number = -1;
  private preparationForeground: boolean = false;
  private coreProjectionBudget: number | undefined = undefined;
  private readonly mangaNeighborMemory: MangaNeighborMemoryAdmission = new MangaNeighborMemoryAdmission();
  private preparationCatalogAllowed: boolean = false;
  private preparationIntentEpoch: number = 0;
  private systemFileOpenHost: ReaderSystemFileOpenHost | undefined = undefined;
  private activeSystemFileNavigation: ReaderSystemFileOpenNavigationHost | undefined = undefined;
  private activeLibraryAcquisition: ReaderLibraryAcquisitionBinding | undefined = undefined;
  /** Number of live UIAbility instances sharing this process runtime. */
  private abilityLeases: number = 0;
  /** A successor never starts platform hosts before its predecessor is closed. */
  private readonly predecessorClose: Promise<void>;
  /** Fixed at process-owner construction; never a persisted user setting. */
  private readonly optionalEntryMemoryEnabled: boolean;
  private readonly fixtures: ReaderPublicFixtureBridge;

  private constructor(context: common.UIAbilityContext, predecessorClose: Promise<void> = Promise.resolve(),
    disableOptionalEntryMemory: boolean = false, mangaOfflineScope?: MangaOfflineProbeScope,
    mangaReadingScope?: MangaOfflineProbeScope, mangaSelectionMode?: MangaProbeSelectionMode,
    publicFixture?: ReaderPublicFixtureScope) {
    this.predecessorClose = predecessorClose;
    this.optionalEntryMemoryEnabled = !disableOptionalEntryMemory;
    this.fixtures = new ReaderPublicFixtureBridge(publicFixture,
      (): boolean => this.state === 'ready' && ReaderRuntimeOwner.isCurrent(this));
    this.mangaProbes = new ReaderMangaProbeRegistry((): ReadingBodyImageHost => ReadingBodyImageHost.instance,
      (label: string, state: string): void => hilog.info(LOG_DOMAIN, 'Reader', label, state),
      mangaOfflineScope, mangaReadingScope, mangaSelectionMode);
    this.host = new ReaderHostRegistry(context, this.mangaProbes.network, publicFixture,
      (): boolean => this.fixtures.searchHttpReady());
    this.ttsHost = new HarmonyTtsHostRouter(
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
      storage: (): typeof this.images.storage => this.images.storage,
      isCurrentReady: (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.state === 'ready',
      request: (method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> =>
        this.request(method, params, options),
    });
    this.images = new ReaderRuntimeImageResources(context, {
      request: (method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent> =>
        this.request(method, params, options),
      fetchImageBytes: (request: JsonObject, current: () => boolean): Promise<Uint8Array> => this.host.fetchReadingImageBytes(request, current),
      captureMangaContentValidity: (sourceId: string, bookId: string): (() => boolean) =>
        this.captureMangaImageContentValidity(sourceId, bookId),
      downloadStorage: (): SharedDownloadStorageGateway | undefined => this.downloads.currentStorageGateway(),
      retired: (): boolean => this.state === 'closing' || this.state === 'closed',
    }, this.mangaProbes);
    this.getDownloadStorageGateway();
    this.directExecutor = new ReaderRuntimeDirectExecutor({
      host: this.host,
      images: this.images,
      mangaProbes: this.mangaProbes,
      start: (): Promise<void> => this.start(),
      currentRuntime: (): ReaderCoreRuntime | undefined => this.runtime,
      isReady: (): boolean => this.state === 'ready',
      readingEntryPreparations: (): ReadingEntryPreparation => this.readingEntryPreparations(),
      waitForDownloadStorageIdle: (): Promise<void> => this.downloads.waitForDownloadStorageIdle(),
      closeMangaPreparation: (): Promise<void> => MangaChapterPreparationCoordinator.forRuntime(this).close(),
      advancePreparationIntentEpoch: (): void => { this.preparationIntentEpoch += 1; },
      wakeReadingPreparations: (): void => this.wakeReadingPreparations(),
      notifySourceManagementChanged: (): void => this.notifySourceManagementChanged(),
      withLibraryReplacement: (work, originalLibraryIsSafe) => this.withLibraryReplacement(work, originalLibraryIsSafe),
    });
    this.mangaProbes.bindReadingBody();
  }

  static install(context: common.UIAbilityContext, disableOptionalEntryMemory: boolean = false,
    mangaOfflineScope?: MangaOfflineProbeScope, mangaReadingScope?: MangaOfflineProbeScope,
    mangaSelectionMode?: MangaProbeSelectionMode, publicFixture?: ReaderPublicFixtureScope): ReaderRuntimeOwner {
    const current = ReaderRuntimeOwner.instance;
    if (current === undefined || current.closeTask !== undefined || current.state === 'closed') {
      const predecessorClose = current?.closeTask ?? Promise.resolve();
      ReaderRuntimeOwner.instance = new ReaderRuntimeOwner(context, predecessorClose, disableOptionalEntryMemory,
        mangaOfflineScope, mangaReadingScope, mangaSelectionMode, publicFixture);
      if (disableOptionalEntryMemory) ReaderRuntimeOwner.instance.releaseOptionalReadingEntryMemory();
    } else {
      current.host.attachAbilityContext(context);
      current.ttsHost.attachAbilityContext(context);
      current.images.attachAbilityContext(context);
      current.mangaProbes.network?.release('ability-reinstalled');
    }
    ReaderRuntimeOwner.instance.abilityLeases += 1;
    return ReaderRuntimeOwner.instance;
  }

  hasOtherLiveAbilities(): boolean {
    return this.abilityLeases > 1;
  }

  /** Identity-only admission for late callbacks. Teardown means false; callers
   * that require an installed owner still use the throwing current() getter. */
  static isCurrent(owner: ReaderRuntimeOwner): boolean {
    return ReaderRuntimeOwner.instance === owner;
  }

  isCurrentPublicFixture(fixture: ReaderPublicFixtureScope): boolean {
    return this.fixtures.isCurrent(fixture);
  }

  confirmPublicSearchHttpFixture(fixture: ReaderPublicFixtureScope): void {
    this.fixtures.confirmSearchHttp(fixture);
  }

  startPostStartupDownloadRestore(): void {
    if (!this.fixtures.hasPublicFixture()) {
      this.scheduleDownloadRestore();
    }
  }

  selectMangaOfflineProbe(sourceId: string, bookId: string, manga: boolean): void {
    this.mangaProbes.network?.select(sourceId, bookId, manga);
  }
  mangaOfflineProbeFor(sourceId: string, bookId: string): boolean { return this.mangaProbes.network?.matches(sourceId, bookId) === true; }
  mangaOfflineProbeProtectsAutomaticCatalog(sourceId: string, bookId: string): boolean {
    return this.mangaProbes.network?.protectsAutomaticCatalog(sourceId, bookId) === true;
  }
  subscribeMangaOfflineProbe(listener: (state: string) => void): () => void {
    return this.mangaProbes.network?.subscribe(listener) ?? ((): void => {});
  }
  finishMangaOfflineProbe(sourceId: string, bookId: string): void { this.mangaProbes.network?.finish(sourceId, bookId); }
  releaseMangaOfflineProbe(): void { this.mangaProbes.network?.release('ability-background'); }

  installSystemFileOpen(host: ReaderSystemFileOpenHost): ReaderSystemFileOpenHost {
    if (this.systemFileOpenHost === host) return host;
    this.systemFileOpenHost?.dispose();
    this.systemFileOpenHost = host;
    return host;
  }
  systemFileOpen(): ReaderSystemFileOpenHost | undefined { return this.systemFileOpenHost; }
  detachSystemFileOpen(expected: ReaderSystemFileOpenHost): void {
    if (this.systemFileOpenHost !== expected) return;
    this.systemFileOpenHost = undefined;
    expected.dispose();
  }
  claimSystemFileNavigation(host: ReaderSystemFileOpenNavigationHost): ReaderSystemFileOpenNavigationHost | undefined {
    const previous = this.activeSystemFileNavigation; this.activeSystemFileNavigation = host; return previous;
  }
  releaseSystemFileNavigation(host: ReaderSystemFileOpenNavigationHost): void {
    if (this.activeSystemFileNavigation === host) this.activeSystemFileNavigation = undefined;
  }
  isSystemFileNavigationActive(host: ReaderSystemFileOpenNavigationHost): boolean { return this.activeSystemFileNavigation === host; }
  currentLibraryAcquisition(): ReaderLibraryAcquisitionBinding | undefined { return this.activeLibraryAcquisition; }
  setLibraryAcquisition(binding: ReaderLibraryAcquisitionBinding): void { this.activeLibraryAcquisition = binding; }
  releaseLibraryAcquisition(binding: ReaderLibraryAcquisitionBinding): boolean {
    if (this.activeLibraryAcquisition !== binding) return false;
    this.activeLibraryAcquisition = undefined;
    return true;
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
    if (this.state === 'closing' || this.state === 'closed') {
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
  async release(): Promise<void> {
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
          this.requestDirect(method, params, options),
        (capability: string): boolean => this.supportsCoreCapability(capability),
        this,
      );
    }
    return this.bookCoordinator;
  }

  getDownloadCoordinator(): SharedDownloadCoordinator { return this.downloads.getDownloadCoordinator(); }
  getDownloadStorageGateway(): SharedDownloadStorageGateway { return this.downloads.getDownloadStorageGateway(); }
  waitForDownloadStorageIdle(): Promise<void> { return this.downloads.waitForDownloadStorageIdle(); }

  releaseLegacyDownloadProtection(sourceId: string, bookId: string, chapterIndexes?: number[]): Promise<void> {
    return this.downloads.releaseLegacyDownloadProtection(sourceId, bookId, chapterIndexes);
  }

  setDownloadReadingProtection(sourceId?: string, bookId?: string, chapterIndex?: number): void {
    this.downloads.setDownloadReadingProtection(sourceId, bookId, chapterIndex);
  }

  captureDownloadStorageValidity(): () => boolean {
    return this.downloads.captureDownloadStorageValidity();
  }

  protectsDownloadStorageChapter(chapter: ReadingTextStorageChapter): boolean {
    return this.downloads.protectsDownloadStorageChapter(chapter);
  }

  readDownloadStorageBindings(): Promise<SharedDownloadStorageBindings> {
    return this.downloads.readDownloadStorageBindings();
  }

  /** Bounded operational facts only. Never accepts source/query/body values
   * or owns pagination; consumers publish after their normal receipt checks. */
  observeSourceSearchPage(route: 'search' | 'switch', requestedPage: number,
    decodedCount: number, matchedCount: number): void {
    if (this.state !== 'ready' || (route !== 'search' && route !== 'switch') ||
      !Number.isSafeInteger(requestedPage) || requestedPage < 2 || requestedPage > 0xffffffff ||
      !Number.isSafeInteger(decodedCount) || decodedCount < 1 || decodedCount > 65536 ||
      !Number.isSafeInteger(matchedCount) || matchedCount < 1 || matchedCount > decodedCount) return;
    if (route === 'search') {
      if (this.searchPageEvidenceCount >= 8) return;
      this.searchPageEvidenceCount += 1;
    } else {
      if (this.switchPageEvidenceCount >= 8) return;
      this.switchPageEvidenceCount += 1;
    }
    try {
      hilog.info(LOG_DOMAIN, 'ReaderSourcePageEvidence',
        'route=%{public}s requestedPage=%{public}d decoded=%{public}d matched=%{public}d',
        route, requestedPage, decodedCount, matchedCount);
    } catch (_) { /* A diagnostic failure cannot change a business receipt. */ }
  }

  async request(method: string, params: JsonObject = {}, options: BookRequestOptions = {}): Promise<ReaderCoreResultEvent> {
    if (this.state === 'closing' && this.runtime !== undefined &&
      (method === 'manga.cache.materialization.abort' || method === 'manga.session.release')) {
      return this.runtime.request(method, params, { ...options, timeoutMs: options.timeoutMs ?? readerCoreRequestTimeoutMs(method) });
    }
    return this.bookAcquisitions().request(method, params, options);
  }

  async requestBook(method: string, params: JsonObject = {}, options: RequestOptions = {},
    priority: 'foreground' | 'background' = 'foreground'): Promise<ReaderCoreResultEvent> {
    if (this.state === 'closing' && this.runtime !== undefined &&
      (method === 'manga.cache.materialization.abort' || method === 'manga.session.release')) {
      return this.runtime.request(method, params, { ...options, timeoutMs: options.timeoutMs ?? readerCoreRequestTimeoutMs(method) });
    }
    return this.bookAcquisitions().request(method, params, options, priority);
  }

  allowOptionalMangaPreparation(allowUnderMemoryPressure: boolean = false): boolean {
    return (allowUnderMemoryPressure || this.mangaNeighborMemory.allows()) &&
      this.state === 'ready' && this.preparationForeground && this.preparationNetwork?.allowed() === true;
  }

  captureOptionalMangaPreparation(): () => boolean {
    return this.mangaNeighborMemory.capture((): boolean => this.allowOptionalMangaPreparation());
  }

  /** Deep text preparation may observe the same network lifecycle without
   * importing or owning the network host. The returned disposer is idempotent
   * and keeps the callback out of the runtime after its route retires. */
  observeDeepReadingPrefetchNetwork(advance: () => void): () => void {
    if (this.state === 'closing' || this.state === 'closed') return (): void => {};
    const observers = this.deepReadingPrefetchObservers ??= new Set<() => void>();
    observers.add(advance);
    return (): void => { observers.delete(advance); };
  }

  deepReadingPrefetchNetworkAllowed(): boolean {
    return this.state === 'ready' && this.preparationForeground && this.preparationNetwork?.deepAllowed() === true;
  }

  canDeepReadingPrefetchWrite(current: () => boolean): Promise<boolean> {
    return this.getDownloadStorageGateway().canPrefetchTextChapter(
      (): boolean => current() && this.deepReadingPrefetchNetworkAllowed(),
    );
  }

  async readPreparedEntryAsync(params: JsonObject): Promise<JsonObject> {
    const trace = ReaderStartupTrace.current();
    const entryId = trace?.currentEntryId() ?? 0;
    const traceStartedAt = trace?.begin('reader.prepared-storage', entryId) ?? -1;
    const runtime = this.runtime;
    const activationCurrent = this.currentLibraryActivationChecker();
    const current = (): boolean => this.state === 'ready' && this.closeTask === undefined && this.runtime === runtime &&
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

  readingEntryPreparations(): ReadingEntryPreparation {
    if (this.entryPreparations === undefined)
      this.entryPreparations = new ReadingEntryPreparation(this, this.optionalEntryMemoryEnabled);
    return this.entryPreparations;
  }

  optionalReadingEntryMemoryEnabled(): boolean { return this.optionalEntryMemoryEnabled; }

  isMangaPreparationForeground(): boolean {
    return this.state === 'ready' && this.preparationForeground;
  }

  /**
   * Debug/VM maintenance entry point. It reclaims rebuildable reading
   * cache data and idle display derivatives; Core-owned downloads, manifests,
   * bookshelf state, reading progress and active display leases stay intact.
   */
  clearRebuildableCachesForVerification(): Promise<{ ordinaryBytes: number; derivedDisplayFiles: number;
    removedContentBytes: number; deletedBytes: number; deletedFiles: number }> {
    return this.downloads.clearRebuildableCachesForVerification();
  }

  /** Download-page cache action. Keep the Core receipt and Host cleanup in the
   * Runtime owner so UI surfaces cannot bypass the durable cache policy. */
  clearDownloadRebuildableCache(): Promise<JsonObject> {
    return this.downloads.clearDownloadRebuildableCache();
  }

  clearTextRebuildableCache(evidence: ReaderWriteEvidence, current: () => boolean): Promise<SharedDownloadCleanupResult> {
    return this.downloads.clearTextRebuildableCache(evidence, current);
  }
  readSettingsTextCleanup(): Promise<SettingsTextCleanupJournal | undefined> {
    return this.downloads.readSettingsTextCleanup();
  }
  reconcileSettingsTextCleanup(current: () => boolean, continuePending?: boolean): Promise<SharedDownloadCleanupResult | undefined> {
    return this.downloads.reconcileSettingsTextCleanup(current, continuePending);
  }

  configureDownloadStorage(limitMb: number, cleanupAfterDays: number): Promise<SharedDownloadStoragePolicyResult> {
    return this.downloads.configureDownloadStorage(limitMb, cleanupAfterDays);
  }

  controlDownloadTask(action: 'pause' | 'resume' | 'cancel', sourceId: string, bookId: string,
    chapterIndex: number): Promise<JsonObject> {
    return this.downloads.controlDownloadTask(action, sourceId, bookId, chapterIndex);
  }

  clearDownloadBook(sourceId: string, bookId: string): Promise<JsonObject> {
    return this.downloads.clearDownloadBook(sourceId, bookId);
  }

  mangaStorageSummary(): Promise<DownloadStorageSummary> {
    return this.downloads.mangaStorageSummary();
  }

  /** Called by the app shell; no disk or network work runs in this UI turn. */
  setReadingPreparationContext(foreground: boolean, catalogAllowed: boolean): void {
    if (this.state === 'closing' || this.state === 'closed') return;
    const changed = this.preparationForeground !== foreground;
    this.preparationForeground = foreground;
    this.preparationCatalogAllowed = catalogAllowed;
    if (this.preparationNetwork === undefined) {
      this.preparationNetwork = new ReaderPreparationNetworkHost((): void => {
        this.bookCoordinator?.visibilityChanged();
        MangaChapterPreparationCoordinator.forRuntime(this).networkChanged();
        this.wakeReadingPreparations();
        this.deepReadingPrefetchObservers?.forEach((observer: () => void): void => {
          try { observer(); } catch (_) { /* Network notification cannot break the owner. */ }
        });
      });
      this.preparationNetwork.setForeground(foreground);
    } else if (changed) this.preparationNetwork.setForeground(foreground);
    if (changed) MangaChapterPreparationCoordinator.forRuntime(this).networkChanged();
    this.bookCoordinator?.visibilityChanged();
    this.wakeReadingPreparations();
    if (changed && foreground && this.state === 'ready') {
      this.recoverReadingRecordInBackground();
      this.maintainMangaExpiryInBackground();
    }
  }

  /** A real user open authorizes this book's current/nearby missing chapters.
   * The intent write is deferred; it never gates the synchronous first page. */
  noteReadingPreparationIntent(sourceId: string, bookId: string): void {
    if (sourceId === 'local' || !this.supportsCoreCapability('reading.preparation.v1')) return;
    const epoch = this.preparationIntentEpoch;
    const current = (): boolean => this.state === 'ready' && ReaderRuntimeOwner.isCurrent(this) &&
      epoch === this.preparationIntentEpoch;
    setTimeout((): void => {
      if (!current()) return;
      void this.requestBook('reading.preparation', { action: 'begin', sourceId, bookId, reason: 'read' },
        { shouldCancel: (): boolean => !current() }, 'background')
        .then((): void => { if (current()) this.wakeReadingPreparations(); })
        .catch((error: Error): void => {
          if (!current() || error instanceof BookRequestNotDispatchedError) return;
          hilog.warn(LOG_DOMAIN, 'Reader', 'Reading preparation intent: %{private}s', error.message);
        });
    }, 0);
  }

  private wakeReadingPreparations(): void {
    if (this.state !== 'ready' || !this.preparationForeground || this.preparationWakeTimer >= 0 ||
      !this.supportsCoreCapability('reading.preparation.v1')) return;
    this.preparationWakeTimer = setTimeout((): void => {
      this.preparationWakeTimer = -1;
      const allowed = (): boolean => this.state === 'ready' && this.preparationForeground &&
        this.preparationNetwork?.allowed() === true;
      if (!allowed()) return;
      void this.bookAcquisitions().resumeReadingPreparations(allowed,
        (): boolean => this.preparationCatalogAllowed).catch((error: Error): void => {
          if (this.state === 'ready') hilog.warn(LOG_DOMAIN, 'Reader', 'Shelf preparation: %{private}s', error.message);
        });
    }, 250);
  }

  releaseOptionalReadingEntryMemory(): void {
    this.entryPreparations?.releaseOptionalMemory();
    releaseReadingEntryMemory(this);
  }

  trimMemory(level: 'background' | 'moderate' | 'low' | 'critical'): void {
    if (!ReaderRuntimeOwner.isCurrent(this) || this.state === 'closing' || this.state === 'closed') return;
    this.releaseOptionalReadingEntryMemory();
    if (level !== 'background') {
      const targetBytes = level === 'critical' ? 0 : (level === 'low' ? 4 : 12) * 1024 * 1024;
      if (this.coreProjectionBudget === undefined || targetBytes < this.coreProjectionBudget) {
        this.applyCoreProjectionBudget(targetBytes);
      }
      this.mangaNeighborMemory.update(level);
      MangaRetainedTileCache.setMemoryBudget(level === 'moderate' ? 'normal' : level);
      if (level !== 'moderate') {
        MangaChapterPreparationCoordinator.forRuntime(this).trimOptionalAdjacentPreparation();
        this.images.retireInvalidDisplaySessions();
      }
    }
    MangaRetainedTileCache.trimUnprotectedAll();
    try { notifyReaderMemoryTrim(); } catch (_) { /* Trim observer failures must not abort background storage flushes. */ }
    this.images.trimVerifiedImageFacts();
  }

  restoreCoreMemoryBudget(): void {
    if (!ReaderRuntimeOwner.isCurrent(this) || this.closeTask !== undefined || this.coreProjectionBudget === undefined) return;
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

  captureReadingContentValidity(sourceId: string, bookId: string): () => boolean {
    const valid = this.readingEntryPreparations().captureContentValidity(sourceId, bookId);
    return (): boolean => this.state !== 'closing' && this.state !== 'closed' && valid();
  }

  captureMangaImageContentValidity(sourceId: string, bookId: string): () => boolean {
    const valid = this.readingEntryPreparations().captureMangaImageContentValidity(sourceId, bookId);
    return (): boolean => this.state !== 'closing' && this.state !== 'closed' && valid();
  }

  clearOfflineChapterImages(sourceId: string, bookId: string, chapterIndex: number, manga: boolean = false): Promise<void> {
    // Manga originals are removed only by their existing exact retention/grant
    // transaction. The text ordinal must never authorize manga file deletion.
    return manga ? Promise.resolve() : this.images.storage.clearChapter(sourceId, bookId, chapterIndex);
  }

  waitForReadingContentIdle(sourceId: string, bookId: string): Promise<void> {
    return this.readingEntryPreparations().waitForContentIdle(sourceId, bookId);
  }

  private requestDirect(method: string, params: JsonObject = {}, options: BookRequestOptions = {}): Promise<ReaderCoreResultEvent> {
    return this.directExecutor.execute(method, params, options);
  }

  /**
   * Coordinated Host cleanup after Core has durably disabled/deleted a source.
   * The opaque source id scopes the jar; no cookie plaintext crosses Core.
   */
  async clearSourceCookieSession(sourceId: string): Promise<void> {
    await this.host.clearSourceCookieSession(sourceId);
  }

  /** Keep loginUi callback state in the Host session only. Core snapshots and
   * source definitions never receive these values. */
  rememberSourceLoginState(sourceId: string, header: JsonObject | undefined, info: JsonObject | undefined): void {
    this.host.rememberSourceLoginState(sourceId, header, info);
  }

  async executeSourceLoginRequest(request: JsonObject, current?: () => boolean): Promise<JsonObject> {
    return this.host.executeSourceLoginRequest(request, current);
  }

  sourceLoginInfo(sourceId: string): JsonObject | undefined { return this.host.sourceLoginInfo(sourceId); }

  /** Return recorder-only evidence for the same completed Core command. */
  takeSourceHttpDiagnostics(requestId: number): SourceHttpDiagnosticRecord[] {
    return this.host.takeSourceHttpDiagnostics(requestId);
  }

  /** Open a user-operated source login/challenge page on the shared Host jar. */
  async openSourceLogin(sourceId: string, loginUrl: string, sourceName: string,
    isCurrent?: () => boolean, clearReport?: () => Promise<boolean>, subresourceUrls?: string[]): Promise<void> {
    const clearSession = clearReport === undefined ? undefined : async (): Promise<ArkWebLoginClearOutcome> => {
      let cookiesCleared = false;
      try {
        await this.clearSourceCookieSession(sourceId);
        cookiesCleared = true;
      } catch (_) { /* The outcome separates a failed credential write from the report write. */ }
      let report: 'cleared' | 'unsupported' | 'failed' = 'failed';
      try { report = await clearReport() ? 'cleared' : 'unsupported'; } catch (_) { /* A failed report write stays recorded as 'failed' in the outcome. */ }
      return { cookiesCleared, report };
    };
    await ArkWebExecutor.instance.openInteractive(
      sourceLoginPageUrl(sourceId, loginUrl),
      sourceId,
      `${sourceName} · 登录 / 验证`,
      isCurrent,
      clearSession,
      undefined,
      approvedInteractiveSubresourceUrls(subresourceUrls),
    );
  }

  loadReadingImage(
    sourceId: string,
    bookId: string,
    chapterIndex: number,
    contentVersion: string,
    imageUrl: string,
    baseUrl: string | undefined,
    allowNetwork: boolean,
    isCurrent?: () => boolean,
    resourceRef?: string,
    mangaPosition?: number,
    expectedSourceVersion?: string,
    mangaPreview?: boolean,
    mangaDecodeRevision?: string,
    mangaDisplaySessionId?: number,
  ): Promise<ReadingBodyImagePayload> {
    return this.images.loadReadingImage(sourceId, bookId, chapterIndex, contentVersion, imageUrl, baseUrl, allowNetwork,
      isCurrent, resourceRef, mangaPosition, expectedSourceVersion, mangaPreview, mangaDecodeRevision, mangaDisplaySessionId);
  }

  readMangaImageForSave(identity: ReadingImageCacheIdentity, sourceRuleVersion: string,
    allowNetwork: boolean, current: () => boolean): Promise<Uint8Array | undefined> {
    return this.images.readMangaImageForSave(identity, sourceRuleVersion, allowNetwork, current);
  }

  prefetchReadingImage(
    identity: ReadingImageCacheIdentity,
    isCurrent?: () => boolean,
    expectedSourceVersion?: string,
    allowNetwork: boolean = true,
    priority: MangaImagePriority = 'download',
  ): Promise<void> {
    return this.images.prefetchReadingImage(identity, isCurrent, expectedSourceVersion, allowNetwork, priority);
  }

  beginMangaDisplaySession(scope: MangaDisplaySessionScope, isCurrent: () => boolean): number {
    return this.images.beginMangaDisplaySession(scope, isCurrent);
  }

  endMangaDisplaySession(sessionId: number): void {
    return this.images.endMangaDisplaySession(sessionId);
  }

  tryAcquireMangaPreparedImage(sessionId: number, scope: MangaDisplaySessionScope, resourceRef: string,
    mangaPosition: number, isCurrent: () => boolean): ReadingBodyImagePayload | undefined {
    return this.images.tryAcquireMangaPreparedImage(sessionId, scope, resourceRef, mangaPosition, isCurrent);
  }

  markOfflineImageChapterComplete(
    chapter: ReadingImageChapterIdentity,
    resources: ReadingImageCacheIdentity[],
    isCurrent?: () => boolean,
  ): Promise<void> {
    return this.images.markOfflineImageChapterComplete(chapter, resources, isCurrent);
  }

  isOfflineImageChapterComplete(chapter: ReadingImageChapterIdentity, manga: boolean = false,
    isCurrent?: () => boolean): Promise<boolean> {
    return this.images.isOfflineImageChapterComplete(chapter, manga, isCurrent);
  }

  clearOfflineBookImages(sourceId: string, bookId: string, manga: boolean = false): Promise<void> {
    return this.images.clearOfflineBookImages(sourceId, bookId, manga);
  }

  listMangaDownloadChapters(sourceId: string, bookId: string, isCurrent?: () => boolean):
    Promise<Array<{ sourceId: string; bookId: string; chapterId: string; }>> {
    return this.images.listMangaDownloadChapters(sourceId, bookId, isCurrent);
  }

  listMangaDownloadVersions(chapter: { sourceId: string; bookId: string; chapterId: string; },
    isCurrent?: () => boolean): Promise<string[]> {
    return this.images.listMangaDownloadVersions(chapter, isCurrent);
  }

  deleteMangaDownload(chapter: { sourceId: string; bookId: string; chapterId: string; },
    manifestVersion: string, isCurrent?: () => boolean): Promise<boolean> {
    return this.images.deleteMangaDownload(chapter, manifestVersion, isCurrent);
  }

  invalidateMangaStorageClassifications(scope?: { sourceId: string; bookId: string; chapterId?: string; }): void {
    this.images.invalidateMangaClassifications(scope);
  }

  releaseReadingImage(fileUri: string, pixelMap?: image.PixelMap): void {
    return this.images.releaseReadingImage(fileUri, pixelMap);
  }

  async flush(): Promise<void> {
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
        if (runtime !== undefined && this.state === 'ready') {
          try {
            await flushReadingSessionProgress(this);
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
  }

  /**
   * Exposes the stored UIAbilityContext for Host-side persistence
   * (e.g. app-level settings stored via HarmonyOS Preferences). Core
   * itself does not own app-level settings, so this is intentionally
   * kept separate from the Core protocol boundary.
   */
  getUIAbilityContext(): common.UIAbilityContext {
    return this.host.getContext();
  }

  async readLibraryBackupIdentity(): Promise<{ libraryId: string; writerInstanceId: string } | undefined> {
    const filesDir = this.host.getContext().filesDir;
    const directory = this.fixtures.dataDirectory(filesDir);
    if (directory === undefined) throw new Error('Reader library identity directory unavailable');
    return readLibraryBackupIdentityAsync(directory, (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.state === 'ready');
  }

  currentLibraryActivationChecker(): () => boolean {
    return this.activationScope.current();
  }

  isLibraryReplacementInProgress(): boolean { return !this.activationScope.isCurrent(); }

  libraryReplacementSettled(): Promise<void> | undefined {
    return this.isLibraryReplacementInProgress() ? this.libraryOperations : undefined;
  }

  private async withLibraryReplacement(work: (confirm: () => Promise<void>, current: () => boolean) => Promise<ReaderCoreResultEvent>,
    originalLibraryIsSafe: () => boolean): Promise<ReaderCoreResultEvent> {
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.closeTask === undefined;
    if (current() && !this.isLibraryReplacementInProgress()) await this.finishShelfRemovalBeforeRetirement();
    while (this.libraryOperations !== undefined && !this.isLibraryReplacementInProgress()) await this.libraryOperations;
    if (!current()) throw new BookRequestNotDispatchedError('Reader library replacement was retired');
    const release = this.activationScope.holdForRestore();
    if (release === undefined) throw new BookRequestNotDispatchedError('A library replacement is already in progress');
    return this.trackLibraryOperation((async (): Promise<ReaderCoreResultEvent> => {
      let reconciled = false;
      try {
        return await work(async (): Promise<void> => {
          await this.reconcileLibraryActivationFence(true);
          reconciled = true;
        }, current);
      } finally {
        const retire = !originalLibraryIsSafe();
        release(retire);
        if (retire && current()) {
          if (reconciled) void this.drainLegacyReadingProgress();
          else this.resetLibraryActivationCaches();
        }
      }
    })());
  }

  private resetLibraryActivationCaches(): void {
    flushRegisteredLibraryCaches((error: unknown): void => {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Library activation cache reset warning: %{private}s', errorMessageOf(error));
    });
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
      this.host.getContext().filesDir,
      activation.identity,
      quarantineUnscopedOnRestore,
    );
    if (!quarantineUnscopedOnRestore && quarantined.length > 0) this.activationScope.rotate();
    if (active && (quarantined.length > 0 || quarantineUnscopedOnRestore)) void this.drainLegacyReadingProgress();
    return quarantined;
  }

  async observeLiveDatabaseProof(): Promise<ReaderLiveDatabaseProof | undefined> {
    const filesDir = this.host.getContext().filesDir;
    const directory = this.fixtures.dataDirectory(filesDir);
    if (directory === undefined) return undefined;
    return observeLiveDatabaseProofAsync(directory, (): boolean => ReaderRuntimeOwner.isCurrent(this) && this.state === 'ready');
  }

  getAppearanceStore(): ReaderAppearanceStore {
    if (this.appearanceStore === undefined) {
      this.appearanceStore = new ReaderAppearanceStore(new ReaderAppearancePreferences(this.host.getContext()));
    }
    return this.appearanceStore;
  }

  getTtsHost(): HarmonyTtsHostRouter {
    if (this.state === 'closing' || this.state === 'closed') {
      throw new Error('Reader system TTS Host is no longer available after teardown');
    }
    return this.ttsHost;
  }

  private liveHost(): ReaderHostRegistry {
    if (this.state === 'closing' || this.state === 'closed') {
      throw new Error('Reader Host is no longer available after teardown');
    }
    return this.host;
  }

  async selectLocalBookInputs(canOpenPicker: () => boolean): Promise<LocalBookPreparation[]> { return this.liveHost().selectLocalBookInputs(canOpenPicker); }
  async prepareSystemLocalBookInput(uri: string, admitFileName?: (fileName: string) => boolean): Promise<LocalBookPreparation> { return this.liveHost().prepareSystemLocalBookInput(uri, admitFileName); }
  async selectBookSourceJson(): Promise<BookSourceJsonSelection | undefined> { return this.liveHost().selectBookSourceJson(); }
  async saveBookSourceJson(text: string, suggestedFileName: string): Promise<string | undefined> { return this.liveHost().saveBookSourceJson(text, suggestedFileName); }
  async selectRuleBundleJson(): Promise<BookSourceJsonSelection | undefined> { return this.liveHost().selectRuleBundleJson(); }
  async saveRuleBundleJson(text: string, suggestedFileName: string): Promise<string | undefined> { return this.liveHost().saveRuleBundleJson(text, suggestedFileName); }
  /** Acquire a portable JSON document from an HTTP(S) URL through Host I/O. */
  async loadOnlineJsonDocument(onlineUrl: string): Promise<BookSourceJsonSelection> { return this.liveHost().loadOnlineJsonDocument(onlineUrl); }
  async commitLocalBookInput(input: LocalBookInput): Promise<LocalBookAssetCommit> { return this.host.commitLocalBookInput(input); }
  async retainedLocalBookSourcePath(bookId: string, isCurrent: () => boolean): Promise<string | undefined> { return this.host.retainedLocalBookSourcePath(bookId, isCurrent); }
  async discardLocalBookInput(input: LocalBookInput): Promise<void> { return this.host.discardLocalBookInput(input); }
  releaseActiveLocalBookStage(input: LocalBookInput): void { this.host.releaseActiveLocalBookStage(input); }
  async rollbackLocalBookAsset(commit: LocalBookAssetCommit): Promise<void> { return this.host.rollbackLocalBookAsset(commit); }
  async releaseLocalBookAsset(bookId: string, originalLibrary?: () => boolean): Promise<void> {
    // A tracked removal with an exact Core receipt may finish while its Runtime drains.
    const current = originalLibrary === undefined
      ? ReaderRuntimeOwner.isCurrent(this) && this.state === 'ready' && this.closeTask === undefined && this.activationScope.isCurrent()
      : this.libraryOperations !== undefined && this.runtime !== undefined && originalLibrary();
    if (!current) throw new Error('BOOKSHELF_REMOVAL_CLEANUP_RETIRED');
    return this.trackLibraryOperation(this.host.releaseLocalBookAsset(bookId));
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
    await this.host.enqueuePendingLocalImportFinalize(rollbackToken);
  }

  async close(): Promise<void> {
    if (this.closeTask !== undefined) return this.closeTask;
    if (this.state === 'closed') return;
    this.closeTask = this.closeAfterReadingProgress();
    return this.closeTask;
  }

  private async closeAfterReadingProgress(): Promise<void> {
    if (this.state === 'ready') {
      try {
        await flushReadingSessionProgress(this, true);
      } catch (error) {
        hilog.warn(LOG_DOMAIN, 'Reader', 'Reading progress teardown flush failed: %{private}s', errorMessageOf(error));
      }
    }
    await this.finishShelfRemovalBeforeRetirement();
    while (this.libraryOperations !== undefined) await this.libraryOperations;
    this.readingRecordGateway?.stopBackground();
    this.mangaProbes.network?.release('runtime-close');
    this.preparationForeground = false;
    this.preparationNetwork?.close();
    this.deepReadingPrefetchObservers?.clear();
    if (this.preparationWakeTimer >= 0) clearTimeout(this.preparationWakeTimer);
    this.preparationWakeTimer = -1;
    if (this.automaticStorageMaintenanceTimer >= 0) clearTimeout(this.automaticStorageMaintenanceTimer);
    this.automaticStorageMaintenanceTimer = -1;
    const libraryAcquisition = this.activeLibraryAcquisition;
    this.activeLibraryAcquisition = undefined;
    libraryAcquisition?.dispose();
    const systemFileNavigation = this.activeSystemFileNavigation;
    this.activeSystemFileNavigation = undefined;
    systemFileNavigation?.dispose();
    const systemFileOpen = this.systemFileOpenHost;
    this.systemFileOpenHost = undefined;
    systemFileOpen?.dispose();
    this.entryPreparations?.close();
    this.bookCoordinator?.close();
    this.sourceManagementObservers.clear();
    this.state = 'closing';
    ReadingBodyImageHost.instance.setMangaMetadataInspector(undefined);
    await this.closeDownloadsAndRuntime();
  }

  private async closeDownloadsAndRuntime(): Promise<void> {
    let downloadFailure: unknown;
    try { await this.downloads.closeCoordinator(); }
    catch (error) { downloadFailure = error; }
    try { await this.downloads.waitForDownloadStorageIdle(); }
    finally {
      // Already dispatched transactions own their exact file handoff. Close
      // physical admission only after those finite owners have settled.
      this.images.storage.close();
      await this.closeRuntime();
    }
    if (downloadFailure !== undefined) throw downloadFailure;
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
      // `close()` sets state=closing first, so the supply loop stops after its
      // current local Core request. Wait for that request before closing Core.
      const drained = await Promise.allSettled([this.sourceSupplyTask, this.importFinalizeTask, this.images.waitForIdle(),
        MangaChapterPreparationCoordinator.forRuntime(this).close(), this.downloads.closeCoordinator(),
        this.downloads.waitForDownloadStorageIdle(), this.backgroundTasks.drain().then((): void => {})]);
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
        await this.ttsHost.close();
      } finally {
        const runtime = this.runtime;
        this.runtime = undefined;
        if (runtime !== undefined) {
          try {
            await runtime.request('runtime.storage.flush', {}, { timeoutMs: readerCoreRequestTimeoutMs('runtime.storage.flush') });
          } finally {
            this.host?.setResponseAssetBridge(undefined);
            runtime.close();
          }
        }
      }
    } finally {
      clearLibraryActivationCacheResets(this);
      this.images.retireAllDisplaySessions();
      ReadingBodyImageHost.instance.releaseAllDisplayFiles();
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
    if (this.state !== 'starting') {
      throw new Error('Reader Core runtime was closed before successor startup');
    }
    await this.startRuntime();
  }

  private async startRuntime(): Promise<void> {
    const started = await startReaderCoreRuntime({
      host: this.host,
      fixtures: this.fixtures,
      capabilities: READER_HOST_CAPABILITIES,
      isCurrentStarting: (): boolean => this.state === 'starting' && ReaderRuntimeOwner.isCurrent(this),
      resetToNewOnOpenFailure: (): void => { if (this.state === 'starting') this.state = 'new'; },
    });
    if (this.state !== 'starting' || !ReaderRuntimeOwner.isCurrent(this)) {
      try { started.runtime.close(); } catch (_) { /* Teardown already closed or superseded this runtime. */ }
      throw new Error('Reader Core runtime was closed before startup completed');
    }
    this.coreCapabilities.clear();
    for (const capability of started.capabilities) {
      this.coreCapabilities.add(capability);
    }
    this.legacySnapshotRecovery = started.legacySnapshotRecovery;
    this.runtime = started.runtime;
    if (this.coreProjectionBudget !== undefined) this.applyCoreProjectionBudget(this.coreProjectionBudget);
    this.postRecoveryTasksStarted = false;
    this.state = 'ready';
    ReaderStartupTrace.current()?.mark('startup.runtime-published', 'ready');
  }

  /** Deferred DB writers and background reconcilers must only start after systemMigrationReady completes. */
  startPostRecoveryBackgroundTasks(): void {
    const runtime = this.runtime;
    if (this.postRecoveryTasksStarted || this.state !== 'ready' || runtime === undefined ||
      !ReaderRuntimeOwner.isCurrent(this)) {
      return;
    }
    this.postRecoveryTasksStarted = true;
    this.recoverReadingRecordInBackground();
    void this.drainLegacyReadingProgress();
    if (this.preparationForeground) {
      this.maintainMangaExpiryInBackground();
    }
    this.scheduleImportFinalizeCleanup(runtime);
    // Bundled source import starts after the first frame and reports its own failures.
    if (!this.fixtures.allowsBundledSources()) return;
    this.sourceSupplyTask = new ReaderBundledBookSourceInstaller(this.host, {
      request: (method: string, params: JsonObject, options?: BookRequestOptions,
        priority?: 'foreground' | 'background'): Promise<ReaderCoreResultEvent> =>
        this.requestBook(method, params, options, priority ?? 'background'),
      supportsCapability: (capability: string): boolean => this.supportsCoreCapability(capability),
      ready: (): boolean => this.state === 'ready',
      onSourcesChanged: (reconciledSourceIds: string[]): void => {
        if (this.state !== 'ready' || !ReaderRuntimeOwner.isCurrent(this)) return;
        this.bookAcquisitions().bundledSourcesChanged(reconciledSourceIds);
        this.notifySourceManagementChanged();
      },
    }, BUNDLED_RAW_FILE_SHA256).install(runtime)
      .then((summary: BundledSourceInstallSummary): void => {
        hilog.info(LOG_DOMAIN, 'Reader',
          'Bundled source collection completed: records=%{public}d unique=%{public}d ' +
          'processed=%{public}d imported=%{public}d failed=%{public}d interrupted=%{private}s',
          summary.collectionRecords, summary.uniqueSourceIds, summary.processed,
          summary.installedOrUpgraded, summary.failed, String(summary.interrupted));
      })
      .catch((error: Error): void => {
        hilog.error(LOG_DOMAIN, 'Reader',
          'Bundled source collection failed without blocking Reader: %{private}s',
          errorMessageOf(error));
      });
  }

  private scheduleDownloadRestore(): void {
    if (this.downloadRestoreScheduled || this.state !== 'ready') return;
    this.downloadRestoreScheduled = true;
    const gateway = this.getDownloadStorageGateway();
    const downloadRestoreTask = gateway.restoreLegacyProtection()
      .then((): Promise<boolean> => gateway.reconcilePendingCleanup((): boolean => this.state === 'ready').catch((error: Error): boolean => {
        if (this.state === 'ready') hilog.warn(LOG_DOMAIN, 'Reader', 'Download cleanup recovery: %{private}s', errorMessageOf(error));
        return false;
      }))
      .then((): Promise<void> => this.getDownloadCoordinator().restore())
      .then((): void => {
        if (this.state !== 'ready') return;
        if (this.automaticStorageMaintenanceTimer >= 0) {
          clearTimeout(this.automaticStorageMaintenanceTimer);
        }
        this.automaticStorageMaintenanceTimer = setTimeout((): void => {
          this.automaticStorageMaintenanceTimer = -1;
          if (this.state === 'ready') {
            void this.getDownloadStorageGateway().maintainAutomaticStorage()
              .catch((error: Error): void => {
                if (this.state === 'ready') hilog.warn(LOG_DOMAIN, 'Reader', 'Download recovery: %{private}s', errorMessageOf(error));
              });
          }
        }, 15_000);
      })
      .catch((error: Error): void => {
        if (this.state === 'ready') hilog.warn(LOG_DOMAIN, 'Reader', 'Download recovery: %{private}s', errorMessageOf(error));
      });
    this.backgroundTasks.track(downloadRestoreTask);
  }

  private scheduleImportFinalizeCleanup(runtime: ReaderCoreRuntime): void {
    const current = (): boolean => this.state === 'ready' && this.closeTask === undefined && this.runtime === runtime;
    this.host.setLocalBookStageReconciler((): Promise<void> =>
      current() ? recoverPendingLocalImportFinalizes(this.host, runtime, current) : Promise.resolve());
    // These receipts already confirmed the library commit. Removing rollback
    // journals is cleanup; it does not own the first readable storage state.
    this.importFinalizeTask = new Promise<void>((resolve): void => {
      setTimeout(resolve, 0);
    }).then(async (): Promise<void> => {
      if (!current()) return;
      await recoverPendingLocalImportFinalizes(this.host, runtime, current);
    }).catch((error: Error): void => {
      hilog.warn(LOG_DOMAIN, 'Reader', 'Import finalize cleanup deferred: %{private}s', errorMessageOf(error));
    });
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
