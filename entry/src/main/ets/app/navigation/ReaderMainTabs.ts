import { isReaderMainTabEnabled } from '../ReaderProductScope';

export interface MainTabDef {
  key: string;
  label: string;
}

const ALL_MAIN_TABS: MainTabDef[] = [
  { key: 'bookshelf', label: '书架' },
  { key: 'discover', label: '发现' },
  { key: 'settings', label: '设置' },
];

export const MAIN_TABS: MainTabDef[] = ALL_MAIN_TABS.filter(
  (tab: MainTabDef): boolean => isReaderMainTabEnabled(tab.key),
);

export function readerMainTabIconResource(key: string, active: boolean, scheme: string): string {
  const night = scheme === 'night';
  if (key === 'bookshelf') {
    return active ? (night ? 'bookshelf_library_active_theme_night' : 'bookshelf_library_active') :
      (night ? 'bookshelf_library_outline_theme_night' : 'bookshelf_library_outline');
  }
  if (key === 'discover') {
    return active ? (night ? 'bookshelf_compass_active_theme_night' : 'bookshelf_compass_active') :
      (night ? 'bookshelf_compass_outline_theme_night' : 'bookshelf_compass_outline');
  }
  return active ? (night ? 'bookshelf_settings_active_theme_night' : 'bookshelf_settings_active') :
    (night ? 'bookshelf_settings_outline_theme_night' : 'bookshelf_settings_outline');
}

export function readerNativeMainTabIconResource(key: string, active: boolean, scheme: string): string {
  const night = scheme === 'night';
  const suffix = active ? (night ? 'native_active_theme_night' : 'native_active') :
    (night ? 'native_outline_theme_night' : 'native_outline');
  if (key === 'bookshelf') return `bookshelf_library_${suffix}`;
  if (key === 'discover') return `bookshelf_compass_${suffix}`;
  return `bookshelf_settings_${suffix}`;
}

export function readerCustomTabIconResource(key: string, active: boolean, scheme: string, frosted: boolean): string {
  return frosted
    ? readerNativeMainTabIconResource(key, active, scheme)
    : readerMainTabIconResource(key, active, scheme);
}
