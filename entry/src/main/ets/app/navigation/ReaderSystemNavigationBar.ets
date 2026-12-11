import lazy { HdsTabs, hdsMaterial } from '@kit.UIDesignKit';
import type { HdsTabsFloatingStyle } from '@kit.UIDesignKit';
import { MAIN_TABS, readerNativeMainTabIconResource, type MainTabDef } from './ReaderMainTabs';
import { resolveReaderBottomNavigationPaint, resolveReaderNavigationRailPaint, type ReaderNavigationAppearance, type ReaderNavigationPreferences,
  type ReaderSurfaceMaterialDecision, type ReaderSurfacePaintStrategy } from '../../common/HarmonyCapabilityPolicy';
import { readerHarmonyCapabilities } from '../../common/HarmonyCapabilityProbe';
import { readerAppColor } from '../../ui/foundation/ReaderAppColors';
import { defaultNavigationPreferences, ReaderImmersiveMaterialModifier, readerNativeHostMaterial } from '../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedBarMaterial, readerSurfaceLayerSpec, READER_EFFECT_SYS_OPTIONS } from '../../ui/surfaces/ReaderSurfaceSpecs';

const NATIVE_FLOATING_SHADOW_BLEED_X: number = 28;
const NATIVE_FLOATING_SHADOW_BLEED_TOP: number = 12;
const NATIVE_FLOATING_SHADOW_BLEED_BOTTOM: number = 28;

/** HDS renders the bounded navigation bar. The shell's routed page and its
 * scroller stay mounted as siblings of this navigation-only host. */
@Component
export struct ReaderSystemNavigationBar {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationAppearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop current: string = 'bookshelf';
  @Prop appearance: ReaderNavigationAppearance = 'adaptive';
  @Prop surfaceWidth: number = 0;
  @Prop surfaceHeight: number = 0;
  @Prop vertical: boolean = false;
  @Prop inputEnabled: boolean = true;
  onSelect: (key: string) => void = (_key: string): void => {};
  onCurrentTap: (key: string) => void = (_key: string): void => {};
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  build() {
    if (this.surfaceWidth > 0 && this.surfaceHeight > 0) {
      if (this.vertical) this.rail();
      else this.bottomBar();
    }
  }

  @Builder
  private tabSlot(tab: MainTabDef) {
    TabContent() {
      Stack() {}.width(0).height(0).accessibilityLevel('no');
    }.tabBar(BottomTabBarStyle.of($r(`app.media.${readerNativeMainTabIconResource(tab.key, tab.key === this.current, this.scheme)}`),
      tab.label)
      .labelStyle({ selectedColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
        unselectedColor: readerAppColor('TOK_MUTED', this.scheme) }).id(`reader-main-tab-${tab.key}`));
  }

  @Builder
  private tabItems() {
    ForEach(MAIN_TABS, (tab: MainTabDef): void => {
      this.tabSlot(tab);
    }, (tab: MainTabDef): string => tab.key);
  }

