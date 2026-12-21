import type { ShelfBook } from '../../../app/ReaderCoreGatewayTypes';
import type { SourceSwitchCommitParams, SourceSwitchCommittedOutcome, SourceSwitchNewTocEntry,
  SourceSwitchRollbackResult } from '../../../common/SourceSwitchContracts';
import type { JsonObject } from '@reader/core-harmony';
import type { SourceHttpDiagnosticRecord } from '../../../platform/network/HttpExecuteHost';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { httpUrlHostname, isPrivateNetworkTarget } from '../../../platform/network/HttpTransportPolicy';
import { sourceCheckStepInvalidated } from './SourceCheckSession';
import { classifyReaderSource } from '../../../common/ReaderSourceCategory';
import type { SourceLoginField, SourceLoginInspection, SourceLoginSubmission } from '../../../common/SourceLoginSession';
import type {
  BookSource,
  SourceCapabilityCheck,
  SourceCheckExecutionOptions,
  SourceCheckHistoryEntry,
  SourceCheckOutcome,
  SourceCheckReport,
  SourceCheckReportStatus,
  SourceCheckReportStep,
  SourceDebugLog,
  SourceDebugOutcome,
  SourceExportResult,
  SourceGroupAction,
  SourceGroupCatalogData,
  SourceGroupMembership,
  SourceGroupMutateData,
  SourceGroupMutateParams,
  SourceGroupRecord,
  SourceGroupedImportOutcome,
  SourceGroupedImportPlan,
  SourceGroupedImportRow,
  SourceImportFailure,
  SourceGroupedImportPreview,
  SourceImportCandidate,
  SourceSubscriptionDocument,
  SourceSubscriptionItem,
  SourceUpdateBatchItem,
  SourceUpdateBatchResult,
} from '../../../common/SourceContracts';

export const MAX_SOURCE_UPDATE_BATCH_ITEMS: number = 5000;

export function encodeSourceUpdateBatchParams(updates: readonly SourceUpdateBatchItem[]): JsonObject {
  if (updates.length === 0 || updates.length > MAX_SOURCE_UPDATE_BATCH_ITEMS) {
    throw new Error(`source.update.batch requires 1..=${MAX_SOURCE_UPDATE_BATCH_ITEMS} updates`);
  }
  const seen = new Set<string>();
  const encoded: JsonObject[] = [];
  for (const item of updates) {
    if (typeof item.sourceId !== 'string' || item.sourceId.trim().length === 0) {
      throw new Error('source.update.batch requires non-blank sourceId');
    }
    if (seen.has(item.sourceId)) {
      throw new Error('source.update.batch contains duplicate sourceId');
    }
    if (typeof item.enabled !== 'boolean') {
      throw new Error('source.update.batch requires an enabled flag');
    }
    seen.add(item.sourceId);
    const row: JsonObject = { sourceId: item.sourceId, enabled: item.enabled };
    if (typeof item.expectedSourceVersion === 'string' && item.expectedSourceVersion.trim().length > 0) {
      row['expectedSourceVersion'] = item.expectedSourceVersion.trim();
    }
    encoded.push(row);
  }
  return { updates: encoded };
}

export function decodeSourceUpdateBatch(params: JsonObject, data: JsonObject): SourceUpdateBatchResult {
  const requested = params['updates'];
  const updated = data['updated'];
  const changed = data['changed'];
  const sources = data['sources'];
  if (!Array.isArray(requested) || requested.length === 0 ||
    !isNonNegativeCount(updated) || !isNonNegativeCount(changed) ||
    !Array.isArray(sources) || updated !== requested.length ||
    (changed as number) > (updated as number) || sources.length !== requested.length) {
    throw new Error('source.update.batch returned invalid data');
  }
  const updatedVersions: Record<string, string> = {};
  for (let i = 0; i < requested.length; i += 1) {
    const req = requireObject(requested[i], 'source.update.batch request item');
    const entry = requireObject(sources[i], 'source.update.batch source entry');
    const sourceId = optionalString(entry, 'sourceId');
    const name = optionalString(entry, 'name');
    const baseUrl = optionalString(entry, 'baseUrl');
    if (sourceId === undefined || sourceId !== req['sourceId'] ||
      entry['enabled'] !== req['enabled'] ||
      name === undefined || baseUrl === undefined ||
      typeof entry['enabledExplore'] !== 'boolean') {
      throw new Error('source.update.batch returned invalid or mismatched source entry');
    }
    const version = optionalString(entry, 'sourceVersion');
    if (version !== undefined && version.trim().length > 0) {
      updatedVersions[sourceId] = version.trim();
    }
  }
  return {
    updated: updated as number,
    changed: changed as number,
    updatedVersions,
  };
}

export const PUBLIC_OFFLINE_DETECT_SOURCE_URL: string = 'https://offline-detect.reader-phase1.invalid/';
const PUBLIC_OFFLINE_DETECT_SOURCE_NAME: string = 'Reader Phase 1 Offline Detect';
const PUBLIC_OFFLINE_DETECT_GROUP: string = 'Phase1 Offline Detect';
export const OFFLINE_DETECT_CORE_REASON: string =
  'L2: cannot build search request: cannot auto-build searchRequest: source.searchUrl is empty';

export function sourceVerificationOfflineDetectFixture(source: BookSource, raw: JsonObject): boolean {
  return source.sourceId === PUBLIC_OFFLINE_DETECT_SOURCE_URL && source.baseUrl === PUBLIC_OFFLINE_DETECT_SOURCE_URL &&
    source.name === PUBLIC_OFFLINE_DETECT_SOURCE_NAME && source.group === PUBLIC_OFFLINE_DETECT_GROUP &&
    !source.enabled && !source.enabledExplore && (source.sourceVersion?.length ?? 0) > 0 &&
    raw['bookSourceUrl'] === PUBLIC_OFFLINE_DETECT_SOURCE_URL && raw['bookSourceName'] === PUBLIC_OFFLINE_DETECT_SOURCE_NAME &&
    raw['bookSourceGroup'] === PUBLIC_OFFLINE_DETECT_GROUP && raw['bookSourceType'] === 0 &&
    raw['enabled'] === false && raw['enabledExplore'] === false && Object.keys(raw).length === 6;
}

