import { LengthMetrics } from '@kit.ArkUI';
import type { ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { sourceV9DisplayUrl } from '../presentation/SourceManagementV9';
import type { SourceV9Change, SourceV9ChangeKind } from '../application/SourceV9TransferState';
import { SourceV9CircleCheck, SourceV9SegmentedTrack, type SourceV9SegmentChoice } from './SourceV9Chrome';
import {
  SourceV9TransferActionButton,
  SourceV9TransferBadge,
  SourceV9TransferField,
  SourceV9TransferReportButton,
  TransferLazyDataSource,
  type TransferFlatReviewEntry,
} from './SourceV9TransferModels';

const SUBSCRIPTION_TYPES: SourceV9SegmentChoice[] = [
  { id: '0', label: '书源' },
  { id: '2', label: '净化规则' },
];

export function reviewRowCaption(row: SourceV9Change, subscriptionName: string): string {
  const domain = sourceV9DisplayUrl(row.sourceId ?? '');
  return domain.length > 0 ? domain + ' · ' + subscriptionName : subscriptionName;
}

@Component
export struct SourceV9SubscriptionReviewModal {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop containerWidthVp: number = 0;
  @Prop bodyHeight: number = 0;
  @Prop busy: boolean = false;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  @Prop pressActive: boolean = true;
  @Prop errorMessage: string = '';
  @Prop checkIssue: string = '';
  @Prop totalChecks: number = 0;
  @Prop checkSupported: boolean = false;
  @Prop applyCount: number = 0;
  @Prop showCheckPanel: boolean = false;
  reviewRows: TransferLazyDataSource<TransferFlatReviewEntry> =
    new TransferLazyDataSource<TransferFlatReviewEntry>((entry: TransferFlatReviewEntry): string => entry.key);
  @BuilderParam renderCheckPanel: () => void = this.emptyBuilder;
  onClose: () => void = (): void => {};
  onApply: () => void = (): void => {};
  onSelectRow: (key: string, checked: boolean) => void = (_key: string, _checked: boolean): void => {};
  onResolveConflict: (key: string, overwrite: boolean) => void = (_key: string, _overwrite: boolean): void => {};
  onOpenReport: (row: SourceV9Change, isHistory: boolean) => void = (_row: SourceV9Change, _isHistory: boolean): void => {};

  @Builder
  private emptyBuilder() {}

  @Builder
  private label(value: string, size: number, role: ReaderAppColorRole = 'TOK_INK', strong: boolean = false) {
    Text(value)
      .fontSize(size)
      .fontColor(readerAppColor(role, this.scheme))
      .fontFamily(strong ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR);
  }

  @Builder
  private changeBadge(kind: SourceV9ChangeKind) {
    if (kind === 'added') {
      SourceV9TransferBadge({ scheme: this.scheme, label: '新增', inkRole: 'app.status.good', surfaceRole: 'app.status.goodSoft' });
    } else if (kind === 'update') {
      SourceV9TransferBadge({ scheme: this.scheme, label: '更新', inkRole: 'app.sourceUi.primary', surfaceRole: 'app.sourceUi.selected' });
    } else if (kind === 'conflict') {
      SourceV9TransferBadge({ scheme: this.scheme, label: '冲突', inkRole: 'app.status.warning', surfaceRole: 'app.status.warningSoft' });
    } else if (kind === 'removedRemote') {
      SourceV9TransferBadge({ scheme: this.scheme, label: '远端移除', inkRole: 'app.sourceUi.danger', surfaceRole: 'app.sourceUi.dangerSurface' });
    } else {
      SourceV9TransferBadge({
        scheme: this.scheme,
        label: kind === 'unchanged' ? '无变化' : '仅本地',
        inkRole: 'app.sourceUi.muted',
        surfaceRole: 'app.sourceUi.field',
      });
    }
  }

  @Builder
  private reviewRow(row: SourceV9Change, subscriptionName: string, divider: boolean) {
    Row({ space: 8 }) {
      SourceV9CircleCheck({
        selected: row.selected && (row.kind !== 'conflict' || row.overwrite),
        actionEnabled: this.businessEditable && row.selectable && (row.kind !== 'conflict' || row.overwrite),
        label: row.name,
        onChange: (checked: boolean): void => {
          if (this.interactive) this.onSelectRow(row.key, checked);
        },
      });
      Column({ space: 4 }) {
        Row({ space: 5 }) {
          Text(row.name)
            .flexShrink(1)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontSize(13)
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          this.changeBadge(row.kind);
        }.width('100%');
        Text(reviewRowCaption(row, subscriptionName))
          .width('100%')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontSize(11)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        if (row.kind === 'conflict' && !row.selectable) {
          this.label('暂不支持覆盖此版本，已保留本地', 11, 'TOK_MUTED');
        } else if (row.kind === 'conflict') {
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(4), cross: LengthMetrics.vp(16) } }) {
            SourceV9TransferActionButton({
              scheme: this.scheme,
              fontScale: this.fontScale,
              label: '覆盖',
              tone: row.overwrite ? 'primary' : 'neutral',
              actionEnabled: this.businessEditable && row.selectable,
              interactive: this.interactive && row.selectable,
              controlHeight: 28,
              onTap: (): void => { this.onResolveConflict(row.key, true); },
            });
            SourceV9TransferActionButton({
              scheme: this.scheme,
              fontScale: this.fontScale,
              label: '保留本地',
              tone: !row.overwrite ? 'primary' : 'neutral',
              actionEnabled: this.businessEditable && row.selectable,
              interactive: this.interactive && row.selectable,
              controlHeight: 28,
              onTap: (): void => { this.onResolveConflict(row.key, false); },
            });
          }.width('100%');
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      if (row.report !== undefined) {
        SourceV9TransferReportButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          available: row.report.available,
          origin: '',
          pressActive: this.pressActive,
          onTap: (): void => { this.onOpenReport(row, false); },
        });
      } else if (row.previousReport !== undefined) {
        SourceV9TransferReportButton({
          scheme: this.scheme,
          fontScale: this.fontScale,
          available: row.previousReport.report.available,
          origin: '历史',
          pressActive: this.pressActive,
          onTap: (): void => { this.onOpenReport(row, true); },
        });
      }
    }
    .width('100%')
    .padding({ left: 10, right: 10, top: 8, bottom: 8 })
    .border({ width: { top: divider ? 1 : 0 }, color: readerAppColor('TOK_LINE', this.scheme) });
  }

  @Builder
  private reviewList() {
    List({ space: 0 }) {
      LazyForEach(this.reviewRows, (entry: TransferFlatReviewEntry): void => {
        ListItem() {
          if (entry.emptyLabel !== undefined) {
            Text(entry.emptyLabel)
              .width('100%')
              .padding(10)
              .fontSize(12)
              .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .border({ width: { top: entry.divider ? 1 : 0 }, color: readerAppColor('TOK_LINE', this.scheme) });
          } else if (entry.change !== undefined) {
            this.reviewRow(entry.change, entry.subscriptionName, entry.divider);
          }
        }.width('100%');
      }, (entry: TransferFlatReviewEntry): string => entry.key);
    }
    .id('reader-source-v9-subscription-review-list')
    .width('100%')
    .constraintSize({ maxHeight: Math.max(160, Math.min(320, this.bodyHeight > 0 ? this.bodyHeight - 24 : 320)) })
    .scrollBar(BarState.Auto)
    .cachedCount(6)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
    .borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
    .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) })
    .clip(true);
  }

  @Builder
  private reviewBody() {
    Scroll() {
      Column({ space: 9 }) {
        if (this.errorMessage.length > 0) {
          ReaderPageState({ variant: 'inline', padded: false, message: this.errorMessage });
        }
        if (this.showCheckPanel) this.renderCheckPanel();
        if (this.checkIssue.length > 0 && this.totalChecks === 0 && this.checkSupported) {
          ReaderPageState({ variant: 'inline', padded: false, message: this.checkIssue });
        }
        this.reviewList();
      }.width('100%');
    }
    .width('100%')
    .constraintSize({ maxHeight: this.bodyHeight })
    .scrollBar(BarState.Auto)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  build() {
    ReaderDialogSurface({
      specId: 'source-subscription-transfer',
      primarySurfaceColor: readerAppColor('app.sourceUi.primary', this.scheme),
      title: '订阅更新预览',
      showCloseButton: true,
      closeEnabled: !this.busy,
      containerWidthVp: this.containerWidthVp,
      onClose: (): void => { this.onClose(); },
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.busy, true),
        new DialogActionView(
          'apply',
          this.applyCount > 0 ? '应用更新 (' + this.applyCount + ')' : '应用更新',
          'primary',
          this.businessEditable && this.applyCount > 0,
        ),
      ],
      onAction: (action: string): void => {
        if (action === 'cancel') this.onClose();
        else this.onApply();
      },
      body: (): void => { this.reviewBody(); },
    });
  }
}

