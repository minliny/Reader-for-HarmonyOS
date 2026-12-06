import type { LocalReadingAnchor, LocalReadingLayout } from '../../../common/reading/LocalReadingFlowTypes';

export interface ReadingBookTarget {
  readonly sourceId: string;
  readonly bookId: string;
  readonly initialChapterIndex?: number;
  readonly initialAnchor?: LocalReadingAnchor;
  readonly title?: string;
  readonly author?: string;
}

export type ReadingSessionPhase = 'idle' | 'loading' | 'ready' | 'error' | 'disposing' | 'disposed';

export type ReadingProgressSettlement =
  | {
      readonly kind: 'committed';
      readonly operationId: string;
      readonly progressRevision?: string;
      readonly anchor: LocalReadingAnchor;
      readonly replayed: boolean;
      readonly settledAt: number;
    }
  | {
      readonly kind: 'superseded';
      readonly operationId: string;
      readonly replacedByOperationId: string;
      readonly settledAt: number;
    }
  | {
      readonly kind: 'unknown';
      readonly operationId: string;
      readonly anchor: LocalReadingAnchor;
      readonly reason: string;
      readonly settledAt: number;
    };

export interface ReadingSessionError {
  readonly code: string;
  readonly message: string;
  readonly recoverable: boolean;
}

export interface ChapterPaginationPage {
  readonly pageIndex: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly chapterProgress: number;
}

export interface ChapterPaginationResult {
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
  readonly content: string;
  readonly pages: ReadonlyArray<ChapterPaginationPage>;
  readonly totalPages: number;
}

export type TurnTrigger = 'gesture' | 'tap' | 'autopage' | 'shortcut' | 'scroll' | 'tts';

export interface TurnPresentationEvent {
  readonly turnOperationId: string;
  readonly chapterIndex: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly anchor: LocalReadingAnchor;
  readonly layout: LocalReadingLayout;
  readonly chapterTitle?: string;
  readonly trigger: TurnTrigger;
}

export type TurnCancelReason = 'gestureCancel' | 'superseded' | 'sessionDisposed';

/** Direction 1: implemented by `ReadingSessionCoordinator` for stage events & adjacent-chapter requests. */
export interface TurnStageHostSink {
  onNativeFramePresented(event: TurnPresentationEvent): void;
  onTurnCancelled(turnOperationId: string, reason: TurnCancelReason): void;
  requestAdjacentChapter(direction: 'prev' | 'next'): Promise<ChapterPaginationResult | undefined>;
}

export type ReadingTurnMode = 'bookTurn' | 'flat' | 'continuous' | 'none';

/** Direction 2: unified stage control surface distinguishing paged vs continuous scroll turns. */
export interface ReadingTurnStage {
  setMode(mode: ReadingTurnMode): void;
  bindChapterPages(chapterIndex: number, pagination: ChapterPaginationResult, initialPageIndex: number): void;
  stepPagedNext?(trigger: 'tap' | 'autopage' | 'shortcut'): string;
  stepPagedPrevious?(trigger: 'tap' | 'shortcut'): string;
  scrollByViewport?(direction: 'next' | 'prev', trigger: 'tap' | 'autopage' | 'shortcut'): string;
  retireAndRelease(): Promise<void>;
}

export interface ReadingSessionSnapshot {
  readonly phase: ReadingSessionPhase;
  readonly target?: ReadingBookTarget;
  readonly currentChapterIndex: number;
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly activeAnchor?: LocalReadingAnchor;
  readonly progressRevision?: string;
  readonly lastSettlement?: ReadingProgressSettlement;
  readonly error?: ReadingSessionError;
  readonly displayProgress: number;
}

export type ReadingControlModuleId = 'home' | 'appearance' | 'tts' | 'autoPage' | 'settings';

export interface ReadingControlFontOption {
  readonly id: string;
  readonly displayName: string;
  readonly familyName?: string;
}

export interface ReadingControlSnapshot {
  readonly visible: boolean;
  readonly bookTitle: string;
  readonly chapterTitle: string;
  readonly chapterIndex: number;
  readonly totalChapters: number;
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly displayProgress: number;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly activeFontId: string;
  readonly fonts: ReadonlyArray<ReadingControlFontOption>;
  readonly brightness: number;
  readonly brightnessAuto: boolean;
  readonly turnMode: ReadingTurnMode;
  readonly autoPageRunning: boolean;
  readonly autoPageSpeedSeconds: number;
  readonly ttsStatus: 'idle' | 'playing' | 'paused' | 'stopped';
  readonly ttsRate: number;
  readonly ttsPrivacyAdmitted: boolean;
  readonly ttsHideLockScreenTitle: boolean;
  readonly themeId: string;
  readonly bookmarked: boolean;
  readonly viewportWidth: number;
  readonly activeModule: ReadingControlModuleId;
}

export type ReadingControlOverlayState = Readonly<ReadingControlSnapshot>;

export type ReadingControlIntent =
  | { readonly kind: 'SeekChapter'; readonly chapterIndex: number }
  | { readonly kind: 'SetFontSize'; readonly fontSize: number }
  | { readonly kind: 'SetLineHeight'; readonly lineHeight: number }
  | { readonly kind: 'SetFont'; readonly fontId: string }
  | { readonly kind: 'SetTheme'; readonly themeId: string }
  | { readonly kind: 'SetBrightness'; readonly brightness: number }
  | { readonly kind: 'SetBrightnessAuto'; readonly automatic: boolean }
  | { readonly kind: 'SetTurnMode'; readonly turnMode: ReadingTurnMode }
  | { readonly kind: 'ToggleAutoPage' }
  | { readonly kind: 'StopAutoPage' }
  | { readonly kind: 'SetAutoPageSpeed'; readonly speedSeconds: number }
  | { readonly kind: 'ToggleTts' }
  | { readonly kind: 'StopTts' }
  | { readonly kind: 'StepTts'; readonly direction: 'prev' | 'next' }
  | { readonly kind: 'SetTtsRate'; readonly rate: number }
  | { readonly kind: 'AdmitTtsPrivacy' }
  | { readonly kind: 'SetTtsHideLockScreenTitle'; readonly hidden: boolean }
  | { readonly kind: 'OpenDirectory' }
  | { readonly kind: 'OpenReplaceRules' }
  | { readonly kind: 'OpenSearch' }
  | { readonly kind: 'ToggleBookmark' }
  | { readonly kind: 'SelectModule'; readonly module: ReadingControlModuleId }
  | { readonly kind: 'Dismiss' };
