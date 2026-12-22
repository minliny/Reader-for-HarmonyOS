import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import type { ReaderPageTurnDirection } from '../application/ReaderPageGestureModel';
import type { ReaderPageBookmarkMode } from './ReaderBookmarkProjection';

/**
 * Immutable page-owned metadata rendered together with one physical page.
 *
 * Text/content acquisition remains outside this module. The model only
 * formats already-known canonical reading facts for the visible page.
 */
export class ReaderPageChromeSnapshot {
  topStartText: string;
  topEndText: string;
  bottomStartText: string;
  bottomEndText: string;
  sessionVisible: boolean;
  sessionWidth: number;
  sessionHeight: number;
  batteryPercent: number;

  constructor(
    topStartText: string = '',
    topEndText: string = '',
    bottomStartText: string = '',
    bottomEndText: string = '',
    sessionVisible: boolean = false,
    sessionWidth: number = 0,
    sessionHeight: number = 0,
    batteryPercent: number = -1,
  ) {
    this.topStartText = topStartText;
    this.topEndText = topEndText;
    this.bottomStartText = bottomStartText;
    this.bottomEndText = bottomEndText;
    this.sessionVisible = sessionVisible && sessionWidth > 0 && sessionHeight > 0;
    this.sessionWidth = this.sessionVisible ? sessionWidth : 0;
    this.sessionHeight = this.sessionVisible ? sessionHeight : 0;
    this.batteryPercent = Number.isFinite(batteryPercent) && batteryPercent >= 0 ?
      Math.max(0, Math.min(100, Math.round(batteryPercent))) : -1;
  }
}

export class ReaderPageOrdinal {
  pageIndex: number;
  pageCount: number | undefined;

  constructor(pageIndex: number, pageCount?: number) {
    this.pageIndex = pageIndex;
    this.pageCount = pageCount;
  }
}

function readChromeOwner(key: string): object | undefined {
  try {
    return AppStorage.get<object | undefined>(key);
  } catch (_) {
    /* Non-ArkUI host tests do not mount AppStorage. */
    return undefined;
  }
}

function writeChromeValue<T>(key: string, value: T): void {
  try {
    AppStorage.setOrCreate<T>(key, value);
  } catch (_) {
    /* Non-ArkUI host tests do not mount AppStorage. */
  }
}

export function setReaderTopInfoSuppressed(suppressed: boolean, owner?: object, reclaim: boolean = false): void {
  if (!suppressed && !reclaim && owner !== undefined) {
    releaseReaderTopInfoSuppressed(owner);
    return;
  }
  if (owner !== undefined) writeChromeValue<object | undefined>('readerTopInfoSuppressedOwner', owner);
  writeChromeValue<boolean>('readerTopInfoSuppressed', suppressed);
}

export function releaseReaderTopInfoSuppressed(owner: object): void {
  if (readChromeOwner('readerTopInfoSuppressedOwner') !== owner) return;
  writeChromeValue<object | undefined>('readerTopInfoSuppressedOwner', undefined);
  writeChromeValue<boolean>('readerTopInfoSuppressed', false);
}

export function setReaderSessionChromeOverlayActive(active: boolean, owner?: object): void {
  if (!active && owner !== undefined) {
    releaseReaderSessionChromeOverlayActive(owner);
    return;
  }
  if (owner !== undefined) writeChromeValue<object | undefined>('readerSessionChromeOverlayOwner', owner);
  writeChromeValue<boolean>('readerSessionChromeOverlayActive', active);
}

export function releaseReaderSessionChromeOverlayActive(owner: object): void {
  if (readChromeOwner('readerSessionChromeOverlayOwner') !== owner) return;
  writeChromeValue<object | undefined>('readerSessionChromeOverlayOwner', undefined);
  writeChromeValue<boolean>('readerSessionChromeOverlayActive', false);
}

export function formatReaderPageProgress(percent: number): string {
  if (!Number.isFinite(percent)) return '0%';
  const clamped = Math.max(0, Math.min(100, percent));
  return clamped > 0 && clamped < 1 ? '<1%' : `${Math.floor(clamped)}%`;
}

export function formatReaderPageOrdinal(ordinal: ReaderPageOrdinal | undefined): string {
  const page = pageLabel(ordinal, ' / ');
  return page.length > 0 ? `第 ${page} 页` : '';
}

function pageLabel(ordinal: ReaderPageOrdinal | undefined, separator: string): string {
  if (ordinal === undefined || !Number.isSafeInteger(ordinal.pageIndex) || ordinal.pageIndex < 0) return '';
  const current = ordinal.pageIndex + 1, total = ordinal.pageCount;
  return total !== undefined && Number.isSafeInteger(total) && total >= current ? `${current}${separator}${total}` : `${current}`;
}

export interface ReaderPageTurnPages<TPage> {
  readonly revision: number;
  readonly bookmarkRevision: number;
  readonly current: TPage;
  readonly previous: TPage | undefined;
  readonly next: TPage | undefined;
}

