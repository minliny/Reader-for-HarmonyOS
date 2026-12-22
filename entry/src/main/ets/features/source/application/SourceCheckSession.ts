import { runBookSourceWorkers } from '../../../app/BookRequestScheduler';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type {
  BookSource,
  SourceCheckOutcome,
} from '../../../common/SourceContracts';
import {
  clampSourceCheckDepthIndex,
  isCheckOutcomeCurrent,
  projectSourceCheckSheet,
  resolveSourceCheckEmptyState,
  resolveSourceCheckFooterState,
  resolveSourceCheckKeyword,
  sourceCheckFailureBreakdownText,
  sourceCheckLevelsForDepth,
  summarizeSourceCheckItems,
  type SourceCheckEmptyState,
  type SourceCheckFilter,
  type SourceCheckFooterState,
  type SourceCheckItemState,
  type SourceCheckMode,
  type SourceCheckProjectionOptions,
  type SourceCheckSheetRow,
  type SourceCheckSummary,
} from './SourceCheckSheetProjection';

export {
  buildSourceCheckSheetRows,
  classifySourceCheckItem,
  classifySourceCheckOutcome,
  collectDisableExpectedVersions,
  displaySourceHost,
  formatSourceCheckDuration,
  resolveSourceCheckEmptyState,
  resolveSourceCheckFooterState,
  SOURCE_CHECK_DEPTH_LABELS,
  SOURCE_CHECK_DEPTH_LEVELS,
  SOURCE_CHECK_DEPTH_SHORT,
  SOURCE_CHECK_KEYWORD_PRESETS,
  sourceCheckConfigSummary,
  sourceCheckFailureBreakdownText,
  sourceCheckFailureCategoryLabel,
  sourceCheckSheetRowChanged,
  sourceCheckSheetRowKey,
  sourceCheckStepDetail,
  sourceCheckStepInvalidated,
  sourceCheckStepTitle,
  sourceCheckTotalDurationMs,
} from './SourceCheckSheetProjection';
export {
  clampSourceCheckDepthIndex,
  isCheckOutcomeCurrent,
  projectSourceCheckSheet,
  resolveSourceCheckKeyword,
  sourceCheckLevelsForDepth,
  summarizeSourceCheckItems,
  type SourceCheckFilter,
  type SourceCheckFooterState,
  type SourceCheckItemState,
  type SourceCheckMode,
  type SourceCheckProjectionOptions,
  type SourceCheckSheetRow,
  type SourceCheckSummary,
};
export type {
  SourceCheckEmptyState,
  SourceCheckFailureCategory,
  SourceCheckFooterInput,
  SourceCheckRowKind,
  SourceCheckSheetBuildParams,
  SourceCheckSheetProjection,
  SourceCheckSheetProjectionInput,
} from './SourceCheckSheetProjection';

export const SOURCE_CHECK_BATCH_CONCURRENCY: number = 2;

export function initCheckItems(checkIds: string[], sources: BookSource[]): SourceCheckItemState[] {
  const byId = new Map<string, BookSource>();
  for (const source of sources) {
    byId.set(source.sourceId, source);
  }
  const items: SourceCheckItemState[] = [];
  const seen = new Set<string>();
  for (const id of checkIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const found = byId.get(id);
    if (found !== undefined) {
      items.push({ source: found, active: false });
    }
  }
  return items;
}

function reconcileCheckItem(item: SourceCheckItemState, updated?: BookSource): SourceCheckItemState | undefined {
  if (updated === undefined) {
    return item.active ? { source: item.source, active: true, sourceRemoved: true } : undefined;
  }
  if (item.sourceRemoved) return { source: updated, active: false };
  const candidate: SourceCheckItemState = updated === item.source ? item : {
    source: updated,
    outcome: item.outcome,
    error: item.error,
    active: item.active,
    admittedGeneration: item.admittedGeneration,
  };
  if (updated.sourceVersion !== item.source.sourceVersion || !isCheckOutcomeCurrent(candidate)) {
    return { source: updated, active: item.active };
  }
  return candidate;
}

export function mergeCheckItemsWithSources(items: SourceCheckItemState[], sources: BookSource[]): SourceCheckItemState[] {
  const byId = new Map<string, BookSource>();
  for (const source of sources) {
    byId.set(source.sourceId, source);
  }
  const merged: SourceCheckItemState[] = [];
  for (const item of items) {
    const reconciled = reconcileCheckItem(item, byId.get(item.source.sourceId));
    if (reconciled !== undefined) merged.push(reconciled);
  }
  return merged;
}

