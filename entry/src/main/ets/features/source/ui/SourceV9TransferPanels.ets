import { LengthMetrics } from '@kit.ArkUI';
import type { ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerActionIcon } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { TOK_BORDER_W, TOK_RADIUS_LG, TOK_RADIUS_MD, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  defaultNavigationPreferences,
  READER_NO_SHADOW,
  ReaderImmersiveMaterialModifier,
  readerSurfaceMaterialDecision,
} from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedBarMaterial } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { sourceV9DisplayUrl } from '../presentation/SourceManagementV9';
import type {
  SourceV9ImportResult,
  SourceV9PartialApplyDetail,
  SourceV9PartialApplyItem,
  SourceV9PartialSubscriptionApply,
  SourceV9SubscriptionReview,
  SourceV9TransferItemResult,
} from '../application/SourceV9TransferOwner';
import type { SourceV9GroupStrategy, SourceV9ImportOrigin, SourceV9ImportRow } from '../application/SourceV9TransferState';
import { SourceV9AddAction, SourceV9CircleCheck, SourceV9SegmentedTrack, type SourceV9SegmentChoice } from './SourceV9Chrome';
import {
  SourceV9TransferActionButton,
  SourceV9TransferBadge,
  SourceV9TransferField,
  SourceV9TransferReportButton,
  TransferLazyDataSource,
  transferToneInk,
  transferToneSurface,
  type TransferFlatReviewEntry,
  type TransferGroupOption,
  type TransferSubscriptionEntry,
} from './SourceV9TransferModels';

const TRANSFER_FOOTER_TOP: number = 8;
const GROUP_STRATEGIES: SourceV9SegmentChoice[] = [
  { id: 'preserve', label: '保留原分组' },
  { id: 'fill', label: '补全未分组' },
  { id: 'all', label: '统一归入' },
];

export function importRowCaption(row: SourceV9ImportRow): string {
  if (row.problem !== undefined) return row.problem;
  if (row.candidate?.supported === false) return '已过滤 · 不支持的书源类型';
  const domain = sourceV9DisplayUrl(row.candidate?.sourceId ?? '');
  const rawGroup = row.candidate?.bookSource['bookSourceGroup'] as string | undefined;
  const group = typeof rawGroup === 'string' ? rawGroup.trim() : '';
  return domain.length > 0 && group.length > 0 ? domain + ' · ' + group : domain || group;
}

@Component
export struct SourceV9CheckProgressSection {
  @Prop scheme: string = 'day';
  @Prop totalChecks: number = 0;
  @Prop runningCheck: boolean = false;
  @Prop completedChecks: number = 0;
  @Prop activeChecks: number = 0;
  @Prop checkingName: string = '';
  @Prop checkingStage: string = '';
  @Prop checkFailures: number = 0;
  @Prop unavailableChecks: number = 0;
  @Prop statusText: string = '';
  @Prop checkIssue: string = '';

