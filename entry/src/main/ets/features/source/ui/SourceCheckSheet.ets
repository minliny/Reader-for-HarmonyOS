import { LengthMetrics } from '@kit.ArkUI';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { BookSource, SourceCheckOutcome } from '../../../common/SourceContracts';
import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { StatusBadge, type ReaderStatusBadgeStatus } from '../../../ui/controls/StatusBadge';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import {
  READER_FEEDBACK_ACTION_LONG_MS,
  READER_FEEDBACK_ACTION_MS,
  READER_FEEDBACK_BRIEF_MS,
  ReaderTransientFeedback,
} from '../../../ui/feedback/ReaderTransientFeedback';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import {
  ReaderDelayedRowPress,
  readerAnimatePress,
  readerPressAnimation,
  readerPressOpacity,
  readerPressScale,
} from '../../../ui/foundation/ReaderPressMotion';
import {
  readerScaledControlHeight,
  resolveSourceControlHeight,
  SOURCE_FILTER_CHIP_MIN_WIDTH,
  SOURCE_FORM_INPUT_RADIUS,
} from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { SourceActionDock } from './SourceActionDock';
import { collectSourceExpectedVersions } from '../application/SourceCatalogPolicy';
import {
  applyCheckItemResult,
  buildSourceCheckSheetRows,
  collectDisableExpectedVersions,
  formatSourceCheckDuration,
  initCheckItems,
  mergeCheckItemsWithSources,
  resolveSourceCheckEmptyState,
  resolveSourceCheckFooterState,
  resolveSourceCheckKeyword,
  runSourceCheckBatch,
  SOURCE_CHECK_BATCH_CONCURRENCY,
  SOURCE_CHECK_DEPTH_LABELS,
  SOURCE_CHECK_KEYWORD_PRESETS,
  sourceCheckConfigSummary,
  sourceCheckLevelsForDepth,
  sourceCheckSheetRowChanged,
  sourceCheckSheetRowKey,
  sourceCheckTotalDurationMs,
  summarizeSourceCheckItems,
  updateCheckItem,
  type SourceCheckFilter,
  type SourceCheckItemState,
  type SourceCheckSheetRow,
  type SourceCheckSummary,
} from '../application/SourceCheckSession';
import type { SourceOrchestrator, SourceToggleBatchResult, SourceV9CheckOptions } from '../application/SourceOrchestrator';

const EMPTY_CHECK_SUMMARY: SourceCheckSummary = summarizeSourceCheckItems([]);

@Component
struct SourceCheckFilterChip {
  @Prop filterId: SourceCheckFilter = 'all';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop enabledChip: boolean = false;
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  onSelect: (id: SourceCheckFilter) => void = (): void => {};

  build() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text(this.label)
        .fontSize(12)
        .lineHeight('16fp')
        .fontWeight(this.selected ? FontWeight.Medium : FontWeight.Normal)
        .fontFeature('"tnum" 1')
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor(this.selected ? 'app.sourceUi.onPrimary' : 'TOK_INK', this.scheme));
    }
      .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
      .height(resolveSourceControlHeight('filterChip', this.fontScale))
      .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
      .padding({ left: 12, right: 12 })
      .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
      .attributeModifier(new ReaderPressFeedback(
        readerAppColor(this.selected ? 'app.sourceUi.primary' : 'TOK_CARD_BG', this.scheme),
        this.scheme, 'native', 'native', this.enabledChip))
      .border({
        width: this.selected ? 0 : TOK_BORDER_W,
        color: readerAppColor('TOK_LINE_STRONG', this.scheme),
        radius: 999,
      })
      .enabled(this.enabledChip)
      .accessibilitySelected(this.selected)
      .onClick((): void => {
        if (this.enabledChip) {
          this.onSelect(this.filterId);
        }
      });
  }
}

@Component
struct SourceCheckConfigChip {
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop enabledChip: boolean = true;
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  onSelect: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text(this.label)
        .fontSize(12)
        .lineHeight('16fp')
        .halfLeading(true)
        .fontWeight(this.selected ? FontWeight.Medium : FontWeight.Normal)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor(this.selected ? 'app.sourceUi.onPrimary' : 'TOK_INK', this.scheme));
    }
      .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
      .height(resolveSourceControlHeight('filterChip', this.fontScale))
      .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
      .padding({ left: 12, right: 12 })
      .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
      .attributeModifier(new ReaderPressFeedback(
        readerAppColor(this.selected ? 'app.sourceUi.primary' : 'TOK_SURFACE_FIELD', this.scheme),
        this.scheme, 'native', 'native', this.enabledChip))
      .border({
        width: this.selected ? 0 : TOK_BORDER_W,
        color: readerAppColor('TOK_LINE_STRONG', this.scheme),
        radius: 999,
      })
      .enabled(this.enabledChip)
      .accessibilitySelected(this.selected)
      .onClick((): void => {
        if (this.enabledChip) {
          this.onSelect();
        }
      });
  }
}

