import { ReaderStandardPage } from '../../ui/layout/ReaderStandardPage';
import {
  publishReaderMainViewport,
  readerMainNavigationMode,
  readerMainRailBottomInset,
  readerMainRailLeading,
  type MainNavigationMode,
} from './MainNavigationSpec';
import { ReaderBottomNavigation } from './ReaderBottomNavigation';
import { MainNavigationOverlay } from './MainNavigationOverlay';
import { ReaderPageScaffold } from '../../ui/layout/ReaderPageScaffold';
import { ReaderPageGeometry, applyReaderStandardFloatingHeader, ReaderPageGeometryInput,
  readerChromePageGeometry } from '../../ui/layout/ReaderPageGeometry';
import { readerFloatingTabOccupiedHeight } from '../../ui/layout/ReaderFloatingBarMetrics';
import { readerWindowMetrics } from '../../ui/foundation/ReaderWindowEnvironment';
import { readerStableContentSafeTop } from '../../ui/foundation/ReaderWindowMetrics';
import { readerPresentedHeaderBottom, type ReaderStandardPageVariant } from '../../ui/layout/ReaderPageShell';
import { ReaderFrameStyle, readerFrameStyle } from '../../ui/layout/ReaderFrameStyle';
import { resolveReaderPageChromeFrameStyle } from '../../ui/layout/ReaderPageChromeFrame';
import { readerAppColor } from '../../ui/foundation/ReaderAppColors';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../ui/surfaces/ReaderSurfaceMaterial';

export type MainTabHeaderKind = 'standard' | 'home' | 'floating' | 'mangaDirectory' | 'selection' | 'search' | 'directoryTools' | 'download' | 'reader';


// MainTabShell —— 主页面(书架/发现/设置)公共骨架 (FIGMA_NATIVE_UI_ARCHITECTURE_PLAN §七)。
// 根背景、固定顶栏与叠层由 ReaderPageScaffold 持有；本壳仅组合主导航和页面槽。
// 顶栏总高度通过共享回调传回滚动内容，导航透明宿主不拦截空白。
// 完成 Tablet 版式的页面可启用共享左侧导航轨道。状态栏 padding
// 与安全区仍由 Index 根 Stack 统一处理，避免双 padding。
@Component
export struct MainTabShell {
  @StorageLink('readerMainViewportRevision') private mainViewportRevision: number = 0;
  @StorageLink('readerWindowMetricsRevision') readerWindowMetricsRevision: number = 0;
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageLink('readerWideNavigationRail') private wideNavigationRail: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop activeTab: string = 'bookshelf';
  @Prop standardScroll: boolean = false;
  @Prop standardPageVariant: ReaderStandardPageVariant = 'settingsHome';
  @Prop standardInitialScrollY: number = 0;
  @Prop floatingHeader: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  // A primary page receives the occupied extent of the app-owned capsule.
  @Prop sharedBottomNavigationHeight: number = -1;
  scroller: Scroller = new Scroller();
  @Prop navigationGeneration: number = 0;
  private mounted: boolean = false;
  onMainTab: (key: string, presentedGeneration?: number) => void = (_key: string): void => {};
  onCurrentTabTap: (key: string, presentedGeneration?: number) => void = (_key: string): void => {};
  @Prop headerKind: MainTabHeaderKind = 'home';
  @Prop headerVisible: boolean = true;
  @Prop headerScrolled: boolean = false;
  @Prop headerTop: number = 0;
  @Prop headerMeasurementKey: number = 0;
  @Prop footerMeasurementKey: number = 0;
  // Bounded recovery is hosted by the standardScroll page branch.
  @Prop boundedOverlayVisible: boolean = false;
  @Prop headerInsetLeft: number = 0;
  @Prop headerInsetRight: number = 0;
  onHeaderHeightChange: (height: number, presentedKey?: number) => void = (_height: number, _presentedKey?: number): void => {};
  onFooterHeightChange: (height: number, presentedKey: number) => void = (_height: number, _presentedKey: number): void => {};
  @BuilderParam content: () => void;
  @BuilderParam header: () => void = this.emptySlot;
  @BuilderParam overlayContent: () => void = this.emptySlot;
  @BuilderParam boundedOverlayContent: () => void = this.emptySlot;
  @BuilderParam scrollOverlayContent: (contentStartInset: number) => void = this.emptyScrollOverlay;
  @Builder private emptyScrollOverlay(_contentStartInset: number) {}
  @Builder private emptySlot() {}

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private requestMainTab(key: string, presentedGeneration: number): void {
    if (!this.mounted || presentedGeneration !== this.navigationGeneration) return;
    this.onMainTab(key, presentedGeneration);
  }

