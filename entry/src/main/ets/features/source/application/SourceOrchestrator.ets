import {
  SourceGateway, type BookSource, type SourceCheckHistoryEntry, type SourceCheckOutcome,
  type SourceDefinitionSnapshot, type SourceDeleteOutcome, type SourceGroupCatalogData, type SourceGroupMutateData,
  type SourceGroupMutateParams, type SourceImportSummary, type SourceLoginInspection, type SourceLoginSubmission,
  type SourcePatch, type SourceReportClearOutcome,
} from './SourceGateway';
import { SourceLoginSession, type SourceLoginFormState } from '../../../common/SourceLoginSession';
import { decideSourceOpenRead, SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS } from './SourceReadPolicy';
import type { SourceV9ImportedReport } from './SourceV9TransferState';
import {
  SourceListIndex, SourceListPublication, SourceToggleAdmission, type SourceToggleTicket,
} from '../presentation/SourceListPublication';
import type { BookSourceJsonSelection } from '../../../app/ReaderHostRegistry';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import {
  projectOperationFacts, type CommitConfirmationKind, type OperationFacts,
} from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { SourceToggleObservationIdentity, SourceOfflineDetectAdmission } from './SourceVerificationContracts';
import {
  observeOfflineDetectAdmission, observeSourceReadRetry, observeSourceRecoveryControl, observeSourceToggleAdmission,
  observeSourceToggleSettled, observeSourceRowLoginControl,
} from './SourceOrchestratorVerification';
import { SourceCheckProjectionStore } from './SourceCheckProjectionStore';
import {
  buildToggledSourceRows, isPendingTransactionError, runBookSourceImport, runSourceBatchToggles, runSourceDelete,
  runSourceGroupMutation, selectedSupportedSourceIds, waitForCoreIdle, type SourceBatchToggleFlowContext,
  type SourceDeleteFlowContext, type SourceGroupMutationFlowContext, type SourceImportFlowContext,
  type SourceOrchestratorLogger,
} from './SourceOrchestratorMutations';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { RulesMutationSnapshot } from '../../../app/services/RulesMutationOwner';

export interface SourceLoginFlowContext {
  presentationIdentity: string | undefined;
  isCurrentSession(session: number): boolean;
  isCurrentCheck(capture: SourceCheckCapture): boolean;
  validateSourceCheck(capture: SourceCheckCapture, expected?: SourceDefinitionSnapshot): Promise<SourceDefinitionSnapshot | undefined>;
  inspectLogin(sourceId: string, current: () => boolean): Promise<SourceLoginInspection>;
  beginLoginForm(inspection: SourceLoginInspection): void;
  setCheckProjection(id: string, state: 'unchecked' | 'checking' | 'passed' | 'failed', levels: string[], message: string): void;
  isOriginalBlocked(): boolean;
  receiptConfirmation(): CommitConfirmationKind | undefined;
  openSourceLogin(
    sourceId: string,
    loginUrl: string,
    sourceName: string,
    current: () => boolean,
    clearReport: () => Promise<boolean>,
  ): Promise<void>;
  clearLoginReport(capture: SourceCheckCapture): Promise<boolean>;
  checkSource(sourceId: string, current: () => boolean): Promise<SourceCheckOutcome>;
  applySourceCheckOutcome(outcome: SourceCheckOutcome, capture: SourceCheckCapture, checkedAtMs: number, completedLogin: boolean): boolean;
  publishSourceCheckFailure(capture: SourceCheckCapture, state: 'unchecked' | 'failed', message: string): Promise<void>;
  publishStatus(kind: SourceManagementStatusKind, message: string): void;
  deleteCheckIfMatches(id: string, capture: SourceCheckCapture): void;
  logger: SourceOrchestratorLogger;
}

