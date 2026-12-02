import type { ShelfBook } from '@reader/foundation-contracts';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { bookshelfHeaderSpec } from '../../../ui/foundation/ReaderHeaderSpecs';
import { readerStableInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { readerSurfaceMaxHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerKeyboardHostBottom } from '../../../ui/layout/ReaderKeyboardGeometry';
import { ReaderPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { ReaderScrollLayout, readerScrollLayout } from '../../../ui/layout/ReaderScrollLayout';
import { SurfaceHorizontalFrame } from '../../../ui/layout/SurfaceHorizontalGeometry';
import { readerMainNavigationMode, readerMainViewport, type MainNavigationMode } from '../../../app/navigation/MainNavigationSpec';
import { ShelfBookPresentation } from '../presentation/ShelfBookPresentation';
import {
  BOOKSHELF_LIST_CARD_PADDING,
  BOOKSHELF_LIST_COVER_HEIGHT,
  BOOKSHELF_LIST_COVER_WIDTH,
  bookshelfColumnCount,
} from './BookshelfGridSpec';
import {
  buildBookshelfProjectionMetrics,
  resolveBookshelfContentEndValue,
  resolveBookshelfPageGeometry,
  type BookshelfGeometryParams,
  type BookshelfProjectionMetrics,
} from './BookshelfProjectionGeometry';

export interface BookshelfViewportEnv {
  paneWidth: number;
  mainViewportRevision: number;
  metricsRevision: number;
  wideNavigationRail: boolean;
  headerBottom: number;
  measuredFooterHeight: number;
}

export interface BookshelfProjectionRowsResult {
  visible: ShelfBook[];
  rows: ShelfBook[][];
  wide: boolean;
}

export class BookshelfProjectionMetricsCache {
  private cachedKey: string = '';
  private cachedMetrics: BookshelfProjectionMetrics | undefined = undefined;

  resolve(
    env: BookshelfViewportEnv,
    expandedLayout: boolean,
    listTextHeight: number,
    listTextFontRevision: number,
  ): BookshelfProjectionMetrics {
    const scale = env.metricsRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
    const contentWidth = resolveShelfContentWidth(env, expandedLayout);
    const listCoverWidth = BOOKSHELF_LIST_COVER_WIDTH;
    const listContentHeight = Math.max(BOOKSHELF_LIST_COVER_HEIGHT, listTextHeight);
    const listRowHeight = listContentHeight + 2 * BOOKSHELF_LIST_CARD_PADDING;
    const key = `${expandedLayout ? 1 : 0}:${contentWidth}:${scale}:${listCoverWidth}:${listContentHeight}:${env.paneWidth}:${env.headerBottom}:${env.measuredFooterHeight}:${env.wideNavigationRail ? 1 : 0}:${env.mainViewportRevision}:${env.metricsRevision}:${listTextFontRevision}`;
    if (this.cachedMetrics !== undefined && this.cachedKey === key) {
      return this.cachedMetrics;
    }
    const metrics = buildBookshelfProjectionMetrics(
      contentWidth,
      expandedLayout,
      scale,
      listCoverWidth,
      listContentHeight,
      listRowHeight,
    );
    this.cachedKey = key;
    this.cachedMetrics = metrics;
    return metrics;
  }
}

export function resolveBookshelfRestoreNeeded(
  oldFirst: ShelfBook | undefined,
  newFirst: ShelfBook | undefined,
  wide: boolean,
  projectedWideLayout: boolean,
  anchorKey: string,
  mounted: boolean,
  viewportRestored: boolean,
): boolean {
  const oldFirstKey = oldFirst === undefined ? '' : JSON.stringify([oldFirst.sourceId, oldFirst.bookId]);
  const newFirstKey = newFirst === undefined ? '' : JSON.stringify([newFirst.sourceId, newFirst.bookId]);
  const shifted = oldFirstKey.length > 0 && newFirstKey.length > 0 && oldFirstKey !== newFirstKey;
  const promotedAnchor = shifted && anchorKey === newFirstKey;
  const regroup = projectedWideLayout !== wide;
  return (shifted || regroup) && !promotedAnchor && mounted && viewportRestored && anchorKey.length > 0;
}

export function resolveEffectiveViewportWidth(env: BookshelfViewportEnv): number {
  if (env.paneWidth > 0) return env.paneWidth;
  if (env.metricsRevision < 0) return 0;
  return readerMainViewport(env.mainViewportRevision).width;
}

export function resolveShelfWideViewport(env: BookshelfViewportEnv): boolean {
  return readerIsExpandedWidth(resolveEffectiveViewportWidth(env));
}

export function resolveShelfNavigationMode(env: BookshelfViewportEnv): MainNavigationMode {
  return readerMainNavigationMode(env.wideNavigationRail, env.mainViewportRevision, env.metricsRevision);
}

export function resolveShelfGeometryParams(env: BookshelfViewportEnv): BookshelfGeometryParams {
  return {
    viewportWidth: resolveEffectiveViewportWidth(env),
    headerBottom: env.headerBottom,
    railActive: resolveShelfNavigationMode(env) === 'rail',
    metricsRevision: env.metricsRevision,
    wideViewport: resolveShelfWideViewport(env),
    measuredFooterHeight: env.measuredFooterHeight,
  };
}

export function resolveShelfPageGeometry(env: BookshelfViewportEnv, expandedLayout: boolean): ReaderPageGeometry {
  return resolveBookshelfPageGeometry(expandedLayout, resolveShelfGeometryParams(env));
}

export function resolveShelfContentFrame(env: BookshelfViewportEnv, expandedLayout: boolean): SurfaceHorizontalFrame {
  if (env.metricsRevision < 0) return new SurfaceHorizontalFrame(0, 0, 0);
  return resolveShelfPageGeometry(env, expandedLayout).content.frame;
}

export function resolveShelfContentWidth(env: BookshelfViewportEnv, expandedLayout: boolean): number {
  return resolveShelfContentFrame(env, expandedLayout).width;
}

export function resolveShelfPaneFrame(env: BookshelfViewportEnv): SurfaceHorizontalFrame {
  return resolveShelfContentFrame(env, resolveShelfWideViewport(env));
}

export function resolveCurrentShelfPageGeometry(env: BookshelfViewportEnv): ReaderPageGeometry {
  return resolveShelfPageGeometry(env, resolveShelfWideViewport(env));
}

export function resolveShelfScrollLayout(env: BookshelfViewportEnv): ReaderScrollLayout {
  return readerScrollLayout(resolveCurrentShelfPageGeometry(env), { mode: 'contentOffset' });
}

export function resolveShelfFirstItemPadding(): number {
  const spec = bookshelfHeaderSpec();
  return spec.contentGap + spec.contentUnderlap;
}

export function resolveContinueCardFontScale(metricsRevision: number): number {
  const scale = metricsRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
  return Number.isFinite(scale) ? Math.max(1, scale) : 1;
}

export function resolveViewModeRecoveryMaxHeight(
  env: BookshelfViewportEnv,
  recoveryViewportHeight: number,
  recoveryOriginY: number,
  noticeTopInset: number,
): number {
  const metrics = ReaderWindowCoordinator.metrics();
  const windowHeight = Math.max(0, metrics.windowRect.height - recoveryOriginY);
  const height = Math.min(recoveryViewportHeight >= 0 ? recoveryViewportHeight : windowHeight, windowHeight);
  const bottom = Math.max(resolveShelfScrollLayout(env).endInset, readerStableInteractiveSafeBottom(metrics, false));
  const clearance = resolveCurrentShelfPageGeometry(env).header.clearance;
  return readerSurfaceMaxHeight(Math.min(height - bottom,
    readerKeyboardHostBottom(metrics, recoveryOriginY, height)), clearance + noticeTopInset + 8);
}

export function resolveShelfContentEndInset(env: BookshelfViewportEnv): number {
  return resolveBookshelfContentEndValue(resolveShelfGeometryParams(env));
}

export function buildShelfProjectionRows(
  books: ShelfBook[],
  sourceFilter: string,
  contentFilter: string,
  env: BookshelfViewportEnv,
): BookshelfProjectionRowsResult {
  const visible = ShelfBookPresentation.visible(books, '', 'all', sourceFilter, contentFilter);
  const wide = resolveShelfWideViewport(env);
  const columns = bookshelfColumnCount(wide);
  const rows: ShelfBook[][] = [];
  for (let index = 0; index < visible.length; index += columns) {
    rows.push(visible.slice(index, index + columns));
  }
  return { visible, rows, wide };
}
