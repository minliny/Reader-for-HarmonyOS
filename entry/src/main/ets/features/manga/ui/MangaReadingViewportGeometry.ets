import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import type { KeyedListDiffOp } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import type { MangaSessionController } from '../application/MangaSessionController';
import { MangaStripProjection, MangaStripRow } from './MangaStripProjection';

export interface MangaRowRetryVisit {
  mount: () => void;
  retire: () => void;
  retry: () => void;
}

export class MangaLayoutFrame extends ReaderPostLayoutFrame {}

export class MangaStripDataSource implements IDataSource {
  readonly projection: MangaStripProjection = new MangaStripProjection();
  private listeners: DataChangeListener[] = [];

  totalCount(): number {
    return this.projection.totalCount();
  }

  getData(index: number): MangaStripRow {
    return this.projection.row(index);
  }

  registerDataChangeListener(listener: DataChangeListener): void {
    this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  notify(structure: boolean, first: number, last: number): void {
    if (structure) {
      notifyKeyedListDiff(this.listeners, [{ type: 'reload' }]);
      return;
    }
    const ops: KeyedListDiffOp[] = [];
    const upper = Math.min(last, this.totalCount() - 1);
    for (let index = first; index <= upper; index++) {
      ops.push({ type: 'change', index });
    }
    notifyKeyedListDiff(this.listeners, ops);
  }
}

@Observed
export class MangaViewportRenderState {
  @Track zoom: number = 1;
  @Track pinching: boolean = false;
  @Track horizontal: boolean = false;
  @Track horizontalPage: number = 0;
  @Track horizontalPageCount: number = 0;
  @Track viewportWidth: number = 1;
  @Track viewportHeight: number = 1;
  @Track fitPreference: 'source' | 'width' | 'contain' = 'source';
  @Track restoringAnchor: boolean = false;
  @Track displayedPage: number = 0;
  @Track pageSliderPreview: number = -1;
}

export function resolveMangaEffectiveFit(
  fitPreference: 'source' | 'width' | 'contain',
  controller: MangaSessionController | undefined,
): 'width' | 'contain' {
  if (fitPreference === 'width' || fitPreference === 'contain') return fitPreference;
  return controller?.chapter?.manifest.displayHints?.fit === 'contain' ? 'contain' : 'width';
}

export function computeMangaRowDisplayWidth(
  row: MangaStripRow,
  zoom: number,
  viewportWidth: number,
  viewportHeight: number,
  fit: 'width' | 'contain',
): number {
  const baseWidth = fit === 'contain' && row.known && viewportHeight > 1
    ? Math.min(viewportWidth, viewportHeight * row.width / row.sourceHeight)
    : viewportWidth;
  return zoom * baseWidth;
}

export function computeMangaUnavailableImageWidth(row: MangaStripRow, displayWidth: number): number {
  return row.known ? displayWidth : Math.max(1, displayWidth - 32);
}

export function computeMangaUnavailableImageHeight(
  row: MangaStripRow,
  displayWidth: number,
  unavailableWidth: number,
): number {
  return row.known ? displayWidth * row.height / row.width : Math.max(160, Math.min(220, unavailableWidth / 2));
}

export function computeMangaRowDisplayHeight(
  row: MangaStripRow,
  displayWidth: number,
  fit: 'width' | 'contain',
  zoom: number,
  viewportHeight: number,
  hasError: boolean,
  unavailableHeight: number,
): number {
  if (!row.known && hasError) return unavailableHeight + 12;
  const height = displayWidth * row.height / row.width;
  return fit === 'contain' ? Math.max(height, viewportHeight * zoom) : height;
}

export function findMangaUnavailableMarkerTile(
  row: MangaStripRow,
  wholeUnavailable: boolean,
  controller: MangaSessionController | undefined,
): number {
  if (!wholeUnavailable) return row.tileIndex;
  const geometry = controller?.pageGeometry(row.ordinal);
  const tileHeight = geometry?.tileHeight ?? row.height;
  const count = Math.max(1, Math.ceil(row.sourceHeight / tileHeight));
  const middle = Math.min(count - 1, Math.floor(row.sourceHeight / 2 / tileHeight));
  for (let distance = 0; distance < count; distance++) {
    for (const index of distance === 0 ? [middle] : [middle - distance, middle + distance]) {
      if (index < 0 || index >= count) continue;
      if (controller?.tile(row.ordinal, index)?.image === undefined) return index;
    }
  }
  return -1;
}

export function computeMangaUnavailableMarkerTop(
  row: MangaStripRow,
  wholeUnavailable: boolean,
  displayWidth: number,
  unavailableHeight: number,
): number {
  const centre = displayWidth * (row.sourceHeight / 2 - row.sourceY) / row.width;
  return wholeUnavailable && centre >= 16 && centre <= unavailableHeight - 16
    ? centre - 16
    : Math.max(0, (unavailableHeight - 32) / 2);
}

export function formatMangaChapterTitle(index: number, title: string): string {
  const normalized = typeof title === 'string' ? title.trim() : '';
  if (normalized.length > 0 && !/^第\s*话$/.test(normalized)) return normalized;
  return `第${Math.max(1, index + 1)}话`;
}

export function buildMangaRowRenderKey(
  row: MangaStripRow,
  controller: MangaSessionController | undefined,
  hasError: boolean,
  markerTile: number,
  tilePaintGeneration: number,
  retryRevision: number,
): string {
  const tile = controller?.tile(row.ordinal, row.tileIndex);
  const pageError = controller?.visiblePages().find(page => page.ordinal === row.ordinal)?.error;
  // LazyForEach retains the old branch for an unchanged key, even after a
  // data notification. Keep logical page identity separate from presentation,
  // as ReaderContinuousReadingStage does for decoded inline images.
  return JSON.stringify([
    row.key,
    row.known,
    row.width,
    row.height,
    row.sourceY,
    row.sourceHeight,
    tile?.image?.fileUri ?? '',
    tile?.image?.revision ?? '',
    tile?.error ?? pageError ?? '',
    hasError,
    markerTile,
    tilePaintGeneration,
    retryRevision,
  ]);
}