@Component
struct SourceCheckRowView {
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @Prop row: SourceCheckSheetRow;
  @Prop @Watch('clearPress') scrollCancelSeq: number = 0;
  @State private pressed: boolean = false;
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.row.reduceMotion, (): void => {
      this.pressed = key.length > 0;
    });
  });
  onToggleExpand: (sourceId: string) => void = (): void => {};
  onToggleLogs: (sourceId: string) => void = (): void => {};
  onRecheckOne: (sourceId: string) => void = (): void => {};
  onToggleSingle: (sourceId: string, enabled: boolean) => void = (): void => {};

  aboutToDisappear(): void {
    this.clearPress();
  }

  private clearPress(): void {
    this.rowPress.cancel();
  }

  private statusBadgeFor(status: string): ReaderStatusBadgeStatus {
    if (status === 'pass') return 'success';
    if (status === 'running') return 'enabled';
    if (status === 'pending') return 'pending';
    if (status === 'cancelled' || status === 'incomplete' || status === 'not_supported' || status === 'notSupported') return 'neutral';
    return 'error';
  }

  private summaryIcon(status: string): ReaderUiSymbolKind {
    if (status === 'pass') return 'check';
    if (status === 'pending' || status === 'incomplete') return 'clock';
    if (status === 'notSupported') return 'info';
    return 'error';
  }

  private summaryIconColor(status: string): ReaderAppColorRole {
    if (status === 'pass') return 'app.status.good';
    if (status === 'pending' || status === 'notSupported') return 'TOK_MUTED';
    if (status === 'incomplete') return 'app.status.warning';
    return 'app.status.checkError';
  }

  private summaryIconBg(status: string): ReaderAppColorRole {
    if (status === 'pass') return 'app.status.goodSoft';
    if (status === 'pending' || status === 'notSupported') return 'app.sourceUi.field';
    if (status === 'incomplete') return 'app.status.warningSoft';
    return 'app.status.checkErrorSoft';
  }

  private errorTextColor(status: string): ReaderAppColorRole {
    if (status === 'notSupported') return 'TOK_MUTED';
    if (status === 'incomplete') return 'app.status.warning';
    return 'app.status.checkError';
  }

  private errorBgColor(status: string): ReaderAppColorRole {
    if (status === 'notSupported') return 'app.sourceUi.field';
    if (status === 'incomplete') return 'app.status.warningSoft';
    return 'app.status.checkErrorSoft';
  }

  private stepStatusColor(status: string): ReaderAppColorRole {
    if (status === 'pass') return 'app.status.good';
    if (status === 'running') return 'TOK_PRIMARY_DARK';
    if (status === 'fail' || status === 'blocked') return 'app.status.checkError';
    return 'TOK_MUTED';
  }

  private stepStatusBg(status: string): ReaderAppColorRole {
    if (status === 'pass') return 'app.status.goodSoft';
    if (status === 'running') return 'TOK_PRIMARY_SOFT';
    if (status === 'fail' || status === 'blocked') return 'app.status.checkErrorSoft';
    return 'app.sourceUi.field';
  }

  @Builder
  private summaryView() {
    Row({ space: 8 }) {
      Stack({ alignContent: Alignment.Center }) {
        if (this.row.active) {
          LoadingProgress()
            .width(16)
            .height(16)
            .color(readerAppColor('app.sourceUi.primary', this.row.scheme))
            .enableLoading(!this.row.reduceMotion)
            .accessibilityLevel('no');
        } else if (this.row.batchMode) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.summaryIcon(this.row.status)),
            iconSize: 13,
            iconColor: readerAppColor(this.summaryIconColor(this.row.status), this.row.scheme),
          });
        } else {
          Text(this.row.category === 'comic' ? '漫' : '文')
            .fontSize(12.5)
            .lineHeight('17fp')
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor(this.row.category === 'comic' ? 'TOK_ACCENT' : 'TOK_PRIMARY_DARK', this.row.scheme));
        }
      }
      .width(28)
      .height(28)
      .borderRadius(14)
      .flexShrink(0)
      .backgroundColor(this.row.active ? Color.Transparent : readerAppColor(
        this.row.batchMode ? this.summaryIconBg(this.row.status) :
          this.row.category === 'comic' ? 'TOK_SURFACE_FIELD' : 'TOK_PRIMARY_SOFT',
        this.row.scheme));

      Column({ space: 2 }) {
        Text(this.row.title)
          .width('100%')
          .fontSize(14)
          .lineHeight('19fp')
          .fontWeight(FontWeight.Medium)
          .maxLines(this.fontScale >= 1.6 ? 2 : 1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor(this.row.enabled ? 'TOK_INK' : 'TOK_MUTED', this.row.scheme));

        Text(this.row.subtitle)
          .width('100%')
          .fontSize(11.5)
          .lineHeight('15fp')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_MUTED', this.row.scheme));
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);

      Row({ space: 6 }) {
        if (!this.row.enabled) {
          StatusBadge({ status: 'paused', text: '已停用', label: '已停用' })
            .flexShrink(0);
        }
        StatusBadge({
          status: this.statusBadgeFor(this.row.status),
          text: this.row.detail,
          label: this.row.detail,
        }).flexShrink(0);
        if (this.row.batchMode && this.row.done) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.row.expanded ? 'chevronUp' : 'chevronDown'),
            iconSize: 13,
            iconColor: readerAppColor('TOK_MUTED', this.row.scheme),
          });
        }
      }.alignItems(VerticalAlign.Center).flexShrink(0);
    }
    .width('100%')
    .alignItems(VerticalAlign.Center)
    .constraintSize({ minHeight: readerScaledControlHeight(54, 24, this.fontScale) })
    .padding({ left: 12, right: 12, top: 8, bottom: 8 })
    .borderRadius(12)
    .attributeModifier(new ReaderPressFeedback(
      readerAppColor('TOK_CARD_BG', this.row.scheme),
      this.row.scheme,
      12,
      12,
      this.row.batchMode && this.row.done,
      this.pressed,
      false,
    ))
    .scale(readerPressScale(this.pressed, this.row.reduceMotion))
    .opacity(readerPressOpacity(this.pressed, this.row.reduceMotion))
    .animation(readerPressAnimation(this.row.reduceMotion))
    .border({ width: TOK_BORDER_W, color: readerAppColor(this.row.expanded ? 'TOK_PRIMARY_BORDER' : 'TOK_LINE', this.row.scheme) })
    .onTouch((event: TouchEvent): void => {
      this.rowPress.observe(event, this.row.id, this.row.batchMode && this.row.done);
    })
    .onClick((): void => {
      if (this.row.batchMode && this.row.done) {
        this.onToggleExpand(this.row.sourceId);
      }
    });
  }

  @Builder
  private stepView() {
    Row({ space: 8 }) {
      Stack({ alignContent: Alignment.Center }) {
        if (this.row.active) {
          LoadingProgress()
            .width(14)
            .height(14)
            .color(readerAppColor('TOK_PRIMARY_DARK', this.row.scheme))
            .enableLoading(!this.row.reduceMotion)
            .accessibilityLevel('no');
        } else {
          ReaderSymbolIcon({
            symbol: readerUiSymbol(this.row.status === 'pass' ? 'check' :
              (this.row.status === 'fail' || this.row.status === 'blocked') ? 'close' : 'clock'),
            iconSize: 11,
            iconColor: readerAppColor(this.stepStatusColor(this.row.status), this.row.scheme),
          });
        }
      }
      .width(20)
      .height(20)
      .borderRadius(10)
      .flexShrink(0)
      .backgroundColor(this.row.active ? Color.Transparent : readerAppColor(this.stepStatusBg(this.row.status), this.row.scheme));

      Column({ space: 2 }) {
        Row({ space: 6 }) {
          Text(this.row.title)
            .fontSize(13)
            .lineHeight('18fp')
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_INK', this.row.scheme));
          Text(this.row.subtitle)
            .fontSize(11)
            .lineHeight('15fp')
            .fontColor(readerAppColor('TOK_MUTED', this.row.scheme));
        }.alignItems(VerticalAlign.Center);

        Text(this.row.detail)
          .fontSize(11.5)
          .lineHeight('16fp')
          .fontColor(readerAppColor(this.stepStatusColor(this.row.status), this.row.scheme));
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);

      if (this.row.durationText.length > 0) {
        Text(this.row.durationText)
          .fontSize(11.5)
          .lineHeight('16fp')
          .fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_MUTED', this.row.scheme));
      }
    }
    .width('100%')
    .padding({ left: 14, right: 12, top: 6, bottom: 6 })
    .borderRadius(10)
    .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.row.scheme));
  }

  @Builder
  private errorView() {
    Column({ space: 2 }) {
      Text(this.row.detail)
        .width('100%')
        .fontSize(12)
        .lineHeight('17fp')
        .fontColor(readerAppColor(this.errorTextColor(this.row.status), this.row.scheme))
        .textSelectable(TextSelectableMode.SELECTABLE_UNFOCUSABLE);
    }
    .width('100%')
    .padding({ left: 12, right: 12, top: 8, bottom: 8 })
    .borderRadius(10)
    .backgroundColor(readerAppColor(this.errorBgColor(this.row.status), this.row.scheme));
  }

  @Builder
  private logToggleView() {
    Row() {
      ReaderButton({
        label: this.row.title,
        variant: 'subtle',
        visualSize: 'small',
        controlHeight: 30,
        scheme: this.row.scheme,
        onAction: (): void => { this.onToggleLogs(this.row.sourceId); },
      });
    }.width('100%').padding({ left: 8, right: 8, top: 2, bottom: 2 });
  }

  @Builder
  private logView() {
    Text(this.row.title)
      .width('100%')
      .padding({ left: 10, right: 10, top: 2, bottom: 2 })
      .fontSize(11.5)
      .lineHeight('16fp')
      .fontColor(readerAppColor(this.row.status === 'fail' ? 'app.status.checkError' : 'TOK_MUTED', this.row.scheme))
      .textSelectable(TextSelectableMode.SELECTABLE_UNFOCUSABLE);
  }

  @Builder
  private actionsView() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
      if (this.row.batchMode) {
        ReaderButton({
          label: '重测此源',
          variant: 'subtle',
          visualSize: 'small',
          controlHeight: 32,
          scheme: this.row.scheme,
          actionEnabled: !this.row.actionBusy,
          onAction: (): void => { this.onRecheckOne(this.row.sourceId); },
        });
      }
      ReaderButton({
        label: this.row.enabled ? '禁用此源' : '重新启用',
        variant: this.row.enabled ? 'danger' : 'primary',
        visualSize: 'small',
        controlHeight: 32,
        scheme: this.row.scheme,
        actionEnabled: !this.row.actionBusy && !this.row.actionBlocked,
        onAction: (): void => { this.onToggleSingle(this.row.sourceId, this.row.enabled); },
      });
    }
    .width('100%')
    .padding({ left: 8, right: 8, top: 4, bottom: 6 });
  }

  build() {
    if (this.row.kind === 'summary') {
      this.summaryView();
    } else if (this.row.kind === 'step') {
      this.stepView();
    } else if (this.row.kind === 'error') {
      this.errorView();
    } else if (this.row.kind === 'log-toggle') {
      this.logToggleView();
    } else if (this.row.kind === 'log') {
      this.logView();
    } else {
      this.actionsView();
    }
  }
}

