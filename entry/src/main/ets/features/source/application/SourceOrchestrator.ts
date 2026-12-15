import { ReaderCoreRequestError, type JsonObject } from '@reader/core-harmony';
import { RulesManagementGateway, type ManagedRuleSubscription, type RuleSourceSubscriptionPreview, type RuleSourceChange, type RuleSubscriptionDraft, type RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import {
  assertInteractiveLoginUrl,
  isLoginCancelledError,
  sourceLoginPageUrl,
  SourceLoginSession,
  type SourceLoginFormState,
} from '../../../common/SourceLoginSession';
import type { SourceLoginSubmission } from '../../../common/SourceLoginContracts';
import { requireNewSource, sourceDeleteVersionCurrent, sourceGroupNameError,
  type SourceDeleteRequest } from './SourceCatalogPolicy';
import {
  SourceCheckSession,
  type SourceCheckRunContext,
  type SourceCheckRunOptions,
} from './SourceCheckSession';
import { SourceGateway, type BookSource, type SourceCheckOutcome, type SourceGroupAction, type SourceGroupCatalogData,
  type SourceGroupMutateParams, type SourceGroupedImportOutcome, type SourceGroupedImportPlan, type SourceImportCandidate,
  type SourceImportGroupStrategy, type SourceImportGroupTarget, type SourceImportSummary } from './SourceGateway';

export type SourceManagementStatusKind = 'idle' | 'loading' | 'success' | 'warning' | 'error';

export interface SourceManagementSnapshot {
  readonly sources: BookSource[];
  readonly catalog?: SourceGroupCatalogData;
  readonly subscriptions: ManagedRuleSubscription[];
  readonly subscriptionsLoading: boolean;
  readonly subscriptionsLoaded: boolean;
  readonly original?: RulesMutationSnapshot;
  readonly statusKind: SourceManagementStatusKind;
  readonly statusMessage: string;
  readonly statusRevision?: number;
  readonly readGeneration?: number;
  readonly listReadFailed?: boolean;
  readonly subscriptionListReadFailed?: boolean;
  /** A recovery warning belongs to the original notice, not the list's error slot. */
  readonly recoveryWarning?: boolean;
  readonly revision: number;
}

export interface SourceV9CheckOptions {
  mode: 'search' | 'explore';
  levels: string[];
  keyword: string;
}

export interface SourceToggleBatchResult {
  readonly updatedIds: string[];
  readonly updatedVersions?: Record<string, string>;
  readonly failedCount: number;
  readonly blocked: boolean;
  readonly errorMessage?: string;
}

export interface SourceSubscriptionReview {
  subscription: ManagedRuleSubscription;
  changes: RuleSourceChange[];
  plan?: RuleSourceSubscriptionPreview;
  conflicts: SourceSubscriptionConflict[];
}

export interface SourceCommitImportRequest {
  readonly candidates: SourceImportCandidate[];
  readonly includedIndexes: number[];
  readonly strategy: SourceImportGroupStrategy;
  readonly groupId?: string;
  readonly groupName?: string;
  readonly creating?: boolean;
  readonly subscribe?: boolean;
  readonly subscriptionName?: string;
  readonly subscriptionUrl?: string;
}

export type SourceSubscriptionBaselineStatus = 'confirmed' | 'partial' | 'pending' | 'preserved';

export interface SourceCommitImportOutcome {
  readonly outcome: SourceGroupedImportOutcome;
  readonly warningMessage?: string;
  readonly subscriptionSaved?: boolean;
  readonly subscriptionBaselineStatus?: SourceSubscriptionBaselineStatus;
  readonly subscriptionListReadFailed?: boolean;
}

export interface SourceGroupMutationRequest {
  readonly action: SourceGroupAction;
  readonly groupId?: string;
  readonly nameDraft?: string;
  readonly sourceIds?: string[];
}

export interface SourceSubscriptionPreviewBatchResult {
  readonly reviews: SourceSubscriptionReview[];
  readonly errorMessage: string;
}

interface SourceSubscriptionConflict {
  sourceId: string;
  candidate: JsonObject;
  expectedVersion: string;
}

export const EMPTY_SOURCE_MANAGEMENT: SourceManagementSnapshot = {
  sources: [], subscriptions: [], subscriptionsLoading: false, subscriptionsLoaded: false,
  statusKind: 'idle', statusMessage: '', readGeneration: 0, listReadFailed: false,
  subscriptionListReadFailed: false, revision: 0,
};

interface SourceStatusOrigin {
  recoveryWarning?: boolean;
  catalogWarning?: boolean;
  subscriptionLoadError?: boolean;
}
interface SourceReloadOptions {
  readonly preserveExistingStatusOnError?: boolean;
}
interface SourceSubscriptionReadOptions {
  readonly explicitActionRevision?: number;
  readonly confirmedMessage?: string;
  readonly preserveExistingStatusOnError?: boolean;
}
interface SourceSubscriptionSaveResult {
  readonly saved: boolean;
  readonly baselineStatus?: SourceSubscriptionBaselineStatus;
  readonly listReadError?: string;
}
interface InternalSaveResult {
  readonly message: string;
  readonly baselineStatus: SourceSubscriptionBaselineStatus;
  readonly statusKind: 'success' | 'warning';
}
interface SourceMutationSpec {
  readonly message: string;
  readonly statusKind?: 'success' | 'warning';
}
interface SourceMutationOutcome<T> {
  readonly value: T;
  readonly actionRevision: number;
}
type SourceReadOutcome = 'committed' | 'superseded' | 'failed' | 'exited';
interface PendingToggleRefresh {
  readonly lease: SourceLease;
  readonly actionRevision: number;
  readonly updatedCount: number;
  readonly suppressSuccessStatus: boolean;
}
interface SourceStatus extends SourceStatusOrigin {
  kind: SourceManagementStatusKind;
  message: string;
}

interface SourceLease {
  identity: string;
  active: () => boolean;
  emit: (snapshot: SourceManagementSnapshot) => void;
}

interface SourceRecoveryIntent {
  operationId: string;
  generation: number;
  retry: boolean;
  visible: () => boolean;
}

interface PendingGroupedImport {
  id: string;
  plan: SourceGroupedImportPlan;
}

// Host admissions use a serial lane. Accepted writes settle in Core even
// after a page leaves; queued intents still require their original lease.
export class SourceOrchestrator {
  private static readonly owners = new WeakMap<ReaderRuntimeOwner, SourceOrchestrator>();
  private readonly gateway: SourceGateway;
  private readonly rules: RulesManagementGateway;
  private readonly writes = new AsyncSerialLane();
  private readonly loginSession = new SourceLoginSession();
  private lease: SourceLease | undefined;
  private unsubscribe: (() => void) | undefined;
  private readGeneration: number = 0;
  private explicitActionRevision: number = 0;
  private catalogGeneration: number = 0;
  private subscriptionGeneration: number = 0;
  private snapshot: SourceManagementSnapshot = EMPTY_SOURCE_MANAGEMENT;
  private pendingImport: PendingGroupedImport | undefined;
  private prewarmRead: Promise<BookSource[]> | undefined;
  private prewarmRevision: number = -1;
  private status: SourceStatus = { kind: 'idle', message: '' };
  private listReadError?: string;
  private scheduledRefresh: number | undefined = undefined;
  private pendingToggleRefresh: PendingToggleRefresh | undefined = undefined;
  private checkSessionInstance: SourceCheckSession | undefined = undefined;
  private readonly owner: ReaderRuntimeOwner;

  constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.gateway = new SourceGateway(owner);
    this.rules = new RulesManagementGateway(owner);
    registerLibraryActivationCacheReset((): void => {
      this.resetLibraryScopedState();
    }, owner);
    readerForegroundWork(owner).onClose((): void => {
      this.checkSessionInstance?.shutdown();
      this.checkSessionInstance = undefined;
    });
  }

  private resetLibraryScopedState(): void {
    this.prewarmRead = undefined;
    this.prewarmRevision = -1;
    this.pendingImport = undefined;
    this.status = { kind: 'idle', message: '' };
    this.listReadError = undefined;
    this.pendingToggleRefresh = undefined;
    this.snapshot = EMPTY_SOURCE_MANAGEMENT;
    this.readGeneration += 1;
    this.catalogGeneration += 1;
    this.subscriptionGeneration += 1;
    this.clearScheduledRefresh();
    this.loginSession.retire();
    this.checkSessionInstance?.retire('retired');
    this.checkSessionInstance = undefined;
    this.lease?.emit(this.snapshot);
  }

  checkSession(): SourceCheckSession {
    if (this.checkSessionInstance === undefined || this.checkSessionInstance.snapshot().retired) {
      this.checkSessionInstance = new SourceCheckSession({
        isHostCurrent: (): boolean => ReaderRuntimeOwner.isCurrent(this.owner),
        runner: {
          checkSource: async (
            source: BookSource,
            options: SourceCheckRunOptions,
            context: SourceCheckRunContext,
          ): Promise<SourceCheckOutcome | undefined> => {
            if (!context.isCurrent()) return undefined;
            const outcome = await this.gateway.checkSource(
              source.sourceId,
              context.isCurrent,
              options.keyword,
              options.mode,
              options.levels,
              180000,
              context.onStage,
            );
            return context.isCurrent() ? outcome : undefined;
          },
          onRunCompleted: async (): Promise<void> => {
            const lease = this.lease;
            if (lease !== undefined && this.isCurrent(lease.identity)) {
              await this.reload(lease.identity);
            }
          },
        },
      });
    }
    return this.checkSessionInstance;
  }

  static forRuntime(owner: ReaderRuntimeOwner): SourceOrchestrator | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    let host = SourceOrchestrator.owners.get(owner);
    if (host === undefined) {
      host = new SourceOrchestrator(owner);
      SourceOrchestrator.owners.set(owner, host);
    }
    return host;
  }

  current(): SourceManagementSnapshot { return this.snapshot; }

  showError(message: string): void { this.publishUserStatus('error', message); }

  async prewarm(): Promise<void> {
    if (this.prewarmRead !== undefined || this.snapshot.revision > 0) return;
    this.prewarmRevision = this.owner.sourceManagementCatalogRevision();
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner);
    void this.writes.enqueue(async (): Promise<void> => {
      if (current()) await this.gateway.recoverDeletedSourceCookies(current);
    }).catch((): void => { /* The next attached recovery retries cookie cleanup. */ });
    const work = this.gateway.loadSources(undefined, true, current);
    this.prewarmRead = work;
    try { await work; }
    catch (_) { /* Opening performs its own read when prewarming fails. */ }
    finally { if (this.prewarmRead === work && this.lease !== undefined) this.prewarmRead = undefined; }
  }

  attach(identity: string, active: () => boolean, emit: (snapshot: SourceManagementSnapshot) => void): void {
    this.detach(this.lease?.identity ?? '');
    const attachRevision = this.explicitActionRevision;
    const lease: SourceLease = { identity, active, emit };
    this.lease = lease;
    this.unsubscribe = this.owner.observeSourceManagementChanges((): void => {
      if (!this.isCurrent(identity)) return;
      this.clearScheduledRefresh();
      const scheduledRevision = this.explicitActionRevision;
      this.scheduledRefresh = setTimeout((): void => {
        this.scheduledRefresh = undefined;
        void this.reload(identity, scheduledRevision);
      }, 150);
    });
    emit(this.snapshot);
    void this.reload(identity);
    void this.refreshCatalog(identity, true, attachRevision);
    void this.writes.enqueue((): Promise<void> => this.runLoadOriginal(lease, attachRevision));
  }

  detach(identity: string): void {
    if (this.lease?.identity !== identity) return;
    this.lease = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.clearScheduledRefresh();
    this.pendingToggleRefresh = undefined;
    this.loginSession.retire();
    ++this.readGeneration;
    ++this.catalogGeneration;
    ++this.subscriptionGeneration;
    if (this.snapshot.subscriptionsLoading) {
      this.snapshot = { ...this.snapshot, subscriptionsLoading: false };
    }
  }

  private clearScheduledRefresh(): void {
    if (this.scheduledRefresh !== undefined) {
      clearTimeout(this.scheduledRefresh);
      this.scheduledRefresh = undefined;
    }
  }

  isCurrent(identity: string): boolean {
    return this.lease?.identity === identity && this.lease.active() && ReaderRuntimeOwner.isCurrent(this.owner);
  }

  private async readSourcesSnapshot(identity: string, generation: number): Promise<BookSource[]> {
    const current = (): boolean => this.isCurrent(identity) && this.readGeneration === generation;
    const warm = this.owner.sourceManagementCatalogRevision() === this.prewarmRevision ? this.prewarmRead : undefined;
    this.prewarmRead = undefined;
    if (warm !== undefined) {
      try {
        const warmSources = await warm;
        if (current() && this.owner.sourceManagementCatalogRevision() !== this.prewarmRevision) {
          return await this.gateway.loadSources(undefined, true, current);
        }
        return warmSources;
      } catch (_) {
        return await this.gateway.loadSources(undefined, true, current);
      }
    }
    return await this.gateway.loadSources(undefined, true, current);
  }

  async reload(identity: string, explicitActionRevision: number = this.explicitActionRevision,
    options?: SourceReloadOptions): Promise<void> {
    await this.performReload(identity, explicitActionRevision, options);
  }

  private classifyReloadAbort(lease: SourceLease, identity: string, generation: number): 'exited' | 'superseded' | undefined {
    if (this.lease !== lease || !this.isCurrent(identity)) {
      if (this.pendingToggleRefresh?.lease === lease) this.pendingToggleRefresh = undefined;
      return 'exited';
    }
    if (this.readGeneration !== generation) return 'superseded';
    return undefined;
  }

  private async performReload(
    identity: string,
    explicitActionRevision: number = this.explicitActionRevision,
    options?: SourceReloadOptions,
  ): Promise<SourceReadOutcome> {
    const lease = this.lease;
    if (lease === undefined || !this.isCurrent(identity)) return 'exited';
    const generation = ++this.readGeneration;
    if (this.snapshot.revision === 0 && this.status.kind === 'idle') this.publish('loading', '');
    try {
      const sources = await this.readSourcesSnapshot(identity, generation);
      const aborted = this.classifyReloadAbort(lease, identity, generation);
      if (aborted !== undefined) return aborted;
      this.commitReloadSuccess(identity, sources);
      return 'committed';
    } catch (error) {
      const aborted = this.classifyReloadAbort(lease, identity, generation);
      if (aborted !== undefined) return aborted;
      this.handleReloadFailure(error, explicitActionRevision, options);
      return 'failed';
    }
  }

  private consumePendingToggleRefresh(): PendingToggleRefresh | undefined {
    const pending = this.pendingToggleRefresh;
    if (pending === undefined) return undefined;
    this.pendingToggleRefresh = undefined;
    if (pending.lease !== this.lease || pending.actionRevision !== this.explicitActionRevision) {
      return undefined;
    }
    return pending;
  }

  private commitReloadSuccess(identity: string, sources: BookSource[]): void {
    this.listReadError = undefined;
    const pending = this.consumePendingToggleRefresh();
    if (pending !== undefined && !pending.suppressSuccessStatus) {
      this.explicitActionRevision++;
      this.publish('success', `已更新 ${pending.updatedCount} 个书源`, sources);
    } else if (this.status.kind === 'loading') {
      this.publish('idle', '', sources);
    } else {
      this.publishSnapshot(sources);
    }
    this.observe('source.readback', identity, sources.length);
  }

  private handleReloadFailure(
    error: unknown,
    explicitActionRevision: number,
    options?: SourceReloadOptions,
  ): void {
    if (this.explicitActionRevision !== explicitActionRevision || options?.preserveExistingStatusOnError === true) {
      return;
    }
    const pending = this.consumePendingToggleRefresh();
    const raw = errorMessageOf(error);
    this.listReadError = pending !== undefined
      ? `已更新 ${pending.updatedCount} 个书源，列表刷新失败：${raw}`
      : raw;
    this.publishSnapshot();
  }

  async refreshCatalog(identity: string, preserveListError: boolean = false,
    explicitActionRevision: number = this.explicitActionRevision): Promise<void> {
    const generation = ++this.catalogGeneration;
    const current = (): boolean => this.isCurrent(identity) && this.catalogGeneration === generation;
    if (!current()) return;
    try {
      const catalog = await this.gateway.loadSourceGroupCatalog(current);
      if (current()) {
        if (this.status.catalogWarning === true) this.status = { kind: 'idle', message: '' };
        this.snapshot = { ...this.snapshot, catalog };
        this.publishSnapshot();
      }
    } catch (error) {
      if (current() && this.explicitActionRevision === explicitActionRevision &&
        this.status.recoveryWarning !== true && (!preserveListError || this.listReadError === undefined))
        this.publish('warning', errorMessageOf(error), undefined, { catalogWarning: true });
    }
  }

  private resolveExpectedSourceVersion(id: string, expectedSourceVersions?: Record<string, string>): string | undefined {
    const currentRaw = this.snapshot.sources.find((row: BookSource): boolean => row.sourceId === id)?.sourceVersion?.trim();
    const callerRaw = expectedSourceVersions?.[id]?.trim();
    const current = currentRaw !== undefined && currentRaw.length > 0 ? currentRaw : undefined;
    const caller = callerRaw !== undefined && callerRaw.length > 0 ? callerRaw : undefined;
    if (caller !== undefined && current !== undefined && caller !== current) {
      throw new Error('SOURCE_VERSION_DRIFT');
    }
    return caller ?? current;
  }

  private applyConfirmedSourceToggle(
    updatedIds: readonly string[],
    enabled: boolean,
    updatedVersions: Record<string, string>,
  ): void {
    if (updatedIds.length === 0) return;
    const idSet = new Set<string>(updatedIds);
    let changed = false;
    const nextSources = this.snapshot.sources.map((source: BookSource): BookSource => {
      if (!idSet.has(source.sourceId)) return source;
      const nextVersion = updatedVersions[source.sourceId] ?? source.sourceVersion;
      if (source.enabled === enabled && source.sourceVersion === nextVersion) return source;
      changed = true;
      return { ...source, enabled, sourceVersion: nextVersion };
    });
    if (changed) {
      this.snapshot = { ...this.snapshot, sources: nextSources, revision: this.snapshot.revision + 1 };
      this.checkSessionInstance?.updateSources(nextSources);
    }
  }

  private formatToggleError(error: unknown): string {
    const raw = errorMessageOf(error);
    if (raw === 'SOURCE_VERSION_DRIFT') return raw;
    if (error instanceof ReaderCoreRequestError && error.event.error.details?.['reason'] === 'sourceVersionConflict') {
      return '书源规则已变化（SOURCE_VERSION_DRIFT），请刷新列表后重试';
    }
    return raw;
  }

  async setEnabled(identity: string, sourceIds: string[], enabled: boolean,
    suppressSuccessStatus: boolean = false,
    expectedSourceVersions?: Record<string, string>): Promise<SourceToggleBatchResult> {
    const uniqueIds = Array.from(new Set(sourceIds));
    return this.writes.enqueue(async (): Promise<SourceToggleBatchResult> => {
      const current = (): boolean => this.isCurrent(identity);
      if (!current()) return { updatedIds: [], failedCount: 0, blocked: false };
      const updatedIds: string[] = [];
      const updatedVersions: Record<string, string> = {};
      try {
        for (const id of uniqueIds) {
          if (!current()) break;
          const expectedSourceVersion = this.resolveExpectedSourceVersion(id, expectedSourceVersions);
          const confirmedVersion = await this.gateway.updateSource(id, { enabled, expectedSourceVersion }, current);
          updatedIds.push(id);
          if (typeof confirmedVersion === 'string' && confirmedVersion.trim().length > 0) {
            updatedVersions[id] = confirmedVersion.trim();
          }
          if (current()) {
            this.clearScheduledRefresh();
            this.pendingToggleRefresh = undefined;
            this.applyConfirmedSourceToggle([id], enabled, updatedVersions);
            this.listReadError = undefined;
            this.publish('idle', '');
          }
        }
        if (current()) {
          this.observe('source.toggle', identity, updatedIds.length);
          this.clearScheduledRefresh();
          const activeLease = this.lease;
          if (activeLease !== undefined) {
            const actionRevision = ++this.explicitActionRevision;
            this.listReadError = undefined;
            const pending: PendingToggleRefresh = {
              lease: activeLease,
              actionRevision,
              updatedCount: updatedIds.length,
              suppressSuccessStatus,
            };
            this.pendingToggleRefresh = pending;
            const outcome = await this.performReload(identity, actionRevision);
            if (outcome !== 'superseded' && this.pendingToggleRefresh === pending) {
              this.pendingToggleRefresh = undefined;
            }
          }
        }
        const result: SourceToggleBatchResult = { updatedIds, failedCount: 0, blocked: false };
        if (Object.keys(updatedVersions).length > 0) {
          return { ...result, updatedVersions };
        }
        return result;
      } catch (error) {
        const blocked = this.gateway.originalMutationSnapshot()?.blocked === true;
        const message = this.formatToggleError(error);
        if (current()) {
          this.publishUserStatus(blocked ? 'warning' : 'error', message, blocked);
          if (updatedIds.length > 0) {
            this.clearScheduledRefresh();
            await this.reload(identity, this.explicitActionRevision, { preserveExistingStatusOnError: true });
          }
        }
        const failureResult: SourceToggleBatchResult = {
          updatedIds,
          failedCount: Math.max(1, uniqueIds.length - updatedIds.length),
          blocked,
          errorMessage: message,
        };
        if (Object.keys(updatedVersions).length > 0) {
          return { ...failureResult, updatedVersions };
        }
        return failureResult;
      }
    });
  }

  async deleteSources(identity: string, request: SourceDeleteRequest): Promise<void> {
    const lease = this.lease;
    await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      const valid = (): boolean => this.lease === lease && current() &&
        sourceDeleteVersionCurrent(request, this.snapshot.revision, this.snapshot.catalog);
      if (!valid()) throw new Error('书源或分组已变化，请重新选择');
      const result = await this.gateway.deleteSources(Array.from(new Set(request.ids)), valid);
      return `已删除 ${result.deletedCount} 个书源` +
        (result.cookieCleanupFailures > 0 ? `，${result.cookieCleanupFailures} 个登录会话待清理` : '');
    }, true);
  }

  async editGroup(identity: string, request: SourceGroupMutationRequest): Promise<boolean> {
    return (await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      const catalog = this.snapshot.catalog;
      if (catalog === undefined) throw new Error('请先读取分组目录');
      const action = request.action;
      let name: string | undefined;
      if (action === 'create' || action === 'rename') {
        name = (request.nameDraft ?? '').trim();
        if (name.length === 0) throw new Error('请输入分组名称');
        const nameError = sourceGroupNameError(name, catalog.groups, action === 'rename' ? request.groupId : undefined);
        if (nameError.length > 0) throw new Error(nameError);
      }
      if ((action === 'rename' || action === 'delete') && !request.groupId) {
        throw new Error('分组已变化，请重新选择');
      }
      const input: SourceGroupMutateParams = {
        action,
        expectedRevision: catalog.revision,
        groupId: action === 'rename' || action === 'delete' ? request.groupId : undefined,
        name,
        targetGroupId: action === 'assign' ? request.groupId : undefined,
        sourceIds: action === 'assign' ? Array.from(new Set(request.sourceIds ?? [])) : undefined,
      };
      await this.gateway.mutateSourceGroup(input, current);
      return '分组已保存';
    }, true)) !== undefined;
  }

  async exportSources(identity: string, sourceIds?: string[]): Promise<void> {
    const current = (): boolean => this.isCurrent(identity);
    if (!current()) return;
    try {
      const result = await this.gateway.exportBookSources(sourceIds, current);
      if (current() && await this.owner.jsonDocuments.saveBookSourceJson(result.data, '书源.json') !== undefined && current()) {
        this.publishUserStatus('success', `已导出 ${result.count} 个书源`);
      }
    } catch (error) { if (current()) this.publishUserStatus('error', errorMessageOf(error)); }
  }

  sourceDocument(text: string, creating: boolean = false): SourceImportCandidate[] {
    const result = this.gateway.prepareGroupedSourceDocument(text);
    if (result.items.length === 0) throw new Error(result.failures[0]?.message ?? '文档中没有书源');
    if (creating) {
      if (result.failures.length > 0) throw new Error(result.failures[0].message);
      this.checkNewSource(result.items);
    }
    return result.items;
  }

  async fetchDocument(identity: string, url: string): Promise<string | undefined> {
    if (!this.isCurrent(identity)) return undefined;
    const doc = url.trim().length > 0
      ? await this.owner.jsonDocuments.loadOnlineJsonDocument(url.trim())
      : await this.owner.jsonDocuments.selectBookSourceJson();
    return this.isCurrent(identity) ? doc?.text : undefined;
  }

  async importSources(identity: string, onlineUrl?: string): Promise<SourceImportSummary | undefined> {
    const text = await this.fetchDocument(identity, onlineUrl ?? '');
    if (text === undefined) return undefined;
    return this.mutate(identity, (current: () => boolean): Promise<SourceImportSummary> =>
      this.gateway.importBookSourceDocument(text, current), true);
  }

  private checkNewSource(items: SourceImportCandidate[]): void {
    if (this.snapshot.catalog === undefined) throw new Error('请先读取分组目录');
    requireNewSource(items, this.snapshot.catalog, this.snapshot.sources);
  }

  async saveImport(identity: string, items: SourceImportCandidate[], revision: number, strategy: SourceImportGroupStrategy,
    target?: SourceImportGroupTarget, creating: boolean = false): Promise<SourceGroupedImportOutcome | undefined> {
    return this.mutate(identity, async (current: () => boolean): Promise<SourceGroupedImportOutcome> => {
      if (creating) this.checkNewSource(items);
      let plan: SourceGroupedImportPlan | undefined;
      try {
        return await this.gateway.importGroupedSources(items, revision, strategy, target, current,
          (value: SourceGroupedImportPlan): void => { plan = value; });
      } catch (error) {
        const state = this.gateway.originalMutationSnapshot();
        if (plan !== undefined && state?.blocked === true && state.operationId !== undefined &&
          state.method === 'source.import.grouped') this.pendingImport = { plan, id: state.operationId };
        throw error as Error;
      }
    }, true);
  }

  /** Commits selected import candidates and optionally persists their online subscription. */
  async commitImport(identity: string, request: SourceCommitImportRequest): Promise<SourceCommitImportOutcome | undefined> {
    const catalog = this.snapshot.catalog;
    if (catalog === undefined) throw new Error('请先读取分组目录');
    const selected = new Set(request.includedIndexes);
    const rows = request.candidates.filter((row: SourceImportCandidate): boolean => row.supported && selected.has(row.index));
    const groupId = request.groupId !== undefined && request.groupId.length > 0 ? request.groupId : undefined;
    const groupName = groupId === undefined ? request.groupName?.trim() : undefined;
    const target: SourceImportGroupTarget | undefined = request.strategy === 'preserve' ? undefined : { groupId, groupName };
    const outcome = await this.saveImport(identity, rows, catalog.revision, request.strategy, target, request.creating === true);
    if (outcome === undefined) return undefined;
    const subscriptionUrl = request.subscriptionUrl ?? '';
    if (request.subscribe !== true || subscriptionUrl === '' || outcome.sourceIds.length === 0) {
      return { outcome };
    }
    const imported = rows.filter((row: SourceImportCandidate): boolean => outcome.sourceIds.includes(row.sourceId));
    const subResult = await this.saveSubscriptionWithOutcome(identity, {
      name: request.subscriptionName?.trim() || '在线书源订阅',
      url: subscriptionUrl,
      type: 0,
      autoUpdate: true,
      customOrder: 0,
    }, imported);
    const subscriptionListReadFailed = subResult.listReadError !== undefined;
    if (!subResult.saved) {
      return {
        outcome,
        warningMessage: this.isCurrent(identity) ? '书源已导入，订阅保存未确认' : undefined,
        subscriptionSaved: false,
        subscriptionListReadFailed,
      };
    }
    let warningMessage: string | undefined;
    if (this.isCurrent(identity)) {
      const baselineNote = subResult.baselineStatus === 'confirmed'
        ? '已保存为书源订阅'
        : subResult.baselineStatus === 'preserved'
          ? '已保留已有书源订阅'
          : subResult.baselineStatus === 'partial'
            ? '订阅已保存，部分已导入书源的订阅基线未确认'
            : '订阅已保存，已导入书源的订阅基线待核对';
      if (subResult.listReadError !== undefined) {
        warningMessage = `书源已导入，${baselineNote}，订阅列表刷新失败：${subResult.listReadError}`;
      } else if (subResult.baselineStatus === 'partial' || subResult.baselineStatus === 'pending') {
        warningMessage = `书源已导入，${baselineNote}`;
      }
    }
    return {
      outcome,
      warningMessage,
      subscriptionSaved: true,
      subscriptionBaselineStatus: subResult.baselineStatus,
      subscriptionListReadFailed,
    };
  }

  async loadEditor(identity: string, sourceId: string): Promise<string> {
    return this.gateway.loadEditableSource(sourceId, (): boolean => this.isCurrent(identity));
  }

  async saveEditor(identity: string, sourceId: string, draft: string): Promise<boolean> {
    return (await this.mutate(identity, async (current: () => boolean): Promise<boolean> => {
      await this.gateway.saveEditableSource(sourceId, draft, undefined, current);
      return true;
    })) === true;
  }

  async check(identity: string, sourceId: string, options: SourceV9CheckOptions,
    active: () => boolean, stage?: (name: string) => void, candidate?: JsonObject): Promise<SourceCheckOutcome | undefined> {
    const current = (): boolean => this.isCurrent(identity) && active();
    if (!current()) return undefined;
    const outcome = candidate === undefined
      ? await this.gateway.checkSource(sourceId, current, options.keyword, options.mode, options.levels, 180000, stage)
      : (await this.gateway.checkEphemeralSources([candidate], current, options.keyword, options.mode, options.levels, 180000, stage))[0];
    return current() ? outcome : undefined;
  }

  async login(identity: string, source: BookSource): Promise<SourceLoginFormState | undefined> {
    const current = (): boolean => this.isCurrent(identity);
    const inspection = await this.gateway.inspectLogin(source.sourceId, current);
    if (!current()) return undefined;
    return this.loginSession.begin(inspection);
  }

  /** Inspects source login mode, opens webview directly, and returns form state only for form logins. */
  async beginLogin(identity: string, source: BookSource): Promise<SourceLoginFormState | undefined> {
    try {
      const login = await this.login(identity, source);
      if (login === undefined || !this.isCurrent(identity)) return undefined;
      if (login.mode === 'webview') {
        this.loginSession.retire();
        await this.openLoginPage(identity, source, login.loginUrl ?? source.loginUrl ?? '');
        return undefined;
      }
      if (login.mode !== 'form') {
        this.loginSession.retire();
        return undefined;
      }
      return login;
    } catch (error) {
      if (isLoginCancelledError(error)) return undefined;
      throw error;
    }
  }

  loginValue(form: SourceLoginFormState, name: string, value: string): SourceLoginFormState {
    return this.loginSession.setValue(form.sourceId, form.generation, name, value);
  }

  cancelLogin(): void { this.loginSession.retire(); }

  async openLoginPage(identity: string, source: BookSource, address: string): Promise<void> {
    if (!this.isCurrent(identity)) return;
    const targetUrl = assertInteractiveLoginUrl(sourceLoginPageUrl(source.sourceId, address), source.baseUrl);
    const current = (): boolean => this.isCurrent(identity);
    try {
      await this.owner.sourceHost.openSourceLogin(source.sourceId, targetUrl, source.name, current,
        async (): Promise<boolean> => (await this.gateway.clearSourceCheckReports([source.sourceId], current)).supported);
    } catch (error) {
      if (isLoginCancelledError(error)) return;
      throw error;
    }
    await this.reload(identity);
  }

  async submitLogin(identity: string, form: SourceLoginFormState, action?: string): Promise<SourceLoginSubmission | undefined> {
    const active = (): boolean => this.isCurrent(identity) && this.loginSession.isCurrent(form.sourceId, form.generation);
    if (!active()) return undefined;
    try {
      const values = this.loginSession.beginSubmit(form.sourceId, form.generation);
      let result = await this.gateway.submitLogin(form.sourceId, values, action, undefined, active);
      if (!active()) return undefined;
      this.owner.sourceHost.rememberSourceLoginState(form.sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      if (result.request !== undefined) {
        const httpResp = await this.owner.sourceHost.executeSourceLoginRequest(result.request, active);
        if (!active()) return undefined;
        const responseBody = typeof httpResp['body'] === 'string' ? httpResp['body'] : undefined;
        result = await this.gateway.submitLogin(form.sourceId, values, action, responseBody, active);
        if (!active()) return undefined;
        this.owner.sourceHost.rememberSourceLoginState(form.sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      }
      await this.gateway.clearSourceCheckReports([form.sourceId], active).catch((): void => {
        /* Report clearing failure does not undo an accepted login. */
      });
      if (!active()) return undefined;
      await this.reload(identity);
      if (!active()) return undefined;
      this.publishUserStatus('success', '登录请求已完成');
      return result;
    } finally {
      if (active()) this.loginSession.finishSubmit(form.sourceId, form.generation);
    }
  }

  private formatSubscriptionReadError(confirmedMessage: string | undefined, raw: string): string {
    if (confirmedMessage === undefined || confirmedMessage.length === 0) return raw;
    const separator = confirmedMessage.includes('，') ? '；' : '，';
    return `${confirmedMessage}${separator}列表刷新失败：${raw}`;
  }

  async loadSubscriptions(identity: string, explicitActionRevision?: number): Promise<void> {
    await this.readSubscriptions(identity, { explicitActionRevision });
  }

  private async readSubscriptions(identity: string, options?: SourceSubscriptionReadOptions): Promise<string | undefined> {
    const generation = ++this.subscriptionGeneration;
    const current = (): boolean => this.isCurrent(identity) && this.subscriptionGeneration === generation;
    if (!current()) return undefined;
    this.snapshot = { ...this.snapshot, subscriptionsLoading: true };
    this.publishSnapshot();
    try {
      const rows = await this.rules.listRuleSubscriptions(current);
      if (!current()) return undefined;
      if (this.status.subscriptionLoadError === true) this.status = { kind: 'idle', message: '' };
      this.snapshot = {
        ...this.snapshot,
        subscriptions: rows.filter((row: ManagedRuleSubscription): boolean => row.type === 0 || row.type === 2),
        subscriptionsLoading: false,
        subscriptionsLoaded: true,
      };
      this.publishSnapshot();
      return undefined;
    } catch (error) {
      if (!current()) return undefined;
      const raw = errorMessageOf(error);
      this.snapshot = {
        ...this.snapshot,
        subscriptionsLoading: false,
        subscriptionsLoaded: false,
      };
      if (options?.preserveExistingStatusOnError === true) {
        this.publishSnapshot();
        return raw;
      }
      const explicitActionRevision = options?.explicitActionRevision;
      const message = this.formatSubscriptionReadError(options?.confirmedMessage, raw);
      if (explicitActionRevision === undefined) {
        this.publishUserStatus('error', message, false, { subscriptionLoadError: true });
      } else if (this.explicitActionRevision === explicitActionRevision && this.status.recoveryWarning !== true &&
        this.listReadError === undefined) {
        this.publish('error', message, undefined, { subscriptionLoadError: true });
      } else {
        this.publishSnapshot();
      }
      return raw;
    } finally {
      if (this.subscriptionGeneration === generation && this.snapshot.subscriptionsLoading) {
        this.snapshot = {
          ...this.snapshot,
          subscriptionsLoading: false,
        };
        if (this.isCurrent(identity)) {
          this.publishSnapshot();
        }
      }
    }
  }

  private seedSubscriptionsIfUnloaded(rows: ManagedRuleSubscription[]): void {
    if (this.snapshot.subscriptionsLoaded) return;
    this.snapshot = {
      ...this.snapshot,
      subscriptions: rows.filter((row: ManagedRuleSubscription): boolean => row.type === 0 || row.type === 2),
    };
  }

  private applyConfirmedSubscription(saved: ManagedRuleSubscription): void {
    ++this.subscriptionGeneration;
    if (saved.type !== 0 && saved.type !== 2) {
      if (this.snapshot.subscriptionsLoading) {
        this.snapshot = { ...this.snapshot, subscriptionsLoading: false };
      }
      return;
    }
    const index = this.snapshot.subscriptions.findIndex((row: ManagedRuleSubscription): boolean => row.id === saved.id);
    const next = index >= 0
      ? this.snapshot.subscriptions.map((row: ManagedRuleSubscription): ManagedRuleSubscription => row.id === saved.id ? saved : row)
      : this.snapshot.subscriptions.concat([saved]);
    this.snapshot = {
      ...this.snapshot,
      subscriptions: next,
      subscriptionsLoading: false,
    };
  }

  private removeConfirmedSubscription(id: number): void {
    ++this.subscriptionGeneration;
    const next = this.snapshot.subscriptions.filter((row: ManagedRuleSubscription): boolean => row.id !== id);
    this.snapshot = {
      ...this.snapshot,
      subscriptions: next,
      subscriptionsLoading: false,
    };
  }

  private async readSubscriptionsAfterMutation(
    identity: string,
    confirmedActionRevision: number | undefined,
    confirmedMessage?: string,
  ): Promise<string | undefined> {
    if (confirmedActionRevision === undefined) {
      return await this.readSubscriptions(identity, {
        explicitActionRevision: this.explicitActionRevision,
        preserveExistingStatusOnError: true,
      });
    }
    return await this.readSubscriptions(identity, {
      explicitActionRevision: confirmedActionRevision,
      confirmedMessage,
    });
  }

  async saveSubscription(identity: string, draft: RuleSubscriptionDraft, imported?: SourceImportCandidate[]): Promise<boolean> {
    return (await this.saveSubscriptionWithOutcome(identity, draft, imported)).saved;
  }

  private async saveSubscriptionWithOutcome(
    identity: string,
    draft: RuleSubscriptionDraft,
    imported?: SourceImportCandidate[],
  ): Promise<SourceSubscriptionSaveResult> {
    const mutation = await this.mutateWithRevision<InternalSaveResult>(
      identity,
      async (current: () => boolean): Promise<InternalSaveResult> => {
        this.rules.observeWrites(undefined, current);
        const rows = await this.rules.listRuleSubscriptions(current);
        const existing = rows.find((row: ManagedRuleSubscription): boolean => row.id === draft.id);
        if (draft.id !== undefined && existing === undefined) throw new Error('订阅已变化，请重新读取');
        if (existing?.url === draft.url && existing.type === draft.type) draft.update = existing.update;
        if (imported === undefined) {
          const confirmed = await this.rules.saveRuleSubscription(draft);
          if (current()) {
            this.seedSubscriptionsIfUnloaded(rows);
            this.applyConfirmedSubscription(confirmed);
            this.listReadError = undefined;
            this.publish('idle', '');
          }
          return { message: '订阅已保存', baselineStatus: 'confirmed', statusKind: 'success' };
        }
        const duplicate = (sub: ManagedRuleSubscription): boolean =>
          sub.type === 0 && this.gateway.sameSubscriptionProvider(sub.url, draft.url);
        if (rows.some(duplicate)) {
          if (current()) this.seedSubscriptionsIfUnloaded(rows);
          return { message: '已保留已有书源订阅', baselineStatus: 'preserved', statusKind: 'success' };
        }
        const subscription = await this.rules.saveRuleSubscription(draft, async (): Promise<void> => {
          if ((await this.rules.listRuleSubscriptions(current)).some(duplicate)) throw new Error('该链接已添加为订阅');
        });
        if (current()) {
          this.seedSubscriptionsIfUnloaded(rows);
          this.applyConfirmedSubscription(subscription);
          this.listReadError = undefined;
          this.publish('idle', '');
        }
        try {
          const expected = await this.rules.captureSourceSubscription(subscription, current);
          const document = JSON.stringify(imported.map((row: SourceImportCandidate): JsonObject => row.bookSource));
          const plan = await this.rules.previewSourceSubscription(subscription.id, document, expected, current);
          const unchanged = plan.changes.filter((row: RuleSourceChange): boolean => row.kind === 'unchanged').length;
          if (unchanged > 0) await this.rules.applySourceSubscription(plan, [], current);
          if (unchanged === imported.length) {
            return { message: '已保存为书源订阅', baselineStatus: 'confirmed', statusKind: 'success' };
          }
          return {
            message: '订阅已保存，部分已导入书源的订阅基线未确认',
            baselineStatus: 'partial',
            statusKind: 'warning',
          };
        } catch (_) {
          return {
            message: '订阅已保存，已导入书源的订阅基线待核对',
            baselineStatus: 'pending',
            statusKind: 'warning',
          };
        }
      },
      false,
      (result: InternalSaveResult): SourceMutationSpec => ({
        message: result.message,
        statusKind: result.statusKind,
      }),
    );
    const listReadError = await this.readSubscriptionsAfterMutation(
      identity,
      mutation?.actionRevision,
      mutation?.value.message,
    );
    if (mutation === undefined) {
      return { saved: false, listReadError };
    }
    return {
      saved: true,
      baselineStatus: mutation.value.baselineStatus,
      listReadError,
    };
  }

  async deleteSubscription(identity: string, id: number): Promise<void> {
    const deleted = await this.mutateWithRevision(identity, async (current: () => boolean): Promise<string> => {
      this.rules.observeWrites(undefined, current);
      await this.rules.deleteRuleSubscription(id);
      if (current()) {
        this.removeConfirmedSubscription(id);
        this.listReadError = undefined;
        this.publish('idle', '');
      }
      return '订阅已删除';
    });
    await this.readSubscriptionsAfterMutation(identity, deleted?.actionRevision, deleted?.value);
  }

  async previewSubscription(identity: string, sub: ManagedRuleSubscription): Promise<SourceSubscriptionReview> {
    const current = (): boolean => this.isCurrent(identity);
    const baseline = (sub.type === 0 || sub.type === 2) ? await this.rules.captureSourceSubscription(sub, current) : undefined;
    const document = await this.fetchDocument(identity, sub.url);
    if (document === undefined) throw new Error('订阅已关闭');
    if (baseline === undefined) throw new Error('订阅类型无效');
    if (sub.type === 2) {
      const plan = await this.rules.previewReplaceRuleSubscription(sub.id, document, baseline, current);
      return { subscription: sub, plan, changes: plan.changes, conflicts: [] };
    }
    const plan = await this.rules.previewSourceSubscription(sub.id, document, baseline, current);
    const conflicts: SourceSubscriptionConflict[] = [];
    const candidates = plan.changes.some((row: RuleSourceChange): boolean => row.kind === 'conflict')
      ? this.gateway.prepareGroupedSourceDocument(document).items : [];
    for (const row of plan.changes) {
      if (row.kind !== 'conflict' || !current()) continue;
      const candidate = candidates.find((value: SourceImportCandidate): boolean => value.sourceId === row.sourceId);
      if (candidate === undefined || !candidate.supported) continue;
      const existing = await this.gateway.readSourceDefinition(row.sourceId, current);
      if (existing?.hasRawBookSource === true && existing.sourceVersion !== undefined) {
        conflicts.push({ sourceId: row.sourceId, candidate: candidate.bookSource, expectedVersion: existing.sourceVersion });
      }
    }
    return { subscription: sub, plan, changes: plan.changes, conflicts };
  }

  /** Previews multiple subscriptions sequentially and aggregates per-subscription errors. */
  async previewSubscriptions(identity: string, rows: ManagedRuleSubscription[]): Promise<SourceSubscriptionPreviewBatchResult | undefined> {
    const reviews: SourceSubscriptionReview[] = [];
    const failed: string[] = [];
    for (const row of rows) {
      if (!this.isCurrent(identity)) return undefined;
      try {
        reviews.push(await this.previewSubscription(identity, row));
      } catch (error) {
        failed.push(`${row.name}：${errorMessageOf(error)}`);
      }
    }
    if (!this.isCurrent(identity)) return undefined;
    return { reviews, errorMessage: failed.join('；') };
  }

  async applySubscription(identity: string, review: SourceSubscriptionReview, sourceIds: string[]): Promise<boolean> {
    const applied = await this.mutateWithRevision(identity, async (current: () => boolean): Promise<string> => {
      const plan = review.plan;
      if (plan === undefined) throw new Error('请重新核对订阅更新预览');
      if (review.subscription.type === 2) {
        const appliedIds = await this.rules.applyReplaceRuleSubscription(plan, sourceIds, current);
        return `已应用 ${appliedIds.length} 项替换规则订阅更新`;
      }
      const conflicts = review.conflicts.filter((row: SourceSubscriptionConflict): boolean => sourceIds.includes(row.sourceId));
      const changes = sourceIds.filter((id: string): boolean => !conflicts.some((row: SourceSubscriptionConflict): boolean => row.sourceId === id));
      const result = changes.length > 0 ? await this.rules.applySourceSubscription(plan, changes, current) : [];
      let count = result.length;
      for (const row of conflicts) {
        if (!current()) break;
        await this.gateway.overwriteSubscriptionSource(row.sourceId, row.candidate, row.expectedVersion, current);
        ++count;
      }
      return `已应用 ${count} 项订阅更新`;
    }, true);
    await this.readSubscriptionsAfterMutation(identity, applied?.actionRevision, applied?.value);
    return applied !== undefined;
  }

  loadOriginal(identity: string, retry: boolean, operationId: string, generation: number,
    visible: () => boolean): Promise<void> {
    const lease = this.lease;
    const intent: SourceRecoveryIntent = { operationId, generation, retry, visible };
    if (lease === undefined || !this.isCurrent(identity) || !this.canRecover(intent)) return Promise.resolve();
    return this.writes.enqueue((): Promise<void> => this.runLoadOriginal(lease, this.explicitActionRevision, intent));
  }

  private canRecover(intent: SourceRecoveryIntent): boolean {
    if (!intent.visible() || !intent.operationId || !Number.isSafeInteger(intent.generation)) return false;
    const original = this.gateway.originalMutationSnapshot();
    return original?.blocked === true && !original.busy && original.operationId === intent.operationId &&
      original.generation === intent.generation && (!intent.retry || original.canRetryOriginal === true);
  }

  private async runLoadOriginal(lease: SourceLease, actionRevision: number, intent?: SourceRecoveryIntent): Promise<void> {
    const identity = lease.identity;
    const current = (): boolean => this.lease === lease && this.isCurrent(identity);
    const ready = (): boolean => current() && (intent === undefined || this.canRecover(intent));
    if (!ready()) return;
    const retry = intent?.retry === true;
    // RulesMutationOwner awaits persisted records before admission. Recheck there
    // too, then let that owner advance its own generation during the accepted work.
    let admitted = intent === undefined;
    const admit = (): boolean => {
      if (admitted) return current();
      admitted = ready();
      return admitted;
    };
    try {
      const catalogRevision = this.owner.sourceManagementCatalogRevision();
      const wasBlocked = this.snapshot.original?.blocked === true;
      const captured = this.pendingImport;
      let isRulesRecovery = false;
      if (captured !== undefined && captured.id === this.gateway.originalMutationSnapshot()?.operationId) {
        const recovered = await this.gateway.recoverOriginalGroupedImport(captured.plan, captured.id, admit, retry);
        if (recovered !== undefined && this.pendingImport === captured) this.pendingImport = undefined;
      } else {
        await this.rules.hasPendingPersistedRecovery?.();
        if (!ready()) return;
        const state = this.rules.mutationSnapshot();
        const kind = state.subscription?.kind;
        const method = state.method;
        isRulesRecovery = kind === 0 || kind === 2 || method.startsWith('rule-sub.') || method === 'rule-bundle.import';
        if (isRulesRecovery) {
          await this.rules.recoverMutation(admit, retry, intent?.operationId);
        } else {
          await this.gateway.recoverOriginalSource(admit, retry, intent?.operationId);
        }
      }
      if (!current()) return;
      const after = isRulesRecovery ? this.rules.mutationSnapshot() : this.gateway.originalMutationSnapshot();
      if (after?.blocked === true) {
        if (this.explicitActionRevision === actionRevision)
          this.publish('warning', after.message || '', undefined, { recoveryWarning: true });
        else this.publishSnapshot();
      } else {
        if (intent !== undefined) {
          this.listReadError = undefined;
          this.publish('idle', '');
          await this.reload(identity);
          await this.refreshCatalog(identity);
        } else {
          if (this.status.recoveryWarning === true && this.explicitActionRevision === actionRevision) this.publish('idle', '');
          else this.publishSnapshot();
          if (wasBlocked || captured !== undefined || this.owner.sourceManagementCatalogRevision() !== catalogRevision)
            await this.refreshCatalog(identity, true, actionRevision);
        }
        if (isRulesRecovery) {
          await this.loadSubscriptions(identity, actionRevision);
        }
      }
    } catch (error) {
      if (current() && (admitted || ready()) && this.explicitActionRevision === actionRevision)
        this.publish('warning', errorMessageOf(error), undefined, { recoveryWarning: true });
    }
  }

  private async refreshAfterMutation(
    identity: string,
    message: string,
    includeCatalog: boolean,
    statusKind: 'success' | 'warning' = 'success',
  ): Promise<number> {
    this.clearScheduledRefresh();
    const actionRevision = ++this.explicitActionRevision;
    this.pendingToggleRefresh = undefined;
    this.listReadError = undefined;
    this.status = { kind: statusKind, message };
    const readGen = ++this.readGeneration;
    const catalogGen = includeCatalog ? ++this.catalogGeneration : this.catalogGeneration;
    const sourcesPromise = this.readSourcesSnapshot(identity, readGen);
    const catalogPromise: Promise<SourceGroupCatalogData | undefined> = includeCatalog
      ? this.gateway.loadSourceGroupCatalog((): boolean => this.isCurrent(identity) && this.catalogGeneration === catalogGen)
      : Promise.resolve(undefined);
    const results = await Promise.allSettled([sourcesPromise, catalogPromise]);
    if (!this.isCurrent(identity)) return actionRevision;
    const sourcesResult = results[0];
    const catalogResult = results[1];
    if (includeCatalog && this.catalogGeneration === catalogGen) {
      if (catalogResult.status === 'fulfilled' && catalogResult.value !== undefined) {
        this.snapshot = { ...this.snapshot, catalog: catalogResult.value };
      } else if (catalogResult.status === 'rejected' && this.explicitActionRevision === actionRevision &&
        this.status.recoveryWarning !== true &&
        (sourcesResult.status === 'fulfilled' || this.listReadError === undefined)) {
        this.status = { kind: 'warning', message: errorMessageOf(catalogResult.reason), catalogWarning: true };
      }
    }
    if (this.readGeneration === readGen) {
      if (sourcesResult.status === 'fulfilled') {
        this.listReadError = undefined;
        this.publishSnapshot(sourcesResult.value);
        this.observe('source.readback', identity, sourcesResult.value.length);
      } else {
        if (this.explicitActionRevision === actionRevision) {
          this.listReadError = errorMessageOf(sourcesResult.reason);
        }
        this.publishSnapshot();
      }
    } else if (includeCatalog && this.catalogGeneration === catalogGen) {
      this.publishSnapshot();
    }
    return actionRevision;
  }

  private async mutate<T>(
    identity: string,
    work: (current: () => boolean) => Promise<T>,
    groups: boolean = false,
  ): Promise<T | undefined> {
    const outcome = await this.mutateWithRevision(identity, work, groups);
    return outcome?.value;
  }

  private mutateWithRevision<T>(
    identity: string,
    work: (current: () => boolean) => Promise<T>,
    groups: boolean = false,
    resolveStatus?: (result: T) => SourceMutationSpec,
  ): Promise<SourceMutationOutcome<T> | undefined> {
    return this.writes.enqueue(async (): Promise<SourceMutationOutcome<T> | undefined> => {
      const current = (): boolean => this.isCurrent(identity);
      if (!current()) return undefined;
      try {
        const result = await work(current);
        let actionRevision = this.explicitActionRevision;
        if (current()) {
          const spec: SourceMutationSpec = resolveStatus !== undefined
            ? resolveStatus(result)
            : { message: typeof result === 'string' ? result : '', statusKind: 'success' };
          actionRevision = await this.refreshAfterMutation(identity, spec.message, groups, spec.statusKind ?? 'success');
        }
        return { value: result, actionRevision };
      } catch (error) {
        if (current()) {
          const blocked = this.gateway.originalMutationSnapshot()?.blocked === true;
          this.publishUserStatus(blocked ? 'warning' : 'error', errorMessageOf(error), blocked);
        }
        return undefined;
      }
    });
  }

  private publishUserStatus(kind: SourceManagementStatusKind, message: string, recoveryWarning: boolean = false,
    origin?: SourceStatusOrigin): void {
    this.explicitActionRevision++;
    this.pendingToggleRefresh = undefined;
    this.listReadError = undefined;
    this.publish(kind, message, undefined, { ...origin, recoveryWarning });
  }

  private publish(kind: SourceManagementStatusKind, message: string, sources?: BookSource[],
    origin?: SourceStatusOrigin): void {
    this.status = { kind, message, ...origin };
    this.publishSnapshot(sources);
  }

  private publishSnapshot(sources?: BookSource[]): void {
    const s = this.snapshot;
    this.snapshot = { sources: sources ?? s.sources, catalog: s.catalog, subscriptions: s.subscriptions,
      subscriptionsLoading: s.subscriptionsLoading, subscriptionsLoaded: s.subscriptionsLoaded,
      original: this.gateway.originalMutationSnapshot(), statusKind: this.listReadError === undefined ? this.status.kind : 'error',
      statusMessage: this.listReadError ?? this.status.message,
      statusRevision: this.explicitActionRevision,
      readGeneration: this.readGeneration,
      listReadFailed: this.listReadError !== undefined,
      subscriptionListReadFailed: this.status.subscriptionLoadError === true,
      recoveryWarning: this.listReadError === undefined && this.status.recoveryWarning === true,
      revision: sources === undefined ? s.revision : s.revision + 1 };
    this.lease?.emit(this.snapshot);
    if (sources !== undefined) {
      this.checkSessionInstance?.updateSources(this.snapshot.sources);
    }
  }

  private observe(event: string, identity: string, count: number): void {
    if (ReaderUIVerificationProbe.enabled() && this.isCurrent(identity)) {
      const parts = JSON.parse(identity) as Object[];
      const observation: SourceJourneyReceiptObservation = {
        mounting: parts[1] as number, generation: parts[2] as number, count, revision: this.snapshot.revision,
      };
      ReaderUIVerificationProbe.emit(event, 'business', observation);
    }
  }
}

interface SourceJourneyReceiptObservation {
  mounting: number;
  generation: number;
  count: number;
  revision: number;
}
