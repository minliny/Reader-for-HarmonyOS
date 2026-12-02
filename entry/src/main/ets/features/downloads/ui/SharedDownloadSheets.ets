import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditableTarget } from '../../../ui/layout/ReaderEditableTarget';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY, readerLayoutInvariantChanged } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { READER_SHEET_CLOSE_MS } from '../../../ui/foundation/ProductMotionTiming';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderDialogViewport } from '../../../ui/surfaces/ReaderDialogViewport';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerPageSafeLeft, readerPageSafeRight } from '../../../ui/layout/ReaderPageGeometry';
import { DOWNLOAD_VISUAL, downloadVisualColor, sharedDownloadSheetMaxHeight } from './SharedDownloadVisualSpec';
import { ReaderOverlayChromeLease, ReaderWindowCoordinator, ReaderWindowChromeStyle } from '../../../app/ReaderWindowCoordinator';
import { ReaderInsetsVp, ReaderRectVp, readerStableInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import type { DownloadBookView, DownloadChapterView } from '../presentation/SharedDownloadProjection';
import { canCleanDownloadStorage } from '../presentation/SharedDownloadProjection';
import { ReaderModalScrimModifier, readerSurfaceMaterialDecision } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { resolveDialogSpec, resolveDrawerSpec, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerDynamicSurfaceWidth, readerScaledWidth, readerSurfaceMaxHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { TOK_BORDER_W, TOK_CONTENT_MAX_W_TABLET, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import type { SharedDownloadUiAction, SharedDownloadUiBookTarget } from '../presentation/SharedDownloadUiContract';
import type { SharedDownloadExpectedChapter } from '../application/SharedDownloadCoordinator';
import type { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import {
  chooseSharedDownloadRange,
  editSharedDownloadRangeBound,
  observeSharedDownloadRangeCatalog,
  resetSharedDownloadRangeDraft,
} from '../application/SharedDownloadRangeDraft';
import {
  sharedDownloadChapterIsRunning,
  sharedDownloadChapterProof,
  sharedDownloadControlHeight,
  sharedDownloadCurrentChapter,
  sharedDownloadFocusKey,
  sharedDownloadVisualIcon,
  type DownloadChoice,
} from './SharedDownloadBookList';
import {
  SharedDownloadSheetsPaint,
  type SharedDownloadSheetBooks,
  type SharedDownloadSheetChapters,
  type SharedDownloadSheetFacts,
  type SharedDownloadSheetHost,
  type SharedDownloadModal,
  type SharedDownloadSheetSlots,
  type SharedDownloadSheetsView,
} from './SharedDownloadSheetContracts';
import {
  buildDownloadConfirmationCopy,
  buildDownloadConfirmationTitle,
  buildDownloadOperationsActions,
  buildDownloadOverlayWindowChrome,
  buildDownloadRangeBookOptions,
  buildDownloadSheetTitle,
  buildDownloadStorageCleanLabel,
  computeDownloadActionAvailable,
  computeDownloadActionBooks,
  computeDownloadActionChapterRows,
  computeDownloadRangeHintMessage,
  computeDownloadRangeTargets,
  computeDownloadRangeValidationError,
  computeDownloadRemovalActionBooks,
  downloadStorageDayChoices,
  downloadStorageDayLabels,
  downloadStorageLimitChoices,
  downloadStorageLimitLabels,
} from './SharedDownloadSheetHelpers';
import {
  DownloadConfirmationContent,
  DownloadEditingSheetFooter,
  DownloadFilterSheet,
  DownloadOperationsSheet,
  DownloadRangeSheet,
  DownloadSettingsSheet,
  DownloadSortSheet,
} from './SharedDownloadEditingSheets';

export {
  SharedDownloadSheetsPaint,
  type SharedDownloadSheetFacts,
  type SharedDownloadModal,
  type SharedDownloadSheetSlots,
  type SharedDownloadSheetBooks,
  type SharedDownloadSheetChapters,
  type SharedDownloadSheetsView,
};

/** Owns native modal attachments, entry/exit receipts, input leases and the staged action arguments. */
export class SharedDownloadSheetsOwner implements SharedDownloadSheetHost {
  readonly view: SharedDownloadSheetsView;
  readonly paint: () => SharedDownloadSheetsPaint;

  constructor(view: SharedDownloadSheetsView, paint: () => SharedDownloadSheetsPaint) {
    this.view = view;
    this.paint = paint;
  }

  readonly rangeEditingHost: ReaderEditingVisibility = new ReaderEditingVisibility();

  readonly rangeScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();

  readonly rangeScroller: Scroller = new Scroller();

  readonly rangeStartController: TextInputController = new TextInputController();

  readonly rangeEndController: TextInputController = new TextInputController();

  readonly rangeStartTarget: ReaderEditableTarget = new ReaderEditableTarget();

  readonly rangeEndTarget: ReaderEditableTarget = new ReaderEditableTarget();

  private overlayChromeClaimed: boolean = false;
  private overlayChromeLease: ReaderOverlayChromeLease | undefined = undefined;

  private overlayChromeRequestGeneration: number = 0;

  private sheetWasVisible: boolean = false;

  sheetMaskReady: boolean = false;
  private sheetActorGeneration: number = 0;

  sheetActorAttachment: number = 0;

  sheetActorOwner: number = -1;
  private sheetActors: string[] = [];
  private previousConfirmation: string = '';

  sheetTriggerKey: string = '';

  sheetLayoutTag(): LayoutInvariantTag {
    return { role: 'modal-overlay', id: 'download-sheet', active: this.view.modal.sheet().length > 0,
      closeDurationMs: READER_SHEET_CLOSE_MS, intercepts: this.view.modal.sheet().length > 0 || this.paint().sheetExitPending };
  }

  isOperationsSheet(): boolean { return this.view.modal.sheet() === 'book-actions' || this.view.modal.sheet() === 'chapter-actions'; }

  operationsSheetUsesNativeMaterial(): boolean {
    return this.isOperationsSheet() &&
      readerSurfaceMaterialDecision('modalSheet', this.view.input.appearancePreferences(), this.view.frame.scheme(), this.view.input.systemScheme()).native;
  }

  sheetScrimColor(): string {
    return readerAppColor(this.isOperationsSheet() ? resolveDrawerSpec('reader-action-sheet').scrimRole :
      'app.scrim.warmModal', this.view.frame.scheme());
  }

  operationsSurfaceWidth(): number {
    return readerDynamicSurfaceWidth(resolveDrawerSpec('reader-action-sheet').maxWidth,
      Math.max(0, this.view.frame.layout.pageViewportWidth() - this.sheetSafeLeft() - this.sheetSafeRight()));
  }

  editingSurfaceWidth(): number {
    return readerDynamicSurfaceWidth(resolveSheetSpec('download-sheet').maxWidth,
      Math.max(0, this.view.frame.layout.pageViewportWidth() - this.sheetSafeLeft() - this.sheetSafeRight()));
  }

  operationsBottomInset(): number {
    const safe = readerStableInteractiveSafeBottom(this.view.frame.metrics());
    const visual = this.view.modal.sheet() === 'book-actions' ? 20 : resolveDrawerSpec('reader-action-sheet').contentInset;
    return Math.max(visual, safe);
  }

  operationsHeaderHeight(): number {
    const spec = resolveDrawerSpec('reader-action-sheet');
    return Math.max(this.paint().operationsHeaderMeasuredHeight,
      spec.handleZone + Math.max(spec.titleHeight, spec.titleLineHeight * this.view.frame.fontScale()));
  }

  operationsActions(): ReaderMenuActionView[] {
    return buildDownloadOperationsActions(this.view, this.paint());
  }

  performOperationsAction(id: string, ownerGeneration: number, opening: number): void {
    if (!this.view.frame.uiInputIsCurrent(ownerGeneration) || !this.sheetOpeningIsCurrent(opening) || !this.isOperationsSheet()) return;
    const action = this.operationsActions().find((item: ReaderMenuActionView): boolean => item.id === id);
    if (action === undefined || !action.enabled) return;
    if (id === 'pause') this.sendAction('pause');
    else if (id === 'download') {
      if (this.view.modal.sheet() === 'book-actions') {
        const books = this.actionBooks();
        if (books.length === 1 && (books[0].statusAction === 'resume' || books[0].statusAction === 'retry')) {
          this.activateBookStatus(books[0]);
        } else {
          this.prepareRange(this.paint().actionBookKeys[0] ?? '');
          this.view.setSheet('range');
        }
      } else this.sendAction('download');
    } else if (id === 'cancel' || id === 'deleteLocal') {
      this.view.setConfirmation(id);
    }
  }

  mountRangeEditing(start: boolean, opening: number, revision: number): void {
    if (!this.view.frame.mount.mounted() || opening !== this.paint().sheetOpeningGeneration || revision !== this.paint().rangeDraft.revision || this.view.modal.sheet() !== 'range') return;
    const target = start ? this.rangeStartTarget : this.rangeEndTarget;
    target.mount(this.view.frame.getUIContext(), this.rangeEditingHost, start ? this.rangeStartController : this.rangeEndController,
      (): boolean => this.sheetOpeningIsCurrent(opening) && revision === this.paint().rangeDraft.revision &&
        this.paint().rangeDraft.catalog !== undefined && !this.paint().rangeDraft.catalogChanged,
      (): number => DOWNLOAD_VISUAL.controlLineHeight * this.view.frame.fontScale(), this.rangeInputId(start, opening, revision));
  }

  rangeInputId(start: boolean, opening: number, revision: number): string {
    return `${start ? this.rangeStartTarget.id : this.rangeEndTarget.id}:${opening}:${revision}`;
  }

  confirmationActionAvailable(): boolean {
    if (this.view.modal.confirmation() === 'cleanup') return this.storageCleanupAvailable();
    if (this.view.modal.confirmation() === 'cancel') return this.actionAvailable('cancel');
    return this.view.modal.confirmation() === 'deleteLocal' && this.actionAvailable('deleteLocal');
  }

  confirmationTitle(): string {
    return buildDownloadConfirmationTitle(this.view, this.paint());
  }

  confirmationCopy(): string {
    return buildDownloadConfirmationCopy(this.view, this.paint());
  }

  storageCleanupAvailable(): boolean {
    return !this.view.input.storageCleanupBusy() && canCleanDownloadStorage(this.view.input.storageSummary());
  }

  storageCleanLabel(): string {
    return buildDownloadStorageCleanLabel(this.view.input.storageCleanupBusy(), this.view.input.storageSummary());
  }

  openStorageCleanup(generation: number = this.view.frame.mount.presentationGeneration(), opening: number = this.paint().sheetOpeningGeneration): void {
    if (!this.view.frame.presentationIsCurrent(generation) || !this.sheetOpeningIsCurrent(opening) ||
      this.view.modal.sheet() !== 'settings' || !this.storageCleanupAvailable()) return;
    this.view.setConfirmation('cleanup');
  }

  confirmStorageCleanup(generation: number = this.view.frame.mount.presentationGeneration()): void {
    if (!this.view.frame.uiInputIsCurrent(generation) || this.view.modal.confirmation() !== 'cleanup' || !this.storageCleanupAvailable()) return;
    this.view.setConfirmation(''); this.sendAction('cleanup');
  }

  modalBlocking(): boolean {
    return this.view.modal.sheet().length > 0 || this.view.modal.confirmation().length > 0 || this.paint().sheetExitPending;
  }

  sheetOpeningIsCurrent(opening: number): boolean {
    return this.view.frame.uiInputIsCurrent() && this.view.modal.sheet().length > 0 &&
      this.paint().sheetOpeningGeneration === opening && this.view.modal.confirmation().length === 0;
  }

  confirmationIsCurrent(opening: number, generation: number): boolean {
    return this.view.frame.uiInputIsCurrent(generation) && this.view.modal.confirmation().length > 0 &&
      this.paint().confirmationGeneration === opening;
  }

  openSheet(kind: string, trigger: string): void {
    if (!this.view.frame.uiInputIsCurrent() || this.modalBlocking()) return;
    if (kind === 'filter') this.paint().filterSourceOptions = this.view.books.sourceChoices();
    this.sheetTriggerKey = trigger;
    this.view.setSheet(kind);
  }

  onSheetChanged(): void {
    this.view.books.retireSearchInput();
    this.view.chapters.invalidateReadingHandoff();
    this.paint().sheetOpeningGeneration += 1;
    const visible = this.view.modal.sheet().length > 0;
    if (visible !== this.sheetWasVisible) {
      this.sheetWasVisible = visible;
      this.sheetMaskReady = false;
      if (visible) {
        this.sheetActorAttachment = ++this.sheetActorGeneration;
        this.sheetActorOwner = this.view.frame.mount.presentationGeneration();
        this.sheetActors = [];
        this.paint().sheetExitPending = false;
      } else {
        this.paint().sheetExitPending = this.sheetActors.length > 0;
        if (!this.paint().sheetExitPending) this.retireSheetActors();
      }
    }
    this.syncOverlayChrome();
    this.view.books.retireEmptyBookSelection();
    this.view.frame.syncOverlayFocus();
    if (READER_LAYOUT_DEBUG_BUILD) readerLayoutInvariantChanged();
  }

  onConfirmationChanged(): void {
    this.view.books.retireSearchInput();
    this.view.chapters.invalidateReadingHandoff();
    this.paint().confirmationGeneration += 1;
    const returnToCleanup = this.previousConfirmation === 'cleanup' &&
      this.view.modal.confirmation().length === 0 && this.view.modal.sheet() === 'settings';
    this.previousConfirmation = this.view.modal.confirmation();
    this.syncOverlayChrome();
    this.view.frame.syncOverlayFocus(returnToCleanup ? 'storage-clean' : '');
  }

  sheetActorIsCurrent(attachment: number, ownerGeneration: number): boolean {
    return attachment > 0 && attachment === this.sheetActorAttachment && ownerGeneration === this.sheetActorOwner &&
      this.view.frame.presentationIsCurrent(ownerGeneration);
  }

  onSheetActorAppeared(attachment: number, ownerGeneration: number, part: string, opening: number = -1): void {
    if (!this.sheetActorIsCurrent(attachment, ownerGeneration) || this.view.modal.sheet().length === 0 || this.paint().sheetExitPending ||
      (opening >= 0 && opening !== this.paint().sheetOpeningGeneration) || this.sheetActors.includes(part)) return;
    this.sheetActors = [...this.sheetActors, part];
  }

  onSheetActorTransitionFinished(attachment: number, ownerGeneration: number, part: string, transitionIn: boolean): void {
    if (!this.sheetActorIsCurrent(attachment, ownerGeneration) || !this.sheetActors.includes(part)) return;
    if (transitionIn) {
      if (part === 'scrim' && this.view.modal.sheet().length > 0) this.sheetMaskReady = true;
      return;
    }
    this.sheetActors = this.sheetActors.filter((candidate: string): boolean => candidate !== part);
    if (this.paint().sheetExitPending && this.sheetActors.length === 0) this.onSheetExitFinished(attachment, ownerGeneration);
  }

  private onSheetExitFinished(attachment: number, ownerGeneration: number): void {
    if (!this.sheetActorIsCurrent(attachment, ownerGeneration) || !this.paint().sheetExitPending ||
      this.view.modal.sheet().length > 0 || this.sheetActors.length > 0) return;
    this.retireSheetActors();
    this.paint().sheetExitPending = false;
    this.syncOverlayChrome();
    this.view.books.retireEmptyBookSelection();
    this.view.frame.syncOverlayFocus();
    if (READER_LAYOUT_DEBUG_BUILD) readerLayoutInvariantChanged();
  }

  retireAttachment(): void {
    this.overlayChromeRequestGeneration += 1;
    this.retireSheetActors();
  }

  resetExitPaint(disappearing: boolean): void {
    if (disappearing) this.sheetWasVisible = false;
    this.sheetMaskReady = false;
    this.paint().sheetExitPending = false;
  }

  ownsOverlayChrome(): boolean { return this.overlayChromeClaimed; }

  private overlayChromeToken(identity: string = this.view.frame.mount.mountedIdentity()): string {
    return `download-sheets:${identity}`;
  }

  releaseUnmountedChrome(restore: boolean): void {
    const lease = this.overlayChromeLease;
    this.overlayChromeLease = undefined;
    this.overlayChromeClaimed = false;
    if (restore) lease?.release();
  }

  releaseReplacedChrome(): void {
    const lease = this.overlayChromeLease;
    this.overlayChromeLease = undefined;
    if (this.overlayChromeClaimed) lease?.release();
    this.overlayChromeClaimed = false;
  }

  openBookActions(bookKey: string): void {
    this.stageAction(bookKey, []);
    this.openSheet('book-actions', 'book-menu:' + bookKey);
  }

  activateBookStatus(book: DownloadBookView): void {
    if (book.sourceId === 'local' || book.statusAction === 'local' || book.statusAction === 'completed') return;
    if (book.statusAction === 'pause') {
      this.stageAction(book.key, []);
      this.sendAction('pause');
      return;
    }
    if (book.statusAction === 'retry' || book.statusAction === 'resume') {
      const proofs = book.chapters
        .filter((chapter: DownloadChapterView): boolean =>
          chapter.navigable && chapter.chapterId.length > 0 && !chapter.localComplete &&
          (chapter.queueState === 'failed' || chapter.queueState === 'paused'))
        .map((chapter: DownloadChapterView): SharedDownloadExpectedChapter => sharedDownloadChapterProof(chapter));
      if (proofs.length > 0) {
        this.stageAction(book.key, proofs);
        this.sendAction('download');
        return;
      }
    }
    this.stageAction(book.key, []);
    this.prepareRange(book.key);
    this.openSheet('range', 'book-status:' + book.key);
  }

  runChapterAction(bookKey: string, proof: SharedDownloadExpectedChapter, action: 'download' | 'pause'): void {
    this.stageAction(bookKey, [proof]);
    this.sendAction(action);
  }

  openChapterActions(bookKey: string, proof: SharedDownloadExpectedChapter, trigger: string): void {
    this.stageAction(bookKey, [proof]);
    this.openSheet('chapter-actions', trigger);
  }

  runSelectedChapters(action: 'download' | 'pause'): void {
    if (this.captureSelection(true)) this.sendAction(action);
  }

  openSelectionActions(chapters: boolean): void {
    if (this.captureSelection(chapters)) this.openSheet(chapters ? 'chapter-actions' : 'book-actions', 'selection-more');
  }

  canRemoveBooks(books: DownloadBookView[]): boolean {
    return this.actionAvailable('cancel', books, []) || this.actionAvailable('deleteLocal', books, []);
  }

  private stageAction(bookKey: string, chapters: SharedDownloadExpectedChapter[]): void {
    this.paint().actionBookKeys = [bookKey];
    this.paint().actionChapters = chapters;
  }

  private retireSheetActors(): void {
    this.sheetActorGeneration += 1;
    this.sheetActorAttachment = 0;
    this.sheetActorOwner = -1;
    this.sheetActors = [];
  }

  syncOverlayChrome(): void {
    if (!this.view.frame.presentationIsCurrent()) return;
    const identity = this.view.frame.mount.mountedIdentity();
    const generation = this.view.frame.mount.presentationGeneration();
    const requestGeneration = ++this.overlayChromeRequestGeneration;
    // sheet -> confirmation is one visible overlay transition. Read final
    // state after synchronous Watch callbacks, without exposing App chrome.
    void Promise.resolve().then((): void => {
      if (!this.view.frame.presentationIsCurrent(generation) || this.view.frame.mount.mountedIdentity() !== identity ||
        requestGeneration !== this.overlayChromeRequestGeneration) return;
      if (this.paint().sheetExitPending && this.view.modal.sheet().length === 0 && this.view.modal.confirmation().length === 0) return;
      const token = this.overlayChromeToken(identity);
      if (this.view.modal.sheet().length > 0 || this.view.modal.confirmation().length > 0) {
        const nextLease = ReaderWindowCoordinator.acquireAppOverlayChrome(token, this.overlayWindowChrome(), {
          owner: 'download-sheets',
          routeGeneration: generation,
          mountId: identity,
          accepts: (): boolean => this.view.frame.presentationIsCurrent(generation) &&
            this.view.frame.mount.mountedIdentity() === identity &&
            requestGeneration === this.overlayChromeRequestGeneration,
        });
        const previousLease = this.overlayChromeLease;
        this.overlayChromeLease = nextLease;
        this.overlayChromeClaimed = nextLease.claimed;
        previousLease?.release();
      } else if (this.overlayChromeClaimed || this.overlayChromeLease !== undefined) {
        const lease = this.overlayChromeLease;
        this.overlayChromeLease = undefined;
        this.overlayChromeClaimed = false;
        lease?.release();
      }
    });
  }

  private overlayWindowChrome(): ReaderWindowChromeStyle {
    return buildDownloadOverlayWindowChrome(
      this.view,
      this.isOperationsSheet(),
      this.operationsSheetUsesNativeMaterial(),
      this.sheetScrimColor(),
    );
  }

  private removalActionBooks(action: 'cancel' | 'deleteLocal'): DownloadBookView[] {
    return computeDownloadRemovalActionBooks(this.view, this.paint().actionBookKeys, action);
  }

  actionBooks(): DownloadBookView[] {
    return computeDownloadActionBooks(this.view, this.paint().actionBookKeys);
  }

  private captureSelection(chapters: boolean): boolean {
    const book = this.view.books.detail();
    const visible = chapters ? [] : this.view.books.visibleSelectedBooks()
      .map((entry: DownloadBookView): string => entry.key);
    if (chapters ? book === undefined || this.view.chapters.selectedCount() === 0 :
      this.view.frame.mount.detailKey().length > 0 || visible.length === 0) return false;
    this.paint().actionBookKeys = book === undefined ? visible : [book.key];
    this.paint().actionChapters = chapters ? this.view.chapters.selectionProofs() : [];
    return true;
  }

  private actionChapterRows(book: DownloadBookView, proofs: SharedDownloadExpectedChapter[] = this.paint().actionChapters): DownloadChapterView[] {
    return computeDownloadActionChapterRows(book, proofs);
  }

  private selectedIsRunning(): boolean {
    return this.actionBooks().some((book: DownloadBookView): boolean =>
      this.actionChapterRows(book).some((chapter: DownloadChapterView): boolean => sharedDownloadChapterIsRunning(chapter)));
  }

  actionAvailable(action: SharedDownloadUiAction, books: DownloadBookView[] = this.actionBooks(),
    proofs: SharedDownloadExpectedChapter[] = this.paint().actionChapters): boolean {
    return computeDownloadActionAvailable(action, books, proofs);
  }

  sourceFilterLabel(): string {
    return this.paint().filterSourceOptions.find((choice: DownloadChoice): boolean => choice.id === this.view.filters().sourceId)?.label ?? '全部书源';
  }

  sheetTitle(): string {
    return buildDownloadSheetTitle(this.view, this.paint());
  }

  prepareRange(bookKey: string): void {
    this.paint().rangeBookOptions = buildDownloadRangeBookOptions(this.actionBooks());
    this.paint().rangeDraft = resetSharedDownloadRangeDraft(this.paint().rangeDraft, bookKey, 'all');
    this.syncRangeCatalog();
  }

  availableRangeBooks(): DownloadChoice[] {
    const currentKeys = new Set<string>(this.actionBooks().map((book: DownloadBookView): string => book.key));
    return this.paint().rangeBookOptions.filter((choice: DownloadChoice): boolean => currentKeys.has(choice.id));
  }

  resetRangeDraft(bookKey: string): void {
    this.paint().rangeDraft = resetSharedDownloadRangeDraft(this.paint().rangeDraft, bookKey);
    this.syncRangeCatalog();
  }

  selectRangeChoice(choice: string): void {
    const draft = this.paint().rangeDraft;
    const next = chooseSharedDownloadRange(draft, choice);
    if (next === draft) return;
    this.paint().rangeDraft = next;
    this.syncRangeCatalog();
  }

  updateRangeBound(value: string, start: boolean, opening: number, revision: number): void {
    if (!this.sheetOpeningIsCurrent(opening) || this.view.modal.sheet() !== 'range') return;
    this.paint().rangeDraft = editSharedDownloadRangeBound(this.paint().rangeDraft, revision, start, value);
  }

  rangeBook(): DownloadBookView | undefined {
    return this.actionBooks().find((book: DownloadBookView): boolean => book.key === this.paint().rangeDraft.bookKey);
  }

  syncRangeCatalog(): void {
    if (!this.view.frame.presentationIsCurrent() || this.view.modal.sheet() !== 'range' || this.paint().rangeDraft.catalogChanged) return;
    this.paint().rangeDraft = observeSharedDownloadRangeCatalog(this.paint().rangeDraft, this.rangeBook());
  }

  rangeEligible(): boolean {
    if (this.actionBooks().length === 0) return false;
    const draft = this.paint().rangeDraft;
    if (draft.choice === 'all') return this.actionAvailable('download');
    const book = this.rangeBook();
    if (book === undefined) return false;
    if (draft.choice === 'forward') return sharedDownloadCurrentChapter(book) !== undefined;
    return computeDownloadRangeTargets(this.actionBooks(), draft) !== undefined;
  }

  rangeHintMessage(): string {
    return computeDownloadRangeHintMessage(this.paint().rangeDraft, this.rangeBook());
  }

  rangeValidationError(): string {
    return computeDownloadRangeValidationError(this.paint().rangeDraft);
  }

  sendRange(): void {
    if (!this.view.frame.uiInputIsCurrent() || !this.rangeEligible()) return;
    const targets = computeDownloadRangeTargets(this.actionBooks(), this.paint().rangeDraft);
    if (targets === undefined) return;
    this.view.setSheet('');
    this.view.onIntent({ action: 'download', scope: 'books', books: targets });
  }

  sendAction(action: 'download' | 'pause' | 'cancel' | 'deleteLocal' | 'cleanup'): void {
    if (!this.view.frame.uiInputIsCurrent()) return;
    const storage = action === 'cleanup';
    const scoped = !storage && this.paint().actionChapters.length > 0;
    if (scoped && !this.actionAvailable(action)) return;
    const books = storage ? [] : (action === 'cancel' || action === 'deleteLocal') ?
      this.removalActionBooks(action) : this.actionBooks();
    const targets = books.map((book: DownloadBookView): SharedDownloadUiBookTarget => ({
      sourceId: book.sourceId, bookId: book.bookId,
      chapterIndices: scoped ? this.paint().actionChapters.map((chapter: SharedDownloadExpectedChapter): number => chapter.chapterIndex) : undefined,
      expectedChapters: scoped ? this.paint().actionChapters.slice() : undefined,
    }));
    if (!storage && targets.length === 0) return;
    if (this.view.frame.mount.managing() && this.view.frame.mount.detailKey().length === 0 && (action === 'cancel' || action === 'deleteLocal'))
      this.view.books.deferSelectionCloseAfterRemoval();
    this.view.setSheet('');
    this.view.onIntent({ action, scope: storage ? 'storage' : scoped ? 'chapters' : 'books', books: targets });
  }

  private limitChoices(): number[] {
    return downloadStorageLimitChoices(this.view.input.storagePolicy()?.capacityBytes);
  }

  limitLabels(): string[] {
    return downloadStorageLimitLabels(this.view.input.storagePolicy()?.capacityBytes);
  }

  private dayChoices(): number[] {
    return downloadStorageDayChoices(this.view.input.storagePolicy()?.expiryDays);
  }

  dayLabels(): string[] {
    return downloadStorageDayLabels(this.view.input.storagePolicy()?.expiryDays);
  }

  limitIndex(): number { return this.limitChoices().indexOf((this.view.input.storagePolicy()?.capacityBytes ?? -1) / (1024 * 1024)); }

  daysIndex(): number { return this.dayChoices().indexOf(this.view.input.storagePolicy()?.expiryDays ?? -1); }

  changeStoragePolicy(opening: number, kind: 'capacity' | 'expiry', value: string): void {
    if (!this.sheetOpeningIsCurrent(opening) || this.view.modal.sheet() !== 'settings') return;
    const policy = this.view.input.storagePolicy();
    if (policy === undefined || this.view.input.storagePolicyBusy()) return;
    if (kind === 'capacity') {
      const limit = this.limitChoices()[this.limitLabels().indexOf(value)];
      if (limit !== undefined && limit * 1024 * 1024 !== policy.capacityBytes)
        this.view.onIntent({ action: 'configureStorage', scope: 'storage', books: [], cacheLimitMb: limit });
    } else {
      const days = this.dayChoices()[this.dayLabels().indexOf(value)];
      if (days !== undefined && days !== policy.expiryDays)
        this.view.onIntent({ action: 'configureStorage', scope: 'storage', books: [], cleanupAfterDays: days });
    }
  }

  storageSelectWidth(): number {
    const hostWidth = Math.min(TOK_CONTENT_MAX_W_TABLET,
      this.view.frame.layout.pageViewportWidth() > 0 ? this.view.frame.layout.pageViewportWidth() : this.view.frame.metrics().windowRect.width);
    const available = Math.max(0, hostWidth - resolveSheetSpec('download-sheet').horizontalInset * 2 - DOWNLOAD_VISUAL.storageSettingsGap);
    return Math.min(readerScaledWidth(116, this.view.frame.fontScale(), 196), available * 0.55);
  }

  sheetSafeLeft(): number { return readerPageSafeLeft(this.view.frame.metrics(), this.view.frame.mount.pageOriginX(), true); }

  sheetSafeRight(): number {
    return readerPageSafeRight(this.view.frame.metrics(), this.view.frame.mount.pageOriginX(), this.view.frame.layout.pageViewportWidth(), true);
  }

  sheetMaxHeight(): number {
    const available = this.view.frame.layout.availableHeight();
    const keyboardBottom = this.view.frame.mount.pageHeight() > 0 ?
      0 : Math.max(0, this.view.frame.metrics().keyboardInsets.bottom);
    return sharedDownloadSheetMaxHeight(available, 0, keyboardBottom);
  }

  sheetHasFooter(): boolean { return ['filter', 'sort', 'range', 'settings'].includes(this.view.modal.sheet()); }

  sheetFooterBottomInset(): number {
    return Math.max(resolveSheetSpec('download-sheet').contentBottom,
      readerStableInteractiveSafeBottom(this.view.frame.metrics()));
  }

  sheetBodyBottomInset(): number {
    if (this.view.modal.sheet() === 'settings') return 0;
    return this.sheetHasFooter() ? DOWNLOAD_VISUAL.sheetBodyBottom :
      Math.max(resolveSheetSpec('download-sheet').contentBottom, readerStableInteractiveSafeBottom(this.view.frame.metrics()));
  }

  private sheetChromeHeight(): number {
    const spec = resolveSheetSpec('download-sheet');
    const grip = spec.handleTop + spec.handleHeight + spec.handleBottom;
    const title = Math.max(spec.titleHeight + spec.titleBottom, this.paint().sheetTitleMeasuredHeight);
    const footer = this.sheetHasFooter() ? Math.max(this.paint().sheetFooterMeasuredHeight,
      sharedDownloadControlHeight(this.view.frame.fontScale(), DOWNLOAD_VISUAL.buttonHeight, DOWNLOAD_VISUAL.controlLineHeight,
        DOWNLOAD_VISUAL.buttonPaddingY * 2) + TOK_SPACE_SM + this.sheetFooterBottomInset() +
        (this.view.modal.sheet() === 'settings' ? 0 : TOK_BORDER_W)) : 0;
    return grip + title + footer;
  }

  sheetChromeOverflow(): boolean { return this.sheetChromeHeight() >= this.sheetMaxHeight(); }

  sheetBodyMaxHeight(): number { return readerSurfaceMaxHeight(this.sheetMaxHeight(), this.sheetChromeHeight()); }

  dialogChromeHeight(): number {
    const button = Math.max(this.paint().dialogActionsMeasuredHeight,
      sharedDownloadControlHeight(this.view.frame.fontScale(), DOWNLOAD_VISUAL.buttonHeight, DOWNLOAD_VISUAL.controlLineHeight, DOWNLOAD_VISUAL.buttonPaddingY * 2));
    const spec = resolveDialogSpec('download-confirmation');
    return 2 * (spec.padding + (spec.hasBorder ? 1 : 0)) + Math.max(spec.actionHeight, button);
  }

  confirmationHost(): ReaderRectVp | undefined {
    return this.view.frame.mount.pageWidth() > 0 && this.view.frame.mount.pageHeight() > 0 ?
      new ReaderRectVp(this.view.frame.mount.pageOriginX(), this.view.frame.mount.pageOriginY(), this.view.frame.mount.pageWidth(), this.view.frame.mount.pageHeight()) : undefined;
  }

  private recordSheetTitleHeight(height: number): void {
    if (Number.isFinite(height) && height > 0 && Math.abs(height - this.paint().sheetTitleMeasuredHeight) > 0.5) this.paint().sheetTitleMeasuredHeight = height;
  }

  sheetAreaHandler(slot: 'title' | 'footer' | 'operations-header', opening: number): (_old: Area, area: Area) => void {
    const presentation = this.view.frame.mount.presentationGeneration(), layout = this.view.measurementGeneration(), sheet = this.view.modal.sheet();
    return (_old: Area, area: Area): void => {
      if (!this.view.frame.presentationIsCurrent(presentation) || opening !== this.paint().sheetOpeningGeneration ||
        layout !== this.view.measurementGeneration() || sheet.length === 0 || sheet !== this.view.modal.sheet()) return;
      const height = readerPageAreaLength(area.height);
      if (slot === 'title') this.recordSheetTitleHeight(height);
      else if (slot === 'footer') this.recordSheetFooterHeight(height);
      else if (Number.isFinite(height) && height > 0) {
        if (slot === 'operations-header' && Math.abs(height - this.paint().operationsHeaderMeasuredHeight) > .5)
          this.paint().operationsHeaderMeasuredHeight = height;
      }
    };
  }

  confirmationAreaHandler(opening: number, presentation: number): (_old: Area, area: Area) => void {
    const layout = this.view.measurementGeneration(), confirmation = this.view.modal.confirmation();
    return (_old: Area, area: Area): void => {
      if (!this.view.frame.presentationIsCurrent(presentation) || opening !== this.paint().confirmationGeneration ||
        layout !== this.view.measurementGeneration() || confirmation.length === 0 || confirmation !== this.view.modal.confirmation()) return;
      const height = readerPageAreaLength(area.height);
      if (Number.isFinite(height) && height > 0 && Math.abs(height - this.paint().dialogActionsMeasuredHeight) > 0.5)
        this.paint().dialogActionsMeasuredHeight = height;
    };
  }

  private recordSheetFooterHeight(height: number): void {
    if (Number.isFinite(height) && height > 0 && Math.abs(height - this.paint().sheetFooterMeasuredHeight) > 0.5) this.paint().sheetFooterMeasuredHeight = height;
  }
}

interface SharedDownloadSheetsOwnerSlot {
  readonly owner: SharedDownloadSheetsOwner;
}

@Builder
export function SharedDownloadSheets($$: SharedDownloadSheetsOwnerSlot) {
  if ($$.owner.view.input.batchRecovery().visible && $$.owner.view.input.appForeground() && !$$.owner.view.input.covered() && !$$.owner.modalBlocking()) {
    Column() {
      ReaderRecoveryNotice({ view: $$.owner.view.input.batchRecovery(), layoutWidthVp: Math.max(0, $$.owner.view.frame.layout.pageViewportWidth() - $$.owner.view.frame.layout.leftInset() - $$.owner.view.frame.layout.rightInset()), maxHeightVp: Math.max(0, $$.owner.view.frame.layout.availableHeight() - $$.owner.view.frame.layout.contentTop() - $$.owner.view.frame.layout.bottomInset()), tag: '下载待处理', actionLabel: '核对状态', busy: $$.owner.view.input.loading(),
        onReconcile: (generation: number): void => {
          if ($$.owner.view.frame.uiInputIsCurrent() && !$$.owner.modalBlocking() &&
            $$.owner.view.input.batchRecovery().visible && generation === $$.owner.view.input.batchRecovery().generation) $$.owner.view.onRefreshBatchRecovery(generation);
        } });
    }.width('100%').padding({ left: $$.owner.view.frame.layout.leftInset(), right: $$.owner.view.frame.layout.rightInset(), top: $$.owner.view.frame.layout.contentTop() })
      .hitTestBehavior(HitTestMode.Transparent);
  }
  if ($$.owner.view.modal.sheet().length > 0 || $$.owner.paint().sheetExitPending) {
    // Keep an empty carrier until its actually mounted Native actors exit.
    ForEach([$$.owner.sheetActorAttachment], (attachment: number): void => {
      Stack() { DownloadSheetOverlay($$.owner, { attachment: attachment, ownerGeneration: $$.owner.sheetActorOwner }); }.width('100%').height('100%')
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD ? $$.owner.sheetLayoutTag() : undefined)
        .accessibilityLevel($$.owner.view.modal.confirmation().length > 0 ? 'no-hide-descendants' : 'auto')
        .hitTestBehavior($$.owner.view.modal.confirmation().length > 0 ? HitTestMode.None : HitTestMode.Transparent);
    }, (attachment: number): string => attachment.toString());
  }
  if ($$.owner.view.modal.confirmation().length > 0) {
    ForEach([$$.owner.paint().confirmationGeneration], (opening: number): void => { DownloadConfirmationOverlay($$.owner, { opening: opening }); },
      (opening: number): string => opening.toString());
  }
}

interface DownloadSheetOverlayInput {
  readonly attachment: number;
  readonly ownerGeneration: number;
}

@Builder
function DownloadSheetOverlay(owner: SharedDownloadSheetsOwner, input: DownloadSheetOverlayInput) {
  Stack({ alignContent: Alignment.Bottom }) {
    if (owner.view.modal.sheet().length > 0) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(owner.view.input.appearancePreferences(), owner.view.frame.scheme(),
          owner.sheetScrimColor(), owner.operationsSheetUsesNativeMaterial()))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .onClick((): void => {
          if (owner.view.frame.uiInputIsCurrent() && owner.sheetActorIsCurrent(input.attachment, input.ownerGeneration) &&
            owner.sheetMaskReady && owner.view.modal.confirmation().length === 0)
            owner.view.setSheet('');
        })
        .onAppear((): void => owner.onSheetActorAppeared(input.attachment, input.ownerGeneration, 'scrim'))
        .transition(TransitionEffect.OPACITY.animation(owner.view.input.reduceMotion() ?
          readerMotionReducedFadeParam() : motionAnimateParam('app.sheet.scrim')),
          (transitionIn: boolean): void => owner.onSheetActorTransitionFinished(input.attachment, input.ownerGeneration, 'scrim', transitionIn));
      ForEach([owner.paint().sheetOpeningGeneration], (opening: number): void => {
        if (owner.isOperationsSheet()) DownloadOperationsSurface(owner, { opening: opening, attachment: input.attachment, ownerGeneration: input.ownerGeneration });
        else DownloadSheetSurface(owner, { opening: opening, attachment: input.attachment, ownerGeneration: input.ownerGeneration });
      }, (opening: number): string => opening.toString());
    }
  }.width('100%').height('100%');
}

interface DownloadSheetSurfaceInput {
  readonly opening: number;
  readonly attachment: number;
  readonly ownerGeneration: number;
}

@Builder
function DownloadSheetSurface(owner: SharedDownloadSheetsOwner, input: DownloadSheetSurfaceInput) {
  Column() {
    ReaderBoundedSurface({ specId: 'download-sheet', surfaceWidth: owner.editingSurfaceWidth(),
      maxSurfaceHeight: owner.sheetMaxHeight(), scheme: owner.view.frame.scheme() === 'night' ? 'night' : 'day',
      body: (): void => owner.view.sheetSlots.editingSheetContent(input.opening) })
      .hitTestBehavior(HitTestMode.Default);
  }.width('100%')
    .padding({ left: owner.sheetSafeLeft(), right: owner.sheetSafeRight() })
    .onAppear((): void => owner.onSheetActorAppeared(input.attachment, input.ownerGeneration, 'sheet:' + input.opening, input.opening))
    .transition(owner.view.input.reduceMotion() ? TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()) : TransitionEffect.asymmetric(
      TransitionEffect.move(TransitionEdge.BOTTOM).animation(motionAnimateParam('app.sheet.open')),
      TransitionEffect.move(TransitionEdge.BOTTOM).animation(motionAnimateParam('app.sheet.close'))),
      (transitionIn: boolean): void => owner.onSheetActorTransitionFinished(input.attachment, input.ownerGeneration, 'sheet:' + input.opening, transitionIn));
}

