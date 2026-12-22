import { isReaderNativeChromeStyle, type ReaderCustomSurfacePaint, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import type { ReaderFooterMode } from '../layout/ReaderPageChromeFrame';
import { ReaderBackgroundEffectModifier } from '../layout/ReaderPageNativeAttributes';
import { readerClassicFloatingSurface, readerFrostedBarMaterial, readerFrostedSurfaceElevation,
  readerSurfaceElevation, readerSurfaceLayerSpec } from './ReaderSurfaceSpecs';
import { defaultNavigationPreferences, READER_NO_SHADOW, readerCustomSurfacePaint } from './ReaderSurfaceMaterial';

/**
 * Shared secondary-page bottom action dock.
 * Unifies rounded/flat border radius, safe padding, frosted/solid surface material
 * and top divider across multi-select, downloads, source batch and directory docks.
 */
@Component
export struct ReaderBottomActionDock {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop scheme: string = '';
  @Prop mode: ReaderFooterMode = 'floatingActionBar';
  @Prop topRadius: number = 24;
  @Prop dockStrokeWidth: number = 1;
  @Prop paddingTop: number = 12;
  @Prop paddingBottom: number = 0;
  @Prop paddingLeft: number = 0;
  @Prop paddingRight: number = 0;
  @Prop useDockMaterial: boolean = true;
  @Prop dockElevated: boolean = false;
  @BuilderParam content: () => void = this.emptySlot;

  @Builder private emptySlot() {}

  private effectiveScheme(): string {
    return this.scheme.length > 0 ? this.scheme : this.appThemeScheme;
  }

  private isFloatingGlass(): boolean {
    return this.mode !== 'solid' && isReaderNativeChromeStyle(this.appearancePreferences);
  }

  private effectiveRadius(): number {
    return this.mode === 'solid' ? 0 : this.topRadius;
  }

  private usesMaterialBacking(): boolean {
    return this.useDockMaterial && this.mode !== 'solid';
  }

  private material(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('floatingDock', this.appearancePreferences);
  }

  build() {
    Column() {
      Column() {
        this.content();
      }
      .width('100%')
      .alignItems(HorizontalAlign.Center)
      .padding({
        top: this.paddingTop,
        bottom: this.isFloatingGlass() ? this.paddingTop : this.paddingBottom,
        left: this.paddingLeft,
        right: this.paddingRight,
      })
      .borderRadius(this.isFloatingGlass()
        ? this.effectiveRadius()
        : (this.effectiveRadius() > 0 ? { topLeft: this.effectiveRadius(), topRight: this.effectiveRadius() } : 0))
      .attributeModifier(new ReaderBackgroundEffectModifier(
        this.usesMaterialBacking() && this.material().frosted ? Color.Transparent :
          readerClassicFloatingSurface(this.effectiveScheme()),
        this.usesMaterialBacking() && this.material().frosted ? readerFrostedBarMaterial(this.effectiveScheme()) : undefined))
      .border({
        width: this.mode === 'solid' ? { top: 1 } : this.isFloatingGlass() ? this.dockStrokeWidth : { top: this.dockStrokeWidth, left: this.dockStrokeWidth,
          right: this.dockStrokeWidth, bottom: 0 },
        color: readerSurfaceLayerSpec('chromeBar', this.effectiveScheme(),
          this.usesMaterialBacking() && this.material().frosted ? 'frosted' : 'solid').outline,
      })
      .shadow(this.isFloatingGlass() ?
        (this.usesMaterialBacking() && this.material().frosted ? readerFrostedSurfaceElevation('sheet', this.effectiveScheme()) :
          readerSurfaceElevation('sheet', this.effectiveScheme())) : READER_NO_SHADOW)
      .clip(this.effectiveRadius() > 0);
    }
    .width('100%')
    .padding(this.isFloatingGlass()
      ? { left: 16, right: 16, bottom: Math.max(8, this.paddingBottom) }
      : 0)
    .borderRadius(this.isFloatingGlass()
      ? 0
      : (this.effectiveRadius() > 0 ? { topLeft: this.effectiveRadius(), topRight: this.effectiveRadius() } : 0))
    .shadow(this.mode !== 'solid' && this.dockElevated && !this.isFloatingGlass() ?
      (this.usesMaterialBacking() && this.material().frosted ? readerFrostedSurfaceElevation('sheet', this.effectiveScheme()) :
        readerSurfaceElevation('sheet', this.effectiveScheme())) : READER_NO_SHADOW)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((): void => {});
  }
}
