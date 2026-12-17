import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../BookRequestTypes';
import type { ReaderWriteEvidence } from '../../app/ReaderWriteEvidence';
import type { CacheChapterStatus } from './RemoteReadingContract';
import type {
  RemoteReadingBookSeed,
  RemoteReadingOpenOptions,
  RemoteReadingSession,
  ReadingDownloadRuntimePort,
} from './ReadingFlowTypes';

/** Narrow port consumed by download scheduling without importing reading feature modules. */
export type ReadingDownloadRequest = (
  method: string,
  params?: JsonObject,
  options?: BookRequestOptions,
) => Promise<ReaderCoreResultEvent>;

export interface ReadingDownloadChapterProgress {
  completedChapters: number;
  failedChapters: number;
  firstFailure?: { chapterIndex: number; reason: string };
}

export interface ReadingDownloadTextRangeOptions {
  isCurrent: () => boolean;
  keepRange: () => boolean;
  suspendWire?: () => boolean;
  resumingPausedRange?: boolean;
  wantsChapter: (index: number) => boolean;
  onProgress: (indexes: number[]) => void;
  onBookChanged: () => void;
}

export interface ReadingDownloadTextRangeResult {
  completed: Set<number>;
  failures: Map<number, string>;
}

export interface ReadingDownloadTextRecovery {
  current: () => boolean;
  previous: Map<number, CacheChapterStatus>;
  withdrawn?: Set<number>;
  legacySingle: boolean;
}

export interface ReadingDownloadOfflinePort {
  retireLiveClears(): void;
  prefetchSelectedChapter(
    session: RemoteReadingSession,
    chapterIndex: number,
    isCurrent?: () => boolean,
  ): Promise<ReadingDownloadChapterProgress>;
  prefetchTextRange(
    session: RemoteReadingSession,
    start: number,
    end: number,
    options: ReadingDownloadTextRangeOptions,
  ): Promise<ReadingDownloadTextRangeResult>;
  recoverTextRange(
    session: RemoteReadingSession,
    data: JsonObject,
    start: number,
    end: number,
    recovery: ReadingDownloadTextRecovery,
  ): Promise<void>;
  clearBook(
    session: RemoteReadingSession,
    isCurrent?: () => boolean,
    evidence?: ReaderWriteEvidence,
    expected?: { expectedCatalogVersion?: string },
  ): Promise<void>;
  clearChapter(
    session: RemoteReadingSession,
    chapterIndex: number,
    isCurrent?: () => boolean,
    evidence?: ReaderWriteEvidence,
    expected?: { expectedCatalogVersion?: string; expectedChapterId?: string },
  ): Promise<void>;
}

export interface ReadingDownloadServicesPort {
  createDownloadOfflineGateway(
    runtime: ReadingDownloadRuntimePort,
    ownsRuntime: () => boolean,
    downloadRequest?: ReadingDownloadRequest,
  ): ReadingDownloadOfflinePort;
  isTextPrefetchSuspended(error: unknown): boolean;
  openCachedCatalogSession(
    runtime: ReadingDownloadRuntimePort,
    seed: RemoteReadingBookSeed,
    isCurrent?: () => boolean,
    contextIsCurrent?: boolean,
    allowMangaCatalog?: boolean,
    requireDirectoryProof?: boolean,
  ): Promise<RemoteReadingSession>;
  acquireRemoteSession(
    runtime: ReadingDownloadRuntimePort,
    seed: RemoteReadingBookSeed,
    options?: RemoteReadingOpenOptions,
  ): Promise<RemoteReadingSession>;
}

export interface ReadingDownloadServiceHost {
  readingDownloadServices?(): ReadingDownloadServicesPort;
}

export function readingDownloadServicesOf(host: ReadingDownloadServiceHost): ReadingDownloadServicesPort {
  const services = host.readingDownloadServices?.();
  if (services === undefined) throw new Error('READING_DOWNLOAD_SERVICES_UNAVAILABLE');
  return services;
}
