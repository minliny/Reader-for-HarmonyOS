import type { AnimatorResult } from '@ohos.animator';
import { LengthMetrics } from '@kit.ArkUI';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderLayoutTokens';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_SURFACE_HINT } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantRect } from '../../../ui/layout/LayoutInvariantEvaluator';
import type { LayoutInvariantSurfaceHint } from '../../../ui/layout/LayoutInvariantNativeAudit';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { PageBackBar } from '../../../ui/chrome/PageBackBar';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonLayout, ReaderButtonSize, ReaderButtonVariant } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { readerInteractiveSafeBottom } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { motionAnimateParam, motionSpecGet, readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { readerBeginTransition, readerTransitionFrameSamplingEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderDelayedRowPress } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { ReaderBottomActionDock } from '../../../ui/surfaces/ReaderBottomActionDock';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { BookSource, SourceCheckOutcome, SourceGroupCatalogData, SourceGroupRecord, SourceGroupAction, SourceGroupMutateParams,
  SourceImportCandidate, SourceImportGroupStrategy, SourceGroupedImportOutcome, SourceLoginField, SourceCheckReportStep, SourceDebugLog } from '../../../common/SourceContracts';
import type { SourceLoginFormState } from '../../../common/SourceLoginSession';
import type { ManagedRuleSubscription, RuleSourceChange, RuleSourceChangeKind, RuleSubscriptionDraft } from '../../../common/RulesManagementContracts';
import { SourceOrchestrator, type SourceV9CheckOptions, type SourceSubscriptionReview,
  type SourceManagementSnapshot } from '../application/SourceOrchestrator';
import { EMPTY_SOURCE_JOURNEY, SourceJourneyPresentation, type SourceJourneySnapshot } from '../presentation/SourceJourneyPresentation';

type SourcePane = 'catalog' | 'groups' | 'group-detail' | 'import' | 'subscriptions' | 'review' | 'editor';
let sourceFocusGeneration: number = 0;

interface SourceMoreMenuItemInput {
  readonly label: string;
  readonly focusId: string;
  readonly action: () => void;
}

@Component
struct SourceActionButton {
  @Prop label: string = '';
  @Prop focusId: string = '';
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop actionEnabled: boolean = true;
  @Prop selectionSemantic: boolean = false;
  @Prop primary: boolean = false;
  @Prop variant: ReaderButtonVariant | undefined = undefined;
  @Prop layout: ReaderButtonLayout = 'intrinsic';
  @Prop visualSize: ReaderButtonSize = 'medium';
  @Prop controlHeight: number = 38;
  acceptsAction: () => boolean = (): boolean => false;
  onAction: () => void = (): void => {};

  build() {
    ReaderButton({
      label: this.label,
      focusId: this.focusId,
      variant: this.variant ?? (this.primary ? 'primary' : 'tonal'),
      layout: this.layout,
      visualSize: this.visualSize,
      controlHeight: this.controlHeight,
      scheme: this.scheme,
      selectionSemantic: this.selectionSemantic,
      primary: this.primary,
      actionEnabled: this.actionEnabled && !this.busy,
      onAction: (): void => {
        if (this.actionEnabled && this.acceptsAction()) this.onAction();
      },
    });
  }
}

@Component
struct SourceCatalogRow {
  @Prop scheme: string = 'day';
  @Prop source: BookSource;
  @Prop batch: boolean = false;
  @Prop selected: boolean = false;
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
  @Prop pane: SourcePane = 'catalog';
  @Prop group: string = '';
  @Prop focusPrefix: string = '';
  @Prop pressEnabled: boolean = true;
  @Prop @Watch('onScrollCancel') scrollCancelSeq: number = 0;
  @State private rowPressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((id: string): void => {
    this.rowPressed = id.length > 0;
  });
  acceptsAction: () => boolean = (): boolean => false;
  onToggleSelected: () => void = (): void => {};
  onOpenCheck: () => void = (): void => {};
  onSetEnabled: (enabled: boolean) => void = (): void => {};
  onOpenActions: () => void = (): void => {};

  aboutToDisappear(): void {
    this.rowPress.cancel();
  }

  private onScrollCancel(): void {
    this.rowPress.cancel();
    if (this.rowPressed) this.rowPressed = false;
  }

  private subtitleText(): string {
    return this.source.lastCheckSummary ?? this.source.group ?? this.source.baseUrl;
  }

  @Builder
  private rowContent() {
    Row({ space: 10 }) {
      if (this.batch) {
        Stack({ alignContent: Alignment.Center }) {
          if (this.selected) {
            Image($r(`app.media.${this.scheme === 'night' ? 'reader_action_check_theme_night' : 'reader_action_check'}`))
              .width(12).height(12).objectFit(ImageFit.Contain)
              .attributeModifier(readerSvgTint(readerAppColor('TOK_ON_PRIMARY', this.scheme)))
              .accessibilityLevel('no');
          }
        }
          .width(20).height(20).borderRadius(10).flexShrink(0)
          .backgroundColor(readerAppColor(this.selected ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
          .border({ width: this.selected ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
          .accessibilityLevel('no');
      }
      Stack({ alignContent: Alignment.Center }) {
        Text(this.source.category === 'comic' ? '漫' : '文')
          .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor(this.source.category === 'comic' ? 'TOK_ACCENT' : 'TOK_PRIMARY_DARK', this.scheme));
      }
        .width(34).height(34).borderRadius(9).flexShrink(0)
        .backgroundColor(readerAppColor(this.source.category === 'comic' ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme))
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) })
        .accessibilityLevel('no');
      Column({ space: 2 }) {
        Text(this.source.name).fontSize(14.5).lineHeight('19fp').fontWeight(FontWeight.Medium)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(this.subtitleText()).fontSize(11.5).lineHeight('15fp')
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
        .layoutWeight(1).alignItems(HorizontalAlign.Start)
        .hitTestBehavior(this.batch ? HitTestMode.None : HitTestMode.Default)
        .onClick((): void => {
          if (this.batch) {
            if (!this.busy && this.acceptsAction()) this.onToggleSelected();
            return;
          }
          if (this.acceptsAction()) this.onOpenActions();
        });
      if (!this.batch) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Image($r(this.scheme === 'night' ? 'app.media.reader_action_check_theme_night' : 'app.media.reader_action_check'))
            .width(15).height(15).objectFit(ImageFit.Contain)
            .attributeModifier(readerSvgTint(readerAppColor('TOK_PRIMARY_DARK', this.scheme)))
            .accessibilityLevel('no');
        }
          .width(32).height(32).borderRadius(16).padding(0)
          .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
          .enabled(!this.busy)
          .accessibilityText(`检测 ${this.source.name}`)
          .onClick((): void => {
            if (!this.busy && this.acceptsAction()) this.onOpenCheck();
          });
        ReaderToggle({ value: this.source.enabled, accessibilityLabel: this.source.name,
          inputIdentity: `${this.focusPrefix}:${this.source.sourceId}`,
          actionEnabled: !this.busy && !this.blocked,
          onToggle: (value: boolean): void => {
            if (!this.acceptsAction() || this.blocked) return;
            this.onSetEnabled(value);
          } });
      }
    }.width('100%').alignItems(VerticalAlign.Center);
  }

  build() {
    Column() {
      if (this.batch) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          this.rowContent();
        }
          .id('reader-source-batch-row:' + this.source.sourceId)
          .width('100%').height('100%').padding({ left: 12, right: 12 })
          .backgroundColor(Color.Transparent).borderRadius(14)
          .accessibilityRole(AccessibilityRoleType.RADIO)
          .accessibilitySelected(this.selected)
          .enabled(!this.busy)
          .onClick((): void => {
            if (!this.busy && this.acceptsAction()) this.onToggleSelected();
          });
      } else {
        Column() {
          this.rowContent();
        }.width('100%').height('100%').padding({ left: 12, right: 12 }).justifyContent(FlexAlign.Center);
      }
    }
      .width('100%').height(58).justifyContent(FlexAlign.Center).borderRadius(14)
      .backgroundColor(readerAppColor(this.rowPressed || (this.batch && this.selected) ? 'app.sourceUi.selected' : 'TOK_CARD_BG', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor(this.batch && this.selected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, this.source.sourceId, this.pressEnabled);
      });
  }
}

@Component
struct SourceCheckReportsView {
  @Prop scheme: string = 'day';
  @Prop checkStage: string = '';
  @Prop reports: SourceCheckOutcome[] = [];

  private stepStatusColor(status: string): ReaderAppColorRole {
    if (status === 'passed' || status === 'ok') return 'TOK_PRIMARY_DARK';
    if (status === 'failed' || status === 'error') return 'app.action.destructive';
    return 'TOK_MUTED';
  }

  private stepStatusBg(status: string): ReaderAppColorRole {
    if (status === 'passed' || status === 'ok') return 'TOK_PRIMARY_SOFT';
    if (status === 'failed' || status === 'error') return 'app.action.destructiveSoft';
    return 'TOK_SURFACE_FIELD';
  }

  build() {
    Column({ space: 8 }) {
      if (this.checkStage.length > 0) {
        ReaderPageState({ variant: 'inline', loading: true, message: this.checkStage, padded: false });
      }
      ForEach(this.reports, (result: SourceCheckOutcome): void => {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Text(result.sourceId).fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
              .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor('TOK_INK', this.scheme));
            Text(result.available ? '通过' : result.failureReason ?? '失败')
              .fontSize(11).lineHeight('15fp').fontWeight(FontWeight.Medium)
              .padding({ left: 8, right: 8, top: 2, bottom: 2 }).borderRadius(999)
              .fontColor(readerAppColor(result.available ? 'TOK_ON_PRIMARY' : 'app.action.destructive', this.scheme))
              .backgroundColor(readerAppColor(result.available ? 'TOK_PRIMARY_DARK' : 'app.action.destructiveSoft', this.scheme));
          }.width('100%').alignItems(VerticalAlign.Center);
          ForEach(result.report?.steps ?? [], (step: SourceCheckReportStep): void => {
            Row({ space: 8 }) {
              Text(step.level).fontSize(11).lineHeight('15fp').fontWeight(FontWeight.Medium)
                .padding({ left: 7, right: 7, top: 2, bottom: 2 }).borderRadius(6)
                .fontColor(readerAppColor(this.stepStatusColor(step.status), this.scheme))
                .backgroundColor(readerAppColor(this.stepStatusBg(step.status), this.scheme));
              Text(`${step.status}${step.reason ? ` · ${step.reason}` : ''}`)
                .fontSize(12).lineHeight('17fp').layoutWeight(1)
                .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.width('100%').alignItems(VerticalAlign.Center);
          }, (step: SourceCheckReportStep): string => `${step.level}:${step.status}:${step.reason ?? ''}`);
          ForEach(result.logs, (log: SourceDebugLog): void => {
            Text(log.message).fontSize(11.5).lineHeight('16fp').width('100%')
              .fontColor(readerAppColor('TOK_MUTED', this.scheme))
              .textSelectable(TextSelectableMode.SELECTABLE_UNFOCUSABLE);
          }, (log: SourceDebugLog, index: number): string => `${log.timestampMs}:${index}`);
        }.width('100%').padding(12).borderRadius(12)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }, (result: SourceCheckOutcome): string => `${result.sourceId}:${result.traceId}`);
    }.width('100%');
  }
}

@Component
struct SourceGroupsPane {
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop catalog: SourceGroupCatalogData | undefined = undefined;
  @Prop totalSourceCount: number = 0;
  @Prop selectionCount: number = 0;
  acceptsAction: () => boolean = (): boolean => false;
  onRegisterBack: (handler: (() => boolean) | undefined) => void = (): void => {};
  onMutateGroup: (action: SourceGroupAction, groupId?: string, nameDraft?: string) => void = (): void => {};
  onOpenGroupDetail: (groupId: string) => void = (): void => {};
  @State private groupDraft: string = '';
  @State private editingGroup: string | undefined = undefined;
  private readonly alertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();

  aboutToAppear(): void {
    this.onRegisterBack((): boolean => {
      if (this.editingGroup === undefined) return false;
      this.editingGroup = undefined;
      return true;
    });
  }

  aboutToDisappear(): void {
    this.alertOwner.retire();
    this.onRegisterBack(undefined);
  }

