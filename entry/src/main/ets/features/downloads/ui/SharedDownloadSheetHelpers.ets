import {
  isReaderRealtimeBlurEnabled, resolveReaderModalScrimSpec, type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { ReaderWindowChromeStyle } from '../../../app/ReaderWindowCoordinator';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerActionIcon, readerActionSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerScrimmedOpaqueColor } from '../../../ui/surfaces/ReaderScrimColor';
import { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { resolveDrawerSpec, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { SharedDownloadExpectedChapter } from '../application/SharedDownloadCoordinator';
import {
  sharedDownloadCustomRangeProof, type SharedDownloadRangeDraft, openSharedDownloadRangeDraft,
} from '../application/SharedDownloadRangeDraft';
import {
  type DownloadBookView, type DownloadChapterView, type DownloadStorageSummary, canCleanDownloadStorage,
  formatDownloadStorageBytes, type DownloadStoragePolicyView, type SharedDownloadFilters,
} from '../presentation/SharedDownloadProjection';
import type {
  SharedDownloadUiAction, SharedDownloadUiBookTarget, SharedDownloadUiIntent,
} from '../presentation/SharedDownloadUiContract';
import {
  sharedDownloadChapterIsRunning, sharedDownloadChapterProof, sharedDownloadChapterUnit,
  sharedDownloadCurrentChapter, type DownloadChoice, type SharedDownloadFilterField, type SharedDownloadFrameView,
} from './SharedDownloadBookList';
import { downloadVisualColor, DOWNLOAD_VISUAL } from './SharedDownloadVisualSpec';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { ReaderEditableTarget } from '../../../ui/layout/ReaderEditableTarget';

export function computeDownloadActionBooks(
  view: SharedDownloadSheetsView,
  actionBookKeys: string[],
): DownloadBookView[] {
  if (!view.frame.mount.managing() || view.frame.mount.detailKey().length > 0) {
    return view.input.books().filter((book: DownloadBookView): boolean => actionBookKeys.includes(book.key));
  }
  const books = view.books.visibleSelectedBooks().filter((book: DownloadBookView): boolean => actionBookKeys.includes(book.key));
  return books.length === actionBookKeys.length ? books : [];
}

export function computeDownloadActionChapterRows(
  book: DownloadBookView,
  proofs: SharedDownloadExpectedChapter[],
): DownloadChapterView[] {
  const expected = new Map<number, string>();
  proofs.forEach((chapter: SharedDownloadExpectedChapter): void => {
    if (chapter.chapterId.length > 0) expected.set(chapter.chapterIndex, chapter.chapterId);
  });
  return book.chapters.filter((chapter: DownloadChapterView): boolean => chapter.navigable &&
    (proofs.length === 0 || expected.get(chapter.index) === chapter.chapterId));
}

export function computeDownloadActionAvailable(
  action: SharedDownloadUiAction,
  books: DownloadBookView[],
  proofs: SharedDownloadExpectedChapter[],
): boolean {
  return books.some((book: DownloadBookView): boolean => {
    if (book.sourceId === 'local' || book.projectionStatus !== 'ready') return false;
    const chapters = computeDownloadActionChapterRows(book, proofs);
    if (proofs.length > 0 && chapters.length !== proofs.length) return false;
    if (action === 'download') return chapters.some((chapter: DownloadChapterView): boolean => !chapter.localComplete && chapter.queueState !== 'unknown');
    if (action === 'pause') return chapters.some((chapter: DownloadChapterView): boolean => sharedDownloadChapterIsRunning(chapter));
    if (action === 'cancel') return chapters.some((chapter: DownloadChapterView): boolean => sharedDownloadChapterIsRunning(chapter) || chapter.queueState === 'paused' || chapter.queueState === 'failed');
    return chapters.some((chapter: DownloadChapterView): boolean => chapter.localComplete || (chapter.cachedBytes ?? 0) > 0);
  });
}

export function computeDownloadRemovalActionBooks(
  view: SharedDownloadSheetsView,
  actionBookKeys: string[],
  action: 'cancel' | 'deleteLocal',
): DownloadBookView[] {
  const books = computeDownloadActionBooks(view, actionBookKeys)
    .filter((book: DownloadBookView): boolean => book.sourceId !== 'local');
  if (!view.frame.mount.managing() || view.frame.mount.detailKey().length > 0) return books;
  return books.filter((book: DownloadBookView): boolean => computeDownloadActionAvailable(action, [book], []));
}

export function buildDownloadOperationsActions(
  view: SharedDownloadSheetsView,
  paint: SharedDownloadSheetsPaint,
): ReaderMenuActionView[] {
  const books = computeDownloadActionBooks(view, paint.actionBookKeys);
  const proofs = paint.actionChapters;
  const deletion = books.some((book: DownloadBookView): boolean => book.sourceId !== 'local') ? [
    new ReaderMenuActionView('deleteLocal', '删除本地内容', computeDownloadActionAvailable('deleteLocal', books, proofs),
      readerActionIcon('trash', view.frame.scheme()), '删除本地内容', '', '', '', 'danger', false, false,
      readerActionSymbol('trash')),
  ] : [];
  if (view.modal.sheet() === 'book-actions') {
    if (view.frame.mount.managing() && view.frame.mount.detailKey().length === 0) {
      return [
        new ReaderMenuActionView('cancel', '取消下载任务', computeDownloadActionAvailable('cancel', books, proofs),
          readerActionIcon('close', view.frame.scheme()), '取消下载任务', '', '', '', 'default', false, false,
          readerActionSymbol('close')),
        ...deletion,
      ];
    }
    const complete = books.length > 0 && books.every((book: DownloadBookView): boolean => book.projectionStatus === 'ready' &&
      book.totalChapters !== undefined && book.totalChapters > 0 && book.downloadedChapters === book.totalChapters &&
      book.chapters.filter((chapter: DownloadChapterView): boolean => chapter.navigable).length === book.totalChapters &&
      book.chapters.filter((chapter: DownloadChapterView): boolean => chapter.navigable).every((chapter: DownloadChapterView): boolean => chapter.localComplete));
    const cancel = !complete && computeDownloadActionAvailable('cancel', books, proofs);
    const resumeOrDownload = !complete && computeDownloadActionAvailable('download', books, proofs);
    const actions: ReaderMenuActionView[] = [];
    if (complete) {
      actions.push(new ReaderMenuActionView('download', '已下载', false,
        readerActionIcon('check', view.frame.scheme()), '已下载', '', '', '', 'default', false, false,
        readerActionSymbol('check')));
    } else {
      if (books.length === 1 && books[0].statusAction === 'pause' && computeDownloadActionAvailable('pause', books, proofs)) {
        actions.push(new ReaderMenuActionView('pause', '暂停', true,
          readerActionIcon('pause', view.frame.scheme()), '暂停', '', '', '', 'default', false, false,
          readerActionSymbol('pause')));
      } else if (resumeOrDownload) {
        const actionLabel = books.length === 1 && books[0].statusAction === 'resume' ? '继续下载' :
          books.length === 1 && books[0].statusAction === 'retry' ? '重试下载' : '选择章节下载';
        actions.push(new ReaderMenuActionView('download', actionLabel, true,
          readerActionIcon('download', view.frame.scheme()), actionLabel, '', '', '', 'default', false, false,
          readerActionSymbol('download')));
      }
      if (cancel) {
        actions.push(new ReaderMenuActionView('cancel', '取消下载任务', true,
          readerActionIcon('close', view.frame.scheme()), '取消下载任务', '', '', '', 'default', false, false,
          readerActionSymbol('close')));
      }
    }
    return actions.concat(deletion);
  }
  // Chapter actions retain their established download/pause/cancel entries.
  const running = books.some((book: DownloadBookView): boolean =>
    computeDownloadActionChapterRows(book, proofs).some((chapter: DownloadChapterView): boolean => sharedDownloadChapterIsRunning(chapter)));
  return [
    new ReaderMenuActionView(running ? 'pause' : 'download', running ? '暂停' : '下载',
      computeDownloadActionAvailable(running ? 'pause' : 'download', books, proofs),
      readerActionIcon(running ? 'pause' : 'download', view.frame.scheme()), running ? '暂停' : '下载', '', '', '',
      'default', false, false, readerActionSymbol(running ? 'pause' : 'download')),
    new ReaderMenuActionView('cancel', '取消下载任务', computeDownloadActionAvailable('cancel', books, proofs),
      readerActionIcon('close', view.frame.scheme()), '取消下载任务', '', '', '', 'default', false, false,
      readerActionSymbol('close')),
    ...deletion,
  ];
}

export function buildDownloadConfirmationTitle(
  view: SharedDownloadSheetsView,
  paint: SharedDownloadSheetsPaint,
): string {
  if (view.modal.confirmation() === 'cleanup') return '清理临时缓存？';
  const books = computeDownloadRemovalActionBooks(
    view,
    paint.actionBookKeys,
    view.modal.confirmation() === 'cancel' ? 'cancel' : 'deleteLocal',
  );
  const label = view.modal.confirmation() === 'cancel' ? '取消任务' : '删除内容';
  if (paint.actionChapters.length > 0) {
    return `确认${label} · ${paint.actionChapters.length}${sharedDownloadChapterUnit(books[0])}？`;
  }
  const title = view.modal.confirmation() === 'cancel' ? '取消下载任务？' : '删除本地内容？';
  return `${title}（${books.length}本书）`;
}

export function buildDownloadConfirmationCopy(
  view: SharedDownloadSheetsView,
  paint: SharedDownloadSheetsPaint,
): string {
  if (view.modal.confirmation() === 'cleanup') {
    return `将清理 ${formatDownloadStorageBytes(view.input.storageSummary().cleanableBytes)} 的临时缓存。保留下载、正在阅读和下载的内容不受影响，书架与阅读记录保留。`;
  }
  if (paint.actionChapters.length > 0) {
    return view.modal.confirmation() === 'cancel' ? '仅取消所选章节的剩余下载，已下载内容保留。' :
      '仅删除所选章节的本地内容，并取消这些章节的剩余下载。书架和阅读记录保留。';
  }
  return view.modal.confirmation() === 'cancel' ? '已下载的内容会保留，可以继续阅读。' :
    '删除所选书籍的本地内容，之后阅读需要重新获取。书架与阅读记录保留。';
}

export function buildDownloadStorageCleanLabel(
  busy: boolean,
  summary: DownloadStorageSummary,
): string {
  if (busy) return '正在清理临时缓存…';
  if (formatDownloadStorageBytes(summary.cleanableBytes).length === 0) return '清理临时缓存';
  return canCleanDownloadStorage(summary) ?
    `清理临时缓存 · ${formatDownloadStorageBytes(summary.cleanableBytes)}` : '暂无可清理的临时缓存';
}

export function buildDownloadSheetTitle(
  view: SharedDownloadSheetsView,
  paint: SharedDownloadSheetsPaint,
): string {
  if (view.modal.sheet() === 'filter') return '筛选';
  if (view.modal.sheet() === 'sort') return '排序';
  if (view.modal.sheet() === 'settings') return '存储管理';
  if (view.modal.sheet() === 'range') return '下载范围';
  const books = computeDownloadActionBooks(view, paint.actionBookKeys);
  return view.modal.sheet() === 'chapter-actions' ?
    `章节操作 · 已选 ${paint.actionChapters.length}${sharedDownloadChapterUnit(books[0])}` :
    books.length === 1 ? books[0].title : `书籍操作 · 已选 ${books.length} 本`;
}

export function buildDownloadRangeBookOptions(books: DownloadBookView[]): DownloadChoice[] {
  const titleCounts = new Map<string, number>();
  for (const book of books) titleCounts.set(book.title, (titleCounts.get(book.title) ?? 0) + 1);
  const reserved = new Set<string>(books.map((book: DownloadBookView): string => book.title));
  // Freeze labels for this opening so a live list reorder or removal never
  // turns a previously displayed option into another book.
  return books.map((book: DownloadBookView): DownloadChoice => {
    if (titleCounts.get(book.title) === 1) return { id: book.key, label: book.title };
    const base = `${book.title} · ${book.sourceLabel.trim() || '同名书籍'}`;
    let label = base;
    let ordinal = 2;
    while (reserved.has(label)) {
      label = `${base} (${ordinal})`;
      ordinal += 1;
    }
    reserved.add(label);
    return { id: book.key, label };
  });
}

export function computeDownloadRangeHintMessage(
  draft: SharedDownloadRangeDraft,
  book: DownloadBookView | undefined,
): string {
  if (draft.choice === 'forward') {
    if (book !== undefined && sharedDownloadCurrentChapter(book) === undefined) {
      return '当前尚未开始阅读本书，请选择「全部章节」或「选择章节范围」';
    }
    return '';
  }
  if (draft.choice !== 'custom' || draft.catalogChanged) return '';
  if (book?.projectionStatus === 'ready' && (draft.catalog === undefined || draft.catalog.length === 0)) {
    return '本书暂无可下载章节';
  }
  if (draft.catalog === undefined || draft.catalog.length === 0) return '';
  const unit = sharedDownloadChapterUnit(book) || '章';
  return `有效范围：第 1 ~ ${draft.catalog.length} ${unit}`;
}

export function computeDownloadRangeValidationError(draft: SharedDownloadRangeDraft): string {
  const catalog = draft.catalog;
  if (draft.choice !== 'custom' || draft.catalogChanged || catalog === undefined || catalog.length === 0) return '';
  if (draft.start.length === 0 && draft.end.length === 0) return '';
  if (draft.start.length === 0 || draft.end.length === 0) return '请填写完整的起止序号';
  const start = Number(draft.start);
  const end = Number(draft.end);
  if (!Number.isInteger(start) || !Number.isInteger(end)) return '请输入有效整数序号';
  if (start < 1 || end > catalog.length) return `序号须在 1 ~ ${catalog.length} 之间`;
  if (end < start) return '结束序号不能小于起始序号';
  return '';
}

export function computeDownloadRangeTargets(
  books: DownloadBookView[],
  draft: SharedDownloadRangeDraft,
): SharedDownloadUiBookTarget[] | undefined {
  const targets: SharedDownloadUiBookTarget[] = [];
  for (const book of books) {
    if (draft.choice === 'all') {
      targets.push({ sourceId: book.sourceId, bookId: book.bookId });
      continue;
    }
    if (book.key !== draft.bookKey) continue;
    let proof: SharedDownloadExpectedChapter[] | undefined;
    if (draft.choice === 'forward') {
      const current = sharedDownloadCurrentChapter(book)?.index;
      proof = book.chapters.filter((chapter: DownloadChapterView): boolean =>
        chapter.navigable && current !== undefined && chapter.index >= current)
        .map((chapter: DownloadChapterView): SharedDownloadExpectedChapter => sharedDownloadChapterProof(chapter));
    } else {
      proof = sharedDownloadCustomRangeProof(draft, book);
      if (proof === undefined) return undefined;
    }
    targets.push({
      sourceId: book.sourceId,
      bookId: book.bookId,
      chapterIndices: proof.map((chapter: SharedDownloadExpectedChapter): number => chapter.chapterIndex),
      expectedChapters: proof,
    });
  }
  return targets;
}

export function downloadStorageLimitChoices(capacityBytes: number | undefined): number[] {
  if (capacityBytes === undefined) return [];
  const current = capacityBytes / (1024 * 1024);
  const choices = [512, 1024, 2048, 4096];
  if (!choices.includes(current)) choices.push(current);
  return choices;
}

export function downloadStorageLimitLabels(capacityBytes: number | undefined): string[] {
  const labels = downloadStorageLimitChoices(capacityBytes)
    .map((limit: number): string => formatDownloadStorageBytes(limit * 1024 * 1024));
  const last = labels.length - 1;
  if (last >= 0 && labels.indexOf(labels[last]) !== last) labels[last] += '（当前）';
  return labels;
}

export function downloadStorageDayChoices(expiryDays: number | undefined): number[] {
  if (expiryDays === undefined) return [];
  const choices = [3, 7, 14, 30];
  if (!choices.includes(expiryDays)) choices.push(expiryDays);
  return choices;
}

export function downloadStorageDayLabels(expiryDays: number | undefined): string[] {
  return downloadStorageDayChoices(expiryDays).map((days: number): string => `${days} 天`);
}

export function buildDownloadOverlayWindowChrome(
  view: SharedDownloadSheetsView,
  isOperationsSheet: boolean,
  operationsSheetUsesNativeMaterial: boolean,
  sheetScrimColor: string,
): ReaderWindowChromeStyle {
  const scheme = view.frame.scheme();
  const hasSheet = view.modal.sheet().length > 0;
  const sheetVisible = hasSheet && (!isOperationsSheet || view.modal.confirmation().length === 0);
  const scrim = resolveReaderModalScrimSpec(view.input.appearancePreferences(), scheme,
    hasSheet ? sheetScrimColor : downloadVisualColor('scrim', scheme),
    hasSheet && operationsSheetUsesNativeMaterial).scrimColor;
  const pageInk = downloadVisualColor('ink', scheme);
  const statusPaper = readerScrimmedOpaqueColor(downloadVisualColor('paper', scheme), scrim);
  const statusInk = readerScrimmedOpaqueColor(pageInk, scrim);
  let navigationPaper = statusPaper;
  let navigationInk = statusInk;
  if (sheetVisible) {
    const drawer = resolveDrawerSpec('reader-action-sheet');
    const sheetSpec = resolveSheetSpec('download-sheet');
    const operationsRole = isReaderRealtimeBlurEnabled(view.input.appearancePreferences()) ? drawer.surfaceRole : 'TOK_SURFACE_SOLID';
    const editingRole = isReaderRealtimeBlurEnabled(view.input.appearancePreferences()) ? sheetSpec.hostBackgroundRole : 'TOK_SURFACE_SOLID';
    navigationPaper = readerAppColor(isOperationsSheet ? operationsRole : editingRole, scheme);
    navigationInk = isOperationsSheet ? readerAppColor(drawer.inkRole, scheme) : pageInk;
  }
  const style = new ReaderWindowChromeStyle(statusPaper, scheme === 'night' ? 'light' : 'dark', statusInk, '', true);
  style.navigationUnderlayColor = sheetVisible ? '#00000000' : navigationPaper;
  style.navigationContentColor = navigationInk;
  return style;
}

export interface SharedDownloadSheetFacts {
  readonly appForeground: () => boolean;
  readonly appearancePreferences: () => ReaderNavigationPreferences;
  readonly batchRecovery: () => ReaderRecoveryView;
  readonly books: () => DownloadBookView[];
  readonly covered: () => boolean;
  readonly loading: () => boolean;
  readonly reduceMotion: () => boolean;
  readonly systemScheme: () => string;
  readonly storagePolicy: () => DownloadStoragePolicyView | undefined;
  readonly storagePolicyBusy: () => boolean;
  readonly storageSummary: () => DownloadStorageSummary;
  readonly storageCleanupBusy: () => boolean;
}

export interface SharedDownloadModal {
  readonly sheet: () => string;
  readonly confirmation: () => string;
}

/** Native BuilderParam callbacks close over the mounted lexical page. */
export interface SharedDownloadSheetSlots {
  readonly operationsHeader: (opening: number) => void;
  readonly operationsBody: (opening: number) => void;
  readonly editingSheetContent: (opening: number) => void;
  readonly storageCleanupIcon: () => void;
  readonly confirmationSurface: (opening: number, width: number, height: number) => void;
  readonly confirmationBody: (opening: number, viewportHeight: number) => void;
}

export interface SharedDownloadSheetBooks {
  readonly detail: () => DownloadBookView | undefined;
  readonly visibleSelectedBooks: () => DownloadBookView[];
  readonly retireSearchInput: () => void;
  readonly retireEmptyBookSelection: () => void;
  readonly deferSelectionCloseAfterRemoval: () => void;
  readonly sourceChoices: () => DownloadChoice[];
  readonly sortChoices: () => DownloadChoice[];
  readonly stateChoices: () => DownloadChoice[];
}

export interface SharedDownloadSheetChapters {
  readonly selectedCount: () => number;
  readonly invalidateReadingHandoff: () => void;
  readonly selectionProofs: () => SharedDownloadExpectedChapter[];
}

export interface SharedDownloadSheetsView {
  readonly frame: SharedDownloadFrameView;
  readonly input: SharedDownloadSheetFacts;
  readonly books: SharedDownloadSheetBooks;
  readonly chapters: SharedDownloadSheetChapters;
  readonly modal: SharedDownloadModal;
  readonly sheetSlots: SharedDownloadSheetSlots;
  readonly setSheet: (kind: string) => void;
  readonly setConfirmation: (kind: string) => void;
  readonly filters: () => SharedDownloadFilters;
  readonly setFilter: (field: SharedDownloadFilterField, value: string) => void;
  readonly measurementGeneration: () => number;
  readonly onRefreshBatchRecovery: (generation: number) => void;
  readonly onIntent: (intent: SharedDownloadUiIntent) => void;
}

@Observed
export class SharedDownloadSheetsPaint {
  @Track filterSourceOptions: DownloadChoice[] = [];
  @Track actionBookKeys: string[] = [];
  @Track actionChapters: SharedDownloadExpectedChapter[] = [];
  @Track rangeDraft: SharedDownloadRangeDraft = openSharedDownloadRangeDraft();
  @Track rangeBookOptions: DownloadChoice[] = [];
  @Track sheetTitleMeasuredHeight: number = DOWNLOAD_VISUAL.sheetTitleHeight;
  @Track operationsHeaderMeasuredHeight: number = 0;
  @Track dialogActionsMeasuredHeight: number = DOWNLOAD_VISUAL.buttonHeight;
  @Track sheetFooterMeasuredHeight: number = DOWNLOAD_VISUAL.buttonHeight + DOWNLOAD_VISUAL.sheetFooterTop + DOWNLOAD_VISUAL.sheetFooterBottom + DOWNLOAD_VISUAL.borderWidth;
  @Track sheetExitPending: boolean = false;
  @Track sheetOpeningGeneration: number = 0;
  @Track confirmationGeneration: number = 0;
}

/** Narrow host contract implemented by SharedDownloadSheetsOwner for extracted sheet views. */
export interface SharedDownloadSheetHost {
  readonly view: SharedDownloadSheetsView;
  readonly paint: () => SharedDownloadSheetsPaint;
  readonly rangeStartController: TextInputController;
  readonly rangeEndController: TextInputController;
  readonly rangeStartTarget: ReaderEditableTarget;
  readonly rangeEndTarget: ReaderEditableTarget;
  modalBlocking(): boolean;
  sheetOpeningIsCurrent(opening: number): boolean;
  confirmationIsCurrent(opening: number, generation: number): boolean;
  operationsActions(): ReaderMenuActionView[];
  performOperationsAction(id: string, ownerGeneration: number, opening: number): void;
  sourceFilterLabel(): string;
  limitLabels(): string[];
  dayLabels(): string[];
  limitIndex(): number;
  daysIndex(): number;
  changeStoragePolicy(opening: number, kind: 'capacity' | 'expiry', value: string): void;
  storageSelectWidth(): number;
  storageCleanupAvailable(): boolean;
  storageCleanLabel(): string;
  openStorageCleanup(generation?: number, opening?: number): void;
  confirmStorageCleanup(generation?: number): void;
  availableRangeBooks(): DownloadChoice[];
  resetRangeDraft(bookKey: string): void;
  selectRangeChoice(choice: string): void;
  updateRangeBound(value: string, start: boolean, opening: number, revision: number): void;
  rangeBook(): DownloadBookView | undefined;
  rangeHintMessage(): string;
  rangeValidationError(): string;
  mountRangeEditing(start: boolean, opening: number, revision: number): void;
  rangeInputId(start: boolean, opening: number, revision: number): string;
  dialogChromeHeight(): number;
  confirmationTitle(): string;
  confirmationCopy(): string;
  confirmationActionAvailable(): boolean;
  confirmationAreaHandler(opening: number, presentation: number): (_old: Area, area: Area) => void;
  sheetAreaHandler(slot: 'title' | 'footer' | 'operations-header', opening: number): (_old: Area, area: Area) => void;
  sendAction(action: 'download' | 'pause' | 'cancel' | 'deleteLocal' | 'cleanup'): void;
}

export interface SharedDownloadSheetHostSlot {
  readonly owner: SharedDownloadSheetHost;
}
