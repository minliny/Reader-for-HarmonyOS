import type {
  ReadingControlIntent,
  ReadingControlSnapshot,
  ReadingSessionSnapshot,
  ReadingTurnMode,
} from './ReadingSessionContractsV2';

export interface ReadingControlProjectionInput {
  readonly visible: boolean;
  readonly bookTitle: string;
  readonly chapterTitle: string;
  readonly totalChapters: number;
  readonly session: Readonly<ReadingSessionSnapshot>;
  readonly fontSize: number;
  readonly brightness: number;
  readonly turnMode: ReadingTurnMode;
  readonly autoPageRunning: boolean;
  readonly ttsStatus: 'idle' | 'playing' | 'paused' | 'stopped';
  readonly themeId: string;
}

export function projectReadingControlSnapshot(
  input: ReadingControlProjectionInput,
): Readonly<ReadingControlSnapshot> {
  return {
    visible: input.visible,
    bookTitle: input.bookTitle,
    chapterTitle: input.chapterTitle,
    chapterIndex: input.session.currentChapterIndex,
    totalChapters: Math.max(0, input.totalChapters),
    pageIndex: input.session.currentPageIndex,
    totalPages: Math.max(0, input.session.totalPages),
    displayProgress: input.session.displayProgress,
    fontSize: input.fontSize,
    brightness: input.brightness,
    turnMode: input.turnMode,
    autoPageRunning: input.autoPageRunning,
    ttsStatus: input.ttsStatus,
    themeId: input.themeId,
  };
}

export interface ReadingControlActionHandlers {
  seekChapter(chapterIndex: number): void;
  setFontSize(fontSize: number): void;
  setTheme(themeId: string): void;
  setBrightness(brightness: number): void;
  setTurnMode(turnMode: ReadingTurnMode): void;
  toggleAutoPage(): void;
  toggleTts(): void;
  openDirectory(): void;
  openReplaceRules(): void;
  toggleBookmark(): void;
  dismiss(): void;
}

export function dispatchReadingControlIntent(
  intent: ReadingControlIntent,
  handlers: ReadingControlActionHandlers,
): void {
  switch (intent.kind) {
    case 'SeekChapter':
      handlers.seekChapter(intent.chapterIndex);
      break;
    case 'SetFontSize':
      handlers.setFontSize(intent.fontSize);
      break;
    case 'SetTheme':
      handlers.setTheme(intent.themeId);
      break;
    case 'SetBrightness':
      handlers.setBrightness(intent.brightness);
      break;
    case 'SetTurnMode':
      handlers.setTurnMode(intent.turnMode);
      break;
    case 'ToggleAutoPage':
      handlers.toggleAutoPage();
      break;
    case 'ToggleTts':
      handlers.toggleTts();
      break;
    case 'OpenDirectory':
      handlers.openDirectory();
      break;
    case 'OpenReplaceRules':
      handlers.openReplaceRules();
      break;
    case 'ToggleBookmark':
      handlers.toggleBookmark();
      break;
    case 'Dismiss':
      handlers.dismiss();
      break;
  }
}