  @Builder
  private bottomBar() {
    Stack({ alignContent: Alignment.TopStart }) {
      ForEach([`${this.scheme}:${this.appearance}`], (_renderKey: string): void => {
        HdsTabs({ index: this.selectedIndex() }) {
          this.tabItems();
        }.width(this.surfaceWidth + 2 * NATIVE_FLOATING_SHADOW_BLEED_X)
        .height(this.surfaceHeight + NATIVE_FLOATING_SHADOW_BLEED_TOP + NATIVE_FLOATING_SHADOW_BLEED_BOTTOM)
        .position({ x: -NATIVE_FLOATING_SHADOW_BLEED_X, y: -NATIVE_FLOATING_SHADOW_BLEED_TOP })
        .vertical(false).barPosition(BarPosition.End).barOverlap(true)
        .backgroundColor(Color.Transparent)
        .barBackgroundColor(this.bottomPaint() === 'solid' ? this.solidFill() : Color.Transparent)
        .barBackgroundBlurStyle(BlurStyle.NONE)
        .divider(undefined)
        .clip(false)
        .responseRegion({
          x: NATIVE_FLOATING_SHADOW_BLEED_X,
          y: NATIVE_FLOATING_SHADOW_BLEED_TOP,
          width: this.surfaceWidth,
          height: this.surfaceHeight,
        })
        .barFloatingStyle(this.floatingStyle())
        .scrollable(false).animationDuration(0)
        .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.inputEnabled ? 'auto' : 'no-hide-descendants')
        .onContentWillChange(this.selectionHandler(this.current))
        .onTabBarClick(this.currentTapHandler(this.current));
      }, (renderKey: string): string => renderKey);
    }.width(this.surfaceWidth).height(this.surfaceHeight).clip(false);
  }

  @Builder
  private rail() {
    Stack() {
      if (this.railPaint() === 'frostedFallback') {
        Row() {}
          .width(this.surfaceWidth).height(this.surfaceHeight)
          .backgroundColor(Color.Transparent)
          .backgroundEffect(readerFrostedBarMaterial(this.scheme), READER_EFFECT_SYS_OPTIONS)
          .hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
      }
      ForEach([`${this.scheme}:${this.appearance}:${this.navigationAppearance.renderMode}`], (_renderKey: string): void => {
        HdsTabs({ index: this.selectedIndex() }) {
          this.tabItems();
        }.width(this.surfaceWidth).height(this.surfaceHeight)
        .vertical(true).barPosition(BarPosition.Start).barOverlap(false).barMode(BarMode.Fixed)
        .barWidth(this.surfaceWidth).barHeight(this.surfaceHeight)
        .barBackgroundColor(this.railPaint() === 'solidFallback' ? this.solidFill() : Color.Transparent)
        .barBackgroundBlurStyle(BlurStyle.NONE)
        .backgroundColor(Color.Transparent)
        .border({ width: 0, color: Color.Transparent }).shadow(undefined)
        .attributeModifier(new ReaderImmersiveMaterialModifier(this.railMaterial()))
        .scrollable(false).animationDuration(0)
        .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
        .accessibilityLevel(this.inputEnabled ? 'auto' : 'no-hide-descendants')
        .onContentWillChange(this.selectionHandler(this.current))
        .onTabBarClick(this.currentTapHandler(this.current));
      }, (renderKey: string): string => renderKey);
    }.width(this.surfaceWidth).height(this.surfaceHeight);
  }

  private railMaterial(): ReaderSurfaceMaterialDecision | undefined {
    return this.appearance === 'immersive' ?
      readerNativeHostMaterial('navigationBar', this.navigationAppearance, this.scheme, this.systemScheme) :
      undefined;
  }

  private railPaint(): ReaderSurfacePaintStrategy {
    return resolveReaderNavigationRailPaint(this.appearance, this.navigationAppearance,
      readerHarmonyCapabilities(), this.scheme, this.systemScheme);
  }

  private bottomPaint(): 'solid' | 'adaptive' | 'immersive' {
    return resolveReaderBottomNavigationPaint(this.appearance, this.navigationAppearance, readerHarmonyCapabilities());
  }

  private solidFill(): string {
    return readerSurfaceLayerSpec('chromeBar', this.scheme, 'solid').fill;
  }

  private selectedIndex(): number {
    return Math.max(0, MAIN_TABS.findIndex((tab: MainTabDef): boolean => tab.key === this.current));
  }

  private floatingStyle(): HdsTabsFloatingStyle {
    const paint = this.bottomPaint();
    return {
      barWidth: { smallWidth: this.surfaceWidth, mediumWidth: this.surfaceWidth, largeWidth: this.surfaceWidth },
      barBottomMargin: NATIVE_FLOATING_SHADOW_BLEED_BOTTOM,
      gradientMask: { maskColor: Color.Transparent, maskHeight: 0 },
      adaptToHandedness: readerHarmonyCapabilities().grip,
      systemMaterialEffect: {
        materialType: paint === 'solid' ? hdsMaterial.MaterialType.NONE :
          paint === 'immersive' ? hdsMaterial.MaterialType.IMMERSIVE : hdsMaterial.MaterialType.ADAPTIVE,
        materialLevel: hdsMaterial.MaterialLevel.ADAPTIVE,
      },
    };
  }

  private selectionHandler(presentedTab: string): (_from: number, to: number) => boolean {
    return (_from: number, index: number): boolean => {
      const tab = MAIN_TABS[index];
      if (!this.mounted || tab === undefined) return false;
      // The index Prop itself can trigger this callback. Admit owner-driven
      // paint even if the platform has not yet replaced the old closure.
      if (tab.key === this.current) return true;
      if (this.inputEnabled && presentedTab === this.current) this.onSelect(tab.key);
      // The routed page owns selected state. Veto HDS-local selection.
      return false;
    };
  }

  private currentTapHandler(presentedTab: string): (index: number) => void {
    return (index: number): void => {
      if (this.mounted && this.inputEnabled && presentedTab === this.current &&
        MAIN_TABS[index]?.key === presentedTab) this.onCurrentTap(presentedTab);
    };
  }
}
