import type { AnimatorResult } from '@ohos.animator';
import { LengthMetrics } from '@kit.ArkUI';
import { ReaderNativeAlertOwner, type ReaderNativeAlertOptions } from '../../../ui/platform/ReaderNativeAlertOwner';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderPageFooterGeometry } from '../../../ui/layout/ReaderPageGeometry';
import { readerLayoutCarrierResponseRegion, ReaderTopBlurAttachment, ReaderTopBlurModifier }
  from '../../../ui/layout/ReaderPageNativeAttributes';
import { readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { READER_TOP_BAR_HEIGHT_VP, READER_TOP_FEATHER_VP, readerFloatingFooterVeilPaint, readerTopFadeProgress,
  readerTopGradientBlurOptions, type ReaderFloatingFooterVeilPaint, type ReaderTopGradientBlur }
  from '../../../ui/layout/ReaderScrollLayout';
import {
  readerScaledControlHeight,
  resolveSourceControlHeight,
  SOURCE_FILTER_CHIP_MIN_WIDTH,
  SOURCE_FORM_INPUT_RADIUS,
} from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import type { ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { isReaderRealtimeBlurEnabled, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { READER_FEEDBACK_EXTENDED_MS, ReaderTransientFeedback } from '../../../ui/feedback/ReaderTransientFeedback';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { ReaderSecondaryChrome } from '../../../ui/chrome/ReaderSecondaryChrome';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonLayout, ReaderButtonSize, ReaderButtonVariant } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { StatusBadge } from '../../../ui/controls/StatusBadge';
import { readerInteractiveSafeBottom, readerStableInteractiveSafeBottom,
  readerInteractiveSafeLeft, readerInteractiveSafeRight } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { motionAnimateParam, motionSpecGet, readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { readerBeginTransition, readerTransitionFrameSamplingEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressAnimation, readerPressOpacity,
  readerPressScale, ReaderPressTarget, readerPressTarget } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { readerSurfaceElevation, resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurface } from '../../../ui/surfaces/ReaderBoundedSurface';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface, readerDialogCardTransition, readerDialogScrimTransition } from '../../../ui/surfaces/ReaderDialogSurface';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { BookSource, SourceCheckOutcome, SourceGroupCatalogData, SourceGroupRecord, SourceGroupAction,
  SourceImportCandidate, SourceImportGroupStrategy, SourceGroupedImportOutcome } from '../../../common/SourceContracts';
import {
  isLoginCancelledError,
  resolveSourceLoginFailureMessage,
  type SourceLoginFormState,
} from '../../../common/SourceLoginSession';
import type { ManagedRuleSubscription, RuleSourceChange, RuleSourceChangeKind, RuleSubscriptionDraft } from '../../../common/RulesManagementContracts';
import { SourceImportPreview } from '../application/SourceImportPreview';
import { resolveSourceSubscriptionsPaneLoadState, SourceOrchestrator, type SourceV9CheckOptions,
  type SourceCommitImportOutcome, type SourceRecoveredImport, type SourceSubscriptionReview, type SourceManagementSnapshot } from '../application/SourceOrchestrator';
import { EMPTY_SOURCE_JOURNEY, SourceJourneyPresentation, type SourceJourneySnapshot } from '../presentation/SourceJourneyPresentation';
import {
  buildSourceGroupMutationRequest,
  formatSourceStatusChipCount,
  sourceStatusChipAccessibilityText,
  syncSourceSelectionAfterBatchToggle,
} from '../presentation/SourceBatchPolicy';

import { collectSourceExpectedVersions, projectGroupedImportDetailRows, projectSourceCatalog, projectSourceRecoveryNotice, sourceCatalogKey, sourceCatalogChanged,
  sourceVisibleSelection, sourceFooterEnabled, sourceGroupAvailable, sourceDeleteCurrent, type SourceDeleteRequest,
  sourceDisplayDomain, sourceGroupRows, sourceGroupKey, sourceGroupChanged, sourceGroupCounts, sourceGroupNameError,
  createSourceGroupCountsCache, resolveSourceCatalogLayerInteractive, resolveSourceFilterSheetLayout,
  sourceMoreMenuActionEnabled, sourceReviewSelectionPolicy, sourceRowActionEligibility, sourceStatusCounts,
  type SourceFilterSheetLayout, type SourceGroupListRow, type SourceGroupCountSummary, type SourceGroupedImportDetailRow,
  type SourceMoreMenuAction, type SourceRecoveryNoticeProjection, type SourceRowActionState, type SourceStatusCounts,
  type SourceCatalogRowData, type SourceCatalogProjection, type SourceFooterAction,
  type SourceFooterState } from '../application/SourceCatalogPolicy';
import { SourceActionDock, sourceActionDockHeight, SourceBatchDockAction, SourceBatchFloatingDock } from './SourceActionDock';
import { SourceCatalogRow, SourceSelectionMark, SourceSelectionRow } from './SourceCatalogRow';
import { SourceCheckReportsView } from './SourceCheckReportsView';
import { SourceCheckSheet } from './SourceCheckSheet';
import { SourceLoginOverlay } from './SourceLoginOverlay';
import { SourceJourneyPageChrome } from './SourceJourneyPageChrome';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';

type SourcePane = 'catalog' | 'groups' | 'group-detail' | 'import' | 'subscriptions' | 'review' | 'editor';
type SourceJourneyMenuAction = SourceMoreMenuAction;
let sourceFocusGeneration: number = 0;

interface SourceRecoveryRef { identity: string; pane: SourcePane; operationId: string; }

interface SourceRecoveryAttempt { operationId: string; retry: boolean; }

function toggleSourceSelection<T>(values: T[], value: T): T[] {
  return values.includes(value) ? values.filter((item: T): boolean => item !== value) : values.concat([value]);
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
  @Prop controlHeight: number = 0;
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

interface SourceDialogBounds {
  readonly width: number;
  readonly height: number;
}

interface SourcePaneSelection {
  readonly pane: SourcePane;
  readonly passive?: boolean;
}

@Component
struct SourceGroupsPane {
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  @Prop identity: string = '';
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop @Watch('syncGroups') catalog: SourceGroupCatalogData | undefined = undefined;
  @Prop @Watch('syncGroups') sources: BookSource[] = [];
  @Prop totalSourceCount: number = 0;
  @Prop selectionCount: number = 0;
  acceptsAction: () => boolean = (): boolean => false;
  onOpenGroupEditor: (groupId: string, nameDraft: string) => void = (): void => {};
  onMutateGroup: (action: SourceGroupAction, groupId?: string, nameDraft?: string) => void = (): void => {};
  onOpenGroupDetail: (groupId: string) => void = (): void => {};
  @State private groupSummary: SourceGroupCountSummary = sourceGroupCounts([], undefined);
  private readonly alertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();

  aboutToAppear(): void {
    this.syncGroups();
  }

  aboutToDisappear(): void {
    this.alertOwner.retire();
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
    const summary = sourceGroupCounts(this.sources, this.catalog);
    this.groupSummary = summary;
    this.groups.syncRows(sourceGroupRows(this.catalog, '', summary), sourceGroupKey, sourceGroupChanged);
  }

  private ungroupedSubtitle(): string {
    if (this.catalog === undefined) return '分组目录不可用';
    return `共 ${this.groupSummary.ungroupedTotal} 个 · 已启用 ${this.groupSummary.ungroupedEnabled} 个`;
  }

  build() {
    List({ space: 10, scroller: this.scroller }) {
      ListItem() {
        Row({ space: 10 }) {
          Text(`自定义分组 · ${this.catalog?.groups.length ?? 0} 组`)
            .fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium).layoutWeight(1)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          SourceActionButton({
            label: '新建分组',
            focusId: 'reader-source-v9-group-create',
            scheme: this.scheme,
            busy: this.busy,
            visualSize: 'small',
            controlHeight: 32,
            primary: true,
            acceptsAction: this.acceptsAction,
            onAction: (): void => this.onOpenGroupEditor('', ''),
          });
        }.width('100%').alignItems(VerticalAlign.Center);
      }
      LazyForEach(this.groups, (group: SourceGroupListRow): void => {
        ListItem() {
          Column({ space: 8 }) {
            Row({ space: 10 }) {
              Stack({ alignContent: Alignment.Center }) {
                ReaderSymbolIcon({
                  symbol: readerUiSymbol('folder'), iconSize: 15,
                  iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
                });
              }
                .width(32).height(32).borderRadius(8).flexShrink(0)
                .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
                .accessibilityLevel('no');
              Column({ space: 2 }) {
                Text(group.name).fontSize(14.5).lineHeight('19fp').fontWeight(FontWeight.Medium)
                  .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontColor(readerAppColor('TOK_INK', this.scheme));
                Text(`共 ${group.count} 个 · 已启用 ${group.enabled} 个`)
                  .fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme));
              }.layoutWeight(1).alignItems(HorizontalAlign.Start);
            }.width('100%').alignItems(VerticalAlign.Center);
            Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
              SourceActionButton({ label: '查看', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
                acceptsAction: this.acceptsAction, onAction: (): void => this.onOpenGroupDetail(group.groupId) });
              SourceActionButton({ label: '重命名', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
                variant: 'subtle', acceptsAction: this.acceptsAction,
                onAction: (): void => this.onOpenGroupEditor(group.groupId, group.name) });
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
      ListItem() {
        Column({ space: 8 }) {
          Text('系统默认').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          Row({ space: 10 }) {
            Stack({ alignContent: Alignment.Center }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('source'), iconSize: 15,
                iconColor: readerAppColor('TOK_MUTED', this.scheme),
              });
            }
              .width(32).height(32).borderRadius(8).flexShrink(0)
              .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
              .accessibilityLevel('no');
            Column({ space: 2 }) {
              Text('未分组书源').fontSize(14.5).lineHeight('19fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_INK', this.scheme));
              Text(this.ungroupedSubtitle()).fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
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
      if (this.selectionCount > 0) {
        ListItem() {
          SourceActionButton({
            label: '移到未分组',
            scheme: this.scheme,
            busy: this.busy,
            actionEnabled: this.selectionCount > 0,
            acceptsAction: this.acceptsAction,
            onAction: (): void => this.onMutateGroup('assign', ''),
          });
        }
      }
    }.width('100%').height('100%').contentEndOffset(16).scrollBar(BarState.Off)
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

interface ImportRecoveryTarget {
  current: (id: string) => boolean;
  present: (receipt: SourceRecoveredImport) => void;
}

@Component
struct SourceImportPane {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  @Prop preferences: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop viewportWidth: number = 0;
  @Prop creating: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop scrollCancelSeq: number = 0;
  private readonly candidateRows = new ReaderArrayDataSource<ImportListRow>();
  private readonly groups = new ReaderArrayDataSource<SourceGroupListRow>();
  private readonly resultRows = new ReaderArrayDataSource<SourceGroupedImportDetailRow>();
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop @Watch('syncGroups') catalog: SourceGroupCatalogData | undefined = undefined;
  @Prop @Watch('resetImportFlow') identity: string = '';
  @Prop focusPrefix: string = '';
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  isCurrent: () => boolean = (): boolean => false;
  acceptsAction: () => boolean = (): boolean => false;
  runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void> = async (): Promise<void> => {};
  captureImportSearchAction: (() => (() => void) | undefined) | undefined = undefined;
  offerSearchAction: (action: (() => void) | undefined) => void = (): void => {};
  onPendingImport: (target: ImportRecoveryTarget) => void = (): void => {};
  onError: (message: string) => void = (): void => {};
  onReturnToCatalog: () => void = (): void => {};

  @State private importMode: number = 0;
  @State private url: string = '';
  @State private draft: string = '';
  @State private subscribeImport: boolean = false;
  @State private name: string = '';
  @State private preview: SourceImportPreview = new SourceImportPreview();
  @State private importStrategy: number = 0;
  @State @Watch('syncGroups') private importGroup: string = '';
  @State private groupDraft: string = '';
  @State @Watch('syncResultRows') private importResult: SourceGroupedImportOutcome | undefined = undefined;
  @State @Watch('syncResultRows') private resultDetailExpanded: boolean = false;
  private resultGeneration: number = 0;
  private importedUrl: string = '';
  private mounted: boolean = false;

  private defaultSourceDraftTemplate(): string {
    return '{\n  "bookSourceName": "",\n  "bookSourceUrl": "",\n  "bookSourceType": 0,\n  "searchUrl": ""\n}';
  }

  aboutToAppear(): void {
    this.mounted = true;
    if (this.creating) {
      this.importMode = 2;
      this.draft = this.defaultSourceDraftTemplate();
    }
    this.syncGroups();
  }

  private syncGroups(): void {
    this.groups.syncRows(sourceGroupRows(this.catalog, this.importGroup), sourceGroupKey, sourceGroupChanged);
  }

  private syncCandidates(): void {
    const selected = new Set(this.preview.includedRows);
    const rows = this.preview.candidates.map((row: SourceImportCandidate): ImportListRow => ({
      generation: this.preview.generation, index: row.index, sourceId: row.sourceId,
      name: row.supported && this.preview.willOverwrite(row.sourceId) ? `${row.name} · 将覆盖已有书源` : row.name,
      supported: row.supported, included: selected.has(row.index),
    }));
    this.candidateRows.syncRows(rows, (row: ImportListRow): string => `candidate:${row.index}:${row.sourceId}`,
      (a: ImportListRow, b: ImportListRow): boolean => a.generation !== b.generation ||
        a.name !== b.name || a.included !== b.included || a.supported !== b.supported);
  }

  private syncResultRows(): void {
    const view = this.preview.resultView(this.importResult, this.creating);
    const rows = view?.hasDetails === true && this.resultDetailExpanded
      ? projectGroupedImportDetailRows(this.importResult, ++this.resultGeneration)
      : [];
    this.resultRows.syncRows(
      rows,
      (row: SourceGroupedImportDetailRow): string => `result:${row.index}:${row.sourceId}`,
      (a: SourceGroupedImportDetailRow, b: SourceGroupedImportDetailRow): boolean =>
        a.generation !== b.generation || a.title !== b.title || a.statusLabel !== b.statusLabel || a.failed !== b.failed,
    );
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.preview.replace([]);
  }

  private async previewImport(orchestrator: SourceOrchestrator): Promise<void> {
    const provider = this.importMode === 1 ? this.url.trim() : '';
    const text = this.importMode === 2 ? this.draft : await orchestrator.fetchDocument(this.identity, provider);
    if (text === undefined || !this.mounted || orchestrator !== this.host()) return;
    await this.bindImportPreview(orchestrator, text, provider);
  }

  private async bindImportPreview(orchestrator: SourceOrchestrator, text?: string, provider?: string): Promise<void> {
    const generation = this.preview.generation;
    const snapshot = await orchestrator.readImportTargets(this.identity);
    if (!this.mounted || this.host() !== orchestrator || generation !== this.preview.generation || !snapshot) return;
    const rows = text === undefined ? this.preview.candidates : orchestrator.sourceDocument(text, this.creating);
    this.preview.replace(rows, snapshot);
    this.syncCandidates();
    if (provider !== undefined) this.importedUrl = provider;
    this.importResult = undefined;
    this.resultDetailExpanded = false;
  }

  private async finishImport(orchestrator: SourceOrchestrator): Promise<void> {
    if (!this.mounted || !this.preview.canImport()) return;
    const strategy: SourceImportGroupStrategy = this.importStrategy === 0 ? 'preserve' : this.importStrategy === 1 ? 'fill' : 'all';
    const search = this.captureImportSearchAction?.();
    const generation = this.preview.generation;
    const result = await orchestrator.commitImport(this.identity, this.preview.commitRequest({
      strategy,
      groupId: this.importGroup,
      groupName: this.groupDraft,
      creating: this.creating,
      subscribe: this.subscribeImport,
      subscriptionName: this.name,
      subscriptionUrl: this.importedUrl,
    }));
    const current = (): boolean => this.mounted && this.isCurrent() && orchestrator === this.host() &&
      generation === this.preview.generation;
    if (!current()) return;
    if (result === undefined) {
      const id = orchestrator.current().original?.operationId;
      if (id !== undefined && this.preview.ownsRecovery(id)) {
        this.onPendingImport({
          current: (operationId: string): boolean => current() && this.preview.ownsRecovery(operationId),
          present: (receipt: SourceRecoveredImport): void => {
            if (current() && this.preview.acceptRecovery(receipt)) this.showImportResult(receipt, search);
          },
        });
      }
      return;
    }
    this.preview.retainFailures(result.outcome);
    this.showImportResult(result, search);
  }

  private showImportResult(result: SourceCommitImportOutcome, search?: () => void): void {
    const view = this.preview.resultView(result.outcome, this.creating);
    if (result.subscriptionSaved) this.subscribeImport = false;
    this.importResult = result.outcome;
    this.resultDetailExpanded = view?.expandDetails === true;
    this.offerSearchAction(view?.offerSearch === true ? search : undefined);
    if (result.warningMessage !== undefined) this.onError(result.warningMessage);
  }

  private async runPreImportChecks(): Promise<void> {
    const orchestrator = this.host();
    if (!this.mounted || orchestrator === undefined || this.busy || !this.acceptsAction()) return;
    const identity = this.identity;
    const options: SourceV9CheckOptions = { mode: 'search', levels: ['L1', 'L2'], keyword: '' };
    await this.preview.check(
      (): boolean => this.mounted && this.identity === identity && this.isCurrent() && this.host() === orchestrator,
      (row: SourceImportCandidate, active: () => boolean, stage: (value: string) => void): Promise<SourceCheckOutcome | undefined> =>
        orchestrator.check(identity, row.sourceId, options, active, stage, row.bookSource));
  }

  private clearPreview(): void {
    this.preview.replace([]);
    this.syncCandidates();
  }

  private importStep(): number {
    return this.preview.importStep(this.importResult);
  }

  private canParseInput(): boolean {
    if (this.importMode === 0) return true;
    return this.importMode === 1 ? this.url.trim().length > 0 : this.draft.trim().length > 0;
  }

  private resetImportFlow(): void {
    this.url = '';
    this.draft = this.creating ? this.defaultSourceDraftTemplate() : '';
    this.subscribeImport = false;
    this.name = '';
    this.importStrategy = 0;
    this.importGroup = '';
    this.groupDraft = '';
    this.importedUrl = '';
    this.clearPreview();
    this.importResult = undefined;
    this.resultDetailExpanded = false;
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

  @Builder
  private importFloatingDock() {
    if (this.importStep() === 3) {
      SourceActionDock({
        preferences: this.preferences,
        scheme: this.scheme,
        primaryLabel: '完成',
        primaryFocusId: 'reader-source-v9-import-return',
        primaryIcon: 'check',
        primaryEnabled: !this.busy,
        showCircle: true,
        circleFocusId: 'reader-source-v9-import-restart',
        circleLabel: this.preview.resultView(this.importResult, this.creating)?.retryable === true ? '重新预览失败项' : '继续导入',
        circleIcon: this.preview.resultView(this.importResult, this.creating)?.retryable === true ? 'refresh' : 'plus',
        circleEnabled: !this.busy,
        circleOnLeft: true,
        viewportWidth: this.viewportWidth,
        horizontalGutter: false,
        onPrimary: (): void => { if (this.acceptsAction()) this.onReturnToCatalog(); },
        onCircle: (): void => {
          if (!this.acceptsAction() || this.importResult === undefined) return;
          if (this.preview.resultView(this.importResult, this.creating)?.retryable !== true) this.resetImportFlow();
          else void this.runTask((host): Promise<void> => this.bindImportPreview(host));
        },
      });
    } else if (this.importStep() === 1) {
      SourceActionDock({
        preferences: this.preferences,
        scheme: this.scheme,
        primaryLabel: '解析书源',
        primaryFocusId: this.importMode === 0 ? 'reader-source-v9-import-file-next' : 'reader-source-v9-import-parse',
        primaryIcon: 'chevronRight',
        primaryIconAfter: true,
        primaryEnabled: this.canParseInput() && !this.busy,
        showCircle: false,
        viewportWidth: this.viewportWidth,
        horizontalGutter: false,
        onPrimary: (): void => {
          if (this.acceptsAction() && this.canParseInput()) {
            void this.runTask((host): Promise<void> => this.previewImport(host));
          }
        },
      });
    } else {
      SourceActionDock({
        preferences: this.preferences,
        scheme: this.scheme,
        primaryLabel: this.creating ? '创建书源' : `导入已选 (${this.preview.includedRows.length})`,
        primaryFocusId: 'reader-source-v9-import-commit',
        primaryIcon: 'check',
        primaryEnabled: this.preview.canImport() && !this.busy,
        showCircle: true,
        circleFocusId: 'reader-source-v9-import-back',
        circleLabel: '上一步',
        circleIcon: 'back',
        circleEnabled: !this.preview.checking && !this.busy,
        circleOnLeft: true,
        viewportWidth: this.viewportWidth,
        horizontalGutter: false,
        onPrimary: (): void => {
          if (this.acceptsAction()) void this.runTask((host): Promise<void> => this.finishImport(host));
        },
        onCircle: (): void => {
          if (!this.preview.checking && this.acceptsAction()) this.clearPreview();
        },
      });
    }
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      List({ space: 10, scroller: this.scroller }) {
        ListItem() {
          Column({ space: 10 }) {
            this.importStepper();
            if (this.importStep() === 3 && this.importResult !== undefined) {
              Column({ space: 12 }) {
                Stack({ alignContent: Alignment.Center }) {
                  ReaderSymbolIcon({
                    symbol: readerUiSymbol(this.preview.resultView(this.importResult, this.creating)?.failed === true ? 'info' : 'check'), iconSize: 20,
                    iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
                  });
                }.width(44).height(44).borderRadius(22).backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme));
                Text(this.preview.resultView(this.importResult, this.creating)?.title ?? '')
                  .fontSize(17).lineHeight('23fp').fontWeight(600)
                  .fontColor(readerAppColor('TOK_INK', this.scheme));
                Row({ space: 10 }) {
                  Column({ space: 2 }) {
                    Text(`${this.importResult.addedCount}`).fontSize(20).lineHeight('25fp').fontWeight(FontWeight.Bold)
                      .fontFeature('"tnum" 1').fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
                    Text('新增').fontSize(12).lineHeight('16fp').fontColor(readerAppColor('TOK_MUTED', this.scheme));
                  }.layoutWeight(1).padding({ top: 10, bottom: 10 }).borderRadius(10)
                    .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme)).alignItems(HorizontalAlign.Center);
                  Column({ space: 2 }) {
                    Text(`${this.importResult.updatedCount}`).fontSize(20).lineHeight('25fp').fontWeight(FontWeight.Bold)
                      .fontFeature('"tnum" 1').fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
                    Text('更新').fontSize(12).lineHeight('16fp').fontColor(readerAppColor('TOK_MUTED', this.scheme));
                  }.layoutWeight(1).padding({ top: 10, bottom: 10 }).borderRadius(10)
                    .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme)).alignItems(HorizontalAlign.Center);
                }.width('100%');
                Text(`新增 ${this.importResult.addedCount} · 更新 ${this.importResult.updatedCount} · 失败 ${this.importResult.failedCount}`)
                  .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme));
              }.id('reader-source-v9-import-result').width('100%').padding(20).borderRadius(14)
                .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
                .alignItems(HorizontalAlign.Center);
              if (this.preview.resultView(this.importResult, this.creating)?.hasDetails === true) {
                Button({ type: ButtonType.Normal, stateEffect: false }) {
                  Row() {
                    Text(`导入详情 (${this.importResult.results.length})`)
                      .fontSize(13).lineHeight('18fp').fontWeight(600).layoutWeight(1)
                      .fontColor(readerAppColor('TOK_INK', this.scheme));
                    ReaderSymbolIcon({
                      symbol: readerUiSymbol(this.resultDetailExpanded ? 'chevronUp' : 'chevronDown'), iconSize: 14,
                      iconColor: readerAppColor('TOK_MUTED', this.scheme),
                    });
                  }.width('100%').padding({ left: 14, right: 14, top: 12, bottom: 12 }).alignItems(VerticalAlign.Center);
                }
                  .width('100%').borderRadius(14)
                  .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                  .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
                  .onClick((): void => { this.resultDetailExpanded = !this.resultDetailExpanded; });
              }
            } else if (this.importStep() === 1) {
              if (this.creating) {
                Text('填写一个小说或漫画书源的 JSON。书源名称和公开 HTTP(S) 地址必填，已有地址不能重复创建。')
                  .fontSize(14).lineHeight('20fp').fontColor(readerAppColor('TOK_INK', this.scheme));
              } else {
                Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(16) } }) {
                  ForEach([0, 1, 2], (index: number): void => {
                    ReaderButton({
                      label: index === 0 ? '本地文件' : index === 1 ? '在线链接' : '粘贴 JSON',
                      focusId: `reader-source-v9-import-origin-${index === 0 ? 'file' : index === 1 ? 'url' : 'paste'}`,
                      variant: this.importMode === index ? 'primary' : 'subtle',
                      visualSize: 'small',
                      scheme: this.scheme,
                      selectionSemantic: true, primary: this.importMode === index,
                      actionEnabled: !this.busy,
                      onAction: (): void => { if (this.acceptsAction()) this.importMode = index; },
                    });
                  }, (index: number): string => `${index}:${this.importMode}:${this.busy}:${this.scheme}`);
                }.width('100%');
              }
              if (this.importMode === 0) {
                Button({ type: ButtonType.Normal, stateEffect: false }) {
                  Column({ space: 6 }) {
                    Stack({ alignContent: Alignment.Center }) {
                      ReaderSymbolIcon({
                        symbol: readerUiSymbol('import'), iconSize: 18,
                        iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
                      });
                    }.width(36).height(36).borderRadius(18).backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme));
                    Text('选择本地书源文件').fontSize(13.5).lineHeight('18fp').fontWeight(600)
                      .fontColor(readerAppColor('TOK_INK', this.scheme));
                    Text('支持 .json / .txt 格式').fontSize(12).lineHeight('16fp')
                      .fontColor(readerAppColor('TOK_MUTED', this.scheme));
                  }.width('100%').padding(16).alignItems(HorizontalAlign.Center);
                }
                  .id('reader-source-v9-import-file')
                  .width('100%').borderRadius(14)
                  .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                  .border({ width: 1, style: BorderStyle.Dashed, color: readerAppColor('TOK_PRIMARY_BORDER', this.scheme) })
                  .enabled(!this.busy)
                  .onClick((): void => {
                    if (this.acceptsAction()) void this.runTask((host): Promise<void> => this.previewImport(host));
                  });
              } else if (this.importMode === 1) {
                TextInput({ text: this.url, placeholder: 'https://…' }).enabled(!this.busy)
                  .height(resolveSourceControlHeight('formInput', this.fontScale))
                  .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
                  .fontSize(14)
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
                }.width('100%').padding({ left: 12, right: 12, top: 8, bottom: 8 }).borderRadius(SOURCE_FORM_INPUT_RADIUS)
                  .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                  .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
                if (this.subscribeImport) {
                  TextInput({ text: this.name, placeholder: '订阅名称（选填）' })
                    .height(resolveSourceControlHeight('formInput', this.fontScale))
                    .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
                    .fontSize(14)
                    .fontColor(readerAppColor('TOK_INK', this.scheme))
                    .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
                    .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
                    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
                    .onChange((value: string): void => { this.name = value; });
                }
              } else {
                TextArea({ text: this.draft, placeholder: '书源 JSON' }).height(180)
                  .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding(12).fontSize(14)
                  .fontColor(readerAppColor('TOK_INK', this.scheme))
                  .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
                  .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
                  .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
                  .onChange((value: string): void => { this.draft = value; });
              }
            } else {
              Column() {
                Text(`静态校验 · 共 ${this.preview.candidates.length} 项`)
                  .fontSize(14).lineHeight('20fp').fontWeight(FontWeight.Medium)
                  .fontColor(readerAppColor('TOK_INK', this.scheme));
              }.id('reader-source-v9-import-review').width('100%').alignItems(HorizontalAlign.Start).padding({ top: 6, bottom: 4 });
            }
          }.width('100%').alignItems(HorizontalAlign.Start);
        }
        if (this.importStep() === 3 && this.resultDetailExpanded &&
          this.preview.resultView(this.importResult, this.creating)?.hasDetails === true) {
          LazyForEach(this.resultRows, (row: SourceGroupedImportDetailRow): void => {
            ListItem() {
              Row({ space: 8 }) {
                Text(row.title).fontSize(12).lineHeight('16fp').layoutWeight(1)
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontColor(readerAppColor('TOK_INK', this.scheme));
                Text(row.statusLabel)
                  .fontSize(12).lineHeight('16fp').flexShrink(0)
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontColor(readerAppColor(row.failed ? 'TOK_DANGER' : 'TOK_MUTED', this.scheme));
              }
                .width('100%')
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .borderRadius(12)
                .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
            }
          }, (row: SourceGroupedImportDetailRow): string => this.resultRows.renderKey(row));
        }
        if (this.importStep() === 2) {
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
                .enabled(row.supported && !this.busy && !this.preview.checking)
                .onClick((): void => {
                  if (!this.mounted || this.busy || !this.acceptsAction()) return;
                  this.preview.toggle(row.generation, row.index);
                  this.syncCandidates();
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
                  .height(resolveSourceControlHeight('formInput', this.fontScale))
                  .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
                  .fontSize(14)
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
              SourceActionButton({
                label: '导入前检测',
                scheme: this.scheme,
                busy: this.busy,
                variant: 'tonal',
                actionEnabled: this.preview.canImport(),
                acceptsAction: this.acceptsAction,
                onAction: (): void => { void this.runPreImportChecks(); },
              });
              if (this.preview.error.length > 0) {
                ReaderPageState({ variant: 'inline', message: this.preview.error, padded: false });
              }
              if (this.preview.reports.length > 0 || this.preview.checking) {
                SourceCheckReportsView({ scheme: this.scheme, checkStage: this.preview.stage, reports: this.preview.reports });
              }
            }.width('100%').alignItems(HorizontalAlign.Start);
          }
        }
      }.width('100%').height('100%').contentEndOffset(92).cachedCount(8).scrollBar(BarState.Off)
        .onDidScroll((): void => this.onDetailScroll());
      Column() {
        this.importFloatingDock();
      }.width('100%').padding({ bottom: 18 }).hitTestBehavior(HitTestMode.Default);
    }.id('reader-source-v9-import').width('100%').height('100%');
  }
}

