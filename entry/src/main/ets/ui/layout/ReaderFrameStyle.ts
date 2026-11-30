/** Visual frame policy resolved by the feature that owns the route. The common
 * scaffold consumes only this object, so it never branches on page kinds. */
export type ReaderFrameAlignment = 'top' | 'topStart';
export type ReaderSafeAreaPolicy = 'none' | 'systemVertical' | 'systemCutoutAll';

export class ReaderHeaderFrameStyle {
  readonly transparent: boolean;
  readonly clip: boolean;
  readonly backgroundColor: string;
  readonly blurRadius: number;
  readonly blurSaturation: number;
  readonly blurBrightness: number;
  readonly blurColor: string;
  readonly bottomDividerColor: string;
  readonly topSafeInset: number;
  readonly backdropOpacity: number;
  readonly preserveBackdropPaint: boolean;

  constructor(
    transparent: boolean,
    backgroundColor: string,
    blurRadius: number = 0,
    blurColor: string = '',
    bottomDividerColor: string = '',
    blurSaturation: number = 1,
    blurBrightness: number = 1,
    topSafeInset: number = 0,
    backdropOpacity: number = transparent ? 0 : 1,
    preserveBackdropPaint: boolean = false,
  ) {
    this.transparent = transparent;
    this.clip = !transparent;
    this.preserveBackdropPaint = preserveBackdropPaint;
    const clearPaint = transparent && !preserveBackdropPaint;
    this.backgroundColor = clearPaint ? '#00000000' : backgroundColor;
    this.blurRadius = clearPaint ? 0 : blurRadius;
    this.blurSaturation = clearPaint ? 1 : blurSaturation;
    this.blurBrightness = clearPaint ? 1 : blurBrightness;
    this.blurColor = clearPaint ? '' : blurColor;
    this.bottomDividerColor = clearPaint ? '' : bottomDividerColor;
    this.topSafeInset = Math.max(0, topSafeInset);
    this.backdropOpacity = Number.isFinite(backdropOpacity) ? Math.max(0, Math.min(1, backdropOpacity)) : (transparent ? 0 : 1);
  }
}

export class ReaderFooterFrameStyle {
  readonly solid: boolean;
  readonly clip: boolean;
  readonly backgroundColor: string;

  constructor(solid: boolean, backgroundColor: string) {
    this.solid = solid;
    this.clip = solid;
    this.backgroundColor = solid ? backgroundColor : '#00000000';
  }
}

export class ReaderFrameStyle {
  readonly backgroundColor: string;
  readonly clip: boolean;
  readonly alignment: ReaderFrameAlignment;
  readonly safeArea: ReaderSafeAreaPolicy;
  readonly header: ReaderHeaderFrameStyle;
  readonly footer: ReaderFooterFrameStyle;

  constructor(backgroundColor: string, clip: boolean, alignment: ReaderFrameAlignment,
    safeArea: ReaderSafeAreaPolicy, header: ReaderHeaderFrameStyle, footer: ReaderFooterFrameStyle) {
    this.backgroundColor = backgroundColor;
    this.clip = clip;
    this.alignment = alignment;
    this.safeArea = safeArea;
    this.header = header;
    this.footer = footer;
  }
}

export interface ReaderFrameStyleOptions {
  backgroundColor: string;
  clip?: boolean;
  alignment?: ReaderFrameAlignment;
  safeArea?: ReaderSafeAreaPolicy;
  headerBackground: string;
  headerTransparent?: boolean;
  headerBlurRadius?: number;
  headerBlurSaturation?: number;
  headerBlurBrightness?: number;
  headerBlurColor?: string;
  headerBottomDividerColor?: string;
  headerTopSafeInset?: number;
  headerBackdropOpacity?: number;
  headerPreserveBackdropPaint?: boolean;
  footerBackground: string;
  footerSolid?: boolean;
}

export function readerFrameStyle(options: ReaderFrameStyleOptions): ReaderFrameStyle {
  const transparent = options.headerTransparent === true;
  return new ReaderFrameStyle(options.backgroundColor, options.clip !== false,
    options.alignment ?? 'topStart', options.safeArea ?? 'none',
    new ReaderHeaderFrameStyle(
      transparent,
      options.headerBackground,
      options.headerBlurRadius ?? 0,
      options.headerBlurColor ?? '',
      options.headerBottomDividerColor ?? '',
      options.headerBlurSaturation ?? 1,
      options.headerBlurBrightness ?? 1,
      options.headerTopSafeInset ?? 0,
      options.headerBackdropOpacity ?? (transparent ? 0 : 1),
      options.headerPreserveBackdropPaint === true,
    ),
    new ReaderFooterFrameStyle(options.footerSolid === true, options.footerBackground));
}