/** Both slots read one set of pages until the content or bookmark presentation changes. */
export function readerPageTurnPages<TPage>(
  cached: ReaderPageTurnPages<TPage> | undefined, revision: number, bookmarkRevision: number,
  empty: TPage, current: () => TPage, previous: () => TPage | undefined, next: () => TPage | undefined,
): ReaderPageTurnPages<TPage> {
  if (cached !== undefined && cached.revision === revision && cached.bookmarkRevision === bookmarkRevision) return cached;
  return {
    revision,
    bookmarkRevision,
    current: revision >= 0 ? current() : empty,
    previous: revision >= 0 ? previous() : undefined,
    next: revision >= 0 ? next() : undefined,
  };
}

export function readerPageSurfaceIdentity(
  sourceId: string, bookId: string, theme: ReaderAppearanceTheme,
  role: 'current' | ReaderPageTurnDirection,
  chapterIndex: number,
  pageStart: number,
  contentVersion: string,
  layoutSignature: string,
): string {
  // Role changes only when a physical page becomes current/adjacent. Normal
  // preparation epochs update props without forcing all mounted page trees
  // to acquire new ComponentSnapshot IDs.
  return [
    'reader-page',
    sourceId,
    bookId,
    chapterIndex.toString(),
    pageStart.toString(),
    contentVersion,
    layoutSignature,
    theme,
    role,
  ].join(':');
}

export function readerPageTextureIdentity(
  sourceId: string, bookId: string, theme: ReaderAppearanceTheme, hideStatusBar: boolean, sessionOverlay: boolean,
  chapterIndex: number,
  pageStart: number,
  contentVersion: string,
  layoutSignature: string,
  bottomJustifyGap: number,
  chrome: ReaderPageChromeSnapshot,
  bookmarkMode: ReaderPageBookmarkMode = 'hidden',
  facingChapterIdentity: string = '',
): string {
  const identity = [
    'reader-bookturn-texture-v2',
    sourceId,
    bookId,
    chapterIndex.toString(),
    pageStart.toString(),
    contentVersion,
    layoutSignature,
    theme,
    bottomJustifyGap.toFixed(3),
    hideStatusBar ? 'status-hidden' : 'status-visible',
    chrome.topStartText,
    chrome.topEndText,
    chrome.bottomStartText,
    chrome.bottomEndText,
    chrome.sessionVisible.toString(),
    chrome.sessionWidth.toString(),
    chrome.sessionHeight.toString(),
    bookmarkMode,
    sessionOverlay ? 'session-overlay' : 'page-chrome',
  ].join('|');
  const withBattery = chrome.batteryPercent >= 0 ? `${identity}|bat:${Math.round(chrome.batteryPercent)}` : identity;
  return facingChapterIdentity.length > 0 ? `${withBattery}|${facingChapterIdentity}` : withBattery;
}

/** Bounded display text supplied by the current book's admitted adjacent chapter. */
export class ReaderFacingChapter {
  readonly title: string;
  readonly paragraphs: string[];
  readonly identity: string;

  constructor(title: string, paragraphs: string[], identity: string = '') {
    this.title = title;
    this.paragraphs = paragraphs;
    this.identity = identity;
  }
}

/** Holds a bounded projection of the exact facing chapter. */
export class ReaderFacingChapterPreview {
  private readonly facingChapters: Map<number, ReaderFacingChapter> = new Map<number, ReaderFacingChapter>();

  current(sourceId: string, bookId: string, nextIndex: number, candidate: ReadingSessionChapter | undefined,
    readEntry: () => LocalReadingTocEntry | undefined): ReaderFacingChapter | undefined {
    const chapter = candidate?.sourceId === sourceId && candidate.bookId === bookId &&
      candidate.chapterIndex === nextIndex && candidate.sourceCorrectionRequired !== true &&
      (candidate.documentRange?.startScalar ?? 0) === 0 ? candidate : undefined;
    const entry = readEntry();
    const title = chapter?.chapterTitle ?? entry?.displayTitle ?? entry?.title ?? '';
    if (title.length === 0 && chapter === undefined) return undefined;
    const identity = JSON.stringify([sourceId, bookId, nextIndex, chapter?.contentVersion, title]);
    const cached = this.facingChapters.get(nextIndex);
    if (cached?.identity === identity) return cached;
    // Paint only a bounded head of the exact admitted next chapter. The
    // right leaf never owns pagination, selection, TTS or progress.
    const text = chapter?.content.slice(0, 4096) ?? '';
    const paragraphs = text.split(/\r\n|\r|\n/).map((value: string): string => value.trim())
      .filter((value: string): boolean => value.length > 0).slice(0, 64);
    const preview = new ReaderFacingChapter(title, paragraphs, identity);
    if (this.facingChapters.size >= 3) this.facingChapters.clear();
    this.facingChapters.set(nextIndex, preview);
    return preview;
  }
}
