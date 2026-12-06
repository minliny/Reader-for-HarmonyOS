import {
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SERIF_SC_BOLD,
} from '../foundation/ReaderFontFamilies';
import { prepareReaderFontFamily, readerFontFamilyReady } from '../foundation/ReaderFonts';
import { readerAppColor } from '../foundation/ReaderAppColors';
import {
  computeNoCoverLayout,
  noCoverDisplayTitle,
  NoCoverLayoutMetrics,
} from './NoCoverLayout';

/** The caller continues to own the book identity and accessible title. */
export function noCoverGlyph(title: string | undefined): string {
  return noCoverDisplayTitle(title);
}

/**
 * D2 Editorial × Monogram default cover aligned with Paper & Pine 2.0:
 * - Novel: warm xuan paper surface + pine top rule + upright serif hero-glyph watermark +
 *   left-aligned bold sans title + bottom-left divider & author/fallback.
 * - Comic: full-bleed deep copper surface + warm bronze top rule + tilted (-6deg) heavy sans
 *   hero-glyph watermark + inverted warm ivory bold sans title + divider & author/fallback.
 * Small covers (< 68vp) automatically collapse footer text to a crisp short accent rule.
 */
@Component
export struct NoCoverCover {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('refreshLayout') coverWidth: number = 0;
  @Prop @Watch('refreshLayout') coverHeight: number = 0;
  @Prop @Watch('refreshLayout') glyph: string = '';
  @Prop @Watch('refreshLayout') kindLabel: string = '';
  @Prop @Watch('refreshLayout') author: string = '';
  @Prop @Watch('refreshLayout') cornerRadius: number = 8;
  @Prop @Watch('refreshLayout') reserveTopBadge: boolean = false;
  @State private serifFontReady: boolean = readerFontFamilyReady(READER_FONT_NOTO_SERIF_SC_BOLD);
  @State private layout: NoCoverLayoutMetrics = computeNoCoverLayout(0, 0, '', '', 8, false, '');
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.refreshLayout();
    if (!readerFontFamilyReady(READER_FONT_NOTO_SERIF_SC_BOLD)) {
      void prepareReaderFontFamily(READER_FONT_NOTO_SERIF_SC_BOLD).then((): void => {
        if (this.mounted) this.serifFontReady = true;
      }).catch((): void => {});
    }
  }

  aboutToDisappear(): void {
    this.mounted = false;
  }

  private refreshLayout(): void {
    this.layout = computeNoCoverLayout(
      this.coverWidth,
      this.coverHeight,
      this.glyph,
      this.kindLabel,
      this.cornerRadius,
      this.reserveTopBadge,
      this.author,
    );
  }

  build() {
    this.coverSurface();
  }

  @Builder
  private coverSurface() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.layout.width > 0 && this.layout.height > 0) {
        // 1. Top full-width editorial accent bar
        Row()
          .width(this.layout.width)
          .height(this.layout.topBarHeightVp)
          .backgroundColor(readerAppColor(
            this.layout.variant === 'comic' ? 'app.cover.comicTopRule' : 'app.cover.novelTopRule',
            this.appThemeScheme,
          ))
          .position({ x: 0, y: 0 });

        // 2. Left physical book-spine crease & highlight
        Row()
          .width(this.layout.spineCreaseWidthVp)
          .height(this.layout.height)
          .linearGradient({
            angle: 90,
            colors: [
              [readerAppColor('app.cover.spineShadow', this.appThemeScheme), 0],
              [readerAppColor('app.cover.spineHighlight', this.appThemeScheme), 0.34],
              [this.spineHighlightTransparent(), 1],
            ],
          })
          .position({ x: 0, y: 0 });

        // 3. Bottom-right cropped oversized hero monogram watermark
        if (this.layout.watermark.show) {
          Stack({ alignContent: Alignment.BottomEnd }) {
            Text(this.layout.watermark.glyph)
              .fontFamily(this.watermarkFontFamily(this.layout))
              .fontWeight(this.layout.variant === 'comic' ? 900 : 700)
              .fontSize(`${this.layout.watermark.fontSizeVp}vp`)
              .lineHeight(`${this.layout.watermark.lineHeightVp}vp`)
              .minFontScale(1)
              .maxFontScale(1)
              .fontColor(readerAppColor(
                this.layout.variant === 'comic' ? 'app.cover.comicWatermark' : 'app.cover.novelWatermark',
                this.appThemeScheme,
              ))
              .rotate({ angle: this.layout.watermark.rotationDeg });
          }
          .padding({
            right: this.layout.variant === 'comic' ? Math.max(4, Math.ceil(this.layout.width * 0.08)) : 2,
            bottom: this.layout.variant === 'comic' ? Math.max(4, Math.ceil(this.layout.width * 0.08)) : 2,
          })
          .width(this.layout.width)
          .height(this.layout.height)
          .position({ x: 0, y: 0 });
        }

        // 4. Top-left editorial micro tag (NOVEL / EPUB / TXT / MANGA)
        if (this.layout.topTag.show) {
          Text(this.layout.topTag.text)
            .width(this.layout.topTag.box.width)
            .height(this.layout.topTag.box.height)
            .textAlign(TextAlign.Start)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontWeight(700)
            .fontSize(`${this.layout.topTag.fontSizeVp}vp`)
            .lineHeight(`${this.layout.topTag.lineHeightVp}vp`)
            .letterSpacing(this.layout.topTag.letterSpacingVp)
            .minFontScale(1)
            .maxFontScale(1)
            .fontColor(readerAppColor(
              this.layout.variant === 'comic' ? 'app.cover.comicTopRule' : 'app.cover.novelTopRule',
              this.appThemeScheme,
            ))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Clip })
            .position({ x: this.layout.topTag.box.x, y: this.layout.topTag.box.y });
        }

        // 5. Left-aligned UI Sans Bold book title
        Stack({ alignContent: Alignment.TopStart }) {
          Text(this.layout.title.text)
            .width('100%')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontWeight(this.layout.title.fontWeight)
            .fontSize(`${this.layout.title.fontSizeVp}vp`)
            .lineHeight(`${this.layout.title.lineHeightVp}vp`)
            .letterSpacing(this.layout.title.letterSpacingVp)
            .minFontScale(1)
            .maxFontScale(1)
            .fontColor(readerAppColor(
              this.layout.variant === 'comic' ? 'app.cover.comicTitleInk' : 'TOK_INK',
              this.appThemeScheme,
            ))
            .textAlign(TextAlign.Start)
            .wordBreak(this.layout.title.wordBreak === 'break-word' ? WordBreak.BREAK_WORD : WordBreak.BREAK_ALL)
            .maxLines(this.layout.title.maxLines)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        .width(this.layout.title.box.width)
        .height(this.layout.title.box.height)
        .position({ x: this.layout.title.box.x, y: this.layout.title.box.y });

        // 6. Bottom-left divider rule + conditional 1-line author/fallback
        if (this.layout.footer.showRule) {
          Row()
            .width(this.layout.footer.rule.width)
            .height(this.layout.footer.rule.height)
            .borderRadius(this.layout.footer.showText ? 0.4 : 0.75)
            .backgroundColor(readerAppColor(
              this.layout.footer.showText
                ? (this.layout.variant === 'comic' ? 'app.cover.comicRule' : 'app.cover.border')
                : (this.layout.variant === 'comic' ? 'app.cover.comicTopRule' : 'app.cover.novelTopRule'),
              this.appThemeScheme,
            ))
            .opacity(this.layout.footer.showText ? 1 : (this.layout.variant === 'comic' ? 0.76 : 0.44))
            .position({ x: this.layout.footer.rule.x, y: this.layout.footer.rule.y });
        }

        if (this.layout.footer.showText) {
          Text(this.layout.footer.text)
            .width(this.layout.footer.textBox.width)
            .height(this.layout.footer.textBox.height)
            .textAlign(TextAlign.Start)
            .fontFamily(this.layout.variant === 'comic' ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontWeight(this.layout.variant === 'comic' ? 500 : 400)
            .fontSize(`${this.layout.footer.fontSizeVp}vp`)
            .lineHeight(`${this.layout.footer.lineHeightVp}vp`)
            .minFontScale(1)
            .maxFontScale(1)
            .fontColor(readerAppColor(
              this.layout.variant === 'comic' ? 'app.cover.comicMetaInk' : 'TOK_MUTED',
              this.appThemeScheme,
            ))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .position({ x: this.layout.footer.textBox.x, y: this.layout.footer.textBox.y });
        }
      }
    }
    .width(this.coverWidth)
    .height(this.coverHeight)
    .backgroundColor(readerAppColor(
      this.layout.variant === 'comic' ? 'app.cover.comicSurfaceStart' : 'app.cover.novelSurfaceStart',
      this.appThemeScheme,
    ))
    .linearGradient({
      angle: this.layout.variant === 'comic' ? 160 : 155,
      colors: this.layout.variant === 'comic'
        ? [
            [readerAppColor('app.cover.comicSurfaceStart', this.appThemeScheme), 0],
            [readerAppColor('app.cover.comicSurfaceEnd', this.appThemeScheme), 1],
          ]
        : [
            [readerAppColor('app.cover.novelSurfaceStart', this.appThemeScheme), 0],
            [readerAppColor('app.cover.novelSurfaceEnd', this.appThemeScheme), 1],
          ],
    })
    .border(this.layout.width <= 0 || this.layout.height <= 0 ? undefined : {
      width: this.appThemeScheme === 'night' ? 0.9 : 0.8,
      color: readerAppColor(
        this.layout.variant === 'comic' ? 'app.cover.comicBorder' : 'app.cover.border',
        this.appThemeScheme,
      ),
    })
    .borderRadius(this.layout.cornerRadius)
    .clip(true)
    .hitTestBehavior(HitTestMode.None)
    .accessibilityLevel('no-hide-descendants');
  }

  private spineHighlightTransparent(): string {
    const color = readerAppColor('app.cover.spineHighlight', this.appThemeScheme);
    return color.startsWith('#') && color.length === 9 ? `#00${color.slice(3)}` : '#00FFFFFF';
  }

  private watermarkFontFamily(layout: NoCoverLayoutMetrics): string {
    if (layout.variant === 'comic') return READER_FONT_NOTO_SANS_SC_UI_BOLD;
    return this.serifFontReady || readerFontFamilyReady(READER_FONT_NOTO_SERIF_SC_BOLD)
      ? READER_FONT_NOTO_SERIF_SC_BOLD
      : READER_FONT_NOTO_SANS_SC_UI_BOLD;
  }
}
