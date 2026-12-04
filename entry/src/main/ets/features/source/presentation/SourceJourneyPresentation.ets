import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { BookSource } from '../application/SourceGateway';
import { SourceHost } from '../application/SourceHost';
import type { SourceV9ConfirmedImport } from '../application/SourceV9TransferOwner';
import type { SourceV9ImportedReport } from '../application/SourceV9TransferState';
import type {
  SourceImportCompletion, SourceManagementProjection, SourceManagementStatusKind,
} from '../application/SourceOrchestrator';
import {
  EMPTY_SOURCE_TOOLS_SNAPSHOT, SourceToolsOrchestrator, type SourceToolsSelection, type SourceToolsSnapshot,
} from '../application/SourceToolsOrchestrator';

export interface SourceManagementFilterValues {
  searchQuery: string;
  status: string;
  category: string;
  group: string;
}

export interface SourceManagementScrollState {
  anchorId: string;
  firstIndex: number;
  itemY: number;
  /** Native signed offset includes the negative contentStartOffset at the top. */
  offset: number;
  filterKey: string;
  layoutKey: string;
}

export function sourceManagementFilterKey(filters: SourceManagementFilterValues): string {
  return JSON.stringify([filters.searchQuery, filters.status, filters.category, filters.group]);
}

export function copySourceManagementScroll(value: SourceManagementScrollState | undefined): SourceManagementScrollState | undefined {
  if (value === undefined || !Number.isFinite(value.firstIndex) || value.firstIndex < 0 ||
    !Number.isFinite(value.itemY) || !Number.isFinite(value.offset)) return undefined;
  return { anchorId: value.anchorId, firstIndex: Math.floor(value.firstIndex), itemY: value.itemY,
    offset: value.offset, filterKey: value.filterKey, layoutKey: value.layoutKey };
}

export type SourceToolsEntry = 'header' | 'footer';

export interface SourceManagementViewState {
  searchQuery: string;
  status: string;
  category: string;
  group: string;
  anchorSourceId: string;
  anchorFallbackIndex?: number;
  toolsEntry?: SourceToolsEntry;
  scroll?: SourceManagementScrollState;
}

interface SourceToolsReturn {
  owner: ReaderRuntimeOwner;
  viewState: SourceManagementViewState;
  toolsOpened: boolean;
}

export interface SourceJourneySnapshot {
  readonly sources: BookSource[];
  readonly operation: SourceManagementProjection;
  readonly statusKind: SourceManagementStatusKind;
  readonly statusMessage: string;
  readonly searchActionLabel: string;
  readonly searchActionRevision: number;
  readonly tools: SourceToolsSnapshot;
}

export const EMPTY_SOURCE_JOURNEY: SourceJourneySnapshot = {
  sources: [], operation: { action: 'load', sourceId: '' }, statusKind: 'idle', statusMessage: '',
  searchActionLabel: '', searchActionRevision: 0, tools: EMPTY_SOURCE_TOOLS_SNAPSHOT,
};

interface SourceJourneyPatch {
  sources?: BookSource[];
  operation?: SourceManagementProjection;
  statusKind?: SourceManagementStatusKind;
  statusMessage?: string;
  searchActionLabel?: string;
  searchActionRevision?: number;
  tools?: SourceToolsSnapshot;
}

interface PendingSourceImportSearchAction {
  readonly managementLease: string;
  readonly action: () => void;
  importIdentity?: number;
}

/** One presentation across source management and tools. Both Core operation
 * owners retain their existing transaction and recovery lifetimes. */
export class SourceJourneyPresentation {
  private view: SourceJourneySnapshot = EMPTY_SOURCE_JOURNEY;
  private observer: ((view: SourceJourneySnapshot) => void) | undefined;
  private managementOwner: ReaderRuntimeOwner | undefined;
  private managementLease: string = '';
  private toolsHost: SourceToolsOrchestrator | undefined;
  private toolsLease: string = '';
  private managementViewState: SourceManagementViewState | undefined;
  private toolsReturn: SourceToolsReturn | undefined;
  private searchAction: (() => void) | undefined;
  private pendingSearchAction: PendingSourceImportSearchAction | undefined;
  readonly registry: SourceHost = new SourceHost(
    (sources: BookSource[]): void => {
      if (this.isManagementCurrent(this.managementLease)) this.publish({ sources });
    },
    (statusKind: SourceManagementStatusKind, statusMessage: string): void => {
      if (this.isManagementCurrent(this.managementLease)) this.publish({ statusKind, statusMessage });
    },
    (operation: SourceManagementProjection): void => {
      if (!this.isManagementCurrent(this.managementLease)) return;
      const pending = this.pendingSearchAction;
      if (pending?.importIdentity !== undefined && this.isManagementCurrent(pending.managementLease)) {
        if (operation.action !== 'import' || operation.importIdentity !== pending.importIdentity) {
          this.pendingSearchAction = undefined;
        } else if (operation.receipt?.receipt.fact === 'confirmedCurrent') {
          this.pendingSearchAction = undefined;
          this.searchAction = pending.action;
          this.publish({ operation, searchActionLabel: '重新搜索', searchActionRevision: this.view.searchActionRevision + 1 });
          return;
        }
      }
      this.publish({ operation });
    },
  );