export function requireKeys(value: JsonObject, allowed: string[], label: string): void {
  if (Object.keys(value).some((key: string): boolean => !allowed.includes(key))) {
    throw new Error(`${label} contains unknown fields`);
  }
}

export function optionalString(value: JsonObject, key: string): string | undefined {
  const candidate = value[key];
  if (candidate === undefined || candidate === null) {
    return undefined;
  }
  if (typeof candidate !== 'string') {
    throw new Error(`source protocol returned invalid ${key}`);
  }
  return candidate;
}

function normalizedLoginUrl(value: JsonObject, key: string): string | undefined {
  const candidate = optionalString(value, key);
  if (candidate === undefined) {
    return undefined;
  }
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function requireObject(value: unknown, label: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as JsonObject;
}

export function isNonNegativeCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function readSourceIds(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label}结构无效`);
  const ids = new Set<string>();
  for (const id of value) {
    if (typeof id !== 'string' || id.trim().length === 0 || ids.has(id)) throw new Error(`${label}身份无效`);
    ids.add(id);
  }
  return Array.from(ids);
}

export function decodeSourceLoginInspection(rawData: unknown, expectedSourceId: string): SourceLoginInspection {
  const data = requireObject(rawData, 'source.login.inspect');
  const returnedSourceId = optionalString(data, 'sourceId');
  const mode = optionalString(data, 'mode');
  const rawFields = data['fields'];
  if (returnedSourceId !== expectedSourceId || mode === undefined || !['form', 'webview', 'none'].includes(mode) ||
    !Array.isArray(rawFields)) {
    throw new Error('source.login.inspect returned an invalid result');
  }
  const fields: SourceLoginField[] = rawFields.map((raw: unknown): SourceLoginField => {
    const field = requireObject(raw, 'source.login.inspect field');
    const name = optionalString(field, 'name');
    const type = optionalString(field, 'type');
    if (name === undefined || name.trim().length === 0 || type === undefined || type.trim().length === 0) {
      throw new Error('source.login.inspect returned an invalid field');
    }
    const options = field['options'];
    if (options !== undefined && (!Array.isArray(options) || options.some((option: unknown): boolean => typeof option !== 'string'))) {
      throw new Error('source.login.inspect returned invalid field options');
    }
    const rawCountdown = field['countdown'];
    let countdown: number | undefined = undefined;
    if (rawCountdown !== undefined) {
      if (typeof rawCountdown !== 'number' || !Number.isSafeInteger(rawCountdown) || rawCountdown < 0) {
        throw new Error('source.login.inspect returned invalid field countdown');
      }
      countdown = rawCountdown as number;
    }
    return {
      name,
      type,
      label: optionalString(field, 'label'),
      action: optionalString(field, 'action'),
      default: optionalString(field, 'default'),
      hint: optionalString(field, 'hint'),
      options: options as string[] | undefined,
      countdown,
    };
  });
  return {
    sourceId: returnedSourceId,
    mode: mode as SourceLoginInspection['mode'],
    fields,
    loginUrl: normalizedLoginUrl(data, 'loginUrl'),
  };
}

function readOptionalSubmissionObject(data: JsonObject, key: string): JsonObject | undefined {
  const value = data[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`source.login.submit returned invalid ${key}`);
  return value as JsonObject;
}

export function decodeSourceLoginSubmission(rawData: unknown, expectedSourceId: string): SourceLoginSubmission {
  const data = requireObject(rawData, 'source.login.submit');
  const returnedSourceId = optionalString(data, 'sourceId');
  const mode = optionalString(data, 'mode');
  if (returnedSourceId !== expectedSourceId || mode === undefined || !['form', 'webview', 'none'].includes(mode)) {
    throw new Error('source.login.submit returned an invalid result');
  }
  const request = data['request'];
  if (request !== undefined && (typeof request !== 'object' || request === null || Array.isArray(request))) {
    throw new Error('source.login.submit returned an invalid request');
  }
  const removedHeader = data['removedLoginHeader'];
  if (removedHeader !== undefined && typeof removedHeader !== 'boolean') {
    throw new Error('source.login.submit returned invalid removedLoginHeader');
  }
  const submission: SourceLoginSubmission = {
    sourceId: returnedSourceId,
    mode: mode as SourceLoginSubmission['mode'],
    request: request as JsonObject | undefined,
    updatedLoginHeader: readOptionalSubmissionObject(data, 'updatedLoginHeader'),
    updatedLoginInfo: readOptionalSubmissionObject(data, 'updatedLoginInfo'),
  };
  if (typeof removedHeader === 'boolean') submission.removedLoginHeader = removedHeader;
  return submission;
}

function summarizeRequestedCheckSteps(
  requested: SourceCheckReportStep[],
): { checkState: 'unchecked' | 'passed' | 'failed'; label: string } {
  if (requested.length > 0 && requested.every((step: SourceCheckReportStep): boolean => step.status === 'pass')) {
    return { checkState: 'passed', label: '通过' };
  }
  // Restoring the original source can make the digest current again. The
  // discarded in-flight response still says nothing about that source's health.
  if (requested.some(sourceCheckStepInvalidated)) {
    return { checkState: 'unchecked', label: '未完成' };
  }
  if (requested.some((step: SourceCheckReportStep): boolean => step.status === 'fail')) {
    return { checkState: 'failed', label: '未通过' };
  }
  if (requested.some((step: SourceCheckReportStep): boolean => step.status === 'cancelled')) {
    return { checkState: 'unchecked', label: '未完成' };
  }
  if (requested.some((step: SourceCheckReportStep): boolean => step.status === 'not_supported')) {
    return { checkState: 'unchecked', label: '能力不支持' };
  }
  return { checkState: 'unchecked', label: '未完成' };
}

export function decodeSourceList(
  rawSources: unknown,
  includeReports: boolean,
  supportedReportVersion: number | undefined,
  probeEnabled: boolean,
  supportsCheckModeV1: boolean,
): BookSource[] {
  if (!Array.isArray(rawSources)) {
    throw new Error('source.list returned invalid data');
  }
  const wantsReports = includeReports && supportedReportVersion !== undefined;
  const sources: BookSource[] = [];
  for (const raw of rawSources) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new Error('source.list returned a non-object source');
    }
    const source = raw as JsonObject;
    const sourceId = optionalString(source, 'sourceId');
    const name = optionalString(source, 'name');
    const baseUrl = optionalString(source, 'baseUrl');
    const hasLoginUi = source['hasLoginUi'];
    if (hasLoginUi !== undefined && typeof hasLoginUi !== 'boolean') {
      throw new Error('source protocol returned invalid hasLoginUi');
    }
    const rawBookSource = source['bookSource'];
    let loginUrl: string | undefined = normalizedLoginUrl(source, 'loginUrl');
    let group: string | undefined = undefined;
    const topLevelGroup = optionalString(source, 'bookSourceGroup');
    if (topLevelGroup !== undefined && topLevelGroup.trim().length > 0) {
      group = topLevelGroup.trim();
    }
    let bookSourceType: unknown = source['bookSourceType'];
    if (rawBookSource !== null && typeof rawBookSource === 'object' && !Array.isArray(rawBookSource)) {
      const bookSource = rawBookSource as JsonObject;
      if (loginUrl === undefined) {
        loginUrl = normalizedLoginUrl(bookSource, 'loginUrl');
      }
      if (group === undefined) {
        const sourceGroup = optionalString(bookSource, 'bookSourceGroup');
        if (sourceGroup !== undefined && sourceGroup.trim().length > 0) {
          group = sourceGroup.trim();
        }
      }
      if (bookSourceType === undefined) {
        bookSourceType = bookSource['bookSourceType'];
      }
    }
    if (sourceId === undefined || name === undefined) {
      throw new Error('source.list returned a source without its identity or name');
    }
    const sourceVersion = optionalString(source, 'sourceVersion');
    const checkReports = wantsReports
      ? readCheckHistory(source['checkReports'], sourceVersion, supportedReportVersion as number)
      : undefined;
    const latest = checkReports !== undefined && checkReports.length > 0 ? checkReports[0] : undefined;
    let lastCheckSummary: string | undefined = undefined;
    let latestCheckState: 'unchecked' | 'passed' | 'failed' = 'unchecked';
    if (latest !== undefined) {
      const selected = latest.report.steps.filter((step: SourceCheckReportStep): boolean => step.requested);
      const levels = selected.map((step: SourceCheckReportStep): string => step.level).join('、');
      const verdict = summarizeRequestedCheckSteps(selected);
      latestCheckState = verdict.checkState;
      const mode = latest.report.mode === 'explore' ? '发现' : latest.report.mode === 'search' ? '搜索' : '旧版';
      const budget = latest.report.executionOptions === undefined
        ? '预算未知（旧版记录）'
        : `超时预算 ${latest.report.executionOptions.timeoutMs}ms`;
      lastCheckSummary = `${latest.stale ? '已过期' : '历史'} · ${mode} ${levels} ${verdict.label} · ${budget} · ` +
        new Date(latest.checkedAtMs).toLocaleString();
    }
    const entry: BookSource = {
      sourceId,
      name,
      baseUrl: baseUrl ?? '',
      enabled: source['enabled'] === true,
      enabledExplore: source['enabledExplore'] === true,
      group,
      category: classifyReaderSource({ bookSourceType, name, group, sourceId, baseUrl }),
      loginUrl,
    };
    if (hasLoginUi === true) entry.hasLoginUi = true;
    if (sourceVersion !== undefined) entry.sourceVersion = sourceVersion;
    if (sourceId === 'https://offline-detect.reader-phase1.invalid/' && probeEnabled &&
      rawBookSource !== null && typeof rawBookSource === 'object' && !Array.isArray(rawBookSource) &&
      sourceVerificationOfflineDetectFixture(entry, rawBookSource as JsonObject) &&
      supportsCheckModeV1) {
      entry.offlineDetectReportVersion = supportedReportVersion;
    }
    if (checkReports !== undefined) entry.checkReports = checkReports;
    if (lastCheckSummary !== undefined) entry.lastCheckSummary = lastCheckSummary;
    // Current-rule persisted diagnostics drive the unified status filter.
    // Expired/cancelled/unsupported reports do not make a source look freshly failed.
    if (latest !== undefined && !latest.stale) {
      entry.checkState = latestCheckState;
    }
    sources.push(entry);
  }
  return sources;
}

export function decodeSourceGroupCatalog(data: JsonObject): SourceGroupCatalogData {
  const revision = data['revision'];
  const groups: SourceGroupRecord[] = [];
  const memberships: SourceGroupMembership[] = [];
  if (data['version'] !== 1 || !isNonNegativeCount(revision) ||
    !Array.isArray(data['groups']) || !Array.isArray(data['memberships'])) {
    throw new Error('书源分组目录结构无效');
  }
  const groupIds = new Set<string>();
  const groupNames = new Set<string>();
  for (const value of data['groups']) {
    const group = requireObject(value, '书源分组');
    const groupId = optionalString(group, 'groupId');
    const name = optionalString(group, 'name');
    if (groupId === undefined || groupId.trim().length === 0 || groupId === '*' ||
      name === undefined || name.length === 0 || name.trim() !== name ||
      groupIds.has(groupId) || groupNames.has(name)) {
      throw new Error('书源分组身份无效或重复');
    }
    groupIds.add(groupId);
    groupNames.add(name);
    groups.push({ groupId, name });
  }
  const sourceIds = new Set<string>();
  for (const value of data['memberships']) {
    const membership = requireObject(value, '书源分组成员');
    const sourceId = optionalString(membership, 'sourceId');
    const groupId = optionalString(membership, 'groupId');
    const locallyAssigned = membership['locallyAssigned'];
    if (sourceId === undefined || sourceId.trim().length === 0 || sourceIds.has(sourceId) ||
      groupId === undefined || (groupId !== '' && !groupIds.has(groupId)) ||
      typeof locallyAssigned !== 'boolean') {
      throw new Error('书源分组成员身份无效或重复');
    }
    sourceIds.add(sourceId);
    memberships.push({ sourceId, groupId, locallyAssigned });
  }
  return { version: 1, revision: revision as number, groups, memberships };
}

export function encodeGroupMutation(input: SourceGroupMutateParams): JsonObject {
  const params: JsonObject = { expectedRevision: input.expectedRevision, action: input.action };
  if ((input.action === 'rename' || input.action === 'delete') && input.groupId !== undefined) params['groupId'] = input.groupId;
  if ((input.action === 'create' || input.action === 'rename') && input.name !== undefined) params['name'] = input.name.trim();
  if (input.action === 'assign' && input.sourceIds !== undefined) params['sourceIds'] = input.sourceIds.slice();
  if (input.action === 'delete') params['targetGroupId'] = '';
  else if (input.action === 'assign' && input.targetGroupId !== undefined) params['targetGroupId'] = input.targetGroupId;
  return params;
}

export function readGroupMutation(params: JsonObject, data: JsonObject): SourceGroupMutateData {
  const revision = data['revision'];
  const groupId = optionalString(data, 'groupId');
  const action = params['action'] as SourceGroupAction;
  const affectedSourceIds = readSourceIds(data['affectedSourceIds'], '分组成员回执');
  const expectedRevision = params['expectedRevision'];
  if (data['version'] !== 1 || !isNonNegativeCount(revision) || !isNonNegativeCount(expectedRevision) ||
    revision !== (expectedRevision as number) + 1 || data['action'] !== action || groupId === undefined ||
    (action === 'assign' ? groupId !== params['targetGroupId'] : groupId.length === 0) ||
    ((action === 'delete' || action === 'rename') && groupId !== params['groupId']) ||
    ((action === 'create' || action === 'rename') && affectedSourceIds.length > 0)) {
    throw new Error('书源分组结果与请求不符');
  }
  if (action === 'assign') {
    const expectedIds = readSourceIds(params['sourceIds'], '分组成员请求');
    if (affectedSourceIds.length !== expectedIds.length ||
      expectedIds.some((id: string): boolean => !affectedSourceIds.includes(id))) {
      throw new Error('书源分组成员回执不匹配');
    }
  }
  return { version: 1, revision: revision as number, action, groupId, affectedSourceIds };
}

export function readGroupedImport(params: JsonObject, data: JsonObject): SourceGroupedImportRow[] {
  const requestItems = params['items'];
  const rows = data['results'];
  const revision = data['revision'];
  const expectedRevision = params['expectedRevision'];
  const imported = data['importedCount'];
  const failed = data['failedCount'];
  if (data['version'] !== 1 || !Array.isArray(requestItems) || !Array.isArray(rows) ||
    rows.length !== requestItems.length || !isNonNegativeCount(imported) || !isNonNegativeCount(failed) ||
    (imported as number) + (failed as number) !== rows.length || !isNonNegativeCount(revision) || !isNonNegativeCount(expectedRevision) ||
    revision !== (expectedRevision as number) + ((imported as number) > 0 ? 1 : 0)) {
    throw new Error('分组导入回执数量或版本不匹配');
  }
  const results: SourceGroupedImportRow[] = [];
  const confirmed = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    const request = requireObject(requestItems[index], '分组导入请求条目');
    const row = requireObject(rows[index], '分组导入回执条目');
    const sourceId = optionalString(row, 'sourceId');
    const name = optionalString(row, 'name');
    const groupId = optionalString(row, 'groupId');
    const locallyAssigned = row['locallyAssigned'];
    const error = optionalString(row, 'error');
    if (row['index'] !== index || sourceId === undefined || sourceId !== request['sourceId']) {
      throw new Error('分组导入回执条目身份不匹配');
    }
    if (row['status'] === 'imported') {
      if (name === undefined || name.trim().length === 0 || groupId === undefined ||
        typeof locallyAssigned !== 'boolean' || error !== undefined || confirmed.has(sourceId)) {
        throw new Error('分组导入成功回执缺少确定的结果');
      }
      confirmed.add(sourceId);
      results.push({ index, sourceId, status: 'imported', name, groupId, locallyAssigned });
    } else if (row['status'] === 'failed' && error !== undefined && error.trim().length > 0) {
      results.push({ index, sourceId, status: 'failed', error });
    } else {
      throw new Error('分组导入失败回执缺少原因');
    }
  }
  if (confirmed.size !== imported) throw new Error('分组导入回执计数不一致');
  return results;
}

export function buildGroupedImportOutcome(plan: SourceGroupedImportPlan, data: JsonObject): SourceGroupedImportOutcome {
  const existing = new Set(plan.existingSourceIds);
  const results = readGroupedImport(plan.params, data)
    .map((row: SourceGroupedImportRow): SourceGroupedImportRow => ({
      index: plan.items[row.index].index,
      sourceId: row.sourceId,
      status: row.status,
      name: row.name,
      groupId: row.groupId,
      locallyAssigned: row.locallyAssigned,
      error: row.error,
    }));
  const sourceIds: string[] = [];
  const failures: SourceImportFailure[] = [];
  let addedCount = 0;
  let updatedCount = 0;
  for (const row of results) {
    if (row.status === 'imported') {
      sourceIds.push(row.sourceId);
      if (existing.has(row.sourceId)) updatedCount += 1;
      else addedCount += 1;
    } else {
      failures.push({ index: row.index, sourceId: row.sourceId, message: row.error as string });
    }
  }
  return {
    revision: data['revision'] as number,
    addedCount,
    updatedCount,
    failedCount: failures.length,
    sourceIds,
    results,
    failures,
  };
}

export function decodeSourceExportResult(rawData: JsonObject): SourceExportResult {
  const data = rawData['data'];
  const count = rawData['count'];
  const format = rawData['format'];
  if (typeof data !== 'string' || typeof count !== 'number' || !Number.isSafeInteger(count) ||
    count < 0 || format !== 'json') {
    throw new Error('source.export returned invalid data');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data) as unknown;
  } catch (error) {
    throw new Error(`source.export returned invalid JSON: ${(error as Error).message}`);
  }
  if (!Array.isArray(parsed) || parsed.length !== count) {
    throw new Error('source.export count does not match its JSON array');
  }
  return { data, count, format: 'json' };
}

export function decodeSourceDebugOutcome(rawData: JsonObject): SourceDebugOutcome {
  const rawLogs = rawData['logs'];
  const finalState = rawData['finalState'];
  const durationMs = rawData['durationMs'];
  if (!Array.isArray(rawLogs) || typeof finalState !== 'number' ||
    !Number.isSafeInteger(finalState) || typeof durationMs !== 'number' ||
    !Number.isFinite(durationMs) || durationMs < 0) {
    throw new Error('source.debug returned invalid data');
  }
  const logs: SourceDebugLog[] = [];
  for (const raw of rawLogs) {
    const row = requireObject(raw, 'source.debug log');
    const state = row['state'];
    const message = row['msg'];
    const timestampMs = row['timestampMs'];
    if (typeof state !== 'number' || !Number.isSafeInteger(state) || typeof message !== 'string' ||
      typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs < 0) {
      throw new Error('source.debug returned an invalid log entry');
    }
    const log: SourceDebugLog = { state, message, timestampMs };
    const step = row['step'];
    const extractedCount = row['extractedCount'];
    const errorKind = row['errorKind'];
    if (typeof step === 'string') {
      log.step = step;
    }
    if (typeof extractedCount === 'number' && Number.isSafeInteger(extractedCount) && extractedCount >= 0) {
      log.extractedCount = extractedCount;
    }
    if (typeof errorKind === 'string') {
      log.errorKind = errorKind;
    }
    logs.push(log);
  }
  if (logs.length === 0 || logs[logs.length - 1].state !== finalState) {
    throw new Error('source.debug final state does not match its log stream');
  }
  return { logs, finalState, durationMs };
}

export function admitCheckOptions(levels: string[], timeoutMs: number): string[] {
  const selected = Array.from(new Set(levels));
  if (selected.length === 0 || selected.some((level: string): boolean =>
    !['L1', 'L2', 'L3', 'L4', 'L5'].includes(level))) {
    throw new Error('source.check.run requires known selected levels');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 4294967295) {
    throw new Error('source.check.run requires a positive uint32 Core budget');
  }
  return selected;
}

export function readSourceCheckResults(
  data: JsonObject,
  requestId: number,
  diagnostics: SourceHttpDiagnosticRecord[],
  expected: string[],
  mode: 'search' | 'explore',
  selected: string[],
  timeoutMs: number,
  reportVersion?: number,
  ephemeral: boolean = false,
): SourceCheckOutcome[] {
  const traceId = optionalString(data, 'traceId');
  const rawResults = data['results'];
  if (traceId === undefined || traceId.trim().length === 0 ||
    !Array.isArray(rawResults) || rawResults.length !== expected.length) {
    throw new Error('source check returned invalid result count');
  }
  const correlated = ephemeral ? expected.map((id: string, index: number): string => {
    const row = requireObject(rawResults[index], '未入库检测回执');
    const fallbackId = `ephemeral:${index + 1}`;
    if (row['sourceId'] !== fallbackId && id.length > 0) return id;
    const passed = row['levelsPassed'];
    // Core owns URL parsing. Its positional ID represents a real static L1
    // failure, and must never qualify a different candidate's success.
    if (row['sourceId'] !== fallbackId || row['available'] !== false ||
      row['failureReason'] !== 'L1: invalid or missing bookSourceUrl' || !Array.isArray(passed) || passed.length > 0) {
      throw new Error('未入库检测回执缺少可关联的书源身份');
    }
    return fallbackId;
  }) : expected;
  const counts = new Map<string, number>();
  const bySource = new Map<string, SourceHttpDiagnosticRecord[]>();
  for (const sourceId of correlated) counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1);
  for (const diagnostic of diagnostics) {
    if (!counts.has(diagnostic.sourceId) || diagnostic.traceId !== traceId || diagnostic.requestId !== requestId) {
      throw new Error('source.check.run Host evidence correlation mismatch');
    }
    // Repeated candidate identities share the same public Host trace and ID.
    // The ordered Core rows still prove each result. Do not attach transport
    // observations to individual rows when the recorder cannot distinguish them.
    if (counts.get(diagnostic.sourceId) !== 1) continue;
    const records = bySource.get(diagnostic.sourceId) ?? [];
    records.push(diagnostic);
    bySource.set(diagnostic.sourceId, records);
  }
  return rawResults.map((raw: unknown, index: number): SourceCheckOutcome => {
    const outcome = readSourceCheckOutcome(raw, correlated[index], traceId, requestId,
      bySource.get(correlated[index]) ?? [], mode, selected, timeoutMs, reportVersion);
    if (ephemeral && expected.length === 1 && outcome.sourceId === 'ephemeral:1' &&
      outcome.report?.steps.some((step: SourceCheckReportStep): boolean =>
        step.level === 'L1' && step.executed && step.status === 'fail') === true) {
      outcome.oneRowEphemeralL1Failure = true;
    }
    return outcome;
  });
}

function readSourceCheckOutcome(
  raw: unknown,
  sourceId: string,
  traceId: string,
  requestId: number,
  diagnostics: SourceHttpDiagnosticRecord[],
  mode: 'search' | 'explore',
  selectedLevels: string[],
  timeoutMs: number,
  reportVersion?: number,
): SourceCheckOutcome {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('source.check.run returned a non-object result');
  }
  const outcome = raw as JsonObject;
  const echoedSourceId = optionalString(outcome, 'sourceId');
  const available = outcome['available'];
  const rawLevels = outcome['levelsPassed'];
  const failureReason = optionalString(outcome, 'failureReason');
  const durationMs = outcome['durationMs'];
  if (echoedSourceId !== sourceId || typeof available !== 'boolean' ||
    !Array.isArray(rawLevels) || typeof durationMs !== 'number' || !Number.isFinite(durationMs)) {
    throw new Error('source.check.run returned invalid or mismatched data');
  }
  const levelsPassed: string[] = [];
  for (const level of rawLevels) {
    if (typeof level !== 'string' || !selectedLevels.includes(level) || levelsPassed.includes(level)) {
      throw new Error('source.check.run returned an invalid level');
    }
    levelsPassed.push(level);
  }
  if (available && selectedLevels.some((level: string): boolean => !levelsPassed.includes(level))) {
    throw new Error('source.check.run marked incomplete selected capabilities available');
  }
  if (!available && (failureReason === undefined || failureReason.trim().length === 0)) {
    throw new Error('source.check.run failed without a failure reason');
  }
  const report = reportVersion === undefined ? undefined : readCheckReport(outcome['report'], mode, traceId,
    selectedLevels, levelsPassed, durationMs, reportVersion, timeoutMs);
  const rawCoreLogs = outcome['debugLogs'];
  if (!Array.isArray(rawCoreLogs) || rawCoreLogs.length === 0) {
    throw new Error('source.check.run returned no structured Core debug logs');
  }
  const coreLogs: SourceDebugLog[] = rawCoreLogs.map((rawLog: unknown): SourceDebugLog => {
    const row = requireObject(rawLog, 'source.check.run debug log');
    const state = row['state'];
    const message = row['msg'];
    const timestampMs = row['timestampMs'];
    if (typeof state !== 'number' || !Number.isSafeInteger(state) || typeof message !== 'string' ||
      typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs < 0) {
      throw new Error('source.check.run returned an invalid Core debug log');
    }
    const log: SourceDebugLog = {
      state,
      message: `[Core] ${message}`,
      timestampMs,
      sourceId,
      traceId,
      requestId,
    };
    const step = optionalString(row, 'step');
    const errorKind = optionalString(row, 'errorKind');
    const extractedCount = row['extractedCount'];
    if (step !== undefined) log.step = step;
    if (errorKind !== undefined) log.errorKind = errorKind;
    if (typeof extractedCount === 'number' && Number.isSafeInteger(extractedCount) && extractedCount >= 0) {
      log.extractedCount = extractedCount;
    }
    return log;
  });
  const hostLogs: SourceDebugLog[] = diagnostics
    .map((record: SourceHttpDiagnosticRecord): SourceDebugLog => {
      const status = record.errorMessage === undefined ? record.statusCode : undefined;
      const target = record.finalUrl !== undefined && record.finalUrl !== record.url
        ? `${record.url} → ${record.finalUrl}`
        : record.url;
      const message = record.errorMessage === undefined
        ? `${record.stage} ${record.method} ${target} → HTTP ${status ?? '未知'}（${record.durationMs}ms）`
        : `${record.stage} ${record.method} ${target} → ${record.errorMessage}`;
      const log: SourceDebugLog = {
        state: record.errorMessage === undefined ? 1 : -1,
        message,
        timestampMs: record.timestampMs,
        step: record.stage,
        sourceId: record.sourceId,
        traceId: record.traceId,
        requestId: record.requestId,
        method: record.method,
        url: record.url,
        durationMs: record.durationMs,
      };
      if (record.statusCode !== undefined) {
        log.statusCode = record.statusCode;
      }
      if (record.errorMessage !== undefined) {
        log.errorKind = 'HOST_HTTP';
      }
      return log;
    });
  return {
    sourceId,
    traceId,
    available,
    levelsPassed,
    mode,
    requestedLevels: selectedLevels,
    report,
    capabilities: report !== undefined ? report.steps.map((step: SourceCheckReportStep): SourceCapabilityCheck => ({
      level: step.level,
      state: !step.requested ? 'notRequested' : step.status === 'pass' ? 'passed' :
        step.status === 'fail' ? 'failed' : step.status === 'not_supported' ? 'notSupported' :
        step.status === 'cancelled' ? 'cancelled' : 'blocked',
    })) : ['L1', 'L2', 'L3', 'L4', 'L5'].map((level: string): SourceCapabilityCheck => ({
      level,
      state: !selectedLevels.includes(level) ? 'notRequested' :
        levelsPassed.includes(level) ? 'passed' :
        failureReason?.startsWith(`${level}:`) === true ? 'failed' : 'blocked',
    })),
    failureReason,
    durationMs,
    hostEvidenceCount: hostLogs.length,
    logs: coreLogs.concat(hostLogs),
  };
}

export function readCheckHistory(value: unknown, sourceVersion: string | undefined, maxVersion: number): SourceCheckHistoryEntry[] {
  if (!Array.isArray(value) || value.length > 8) throw new Error('source.list returned invalid checkReports');
  if (sourceVersion === undefined || !/^[a-f0-9]{64}$/.test(sourceVersion)) throw new Error('source.list omitted current rule version');
  return value.map((item: unknown): SourceCheckHistoryEntry => {
    const row = requireObject(item, 'source check history');
    const checkedAtMs = row['checkedAtMs'];
    const stale = row['stale'];
    const raw = requireObject(row['report'], 'source check history report');
    requireKeys(row, ['checkedAtMs', 'stale', 'report'], 'source check history');
    const mode = raw['mode'];
    const trace = optionalString(raw, 'traceId');
    const steps = raw['steps'];
    if (typeof checkedAtMs !== 'number' || !Number.isSafeInteger(checkedAtMs) || checkedAtMs < 0 ||
      typeof stale !== 'boolean' || typeof mode !== 'string' || !['legacy', 'search', 'explore'].includes(mode) ||
      trace === undefined || trace.trim().length === 0 || trace.length > 128 || !Array.isArray(steps)) {
      throw new Error('source.list returned invalid check history');
    }
    const selected: string[] = [];
    const passed: string[] = [];
    let duration = 0;
    for (const stepValue of steps) {
      const step = requireObject(stepValue, 'source check history step');
      const level = optionalString(step, 'level') ?? '';
      if (step['requested'] === true) {
        selected.push(level);
        if (step['status'] === 'pass') passed.push(level);
      }
      if (typeof step['durationMs'] === 'number') duration += step['durationMs'] as number;
    }
    if (selected.length === 0) throw new Error('source.list history has no selected capabilities');
    const version = raw['version'];
    if (typeof version !== 'number' || ![1, 2].includes(version) || version > maxVersion) {
      throw new Error('source.list returned an unrequested report version');
    }
    const report = readCheckReport(raw, mode as 'legacy' | 'search' | 'explore', trace, selected, passed, duration, version);
    if (stale !== (report.ruleDigest !== sourceVersion)) throw new Error('source.list history version mismatch');
    return { checkedAtMs, stale, report };
  });
}

function readCheckReport(
  value: unknown,
  mode: 'legacy' | 'search' | 'explore',
  traceId: string,
  selected: string[],
  passed: string[],
  durationMs: number,
  version: number,
  timeoutMs?: number,
): SourceCheckReport {
  const raw = requireObject(value, 'source.check.run report');
  const allowed = ['version', 'mode', 'traceId', 'ruleDigest', 'inputDigest', 'steps', 'contentKind'];
  if (version === 2) allowed.push('executionOptions', 'executionOptionsDigest');
  requireKeys(raw, allowed, 'source.check.run report');
  const ruleDigest = optionalString(raw, 'ruleDigest');
  const inputDigest = optionalString(raw, 'inputDigest');
  const contentKind = optionalString(raw, 'contentKind');
  const steps = raw['steps'];
  if (![1, 2].includes(version) || raw['version'] !== version || raw['mode'] !== mode || raw['traceId'] !== traceId ||
    traceId.trim().length === 0 || traceId.length > 128 ||
    inputDigest === undefined || !/^[a-f0-9]{64}$/.test(inputDigest) ||
    raw['ruleDigest'] === null || raw['contentKind'] === null ||
    (ruleDigest !== undefined && !/^[a-f0-9]{64}$/.test(ruleDigest)) ||
    (contentKind !== undefined && !['text', 'url_only', 'image', 'audio', 'empty', 'unsupported'].includes(contentKind)) ||
    !Array.isArray(steps) || steps.length !== 5) {
    throw new Error('source.check.run returned an invalid report');
  }
  let executionOptions: SourceCheckExecutionOptions | undefined = undefined;
  let executionOptionsDigest: string | undefined = undefined;
  if (version === 2) {
    const options = requireObject(raw['executionOptions'], 'source.check.run execution options');
    requireKeys(options, ['timeoutMs'], 'source.check.run execution options');
    const budget = options['timeoutMs'];
    executionOptionsDigest = optionalString(raw, 'executionOptionsDigest');
    if (typeof budget !== 'number' || !Number.isSafeInteger(budget) || budget < 0 || budget > 4294967295 ||
      (timeoutMs !== undefined && budget !== timeoutMs) || executionOptionsDigest === undefined ||
      !/^[a-f0-9]{64}$/.test(executionOptionsDigest)) {
      throw new Error('source.check.run returned invalid or mismatched execution options');
    }
    executionOptions = { timeoutMs: budget };
  }
  let elapsed = 0;
  const parsed = steps.map((stepValue: unknown, index: number): SourceCheckReportStep => {
    const step = requireObject(stepValue, 'source.check.run report step');
    requireKeys(step, ['level', 'requested', 'executed', 'status', 'durationMs', 'reason'], 'source.check.run report step');
    const level = `L${index + 1}`;
    const requested = step['requested'];
    const executed = step['executed'];
    const status = step['status'];
    const time = step['durationMs'];
    const reason = optionalString(step, 'reason');
    if (step['level'] !== level || requested !== selected.includes(level) ||
      typeof executed !== 'boolean' || typeof status !== 'string' ||
      !['pass', 'fail', 'not_requested', 'not_supported', 'blocked', 'cancelled'].includes(status) ||
      typeof time !== 'number' || !Number.isSafeInteger(time) || time < 0 || time > 4294967295 ||
      (requested && (status === 'pass') !== passed.includes(level)) ||
      (status === 'not_requested' && (requested || executed)) ||
      (['pass', 'fail', 'not_supported'].includes(status) && !executed) ||
      (!executed && time !== 0) || step['reason'] === null || (reason !== undefined && reason.length > 128)) {
      throw new Error('source.check.run returned inconsistent report steps');
    }
    elapsed += time;
    return { level, requested, executed, status: status as SourceCheckReportStatus, durationMs: time, reason };
  });
  if (elapsed > durationMs) throw new Error('source.check.run report exceeds total duration');
  if (parsed[0].status === 'pass' && ruleDigest === undefined) {
    throw new Error('source.check.run report omitted frozen rule digest');
  }
  return {
    version,
    mode,
    traceId,
    ruleDigest,
    inputDigest,
    contentKind,
    steps: parsed,
    executionOptions,
    executionOptionsDigest,
  };
}

export const MAX_BOOK_SOURCE_DOCUMENT_ENTRIES = 5000;

export interface SourceParsedUrl {
  protocol: string;
  hostname: string;
}

export function parseBookSourceDocument(text: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    const message = errorMessageOf(error);
    throw new Error(`Book-source document is not valid JSON: ${message}`);
  }
  const rawSources: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  if (rawSources.length === 0) {
    throw new Error('Book-source document contains no sources');
  }
  if (rawSources.length > MAX_BOOK_SOURCE_DOCUMENT_ENTRIES) {
    throw new Error(
      `Book-source document exceeds ${MAX_BOOK_SOURCE_DOCUMENT_ENTRIES} source limit`,
    );
  }
  return rawSources;
}

export function requireBookSourceObject(value: unknown, index: number): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Book-source document item ${index + 1} must be a JSON object`);
  }
  const source = value as JsonObject;
  for (const field of ['bookSourceName', 'searchUrl', 'bookSourceGroup']) {
    if (source[field] !== undefined && source[field] !== null && typeof source[field] !== 'string') {
      throw new Error(`第 ${index + 1} 项的 ${field} 应为文字`);
    }
  }
  for (const field of ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent']) {
    let rule: unknown = source[field];
    // Legacy exports encode a rule object as JSON text, or use [] for an
    // absent rule. Validate that envelope without rewriting the source.
    if (typeof rule === 'string') {
      try {
        rule = JSON.parse(rule) as unknown;
      } catch (_) {
        throw new Error(`第 ${index + 1} 项的 ${field} 包含无效 JSON`);
      }
    }
    if (Array.isArray(rule) && rule.length === 0) continue;
    if (rule !== undefined && rule !== null &&
      (typeof rule !== 'object' || Array.isArray(rule))) {
      throw new Error(`第 ${index + 1} 项的 ${field} 应为规则对象`);
    }
  }
  return value as JsonObject;
}

