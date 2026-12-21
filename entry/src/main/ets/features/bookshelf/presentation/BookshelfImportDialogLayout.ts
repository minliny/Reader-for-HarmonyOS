import {
  READER_LOCAL_BOOK_FORMAT_ADMISSIONS,
  type ReaderLocalBookFormatAdmission,
} from '../../../app/ReaderLocalBookFormatAdmission';
import { BOOKSHELF_DROP_FILE_LIMIT, type LocalImportBatch } from '../../../common/LocalBookImportContracts';
import {
  READER_DIALOG_CLOSE_HEADER_MIN_HEIGHT,
  READER_DIALOG_STACKED_ACTION_GAP,
  readerDialogActionHeight,
  readerDialogCloseHeaderMaxLines,
  readerDialogStacksActions,
  readerReadableFontScale,
} from '../../../ui/foundation/ReaderSurfaceResolvers';

export type BookshelfImportDialogPhase = 'fileSelection' | 'pickerOpening' | 'importing' | 'result';
export type BookshelfImportProgressStage = 'picker' | 'preparing' | 'importing';

export interface BookshelfImportProgress {
  readonly stage: BookshelfImportProgressStage;
  readonly completed: number;
  readonly total: number;
}

export interface LocalImportFormatBadge {
  readonly label: string;
  readonly suffix: string;
  readonly supported: boolean;
}

export interface LocalImportBatchSummary {
  readonly created: number;
  readonly existing: number;
  readonly failed: number;
  readonly summaryText: string;
}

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
  readonly scrollWholeDialog: boolean;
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
export const BOOKSHELF_IMPORT_PENDING_PREPARING_LABEL = '正在准备…';
export const BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL = '正在导入…';
const BOOKSHELF_IMPORT_SELECTION_ACTION_COUNT = 2;

export function resolveLocalImportSupportedSuffixes(): string[] {
  const suffixes: string[] = [];
  for (let i = 0; i < READER_LOCAL_BOOK_FORMAT_ADMISSIONS.length; i += 1) {
    const entry: ReaderLocalBookFormatAdmission = READER_LOCAL_BOOK_FORMAT_ADMISSIONS[i];
    if (entry.state !== 'l0') continue;
    for (let j = 0; j < entry.suffixes.length; j += 1) {
      suffixes.push(entry.suffixes[j]);
    }
  }
  return suffixes;
}

export function resolveLocalImportFormatBadges(): LocalImportFormatBadge[] {
  return resolveLocalImportSupportedSuffixes().map((suffix: string): LocalImportFormatBadge => ({
    suffix,
    label: suffix.replace(/^\./, '').toUpperCase(),
    supported: true,
  }));
}

export function resolveLocalImportFormatHint(): string {
  const labels = resolveLocalImportFormatBadges().map((badge: LocalImportFormatBadge): string => badge.label);
  return `支持 ${labels.join(' / ')} · 每次最多 ${BOOKSHELF_DROP_FILE_LIMIT} 个`;
}

export function summarizeLocalImportBatch(batch: LocalImportBatch): LocalImportBatchSummary {
  if (batch.items.length === 0) {
    return {
      created: batch.imported,
      existing: 0,
      failed: batch.failed,
      summaryText: `新增 ${batch.imported} 本 · 已在书架 0 本 · 失败 ${batch.failed} 本`,
    };
  }
  let created = 0;
  let existing = 0;
  let failed = 0;
  for (let i = 0; i < batch.items.length; i += 1) {
    const item = batch.items[i];
    if (item.state === 'failed') failed += 1;
    else if (item.disposition === 'existing') existing += 1;
    else created += 1;
  }
  return {
    created,
    existing,
    failed,
    summaryText: `新增 ${created} 本 · 已在书架 ${existing} 本 · 失败 ${failed} 本`,
  };
}

export function formatBookshelfImportProgressMessage(
  phase: BookshelfImportDialogPhase,
  progress?: BookshelfImportProgress,
): string {
  if (phase === 'pickerOpening') return '正在打开文件选择器…';
  if (progress?.stage === 'preparing') {
    return progress.total > 0 ? `正在准备所选文件（共 ${progress.total} 个）…` : '正在准备所选文件…';
  }
  if (progress !== undefined && progress.total > 0) {
    const current = Math.max(0, Math.min(progress.total, progress.completed));
    return `正在导入书籍（${current}/${progress.total}）…`;
  }
  return '正在导入书籍…';
}

function finitePositive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Disabled action label for the transitional phases. The button keeps its
 * slot and height but never renders as an unlabeled blank control. */
export function bookshelfImportDialogPendingActionLabel(
  phase: BookshelfImportDialogPhase,
  stage?: BookshelfImportProgressStage,
): string {
  if (phase === 'pickerOpening') return BOOKSHELF_IMPORT_PENDING_PICKER_LABEL;
  if (phase === 'importing') {
    return stage === 'preparing' ? BOOKSHELF_IMPORT_PENDING_PREPARING_LABEL : BOOKSHELF_IMPORT_PENDING_IMPORT_LABEL;
  }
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
 * the body scrolls while it has room for a touch target. Below that budget
 * the existing dialog host scrolls the complete surface. */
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
  const scrollWholeDialog = availableBodyHeight < finitePositive(frame.actionHeight, 44);
  const bodySlotHeight = scrollWholeDialog ? naturalBodyHeight : Math.min(naturalBodyHeight, availableBodyHeight);
  const reclaimedActionHeight = phase === 'fileSelection' ? 0 : extraActionHeight;
  const bodyViewportHeight = bodySlotHeight + (scrollWholeDialog ? 0 : reclaimedActionHeight);
  const outerHeight = chrome + bodyViewportHeight - reclaimedActionHeight;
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
    bodyScrollable: !scrollWholeDialog && naturalBodyHeight > bodyViewportHeight,
    scrollWholeDialog,
    closeSlotReserved: true,
    actionsReserved: true,
  };
}
