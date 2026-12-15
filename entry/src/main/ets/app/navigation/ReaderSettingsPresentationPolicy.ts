import type { ReaderRoute } from './ReaderNavigation';

export interface ReaderSettingsPresentationPlan {
  lane: ReaderRoute;
  primaryFooter: boolean;
  reserveSharedFooter: boolean;
  settingsRoot?: ReaderRoute;
}

export function readerSettingsPresentationPlan(route: ReaderRoute, settingsOwned: boolean, wide: boolean,
  settingsHome: boolean, bottomMode: boolean): ReaderSettingsPresentationPlan {
  return {
    lane: wide && settingsOwned ? 'settings' : route,
    primaryFooter: bottomMode && (route === 'bookshelf' || route === 'discover' || (wide ? settingsOwned : route === 'settings' && settingsHome)),
    reserveSharedFooter: wide && settingsOwned && bottomMode,
    settingsRoot: settingsOwned ? 'settings' : undefined,
  };
}

export function readerRootPrimaryFooterVisible(
  rootFooterRoute: ReaderRoute,
  route: ReaderRoute,
  bookshelfSearchMode: 'idle' | 'input' | 'results',
  wide: boolean,
  settingsHome: boolean,
  bottomMode: boolean,
): boolean {
  const plan = readerSettingsPresentationPlan(rootFooterRoute, rootFooterRoute === 'settings', wide, settingsHome, bottomMode);
  if (!plan.primaryFooter) return false;
  if (rootFooterRoute === 'bookshelf') {
    return bookshelfSearchMode === 'idle' && route !== 'search';
  }
  return true;
}

export function readerRebaseSettingsViewport(previousWide: boolean, wide: boolean, settingsOwned: boolean): boolean {
  return settingsOwned && previousWide !== wide;
}