export function requireBookSourceUrl(bookSource: JsonObject, index: number): string {
  const value = bookSource['bookSourceUrl'];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `Book-source document item ${index + 1} requires a non-empty bookSourceUrl`,
    );
  }
  // Import-time SSRF gate (P1-5): a source primary key must be an http(s)
  // URL on a public host, judged by the shared HttpTransportPolicy byte
  // rules. IP literals (private/loopback/link-local, and non-canonical
  // numeric forms) are rejected here; domains are only shape-checked — the
  // authoritative per-request gate lives in HttpExecuteHost, which resolves
  // DNS before every fetch.
  const hostname = httpUrlHostname(value);
  if (hostname === undefined || isPrivateNetworkTarget(hostname)) {
    throw new Error(
      `Book-source document item ${index + 1} bookSourceUrl must be an http(s) URL on a public host`,
    );
  }
  return value;
}

export function prepareImportCandidate(
  value: unknown,
  index: number,
  parseUrl: (rawUrl: string) => SourceParsedUrl,
): SourceImportCandidate {
  const bookSource = requireBookSourceObject(value, index);
  const sourceId = requireBookSourceUrl(bookSource, index).trim();
  // The Legado remark belongs to the published identity, not the network URL.
  const networkUrl = sourceId.split('#')[0];
  try {
    if (/\s/.test(networkUrl)) throw new Error('invalid address');
    const parsed = parseUrl(networkUrl);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      isPrivateNetworkTarget(parsed.hostname)) {
      throw new Error('invalid address');
    }
  } catch (_) {
    throw new Error(`第 ${index + 1} 项的 bookSourceUrl 需要有效的公开 HTTP(S) 地址`);
  }
  const name = optionalString(bookSource, 'bookSourceName')?.trim() ?? '';
  const category = classifyReaderSource({
    bookSourceType: bookSource['bookSourceType'],
    name,
    group: optionalString(bookSource, 'bookSourceGroup'),
    sourceId,
    baseUrl: sourceId,
  });
  const supported = category === 'novel' || category === 'comic';
  if (supported && name.length === 0) throw new Error(`第 ${index + 1} 项需要书源名称`);
  return { index, sourceId, bookSource, name: name.length > 0 ? name : sourceId, category, supported };
}