@Component
export struct SourceCheckSheet {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerSystemFontScale') private fontScale: number = 1;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationAppearance: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop @Watch('onSessionInputsChanged') visible: boolean = false;
  @Prop @Watch('onUiStateChanged') scheme: string = 'day';
  @Prop @Watch('onUiStateChanged') reduceMotion: boolean = false;
  @Prop @Watch('onUiStateChanged') busy: boolean = false;
  @Prop @Watch('onUiStateChanged') blocked: boolean = false;
  @Prop identity: string = '';
  @Prop @Watch('onSessionInputsChanged') checkIds: string[] = [];
  @Prop @Watch('onSourcesChanged') sources: BookSource[] = [];
  @Prop errorMessage: string = '';
  host: () => SourceOrchestrator | undefined = (): SourceOrchestrator | undefined => undefined;
  isCurrent: () => boolean = (): boolean => false;
  acceptsAction: () => boolean = (): boolean => false;
  onError: (message: string) => void = (): void => {};
  onTogglingChange: (toggling: boolean) => void = (): void => {};
  onClose: () => void = (): void => {};

  @State private checkMode: number = 0;
  @State private checkDepth: number = 1;
  @State private checkKeyword: string = '';
  @State private cfgOpen: boolean = false;
  @State private running: boolean = false;
  @State private recheckingId: string = '';
  @State private toggling: boolean = false;
  @State private currentStage: string = '';
  @State private filter: SourceCheckFilter = 'all';
  @State private expandedId: string = '';
  @State private logsExpandedId: string = '';
  @State private runError: string = '';
  @State private summary: SourceCheckSummary = EMPTY_CHECK_SUMMARY;
  @State private visibleRowCount: number = 0;
  @State private scrollCancelSeq: number = 0;

  private items: SourceCheckItemState[] = [];
  private retestIds: string[] = [];
  private readonly rows = new ReaderArrayDataSource<SourceCheckSheetRow>();
  private readonly transientFeedback = new ReaderTransientFeedback();
  private checkGeneration: number = 0;
  private mounted: boolean = false;
  private activeSessionKey: string = '';

  aboutToAppear(): void {
    this.mounted = true;
    this.onSessionInputsChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.scrollCancelSeq += 1;
    ++this.checkGeneration;
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.toggling = false;
    this.onTogglingChange(false);
    this.transientFeedback.reset();
  }

