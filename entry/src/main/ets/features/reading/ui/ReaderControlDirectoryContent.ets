import inputMethod from '@ohos.inputMethod';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderDirectoryDataPublication } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryNavigationPortFactory } from '../application/ReaderDirectoryNavigation';
import type { ReaderBookIdentity } from '../presentation/ReaderBookmarkProjection';
import type { ReaderDirectoryChapterStartBookmarkRequest } from '../presentation/ReaderDirectoryMarkerState';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import { readerControlDirectoryMinimumFacts, measureReaderDirectoryMinimum, type ReaderDirectoryMinimumProfile } from './ReaderControlDirectoryMinimum';
import { readerControlDirectorySnapshot } from './ReaderControlListPositioning';
import { readerControlModuleProfileMatches, readerControlModuleFactsMatch,
  type ReaderControlPreparedModuleProfile, type ReaderControlModuleFacts } from './ReaderControlMinimumMeasurement';
import type { ReaderControlModuleMeasurer, ReaderControlCandidateWidths, ReaderControlModuleMinimum } from './ReaderLayoutGeometry';
import type { ReaderControlTemporaryInputKind } from './ReaderControlSessionState';
import type { ReaderControlVerificationSession } from './ReaderControlVerificationSession';
import { ReaderCatalogContent } from './ReaderCatalogContent';

