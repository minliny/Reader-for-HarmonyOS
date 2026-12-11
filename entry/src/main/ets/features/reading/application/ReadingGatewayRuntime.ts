import type { ReaderOperationRuntimePort } from '../../../common/ReaderRuntimeOwnerPort';
import type { BookRequestOptions } from '../../../common/BookRequestTypes';
import type { ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';
import type { common } from '@kit.AbilityKit';
import type {
  JsonObject,
  ReaderCoreResultEvent,
} from '@reader/core-harmony';
import type {
  RemoteReadingSession,
  ReadingBookAcquisitionPort,
  ReadingEntryPreparationRuntimePort,
  ReadingResourceRuntimePort,
} from '../../../common/reading/ReadingFlowTypes';
/** The only Core request surface feature gateways may consume. */
export interface ReadingGatewayRuntime extends ReaderOperationRuntimePort,
  ReadingResourceRuntimePort, ReadingEntryPreparationRuntimePort {
  readonly background?: {
    /** One upgrade drain shared across reading entry and live progress writes. */
    drainLegacyReadingProgress(sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined>;
    getReadingRecordGateway(): { currentDeviceId(): Promise<string> };
  };
  /** Existing Ability context supplies only platform IO to finite mutation intents. */
  getUIAbilityContext?(): common.UIAbilityContext;
  /** Ephemeral debug observation; never part of the persisted reading contract. */
  subscribeMangaOfflineProbe?(listener: (state: string) => void): () => void;
  finishMangaOfflineProbe?(sourceId: string, bookId: string): void;
  /** Optional preparation has read authority only; foreground gateways own repairs. */
  readonly allowSourceContentCorrection?: boolean;
  supportsCoreCapability?(capability: string): boolean;
  /** One bounded, read-only persisted entry; never dispatches asynchronous work. */
  readPreparedEntry?(params: JsonObject): JsonObject;
  /** Read-only catalog proof for preparation runtimes without acquisition authority. */
  hasCurrentCatalogProjection?(session: RemoteReadingSession): boolean;
  bookAcquisitions?(): ReadingBookAcquisitionPort;
  request(
    method: string,
    params?: JsonObject,
    options?: BookRequestOptions,
  ): Promise<ReaderCoreResultEvent>;

  requestBook?(method: string, params?: JsonObject, options?: BookRequestOptions,
    priority?: 'foreground' | 'background'): Promise<ReaderCoreResultEvent>;
}