  private onSessionInputsChanged(): void {
    if (!this.mounted) return;
    if (!this.visible || this.checkIds.length === 0) {
      if (this.activeSessionKey.length > 0) {
        this.activeSessionKey = '';
        this.scrollCancelSeq += 1;
        ++this.checkGeneration;
        this.running = false;
        this.recheckingId = '';
        this.retestIds = [];
        this.toggling = false;
        this.currentStage = '';
        this.onTogglingChange(false);
        this.transientFeedback.reset();
        this.items = [];
        this.syncRows();
      }
      return;
    }
    const nextKey = JSON.stringify(this.checkIds);
    if (nextKey === this.activeSessionKey) return;
    this.activeSessionKey = nextKey;
    this.scrollCancelSeq += 1;
    ++this.checkGeneration;
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.toggling = false;
    this.currentStage = '';
    this.cfgOpen = false;
    this.filter = 'all';
    this.expandedId = '';
    this.logsExpandedId = '';
    this.runError = '';
    this.onTogglingChange(false);
    this.transientFeedback.reset();
    this.items = initCheckItems(this.checkIds, this.sources);
    this.syncRows();
  }

  private onUiStateChanged(): void {
    if (!this.mounted || this.items.length === 0) return;
    this.syncRows();
  }

  private onSourcesChanged(): void {
    if (!this.mounted || this.items.length === 0) return;
    this.items = mergeCheckItemsWithSources(this.items, this.sources);
    this.syncRows();
  }

  private syncRows(): void {
    const mode: 'search' | 'explore' = this.checkMode === 0 ? 'search' : 'explore';
    const levels = sourceCheckLevelsForDepth(this.checkDepth);
    this.summary = summarizeSourceCheckItems(this.items);
    const retestingIds = this.recheckingId.length > 0 ? this.retestIds.concat(this.recheckingId) : this.retestIds;
    const projected = buildSourceCheckSheetRows({
      batch: this.isBatchMode(),
      items: this.items,
      mode,
      requestedLevels: levels,
      filter: this.filter,
      expandedId: this.expandedId,
      logsExpandedId: this.logsExpandedId,
      currentStage: this.currentStage,
      retestingIds,
      scheme: this.scheme,
      reduceMotion: this.reduceMotion,
      actionBlocked: this.blocked,
      actionBusy: this.isBusy(),
    });
    this.visibleRowCount = projected.length;
    this.rows.syncRows(projected, sourceCheckSheetRowKey, sourceCheckSheetRowChanged);
  }

  private isBatchMode(): boolean {
    return this.items.length > 1 || this.checkIds.length > 1;
  }

  private isBusy(): boolean {
    return this.running || this.recheckingId.length > 0 || this.toggling || this.busy;
  }

  private canClose(): boolean {
    return this.mounted && !this.toggling && !this.busy;
  }

  private closeSheet(): void {
    if (!this.canClose()) return;
    this.scrollCancelSeq += 1;
    ++this.checkGeneration;
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.currentStage = '';
    this.onTogglingChange(false);
    this.transientFeedback.reset();
    this.onClose();
  }

  private sheetWidth(): number {
    this.metricsRevision;
    const width = ReaderWindowCoordinator.metrics().windowRect.width;
    const maxW = resolveSheetSpec('source-v9-check').maxWidth;
    return width > 0 ? Math.min(width, maxW) : Math.min(390, maxW);
  }

  private sheetMaxHeight(): number {
    this.metricsRevision;
    const height = ReaderWindowCoordinator.metrics().windowRect.height;
    return Math.round((height > 0 ? height : 780) * 0.84);
  }

  private checkOptions(): SourceV9CheckOptions {
    const mode: 'search' | 'explore' = this.checkMode === 0 ? 'search' : 'explore';
    return {
      mode,
      levels: sourceCheckLevelsForDepth(this.checkDepth),
      keyword: mode === 'search' ? resolveSourceCheckKeyword(this.checkKeyword) : '',
    };
  }

  private startChecks(): void {
    if (this.isBatchMode()) {
      void this.runBatch(this.items.map((item: SourceCheckItemState): BookSource => item.source), true);
    } else {
      void this.runSingle();
    }
  }

  private recheckFailed(): void {
    const recheckSet = new Set(this.summary.recheckIds);
    const targets = this.items
      .filter((item: SourceCheckItemState): boolean => recheckSet.has(item.source.sourceId))
      .map((item: SourceCheckItemState): BookSource => item.source);
    if (targets.length > 0) {
      void this.runBatch(targets, false);
    }
  }

  private stopChecks(): void {
    if (!this.mounted) return;
    ++this.checkGeneration;
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.currentStage = '';
    this.items = this.items.map((item: SourceCheckItemState): SourceCheckItemState =>
      item.active ? { source: item.source, outcome: item.outcome, error: item.error, active: false } : item);
    this.syncRows();
  }

  private async runSingle(): Promise<void> {
    const orchestrator = this.host();
    const target = this.items[0]?.source;
    if (!this.isCurrent() || orchestrator === undefined || this.isBusy() || target === undefined) return;
    const generation = ++this.checkGeneration;
    const active = (): boolean => this.mounted && this.visible && this.isCurrent() &&
      this.host() === orchestrator && this.checkGeneration === generation;
    const options = this.checkOptions();
    this.transientFeedback.reset();
    this.running = true;
    this.cfgOpen = false;
    this.runError = '';
    this.retestIds = [];
    this.currentStage = options.levels[0] ?? 'L1';
    this.onError('');
    this.items = [{ source: target, active: true }];
    this.syncRows();

    try {
      const outcome = await orchestrator.check(
        this.identity,
        target.sourceId,
        options,
        active,
        (stage: string): void => {
          if (active()) {
            this.currentStage = stage;
            this.syncRows();
          }
        },
      );
      if (!active()) return;
      this.items = applyCheckItemResult(this.items, target.sourceId, target, outcome);
      this.syncRows();
      await orchestrator.reload(this.identity);
    } catch (error) {
      if (active()) {
        const message = errorMessageOf(error);
        this.runError = message;
        this.items = applyCheckItemResult(this.items, target.sourceId, target, undefined, message);
        this.syncRows();
      }
    } finally {
      if (active()) {
        this.running = false;
        this.currentStage = '';
        this.syncRows();
      }
    }
  }