export function applyCheckItemResult(
  items: SourceCheckItemState[],
  sourceId: string,
  fallbackSource: BookSource,
  outcome?: SourceCheckOutcome,
  error?: string,
  generation?: number,
): SourceCheckItemState[] {
  const existing = items.find((item: SourceCheckItemState): boolean => item.source.sourceId === sourceId);
  if (existing === undefined || !existing.active) return items;
  if (existing.sourceRemoved) return items.filter((item: SourceCheckItemState): boolean => item !== existing);
  const latestSource = existing.source;
  if (existing.admittedGeneration !== generation || latestSource.sourceVersion !== fallbackSource.sourceVersion) {
    return updateCheckItem(items, { source: latestSource, active: false });
  }
  if (error !== undefined) {
    return updateCheckItem(items, { source: latestSource, error, active: false });
  }
  if (outcome === undefined) {
    return updateCheckItem(items, { source: latestSource, error: '未取得有效检测报告', active: false });
  }
  const candidate: SourceCheckItemState = { source: latestSource, outcome, active: false };
  if (!isCheckOutcomeCurrent(candidate)) {
    return updateCheckItem(items, { source: latestSource, active: false });
  }
  return updateCheckItem(items, candidate);
}

export function updateCheckItem(items: SourceCheckItemState[], nextItem: SourceCheckItemState): SourceCheckItemState[] {
  return items.map((item: SourceCheckItemState): SourceCheckItemState =>
    item.source.sourceId === nextItem.source.sourceId ? nextItem : item);
}

export async function runSourceCheckBatch(
  sources: BookSource[],
  concurrency: number,
  isCurrent: () => boolean,
  checkOne: (source: BookSource) => Promise<SourceCheckOutcome | undefined>,
  onItemStart: (sourceId: string, source: BookSource) => void,
  onItemFinish: (source: BookSource, outcome?: SourceCheckOutcome, error?: string) => void,
): Promise<void> {
  if (sources.length === 0 || !isCurrent()) return;
  const effectiveConcurrency = Math.max(1, Math.trunc(concurrency));
  await runBookSourceWorkers(
    sources,
    effectiveConcurrency,
    async (source: BookSource): Promise<void> => {
      if (!isCurrent()) return;
      onItemStart(source.sourceId, source);
      try {
        const outcome = await checkOne(source);
        if (isCurrent()) {
          onItemFinish(source, outcome, undefined);
        }
      } catch (error) {
        if (isCurrent()) {
          const message = error instanceof Error ? error.message : String(error);
          onItemFinish(source, undefined, message);
        }
      }
    },
    async (): Promise<boolean> => isCurrent(),
  );
}

export type SourceCheckRunKind = 'single' | 'batch' | 'recheckOne';

export type SourceCheckRunDisposition = 'idle' | 'running' | 'completed' | 'stopped' | 'failed';

export type SourceCheckStopReason = 'user_stop' | 'targets_changed' | 'restarted' | 'retired' | 'shutdown';

export interface SourceCheckRunOptions {
  readonly mode: SourceCheckMode;
  readonly levels: string[];
  readonly keyword: string;
}

export interface SourceCheckRunContext {
  readonly runGeneration: number;
  readonly isCurrent: () => boolean;
  readonly onStage: (stage: string) => void;
}

export interface SourceCheckRunner {
  readonly checkSource: (
    source: BookSource,
    options: SourceCheckRunOptions,
    context: SourceCheckRunContext,
  ) => Promise<SourceCheckOutcome | undefined>;
  readonly onRunCompleted?: (kind: SourceCheckRunKind) => Promise<void> | void;
}

export interface SourceCheckSessionDeps {
  readonly runner: SourceCheckRunner;
  readonly isHostCurrent?: () => boolean;
}

export interface SourceCheckSessionConfig {
  readonly mode: SourceCheckMode;
  readonly depthIndex: number;
  readonly keyword: string;
}

export interface SourceCheckSessionConfigPatch {
  readonly mode?: SourceCheckMode;
  readonly depthIndex?: number;
  readonly keyword?: string;
}

export interface SourceCheckViewState {
  readonly filter: SourceCheckFilter;
  readonly expandedId: string;
  readonly logsExpandedId: string;
  readonly cfgOpen: boolean;
}

export interface SourceCheckSessionSnapshot {
  readonly sessionKey: string;
  readonly targetIds: readonly string[];
  readonly batchMode: boolean;
  readonly items: SourceCheckItemState[];
  readonly summary: SourceCheckSummary;
  readonly running: boolean;
  readonly rechecking: boolean;
  readonly recheckingId: string;
  readonly currentStage: string;
  readonly retestIds: readonly string[];
  readonly runError: string;
  readonly runGeneration: number;
  readonly presentationAttached: boolean;
  readonly retired: boolean;
  readonly config: SourceCheckSessionConfig;
  readonly view: SourceCheckViewState;
  readonly lastRunDisposition: SourceCheckRunDisposition;
  readonly lastStopReason?: SourceCheckStopReason;
  readonly inFlightCancelledCount: number;
  readonly discardedLateResultCount: number;
  readonly rows: SourceCheckSheetRow[];
  readonly footerState: SourceCheckFooterState;
}