interface SourceDocumentRows<T> { items: T[]; failures: SourceImportFailure[]; }

function readSourceDocument<T>(text: string, read: (value: unknown, index: number) => T): SourceDocumentRows<T> {
  const document = parseBookSourceDocument(text), items: T[] = [], failures: SourceImportFailure[] = [];
  for (let index = 0; index < document.length; index++) {
    try { items.push(read(document[index], index)); }
    catch (error) { failures.push({ index, sourceId: '', message: errorMessageOf(error) }); }
  }
  return { items, failures };
}

export function prepareGroupedSourceDocument(text: string, parseUrl: (rawUrl: string) => SourceParsedUrl): SourceGroupedImportPreview {
  const rows = readSourceDocument(text, (value: unknown, index: number): SourceImportCandidate => prepareImportCandidate(value, index, parseUrl));
  return { items: rows.items, failures: rows.failures,
    filteredUnsupportedCount: rows.items.filter((row: SourceImportCandidate): boolean => !row.supported).length };
}

export function prepareSubscriptionDocument(text: string): SourceSubscriptionDocument {
  return readSourceDocument(text, (value: unknown, index: number): SourceSubscriptionItem => {
    const bookSource = requireBookSourceObject(value, index);
    return { index, sourceId: requireBookSourceUrl(bookSource, index), bookSource };
  });
}