  build() {
    Column({ space: 6 }) {
      if (this.totalChecks > 0) {
        Column({ space: 5 }) {
          Text(this.runningCheck ?
            `检测中 ${this.completedChecks + this.activeChecks}/${this.totalChecks}` +
            (this.checkingName ? ' · ' + this.checkingName : '') +
            (this.checkingStage ? ' · ' + this.checkingStage : '') : '检测进度')
            .fontSize(12)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
          Progress({ value: this.completedChecks, total: this.totalChecks, type: ProgressType.Linear })
            .width('100%')
            .height(4)
            .style({ strokeWidth: 4 })
            .color(readerAppColor('app.sourceUi.primary', this.scheme))
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme));
          Text(this.completedChecks + ' / ' + this.totalChecks + ' · 通过 ' +
            (this.completedChecks - this.checkFailures - this.unavailableChecks) +
            ' · 未通过 ' + this.checkFailures)
            .fontSize(11)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
          if (this.statusText.length > 0 && !this.runningCheck) {
            Text(this.statusText)
              .fontSize(11)
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
          }
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
      if (this.checkIssue.length > 0) {
        ReaderPageState({ variant: 'inline', padded: false, message: this.checkIssue });
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
export struct SourceV9ImportGroupPanel {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop strategy: SourceV9GroupStrategy = 'preserve';
  @Prop groups: TransferGroupOption[] = [];
  @Prop groupId: string = '';
  @Prop createGroup: boolean = false;
  @Prop groupName: string = '';
  @Prop createGroupNameDirty: boolean = false;
  @Prop newGroupNameError: string = '';
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  onSelectStrategy: (strategy: SourceV9GroupStrategy) => void = (_strategy: SourceV9GroupStrategy): void => {};
  onSelectGroup: (groupId: string) => void = (_groupId: string): void => {};
  onChooseNewGroup: () => void = (): void => {};
  onGroupNameChange: (name: string) => void = (_name: string): void => {};

  build() {
    Column({ space: 8 }) {
      Text('分组归属')
        .fontSize(13)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
      SourceV9SegmentedTrack({
        choices: GROUP_STRATEGIES,
        selected: this.strategy,
        idPrefix: 'reader-source-v9-import-group',
        accessibilityLabel: '分组归属',
        actionEnabled: this.businessEditable,
        onSelect: (id: string): void => {
          if (this.interactive) this.onSelectStrategy(id as SourceV9GroupStrategy);
        },
      });
      if (this.strategy !== 'preserve') {
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(12) } }) {
          ForEach(this.groups, (group: TransferGroupOption): void => {
            SourceV9TransferActionButton({
              scheme: this.scheme,
              fontScale: this.fontScale,
              label: group.name,
              tone: this.groupId === group.groupId && !this.createGroup ? 'primary' : 'neutral',
              actionEnabled: this.businessEditable,
              interactive: this.interactive,
              controlHeight: 32,
              onTap: (): void => { this.onSelectGroup(group.groupId); },
            });
          }, (group: TransferGroupOption): string => group.groupId);
          SourceV9AddAction({
            label: '新建分组',
            actionEnabled: this.businessEditable,
            selected: this.createGroup,
            controlId: 'reader-source-v9-import-new-group',
            onTap: (): void => { if (this.interactive) this.onChooseNewGroup(); },
          });
        }.width('100%');
        if (this.createGroup) {
          SourceV9TransferField({
            scheme: this.scheme,
            fontScale: this.fontScale,
            title: '新分组名称',
            value: this.groupName,
            placeholder: '',
            editable: this.businessEditable,
            onValueChange: (value: string): void => {
              if (this.interactive) this.onGroupNameChange(value);
            },
          });
          if (this.createGroupNameDirty && this.newGroupNameError.length > 0) {
            Text(this.newGroupNameError)
              .fontSize(12)
              .fontColor(readerAppColor('TOK_DANGER', this.scheme))
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
          }
        }
      }
    }
    .width('100%')
    .padding(12)
    .alignItems(HorizontalAlign.Start)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
    .borderRadius(14)
    .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });
  }
}

@Component
export struct SourceV9ImportRowView {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop row: SourceV9ImportRow;
  @Prop index: number = 0;
  @Prop isKnown: boolean = false;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  @Prop pressActive: boolean = true;
  onChoose: (index: number, checked: boolean) => void = (_index: number, _checked: boolean): void => {};
  onOpenReport: (row: SourceV9ImportRow, isHistory: boolean) => void = (_row: SourceV9ImportRow, _isHistory: boolean): void => {};

  build() {
    Row({ space: 8 }) {
      SourceV9CircleCheck({
        selected: this.row.selected,
        actionEnabled: this.businessEditable && this.row.candidate?.supported === true,
        label: this.row.candidate?.name ?? ('第 ' + (this.row.index + 1) + ' 项'),
        onChange: (checked: boolean): void => {
          if (this.interactive) this.onChoose(this.row.index, checked);
        },
      });
      Column({ space: 3 }) {
        Row({ space: 5 }) {
          Text(this.row.candidate?.name || ('第 ' + (this.row.index + 1) + ' 项'))
            .flexShrink(1)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontSize(13)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          if (this.isKnown) {
            SourceV9TransferBadge({
              scheme: this.scheme,
              label: '更新',
              inkRole: 'app.sourceUi.primary',
              surfaceRole: 'app.sourceUi.selected',
            });
          }
        }.width('100%');
        if (importRowCaption(this.row).length > 0) {
          Text(importRowCaption(this.row))
            .maxLines(this.row.problem ? 3 : 1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontSize(11)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontColor(readerAppColor(this.row.candidate?.supported === false || this.row.problem !== undefined ?
              'TOK_DANGER' : 'TOK_MUTED', this.scheme));
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      if (this.row.report !== undefined) {
        SourceV9TransferReportButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          available: this.row.report.available,
          origin: '',
          pressActive: this.pressActive,
          onTap: (): void => { this.onOpenReport(this.row, false); },
        });
      } else if (this.row.previousReport !== undefined) {
        SourceV9TransferReportButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          available: this.row.previousReport.report.available,
          origin: '历史',
          pressActive: this.pressActive,
          onTap: (): void => { this.onOpenReport(this.row, true); },
        });
      }
    }
    .width('100%')
    .padding({ left: 9, right: 10, top: 8, bottom: 8 })
    .border({ width: { top: this.index === 0 ? 0 : 1 }, color: readerAppColor('TOK_LINE', this.scheme) });
  }
}