  private confirmDeleteGroup(group: SourceGroupRecord): void {
    const isCurrent = (): boolean => !this.busy && this.acceptsAction();
    if (!isCurrent()) return;
    try {
      this.alertOwner.present(
        (options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable',
        {
          title: '删除分组',
          message: `确认删除“${group.name}”？分组内书源将保留为未分组。`,
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: {
            value: '删除',
            style: DialogButtonStyle.HIGHLIGHT,
            action: (): void => {
              if (this.acceptsAction()) this.onMutateGroup('delete', group.groupId);
            },
          },
        },
        isCurrent,
      );
    } catch (_) {
      /* UIContext may already be retired. */
    }
  }

  private groupCount(groupId: string): number {
    return (this.catalog?.memberships ?? []).filter((row): boolean => row.groupId === groupId).length;
  }

  private ungroupedCount(): number {
    const assigned = new Set((this.catalog?.memberships ?? []).filter((row): boolean => row.groupId.length > 0)
      .map((row): string => row.sourceId));
    return Math.max(0, this.totalSourceCount - assigned.size);
  }

  build() {
    Column({ space: 10 }) {
      if (this.editingGroup === undefined) {
        SourceActionButton({
          label: '新建分组',
          focusId: 'reader-source-v9-group-create',
          scheme: this.scheme,
          busy: this.busy,
          primary: true,
          acceptsAction: this.acceptsAction,
          onAction: (): void => {
            this.groupDraft = '';
            this.editingGroup = '';
          },
        });
      } else {
        TextInput({ text: this.groupDraft, placeholder: '分组名称' }).id('reader-source-v9-group-name')
          .height(42).borderRadius(12).padding({ left: 12, right: 12 })
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
          .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .onChange((value: string): void => { this.groupDraft = value; });
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          SourceActionButton({
            label: '取消',
            scheme: this.scheme,
            busy: this.busy,
            variant: 'subtle',
            acceptsAction: this.acceptsAction,
            onAction: (): void => { this.editingGroup = undefined; },
          });
          SourceActionButton({
            label: this.editingGroup === '' ? '创建分组' : '保存新名称',
            focusId: 'reader-source-v9-group-save',
            scheme: this.scheme,
            busy: this.busy,
            primary: true,
            actionEnabled: this.groupDraft.trim().length > 0,
            acceptsAction: this.acceptsAction,
            onAction: (): void => {
              const groupId = this.editingGroup;
              if (groupId === undefined) return;
              this.onMutateGroup(groupId === '' ? 'create' : 'rename', groupId || undefined, this.groupDraft.trim());
              this.editingGroup = undefined;
            },
          });
        }.width('100%');
      }
      Row({ space: 8 }) {
        Column({ space: 2 }) {
          Text('未分组').fontSize(15).lineHeight('20fp').fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_INK', this.scheme));
          Text(`共 ${this.ungroupedCount()} 项`).fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        SourceActionButton({
          label: '查看未分组',
          focusId: 'reader-source-v9-group-row-ungrouped',
          scheme: this.scheme,
          busy: this.busy,
          visualSize: 'small',
          controlHeight: 32,
          acceptsAction: this.acceptsAction,
          onAction: (): void => this.onOpenGroupDetail('ungrouped'),
        });
      }.width('100%').padding(12).borderRadius(14).alignItems(VerticalAlign.Center)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      ForEach(this.catalog?.groups ?? [], (group: SourceGroupRecord): void => {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Text(group.name).fontSize(15).lineHeight('20fp').fontWeight(FontWeight.Medium)
              .layoutWeight(1).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor('TOK_INK', this.scheme));
            Text(`共 ${this.groupCount(group.groupId)} 项`)
              .fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
              .padding({ left: 8, right: 8, top: 2, bottom: 2 }).borderRadius(999)
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
              .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme));
          }.width('100%').alignItems(VerticalAlign.Center);
          Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
            SourceActionButton({ label: '查看', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
              acceptsAction: this.acceptsAction, onAction: (): void => this.onOpenGroupDetail(group.groupId) });
            SourceActionButton({ label: '重命名', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
              variant: 'subtle', acceptsAction: this.acceptsAction,
              onAction: (): void => { this.editingGroup = group.groupId; this.groupDraft = group.name; } });
            SourceActionButton({ label: '移入', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
              actionEnabled: this.selectionCount > 0, acceptsAction: this.acceptsAction,
              onAction: (): void => this.onMutateGroup('assign', group.groupId) });
            SourceActionButton({ label: '删除', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
              variant: 'danger', acceptsAction: this.acceptsAction,
              onAction: (): void => this.confirmDeleteGroup(group) });
          }.width('100%');
        }.width('100%').padding(12).borderRadius(14).alignItems(HorizontalAlign.Start)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }, (group: SourceGroupRecord): string => `${group.groupId}:${group.name}:${this.groupCount(group.groupId)}`);
      if (this.selectionCount > 0) {
        SourceActionButton({
          label: '移到未分组',
          scheme: this.scheme,
          busy: this.busy,
          actionEnabled: this.selectionCount > 0,
          acceptsAction: this.acceptsAction,
          onAction: (): void => this.onMutateGroup('assign', ''),
        });
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
struct SourceImportPane {
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop catalog: SourceGroupCatalogData | undefined = undefined;
  @Prop identity: string = '';
  @Prop focusPrefix: string = '';
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  isCurrent: () => boolean = (): boolean => false;
  acceptsAction: () => boolean = (): boolean => false;
  runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void> = async (): Promise<void> => {};
  captureImportSearchAction: (() => (() => void) | undefined) | undefined = undefined;
  offerSearchAction: (action: (() => void) | undefined) => void = (): void => {};
  onError: (message: string) => void = (): void => {};
  onReturnToCatalog: () => void = (): void => {};

  @State private importMode: number = 0;
  @State private url: string = '';
  @State private draft: string = '';
  @State private subscribeImport: boolean = false;
  @State private name: string = '';
  @State private candidates: SourceImportCandidate[] = [];
  @State private includedRows: number[] = [];
  @State private importStrategy: number = 0;
  @State private importGroup: string = '';
  @State private groupDraft: string = '';
  @State private importResult: SourceGroupedImportOutcome | undefined = undefined;
  @State private checking: boolean = false;
  @State private checkStage: string = '';
  @State private reports: SourceCheckOutcome[] = [];
  private importedUrl: string = '';
  private checkGeneration: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void {
    this.mounted = false;
    ++this.checkGeneration;
    this.checking = false;
  }

  private async previewImport(orchestrator: SourceOrchestrator): Promise<void> {
    const provider = this.importMode === 1 ? this.url.trim() : '';
    const text = this.importMode === 2 ? this.draft : await orchestrator.fetchDocument(this.identity, provider);
    if (text === undefined || orchestrator !== this.host()) return;
    this.candidates = orchestrator.sourceDocument(text);
    this.importedUrl = provider;
    this.includedRows = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported)
      .map((row: SourceImportCandidate): number => row.index);
  }

  private async finishImport(orchestrator: SourceOrchestrator): Promise<void> {
    if (this.catalog === undefined) throw new Error('请先读取分组目录');
    const strategy: SourceImportGroupStrategy = this.importStrategy === 0 ? 'preserve' : this.importStrategy === 1 ? 'fill' : 'all';
    const rows = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported && this.includedRows.includes(row.index));
    const search = this.captureImportSearchAction?.();
    const result = await orchestrator.saveImport(this.identity, rows, this.catalog.revision, strategy,
      strategy === 'preserve' ? undefined : { groupId: this.importGroup.length > 0 ? this.importGroup : undefined,
        groupName: this.importGroup.length === 0 ? this.groupDraft.trim() : undefined });
    if (result === undefined || orchestrator !== this.host()) return;
    this.importResult = result;
    this.offerSearchAction(result.sourceIds.length > 0 ? search : undefined);
    if (this.subscribeImport && this.importedUrl !== '' && result.sourceIds.length > 0 &&
      !await orchestrator.saveSubscription(this.identity, { name: this.name.trim() || '在线书源订阅',
        url: this.importedUrl, type: 0, autoUpdate: true, customOrder: 0 },
        rows.filter((row: SourceImportCandidate): boolean => result.sourceIds.includes(row.sourceId))) && this.host() === orchestrator)
      this.onError('书源已导入，订阅保存未确认');
  }

  private async runPreImportChecks(): Promise<void> {
    const orchestrator = this.host();
    if (!this.isCurrent() || orchestrator === undefined || this.checking) return;
    const generation = ++this.checkGeneration;
    const active = (): boolean => this.mounted && this.host() === orchestrator && this.checkGeneration === generation;
    const options: SourceV9CheckOptions = { mode: 'search', levels: ['L1', 'L2'], keyword: '' };
    this.checking = true;
    this.onError('');
    this.reports = [];
    const selected = this.candidates.filter((candidate: SourceImportCandidate): boolean =>
      candidate.supported && this.includedRows.includes(candidate.index));
    try {
      for (const candidate of selected) {
        if (!active()) break;
        try {
          const result = await orchestrator.check(this.identity, candidate.sourceId, options, active,
            (stage: string): void => { if (active()) this.checkStage = `${this.reports.length + 1}/${selected.length} · ${stage}`; },
            candidate.bookSource);
          if (result !== undefined && active()) this.reports = this.reports.concat([result]);
        } catch (error) {
          if (active()) this.onError(`${candidate.sourceId} · ${errorMessageOf(error)}`);
        }
      }
    } finally {
      if (active()) { this.checking = false; this.checkStage = ''; }
    }
  }

  private importStep(): number {
    if (this.importResult !== undefined) return 3;
    if (this.candidates.length > 0) return 2;
    return 1;
  }

  @Builder
  private importStepper() {
    Row({ space: 6 }) {
      ForEach([1, 2, 3], (stepNum: number): void => {
        Row({ space: 4 }) {
          Text(`${stepNum}`).fontSize(11).lineHeight('15fp').fontWeight(FontWeight.Medium)
            .width(18).height(18).borderRadius(9).textAlign(TextAlign.Center)
            .fontColor(readerAppColor(this.importStep() >= stepNum ? 'TOK_ON_PRIMARY' : 'TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor(this.importStep() === stepNum ? 'TOK_PRIMARY_DARK' :
              this.importStep() > stepNum ? 'TOK_PRIMARY_DARK' : 'TOK_LINE', this.scheme));
          Text(stepNum === 1 ? '选择来源' : stepNum === 2 ? '静态校验' : '导入结果')
            .fontSize(12).lineHeight('16fp')
            .fontWeight(this.importStep() === stepNum ? FontWeight.Medium : FontWeight.Normal)
            .fontColor(readerAppColor(this.importStep() >= stepNum ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
        }.padding({ left: 8, right: 10, top: 5, bottom: 5 }).borderRadius(999)
          .backgroundColor(readerAppColor(this.importStep() === stepNum ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme));
      }, (stepNum: number): string => `${stepNum}:${this.importStep()}:${this.scheme}`);
    }.width('100%');
  }

  build() {
    Column({ space: 10 }) {
      this.importStepper();
      if (this.importResult !== undefined) {
        Column({ space: 10 }) {
          ReaderPageState({ variant: 'inline', title: '导入完成',
            message: `新增 ${this.importResult.addedCount} · 更新 ${this.importResult.updatedCount} · 失败 ${this.importResult.failedCount}` });
          SourceActionButton({
            label: '返回书源列表',
            focusId: 'reader-source-v9-import-return',
            scheme: this.scheme,
            busy: this.busy,
            primary: true,
            acceptsAction: this.acceptsAction,
            onAction: (): void => this.onReturnToCatalog(),
          });
        }.id('reader-source-v9-import-result').width('100%').alignItems(HorizontalAlign.Start);
      } else if (this.candidates.length === 0) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          ForEach([0, 1, 2], (index: number): void => {
            ReaderButton({
              label: index === 0 ? '本地文件' : index === 1 ? '在线链接' : '粘贴 JSON',
              focusId: `reader-source-v9-import-origin-${index === 0 ? 'file' : index === 1 ? 'url' : 'paste'}`,
              variant: this.importMode === index ? 'primary' : 'subtle',
              scheme: this.scheme,
              selectionSemantic: true, primary: this.importMode === index,
              actionEnabled: !this.busy,
              onAction: (): void => { if (this.acceptsAction()) this.importMode = index; },
            });
          }, (index: number): string => `${index}:${this.importMode}:${this.busy}:${this.scheme}`);
        }.width('100%');
        if (this.importMode === 1) {
          TextInput({ text: this.url, placeholder: 'https://…' }).enabled(!this.busy)
            .height(42).borderRadius(12).padding({ left: 12, right: 12 })
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .onChange((value: string): void => { this.url = value; });
          Row() {
            Text('保存为订阅').fontSize(14).lineHeight('20fp').layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.scheme));
            ReaderToggle({ value: this.subscribeImport, accessibilityLabel: '保存为订阅',
              inputIdentity: `${this.focusPrefix}:subscription:import`, actionEnabled: !this.busy,
              onToggle: (value: boolean): void => { if (this.acceptsAction()) this.subscribeImport = value; } });
          }.width('100%').padding({ left: 12, right: 12, top: 8, bottom: 8 }).borderRadius(12)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
          if (this.subscribeImport) {
            TextInput({ text: this.name, placeholder: '订阅名称（选填）' })
              .height(42).borderRadius(12).padding({ left: 12, right: 12 })
              .fontColor(readerAppColor('TOK_INK', this.scheme))
              .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
              .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
              .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
              .onChange((value: string): void => { this.name = value; });
          }
        } else if (this.importMode === 2) {
          TextArea({ text: this.draft, placeholder: '书源 JSON' }).height(180).borderRadius(12).padding(12)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .onChange((value: string): void => { this.draft = value; });
        }
        if (this.importMode === 0 || (this.importMode === 1 ? this.url.trim().length > 0 : this.draft.trim().length > 0)) {
          SourceActionButton({
            label: this.importMode === 0 ? '选择文件' : '预览书源',
            focusId: this.importMode === 0 ? 'reader-source-v9-import-file' : 'reader-source-v9-import-parse',
            scheme: this.scheme,
            busy: this.busy,
            primary: true,
            acceptsAction: this.acceptsAction,
            onAction: (): void => {
              void this.runTask((host): Promise<void> => this.previewImport(host));
            },
          });
        }
      } else {
        Column() {
          Text(`静态校验 · 共 ${this.candidates.length} 项`)
            .fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_INK', this.scheme));
        }.id('reader-source-v9-import-review').width('100%').alignItems(HorizontalAlign.Start).padding({ top: 6, bottom: 4 });
        ForEach(this.candidates, (row: SourceImportCandidate): void => {
          Row({ space: 10 }) {
            Stack({ alignContent: Alignment.Center }) {
              if (this.includedRows.includes(row.index)) {
                Image($r(`app.media.${this.scheme === 'night' ? 'reader_action_check_theme_night' : 'reader_action_check'}`))
                  .width(12).height(12).objectFit(ImageFit.Contain)
                  .attributeModifier(readerSvgTint(readerAppColor('TOK_ON_PRIMARY', this.scheme)))
                  .accessibilityLevel('no');
              }
            }
              .width(20).height(20).borderRadius(10).flexShrink(0)
              .backgroundColor(readerAppColor(this.includedRows.includes(row.index) ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
              .border({ width: this.includedRows.includes(row.index) ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
              .accessibilityLevel('no');
            Text(row.supported ? row.name : `${row.name} · 不支持`).fontSize(14).lineHeight('19fp').layoutWeight(1)
              .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor(row.supported ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
          }
            .width('100%').padding(12).borderRadius(12).alignItems(VerticalAlign.Center)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .opacity(row.supported ? 1 : 0.55)
            .accessibilityRole(AccessibilityRoleType.CHECKBOX)
            .accessibilityChecked(this.includedRows.includes(row.index))
            .onClick((): void => {
              if (!row.supported || !this.acceptsAction()) return;
              if (this.includedRows.includes(row.index)) {
                this.includedRows = this.includedRows.filter((index: number): boolean => index !== row.index);
              } else {
                this.includedRows = this.includedRows.concat([row.index]);
              }
            });
        }, (row: SourceImportCandidate): string => `${row.index}:${row.sourceId}:${row.name}:${row.supported}:${this.includedRows.includes(row.index)}`);
        ReaderInlineSelect({
          value: ['保留原分组', '补齐空分组', '全部移入分组'][this.importStrategy] ?? '保留原分组',
          options: ['保留原分组', '补齐空分组', '全部移入分组'],
          selectedIndex: this.importStrategy,
          onSelect: (index: number): void => { this.importStrategy = index; } });
        if (this.importStrategy > 0) {
          TextInput({ text: this.groupDraft, placeholder: '新分组名称' })
            .height(42).borderRadius(12).padding({ left: 12, right: 12 })
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .onChange((value: string): void => { this.groupDraft = value; });
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
            ForEach(this.catalog?.groups ?? [], (group: SourceGroupRecord): void => {
              SourceActionButton({
                label: this.importGroup === group.groupId ? `已选 · ${group.name}` : group.name,
                scheme: this.scheme,
                busy: this.busy,
                primary: this.importGroup === group.groupId,
                acceptsAction: this.acceptsAction,
                onAction: (): void => { this.importGroup = this.importGroup === group.groupId ? '' : group.groupId; },
              });
            }, (group: SourceGroupRecord): string => `${group.groupId}:${group.name}:${this.importGroup === group.groupId}`);
          }.width('100%');
        }
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          SourceActionButton({
            label: '导入前检测',
            scheme: this.scheme,
            busy: this.busy,
            actionEnabled: this.includedRows.length > 0 && !this.checking,
            acceptsAction: this.acceptsAction,
            onAction: (): void => { void this.runPreImportChecks(); },
          });
          SourceActionButton({
            label: '导入所选',
            focusId: 'reader-source-v9-import-commit',
            scheme: this.scheme,
            busy: this.busy,
            primary: true,
            actionEnabled: this.includedRows.length > 0 && !this.checking,
            acceptsAction: this.acceptsAction,
            onAction: (): void => { void this.runTask((host): Promise<void> => this.finishImport(host)); },
          });
          SourceActionButton({
            label: '返回预览入口',
            scheme: this.scheme,
            busy: this.busy,
            variant: 'subtle',
            acceptsAction: this.acceptsAction,
            onAction: (): void => {
              this.candidates = [];
              this.includedRows = [];
              this.reports = [];
              this.checkStage = '';
            },
          });
        }.width('100%');
        SourceCheckReportsView({ scheme: this.scheme, checkStage: this.checkStage, reports: this.reports });
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}

@Component
struct SourceSubscriptionsPane {
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
  @Prop subscriptions: ManagedRuleSubscription[] = [];
  @Prop identity: string = '';
  @Prop focusPrefix: string = '';
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  acceptsAction: () => boolean = (): boolean => false;
  runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void> = async (): Promise<void> => {};
  onCheckSubscriptions: (rows: ManagedRuleSubscription[]) => void = (): void => {};

  @State private name: string = '';
  @State private url: string = '';
  @State private replacementSubscription: boolean = false;
  @State private subscription: ManagedRuleSubscription | undefined = undefined;
  private readonly alertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();

  aboutToDisappear(): void {
    this.alertOwner.retire();
  }

  private confirmDeleteSubscription(sub: ManagedRuleSubscription): void {
    const isCurrent = (): boolean => !this.busy && !this.blocked && this.acceptsAction();
    if (!isCurrent()) return;
    try {
      this.alertOwner.present(
        (options: ReaderNativeAlertOptions): void => this.getUIContext().showAlertDialog(options),
        'confirmation-cancelable',
        {
          title: '删除订阅',
          message: `确认删除“${sub.name}”？`,
          primaryButton: { value: '取消', action: (): void => {} },
          secondaryButton: {
            value: '删除',
            style: DialogButtonStyle.HIGHLIGHT,
            action: (): void => {
              if (this.acceptsAction() && !this.blocked) {
                void this.runTask((host): Promise<void> => host.deleteSubscription(this.identity, sub.id));
              }
            },
          },
        },
        isCurrent,
      );
    } catch (_) {
      /* UIContext may already be retired. */
    }
  }

  private async saveSubscription(orchestrator: SourceOrchestrator): Promise<void> {
    const original = this.subscription;
    const draft: RuleSubscriptionDraft = { name: this.name.trim(), url: this.url.trim(),
      type: original?.type ?? (this.replacementSubscription ? 2 : 0), id: original?.id,
      autoUpdate: original?.autoUpdate ?? false, customOrder: original?.customOrder ?? 0 };
    if (!await orchestrator.saveSubscription(this.identity, draft) || orchestrator !== this.host()) return;
    this.subscription = undefined;
    this.name = '';
    this.url = '';
  }

  build() {
    Column({ space: 10 }) {
      SourceActionButton({
        label: '检查启用的订阅',
        focusId: 'reader-source-v9-subscription-check-all',
        scheme: this.scheme,
        busy: this.busy,
        actionEnabled: this.subscriptions.some((sub: ManagedRuleSubscription): boolean => sub.autoUpdate),
        acceptsAction: this.acceptsAction,
        onAction: (): void => {
          this.onCheckSubscriptions(this.subscriptions.filter((sub: ManagedRuleSubscription): boolean => sub.autoUpdate));
        },
      });
      ForEach(this.subscriptions, (sub: ManagedRuleSubscription): void => {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Text(sub.name).fontSize(15).lineHeight('20fp').fontWeight(FontWeight.Medium).layoutWeight(1)
              .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor('TOK_INK', this.scheme));
            ReaderToggle({ value: sub.autoUpdate, accessibilityLabel: `启用订阅 ${sub.name}`, inputIdentity: `${this.focusPrefix}:subscription:${sub.id}`,
              actionEnabled: !this.busy && !this.blocked,
              onToggle: (autoUpdate: boolean): void => {
                if (!this.acceptsAction() || this.blocked) return;
                void this.runTask(async (host): Promise<void> => {
                  await host.saveSubscription(this.identity, { id: sub.id, name: sub.name, url: sub.url, type: sub.type,
                    customOrder: sub.customOrder, autoUpdate });
                });
              } });
          }.width('100%');
          Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
            SourceActionButton({ label: '查看更新', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
              acceptsAction: this.acceptsAction, onAction: (): void => this.onCheckSubscriptions([sub]) });
            SourceActionButton({ label: '编辑', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32, variant: 'subtle',
              acceptsAction: this.acceptsAction,
              onAction: (): void => { this.subscription = sub; this.name = sub.name; this.url = sub.url; } });
            SourceActionButton({ label: '删除', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32, variant: 'danger',
              acceptsAction: this.acceptsAction,
              onAction: (): void => this.confirmDeleteSubscription(sub) });
          }.width('100%');
        }.width('100%').padding(12).borderRadius(14).alignItems(HorizontalAlign.Start)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }, (sub: ManagedRuleSubscription): string => JSON.stringify([sub.id, sub.name, sub.url, sub.autoUpdate, sub.type, sub.customOrder]));
      if (this.subscription === undefined) {
        ReaderInlineSelect({
          value: this.replacementSubscription ? '替换规则' : '书源',
          options: ['书源', '替换规则'],
          selectedIndex: this.replacementSubscription ? 1 : 0,
          onSelect: (index: number): void => { this.replacementSubscription = index === 1; } });
      }
      TextInput({ text: this.name, placeholder: '订阅名称' })
        .height(42).borderRadius(12).padding({ left: 12, right: 12 })
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.name = value; });
      TextInput({ text: this.url, placeholder: '订阅链接' })
        .height(42).borderRadius(12).padding({ left: 12, right: 12 })
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.url = value; });
      SourceActionButton({
        label: this.subscription === undefined ? '添加订阅' : '保存订阅',
        scheme: this.scheme,
        busy: this.busy,
        primary: true,
        actionEnabled: this.name.trim().length > 0 && this.url.trim().length > 0,
        acceptsAction: this.acceptsAction,
        onAction: (): void => {
          void this.runTask((host): Promise<void> => this.saveSubscription(host));
        },
      });
    }.width('100%');
  }
}

