import type { JsonObject, ReaderCoreResultEvent, ReaderCoreRuntime, ReaderCoreUpdateEvent } from '@reader/core-harmony';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import type { BookRequestOptions } from './BookRequestScheduler';
import { errorMessageOf } from '../common/ErrorMessage';
import { supplyBundledSources, type IncrementalSupplySummary } from './IncrementalBundledSourceSupply';
import { BundledSourceLedger } from './BundledBookSourceSupply';

const LOG_DOMAIN = 0x5244;

interface BundledBookSourceInstallerPorts {
  readonly request: (params: JsonObject, options?: BookRequestOptions) => Promise<ReaderCoreResultEvent>;
  readonly supportsCapability: (capability: string) => boolean;
  readonly ready: () => boolean;
  readonly onSourcesChanged: (reconciledSourceIds: string[]) => void;
}

export type BundledSourceInstallSummary = IncrementalSupplySummary;

/** Reconciles the shipped sources against Core and the legacy managed-copy ledger. */
export class ReaderBundledBookSourceInstaller {
  private readonly host: ReaderHostRegistry;
  private readonly ports: BundledBookSourceInstallerPorts;
  private readonly digest: string;

  constructor(host: ReaderHostRegistry, ports: BundledBookSourceInstallerPorts, digest: string) {
    this.host = host;
    this.ports = ports;
    this.digest = digest;
  }

  /**
   * Every install reconciles the packaged incremental bundle via Core's
   * `source.supply` command. Legacy managed-copy IDs are read only for
   * pre-`source.supply.v1` devices upgrading forward.
   */
  async install(
    _runtime: ReaderCoreRuntime,
  ): Promise<BundledSourceInstallSummary> {
    if (!this.ports.supportsCapability('source.supply.v1')) {
      throw new Error('Core missing required source.supply.v1 capability');
    }
    return supplyBundledSources({
      digest: this.digest,
      read: (file: string): Promise<string> => this.host.readBundledRawFileText(file),
      request: (params: JsonObject, onUpdate?: (event: ReaderCoreUpdateEvent) => void): Promise<ReaderCoreResultEvent> =>
        this.ports.request(params, { timeoutMs: 30000, onUpdate, shouldCancel: (): boolean => !this.ports.ready() }),
      legacyIds: async (): Promise<string[]> => (await BundledSourceLedger.load(this.host.getContext())).persistedSourceIds(),
      current: (): boolean => this.ports.ready(),
      onSourcesChanged: this.ports.onSourcesChanged,
      failure: (sourceId: string, error: Error): void => {
        hilog.error(LOG_DOMAIN, 'Reader', 'Incremental bundled source failed: %{private}s %{private}s', sourceId, errorMessageOf(error));
      },
    });
  }

  async start(runtime: ReaderCoreRuntime): Promise<void> {
    try {
      const summary = await this.install(runtime);
      hilog.info(LOG_DOMAIN, 'Reader',
        'Bundled source collection completed: records=%{public}d unique=%{public}d processed=%{public}d imported=%{public}d failed=%{public}d interrupted=%{private}s',
        summary.collectionRecords, summary.uniqueSourceIds, summary.processed,
        summary.installedOrUpgraded, summary.failed, String(summary.interrupted));
    } catch (error) {
      hilog.error(LOG_DOMAIN, 'Reader',
        'Bundled source collection failed without blocking Reader: %{private}s',
        errorMessageOf(error as Error));
    }
  }
}
