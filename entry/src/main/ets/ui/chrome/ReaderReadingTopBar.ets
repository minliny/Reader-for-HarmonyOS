import { readerHarmonyApi24 } from '../../common/HarmonyCapabilityProbe';
import { readerFontFamilyReady } from '../foundation/ReaderFonts';
import type { UIContext } from '@ohos.arkui.UIContext';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { readerReadableFontScale } from '../foundation/ReaderSurfaceResolvers';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { TYPE_READER_CONTROL_BOOK_TITLE, TYPE_READER_CONTROL_CHAPTER_SOURCE,
  TYPE_READER_DIRECTORY_BOOK_TITLE, TYPE_READER_DIRECTORY_CHAPTER } from '../foundation/ReaderTypography';
import { READER_EFFECT_SYS_OPTIONS, readerFloatingHudShadow, readerFrostedBarMaterial, readerSurfaceLayerSpec }
  from '../surfaces/ReaderSurfaceSpecs';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../surfaces/ReaderSurfaceMaterial';
import { resolveReaderReadingTopBarSubtitle, type ReaderReadingTopBarSubtitleLayout } from './ReaderReadingTopBarSubtitle';

export type ReaderReadingTopBarVariant = 'reading' | 'directory' | 'manga';

function isReadingControlTopBarVariant(variant: ReaderReadingTopBarVariant): boolean {
  return variant === 'reading' || variant === 'manga';
}

export function readerReadingTopBarFontsReady(variant: ReaderReadingTopBarVariant): boolean {
  const reading = isReadingControlTopBarVariant(variant);
  const primary = reading ? TYPE_READER_CONTROL_BOOK_TITLE : TYPE_READER_DIRECTORY_BOOK_TITLE;
  const secondary = reading ? TYPE_READER_CONTROL_CHAPTER_SOURCE : TYPE_READER_DIRECTORY_CHAPTER;
  return readerFontFamilyReady(primary.fontFamily) && readerFontFamilyReady(secondary.fontFamily);
}

/** The same native line boxes feed the visible bar and its host placement. */
export function readerReadingTopBarHeight(context: UIContext, variant: ReaderReadingTopBarVariant,
  minimumHeight: number, systemFontScale: number = readerWindowMetrics().systemFontScale): number {
  const height = (size: number, family: string | undefined, weight: number, line?: number): number => {
    try {
      const measured = context.getMeasureUtils().measureTextSize({ textContent: '字', fontSize: size,
        fontFamily: family, fontWeight: weight, lineHeight: line === undefined ? undefined : `${line}fp`, maxLines: 1 });
      const value = context.px2vp(Number(measured.height));
      if (Number.isFinite(value) && value > 0) return value;
    } catch (_) { /* Text measurement may be unavailable; falls back to the scaled estimate. */ }
    return (line ?? size * 1.5) * readerReadableFontScale(systemFontScale);
  };
  const reading = isReadingControlTopBarVariant(variant);
  const primary = reading ? TYPE_READER_CONTROL_BOOK_TITLE : TYPE_READER_DIRECTORY_BOOK_TITLE;
  const secondary = reading ? TYPE_READER_CONTROL_CHAPTER_SOURCE : TYPE_READER_DIRECTORY_CHAPTER;
  const title = height(primary.fontSizeFp, primary.fontFamily, primary.fontWeight, primary.lineHeightFp) +
    height(secondary.fontSizeFp, secondary.fontFamily, secondary.fontWeight, secondary.lineHeightFp) +
    (reading ? 5 : 6);
  return Math.max(minimumHeight, title + 9, 44 + 8);
}

export class ReaderReadingTopBarTitle implements AttributeModifier<TextAttribute> {
  private readonly variant: ReaderReadingTopBarVariant;
  private readonly primary: boolean;
  private readonly scheme: string;
  private readonly fontScale: number;
  private readonly fillWidth: boolean;

  constructor(variant: ReaderReadingTopBarVariant, primary: boolean, scheme: string, fontScale: number = 1,
    fillWidth: boolean = true) {
    this.variant = variant;
    this.primary = primary;
    this.scheme = scheme;
    this.fontScale = fontScale;
    this.fillWidth = fillWidth;
  }

