/** Monochrome action-sheet foregrounds. Resource recipes own their theme
 * paint, avoiding a runtime tint matrix. Multi-colour artwork and ordinary
 * navigation use other families. */
export type ReaderActionIconKind = 'check' | 'info' | 'folder' | 'trash' | 'pause' | 'play' |
  'close' | 'refresh' | 'download' | 'storage' | 'more' | 'source' | 'import' | 'settings';

export function readerActionIcon(kind: ReaderActionIconKind, scheme: string): Resource {
  const night = scheme === 'night';
  if (kind === 'check') return night ? $r('app.media.reader_action_check_theme_night') : $r('app.media.reader_action_check');
  if (kind === 'info') return night ? $r('app.media.reader_action_info_theme_night') : $r('app.media.reader_action_info');
  if (kind === 'folder') return night ? $r('app.media.reader_action_folder_theme_night') : $r('app.media.reader_action_folder');
  if (kind === 'trash') return night ? $r('app.media.reader_action_trash_theme_night') : $r('app.media.reader_action_trash');
  if (kind === 'pause') return night ? $r('app.media.reader_action_pause_theme_night') : $r('app.media.reader_action_pause');
  if (kind === 'play') return night ? $r('app.media.reader_action_play_theme_night') : $r('app.media.reader_action_play');
  if (kind === 'close') return night ? $r('app.media.reader_action_close_theme_night') : $r('app.media.reader_action_close');
  if (kind === 'refresh') return night ? $r('app.media.reader_action_refresh_theme_night') : $r('app.media.reader_action_refresh');
  if (kind === 'download') return night ? $r('app.media.reader_action_download_theme_night') : $r('app.media.reader_action_download');
  if (kind === 'storage') return night ? $r('app.media.reader_action_storage_theme_night') : $r('app.media.reader_action_storage');
  if (kind === 'more') return night ? $r('app.media.reader_action_more_theme_night') : $r('app.media.reader_action_more');
  if (kind === 'source') return night ? $r('app.media.reader_action_source_theme_night') : $r('app.media.reader_action_source');
  if (kind === 'settings') return night ? $r('app.media.reader_action_settings_theme_night') : $r('app.media.reader_action_settings');
  return night ? $r('app.media.reader_action_import_theme_night') : $r('app.media.reader_action_import');
}

/** Native sys.symbol mappings for common monochrome action icons (SymbolGlyph pilot). */
export function readerActionSymbol(kind: ReaderActionIconKind): Resource {
  switch (kind) {
    case 'check': return $r('sys.symbol.checkmark');
    case 'info': return $r('sys.symbol.info_circle');
    case 'folder': return $r('sys.symbol.folder');
    case 'trash': return $r('sys.symbol.trash');
    case 'pause': return $r('sys.symbol.pause_fill');
    case 'play': return $r('sys.symbol.play_fill');
    case 'close': return $r('sys.symbol.xmark');
    case 'refresh': return $r('sys.symbol.arrow_clockwise');
    case 'download': return $r('sys.symbol.download');
    case 'storage': return $r('sys.symbol.externaldrive');
    case 'more': return $r('sys.symbol.dot_grid_2x2');
    case 'source': return $r('sys.symbol.book_pages');
    case 'settings': return $r('sys.symbol.gearshape');
    case 'import': return $r('sys.symbol.square_and_arrow_down');
  }
}

export function readerPaperActionSymbol(kind: 'close' | 'trash' | 'download'): Resource {
  if (kind === 'trash') return $r('sys.symbol.trash');
  if (kind === 'download') return $r('sys.symbol.download');
  return $r('sys.symbol.xmark');
}

/** Control foregrounds for paper, field and transparent surfaces. */
export function readerPaperActionIcon(kind: 'close' | 'trash' | 'download', scheme: string): Resource {
  const night = scheme === 'night';
  if (kind === 'trash') return night ? $r('app.media.reader_control_trash_theme_night') : $r('app.media.reader_control_trash');
  if (kind === 'download') return night ? $r('app.media.reader_control_download_theme_night') : $r('app.media.reader_control_download');
  return night ? $r('app.media.reader_control_close_theme_night') : $r('app.media.reader_control_close');
}
