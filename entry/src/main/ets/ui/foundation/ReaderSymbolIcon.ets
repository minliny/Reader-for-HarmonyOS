import { ColorMetrics } from '@kit.ArkUI';
import { drawing } from '@kit.ArkGraphics2D';
import { readerParseArgbColor } from './ReaderColorArgb';
import type { ReaderSymbolPresentation } from './ReaderUiSymbolCatalog';

function readerSymbolFallbackColor(color: ResourceColor): number {
  try {
    const resolved = ColorMetrics.resourceColor(color);
    return ((Math.round(resolved.alpha) << 24) | (Math.round(resolved.red) << 16) |
      (Math.round(resolved.green) << 8) | Math.round(resolved.blue)) >>> 0;
  } catch (_) {
    return typeof color === 'string' ? readerParseArgbColor(color) : 0xFF000000;
  }
}

/** One rendering contract for every shipping UI symbol. Callers own semantic
 * choice, size, live colour, emphasis and the surrounding native Button.
 * Decorative glyphs never participate in accessibility or hit testing.
 *
 * Classic "more" is the only documented SVG exception: the API 26 symbol
 * table has no plain no-circle three-dot glyph (`sys.symbol.more` is a
 * four-shape grid), so classic mode substitutes one normalised 24x24
 * monochrome SVG while every other icon stays a native SymbolGlyph. */
@Component
export struct ReaderSymbolIcon {
  @Prop symbol: Resource;
  @Prop iconSize: number = 18;
  @Prop iconColor: ResourceColor = Color.Black;
  @Prop iconWeight: FontWeight | number = FontWeight.Medium;
  @Prop iconOpacity: number = 1;
  @Prop iconRotation: number = 0;
  @Prop nativeId: string = '';
  @Prop presentation: ReaderSymbolPresentation = 'system';

  build() {
    if (this.presentation === 'classicMore') {
      Image($r('app.media.reader_more_three_dots'))
        .width(`${this.iconSize}vp`)
        .height(`${this.iconSize}vp`)
        .objectFit(ImageFit.Contain)
        .supportSvg2(true)
        .antialiased(true)
        .interpolation(ImageInterpolation.High)
        .colorFilter(drawing.ColorFilter.createBlendModeColorFilter(
          readerSymbolFallbackColor(this.iconColor),
          drawing.BlendMode.SRC_IN))
        .opacity(this.iconOpacity)
        .rotate({ angle: this.iconRotation })
        .id(this.nativeId.length > 0 ? this.nativeId : undefined)
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);
    } else {
      SymbolGlyph(this.symbol)
        .fontSize(`${this.iconSize}vp`)
        .minFontScale(1)
        .maxFontScale(1)
        .fontWeight(this.iconWeight)
        .fontColor([this.iconColor])
        .renderingStrategy(SymbolRenderingStrategy.SINGLE)
        .opacity(this.iconOpacity)
        .rotate({ angle: this.iconRotation })
        .id(this.nativeId.length > 0 ? this.nativeId : undefined)
        .accessibilityLevel('no')
        .hitTestBehavior(HitTestMode.None);
    }
  }
}
