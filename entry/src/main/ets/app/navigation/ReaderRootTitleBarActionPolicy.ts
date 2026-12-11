import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../common/HarmonyCapabilityPolicy';

export type ReaderRootTitleBarActionKind = 'bookshelf' | 'discover' | 'none';

export interface ReaderRootTitleBarActionInput {
  readonly route: string;
  readonly bookshelfSearchMode: string;
  readonly preferences: ReaderNavigationPreferences;
  readonly appScheme: string;
  readonly systemScheme: string;
  readonly immersiveMaterialAvailable: boolean;
  readonly foreground: boolean;
  readonly covered: boolean;
  readonly modalPresented: boolean;
}

/** Root title-bar ownership is limited to the native, same-theme, quality path. */
export function readerRootTitleBarActionKind(input: ReaderRootTitleBarActionInput): ReaderRootTitleBarActionKind {
  if (!input.foreground || input.covered || input.modalPresented) return 'none';
  if (!isReaderNativeChromeStyle(input.preferences) || !isReaderRealtimeBlurEnabled(input.preferences)) return 'none';
  if (input.appScheme !== input.systemScheme ||
    (input.appScheme !== 'day' && input.appScheme !== 'night')) return 'none';
  if (!input.immersiveMaterialAvailable) return 'none';
  if (input.route === 'discover') return 'discover';
  if (input.route === 'bookshelf' && input.bookshelfSearchMode === 'idle') return 'bookshelf';
  return 'none';
}