export async function runSourceLoginFlow(
  ctx: SourceLoginFlowContext,
  source: BookSource,
  loginUrl: string,
  session: number,
  capture: SourceCheckCapture,
): Promise<void> {
  try {
    const definition = await ctx.validateSourceCheck(capture);
    if (definition === undefined) return;
    const inspection = await ctx.inspectLogin(source.sourceId, (): boolean => ctx.isCurrentCheck(capture));
    if (!ctx.isCurrentCheck(capture)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    if (inspection.mode === 'form') {
      ctx.beginLoginForm(inspection);
      ctx.setCheckProjection(source.sourceId, 'checking', [], '请填写登录信息并提交');
      return;
    }
    if (inspection.mode === 'none') throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
    const effectiveLoginUrl = inspection.loginUrl ?? loginUrl;
    if (ctx.isCurrentSession(session)) {
      observeSourceRowLoginControl(
        ctx.presentationIdentity,
        source,
        loginUrl,
        ctx.isOriginalBlocked(),
        ctx.receiptConfirmation(),
      );
    }
    await ctx.openSourceLogin(
      source.sourceId,
      effectiveLoginUrl,
      source.name,
      (): boolean => ctx.isCurrentCheck(capture),
      (): Promise<boolean> => ctx.clearLoginReport(capture),
    );
    if (await ctx.validateSourceCheck(capture, definition) === undefined) return;
    const outcome = await ctx.checkSource(
      source.sourceId,
      (): boolean => ctx.isCurrentCheck(capture),
    );
    if (await ctx.validateSourceCheck(capture, definition) !== undefined) {
      ctx.applySourceCheckOutcome(outcome, capture, Date.now(), true);
    }
  } catch (error) {
    const code = (error as SourceLoginError | undefined)?.code;
    const detail = errorMessageOf(error);
    const message = code === 'CANCELLED' || detail === 'SOURCE_LOGIN_SESSION_RETIRED'
      ? '登录 / 验证已取消'
      : detail === 'SOURCE_LOGIN_COOKIE_CLEAR_FAILED'
        ? '未能清除登录态，请重新打开登录页后重试'
        : `登录 / 验证失败：${detail}`;
    await ctx.publishSourceCheckFailure(capture, 'unchecked', message);
    if (code !== 'CANCELLED' && detail !== 'SOURCE_LOGIN_SESSION_RETIRED' && ctx.isCurrentCheck(capture)) {
      ctx.publishStatus('warning', message);
    }
    ctx.logger.warn(`Source login/challenge ended without completion: sourceId=${source.sourceId} err=${detail}`);
  } finally {
    ctx.deleteCheckIfMatches(source.sourceId, capture);
  }
}

const DOMAIN = 0x5244;
let sourceProjectionGeneration: number = 0;
let sourceImportReadbackIdentity: number = 0;

/**
 * Owns the Source Management page's orchestration. A plain class: a serial
 * toggle chain (Core rejects `source.update` while an earlier Host operation
 * is pending), bounded Core-idle waits, and entry `session` / per-toggle `seq`
 * guards on every write-back. Emits typed `BookSource[]` snapshots; Index only
 * forwards them.
 *
 * A dispatched write can outlive the page. Queued intents still need the
 * original presentation at dispatch, and re-entry waits for accepted writes.
 */
export class SourceOrchestrator {
  private static readonly owners: WeakMap<ReaderRuntimeOwner, SourceOrchestrator> = new WeakMap();
  private presentationIdentity: string | undefined;

  static forRuntime(owner: ReaderRuntimeOwner): SourceOrchestrator | undefined {
    if (!ReaderRuntimeOwner.isCurrent(owner)) return undefined;
    let host = SourceOrchestrator.owners.get(owner);
    if (host === undefined) {
      host = new SourceOrchestrator(owner);
      SourceOrchestrator.owners.set(owner, host);
    }
    return host;
  }

  attachPresentation(identity: string, emit: (sources: BookSource[]) => void,
    current: () => boolean, status: (kind: SourceManagementStatusKind, message: string) => void,
    projection: (value: SourceManagementProjection) => void): boolean {
    try { if (identity.length === 0 || !ReaderRuntimeOwner.isCurrent(this.owner) || !current()) return false; }
    catch (_) { return false; }
    if (this.presentationIdentity !== identity) this.session += 1;
    const session = this.session;
    this.presentationIdentity = identity;
    this.emit = emit; this.isCurrent = current; this.emitStatus = status; this.emitProjection = projection;
    this.unsubscribeSourceChanges?.();
    this.unsubscribeSourceChanges = this.owner.observeSourceManagementChanges((): void => this.onExternalSourceChange());
    if (this.hasRead) { try { emit(this.sources); } catch (_) { /* Detached source list subscriber must not block attach. */ } }
    if (!this.isCurrentSession(session)) return true;
    try { projection(this.latestProjection); } catch (_) { /* Detached projection subscriber must not block attach. */ }
    const receipt = this.latestProjection.receipt;
    if (receipt !== undefined && this.isCurrentSession(session)) {
      this.publishStatus(
        receipt.receipt.fact === 'confirmedCurrent' ? 'idle' : 'warning',
        receipt.receipt.fact === 'confirmedCurrent' ? '' : receipt.receipt.message,
      );
    }
    return true;
  }

  detachPresentation(identity: string): void {
    if (this.presentationIdentity !== identity) return;
    this.presentationIdentity = undefined; this.session += 1;
    this.loginSession.retire();
    this.cancelExternalRefreshTimer();
    this.unsubscribeSourceChanges?.();
    this.unsubscribeSourceChanges = undefined;
    this.sourcePublication.cancelDeferred();
    this.isCurrent = (): boolean => false;
    this.emit = (): void => {}; this.emitStatus = (): void => {}; this.emitProjection = (): void => {};
  }

  isPresentationCurrent(identity: string): boolean {
    return this.presentationIdentity === identity && this.isCurrentSession(this.session);
  }

  private readonly owner: ReaderRuntimeOwner;
  private readonly gateway: SourceGateway;
  private emit: (sources: BookSource[]) => void = (_sources: BookSource[]): void => {};
  private emitStatus: (kind: SourceManagementStatusKind, message: string) => void =
    (_kind: SourceManagementStatusKind, _message: string): void => {};
  private isCurrent: () => boolean = (): boolean => false;
  /** Authoritative mirror, projected through the current presentation lease. */
  private sources: BookSource[] = [];
  private sourceIndex = new SourceListIndex([]);
  private readonly sourcePublication = new SourceListPublication();
  private readonly checkProjection = new SourceCheckProjectionStore();
  /** Bumped on every entry; stale-entry loads/write-backs are dropped. */
  private session: number = 0;
  /** Bumped per toggle; an older toggle's reload must not overwrite a newer. */
  private toggleSeq: number = 0;
  private readonly toggleAdmission = new SourceToggleAdmission();
  /** Serializes Core source operations across entries. */
  private operationChain: Promise<void> = Promise.resolve();
  private exportInFlight: boolean = false;
  /** Prevents repeated taps from opening multiple system pickers. */
  private importActive: boolean = false;
  /** Retained across page sessions until the exact V9 import IDs read back. */
  private pendingImportReadback: PendingImportReadback | undefined;
  private emitProjection: (projection: SourceManagementProjection) => void = (_projection: SourceManagementProjection): void => {};
  private latestProjection: SourceManagementProjection = { action: 'load', sourceId: '' };
  private hasRead: boolean = false;
  private lastReadRevision: number = -1;
  private inFlightOperations: number = 0;
  private internalMutationDepth: number = 0;
  private prewarmPromise: Promise<void> | undefined = undefined;
  private initialRecoveryChecked: boolean = false;
  private cachedGroups: SourceGroupCatalogData | undefined = undefined;
  private cachedGroupsRevision: number = -1;
  private unsubscribeSourceChanges: (() => void) | undefined = undefined;
  private externalRefreshTimer: number | undefined = undefined;
  /** Dynamic loginUi state is Host/session-owned and retired on a new entry. */
  private readonly loginSession = new SourceLoginSession();

  private readonly mutationLogger: SourceOrchestratorLogger = {
    warn: (message: string): void => { hilog.warn(DOMAIN, 'Reader', '%{private}s', message); },
    info: (message: string): void => { hilog.info(DOMAIN, 'Reader', '%{private}s', message); },
    error: (message: string): void => { hilog.error(DOMAIN, 'Reader', '%{private}s', message); },
  };

  private constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.gateway = new SourceGateway(owner);
  }

  async inspectLogin(sourceId: string, current?: () => boolean): Promise<SourceLoginFormState> {
    const active = current ?? ((): boolean => this.isCurrentSession(this.session) && ReaderRuntimeOwner.isCurrent(this.owner));
    if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const inspection = await this.gateway.inspectLogin(sourceId, active);
    if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    return this.loginSession.begin(inspection);
  }

  updateLoginFormValue(sourceId: string, generation: number, name: string, value: string): SourceLoginFormState {
    return this.loginSession.setValue(sourceId, generation, name, value);
  }

  async submitLoginForm(sourceId: string, generation: number, action?: string,
    responseBody?: string, current?: () => boolean): Promise<SourceLoginSubmission> {
    const active = current ?? ((): boolean => this.isCurrentSession(this.session) && ReaderRuntimeOwner.isCurrent(this.owner));
    if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const values = this.loginSession.beginSubmit(sourceId, generation);
    try {
      const result = await this.gateway.submitLogin(sourceId, values, action, responseBody, active);
      if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
      this.owner.rememberSourceLoginState(sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      if (result.request !== undefined) {
        await this.owner.executeSourceLoginRequest(result.request, active);
      }
      return result;
    } finally {
      if (this.loginSession.isCurrent(sourceId, generation)) {
        this.loginSession.finishSubmit(sourceId, generation);
      }
    }
  }

  cancelLoginForm(): void {
    this.loginSession.retire();
  }

  private cancelExternalRefreshTimer(): void {
    if (this.externalRefreshTimer !== undefined) {
      clearTimeout(this.externalRefreshTimer);
      this.externalRefreshTimer = undefined;
    }
  }

  private enqueueOperation<T>(task: () => Promise<T>): Promise<T> {
    this.inFlightOperations += 1;
    const next = this.operationChain.then(task).finally((): void => {
      this.inFlightOperations = Math.max(0, this.inFlightOperations - 1);
    });
    this.operationChain = next.then((): void => {}, (): void => {});
    return next;
  }

  private async withInternalMutation<T>(run: () => Promise<T>): Promise<T> {
    this.internalMutationDepth += 1;
    try {
      return await run();
    } finally {
      this.internalMutationDepth = Math.max(0, this.internalMutationDepth - 1);
    }
  }

  private onExternalSourceChange(): void {
    this.cachedGroups = undefined;
    this.cachedGroupsRevision = -1;
    if (!this.hasRead || !this.isCurrentSession(this.session) || this.internalMutationDepth > 0) return;
    this.scheduleExternalSilentRefresh();
  }

  private scheduleExternalSilentRefresh(): void {
    if (!this.hasRead || !this.isCurrentSession(this.session)) return;
    this.cancelExternalRefreshTimer();
    const session = this.session;
    this.externalRefreshTimer = setTimeout((): void => {
      this.externalRefreshTimer = undefined;
      if (!this.hasRead || !this.isCurrentSession(session) || this.internalMutationDepth > 0) return;
      if (this.inFlightOperations > 0) {
        this.scheduleExternalSilentRefresh();
        return;
      }
      if (this.owner.sourceManagementCatalogRevision() === this.lastReadRevision) return;
      void this.enqueueOperation((): Promise<void> => this.loadList(session, false, true));
    }, SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS);
  }

  /** Low-priority background warmup before user entry; deduplicates concurrent calls. */
  prewarm(): Promise<void> {
    if (!ReaderRuntimeOwner.isCurrent(this.owner)) return Promise.resolve();
    const currentRevision = this.owner.sourceManagementCatalogRevision();
    if (this.hasRead && this.lastReadRevision === currentRevision &&
      this.cachedGroups !== undefined && this.cachedGroupsRevision === currentRevision) {
      return Promise.resolve();
    }
    if (this.prewarmPromise !== undefined) return this.prewarmPromise;
    const active = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner);
    const task = this.enqueueOperation(async (): Promise<void> => {
      if (!active()) return;
      if (!this.initialRecoveryChecked) {
        try {
          await this.gateway.recoverOriginalSource(active, false);
          this.initialRecoveryChecked = true;
        } catch (_) {
          // Leave initialRecoveryChecked unchanged so entry recovery can inspect.
        }
        if (this.presentationIdentity !== undefined && this.isCurrentSession(this.session)) {
          this.publishOriginal(this.session);
        }
      }
      if (!active()) return;
      const readRevision = this.owner.sourceManagementCatalogRevision();
      if (!this.hasRead || this.lastReadRevision !== readRevision) {
        try {
          const sources = await this.gateway.loadSources(undefined, true, active);
          if (!active()) return;
          this.hasRead = true;
          this.lastReadRevision = readRevision;
          this.presentSources(sources);
          if (this.presentationIdentity !== undefined && this.isCurrentSession(this.session)) {
            this.publishRead(this.session, 'succeeded');
            if (this.latestProjection.receipt === undefined || this.latestProjection.receipt.receipt.fact === 'confirmedCurrent') {
              this.publishStatus('idle', '');
            }
          }
        } catch (_) {
          // Background prewarm failures never surface an unsolicited error before user entry.
        }
      }
      if (!active()) return;
      const groupRevision = this.owner.sourceManagementCatalogRevision();
      if (this.cachedGroups === undefined || this.cachedGroupsRevision !== groupRevision) {
        try {
          const catalog = await this.gateway.loadSourceGroupCatalog(active);
          if (active()) {
            this.cachedGroups = catalog;
            this.cachedGroupsRevision = groupRevision;
          }
        } catch (error) {
          hilog.warn(DOMAIN, 'Reader', 'Prewarm group catalog failed: %{private}s', errorMessageOf(error));
        }
      }
    }).finally((): void => {
      if (this.prewarmPromise === task) this.prewarmPromise = undefined;
    });
    this.prewarmPromise = task;
    return task;
  }

  /** Enter Source Management: reuse an up-to-date snapshot, or refresh quietly when dirty. */
  open(forceReload: boolean = false, explicitLoading: boolean = false): void {
    if (!this.isCurrentSession(this.session)) return;
    const readFact = this.latestProjection.readFacts?.fact;
    const decision = forceReload ? (this.hasRead ? 'silent-refresh' : 'initial-read') : decideSourceOpenRead({
      hasRead: this.hasRead,
      lastReadRevision: this.lastReadRevision,
      currentRevision: this.owner.sourceManagementCatalogRevision(),
      hasPendingImportReadback: this.pendingImportReadback !== undefined,
      hasUnresolvedReceipt: this.latestProjection.receipt !== undefined &&
        this.latestProjection.receipt.receipt.fact !== 'confirmedCurrent',
      originalBlocked: this.originalBlocked(),
      lastReadFailed: readFact === 'failed' || readFact === 'refreshFailed',
      hasQueuedOperations: this.inFlightOperations > 0,
    });
    if (decision === 'reuse-snapshot') {
      this.publishStatus('idle', '');
      return;
    }
    this.cancelExternalRefreshTimer();
    this.loginSession.retire();
    this.session += 1;
    const session = this.session;
    if (!forceReload && this.prewarmPromise !== undefined && !this.hasRead) {
      this.checkProjection.clearCheckResults();
      this.publishStatus('loading', '正在读取书源…');
      this.publishRead(session, 'loading', undefined, explicitLoading);
      void this.prewarmPromise.then((): void => {
        if (!this.hasRead && this.isCurrentSession(session)) {
          void this.enqueueOperation((): Promise<void> => this.loadList(session, true, false));
        }
      });
      return;
    }
    if (decision === 'initial-read') {
      this.checkProjection.clearCheckResults();
      this.publishStatus('loading', '正在读取书源…');
      this.publishRead(session, 'loading', undefined, explicitLoading);
      void this.enqueueOperation((): Promise<void> => this.loadList(session, true, false));
      return;
    }
    void this.enqueueOperation((): Promise<void> => this.loadList(session, true, true));
  }

  owns(owner: ReaderRuntimeOwner): boolean { return this.owner === owner; }

  reconcile(generation: number): void {
    const session = this.session;
    const original = this.latestProjection.original;
    if (this.isCurrentSession(this.session)) {
      observeSourceRecoveryControl(this.presentationIdentity, this.latestProjection, 'reconcile', generation);
    }
    void this.enqueueOperation(async (): Promise<void> => {
      if (!this.isCurrentSession(session)) return;
      if (original?.blocked && original.generation === generation) {
        await this.recoverProjectedOriginal(session, original, false);
        return;
      }
      const receipt = this.latestProjection.receipt;
      const read = this.latestProjection.readFacts;
      if (receipt?.facts.generation === generation && receipt.facts.canRetry) {
        const importIdentity = this.latestProjection.importIdentity;
        this.publishReceipt(session, this.latestProjection.action, this.latestProjection.sourceId,
          receipt.receipt.confirmation, 'reading', undefined, undefined, importIdentity);
        await this.loadList(session, importIdentity === undefined, this.hasRead);
      } else if (read?.generation === generation && read.canRetry) {
        this.publishRead(session, 'loading', undefined, !this.hasRead);
        const started = this.latestProjection.readFacts?.generation;
        if (started !== undefined && this.isCurrentSession(session)) {
          observeSourceReadRetry(this.latestProjection, this.sources.length, 'started', generation, started);
        }
        await this.loadList(session, this.pendingImportReadback === undefined, this.hasRead);
        if (started !== undefined && this.isCurrentSession(session)) {
          observeSourceReadRetry(this.latestProjection, this.sources.length, 'settled', generation, started);
        }
      }
    });
  }

  continueOriginal(generation: number): void {
    const session = this.session;
    const original = this.latestProjection.original;
    if (!this.isCurrentSession(session) || original?.generation !== generation || original.operationId === undefined ||
      !original.blocked || !original.canRetryOriginal || original.busy) return;
    observeSourceRecoveryControl(this.presentationIdentity, this.latestProjection, 'continue', generation);
    void this.enqueueOperation((): Promise<void> => this.recoverProjectedOriginal(session, original, true));
  }

  private async recoverProjectedOriginal(session: number, expected: RulesMutationSnapshot, retry: boolean): Promise<void> {
    if (!this.isCurrentSession(session)) return;
    const current = this.gateway.originalMutationSnapshot();
    if (current?.busy === true) return;
    if (current === undefined || current.generation !== expected.generation || current.operationId !== expected.operationId ||
      !current.blocked || (retry && !current.canRetryOriginal)) {
      this.publishOriginal(session);
      return;
    }
    await this.recoverOriginal(session, retry, expected.operationId);
    await this.loadList(session, false, this.hasRead);
  }

  private async recoverOriginal(session: number, retry: boolean, expectedOperationId?: string): Promise<void> {
    if (!this.isCurrentSession(session)) return;
    try {
      await this.gateway.recoverOriginalSource((): boolean => this.isCurrentSession(session), retry, expectedOperationId);
      this.initialRecoveryChecked = true;
    } catch (_) { /* Actual owner retains its exact reason and original barrier. */ }
    this.publishOriginal(session);
  }

  private publishOriginal(session: number): void {
    if (!this.isCurrentSession(session)) return;
    const previous = this.latestProjection;
    this.latestProjection = {
      action: previous.action,
      sourceId: previous.sourceId,
      receipt: previous.receipt,
      readFacts: previous.readFacts,
      confirmedParts: previous.confirmedParts,
      importIdentity: previous.importIdentity,
      original: this.gateway.originalMutationSnapshot(),
      explicitLoading: previous.explicitLoading,
    };
    try { this.emitProjection(this.latestProjection); } catch (_) { /* Detached projection subscriber is ignored. */ }
  }

  private originalBlocked(): boolean { return this.gateway.originalMutationSnapshot()?.blocked === true; }

  retryLoad(): void {
    if (this.isCurrentSession(this.session)) {
      this.open(true, true);
    }
  }

  private async loadList(session: number, recover: boolean = true, silent: boolean = false): Promise<void> {
    // A toggle tapped just before leaving the page may still be awaiting Host
    // durability; Core rejects `source.list` while that persistence transaction
    // is pending. The same serial chain drains admitted toggles before this
    // read, retrying only if an unrelated transaction still holds the
    // bus so a transient rejection can never leave the page permanently blank.
    if (!this.isCurrentSession(session)) return;
    if (recover && (this.originalBlocked() || !this.initialRecoveryChecked)) await this.recoverOriginal(session, false);
    if (!this.isCurrentSession(session)) return;
    const importIdentity = this.latestProjection.importIdentity;
    const readRevision = this.owner.sourceManagementCatalogRevision();
    let sources: BookSource[];
    try {
      sources = await this.loadSourcesWithRetry(session);
    } catch (error) {
      if (!this.isCurrentSession(session) || this.latestProjection.importIdentity !== importIdentity) return;
      const message = error instanceof Error ? error.message : String(error);
      this.publishRead(session, 'failed', message);
      if (!this.isCurrentSession(session) || this.latestProjection.importIdentity !== importIdentity) return;
      const receipt = this.latestProjection.receipt;
      const pending = this.pendingImportReadback;
      if (pending !== undefined && this.latestProjection.action === 'import' && pending.identity === importIdentity) {
        this.publishReceipt(session, 'import', '', 'confirmed', 'failed', message, pending.confirmedParts, pending.identity);
      } else if (receipt !== undefined && importIdentity === undefined) {
        this.publishReceipt(session, this.latestProjection.action,
          this.latestProjection.sourceId, receipt.receipt.confirmation, 'failed', message);
      } else {
        this.publishStatus(silent && this.hasRead ? 'warning' : 'error', `书源列表读取失败：${message}`);
      }
      hilog.error(DOMAIN, 'Reader', 'Source management load failed: %{private}s', message);
      return;
    }
    if (!this.isCurrentSession(session) || this.latestProjection.importIdentity !== importIdentity) return;
    this.presentSources(sources);
    this.hasRead = true;
    this.lastReadRevision = readRevision;
    this.publishRead(session, 'succeeded');
    if (!this.isCurrentSession(session) || this.latestProjection.importIdentity !== importIdentity) return;
    const pending = this.pendingImportReadback;
    const receipt = this.latestProjection.receipt;
    if (pending !== undefined && this.latestProjection.action === 'import' && pending.identity === importIdentity) {
      if (this.originalBlocked()) {
        this.publishStatus('warning', '');
        return;
      }
      const currentIds = new Set(this.sources.map((source: BookSource): string => source.sourceId));
      if (pending.sourceIds.every((id: string): boolean => currentIds.has(id))) {
        this.pendingImportReadback = undefined;
        this.publishReceipt(session, 'import', '', 'confirmed', 'succeeded', undefined, pending.confirmedParts, pending.identity);
      } else {
        this.publishReceipt(session, 'import', '', 'confirmed', 'failed', '列表中未能核对全部已导入书源',
          pending.confirmedParts, pending.identity);
      }
    } else if (receipt !== undefined && importIdentity === undefined) {
      this.publishReceipt(session, this.latestProjection.action,
        this.latestProjection.sourceId, receipt.receipt.confirmation, 'succeeded');
    } else if (receipt === undefined || receipt.receipt.fact === 'confirmedCurrent') {
      this.publishStatus('idle', '');
    }
    if (this.isCurrentSession(session) && this.owner.sourceManagementCatalogRevision() !== this.lastReadRevision &&
      this.internalMutationDepth === 0) {
      this.scheduleExternalSilentRefresh();
    }
  }

  /**
   * Enqueue a source toggle on the serial chain. The write-back is gated on
   * the entry session that enqueued it and the toggle's own seq, so a stale
   * completion never repaints a re-entry or a newer toggle.
   */
  toggleSource(id: string, enabled: boolean): void {
    this.enqueueToggles([id], enabled);
  }

  toggleSources(ids: string[], enabled: boolean, onApplied?: () => void, suppressSuccessStatus: boolean = false): void {
    this.enqueueToggles(selectedSupportedSourceIds(this.sources, ids), enabled, onApplied, suppressSuccessStatus);
  }

  private enqueueToggles(ids: string[], enabled: boolean, onApplied?: () => void,
    suppressSuccessStatus: boolean = false): void {
    if (ids.length === 0) return;
    if (!this.isCurrentSession(this.session) || (this.latestProjection.receipt?.receipt.confirmation === 'unknown' || this.originalBlocked())) return;
    const session = this.session;
    const tickets: SourceToggleTicket[] = [];
    for (const id of ids) {
      const ticket = this.toggleAdmission.admit(id, enabled, session);
      if (ticket !== undefined) tickets.push(ticket);
    }
    if (tickets.length === 0) return;
    const seq = ++this.toggleSeq;
    const observation = ids.length === 1
      ? observeSourceToggleAdmission(this.presentationIdentity, this.sources, tickets[0].id, enabled, seq)
      : undefined;
    void this.enqueueOperation((): Promise<void> =>
      this.applyToggles(tickets, enabled, seq, session, observation, onApplied, suppressSuccessStatus))
      .catch((error: Error): void => {
        if (this.isCurrentSession(session)) {
          this.publishStatus('error', `书源启停失败：${error.message}`);
        }
        hilog.error(DOMAIN, 'Reader',
          'Source toggle failed: count=%{public}d enabled=%{public}s err=%{private}s',
          tickets.length, `${enabled}`, error.message);
      }).finally((): void => {
        for (const ticket of tickets) this.toggleAdmission.release(ticket);
      });
  }

  deleteSources(ids: string[], onApplied?: () => void): void {
    const selected = selectedSupportedSourceIds(this.sources, ids);
    if (selected.length === 0 || this.originalBlocked()) return;
    const session = this.session;
    const ctx: SourceDeleteFlowContext = {
      isCurrentSession: (targetSession: number): boolean => this.isCurrentSession(targetSession),
      isOriginalBlocked: (): boolean => this.originalBlocked(),
      deleteSources: (sourceIds: string[]): Promise<SourceDeleteOutcome> =>
        this.withInternalMutation(() => this.gateway.deleteSources(sourceIds)),
      publishOriginal: (targetSession: number): void => this.publishOriginal(targetSession),
      getPendingImportReadback: (): PendingImportReadback | undefined => this.pendingImportReadback,
      setPendingImportReadback: (pending: PendingImportReadback | undefined): void => {
        this.pendingImportReadback = pending;
      },
      getLatestProjection: (): SourceManagementProjection => this.latestProjection,
      setLatestProjection: (projection: SourceManagementProjection): void => {
        this.latestProjection = projection;
      },
      loadList: (targetSession: number): Promise<void> => this.loadList(targetSession, false, this.hasRead),
      publishStatus: (kind: SourceManagementStatusKind, message: string): void => this.publishStatus(kind, message),
    };
    void this.enqueueOperation((): Promise<void> => runSourceDelete(ctx, selected, session, onApplied))
      .catch((error: Error): void => {
        if (this.isCurrentSession(session)) this.publishStatus('error', `删除书源失败：${error.message}`);
      });
  }

  exportAll(): void {
    if (this.exportInFlight) return;
    this.exportInFlight = true;
    const session = this.session;
    const current = (): boolean => this.isCurrentSession(session);
    void this.enqueueOperation(async (): Promise<void> => {
      if (!current() || AppStorage.get<boolean>('readerAppForeground') === false) return;
      const exported = await this.gateway.exportBookSources(undefined, current);
      if (!current() || AppStorage.get<boolean>('readerAppForeground') === false) return;
      const file = await this.owner.saveBookSourceJson(exported.data, `reader-book-sources-${Date.now()}.json`);
      if (current() && file !== undefined) this.publishStatus('success', `已导出 ${exported.count} 个书源：${file}`);
    }).catch((error: Error): void => {
      if (current()) this.publishStatus('error', `书源导出失败：${error.message}`);
    }).finally((): void => { this.exportInFlight = false; });
  }

  async loadGroups(force: boolean = false): Promise<SourceGroupCatalogData> {
    const session = this.session;
    const revision = this.owner.sourceManagementCatalogRevision();
    if (!force && this.cachedGroups !== undefined && this.cachedGroupsRevision === revision) {
      return this.cachedGroups;
    }
    const catalog = await this.gateway.loadSourceGroupCatalog((): boolean => this.isCurrentSession(session));
    this.cachedGroups = catalog;
    this.cachedGroupsRevision = revision;
    return catalog;
  }

  mutateGroup(params: SourceGroupMutateParams): Promise<SourceGroupCatalogData> {
    const session = this.session;
    const current = (): boolean => this.isCurrentSession(session);
    const selected = selectedSupportedSourceIds(this.sources, params.sourceIds ?? []);
    const ctx: SourceGroupMutationFlowContext = {
      current,
      isOriginalBlocked: (): boolean => this.originalBlocked(),
      mutateSourceGroup: (input: SourceGroupMutateParams, isCurrent: () => boolean): Promise<SourceGroupMutateData> =>
        this.withInternalMutation(() => this.gateway.mutateSourceGroup(input, isCurrent)),
      clearCachedGroups: (): void => {
        this.cachedGroups = undefined;
        this.cachedGroupsRevision = -1;
      },
      reloadList: (): Promise<void> => this.loadList(session, false, this.hasRead),
      loadGroupCatalog: (isCurrent: () => boolean): Promise<SourceGroupCatalogData> =>
        this.gateway.loadSourceGroupCatalog(isCurrent),
      cacheGroups: (catalog: SourceGroupCatalogData): void => {
        this.cachedGroups = catalog;
        this.cachedGroupsRevision = this.owner.sourceManagementCatalogRevision();
      },
    };
    return this.enqueueOperation((): Promise<SourceGroupCatalogData> => runSourceGroupMutation(ctx, params, selected));
  }

  acceptTransferredReports(reports: SourceV9ImportedReport[], confirmedSourceIds: string[],
    onImportAdmitted?: (importIdentity: number) => void): Promise<boolean> {
    const session = this.session;
    const ids = confirmedSourceIds.slice();
    return this.enqueueOperation(async (): Promise<boolean> => {
      if (ids.length === 0 && !this.isCurrentSession(session)) return false;
      this.checkProjection.acceptImportedReports(reports);
      if (ids.length === 0) {
        await this.loadList(session, true, this.hasRead);
        return false;
      }
      const sourceIds = Array.from(new Set(ids));
      const pending: PendingImportReadback = {
        identity: ++sourceImportReadbackIdentity,
        sourceIds,
        confirmedParts: sourceIds.length,
      };
      this.pendingImportReadback = pending;
      if (this.isCurrentSession(session)) {
        try { onImportAdmitted?.(pending.identity); } catch (_) { /* Presentation cannot change a confirmed import. */ }
      }
      if (!this.isCurrentSession(session)) {
        this.publishReceipt(session, 'import', '', 'confirmed', 'failed', '列表尚未刷新', pending.confirmedParts, pending.identity);
        return false;
      }
      this.publishReceipt(session, 'import', '', 'confirmed', 'reading', undefined, pending.confirmedParts, pending.identity);
      await this.loadList(session, true, this.hasRead);
      return this.isCurrentSession(session) && this.latestProjection.importIdentity === pending.identity &&
        this.latestProjection.receipt?.receipt.fact === 'confirmedCurrent';
    });
  }

  /** Uses the same exact-definition and Core receipt checks as a row diagnostic. */
  runSourceCheck(id: string, options: SourceV9CheckOptions, active: () => boolean,
    onStage: (stage: string) => void): Promise<SourceCheckOutcome | undefined> {
    if (!active()) return Promise.resolve(undefined);
    const capture = this.captureSourceCheck(id, active);
    if (capture === undefined) return Promise.resolve(undefined);
    if (this.isCurrentSession(this.session)) {
      observeOfflineDetectAdmission(capture, this.presentationIdentity, this.latestProjection, this.sources);
    }
    const current = (): boolean => this.isCurrentSourceCheck(capture);
    // Checks wait for pending writes but do not join the write chain, so a batch can run in parallel.
    // Each check revalidates the exact definition before applying its outcome.
    const barrier = this.operationChain;
    const run = barrier.then(async (): Promise<SourceCheckOutcome | undefined> => {
      if (!current()) return undefined;
      const definition = await this.validateSourceCheck(capture);
      if (!current() || definition === undefined) return undefined;
      const observedAt = Date.now();
      const outcome = await this.withInternalMutation(() => this.gateway.checkSource(id, current, options.keyword, options.mode,
        options.levels, 180000, (stage: string): void => { if (current()) onStage(stage); }));
      if (!current() || await this.validateSourceCheck(capture, definition) === undefined || !current()) return undefined;
      return this.applySourceCheckOutcome(outcome, capture, observedAt) ? outcome : undefined;
    }).finally((): void => {
      this.checkProjection.deleteCheckIfMatches(id, capture);
    });
    return run;
  }

  /** Queue the production row diagnostic without duplicating a pending check. */
  checkSource(id: string): void {
    const capture = this.captureSourceCheck(id);
    if (capture === undefined) return;
    if (this.isCurrentSession(this.session)) {
      observeOfflineDetectAdmission(capture, this.presentationIdentity, this.latestProjection, this.sources);
    }
    this.setCheckProjection(id, 'checking', [], '检测中');
    void this.enqueueOperation((): Promise<void> => this.applySourceCheck(capture))
      .catch(async (error: Error): Promise<void> => {
        await this.publishSourceCheckFailure(capture, 'failed', error.message);
        hilog.error(DOMAIN, 'Reader',
          'Source check failed: sourceId=%{private}s err=%{private}s', id, error.message);
      })
      .finally((): void => {
        this.checkProjection.deleteCheckIfMatches(id, capture);
      });
  }

  /** Open the source-owned login/challenge URL on the shared Host session. */
  loginSource(id: string, loginUrl: string): void {
    const source = this.sources.find((candidate: BookSource): boolean => candidate.sourceId === id);
    if (source === undefined || loginUrl.trim().length === 0 ||
      (source.loginUrl !== undefined && source.loginUrl.trim() !== loginUrl.trim()) ||
      this.gateway.originalMutationSnapshot()?.blocked === true ||
      this.latestProjection.receipt?.receipt.confirmation === 'unknown') return;
    const capture = this.captureSourceCheck(id);
    if (capture === undefined) return;
    const session = this.session;
    this.setCheckProjection(id, 'checking', [], '等待登录 / 验证');
    const ctx: SourceLoginFlowContext = {
      presentationIdentity: this.presentationIdentity,
      isCurrentSession: (targetSession: number): boolean => this.isCurrentSession(targetSession),
      isCurrentCheck: (target: SourceCheckCapture): boolean => this.isCurrentSourceCheck(target),
      validateSourceCheck: (target: SourceCheckCapture, expected?: SourceDefinitionSnapshot): Promise<SourceDefinitionSnapshot | undefined> =>
        this.validateSourceCheck(target, expected),
      inspectLogin: (sourceId: string, current: () => boolean): Promise<SourceLoginInspection> =>
        this.gateway.inspectLogin(sourceId, current),
      beginLoginForm: (inspection: SourceLoginInspection): void => {
        this.loginSession.begin(inspection);
      },
      setCheckProjection: (sourceId: string, state: 'unchecked' | 'checking' | 'passed' | 'failed', levels: string[], message: string): void => {
        this.setCheckProjection(sourceId, state, levels, message);
      },
      isOriginalBlocked: (): boolean => this.gateway.originalMutationSnapshot()?.blocked === true,
      receiptConfirmation: (): CommitConfirmationKind | undefined => this.latestProjection.receipt?.receipt.confirmation,
      openSourceLogin: (sourceId: string, url: string, name: string, current: () => boolean, clearReport: () => Promise<boolean>): Promise<void> =>
        this.owner.openSourceLogin(sourceId, url, name, current, clearReport),
      clearLoginReport: (target: SourceCheckCapture): Promise<boolean> => this.clearLoginReport(target),
      checkSource: (sourceId: string, current: () => boolean): Promise<SourceCheckOutcome> =>
        this.withInternalMutation(() => this.gateway.checkSource(sourceId, current, undefined, 'search', ['L1', 'L2'])),
      applySourceCheckOutcome: (outcome: SourceCheckOutcome, target: SourceCheckCapture, checkedAtMs: number, completedLogin: boolean): boolean =>
        this.applySourceCheckOutcome(outcome, target, checkedAtMs, completedLogin),
      publishSourceCheckFailure: (target: SourceCheckCapture, state: 'unchecked' | 'failed', message: string): Promise<void> =>
        this.publishSourceCheckFailure(target, state, message),
      publishStatus: (kind: SourceManagementStatusKind, message: string): void => this.publishStatus(kind, message),
      deleteCheckIfMatches: (sourceId: string, target: SourceCheckCapture): void => this.checkProjection.deleteCheckIfMatches(sourceId, target),
      logger: this.mutationLogger,
    };
    void this.enqueueOperation((): Promise<void> => runSourceLoginFlow(ctx, source, loginUrl, session, capture));
  }

  private async clearLoginReport(capture: SourceCheckCapture): Promise<boolean> {
    const current = (): boolean => this.isCurrentSourceCheck(capture);
    if (!current()) throw new Error('书源登录已结束');
    this.checkProjection.resetLoginProjection(capture.sourceId);
    this.presentSources(this.sources);
    const cleared = await this.withInternalMutation(() => this.gateway.clearSourceCheckReports([capture.sourceId], current));
    return cleared.supported;
  }

  /**
   * Select and import one production Legado JSON document. The task joins the
   * same serialized mutation chain as toggles so Core never sees overlapping
   * source writes. With no admitted Figma error state, failures are logged and
   * the current page remains visible; no success state is fabricated.
   */
  importBookSources(
    onlineUrl?: string,
    onComplete: (completion: SourceImportCompletion) => void =
      (_completion: SourceImportCompletion): void => {},
    onFailure: (error: Error) => void = (_error: Error): void => {},
  ): void {
    if (!this.isCurrentSession(this.session) || this.importActive ||
      (this.latestProjection.receipt?.receipt.confirmation === 'unknown' || this.originalBlocked())) {
      return;
    }
    this.importActive = true;
    const session = this.session;
    this.publishStatus('loading', onlineUrl === undefined ? '正在导入本地书源…' : '正在导入在线书源…');
    const ctx: SourceImportFlowContext = {
      isCurrentSession: (targetSession: number): boolean => this.isCurrentSession(targetSession),
      selectBookSourceJson: (): Promise<BookSourceJsonSelection | undefined> => this.owner.selectBookSourceJson(),
      loadOnlineJsonDocument: (url: string): Promise<BookSourceJsonSelection | undefined> => this.owner.loadOnlineJsonDocument(url),
      observeWrites: (evidence: ReaderWriteEvidence | undefined): void => this.gateway.observeWrites(evidence),
      importBookSourceDocument: (text: string, shouldContinue: () => boolean): Promise<SourceImportSummary> =>
        this.withInternalMutation(() => this.gateway.importBookSourceDocument(text, shouldContinue)),
      loadSources: (current: () => boolean): Promise<BookSource[]> => this.gateway.loadSources(undefined, true, current),
      catalogRevision: (): number => this.owner.sourceManagementCatalogRevision(),
      presentSources: (rows: BookSource[]): void => this.presentSources(rows),
      markRead: (revision: number): void => {
        this.hasRead = true;
        this.lastReadRevision = revision;
      },
      publishStatus: (kind: SourceManagementStatusKind, message: string): void => this.publishStatus(kind, message),
      publishReceipt: (targetSession: number, action: string, sourceId: string, confirmation: CommitConfirmationKind,
        readback: 'reading' | 'failed' | 'succeeded', refreshError?: string, confirmedParts?: number): void => {
        this.publishReceipt(targetSession, action, sourceId, confirmation, readback, refreshError, confirmedParts);
      },
      shouldScheduleExternalRefresh: (): boolean =>
        this.owner.sourceManagementCatalogRevision() !== this.lastReadRevision && this.internalMutationDepth === 0,
      scheduleExternalSilentRefresh: (): void => this.scheduleExternalSilentRefresh(),
      logger: this.mutationLogger,
    };
    void this.enqueueOperation(async (): Promise<void> => {
      const completion = await runBookSourceImport(ctx, session, onlineUrl);
      if (completion !== undefined && this.isCurrentSession(session)) {
        try { onComplete(completion); } catch (_) { /* A view cannot undo an accepted import. */ }
      }
    })
      .catch((error: Error): void => {
        if (this.isCurrentSession(session)) {
          this.publishStatus('error', `书源导入失败：${error.message}`);
          try { onFailure(error); } catch (callbackError) {
            hilog.warn(DOMAIN, 'Reader', 'Source import failure callback threw: %{private}s', errorMessageOf(callbackError));
          }
        }
        hilog.error(DOMAIN, 'Reader',
          'Book-source import failed; page kept unchanged: %{private}s', error.message);
      })
      .finally((): void => {
        this.importActive = false;
      });
  }

  private async applyToggles(tickets: SourceToggleTicket[], enabled: boolean, seq: number, session: number,
    observation: SourceToggleObservationIdentity | undefined, onApplied?: () => void,
    suppressSuccessStatus: boolean = false): Promise<void> {
    const toggleCtx: SourceBatchToggleFlowContext = {
      toggleAdmission: this.toggleAdmission,
      isBlocked: (): boolean => this.latestProjection.receipt?.receipt.confirmation === 'unknown' || this.originalBlocked(),
      isCurrentToggleSeq: (targetSeq: number): boolean => targetSeq === this.toggleSeq,
      isCurrentSession: (targetSession: number): boolean => this.isCurrentSession(targetSession),
      isRuntimeCurrent: (): boolean => ReaderRuntimeOwner.isCurrent(this.owner),
      hasLoginUrl: (id: string): boolean => (this.sourceIndex.get(id)?.loginUrl?.trim().length ?? 0) > 0,
      observeWrites: (evidence: ReaderWriteEvidence | undefined): void => this.gateway.observeWrites(evidence),
      updateSource: (id: string, patch: SourcePatch, current: () => boolean): Promise<void> =>
        this.withInternalMutation(() => this.gateway.updateSource(id, patch, current)),
      waitForCoreIdle: (maxMillis: number, current: () => boolean): Promise<void> => this.waitForCoreIdle(maxMillis, current),
      publishReceipt: (targetSession: number, action: string, sourceId: string, confirmation: CommitConfirmationKind,
        readback: 'reading' | 'failed' | 'succeeded', refreshError?: string): void => {
        this.publishReceipt(targetSession, action, sourceId, confirmation, readback, refreshError);
      },
      publishToggleReceipt: (targetSession: number, id: string, confirmation: CommitConfirmationKind,
        readback: 'failed' | 'succeeded', obs: SourceToggleObservationIdentity | undefined, refreshError?: string): void => {
        this.publishToggleReceipt(targetSession, id, confirmation, readback, obs, refreshError);
      },
      publishToggleSettled: (targetSession: number, id: string, confirmation: CommitConfirmationKind,
        readback: 'failed' | 'succeeded', obs: SourceToggleObservationIdentity | undefined,
        refreshError: string | undefined, freshSources: BookSource[]): void => {
        this.publishToggleReceipt(targetSession, id, confirmation, readback, obs, refreshError, freshSources);
      },
      resetLoginProjection: (id: string): void => this.checkProjection.resetLoginProjection(id),
      deleteDeniedLoginReport: (id: string): void => this.checkProjection.deleteDeniedLoginReport(id),
      presentToggledSources: (ids: Set<string>, nextEnabled: boolean): void => this.presentToggledSources(ids, nextEnabled),
      handlesSourceCleanup: (): boolean => this.gateway.handlesSourceCleanup(),
      clearSourceCookieSession: (id: string): Promise<void> => this.owner.clearSourceCookieSession(id),
      clearSourceCheckReports: (sourceIds: string[], current: () => boolean): Promise<SourceReportClearOutcome> =>
        this.withInternalMutation(() => this.gateway.clearSourceCheckReports(sourceIds, current)),
      loadSources: (current: () => boolean): Promise<BookSource[]> => this.gateway.loadSources(undefined, true, current),
      catalogRevision: (): number => this.owner.sourceManagementCatalogRevision(),
      presentSources: (rows: BookSource[]): void => this.presentSources(rows),
      markRead: (revision: number): void => {
        this.hasRead = true;
        this.lastReadRevision = revision;
      },
      publishStatus: (kind: SourceManagementStatusKind, message: string): void => this.publishStatus(kind, message),
      shouldScheduleExternalRefresh: (): boolean =>
        this.owner.sourceManagementCatalogRevision() !== this.lastReadRevision && this.internalMutationDepth === 0,
      scheduleExternalSilentRefresh: (): void => this.scheduleExternalSilentRefresh(),
      logger: this.mutationLogger,
    };
    await runSourceBatchToggles(toggleCtx, tickets, enabled, seq, session, observation, onApplied, suppressSuccessStatus);
  }

  private presentToggledSources(changed: Set<string>, enabled: boolean): void {
    this.presentSources(buildToggledSourceRows(this.sources, changed, enabled));
  }

  private publishToggleReceipt(session: number, id: string, confirmation: CommitConfirmationKind,
    readback: 'failed' | 'succeeded', observation: SourceToggleObservationIdentity | undefined,
    refreshError?: string, freshSources?: BookSource[]): void {
    const receipt = this.publishReceipt(session, 'toggle', id, confirmation, readback, refreshError).receipt;
    if (observation === undefined || !this.isCurrentSession(session) || observation.toggleSeq !== this.toggleSeq) return;
    observeSourceToggleSettled(observation, id, receipt.confirmation, readback, freshSources);
  }

  private publishRead(session: number, phase: 'loading' | 'failed' | 'succeeded', message?: string,
    explicitLoading?: boolean): void {
    if (!this.isCurrentSession(session)) return;
    this.latestProjection = {
      action: this.latestProjection.action,
      sourceId: this.latestProjection.sourceId,
      receipt: this.latestProjection.receipt,
      confirmedParts: this.latestProjection.confirmedParts,
      importIdentity: this.latestProjection.importIdentity,
      original: this.gateway.originalMutationSnapshot(),
      explicitLoading: phase === 'loading' ? explicitLoading === true : false,
      readFacts: projectOperationFacts({
        phase,
        value: this.hasRead ? this.sources : undefined,
        canRetry: phase === 'failed',
        generation: ++sourceProjectionGeneration,
        message,
      }),
    };
    try { this.emitProjection(this.latestProjection); } catch (_) { /* Detached projection subscriber is ignored. */ }
  }

  private publishReceipt(session: number, action: string, sourceId: string,
    confirmation: CommitConfirmationKind, readback: 'reading' | 'failed' | 'succeeded',
    refreshError?: string, confirmedParts?: number, importIdentity?: number): PersistedReceiptProjection<BookSource[]> {
    if (importIdentity === undefined && (action === 'import' || action === 'toggle')) this.pendingImportReadback = undefined;
    const original = this.gateway.originalMutationSnapshot();
    if (original?.blocked && importIdentity === undefined) confirmation = original.confirmation;
    const receipt = projectPersistedReceipt<BookSource[]>({
      confirmation,
      readback,
      value: this.hasRead ? this.sources : undefined,
      refreshError,
      canRetry: confirmation !== 'undispatched' && readback !== 'reading' && (readback === 'failed' || confirmation === 'unknown'),
      generation: ++sourceProjectionGeneration,
    });
    const previous = this.latestProjection;
    const retainedParts = previous.importIdentity === importIdentity ? previous.confirmedParts : undefined;
    this.latestProjection = {
      action,
      sourceId,
      receipt,
      readFacts: previous.readFacts,
      confirmedParts: confirmedParts ?? retainedParts,
      importIdentity,
      original,
      explicitLoading: previous.explicitLoading,
    };
    if (this.isCurrentSession(session)) {
      try { this.emitProjection(this.latestProjection); } catch (_) { /* Detached projection subscriber is ignored. */ }
    }
    if (this.isCurrentSession(session) && this.latestProjection.receipt === receipt) {
      this.publishStatus(readback === 'reading' ? 'loading' : readback === 'failed' || confirmation !== 'confirmed' ? 'warning' : 'idle',
        readback === 'succeeded' && confirmation === 'confirmed' ? '' :
          receipt.receipt.message + (refreshError === undefined ? '' : `：${refreshError}`));
    }
    return receipt;
  }

  private captureSourceCheck(id: string, active?: () => boolean): SourceCheckCapture | undefined {
    return this.checkProjection.capture(
      id,
      this.session,
      this.sources,
      (session: number): boolean => this.isCurrentSession(session),
      active,
    );
  }

  private isCurrentSourceCheck(capture: SourceCheckCapture): boolean {
    return this.checkProjection.isCurrent(
      capture,
      this.sources,
      (session: number): boolean => this.isCurrentSession(session),
    );
  }

  private async validateSourceCheck(capture: SourceCheckCapture,
    expected?: SourceDefinitionSnapshot): Promise<SourceDefinitionSnapshot | undefined> {
    return this.checkProjection.validate(
      this.gateway,
      capture,
      (): BookSource[] => this.sources,
      (session: number): boolean => this.isCurrentSession(session),
      (rows: BookSource[]): void => this.presentSources(rows),
      expected,
    );
  }

  private async publishSourceCheckFailure(capture: SourceCheckCapture,
    state: 'unchecked' | 'failed', message: string): Promise<void> {
    if (!this.isCurrentSourceCheck(capture)) return;
    try {
      if (await this.validateSourceCheck(capture) !== undefined && this.isCurrentSourceCheck(capture))
        this.setCheckProjection(capture.sourceId, state, [], message);
    } catch (_) {
      // Without a current definition read, neither success nor failure belongs
      // to a verified rule version. Retire the busy projection as unverified.
      if (this.isCurrentSourceCheck(capture)) this.setCheckProjection(capture.sourceId, 'unchecked', [], message);
    }
  }

  private async applySourceCheck(capture: SourceCheckCapture): Promise<void> {
    const definition = await this.validateSourceCheck(capture);
    if (definition === undefined) return;
    const outcome = await this.withInternalMutation(() => this.gateway.checkSource(
      capture.sourceId,
      (): boolean => this.isCurrentSourceCheck(capture),
    ));
    if (await this.validateSourceCheck(capture, definition) === undefined) return;
    this.applySourceCheckOutcome(outcome, capture);
    hilog.info(DOMAIN, 'Reader',
      'Source check completed: sourceId=%{private}s available=%{private}s levels=%{private}s durationMs=%{public}d reason=%{private}s',
      capture.sourceId, outcome.available, outcome.levelsPassed.join(','), outcome.durationMs,
      outcome.failureReason ?? '');
  }

  private applySourceCheckOutcome(outcome: SourceCheckOutcome, capture: SourceCheckCapture,
    checkedAtMs: number = Date.now(), completedLogin: boolean = false): boolean {
    return this.checkProjection.applyOutcome(
      outcome,
      capture,
      checkedAtMs,
      completedLogin,
      this.sources,
      this.sourceIndex,
      (session: number): boolean => this.isCurrentSession(session),
      (): void => this.deferSourcePresentation(),
    );
  }

  private setCheckProjection(
    id: string,
    state: 'unchecked' | 'checking' | 'passed' | 'failed',
    levels: string[],
    message: string,
    entry?: SourceCheckHistoryEntry,
  ): void {
    this.checkProjection.setProjection(
      id,
      state,
      levels,
      message,
      this.sourceIndex,
      (): void => this.deferSourcePresentation(),
      entry,
    );
  }

  private deferSourcePresentation(): void {
    const session = this.session;
    this.sourcePublication.defer((): void => {
      if (this.isCurrentSession(session)) this.presentSources(this.sources);
    });
  }

  private async loadSourcesWithRetry(session: number): Promise<BookSource[]> {
    try {
      return await this.gateway.loadSources(undefined, true, (): boolean => this.isCurrentSession(session));
    } catch (error) {
      const err = error as Error;
      if (!isPendingTransactionError(err)) {
        throw err;
      }
      // A persistence transaction (a toggle's durability, a replace mutation)
      // is holding the bus. Wait until Core reports idle, then load once more
      // instead of guessing a fixed backoff window.
      await this.waitForCoreIdle(5000);
      if (!this.isCurrentSession(session)) throw new Error('书源原页面已关闭');
      return await this.gateway.loadSources(undefined, true, (): boolean => this.isCurrentSession(session));
    }
  }

  private async waitForCoreIdle(maxMillis: number,
    current: () => boolean = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner)): Promise<void> {
    await waitForCoreIdle(this.owner, maxMillis, current, (message: string): void => {
      hilog.warn(DOMAIN, 'Reader', 'runtime.status probe failed during idle wait: %{private}s', message);
    });
  }

  private isCurrentSession(session: number): boolean {
    try {
      return this.presentationIdentity !== undefined && ReaderRuntimeOwner.isCurrent(this.owner) &&
        this.isCurrent() && session === this.session;
    } catch (_) {
      return false;
    }
  }

  private presentSources(sources: BookSource[]): void {
    this.sourcePublication.cancelDeferred();
    const rows = this.checkProjection.projectPresentedSources(sources, this.sources, this.sourceIndex, this.session);
    const next = this.sourcePublication.accept(rows);
    if (next === this.sources) return;
    this.sources = next;
    this.sourceIndex = new SourceListIndex(next);
    if (this.isCurrentSession(this.session)) {
      try { this.emit(this.sources); } catch (_) { /* Detached source list subscriber is ignored. */ }
    }
  }

  private publishStatus(kind: SourceManagementStatusKind, message: string): void {
    if (this.isCurrentSession(this.session)) {
      const original = this.gateway.originalMutationSnapshot();
      try {
        this.emitStatus(original?.blocked ? 'warning' : kind, original?.blocked ? original.message : message);
      } catch (_) { /* Detached status subscriber is ignored. */ }
    }
  }
}

