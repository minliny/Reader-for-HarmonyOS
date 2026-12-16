import { runBookSourceWorkers } from '../../../app/BookRequestScheduler';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type {
  BookSource,
  SourceCheckOutcome,
  SourceCheckReportStep,
  SourceDebugLog,
} from '../../../common/SourceContracts';

export const SOURCE_CHECK_BATCH_CONCURRENCY: number = 2;

export const SOURCE_CHECK_DEPTH_LEVELS: readonly string[][] = [
  ['L1'],
  ['L1', 'L2'],
  ['L1', 'L2', 'L3'],
  ['L1', 'L2', 'L3', 'L4'],
  ['L1', 'L2', 'L3', 'L4', 'L5'],
];

export const SOURCE_CHECK_DEPTH_LABELS: readonly string[] = [
  'L1 规则',
  'L1–L2 搜书/发现',
  'L1–L3 详情',
  'L1–L4 目录',
  'L1–L5 正文',
];

export const SOURCE_CHECK_DEPTH_SHORT: readonly string[] = [
  'L1',
  'L1–L2',
  'L1–L3',
  'L1–L4',
  'L1–L5',
];

export const SOURCE_CHECK_KEYWORD_PRESETS: readonly string[] = [
  '默认',
  '我的',
  '斗破',
  '海贼',
];

export type SourceCheckFilter = 'all' | 'fail' | 'pass';

export type SourceCheckFailureCategory =
  | 'pending'
  | 'passed'
  | 'incomplete'
  | 'network'
  | 'auth'
  | 'storage'
  | 'request'
  | 'noResults'
  | 'rule'
  | 'notSupported'
  | 'other';

export interface SourceCheckItemState {
  readonly source: BookSource;
  readonly outcome?: SourceCheckOutcome;
  readonly error?: string;
  readonly active: boolean;
  /** Cleared permanently on the first revision change for this run, even while active drains. */
  readonly admittedGeneration?: number;
  /** A deleted active target is visible only until its in-flight work drains. */
  readonly sourceRemoved?: boolean;
}

export interface SourceCheckSummary {
  readonly total: number;
  readonly done: number;
  readonly passed: number;
  readonly failed: number;
  readonly incomplete: number;
  readonly network: number;
  readonly auth: number;
  readonly storage: number;
  readonly request: number;
  readonly noResults: number;
  readonly rule: number;
  readonly notSupported: number;
  readonly other: number;
  readonly recheckIds: string[];
  /** Strict whitelist: enabled sources whose failure is a confirmed rule failure. */
  readonly recommendedDisableIds: string[];
}

export type SourceCheckRowKind = 'summary' | 'step' | 'log-toggle' | 'log' | 'actions' | 'error';

export interface SourceCheckSheetRow {
  readonly id: string;
  readonly kind: SourceCheckRowKind;
  readonly sourceId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly detail: string;
  readonly status: string;
  readonly durationText: string;
  readonly category: string;
  readonly enabled: boolean;
  readonly expanded: boolean;
  readonly active: boolean;
  readonly done: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly logCount: number;
  readonly scheme: string;
  readonly reduceMotion: boolean;
  readonly batchMode: boolean;
  readonly actionBlocked: boolean;
  readonly actionBusy: boolean;
}

export interface SourceCheckSheetBuildParams {
  readonly batch: boolean;
  readonly items: SourceCheckItemState[];
  readonly mode: 'search' | 'explore';
  readonly requestedLevels: string[];
  readonly filter: SourceCheckFilter;
  readonly expandedId: string;
  readonly logsExpandedId: string;
  readonly currentStage: string;
  readonly retestingIds?: readonly string[];
  readonly scheme?: string;
  readonly reduceMotion?: boolean;
  readonly actionBlocked?: boolean;
  readonly actionBusy?: boolean;
}

export function resolveSourceCheckKeyword(raw: string): string {
  const trimmed = raw.trim();
  return trimmed === '默认' ? '' : trimmed;
}

function clampDepthIndex(depthIndex: number): number {
  const normalized = Number.isFinite(depthIndex) ? Math.trunc(depthIndex) : 1;
  return Math.max(0, Math.min(SOURCE_CHECK_DEPTH_LEVELS.length - 1, normalized));
}

export function sourceCheckLevelsForDepth(depthIndex: number): string[] {
  return SOURCE_CHECK_DEPTH_LEVELS[clampDepthIndex(depthIndex)].slice();
}

