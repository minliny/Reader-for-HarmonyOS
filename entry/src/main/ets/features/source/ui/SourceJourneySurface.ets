import type { AnimatorResult } from '@ohos.animator';
import { LengthMetrics } from '@kit.ArkUI';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_SURFACE_HINT } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantRect, LayoutInvariantSurfaceHint } from '../../../ui/layout/LayoutInvariantTypes';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerTopFadeProgress } from '../../../ui/layout/ReaderScrollLayout';
import { readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonLayout, ReaderButtonSize, ReaderButtonVariant } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { readerInteractiveSafeBottom, readerStableInteractiveSafeBottom,
  readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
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
  SourceImportCandidate, SourceImportGroupStrategy, SourceGroupedImportOutcome } from '../../../common/SourceContracts';
import type { SourceLoginFormState } from '../../../common/SourceLoginSession';
import type { ManagedRuleSubscription, RuleSourceChange, RuleSourceChangeKind, RuleSubscriptionDraft } from '../../../common/RulesManagementContracts';
import { SourceOrchestrator, type SourceV9CheckOptions, type SourceSubscriptionReview,
  type SourceManagementSnapshot } from '../application/SourceOrchestrator';
import { EMPTY_SOURCE_JOURNEY, SourceJourneyPresentation, type SourceJourneySnapshot } from '../presentation/SourceJourneyPresentation';

import { projectSourceCatalog, sourceCatalogKey, sourceCatalogChanged, sourceVisibleSelection, sourceFooterEnabled,
  sourceCatalogLayout, type SourceCatalogLayout, sourceGroupAvailable, sourceDeleteCurrent, type SourceDeleteRequest,
  sourceGroupRows, sourceGroupKey, sourceGroupChanged, type SourceGroupListRow,
  type SourceCatalogRowData, type SourceCatalogProjection, type SourceFooterAction, type SourceFooterState } from '../application/SourceCatalogPolicy';
import { SourceCheckReportsView } from './SourceCheckReportsView';
import { SourceLoginOverlay } from './SourceLoginOverlay';
import { SourceJourneyPageChrome, type SourceJourneyMenuAction } from './SourceJourneyPageChrome';

type SourcePane = 'catalog' | 'groups' | 'group-detail' | 'import' | 'subscriptions' | 'review' | 'editor';
let sourceFocusGeneration: number = 0;

interface SourceRecoveryRef { identity: string; pane: SourcePane; operationId: string; }

interface SourceRecoveryAttempt { operationId: string; retry: boolean; }

@Component
struct SourceSelectionMark {
  @Prop selected: boolean = false;
  @Prop scheme: string = 'day';
  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.selected) {
        ReaderSymbolIcon({ symbol: readerUiSymbol('check'), iconSize: 12,
          iconColor: readerAppColor('TOK_ON_PRIMARY', this.scheme) });
      }
    }.width(20).height(20).borderRadius(10).flexShrink(0)
      .backgroundColor(readerAppColor(this.selected ? 'TOK_PRIMARY_DARK' : 'app.surface.transparent', this.scheme))
      .border({ width: this.selected ? 0 : 1.5, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
      .accessibilityLevel('no');
  }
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
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @Prop scheme: string = 'day';
  @Prop source: BookSource;
  @Prop batch: boolean = false;
  @Prop selected: boolean = false;
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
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
        SourceSelectionMark({ selected: this.selected, scheme: this.scheme });
      }
      Stack({ alignContent: Alignment.Center }) {
        Text(this.source.category === 'comic' ? '漫' : '文')
          .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor(this.source.category === 'comic' ? 'TOK_ACCENT' : 'TOK_PRIMARY_DARK', this.scheme));
      }
        .width(34).constraintSize({ minHeight: readerScaledControlHeight(34, 18, this.fontScale) }).borderRadius(9).flexShrink(0)
        .backgroundColor(readerAppColor(this.source.category === 'comic' ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme))
        .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) })
        .accessibilityLevel('no');
      Column({ space: 2 }) {
        Text(this.source.name).fontSize(14.5).lineHeight('19fp').fontWeight(FontWeight.Medium)
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_INK', this.scheme));
        Text(this.subtitleText()).fontSize(11.5).lineHeight('15fp')
          .maxLines(this.fontScale >= 1.6 ? 2 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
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
          ReaderSymbolIcon({
            symbol: readerUiSymbol('check'), iconSize: 15,
            iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
          });
        }
          .width(32).height(32).borderRadius(16).padding(0)
          .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
          .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
          .enabled(!this.busy).opacity(this.busy ? 0.45 : 1)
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
          .width('100%').constraintSize({ minHeight: 58 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
          .backgroundColor(Color.Transparent).borderRadius(14)
          .accessibilityRole(AccessibilityRoleType.CHECKBOX).accessibilityChecked(this.selected)
          .accessibilityText(this.source.name)
          .enabled(!this.busy)
          .onClick((): void => {
            if (!this.busy && this.acceptsAction()) this.onToggleSelected();
          });
      } else {
        Column() {
          this.rowContent();
        }.width('100%').constraintSize({ minHeight: 58 }).padding({ left: 12, right: 12, top: 8, bottom: 8 }).justifyContent(FlexAlign.Center);
      }
    }
      .width('100%').constraintSize({ minHeight: 58 }).justifyContent(FlexAlign.Center).borderRadius(14)
      .backgroundColor(readerAppColor(this.rowPressed || (this.batch && this.selected) ? 'app.sourceUi.selected' : 'TOK_CARD_BG', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor(this.batch && this.selected ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.scheme) })
      .onTouch((event: TouchEvent): void => {
        this.rowPress.observe(event, this.source.sourceId, this.pressEnabled);
      });
  }
}

@Component
struct SourceGroupsPane {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop @Watch('syncGroups') catalog: SourceGroupCatalogData | undefined = undefined;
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
    this.syncGroups();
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