@Component
export struct ReaderControlDirectoryContent {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('onPreparedMinimumChanged') preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  @Prop @Watch('publishMinimumMeasurer') minimumIdentity: string = '';
  @Prop @Watch('onPreparedMinimumChanged') minimumKey: string = '';
  onMinimumMeasurerReady: (identity: string, measurer: ReaderControlModuleMeasurer | undefined) => void =
    (_identity: string, _measurer: ReaderControlModuleMeasurer | undefined): void => {};
  entries: LocalReadingTocEntry[] = [];
  directoryPublication: ReaderDirectoryDataPublication | undefined = undefined;
  @Prop @Watch('refreshData') directoryEntriesRevision: number = 0;
  private currentDirectoryEntries(): LocalReadingTocEntry[] {
    return this.directoryPublication?.entriesAt(this.directoryEntriesRevision) ?? this.entries;
  }
  navigationPortFactory: ReaderDirectoryNavigationPortFactory | undefined = undefined;
  @Prop @Watch('refreshData') catalogComplete: boolean = true;
  @Prop @Watch('refreshData') catalogLoading: boolean = false;
  @Prop @Watch('refreshData') catalogLoadFailed: boolean = false;
  @Prop @Watch('refreshData') catalogChapterCount: number = 0;
  @Prop @Watch('refreshData') catalogCurrentPosition: number = -1;
  @Prop @Watch('refreshData') catalogReadableChapterCount: number = 0;
  @Prop @Watch('refreshData') catalogReadablePosition: number = -1;
  onRequireCompleteCatalog: () => void = (): void => {};
  @Prop @Watch('refreshData') currentChapterIndex: number = -1;
  @Prop @Watch('openList') tab: string = 'directory';
  @Prop @Watch('openList') sessionKey: string = '';
  @Prop @Watch('refreshData') bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  @Prop progress: number = 0;
  @Prop @Watch('onInputChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  onTemporaryLayerChange: (active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void =
    (_active: boolean, _kind?: ReaderControlTemporaryInputKind, _endEditing?: () => void | Promise<void>): void => {};
  @Prop @Watch('dismissDirectoryEditing') dismissTemporaryRevision: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop mangaSearch: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop @Watch('publishMinimumMeasurer') bookmarkLoadFailed: boolean = false;
  @Prop @Watch('publishMinimumMeasurer') bookmarkLoadMessage: string = '';
  @Prop bookmarkRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  onTabChange: (tab: string) => void = (_tab: string): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onSelectNavigationTarget: (chapterIndex: number, chapterOffsetScalar: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) => void =
    (_chapterIndex: number, _chapterOffsetScalar: number, _positionScope?: RemoteReadingPositionScope, _directoryTargetProof?: ReaderDirectoryTargetProof): void => {};
  onSelectBookmark: ((id: string, index: number, offset: number, positionScope?: RemoteReadingPositionScope) => void) | undefined = undefined;
  onDownloadChapter: (index: number) => void = (_index: number): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  onRetryBookmarkLoad: () => void = (): void => {};
  verificationSession: ReaderControlVerificationSession | undefined = undefined;
  private mounted: boolean = false;
  private registeredIdentity: string = '';
  private editorFocused: boolean = false;
  private profile: ReaderDirectoryMinimumProfile | undefined = undefined;
  private profileKey: string = '';
  @State private adopted: ReaderControlPreparedModuleProfile | undefined = undefined;

  aboutToAppear(): void {
    this.mounted = true;
    this.publishMinimumMeasurer();
    this.onPreparedMinimumChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.dismissDirectoryEditing();
    if (this.registeredIdentity.length > 0) this.onMinimumMeasurerReady(this.registeredIdentity, undefined);
    this.registeredIdentity = '';
  }

  private onPreparedMinimumChanged(): void {
    const value = this.preparedMinimum;
    if (value !== undefined && value.identity === this.minimumIdentity && value.key === this.minimumKey &&
      readerControlModuleProfileMatches(value.moduleData, 'directory') && readerControlModuleFactsMatch(value.facts, 'directory')) {
      this.adopted = value;
    }
  }

  private openList(): void { this.dismissDirectoryEditing(); this.refreshData(); }
  private refreshData(): void { this.publishMinimumMeasurer(); }
  private onInputChanged(): void {
    if (this.editorFocused && this.editorInputCurrent?.() === false) this.dismissDirectoryEditing();
  }

  private selected(): ReaderControlPreparedModuleProfile | undefined {
    return this.adopted?.identity === this.minimumIdentity ? this.adopted : undefined;
  }

  private canAct(editor: boolean = false): boolean {
    return this.mounted && (!this.preparedMinimumRequired || this.selected()?.ownerCurrent?.() === true) &&
      (editor ? this.editorInputCurrent?.() ?? this.interactionEnabled : this.interactionEnabled && (this.inputCurrent?.() ?? true));
  }

  private rowHeight(): number {
    const profile = this.preparedMinimumRequired ? this.selected()?.moduleData.directory :
      this.profileKey === this.minimumKey ? this.profile : undefined;
    if (profile === undefined) return this.progress >= 1 ? 44 : 36;
    return profile.quick.rowHeightVp + (profile.full.rowHeightVp - profile.quick.rowHeightVp) * this.progress;
  }

  private publishMinimumMeasurer(): void {
    if (!this.mounted || this.minimumIdentity.length === 0) return;
    const identity = this.minimumIdentity;
    const snapshot = readerControlDirectorySnapshot(this.currentDirectoryEntries(), this.tab, '', true, this.currentChapterIndex,
      this.bookmarkIdentity, { complete: this.catalogComplete, chapterCount: this.catalogChapterCount,
        currentPosition: this.catalogCurrentPosition, readableChapterCount: this.catalogReadableChapterCount,
        readablePosition: this.catalogReadablePosition, loading: this.catalogLoading, loadFailed: this.catalogLoadFailed },
      this.mangaSearch);
    const facts = readerControlDirectoryMinimumFacts({ snapshot, tab: this.tab, catalogComplete: this.catalogComplete,
      bookmarkLoadFailed: this.bookmarkLoadFailed, bookmarkLoadMessage: this.bookmarkLoadMessage });
    if (this.preparedMinimumRequired) {
      this.onMinimumFactsChanged(identity, { module: 'directory', directory: facts });
      return;
    }
    if (this.registeredIdentity.length > 0 && this.registeredIdentity !== identity) this.onMinimumMeasurerReady(this.registeredIdentity, undefined);
    this.registeredIdentity = identity;
    this.onMinimumMeasurerReady(identity, (widths: ReaderControlCandidateWidths, key: string): ReaderControlModuleMinimum | undefined => {
      if (!this.mounted || identity !== this.minimumIdentity) return undefined;
      const profile = measureReaderDirectoryMinimum(this.getUIContext(), widths, facts);
      if (profile === undefined) return undefined;
      this.profile = profile;
      this.profileKey = key;
      return { module: 'directory', quick: profile.quick.minimum, full: profile.full.minimum };
    });
  }

  private focus(focused: boolean): void {
    if (focused && !this.canAct(true)) return;
    if (this.editorFocused === focused) return;
    this.editorFocused = focused;
    this.onTemporaryLayerChange(focused, 'inlineEditor', async (): Promise<void> => {
      this.dismissDirectoryEditing();
      try { await inputMethod.getController().hideTextInput(); } catch (_) { /* Input method detached. */ }
    });
  }

  private dismissDirectoryEditing(): void {
    if (!this.editorFocused) return;
    this.editorFocused = false;
    this.onTemporaryLayerChange(false);
  }

  build() {
    Column({ space: 3 }) {
      Row({ space: 6 }) {
        ReaderButton({ label: '目录', scheme: this.appThemeScheme, focusId: 'reader-control-directory-tab-directory',
          selectionSemantic: true, primary: this.tab === 'directory', actionEnabled: this.canAct(),
          onAction: (): void => { if (this.canAct()) this.onTabChange('directory'); } });
        ReaderButton({ label: '书签', scheme: this.appThemeScheme, focusId: 'reader-control-directory-tab-bookmarks',
          selectionSemantic: true, primary: this.tab === 'bookmarks', actionEnabled: this.canAct(),
          onAction: (): void => { if (this.canAct()) this.onTabChange('bookmarks'); } });
      }.width('100%').justifyContent(FlexAlign.Center);
      ReaderCatalogContent({ entries: this.directoryPublication === undefined ? this.entries : [],
        ownerPublication: this.directoryPublication, ownerRevision: this.directoryEntriesRevision, tab: this.tab, opening: this.sessionKey,
        currentChapterIndex: this.currentChapterIndex, compact: true, rowHeight: this.rowHeight(),
        availableWidth: this.availableWidth, showTools: this.progress >= 1, showLocate: this.progress >= 1,
        mangaSearch: this.mangaSearch, sourceId: this.bookmarkIdentity?.sourceId ?? '', bookId: this.bookmarkIdentity?.bookId ?? '',
        bookmarkIdentity: this.bookmarkIdentity, navigationPortFactory: this.navigationPortFactory,
        catalogComplete: this.catalogComplete, catalogBusy: this.catalogLoading,
        catalogMessage: this.catalogLoadFailed ? '目录加载失败，已保留当前条目' : '',
        bookmarkLoadFailed: this.bookmarkLoadFailed, bookmarkLoadMessage: this.bookmarkLoadMessage,
        interactionEnabled: this.interactionEnabled, inputCurrent: (): boolean => this.canAct(),
        editorCurrent: (): boolean => this.canAct(true), onEditorChanged: (focused: boolean): void => this.focus(focused),
        downloadEnabled: this.chapterDownloadEnabled && this.bookmarkRecovery.offlineBlocked !== true,
        bookmarkWriteEnabled: this.bookmarkRecovery.bookmarkWriteEnabled === true,
        bookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
        verificationActions: this.verificationSession?.observing() === true,
        onRequireCatalog: this.onRequireCompleteCatalog, onRetryBookmarks: this.onRetryBookmarkLoad,
        onReturnDirectory: (): void => { if (this.canAct()) this.onTabChange('directory'); },
        onSelectChapter: this.onSelectChapter, onSelectTarget: this.onSelectNavigationTarget, onSelectBookmark: this.onSelectBookmark,
        onDownloadChapter: this.onDownloadChapter, onDeleteBookmarks: this.onDeleteBookmarks, onCreateBookmark: this.onCreateChapterStartBookmark,
      }).width('100%').layoutWeight(1);
    }.width(this.availableWidth).height(this.availableHeight).clip(true);
  }
}