  private requestCurrentTab(key: string, presentedGeneration: number): void {
    if (!this.mounted || presentedGeneration !== this.navigationGeneration) return;
    this.onCurrentTabTap(key, presentedGeneration);
  }

  private footerHeightChangeHandler(navigation: number, measurementKey: number): (height: number, presentedKey: number) => void {
    return (height: number, presentedKey: number): void => {
      if (!this.mounted || navigation !== this.navigationGeneration ||
        measurementKey !== this.footerMeasurementKey || presentedKey !== measurementKey) return;
      this.onFooterHeightChange(height, presentedKey);
    };
  }

  private navigationMode(): MainNavigationMode {
    return readerMainNavigationMode(this.wideNavigationRail, this.mainViewportRevision, this.readerWindowMetricsRevision);
  }

  private resolvedHeaderGeometry(): ReaderPageGeometry {
    if (this.headerVisible && this.headerKind === 'floating' &&
      !isReaderNativeChromeStyle(this.navigationPreferences) &&
      this.headerTop === 0 && this.headerInsetLeft === 0 && this.headerInsetRight === 0) {
      const input = new ReaderPageGeometryInput(readerWindowMetrics());
      applyReaderStandardFloatingHeader(input);
      return readerChromePageGeometry(input.headerTop, input.headerInsetLeft, input.headerInsetRight);
    }
    return readerChromePageGeometry(this.headerTop, this.headerInsetLeft, this.headerInsetRight);
  }

  private pageGeometry(): ReaderPageGeometry {
    const geometry = this.resolvedHeaderGeometry();
    geometry.footer.height = this.restingFooterHeight();
    return geometry;
  }

  private restingFooterHeight(): number {
    if (this.navigationMode() !== 'bottom') return 0;
    return this.sharedBottomNavigationHeight >= 0 ? this.sharedBottomNavigationHeight :
      readerFloatingTabOccupiedHeight(readerWindowMetrics());
  }

  private resolvedHeaderTopSafeInset(): number {
    return Number.isFinite(this.headerTopSafeInset) && this.headerTopSafeInset > 0 ? this.headerTopSafeInset : 0;
  }

  private frameStyle(): ReaderFrameStyle {
    const pageBackground = readerAppColor('TOK_PAPER', this.appThemeScheme);
    const solidHeader = this.headerKind === 'standard' || this.headerKind === 'directoryTools' ?
      readerAppColor('TOK_SURFACE_SOLID', this.appThemeScheme) :
      this.headerKind === 'download' ? readerAppColor('TOK_DOWNLOAD_PAPER', this.appThemeScheme) : pageBackground;
    const transparent = this.headerKind === 'floating' || this.headerKind === 'mangaDirectory' ||
      this.headerKind === 'reader';
    const nativeStyle = isReaderNativeChromeStyle(this.navigationPreferences);
    if (nativeStyle && this.headerVisible && this.activeTab === 'discover') {
      return resolveReaderPageChromeFrameStyle({
        appThemeScheme: this.appThemeScheme,
        navigationPreferences: this.navigationPreferences,
        backgroundColor: pageBackground,
        floatingHeader: true,
        embeddedWide: false,
        scrolled: this.headerScrolled,
        topSafeInset: this.resolvedHeaderTopSafeInset(),
        edgeToEdgeNativeTop: true,
        headerTransparent: true,
        headerBackground: solidHeader,
        footerBackground: pageBackground,
        footerMode: 'floating',
      });
    }
    const nativeEdgeTop = this.activeTab === 'bookshelf' && !this.headerVisible && nativeStyle;
    return readerFrameStyle({ backgroundColor: pageBackground,
      safeArea: nativeEdgeTop ? 'systemVertical' : 'none',
      headerBackground: solidHeader,
      headerTransparent: transparent, footerBackground: pageBackground, footerMode: 'floating' });
  }

