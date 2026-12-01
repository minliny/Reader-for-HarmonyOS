import type { ShelfBook } from '../../../app/ReaderCoreGateway';
import { BookshelfBookActionSheet } from './BookshelfBookActionSheet';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { readerScrimmedOpaqueColor } from '../../../ui/surfaces/ReaderScrimColor';
import { ReaderWindowChromeStyle } from '../../../app/ReaderWindowCoordinator';
import type { BookshelfDetailReturnFocus } from '../presentation/BookshelfViewState';
import { restoreBookActionFocusOp } from './BookshelfPageViewportOps';
import { bookshelfCardActionFocusKey } from './BookshelfRowSlotHosts';

export function buildBookActionChromeStyle(appThemeScheme: string): ReaderWindowChromeStyle {
  const spec = resolveSheetSpec('bookshelf-book-action');
  const mask = readerAppColor(spec.hostMaskRole, appThemeScheme);
  const style = new ReaderWindowChromeStyle(
    readerScrimmedOpaqueColor(readerAppColor('app.window.background', appThemeScheme), mask),
    appThemeScheme === 'night' ? 'light' : 'dark',
    readerScrimmedOpaqueColor(readerAppColor('app.window.foreground', appThemeScheme), mask),
  );
  style.navigationUnderlayColor = readerAppColor(spec.hostBackgroundRole, appThemeScheme);
  style.navigationContentColor = readerAppColor('app.window.foreground', appThemeScheme);
  return style;
}

export function sameActionSheetBookTarget(
  presentationId: string,
  activeId: string,
  book: ShelfBook | undefined,
  activeBook: ShelfBook | undefined,
): boolean {
  return presentationId.length > 0 && presentationId === activeId &&
    book !== undefined && activeBook !== undefined &&
    activeBook.sourceId === book.sourceId && activeBook.bookId === book.bookId;
}

export class BookshelfBookActionSession {
  revision: number = 0;
  navigation: number = 0;
  focusTarget: string | undefined = undefined;
  chromeId: string = '';
  pendingAction: (() => void) | undefined = undefined;
  detailReturnFocus: BookshelfDetailReturnFocus | undefined = undefined;
  focusRevision: number = 0;

  cancelFocus(): void {
    this.detailReturnFocus = undefined;
    this.focusRevision += 1;
  }

  restoreDetailFocus(
    context: UIContext,
    books: ShelfBook[],
    navigation: number,
    viewMode: string,
    isCurrentRestore: (rev: number, focusRev: number) => boolean,
  ): void {
    const origin = this.detailReturnFocus;
    this.detailReturnFocus = undefined;
    if (origin === undefined) return;
    const book = books.find((candidate: ShelfBook): boolean =>
      candidate.sourceId === origin.sourceId && candidate.bookId === origin.bookId);
    const target = book === undefined ? '' : bookshelfCardActionFocusKey(book, origin.listMore, navigation);
    this.restoreFocus(context, book, books, target, navigation, this.revision, viewMode, isCurrentRestore);
  }

  restoreFocus(
    context: UIContext,
    book: ShelfBook | undefined,
    books: ShelfBook[],
    target: string,
    navigation: number,
    revision: number,
    viewMode: string,
    isCurrentRestore: (rev: number, focusRev: number) => boolean,
  ): void {
    const focusRevision = this.focusRevision;
    restoreBookActionFocusOp({
      context,
      book,
      books,
      target,
      listMoreKey: book === undefined ? '' : bookshelfCardActionFocusKey(book, true, navigation),
      viewMode,
      isCurrent: (): boolean => isCurrentRestore(revision, focusRevision),
    });
  }
}

@Component
export struct BookshelfBookActionSheetOverlay {
  @Prop actionSheetId: string = '';
  @Prop actionBook: ShelfBook | undefined = undefined;
  @Prop visible: boolean = false;
  @Prop appThemeScheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop navigationGeneration: number = 0;
  @Prop actionSheetNavigation: number = 0;
  isCurrentBookActionSheet: (id: string, book: ShelfBook | undefined) => boolean =
    (_id: string, _book: ShelfBook | undefined): boolean => false;
  isCurrentShelfInput: (navigation: number) => boolean = (_navigation: number): boolean => false;
  onClaimChrome: (id: string, book: ShelfBook | undefined) => void =
    (_id: string, _book: ShelfBook | undefined): void => {};
  onDismiss: (id: string, book: ShelfBook | undefined) => void =
    (_id: string, _book: ShelfBook | undefined): void => {};
  onFinish: (id: string, book: ShelfBook | undefined) => void =
    (_id: string, _book: ShelfBook | undefined): void => {};
  onPerformAction: (
    id: string,
    book: ShelfBook | undefined,
    action: (selected: ShelfBook, navigation?: number, focusTarget?: string) => void,
  ) => void = (_id: string, _book: ShelfBook | undefined): void => {};
  onSaveViewport: () => void = (): void => {};
  onMultiSelect: (book: ShelfBook, navigation?: number) => void = (_book: ShelfBook): void => {};
  onBookInfo: (book: ShelfBook, navigation?: number, focus?: BookshelfDetailReturnFocus) => void =
    (_book: ShelfBook): void => {};
  onEditGroup: (book: ShelfBook, navigation?: number, focusTarget?: string) => void = (_book: ShelfBook): void => {};
  onRemoveFromBookshelf: (book: ShelfBook, navigation?: number) => void = (_book: ShelfBook): void => {};

  @Builder
  private sheetPresentation(presentationId: string, book: ShelfBook | undefined) {
    BookshelfBookActionSheet({
      presentationId,
      bookTitle: book?.title ?? '',
      onClose: (): void => this.onDismiss(presentationId, book),
      isCurrent: (candidate: string): boolean => candidate === presentationId &&
        this.isCurrentBookActionSheet(presentationId, book) &&
        this.isCurrentShelfInput(this.actionSheetNavigation),
      onMultiSelect: (): void => this.onPerformAction(presentationId, book, this.onMultiSelect),
      onBookInfo: (): void => this.onPerformAction(presentationId, book,
        (selected: ShelfBook, navigation?: number, target?: string): void => {
          this.onSaveViewport();
          const focus: BookshelfDetailReturnFocus | undefined = target === undefined ? undefined :
            {
              sourceId: selected.sourceId,
              bookId: selected.bookId,
              listMore: target === bookshelfCardActionFocusKey(selected, true, this.navigationGeneration),
            };
          this.onBookInfo(selected, navigation, focus);
        }),
      onEditGroup: (): void => this.onPerformAction(presentationId, book, this.onEditGroup),
      onRemoveFromBookshelf: (): void => this.onPerformAction(presentationId, book, this.onRemoveFromBookshelf),
    });
  }

  build() {
    ReaderBottomSheet({
      visible: this.visible,
      specId: 'bookshelf-book-action',
      surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth,
      scheme: this.appThemeScheme,
      reduceMotion: this.reduceMotion,
      nativeId: 'reader-bookshelf-book-action-sheet',
      drainPendingClose: true,
      content: (): void => { this.sheetPresentation(this.actionSheetId, this.actionBook); },
      onRequestClose: (): void => this.onDismiss(this.actionSheetId, this.actionBook),
      onOpening: (): void => this.onClaimChrome(this.actionSheetId, this.actionBook),
      onClosed: (): void => this.onFinish(this.actionSheetId, this.actionBook),
    });
  }
}
