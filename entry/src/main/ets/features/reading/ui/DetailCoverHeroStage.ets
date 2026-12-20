import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { COVER_CHANGE_PRESS_SCALE } from '../../../common/reading/CoverChangePolicy';
import { resolveDetailCoverBackdropHeight, resolveDetailCoverDecodeSize, resolveDetailCoverHeroGeometry, resolveDetailCoverHeroMotion,
  type DetailCoverHeroGeometry, type DetailCoverHeroMotion } from '../presentation/DetailCoverHeroPolicy';

const COVER_CORNER_RADIUS = 14;
const BACKDROP_BLUR = 32;
// Upper bounds of the hero cover slot; decoding to this fixed box never follows naturalRatio.
const COVER_DECODE_MAX_WIDTH_VP = 188;
const COVER_DECODE_MIN_HEIGHT_VP = 188;
const COVER_DECODE_HEIGHT_RATIO = 0.32;

@Component
export struct DetailClippedCover {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop coverUrl: string | undefined = undefined;
  @Prop naturalRatio: number = 0;
  @Prop coverWidth: number = 158;
  @Prop coverHeight: number = 220;
  @Prop title: string = '';
  @Prop kindLabel: string = '';
  @Prop author: string = '';
  @Prop pressed: boolean = false;
  @Prop reduceMotion: boolean = false;
  onCoverRatio: (url: string, ratio: number) => void = (_url: string, _ratio: number): void => {};
  onCoverError: (url: string) => void = (_url: string): void => {};

  private decodeSize(): ImageSourceSize {
    const ui = this.getUIContext();
    const metrics = readerWindowMetrics();
    // A fixed decode box: naturalRatio, sheetTop and scrollOffset never re-decode the PixelMap mid-transition.
    const width = COVER_DECODE_MAX_WIDTH_VP * 2;
    const height = Math.max(COVER_DECODE_MIN_HEIGHT_VP, metrics.windowRect.height * COVER_DECODE_HEIGHT_RATIO) * 2;
    const size = resolveDetailCoverDecodeSize(ui.vp2px(width), ui.vp2px(height), 0);
    // ArkUI accepts vp and converts to physical pixels before decoding.
    return { width: ui.px2vp(size.width), height: ui.px2vp(size.height) };
  }

  build() {
    Stack() {
      if (this.coverUrl !== undefined) {
        ForEach([this.coverUrl as string], (url: string): void => {
          Image(url)
            .width('100%').height('100%')
            .objectFit(ImageFit.Cover)
            .autoResize(true)
            .sourceSize(this.decodeSize())
            .draggable(false)
            .onComplete((event): void => {
              if (event !== undefined && Number.isFinite(event.width) && Number.isFinite(event.height) &&
                event.width > 0 && event.height > 0) this.onCoverRatio(url, event.width / event.height);
            })
            .onError((): void => this.onCoverError(url));
        }, (url: string): string => url);
      } else {
        NoCoverCover({ coverWidth: this.coverWidth, coverHeight: this.coverHeight, glyph: this.title,
          kindLabel: this.kindLabel, author: this.author, cornerRadius: 0 });
      }
    }
    .id('reader-detail-cover')
    .width(this.coverWidth).height(this.coverHeight)
    .backgroundColor(readerAppColor('app.cover.placeholder', this.scheme))
    .borderRadius(COVER_CORNER_RADIUS).clip(true)
    .scale(this.pressed && !this.reduceMotion ? { x: COVER_CHANGE_PRESS_SCALE, y: COVER_CHANGE_PRESS_SCALE } : { x: 1, y: 1 })
    .shadow(readerSurfaceElevation('cover', this.scheme))
    .hitTestBehavior(HitTestMode.BLOCK_DESCENDANTS)
    .accessibilityLevel('no-hide-descendants');
  }
}

interface DetailCoverHeroFrame {
  motion: DetailCoverHeroMotion;
}