  private async runBatch(targets: BookSource[], resetAll: boolean): Promise<void> {
    const orchestrator = this.host();
    if (!this.isCurrent() || orchestrator === undefined || this.isBusy() || targets.length === 0) return;
    const generation = ++this.checkGeneration;
    const active = (): boolean => this.mounted && this.visible && this.isCurrent() &&
      this.host() === orchestrator && this.checkGeneration === generation;
    const options = this.checkOptions();
    const targetIds = new Set(targets.map((source: BookSource): string => source.sourceId));
    this.transientFeedback.reset();
    this.running = true;
    this.cfgOpen = false;
    this.runError = '';
    if (resetAll) {
      this.retestIds = [];
      this.expandedId = '';
      this.logsExpandedId = '';
      this.filter = 'all';
      this.items = this.items.map((item: SourceCheckItemState): SourceCheckItemState =>
        ({ source: item.source, active: false }));
    } else {
      this.retestIds = targets.map((source: BookSource): string => source.sourceId);
      if (targetIds.has(this.expandedId)) {
        this.expandedId = '';
        this.logsExpandedId = '';
      }
      this.items = this.items.map((item: SourceCheckItemState): SourceCheckItemState =>
        targetIds.has(item.source.sourceId) ? { source: item.source, active: false } : item);
    }
    this.onError('');
    this.syncRows();

    try {
      await runSourceCheckBatch(
        targets,
        SOURCE_CHECK_BATCH_CONCURRENCY,
        active,
        async (source: BookSource): Promise<SourceCheckOutcome | undefined> =>
          orchestrator.check(this.identity, source.sourceId, options, active),
        (sourceId: string): void => {
          if (!active()) return;
          const existing = this.items.find((item: SourceCheckItemState): boolean => item.source.sourceId === sourceId);
          if (existing !== undefined) {
            this.items = updateCheckItem(this.items, { source: existing.source, active: true });
            this.syncRows();
          }
        },
        (source: BookSource, outcome?: SourceCheckOutcome, error?: string): void => {
          if (!active()) return;
          this.items = applyCheckItemResult(this.items, source.sourceId, source, outcome, error);
          this.syncRows();
        },
      );
      if (active()) {
        await orchestrator.reload(this.identity);
      }
    } catch (error) {
      if (active()) {
        this.runError = errorMessageOf(error);
      }
    } finally {
      if (active()) {
        this.running = false;
        this.retestIds = [];
        this.syncRows();
        this.onRunFinished();
      }
    }
  }

  private async recheckOne(sourceId: string): Promise<void> {
    const orchestrator = this.host();
    const target = this.items.find((item: SourceCheckItemState): boolean => item.source.sourceId === sourceId)?.source;
    if (!this.isCurrent() || orchestrator === undefined || this.isBusy() || target === undefined) return;
    const generation = ++this.checkGeneration;
    const active = (): boolean => this.mounted && this.visible && this.isCurrent() &&
      this.host() === orchestrator && this.checkGeneration === generation;
    const options = this.checkOptions();
    this.transientFeedback.reset();
    this.runError = '';
    this.onError('');
    this.recheckingId = sourceId;
    this.items = updateCheckItem(this.items, { source: target, active: true });
    this.syncRows();

    try {
      const outcome = await orchestrator.check(this.identity, sourceId, options, active);
      if (!active()) return;
      this.items = applyCheckItemResult(this.items, sourceId, target, outcome);
      this.expandedId = sourceId;
      this.syncRows();
      await orchestrator.reload(this.identity);
    } catch (error) {
      if (active()) {
        this.items = applyCheckItemResult(this.items, sourceId, target, undefined, errorMessageOf(error));
        this.expandedId = sourceId;
        this.syncRows();
      }
    } finally {
      if (active() && this.recheckingId === sourceId) {
        this.recheckingId = '';
        this.syncRows();
      }
    }
  }

  // Disable offers are the strict whitelist from summarizeSourceCheckItems:
  // only enabled sources with a confirmed rule failure. There is no fallback
  // to every failed source, because network, login, storage, request and
  // unsupported-capability failures do not prove the rule is broken.
  private batchDisableLabel(): string {
    return `禁用失效项 (${this.summary.recommendedDisableIds.length})`;
  }

  private setToggling(value: boolean): void {
    if (this.toggling === value) return;
    this.toggling = value;
    this.onTogglingChange(value);
    if (this.mounted && this.items.length > 0) {
      this.syncRows();
    }
  }

  private onRunFinished(): void {
    if (!this.mounted || !this.visible || !this.isCurrent() || !this.isBatchMode()) return;
    const targetIds = this.summary.recommendedDisableIds;
    if (targetIds.length === 0 || this.blocked) return;
    const generation = this.checkGeneration;
    const message = `${targetIds.length} 个规则失效书源仍在启用`;
    this.transientFeedback.show(
      (): Object => this.getUIContext(),
      {
        message,
        mark: '!',
        key: `source-check:failed:${generation}:${targetIds.length}`,
        duration: READER_FEEDBACK_ACTION_LONG_MS,
        action: {
          label: '禁用失效项',
          onAction: (): void => {
            if (this.checkGeneration === generation && this.acceptsAction()) {
              const liveIds = targetIds.filter((id: string): boolean => this.summary.recommendedDisableIds.includes(id));
              if (liveIds.length > 0) {
                void this.disableSources(liveIds);
              }
            }
          },
        },
      },
      (): boolean => this.mounted && this.visible && this.isCurrent() &&
        this.checkGeneration === generation && !this.blocked,
    );
  }

  private async runToggle(
    targetIds: string[],
    nextEnabled: boolean,
    blockedMessage: string,
    onUpdated: (result: SourceToggleBatchResult, generation: number) => void,
    expectedSourceVersions?: Record<string, string>,
  ): Promise<void> {
    const orchestrator = this.host();
    if (!this.mounted || !this.visible || !this.isCurrent() ||
      orchestrator === undefined || this.isBusy() || this.blocked || targetIds.length === 0) return;
    const generation = this.checkGeneration;
    this.runError = '';
    this.onError('');
    this.setToggling(true);
    try {
      const result = await orchestrator.setEnabled(
        this.identity,
        targetIds,
        nextEnabled,
        true,
        expectedSourceVersions,
      );
      if (!this.mounted || !this.visible || !this.isCurrent() || this.checkGeneration !== generation) return;
      if (result.blocked) {
        this.runError = blockedMessage;
        return;
      }
      if (result.updatedIds.length > 0) {
        onUpdated(result, generation);
      } else if (result.errorMessage !== undefined && result.errorMessage.length > 0) {
        this.runError = result.errorMessage;
        this.onError(result.errorMessage);
      }
    } finally {
      if (this.mounted && this.checkGeneration === generation) {
        this.setToggling(false);
      }
    }
  }

