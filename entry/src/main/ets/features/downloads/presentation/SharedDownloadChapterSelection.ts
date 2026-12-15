import type { DownloadBookView, DownloadChapter } from '../application/DownloadCore';
import type { SharedDownloadAction, SharedDownloadJob } from '../application/SharedDownloadCoordinator';
import {
  downloadDeleteIdentity,
  isSharedDownloadActionAllowed,
  resolveSharedDownloadActionCapabilities,
  type SharedDownloadActionCapabilities,
} from './SharedDownloadActionPolicy';

export type DownloadSheetKind = '' | 'filter' | 'storage' | 'actions' | 'range' | 'delete' | 'cleanup';

export interface FrozenDownloadChapterSnapshot {
  readonly index: number;
  readonly chapterId: string;
  readonly title: string;
  readonly manifestVersion?: string;
}

export interface FrozenDownloadChapterSelection {
  readonly openingIdentity: string;
  readonly bookKey: string;
  readonly sourceId: string;
  readonly bookId: string;
  readonly catalogVersion?: string;
  readonly catalogRevision: string;
  readonly chapters: readonly FrozenDownloadChapterSnapshot[];
}

export interface DownloadChapterMenuState {
  readonly sheet: DownloadSheetKind;
  readonly targetBook: string;
  readonly selected: readonly number[];
  readonly frozenChapters?: FrozenDownloadChapterSelection;
  readonly rangeFrozenBook?: FrozenDownloadChapterSelection;
  readonly deleteIdentity: string;
}

interface MatchedFrozenSelection {
  readonly book: DownloadBookView;
  readonly chapters: DownloadChapter[];
}

interface ResolvedActionSelection {
  readonly stale: boolean;
  readonly liveBooks: DownloadBookView[];
  readonly confirmedBooks: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
  readonly capabilities: SharedDownloadActionCapabilities;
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
    book.catalogVersion !== snap.catalogVersion ||
    downloadCatalogRevision(book) !== snap.catalogRevision
  ) {
    return undefined;
  }
  return book;
}