interface DownloadOperationsSurfaceInput {
  readonly opening: number;
  readonly attachment: number;
  readonly ownerGeneration: number;
}

@Builder
function DownloadOperationsSurface(owner: SharedDownloadSheetsOwner, input: DownloadOperationsSurfaceInput) {
  Column() {
    ReaderBoundedSurface({ specId: 'reader-action-sheet', surfaceWidth: owner.operationsSurfaceWidth(),
      maxSurfaceHeight: owner.sheetMaxHeight(), scheme: owner.view.frame.scheme() === 'night' ? 'night' : 'day',
      safeInsets: new ReaderInsetsVp(0, 0, 0, owner.operationsBottomInset()),
      header: (): void => owner.view.sheetSlots.operationsHeader(input.opening),
      body: (): void => owner.view.sheetSlots.operationsBody(input.opening) })
      .hitTestBehavior(HitTestMode.Default);
  }.width('100%')
    .padding({ left: owner.sheetSafeLeft(), right: owner.sheetSafeRight() })
    .onAppear((): void => owner.onSheetActorAppeared(input.attachment, input.ownerGeneration, 'operations:' + input.opening, input.opening))
    .transition(owner.view.input.reduceMotion() ? TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()) : TransitionEffect.asymmetric(
      TransitionEffect.move(TransitionEdge.BOTTOM).animation(motionAnimateParam('app.sheet.open')),
      TransitionEffect.move(TransitionEdge.BOTTOM).animation(motionAnimateParam('app.sheet.close'))),
      (transitionIn: boolean): void => owner.onSheetActorTransitionFinished(input.attachment, input.ownerGeneration, 'operations:' + input.opening, transitionIn));
}