  private confirmDeleteGroup(group: SourceGroupListRow): void {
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

  private readonly groups = new ReaderArrayDataSource<SourceGroupListRow>();

  private syncGroups(): void {
    this.groups.syncRows(sourceGroupRows(this.catalog), sourceGroupKey, sourceGroupChanged);
  }

  private ungroupedCount(): number {
    const assigned = new Set((this.catalog?.memberships ?? []).filter((row): boolean => row.groupId.length > 0)
      .map((row): string => row.sourceId));
    return Math.max(0, this.totalSourceCount - assigned.size);
  }

  build() {
    List({ space: 10, scroller: this.scroller }) {
      ListItem() {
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
              .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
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
              Text(this.catalog === undefined ? '分组目录不可用' : `共 ${this.ungroupedCount()} 项`).fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.layoutWeight(1).alignItems(HorizontalAlign.Start);
            SourceActionButton({
              label: '查看未分组',
              focusId: 'reader-source-v9-group-row-ungrouped',
              actionEnabled: this.catalog !== undefined,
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
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
      LazyForEach(this.groups, (group: SourceGroupListRow): void => {
        ListItem() {
          Column({ space: 8 }) {
            Row({ space: 8 }) {
              Text(group.name).fontSize(15).lineHeight('20fp').fontWeight(FontWeight.Medium)
                .layoutWeight(1).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor('TOK_INK', this.scheme));
              Text(`共 ${group.count} 项`)
                .fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
                .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                .height(readerScaledControlHeight(19, 15, this.fontScale)).borderRadius(readerScaledControlHeight(19, 15, this.fontScale) / 2)
                .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
                .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme));
            }.width('100%').alignItems(VerticalAlign.Center);
            Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
              SourceActionButton({ label: '查看', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
                acceptsAction: this.acceptsAction, onAction: (): void => this.onOpenGroupDetail(group.groupId) });
              SourceActionButton({ label: '重命名', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
                variant: 'subtle', acceptsAction: this.acceptsAction,
                onAction: (): void => { this.editingGroup = group.groupId; this.groupDraft = group.name; this.scroller.scrollEdge(Edge.Top); } });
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
        }
      }, (group: SourceGroupListRow): string => this.groups.renderKey(group));
      if (this.selectionCount > 0) {
        ListItem() {
          Column({ space: 10 }) {
            SourceActionButton({
              label: '移到未分组',
              scheme: this.scheme,
              busy: this.busy,
              actionEnabled: this.selectionCount > 0,
              acceptsAction: this.acceptsAction,
              onAction: (): void => this.onMutateGroup('assign', ''),
            });
          }.width('100%').alignItems(HorizontalAlign.Start);
        }
      }
    }.width('100%').height('100%').contentEndOffset(16)
      .onDidScroll((): void => this.onDetailScroll());
  }
}

interface ImportListRow {
  generation: number;
  index: number;
  sourceId: string;
  name: string;
  supported: boolean;
  included: boolean;
}

@Component
struct SourceImportPane {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  @Prop creating: boolean = false;
  private readonly candidateRows = new ReaderArrayDataSource<ImportListRow>();
  private readonly groups = new ReaderArrayDataSource<SourceGroupListRow>();
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop @Watch('syncGroups') catalog: SourceGroupCatalogData | undefined = undefined;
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
  @State @Watch('syncCandidates') private includedRows: number[] = [];
  @State private importStrategy: number = 0;
  @State @Watch('syncGroups') private importGroup: string = '';
  @State private groupDraft: string = '';
  @State private importResult: SourceGroupedImportOutcome | undefined = undefined;
  @State private checking: boolean = false;
  @State private checkStage: string = '';
  @State private reports: SourceCheckOutcome[] = [];
  private previewGeneration: number = 0;
  private importedUrl: string = '';
  private checkGeneration: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    if (this.creating) {
      this.importMode = 2;
      this.draft = '{\n  "bookSourceName": "",\n  "bookSourceUrl": "",\n  "bookSourceType": 0,\n  "searchUrl": ""\n}';
    }
    this.syncGroups();
  }

  private syncGroups(): void {
    this.groups.syncRows(sourceGroupRows(this.catalog, this.importGroup), sourceGroupKey, sourceGroupChanged);
  }

  private syncCandidates(): void {
    const selected = new Set(this.includedRows);
    const rows = this.candidates.map((row: SourceImportCandidate): ImportListRow => ({
      generation: this.previewGeneration, index: row.index, sourceId: row.sourceId, name: row.name,
      supported: row.supported, included: selected.has(row.index),
    }));
    this.candidateRows.syncRows(rows, (row: ImportListRow): string => `candidate:${row.index}:${row.sourceId}`,
      (a: ImportListRow, b: ImportListRow): boolean => a.generation !== b.generation ||
        a.name !== b.name || a.included !== b.included || a.supported !== b.supported);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    ++this.checkGeneration;
    this.checking = false;
  }

  private async previewImport(orchestrator: SourceOrchestrator): Promise<void> {
    const provider = this.importMode === 1 ? this.url.trim() : '';
    const text = this.importMode === 2 ? this.draft : await orchestrator.fetchDocument(this.identity, provider);
    if (text === undefined || orchestrator !== this.host()) return;
    this.candidates = orchestrator.sourceDocument(text, this.creating);
    ++this.previewGeneration;
    this.importedUrl = provider;
    this.includedRows = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported)
      .map((row: SourceImportCandidate): number => row.index);
  }

  private async finishImport(orchestrator: SourceOrchestrator): Promise<void> {
    if (this.catalog === undefined) throw new Error('请先读取分组目录');
    const strategy: SourceImportGroupStrategy = this.importStrategy === 0 ? 'preserve' : this.importStrategy === 1 ? 'fill' : 'all';
    const selected = new Set(this.includedRows);
    const rows = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported && selected.has(row.index));
    const search = this.captureImportSearchAction?.();
    const result = await orchestrator.saveImport(this.identity, rows, this.catalog.revision, strategy,
      strategy === 'preserve' ? undefined : { groupId: this.importGroup.length > 0 ? this.importGroup : undefined,
        groupName: this.importGroup.length === 0 ? this.groupDraft.trim() : undefined }, this.creating);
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
    const included = new Set(this.includedRows);
    const selected = this.candidates.filter((candidate: SourceImportCandidate): boolean =>
      candidate.supported && included.has(candidate.index));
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
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
      ForEach([1, 2, 3], (stepNum: number): void => {
        Row({ space: 4 }) {
          Text(`${stepNum}`).fontSize(11).lineHeight('15fp').fontWeight(FontWeight.Medium)
            .constraintSize({ minWidth: 18, minHeight: 18 }).borderRadius(9).textAlign(TextAlign.Center)
            .fontColor(readerAppColor(this.importStep() >= stepNum ? 'TOK_ON_PRIMARY' : 'TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor(this.importStep() === stepNum ? 'TOK_PRIMARY_DARK' :
              this.importStep() > stepNum ? 'TOK_PRIMARY_DARK' : 'TOK_LINE', this.scheme));
          Text(stepNum === 1 ? (this.creating ? '填写书源' : '选择来源') : stepNum === 2 ? '静态校验' : '导入结果')
            .fontSize(12).lineHeight('16fp')
            .fontWeight(this.importStep() === stepNum ? FontWeight.Medium : FontWeight.Normal)
            .fontColor(readerAppColor(this.importStep() >= stepNum ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
        }.padding({ left: 8, right: 10, top: 5, bottom: 5 })
          .constraintSize({ minHeight: readerScaledControlHeight(28, 16, this.fontScale) }).borderRadius(readerScaledControlHeight(28, 16, this.fontScale) / 2)
          .backgroundColor(readerAppColor(this.importStep() === stepNum ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme));
      }, (stepNum: number): string => `${stepNum}:${this.importStep()}:${this.scheme}`);
    }.width('100%');
  }