@Component
struct SourceSubscriptionReviewPane {
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop identity: string = '';
  @Prop @Watch('onReviewsChanged') reviews: SourceSubscriptionReview[] = [];
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  isCurrent: () => boolean = (): boolean => false;
  acceptsAction: () => boolean = (): boolean => false;
  runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void> = async (): Promise<void> => {};
  onUpdateReviews: (next: SourceSubscriptionReview[]) => void = (): void => {};

  @State private reviewIndex: number = 0;
  @State private reviewIds: string[] = [];

  aboutToAppear(): void { this.selectReview(0); }

  private onReviewsChanged(): void {
    const clamped = Math.min(this.reviewIndex, Math.max(0, this.reviews.length - 1));
    this.selectReview(clamped);
  }

  private selectReview(index: number): void {
    const review = this.reviews[index];
    if (review === undefined) {
      this.reviewIndex = 0;
      this.reviewIds = [];
      return;
    }
    this.reviewIndex = index;
    this.reviewIds = review.changes.filter((row: RuleSourceChange): boolean => row.kind === 'added' || row.kind === 'update')
      .map((row: RuleSourceChange): string => row.sourceId);
  }

  private activeReview(): SourceSubscriptionReview | undefined {
    return this.reviews[this.reviewIndex];
  }

  private reviewLabel(kind: RuleSourceChangeKind): string {
    switch (kind) {
      case 'added': return '新增';
      case 'update': return '可更新';
      case 'conflict': return '冲突';
      case 'removedRemote': return '远端已移除';
      case 'localOnly': return '仅本地';
      default: return '无变化';
    }
  }

