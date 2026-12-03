import { LengthMetrics } from '@kit.ArkUI';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { readerLayoutCarrierResponseRegion } from '../../../ui/layout/ReaderPageNativeAttributes';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { type SourceV9ListAction } from '../presentation/SourceManagementV9';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderLabeledIconAction } from '../../../ui/controls/ReaderLabeledIconAction';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { readerFrostedBarMaterial, readerFrostedSurfaceElevation, readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { READER_NO_SHADOW, ReaderImmersiveMaterialModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { TOK_BORDER_W, TOK_SPACE_CONTROL_INLINE, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { type SourceManagementListOwnerSlot } from './SourceManagementListRow';

@Builder
export function SourceManagementBatchFooter($$: SourceManagementListOwnerSlot, identity: string) {
  if ($$.owner.host.presentation.batchMode()) {
    Stack({ alignContent: Alignment.Bottom }) {
      Stack({ alignContent: Alignment.Bottom }) {
        Column()
          .width('100%')
          .height($$.owner.footerActionHeight() + $$.owner.actionBottomInset() + 20)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no')
          .linearGradient({
            direction: GradientDirection.Top,
            colors: [
              [readerAppColor('app.detail.footerFadeSolid', $$.owner.host.presentation.appThemeScheme()), 0],
              [readerAppColor('app.detail.footerFadeSoft', $$.owner.host.presentation.appThemeScheme()), 0.65],
              [readerAppColor('app.detail.footerFadeTransparent', $$.owner.host.presentation.appThemeScheme()), 1],
            ],
          });
      }.width('100%').height(0).clip(false).hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
      Stack({ alignContent: Alignment.Center }) {
        Row() {
          SourceListBatchAction({ owner: $$.owner }, $r('app.media.reader_action_check'), '启用', 'enable');
          SourceListBatchAction({ owner: $$.owner }, $r('app.media.reader_action_pause'), '停用', 'disable');
          SourceListBatchAction({ owner: $$.owner }, $r('app.media.reader_action_folder'), '分组', 'move', '移至分组');
          SourceListBatchAction({ owner: $$.owner }, $r('app.media.source_v9_wave'), '检测', 'detect');
          SourceListBatchAction({ owner: $$.owner }, $r('app.media.download_visual_trash'), '删除', 'delete');
        }.id('reader-source-v9-batch-dock').width('100%').height($$.owner.footerActionHeight())
          .padding({ left: 6, right: 6 }).borderRadius(999).clip(true)
          .border({ width: TOK_BORDER_W, color: readerAppColor('app.navigation.floatingBorder', $$.owner.host.presentation.appThemeScheme()) })
          .backgroundColor($$.owner.batchDockMaterial().native || $$.owner.batchDockMaterial().frosted ?
            Color.Transparent : readerAppColor('app.surface.dock', $$.owner.host.presentation.appThemeScheme()))
          .backgroundEffect($$.owner.batchDockMaterial().frosted ?
            readerFrostedBarMaterial($$.owner.host.presentation.appThemeScheme()) : undefined)
          .attributeModifier(new ReaderImmersiveMaterialModifier($$.owner.batchDockMaterial()));
      }.width($$.owner.host.native.contentFrame().width).height($$.owner.footerActionHeight())
        .borderRadius(999).clip(false)
        .margin({ top: TOK_SPACE_SM, bottom: $$.owner.actionBottomInset() })
        .shadow($$.owner.batchDockMaterial().native ? READER_NO_SHADOW :
          $$.owner.batchDockMaterial().frosted ?
            readerFrostedSurfaceElevation('raised', $$.owner.host.presentation.appThemeScheme()) :
            readerSurfaceElevation('floating', $$.owner.host.presentation.appThemeScheme()))
        .hitTestBehavior(HitTestMode.Default)
        .onTouch((): void => {});
    }.width('100%').clip(false).hitTestBehavior(HitTestMode.Default)
      .responseRegion(readerLayoutCarrierResponseRegion());
  } else {
    Flex({ direction: $$.owner.footerStacked() ? FlexDirection.Column : FlexDirection.Row,
      alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(TOK_SPACE_CONTROL_INLINE) } }) {
      ReaderButton({ scheme: $$.owner.host.presentation.appThemeScheme(), specId: 'source-management-manage', label: '批量管理', layout: 'full',
        controlHeight: $$.owner.footerControlHeight(), actionEnabled: $$.owner.paint().hasReadableSources,
        textLayoutOptions: $$.owner.host.view.textLayoutOptions()?.('footer/manage', undefined, '批量管理'),
        focusId: $$.owner.host.focus.toolsFocusId('footer'), onFocused: (): void => $$.owner.host.focus.onToolsEntryFocused(identity, 'footer'),
        onAction: (): void => {
          if ($$.owner.host.opening.managementInputIsCurrent() && !$$.owner.host.presentation.groupOpen()) {
            $$.owner.filterInputs.closeMore();
            $$.owner.host.focus.prepareV9ListReturn('batch');
            $$.owner.paint().batchSourceIds = [];
            $$.owner.host.presentation.setBatchMode(true);
            $$.owner.host.focus.observeV9ListEntry('batch');
          }
        } })
        .id(!$$.owner.hasTypographyLayoutOptions() ? '' : 'reader-source-text-footer-manage')
        .height($$.owner.footerControlHeight())
        .responseRegion(readerUnionTouchRegion('100%', $$.owner.footerControlHeight()))
        .width($$.owner.footerStacked() ? '100%' : $$.owner.footerManageWidth())
        .onAreaChange((_old: Area, area: Area): void => $$.owner.host.focus.onToolsEntryLayout(identity, 'footer', area));
      ReaderLabeledIconAction({ scheme: $$.owner.host.presentation.appThemeScheme(), specId: 'source-management-add', label: '导入书源', fillWidth: true, surfaceColor: readerAppColor('app.sourceUi.primary', $$.owner.host.presentation.appThemeScheme()),
        textLayoutOptions: $$.owner.host.view.textLayoutOptions()?.('footer/add', undefined, '导入书源'),
        icon: $$.owner.sourceAddIcon(), focusId: $$.owner.importFocusId(identity),
        onAction: (): void => {
          if ($$.owner.host.opening.managementInputIsCurrent() && identity === $$.owner.host.opening.temporaryBackIdentity() && !$$.owner.host.presentation.groupOpen())
            $$.owner.host.actions.onAddSource($$.owner.importFocusId(identity), $$.owner.host.focus.toolsFocusId('header'));
        } })
        .id(!$$.owner.hasTypographyLayoutOptions() ? '' : 'reader-source-text-footer-add')
        .height($$.owner.footerControlHeight())
        .responseRegion(readerUnionTouchRegion('100%', $$.owner.footerControlHeight()))
        .width($$.owner.footerStacked() ? '100%' : undefined).layoutWeight($$.owner.footerStacked() ? 0 : 1);
    }.id($$.owner.footerStacked() ? 'reader-source-footer-stacked' : 'reader-source-footer-row')
      .width($$.owner.host.native.contentFrame().width).constraintSize({ minHeight: $$.owner.layoutBudget().footerHeight })
      .margin({ top: 6, bottom: $$.owner.actionBottomInset() })
      .hitTestBehavior(HitTestMode.Default).responseRegion(readerLayoutCarrierResponseRegion());
  }
}

@Builder
function SourceListBatchAction($$: SourceManagementListOwnerSlot, icon: Resource, label: string, action: SourceV9ListAction, accessibilityLabel: string = '') {
  Button({ type: ButtonType.Capsule, stateEffect: false }) {
    Column({ space: 2 }) {
      Image(icon).width(16).height(16).attributeModifier(readerSvgTint($$.owner.batchActionInk(action))).accessibilityLevel('no');
      Text(label).fontSize(11).lineHeight('15fp').maxLines(1).textAlign(TextAlign.Center)
        .minFontScale(1).maxFontScale(1.4).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontColor($$.owner.batchActionInk(action))
        .accessibilityLevel('no');
    }
  }.layoutWeight(1).height('100%').padding(2)
    .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.host.presentation.appThemeScheme(), 24, 24, $$.owner.host.view.inputEnabled() && $$.owner.paint().batchSourceIds.length > 0))
    .id(`reader-source-batch-${action}`).accessibilityText(accessibilityLabel.length > 0 ? accessibilityLabel : label).enabled($$.owner.paint().batchSourceIds.length > 0)
    .opacity($$.owner.paint().batchSourceIds.length > 0 ? 1 : 0.45)
    .onClick((): void => {
      if ($$.owner.host.opening.managementInputIsCurrent() && $$.owner.host.presentation.batchMode() && $$.owner.paint().batchSourceIds.length > 0)
        $$.owner.host.actions.onV9Action(action, $$.owner.paint().batchSourceIds.slice());
    });
}

@Builder
export function SourceManagementBatchHeaderAction($$: SourceManagementListOwnerSlot, label: string, run: () => void) {
  Button({ type: ButtonType.Normal, stateEffect: false }) {
    Text(label).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(13)
      .lineHeight('18fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      .minFontScale(0.85).maxFontScale(1.4).textAlign(TextAlign.Center)
      .fontColor(readerAppColor('app.sourceUi.primary', $$.owner.host.presentation.appThemeScheme()))
      .accessibilityLevel('no');
  }.constraintSize({ minWidth: 44, minHeight: 44 }).padding({ left: 6, right: 6 })
    .attributeModifier(new ReaderPressFeedback(Color.Transparent, $$.owner.host.presentation.appThemeScheme(), 22))
    .onClick(run);
}
