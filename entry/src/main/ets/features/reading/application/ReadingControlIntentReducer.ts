import { readerWidthClass, type ReaderWidthClass } from '../../../ui/foundation/ReaderWidthClass';
import type {
  ReadingControlFontOption,
  ReadingControlIntent,
  ReadingControlModuleId,
  ReadingControlOverlayState,
  ReadingControlSnapshot,
  ReadingSessionSnapshot,
  ReadingTurnMode,
} from './ReadingSessionContractsV2';

export const READING_CONTROL_MIN_FONT_SIZE = 12;
export const READING_CONTROL_MAX_FONT_SIZE = 40;
export const READING_CONTROL_MIN_LINE_HEIGHT = 1.2;
export const READING_CONTROL_MAX_LINE_HEIGHT = 2.8;
export const READING_CONTROL_MIN_BRIGHTNESS = 0.05;
export const READING_CONTROL_MAX_BRIGHTNESS = 1.0;
export const READING_CONTROL_MIN_AUTOPAGE_SECONDS = 1;
export const READING_CONTROL_MAX_AUTOPAGE_SECONDS = 60;
export const READING_CONTROL_MIN_TTS_RATE = 0.5;
export const READING_CONTROL_MAX_TTS_RATE = 2.0;

export const DEFAULT_CONTROL_FONT_OPTIONS: ReadonlyArray<ReadingControlFontOption> = [
  { id: 'system', displayName: '系统' },
  { id: 'serif', displayName: '宋体' },
  { id: 'sans', displayName: '黑体' },
  { id: 'kai', displayName: '楷体' },
  { id: 'fangSong', displayName: '仿宋' },
  { id: 'mono', displayName: '等宽' },
  { id: 'sourceHanSerif', displayName: '思源宋体' },
  { id: 'lxgwWenKai', displayName: '霞鹜文楷' },
];

export function clampControlNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function clampControlFontSize(fontSize: number): number {
  return Math.round(clampControlNumber(fontSize, READING_CONTROL_MIN_FONT_SIZE, READING_CONTROL_MAX_FONT_SIZE, 18));
}

export function clampControlLineHeight(lineHeight: number): number {
  const clamped = clampControlNumber(lineHeight, READING_CONTROL_MIN_LINE_HEIGHT, READING_CONTROL_MAX_LINE_HEIGHT, 1.76);
  return Math.round(clamped * 100) / 100;
}

export function clampControlBrightness(brightness: number): number {
  const clamped = clampControlNumber(brightness, READING_CONTROL_MIN_BRIGHTNESS, READING_CONTROL_MAX_BRIGHTNESS, 0.5);
  return Math.round(clamped * 100) / 100;
}

export function clampControlAutoPageSpeed(seconds: number): number {
  return Math.round(clampControlNumber(seconds, READING_CONTROL_MIN_AUTOPAGE_SECONDS, READING_CONTROL_MAX_AUTOPAGE_SECONDS, 8));
}

export function clampControlTtsRate(rate: number): number {
  const clamped = clampControlNumber(rate, READING_CONTROL_MIN_TTS_RATE, READING_CONTROL_MAX_TTS_RATE, 1.0);
  return Math.round(clamped * 20) / 20;
}

export interface ReadingControlProjectionInput {
  readonly visible: boolean;
  readonly bookTitle: string;
  readonly chapterTitle: string;
  readonly totalChapters: number;
  readonly session: Readonly<ReadingSessionSnapshot>;
  readonly fontSize: number;
  readonly lineHeight?: number;
  readonly activeFontId?: string;
  readonly fonts?: ReadonlyArray<ReadingControlFontOption>;
  readonly brightness: number;
  readonly brightnessAuto?: boolean;
  readonly turnMode: ReadingTurnMode;
  readonly autoPageRunning: boolean;
  readonly autoPageSpeedSeconds?: number;
  readonly ttsStatus: 'idle' | 'playing' | 'paused' | 'stopped';
  readonly ttsRate?: number;
  readonly ttsPrivacyAdmitted?: boolean;
  readonly ttsHideLockScreenTitle?: boolean;
  readonly themeId: string;
  readonly bookmarked?: boolean;
  readonly viewportWidth?: number;
  readonly activeModule?: ReadingControlModuleId;
}

