import { ReaderFooterFrameStyle, ReaderFrameStyle, ReaderHeaderFrameStyle } from './ReaderFrameStyle';
import type { ReaderTopGradientBlur } from './ReaderScrollLayout';

export const READER_EFFECT_SYS_OPTIONS: SystemAdaptiveOptions = { disableSystemAdaptation: true };

export class ReaderBackgroundEffectModifier implements AttributeModifier<CommonAttribute> {
  private readonly background: ResourceColor;
  private readonly effect: BackgroundEffectOptions | undefined;

  constructor(background: ResourceColor, effect: BackgroundEffectOptions | undefined) {
    this.background = background;
    this.effect = effect;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    if (this.effect === undefined) {
      instance.backgroundColor(this.background).backgroundEffect(undefined);
    } else {
      instance.backgroundColor(this.background).backgroundEffect(this.effect, READER_EFFECT_SYS_OPTIONS);
    }
  }
}

/** One attachment record follows the mounted scroll layer across modifier updates. */
export class ReaderTopBlurAttachment {
  attached: boolean = false;
}

export class ReaderTopBlurModifier implements AttributeModifier<CommonAttribute> {
  private readonly blur: ReaderTopGradientBlur | undefined;
  private readonly attachment: ReaderTopBlurAttachment;
  constructor(blur: ReaderTopGradientBlur | undefined, attachment: ReaderTopBlurAttachment) {
    this.blur = blur;
    this.attachment = attachment;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    if (this.blur !== undefined) {
      instance.linearGradientBlur(this.blur.radius, this.blur.options);
      this.attachment.attached = true;
    } else if (this.attachment.attached) {
      instance.linearGradientBlur(undefined, undefined);
      this.attachment.attached = false;
    }
  }
}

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