  snapshot(): SourceJourneySnapshot { return this.view; }

  observe(emit: (view: SourceJourneySnapshot) => void): () => void {
    this.observer = emit;
    emit(this.view);
    return (): void => { if (this.observer === emit) this.observer = undefined; };
  }

  managementIdentity(): string { return this.managementLease; }
  toolsIdentity(): string { return this.toolsLease; }

  isManagementCurrent(identity: string): boolean {
    const owner = this.managementOwner;
    return owner !== undefined && identity.length > 0 && this.managementLease === identity &&
      this.registry.isPresentationCurrent(owner, identity);
  }

  management(identity: string): SourceHost | undefined {
    return this.isManagementCurrent(identity) ? this.registry : undefined;
  }

  runtime(identity: string): ReaderRuntimeOwner | undefined {
    return this.isManagementCurrent(identity) ? this.managementOwner : undefined;
  }

  initialManagementViewState(identity: string): SourceManagementViewState | undefined {
    return this.isManagementCurrent(identity) && this.managementViewState !== undefined ? this.copyManagementViewState(this.managementViewState) : undefined;
  }

  retainManagementViewForTools(identity: string, viewState: SourceManagementViewState): boolean {
    const owner = this.managementOwner;
    if (owner === undefined || !this.isManagementCurrent(identity)) return false;
    this.toolsReturn = { owner, viewState: this.copyManagementViewState(viewState), toolsOpened: false };
    return true;
  }

  tools(identity: string): SourceToolsOrchestrator | undefined {
    const host = this.toolsHost;
    return this.toolsLease === identity && host?.isPresentationCurrent(identity) === true ? host : undefined;
  }

