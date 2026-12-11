import { isReaderNativeChromeStyle } from '../../common/HarmonyCapabilityPolicy';
import { READER_LAYOUT_DEBUG_BUILD } from '../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantTag } from '../../ui/layout/LayoutInvariantEvaluator';
import { READER_STANDARD_FLOATING_HEADER_INSET } from '../layout/ReaderPageGeometry';
import { readerLayoutCarrierResponseRegion } from '../layout/ReaderPageNativeAttributes';
import { readerAppColor } from '../foundation/ReaderThemeRegistry';
import { TOK_SCREEN_INSET } from '../foundation/ReaderLayoutTokens';
import {
  TOK_HOME_TOP_BAR_INSET,
} from '../foundation/ReaderTokens';
import { readerWindowMetrics } from '../foundation/ReaderWindowEnvironment';
import {
  readerInteractiveSafeLeft,
  readerInteractiveSafeRight,
} from '../foundation/ReaderWindowMetrics';
import { TYPE_APP_HOME_TITLE, TYPE_PAGE_TITLE } from '../foundation/ReaderTypography';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD } from '../foundation/ReaderFontFamilies.ts';
import { APP_FLOATING_HEADER_BAR_HEIGHT, APP_FLOATING_HEADER_TOP_GAP, APP_HEADER_BAR_HEIGHT } from '../foundation/ReaderHeaderMetrics';
import { readerScaledBarHeight } from '../foundation/ReaderSurfaceResolvers';
import { readerClassicFloatingSurface, readerHeaderVeilBorder, readerSurfaceElevation } from '../surfaces/ReaderSurfaceSpecs';
import type { ReaderNavigationPreferences } from '../../common/HarmonyCapabilityPolicy';
import {
  defaultNavigationPreferences,
  READER_NO_SHADOW,
} from '../surfaces/ReaderSurfaceMaterial';

const CLASSIC_HOME_BAR_CONTROL_INSET = TOK_SCREEN_INSET - READER_STANDARD_FLOATING_HEADER_INSET;

export class ReaderClassicFloatingPillModifier implements AttributeModifier<CommonAttribute> {
  private readonly scheme: string;
  private readonly radius: number;
  private readonly active: boolean;

  constructor(scheme: string, radius: number, active: boolean = true) {
    this.scheme = scheme;
    this.radius = radius;
    this.active = active;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    if (!this.active) {
      instance.backgroundColor(Color.Transparent)
        .border({ width: 0, color: Color.Transparent })
        .borderRadius(0)
        .clip(false)
        .shadow(READER_NO_SHADOW);
      return;
    }
    instance.backgroundColor(readerClassicFloatingSurface(this.scheme))
      .border({ width: 1, color: readerHeaderVeilBorder(this.scheme) })
      .borderRadius(this.radius)
      .clip(false)
      .shadow(readerSurfaceElevation('raised', this.scheme));
  }
}

// AppTopBar —— 首页顶部标题栏统一组件 (Figma HomeTopBar): 58 高、左右 20 + 顶部 6
// 内边距、29px 思源黑体 UI 粗题 + 可选尾部槽。收敛 Bookshelf/Discover/Settings 三页
// 标题栏 (此前各页复制 Row+title+按钮 结构)。RSS 例外:其 Figma 节点 (2305:26) 为
// 胶囊簇紧贴标题 (Container 距标题 10)、非右对齐尾部, 与 layoutWeight 标题模型互斥,
// 故 RssPage 保留页私有实现 (见该页注释)。
@Component
export struct AppTopBar {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationAppearance: ReaderNavigationPreferences = defaultNavigationPreferences();

  @StorageProp('readerWindowMetricsRevision') readerWindowMetricsRevision: number = 0;
  @Prop title: string = '';
  /** Visible boundary for a fixed header, requested by the bookshelf review. */
  divider: boolean = false;
  @Prop floating: boolean = false;
  /** Zero lets the control slots track an uncapped page grid. */
  @Prop floatingContentMaxWidth: number = 576;
  /** Fixed app headers use a solid surface by default. Transparent is an
   * explicit overlay variant and must be selected by the owning page. */
  @Prop surface: 'solid' | 'transparent' = 'solid';
  /** Floating manga/shelf headers use a symmetric slot grid so the title is centered. */
  @Prop centered: boolean = false;
  @Prop headerInvariantId: string = 'app-top-bar';
  @Prop headerInvariantScope: string = '';
  @Prop titleInvariantId: string = 'top-bar-title';
  @BuilderParam leading?: () => void;
  /** 可选尾部槽 (图标钮簇);未传时不渲染。 */
  @BuilderParam trailing?: () => void;

  private nativeChrome(): boolean {
    return this.floating && isReaderNativeChromeStyle(this.navigationAppearance);
  }

  private effectiveFloating(): boolean {
    return this.floating && !this.nativeChrome();
  }

  private barHeight(): number {
    const scale = this.readerWindowMetricsRevision < 0 ? 1 : readerWindowMetrics().systemFontScale;
    return this.effectiveFloating()
      ? readerScaledBarHeight(APP_FLOATING_HEADER_BAR_HEIGHT, 28, scale, 0)
      : readerScaledBarHeight(APP_HEADER_BAR_HEIGHT, TYPE_APP_HOME_TITLE.lineHeightFp as number, scale, 6);
  }

