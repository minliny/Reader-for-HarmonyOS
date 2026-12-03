import { MainTabShell } from '../../../app/navigation/MainTabShell';
import { ReaderStandardPage } from '../../../ui/layout/ReaderStandardPage';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { AppTopBar } from '../../../ui/chrome/AppTopBar';

// SettingsShell —— Settings 页面骨架 (FIGMA_NATIVE_UI_ARCHITECTURE_PLAN §七/§十)。
// 负责 Settings Home TopBar + BackTopBar + Scroll Content + BottomNav + 子页返回结构 +
// 响应式页面边距。Settings 分 Home 与 General 两态(不互替): Home 显示设置菜单 + 底部栏,
// General 显示返回栏 + 通用设置区块。页面只提供 homeContent/generalContent + activeSection/
// onSectionChange + 导航回调; 不复制 TopBar/BackBar/BottomNav/Scroll 骨架。
// 首页复用 MainTabShell 的导航宿主；ReaderStandardPage 持有滚动与测量。
// onOverlayOriginChange 上报宿主全局坐标，供业务浮层换算触发条相对位置。
@Component
export struct SettingsShell {
  @Prop @Watch('onActiveSectionChanged') activeSection: 'home' | 'general' = 'home';
  @Prop routeCurrent: boolean = true;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop navigationGeneration: number = 0;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop @Watch('scrollHomeToTop') homeScrollTopRequest: number = 0;
  @Prop tapBottomScrollTop: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop showOverlay: boolean = false;
  @Prop boundedOverlayVisible: boolean = false;
  @Prop homeScrollY: number = 0;
  onSectionChange: (section: 'home' | 'general') => void = (_section: 'home' | 'general'): void => {};
  onBack: () => void = (): void => {};
  onOpenSourceManagement: () => void = (): void => {};
  onOpenSync: () => void = (): void => {};
  onRssRequested: () => void = (): void => {};
  onDiscoverRequested: () => void = (): void => {};
  onOverlayOriginChange: (x: number, y: number, width: number, height: number) => void =
    (_x: number, _y: number, _width: number, _height: number): void => {};
  @BuilderParam homeContent: () => void;
  @BuilderParam generalContent: () => void;
  @BuilderParam overlayContent: (contentStartInset: number) => void;
  @BuilderParam boundedOverlayContent: () => void = this.emptySlot;
  @Builder private emptySlot() {}
  homeScroller: Scroller = new Scroller();
  private readonly generalScroller: Scroller = new Scroller();
  @State private paneOriginX: number = -1;
  @State private paneWidthVp: number = -1;

  build() {
    if (this.embeddedWide) {
      ReaderStandardPage({
        floatingHeader: true,
        embeddedWide: true,
        headerTopSafeInset: this.headerTopSafeInset,
        variant: this.activeSection === 'home' ? 'settingsHome' : 'settingsGeneral',
        scroller: this.activeSection === 'home' ? this.homeScroller : this.generalScroller,
        initialScrollY: this.activeSection === 'home' ? this.homeScrollY : 0,
        content: (): void => {
          if (this.activeSection === 'home') this.homeContent();
          else this.generalContent();
        },
        header: (): void => { this.embeddedTopBar(); },
        overlayContent: (contentStartInset: number): void => { this.pageOverlay(contentStartInset); },
        boundedOverlayVisible: this.boundedOverlayVisible,
        boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
      }).onAreaChange((_old: Area, next: Area): void => this.reportOverlayOrigin(next));
    } else if (this.activeSection === 'home') {
      MainTabShell({
        activeTab: 'settings', standardScroll: true, standardPageVariant: 'settingsHome', scroller: this.homeScroller,
        floatingHeader: true,
        headerTopSafeInset: this.headerTopSafeInset,
        standardInitialScrollY: this.homeScrollY,
        navigationGeneration: this.navigationGeneration,
        sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
        onMainTab: (key: string): void => this.onMainTab(key),
        onCurrentTabTap: (_key: string): void => this.scrollHomeToTop(),
        content: (): void => { this.homeContent(); },
        header: (): void => { this.homeTopBar(); },
        scrollOverlayContent: (contentStartInset: number): void => { this.pageOverlay(contentStartInset); },
        boundedOverlayVisible: this.boundedOverlayVisible,
        boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
      }).onAreaChange((_old: Area, next: Area): void => this.reportOverlayOrigin(next));
    } else {
      ReaderStandardPage({
        floatingHeader: true,
        headerTopSafeInset: this.headerTopSafeInset,
        variant: 'settingsGeneral',
        scroller: this.generalScroller,
        content: (): void => { this.generalContent(); },
        header: (): void => { this.generalTopBar(); },
        overlayContent: (contentStartInset: number): void => { this.pageOverlay(contentStartInset); },
        boundedOverlayVisible: this.boundedOverlayVisible,
        boundedOverlayContent: (): void => { this.boundedOverlayContent(); },
      }).onAreaChange((_old: Area, next: Area): void => this.reportOverlayOrigin(next));
    }
  }

  @Builder
  private embeddedTopBar() {
    PageBackBar({ floating: true, centered: true, elevation: 'floating', showBack: false,
      paneOriginX: this.embeddedWide ? this.paneOriginX : -1, paneWidthVp: this.embeddedWide ? this.paneWidthVp : -1,
      title: this.activeSection === 'home' ? '设置' : '通用设置' });
  }

  @Builder
  private homeTopBar() {
    AppTopBar({ title: '设置', floating: true, centered: true });
  }

  @Builder
  private generalTopBar() {
    PageBackBar({ floating: true, centered: true, elevation: 'floating', title: '通用设置', onBack: (): void => this.onSectionChange('home') });
  }

  @Builder
  private pageOverlay(contentStartInset: number) {
    if (this.showOverlay) { this.overlayContent(contentStartInset); }
  }

  private reportOverlayOrigin(area: Area): void {
    const x = readerPageAreaLength(area.globalPosition.x);
    const width = readerPageAreaLength(area.width);
    if (Number.isFinite(x)) this.paneOriginX = x;
    if (Number.isFinite(width) && width > 0) this.paneWidthVp = width;
    if (!this.routeCurrent) return;
    // Area.globalPosition 已是 vp 单位，不能再 px2vp。
    this.onOverlayOriginChange(x, readerPageAreaLength(area.globalPosition.y), width, readerPageAreaLength(area.height));
  }

  private onMainTab(key: string): void {
    if (!this.routeCurrent) return;
    if (key === 'bookshelf') {
      this.onBack();
    } else if (key === 'discover') {
      this.onDiscoverRequested();
    } else if (key === 'rss') {
      this.onRssRequested();
    }
    // 'settings' is this page; MainTabBar suppresses the current tab.
  }

  private onActiveSectionChanged(): void {
    if (this.activeSection === 'general') {
      try { this.generalScroller.scrollEdge(Edge.Top); } catch (_unbound) { /* General scroller not bound until the section mounts; reset is best-effort. */ }
    }
  }

  private scrollHomeToTop(): void {
    if (!this.routeCurrent || !this.tapBottomScrollTop || this.activeSection !== 'home') return;
    this.homeScroller.scrollTo({ xOffset: 0, yOffset: 0, animation: !this.reduceMotion });
  }

}