  build() {
    Column({ space: 10 }) {
      if (this.activeReview() !== undefined) {
        if (this.reviews.length > 1) {
          ReaderInlineSelect({
            value: this.activeReview()?.subscription.name ?? '',
            options: this.reviews.map((row: SourceSubscriptionReview): string => row.subscription.name),
            selectedIndex: this.reviewIndex,
            onSelect: (index: number): void => { if (this.isCurrent() && !this.busy) this.selectReview(index); },
          });
        }
        ForEach(this.activeReview()!.changes, (row: RuleSourceChange): void => {
          Row({ space: 10 }) {
            if (row.kind === 'added' || row.kind === 'update' ||
              this.activeReview()!.conflicts.some((conflict): boolean => conflict.sourceId === row.sourceId)) {
              Stack({ alignContent: Alignment.Center }) {
                if (this.reviewIds.includes(row.sourceId)) {
                  Image($r(`app.media.${this.scheme === 'night' ? 'reader_action_check_theme_night' : 'reader_action_check'}`))
                    .width(12).height(12).objectFit(ImageFit.Contain)
                    .attributeModifier(readerSvgTint(readerAppColor('TOK_ON_PRIMARY', this.scheme)))
                    .accessibilityLevel('no');
                }
              }
                .width(20).height(20).borderRadius(10).flexShrink(0)
                .backgroundColor(readerAppColor(this.reviewIds.includes(row.sourceId) ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
                .border({ width: this.reviewIds.includes(row.sourceId) ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
                .onClick((): void => {
                  if (!this.acceptsAction()) return;
                  if (this.reviewIds.includes(row.sourceId)) {
                    this.reviewIds = this.reviewIds.filter((id: string): boolean => id !== row.sourceId);
                  } else {
                    this.reviewIds = this.reviewIds.concat([row.sourceId]);
                  }
                });
            }
            Text(`${row.name} · ${this.reviewLabel(row.kind)}`).fontSize(14).lineHeight('19fp').layoutWeight(1)
              .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor('TOK_INK', this.scheme));
          }.width('100%').padding(12).borderRadius(12)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
        }, (row: RuleSourceChange): string => `${this.activeReview()!.subscription.id}:${row.sourceId}:${row.name}:${row.kind}:${this.reviewIds.includes(row.sourceId)}`);
        SourceActionButton({
          label: '应用所选更新',
          scheme: this.scheme,
          busy: this.busy,
          actionEnabled: this.reviewIds.length > 0,
          acceptsAction: this.acceptsAction,
          onAction: (): void => {
            const review = this.activeReview();
            if (review === undefined) return;
            void this.runTask(async (host): Promise<void> => {
              const id = review.subscription.id;
              if (this.reviews[this.reviewIndex]?.subscription.id !== id ||
                !await host.applySubscription(this.identity, review, this.reviewIds.slice()) || this.host() !== host) return;
              this.onUpdateReviews(this.reviews.filter((row: SourceSubscriptionReview): boolean => row.subscription.id !== id));
            });
          },
        });
      }
    }.width('100%');
  }
}

@Component
struct SourceEditorPane {
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop sourceId: string = '';
  @Prop @Watch('onSourceChanged') initialDraft: string = '';
  acceptsAction: () => boolean = (): boolean => false;
  onSave: (sourceId: string, draft: string) => void = (): void => {};
  @State private draft: string = '';

  aboutToAppear(): void { this.draft = this.initialDraft; }
  private onSourceChanged(): void { this.draft = this.initialDraft; }

  build() {
    Column({ space: 10 }) {
      TextArea({ text: this.draft, placeholder: '原始书源 JSON' }).height(340)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .onChange((value: string): void => { this.draft = value; });
      SourceActionButton({ label: '保存', scheme: this.scheme, busy: this.busy,
        acceptsAction: this.acceptsAction, onAction: (): void => this.onSave(this.sourceId, this.draft) });
    }.width('100%');
  }
}

interface SourceDialogBounds {
  readonly width: number;
  readonly height: number;
}

@Component
struct SourceCheckDialog {
  @Prop containerWidthVp: number = 0;
  @Prop containerHeightVp: number = 0;
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop identity: string = '';
  @Prop checkIds: string[] = [];
  @Prop sources: BookSource[] = [];
  @Prop errorMessage: string = '';
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  isCurrent: () => boolean = (): boolean => false;
  acceptsAction: () => boolean = (): boolean => false;
  onError: (message: string) => void = (): void => {};
  onCheckingChange: (checking: boolean) => void = (): void => {};
  onClose: () => void = (): void => {};

  @State private checking: boolean = false;
  @State private checkStage: string = '';
  @State private checkDepth: number = 1;
  @State private checkMode: number = 0;
  @State private checkKeyword: string = '';
  @State private reports: SourceCheckOutcome[] = [];
  private checkGeneration: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void {
    this.mounted = false;
    ++this.checkGeneration;
    this.checking = false;
    this.onCheckingChange(false);
  }

  private async runChecks(): Promise<void> {
    const orchestrator = this.host();
    if (!this.isCurrent() || orchestrator === undefined || this.checking) return;
    const generation = ++this.checkGeneration;
    const active = (): boolean => this.mounted && this.host() === orchestrator && this.checkGeneration === generation;
    const options: SourceV9CheckOptions = { mode: this.checkMode === 0 ? 'search' : 'explore',
      levels: ['L1', 'L2', 'L3', 'L4', 'L5'].slice(0, this.checkDepth + 1), keyword: this.checkKeyword };
    this.checking = true;
    this.onCheckingChange(true);
    this.onError('');
    this.reports = [];
    const ids = this.checkIds.slice();
    try {
      for (const id of ids) {
        if (!active()) break;
        try {
          const result = await orchestrator.check(this.identity, id, options, active,
            (stage: string): void => { if (active()) this.checkStage = `${this.reports.length + 1}/${ids.length} · ${stage}`; });
          if (result !== undefined && active()) this.reports = this.reports.concat([result]);
        } catch (error) {
          if (active()) this.onError(`${id} · ${errorMessageOf(error)}`);
        }
      }
      if (active()) await orchestrator.reload(this.identity);
    } finally {
      if (active()) {
        this.checking = false;
        this.checkStage = '';
        this.onCheckingChange(false);
      }
    }
  }

  @Builder
  private dialogBody() {
    Column({ space: 12 }) {
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
        ReaderInlineSelect({
          value: ['搜索', '发现'][this.checkMode] ?? '搜索',
          options: ['搜索', '发现'],
          selectedIndex: this.checkMode,
          onSelect: (index: number): void => { if (!this.checking) this.checkMode = index; } });
        ReaderInlineSelect({
          value: ['L1', 'L1–L2', 'L1–L3', 'L1–L4', 'L1–L5'][this.checkDepth] ?? 'L1–L2',
          options: ['L1', 'L1–L2', 'L1–L3', 'L1–L4', 'L1–L5'],
          selectedIndex: this.checkDepth,
          onSelect: (index: number): void => { if (!this.checking) this.checkDepth = index; } });
      }.width('100%');
      TextInput({ text: this.checkKeyword, placeholder: '检测关键字（可选）' }).enabled(!this.checking && this.checkMode === 0)
        .height(42).borderRadius(12).padding({ left: 12, right: 12 })
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.checkKeyword = value; });
      Scroll() {
        Column({ space: 8 }) {
          ForEach(this.sources.filter((row: BookSource): boolean => this.checkIds.includes(row.sourceId)),
            (row: BookSource): void => {
              Text(row.name).fontSize(14).lineHeight('19fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_INK', this.scheme));
            },
            (row: BookSource): string => `${row.sourceId}:${row.name}`);
          SourceCheckReportsView({ scheme: this.scheme, checkStage: this.checkStage, reports: this.reports });
        }.width('100%').alignItems(HorizontalAlign.Start);
      }.width('100%')
        .constraintSize({ maxHeight: Math.max(180, Math.min(360, this.containerHeightVp > 0 ? this.containerHeightVp * 0.42 : 280)) })
        .scrollBar(BarState.Auto);
      if (this.errorMessage.length > 0) ReaderPageState({ variant: 'inline', message: this.errorMessage, padded: false });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  build() {
    ReaderDialogSurface({
      specId: 'json-import',
      containerWidthVp: this.containerWidthVp,
      title: '书源检测报告',
      nativeId: 'reader-source-v9-check-sheet',
      actions: [
        new DialogActionView('close', this.checking ? '停止并关闭' : '关闭', 'default', !this.busy && this.acceptsAction(), false, ''),
        new DialogActionView('run', this.reports.length > 0 ? '重新检测' : '开始检测', 'primary',
          !this.busy && !this.checking && this.acceptsAction(), false, 'reader-source-v9-check-run'),
      ],
      onAction: (action: string): void => {
        if (action === 'close') {
          ++this.checkGeneration;
          this.checking = false;
          this.onCheckingChange(false);
          this.onClose();
        } else if (action === 'run') {
          void this.runChecks();
        }
      },
      body: (): void => { this.dialogBody(); },
    });
  }
}

@Component
export struct SourceJourneySurface {
  @StorageLink('readerAppScheme') @Watch('onListInputsChanged') private scheme: string = 'day';
  @Prop expandedLayout: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('onListInputsChanged') inputEnabled: boolean = true;
  presentation: SourceJourneyPresentation = new SourceJourneyPresentation();
  identity: string = '';
  showingTools: boolean = false;
  isInputAllowed: (() => boolean) | undefined = undefined;
  onBack: () => void = (): void => {};
  onBackPreviewBlocked: (blocked: boolean) => void = (_blocked: boolean): void => {};
  captureImportSearchAction: (() => (() => void) | undefined) | undefined = undefined;
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string) => void =
    (_handler: (() => boolean) | undefined, _identity: string): void => {};
  onToolsTemporaryBackBridge: ((handler: (() => boolean) | undefined, identity: string) => void) | undefined = undefined;
  onShowDeleteAlert: (options: ReaderNativeAlertOptions, current: () => boolean) => void =
    (_options: ReaderNativeAlertOptions, _current: () => boolean): void => {};

  @State private view: SourceJourneySnapshot = EMPTY_SOURCE_JOURNEY;
  @State private pane: SourcePane = 'catalog';
  @State private paneCoverage: number = 1;
  private paneRevision: number = 0;
  @State private paneMoving: boolean = false;
  @State private query: string = '';
  @State private statusIndex: number = 0;
  @State private typeIndex: number = 0;
  @State private group: string = '';
  @State private addingGroupMembers: boolean = false;
  @State @Watch('onListInputsChanged') private selection: string[] = [];
  @State private groupPanel: boolean = false;
  @State private more: boolean = false;
  @State private groupQuery: string = '';
  @State private groupTriggerAnchor: LayoutInvariantRect | undefined = undefined;
  @State private batch: boolean = false;
  @State private visibleCount: number = 0;
  @State private focused: BookSource | undefined = undefined;
  @State private editorDraft: string = '';
  @State private reviews: SourceSubscriptionReview[] = [];
  @State private error: string = '';
  @State @Watch('onListInputsChanged') private busy: boolean = false;
  @State private checkIds: string[] = [];
  @State private checkBusy: boolean = false;
  @State private pendingDeleteIds: string[] = [];
  private pendingDeleteRevision: number = 0;
  @State private login: SourceLoginFormState | undefined = undefined;
  @State private rowActionSource: BookSource | undefined = undefined;
  @State private scrollCancelSeq: number = 0;
  private groupsBackHandler: (() => boolean) | undefined = undefined;
  private mounted: boolean = false;
  private projectingRows: boolean = false;
  private preImportSourceIds: string[] = [];
  private pendingScrollSourceId: string = '';
  private paneTimer: number | undefined = undefined;
  private paneAnimator: AnimatorResult | undefined = undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly listScroller: Scroller = new Scroller();
  private readonly rows = new ReaderArrayDataSource<BookSource>();
  private readonly focus = `source-back:${++sourceFocusGeneration}`;

  aboutToAppear(): void {
    this.mounted = true;
    this.unsubscribe = this.presentation.observe((view: SourceJourneySnapshot): void => {
      if (this.host() === undefined) return;
      this.view = view;
      this.projectRows();
    });
    const back = (): boolean => this.consumeBack();
    if (this.showingTools) this.onToolsTemporaryBackBridge?.(back, this.identity);
    else this.onTemporaryBackBridge(back, this.identity);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.clearPaneTimer();
    ++this.paneRevision;
    this.unsubscribe?.();
    if (this.showingTools) this.onToolsTemporaryBackBridge?.(undefined, this.identity);
    else {
      this.onTemporaryBackBridge(undefined, this.identity);
      this.onBackPreviewBlocked(false);
    }
  }

  private clearPaneTimer(): void {
    if (this.paneTimer !== undefined) {
      clearTimeout(this.paneTimer);
      this.paneTimer = undefined;
    }
    const animator = this.paneAnimator;
    this.paneAnimator = undefined;
    if (animator !== undefined) {
      try { animator.cancel(); } catch (_) { /* Animator may already be disposed during teardown. */ }
    }
  }

  private onListInputsChanged(): void {
    if (this.mounted && !this.projectingRows) this.projectRows();
  }

