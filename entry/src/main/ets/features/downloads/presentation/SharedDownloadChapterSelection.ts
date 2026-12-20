import type { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadAction, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import {
  areSharedDownloadActionCapabilitiesEqual,
  canReleaseDownloadRetention,
  canSelectDownloadBook,
  downloadBookFilterSignature,
  downloadDeleteIdentity,
  filterDownloadBookViews,
  isSharedDownloadActionAllowed,
  resolveEligibleBookCapabilities,
  resolveSelectionNewDownloadChapters,
  resolveSharedDownloadActionCapabilities,
  type SharedDownloadActionCapabilities,
  type SharedDownloadBookFilter,
} from './SharedDownloadActionPolicy';

export type DownloadSheetKind = '' | 'filter' | 'storage' | 'actions' | 'range' | 'delete' | 'releaseRetention' | 'cleanup';

export interface FrozenDownloadChapterSnapshot {
  readonly index: number;
  readonly chapterId: string;
  readonly title: string;
  readonly manifestVersion?: string;
}

export interface FrozenDownloadDispatchTarget {
  readonly bookKey: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly contentKind: 'text' | 'manga' | 'audio' | undefined;
  readonly addedAt?: number;
  readonly ready: boolean;
  readonly confirmed: boolean;
  readonly catalogVersion?: string;
  readonly catalogRevision: string;
  readonly capabilities: SharedDownloadActionCapabilities;
  readonly chapters?: readonly FrozenDownloadChapterSnapshot[];
  readonly newDownloadOnly?: boolean;
}

export interface FrozenDownloadChapterSelection {
  readonly openingIdentity: string;
  readonly bookKey: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly addedAt?: number;
  readonly catalogVersion?: string;
  readonly catalogRevision: string;
  readonly chapters: readonly FrozenDownloadChapterSnapshot[];
}

export interface FrozenDownloadBookSnapshot {
  readonly key: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly kind: 'text' | 'manga' | 'audio' | undefined;
  readonly addedAt?: number;
  readonly ready: boolean;
  readonly confirmed: boolean;
  readonly catalogVersion?: string;
  readonly catalogRevision: string;
  readonly capabilities: SharedDownloadActionCapabilities;
}

export interface FrozenDownloadBookSelection {
  readonly openingIdentity: string;
  readonly filterSignature?: string;
  readonly books: readonly FrozenDownloadBookSnapshot[];
}

export interface DownloadChapterMenuState {
  readonly sheet: DownloadSheetKind;
  readonly targetBook: string;
  readonly selected: readonly number[];
  readonly frozenChapters?: FrozenDownloadChapterSelection;
  readonly frozenBooks?: FrozenDownloadBookSelection;
  readonly rangeFrozenBook?: FrozenDownloadChapterSelection;
  readonly deleteIdentity: string;
  readonly deleteBookCount?: number;
}

interface MatchedFrozenSelection {
  readonly book: DownloadBookView;
  readonly chapters: DownloadChapter[];
}

interface ResolvedActionSelection {
  readonly stale: boolean;
  readonly hasConfirmedBook: boolean;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
}

interface ActionGateResult {
  readonly stale: boolean;
  readonly allowed: boolean;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
}

const EMPTY_CAPABILITIES: SharedDownloadActionCapabilities = {
  canDownload: false,
  canPause: false,
  canResume: false,
  canCancel: false,
  canDelete: false,
};

function downloadCatalogRevision(book: DownloadBookView): string {
  const catalogChapters = book.chapters.map((chapter: DownloadChapter): [number, string, string, boolean, string] => [
    chapter.index,
    chapter.chapterId,
    chapter.title,
    chapter.navigable,
    chapter.manifestVersion ?? '',
  ]);
  return JSON.stringify({
    sourceId: book.book.sourceId,
    bookId: book.book.bookId,
    kind: book.kind,
    catalogVersion: book.catalogVersion ?? '',
    chapters: catalogChapters,
  });
}

function matchFrozenBook(
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  snap: FrozenDownloadChapterSelection | undefined,
): DownloadBookView | undefined {
  if (snap === undefined || openingIdentity !== snap.openingIdentity) return undefined;
  const book = rows.find((row: DownloadBookView): boolean => row.key === snap.bookKey);
  if (
    book === undefined ||
    !book.confirmed ||
    book.book.sourceId !== snap.sourceId ||
    book.book.bookId !== snap.bookId ||
    book.book.addedAt !== snap.addedAt ||
    book.catalogVersion !== snap.catalogVersion ||
    downloadCatalogRevision(book) !== snap.catalogRevision
  ) {
    return undefined;
  }
  return book;
}

function matchFrozenBookSelection(
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  frozen: FrozenDownloadBookSelection | undefined,
  view?: SharedDownloadBookFilter,
): DownloadBookView[] | undefined {
  if (frozen === undefined || openingIdentity !== frozen.openingIdentity) return undefined;
  if (frozen.filterSignature !== undefined) {
    if (view === undefined || downloadBookFilterSignature(view) !== frozen.filterSignature) {
      return undefined;
    }
  }
  const visibleRows = view === undefined ? rows : filterDownloadBookViews(rows, jobs, view);
  const visibleMap = new Map<string, DownloadBookView>(
    visibleRows.map((row: DownloadBookView): [string, DownloadBookView] => [row.key, row]),
  );
  const jobMap = new Map<string, SharedDownloadJob>(
    jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]),
  );
  const matched: DownloadBookView[] = [];
  for (const snap of frozen.books) {
    const book = visibleMap.get(snap.key);
    if (
      book === undefined ||
      book.book.sourceId !== snap.sourceId ||
      book.book.bookId !== snap.bookId ||
      book.kind !== snap.kind ||
      book.book.addedAt !== snap.addedAt ||
      book.ready !== snap.ready ||
      book.confirmed !== snap.confirmed ||
      book.catalogVersion !== snap.catalogVersion ||
      downloadCatalogRevision(book) !== snap.catalogRevision
    ) {
      return undefined;
    }
    const currentCaps = resolveEligibleBookCapabilities(book, jobMap.get(book.key));
    if (!areSharedDownloadActionCapabilitiesEqual(currentCaps, snap.capabilities)) {
      return undefined;
    }
    matched.push(book);
  }
  return matched;
}

