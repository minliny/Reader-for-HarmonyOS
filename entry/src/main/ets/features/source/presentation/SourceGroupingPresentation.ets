import type {
  BookSource,
  SourceGroupAction,
  SourceGroupCatalogData,
  SourceGroupRecord,
} from '../../../common/SourceContracts';
import {
  createSourceGroupCountsCache,
  filterSourceGroups,
  resolveSourceGroupDraft,
  sourceGroupAvailable,
  type SourceCatalogRowData,
  type SourceGroupCountSummary,
  type SourceGroupDraftDecision,
} from '../application/SourceCatalogPolicy';
import type {
  SourceGroupMutationRequest,
  SourceManagementSnapshot,
  SourceToggleBatchResult,
} from '../application/SourceOrchestrator';
import {
  buildSourceGroupMutationRequest,
  syncSourceSelectionAfterBatchToggle,
} from './SourceBatchPolicy';

/** Owns catalog grouping, explicit ungrouped/empty scopes, group drafts and batch selection. */
@Observed
export class SourceGroupingPresentation {
  group: string = '';
  groupQuery: string = '';
  groupPanel: boolean = false;
  quickGroupCreateOpen: boolean = false;
  reopenFilterAfterQuickGroup: boolean = false;
  quickGroupDraft: string = '';
  quickGroupError: string = '';
  groupDraft: string = '';
  addingGroupMembers: boolean = false;
  batch: boolean = false;
  selection: string[] = [];
  private readonly groupCounts = createSourceGroupCountsCache();

  filteredGroups(catalog: SourceGroupCatalogData | undefined): SourceGroupRecord[] {
    return filterSourceGroups(catalog, this.groupQuery);
  }

  setGroupQuery(value: string): void {
    this.groupQuery = value;
  }

  groupSummary(sources: BookSource[], catalog: SourceGroupCatalogData | undefined): SourceGroupCountSummary {
    return this.groupCounts(sources, catalog);
  }

  groupFilterRowEnabled(catalog: SourceGroupCatalogData | undefined, groupId: string, busy: boolean): boolean {
    return !busy && sourceGroupAvailable(catalog, groupId);
  }

  canOpenGroupEditor(catalog: SourceGroupCatalogData | undefined, groupId: string,
    busy: boolean, blocked: boolean): boolean {
    return !busy && catalog !== undefined && !blocked && sourceGroupAvailable(catalog, groupId);
  }

  openGroupPanel(): void {
    this.quickGroupError = '';
    this.groupPanel = true;
  }

  closeGroupPanel(): void {
    this.quickGroupError = '';
    this.groupPanel = false;
  }

  chooseGroup(catalog: SourceGroupCatalogData | undefined, group: string, accepted: boolean): boolean {
    if (!this.groupPanel || !accepted || !sourceGroupAvailable(catalog, group)) return false;
    if (this.group === group) return false;
    this.group = group;
    return true;
  }

  openGroupDetail(catalog: SourceGroupCatalogData | undefined, groupId: string, accepted: boolean): boolean {
    if (!accepted || !sourceGroupAvailable(catalog, groupId)) return false;
    if (this.batch) this.editGroupMembers(false);
    this.group = groupId;
    return true;
  }

  clearGroupFilter(): void {
    this.group = '';
  }

  openGroupEditorDraft(draft: string): void {
    this.groupDraft = draft;
  }

  setGroupDraft(value: string): void {
    this.groupDraft = value;
  }

  clearGroupEditorDraft(): void {
    this.groupDraft = '';
  }

  groupDraftDecision(catalog: SourceGroupCatalogData | undefined,
    editingGroup: string | undefined): SourceGroupDraftDecision {
    if (editingGroup === undefined) return { name: '', error: '', canSave: false };
    return resolveSourceGroupDraft(this.groupDraft, catalog?.groups ?? [], editingGroup);
  }

  quickGroupDraftDecision(catalog: SourceGroupCatalogData | undefined): SourceGroupDraftDecision {
    return resolveSourceGroupDraft(this.quickGroupDraft, catalog?.groups ?? []);
  }

  setQuickGroupDraft(value: string): void {
    this.quickGroupDraft = value;
  }

  openQuickGroupCreate(prefill: string, catalog: SourceGroupCatalogData | undefined,
    accepted: boolean, busy: boolean, blocked: boolean): boolean {
    if (!accepted || !this.canOpenGroupEditor(catalog, '', busy, blocked)) return false;
    this.reopenFilterAfterQuickGroup = this.groupPanel;
    this.groupPanel = false;
    this.quickGroupDraft = prefill;
    this.quickGroupError = '';
    this.quickGroupCreateOpen = true;
    return true;
  }

  closeQuickGroupCreate(pane: string): boolean {
    this.quickGroupCreateOpen = false;
    this.quickGroupError = '';
    const reopen = this.reopenFilterAfterQuickGroup;
    this.reopenFilterAfterQuickGroup = false;
    if (reopen && pane === 'catalog') this.groupPanel = true;
    return reopen;
  }

  editGroupMembers(adding: boolean): void {
    this.addingGroupMembers = adding;
    this.batch = adding;
    this.selection = [];
  }

  beginBatch(): void {
    this.batch = true;
    this.selection = [];
  }

  toggleSelected(id: string): void {
    this.selection = this.selection.includes(id)
      ? this.selection.filter((item: string): boolean => item !== id)
      : this.selection.concat([id]);
  }

  toggleAll(visibleIds: string[]): void {
    const allSelected = visibleIds.length > 0 && this.selection.length >= visibleIds.length;
    this.selection = allSelected ? [] : visibleIds.slice();
  }

  setSelection(ids: string[]): void {
    this.selection = ids.slice();
  }

  syncSelection(selected: string[]): void {
    if (selected.length === this.selection.length &&
      selected.every((id: string, index: number): boolean => id === this.selection[index])) return;
    this.selection = selected;
  }

  syncAfterBatchToggle(result: SourceToggleBatchResult, rows: SourceCatalogRowData[], targetEnabled: boolean): void {
    this.selection = syncSourceSelectionAfterBatchToggle(this.selection, result, rows, targetEnabled);
  }

  buildMutation(action: SourceGroupAction, snapshot: SourceManagementSnapshot, sourceIds: readonly string[],
    groupId?: string, nameDraft?: string): SourceGroupMutationRequest | undefined {
    return buildSourceGroupMutationRequest(action, snapshot, sourceIds, groupId, nameDraft);
  }
}
