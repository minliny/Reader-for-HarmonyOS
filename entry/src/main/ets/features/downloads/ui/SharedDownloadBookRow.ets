import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { NoCoverCover, noCoverGlyph } from '../../../ui/patterns/NoCoverCover';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import {
  resolveDownloadBookRowTrailingAction,
  type SharedDownloadRowPrimaryAction,
} from '../presentation/SharedDownloadActionPolicy';
import { DownloadBookRowModel } from '../presentation/SharedDownloadRowModels';
import {
  DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
  downloadBookRowHasTrack,
  resolveDownloadBookRowStatusLine,
  resolveDownloadBookRowTrackState,
  type SharedDownloadBookRowStatusLine,
  type SharedDownloadBookRowTrackPhase,
  type SharedDownloadBookRowTrackState,
} from '../presentation/SharedDownloadUiContract';

@Component
export struct SharedDownloadBookCover {
  @Prop @Watch('resetFailure') coverUrl: string | undefined = undefined;
  @Prop title: string = '';
  @Prop author: string = '';
  @Prop sourceId: string = '';
  @Prop contentKind: 'text' | 'manga' | 'audio' | undefined = undefined;
  @Prop kind: string | undefined = undefined;
  @State private failed: boolean = false;

  private resetFailure(): void {
    this.failed = false;
  }

  private displayUrl(): string | undefined {
    return bookCoverDisplayUrl(this.coverUrl);
  }

  private coverAvailable(): boolean {
    const url = this.displayUrl();
    return url !== undefined && !this.failed && !BookCoverFailureCache.snapshotUrls().includes(url);
  }

  private recordFailure(): void {
    const url = this.displayUrl();
    this.failed = true;
    if (url !== undefined) BookCoverFailureCache.recordFailure(url);
  }

  build() {
    if (this.coverAvailable()) {
      Image(this.displayUrl() ?? '')
        .width(48)
        .height(66)
        .borderRadius(5)
        .objectFit(ImageFit.Cover)
        .autoResize(true)
        .sourceSize({ width: 48, height: 66 })
        .accessibilityLevel('no')
        .onError((): void => { this.recordFailure(); });
    } else {
      NoCoverCover({
        coverWidth: 48,
        coverHeight: 66,
        glyph: noCoverGlyph(this.title),
        author: this.author,
        kindLabel: bookCoverKindLabel(this.sourceId, this.contentKind, this.kind),
        cornerRadius: 5,
      });
    }
  }
}