  private async disableSources(targetIds: string[]): Promise<void> {
    const expectedVersions = collectDisableExpectedVersions(this.items, targetIds);
    const qualifiedIds = targetIds.filter((id: string): boolean => expectedVersions[id] !== undefined);
    if (qualifiedIds.length === 0) {
      this.runError = '书源规则已变化，请重新检测后再禁用';
      this.onError(this.runError);
      return;
    }
    const single = !this.isBatchMode();
    await this.runToggle(
      qualifiedIds,
      false,
      '部分书源状态待核对，请关闭检测面板后在页面顶部核对原操作',
      (result: SourceToggleBatchResult, generation: number): void => {
        const disabledIds = result.updatedIds.slice();
        const undoVersions: Record<string, string> = {};
        if (result.updatedVersions !== undefined) {
          for (const entry of Object.entries(result.updatedVersions)) {
            undoVersions[entry[0]] = entry[1];
          }
        }
        const message = result.failedCount > 0
          ? `已禁用 ${disabledIds.length} 个书源，${result.failedCount} 个失败`
          : single ? '已禁用此书源' : `已禁用 ${disabledIds.length} 个书源`;
        this.transientFeedback.show(
          (): Object => this.getUIContext(),
          {
            message,
            tone: 'success',
            mark: '✓',
            key: `source-check:disabled:${generation}:${disabledIds.join(',')}`,
            duration: READER_FEEDBACK_ACTION_MS,
            action: {
              label: '撤销',
              onAction: (): void => {
                if (this.checkGeneration === generation && this.acceptsAction()) {
                  void this.undoDisable(disabledIds, undoVersions);
                }
              },
            },
          },
          (): boolean => this.mounted && this.visible && this.isCurrent() && this.checkGeneration === generation,
        );
      },
      expectedVersions,
    );
  }

  private async undoDisable(
    disabledIds: string[],
    expectedSourceVersions?: Record<string, string>,
  ): Promise<void> {
    await this.runToggle(
      disabledIds,
      true,
      '恢复启用状态待核对，请关闭检测面板后在页面顶部核对原操作',
      (result: SourceToggleBatchResult, generation: number): void => {
        const message = result.failedCount > 0
          ? `已恢复启用 ${result.updatedIds.length} 个书源，${result.failedCount} 个失败`
          : `已恢复启用 ${result.updatedIds.length} 个书源`;
        this.transientFeedback.show(
          (): Object => this.getUIContext(),
          {
            message,
            tone: 'success',
            key: `source-check:undo:${generation}:${result.updatedIds.join(',')}`,
            duration: READER_FEEDBACK_BRIEF_MS,
          },
          (): boolean => this.mounted && this.visible && this.isCurrent() && this.checkGeneration === generation,
        );
      },
      expectedSourceVersions,
    );
  }

  private async toggleSingleSource(sourceId: string, currentEnabled: boolean): Promise<void> {
    const targetName = this.items.find((item: SourceCheckItemState): boolean => item.source.sourceId === sourceId)?.source.name ?? '书源';
    const nextEnabled = !currentEnabled;
    const expectedVersions = collectSourceExpectedVersions(
      this.items.map((item: SourceCheckItemState): BookSource => item.source),
      [sourceId],
    );
    await this.runToggle(
      [sourceId],
      nextEnabled,
      '书源状态待核对，请关闭检测面板后在页面顶部核对原操作',
      (_result: SourceToggleBatchResult, generation: number): void => {
        this.transientFeedback.show(
          (): Object => this.getUIContext(),
          {
            message: nextEnabled ? `已启用「${targetName}」` : `已禁用「${targetName}」`,
            tone: 'success',
            key: `source-check:toggle-one:${generation}:${sourceId}:${nextEnabled}`,
            duration: READER_FEEDBACK_BRIEF_MS,
          },
          (): boolean => this.mounted && this.visible && this.isCurrent() && this.checkGeneration === generation,
        );
      },
      expectedVersions,
    );
  }

  private headerAccessoryText(): string {
    if (this.isBatchMode()) {
      return `${this.summary.done}/${this.summary.total}`;
    }
    const first = this.items[0];
    if (first !== undefined && !first.active && first.outcome !== undefined) {
      return formatSourceCheckDuration(sourceCheckTotalDurationMs(first.outcome));
    }
    return this.running ? '检测中' : '';
  }

  private failureBreakdownText(): string {
    const parts: string[] = [];
    if (this.summary.rule > 0) parts.push(`规则失效 ${this.summary.rule}`);
    if (this.summary.network > 0) parts.push(`网络异常 ${this.summary.network}`);
    if (this.summary.auth > 0) parts.push(`需要登录 ${this.summary.auth}`);
    if (this.summary.storage > 0) parts.push(`存储异常 ${this.summary.storage}`);
    if (this.summary.request > 0) parts.push(`请求构建失败 ${this.summary.request}`);
    if (this.summary.noResults > 0) parts.push(`无搜索结果 ${this.summary.noResults}`);
    if (this.summary.other > 0) parts.push(`其他失败 ${this.summary.other}`);
    return parts.join(' · ');
  }

  private effectiveError(): string {
    return this.runError.length > 0 ? this.runError : this.errorMessage;
  }

  @Builder
  private headerAccessory() {
    if (this.headerAccessoryText().length > 0) {
      Text(this.headerAccessoryText())
        .fontSize(12)
        .lineHeight('16fp')
        .fontWeight(FontWeight.Medium)
        .fontFeature('"tnum" 1')
        .fontColor(readerAppColor('TOK_MUTED', this.scheme))
        .margin({ right: 4 });
    }
  }

  @Builder
  private sheetHeader() {
    ReaderBoundedSurfaceHeader({
      specId: 'source-v9-check',
      title: '书源检测报告',
      surfaceWidth: this.sheetWidth(),
      actionEnabled: this.canClose(),
      closeFocusId: 'reader-source-v9-check-close',
      scheme: this.scheme === 'night' ? 'night' : 'day',
      accessory: (): void => { this.headerAccessory(); },
      onClose: (): void => { this.closeSheet(); },
    });
  }

  private configEditable(): boolean {
    return !this.running && this.recheckingId.length === 0;
  }

  private hasCustomConfig(): boolean {
    return this.checkMode !== 0 || this.checkDepth !== 1 || resolveSourceCheckKeyword(this.checkKeyword).length > 0;
  }

