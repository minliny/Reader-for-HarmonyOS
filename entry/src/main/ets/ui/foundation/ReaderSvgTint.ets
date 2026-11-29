import { drawing } from '@kit.ArkGraphics2D';
import { readerParseArgbColor } from './ReaderColorArgb';

export { readerParseArgbColor };

/**
 * Shared SVG tint modifier preserving `<path fill="none" stroke="...">` outlines.
 * ArkUI `.fillColor(...)` under SVG1 forces stroke paths to fill solid shapes;
 * `.supportSvg2(true)` combined with `SRC_IN` colorFilter preserves stroke geometry.
 */
export class ReaderSvgTintModifier implements AttributeModifier<ImageAttribute> {
  private readonly argb: number;

  constructor(color: string) {
    this.argb = readerParseArgbColor(color);
  }

  applyNormalAttribute(instance: ImageAttribute): void {
    instance.supportSvg2(true)
      .colorFilter(drawing.ColorFilter.createBlendModeColorFilter(this.argb, drawing.BlendMode.SRC_IN));
  }
}

export function readerSvgTint(color: string): ReaderSvgTintModifier {
  return new ReaderSvgTintModifier(color);
}