@Component
struct SourceSubscriptionsPane {
  scroller: Scroller = new Scroller();
  onDetailScroll: () => void = (): void => {};
  @Prop scheme: string = 'day';
  @Prop busy: boolean = false;
  @Prop blocked: boolean = false;
  @Prop @Watch('syncSubscriptions') subscriptions: ManagedRuleSubscription[] = [];
  @Prop subscriptionsLoading: boolean = false;
  @Prop subscriptionsLoaded: boolean = false;
  @Prop loadFailed: boolean = false;
  @Prop loadErrorMessage: string = '';
  private readonly sourceRows = new ReaderArrayDataSource<ManagedRuleSubscription>();
  private readonly replaceRows = new ReaderArrayDataSource<ManagedRuleSubscription>();
  @State private sourceCount: number = 0;
  @State private replaceCount: number = 0;
  @State private enabledCount: number = 0;
  @State private sourceEnabledCount: number = 0;
  @State private replaceEnabledCount: number = 0;
  @Prop identity: string = '';
  @Prop focusPrefix: string = '';
  acceptsAction: () => boolean = (): boolean => false;
  runTask: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void> = async (): Promise<void> => {};
  onOpenSubscriptionEditor: (sub?: ManagedRuleSubscription) => void = (): void => {};
  onCheckSubscriptions: (rows: ManagedRuleSubscription[]) => void = (): void => {};
  onRetryLoad: () => void = (): void => {};