  private publishViewport(width: number, height: number): void {
    if (!this.mounted) return;
    const adjustedHeight = this.frameStyle().safeArea === 'systemVertical' ?
      Math.max(0, height - readerStableContentSafeTop(readerWindowMetrics())) : height;
    publishReaderMainViewport(width, adjustedHeight);
  }

  build() {
    if (this.standardScroll) {
      ReaderStandardPage({
        variant: this.standardPageVariant, scroller: this.scroller, floatingHeader: this.floatingHeader,
        headerTopSafeInset: this.headerTopSafeInset,
        initialScrollY: this.standardInitialScrollY,
        onViewportChange: (width: number, height: number): void => {
          this.publishViewport(width, height);
        },
        contentLeadingRail: this.navigationMode() === 'rail' ? readerMainRailLeading() : 0,
        contentEndInset: this.navigationMode() === 'rail' ? readerMainRailBottomInset() : -1,
        initialFooterHeight: this.restingFooterHeight(),
        auditFooterDock: this.sharedBottomNavigationHeight < 0,
        content: (): void => { this.content(); },
        header: (): void => { this.header(); },
        footer: (): void => { this.bottomNavigation(); },
        overlayContent: (startInset: number): void => { this.mainOverlays(startInset); },
        boundedOverlayVisible: this.boundedOverlayVisible,
        boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
      });
    } else {
    ReaderPageScaffold({ frameStyle: this.frameStyle(), headerVisible: this.headerVisible,
      geometry: this.pageGeometry(), headerMeasurementKey: this.headerMeasurementKey,
      footerMeasurementKey: this.footerMeasurementKey,
      auditFooterDock: this.sharedBottomNavigationHeight < 0,
      content: (): void => { this.content(); },
      header: (): void => { this.header(); },
      footer: (): void => { this.bottomNavigation(); },
      overlayContent: (): void => { this.mainOverlays(); },
      onHeaderHeightChange: (height: number, presentedKey: number): void =>
        this.onHeaderHeightChange(readerPresentedHeaderBottom(this.resolvedHeaderGeometry().header.top, height), presentedKey),
      onFooterHeightChange: this.footerHeightChangeHandler(this.navigationGeneration, this.footerMeasurementKey),
    }).onAreaChange((_old: Area, area: Area): void => {
      this.publishViewport(Number.parseFloat(`${area.width}`), Number.parseFloat(`${area.height}`));
    });
    }
  }

  @Builder
  private bottomNavigation() {
    if (this.navigationMode() === 'bottom') {
      if (this.sharedBottomNavigationHeight >= 0) {
        Row().height(this.sharedBottomNavigationHeight).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
      } else {
        ReaderBottomNavigation({ current: this.activeTab,
          onSelect: (key: string): void => this.requestMainTab(key, this.navigationGeneration),
          onCurrentTap: (key: string): void => this.requestCurrentTab(key, this.navigationGeneration) });
      }
    }
  }

  @Builder
  private mainOverlays(contentStartInset: number = 0) {
    MainNavigationOverlay({
      railActive: this.navigationMode() === 'rail',
      activeTab: this.activeTab,
      navigationGeneration: this.navigationGeneration,
      onSelect: (key: string, generation: number): void => this.requestMainTab(key, generation),
      onCurrentTap: (key: string, generation: number): void => this.requestCurrentTab(key, generation),
      overlayContent: (): void => {
        this.overlayContent();
        this.scrollOverlayContent(contentStartInset);
      },
    });
  }
}