export type SourceCheckSessionListener = (snapshot: SourceCheckSessionSnapshot) => void;

/** Immutable presentation facts derived once from a session snapshot for the sheet. */
export interface SourceCheckSheetView {
  readonly summary: SourceCheckSummary;
  readonly footerState: SourceCheckFooterState;
  readonly emptyState: SourceCheckEmptyState;
  readonly running: boolean;
  readonly recheckingId: string;
  readonly batchMode: boolean;
  readonly mode: SourceCheckMode;
  readonly depthIndex: number;
  readonly keyword: string;
  readonly filter: SourceCheckFilter;
  readonly cfgOpen: boolean;
  readonly runError: string;
  readonly visibleRowCount: number;
  readonly headerAccessoryText: string;
  readonly failureBreakdownText: string;
  readonly hasCustomConfig: boolean;
  readonly configEditable: boolean;
}

export function projectSourceCheckSheetView(snap: SourceCheckSessionSnapshot): SourceCheckSheetView {
  const singleDurationText = snap.batchMode ? '' : (snap.rows[0]?.durationText ?? '');
  const headerAccessoryText = snap.batchMode
    ? `${snap.summary.done}/${snap.summary.total}`
    : singleDurationText.length > 0
      ? singleDurationText
      : snap.running ? '检测中' : '';
  const mode = snap.config.mode;
  const depthIndex = snap.config.depthIndex;
  const keyword = snap.config.keyword;
  return {
    summary: snap.summary,
    footerState: snap.footerState,
    emptyState: resolveSourceCheckEmptyState(snap.view.filter, snap.summary, snap.running, snap.recheckingId),
    running: snap.running,
    recheckingId: snap.recheckingId,
    batchMode: snap.batchMode,
    mode,
    depthIndex,
    keyword,
    filter: snap.view.filter,
    cfgOpen: snap.view.cfgOpen,
    runError: snap.runError,
    visibleRowCount: snap.rows.length,
    headerAccessoryText,
    failureBreakdownText: sourceCheckFailureBreakdownText(snap.summary),
    hasCustomConfig: mode !== 'search' || depthIndex !== 1 || resolveSourceCheckKeyword(keyword).length > 0,
    configEditable: !snap.running && snap.recheckingId.length === 0,
  };
}

export function emptySourceCheckSheetView(): SourceCheckSheetView {
  const summary = summarizeSourceCheckItems([]);
  return {
    summary,
    footerState: resolveSourceCheckFooterState({
      running: false,
      rechecking: false,
      toggling: false,
      busy: false,
      batchMode: false,
      total: 0,
      done: 0,
      recheckCount: 0,
    }),
    emptyState: resolveSourceCheckEmptyState('all', summary, false, ''),
    running: false,
    recheckingId: '',
    batchMode: false,
    mode: 'search',
    depthIndex: 1,
    keyword: '',
    filter: 'all',
    cfgOpen: false,
    runError: '',
    visibleRowCount: 0,
    headerAccessoryText: '',
    failureBreakdownText: '',
    hasCustomConfig: false,
    configEditable: true,
  };
}

function normalizeTargetIds(checkIds: readonly string[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const rawId of checkIds) {
    if (rawId.length === 0 || seen.has(rawId)) continue;
    seen.add(rawId);
    ids.push(rawId);
  }
  return ids;
}

function countActiveItems(items: readonly SourceCheckItemState[]): number {
  let count = 0;
  for (const item of items) {
    if (item.active) count += 1;
  }
  return count;
}

function deactivateActiveItems(items: readonly SourceCheckItemState[]): SourceCheckItemState[] {
  return items.filter((item: SourceCheckItemState): boolean => !item.sourceRemoved)
    .map((item: SourceCheckItemState): SourceCheckItemState =>
      item.active ? { source: item.source, outcome: item.outcome, error: item.error, active: false } : item);
}

/**
 * Pure session-owned continuous check controller.
 *
 * View presentation attach/detach (sheet close/reopen) is decoupled from run
 * liveness: closing the sheet never aborts in-flight checks or halts dispatch,
 * while explicit `stop()`, target switches, `retire()`, or `shutdown()` advance
 * `runGeneration` immediately so in-flight callers see cancellation and any
 * late settlements never mutate `items` or `runError`.
 */
export class SourceCheckSession {
  private readonly runner: SourceCheckRunner;
  private readonly isHostCurrent?: () => boolean;
  private readonly listeners: Set<SourceCheckSessionListener> = new Set<SourceCheckSessionListener>();