  private readonly alertOwner: ReaderNativeAlertOwner = new ReaderNativeAlertOwner();

  aboutToDisappear(): void {
    this.alertOwner.retire();
  }

  aboutToAppear(): void {
    this.syncSubscriptions();
  }

  private syncSubscriptions(): void {
    const sourceSubs = this.subscriptions.filter((row: ManagedRuleSubscription): boolean => row.type !== 2);
    const replaceSubs = this.subscriptions.filter((row: ManagedRuleSubscription): boolean => row.type === 2);
    this.sourceCount = sourceSubs.length;
    this.replaceCount = replaceSubs.length;
    this.sourceEnabledCount = sourceSubs.filter((row: ManagedRuleSubscription): boolean => row.autoUpdate).length;
    this.replaceEnabledCount = replaceSubs.filter((row: ManagedRuleSubscription): boolean => row.autoUpdate).length;
    this.enabledCount = this.sourceEnabledCount + this.replaceEnabledCount;
    const keyOf = (row: ManagedRuleSubscription): string => String(row.id);
    const changed = (a: ManagedRuleSubscription, b: ManagedRuleSubscription): boolean => a.name !== b.name || a.url !== b.url ||
      a.autoUpdate !== b.autoUpdate || a.type !== b.type || a.customOrder !== b.customOrder || a.update !== b.update;
    this.sourceRows.syncRows(sourceSubs, keyOf, changed);
    this.replaceRows.syncRows(replaceSubs, keyOf, changed);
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

  @Builder
  private subscriptionCard(sub: ManagedRuleSubscription) {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Column({ space: 3 }) {
          Row({ space: 6 }) {
            Text(sub.name).fontSize(15).lineHeight('20fp').fontWeight(FontWeight.Medium).layoutWeight(1)
              .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor(sub.autoUpdate ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
            Text(sub.type === 2 ? '替换规则订阅' : '书源订阅')
              .fontSize(11).lineHeight('15fp').halfLeading(true).fontWeight(FontWeight.Medium)
              .padding({ left: 7, right: 7, top: 2, bottom: 2 }).borderRadius(999)
              .fontColor(readerAppColor(sub.type === 2 ? 'TOK_ACCENT' : 'TOK_PRIMARY_DARK', this.scheme))
              .backgroundColor(readerAppColor(sub.type === 2 ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT', this.scheme));
          }.width('100%').alignItems(VerticalAlign.Center);
          Text(sourceDisplayDomain(sub.url) || sub.url)
            .fontSize(11.5).lineHeight('15fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          if (!sub.autoUpdate) {
            Row({ space: 6 }) {
              StatusBadge({ status: 'paused', text: '已停用', label: '已停用自动检查' }).flexShrink(0);
              Text('已停用自动检查，批量检查将跳过，仍可手动查看更新')
                .layoutWeight(1)
                .fontSize(11).lineHeight('15fp').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.width('100%').alignItems(VerticalAlign.Center).padding({ top: 2 });
          }
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({ value: sub.autoUpdate, accessibilityLabel: `启用订阅 ${sub.name}`, inputIdentity: `${this.focusPrefix}:subscription:${sub.id}`,
          actionEnabled: !this.busy && !this.blocked, isBusy: this.busy,
          onToggle: (autoUpdate: boolean): void => {
            if (!this.acceptsAction() || this.blocked) return;
            void this.runTask(async (host): Promise<void> => {
              await host.saveSubscription(this.identity, { id: sub.id, name: sub.name, url: sub.url, type: sub.type,
                customOrder: sub.customOrder, autoUpdate });
            });
          } });
      }.width('100%').alignItems(VerticalAlign.Top);
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
        SourceActionButton({ label: '查看更新', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32,
          acceptsAction: this.acceptsAction, onAction: (): void => this.onCheckSubscriptions([sub]) });
        SourceActionButton({ label: '编辑', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32, variant: 'subtle',
          acceptsAction: this.acceptsAction,
          onAction: (): void => this.onOpenSubscriptionEditor(sub) });
        SourceActionButton({ label: '删除', scheme: this.scheme, busy: this.busy, visualSize: 'small', controlHeight: 32, variant: 'danger',
          acceptsAction: this.acceptsAction,
          onAction: (): void => this.confirmDeleteSubscription(sub) });
      }.width('100%');
    }.width('100%').padding(12).borderRadius(14).alignItems(HorizontalAlign.Start)
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
  }

  build() {
    List({ space: 10, scroller: this.scroller }) {
      if (this.subscriptionsLoading && !this.subscriptionsLoaded && this.subscriptions.length === 0) {
        ListItem() {
          Column() {
            ReaderPageState({
              loading: true,
              title: '正在加载订阅',
              message: '正在读取书源与替换规则订阅...',
            });
          }.width('100%').borderRadius(14)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
        }
      } else if (!this.subscriptionsLoaded && this.loadFailed && this.subscriptions.length === 0) {
        ListItem() {
          Column() {
            ReaderPageState({
              loading: false,
              title: '订阅加载失败',
              message: this.loadErrorMessage.length > 0 ? this.loadErrorMessage : '无法读取订阅列表，请稍后重试。',
              actionLabel: '重新读取',
              actionEnabled: !this.busy && !this.subscriptionsLoading,
              onAction: (): void => {
                if (this.acceptsAction() && !this.busy && !this.subscriptionsLoading) {
                  this.onRetryLoad();
                }
              },
            });
          }.width('100%').borderRadius(14)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
        }
      } else if (this.subscriptions.length === 0) {
        ListItem() {
          Column() {
            ReaderPageState({
              loading: false,
              title: '暂无订阅',
              message: '添加书源订阅或替换规则订阅后，可统一检查更新并应用变更。',
              actionLabel: '新建订阅',
              actionEnabled: !this.busy && !this.blocked,
              onAction: (): void => {
                if (this.acceptsAction() && !this.busy && !this.blocked) {
                  this.onOpenSubscriptionEditor(undefined);
                }
              },
            });
          }.width('100%').borderRadius(14)
            .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
        }
      } else {
        if (this.loadFailed) {
          ListItem() {
            ReaderPageState({
              variant: 'inline',
              padded: false,
              title: '订阅列表刷新失败',
              message: this.loadErrorMessage.length > 0 ? this.loadErrorMessage : '无法读取最新订阅列表，已保留已确认的订阅，请重新读取。',
              actionLabel: '重新读取',
              actionEnabled: !this.busy && !this.subscriptionsLoading,
              onAction: (): void => {
                if (this.acceptsAction() && !this.busy && !this.subscriptionsLoading) {
                  this.onRetryLoad();
                }
              },
            });
          }
        }
        ListItem() {
          Column({ space: 8 }) {
            Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
              SourceActionButton({
                label: '新建订阅',
                scheme: this.scheme,
                busy: this.busy,
                primary: true,
                acceptsAction: this.acceptsAction,
                onAction: (): void => this.onOpenSubscriptionEditor(undefined),
              });
              SourceActionButton({
                label: '检查启用的订阅',
                focusId: 'reader-source-v9-subscription-check-all',
                scheme: this.scheme,
                busy: this.busy,
                actionEnabled: this.enabledCount > 0,
                acceptsAction: this.acceptsAction,
                onAction: (): void => {
                  this.onCheckSubscriptions(this.subscriptions.filter((sub: ManagedRuleSubscription): boolean => sub.autoUpdate));
                },
              });
            }.width('100%');
            Text(`书源订阅 ${this.sourceCount} · 替换规则订阅 ${this.replaceCount} · 已启用 ${this.enabledCount}/${this.subscriptions.length}`)
              .fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1')
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          }.width('100%').alignItems(HorizontalAlign.Start);
        }
        if (this.sourceCount > 0) {
          ListItem() {
            Row({ space: 8 }) {
              Text('书源订阅')
                .fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_INK', this.scheme));
              Text(`共 ${this.sourceCount} 项 · 已启用 ${this.sourceEnabledCount} 项`)
                .fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.width('100%').padding({ top: 4 }).alignItems(VerticalAlign.Center);
          }
          LazyForEach(this.sourceRows, (sub: ManagedRuleSubscription): void => {
            ListItem() {
              this.subscriptionCard(sub);
            }
          }, (sub: ManagedRuleSubscription): string => this.sourceRows.renderKey(sub));
        }
        if (this.replaceCount > 0) {
          ListItem() {
            Row({ space: 8 }) {
              Text('替换规则订阅')
                .fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_INK', this.scheme));
              Text(`共 ${this.replaceCount} 项 · 已启用 ${this.replaceEnabledCount} 项`)
                .fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.width('100%').padding({ top: 4 }).alignItems(VerticalAlign.Center);
          }
          LazyForEach(this.replaceRows, (sub: ManagedRuleSubscription): void => {
            ListItem() {
              this.subscriptionCard(sub);
            }
          }, (sub: ManagedRuleSubscription): string => this.replaceRows.renderKey(sub));
        }
      }
    }.width('100%').height('100%').contentEndOffset(16).scrollBar(BarState.Off)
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
  @Prop reduceMotion: boolean = false;
  @Prop scrollCancelSeq: number = 0;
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
    const selectable = new Set(sourceReviewSelectionPolicy(review).selectableIds);
    const rows = review?.changes.map((row: RuleSourceChange): ReviewListRow => ({
      generation: this.reviewGeneration, subscription: review.subscription.id, sourceId: row.sourceId, name: row.name, kind: row.kind,
      selectable: selectable.has(row.sourceId),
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
    this.reviewIds = sourceReviewSelectionPolicy(review).defaultSelectedIds;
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
            if (row.selectable) {
              SourceSelectionRow({
                scheme: this.scheme, reduceMotion: this.reduceMotion, scrollCancelSeq: this.scrollCancelSeq,
                label: `${row.name} · ${this.reviewLabel(row.kind)}`, selected: row.selected,
                busy: this.busy, acceptsAction: this.acceptsAction,
                onSelect: (): void => {
                  if (this.busy || !this.acceptsAction() || this.reviewGeneration !== row.generation ||
                    this.activeReview()?.subscription.id !== row.subscription) return;
                  this.reviewIds = toggleSourceSelection(this.reviewIds, row.sourceId);
                },
              });
            } else {
              Text(`${row.name} · ${this.reviewLabel(row.kind)}`).fontSize(14).lineHeight('19fp').layoutWeight(1)
                .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor('TOK_INK', this.scheme))
                .width('100%').padding(12).borderRadius(12)
                .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
            }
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
    }.width('100%').height('100%').contentEndOffset(16).scrollBar(BarState.Off)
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
        .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding(12).fontSize(14)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.draft = value; });
      SourceActionButton({ label: '保存', scheme: this.scheme, busy: this.busy,
        acceptsAction: this.acceptsAction, onAction: (): void => this.onSave(this.sourceId, this.draft) });
    }.width('100%');
  }
}

@Component
struct SourceFilterSheetGroupRow {
  @Prop label: string = '';
  @Prop subtitle: string = '';
  @Prop groupId: string = '';
  @Link activeGroup: string;
  @Prop rowEnabled: boolean = true;
  @Prop scheme: string = 'day';
  @Prop iconKind: ReaderUiSymbolKind = 'folder';
  onSelect: () => void = (): void => {};

  private isSelected(): boolean {
    return this.activeGroup === this.groupId;
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 10 }) {
        Stack({ alignContent: Alignment.Center }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.iconKind), iconSize: 15,
            iconColor: readerAppColor(this.isSelected() ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
          });
        }
          .width(30).height(30).borderRadius(8).flexShrink(0)
          .backgroundColor(readerAppColor(this.isSelected() ? 'TOK_PRIMARY_SOFT' : 'TOK_SURFACE_FIELD', this.scheme))
          .accessibilityLevel('no');
        Column({ space: 2 }) {
          Text(this.label).fontSize(13.5).lineHeight('18fp').fontWeight(this.isSelected() ? 600 : FontWeight.Medium)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontColor(readerAppColor(this.isSelected() ? 'TOK_PRIMARY_DARK' : 'TOK_INK', this.scheme));
          Text(this.subtitle).fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1')
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        if (this.isSelected()) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('check'), iconSize: 15,
            iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
          });
        }
      }.width('100%').padding({ left: 12, right: 12, top: 8, bottom: 8 }).alignItems(VerticalAlign.Center);
    }
      .width('100%').constraintSize({ minHeight: 48 })
      .backgroundColor(readerAppColor(this.isSelected() ? 'TOK_PRIMARY_SOFT' : 'TOK_CARD_BG', this.scheme))
      .enabled(this.rowEnabled)
      .onClick((): void => this.onSelect());
  }
}

