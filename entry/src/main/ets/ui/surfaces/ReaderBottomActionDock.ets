import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision } from '../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import type { ReaderFooterMode } from '../layout/ReaderPageChromeFrame';
import { readerFrostedBarMaterial, readerFrostedPanelMaterial, readerFrostedSheetBorder, readerFrostedSurfaceElevation, readerSurfaceElevation } from './ReaderSurfaceSpecs';
import { defaultNavigationPreferences, READER_NO_SHADOW, ReaderImmersiveMaterialModifier,
  readerSurfaceMaterialDecision } from './ReaderSurfaceMaterial';

/**
 * Shared secondary-page bottom action dock.
 * Unifies rounded/flat border radius, safe padding, frosted/solid surface material
 * and top divider across multi-select, downloads, source batch and directory docks.
 */
@Component
export struct ReaderBottomActionDock {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageLink('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop scheme: string = '';
  @Prop mode: ReaderFooterMode = 'floatingActionBar';
  @Prop topRadius: number = 24;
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

  private effectiveRadius(): number {
    return this.mode === 'solid' ? 0 : this.topRadius;
  }

  private usesMaterialBacking(): boolean {
    return this.useDockMaterial && this.mode !== 'solid';
  }

  private material(): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision('floatingDock', this.appearancePreferences,
      this.effectiveScheme(), this.systemScheme);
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
        bottom: this.paddingBottom,
        left: this.paddingLeft,
        right: this.paddingRight,
      })
      .borderRadius(this.effectiveRadius() > 0 ? { topLeft: this.effectiveRadius(), topRight: this.effectiveRadius() } : 0)
      .backgroundColor(this.mode === 'solid'
        ? readerAppColor('TOK_PAPER', this.effectiveScheme())
        : (this.usesMaterialBacking() && (this.material().native || this.material().frosted)
          ? Color.Transparent
          : readerAppColor('app.surface.dock', this.effectiveScheme())))
      .backgroundEffect(this.usesMaterialBacking() && this.material().frosted
        ? (this.mode === 'floatingActionBar'
          ? readerFrostedPanelMaterial(this.effectiveScheme())
          : readerFrostedBarMaterial(this.effectiveScheme()))
        : undefined)
      .border(this.mode === 'solid'
        ? { width: { top: 1 }, color: readerAppColor('TOK_LINE', this.effectiveScheme()) }
        : (this.usesMaterialBacking() && this.material().frosted
          ? { width: { top: 1 }, color: readerFrostedSheetBorder(this.effectiveScheme()) }
          : { width: { top: 1 }, color: readerAppColor('app.border.control', this.effectiveScheme()) }))
      .clip(this.effectiveRadius() > 0)
      .attributeModifier(this.usesMaterialBacking() ? new ReaderImmersiveMaterialModifier(this.material()) : undefined);
    }
    .width('100%')
    .borderRadius(this.effectiveRadius() > 0 ? { topLeft: this.effectiveRadius(), topRight: this.effectiveRadius() } : 0)
    .shadow(this.mode !== 'solid' && this.dockElevated && !(this.usesMaterialBacking() && this.material().native) ?
      (this.usesMaterialBacking() && this.material().frosted ? readerFrostedSurfaceElevation('sheet', this.effectiveScheme()) :
        readerSurfaceElevation('sheet', this.effectiveScheme())) : READER_NO_SHADOW)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((): void => {});
  }
}
