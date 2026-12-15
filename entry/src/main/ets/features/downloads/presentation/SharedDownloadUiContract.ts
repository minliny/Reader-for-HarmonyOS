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

export interface SharedDownloadViewState {
  query: string;
  type: SharedDownloadFilterType;
  state: SharedDownloadFilterState;
  detailKey: string;
  listScroll: SharedDownloadScrollSnapshot;
  chapterScroll: SharedDownloadScrollSnapshot;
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
