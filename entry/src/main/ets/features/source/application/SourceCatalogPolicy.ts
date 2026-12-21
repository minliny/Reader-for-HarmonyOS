import type { RuleSourceChange } from '../../../common/RulesManagementContracts';
import type { RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';
import type {
  BookSource,
  SourceGroupCatalogData,
  SourceGroupRecord,
  SourceImportCandidate,
} from '../../../common/SourceContracts';

export {
  projectGroupedImportDetailRows,
  type SourceGroupedImportDetailRow,
} from './SourceImportPresentation';

export interface SourceCatalogFilter {
  query: string;
  status: number;
  type: number;
  group: string;
  adding: boolean;
}

export interface SourceCatalogRowData {
  source: BookSource;
  selected: boolean;
  batch: boolean;
  busy: boolean;
  togglePending?: boolean;
  blocked: boolean;
  scheme: string;
}

export interface SourceCatalogProjection {
  rows: SourceCatalogRowData[];
  selected: string[];
  enable: string[];
  disable: string[];
}

export function sourceCatalogKey(row: SourceCatalogRowData): string {
  return row.source.sourceId;
}

export function sourceCatalogChanged(old: SourceCatalogRowData, next: SourceCatalogRowData): boolean {
  const a = old.source, b = next.source;
  return old.selected !== next.selected || old.batch !== next.batch || old.busy !== next.busy ||
    old.togglePending !== next.togglePending ||
    old.blocked !== next.blocked || old.scheme !== next.scheme ||
    a.enabled !== b.enabled || a.name !== b.name || a.category !== b.category || a.group !== b.group ||
    a.baseUrl !== b.baseUrl || a.loginUrl !== b.loginUrl || a.loginState !== b.loginState ||
    a.hasLoginUi !== b.hasLoginUi ||
    a.lastCheckSummary !== b.lastCheckSummary || a.checkState !== b.checkState ||
    (a.checkLevels?.join(',') ?? '') !== (b.checkLevels?.join(',') ?? '') ||
    a.sourceVersion !== b.sourceVersion;
}

export function collectSourceExpectedVersions(
  sources: readonly BookSource[],
  targetIds?: readonly string[],
): Record<string, string> {
  const allowed = targetIds === undefined ? undefined : new Set<string>(targetIds);
  const out: Record<string, string> = {};
  for (const source of sources) {
    if (allowed !== undefined && !allowed.has(source.sourceId)) continue;
    const version = source.sourceVersion?.trim();
    if (version !== undefined && version.length > 0) {
      out[source.sourceId] = version;
    }
  }
  return out;
}

export function sourceToggleNeedsRecovery(
  original: RulesMutationSnapshot | undefined, pendingToggles: readonly string[],
): boolean {
  if (original?.blocked !== true) return false;
  if (original.busy && original.method === 'source.update.batch' && original.writeStage === 'core') {
    const updates = original.original?.params['updates'];
    if (Array.isArray(updates) && updates.length > 0 && updates.every((raw: unknown): boolean => {
      const sourceId = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)['sourceId'] : undefined;
      return typeof sourceId === 'string' && pendingToggles.includes(sourceId);
    })) {
      return false;
    }
  }
  const sourceId = original.original?.params['sourceId'];
  return !(original.busy && original.method === 'source.update' && original.writeStage === 'core' &&
    typeof sourceId === 'string' && pendingToggles.includes(sourceId));
}

export function sourceGroupAvailable(catalog: SourceGroupCatalogData | undefined, group: string): boolean {
  if (group === '') return true;
  return catalog !== undefined && (group === 'ungrouped' || catalog.groups.some((row): boolean => row.groupId === group));
}

export function sourceGroupDisplayName(catalog: SourceGroupCatalogData | undefined, groupId: string,
  missingLabel: string): string {
  if (groupId === 'ungrouped') return '未分组';
  return catalog?.groups.find((row: SourceGroupRecord): boolean => row.groupId === groupId)?.name ?? missingLabel;
}