export function decodeShelfBook(value: unknown): ShelfBook {
  const book = requireObject(value, 'source.switch book');
  return {
    sourceId: requiredString(book, 'sourceId'),
    bookId: requiredString(book, 'bookId'),
    title: requiredString(book, 'title'),
    // Core permits an empty author when it has no metadata.
    author: requiredString(book, 'author', true),
    addedAt: requiredNumber(book, 'addedAt'),
    coverUrl: optionalString(book, 'coverUrl'),
    intro: optionalString(book, 'intro'),
    lastChapter: optionalString(book, 'lastChapter'),
    sourceName: optionalString(book, 'sourceName'),
    lastReadAt: typeof book['lastReadAt'] === 'number' ? book['lastReadAt'] as number : undefined,
  };
}

export function requiredString(value: JsonObject, key: string, allowEmpty: boolean = false): string {
  const candidate = value[key];
  if (typeof candidate !== 'string' || (!allowEmpty && candidate.length === 0)) {
    throw new Error(`source.switch protocol returned invalid ${key}`);
  }
  return candidate;
}

export function requiredNumber(value: JsonObject, key: string): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isInteger(candidate)) {
    throw new Error(`source.switch protocol returned invalid ${key}`);
  }
  return candidate;
}

export function decodeMatchedChapter(value: unknown): SourceSwitchNewTocEntry {
  const chapter = requireObject(value, 'source.switch matchedChapter');
  return {
    chapterId: requiredString(chapter, 'chapterId'),
    chapterTitle: requiredString(chapter, 'chapterTitle'),
    chapterUrl: requiredString(chapter, 'chapterUrl'),
    order: requiredNumber(chapter, 'order'),
  };
}