export function sourceCheckConfigSummary(mode: 'search' | 'explore', depthIndex: number, keyword: string): string {
  const modeLabel = mode === 'explore' ? '发现' : '搜索';
  const clamped = Math.min(SOURCE_CHECK_DEPTH_SHORT.length - 1, clampDepthIndex(depthIndex));
  const depthLabel = SOURCE_CHECK_DEPTH_SHORT[clamped];
  if (mode === 'explore') {
    return `${modeLabel} · ${depthLabel}`;
  }
  const kw = resolveSourceCheckKeyword(keyword);
  return `${modeLabel} · ${depthLabel} · ${kw.length > 0 ? kw : '默认关键词'}`;
}

export function sourceCheckStepTitle(level: string, mode: 'search' | 'explore'): string {
  if (level === 'L1') return '规则校验';
  if (level === 'L2') return mode === 'explore' ? '发现' : '搜索';
  if (level === 'L3') return '书籍详情';
  if (level === 'L4') return '目录';
  if (level === 'L5') return '正文';
  return level;
}

export function formatSourceCheckDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export function sourceCheckTotalDurationMs(outcome: SourceCheckOutcome | undefined): number {
  if (outcome === undefined) return 0;
  const steps = outcome.report?.steps;
  if (steps === undefined || steps.length === 0) return outcome.durationMs;
  let total = 0;
  for (const step of steps) {
    if (step.executed) total += step.durationMs;
  }
  return total > 0 ? total : outcome.durationMs;
}

export function displaySourceHost(baseUrl: string, sourceId: string): string {
  const candidate = (baseUrl.trim().length > 0 ? baseUrl : sourceId).trim();
  const schemeIdx = candidate.indexOf('://');
  const withoutScheme = schemeIdx >= 0 ? candidate.slice(schemeIdx + 3) : candidate;
  const slashIdx = withoutScheme.indexOf('/');
  const host = slashIdx >= 0 ? withoutScheme.slice(0, slashIdx) : withoutScheme;
  return host.length > 0 ? host : candidate;
}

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

