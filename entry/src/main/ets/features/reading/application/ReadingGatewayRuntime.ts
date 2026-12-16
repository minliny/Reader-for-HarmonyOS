import type { JsonObject } from '@reader/core-harmony';
import type { ReadingSessionProgressReceipt } from './ReadingSessionProgressOwner';
import type { ReadingDownloadRuntimePort } from '../../../common/reading/ReadingFlowTypes';

/** Session-only features extend the request and resource ports shared with downloads. */
export interface ReadingGatewayRuntime extends ReadingDownloadRuntimePort {
  readonly background?: {
    /** One upgrade drain shared across reading entry and live progress writes. */
    drainLegacyReadingProgress(sourceId?: string, bookId?: string): Promise<ReadingSessionProgressReceipt | undefined>;
    getReadingRecordGateway(): { currentDeviceId(): Promise<string> };
  };
  /** Ephemeral debug observation; never part of the persisted reading contract. */
  readonly mangaProbes?: {
    readonly network?: { finish(sourceId: string, bookId: string): void };
  };
  /** Optional preparation has read authority only; foreground gateways own repairs. */
  readonly allowSourceContentCorrection?: boolean;
  /** Read one bounded persisted entry through the dedicated storage operation. */
  readPreparedEntryAsync?(params: JsonObject): Promise<JsonObject>;
}
