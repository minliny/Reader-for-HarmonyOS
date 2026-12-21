import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';

export const READER_ISLAND_ROW_DIVIDER_HEIGHT = 0.5;

/**
 * Splits surplus vertical space in the fixed quick island slot evenly between the
 * two secondary rows while keeping the 76vp playback morph strip exact.
 * Collapses to minRowHeightVp whenever space is tight or an error banner is present.
 */
export function readerIslandSecondaryRowHeight(
  availableHeightVp: number,
  playbackStripHeightVp: number,
  minRowHeightVp: number,
  hasExtraBanner: boolean = false,
): number {
  if (hasExtraBanner || !Number.isFinite(availableHeightVp) || availableHeightVp <= 0) {
    return minRowHeightVp;
  }
  const innerHeight = Math.max(0, availableHeightVp - 2 * TOK_BORDER_W);
  const remaining = innerHeight - playbackStripHeightVp - 2 * READER_ISLAND_ROW_DIVIDER_HEIGHT;
  if (remaining <= 0) return minRowHeightVp;
  return Math.max(minRowHeightVp, Math.floor((remaining / 2) * 10) / 10);
}

/**
 * Shared outer frame for the four quick secondary control panels (autoPage, tts,
 * appearance, settings). Owns the single pinned border, surface fill, corner clip,
 * and inner Scroll viewport so scrolling content never drags or drops the frame.
 */
@Component
export struct ReaderControlQuickModuleFrame {
  @Prop moduleId: string = '';
  @Prop groupId: string = '';
  @Prop moreSheetMode: boolean = false;
  @Prop availableHeight: number = 0;
  @Prop scheme: string = 'day';
  @Prop scrollEnabled: boolean = true;
  @Prop contentHitTest: HitTestMode = HitTestMode.Default;
  @Prop frameHitTest: HitTestMode = HitTestMode.Default;
  @Prop contentAccessibilityLevel: string = 'auto';
  scroller: Scroller = new Scroller();
  onScrollStartEvent: () => void = (): void => {};
  onDidScrollEvent: () => void = (): void => {};
  @BuilderParam content: () => void = this.emptyContent;

  @Builder
  private emptyContent() {}

  private resolvedGroupId(): string | undefined {
    if (this.moreSheetMode) return undefined;
    if (this.groupId.length > 0) return this.groupId;
    return this.moduleId.length > 0 ? `${this.moduleId}-content-group` : undefined;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Scroll(this.scroller) {
        this.content();
      }
        .id(this.moduleId.length > 0 ? this.moduleId : undefined)
        .width('100%')
        .height('100%')
        .align(Alignment.TopStart)
        .enableScrollInteraction(this.scrollEnabled)
        .scrollBar(BarState.Auto)
        .edgeEffect(this.moreSheetMode ? EdgeEffect.Spring : EdgeEffect.None)
        .borderRadius(this.moreSheetMode ? 0 : Math.max(0, 14 - TOK_BORDER_W))
        .clip(!this.moreSheetMode)
        .hitTestBehavior(this.contentHitTest)
        .accessibilityLevel(this.contentAccessibilityLevel)
        .onScrollStart((): void => this.onScrollStartEvent())
        .onDidScroll((): void => this.onDidScrollEvent());
    }
      .id(this.resolvedGroupId())
      .width('100%')
      .height(this.moreSheetMode ? '100%' : this.availableHeight)
      .padding(this.moreSheetMode ? 0 : TOK_BORDER_W)
      .backgroundColor(this.moreSheetMode ? Color.Transparent : readerAppColor('TOK_READ_STRIP', this.scheme))
      .border({ width: this.moreSheetMode ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.scheme) })
      .borderRadius(this.moreSheetMode ? 0 : 14)
      .clip(!this.moreSheetMode)
      .hitTestBehavior(this.frameHitTest);
  }
}
