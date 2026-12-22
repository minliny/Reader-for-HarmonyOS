import type { ChapterPayDecision } from '../../../common/reading/ChapterPayActionPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import type { SourceSwitchPresentation } from '../../source/presentation/SourceSwitchPresentation';
import type { ReaderExitRequest } from '../presentation/ReadingEntryPresentation';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import { ReaderPageScaffold } from '../../../ui/layout/ReaderPageScaffold';
import { readerEmptyPageGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import type { SourceSwitchCompletionPresentation } from '../../../common/SourceSwitchCompletionPresentation';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../presentation/ReadingDirectoryRecovery';
import { ReaderSettingsGateway } from '../application/ReaderSettingsGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { MangaReadingSurface } from '../../manga/ui/MangaReadingSurface';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderFrameStyle, readerFrameStyle } from '../../../ui/layout/ReaderFrameStyle';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerStableContentSafeTop, type ReaderWindowMetricsSnapshot } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReadingExperience, ReaderRetainedPresentation } from './LocalReadingExperience';
import type { ReadingCommit } from '../application/ReadingCommit';
import type { ReadingPrefetchActivity } from '../application/ReadingPrefetchHost';
import type {
  ReaderBookIdentity,
  ReaderBookmarkAnchorRequest,
  ReaderCurrentPageBookmarkRequest,
  ReaderDirectoryChapterStartBookmarkRequest,
  ReaderPageBookmarkToggleRequest,
} from '../presentation/ReaderBookmarkProjection';
import { ReaderDirectoryDestination } from './ReaderDirectoryDestination';
import { SourceSwitchPanel } from '../../source/ui/SourceSwitchPanel';
import type { SourceSwitchActionDecision, SourceSwitchPanelState } from '../../../common/SourceSwitchPresentationState';
import type { SourceSwitchCandidate } from '../../../common/SourceSwitchContracts';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { RemoteReadingIdentity } from '../../../common/reading/RemoteReadingContract';
import type { RemoteReadingFailureKind } from '../../../common/reading/RemoteContentAdmission';
import { ReaderStatusBarPaper } from './ReaderStatusBarPaper';
import { readerWidthClassWithHint } from '../../../ui/foundation/ReaderWidthClass';
import { READER_LAYOUT_DEBUG_BUILD } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';


// RetainedReaderScene supplies the admitted session and navigation intents.
// The shell keeps the reading surface mounted under the directory and source
// picker and uses the same window coordinator for their edge-to-edge frame.
type PreparedReaderRoute = 'reading' | 'directory';

@Component
export struct ReaderShell {
  private readonly runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current();
  private readonly mangaSettingsGateway: ReaderSettingsGateway = new ReaderSettingsGateway(this.runtimeOwner);
  @StorageProp('readerWindowChromeUnderlayColor') private chromeUnderlayColor: string =
    readerAppColor('app.window.background', 'day');
  @StorageProp('readerWindowChromeThemeId') private chromePaperThemeId: string = '';
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @State private paneWidth: number = 0;
  @State private paneHeight: number = 0;
  @State private mangaSettingsReady: boolean = false;
  private settingsMount: number = 0;
  private mounted: boolean = false;

  // 阅读内容。
  @Prop bookId: string = '';
  @Prop readingReadyGeneration: number = 0;
  @Prop bookTitle: string = '';
  @Prop sourceId: string = '';
  @Prop sourceName: string = '';
  @Prop bookKind: string | undefined = undefined;
  // Explicit Core content fact; never infer this from the free-form genre.
  @Prop @Watch('prepareMangaSettings') contentKind: 'text' | 'manga' = 'text';
  @Prop inBookshelf: boolean = true;
  @Prop bookAuthor: string = '';
  @Prop bookCoverUrl: string = '';
  @Prop latestChapterTitle: string = '';
  onToggleShelf: () => void = (): void => {};
  onStopSourceSwitch: (scopeId?: number) => void = (): void => {};
  @Prop remoteSession: RemoteReadingSession | undefined = undefined;
  @Prop remoteBookSeed: RemoteReadingBookSeed | undefined = undefined;
  entryPresentationProvider: () => ReaderRetainedPresentation | undefined = (): ReaderRetainedPresentation | undefined => undefined;
  @Prop sourceSwitchFailureMessage: string = '';
  @Prop sourceSwitchScopeId: number = 0;
  @Prop sourceSwitchTransactionId: string | undefined = undefined;
  @Prop readerSwitchPresentationOwned: boolean = false;
  @Prop sourceSwitchRollbackInFlight: boolean = false;
  @Prop sourceSwitchCompletion: SourceSwitchCompletionPresentation | undefined = undefined;
  @Prop totalChapters: number = 0;
  @Prop requestedChapterIndex: number | undefined = undefined;
  @Prop mangaChapterRequestGeneration: number = 0;
  @Prop mangaStartAtChapterFirst: boolean = false;
  @Prop requestedMangaDirectoryTargetProof: ReaderDirectoryTargetProof | undefined = undefined;
  @Prop requestedMangaOfflineChapterId: string | undefined = undefined;
  @Prop expandedLayout: boolean = false;
  @Prop reduceMotion: boolean = false;
  // 阅读会话可见性: route 决定 ReadingExperience 是否露出版面。
  @Prop visible: boolean = false;
  @Prop ownsWindowChrome: boolean = true;
  @Prop route: PreparedReaderRoute = 'reading';
  @Prop inputAllowed: boolean = true;
  inputCurrent?: (readerIdentity: string) => boolean;
  // 目录 overlay。
  @Prop tocEntries: LocalReadingTocEntry[] = [];
  @Prop catalogMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  onReconcileBookmarks: (generation: number, identity: string) => void = (): void => {};
  onContinueBookmarks: (generation: number, identity: string) => void = (): void => {};
  onReconcileOffline: (generation: number, identity: string) => void = (): void => {};
  onContinueOffline: (generation: number, identity: string) => void = (): void => {};

  @Prop bookmarkLoadMessage: string = '';
  @Prop directoryCurrentChapterIndex: number = -1;
  @Prop directoryCurrentChapterOffsetScalar: number = 0;
  @Prop directoryCurrentPageOrdinal: number = -1;
  @Prop directoryCurrentPageTotal: number = -1;
  @Prop directoryChapterTitle: string = '';
  @Prop directoryOpening: number = 0;
  isDirectoryOpeningCurrent: (opening: number) => boolean = (_opening: number): boolean => true;
  @Prop offlineBookOperationActive: boolean = false;
  @Prop catalogRetryRequest: number = 0;
  @Prop mangaDownloadEnabled: boolean = false;
  /** Explicit layout variant for the shared manga More action sheet. */
  onLoadMangaDownloadActions: (chapterIndex?: number) => Promise<MangaDownloadAction[]> = async (): Promise<MangaDownloadAction[]> => [];
  onMangaDownloadAction: (action: MangaDownloadActionId, chapterIndex?: number) => Promise<void> = async (): Promise<void> => {};
  @Prop chapterStartBookmarkCreationEnabled: boolean = false;
  // 书签 tab 精确锚点接线: requestedBookmarkAnchor 经 @Prop @Watch 触发阅读会话
  // 的精确 (章节, Unicode 标量偏移) 跳转; bookmarkIdentity 是会话期静态书籍身份,
  // 用于稳定书签 id。两者 undefined 时书签 tab 保留面板自身的章首降级。
  @Prop requestedBookmarkAnchor: ReaderBookmarkAnchorRequest | undefined = undefined;
  @Prop bookmarkIdentity: ReaderBookIdentity | undefined = undefined;
  // 换源 overlay。
  @Prop sourceSwitchVisible: boolean = false;
  @Prop sourceSwitchPresented: boolean = false;
  sourceSwitchSurface: SourceSwitchPresentation | undefined = undefined;
  @Prop sourceSwitchCovered: boolean = false;
  @Prop allowCancelSourceSwitchWhilePreparing: boolean = false;
  @Prop sourceSwitchState: SourceSwitchPanelState = { kind: 'discovering' };
  @Prop sourceSwitchActionDecision: SourceSwitchActionDecision | undefined = undefined;

  // Events supplied by the retained scene and forwarded to the owning feature.
  onExitRequestHandler: (requestExit: ReaderExitRequest, readerIdentity: string,
    surfaceCurrent: () => boolean, mangaGeneration?: number) => (() => void) | undefined = () => undefined;
  onExit: (readerIdentity: string) => void = (_readerIdentity: string): void => {};
  onExitCancelled: (readerIdentity: string) => void = (_readerIdentity: string): void => {};
  onReadingReady: (chapterIndex: number, sourceId: string, bookId: string, generation: number) => void =
    (_chapterIndex: number, _sourceId: string, _bookId: string, _generation: number): void => {};
  onRemoteSessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean) => void = (_session: RemoteReadingSession): void => {};
  onRetryFailedSourceSwitch: (scopeId?: number) => void = (): void => {};
  onDismissSourceSwitchFailure: (scopeId?: number) => void = (): void => {};
  onRollbackReaderTarget: (identity: RemoteReadingIdentity, transactionId: string, scopeId: number) => void =
    (_identity: RemoteReadingIdentity, _transactionId: string, _scopeId: number): void => {};
  resolveSourceSwitchTransactionId: (sourceId: string, bookId: string) => Promise<string | undefined> =
    (_sourceId: string, _bookId: string): Promise<string | undefined> => Promise.resolve(undefined);
  onReadingCommitted: (commit: ReadingCommit) => void = (_commit: ReadingCommit): void => {};
  onReadingPrefetchActivity?: (sourceId: string, bookId: string, activity: ReadingPrefetchActivity) => void;
  confirmChapterPay: ChapterPayDecision = async (): Promise<boolean> => false;
  onReadingFailure: (sourceId: string, bookId: string, message: string,
    failureKind?: RemoteReadingFailureKind) => void =
    (_sourceId: string, _bookId: string, _message: string,
      _failureKind?: RemoteReadingFailureKind): void => {};
  onChapterCommitted: (chapterIndex: number, chapterTitle: string) => void =
    (_chapterIndex: number, _chapterTitle: string): void => {};
  onSelectChapter: (chapterIndex: number) => void = (_chapterIndex: number): void => {};
  onAdjacentChapterCommitted: (chapterIndex: number, chapterTitle: string) => void = (): void => {};
  onSelectNavigationTarget: (chapterIndex: number, chapterOffsetScalar: number, positionScope?: RemoteReadingPositionScope, directoryTargetProof?: ReaderDirectoryTargetProof) => void =
    (_chapterIndex: number, _chapterOffsetScalar: number, _positionScope?: RemoteReadingPositionScope, _directoryTargetProof?: ReaderDirectoryTargetProof): void => {};
  // undefined = 未接线, 面板走自身的章首降级链 (selectBookmark 降级)。
  onSelectBookmark: ((bookmarkId: string, chapterIndex: number, chapterOffset: number, positionScope?: RemoteReadingPositionScope) => void) | undefined =
    undefined;
  onDownloadChapter: (chapterIndex: number) => void = (_chapterIndex: number): void => {};
  onDownloadBook: () => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onClearBookOffline: () => void = (): void => {};
  onDeleteBookmarks: (bookmarkTimes: number[]) => void = (_bookmarkTimes: number[]): void => {};
  onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[], readerIdentity: string) => void =
    (_entries: LocalReadingTocEntry[], _readerIdentity: string): void => {};
  onLoadControlBookmarks: (sourceId: string, bookId: string, isCurrent: () => boolean) => Promise<void> =
    (_sourceId: string, _bookId: string, _isCurrent: () => boolean): Promise<void> =>
      Promise.reject(new Error('Bookmark projection loader unavailable'));
  onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest) => void =
    (_request: ReaderDirectoryChapterStartBookmarkRequest): void => {};
  onCreateCurrentPageBookmark: (request: ReaderCurrentPageBookmarkRequest) => void =
    (_request: ReaderCurrentPageBookmarkRequest): void => {};
  onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest) => void =
    (_request: ReaderPageBookmarkToggleRequest): void => {};
  onCloseDirectory: () => void = (): void => {};
  onDirectorySystemBack: () => boolean = (): boolean => false;
  onDirectoryBackBridge: (handler: (() => boolean) | undefined, identity: string, opening: number) => void = (): void => {};
  onOpenDirectory: () => void = (): void => {};
  onOpenBookInfo: () => void = (): void => {};
  onOpenRulesManagement: () => void = (): void => {};
  onOpenGroup: (focusId?: string) => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onMangaLogin: () => Promise<void> = (): Promise<void> => Promise.reject(new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE'));
  onCloseSourceSwitch: (scopeId?: number) => void = (): void => {};
  onRetrySourceSwitch: (scopeId?: number) => void = (): void => {};
  onRefreshSourceSwitch: (scopeId?: number) => void = (): void => {};
  onPickSource: (candidate: SourceSwitchCandidate, scopeId?: number) => void = (_candidate: SourceSwitchCandidate): void => {};
  onRollbackSourceSwitch: (scopeId?: number) => void = (): void => {};

  aboutToAppear(): void { this.mounted = true; this.prepareMangaSettings(); }

  aboutToDisappear(): void {
    this.mounted = false;
    this.settingsMount += 1;
  }

  private prepareMangaSettings(): void {
    if (!this.mounted || this.contentKind !== 'manga' || this.mangaSettingsReady) return;
    const mount = this.settingsMount;
    const current = (): boolean => this.mounted && this.settingsMount === mount && this.contentKind === 'manga' &&
      ReaderRuntimeOwner.isCurrent(this.runtimeOwner);
    void this.mangaSettingsGateway.waitForMangaSettings(current).then((ready: boolean): void => {
      if (ready && current()) this.mangaSettingsReady = true;
    });
  }

  private frameStyle(): ReaderFrameStyle {
    return readerFrameStyle({ backgroundColor: this.chromeUnderlayColor, clip: false,
      alignment: 'topStart', safeArea: this.contentKind === 'manga' ? 'systemCutoutAll' : 'systemVertical',
      headerBackground: this.chromeUnderlayColor, headerTransparent: true,
      footerBackground: this.chromeUnderlayColor });
  }

  build() {
    ReaderPageScaffold({ frameStyle: this.frameStyle(), pageVisible: this.visible,
      geometry: readerEmptyPageGeometry(),
      content: (): void => { this.readingContent(); },
      overlayContent: (): void => { this.readingOverlay(); },
    }).onAreaChange((_old: Area, area: Area): void => {
      const width = readerPageAreaLength(area.width);
      const height = readerPageAreaLength(area.height);
      if (Number.isFinite(width) && width > 0) this.paneWidth = width;
      if (Number.isFinite(height) && height > 0) this.paneHeight = height;
    });
  }

  private readingContentInputEnabled(): boolean {
    const sourceSwitchCovered = this.sourceSwitchPresented || this.sourceSwitchCovered;
    return this.inputAllowed && this.visible && this.route === 'reading' && !sourceSwitchCovered;
  }

  private readingContentIsForeground(): boolean {
    return this.readingContentInputEnabled() && (this.inputCurrent?.(this.readingIdentityKey()) ?? true);
  }

  private acceptsTextInput(identity: string): boolean {
    return this.contentKind === 'text' && identity === this.readingIdentityKey() && this.readingContentIsForeground();
  }

  @Builder
  private readingContent() {
      // This stable nested layer prevents the reader component from being
      // remounted when sibling overlays appear.  Opacity 0 still receives the
      // true viewport/layout pass; `Visibility` would make the TextController
      // metrics unavailable.
      Stack({ alignContent: Alignment.TopStart }) {
        // A new source/book needs fresh gateways and lifecycle tokens. Theme,
        // font, chapter and overlay changes retain this same reading owner.
        if (this.contentKind === 'manga') {
          if (this.mangaSettingsReady) this.mangaSurface();
        } else {
        ForEach([this.readingIdentityKey()], (_identity: string) => {
        ReadingExperience({
          sourceId: this.sourceId,
          bookId: this.bookId,
          isReaderIdentityCurrent: (): boolean => _identity === this.readingIdentityKey(),
          inputCurrent: (): boolean => (this.inputCurrent?.(_identity) ?? true) && this.readingContentIsForeground(),
          bookKind: this.bookKind,
          remoteSession: this.remoteSession,
          remoteBookSeed: this.remoteBookSeed,
          entryPresentationProvider: (): ReaderRetainedPresentation | undefined =>
            _identity === this.readingIdentityKey() ? this.entryPresentationProvider() : undefined,
          sourceSwitchFailureMessage: this.sourceSwitchFailureMessage,
          sourceSwitchScopeId: this.sourceSwitchScopeId,
          onRetryFailedSourceSwitch: (scopeId?: number): void => {
            if (this.acceptsTextInput(_identity)) this.onRetryFailedSourceSwitch(scopeId);
          },
          onDismissSourceSwitchFailure: (scopeId?: number): void => {
            if (this.acceptsTextInput(_identity)) this.onDismissSourceSwitchFailure(scopeId);
          },
          resolveSourceSwitchTransactionId: (sourceId: string, bookId: string): Promise<string | undefined> =>
            _identity === this.readingIdentityKey() ?
              this.resolveSourceSwitchTransactionId(sourceId, bookId) : Promise.resolve(undefined),
          onRemoteSessionReady: (session: RemoteReadingSession): void => {
            if (_identity === this.readingIdentityKey()) this.onRemoteSessionReady(session);
          },
          sourceSwitchTransactionId: this.sourceSwitchTransactionId,
          readerSwitchPresentationOwned: this.readerSwitchPresentationOwned,
          sourceSwitchRollbackInFlight: this.sourceSwitchRollbackInFlight,
          onRollbackReaderTarget: (transactionId: string, scopeId: number): void => {
            if (this.acceptsTextInput(_identity)) this.onRollbackReaderTarget(
              { sourceId: this.sourceId, bookId: this.bookId }, transactionId, scopeId);
          },
          sourceSwitchCompletion: this.sourceSwitchCompletion,
          readingReadyGeneration: this.readingReadyGeneration,
          sourceSwitchCompletionVisible: this.readingContentIsForeground(),
          sourceSwitchPresentationVisible: this.sourceSwitchPresented,
          requestedChapterIndex: this.requestedChapterIndex,
          requestedBookmarkAnchor: this.requestedBookmarkAnchor,
          bookmarkIdentity: this.bookmarkIdentity,
          expandedLayout: this.expandedLayout,
          paneWidthHint: this.paneWidth,
          paneHeightHint: this.paneHeight,
          windowChromeActive: this.visible && this.ownsWindowChrome,
          windowChromeOverlayActive: this.visible && this.ownsWindowChrome &&
            (this.route === 'directory' || this.sourceSwitchPresented),
          bookTitle: this.bookTitle,
          bookAuthor: this.bookAuthor,
          bookCoverUrl: this.bookCoverUrl,
          sourceName: this.sourceName,
          totalChapters: this.totalChapters,
          directoryEntries: this.tocEntries,
          catalogRetryRequest: this.catalogRetryRequest,
          bookmarkLoadMessage: this.bookmarkLoadMessage,
          bookmarkRecovery: this.directoryRecovery,
          onReconcileBookmarks: (generation: number, presentationId: string): void => {
            if (this.acceptsTextInput(_identity)) this.onReconcileBookmarks(generation, presentationId);
          },
          onContinueBookmarks: (generation: number, presentationId: string): void => {
            if (this.acceptsTextInput(_identity)) this.onContinueBookmarks(generation, presentationId);
          },
          onReconcileOffline: (generation: number, presentationId: string): void => {
            if (this.acceptsTextInput(_identity)) this.onReconcileOffline(generation, presentationId);
          },
          onContinueOffline: (generation: number, presentationId: string): void => {
            if (this.acceptsTextInput(_identity)) this.onContinueOffline(generation, presentationId);
          },
          controlObscured: this.route === 'directory',
          interactionBlocked: !this.readingContentIsForeground(),
          reduceMotion: this.reduceMotion,
          onExitRequestHandler: (requestExit: ReaderExitRequest): (() => void) | undefined => {
            if (_identity !== this.readingIdentityKey()) return undefined;
            return this.onExitRequestHandler(requestExit, _identity, (): boolean => _identity === this.readingIdentityKey());
          },
          onExit: (): void => {
            if (_identity === this.readingIdentityKey()) this.onExit(_identity);
          },
          onExitCancelled: (): void => {
            if (_identity === this.readingIdentityKey()) this.onExitCancelled(_identity);
          },
          onReadingReady: (chapterIndex: number): void => {
            if (_identity === this.readingIdentityKey())
              this.onReadingReady(chapterIndex, this.sourceId, this.bookId, this.readingReadyGeneration);
          },
          onReadingCommitted: (commit: ReadingCommit): void => {
            if (_identity === this.readingIdentityKey()) this.onReadingCommitted(commit);
          },
          onReadingPrefetchActivity: (activity: ReadingPrefetchActivity): void => {
            if (_identity === this.readingIdentityKey()) this.onReadingPrefetchActivity?.(this.sourceId, this.bookId, activity);
          },
          confirmChapterPay: (title, kind, current): Promise<boolean> => this.confirmChapterPay(title, kind,
            (): boolean => _identity === this.readingIdentityKey() && current()),
          onReadingFailure: (sourceId: string, bookId: string, message: string,
            failureKind?: RemoteReadingFailureKind): void => {
            if (_identity === this.readingIdentityKey()) this.onReadingFailure(sourceId, bookId, message, failureKind);
          },
          onChapterCommitted: (chapterIndex: number, chapterTitle: string): void => {
            if (_identity === this.readingIdentityKey()) this.onChapterCommitted(chapterIndex, chapterTitle);
          },
          onOpenBookInfo: (): void => {
            if (this.acceptsTextInput(_identity)) this.onOpenBookInfo();
          },
          onOpenRulesManagement: (): void => {
            if (this.acceptsTextInput(_identity)) this.onOpenRulesManagement();
          },
          inBookshelf: this.inBookshelf,
          onOpenDownloads: (): void => {
            if (this.acceptsTextInput(_identity)) this.onOpenDownloads();
          },
          onToggleShelf: (): void => {
            if (this.acceptsTextInput(_identity)) this.onToggleShelf();
          },
          onOpenGroup: (focusId?: string): void => {
            if (this.acceptsTextInput(_identity)) this.onOpenGroup(focusId);
          },
          onSwitchSource: (focusId?: string): void => {
            if (this.acceptsTextInput(_identity)) this.onSwitchSource(focusId);
          },
          onDownloadChapter: (chapterIndex: number): void => {
            if (this.acceptsTextInput(_identity)) this.onDownloadChapter(chapterIndex);
          },
          offlineBookOperationActive: this.offlineBookOperationActive,
          onDownloadBook: (): void => {
            if (this.acceptsTextInput(_identity)) this.onDownloadBook();
          },
          onDeleteBookmarks: (bookmarkTimes: number[]): void => {
            if (this.acceptsTextInput(_identity)) this.onDeleteBookmarks(bookmarkTimes);
          },
          onDirectoryProjectionChanged: (entries: LocalReadingTocEntry[]): void => {
            if (_identity === this.readingIdentityKey()) this.onDirectoryProjectionChanged(entries, _identity);
          },
          onLoadControlBookmarks: (sourceId: string, bookId: string, isCurrent: () => boolean): Promise<void> =>
            _identity === this.readingIdentityKey() ? this.onLoadControlBookmarks(sourceId, bookId,
              (): boolean => _identity === this.readingIdentityKey() && isCurrent()) : Promise.resolve(),
          chapterStartBookmarkCreationEnabled: this.contentKind !== 'manga' && this.chapterStartBookmarkCreationEnabled,
          onCreateChapterStartBookmark: (request: ReaderDirectoryChapterStartBookmarkRequest): void => {
            if (this.acceptsTextInput(_identity)) this.onCreateChapterStartBookmark(request);
          },
          onCreateCurrentPageBookmark: (request: ReaderCurrentPageBookmarkRequest): void => {
            if (this.acceptsTextInput(_identity)) this.onCreateCurrentPageBookmark(request);
          },
          onTogglePageBookmark: (request: ReaderPageBookmarkToggleRequest): void => {
            if (this.acceptsTextInput(_identity)) this.onTogglePageBookmark(request);
          },
        })
          .width('100%')
          .height('100%')
          .opacity(this.route === 'reading' || this.route === 'directory' ? 1 : 0);
        }, (identity: string): string => identity);
        }
      }
      .width('100%')
      .height('100%')
      // Preserve layout and the reader owner while a sibling owns input.
      .id(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'reader-body'))
      .focusable(this.readingContentInputEnabled())
      .enabled(this.readingContentInputEnabled())
      .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'main-input', id: 'reader-body' } as LayoutInvariantTag : undefined)
      .accessibilityLevel(this.readingContentInputEnabled() ? 'auto' : 'no-hide-descendants')
      .customProperty('readerLayoutDebugExcluded', !this.readingContentInputEnabled())
      .hitTestBehavior(this.readingContentInputEnabled() ? HitTestMode.Transparent : HitTestMode.None);

  }

  @Builder
  private readingOverlay() {
      if (this.route === 'directory') {
        ReaderDirectoryDestination({ reduceMotion: this.reduceMotion,
          opening: this.directoryOpening, isOpeningCurrent: this.isDirectoryOpeningCurrent,
          headerTopSafeInset: this.retainedDirectorySafeTop(),
          catalogContext: 'reader', contentKind: this.contentKind,
          sourceId: this.sourceId, bookId: this.bookId, bookKind: this.bookKind ?? '', bookTitle: this.bookTitle,
          chapterTitle: this.directoryChapterTitle, entries: this.tocEntries,
          catalogMessage: this.catalogMessage, catalogBusy: this.catalogBusy,
          currentChapterIndex: this.directoryCurrentChapterIndex,
          currentChapterOffsetScalar: this.directoryCurrentChapterOffsetScalar,
          currentPageOrdinal: this.directoryCurrentPageOrdinal, currentPageTotal: this.directoryCurrentPageTotal,
          directoryRecovery: this.directoryRecovery,
          onReconcileBookmarks: this.onReconcileBookmarks, onContinueBookmarks: this.onContinueBookmarks,
          onReconcileOffline: this.onReconcileOffline, onContinueOffline: this.onContinueOffline,
          mangaDownloadEnabled: this.mangaDownloadEnabled,
          onLoadDownloadActions: this.onLoadMangaDownloadActions, onDownloadAction: this.onMangaDownloadAction,
          interactive: this.inputAllowed && this.visible && !this.sourceSwitchPresented && !this.sourceSwitchCovered,
          offlineBookOperationActive: this.offlineBookOperationActive,
          onSelectChapter: this.onSelectChapter, onSelectNavigationTarget: this.onSelectNavigationTarget,
          onSelectBookmark: this.onSelectBookmark, bookmarkIdentity: this.bookmarkIdentity,
          onDownloadChapter: this.onDownloadChapter, onDownloadBook: this.onDownloadBook, onClearBookOffline: this.onClearBookOffline,
          onOpenCacheManagement: this.onOpenDownloads,
          onDeleteBookmarks: this.onDeleteBookmarks, chapterStartBookmarkCreationEnabled: this.chapterStartBookmarkCreationEnabled,
          onCreateChapterStartBookmark: this.onCreateChapterStartBookmark,
          onSwitchSource: this.onSwitchSource, onBack: this.onCloseDirectory, onSystemBack: this.onDirectorySystemBack,
          onTemporaryBackBridge: this.onDirectoryBackBridge,
          onRetryCatalog: this.onRetryCatalog,
        });
      }

      if (this.sourceSwitchPresented) {
        this.sourceSwitchOverlayContent();
      }
      this.overlayStatusBarUnderlay();
  }

  @Builder
  private sourceSwitchOverlayContent() {
    SourceSwitchPanel({
      showing: this.sourceSwitchVisible, surface: this.sourceSwitchSurface,
      scopeId: this.sourceSwitchScopeId, state: this.sourceSwitchState,
      actionDecision: this.sourceSwitchActionDecision,
      currentSourceId: this.sourceId, bookTitle: this.bookTitle, author: this.bookAuthor, coverUrl: this.bookCoverUrl,
      currentSourceName: this.sourceName, latestChapterTitle: this.latestChapterTitle,
      currentChapterTitle: this.directoryChapterTitle, reduceMotion: this.reduceMotion,
      contentKind: this.contentKind, allowCancelWhileSwitching: this.allowCancelSourceSwitchWhilePreparing,
      interactive: this.inputAllowed && this.visible && !this.sourceSwitchCovered,
      onStop: this.onStopSourceSwitch, onClose: this.onCloseSourceSwitch,
      onRetry: this.onRetrySourceSwitch, onRefresh: this.onRefreshSourceSwitch,
      onSelectCandidate: this.onPickSource, onRollback: this.onRollbackSourceSwitch,
    });
  }

  @Builder
  private mangaSurface() {
    ForEach([this.mangaIdentityKey()], (_identity: string) => {
      MangaReadingSurface({
        inputCurrent: (): boolean => this.acceptsMangaInput(_identity),
        windowChromeActive: this.visible && this.ownsWindowChrome,
        windowChromeOverlayActive: this.visible && this.ownsWindowChrome &&
          (this.route === 'directory' || this.sourceSwitchPresented || this.sourceSwitchCovered),
        interactionBlocked: !this.readingContentInputEnabled(),
        isReaderIdentityCurrent: (): boolean => this.isMangaSurfaceCurrent(_identity),
        retainPreparationOnDisappear: (): boolean => this.keepsMangaReadingSession(_identity),
        reduceMotion: this.reduceMotion,
        offline: this.requestedMangaOfflineChapterId !== undefined ||
          ReaderRuntimeOwner.current().mangaProbes.network?.matches(this.sourceId, this.bookId) === true ||
          (this.remoteSession?.acquisitionMode === 'offline' && this.remoteSession?.requiresContextRefresh !== true),
        settingsGateway: this.mangaSettingsGateway,
        bookTitle: this.bookTitle, sourceName: this.sourceName, inBookshelf: this.inBookshelf,
        downloadEnabled: this.mangaDownloadEnabled,
        directoryRecovery: this.directoryRecovery,
        onReconcileOffline: (generation: number, presentation: string): void => {
          if (this.acceptsMangaInput(_identity)) this.onReconcileOffline(generation, presentation);
        },
        onContinueOffline: (generation: number, presentation: string): void => {
          if (this.acceptsMangaInput(_identity)) this.onContinueOffline(generation, presentation);
        },
        directoryProjection: this.tocEntries,
        directoryCurrentChapterIndex: this.directoryCurrentChapterIndex,
        onLoadDownloadActions: (chapterIndex?: number): Promise<MangaDownloadAction[]> =>
          this.acceptsMangaInput(_identity) ? this.onLoadMangaDownloadActions(chapterIndex) : Promise.resolve([]),
        onDownloadAction: (action: MangaDownloadActionId, chapterIndex?: number): Promise<void> =>
          this.acceptsMangaInput(_identity) ? this.onMangaDownloadAction(action, chapterIndex) : Promise.resolve(),
        onDetail: (): void => { if (this.acceptsMangaInput(_identity)) this.onOpenBookInfo(); },
        onOpenDownloads: (): void => { if (this.acceptsMangaInput(_identity)) this.onOpenDownloads(); },
        onToggleShelf: (): void => { if (this.acceptsMangaInput(_identity)) this.onToggleShelf(); },
        onSelectDirectoryTarget: (chapterIndex: number, directoryTargetProof?: ReaderDirectoryTargetProof): void => {
          if (!this.acceptsMangaInput(_identity)) return;
          if (directoryTargetProof === undefined) this.onSelectChapter(chapterIndex);
          else this.onSelectNavigationTarget(chapterIndex, 0, undefined, directoryTargetProof);
        },
        onSwitchSource: (focusId?: string): void => { if (this.acceptsMangaInput(_identity)) this.onSwitchSource(focusId); },
        onLoginSource: (): Promise<void> => this.acceptsMangaInput(_identity) ?
          this.onMangaLogin() : Promise.reject(new Error('MANGA_SESSION_CANCELLED')),
        confirmChapterPay: (title, kind, current): Promise<boolean> => this.confirmChapterPay(title, kind,
          (): boolean => this.isMangaSurfaceCurrent(_identity) && current()),
        onSaveFailure: (message: string): void => {
          if (this.isMangaSurfaceCurrent(_identity)) this.onReadingFailure(this.sourceId, this.bookId, message);
        },
        runtime: ReaderRuntimeOwner.current(), sourceId: this.sourceId, bookId: this.bookId,
        chapterIndex: this.requestedChapterIndex,
        startAtChapterFirst: this.mangaStartAtChapterFirst,
        directoryTargetProof: this.requestedMangaDirectoryTargetProof,
        expectedOfflineChapterId: this.requestedMangaOfflineChapterId,
        remoteSession: this.remoteSession, remoteBookSeed: this.remoteBookSeed,
        onRemoteSessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean): void => {
          if (this.isMangaSurfaceCurrent(_identity)) this.onRemoteSessionReady(session, refreshDirectoryDisplay);
        },
        onChapterCommitted: (index: number, title: string): void => this.onMangaChapterReady(_identity, index, title),
        onAdjacentChapterCommitted: (index: number, title: string): void => this.onMangaAdjacentChapterReady(_identity, index, title),
        onBack: (): void => { if (this.isMangaSurfaceCurrent(_identity)) this.onExit(this.readingIdentityKey()); },
        onExitCancelled: (): void => {
          if (this.isMangaSurfaceCurrent(_identity)) this.onExitCancelled(this.readingIdentityKey());
        },
        onExitRequestHandler: (requestExit: ReaderExitRequest): (() => void) | undefined => {
          if (!this.isMangaSurfaceCurrent(_identity)) return undefined;
          return this.onExitRequestHandler(requestExit, this.readingIdentityKey(),
            (): boolean => this.isMangaSurfaceCurrent(_identity), this.mangaChapterRequestGeneration);
        },
        onChapter: (direction: number): void => {
          if (this.acceptsMangaInput(_identity)) this.selectAdjacentMangaChapter(direction);
        },
      })
    }, (identity: string): string => identity)
  }

  private mangaIdentityKey(): string {
    return JSON.stringify([this.sourceId, this.bookId, this.readingReadyGeneration,
      this.mangaChapterRequestGeneration]);
  }

  private isMangaSurfaceCurrent(identity: string): boolean {
    return this.contentKind === 'manga' && identity === this.mangaIdentityKey();
  }

  private acceptsMangaInput(identity: string): boolean {
    return this.isMangaSurfaceCurrent(identity) && this.readingContentIsForeground();
  }

  private keepsMangaReadingSession(identity: string): boolean {
    const previous = JSON.parse(identity) as (string | number | null)[];
    return this.contentKind === 'manga' && (this.route === 'reading' || this.route === 'directory') &&
      previous[0] === this.sourceId && previous[1] === this.bookId;
  }

  private onMangaChapterReady(identity: string, chapterIndex: number, chapterTitle: string): void {
    if (this.contentKind !== 'manga' || identity !== this.mangaIdentityKey() ||
      !Number.isSafeInteger(chapterIndex) || chapterIndex < 0 ||
      (this.requestedChapterIndex !== undefined && this.requestedChapterIndex !== chapterIndex)) return;
    this.onChapterCommitted(chapterIndex, chapterTitle);
    this.onReadingReady(chapterIndex, this.sourceId, this.bookId, this.readingReadyGeneration);
  }

  private isMangaChapterNavigable(chapterIndex: number): boolean {
    if (this.tocEntries.length > 0) {
      return this.tocEntries.some(entry => entry.index === chapterIndex && entry.navigable !== false);
    }
    const entries = this.remoteSession?.entries;
    if (entries === undefined || entries.length === 0) return false;
    return entries.some(entry => entry.index === chapterIndex && entry.navigable !== false && entry.url.trim().length > 0);
  }

  private selectAdjacentMangaChapter(direction: number): void {
    if (direction !== -1 && direction !== 1) return;
    const targetIndex = this.requestedChapterIndex ?? this.directoryCurrentChapterIndex;
    if (this.tocEntries.length > 0) {
      const current = this.tocEntries.findIndex(entry => entry.index === targetIndex);
      if (current < 0) return;
      // A historical cached group can be resumed without becoming selectable.
      for (let next = current + direction; next >= 0 && next < this.tocEntries.length; next += direction) {
        if (this.tocEntries[next].navigable !== false) { this.onSelectChapter(this.tocEntries[next].index); return; }
      }
      return;
    }
    const entries = this.remoteSession?.entries;
    if (entries === undefined || entries.length === 0) return;
    const current = entries.findIndex(entry => entry.index === targetIndex);
    if (current < 0) return;
    for (let next = current + direction; next >= 0 && next < entries.length; next += direction) {
      if (entries[next].navigable !== false && entries[next].url.trim().length > 0) {
        this.onSelectChapter(entries[next].index);
        return;
      }
    }
  }

  private onMangaAdjacentChapterReady(identity: string, chapterIndex: number, chapterTitle: string): void {
    if (this.contentKind !== 'manga' || identity !== this.mangaIdentityKey() ||
      !Number.isSafeInteger(chapterIndex) || !this.isMangaChapterNavigable(chapterIndex)) return;
    // An internal transfer retains its Surface. Explicit directory/source
    // requests still increment mangaChapterRequestGeneration and remount it.
    this.onAdjacentChapterCommitted(chapterIndex, chapterTitle);
    this.onReadingReady(chapterIndex, this.sourceId, this.bookId, this.readingReadyGeneration);
  }

  private readingIdentityKey(): string {
    return JSON.stringify([this.sourceId, this.bookId, this.readingReadyGeneration]);
  }

  private chromeMetrics(_revision: number): ReaderWindowMetricsSnapshot {
    return ReaderWindowCoordinator.metrics();
  }

  private retainedDirectorySafeTop(): number {
    return this.expandedLayout ? -1 : readerStableContentSafeTop(this.chromeMetrics(this.windowMetricsRevision));
  }

  private retainedDirectoryHasNativeTitle(): boolean {
    return !this.expandedLayout && readerHarmonyCapabilities().nativeNavigation &&
      isReaderNativeChromeStyle(this.navigationPreferences);
  }

  @Builder
  private overlayStatusBarUnderlay() {
    // Sibling directory and source-switch surfaces can paint over the band's
    // child in ReadingExperience. Repaint above those surfaces with the same
    // owner-requested color; do not derive an independent application tone.
    if (this.contentKind !== 'manga' && this.visible && this.ownsWindowChrome && this.route === 'directory' &&
      !this.sourceSwitchPresented && !this.retainedDirectoryHasNativeTitle()) {
      ReaderStatusBarPaper({
        theme: this.chromePaperThemeId,
        fallbackColor: this.chromeUnderlayColor,
        viewportWidth: this.paneWidth > 0 ? this.paneWidth : this.chromeMetrics(this.windowMetricsRevision).windowRect.width,
        viewportHeight: this.paneHeight > 0 ? this.paneHeight : this.chromeMetrics(this.windowMetricsRevision).windowRect.height,
        statusRect: this.chromeMetrics(this.windowMetricsRevision).statusBarRect,
        expanded: readerWidthClassWithHint(this.paneWidth > 0 ? this.paneWidth : this.chromeMetrics(this.windowMetricsRevision).windowRect.width,
          this.expandedLayout) === 'expanded',
      }).zIndex(10).hitTestBehavior(HitTestMode.None)
        .id('reader-overlay-status-bar-underlay');
    }
  }
}