function sourceGroupMemberIds(catalog: SourceGroupCatalogData | undefined, group: string): Set<string> {
  const members = new Set<string>();
  if (group === '') return members;
  for (const member of catalog?.memberships ?? []) {
    if (group === 'ungrouped' ? member.groupId.length > 0 : member.groupId === group) {
      members.add(member.sourceId);
    }
  }
  return members;
}

function sourceMatchesCatalogQuery(source: BookSource, query: string): boolean {
  if (query.length === 0) return true;
  return [source.name, source.baseUrl, source.group ?? ''].some((value: string): boolean =>
    value.toLocaleLowerCase().includes(query));
}

function sourceMatchesCatalogType(source: BookSource, type: number): boolean {
  return !((type === 1 && source.category !== 'novel') || (type === 2 && source.category !== 'comic'));
}

function sourceInGroupScope(source: BookSource, members: Set<string>, group: string, adding: boolean): boolean {
  if (group === '') return true;
  return members.has(source.sourceId) !== (adding || group === 'ungrouped');
}

export interface SourceDeleteRequest {
  readonly ids: string[];
  readonly revision: number;
  readonly catalogRevision?: number;
  readonly group: string;
  readonly batch: boolean;
}

// List reads and group reads complete independently. Check both at confirmation
// and again inside the owner's write lane before sending a destructive request.
export function sourceDeleteVersionCurrent(request: SourceDeleteRequest, revision: number,
  catalog: SourceGroupCatalogData | undefined): boolean {
  return request.revision === revision && request.catalogRevision === catalog?.revision &&
    sourceGroupAvailable(catalog, request.group);
}

export function sourceDeleteCurrent(request: SourceDeleteRequest, projection: SourceCatalogProjection,
  revision: number, catalog: SourceGroupCatalogData | undefined, group: string, batch: boolean): boolean {
  if (!sourceDeleteVersionCurrent(request, revision, catalog) || group !== request.group ||
    batch !== request.batch || request.ids.length === 0) return false;
  if (!batch) return request.ids.length === 1 &&
    projection.rows.some((row: SourceCatalogRowData): boolean => row.source.sourceId === request.ids[0]);
  // The projection normalizes selection to visible, unique IDs in display order.
  return request.ids.length === projection.selected.length &&
    request.ids.every((id: string, index: number): boolean => id === projection.selected[index]);
}

export function projectSourceCatalog(sources: BookSource[], catalog: SourceGroupCatalogData | undefined,
  filter: SourceCatalogFilter, selection: string[], batch: boolean, busy: boolean, blocked: boolean,
  scheme: string, pendingToggles: readonly string[] = []): SourceCatalogProjection {
  const result: SourceCatalogProjection = { rows: [], selected: [], enable: [], disable: [] };
  if (!sourceGroupAvailable(catalog, filter.group)) return result;
  const query = filter.query.trim().toLocaleLowerCase();
  const members = sourceGroupMemberIds(catalog, filter.group);
  const selectedIds = new Set(selection);
  const pendingIds = new Set(pendingToggles);
  for (const source of sources) {
    if (!sourceMatchesCatalogQuery(source, query)) continue;
    if ((filter.status === 1 && !source.enabled) || (filter.status === 2 && source.enabled) ||
      (filter.status === 3 && source.checkState !== 'failed') ||
      (filter.status === 4 && (source.checkState ?? 'unchecked') !== 'unchecked')) continue;
    if (!sourceMatchesCatalogType(source, filter.type)) continue;
    if (!sourceInGroupScope(source, members, filter.group, filter.adding)) continue;
    const selected = selectedIds.has(source.sourceId);
    result.rows.push({ source, selected, batch, busy, blocked, scheme, togglePending: pendingIds.has(source.sourceId) });
    if (selected) {
      result.selected.push(source.sourceId);
      (source.enabled ? result.disable : result.enable).push(source.sourceId);
    }
  }
  return result;
}

