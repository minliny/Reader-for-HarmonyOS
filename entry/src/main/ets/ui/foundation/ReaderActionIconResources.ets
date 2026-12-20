import { readerMoreSymbolKind, type ReaderUiSymbolKind } from './ReaderUiSymbolCatalog';

/** Single platform-resource translation for the closed semantic icon
 * vocabulary. Every value is an API 26 sys.symbol verified before compile.
 * The classic `more` name is intercepted by ReaderSymbolIcon and rendered
 * through the one documented three-dot SVG fallback; native `more` stays a
 * real SymbolGlyph. */
export function readerUiSymbol(kind: ReaderUiSymbolKind): Resource {
  switch (kind) {
    case 'back': return $r('sys.symbol.chevron_backward');
    case 'close': return $r('sys.symbol.xmark');
    case 'closeCircle': return $r('sys.symbol.xmark_circle_fill');
    case 'refresh': return $r('sys.symbol.arrow_clockwise');
    case 'search': return $r('sys.symbol.magnifyingglass');
    case 'check': return $r('sys.symbol.checkmark');
    case 'error': return $r('sys.symbol.exclamationmark_circle_fill');
    case 'info': return $r('sys.symbol.info_circle');
    case 'plus': return $r('sys.symbol.plus');
    case 'minus': return $r('sys.symbol.minus');
    case 'brightness': return $r('sys.symbol.brightness');
    case 'folder': return $r('sys.symbol.folder');
    case 'trash': return $r('sys.symbol.trash');
    case 'pause': return $r('sys.symbol.pause_fill');
    case 'play': return $r('sys.symbol.play_fill');
    case 'stop': return $r('sys.symbol.square_fill');
    case 'download': return $r('sys.symbol.download');
    case 'storage': return $r('sys.symbol.externaldrive');
    case 'source': return $r('sys.symbol.book_pages');
    case 'settings': return $r('sys.symbol.gearshape');
    case 'more': return $r('sys.symbol.more');
    case 'moreNative': return $r('sys.symbol.dot_grid_2x2');
    case 'filter': return $r('sys.symbol.funnel');
    case 'grid': return $r('sys.symbol.square_grid_2x2');
    case 'list': return $r('sys.symbol.list_bullet');
    case 'bookmark': return $r('sys.symbol.bookmark');
    case 'bookmarkFill': return $r('sys.symbol.bookmark_fill');
    case 'headphones': return $r('sys.symbol.headphones');
    case 'waveform': return $r('sys.symbol.waveform');
    case 'palette': return $r('sys.symbol.paintpalette');
    case 'autoPage': return $r('sys.symbol.scroll_vertical');
    case 'replace': return $r('sys.symbol.character_arrow_2_circlepath');
    case 'chevronLeft': return $r('sys.symbol.chevron_left');
    case 'chevronRight': return $r('sys.symbol.chevron_right');
    case 'chevronDown': return $r('sys.symbol.chevron_down');
    case 'chevronUp': return $r('sys.symbol.chevron_up');
    case 'switchHorizontal': return $r('sys.symbol.arrow_left_arrow_right');
    case 'clock': return $r('sys.symbol.clock');
    case 'timer': return $r('sys.symbol.timer');
    case 'sourceStack': return $r('sys.symbol.square_stack_3d');
    case 'lock': return $r('sys.symbol.lock');
    case 'edit': return $r('sys.symbol.square_and_pencil');
    case 'sync': return $r('sys.symbol.icloud');
    case 'onlineEngine': return $r('sys.symbol.icloud_badge_arrow_2_circlepath');
    case 'import': return $r('sys.symbol.square_and_arrow_down');
    case 'directory': return $r('sys.symbol.list_bullet');
    case 'bookshelf': return $r('sys.symbol.book_pages');
    case 'bookshelfAdd': return $r('sys.symbol.bookshelf_badge_plus');
    case 'bookshelfAdded': return $r('sys.symbol.bookshelf_badge_checkmark_fill');
    case 'apply': return $r('sys.symbol.checkmark');
    case 'share': return $r('sys.symbol.share');
    case 'copy': return $r('sys.symbol.doc_text_on_doc_text');
    case 'link': return $r('sys.symbol.link');
    case 'picture': return $r('sys.symbol.picture');
    case 'pictureDamage': return $r('sys.symbol.picture_damage');
  }
}

export function readerMoreSymbol(systemNative: boolean): Resource {
  return readerUiSymbol(readerMoreSymbolKind(systemNative));
}
