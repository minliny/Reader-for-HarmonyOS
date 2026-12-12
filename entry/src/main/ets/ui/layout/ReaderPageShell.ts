import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import { APP_HEADER_BAR_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import {
  ReaderWindowMetricsSnapshot,
  readerStableInteractiveSafeBottom,
  readerVisualSafeLeft,
  readerVisualSafeRight,
} from '../foundation/ReaderWindowMetrics';
import type { ReaderFooterMode } from './ReaderFrameStyle';
import { SurfaceHorizontalFrame, SurfaceWidthSpec, resolveHorizontalFrame } from './SurfaceHorizontalGeometry';
import { readerFloatingBarBottomInset, readerFloatingTabContentInset } from './ReaderFloatingBarMetrics';
// Pure page policy stays in TypeScript; ArkUI consumers import native modifiers from the ETS boundary.

export type ReaderFooterSurface = 'solid' | 'transparent';
export type ReaderStandardPageVariant = 'management' | 'settings' | 'tools' | 'sync' | 'sourceManagement' | 'settingsHome' | 'settingsGeneral';

export class ReaderStandardPageSpec {
  space: number;
  maxWidth: number;
  minimumBottom: number;
  constructor(space: number, maxWidth: number, minimumBottom: number) {
    this.space = space; this.maxWidth = maxWidth; this.minimumBottom = minimumBottom;
  }
}

export function readerStandardPageSpec(variant: ReaderStandardPageVariant): ReaderStandardPageSpec {
  switch (variant) {
    case 'settings': return new ReaderStandardPageSpec(0, TOK_CONTENT_MAX_W_TABLET, 16);
    case 'sync': return new ReaderStandardPageSpec(16, TOK_CONTENT_MAX_W_TABLET, 18);
    case 'sourceManagement': return new ReaderStandardPageSpec(8, TOK_CONTENT_MAX_W_TABLET, 12);
    case 'settingsHome':
    case 'settingsGeneral': return new ReaderStandardPageSpec(12, TOK_CONTENT_MAX_W_TABLET, 12);
    case 'management':
    case 'tools': return new ReaderStandardPageSpec(16, TOK_CONTENT_MAX_W_TABLET, 16);
    default: throw new Error('Unknown Reader standard page variant');
  }
}

/** Local scroll-content clearance: Index already consumes system/cutout top. */
export function readerPageContentStartInset(headerHeight: number = APP_HEADER_BAR_HEIGHT, toolsHeight: number = 0, gap: number = 0): number {
  return Math.max(0, headerHeight) + Math.max(0, toolsHeight) + Math.max(0, gap);
}

/** Vertical gap between the measured standard-page header and its content. */
export const READER_STANDARD_PAGE_CONTENT_GAP = 8;

/** Scaffold receipts report the header's own measured height; headerTop stays
 * a caller-owned margin. Use this when clearing from the scaffold's top edge. */
export function readerPresentedHeaderBottom(headerTop: number, headerHeight: number): number {
  return Math.max(0, headerTop) + Math.max(0, headerHeight);
}

/** Native Length can also contain a resource object. Measurements accept
 * numeric vp or vp strings only; resource objects have no measured size. */
export function readerPageAreaLength(value: number | string | object): number {
  return typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : Number.NaN;
}

export function readerStandardPageContentFrame(variant: ReaderStandardPageVariant, metrics: ReaderWindowMetricsSnapshot, width: number): SurfaceHorizontalFrame {
  return resolveHorizontalFrame(width, readerVisualSafeLeft(metrics), readerVisualSafeRight(metrics),
    new SurfaceWidthSpec(readerStandardPageSpec(variant).maxWidth, TOK_SCREEN_INSET, TOK_SCREEN_INSET));
}

export function readerStandardPageFooterBottom(
  _variant: ReaderStandardPageVariant,
  metrics: ReaderWindowMetricsSnapshot,
  footerMode: ReaderFooterMode = 'floating',
): number {
  return footerMode === 'floatingActionBar' || footerMode === 'solid'
    ? readerStableInteractiveSafeBottom(metrics)
    : 0;
}

export function readerStandardPageContentEndInset(variant: ReaderStandardPageVariant, metrics: ReaderWindowMetricsSnapshot, footerHeight: number = 0): number {
  if (variant === 'settingsHome') return readerFloatingTabContentInset(metrics, footerHeight);
  return readerFloatingBarBottomInset(metrics, readerStandardPageSpec(variant).minimumBottom);
}

/** Standard pages must honor both the variant's authored minimum and the
 * measured footer reserve when the caller did not provide an exact inset.
 * Solid footers use nativeEndInset instead and therefore keep a zero tail. */
export function readerStandardPageResolvedContentEndInset(
  variant: ReaderStandardPageVariant,
  metrics: ReaderWindowMetricsSnapshot,
  footerMode: ReaderFooterMode,
  footerHeight: number,
  footerReservedInset: number,
  explicitContentEndInset: number = -1,
): number {
  if (footerMode === 'solid') return 0;
  if (Number.isFinite(explicitContentEndInset) && explicitContentEndInset >= 0) return explicitContentEndInset;
  const authored = readerStandardPageContentEndInset(variant, metrics, footerHeight);
  const reserved = Number.isFinite(footerReservedInset) ? Math.max(0, footerReservedInset) : 0;
  return Math.max(authored, reserved);
}