interface DownloadOperationsHeaderInput {
  readonly opening: number;
}

@Builder
export function DownloadOperationsHeader(owner: SharedDownloadSheetsOwner, input: DownloadOperationsHeaderInput) {
  Column() {
    ReaderBoundedSurfaceHeader({ specId: 'reader-action-sheet', title: owner.sheetTitle(),
      surfaceWidth: owner.operationsSurfaceWidth(), scheme: owner.view.frame.scheme() === 'night' ? 'night' : 'day',
      closeFocusId: sharedDownloadFocusKey('sheet'),
      onClose: (): void => { if (owner.sheetOpeningIsCurrent(input.opening)) owner.view.setSheet(''); } });
  }.width('100%').onAreaChange(owner.sheetAreaHandler('operations-header', input.opening));
}

interface DownloadOperationsBodyInput {
  readonly opening: number;
}

@Builder
export function DownloadOperationsBody(owner: SharedDownloadSheetsOwner, input: DownloadOperationsBodyInput) {
  Scroll() {
    Column() { DownloadOperationsSheet(owner, { ownerGeneration: owner.view.frame.mount.presentationGeneration(), opening: input.opening }); }.width('100%')
      .padding({ left: resolveDrawerSpec('reader-action-sheet').contentInset,
        right: resolveDrawerSpec('reader-action-sheet').contentInset,
        bottom: 0 })
  }.width('100%')
    .constraintSize({ maxHeight: Math.max(1,
      owner.sheetMaxHeight() - owner.operationsHeaderHeight() - owner.operationsBottomInset()) }).scrollBar(BarState.Auto);
}