  private runGeneration: number = 0;
  private retired: boolean = false;
  private presentationAttached: boolean = false;
  private sessionKey: string = '';
  private targetIds: string[] = [];
  private items: SourceCheckItemState[] = [];
  private running: boolean = false;
  private recheckingId: string = '';
  private retestIds: string[] = [];
  private currentStage: string = '';
  private runError: string = '';
  private mode: SourceCheckMode = 'search';
  private depthIndex: number = 1;
  private keyword: string = '';
  private filter: SourceCheckFilter = 'all';
  private expandedId: string = '';
  private logsExpandedId: string = '';
  private cfgOpen: boolean = false;
  private viewProjection: SourceCheckProjectionOptions | undefined = undefined;
  private viewProjectionOwner: SourceCheckSessionListener | undefined = undefined;
  private readonly listenerProjections: Map<SourceCheckSessionListener, SourceCheckProjectionOptions> =
    new Map<SourceCheckSessionListener, SourceCheckProjectionOptions>();
  private lastRunDisposition: SourceCheckRunDisposition = 'idle';
  private lastStopReason: SourceCheckStopReason | undefined = undefined;
  private inFlightCancelledCount: number = 0;
  private discardedLateResultCount: number = 0;

  constructor(deps: SourceCheckSessionDeps) {
    this.runner = deps.runner;
    this.isHostCurrent = deps.isHostCurrent;
  }

  private isHostAlive(): boolean {
    return this.isHostCurrent === undefined || this.isHostCurrent();
  }

  private isRunCurrent(generation: number): boolean {
    return !this.retired && this.runGeneration === generation && this.isHostAlive();
  }

  private isTargetCurrent(generation: number, target: BookSource): boolean {
    return this.isRunCurrent(generation) && this.items.some((item: SourceCheckItemState): boolean =>
      item.active && item.admittedGeneration === generation && !item.sourceRemoved && item.source.sourceId === target.sourceId &&
      item.source.sourceVersion === target.sourceVersion);
  }

  private settleTarget(generation: number, target: BookSource, outcome?: SourceCheckOutcome, error?: string): boolean {
    const current = this.isTargetCurrent(generation, target);
    if (!current) this.discardedLateResultCount += 1;
    if (this.isRunCurrent(generation)) {
      this.items = applyCheckItemResult(this.items, target.sourceId, target, outcome, error, generation);
    }
    return current;
  }

  private isBatchMode(): boolean {
    return this.items.length > 1 || this.targetIds.length > 1;
  }

  private buildRunOptions(): SourceCheckRunOptions {
    return {
      mode: this.mode,
      levels: sourceCheckLevelsForDepth(this.depthIndex),
      keyword: this.mode === 'search' ? resolveSourceCheckKeyword(this.keyword) : '',
    };
  }

  private currentConfig(): SourceCheckSessionConfig {
    return {
      mode: this.mode,
      depthIndex: this.depthIndex,
      keyword: this.keyword,
    };
  }

  private currentViewState(): SourceCheckViewState {
    return {
      filter: this.filter,
      expandedId: this.expandedId,
      logsExpandedId: this.logsExpandedId,
      cfgOpen: this.cfgOpen,
    };
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snap = this.snapshot(this.viewProjection);
    const targets = Array.from(this.listeners);
    for (const listener of targets) {
      if (!this.listeners.has(listener)) continue;
      try {
        listener(snap);
      } catch (_) {
        /* Isolate subscriber failures so remaining listeners and session transitions complete. */
      }
    }
  }

  private stopInternal(reason: SourceCheckStopReason, emitSnapshot: boolean): void {
    this.runGeneration += 1;
    this.inFlightCancelledCount += countActiveItems(this.items);
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.currentStage = '';
    this.items = deactivateActiveItems(this.items);
    this.lastRunDisposition = 'stopped';
    this.lastStopReason = reason;
    if (emitSnapshot) {
      this.emit();
    }
  }

  private beginRunGeneration(): number {
    if (this.running || this.recheckingId.length > 0) {
      this.inFlightCancelledCount += countActiveItems(this.items);
      this.items = deactivateActiveItems(this.items);
    }
    this.runGeneration += 1;
    return this.runGeneration;
  }

  private async invokeRunCompleted(kind: SourceCheckRunKind, generation: number): Promise<void> {
    if (!this.isRunCurrent(generation) || this.runner.onRunCompleted === undefined) return;
    try {
      await this.runner.onRunCompleted(kind);
    } catch (error) {
      if (!this.isRunCurrent(generation)) {
        this.discardedLateResultCount += 1;
        return;
      }
      this.runError = errorMessageOf(error);
      this.lastRunDisposition = 'failed';
      this.emit();
    }
  }

