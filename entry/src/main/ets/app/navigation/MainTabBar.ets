import { ReaderBottomNavigation } from './ReaderBottomNavigation';
import { readerMainTabIconResource } from './ReaderMainTabs';
import { readerAppColor } from '../../ui/foundation/ReaderThemeRegistry';
import { ReaderRaisedSurface } from '../../ui/surfaces/ReaderRaisedSurface';
import { defaultNavigationPreferences, READER_NO_SHADOW, ReaderImmersiveMaterialModifier, readerSurfaceMaterialDecision } from '../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedBarMaterial, readerFrostedSurfaceElevation } from '../../ui/surfaces/ReaderSurfaceSpecs';
import type { ReaderNavigationPreferences, ReaderSurfaceMaterialDecision }
  from '../HarmonyCapabilityPolicy';
import { readerPageAreaLength } from '../../ui/layout/ReaderPageShell';
import { registerReaderShelfFonts } from '../../ui/foundation/ReaderFonts';
import { ReaderPressFeedback } from '../../ui/foundation/ReaderPressFeedback';
import { ReaderWindowCoordinator } from '../ReaderWindowCoordinator';
import { readerMainTabItemHeight } from '../../ui/layout/ReaderFloatingBarMetrics';
import { resolveReaderRaisedShape } from '../../ui/layout/ReaderRaisedShape';
import {
  TOK_BORDER_W,
  TOK_RADIUS_PILL,
} from '../../ui/foundation/ReaderTokens';
import { TYPE_MAIN_TAB_LABEL } from '../../ui/foundation/ReaderTypography';
import {
  MAIN_TABS,
  MainTabDef,
  MAIN_TAB_RAIL_ITEM_GAP,
  MAIN_TAB_RAIL_PADDING,
  MAIN_TAB_RAIL_WIDTH,
  mainTabRailHeight,
} from './MainNavigationSpec';

// 公共主导航 —— 同一套 tab 配置与 item 样式，可渲染为底部栏或左侧 rail。
// 宽屏 rail 高度由启用 tab 数决定，不再固定 332；两种形态共享表面、边框、
// 图标、字体、选中胶囊、按压语义和无障碍角色。
@Component
export struct MainTabBar {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageProp('readerSystemScheme') private systemScheme: string = 'day';

  @StorageProp('readerWindowMetricsRevision') readerWindowMetricsRevision: number = 0;
  @Prop current: string = 'bookshelf';
  @Prop vertical: boolean = false;
  @State private railSurfaceWidth: number = 0;
  @State private railSurfaceHeight: number = 0;
  onSelect: (key: string) => void = (_key: string): void => {};
  onCurrentTap: (key: string) => void = (_key: string): void => {};

  aboutToAppear(): void {
    registerReaderShelfFonts(this.getUIContext().getFont());
  }

  build() {
    if (this.vertical) {
      this.verticalRail();
    } else {
      ReaderBottomNavigation({ current: this.current,
        onSelect: (key: string): void => this.onSelect(key),
        onCurrentTap: (key: string): void => this.onCurrentTap(key),
      });
    }
  }

  @Builder
  private verticalRail() {
    this.verticalRailFrame();
  }

