import type { DownloadBookView } from '../application/DownloadCore';
import { readerScrollDistanceFromTop, readerScrollRawOffsetForDistance } from '../../../ui/layout/ReaderScrollLayout';

export type SharedDownloadOpeningIntent =
  { readonly kind: 'fresh' | 'readerRequest'; readonly detailKey: string } |
  { readonly kind: 'resume' };

export type SharedDownloadFilterType = 'all' | 'text' | 'manga';
export type SharedDownloadFilterState = 'all' | 'active' | 'saved' | 'missing';

export interface SharedDownloadScrollSnapshot {
  readonly distance: number;
  readonly layoutKey: string;
}

export const SHARED_DOWNLOAD_SCROLL_TOP: SharedDownloadScrollSnapshot = { distance: 0, layoutKey: '' };

export function downloadScrollLayoutKey(contentWidth: number, fontScale: number, embedded: boolean, sortTitle: boolean): string {
  if (contentWidth <= 0) return '';
  return JSON.stringify([contentWidth, fontScale, embedded, sortTitle]);
}

export function captureDownloadScroll(raw: number | undefined, startInset: number,
  layoutKey: string, rowCount: number): SharedDownloadScrollSnapshot | undefined {
  if (rowCount === 0) return SHARED_DOWNLOAD_SCROLL_TOP;
  if (layoutKey === '' || raw === undefined || !Number.isFinite(raw)) return undefined;
  return { distance: Math.max(0, readerScrollDistanceFromTop(raw, startInset)), layoutKey };
}

export function downloadScrollRestoreDelta(snapshot: SharedDownloadScrollSnapshot, currentRaw: number | undefined,
  startInset: number, layoutKey: string, rowCount: number): number | undefined {
  if (rowCount === 0 || snapshot.distance <= 0 || snapshot.layoutKey !== layoutKey ||
    currentRaw === undefined || !Number.isFinite(currentRaw)) return undefined;
  return readerScrollRawOffsetForDistance(snapshot.distance, startInset) - currentRaw;
}

export const DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP = 3.5;

export function downloadBookRowHasTrack(sourceId: string, contentKind: 'text' | 'manga' | 'audio' | undefined): boolean {
  return sourceId !== 'local' && (contentKind === 'text' || contentKind === 'manga');
}

export type SharedDownloadBookRowTrackPhase = 'placeholder' | 'progress' | 'hidden';

export interface SharedDownloadBookRowTrackInput {
  readonly sourceId: string;
  readonly contentKind: 'text' | 'manga' | 'audio' | undefined;
  readonly ready: boolean;
  readonly savedCount: number;
  readonly totalCount: number;
  readonly jobProcessedChapters: number;
  readonly jobTotalChapters: number;
}

export interface SharedDownloadBookRowTrackState {
  readonly phase: SharedDownloadBookRowTrackPhase;
  readonly reservesSlot: boolean;
  readonly heightVp: number;
  readonly value: number;
  readonly total: number;
}

export function resolveDownloadBookRowTrackState(input: SharedDownloadBookRowTrackInput): SharedDownloadBookRowTrackState {
  if (!downloadBookRowHasTrack(input.sourceId, input.contentKind)) {
    return { phase: 'hidden', reservesSlot: false, heightVp: 0, value: 0, total: 1 };
  }
  const readyWithChapters = input.ready && input.totalCount > 0;
  const hasKnownTotal = input.totalCount > 0;
  const hasJobProgress = input.jobTotalChapters > 0;
  if (!readyWithChapters && !hasKnownTotal && !hasJobProgress) {
    return {
      phase: input.ready ? 'progress' : 'placeholder',
      reservesSlot: true,
      heightVp: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
      value: 0,
      total: 1,
    };
  }
  const total = hasKnownTotal ? input.totalCount : input.jobTotalChapters;
  const rawValue = hasKnownTotal ? input.savedCount : input.jobProcessedChapters;
  return {
    phase: 'progress',
    reservesSlot: true,
    heightVp: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
    value: Math.min(total, Math.max(0, rawValue)),
    total: Math.max(1, total),
  };
}

export interface SharedDownloadBookRowStatusLineInput {
  readonly jobStatus: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled' | undefined;
  readonly jobProcessedChapters: number;
  readonly jobTotalChapters: number;
  readonly jobError: string;
  readonly hasQueued: boolean;
  readonly hasInProgress: boolean;
  readonly hasPaused: boolean;
  readonly hasFailed: boolean;
}

export interface SharedDownloadBookRowStatusLine {
  readonly text: string;
  readonly tone: 'good' | 'muted' | 'danger';
}

export function resolveDownloadBookRowStatusLine(
  input: SharedDownloadBookRowStatusLineInput,
): SharedDownloadBookRowStatusLine | undefined {
  const hasJobTotal = input.jobTotalChapters > 0;
  if (input.jobStatus === 'downloading') {
    return {
      text: hasJobTotal ? `下载中 · 本次任务 ${input.jobProcessedChapters} / ${input.jobTotalChapters} 章` : '下载中',
      tone: 'good',
    };
  }
  if (input.jobStatus === 'queued') {
    return {
      text: hasJobTotal ? `等待中 · 本次任务 ${input.jobProcessedChapters} / ${input.jobTotalChapters} 章` : '等待中',
      tone: 'muted',
    };
  }
  if (input.jobStatus === 'paused') {
    return {
      text: hasJobTotal ? `已暂停 · 本次任务 ${input.jobProcessedChapters} / ${input.jobTotalChapters} 章` : '已暂停',
      tone: 'muted',
    };
  }
  if (input.jobStatus === 'failed') {
    return { text: input.jobError.length > 0 ? input.jobError : '下载失败', tone: 'danger' };
  }
  if (input.hasInProgress) return { text: '下载中', tone: 'good' };
  if (input.hasQueued) return { text: '等待中', tone: 'muted' };
  if (input.hasPaused) return { text: '已暂停', tone: 'muted' };
  if (input.hasFailed) return { text: '下载失败', tone: 'danger' };
  return undefined;
}

export interface SharedDownloadViewState {
  query: string;
  type: SharedDownloadFilterType;
  state: SharedDownloadFilterState;
  detailKey: string;
  listScroll: SharedDownloadScrollSnapshot;
  chapterScroll: SharedDownloadScrollSnapshot;
  sortTitle?: boolean;
}

export type SharedDownloadReadingControl = 'title' | 'action';
export interface SharedDownloadReadingFocus {
  readonly bookKey: string;
  readonly chapterIndex: number;
  readonly chapterId: string;
  readonly control: SharedDownloadReadingControl;
}
export interface SharedDownloadReturnState {
  view: SharedDownloadViewState;
  readingFocus?: SharedDownloadReadingFocus;
  rows: DownloadBookView[];
  membershipRevision: number;
}
