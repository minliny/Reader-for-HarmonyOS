import { errorMessageOf } from '../../../common/ErrorMessage';
import type { KeyedListDiffOp } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import {
  ReaderTransientFeedback, READER_FEEDBACK_ACTION_LONG_MS, READER_FEEDBACK_ACTION_MS, READER_FEEDBACK_BRIEF_MS,
} from '../../../ui/feedback/ReaderTransientFeedback';
import {
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR,
} from '../../../ui/foundation/ReaderFontFamilies';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { readerReadableFontScale, readerScaledControlHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import type { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderFormRow } from '../../../ui/controls/ReaderFormRow';
import { ReaderSelectPanel } from '../../../ui/controls/ReaderSelectPanel';
import { StatusBadge, type ReaderStatusBadgeStatus } from '../../../ui/controls/StatusBadge';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import { ReaderBoundedSurfaceHeader } from '../../../ui/surfaces/ReaderBoundedSurfaceHeader';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type {
  BookSource, SourceCheckOutcome, SourceCheckReport, SourceCheckReportStep,
} from '../../../common/SourceContracts';
import type { SourceV9CheckOptions } from '../application/SourceOrchestrator';
import { sourceV9Levels, type SourceV9Depth, type SourceV9Mode } from '../application/SourceV9TransferState';
import { sourceV9CheckStepText, sourceV9DisplayUrl, sourceV9LatestReport } from '../presentation/SourceManagementV9';
import {
  buildSourceCheckEntries, formatSourceCheckDuration, isSourceCheckRowDone, isSourceCheckRowPassed,
  mergeUpdatedCheckRows, SOURCE_V9_CHECK_KEYWORD_OPTIONS, sourceCheckDisplaySteps, sourceCheckOutcomeRow,
  sourceCheckRowDisplaySteps, sourceCheckRowTotalDurationMs, sourceCheckStepTitle,
  type SourceV9CheckChoice, type SourceV9CheckFilter, type SourceV9CheckRowEntry,
} from '../presentation/SourceV9CheckPresentation';
import {
  recordSourceV9Check, runSourceV9Checks, SOURCE_V9_BATCH_CHECK_CONCURRENCY, type SourceV9CheckRow,
} from '../presentation/SourceV9CheckRun';
import { SourceV9SegmentedTrack, SourceV9TypeSeal, type SourceV9SegmentChoice } from './SourceV9Chrome';

export { SourceV9ReportSteps } from './SourceV9ReportSteps';

class SourceV9CheckRowDataSource implements IDataSource {
  private items: SourceV9CheckRowEntry[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.items.length; }
  getData(index: number): SourceV9CheckRowEntry { return this.items[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    const idx = this.listeners.indexOf(listener);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  replace(next: SourceV9CheckRowEntry[]): void {
    const prev = this.items;
    this.items = next;
    if (prev.length === next.length) {
      const ops: KeyedListDiffOp[] = [];
      for (let i = 0; i < next.length; i += 1) {
        if (prev[i].key !== next[i].key) {
          ops.push({ type: 'change', index: i });
        }
      }
      notifyKeyedListDiff(this.listeners.slice(), ops);
      return;
    }
    notifyKeyedListDiff(this.listeners.slice(), [{ type: 'reload' }]);
  }
}

const MODES: SourceV9SegmentChoice[] = [{ id: 'search', label: '搜索' }, { id: 'explore', label: '发现' }];
const DEPTHS: SourceV9SegmentChoice[] = [
  { id: 'L2', label: '书籍' }, { id: 'L4', label: '目录' }, { id: 'L5', label: '正文' },
];

@Component
export struct SourceV9CheckDialog {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerWindowMetricsRevision') private windowRevision: number = 0;
  @Prop @Watch('onSourcesUpdated') sources: BookSource[] = [];
  @Prop title: string = '批量检测';
  @Prop batch: boolean = false;
  @Prop inputEnabled: boolean = true;
  @Prop modalHost: ReaderRectVp | undefined = undefined;
  onCheck: (id: string, options: SourceV9CheckOptions, current: () => boolean,
    onStage: (stage: string) => void) => Promise<SourceCheckOutcome | undefined> =
      (): Promise<SourceCheckOutcome | undefined> => Promise.resolve(undefined);
  onToggleSources: (ids: string[], enabled: boolean, onApplied?: () => void) => void =
    (_ids: string[], _enabled: boolean, onApplied?: () => void): void => { onApplied?.(); };
  onClose: () => void = (): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined) => void = (): void => {};

  @State private sheetVisible: boolean = false;
  @State private mode: SourceV9Mode = 'search';
  @State private depth: SourceV9Depth = 'L4';
  @State private keyword: string = '';
  @State private kwDraft: string = '';
  @State private kwMenuOpen: boolean = false;
  @State private cfgOpen: boolean = true;
  @State private cfgMeasuredHeight: number = 0;
  @State private filter: SourceV9CheckFilter = 'all';
  @State private expandedId: string = '';
  @State private recheckingId: string = '';
  @State private rows: SourceV9CheckRow[] = [];
  @State private visibleCount: number = 0;
  @State private running: boolean = false;
  @State private stopped: boolean = false;
  @State private completed: number = 0;
  @State private batchTotal: number = 0;
  @State private activeIds: string[] = [];
  @State private stage: string = '';
  @State private runError: string = '';
  @State private contentOriginX: number = 0;
  @State private contentOriginY: number = 0;
  @State private contentWidth: number = 0;
  @State private contentHeight: number = 0;
  @State private kwTriggerGlobalX: number = 0;
  @State private kwTriggerGlobalY: number = 0;
  @State private kwTriggerWidth: number = 0;
  @State private kwTriggerHeight: number = 0;
  @State private kwTriggerMeasured: boolean = false;

  private generation: number = 0;
  private mounted: boolean = false;
  private readonly rowsDataSource: SourceV9CheckRowDataSource = new SourceV9CheckRowDataSource();
  private readonly transientFeedback: ReaderTransientFeedback = new ReaderTransientFeedback();

  aboutToAppear(): void {
    this.mounted = true;
    this.setCheckRows(this.sources.map((source: BookSource): SourceV9CheckRow => ({ source })));
    this.restoreOptions(this.singleSource());
    this.sheetVisible = true;
    this.onTemporaryBackBridge((): boolean => this.consumeBack());
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.generation += 1;
    this.transientFeedback.reset();
    this.onTemporaryBackBridge(undefined);
  }

  private isSingleMode(): boolean { return !this.batch && this.sources.length <= 1; }

  private onSourcesUpdated(): void {
    if (this.mounted) this.setCheckRows(mergeUpdatedCheckRows(this.rows, this.sources));
  }

  private setCheckRows(rows: SourceV9CheckRow[]): void {
    this.rows = rows;
    this.rebuildDataSource();
  }

  private rebuildDataSource(): void {
    const entries = buildSourceCheckEntries(
      this.rows, this.filter, this.expandedId, this.recheckingId, this.activeIds, this.isBusy(), this.depth, this.mode);
    this.visibleCount = entries.length;
    this.rowsDataSource.replace(entries);
  }

  private configSegmentWidth(): number {
    const base = this.contentWidth > 0 ? this.contentWidth : this.sheetWidth();
    return Math.max(176, Math.min(240, base - 126));
  }

  private isBusy(): boolean { return this.running || this.recheckingId.length > 0; }
  private isRowActive(sourceId: string): boolean { return this.recheckingId === sourceId || this.activeIds.includes(sourceId); }
  private doneRows(): SourceV9CheckRow[] {
    return this.rows.filter((row: SourceV9CheckRow): boolean => isSourceCheckRowDone(row) && !this.isRowActive(row.source.sourceId));
  }
  private failedRows(): SourceV9CheckRow[] {
    return this.doneRows().filter((row: SourceV9CheckRow): boolean => !isSourceCheckRowPassed(row));
  }
  private isIdle(): boolean { return this.doneRows().length === 0 && !this.running && !this.stopped && this.recheckingId.length === 0; }
  private singleSource(): BookSource | undefined {
    return this.isSingleMode() && this.sources.length === 1 ? this.sources[0] : undefined;
  }
  private singleRow(): SourceV9CheckRow | undefined {
    const target = this.singleSource();
    if (target === undefined) return undefined;
    return this.rows.find((row: SourceV9CheckRow): boolean => row.source.sourceId === target.sourceId) ?? { source: target };
  }
  private report(source: BookSource | undefined): SourceCheckReport | undefined {
    if (source === undefined) return undefined;
    const row = this.rows.find((item: SourceV9CheckRow): boolean => item.source.sourceId === source.sourceId);
    return row?.outcome?.report ?? sourceV9LatestReport(source);
  }
  private restoreOptions(source: BookSource | undefined): void {
    const report = this.report(source);
    if (report === undefined) return;
    this.mode = report.mode === 'explore' ? 'explore' : 'search';
    this.depth = report.steps.some((step: SourceCheckReportStep): boolean => step.level === 'L5' && step.requested) ? 'L5' :
      report.steps.some((step: SourceCheckReportStep): boolean => step.level === 'L4' && step.requested) ? 'L4' : 'L2';
  }

  private sheetWidth(): number { return resolveSheetSpec('source-v9-check').maxWidth; }
  private sheetMaxHeight(): number {
    this.windowRevision;
    const h = this.modalHost !== undefined && this.modalHost.height > 0
      ? this.modalHost.height : readerWindowMetrics().windowRect.height;
    return Math.round((h > 0 ? h : 780) * 0.8);
  }
  private fontScale(): number {
    this.windowRevision;
    return readerReadableFontScale(readerWindowMetrics().systemFontScale);
  }
  private checkOptions(): SourceV9CheckOptions {
    return { mode: this.mode, levels: sourceV9Levels(this.depth), keyword: this.mode === 'search' ? this.keyword : '' };
  }

  private setConfigOpen(open: boolean): void {
    if (!open) this.kwMenuOpen = false;
    if (this.cfgOpen === open) return;
    try {
      this.getUIContext().animateTo(readerMotionAnimateParam('app.control.press', this.reduceMotion), (): void => {
        this.cfgOpen = open;
      });
    } catch (_) {
      this.cfgOpen = open;
    }
  }

  private async startBatch(targetRows: SourceV9CheckRow[], resetAll: boolean): Promise<void> {
    if (this.isBusy() || !this.mounted || !this.inputEnabled || targetRows.length === 0) return;
    const generation = ++this.generation;
    const options = this.checkOptions();
    const current = (): boolean => this.mounted && this.generation === generation;
    this.transientFeedback.reset();
    this.running = true; this.stopped = false; this.kwMenuOpen = false; this.runError = ''; this.setConfigOpen(false);
    if (resetAll) {
      this.filter = 'all';
      this.expandedId = ''; this.completed = 0; this.batchTotal = targetRows.length;
      this.setCheckRows(targetRows.map((row: SourceV9CheckRow): SourceV9CheckRow => ({ source: row.source })));
    } else {
      const targetSet = new Set(targetRows.map((row: SourceV9CheckRow): string => row.source.sourceId));
      if (targetSet.has(this.expandedId)) this.expandedId = '';
      this.batchTotal = this.rows.length;
      this.setCheckRows(this.rows.map((row: SourceV9CheckRow): SourceV9CheckRow =>
        targetSet.has(row.source.sourceId) ? { source: row.source } : row));
      this.completed = this.doneRows().length;
    }
    this.activeIds = [];
    try {
      await runSourceV9Checks(
        targetRows.map((row: SourceV9CheckRow): BookSource => row.source),
        current,
        async (source: BookSource): Promise<SourceV9CheckRow> => {
          if (current()) { this.activeIds = this.activeIds.concat([source.sourceId]); this.rebuildDataSource(); }
          try {
            return sourceCheckOutcomeRow(source, await this.onCheck(source.sourceId, options, current, (): void => {}));
          } catch (error) {
            return { source, error: errorMessageOf(error) };
          }
        },
        (row: SourceV9CheckRow): void => {
          if (!current()) return;
          this.activeIds = this.activeIds.filter((id: string): boolean => id !== row.source.sourceId);
          this.setCheckRows(recordSourceV9Check(this.rows, row));
          this.completed = this.doneRows().length;
        },
        SOURCE_V9_BATCH_CHECK_CONCURRENCY,
      );
    } finally {
      if (current()) {
        this.running = false; this.activeIds = []; this.stage = '';
        this.rebuildDataSource(); this.onRunFinished();
      }
    }
  }

  private async startSingle(): Promise<void> {
    if (this.isBusy() || !this.mounted || !this.inputEnabled) return;
    const single = this.singleSource();
    if (single === undefined) return;
    const generation = ++this.generation;
    const options = this.checkOptions();
    const current = (): boolean => this.mounted && this.generation === generation;
    this.transientFeedback.reset();
    this.running = true; this.stopped = false; this.kwMenuOpen = false; this.setConfigOpen(false);
    this.completed = 0; this.batchTotal = 1; this.runError = ''; this.stage = ''; this.activeIds = [single.sourceId];
    this.setCheckRows([{ source: single }]);
    try {
      let row: SourceV9CheckRow;
      try {
        const outcome = await this.onCheck(single.sourceId, options, current, (stage: string): void => {
          if (current()) this.stage = stage;
        });
        row = sourceCheckOutcomeRow(single, outcome);
      } catch (error) {
        row = { source: single, error: errorMessageOf(error) };
      }
      if (!current()) return;
      this.activeIds = [];
      this.setCheckRows(recordSourceV9Check(this.rows, row));
      this.completed = 1;
      if (row.error !== undefined) this.runError = row.error;
    } finally {
      if (current()) {
        this.running = false; this.activeIds = []; this.stage = '';
        this.rebuildDataSource(); this.onRunFinished();
      }
    }
  }

  private start(): void {
    if (this.isSingleMode()) { void this.startSingle(); return; }
    void this.startBatch(this.rows, true);
  }

  private stop(): void {
    if (!this.mounted || !this.inputEnabled) return;
    this.generation += 1; this.running = false; this.stopped = true;
    this.recheckingId = ''; this.activeIds = []; this.stage = '';
    this.rebuildDataSource();
  }

  private recheckFailed(): void {
    const failed = this.failedRows();
    if (failed.length > 0) void this.startBatch(failed, false);
  }

  private async recheckOne(id: string): Promise<void> {
    if (this.isBusy() || !this.mounted || !this.inputEnabled) return;
    const target = this.rows.find((row: SourceV9CheckRow): boolean => row.source.sourceId === id)?.source;
    if (target === undefined) return;
    const generation = ++this.generation;
    const options = this.checkOptions();
    const current = (): boolean => this.mounted && this.generation === generation;
    this.transientFeedback.reset();
    this.recheckingId = id;
    if (this.expandedId === id) this.expandedId = '';
    this.rebuildDataSource();
    try {
      let row: SourceV9CheckRow;
      try { row = sourceCheckOutcomeRow(target, await this.onCheck(id, options, current, (): void => {})); }
      catch (error) { row = { source: target, error: errorMessageOf(error) }; }
      if (!current()) return;
      this.recheckingId = '';
      this.setCheckRows(recordSourceV9Check(this.rows, row));
      this.expandedId = id; this.completed = this.doneRows().length;
      this.rebuildDataSource();
    } finally {
      if (current() && this.recheckingId === id) { this.recheckingId = ''; this.rebuildDataSource(); }
    }
  }

  private onRunFinished(): void {
    if (!this.mounted) return;
    const pendingIds = this.failedRows()
      .filter((row: SourceV9CheckRow): boolean => row.source.enabled)
      .map((row: SourceV9CheckRow): string => row.source.sourceId);
    if (pendingIds.length === 0) return;
    const generation = this.generation;
    const single = this.isSingleMode();
    this.transientFeedback.show(
      (): Object => this.getUIContext(),
      {
        message: single ? '此书源未通过检测' : `${pendingIds.length} 个书源未通过检测`,
        mark: '!', key: `source-check:failed:${single ? pendingIds[0] : pendingIds.length}`, dedupeMs: 0,
        duration: READER_FEEDBACK_ACTION_LONG_MS,
        action: {
          label: single ? '禁用' : '禁用失败书源',
          onAction: (): void => {
            if (this.mounted && this.generation === generation && !this.isBusy()) {
              this.disableFailedSources(pendingIds);
            }
          },
        },
      },
      (): boolean => this.mounted && this.sheetVisible,
    );
  }

  private disableFailedSources(targetIds: string[]): void {
    if (!this.mounted || !this.sheetVisible || targetIds.length === 0) return;
    const generation = this.generation;
    const single = this.isSingleMode();
    this.onToggleSources(targetIds, false, (): void => {
      if (!this.mounted || !this.sheetVisible || this.generation !== generation) return;
      this.transientFeedback.show(
        (): Object => this.getUIContext(),
        {
          message: single ? '已禁用此书源' : `已禁用 ${targetIds.length} 个书源`,
          tone: 'success', mark: '✓', key: `source-check:disabled:${targetIds.join(',')}`, dedupeMs: 0,
          duration: READER_FEEDBACK_ACTION_MS,
          action: { label: '撤销', onAction: (): void => { this.undoDisableSources(targetIds); } },
        },
        (): boolean => this.mounted && this.sheetVisible,
      );
    });
  }

  private undoDisableSources(targetIds: string[]): void {
    if (!this.mounted || !this.sheetVisible || targetIds.length === 0) return;
    const generation = this.generation;
    this.onToggleSources(targetIds, true, (): void => {
      if (!this.mounted || !this.sheetVisible || this.generation !== generation) return;
      this.transientFeedback.show(
        (): Object => this.getUIContext(),
        {
          message: `已恢复启用 ${targetIds.length} 个书源`, tone: 'success',
          key: `source-check:undo:${targetIds.join(',')}`, dedupeMs: 0, duration: READER_FEEDBACK_BRIEF_MS,
        },
        (): boolean => this.mounted && this.sheetVisible,
      );
    });
  }

  private toggleOneSource(source: BookSource): void {
    if (!this.mounted || !this.inputEnabled || this.isBusy()) return;
    const nextEnabled = !source.enabled;
    const sourceName = source.name;
    this.onToggleSources([source.sourceId], nextEnabled, (): void => {
      if (!this.mounted || !this.sheetVisible) return;
      this.transientFeedback.show(
        (): Object => this.getUIContext(),
        {
          message: nextEnabled ? `已启用「${sourceName}」` : `已禁用「${sourceName}」`, tone: 'success',
          key: `source-check:toggle-one:${source.sourceId}:${nextEnabled}`, dedupeMs: 0, duration: READER_FEEDBACK_BRIEF_MS,
        },
        (): boolean => this.mounted && this.sheetVisible,
      );
    });
  }

  private close(): void {
    if (!this.mounted || !this.inputEnabled) return;
    if (this.kwMenuOpen) { this.kwMenuOpen = false; return; }
    if (this.isBusy()) this.stop();
    this.transientFeedback.reset();
    this.sheetVisible = false;
  }

  consumeBack(): boolean {
    if (this.kwMenuOpen) { this.kwMenuOpen = false; return true; }
    this.close();
    return true;
  }

  private commitKeyword(): void { this.keyword = this.kwDraft.trim(); this.kwMenuOpen = false; }

  private openKeywordMenu(): void {
    if (!this.inputEnabled || this.isBusy() || this.mode === 'explore') return;
    this.kwDraft = SOURCE_V9_CHECK_KEYWORD_OPTIONS.includes(this.keyword) ? '' : this.keyword;
    this.kwMenuOpen = !this.kwMenuOpen;
  }

  private summaryText(): string {
    const modeLabel = this.mode === 'search' ? '搜索' : '发现';
    const depthLabel = this.depth === 'L2' ? '书籍' : this.depth === 'L5' ? '正文' : '目录';
    if (this.mode === 'explore') return `${modeLabel} · 检测到${depthLabel}`;
    const kwLabel = this.keyword.trim().length > 0 ? this.keyword.trim() : '默认';
    return `${modeLabel} · 检测到${depthLabel} · 测试词 ${kwLabel}`;
  }

  private countBadgeText(): string {
    if (this.isSingleMode()) return '';
    return this.isIdle() ? `共 ${this.rows.length} 个` : `${this.doneRows().length}/${this.rows.length}`;
  }

  private progressRatio(): number {
    if (this.isSingleMode()) {
      const steps = this.displaySteps();
      if (steps.length <= 0) return 0;
      if (this.running) {
        const idx = Math.max(0, steps.findIndex((item: SourceV9CheckChoice): boolean => item.value === this.stage));
        return Math.min(1, (idx + 0.5) / steps.length);
      }
      return this.completed > 0 ? 1 : 0;
    }
    const total = this.batchTotal > 0 ? this.batchTotal : this.rows.length;
    return total > 0 ? Math.min(1, this.doneRows().length / total) : 0;
  }

  private displaySteps(): SourceV9CheckChoice[] {
    return sourceCheckDisplaySteps(this.depth, this.mode, this.singleReportFor(this.singleRow()));
  }

  private kwMenuX(): number {
    if (this.kwTriggerMeasured && this.contentWidth > 0) {
      return this.kwTriggerGlobalX - this.contentOriginX + this.kwTriggerWidth;
    }
    return Math.max(20, this.contentWidth - 220);
  }

  private kwMenuY(): number {
    if (this.kwTriggerMeasured && this.contentHeight > 0) {
      return this.kwTriggerGlobalY - this.contentOriginY + this.kwTriggerHeight + 4;
    }
    return 120;
  }

  build() {
    ReaderBottomSheet({
      visible: this.sheetVisible, specId: 'source-v9-check', surfaceWidth: this.sheetWidth(),
      scheme: this.scheme, reduceMotion: this.reduceMotion, nativeId: 'reader-source-v9-check-sheet',
      drainPendingClose: true, scrollable: false, hasHeader: true, hasFooter: true,
      fillSurfaceHeight: true, maxSurfaceHeight: this.sheetMaxHeight(), hostTransientToast: true,
      header: (): void => { this.sheetHeader(); },
      content: (): void => { this.sheetContent(); },
      footer: (): void => { this.sheetFooter(); },
      onRequestClose: (): void => { this.close(); },
      onClosed: (): void => { this.onClose(); },
    });
  }

  @Builder
  private sheetHeader() {
    Column({ space: 0 }) {
      ReaderBoundedSurfaceHeader({
        specId: 'source-v9-check', title: this.isSingleMode() ? '书源检测' : this.title,
        actionEnabled: true, onClose: (): void => { this.close(); },
        accessory: (): void => { this.headerCountBadge(); },
      });
      Row({ space: 8 }) {
        Text(this.summaryText()).layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(12).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        Button({ type: ButtonType.Capsule, stateEffect: false }) {
          Row({ space: 2 }) {
            Text(this.cfgOpen ? '收起' : '展开').fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(12)
              .fontColor(readerAppColor('app.sourceUi.primary', this.scheme));
            Image($r('app.media.reader_chevron_down')).width(12).height(12)
              .attributeModifier(readerSvgTint(readerAppColor('app.sourceUi.primary', this.scheme)))
              .rotate({ angle: this.cfgOpen ? 180 : 0 }).accessibilityLevel('no');
          }
        }.height(30).padding({ left: 8, right: 8 })
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 999, 999, true))
          .responseRegion(readerUnionTouchRegion('100%', 44))
          .onClick((): void => {
            if (!this.inputEnabled) return;
            this.setConfigOpen(!this.cfgOpen);
          });
      }.width('100%').padding({ left: 20, right: 12, bottom: 6 }).margin({ top: -4 }).alignItems(VerticalAlign.Center);
    }.width('100%');
  }

  @Builder
  private headerCountBadge() {
    if (this.countBadgeText().length > 0) {
      Text(this.countBadgeText()).fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(13)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme));
    }
  }

  @Builder
  private sheetContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column({ space: 0 }) {
        Column({ space: 0 }) {
          Scroll() {
            Column() {
              this.configForm();
            }
            .width('100%')
            .padding({ top: 8 })
            .opacity(this.cfgOpen ? 1 : 0)
            .onAreaChange((_old: Area, next: Area): void => {
              const h = Number(next.height);
              if (this.mounted && Number.isFinite(h) && h > 0 && Math.abs(h - this.cfgMeasuredHeight) > 0.1) {
                this.cfgMeasuredHeight = h;
              }
            });
          }
            .width('100%')
            .height(this.cfgOpen ? (this.cfgMeasuredHeight > 0 ? this.cfgMeasuredHeight : undefined) : 0)
            .align(Alignment.Top)
            .scrollable(ScrollDirection.Vertical)
            .enableScrollInteraction(false)
            .scrollBar(BarState.Off)
            .edgeEffect(EdgeEffect.None)
            .clip(true)
            .enabled(this.cfgOpen)
            .focusable(false)
            .accessibilityLevel(this.cfgOpen ? 'auto' : 'no-hide-descendants')
            .hitTestBehavior(this.cfgOpen ? HitTestMode.Default : HitTestMode.None);
          if (!this.isSingleMode() && !this.isIdle()) { this.filterRow(); }
        }.width('100%').padding({ left: 20, right: 20 });

        Progress({ value: Math.round(this.progressRatio() * 100), total: 100, type: ProgressType.Linear })
          .width('100%').height(2).style({ strokeWidth: 2 })
          .color(readerAppColor('app.sourceUi.primary', this.scheme))
          .backgroundColor(readerAppColor('TOK_LINE', this.scheme));

        if (this.isSingleMode()) { this.singleBody(); } else { this.batchBody(); }
      }.width('100%').height('100%')
        .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None);

      if (this.kwMenuOpen) {
        Column().width('100%').height('100%').backgroundColor(Color.Transparent)
          .hitTestBehavior(HitTestMode.Default).accessibilityLevel('no')
          .onClick((): void => { this.kwMenuOpen = false; });
        ReaderSelectPanel({
          value: this.keyword.trim().length > 0 ? this.keyword : '默认',
          options: SOURCE_V9_CHECK_KEYWORD_OPTIONS,
          selectedIndex: SOURCE_V9_CHECK_KEYWORD_OPTIONS.indexOf(this.keyword.trim().length > 0 ? this.keyword : '默认'),
          hosting: 'overlay',
          x: this.kwMenuX(),
          y: this.kwMenuY(),
          variant: 'default', reduceMotion: this.reduceMotion, selectionId: 'source-v9-check-keyword',
          controlWidth: 200, alignRight: true, hostLeftVp: 0, hostTopVp: 0,
          hostRightVp: this.contentWidth > 0 ? this.contentWidth : this.sheetWidth(),
          hostBottomVp: this.contentHeight > 0 ? this.contentHeight : this.sheetMaxHeight(),
          menuFooterHeight: 74,
          menuFooter: (): void => { this.keywordMenuFooter(); },
          onCommit: (option: string): void => {
            this.keyword = option === '默认' ? '' : option;
            this.kwMenuOpen = false;
          },
          onDismiss: (): void => { this.kwMenuOpen = false; },
        });
      }
    }.width('100%').height('100%')
      .onAreaChange((_old: Area, next: Area): void => {
        const gx = Number(next.globalPosition.x), gy = Number(next.globalPosition.y);
        const w = Number(next.width), h = Number(next.height);
        if (Number.isFinite(gx)) this.contentOriginX = gx;
        if (Number.isFinite(gy)) this.contentOriginY = gy;
        if (Number.isFinite(w) && w > 0) this.contentWidth = w;
        if (Number.isFinite(h) && h > 0) this.contentHeight = h;
      });
  }

  @Builder
  private configForm() {
    Column({ space: 0 }) {
      Column() {
        ReaderFormRow({ kind: 'compact', label: '检测模式', contentMinWidth: 176, showTopDivider: false }) {
          Row() {
            SourceV9SegmentedTrack({
              choices: MODES, selected: this.mode, actionEnabled: !this.isBusy(),
              availableWidth: this.configSegmentWidth(), accessibilityLabel: '检测模式',
              idPrefix: 'reader-source-v9-check-mode',
              onSelect: (id: string): void => {
                if (!this.inputEnabled || this.isBusy()) return;
                this.mode = id as SourceV9Mode;
                if (this.mode === 'explore') this.kwMenuOpen = false;
                this.rebuildDataSource();
              },
            });
          }.width(this.configSegmentWidth());
        }
      }.width('100%').padding({ left: 12, right: 6 });

      Column() {
        ReaderFormRow({ kind: 'compact', label: '检测到', contentMinWidth: 176, showTopDivider: false }) {
          Row() {
            SourceV9SegmentedTrack({
              choices: DEPTHS, selected: this.depth, actionEnabled: !this.isBusy(),
              availableWidth: this.configSegmentWidth(), accessibilityLabel: '检测深度',
              idPrefix: 'reader-source-v9-check-depth',
              onSelect: (id: string): void => {
                if (!this.inputEnabled || this.isBusy()) return;
                this.depth = id as SourceV9Depth;
                this.rebuildDataSource();
              },
            });
          }.width(this.configSegmentWidth());
        }
      }.width('100%').padding({ left: 12, right: 6 })
        .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });

      Column() {
        ReaderFormRow({ kind: 'compact', label: '测试词', showTopDivider: false }) {
          this.keywordTrigger();
        }
      }.width('100%').padding({ left: 12, right: 6 })
        .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
    }.width('100%').margin({ bottom: 12 }).backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) }).borderRadius(14)
      .opacity(this.isBusy() ? 0.55 : 1);
  }

  @Builder
  private keywordTrigger() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 4 }) {
        Text(this.mode === 'explore' ? '发现模式无需测试词' :
          (this.keyword.trim().length > 0 ? this.keyword.trim() : '默认'))
          .fontFamily(this.mode === 'explore' ? READER_FONT_NOTO_SANS_SC_UI_REGULAR : READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
          .fontSize(13).fontColor(readerAppColor(this.mode === 'explore' ? 'TOK_MUTED' : 'TOK_INK', this.scheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Image(this.scheme === 'night' ? $r('app.media.reader_chevron_right_theme_night') :
          $r('app.media.reader_chevron_right')).width(14).height(14).accessibilityLevel('no');
      }.alignItems(VerticalAlign.Center);
    }.constraintSize({ maxWidth: this.configSegmentWidth() }).height(44).padding({ left: 6, right: 6 })
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.scheme, 10, 10,
        this.mode === 'search' && !this.isBusy(), this.kwMenuOpen))
      .enabled(this.mode === 'search' && !this.isBusy())
      .onAreaChange((_old: Area, next: Area): void => {
        const gx = Number(next.globalPosition.x), gy = Number(next.globalPosition.y);
        const w = Number(next.width), h = Number(next.height);
        if (Number.isFinite(gx) && Number.isFinite(gy) && Number.isFinite(w) && Number.isFinite(h)) {
          this.kwTriggerGlobalX = gx;
          this.kwTriggerGlobalY = gy;
          this.kwTriggerWidth = w;
          this.kwTriggerHeight = h;
          this.kwTriggerMeasured = true;
        }
      })
      .onClick((): void => { this.openKeywordMenu(); });
  }

  @Builder
  private keywordMenuFooter() {
    Column({ space: 6 }) {
      Text('自定义测试词').width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
        .fontSize(11).fontColor(readerAppColor('TOK_MUTED', this.scheme));
      Row({ space: 6 }) {
        TextInput({ text: this.kwDraft, placeholder: '输入书名或关键字' })
          .layoutWeight(1).height(36).borderRadius(10).padding({ left: 10, right: 10 })
          .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
          .border({ width: 1, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(13)
          .fontColor(readerAppColor('TOK_INK', this.scheme))
          .placeholderColor(readerAppColor('TOK_MUTED', this.scheme)).maxLength(20)
          .onChange((value: string): void => { this.kwDraft = value; })
          .onSubmit((): void => { this.commitKeyword(); });
        Button('确定', { type: ButtonType.Capsule, stateEffect: false })
          .height(36).padding({ left: 12, right: 12 }).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(12)
          .fontColor(readerAppColor('app.sourceUi.onPrimary', this.scheme))
          .attributeModifier(new ReaderPressFeedback(readerAppColor('app.sourceUi.primary', this.scheme), this.scheme, 18, 18, true))
          .responseRegion({ x: 0, y: -4, width: '100%', height: 44 })
          .onClick((): void => { this.commitKeyword(); });
      }.width('100%').alignItems(VerticalAlign.Center);
    }.width('100%').height(74).padding(8)
      .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) });
  }

  @Builder
  private filterRow() {
    Row({ space: 5 }) {
      this.filterChip('all', `全部 ${this.rows.length}`);
      this.filterChip('fail', `未通过 ${this.failedRows().length}`);
      this.filterChip('pass', `通过 ${Math.max(0, this.doneRows().length - this.failedRows().length)}`);
    }.width('100%').margin({ top: this.cfgOpen ? 0 : 8, bottom: 12 });
  }

  @Builder
  private filterChip(id: SourceV9CheckFilter, label: string) {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text(label).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(11).maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor(this.filter === id ? 'app.sourceUi.onPrimary' : 'app.sourceUi.muted', this.scheme));
    }.layoutWeight(1).constraintSize({ minHeight: readerScaledControlHeight(28, 15, this.fontScale()) }).padding({ left: 4, right: 4 })
      .attributeModifier(new ReaderPressFeedback(
        readerAppColor(this.filter === id ? 'app.sourceUi.primary' : 'TOK_CARD_BG', this.scheme),
        this.scheme, 999, 999, this.doneRows().length > 0))
      .responseRegion(readerUnionTouchRegion('100%', readerScaledControlHeight(28, 15, this.fontScale())))
      .border({ width: TOK_BORDER_W, color: readerAppColor(this.filter === id ? 'app.sourceUi.primary' : 'TOK_LINE_STRONG', this.scheme) })
      .opacity(this.doneRows().length > 0 ? 1 : 0.45).enabled(this.doneRows().length > 0).accessibilitySelected(this.filter === id)
      .onClick((): void => {
        if (!this.inputEnabled || this.doneRows().length === 0) return;
        this.filter = id;
        this.rebuildDataSource();
        if (id === 'fail' && !this.isBusy()) this.onRunFinished();
      });
  }

  @Builder
  private batchBody() {
    Column({ space: 0 }) {
      if (this.runError.length > 0) {
        Column() { ReaderPageState({ variant: 'inline', message: this.runError, padded: false }); }
          .width('100%').padding({ left: 20, right: 20, top: 8 });
      }
      if (this.visibleCount === 0) {
        Column() {
          ReaderPageState({
            variant: 'inline',
            title: this.filter === 'fail' ? '没有未通过的书源' : '暂无通过的书源',
            message: this.filter === 'fail' ? '本轮检测的书源都已通过' : '检测完成后会显示在这里',
            padded: false,
          });
        }.width('100%').padding({ left: 20, right: 20, top: 32, bottom: 32 });
      } else {
        List({ space: 0 }) {
          LazyForEach(this.rowsDataSource, (entry: SourceV9CheckRowEntry): void => {
            ListItem() { this.batchRowItem(entry); }.width('100%');
          }, (entry: SourceV9CheckRowEntry): string => entry.key);
        }.width('100%').layoutWeight(1).padding({ left: 20, right: 20, top: 12, bottom: 12 })
          .scrollBar(BarState.Off).cachedCount(8);
      }
    }.width('100%').layoutWeight(1);
  }

  private rowBadgeStatus(entry: SourceV9CheckRowEntry): ReaderStatusBadgeStatus {
    return entry.active ? 'enabled' : !entry.done ? 'pending' : isSourceCheckRowPassed(entry.row) ? 'success' : 'error';
  }
  private rowBadgeText(entry: SourceV9CheckRowEntry): string {
    return entry.active ? '检测中' : !entry.done ? '待检' : isSourceCheckRowPassed(entry.row) ? '通过' : '未通过';
  }
  private rowSubtitle(entry: SourceV9CheckRowEntry): string {
    const host = sourceV9DisplayUrl(entry.row.source.baseUrl) || entry.row.source.baseUrl;
    return entry.done ? `${host} · ${formatSourceCheckDuration(sourceCheckRowTotalDurationMs(entry.row))}` : host;
  }

  @Builder
  private batchRowItem(entry: SourceV9CheckRowEntry) {
    Column({ space: 0 }) {
      Row({ space: 8 }) {
        Stack({ alignContent: Alignment.Center }) {
          if (entry.active) {
            LoadingProgress().width(15).height(15).color(readerAppColor('app.sourceUi.primary', this.scheme))
              .enableLoading(!this.reduceMotion).accessibilityLevel('no');
          } else if (entry.done) {
            Image(isSourceCheckRowPassed(entry.row) ? $r('app.media.reader_action_check') : $r('app.media.reader_action_close'))
              .width(12).height(12).attributeModifier(readerSvgTint(readerAppColor(
                isSourceCheckRowPassed(entry.row) ? 'app.status.good' : 'app.status.checkError', this.scheme))).accessibilityLevel('no');
          } else {
            Image($r('app.media.source_v9_wave')).width(15).height(15)
              .attributeModifier(readerSvgTint(readerAppColor('TOK_MUTED', this.scheme))).accessibilityLevel('no');
          }
        }.width(28).height(28).borderRadius(14).backgroundColor(entry.active ? Color.Transparent : readerAppColor(
          entry.done ? (isSourceCheckRowPassed(entry.row) ? 'app.status.goodSoft' : 'app.status.checkErrorSoft')
            : 'app.sourceUi.field', this.scheme));

        Column({ space: 3 }) {
          Row({ space: 6 }) {
            Text(entry.row.source.name).layoutWeight(1).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(14)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(readerAppColor(entry.row.source.enabled ? 'TOK_INK' : 'TOK_MUTED', this.scheme));
            if (!entry.row.source.enabled) { StatusBadge({ status: 'paused', text: '已禁用', label: '已禁用' }); }
          }.width('100%').alignItems(VerticalAlign.Center);
          Text(this.rowSubtitle(entry)).width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);

        Row() {
          StatusBadge({ status: this.rowBadgeStatus(entry), text: this.rowBadgeText(entry), label: this.rowBadgeText(entry) });
        }.constraintSize({ minWidth: 52 }).justifyContent(FlexAlign.End);

        Image($r('app.media.reader_chevron_down')).width(14).height(14)
          .attributeModifier(readerSvgTint(readerAppColor('TOK_MUTED', this.scheme)))
          .opacity(entry.done ? 1 : 0).rotate({ angle: entry.expanded ? 180 : 0 }).accessibilityLevel('no');
      }.width('100%').constraintSize({ minHeight: readerScaledControlHeight(56, 20, this.fontScale()) })
        .padding({ left: 10, right: 10, top: 8, bottom: 8 })
        .onClick((): void => {
          if (!this.inputEnabled || !entry.done) return;
          const id = entry.row.source.sourceId;
          this.expandedId = this.expandedId === id ? '' : id;
          this.rebuildDataSource();
        });

      if (entry.expanded) { this.expandedRowReport(entry.row); }
    }.width('100%').backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .border({
        width: { top: TOK_BORDER_W, left: TOK_BORDER_W, right: TOK_BORDER_W, bottom: entry.isLast ? TOK_BORDER_W : 0 },
        color: readerAppColor('TOK_LINE', this.scheme),
      })
      .borderRadius({
        topLeft: entry.isFirst ? 14 : 0, topRight: entry.isFirst ? 14 : 0,
        bottomLeft: entry.isLast ? 14 : 0, bottomRight: entry.isLast ? 14 : 0,
      });
  }

  @Builder
  private expandedRowReport(row: SourceV9CheckRow) {
    Column({ space: 0 }) {
      if (row.error !== undefined && row.error.length > 0) {
        Text(row.error).width('100%').padding({ top: 4, bottom: 6 })
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(12).fontColor(readerAppColor('app.action.destructive', this.scheme));
      } else if (sourceCheckRowDisplaySteps(row, this.depth).length === 0 && (row.outcome?.failureReason?.trim().length ?? 0) > 0) {
        Text(row.outcome?.failureReason ?? '').width('100%').padding({ top: 4, bottom: 6 })
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(12).fontColor(readerAppColor('app.action.destructive', this.scheme));
      } else {
        ForEach(sourceCheckRowDisplaySteps(row, this.depth), (step: SourceCheckReportStep): void => {
          Column({ space: 2 }) {
            Row({ space: 8 }) {
              Stack({ alignContent: Alignment.Center }) {
                Image(step.status === 'pass' ? $r('app.media.reader_action_check') : $r('app.media.reader_action_close'))
                  .width(9).height(9).attributeModifier(readerSvgTint(readerAppColor(
                    step.status === 'pass' ? 'app.sourceUi.primary' : 'app.action.destructive', this.scheme))).accessibilityLevel('no');
              }.width(16).height(16).borderRadius(8).backgroundColor(readerAppColor(
                step.status === 'pass' ? 'TOK_PRIMARY_SOFT' : 'app.action.destructiveSoft', this.scheme));
              Text(sourceCheckStepTitle(step.level, this.mode)).layoutWeight(1)
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(13).fontColor(readerAppColor('TOK_INK', this.scheme));
              Text(formatSourceCheckDuration(step.durationMs)).fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                .fontSize(11).fontColor(readerAppColor('TOK_MUTED', this.scheme));
            }.width('100%').constraintSize({ minHeight: 32 });
            if (step.status === 'fail') {
              Text(sourceV9CheckStepText(step, row.outcome?.failureReason)).width('100%').padding({ left: 24, bottom: 4 })
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).fontColor(readerAppColor('app.action.destructive', this.scheme));
            }
          }.width('100%');
        }, (step: SourceCheckReportStep): string => `${row.source.sourceId}:${step.level}:${step.status}:${step.durationMs}`);
      }

      Row({ space: 8 }) {
        Text(sourceV9DisplayUrl(row.source.baseUrl) || row.source.baseUrl).layoutWeight(1)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        if (!isSourceCheckRowPassed(row) || !row.source.enabled) {
          ReaderButton({
            scheme: this.scheme, variant: row.source.enabled ? 'danger' : 'subtle', visualSize: 'small',
            label: row.source.enabled ? '禁用' : '启用', actionEnabled: !this.isBusy(), controlHeight: 30,
            onAction: (): void => { this.toggleOneSource(row.source); },
          });
        }
        ReaderButton({
          scheme: this.scheme, variant: 'tonal', visualSize: 'small', label: '重测',
          actionEnabled: !this.isBusy(), controlHeight: 30,
          leading: (): void => { this.retrySmallIcon(); },
          onAction: (): void => { void this.recheckOne(row.source.sourceId); },
        });
      }.width('100%').margin({ top: 4 }).padding({ top: 8 })
        .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) }).alignItems(VerticalAlign.Center);
    }.margin({ left: 46, right: 10, bottom: 10 }).padding({ left: 10, right: 10, top: 4, bottom: 8 })
      .borderRadius(10).backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.scheme));
  }

  @Builder
  private retrySmallIcon() {
    Image($r('app.media.reader_action_refresh')).width(12).height(12)
      .attributeModifier(readerSvgTint(readerAppColor(this.isBusy() ? 'TOK_MUTED' : 'app.sourceUi.primary', this.scheme)))
      .accessibilityLevel('no');
  }

  @Builder
  private singleBody() {
    Scroll() {
      Column({ space: 0 }) {
        if (this.runError.length > 0) {
          Column() { ReaderPageState({ variant: 'inline', message: this.runError, padded: false }); }
            .width('100%').margin({ bottom: 10 });
        }
        if (this.singleSource() === undefined) {
          ReaderPageState({ variant: 'inline', message: '此书源已不在当前列表', padded: false });
        } else {
          this.singleSourceHeaderCard(this.singleRow()!);
          this.singleStepsCard(this.singleRow()!);
        }
      }.width('100%').padding({ left: 20, right: 20, top: 12, bottom: 12 });
    }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Off);
  }

  private singleReportFor(row: SourceV9CheckRow | undefined): SourceCheckReport | undefined {
    if (row === undefined) return undefined;
    if (row.outcome?.report !== undefined) return row.outcome.report;
    return this.running || this.stopped || this.completed > 0 || isSourceCheckRowDone(row)
      ? undefined : sourceV9LatestReport(row.source);
  }

  private singleRowBadgeStatus(row: SourceV9CheckRow): ReaderStatusBadgeStatus {
    if (this.running) return 'enabled';
    if (this.stopped && !isSourceCheckRowDone(row)) return 'paused';
    if (isSourceCheckRowDone(row)) return isSourceCheckRowPassed(row) ? 'success' : 'error';
    const report = this.singleReportFor(row);
    if (report !== undefined) {
      const steps = this.displaySteps();
      if (steps.some((item: SourceV9CheckChoice): boolean => this.singleStepFor(row, item.value)?.status === 'fail')) return 'error';
      if (steps.length > 0 && steps.every((item: SourceV9CheckChoice): boolean => this.singleStepFor(row, item.value)?.status === 'pass')) {
        return 'success';
      }
      if (report.steps.some((step: SourceCheckReportStep): boolean => step.status === 'fail')) return 'error';
    }
    return 'pending';
  }

  private singleRowBadgeText(row: SourceV9CheckRow): string {
    if (this.running) return '检测中';
    if (this.stopped && !isSourceCheckRowDone(row)) return '已停止';
    const status = this.singleRowBadgeStatus(row);
    return status === 'success' ? '通过' : status === 'error' ? '未通过' : '待检';
  }

  @Builder
  private singleSourceHeaderCard(row: SourceV9CheckRow) {
    Row({ space: 8 }) {
      SourceV9TypeSeal({ category: row.source.category });
      Column({ space: 2 }) {
        Row({ space: 6 }) {
          Text(row.source.name).layoutWeight(1).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(14)
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_INK', this.scheme));
          if (!row.source.enabled) { StatusBadge({ status: 'paused', text: '已禁用', label: '已禁用' }); }
        }.width('100%').alignItems(VerticalAlign.Center);
        Text(sourceV9DisplayUrl(row.source.baseUrl) || row.source.baseUrl)
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);
      StatusBadge({
        status: this.singleRowBadgeStatus(row),
        text: this.singleRowBadgeText(row),
        label: this.singleRowBadgeText(row),
      });
    }.width('100%').padding({ bottom: 12 }).alignItems(VerticalAlign.Center);
  }

  private singleStepFor(row: SourceV9CheckRow, level: string): SourceCheckReportStep | undefined {
    return this.singleReportFor(row)?.steps
      .find((step: SourceCheckReportStep): boolean => step.level === level);
  }

  private singleCurrentStageIndex(): number {
    if (!this.running) return -1;
    const idx = this.displaySteps().findIndex((item: SourceV9CheckChoice): boolean => item.value === this.stage);
    return idx >= 0 ? idx : 0;
  }

  @Builder
  private singleStepsCard(row: SourceV9CheckRow) {
    Column({ space: 0 }) {
      ForEach(this.displaySteps(), (item: SourceV9CheckChoice, index: number): void => {
        this.singleTimelineRow(row, item, index);
      }, (item: SourceV9CheckChoice, index: number): string => JSON.stringify([
        index, item.value, item.title, this.stage, this.running, this.stopped,
        row.outcome?.traceId ?? '', row.outcome?.report?.traceId ?? '', row.error ?? '',
      ]));
    }.width('100%').backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
      .border({ width: 1, color: readerAppColor('TOK_LINE', this.scheme) }).borderRadius(14);
  }

  @Builder
  private singleTimelineRow(row: SourceV9CheckRow, item: SourceV9CheckChoice, index: number) {
    Row({ space: 10 }) {
      Stack({ alignContent: Alignment.Center }) {
        if (this.running && index === this.singleCurrentStageIndex()) {
          LoadingProgress().width(15).height(15).color(readerAppColor('app.sourceUi.primary', this.scheme))
            .enableLoading(!this.reduceMotion).accessibilityLevel('no');
        } else if ((this.running && index < this.singleCurrentStageIndex()) ||
          (!this.running && this.singleStepFor(row, item.value)?.status === 'pass')) {
          Image($r('app.media.reader_action_check')).width(11).height(11)
            .attributeModifier(readerSvgTint(readerAppColor('app.sourceUi.primary', this.scheme))).accessibilityLevel('no');
        } else if (!this.running && this.singleStepFor(row, item.value)?.status === 'fail') {
          Image($r('app.media.reader_action_close')).width(10).height(10)
            .attributeModifier(readerSvgTint(readerAppColor('app.action.destructive', this.scheme))).accessibilityLevel('no');
        } else {
          Image($r('app.media.source_v9_wave')).width(14).height(14)
            .attributeModifier(readerSvgTint(readerAppColor('TOK_MUTED', this.scheme))).accessibilityLevel('no');
        }
      }.width(22).height(22).borderRadius(11).backgroundColor(
        this.running && index === this.singleCurrentStageIndex() ? Color.Transparent : readerAppColor(
          (this.running && index < this.singleCurrentStageIndex()) ||
          (!this.running && this.singleStepFor(row, item.value)?.status === 'pass') ? 'TOK_PRIMARY_SOFT'
            : (!this.running && this.singleStepFor(row, item.value)?.status === 'fail')
              ? 'app.action.destructiveSoft' : 'app.sourceUi.field',
          this.scheme));

      Column({ space: 1 }) {
        Text(item.title).fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM).fontSize(13)
          .fontColor(readerAppColor(this.running && index === this.singleCurrentStageIndex() ? 'app.sourceUi.primary' : 'TOK_INK', this.scheme));
        if (this.running && index === this.singleCurrentStageIndex()) {
          Text('正在检测…').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        } else if (this.running && index > this.singleCurrentStageIndex()) {
          Text('等待检测').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        } else if (!this.running && this.singleStepFor(row, item.value)?.status === 'fail') {
          Text(sourceV9CheckStepText(this.singleStepFor(row, item.value), row.outcome?.failureReason))
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).fontColor(readerAppColor('app.action.destructive', this.scheme));
        } else if (!this.running && this.singleStepFor(row, item.value)?.status !== 'pass') {
          Text(isSourceCheckRowDone(row) ? '未执行' : '等待检测')
            .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).fontColor(readerAppColor('TOK_MUTED', this.scheme));
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start);

      if (!this.running && this.singleStepFor(row, item.value)?.executed) {
        Text(formatSourceCheckDuration(this.singleStepFor(row, item.value)?.durationMs ?? 0))
          .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontSize(11).fontColor(readerAppColor('TOK_MUTED', this.scheme));
      }
    }.width('100%').constraintSize({ minHeight: 48 }).padding({ left: 10, right: 10, top: 7, bottom: 7 })
      .border({ width: { top: index === 0 ? 0 : TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) })
      .alignItems(VerticalAlign.Center);
  }

  @Builder
  private sheetFooter() {
    Row({ space: 10 }) {
      if (this.running) {
        ReaderButton({
          scheme: this.scheme, variant: 'danger', visualSize: 'large', layout: 'equal',
          label: '停止检测', actionEnabled: true,
          onAction: (): void => { if (this.inputEnabled) this.stop(); },
        });
      } else if (this.recheckingId.length > 0) {
        ReaderButton({
          scheme: this.scheme, variant: 'subtle', visualSize: 'large', layout: 'equal',
          label: '重测失败', actionEnabled: false, onAction: (): void => {},
        });
        ReaderButton({
          scheme: this.scheme, variant: 'primary', visualSize: 'large', layout: 'equal',
          label: '重新检测', actionEnabled: false, onAction: (): void => {},
        });
      } else if (this.isIdle()) {
        ReaderButton({
          scheme: this.scheme, variant: 'primary', visualSize: 'large', layout: 'equal', label: '开始检测',
          actionEnabled: this.isSingleMode() ? this.singleSource() !== undefined : this.rows.length > 0,
          onAction: (): void => { if (this.inputEnabled) this.start(); },
        });
      } else if (!this.isSingleMode() && this.failedRows().length > 0) {
        ReaderButton({
          scheme: this.scheme, variant: 'subtle', visualSize: 'large', layout: 'equal',
          label: `重测失败 (${this.failedRows().length})`, actionEnabled: true,
          onAction: (): void => { if (this.inputEnabled) this.recheckFailed(); },
        });
        ReaderButton({
          scheme: this.scheme, variant: 'primary', visualSize: 'large', layout: 'equal',
          label: '重新检测', actionEnabled: true,
          onAction: (): void => { if (this.inputEnabled) this.start(); },
        });
      } else {
        ReaderButton({
          scheme: this.scheme, variant: 'primary', visualSize: 'large', layout: 'equal', label: '重新检测',
          actionEnabled: this.isSingleMode() ? this.singleSource() !== undefined : this.rows.length > 0,
          onAction: (): void => { if (this.inputEnabled) this.start(); },
        });
      }
    }.width('100%').padding({ left: 20, right: 20, top: 12, bottom: 4 })
      .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) })
      .hitTestBehavior(this.inputEnabled ? HitTestMode.Default : HitTestMode.None);
  }
}