  openManagement(owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void {
    if (!current() || this.managementLease === identity) return;
    this.retireManagement();
    const returning = this.toolsReturn;
    this.toolsReturn = undefined;
    this.managementViewState = returning?.owner === owner && returning.toolsOpened ? returning.viewState : undefined;
    // SourceHost emits its retained projection synchronously during binding.
    this.managementOwner = owner;
    this.managementLease = identity;
    if (this.registry.bindPresentation(owner, identity, current)) this.registry.open(identity);
  }

  openTools(owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void {
    if (!current() || this.toolsLease === identity) return;
    const host = SourceToolsOrchestrator.forRuntime(owner);
    if (host === undefined) return;
    this.retireTools();
    const returning = this.toolsReturn;
    if (returning?.owner === owner) returning.toolsOpened = true;
    else this.toolsReturn = undefined;
    this.toolsHost = host;
    this.toolsLease = identity;
    const attached = (): boolean => this.toolsHost === host && this.toolsLease === identity && current();
    host.attachPresentation(identity, (tools: SourceToolsSnapshot): void => {
      if (attached()) this.publish({ tools });
    }, attached);
    host.open(this.view.sources);
  }

  retire(): void {
    // Root retires presentations at each navigation step. Keep a captured
    // handoff across Source → Tools → Source, and drop it if another route
    // takes an additional step before returning to this journey.
    if (this.managementOwner === undefined && this.toolsHost === undefined) this.toolsReturn = undefined;
    this.retireManagement();
    this.retireTools();
  }

  importSources(identity: string, onlineUrl?: string, searchAction?: () => void): void {
    this.retireImportSearchAction(identity);
    this.management(identity)?.importBookSources(onlineUrl, (completion: SourceImportCompletion): void => {
      if (!this.isManagementCurrent(identity)) return;
      const base = completion.refreshWarning ?? `已导入 ${completion.importedCount} 个书源`;
      const message = completion.failureSummary === undefined ? `${base}。` : `${base}，${completion.failureSummary}`;
      this.setImportResult('书源导入完成', message, this.view.statusKind === 'warning' ? 'warning' : 'success', searchAction);
    }, (error: Error): void => {
      if (this.isManagementCurrent(identity)) this.setImportResult('书源导入失败', error.message, 'error');
    }, identity);
  }

  async readBackTransfer(identity: string, reports: SourceV9ImportedReport[], imported?: SourceV9ConfirmedImport,
    searchAction?: () => void): Promise<void> {
    const host = this.management(identity);
    if (host === undefined) return;
    const sourceIds = imported?.sourceIds ?? [];
    let pending: PendingSourceImportSearchAction | undefined;
    if (sourceIds.length > 0) {
      this.retireImportSearchAction(identity);
      if (searchAction !== undefined && this.isManagementCurrent(identity)) {
        pending = { managementLease: identity, action: searchAction };
        this.pendingSearchAction = pending;
      }
    }
    try {
      await host.acceptTransferredReports(reports, sourceIds, identity, (importIdentity: number): void => {
        if (pending !== undefined && this.pendingSearchAction === pending && this.isManagementCurrent(identity)) {
          pending.importIdentity = importIdentity;
        }
      });
    } catch (_) {
      if (this.pendingSearchAction === pending) this.pendingSearchAction = undefined;
    }
  }

  retireImportSearchAction(identity: string): void {
    if (!this.isManagementCurrent(identity)) return;
    this.pendingSearchAction = undefined;
    if (this.searchAction === undefined) return;
    this.searchAction = undefined;
    this.publish({ searchActionLabel: '', searchActionRevision: this.view.searchActionRevision + 1 });
  }

  runSearchAction(identity: string, revision: number): void {
    if (!this.isManagementCurrent(identity) || revision !== this.view.searchActionRevision) return;
    const action = this.searchAction;
    this.searchAction = undefined;
    this.publish({ searchActionLabel: '', searchActionRevision: revision + 1 });
    action?.();
  }

  toolsForSelection(identity: string, selection: SourceToolsSelection): SourceToolsOrchestrator | undefined {
    const host = this.tools(identity);
    return host?.acceptsSelection(selection) === true ? host : undefined;
  }

  requestDelete(identity: string, selected: SourceToolsSelection, show: (count: number,
    confirm: () => void, current: () => boolean) => void): void {
    const selection: SourceToolsSelection = { sourceIds: selected.sourceIds.slice(),
      sourceListRevision: selected.sourceListRevision, selectionRevision: selected.selectionRevision,
      query: selected.query, isScopeCurrent: selected.isScopeCurrent };
    const host = this.toolsForSelection(identity, selection);
    if (host === undefined) return;
    const current = (): boolean => this.toolsForSelection(identity, selection) === host;
    show(selection.sourceIds.length, (): void => {
      if (!current()) return;
      const accepted = host.consumeSelection(selection.sourceIds);
      if (accepted.length > 0) host.deleteSelected(accepted);
    }, current);
  }

  private copyManagementViewState(value: SourceManagementViewState): SourceManagementViewState {
    return { searchQuery: value.searchQuery, status: value.status, category: value.category, group: value.group,
      anchorSourceId: value.anchorSourceId, anchorFallbackIndex: value.anchorFallbackIndex,
      toolsEntry: value.toolsEntry, scroll: copySourceManagementScroll(value.scroll) };
  }

  private retireManagement(): void {
    this.pendingSearchAction = undefined;
    this.searchAction = undefined;
    this.registry.detachPresentation(this.managementLease);
    this.managementLease = '';
    this.managementOwner = undefined;
    this.managementViewState = undefined;
    if (this.view.searchActionLabel.length > 0) {
      this.publish({ searchActionLabel: '', searchActionRevision: this.view.searchActionRevision + 1 });
    }
  }

  private retireTools(): void {
    this.toolsHost?.detachPresentation(this.toolsLease);
    this.toolsHost = undefined;
    this.toolsLease = '';
  }

  private setImportResult(title: string, message: string, statusKind: SourceManagementStatusKind,
    searchAction?: () => void): void {
    this.searchAction = searchAction;
    this.publish({ statusKind, statusMessage: `${title}：${message}`,
      searchActionLabel: searchAction === undefined ? '' : '重新搜索',
      searchActionRevision: this.view.searchActionRevision + (searchAction === undefined ? 1 : 2) });
  }

  private publish(patch: SourceJourneyPatch): void {
    const view = this.view;
    this.view = {
      sources: patch.sources ?? view.sources,
      operation: patch.operation ?? view.operation,
      statusKind: patch.statusKind ?? view.statusKind,
      statusMessage: patch.statusMessage ?? view.statusMessage,
      searchActionLabel: patch.searchActionLabel ?? view.searchActionLabel,
      searchActionRevision: patch.searchActionRevision ?? view.searchActionRevision,
      tools: patch.tools ?? view.tools,
    };
    this.observer?.(this.view);
  }
}