  build() {
    List({ space: 10, scroller: this.scroller }) {
      ListItem() {
        Column({ space: 10 }) {
          this.importStepper();
          if (this.importResult !== undefined) {
            Column({ space: 10 }) {
              ReaderPageState({ variant: 'inline', title: this.creating ?
                (this.importResult.addedCount === 1 ? '创建完成' : '未创建书源') : '导入完成',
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
            if (this.creating) {
              Text('填写一个小说或漫画书源的 JSON。书源名称和公开 HTTP(S) 地址必填，已有地址不能重复创建。')
                .fontSize(14).lineHeight('20fp').fontColor(readerAppColor('TOK_INK', this.scheme));
            } else {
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
            }
            if (this.importMode === 1) {
              TextInput({ text: this.url, placeholder: 'https://…' }).enabled(!this.busy)
                .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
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
                  .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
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
          }
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
      if (this.importResult === undefined && this.candidates.length > 0) {
        LazyForEach(this.candidateRows, (row: ImportListRow): void => {
          ListItem() {
            Row({ space: 10 }) {
              SourceSelectionMark({ selected: row.included, scheme: this.scheme });
              Text(row.supported ? row.name : `${row.name} · 不支持`).fontSize(14).lineHeight('19fp').layoutWeight(1)
                .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor(row.supported ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
            }
              .width('100%').padding(12).borderRadius(12).alignItems(VerticalAlign.Center)
              .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
              .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
              .opacity(row.supported ? 1 : 0.55)
              .accessibilityRole(AccessibilityRoleType.CHECKBOX)
              .accessibilityText(row.name).accessibilityChecked(row.included)
              .enabled(row.supported && !this.busy && !this.checking)
              .onClick((): void => {
                if (!this.mounted || row.generation !== this.previewGeneration || !row.supported ||
                  this.checking || !this.acceptsAction()) return;
                if (this.includedRows.includes(row.index)) {
                  this.includedRows = this.includedRows.filter((index: number): boolean => index !== row.index);
                } else {
                  this.includedRows = this.includedRows.concat([row.index]);
                }
              });
          }
        }, (row: ImportListRow): string => this.candidateRows.renderKey(row));
        ListItem() {
          Column({ space: 10 }) {
            ReaderInlineSelect({
              value: ['保留原分组', '补齐空分组', '全部移入分组'][this.importStrategy] ?? '保留原分组',
              options: ['保留原分组', '补齐空分组', '全部移入分组'],
              selectedIndex: this.importStrategy,
              onSelect: (index: number): void => { this.importStrategy = index; } });
            if (this.importStrategy > 0) {
              TextInput({ text: this.groupDraft, placeholder: '新分组名称' })
                .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
                .fontColor(readerAppColor('TOK_INK', this.scheme))
                .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
                .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
                .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
                .onChange((value: string): void => { this.groupDraft = value; });
            }
          }.width('100%').alignItems(HorizontalAlign.Start);
        }
        if (this.importStrategy > 0) {
          LazyForEach(this.groups, (group: SourceGroupListRow): void => {
            ListItem() {
              SourceActionButton({
                layout: 'full', label: group.selected ? `已选 · ${group.name}` : group.name,
                scheme: this.scheme,
                busy: this.busy,
                primary: group.selected,
                acceptsAction: this.acceptsAction,
                onAction: (): void => { this.importGroup = this.importGroup === group.groupId ? '' : group.groupId; },
              });
            }
          }, (group: SourceGroupListRow): string => this.groups.renderKey(group));
        }
        ListItem() {
          Column({ space: 10 }) {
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
                label: this.creating ? '创建书源' : '导入所选',
                focusId: 'reader-source-v9-import-commit',
                scheme: this.scheme,
                busy: this.busy,
                primary: true,
                actionEnabled: this.includedRows.length > 0 && !this.checking,
                acceptsAction: this.acceptsAction,
                onAction: (): void => { void this.runTask((host): Promise<void> => this.finishImport(host)); },
              });
              SourceActionButton({
                label: this.creating ? '返回修改' : '返回预览入口',
                actionEnabled: !this.checking,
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
            if (this.reports.length > 0 || this.checking) {
              SourceCheckReportsView({ scheme: this.scheme, checkStage: this.checkStage, reports: this.reports });
            }
          }.width('100%').alignItems(HorizontalAlign.Start);
        }
      }
    }.id('reader-source-v9-import').width('100%').height('100%').contentEndOffset(16)
      .onDidScroll((): void => this.onDetailScroll());
  }
}

@Component
struct SourceSubscriptionsPane {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
  @Prop @Watch('syncSubscriptions') subscriptions: ManagedRuleSubscription[] = [];
  private readonly rows = new ReaderArrayDataSource<ManagedRuleSubscription>();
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

  aboutToAppear(): void { this.syncSubscriptions(); }

  private syncSubscriptions(): void {
    this.rows.syncRows(this.subscriptions, (row: ManagedRuleSubscription): string => String(row.id),
      (a: ManagedRuleSubscription, b: ManagedRuleSubscription): boolean => a.name !== b.name || a.url !== b.url ||
        a.autoUpdate !== b.autoUpdate || a.type !== b.type || a.customOrder !== b.customOrder || a.update !== b.update);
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
    List({ space: 10, scroller: this.scroller }) {
      ListItem() {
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
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
      LazyForEach(this.rows, (sub: ManagedRuleSubscription): void => {
        ListItem() {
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
                onAction: (): void => { this.subscription = sub; this.name = sub.name; this.url = sub.url; this.scroller.scrollEdge(Edge.Bottom); } });
              SourceActionButton({ label: '删除', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32, variant: 'danger',
                acceptsAction: this.acceptsAction,
                onAction: (): void => this.confirmDeleteSubscription(sub) });
            }.width('100%');
          }.width('100%').padding(12).borderRadius(14).alignItems(HorizontalAlign.Start)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
        }
      }, (sub: ManagedRuleSubscription): string => this.rows.renderKey(sub));
      ListItem() {
        Column({ space: 10 }) {
          if (this.subscription === undefined) {
            ReaderInlineSelect({
              value: this.replacementSubscription ? '替换规则' : '书源',
              options: ['书源', '替换规则'],
              selectedIndex: this.replacementSubscription ? 1 : 0,
              onSelect: (index: number): void => { this.replacementSubscription = index === 1; } });
          }
          TextInput({ text: this.name, placeholder: '订阅名称' })
            .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
            .fontColor(readerAppColor('TOK_INK', this.scheme))
            .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .onChange((value: string): void => { this.name = value; });
          TextInput({ text: this.url, placeholder: '订阅链接' })
            .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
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
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
    }.width('100%').height('100%').contentEndOffset(16)
      .onDidScroll((): void => this.onDetailScroll());
  }
}

interface ReviewListRow {
  generation: number;
  subscription: number;
  sourceId: string;
  name: string;
  kind: RuleSourceChangeKind;
  selectable: boolean;
  selected: boolean;
}

@Component
struct SourceSubscriptionReviewPane {
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  private readonly rows = new ReaderArrayDataSource<ReviewListRow>();
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop identity: string = '';
  @Prop @Watch('onReviewsChanged') reviews: SourceSubscriptionReview[] = [];
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  isCurrent: () => boolean = (): boolean => false;
  acceptsAction: () => boolean = (): boolean => false;
  runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void> = async (): Promise<void> => {};
  onUpdateReviews: (next: SourceSubscriptionReview[]) => void = (): void => {};

  private reviewGeneration: number = 0;
  @State private reviewIndex: number = 0;
  @State @Watch('syncReviewRows') private reviewIds: string[] = [];

  private syncReviewRows(): void {
    const review = this.activeReview();
    const selected = new Set(this.reviewIds);
    const conflicts = new Set(review?.conflicts.map((row): string => row.sourceId) ?? []);
    const rows = review?.changes.map((row: RuleSourceChange): ReviewListRow => ({
      generation: this.reviewGeneration, subscription: review.subscription.id, sourceId: row.sourceId, name: row.name, kind: row.kind,
      selectable: row.kind === 'added' || row.kind === 'update' || conflicts.has(row.sourceId),
      selected: selected.has(row.sourceId),
    })) ?? [];
    this.rows.syncRows(rows, (row: ReviewListRow): string => `${row.subscription}:${row.sourceId}`,
      (a: ReviewListRow, b: ReviewListRow): boolean => a.generation !== b.generation || a.name !== b.name || a.kind !== b.kind ||
        a.selectable !== b.selectable || a.selected !== b.selected);
  }

  aboutToAppear(): void { this.selectReview(0); }

  private onReviewsChanged(): void {
    const clamped = Math.min(this.reviewIndex, Math.max(0, this.reviews.length - 1));
    this.selectReview(clamped);
  }

  private selectReview(index: number): void {
    ++this.reviewGeneration;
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
    List({ space: 10, scroller: this.scroller }) {
      if (this.activeReview() !== undefined) {
        if (this.reviews.length > 1) {
          ListItem() {
            Column({ space: 10 }) {
              ReaderInlineSelect({
                value: this.activeReview()?.subscription.name ?? '',
                options: this.reviews.map((row: SourceSubscriptionReview): string => row.subscription.name),
                selectedIndex: this.reviewIndex,
                onSelect: (index: number): void => { if (this.isCurrent() && !this.busy) this.selectReview(index); },
              });
            }.width('100%').alignItems(HorizontalAlign.Start);
          }
        }
        LazyForEach(this.rows, (row: ReviewListRow): void => {
          ListItem() {
            Row({ space: 10 }) {
              if (row.selectable) {
                Button({ type: ButtonType.Normal, stateEffect: false }) {
                  SourceSelectionMark({ selected: row.selected, scheme: this.scheme });
                }.width(44).height(44).padding(0).backgroundColor(Color.Transparent)
                  .enabled(!this.busy).accessibilityRole(AccessibilityRoleType.CHECKBOX)
                  .accessibilityText(`${row.name} · ${this.reviewLabel(row.kind)}`).accessibilityChecked(row.selected)
                  .onClick((): void => {
                    if (this.busy || !this.acceptsAction() || this.reviewGeneration !== row.generation ||
                      this.activeReview()?.subscription.id !== row.subscription) return;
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
          }
        }, (row: ReviewListRow): string => this.rows.renderKey(row));
        ListItem() {
          Column({ space: 10 }) {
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
          }.width('100%').alignItems(HorizontalAlign.Start);
        }
      }
    }.width('100%').height('100%').contentEndOffset(16)
      .onDidScroll((): void => this.onDetailScroll());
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
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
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
        .height(readerScaledControlHeight(44, 22, this.fontScale)).borderRadius(12).padding({ left: 12, right: 12 })
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.checkKeyword = value; });
      SourceCheckReportsView({
        scheme: this.scheme, checkStage: this.checkStage, reports: this.reports, sources: this.sources, checkIds: this.checkIds,
        maxHeight: this.containerHeightVp > 0 ? Math.min(360, this.containerHeightVp * 0.42) : 280,
      });
      if (this.errorMessage.length > 0) ReaderPageState({ variant: 'inline', message: this.errorMessage, padded: false });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  build() {
    ReaderDialogSurface({
      specId: 'json-import',
      containerWidthVp: this.containerWidthVp,
      title: '书源检测报告',
      nativeId: 'reader-source-v9-check-sheet',
      showCloseButton: true,
      closeEnabled: this.canCloseCheck(),
      onClose: (): void => { this.closeCheck(); },
      actions: [
        new DialogActionView('close', this.checking ? '停止并关闭' : '关闭', 'default', this.canCloseCheck(), false, ''),
        new DialogActionView('run', this.reports.length > 0 ? '重新检测' : '开始检测', 'primary',
          !this.busy && !this.checking && this.acceptsAction(), false, 'reader-source-v9-check-run'),
      ],
      onAction: (action: string): void => {
        if (action === 'close') {
          this.closeCheck();
        } else if (action === 'run') {
          void this.runChecks();
        }
      },
      body: (): void => { this.dialogBody(); },
    });
  }

  private canCloseCheck(): boolean {
    return this.mounted && !this.busy && this.acceptsAction();
  }

  private closeCheck(): void {
    if (!this.canCloseCheck()) return;
    ++this.checkGeneration;
    this.checking = false;
    this.onCheckingChange(false);
    this.onClose();
  }
}

@Component
export struct SourceJourneySurface {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageLink('readerAppScheme') @Watch('onListInputsChanged') private scheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationAppearance: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop expandedLayout: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('onListInputsChanged') inputEnabled: boolean = true;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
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
  @StorageProp('readerAppForeground') private appForeground: boolean = true;
  @State private recoveryHeight: number = 0;
  @State private recovering: SourceRecoveryAttempt | undefined = undefined;
  private activeRecovery: SourceRecoveryRef | undefined;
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
  @State @Watch('syncGroupFilter') private groupQuery: string = '';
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
  @State private pendingDelete: SourceDeleteRequest | undefined = undefined;
  private deleteConfirmationGeneration: number = 0;
  @State private login: SourceLoginFormState | undefined = undefined;
  @State private rowActionSource: BookSource | undefined = undefined;
  @State private scrollCancelSeq: number = 0;
  @State private topFadeProgress: number = 0;
  private groupsBackHandler: (() => boolean) | undefined = undefined;
  private mounted: boolean = false;
  private projectingRows: boolean = false;
  private preImportSourceIds: string[] = [];
  private pendingScrollSourceId: string = '';
  private paneTimer: number | undefined = undefined;
  private paneAnimator: AnimatorResult | undefined = undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly listScroller: Scroller = new Scroller();
  private readonly detailScroller: Scroller = new Scroller();
  private readonly rows = new ReaderArrayDataSource<SourceCatalogRowData>();
  private readonly filterGroups = new ReaderArrayDataSource<SourceGroupRecord>();
  private projection: SourceCatalogProjection = { rows: [], selected: [], enable: [], disable: [] };
  @State private catalogLayout: SourceCatalogLayout = sourceCatalogLayout(0);
  @State private canEnable: boolean = false;
  @State private canDisable: boolean = false;
  @State private creating: boolean = false;
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  private readonly focus = `source-back:${++sourceFocusGeneration}`;

  aboutToAppear(): void {
    this.mounted = true;
    this.unsubscribe = this.presentation.observe((view: SourceJourneySnapshot): void => {
      if (this.host() === undefined) return;
      this.view = view;
      this.syncGroupFilter();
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

  private bottomSafeInset(): number {
    this.metricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    return Math.max(readerInteractiveSafeBottom(metrics), readerStableInteractiveSafeBottom(metrics));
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

  private syncGroupFilter(): void {
    const query = this.groupQuery.trim().toLocaleLowerCase();
    const groups = (this.snapshot().catalog?.groups ?? []).filter((row: SourceGroupRecord): boolean =>
      row.name.toLocaleLowerCase().includes(query));
    this.filterGroups.syncRows(groups, (row: SourceGroupRecord): string => row.groupId,
      (old: SourceGroupRecord, next: SourceGroupRecord): boolean => old.name !== next.name);
  }

  private projectRows(): void {
    if (this.projectingRows) return;
    this.projectingRows = true;
    try {
      const state = this.snapshot();
      const projected = projectSourceCatalog(state.sources, state.catalog, {
        query: this.query, status: this.statusIndex, type: this.typeIndex, group: this.group, adding: this.addingGroupMembers,
      }, this.selection, this.batch, this.busy, state.original?.blocked === true, this.scheme);
      this.projection = projected;
      if (projected.selected.length !== this.selection.length ||
        projected.selected.some((id: string, index: number): boolean => id !== this.selection[index])) {
        this.selection = projected.selected;
      }
      this.visibleCount = projected.rows.length;
      this.canEnable = projected.enable.length > 0;
      this.canDisable = projected.disable.length > 0;
      this.rows.syncRows(projected.rows, sourceCatalogKey, sourceCatalogChanged);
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
      ++this.paneRevision;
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
    this.topFadeProgress = 0;
  }

  private nativeSecondaryTitle(): boolean {
    return !this.embeddedWide && this.secondaryChrome?.nativeTitle(this.navigationAppearance) === true;
  }

  private updateTopFade(scroller: Scroller): void {
    if (!this.nativeSecondaryTitle()) return;
    try {
      const next = readerTopFadeProgress(scroller.currentOffset()?.yOffset ?? 0);
      if (next !== this.topFadeProgress) this.topFadeProgress = next;
    } catch (_) { /* The lane can detach before its final scroll notification. */ }
  }

  private setPane(next: SourcePane): void {
    if (this.addingGroupMembers && next !== 'group-detail') this.editGroupMembers(false);
    if (this.pane === 'review' && next !== 'review') this.reviews = [];
    if (this.pane === 'import' && next !== 'import') this.creating = false;
    if (this.pane === 'groups' && next !== 'groups' && !this.batch) this.selection = [];
    this.topFadeProgress = 0;
    this.pane = next;
    this.projectRows();
    this.publishBack();
    if (next === 'catalog' && this.pendingScrollSourceId.length > 0) {
      const targetId = this.pendingScrollSourceId;
      this.pendingScrollSourceId = '';
      let targetIndex = -1;
      for (let index = 0; index < this.rows.totalCount(); index++) {
        if (this.rows.getData(index).source.sourceId === targetId) {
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
        this.rowActionSource !== undefined || this.pendingDelete !== undefined || this.checkIds.length > 0 ||
        this.login !== undefined);
    }
  }

  private consumeBack(): boolean {
    if (!this.current()) return false;
    if (this.login !== undefined) { this.closeLogin(); return true; }
    if (this.pendingDelete !== undefined) { this.closeDeleteConfirm(); return true; }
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
    if (this.batch && this.pane === 'group-detail') { this.editGroupMembers(false); return true; }
    if (this.pane !== 'catalog') {
      this.open(this.pane === 'review' ? 'subscriptions' : this.pane === 'group-detail' ? 'groups' : 'catalog');
      return true;
    }
    if (this.batch) { this.editGroupMembers(false); return true; }
    return false;
  }

  private title(): string {
    switch (this.pane) {
      case 'groups': return '分组管理';
      case 'group-detail': return this.group === 'ungrouped' ? '未分组' :
        this.snapshot().catalog?.groups.find((row: SourceGroupRecord): boolean => row.groupId === this.group)?.name ?? '分组书源';
      case 'import': return this.creating ? '新建书源' : '导入书源';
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

  private canConfirmDelete(request: SourceDeleteRequest | undefined): boolean {
    const state = this.snapshot();
    return request !== undefined && this.acceptsAction() && state.original?.blocked !== true &&
      state.statusKind !== 'loading' && (this.pane === 'catalog' || this.pane === 'group-detail') &&
      sourceDeleteCurrent(request, this.projection, state.revision, state.catalog, this.group, this.batch);
  }

  private deleteSources(ids: string[]): void {
    if (this.headerObscured()) return;
    const state = this.snapshot();
    const request: SourceDeleteRequest = { ids: ids.slice(), revision: state.revision,
      catalogRevision: state.catalog?.revision, group: this.group, batch: this.batch };
    if (!this.canConfirmDelete(request)) return;
    this.deleteConfirmationGeneration += 1;
    this.pendingDelete = request;
    this.publishBack();
  }

  private closeDeleteConfirm(): void {
    this.pendingDelete = undefined;
    this.publishBack();
  }

  private deleteAction(generation: number): (action: string) => void {
    return (action: string): void => {
      const request = this.pendingDelete;
      if (request === undefined || generation !== this.deleteConfirmationGeneration) return;
      if (action === 'delete' && !this.canConfirmDelete(request)) return;
      this.closeDeleteConfirm();
      if (action === 'delete') {
        void this.run((host): Promise<void> => host.deleteSources(this.identity, request));
      }
    };
  }

  private openEditor(source: BookSource): void {
    void this.run(async (host): Promise<void> => {
      const draft = await host.loadEditor(this.identity, source.sourceId);
      if (this.host() !== host) return;
      this.focused = source;
      this.editorDraft = draft;
      this.setPane('editor');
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
    if (!this.acceptsAction() || this.headerObscured() || ids.length === 0) return;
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
    this.publishBack();
  }

  private moveGroupMembers(sourceIds: string[]): void {
    if (!this.current() || this.busy) return;
    this.selection = sourceIds;
    this.open('groups');
  }

  private groupMutation(action: SourceGroupAction, groupId?: string, nameDraft?: string, sourceIds: string[] = this.ids()): void {
    const catalog = this.snapshot().catalog;
    if (catalog === undefined || this.snapshot().original?.blocked === true) return;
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

  private headerObscured(): boolean {
    return this.pendingDelete !== undefined || this.checkIds.length > 0 || this.login !== undefined;
  }

  private toggleHeaderMenu(): void {
    if (!this.acceptsAction() || this.headerObscured() || this.groupPanel || this.pane !== 'catalog' || !this.footerEnabled('more')) return;
    this.more = !this.more;
    this.publishBack();
  }

  private openHeaderMenuAction(action: SourceJourneyMenuAction): void {
    if (!this.more || this.pane !== 'catalog' || !this.acceptsAction() || !this.footerEnabled('more')) return;
    if (action === 'export' && this.snapshot().sources.length === 0) return;
    this.more = false;
    if (action === 'export') {
      this.publishBack();
      void this.run((host): Promise<void> => host.exportSources(this.identity, undefined));
    } else {
      this.open(action);
    }
  }

  private rowMenuActions(source: BookSource): ReaderMenuActionView[] {
    const writable = !this.busy && this.snapshot().original?.blocked !== true;
    const actions: ReaderMenuActionView[] = [
      new ReaderMenuActionView('check', '检测书源', !this.busy, readerUiSymbol('check')),
      new ReaderMenuActionView('edit', '编辑规则', writable, readerUiSymbol('edit')),
    ];
    if (source.loginUrl !== undefined) {
      actions.push(new ReaderMenuActionView('login', '登录认证', writable, readerUiSymbol('lock')));
    }
    if (this.pane === 'group-detail') {
      actions.push(new ReaderMenuActionView('moveGroup', this.group === 'ungrouped' ? '归组' : '移到其他分组', writable,
        readerUiSymbol('folder')));
      if (this.group !== 'ungrouped') {
        actions.push(new ReaderMenuActionView('removeGroup', '移出当前分组', writable, readerUiSymbol('folder')));
      }
    }
    actions.push(new ReaderMenuActionView('delete', '删除书源', writable, readerUiSymbol('trash'),
      '删除书源', '', '', '', 'danger'));
    return actions;
  }

  private performRowAction(id: string): void {
    const source = this.rowActionSource;
    this.rowActionSource = undefined;
    this.publishBack();
    if (source === undefined || !this.acceptsAction() ||
      !this.rowMenuActions(source).some((action: ReaderMenuActionView): boolean => action.id === id && action.enabled)) return;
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

  // Measure the allocated viewport, never the content that depends on it.
  private viewportChanged(slot: 'catalog' | 'recovery' | 'group'): (_old: Area, area: Area) => void {
    const revision = this.metricsRevision, scale = this.fontScale, identity = this.identity;
    const pane = slot === 'recovery' ? undefined : this.pane;
    const paneRevision = this.paneRevision;
    return (_old: Area, area: Area): void => {
      if (!this.mounted || identity !== this.identity || revision !== this.metricsRevision ||
        scale !== this.fontScale || (pane !== undefined && (pane !== this.pane || paneRevision !== this.paneRevision))) return;
      if (slot === 'group') { this.recordGroupTriggerAnchor(area); return; }
      const height = readerPageAreaLength(area.height);
      if (!Number.isFinite(height)) return;
      if (slot === 'catalog') {
        const next = sourceCatalogLayout(height);
        if (next.height !== this.catalogLayout.height) this.catalogLayout = next;
      } else {
        this.recoveryHeight = Math.max(0, Math.floor(height * 0.48));
      }
    };
  }

  @Builder
  private catalogViewport() {
    Stack({ alignContent: Alignment.TopStart }) {
      Scroll() {
        this.catalog();
      }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
        .visibility(this.groupPanel ? Visibility.Hidden : Visibility.Visible)
        .hitTestBehavior(this.groupPanel ? HitTestMode.None : HitTestMode.Default)
        .accessibilityLevel(this.groupPanel ? 'no-hide-descendants' : 'auto');
      if (this.groupPanel) this.groupSelector();
    }.width('100%').layoutWeight(1).onAreaChange(this.viewportChanged('catalog'));
  }

  @Builder
  private catalog() {
    Column({ space: this.catalogLayout.gap }) {
      Scroll() {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('search'), iconSize: 16,
              iconColor: readerAppColor('TOK_MUTED', this.scheme),
            });
            TextInput({ text: this.query, placeholder: '搜索书源名称、域名' }).id('reader-source-search')
              .layoutWeight(1).height(readerScaledControlHeight(44, 20, this.fontScale)).padding({ left: 0, right: 0 })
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
                ReaderSymbolIcon({
                  symbol: readerUiSymbol('closeCircle'), iconSize: 14,
                  iconColor: readerAppColor('TOK_MUTED', this.scheme),
                });
              }.width(44).height(44).borderRadius(22).padding(0).backgroundColor(Color.Transparent)
                .accessibilityText('清除搜索')
                .onClick((): void => { this.query = ''; this.projectRows(); this.resetCatalogScroll(); });
            }
          }.width('100%').constraintSize({ minHeight: readerScaledControlHeight(44, 20, this.fontScale) }).padding({ left: 12, right: 8 }).borderRadius(20)
            .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
            .alignItems(VerticalAlign.Center);
          Scroll() {
            Row({ space: 6 }) {
              ForEach([0, 1, 2, 3], (statusIdx: number): void => {
                Button({ type: ButtonType.Capsule, stateEffect: false }) {
                  Text(this.statusChipLabel(statusIdx))
                    .fontSize(12).lineHeight('16fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                    .fontWeight(this.statusIndex === statusIdx ? FontWeight.Medium : FontWeight.Normal)
                    .fontColor(readerAppColor(this.statusIndex === statusIdx ? 'TOK_ON_PRIMARY' : 'TOK_INK', this.scheme));
                }
                  .id(this.statusChipId(statusIdx))
                  .height(readerScaledControlHeight(28, 16, this.fontScale)).padding({ left: 12, right: 12 })
                  .responseRegion({ x: 0, y: -8, width: '100%', height: readerScaledControlHeight(44, 16, this.fontScale) })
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
            }.padding({ top: 8, bottom: 8 });
          }.width('100%').align(Alignment.Start).scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Auto);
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
              }).onAreaChange(this.viewportChanged('group'));
            } else if (this.group !== 'ungrouped') {
              SourceActionButton({
                label: this.addingGroupMembers ? '取消添加' : '添加',
                focusId: 'reader-source-v9-group-add',
                scheme: this.scheme,
                busy: this.busy,
                primary: this.addingGroupMembers,
                actionEnabled: this.addingGroupMembers || this.snapshot().original?.blocked !== true,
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
          }.id('reader-source-filter-options').width('100%');
        }.id('reader-source-filter-block').width('100%');
      }.width('100%').constraintSize({ maxHeight: this.catalogLayout.filterLimit }).scrollBar(BarState.Auto)
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST });
      List({ space: 8, scroller: this.listScroller }) {
        if (this.visibleCount > 0) {
          LazyForEach(this.rows, (row: SourceCatalogRowData): void => {
            ListItem() {
              SourceCatalogRow({
                scheme: this.scheme,
                source: row.source,
                batch: row.batch,
                selected: row.selected,
                busy: row.busy,
                blocked: row.blocked,
                focusPrefix: this.focus,
                pressEnabled: this.current() && !this.busy,
                scrollCancelSeq: this.scrollCancelSeq,
                acceptsAction: (): boolean => !this.groupPanel && this.acceptsAction(),
                onToggleSelected: (): void => this.toggleSelected(row.source.sourceId),
                onOpenCheck: (): void => this.openCheck([row.source.sourceId]),
                onSetEnabled: (value: boolean): void => {
                  void this.run((host): Promise<void> => host.setEnabled(this.identity, [row.source.sourceId], value));
                },
                onOpenActions: (): void => {
                  this.rowActionSource = row.source;
                  this.publishBack();
                },
              });
            }
          }, (row: SourceCatalogRowData): string => this.rows.renderKey(row));
        } else {
          ListItem() {
            ReaderPageState({ variant: 'inline', loading: this.snapshot().statusKind === 'loading',
              title: this.snapshot().statusKind === 'error' ? '书源读取失败' : '没有符合条件的书源',
              actionLabel: this.snapshot().statusKind === 'error' ? '重新读取' : '',
              onAction: (): void => { void this.host()?.reload(this.identity); } });
          }
        }
      }.id('reader-source-content').layoutWeight(1).width('100%')
        .nestedScroll({ scrollForward: NestedScrollMode.PARENT_FIRST, scrollBackward: NestedScrollMode.PARENT_FIRST })
        .onScrollStart((): void => { this.scrollCancelSeq += 1; })
        .onDidScroll((): void => this.updateTopFade(this.listScroller));
      ReaderBottomActionDock({
        scheme: this.scheme,
        mode: 'floatingActionBar',
        paddingTop: 0,
        paddingBottom: 0,
        paddingLeft: 12,
        paddingRight: 12,
        dockElevated: true,
        content: (): void => { this.catalogFooterContent(); },
      });
    }.width('100%').height(this.catalogLayout.height);
  }

  private footerEnabled(action: SourceFooterAction): boolean {
    const snapshot = this.snapshot();
    const state: SourceFooterState = {
      batch: this.batch, detail: this.pane === 'group-detail', adding: this.addingGroupMembers,
      ungrouped: this.group === 'ungrouped', busy: this.busy || snapshot.statusKind === 'loading',
      blocked: snapshot.original?.blocked === true, catalogReady: snapshot.catalog !== undefined,
      visible: this.visibleCount, selected: this.selection.length, canEnable: this.canEnable, canDisable: this.canDisable,
    };
    return sourceFooterEnabled(state, action);
  }

  private performFooterAction(action: SourceFooterAction): void {
    if (!this.acceptsAction() || this.headerObscured() || this.rowActionSource !== undefined ||
      this.more || this.groupPanel || (this.pane !== 'catalog' && this.pane !== 'group-detail') ||
      !this.footerEnabled(action)) return;
    switch (action) {
      case 'batch':
        this.batch = true;
        this.selection = [];
        this.projectRows();
        this.publishBack();
        break;
      case 'import':
      case 'create':
        this.creating = action === 'create';
        this.open('import');
        break;
      case 'more': this.toggleHeaderMenu(); break;
      case 'cancel': this.editGroupMembers(false); break;
      case 'all':
      case 'invert': this.selection = sourceVisibleSelection(this.projection.rows, action === 'invert'); break;
      case 'enable':
      case 'disable': {
        const enable = action === 'enable';
        const ids = (enable ? this.projection.enable : this.projection.disable).slice();
        void this.run((host): Promise<void> => host.setEnabled(this.identity, ids, enable));
        break;
      }
      case 'group': this.moveGroupMembers(this.ids()); break;
      case 'check': this.openCheck(this.ids()); break;
      case 'export': void this.run((host): Promise<void> => host.exportSources(this.identity, this.ids())); break;
      case 'delete': this.deleteSources(this.ids()); break;
      case 'add': this.groupMutation('assign', this.group); break;
      case 'remove': this.groupMutation('assign', ''); break;
    }
  }

  @Builder
  private footerButton(action: SourceFooterAction, label: string, variant: ReaderButtonVariant, id: string) {
    SourceActionButton({
      label: action === 'batch' && this.pane === 'group-detail' && this.group === 'ungrouped' ? '批量归组' : label,
      focusId: action === 'batch' && this.pane === 'group-detail' && this.group === 'ungrouped' ?
        'reader-source-v9-group-batch-ungrouped' : action === 'batch' || action === 'import' ? `${this.focus}:${id}` : id,
      variant, scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: this.batch ? 44 : 40,
      primary: variant === 'primary', actionEnabled: this.footerEnabled(action),
      acceptsAction: (): boolean => this.acceptsAction(),
      onAction: (): void => this.performFooterAction(action),
    });
  }

  @Builder
  private catalogFooterContent() {
    Column() {
      Scroll() {
        Column({ space: 6 }) {
          if (this.batch) {
            Row({ space: 8 }) {
              Scroll() {
                Row({ space: 8 }) {
                  Text(`已选 ${this.selection.length} / ${this.visibleCount}`)
                    .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Medium).fontFeature('"tnum" 1')
                    .fontColor(readerAppColor('TOK_INK', this.scheme));
                  this.footerButton('all', '全选', 'tonal', 'reader-source-batch-all');
                  this.footerButton('invert', '反选', 'tonal', 'reader-source-batch-invert');
                }
              }.scrollable(ScrollDirection.Horizontal).layoutWeight(1).align(Alignment.Start).scrollBar(BarState.Auto);
              this.footerButton('cancel', '取消', 'subtle', 'reader-source-batch-cancel');
            }.width('100%').alignItems(VerticalAlign.Center);
            Row({ space: 8 }) {
              Scroll() {
                Row({ space: 8 }) {
                  if (this.addingGroupMembers) {
                    this.footerButton('add', '添加所选', 'primary', 'reader-source-group-add-selected');
                  } else if (this.pane === 'group-detail') {
                    this.footerButton('group', '归组所选', 'primary', 'reader-source-group-assign');
                    if (this.group !== 'ungrouped') {
                      this.footerButton('remove', '移出所选', 'tonal', 'reader-source-group-remove');
                    }
                  } else {
                    this.footerButton('enable', '启用', 'tonal', 'reader-source-batch-enable');
                    this.footerButton('disable', '禁用', 'tonal', 'reader-source-batch-disable');
                    this.footerButton('group', '分组', 'tonal', 'reader-source-batch-group');
                    this.footerButton('check', '检查', 'tonal', 'reader-source-batch-check');
                    this.footerButton('export', '导出', 'tonal', 'reader-source-batch-export');
                  }
                }
              }.scrollable(ScrollDirection.Horizontal).layoutWeight(1).align(Alignment.Start).scrollBar(BarState.Auto);
              if (this.pane === 'catalog') {
                this.footerButton('delete', '删除', 'danger', 'reader-source-batch-delete');
              }
            }.width('100%').alignItems(VerticalAlign.Center);
          } else {
            Scroll() {
              Row({ space: 8 }) {
                this.footerButton('batch', '批量管理', 'tonal', 'tools:footer');
                this.footerButton('import', '导入', 'primary', 'import:footer');
                this.footerButton('create', '新建', 'tonal', 'reader-source-create');
                if (this.pane === 'catalog') {
                  this.footerButton('more', '更多', 'tonal', 'reader-source-more');
                }
              }
            }.width('100%').padding({ top: 2, bottom: 2 }).scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Auto);
          }
        }.width('100%').padding({ top: 10, bottom: 6 });
      }.width('100%').constraintSize({ maxHeight: this.catalogLayout.footerLimit })
        .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
        .scrollBar(BarState.Auto);
    }.id('reader-source-footer').width('100%');
  }

  private chooseGroup(group: string): void {
    if (!this.groupPanel || !this.acceptsAction() || !sourceGroupAvailable(this.snapshot().catalog, group)) return;
    this.groupPanel = false;
    if (this.group !== group) {
      this.group = group;
      this.projectRows();
      this.resetCatalogScroll();
    }
    this.publishBack();
  }

  @Builder
  private groupSelector() {
    List({ space: 6 }) {
      ListItem() {
        Column({ space: 10 }) {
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
            .height(readerScaledControlHeight(44, 22, this.fontScale))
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
              onAction: (): void => this.chooseGroup(''),
            });
            SourceActionButton({
              label: '未分组',
              actionEnabled: this.snapshot().catalog !== undefined,
              scheme: this.scheme,
              busy: this.busy,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.chooseGroup('ungrouped'),
            });
          }.width('100%');
        }.width('100%').alignItems(HorizontalAlign.Start);
      }
      LazyForEach(this.filterGroups, (row: SourceGroupRecord): void => {
        ListItem() {
          SourceActionButton({
            label: row.name, layout: 'full',
            scheme: this.scheme,
            busy: this.busy,
            acceptsAction: (): boolean => this.acceptsAction(),
            onAction: (): void => this.chooseGroup(row.groupId),
          });
        }
      }, (row: SourceGroupRecord): string => this.filterGroups.renderKey(row));
    }.id('reader-source-group-panel').width('100%').height('100%').padding(10).borderRadius(12)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .customProperty(READER_LAYOUT_SURFACE_HINT, this.groupPanelLayoutHint());
  }

  @Builder
  private details() {
    Column() {
      if (this.pane === 'groups') {
        SourceGroupsPane({
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
          scheme: this.scheme,
          busy: this.busy || this.snapshot().original?.blocked === true,
          catalog: this.snapshot().catalog,
          totalSourceCount: this.snapshot().sources.length,
          selectionCount: this.selection.length,
          acceptsAction: (): boolean => this.acceptsAction(),
          onRegisterBack: (handler: (() => boolean) | undefined): void => { this.groupsBackHandler = handler; },
          onMutateGroup: (action: SourceGroupAction, groupId?: string, nameDraft?: string): void =>
            this.groupMutation(action, groupId, nameDraft),
          onOpenGroupDetail: (groupId: string): void => {
            if (!this.acceptsAction() || !sourceGroupAvailable(this.snapshot().catalog, groupId)) return;
            if (this.batch) this.editGroupMembers(false);
            this.group = groupId;
            this.projectRows();
            this.open('group-detail');
          },
        });
      } else if (this.pane === 'import') {
        SourceImportPane({
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
          creating: this.creating,
          scheme: this.scheme,
          busy: this.busy || this.snapshot().original?.blocked === true,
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
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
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
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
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
        Scroll(this.detailScroller) {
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
        }.width('100%').height('100%').align(Alignment.TopStart)
          .onDidScroll((): void => this.updateTopFade(this.detailScroller));
      }
    }.width('100%').layoutWeight(1);
  }

  @Builder
  private deleteConfirmBody() {
    Text(this.canConfirmDelete(this.pendingDelete) ?
      `确定删除所选 ${this.pendingDelete?.ids.length ?? 0} 个书源及其登录会话？` : '书源或分组已变化，请取消后重新选择。')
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
        new DialogActionView('delete', '删除', 'danger', this.canConfirmDelete(this.pendingDelete), false),
      ],
      onAction: this.deleteAction(this.deleteConfirmationGeneration),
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
          this.closeLogin();
        });
      },
    });
  }

  private pageMessage(): string {
    const snapshot = this.snapshot();
    return this.error || (snapshot.original?.blocked === true && snapshot.recoveryWarning ? '' : snapshot.statusMessage);
  }

  private recoveryVisible(): boolean {
    return this.snapshot().original?.blocked === true && this.appForeground && this.current() && !this.paneMoving &&
      !this.headerObscured() && !this.more && !this.groupPanel && this.rowActionSource === undefined;
  }

  private recoveryView(): ReaderRecoveryView {
    const snapshot = this.snapshot();
    const original = snapshot.original;
    return { visible: this.recoveryVisible(), generation: original?.generation ?? 0,
      canRetry: !!original?.operationId, message: original?.message ||
        (snapshot.recoveryWarning ? snapshot.statusMessage : '') || '上次操作结果尚未确认' };
  }

  private recoveryRef(): SourceRecoveryRef {
    return { identity: this.identity, pane: this.pane, operationId: this.snapshot().original?.operationId ?? '' };
  }

  private async recoverOriginal(ref: SourceRecoveryRef, generation: number, retry: boolean): Promise<void> {
    const visible = (): boolean => {
      const original = this.snapshot().original;
      return this.activeRecovery === ref && this.identity === ref.identity && this.pane === ref.pane &&
        this.recoveryVisible() && original?.operationId === ref.operationId && original.generation === generation &&
        !original.busy && (!retry || original.canRetryOriginal);
    };
    if (!this.acceptsAction() || !visible()) return;
    this.recovering = { operationId: ref.operationId, retry };
    try {
      await this.run((host): Promise<void> => host.loadOriginal(ref.identity, retry, ref.operationId, generation, visible));
    } finally {
      if (this.mounted) this.recovering = undefined;
    }
  }

  @Builder
  private recoveryOverlay() {
    ForEach([this.recoveryRef()], (ref: SourceRecoveryRef): void => {
      ReaderRecoveryNotice({
        tag: '核对上次操作', view: this.recoveryView(), maxHeightVp: this.recoveryHeight,
        actionLabel: '核对结果', secondaryActionLabel: this.snapshot().original?.canRetryOriginal ? '继续原操作' : '',
        busy: this.recovering?.operationId === ref.operationId && this.recovering?.retry === false,
        secondaryBusy: this.recovering?.operationId === ref.operationId && this.recovering?.retry === true,
        actionEnabled: !this.busy && this.snapshot().original?.busy !== true,
        secondaryActionEnabled: !this.busy && this.snapshot().original?.busy !== true,
        onReconcile: (generation: number): void => { void this.recoverOriginal(ref, generation, false); },
        onSecondaryAction: (generation: number): void => { void this.recoverOriginal(ref, generation, true); },
      })
        .onAppear((): void => { this.activeRecovery = ref; })
        .onDisAppear((): void => { if (this.activeRecovery === ref) this.activeRecovery = undefined; })
        .hitTestBehavior(HitTestMode.Default)
        .onTouch((event: TouchEvent): void => event.stopPropagation());
    }, (ref: SourceRecoveryRef): string => JSON.stringify([ref.identity, ref.pane, ref.operationId]));
  }

  @Builder
  private contentWithRecovery() {
    Stack({ alignContent: Alignment.Top }) {
      Column({ space: this.nativeSecondaryTitle() ? 0 : 10 }) {
        this.pageContent();
      }.width('100%').height('100%');
      if (this.recoveryVisible() && this.recoveryHeight > 0) this.recoveryOverlay();
    }.width('100%').layoutWeight(1)
      .onAreaChange(this.viewportChanged('recovery'));
  }

  @Builder
  private pageContent() {
    if (this.pageMessage().length > 0 || this.view.searchActionLabel.length > 0) {
      Scroll() {
        Column() {
          if (this.pageMessage().length > 0) {
            ReaderPageState({ variant: 'inline', message: this.pageMessage(), padded: false,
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
        }.width('100%');
      }.width('100%').constraintSize({ maxHeight: '28%' }).scrollBar(BarState.Auto);
    }
    if (this.pane === 'catalog') this.catalogViewport();
    else {
      Column() {
        Column() {
          if (this.pane === 'group-detail') this.catalogViewport();
          else this.details();
        }.id(this.pane === 'groups' || this.pane === 'group-detail' ? 'reader-source-v9-groups' : undefined)
          .width('100%').layoutWeight(1);
      }.id(`reader-source-v9-${this.pane}-motion`).width('100%').layoutWeight(1)
        .translate({ x: this.reduceMotion ? 0 : (1 - this.paneCoverage) * ReaderWindowCoordinator.metrics().windowRect.width })
        .opacity(this.reduceMotion ? this.paneCoverage : 1)
        .hitTestBehavior(this.paneMoving ? HitTestMode.None : HitTestMode.Default);
    }
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      SourceJourneyPageChrome({
        scheme: this.scheme, title: this.title(), showBack: !this.embeddedWide || this.pane !== 'catalog',
        expandedLayout: this.expandedLayout, nativeTitle: this.nativeSecondaryTitle(), secondaryChrome: this.secondaryChrome,
        topSafeInset: this.headerTopSafeInset, bottomSafeInset: this.bottomSafeInset(),
        leftSafeInset: readerInteractiveSafeLeft(ReaderWindowCoordinator.metrics()),
        rightSafeInset: readerInteractiveSafeRight(ReaderWindowCoordinator.metrics()),
        menuId: this.pane === 'catalog' && !this.batch ? `${this.focus}:tools:header` : '',
        menuEnabled: !this.groupPanel && this.footerEnabled('more'), exportEnabled: this.snapshot().sources.length > 0,
        menuVisible: this.more && this.pane === 'catalog' && !this.batch,
        inputEnabled: this.inputEnabled, contentCovered: this.headerObscured(),
        topFadeProgress: this.topFadeProgress,
        onBack: (): void => { if (this.current() && !this.consumeBack()) this.onBack(); },
        onToggleMenu: (): void => this.toggleHeaderMenu(),
        onDismissMenu: (): void => { this.more = false; this.publishBack(); },
        onMenuAction: (action: SourceJourneyMenuAction): void => this.openHeaderMenuAction(action),
        content: (): void => { this.contentWithRecovery(); },
      });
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
      if (this.pendingDelete !== undefined) {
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
