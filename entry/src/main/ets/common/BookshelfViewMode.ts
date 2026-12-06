export type BookshelfViewMode = 'cover' | 'list';

export const DEFAULT_BOOKSHELF_VIEW: BookshelfViewMode = 'list';

export interface BookshelfViewModeWriteEvidence {
  dispatched(): void;
  confirmed(): void;
}

export interface BookshelfViewModeSaveOptions {
  restoreOperationId?: string;
  allowDuringRestore?: boolean;
  observation?: BookshelfViewModeWriteEvidence;
  isCurrent?: () => boolean;
}

export interface BookshelfViewModePort {
  current(): BookshelfViewMode | undefined;
  contextGeneration(): number;
  load(allowMigration?: boolean): Promise<BookshelfViewMode>;
  save(mode: BookshelfViewMode, options?: BookshelfViewModeSaveOptions): Promise<void>;
}
