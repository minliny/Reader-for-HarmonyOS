import { BookDirectoryPage } from '../../features/reading/ui/BookDirectoryPage';
import type { ReaderSecondaryChrome } from '../../ui/chrome/ReaderSecondaryChrome';
import { MangaSourceSwitchPresentation } from '../../features/manga/presentation/MangaSourceSwitchPresentation';
import { ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import { SourceSwitchPanel } from '../../features/source/ui/SourceSwitchPanel';
import { SourceSwitchPresentation } from '../../features/source/presentation/SourceSwitchPresentation';
import type { ReaderSourceSwitchActions } from './ReaderSourceSwitchActions';
import { READER_LAYOUT_DEBUG_BUILD } from '../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';

/** Root siblings for the entry picker and the manga target catalog. */
@Component
export struct ReaderSourceSwitchSurfaces {
  @ObjectLink reading: ReadingEntryPresentation;
  @ObjectLink source: SourceSwitchPresentation;
  @ObjectLink manga: MangaSourceSwitchPresentation;
  @Prop entryPickerAllowed: boolean = false;
  @Prop interactive: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop consumeTopInset: boolean = true;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  actions: ReaderSourceSwitchActions | undefined = undefined;

  build() {
    if (this.manga.selectionVisible && this.manga.selection !== undefined) {
      // Keep the original entry and its reading session until the exact
      // candidate chapter has been admitted by MangaSourceSwitchPresentation.
      BookDirectoryPage({
        reduceMotion: this.reduceMotion,
        sourceId: this.manga.selection.target.identity.sourceId,
        bookId: this.manga.selection.target.identity.bookId,
        interactive: this.interactive,
        selectionBusy: this.manga.directorySelectionBusy(this.manga.selection),
        isOpeningCurrent: this.manga.directoryOpening(this.manga.selection),
        bookTitle: this.manga.selection.target.book.title,
        currentChapterIndex: -1,
        currentPageOrdinal: -1,
        currentPageTotal: -1,
        secondaryChrome: this.secondaryChrome,
        entries: this.manga.selection.entries,
        catalogMessage: '请选择目标章节继续换源',
        onSelectChapter: this.manga.directorySelection(this.manga.selection),
        onSelectNavigationTarget: this.manga.directorySelection(this.manga.selection),
        onTemporaryBackBridge: this.manga.directoryTemporaryBack(this.manga.selection),
        onBack: this.manga.directoryBack(this.manga.selection),
      }).width('100%').height('100%')
        .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
          ? { role: 'modal-overlay', id: 'manga-target-directory', active: this.manga.selectionVisible,
            intercepts: this.interactive } as LayoutInvariantTag : undefined);
    } else if (this.entryPickerAllowed && !this.reading.sessionActive && this.source.isSurfacePresented() &&
      !this.manga.selectionVisible && this.reading.book !== undefined && this.actions !== undefined) {
      SourceSwitchPanel({
        showing: this.source.visible, surface: this.source,
        scopeId: this.source.scopeId, state: this.source.state, actionDecision: this.source.actions(),
        currentSourceId: this.reading.book.sourceId, bookTitle: this.reading.book.title,
        author: this.reading.book.author, coverUrl: this.reading.book.coverUrl ?? '',
        currentSourceName: this.reading.book.sourceName, latestChapterTitle: this.reading.book.lastChapter ?? '',
        currentChapterTitle: this.reading.directoryChapterTitle || this.reading.book.mangaPosition?.chapterTitle || '',
        contentKind: this.reading.book.contentKind ?? 'text',
        keepProgressInDrawer: true,
        allowCancelWhileSwitching: this.manga.canCancelPreparation() ||
          this.source.host()?.canClose(this.source.scopeId) === true,
        reduceMotion: this.reduceMotion, consumeTopInset: this.consumeTopInset,
        interactive: this.interactive,
        onStop: this.actions.stop, onClose: this.actions.close, onRetry: this.actions.retry, onRefresh: this.actions.refresh,
        onSelectCandidate: this.actions.select, onRollback: this.actions.rollback,
      });
    }
  }
}