export function projectReadingControlSnapshot(
  input: ReadingControlProjectionInput,
): Readonly<ReadingControlSnapshot> {
  return {
    visible: input.visible,
    bookTitle: input.bookTitle,
    chapterTitle: input.chapterTitle,
    chapterIndex: Math.max(0, input.session.currentChapterIndex),
    totalChapters: Math.max(0, input.totalChapters),
    pageIndex: Math.max(0, input.session.currentPageIndex),
    totalPages: Math.max(0, input.session.totalPages),
    displayProgress: clampControlNumber(input.session.displayProgress, 0, 1, 0),
    fontSize: clampControlFontSize(input.fontSize),
    lineHeight: clampControlLineHeight(input.lineHeight ?? 1.76),
    activeFontId: input.activeFontId !== undefined && input.activeFontId.length > 0 ? input.activeFontId : 'serif',
    fonts: input.fonts !== undefined && input.fonts.length > 0 ? input.fonts : DEFAULT_CONTROL_FONT_OPTIONS,
    brightness: clampControlBrightness(input.brightness),
    brightnessAuto: input.brightnessAuto === true,
    turnMode: input.turnMode,
    autoPageRunning: input.autoPageRunning,
    autoPageSpeedSeconds: clampControlAutoPageSpeed(input.autoPageSpeedSeconds ?? 8),
    ttsStatus: input.ttsStatus,
    ttsRate: clampControlTtsRate(input.ttsRate ?? 1.0),
    ttsPrivacyAdmitted: input.ttsPrivacyAdmitted ?? true,
    ttsHideLockScreenTitle: input.ttsHideLockScreenTitle === true,
    themeId: input.themeId,
    bookmarked: input.bookmarked === true,
    viewportWidth: Number.isFinite(input.viewportWidth) && (input.viewportWidth ?? 0) > 0
      ? (input.viewportWidth as number)
      : 390,
    activeModule: input.activeModule ?? 'home',
  };
}

export interface ReadingControlOverlayPresentation {
  readonly widthClass: ReaderWidthClass;
  readonly isWideLayout: boolean;
  readonly panelMaxWidthVp: number;
  readonly sheetMaxHeightVp: number;
  readonly fontGridColumns: number;
  readonly brightnessPercent: number;
  readonly progressPercent: number;
  readonly canPrevChapter: boolean;
  readonly canNextChapter: boolean;
  readonly canDecreaseFontSize: boolean;
  readonly canIncreaseFontSize: boolean;
  readonly canDecreaseLineHeight: boolean;
  readonly canIncreaseLineHeight: boolean;
  readonly ttsActive: boolean;
  readonly ttsRequiresPrivacyAdmission: boolean;
}

export function projectReadingControlPresentation(
  snapshot: ReadingControlOverlayState,
  observedViewportWidth?: number,
): ReadingControlOverlayPresentation {
  const effectiveWidth = Number.isFinite(observedViewportWidth) && (observedViewportWidth ?? 0) > 0
    ? (observedViewportWidth as number)
    : snapshot.viewportWidth;
  const widthClass = readerWidthClass(effectiveWidth);
  const isWideLayout = widthClass === 'expanded';
  const totalChapters = Math.max(0, snapshot.totalChapters);
  return {
    widthClass,
    isWideLayout,
    panelMaxWidthVp: isWideLayout ? 560 : 420,
    sheetMaxHeightVp: isWideLayout ? 460 : 380,
    fontGridColumns: isWideLayout ? 4 : 3,
    brightnessPercent: Math.round(clampControlBrightness(snapshot.brightness) * 100),
    progressPercent: Math.round(clampControlNumber(snapshot.displayProgress, 0, 1, 0) * 100),
    canPrevChapter: snapshot.chapterIndex > 0,
    canNextChapter: totalChapters > 0 && snapshot.chapterIndex < totalChapters - 1,
    canDecreaseFontSize: snapshot.fontSize > READING_CONTROL_MIN_FONT_SIZE,
    canIncreaseFontSize: snapshot.fontSize < READING_CONTROL_MAX_FONT_SIZE,
    canDecreaseLineHeight: snapshot.lineHeight > READING_CONTROL_MIN_LINE_HEIGHT,
    canIncreaseLineHeight: snapshot.lineHeight < READING_CONTROL_MAX_LINE_HEIGHT,
    ttsActive: snapshot.ttsStatus === 'playing' || snapshot.ttsStatus === 'paused',
    ttsRequiresPrivacyAdmission: !snapshot.ttsPrivacyAdmitted,
  };
}

