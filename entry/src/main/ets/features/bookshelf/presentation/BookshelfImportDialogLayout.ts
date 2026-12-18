export type BookshelfImportDialogPhase = 'fileSelection' | 'pickerOpening' | 'importing' | 'result';

export interface BookshelfImportDialogFrame {
  readonly padding: number;
  readonly headerGap: number;
  readonly bodyActionsGap: number;
  readonly actionHeight: number;
  readonly border: number;
}

export interface BookshelfImportDialogLayoutInput {
  readonly phase: BookshelfImportDialogPhase;
  readonly fontScale: number;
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
  readonly listMaxHeight: number;
  readonly outerHeight: number;
  readonly closeSlotReserved: boolean;
  readonly actionsReserved: boolean;
}

export const BOOKSHELF_IMPORT_BODY_GAP = 12;
export const BOOKSHELF_IMPORT_RESULT_GAP = 12;
export const BOOKSHELF_IMPORT_HEADER_SLOT_HEIGHT = 44;
export const BOOKSHELF_IMPORT_MIN_PHASE_SLOT_HEIGHT = 200;
export const BOOKSHELF_IMPORT_MIN_RESULT_LIST_HEIGHT = 132;
export const BOOKSHELF_IMPORT_MESSAGE_SLOT_HEIGHT = 48;
export const BOOKSHELF_IMPORT_RECOVERY_SLOT_HEIGHT = 72;

function readableScale(fontScale: number): number {
  return Number.isFinite(fontScale) && fontScale > 0 ? Math.max(1, fontScale) : 1;
}

export function bookshelfImportDialogActionSlotHeight(actionHeight: number, fontScale: number): number {
  const scale = readableScale(fontScale);
  const base = Number.isFinite(actionHeight) && actionHeight > 0 ? actionHeight : 44;
  return Math.ceil(base + 20 * Math.max(0, scale - 1));
}

function fileSelectionSlotHeight(scale: number): number {
  const content = 36 + 44 + 8 +
    (Math.ceil(19.5 * scale) + 2 + Math.ceil(16.5 * scale)) +
    8 + (Math.ceil(15 * scale) + 6);
  return Math.ceil(content);
}

/** Every import phase shares one outer frame: the close slot and actions row
 * are always reserved, and phase, message and recovery regions keep fixed
 * budgets so selecting files or finishing an import cannot resize the card. */
export function resolveBookshelfImportDialogLayout(input: BookshelfImportDialogLayoutInput): BookshelfImportDialogLayout {
  const phase = input.phase;
  const scale = readableScale(input.fontScale);
  const frame = input.frame;
  const headerSlotHeight = BOOKSHELF_IMPORT_HEADER_SLOT_HEIGHT;
  const actionsSlotHeight = bookshelfImportDialogActionSlotHeight(frame.actionHeight, scale);
  const resultSummaryHeight = Math.ceil(21 * scale);
  const phaseSlotHeight = Math.max(
    BOOKSHELF_IMPORT_MIN_PHASE_SLOT_HEIGHT,
    fileSelectionSlotHeight(scale),
    resultSummaryHeight + BOOKSHELF_IMPORT_RESULT_GAP + BOOKSHELF_IMPORT_MIN_RESULT_LIST_HEIGHT,
  );
  const listMaxHeight = Math.max(0, phaseSlotHeight - resultSummaryHeight - BOOKSHELF_IMPORT_RESULT_GAP);
  const messageSlotHeight = Math.ceil(BOOKSHELF_IMPORT_MESSAGE_SLOT_HEIGHT * scale);
  const recoverySlotHeight = Math.ceil(BOOKSHELF_IMPORT_RECOVERY_SLOT_HEIGHT * scale);
  const bodySlotHeight = phaseSlotHeight + messageSlotHeight + recoverySlotHeight + 2 * BOOKSHELF_IMPORT_BODY_GAP;
  const outerHeight = 2 * frame.padding + frame.headerGap + headerSlotHeight + bodySlotHeight +
    frame.bodyActionsGap + actionsSlotHeight + 2 * frame.border;
  return {
    phase,
    headerSlotHeight,
    actionsSlotHeight,
    phaseSlotHeight,
    resultSummaryHeight,
    messageSlotHeight,
    recoverySlotHeight,
    bodyGap: BOOKSHELF_IMPORT_BODY_GAP,
    bodySlotHeight,
    listMaxHeight,
    outerHeight,
    closeSlotReserved: true,
    actionsReserved: true,
  };
}

export function resolveBookshelfImportDialogPhaseLayout(
  input: BookshelfImportDialogLayoutInput,
): BookshelfImportDialogLayout {
  return resolveBookshelfImportDialogLayout(input);
}
