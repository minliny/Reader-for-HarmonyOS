import { findReaderTheme, readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import type { ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerAppearanceThemeStyle, type ReaderAppearanceThemeStyle } from './ReaderAppearanceRenderStyle';

/** A crop of the full-window paper, not a separately scaled status-bar texture. */
@Component
export struct ReaderStatusBarPaper {
  @Prop theme: string = '';
  @Prop fallbackColor: string = '#FFF8F4EC';
  @Prop viewportWidth: number = 0;
  @Prop viewportHeight: number = 0;
  @Prop statusRect: ReaderRectVp = new ReaderRectVp();
  @Prop expanded: boolean = false;
  @Prop overlayTintColor: string = '';
  @Prop overlayOpacity: number = 0;

  private resolvedTheme(): ReaderAppearanceTheme | undefined {
    return findReaderTheme(this.theme)?.id as ReaderAppearanceTheme | undefined;
  }

  private themeStyle(): ReaderAppearanceThemeStyle {
    return readerAppearanceThemeStyle(readerThemeDefinition(this.theme).id as ReaderAppearanceTheme);
  }

  private paperShade(): Resource {
    return this.expanded ? $r('app.media.reading_paper_tablet_shade') : $r('app.media.reading_paper_phone_shade');
  }

  private paperHighlight(): Resource {
    return this.expanded ? $r('app.media.reading_paper_tablet_highlight') :
      $r('app.media.reading_paper_phone_highlight');
  }

  private paperTexture(): Resource {
    return $r('app.media.reading_paper_texture');
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.resolvedTheme() !== undefined && this.viewportWidth > 0 && this.viewportHeight > 0) {
        Stack()
          .width('100%').height('100%')
          .backgroundColor(this.themeStyle().paperStart)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
        if (this.themeStyle().sourcePaperLighting) {
          Stack()
            .width('100%').height('100%')
            .backgroundImage(this.paperShade(), ImageRepeat.NoRepeat)
            .backgroundImageSize({ width: this.viewportWidth, height: this.viewportHeight })
            .backgroundImagePosition({ x: `${-this.statusRect.left}vp`, y: `${-this.statusRect.top}vp` })
            .hitTestBehavior(HitTestMode.None)
            .accessibilityLevel('no');
          Stack()
            .width('100%').height('100%')
            .backgroundImage(this.paperHighlight(), ImageRepeat.NoRepeat)
            .backgroundImageSize({ width: this.viewportWidth, height: this.viewportHeight })
            .backgroundImagePosition({ x: `${-this.statusRect.left}vp`, y: `${-this.statusRect.top}vp` })
            .hitTestBehavior(HitTestMode.None)
            .accessibilityLevel('no');
        }
        if (this.themeStyle().paperTexture) {
          Stack()
            .width('100%').height('100%')
            .backgroundImage(this.paperTexture(), ImageRepeat.XY)
            .backgroundImageSize({ width: 100, height: 100 })
            .backgroundImagePosition({ x: `${-this.statusRect.left}vp`, y: `${-this.statusRect.top}vp` })
            .hitTestBehavior(HitTestMode.None)
            .accessibilityLevel('no');
        }
      }
      if (this.overlayTintColor.length > 0) {
        Stack()
          .width('100%').height('100%')
          .backgroundColor(this.overlayTintColor)
          .opacity(this.overlayOpacity)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }
    }
    .width(this.statusRect.width).height(this.statusRect.height)
    .position({ x: this.statusRect.left, y: this.statusRect.top })
    .backgroundColor(this.fallbackColor)
    .clip(true)
    .hitTestBehavior(HitTestMode.None);
  }
}