@Component
export struct SourceV9SubscriptionDialogModal {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop containerWidthVp: number = 0;
  @Prop bodyHeight: number = 0;
  @Prop isDelete: boolean = false;
  @Prop isEditing: boolean = false;
  @Prop busy: boolean = false;
  @Prop businessEditable: boolean = true;
  @Prop interactive: boolean = true;
  @Prop deletedName: string = '';
  @Prop deletedIsReplaceRule: boolean = false;
  @Prop formName: string = '';
  @Prop formUrl: string = '';
  @Prop formTypeValue: string = '0';
  @Prop formEnabled: boolean = true;
  @Prop errorMessage: string = '';
  @Prop writePending: boolean = false;
  @BuilderParam renderPasteButton: () => void = this.emptyBuilder;
  onAction: (action: string) => void = (_action: string): void => {};
  onFormNameChange: (value: string) => void = (_value: string): void => {};
  onFormUrlChange: (value: string) => void = (_value: string): void => {};
  onFormTypeChange: (value: string) => void = (_value: string): void => {};
  onFormEnabledChange: (value: boolean) => void = (_value: boolean): void => {};

  @Builder
  private emptyBuilder() {}

  @Builder
  private deleteBody() {
    Column({ space: 7 }) {
      Text(this.deletedName)
        .fontSize(13)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
      Text(this.deletedIsReplaceRule ? '已导入的净化规则将保留。' : '已导入的书源将保留。')
        .fontSize(12)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
      if (this.errorMessage.length > 0 && !this.writePending) {
        ReaderPageState({ variant: 'inline', padded: false, message: this.errorMessage });
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private formBody() {
    Scroll() {
      Column({ space: 8 }) {
        SourceV9TransferField({
          scheme: this.scheme,
          fontScale: this.fontScale,
          title: '订阅名称',
          value: this.formName,
          placeholder: '',
          editable: this.businessEditable,
          onValueChange: (value: string): void => {
            if (this.interactive) this.onFormNameChange(value);
          },
        });
        SourceV9TransferField({
          scheme: this.scheme,
          fontScale: this.fontScale,
          title: '订阅链接',
          value: this.formUrl,
          placeholder: 'https://…',
          editable: this.businessEditable,
          onValueChange: (value: string): void => {
            if (this.interactive) this.onFormUrlChange(value);
          },
        });
        Row() {
          this.renderPasteButton();
          Blank();
        }.width('100%');
        SourceV9SegmentedTrack({
          choices: SUBSCRIPTION_TYPES,
          selected: this.formTypeValue,
          idPrefix: 'reader-source-v9-subscription-type',
          accessibilityLabel: '订阅类型',
          actionEnabled: this.businessEditable,
          onSelect: (id: string): void => {
            if (this.interactive) this.onFormTypeChange(id);
          },
        });
        Row() {
          Text('自动检查更新')
            .fontSize(13)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
          Blank();
          ReaderToggle({
            checkedColor: readerAppColor('app.sourceUi.primary', this.scheme),
            value: this.formEnabled,
            accessibilityLabel: '自动检查更新',
            inputIdentity: 'source-v9-sub-form-auto',
            actionEnabled: this.businessEditable,
            onToggle: (next: boolean): void => {
              if (this.interactive) this.onFormEnabledChange(next);
            },
          });
        }.width('100%');
        if (this.errorMessage.length > 0 && !this.writePending) {
          ReaderPageState({ variant: 'inline', padded: false, message: this.errorMessage });
        }
      }.width('100%');
    }
    .width('100%')
    .constraintSize({ maxHeight: this.bodyHeight })
    .scrollBar(BarState.Auto)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  build() {
    ReaderDialogSurface({
      specId: 'source-subscription-transfer',
      primarySurfaceColor: readerAppColor('app.sourceUi.primary', this.scheme),
      containerWidthVp: this.containerWidthVp,
      title: this.isDelete ? '删除订阅' : this.isEditing ? '编辑订阅' : '新建订阅',
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.busy, true),
        new DialogActionView(
          'confirm',
          this.isDelete ? '删除订阅' : '保存',
          this.isDelete ? 'danger' : 'primary',
          this.businessEditable && (this.isDelete || (this.formName.trim().length > 0 && this.formUrl.trim().length > 0)),
        ),
      ],
      onAction: (action: string): void => { this.onAction(action); },
      body: (): void => {
        if (this.isDelete) this.deleteBody();
        else this.formBody();
      },
    });
  }
}

@Component
export struct SourceV9ReportDialogModal {
  @Prop scheme: string = 'day';
  @Prop containerWidthVp: number = 0;
  @Prop bodyHeight: number = 0;
  @Prop reportName: string = '';
  @Prop available: boolean = false;
  @Prop durationMs: number = 0;
  @Prop failureReason: string = '';
  @BuilderParam renderSteps: () => void = this.emptyBuilder;
  onClose: () => void = (): void => {};

  @Builder
  private emptyBuilder() {}

  @Builder
  private reportBody() {
    Scroll() {
      Column({ space: 8 }) {
        Text(this.reportName)
          .fontSize(13)
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
        Text((this.available ? '通过' : '未通过') + ' · ' + this.durationMs + ' ms')
          .fontSize(12)
          .fontColor(readerAppColor(this.available ? 'app.status.good' : 'TOK_DANGER', this.scheme))
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
        if (this.failureReason.length > 0) {
          Text(this.failureReason)
            .fontSize(12)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR);
        }
        this.renderSteps();
      }.width('100%').alignItems(HorizontalAlign.Start);
    }
    .width('100%')
    .constraintSize({ maxHeight: this.bodyHeight })
    .scrollBar(BarState.Auto)
    .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }

  build() {
    ReaderDialogSurface({
      specId: 'source-subscription-transfer',
      primarySurfaceColor: readerAppColor('app.sourceUi.primary', this.scheme),
      title: '检测详情',
      showCloseButton: true,
      closeEnabled: true,
      containerWidthVp: this.containerWidthVp,
      onClose: (): void => { this.onClose(); },
      actions: [new DialogActionView('close', '关闭', 'default', true, true)],
      onAction: (_action: string): void => { this.onClose(); },
      body: (): void => { this.reportBody(); },
    });
  }
}

@Component
export struct SourceV9TransferModalScrim {
  @StorageProp('readerNavigationAppearancePreferences')
  private appearancePreferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop scheme: string = 'day';
  onDismiss: () => void = (): void => {};

