import type { ReaderCoreRuntime } from '@reader/core-harmony';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderBackgroundTaskScheduler, ReaderRuntimeOwnerPort } from '../common/ReaderRuntimeOwnerPort';
import { readerHostFilesDirectory } from '../common/diagnostics/ReaderPublicFixtureScope';
import { errorMessageOf } from '../common/ErrorMessage';
import type { ReadingGatewayRuntime } from '../features/reading/application/ReadingGatewayRuntime';
import { ReadingRecordGateway } from '../features/reading/application/ReadingRecordGateway';
import { ReadingLegacyProgressRecovery, readingLegacyProgressStorage } from
  '../features/reading/application/ReadingLegacyProgressDrain';
import type { ReadingSessionProgressReceipt } from '../features/reading/application/ReadingSessionProgressOwner';
import { ReaderBundledBookSourceInstaller } from './ReaderBundledBookSourceInstaller';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import type { ReaderPublicFixtureBridge } from './ReaderPublicFixtureBridge';
import type { ReaderRuntimeDownloadsBridge } from './ReaderRuntimeDownloadsBridge';
import { recoverPendingLocalImportFinalizes } from './ReaderRuntimeStartup';

const LOG_DOMAIN = 0x5244;

export interface ReaderBackgroundTaskPorts {
  readonly scheduler: ReaderBackgroundTaskScheduler;
  readonly runtime: ReadingGatewayRuntime & ReaderRuntimeOwnerPort;
  readonly host: ReaderHostRegistry;
  readonly publisher: ReaderRuntimeOwnerPort;
  readonly fixtures: ReaderPublicFixtureBridge;
  readonly downloads: ReaderRuntimeDownloadsBridge;
  readonly activation: { isCurrent(generation?: number): boolean; generation(): number };
  readonly ready: () => boolean;
  readonly current: () => boolean;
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
    return this.readingRecordGateway ??= new ReadingRecordGateway(this.ports.runtime);
  }

  drainLegacyReadingProgress(sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined> {
    const ports = this.ports;
    if (this.state !== 'running' || !ports.ready() || !ports.current() || !ports.activation.isCurrent()) {
      return Promise.resolve(undefined);
    }
    const generation = ports.activation.generation();
    const current = (): boolean => this.state === 'running' && ports.activation.isCurrent(generation) &&
      ports.current() && ports.ready();
    return this.legacyProgress.recover(generation, ports.runtime,
      readingLegacyProgressStorage(readerHostFilesDirectory(ports.runtime.getUIAbilityContext().filesDir)),
      current, ports.trackLibraryTask, (error: Error): void => {
        if (current()) hilog.warn(LOG_DOMAIN, 'Reader', 'Reading progress recovery deferred: %{private}s',
          errorMessageOf(error));
      }, sourceId, bookId);
  }

  start(runtime: ReaderCoreRuntime): void {
    const ports = this.ports;
    if (this.state !== 'idle' || !ports.ready() || !ports.current()) return;
    this.state = 'running';
    this.recoverReadingRecord();
    void this.drainLegacyReadingProgress();
    ports.host.localBooks.setCoreStageReconciler((): Promise<void> => ports.ready() && this.state === 'running'
      ? recoverPendingLocalImportFinalizes(ports.host, runtime, ports.ready) : Promise.resolve());
    if (ports.fixtures.allowsBundledSources()) {
      this.schedule((): Promise<void> => new ReaderBundledBookSourceInstaller(ports.host, {
        request: (method, params, options) => ports.publisher.request(method, params, options),
        supportsCapability: (capability) => ports.publisher.supportsCoreCapability(capability),
        ready: ports.ready, retired: (): boolean => this.state !== 'running' || !ports.ready(),
      }, ports.bundledSourceSha256).start(runtime), 'Bundled source supply interrupted');
    }
    this.schedule((): Promise<void> => recoverPendingLocalImportFinalizes(ports.host, runtime, ports.ready),
      'Import finalize cleanup deferred');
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

  stop(): void {
    this.state = 'stopped';
    this.readingRecordGateway?.stopBackground();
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