  private recordGroupTriggerAnchor(area: Area): void {
    const x = readerPageAreaLength(area.globalPosition.x);
    const y = readerPageAreaLength(area.globalPosition.y);
    const width = readerPageAreaLength(area.width);
    const height = readerPageAreaLength(area.height);
    if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) return;
    const prev = this.groupTriggerAnchor;
    if (prev !== undefined && Math.abs(x - prev.x) <= 0.1 && Math.abs(y - prev.y) <= 0.1 &&
      Math.abs(width - prev.width) <= 0.1 && Math.abs(height - prev.height) <= 0.1) return;
    this.groupTriggerAnchor = { x, y, width, height };
  }

  private groupPanelLayoutHint(): LayoutInvariantSurfaceHint | undefined {
    if (!(typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD)) return undefined;
    if (this.groupTriggerAnchor === undefined) return undefined;
    return { placement: 'anchor-overlap', anchor: this.groupTriggerAnchor };
  }

  private host(): SourceOrchestrator | undefined {
    return this.showingTools ? this.presentation.tools(this.identity) : this.presentation.management(this.identity);
  }

  private current(): boolean {
    return this.mounted && this.inputEnabled && this.isInputAllowed?.() !== false && this.host() !== undefined;
  }

  private acceptsAction(): boolean { return this.current() && !this.paneMoving && !this.busy; }

  private snapshot(): SourceManagementSnapshot { return this.showingTools ? this.view.tools : this.view.management; }

  private projectRows(): void {
    if (this.projectingRows) return;
    this.projectingRows = true;
    try {
      const state = this.snapshot(), query = this.query.trim().toLocaleLowerCase();
      const groupIds = new Set(state.catalog?.memberships.filter((row): boolean => row.groupId === this.group)
        .map((row): string => row.sourceId) ?? []);
      const visible = state.sources.filter((row: BookSource): boolean =>
        (query.length === 0 || [row.name, row.baseUrl, row.group ?? ''].some((value: string): boolean => value.toLocaleLowerCase().includes(query))) &&
        (this.statusIndex === 0 || this.statusIndex === 1 && row.enabled || this.statusIndex === 2 && !row.enabled ||
          this.statusIndex === 3 && row.checkState === 'failed' || this.statusIndex === 4 && (row.checkState ?? 'unchecked') === 'unchecked') &&
        (this.typeIndex === 0 || this.typeIndex === 1 && row.category === 'novel' || this.typeIndex === 2 && row.category === 'comic') &&
        (this.addingGroupMembers ? !groupIds.has(row.sourceId) : this.group === '' || this.group === 'ungrouped' &&
          state.catalog?.memberships.some((member): boolean => member.sourceId === row.sourceId && member.groupId.length > 0) !== true ||
          groupIds.has(row.sourceId)));
      const accepted = new Set(visible.map((row: BookSource): string => row.sourceId));
      const nextSelection = this.selection.filter((id: string): boolean => accepted.has(id));
      if (nextSelection.length !== this.selection.length ||
        nextSelection.some((id: string, index: number): boolean => id !== this.selection[index])) {
        this.selection = nextSelection;
      }
      this.visibleCount = visible.length;
      this.rows.replaceRows(visible);
    } finally {
      this.projectingRows = false;
    }
  }

  private open(next: SourcePane): void {
    if (!this.current() || this.busy || this.paneMoving || this.pane === next) return;
    this.more = false;
    this.error = '';
    const previous = this.pane;
    if (next === 'import') {
      this.preImportSourceIds = this.snapshot().sources.map((row: BookSource): string => row.sourceId);
      this.pendingScrollSourceId = '';
    } else if (previous === 'import' && next === 'catalog') {
      const added = this.snapshot().sources.find((row: BookSource): boolean => !this.preImportSourceIds.includes(row.sourceId));
      this.pendingScrollSourceId = added?.sourceId ?? '';
      this.preImportSourceIds = [];
    }
    const popping = next === 'catalog' || previous === 'group-detail' && next === 'groups' ||
      previous === 'review' && next === 'subscriptions';
    const actor = popping ? previous : next;
    if (actor !== 'groups' && actor !== 'group-detail' && actor !== 'import') {
      this.clearPaneTimer();
      this.setPane(next);
      return;
    }
    this.clearPaneTimer();
    const revision = ++this.paneRevision;
    const active = (): boolean => this.mounted && revision === this.paneRevision;
    const finish = (): void => {
      this.clearPaneTimer();
      if (!active() || !this.paneMoving) return;
      this.paneMoving = false;
      this.paneCoverage = 1;
      if (popping) this.setPane(next);
    };
    this.paneMoving = true;
    this.paneCoverage = popping ? 1 : 0;
    if (!popping) this.setPane(next);
    const ui = this.getUIContext();
    this.paneTimer = setTimeout(finish, 700);
    try {
      ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
        if (!active() || !this.paneMoving) return;
        readerBeginTransition({ kind: 'route', action: popping ? 'pop' : 'push', subject: `source-${actor}`,
          scope: `source-${this.identity}`, nodes: [`reader-source-v9-${actor}-motion`], staticMotion: this.reduceMotion });
        const specId = this.reduceMotion ? 'app.motion.reduced.fade' :
          popping ? 'app.navigation.pop' : 'app.navigation.push';
        const duration = motionSpecGet(specId)?.durationMs ?? 0;
        try {
          if (readerTransitionFrameSamplingEnabled() && duration > 0) {
            const animator = ui.createAnimator({
              duration, easing: this.reduceMotion ? 'ease-out' : 'linear', delay: 0, fill: 'forwards',
              direction: 'normal', iterations: 1, begin: 0, end: 1,
            });
            this.paneAnimator = animator;
            animator.onFrame = (fraction: number): void => {
              if (this.paneAnimator === animator && active() && this.paneMoving) {
                const eased = this.reduceMotion ? fraction : readerMotionStandardCurve().interpolate(fraction);
                this.paneCoverage = popping ? 1 - eased : eased;
              }
            };
            animator.onFinish = (): void => {
              if (this.paneAnimator === animator) {
                this.paneAnimator = undefined;
                if (active() && this.paneMoving) {
                  this.paneCoverage = popping ? 0 : 1;
                  finish();
                }
              }
            };
            animator.play();
          } else {
            ui.animateTo(motionAnimateParam(specId, finish), (): void => { this.paneCoverage = popping ? 0 : 1; });
          }
        } catch (_) { finish(); }
      }));
    } catch (_) { finish(); }
  }

  private resetCatalogScroll(): void {
    if (this.mounted && this.pane === 'catalog' && this.visibleCount > 0) {
      try { this.listScroller.scrollEdge(Edge.Top); } catch (_) { /* Scroller may be detaching while rows rebuild. */ }
    }
  }

  private setPane(next: SourcePane): void {
    if (this.addingGroupMembers && next !== 'group-detail') this.editGroupMembers(false);
    if (this.pane === 'review' && next !== 'review') this.reviews = [];
    this.pane = next;
    this.projectRows();
    this.publishBack();
    if (next === 'catalog' && this.pendingScrollSourceId.length > 0) {
      const targetId = this.pendingScrollSourceId;
      this.pendingScrollSourceId = '';
      let targetIndex = -1;
      for (let index = 0; index < this.rows.totalCount(); index++) {
        if (this.rows.getData(index).sourceId === targetId) {
          targetIndex = index;
          break;
        }
      }
      if (targetIndex >= 0) {
        const ui = this.getUIContext();
        ui.postFrameCallback(new ReaderPostLayoutFrame(ui, (): void => {
          if (this.mounted && this.pane === 'catalog' && targetIndex >= 0 && targetIndex < this.rows.totalCount()) {
            try { this.listScroller.scrollToIndex(targetIndex, false, ScrollAlign.END); }
            catch (_) { /* Scroller may detach before frame callback completes. */ }
          }
        }));
      }
    }
    if (next === 'subscriptions') void this.host()?.loadSubscriptions(this.identity);
  }

  private publishBack(): void {
    if (!this.showingTools) {
      this.onBackPreviewBlocked(this.pane !== 'catalog' || this.groupPanel || this.more || this.batch ||
        this.rowActionSource !== undefined || this.pendingDeleteIds.length > 0 || this.checkIds.length > 0 ||
        this.login !== undefined);
    }
  }

  private consumeBack(): boolean {
    if (!this.current()) return false;
    if (this.login !== undefined) { this.closeLogin(); return true; }
    if (this.pendingDeleteIds.length > 0) { this.closeDeleteConfirm(); return true; }
    if (this.rowActionSource !== undefined) { this.rowActionSource = undefined; this.publishBack(); return true; }
    if (this.checkIds.length > 0) {
      if (!this.checkBusy) this.closeCheck();
      return true;
    }
    if (this.groupPanel || this.more) {
      this.groupPanel = false;
      this.more = false;
      this.publishBack();
      return true;
    }
    if (this.busy || this.paneMoving) return true;
    if (this.groupsBackHandler?.() === true) return true;
    if (this.addingGroupMembers) { this.editGroupMembers(false); return true; }
    if (this.pane !== 'catalog') {
      this.open(this.pane === 'review' ? 'subscriptions' : this.pane === 'group-detail' ? 'groups' : 'catalog');
      return true;
    }
    if (this.batch) {
      this.batch = false;
      this.selection = [];
      this.projectRows();
      this.publishBack();
      return true;
    }
    return false;
  }

  private title(): string {
    switch (this.pane) {
      case 'groups': return '分组管理';
      case 'group-detail': return this.group === 'ungrouped' ? '未分组' :
        this.snapshot().catalog?.groups.find((row: SourceGroupRecord): boolean => row.groupId === this.group)?.name ?? '分组书源';
      case 'import': return '导入书源';
      case 'subscriptions': return '书源订阅';
      case 'review': return '订阅差异';
      case 'editor': return '编辑书源';
      default: return this.showingTools ? '书源工具' : '书源管理';
    }
  }

  private async run(action: (host: SourceOrchestrator) => Promise<void>): Promise<void> {
    const host = this.host();
    if (!this.current() || host === undefined || this.busy) return;
    this.busy = true;
    this.error = '';
    try { await action(host); }
    catch (error) { if (this.mounted && this.host() === host) this.error = errorMessageOf(error); }
    finally { if (this.mounted) this.busy = false; }
  }

  private ids(): string[] { return this.selection.slice(); }

  private toggleSelected(id: string): void {
    const next = new Set(this.selection);
    if (next.has(id)) next.delete(id); else next.add(id);
    this.selection = Array.from(next);
  }

  private deleteSources(ids: string[]): void {
    if (!this.current() || ids.length === 0) return;
    this.pendingDeleteIds = ids.slice();
    this.pendingDeleteRevision = this.snapshot().revision;
    this.publishBack();
  }

  private closeDeleteConfirm(): void {
    this.pendingDeleteIds = [];
    this.publishBack();
  }

  private confirmDelete(action: string): void {
    const selected = this.pendingDeleteIds.slice();
    const valid = this.current() && selected.length > 0 && this.pendingDeleteRevision === this.snapshot().revision;
    this.closeDeleteConfirm();
    if (action === 'delete' && valid) {
      void this.run((host): Promise<void> => host.deleteSources(this.identity, selected));
    }
  }

  private openEditor(source: BookSource): void {
    void this.run(async (host): Promise<void> => {
      const draft = await host.loadEditor(this.identity, source.sourceId);
      if (this.host() !== host) return;
      this.focused = source;
      this.editorDraft = draft;
      this.pane = 'editor';
      this.publishBack();
    });
  }

  private loginSource(source: BookSource): void {
    void this.run(async (host): Promise<void> => {
      const login = await host.login(this.identity, source);
      if (login?.mode === 'form') {
        this.login = login;
        this.publishBack();
      } else if (login?.mode === 'webview') {
        await host.openLoginPage(this.identity, source, login.loginUrl ?? source.loginUrl ?? '');
      }
    });
  }

  private closeLogin(): void {
    this.host()?.cancelLogin();
    this.login = undefined;
    this.publishBack();
  }

  private openCheck(ids: string[]): void {
    if (!this.current() || ids.length === 0) return;
    this.checkIds = ids.slice();
    this.checkBusy = false;
    this.publishBack();
  }

  private closeCheck(): void {
    this.checkBusy = false;
    this.checkIds = [];
    this.publishBack();
  }

  private editGroupMembers(adding: boolean): void {
    this.addingGroupMembers = adding;
    this.batch = adding;
    this.selection = [];
    this.projectRows();
  }

  private moveGroupMembers(sourceIds: string[]): void {
    if (!this.current() || this.busy) return;
    this.selection = sourceIds;
    this.open('groups');
  }

  private groupMutation(action: SourceGroupAction, groupId?: string, nameDraft?: string, sourceIds: string[] = this.ids()): void {
    const catalog = this.snapshot().catalog;
    if (catalog === undefined) return;
    const input: SourceGroupMutateParams = { action, expectedRevision: catalog.revision,
      groupId: action === 'rename' || action === 'delete' ? groupId : undefined,
      name: action === 'create' || action === 'rename' ? (nameDraft ?? '').trim() : undefined,
      targetGroupId: action === 'assign' ? groupId : undefined, sourceIds: action === 'assign' ? sourceIds : undefined };
    void this.run(async (host): Promise<void> => {
      if (await host.editGroup(this.identity, input) && this.host() === host && action === 'assign') {
        if (this.addingGroupMembers) this.editGroupMembers(false);
        else this.selection = [];
      }
    });
  }

  private checkSubscriptions(rows: ManagedRuleSubscription[]): void {
    void this.run(async (host): Promise<void> => {
      const reviews: SourceSubscriptionReview[] = [], failed: string[] = [];
      for (const row of rows) {
        if (!this.current() || this.host() !== host) return;
        try { reviews.push(await host.previewSubscription(this.identity, row)); }
        catch (error) { failed.push(`${row.name}：${errorMessageOf(error)}`); }
      }
      if (!this.current() || this.host() !== host) return;
      this.error = failed.join('；');
      if (reviews.length === 0) return;
      this.reviews = reviews;
      this.setPane('review');
    });
  }

  @Builder
  private headerTrailing() {
    if (this.pane === 'catalog') {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Image($r(this.scheme === 'night' ? 'app.media.reader_action_more_theme_night' : 'app.media.reader_action_more'))
          .width(20).height(20).objectFit(ImageFit.Contain)
          .attributeModifier(readerSvgTint(readerAppColor('TOK_INK', this.scheme)))
          .accessibilityLevel('no');
      }
        .id(`${this.focus}:tools:header`)
        .width(44).height(44).borderRadius(22).padding(0)
        .backgroundColor(Color.Transparent)
        .accessibilityText('书源管理更多操作')
        .enabled(!this.busy)
        .onClick((): void => {
          if (this.acceptsAction()) {
            this.groupPanel = false;
            this.more = !this.more;
            this.publishBack();
          }
        });
    }
  }

  @Builder
  private moreMenuItem($$: SourceMoreMenuItemInput) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text($$.label).fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
        .width('100%').textAlign(TextAlign.Start)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_INK', this.scheme));
    }
      .id($$.focusId)
      .width('100%').height(42).padding({ left: 12, right: 12 }).borderRadius(10)
      .backgroundColor(Color.Transparent)
      .onClick((): void => {
        if (this.acceptsAction()) $$.action();
      });
  }

  @Builder
  private moreMenuOverlay() {
    Stack({ alignContent: Alignment.TopEnd }) {
      Column().width('100%').height('100%').backgroundColor(Color.Transparent)
        .onClick((): void => { this.more = false; this.publishBack(); });
      Column({ space: 2 }) {
        this.moreMenuItem({ label: '分组管理', focusId: 'reader-source-v9-open-groups',
          action: (): void => { this.more = false; this.open('groups'); } });
        Row().width('100%').height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_LINE', this.scheme));
        this.moreMenuItem({ label: '书源订阅', focusId: '',
          action: (): void => { this.more = false; this.open('subscriptions'); } });
        Row().width('100%').height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_LINE', this.scheme));
        this.moreMenuItem({ label: '导出全部书源', focusId: '',
          action: (): void => {
            this.more = false;
            this.publishBack();
            void this.run((host): Promise<void> => host.exportSources(this.identity, undefined));
          } });
      }
        .width(196).padding(6).borderRadius(14)
        .margin({ top: this.headerTopSafeInset + 50, right: TOK_SCREEN_INSET })
        .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.scheme) });
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Default);
  }

  private rowMenuActions(source: BookSource): ReaderMenuActionView[] {
    const actions: ReaderMenuActionView[] = [
      new ReaderMenuActionView('check', '检测书源'),
      new ReaderMenuActionView('edit', '编辑规则'),
    ];
    if (source.loginUrl !== undefined) {
      actions.push(new ReaderMenuActionView('login', '登录认证'));
    }
    if (this.pane === 'group-detail') {
      actions.push(new ReaderMenuActionView('moveGroup', this.group === 'ungrouped' ? '归组' : '移到其他分组'));
      if (this.group !== 'ungrouped') {
        actions.push(new ReaderMenuActionView('removeGroup', '移出当前分组'));
      }
    }
    actions.push(new ReaderMenuActionView('delete', '删除书源', true, undefined, '删除书源', '', '', '', 'danger'));
    return actions;
  }

  private performRowAction(id: string): void {
    const source = this.rowActionSource;
    this.rowActionSource = undefined;
    this.publishBack();
    if (source === undefined || !this.acceptsAction()) return;
    if (id === 'check') this.openCheck([source.sourceId]);
    else if (id === 'edit') this.openEditor(source);
    else if (id === 'login') this.loginSource(source);
    else if (id === 'moveGroup') this.moveGroupMembers([source.sourceId]);
    else if (id === 'removeGroup') this.groupMutation('assign', '', undefined, [source.sourceId]);
    else if (id === 'delete') this.deleteSources([source.sourceId]);
  }

  @Builder
  private rowActionSheetBody() {
    if (this.rowActionSource !== undefined) {
      Column({ space: 8 }) {
        Text(this.rowActionSource.name).fontSize(15).lineHeight('20fp').fontWeight(FontWeight.Medium)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_INK', this.scheme)).width('100%').padding({ left: 16, right: 16 });
        ReaderActionMenuSurface({
          variant: 'grouped',
          scheme: this.scheme,
          actions: this.rowMenuActions(this.rowActionSource),
          onAction: (id: string): void => this.performRowAction(id),
        });
      }.width('100%').padding({ bottom: 16 });
    }
  }

  private statusChipId(index: number): string {
    switch (index) {
      case 0: return 'reader-source-status-all';
      case 1: return 'reader-source-status-enabled';
      case 2: return 'reader-source-status-disabled';
      default: return 'reader-source-status-error';
    }
  }

  private statusChipLabel(index: number): string {
    switch (index) {
      case 0: return '全部';
      case 1: return '已启用';
      case 2: return '已停用';
      default: return '异常';
    }
  }

  @Builder
  private catalog() {
    Column({ space: 10 }) {
      Column({ space: 8 }) {
        Row({ space: 8 }) {
          Image($r(this.scheme === 'night' ? 'app.media.search_mag_theme_night' : 'app.media.search_mag'))
            .width(16).height(16).objectFit(ImageFit.Contain).accessibilityLevel('no');
          TextInput({ text: this.query, placeholder: '搜索书源名称、域名' }).id('reader-source-search')
            .layoutWeight(1).height(38).padding({ left: 0, right: 0 })
            .fontSize(13.5)
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
            .backgroundColor(Color.Transparent)
            .onChange((value: string): void => {
              this.query = value;
              this.projectRows();
              this.resetCatalogScroll();
            });
          if (this.query.length > 0) {
            Button({ type: ButtonType.Normal, stateEffect: false }) {
              Image($r(this.scheme === 'night' ? 'app.media.search_clear_theme_night' : 'app.media.search_clear'))
                .width(14).height(14).objectFit(ImageFit.Contain).accessibilityLevel('no');
            }.width(30).height(30).borderRadius(15).padding(0).backgroundColor(Color.Transparent)
              .accessibilityText('清除搜索')
              .onClick((): void => { this.query = ''; this.projectRows(); this.resetCatalogScroll(); });
          }
        }.width('100%').height(40).padding({ left: 12, right: 8 }).borderRadius(20)
          .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .alignItems(VerticalAlign.Center);
        Row({ space: 6 }) {
          ForEach([0, 1, 2, 3], (statusIdx: number): void => {
            Button({ type: ButtonType.Normal, stateEffect: false }) {
              Text(this.statusChipLabel(statusIdx))
                .fontSize(12).lineHeight('16fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontWeight(this.statusIndex === statusIdx ? FontWeight.Medium : FontWeight.Normal)
                .fontColor(readerAppColor(this.statusIndex === statusIdx ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme));
            }
              .id(this.statusChipId(statusIdx))
              .height(28).padding({ left: 12, right: 12 }).borderRadius(999)
              .responseRegion({ x: 0, y: -8, width: '100%', height: 44 })
              .backgroundColor(readerAppColor(this.statusIndex === statusIdx ? 'TOK_PRIMARY_DARK' : 'TOK_SURFACE_FIELD', this.scheme))
              .border({ width: this.statusIndex === statusIdx ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
              .accessibilitySelected(this.statusIndex === statusIdx)
              .onClick((): void => {
                if (!this.acceptsAction()) return;
                this.statusIndex = statusIdx;
                this.projectRows();
                this.resetCatalogScroll();
              });
          }, (statusIdx: number): string => `${statusIdx}:${this.statusIndex}:${this.scheme}`);
        }.width('100%');
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          ReaderInlineSelect({
            value: ['全部类型', '小说', '漫画'][this.typeIndex] ?? '全部类型',
            options: ['全部类型', '小说', '漫画'],
            selectedIndex: this.typeIndex,
            onSelect: (index: number): void => { this.typeIndex = index; this.projectRows(); this.resetCatalogScroll(); } });
          if (this.pane !== 'group-detail') {
            SourceActionButton({
              label: this.group === '' ? '分组' : this.group === 'ungrouped' ? '未分组' :
                (this.snapshot().catalog?.groups.find((r): boolean => r.groupId === this.group)?.name ?? '分组'),
              focusId: 'reader-source-group-trigger',
              scheme: this.scheme,
              busy: this.busy,
              primary: this.group.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { this.more = false; this.groupPanel = !this.groupPanel; this.publishBack(); },
            }).onAreaChange((_old: Area, current: Area): void => { this.recordGroupTriggerAnchor(current); });
          } else if (this.group !== 'ungrouped') {
            SourceActionButton({
              label: this.addingGroupMembers ? '取消添加' : '添加',
              focusId: 'reader-source-v9-group-add',
              scheme: this.scheme,
              busy: this.busy,
              primary: this.addingGroupMembers,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.editGroupMembers(!this.addingGroupMembers),
            });
          }
          if (this.pane !== 'group-detail' && this.group.length > 0) {
            SourceActionButton({
              label: '清除分组筛选',
              scheme: this.scheme,
              busy: this.busy,
              variant: 'subtle',
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { this.group = ''; this.projectRows(); this.resetCatalogScroll(); },
            });
          }
          Text(`共 ${this.visibleCount} 项`).fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }.width('100%');
      }.id('reader-source-filter-block').width('100%');
      if (this.groupPanel) this.groupSelector();
      if (this.visibleCount > 0) {
        List({ space: 8, scroller: this.listScroller }) {
          LazyForEach(this.rows, (source: BookSource): void => {
            ListItem() {
              SourceCatalogRow({
                scheme: this.scheme,
                source,
                batch: this.batch,
                selected: this.selection.includes(source.sourceId),
                busy: this.busy,
                blocked: this.snapshot().original?.blocked === true,
                pane: this.pane,
                group: this.group,
                focusPrefix: this.focus,
                pressEnabled: this.current() && !this.busy,
                scrollCancelSeq: this.scrollCancelSeq,
                acceptsAction: (): boolean => this.acceptsAction(),
                onToggleSelected: (): void => this.toggleSelected(source.sourceId),
                onOpenCheck: (): void => this.openCheck([source.sourceId]),
                onSetEnabled: (value: boolean): void => {
                  void this.run((host): Promise<void> => host.setEnabled(this.identity, [source.sourceId], value));
                },
                onOpenActions: (): void => {
                  this.rowActionSource = source;
                  this.publishBack();
                },
              });
            }
          }, (source: BookSource): string => JSON.stringify([
            source.sourceId,
            source.name,
            source.category,
            source.enabled,
            source.group ?? '',
            source.lastCheckSummary ?? '',
            source.baseUrl,
            source.loginUrl ?? '',
            source.checkState ?? '',
            this.pane,
            this.batch,
            this.group,
            this.selection.includes(source.sourceId),
            this.busy,
            this.scheme,
            this.focus,
            this.snapshot().original?.blocked === true,
          ]));
        }.id('reader-source-content').layoutWeight(1).width('100%')
          .onScrollStart((): void => { this.scrollCancelSeq += 1; });
      } else {
        Column() {
          ReaderPageState({ variant: 'inline', loading: this.snapshot().statusKind === 'loading',
            title: this.snapshot().statusKind === 'error' ? '书源读取失败' : '没有符合条件的书源',
            actionLabel: this.snapshot().statusKind === 'error' ? '重新读取' : '',
            onAction: (): void => { void this.host()?.reload(this.identity); } });
        }.id('reader-source-content').layoutWeight(1).width('100%');
      }
      ReaderBottomActionDock({
        scheme: this.scheme,
        mode: 'floatingActionBar',
        paddingTop: 10,
        paddingBottom: 6,
        paddingLeft: 12,
        paddingRight: 12,
        dockElevated: true,
        content: (): void => { this.catalogFooterContent(); },
      });
    }.width('100%').layoutWeight(1);
  }

  @Builder
  private catalogFooterContent() {
    Column({ space: 8 }) {
      if (this.batch) {
        Row({ space: 8 }) {
          Text(`已选 ${this.selection.length} / ${this.visibleCount}`)
            .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium).fontFeature('"tnum" 1')
            .fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1);
          SourceActionButton({
            label: `全选 ${this.visibleCount}`,
            scheme: this.scheme,
            busy: this.busy,
            visualSize: 'small',
            controlHeight: 32,
            acceptsAction: (): boolean => this.acceptsAction(),
            onAction: (): void => {
              const ids: string[] = [];
              for (let index = 0; index < this.rows.totalCount(); index++) ids.push(this.rows.getData(index).sourceId);
              this.selection = ids;
            },
          });
          SourceActionButton({
            label: '取消',
            scheme: this.scheme,
            busy: this.busy,
            variant: 'subtle',
            visualSize: 'small',
            controlHeight: 32,
            acceptsAction: (): boolean => this.acceptsAction(),
            onAction: (): void => { this.batch = false; this.selection = []; this.projectRows(); this.publishBack(); },
          });
        }.width('100%').alignItems(VerticalAlign.Center);
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          if (this.addingGroupMembers) {
            SourceActionButton({
              label: '添加所选',
              scheme: this.scheme,
              busy: this.busy,
              primary: true,
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.groupMutation('assign', this.group),
            });
          } else if (this.pane === 'group-detail') {
            SourceActionButton({
              label: '归组所选',
              scheme: this.scheme,
              busy: this.busy,
              primary: true,
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.moveGroupMembers(this.ids()),
            });
            if (this.group !== 'ungrouped') {
              SourceActionButton({
                label: '移出所选',
                scheme: this.scheme,
                busy: this.busy,
                actionEnabled: this.selection.length > 0,
                acceptsAction: (): boolean => this.acceptsAction(),
                onAction: (): void => this.groupMutation('assign', ''),
              });
            }
          } else {
            SourceActionButton({
              label: '启用',
              scheme: this.scheme,
              busy: this.busy,
              visualSize: 'small',
              controlHeight: 34,
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { void this.run((host): Promise<void> => host.setEnabled(this.identity, this.ids(), true)); },
            });
            SourceActionButton({
              label: '停用',
              scheme: this.scheme,
              busy: this.busy,
              visualSize: 'small',
              controlHeight: 34,
              variant: 'subtle',
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { void this.run((host): Promise<void> => host.setEnabled(this.identity, this.ids(), false)); },
            });
            SourceActionButton({
              label: '检测',
              scheme: this.scheme,
              busy: this.busy,
              visualSize: 'small',
              controlHeight: 34,
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.openCheck(this.ids()),
            });
            SourceActionButton({
              label: '导出',
              scheme: this.scheme,
              busy: this.busy,
              visualSize: 'small',
              controlHeight: 34,
              variant: 'subtle',
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { void this.run((host): Promise<void> => host.exportSources(this.identity, this.ids())); },
            });
            SourceActionButton({
              label: '删除',
              focusId: 'reader-source-batch-delete',
              scheme: this.scheme,
              busy: this.busy,
              visualSize: 'small',
              controlHeight: 34,
              variant: 'danger',
              actionEnabled: this.selection.length > 0,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.deleteSources(this.ids()),
            });
          }
        }.width('100%');
      } else {
        Row({ space: 10 }) {
          if (!this.addingGroupMembers) {
            SourceActionButton({
              label: this.pane === 'group-detail' && this.group === 'ungrouped' ? '批量归组' : '批量管理',
              focusId: this.pane === 'group-detail' && this.group === 'ungrouped' ? 'reader-source-v9-group-batch-ungrouped' : `${this.focus}:tools:footer`,
              scheme: this.scheme,
              busy: this.busy,
              layout: 'equal',
              controlHeight: 40,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { this.batch = true; this.selection = []; this.projectRows(); this.publishBack(); },
            });
          }
          SourceActionButton({
            label: '导入书源',
            focusId: `${this.focus}:import:footer`,
            scheme: this.scheme,
            busy: this.busy,
            primary: true,
            layout: 'equal',
            controlHeight: 40,
            acceptsAction: (): boolean => this.acceptsAction(),
            onAction: (): void => this.open('import'),
          });
        }.width('100%');
      }
    }.id('reader-source-footer').width('100%');
  }

  @Builder
  private groupSelector() {
    Column({ space: 6 }) {
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
        SourceActionButton({
          label: '管理分组',
          focusId: 'reader-source-v9-manage-groups',
          scheme: this.scheme,
          busy: this.busy,
          acceptsAction: (): boolean => this.acceptsAction(),
          onAction: (): void => { this.groupPanel = false; this.open('groups'); },
        });
        SourceActionButton({
          label: '关闭',
          focusId: 'reader-source-group-close',
          scheme: this.scheme,
          busy: this.busy,
          acceptsAction: (): boolean => this.acceptsAction(),
          onAction: (): void => { this.groupPanel = false; this.publishBack(); },
        });
      }.width('100%');
      TextInput({ text: this.groupQuery, placeholder: '搜索分组' }).id('reader-source-group-search')
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .onChange((value: string): void => { this.groupQuery = value; });
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
        SourceActionButton({
          label: '全部分组',
          scheme: this.scheme,
          busy: this.busy,
          acceptsAction: (): boolean => this.acceptsAction(),
          onAction: (): void => { this.group = ''; this.groupPanel = false; this.projectRows(); this.resetCatalogScroll(); this.publishBack(); },
        });
        SourceActionButton({
          label: '未分组',
          scheme: this.scheme,
          busy: this.busy,
          acceptsAction: (): boolean => this.acceptsAction(),
          onAction: (): void => { this.group = 'ungrouped'; this.groupPanel = false; this.projectRows(); this.resetCatalogScroll(); this.publishBack(); },
        });
        ForEach(this.snapshot().catalog?.groups.filter((row: SourceGroupRecord): boolean => row.name.toLowerCase().includes(this.groupQuery.toLowerCase())) ?? [],
          (row: SourceGroupRecord): void => {
            SourceActionButton({
              label: row.name,
              scheme: this.scheme,
              busy: this.busy,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => { this.group = row.groupId; this.groupPanel = false; this.projectRows(); this.resetCatalogScroll(); this.publishBack(); },
            });
          }, (row: SourceGroupRecord): string => `${row.groupId}:${row.name}:${this.group === row.groupId}:${this.busy}:${this.scheme}`);
      }.width('100%');
    }.id('reader-source-group-panel').width('100%').padding(10).borderRadius(12)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .customProperty(READER_LAYOUT_SURFACE_HINT, this.groupPanelLayoutHint());
  }

  @Builder
  private details() {
    Scroll() {
      Column({ space: 10 }) {
        if (this.pane === 'groups') {
          SourceGroupsPane({
            scheme: this.scheme,
            busy: this.busy,
            catalog: this.snapshot().catalog,
            totalSourceCount: this.snapshot().sources.length,
            selectionCount: this.selection.length,
            acceptsAction: (): boolean => this.acceptsAction(),
            onRegisterBack: (handler: (() => boolean) | undefined): void => { this.groupsBackHandler = handler; },
            onMutateGroup: (action: SourceGroupAction, groupId?: string, nameDraft?: string): void =>
              this.groupMutation(action, groupId, nameDraft),
            onOpenGroupDetail: (groupId: string): void => {
              this.group = groupId;
              this.projectRows();
              this.open('group-detail');
            },
          });
        } else if (this.pane === 'import') {
          SourceImportPane({
            scheme: this.scheme,
            busy: this.busy,
            catalog: this.snapshot().catalog,
            identity: this.identity,
            focusPrefix: this.focus,
            host: (): SourceOrchestrator | undefined => this.host(),
            isCurrent: (): boolean => this.current(),
            acceptsAction: (): boolean => this.acceptsAction(),
            runTask: (action: (host: SourceOrchestrator) => Promise<void>): Promise<void> => this.run(action),
            captureImportSearchAction: this.captureImportSearchAction,
            offerSearchAction: (action: (() => void) | undefined): void => this.presentation.offerSearchAction(this.identity, action),
            onError: (message: string): void => { this.error = message; },
            onReturnToCatalog: (): void => this.open('catalog'),
          });
        } else if (this.pane === 'subscriptions') {
          SourceSubscriptionsPane({
            scheme: this.scheme,
            busy: this.busy,
            blocked: this.snapshot().original?.blocked === true,
            subscriptions: this.snapshot().subscriptions,
            identity: this.identity,
            focusPrefix: this.focus,
            host: (): SourceOrchestrator | undefined => this.host(),
            acceptsAction: (): boolean => this.acceptsAction(),
            runTask: (action: (host: SourceOrchestrator) => Promise<void>): Promise<void> => this.run(action),
            onCheckSubscriptions: (rows: ManagedRuleSubscription[]): void => this.checkSubscriptions(rows),
          });
        } else if (this.pane === 'review' && this.reviews.length > 0) {
          SourceSubscriptionReviewPane({
            scheme: this.scheme,
            busy: this.busy,
            identity: this.identity,
            reviews: this.reviews,
            host: (): SourceOrchestrator | undefined => this.host(),
            isCurrent: (): boolean => this.current(),
            acceptsAction: (): boolean => this.acceptsAction(),
            runTask: (action: (host: SourceOrchestrator) => Promise<void>): Promise<void> => this.run(action),
            onUpdateReviews: (next: SourceSubscriptionReview[]): void => {
              this.reviews = next;
              if (next.length === 0) this.setPane('subscriptions');
            },
          });
        } else if (this.pane === 'editor' && this.focused !== undefined) {
          SourceEditorPane({
            scheme: this.scheme,
            busy: this.busy,
            sourceId: this.focused.sourceId,
            initialDraft: this.editorDraft,
            acceptsAction: (): boolean => this.acceptsAction(),
            onSave: (sourceId: string, draft: string): void => {
              void this.run(async (host): Promise<void> => {
                if (await host.saveEditor(this.identity, sourceId, draft) && this.host() === host) {
                  this.setPane('catalog');
                }
              });
            },
          });
        }
      }.width('100%').padding({ bottom: 16 });
    }.id(this.pane === 'groups' ? 'reader-source-v9-groups' : this.pane === 'import' ? 'reader-source-v9-import' : undefined)
      .align(Alignment.TopStart).width('100%').layoutWeight(1);
  }

  @Builder
  private deleteConfirmBody() {
    Text(`确定删除所选 ${this.pendingDeleteIds.length} 个书源及其登录会话？`)
      .fontColor(readerAppColor('TOK_INK', this.scheme));
  }

  @Builder
  private deleteConfirmDialog($$: SourceDialogBounds) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: $$.width,
      title: '删除书源',
      nativeId: 'reader-source-delete-dialog',
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('delete', '删除', 'danger', true, false),
      ],
      onAction: (action: string): void => this.confirmDelete(action),
      body: (): void => { this.deleteConfirmBody(); },
    });
  }

  @Builder
  private checkDialog($$: SourceDialogBounds) {
    SourceCheckDialog({
      containerWidthVp: $$.width,
      containerHeightVp: $$.height,
      scheme: this.scheme,
      busy: this.busy,
      identity: this.identity,
      checkIds: this.checkIds,
      sources: this.snapshot().sources,
      errorMessage: this.error,
      host: (): SourceOrchestrator | undefined => this.host(),
      isCurrent: (): boolean => this.current(),
      acceptsAction: (): boolean => this.acceptsAction(),
      onError: (message: string): void => { this.error = message; },
      onCheckingChange: (checking: boolean): void => { this.checkBusy = checking; },
      onClose: (): void => this.closeCheck(),
    });
  }

  @Builder
  private loginDialog($$: SourceDialogBounds) {
    SourceLoginOverlay({
      state: this.login!,
      containerWidthVp: $$.width,
      reduceMotion: this.reduceMotion,
      inputEnabled: this.current() && !this.busy,
      errorMessage: this.error,
      onCancel: (): void => this.closeLogin(),
      onValueChange: (name: string, value: string): void => {
        const snapshot = this.login, host = this.host();
        if (this.current() && snapshot !== undefined && host !== undefined) this.login = host.loginValue(snapshot, name, value);
      },
      onSubmit: (action?: string, hasCountdown?: boolean): void => {
        void this.run(async (host): Promise<void> => {
          const snapshot = this.login;
          if (snapshot === undefined) return;
          const result = await host.submitLogin(this.identity, snapshot, action);
          if (result === undefined || this.host() !== host || hasCountdown) return;
          const isFinalSubmit = action === undefined ||
            result.updatedLoginHeader !== undefined || result.updatedLoginInfo !== undefined;
          if (isFinalSubmit) this.closeLogin();
        });
      },
    });
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Column({ space: 10 }) {
        PageBackBar({ title: this.title(), showBack: !this.embeddedWide || this.pane !== 'catalog',
          backFocusId: 'reader-source-back', balancedCenteredSlots: true, floating: true, centered: true,
          trailingWidthVp: 44,
          onBack: (): void => { if (this.current() && !this.consumeBack()) this.onBack(); },
          trailing: (): void => { this.headerTrailing(); } });
        if (this.snapshot().original?.blocked === true) {
          ReaderPageState({ variant: 'inline', title: '核对上次操作', message: this.snapshot().original?.message ?? '',
            actionLabel: '核对结果', secondaryActionLabel: this.snapshot().original?.canRetryOriginal === true ? '继续原操作' : '',
            actionEnabled: !this.busy, secondaryActionEnabled: !this.busy,
            onAction: (): void => { void this.run((host): Promise<void> => host.loadOriginal(this.identity, false)); },
            onSecondaryAction: (): void => { void this.run((host): Promise<void> => host.loadOriginal(this.identity, true)); } });
        } else if (this.error.length > 0 || this.snapshot().statusMessage.length > 0) {
          ReaderPageState({ variant: 'inline', message: this.error || this.snapshot().statusMessage, padded: false,
            actionLabel: this.view.searchActionLabel, actionGeneration: this.view.searchActionRevision,
            onAction: (revision: number): void => this.presentation.runSearchAction(this.identity, revision) });
        } else if (this.view.searchActionLabel.length > 0) {
          SourceActionButton({
            label: this.view.searchActionLabel,
            scheme: this.scheme,
            busy: this.busy,
            acceptsAction: (): boolean => this.acceptsAction(),
            onAction: (): void => this.presentation.runSearchAction(this.identity, this.view.searchActionRevision),
          });
        }
        if (this.pane === 'catalog') this.catalog();
        else if (this.pane === 'group-detail') {
          Column() {
            Column() { this.catalog(); }.id('reader-source-v9-groups').width('100%').layoutWeight(1);
          }.id('reader-source-v9-group-detail-motion').width('100%').layoutWeight(1)
            .translate({ x: this.reduceMotion ? 0 : (1 - this.paneCoverage) * ReaderWindowCoordinator.metrics().windowRect.width })
            .opacity(this.reduceMotion ? this.paneCoverage : 1)
            .hitTestBehavior(this.paneMoving ? HitTestMode.None : HitTestMode.Default);
        } else {
          Column() {
            this.details();
          }.id(`reader-source-v9-${this.pane}-motion`).width('100%').layoutWeight(1)
            .translate({ x: this.reduceMotion ? 0 : (1 - this.paneCoverage) * ReaderWindowCoordinator.metrics().windowRect.width })
            .opacity(this.reduceMotion ? this.paneCoverage : 1)
            .hitTestBehavior(this.paneMoving ? HitTestMode.None : HitTestMode.Default);
        }
      }.width('100%').height('100%').constraintSize({ maxWidth: this.expandedLayout ? TOK_CONTENT_MAX_W_TABLET : 640 })
        .padding({ left: TOK_SCREEN_INSET, right: TOK_SCREEN_INSET, top: this.headerTopSafeInset, bottom: readerInteractiveSafeBottom(ReaderWindowCoordinator.metrics()) })
        .accessibilityLevel(this.pendingDeleteIds.length > 0 || this.checkIds.length > 0 || this.login !== undefined ? 'no-hide-descendants' : 'auto')
        .hitTestBehavior(!this.inputEnabled || this.pendingDeleteIds.length > 0 || this.checkIds.length > 0 || this.login !== undefined ? HitTestMode.None : HitTestMode.Default);
      if (this.more && this.pane === 'catalog') {
        this.moreMenuOverlay();
      }
      ReaderBottomSheet({
        visible: this.rowActionSource !== undefined && this.current(),
        specId: 'download-sheet',
        nativeId: 'reader-source-row-actions',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        surfaceWidth: Math.min(460, ReaderWindowCoordinator.metrics().windowRect.width || 390),
        drainPendingClose: true,
        hostTransientToast: true,
        content: (): void => { this.rowActionSheetBody(); },
        onRequestClose: (): void => { this.rowActionSource = undefined; this.publishBack(); },
      });
      if (this.pendingDeleteIds.length > 0) {
        ReaderDialogHost({
          transitionSubject: 'source-delete',
          overlayChromeToken: `source-delete:${this.identity}`,
          overlayChromeOwner: 'source-journey',
          onDismiss: (): void => this.closeDeleteConfirm(),
          content: (width: number, height: number): void => {
            this.deleteConfirmDialog({ width, height });
          },
        });
      }
      if (this.checkIds.length > 0) {
        ReaderDialogHost({ transitionSubject: 'source-check', dismissible: !this.checkBusy,
          overlayChromeToken: `source-check:${this.identity}`, overlayChromeOwner: 'source-journey',
          onDismiss: (): void => { if (!this.checkBusy) this.closeCheck(); },
          content: (width: number, height: number): void => {
            this.checkDialog({ width, height });
          } });
      }
      if (this.login !== undefined) {
        ReaderDialogHost({
          transitionSubject: 'source-login',
          dismissible: !this.busy,
          overlayChromeToken: `source-login:${this.identity}`,
          overlayChromeOwner: 'source-journey',
          onDismiss: (): void => this.closeLogin(),
          content: (width: number, height: number): void => {
            this.loginDialog({ width, height });
          },
        });
      }
    }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_PAPER', this.scheme));
  }
}

