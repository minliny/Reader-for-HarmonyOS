import { common } from '@kit.AbilityKit';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderActionMenuSurface, type ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { detailChapterPreview } from '../presentation/DetailChapterPreview';
import { resolveReadingDetailShelfAction, type ReadingDetailShelfAction } from '../presentation/ReadingDetailShelfActionPolicy';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { bookAuthorLabel } from '../../../app/library/BookAuthorMetadata';
import { bookIntroText } from '../../../app/library/BookIntroText';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import { ReaderDocumentSaveHost, type ReaderDocumentSaveResult } from '../application/ReadingPlatformBridge';
import { readerCanShareOriginal, readerOriginalBookExtension, type ReaderShareResult, type RetainedShareFile } from '../application/ReaderShareActions';
import { readerDocumentSaveMessage, readerShareMessage, readerSystemShareActions } from './ReaderSharePresentation';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_INVARIANT_PROPERTY } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../../ui/layout/LayoutInvariantEvaluator';
import { READER_DETAIL_TRANSITION_HEADER, readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { registerReaderFonts } from '../../../ui/foundation/ReaderFonts';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { DetailDirectoryFocusFrame, buildDetailMenuActions, detailBookIsAvailable, detailChapterCountText,
  detailChapterEmptyText, detailReadingActionText, type DetailDirectoryFocusContext } from './LocalBookDetailModel';

@Component
export struct LocalBookDetail {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('onShareForegroundChanged') private appForeground: boolean = true;
  @StorageProp('readerReduceMotion') private appReduceMotion: boolean = false;
  @Prop @Watch('onBookChanged') book: ReadingBookDetail;
  @Prop @Watch('onTocChanged') toc: LocalReadingTocEntry[] = [];
  @Prop sourceSwitchEnabled: boolean = false;
  @Prop groupEnabled: boolean = false;
  @Prop downloadsEnabled: boolean = false;
  @Prop @Watch('refreshChapterPreview') currentChapterIndex: number = -1;
  @Prop readingEnabled: boolean = true;
  @Prop readingBlockedReason: string = '';
  @Prop inBookshelf: boolean = true;
  @Prop removalEnabled: boolean = true;
  @Prop removing: boolean = false;
  @Prop adding: boolean = false;
  @Prop cancellingAdd: boolean = false;
  @Prop @Watch('onShelfMessageChanged') shelfMessage: string = '';
  @Prop @Watch('onDirectoryFocusIdentityChanged') admissionIdentity: string = '';
  @Prop @Watch('onDirectoryFocusContextChanged') directoryFocusContext: DetailDirectoryFocusContext = 'detail';
  @Prop loadingMessage: string = '';
  @Prop catalogBusy: boolean = false;
  @Prop headerTopSafeInset: number = -1;
  isDetailActionCurrent: () => boolean = (): boolean => true;
  retainedShareFile: RetainedShareFile | undefined = undefined;
  captureDocumentSave: (() => (() => boolean)) | undefined = undefined;
  onContinue: () => void = (): void => {};
  onSelectChapter: (index: number) => void = (_index: number): void => {};
  onOpenDirectory: () => void = (): void => {};
  onRetryCatalog: () => void = (): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onOpenDownloads: () => void = (): void => {};
  onOpenGroup: (focusId: string) => void = (_focusId: string): void => {};
  onMoreBack: (handler: (() => boolean) | undefined, lease: string) => void =
    (_handler: (() => boolean) | undefined, _lease: string): void => {};
  onRemove: (identity?: string) => void = (_identity?: string): void => {};
  onCancelAdd: (identity?: string) => void = (_identity?: string): void => {};
  onBack: () => void = (): void => {};
  @State private introExpanded: boolean = false;
  @State private previewChapters: LocalReadingTocEntry[] = [];
  @State private moreOpen: boolean = false;
  @State private moreSheetId: string = '';
  private moreRevision: number = 0;
  private moreRestoreFocus: boolean = false;
  private pendingMoreAction: string = '';
  private shownBookIdentity: string = '';
  @State private failedCoverUrls: string[] = [];
  private mounted: boolean = false;
  private shareGeneration: number = 0;
  private saveGeneration: number = 0;
  private savePresentationIdentity: string = '';
  @State private shareBusy: boolean = false;
  @State private savingOriginal: boolean = false;
  private pendingDirectoryFocus: string = '';
  private directoryFocusGeneration: number = 0;
  private lastShelfFeedback: string = '';

  aboutToAppear(): void {
    this.mounted = true;
    registerReaderFonts(this.getUIContext().getFont());
    this.onBookChanged();
    this.onShelfMessageChanged();
  }

  aboutToDisappear(): void {
    this.closeMore(false);
    this.mounted = false;
    this.retireShareAction();
    this.retireSaveOriginal();
    this.cancelDirectoryFocusRestore();
    this.transientFeedback.reset();
  }

  private onBookChanged(): void {
    this.onDirectoryFocusIdentityChanged();
    const identity = this.detailScrollIdentity();
    if (identity !== this.shownBookIdentity) {
      this.shownBookIdentity = identity;
      this.failedCoverUrls = [];
      this.introExpanded = false;
    }
    this.refreshChapterPreview();
  }

  private refreshChapterPreview(): void {
    this.previewChapters = detailChapterPreview(this.toc, this.currentChapterIndex, this.book.contentKind === 'manga');
  }

  private onTocChanged(): void { this.refreshChapterPreview(); }

  private readingEnabledNow(): boolean { return this.detailKindConfirmed() && this.readingActionAvailable(); }

  @Builder
  private detailCover() {
    if (this.displayCoverUrl() !== undefined) {
      Image(this.displayCoverUrl() as string).width(104).height(142).objectFit(ImageFit.Cover).borderRadius(8)
        .autoResize(true).sourceSize({ width: Math.round(this.getUIContext().vp2px(104)),
          height: Math.round(this.getUIContext().vp2px(142)) }).onError(this.coverErrorHandler(this.displayCoverUrl()));
    } else {
      NoCoverCover({ coverWidth: 104, coverHeight: 142, glyph: this.book.title,
        kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
        author: bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion) });
    }
  }

  @Builder
  private hero() {
    Row({ space: 14 }) {
      this.detailCover();
      Column({ space: 7 }) {
        Text(this.book.title).fontSize(22).fontWeight(FontWeight.Bold).id('detail-book-title')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion)).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        if ((this.book.lastChapter ?? '').length > 0) {
          Text('最新：' + this.book.lastChapter).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        if (this.sourceSwitchEnabled && this.book.sourceId !== 'local') {
          ReaderButton({ label: this.book.sourceName || '换源', variant: 'tonal', visualSize: 'small', controlHeight: 32,
            scheme: this.appThemeScheme,
            focusId: sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'),
            actionEnabled: this.acceptsDetailInput() && !this.removing, onAction: (): void => {
              if (this.acceptsDetailInput() && this.sourceSwitchEnabled && !this.removing) {
                this.onSwitchSource(sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-source'));
              }
            } });
        } else {
          Text(this.book.sourceId === 'local' ? '本地文件' : this.book.sourceName)
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
    }.width('100%').alignItems(VerticalAlign.Top);
  }

  @Builder
  private documents() {
    Column({ space: 12 }) {
      this.hero();
      Text('内容简介').fontSize(17).fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
      Text(this.displayIntro() || '暂无简介').fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
        .maxLines(this.introExpanded ? 2147483647 : 4).textOverflow({ overflow: TextOverflow.Ellipsis });
      if (this.displayIntro().length > 70) {
        ReaderButton({ label: this.introExpanded ? '收起' : '展开', scheme: this.appThemeScheme,
          onAction: (): void => { if (this.acceptsDetailInput()) this.introExpanded = !this.introExpanded; } });
      }
      Row({ space: 8 }) {
        Text(detailChapterCountText(this.toc, this.book.contentKind === 'manga')).layoutWeight(1)
          .fontSize(17).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderButton({ label: '完整目录', variant: 'tonal', visualSize: 'small', controlHeight: 34,
          scheme: this.appThemeScheme, focusId: this.directoryFocusKey(),
          actionEnabled: this.acceptsDetailInput() && !this.removing,
          onAction: (): void => { if (this.acceptsDetailInput() && !this.removing) this.onOpenDirectory(); } });
      }.width('100%');
      if (this.previewChapters.length === 0 || this.catalogBusy) {
        ReaderPageState({ variant: 'inline', loading: this.catalogBusy,
          message: detailChapterEmptyText(this.loadingMessage, this.readingEnabled, this.readingBlockedReason),
          actionLabel: !this.catalogBusy && !this.readingEnabled ? '重试加载' : '',
          onAction: (): void => { if (this.acceptsDetailInput() && !this.removing) this.onRetryCatalog(); } });
      }
      ForEach(this.previewChapters, (entry: LocalReadingTocEntry): void => {
        ReaderButton({ label: entry.title, scheme: this.appThemeScheme, focusId: `reader-detail-preview-${entry.index}`,
          actionEnabled: this.readingEnabledNow() && entry.navigable !== false, layout: 'full',
          selectionSemantic: true, primary: entry.index === this.currentChapterIndex,
          onAction: (): void => {
            if (this.acceptsDetailInput() && this.readingEnabledNow() &&
              this.previewChapters.some((item: LocalReadingTocEntry): boolean => item.index === entry.index &&
                item.title === entry.title && item.navigable !== false)) this.onSelectChapter(entry.index);
          } });
      }, (entry: LocalReadingTocEntry): string => JSON.stringify([entry.index, entry.title, entry.navigable]));
      if (!this.detailBookAvailable()) {
        ReaderPageState({ title: '书籍已移出书架', message: this.shelfMessage || '请返回书架重新导入本地文件后继续阅读。' });
      }
    }.width('100%').constraintSize({ maxWidth: 680 }).alignItems(HorizontalAlign.Start).padding({ top: 12, bottom: 12 });
  }

  @Builder
  private actionDock() {
    if (this.detailKindConfirmed()) {
      Row({ space: 12 }) {
        ReaderButton({ label: this.shelfActionLabel(), variant: 'tonal', visualSize: 'large', layout: 'equal',
          scheme: this.appThemeScheme, focusId: `reader-detail-shelf-action:${this.shelfActionLabel()}`,
          layoutInvariantTag: READER_LAYOUT_DEBUG_BUILD
            ? { role: 'key-control', id: 'detail-shelf', busy: this.shelfAction().busy, unavailable: !this.shelfActionAvailable() } as LayoutInvariantTag
            : undefined,
          actionEnabled: this.shelfActionAvailable(), isBusy: this.shelfAction().busy,
          onAction: (): void => { if (this.acceptsDetailInput()) this.commitShelfAction(this.admissionIdentity); } });
        ReaderButton({ label: this.readingActionLabel(), variant: 'primary', visualSize: 'large', layout: 'equal',
          scheme: this.appThemeScheme, focusId: 'reader-detail-primary-action',
          layoutInvariantTag: READER_LAYOUT_DEBUG_BUILD
            ? { role: 'key-control', id: 'detail-read', busy: this.removing, unavailable: !this.readingEnabledNow() } as LayoutInvariantTag
            : undefined,
          primary: true, actionEnabled: this.readingEnabledNow(),
          onAction: (): void => { if (this.acceptsDetailInput() && this.readingEnabledNow()) this.onContinue(); } });
      }.width('100%').padding(8).justifyContent(FlexAlign.Center)
        .customProperty(READER_LAYOUT_INVARIANT_PROPERTY, READER_LAYOUT_DEBUG_BUILD
          ? { role: 'primary-dock', id: 'detail-dock' } as LayoutInvariantTag : undefined);
    }
  }

  @Builder
  private detailContent() {
    if (this.detailKindConfirmed()) this.documents();
    else this.kindPreparationContent();
  }

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
      ReaderStandardPage({ headerTopSafeInset: Math.max(0, this.headerTopSafeInset), floatingHeader: true,
        footerMode: 'floatingActionBar', header: (): void => this.detailHeader(),
        content: (): void => { this.detailContent(); }, footer: (): void => this.actionDock(),
      }).id(ReaderUIVerificationProbe.enabled() ? 'reader-book-detail-verification' : '')
        .accessibilityLevel(this.moreSheetId.length > 0 ? 'no-hide-descendants' : 'auto')
        .onTouch((event: TouchEvent): void => {
          if (event.type === TouchType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        })
        .onKeyEvent((event: KeyEvent): void => {
          if (event.type === KeyType.Down && this.acceptsDetailInput()) this.cancelDirectoryFocusRestore();
        });
      if (this.moreSheetId.length > 0) {
        ForEach([this.moreSheetId], (id: string): void => {
          ReaderBottomSheet({ visible: this.moreOpen, specId: 'bookshelf-book-action',
            surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth, scheme: this.appThemeScheme,
            reduceMotion: this.appReduceMotion, nativeId: 'reader-detail-more-sheet', drainPendingClose: true,
            content: (): void => this.detailMoreMenu(id),
            onRequestClose: (): void => { if (id === this.moreSheetId) this.closeMore(true); },
            onClosed: (): void => this.finishMoreSheet(id) });
        }, (id: string): string => id);
      }
    }.width('100%').height('100%');
  }

  @Builder
  private kindPreparationContent() {
    ReaderPageState({ title: this.book.contentKind === 'audio' ? '暂不支持此类阅读' :
      this.catalogBusy ? '正在确认书籍类型…' : '书籍类型尚未确认',
      message: this.catalogBusy ? '' : this.loadingMessage || this.readingBlockedReason,
      loading: this.book.contentKind !== 'audio' && this.catalogBusy,
      actionLabel: this.book.contentKind === undefined && !this.catalogBusy ? '重试' : '',
      onAction: (): void => { if (this.acceptsDetailInput() && !this.catalogBusy) this.onRetryCatalog(); } });
  }

  @Builder
  private detailMoreMenu(id: string) {
    ReaderActionMenuSurface({ variant: 'bookshelf', scheme: this.appThemeScheme, actions: this.detailMenuActions(),
      actionIdPrefix: 'reader-detail-', reduceMotion: this.appReduceMotion, onAction: (action: string): void => this.chooseMoreAction(action, id) });
  }

  private displayIntro(): string { return bookIntroText(this.book.intro); }

  private detailKindConfirmed(): boolean {
    return this.book.contentKind === 'text' || this.book.contentKind === 'manga' ||
      (this.book.sourceId === 'local' && this.book.contentKind === undefined);
  }

  private shareActionAvailable(): boolean {
    return this.appForeground && !this.shareBusy && !this.savingOriginal && this.acceptsDetailInput() && this.detailBookAvailable();
  }

  private async saveOriginalBook(): Promise<void> {
    const book = this.book;
    const retained = this.retainedShareFile;
    const extension = readerOriginalBookExtension(book);
    if (!this.shareActionAvailable() || !readerCanShareOriginal(book) || retained === undefined || extension === undefined) return;
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
    const identity = this.detailScrollIdentity();
    const generation = ++this.saveGeneration;
    const routeCurrent = this.captureDocumentSave?.() ?? this.isDetailActionCurrent;
    const current = (): boolean => generation === this.saveGeneration && this.mounted && routeCurrent() && this.detailBookAvailable() &&
      this.detailScrollIdentity() === identity;
    this.savingOriginal = true;
    let result: ReaderDocumentSaveResult = 'failed';
    try {
      const path = await retained(book.bookId, current);
      if (context !== undefined && path !== undefined && current()) {
        result = await new ReaderDocumentSaveHost(context).saveOriginal(path, book.title, extension, current);
      }
    } catch (_) { /* The retained bytes were unavailable for this request. */ }
    finally {
      if (generation === this.saveGeneration) {
        this.savingOriginal = false;
      }
    }
    const message = readerDocumentSaveMessage(result, '原书');
    if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
  }

  private async runShareAction(action: 'book' | 'copy' | 'file'): Promise<void> {
    if (!this.shareActionAvailable()) return;
    const identity = this.detailScrollIdentity();
    const generation = ++this.shareGeneration;
    const current = (): boolean => generation === this.shareGeneration && this.appForeground &&
      this.acceptsDetailInput() && this.detailBookAvailable() && this.detailScrollIdentity() === identity;
    const actions = readerSystemShareActions(() => this.getUIContext(), this.moreFocusKey());
    const book = this.book;
    const retained = this.retainedShareFile;
    this.shareBusy = true;
    try {
      let result: ReaderShareResult;
      switch (action) {
        case 'book': result = await actions.shareBook(book, current); break;
        case 'copy': result = actions.copyBook(book, current); break;
        case 'file':
          if (retained === undefined) return;
          result = await actions.shareFile(book, retained, current);
          break;
      }
      const message = readerShareMessage(result, action === 'copy' ? '已复制书籍信息' : undefined);
      if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
    } finally {
      if (generation === this.shareGeneration) this.shareBusy = false;
    }
  }

  private retireShareAction(): void {
    this.shareGeneration += 1;
    this.shareBusy = false;
  }

  private retireSaveOriginal(): void {
    this.saveGeneration += 1;
    this.savingOriginal = false;
  }

  private onShareForegroundChanged(): void {
    if (!this.appForeground) {
      this.closeMore(false);
      this.retireShareAction();
    }
  }

  private detailScrollIdentity(): string {
    return `${this.admissionIdentity}\u0000${this.book.sourceId}\u0000${this.book.bookId}`;
  }

  private directoryFocusKey(): string {
    return `reader-detail-directory:${JSON.stringify([this.admissionIdentity, this.book.sourceId, this.book.bookId])}`;
  }

  private detailBackFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-back'); }

  private acceptsDetailInput(): boolean {
    return this.mounted && this.directoryFocusContext === 'detail' && this.isDetailActionCurrent();
  }

  private onDirectoryFocusContextChanged(): void {
    const generation = ++this.directoryFocusGeneration;
    if (!this.mounted) return;
    // An inactive interval cancels the frame, but preserves this directory's return target.
    if (this.directoryFocusContext === 'directory') this.pendingDirectoryFocus = this.directoryFocusKey();
    if (this.directoryFocusContext !== 'detail') {
      this.closeMore(false);
      this.retireShareAction();
      this.transientFeedback.reset();
      return;
    }
    if (this.pendingDirectoryFocus.length > 0) this.restoreDirectoryFocus(generation, this.pendingDirectoryFocus, true);
  }

  private onDirectoryFocusIdentityChanged(): void {
    const identity = this.detailScrollIdentity();
    if (this.savePresentationIdentity !== identity) {
      this.savePresentationIdentity = identity;
      this.retireSaveOriginal();
    }
    if (this.moreSheetId.length > 0 && !this.moreSheetId.startsWith(`${identity}:`)) this.closeMore(false);
    this.retireShareAction();
    if (this.pendingDirectoryFocus.length > 0 && this.pendingDirectoryFocus !== this.directoryFocusKey()) {
      this.cancelDirectoryFocusRestore();
    }
  }

  private cancelDirectoryFocusRestore(): void {
    if (this.pendingDirectoryFocus.length === 0) return;
    this.pendingDirectoryFocus = '';
    this.directoryFocusGeneration += 1;
  }

  private restoreDirectoryFocus(generation: number, target: string, canRetry: boolean): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new DetailDirectoryFocusFrame((): void => {
        if (!this.acceptsDetailInput() || generation !== this.directoryFocusGeneration ||
          target !== this.pendingDirectoryFocus || target !== this.directoryFocusKey()) return;
        if (!this.removing) {
          try {
            context.getFocusController().requestFocus(target);
            this.pendingDirectoryFocus = '';
            return;
          } catch (_unavailableTarget) {
            if (canRetry) { this.restoreDirectoryFocus(generation, target, false); return; }
          }
        }
        this.pendingDirectoryFocus = '';
        try { context.getFocusController().requestFocus(this.detailBackFocusKey()); } catch (_unavailableBack) { /* Detail back button may be unmounted; focus restoration is best-effort. */ }
      }));
    } catch (_unmounted) { /* Detail page may be unmounted before the focus frame can be scheduled. */ }
  }

  @Builder
  private detailHeader() {
    PageBackBar({ title: '书籍详情', floating: true, elevation: 'raised', material: 'veil',
      centered: true, backFocusId: this.detailBackFocusKey(),
      trailing: (): void => { this.detailMoreTrigger(); },
      onBack: (): void => { if (this.moreOpen) this.closeMore(true); else this.onBack(); } })
      .id(readerTransitionsEnabled() ? READER_DETAIL_TRANSITION_HEADER : undefined);
  }

  @Builder
  private detailMoreTrigger() {
    ReaderIconButton({ icon: this.appThemeScheme === 'night' ? $r('app.media.rc_dots_theme_night') : $r('app.media.rc_dots'), specId: 'toolbar-standard',
      accessibilityLabel: '更多操作', focusId: this.moreFocusKey(), actionScope: this.admissionIdentity,
      actionEnabled: this.detailKindConfirmed() && this.acceptsDetailInput(),
      selectionState: this.moreOpen ? 'selected' : 'none',
      onTap: (): void => { if (this.moreOpen) this.closeMore(true); else this.openMore(); } });
  }

  private moreFocusKey(): string { return sourceSwitchTriggerFocusId(this.book.sourceId, this.book.bookId, 'detail-more'); }

  private openMore(): void {
    if (!this.acceptsDetailInput() || !this.detailKindConfirmed() || this.moreOpen || this.moreSheetId.length > 0) return;

    const revision = ++this.moreRevision;
    const lease = `${this.detailScrollIdentity()}:${revision}`;
    this.moreSheetId = lease;
    this.moreRestoreFocus = false;
    this.pendingMoreAction = '';
    this.moreOpen = true;
    this.onMoreBack((): boolean => {
      if (this.moreSheetId !== lease || !this.acceptsDetailInput()) return false;
      if (this.moreOpen) this.closeMore(true);
      return true;
    }, lease);
  }

  private closeMore(restoreFocus: boolean): void {
    if (restoreFocus && !this.moreOpen) return;
    this.moreRevision += 1;
    this.pendingMoreAction = '';
    this.moreRestoreFocus = restoreFocus;
    this.moreOpen = false;
    if (!restoreFocus) this.retireMoreSheet();
  }

  private retireMoreSheet(): void {
    const lease = this.moreSheetId;
    this.moreSheetId = '';
    if (lease.length > 0) this.onMoreBack(undefined, lease);
  }

  private finishMoreSheet(id: string): void {
    if (id.length === 0 || id !== this.moreSheetId) return;
    const action = this.pendingMoreAction;
    const restoreFocus = this.moreRestoreFocus;
    const revision = this.moreRevision;
    this.pendingMoreAction = '';
    this.moreRestoreFocus = false;
    this.moreOpen = false;
    this.retireMoreSheet();
    if (!this.acceptsDetailInput()) return;
    if (action.length > 0) this.runMoreAction(action);
    else if (restoreFocus) this.scheduleMoreFocus(revision, this.moreFocusKey());
  }

  private scheduleMoreFocus(revision: number, id: string): void {
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new DetailDirectoryFocusFrame((): void => {
        if (!this.acceptsDetailInput() || revision !== this.moreRevision) return;
        try { context.getFocusController().requestFocus(id); } catch (_) { /* More-menu trigger may be gone after the revision settles; focus is best-effort. */ }
      }));
    } catch (_) { /* Detail page may be unmounted before the focus frame can be scheduled. */ }
  }

  private detailMenuActions(): ReaderMenuActionView[] {
    return buildDetailMenuActions({
      scheme: this.appThemeScheme,
      book: this.book,
      sourceSwitchEnabled: this.sourceSwitchEnabled,
      downloadsEnabled: this.downloadsEnabled,
      groupEnabled: this.groupEnabled,
      inBookshelf: this.inBookshelf,
      removing: this.removing,
      bookAvailable: this.detailBookAvailable(),
      shareAvailable: this.shareActionAvailable(),
      retainedShareFile: this.retainedShareFile,
    });
  }

  private canChooseMoreAction(id: string): boolean {
    return this.acceptsDetailInput() && !this.removing &&
      this.detailMenuActions().some((action: ReaderMenuActionView): boolean => action.id === id && action.enabled);
  }

  private chooseMoreAction(id: string, sheetId: string): void {
    if (sheetId !== this.moreSheetId || !this.moreOpen || !this.canChooseMoreAction(id)) return;
    this.moreRevision += 1;
    this.pendingMoreAction = id;
    this.moreRestoreFocus = false;
    this.moreOpen = false;
  }

  private runMoreAction(id: string): void {
    if (!this.canChooseMoreAction(id)) return;
    switch (id) {
      case 'source': this.onSwitchSource(this.moreFocusKey()); break;
      case 'downloads': this.onOpenDownloads(); break;
      case 'group': this.onOpenGroup(this.moreFocusKey()); break;
      case 'share-book': void this.runShareAction('book'); break;
      case 'share-copy': void this.runShareAction('copy'); break;
      case 'share-file': void this.runShareAction('file'); break;
      case 'share-save': void this.saveOriginalBook(); break;
    }
  }

  private onShelfMessageChanged(): void {
    if (!this.shelfMessage) { this.lastShelfFeedback = ''; return; }
    const current = (): boolean => this.mounted && this.directoryFocusContext === 'detail' && this.detailBookAvailable();
    if (!current() || this.shelfMessage === this.lastShelfFeedback) return;
    this.lastShelfFeedback = this.shelfMessage;
    this.transientFeedback.show(() => this.getUIContext(), { message: this.shelfMessage, duration: READER_FEEDBACK_BRIEF_MS }, current);
  }

  private readingActionLabel(): string {
    return detailReadingActionText(this.book, this.inBookshelf);
  }

  private readingActionAvailable(): boolean {
    return !this.removing && this.detailBookAvailable() && (this.book.sourceId !== 'local' || this.readingEnabled);
  }

  private shelfAction(): ReadingDetailShelfAction {
    return resolveReadingDetailShelfAction({
      inBookshelf: this.inBookshelf,
      bookAvailable: this.detailBookAvailable(),
      removalEnabled: this.removalEnabled,
      removing: this.removing,
      adding: this.adding,
      cancellingAdd: this.cancellingAdd,
    });
  }

  private shelfActionLabel(): string { return this.shelfAction().label; }

  private shelfActionAvailable(): boolean { return this.shelfAction().enabled; }

  private commitShelfAction(identity: string): void {
    if (!this.shelfActionAvailable() || identity !== this.admissionIdentity) return;
    if (this.adding) this.onCancelAdd(identity); else this.onRemove(identity);
  }

  private detailBookAvailable(): boolean { return detailBookIsAvailable(this.book.sourceId, this.inBookshelf); }

  private displayCoverUrl(): string | undefined {
    return [bookCoverDisplayUrl(this.book.displayCoverUrl), bookCoverDisplayUrl(this.book.coverUrl)]
      .find((url: string | undefined): boolean => url !== undefined && !this.failedCoverUrls.includes(url));
  }

  private coverErrorHandler(url: string | undefined): () => void {
    const identity = this.shownBookIdentity;
    return (): void => {
      if (!this.mounted || url === undefined || identity !== this.shownBookIdentity ||
        url !== this.displayCoverUrl()) return;
      this.failedCoverUrls = [...this.failedCoverUrls, url];
    };
  }
}
