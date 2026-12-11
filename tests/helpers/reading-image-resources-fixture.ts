import assert from 'node:assert/strict';
import type { ReadingImageResourcesPort } from '../../entry/src/main/ets/common/reading/ReadingFlowTypes.ts';

/** A strict child-owner fixture. Tests opt into image I/O explicitly. */
export function createReadingImageResourcesFixture(
  overrides: Partial<ReadingImageResourcesPort> = {},
): ReadingImageResourcesPort {
  return {
    storage: { clearChapter: async (): Promise<void> => {} },
    loadReadingImage: async () => assert.fail('unexpected reading image load'),
    readMangaImageForSave: async () => undefined,
    prefetchReadingImage: async (): Promise<void> => {},
    beginMangaDisplaySession: (): number => 1,
    endMangaDisplaySession: (): void => {},
    tryAcquireMangaPreparedImage: () => undefined,
    markOfflineImageChapterComplete: async (): Promise<void> => {},
    isOfflineImageChapterComplete: async (): Promise<boolean> => false,
    clearOfflineBookImages: async (): Promise<void> => {},
    listMangaDownloadChapters: async () => [],
    listMangaDownloadVersions: async () => [],
    deleteMangaDownload: async (): Promise<boolean> => false,
    invalidateMangaClassifications: (): void => {},
    releaseReadingImage: (): void => {},
    ...overrides,
  };
}
