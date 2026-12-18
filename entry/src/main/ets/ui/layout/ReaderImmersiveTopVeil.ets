import { readerAppColor } from '../foundation/ReaderAppColors';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import { TYPE_APP_HOME_TITLE } from '../foundation/ReaderTypography';
import { readerPageAreaLength } from './ReaderPageShell';
import { ReaderTopBlurAttachment, ReaderTopBlurModifier } from './ReaderPageNativeAttributes';
import { READER_TOP_BAR_HEIGHT_VP, READER_TOP_FEATHER_VP, readerTopGradientBlurOptions,
  readerTopPaperVeilStops, type ReaderTopGradientBlur } from './ReaderScrollLayout';

/** Only the scrollable layer is blurred. Fixed actions and navigation are siblings. */
@Component
export struct ReaderImmersiveTopContent {
  @Prop immersiveEnabled: boolean = false;
  @Prop safeTop: number = 0;
  @Prop progress: number = 0;
  @Prop scheme: string = 'day';
  @Prop effects: boolean = false;
  @Prop translucentVeil: boolean = false;
  @Prop bottomBlurBand: number = 0;
  @State private viewportHeight: number = readerWindowMetrics().windowRect.height;
  private readonly blurAttachment: ReaderTopBlurAttachment = new ReaderTopBlurAttachment();
  @BuilderParam content: () => void = this.emptyContent;

  @Builder private emptyContent() {}

  private gradientBlurSpec(): ReaderTopGradientBlur | undefined {
    return this.immersiveEnabled && this.effects
      ? readerTopGradientBlurOptions(this.viewportHeight, this.safeTop, this.progress,
        READER_TOP_BAR_HEIGHT_VP, READER_TOP_FEATHER_VP, this.bottomBlurBand) : undefined;
  }

  private fadeEnd(): number {
    return this.safeTop + READER_TOP_BAR_HEIGHT_VP + READER_TOP_FEATHER_VP;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        this.content();
      }
      .width('100%').height('100%')
      .attributeModifier(new ReaderTopBlurModifier(this.gradientBlurSpec(), this.blurAttachment));
      if (this.immersiveEnabled && this.progress > 0 && (!this.translucentVeil || this.effects)) {
        Blank()
          .width('100%').height(this.fadeEnd())
          .linearGradient({ direction: GradientDirection.Bottom,
            colors: readerTopPaperVeilStops(this.scheme, this.safeTop, this.fadeEnd(), this.progress, this.translucentVeil) })
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no')
          .zIndex(1);
      }
    }
    .width('100%').height('100%')
    .onAreaChange((_old: Area, next: Area): void => {
      const height = readerPageAreaLength(next.height);
      if (Number.isFinite(height) && height !== this.viewportHeight) this.viewportHeight = height;
    });
  }
}

@Component
export struct ReaderTabLargeTitle {
  @Prop title: string = '';
  @Prop scheme: string = 'day';
  @Prop trailingReserve: number = 0;

  build() {
    Row() {
      Text(this.title)
        .layoutWeight(1)
        .fontFamily(TYPE_APP_HOME_TITLE.fontFamily)
        .fontWeight(FontWeight.Bold)
        .fontSize('29fp')
        .lineHeight('40fp')
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .width('100%')
    .constraintSize({ minHeight: 52 })
    .padding({ right: this.trailingReserve });
  }
}