interface SourceSelectedFilterTagParams {
  label: string;
  onRemove: () => void;
}

interface SourceCatalogViewportParams {
  readonly interactive: boolean;
}

interface SourceFooterVeilSlot {
  readonly paint: ReaderFloatingFooterVeilPaint;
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
  private importRecovery: ImportRecoveryTarget | undefined;
  @State private pane: SourcePane = 'catalog';
  @State private underPane: SourcePane | undefined = undefined;
  @State private press: ReaderPressTarget | undefined = undefined;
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
  @State private quickGroupCreateOpen: boolean = false;
  @State private reopenFilterAfterQuickGroup: boolean = false;
  @State private quickGroupDraft: string = '';
  @State private editingGroup: string | undefined = undefined;
  @State private groupDraft: string = '';
  @State private subscriptionDialogOpen: boolean = false;
  @State private subscriptionName: string = '';
  @State private subscriptionUrl: string = '';
  @State private replacementSubscription: boolean = false;
  @State private editingSubscription: ManagedRuleSubscription | undefined = undefined;
  @State private more: boolean = false;
  @State @Watch('syncGroupFilter') private groupQuery: string = '';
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
  private mounted: boolean = false;
  private projectingRows: boolean = false;
  private preImportSourceIds: string[] = [];
  private pendingScrollSourceId: string = '';
  private paneTimer: number | undefined = undefined;
  private paneAnimator: AnimatorResult | undefined = undefined;
  private unsubscribe: (() => void) | undefined;
  private readonly listScroller: Scroller = new Scroller();
  private readonly detailScroller: Scroller = new Scroller();
  private readonly catalogBlurAttachment: ReaderTopBlurAttachment = new ReaderTopBlurAttachment();
  private readonly rows = new ReaderArrayDataSource<SourceCatalogRowData>();
  private readonly filterGroups = new ReaderArrayDataSource<SourceGroupRecord>();
  private readonly cachedGroupCounts = createSourceGroupCountsCache();
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();
  private lastToastRevision: number | undefined = undefined;
  private projection: SourceCatalogProjection = { rows: [], selected: [], enable: [], disable: [] };
  @State private viewportWidth: number = 0;
  @State private catalogViewportHeight: number = 0;
  @State private canEnable: boolean = false;
  @State private canDisable: boolean = false;
  @State private creating: boolean = false;
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  private readonly focus = `source-back:${++sourceFocusGeneration}`;

  aboutToAppear(): void {
    this.mounted = true;
    const initialSnapshot = this.showingTools ? this.presentation.snapshot().tools : this.presentation.snapshot().management;
    this.lastToastRevision = initialSnapshot.statusRevision ?? 0;
    this.unsubscribe = this.presentation.observe((view: SourceJourneySnapshot): void => {
      if (this.host() === undefined) return;
      this.view = view;
      this.syncGroupFilter();
      this.projectRows();
      const nextSnapshot = this.showingTools ? view.tools : view.management;
      const revision = nextSnapshot.statusRevision;
      if (nextSnapshot.statusKind === 'success' && nextSnapshot.statusMessage.trim().length > 0 &&
        revision !== undefined && revision !== this.lastToastRevision) {
        this.lastToastRevision = revision;
        this.showSuccessToast(nextSnapshot.statusMessage);
      }
    });
    const back = (): boolean => this.consumeBack();
    if (this.showingTools) this.onToolsTemporaryBackBridge?.(back, this.identity);
    else this.onTemporaryBackBridge(back, this.identity);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.press = undefined;
    this.underPane = undefined;
    this.importRecovery = undefined;
    this.transientFeedback.reset();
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
    if (this.busy || !this.inputEnabled) this.press = undefined;
    if (this.mounted && !this.projectingRows) this.projectRows();
  }

  private bottomSafeInset(): number {
    this.metricsRevision;
    const metrics = ReaderWindowCoordinator.metrics();
    return Math.max(readerInteractiveSafeBottom(metrics), readerStableInteractiveSafeBottom(metrics));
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
    this.transitionTo(next);
  }

  // Navigation intents and accepted asynchronous results share the same visual owner.
  // An accepted editor/review result is delivered while run() still owns the busy flag.
  private transitionTo(next: SourcePane): void {
    if (!this.mounted || this.paneMoving || this.pane === next) return;
    this.press = undefined;
    const previous = this.pane;
    const popping = next === 'catalog' || previous === 'group-detail' && next === 'groups' ||
      previous === 'review' && next === 'subscriptions';
    const actor = popping ? previous : next;
    if (actor !== 'groups' && actor !== 'group-detail' && actor !== 'import') {
      ++this.paneRevision;
      this.clearPaneTimer();
      this.underPane = undefined;
      this.setPane(next);
      return;
    }
    this.clearPaneTimer();
    const revision = ++this.paneRevision;
    const active = (): boolean => this.mounted && revision === this.paneRevision;
    const finish = (): void => {
      if (!active() || !this.paneMoving) return;
      this.paneMoving = false;
      this.clearPaneTimer();
      this.underPane = undefined;
      this.paneCoverage = 1;
      if (popping) this.setPane(next);
    };
    this.paneMoving = true;
    this.underPane = popping ? next : previous;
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
    if (this.pane === 'import' && next !== 'import') {
      this.importRecovery = undefined;
      this.creating = false;
    }
    if (this.pane === 'groups' && next !== 'groups') {
      this.editingGroup = undefined;
      this.groupDraft = '';
      if (!this.batch) this.selection = [];
    }
    if (this.pane === 'subscriptions' && next !== 'subscriptions') {
      this.subscriptionDialogOpen = false;
      this.editingSubscription = undefined;
      this.subscriptionName = '';
      this.subscriptionUrl = '';
    }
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
    if (next === 'subscriptions') void this.host()?.loadSubscriptions(this.identity, this.snapshot().statusRevision);
  }

  private publishBack(): void {
    if (!this.showingTools) {
      this.onBackPreviewBlocked(this.pane !== 'catalog' || this.groupPanel || this.quickGroupCreateOpen ||
        this.editingGroup !== undefined || this.subscriptionDialogOpen ||
        this.more || this.batch || this.rowActionSource !== undefined || this.pendingDelete !== undefined ||
        this.checkIds.length > 0 || this.login !== undefined);
    }
  }

  private consumeBack(): boolean {
    if (!this.current()) return false;
    if (this.login !== undefined) { this.closeLogin(); return true; }
    if (this.pendingDelete !== undefined) { this.closeDeleteConfirm(); return true; }
    if (this.quickGroupCreateOpen) { this.closeQuickGroupCreate(); return true; }
    if (this.editingGroup !== undefined) {
      if (!this.busy) this.closeGroupEditor();
      return true;
    }
    if (this.subscriptionDialogOpen) {
      if (!this.busy) this.closeSubscriptionEditor();
      return true;
    }
    if (this.rowActionSource !== undefined) { this.rowActionSource = undefined; this.publishBack(); return true; }
    if (this.checkIds.length > 0) {
      if (!this.busy && !this.checkBusy) this.closeCheck();
      return true;
    }
    if (this.groupPanel || this.more) {
      this.groupPanel = false;
      this.more = false;
      this.publishBack();
      return true;
    }
    if (this.busy || this.paneMoving) return true;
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
    catch (error) { if (this.mounted && this.host() === host && !isLoginCancelledError(error)) this.error = errorMessageOf(error); }
    finally { if (this.mounted) this.busy = false; }
  }

  private ids(): string[] { return this.selection.slice(); }

