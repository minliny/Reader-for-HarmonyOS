import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { LocalReadingBookmark, LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';

/**
 * Session book identity used to project Core-admitted bookmark rows.
 */
export type ReaderBookIdentity = {
  libraryBookId: string;
  sourceId: string;
  bookId: string;
  bookName: string;
  bookAuthor: string;
};

export type ReaderBookmarkIdentityStatus = 'confirmed' | 'pendingConfirmation';

/** Row model rendered by ReaderBookmarkRow; pure data, no UI types. */
export type ReaderBookmarkRowModel = {
  positionScope?: RemoteReadingPositionScope;
  /** Location proof is separate from the bookmark's book ownership. */
  positionStatus?: 'confirmed' | 'unverified';
  bookmarkId: string;
  identityStatus: ReaderBookmarkIdentityStatus;
  chapterIndex: number;
  chapterOffset: number;
  chapterTitle: string;
  excerpt: string;
  positionLabel: string;
  timeLabel: string;
};

export type ReaderBookmarkLoadState = 'loading' | 'ready';

export interface ReaderBookmarkEmptyCopy {
  title: string;
  message: string;
  action: string;
}

const BOOKMARK_EMPTY_COPY: ReaderBookmarkEmptyCopy = {
  title: '暂无书签', message: '在阅读页面下拉，收藏当前位置。', action: '返回目录',
};
const BOOKMARK_FILTERED_EMPTY_COPY: ReaderBookmarkEmptyCopy = {
  title: '没有匹配的书签', message: '', action: '清除搜索',
};

export function readerBookmarkEmptyCopy(filtered: boolean): ReaderBookmarkEmptyCopy {
  return filtered ? BOOKMARK_FILTERED_EMPTY_COPY : BOOKMARK_EMPTY_COPY;
}

/**
 * Deterministic bookmark identity. JSON encoding keeps the tuple unambiguous
 * even when names contain separator characters.
 */
export function readerBookmarkRecordId(
  bookName: string,
  bookAuthor: string,
  chapterIndex: number,
  chapterOffset: number,
  time: number,
): string {
  return JSON.stringify([bookName, bookAuthor, chapterIndex, chapterOffset, time]);
}

/**
 * `loading` while any TOC entry has not been admitted by the Core bookmark
 * projection yet; `ready` once every entry carries the confirmed fact.
 */
export function readerBookmarkLoadState(entries: LocalReadingTocEntry[]): ReaderBookmarkLoadState {
  for (const entry of entries) {
    if (entry.bookmarks === undefined) {
      return 'loading';
    }
  }
  return 'ready';
}

/** Project quotes for the current chapter without changing the admitted records. */
export function projectReaderChapterBookmarkExcerpts(
  entries: LocalReadingTocEntry[],
  chapterIndex: number,
  matchesChapter: (mark: LocalReadingBookmark) => boolean,
  excerptFor: (mark: LocalReadingBookmark) => string | undefined,
): LocalReadingTocEntry[] {
  const entry = entries.find((candidate: LocalReadingTocEntry): boolean => candidate.index === chapterIndex);
  if (entry?.bookmarks === undefined) return entries;
  let changed = false;
  const bookmarks = entry.bookmarks.map((mark: LocalReadingBookmark): LocalReadingBookmark => {
    if (!matchesChapter(mark)) {
      if (mark.positionScope === undefined) return mark;
      changed = true;
      // A parent projection can still carry a proof from the previous body.
      // Keep the stored quote without reusing its offset as a current coordinate.
      return { time: mark.time, chapterIndex: mark.chapterIndex, chapterOffset: mark.chapterOffset,
        chapterTitle: mark.chapterTitle, content: mark.content, bookText: mark.bookText, positionScope: undefined };
    }
    if ((mark.bookText ?? '').length > 0) return mark;
    const excerpt = excerptFor(mark);
    if (excerpt === undefined) return mark;
    changed = true;
    return { time: mark.time, chapterIndex: mark.chapterIndex, chapterOffset: mark.chapterOffset,
      chapterTitle: mark.chapterTitle, content: mark.content, bookText: excerpt, positionScope: mark.positionScope };
  });
  if (!changed) return entries;
  const hydrated: LocalReadingTocEntry = { index: entry.index, title: entry.title, level: entry.level,
    displayTitle: entry.displayTitle, isVip: entry.isVip, isPay: entry.isPay, contextTitle: entry.contextTitle,
    downloadState: entry.downloadState, navigable: entry.navigable, bookmarks };
  return entries.map((candidate: LocalReadingTocEntry): LocalReadingTocEntry => candidate === entry ? hydrated : candidate);
}

const BOOKMARK_EXCERPT_MAX_SCALARS = 48;

export function readerBookmarkExcerpt(content: string, maxScalars: number = BOOKMARK_EXCERPT_MAX_SCALARS): string {
  const scalars = Array.from(content);
  if (scalars.length <= maxScalars) {
    return content;
  }
  return scalars.slice(0, maxScalars).join('') + '…';
}

// Current Core allocations and timestamp imports use epoch milliseconds.
// Legacy auto-increment keys (and second-based values) do not establish a
// creation date. Preserve those keys; never guess by multiplying them.
const BOOKMARK_EPOCH_MILLIS_MIN = 1_000_000_000_000;
const BOOKMARK_TIME_UNKNOWN = '时间未知';

/** Local `MM-DD HH:mm` for supported epoch milliseconds, otherwise unknown. */
export function readerBookmarkTimeLabel(time: number): string {
  if (!Number.isSafeInteger(time) || time < BOOKMARK_EPOCH_MILLIS_MIN) return BOOKMARK_TIME_UNKNOWN;
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return BOOKMARK_TIME_UNKNOWN;
  const pad = (value: number): string => (value < 10 ? `0${value}` : `${value}`);
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * In-chapter position: a percent when the chapter scalar length is known,
 * otherwise no user-facing percentage. The exact Core anchor stays in data.
 */
export function readerBookmarkPositionLabel(
  chapterOffset: number,
  chapterScalarLength: number | undefined,
): string {
  if (chapterScalarLength !== undefined && chapterScalarLength > 0) {
    const percent = Math.min(100, Math.max(0, Math.floor((chapterOffset / chapterScalarLength) * 100)));
    return `${percent}%`;
  }
  return '';
}

function readerBookmarkRowFromBookmark(
  bookmark: LocalReadingBookmark,
  identity: ReaderBookIdentity | undefined,
  chapterScalarLengths: ReadonlyMap<number, number> | undefined,
): ReaderBookmarkRowModel {
  const chapterLength = chapterScalarLengths?.get(bookmark.chapterIndex);
  const positionStatus = readerBookmarkPositionStatus(identity?.sourceId, identity?.bookId,
    bookmark.chapterIndex, bookmark.positionScope);
  return {
    ...(bookmark.positionScope === undefined ? {} : { positionScope: bookmark.positionScope }),
    bookmarkId: identity === undefined ?
      `session:${bookmark.chapterIndex}:${bookmark.chapterOffset}:${bookmark.time}` :
      readerBookmarkRecordId(
        identity.bookName, identity.bookAuthor, bookmark.chapterIndex, bookmark.chapterOffset, bookmark.time),
    identityStatus: 'confirmed',
    positionStatus,
    chapterIndex: bookmark.chapterIndex,
    chapterOffset: bookmark.chapterOffset,
    chapterTitle: bookmark.chapterTitle,
    excerpt: readerBookmarkExcerpt(bookmark.bookText || bookmark.content || '暂无正文摘录'),
    positionLabel: positionStatus === 'unverified' ? '位置待恢复' :
      positionStatus === 'confirmed' ? readerBookmarkPositionLabel(bookmark.chapterOffset, chapterLength) : '',
    timeLabel: readerBookmarkTimeLabel(bookmark.time),
  };
}

/** Core only exposes a remote scope when it matches the current cached body;
 * the reading host also withdraws stale current-chapter proofs during refresh.
 * Keep historical quotes visible without presenting an unproven numeric position.
 */
function readerBookmarkPositionStatus(sourceId: string | undefined, bookId: string | undefined,
  chapterIndex: number, scope: RemoteReadingPositionScope | undefined): 'confirmed' | 'unverified' | undefined {
  if (sourceId === undefined || sourceId.length === 0) return undefined;
  if (sourceId === 'local') return 'confirmed';
  return scope !== undefined && scope.sourceId === sourceId && scope.bookId === bookId &&
    scope.chapterIndex === chapterIndex ? 'confirmed' : 'unverified';
}

/**
 * Session-TOC projection: one flat row per bookmark in directory order, same
 * chapter bookmarks as separate rows, newest-last inside each chapter.
 * Session bookmarks are already book-scoped by the gateway, so they are
 * confirmed by construction. The session identity is optional: when supplied,
 * bookmark ids carry the full stable book identity.
 */
export function projectReaderBookmarkRows(
  entries: LocalReadingTocEntry[],
  query: string,
  identity?: ReaderBookIdentity,
  chapterScalarLengths?: ReadonlyMap<number, number>,
): ReaderBookmarkRowModel[] {
  const normalizedQuery = query.toLocaleLowerCase();
  const rows: ReaderBookmarkRowModel[] = [];
  for (const entry of entries) {
    if (entry.bookmarks === undefined || entry.bookmarks.length === 0) {
      continue;
    }
    const ordered = entry.bookmarks.slice().sort((a: LocalReadingBookmark, b: LocalReadingBookmark): number =>
      a.time - b.time);
    for (const bookmark of ordered) {
      if (normalizedQuery.length > 0 &&
        bookmark.chapterTitle.toLocaleLowerCase().indexOf(normalizedQuery) < 0 &&
        `${bookmark.bookText ?? ''} ${bookmark.content}`.toLocaleLowerCase().indexOf(normalizedQuery) < 0) {
        continue;
      }
      rows.push(readerBookmarkRowFromBookmark(bookmark, identity, chapterScalarLengths));
    }
  }
  return rows;
}

export interface ReaderControlBookmarkReadIntent {
  isCurrent(): boolean;
  load(isCurrent: () => boolean): Promise<void>;
  failed(error: Error): void;
}

/** Directory opens and content refreshes share one observation generation.
 * The parent reader index remains the only writer of canonical bookmark rows. */
export class ReaderControlBookmarkRead {
  private generation: number = 0;
  private pending: boolean = false;
  private noticeKey: string = '';

  isPending(): boolean { return this.pending; }

  read(kind: 'opening' | 'refresh', capture: (ownsGeneration: () => boolean) => ReaderControlBookmarkReadIntent,
    clearFailure: () => void): void {
    const generation = ++this.generation;
    const intent = capture((): boolean => generation === this.generation);
    if (kind === 'refresh') this.pending = true;
    clearFailure();
    this.pending = true;
    const current = (): boolean => intent.isCurrent();
    void Promise.resolve().then((): Promise<void> => current() ? intent.load(current) : Promise.resolve()).catch((error: Error): void => {
      if (current()) intent.failed(error);
    }).finally((): void => {
      if (generation === this.generation) this.pending = false;
    });
  }

  clearNotice(): void { this.noticeKey = ''; }

  admitNotice(key: string): boolean {
    if (this.noticeKey === key) return false;
    this.noticeKey = key;
    return true;
  }
}

/** A newer complete projection supersedes failure of an older list observation. */
export function readerBookmarkReadFailureSuperseded(message: string, started: LocalReadingTocEntry[],
  current: LocalReadingTocEntry[]): boolean {
  return message.length === 0 && current !== started &&
    !current.some((entry: LocalReadingTocEntry): boolean => entry.bookmarks === undefined);
}

/**
 * Host-originated bookmark jump (Full Directory bookmark row). The requestId
 * bumps on every click so re-selecting the same bookmark still re-syncs the
 * @Prop and re-fires the anchor seek.
 */
export class ReaderBookmarkAnchorRequest {
  requestId: number;
  chapterIndex: number;
  chapterOffset: number;

  positionScope?: RemoteReadingPositionScope;
  directoryTargetProof?: ReaderDirectoryTargetProof;

  constructor(requestId: number, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) {
    this.directoryTargetProof = directoryTargetProof;
    this.positionScope = positionScope;
    this.requestId = requestId;
    this.chapterIndex = chapterIndex;
    this.chapterOffset = chapterOffset;
  }
}

export const READER_BOOKMARK_WELL_TINT_DAY = '#172B241D';
export const READER_BOOKMARK_WELL_TINT_NIGHT = '#57000000';
export const READER_BOOKMARK_WELL_BLEED_VP = 18;
export const READER_BOOKMARK_WELL_FADE_RANGE_VP = 10;

export function readerBookmarkWellTint(day: boolean): string {
  return day ? READER_BOOKMARK_WELL_TINT_DAY : READER_BOOKMARK_WELL_TINT_NIGHT;
}

export function readerBookmarkWellOpacity(offset: number): number {
  if (!Number.isFinite(offset) || offset <= 0) return 0;
  return Math.min(1, offset / READER_BOOKMARK_WELL_FADE_RANGE_VP);
}

export function readerBookmarkWellHeight(paperTop: number, offset: number): number {
  const top = Number.isFinite(paperTop) && paperTop > 0 ? paperTop : 0;
  const pull = Number.isFinite(offset) && offset > 0 ? offset : 0;
  return top + pull + READER_BOOKMARK_WELL_BLEED_VP;
}

export type ReaderBookmarkStatus = 'unknown' | 'empty' | 'bookmarked';

export interface ReaderBookmarkChapterVersion {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
}

export function readerBookmarkMatchesChapter(mark: LocalReadingBookmark, chapter: ReaderBookmarkChapterVersion): boolean {
  const scope = mark.positionScope;
  return scope !== undefined && scope.sourceId === chapter.sourceId && scope.bookId === chapter.bookId &&
    scope.chapterIndex === chapter.chapterIndex && mark.chapterIndex === chapter.chapterIndex &&
    scope.bodyVersion === chapter.bodyVersion && scope.processingVersion === chapter.processingVersion;
}

/** Page, pre-turn and toggle scope: legacy/local rows without version context remain
 * matchable, while any chapter version context requires the stored scope to agree. */
export function readerBookmarkMatchesChapterVersion(
  mark: LocalReadingBookmark,
  chapter: ReaderBookmarkChapterVersion,
): boolean {
  const scope = mark.positionScope;
  const hasVersionContext = chapter.bodyVersion !== undefined || chapter.processingVersion !== undefined;
  if (scope === undefined) return !hasVersionContext;
  if (scope.sourceId !== chapter.sourceId || scope.bookId !== chapter.bookId ||
    scope.chapterIndex !== chapter.chapterIndex || mark.chapterIndex !== chapter.chapterIndex) return false;
  if (!hasVersionContext) return true;
  if (chapter.bodyVersion !== undefined && scope.bodyVersion !== chapter.bodyVersion) return false;
  if (chapter.processingVersion !== undefined && scope.processingVersion !== chapter.processingVersion) return false;
  return true;
}

export function readerBookmarkInViewport(offset: number, start: number, end: number): boolean {
  return end > start ? offset >= start && offset < end : offset === start;
}

export function readerBookmarkPageStatus(marks: LocalReadingBookmark[] | undefined, start: number, end: number,
  matches: (mark: LocalReadingBookmark) => boolean): ReaderBookmarkStatus {
  if (marks === undefined) return 'unknown';
  return marks.some((mark: LocalReadingBookmark): boolean => matches(mark) && readerBookmarkInViewport(mark.chapterOffset, start, end)) ?
    'bookmarked' : 'empty';
}

export type ReaderPageBookmarkStateKind =
  'empty' | 'bookmarked' | 'multipleHistory' | 'submitting' | 'pendingVerification' | 'unavailable';

export interface ReaderPageBookmarkDecision {
  readonly kind: ReaderPageBookmarkStateKind;
  readonly status: ReaderBookmarkStatus;
  readonly matchingTimes: readonly number[];
  readonly canToggleSingle: boolean;
  readonly canCreateCurrentPage: boolean;
  readonly isBookmarkedVisual: boolean;
}

export interface ReaderPageBookmarkDecisionInput {
  readonly marks: LocalReadingBookmark[] | undefined;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly hasValidLocation: boolean;
  readonly writeEnabled: boolean;
  readonly recoveryPending: boolean;
  readonly submitting: boolean;
  readonly matches: (mark: LocalReadingBookmark) => boolean;
}

export function resolveReaderPageBookmarkDecision(
  input: ReaderPageBookmarkDecisionInput,
): ReaderPageBookmarkDecision {
  const matchingTimes: number[] = [];
  if (input.hasValidLocation && input.marks !== undefined) {
    for (const mark of input.marks) {
      if (input.matches(mark) &&
        readerBookmarkInViewport(mark.chapterOffset, input.startScalar, input.endScalar) &&
        matchingTimes.indexOf(mark.time) < 0) {
        matchingTimes.push(mark.time);
      }
    }
  }
  const status: ReaderBookmarkStatus = !input.hasValidLocation || input.marks === undefined ? 'unknown' :
    matchingTimes.length > 0 ? 'bookmarked' : 'empty';
  let kind: ReaderPageBookmarkStateKind;
  if (!input.hasValidLocation) {
    kind = 'unavailable';
  } else if (input.submitting) {
    kind = 'submitting';
  } else if (input.recoveryPending || input.marks === undefined) {
    kind = 'pendingVerification';
  } else if (!input.writeEnabled) {
    kind = 'unavailable';
  } else if (matchingTimes.length >= 2) {
    kind = 'multipleHistory';
  } else if (matchingTimes.length === 1) {
    kind = 'bookmarked';
  } else {
    kind = 'empty';
  }
  return {
    kind,
    status,
    matchingTimes,
    canToggleSingle: kind === 'empty' || kind === 'bookmarked',
    canCreateCurrentPage: kind === 'empty',
    isBookmarkedVisual: status === 'bookmarked',
  };
}

export interface ReaderBookmarkEntryPresentation {
  readonly filled: boolean;
  readonly pillLabel: string;
  readonly pillAccessibility: string;
  readonly dockLabel: string;
  readonly dockAccessibility: string;
  readonly dockDisabledDescription: string;
}

export function resolveReaderControlPageBookmarkState(
  pageStatus: ReaderBookmarkStatus,
  pageState?: ReaderPageBookmarkStateKind,
): ReaderPageBookmarkStateKind {
  return pageState ?? (pageStatus === 'bookmarked' ? 'bookmarked' :
    pageStatus === 'empty' ? 'empty' : 'unavailable');
}

export function resolveReaderControlPageBookmarkCount(
  pageStatus: ReaderBookmarkStatus,
  pageCount?: number,
): number {
  return pageCount ?? (pageStatus === 'bookmarked' ? 1 : 0);
}

export function resolveReaderBookmarkEntryPresentation(
  kind: ReaderPageBookmarkStateKind,
  matchingCount: number,
): ReaderBookmarkEntryPresentation {
  switch (kind) {
    case 'empty':
      return {
        filled: false,
        pillLabel: '加书签',
        pillAccessibility: '加书签',
        dockLabel: '添加当前页书签',
        dockAccessibility: '添加当前页书签',
        dockDisabledDescription: '',
      };
    case 'bookmarked':
      return {
        filled: true,
        pillLabel: '已加书签',
        pillAccessibility: '已加书签，点击移除',
        dockLabel: '移出当前页书签',
        dockAccessibility: '当前页已加书签，点击移除',
        dockDisabledDescription: '',
      };
    case 'multipleHistory': {
      const count = Math.max(2, matchingCount);
      return {
        filled: true,
        pillLabel: '多条书签',
        pillAccessibility: `当前页有 ${count} 条历史书签，请在目录书签页逐条管理`,
        dockLabel: `当前页有 ${count} 条书签，请在列表管理`,
        dockAccessibility: '当前页有多条历史书签，请在上方书签列表逐条管理',
        dockDisabledDescription: '当前页有多条历史书签，请在上方列表逐条管理',
      };
    }
    case 'submitting':
      return {
        filled: matchingCount > 0,
        pillLabel: '保存中',
        pillAccessibility: '书签正在保存，请稍候',
        dockLabel: '书签保存中...',
        dockAccessibility: '书签正在保存',
        dockDisabledDescription: '书签正在保存，请稍后再试',
      };
    case 'pendingVerification':
      return {
        filled: matchingCount > 0,
        pillLabel: '待核对',
        pillAccessibility: '书签状态待核对，请稍后再试',
        dockLabel: '书签待核对',
        dockAccessibility: '原书签状态待核对',
        dockDisabledDescription: '书签尚未加载或待核对，请稍后再试',
      };
    case 'unavailable':
      return {
        filled: false,
        pillLabel: '加书签',
        pillAccessibility: '当前位置无法操作书签',
        dockLabel: '添加当前页书签',
        dockAccessibility: '当前位置无法添加书签',
        dockDisabledDescription: '当前位置无法添加书签',
      };
  }
}

/** Page-owned bookmark presentation facts. Business writes and acknowledgements
 * remain owned by LocalReadingExperience; this model only crosses render slots. */
export type ReaderPageBookmarkMode = 'hidden' | 'filled' | 'outline';

export const READER_BOOKMARK_TRIGGER_VP = 46;
export const READER_BOOKMARK_MAX_PULL_VP = 86;
export const READER_BOOKMARK_RIBBON_WIDTH = 18;
export const READER_BOOKMARK_RIBBON_HEIGHT = 28;
export const READER_BOOKMARK_GLYPH_HEIGHT_VP = 14;
export const READER_BOOKMARK_GLYPH_WIDTH_VP =
  READER_BOOKMARK_GLYPH_HEIGHT_VP * READER_BOOKMARK_RIBBON_WIDTH / READER_BOOKMARK_RIBBON_HEIGHT;
export const READER_BOOKMARK_RIBBON_REST_Y = 0;
export const READER_BOOKMARK_RIBBON_REST_EXPOSED_VP = READER_BOOKMARK_RIBBON_HEIGHT + READER_BOOKMARK_RIBBON_REST_Y;
export const READER_BOOKMARK_RIBBON_HIDDEN_Y = -READER_BOOKMARK_RIBBON_HEIGHT;
export const READER_BOOKMARK_RIBBON_REMOVE_LIFT_VP = 8;
export const READER_BOOKMARK_RIBBON_OVERPULL_MAX_STRETCH = 0.05;
export const READER_BOOKMARK_RIBBON_LATCH_ADD_SCALE = 1.05;
export const READER_BOOKMARK_RIBBON_LATCH_REMOVE_SCALE = 0.96;

export class ReaderBookmarkRibbonFrame {
  y: number;
  fillHeight: number;
  opacity: number;
  stretchY: number;

  constructor(y: number, fillHeight: number, opacity: number, stretchY: number = 1) {
    this.y = y;
    this.fillHeight = fillHeight;
    this.opacity = opacity;
    this.stretchY = stretchY;
  }
}

export function readerBookmarkRibbonRest(bookmarked: boolean, reduceMotion: boolean = false): ReaderBookmarkRibbonFrame {
  return new ReaderBookmarkRibbonFrame(bookmarked || reduceMotion ? READER_BOOKMARK_RIBBON_REST_Y :
    READER_BOOKMARK_RIBBON_HIDDEN_Y, bookmarked ? READER_BOOKMARK_RIBBON_HEIGHT : 0, bookmarked ? 1 : 0, 1);
}

export function readerBookmarkRibbonPull(offset: number, bookmarked: boolean, reduceMotion: boolean): ReaderBookmarkRibbonFrame {
  if (offset <= 0) return readerBookmarkRibbonRest(bookmarked, reduceMotion);
  const progress = Math.min(1, offset / READER_BOOKMARK_TRIGGER_VP);
  const overRatio = Math.max(0, Math.min(1, (offset - READER_BOOKMARK_TRIGGER_VP) /
    (READER_BOOKMARK_MAX_PULL_VP - READER_BOOKMARK_TRIGGER_VP)));
  const y = bookmarked ? READER_BOOKMARK_RIBBON_REST_Y - progress * READER_BOOKMARK_RIBBON_REMOVE_LIFT_VP :
    (READER_BOOKMARK_RIBBON_HIDDEN_Y * (1 - progress)) || 0;
  const visibleTop = Math.max(0, -y);
  const visibleHeight = Math.max(0, READER_BOOKMARK_RIBBON_HEIGHT - visibleTop);
  const fillHeight = visibleTop + visibleHeight * (bookmarked ? 1 - progress : progress);
  const opacity = bookmarked ? 1 - progress * 0.35 : Math.min(1, offset / 8) * (0.4 + progress * 0.6);
  const stretchY = bookmarked ? 1 : 1 + overRatio * READER_BOOKMARK_RIBBON_OVERPULL_MAX_STRETCH;
  if (reduceMotion) {
    return new ReaderBookmarkRibbonFrame(READER_BOOKMARK_RIBBON_REST_Y, bookmarked ?
      READER_BOOKMARK_RIBBON_HEIGHT : 0, opacity, 1);
  }
  return new ReaderBookmarkRibbonFrame(y, fillHeight, opacity, stretchY);
}

export function readerBookmarkHintAlpha(offset: number): number {
  return Math.max(0, Math.min(0.92, (offset - 10) / 24));
}

export class ReaderPageBookmarkSnapshot {
  mode: ReaderPageBookmarkMode;
  opacity: number;
  topAccessoryX: number;
  topAccessoryY: number;
  topAccessoryWidth: number;
  topAccessoryHeight: number;

  constructor(
    mode: ReaderPageBookmarkMode = 'hidden',
    opacity: number = 0,
    topAccessoryX: number = 0,
    topAccessoryY: number = 0,
    topAccessoryWidth: number = 0,
    topAccessoryHeight: number = 0,
  ) {
    this.mode = mode;
    this.opacity = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0;
    this.topAccessoryX = finiteLength(topAccessoryX);
    this.topAccessoryY = finiteLength(topAccessoryY);
    this.topAccessoryWidth = finiteLength(topAccessoryWidth);
    this.topAccessoryHeight = finiteLength(topAccessoryHeight);
  }
}

function finiteLength(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Exact chapter-start anchor emitted by an empty directory bookmark marker. */
export type ReaderDirectoryChapterStartBookmarkRequest = {
  chapterIndex: number;
  chapterTitle: string;
};

/** Exact current-page reading anchor emitted by adding a bookmark from the bookmarks tab. */
export type ReaderCurrentPageBookmarkRequest = {
  positionScope?: RemoteReadingPositionScope;
  chapterIndex: number;
  chapterOffset: number;
  chapterTitle: string;
  /** Captured original text from this exact visible page; never a user note. */
  bookText?: string;
  onSettled?: (success: boolean) => void;
};

/**
 * One physical-page bookmark toggle emitted by the reading gesture layer.
 * Existing bookmarks are identified only by Core-owned primary keys; an empty
 * list means the page-start scalar anchor must be created.
 */
export type ReaderPageBookmarkToggleRequest = {
  positionScope?: RemoteReadingPositionScope;
  chapterIndex: number;
  chapterOffset: number;
  chapterTitle: string;
  bookmarkTimes: number[];
  /** Captured original text from this exact visible page; never a user note. */
  bookText?: string;
  /** Host-only acknowledgment of a confirmed write; projection failure remains separately unknown. */
  onSettled?: (success: boolean) => void;
};

/**
 * The three states a chapter-level bookmark marker can prove from the
 * Core-backed directory projection. `unknown` is deliberately not actionable.
 */
export type ReaderDirectoryBookmarkMarkerState =
  | { kind: 'unknown' }
  | { kind: 'empty'; createRequest: ReaderDirectoryChapterStartBookmarkRequest }
  | { kind: 'bookmarked'; bookmarkTimes: number[] };

export function readerDirectoryBookmarkMarkerState(
  entry: LocalReadingTocEntry,
): ReaderDirectoryBookmarkMarkerState {
  if (entry.bookmarks === undefined) {
    return { kind: 'unknown' };
  }
  if (entry.bookmarks.length === 0) {
    return {
      kind: 'empty',
      createRequest: {
        chapterIndex: entry.index,
        chapterTitle: entry.title,
      },
    };
  }
  const bookmarkTimes: number[] = [];
  for (const bookmark of entry.bookmarks) {
    bookmarkTimes.push(bookmark.time);
  }
  return { kind: 'bookmarked', bookmarkTimes };
}

export interface ReaderBookmarkGestureTicketSnapshot {
  readonly anchor: string;
  readonly chapterIndex: number;
  readonly contentVersion: string;
  readonly initialStatus: 'empty' | 'bookmarked';
}

export interface ReaderBookmarkReleaseEvidence {
  readonly mounted: boolean;
  readonly anchor: string;
  readonly chapterIndex: number | undefined;
  readonly contentVersion: string | undefined;
  readonly currentStatus: ReaderBookmarkStatus;
}

export interface ReaderBookmarkCommittedHint {
  readonly text: string;
  readonly tone: 'primary' | 'accent';
}

export function readerBookmarkGestureMatchesRelease(
  ticket: ReaderBookmarkGestureTicketSnapshot,
  evidence: ReaderBookmarkReleaseEvidence,
): boolean {
  return evidence.mounted &&
    evidence.anchor.length > 0 &&
    evidence.anchor === ticket.anchor &&
    evidence.chapterIndex === ticket.chapterIndex &&
    evidence.contentVersion === ticket.contentVersion &&
    evidence.currentStatus === ticket.initialStatus;
}

export function readerBookmarkCommittedHint(initialStatus: 'empty' | 'bookmarked'): ReaderBookmarkCommittedHint {
  return initialStatus === 'bookmarked'
    ? { text: '已移出书签', tone: 'accent' }
    : { text: '已夹入书签', tone: 'primary' };
}

export function readerBookmarkInterpolateFrame(
  start: ReaderBookmarkRibbonFrame,
  target: ReaderBookmarkRibbonFrame,
  remaining: number,
): ReaderBookmarkRibbonFrame {
  return new ReaderBookmarkRibbonFrame(
    target.y + (start.y - target.y) * remaining,
    target.fillHeight + (start.fillHeight - target.fillHeight) * remaining,
    target.opacity + (start.opacity - target.opacity) * remaining,
    target.stretchY + (start.stretchY - target.stretchY) * remaining,
  );
}
