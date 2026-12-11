import { LengthMetrics } from '@kit.ArkUI';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { readerDirectoryLocateLabel, readerReadableFontScale, readerScaledControlHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerSurfaceLayerSpec } from '../surfaces/ReaderReadingPanelPaint';
import { TOK_BORDER_W, TOK_RADIUS_MD } from '../foundation/ReaderTokens';

/** One directory locate strip shared by novel and manga sheets. Callers pass
 * `canLocate = currentChapterIndex >= 0`; the ordinal is display-only. */
@Component
export struct ReaderDirectoryLocateBar {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop canLocate: boolean = false;
  @Prop currentOrdinal: number = -1;
  @Prop totalCount: number = 0;
  onTop: () => void = (): void => {};
  onLocate: () => void = (): void => {};
  onBottom: () => void = (): void => {};

  build() {
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
      this.action('reader_directory_top', '顶部', 'top');
      this.action('manga_sheet_locate', '定位', 'locate');
      this.action('reader_directory_bottom', '底部', 'bottom');
    }
    .width('100%')
    .padding({ left: 8, right: 8, top: 6, bottom: 6 })
    .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
    .border({ width: TOK_BORDER_W, color: readerSurfaceLayerSpec('innerCard', this.appScheme, 'solid').outline })
    .borderRadius(TOK_RADIUS_MD)
    .clip(true);
  }

  @Builder
  private action(id: string, label: string, kind: 'top' | 'locate' | 'bottom') {
    Text(kind === 'locate' ? this.locateLabel() : label)
      .id(id)
      .flexBasis(this.systemFontScale >= 1.6 ? '100%' : kind === 'locate' ? 100 : 64)
      .flexGrow(1).flexShrink(1)
      .constraintSize({ minHeight: this.actionHeight(), maxWidth: '100%' })
      .padding({ left: 6, right: 6, top: 6, bottom: 6 })
      .wordBreak(WordBreak.BREAK_ALL)
      .textAlign(TextAlign.Center)
      .fontFamily('ReaderNotoSansSCUIMedium')
      .fontSize(14)
      .fontColor(this.actionEnabled(kind) ? readerAppColor('TOK_READ_INK', this.appScheme) :
        readerAppColor('TOK_MUTED', this.appScheme))
      .backgroundColor(readerAppColor('TOK_SURFACE_SOLID', this.appScheme))
      .borderRadius(TOK_RADIUS_MD)
      .border({ width: TOK_BORDER_W,
        color: readerSurfaceLayerSpec('innerCard', this.appScheme, 'solid').outline })
      .opacity(this.actionEnabled(kind) ? 1 : 0.45)
      .enabled(this.actionEnabled(kind))
      .accessibilityText(kind === 'locate' && this.actionEnabled(kind) ? this.locateLabel() :
        this.actionEnabled(kind) ? label : `${label}，当前章节不可定位`)
      .onClick((): void => {
        if (!this.actionEnabled(kind)) return;
        if (kind === 'top') this.onTop();
        else if (kind === 'locate') this.onLocate();
        else this.onBottom();
      });
  }

  private actionEnabled(kind: 'top' | 'locate' | 'bottom'): boolean {
    return kind !== 'locate' || (this.canLocate && this.currentOrdinal >= 0);
  }

  private actionHeight(): number {
    return readerScaledControlHeight(44, 20, readerReadableFontScale(this.systemFontScale));
  }

  private locateLabel(): string {
    return readerDirectoryLocateLabel(this.canLocate, this.currentOrdinal, this.totalCount);
  }
}
