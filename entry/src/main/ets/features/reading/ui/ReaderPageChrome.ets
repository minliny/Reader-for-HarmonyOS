import { readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReaderTextStyle } from '../../../ui/foundation/ReaderTypography';
import {
  readerLineHeightFp,
  TYPE_READER_IMMERSIVE_PAGE_ORDINAL,
  TYPE_READER_IMMERSIVE_PROGRESS,
} from '../../../ui/foundation/ReaderTypography';
import {
  createDefaultReaderAppearanceSnapshot,
  type ReaderAppearanceSnapshot,
} from '../application/ReaderAppearanceState';
import {
  createDefaultReaderReadingLayout,
  type ReaderReadingLayoutSnapshot,
} from './ReaderLayoutGeometry';
import {
  ReaderPageChromeMeasurements,
  READER_PAGE_CHROME_BATTERY_GAP,
  READER_PAGE_CHROME_BATTERY_HEIGHT,
  READER_PAGE_CHROME_BATTERY_WIDTH,
  READER_PAGE_CHROME_BOOKMARK_SIZE,
  READER_PAGE_CHROME_TOP_TITLE_LINES,
  resolveReaderPageChromeLayout,
  type ReaderPageChromeLayoutSnapshot,
} from './ReaderPageChromeLayout';

import {
  measureReaderPageChromeText,
  readerPageChromeTextMeasurements,
  readerPageChromeTopTextStyle,
  readerPageChromeTopTitleStyle,
} from './ReaderPageChromeTextMeasurement';

/**
 * Figma `Reader/ImmersiveInfo` + the page-owned part of
 * `Reader/ImmersiveFooterStatus`.
 *
 * This component is mounted inside ReadingSurface, so it becomes part of the
 * current/previous/next page image. The interactive session capsule remains a
 * sibling overlay; its measured footprint is supplied here to keep the page
 * ordinal on the same responsive footer track.
 */
@Component
export struct ReaderPageChrome {
  @StorageProp('readerSessionChromeOverlayActive') private sessionOverlayActive: boolean = false;
  @Prop isSessionOverlay: boolean = false;
  @Prop incomingOpacity: number = 1;
  @Prop footerOpacity: number = 1;
  @Prop footerTranslateX: number = 0;
  @Prop sessionExitProgress: number = 0;

  @StorageProp('readerTopInfoSuppressed') private topInfoSuppressed: boolean = false;
  @Prop topStartText: string = '';
  @Prop topEndText: string = '';
  @Prop batteryPercent: number = -1;
  @Prop topTranslateY: number = 0;
  @Prop bottomStartText: string = '';
  @Prop bottomEndText: string = '';
  @Prop sessionVisible: boolean = false;
  @Prop sessionWidth: number = 0;
  @Prop sessionHeight: number = 0;
  @Prop layout: ReaderReadingLayoutSnapshot = createDefaultReaderReadingLayout();
  @Prop appearance: ReaderAppearanceSnapshot = createDefaultReaderAppearanceSnapshot();
  // Geometry expressions request the same four labels repeatedly in one update.
  // Share bounded metrics across slot promotion and offscreen raster creation.
  private textMeasureCache: Map<string, Size> = readerPageChromeTextMeasurements;
  private chromeLayoutCacheKey: string = '';
  private chromeLayoutCache: ReaderPageChromeLayoutSnapshot | undefined = undefined;
  private noSessionChromeLayout: ReaderPageChromeLayoutSnapshot | undefined = undefined;
  private topTextStyleCacheKey: string = '';
  private topTextStyleCache: ReaderTextStyle | undefined = undefined;

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (!this.topInfoSuppressed && this.topStartText.length > 0) {
        Row() {
          Text(this.topStartText)
            .fontFamily(this.topTitleStyle().fontFamily)
            .fontWeight(this.topTitleStyle().fontWeight)
            .fontSize(this.topTitleStyle().fontSizeFp)
            .lineHeight(readerLineHeightFp(this.topTitleStyle().lineHeightFp, this.topTitleStyle().fontSizeFp))
            .letterSpacing(this.topTitleStyle().letterSpacingFp)
            .halfLeading(true)
            .fontColor(this.metaColor())
            .maxLines(READER_PAGE_CHROME_TOP_TITLE_LINES)
            .wordBreak(WordBreak.BREAK_ALL)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%');
        }
        .alignItems(VerticalAlign.Center)
        .width(this.chromeLayout().topStartMaxWidth)
        .height(this.titleTrackHeight())
        .position({ x: this.chromeLayout().topStartX, y: this.chromeLayout().topStartY })
        .translate({ y: this.topTranslateY }).opacity(this.incomingOpacity);
      }