  private reconcileItemsForSameSession(sources: readonly BookSource[]): {
    items: SourceCheckItemState[];
    resetOrRestored: boolean;
  } {
    const existingById = new Map<string, SourceCheckItemState>();
    for (const item of this.items) {
      existingById.set(item.source.sourceId, item);
    }
    const sourceById = new Map<string, BookSource>();
    for (const source of sources) {
      sourceById.set(source.sourceId, source);
    }
    const nextItems: SourceCheckItemState[] = [];
    let resetOrRestored = false;
    for (const id of this.targetIds) {
      const existing = existingById.get(id);
      const updated = sourceById.get(id);
      if (existing === undefined) {
        if (updated !== undefined) {
          nextItems.push({ source: updated, active: false });
          resetOrRestored = true;
        }
        continue;
      }
      const reconciled = reconcileCheckItem(existing, updated);
      if (reconciled === undefined || existing.sourceRemoved ||
        (existing.outcome !== undefined && reconciled.outcome === undefined) ||
        (existing.error !== undefined && reconciled.error === undefined)) {
        resetOrRestored = true;
      }
      if (reconciled !== undefined) nextItems.push(reconciled);
    }
    return { items: nextItems, resetOrRestored };
  }

  private reconcileSameSessionSources(sources: readonly BookSource[], allowRunStateReset: boolean): boolean {
    const reconciled = this.reconcileItemsForSameSession(sources);
    this.items = reconciled.items;
    const presentIds = new Set<string>(this.items.map((item: SourceCheckItemState): string => item.source.sourceId));
    this.retestIds = this.retestIds.filter((id: string): boolean => presentIds.has(id));
    this.pruneExpandedForMissingItems();
    const isBusy = this.running || this.recheckingId.length > 0;
    if (!isBusy && reconciled.resetOrRestored) {
      if (this.items.length === 0) {
        // Only a full target clear resets run-level facts from a live source update.
        this.runError = '';
        this.lastRunDisposition = 'idle';
        this.lastStopReason = undefined;
      } else if (allowRunStateReset && this.items.every((item: SourceCheckItemState): boolean =>
        item.outcome === undefined && item.error === undefined && !item.active)) {
        // Explicit reopen may reset only when every surviving item is fresh, so a
        // failed disposition can never be paired with a cleared runError.
        this.runError = '';
        this.lastRunDisposition = 'idle';
        this.lastStopReason = undefined;
      }
    }
    return reconciled.resetOrRestored;
  }

  open(checkIds: readonly string[], sources: readonly BookSource[]): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot();
    const normalizedIds = normalizeTargetIds(checkIds);
    if (normalizedIds.length === 0) {
      return this.snapshot();
    }
    const nextKey = JSON.stringify(normalizedIds);
    const sourceList = sources.slice();
    if (nextKey === this.sessionKey) {
      this.reconcileSameSessionSources(sourceList, true);
      this.emit();
      return this.snapshot();
    }