@Component
export struct SourceV9ImportResultPanel {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop reduceMotion: boolean = false;
  @Prop importResult: SourceV9ImportResult | undefined = undefined;
  @Prop detailExpanded: boolean = false;
  @Prop pressActive: boolean = true;
  importDetailRows: TransferLazyDataSource<SourceV9TransferItemResult> =
    new TransferLazyDataSource<SourceV9TransferItemResult>((detail: SourceV9TransferItemResult): string =>
      `${detail.index}:${detail.outcome}:${detail.preflightReport?.traceId ?? ''}`);
  onToggleExpanded: () => void = (): void => {};
  onOpenPreflightReport: (detail: SourceV9TransferItemResult) => void = (_detail: SourceV9TransferItemResult): void => {};

  private detailListMaxHeight(): number {
    this.metricsRevision;
    const h = readerWindowMetrics().windowRect.height;
    return Math.max(180, Math.min(320, Math.round((h > 0 ? h : 780) * 0.42)));
  }

  @Builder
  private label(value: string, size: number, role: ReaderAppColorRole = 'TOK_INK', strong: boolean = false) {
    Text(value)
      .fontSize(size)
      .fontColor(readerAppColor(role, this.scheme))
      .fontFamily(strong ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR);
  }

  @Builder
  private resultMetric(title: string, count: number) {
    Column({ space: 2 }) {
      this.label(String(count), 19, 'app.sourceUi.primary', true);
      this.label(title, 11, 'TOK_MUTED');
    }.layoutWeight(1).padding(8).borderRadius(10).backgroundColor(readerAppColor('app.sourceUi.field', this.scheme));
  }

  build() {
    Column({ space: 10 }) {
      Column({ space: 7 }) {
        Stack({ alignContent: Alignment.Center }) {
          Image(readerActionIcon('check', this.scheme)).width(22).height(22)
            .attributeModifier(readerSvgTint(readerAppColor('app.status.good', this.scheme))).accessibilityLevel('no');
        }.width(44).height(44).borderRadius(22).backgroundColor(readerAppColor('app.status.goodSoft', this.scheme));
        this.label('导入完成', 17, 'TOK_INK', true);
        Row({ space: 8 }) {
          this.resultMetric('新增', this.importResult?.addedCount ?? 0);
          this.resultMetric('更新', this.importResult?.updatedCount ?? 0);
        }.width('100%');
        if ((this.importResult?.unsupportedCount ?? 0) > 0) {
          this.label('已自动过滤不支持 ' + (this.importResult?.unsupportedCount ?? 0) + ' 项', 12, 'TOK_MUTED');
        }
        if ((this.importResult?.invalidCount ?? 0) > 0) {
          this.label('另有 ' + (this.importResult?.invalidCount ?? 0) + ' 项未通过静态校验', 12, 'TOK_MUTED');
        }
        if ((this.importResult?.failedCount ?? 0) > 0) {
          this.label('导入失败 ' + (this.importResult?.failedCount ?? 0) + ' 项', 12, 'TOK_DANGER');
        }
      }
      .id('reader-source-v9-import-result')
      .width('100%')
      .alignItems(HorizontalAlign.Center)
      .padding(13)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .borderRadius(14)
      .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });

      Column() {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Row() {
            this.label('导入详情', 13, 'TOK_INK', true);
            Blank();
            Image($r('app.media.reader_chevron_down')).width(12).height(12).objectFit(ImageFit.Contain)
              .attributeModifier(readerSvgTint(readerAppColor('TOK_MUTED', this.scheme)))
              .rotate({ angle: this.detailExpanded ? 180 : 0 })
              .animation(this.reduceMotion ? undefined : readerMotionAnimateParam('app.control.press', false))
              .accessibilityLevel('no');
          }.width('100%').constraintSize({ minHeight: 44 }).padding(12);
        }
        .width('100%')
        .padding(0)
        .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 0, 0, this.pressActive))
        .accessibilityText(this.detailExpanded ? '收起导入详情' : '展开导入详情')
        .onClick((): void => { this.onToggleExpanded(); });

        if (this.detailExpanded) {
          List({ space: 0 }) {
            LazyForEach(this.importDetailRows, (detail: SourceV9TransferItemResult): void => {
              ListItem() {
                Row({ space: 8 }) {
                  Text(detail.name)
                    .layoutWeight(1)
                    .fontSize(13)
                    .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
                    .fontColor(readerAppColor('TOK_INK', this.scheme))
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis });
                  this.label(detail.outcome, 11, detail.outcome === '新增' || detail.outcome === '更新' ?
                    'TOK_MUTED' : 'TOK_DANGER');
                  if (detail.preflightReport !== undefined) {
                    SourceV9TransferReportButton({
                      scheme: this.scheme,
                      fontScale: this.fontScale,
                      available: detail.preflightReport.available,
                      origin: '预检',
                      pressActive: this.pressActive,
                      onTap: (): void => { this.onOpenPreflightReport(detail); },
                    });
                  }
                }.width('100%').padding(10).border({ width: { top: 1 }, color: readerAppColor('TOK_LINE', this.scheme) });
              }.width('100%');
            }, (detail: SourceV9TransferItemResult): string => `${detail.index}:${detail.outcome}`);
          }
          .width('100%')
          .constraintSize({ maxHeight: this.detailListMaxHeight() })
          .scrollBar(BarState.Auto)
          .cachedCount(6)
          .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
          .transition(TransitionEffect.OPACITY.combine(TransitionEffect.scale({ y: 0.96, centerY: 0 })).animation(
            readerMotionAnimateParam('app.control.press', this.reduceMotion)));
        }
      }
      .width('100%')
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .borderRadius(14)
      .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) })
      .clip(true);
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
export struct SourceV9ImportFooterBar {
  @StorageProp('readerNavigationAppearancePreferences')
  private appearancePreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @StorageLink('readerSystemScheme') private systemScheme: string = 'day';
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop importStep: 1 | 2 | 3 = 1;
  @Prop busy: boolean = false;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  @Prop canParseVisual: boolean = false;
  @Prop canParseAction: boolean = false;
  @Prop checkEnabled: boolean = true;
  @Prop completedChecks: number = 0;
  @Prop selectedImportCount: number = 0;
  @Prop targetReady: boolean = true;
  @Prop frameLeft: number = 0;
  @Prop frameRight: number = 0;
  @Prop buttonHeight: number = 44;
  onParse: () => void = (): void => {};
  onImportSelected: () => void = (): void => {};
  onReset: () => void = (): void => {};
  onBack: () => void = (): void => {};