export function decodeSwitchCommitReceipt(data: JsonObject, params: SourceSwitchCommitParams): SourceSwitchCommittedOutcome {
  const transactionId = requiredString(data, 'transactionId');
  if (params.operationId !== undefined && transactionId !== params.operationId) throw new Error('source switch returned another caller identity');
  if (data['phase'] !== 'pending') {
    throw new Error('source.switch.commit returned an invalid phase');
  }
  const matchedChapter = decodeMatchedChapter(data['matchedChapter']);
  const book = decodeShelfBook(data['book']);
  if (book.sourceId !== params.target.sourceId || book.bookId !== params.target.bookId ||
    !params.newToc.some((entry): boolean => entry.chapterId === matchedChapter.chapterId &&
      entry.chapterTitle === matchedChapter.chapterTitle && entry.chapterUrl === matchedChapter.chapterUrl &&
      entry.order === matchedChapter.order)) {
    throw new Error('source.switch.commit returned another book or an unadmitted chapter');
  }
  return {
    status: 'success',
    book,
    matchedChapter,
    transactionId,
  };
}

export function decodeSwitchRollbackReceipt(data: JsonObject, transactionId: string): SourceSwitchRollbackResult {
  if (data['transactionId'] !== transactionId || data['phase'] !== 'rolledBack' ||
    typeof data['changed'] !== 'boolean') {
    throw new Error('source.switch.rollback returned an invalid transaction result');
  }
  return {
    transactionId,
    changed: data['changed'] as boolean,
    restoredBook: decodeShelfBook(data['restoredBook']),
  };
}
