import type { DownloadBookView } from '../application/DownloadCore';

export type SharedDownloadOpeningIntent =
  { readonly kind: 'fresh' | 'readerRequest'; readonly detailKey: string } |
  { readonly kind: 'resume' };

export type SharedDownloadFilterType = 'all' | 'text' | 'manga';
export type SharedDownloadFilterState = 'all' | 'active' | 'saved' | 'missing';

export interface SharedDownloadViewState {
  query: string;
  type: SharedDownloadFilterType;
  state: SharedDownloadFilterState;
  detailKey: string;
  listScroll: number;
  chapterScroll: number;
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