  build() {
    Row({ space: 8 }) {
      if (this.importStep === 1) {
        Button(this.busy ? '读取中…' : '下一步：解析书源', { type: ButtonType.Capsule, stateEffect: false })
          .id('reader-source-v9-import-parse')
          .height(this.buttonHeight)
          .layoutWeight(1)
          .padding({ left: 12, right: 12 })
          .fontSize(12)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
          .fontColor(transferToneInk('primary', this.scheme))
          .attributeModifier(new ReaderPressFeedback(
            transferToneSurface('primary', this.scheme),
            this.scheme,
            this.buttonHeight / 2,
            this.buttonHeight / 2,
            this.canParseAction,
          ))
          .enabled(this.canParseVisual)
          .opacity(this.canParseVisual ? 1 : 0.45)
          .responseRegion(readerUnionTouchRegion('100%', this.buttonHeight))
          .onClick((): void => { this.onParse(); });
      } else if (this.importStep === 2) {
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: (this.checkEnabled && this.completedChecks > 0 ? '导入已选 (' : '跳过检测并导入 (') +
            this.selectedImportCount + ')',
          tone: 'primary',
          actionEnabled: this.businessEditable && this.selectedImportCount > 0 && this.targetReady,
          interactive: this.interactive && this.selectedImportCount > 0 && this.targetReady,
          controlHeight: 44,
          controlWeight: 1,
          controlId: 'reader-source-v9-import-commit',
          onTap: (): void => { this.onImportSelected(); },
        });
      } else {
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: '继续导入',
          tone: 'neutral',
          actionEnabled: this.businessEditable,
          interactive: this.interactive,
          controlHeight: 44,
          controlWeight: 1,
          onTap: (): void => { this.onReset(); },
        });
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: '返回书源列表',
          tone: 'primary',
          actionEnabled: !this.busy,
          interactive: this.interactive || !this.busy,
          controlHeight: 44,
          controlWeight: 1,
          controlId: 'reader-source-v9-import-return',
          onTap: (): void => { this.onBack(); },
        });
      }
    }
    .width('100%')
    .padding({ left: this.frameLeft, right: this.frameRight, top: TRANSFER_FOOTER_TOP })
    .backgroundColor(readerSurfaceMaterialDecision('chromeBar', this.appearancePreferences, this.scheme, this.systemScheme).native ||
      readerSurfaceMaterialDecision('chromeBar', this.appearancePreferences, this.scheme, this.systemScheme).frosted ?
      Color.Transparent : readerAppColor('TOK_PAPER', this.scheme))
    .backgroundEffect(readerSurfaceMaterialDecision('chromeBar', this.appearancePreferences, this.scheme, this.systemScheme).frosted ?
      readerFrostedBarMaterial(this.scheme) : undefined)
    .border({ width: { top: 1 }, color: readerAppColor('TOK_LINE', this.scheme) })
    .shadow(READER_NO_SHADOW)
    .attributeModifier(new ReaderImmersiveMaterialModifier(
      readerSurfaceMaterialDecision('chromeBar', this.appearancePreferences, this.scheme, this.systemScheme),
      undefined,
      false,
    ));
  }
}

@Component
export struct SourceV9PartialSubscriptionApplyCard {
  @Prop scheme: string = 'day';
  @Prop result: SourceV9PartialSubscriptionApply;

