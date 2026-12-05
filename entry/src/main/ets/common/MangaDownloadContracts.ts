import type { MangaChapterIdentity } from './MangaContracts';

export type MangaDownloadOperation = 'pause' | 'resume' | 'cancel';
export type MangaDownloadActionId = 'downloadChapter' | 'downloadBook' | MangaDownloadOperation |
  'releaseRetention' | 'deleteDownloads' | 'clearCache' | 'updateChapter';
export interface MangaDownloadAction { id: MangaDownloadActionId; label: string; }
export type MangaDownloadChapterState = 'missing' | 'queued' | 'paused' | 'inProgress' |
  'cached' | 'completed' | 'failed' | 'cancelled';
export interface MangaDownloadChapterStatus {
  chapterIndex: number;
  chapter: MangaChapterIdentity;
  manifestVersion?: string;
  state: MangaDownloadChapterState;
  attempts: number;
  maxAttempts: number;
}
export interface MangaDownloadRetention {
  chapter: MangaChapterIdentity;
  manifestVersion: string;
  retainedAt: number;
}
export interface MangaDownloadSnapshot {
  chapters: MangaDownloadChapterStatus[];
  retentions: MangaDownloadRetention[];
  downloadChapters: MangaChapterIdentity[];
}
export interface MangaDownloadDeleteOutcome { removedVersions: number; protectedVersions: number; }
