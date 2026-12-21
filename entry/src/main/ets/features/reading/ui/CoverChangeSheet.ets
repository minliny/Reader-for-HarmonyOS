import { bookCoverDisplayUrl, bookCoverKindLabel } from '../../../app/library/BookCoverDisplay';
import { bookAuthorLabel } from '../../../app/library/BookAuthorMetadata';
import { isReaderNativeChromeStyle, isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerHarmonyCapabilities } from '../../../common/HarmonyCapabilityProbe';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';
import { ReaderTransientFeedback, READER_FEEDBACK_BRIEF_MS } from '../../../ui/feedback/ReaderTransientFeedback';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { TYPE_APP_ROW_DETAIL, TYPE_APP_SEGMENT_LABEL, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { DetailGlassTab } from './DetailActionDock';
import {
  CoverChangeSession,
  emptyCoverChangeSnapshot,
  type CoverCardResolution,
  type CoverChangeScenePorts,
  type CoverChangeSnapshot,
} from '../application/CoverChangeSession';
import {
  COVER_CHANGE_ASPECT_HEIGHT,
  COVER_CHANGE_ASPECT_WIDTH,
  COVER_CHANGE_COLUMN_GAP_VP,
  COVER_CHANGE_DEFAULT_SENTINEL_URL,
  COVER_CHANGE_RADIUS_VP,
  COVER_CHANGE_ROW_GAP_VP,
  COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP,
  isDefaultCoverUrl,
  resolveCoverCardHeight,
  resolveCoverCardWidth,
  resolveCoverGridColumns,
} from '../../../common/reading/CoverChangePolicy';

const DRAWER_MAX_WIDTH = 720;
const DRAWER_SIDE_INSET = 20;
const DRAWER_TOP_RESERVE = 145;

@Component
export struct CoverFailedHatch {
  @Prop @Watch('draw') scheme: string = 'day';
  private readonly context: CanvasRenderingContext2D = new CanvasRenderingContext2D(new RenderingContextSettings(true));
  private ready: boolean = false;

  private draw(): void {
    if (!this.ready) return;
    const width = this.context.width;
    const height = this.context.height;
    if (width <= 0 || height <= 0) return;
    this.context.clearRect(0, 0, width, height);
    this.context.strokeStyle = readerAppColor('TOK_LINE', this.scheme);
    this.context.lineWidth = 6;
    this.context.beginPath();
    for (let x = -height; x <= width + height; x += 12) {
      this.context.moveTo(x, 0);
      this.context.lineTo(x + height, height);
    }
    this.context.stroke();
  }

  build() {
    Canvas(this.context)
      .width('100%')
      .height('100%')
      .hitTestBehavior(HitTestMode.None)
      .accessibilityLevel('no')
      .onReady((): void => {
        this.ready = true;
        this.draw();
      });
  }
}

@Component
export struct CoverChangeSheet {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop @Watch('onVisibleChanged') visible: boolean = false;
  @Prop @Watch('onBookChanged') book: ReadingBookDetail;
  @Prop nativeId: string = 'reader-cover-change-sheet';
  ports: CoverChangeScenePorts | undefined = undefined;
  onRequestClose: () => void = (): void => {};
  onClosed: () => void = (): void => {};
  onOpenUrlDialog: () => void = (): void => {};

  @State private snapshot: CoverChangeSnapshot = emptyCoverChangeSnapshot();
  @State private contentWidthVp: number = 350;
  @State private originalFailed: boolean = false;
  @State private loadedImageKeys: Record<string, boolean> = {};
  @State private glassFailed: boolean = false;
  @State private urlPillWidthVp: number = 0;
  @State private urlPillHeightVp: number = 44;
  @State private urlPillPressPointer: number = -1;
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private session: CoverChangeSession | undefined = undefined;
  private bookIdentity: string = '';
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    if (this.visible) this.ensureSession();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.urlPillPressPointer = -1;
    this.disposeSession();
    this.transientFeedback.reset();
  }

  private onVisibleChanged(): void {
    if (!this.mounted) return;
    if (this.visible) {
      this.originalFailed = false;
      this.loadedImageKeys = {};
      this.urlPillPressPointer = -1;
      this.ensureSession();
    } else {
      this.urlPillPressPointer = -1;
      this.transientFeedback.reset();
      this.disposeSession();
    }
  }

  private disableGlass(): void {
    // An attribute modifier runs during build. Defer changing the parent branch.
    void Promise.resolve().then((): void => {
      if (this.mounted) this.glassFailed = true;
    });
  }

  private canUseGlass(): boolean {
    if (this.glassFailed) return false;
    const capabilities = readerHarmonyCapabilities();
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences) &&
      capabilities.api26 && capabilities.immersiveSurfaceMaterial;
  }

  private usingGlassPill(): boolean {
    return this.canUseGlass() && this.urlPillWidthVp > 0;
  }

  private currentBookIdentity(): string {
    return `${this.book.sourceId}\u0000${this.book.bookId}`;
  }

  private onBookChanged(): void {
    const nextIdentity = this.currentBookIdentity();
    if (nextIdentity !== this.bookIdentity) {
      this.bookIdentity = nextIdentity;
      this.transientFeedback.reset();
      this.originalFailed = false;
      this.loadedImageKeys = {};
      this.urlPillPressPointer = -1;
    }
    this.session?.updateBook({
      sourceId: this.book.sourceId,
      bookId: this.book.bookId,
      title: this.book.title,
      author: this.book.author,
      contentKind: this.book.contentKind,
    });
  }

  private ensureSession(): void {
    if (this.session !== undefined || this.ports === undefined) return;
    const ports = this.ports;
    this.bookIdentity = this.currentBookIdentity();
    this.session = new CoverChangeSession(
      {
        sourceId: this.book.sourceId,
        bookId: this.book.bookId,
        title: this.book.title,
        author: this.book.author,
        contentKind: this.book.contentKind,
      },
      ports,
      (next: CoverChangeSnapshot): void => {
        if (!this.mounted) return;
        if (next.applyingKey.length > 0) this.urlPillPressPointer = -1;
        this.snapshot = next;
      },
    );
    this.session.start();
  }

  private disposeSession(): void {
    this.session?.dispose();
    this.session = undefined;
  }

  private columns(): number {
    return resolveCoverGridColumns(this.contentWidthVp, this.fontScale);
  }

  private cardWidth(): number {
    return resolveCoverCardWidth(this.contentWidthVp, this.columns());
  }

  private cardHeight(): number {
    return resolveCoverCardHeight(this.cardWidth());
  }

  private maxSurfaceHeight(): number {
    this.metricsRevision;
    const h = readerWindowMetrics().windowRect.height;
    return Math.max(320, h - DRAWER_TOP_RESERVE);
  }

  private activeEffectiveCoverUrl(): string | undefined {
    if (isDefaultCoverUrl(this.book.customCoverUrl)) return undefined;
    return bookCoverDisplayUrl(this.book.effectiveCoverUrl) ??
      bookCoverDisplayUrl(this.book.customCoverUrl) ??
      bookCoverDisplayUrl(this.book.coverUrl);
  }

  private isOriginalActive(): boolean {
    return (this.book.customCoverUrl ?? '').trim().length === 0;
  }

  private isDefaultCoverActive(): boolean {
    if (this.originalUrl() !== undefined) {
      return isDefaultCoverUrl(this.book.customCoverUrl);
    }
    return this.isOriginalActive() || isDefaultCoverUrl(this.book.customCoverUrl);
  }

  private candidateRows(): number[][] {
    const cols = Math.max(1, this.columns());
    const rows: number[][] = [];
    for (let i = 0; i < this.snapshot.candidates.length; i += cols) {
      const row: number[] = [];
      for (let j = i; j < Math.min(i + cols, this.snapshot.candidates.length); j += 1) {
        row.push(j);
      }
      rows.push(row);
    }
    return rows;
  }

  private statusText(): string {
    const count = this.snapshot.candidates.length;
    if (this.snapshot.phase === 'searching') {
      if (this.snapshot.totalSources > 0) {
        return `正在搜索封面 · ${this.snapshot.completedSources}/${this.snapshot.totalSources} 源`;
      }
      return '正在搜索封面…';
    }
    if (this.snapshot.phase === 'ready') return `共找到 ${count} 张封面`;
    if (this.snapshot.phase === 'empty') return '未找到可用封面';
    if (this.snapshot.phase === 'offline') return '网络不可用';
    if (this.snapshot.phase === 'noSources') return '没有启用的书源';
    return '';
  }

  private showEmptyCard(): boolean {
    return this.snapshot.candidates.length === 0 &&
      (this.snapshot.phase === 'empty' || this.snapshot.phase === 'offline' || this.snapshot.phase === 'noSources');
  }

  private async selectOriginal(): Promise<void> {
    const session = this.session;
    if (session === undefined || this.snapshot.applyingKey.length > 0) return;
    if (this.isOriginalActive()) {
      this.onRequestClose();
      return;
    }
    const identity = this.currentBookIdentity();
    const outcome = await session.apply({
      sourceId: this.book.sourceId,
      bookId: this.book.bookId,
      customCoverUrl: null,
      customCoverSourceId: null,
    }, '__original__');
    if (!this.mounted || !this.visible || this.session !== session || this.currentBookIdentity() !== identity) return;
    if (outcome === 'applied') {
      // 3B rule: NO success toast.
      this.onRequestClose();
    } else if (outcome === 'failed') {
      this.showSaveErrorToast(identity, session);
    }
  }

  private async selectDefaultCover(): Promise<void> {
    const session = this.session;
    if (session === undefined || this.snapshot.applyingKey.length > 0) return;
    if (this.isDefaultCoverActive()) {
      this.onRequestClose();
      return;
    }
    const identity = this.currentBookIdentity();
    const targetUrl = this.originalUrl() !== undefined ? COVER_CHANGE_DEFAULT_SENTINEL_URL : null;
    const outcome = await session.apply({
      sourceId: this.book.sourceId,
      bookId: this.book.bookId,
      customCoverUrl: targetUrl,
      customCoverSourceId: null,
    }, '__default__');
    if (!this.mounted || !this.visible || this.session !== session || this.currentBookIdentity() !== identity) return;
    if (outcome === 'applied') {
      // 3B rule: NO success toast.
      this.onRequestClose();
    } else if (outcome === 'failed') {
      this.showSaveErrorToast(identity, session);
    }
  }

  private markImageLoaded(url: string): void {
    if (url.length === 0 || this.loadedImageKeys[url] === true) return;
    const next: Record<string, boolean> = {};
    const keys = Object.keys(this.loadedImageKeys);
    for (let i = 0; i < keys.length; i += 1) {
      next[keys[i]] = this.loadedImageKeys[keys[i]];
    }
    next[url] = true;
    this.loadedImageKeys = next;
  }

  private isImageLoaded(index: number): boolean {
    const key = this.candidateCoverUrl(index);
    return key.length > 0 && this.loadedImageKeys[key] === true;
  }

  private candidateLoadingLabel(index: number): string {
    return this.candidateState(index) === 'decoding' ? '解密中' : '加载中';
  }

  private clearLoadedImageKey(url: string): void {
    if (url.length === 0 || this.loadedImageKeys[url] !== true) return;
    const next: Record<string, boolean> = {};
    const keys = Object.keys(this.loadedImageKeys);
    for (let i = 0; i < keys.length; i += 1) {
      if (keys[i] !== url) next[keys[i]] = this.loadedImageKeys[keys[i]];
    }
    this.loadedImageKeys = next;
  }

  private async selectCandidate(index: number): Promise<void> {
    const session = this.session;
    if (session === undefined || this.snapshot.applyingKey.length > 0) return;
    const candidate = this.snapshot.candidates[index];
    if (candidate === undefined) return;
    const resolution = this.cardResolution(candidate.coverUrl);
    if (resolution.state === 'failed') {
      this.clearLoadedImageKey(candidate.coverUrl);
      session.retryCard(candidate);
      return;
    }
    if (resolution.state !== 'ready') return;
    const identity = this.currentBookIdentity();
    const outcome = await session.apply({
      sourceId: this.book.sourceId,
      bookId: this.book.bookId,
      customCoverUrl: candidate.coverUrl,
      customCoverSourceId: candidate.sourceId,
    }, candidate.coverUrl);
    if (!this.mounted || !this.visible || this.session !== session || this.currentBookIdentity() !== identity) return;
    if (outcome === 'applied') {
      // 3B rule: NO success toast.
      this.onRequestClose();
    } else if (outcome === 'failed') {
      this.showSaveErrorToast(identity, session);
    }
  }

  private showSaveErrorToast(identity: string, session: CoverChangeSession): void {
    this.transientFeedback.show(() => this.getUIContext(), {
      message: '封面保存失败，请重试',
      tone: 'error',
      duration: READER_FEEDBACK_BRIEF_MS,
      key: `cover-change-save-failed:${this.book.sourceId}:${this.book.bookId}`,
    }, (): boolean => this.mounted && this.visible && this.session === session &&
      this.currentBookIdentity() === identity);
  }

  private cardResolution(key: string): CoverCardResolution {
    return this.snapshot.cardStates[key] ?? { state: 'idle' };
  }

  private updateVisibleRowWindow(startListIndex: number, endListIndex: number): void {
    if (this.session === undefined) return;
    const rows = this.candidateRows();
    if (rows.length === 0) {
      this.session.setVisibleKeys([]);
      return;
    }
    const cols = Math.max(1, this.columns());
    const firstRow = Math.max(0, startListIndex - 2);
    const lastRow = Math.max(-1, endListIndex - 2);
    const from = Math.max(0, firstRow * cols - 3);
    const to = Math.min(this.snapshot.candidates.length - 1, Math.max(0, (lastRow + 1) * cols - 1) + 6);
    const keys: string[] = [];
    for (let i = from; i <= to; i += 1) {
      const candidate = this.snapshot.candidates[i];
      if (candidate !== undefined) keys.push(candidate.coverUrl);
    }
    this.session.setVisibleKeys(keys);
  }

  build() {
    ReaderBottomSheet({
      visible: this.visible,
      specId: 'bookshelf-book-action',
      surfaceWidth: DRAWER_MAX_WIDTH,
      scheme: this.scheme,
      reduceMotion: this.reduceMotion,
      nativeId: this.nativeId,
      drainPendingClose: true,
      hasHeader: true,
      hasFooter: false,
      scrollable: false,
      fillSurfaceHeight: true,
      maxSurfaceHeight: this.maxSurfaceHeight(),
      hostTransientToast: true,
      minToastBottomOffset: COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP + Math.max(0, this.urlPillHeightVp - 44),
      header: (): void => { this.sheetHeader(); },
      content: (): void => { this.sheetBody(); },
      onContentBoundsChange: (width: number, _height: number): void => {
        const usable = Math.max(0, width - DRAWER_SIDE_INSET * 2);
        if (Math.abs(usable - this.contentWidthVp) > 0.5) this.contentWidthVp = usable;
      },
      onRequestClose: (): void => this.onRequestClose(),
      onClosed: (): void => this.onClosed(),
    });
  }

  @Builder
  private sheetHeader() {
    Column() {
      Column().width(40).height(5).borderRadius(2.5)
        .backgroundColor(readerAppColor('TOK_SS_DRAWER_HANDLE', this.scheme))
        .margin({ top: 12, bottom: 8 });
      Row({ space: 8 }) {
        Text('封面更换')
          .id('reader-cover-change-title')
          .layoutWeight(1)
          .fontFamily('ReaderNotoSansSCUIBold')
          .fontWeight(700)
          .fontSize(24)
          .lineHeight(readerLineHeightFp(32, 24))
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('close'),
            iconSize: 18,
            iconColor: readerAppColor('TOK_INK', this.scheme),
          });
        }
        .id('reader-cover-change-close')
        .width(44).height(44).padding(0)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 999, 999, true))
        .accessibilityText('关闭')
        .onClick((): void => this.onRequestClose());
      }
      .width('100%')
      .constraintSize({ minHeight: 44 })
      .alignItems(VerticalAlign.Center);

      // Search status bar — never shows per-source skip counts or reasons.
      Row({ space: 8 }) {
        if (this.snapshot.phase === 'searching') {
          LoadingProgress()
            .width(14).height(14)
            .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
            .accessibilityLevel('no');
        }
        Text(this.statusText())
          .id('reader-cover-change-status')
          .layoutWeight(1)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontSize(12)
          .lineHeight('17fp')
          .fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Text(this.snapshot.phase === 'searching' ? '停止' : (this.snapshot.phase === 'offline' ? '重试' : '重新搜索'))
            .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(12)
            .lineHeight('17fp')
            .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
        }
        .id('reader-cover-change-action')
        .constraintSize({ minHeight: 32, minWidth: 52 })
        .padding({ left: 12, right: 12, top: 6, bottom: 6 })
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme, 'native', 'native', true))
        .responseRegion(readerUnionTouchRegion('100%', 32))
        .onClick((): void => {
          if (this.snapshot.phase === 'searching') this.session?.stop();
          else this.session?.start();
        });
      }
      .width('100%')
      .constraintSize({ minHeight: 44 })
      .margin({ bottom: 6 })
      .alignItems(VerticalAlign.Center);
    }
    .width('100%')
    .padding({ left: DRAWER_SIDE_INSET, right: DRAWER_SIDE_INSET })
    .alignItems(HorizontalAlign.Center);
  }

  @Builder
  private sheetBody() {
    Stack({ alignContent: Alignment.Bottom }) {
      List() {
        ListItem() {
          Column({ space: 8 }) {
            Text('内置封面')
              .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(12)
              .lineHeight('16.5fp')
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            Row({ space: COVER_CHANGE_COLUMN_GAP_VP }) {
              if (this.originalUrl() !== undefined) {
                Column() {
                  this.originalCard();
                }.width(this.cardWidth());
              }
              Column() {
                this.defaultCoverCard();
              }.width(this.cardWidth());
            }
            .width('100%')
            .alignItems(VerticalAlign.Top);
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start);
        }

        ListItem() {
          Column({ space: 10 }) {
            Divider()
              .strokeWidth(TOK_BORDER_W)
              .color(readerAppColor('TOK_LINE', this.scheme))
              .accessibilityLevel('no')
              .hitTestBehavior(HitTestMode.None);
            Text('书源候选')
              .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(12)
              .lineHeight('16.5fp')
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
          .padding({ top: 14, bottom: 10 });
        }

        ForEach(this.candidateRows(), (row: number[], rowIdx: number): void => {
          ListItem() {
            Row({ space: COVER_CHANGE_COLUMN_GAP_VP }) {
              ForEach(row, (candidateIdx: number): void => {
                Column() {
                  this.candidateCard(candidateIdx);
                }.width(this.cardWidth());
              }, (candidateIdx: number): string => this.candidateCoverUrl(candidateIdx) || `c-${candidateIdx}`);
            }
            .width('100%')
            .alignItems(VerticalAlign.Top)
            .padding({ bottom: COVER_CHANGE_ROW_GAP_VP });
          }
        }, (row: number[], rowIdx: number): string => `row-${rowIdx}-${row.map((i: number): string => this.candidateCoverUrl(i)).join('\u0000')}`);

        if (this.showEmptyCard()) {
          ListItem() {
            this.emptyState();
          }
        }
      }
      .width('100%')
      .height('100%')
      .scrollBar(BarState.Off)
      .padding({ left: DRAWER_SIDE_INSET, right: DRAWER_SIDE_INSET, top: 4 })
      .contentEndOffset(76)
      .onScrollIndex((start: number, end: number): void => this.updateVisibleRowWindow(start, end));

      Stack({ alignContent: Alignment.Center }) {
        if (this.usingGlassPill()) {
          DetailGlassTab({
            surfaceWidth: this.urlPillWidthVp,
            surfaceHeight: this.urlPillHeightVp,
            scheme: this.scheme,
            passthroughHitTest: true,
            onFailure: (): void => this.disableGlass(),
          });
        }
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Row({ space: 6 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('link'),
              iconSize: 15,
              iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
            });
            Text('自定义图片链接')
              .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(13)
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          .alignItems(VerticalAlign.Center)
          .opacity(this.snapshot.showApplySpinner ? 0.48 : 1);
        }
        .scale(readerPressScale(this.urlPillPressPointer >= 0, this.reduceMotion))
        .animation(readerPressAnimation(this.reduceMotion))
        .id('reader-cover-change-url-button')
        .constraintSize({ minHeight: 44 })
        .padding({ left: 18, right: 20, top: 10, bottom: 10 })
        .border({
          width: TOK_BORDER_W,
          color: this.usingGlassPill() ? Color.Transparent : readerAppColor('TOK_PRIMARY_BORDER', this.scheme),
          radius: 999,
        })
        .attributeModifier(new ReaderPressFeedback(
          this.usingGlassPill() ? Color.Transparent : readerAppColor('app.navigation.floatingSurface', this.scheme),
          this.scheme,
          'native',
          'native',
          this.snapshot.applyingKey.length === 0,
          this.urlPillPressPointer >= 0,
          false,
        ))
        .shadow(this.usingGlassPill() ? undefined : readerSurfaceElevation('floating', this.scheme))
        .clip(false)
        .enabled(this.snapshot.applyingKey.length === 0)
        .onTouch((event: TouchEvent): void => {
          this.urlPillPressPointer = readerPressPointer(
            event,
            this.urlPillPressPointer,
            this.mounted && this.snapshot.applyingKey.length === 0,
          );
        })
        .onAreaChange((_old: Area, next: Area): void => {
          const w = Number(next.width);
          const h = Number(next.height);
          if (this.mounted && Number.isFinite(w) && w > 0 && Math.abs(w - this.urlPillWidthVp) > 0.5) {
            this.urlPillWidthVp = w;
          }
          if (this.mounted && Number.isFinite(h) && h > 0 && Math.abs(h - this.urlPillHeightVp) > 0.5) {
            this.urlPillHeightVp = h;
          }
        })
        .onClick((): void => {
          this.urlPillPressPointer = -1;
          this.onOpenUrlDialog();
        });
      }
      .clip(false)
      .margin({ bottom: 4 });
    }
    .width('100%')
    .layoutWeight(1);
  }

  private originalUrl(): string | undefined {
    return bookCoverDisplayUrl(this.book.coverUrl);
  }

  private isOriginalApplying(): boolean {
    return this.snapshot.applyingKey === '__original__' && this.snapshot.showApplySpinner;
  }

  private isDefaultApplying(): boolean {
    return this.snapshot.applyingKey === '__default__' && this.snapshot.showApplySpinner;
  }

  private candidateCoverUrl(index: number): string {
    return this.snapshot.candidates[index]?.coverUrl ?? '';
  }

  private candidateSourceName(index: number): string {
    return this.snapshot.candidates[index]?.sourceName ?? '';
  }

  private isCandidateActive(index: number): boolean {
    const coverUrl = this.candidateCoverUrl(index);
    return coverUrl.length > 0 && !this.isOriginalActive() && this.activeEffectiveCoverUrl() === coverUrl;
  }

  private isCandidateApplying(index: number): boolean {
    const coverUrl = this.candidateCoverUrl(index);
    return coverUrl.length > 0 && this.snapshot.applyingKey === coverUrl && this.snapshot.showApplySpinner;
  }

  private candidateState(index: number): string {
    return this.cardResolution(this.candidateCoverUrl(index)).state;
  }

  private candidateDisplayUrl(index: number): string | undefined {
    return this.cardResolution(this.candidateCoverUrl(index)).displayUrl;
  }

  @Builder
  private originalCard() {
    Column({ space: 6 }) {
      Stack({ alignContent: Alignment.TopEnd }) {
        if (this.originalUrl() !== undefined && !this.originalFailed) {
          Image(this.originalUrl() ?? '')
            .width('100%').height('100%')
            .objectFit(ImageFit.Cover)
            .borderRadius(COVER_CHANGE_RADIUS_VP)
            .onError((): void => { this.originalFailed = true; });
        } else {
          NoCoverCover({
            coverWidth: this.cardWidth(),
            coverHeight: this.cardHeight(),
            glyph: this.book.title,
            kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
            author: bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion),
            cornerRadius: COVER_CHANGE_RADIUS_VP,
          });
        }
        if (this.isOriginalActive()) this.activeBadge();
        if (this.isOriginalApplying()) this.applyingOverlay();
      }
      .width('100%')
      .aspectRatio(COVER_CHANGE_ASPECT_WIDTH / COVER_CHANGE_ASPECT_HEIGHT)
      .borderRadius(COVER_CHANGE_RADIUS_VP)
      .border({
        width: this.isOriginalActive() ? 2 : TOK_BORDER_W,
        color: readerAppColor(this.isOriginalActive() ? 'TOK_GREEN' : 'TOK_LINE', this.scheme),
      })
      .clip(true);

      Text('原封面')
        .width('100%')
        .textAlign(TextAlign.Center)
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontSize(12)
        .lineHeight('16.5fp')
        .fontColor(readerAppColor(this.isOriginalActive() ? 'TOK_INK' : 'TOK_MUTED', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .id('reader-cover-cell-original')
    .width('100%')
    .opacity(this.snapshot.showApplySpinner && this.snapshot.applyingKey !== '__original__' ? 0.42 : 1)
    .onClick((): void => { void this.selectOriginal(); });
  }

  @Builder
  private defaultCoverCard() {
    Column({ space: 6 }) {
      Stack({ alignContent: Alignment.TopEnd }) {
        NoCoverCover({
          coverWidth: this.cardWidth(),
          coverHeight: this.cardHeight(),
          glyph: this.book.title,
          kindLabel: bookCoverKindLabel(this.book.sourceId, this.book.contentKind, this.book.kind),
          author: bookAuthorLabel(this.book.author, this.book.authorIdentity, this.book.sourceVersion),
          cornerRadius: COVER_CHANGE_RADIUS_VP,
        });
        if (this.isDefaultCoverActive()) this.activeBadge();
        if (this.isDefaultApplying()) this.applyingOverlay();
      }
      .width('100%')
      .aspectRatio(COVER_CHANGE_ASPECT_WIDTH / COVER_CHANGE_ASPECT_HEIGHT)
      .borderRadius(COVER_CHANGE_RADIUS_VP)
      .border({
        width: this.isDefaultCoverActive() ? 2 : TOK_BORDER_W,
        color: readerAppColor(this.isDefaultCoverActive() ? 'TOK_GREEN' : 'TOK_LINE', this.scheme),
      })
      .clip(true);

      Text('默认封面')
        .width('100%')
        .textAlign(TextAlign.Center)
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontSize(12)
        .lineHeight('16.5fp')
        .fontColor(readerAppColor(this.isDefaultCoverActive() ? 'TOK_INK' : 'TOK_MUTED', this.scheme))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .id('reader-cover-cell-default')
    .width('100%')
    .opacity(this.snapshot.showApplySpinner && this.snapshot.applyingKey !== '__default__' ? 0.42 : 1)
    .onClick((): void => { void this.selectDefaultCover(); });
  }

  @Builder
  private candidateCard(index: number) {
    if (this.snapshot.candidates[index] !== undefined) {
      Column({ space: 6 }) {
        Stack({ alignContent: Alignment.TopEnd }) {
          Stack({ alignContent: Alignment.Center }) {
            if (this.candidateDisplayUrl(index) !== undefined && this.candidateState(index) === 'ready') {
              Image(this.candidateDisplayUrl(index) ?? '')
                .width('100%').height('100%')
                .objectFit(ImageFit.Cover)
                .borderRadius(COVER_CHANGE_RADIUS_VP)
                .onComplete((): void => this.markImageLoaded(this.candidateCoverUrl(index)))
                .onError((): void => {
                  this.clearLoadedImageKey(this.candidateCoverUrl(index));
                  this.session?.markCardFailed(this.candidateCoverUrl(index));
                });
              if (!this.isImageLoaded(index)) {
                Column({ space: 4 }) {
                  LoadingProgress()
                    .width(18).height(18)
                    .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
                  Text('加载中')
                    .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                    .fontSize(11)
                    .fontColor(readerAppColor('TOK_MUTED', this.scheme));
                }
                .hitTestBehavior(HitTestMode.None)
                .accessibilityLevel('no');
              }
            } else if (this.candidateState(index) === 'failed') {
              Stack({ alignContent: Alignment.Center }) {
                CoverFailedHatch({ scheme: this.scheme });
                Text('加载失败\n点按重试')
                  .textAlign(TextAlign.Center)
                  .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                  .fontSize(11)
                  .lineHeight('15fp')
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme))
                  .padding(6);
              }
              .width('100%').height('100%');
            } else {
              Column({ space: 4 }) {
                LoadingProgress()
                  .width(18).height(18)
                  .color(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
                Text(this.candidateLoadingLabel(index))
                  .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
                  .fontSize(11)
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme));
              }
              .accessibilityLevel('no');
            }
          }
          .width('100%').height('100%')
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme));

          if (this.isCandidateActive(index)) this.activeBadge();
          if (this.isCandidateApplying(index)) this.applyingOverlay();
        }
        .width('100%')
        .aspectRatio(COVER_CHANGE_ASPECT_WIDTH / COVER_CHANGE_ASPECT_HEIGHT)
        .borderRadius(COVER_CHANGE_RADIUS_VP)
        .border({
          width: this.isCandidateActive(index) ? 2 : TOK_BORDER_W,
          color: readerAppColor(this.isCandidateActive(index) ? 'TOK_GREEN' : 'TOK_LINE', this.scheme),
        })
        .clip(true);

        Text(this.candidateSourceName(index))
          .width('100%')
          .textAlign(TextAlign.Center)
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
          .fontSize(12)
          .lineHeight('16.5fp')
          .fontColor(readerAppColor(this.isCandidateActive(index) ? 'TOK_INK' : 'TOK_MUTED', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .id(`reader-cover-cell-${index}`)
      .width('100%')
      .opacity(this.snapshot.showApplySpinner && this.snapshot.applyingKey !== this.candidateCoverUrl(index) ? 0.42 : 1)
      .onAppear((): void => {
        const candidate = this.snapshot.candidates[index];
        if (candidate !== undefined && candidate.needsDecode) this.session?.enqueueCandidate(candidate);
      })
      .onClick((): void => { void this.selectCandidate(index); });
    }
  }

  @Builder
  private activeBadge() {
    Stack({ alignContent: Alignment.Center }) {
      ReaderSymbolIcon({
        symbol: readerUiSymbol('check'),
        iconSize: 12,
        iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme),
      });
    }
    .width(20).height(20).borderRadius(10)
    .backgroundColor(readerAppColor('TOK_GREEN', this.scheme))
    .margin({ top: 6, right: 6 });
  }

  @Builder
  private applyingOverlay() {
    Stack({ alignContent: Alignment.Center }) {
      LoadingProgress()
        .width(24).height(24)
        .color(readerAppColor('TOK_ON_PRIMARY', this.scheme));
    }
    .width('100%').height('100%')
    .backgroundColor('#66000000');
  }

  @Builder
  private emptyState() {
    Column({ space: 8 }) {
      Text(this.emptyTitle())
        .fontFamily('ReaderNotoSansSCUIBold')
        .fontWeight(700)
        .fontSize(15)
        .textAlign(TextAlign.Center)
        .fontColor(readerAppColor('TOK_INK', this.scheme));
      Text(this.emptyHint())
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily)
        .fontSize(12)
        .lineHeight('18fp')
        .textAlign(TextAlign.Center)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      if (this.snapshot.phase === 'noSources' && this.ports?.openSourceManagement !== undefined) {
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Text('去书源管理')
            .fontFamily(TYPE_APP_SEGMENT_LABEL.fontFamily)
            .fontWeight(FontWeight.Medium)
            .fontSize(13)
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme));
        }
        .height(40).padding({ left: 18, right: 18 })
        .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
        .margin({ top: 6 })
        .onClick((): void => {
          this.onRequestClose();
          this.ports?.openSourceManagement?.();
        });
      }
    }
    .width('100%')
    .padding({ top: 20, bottom: 20, left: 8, right: 8 })
    .alignItems(HorizontalAlign.Center);
  }

  private emptyTitle(): string {
    if (this.snapshot.phase === 'offline') return '网络不可用，无法搜索封面';
    if (this.snapshot.phase === 'noSources') return '还没有启用的书源';
    return '其他书源没有找到这本书的封面';
  }

  private emptyHint(): string {
    if (this.snapshot.phase === 'offline') return '检查网络连接后重试';
    if (this.snapshot.phase === 'noSources') return '至少启用一个书源后才能搜索封面';
    return '按书名与作者精确匹配。可以重新搜索，或者自定义图片链接';
  }
}