@Component
struct SourceLoginButtonField {
  @Prop field: SourceLoginField;
  @Prop appThemeScheme: string = 'day';
  @Prop inputEnabled: boolean = true;
  @Prop submitting: boolean = false;
  @Link countdowns: Record<string, number>;
  onTrigger: (field: SourceLoginField) => void = (): void => {};

  private remaining(): number {
    return this.countdowns[this.field.name] ?? 0;
  }

  build() {
    ReaderButton({
      label: this.remaining() > 0 ? `${this.field.label ?? this.field.name} (${this.remaining()}s)` : (this.field.label ?? this.field.name),
      variant: 'tonal',
      layout: 'full',
      scheme: this.appThemeScheme,
      actionEnabled: this.inputEnabled && !this.submitting && this.remaining() <= 0,
      onAction: (): void => {
        if (this.remaining() <= 0) this.onTrigger(this.field);
      },
    });
  }
}

@Component
struct SourceLoginFieldRow {
  @Prop field: SourceLoginField;
  @Prop value: string = '';
  @Prop appThemeScheme: string = 'day';
  @Prop inputEnabled: boolean = true;
  @Prop submitting: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop sourceId: string = '';
  @Prop generation: number = 0;
  @Link countdowns: Record<string, number>;
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onTriggerButton: (field: SourceLoginField) => void = (_field: SourceLoginField): void => {};

