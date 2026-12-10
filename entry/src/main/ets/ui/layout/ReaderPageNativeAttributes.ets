import { ReaderFooterFrameStyle, ReaderFrameStyle, ReaderHeaderFrameStyle } from './ReaderFrameStyle';

/** Keep normal sibling ordering when a descendant is hit. An unpainted,
 * unclipped carrier has a zero-size response region of its own. */
export function readerLayoutCarrierResponseRegion(ownsSurface: boolean = false): Rectangle {
  return ownsSurface ? { x: 0, y: 0, width: '100%', height: '100%' } : { x: 0, y: 0, width: 0, height: 0 };
}

export class ReaderPageFrameModifier implements AttributeModifier<CommonAttribute> {
  private readonly style: ReaderFrameStyle;
  constructor(style: ReaderFrameStyle) { this.style = style; }
  applyNormalAttribute(instance: CommonAttribute): void {
    instance.clip(this.style.clip).backgroundColor(this.style.backgroundColor).zIndex(0);
  }
}

/** Geometry attributes for the header host. Its backing child owns the paint. */
export class ReaderHeaderFrameModifier implements AttributeModifier<CommonAttribute> {
  private readonly style: ReaderHeaderFrameStyle;
  constructor(style: ReaderHeaderFrameStyle) { this.style = style; }
  applyNormalAttribute(instance: CommonAttribute): void {
    instance.clip(this.style.clip).zIndex(10);
  }
}

/** A fixed dock masks the complete footer lane, including horizontal gutters
 * and bottom safe area. Floating/flowing footers keep their bounded card paint. */
export class ReaderFooterFrameModifier implements AttributeModifier<CommonAttribute> {
  private readonly style: ReaderFooterFrameStyle;
  constructor(style: ReaderFooterFrameStyle) { this.style = style; }
  applyNormalAttribute(instance: CommonAttribute): void {
    instance.clip(this.style.clip)
      .backgroundColor(this.style.backgroundColor)
      .border(this.style.solid && this.style.topBorderColor.length > 0 ?
        { width: { top: 1 }, color: this.style.topBorderColor } : undefined);
  }
}
