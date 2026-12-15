import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { APP_HEADER_BAR_HEIGHT } from '../../ui/foundation/ReaderHeaderMetrics';
import type { ReaderRoute } from './ReaderNavigation';

export type ReaderRouteHeaderMode = 'nativeEdge' | 'floatingPill' | 'immersive';

export interface ReaderRouteChromePolicyInput {
  readonly route: ReaderRoute;
  readonly navigationAppearance: ReaderNavigationPreferences;
  readonly statusBarTopInset: number;
  readonly expandedLayout: boolean;
  readonly embeddedWide: boolean;
  readonly mangaOwnsEdges: boolean;
  readonly readerSessionActive: boolean;
  readonly directoryReturnTarget: 'detail' | 'readerControl';
}

export interface ReaderRouteChromeDecision {
  readonly ownsEdgeTop: boolean;
  readonly indexTopSafeInset: number;
  readonly nestedStackExtendsEdges: boolean;
  readonly headerMode: ReaderRouteHeaderMode;
  readonly headerTopSafeInset: number;
  readonly overlaySafeTop: number;
  readonly messageSafeTop: number;
}

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

const SECONDARY_DESTINATIONS: ReadonlySet<string> = new Set<string>([
  'detail', 'directory', 'bookshelfMultiSelect', 'bookshelfManagement', 'bookshelfSettings',
  'rulesManagement', 'sync', 'downloads', 'source', 'sourceTools',
  'settings-general', 'settings-backup', 'settings-webdav-config', 'settings-about', 'settings-licenses', 'settings-license',
]);

export function readerSecondaryChromeRoute(route: string, extendsToWindowEdges: boolean): boolean {
  return extendsToWindowEdges && SECONDARY_DESTINATIONS.has(route);
}

function isStandardChromeRoute(route: ReaderRoute, expandedLayout: boolean): boolean {
  if (route === 'settings') return !expandedLayout;
  return route === 'bookshelf' || route === 'discover' || SECONDARY_DESTINATIONS.has(route);
}

/**
 * Single source of truth for route safe-top allocation, header chrome mode,
 * nested stack edge extension, overlay safe-top, and recovery banner offset.
 */
export function resolveReaderRouteChromePolicy(input: ReaderRouteChromePolicyInput): ReaderRouteChromeDecision {
  const safeTop = finiteNonNegative(input.statusBarTopInset);
  const nativeStyle = isReaderNativeChromeStyle(input.navigationAppearance);

  // The destination still paints after its book/session has been retired.
  const detailRoute = input.route === 'detail' ||
    (input.route === 'directory' && input.directoryReturnTarget === 'detail');
  const readerOwnsEdges = !detailRoute && (input.mangaOwnsEdges ||
    (input.readerSessionActive && (input.route === 'reading' || input.route === 'directory')));

  if (readerOwnsEdges || input.route === 'reading') {
    return {
      ownsEdgeTop: readerOwnsEdges,
      indexTopSafeInset: readerOwnsEdges ? 0 : safeTop,
      nestedStackExtendsEdges: !input.embeddedWide,
      headerMode: 'immersive',
      headerTopSafeInset: 0,
      overlaySafeTop: readerOwnsEdges ? 0 : safeTop,
      messageSafeTop: readerOwnsEdges ? safeTop : 0,
    };
  }

  if (input.route === 'detail' || input.route === 'directory') {
    const ownsEdgeTop = detailRoute && !input.embeddedWide;
    const headerMode: ReaderRouteHeaderMode = nativeStyle ? 'nativeEdge' : 'floatingPill';
    return {
      ownsEdgeTop,
      indexTopSafeInset: ownsEdgeTop || input.embeddedWide ? 0 : safeTop,
      nestedStackExtendsEdges: !input.embeddedWide,
      headerMode,
      headerTopSafeInset: ownsEdgeTop ? safeTop : 0,
      overlaySafeTop: ownsEdgeTop ? 0 : safeTop,
      messageSafeTop: ownsEdgeTop ? safeTop : 0,
    };
  }

  const ownsSecondarySafeTop = !input.embeddedWide &&
    (SECONDARY_DESTINATIONS.has(input.route) || (input.route === 'settings' && !input.expandedLayout));
  if (ownsSecondarySafeTop) {
    return {
      ownsEdgeTop: true,
      indexTopSafeInset: 0,
      nestedStackExtendsEdges: true,
      headerMode: nativeStyle ? 'nativeEdge' : 'floatingPill',
      headerTopSafeInset: safeTop,
      overlaySafeTop: safeTop,
      messageSafeTop: nativeStyle ? APP_HEADER_BAR_HEIGHT : 0,
    };
  }

  if (!input.embeddedWide && isStandardChromeRoute(input.route, input.expandedLayout) && nativeStyle) {
    return {
      ownsEdgeTop: true,
      indexTopSafeInset: 0,
      nestedStackExtendsEdges: true,
      headerMode: 'nativeEdge',
      headerTopSafeInset: safeTop,
      overlaySafeTop: safeTop,
      messageSafeTop: APP_HEADER_BAR_HEIGHT,
    };
  }

  // Explicitly account for standalone full-screen overlay ('search') and classic
  // floating-pill routes so every ReaderRoute member has an intentional policy.
  if (input.route === 'search') {
    return {
      ownsEdgeTop: false,
      indexTopSafeInset: input.embeddedWide ? 0 : safeTop,
      nestedStackExtendsEdges: !input.embeddedWide,
      headerMode: 'floatingPill',
      headerTopSafeInset: 0,
      overlaySafeTop: safeTop,
      messageSafeTop: 0,
    };
  }

  return {
    ownsEdgeTop: false,
    indexTopSafeInset: input.embeddedWide ? 0 : safeTop,
    nestedStackExtendsEdges: !input.embeddedWide,
    headerMode: 'floatingPill',
    headerTopSafeInset: 0,
    overlaySafeTop: safeTop,
    messageSafeTop: 0,
  };
}
