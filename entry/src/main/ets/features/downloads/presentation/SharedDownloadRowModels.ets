import type { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadJob, SharedDownloadJobStatus } from '../application/SharedDownloadCoordinator';
import { canSelectDownloadBook, downloadJobForBook, resolveEligibleBookCapabilities } from './SharedDownloadActionPolicy';

interface DownloadBookChapterSummary {
  savedCount: number;
  totalCount: number;
  hasQueued: boolean;
  hasInProgress: boolean;
  hasPaused: boolean;
  hasFailed: boolean;
}

function summarizeBookChapters(book: DownloadBookView): DownloadBookChapterSummary {
  let savedCount = 0;
  let totalCount = 0;
  let hasQueued = false;
  let hasInProgress = false;
  let hasPaused = false;
  let hasFailed = false;
  for (const chapter of book.chapters) {
    if (!chapter.navigable) continue;
    totalCount += 1;
    if (chapter.saved) savedCount += 1;
    if (chapter.state === 'queued') hasQueued = true;
    else if (chapter.state === 'inProgress') hasInProgress = true;
    else if (chapter.state === 'paused') hasPaused = true;
    else if (chapter.state === 'failed') hasFailed = true;
  }
  return { savedCount, totalCount, hasQueued, hasInProgress, hasPaused, hasFailed };
}

@Observed
export class DownloadBookRowModel {
  @Track readonly key: string;
  @Track sourceId: string;
  @Track title: string;
  @Track author: string;
  @Track coverUrl: string | undefined;
  @Track contentKind: 'text' | 'manga' | 'audio' | undefined;
  @Track bookKind: string | undefined;
  @Track ready: boolean;
  @Track error: string;
  @Track savedCount: number;
  @Track totalCount: number;
  @Track selectable: boolean;
  @Track manageable: boolean;
  @Track hasQueued: boolean;
  @Track hasInProgress: boolean;
  @Track hasPaused: boolean;
  @Track hasFailed: boolean;
  @Track canPause: boolean;
  @Track canResume: boolean;
  @Track canDownload: boolean;
  @Track jobStatus: SharedDownloadJobStatus | undefined;
  @Track jobProcessedChapters: number;
  @Track jobTotalChapters: number;
  @Track jobError: string;

  constructor(book: DownloadBookView, candidate: SharedDownloadJob | undefined) {
    const job = downloadJobForBook(book, candidate);
    const caps = resolveEligibleBookCapabilities(book, job);
    const summary = summarizeBookChapters(book);
    this.key = book.key;
    this.sourceId = book.book.sourceId;
    this.title = book.book.title;
    this.author = book.book.author ?? '';
    this.coverUrl = book.book.coverUrl;
    this.contentKind = book.kind;
    this.bookKind = book.book.kind;
    this.ready = book.ready;
    this.error = book.error;
    this.savedCount = summary.savedCount;
    this.totalCount = summary.totalCount;
    this.selectable = canSelectDownloadBook(book);
    this.manageable = this.selectable || caps.canCancel;
    this.hasQueued = summary.hasQueued;
    this.hasInProgress = summary.hasInProgress;
    this.hasPaused = summary.hasPaused;
    this.hasFailed = summary.hasFailed;
    this.canPause = caps.canPause;
    this.canResume = caps.canResume;
    this.canDownload = caps.canDownload;
    this.jobStatus = job?.status;
    this.jobProcessedChapters = job?.processedChapters ?? 0;
    this.jobTotalChapters = job?.totalChapters ?? 0;
    this.jobError = job?.error ?? '';
  }

  syncFrom(book: DownloadBookView, candidate: SharedDownloadJob | undefined): void {
    const job = downloadJobForBook(book, candidate);
    const caps = resolveEligibleBookCapabilities(book, job);
    const summary = summarizeBookChapters(book);
    const nextSourceId = book.book.sourceId;
    const nextTitle = book.book.title;
    const nextAuthor = book.book.author ?? '';
    const nextCoverUrl = book.book.coverUrl;
    const nextContentKind = book.kind;
    const nextBookKind = book.book.kind;
    const nextReady = book.ready;
    const nextError = book.error;
    const nextSelectable = canSelectDownloadBook(book);
    const nextManageable = nextSelectable || caps.canCancel;
    const nextJobStatus = job?.status;
    const nextJobProcessedChapters = job?.processedChapters ?? 0;
    const nextJobTotalChapters = job?.totalChapters ?? 0;
    const nextJobError = job?.error ?? '';

    if (this.sourceId !== nextSourceId) this.sourceId = nextSourceId;
    if (this.title !== nextTitle) this.title = nextTitle;
    if (this.author !== nextAuthor) this.author = nextAuthor;
    if (this.coverUrl !== nextCoverUrl) this.coverUrl = nextCoverUrl;
    if (this.contentKind !== nextContentKind) this.contentKind = nextContentKind;
    if (this.bookKind !== nextBookKind) this.bookKind = nextBookKind;
    if (this.ready !== nextReady) this.ready = nextReady;
    if (this.error !== nextError) this.error = nextError;
    if (this.savedCount !== summary.savedCount) this.savedCount = summary.savedCount;
    if (this.totalCount !== summary.totalCount) this.totalCount = summary.totalCount;
    if (this.selectable !== nextSelectable) this.selectable = nextSelectable;
    if (this.manageable !== nextManageable) this.manageable = nextManageable;
    if (this.hasQueued !== summary.hasQueued) this.hasQueued = summary.hasQueued;
    if (this.hasInProgress !== summary.hasInProgress) this.hasInProgress = summary.hasInProgress;
    if (this.hasPaused !== summary.hasPaused) this.hasPaused = summary.hasPaused;
    if (this.hasFailed !== summary.hasFailed) this.hasFailed = summary.hasFailed;
    if (this.canPause !== caps.canPause) this.canPause = caps.canPause;
    if (this.canResume !== caps.canResume) this.canResume = caps.canResume;
    if (this.canDownload !== caps.canDownload) this.canDownload = caps.canDownload;
    if (this.jobStatus !== nextJobStatus) this.jobStatus = nextJobStatus;
    if (this.jobProcessedChapters !== nextJobProcessedChapters) this.jobProcessedChapters = nextJobProcessedChapters;
    if (this.jobTotalChapters !== nextJobTotalChapters) this.jobTotalChapters = nextJobTotalChapters;
    if (this.jobError !== nextJobError) this.jobError = nextJobError;
  }
}

@Observed
export class DownloadChapterRowModel {
  @Track readonly key: string;
  @Track readonly index: number;
  @Track readonly chapterId: string;
  @Track title: string;
  @Track navigable: boolean;
  @Track readable: boolean;
  @Track statusLabel: string;

  constructor(key: string, chapter: DownloadChapter) {
    this.key = key;
    this.index = chapter.index;
    this.chapterId = chapter.chapterId;
    this.title = chapter.title;
    this.navigable = chapter.navigable;
    this.readable = chapter.readable();
    this.statusLabel = chapter.label();
  }

  syncFrom(chapter: DownloadChapter): void {
    const nextTitle = chapter.title;
    const nextNavigable = chapter.navigable;
    const nextReadable = chapter.readable();
    const nextStatusLabel = chapter.label();

    if (this.title !== nextTitle) this.title = nextTitle;
    if (this.navigable !== nextNavigable) this.navigable = nextNavigable;
    if (this.readable !== nextReadable) this.readable = nextReadable;
    if (this.statusLabel !== nextStatusLabel) this.statusLabel = nextStatusLabel;
  }
}
