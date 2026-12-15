import type { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadAction, SharedDownloadJob } from '../application/SharedDownloadCoordinator';

export interface SharedDownloadActionCapabilities {
  readonly canDownload: boolean;
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canCancel: boolean;
  readonly canDelete: boolean;
}

export function downloadChapterRowKey(opening: string, bookKey: string, chapter: DownloadChapter): string {
  return JSON.stringify([opening, bookKey, chapter.index, chapter.chapterId]);
}

export function resolveDownloadChapterRow(opening: string, book: DownloadBookView, index: number,
  key: string): DownloadChapter | undefined {
  const current = book.chapters.find((chapter: DownloadChapter): boolean => chapter.index === index);
  return current?.navigable && downloadChapterRowKey(opening, book.key, current) === key ? current : undefined;
}

export function downloadDeleteIdentity(books: DownloadBookView[], selection?: DownloadChapter[]): string {
  return JSON.stringify(books.map(book => ({
    sourceId: book.book.sourceId, bookId: book.book.bookId, kind: book.kind,
    addedAt: book.book.addedAt, wholeBook: selection === undefined,
    chapters: (selection ?? book.chapters).map(chapter => ({
      index: chapter.index, url: chapter.chapterId, title: chapter.title, version: chapter.manifestVersion,
    })),
  })));
}

export function compareDownloadBookViews(left: DownloadBookView, right: DownloadBookView, sortTitle: boolean): number {
  if (sortTitle) return left.book.title.localeCompare(right.book.title);
  return (right.book.lastReadAt ?? 0) - (left.book.lastReadAt ?? 0) ||
    (right.book.addedAt ?? 0) - (left.book.addedAt ?? 0) ||
    left.book.title.localeCompare(right.book.title);
}

export function sortDownloadBookViews(rows: DownloadBookView[], sortTitle: boolean): DownloadBookView[] {
  return rows.sort((left: DownloadBookView, right: DownloadBookView): number => compareDownloadBookViews(left, right, sortTitle));
}

export function canSelectDownloadBook(book: DownloadBookView): boolean {
  return book.book.sourceId !== 'local' && book.kind !== 'audio' && book.book.contentKind !== 'audio';
}

const EMPTY_ACTION_CAPABILITIES: SharedDownloadActionCapabilities = {
  canDownload: false,
  canPause: false,
  canResume: false,
  canCancel: false,
  canDelete: false,
};

function liveJobActionCapabilities(
  job: SharedDownloadJob | undefined,
  navigable?: readonly DownloadChapter[],
): SharedDownloadActionCapabilities {
  if (job === undefined) return EMPTY_ACTION_CAPABILITIES;
  const canResume = navigable === undefined
    ? (job.status === 'paused' && job.pausedIndexes.length > 0) ||
      (job.status === 'failed' && (job.pausedIndexes.length > 0 || job.requestedIndexes.length > 0))
    : (job.status === 'paused' || job.status === 'failed') &&
      (job.pausedIndexes.length > 0 ||
        (job.status === 'failed' && job.requestedIndexes.some((index: number): boolean =>
          !navigable.some((chapter: DownloadChapter): boolean => chapter.index === index && chapter.saved))) ||
        navigable.some((chapter: DownloadChapter): boolean =>
          chapter.state === 'paused' || (job.status === 'failed' && chapter.state === 'failed')));
  const canPause = job.status === 'queued' || job.status === 'downloading';
  const canCancel = job.status === 'queued' || job.status === 'downloading' ||
    job.status === 'paused' || job.status === 'failed';
  return {
    canDownload: false,
    canPause,
    canResume,
    canCancel,
    canDelete: false,
  };
}

