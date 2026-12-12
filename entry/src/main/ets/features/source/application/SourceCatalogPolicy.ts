import type { BookSource, SourceGroupCatalogData, SourceImportCandidate } from '../../../common/SourceContracts';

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
    old.blocked !== next.blocked || old.scheme !== next.scheme ||
    a.enabled !== b.enabled || a.name !== b.name || a.category !== b.category || a.group !== b.group ||
    a.baseUrl !== b.baseUrl || a.loginUrl !== b.loginUrl || a.lastCheckSummary !== b.lastCheckSummary ||
    a.checkState !== b.checkState || a.sourceVersion !== b.sourceVersion;
}

export function sourceGroupAvailable(catalog: SourceGroupCatalogData | undefined, group: string): boolean {
  if (group === '') return true;
  return catalog !== undefined && (group === 'ungrouped' || catalog.groups.some((row): boolean => row.groupId === group));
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
  scheme: string): SourceCatalogProjection {
  const result: SourceCatalogProjection = { rows: [], selected: [], enable: [], disable: [] };
  if (!sourceGroupAvailable(catalog, filter.group)) return result;
  const query = filter.query.trim().toLocaleLowerCase();
  const members = new Set<string>();
  for (const member of catalog?.memberships ?? []) {
    if (filter.group === 'ungrouped' ? member.groupId.length > 0 : member.groupId === filter.group) {
      members.add(member.sourceId);
    }
  }
  const selectedIds = new Set(selection);
  for (const source of sources) {
    if (query && ![source.name, source.baseUrl, source.group ?? ''].some((value: string): boolean =>
      value.toLocaleLowerCase().includes(query))) continue;
    if ((filter.status === 1 && !source.enabled) || (filter.status === 2 && source.enabled) ||
      (filter.status === 3 && source.checkState !== 'failed') ||
      (filter.status === 4 && (source.checkState ?? 'unchecked') !== 'unchecked')) continue;
    if ((filter.type === 1 && source.category !== 'novel') || (filter.type === 2 && source.category !== 'comic')) continue;
    if (filter.group && members.has(source.sourceId) === (filter.adding || filter.group === 'ungrouped')) continue;
    const selected = selectedIds.has(source.sourceId);
    result.rows.push({ source, selected, batch, busy, blocked, scheme });
    if (selected) {
      result.selected.push(source.sourceId);
      (source.enabled ? result.disable : result.enable).push(source.sourceId);
    }
  }
  return result;
}

export function sourceVisibleSelection(rows: SourceCatalogRowData[], invert: boolean): string[] {
  return rows.filter((row: SourceCatalogRowData): boolean => !invert || !row.selected)
    .map((row: SourceCatalogRowData): string => row.source.sourceId);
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

export type SourceFooterAction = 'batch' | 'import' | 'create' | 'more' | 'all' | 'invert' | 'cancel' |
  'enable' | 'disable' | 'group' | 'check' | 'export' | 'delete' | 'add' | 'remove';

export interface SourceFooterState {
  batch: boolean;
  detail: boolean;
  adding: boolean;
  ungrouped: boolean;
  busy: boolean;
  blocked: boolean;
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
    return (action === 'import' || action === 'create') && !state.blocked && state.catalogReady;
  }
  if (action === 'cancel') return true;
  if (action === 'all') return state.visible > state.selected;
  if (action === 'invert') return state.visible > 0;
  if (state.selected <= 0 || state.selected > state.visible) return false;
  if (state.adding) return action === 'add' && state.detail && !state.ungrouped && state.catalogReady && !state.blocked;
  if (action === 'group') return state.catalogReady && !state.blocked;
  if (state.detail) return action === 'remove' && !state.ungrouped && state.catalogReady && !state.blocked;
  // Diagnostics keep the gateway's write barrier and never settle a pending configuration change.
  if (action === 'export' || action === 'check') return true;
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
  selected: boolean;
}

export function sourceGroupRows(catalog: SourceGroupCatalogData | undefined, selected: string = ''): SourceGroupListRow[] {
  const counts = new Map<string, number>();
  for (const member of catalog?.memberships ?? []) {
    counts.set(member.groupId, (counts.get(member.groupId) ?? 0) + 1);
  }
  return (catalog?.groups ?? []).map((group): SourceGroupListRow => ({
    groupId: group.groupId, name: group.name, count: counts.get(group.groupId) ?? 0,
    selected: group.groupId === selected,
  }));
}

export function sourceGroupKey(group: SourceGroupListRow): string {
  return 'group:' + group.groupId;
}

export function sourceGroupChanged(old: SourceGroupListRow, next: SourceGroupListRow): boolean {
  return old.name !== next.name || old.count !== next.count || old.selected !== next.selected;
}