export type { RulesMutationSnapshot };

export interface SourceV9CheckOptions {
  mode: 'search' | 'explore';
  levels: string[];
  keyword: string;
}

export interface SourceCheckCapture {
  sourceId: string;
  sourceVersion?: string;
  signature: string;
  session: number;
  active?: () => boolean;
  definition?: SourceDefinitionSnapshot;
  offlineDetect?: SourceOfflineDetectAdmission;
}

export interface SourceLoginError {
  code?: string;
}

export interface SourceReadRetryObservation {
  readonly phase: 'started' | 'settled';
  readonly failedReadGeneration: number;
  readonly startedReadGeneration: number;
  readonly readGeneration: number;
  readonly readFact: string;
  readonly count: number;
}

export interface PendingImportReadback {
  readonly identity: number;
  readonly sourceIds: string[];
  readonly confirmedParts: number;
}

export interface ConfirmedSourceToggle {
  id: string;
  confirmation: CommitConfirmationKind;
  cleanupWarning: string;
}

export interface SourceManagementProjection {
  action: string;
  sourceId: string;
  receipt?: PersistedReceiptProjection<BookSource[]>;
  readFacts?: OperationFacts<BookSource[]>;
  confirmedParts?: number;
  importIdentity?: number;
  original?: RulesMutationSnapshot;
  explicitLoading?: boolean;
}

export type SourceManagementStatusKind = 'idle' | 'loading' | 'success' | 'warning' | 'error';

export interface SourceImportCompletion {
  importedCount: number;
  refreshWarning?: string;
  failureSummary?: string;
}

export interface SourceDefinitionReader {
  readSourceDefinition(sourceId: string, admitted?: () => boolean): Promise<SourceDefinitionSnapshot | undefined>;
  loadSources(sourceId?: string, includeReports?: boolean, current?: () => boolean): Promise<BookSource[]>;
}
