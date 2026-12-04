import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_HEADER_BAR_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { readerFrostedBarMaterial, readerNativeScrolledHeaderDivider, readerNativeScrolledHeaderMaterial,
  readerNativeScrolledHeaderSolid } from '../surfaces/ReaderSurfaceSpecs';
import { readerFrameStyle, type ReaderFrameAlignment, type ReaderSafeAreaPolicy, type ReaderFrameStyle } from './ReaderFrameStyle';
import { applyReaderPageChromeFooter, applyReaderStandardFloatingHeader, isReaderSolidFooterMode,
  type ReaderFooterMode, type ReaderPageGeometryInput } from './ReaderPageGeometry';

export { applyReaderPageChromeFooter, isReaderSolidFooterMode, type ReaderFooterMode };

export interface ReaderPageChromeStyleOptions {
  readonly appThemeScheme: string;
  readonly navigationPreferences: ReaderNavigationPreferences;
  readonly backgroundColor: string;
  readonly floatingHeader: boolean;
  readonly embeddedWide?: boolean;
  readonly scrolled?: boolean;
  readonly topSafeInset?: number;
  readonly edgeToEdgeNativeTop?: boolean;
  readonly headerBackground?: string;
  readonly headerTransparent?: boolean;
  readonly footerBackground?: string;
  readonly footerMode?: ReaderFooterMode;
  readonly alignment?: ReaderFrameAlignment;
  readonly safeAreaOverride?: ReaderSafeAreaPolicy;
}

export interface ReaderPageChromeHeaderGeometryOptions {
  readonly floatingHeader: boolean;
  readonly navigationPreferences: ReaderNavigationPreferences;
  readonly topSafeInset: number;
  readonly measuredHeaderHeight?: number;
  readonly fallbackFloatingHeight?: number;
  readonly fallbackNativeHeight?: number;
}

export function isReaderPageNativeChromeActive(floatingHeader: boolean,
  preferences: ReaderNavigationPreferences): boolean {
  return floatingHeader && isReaderNativeChromeStyle(preferences);
}

/**
 * Single shared resolver for secondary page frame paint & scroll-linked header blur/divider.
 * Keeps native edge-to-edge chrome and unified floating pill chrome mutually exclusive.
 */
export function resolveReaderPageChromeFrameStyle(options: ReaderPageChromeStyleOptions): ReaderFrameStyle {
  const embeddedWide = options.embeddedWide === true;
  const nativeChrome = isReaderPageNativeChromeActive(options.floatingHeader, options.navigationPreferences);
  const edgeToEdge = options.edgeToEdgeNativeTop ?? (nativeChrome && !embeddedWide);
  const safeArea: ReaderSafeAreaPolicy = options.safeAreaOverride ?? (edgeToEdge ? 'systemVertical' : 'none');
  const footerBackground = options.footerBackground ?? options.backgroundColor;
  const footerMode: ReaderFooterMode = options.footerMode ?? 'floating';
  const footerSolid = isReaderSolidFooterMode(footerMode);
  const footerTopBorderColor = readerAppColor('TOK_LINE', options.appThemeScheme);
  const topSafeInset = edgeToEdge ? Math.max(0, options.topSafeInset ?? 0) : 0;
  const alignment: ReaderFrameAlignment = options.alignment ?? 'topStart';

  if (nativeChrome) {
    if (!options.scrolled) {
      return readerFrameStyle({
        backgroundColor: options.backgroundColor,
        alignment,
        safeArea,
        headerTransparent: true,
        headerBackground: options.backgroundColor,
        headerTopSafeInset: topSafeInset,
        footerBackground,
        footerSolid,
        footerMode,
        footerTopBorderColor,
      });
    }
    const blur = isReaderRealtimeBlurEnabled(options.navigationPreferences);
    const veil = readerNativeScrolledHeaderMaterial(options.appThemeScheme);
    return readerFrameStyle({
      backgroundColor: options.backgroundColor,
      alignment,
      safeArea,
      headerTransparent: false,
      headerBackground: readerNativeScrolledHeaderSolid(options.appThemeScheme),
      headerBlurRadius: blur ? veil.radius : 0,
      headerBlurSaturation: blur ? (veil.saturation ?? 1) : 1,
      headerBlurBrightness: blur ? (veil.brightness ?? 1) : 1,
      headerBlurColor: blur ? `${veil.color}` : '',
      headerBottomDividerColor: readerNativeScrolledHeaderDivider(options.appThemeScheme),
      headerTopSafeInset: topSafeInset,
      footerBackground,
      footerSolid,
      footerMode,
      footerTopBorderColor,
    });
  }

  return readerFrameStyle({
    backgroundColor: options.backgroundColor,
    alignment,
    safeArea,
    headerTransparent: options.headerTransparent ?? options.floatingHeader,
    headerBackground: options.headerBackground ?? readerAppColor('TOK_SURFACE_SOLID', options.appThemeScheme),
    headerTopSafeInset: 0,
    footerBackground,
    footerSolid,
    footerMode,
    footerTopBorderColor,
  });
}

/**
 * Configures header placement and insets for both floating pill and edge-to-edge
 * native chrome so custom-scroll secondary pages never stack 8vp top gaps or
 * double horizontal insets in native chrome mode.
 */
export function applyReaderPageChromeHeader(input: ReaderPageGeometryInput,
  options: ReaderPageChromeHeaderGeometryOptions): void {
  const nativeChrome = isReaderPageNativeChromeActive(options.floatingHeader, options.navigationPreferences);
  if (nativeChrome) {
    const safeTop = Math.max(0, options.topSafeInset);
    const minimum = (options.fallbackNativeHeight ?? APP_HEADER_BAR_HEIGHT) + safeTop;
    input.headerTop = 0;
    input.headerInsetLeft = 0;
    input.headerInsetRight = 0;
    input.headerHeight = Math.max(minimum, options.measuredHeaderHeight ?? minimum);
    return;
  }
  const floatingFallback = options.fallbackFloatingHeight ?? APP_FLOATING_HEADER_BAR_HEIGHT;
  input.headerHeight = options.measuredHeaderHeight ?? floatingFallback;
  if (options.floatingHeader) {
    applyReaderStandardFloatingHeader(input);
  }
}

export function resolveReaderFrostedHeaderFallbackEffect(scheme: string): BackgroundEffectOptions {
  return readerFrostedBarMaterial(scheme);
}