function matchFrozenSelection(
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  frozen: FrozenDownloadChapterSelection | undefined,
): MatchedFrozenSelection | undefined {
  const book = matchFrozenBook(openingIdentity, rows, frozen);
  if (book === undefined || frozen === undefined) return undefined;
  const matched: DownloadChapter[] = [];
  for (const snap of frozen.chapters) {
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
  return matched.length === frozen.chapters.length ? { book, chapters: matched } : undefined;
}

function resolveActionSelection(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
): ResolvedActionSelection {
  if (state.frozenChapters !== undefined) {
    const matched = matchFrozenSelection(openingIdentity, rows, state.frozenChapters);
    if (matched === undefined) {
      return { stale: true, liveBooks: [], confirmedBooks: [], chapters: undefined, capabilities: EMPTY_CAPABILITIES };
    }
    const books = [matched.book];
    return {
      stale: false,
      liveBooks: books,
      confirmedBooks: books,
      chapters: matched.chapters,
      capabilities: resolveSharedDownloadActionCapabilities(books, jobs, matched.chapters),
    };
  }
  const liveBooks = fallbackBooks.slice();
  const confirmedBooks = liveBooks.filter((book: DownloadBookView): boolean => book.confirmed);
  const liveCaps = resolveSharedDownloadActionCapabilities(liveBooks, jobs, undefined);
  const confirmedCaps = confirmedBooks.length === liveBooks.length
    ? liveCaps
    : resolveSharedDownloadActionCapabilities(confirmedBooks, jobs, undefined);
  return {
    stale: false,
    liveBooks,
    confirmedBooks,
    chapters: undefined,
    capabilities: {
      canDownload: confirmedCaps.canDownload,
      canPause: liveCaps.canPause,
      canResume: liveCaps.canResume,
      canCancel: liveCaps.canCancel,
      canDelete: confirmedCaps.canDelete,
    },
  };
}

export function clearFrozenChapterMenu(targetBook: string = ''): DownloadChapterMenuState {
  return {
    sheet: '',
    targetBook,
    selected: [],
    frozenChapters: undefined,
    rangeFrozenBook: undefined,
    deleteIdentity: '',
  };
}

function freezeDownloadChapterSelection(
  openingIdentity: string,
  book: DownloadBookView,
  chapters: readonly DownloadChapter[],
): FrozenDownloadChapterSelection | undefined {
  if (!book.confirmed) return undefined;
  const navigable = chapters.filter((chapter: DownloadChapter): boolean => chapter.navigable);
  if (navigable.length === 0) return undefined;
  return {
    openingIdentity,
    bookKey: book.key,
    sourceId: book.book.sourceId,
    bookId: book.book.bookId,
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
  if (!book.confirmed || !book.ready || book.chapters.length === 0) return undefined;
  return {
    openingIdentity,
    bookKey: book.key,
    sourceId: book.book.sourceId,
    bookId: book.book.bookId,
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
): { readonly state: DownloadChapterMenuState; readonly stale: boolean } {
  if (state.sheet === 'range' && state.rangeFrozenBook !== undefined) {
    if (matchFrozenBook(openingIdentity, rows, state.rangeFrozenBook) === undefined) {
      return { state: clearFrozenChapterMenu(), stale: true };
    }
    return { state, stale: false };
  }
  if (state.frozenChapters === undefined || (state.sheet !== 'actions' && state.sheet !== 'delete')) {
    return { state, stale: false };
  }
  if (matchFrozenSelection(openingIdentity, rows, state.frozenChapters) === undefined) {
    return { state: clearFrozenChapterMenu(), stale: true };
  }
  return { state, stale: false };
}

export function resolveFrozenChapterCapabilities(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
): SharedDownloadActionCapabilities {
  return resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks).capabilities;
}

function resolveActionGate(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  action: SharedDownloadAction,
  fallbackBooks: readonly DownloadBookView[],
  expectedDeleteIdentity?: string,
): ActionGateResult {
  const resolved = resolveActionSelection(state, openingIdentity, rows, jobs, fallbackBooks);
  const requiresConfirmed = action === 'download' || action === 'delete';
  const books = requiresConfirmed ? resolved.confirmedBooks : resolved.liveBooks;
  if (
    resolved.stale ||
    (requiresConfirmed && books.length === 0) ||
    (expectedDeleteIdentity !== undefined &&
      expectedDeleteIdentity !== downloadDeleteIdentity(books, resolved.chapters))
  ) {
    return { stale: true, allowed: false, books: [], chapters: undefined };
  }
  return {
    stale: false,
    allowed: isSharedDownloadActionAllowed(action, resolved.capabilities),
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
): {
  readonly accepted: boolean;
  readonly stale: boolean;
  readonly nextState: DownloadChapterMenuState;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
} {
  const gated = resolveActionGate(state, openingIdentity, rows, jobs, action, fallbackBooks);
  if (gated.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined };
  }
  if (!gated.allowed) {
    return { accepted: false, stale: false, nextState: state, books: [], chapters: undefined };
  }
  return {
    accepted: true,
    stale: false,
    nextState: clearFrozenChapterMenu(),
    books: gated.books,
    chapters: gated.chapters,
  };
}

export function requestFrozenChapterDelete(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
): { readonly accepted: boolean; readonly stale: boolean; readonly nextState: DownloadChapterMenuState } {
  const gated = resolveActionGate(state, openingIdentity, rows, jobs, 'delete', fallbackBooks);
  if (gated.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu() };
  }
  if (!gated.allowed) {
    return { accepted: false, stale: false, nextState: state };
  }
  return {
    accepted: true,
    stale: false,
    nextState: {
      sheet: 'delete',
      targetBook: state.targetBook,
      selected: state.selected,
      frozenChapters: state.frozenChapters,
      rangeFrozenBook: state.rangeFrozenBook,
      deleteIdentity: downloadDeleteIdentity(gated.books, gated.chapters),
    },
  };
}

export function confirmFrozenChapterDelete(
  state: DownloadChapterMenuState,
  openingIdentity: string,
  rows: readonly DownloadBookView[],
  jobs: readonly SharedDownloadJob[],
  fallbackBooks: readonly DownloadBookView[],
): {
  readonly accepted: boolean;
  readonly stale: boolean;
  readonly nextState: DownloadChapterMenuState;
  readonly books: DownloadBookView[];
  readonly chapters?: DownloadChapter[];
} {
  const gated = resolveActionGate(
    state,
    openingIdentity,
    rows,
    jobs,
    'delete',
    fallbackBooks,
    state.deleteIdentity,
  );
  if (gated.stale) {
    return { accepted: false, stale: true, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined };
  }
  if (!gated.allowed) {
    return { accepted: false, stale: false, nextState: clearFrozenChapterMenu(), books: [], chapters: undefined };
  }
  return {
    accepted: true,
    stale: false,
    nextState: clearFrozenChapterMenu(),
    books: gated.books,
    chapters: gated.chapters,
  };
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
