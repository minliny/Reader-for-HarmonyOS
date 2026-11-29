import { readerHarmonyApi24 } from '../../app/HarmonyCapabilityProbe';
import { readerFontFamilyReady } from '../foundation/ReaderFonts';
import type { UIContext } from '@ohos.arkui.UIContext';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { readerReadableFontScale } from '../foundation/ReaderSurfaceResolvers';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../foundation/ReaderFontFamilies';
import { TYPE_READER_CONTROL_BOOK_TITLE, TYPE_READER_CONTROL_CHAPTER_SOURCE,
  TYPE_READER_DIRECTORY_BOOK_TITLE, TYPE_READER_DIRECTORY_CHAPTER } from '../foundation/ReaderTypography';
import { readerFloatingHudShadow, readerFrostedBarMaterial, readerHeaderVeilBorder, readerSurfaceElevation } from '../surfaces/ReaderSurfaceSpecs';
import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision } from '../../app/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences, READER_NO_SHADOW, ReaderImmersiveMaterialModifier, readerSurfaceMaterialDecision } from '../surfaces/ReaderSurfaceMaterial';

export type ReaderReadingTopBarVariant = 'reading' | 'directory' | 'manga';

export function readerReadingTopBarFontsReady(variant: ReaderReadingTopBarVariant): boolean {
  if (variant === 'manga') return readerFontFamilyReady(READER_FONT_NOTO_SANS_SC_UI_BOLD) &&
    readerFontFamilyReady(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
  const primary = variant === 'reading' ? TYPE_READER_CONTROL_BOOK_TITLE : TYPE_READER_DIRECTORY_BOOK_TITLE;
  const secondary = variant === 'reading' ? TYPE_READER_CONTROL_CHAPTER_SOURCE : TYPE_READER_DIRECTORY_CHAPTER;
  return readerFontFamilyReady(primary.fontFamily) && readerFontFamilyReady(secondary.fontFamily);
}

/** The same native line boxes feed the visible bar and its host placement. */
export function readerReadingTopBarHeight(context: UIContext, variant: ReaderReadingTopBarVariant,
  minimumHeight: number): number {
  const height = (size: number, family: string | undefined, weight: number, line?: number): number => {
    try {
      const measured = context.getMeasureUtils().measureTextSize({ textContent: '字', fontSize: size,
        fontFamily: family, fontWeight: weight, lineHeight: line === undefined ? undefined : `${line}fp`, maxLines: 1 });
      const value = context.px2vp(Number(measured.height));
      if (Number.isFinite(value) && value > 0) return value;
    } catch (_) {}
    return (line ?? size * 1.5) * readerReadableFontScale(readerWindowMetrics().systemFontScale);
  };
  if (variant === 'manga') return Math.max(minimumHeight, 44,
    height(17, READER_FONT_NOTO_SANS_SC_UI_BOLD, 700) +
      height(11, READER_FONT_NOTO_SANS_SC_UI_REGULAR, 400) + 9);
  const primary = variant === 'reading' ? TYPE_READER_CONTROL_BOOK_TITLE : TYPE_READER_DIRECTORY_BOOK_TITLE;
  const secondary = variant === 'reading' ? TYPE_READER_CONTROL_CHAPTER_SOURCE : TYPE_READER_DIRECTORY_CHAPTER;
  const title = height(primary.fontSizeFp, primary.fontFamily, primary.fontWeight, primary.lineHeightFp) +
    height(secondary.fontSizeFp, secondary.fontFamily, secondary.fontWeight, secondary.lineHeightFp) +
    (variant === 'reading' ? 5 : 6);
  return Math.max(minimumHeight, title + 9, 44 + 8);
}

export class ReaderReadingTopBarTitle implements AttributeModifier<TextAttribute> {
  private readonly variant: ReaderReadingTopBarVariant;
  private readonly primary: boolean;
  private readonly scheme: string;
  private readonly fontScale: number;

  constructor(variant: ReaderReadingTopBarVariant, primary: boolean, scheme: string, fontScale: number = 1) {
    this.variant = variant;
    this.primary = primary;
    this.scheme = scheme;
    this.fontScale = fontScale;
  }

  applyNormalAttribute(instance: TextAttribute): void {
    instance.maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .ellipsisMode(!this.primary && readerHarmonyApi24() ? EllipsisMode.CENTER : EllipsisMode.END);
    if (this.variant === 'manga') {
      instance.fontFamily(this.primary ? READER_FONT_NOTO_SANS_SC_UI_BOLD : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
        .fontWeight(this.primary ? FontWeight.Bold : FontWeight.Regular);
      instance.fontSize(this.primary ? 17 : 11).fontColor(readerAppColor(this.primary ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
      return;
    }
    const reading = this.variant === 'reading';
    const style = reading ? (this.primary ? TYPE_READER_CONTROL_BOOK_TITLE : TYPE_READER_CONTROL_CHAPTER_SOURCE) :
      (this.primary ? TYPE_READER_DIRECTORY_BOOK_TITLE : TYPE_READER_DIRECTORY_CHAPTER);
    if (reading) instance.width('100%').textAlign(TextAlign.Start)
      .lineHeight(style.lineHeightFp as number).letterSpacing(style.letterSpacingFp as number);
    else instance.width('100%').height(Math.ceil((this.primary ? 22 : 17) * this.fontScale))
      .minFontScale(1).maxFontScale(this.fontScale);
    instance.fontFamily(style.fontFamily).fontWeight(style.fontWeight).fontSize(style.fontSizeFp)
      .fontColor(readerAppColor(this.primary ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
  }
}

/** Reading and its directory share a two-line chrome. The host supplies its own actions and frame bounds. */
@Component
export struct ReaderReadingTopBar {
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop variant: ReaderReadingTopBarVariant = 'reading';
  @Prop barWidth: number | string = '100%';
  @Prop barHeight: number = 54;
  @Prop bookTitle: string = '';
  @Prop subtitle: string = '';
  @Prop scheme: string = 'day';
  @Prop inputEnabled: boolean = true;
  @Prop blurEnabled: boolean = false;
  @BuilderParam leading: () => void = this.empty;
  @BuilderParam trailing: () => void = this.empty;

  @Builder private empty() {}

  private titleFontScale(): number {
    if (this.windowMetricsRevision < 0) return 1;
    return readerReadableFontScale(readerWindowMetrics().systemFontScale);
  }

  private measuredHeightKey: string = '';
  private measuredHeight: number = 54;
  private resolvedHeight(): number {
    const key = `${this.variant}|${this.barHeight}|${this.windowMetricsRevision}`;
    const ready = readerReadingTopBarFontsReady(this.variant);
    if (!ready || this.measuredHeightKey !== key) {
      this.measuredHeight = readerReadingTopBarHeight(this.getUIContext(), this.variant, this.barHeight);
      this.measuredHeightKey = ready ? key : '';
    }
    return this.measuredHeight;
  }

  private materialDecision(): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision('chromeBar', this.navigationPreferences, this.appScheme, this.systemScheme);
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Row({ space: this.variant === 'reading' ? 8 : 0 }) {
        this.leading();
        Column({ space: this.variant === 'manga' ? 1 : this.variant === 'reading' ? 5 : 6 }) {
          Text(this.bookTitle).attributeModifier(new ReaderReadingTopBarTitle(this.variant, true, this.scheme, this.titleFontScale()));
          Text(this.subtitle).attributeModifier(new ReaderReadingTopBarTitle(this.variant, false, this.scheme, this.titleFontScale()));
        }.layoutWeight(1)
          .constraintSize({ minWidth: 0 })
          .margin({ left: this.variant === 'directory' ? 8 : 0 })
          .alignItems(this.variant === 'reading' ? HorizontalAlign.Start : HorizontalAlign.Center);
        this.trailing();
      }.width('100%').height('100%')
        .padding(this.variant === 'reading' ? { left: 13, right: 13 } : 0)
        .alignItems(VerticalAlign.Center).enabled(this.inputEnabled)
        .borderRadius(Math.max(0, this.resolvedHeight() / 2 - 1)).clip(this.variant === 'manga');
    }.width(this.barWidth).height(this.resolvedHeight())
      .backgroundColor(this.materialDecision().native || this.materialDecision().frosted ?
        Color.Transparent : readerAppColor('TOK_READ_SURFACE', this.scheme))
      .backgroundEffect(this.materialDecision().frosted ? readerFrostedBarMaterial(this.scheme) : undefined)
      .border(this.materialDecision().native ? { width: 0, color: Color.Transparent } :
        this.materialDecision().frosted ?
          { width: 1, color: this.scheme === 'night' ? '#30FFFFFF' : '#E6FFFFFF' } :
          { width: 1, color: readerHeaderVeilBorder(this.scheme) })
      .outline(this.materialDecision().frosted ?
        { width: 1, color: this.scheme === 'night' ? '#24FFFFFF' : '#161E2421', radius: this.resolvedHeight() / 2 } :
        undefined)
      .borderRadius(this.resolvedHeight() / 2)
      .clip(false)
      .shadow(this.materialDecision().native ?
        READER_NO_SHADOW : this.materialDecision().frosted ?
          readerFloatingHudShadow(this.scheme, 'top') : readerSurfaceElevation('raised', this.scheme))
      .attributeModifier(new ReaderImmersiveMaterialModifier(this.materialDecision()))
      .hitTestBehavior(HitTestMode.Default)
      .onTouch((): void => {});
  }
}
