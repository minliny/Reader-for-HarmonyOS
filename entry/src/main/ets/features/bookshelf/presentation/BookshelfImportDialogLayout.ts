import {
  READER_DIALOG_CLOSE_HEADER_MIN_HEIGHT,
  READER_DIALOG_STACKED_ACTION_GAP,
  readerDialogActionHeight,
  readerDialogCloseHeaderMaxLines,
  readerDialogStacksActions,
  readerReadableFontScale,
} from '../../../ui/foundation/ReaderSurfaceResolvers';

export type BookshelfImportDialogPhase = 'fileSelection' | 'pickerOpening' | 'importing' | 'result';

export interface BookshelfImportDialogFrame {
  readonly padding: number;
  readonly headerLineHeight: number;
  readonly headerGap: number;
  readonly bodyActionsGap: number;
  readonly actionHeight: number;
  readonly border: number;
}

export interface BookshelfImportDialogLayoutInput {
  readonly phase: BookshelfImportDialogPhase;
  readonly fontScale: number;
  readonly viewportHeight: number;
  readonly itemCount?: number;
  readonly messageVisible?: boolean;
  readonly recoveryVisible?: boolean;
  readonly frame: BookshelfImportDialogFrame;
}

export interface BookshelfImportDialogLayout {
  readonly phase: BookshelfImportDialogPhase;
  readonly headerSlotHeight: number;
  readonly actionsSlotHeight: number;
  readonly phaseSlotHeight: number;
  readonly resultSummaryHeight: number;
  readonly messageSlotHeight: number;
  readonly recoverySlotHeight: number;
  readonly bodyGap: number;
  readonly bodySlotHeight: number;
  readonly bodyViewportHeight: number;
  readonly listMaxHeight: number;
  readonly outerHeight: number;
  readonly bodyScrollable: boolean;
  readonly closeSlotReserved: boolean;
  readonly actionsReserved: boolean;
}

export const BOOKSHELF_IMPORT_BODY_GAP = 12;
export const BOOKSHELF_IMPORT_RESULT_GAP = 12;
export const BOOKSHELF_IMPORT_MIN_PHASE_SLOT_HEIGHT = 200;
export const BOOKSHELF_IMPORT_MIN_RESULT_LIST_HEIGHT = 132;
export const BOOKSHELF_IMPORT_MESSAGE_SLOT_HEIGHT = 48;
export const BOOKSHELF_IMPORT_RECOVERY_SLOT_HEIGHT = 72;
export const BOOKSHELF_IMPORT_PENDING_PICKER_LABEL = '正在打开…';
export const BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL = '正在导入…';
const BOOKSHELF_IMPORT_SELECTION_ACTION_COUNT = 2;

function finitePositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Disabled action label for the transitional phases. The button keeps its
 * slot and height but never renders as an unlabeled blank control. */
export function bookshelfImportDialogPendingActionLabel(phase: BookshelfImportDialogPhase): string {
  if (phase === 'pickerOpening') return BOOKSHELF_IMPORT_PENDING_PICKER_LABEL;
  if (phase === 'importing') return BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL;
  return '';
}

/** Shows blockMessage only while selecting files so background shelf refreshes
 * cannot transiently inflate result/progress dialogs and shift buttons under a tap. */
export function resolveBookshelfImportVisibleMessage(
  phase: BookshelfImportDialogPhase,
  failureMessage: string,
  blockMessage: string,
): string {
  if (failureMessage !== '') return failureMessage;
  return phase === 'fileSelection' ? blockMessage : '';
}

function fileSelectionSlotHeight(scale: number): number {
  const subtitleLines = scale >= 1.3 ? 2 : 1;
  const badgeRows = scale >= 1.3 ? 2 : 1;
  const badgeHeight = Math.ceil(15 * scale) + 6 + 2;
  const content = 36 + 4 + 44 + 8 +
    (Math.ceil(19.5 * scale) + 2 + Math.ceil(16.5 * scale) * subtitleLines) +
    8 + (badgeRows * badgeHeight + (badgeRows - 1) * 6);
  return Math.ceil(content);
}

