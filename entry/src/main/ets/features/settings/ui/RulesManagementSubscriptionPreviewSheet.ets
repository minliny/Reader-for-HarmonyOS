import { type ReaderNavigationPreferences } from '../../../app/HarmonyCapabilityPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { MESSAGE_BODY } from '../../../ui/foundation/ReaderMessageStyle';
import { TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_FORM_HINT,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import {
  DialogActionView,
  ReaderDialogSurface,
  readerDialogCardTransition,
  readerDialogScrimTransition,
} from '../../../ui/surfaces/ReaderDialogSurface';
import { ReaderDialogViewport } from '../../../ui/surfaces/ReaderDialogViewport';
import { defaultNavigationPreferences, ReaderModalScrimModifier } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { RuleSubscriptionPreviewState } from '../application/RulesManagementOrchestrator';
import {
  describeSubscriptionChangeKind,
  summarizeSubscriptionPreview,
  type RuleSourceChange,
} from '../presentation/RulesManagementViewModel';
import { RulesSmallActionButton } from './RulesManagementListRows';

const EMPTY_PREVIEW_STATE: RuleSubscriptionPreviewState = {
  subscription: {
    id: -1,
    name: '',
    url: '',
    type: 0,
    autoUpdate: false,
    customOrder: 0,
    update: 0,
  },
  preview: {
    subscriptionId: -1,
    planId: '',
    remoteDigest: '',
    expiresAt: 0,
    changes: [],
  },
};

@Component
export struct RulesManagementSubscriptionPreviewSheet {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageLink('readerReduceMotion') private appReduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop previewState: RuleSubscriptionPreviewState = EMPTY_PREVIEW_STATE;
  @Prop selectedPreviewIds: string[] = [];
  @Prop busy: boolean = false;
  @Prop applyEnabled: boolean = true;
  @Prop nonMutationEnabled: boolean = true;
  @Prop modalMaxHeight: number = 300;
  @Prop hasDialogHost: boolean = false;
  @Prop paneOriginX: number = 0;
  @Prop paneOriginY: number = 0;
  @Prop paneWidth: number = 0;
  @Prop paneHeight: number = 0;

  isInputAllowed: () => boolean = (): boolean => false;
  isActionAllowed: (mutation: boolean) => boolean = (_mutation: boolean): boolean => false;
  onDismiss: () => void = (): void => {};
  onApply: (selectedSourceIds: string[]) => void = (_ids: string[]): void => {};
  onToggleId: (sourceId: string, checked: boolean) => void = (_id: string, _checked: boolean): void => {};
  onToggleSelectAll: (allIds: string[]) => void = (_allIds: string[]): void => {};

  private dialogHost(): ReaderRectVp | undefined {
    return this.hasDialogHost ?
      new ReaderRectVp(this.paneOriginX, this.paneOriginY, this.paneWidth, this.paneHeight) : undefined;
  }

  private previewSummaryLine(): string {
    const summary = summarizeSubscriptionPreview(this.previewState.preview);
    return `新增 ${summary.added} · 更新 ${summary.update} · 冲突 ${summary.conflict} · 远端移除 ${summary.removedRemote} · 未变化 ${summary.unchanged}`;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack().width('100%').height('100%')
        .attributeModifier(new ReaderModalScrimModifier(this.navigationPreferences, this.appThemeScheme,
          readerAppColor('app.scrim.modal', this.appThemeScheme)))
        .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT],
          [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM, SafeAreaEdge.START, SafeAreaEdge.END])
        .accessibilityLevel('no')
        .onClick((): void => {
          if (this.isInputAllowed() && !this.busy) this.onDismiss();
        })
        .transition(readerDialogScrimTransition(this.appReduceMotion));
      ReaderDialogViewport({
        host: this.dialogHost(),
        content: (widthVp: number, _heightVp: number): void => {
          this.subscriptionPreviewDialog(widthVp);
        },
      });
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogScrimTransition(this.appReduceMotion));
  }

  @Builder
  private subscriptionPreviewDialog(widthVp: number) {
    ReaderDialogSurface({
      specId: 'rules-subscription-preview',
      containerWidthVp: widthVp,
      title: `确认书源订阅更新 · ${this.previewState.subscription.name}`,
      showCloseButton: true,
      closeEnabled: !this.busy,
      onClose: (): void => {
        if (this.isInputAllowed() && !this.busy) this.onDismiss();
      },
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.busy, true),
        new DialogActionView(
          'apply',
          summarizeSubscriptionPreview(this.previewState.preview).applicableIds.length === 0 ? '确认已同步' :
            this.selectedPreviewIds.length > 0 ? `应用（${this.selectedPreviewIds.length} 项）` : '仅同步时间戳',
          'primary',
          this.applyEnabled,
        ),
      ],
      onAction: (id: string): void => {
        if (!this.isInputAllowed()) return;
        if (id === 'cancel' && !this.busy) {
          this.onDismiss();
        } else if (id === 'apply' && this.isActionAllowed(true)) {
          this.onApply(this.selectedPreviewIds.slice());
        }
      },
      body: (): void => { this.subscriptionPreviewBody(); },
    })
      .hitTestBehavior(HitTestMode.Default)
      .transition(readerDialogCardTransition(this.appReduceMotion));
  }

  @Builder
  private subscriptionPreviewBody() {
    Scroll() {
      Column({ space: TOK_SPACE_XS }) {
        Text(this.previewSummaryLine())
          .width('100%').fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight)
          .fontSize(MESSAGE_BODY.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        if (summarizeSubscriptionPreview(this.previewState.preview).conflict > 0 ||
          summarizeSubscriptionPreview(this.previewState.preview).removedRemote > 0) {
          Text('冲突项与本地独立书源会保留本地修改；仅可应用「新增」和「更新」条目，并保留本地分组与启停状态。')
            .width('100%').fontFamily(TYPE_FORM_HINT.fontFamily).fontWeight(TYPE_FORM_HINT.fontWeight)
            .fontSize(TYPE_FORM_HINT.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_FORM_HINT.lineHeightFp, TYPE_FORM_HINT.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }
        if (summarizeSubscriptionPreview(this.previewState.preview).applicableIds.length > 1) {
          Row() {
            Text(`已选 ${this.selectedPreviewIds.length} / ${summarizeSubscriptionPreview(this.previewState.preview).applicableIds.length} 项`)
              .layoutWeight(1)
              .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
              .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
              .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
            RulesSmallActionButton({
              label: this.selectedPreviewIds.length === summarizeSubscriptionPreview(this.previewState.preview).applicableIds.length ?
                '取消全选' : '全选新增/更新',
              variant: 'subtle',
              actionEnabled: this.nonMutationEnabled,
              onAction: (): void => {
                if (this.isActionAllowed(false)) {
                  this.onToggleSelectAll(summarizeSubscriptionPreview(this.previewState.preview).applicableIds);
                }
              },
            });
          }.width('100%').alignItems(VerticalAlign.Center);
        }
        ForEach(this.previewState.preview.changes, (change: RuleSourceChange): void => {
          Row({ space: TOK_SPACE_XS }) {
            if (change.kind === 'added' || change.kind === 'update') {
              Checkbox()
                .select(this.selectedPreviewIds.includes(change.sourceId))
                .width(18)
                .height(18)
                .responseRegion({ x: -13, y: -13, width: 44, height: 44 })
                .selectedColor(readerAppColor('TOK_GREEN', this.appThemeScheme))
                .unselectedColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
                .onChange((checked: boolean): void => {
                  if (this.isActionAllowed(true)) this.onToggleId(change.sourceId, checked);
                });
            }
            Text(describeSubscriptionChangeKind(change.kind))
              .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
              .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
              .fontColor(readerAppColor(change.kind === 'conflict' ? 'app.action.destructive' : 'TOK_GREEN', this.appThemeScheme));
            Text(change.name.length > 0 ? change.name : change.sourceId)
              .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
              .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
              .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          }.width('100%').alignItems(VerticalAlign.Center);
        }, (change: RuleSourceChange): string => `${change.kind}:${change.sourceId}`);
      }.width('100%').alignItems(HorizontalAlign.Start);
    }.width('100%').constraintSize({ maxHeight: this.modalMaxHeight })
      .scrollBar(BarState.Auto)
      .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
  }
}