  @Builder
  private label(value: string, size: number, role: ReaderAppColorRole = 'TOK_INK', strong: boolean = false) {
    Text(value)
      .fontSize(size)
      .fontColor(readerAppColor(role, this.scheme))
      .fontFamily(strong ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR);
  }

  build() {
    Column({ space: TOK_SPACE_XS }) {
      this.label('本次应用已确认 ' + this.result.confirmedCount + ' / ' + this.result.selectedCount + ' 项', 13, 'TOK_INK', true);
      if (this.result.message.length > 0) this.label(this.result.message, 12, 'TOK_DANGER');
      ForEach(this.result.details, (detail: SourceV9PartialApplyDetail): void => {
        Column({ space: 5 }) {
          this.label(detail.name + ' · 已确认 ' + detail.confirmedCount + ' / ' + detail.items.length, 12, 'TOK_INK', true);
          ForEach(detail.items, (item: SourceV9PartialApplyItem): void => {
            Row({ space: TOK_SPACE_XS }) {
              Column({ space: 2 }) {
                this.label(item.name, 12, 'TOK_INK');
                if (item.sourceId !== undefined) this.label(sourceV9DisplayUrl(item.sourceId), 10, 'TOK_MUTED');
              }.layoutWeight(1).alignItems(HorizontalAlign.Start);
              this.label(item.confirmed ? '已确认' : '待核对', 11, item.confirmed ? 'app.status.good' : 'TOK_MUTED');
            }.width('100%');
          }, (item: SourceV9PartialApplyItem): string => item.key);
        }
        .width('100%')
        .alignItems(HorizontalAlign.Start)
        .padding(TOK_SPACE_XS)
        .borderRadius(TOK_RADIUS_MD + 2)
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme));
      }, (detail: SourceV9PartialApplyDetail): string => String(detail.subscriptionId));
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .padding(TOK_SPACE_SM)
    .borderRadius(TOK_RADIUS_LG + 2)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
  }
}

@Component
export struct SourceV9SubscriptionRowCard {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop subId: number = 0;
  @Prop name: string = '';
  @Prop isSourceType: boolean = true;
  @Prop subtitle: string = '';
  @Prop autoUpdate: boolean = true;
  @Prop index: number = 0;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  onToggle: (next: boolean) => void = (_next: boolean): void => {};
  onCheck: () => void = (): void => {};
  onEdit: () => void = (): void => {};
  onDelete: () => void = (): void => {};

  build() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 3 }) {
          Row({ space: 6 }) {
            Text(this.name)
              .flexShrink(1)
              .fontSize(14)
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
              .fontColor(readerAppColor('TOK_INK', this.scheme))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
            if (this.isSourceType) {
              SourceV9TransferBadge({
                scheme: this.scheme,
                label: '书源',
                inkRole: 'app.sourceUi.primary',
                surfaceRole: 'app.sourceUi.selected',
              });
            } else {
              SourceV9TransferBadge({
                scheme: this.scheme,
                label: '净化规则',
                inkRole: 'app.status.warning',
                surfaceRole: 'app.status.warningSoft',
              });
            }
          }.width('100%');
          Text(this.subtitle)
            .fontSize(11)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis });
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          checkedColor: readerAppColor('app.sourceUi.primary', this.scheme),
          value: this.autoUpdate,
          accessibilityLabel: '启用' + this.name + '订阅',
          inputIdentity: String(this.subId),
          actionEnabled: this.businessEditable,
          onToggle: (next: boolean): void => {
            if (this.interactive) this.onToggle(next);
          },
        });
      }.width('100%');
      Row({ space: 5 }) {
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: '检查更新',
          tone: 'neutral',
          actionEnabled: this.businessEditable,
          interactive: this.interactive,
          controlHeight: 28,
          onTap: (): void => { this.onCheck(); },
        });
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: '编辑',
          tone: 'neutral',
          actionEnabled: this.businessEditable,
          interactive: this.interactive,
          controlHeight: 28,
          onTap: (): void => { this.onEdit(); },
        });
        Blank();
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: '删除',
          tone: 'danger',
          actionEnabled: this.businessEditable,
          interactive: this.interactive,
          controlHeight: 28,
          onTap: (): void => { this.onDelete(); },
        });
      }.width('100%');
    }
    .width('100%')
    .padding(12)
    .border({ width: { top: this.index === 0 ? 0 : 1 }, color: readerAppColor('TOK_LINE', this.scheme) });
  }
}