  @Builder
  private configSection() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Text(sourceCheckConfigSummary(this.checkMode === 0 ? 'search' : 'explore', this.checkDepth, this.checkKeyword))
          .layoutWeight(1)
          .fontSize(12.5)
          .lineHeight('17fp')
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Row({ space: 4 }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('filter'),
              iconSize: 14,
              iconColor: readerAppColor(this.cfgOpen || this.hasCustomConfig() ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme),
            });
            Text(this.cfgOpen ? '收起' : '筛选')
              .fontSize(12)
              .lineHeight('16fp')
              .halfLeading(true)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor(this.cfgOpen || this.hasCustomConfig() ? 'TOK_PRIMARY_DARK' : 'TOK_MUTED', this.scheme));
            if (this.hasCustomConfig()) {
              Row().width(6).height(6).borderRadius(3).backgroundColor(readerAppColor('TOK_DANGER', this.scheme));
            }
          }.alignItems(VerticalAlign.Center);
        }
          .id('reader-source-v9-check-config-trigger')
          .controlSize(resolveSourceControlHeight('filterChip', this.fontScale) < 44 ? ControlSize.SMALL : ControlSize.NORMAL)
          .height(resolveSourceControlHeight('filterChip', this.fontScale))
          .constraintSize({ minWidth: SOURCE_FILTER_CHIP_MIN_WIDTH })
          .padding({ left: 12, right: 12 })
          .responseRegion(readerUnionTouchRegion('100%', resolveSourceControlHeight('filterChip', this.fontScale)))
          .attributeModifier(new ReaderPressFeedback(
            readerAppColor(this.cfgOpen || this.hasCustomConfig() ? 'TOK_PRIMARY_SOFT' : 'TOK_SURFACE_FIELD', this.scheme),
            this.scheme, 'native', 'native', this.configEditable()))
          .enabled(this.configEditable())
          .accessibilitySelected(this.cfgOpen)
          .onClick((): void => {
            if (this.configEditable()) {
              this.cfgOpen = !this.cfgOpen;
            }
          });
      }.width('100%').alignItems(VerticalAlign.Center);

      if (this.cfgOpen) {
        Column({ space: 10 }) {
          Column({ space: 6 }) {
            Text('检测方式')
              .fontSize(11.5)
              .lineHeight('15fp')
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(16) } }) {
              ForEach([0, 1], (idx: number): void => {
                SourceCheckConfigChip({
                  label: idx === 0 ? '搜索' : '发现',
                  selected: this.checkMode === idx,
                  enabledChip: this.configEditable(),
                  scheme: this.scheme,
                  fontScale: this.fontScale,
                  onSelect: (): void => {
                    this.checkMode = idx;
                    this.syncRows();
                  },
                });
              }, (idx: number): string => `mode:${idx}`);
            }.width('100%');
          }.width('100%').alignItems(HorizontalAlign.Start);

          Column({ space: 6 }) {
            Text('检测深度')
              .fontSize(11.5)
              .lineHeight('15fp')
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(16) } }) {
              ForEach(SOURCE_CHECK_DEPTH_LABELS.slice(), (label: string, idx: number): void => {
                SourceCheckConfigChip({
                  label,
                  selected: this.checkDepth === idx,
                  enabledChip: this.configEditable(),
                  scheme: this.scheme,
                  fontScale: this.fontScale,
                  onSelect: (): void => {
                    this.checkDepth = idx;
                    this.syncRows();
                  },
                });
              }, (label: string, idx: number): string => `depth:${idx}:${label}`);
            }.width('100%');
          }.width('100%').alignItems(HorizontalAlign.Start);

          if (this.checkMode === 0) {
            Column({ space: 6 }) {
              TextInput({ text: this.checkKeyword, placeholder: '检测关键字（留空使用书源默认）' })
                .enabled(this.configEditable())
                .height(resolveSourceControlHeight('formInput', this.fontScale))
                .borderRadius(SOURCE_FORM_INPUT_RADIUS)
                .padding({ left: 12, right: 12 })
                .fontSize(14)
                .fontColor(readerAppColor('TOK_INK', this.scheme))
                .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
                .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
                .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
                .onChange((value: string): void => { this.checkKeyword = value; });

              Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(16) } }) {
                ForEach(SOURCE_CHECK_KEYWORD_PRESETS.slice(), (preset: string): void => {
                  SourceCheckConfigChip({
                    label: preset,
                    selected: resolveSourceCheckKeyword(this.checkKeyword) === resolveSourceCheckKeyword(preset),
                    enabledChip: this.configEditable(),
                    scheme: this.scheme,
                    fontScale: this.fontScale,
                    onSelect: (): void => {
                      this.checkKeyword = resolveSourceCheckKeyword(preset);
                    },
                  });
                }, (preset: string): string => `kw:${preset}`);
              }.width('100%');
            }.width('100%').alignItems(HorizontalAlign.Start);
          }
        }
        .width('100%')
        .padding(10)
        .borderRadius(12)
        .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }
    }
    .width('100%')
    .padding({ left: 20, right: 20, bottom: 8 })
    .border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
  }

  @Builder
  private batchControls() {
    Column({ space: 8 }) {
      Scroll() {
        Row({ space: 6 }) {
          SourceCheckFilterChip({
            filterId: 'all',
            label: `全部 ${this.summary.total}`,
            selected: this.filter === 'all',
            enabledChip: true,
            scheme: this.scheme,
            fontScale: this.fontScale,
            onSelect: (id: SourceCheckFilter): void => {
              this.filter = id;
              this.syncRows();
            },
          });
          SourceCheckFilterChip({
            filterId: 'fail',
            label: `未通过 ${this.summary.failed}`,
            selected: this.filter === 'fail',
            enabledChip: this.summary.failed > 0 || this.filter === 'fail',
            scheme: this.scheme,
            fontScale: this.fontScale,
            onSelect: (id: SourceCheckFilter): void => {
              this.filter = id;
              this.syncRows();
            },
          });
          SourceCheckFilterChip({
            filterId: 'pass',
            label: `通过 ${this.summary.passed}`,
            selected: this.filter === 'pass',
            enabledChip: this.summary.passed > 0 || this.filter === 'pass',
            scheme: this.scheme,
            fontScale: this.fontScale,
            onSelect: (id: SourceCheckFilter): void => {
              this.filter = id;
              this.syncRows();
            },
          });
        }
      }
      .width('100%')
      .align(Alignment.Start)
      .scrollable(ScrollDirection.Horizontal)
      .scrollBar(BarState.Off);

      if (!this.running && this.recheckingId.length === 0 && this.summary.failed > 0) {
        Row({ space: 8 }) {
          Column({ space: 2 }) {
            Text(`${this.summary.failed} 个书源未通过检测`)
              .fontSize(12.5)
              .lineHeight('17fp')
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_INK', this.scheme));
            if (this.failureBreakdownText().length > 0) {
              Text(this.failureBreakdownText())
                .fontSize(11)
                .lineHeight('15fp')
                .maxLines(2)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }
          }.layoutWeight(1).alignItems(HorizontalAlign.Start);

          if (this.summary.recommendedDisableIds.length > 0 && !this.blocked) {
            ReaderButton({
              label: this.batchDisableLabel(),
              variant: 'danger',
              visualSize: 'small',
              controlHeight: 32,
              scheme: this.scheme,
              actionEnabled: !this.isBusy(),
              onAction: (): void => {
                if (this.acceptsAction()) {
                  void this.disableSources(this.summary.recommendedDisableIds);
                }
              },
            });
          }
        }
        .width('100%')
        .padding({ left: 10, right: 10, top: 8, bottom: 8 })
        .borderRadius(12)
        .alignItems(VerticalAlign.Center)
        .backgroundColor(readerAppColor('app.status.checkErrorSoft', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }

      if (!this.running && this.recheckingId.length === 0 && this.summary.notSupported > 0) {
        Row({ space: 8 }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('info'),
            iconSize: 13,
            iconColor: readerAppColor('TOK_MUTED', this.scheme),
          });
          Text(`${this.summary.notSupported} 个书源当前能力不支持纯文本校验，不计入失败`)
            .layoutWeight(1)
            .fontSize(11.5)
            .lineHeight('16fp')
            .fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
        .width('100%')
        .padding({ left: 10, right: 10, top: 7, bottom: 7 })
        .borderRadius(12)
        .alignItems(VerticalAlign.Center)
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) });
      }
    }
    .width('100%')
    .padding({ left: 20, right: 20, top: 8, bottom: 4 });
  }

  @Builder
  private sheetContent() {
    Column({ space: 0 }) {
      this.configSection();
      if (this.isBatchMode()) {
        this.batchControls();
      }
      if (this.effectiveError().length > 0) {
        Column() {
          ReaderPageState({ variant: 'inline', message: this.effectiveError(), padded: false });
        }.width('100%').padding({ left: 20, right: 20, top: 8 });
      }
      if (this.visibleRowCount === 0) {
        Column() {
          ReaderPageState({
            variant: 'inline',
            title: resolveSourceCheckEmptyState(this.filter, this.summary, this.running, this.recheckingId).title,
            message: resolveSourceCheckEmptyState(this.filter, this.summary, this.running, this.recheckingId).message,
            padded: false,
          });
        }.width('100%').layoutWeight(1).padding({ left: 20, right: 20, top: 24, bottom: 24 });
      } else {
        List({ space: 6 }) {
          LazyForEach(this.rows, (row: SourceCheckSheetRow): void => {
            ListItem() {
              SourceCheckRowView({
                row,
                scrollCancelSeq: this.scrollCancelSeq,
                onToggleExpand: (sourceId: string): void => {
                  if (this.expandedId === sourceId) {
                    this.expandedId = '';
                    this.logsExpandedId = '';
                  } else {
                    this.expandedId = sourceId;
                    this.logsExpandedId = '';
                  }
                  this.syncRows();
                },
                onToggleLogs: (sourceId: string): void => {
                  this.logsExpandedId = this.logsExpandedId === sourceId ? '' : sourceId;
                  this.syncRows();
                },
                onRecheckOne: (sourceId: string): void => {
                  if (this.acceptsAction()) {
                    void this.recheckOne(sourceId);
                  }
                },
                onToggleSingle: (sourceId: string, enabled: boolean): void => {
                  if (this.acceptsAction()) {
                    void this.toggleSingleSource(sourceId, enabled);
                  }
                },
              });
            }.width('100%');
          }, (row: SourceCheckSheetRow): string => this.rows.renderKey(row));
        }
        .width('100%')
        .layoutWeight(1)
        .padding({ left: 20, right: 20, top: 8, bottom: 12 })
        .scrollBar(BarState.Off)
        .cachedCount(8)
        .onScrollStart((): void => { this.scrollCancelSeq += 1; });
      }
    }.width('100%').layoutWeight(1);
  }

  private footerState() {
    return resolveSourceCheckFooterState({
      running: this.running,
      rechecking: this.recheckingId.length > 0,
      toggling: this.toggling,
      busy: this.busy,
      batchMode: this.isBatchMode(),
      total: this.summary.total,
      done: this.summary.done,
      recheckCount: this.summary.recheckIds.length,
    });
  }

  @Builder
  private dockFooter() {
    SourceActionDock({
      preferences: this.navigationAppearance,
      scheme: this.scheme,
      primaryLabel: this.footerState().primaryLabel,
      primaryFocusId: 'reader-source-v9-check-run',
      primaryIcon: this.footerState().primaryIcon,
      primaryTone: this.footerState().primaryTone,
      primaryEnabled: this.footerState().primaryEnabled,
      secondaryLabel: this.footerState().secondaryLabel,
      secondaryFocusId: 'reader-source-v9-check-recheck-failed',
      secondaryEnabled: this.footerState().secondaryEnabled,
      showCircle: false,
      viewportWidth: Math.max(0, this.sheetWidth() - 40),
      horizontalGutter: false,
      onPrimary: (): void => {
        if (this.footerState().phase === 'running') {
          this.stopChecks();
        } else if (this.acceptsAction()) {
          this.startChecks();
        }
      },
      onSecondary: (): void => {
        if (this.acceptsAction()) {
          this.recheckFailed();
        }
      },
    });
  }

  @Builder
  private sheetFooter() {
    Row({ space: 10 }) {
      this.dockFooter();
    }
    .width('100%')
    .padding({ left: 20, right: 20, top: 10, bottom: 4 })
    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
  }

  build() {
    ReaderBottomSheet({
      visible: this.visible,
      specId: 'source-v9-check',
      nativeId: 'reader-source-v9-check-sheet',
      scheme: this.scheme,
      reduceMotion: this.reduceMotion,
      surfaceWidth: this.sheetWidth(),
      scrollable: false,
      hasHeader: true,
      hasFooter: true,
      fillSurfaceHeight: true,
      maxSurfaceHeight: this.sheetMaxHeight(),
      drainPendingClose: true,
      hostTransientToast: true,
      header: (): void => { this.sheetHeader(); },
      content: (): void => { this.sheetContent(); },
      footer: (): void => { this.sheetFooter(); },
      onRequestClose: (): void => { this.closeSheet(); },
    });
  }
}