export function sourceVisibleSelection(rows: SourceCatalogRowData[]): string[] {
  return rows.map((row: SourceCatalogRowData): string => row.source.sourceId);
}

export interface SourceCatalogLayout {
  height: number;
  gap: number;
  filterLimit: number;
  footerLimit: number;
}

// Keep one usable list target between independently scrollable filters and
// actions. The dock border is external, its vertical padding scrolls inside.
// Below three touch targets the outer viewport scrolls the whole assembly.
export function sourceCatalogLayout(viewport: number): SourceCatalogLayout {
  const target = 44;
  const border = 2;
  const minimum = target * 3 + border;
  const height = Math.max(minimum, Number.isFinite(viewport) ? Math.floor(viewport) : 0);
  const gap = Math.min(10, Math.floor((height - minimum) / 2));
  const available = height - 2 * gap - border - target;
  const filterLimit = Math.min(Math.floor(height * 0.36), Math.floor(available / 2));
  const footerLimit = Math.min(Math.floor(height * 0.40), available - filterLimit);
  return { height, gap, filterLimit, footerLimit };
}

export type SourceFooterAction = 'batch' | 'import' | 'create' | 'more' | 'addMembers' | 'all' | 'cancel' |
  'enable' | 'disable' | 'group' | 'check' | 'delete' | 'add' | 'remove';

export interface SourceFooterState {
  batch: boolean;
  detail: boolean;
  adding: boolean;
  ungrouped: boolean;
  busy: boolean;
  blocked: boolean;
  awaitingToggleConfirmation?: boolean;
  catalogReady: boolean;
  visible: number;
  selected: number;
  canEnable: boolean;
  canDisable: boolean;
}

// The same policy gates both the button and its retained callback. Never submit
// a second write while a previous operation is waiting for exact confirmation.
export function sourceFooterEnabled(state: SourceFooterState, action: SourceFooterAction): boolean {
  if (state.busy) return false;
  if (!state.batch) {
    if (action === 'batch') return state.visible > 0;
    if (action === 'more') return !state.detail;
    if (action === 'addMembers') return state.detail && !state.ungrouped && state.catalogReady && !state.blocked;
    const canOpen = !state.blocked || state.awaitingToggleConfirmation === true;
    return (action === 'import' || action === 'create') && canOpen && state.catalogReady;
  }
  if (action === 'cancel') return true;
  if (action === 'all') return state.visible > 0;
  if (state.selected <= 0 || state.selected > state.visible) return false;
  if (state.adding) return action === 'add' && state.detail && !state.ungrouped && state.catalogReady && !state.blocked;
  if (action === 'group') return state.catalogReady && !state.blocked;
  if (state.detail) return action === 'remove' && !state.ungrouped && state.catalogReady && !state.blocked;
  // Diagnostics keep the gateway's write barrier and never settle a pending configuration change.
  if (action === 'check') return true;
  if (state.blocked) return false;
  if (action === 'enable') return state.canEnable;
  if (action === 'disable') return state.canDisable;
  return action === 'delete';
}

export function requireNewSource(items: SourceImportCandidate[], catalog: SourceGroupCatalogData, sources: BookSource[]): void {
  if (items.length !== 1 || !items[0].supported) throw new Error('请填写一个小说或漫画书源');
  if (sources.some((row: BookSource): boolean => row.sourceId === items[0].sourceId) ||
    catalog.memberships.some((member): boolean => member.sourceId === items[0].sourceId)) {
    throw new Error('书源地址已存在，请使用编辑规则');
  }
}

export interface SourceGroupListRow {
  groupId: string;
  name: string;
  count: number;
  enabled: number;
  selected: boolean;
}