export function buildTransferFlatReviewEntries(reviews: SourceV9SubscriptionReview[]): TransferFlatReviewEntry[] {
  const flatReviews: TransferFlatReviewEntry[] = [];
  for (let reviewIndex = 0; reviewIndex < reviews.length; reviewIndex += 1) {
    const review = reviews[reviewIndex];
    if (review.rows.length === 0) {
      flatReviews.push({
        key: `empty:${review.subscription.id}:${reviewIndex}`,
        emptyLabel: review.subscription.name + ' · 没有变更',
        subscriptionName: review.subscription.name,
        divider: reviewIndex > 0,
      });
      continue;
    }
    for (let rowIndex = 0; rowIndex < review.rows.length; rowIndex += 1) {
      const row = review.rows[rowIndex];
      flatReviews.push({
        key: `${row.key}:${String(row.selected)}:${String(row.overwrite)}:${row.report?.traceId ?? 'history:' + (row.previousReport?.report.traceId ?? '')}`,
        change: row,
        subscriptionName: review.subscription.name,
        divider: reviewIndex > 0 || rowIndex > 0,
      });
    }
  }
  return flatReviews;
}

@Component
export struct SourceV9ImportOriginBody {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop origin: SourceV9ImportOrigin = 'file';
  @Prop fileName: string = '';
  @Prop urlValue: string = '';
  @Prop pasteValue: string = '';
  @Prop saveAsSubscription: boolean = false;
  @Prop subscriptionName: string = '';
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  @BuilderParam renderUrlPasteButton: () => void = this.emptyBuilder;
  @BuilderParam renderJsonPasteButton: () => void = this.emptyBuilder;
  onChooseFile: () => void = (): void => {};
  onUrlChange: (value: string) => void = (_value: string): void => {};
  onToggleSaveSub: (next: boolean) => void = (_next: boolean): void => {};
  onSubscriptionNameChange: (value: string) => void = (_value: string): void => {};
  onPasteChange: (value: string) => void = (_value: string): void => {};

  @Builder
  private emptyBuilder() {}