    if (this.running || this.recheckingId.length > 0 || this.items.length > 0) {
      this.stopInternal('targets_changed', false);
    }
    this.sessionKey = nextKey;
    this.targetIds = normalizedIds;
    this.runError = '';
    this.filter = 'all';
    this.expandedId = '';
    this.logsExpandedId = '';
    this.cfgOpen = false;
    this.lastRunDisposition = 'idle';
    this.lastStopReason = undefined;
    this.items = initCheckItems(normalizedIds, sourceList);
    this.emit();
    return this.snapshot();
  }

  attachView(listener?: SourceCheckSessionListener, projection?: SourceCheckProjectionOptions): SourceCheckSessionSnapshot {
    if (!this.retired) {
      this.presentationAttached = true;
      if (listener !== undefined) {
        this.listeners.add(listener);
        if (projection !== undefined) {
          this.listenerProjections.set(listener, projection);
          this.viewProjection = projection;
          this.viewProjectionOwner = listener;
        }
      } else if (projection !== undefined) {
        this.viewProjection = projection;
      }
    }
    const snap = this.snapshot(projection ?? this.viewProjection);
    if (listener !== undefined && !this.retired) {
      listener(snap);
    }
    return snap;
  }

  detachView(listener?: SourceCheckSessionListener): SourceCheckSessionSnapshot {
    if (listener !== undefined) {
      this.listeners.delete(listener);
      this.listenerProjections.delete(listener);
      if (this.listeners.size > 0) {
        this.presentationAttached = true;
        if (this.viewProjectionOwner === listener) {
          let nextOwner: SourceCheckSessionListener | undefined = undefined;
          let nextProjection: SourceCheckProjectionOptions | undefined = undefined;
          this.listenerProjections.forEach((value: SourceCheckProjectionOptions, key: SourceCheckSessionListener): void => {
            nextOwner = key;
            nextProjection = value;
          });
          this.viewProjectionOwner = nextOwner;
          this.viewProjection = nextProjection;
        }
        return this.snapshot(this.viewProjection);
      }
    }
    this.presentationAttached = false;
    this.viewProjection = undefined;
    this.viewProjectionOwner = undefined;
    this.listenerProjections.clear();
    return this.snapshot();
  }

  updateSources(sources: readonly BookSource[]): SourceCheckSessionSnapshot {
    if (this.retired || this.targetIds.length === 0) return this.snapshot();
    this.reconcileSameSessionSources(sources.slice(), false);
    this.emit();
    return this.snapshot();
  }

  private pruneExpandedForMissingItems(): void {
    if (this.expandedId.length > 0 &&
      !this.items.some((item: SourceCheckItemState): boolean => item.source.sourceId === this.expandedId)) {
      this.expandedId = '';
      this.logsExpandedId = '';
    }
    if (this.logsExpandedId.length > 0 &&
      !this.items.some((item: SourceCheckItemState): boolean => item.source.sourceId === this.logsExpandedId)) {
      this.logsExpandedId = '';
    }
  }

  setConfig(patch: SourceCheckSessionConfigPatch): SourceCheckSessionSnapshot {
    if (this.retired || this.running || this.recheckingId.length > 0) return this.snapshot(this.viewProjection);
    let changed = false;
    if (patch.mode !== undefined && patch.mode !== this.mode) {
      this.mode = patch.mode;
      changed = true;
    }
    if (patch.depthIndex !== undefined) {
      const nextDepth = clampSourceCheckDepthIndex(patch.depthIndex);
      if (nextDepth !== this.depthIndex) {
        this.depthIndex = nextDepth;
        changed = true;
      }
    }
    if (patch.keyword !== undefined && patch.keyword !== this.keyword) {
      this.keyword = patch.keyword;
      changed = true;
    }
    if (changed) this.emit();
    return this.snapshot(this.viewProjection);
  }

  setCfgOpen(open: boolean): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot(this.viewProjection);
    if (this.cfgOpen !== open) {
      this.cfgOpen = open;
      this.emit();
    }
    return this.snapshot(this.viewProjection);
  }

  setFilter(filter: SourceCheckFilter): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot(this.viewProjection);
    if (this.filter !== filter) {
      this.filter = filter;
      this.emit();
    }
    return this.snapshot(this.viewProjection);
  }

  toggleExpanded(sourceId: string): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot();
    if (this.expandedId === sourceId) {
      this.expandedId = '';
      this.logsExpandedId = '';
    } else {
      this.expandedId = sourceId;
      this.logsExpandedId = '';
    }
    this.emit();
    return this.snapshot();
  }

  toggleLogsExpanded(sourceId: string): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot();
    this.logsExpandedId = this.logsExpandedId === sourceId ? '' : sourceId;
    this.emit();
    return this.snapshot();
  }

  snapshot(projection?: SourceCheckProjectionOptions): SourceCheckSessionSnapshot {
    const itemsCopy = this.items.slice();
    const batchMode = this.isBatchMode();
    const sheet = projectSourceCheckSheet({
      batchMode,
      items: itemsCopy,
      mode: this.mode,
      depthIndex: this.depthIndex,
      filter: this.filter,
      expandedId: this.expandedId,
      logsExpandedId: this.logsExpandedId,
      currentStage: this.currentStage,
      running: this.running,
      recheckingId: this.recheckingId,
      retestIds: this.retestIds,
      projection,
    });
    return {
      sessionKey: this.sessionKey,
      targetIds: this.targetIds.slice(),
      batchMode,
      items: itemsCopy,
      summary: sheet.summary,
      running: this.running,
      rechecking: this.recheckingId.length > 0,
      recheckingId: this.recheckingId,
      currentStage: this.currentStage,
      retestIds: this.retestIds.slice(),
      runError: this.runError,
      runGeneration: this.runGeneration,
      presentationAttached: this.presentationAttached,
      retired: this.retired,
      config: this.currentConfig(),
      view: this.currentViewState(),
      lastRunDisposition: this.lastRunDisposition,
      lastStopReason: this.lastStopReason,
      inFlightCancelledCount: this.inFlightCancelledCount,
      discardedLateResultCount: this.discardedLateResultCount,
      rows: sheet.rows,
      footerState: sheet.footerState,
    };
  }

  async start(): Promise<void> {
    if (this.retired || !this.isHostAlive() || this.items.length === 0) return;
    if (this.isBatchMode()) {
      const targets = this.items.filter((item: SourceCheckItemState): boolean => !item.sourceRemoved)
        .map((item: SourceCheckItemState): BookSource => item.source);
      await this.startBatch(targets, true);
    } else {
      await this.startSingle();
    }
  }

  private async startSingle(): Promise<void> {
    if (this.retired || !this.isHostAlive()) return;
    const target = this.items[0]?.sourceRemoved ? undefined : this.items[0]?.source;
    if (target === undefined) return;
    const generation = this.beginRunGeneration();
    const options = this.buildRunOptions();
    this.running = true;
    this.recheckingId = '';
    this.retestIds = [];
    this.cfgOpen = false;
    this.runError = '';
    this.currentStage = options.levels[0] ?? 'L1';
    this.lastRunDisposition = 'running';
    this.lastStopReason = undefined;
    this.items = [{ source: target, active: true, admittedGeneration: generation }];
    this.emit();

    const context: SourceCheckRunContext = {
      runGeneration: generation,
      isCurrent: (): boolean => this.isTargetCurrent(generation, target),
      onStage: (stage: string): void => {
        if (this.isTargetCurrent(generation, target)) {
          this.currentStage = stage;
          this.emit();
        }
      },
    };

    try {
      let checkSucceeded = false;
      try {
        const outcome = await this.runner.checkSource(target, options, context);
        if (!this.settleTarget(generation, target, outcome)) return;
        this.emit();
        checkSucceeded = true;
      } catch (error) {
        const message = errorMessageOf(error);
        if (!this.settleTarget(generation, target, undefined, message)) return;
        this.runError = message;
        this.lastRunDisposition = 'failed';
        this.emit();
      }
      if (checkSucceeded) {
        await this.invokeRunCompleted('single', generation);
      }
    } finally {
      this.finishRunGeneration(generation);
    }
  }

  private async startBatch(targets?: readonly BookSource[], resetAll: boolean = true): Promise<void> {
    if (this.retired || !this.isHostAlive()) return;
    if (resetAll && targets !== undefined) {
      const nextIds = normalizeTargetIds(targets.map((source: BookSource): string => source.sourceId));
      if (nextIds.length === 0) return;
      const nextKey = JSON.stringify(nextIds);
      if (nextKey !== this.sessionKey) {
        this.stopInternal('targets_changed', false);
        this.sessionKey = nextKey;
        this.targetIds = nextIds;
        this.items = initCheckItems(nextIds, targets.slice());
      } else {
        this.items = mergeCheckItemsWithSources(this.items, targets.slice());
      }
    }

    const runTargets: BookSource[] = targets !== undefined
      ? targets.slice()
      : this.items.map((item: SourceCheckItemState): BookSource => item.source);
    if (runTargets.length === 0) return;

    const generation = this.beginRunGeneration();
    const options = this.buildRunOptions();
    const targetIdSet = new Set<string>(runTargets.map((source: BookSource): string => source.sourceId));
    this.running = true;
    this.recheckingId = '';
    this.cfgOpen = false;
    this.runError = '';
    this.currentStage = '';
    this.lastRunDisposition = 'running';
    this.lastStopReason = undefined;
    if (resetAll) {
      this.retestIds = [];
      this.expandedId = '';
      this.logsExpandedId = '';
      this.filter = 'all';
      this.items = this.items.map((item: SourceCheckItemState): SourceCheckItemState =>
        ({ source: item.source, active: false, admittedGeneration: generation }));
    } else {
      this.retestIds = runTargets.map((source: BookSource): string => source.sourceId);
      if (targetIdSet.has(this.expandedId)) {
        this.expandedId = '';
        this.logsExpandedId = '';
      }
      this.items = this.items.map((item: SourceCheckItemState): SourceCheckItemState =>
        targetIdSet.has(item.source.sourceId) ? { source: item.source, active: false, admittedGeneration: generation } : item);
    }
    this.emit();

    const isCurrent = (): boolean => this.isRunCurrent(generation);
    let hasCurrentResult = false;
    try {
      await runSourceCheckBatch(
        runTargets,
        SOURCE_CHECK_BATCH_CONCURRENCY,
        isCurrent,
        async (source: BookSource): Promise<SourceCheckOutcome | undefined> => {
          const context: SourceCheckRunContext = {
            runGeneration: generation,
            isCurrent: (): boolean => this.isTargetCurrent(generation, source),
            onStage: (): void => {},
          };
          if (!context.isCurrent()) return undefined;
          try {
            const outcome = await this.runner.checkSource(source, options, context);
            if (!this.isRunCurrent(generation)) {
              this.discardedLateResultCount += 1;
              return undefined;
            }
            return outcome;
          } catch (error) {
            if (!this.isRunCurrent(generation)) {
              this.discardedLateResultCount += 1;
              return undefined;
            }
            throw error;
          }
        },
        (sourceId: string, target: BookSource): void => {
          if (!this.isRunCurrent(generation)) return;
          const existing = this.items.find((item: SourceCheckItemState): boolean => item.source.sourceId === sourceId);
          if (existing?.admittedGeneration === generation && !existing.sourceRemoved &&
            existing.source.sourceVersion === target.sourceVersion) {
            this.items = updateCheckItem(this.items, { source: existing.source, active: true, admittedGeneration: generation });
            this.emit();
          }
        },
        (source: BookSource, outcome?: SourceCheckOutcome, error?: string): void => {
          if (this.settleTarget(generation, source, outcome, error)) hasCurrentResult = true;
          this.emit();
        },
      );
      if (hasCurrentResult) await this.invokeRunCompleted('batch', generation);
    } catch (error) {
      if (this.isRunCurrent(generation)) {
        this.runError = errorMessageOf(error);
        this.lastRunDisposition = 'failed';
      } else {
        this.discardedLateResultCount += 1;
      }
    } finally {
      this.finishRunGeneration(generation);
    }
  }

  async recheckFailed(): Promise<void> {
    if (this.retired || !this.isHostAlive()) return;
    const summary = summarizeSourceCheckItems(this.items);
    const recheckSet = new Set<string>(summary.recheckIds);
    const targets = this.items
      .filter((item: SourceCheckItemState): boolean => recheckSet.has(item.source.sourceId))
      .map((item: SourceCheckItemState): BookSource => item.source);
    if (targets.length > 0) {
      await this.startBatch(targets, false);
    }
  }

  async recheckOne(sourceId: string): Promise<void> {
    if (this.retired || !this.isHostAlive()) return;
    const target = this.items.find((item: SourceCheckItemState): boolean => !item.sourceRemoved && item.source.sourceId === sourceId)?.source;
    if (target === undefined) return;

    const generation = this.beginRunGeneration();
    const options = this.buildRunOptions();
    this.running = false;
    this.retestIds = [];
    this.currentStage = '';
    this.runError = '';
    this.recheckingId = sourceId;
    this.lastRunDisposition = 'running';
    this.lastStopReason = undefined;
    this.items = updateCheckItem(this.items, { source: target, active: true, admittedGeneration: generation });
    this.emit();

    const context: SourceCheckRunContext = {
      runGeneration: generation,
      isCurrent: (): boolean => this.isTargetCurrent(generation, target),
      onStage: (): void => {},
    };

    try {
      let checkSucceeded = false;
      try {
        const outcome = await this.runner.checkSource(target, options, context);
        if (!this.settleTarget(generation, target, outcome)) return;
        this.expandedId = sourceId;
        this.emit();
        checkSucceeded = true;
      } catch (error) {
        const message = errorMessageOf(error);
        if (!this.settleTarget(generation, target, undefined, message)) return;
        this.expandedId = sourceId;
        this.lastRunDisposition = 'failed';
        this.emit();
      }
      if (checkSucceeded) {
        await this.invokeRunCompleted('recheckOne', generation);
      }
    } finally {
      this.finishRunGeneration(generation);
    }
  }

  private finishRunGeneration(generation: number): void {
    if (this.retired || this.runGeneration !== generation) return;
    if (!this.isHostAlive()) {
      this.stopInternal('retired', true);
      return;
    }
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.currentStage = '';
    if (this.lastRunDisposition === 'running') {
      this.lastRunDisposition = this.items.some((item: SourceCheckItemState): boolean =>
        item.outcome !== undefined || item.error !== undefined) ? 'completed' : 'idle';
    }
    this.emit();
  }

  stop(): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot();
    this.stopInternal('user_stop', true);
    return this.snapshot();
  }

  retire(reason: SourceCheckStopReason = 'retired'): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot();
    this.runGeneration += 1;
    this.inFlightCancelledCount += countActiveItems(this.items);
    this.retired = true;
    this.presentationAttached = false;
    this.viewProjection = undefined;
    this.sessionKey = '';
    this.targetIds = [];
    this.items = [];
    this.running = false;
    this.recheckingId = '';
    this.retestIds = [];
    this.currentStage = '';
    this.runError = '';
    this.expandedId = '';
    this.logsExpandedId = '';
    this.filter = 'all';
    this.cfgOpen = false;
    this.mode = 'search';
    this.depthIndex = 1;
    this.keyword = '';
    this.lastRunDisposition = 'stopped';
    this.lastStopReason = reason;
    try {
      this.emit();
    } finally {
      this.listeners.clear();
      this.viewProjectionOwner = undefined;
      this.listenerProjections.clear();
    }
    return this.snapshot();
  }

  shutdown(): SourceCheckSessionSnapshot {
    return this.retire('shutdown');
  }
}
