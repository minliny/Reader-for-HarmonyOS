import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { ReaderSheetActionList } from './ReaderSheetActionList';

/** Header and actions for the owner-bound book presentation. */
@Component
export struct BookshelfBookActionSheet {
  @Prop presentationId: string = '';
  @Prop bookTitle: string = '';
  isCurrent: (presentationId: string) => boolean = (_id: string): boolean => false;
  onClose: () => void = (): void => {};
  onMultiSelect: () => void = (): void => {};
  onEditGroup: () => void = (): void => {};
  onBookInfo: () => void = (): void => {};
  onRemoveFromBookshelf: () => void = (): void => {};

  @Builder private sheetHeader() {
    ReaderBoundedSurfaceHeader({ specId: 'bookshelf-book-action',
      title: this.bookTitle.trim().length > 0 ? this.bookTitle : '书籍操作', showCloseButton: true, onClose: this.onClose });
  }
  @Builder private sheetActions() {
    ReaderSheetActionList({ presentationId: this.presentationId, isCurrent: (id: string): boolean => this.isCurrent(id),
      onMultiSelect: (): void => this.onMultiSelect(), onBookInfo: (): void => this.onBookInfo(),
      onEditGroup: (): void => this.onEditGroup(), onRemoveFromBookshelf: (): void => this.onRemoveFromBookshelf(),
    });
  }
  build() {
    ReaderBoundedSurface({ specId: 'bookshelf-book-action',
      header: (): void => { this.sheetHeader(); }, actions: (): void => { this.sheetActions(); },
    });
  }
}