function bookCapabilities(book: DownloadBookView, job: SharedDownloadJob | undefined,
  chapters?: readonly DownloadChapter[]): SharedDownloadActionCapabilities {
  if (!canSelectDownloadBook(book)) {
    return EMPTY_ACTION_CAPABILITIES;
  }
  const navigable = book.chapters.filter((chapter: DownloadChapter): boolean => chapter.navigable);
  if (chapters !== undefined) {
    const targets = chapters.filter((chapter: DownloadChapter): boolean => chapter.navigable);
    if (targets.length === 0) {
      return EMPTY_ACTION_CAPABILITIES;
    }
    const jobActive = job?.status === 'queued' || job?.status === 'downloading';
    const jobCancelable = jobActive || job?.status === 'paused' || job?.status === 'failed';
    const canResume = targets.some((chapter: DownloadChapter): boolean =>
      chapter.state === 'paused' ||
      (job?.status === 'failed' && !chapter.saved && (chapter.state === 'failed' || job.requestedIndexes.includes(chapter.index))));
    const canPause = targets.some((chapter: DownloadChapter): boolean =>
      chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'failed' ||
      (jobActive && !chapter.saved && chapter.state !== 'paused' && (job?.requestedIndexes.includes(chapter.index) ?? false)));
    const canCancel = targets.some((chapter: DownloadChapter): boolean =>
      chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'paused' || chapter.state === 'failed' ||
      (jobCancelable && ((job?.requestedIndexes.includes(chapter.index) ?? false) || (job?.pausedIndexes.includes(chapter.index) ?? false))));
    const canDownload = targets.some((chapter: DownloadChapter): boolean =>
      !chapter.saved && chapter.state !== 'queued' && chapter.state !== 'inProgress');
    const canDelete = targets.some((chapter: DownloadChapter): boolean => chapter.readable());
    return { canDownload, canPause, canResume, canCancel, canDelete };
  }
  const jobCaps = liveJobActionCapabilities(job, navigable);
  const canResume = jobCaps.canResume ||
    (book.ready && navigable.some((chapter: DownloadChapter): boolean => chapter.state === 'paused'));
  const canPause = jobCaps.canPause ||
    navigable.some((chapter: DownloadChapter): boolean =>
      chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'failed');
  const canCancel = jobCaps.canCancel ||
    navigable.some((chapter: DownloadChapter): boolean =>
      chapter.state === 'queued' || chapter.state === 'inProgress' || chapter.state === 'paused' || chapter.state === 'failed');
  const canDownload = !book.ready || navigable.some((chapter: DownloadChapter): boolean =>
    !chapter.saved && chapter.state !== 'queued' && chapter.state !== 'inProgress');
  const canDelete = book.saved() > 0 || navigable.some((chapter: DownloadChapter): boolean => chapter.readable());
  return { canDownload, canPause, canResume, canCancel, canDelete };
}

/** Canonical per-book eligibility for selection & coordinator dispatch.
 * Confirmed books use full book/chapter capabilities; unconfirmed book-level
 * rows derive live job controls solely from the matching SharedDownloadJob
 * without reading unconfirmed cached chapters. */
export function resolveEligibleBookCapabilities(
  book: DownloadBookView,
  job: SharedDownloadJob | undefined,
  chapters?: readonly DownloadChapter[],
): SharedDownloadActionCapabilities {
  if (!canSelectDownloadBook(book)) {
    return EMPTY_ACTION_CAPABILITIES;
  }
  if (book.confirmed) {
    return bookCapabilities(book, job, chapters);
  }
  if (chapters !== undefined || job === undefined) {
    return EMPTY_ACTION_CAPABILITIES;
  }
  return liveJobActionCapabilities(job);
}

export function resolveSharedDownloadActionCapabilities(books: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[], chapters?: readonly DownloadChapter[],
  enforceEligibility: boolean = false): SharedDownloadActionCapabilities {
  if (books.length === 0) {
    return EMPTY_ACTION_CAPABILITIES;
  }
  const jobMap = new Map<string, SharedDownloadJob>(jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]));
  let canDownload = false;
  let canPause = false;
  let canResume = false;
  let canCancel = false;
  let canDelete = false;
  for (const book of books) {
    const job = jobMap.get(book.key);
    const scopedChapters = books.length === 1 ? chapters : undefined;
    const caps = enforceEligibility
      ? resolveEligibleBookCapabilities(book, job, scopedChapters)
      : bookCapabilities(book, job, scopedChapters);
    canDownload = canDownload || caps.canDownload;
    canPause = canPause || caps.canPause;
    canResume = canResume || caps.canResume;
    canCancel = canCancel || caps.canCancel;
    canDelete = canDelete || caps.canDelete;
  }
  return { canDownload, canPause, canResume, canCancel, canDelete };
}

export function isSharedDownloadActionAllowed(action: SharedDownloadAction, capabilities: SharedDownloadActionCapabilities): boolean {
  switch (action) {
    case 'download': return capabilities.canDownload;
    case 'pause': return capabilities.canPause;
    case 'resume': return capabilities.canResume;
    case 'cancel': return capabilities.canCancel;
    case 'delete': return capabilities.canDelete;
  }
}