  private boolValue(): boolean {
    return ['true', '1', 'yes', 'on'].includes(this.value.toLowerCase());
  }

  private options(): string[] {
    return this.field.options ?? [];
  }

  private selectedIndex(): number {
    const options = this.options();
    return Math.max(0, options.indexOf(this.value));
  }

  build() {
    if (this.field.type === 'text' || this.field.type === 'password') {
      Column() {
        Text(this.field.label ?? this.field.name).fontSize(14).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).width('100%');
        TextInput({ text: this.value, placeholder: this.field.hint ?? '' })
          .type(this.field.type === 'password' ? InputType.Password : InputType.Normal)
          .enabled(!this.submitting)
          .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None)
          .width('100%')
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .placeholderColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
          .backgroundColor(readerAppColor('app.sourceUi.field', this.appThemeScheme))
          .onChange((value: string): void => {
            if (this.inputEnabled) {
              this.onValueChange(this.field.name, value);
            }
          });
      }.width('100%').margin({ bottom: 10 });
    } else if (this.field.type === 'toggle') {
      Row() {
        Text(this.field.label ?? this.field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderToggle({ value: this.boolValue(), actionEnabled: this.inputEnabled && !this.submitting,
          inputIdentity: `${this.sourceId}:${this.generation}:${this.field.name}`, accessibilityLabel: this.field.label ?? this.field.name,
          onToggle: (value: boolean): void => this.onValueChange(this.field.name, value ? 'true' : 'false') });
      }.width('100%').margin({ bottom: 10 });
    } else if (this.field.type === 'select' && this.options().length > 0) {
      Row() {
        Text(this.field.label ?? this.field.name).layoutWeight(1).fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        ReaderInlineSelect({ value: this.options()[this.selectedIndex()] ?? this.options()[0],
          options: this.options(), selectedIndex: this.selectedIndex(),
          reduceMotion: this.reduceMotion, actionEnabled: this.inputEnabled && !this.submitting,
          onSelect: (_index: number, value: string): void => this.onValueChange(this.field.name, value) });
      }.width('100%').margin({ bottom: 10 });
    } else if (this.field.type === 'button') {
      SourceLoginButtonField({
        field: this.field,
        appThemeScheme: this.appThemeScheme,
        inputEnabled: this.inputEnabled,
        submitting: this.submitting,
        countdowns: $countdowns,
        onTrigger: (target: SourceLoginField): void => this.onTriggerButton(target),
      });
    } else {
      // Auxiliary/unknown field types remain visible as a harmless label.
      Text(this.field.label ?? this.field.name).fontSize(13).fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).width('100%');
    }
  }
}

