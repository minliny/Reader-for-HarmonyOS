import type { JsonObject, ReaderCoreResultEvent, ReaderCoreRuntime } from '@reader/core-harmony';
import type { BookRequestOptions } from '../common/BookRequestTypes';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderBackgroundTaskScheduler, ReaderRuntimeOwnerPort } from '../common/ReaderRuntimeOwnerPort';
import { readerHostFilesDirectory } from '../common/diagnostics/ReaderPublicFixtureScope';
import { errorMessageOf } from '../common/ErrorMessage';
import type { ReadingGatewayRuntime } from '../features/reading/application/ReadingGatewayRuntime';
import { ReadingRecordGateway, type ReadingRecordSuccessorPort } from '../features/reading/application/ReadingRecordGateway';
import { recoverReadingImageClears } from '../features/reading/application/ReadingImageClearAnchor';
import { drainLegacyReadingOperations } from '../features/reading/application/ReadingLegacyOperationDrain';
import { ReadingLegacyProgressRecovery, readingLegacyProgressStorage } from
  '../features/reading/application/ReadingLegacyProgressDrain';
import type { ReadingSessionProgressReceipt } from '../features/reading/application/ReadingSessionProgressOwner';
import { supplyBundledSources } from './IncrementalBundledSourceSupply';
import { BundledSourceLedger } from './BundledBookSourceSupply';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import type { ReaderPublicFixtureBridge } from './ReaderPublicFixtureBridge';
import type { ReaderRuntimeDownloadsBridge } from './ReaderRuntimeDownloadsBridge';
import { recoverPendingLocalImportFinalizes } from './ReaderRuntimeStartup';
import { MangaImageTransferHost } from '../platform/reading-resources/MangaImagePlatform';

const LOG_DOMAIN = 0x5244;

export interface ReaderBackgroundTaskPorts {
  readonly scheduler: ReaderBackgroundTaskScheduler;
  readonly runtime: ReadingGatewayRuntime & ReaderRuntimeOwnerPort;
  readonly host: ReaderHostRegistry;
  readonly requestBundledSource: (params: JsonObject, options?: BookRequestOptions) => Promise<ReaderCoreResultEvent>;
  readonly onBundledSourcesChanged: (sourceIds: string[]) => void;
  readonly fixtures: ReaderPublicFixtureBridge;
  readonly downloads: ReaderRuntimeDownloadsBridge;
  readonly activation: { isCurrent(generation?: number): boolean; generation(): number };
  readonly ready: () => boolean;
  readonly current: () => boolean;
  readonly readingRecordCurrent?: () => boolean;
  readonly readingRecordSuccessor?: ReadingRecordSuccessorPort;
  readonly trackLibraryTask: (task: Promise<void>) => Promise<void>;
  readonly bundledSourceSha256: string;
}

/** Application-level owner of finite work admitted after Core recovery. */
export class ReaderBackgroundTasks {
  private readonly ports: ReaderBackgroundTaskPorts;
  private readonly legacyProgress: ReadingLegacyProgressRecovery = new ReadingLegacyProgressRecovery();
  private readingRecordGateway: ReadingRecordGateway | undefined;
  private state: 'idle' | 'running' | 'stopped' = 'idle';

  constructor(ports: ReaderBackgroundTaskPorts) { this.ports = ports; }

  getReadingRecordGateway(): ReadingRecordGateway {
    return this.readingRecordGateway ??= new ReadingRecordGateway(this.ports.runtime, this.ports.readingRecordCurrent,
      (): (() => boolean) => {
        const activation = this.ports.activation;
        const generation = activation.generation();
        return (): boolean => activation.isCurrent(generation);
      }, this.ports.readingRecordSuccessor);
  }

