import { BookCoverFailureCache } from '../../../app/library/BookCoverFailureCache';
import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { NoCoverCover, noCoverGlyph } from '../../../ui/patterns/NoCoverCover';
import { DownloadBookRowModel } from '../presentation/SharedDownloadRowModels';
import {
  DOWNLOAD_BOOK_ROW_TRACK_HEIGHT_VP,
  downloadBookRowHasTrack,
  resolveDownloadBookRowTrackState,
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

  private bookCount(): string {
    if (this.model.error.length > 0) return this.model.error;
    if (this.model.contentKind === undefined) return '内容类型待确认';
    if (!this.model.ready) return '等待读取章节';
    if (this.model.sourceId === 'local') return `本地 ${this.model.totalCount} 章`;
    return `已下载 ${this.model.savedCount} / ${this.model.totalCount} 章`;
  }

  private actionLabel(): string {
    if (!this.model.selectable) return '管理';
    if (this.model.jobStatus === 'failed') return '重试';
    if (this.model.jobStatus === 'downloading') return '暂停';
    if (this.model.jobStatus === 'paused') return '继续';
    if (this.model.ready && this.model.totalCount > 0 && this.model.savedCount >= this.model.totalCount) return '管理';
    return '操作';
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

  build() {
    Row({ space: 12 }) {
      if (this.selecting) {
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
        if (this.model.jobStatus === 'downloading') {
          Text(`下载中 · 已处理 ${this.model.jobProcessedChapters} / ${this.model.jobTotalChapters} 章`)
            .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.status.good', this.scheme));
        } else if (this.model.jobStatus === 'failed') {
          Text(this.model.jobError.length > 0 ? this.model.jobError : '下载失败')
            .fontSize(12).lineHeight('16fp')
            .maxLines(this.systemFontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('app.action.destructive', this.scheme));
        }
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start);
      if (!this.selecting && this.model.manageable) {
        Row() {
          ReaderButton({
            label: this.actionLabel(),
            focusId: 'reader-download:book-menu:' + this.model.key,
            variant: this.model.jobStatus === 'failed' ? 'danger' :
              this.model.jobStatus === 'downloading' ? 'primary' : 'tonal',
            visualSize: 'small',
            scheme: this.scheme,
            actionEnabled: true,
            onAction: (): void => { if (this.isCurrent()) this.onActions(); },
          });
        }
        .flexShrink(0)
        // Isolate touch events so pressing the trailing action never triggers row press motion.
        .onTouch((event: TouchEvent): void => {
          event.stopPropagation();
        });
      }
    }
    .id('reader-download:book-title:' + this.model.key)
    .focusable(this.canOpen()).enabled(this.canOpen())
    .accessibilityGroup(this.selecting)
    .accessibilityRole(this.selecting ? AccessibilityRoleType.CHECKBOX : AccessibilityRoleType.BUTTON)
    .accessibilityText(this.model.title)
    .accessibilityDescription(this.bookCount())
    .accessibilityChecked(this.selecting ? this.selected : undefined)
    .width('100%')
    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
    .attributeModifier(new ReaderPressFeedback(readerAppColor(this.selecting && this.selected ? 'TOK_PRIMARY_SOFT' :
      'TOK_CARD_BG', this.scheme), this.scheme, 14, 14, this.canOpen(), this.pressed, false))
    .scale(readerPressScale(this.pressed, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressed, this.reduceMotion))
    .border({ width: TOK_BORDER_W, color: readerAppColor(this.selecting && this.selected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
    .borderRadius(14)
    .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, this.model.key, this.canOpen() && this.isCurrent()); })
    .onClick((): void => { if (this.canOpen() && this.isCurrent()) this.onOpen(); });
  }
}