function nonEmptyVersion(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isCheckOutcomeCurrent(item: SourceCheckItemState): boolean {
  const ruleDigest = nonEmptyVersion(item.outcome?.report?.ruleDigest);
  const sourceVersion = nonEmptyVersion(item.source.sourceVersion);
  if (ruleDigest !== undefined && sourceVersion !== undefined) {
    return ruleDigest === sourceVersion;
  }
  return true;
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

// Core emits definite rule failure reasons `rule_syntax` and `missing_rule`.
// Generic fallback reasons such as `parse_unknown` or `source_version_changed`
// must never auto-promote into rule failure or disable recommendations.
const RULE_STEP_REASONS: readonly string[] = [
  'rule_syntax',
  'missing_rule',
];

const AUTH_STEP_REASONS: readonly string[] = [
  'login',
  'auth',
  'login_required',
  'cookie_auth',
];

const NETWORK_STEP_REASONS: readonly string[] = ['network'];

const STORAGE_STEP_REASONS: readonly string[] = ['storage'];

const REQUEST_STEP_REASONS: readonly string[] = ['request'];

const NO_RESULTS_STEP_REASONS: readonly string[] = [
  'no_results',
  'no_match',
];

export function sourceCheckStepInvalidated(step: SourceCheckReportStep): boolean {
  return step.executed && step.status === 'fail' && step.reason === 'source_version_changed';
}

function hasFailedStepWithReason(
  steps: SourceCheckReportStep[],
  reasons: readonly string[],
): boolean {
  return steps.some((step: SourceCheckReportStep): boolean =>
    step.status === 'fail' && step.executed && step.reason !== undefined && reasons.includes(step.reason));
}

function hasFailingLogErrorKind(
  logs: SourceDebugLog[],
  errorKinds: readonly string[],
): boolean {
  return logs.some((log: SourceDebugLog): boolean =>
    log.state < 0 && log.errorKind !== undefined && errorKinds.includes(log.errorKind));
}

function hasVerifiedRuleVersionMatch(item: SourceCheckItemState): boolean {
  const ruleDigest = nonEmptyVersion(item.outcome?.report?.ruleDigest);
  const sourceVersion = nonEmptyVersion(item.source.sourceVersion);
  return ruleDigest !== undefined && sourceVersion !== undefined && ruleDigest === sourceVersion;
}

function hasCapabilityMatchingRuleFailure(outcome: SourceCheckOutcome | undefined): boolean {
  if (outcome === undefined || outcome.available) return false;
  const steps = outcome.report?.steps;
  if (steps === undefined) return false;
  const mode = outcome.report?.mode ?? outcome.mode;
  const requestedLevels = outcome.requestedLevels;
  return steps.some((step: SourceCheckReportStep): boolean => {
    if (!step.requested || !step.executed || step.status !== 'fail') return false;
    if (requestedLevels !== undefined && !requestedLevels.includes(step.level)) return false;
    if (step.reason === 'rule_syntax') return true;
    if (step.reason === 'missing_rule') {
      if (step.level === 'L2') {
        return mode === 'search' || mode === 'explore';
      }
      return step.level === 'L1' || step.level === 'L3' || step.level === 'L4' || step.level === 'L5';
    }
    return false;
  });
}

function isRuleFailureRecommendedForDisable(item: SourceCheckItemState): boolean {
  if (!item.source.enabled || item.active || item.error !== undefined) return false;
  if (!hasVerifiedRuleVersionMatch(item)) return false;
  return hasCapabilityMatchingRuleFailure(item.outcome);
}

export function collectDisableExpectedVersions(
  items: readonly SourceCheckItemState[],
  targetIds: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of targetIds) {
    const item = items.find((candidate: SourceCheckItemState): boolean => candidate.source.sourceId === id);
    const version = item === undefined ? undefined :
      nonEmptyVersion(item.outcome?.report?.ruleDigest) ?? nonEmptyVersion(item.source.sourceVersion);
    if (version !== undefined) {
      out[id] = version;
    }
  }
  return out;
}

export function sourceCheckStepDetail(step: SourceCheckReportStep): string {
  if (step.status === 'not_supported') {
    return step.status;
  }
  return step.reason ? `${step.status} · ${step.reason}` : step.status;
}

export function classifySourceCheckOutcome(outcome: SourceCheckOutcome): SourceCheckFailureCategory {
  if (outcome.available) return 'passed';

  const steps = outcome.report?.steps ?? [];
  const logs = outcome.logs;
  const failedSteps = steps.filter((step: SourceCheckReportStep): boolean => step.status === 'fail' && step.executed);
  const hasUnsupported = steps.some((step: SourceCheckReportStep): boolean =>
    step.requested && step.status === 'not_supported');

  // Phase 1: any executed failed step settles the failure category before cancelled / not_supported.
  if (failedSteps.length > 0) {
    if (failedSteps.some(sourceCheckStepInvalidated)) {
      return 'incomplete';
    }
    if (
      hasFailedStepWithReason(failedSteps, NETWORK_STEP_REASONS) ||
      hasFailingLogErrorKind(logs, ['network', 'HOST_HTTP'])
    ) {
      return 'network';
    }
    if (
      hasFailedStepWithReason(failedSteps, AUTH_STEP_REASONS) ||
      hasFailingLogErrorKind(logs, AUTH_STEP_REASONS)
    ) {
      return 'auth';
    }
    if (hasFailedStepWithReason(failedSteps, STORAGE_STEP_REASONS)) return 'storage';
    if (hasFailedStepWithReason(failedSteps, REQUEST_STEP_REASONS)) return 'request';
    if (
      hasFailedStepWithReason(failedSteps, NO_RESULTS_STEP_REASONS) ||
      hasFailingLogErrorKind(logs, NO_RESULTS_STEP_REASONS)
    ) {
      return 'noResults';
    }
    if (hasFailedStepWithReason(failedSteps, RULE_STEP_REASONS)) return 'rule';
    return 'other';
  }

  // Phase 2: no failed step; requested cancelled beats requested not_supported.
  if (steps.some((step: SourceCheckReportStep): boolean => step.requested && step.status === 'cancelled')) {
    return 'incomplete';
  }
  if (hasUnsupported) {
    return 'notSupported';
  }

  // Phase 3: no executed failed steps fall back to failing diagnostic logs (never promoting to 'rule').
  if (hasFailingLogErrorKind(logs, ['network', 'HOST_HTTP'])) return 'network';
  if (hasFailingLogErrorKind(logs, AUTH_STEP_REASONS)) return 'auth';
  if (hasFailingLogErrorKind(logs, NO_RESULTS_STEP_REASONS)) return 'noResults';
  return 'other';
}

export function classifySourceCheckItem(item: SourceCheckItemState): SourceCheckFailureCategory {
  if (item.active) return 'pending';
  const hasError = item.error !== undefined && item.error.length > 0;
  if (item.outcome === undefined) {
    return hasError ? 'other' : 'pending';
  }
  return classifySourceCheckOutcome(item.outcome);
}

export function sourceCheckFailureCategoryLabel(category: SourceCheckFailureCategory): string {
  switch (category) {
    case 'pending': return '待检';
    case 'passed': return '通过';
    case 'incomplete': return '检测未完成';
    case 'network': return '网络异常';
    case 'auth': return '需要登录';
    case 'storage': return '存储异常';
    case 'request': return '请求构建失败';
    case 'noResults': return '无搜索结果';
    case 'rule': return '规则失效';
    case 'notSupported': return '能力不支持';
    default: return '未通过';
  }
}

export function summarizeSourceCheckItems(items: SourceCheckItemState[]): SourceCheckSummary {
  let done = 0;
  let passed = 0;
  let failed = 0;
  let incomplete = 0;
  let network = 0;
  let auth = 0;
  let storage = 0;
  let request = 0;
  let noResults = 0;
  let rule = 0;
  let notSupported = 0;
  let other = 0;
  const recheckIds: string[] = [];
  const recommendedDisableIds: string[] = [];

  for (const item of items) {
    const category = classifySourceCheckItem(item);
    if (category === 'pending') continue;
    done += 1;
    if (category === 'passed') {
      passed += 1;
      continue;
    }
    if (category === 'incomplete') {
      incomplete += 1;
      continue;
    }
    if (category === 'notSupported') {
      notSupported += 1;
      continue;
    }
    failed += 1;
    recheckIds.push(item.source.sourceId);
    if (category === 'network') network += 1;
    else if (category === 'auth') auth += 1;
    else if (category === 'storage') storage += 1;
    else if (category === 'request') request += 1;
    else if (category === 'noResults') noResults += 1;
    else if (category === 'rule') rule += 1;
    else other += 1;

    if (category === 'rule' && isRuleFailureRecommendedForDisable(item)) {
      recommendedDisableIds.push(item.source.sourceId);
    }
  }

  return {
    total: items.length,
    done,
    passed,
    failed,
    incomplete,
    network,
    auth,
    storage,
    request,
    noResults,
    rule,
    notSupported,
    other,
    recheckIds,
    recommendedDisableIds,
  };
}

export interface SourceCheckEmptyState {
  readonly title: string;
  readonly message: string;
}

export function resolveSourceCheckEmptyState(
  filter: SourceCheckFilter,
  summary: SourceCheckSummary,
  running: boolean,
  recheckingId: string,
): SourceCheckEmptyState {
  const isBusy = running || recheckingId.length > 0;
  if (filter === 'fail') {
    if (isBusy) {
      return { title: '正在重测未通过书源…', message: '请等待当前检测完成' };
    }
    if (summary.total === 0) {
      return { title: '没有可检测的书源', message: '检测完成后会显示在这里' };
    }
    if (summary.done < summary.total) {
      return { title: '检测未完成', message: '检测已停止，仍有未完成书源' };
    }
    if (summary.failed === 0 && summary.done === summary.total && summary.total > 0) {
      if (summary.notSupported > 0 || summary.incomplete > 0) {
        return { title: '没有未通过的书源', message: '本轮未发现失败项（能力不支持与未完成项不计入失败）' };
      }
      return { title: '没有未通过的书源', message: '本轮检测的书源都已通过' };
    }
    return { title: '没有未通过的书源', message: '请切换筛选条件查看检测结果' };
  }
  if (filter === 'pass') {
    return { title: '暂无通过的书源', message: isBusy ? '正在检测书源…' : '检测完成后会显示在这里' };
  }
  return { title: '没有可检测的书源', message: '检测完成后会显示在这里' };
}

interface SourceCheckRowEnv {
  readonly scheme: string;
  readonly reduceMotion: boolean;
  readonly batchMode: boolean;
  readonly actionBlocked: boolean;
  readonly actionBusy: boolean;
}

function rowEnvFromParams(params: SourceCheckSheetBuildParams): SourceCheckRowEnv {
  return {
    scheme: params.scheme ?? 'day',
    reduceMotion: params.reduceMotion ?? false,
    batchMode: params.batch,
    actionBlocked: params.actionBlocked ?? false,
    actionBusy: params.actionBusy ?? false,
  };
}

function appendErrorAndLogRows(
  rows: SourceCheckSheetRow[],
  env: SourceCheckRowEnv,
  prefix: string,
  item: SourceCheckItemState,
  category: SourceCheckFailureCategory,
  passed: boolean,
  done: boolean,
  includeLogs: boolean,
): void {
  const sourceId = item.source.sourceId;
  if (item.error !== undefined && item.error.length > 0) {
    rows.push({
      id: `${prefix}-error:${sourceId}`,
      kind: 'error',
      sourceId,
      title: '执行异常',
      subtitle: '',
      detail: item.error,
      status: 'fail',
      durationText: '',
      category: '',
      enabled: item.source.enabled,
      expanded: false,
      active: false,
      done,
      isFirst: false,
      isLast: false,
      logCount: 0,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });
  } else if (done && !passed && item.outcome?.failureReason !== undefined && item.outcome.failureReason.trim().length > 0) {
    rows.push({
      id: `${prefix}-error:${sourceId}`,
      kind: 'error',
      sourceId,
      title: '失败说明',
      subtitle: '',
      detail: item.outcome.failureReason,
      status: category,
      durationText: '',
      category: '',
      enabled: item.source.enabled,
      expanded: false,
      active: false,
      done,
      isFirst: false,
      isLast: false,
      logCount: 0,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });
  }
  if (!includeLogs) return;
  const logs = item.outcome?.logs ?? [];
  for (let i = 0; i < logs.length; i += 1) {
    const log = logs[i];
    rows.push({
      id: `${prefix}-log:${sourceId}:${i}`,
      kind: 'log',
      sourceId,
      title: log.message,
      subtitle: log.step ?? '',
      detail: log.errorKind ?? '',
      status: log.state < 0 && category !== 'notSupported' && category !== 'incomplete' ? 'fail' : '',
      durationText: log.durationMs !== undefined ? formatSourceCheckDuration(log.durationMs) : '',
      category: '',
      enabled: item.source.enabled,
      expanded: false,
      active: false,
      done,
      isFirst: false,
      isLast: false,
      logCount: 0,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });
  }
}

function buildSingleSourceRows(params: SourceCheckSheetBuildParams): SourceCheckSheetRow[] {
  const item = params.items[0];
  if (item === undefined) return [];
  const env = rowEnvFromParams(params);
  const sourceId = item.source.sourceId;
  const category = classifySourceCheckItem(item);
  const done = category !== 'pending';
  const passed = category === 'passed';
  const logs = item.outcome?.logs ?? [];
  const steps = item.outcome?.report?.steps ?? [];
  const rows: SourceCheckSheetRow[] = [];

  rows.push({
    id: `single-summary:${sourceId}`,
    kind: 'summary',
    sourceId,
    title: item.source.name,
    subtitle: displaySourceHost(item.source.baseUrl, sourceId),
    detail: item.active ? '检测中' : !done ? '待检' : passed ? '通过' : sourceCheckFailureCategoryLabel(category),
    status: item.active ? 'running' : !done ? 'pending' : passed ? 'pass' : category,
    durationText: done && item.outcome !== undefined ? formatSourceCheckDuration(sourceCheckTotalDurationMs(item.outcome)) : '',
    category: item.source.category,
    enabled: item.source.enabled,
    expanded: true,
    active: item.active,
    done,
    isFirst: true,
    isLast: false,
    logCount: logs.length,
    scheme: env.scheme,
    reduceMotion: env.reduceMotion,
    batchMode: env.batchMode,
    actionBlocked: false,
    actionBusy: false,
  });

  const stageLevels = params.requestedLevels.length > 0 ? params.requestedLevels : ['L1', 'L2'];
  const activeStageIndex = item.active
    ? Math.max(0, stageLevels.indexOf(params.currentStage))
    : -1;

  for (let index = 0; index < stageLevels.length; index += 1) {
    const level = stageLevels[index];
    const step = steps.find((candidate: SourceCheckReportStep): boolean => candidate.level === level);
    let stepStatus = 'pending';
    let stepDetail = '等待检测';
    let stepDuration = '';

    if (item.active) {
      if (index < activeStageIndex) {
        stepStatus = 'pass';
        stepDetail = '已完成';
      } else if (index === activeStageIndex) {
        stepStatus = 'running';
        stepDetail = '正在检测…';
      }
    } else if (done) {
      if (step !== undefined) {
        stepStatus = step.status;
        stepDetail = sourceCheckStepDetail(step);
        stepDuration = step.executed ? formatSourceCheckDuration(step.durationMs) : '';
      } else {
        stepStatus = item.error !== undefined && item.error.length > 0 ? 'fail' : 'not_supported';
        stepDetail = item.error !== undefined && item.error.length > 0 ? '未获取报告' : '未执行';
      }
    }

    rows.push({
      id: `single-step:${sourceId}:${level}`,
      kind: 'step',
      sourceId,
      title: sourceCheckStepTitle(level, params.mode),
      subtitle: level,
      detail: stepDetail,
      status: stepStatus,
      durationText: stepDuration,
      category: '',
      enabled: item.source.enabled,
      expanded: false,
      active: stepStatus === 'running',
      done,
      isFirst: false,
      isLast: false,
      logCount: 0,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });
  }

  appendErrorAndLogRows(rows, env, 'single', item, category, passed, done, true);

  if (done) {
    rows.push({
      id: `single-actions:${sourceId}`,
      kind: 'actions',
      sourceId,
      title: item.source.name,
      subtitle: '',
      detail: '',
      status: category,
      durationText: '',
      category: '',
      enabled: item.source.enabled,
      expanded: true,
      active: item.active,
      done: true,
      isFirst: false,
      isLast: true,
      logCount: logs.length,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: env.actionBlocked,
      actionBusy: env.actionBusy,
    });
  } else if (rows.length > 0) {
    const last = rows[rows.length - 1];
    rows[rows.length - 1] = {
      id: last.id,
      kind: last.kind,
      sourceId: last.sourceId,
      title: last.title,
      subtitle: last.subtitle,
      detail: last.detail,
      status: last.status,
      durationText: last.durationText,
      category: last.category,
      enabled: last.enabled,
      expanded: last.expanded,
      active: last.active,
      done: last.done,
      isFirst: last.isFirst,
      isLast: true,
      logCount: last.logCount,
      scheme: last.scheme,
      reduceMotion: last.reduceMotion,
      batchMode: last.batchMode,
      actionBlocked: last.actionBlocked,
      actionBusy: last.actionBusy,
    };
  }

  return rows;
}

export function buildSourceCheckSheetRows(params: SourceCheckSheetBuildParams): SourceCheckSheetRow[] {
  if (!params.batch) {
    return buildSingleSourceRows(params);
  }
  const env = rowEnvFromParams(params);
  const retestingSet = params.retestingIds !== undefined && params.retestingIds.length > 0
    ? new Set(params.retestingIds) : undefined;
  const visible: SourceCheckItemState[] = [];
  for (const item of params.items) {
    const category = classifySourceCheckItem(item);
    if (params.filter === 'all') {
      visible.push(item);
    } else if (params.filter === 'pass') {
      if (category === 'passed') visible.push(item);
    } else if (
      (category !== 'pending' &&
        category !== 'passed' &&
        category !== 'notSupported' &&
        category !== 'incomplete') ||
      (category === 'pending' && (item.active || (retestingSet !== undefined && retestingSet.has(item.source.sourceId))))
    ) {
      visible.push(item);
    }
  }

  const rows: SourceCheckSheetRow[] = [];
  for (let index = 0; index < visible.length; index += 1) {
    const item = visible[index];
    const sourceId = item.source.sourceId;
    const category = classifySourceCheckItem(item);
    const done = category !== 'pending';
    const passed = category === 'passed';
    const expanded = done && params.expandedId === sourceId;
    const logs = item.outcome?.logs ?? [];
    const host = displaySourceHost(item.source.baseUrl, sourceId);
    const durationText = done && item.outcome !== undefined
      ? formatSourceCheckDuration(sourceCheckTotalDurationMs(item.outcome))
      : '';

    rows.push({
      id: `batch-summary:${sourceId}`,
      kind: 'summary',
      sourceId,
      title: item.source.name,
      subtitle: durationText.length > 0 ? `${host} · ${durationText}` : host,
      detail: item.active ? '检测中' : !done ? '待检' : passed ? '通过' : sourceCheckFailureCategoryLabel(category),
      status: item.active ? 'running' : !done ? 'pending' : passed ? 'pass' : category,
      durationText,
      category: item.source.category,
      enabled: item.source.enabled,
      expanded,
      active: item.active,
      done,
      isFirst: index === 0,
      isLast: index === visible.length - 1 && !expanded,
      logCount: logs.length,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });

    if (!expanded) continue;

    const steps = (item.outcome?.report?.steps ?? []).filter((step: SourceCheckReportStep): boolean =>
      step.requested || step.executed);
    for (const step of steps) {
      rows.push({
        id: `batch-step:${sourceId}:${step.level}`,
        kind: 'step',
        sourceId,
        title: sourceCheckStepTitle(step.level, params.mode),
        subtitle: step.level,
        detail: sourceCheckStepDetail(step),
        status: step.status,
        durationText: step.executed ? formatSourceCheckDuration(step.durationMs) : '',
        category: '',
        enabled: item.source.enabled,
        expanded: false,
        active: false,
        done: true,
        isFirst: false,
        isLast: false,
        logCount: 0,
        scheme: env.scheme,
        reduceMotion: env.reduceMotion,
        batchMode: env.batchMode,
        actionBlocked: false,
        actionBusy: false,
      });
    }

    if (logs.length > 0) {
      const logsOpen = params.logsExpandedId === sourceId;
      rows.push({
        id: `batch-log-toggle:${sourceId}`,
        kind: 'log-toggle',
        sourceId,
        title: logsOpen ? '收起日志' : `展开日志 (${logs.length})`,
        subtitle: '',
        detail: '',
        status: '',
        durationText: '',
        category: '',
        enabled: item.source.enabled,
        expanded: logsOpen,
        active: false,
        done: true,
        isFirst: false,
        isLast: false,
        logCount: logs.length,
        scheme: env.scheme,
        reduceMotion: env.reduceMotion,
        batchMode: env.batchMode,
        actionBlocked: false,
        actionBusy: false,
      });
    }
    appendErrorAndLogRows(rows, env, 'batch', item, category, passed, true, params.logsExpandedId === sourceId);

    rows.push({
      id: `batch-actions:${sourceId}`,
      kind: 'actions',
      sourceId,
      title: item.source.name,
      subtitle: '',
      detail: '',
      status: category,
      durationText: '',
      category: '',
      enabled: item.source.enabled,
      expanded: true,
      active: false,
      done: true,
      isFirst: false,
      isLast: index === visible.length - 1,
      logCount: logs.length,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: env.actionBlocked,
      actionBusy: env.actionBusy,
    });
  }

  return rows;
}

export function sourceCheckSheetRowKey(row: SourceCheckSheetRow): string {
  return row.id;
}

export function sourceCheckSheetRowChanged(old: SourceCheckSheetRow, next: SourceCheckSheetRow): boolean {
  return old.kind !== next.kind ||
    old.title !== next.title ||
    old.subtitle !== next.subtitle ||
    old.detail !== next.detail ||
    old.status !== next.status ||
    old.durationText !== next.durationText ||
    old.category !== next.category ||
    old.enabled !== next.enabled ||
    old.expanded !== next.expanded ||
    old.active !== next.active ||
    old.done !== next.done ||
    old.isFirst !== next.isFirst ||
    old.isLast !== next.isLast ||
    old.logCount !== next.logCount ||
    old.scheme !== next.scheme ||
    old.reduceMotion !== next.reduceMotion ||
    old.batchMode !== next.batchMode ||
    old.actionBlocked !== next.actionBlocked ||
    old.actionBusy !== next.actionBusy;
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

export interface SourceCheckFooterInput {
  readonly running: boolean;
  readonly rechecking: boolean;
  readonly toggling: boolean;
  readonly busy: boolean;
  readonly batchMode: boolean;
  readonly total: number;
  readonly done: number;
  readonly recheckCount: number;
}

export interface SourceCheckFooterState {
  readonly phase: 'idle' | 'running' | 'done';
  readonly primaryLabel: string;
  readonly primaryIcon: 'play' | 'stop' | 'refresh';
  readonly primaryTone: 'primary' | 'danger';
  readonly primaryEnabled: boolean;
  readonly secondaryLabel: string;
  readonly secondaryEnabled: boolean;
}

export function resolveSourceCheckFooterState(input: SourceCheckFooterInput): SourceCheckFooterState {
  const activeRun = input.running || input.rechecking;
  const anyBusy = activeRun || input.toggling || input.busy;
  if (activeRun) {
    return {
      phase: 'running',
      primaryLabel: '停止检测',
      primaryIcon: 'stop',
      primaryTone: 'danger',
      primaryEnabled: !input.toggling,
      secondaryLabel: '',
      secondaryEnabled: false,
    };
  }
  if (input.done === 0) {
    return {
      phase: 'idle',
      primaryLabel: '开始检测',
      primaryIcon: 'play',
      primaryTone: 'primary',
      primaryEnabled: !anyBusy && input.total > 0,
      secondaryLabel: '',
      secondaryEnabled: false,
    };
  }
  const showRecheck = input.batchMode && input.recheckCount > 0;
  return {
    phase: 'done',
    primaryLabel: '重新检测',
    primaryIcon: 'refresh',
    primaryTone: 'primary',
    primaryEnabled: !anyBusy && input.total > 0,
    secondaryLabel: showRecheck ? `重测失败 (${input.recheckCount})` : '',
    secondaryEnabled: showRecheck && !anyBusy,
  };
}

export type SourceCheckMode = 'search' | 'explore';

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

export interface SourceCheckProjectionOptions {
  readonly scheme?: string;
  readonly reduceMotion?: boolean;
  readonly actionBlocked?: boolean;
  readonly toggling?: boolean;
  readonly busy?: boolean;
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
      listener(snap);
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

  open(checkIds: readonly string[], sources: readonly BookSource[]): SourceCheckSessionSnapshot {
    if (this.retired) return this.snapshot();
    const normalizedIds = normalizeTargetIds(checkIds);
    if (normalizedIds.length === 0) {
      return this.snapshot();
    }
    const nextKey = JSON.stringify(normalizedIds);
    const sourceList = sources.slice();
    if (nextKey === this.sessionKey) {
      const reconciled = this.reconcileItemsForSameSession(sourceList);
      this.items = reconciled.items;
      const presentIds = new Set<string>(this.items.map((item: SourceCheckItemState): string => item.source.sourceId));
      this.retestIds = this.retestIds.filter((id: string): boolean => presentIds.has(id));
      this.pruneExpandedForMissingItems();
      const isBusy = this.running || this.recheckingId.length > 0;
      if (!isBusy && reconciled.resetOrRestored) {
        this.runError = '';
        if (this.items.every((item: SourceCheckItemState): boolean =>
          item.outcome === undefined && item.error === undefined && !item.active)) {
          this.lastRunDisposition = 'idle';
          this.lastStopReason = undefined;
        }
      }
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
      if (projection !== undefined) {
        this.viewProjection = projection;
      }
      if (listener !== undefined) {
        this.listeners.add(listener);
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
    }
    this.presentationAttached = false;
    this.viewProjection = undefined;
    return this.snapshot();
  }

  updateSources(sources: readonly BookSource[]): SourceCheckSessionSnapshot {
    if (this.retired || this.items.length === 0) return this.snapshot();
    this.items = mergeCheckItemsWithSources(this.items, sources.slice());
    const presentIds = new Set<string>(this.items.map((item: SourceCheckItemState): string => item.source.sourceId));
    this.retestIds = this.retestIds.filter((id: string): boolean => presentIds.has(id));
    this.pruneExpandedForMissingItems();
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
      const nextDepth = clampDepthIndex(patch.depthIndex);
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

  private buildRows(projection?: SourceCheckProjectionOptions): SourceCheckSheetRow[] {
    const levels = sourceCheckLevelsForDepth(this.depthIndex);
    const retestingIds = this.recheckingId.length > 0 ? this.retestIds.concat(this.recheckingId) : this.retestIds;
    const toggling = projection?.toggling === true;
    const busy = projection?.busy === true;
    return buildSourceCheckSheetRows({
      batch: this.isBatchMode(),
      items: this.items.slice(),
      mode: this.mode,
      requestedLevels: levels,
      filter: this.filter,
      expandedId: this.expandedId,
      logsExpandedId: this.logsExpandedId,
      currentStage: this.currentStage,
      retestingIds,
      scheme: projection?.scheme ?? 'day',
      reduceMotion: projection?.reduceMotion === true,
      actionBlocked: projection?.actionBlocked === true,
      actionBusy: this.running || this.recheckingId.length > 0 || toggling || busy,
    });
  }

  private footerState(projection?: SourceCheckProjectionOptions, summaryOverride?: SourceCheckSummary): SourceCheckFooterState {
    const summary = summaryOverride ?? summarizeSourceCheckItems(this.items);
    return resolveSourceCheckFooterState({
      running: this.running,
      rechecking: this.recheckingId.length > 0,
      toggling: projection?.toggling === true,
      busy: projection?.busy === true,
      batchMode: this.isBatchMode(),
      total: summary.total,
      done: summary.done,
      recheckCount: summary.recheckIds.length,
    });
  }

  snapshot(projection?: SourceCheckProjectionOptions): SourceCheckSessionSnapshot {
    const itemsCopy = this.items.slice();
    const summary = summarizeSourceCheckItems(itemsCopy);
    return {
      sessionKey: this.sessionKey,
      targetIds: this.targetIds.slice(),
      batchMode: this.isBatchMode(),
      items: itemsCopy,
      summary,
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
      rows: this.buildRows(projection),
      footerState: this.footerState(projection, summary),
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
    this.lastRunDisposition = 'stopped';
    this.lastStopReason = reason;
    this.emit();
    this.listeners.clear();
    return this.snapshot();
  }

  shutdown(): SourceCheckSessionSnapshot {
    return this.retire('shutdown');
  }
}
