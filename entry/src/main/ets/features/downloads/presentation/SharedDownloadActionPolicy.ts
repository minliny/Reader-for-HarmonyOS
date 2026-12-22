import { readableBookshelfSourceName } from '../../../common/BookshelfSourceNameProjection';
import type { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadAction, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import type { SharedDownloadFilterState, SharedDownloadFilterType } from './SharedDownloadUiContract';

export interface SharedDownloadBookFilter {
  readonly query: string;
  readonly type: SharedDownloadFilterType | 'audio';
  readonly state: SharedDownloadFilterState;
}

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

export function downloadJobForBook(book: DownloadBookView, job?: SharedDownloadJob): SharedDownloadJob | undefined {
  return job !== undefined && job.key === book.key && job.book.sourceId === book.book.sourceId &&
    job.book.bookId === book.book.bookId && job.book.addedAt === book.book.addedAt ? job : undefined;
}

export function canSelectDownloadBook(book: DownloadBookView): boolean {
  return book.book.sourceId !== 'local' && (book.book.addedAt !== 0 || book.confirmed) &&
    (book.kind === 'text' || book.kind === 'manga') &&
    book.kind === book.book.contentKind;
}

export function downloadBookFilterSignature(view: SharedDownloadBookFilter): string {
  return JSON.stringify([view.type, view.state, view.query.trim().toLowerCase()]);
}

export function filterDownloadBookViews(
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view: SharedDownloadBookFilter,
): DownloadBookView[] {
  const query = view.query.trim().toLowerCase();
  const jobMap = new Map<string, SharedDownloadJob>();
  for (const job of jobs) {
    jobMap.set(job.key, job);
  }
  return rows.filter((book: DownloadBookView): boolean => {
    if (view.type !== 'all' && view.type !== book.kind) return false;
    if (query.length > 0) {
      const rawSource = (book.book.sourceName ?? '').trim();
      const sourceText = readableBookshelfSourceName(book.book.sourceId, rawSource) ? rawSource : '';
      if (!`${book.book.title} ${book.book.author ?? ''} ${sourceText}`.toLowerCase().includes(query)) return false;
    }
    if (view.state === 'active') {
      const jobStatus = downloadJobForBook(book, jobMap.get(book.key))?.status;
      return jobStatus === 'queued' || jobStatus === 'downloading' || book.running();
    }
    if (view.state === 'saved') return book.saved() > 0;
    if (view.state === 'missing') return book.ready && book.saved() < book.total();
    return view.state === 'all';
  });
}

export function resolveVisibleSelectableBookKeys(
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view: SharedDownloadBookFilter,
  sortTitle: boolean = false,
): string[] {
  const visible = sortDownloadBookViews(filterDownloadBookViews(rows, jobs, view), sortTitle);
  const keys: string[] = [];
  for (const book of visible) {
    if (canSelectDownloadBook(book)) {
      keys.push(book.key);
    }
  }
  return keys;
}

export function resolveVisibleSelectedDownloadBooks(
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view: SharedDownloadBookFilter,
  selectedBooks: readonly string[],
  sortTitle: boolean = false,
): DownloadBookView[] {
  if (selectedBooks.length === 0) return [];
  const selectedSet = new Set<string>(selectedBooks);
  const visible = sortDownloadBookViews(filterDownloadBookViews(rows, jobs, view), sortTitle);
  return visible.filter((book: DownloadBookView): boolean => canSelectDownloadBook(book) && selectedSet.has(book.key));
}

export function resolveVisibleSelectedBookKeys(
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view: SharedDownloadBookFilter,
  selectedBooks: readonly string[],
): string[] {
  if (selectedBooks.length === 0) return [];
  const selectedSet = new Set<string>(selectedBooks);
  const visible = filterDownloadBookViews(rows, jobs, view);
  const keys: string[] = [];
  for (const book of visible) {
    if (canSelectDownloadBook(book) && selectedSet.has(book.key)) {
      keys.push(book.key);
    }
  }
  return keys;
}

/**
 * Drops selected book keys whose live shelf instance (`addedAt`) changed,
 * disappeared, or became non-selectable after the user selected them.
 */
export function pruneSelectedBookKeysByInstance(
  rows: readonly DownloadBookView[],
  selectedBooks: readonly string[],
  selectedAddedAt: ReadonlyMap<string, number>,
): string[] {
  if (selectedBooks.length === 0) return [];
  const liveByKey = new Map<string, DownloadBookView>();
  for (const row of rows) {
    liveByKey.set(row.key, row);
  }
  return selectedBooks.filter((key: string): boolean => {
    const live = liveByKey.get(key);
    if (live === undefined || !canSelectDownloadBook(live)) return false;
    const expectedAddedAt = selectedAddedAt.get(key);
    if (expectedAddedAt === undefined) return true;
    return (live.book.addedAt ?? 0) === expectedAddedAt;
  });
}

export function toggleVisibleSelectAllBookKeys(
  visibleSelectableKeys: readonly string[],
  selectedBooks: readonly string[],
): string[] {
  if (visibleSelectableKeys.length === 0) {
    return selectedBooks.slice();
  }
  const selectedSet = new Set<string>(selectedBooks);
  const allVisibleSelected = visibleSelectableKeys.every((key: string): boolean => selectedSet.has(key));
  const visibleSet = new Set<string>(visibleSelectableKeys);
  if (allVisibleSelected) {
    return selectedBooks.filter((key: string): boolean => !visibleSet.has(key));
  }
  const next = selectedBooks.slice();
  for (const key of visibleSelectableKeys) {
    if (!selectedSet.has(key)) {
      selectedSet.add(key);
      next.push(key);
    }
  }
  return next;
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
  const hasActivePausedChapters = (job.status === 'queued' || job.status === 'downloading') && job.pausedIndexes.length > 0;
  const canResume = hasActivePausedChapters || (navigable === undefined
    ? (job.status === 'paused' && job.pausedIndexes.length > 0) ||
      (job.status === 'failed' && (job.pausedIndexes.length > 0 || job.requestedIndexes.length > 0))
    : (job.status === 'paused' || job.status === 'failed') &&
      (job.pausedIndexes.length > 0 ||
        (job.status === 'failed' && job.requestedIndexes.some((index: number): boolean =>
          !navigable.some((chapter: DownloadChapter): boolean => chapter.index === index && chapter.saved))) ||
        navigable.some((chapter: DownloadChapter): boolean =>
          chapter.state === 'paused' || (job.status === 'failed' && chapter.state === 'failed'))));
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

// A missing or changed media classification must not strand a live job. Only
// withdrawal is allowed, against the original book instance and at book scope.
function withdrawalCapabilities(book: DownloadBookView, job?: SharedDownloadJob,
  chapters?: readonly DownloadChapter[]): SharedDownloadActionCapabilities {
  if (chapters !== undefined || book.book.sourceId === 'local' || job === undefined ||
    (job.book.contentKind !== 'text' && job.book.contentKind !== 'manga'))
    return EMPTY_ACTION_CAPABILITIES;
  const live = liveJobActionCapabilities(job);
  return { canDownload: false, canResume: false, canDelete: false, canPause: live.canPause, canCancel: live.canCancel };
}

function bookCapabilities(book: DownloadBookView, candidate: SharedDownloadJob | undefined,
  chapters?: readonly DownloadChapter[]): SharedDownloadActionCapabilities {
  const job = downloadJobForBook(book, candidate);
  if (!canSelectDownloadBook(book)) {
    return withdrawalCapabilities(book, job, chapters);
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
      (job === undefined && (chapter.state === 'queued' || chapter.state === 'failed')) ||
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
    (book.ready && navigable.some((chapter: DownloadChapter): boolean =>
      chapter.state === 'paused' || (job === undefined && chapter.state === 'queued')));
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
  if (book.confirmed || !canSelectDownloadBook(book)) {
    return bookCapabilities(book, job, chapters);
  }
  if (chapters !== undefined || job === undefined) {
    return EMPTY_ACTION_CAPABILITIES;
  }
  return liveJobActionCapabilities(downloadJobForBook(book, job));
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

export interface SharedDownloadSelectionDockPrimaryAction {
  readonly label: '继续' | '下载';
  readonly enabled: boolean;
  readonly action: 'resume' | 'download';
}

/** Empty means no new download; undefined preserves whole-book admission before its chapters hydrate. */
export function resolveSelectionNewDownloadChapters(
  book: DownloadBookView, candidate: SharedDownloadJob | undefined,
): DownloadChapter[] | undefined {
  const job = downloadJobForBook(book, candidate);
  const capabilities = resolveEligibleBookCapabilities(book, job);
  if (!capabilities.canDownload) return [];
  const active = job?.status === 'queued' || job?.status === 'downloading';
  if (!book.ready) return capabilities.canResume || active ? [] : undefined;
  const existingRequests = new Set(job?.pausedIndexes ?? []);
  if (job !== undefined && (active || job.status === 'failed' || job.status === 'paused')) {
    for (const index of job.requestedIndexes) existingRequests.add(index);
  }
  return book.chapters.filter((chapter: DownloadChapter): boolean =>
    chapter.navigable && !chapter.saved && !existingRequests.has(chapter.index) &&
    chapter.state !== 'paused' && chapter.state !== 'queued' && chapter.state !== 'inProgress');
}

export function resolveSharedDownloadSelectionDockCapabilities(
  books: readonly DownloadBookView[], jobs: readonly SharedDownloadJob[],
): SharedDownloadActionCapabilities {
  const capabilities = resolveSharedDownloadActionCapabilities(books, jobs, undefined, true);
  const jobMap = new Map<string, SharedDownloadJob>(jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]));
  const canDownload = books.some((book: DownloadBookView): boolean => {
    const chapters = resolveSelectionNewDownloadChapters(book, jobMap.get(book.key));
    return chapters === undefined || chapters.length > 0;
  });
  return { ...capabilities, canDownload };
}

export function resolveSharedDownloadSelectionDockPrimaryActions(
  capabilities: SharedDownloadActionCapabilities,
): SharedDownloadSelectionDockPrimaryAction[] {
  return [
    { label: '继续', enabled: capabilities.canResume, action: 'resume' },
    { label: '下载', enabled: capabilities.canDownload, action: 'download' },
  ];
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

export function canReleaseDownloadRetention(
  books: readonly DownloadBookView[],
  chapters?: readonly DownloadChapter[],
): boolean {
  for (const book of books) {
    if (!book.confirmed || !canSelectDownloadBook(book) || book.kind !== 'manga') continue;
    const scoped = books.length === 1 && chapters !== undefined ? chapters : book.chapters;
    if (scoped.some((chapter: DownloadChapter): boolean => chapter.navigable && chapter.retained)) {
      return true;
    }
  }
  return false;
}

export type SharedDownloadRowPrimaryActionKind = 'pause' | 'resume' | 'retry' | 'manage';

export interface SharedDownloadRowPrimaryActionInput {
  readonly selectable: boolean;
  readonly manageable: boolean;
  readonly jobStatus: SharedDownloadJob['status'] | undefined;
  readonly hasQueued: boolean;
  readonly hasInProgress: boolean;
  readonly hasPaused: boolean;
  readonly hasFailed: boolean;
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canDownload: boolean;
}

export interface SharedDownloadRowPrimaryAction {
  readonly kind: SharedDownloadRowPrimaryActionKind;
  readonly label: '暂停' | '继续' | '重试' | '管理';
  readonly variant: 'primary' | 'tonal';
  readonly enabled: boolean;
  readonly showMore: boolean;
}

export function resolveDownloadBookRowTrailingAction(
  input: SharedDownloadRowPrimaryActionInput,
): SharedDownloadRowPrimaryAction {
  if (!input.manageable) {
    return { kind: 'manage', label: '管理', variant: 'tonal', enabled: false, showMore: false };
  }
  if (!input.selectable) {
    if (input.canPause) {
      return { kind: 'pause', label: '暂停', variant: 'primary', enabled: true, showMore: true };
    }
    return { kind: 'manage', label: '管理', variant: 'tonal', enabled: true, showMore: false };
  }
  if (input.jobStatus === 'failed' || (input.jobStatus === undefined && input.hasFailed && (input.canResume || input.canDownload))) {
    const canRetry = input.canResume || input.canDownload;
    return canRetry
      ? { kind: 'retry', label: '重试', variant: 'tonal', enabled: true, showMore: true }
      : { kind: 'manage', label: '管理', variant: 'tonal', enabled: true, showMore: false };
  }
  if (input.jobStatus === 'downloading' || input.jobStatus === 'queued' ||
    (input.jobStatus === undefined && (input.hasInProgress || input.hasQueued))) {
    if (input.canPause) {
      return { kind: 'pause', label: '暂停', variant: 'primary', enabled: true, showMore: true };
    }
    if (input.canResume) {
      return { kind: 'resume', label: '继续', variant: 'tonal', enabled: true, showMore: true };
    }
    return { kind: 'manage', label: '管理', variant: 'tonal', enabled: true, showMore: false };
  }
  if (input.jobStatus === 'paused' || (input.jobStatus === undefined && input.hasPaused)) {
    if (input.canResume) {
      return { kind: 'resume', label: '继续', variant: 'tonal', enabled: true, showMore: true };
    }
  }
  return { kind: 'manage', label: '管理', variant: 'tonal', enabled: true, showMore: false };
}

export function areSharedDownloadActionCapabilitiesEqual(
  left: SharedDownloadActionCapabilities,
  right: SharedDownloadActionCapabilities,
): boolean {
  return left.canDownload === right.canDownload &&
    left.canPause === right.canPause &&
    left.canResume === right.canResume &&
    left.canCancel === right.canCancel &&
    left.canDelete === right.canDelete;
}
