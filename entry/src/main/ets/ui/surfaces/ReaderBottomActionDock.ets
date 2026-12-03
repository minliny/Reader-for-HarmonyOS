import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision } from '../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { readerFrostedBarMaterial, readerFrostedSheetBorder, readerFrostedSurfaceElevation, readerSurfaceElevation } from './ReaderSurfaceSpecs';
import { defaultNavigationPreferences, READER_NO_SHADOW, readerSurfaceMaterialDecision } from './ReaderSurfaceMaterial';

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

  private material(): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision('floatingDock', this.appearancePreferences,
      this.effectiveScheme(), this.systemScheme);
  }

  private isFrosted(): boolean {
    return this.useDockMaterial && this.material().frosted;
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
      .borderRadius(this.topRadius > 0 ? { topLeft: this.topRadius, topRight: this.topRadius } : 0)
      .backgroundColor(this.isFrosted() ? Color.Transparent :
        readerAppColor('app.surface.dock', this.effectiveScheme()))
      .backgroundEffect(this.isFrosted() ? readerFrostedBarMaterial(this.effectiveScheme()) : undefined)
      .border(this.isFrosted() ?
        { width: { top: 1 }, color: readerFrostedSheetBorder(this.effectiveScheme()) } :
        { width: { top: 1 }, color: readerAppColor('app.border.control', this.effectiveScheme()) })
      .clip(this.topRadius > 0);
    }
    .width('100%')
    .borderRadius(this.topRadius > 0 ? { topLeft: this.topRadius, topRight: this.topRadius } : 0)
    .shadow(this.dockElevated ?
      (this.isFrosted() ? readerFrostedSurfaceElevation('sheet', this.effectiveScheme()) :
        readerSurfaceElevation('sheet', this.effectiveScheme())) : READER_NO_SHADOW)
    .clip(false)
    .hitTestBehavior(HitTestMode.Default)
    .onTouch((): void => {});
  }
}