export function sourceGroupRows(catalog: SourceGroupCatalogData | undefined, selected: string = '',
  counts?: SourceGroupCountSummary): SourceGroupListRow[] {
  let membershipCounts: Map<string, number> | undefined;
  if (counts === undefined) {
    membershipCounts = new Map<string, number>();
    for (const member of catalog?.memberships ?? []) {
      membershipCounts.set(member.groupId, (membershipCounts.get(member.groupId) ?? 0) + 1);
    }
  }
  return (catalog?.groups ?? []).map((group): SourceGroupListRow => {
    const stat = counts?.byGroup.get(group.groupId);
    return {
      groupId: group.groupId,
      name: group.name,
      count: stat !== undefined ? stat.total : (membershipCounts?.get(group.groupId) ?? 0),
      enabled: stat?.enabled ?? 0,
      selected: group.groupId === selected,
    };
  });
}

export function sourceGroupKey(group: SourceGroupListRow): string {
  return 'group:' + group.groupId;
}

export function sourceGroupChanged(old: SourceGroupListRow, next: SourceGroupListRow): boolean {
  return old.name !== next.name || old.count !== next.count || old.enabled !== next.enabled || old.selected !== next.selected;
}

export function sourceGroupMatchesQuery(name: string, query: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  return normalized.length === 0 || name.toLocaleLowerCase().includes(normalized);
}

export function filterSourceGroups(catalog: SourceGroupCatalogData | undefined, query: string): SourceGroupRecord[] {
  return (catalog?.groups ?? []).filter((row: SourceGroupRecord): boolean =>
    sourceGroupMatchesQuery(row.name, query));
}

export function sourceGroupFilterHasMatches(catalog: SourceGroupCatalogData | undefined, query: string): boolean {
  return sourceGroupMatchesQuery('全部分组', query) || sourceGroupMatchesQuery('未分组', query) ||
    (catalog?.groups ?? []).some((row: SourceGroupRecord): boolean => sourceGroupMatchesQuery(row.name, query));
}

export function formatSourceGroupCountLabel(total: number, enabled: number): string {
  return `共 ${total} 个 · 已启用 ${enabled} 个`;
}

export interface SourceStatusCounts {
  readonly all: number;
  readonly enabled: number;
  readonly disabled: number;
  readonly error: number;
}

export function sourceStatusCounts(sources: BookSource[], catalog: SourceGroupCatalogData | undefined,
  query: string, type: number, group: string, adding: boolean): SourceStatusCounts {
  if (!sourceGroupAvailable(catalog, group)) {
    return { all: 0, enabled: 0, disabled: 0, error: 0 };
  }
  const q = query.trim().toLocaleLowerCase();
  const members = sourceGroupMemberIds(catalog, group);
  let all = 0;
  let enabled = 0;
  let disabled = 0;
  let error = 0;
  for (const source of sources) {
    if (!sourceMatchesCatalogQuery(source, q)) continue;
    if (!sourceMatchesCatalogType(source, type)) continue;
    if (!sourceInGroupScope(source, members, group, adding)) continue;
    all += 1;
    if (source.enabled) enabled += 1;
    else disabled += 1;
    if (source.checkState === 'failed') error += 1;
  }
  return { all, enabled, disabled, error };
}

export function sourceDisplayDomain(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
}

export type SourceCheckWaveTone = 'checking' | 'good' | 'partial' | 'deepFail' | 'earlyFail' | 'unchecked';

export function sourceCheckTone(source: BookSource): SourceCheckWaveTone {
  if (source.checkState === 'checking') return 'checking';
  if (source.checkState === 'passed') {
    const levels = source.checkLevels;
    if (!levels || levels.length >= 5 || levels.includes('L5')) return 'good';
    return 'partial';
  }
  if (source.checkState === 'failed') {
    const levels = source.checkLevels ?? [];
    const msg = source.checkMessage ?? '';
    if (levels.includes('L4') || levels.includes('L5') || /\bL[45]\b/.test(msg)) return 'deepFail';
    return 'earlyFail';
  }
  return 'unchecked';
}

export interface SourceGroupStat {
  readonly total: number;
  readonly enabled: number;
}