  build() {
    Column({ space: 10 }) {
      if (this.origin === 'file') {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Column({ space: 5 }) {
            Stack({ alignContent: Alignment.Center }) {
              Image(this.scheme === 'night' ? $r('app.media.import_select_system_theme_night') :
                $r('app.media.import_select_system')).width(20).height(20).accessibilityLevel('no');
            }.width(36).height(36).borderRadius(18).backgroundColor(readerAppColor('app.sourceUi.selected', this.scheme));
            Text('选择本地书源文件')
              .fontSize(13.5)
              .fontColor(readerAppColor('TOK_INK', this.scheme))
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
            Text(this.fileName.length > 0 ? this.fileName : '.json / .txt')
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
              .fontSize(11.5)
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis });
          }.width('100%').padding({ left: 12, right: 12, top: 14, bottom: 14 });
        }
        .id('reader-source-v9-import-file')
        .width('100%')
        .padding(0)
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_CARD_BG', this.scheme), this.scheme, 14, 14, this.interactive))
        .border({ width: 1, style: BorderStyle.Dashed, color: readerAppColor('TOK_PRIMARY_BORDER', this.scheme) })
        .enabled(this.businessEditable)
        .opacity(this.businessEditable ? 1 : 0.45)
        .accessibilityText('选择本地书源文件')
        .onClick((): void => { if (this.interactive) this.onChooseFile(); });
      } else if (this.origin === 'url') {
        Column({ space: 8 }) {
          SourceV9TransferField({
            scheme: this.scheme,
            fontScale: this.fontScale,
            title: '书源链接',
            value: this.urlValue,
            placeholder: 'https://…',
            editable: this.businessEditable,
            onValueChange: (value: string): void => { if (this.interactive) this.onUrlChange(value); },
          });
          this.renderUrlPasteButton();
        }
        .width('100%')
        .padding(13)
        .alignItems(HorizontalAlign.Start)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .borderRadius(14)
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });

        Column({ space: 8 }) {
          Row() {
            Text('同时保存为书源订阅')
              .fontSize(13)
              .fontColor(readerAppColor('TOK_INK', this.scheme))
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
            Blank();
            ReaderToggle({
              checkedColor: readerAppColor('app.sourceUi.primary', this.scheme),
              value: this.saveAsSubscription,
              accessibilityLabel: '同时保存为书源订阅',
              inputIdentity: 'source-v9-import-save-sub',
              actionEnabled: this.businessEditable,
              onToggle: (next: boolean): void => { if (this.interactive) this.onToggleSaveSub(next); },
            });
          }.width('100%');
          if (this.saveAsSubscription) {
            SourceV9TransferField({
              scheme: this.scheme,
              fontScale: this.fontScale,
              title: '订阅名称（可选）',
              value: this.subscriptionName,
              placeholder: '',
              editable: this.businessEditable,
              onValueChange: (value: string): void => { if (this.interactive) this.onSubscriptionNameChange(value); },
            });
          }
        }
        .width('100%')
        .padding(13)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .borderRadius(14)
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });
      } else {
        Column({ space: 8 }) {
          Text('JSON 内容')
            .fontSize(12)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
          TextArea({ text: this.pasteValue, placeholder: '粘贴一个书源对象或一组书源' })
            .height(168)
            .width('100%')
            .borderRadius(10)
            .padding(12)
            .border({ width: 1, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
            .fontSize(12)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
            .accessibilityText('JSON 内容')
            .enabled(this.businessEditable)
            .onChange((value: string): void => { if (this.interactive) this.onPasteChange(value); });
          this.renderJsonPasteButton();
        }
        .width('100%')
        .padding(13)
        .alignItems(HorizontalAlign.Start)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .borderRadius(14)
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
export struct SourceV9CheckPanelCard {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop subscription: boolean = false;
  @Prop checkSupported: boolean = false;
  @Prop checkEnabled: boolean = true;
  @Prop runningCheck: boolean = false;
  @Prop totalChecks: number = 0;
  @Prop completedChecks: number = 0;
  @Prop activeChecks: number = 0;
  @Prop checkingName: string = '';
  @Prop checkingStage: string = '';
  @Prop checkFailures: number = 0;
  @Prop unavailableChecks: number = 0;
  @Prop statusText: string = '';
  @Prop checkIssue: string = '';
  @Prop selectedImportCount: number = 0;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  @BuilderParam renderSettings: () => void = this.emptyBuilder;
  onToggleCheck: (next: boolean) => void = (_next: boolean): void => {};
  onStartStop: () => void = (): void => {};
  onChoosePassing: () => void = (): void => {};

  @Builder
  private emptyBuilder() {}

  build() {
    Column({ space: 14 }) {
      if (!this.subscription) {
        Row() {
          Text('导入前可用性检测')
            .fontSize(13)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
          Blank();
          ReaderToggle({
            checkedColor: readerAppColor('app.sourceUi.primary', this.scheme),
            value: this.checkSupported && this.checkEnabled,
            accessibilityLabel: '导入前可用性检测',
            inputIdentity: 'source-v9-import-check-toggle',
            actionEnabled: this.businessEditable && this.checkSupported,
            onToggle: (next: boolean): void => { if (this.interactive) this.onToggleCheck(next); },
          });
        }.width('100%');
      }
      if ((this.subscription || this.checkEnabled) && this.checkSupported) {
        this.renderSettings();
        SourceV9CheckProgressSection({
          scheme: this.scheme,
          totalChecks: this.totalChecks,
          runningCheck: this.runningCheck,
          completedChecks: this.completedChecks,
          activeChecks: this.activeChecks,
          checkingName: this.checkingName,
          checkingStage: this.checkingStage,
          checkFailures: this.checkFailures,
          unavailableChecks: this.unavailableChecks,
          statusText: this.statusText,
          checkIssue: this.checkIssue,
        });
        Row({ space: 6 }) {
          SourceV9TransferActionButton({
            scheme: this.scheme,
            fontScale: this.fontScale,
            label: this.runningCheck ? '停止检测' : '开始检测',
            tone: this.runningCheck ? 'danger' : 'primary',
            actionEnabled: this.runningCheck || (this.businessEditable && (this.subscription || this.selectedImportCount > 0)),
            interactive: this.runningCheck || (this.interactive && (this.subscription || this.selectedImportCount > 0)),
            controlHeight: 32,
            onTap: (): void => { this.onStartStop(); },
          });
          if (!this.runningCheck && this.completedChecks > 0) {
            SourceV9TransferActionButton({
              scheme: this.scheme,
              fontScale: this.fontScale,
              label: '仅选通过',
              tone: 'neutral',
              actionEnabled: this.businessEditable,
              interactive: this.interactive,
              controlHeight: 32,
              onTap: (): void => { this.onChoosePassing(); },
            });
          }
        }.width('100%');
      } else if (!this.checkSupported) {
        ReaderPageState({
          variant: 'inline',
          padded: false,
          message: this.checkIssue || '暂不支持导入前检测，可直接跳过',
        });
      }
    }
    .width('100%')
    .padding(12)
    .alignItems(HorizontalAlign.Start)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
    .borderRadius(14)
    .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) });
  }
}

@Component
export struct SourceV9ImportStaticSummary {
  @Prop scheme: string = 'day';
  @Prop totalCount: number = 0;
  @Prop supportedCount: number = 0;
  @Prop unsupportedCount: number = 0;

  build() {
    Flex({
      wrap: FlexWrap.Wrap,
      justifyContent: FlexAlign.SpaceBetween,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) },
    }) {
      Text('静态校验 · 共 ' + this.totalCount + ' 项')
        .fontSize(12)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
      Text('通过 ' + this.supportedCount)
        .fontSize(12)
        .fontColor(readerAppColor('app.status.good', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
      if (this.unsupportedCount > 0) {
        Text('已自动过滤不支持 ' + this.unsupportedCount)
          .fontSize(12)
          .fontColor(readerAppColor('TOK_DANGER', this.scheme))
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
      }
      if (this.totalCount - this.supportedCount - this.unsupportedCount > 0) {
        Text('无效 ' + (this.totalCount - this.supportedCount - this.unsupportedCount))
          .fontSize(12)
          .fontColor(readerAppColor('TOK_DANGER', this.scheme))
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
      }
    }
    .id('reader-source-v9-import-review')
    .width('100%')
    .padding(10)
    .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
    .borderRadius(12);
  }
}