  build() {
    Stack()
      .width('100%')
      .height('100%')
      .attributeModifier(new ReaderModalScrimModifier(
        this.appearancePreferences,
        this.scheme,
        readerAppColor('app.scrim.warmModal', this.scheme),
      ))
      .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
        [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
      .accessibilityLevel('no')
      .onClick((): void => { this.onDismiss(); });
  }
}

@Component
export struct SourceV9TransferPendingRecovery {
  @Prop message: string = '';
  @Prop generation: number = 0;
  @Prop canContinueOriginal: boolean = false;
  @Prop busy: boolean = false;
  @Prop maxHeightVp: number = 0;
  @Prop frameLeft: number = 0;
  @Prop frameRight: number = 0;
  @Prop startInset: number = 0;
  onReconcile: (generation: number) => void = (_generation: number): void => {};
  onSecondaryAction: (generation: number) => void = (_generation: number): void => {};

  build() {
    Column() {
      ReaderRecoveryNotice({
        view: {
          message: this.message,
          visible: true,
          canRetry: true,
          generation: this.generation,
        },
        actionLabel: '核对',
        secondaryActionLabel: this.canContinueOriginal ? '继续' : '',
        actionEnabled: !this.busy,
        secondaryActionEnabled: !this.busy && this.canContinueOriginal,
        maxHeightVp: this.maxHeightVp,
        onReconcile: (gen: number): void => { this.onReconcile(gen); },
        onSecondaryAction: (gen: number): void => { this.onSecondaryAction(gen); },
      });
    }
    .width('100%')
    .padding({ left: this.frameLeft, right: this.frameRight, top: this.startInset });
  }
}