interface DownloadSheetContentInput {
  readonly opening: number;
}

@Builder
export function DownloadSheetContent(owner: SharedDownloadSheetsOwner, input: DownloadSheetContentInput) {
  if (!owner.sheetChromeOverflow()) DownloadEditingSheetHeader(owner, { opening: input.opening });
  Scroll(owner.rangeScroller) {
    Column({ space: 0 }) {
      if (owner.sheetChromeOverflow()) DownloadEditingSheetHeader(owner, { opening: input.opening });
      DownloadSheetBody(owner, { opening: input.opening });
      if (owner.sheetChromeOverflow()) {
        DownloadEditingSheetFooter(owner, {
          ownerGeneration: owner.view.frame.mount.presentationGeneration(),
          opening: input.opening,
          hasFooter: owner.sheetHasFooter(),
          sheetKind: owner.view.modal.sheet(),
          rangeEligible: owner.rangeEligible(),
          bottomInset: owner.sheetFooterBottomInset(),
          onConfirmRange: (): void => owner.sendRange(),
          onCloseSheet: (): void => owner.view.setSheet(''),
        });
      }
    }.width('100%');
  }.width('100%').constraintSize({ maxHeight: owner.sheetChromeOverflow() ? owner.sheetMaxHeight() : owner.sheetBodyMaxHeight() })
    .id(owner.rangeScroll.idFor(`${input.opening}`)).scrollBar(BarState.Auto)
    .onAppear((): void => {
      if (owner.view.frame.mount.mounted() && input.opening === owner.paint().sheetOpeningGeneration)
        owner.rangeScroll.mount(owner.view.frame.getUIContext(), owner.rangeEditingHost, owner.rangeScroller, (): number => 0, `${input.opening}`);
    })
    .onDisAppear((): void => owner.rangeScroll.unmount(`${input.opening}`))
    .onAreaChange((): void => owner.rangeEditingHost.refresh());
  if (!owner.sheetChromeOverflow()) {
    DownloadEditingSheetFooter(owner, {
      ownerGeneration: owner.view.frame.mount.presentationGeneration(),
      opening: input.opening,
      hasFooter: owner.sheetHasFooter(),
      sheetKind: owner.view.modal.sheet(),
      rangeEligible: owner.rangeEligible(),
      bottomInset: owner.sheetFooterBottomInset(),
      onConfirmRange: (): void => owner.sendRange(),
      onCloseSheet: (): void => owner.view.setSheet(''),
    });
  }
}