/**
 * Preserves DEV-TTS-03 privacy admission gate: when TTS privacy has not been admitted yet,
 * tapping TTS playback emits `AdmitTtsPrivacy` instead of silently starting synthesis.
 */
export function resolveReadingControlTtsToggleIntent(
  snapshot: ReadingControlOverlayState,
): ReadingControlIntent {
  if (!snapshot.ttsPrivacyAdmitted) {
    return { kind: 'AdmitTtsPrivacy' };
  }
  return { kind: 'ToggleTts' };
}

export interface ReadingControlActionHandlers {
  seekChapter(chapterIndex: number): void;
  setFontSize(fontSize: number): void;
  setLineHeight?(lineHeight: number): void;
  setFont?(fontId: string): void;
  setTheme(themeId: string): void;
  setBrightness(brightness: number): void;
  setBrightnessAuto?(automatic: boolean): void;
  setTurnMode(turnMode: ReadingTurnMode): void;
  toggleAutoPage(): void;
  stopAutoPage?(): void;
  setAutoPageSpeed?(speedSeconds: number): void;
  toggleTts(): void;
  stopTts?(): void;
  stepTts?(direction: 'prev' | 'next'): void;
  setTtsRate?(rate: number): void;
  admitTtsPrivacy?(): void;
  setTtsHideLockScreenTitle?(hidden: boolean): void;
  isTtsPrivacyAdmitted?(): boolean;
  openDirectory(): void;
  openReplaceRules(): void;
  openSearch?(): void;
  toggleBookmark(): void;
  selectModule?(module: ReadingControlModuleId): void;
  dismiss(): void;
}

export function dispatchReadingControlIntent(
  intent: ReadingControlIntent,
  handlers: ReadingControlActionHandlers,
): void {
  switch (intent.kind) {
    case 'SeekChapter':
      handlers.seekChapter(Math.max(0, Math.round(intent.chapterIndex)));
      break;
    case 'SetFontSize':
      handlers.setFontSize(clampControlFontSize(intent.fontSize));
      break;
    case 'SetLineHeight':
      handlers.setLineHeight?.(clampControlLineHeight(intent.lineHeight));
      break;
    case 'SetFont':
      handlers.setFont?.(intent.fontId);
      break;
    case 'SetTheme':
      handlers.setTheme(intent.themeId);
      break;
    case 'SetBrightness':
      handlers.setBrightness(clampControlBrightness(intent.brightness));
      break;
    case 'SetBrightnessAuto':
      handlers.setBrightnessAuto?.(intent.automatic);
      break;
    case 'SetTurnMode':
      handlers.setTurnMode(intent.turnMode);
      break;
    case 'ToggleAutoPage':
      handlers.toggleAutoPage();
      break;
    case 'StopAutoPage':
      handlers.stopAutoPage?.();
      break;
    case 'SetAutoPageSpeed':
      handlers.setAutoPageSpeed?.(clampControlAutoPageSpeed(intent.speedSeconds));
      break;
    case 'ToggleTts':
      if (handlers.isTtsPrivacyAdmitted !== undefined && !handlers.isTtsPrivacyAdmitted()) {
        handlers.admitTtsPrivacy?.();
      } else {
        handlers.toggleTts();
      }
      break;
    case 'StopTts':
      handlers.stopTts?.();
      break;
    case 'StepTts':
      handlers.stepTts?.(intent.direction);
      break;
    case 'SetTtsRate':
      handlers.setTtsRate?.(clampControlTtsRate(intent.rate));
      break;
    case 'AdmitTtsPrivacy':
      handlers.admitTtsPrivacy?.();
      break;
    case 'SetTtsHideLockScreenTitle':
      handlers.setTtsHideLockScreenTitle?.(intent.hidden);
      break;
    case 'OpenDirectory':
      handlers.openDirectory();
      break;
    case 'OpenReplaceRules':
      handlers.openReplaceRules();
      break;
    case 'OpenSearch':
      handlers.openSearch?.();
      break;
    case 'ToggleBookmark':
      handlers.toggleBookmark();
      break;
    case 'SelectModule':
      handlers.selectModule?.(intent.module);
      break;
    case 'Dismiss':
      handlers.dismiss();
      break;
  }
}
