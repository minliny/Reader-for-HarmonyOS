import type { JsonObject, ReaderCoreResultEvent, ReaderCoreRuntime } from '@reader/core-harmony';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { ReaderHostRegistry } from './ReaderHostRegistry';
import type { BookRequestOptions } from './BookRequestScheduler';
import { errorMessageOf } from '../common/ErrorMessage';
import { supplyBundledSources } from './IncrementalBundledSourceSupply';
import { BundledSourceLedger } from './BundledBookSourceSupply';

const LOG_DOMAIN = 0x5244;

interface BundledBookSourceInstallerPorts {
  readonly request: (method: string, params: JsonObject, options?: BookRequestOptions,
    priority?: 'foreground' | 'background') => Promise<ReaderCoreResultEvent>;
  readonly supportsCapability: (capability: string) => boolean;
  readonly ready: () => boolean;
  readonly onSourcesChanged: (reconciledSourceIds: string[]) => void;
}

export type BundledSourceInstallSummary = {
  collectionRecords: number;
  uniqueSourceIds: number;
  processed: number;
  installedOrUpgraded: number;
  failed: number;
  interrupted: boolean;
};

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
      request: (params: JsonObject): Promise<ReaderCoreResultEvent> =>
        this.ports.request('source.supply', params, { timeoutMs: 30000 }, 'background'),
      legacyIds: async (): Promise<string[]> => (await BundledSourceLedger.load(this.host.getContext())).persistedSourceIds(),
      current: (): boolean => this.ports.ready(),
      onSourcesChanged: this.ports.onSourcesChanged,
      failure: (sourceId: string, error: Error): void => {
        hilog.error(LOG_DOMAIN, 'Reader', 'Incremental bundled source failed: %{private}s %{private}s', sourceId, errorMessageOf(error));
      },
    });
  }
}