function matchFrozenChaptersOnBook(
  book: DownloadBookView,
  chapters: readonly FrozenDownloadChapterSnapshot[],
): DownloadChapter[] | undefined {
  const matched: DownloadChapter[] = [];
  for (const snap of chapters) {
    const current = book.chapters.find((row: DownloadChapter): boolean => row.index === snap.index);
    if (
      current === undefined ||
      !current.navigable ||
      current.chapterId !== snap.chapterId ||
      current.title !== snap.title ||
      current.manifestVersion !== snap.manifestVersion
    ) {
      return undefined;
    }
    matched.push(current);
  }
  return matched.length === chapters.length ? matched : undefined;
}

function matchFrozenSelection(
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  frozen: FrozenDownloadChapterSelection | undefined,
): MatchedFrozenSelection | undefined {
  const book = matchFrozenBook(openingIdentity, rows, frozen);
  if (book === undefined || frozen === undefined) return undefined;
  const matched = matchFrozenChaptersOnBook(book, frozen.chapters);
  return matched === undefined ? undefined : { book, chapters: matched };
}

export function freezeDownloadDispatchTargets(
  books: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  chapters?: readonly DownloadChapter[],
): FrozenDownloadDispatchTarget[] {
  const jobMap = new Map<string, SharedDownloadJob>(
    jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]),
  );
  const scopedChapters = books.length === 1 ? chapters : undefined;
  const frozenChapters = scopedChapters?.map((chapter: DownloadChapter): FrozenDownloadChapterSnapshot => ({
    index: chapter.index,
    chapterId: chapter.chapterId,
    title: chapter.title,
    manifestVersion: chapter.manifestVersion,
  }));
  return books.map((book: DownloadBookView): FrozenDownloadDispatchTarget => ({
    bookKey: book.key,
    sourceId: book.book.sourceId,
    bookId: book.book.bookId,
    contentKind: book.kind,
    addedAt: book.book.addedAt,
    ready: book.ready,
    confirmed: book.confirmed,
    catalogVersion: book.catalogVersion,
    catalogRevision: downloadCatalogRevision(book),
    capabilities: resolveEligibleBookCapabilities(book, jobMap.get(book.key), scopedChapters),
    chapters: frozenChapters,
  }));
}

