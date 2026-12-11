import { ReaderScrollLayout, readerScrollBottomPadding, readerScrollTopPadding } from './ReaderScrollLayout';
import { ReaderEditingVisibility } from './ReaderEditingVisibility';
import { ReaderEditingScrollBinding } from './ReaderEditingScrollBinding';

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
  onScrolledChange: (scrolled: boolean) => void = (_scrolled: boolean): void => {};
  onScrollOffsetChange: ((offset: number) => void) | undefined = undefined;
  private lastScrolled: boolean = false;
  @BuilderParam content: () => void = this.emptySlot;
  @Builder private emptySlot() {}

  aboutToAppear(): void {
    this.lastScrolled = Number.isFinite(this.initialScrollY) && this.initialScrollY > 4;
    if (this.lastScrolled) this.onScrolledChange(true);
  }

  aboutToDisappear(): void {
    this.lastScrolled = false;
  }

  private onScrollResetKeyChanged(): void {
    this.lastScrolled = false;
    try { this.scroller.scrollTo({ xOffset: 0, yOffset: 0, animation: false }); }
    catch (_detached) { /* An unattached Scroll starts at its initial offset. */ }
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
