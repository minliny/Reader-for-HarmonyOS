import type {
  BookSource,
  SourceCheckOutcome,
  SourceCheckReportStep,
  SourceDebugLog,
} from '../../../common/SourceContracts';
import {
  ReaderRectVp,
  readerInteractiveSafeInsets,
  type ReaderWindowMetricsSnapshot,
} from '../../../ui/foundation/ReaderWindowMetrics';
import { readerKeyboardViewport } from '../../../ui/layout/ReaderKeyboardGeometry';
import { readerBottomSheetViewport } from '../../../ui/layout/ReaderOverlayGeometry';

export interface SourceCheckSheetChrome {
  readonly keyboardActive: boolean;
  readonly maxSurfaceHeight: number;
  readonly fillSurfaceHeight: boolean;
  readonly pinFooter: boolean;
  readonly scrollableConfig: boolean;
}

const SOURCE_CHECK_MIN_EDITING_HEIGHT_VP = 260;

/** Computes sheet height and footer pinning from the un-shrunk window host so
 * keyboard avoidance never double-deducts known IME geometry on landscape or
 * large-font layouts. */
export function resolveSourceCheckSheetChrome(
  metrics: ReaderWindowMetricsSnapshot,
  fontScale: number,
  configOpen: boolean,
): SourceCheckSheetChrome {
  const windowWidth = Number.isFinite(metrics.windowRect.width) && metrics.windowRect.width > 0
    ? metrics.windowRect.width : 390;
  const windowHeight = Number.isFinite(metrics.windowRect.height) && metrics.windowRect.height > 0
    ? metrics.windowRect.height : 780;
  const safe = readerInteractiveSafeInsets(metrics);
  const left = Math.max(0, Math.min(windowWidth, Number.isFinite(safe.left) ? safe.left : 0));
  const right = Math.max(left, Math.min(windowWidth, windowWidth - (Number.isFinite(safe.right) ? safe.right : 0)));
  const fullHost = new ReaderRectVp(left, 0, Math.max(0, right - left), windowHeight);
  const keyboard = readerKeyboardViewport(metrics, fullHost);
  const keyboardActive = keyboard.occluded || (!keyboard.known && metrics.keyboardInsets.bottom > 0);
  const bottomViewport = readerBottomSheetViewport(metrics);
  const availableHeight = bottomViewport.viewport.height > 0 ? bottomViewport.viewport.height : windowHeight;
  const baseCap = Math.round(windowHeight * 0.84);
  const maxSurfaceHeight = Math.max(0, keyboardActive ? Math.floor(availableHeight) : Math.min(baseCap, Math.floor(availableHeight)));
  const compactLane = availableHeight < SOURCE_CHECK_MIN_EDITING_HEIGHT_VP || (fontScale >= 1.6 && availableHeight < 420);
  const unpinFooter = keyboardActive && (configOpen || compactLane);
  const fillSurfaceHeight = !keyboardActive && !compactLane;
  return {
    keyboardActive,
    maxSurfaceHeight,
    fillSurfaceHeight,
    pinFooter: !unpinFooter,
    scrollableConfig: !fillSurfaceHeight || (configOpen && fontScale >= 1.6),
  };
}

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

export type SourceCheckMode = 'search' | 'explore';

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
  readonly items: readonly SourceCheckItemState[];
  readonly mode: SourceCheckMode;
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