/** Every import phase shares one outer frame: the close slot and actions row
 * are always reserved, and all four phases share one fixed phase slot so
 * switching phases cannot resize the card. Message and recovery regions only
 * take space when they have content; when the card would exceed the viewport
 * the body budget is clamped and the body scrolls instead of overflowing. */
export function resolveBookshelfImportDialogLayout(input: BookshelfImportDialogLayoutInput): BookshelfImportDialogLayout {
  const phase = input.phase;
  const scale = readerReadableFontScale(input.fontScale);
  const frame = input.frame;
  const viewportHeight = finitePositive(input.viewportHeight, 800);
  // Reserve the full permitted heading so native wrapping cannot push actions out of the viewport.
  const headerSlotHeight = Math.max(READER_DIALOG_CLOSE_HEADER_MIN_HEIGHT,
    Math.ceil(frame.headerLineHeight * scale * readerDialogCloseHeaderMaxLines(scale)));
  const stackedActions = readerDialogStacksActions(false, scale, BOOKSHELF_IMPORT_SELECTION_ACTION_COUNT, 0);
  const actionHeight = readerDialogActionHeight(finitePositive(frame.actionHeight, 44), 20, scale, stackedActions);
  const extraActionHeight = stackedActions ? actionHeight + READER_DIALOG_STACKED_ACTION_GAP : 0;
  const actionsSlotHeight = actionHeight + extraActionHeight;
  const resultSummaryHeight = Math.ceil(21 * scale);
  const phaseSlotHeight = Math.max(
    BOOKSHELF_IMPORT_MIN_PHASE_SLOT_HEIGHT,
    fileSelectionSlotHeight(scale),
    resultSummaryHeight + BOOKSHELF_IMPORT_RESULT_GAP + BOOKSHELF_IMPORT_MIN_RESULT_LIST_HEIGHT,
  );
  const messageSlotHeight = input.messageVisible === true
    ? Math.ceil(BOOKSHELF_IMPORT_MESSAGE_SLOT_HEIGHT * scale) : 0;
  const recoverySlotHeight = input.recoveryVisible === true
    ? Math.ceil(BOOKSHELF_IMPORT_RECOVERY_SLOT_HEIGHT * scale) : 0;
  const noticeSections = (messageSlotHeight > 0 ? 1 : 0) + (recoverySlotHeight > 0 ? 1 : 0);
  const bodyGap = BOOKSHELF_IMPORT_BODY_GAP;
  const bodyGaps = noticeSections * bodyGap;
  const naturalBodyHeight = phaseSlotHeight + messageSlotHeight + recoverySlotHeight + bodyGaps;
  const chrome = 2 * frame.padding + frame.headerGap + headerSlotHeight +
    frame.bodyActionsGap + actionsSlotHeight + 2 * frame.border;
  const availableBodyHeight = Math.max(0, Math.floor(viewportHeight - chrome));
  const bodySlotHeight = Math.min(naturalBodyHeight, availableBodyHeight);
  const bodyViewportHeight = bodySlotHeight + (phase === 'fileSelection' ? 0 : extraActionHeight);
  const outerHeight = Math.min(viewportHeight, chrome + bodySlotHeight);
  const listMaxHeight = Math.max(0, phaseSlotHeight - resultSummaryHeight - BOOKSHELF_IMPORT_RESULT_GAP);
  return {
    phase,
    headerSlotHeight,
    actionsSlotHeight,
    phaseSlotHeight,
    resultSummaryHeight,
    messageSlotHeight,
    recoverySlotHeight,
    bodyGap,
    bodySlotHeight,
    bodyViewportHeight,
    listMaxHeight,
    outerHeight,
    bodyScrollable: naturalBodyHeight > bodyViewportHeight,
    closeSlotReserved: true,
    actionsReserved: true,
  };
}