  private floatingControlInset(left: boolean): number {
    if (this.readerWindowMetricsRevision < 0) return CLASSIC_HOME_BAR_CONTROL_INSET;
    const metrics = readerWindowMetrics();
    const safeEdge = left ? readerInteractiveSafeLeft(metrics) : readerInteractiveSafeRight(metrics);
    return Math.max(0, TOK_SCREEN_INSET - Math.max(READER_STANDARD_FLOATING_HEADER_INSET, safeEdge));
  }

  build() {
    Row() {
      if (this.effectiveFloating() && this.centered) {
        if (this.leading !== undefined) {
          this.leading();
        } else {
          Blank().width(44).height(44);
        }

        Text(this.title)
          .layoutWeight(1)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Center)
          .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'header-content', id: this.titleInvariantId } as LayoutInvariantTag : undefined)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
          .fontWeight(FontWeight.Bold)
          .fontSize(TYPE_PAGE_TITLE.fontSizeFp)
          .lineHeight(`${TYPE_PAGE_TITLE.lineHeightFp}fp`)
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));

        if (this.trailing !== undefined) {
          this.trailing();
        } else {
          Blank().width(44).height(44);
        }
      } else {
        Text(this.title)
          .layoutWeight(1)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: 'header-content', id: this.titleInvariantId } as LayoutInvariantTag : undefined)
          .fontFamily(TYPE_APP_HOME_TITLE.fontFamily)
          .fontWeight(TYPE_APP_HOME_TITLE.fontWeight)
          .fontSize(TYPE_APP_HOME_TITLE.fontSizeFp)
          .lineHeight(`${TYPE_APP_HOME_TITLE.lineHeightFp}fp`)
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));

        if (this.trailing !== undefined) {
          this.trailing();
        }
      }
    }
    .width('100%')
    .customProperty('readerLayoutInvariant', typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD
        ? { role: this.effectiveFloating() ? 'floating-header' : 'fixed-header', id: this.headerInvariantId,
          scope: this.headerInvariantScope.length > 0 ? this.headerInvariantScope : undefined,
          expectedHeightVp: this.barHeight(), expectedTopGapVp: this.effectiveFloating() ? APP_FLOATING_HEADER_TOP_GAP : 0 } as LayoutInvariantTag : undefined)
    .constraintSize({ minHeight: this.barHeight(), maxWidth: this.effectiveFloating() && this.floatingContentMaxWidth > 0
      ? this.floatingContentMaxWidth + 2 * CLASSIC_HOME_BAR_CONTROL_INSET : undefined })
    .padding({ left: this.effectiveFloating() ? this.floatingControlInset(true) : this.leftInset(),
      right: this.effectiveFloating() ? this.floatingControlInset(false) : this.rightInset(),
      top: this.effectiveFloating() ? 0 : 6 })
    .alignItems(VerticalAlign.Center)
    .backgroundColor(this.nativeChrome() ? Color.Transparent :
      this.effectiveFloating() ?
        readerClassicFloatingSurface(this.appThemeScheme) :
        (!this.floating && this.surface === 'solid') ?
          readerAppColor('TOK_PAPER', this.appThemeScheme) : Color.Transparent)
    .border({ width: this.nativeChrome() || this.effectiveFloating() ? 0 : { bottom: this.divider ? 1 : 0 },
      color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    // Keep the stroke in paint so it cannot inset the control slots.
    .outline(this.effectiveFloating() ? { width: 1, color: readerHeaderVeilBorder(this.appThemeScheme),
      radius: this.barHeight() / 2 } : undefined)
    .borderRadius(this.effectiveFloating() ? this.barHeight() / 2 : 0)
    .clip(false)
    .shadow(this.nativeChrome() ? READER_NO_SHADOW :
      readerSurfaceElevation(this.effectiveFloating() ? 'raised' : 'fixed', this.appThemeScheme))
    .hitTestBehavior(HitTestMode.Default).responseRegion(readerLayoutCarrierResponseRegion(this.effectiveFloating() || (!this.nativeChrome() && this.surface === 'solid')))
    .onTouch((): void => {});
  }

  private leftInset(): number {
    if (this.effectiveFloating()) return TOK_HOME_TOP_BAR_INSET;
    if (this.readerWindowMetricsRevision < 0) {
      return TOK_HOME_TOP_BAR_INSET;
    }
    return Math.max(
      TOK_HOME_TOP_BAR_INSET,
      readerInteractiveSafeLeft(readerWindowMetrics()),
    );
  }

  private rightInset(): number {
    if (this.effectiveFloating()) return TOK_HOME_TOP_BAR_INSET;
    if (this.readerWindowMetricsRevision < 0) {
      return TOK_HOME_TOP_BAR_INSET;
    }
    return Math.max(
      TOK_HOME_TOP_BAR_INSET,
      readerInteractiveSafeRight(readerWindowMetrics()),
    );
  }
}