interface DownloadEditingSheetHeaderInput {
  readonly opening: number;
}

@Builder
function DownloadEditingSheetHeader(owner: SharedDownloadSheetsOwner, input: DownloadEditingSheetHeaderInput) {
  Column() {
    ReaderBoundedSurfaceHeader({ specId: 'download-sheet', title: owner.sheetTitle(),
      surfaceWidth: owner.editingSurfaceWidth(), scheme: owner.view.frame.scheme() === 'night' ? 'night' : 'day',
      closeFocusId: sharedDownloadFocusKey('sheet'),
      onClose: (): void => { if (owner.sheetOpeningIsCurrent(input.opening)) owner.view.setSheet(''); } });
  }.width('100%').onAreaChange(owner.sheetAreaHandler('title', input.opening));
}

interface DownloadSheetBodyInput {
  readonly opening: number;
}

@Builder
function DownloadSheetBody(owner: SharedDownloadSheetsOwner, input: DownloadSheetBodyInput) {
  Column({ space: 0 }) {
    if (owner.view.modal.sheet() === 'filter') {
      ForEach([input.opening], (filterOpening: number): void => { DownloadFilterSheet(owner, { opening: filterOpening }); },
        (filterOpening: number): string => filterOpening.toString());
    }
    else if (owner.view.modal.sheet() === 'sort') { DownloadSortSheet({ owner }); }
    else if (owner.view.modal.sheet() === 'settings') { DownloadSettingsSheet(owner, { opening: owner.paint().sheetOpeningGeneration }); }
    else if (owner.view.modal.sheet() === 'range') { DownloadRangeSheet(owner, { opening: input.opening }); }
  }.width('100%').padding({ left: resolveSheetSpec('download-sheet').horizontalInset,
    right: resolveSheetSpec('download-sheet').horizontalInset,
    top: owner.view.modal.sheet() === 'settings' ? DOWNLOAD_VISUAL.storageBodyTop : 0,
    bottom: owner.sheetBodyBottomInset() });
}

