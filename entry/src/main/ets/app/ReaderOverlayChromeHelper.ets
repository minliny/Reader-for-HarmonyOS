import { ReaderWindowChromeStyle } from './ReaderWindowCoordinator';
import { readerAppColor } from '../ui/foundation/ReaderThemeRegistry';
import { readerScrimmedOpaqueColor } from '../ui/surfaces/ReaderScrimColor';

/**
 * Computes an overlay chrome style for padded-route modals so the OS status bar
 * matches the modal scrim while the bottom navigation bar remains transparent.
 */
export function readerAppScrimmedStatusChrome(scheme: string, scrimColor: ResourceColor): ReaderWindowChromeStyle {
  const paper = readerScrimmedOpaqueColor(readerAppColor('app.window.background', scheme), scrimColor);
  const ink = readerScrimmedOpaqueColor(readerAppColor('app.window.foreground', scheme), scrimColor);
  const style = new ReaderWindowChromeStyle(paper, scheme === 'night' ? 'light' : 'dark', ink, '', true);
  style.navigationUnderlayColor = '#00000000';
  style.navigationContentColor = readerAppColor('app.window.foreground', scheme);
  return style;
}
