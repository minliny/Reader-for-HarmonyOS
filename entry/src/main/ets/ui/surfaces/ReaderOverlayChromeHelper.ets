import type { ReaderWindowChromeStyleSpec } from '../../common/ReaderOverlayChromePort';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { readerScrimmedOpaqueColor } from './ReaderScrimColor';

/**
 * Computes an overlay chrome style spec for padded-route modals so the OS status
 * bar matches the modal scrim while the bottom navigation bar remains transparent.
 */
export function readerUiScrimmedStatusChrome(scheme: string, scrimColor: ResourceColor): ReaderWindowChromeStyleSpec {
  const paper = readerScrimmedOpaqueColor(readerAppColor('app.window.background', scheme), scrimColor);
  const ink = readerScrimmedOpaqueColor(readerAppColor('app.window.foreground', scheme), scrimColor);
  return {
    underlayColor: paper,
    tone: scheme === 'night' ? 'light' : 'dark',
    contentColor: ink,
    paperThemeId: '',
    transparentSystemBars: true,
    navigationUnderlayColor: '#00000000',
    navigationContentColor: readerAppColor('app.window.foreground', scheme),
  };
}
