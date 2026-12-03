import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { MANGA_DIRECTORY_VISUAL as visual, mangaDirectoryScale } from './MangaDirectoryVisual';

/** Floating directory shortcuts + current chapter dock with edge-to-edge fade. */
@Component
export struct MangaDirectoryCurrentFooter {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop title: string = '';
  @Prop pagePosition: string = '';
  @Prop positionSummary: string = '';
  @Prop scheme: string = 'day';
  @Prop availableWidth: number = 0;
  @Prop widePanel: boolean = false;
  @Prop locateEnabled: boolean = false;
  @Prop edgeEnabled: boolean = false;
  onLocateCurrent: () => void = (): void => {};
  onTop: () => void = (): void => {};
  onBottom: () => void = (): void => {};
  onHeightChanged: (height: number) => void = (_height: number): void => {};

  private footerFontScale(): number {
    const revision = this.metricsRevision;
    return mangaDirectoryScale(revision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale);
  }

  private pillHeight(): number {
    return Math.max(36, Math.ceil(16 * this.footerFontScale()) + 12);
  }

  private effectivePosition(): string {
    return this.positionSummary.length > 0 ? this.positionSummary : this.pagePosition;
  }

  private bottomInset(): number {
    return this.widePanel ? 16 : 12;
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Column()
          .width('100%')
          .height(this.pillHeight() + 12 + this.bottomInset() + 26)
          .linearGradient({
            direction: GradientDirection.Top,
            colors: [
              [readerAppColor('app.directory.edgeFade', this.scheme), 0],
              [readerAppColor('app.directory.edgeFade', this.scheme), 0.58],
              [readerAppColor('app.directory.edgeFadeTransparent', this.scheme), 1],
            ],
          })
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }.width('100%').height(0).clip(false).hitTestBehavior(HitTestMode.None);

      Column() {
        Row({ space: 6 }) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row({ space: 6 }) {
            Image(this.scheme === 'night' ? $r('app.media.manga_sheet_locate_theme_night') :
              $r('app.media.manga_sheet_locate'))
              .width(14).height(14).flexShrink(0).accessibilityLevel('no');
            Text(this.title)
              .layoutWeight(1)
              .constraintSize({ minWidth: 0 })
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
              .fontWeight(FontWeight.Medium)
              .fontSize(12)
              .lineHeight('16fp')
              .halfLeading(true)
              .minFontScale(Math.min(1, this.footerFontScale()))
              .maxFontScale(Math.max(1, this.footerFontScale()))
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
            if (this.effectivePosition().length > 0) {
              Text(this.effectivePosition())
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
                .fontWeight(FontWeight.Medium)
                .fontSize(11)
                .lineHeight('14fp')
                .halfLeading(true)
                .fontFeature('"tnum" 1')
                .opacity(0.75)
                .minFontScale(Math.min(1, this.footerFontScale()))
                .maxFontScale(Math.max(1, this.footerFontScale()))
                .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .flexShrink(0);
            }
          }.width('100%').height(this.pillHeight()).padding({ left: 12, right: 12 })
            .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
        }
          .layoutWeight(1)
          .constraintSize({ minWidth: 44 })
          .height(this.pillHeight())
          .padding(0)
          .opacity(this.locateEnabled ? 1 : 0.55)
          .responseRegion(readerActionTouchRegion('100%', this.pillHeight()))
          .attributeModifier(new ReaderActionAccessibility(
            `定位当前章节：${this.title}${this.effectivePosition().length > 0 ? `，${this.effectivePosition()}` : ''}`,
            this.locateEnabled, false, true,
            new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme,
              this.pillHeight() / 2, this.pillHeight() / 2, this.locateEnabled),
            'nativeButton'))
          .onClick((): void => { if (this.locateEnabled) this.onLocateCurrent(); });

        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Image(this.scheme === 'night' ? $r('app.media.reader_directory_top_theme_night') :
            $r('app.media.reader_directory_top'))
            .width(15).height(15).accessibilityLevel('no');
        }
          .width(this.pillHeight())
          .height(this.pillHeight())
          .flexShrink(0)
          .padding(0)
          .opacity(this.edgeEnabled ? 1 : 0.55)
          .responseRegion(readerActionTouchRegion(this.pillHeight(), this.pillHeight()))
          .attributeModifier(new ReaderActionAccessibility('回到目录顶部', this.edgeEnabled, false, true,
            new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.scheme), this.scheme,
              this.pillHeight() / 2, this.pillHeight() / 2, this.edgeEnabled),
            'nativeButton'))
          .onClick((): void => { if (this.edgeEnabled) this.onTop(); });

        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Image(this.scheme === 'night' ? $r('app.media.reader_directory_bottom_theme_night') :
            $r('app.media.reader_directory_bottom'))
            .width(15).height(15).accessibilityLevel('no');
        }
          .width(this.pillHeight())
          .height(this.pillHeight())
          .flexShrink(0)
          .padding(0)
          .opacity(this.edgeEnabled ? 1 : 0.55)
          .responseRegion(readerActionTouchRegion(this.pillHeight(), this.pillHeight()))
          .attributeModifier(new ReaderActionAccessibility('前往目录底部', this.edgeEnabled, false, true,
            new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.scheme), this.scheme,
              this.pillHeight() / 2, this.pillHeight() / 2, this.edgeEnabled),
            'nativeButton'))
          .onClick((): void => { if (this.edgeEnabled) this.onBottom(); });
        }
          .width('100%')
          .padding(6)
          .borderRadius(999)
          .backgroundColor(readerAppColor('app.navigation.floatingSurface', this.scheme))
          .border({ width: visual.borderWidth, color: readerAppColor('app.navigation.floatingBorder', this.scheme) })
          .shadow(readerSurfaceElevation('floating', this.scheme))
          .hitTestBehavior(HitTestMode.Default)
          .onTouch((): void => {});
      }
        .width('100%')
        .padding({ left: 12, right: 12, bottom: this.bottomInset() })
        .hitTestBehavior(HitTestMode.Transparent);
    }
      .width('100%')
      .clip(false)
      .hitTestBehavior(HitTestMode.Transparent)
      .onAreaChange((_old: Area, area: Area): void => {
        const height = readerPageAreaLength(area.height);
        if (Number.isFinite(height) && height > 0) this.onHeightChanged(height);
      });
  }
}
