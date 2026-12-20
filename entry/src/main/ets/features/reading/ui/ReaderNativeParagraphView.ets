import { ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import { ReaderNativeParagraphController, ReaderNativeParagraphRecipe, ReaderNativeParagraphResource, ReaderNativeParagraphPosition, readerNativeParagraphResource } from './ReaderNativeParagraph';
import { ReaderDynamicHighlightRect, readerHighlightCanvasColor, readerHighlightColor, readerLocalHighlightProjection } from './ReaderDynamicHighlight';
import { ReadingSurfaceLayoutMap } from '../application/ReadingSurfaceLayoutMap';
import { readerSelectedOriginalText } from './ReaderTextSelectionPolicy';
import { readerSelectionShareAnchor, readerShareMessage, readerSystemShareActions } from './ReaderSharePresentation';
import { copyReaderSelection } from '../application/ReadingPlatformBridge';
import { readerNativeTextGeometryKey } from './ReaderNativeTextMeasurement';
import type { ReaderQuoteCardAction } from '../application/ReaderShareActions';

export function readerHighlightUsesSrcOver(underline: boolean, inkColor: ResourceColor): boolean {
  if (underline) return true;
  if (typeof inkColor !== 'string' || !/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(inkColor)) return false;
  const rgba = readerHighlightColor(inkColor);
  return 0.2126 * rgba[0] + 0.7152 * rgba[1] + 0.0722 * rgba[2] >= 0.5;
}

/** A shaped paragraph stays intact through pagination, selection and TTS. */
@Component
export struct ReaderNativeParagraphView {
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private readonly selectionShareAnchor: string = readerSelectionShareAnchor();
  @Prop @Watch('prepare') recipe: ReaderNativeParagraphRecipe;
  resourceProvider: (() => ReaderNativeParagraphResource | undefined) | undefined = undefined;
  @Prop reuseSharedParagraphResources: boolean = true;
  @Prop @Watch('prepare') gapVp: number = 0;
  @Prop @Watch('updateInk') inkColor: ResourceColor = '#222222';
  @Prop @Watch('updateSelection') selectionEnabled: boolean = false;
  @Prop @Watch('clearNativeSelection') clearSelectionRevision: number = 0;
  selectionInputCurrent: (() => boolean) | undefined = undefined;
  quoteCardAction: ReaderQuoteCardAction | undefined = undefined;
  onSelectionActivity: ((owner: string, active: boolean) => void) | undefined = undefined;
  @Prop @Watch('updateSelection') selectionColor: ResourceColor = '#80667788';
  @Prop @Watch('updateHighlight') highlightStart: number | undefined = undefined;
  @Prop @Watch('updateHighlight') highlightEnd: number | undefined = undefined;
  @Prop @Watch('updateHighlight') highlightColor: string = '#222222';
  @Prop @Watch('updateHighlight') underline: boolean = false;
  /**
   * The TTS underline is painted by a separate Canvas, so its geometry must
   * observe the same shaping identity as the native Text.  A scalar range can
   * stay unchanged while a font/size/spacing reflow moves its glyphs.
   */
  @Prop @Watch('updateHighlight') highlightLayoutKey: string = '';
  queueHighlightMeasurement: ((action: () => void) => void) | undefined = undefined;
  onHighlightGeometry: (rects: ReaderDynamicHighlightRect[]) => void = (_rects): void => {};
  @Prop localHighlights: boolean = false;
  @Prop @Watch('updateHighlight') localHighlightViewportTop: number = 0;
  @Prop @Watch('updateHighlight') localHighlightViewportHeight: number = 0;
  onPositionResolver: (position: ReaderNativeParagraphPosition | undefined) => void = (_position): void => {};
  @State private heightVp: number = 0;
  private readonly controller: ReaderNativeParagraphController = new ReaderNativeParagraphController();
  private map: ReadingSurfaceLayoutMap | undefined;
  private mounted: boolean = false;
  private epoch: number = 0;
  private selectionEpoch: number = 0;
  private lastClearSelectionRevision: number = 0;
  private selectionActiveLocal: boolean = false;
  private preparedKey: string = '';
  private x: number = 0;
  private y: number = 0;
  private localCanvas: CanvasRenderingContext2D | undefined;
  private localRects: ReaderDynamicHighlightRect[] = [];
  private paintedHighlightLayoutKey: string = '';
  private lastHighlightSrcOver: boolean = false;
  @State private localHighlightTop: number = 0;
  @State private localHighlightHeight: number = 0;

  aboutToAppear(): void {
    this.mounted = true;
    this.lastClearSelectionRevision = this.clearSelectionRevision;
    this.prepare();
  }
  aboutToDisappear(): void {
    this.transientFeedback.reset();
    this.selectionActiveLocal = false;
    this.onSelectionActivity?.(this.selectionShareAnchor, false);
    this.mounted = false; this.epoch += 1; this.preparedKey = '';
    this.controller.close(); this.map = undefined; this.onHighlightGeometry([]);
    this.onPositionResolver(undefined); this.localRects = []; this.localCanvas = undefined;
  }

  private prepare(): void {
    if (!this.mounted) return;
    const context = this.getUIContext();
    const key = `${this.recipe.key}:${this.recipe.firstLine}:${this.recipe.lastLine}:${this.recipe.wholeParagraph}:${this.gapVp}:` +
      `${readerNativeTextGeometryKey(this.recipe.style)}:${context.vp2px(1)}:${context.fp2px(1)}`;
    if (key === this.preparedKey) return;
    this.selectionActiveLocal = false;
    this.onSelectionActivity?.(this.selectionShareAnchor, false);
    this.epoch += 1;
    const resource = this.reuseSharedParagraphResources ?
      (this.resourceProvider?.() ?? readerNativeParagraphResource(this.recipe.key)) : undefined;
    this.controller.prepare(context, this.recipe, this.gapVp, resource);
    this.map = resource?.layoutMap ?? new ReadingSurfaceLayoutMap(this.recipe.text);
    this.heightVp = this.controller.heightVp();
    this.preparedKey = key;
    const epoch = this.epoch;
    this.onPositionResolver({
      yForScalar: (scalar: number): number => {
        if (!this.mounted || epoch !== this.epoch || this.map === undefined) return 0;
        const offset = Math.max(0, Math.min(this.map.scalarCount(), scalar - this.recipe.startScalar));
        return this.controller.lineTopForUtf16(this.map.utf16ForScalar(offset));
      },
      scalarForY: (yVp: number): number => {
        if (!this.mounted || epoch !== this.epoch || this.map === undefined) return this.recipe.startScalar;
        return this.recipe.startScalar + this.map.scalarForUtf16(this.controller.lineStartForY(yVp));
      },
    });
    this.lastHighlightSrcOver = readerHighlightUsesSrcOver(this.underline, this.inkColor);
    this.updateInk(); this.updateSelection(); this.updateHighlight();
  }

  private updateInk(): void {
    if (!this.mounted) return;
    this.controller.color(this.inkColor);
    const srcOver = readerHighlightUsesSrcOver(this.underline, this.inkColor);
    if (srcOver !== this.lastHighlightSrcOver) {
      this.lastHighlightSrcOver = srcOver;
      this.updateHighlight();
    }
  }

  private clearNativeSelection(): void {
    if (!this.mounted || this.clearSelectionRevision === this.lastClearSelectionRevision) return;
    this.lastClearSelectionRevision = this.clearSelectionRevision;
    if (!this.selectionEnabled && !this.selectionActiveLocal) return;
    this.selectionActiveLocal = false;
    this.controller.clearSelection();
    this.onSelectionActivity?.(this.selectionShareAnchor, false);
  }

  private updateSelection(): void {
    if (!this.mounted) return;
    if (!this.selectionEnabled) {
      this.selectionActiveLocal = false;
      this.onSelectionActivity?.(this.selectionShareAnchor, false);
    }
    const epoch = this.epoch;
    const selectionEpoch = ++this.selectionEpoch;
    const current = (): boolean => this.mounted && this.selectionEnabled && epoch === this.epoch &&
      selectionEpoch === this.selectionEpoch &&
      this.selectionInputCurrent?.() !== false;
    const selected = (range: TextRange): string | undefined => current() ?
      readerSelectedOriginalText(this.recipe.text, 0, range.start, range.end,
        this.controller.visibleStartUtf16(), this.controller.visibleEndUtf16()) : undefined;
    this.controller.selection(this.selectionEnabled, this.selectionColor, (range: TextRange): void => {
      const original = selected(range);
      if (original === undefined || original.length === 0) return;
      try { copyReaderSelection(original); }
      catch (_) { this.transientFeedback.show(() => this.getUIContext(), { message: '复制失败，请重试' }, current); }
    }, (range: TextRange, quoteRequested: boolean): void => {
      const original = selected(range);
      if (original !== undefined && original.length > 0) void this.shareSelection(original, current, quoteRequested);
    }, (active: boolean): void => {
      if (epoch === this.epoch && selectionEpoch === this.selectionEpoch) {
        const nextActive = active && current();
        this.selectionActiveLocal = nextActive;
        this.onSelectionActivity?.(this.selectionShareAnchor, nextActive);
      }
    }, this.quoteCardAction !== undefined);
  }

  private async shareSelection(text: string, current: () => boolean, quoteRequested: boolean): Promise<void> {
    const result = quoteRequested && this.quoteCardAction !== undefined ?
      await this.quoteCardAction(text, this.selectionShareAnchor, current) :
      await readerSystemShareActions(() => this.getUIContext(), this.selectionShareAnchor).shareSelection(text, current);
    const message = readerShareMessage(result);
    if (message !== undefined) this.transientFeedback.show(() => this.getUIContext(), { message }, current);
  }

  private updateHighlight(): void {
    if (!this.mounted) return;
    this.lastHighlightSrcOver = readerHighlightUsesSrcOver(this.underline, this.inkColor);
    // Font changes can retain the same fragment and scalar range.  Invalidate
    // the old Canvas rects immediately, then measure against the new native
    // Text layout in the owner's frame.  Otherwise the old underline remains
    // at its pre-reflow coordinates until another TTS range/area event.
    if (this.paintedHighlightLayoutKey !== this.highlightLayoutKey) {
      this.paintedHighlightLayoutKey = this.highlightLayoutKey;
      this.onHighlightGeometry([]);
      this.localRects = [];
      this.localHighlightTop = 0;
      this.localHighlightHeight = 0;
      this.localCanvas?.clearRect(0, 0, this.recipe.style.widthVp, this.localHighlightViewportHeight);
    }
    const epoch = this.epoch;
    const action = (): void => {
      if (!this.mounted || epoch !== this.epoch || this.map === undefined) return;
      const rects: ReaderDynamicHighlightRect[] = [];
      const count = this.map.scalarCount();
      const start = Math.max(0, Math.min(count, (this.highlightStart ?? 0) - this.recipe.startScalar));
      const end = Math.max(start, Math.min(count, (this.highlightEnd ?? 0) - this.recipe.startScalar));
      if (end > start) {
        const context = this.getUIContext();
        for (const rect of this.controller.glyphRects(this.map.utf16ForScalar(start), this.map.utf16ForScalar(end))) {
          const bottom = this.y + context.px2vp(rect.bottom);
          rects.push({ left: this.x + context.px2vp(rect.left), right: this.x + context.px2vp(rect.right),
            top: this.underline ? bottom - 1.5 : this.y + context.px2vp(rect.top), bottom,
            color: this.highlightColor, multiply: !readerHighlightUsesSrcOver(this.underline, this.inkColor) });
        }
      }
      this.onHighlightGeometry(rects);
      if (this.localHighlights) {
        const visible = readerLocalHighlightProjection(rects, this.y,
          this.localHighlightViewportTop, this.localHighlightViewportHeight);
        this.localRects = visible.rects;
        this.localHighlightTop = visible.top;
        this.localHighlightHeight = visible.height;
        this.drawLocalHighlights();
      }
    };
    if (this.queueHighlightMeasurement !== undefined) this.queueHighlightMeasurement(action);
    else action();
  }

  private highlightCanvas(): CanvasRenderingContext2D {
    if (this.localCanvas === undefined) this.localCanvas = new CanvasRenderingContext2D(new RenderingContextSettings(true));
    return this.localCanvas;
  }

  private drawLocalHighlights(): void {
    const canvas = this.localCanvas;
    if (!this.mounted || !this.localHighlights || canvas === undefined) return;
    canvas.clearRect(0, 0, this.recipe.style.widthVp, this.localHighlightHeight);
    for (const rect of this.localRects) {
      canvas.fillStyle = readerHighlightCanvasColor(rect.color);
      canvas.fillRect(rect.left - this.x, rect.top - this.y - this.localHighlightTop,
        rect.right - rect.left, rect.bottom - rect.top);
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
    NodeContainer(this.controller)
      .id(this.selectionShareAnchor)
      .width('100%').height(this.heightVp)
      .onAreaChange((_old: Area, area: Area): void => {
        this.x = Number.parseFloat(`${area.globalPosition.x}`);
        this.y = Number.parseFloat(`${area.globalPosition.y}`);
        this.updateHighlight();
      });
      if (this.localHighlights && this.localHighlightHeight > 0) {
        Canvas(this.highlightCanvas()).width('100%').height(this.localHighlightHeight)
          .translate({ y: this.localHighlightTop })
          .blendMode(readerHighlightUsesSrcOver(this.underline, this.inkColor) ? BlendMode.SRC_OVER : BlendMode.MULTIPLY)
          .hitTestBehavior(HitTestMode.None)
          .onAreaChange((): void => this.drawLocalHighlights())
          .onReady((): void => this.drawLocalHighlights());
      }
    }.width('100%').height(this.heightVp);
  }
}
