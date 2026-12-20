/** Closed semantic icon vocabulary for every shipping Reader UI action.
 * Platform resource names stay in ReaderActionIconResources.ets so this
 * catalogue remains importable by host tests without ArkUI globals. */
export type ReaderUiSymbolKind =
  'back' | 'close' | 'closeCircle' | 'refresh' | 'search' | 'check' | 'error' | 'info' | 'plus' | 'minus' |
  'brightness' | 'folder' | 'trash' |
  'pause' | 'play' | 'stop' | 'download' | 'storage' | 'source' | 'settings' | 'more' | 'moreNative' |
  'filter' | 'grid' | 'list' | 'bookmark' | 'bookmarkFill' | 'headphones' | 'waveform' | 'palette' |
  'autoPage' | 'replace' | 'chevronLeft' | 'chevronRight' | 'chevronDown' | 'chevronUp' |
  'switchHorizontal' | 'clock' | 'timer' | 'sourceStack' | 'lock' | 'edit' | 'sync' | 'onlineEngine' |
  'import' | 'directory' | 'bookshelf' | 'bookshelfAdd' | 'bookshelfAdded' | 'apply' | 'share' | 'copy' | 'link' |
  'picture' | 'pictureDamage';

export const READER_UI_SYMBOL_KINDS: readonly ReaderUiSymbolKind[] = [
  'back', 'close', 'closeCircle', 'refresh', 'search', 'check', 'error', 'info', 'plus', 'minus',
  'brightness', 'folder', 'trash',
  'pause', 'play', 'stop', 'download', 'storage', 'source', 'settings', 'more', 'moreNative',
  'filter', 'grid', 'list', 'bookmark', 'bookmarkFill', 'headphones', 'waveform', 'palette',
  'autoPage', 'replace', 'chevronLeft', 'chevronRight', 'chevronDown', 'chevronUp',
  'switchHorizontal', 'clock', 'timer', 'sourceStack', 'lock', 'edit', 'sync', 'onlineEngine',
  'import', 'directory', 'bookshelf', 'bookshelfAdd', 'bookshelfAdded', 'apply', 'share', 'copy', 'link',
  'picture', 'pictureDamage',
];

/** Closed rendering contract for one icon node. `classicMore` owns the
 * documented no-circle three-dot substitution; every other consumer uses the
 * native symbol resource unchanged. */
export type ReaderSymbolPresentation = 'system' | 'classicMore';

/** Exact sys.symbol table names verified against the API 26 SDK.
 * `more` is the classic action name; its renderer substitutes the one
 * documented 24x24 three-dot SVG because the SDK has no plain no-circle
 * three-dot glyph (`sys.symbol.more` itself is a four-shape grid).
 * `dot_grid_2x2` is the native four-dot grid used by system-native chrome. */
export function readerUiSymbolName(kind: ReaderUiSymbolKind): string {
  switch (kind) {
    case 'back': return 'chevron_backward';
    case 'close': return 'xmark';
    case 'closeCircle': return 'xmark_circle_fill';
    case 'refresh': return 'arrow_clockwise';
    case 'search': return 'magnifyingglass';
    case 'check': return 'checkmark';
    case 'error': return 'exclamationmark_circle_fill';
    case 'info': return 'info_circle';
    case 'plus': return 'plus';
    case 'minus': return 'minus';
    case 'brightness': return 'brightness';
    case 'folder': return 'folder';
    case 'trash': return 'trash';
    case 'pause': return 'pause_fill';
    case 'play': return 'play_fill';
    case 'stop': return 'square_fill';
    case 'download': return 'download';
    case 'storage': return 'externaldrive';
    case 'source': return 'book_pages';
    case 'settings': return 'gearshape';
    case 'more': return 'more';
    case 'moreNative': return 'dot_grid_2x2';
    case 'filter': return 'funnel';
    case 'grid': return 'square_grid_2x2';
    case 'list': return 'list_bullet';
    case 'bookmark': return 'bookmark';
    case 'bookmarkFill': return 'bookmark_fill';
    case 'headphones': return 'headphones';
    case 'waveform': return 'waveform';
    case 'palette': return 'paintpalette';
    case 'autoPage': return 'scroll_vertical';
    case 'replace': return 'character_arrow_2_circlepath';
    case 'chevronLeft': return 'chevron_left';
    case 'chevronRight': return 'chevron_right';
    case 'chevronDown': return 'chevron_down';
    case 'chevronUp': return 'chevron_up';
    case 'switchHorizontal': return 'arrow_left_arrow_right';
    case 'clock': return 'clock';
    case 'timer': return 'timer';
    case 'sourceStack': return 'square_stack_3d';
    case 'lock': return 'lock';
    case 'edit': return 'square_and_pencil';
    case 'sync': return 'icloud';
    case 'onlineEngine': return 'icloud_badge_arrow_2_circlepath';
    case 'import': return 'square_and_arrow_down';
    case 'directory': return 'list_bullet';
    case 'bookshelf': return 'book_pages';
    case 'bookshelfAdd': return 'bookshelf_badge_plus';
    case 'bookshelfAdded': return 'bookshelf_badge_checkmark_fill';
    case 'apply': return 'checkmark';
    case 'share': return 'share';
    case 'copy': return 'doc_text_on_doc_text';
    case 'link': return 'link';
    case 'picture': return 'picture';
    case 'pictureDamage': return 'picture_damage';
  }
}

/** The only allowed appearance split: classic uses three dots, native uses
 * the Huawei four-dot grid. */
export function readerMoreSymbolKind(systemNative: boolean): ReaderUiSymbolKind {
  return systemNative ? 'moreNative' : 'more';
}

export function readerMorePresentation(systemNative: boolean): ReaderSymbolPresentation {
  return systemNative ? 'system' : 'classicMore';
}

export function readerMoreSymbolName(systemNative: boolean): string {
  return readerUiSymbolName(readerMoreSymbolKind(systemNative));
}