export interface SourceGroupCountSummary {
  readonly total: number;
  readonly enabled: number;
  readonly ungroupedTotal: number;
  readonly ungroupedEnabled: number;
  readonly byGroup: Map<string, SourceGroupStat>;
}

export function sourceGroupCounts(sources: BookSource[], catalog: SourceGroupCatalogData | undefined): SourceGroupCountSummary {
  const groupBySource = new Map<string, string>();
  for (const member of catalog?.memberships ?? []) {
    if (member.groupId.length > 0 && !groupBySource.has(member.sourceId)) {
      groupBySource.set(member.sourceId, member.groupId);
    }
  }
  const byGroup = new Map<string, { total: number; enabled: number }>();
  for (const group of catalog?.groups ?? []) {
    byGroup.set(group.groupId, { total: 0, enabled: 0 });
  }
  let total = 0;
  let enabled = 0;
  let ungroupedTotal = 0;
  let ungroupedEnabled = 0;
  for (const source of sources) {
    total += 1;
    if (source.enabled) enabled += 1;
    const gid = groupBySource.get(source.sourceId);
    if (gid && byGroup.has(gid)) {
      const stat = byGroup.get(gid)!;
      stat.total += 1;
      if (source.enabled) stat.enabled += 1;
    } else {
      ungroupedTotal += 1;
      if (source.enabled) ungroupedEnabled += 1;
    }
  }
  return { total, enabled, ungroupedTotal, ungroupedEnabled, byGroup };
}

/** Caches `sourceGroupCounts` per `(sources, catalog)` snapshot reference so callers never rescan per row. */
export function createSourceGroupCountsCache(
  compute: (sources: BookSource[], catalog: SourceGroupCatalogData | undefined) => SourceGroupCountSummary = sourceGroupCounts,
): (sources: BookSource[], catalog: SourceGroupCatalogData | undefined) => SourceGroupCountSummary {
  let cachedSources: BookSource[] | undefined;
  let cachedCatalog: SourceGroupCatalogData | undefined;
  let hasCache = false;
  let cachedSummary: SourceGroupCountSummary | undefined;
  return (sources: BookSource[], catalog: SourceGroupCatalogData | undefined): SourceGroupCountSummary => {
    if (hasCache && cachedSources === sources && cachedCatalog === catalog && cachedSummary !== undefined) {
      return cachedSummary;
    }
    cachedSources = sources;
    cachedCatalog = catalog;
    cachedSummary = compute(sources, catalog);
    hasCache = true;
    return cachedSummary;
  };
}

export function sourceGroupNameError(rawName: string, groups: SourceGroupRecord[], excludeGroupId?: string): string {
  const name = rawName.trim();
  if (name.length === 0) return '';
  if (name === '全部分组' || name === '未分组') return '该名称为系统保留名称';
  const duplicate = groups.some((row: SourceGroupRecord): boolean =>
    row.name.trim() === name && row.groupId !== excludeGroupId);
  return duplicate ? '已存在同名分组' : '';
}

export interface SourceGroupDraftDecision {
  readonly name: string;
  readonly error: string;
  readonly canSave: boolean;
}

export function resolveSourceGroupDraft(rawName: string, groups: SourceGroupRecord[],
  excludeGroupId?: string): SourceGroupDraftDecision {
  const name = rawName.trim();
  const error = sourceGroupNameError(rawName, groups, excludeGroupId);
  return { name, error, canSave: name.length > 0 && error.length === 0 };
}

export interface SourceRecoveryOriginalState {
  readonly blocked: boolean;
  readonly busy: boolean;
  readonly generation: number;
  readonly operationId?: string;
  readonly message: string;
  readonly canRetryOriginal: boolean;
}

export interface SourceRecoverySnapshotInput {
  readonly original?: SourceRecoveryOriginalState;
  readonly statusMessage: string;
  readonly recoveryWarning?: boolean;
}