@Builder
export function DownloadStorageCleanupIcon($$: SharedDownloadSheetsOwnerSlot) {
  Image(sharedDownloadVisualIcon($$.owner.storageCleanupAvailable() ? 'trash' : 'trash_disabled', $$.owner.view.frame.scheme()))
    .width(DOWNLOAD_VISUAL.storageActionIconSize).height(DOWNLOAD_VISUAL.storageActionIconSize);
}

interface DownloadConfirmationOverlayInput {
  readonly opening: number;
}

@Builder
function DownloadConfirmationOverlay(owner: SharedDownloadSheetsOwner, input: DownloadConfirmationOverlayInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    Stack().width('100%').height('100%')
      .attributeModifier(new ReaderModalScrimModifier(owner.view.input.appearancePreferences(), owner.view.frame.scheme(),
        downloadVisualColor('scrim', owner.view.frame.scheme())))
      .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
        [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
      .accessibilityLevel('no')
      .transition(TransitionEffect.OPACITY.animation(owner.view.input.reduceMotion() ?
        readerMotionReducedFadeParam() : motionAnimateParam('app.sheet.scrim')));
    ReaderDialogViewport({ host: owner.confirmationHost(), edgeGapY: DOWNLOAD_VISUAL.dialogOuterSide,
      content: (width: number, height: number): void =>
        owner.view.sheetSlots.confirmationSurface(input.opening, width, height),
    });
  }.width('100%').height('100%').hitTestBehavior(HitTestMode.Default);
}

interface DownloadConfirmationSurfaceInput {
  readonly opening: number;
  readonly width: number;
  readonly height: number;
}

@Builder
export function DownloadConfirmationSurface(owner: SharedDownloadSheetsOwner, input: DownloadConfirmationSurfaceInput) {
  ReaderDialogSurface({ specId: 'download-confirmation',
    containerWidthVp: Math.max(0, input.width - 2 * DOWNLOAD_VISUAL.dialogOuterSide),
    body: (): void => owner.view.sheetSlots.confirmationBody(input.opening, input.height),
  });
}

interface DownloadConfirmationSurfaceBodyInput {
  readonly opening: number;
  readonly viewportHeight: number;
}

@Builder
export function DownloadConfirmationSurfaceBody(owner: SharedDownloadSheetsOwner, input: DownloadConfirmationSurfaceBodyInput) {
  DownloadConfirmationContent(owner, { wholeDocument: input.viewportHeight <= owner.dialogChromeHeight(), viewportHeight: input.viewportHeight, ownerGeneration: owner.view.frame.mount.presentationGeneration(), opening: input.opening });
}