  @Builder
  private verticalRailFrame() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (!this.material().native && !this.material().frosted) {
        ReaderRaisedSurface({ surfaceWidth: this.railSurfaceWidth, surfaceHeight: this.railSurfaceHeight,
          cornerRadius: TOK_RADIUS_PILL, scheme: this.appThemeScheme });
      }
    Column({ space: MAIN_TAB_RAIL_ITEM_GAP }) {
      ForEach(MAIN_TABS, (tab: MainTabDef): void => {
        this.tabItem(tab, true);
      }, (tab: MainTabDef): string => `main-rail-tab-${tab.key}`);
    }
    .width(MAIN_TAB_RAIL_WIDTH)
    .height(mainTabRailHeight(MAIN_TABS.length, this.navigationFontScale()))
    .padding(MAIN_TAB_RAIL_PADDING + (this.material().native ? TOK_BORDER_W : 0))
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Center)
    .backgroundColor(this.material().native || this.material().frosted ?
      Color.Transparent : readerAppColor('app.navigation.floatingSurface', this.appThemeScheme))
    .backgroundEffect(this.material().frosted ? readerFrostedBarMaterial(this.appThemeScheme) : undefined)
    .border(this.material().native ? { width: 0, color: Color.Transparent } :
      { width: TOK_BORDER_W, color: readerAppColor('app.navigation.floatingBorder', this.appThemeScheme) })
    .borderRadius(this.railRadius())
    .attributeModifier(new ReaderImmersiveMaterialModifier(this.material()))
    .clip(true)
    .onAreaChange((_old: Area, area: Area): void => this.recordRaisedSurface(true, area))
    .hitTestBehavior(HitTestMode.Transparent);
    }.width(MAIN_TAB_RAIL_WIDTH).borderRadius(this.railRadius())
      .shadow(this.material().frosted ? readerFrostedSurfaceElevation('raised', this.appThemeScheme) : READER_NO_SHADOW)
      .clip(false).hitTestBehavior(HitTestMode.Transparent);
  }

  private material(): ReaderSurfaceMaterialDecision {
    return readerSurfaceMaterialDecision('navigationBar', this.navigationPreferences, this.appThemeScheme, this.systemScheme);
  }

  private recordRaisedSurface(vertical: boolean, area: Area): void {
    if (vertical !== this.vertical) return;
    const width = readerPageAreaLength(area.width);
    const height = readerPageAreaLength(area.height);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return;
    if (vertical) {
      if (Math.abs(width - this.railSurfaceWidth) > 0.1) this.railSurfaceWidth = width;
      if (Math.abs(height - this.railSurfaceHeight) > 0.1) this.railSurfaceHeight = height;
    }
  }

  @Builder
  private tabItem(tab: MainTabDef, vertical: boolean) {
    Column({ space: 2 }) {
      Stack({ alignContent: Alignment.Center }) {
        this.tabIcon(tab.key);
      }
      .width(30)
      .height(30);

      Text(tab.label)
        .width('100%')
        .fontFamily(TYPE_MAIN_TAB_LABEL.fontFamily)
        .fontWeight(TYPE_MAIN_TAB_LABEL.fontWeight)
        .fontSize(TYPE_MAIN_TAB_LABEL.fontSizeFp)
        .lineHeight(`${TYPE_MAIN_TAB_LABEL.lineHeightFp}fp`)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(TextAlign.Center)
        .fontColor(this.current === tab.key ? readerAppColor('TOK_ON_PRIMARY', this.appThemeScheme) : readerAppColor('TOK_MUTED', this.appThemeScheme));
    }
    .width(vertical ? 60 : undefined)
    .layoutWeight(vertical ? 0 : 1)
    .constraintSize({ minHeight: readerMainTabItemHeight(this.navigationFontScale(), vertical) })
    .justifyContent(FlexAlign.Center)
    .alignItems(HorizontalAlign.Center)
    .backgroundColor(this.current === tab.key ? readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme) : Color.Transparent)
    .borderRadius(this.current === tab.key ? Math.min(60,
      readerMainTabItemHeight(this.navigationFontScale(), vertical)) / 2 : 0)
    .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme,
      Math.min(60, readerMainTabItemHeight(this.navigationFontScale(), vertical)) / 2))
    .id(`reader-main-tab-${tab.key}`)
    .accessibilityText(`${tab.label}${this.current === tab.key ? '，已选中' : ''}`)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .accessibilitySelected(this.current === tab.key)
    .focusable(true)
    .onClick((): void => {
      if (this.current !== tab.key) {
        this.onSelect(tab.key);
      } else {
        this.onCurrentTap(tab.key);
      }
    });
  }

  private navigationFontScale(): number {
    return this.readerWindowMetricsRevision < 0 ? 1 : ReaderWindowCoordinator.metrics().systemFontScale;
  }

  private railRadius(): number {
    return resolveReaderRaisedShape('main-tab-rail', this.railSurfaceWidth || MAIN_TAB_RAIL_WIDTH,
      this.railSurfaceHeight || mainTabRailHeight(MAIN_TABS.length, this.navigationFontScale()), TOK_RADIUS_PILL)?.radius ?? 0;
  }

  @Builder
  private tabIcon(key: string) {
    Image($r(`app.media.${readerMainTabIconResource(key, this.current === key, this.appThemeScheme)}`)).width(24).height(24);
  }
}