  drainLegacyReadingProgress(sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined> {
    const ports = this.ports;
    if (this.state !== 'running' || !ports.ready() || !ports.current() || !ports.activation.isCurrent()) {
      return Promise.resolve(undefined);
    }
    const generation = ports.activation.generation();
    const current = (): boolean => this.state === 'running' && ports.activation.isCurrent(generation) &&
      ports.current() && ports.ready();
    const trackDrain = (task: Promise<void>): Promise<void> => {
      ports.scheduler.track(task);
      return ports.trackLibraryTask(task);
    };
    const recovery = this.legacyProgress.recover(generation, ports.runtime,
      readingLegacyProgressStorage(readerHostFilesDirectory(ports.runtime.getUIAbilityContext().filesDir)),
      current, trackDrain, (error: Error): void => {
        if (current()) hilog.warn(LOG_DOMAIN, 'Reader', 'Reading progress recovery deferred: %{private}s',
          errorMessageOf(error));
      }, sourceId, bookId);
    ports.scheduler.track(recovery.then((): void => {}, (): void => {}));
    return recovery;
  }

  start(runtime: ReaderCoreRuntime): void {
    const ports = this.ports;
    if (this.state !== 'idle' || !ports.ready() || !ports.current()) return;
    this.state = 'running';
    this.recoverReadingRecord();
    void this.drainLegacyReadingProgress();
    const current = (): boolean => this.state === 'running' && ports.current() && ports.ready();
    const activation = ports.activation.generation();
    this.schedule((): Promise<void> => ports.trackLibraryTask(
      drainLegacyReadingOperations(ports.runtime, (): boolean => current() && ports.activation.isCurrent(activation))),
    'Legacy reading operation recovery deferred');
    const imageResources = ports.runtime.imageResources;
    if (imageResources !== undefined) {
      this.schedule((): Promise<void> => ports.trackLibraryTask(
        recoverReadingImageClears(ports.runtime, imageResources,
          (): boolean => current() && ports.activation.isCurrent(activation))),
        'Reading image clear recovery deferred');
    }
    const recoverImports = (generation: number): Promise<void> => {
      const active = (): boolean => current() && ports.activation.isCurrent(generation);
      if (!active()) return Promise.resolve();
      return ports.trackLibraryTask(recoverPendingLocalImportFinalizes(ports.host, runtime, active));
    };
    // Staging can run again long after startup, including after a successful restore.
    ports.host.localBooks.setCoreStageReconciler((): Promise<void> => recoverImports(ports.activation.generation()));
    if (ports.fixtures.allowsBundledSources()) {
      this.schedule(async (): Promise<void> => {
        if (!ports.runtime.supportsCoreCapability('source.supply.v1')) throw new Error('Core missing required source.supply.v1 capability');
        const summary = await supplyBundledSources({
          digest: ports.bundledSourceSha256,
          read: (file): Promise<string> => ports.host.readBundledRawFileText(file),
          request: (params, onUpdate): Promise<ReaderCoreResultEvent> =>
            ports.requestBundledSource(params, { timeoutMs: 30000, onUpdate, shouldCancel: (): boolean => !current() }),
          legacyIds: async (): Promise<string[]> => (await BundledSourceLedger.load(ports.host.getContext())).persistedSourceIds(),
          current,
          onSourcesChanged: (sourceIds): void => { if (current()) ports.onBundledSourcesChanged(sourceIds); },
          failure: (sourceId, error): void => {
            hilog.error(LOG_DOMAIN, 'Reader', 'Incremental bundled source failed: %{private}s %{private}s', sourceId, errorMessageOf(error));
          },
        });
        hilog.info(LOG_DOMAIN, 'Reader',
          'Bundled source collection completed: records=%{public}d unique=%{public}d processed=%{public}d imported=%{public}d failed=%{public}d interrupted=%{private}s',
          summary.collectionRecords, summary.uniqueSourceIds, summary.processed,
          summary.installedOrUpgraded, summary.failed, String(summary.interrupted));
      }, 'Bundled source supply interrupted');
    }
    this.schedule((): Promise<void> => recoverImports(activation), 'Import finalize cleanup deferred');
    const coverStore = MangaImageTransferHost.instance.coverStore;
    if (coverStore.isConfigured()) {
      this.schedule(async (): Promise<void> => {
        const result = await coverStore.cleanupOrphans((): boolean => !current());
        if (result.failed > 0 && current()) {
          hilog.warn(LOG_DOMAIN, 'Reader',
            'Cover decode orphan cleanup retained %{public}d failed entries (removed=%{public}d, retained=%{public}d)',
            result.failed, result.removed, result.retained);
        }
      }, 'Cover decode orphan cleanup deferred');
    }
    if (!ports.fixtures.hasPublicFixture()) {
      this.schedule(async (): Promise<void> => {
        await ports.downloads.recoverAfterStartup(ports.ready, (error: Error): void => {
          if (ports.ready()) hilog.warn(LOG_DOMAIN, 'Reader', 'Download recovery: %{private}s', errorMessageOf(error));
        });
      }, 'Download recovery');
    }
  }

  foregroundEntered(): void {
    if (this.state === 'running' && this.ports.ready()) this.recoverReadingRecord();
  }

  flushReadingRecord(): Promise<void> {
    return this.readingRecordGateway?.recover() ?? Promise.resolve();
  }

  stop(): Promise<void> {
    this.state = 'stopped';
    return this.readingRecordGateway?.stopBackground() ?? Promise.resolve();
  }

  private recoverReadingRecord(): void {
    this.ports.scheduler.runSingleFlight('readingRecord', (): Promise<void> => this.getReadingRecordGateway().recover(),
      (error: Error): void => hilog.warn(LOG_DOMAIN, 'Reader', 'Reading record recovery: %{private}s',
        errorMessageOf(error)));
  }

  private schedule(work: () => Promise<void>, warning: string): void {
    const ports = this.ports;
    ports.scheduler.track(Promise.resolve().then(async (): Promise<void> => {
      if (this.state === 'running' && ports.ready()) await work();
    }).catch((error: Error): void => {
      if (this.state === 'running' && ports.ready()) hilog.warn(LOG_DOMAIN, 'Reader', `${warning}: %{private}s`,
        errorMessageOf(error));
    }));
  }
}
