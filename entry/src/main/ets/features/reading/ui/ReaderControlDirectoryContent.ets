import { readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import inputMethod from '@ohos.inputMethod';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerFloatingPlateShadow } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { ReaderDirectoryNavigationPortFactory } from '../application/ReaderDirectoryNavigation';
import type {
  ReaderBookIdentity,
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkStateKind,
} from '../presentation/ReaderBookmarkProjection';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import type { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { readerControlDirectoryCatalogViewportHeight } from './ReaderControlDirectoryGeometry';
import { ReaderCatalogContent } from './ReaderCatalogContent';
import type { ReaderDirectoryDataPublication } from '../../../common/reading/ReaderDirectoryDataSnapshot';
import type { ReaderControlTemporaryInputKind } from '../presentation/ReaderControlState';

@Component
export struct ReaderControlDirectoryContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressTarget: ReaderPressTarget | undefined = undefined;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  entries: LocalReadingTocEntry[] = [];
  directoryPublication: ReaderDirectoryDataPublication | undefined = undefined;
  @Prop directoryEntriesRevision: number = 0;
  navigationPortFactory: ReaderDirectoryNavigationPortFactory | undefined = undefined;
  @Prop catalogComplete: boolean = true;
  @Prop catalogLoading: boolean = false;
  @Prop chapterSelectionPending: boolean = false;
  @Prop pendingChapterIndex: number = -1;
  @Prop catalogLoadFailed: boolean = false;
  @Prop catalogChapterCount: number = 0;
  @Prop catalogCurrentPosition: number = -1;
  @Prop catalogReadableChapterCount: number = 0;
  @Prop catalogReadablePosition: number = -1;
  onRequireCompleteCatalog: () => void = (): void => {};
  @Prop currentChapterIndex: number = -1;
  @Prop currentChapterOffsetScalar: number = 0;
  @Prop @Watch('openList') tab: string = 'directory';
  @Prop @Watch('openList') sessionKey: string = '';
  @Prop bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  @Prop progress: number = 0;
  @Prop @Watch('onInputChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  onTemporaryLayerChange: (active: boolean, kind?: ReaderControlTemporaryInputKind, endEditing?: () => void | Promise<void>) => void =
    (_active: boolean, _kind?: ReaderControlTemporaryInputKind, _endEditing?: () => void | Promise<void>): void => {};
  @Prop @Watch('dismissDirectoryEditing') dismissTemporaryRevision: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop integratedDock: boolean = false;
  editingHost?: ReaderEditingVisibility;
  @Prop chapterDownloadEnabled: boolean = false;
  @Prop mangaSearch: boolean = false;
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  @Prop currentPageBookmarkEnabled: boolean = true;
  @Prop currentPageBookmarkState: ReaderPageBookmarkStateKind = 'empty';
  @Prop currentPageBookmarkCount: number = 0;
  @Prop bookmarkLoadFailed: boolean = false;
  @Prop bookmarkLoadMessage: string = '';
  @Prop bookmarkRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  onTabChange: (tab: string) => void = (_tab: string): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onSelectNavigationTarget: (
    chapterIndex: number,
    chapterOffsetScalar: number,
    positionScope?: RemoteReadingPositionScope,
    directoryTargetProof?: ReaderDirectoryTargetProof,
  ) => void = (
    _chapterIndex: number,
    _chapterOffsetScalar: number,
    _positionScope?: RemoteReadingPositionScope,
    _directoryTargetProof?: ReaderDirectoryTargetProof,
  ): void => {};
  onSelectBookmark: ((id: string, index: number, offset: number, positionScope?: RemoteReadingPositionScope) => void) | undefined =
    undefined;
  onDownloadChapter: (index: number) => void = (_index: number): void => {};
  onDeleteBookmarks: (times: number[]) => void = (_times: number[]): void => {};
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  onCreateCurrentPageBookmark: (() => void) | undefined = undefined;
  onToggleCurrentPageBookmark: (() => void) | undefined = undefined;
  onRetryBookmarkLoad: () => void = (): void => {};
  private mounted: boolean = false;
  private editorFocused: boolean = false;
  @State private editorDismissRevision: number = 0;

  aboutToAppear(): void {
    this.mounted = true;
  }

  aboutToDisappear(): void {
    this.pressTarget = undefined;
    this.mounted = false;
    this.dismissDirectoryEditing();
  }

  private openList(): void {
    this.dismissDirectoryEditing();
  }

  private onInputChanged(): void {
    if (!this.canAct()) this.pressTarget = undefined;
    if (this.editorFocused && this.editorInputCurrent?.() === false) this.dismissDirectoryEditing();
  }

  private canAct(editor: boolean = false): boolean {
    return this.mounted && (editor
      ? (this.editorInputCurrent?.() ?? this.interactionEnabled)
      : (this.interactionEnabled && (this.inputCurrent?.() ?? true)));
  }

  private tabHeight(): number {
    return readerScaledBarHeight(32, 18, this.systemFontScale, 4);
  }

  private rowHeight(): number {
    return this.progress >= 1 ? 44 : 36;
  }
  private focus(focused: boolean): void {
    if (focused && !this.canAct(true)) return;
    if (this.editorFocused === focused) return;
    this.editorFocused = focused;
    this.onTemporaryLayerChange(focused, 'inlineEditor', async (): Promise<void> => {
      this.dismissDirectoryEditing();
      try {
        await inputMethod.getController().hideTextInput();
      } catch (_error) {
        // Input method may already be detached when control host dismisses.
      }
    });
  }

  private dismissDirectoryEditing(): void {
    this.editorDismissRevision += 1;
    this.editingHost?.dismiss();
    if (this.editorFocused) {
      this.editorFocused = false;
      this.onTemporaryLayerChange(false);
    }
    try {
      void inputMethod.getController().hideTextInput().catch((): void => {
        // Input method may already be detached when control host dismisses.
      });
    } catch (_error) {
      // Ignore detached inputMethod controller during teardown.
    }
  }

  @Builder
  private tabSegment(tab: 'directory' | 'bookmarks', title: string) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(title)
        .fontFamily(this.tab === tab ? READER_FONT_NOTO_SANS_SC_UI_BOLD : READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontWeight(this.tab === tab ? FontWeight.Bold : FontWeight.Medium)
        .fontSize(13)
        .lineHeight('18fp')
        .fontColor(readerAppColor(this.tab === tab ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appThemeScheme))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis });
    }
      .layoutWeight(1)
      .height(this.tabHeight())
      .padding(0)
      .borderRadius(9)
      .attributeModifier(new ReaderPressFeedback(Color.Transparent,
        this.appThemeScheme, 9, 9, this.canAct(), this.pressTarget?.key === tab, false))
      .scale(readerPressScale(this.pressTarget?.key === tab, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressTarget?.key === tab, this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, tab, this.canAct()); })
      .id('reader-control-directory-tab-' + tab)
      .accessibilityText(title)
      .accessibilitySelected(this.tab === tab)
      .hitTestBehavior(this.canAct() ? HitTestMode.Default : HitTestMode.None)
      .accessibilityLevel(this.canAct() ? 'auto' : 'no-hide-descendants')
      .responseRegion(readerActionTouchRegion('100%', this.tabHeight()))
      .onClick((): void => {
        if (!this.canAct()) return;
        if (tab !== this.tab) this.dismissDirectoryEditing();
        this.onTabChange(tab);
      });
  }

  @Builder
  private directoryBody() {
    Column({ space: 6 }) {
      Stack({ alignContent: Alignment.Start }) {
        Row().width('100%').height(this.tabHeight() + 6)
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .borderRadius(11)
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme))
          .hitTestBehavior(HitTestMode.None);
        Stack({ alignContent: Alignment.Start }) {
          if (this.reduceMotion) {
            Row() {
              ForEach(['directory', 'bookmarks'], (tab: string): void => {
                Row().layoutWeight(1).height(this.tabHeight()).borderRadius(9)
                  .backgroundColor(readerAppColor('TOK_SURFACE_PANEL', this.appThemeScheme))
                  .shadow(readerFloatingPlateShadow(this.appThemeScheme))
                  .opacity(this.tab === tab ? 1 : 0)
                  .animation(readerMotionAnimateParam('app.navigation.pill', true));
              }, (tab: string): string => tab);
            }.width('100%').hitTestBehavior(HitTestMode.None);
          } else {
            Row().width('50%').height(this.tabHeight()).borderRadius(9)
              .backgroundColor(readerAppColor('TOK_SURFACE_PANEL', this.appThemeScheme))
              .shadow(readerFloatingPlateShadow(this.appThemeScheme))
              .translate({ x: this.tab === 'bookmarks' ? '100%' : '0%' })
              .animation(readerMotionAnimateParam('app.navigation.pill', false))
              .hitTestBehavior(HitTestMode.None);
          }
          Row() {
            this.tabSegment('directory', '目录');
            this.tabSegment('bookmarks', '书签');
          }.width('100%').height(Math.max(44, this.tabHeight() + 12));
        }.width('100%').height(Math.max(44, this.tabHeight() + 12)).padding({ left: 3, right: 3 });
      }.width('100%').height(Math.max(44, this.tabHeight() + 12));
      ReaderCatalogContent({
        entries: this.directoryPublication === undefined ? this.entries : [],
        ownerPublication: this.directoryPublication,
        ownerRevision: this.directoryEntriesRevision,
        tab: this.tab,
        opening: this.sessionKey,
        currentChapterIndex: this.currentChapterIndex,
        currentChapterOffsetScalar: this.currentChapterOffsetScalar,
        compact: true,
        compactViewportHeight: readerControlDirectoryCatalogViewportHeight(this.availableHeight, this.tabHeight()),
        editingHost: this.editingHost,
        editorDismissRevision: this.editorDismissRevision,
        rowHeight: Math.max(44, this.rowHeight()),
        availableWidth: this.availableWidth,
        showTools: this.progress >= 1,
        showLocate: this.progress >= 1,
        integratedDock: this.integratedDock,
        mangaSearch: this.mangaSearch,
        sourceId: this.bookmarkIdentity?.sourceId ?? '',
        bookId: this.bookmarkIdentity?.bookId ?? '',
        bookmarkIdentity: this.bookmarkIdentity,
        navigationPortFactory: this.navigationPortFactory,
        catalogComplete: this.catalogComplete,
        catalogBusy: this.catalogLoading,
        chapterSelectionPending: this.chapterSelectionPending,
        pendingChapterIndex: this.pendingChapterIndex,
        catalogMessage: this.catalogLoadFailed ? '目录加载失败，已保留当前条目' : '',
        catalogChapterCount: this.catalogChapterCount,
        catalogCurrentPosition: this.catalogCurrentPosition,
        catalogReadableChapterCount: this.catalogReadableChapterCount,
        catalogReadablePosition: this.catalogReadablePosition,
        bookmarkLoadFailed: this.bookmarkLoadFailed,
        bookmarkLoadMessage: this.bookmarkLoadMessage,
        interactionEnabled: this.interactionEnabled,
        inputCurrent: (): boolean => this.canAct(),
        editorCurrent: (): boolean => this.canAct(true),
        onEditorChanged: (focused: boolean): void => this.focus(focused),
        downloadEnabled: this.chapterDownloadEnabled && this.bookmarkRecovery.offlineBlocked !== true,
        bookmarkWriteEnabled: this.bookmarkRecovery.bookmarkWriteEnabled === true,
        bookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
        currentPageBookmarkEnabled: this.currentPageBookmarkEnabled,
        currentPageBookmarkState: this.currentPageBookmarkState,
        currentPageBookmarkCount: this.currentPageBookmarkCount,
        onRequireCatalog: this.onRequireCompleteCatalog,
        onRetryBookmarks: this.onRetryBookmarkLoad,
        onReturnDirectory: (): void => { if (this.canAct()) this.onTabChange('directory'); },
        onSelectChapter: this.onSelectChapter,
        onSelectTarget: this.onSelectNavigationTarget,
        onSelectBookmark: this.onSelectBookmark,
        onDownloadChapter: this.onDownloadChapter,
        onDeleteBookmarks: this.onDeleteBookmarks,
        onCreateBookmark: this.onCreateChapterStartBookmark,
        onCreateCurrentPageBookmark: this.onCreateCurrentPageBookmark,
        onToggleCurrentPageBookmark: this.onToggleCurrentPageBookmark,
      }).width('100%');
    }.width('100%');
  }

  build() {
    // Keep the same native lists and scrollers mounted when the keyboard shortens the panel.
    Scroll() {
      this.directoryBody();
    }.id('reader-control-module-directory').width(this.availableWidth).height(this.availableHeight)
      .align(Alignment.TopStart).scrollBar(BarState.Off).edgeEffect(EdgeEffect.None);
  }
}
