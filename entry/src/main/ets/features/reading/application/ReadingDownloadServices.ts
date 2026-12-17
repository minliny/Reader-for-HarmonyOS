import type {
  ReadingDownloadOfflinePort,
  ReadingDownloadRequest,
  ReadingDownloadServicesPort,
} from '../../../common/reading/ReadingDownloadServices';
import type { ReadingDownloadRuntimePort } from '../../../common/reading/ReadingFlowTypes';
import { CacheClearOperationIntentStore } from './ReadingLegacyOperationDrain';
import { ReadingOfflineGateway, TextPrefetchSuspended } from './ReadingOfflineGateway';
import { ReadingSessionGateway } from './ReadingSessionGateway';

/**
 * Reading-owned implementation of the narrow download port. Download features
 * consume this through the runtime host instead of importing reading modules.
 */
export function createReadingDownloadServices(): ReadingDownloadServicesPort {
  return {
    createDownloadOfflineGateway(
      runtime: ReadingDownloadRuntimePort,
      ownsRuntime: () => boolean,
      downloadRequest?: ReadingDownloadRequest,
    ): ReadingDownloadOfflinePort {
      return new ReadingOfflineGateway(runtime, new CacheClearOperationIntentStore(runtime, ownsRuntime),
        true, downloadRequest);
    },
    isTextPrefetchSuspended(error: unknown): boolean {
      return error instanceof TextPrefetchSuspended;
    },
    openCachedCatalogSession(runtime, seed, isCurrent, contextIsCurrent, allowMangaCatalog, requireDirectoryProof) {
      return ReadingSessionGateway.openCachedCatalogSession(runtime, seed, isCurrent, contextIsCurrent,
        allowMangaCatalog, requireDirectoryProof);
    },
    acquireRemoteSession(runtime, seed, options) {
      return ReadingSessionGateway.acquireRemoteSession(runtime, seed, options);
    },
  };
}