@Component
export struct DetailCoverHeroStage {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @Prop geometry: DetailCoverHeroGeometry = resolveDetailCoverHeroGeometry(366, 809, 0);
  @Prop coverUrl: string | undefined = undefined;
  @Prop naturalRatio: number = 0;
  @Prop title: string = '';
  @Prop kindLabel: string = '';
  @Prop author: string = '';
  @Prop effects: boolean = false;
  @Prop scrollOffset: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop coverPressed: boolean = false;
  onCoverRatio: (url: string, ratio: number) => void = (_url: string, _ratio: number): void => {};
  onCoverError: (url: string) => void = (_url: string): void => {};
  @BuilderParam content: () => void = this.emptyContent;

  @Builder private emptyContent() {}

  private motion(): DetailCoverHeroMotion {
    return resolveDetailCoverHeroMotion(this.scrollOffset, this.geometry.coverHeight, this.reduceMotion);
  }

  private backdropSourceSize(): ImageSourceSize {
    const ui = this.getUIContext();
    const metrics = readerWindowMetrics();
    // Fixed window-sized decode target: sheetTop, scrollOffset and naturalRatio never re-decode the backdrop.
    const width = Math.max(1, metrics.windowRect.width);
    const height = Math.max(1, metrics.windowRect.height);
    const size = resolveDetailCoverDecodeSize(ui.vp2px(width), ui.vp2px(height), 0);
    // ArkUI accepts vp and converts to physical pixels before decoding.
    return { width: ui.px2vp(size.width), height: ui.px2vp(size.height) };
  }

  @Builder
  private backdrop($$: DetailCoverHeroFrame) {
    Stack() {
      if (this.effects && this.coverUrl !== undefined) {
        Stack() {
          Image(this.coverUrl)
            .width('100%').height('100%')
            .objectFit(ImageFit.Cover)
            .autoResize(true)
            .sourceSize(this.backdropSourceSize())
            .draggable(false)
            .blur(BACKDROP_BLUR);
          Column().width('100%').height('100%')
            .backgroundColor(readerAppColor('app.window.background', 'night')).opacity(0.30);
        }
        .width('100%').height('100%')
        .clip(true)
        .renderGroup(true);
      }
    }
    .id('reader-detail-hero-backdrop')
    .width('100%').height(resolveDetailCoverBackdropHeight(this.geometry.sheetTop, this.scrollOffset, $$.motion))
    .linearGradient({ angle: 155, colors: [
      [readerAppColor(this.scheme === 'night' ? 'TOK_ON_PRIMARY' : 'TOK_PRIMARY_DARK', this.scheme), 0],
      [readerAppColor(this.scheme === 'night' ? 'app.window.background' : 'TOK_PRIMARY_GRADIENT_START', this.scheme), 1],
    ] })
    .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.TOP])
    .translate({ y: $$.motion.backgroundY })
    .scale({ x: $$.motion.backgroundScale, y: $$.motion.backgroundScale, centerY: 0 })
    .hitTestBehavior(HitTestMode.None)
    .accessibilityLevel('no-hide-descendants');
  }

  @Builder
  private floatingCover($$: DetailCoverHeroFrame) {
    Stack() {
      DetailClippedCover({ coverUrl: this.coverUrl, naturalRatio: this.naturalRatio, coverWidth: this.geometry.coverWidth,
        coverHeight: this.geometry.coverHeight, title: this.title, kindLabel: this.kindLabel, author: this.author,
        pressed: this.coverPressed, reduceMotion: this.reduceMotion,
        onCoverRatio: this.onCoverRatio, onCoverError: this.onCoverError });
    }
    .margin({ top: this.geometry.coverTop })
    .translate({ y: $$.motion.coverY })
    .scale({ x: $$.motion.coverScale, y: $$.motion.coverScale, centerY: 0 })
    .opacity($$.motion.coverOpacity)
    .hitTestBehavior(HitTestMode.BLOCK_DESCENDANTS)
    .accessibilityLevel('no-hide-descendants');
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      this.backdrop({ motion: this.motion() });
      this.content();
      this.floatingCover({ motion: this.motion() });
    }
    .id('reader-detail-cover-hero')
    .width('100%').height('100%');
  }
}