export function recheckLiveDownloadDispatchTarget(
  target: FrozenDownloadDispatchTarget,
  action: SharedDownloadAction,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view?: SharedDownloadBookFilter,
): DownloadBookView | undefined {
  const candidates = view === undefined ? rows : filterDownloadBookViews(rows, jobs, view);
  const liveBook = candidates.find((row: DownloadBookView): boolean => row.key === target.bookKey);
  if (
    liveBook === undefined ||
    liveBook.book.sourceId !== target.sourceId ||
    liveBook.book.bookId !== target.bookId ||
    liveBook.kind !== target.contentKind ||
    liveBook.book.addedAt !== target.addedAt ||
    liveBook.ready !== target.ready ||
    liveBook.confirmed !== target.confirmed ||
    ((action === 'download' || action === 'delete') && !liveBook.confirmed) ||
    liveBook.catalogVersion !== target.catalogVersion ||
    downloadCatalogRevision(liveBook) !== target.catalogRevision
  ) {
    return undefined;
  }
  let matchedChapters: DownloadChapter[] | undefined;
  if (target.chapters !== undefined) {
    matchedChapters = matchFrozenChaptersOnBook(liveBook, target.chapters);
    if (matchedChapters === undefined) {
      return undefined;
    }
  }
  const liveJob = jobs.find((job: SharedDownloadJob): boolean => job.key === target.bookKey);
  if (liveJob?.book.addedAt !== undefined && liveJob.book.addedAt !== target.addedAt) {
    return undefined;
  }
  const liveCaps = resolveEligibleBookCapabilities(liveBook, liveJob, matchedChapters);
  if (!isSharedDownloadActionAllowed(action, liveCaps) ||
    !areSharedDownloadActionCapabilitiesEqual(liveCaps, target.capabilities)) {
    return undefined;
  }
  if (target.newDownloadOnly === true) {
    const newChapters = resolveSelectionNewDownloadChapters(liveBook, liveJob);
    if (matchedChapters === undefined ? newChapters !== undefined :
      matchedChapters.some(chapter => !newChapters?.some(candidate => candidate.index === chapter.index))) {
      return undefined;
    }
  }
  return liveBook;
}

function intersectVisibleFallbackBooks(
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): DownloadBookView[] {
  if (view === undefined) {
    return fallbackBooks.slice();
  }
  const visibleMap = new Map<string, DownloadBookView>(
    filterDownloadBookViews(rows, jobs, view).map((row: DownloadBookView): [string, DownloadBookView] => [row.key, row]),
  );
  const resolved: DownloadBookView[] = [];
  for (const book of fallbackBooks) {
    const current = visibleMap.get(book.key);
    if (current !== undefined) {
      resolved.push(current);
    }
  }
  return resolved;
}

function resolveActionSelection(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): ResolvedActionSelection {
  if (state.frozenChapters !== undefined) {
    const matched = matchFrozenSelection(openingIdentity, rows, state.frozenChapters);
    if (matched === undefined) {
      return { stale: true, hasConfirmedBook: false, books: [], chapters: undefined };
    }
    return { stale: false, hasConfirmedBook: matched.book.confirmed, books: [matched.book], chapters: matched.chapters };
  }
  if (state.frozenBooks !== undefined) {
    const matchedBooks = matchFrozenBookSelection(openingIdentity, rows, jobs, state.frozenBooks, view);
    if (matchedBooks === undefined) {
      return { stale: true, hasConfirmedBook: false, books: [], chapters: undefined };
    }
    return {
      stale: false,
      hasConfirmedBook: matchedBooks.some((book: DownloadBookView): boolean => book.confirmed),
      books: matchedBooks,
      chapters: undefined,
    };
  }
  const books = intersectVisibleFallbackBooks(rows, jobs, fallbackBooks, view);
  return {
    stale: false,
    hasConfirmedBook: books.some((book: DownloadBookView): boolean => book.confirmed),
    books,
    chapters: undefined,
  };
}

