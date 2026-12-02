import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';

export type SharedDownloadAction = 'download' | 'pause' | 'resume' | 'cancel' | 'delete';
export type SharedDownloadJobStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
export interface SharedDownloadExpectedChapter { chapterIndex: number; chapterId: string; }
export interface SharedDownloadTarget {
  book: ShelfBook;
  chapterIndexes?: number[];
  /** Exact current page DTO proof, including a book's very first request. */
  expectedChapters?: SharedDownloadExpectedChapter[];
}
export interface SharedDownloadAcceptance { key: string; accepted: boolean; alreadyRunning: boolean; requestedChapters: number; }
export interface SharedDownloadPreservedRetention { chapterIndex: number; chapterId: string; }

export interface SharedDownloadIntent<TSession = unknown> {
  version: 1;
  key: string;
  book: ShelfBook;
  session: TSession;
  requestedIndexes: number[];
  /** Explicitly saved content keeps its retention after task cancellation. */
  retainedIndexes: number[];
  /** Before-images retain old physical Core slots after an exact URL reindex. */
  preservedRetentions: SharedDownloadPreservedRetention[];
  pausedIndexes: number[];
  status: SharedDownloadJobStatus;
  error: string;
  updatedAt: number;
}

export interface SharedDownloadIntentPersistence<TSession = unknown> {
  load(): Promise<SharedDownloadIntent<TSession>[]>;
  save(intents: SharedDownloadIntent<TSession>[]): Promise<void>;
}