@Component
export struct SourceV9ImportSelectionBar {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop selectedCount: number = 0;
  @Prop supportedCount: number = 0;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  onSelectAll: () => void = (): void => {};
  onClearAll: () => void = (): void => {};

  build() {
    Row({ space: 5 }) {
      Text('已选 ' + this.selectedCount + ' / ' + this.supportedCount)
        .fontSize(12)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
      Blank();
      SourceV9TransferActionButton({
        scheme: this.scheme,
        fontScale: this.fontScale,
        label: '全选',
        tone: 'neutral',
        actionEnabled: this.businessEditable && this.supportedCount > 0,
        interactive: this.interactive && this.supportedCount > 0,
        controlHeight: 28,
        onTap: (): void => { this.onSelectAll(); },
      });
      SourceV9TransferActionButton({
        scheme: this.scheme,
        fontScale: this.fontScale,
        label: '清空',
        tone: 'text',
        actionEnabled: this.businessEditable && this.selectedCount > 0,
        interactive: this.interactive && this.selectedCount > 0,
        controlHeight: 28,
        onTap: (): void => { this.onClearAll(); },
      });
    }.width('100%');
  }
}

@Component
export struct SourceV9SubscriptionsBody {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop subscriptions: TransferSubscriptionEntry[] = [];
  @Prop activeCount: number = 0;
  @Prop partialApply: SourceV9PartialSubscriptionApply | undefined = undefined;
  @Prop writePending: boolean = false;
  @Prop errorMessage: string = '';
  @Prop busy: boolean = false;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  onCheckAll: () => void = (): void => {};
  onReload: () => void = (): void => {};
  onToggle: (id: number, next: boolean) => void = (_id: number, _next: boolean): void => {};
  onCheckOne: (id: number) => void = (_id: number): void => {};
  onEditOne: (id: number) => void = (_id: number): void => {};
  onDeleteOne: (id: number) => void = (_id: number): void => {};

  build() {
    Column({ space: 10 }) {
      Row({ space: 8 }) {
        Text('共 ' + this.subscriptions.length + ' 个订阅')
          .fontSize(13)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme))
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
        Blank();
        SourceV9TransferActionButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          label: '全部检查更新',
          tone: 'primary',
          actionEnabled: this.businessEditable && this.activeCount > 0,
          interactive: this.interactive && this.activeCount > 0,
          controlHeight: 36,
          onTap: (): void => { this.onCheckAll(); },
        });
      }.width('100%');
      if (this.partialApply !== undefined) {
        SourceV9PartialSubscriptionApplyCard({
          scheme: this.scheme,
          result: this.partialApply,
        });
      }
      if (this.subscriptions.length === 0 && !this.writePending && this.errorMessage.length > 0) {
        ReaderPageState({
          variant: 'inline',
          padded: false,
          message: this.errorMessage,
          actionLabel: '重新读取订阅',
          actionEnabled: this.interactive,
          onAction: (_generation: number): void => { this.onReload(); },
        });
      }
      if (this.busy) {
        ReaderPageState({ variant: 'inline', loading: true, padded: false, message: '正在处理订阅' });
      }
      if (this.subscriptions.length === 0 && !this.busy && !this.errorMessage && !this.writePending) {
        Column() {
          ReaderPageState({ variant: 'inline', message: '暂无订阅' });
        }
        .width('100%')
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .borderRadius(TOK_RADIUS_LG + 2)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .clip(true);
      } else {
        Column() {
          ForEach(this.subscriptions, (sub: TransferSubscriptionEntry, index: number): void => {
            SourceV9SubscriptionRowCard({
              scheme: this.scheme,
              fontScale: this.fontScale,
              subId: sub.id,
              name: sub.name,
              isSourceType: sub.isSourceType,
              subtitle: sub.subtitle,
              autoUpdate: sub.autoUpdate,
              index,
              businessEditable: this.businessEditable,
              interactive: this.interactive,
              onToggle: (next: boolean): void => { this.onToggle(sub.id, next); },
              onCheck: (): void => { this.onCheckOne(sub.id); },
              onEdit: (): void => { this.onEditOne(sub.id); },
              onDelete: (): void => { this.onDeleteOne(sub.id); },
            });
          }, (sub: TransferSubscriptionEntry): string => sub.key);
        }
        .width('100%')
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .borderRadius(TOK_RADIUS_LG + 2)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .clip(true);
      }
    }.width('100%');
  }
}