export interface SourceRecoveryNoticeProjection {
  readonly blocked: boolean;
  readonly operationId: string;
  readonly generation: number;
  readonly canRetry: boolean;
  readonly canRetryOriginal: boolean;
  readonly originalBusy: boolean;
  readonly pageMessage: string;
  readonly message: string;
  readonly secondaryActionLabel: string;
}

/** Single source of truth for recovery notice banner and page message projection. */
export function projectSourceRecoveryNotice(snapshot: SourceRecoverySnapshotInput): SourceRecoveryNoticeProjection {
  const original = snapshot.original;
  const blocked = original?.blocked === true;
  const operationId = original?.operationId ?? '';
  const generation = original?.generation ?? 0;
  const canRetry = operationId.length > 0;
  const canRetryOriginal = original?.canRetryOriginal === true;
  const originalBusy = original?.busy === true;
  const pageMessage = blocked && snapshot.recoveryWarning === true ? '' : snapshot.statusMessage;
  const message = original?.message || (snapshot.recoveryWarning === true ? snapshot.statusMessage : '') || '上次操作结果尚未确认';
  const secondaryActionLabel = canRetryOriginal ? '继续原操作' : '';
  return {
    blocked,
    operationId,
    generation,
    canRetry,
    canRetryOriginal,
    originalBusy,
    pageMessage,
    message,
    secondaryActionLabel,
  };
}

export type SourceRowAction = 'check' | 'edit' | 'login' | 'moveGroup' | 'removeGroup' | 'delete';

export interface SourceRowActionState {
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly original?: RulesMutationSnapshot;
  readonly awaitingToggleConfirmation?: boolean;
  readonly catalogReady: boolean;
  readonly detail: boolean;
  readonly group: string;
}

export interface SourceRowActionSource {
  readonly loginUrl?: string;
  readonly hasLoginUi?: boolean;
}

export function sourceHasLogin(source: SourceRowActionSource): boolean {
  return source.hasLoginUi === true || (source.loginUrl?.trim().length ?? 0) > 0;
}

export interface SourceRowActionDecision {
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly label: string;
}

/** Shared visibility, label, and enabled policy for row menu presentation and execution. */
export function sourceRowActionEligibility(
  state: SourceRowActionState,
  source: SourceRowActionSource,
  action: SourceRowAction | string,
): SourceRowActionDecision {
  const writable = !state.busy && !state.blocked;
  const canOpen = !state.busy && (!state.blocked || state.awaitingToggleConfirmation === true);
  switch (action) {
    case 'check':
      return { visible: true, enabled: !state.busy, label: '检测书源' };
    case 'edit':
      return { visible: true, enabled: canOpen, label: '编辑规则' };
    case 'login': {
      const visible = sourceHasLogin(source);
      const original = state.original;
      // The login gateway checks the selected source against this confirmed deletion.
      const awaitingDeletedSourceCleanup = original?.blocked === true && !original.busy &&
        original.method === 'source.delete' && original.confirmation === 'confirmed' && original.writeStage === 'cleanup';
      return { visible, enabled: visible && (canOpen || (!state.busy && awaitingDeletedSourceCleanup)), label: '登录认证' };
    }
    case 'moveGroup': {
      const label = state.detail ? (state.group === 'ungrouped' ? '归组' : '移到其他分组') : '移至分组';
      return { visible: state.catalogReady, enabled: state.catalogReady && writable, label };
    }
    case 'removeGroup': {
      const visible = state.catalogReady && state.detail && state.group !== 'ungrouped';
      return { visible, enabled: visible && writable, label: '移出当前分组' };
    }
    case 'delete':
      return { visible: true, enabled: writable, label: '删除书源' };
    default:
      return { visible: false, enabled: false, label: '' };
  }
}

export type SourceMoreMenuAction = 'subscriptions' | 'groups' | 'batch-check' | 'create' | 'export';