      if (!this.topInfoSuppressed && (this.topEndText.length > 0 || this.hasBattery())) {
        Row({ space: READER_PAGE_CHROME_BATTERY_GAP }) {
          if (this.topEndText.length > 0) {
            Text(this.topEndText)
              .fontFamily(this.topTextStyle().fontFamily)
              .fontWeight(this.topTextStyle().fontWeight)
              .fontSize(this.topTextStyle().fontSizeFp)
              .lineHeight(readerLineHeightFp(this.topTextStyle().lineHeightFp, this.topTextStyle().fontSizeFp))
              .letterSpacing(this.topTextStyle().letterSpacingFp)
              .fontFeature('"tnum" 1')
              .halfLeading(true)
              .fontColor(this.metaColor())
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .translate({ y: -0.5 });
          }
          if (this.hasBattery()) {
            Row() {
              Stack({ alignContent: Alignment.Start }) {
                Column()
                  .width(this.batteryFillWidth())
                  .height(5.5)
                  .borderRadius(0.8)
                  .backgroundColor(this.metaColor())
                  .opacity(0.85);
              }
              .width(18.5)
              .height(9.5)
              .padding({ left: 1.5, right: 1.5 })
              .borderRadius(2)
              .border({ width: 1, color: this.metaColor() });
              Column()
                .width(1.5)
                .height(4)
                .margin({ left: 1 })
                .borderRadius({ topRight: 1, bottomRight: 1 })
                .backgroundColor(this.metaColor())
                .opacity(0.75);
            }
            .alignItems(VerticalAlign.Center)
            .width(READER_PAGE_CHROME_BATTERY_WIDTH)
            .height(READER_PAGE_CHROME_BATTERY_HEIGHT);
          }
        }
        .alignItems(VerticalAlign.Center)
        .constraintSize({ maxWidth: this.chromeLayout().topEndMaxWidth })
        .position({ x: this.chromeLayout().topEndX, y: this.chromeLayout().topEndY })
        .translate({ y: this.topTranslateY }).opacity(this.incomingOpacity);
      }

