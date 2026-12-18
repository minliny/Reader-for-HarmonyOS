import { readerUiSymbol } from '../foundation/ReaderActionIconResources';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../foundation/ReaderFontFamilies';
import { ReaderSymbolIcon } from '../foundation/ReaderSymbolIcon';
import type { ReaderUiSymbolKind } from '../foundation/ReaderUiSymbolCatalog';

export type ReaderStatusBadgeStatus = 'success' | 'error' | 'pending' | 'neutral' | 'enabled' | 'paused' | 'unknown';

/** Read-only compact status. Features provide the fact and its complete label;
 * native vector marks distinguish it without color or font-size dependence. */
@Component
export struct StatusBadge {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop status: ReaderStatusBadgeStatus = 'unknown';
  @Prop label: string = '';
  @Prop text: string = '';
  @Prop verificationId: string = '';
  @Prop symbolOnly: boolean = false;
  @Prop minWidth?: number = undefined;

  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.hasText()) {
        Row({ space: 4 }) {
          this.mark();
          Text(this.text).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(11).fontWeight(500)
            .lineHeight('15fp').halfLeading(true)
            .fontColor(this.symbolColor())
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .accessibilityLevel('no');
        }.alignItems(VerticalAlign.Center).justifyContent(FlexAlign.Center);
      } else {
        this.mark();
      }
    }.width(this.hasText() ? undefined : this.symbolOnly ? 14 : 24)
      .height(this.hasText() ? undefined : 18)
      .constraintSize(this.minWidth !== undefined ? { minHeight: 18, minWidth: this.minWidth } : { minHeight: 18 })
      .padding(this.hasText() ? { left: 8, right: 8, top: 2, bottom: 2 } : 0)
      .borderRadius(6).backgroundColor(this.symbolOnly ? Color.Transparent : this.surfaceColor())
      .id(this.verificationId)
      .accessibilityLevel(this.symbolOnly ? 'no' : 'auto')
      .accessibilityGroup(true).accessibilityText(this.label.trim().length > 0 ? this.label :
        this.hasText() ? this.text : '状态未知');
  }

  @Builder
  private mark() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.symbolOnly && this.status !== 'pending') {
        Row().width(14).height(14).borderRadius(7).border({ width: 1, color: this.symbolColor() })
          .accessibilityLevel('no');
      }
      ReaderSymbolIcon({
        symbol: readerUiSymbol(this.symbolKind()),
        iconSize: this.symbolOnly && this.status !== 'pending' ? 10 : 11,
        iconColor: this.symbolColor(),
      });
    }.width(14).height(14).accessibilityLevel('no');
  }

  private hasText(): boolean { return !this.symbolOnly && this.text.trim().length > 0; }

  private surfaceColor(): ResourceColor {
    if (this.status === 'success') return readerAppColor('app.status.goodSoft', this.appThemeScheme);
    if (this.status === 'error') return readerAppColor('app.status.checkErrorSoft', this.appThemeScheme);
    if (this.status === 'enabled') return readerAppColor('app.feed.enabledSurface', this.appThemeScheme);
    if (this.status === 'paused') return readerAppColor('app.feed.disabledSurface', this.appThemeScheme);
    return readerAppColor('app.status.mutedSoft', this.appThemeScheme);
  }

  private symbolColor(): ResourceColor {
    if (this.status === 'success') return readerAppColor('app.status.good', this.appThemeScheme);
    if (this.status === 'error') return readerAppColor('app.status.checkError', this.appThemeScheme);
    if (this.status === 'enabled') return readerAppColor('app.status.availableDot', this.appThemeScheme);
    if (this.status === 'paused') return readerAppColor('TOK_MUTED', this.appThemeScheme);
    return readerAppColor('app.status.mutedDot', this.appThemeScheme);
  }

  private symbolKind(): ReaderUiSymbolKind {
    if (this.status === 'success') return 'check';
    if (this.status === 'error') return 'close';
    if (this.status === 'pending') return 'clock';
    if (this.status === 'neutral') return 'minus';
    if (this.status === 'enabled') return 'play';
    if (this.status === 'paused') return 'pause';
    return 'info';
  }
}