  applyNormalAttribute(instance: TextAttribute): void {
    instance.maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .ellipsisMode(this.variant === 'directory' && !this.primary && readerHarmonyApi24() ? EllipsisMode.CENTER : EllipsisMode.END);
    const reading = isReadingControlTopBarVariant(this.variant);
    const style = reading ? (this.primary ? TYPE_READER_CONTROL_BOOK_TITLE : TYPE_READER_CONTROL_CHAPTER_SOURCE) :
      (this.primary ? TYPE_READER_DIRECTORY_BOOK_TITLE : TYPE_READER_DIRECTORY_CHAPTER);
    if (reading) {
      if (this.fillWidth) instance.width('100%');
      instance.textAlign(TextAlign.Start)
        .lineHeight(`${style.lineHeightFp}fp`).letterSpacing(style.letterSpacingFp as number);
    } else instance.width('100%').height(Math.ceil((this.primary ? 22 : 17) * this.fontScale))
      .minFontScale(1).maxFontScale(this.fontScale);
    instance.fontFamily(style.fontFamily).fontWeight(style.fontWeight).fontSize(style.fontSizeFp)
      .fontColor(readerAppColor(this.primary ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
  }
}

/** Reading and its directory share a two-line chrome. The host supplies its own actions and frame bounds. */
@Component
export struct ReaderReadingTopBar {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop variant: ReaderReadingTopBarVariant = 'reading';
  @Prop barWidth: number | string = '100%';
  @Prop barHeight: number = 54;
  @Prop bookTitle: string = '';
  @Prop subtitle: string = '';
  @Prop subtitleSource: string = '';
  @Prop scheme: string = 'day';
  @Prop inputEnabled: boolean = true;
  @BuilderParam leading: () => void = this.empty;
  @BuilderParam trailing: () => void = this.empty;
  @State private subtitleWidthVp: number = 0;
  @State private trailingSlotWidthVp: number = 0;

  @Builder private empty() {}

  private titleFontScale(): number {
    return readerReadableFontScale(this.systemFontScale);
  }

  private measuredHeightKey: string = '';
  private measuredHeight: number = 54;
  private subtitleLayoutKey: string = '';
  private subtitleLayout: ReaderReadingTopBarSubtitleLayout = { primary: '', sourceTail: '', showSource: false };
  private resolvedHeight(): number {
    const key = `${this.variant}|${this.barHeight}|${this.systemFontScale}`;
    const ready = readerReadingTopBarFontsReady(this.variant);
    if (!ready || this.measuredHeightKey !== key) {
      this.measuredHeight = readerReadingTopBarHeight(this.getUIContext(), this.variant, this.barHeight, this.systemFontScale);
      this.measuredHeightKey = ready ? key : '';
    }
    return this.measuredHeight;
  }

  private measureSubtitleWidth(text: string): number | undefined {
    if (text.length === 0) return 0;
    const style = TYPE_READER_CONTROL_CHAPTER_SOURCE;
    try {
      const context = this.getUIContext();
      const width = context.px2vp(context.getMeasureUtils().measureText({
        textContent: text,
        fontSize: style.fontSizeFp,
        fontFamily: style.fontFamily,
        fontWeight: style.fontWeight,
        letterSpacing: style.letterSpacingFp === undefined ? undefined : `${style.letterSpacingFp}fp`,
      }));
      return Number.isFinite(width) && width >= 0 ? width : undefined;
    } catch (_) {
      return undefined;
    }
  }

  private resolvedSubtitle(): ReaderReadingTopBarSubtitleLayout {
    if (!isReadingControlTopBarVariant(this.variant) || this.subtitleSource.trim().length === 0) {
      return { primary: this.subtitle, sourceTail: '', showSource: false };
    }
    const key = `${this.subtitle}|${this.subtitleSource}|${Math.round(this.subtitleWidthVp * 2)}|${this.systemFontScale}`;
    const ready = readerReadingTopBarFontsReady(this.variant);
    if (!ready || this.subtitleLayoutKey !== key) {
      this.subtitleLayout = resolveReaderReadingTopBarSubtitle(
        this.subtitle,
        this.subtitleSource,
        this.subtitleWidthVp,
        (text: string): number | undefined => this.measureSubtitleWidth(text),
      );
      this.subtitleLayoutKey = ready ? key : '';
    }
    return this.subtitleLayout;
  }

  private materialDecision(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('chromeBar', this.navigationPreferences);
  }

  build() {
    this.topBarSurface();
  }

  @Builder
  private topBarSurface() {
    Stack({ alignContent: Alignment.Center }) {
      Stack({ alignContent: Alignment.Center }) {
        Row({ space: isReadingControlTopBarVariant(this.variant) ? 4 : 0 }) {
          if (this.variant === 'reading') {
            Row() { this.leading(); }
              .id('reader-control-topbar-leading')
              .constraintSize({ minWidth: this.trailingSlotWidthVp })
              .hitTestBehavior(HitTestMode.Transparent);
          } else {
            this.leading();
          }
          Column({ space: isReadingControlTopBarVariant(this.variant) ? 5 : 6 }) {
            Text(this.bookTitle).attributeModifier(new ReaderReadingTopBarTitle(this.variant, true, this.scheme, this.titleFontScale()));
            if (this.resolvedSubtitle().showSource) {
              Row() {
                Text(this.resolvedSubtitle().primary)
                  .attributeModifier(new ReaderReadingTopBarTitle(this.variant, false, this.scheme, this.titleFontScale(), false))
                  .flexShrink(0);
                Text(this.resolvedSubtitle().sourceTail)
                  .attributeModifier(new ReaderReadingTopBarTitle(this.variant, false, this.scheme, this.titleFontScale(), true))
                  .layoutWeight(1)
                  .constraintSize({ minWidth: 0 });
              }.width('100%').alignItems(VerticalAlign.Center);
            } else {
              Text(this.resolvedSubtitle().primary)
                .attributeModifier(new ReaderReadingTopBarTitle(this.variant, false, this.scheme, this.titleFontScale()));
            }
          }.layoutWeight(1)
            .constraintSize({ minWidth: 0 })
            .margin({ left: this.variant === 'directory' ? 8 : 0 })
            .alignItems(isReadingControlTopBarVariant(this.variant) ? HorizontalAlign.Start : HorizontalAlign.Center)
            .onAreaChange((_previous: Area, current: Area): void => {
              if (!isReadingControlTopBarVariant(this.variant)) return;
              const width = Number(current.width);
              if (Number.isFinite(width) && width > 0 && Math.abs(width - this.subtitleWidthVp) > 0.5) {
                this.subtitleWidthVp = width;
              }
            });
          if (this.variant === 'reading') {
            Row() { this.trailing(); }
              .id('reader-control-topbar-trailing')
              .onAreaChange((_previous: Area, current: Area): void => {
                const width = Number(current.width);
                if (Number.isFinite(width) && width > 0 && Math.abs(width - this.trailingSlotWidthVp) > 0.5) {
                  this.trailingSlotWidthVp = width;
                }
              });
          } else {
            this.trailing();
          }
        }.width('100%').height('100%')
          .padding(isReadingControlTopBarVariant(this.variant) ? { left: 8, right: 8 } : 0)
          .alignItems(VerticalAlign.Center).hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
          .borderRadius(Math.max(0, this.resolvedHeight() / 2 - 1)).clip(this.variant === 'manga');
      }.width('100%').height('100%')
        .backgroundColor(this.materialDecision().frosted ?
          Color.Transparent : readerSurfaceLayerSpec('chromeBar', this.scheme, 'solid').fill)
        .backgroundEffect(this.materialDecision().frosted ? readerFrostedBarMaterial(this.scheme) : undefined, READER_EFFECT_SYS_OPTIONS)
        .border({ width: 1, color: readerSurfaceLayerSpec('chromeBar', this.scheme,
          this.materialDecision().frosted ? 'frosted' : 'solid').outline })
        .borderRadius(this.resolvedHeight() / 2)
        .clip(true);
    }.width(this.barWidth).height(this.resolvedHeight())
      .borderRadius(this.resolvedHeight() / 2)
      .shadow(readerFloatingHudShadow(this.scheme, 'top', this.materialDecision().frosted))
      .clip(false)
      .hitTestBehavior(HitTestMode.Default)
      .onTouch((): void => {});
  }
}
