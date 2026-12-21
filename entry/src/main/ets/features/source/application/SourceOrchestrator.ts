import { SOURCE_VERSION_DRIFT_USER_MESSAGE } from '../../../common/SourceContracts';
import { ReaderCoreRequestError, type JsonObject } from '@reader/core-harmony';
import { classifyReaderSource } from '../../../common/ReaderSourceCategory';
import { RulesManagementGateway, RulesMutationError, type ManagedRuleSubscription, type RuleSourceSubscriptionPreview, type RuleSourceChange, type RuleSubscriptionDraft, type RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { readerForegroundWork } from '../../../common/ReaderForegroundWork';
import { registerLibraryActivationCacheReset } from '../../../common/ReaderLibraryActivationRegistry';
import {
  assertInteractiveLoginUrl,
  isLoginCancelledError,
  resolveSourceLoginFailureMessage,
  sourceLoginPageUrl,
  SourceLoginSession,
  type SourceLoginFormState,
} from '../../../common/SourceLoginSession';
import type { SourceLoginSubmission } from '../../../common/SourceLoginContracts';
import { requireNewSource, resolveSourceReviewEligibility, sourceDeleteVersionCurrent, sourceGroupNameError,
  type SourceDeleteRequest } from './SourceCatalogPolicy';
import {
  SourceCheckSession,
  type SourceCheckRunContext,
  type SourceCheckRunOptions,
} from './SourceCheckSession';
import { MAX_SOURCE_UPDATE_BATCH_ITEMS, SourceGateway, type BookSource, type SourceCheckOutcome, type SourceGroupAction, type SourceGroupCatalogData,
  type SourceGroupMembership, type SourceGroupMutateData, type SourceGroupMutateParams, type SourceGroupRecord,
  type SourceGroupedImportOutcome, type SourceGroupedImportPlan, type SourceGroupedImportRow, type SourceImportCandidate,
  type SourceImportGroupStrategy, type SourceImportGroupTarget, type SourceImportSummary,
  type SourceUpdateBatchItem } from './SourceGateway';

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
  readonly subscriptionListReadError?: string;
  readonly pendingBaselineSourceIds?: readonly string[];
  /** A recovery warning belongs to the original notice, not the list's error slot. */
  readonly recoveryWarning?: boolean;
  /** Live dynamic-login form snapshot (including the submitting lock) for the active login dialog. */
  readonly loginForm?: SourceLoginFormState;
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
  readonly diagnosticCode?: string;
  readonly errorMessage?: string;
}

export interface SourceSubscriptionDraft extends RuleSubscriptionDraft {
  readonly expected?: ManagedRuleSubscription;
}

export function sourceSubscriptionChanged(a: ManagedRuleSubscription, b: ManagedRuleSubscription): boolean {
  return a.id !== b.id || a.name !== b.name || a.url !== b.url || a.autoUpdate !== b.autoUpdate ||
    a.type !== b.type || a.customOrder !== b.customOrder || a.update !== b.update;
}

// An exact recovery can release the write owner before its list refresh succeeds.
// Check the row that the user actually acted on inside the shared write owner.
function requireSubscriptionTarget(rows: ManagedRuleSubscription[], id: number, expected?: ManagedRuleSubscription): void {
  const current = rows.find((row: ManagedRuleSubscription): boolean => row.id === id);
  if (expected === undefined ? current !== undefined : current === undefined || sourceSubscriptionChanged(expected, current)) {
    throw new Error('订阅已变化，请重新读取');
  }
}

export interface SourceSubscriptionReview {
  subscription: ManagedRuleSubscription;
  changes: RuleSourceChange[];
  plan?: RuleSourceSubscriptionPreview;
  conflicts: SourceSubscriptionConflict[];
}

export interface SourceCommitImportOptions {
  readonly strategy: SourceImportGroupStrategy;
  readonly groupId?: string;
  readonly groupName?: string;
  readonly creating?: boolean;
  readonly subscribe?: boolean;
  readonly subscriptionName?: string;
  readonly subscriptionUrl?: string;
}

export interface SourceCommitImportRequest extends SourceCommitImportOptions {
  readonly onPending?: (operationId: string) => void;
  readonly candidates: SourceImportCandidate[];
  readonly includedIndexes: number[];
  readonly expectedCatalogRevision?: number;
  readonly expectedListRevision?: number;
  readonly expectedSourceVersions?: Record<string, string>;
}

export type SourceSubscriptionBaselineStatus = 'confirmed' | 'partial' | 'pending' | 'preserved';

export interface SourceCommitImportOutcome {
  readonly outcome: SourceGroupedImportOutcome;
  readonly warningMessage?: string;
  readonly subscriptionSaved?: boolean;
  readonly subscriptionBaselineStatus?: SourceSubscriptionBaselineStatus;
  readonly subscriptionListReadFailed?: boolean;
}

export interface SourceRecoveredImport extends SourceCommitImportOutcome {
  readonly operationId: string;
}

export interface SourceGroupMutationRequest {
  readonly action: SourceGroupAction;
  readonly groupId?: string;
  readonly nameDraft?: string;
  readonly sourceIds?: string[];
  readonly expectedRevision?: number;
  readonly expectedListRevision?: number;
  readonly expectedSourceVersions?: Record<string, string>;
}

export interface SourceGroupEditResult {
  readonly ok: boolean;
  readonly blocked: boolean;
  readonly errorMessage?: string;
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
  subscriptionListReadFailed: false, subscriptionListReadError: '', pendingBaselineSourceIds: [], revision: 0,
};

export interface SourceSubscriptionsPaneLoadState {
  readonly loadFailed: boolean;
  readonly loadErrorMessage: string;
  readonly showEmptyFailure: boolean;
  readonly showInlineRetryBanner: boolean;
}

export function resolveSourceSubscriptionsPaneLoadState(
  snapshot: SourceManagementSnapshot,
): SourceSubscriptionsPaneLoadState {
  const loadFailed = snapshot.subscriptionListReadFailed === true;
  const loadErrorMessage = snapshot.subscriptionListReadError ?? '';
  const count = snapshot.subscriptions.length;
  return {
    loadFailed,
    loadErrorMessage,
    showEmptyFailure: !snapshot.subscriptionsLoaded && loadFailed && count === 0,
    showInlineRetryBanner: loadFailed && count > 0,
  };
}

interface SourceStatusOrigin {
  recoveryWarning?: boolean;
  catalogWarning?: boolean;
  subscriptionLoadError?: boolean;
  sourceVersionDrift?: boolean;
}
interface SourceReloadOptions {
  readonly preserveExistingStatusOnError?: boolean;
  readonly confirmedMessage?: string;
}
interface SourceSubscriptionReadOptions {
  readonly explicitActionRevision: number;
  readonly confirmedMessage?: string;
  readonly preserveExistingStatusOnError?: boolean;
}
export interface SourceSubscriptionSaveResult {
  readonly saved: boolean;
  readonly blocked?: boolean;
  readonly errorMessage?: string;
  readonly baselineStatus?: SourceSubscriptionBaselineStatus;
  readonly listReadError?: string;
}
interface InternalSaveResult {
  readonly message: string;
  readonly baselineStatus: SourceSubscriptionBaselineStatus;
  readonly statusKind: 'success' | 'warning';
}
export type SourceSubscriptionApplyOutcome = 'applied' | 'partial' | 'failed';

interface InternalApplySubscriptionResult {
  readonly message: string;
  readonly outcome: 'applied' | 'partial';
}

export { sourceReviewsAfterApply } from './SourceSubscriptionPolicy';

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
  readonly updatedIds: readonly string[];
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
  pendingDeferredToggles: number;
  deferredRefresh: boolean;
}

interface SourceRecoveryIntent {
  operationId: string;
  generation: number;
  retry: boolean;
  visible: () => boolean;
  previewCurrent?: () => boolean;
}

interface PendingGroupedImport {
  id: string;
  plan: SourceGroupedImportPlan;
}

const SOURCE_VERSION_DRIFT_CODE = 'SOURCE_VERSION_DRIFT';

