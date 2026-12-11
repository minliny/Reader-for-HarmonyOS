import type { ReadingDownloadCoordinatorPort } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import type {
  ReadingDownloadsPort,
  ReadingEntryPreparationsPort,
  ReadingImageResourcesPort,
} from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';
import { createReadingImageResourcesFixture } from './reading-image-resources-fixture.ts';

interface DownloadRuntimePortOverrides {
  imageResources?: Partial<ReadingImageResourcesPort>;
  downloads?: Partial<ReadingDownloadsPort>;
  preparations?: Partial<ReadingEntryPreparationsPort>;
}

export function createDownloadRuntimePortFixture<T extends object>(
  runtime: T,
  overrides: DownloadRuntimePortOverrides = {},
): T & {
  imageResources: ReadingImageResourcesPort;
  downloads: ReadingDownloadsPort;
  readingEntryPreparations: () => ReadingEntryPreparationsPort;
} {
  return {
    ...runtime,
    imageResources: createReadingImageResourcesFixture(overrides.imageResources),
    downloads: {
      getDownloadCoordinator: (): ReadingDownloadCoordinatorPort => {
        return {
          submit: async (): Promise<never> => {
            throw new Error('DOWNLOAD_COORDINATOR_FIXTURE_UNUSED');
          },
          operate: async (): Promise<never> => {
            throw new Error('DOWNLOAD_COORDINATOR_FIXTURE_UNUSED');
          },
        };
      },
      waitForDownloadStorageIdle: async (): Promise<void> => {},
      releaseLegacyDownloadProtection: async (): Promise<void> => {},
      ...overrides.downloads,
    },
    readingEntryPreparations: (): ReadingEntryPreparationsPort => ({
      setForeground: (): void => {},
      setPaused: (): void => {},
      setVisibleBooks: (): void => {},
      noteReadingPreparationIntent: (): void => {},
      preparePersistedShelf: async (): Promise<void> => {},
      observeDeepReadingPrefetchNetwork: (): (() => void) => (): void => {},
      deepReadingPrefetchNetworkAllowed: (): boolean => false,
      canDeepReadingPrefetchWrite: async (): Promise<boolean> => false,
      isMangaPreparationForeground: (): boolean => false,
      captureContentValidity: (): (() => boolean) => (): boolean => true,
      captureMangaImageContentValidity: (): (() => boolean) => (): boolean => true,
      waitForContentIdle: async (): Promise<void> => {},
      ...overrides.preparations,
    }),
  };
}
