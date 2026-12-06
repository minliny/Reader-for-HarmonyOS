import {
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SERIF_SC_BOLD,
} from '../foundation/ReaderFontFamilies';
import { prepareReaderFontFamily, readerFontFamilyReady } from '../foundation/ReaderFonts';
import { readerAppColor } from '../foundation/ReaderAppColors';
import { READER_LAYOUT_DEBUG_BUILD } from '../foundation/ReaderLayoutInvariantSignals';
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
  @Prop coverWidth: number = 0;
  @Prop coverHeight: number = 0;
  @Prop glyph: string = '';
  @Prop kindLabel: string = '';
  @Prop author: string = '';
  @Prop cornerRadius: number = 8;
  @Prop reserveTopBadge: boolean = false;
  @State private serifFontReady: boolean = readerFontFamilyReady(READER_FONT_NOTO_SERIF_SC_BOLD);
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    if (!readerFontFamilyReady(READER_FONT_NOTO_SERIF_SC_BOLD)) {
      void prepareReaderFontFamily(READER_FONT_NOTO_SERIF_SC_BOLD).then((): void => {
        if (this.mounted) this.serifFontReady = true;
      }).catch((): void => {});
    }
  }

  aboutToDisappear(): void {
    this.mounted = false;
  }

  build() {
    this.coverSurface(computeNoCoverLayout(
      this.coverWidth,
      this.coverHeight,
      this.glyph,
      this.kindLabel,
      this.cornerRadius,
      this.reserveTopBadge,
      this.author,
    ));
  }

  @Builder
  private coverSurface(layout: NoCoverLayoutMetrics) {
    Stack({ alignContent: Alignment.TopStart }) {
      if (layout.width > 0 && layout.height > 0) {
        // 1. Top full-width editorial accent bar
        Row()
          .width(layout.width)
          .height(layout.topBarHeightVp)
          .backgroundColor(readerAppColor(
            layout.variant === 'comic' ? 'app.cover.comicTopRule' : 'app.cover.novelTopRule',
            this.appThemeScheme,
          ))
          .position({ x: 0, y: 0 });

        // 2. Left physical book-spine crease & highlight
        Row()
          .width(layout.spineCreaseWidthVp)
          .height(layout.height)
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
        if (layout.watermark.show) {
          Stack({ alignContent: Alignment.BottomEnd }) {
            Text(layout.watermark.glyph)
              .fontFamily(this.watermarkFontFamily(layout))
              .fontWeight(layout.variant === 'comic' ? 900 : 700)
              .fontSize(`${layout.watermark.fontSizeVp}vp`)
              .lineHeight(`${layout.watermark.lineHeightVp}vp`)
              .minFontScale(1)
              .maxFontScale(1)
              .fontColor(readerAppColor(
                layout.variant === 'comic' ? 'app.cover.comicWatermark' : 'app.cover.novelWatermark',
                this.appThemeScheme,
              ))
              .rotate({ angle: layout.watermark.rotationDeg })
              .translate({
                x: layout.watermark.offsetRightVp,
                y: layout.watermark.offsetBottomVp,
              });
          }
          .width(layout.width)
          .height(layout.height)
          .position({ x: 0, y: 0 })
          .customProperty('readerLayoutDebugExcluded', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? true : undefined);
        }

        // 4. Top-left editorial micro tag (NOVEL / EPUB / TXT / MANGA)
        if (layout.topTag.show) {
          Text(layout.topTag.text)
            .width(layout.topTag.box.width)
            .height(layout.topTag.box.height)
            .textAlign(TextAlign.Start)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontWeight(700)
            .fontSize(`${layout.topTag.fontSizeVp}vp`)
            .lineHeight(`${layout.topTag.lineHeightVp}vp`)
            .letterSpacing(layout.topTag.letterSpacingVp)
            .minFontScale(1)
            .maxFontScale(1)
            .fontColor(readerAppColor(
              layout.variant === 'comic' ? 'app.cover.comicTopRule' : 'app.cover.novelTopRule',
              this.appThemeScheme,
            ))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Clip })
            .position({ x: layout.topTag.box.x, y: layout.topTag.box.y });
        }

        // 5. Left-aligned UI Sans Bold book title
        Stack({ alignContent: Alignment.TopStart }) {
          Text(layout.title.text)
            .width('100%')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
            .fontWeight(layout.title.fontWeight)
            .fontSize(`${layout.title.fontSizeVp}vp`)
            .lineHeight(`${layout.title.lineHeightVp}vp`)
            .letterSpacing(layout.title.letterSpacingVp)
            .minFontScale(1)
            .maxFontScale(1)
            .fontColor(readerAppColor(
              layout.variant === 'comic' ? 'app.cover.comicTitleInk' : 'TOK_INK',
              this.appThemeScheme,
            ))
            .textAlign(TextAlign.Start)
            .wordBreak(layout.title.wordBreak === 'break-word' ? WordBreak.BREAK_WORD : WordBreak.BREAK_ALL)
            .maxLines(layout.title.maxLines)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        .width(layout.title.box.width)
        .height(layout.title.box.height)
        .position({ x: layout.title.box.x, y: layout.title.box.y });

        // 6. Bottom-left divider rule + conditional 1-line author/fallback
        if (layout.footer.showRule) {
          Row()
            .width(layout.footer.rule.width)
            .height(layout.footer.rule.height)
            .borderRadius(layout.footer.showText ? 0.4 : 0.75)
            .backgroundColor(readerAppColor(
              layout.footer.showText
                ? (layout.variant === 'comic' ? 'app.cover.comicRule' : 'app.cover.border')
                : (layout.variant === 'comic' ? 'app.cover.comicTopRule' : 'app.cover.novelTopRule'),
              this.appThemeScheme,
            ))
            .opacity(layout.footer.showText ? 1 : (layout.variant === 'comic' ? 0.76 : 0.44))
            .position({ x: layout.footer.rule.x, y: layout.footer.rule.y });
        }

        if (layout.footer.showText) {
          Text(layout.footer.text)
            .width(layout.footer.textBox.width)
            .height(layout.footer.textBox.height)
            .textAlign(TextAlign.Start)
            .fontFamily(layout.variant === 'comic' ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontWeight(layout.variant === 'comic' ? 500 : 400)
            .fontSize(`${layout.footer.fontSizeVp}vp`)
            .lineHeight(`${layout.footer.lineHeightVp}vp`)
            .minFontScale(1)
            .maxFontScale(1)
            .fontColor(readerAppColor(
              layout.variant === 'comic' ? 'app.cover.comicMetaInk' : 'TOK_MUTED',
              this.appThemeScheme,
            ))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .position({ x: layout.footer.textBox.x, y: layout.footer.textBox.y });
        }
      }
    }
    .width(this.coverWidth)
    .height(this.coverHeight)
    .backgroundColor(readerAppColor(
      layout.variant === 'comic' ? 'app.cover.comicSurfaceStart' : 'app.cover.novelSurfaceStart',
      this.appThemeScheme,
    ))
    .linearGradient({
      angle: layout.variant === 'comic' ? 160 : 155,
      colors: layout.variant === 'comic'
        ? [
            [readerAppColor('app.cover.comicSurfaceStart', this.appThemeScheme), 0],
            [readerAppColor('app.cover.comicSurfaceEnd', this.appThemeScheme), 1],
          ]
        : [
            [readerAppColor('app.cover.novelSurfaceStart', this.appThemeScheme), 0],
            [readerAppColor('app.cover.novelSurfaceEnd', this.appThemeScheme), 1],
          ],
    })
    .border(layout.width <= 0 || layout.height <= 0 ? undefined : {
      width: this.appThemeScheme === 'night' ? 0.9 : 0.8,
      color: readerAppColor(
        layout.variant === 'comic' ? 'app.cover.comicBorder' : 'app.cover.border',
        this.appThemeScheme,
      ),
    })
    .borderRadius(layout.cornerRadius)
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
