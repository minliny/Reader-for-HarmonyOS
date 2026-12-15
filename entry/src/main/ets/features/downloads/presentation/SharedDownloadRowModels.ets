import type { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadJob, SharedDownloadJobStatus } from '../application/SharedDownloadCoordinator';
import { canSelectDownloadBook, downloadJobForBook, resolveEligibleBookCapabilities } from './SharedDownloadActionPolicy';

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
  @Track jobStatus: SharedDownloadJobStatus | undefined;
  @Track jobProcessedChapters: number;
  @Track jobTotalChapters: number;
  @Track jobError: string;

  constructor(book: DownloadBookView, candidate: SharedDownloadJob | undefined) {
    const job = downloadJobForBook(book, candidate);
    let savedCount = 0;
    let totalCount = 0;
    for (const chapter of book.chapters) {
      if (chapter.saved) savedCount += 1;
      if (chapter.navigable) totalCount += 1;
    }
    this.key = book.key;
    this.sourceId = book.book.sourceId;
    this.title = book.book.title;
    this.author = book.book.author ?? '';
    this.coverUrl = book.book.coverUrl;
    this.contentKind = book.kind;
    this.bookKind = book.book.kind;
    this.ready = book.ready;
    this.error = book.error;
    this.savedCount = savedCount;
    this.totalCount = totalCount;
    this.selectable = canSelectDownloadBook(book);
    this.manageable = this.selectable || resolveEligibleBookCapabilities(book, job).canCancel;
    this.jobStatus = job?.status;
    this.jobProcessedChapters = job?.processedChapters ?? 0;
    this.jobTotalChapters = job?.totalChapters ?? 0;
    this.jobError = job?.error ?? '';
  }

  syncFrom(book: DownloadBookView, candidate: SharedDownloadJob | undefined): void {
    const job = downloadJobForBook(book, candidate);
    let savedCount = 0;
    let totalCount = 0;
    for (const chapter of book.chapters) {
      if (chapter.saved) savedCount += 1;
      if (chapter.navigable) totalCount += 1;
    }
    const nextSourceId = book.book.sourceId;
    const nextTitle = book.book.title;
    const nextAuthor = book.book.author ?? '';
    const nextCoverUrl = book.book.coverUrl;
    const nextContentKind = book.kind;
    const nextBookKind = book.book.kind;
    const nextReady = book.ready;
    const nextError = book.error;
    const nextSelectable = canSelectDownloadBook(book);
    const nextManageable = nextSelectable || resolveEligibleBookCapabilities(book, job).canCancel;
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
    if (this.savedCount !== savedCount) this.savedCount = savedCount;
    if (this.totalCount !== totalCount) this.totalCount = totalCount;
    if (this.selectable !== nextSelectable) this.selectable = nextSelectable;
    if (this.manageable !== nextManageable) this.manageable = nextManageable;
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