export function clearFrozenChapterMenu(targetBook: string = ''): DownloadChapterMenuState {
  return {
    sheet: '',
    targetBook,
    selected: [],
    frozenChapters: undefined,
    frozenBooks: undefined,
    rangeFrozenBook: undefined,
    deleteIdentity: '',
    deleteBookCount: undefined,
  };
}

function freezeDownloadBookSelection(
  openingIdentity: string,
  books: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view?: SharedDownloadBookFilter,
): FrozenDownloadBookSelection | undefined {
  if (books.length === 0) return undefined;
  const jobMap = new Map<string, SharedDownloadJob>(
    jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]),
  );
  return {
    openingIdentity,
    filterSignature: view === undefined ? undefined : downloadBookFilterSignature(view),
    books: books.map((book: DownloadBookView): FrozenDownloadBookSnapshot => ({
      key: book.key,
      sourceId: book.book.sourceId,
      bookId: book.book.bookId,
      kind: book.kind,
      addedAt: book.book.addedAt,
      ready: book.ready,
      confirmed: book.confirmed,
      catalogVersion: book.catalogVersion,
      catalogRevision: downloadCatalogRevision(book),
      capabilities: resolveEligibleBookCapabilities(book, jobMap.get(book.key)),
    })),
  };
}

export function openFrozenBookMenu(
  openingIdentity: string,
  books: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view?: SharedDownloadBookFilter,
  targetBook: string = '',
): DownloadChapterMenuState | undefined {
  const frozen = freezeDownloadBookSelection(openingIdentity, books, jobs, view);
  if (frozen === undefined) return undefined;
  return {
    sheet: 'actions',
    targetBook,
    selected: [],
    frozenChapters: undefined,
    frozenBooks: frozen,
    rangeFrozenBook: undefined,
    deleteIdentity: '',
    deleteBookCount: undefined,
  };
}

function freezeDownloadChapterSelection(
  openingIdentity: string,
  book: DownloadBookView,
  chapters: readonly DownloadChapter[],
): FrozenDownloadChapterSelection | undefined {
  if (!book.confirmed || !canSelectDownloadBook(book)) return undefined;
  const navigable = chapters.filter((chapter: DownloadChapter): boolean => chapter.navigable);
  if (navigable.length === 0) return undefined;
  return {
    openingIdentity,
    bookKey: book.key,
    sourceId: book.book.sourceId,
    bookId: book.book.bookId,
    addedAt: book.book.addedAt,
    catalogVersion: book.catalogVersion,
    catalogRevision: downloadCatalogRevision(book),
    chapters: navigable.map((chapter: DownloadChapter): FrozenDownloadChapterSnapshot => ({
      index: chapter.index,
      chapterId: chapter.chapterId,
      title: chapter.title,
      manifestVersion: chapter.manifestVersion,
    })),
  };
}

export function freezeDownloadRangeDialog(
  openingIdentity: string,
  book: DownloadBookView,
): FrozenDownloadChapterSelection | undefined {
  if (!book.confirmed || !canSelectDownloadBook(book) || !book.ready || book.chapters.length === 0) return undefined;
  return {
    openingIdentity,
    bookKey: book.key,
    sourceId: book.book.sourceId,
    bookId: book.book.bookId,
    addedAt: book.book.addedAt,
    catalogVersion: book.catalogVersion,
    catalogRevision: downloadCatalogRevision(book),
    chapters: book.chapters.map((chapter: DownloadChapter): FrozenDownloadChapterSnapshot => ({
      index: chapter.index,
      chapterId: chapter.chapterId,
      title: chapter.title,
      manifestVersion: chapter.manifestVersion,
    })),
  };
}

export function resolveFrozenDownloadRange(
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  snapshot: FrozenDownloadChapterSelection | undefined,
  first: number,
  last: number,
): {
  readonly stale: boolean;
  readonly invalidRange: boolean;
  readonly empty: boolean;
  readonly frozenChapters?: FrozenDownloadChapterSelection;
} {
  const book = matchFrozenBook(openingIdentity, rows, snapshot);
  if (book === undefined || snapshot === undefined) {
    return { stale: true, invalidRange: false, empty: false };
  }
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || first > last || last > snapshot.chapters.length) {
    return { stale: false, invalidRange: true, empty: false };
  }
  const slice = book.chapters.slice(first - 1, last);
  const frozen = freezeDownloadChapterSelection(openingIdentity, book, slice);
  if (frozen === undefined) {
    return { stale: false, invalidRange: false, empty: true };
  }
  return { stale: false, invalidRange: false, empty: false, frozenChapters: frozen };
}

