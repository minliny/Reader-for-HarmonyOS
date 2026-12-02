import type { ReadingImageCleanupFile, ReadingTextStorageChapter } from '../../../platform/reading-resources/ReadingImageDiskCache';

/** Verified storage-owner measurements; unknown is never a bookshelf estimate. */
export interface DownloadStorageSummary {
  totalBytes?: number;
  retainedBytes?: number;
  automaticBytes?: number;
  /** Executable candidates after protected reading/download content is excluded. */
  cleanableBytes?: number;
  availableBytes?: number;
}

export interface SharedDownloadCleanupResult extends DownloadStorageSummary {
  /** Core canonical UTF-8 body bytes; SQLite file shrink is not promised. */
  removedContentBytes: number;
  /** Host inodes actually released after the exact claim/unlink handoff. */
  deletedBytes: number;
  deletedFiles: number;
  cleanupError?: string;
}

export interface SettingsTextCleanupJournal {
  version: 2;
  scope: 'text';
  phase: 'pending' | 'core_confirmed' | 'host_completed' | 'confirmed';
  result?: SharedDownloadCleanupResult;
  removedContentBytes?: number;
  beforeTextFiles?: ReadingImageCleanupFile[];
  pendingHostChapters?: ReadingTextStorageChapter[];
  cleanupError?: string;
}