export interface SourceCheckEmptyState {
  readonly title: string;
  readonly message: string;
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

export interface SourceCheckProjectionOptions {
  readonly scheme?: string;
  readonly reduceMotion?: boolean;
  readonly actionBlocked?: boolean;
  readonly toggling?: boolean;
  readonly busy?: boolean;
}

/** Immutable session facts consumed by the single stateless sheet projection. */
export interface SourceCheckSheetProjectionInput {
  readonly batchMode: boolean;
  readonly items: readonly SourceCheckItemState[];
  readonly mode: SourceCheckMode;
  readonly depthIndex: number;
  readonly filter: SourceCheckFilter;
  readonly expandedId: string;
  readonly logsExpandedId: string;
  readonly currentStage: string;
  readonly running: boolean;
  readonly recheckingId: string;
  readonly retestIds: readonly string[];
  readonly projection?: SourceCheckProjectionOptions;
}

export interface SourceCheckSheetProjection {
  readonly summary: SourceCheckSummary;
  readonly rows: SourceCheckSheetRow[];
  readonly footerState: SourceCheckFooterState;
}

export function resolveSourceCheckKeyword(raw: string): string {
  const trimmed = raw.trim();
  return trimmed === '默认' ? '' : trimmed;
}

export function clampSourceCheckDepthIndex(depthIndex: number): number {
  const normalized = Number.isFinite(depthIndex) ? Math.trunc(depthIndex) : 1;
  return Math.max(0, Math.min(SOURCE_CHECK_DEPTH_LEVELS.length - 1, normalized));
}

export function sourceCheckLevelsForDepth(depthIndex: number): string[] {
  return SOURCE_CHECK_DEPTH_LEVELS[clampSourceCheckDepthIndex(depthIndex)].slice();
}

export function sourceCheckConfigSummary(mode: SourceCheckMode, depthIndex: number, keyword: string): string {
  const modeLabel = mode === 'explore' ? '发现' : '搜索';
  const clamped = Math.min(SOURCE_CHECK_DEPTH_SHORT.length - 1, clampSourceCheckDepthIndex(depthIndex));
  const depthLabel = SOURCE_CHECK_DEPTH_SHORT[clamped];
  if (mode === 'explore') {
    return `${modeLabel} · ${depthLabel}`;
  }
  const kw = resolveSourceCheckKeyword(keyword);
  return `${modeLabel} · ${depthLabel} · ${kw.length > 0 ? kw : '默认关键词'}`;
}

export function sourceCheckStepTitle(level: string, mode: SourceCheckMode): string {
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

function sourceCheckReasonHumanLabel(reason: string): string {
  const normalized = reason.trim().toLowerCase();
  if (normalized === 'missing_rule') return '缺少对应规则';
  if (normalized === 'rule_syntax') return '规则语法有误';
  if (normalized === 'network') return '网络请求失败';
  if (normalized === 'timeout') return '请求超时';
  if (normalized === 'host_http') return '网络响应异常';
  if (normalized === 'login' || normalized === 'auth' || normalized === 'login_required' || normalized === 'cookie_auth') {
    return '需要登录或验证';
  }
  if (normalized === 'storage') return '本地存储异常';
  if (normalized === 'request') return '请求参数构建失败';
  if (normalized === 'no_results' || normalized === 'no_match') return '未返回匹配书籍';
  if (normalized === 'source_version_changed') return '检测期间规则已变更';
  if (normalized === 'parse_unknown') return '页面解析未识别';
  if (normalized === 'cancelled') return '已取消';
  if (normalized === 'not_supported') return '当前能力暂不支持校验';
  return '';
}

function sourceCheckStatusHumanLabel(status: string): string {
  switch (status) {
    case 'pass': return '通过';
    case 'fail': return '失败';
    case 'running': return '检测中';
    case 'pending': return '等待检测';
    case 'blocked': return '被前置步骤阻断';
    case 'cancelled': return '已取消';
    case 'not_supported': return '暂不支持自动校验';
    default: return '未完成';
  }
}

export function sourceCheckCategoryGuidance(
  category: SourceCheckFailureCategory,
  mode: SourceCheckMode = 'search',
): { readonly reason: string; readonly suggestion: string } {
  switch (category) {
    case 'network':
      return { reason: '连接目标站点超时或被拒绝', suggestion: '建议：检查网络或代理设置后重测此源' };
    case 'auth':
      return { reason: '目标站点需要登录或验证信息', suggestion: '建议：在书源详情完成登录后再重测' };
    case 'storage':
      return { reason: '读取或保存检测状态失败', suggestion: '建议：确认存储空间充足后重试' };
    case 'request':
      return { reason: '无法按当前规则拼装有效请求', suggestion: '建议：检查书源地址或参数规则，必要时更新书源' };
    case 'noResults':
      return {
        reason: mode === 'explore' ? '当前分类下暂未返回书籍' : '当前测试关键词没有搜到书籍',
        suggestion: mode === 'explore' ? '建议：稍后重测或改用搜索模式检测' : '建议：点击「筛选」更换关键词（如“我的”“斗破”）后再测',
      };
    case 'rule':
      return { reason: '规则缺少必要字段或语法存在问题', suggestion: '建议：禁用此书源，或等待更新后再启用' };
    case 'notSupported':
      return { reason: '当前校验模式暂不支持此书源类型', suggestion: '说明：不计入失败，可手动打开对应页面确认' };
    case 'incomplete':
      return { reason: '检测被中断，或期间书源规则已更新', suggestion: '建议：重新检测以获取完整结果' };
    default:
      return { reason: '未通过校验，可能为站点改版或临时异常', suggestion: '建议：可展开技术细节排查，或稍后重测此源' };
  }
}

export function sanitizeSourceCheckDisplayReason(
  raw: string,
  category: SourceCheckFailureCategory,
  mode: SourceCheckMode = 'search',
): string {
  const guidance = sourceCheckCategoryGuidance(category, mode);
  let cleaned = raw.trim();
  if (cleaned.length === 0) return guidance.reason;
  cleaned = cleaned.replace(/\[core\]\s*/gi, '');
  cleaned = cleaned.replace(/(?:^L[1-5]\s*[:：\-·]\s*|\bL[1-5]\s*[:：]\s*)/gi, '');
  cleaned = cleaned.replace(/\b(missing_rule|rule_syntax|login_required|cookie_auth|no_results|no_match|source_version_changed|parse_unknown|not_supported|HOST_HTTP|timeout|network|request|storage|auth|cancelled)\b\s*[:：\-·]?\s*/gi, '');
  cleaned = cleaned.replace(/^[:：\-·\s]+|[:：\-·\s]+$/g, '').trim();
  // If the remaining text is mostly ASCII/code diagnostics, lead with the plain Chinese explanation.
  const hasCjk = /[\u4e00-\u9fff]/.test(cleaned);
  if (!hasCjk) return guidance.reason;
  return cleaned;
}

export function sourceCheckStepDetail(step: SourceCheckReportStep): string {
  const statusLabel = sourceCheckStatusHumanLabel(step.status);
  if (step.status === 'not_supported' || step.reason === undefined || step.reason.trim().length === 0) {
    return statusLabel;
  }
  const humanReason = sourceCheckReasonHumanLabel(step.reason);
  if (humanReason.length > 0) {
    return `${statusLabel} · ${humanReason}`;
  }
  return statusLabel;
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

export function summarizeSourceCheckItems(items: readonly SourceCheckItemState[]): SourceCheckSummary {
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
  mode: SourceCheckMode,
  includeLogs: boolean,
  includeToggle: boolean,
): void {
  const sourceId = item.source.sourceId;
  const rawError = item.error !== undefined && item.error.trim().length > 0 ? item.error.trim() : '';
  const rawFailure = done && !passed && item.outcome?.failureReason !== undefined && item.outcome.failureReason.trim().length > 0
    ? item.outcome.failureReason.trim()
    : '';
  const rawDiagnostic = rawError.length > 0 ? rawError : rawFailure;
  const logs = item.outcome?.logs ?? [];
  const techDetailCount = logs.length + (rawDiagnostic.length > 0 ? 1 : 0);

  if (rawError.length > 0 || (done && !passed)) {
    const guidance = sourceCheckCategoryGuidance(category, mode);
    const displayDetail = sanitizeSourceCheckDisplayReason(rawDiagnostic, category, mode);
    rows.push({
      id: `${prefix}-error:${sourceId}`,
      kind: 'error',
      sourceId,
      title: rawError.length > 0 ? '执行异常' : sourceCheckFailureCategoryLabel(category),
      subtitle: guidance.suggestion,
      detail: displayDetail,
      status: rawError.length > 0 ? 'fail' : category,
      durationText: '',
      category: '',
      enabled: item.source.enabled,
      expanded: false,
      active: false,
      done,
      isFirst: false,
      isLast: false,
      logCount: techDetailCount,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });
  }

  if (includeToggle && techDetailCount > 0) {
    rows.push({
      id: `${prefix}-log-toggle:${sourceId}`,
      kind: 'log-toggle',
      sourceId,
      title: includeLogs ? '收起技术细节' : `展开技术细节 (${techDetailCount})`,
      subtitle: '',
      detail: '',
      status: '',
      durationText: '',
      category: '',
      enabled: item.source.enabled,
      expanded: includeLogs,
      active: false,
      done,
      isFirst: false,
      isLast: false,
      logCount: techDetailCount,
      scheme: env.scheme,
      reduceMotion: env.reduceMotion,
      batchMode: env.batchMode,
      actionBlocked: false,
      actionBusy: false,
    });
  }

  if (!includeLogs) return;
  if (rawDiagnostic.length > 0) {
    rows.push({
      id: `${prefix}-log:${sourceId}:raw`,
      kind: 'log',
      sourceId,
      title: `原始信息：${rawDiagnostic}`,
      subtitle: '',
      detail: '',
      status: category !== 'notSupported' && category !== 'incomplete' ? 'fail' : '',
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

  appendErrorAndLogRows(rows, env, 'single', item, category, passed, done, params.mode,
    params.logsExpandedId === sourceId, true);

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

interface VisibleSourceCheckItem {
  readonly item: SourceCheckItemState;
  readonly category: SourceCheckFailureCategory;
}

export function buildSourceCheckSheetRows(params: SourceCheckSheetBuildParams): SourceCheckSheetRow[] {
  if (!params.batch) {
    return buildSingleSourceRows(params);
  }
  const env = rowEnvFromParams(params);
  const retestingSet = params.retestingIds !== undefined && params.retestingIds.length > 0
    ? new Set(params.retestingIds) : undefined;
  const visible: VisibleSourceCheckItem[] = [];
  for (const item of params.items) {
    const category = classifySourceCheckItem(item);
    if (params.filter === 'all') {
      visible.push({ item, category });
    } else if (params.filter === 'pass') {
      if (category === 'passed') visible.push({ item, category });
    } else if (
      (category !== 'pending' &&
        category !== 'passed' &&
        category !== 'notSupported' &&
        category !== 'incomplete') ||
      (category === 'pending' && (item.active || (retestingSet !== undefined && retestingSet.has(item.source.sourceId))))
    ) {
      visible.push({ item, category });
    }
  }

  const rows: SourceCheckSheetRow[] = [];
  for (let index = 0; index < visible.length; index += 1) {
    const item = visible[index].item;
    const category = visible[index].category;
    const sourceId = item.source.sourceId;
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

    appendErrorAndLogRows(rows, env, 'batch', item, category, passed, true, params.mode,
      params.logsExpandedId === sourceId, true);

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

export function sourceCheckFailureBreakdownText(summary: SourceCheckSummary): string {
  const parts: string[] = [];
  if (summary.rule > 0) parts.push(`规则失效 ${summary.rule}`);
  if (summary.network > 0) parts.push(`网络异常 ${summary.network}`);
  if (summary.auth > 0) parts.push(`需要登录 ${summary.auth}`);
  if (summary.storage > 0) parts.push(`存储异常 ${summary.storage}`);
  if (summary.request > 0) parts.push(`请求构建失败 ${summary.request}`);
  if (summary.noResults > 0) parts.push(`无搜索结果 ${summary.noResults}`);
  if (summary.other > 0) parts.push(`其他失败 ${summary.other}`);
  return parts.join(' · ');
}

/**
 * Single one-way projection from immutable session facts to sheet presentation.
 * The session never recomputes summary, rows, or footer through separate paths.
 */
export function projectSourceCheckSheet(input: SourceCheckSheetProjectionInput): SourceCheckSheetProjection {
  const summary = summarizeSourceCheckItems(input.items);
  const retestingIds = input.recheckingId.length > 0
    ? input.retestIds.concat(input.recheckingId)
    : input.retestIds.slice();
  const rows = buildSourceCheckSheetRows({
    batch: input.batchMode,
    items: input.items,
    mode: input.mode,
    requestedLevels: sourceCheckLevelsForDepth(input.depthIndex),
    filter: input.filter,
    expandedId: input.expandedId,
    logsExpandedId: input.logsExpandedId,
    currentStage: input.currentStage,
    retestingIds,
    scheme: input.projection?.scheme ?? 'day',
    reduceMotion: input.projection?.reduceMotion === true,
    actionBlocked: input.projection?.actionBlocked === true,
    actionBusy: input.running || input.recheckingId.length > 0 ||
      input.projection?.toggling === true || input.projection?.busy === true,
  });
  const footerState = resolveSourceCheckFooterState({
    running: input.running,
    rechecking: input.recheckingId.length > 0,
    toggling: input.projection?.toggling === true,
    busy: input.projection?.busy === true,
    batchMode: input.batchMode,
    total: summary.total,
    done: summary.done,
    recheckCount: summary.recheckIds.length,
  });
  return { summary, rows, footerState };
}
