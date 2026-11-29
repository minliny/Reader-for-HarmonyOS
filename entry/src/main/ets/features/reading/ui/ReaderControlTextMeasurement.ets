import type { UIContext } from '@ohos.arkui.UIContext';
import type { MeasureOptions } from '@ohos.measure';
import { readerFontFamilyReady } from '../../../ui/foundation/ReaderFonts';
import type { ReaderTextStyle, ReaderInheritedTextStyle } from '../../../ui/foundation/ReaderTypography';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';

export interface ReaderControlTextExtent {
  widthVp: number;
  heightVp: number;
  singleLineWidthVp: number;
  fitsWidth: boolean;
}

const TEXT_EXTENT_CACHE_LIMIT = 256;
const textExtentCache: Map<string, ReaderControlTextExtent> = new Map<string, ReaderControlTextExtent>();
let textExtentMetricsKey: string = '';

function measureCacheKey(text: string, style: ReaderTextStyle | ReaderInheritedTextStyle,
  widthVp: number, policy: 'singleLine' | 'wrap'): string {
  const family = style.fontFamily ?? '';
  const ready = family.length > 0 && readerFontFamilyReady(family) ? '1' : '0';
  const roundedWidth = Math.round(widthVp * 10);
  return `${text}\u0001${family}\u0001${ready}\u0001${style.fontSizeFp}\u0001${style.fontWeight}\u0001${style.lineHeightFp ?? ''}\u0001${style.letterSpacingFp ?? ''}\u0001${roundedWidth}\u0001${policy}`;
}

/** Native text metrics only. This never mounts a component or invokes a task. */
export function measureReaderControlText(context: UIContext, text: string,
  style: ReaderTextStyle | ReaderInheritedTextStyle,
  widthVp: number, policy: 'singleLine' | 'wrap' = 'singleLine'): ReaderControlTextExtent | undefined {
  if (!Number.isFinite(widthVp) || widthVp <= 0) return undefined;
  const metrics = readerWindowMetrics();
  const metricsKey = `${metrics.densityPixels}|${metrics.systemFontScale}`;
  if (metricsKey !== textExtentMetricsKey) {
    textExtentMetricsKey = metricsKey;
    textExtentCache.clear();
  }
  const cacheKey = measureCacheKey(text, style, widthVp, policy);
  const cached = textExtentCache.get(cacheKey);
  if (cached !== undefined) {
    // Refresh insertion order for LRU retention.
    textExtentCache.delete(cacheKey);
    textExtentCache.set(cacheKey, cached);
    return cached;
  }
  try {
    const options: MeasureOptions = { textContent: text.length > 0 ? text : '字',
      fontSize: style.fontSizeFp, fontFamily: style.fontFamily, fontWeight: style.fontWeight,
      lineHeight: style.lineHeightFp === undefined ? undefined : `${style.lineHeightFp}fp`,
      letterSpacing: style.letterSpacingFp === undefined ? undefined : `${style.letterSpacingFp}fp`,
      constraintWidth: widthVp, maxLines: policy === 'singleLine' ? 1 : undefined,
      wordBreak: WordBreak.BREAK_WORD };
    const measured = context.getMeasureUtils().measureTextSize(options);
    const singleLineWidthVp = context.px2vp(context.getMeasureUtils().measureText(options));
    const width = context.px2vp(Number(measured.width));
    const height = context.px2vp(Number(measured.height));
    if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(singleLineWidthVp) || height <= 0)
      return undefined;
    const result: ReaderControlTextExtent = { widthVp: Math.max(0, width), heightVp: height,
      singleLineWidthVp, fitsWidth: policy === 'wrap' || singleLineWidthVp <= widthVp + .1 };
    if (textExtentCache.size >= TEXT_EXTENT_CACHE_LIMIT) {
      const oldest = textExtentCache.keys().next();
      if (!oldest.done) textExtentCache.delete(oldest.value);
    }
    textExtentCache.set(cacheKey, result);
    return result;
  } catch (_) {
    // Missing fonts/context/layout are not zero-height evidence of a fit.
    return undefined;
  }
}