export function openFrozenChapterMenu(
  openingIdentity: string,
  book: DownloadBookView,
  chapter: DownloadChapter,
): DownloadChapterMenuState | undefined {
  const frozen = freezeDownloadChapterSelection(openingIdentity, book, [chapter]);
  if (frozen === undefined) return undefined;
  return {
    sheet: 'actions',
    targetBook: book.key,
    selected: [chapter.index],
    frozenChapters: frozen,
    deleteIdentity: '',
  };
}

export function reconcileFrozenChapterMenu(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[] = [],
  view?: SharedDownloadBookFilter,
): { readonly state: DownloadChapterMenuState; readonly stale: boolean } {
  if (state.sheet === 'range' && state.rangeFrozenBook !== undefined) {
    if (matchFrozenBook(openingIdentity, rows, state.rangeFrozenBook) === undefined) {
      return { state: clearFrozenChapterMenu(), stale: true };
    }
    return { state, stale: false };
  }
  if (state.sheet !== 'actions' && state.sheet !== 'delete' && state.sheet !== 'releaseRetention') {
    return { state, stale: false };
  }
  if (state.frozenChapters !== undefined) {
    if (matchFrozenSelection(openingIdentity, rows, state.frozenChapters) === undefined) {
      return { state: clearFrozenChapterMenu(), stale: true };
    }
    return { state, stale: false };
  }
  if (state.frozenBooks !== undefined) {
    const matchedBooks = matchFrozenBookSelection(openingIdentity, rows, jobs, state.frozenBooks, view);
    if (matchedBooks === undefined) {
      return { state: clearFrozenChapterMenu(), stale: true };
    }
    if (state.sheet === 'delete') {
      const jobMap = new Map<string, SharedDownloadJob>(
        jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]),
      );
      const deleteBooks = matchedBooks.filter((book: DownloadBookView): boolean =>
        isSharedDownloadActionAllowed('delete', resolveEligibleBookCapabilities(book, jobMap.get(book.key))),
      );
      if (deleteBooks.length === 0 || state.deleteIdentity !== downloadDeleteIdentity(deleteBooks)) {
        return { state: clearFrozenChapterMenu(), stale: true };
      }
    } else if (state.sheet === 'releaseRetention') {
      const releaseBooks = matchedBooks.filter((book: DownloadBookView): boolean =>
        canReleaseDownloadRetention([book]),
      );
      if (releaseBooks.length === 0 || state.deleteIdentity !== downloadDeleteIdentity(releaseBooks)) {
        return { state: clearFrozenChapterMenu(), stale: true };
      }
    }
    return { state, stale: false };
  }
  return { state, stale: false };
}

export function resolveFrozenChapterCapabilities(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): SharedDownloadActionCapabilities {
  const resolved = resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks, view);
  if (resolved.stale) return EMPTY_CAPABILITIES;
  return resolveSharedDownloadActionCapabilities(resolved.books, jobs, resolved.chapters, true);
}

function resolveActionGate(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  action: SharedDownloadAction,
  fallbackBooks: readonly DownloadBookView[],
  expectedDeleteIdentity?: string,
  view?: SharedDownloadBookFilter,
): ActionGateResult {
  const resolved = resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks, view);
  const requiresConfirmed = state.frozenChapters !== undefined || action === 'download' || action === 'delete';
  const jobMap = new Map<string, SharedDownloadJob>(
    jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]),
  );
  const scopedChapters = resolved.books.length === 1 ? resolved.chapters : undefined;
  const books = resolved.books.filter((book: DownloadBookView): boolean =>
    isSharedDownloadActionAllowed(action, resolveEligibleBookCapabilities(book, jobMap.get(book.key), scopedChapters)),
  );
  if (
    resolved.stale ||
    (requiresConfirmed && !resolved.hasConfirmedBook) ||
    (expectedDeleteIdentity !== undefined &&
      (expectedDeleteIdentity.length === 0 ||
        books.length === 0 ||
        expectedDeleteIdentity !== downloadDeleteIdentity(books, resolved.chapters)))
  ) {
    return { stale: true, allowed: false, books: [], chapters: undefined };
  }
  return {
    stale: false,
    allowed: books.length > 0,
    books,
    chapters: resolved.chapters,
  };
}

