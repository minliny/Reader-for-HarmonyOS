import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { resolveReaderCustomSurfacePaint, type ReaderHarmonyCapabilities, type ReaderNavigationPreferences }
  from '../../common/HarmonyCapabilityPolicy';
import { readerNativeScrolledHeaderSolid, readerSurfaceLayerSpec } from '../surfaces/ReaderReadingPanelPaint';
export { readerNativeScrolledHeaderSolid } from '../surfaces/ReaderReadingPanelPaint';

/** Visual frame policy resolved by the feature that owns the route. The common
 * scaffold consumes only this object, so it never branches on page kinds. */
export type ReaderFrameAlignment = 'top' | 'topStart';
export type ReaderSafeAreaPolicy = 'none' | 'systemVertical' | 'systemCutoutAll';
export type ReaderFooterMode = 'floating' | 'floatingActionBar' | 'solid';

export function isReaderSolidFooterMode(mode: ReaderFooterMode | undefined): boolean {
  return mode === 'solid';
}

export function readerNativeScrolledHeaderTint(scheme: string): string {
  return readerSurfaceLayerSpec('chromeBar', scheme, 'frosted').fill;
}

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

  constructor(
    transparent: boolean,
    backgroundColor: string,
    blurRadius: number = 0,
    blurColor: string = '',
    bottomDividerColor: string = '',
    blurSaturation: number = 1,
    blurBrightness: number = 1,
    topSafeInset: number = 0,
  ) {
    this.transparent = transparent;
    this.clip = false;
    this.backgroundColor = transparent ? '#00000000' : backgroundColor;
    this.blurRadius = transparent ? 0 : blurRadius;
    this.blurSaturation = transparent ? 1 : blurSaturation;
    this.blurBrightness = transparent ? 1 : blurBrightness;
    this.blurColor = transparent ? '' : blurColor;
    this.bottomDividerColor = transparent ? '' : bottomDividerColor;
    this.topSafeInset = Math.max(0, topSafeInset);
  }
}

export function readerNativeHeaderFrameStyle(scheme: string, preferences: ReaderNavigationPreferences,
  scrolled: boolean, topSafeInset: number, capabilities: ReaderHarmonyCapabilities): ReaderHeaderFrameStyle {
  const frosted = resolveReaderCustomSurfacePaint('navigationBar', preferences, capabilities).frosted;
  const surface = readerSurfaceLayerSpec('chromeBar', scheme, frosted ? 'frosted' : 'solid');
  return new ReaderHeaderFrameStyle(!scrolled, surface.inactiveColor,
    surface.blurRadiusVp, frosted ? surface.fill : '', surface.outline,
    surface.blurSaturation, surface.blurBrightness, topSafeInset);
}

export class ReaderFooterFrameStyle {
  readonly mode: ReaderFooterMode;
  readonly solid: boolean;
  readonly clip: boolean;
  readonly backgroundColor: string;
  readonly topBorderColor: string;

  constructor(solid: boolean, backgroundColor: string, mode?: ReaderFooterMode, topBorderColor: string = '') {
    const resolvedMode: ReaderFooterMode = mode ?? (solid ? 'solid' : 'floating');
    this.mode = resolvedMode;
    this.solid = resolvedMode === 'solid';
    this.clip = this.solid;
    this.backgroundColor = this.solid ? backgroundColor : '#00000000';
    this.topBorderColor = this.solid ? topBorderColor : '';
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
  footerBackground: string;
  footerSolid?: boolean;
  footerMode?: ReaderFooterMode;
  footerTopBorderColor?: string;
}

export function readerFrameStyle(options: ReaderFrameStyleOptions): ReaderFrameStyle {
  const resolvedFooterMode: ReaderFooterMode = options.footerMode ?? (options.footerSolid === true ? 'solid' : 'floating');
  return new ReaderFrameStyle(options.backgroundColor, options.clip !== false,
    options.alignment ?? 'topStart', options.safeArea ?? 'none',
    new ReaderHeaderFrameStyle(
      options.headerTransparent === true,
      options.headerBackground,
      options.headerBlurRadius ?? 0,
      options.headerBlurColor ?? '',
      options.headerBottomDividerColor ?? '',
      options.headerBlurSaturation ?? 1,
      options.headerBlurBrightness ?? 1,
      options.headerTopSafeInset ?? 0,
    ),
    new ReaderFooterFrameStyle(
      resolvedFooterMode === 'solid',
      options.footerBackground,
      resolvedFooterMode,
      options.footerTopBorderColor ?? '',
    ));
}