@Component
struct SourceLoginOverlay {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop @Watch('onStateChanged') state: SourceLoginFormState;
  @Prop containerWidthVp: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop errorMessage: string = '';
  onValueChange: (name: string, value: string) => void = (_name: string, _value: string): void => {};
  onSubmit: (action?: string, hasCountdown?: boolean) => void = (_action?: string, _hasCountdown?: boolean): void => {};
  onCancel: () => void = (): void => {};
  @State private countdowns: Record<string, number> = {};
  private countdownTimers: Map<string, number> = new Map<string, number>();
  private lastGeneration: number = -1;

  aboutToAppear(): void { this.lastGeneration = this.state.generation; }
  aboutToDisappear(): void { this.clearCountdowns(); }

  private onStateChanged(): void {
    if (this.state.generation !== this.lastGeneration) {
      this.lastGeneration = this.state.generation;
      this.clearCountdowns();
    }
  }

  private clearCountdowns(): void {
    this.countdownTimers.forEach((timerId: number): void => { clearInterval(timerId); });
    this.countdownTimers.clear();
    this.countdowns = {};
  }

  private startCountdown(name: string, seconds: number): void {
    const total = Math.floor(seconds);
    if (!Number.isFinite(total) || total <= 0) return;
    const prev = this.countdownTimers.get(name);
    if (prev !== undefined) clearInterval(prev);
    const next: Record<string, number> = {};
    for (const key of Object.keys(this.countdowns)) next[key] = this.countdowns[key];
    next[name] = total;
    this.countdowns = next;
    const generation = this.state.generation;
    const timer = setInterval((): void => {
      if (generation !== this.state.generation) {
        clearInterval(timer);
        if (this.countdownTimers.get(name) === timer) this.countdownTimers.delete(name);
        return;
      }
      const current = this.countdowns[name] ?? 0;
      const updated: Record<string, number> = {};
      for (const key of Object.keys(this.countdowns)) {
        if (key !== name) updated[key] = this.countdowns[key];
      }
      if (current <= 1) {
        clearInterval(timer);
        this.countdownTimers.delete(name);
      } else {
        updated[name] = current - 1;
      }
      this.countdowns = updated;
    }, 1000);
    this.countdownTimers.set(name, timer);
  }

  private value(field: SourceLoginField): string {
    return this.state.values[field.name] ?? field.default ?? '';
  }

  build() {
    Column() {
      Row() {
        Text('登录书源').fontSize(18).fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).layoutWeight(1);
        Button('取消', { type: ButtonType.Normal, stateEffect: false })
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .onClick((): void => this.onCancel());
      }.width('100%').margin({ bottom: 14 });
      if (this.errorMessage.trim().length > 0) {
        Text(this.errorMessage).fontSize(13).fontColor(readerAppColor('TOK_DANGER', this.appThemeScheme))
          .width('100%').margin({ bottom: 10 });
      }
      Scroll() {
        Column() {
          ForEach(this.state.fields, (field: SourceLoginField): void => {
            SourceLoginFieldRow({
              field,
              value: this.value(field),
              appThemeScheme: this.appThemeScheme,
              inputEnabled: this.inputEnabled,
              submitting: this.state.submitting,
              reduceMotion: this.reduceMotion,
              sourceId: this.state.sourceId,
              generation: this.state.generation,
              countdowns: $countdowns,
              onValueChange: (name: string, value: string): void => this.onValueChange(name, value),
              onTriggerButton: (target: SourceLoginField): void => {
                const hasCountdown = target.countdown !== undefined && target.countdown > 0;
                if (hasCountdown) {
                  this.startCountdown(target.name, target.countdown!);
                }
                this.onSubmit(target.action, hasCountdown);
              },
            });
          }, (field: SourceLoginField): string => `${field.name}:${field.type}`);
        }.width('100%');
      }.width('100%').constraintSize({ maxHeight: '70%' }).scrollBar(BarState.Auto);
      if (!this.state.fields.some((field: SourceLoginField): boolean => field.type === 'button')) {
        ReaderButton({ label: '提交', variant: 'tonal', layout: 'full', scheme: this.appThemeScheme,
          actionEnabled: this.inputEnabled && !this.state.submitting,
          onAction: (): void => this.onSubmit(undefined, false) });
      }
    }.width(this.containerWidthVp > 0 ? Math.min(460, Math.max(240, this.containerWidthVp * 0.92)) : '92%')
      .constraintSize({ maxWidth: 460 })
      .padding(18)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: 1, color: readerAppColor('TOK_LINE_STRONG', this.appThemeScheme) })
      .borderRadius(14);
  }
}