export function dispatchFrozenChapterAction(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  action: SharedDownloadAction,
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
  newDownloadsOnly: boolean = false,
): {
  readonly accepted: boolean;
  readonly stale: boolean;
  readonly nextState: DownloadChapterMenuState;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
  readonly targets: FrozenDownloadDispatchTarget[];
} {
  const gated = resolveActionGate(state, openingIdentity, rows, jobs, action, fallbackBooks, undefined, view);
  if (gated.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined, targets: [] };
  }
  if (!gated.allowed) {
    return { accepted: false, stale: false, nextState: state, books: [], chapters: undefined, targets: [] };
  }
  if (action === 'download' && newDownloadsOnly) {
    const jobMap = new Map<string, SharedDownloadJob>(
      jobs.map((job: SharedDownloadJob): [string, SharedDownloadJob] => [job.key, job]),
    );
    const books: DownloadBookView[] = [];
    const targets: FrozenDownloadDispatchTarget[] = [];
    for (const book of gated.books) {
      const job = jobMap.get(book.key);
      const chapters = resolveSelectionNewDownloadChapters(book, job);
      if (chapters?.length === 0) continue;
      books.push(book);
      const [target] = freezeDownloadDispatchTargets([book], job === undefined ? [] : [job], chapters);
      targets.push({ ...target, newDownloadOnly: true });
    }
    return { accepted: books.length > 0, stale: false, nextState: clearFrozenChapterMenu(), books, targets };
  }
  return {
    accepted: true,
    stale: false,
    nextState: clearFrozenChapterMenu(),
    books: gated.books,
    chapters: gated.chapters,
    targets: freezeDownloadDispatchTargets(gated.books, jobs, gated.chapters),
  };
}

export function requestFrozenChapterDelete(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): { readonly accepted: boolean; readonly stale: boolean; readonly nextState: DownloadChapterMenuState } {
  const gated = resolveActionGate(state, openingIdentity, rows, jobs, 'delete', fallbackBooks, undefined, view);
  if (gated.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu() };
  }
  if (!gated.allowed) {
    return { accepted: false, stale: false, nextState: state };
  }
  const resolved = resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks, view);
  const frozenBooks = state.frozenBooks ?? (
    state.frozenChapters === undefined
      ? freezeDownloadBookSelection(openingIdentity, resolved.books, jobs, view)
      : undefined
  );
  return {
    accepted: true,
    stale: false,
    nextState: {
      sheet: 'delete',
      targetBook: state.targetBook,
      selected: state.selected,
      frozenChapters: state.frozenChapters,
      frozenBooks,
      rangeFrozenBook: state.rangeFrozenBook,
      deleteIdentity: downloadDeleteIdentity(gated.books, gated.chapters),
      deleteBookCount: gated.chapters === undefined ? gated.books.length : undefined,
    },
  };
}

export function confirmFrozenChapterDelete(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): {
  readonly accepted: boolean;
  readonly stale: boolean;
  readonly nextState: DownloadChapterMenuState;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
  readonly targets: FrozenDownloadDispatchTarget[];
} {
  const gated = resolveActionGate(
    state,
    openingIdentity,
    rows,
    jobs,
    'delete',
    fallbackBooks,
    state.deleteIdentity,
    view,
  );
  if (gated.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined, targets: [] };
  }
  if (!gated.allowed) {
    return { accepted: false, stale: false, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined, targets: [] };
  }
  return {
    accepted: true,
    stale: false,
    nextState: clearFrozenChapterMenu(),
    books: gated.books,
    chapters: gated.chapters,
    targets: freezeDownloadDispatchTargets(gated.books, jobs, gated.chapters),
  };
}

