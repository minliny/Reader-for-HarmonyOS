import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../common/HarmonyCapabilityPolicy';

export type ReaderRootTitleBarActionKind = 'bookshelf' | 'discover' | 'none';
export type ReaderRootTitleBarActionHost = 'none' | 'nativeTitleBar' | 'floatingFallback';

export interface ReaderRootTitleBarActionOwnership {
  readonly action: ReaderRootTitleBarActionKind;
  readonly host: ReaderRootTitleBarActionHost;
}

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

/** Resolves authoritative ownership for primary native root actions and their content-layer fallback. */
export function resolveReaderRootTitleBarActionOwnership(
  input: ReaderRootTitleBarActionInput,
): ReaderRootTitleBarActionOwnership {
  if (!isReaderNativeChromeStyle(input.preferences)) return { action: 'none', host: 'none' };
  const action: ReaderRootTitleBarActionKind = input.route === 'discover' ? 'discover' :
    input.route === 'bookshelf' && input.bookshelfSearchMode === 'idle' ? 'bookshelf' : 'none';
  if (action === 'none') return { action: 'none', host: 'none' };
  const nativeEligible = input.foreground && !input.covered && !input.modalPresented &&
    isReaderRealtimeBlurEnabled(input.preferences) &&
    input.appScheme === input.systemScheme &&
    (input.appScheme === 'day' || input.appScheme === 'night') &&
    input.immersiveMaterialAvailable;
  return { action, host: nativeEligible ? 'nativeTitleBar' : 'floatingFallback' };
}

/** Root title-bar ownership is limited to the native, same-theme, quality path. */
export function readerRootTitleBarActionKind(input: ReaderRootTitleBarActionInput): ReaderRootTitleBarActionKind {
  const ownership = resolveReaderRootTitleBarActionOwnership(input);
  return ownership.host === 'nativeTitleBar' ? ownership.action : 'none';
}