@Component
export struct SharedDownloadBookRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private appearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @ObjectLink @Watch('syncReadyReveal') model: DownloadBookRowModel;
  @Prop selecting: boolean = false;
  @Prop selected: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @State private pressed: boolean = false;
  @State private smoothProgress: boolean = true;
  private observedReady: boolean = false;
  private mounted: boolean = false;
  private revealGeneration: number = 0;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key.length > 0; });
  });
  isCurrent: () => boolean = (): boolean => true;
  onOpen: () => void = (): void => {};
  onPrimaryAction: () => void = (): void => {};
  onActions: () => void = (): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    this.observedReady = this.model.ready;
    this.smoothProgress = this.observedReady;
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.revealGeneration += 1;
    this.clearPress();
  }

  private clearPress(): void { this.rowPress.cancel(); }

  /** First hydration jumps from the 0% placeholder to real progress; skip its smoothing animation. */
  private syncReadyReveal(): void {
    const ready = this.model.ready;
    if (ready && !this.observedReady) {
      this.smoothProgress = false;
      this.revealGeneration += 1;
      const generation = this.revealGeneration;
      try {
        const context = this.getUIContext();
        context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
          if (!this.mounted || generation !== this.revealGeneration) return;
          this.smoothProgress = true;
        }));
      } catch (_detached) {
        this.smoothProgress = true;
      }
    } else if (!ready) {
      this.smoothProgress = false;
    }
    this.observedReady = ready;
  }

  private canOpen(): boolean { return !this.selecting || this.model.selectable; }

  private isSelectionRow(): boolean { return this.selecting && this.model.selectable; }

  private bookCount(): string {
    if (this.model.error.length > 0) return this.model.error;
    if (this.model.contentKind === undefined) return '内容类型待确认';
    if (!this.model.ready) return '等待读取章节';
    if (this.model.sourceId === 'local') return `本地 ${this.model.totalCount} 章`;
    return `已下载 ${this.model.savedCount} / ${this.model.totalCount} 章`;
  }

  private trailingAction(): SharedDownloadRowPrimaryAction {
    return resolveDownloadBookRowTrailingAction({
      selectable: this.model.selectable,
      manageable: this.model.manageable,
      jobStatus: this.model.jobStatus,
      hasQueued: this.model.hasQueued,
      hasInProgress: this.model.hasInProgress,
      hasPaused: this.model.hasPaused,
      hasFailed: this.model.hasFailed,
      canPause: this.model.canPause,
      canResume: this.model.canResume,
      canDownload: this.model.canDownload,
    });
  }

  private statusLine(): SharedDownloadBookRowStatusLine | undefined {
    return resolveDownloadBookRowStatusLine({
      jobStatus: this.model.jobStatus,
      jobProcessedChapters: this.model.jobProcessedChapters,
      jobTotalChapters: this.model.jobTotalChapters,
      jobError: this.model.jobError,
      hasQueued: this.model.hasQueued,
      hasInProgress: this.model.hasInProgress,
      hasPaused: this.model.hasPaused,
      hasFailed: this.model.hasFailed,
    });
  }

  private statusLineColor(tone: 'good' | 'muted' | 'danger'): ReaderAppColorRole {
    if (tone === 'good') return 'app.status.good';
    if (tone === 'danger') return 'app.action.destructive';
    return 'app.text.secondary';
  }

  private trackState(): SharedDownloadBookRowTrackState {
    return resolveDownloadBookRowTrackState({
      sourceId: this.model.sourceId,
      contentKind: this.model.contentKind,
      ready: this.model.ready,
      savedCount: this.model.savedCount,
      totalCount: this.model.totalCount,
      jobProcessedChapters: this.model.jobProcessedChapters,
      jobTotalChapters: this.model.jobTotalChapters,
    });
  }

  private trackPhase(): SharedDownloadBookRowTrackPhase {
    return this.trackState().phase;
  }

  private trackValue(): number {
    return this.trackState().value;
  }

  private trackTotal(): number {
    return this.trackState().total;
  }

  private showsStackedActions(): boolean {
    return !this.selecting && this.model.manageable && this.trailingAction().showMore && this.systemFontScale >= 1.3;
  }

  private showsInlineActions(): boolean {
    return !this.selecting && this.model.manageable && !this.showsStackedActions();
  }

  @Builder
  private trailingActionRow() {
    Row({ space: 6 }) {
      ReaderButton({
        label: this.trailingAction().label,
        focusId: (this.trailingAction().kind === 'manage' ? 'reader-download:book-menu:' : 'reader-download:book-action:') + this.model.key,
        variant: this.trailingAction().variant,
        visualSize: 'small',
        scheme: this.scheme,
        actionEnabled: this.trailingAction().enabled,
        onAction: (): void => {
          if (!this.isCurrent()) return;
          if (this.trailingAction().kind === 'manage') this.onActions();
          else this.onPrimaryAction();
        },
      });
      if (this.trailingAction().showMore) {
        ReaderIconButton({
          specId: 'toolbar-compact',
          symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.appearance)),
          presentation: readerMorePresentation(isReaderNativeChromeStyle(this.appearance)),
          symbolColor: readerAppColor('TOK_MUTED', this.scheme),
          focusId: 'reader-download:book-more:' + this.model.key,
          accessibilityLabel: `${this.model.title}更多操作`,
          actionEnabled: true,
          scheme: this.scheme,
          onTap: (): void => { if (this.isCurrent()) this.onActions(); },
        });
      }
    }
    .alignItems(VerticalAlign.Center)
    .flexShrink(0)
    // Isolate touch events so pressing the trailing action never triggers row press motion.
    .onTouch((event: TouchEvent): void => {
      event.stopPropagation();
    });
  }

  build() {
    Row({ space: 12 }) {
      if (this.isSelectionRow()) {
        Stack({ alignContent: Alignment.Center }) {
          if (this.selected) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('check'), iconSize: 12,
              iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme),
            });
          }
        }
          .width(20).height(20).borderRadius(10).flexShrink(0)
          .backgroundColor(readerAppColor(this.selected ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
          .border({ width: this.selected ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
          .accessibilityLevel('no')
          .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.navigation.tab', this.reduceMotion)));
      } else if (this.selecting) {
        Blank().width(20).height(20).flexShrink(0).accessibilityLevel('no');
      }
      Stack() {
        SharedDownloadBookCover({
          coverUrl: this.model.coverUrl,
          title: this.model.title,
          author: this.model.author,
          sourceId: this.model.sourceId,
          contentKind: this.model.contentKind,
          kind: this.model.bookKind,
        });
      }
      .width(48)
      .height(66)
      .backgroundColor(readerAppColor('app.cover.placeholder', this.scheme))
      .id('reader-download:book-cover:' + this.model.key)
      .borderRadius(5)
      .clip(true);
      Column({ space: 5 }) {
        Text(this.model.title)
          .fontSize(15).lineHeight('20fp')
          .fontWeight(FontWeight.Medium)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.heading', this.scheme));
        if (this.model.author.length > 0) {
          Text(this.model.author)
            .fontSize(12.5).lineHeight('17fp')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.text.secondary', this.scheme));
        }
        Text(this.bookCount())
          .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
          .maxLines(this.systemFontScale >= 1.6 ? 2 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('app.text.secondary', this.scheme));
        if (downloadBookRowHasTrack(this.model.sourceId, this.model.contentKind)) {
          if (this.trackPhase() === 'placeholder') {
            Row()
              .width('100%')
              .height(DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP)
              .borderRadius(DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP / 2)
              .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
              .accessibilityLevel('no');
          } else {
            Progress({ value: this.trackValue(), total: this.trackTotal(), type: ProgressType.Linear })
              .width('100%').height(DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP)
              .style({ strokeWidth: DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP, enableSmoothEffect: !this.reduceMotion && this.smoothProgress })
              .color(readerAppColor(this.model.jobStatus === 'failed' ? 'app.action.destructive' : 'TOK_PRIMARY_DARK', this.scheme))
              .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));
          }
        }
        if (this.statusLine() !== undefined) {
          Text(this.statusLine()!.text)
            .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor(this.statusLineColor(this.statusLine()!.tone), this.scheme));
        }
        if (this.showsStackedActions()) {
          Row() {
            this.trailingActionRow();
          }
          .margin({ top: 4 });
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
      if (this.showsInlineActions()) {
        this.trailingActionRow();
      }
    }
    .id('reader-download:book-title:' + this.model.key)
    .focusable(this.canOpen()).enabled(this.canOpen())
    .accessibilityGroup(this.isSelectionRow())
    .accessibilityRole(this.isSelectionRow() ? AccessibilityRoleType.CHECKBOX : AccessibilityRoleType.BUTTON)
    .accessibilityText(this.model.title)
    .accessibilityDescription(this.bookCount())
    .accessibilityChecked(this.isSelectionRow() ? this.selected : undefined)
    .width('100%')
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .attributeModifier(new ReaderPressFeedback(readerAppColor(this.isSelectionRow() && this.selected ? 'TOK_PRIMARY_SOFT' :
      'TOK_CARD_BG', this.scheme), this.scheme, 14, 14, this.canOpen(), this.pressed, false))
    .scale(readerPressScale(this.pressed, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
    .border({ width: TOK_BORDER_W, color: readerAppColor(this.isSelectionRow() && this.selected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
    .borderRadius(14)
    .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, this.model.key, this.canOpen() && this.isCurrent()); })
    .onClick((): void => { if (this.canOpen() && this.isCurrent()) this.onOpen(); });
  }
}
