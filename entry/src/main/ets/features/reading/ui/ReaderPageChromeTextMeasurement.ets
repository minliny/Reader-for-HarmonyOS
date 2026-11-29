import type { UIContext } from '@ohos.arkui.UIContext';
import type { MeasureOptions } from '@ohos.measure';
import {
  ReaderTextStyle,
  TYPE_READER_IMMERSIVE_TIME,
  TYPE_READER_IMMERSIVE_TOP_TITLE,
} from '../../../ui/foundation/ReaderTypography';
import type { ReaderReadingLayoutSnapshot } from './ReaderLayoutGeometry';

// Only font metrics are shared, never page/bookmark state. The bounded cache
// serves both page-owned chrome rasters and the live bookmark overlay.
export const readerPageChromeTextMeasurements: Map<string, Size> = new Map<string, Size>();

/**
 * Keep the top clock and metadata aligned with the unified lightweight
 * immersive chrome scale rather than inflating to system body2.
 */
export function readerPageChromeTopTextStyle(_layout: ReaderReadingLayoutSnapshot,
  _context: UIContext): ReaderTextStyle {
  return TYPE_READER_IMMERSIVE_TIME;
}

export function readerPageChromeTopTitleStyle(): ReaderTextStyle {
  return TYPE_READER_IMMERSIVE_TOP_TITLE;
}

export function measureReaderPageChromeText(text: string, style: ReaderTextStyle,
  layout: ReaderReadingLayoutSnapshot, context: UIContext,
  cache: Map<string, Size> = readerPageChromeTextMeasurements): Size {
  if (text.length === 0) {
    return { width: 0, height: 0 };
  }
  const key = JSON.stringify([text, style.fontSizeFp, style.fontFamily,
    style.fontWeight, style.lineHeightFp, style.letterSpacingFp, layout.systemFontScale,
    context.px2vp(1), context.fp2px(1)]);
  const cached = cache.get(key);
  if (cached !== undefined) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const options: MeasureOptions = {
    textContent: text,
    fontSize: style.fontSizeFp,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    letterSpacing: style.letterSpacingFp,
  };
  const automatic = style.lineHeightFp === undefined ? context.getMeasureUtils().measureTextSize(options) : undefined;
  const widthPx = automatic === undefined ? context.getMeasureUtils().measureText(options) : Number(automatic.width ?? 0);
  const measured: Size = {
    width: Math.max(0, context.px2vp(widthPx)),
    height: automatic === undefined ?
      Math.max(0, context.px2vp(context.fp2px(style.lineHeightFp ?? style.fontSizeFp))) :
      Math.max(0, context.px2vp(Number(automatic.height ?? 0))),
  };
  if (cache.size >= 64) {
    for (const oldest of cache.keys()) {
      cache.delete(oldest);
      break;
    }
  }
  cache.set(key, measured);
  return measured;
}