// Host admissions use a serial lane. A source toggle accepted by a page
// retains its library and version even when that page closes.
export class SourceOrchestrator {
  private static readonly owners = new WeakMap<ReaderRuntimeOwner, SourceOrchestrator>();
  private readonly gateway: SourceGateway;
  private readonly rules: RulesManagementGateway;
  private readonly writes = new AsyncSerialLane();
  private readonly loginSession = new SourceLoginSession();
  private loginForm: SourceLoginFormState | undefined = undefined;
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
  private listNeedsRefresh: boolean = false;
  private subscriptionLoadFailed: boolean = false;
  private subscriptionListReadError: string = '';
  private scheduledRefresh: number | undefined = undefined;
  private pendingToggleRefresh: PendingToggleRefresh | undefined = undefined;
  private readonly confirmedDeletedIds: Set<string> = new Set<string>();
  private readonly pendingBaselineIds: Set<string> = new Set<string>();
  private pendingCatalogRefresh: boolean = false;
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
    this.listNeedsRefresh = false;
    this.subscriptionLoadFailed = false;
    this.subscriptionListReadError = '';
    this.pendingToggleRefresh = undefined;
    this.confirmedDeletedIds.clear();
    this.pendingBaselineIds.clear();
    this.pendingCatalogRefresh = false;
    this.snapshot = EMPTY_SOURCE_MANAGEMENT;
    this.readGeneration += 1;
    this.catalogGeneration += 1;
    this.subscriptionGeneration += 1;
    this.clearScheduledRefresh();
    this.loginSession.retire();
    this.loginForm = undefined;
    this.checkSessionInstance?.retire('retired');
    this.checkSessionInstance = undefined;
    this.lease?.emit(this.snapshot);
  }

  /** Whether an existing check session is still dispatching a run or single recheck. */
  isCheckSessionRunning(): boolean {
    const session = this.checkSessionInstance;
    if (session === undefined) return false;
    const snapshot = session.snapshot();
    return !snapshot.retired && (snapshot.running || snapshot.rechecking);
  }

  /** Stops an in-flight check run when the source management route is left. */
  stopRunningCheckSession(): boolean {
    if (!this.isCheckSessionRunning()) return false;
    this.checkSessionInstance?.stop();
    return true;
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
    const lease: SourceLease = { identity, active, emit, pendingDeferredToggles: 0, deferredRefresh: false };
    this.lease = lease;
    this.unsubscribe = this.owner.observeSourceManagementChanges((): void => this.scheduleSourceRefresh(identity));
    emit(this.snapshot);
    void this.reload(identity);
    void this.refreshCatalog(identity, true, attachRevision);
    void this.writes.enqueue(() => this.runLoadOriginal(lease, attachRevision));
  }

  detach(identity: string): void {
    if (this.lease?.identity !== identity) return;
    this.lease = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.clearScheduledRefresh();
    this.pendingToggleRefresh = undefined;
    this.loginSession.retire();
    this.loginForm = undefined;
    ++this.readGeneration;
    ++this.catalogGeneration;
    ++this.subscriptionGeneration;
    this.status = { kind: 'idle', message: '' };
    this.listReadError = undefined;
    this.listNeedsRefresh = false;
    this.subscriptionLoadFailed = false;
    this.subscriptionListReadError = '';
    this.snapshot = {
      ...this.snapshot,
      subscriptionsLoading: false,
      statusKind: 'idle',
      statusMessage: '',
      listReadFailed: false,
      subscriptionListReadFailed: false,
      subscriptionListReadError: '',
      recoveryWarning: false,
      loginForm: undefined,
    };
  }

  private scheduleSourceRefresh(identity: string): void {
    const lease = this.lease;
    if (lease === undefined || !this.isCurrent(identity)) return;
    this.clearScheduledRefresh();
    lease.deferredRefresh = true;
    if (lease.pendingDeferredToggles > 0) return;
    const scheduledRevision = this.explicitActionRevision;
    this.scheduledRefresh = setTimeout((): void => {
      this.scheduledRefresh = undefined;
      if (lease !== this.lease || lease.pendingDeferredToggles > 0) return;
      lease.deferredRefresh = false;
      void this.reload(identity, scheduledRevision);
    }, 150);
  }

  private clearScheduledRefresh(): void {
    if (this.lease !== undefined) this.lease.deferredRefresh = false;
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

  private invalidateStaleSourceReads(invalidateCatalog: boolean, keepToggleRefresh: boolean = false): void {
    ++this.readGeneration;
    if (invalidateCatalog) {
      ++this.catalogGeneration;
    }
    this.prewarmRead = undefined;
    this.clearScheduledRefresh();
    if (!keepToggleRefresh) this.pendingToggleRefresh = undefined;
  }

  private formatMutationReadError(
    confirmedMessage: string | undefined,
    raw: string,
    readLabel: string = '列表刷新失败',
  ): string {
    if (confirmedMessage === undefined || confirmedMessage.length === 0) return raw;
    const separator = confirmedMessage.includes('，') ? '；' : '，';
    return `${confirmedMessage}${separator}${readLabel}：${raw}`;
  }

  private async performReload(
    identity: string,
    explicitActionRevision: number = this.explicitActionRevision,
    options?: SourceReloadOptions,
  ): Promise<SourceReadOutcome> {
    const lease = this.lease;
    if (lease === undefined || !this.isCurrent(identity)) return 'exited';
    const generation = ++this.readGeneration;
    const refreshCatalog = this.pendingCatalogRefresh;
    const catalogGen = refreshCatalog ? ++this.catalogGeneration : this.catalogGeneration;
    if (this.snapshot.revision === 0 && this.status.kind === 'idle') this.publish('loading', '');
    try {
      const sourcesPromise = this.readSourcesSnapshot(identity, generation);
      const catalogPromise: Promise<SourceGroupCatalogData | undefined> = refreshCatalog
        ? this.gateway.loadSourceGroupCatalog((): boolean => this.isCurrent(identity) && this.catalogGeneration === catalogGen)
        : Promise.resolve(undefined);
      const results = await Promise.allSettled([sourcesPromise, catalogPromise]);
      const aborted = this.classifyReloadAbort(lease, identity, generation);
      if (aborted !== undefined) return aborted;
      const sourcesResult = results[0];
      const catalogResult = results[1];
      if (refreshCatalog && this.catalogGeneration === catalogGen) {
        if (catalogResult.status === 'fulfilled' && catalogResult.value !== undefined) {
          this.pendingCatalogRefresh = false;
          this.snapshot = { ...this.snapshot, catalog: catalogResult.value };
        } else if (catalogResult.status === 'rejected') {
          this.pendingCatalogRefresh = true;
        }
      }
      if (sourcesResult.status === 'rejected') {
        this.handleReloadFailure(sourcesResult.reason, explicitActionRevision, options);
        return 'failed';
      }
      if (refreshCatalog && this.catalogGeneration === catalogGen && catalogResult.status === 'rejected') {
        this.confirmedDeletedIds.clear();
        this.pendingBaselineIds.clear();
        this.snapshot = { ...this.snapshot, sources: sourcesResult.value, revision: this.snapshot.revision + 1 };
        this.checkSessionInstance?.updateSources(sourcesResult.value);
        this.handleReloadFailure(catalogResult.reason, explicitActionRevision, options, '分组目录刷新失败');
        return 'failed';
      }
      this.commitReloadSuccess(identity, sourcesResult.value);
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
    this.listNeedsRefresh = false;
    this.confirmedDeletedIds.clear();
    this.pendingBaselineIds.clear();
    const pending = this.consumePendingToggleRefresh();
    if (pending !== undefined && !pending.suppressSuccessStatus) {
      this.explicitActionRevision++;
      this.publish('success', `已更新 ${pending.updatedIds.length} 个书源`, sources);
    } else if (this.status.kind === 'loading' || this.status.sourceVersionDrift === true) {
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
    readLabel: string = '列表刷新失败',
  ): void {
    if (this.explicitActionRevision !== explicitActionRevision || options?.preserveExistingStatusOnError === true) {
      return;
    }
    const pending = this.consumePendingToggleRefresh();
    const raw = errorMessageOf(error);
    const confirmed = options?.confirmedMessage ??
      (this.status.kind === 'success' && this.status.message.length > 0 ? this.status.message : undefined);
    this.listReadError = pending !== undefined
      ? `已更新 ${pending.updatedIds.length} 个书源，${readLabel}：${raw}`
      : this.formatMutationReadError(confirmed, raw, readLabel);
    this.listNeedsRefresh = true;
    this.publishSnapshot();
  }

  async refreshCatalog(identity: string, preserveListError: boolean = false,
    explicitActionRevision: number = this.explicitActionRevision): Promise<void> {
    if (!this.isCurrent(identity)) return;
    const generation = ++this.catalogGeneration;
    const current = (): boolean => this.isCurrent(identity) && this.catalogGeneration === generation;
    try {
      const catalog = await this.gateway.loadSourceGroupCatalog(current);
      if (current()) {
        this.pendingCatalogRefresh = false;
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
    if (this.confirmedDeletedIds.has(id)) {
      throw new Error(SOURCE_VERSION_DRIFT_CODE);
    }
    const currentRow = this.snapshot.sources.find((row: BookSource): boolean => row.sourceId === id);
    if (this.snapshot.revision > 0 && expectedSourceVersions !== undefined && currentRow === undefined) {
      throw new Error(SOURCE_VERSION_DRIFT_CODE);
    }
    const currentRaw = currentRow?.sourceVersion?.trim();
    const callerRaw = expectedSourceVersions?.[id]?.trim();
    const current = currentRaw !== undefined && currentRaw.length > 0 ? currentRaw : undefined;
    const caller = callerRaw !== undefined && callerRaw.length > 0 ? callerRaw : undefined;
    if (this.pendingBaselineIds.has(id) ||
      (caller !== undefined && current !== undefined && caller !== current)) {
      throw new Error(SOURCE_VERSION_DRIFT_CODE);
    }
    return caller ?? current;
  }

  private requireExpectedSourceVersion(id: string, expectedSourceVersions?: Record<string, string>): string {
    const resolved = this.resolveExpectedSourceVersion(id, expectedSourceVersions);
    if (resolved === undefined) {
      throw new Error(SOURCE_VERSION_DRIFT_CODE);
    }
    return resolved;
  }

  private applyConfirmedSourceToggle(
    updatedIds: readonly string[],
    enabled: boolean,
    updatedVersions: Record<string, string>,
  ): void {
    if (updatedIds.length === 0) return;
    this.invalidateStaleSourceReads(false, true);
    const singleId = updatedIds.length === 1 ? updatedIds[0] : undefined;
    const idSet = singleId === undefined ? new Set<string>(updatedIds) : undefined;
    let changed = false;
    const nextSources = this.snapshot.sources.map((source: BookSource): BookSource => {
      if (singleId !== undefined ? source.sourceId !== singleId : !idSet!.has(source.sourceId)) return source;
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

  private isSourceVersionDriftError(error: unknown): boolean {
    if (error instanceof RulesMutationError) return error.sourceVersionConflict;
    if (errorMessageOf(error) === SOURCE_VERSION_DRIFT_CODE) return true;
    return error instanceof ReaderCoreRequestError &&
      error.event.error.details?.['reason'] === 'sourceVersionConflict';
  }

  private formatUserMutationError(error: unknown): string {
    return this.isSourceVersionDriftError(error) ? SOURCE_VERSION_DRIFT_USER_MESSAGE : errorMessageOf(error);
  }

  async setEnabled(identity: string, sourceIds: string[], enabled: boolean,
    suppressSuccessStatus: boolean = false,
    expectedSourceVersions?: Record<string, string>,
    waitForReadback: boolean = true): Promise<SourceToggleBatchResult> {
    const uniqueIds = Array.from(new Set(sourceIds));
    const lease = this.lease;
    if (uniqueIds.length === 0 || lease === undefined || !this.isCurrent(identity)) {
      return { updatedIds: [], failedCount: 0, blocked: false };
    }
    const libraryActive = this.owner.currentLibraryActivationChecker();
    const writeCurrent = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner) && libraryActive();
    const libraryChanged = '书库已切换或正在恢复，未写入的书源开关已取消，请重新读取后选择';
    const current = (): boolean => this.lease === lease && this.isCurrent(identity);
    const actionVersions = expectedSourceVersions;
    if (!waitForReadback) lease.pendingDeferredToggles++;
    return this.writes.enqueue(async (): Promise<SourceToggleBatchResult> => {
      const updatedIds: string[] = [];
      const updatedVersions: Record<string, string> = {};
      try {
        if (!writeCurrent()) throw new Error(libraryChanged);
        for (const id of uniqueIds) {
          this.requireExpectedSourceVersion(id, actionVersions);
        }
        const flushConfirmedBatch = (batch: readonly string[]): void => {
          if (batch.length === 0) return;
          if (!writeCurrent()) return;
          if (current()) {
            this.applyConfirmedSourceToggle(batch, enabled, updatedVersions);
            if (this.listReadError === undefined && this.status.recoveryWarning !== true) {
              this.publish('idle', '');
            } else {
              this.publishSnapshot();
            }
          } else if (this.lease === undefined) {
            this.applyConfirmedSourceToggle(batch, enabled, updatedVersions);
          } else {
            this.invalidateStaleSourceReads(false, true);
            this.scheduleSourceRefresh(this.lease.identity);
          }
        };
        if (uniqueIds.length === 1) {
          if (!writeCurrent()) throw new Error(libraryChanged);
          const id = uniqueIds[0];
          const expectedSourceVersion = this.requireExpectedSourceVersion(id, actionVersions);
          const confirmedVersion = await this.gateway.updateSource(id, { enabled, expectedSourceVersion }, writeCurrent);
          updatedIds.push(id);
          if (typeof confirmedVersion === 'string' && confirmedVersion.trim().length > 0) {
            updatedVersions[id] = confirmedVersion.trim();
          }
          flushConfirmedBatch([id]);
        } else {
          for (let offset = 0; offset < uniqueIds.length; offset += MAX_SOURCE_UPDATE_BATCH_ITEMS) {
            if (!writeCurrent()) throw new Error(libraryChanged);
            const chunkIds = uniqueIds.slice(offset, offset + MAX_SOURCE_UPDATE_BATCH_ITEMS);
            const updates: SourceUpdateBatchItem[] = chunkIds.map((id: string): SourceUpdateBatchItem => ({
              sourceId: id,
              enabled,
              expectedSourceVersion: this.requireExpectedSourceVersion(id, actionVersions),
            }));
            const batchResult = await this.gateway.updateSourcesBatch(updates, writeCurrent);
            for (const id of chunkIds) {
              updatedIds.push(id);
              const nextVersion = batchResult.updatedVersions[id];
              if (typeof nextVersion === 'string' && nextVersion.trim().length > 0) {
                updatedVersions[id] = nextVersion.trim();
              }
            }
            flushConfirmedBatch(chunkIds);
          }
        }
        if (writeCurrent() && current()) {
          this.observe('source.toggle', identity, updatedIds.length);
          const previous = this.consumePendingToggleRefresh();
          const actionRevision = ++this.explicitActionRevision;
          this.pendingToggleRefresh = {
            lease,
            actionRevision,
            updatedIds: Array.from(new Set([...(previous?.updatedIds ?? []), ...updatedIds])),
            suppressSuccessStatus: (previous?.suppressSuccessStatus ?? true) && suppressSuccessStatus,
          };
          if (waitForReadback) {
            this.clearScheduledRefresh();
            await this.performReload(identity, actionRevision);
          } else {
            this.scheduleSourceRefresh(identity);
          }
        }
        const result: SourceToggleBatchResult = { updatedIds, failedCount: 0, blocked: false };
        if (Object.keys(updatedVersions).length > 0) {
          return { ...result, updatedVersions };
        }
        return result;
      } catch (error) {
        const sameLibrary = writeCurrent();
        const blocked = sameLibrary && this.gateway.originalMutationSnapshot()?.blocked === true;
        const isVersionDrift = sameLibrary && this.isSourceVersionDriftError(error);
        const baseMessage = sameLibrary ? this.formatUserMutationError(error) : libraryChanged;
        const message = sameLibrary && updatedIds.length > 0 && uniqueIds.length > MAX_SOURCE_UPDATE_BATCH_ITEMS
          ? `已更新 ${updatedIds.length} 个书源，其余批次失败：${baseMessage}`
          : baseMessage;
        if (!sameLibrary && current()) {
          const actionRevision = this.explicitActionRevision;
          await this.owner.libraryReplacementSettled();
          if (current() && this.explicitActionRevision === actionRevision) {
            this.pendingCatalogRefresh = true;
            this.handleReloadFailure(new Error(message), actionRevision);
          }
        } else if (sameLibrary && (this.lease === undefined || current())) {
          if (!this.shouldPreserveBlockedRecoveryWarning(blocked)) {
            const autoClearDrift = isVersionDrift && !blocked && updatedIds.length === 0;
            if (isVersionDrift && !blocked) this.invalidateStaleSourceReads(false);
            if (autoClearDrift) this.listNeedsRefresh = true;
            this.publishUserStatus(blocked ? 'warning' : 'error', message, blocked,
              autoClearDrift ? { sourceVersionDrift: true } : undefined);
          }
          if (current() && updatedIds.length > 0) {
            this.clearScheduledRefresh();
            const reloadOutcome = await this.performReload(identity, this.explicitActionRevision, { preserveExistingStatusOnError: true });
            if (reloadOutcome === 'failed' && current()) {
              this.listNeedsRefresh = true;
              this.publishSnapshot();
            }
          }
        }
        const failureResult: SourceToggleBatchResult = {
          updatedIds,
          failedCount: Math.max(1, uniqueIds.length - updatedIds.length),
          blocked,
          errorMessage: message,
          diagnosticCode: isVersionDrift ? SOURCE_VERSION_DRIFT_CODE : undefined,
        };
        if (Object.keys(updatedVersions).length > 0) {
          return { ...failureResult, updatedVersions };
        }
        return failureResult;
      } finally {
        if (!waitForReadback) {
          lease.pendingDeferredToggles--;
          if (current() && lease.pendingDeferredToggles === 0 && lease.deferredRefresh) this.scheduleSourceRefresh(identity);
        }
      }
    });
  }

  private deleteRequestMatchesGroup(ids: readonly string[], group: string, catalog: SourceGroupCatalogData | undefined): boolean {
    if (group === '' || catalog === undefined) return true;
    const assigned = new Map<string, string>();
    for (const member of catalog.memberships) {
      if (member.groupId.length > 0 && !assigned.has(member.sourceId)) {
        assigned.set(member.sourceId, member.groupId);
      }
    }
    return ids.every((id: string): boolean => group === 'ungrouped' ? !assigned.has(id) : assigned.get(id) === group);
  }

  private applyConfirmedSourceDeletion(deletedIds: readonly string[], deletedCount: number, isActive: boolean): void {
    this.invalidateStaleSourceReads(true);
    if (deletedCount <= 0) return;
    if (deletedCount === deletedIds.length) {
      const removed = new Set<string>(deletedIds);
      for (const id of deletedIds) {
        this.confirmedDeletedIds.add(id);
        this.pendingBaselineIds.delete(id);
      }
      const nextSources = this.snapshot.sources.filter((row: BookSource): boolean => !removed.has(row.sourceId));
      const catalog = this.snapshot.catalog;
      if (catalog !== undefined) {
        const nextMemberships = catalog.memberships.filter((member: SourceGroupMembership): boolean =>
          !removed.has(member.sourceId));
        this.snapshot = { ...this.snapshot, catalog: { ...catalog, memberships: nextMemberships } };
      }
      if (isActive) {
        this.listReadError = undefined;
        this.publish('idle', '', nextSources);
      } else {
        this.snapshot = {
          ...this.snapshot,
          sources: nextSources,
          pendingBaselineSourceIds: Array.from(this.pendingBaselineIds),
          revision: this.snapshot.revision + 1,
        };
        this.checkSessionInstance?.updateSources(nextSources);
      }
      return;
    }
    for (const id of deletedIds) {
      this.pendingBaselineIds.add(id);
    }
    this.snapshot = {
      ...this.snapshot,
      pendingBaselineSourceIds: Array.from(this.pendingBaselineIds),
      revision: this.snapshot.revision + 1,
    };
  }

  async deleteSources(identity: string, request: SourceDeleteRequest,
    expectedSourceVersions?: Record<string, string>): Promise<void> {
    const lease = this.lease;
    const hasEmptyId = request.ids.some((id: string): boolean => id.trim().length === 0);
    const uniqueIds = Array.from(new Set(request.ids.map((id: string): string => id.trim()).filter((id: string): boolean => id.length > 0)));
    await this.mutate(identity, async (current: () => boolean): Promise<string> => {
      const valid = (): boolean => {
        if (this.lease !== lease || !current() || hasEmptyId || uniqueIds.length === 0 ||
          (!request.batch && uniqueIds.length !== 1) ||
          !sourceDeleteVersionCurrent(request, this.snapshot.revision, this.snapshot.catalog)) {
          return false;
        }
        const existingIds = new Set<string>(this.snapshot.sources.map((row: BookSource): string => row.sourceId));
        if (uniqueIds.some((id: string): boolean => this.confirmedDeletedIds.has(id) || !existingIds.has(id))) {
          return false;
        }
        return this.deleteRequestMatchesGroup(uniqueIds, request.group, this.snapshot.catalog);
      };
      if (!valid()) throw new Error('书源或分组已变化，请重新选择');
      if (expectedSourceVersions !== undefined) {
        for (const id of uniqueIds) {
          this.resolveExpectedSourceVersion(id, expectedSourceVersions);
        }
      }
      const result = await this.gateway.deleteSources(uniqueIds, valid);
      this.applyConfirmedSourceDeletion(uniqueIds, result.deletedCount, current());
      return `已删除 ${result.deletedCount} 个书源` +
        (result.cookieCleanupFailures > 0 ? `，${result.cookieCleanupFailures} 个登录会话待清理` : '');
    }, true);
  }

  private applyConfirmedGroupMutation(
    previousCatalog: SourceGroupCatalogData,
    data: SourceGroupMutateData,
    name: string | undefined,
  ): void {
    this.invalidateStaleSourceReads(true);
    let nextGroups: SourceGroupRecord[] = previousCatalog.groups.slice();
    let nextMemberships: SourceGroupMembership[] = previousCatalog.memberships.slice();
    let nextSources: BookSource[] = this.snapshot.sources;
    let sourcesChanged = false;

    if (data.action === 'create' && name !== undefined) {
      const record: SourceGroupRecord = { groupId: data.groupId, name };
      const exists = nextGroups.some((g: SourceGroupRecord): boolean => g.groupId === data.groupId);
      nextGroups = exists
        ? nextGroups.map((g: SourceGroupRecord): SourceGroupRecord => g.groupId === data.groupId ? record : g)
        : nextGroups.concat([record]);
    } else if (data.action === 'rename' && name !== undefined) {
      const oldGroup = previousCatalog.groups.find((g: SourceGroupRecord): boolean => g.groupId === data.groupId);
      nextGroups = nextGroups.map((g: SourceGroupRecord): SourceGroupRecord =>
        g.groupId === data.groupId ? { ...g, name } : g);
      if (oldGroup !== undefined) {
        const memberIds = new Set<string>(
          previousCatalog.memberships
            .filter((m: SourceGroupMembership): boolean => m.groupId === data.groupId)
            .map((m: SourceGroupMembership): string => m.sourceId),
        );
        nextSources = nextSources.map((source: BookSource): BookSource => {
          if (memberIds.has(source.sourceId) && source.group === oldGroup.name) {
            sourcesChanged = true;
            return { ...source, group: name };
          }
          return source;
        });
      }
    } else if (data.action === 'delete' || data.action === 'assign') {
      const deleting = data.action === 'delete';
      const targetId = deleting ? '' : data.groupId;
      if (deleting) {
        nextGroups = nextGroups.filter((g: SourceGroupRecord): boolean => g.groupId !== data.groupId);
      }
      const targetGroup = targetId === ''
        ? undefined
        : nextGroups.find((g: SourceGroupRecord): boolean => g.groupId === targetId);
      // An empty group ID is an explicit membership. Keep it even if both readbacks fail.
      const affectedIds = new Set<string>(deleting
        ? previousCatalog.memberships.filter((m: SourceGroupMembership): boolean => m.groupId === data.groupId)
          .map((m: SourceGroupMembership): string => m.sourceId)
        : data.affectedSourceIds);
      nextMemberships = nextMemberships.filter((m: SourceGroupMembership): boolean => !affectedIds.has(m.sourceId));
      for (const sourceId of affectedIds) {
        nextMemberships.push({ sourceId, groupId: targetId, locallyAssigned: true });
      }
      nextSources = nextSources.map((source: BookSource): BookSource => {
        if (!affectedIds.has(source.sourceId)) return source;
        const nextGroupName = targetId === '' ? undefined : (targetGroup?.name ?? source.group);
        if (source.group === nextGroupName) return source;
        sourcesChanged = true;
        return { ...source, group: nextGroupName };
      });
    }

    const nextCatalog: SourceGroupCatalogData = {
      version: data.version,
      revision: data.revision,
      groups: nextGroups,
      memberships: nextMemberships,
    };
    this.snapshot = {
      ...this.snapshot,
      catalog: nextCatalog,
      sources: nextSources,
      revision: sourcesChanged ? this.snapshot.revision + 1 : this.snapshot.revision,
    };
    if (sourcesChanged) {
      this.checkSessionInstance?.updateSources(nextSources);
    }
  }

  async editGroupWithOutcome(
    identity: string,
    request: SourceGroupMutationRequest,
    rejectionOwner: 'page' | 'editor' = 'page',
  ): Promise<SourceGroupEditResult> {
    let failureError: string | undefined;
    let failureBlocked = false;
    const outcome = await this.mutateWithRevision(identity, async (current: () => boolean): Promise<string> => {
      try {
        const catalog = this.snapshot.catalog;
        if (catalog === undefined) throw new Error('请先读取分组目录');
        if (request.expectedRevision !== undefined && request.expectedRevision !== catalog.revision) {
          throw new Error('分组已变化，请重新选择');
        }
        if (request.expectedListRevision !== undefined && request.expectedListRevision !== this.snapshot.revision) {
          throw new Error('书源或分组已变化，请重新选择');
        }
        const action = request.action;
        let name: string | undefined;
        if (action === 'create' || action === 'rename') {
          name = (request.nameDraft ?? '').trim();
          if (name.length === 0) throw new Error('请输入分组名称');
          const nameError = sourceGroupNameError(name, catalog.groups, action === 'rename' ? request.groupId : undefined);
          if (nameError.length > 0) throw new Error(nameError);
        }
        if ((action === 'rename' || action === 'delete') &&
          (!request.groupId || !catalog.groups.some((g: SourceGroupRecord): boolean => g.groupId === request.groupId))) {
          throw new Error('分组已变化，请重新选择');
        }
        let sourceIds: string[] | undefined = undefined;
        if (action === 'assign') {
          if (request.groupId === undefined ||
            (request.groupId !== '' && !catalog.groups.some((g: SourceGroupRecord): boolean => g.groupId === request.groupId))) {
            throw new Error('分组已变化，请重新选择');
          }
          const rawSourceIds = request.sourceIds ?? [];
          if (rawSourceIds.some((id: string): boolean => id.trim().length === 0)) {
            throw new Error('书源或分组已变化，请重新选择');
          }
          sourceIds = Array.from(new Set(rawSourceIds.map((id: string): string => id.trim())));
          if (sourceIds.length === 0 || sourceIds.some((id: string): boolean => this.confirmedDeletedIds.has(id))) {
            throw new Error('书源或分组已变化，请重新选择');
          }
          if (request.expectedSourceVersions !== undefined) {
            for (const id of sourceIds) {
              this.resolveExpectedSourceVersion(id, request.expectedSourceVersions);
            }
          }
        }
        const input: SourceGroupMutateParams = {
          action,
          expectedRevision: catalog.revision,
          groupId: action === 'rename' || action === 'delete' ? request.groupId : undefined,
          name,
          targetGroupId: action === 'assign' ? request.groupId : undefined,
          sourceIds,
        };
        const valid = (): boolean => current() && this.snapshot.catalog?.revision === catalog.revision;
        const data = await this.gateway.mutateSourceGroup(input, valid);
        this.applyConfirmedGroupMutation(catalog, data, name);
        return '分组已保存';
      } catch (error) {
        failureBlocked = this.gateway.originalMutationSnapshot()?.blocked === true;
        failureError = this.formatUserMutationError(error);
        throw error;
      }
    }, true, undefined, rejectionOwner);
    if (outcome === undefined) {
      return {
        ok: false,
        blocked: failureBlocked || this.gateway.originalMutationSnapshot()?.blocked === true,
        errorMessage: failureError,
      };
    }
    return { ok: true, blocked: false };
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

  /** A new preview may bind only after both reads. It never replays an import. */
  async readImportTargets(identity: string): Promise<SourceManagementSnapshot | undefined> {
    if (!this.isCurrent(identity)) return undefined;
    this.pendingCatalogRefresh = true;
    const status = await this.performReload(identity);
    return status === 'committed' && !this.pendingCatalogRefresh && this.isCurrent(identity)
      ? this.snapshot : undefined;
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

  private optionalJsonString(obj: JsonObject | undefined, key: string): string | undefined {
    if (obj === undefined) return undefined;
    const val = obj[key];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
  }

  private buildProjectedSourceFromPayload(
    sourceId: string,
    payload: JsonObject | undefined,
    existing: BookSource | undefined,
    confirmedName?: string,
    confirmedGroupName?: string,
    fallbackCategory?: BookSource['category'],
  ): BookSource {
    const name = confirmedName?.trim() ||
      this.optionalJsonString(payload, 'bookSourceName') ||
      existing?.name ||
      sourceId;
    const baseUrl = this.optionalJsonString(payload, 'baseUrl') ??
      this.optionalJsonString(payload, 'bookSourceUrl') ??
      existing?.baseUrl ??
      sourceId;
    const groupFromPayload = payload !== undefined && typeof payload['bookSourceGroup'] === 'string'
      ? (payload['bookSourceGroup'].trim().length > 0 ? payload['bookSourceGroup'].trim() : undefined)
      : existing?.group;
    const group = confirmedGroupName !== undefined ? confirmedGroupName : groupFromPayload;
    // A subscription receipt may omit the raw definition. Keep known hints
    // until readback in that case. When given a definition, it replaces both hints.
    let loginUrl = existing?.loginUrl;
    let hasLoginUi = existing?.hasLoginUi;
    if (payload !== undefined) {
      loginUrl = this.optionalJsonString(payload, 'loginUrl');
      const loginUi = this.optionalJsonString(payload, 'loginUi');
      const declaresLoginUi = loginUi !== undefined && loginUi !== 'null' &&
        !(loginUi.startsWith('[') && loginUi.endsWith(']') && loginUi.slice(1, -1).trim().length === 0);
      hasLoginUi = declaresLoginUi ? true : undefined;
    }
    const enabled = payload !== undefined && typeof payload['enabled'] === 'boolean'
      ? payload['enabled']
      : (existing?.enabled ?? true);
    const enabledExplore = payload !== undefined && typeof payload['enabledExplore'] === 'boolean'
      ? payload['enabledExplore']
      : (existing?.enabledExplore ?? false);
    const category = payload !== undefined
      ? classifyReaderSource({ bookSourceType: payload['bookSourceType'], name, group, sourceId, baseUrl })
      : (fallbackCategory ?? existing?.category ?? 'novel');
    return {
      ...(existing ?? {}),
      sourceId,
      name,
      baseUrl,
      enabled,
      enabledExplore,
      group,
      loginUrl,
      hasLoginUi,
      category,
      sourceVersion: undefined,
    };
  }

  private upsertProjectedSources(updates: readonly BookSource[], isActive: boolean): void {
    if (updates.length === 0) return;
    const byId = new Map<string, BookSource>();
    for (const row of updates) {
      byId.set(row.sourceId, row);
      this.confirmedDeletedIds.delete(row.sourceId);
      this.pendingBaselineIds.add(row.sourceId);
    }
    const seen = new Set<string>();
    const nextSources = this.snapshot.sources.map((row: BookSource): BookSource => {
      const replacement = byId.get(row.sourceId);
      if (replacement !== undefined) {
        seen.add(row.sourceId);
        return replacement;
      }
      return row;
    });
    for (const row of updates) {
      if (!seen.has(row.sourceId)) {
        nextSources.push(row);
      }
    }
    if (isActive) {
      this.listReadError = undefined;
      this.publish('idle', '', nextSources);
    } else {
      this.snapshot = {
        ...this.snapshot,
        sources: nextSources,
        pendingBaselineSourceIds: Array.from(this.pendingBaselineIds),
        revision: this.snapshot.revision + 1,
      };
      this.checkSessionInstance?.updateSources(nextSources);
    }
  }

  private applyConfirmedGroupedImport(
    items: SourceImportCandidate[],
    strategy: SourceImportGroupStrategy,
    target: SourceImportGroupTarget | undefined,
    outcome: SourceGroupedImportOutcome,
    isActive: boolean,
  ): void {
    this.invalidateStaleSourceReads(true);
    const rows: SourceGroupedImportRow[] = outcome.results.length > 0
      ? outcome.results.filter((row: SourceGroupedImportRow): boolean => row.status === 'imported')
      : outcome.sourceIds.map((sourceId: string, idx: number): SourceGroupedImportRow => ({
          index: idx, sourceId, status: 'imported',
        }));
    const catalog = this.snapshot.catalog;
    const nextGroups: SourceGroupRecord[] = catalog?.groups.slice() ?? [];
    let nextMemberships: SourceGroupMembership[] = catalog?.memberships.slice() ?? [];
    const groupNameById = new Map<string, string>();
    for (const g of nextGroups) {
      groupNameById.set(g.groupId, g.name);
    }
    const updates: BookSource[] = [];
    for (const row of rows) {
      const candidate = items.find((item: SourceImportCandidate): boolean => item.sourceId === row.sourceId);
      const existing = this.snapshot.sources.find((s: BookSource): boolean => s.sourceId === row.sourceId);
      let resolvedGroupId = row.groupId;
      if (resolvedGroupId === undefined && strategy === 'all' && target?.groupId !== undefined) {
        resolvedGroupId = target.groupId;
      }
      if (resolvedGroupId !== undefined && resolvedGroupId.length > 0 && !groupNameById.has(resolvedGroupId)) {
        const createdName = target?.groupName?.trim();
        if (createdName !== undefined && createdName.length > 0) {
          groupNameById.set(resolvedGroupId, createdName);
          nextGroups.push({ groupId: resolvedGroupId, name: createdName });
        }
      }
      if (resolvedGroupId !== undefined) {
        nextMemberships = nextMemberships.filter((m: SourceGroupMembership): boolean => m.sourceId !== row.sourceId);
        nextMemberships.push({ sourceId: row.sourceId, groupId: resolvedGroupId, locallyAssigned: row.locallyAssigned ?? false });
      }
      let confirmedGroupName: string | undefined = undefined;
      if (resolvedGroupId !== undefined) {
        confirmedGroupName = resolvedGroupId === '' ? '' : (groupNameById.get(resolvedGroupId) ?? target?.groupName?.trim());
      } else if (strategy === 'all' && target?.groupName !== undefined && target.groupName.trim().length > 0) {
        confirmedGroupName = target.groupName.trim();
      }
      const projected = this.buildProjectedSourceFromPayload(
        row.sourceId,
        candidate?.bookSource,
        existing,
        row.name ?? candidate?.name,
        confirmedGroupName === '' ? undefined : confirmedGroupName,
        candidate?.category,
      );
      if (confirmedGroupName === '') {
        projected.group = undefined;
      }
      updates.push(projected);
    }
    if (catalog !== undefined) {
      this.snapshot = {
        ...this.snapshot,
        catalog: {
          ...catalog,
          revision: outcome.revision,
          groups: nextGroups,
          memberships: nextMemberships,
        },
      };
    }
    this.upsertProjectedSources(updates, isActive);
  }

  private applyConfirmedDocumentImport(text: string, summary: SourceImportSummary, isActive: boolean): void {
    this.invalidateStaleSourceReads(true);
    if (summary.sourceIds.length === 0) return;
    const rawByUrl = new Map<string, JsonObject>();
    try {
      const parsed = JSON.parse(text) as unknown;
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of entries) {
        if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
          const obj = entry as JsonObject;
          const url = this.optionalJsonString(obj, 'bookSourceUrl');
          if (url !== undefined) rawByUrl.set(url, obj);
        }
      }
    } catch (_) { /* Fallback to confirmed sourceIds if text cannot be re-parsed. */ }
    const prepared = this.gateway.prepareGroupedSourceDocument(text);
    const updates: BookSource[] = [];
    for (const sourceId of summary.sourceIds) {
      const candidate = prepared.items.find((item: SourceImportCandidate): boolean => item.sourceId === sourceId);
      const raw = candidate?.bookSource ?? rawByUrl.get(sourceId);
      const existing = this.snapshot.sources.find((s: BookSource): boolean => s.sourceId === sourceId);
      updates.push(this.buildProjectedSourceFromPayload(
        sourceId,
        raw,
        existing,
        candidate?.name,
        undefined,
        candidate?.category,
      ));
    }
    this.upsertProjectedSources(updates, isActive);
  }

  private formatImportStatus(importedCount: number, failedCount: number): SourceMutationSpec {
    if (importedCount > 0) {
      if (failedCount > 0) {
        return { message: `已导入 ${importedCount} 个书源，${failedCount} 个失败`, statusKind: 'warning' };
      }
      return { message: `已导入 ${importedCount} 个书源`, statusKind: 'success' };
    }
    if (failedCount > 0) {
      return { message: `未导入书源，${failedCount} 个失败`, statusKind: 'warning' };
    }
    return { message: '', statusKind: 'success' };
  }

  async importSources(identity: string, onlineUrl?: string): Promise<SourceImportSummary | undefined> {
    const text = await this.fetchDocument(identity, onlineUrl ?? '');
    if (text === undefined) return undefined;
    const outcome = await this.mutateWithRevision(
      identity,
      async (current: () => boolean): Promise<SourceImportSummary> => {
        const summary = await this.gateway.importBookSourceDocument(text, current);
        this.applyConfirmedDocumentImport(text, summary, current());
        return summary;
      },
      true,
      (summary: SourceImportSummary): SourceMutationSpec => this.formatImportStatus(summary.importedCount, summary.failedCount),
    );
    return outcome?.value;
  }

  private checkNewSource(items: SourceImportCandidate[]): void {
    if (this.snapshot.catalog === undefined) throw new Error('请先读取分组目录');
    requireNewSource(items, this.snapshot.catalog, this.snapshot.sources);
  }

  async saveImport(
    identity: string,
    items: SourceImportCandidate[],
    revision: number,
    strategy: SourceImportGroupStrategy,
    target?: SourceImportGroupTarget,
    creating: boolean = false,
    expectedListRevision?: number,
    expectedSourceVersions?: Record<string, string>,
    onPending?: (operationId: string) => void,
  ): Promise<SourceGroupedImportOutcome | undefined> {
    const outcome = await this.mutateWithRevision(
      identity,
      async (current: () => boolean): Promise<SourceGroupedImportOutcome> => {
        const catalog = this.snapshot.catalog;
        if (catalog === undefined || catalog.revision !== revision) {
          throw new Error('分组目录已变化，请重新核对导入预览');
        }
        if (expectedListRevision !== undefined && expectedListRevision !== this.snapshot.revision) {
          throw new Error('书源列表已变化，请重新核对导入预览');
        }
        if (target?.groupId !== undefined && target.groupId.length > 0 &&
          !catalog.groups.some((g: SourceGroupRecord): boolean => g.groupId === target.groupId)) {
          throw new Error('分组已变化，请重新选择');
        }
        if (expectedSourceVersions !== undefined) {
          for (const item of items) {
            if (Object.prototype.hasOwnProperty.call(expectedSourceVersions, item.sourceId)) {
              this.resolveExpectedSourceVersion(item.sourceId, expectedSourceVersions);
            }
          }
        }
        if (creating) this.checkNewSource(items);
        let plan: SourceGroupedImportPlan | undefined;
        try {
          const result = await this.gateway.importGroupedSources(items, revision, strategy, target, current,
            (value: SourceGroupedImportPlan): void => { plan = value; }, expectedSourceVersions);
          this.applyConfirmedGroupedImport(items, strategy, target, result, current());
          return result;
        } catch (error) {
          const state = this.gateway.originalMutationSnapshot();
          if (plan !== undefined && state?.blocked === true && state.operationId !== undefined &&
            state.method === 'source.import.grouped') {
            this.pendingImport = { plan, id: state.operationId };
            onPending?.(state.operationId);
          }
          throw error as Error;
        }
      },
      true,
      (result: SourceGroupedImportOutcome): SourceMutationSpec =>
        this.formatImportStatus(result.addedCount + result.updatedCount, result.failedCount),
    );
    return outcome?.value;
  }

  /** Commits selected import candidates and optionally persists their online subscription. */
  async commitImport(identity: string, request: SourceCommitImportRequest): Promise<SourceCommitImportOutcome | undefined> {
    const catalog = this.snapshot.catalog;
    if (catalog === undefined) throw new Error('请先读取分组目录');
    if (request.expectedListRevision !== undefined && request.expectedListRevision !== this.snapshot.revision) {
      throw new Error('书源列表已变化，请重新核对导入预览');
    }
    const selected = new Set(request.includedIndexes);
    const rows = request.candidates.filter((row: SourceImportCandidate): boolean => row.supported && selected.has(row.index));
    const groupId = request.groupId !== undefined && request.groupId.length > 0 ? request.groupId : undefined;
    const groupName = groupId === undefined ? request.groupName?.trim() : undefined;
    const target: SourceImportGroupTarget | undefined = request.strategy === 'preserve' ? undefined : { groupId, groupName };
    const outcome = await this.saveImport(
      identity,
      rows,
      request.expectedCatalogRevision ?? catalog.revision,
      request.strategy,
      target,
      request.creating === true,
      request.expectedListRevision,
      request.expectedSourceVersions,
      request.onPending,
    );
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

  pendingImportRecovery(): string | undefined {
    const state = this.gateway.originalMutationSnapshot();
    return this.pendingImport !== undefined && state?.blocked === true && !state.busy &&
      state.operationId === this.pendingImport.id ? this.pendingImport.id : undefined;
  }

  async loadEditor(identity: string, sourceId: string): Promise<string> {
    return this.gateway.loadEditableSource(sourceId, (): boolean => this.isCurrent(identity));
  }

  private applyConfirmedSourceEdit(sourceId: string, draft: string, isActive: boolean): void {
    this.invalidateStaleSourceReads(false);
    let payload: JsonObject | undefined;
    try {
      const parsed = JSON.parse(draft) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        payload = parsed as JsonObject;
      }
    } catch (_) { /* Keep existing metadata if draft cannot be re-parsed. */ }
    const existing = this.snapshot.sources.find((s: BookSource): boolean => s.sourceId === sourceId);
    const projected = this.buildProjectedSourceFromPayload(sourceId, payload, existing);
    this.upsertProjectedSources([projected], isActive);
  }

  async saveEditor(identity: string, sourceId: string, draft: string): Promise<boolean> {
    return (await this.mutateWithRevision(
      identity,
      async (current: () => boolean): Promise<boolean> => {
        if (this.confirmedDeletedIds.has(sourceId)) {
          throw new Error('原始书源已删除，请重新选择');
        }
        await this.gateway.saveEditableSource(sourceId, draft, undefined, current);
        this.applyConfirmedSourceEdit(sourceId, draft, current());
        return true;
      },
      false,
      (): SourceMutationSpec => ({ message: '书源已保存', statusKind: 'success' }),
    ))?.value === true;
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
    const form = this.loginSession.begin(inspection, source.baseUrl || source.sourceId);
    this.loginForm = form;
    return form;
  }

  /** Inspects source login mode, opens webview directly, and returns form state only for form logins. */
  async beginLogin(identity: string, source: BookSource): Promise<SourceLoginFormState | undefined> {
    try {
      const login = await this.login(identity, source);
      if (login === undefined || !this.isCurrent(identity)) return undefined;
      if (login.mode === 'webview') {
        this.loginSession.retire();
        this.loginForm = undefined;
        await this.openLoginPage(identity, source, login.loginUrl ?? source.loginUrl ?? '');
        return undefined;
      }
      if (login.mode !== 'form') {
        this.loginSession.retire();
        this.loginForm = undefined;
        throw new Error('当前书源未配置登录入口');
      }
      return login;
    } catch (error) {
      if (isLoginCancelledError(error)) return undefined;
      throw error;
    }
  }

  loginValue(form: SourceLoginFormState, name: string, value: string): SourceLoginFormState {
    const next = this.loginSession.setValue(form.sourceId, form.generation, name, value);
    this.loginForm = next;
    return next;
  }

  cancelLogin(): void {
    this.loginSession.retire();
    this.loginForm = undefined;
    this.publishSnapshot();
  }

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
    if (!active() || this.loginForm?.submitting === true) return undefined;
    const values = this.loginSession.beginSubmit(form.sourceId, form.generation);
    this.loginForm = this.loginSession.snapshot();
    this.publishSnapshot();
    return this.writes.enqueue(async (): Promise<SourceLoginSubmission | undefined> => {
      if (!active()) return undefined;
      let loginError: string | undefined;
      try {
        let result = await this.gateway.submitLogin(form.sourceId, values, action, undefined, active);
        if (!active()) return undefined;
        await this.owner.sourceHost.rememberSourceLoginState(form.sourceId, result.updatedLoginHeader, result.updatedLoginInfo,
          result.removedLoginHeader, form.sourceBaseUrl);
        if (!active()) return undefined;
        if (result.request !== undefined) {
          const httpResp = await this.owner.sourceHost.executeSourceLoginRequest(result.request, active);
          if (!active()) return undefined;
          const responseBody = typeof httpResp['body'] === 'string' ? httpResp['body'] : undefined;
          result = await this.gateway.submitLogin(form.sourceId, values, action, responseBody, active);
          if (!active()) return undefined;
          await this.owner.sourceHost.rememberSourceLoginState(form.sourceId, result.updatedLoginHeader, result.updatedLoginInfo,
            result.removedLoginHeader, form.sourceBaseUrl);
        }
        if (!active()) return undefined;
        await this.gateway.clearSourceCheckReports([form.sourceId], active).catch((): void => {
          /* Report clearing failure does not undo an accepted login. */
        });
        if (!active()) return undefined;
        this.invalidateStaleSourceReads(false);
        const actionRevision = ++this.explicitActionRevision;
        this.listReadError = undefined;
        this.status = { kind: 'success', message: '登录请求已完成' };
        await this.performReload(identity, actionRevision, { confirmedMessage: '登录请求已完成' });
        if (!active()) return undefined;
        return result;
      } catch (error) {
        loginError = resolveSourceLoginFailureMessage(error);
        throw error;
      } finally {
        if (active()) {
          this.loginForm = this.loginSession.finishSubmit(form.sourceId, form.generation, loginError);
          this.publishSnapshot();
        }
      }
    });
  }

  private formatSubscriptionReadError(confirmedMessage: string | undefined, raw: string): string {
    return this.formatMutationReadError(confirmedMessage, raw);
  }

  async loadSubscriptions(identity: string, explicitActionRevision: number = this.explicitActionRevision): Promise<void> {
    await this.readSubscriptions(identity, { explicitActionRevision });
  }

  private async readSubscriptions(identity: string, options: SourceSubscriptionReadOptions): Promise<string | undefined> {
    if (!this.isCurrent(identity)) return undefined;
    const generation = ++this.subscriptionGeneration;
    const current = (): boolean => this.isCurrent(identity) && this.subscriptionGeneration === generation;
    this.snapshot = { ...this.snapshot, subscriptionsLoading: true };
    this.publishSnapshot();
    try {
      const rows = await this.rules.listRuleSubscriptions(current);
      if (!current()) return undefined;
      this.subscriptionLoadFailed = false;
      this.subscriptionListReadError = '';
      if (this.status.subscriptionLoadError === true) {
        if (this.listReadError === undefined && !this.listNeedsRefresh && this.status.kind === 'error') {
          this.status = { kind: 'idle', message: '' };
        } else {
          this.status = { ...this.status, subscriptionLoadError: false };
        }
      }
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
      const message = this.formatSubscriptionReadError(options.confirmedMessage, raw);
      this.subscriptionLoadFailed = true;
      this.subscriptionListReadError = message;
      this.snapshot = {
        ...this.snapshot,
        subscriptionsLoading: false,
        subscriptionsLoaded: false,
      };
      if (options.preserveExistingStatusOnError === true) {
        // The existing error belongs to the write. A list retry may only
        // clear errors that this read actually published.
        this.publishSnapshot();
        return raw;
      }
      const canPublishSubscriptionGlobalError =
        this.status.recoveryWarning !== true &&
        this.listReadError === undefined &&
        (this.status.kind === 'idle' ||
          this.status.kind === 'loading' ||
          this.status.subscriptionLoadError === true ||
          options.confirmedMessage !== undefined);
      if (this.explicitActionRevision === options.explicitActionRevision && canPublishSubscriptionGlobalError) {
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
    if (!this.isCurrent(identity)) return undefined;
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

  async saveSubscription(identity: string, draft: SourceSubscriptionDraft): Promise<boolean> {
    return (await this.saveSubscriptionWithOutcome(identity, draft)).saved;
  }

  async saveSubscriptionWithOutcome(
    identity: string,
    draft: SourceSubscriptionDraft,
    imported?: SourceImportCandidate[],
    rejectionOwner: 'page' | 'editor' = 'page',
  ): Promise<SourceSubscriptionSaveResult> {
    let failureError: string | undefined;
    let failureBlocked: boolean = false;
    const mutation = await this.mutateWithRevision<InternalSaveResult>(
      identity,
      async (current: () => boolean): Promise<InternalSaveResult> => {
        try {
          this.rules.observeWrites(undefined, current);
          if (imported === undefined) {
            const expected = draft.expected;
            if (draft.id !== expected?.id || (expected !== undefined && draft.type !== expected.type)) {
              throw new Error('订阅已变化，请重新读取');
            }
            const next: RuleSubscriptionDraft = {
              name: draft.name, url: draft.url, type: draft.type,
              autoUpdate: draft.autoUpdate, customOrder: draft.customOrder,
              update: expected?.url === draft.url ? expected.update : 0,
            };
            if (expected !== undefined) next.id = expected.id;
            let rows: ManagedRuleSubscription[] = [];
            const confirmed = await this.rules.saveRuleSubscription(next, async (id: number): Promise<void> => {
              rows = await this.rules.listRuleSubscriptions(current);
              requireSubscriptionTarget(rows, id, expected);
            });
            if (current()) {
              this.seedSubscriptionsIfUnloaded(rows);
              this.applyConfirmedSubscription(confirmed);
              this.listReadError = undefined;
              this.publish('idle', '');
            }
            return { message: '订阅已保存', baselineStatus: 'confirmed', statusKind: 'success' };
          }
          const rows = await this.rules.listRuleSubscriptions(current);
          const duplicate = (sub: ManagedRuleSubscription): boolean =>
            sub.type === 0 && this.gateway.sameSubscriptionProvider(sub.url, draft.url);
          if (rows.some(duplicate)) {
            if (current()) this.seedSubscriptionsIfUnloaded(rows);
            return { message: '已保留已有书源订阅', baselineStatus: 'preserved', statusKind: 'success' };
          }
          const subscription = await this.rules.saveRuleSubscription(draft, async (id: number): Promise<void> => {
            const latest = await this.rules.listRuleSubscriptions(current);
            if (latest.some(duplicate)) throw new Error('该链接已添加为订阅');
            requireSubscriptionTarget(latest, id);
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
        } catch (error) {
          failureBlocked = this.gateway.originalMutationSnapshot()?.blocked === true;
          failureError = this.formatUserMutationError(error);
          throw error;
        }
      },
      false,
      (result: InternalSaveResult): SourceMutationSpec => ({
        message: result.message,
        statusKind: result.statusKind,
      }),
      rejectionOwner,
    );
    const listReadError = await this.readSubscriptionsAfterMutation(
      identity,
      mutation?.actionRevision,
      mutation?.value.message,
    );
    if (mutation === undefined) {
      return {
        saved: false,
        blocked: failureBlocked || this.gateway.originalMutationSnapshot()?.blocked === true,
        errorMessage: failureError,
        listReadError,
      };
    }
    return {
      saved: true,
      blocked: false,
      baselineStatus: mutation.value.baselineStatus,
      listReadError,
    };
  }

  async deleteSubscription(identity: string, id: number, expected: ManagedRuleSubscription): Promise<void> {
    const deleted = await this.mutateWithRevision(identity, async (current: () => boolean): Promise<string> => {
      this.rules.observeWrites(undefined, current);
      await this.rules.deleteRuleSubscription(id, async (): Promise<void> => {
        requireSubscriptionTarget(await this.rules.listRuleSubscriptions(current), id, expected);
      });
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
      if (plan.subscriptionId !== sub.id || plan.targetKind !== 'replaceRule') {
        throw new Error('订阅预览目标类型不符');
      }
      if (!Array.isArray(plan.changes) || !resolveSourceReviewEligibility({ changes: plan.changes, conflicts: [] }).valid) {
        throw new Error('订阅差异无效');
      }
      return { subscription: sub, plan, changes: plan.changes, conflicts: [] };
    }
    const plan = await this.rules.previewSourceSubscription(sub.id, document, baseline, current);
    if (plan.subscriptionId !== sub.id || (plan.targetKind !== undefined && plan.targetKind !== 'bookSource')) {
      throw new Error('订阅预览目标类型不符');
    }
    if (!Array.isArray(plan.changes) || !resolveSourceReviewEligibility({ changes: plan.changes, conflicts: [] }).valid) {
      throw new Error('订阅差异无效');
    }
    const conflicts: SourceSubscriptionConflict[] = [];
    const candidates = plan.changes.some((row: RuleSourceChange): boolean => row.kind === 'conflict')
      ? this.gateway.prepareGroupedSourceDocument(document).items : [];
    for (const row of plan.changes) {
      if (row.kind !== 'conflict' || !current()) continue;
      const candidate = candidates.find((value: SourceImportCandidate): boolean => value.sourceId === row.sourceId);
      if (candidate === undefined || !candidate.supported) continue;
      const existing = await this.gateway.readSourceDefinition(row.sourceId, current);
      if (existing?.hasRawBookSource === true && typeof existing.sourceVersion === 'string' &&
        existing.sourceVersion.trim().length > 0) {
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

  private applyConfirmedSubscriptionSources(
    appliedIds: readonly string[],
    conflicts: readonly SourceSubscriptionConflict[],
    changeById: Map<string, RuleSourceChange>,
    isActive: boolean,
  ): void {
    if (appliedIds.length === 0) return;
    this.invalidateStaleSourceReads(true);
    const conflictById = new Map<string, SourceSubscriptionConflict>();
    for (const conflict of conflicts) {
      conflictById.set(conflict.sourceId, conflict);
    }
    const existingById = new Map<string, BookSource>();
    for (const source of this.snapshot.sources) {
      existingById.set(source.sourceId, source);
    }
    const updates: BookSource[] = [];
    for (const id of appliedIds) {
      const conflict = conflictById.get(id);
      const change = changeById.get(id);
      const existing = existingById.get(id);
      updates.push(this.buildProjectedSourceFromPayload(
        id,
        conflict?.candidate,
        existing,
        change?.name,
      ));
    }
    this.upsertProjectedSources(updates, isActive);
  }

  async applySubscription(identity: string, review: SourceSubscriptionReview, sourceIds: string[]): Promise<SourceSubscriptionApplyOutcome> {
    const applied = await this.mutateWithRevision<InternalApplySubscriptionResult>(
      identity,
      async (current: () => boolean): Promise<InternalApplySubscriptionResult> => {
        const plan = review.plan;
        const subscriptionType = review.subscription.type;
        const targetKindMatches = plan !== undefined && (
          subscriptionType === 2 ? plan.targetKind === 'replaceRule' :
            subscriptionType === 0 ? (plan.targetKind === undefined || plan.targetKind === 'bookSource') : false);
        if (plan === undefined || !targetKindMatches || plan.subscriptionId !== review.subscription.id ||
          typeof plan.planId !== 'string' || plan.planId.trim().length === 0 ||
          typeof plan.expiresAt !== 'number' || !Number.isFinite(plan.expiresAt) || Date.now() >= plan.expiresAt) {
          throw new Error('请重新核对订阅更新预览');
        }
        if (!Array.isArray(review.changes) || !Array.isArray(plan.changes) || !Array.isArray(review.conflicts) ||
          review.changes.length !== plan.changes.length ||
          review.changes.some((row: RuleSourceChange, index: number): boolean => {
            const planned = plan.changes[index];
            return planned === undefined || row.sourceId !== planned.sourceId ||
              row.kind !== planned.kind || row.name !== planned.name;
          })) {
          throw new Error('请重新核对订阅更新预览');
        }
        const eligibility = resolveSourceReviewEligibility({ changes: plan.changes, conflicts: review.conflicts });
        if (!eligibility.valid || (subscriptionType === 2 && review.conflicts.length > 0)) {
          throw new Error('请重新核对订阅更新预览');
        }
        if (!Array.isArray(sourceIds) || sourceIds.some((id: string): boolean =>
          typeof id !== 'string' || id.trim().length === 0)) {
          throw new Error('请选择要应用的订阅更新');
        }
        if (new Set(sourceIds).size !== sourceIds.length) {
          throw new Error('请重新核对订阅更新预览');
        }
        if (sourceIds.length === 0) {
          throw new Error('请选择要应用的订阅更新');
        }
        const selectedIds = sourceIds.slice();
        const selectableIds = new Set<string>(eligibility.selectableIds);
        if (selectedIds.some((id: string): boolean => !selectableIds.has(id))) {
          throw new Error('请重新核对订阅更新预览');
        }
        const changeById = new Map<string, RuleSourceChange>();
        for (const change of plan.changes) {
          changeById.set(change.sourceId, change);
        }
        for (const id of selectedIds) {
          if (this.confirmedDeletedIds.has(id) || this.pendingBaselineIds.has(id)) {
            throw new Error(SOURCE_VERSION_DRIFT_CODE);
          }
        }
        if (subscriptionType === 2) {
          const appliedIds = await this.rules.applyReplaceRuleSubscription(plan, selectedIds, current);
          return {
            message: `已应用 ${appliedIds.length} 项替换规则订阅更新`,
            outcome: 'applied',
          };
        }
        const conflicts = review.conflicts.filter((row: SourceSubscriptionConflict): boolean => selectedIds.includes(row.sourceId));
        for (const row of conflicts) {
          if (typeof row.expectedVersion !== 'string' || row.expectedVersion.trim().length === 0 ||
            row.candidate === null || typeof row.candidate !== 'object' || Array.isArray(row.candidate)) {
            throw new Error('请重新核对订阅更新预览');
          }
        }
        const conflictIds = new Set<string>(conflicts.map((row: SourceSubscriptionConflict): string => row.sourceId));
        const changes = selectedIds.filter((id: string): boolean => !conflictIds.has(id));
        for (const id of changes) {
          const change = changeById.get(id);
          if (change === undefined || (change.kind !== 'added' && change.kind !== 'update')) {
            throw new Error('请重新核对订阅更新预览');
          }
          if (change.kind === 'update' && this.snapshot.revision > 0 &&
            !this.snapshot.sources.some((s: BookSource): boolean => s.sourceId === id)) {
            throw new Error(SOURCE_VERSION_DRIFT_CODE);
          }
        }
        for (const row of conflicts) {
          this.resolveExpectedSourceVersion(row.sourceId, { [row.sourceId]: row.expectedVersion });
        }
        const expiresAt = plan.expiresAt;
        const result = changes.length > 0 ? await this.rules.applySourceSubscription(plan, changes, current) : [];
        const appliedIds: string[] = result.slice();
        let count = result.length;
        let partialError: unknown = undefined;
        // Conditional source.import checks the source version only. Keep the preview
        // deadline through receipt queries and dispatch, then honor the original ACK.
        const canOverwrite = (): boolean => {
          if (!current()) partialError = new Error('订阅更新已中断');
          else if (Date.now() >= expiresAt) partialError = new Error('请重新核对订阅更新预览');
          return partialError === undefined;
        };
        for (const row of conflicts) {
          if (!canOverwrite()) break;
          try {
            this.resolveExpectedSourceVersion(row.sourceId, { [row.sourceId]: row.expectedVersion });
            await this.gateway.overwriteSubscriptionSource(row.sourceId, row.candidate, row.expectedVersion, canOverwrite);
            appliedIds.push(row.sourceId);
            ++count;
          } catch (error) {
            partialError = partialError ?? error;
            break;
          }
        }
        if (appliedIds.length > 0) {
          this.applyConfirmedSubscriptionSources(appliedIds, conflicts, changeById, current());
        }
        if (partialError !== undefined) {
          if (appliedIds.length === 0) {
            throw partialError as Error;
          }
          return {
            message: `已应用 ${count} 项订阅更新，部分冲突覆盖失败，请重新预览后处理剩余项（${this.formatUserMutationError(partialError)}）`,
            outcome: 'partial',
          };
        }
        return {
          message: `已应用 ${count} 项订阅更新`,
          outcome: 'applied',
        };
      },
      true,
      (res: InternalApplySubscriptionResult): SourceMutationSpec => ({
        message: res.message,
        statusKind: res.outcome === 'partial' ? 'warning' : 'success',
      }),
    );
    await this.readSubscriptionsAfterMutation(
      identity,
      applied?.value.outcome === 'partial' ? undefined : applied?.actionRevision,
      applied?.value.outcome === 'partial' ? undefined : applied?.value.message,
    );
    return applied?.value.outcome ?? 'failed';
  }

  loadOriginal(identity: string, retry: boolean, operationId: string, generation: number,
    visible: () => boolean, previewCurrent?: () => boolean): Promise<SourceRecoveredImport | undefined> {
    const lease = this.lease;
    const intent: SourceRecoveryIntent = { operationId, generation, retry, visible, previewCurrent };
    if (lease === undefined || !this.isCurrent(identity) || !this.canRecover(intent)) return Promise.resolve(undefined);
    return this.writes.enqueue(() => this.runLoadOriginal(lease, this.explicitActionRevision, intent));
  }

  private canRecover(intent: SourceRecoveryIntent): boolean {
    if (!intent.visible() || !intent.operationId || !Number.isSafeInteger(intent.generation)) return false;
    const original = this.gateway.originalMutationSnapshot();
    return original?.blocked === true && !original.busy && original.operationId === intent.operationId &&
      original.generation === intent.generation && (!intent.retry || original.canRetryOriginal === true);
  }

  private async runLoadOriginal(lease: SourceLease, actionRevision: number,
    intent?: SourceRecoveryIntent): Promise<SourceRecoveredImport | undefined> {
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
      let receipt: SourceRecoveredImport | undefined;
      let isRulesRecovery = false;
      if (captured !== undefined && captured.id === this.gateway.originalMutationSnapshot()?.operationId) {
        const recovered = await this.gateway.recoverOriginalGroupedImport(captured.plan, captured.id, admit, retry);
        if (recovered !== undefined && this.pendingImport === captured) {
          this.pendingImport = undefined;
          if (intent?.operationId === captured.id) receipt = { operationId: captured.id, outcome: recovered };
        }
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
        // The original settles independently. Only an explicit check on its own
        // preview may publish its per-row result or offer follow-up actions.
        if (receipt !== undefined) {
          this.clearScheduledRefresh();
          if (this.explicitActionRevision === actionRevision) {
            this.listReadError = undefined;
            this.publish('idle', '');
          }
          await this.readImportTargets(identity);
          if (!current() || this.explicitActionRevision !== actionRevision || intent?.previewCurrent?.() === false) return;
          const result = receipt.outcome;
          const status = this.formatImportStatus(result.addedCount + result.updatedCount, result.failedCount);
          if (this.listReadError !== undefined) this.listReadError = this.formatMutationReadError(status.message, this.listReadError);
          ++this.explicitActionRevision;
          this.publish(status.statusKind ?? 'success', status.message);
          return receipt;
        }
        if (intent !== undefined) {
          const rejection = after?.confirmation === 'undispatched' && after.operationId === intent.operationId
            ? after.message : undefined;
          if (this.explicitActionRevision === actionRevision) {
            this.invalidateStaleSourceReads(false);
            this.listReadError = undefined;
            if (rejection) this.publish('error', rejection);
            else this.publish('idle', '');
          } else this.publishSnapshot();
          this.pendingCatalogRefresh = true;
          await this.reload(identity, actionRevision, { confirmedMessage: rejection });
          if (!current()) return;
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
    if (!this.isCurrent(identity)) return this.explicitActionRevision;
    this.clearScheduledRefresh();
    const actionRevision = ++this.explicitActionRevision;
    this.pendingToggleRefresh = undefined;
    this.listReadError = undefined;
    this.status = { kind: statusKind, message };
    const refreshCatalog = includeCatalog || this.pendingCatalogRefresh;
    const readGen = ++this.readGeneration;
    const catalogGen = refreshCatalog ? ++this.catalogGeneration : this.catalogGeneration;
    const sourcesPromise = this.readSourcesSnapshot(identity, readGen);
    const catalogPromise: Promise<SourceGroupCatalogData | undefined> = refreshCatalog
      ? this.gateway.loadSourceGroupCatalog((): boolean => this.isCurrent(identity) && this.catalogGeneration === catalogGen)
      : Promise.resolve(undefined);
    const results = await Promise.allSettled([sourcesPromise, catalogPromise]);
    if (!this.isCurrent(identity)) return actionRevision;
    const sourcesResult = results[0];
    const catalogResult = results[1];
    let catalogError: string | undefined = undefined;
    if (refreshCatalog && this.catalogGeneration === catalogGen) {
      if (catalogResult.status === 'fulfilled' && catalogResult.value !== undefined) {
        this.pendingCatalogRefresh = false;
        this.snapshot = { ...this.snapshot, catalog: catalogResult.value };
      } else if (catalogResult.status === 'rejected') {
        this.pendingCatalogRefresh = true;
        catalogError = errorMessageOf(catalogResult.reason);
        if (sourcesResult.status === 'fulfilled' && this.explicitActionRevision === actionRevision &&
          this.status.recoveryWarning !== true) {
          this.listReadError = this.formatMutationReadError(message, catalogError, '分组目录刷新失败');
          this.listNeedsRefresh = true;
        }
      }
    }
    if (this.readGeneration === readGen) {
      if (sourcesResult.status === 'fulfilled') {
        this.confirmedDeletedIds.clear();
        this.pendingBaselineIds.clear();
        if (catalogError === undefined && !this.pendingCatalogRefresh) {
          this.listReadError = undefined;
          this.listNeedsRefresh = false;
        } else if (this.pendingCatalogRefresh && this.explicitActionRevision === actionRevision &&
          this.status.recoveryWarning !== true) {
          this.listNeedsRefresh = true;
        }
        this.publishSnapshot(sourcesResult.value);
        this.observe('source.readback', identity, sourcesResult.value.length);
      } else {
        if (this.explicitActionRevision === actionRevision) {
          this.listReadError = this.formatMutationReadError(message, errorMessageOf(sourcesResult.reason));
          this.listNeedsRefresh = true;
        }
        this.publishSnapshot();
      }
    } else if (refreshCatalog && this.catalogGeneration === catalogGen) {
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
    rejectionOwner: 'page' | 'editor' = 'page',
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
          if (rejectionOwner === 'editor' && !blocked) {
            this.publishSnapshot();
          } else if (!this.shouldPreserveBlockedRecoveryWarning(blocked)) {
            const isVersionDrift = this.isSourceVersionDriftError(error);
            if (isVersionDrift && !blocked) {
              this.invalidateStaleSourceReads(false);
              this.listNeedsRefresh = true;
            }
            this.publishUserStatus(blocked ? 'warning' : 'error', this.formatUserMutationError(error), blocked,
              isVersionDrift && !blocked ? { sourceVersionDrift: true } : undefined);
          }
        }
        return undefined;
      }
    });
  }

  private shouldPreserveBlockedRecoveryWarning(blocked: boolean): boolean {
    return blocked && this.status.recoveryWarning === true && this.status.message.length > 0;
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
      listReadFailed: this.listReadError !== undefined || this.listNeedsRefresh,
      subscriptionListReadFailed: this.subscriptionLoadFailed,
      subscriptionListReadError: this.subscriptionListReadError,
      pendingBaselineSourceIds: Array.from(this.pendingBaselineIds),
      recoveryWarning: this.listReadError === undefined && this.status.recoveryWarning === true,
      loginForm: this.loginForm,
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