export function requestFrozenRetentionRelease(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): { readonly accepted: boolean; readonly stale: boolean; readonly nextState: DownloadChapterMenuState } {
  const resolved = resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks, view);
  if (resolved.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu() };
  }
  const books = resolved.books.filter((book: DownloadBookView): boolean =>
    canReleaseDownloadRetention([book], resolved.books.length === 1 ? resolved.chapters : undefined),
  );
  if (books.length === 0) {
    return { accepted: false, stale: false, nextState: state };
  }
  const frozenBooks = state.frozenBooks ?? (
    state.frozenChapters === undefined
      ? freezeDownloadBookSelection(openingIdentity, resolved.books, jobs, view)
      : undefined
  );
  return {
    accepted: true,
    stale: false,
    nextState: {
      sheet: 'releaseRetention',
      targetBook: state.targetBook,
      selected: state.selected,
      frozenChapters: state.frozenChapters,
      frozenBooks,
      rangeFrozenBook: state.rangeFrozenBook,
      deleteIdentity: downloadDeleteIdentity(books, resolved.chapters),
      deleteBookCount: resolved.chapters === undefined ? books.length : undefined,
    },
  };
}

export function confirmFrozenRetentionRelease(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
  view?: SharedDownloadBookFilter,
): {
  readonly accepted: boolean;
  readonly stale: boolean;
  readonly nextState: DownloadChapterMenuState;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
  readonly targets: FrozenDownloadDispatchTarget[];
} {
  const resolved = resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks, view);
  const books = resolved.books.filter((book: DownloadBookView): boolean =>
    canReleaseDownloadRetention([book], resolved.books.length === 1 ? resolved.chapters : undefined),
  );
  if (
    resolved.stale ||
    state.deleteIdentity.length === 0 ||
    books.length === 0 ||
    state.deleteIdentity !== downloadDeleteIdentity(books, resolved.chapters)
  ) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined, targets: [] };
  }
  return {
    accepted: true,
    stale: false,
    nextState: clearFrozenChapterMenu(),
    books,
    chapters: resolved.chapters,
    targets: freezeDownloadDispatchTargets(books, jobs, resolved.chapters),
  };
}

export function recheckLiveRetentionReleaseTarget(
  target: FrozenDownloadDispatchTarget,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  view?: SharedDownloadBookFilter,
): DownloadBookView | undefined {
  const candidates = view === undefined ? rows : filterDownloadBookViews(rows, jobs, view);
  const liveBook = candidates.find((row: DownloadBookView): boolean => row.key === target.bookKey);
  if (
    liveBook === undefined ||
    liveBook.book.sourceId !== target.sourceId ||
    liveBook.book.bookId !== target.bookId ||
    liveBook.kind !== 'manga' ||
    liveBook.kind !== target.contentKind ||
    liveBook.book.addedAt !== target.addedAt ||
    liveBook.ready !== target.ready ||
    !liveBook.confirmed ||
    liveBook.catalogVersion !== target.catalogVersion ||
    downloadCatalogRevision(liveBook) !== target.catalogRevision
  ) {
    return undefined;
  }
  let matchedChapters: DownloadChapter[] | undefined;
  if (target.chapters !== undefined) {
    matchedChapters = matchFrozenChaptersOnBook(liveBook, target.chapters);
    if (matchedChapters === undefined) return undefined;
  }
  return canReleaseDownloadRetention([liveBook], matchedChapters) ? liveBook : undefined;
}

export function resolveFrozenChapterRead(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
): {
  readonly accepted: boolean;
  readonly stale: boolean;
  readonly nextState: DownloadChapterMenuState;
  readonly book?: DownloadBookView;
  readonly chapter?: DownloadChapter;
} {
  if (state.frozenChapters === undefined) {
    return { accepted: false, stale: false, nextState: state };
  }
  const matched = matchFrozenSelection(openingIdentity, rows, state.frozenChapters);
  if (matched === undefined || matched.chapters.length !== 1 || !matched.chapters[0].readable()) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu() };
  }
  return {
    accepted: true,
    stale: false,
    nextState: clearFrozenChapterMenu(),
    book: matched.book,
    chapter: matched.chapters[0],
  };
}