  private toggleSelected(id: string): void {
    this.selection = toggleSourceSelection(this.selection, id);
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
      this.transitionTo('editor');
    });
  }

  private loginSource(source: BookSource): void {
    void this.run(async (host): Promise<void> => {
      try {
        const login = await host.beginLogin(this.identity, source);
        if (login !== undefined && this.host() === host) {
          this.login = login;
          this.publishBack();
        }
      } catch (error) {
        if (!this.mounted || this.host() !== host) return;
        const message = resolveSourceLoginFailureMessage(error);
        if (message === undefined) return;
        if (this.snapshot().sources.length > 0 && (this.pane === 'catalog' || this.pane === 'group-detail')) {
          this.transientFeedback.show(
            (): Object => this.getUIContext(),
            { message, tone: 'error', key: `source-login-error:${source.sourceId}:${message}`,
              duration: READER_FEEDBACK_EXTENDED_MS },
            (): boolean => this.current(),
          );
        } else {
          this.error = message;
        }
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
    this.error = '';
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
    const request = buildSourceGroupMutationRequest(action, this.snapshot(), sourceIds, groupId, nameDraft);
    if (request === undefined) return;
    void this.run(async (host): Promise<void> => {
      if (await host.editGroup(this.identity, request) &&
        this.host() === host && action === 'assign') {
        if (this.addingGroupMembers) this.editGroupMembers(false);
        else this.selection = [];
      }
    });
  }

  private checkSubscriptions(rows: ManagedRuleSubscription[]): void {
    void this.run(async (host): Promise<void> => {
      const result = await host.previewSubscriptions(this.identity, rows);
      if (result === undefined || !this.current() || this.host() !== host) return;
      this.error = result.errorMessage;
      if (result.reviews.length === 0) return;
      this.reviews = result.reviews;
      this.transitionTo('review');
    });
  }

  private headerObscured(): boolean {
    return this.pendingDelete !== undefined || this.checkIds.length > 0 || this.login !== undefined ||
      this.editingGroup !== undefined || this.subscriptionDialogOpen;
  }

  private toggleHeaderMenu(): void {
    if (!this.acceptsAction() || this.headerObscured() || this.groupPanel || this.pane !== 'catalog' || !this.footerEnabled('more')) return;
    this.more = !this.more;
    this.publishBack();
  }

  private openHeaderMenuAction(action: SourceJourneyMenuAction): void {
    if (!this.more || this.pane !== 'catalog' || !this.acceptsAction() ||
      !sourceMoreMenuActionEnabled(this.footerState(), this.snapshot().sources.length > 0, action)) return;
    this.more = false;
    if (action === 'export') {
      this.publishBack();
      void this.run((host): Promise<void> => host.exportSources(this.identity, undefined));
    } else if (action === 'batch-check') {
      const ids = this.projection.rows.length > 0 ?
        this.projection.rows.map((row: SourceCatalogRowData): string => row.source.sourceId) :
        this.snapshot().sources.map((row: BookSource): string => row.sourceId);
      this.publishBack();
      this.openCheck(ids);
    } else if (action === 'create') {
      this.creating = true;
      this.open('import');
    } else {
      this.open(action);
    }
  }

  private rowActionState(): SourceRowActionState {
    const snapshot = this.snapshot();
    return {
      busy: this.busy,
      blocked: snapshot.original?.blocked === true,
      catalogReady: snapshot.catalog !== undefined,
      detail: this.pane === 'group-detail',
      group: this.group,
    };
  }

  private rowMenuActions(source: BookSource): ReaderMenuActionView[] {
    const state = this.rowActionState();
    const check = sourceRowActionEligibility(state, source, 'check');
    const edit = sourceRowActionEligibility(state, source, 'edit');
    const login = sourceRowActionEligibility(state, source, 'login');
    const moveGroup = sourceRowActionEligibility(state, source, 'moveGroup');
    const removeGroup = sourceRowActionEligibility(state, source, 'removeGroup');
    const remove = sourceRowActionEligibility(state, source, 'delete');
    const actions: ReaderMenuActionView[] = [
      new ReaderMenuActionView('check', check.label, check.enabled, readerUiSymbol('waveform'), check.label, '', '', '', 'default', true),
      new ReaderMenuActionView('edit', edit.label, edit.enabled, readerUiSymbol('edit'), edit.label, '', '', '', 'default', true),
    ];
    if (login.visible) {
      actions.push(new ReaderMenuActionView('login', login.label, login.enabled, readerUiSymbol('lock'), login.label, '', '', '', 'default', true));
    }
    if (moveGroup.visible) {
      actions.push(new ReaderMenuActionView('moveGroup', moveGroup.label, moveGroup.enabled,
        readerUiSymbol('folder'), moveGroup.label, '', '', '', 'default', true));
      if (removeGroup.visible) {
        actions.push(new ReaderMenuActionView('removeGroup', removeGroup.label, removeGroup.enabled, readerUiSymbol('folder')));
      }
    }
    actions.push(new ReaderMenuActionView('delete', remove.label, remove.enabled, readerUiSymbol('trash'),
      remove.label, '', '', '', 'danger'));
    return actions;
  }

  private moreMenuActions(): ReaderMenuActionView[] {
    const footer = this.footerState();
    const hasSources = this.snapshot().sources.length > 0;
    return [
      new ReaderMenuActionView('subscriptions', '书源订阅', sourceMoreMenuActionEnabled(footer, hasSources, 'subscriptions'), readerUiSymbol('sync'), '书源订阅', '', '', '', 'default', true),
      new ReaderMenuActionView('v9-open-groups', '分组管理', sourceMoreMenuActionEnabled(footer, hasSources, 'groups'), readerUiSymbol('folder'), '分组管理', '', '', '', 'default', true),
      new ReaderMenuActionView('menu-batch-check', '批量检测', sourceMoreMenuActionEnabled(footer, hasSources, 'batch-check'), readerUiSymbol('waveform'), '批量检测', '', '', '', 'default', true),
      new ReaderMenuActionView('create', '新建书源', sourceMoreMenuActionEnabled(footer, hasSources, 'create'), readerUiSymbol('plus'), '新建书源', '', '', '', 'default', true),
      new ReaderMenuActionView('export', '导出全部书源', sourceMoreMenuActionEnabled(footer, hasSources, 'export'), readerUiSymbol('share')),
    ];
  }

  private performMoreMenuId(id: string): void {
    if (id === 'subscriptions') this.openHeaderMenuAction('subscriptions');
    else if (id === 'v9-open-groups') this.openHeaderMenuAction('groups');
    else if (id === 'menu-batch-check') this.openHeaderMenuAction('batch-check');
    else if (id === 'create') this.openHeaderMenuAction('create');
    else if (id === 'export') this.openHeaderMenuAction('export');
  }

  private performRowAction(id: string): void {
    const source = this.rowActionSource;
    this.rowActionSource = undefined;
    this.publishBack();
    if (source === undefined || !this.acceptsAction() ||
      !sourceRowActionEligibility(this.rowActionState(), source, id).enabled) return;
    if (id === 'check') this.openCheck([source.sourceId]);
    else if (id === 'edit') this.openEditor(source);
    else if (id === 'login') this.loginSource(source);
    else if (id === 'moveGroup') this.moveGroupMembers([source.sourceId]);
    else if (id === 'removeGroup') this.groupMutation('assign', '', undefined, [source.sourceId]);
    else if (id === 'delete') this.deleteSources([source.sourceId]);
  }

  @Builder
  private rowActionSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: this.rowActionSource?.name ?? '',
      showCloseButton: true,
      scheme: this.scheme === 'night' ? 'night' : 'day',
      onClose: (): void => { this.rowActionSource = undefined; this.publishBack(); },
    });
  }

  @Builder
  private rowActionSheetActions() {
    if (this.rowActionSource !== undefined) {
      Column({ space: 6 }) {
        Text(`${sourceDisplayDomain(this.rowActionSource.baseUrl) || this.rowActionSource.baseUrl} · ${this.rowActionSource.group || '未分组'}`)
          .fontSize(12).lineHeight('16fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_MUTED', this.scheme)).width('100%');
        ReaderActionMenuSurface({
          variant: 'grouped',
          scheme: this.scheme,
          actions: this.rowMenuActions(this.rowActionSource),
          onAction: (id: string): void => this.performRowAction(id),
        });
      }.width('100%').padding({
        left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
        right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      });
    }
  }

  @Builder
  private rowActionSheetBody() {
    if (this.rowActionSource !== undefined) {
      ReaderBoundedSurface({
        specId: 'bookshelf-book-action',
        scheme: this.scheme === 'night' ? 'night' : 'day',
        header: (): void => { this.rowActionSheetHeader(); },
        actions: (): void => { this.rowActionSheetActions(); },
      });
    }
  }

  @Builder
  private moreActionSheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'bookshelf-book-action',
      title: '更多',
      showCloseButton: true,
      scheme: this.scheme === 'night' ? 'night' : 'day',
      onClose: (): void => { this.more = false; this.publishBack(); },
    });
  }

  @Builder
  private moreActionSheetActions() {
    Column() {
      ReaderActionMenuSurface({
        variant: 'grouped',
        actionIdPrefix: 'reader-source-',
        scheme: this.scheme,
        actions: this.moreMenuActions(),
        onAction: (id: string): void => this.performMoreMenuId(id),
      });
    }.width('100%').padding({
      left: resolveSheetSpec('bookshelf-book-action').horizontalInset,
      right: resolveSheetSpec('bookshelf-book-action').horizontalInset,
    });
  }

  @Builder
  private moreActionSheetBody() {
    ReaderBoundedSurface({
      specId: 'bookshelf-book-action',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      header: (): void => { this.moreActionSheetHeader(); },
      actions: (): void => { this.moreActionSheetActions(); },
    });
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

  private statusCounts(): SourceStatusCounts {
    const state = this.snapshot();
    return sourceStatusCounts(state.sources, state.catalog, this.query, this.typeIndex, this.group, this.addingGroupMembers);
  }

  private statusChipCount(counts: SourceStatusCounts, index: number): number {
    switch (index) {
      case 0: return counts.all;
      case 1: return counts.enabled;
      case 2: return counts.disabled;
      default: return counts.error;
    }
  }

  private catalogBottomBlurBand(): number {
    const dock = this.batch ? this.batchDockHeight() : sourceActionDockHeight();
    return dock + 18;
  }

  private catalogBottomBlur(): ReaderTopGradientBlur | undefined {
    if (!this.nativeSecondaryTitle() || !isReaderRealtimeBlurEnabled(this.navigationAppearance) ||
      this.catalogViewportHeight <= 0) {
      return undefined;
    }
    return readerTopGradientBlurOptions(this.catalogViewportHeight, 0, 0,
      READER_TOP_BAR_HEIGHT_VP, READER_TOP_FEATHER_VP, this.catalogBottomBlurBand());
  }

  private catalogFooterVeilPaint(): ReaderFloatingFooterVeilPaint {
    if (!this.nativeSecondaryTitle() || !isReaderRealtimeBlurEnabled(this.navigationAppearance)) {
      return { height: 0, colors: [] };
    }
    const geometry = new ReaderPageFooterGeometry();
    geometry.height = this.catalogBottomBlurBand();
    geometry.bottom = 0;
    geometry.mode = 'floating';
    geometry.surface = 'transparent';
    return readerFloatingFooterVeilPaint(geometry, this.scheme, true);
  }

  private groupFilterSheetLayout(): SourceFilterSheetLayout {
    this.metricsRevision;
    const viewport = readerBottomSheetViewport(ReaderWindowCoordinator.metrics());
    return resolveSourceFilterSheetLayout(viewport.viewport.height, viewport.bottomSafeInset, this.fontScale);
  }

  // Measure the allocated viewport, never the content that depends on it.
  private viewportChanged(slot: 'catalog' | 'recovery'): (_old: Area, area: Area) => void {
    const revision = this.metricsRevision, scale = this.fontScale, identity = this.identity;
    const pane = slot === 'recovery' ? undefined : this.pane;
    const paneRevision = this.paneRevision;
    return (_old: Area, area: Area): void => {
      if (!this.mounted || identity !== this.identity || revision !== this.metricsRevision ||
        scale !== this.fontScale || (pane !== undefined && (pane !== this.pane || paneRevision !== this.paneRevision))) return;
      const width = readerPageAreaLength(area.width);
      const height = readerPageAreaLength(area.height);
      if (slot === 'catalog') {
        if (Number.isFinite(width) && width > 0 && Math.abs(width - this.viewportWidth) > 0.5) {
          this.viewportWidth = width;
        }
        if (Number.isFinite(height) && height > 0 && Math.abs(height - this.catalogViewportHeight) > 0.5) {
          this.catalogViewportHeight = height;
        }
      } else if (Number.isFinite(height)) {
        this.recoveryHeight = Math.max(0, Math.floor(height * 0.48));
      }
    };
  }

  @Builder
  private catalogFooterVeil($$: SourceFooterVeilSlot) {
    if ($$.paint.height > 0) {
      Column().id('reader-source-floating-footer-veil')
        .width('100%').height($$.paint.height)
        .layoutGravity(LocalizedAlignment.BOTTOM).zIndex(19)
        .linearGradient({ direction: GradientDirection.Bottom, colors: $$.paint.colors })
        .hitTestBehavior(HitTestMode.None)
        .accessibilityLevel('no');
    }
  }

  @Builder
  private catalogViewport($$: SourceCatalogViewportParams) {
    Stack({ alignContent: Alignment.TopStart }) {
      Column() {
        this.catalog();
      }.width('100%').height('100%');
      this.catalogFooterVeil({ paint: this.catalogFooterVeilPaint() });
      Column() {
        this.catalogFooterContent();
      }
        .width('100%')
        .padding({ bottom: 18 })
        .layoutGravity(LocalizedAlignment.BOTTOM)
        .zIndex(20)
        .hitTestBehavior($$.interactive ? HitTestMode.Default : HitTestMode.None)
        .responseRegion(readerLayoutCarrierResponseRegion());
      if (!$$.interactive) {
        Column()
          .id('reader-source-catalog-input-shield')
          .width('100%')
          .height('100%')
          .zIndex(30)
          .hitTestBehavior(HitTestMode.Block)
          .accessibilityLevel('no');
      }
    }.width('100%').layoutWeight(1).onAreaChange(this.viewportChanged('catalog'));
  }

  @Builder
  private selectedFilterTag($$: SourceSelectedFilterTagParams) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text($$.label)
        .fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
    }
      .controlSize(resolveSourceControlHeight('selectedTag', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
      .height(resolveSourceControlHeight('selectedTag', this.fontScale))
      .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
      .padding({ left: 10, right: 10 })
      .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('selectedTag', this.fontScale)))
      .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
      .enabled(!this.busy)
      .onClick((): void => {
        if (this.acceptsAction()) $$.onRemove();
      });
  }

  @Builder
  private filterSection() {
    Column({ space: 10 }) {
      if (this.pane !== 'group-detail') {
        Row({ space: 8 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('search'), iconSize: 15,
            iconColor: readerAppColor(this.query.length > 0 ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
          });
          TextInput({ text: this.query, placeholder: '搜索书源名称、域名' }).id('reader-source-search')
            .layoutWeight(1).height(resolveSourceControlHeight('searchField', this.fontScale)).padding({ left: 0, right: 0 })
            .fontSize(13)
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
            }.controlSize(ControlSize.SMALL).width(28).height(28).padding(0)
              .responseRegion(readerUnionTouchRegion(28, 28))
              .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 14, 14,
                this.inputEnabled, this.press?.key === 'clear', false))
              .scale(readerPressScale(this.press?.key === 'clear', this.reduceMotion))
              .opacity(readerPressOpacity(this.press?.key === 'clear', this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .onTouch((event: TouchEvent): void => {
                this.press = readerPressTarget(event, this.press, 'clear', this.current() && !this.paneMoving);
              })
              .accessibilityText('清除搜索')
              .onClick((): void => {
                if (!this.current() || this.paneMoving) return;
                this.query = ''; this.projectRows(); this.resetCatalogScroll();
              });
          }
          Row().width(TOK_BORDER_W).height(16).backgroundColor(readerAppColor('TOK_LINE_STRONG', this.scheme));
          Button({ type: ButtonType.Capsule, stateEffect: false }) {
            Row({ space: 4 }) {
              ReaderSymbolIcon({
                symbol: readerUiSymbol('filter'), iconSize: 14,
                iconColor: readerAppColor(this.group.length > 0 || this.typeIndex > 0 ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
              });
              Text('筛选').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor(this.group.length > 0 || this.typeIndex > 0 ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme));
              if (this.group.length > 0 || this.typeIndex > 0) {
                Row().width(6).height(6).borderRadius(3).backgroundColor(readerAppColor('TOK_DANGER', this.scheme));
              }
            }.alignItems(VerticalAlign.Center);
          }
            .id('reader-source-group-trigger')
            .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
            .height(resolveSourceControlHeight('filterChip', this.fontScale))
            .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
            .padding({ left: 12, right: 12 })
            .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
            .attributeModifier(new ReaderPressFeedback(
              readerAppColor(this.group.length > 0 || this.typeIndex > 0 ? 'TOK_PRIMARY_SOFT' : 'app.surface.transparent', this.scheme),
              this.scheme, 'native', undefined, !this.busy, this.press?.key === 'filterTrigger', false))
            .scale(readerPressScale(this.press?.key === 'filterTrigger', this.reduceMotion))
            .opacity(readerPressOpacity(this.press?.key === 'filterTrigger', this.reduceMotion))
            .animation(readerPressAnimation(this.reduceMotion))
            .onTouch((event: TouchEvent): void => {
              this.press = readerPressTarget(event, this.press, 'filterTrigger', this.acceptsAction());
            })
            .enabled(!this.busy)
            .onClick((): void => {
              if (!this.acceptsAction()) return;
              this.press = undefined;
              this.more = false;
              this.groupPanel = true;
              this.publishBack();
            });
        }.width('100%').constraintSize({ minHeight: resolveSourceControlHeight('searchField', this.fontScale) })
          .padding({ left: 14, right: 6 }).borderRadius(999)
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
          .alignItems(VerticalAlign.Center);

        Row({ space: 2 }) {
          ForEach([0, 1, 2, 3], (statusIdx: number): void => {
            Button({ type: ButtonType.Capsule, stateEffect: false }) {
              Text(`${this.statusChipLabel(statusIdx)} ${formatSourceStatusChipCount(this.statusChipCount(this.statusCounts(), statusIdx))}`)
                .fontSize(11.5).lineHeight('15fp').fontFeature('"tnum" 1').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontWeight(this.statusIndex === statusIdx ? 600 : FontWeight.Medium)
                .fontColor(readerAppColor(this.statusIndex === statusIdx ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
            }
              .id(this.statusChipId(statusIdx))
              .controlSize(resolveSourceControlHeight('segmentChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
              .layoutWeight(1)
              .height(resolveSourceControlHeight('segmentChip', this.fontScale))
              .padding({ left: 4, right: 4 })
              .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('segmentChip', this.fontScale)))
              .attributeModifier(new ReaderPressFeedback(readerAppColor(this.statusIndex === statusIdx ?
                'TOK_SURFACE_ELEVATED' : 'app.surface.transparent', this.scheme), this.scheme, 'native', undefined,
                !this.busy, this.press?.key === this.statusChipId(statusIdx), false))
              .shadow(this.statusIndex === statusIdx ? readerSurfaceElevation('card', this.scheme) : undefined)
              .scale(readerPressScale(this.press?.key === this.statusChipId(statusIdx), this.reduceMotion))
              .opacity(readerPressOpacity(this.press?.key === this.statusChipId(statusIdx), this.reduceMotion))
              .animation(readerPressAnimation(this.reduceMotion))
              .onTouch((event: TouchEvent): void => {
                this.press = readerPressTarget(event, this.press, this.statusChipId(statusIdx), this.acceptsAction());
              })
              .accessibilitySelected(this.statusIndex === statusIdx)
              .accessibilityText(sourceStatusChipAccessibilityText(
                this.statusChipLabel(statusIdx),
                this.statusChipCount(this.statusCounts(), statusIdx),
              ))
              .onClick((): void => {
                if (!this.acceptsAction()) return;
                this.statusIndex = statusIdx;
                this.projectRows();
                this.resetCatalogScroll();
              });
          }, (statusIdx: number): string => this.statusChipId(statusIdx));
        }.width('100%').padding(4).borderRadius(999)
          .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
          .alignItems(VerticalAlign.Center);

        if (this.group.length > 0 || this.typeIndex > 0) {
          Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(16) } }) {
            if (this.group.length > 0) {
              this.selectedFilterTag({
                label: `分组：${this.group === 'ungrouped' ? '未分组' :
                  (this.snapshot().catalog?.groups.find((r): boolean => r.groupId === this.group)?.name ?? '已选分组')} ×`,
                onRemove: (): void => { this.group = ''; this.projectRows(); this.resetCatalogScroll(); },
              });
            }
            if (this.typeIndex > 0) {
              this.selectedFilterTag({
                label: `类型：${this.typeIndex === 1 ? '小说' : '漫画'} ×`,
                onRemove: (): void => { this.typeIndex = 0; this.projectRows(); this.resetCatalogScroll(); },
              });
            }
          }.width('100%');
        }
      } else {
        Row({ space: 8 }) {
          Text(`共 ${this.visibleCount} 个书源`).fontSize(12).lineHeight('16fp').fontFeature('"tnum" 1').layoutWeight(1)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          if (this.addingGroupMembers) {
            SourceActionButton({
              label: '取消添加',
              scheme: this.scheme,
              busy: this.busy,
              visualSize: 'small',
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.editGroupMembers(false),
            });
          }
        }.width('100%').alignItems(VerticalAlign.Center);
      }
    }.id('reader-source-filter-block').width('100%').padding({ bottom: 2 });
  }

  @Builder
  private catalog() {
    List({ space: 8, scroller: this.listScroller }) {
      ListItem() {
        this.filterSection();
      }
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
              reduceMotion: this.reduceMotion,
              focusPrefix: this.focus,
              pressEnabled: this.current() && !this.busy && !this.paneMoving,
              scrollCancelSeq: this.scrollCancelSeq,
              acceptsAction: (): boolean => !this.groupPanel && this.acceptsAction(),
              onToggleSelected: (): void => this.toggleSelected(row.source.sourceId),
              onOpenCheck: (): void => this.openCheck([row.source.sourceId]),
              onOpenLogin: (): void => this.loginSource(row.source),
              onSetEnabled: (value: boolean): void => {
                const expectedVersions = collectSourceExpectedVersions([row.source]);
                void this.run(async (host): Promise<void> => {
                  await host.setEnabled(this.identity, [row.source.sourceId], value, false, expectedVersions);
                });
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
          ReaderPageState({ variant: 'inline', padded: false, loading: this.snapshot().statusKind === 'loading',
            title: this.snapshot().statusKind === 'error' ? '书源读取失败' : '没有符合条件的书源',
            actionLabel: this.snapshot().statusKind === 'error' ? '重新读取' : '',
            actionGeneration: this.readGeneration(),
            actionEnabled: !this.busy,
            onAction: (revision: number): void => this.retryListReload(revision) });
        }
      }
    }.id('reader-source-content').width('100%').height('100%')
      .contentEndOffset(92)
      .attributeModifier(new ReaderTopBlurModifier(this.catalogBottomBlur(), this.catalogBlurAttachment))
      .scrollBar(BarState.Off)
      .onScrollStart((): void => { this.scrollCancelSeq += 1; })
      .onDidScroll((): void => this.updateTopFade(this.listScroller));
  }

  private footerState(): SourceFooterState {
    const snapshot = this.snapshot();
    return {
      batch: this.batch, detail: this.pane === 'group-detail', adding: this.addingGroupMembers,
      ungrouped: this.group === 'ungrouped', busy: this.busy || snapshot.statusKind === 'loading',
      blocked: snapshot.original?.blocked === true, catalogReady: snapshot.catalog !== undefined,
      visible: this.visibleCount, selected: this.selection.length, canEnable: this.canEnable, canDisable: this.canDisable,
    };
  }

  private footerEnabled(action: SourceFooterAction): boolean {
    return sourceFooterEnabled(this.footerState(), action);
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
      case 'all': {
        const allSelected = this.visibleCount > 0 && this.selection.length >= this.visibleCount;
        this.selection = allSelected ? [] : sourceVisibleSelection(this.projection.rows);
        break;
      }
      case 'enable':
      case 'disable': {
        const enable = action === 'enable';
        const ids = (enable ? this.projection.enable : this.projection.disable).slice();
        const expectedVersions = collectSourceExpectedVersions(this.snapshot().sources, ids);
        void this.run(async (host): Promise<void> => {
          const result = await host.setEnabled(this.identity, ids, enable, false, expectedVersions);
          if (!this.mounted || this.host() !== host) return;
          this.selection = syncSourceSelectionAfterBatchToggle(
            this.selection,
            result,
            this.projection.rows,
            enable,
          );
          this.projectRows();
        });
        break;
      }
      case 'group': this.moveGroupMembers(this.ids()); break;
      case 'check': this.openCheck(this.ids()); break;
      case 'delete': this.deleteSources(this.ids()); break;
      case 'addMembers': this.editGroupMembers(true); break;
      case 'add': this.groupMutation('assign', this.group); break;
      case 'remove': this.groupMutation('assign', ''); break;
    }
  }

  private batchDockHeight(): number {
    return readerScaledControlHeight(52, 12, Math.min(1.4, this.fontScale));
  }

  private batchDockActions(): SourceBatchDockAction[] {
    if (this.addingGroupMembers) {
      return [new SourceBatchDockAction('reader-source-group-add-selected', '添加所选', 'plus', 'app.sourceUi.primary',
        this.footerEnabled('add'), (): void => this.performFooterAction('add'))];
    }
    if (this.pane === 'group-detail') {
      const items: SourceBatchDockAction[] = [
        new SourceBatchDockAction('reader-source-group-assign', '归组所选', 'folder', 'app.sourceUi.primary',
          this.footerEnabled('group'), (): void => this.performFooterAction('group')),
      ];
      if (this.group !== 'ungrouped') {
        items.push(new SourceBatchDockAction('reader-source-group-remove', '移出所选', 'trash', 'app.action.destructive',
          this.footerEnabled('remove'), (): void => this.performFooterAction('remove')));
      }
      return items;
    }
    return [
      new SourceBatchDockAction('reader-source-batch-enable', '启用', 'check', 'app.sourceUi.primary',
        this.footerEnabled('enable'), (): void => this.performFooterAction('enable')),
      new SourceBatchDockAction('reader-source-batch-disable', '停用', 'pause', 'TOK_MUTED',
        this.footerEnabled('disable'), (): void => this.performFooterAction('disable')),
      new SourceBatchDockAction('reader-source-batch-group', '移至分组', 'folder', 'TOK_INK',
        this.footerEnabled('group'), (): void => this.performFooterAction('group')),
      new SourceBatchDockAction('reader-source-batch-check', '检测', 'waveform', 'app.sourceUi.primary',
        this.footerEnabled('check'), (): void => this.performFooterAction('check')),
      new SourceBatchDockAction('reader-source-batch-delete', '删除', 'trash', 'app.action.destructive',
        this.footerEnabled('delete'), (): void => this.performFooterAction('delete')),
    ];
  }

  @Builder
  private catalogFooterContent() {
    Column() {
      if (this.batch) {
        SourceBatchFloatingDock({
          preferences: this.navigationAppearance,
          scheme: this.scheme,
          reduceMotion: this.reduceMotion,
          fontScale: this.fontScale,
          actions: this.batchDockActions(),
          viewportWidth: this.viewportWidth,
        });
      } else if (this.pane === 'group-detail') {
        SourceActionDock({
          preferences: this.navigationAppearance,
          scheme: this.scheme,
          primaryLabel: this.group === 'ungrouped' ? '批量归组' : '添加书源',
          primaryFocusId: this.group === 'ungrouped' ? 'reader-source-v9-group-batch-ungrouped' : 'reader-source-v9-group-add',
          primaryIcon: this.group === 'ungrouped' ? 'folder' : 'plus',
          primaryEnabled: this.footerEnabled(this.group === 'ungrouped' ? 'batch' : 'addMembers'),
          showCircle: true,
          circleFocusId: 'reader-source-group-batch-check',
          circleLabel: '整组检测',
          circleIcon: 'waveform',
          circleEnabled: this.footerEnabled('batch'),
          viewportWidth: this.viewportWidth,
          onPrimary: (): void => {
            this.performFooterAction(this.group === 'ungrouped' ? 'batch' : 'addMembers');
          },
          onCircle: (): void => {
            if (this.acceptsAction() && this.footerEnabled('batch')) this.openCheck(sourceVisibleSelection(this.projection.rows));
          },
        });
      } else {
        SourceActionDock({
          preferences: this.navigationAppearance,
          scheme: this.scheme,
          primaryLabel: '导入书源',
          primaryFocusId: `${this.focus}:import:footer`,
          primaryIcon: 'plus',
          primaryEnabled: this.footerEnabled('import') && !this.busy,
          showCircle: true,
          circleFocusId: `${this.focus}:tools:footer`,
          circleLabel: '批量管理',
          circleIcon: 'list',
          circleEnabled: this.footerEnabled('batch') && !this.busy,
          viewportWidth: this.viewportWidth,
          onPrimary: (): void => this.performFooterAction('import'),
          onCircle: (): void => this.performFooterAction('batch'),
        });
      }
    }.id('reader-source-footer').width('100%');
  }

  private chooseGroup(group: string): void {
    if (!this.groupPanel || !this.acceptsAction() || !sourceGroupAvailable(this.snapshot().catalog, group)) return;
    if (this.group !== group) {
      this.group = group;
      this.projectRows();
      this.resetCatalogScroll();
    }
  }

  private groupSheetSummary(): SourceGroupCountSummary {
    const state = this.snapshot();
    return this.cachedGroupCounts(state.sources, state.catalog);
  }

  private openGroupEditor(groupId: string, draft: string): void {
    this.groupDraft = draft;
    this.editingGroup = groupId;
    this.publishBack();
  }

  private closeGroupEditor(): void {
    this.editingGroup = undefined;
    this.groupDraft = '';
    this.publishBack();
  }

  private groupDraftError(): string {
    if (this.editingGroup === undefined) return '';
    return sourceGroupNameError(this.groupDraft, this.snapshot().catalog?.groups ?? [], this.editingGroup);
  }

  private saveEditingGroup(): void {
    const groupId = this.editingGroup;
    const name = this.groupDraft.trim();
    if (groupId === undefined || name.length === 0 || this.groupDraftError().length > 0) return;
    this.closeGroupEditor();
    this.groupMutation(groupId === '' ? 'create' : 'rename', groupId || undefined, name);
  }

  @Builder
  private groupEditDialogBody() {
    Column({ space: 6 }) {
      TextInput({ text: this.groupDraft, placeholder: '请输入分组名称' })
        .id('reader-source-v9-group-name')
        .height(resolveSourceControlHeight('formInput', this.fontScale))
        .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
        .fontSize(14)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.groupDraft = value; });
      if (this.groupDraftError().length > 0) {
        Text(this.groupDraftError()).fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_DANGER', this.scheme))
          .width('100%');
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private groupEditDialog($$: SourceDialogBounds) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: $$.width,
      title: this.editingGroup === '' ? '新建分组' : '重命名分组',
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('save', this.editingGroup === '' ? '创建' : '保存', 'primary',
          this.groupDraft.trim().length > 0 && this.groupDraftError().length === 0 && !this.busy, false,
          'reader-source-v9-group-save'),
      ],
      onAction: (action: string): void => {
        if (action === 'cancel') this.closeGroupEditor();
        else if (action === 'save') this.saveEditingGroup();
      },
      body: (): void => { this.groupEditDialogBody(); },
    });
  }

  private openSubscriptionEditor(sub?: ManagedRuleSubscription): void {
    this.editingSubscription = sub;
    this.subscriptionName = sub?.name ?? '';
    this.subscriptionUrl = sub?.url ?? '';
    this.replacementSubscription = false;
    this.subscriptionDialogOpen = true;
    this.publishBack();
  }

  private closeSubscriptionEditor(): void {
    this.subscriptionDialogOpen = false;
    this.editingSubscription = undefined;
    this.subscriptionName = '';
    this.subscriptionUrl = '';
    this.publishBack();
  }

  private async saveEditingSubscription(orchestrator: SourceOrchestrator): Promise<void> {
    const original = this.editingSubscription;
    const draft: RuleSubscriptionDraft = {
      name: this.subscriptionName.trim(),
      url: this.subscriptionUrl.trim(),
      type: original?.type ?? (this.replacementSubscription ? 2 : 0),
      id: original?.id,
      autoUpdate: original?.autoUpdate ?? false,
      customOrder: original?.customOrder ?? 0,
    };
    if (!await orchestrator.saveSubscription(this.identity, draft) || orchestrator !== this.host()) return;
    this.closeSubscriptionEditor();
  }

  @Builder
  private subscriptionDialogBody() {
    Column({ space: 10 }) {
      if (this.editingSubscription === undefined) {
        ReaderInlineSelect({
          value: this.replacementSubscription ? '替换规则' : '书源',
          options: ['书源', '替换规则'],
          selectedIndex: this.replacementSubscription ? 1 : 0,
          onSelect: (index: number): void => { this.replacementSubscription = index === 1; } });
      }
      TextInput({ text: this.subscriptionName, placeholder: '订阅名称' })
        .height(resolveSourceControlHeight('formInput', this.fontScale))
        .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
        .fontSize(14)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.subscriptionName = value; });
      TextInput({ text: this.subscriptionUrl, placeholder: '订阅链接' })
        .height(resolveSourceControlHeight('formInput', this.fontScale))
        .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
        .fontSize(14)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.subscriptionUrl = value; });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private subscriptionDialog($$: SourceDialogBounds) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: $$.width,
      title: this.editingSubscription === undefined ? '新建订阅' : '编辑订阅',
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('save', this.editingSubscription === undefined ? '添加' : '保存', 'primary',
          this.subscriptionName.trim().length > 0 && this.subscriptionUrl.trim().length > 0 && !this.busy, false),
      ],
      onAction: (action: string): void => {
        if (action === 'cancel') this.closeSubscriptionEditor();
        else if (action === 'save') void this.run((host): Promise<void> => this.saveEditingSubscription(host));
      },
      body: (): void => { this.subscriptionDialogBody(); },
    });
  }

  private quickGroupDraftError(): string {
    return sourceGroupNameError(this.quickGroupDraft, this.snapshot().catalog?.groups ?? []);
  }

  private openQuickGroupCreate(prefill: string = ''): void {
    if (!this.acceptsAction() || this.snapshot().catalog === undefined || this.snapshot().original?.blocked === true) return;
    this.reopenFilterAfterQuickGroup = this.groupPanel;
    this.groupPanel = false;
    this.quickGroupDraft = prefill;
    this.quickGroupCreateOpen = true;
    this.publishBack();
  }

  private closeQuickGroupCreate(): void {
    this.quickGroupCreateOpen = false;
    if (this.reopenFilterAfterQuickGroup) {
      this.reopenFilterAfterQuickGroup = false;
      if (this.pane === 'catalog') this.groupPanel = true;
    }
    this.publishBack();
  }

  private saveQuickGroupCreate(): void {
    const name = this.quickGroupDraft.trim();
    if (name.length === 0 || this.quickGroupDraftError().length > 0) return;
    this.closeQuickGroupCreate();
    this.groupMutation('create', undefined, name);
  }

  private hasFilteredGroupMatches(): boolean {
    const q = this.groupQuery.trim().toLocaleLowerCase();
    if (q.length === 0 || '全部分组'.includes(q) || '未分组'.includes(q)) return true;
    return (this.snapshot().catalog?.groups ?? []).some((row: SourceGroupRecord): boolean =>
      row.name.toLocaleLowerCase().includes(q));
  }

  @Builder
  private quickGroupDialogBody() {
    Column({ space: 6 }) {
      TextInput({ text: this.quickGroupDraft, placeholder: '请输入分组名称' })
        .id('reader-source-filter-group-name')
        .height(resolveSourceControlHeight('formInput', this.fontScale))
        .borderRadius(SOURCE_FORM_INPUT_RADIUS).padding({ left: 12, right: 12 })
        .fontSize(14)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .onChange((value: string): void => { this.quickGroupDraft = value; });
      if (this.quickGroupDraftError().length > 0) {
        Text(this.quickGroupDraftError()).fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_DANGER', this.scheme))
          .width('100%');
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private quickGroupDialog($$: SourceDialogBounds) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: $$.width,
      title: '新建分组',
      actions: [
        new DialogActionView('cancel', '取消', 'default', true, true),
        new DialogActionView('save', '创建', 'primary',
          this.quickGroupDraft.trim().length > 0 && this.quickGroupDraftError().length === 0 && !this.busy, false,
          'reader-source-filter-group-save'),
      ],
      onAction: (action: string): void => {
        if (action === 'cancel') this.closeQuickGroupCreate();
        else if (action === 'save') this.saveQuickGroupCreate();
      },
      body: (): void => { this.quickGroupDialogBody(); },
    });
  }

  @Builder
  private groupSelectorSheetHeader() {
    Column({ space: 12 }) {
      ReaderBoundedSurfaceHeader({
        specId: 'download-sheet',
        title: '筛选书源',
        showCloseButton: true,
        closeFocusId: 'reader-source-group-close',
        scheme: this.scheme === 'night' ? 'night' : 'day',
        onClose: (): void => { this.groupPanel = false; this.publishBack(); },
      });
      Column({ space: 12 }) {
        Column({ space: 6 }) {
          Text('书源类型').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
          Row({ space: 2 }) {
            ForEach([0, 1, 2], (idx: number): void => {
              Button({ type: ButtonType.Capsule, stateEffect: false }) {
                Text(['全部', '小说', '漫画'][idx] ?? '全部')
                  .fontSize(11.5).lineHeight('15fp').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontWeight(this.typeIndex === idx ? 600 : FontWeight.Medium)
                  .fontColor(readerAppColor(this.typeIndex === idx ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
              }
                .controlSize(resolveSourceControlHeight('segmentChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
                .layoutWeight(1)
                .height(resolveSourceControlHeight('segmentChip', this.fontScale))
                .padding({ left: 4, right: 4 })
                .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('segmentChip', this.fontScale)))
                .backgroundColor(readerAppColor(this.typeIndex === idx ? 'TOK_SURFACE_ELEVATED' : 'app.surface.transparent', this.scheme))
                .shadow(this.typeIndex === idx ? readerSurfaceElevation('card', this.scheme) : undefined)
                .accessibilitySelected(this.typeIndex === idx)
                .enabled(!this.busy)
                .onClick((): void => {
                  if (!this.acceptsAction()) return;
                  this.typeIndex = idx;
                  this.projectRows();
                  this.resetCatalogScroll();
                });
            }, (idx: number): string => `type:${idx}:${this.typeIndex}`);
          }.width('100%').padding(4).borderRadius((resolveSourceControlHeight('segmentChip', this.fontScale) + 8) / 2)
            .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
            .alignItems(VerticalAlign.Center);
        }.width('100%').alignItems(HorizontalAlign.Start);

        Column({ space: 8 }) {
          Row({ space: 6 }) {
            Text(`书源分组列表 · 共 ${this.snapshot().catalog?.groups.length ?? 0} 组`)
              .fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium).layoutWeight(1)
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            Button({ type: ButtonType.Capsule, stateEffect: false }) {
              Text('＋ 新建分组').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
            }
              .id('reader-source-filter-create-group')
              .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
              .height(resolveSourceControlHeight('filterChip', this.fontScale))
              .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
              .padding({ left: 12, right: 12 })
              .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
              .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
              .enabled(!this.busy && this.snapshot().catalog !== undefined && this.snapshot().original?.blocked !== true)
              .onClick((): void => { this.openQuickGroupCreate(); });
            Button({ type: ButtonType.Capsule, stateEffect: false }) {
              Text('管理分组').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
                .fontColor(readerAppColor('TOK_INK', this.scheme));
            }
              .id('reader-source-v9-manage-groups')
              .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
              .height(resolveSourceControlHeight('filterChip', this.fontScale))
              .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
              .padding({ left: 12, right: 12 })
              .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
              .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
              .enabled(!this.busy)
              .onClick((): void => { this.groupPanel = false; this.open('groups'); });
          }.width('100%').alignItems(VerticalAlign.Center);

          Row({ space: 8 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('search'), iconSize: 15,
              iconColor: readerAppColor(this.groupQuery.length > 0 ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
            });
            TextInput({ text: this.groupQuery, placeholder: '搜索分组' }).id('reader-source-group-search')
              .layoutWeight(1).height(resolveSourceControlHeight('searchField', this.fontScale)).padding({ left: 0, right: 0 })
              .fontSize(13)
              .fontColor(readerAppColor('TOK_INK', this.scheme))
              .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
              .backgroundColor(Color.Transparent)
              .onChange((value: string): void => { this.groupQuery = value; });
          }.width('100%').constraintSize({ minHeight: resolveSourceControlHeight('searchField', this.fontScale) })
            .padding({ left: 14, right: 14 }).borderRadius(resolveSourceControlHeight('searchField', this.fontScale) / 2)
            .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.scheme))
            .alignItems(VerticalAlign.Center);
        }.id('reader-source-group-panel').width('100%').alignItems(HorizontalAlign.Start);
      }.width('100%').padding({ left: 16, right: 16, bottom: 12 });
    }.width('100%');
  }

  @Builder
  private groupSelectorSheetBody() {
    Column() {
      Column() {
        List({ space: 0 }) {
          if (this.groupQuery.trim().length === 0 || '全部分组'.includes(this.groupQuery.trim().toLocaleLowerCase())) {
            ListItem() {
              SourceFilterSheetGroupRow({
                label: '全部分组',
                subtitle: `共 ${this.groupSheetSummary().total} 个 · 已启用 ${this.groupSheetSummary().enabled} 个`,
                groupId: '',
                activeGroup: this.group,
                rowEnabled: !this.busy,
                scheme: this.scheme,
                iconKind: 'sourceStack',
                onSelect: (): void => this.chooseGroup(''),
              });
            }
          }
          if (this.groupQuery.trim().length === 0 || '未分组'.includes(this.groupQuery.trim().toLocaleLowerCase())) {
            ListItem() {
              SourceFilterSheetGroupRow({
                label: '未分组',
                subtitle: this.snapshot().catalog === undefined ? '分组目录不可用' :
                  `共 ${this.groupSheetSummary().ungroupedTotal} 个 · 已启用 ${this.groupSheetSummary().ungroupedEnabled} 个`,
                groupId: 'ungrouped',
                activeGroup: this.group,
                rowEnabled: !this.busy && this.snapshot().catalog !== undefined,
                scheme: this.scheme,
                iconKind: 'source',
                onSelect: (): void => this.chooseGroup('ungrouped'),
              });
            }
          }
          LazyForEach(this.filterGroups, (row: SourceGroupRecord): void => {
            ListItem() {
              SourceFilterSheetGroupRow({
                label: row.name,
                subtitle: `共 ${this.groupSheetSummary().byGroup.get(row.groupId)?.total ?? 0} 个 · 已启用 ${this.groupSheetSummary().byGroup.get(row.groupId)?.enabled ?? 0} 个`,
                groupId: row.groupId,
                activeGroup: this.group,
                rowEnabled: !this.busy,
                scheme: this.scheme,
                iconKind: 'folder',
                onSelect: (): void => this.chooseGroup(row.groupId),
              });
            }
          }, (row: SourceGroupRecord): string => this.filterGroups.renderKey(row));
          if (!this.hasFilteredGroupMatches()) {
            ListItem() {
              Column({ space: 8 }) {
                Text('未找到匹配分组').fontSize(12.5).lineHeight('17fp').fontColor(readerAppColor('TOK_MUTED', this.scheme));
                Button({ type: ButtonType.Capsule, stateEffect: false }) {
                  Text(`创建「${this.groupQuery.trim()}」`).fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                    .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme));
                }
                  .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
                  .height(resolveSourceControlHeight('filterChip', this.fontScale))
                  .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
                  .padding({ left: 12, right: 12 })
                  .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
                  .backgroundColor(readerAppColor('TOK_PRIMARY_SOFT', this.scheme))
                  .enabled(!this.busy && this.snapshot().catalog !== undefined && this.snapshot().original?.blocked !== true)
                  .onClick((): void => { this.openQuickGroupCreate(this.groupQuery.trim()); });
              }.width('100%').padding(16).alignItems(HorizontalAlign.Center);
            }
          }
        }.width('100%')
          .constraintSize({ maxHeight: this.groupFilterSheetLayout().listMaxHeight })
          .cachedCount(8)
          .scrollBar(BarState.Off)
          .divider({ strokeWidth: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }.width('100%').borderRadius(12).clip(true)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
    }.width('100%').padding({ left: 16, right: 16 });
  }

  @Builder
  private groupSelectorSheetFooter() {
    Row({ space: 10 }) {
      SourceActionButton({
        label: '重置', layout: 'full', variant: 'subtle', scheme: this.scheme, busy: this.busy,
        acceptsAction: (): boolean => this.acceptsAction(),
        onAction: (): void => { this.group = ''; this.typeIndex = 0; this.projectRows(); this.resetCatalogScroll(); },
      }).layoutWeight(1);
      SourceActionButton({
        label: `查看 ${this.visibleCount} 个书源`, layout: 'full', primary: true, scheme: this.scheme, busy: this.busy,
        acceptsAction: (): boolean => this.acceptsAction(),
        onAction: (): void => { this.groupPanel = false; this.publishBack(); },
      }).layoutWeight(1);
    }.width('100%').padding({ left: 16, right: 16, top: 12 });
  }

  @Builder
  private details($$: SourcePaneSelection) {
    Column() {
      if ($$.pane === 'groups') {
        SourceGroupsPane({
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
          identity: this.identity,
          scheme: this.scheme,
          busy: this.busy || this.snapshot().original?.blocked === true,
          catalog: this.snapshot().catalog,
          sources: this.snapshot().sources,
          totalSourceCount: this.snapshot().sources.length,
          selectionCount: this.selection.length,
          acceptsAction: (): boolean => this.acceptsAction(),
          onOpenGroupEditor: (groupId: string, nameDraft: string): void => this.openGroupEditor(groupId, nameDraft),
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
      } else if ($$.pane === 'import') {
        SourceImportPane({
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
          preferences: this.navigationAppearance,
          viewportWidth: this.viewportWidth,
          creating: this.creating,
          reduceMotion: this.reduceMotion, scrollCancelSeq: this.scrollCancelSeq,
          scheme: this.scheme,
          busy: this.busy || this.snapshot().original?.blocked === true,
          catalog: this.snapshot().catalog,
          identity: this.identity,
          focusPrefix: this.focus,
          host: (): SourceOrchestrator | undefined => this.host(),
          // The outgoing pane stays mounted for its pop animation.
          isCurrent: (): boolean => this.current() && this.pane === 'import' && !this.paneMoving,
          acceptsAction: (): boolean => this.acceptsAction(),
          runTask: (action: (host: SourceOrchestrator) => Promise<void>): Promise<void> => this.run(action),
          captureImportSearchAction: this.captureImportSearchAction,
          onPendingImport: (target: ImportRecoveryTarget): void => { this.importRecovery = target; },
          offerSearchAction: $$.passive === true
            ? (_action: (() => void) | undefined): void => {}
            : (action: (() => void) | undefined): void => this.presentation.offerSearchAction(this.identity, action),
          onError: (message: string): void => { this.error = message; },
          onReturnToCatalog: (): void => this.open('catalog'),
        });
      } else if ($$.pane === 'subscriptions') {
        SourceSubscriptionsPane({
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
          scheme: this.scheme,
          busy: this.busy,
          blocked: this.snapshot().original?.blocked === true,
          subscriptions: this.snapshot().subscriptions,
          subscriptionsLoading: this.snapshot().subscriptionsLoading,
          subscriptionsLoaded: this.snapshot().subscriptionsLoaded,
          loadFailed: resolveSourceSubscriptionsPaneLoadState(this.snapshot()).loadFailed,
          loadErrorMessage: resolveSourceSubscriptionsPaneLoadState(this.snapshot()).loadErrorMessage,
          identity: this.identity,
          focusPrefix: this.focus,
          acceptsAction: (): boolean => this.acceptsAction(),
          runTask: (action: (host: SourceOrchestrator) => Promise<void>): Promise<void> => this.run(action),
          onOpenSubscriptionEditor: (sub?: ManagedRuleSubscription): void => this.openSubscriptionEditor(sub),
          onCheckSubscriptions: (rows: ManagedRuleSubscription[]): void => this.checkSubscriptions(rows),
          onRetryLoad: (): void => { void this.host()?.loadSubscriptions(this.identity, this.snapshot().statusRevision); },
        });
      } else if ($$.pane === 'review' && this.reviews.length > 0) {
        SourceSubscriptionReviewPane({
          scroller: this.detailScroller, onDetailScroll: (): void => this.updateTopFade(this.detailScroller),
          reduceMotion: this.reduceMotion, scrollCancelSeq: this.scrollCancelSeq,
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
      } else if ($$.pane === 'editor' && this.focused !== undefined) {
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
                  this.transitionTo('catalog');
                }
              });
            },
          });
        }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Off)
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
  private loginDialog($$: SourceDialogBounds) {
    SourceLoginOverlay({
      state: this.login!,
      containerWidthVp: $$.width,
      reduceMotion: this.reduceMotion,
      inputEnabled: this.current() && !this.busy,
      errorMessage: this.error,
      onCancel: (): void => { if (this.current() && this.login !== undefined) this.closeLogin(); },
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

  private recoveryNotice(): SourceRecoveryNoticeProjection {
    return projectSourceRecoveryNotice(this.snapshot());
  }

  private showSuccessToast(message: string): void {
    this.transientFeedback.show(
      (): Object => this.getUIContext(),
      { message, tone: 'success', key: message },
      (): boolean => this.current(),
    );
  }

  private readGeneration(): number {
    return this.snapshot().readGeneration ?? this.snapshot().revision;
  }

  private retryListReload(revision: number): void {
    if (revision === this.readGeneration() && this.acceptsAction()) {
      void this.run((host): Promise<void> => host.reload(this.identity));
    }
  }

  private pageMessage(): string {
    if (this.error) return this.error;
    if (this.snapshot().statusKind === 'success') return '';
    return this.recoveryNotice().pageMessage;
  }

  private recoverySurfaceVisible(): boolean {
    return this.appForeground && this.current() && !this.paneMoving &&
      !this.headerObscured() && !this.more && !this.groupPanel && !this.quickGroupCreateOpen &&
      this.rowActionSource === undefined;
  }

  private recoveryVisible(): boolean {
    return this.recoveryNotice().blocked && this.recoverySurfaceVisible();
  }

  private recoveryView(): ReaderRecoveryView {
    const notice = this.recoveryNotice();
    return {
      visible: notice.blocked && this.recoverySurfaceVisible(),
      generation: notice.generation,
      canRetry: notice.canRetry,
      message: notice.message,
    };
  }

  private recoveryRef(): SourceRecoveryRef {
    return { identity: this.identity, pane: this.pane, operationId: this.recoveryNotice().operationId };
  }

  private async recoverOriginal(ref: SourceRecoveryRef, generation: number, retry: boolean): Promise<void> {
    const visible = (): boolean => {
      return this.activeRecovery === ref && this.identity === ref.identity && this.pane === ref.pane &&
        this.recoverySurfaceVisible();
    };
    if (!this.acceptsAction() || !visible()) return;
    this.recovering = { operationId: ref.operationId, retry };
    try {
      const target = this.importRecovery;
      const current = (): boolean => target === this.importRecovery && target?.current(ref.operationId) === true;
      await this.run(async (host): Promise<void> => {
        const receipt = await host.loadOriginal(ref.identity, retry, ref.operationId, generation, visible, current);
        if (receipt !== undefined && current()) {
          this.importRecovery = undefined;
          target?.present(receipt);
        }
      });
    } finally {
      if (this.mounted) this.recovering = undefined;
    }
  }

  @Builder
  private recoveryOverlay() {
    ForEach([this.recoveryRef()], (ref: SourceRecoveryRef): void => {
      ReaderRecoveryNotice({
        tag: '核对上次操作', view: this.recoveryView(), maxHeightVp: this.recoveryHeight,
        actionLabel: '核对结果', secondaryActionLabel: this.recoveryNotice().secondaryActionLabel,
        busy: this.recovering?.operationId === ref.operationId && this.recovering?.retry === false,
        secondaryBusy: this.recovering?.operationId === ref.operationId && this.recovering?.retry === true,
        actionEnabled: !this.busy && !this.recoveryNotice().originalBusy,
        secondaryActionEnabled: !this.busy && !this.recoveryNotice().originalBusy,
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
              actionLabel: this.snapshot().listReadFailed === true ? '重新读取' : this.view.searchActionLabel,
              actionGeneration: this.snapshot().listReadFailed === true ?
                this.readGeneration() : this.view.searchActionRevision,
              actionEnabled: !this.busy,
              onAction: (revision: number): void => {
                if (this.snapshot().listReadFailed === true) {
                  this.retryListReload(revision);
                } else if (this.view.searchActionLabel.length > 0) {
                  this.presentation.runSearchAction(this.identity, revision);
                }
              } });
          }
          if (this.view.searchActionLabel.length > 0 &&
            (this.pageMessage().length === 0 || this.snapshot().listReadFailed === true)) {
            SourceActionButton({
              label: this.view.searchActionLabel,
              scheme: this.scheme,
              busy: this.busy,
              acceptsAction: (): boolean => this.acceptsAction(),
              onAction: (): void => this.presentation.runSearchAction(this.identity, this.view.searchActionRevision),
            });
          }
        }.width('100%');
      }.width('100%').constraintSize({ maxHeight: '28%' }).scrollBar(BarState.Off);
    }
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.pane === 'catalog' || this.underPane === 'catalog') {
        Column() {
          this.catalogViewport({
            interactive: resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving),
          });
        }.width('100%').height('100%')
          .hitTestBehavior(resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) ?
            HitTestMode.Default : HitTestMode.None)
          .accessibilityLevel(resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) ?
            'auto' : 'no-hide-descendants');
      }
      if (this.pane !== 'catalog') {
        if (this.underPane !== undefined && this.underPane !== 'catalog') {
          Stack({ alignContent: Alignment.TopStart }) {
            Column() {
              if (this.underPane === 'group-detail') this.catalogViewport({ interactive: false });
              else this.details({ pane: this.underPane, passive: true });
            }.width('100%').height('100%');
            Column()
              .id('reader-source-under-pane-input-shield')
              .width('100%')
              .height('100%')
              .zIndex(30)
              .hitTestBehavior(HitTestMode.Block)
              .accessibilityLevel('no');
          }.width('100%').height('100%')
            .hitTestBehavior(HitTestMode.None)
            .accessibilityLevel('no-hide-descendants');
        }
        Column() {
          Column() {
            if (this.pane === 'group-detail') {
              this.catalogViewport({
                interactive: resolveSourceCatalogLayerInteractive(this.pane, 'group-detail', this.paneMoving),
              });
            } else {
              this.details({ pane: this.pane });
            }
          }.id(this.pane === 'groups' || this.pane === 'group-detail' ? 'reader-source-v9-groups' : undefined)
            .width('100%').layoutWeight(1);
        }.id(`reader-source-v9-${this.pane}-motion`).width('100%').height('100%')
          .backgroundColor(readerAppColor('TOK_PAPER', this.scheme))
          .translate({ x: this.reduceMotion ? 0 : (1 - this.paneCoverage) * ReaderWindowCoordinator.metrics().windowRect.width })
          .opacity(this.reduceMotion ? this.paneCoverage : 1)
          .hitTestBehavior(this.paneMoving ? HitTestMode.None : HitTestMode.Default);
      }
    }.width('100%').layoutWeight(1);
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      SourceJourneyPageChrome({
        scheme: this.scheme, reduceMotion: this.reduceMotion,
        title: this.batch && (this.pane === 'catalog' || this.pane === 'group-detail') ?
          `已选 ${this.selection.length} 项` : this.title(),
        showBack: !this.embeddedWide || this.pane !== 'catalog',
        expandedLayout: this.expandedLayout, nativeTitle: this.nativeSecondaryTitle(), secondaryChrome: this.secondaryChrome,
        topSafeInset: this.headerTopSafeInset, bottomSafeInset: this.bottomSafeInset(),
        leftSafeInset: readerInteractiveSafeLeft(ReaderWindowCoordinator.metrics()),
        rightSafeInset: readerInteractiveSafeRight(ReaderWindowCoordinator.metrics()),
        menuId: resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) && !this.batch ? `${this.focus}:tools:header` : '',
        menuEnabled: resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) && !this.groupPanel && this.footerEnabled('more'),
        batchMode: this.batch && (this.pane === 'catalog' || this.pane === 'group-detail'),
        batchAllSelected: this.visibleCount > 0 && this.selection.length >= this.visibleCount,
        batchSelectAllEnabled: this.footerEnabled('all'),
        menuVisible: this.more && resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) && !this.batch,
        inputEnabled: this.inputEnabled, contentCovered: this.headerObscured(),
        topFadeProgress: this.topFadeProgress,
        onBack: (): void => { if (this.current() && !this.consumeBack()) this.onBack(); },
        onBatchCancel: (): void => this.performFooterAction('cancel'),
        onBatchToggleAll: (): void => this.performFooterAction('all'),
        onToggleMenu: (): void => this.toggleHeaderMenu(),
        content: (): void => { this.contentWithRecovery(); },
      });
      ReaderBottomSheet({
        visible: this.rowActionSource !== undefined && !this.paneMoving && this.current(),
        specId: 'bookshelf-book-action',
        nativeId: 'reader-source-row-actions',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth,
        drainPendingClose: true,
        hostTransientToast: true,
        content: (): void => { this.rowActionSheetBody(); },
        onRequestClose: (): void => { this.rowActionSource = undefined; this.publishBack(); },
      });
      ReaderBottomSheet({
        visible: this.more && resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) && !this.batch && this.current(),
        specId: 'bookshelf-book-action',
        nativeId: 'reader-source-more-sheet',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        surfaceWidth: resolveSheetSpec('bookshelf-book-action').maxWidth,
        drainPendingClose: true,
        hostTransientToast: true,
        content: (): void => { this.moreActionSheetBody(); },
        onRequestClose: (): void => { this.more = false; this.publishBack(); },
      });
      ReaderBottomSheet({
        visible: this.groupPanel && resolveSourceCatalogLayerInteractive(this.pane, 'catalog', this.paneMoving) && this.current(),
        specId: 'download-sheet',
        nativeId: 'reader-source-filter-sheet',
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        surfaceWidth: resolveSheetSpec('download-sheet').maxWidth,
        maxSurfaceHeight: this.groupFilterSheetLayout().maxSurfaceHeight,
        scrollable: false,
        hasHeader: true,
        hasFooter: true,
        drainPendingClose: true,
        hostTransientToast: true,
        header: (): void => { this.groupSelectorSheetHeader(); },
        content: (): void => { this.groupSelectorSheetBody(); },
        footer: (): void => { this.groupSelectorSheetFooter(); },
        onRequestClose: (): void => { this.groupPanel = false; this.publishBack(); },
      });
      if (this.quickGroupCreateOpen) {
        ReaderDialogHost({
          transitionSubject: 'source-filter-group-create',
          scrimTransition: readerDialogScrimTransition(this.reduceMotion),
          cardTransition: readerDialogCardTransition(this.reduceMotion),
          overlayChromeToken: `source-filter-group-create:${this.identity}`,
          overlayChromeOwner: 'source-journey',
          onDismiss: (): void => this.closeQuickGroupCreate(),
          content: (width: number, height: number): void => {
            this.quickGroupDialog({ width, height });
          },
        });
      }
      SourceCheckSheet({
        visible: this.checkIds.length > 0 && this.current(),
        scheme: this.scheme,
        reduceMotion: this.reduceMotion,
        busy: this.busy,
        blocked: this.snapshot().original?.blocked === true,
        identity: this.identity,
        checkIds: this.checkIds,
        sources: this.snapshot().sources,
        errorMessage: this.error,
        host: (): SourceOrchestrator | undefined => this.host(),
        isCurrent: (): boolean => this.current(),
        acceptsAction: (): boolean => this.acceptsAction(),
        onError: (message: string): void => { this.error = message; },
        onTogglingChange: (toggling: boolean): void => { this.checkBusy = toggling; },
        onClose: (): void => this.closeCheck(),
      });
      if (this.editingGroup !== undefined) {
        ReaderDialogHost({
          transitionSubject: 'source-group-edit',
          dismissible: !this.busy,
          scrimTransition: readerDialogScrimTransition(this.reduceMotion),
          cardTransition: readerDialogCardTransition(this.reduceMotion),
          overlayChromeToken: `source-group-edit:${this.identity}`,
          overlayChromeOwner: 'source-groups',
          onDismiss: (): void => this.closeGroupEditor(),
          content: (width: number, height: number): void => {
            this.groupEditDialog({ width, height });
          },
        });
      }
      if (this.subscriptionDialogOpen) {
        ReaderDialogHost({
          transitionSubject: 'source-subscription-edit',
          dismissible: !this.busy,
          scrimTransition: readerDialogScrimTransition(this.reduceMotion),
          cardTransition: readerDialogCardTransition(this.reduceMotion),
          overlayChromeToken: `source-subscription-edit:${this.identity}`,
          overlayChromeOwner: 'source-subscriptions',
          onDismiss: (): void => this.closeSubscriptionEditor(),
          content: (width: number, height: number): void => {
            this.subscriptionDialog({ width, height });
          },
        });
      }
      if (this.pendingDelete !== undefined) {
        ReaderDialogHost({
          transitionSubject: 'source-delete',
          scrimTransition: readerDialogScrimTransition(this.reduceMotion),
          cardTransition: readerDialogCardTransition(this.reduceMotion),
          overlayChromeToken: `source-delete:${this.identity}`,
          overlayChromeOwner: 'source-journey',
          onDismiss: (): void => this.closeDeleteConfirm(),
          content: (width: number, height: number): void => {
            this.deleteConfirmDialog({ width, height });
          },
        });
      }
      if (this.login !== undefined) {
        ReaderDialogHost({
          transitionSubject: 'source-login',
          dismissible: !this.busy,
          scrimTransition: readerDialogScrimTransition(this.reduceMotion),
          cardTransition: readerDialogCardTransition(this.reduceMotion),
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