      if (this.bottomStartText.length > 0) {
        Text(this.bottomStartText)
          .fontFamily(TYPE_READER_IMMERSIVE_PAGE_ORDINAL.fontFamily)
          .fontWeight(TYPE_READER_IMMERSIVE_PAGE_ORDINAL.fontWeight)
          .fontSize(TYPE_READER_IMMERSIVE_PAGE_ORDINAL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_IMMERSIVE_PAGE_ORDINAL.lineHeightFp, TYPE_READER_IMMERSIVE_PAGE_ORDINAL.fontSizeFp))
          .letterSpacing(TYPE_READER_IMMERSIVE_PAGE_ORDINAL.letterSpacingFp)
          .halfLeading(true)
          .fontColor(this.metaColor())
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .constraintSize({ maxWidth: this.chromeLayout().bottomStartMaxWidth })
          .position({ x: this.chromeLayout().bottomStartX, y: this.chromeLayout().bottomStartY }).opacity(this.incomingOpacity);
      }

      if (this.bottomEndText.length > 0 && this.chromeLayout().bottomEndMaxWidth > 0) {
        Text(this.bottomEndText)
          .fontFamily(TYPE_READER_IMMERSIVE_PROGRESS.fontFamily)
          .fontWeight(TYPE_READER_IMMERSIVE_PROGRESS.fontWeight)
          .fontSize(TYPE_READER_IMMERSIVE_PROGRESS.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_IMMERSIVE_PROGRESS.lineHeightFp, TYPE_READER_IMMERSIVE_PROGRESS.fontSizeFp))
          .letterSpacing(TYPE_READER_IMMERSIVE_PROGRESS.letterSpacingFp)
          .fontFeature('"tnum" 1')
          .halfLeading(true)
          .fontColor(this.metaColor())
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .constraintSize({ maxWidth: this.chromeLayout().bottomEndMaxWidth })
          .position({ x: this.chromeLayout().bottomEndX, y: this.chromeLayout().bottomEndY })
          .translate({ x: this.footerTranslateX + this.footerExitX(), y: this.footerExitY() }).opacity(this.footerOpacity);
      }
    }
    .width('100%')
    .height('100%')
    .opacity(this.isSessionOverlay || !this.sessionOverlayActive ? 1 : 0)
    .hitTestBehavior(HitTestMode.None)
    .accessibilityGroup(false);
  }

  private chromeLayout(): ReaderPageChromeLayoutSnapshot {
    const layout = this.layout;
    const context = this.getUIContext();
    const topStyle = this.topTextStyle();
    const topTitleStyle = this.topTitleStyle();
    const hasBattery = this.hasBattery();
    const key = JSON.stringify([this.topStartText, this.topEndText, hasBattery, this.bottomStartText,
      this.bottomEndText, this.sessionVisible, this.sessionWidth, this.sessionHeight,
      layout.viewportWidth, layout.viewportHeight, layout.systemFontScale, layout.contentLeft, layout.pageChromeFooterHeight,
      layout.pageChromeVisualSafeLeft, layout.pageChromeVisualSafeRight,
      layout.pageChromeVisualSafeTop, layout.pageChromeTopRegionHeight, layout.pageChromeVisualSafeBottom,
      layout.pageChromeStatusMetrics?.revision,
      layout.pageChromeInteractiveSafeRight, layout.pageChromeInteractiveSafeBottom, layout.hideNavigationBar,
      context.px2vp(1), context.fp2px(1), topStyle.fontFamily, topStyle.fontSizeFp,
      topStyle.fontWeight, topStyle.lineHeightFp, topStyle.letterSpacingFp,
      topTitleStyle.fontSizeFp, topTitleStyle.lineHeightFp]);
    if (key === this.chromeLayoutCacheKey && this.chromeLayoutCache !== undefined) return this.chromeLayoutCache;
    const topStart = this.textMeasure(this.topStartText, topTitleStyle);
    const titleTrackHeight = this.titleTrackHeight();
    const topEnd = this.textMeasure(this.topEndText, topStyle);
    const batteryWidth = hasBattery ?
      (this.topEndText.length > 0 ? READER_PAGE_CHROME_BATTERY_GAP : 0) + READER_PAGE_CHROME_BATTERY_WIDTH : 0;
    const topEndWidth = topEnd.width + batteryWidth;
    const topEndHeight = Math.max(topEnd.height, hasBattery ? READER_PAGE_CHROME_BATTERY_HEIGHT : 0);
    const bottomStart = this.textMeasure(this.bottomStartText, TYPE_READER_IMMERSIVE_PAGE_ORDINAL);
    const bottomEnd = this.textMeasure(this.bottomEndText, TYPE_READER_IMMERSIVE_PROGRESS);
    const result = resolveReaderPageChromeLayout(layout, new ReaderPageChromeMeasurements(
      topStart.width,
      Math.max(topStart.height, titleTrackHeight),
      topEndWidth,
      topEndHeight,
      bottomStart.width,
      bottomStart.height,
      bottomEnd.width,
      bottomEnd.height,
      this.sessionVisible,
      this.sessionWidth,
      this.sessionHeight,
      READER_PAGE_CHROME_BOOKMARK_SIZE, READER_PAGE_CHROME_BOOKMARK_SIZE,
    ));
    this.noSessionChromeLayout = resolveReaderPageChromeLayout(layout, new ReaderPageChromeMeasurements(
      topStart.width, Math.max(topStart.height, titleTrackHeight), topEndWidth, topEndHeight,
      bottomStart.width, bottomStart.height,
      bottomEnd.width, bottomEnd.height, false, 0, 0,
      READER_PAGE_CHROME_BOOKMARK_SIZE, READER_PAGE_CHROME_BOOKMARK_SIZE));
    this.chromeLayoutCacheKey = key;
    this.chromeLayoutCache = result;
    return result;
  }

  private footerExitX(): number {
    const current = this.chromeLayout();
    return ((this.noSessionChromeLayout?.bottomEndX ?? current.bottomEndX) - current.bottomEndX) * this.sessionExitProgress;
  }

  private footerExitY(): number {
    const current = this.chromeLayout();
    return ((this.noSessionChromeLayout?.bottomEndY ?? current.bottomEndY) - current.bottomEndY) * this.sessionExitProgress;
  }

  private textMeasure(text: string, style: ReaderTextStyle): Size {
    return measureReaderPageChromeText(text, style, this.layout, this.getUIContext(), this.textMeasureCache);
  }

  private topTextStyle(): ReaderTextStyle {
    const context = this.getUIContext();
    const key = JSON.stringify([this.layout.pageChromeStatusMetrics?.revision,
      this.layout.pageChromeStatusMetrics?.ready, this.layout.pageChromeTopRegionHeight,
      this.layout.systemFontScale, context.px2vp(1), context.fp2px(1)]);
    if (key === this.topTextStyleCacheKey && this.topTextStyleCache !== undefined) return this.topTextStyleCache;
    const style = readerPageChromeTopTextStyle(this.layout, context);
    this.topTextStyleCacheKey = key;
    this.topTextStyleCache = style;
    return style;
  }

  private topTitleStyle(): ReaderTextStyle {
    return readerPageChromeTopTitleStyle();
  }

  private titleTrackHeight(): number {
    const context = this.getUIContext();
    const style = this.topTitleStyle();
    return Math.max(0, context.px2vp(context.fp2px((style.lineHeightFp ?? style.fontSizeFp) * READER_PAGE_CHROME_TOP_TITLE_LINES)));
  }

  private hasBattery(): boolean {
    return Number.isFinite(this.batteryPercent) && this.batteryPercent >= 0;
  }

  private batteryFillWidth(): number {
    const percent = Math.max(0, Math.min(100, this.batteryPercent));
    return percent <= 0 ? 0 : Math.max(1.5, 13.5 * percent / 100);
  }

  private metaColor(): string {
    return readerThemeDefinition(this.appearance.activeTheme).chromeMeta;
  }

}