/** Shared enabled policy for header overflow menu presentation and execution. */
export function sourceMoreMenuActionEnabled(
  footer: SourceFooterState,
  hasSources: boolean,
  action: SourceMoreMenuAction,
): boolean {
  if (!sourceFooterEnabled(footer, 'more')) return false;
  switch (action) {
    case 'subscriptions':
    case 'groups':
      return true;
    case 'batch-check':
    case 'export':
      return hasSources;
    case 'create':
      return sourceFooterEnabled(footer, 'create');
  }
}

export interface SourceReviewConflictRef {
  readonly sourceId: string;
}

export interface SourceReviewPolicyInput {
  readonly changes: RuleSourceChange[];
  readonly conflicts: SourceReviewConflictRef[];
}

export interface SourceReviewSelectionPolicy {
  readonly selectableIds: string[];
  readonly defaultSelectedIds: string[];
}

export interface SourceReviewEligibility extends SourceReviewSelectionPolicy {
  readonly conflictIds: string[];
  readonly valid: boolean;
}

const SOURCE_REVIEW_CHANGE_KINDS: readonly RuleSourceChange['kind'][] = [
  'added', 'update', 'conflict', 'removedRemote', 'unchanged', 'localOnly',
];

/**
 * Single eligibility authority for subscription review rows.
 * added/update rows are selectable and default-checked; conflict rows are
 * selectable only when one resolved conflict entry targets that exact conflict
 * change and are never default-checked. Blank, duplicate, unknown or
 * cross-kind entries make the review invalid so callers fail closed.
 */
export function resolveSourceReviewEligibility(review: SourceReviewPolicyInput | undefined): SourceReviewEligibility {
  if (review === undefined) {
    return { selectableIds: [], defaultSelectedIds: [], conflictIds: [], valid: false };
  }
  const changeCounts = new Map<string, number>();
  const changesById = new Map<string, RuleSourceChange>();
  let valid = true;
  for (const row of review.changes) {
    if (row.sourceId.trim().length === 0) {
      valid = false;
      continue;
    }
    if (!SOURCE_REVIEW_CHANGE_KINDS.includes(row.kind)) valid = false;
    changeCounts.set(row.sourceId, (changeCounts.get(row.sourceId) ?? 0) + 1);
    changesById.set(row.sourceId, row);
  }
  const conflictCounts = new Map<string, number>();
  for (const ref of review.conflicts) {
    if (ref.sourceId.trim().length === 0) {
      valid = false;
      continue;
    }
    conflictCounts.set(ref.sourceId, (conflictCounts.get(ref.sourceId) ?? 0) + 1);
  }
  for (const row of review.changes) {
    if (row.sourceId.trim().length > 0 && (changeCounts.get(row.sourceId) ?? 0) !== 1) valid = false;
  }
  for (const ref of review.conflicts) {
    const change = changesById.get(ref.sourceId);
    if (ref.sourceId.trim().length === 0 || (conflictCounts.get(ref.sourceId) ?? 0) !== 1 ||
      (changeCounts.get(ref.sourceId) ?? 0) !== 1 || change === undefined || change.kind !== 'conflict') {
      valid = false;
    }
  }
  const selectableIds: string[] = [];
  const defaultSelectedIds: string[] = [];
  const conflictIds: string[] = [];
  for (const row of review.changes) {
    if (row.sourceId.trim().length === 0 || (changeCounts.get(row.sourceId) ?? 0) !== 1) continue;
    if (row.kind === 'added' || row.kind === 'update') {
      selectableIds.push(row.sourceId);
      defaultSelectedIds.push(row.sourceId);
    } else if (row.kind === 'conflict' && (conflictCounts.get(row.sourceId) ?? 0) === 1) {
      selectableIds.push(row.sourceId);
      conflictIds.push(row.sourceId);
    }
  }
  return { selectableIds, defaultSelectedIds, conflictIds, valid };
}

