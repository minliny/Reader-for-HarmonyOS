import { ReaderScrollLayout, readerScrollBottomPadding, readerScrollTopPadding,
  type ReaderScrollAnchorRequest } from './ReaderScrollLayout';
import { ReaderEditingVisibility } from './ReaderEditingVisibility';
import { ReaderEditingScrollBinding } from './ReaderEditingScrollBinding';
import { scheduleReaderPostLayoutScrollAnchor } from './ReaderPostLayoutFrame';

export function readReaderScrollerOffsetY(scroller: Scroller): number | undefined {
  try {
    const offset = scroller.currentOffset()?.yOffset;
    return typeof offset === 'number' && Number.isFinite(offset) ? offset : undefined;
  } catch (_detached) {
    /* Per-scroll callback; scroller may be detached during teardown. */
    return undefined;
  }
}

/** Standard-page Scroll host. It owns only vertical inset application; page
 * content, horizontal frame and scrolling state remain with the page. */
@Component
export struct ReaderPageScrollHost {
  scroller: Scroller = new Scroller();
  editingHost: ReaderEditingVisibility | undefined = undefined;
  private readonly editingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  @Prop layout: ReaderScrollLayout = new ReaderScrollLayout(0, 0, 'padding');
  @Prop initialScrollY: number = 0;
  @Prop @Watch('onScrollResetKeyChanged') scrollResetKey: string = '';
  @Prop @Watch('onScrollAnchorChanged') scrollAnchorRequest: ReaderScrollAnchorRequest | undefined = undefined;
  onScrolledChange: (scrolled: boolean) => void = (_scrolled: boolean): void => {};
  onScrollOffsetChange: ((offset: number) => void) | undefined = undefined;
  private lastScrolled: boolean = false;
  private pendingScrollAnchorToken: number = 0;
  private mounted: boolean = false;
  @BuilderParam content: () => void = this.emptySlot;
  @Builder private emptySlot() {}

  aboutToAppear(): void {
    this.mounted = true;
    this.lastScrolled = Number.isFinite(this.initialScrollY) && this.initialScrollY > 4;
    if (this.lastScrolled) this.onScrolledChange(true);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.pendingScrollAnchorToken += 1;
    this.lastScrolled = false;
  }

  private onScrollResetKeyChanged(): void {
    this.pendingScrollAnchorToken += 1;
    this.lastScrolled = false;
    try { this.scroller.scrollTo({ xOffset: 0, yOffset: 0, animation: false }); }
    catch (_detached) { /* An unattached Scroll starts at its initial offset. */ }
  }

  private onScrollAnchorChanged(): void {
    const request = this.scrollAnchorRequest;
    if (!this.mounted || request === undefined || request.token <= 0) return;
    const token = ++this.pendingScrollAnchorToken;
    const targetY = Number.isFinite(request.targetOffsetY) ? Math.max(0, request.targetOffsetY) : 0;
    scheduleReaderPostLayoutScrollAnchor(
      (): UIContext => this.getUIContext(),
      this.scroller,
      targetY,
      (): boolean => this.mounted && token === this.pendingScrollAnchorToken,
      (appliedY: number): void => {
        const scrolled = appliedY > 4;
        if (scrolled !== this.lastScrolled) {
          this.lastScrolled = scrolled;
          this.onScrolledChange(scrolled);
        }
        this.onScrollOffsetChange?.(appliedY);
      },
    );
  }

  build() {
    Scroll(this.scroller) {
      Column() { this.content(); }
        .width('100%')
        .padding({ top: readerScrollTopPadding(this.layout), bottom: readerScrollBottomPadding(this.layout) });
    }
      .id(this.editingScroll.id)
      .onAppear((): void => this.editingScroll.mount(this.getUIContext(), this.editingHost, this.scroller,
        (): number => readerScrollTopPadding(this.layout)))
      .onDisAppear((): void => this.editingScroll.unmount())
      .onAreaChange((): void => this.editingHost?.refresh())
      .onWillStartDragging((): void => { this.pendingScrollAnchorToken += 1; })
      .onDidScroll((): void => {
        const offset = readReaderScrollerOffsetY(this.scroller);
        if (offset !== undefined) this.onScrollOffsetChange?.(offset);
        const next = offset !== undefined && offset > 4;
        if (next !== this.lastScrolled) {
          this.lastScrolled = next;
          this.onScrolledChange(next);
        }
      })
      .initialOffset({ xOffset: 0, yOffset: this.initialScrollY })
      .width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Off);
  }
}