/** Classifies subscription review rows into selectable vs default-checked source IDs. */
export function sourceReviewSelectionPolicy(review: SourceReviewPolicyInput | undefined): SourceReviewSelectionPolicy {
  const eligibility = resolveSourceReviewEligibility(review);
  return { selectableIds: eligibility.selectableIds, defaultSelectedIds: eligibility.defaultSelectedIds };
}

/** Keeps only IDs selectable in the active review; stale or duplicate selections never apply. */
export function sourceReviewSelectedIds(
  review: SourceReviewPolicyInput | undefined,
  selectedIds: readonly string[],
): string[] {
  if (review === undefined) return [];
  const selectable = new Set<string>(resolveSourceReviewEligibility(review).selectableIds);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of selectedIds) {
    if (!selectable.has(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/** Only the active non-transitioning catalog/group-detail layer may accept input. */
export function resolveSourceCatalogLayerInteractive(
  activePane: string,
  targetPane: 'catalog' | 'group-detail',
  paneMoving: boolean,
): boolean {
  return activePane === targetPane && !paneMoving;
}

export interface SourceFilterSheetLayout {
  readonly maxSurfaceHeight: number;
  readonly listMaxHeight: number;
}

const SOURCE_FILTER_SHEET_INLINE_GAP = 12;
const SOURCE_FILTER_SHEET_INLINE_FOOTER_TOP_PADDING = 8;
const SOURCE_FILTER_SHEET_DOCKED_FOOTER_TOP_PADDING = 12;
const SOURCE_FILTER_SHEET_FOOTER_BUTTON_HEIGHT = 44;

/** Bounds the source filter sheet and its virtualized group List to viewport, safe bottom, font scale, and IME state. */
export function resolveSourceFilterSheetLayout(
  viewportHeight: number,
  bottomSafeInset: number,
  fontScale: number,
  keyboardVisible: boolean = false,
): SourceFilterSheetLayout {
  const safeHeight = Number.isFinite(viewportHeight) && viewportHeight > 0 ? Math.floor(viewportHeight) : 780;
  const safeBottom = Math.max(16, Number.isFinite(bottomSafeInset) && bottomSafeInset > 0 ? Math.floor(bottomSafeInset) : 0);
  const scale = Number.isFinite(fontScale) ? Math.max(1, Math.min(1.4, fontScale)) : 1;
  const reservedChrome = Math.round(320 * scale) + safeBottom + 2;
  const dockedFooterReserve = Math.round(
    (SOURCE_FILTER_SHEET_DOCKED_FOOTER_TOP_PADDING + SOURCE_FILTER_SHEET_FOOTER_BUTTON_HEIGHT) * scale,
  );
  // Inline footer lives inside Column({ space: 12 }) with unscaled top padding 8.
  const inlineFooterReserve =
    SOURCE_FILTER_SHEET_INLINE_GAP +
    SOURCE_FILTER_SHEET_INLINE_FOOTER_TOP_PADDING +
    Math.round(SOURCE_FILTER_SHEET_FOOTER_BUTTON_HEIGHT * scale);
  const inlineExtra = keyboardVisible ? Math.max(0, inlineFooterReserve - dockedFooterReserve) : 0;
  const maxSurfaceHeight = Math.min(safeHeight, Math.max(reservedChrome + 96, Math.round(safeHeight * 0.78)));
  const listMaxHeight = Math.max(0, Math.min(360, maxSurfaceHeight - reservedChrome - inlineExtra));
  return { maxSurfaceHeight, listMaxHeight };
}

export type SourceLoginState = 'unknown' | 'verified' | 'expired';

/** Returns an honest accessibility announcement for a source login pill without guessing unknown state as logged-out. */
export function sourceLoginAccessibilityText(
  sourceName: string,
  loginState: SourceLoginState | undefined,
): string {
  if (loginState === 'verified') return `已登录，打开 ${sourceName} 登录页`;
  if (loginState === 'expired') return `需登录验证，打开 ${sourceName} 登录页`;
  return `登录状态未知，打开 ${sourceName} 登录页`;
}
