import {
  SourceGateway,
  type BookSource,
  type SourceCheckOutcome,
  type SourceCheckHistoryEntry,
  type SourceGroupCatalogData,
  type SourceGroupMutateParams,
  type SourceDefinitionSnapshot,
  type SourceLoginInspection,
  type SourceLoginSubmission,
} from './SourceGateway';
import type { SourceLoginFormState } from './SourceLoginSession';
import { SourceInitialMembershipUnconfirmed } from './SourceInitialMembershipUnconfirmed';
import { decideSourceOpenRead, SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS } from './SourceReadPolicy';
import type { SourceV9ImportedReport } from './SourceV9TransferState';
import { projectSourceV9Check, retainSourceV9Check, sourceV9AuthenticationDenied, sourceV9Supports } from '../presentation/SourceManagementV9';
import { SourceListIndex, SourceListPublication, SourceToggleAdmission, type SourceToggleTicket } from '../presentation/SourceListPublication';
import type { BookSourceJsonSelection } from '../../../app/ReaderHostRegistry';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { projectOperationFacts, type CommitConfirmationKind, type OperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import type { RulesMutationSnapshot } from '../../settings/application/RulesMutationOwner';
import { errorMessageOf } from '../../../app/ErrorMessage';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import { OFFLINE_DETECT_CORE_REASON, PUBLIC_OFFLINE_DETECT_SOURCE_URL, sourceVerificationOfflineDetectIdentity,
  sourceVerificationOpening, sourceVerificationRecoveryControl, sourceVerificationRowLoginControl,
  sourceVerificationToggleAnchor, type SourceOfflineDetectAdmission, type SourceVerificationControl,
  type SourceVerificationOpening,
  type SourceToggleObservationIdentity, type SourceToggleSettledObservation } from '../ui/SourceManagementVerification';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { isReaderCoreTransactionPendingError } from '@reader/core-harmony';

const DOMAIN = 0x5244;
let sourceProjectionGeneration: number = 0;
let sourceImportReadbackIdentity: number = 0;
let offlineDetectVerificationSequence: number = 0;
let sourceControlVerificationSequence: number = 0;

export interface SourceV9CheckOptions {
  mode: 'search' | 'explore';
  levels: string[];
  keyword: string;
}

interface SourceCheckCapture {
  sourceId: string;
  sourceVersion?: string;
  signature: string;
  session: number;
  active?: () => boolean;
  definition?: SourceDefinitionSnapshot;
  offlineDetect?: SourceOfflineDetectAdmission;
}

interface SourceLoginError { code?: string }

interface SourceReadRetryObservation {
  readonly phase: 'started' | 'settled';
  readonly failedReadGeneration: number;
  readonly startedReadGeneration: number;
  readonly readGeneration: number;
  readonly readFact: string;
  readonly count: number;
}

interface PendingImportReadback {
  readonly identity: number;
  readonly sourceIds: string[];
  readonly confirmedParts: number;
}

interface ConfirmedSourceToggle {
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

/** Resolves after `millis`, used for bounded backoff in transient-Core retries. */
function delay(millis: number): Promise<void> {
  return new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, millis);
  });
}

/**
 * Core exposes persistence/Host-operation contention through a stable typed
 * `TRANSACTION_PENDING` error. Human-readable message text is not an ABI.
 */
function isPendingTransactionError(error: Error): boolean {
  return isReaderCoreTransactionPendingError(error);
}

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
    this.loginFormState = undefined;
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
  /** Session-local source-check projections; Core remains authoritative. */
  private checkResults: Map<string, BookSource> = new Map<string, BookSource>();
  private importedReports = new Map<string, SourceV9ImportedReport>();
  /** Retained across page sessions until the exact V9 import IDs read back. */
  private pendingImportReadback: PendingImportReadback | undefined;
  private readonly deniedLoginReports: Map<string, string> = new Map<string, string>();
  private readonly verifiedLoginSources: Map<string, string> = new Map<string, string>();
  private reportClearTimes = new Map<string, number>();
  private checkingSourceIds: Map<string, SourceCheckCapture> = new Map<string, SourceCheckCapture>();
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
  private loginFormState: SourceLoginFormState | undefined = undefined;
  private loginFormGeneration: number = 0;

  private constructor(owner: ReaderRuntimeOwner) {
    this.owner = owner;
    this.gateway = new SourceGateway(owner);
  }

  async inspectLogin(sourceId: string, current?: () => boolean): Promise<SourceLoginFormState> {
    const active = current ?? ((): boolean => this.isCurrentSession(this.session) && ReaderRuntimeOwner.isCurrent(this.owner));
    if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const inspection = await this.gateway.inspectLogin(sourceId, active);
    if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    return this.beginLoginForm(inspection);
  }

  updateLoginFormValue(sourceId: string, generation: number, name: string, value: string): SourceLoginFormState {
    const state = this.loginFormState;
    if (state === undefined || state.sourceId !== sourceId || state.generation !== generation) {
      throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    }
    state.values[name] = value;
    return this.loginFormSnapshot();
  }

  async submitLoginForm(sourceId: string, generation: number, action?: string,
    responseBody?: string, current?: () => boolean): Promise<SourceLoginSubmission> {
    const active = current ?? ((): boolean => this.isCurrentSession(this.session) && ReaderRuntimeOwner.isCurrent(this.owner));
    if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const state = this.loginFormState;
    if (state === undefined || state.sourceId !== sourceId || state.generation !== generation) {
      throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    }
    state.submitting = true;
    const values: Record<string, string> = {};
    for (const key of Object.keys(state.values)) values[key] = state.values[key];
    try {
      const result = await this.gateway.submitLogin(sourceId, values, action, responseBody, active);
      if (!active()) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
      this.owner.rememberSourceLoginState(sourceId, result.updatedLoginHeader, result.updatedLoginInfo);
      if (result.request !== undefined) {
        await this.owner.executeSourceLoginRequest(result.request, active);
      }
      return result;
    } finally {
      if (this.loginFormState?.sourceId === sourceId && this.loginFormState.generation === generation) {
        this.loginFormState.submitting = false;
      }
    }
  }

  cancelLoginForm(): void {
    this.loginFormState = undefined;
    this.loginFormGeneration += 1;
  }

  private beginLoginForm(inspection: SourceLoginInspection): SourceLoginFormState {
    const values: Record<string, string> = {};
    for (const field of inspection.fields) if (field.default !== undefined) values[field.name] = field.default;
    this.loginFormState = {
      sourceId: inspection.sourceId,
      mode: inspection.mode,
      loginUrl: inspection.loginUrl,
      fields: inspection.fields.slice(),
      values,
      generation: ++this.loginFormGeneration,
      submitting: false,
    };
    return this.loginFormSnapshot();
  }

  private loginFormSnapshot(): SourceLoginFormState {
    const state = this.loginFormState;
    if (state === undefined) throw new Error('SOURCE_LOGIN_SESSION_MISSING');
    const values: Record<string, string> = {};
    for (const key of Object.keys(state.values)) values[key] = state.values[key];
    return {
      sourceId: state.sourceId,
      mode: state.mode,
      loginUrl: state.loginUrl,
      fields: state.fields.slice(),
      values,
      generation: state.generation,
      submitting: state.submitting,
    };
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
    this.loginFormState = undefined;
    this.session += 1;
    const session = this.session;
    if (!forceReload && this.prewarmPromise !== undefined && !this.hasRead) {
      this.checkResults.clear();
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
      this.checkResults.clear();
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
    this.observeRecoveryControl('reconcile', generation);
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
        if (started !== undefined) this.observeReadRetry(session, 'started', generation, started);
        await this.loadList(session, this.pendingImportReadback === undefined, this.hasRead);
        if (started !== undefined) this.observeReadRetry(session, 'settled', generation, started);
      }
    });
  }

  private observeReadRetry(session: number, phase: 'started' | 'settled',
    failedReadGeneration: number, startedReadGeneration: number): void {
    if (!ReaderUIVerificationProbe.enabled() || !this.isCurrentSession(session)) return;
    const read = this.latestProjection.readFacts;
    if (read === undefined || (phase === 'settled' && read.generation <= startedReadGeneration)) return;
    const observation: SourceReadRetryObservation = { phase, failedReadGeneration, startedReadGeneration,
      readGeneration: read.generation, readFact: read.fact, count: this.sources.length };
    ReaderUIVerificationProbe.emit('source.read-retry', 'business', observation);
  }

  continueOriginal(generation: number): void {
    const session = this.session;
    const original = this.latestProjection.original;
    if (!this.isCurrentSession(session) || original?.generation !== generation || original.operationId === undefined ||
      !original.blocked || !original.canRetryOriginal || original.busy) return;
    this.observeRecoveryControl('continue', generation);
    void this.enqueueOperation((): Promise<void> => this.recoverProjectedOriginal(session, original, true));
  }

  private observeRecoveryControl(control: 'reconcile' | 'continue', generation: number): void {
    try {
      if (!ReaderUIVerificationProbe.enabled() || !this.isCurrentSession(this.session)) return;
      const owner = sourceVerificationOpening(this.presentationIdentity ?? '');
      const original = this.latestProjection.original;
      const receipt = this.latestProjection.receipt;
      const admitted = sourceVerificationRecoveryControl(control, generation,
        original === undefined ? undefined : {
          blocked: original.blocked,
          generation: original.generation,
          operationId: original.operationId,
          canRetryOriginal: original.canRetryOriginal,
          busy: original.busy,
        },
        receipt === undefined ? undefined : {
          confirmation: receipt.receipt.confirmation,
          generation: receipt.facts.generation,
          canRetry: receipt.facts.canRetry,
        });
      if (owner === undefined || admitted === undefined) return;
      this.emitControlAdmission(owner, admitted);
    } catch (_) {
      // Verification never participates in the normal recovery command.
    }
  }

  private emitControlAdmission(owner: SourceVerificationOpening, admitted: SourceVerificationControl): void {
    ReaderUIVerificationProbe.emit('source.control-action', 'business', {
      phase: 'admitted', owner, branch: admitted.branch, control: admitted.control,
      generation: admitted.generation, blocked: admitted.blocked, canContinue: admitted.canContinue,
      sourceAnchor: admitted.sourceAnchor, loginEligible: admitted.loginEligible,
      sequence: ++sourceControlVerificationSequence,
    });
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
    this.latestProjection = { action: previous.action, sourceId: previous.sourceId, receipt: previous.receipt,
      readFacts: previous.readFacts, confirmedParts: previous.confirmedParts, importIdentity: previous.importIdentity,
      original: this.gateway.originalMutationSnapshot(), explicitLoading: previous.explicitLoading };
    try {this.emitProjection(this.latestProjection);} catch (_) { /* Detached projection subscriber is ignored. */ }
  }
  private originalBlocked(): boolean { return this.gateway.originalMutationSnapshot()?.blocked===true; }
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

  toggleSources(ids: string[], enabled: boolean, onApplied?: () => void): void {
    this.enqueueToggles(this.selectedSourceIds(ids), enabled, onApplied);
  }

  private enqueueToggles(ids: string[], enabled: boolean, onApplied?: () => void): void {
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
    const observation = ids.length === 1 ? this.observeToggleAdmission(tickets[0].id, enabled, seq) : undefined;
    void this.enqueueOperation((): Promise<void> => this.applyToggles(tickets, enabled, seq, session, observation, onApplied))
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
    const selected = this.selectedSourceIds(ids);
    if (selected.length === 0 || this.originalBlocked()) return;
    const session = this.session;
    void this.enqueueOperation(async (): Promise<void> => {
      if (!this.isCurrentSession(session) || this.originalBlocked()) return;
      const result = await this.withInternalMutation(() => this.gateway.deleteSources(selected))
        .finally((): void => this.publishOriginal(session));
      const pending = this.pendingImportReadback;
      if (pending !== undefined) {
        // A confirmed, idempotent delete leaves all selected IDs absent.
        const remaining = pending.sourceIds.filter((id: string): boolean => !selected.includes(id));
        if (remaining.length === 0) {
          this.pendingImportReadback = undefined;
          const previous = this.latestProjection;
          if (previous.importIdentity === pending.identity) {
            this.latestProjection = { action: 'load', sourceId: '', readFacts: previous.readFacts,
              original: previous.original };
          }
        } else {
          this.pendingImportReadback = { identity: pending.identity, sourceIds: remaining, confirmedParts: pending.confirmedParts };
        }
      }
      const readGeneration = this.latestProjection.readFacts?.generation;
      await this.loadList(session, false, this.hasRead);
      if (!this.isCurrentSession(session)) return;
      if (result.deletedCount > 0) onApplied?.();
      if (this.pendingImportReadback !== undefined &&
        this.latestProjection.receipt?.receipt.fact === 'confirmedRefreshFailed') return;
      const message = `已删除 ${result.deletedCount} 个书源`;
      const read = this.latestProjection.readFacts;
      if (read === undefined || read.generation === readGeneration || (read.fact !== 'current' && read.fact !== 'empty')) {
        this.publishStatus('warning', `${message}，书源列表刷新未确认`);
        return;
      }
      this.publishStatus(result.cookieCleanupFailures === 0 ? 'success' : 'warning',
        result.cookieCleanupFailures === 0 ? message : `${message}，${result.cookieCleanupFailures} 个登录会话清理失败`);
    }).catch((error: Error): void => {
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
    const selected = this.selectedSourceIds(params.sourceIds ?? []);
    return this.enqueueOperation(async (): Promise<SourceGroupCatalogData> => {
      if (!current() || this.originalBlocked()) throw new Error('书源操作暂不可用');
      const input: SourceGroupMutateParams = { action: params.action, expectedRevision: params.expectedRevision,
        groupId: params.groupId, name: params.name, targetGroupId: params.targetGroupId };
      if (selected.length !== (params.sourceIds?.length ?? 0)) {
        throw new Error('所选书源已变化，请重新选择');
      }
      if (params.action === 'assign') {
        if (selected.length === 0) {
          throw new Error('所选书源已变化，请重新选择');
        }
        input.sourceIds = selected;
      }
      try {
        const result = await this.withInternalMutation(() => this.gateway.mutateSourceGroup(input, current));
        if (params.action === 'create' && selected.length > 0) {
          try {
            await this.withInternalMutation(() => this.gateway.mutateSourceGroup({ expectedRevision: result.revision, action: 'assign',
              targetGroupId: result.groupId, sourceIds: selected }, current));
          } catch (_) {
            throw new SourceInitialMembershipUnconfirmed(result.groupId);
          }
        }
      } finally {
        this.cachedGroups = undefined;
        this.cachedGroupsRevision = -1;
        if (current()) await this.loadList(session, false, this.hasRead);
      }
      const fresh = await this.gateway.loadSourceGroupCatalog(current);
      this.cachedGroups = fresh;
      this.cachedGroupsRevision = this.owner.sourceManagementCatalogRevision();
      return fresh;
    });
  }

  acceptTransferredReports(reports: SourceV9ImportedReport[], confirmedSourceIds: string[],
    onImportAdmitted?: (importIdentity: number) => void): Promise<boolean> {
    const session = this.session;
    const ids = confirmedSourceIds.slice();
    return this.enqueueOperation(async (): Promise<boolean> => {
      if (ids.length === 0 && !this.isCurrentSession(session)) return false;
      for (const item of reports) {
        if (item.sourceVersion !== undefined && item.report.sourceId === item.sourceId &&
          item.report.report?.ruleDigest === item.sourceVersion) {
          this.importedReports.set(item.sourceId, item);
        }
      }
      if (ids.length === 0) {
        await this.loadList(session, true, this.hasRead);
        return false;
      }
      const sourceIds = Array.from(new Set(ids));
      const pending: PendingImportReadback = { identity: ++sourceImportReadbackIdentity, sourceIds,
        confirmedParts: sourceIds.length };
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
    this.observeOfflineDetectAdmission(capture);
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
      if (this.checkingSourceIds.get(id) === capture) this.checkingSourceIds.delete(id);
    });
    return run;
  }

  private selectedSourceIds(ids: string[]): string[] {
    const supported = new Set(this.sources.filter(sourceV9Supports).map((source: BookSource): string => source.sourceId));
    return Array.from(new Set(ids)).filter((id: string): boolean => supported.has(id));
  }

  private observeToggleAdmission(id: string, requestedEnabled: boolean, toggleSeq: number): SourceToggleObservationIdentity | undefined {
    try {
      if (!ReaderUIVerificationProbe.enabled()) return undefined;
      const owner = sourceVerificationOpening(this.presentationIdentity ?? '');
      if (owner === undefined) return undefined;
      const source = this.sources.find((candidate: BookSource): boolean => candidate.sourceId === id);
      const anchor = sourceVerificationToggleAnchor(source);
      if (anchor === 0) return undefined;
      const observation: SourceToggleObservationIdentity = { owner, anchor, toggleSeq, requestedEnabled };
      ReaderUIVerificationProbe.emit('source.toggle', 'business', {
        phase: 'admitted', owner: observation.owner, anchor: observation.anchor,
        toggleSeq: observation.toggleSeq, requestedEnabled: observation.requestedEnabled,
      });
      return observation;
    } catch (_) {
      // Verification must never affect whether the normal input is admitted.
      return undefined;
    }
  }

  /** Queue the production row diagnostic without duplicating a pending check. */
  checkSource(id: string): void {
    const capture = this.captureSourceCheck(id);
    if (capture === undefined) return;
    this.observeOfflineDetectAdmission(capture);
    this.setCheckProjection(id, 'checking', [], '检测中');
    void this.enqueueOperation((): Promise<void> => this.applySourceCheck(capture))
      .catch(async (error: Error): Promise<void> => {
        await this.publishSourceCheckFailure(capture, 'failed', error.message);
        hilog.error(DOMAIN, 'Reader',
          'Source check failed: sourceId=%{private}s err=%{private}s', id, error.message);
      })
      .finally((): void => {
        if (this.checkingSourceIds.get(id) === capture) this.checkingSourceIds.delete(id);
      });
  }

  private observeOfflineDetectAdmission(capture: SourceCheckCapture): void {
    try {
      if (capture.sourceId !== PUBLIC_OFFLINE_DETECT_SOURCE_URL || !ReaderUIVerificationProbe.enabled()) return;
      const read = this.latestProjection.readFacts;
      if (read?.fact !== 'current') return;
      const source = this.sources.find((candidate: BookSource): boolean => candidate.sourceId === capture.sourceId);
      const identity = sourceVerificationOfflineDetectIdentity(source,
        sourceVerificationOpening(this.presentationIdentity ?? ''), read.generation);
      if (identity === undefined) return;
      const admitted: SourceOfflineDetectAdmission = {
        owner: identity.owner, anchor: identity.anchor, readGeneration: identity.readGeneration,
        definition: identity.definition, reportVersion: identity.reportVersion,
        sequence: ++offlineDetectVerificationSequence,
      };
      capture.offlineDetect = admitted;
      ReaderUIVerificationProbe.emit('source.row-detect', 'business', {
        phase: 'admitted', owner: admitted.owner, anchor: admitted.anchor,
        readGeneration: admitted.readGeneration, definition: admitted.definition,
        reportVersion: admitted.reportVersion, sequence: admitted.sequence,
      });
    } catch (_) {
      // Verification is observational for the normal admitted command.
    }
  }

  private observeOfflineDetectResult(capture: SourceCheckCapture, outcome: SourceCheckOutcome): void {
    try {
      const admission = capture.offlineDetect;
      const report = outcome.report;
      if (admission === undefined || report === undefined || !this.isCurrentSourceCheck(capture)) return;
      const l1 = report.steps[0];
      const l2 = report.steps[1];
      ReaderUIVerificationProbe.emit('source.row-detect', 'business', {
        phase: 'settled', owner: admission.owner, anchor: admission.anchor,
        readGeneration: admission.readGeneration, definition: admission.definition,
        sequence: admission.sequence, reportVersion: report.version, mode: report.mode,
        available: outcome.available, requestedLevels: outcome.requestedLevels ?? [],
        levelsPassed: outcome.levelsPassed, l1: l1.status, l2: l2.status,
        l1Executed: l1.executed, l2Executed: l2.executed,
        reason: outcome.failureReason === OFFLINE_DETECT_CORE_REASON ? 'missing-search-url' : 'other',
        hostEvidenceCount: outcome.hostEvidenceCount,
      });
    } catch (_) {
      // The validated production report and row projection are already committed.
    }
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
    this.setCheckProjection(id, 'checking', [], '等待登录 / 验证');
    void this.enqueueOperation(async (): Promise<void> => {
        const definition = await this.validateSourceCheck(capture);
        if (definition === undefined) return;
        const inspection = await this.gateway.inspectLogin(source.sourceId, (): boolean => this.isCurrentSourceCheck(capture));
        if (!this.isCurrentSourceCheck(capture)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
        if (inspection.mode === 'form') {
          this.beginLoginForm(inspection);
          this.setCheckProjection(id, 'checking', [], '请填写登录信息并提交');
          return;
        }
        if (inspection.mode === 'none') throw new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE');
        const effectiveLoginUrl = inspection.loginUrl ?? loginUrl;
        this.observeRowLoginControl(source, loginUrl);
        await this.owner.openSourceLogin(source.sourceId, effectiveLoginUrl, source.name,
          (): boolean => this.isCurrentSourceCheck(capture),
          (): Promise<boolean> => this.clearLoginReport(capture));
        if (await this.validateSourceCheck(capture, definition) === undefined) return;
        const outcome = await this.withInternalMutation(() => this.gateway.checkSource(
          source.sourceId,
          (): boolean => this.isCurrentSourceCheck(capture),
          undefined, 'search', ['L1', 'L2'],
        ));
        if (await this.validateSourceCheck(capture, definition) !== undefined) {
          this.applySourceCheckOutcome(outcome, capture, Date.now(), true);
        }
      })
      .catch(async (error: Error): Promise<void> => {
        const code = (error as SourceLoginError | undefined)?.code;
        const detail = errorMessageOf(error);
        const message = code === 'CANCELLED' || detail === 'SOURCE_LOGIN_SESSION_RETIRED' ? '登录 / 验证已取消' :
          detail === 'SOURCE_LOGIN_COOKIE_CLEAR_FAILED' ? '未能清除登录态，请重新打开登录页后重试' : `登录 / 验证失败：${detail}`;
        await this.publishSourceCheckFailure(capture, 'unchecked', message);
        if (code !== 'CANCELLED' && detail !== 'SOURCE_LOGIN_SESSION_RETIRED' && this.isCurrentSourceCheck(capture)) {
          this.publishStatus('warning', message);
        }
        hilog.warn(DOMAIN, 'Reader',
          'Source login/challenge ended without completion: sourceId=%{private}s err=%{private}s', id, detail);
      })
      .finally((): void => {
        if (this.checkingSourceIds.get(id) === capture) this.checkingSourceIds.delete(id);
      });
  }

  private async clearLoginReport(capture: SourceCheckCapture): Promise<boolean> {
    const current = (): boolean => this.isCurrentSourceCheck(capture);
    if (!current()) throw new Error('书源登录已结束');
    this.resetLoginProjection(capture.sourceId);
    this.presentSources(this.sources);
    const cleared = await this.withInternalMutation(() => this.gateway.clearSourceCheckReports([capture.sourceId], current));
    return cleared.supported;
  }

  private resetLoginProjection(id: string): void {
    this.reportClearTimes.set(id, Date.now());
    this.verifiedLoginSources.delete(id);
    this.deniedLoginReports.delete(id);
    this.importedReports.delete(id);
    this.checkResults.delete(id);
  }

  private observeRowLoginControl(source: BookSource, loginUrl: string): void {
    try {
      if (!ReaderUIVerificationProbe.enabled() || !this.isCurrentSession(this.session)) return;
      const owner = sourceVerificationOpening(this.presentationIdentity ?? '');
      const admitted = sourceVerificationRowLoginControl(source, loginUrl,
        this.gateway.originalMutationSnapshot()?.blocked === true,
        this.latestProjection.receipt?.receipt.confirmation);
      if (owner === undefined || admitted === undefined) return;
      this.emitControlAdmission(owner, admitted);
    } catch (_) {
      // The source owner opens the same normal page regardless of observation.
    }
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
    void this.enqueueOperation(async (): Promise<void> => {
        const completion = await this.applyBookSourceImport(session, onlineUrl);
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

  private async applyBookSourceImport(
    session: number,
    onlineUrl?: string,
  ): Promise<SourceImportCompletion | undefined> {
    if (!this.isCurrentSession(session)) {
      return;
    }
    let selection: BookSourceJsonSelection | undefined;
    try {
      selection = onlineUrl === undefined ?
        await this.owner.selectBookSourceJson() :
        await this.owner.loadOnlineJsonDocument(onlineUrl);
    } catch (error) {
      if (!this.isCurrentSession(session)) {
        return;
      }
      throw error instanceof Error ? error : new Error(errorMessageOf(error));
    }
    if (!this.isCurrentSession(session)) return;
    if (selection === undefined) {
      // The native picker was cancelled before any Core operation was issued.
      this.publishStatus('idle', '');
      return;
    }
    const selected = selection;
    let importedCount = 0;
    const evidence = new ReaderWriteEvidence();
    this.gateway.observeWrites(evidence);
    let failureSummary: string | undefined = undefined;
    try {
      const summary = await this.withInternalMutation(() => this.gateway.importBookSourceDocument(
        selected.text,
        (): boolean => this.isCurrentSession(session),
      ));
      importedCount = summary.importedCount;
      // Item failures never abort the document (non-abort admission); they are
      // logged individually and summarized so the user sees exact counts.
      for (const failure of summary.failures) {
        hilog.warn(DOMAIN, 'Reader',
          'Book-source import item %{public}d (%{private}s) failed: %{private}s',
          failure.index + 1, failure.sourceId, failure.message);
      }
      if (summary.failedCount > 0) {
        failureSummary = `失败 ${summary.failedCount} 个书源`;
      }
    } catch (error) {
      this.publishReceipt(session, 'import', '', evidence.confirmation(), 'failed', errorMessageOf(error), evidence.confirmedCount);
      const importError = error instanceof Error ? error : new Error(errorMessageOf(error));
      if (!this.isCurrentSession(session)) {
        return;
      }
      // Earlier items in a multi-source document may already be durable. A
      // best-effort authoritative reload reflects that truth without hiding
      // the original item-level Core failure.
      await this.reloadAfterImportFailure(session, selected.fileName);
      if (!this.isCurrentSession(session)) {
        return;
      }
      throw importError;
    } finally { this.gateway.observeWrites(undefined); }

    this.publishReceipt(session, 'import', '', evidence.confirmation(),
      this.isCurrentSession(session) ? 'reading' : 'failed',
      this.isCurrentSession(session) ? undefined : '列表尚未刷新', evidence.confirmedCount);
    if (!this.isCurrentSession(session)) return;
    const readRevision = this.owner.sourceManagementCatalogRevision();
    let sources: BookSource[];
    try {
      sources = await this.gateway.loadSources(undefined, true, (): boolean => this.isCurrentSession(session));
    } catch (error) {
      if (!this.isCurrentSession(session)) {
        return;
      }
      hilog.warn(DOMAIN, 'Reader',
        'Book-source import persisted but source.list refresh failed: file=%{private}s count=%{public}d err=%{private}s',
        selected.fileName, importedCount, (error as Error).message);
      const refreshWarning = `已导入 ${importedCount} 个书源，列表刷新失败：${(error as Error).message}`;
      this.publishReceipt(session, 'import', '', evidence.confirmation(), 'failed', (error as Error).message, evidence.confirmedCount);
      this.publishStatus('warning', refreshWarning);
      return { importedCount, refreshWarning, failureSummary };
    }
    if (!this.isCurrentSession(session)) {
      return;
    }
    this.presentSources(sources);
    this.hasRead = true;
    this.lastReadRevision = readRevision;
    this.publishReceipt(session, 'import', '', evidence.confirmation(), 'succeeded', undefined, evidence.confirmedCount);
    hilog.info(DOMAIN, 'Reader',
      'Book-source import completed: file=%{private}s count=%{public}d',
      selected.fileName, importedCount);
    if (failureSummary !== undefined) {
      this.publishStatus('warning', `已导入 ${importedCount} 个书源，${failureSummary}`);
    } else {
      this.publishStatus('success', `已导入 ${importedCount} 个书源`);
    }
    if (this.owner.sourceManagementCatalogRevision() !== this.lastReadRevision && this.internalMutationDepth === 0) {
      this.scheduleExternalSilentRefresh();
    }
    return { importedCount, failureSummary };
  }

  private async reloadAfterImportFailure(session: number, fileName: string): Promise<void> {
    if (!this.isCurrentSession(session)) {
      return;
    }
    try {
      const sources = await this.gateway.loadSources(undefined, true, (): boolean => this.isCurrentSession(session));
      if (this.isCurrentSession(session)) {
        this.presentSources(sources);
      }
    } catch (reloadError) {
      if (!this.isCurrentSession(session)) {
        return;
      }
      hilog.warn(DOMAIN, 'Reader',
        'Book-source import failure reload also failed: file=%{private}s err=%{private}s',
        fileName, (reloadError as Error).message);
    }
  }

  private async applyToggles(tickets: SourceToggleTicket[], enabled: boolean, seq: number, session: number,
    observation: SourceToggleObservationIdentity | undefined, onApplied?: () => void): Promise<void> {
    const changed = new Set<string>();
    let last: ConfirmedSourceToggle | undefined;
    let cleanupWarning = '';
    let incomplete = false;
    for (const ticket of tickets) {
      if (!this.isCurrentSession(session) || this.latestProjection.receipt?.receipt.confirmation === 'unknown' ||
        this.originalBlocked()) break;
      const current = (): boolean => this.isCurrentSession(session) && this.toggleAdmission.current(ticket, session);
      if (!current()) continue;
      const result = await this.applyToggle(ticket.id, enabled, session, changed, tickets.length === 1, observation, current);
      if (result === undefined) {
        if (current()) incomplete = true;
        continue;
      }
      last = result;
      if (result.cleanupWarning.length > 0) cleanupWarning = result.cleanupWarning;
    }
    if (last === undefined) return;
    const confirmed = last;
    const blocked = this.latestProjection.receipt?.receipt.confirmation === 'unknown' || this.originalBlocked();
    if (!this.isCurrentSession(session)) {
      if (!blocked && seq === this.toggleSeq)
        this.publishReceipt(session, 'toggle', confirmed.id, confirmed.confirmation, 'failed', '列表尚未刷新');
      return;
    }
    if (tickets.length > 1) this.presentToggledSources(changed, enabled);
    // Do not overwrite an unconfirmed original write with a later read.
    if (seq !== this.toggleSeq || blocked) return;
    const readRevision = this.owner.sourceManagementCatalogRevision();
    let sources: BookSource[];
    try {
      sources = await this.gateway.loadSources(undefined, true, (): boolean => this.isCurrentSession(session));
    } catch (error) {
      if (seq === this.toggleSeq)
        this.publishToggleReceipt(session, confirmed.id, confirmed.confirmation, 'failed', observation, (error as Error).message);
      hilog.warn(DOMAIN, 'Reader',
        'Source toggle persisted but list reload failed: sourceId=%{private}s enabled=%{private}s err=%{private}s',
        confirmed.id, enabled, (error as Error).message);
      return;
    }
    if (this.isCurrentSession(session) && seq === this.toggleSeq) {
      this.presentSources(sources);
      this.hasRead = true;
      this.lastReadRevision = readRevision;
      this.publishToggleReceipt(session, confirmed.id, confirmed.confirmation, 'succeeded', observation, undefined, sources);
      if (cleanupWarning.length > 0) this.publishStatus('warning', cleanupWarning);
      else if (incomplete) this.publishStatus('warning', '部分书源未完成启停');
      else if (tickets.length > 1) this.publishStatus('success', `已${enabled ? '启用' : '停用'} ${changed.size} 个书源`);
      if (changed.size > 0 && !incomplete) onApplied?.();
      if (this.owner.sourceManagementCatalogRevision() !== this.lastReadRevision && this.internalMutationDepth === 0) {
        this.scheduleExternalSilentRefresh();
      }
    }
  }

  private async applyToggle(id: string, enabled: boolean, session: number, changed: Set<string>,
    publishImmediately: boolean, observation: SourceToggleObservationIdentity | undefined,
    current: () => boolean): Promise<ConfirmedSourceToggle | undefined> {
    // A toggle can be rejected while an unrelated Host operation (search,
    // check, sync) is in flight, because Core refuses to start `source.update`
    // until the bus is free. Wait until Core reports idle, then retry once —
    // the serial chain means this retry only waits out the external operation,
    // never a concurrent toggle.
    const enabledSource = this.sourceIndex.get(id);
    const clearLoginReport = !enabled && (enabledSource?.loginUrl?.trim().length ?? 0) > 0;
    const evidence = new ReaderWriteEvidence();
    this.gateway.observeWrites(evidence);
    try { await this.updateSourceWithRetry(id, enabled, current); }
    catch (error) {
      if (current() || evidence.confirmation() !== 'undispatched')
        this.publishToggleReceipt(session, id, evidence.confirmation(), 'failed', observation, (error as Error).message);
      return undefined;
    }
    finally { this.gateway.observeWrites(undefined); }
    this.publishReceipt(session, 'toggle', id, evidence.confirmation(), 'reading');
    if (clearLoginReport) this.resetLoginProjection(id);
    if (!enabled) this.deniedLoginReports.delete(id);
    changed.add(id);
    if (publishImmediately && this.isCurrentSession(session)) this.presentToggledSources(changed, enabled);
    if (!enabled && !this.gateway.handlesSourceCleanup()) {
      try {
        // Security policy: disabling a source removes both session and
        // persistent cookies. Re-enabling starts a fresh login/session.
        await this.owner.clearSourceCookieSession(id);
      } catch (error) {
        hilog.error(DOMAIN, 'Reader',
          'Source disabled but cookie-session cleanup failed: sourceId=%{private}s err=%{private}s',
          id, (error as Error).message);
      }
    }
    let reportCleanupWarning = '';
    if (clearLoginReport && ReaderRuntimeOwner.isCurrent(this.owner)) {
      try {
        const cleared = await this.withInternalMutation(() => this.gateway.clearSourceCheckReports([id], (): boolean => ReaderRuntimeOwner.isCurrent(this.owner)));
        if (!cleared.supported) reportCleanupWarning = '书源已停用，旧检测报告暂无法清除';
      } catch (error) {
        reportCleanupWarning = '书源已停用，未能确认旧检测报告已清除';
        hilog.warn(DOMAIN, 'Reader', 'Disabled source report cleanup failed: %{private}s', errorMessageOf(error));
      }
    }
    return { id, confirmation: evidence.confirmation(), cleanupWarning: reportCleanupWarning };
  }

  private presentToggledSources(changed: Set<string>, enabled: boolean): void {
    this.presentSources(this.sources.map((source: BookSource): BookSource => {
      if (!changed.has(source.sourceId)) return source;
      return {
        sourceId: source.sourceId, name: source.name, baseUrl: source.baseUrl, enabled,
        enabledExplore: source.enabledExplore, group: source.group, sourceVersion: source.sourceVersion,
        category: source.category, loginUrl: source.loginUrl, loginState: source.loginState,
        checkState: source.checkState, checkLevels: source.checkLevels, checkMessage: source.checkMessage,
        checkReports: source.checkReports, lastCheckSummary: source.lastCheckSummary,
        offlineDetectReportVersion: source.offlineDetectReportVersion,
      };
    }));
  }

  private publishToggleReceipt(session: number, id: string, confirmation: CommitConfirmationKind,
    readback: 'failed' | 'succeeded', observation: SourceToggleObservationIdentity | undefined,
    refreshError?: string, freshSources?: BookSource[]): void {
    const receipt = this.publishReceipt(session, 'toggle', id, confirmation, readback, refreshError).receipt;
    if (observation === undefined || !this.isCurrentSession(session) || observation.toggleSeq !== this.toggleSeq) return;
    try {
      const rows = freshSources?.filter((source: BookSource): boolean => source.sourceId === id) ?? [];
      const observed = rows.length === 1 && sourceVerificationToggleAnchor(rows[0]) === observation.anchor ? rows[0] : undefined;
      const settled: SourceToggleSettledObservation = {
        phase: 'settled', owner: observation.owner, anchor: observation.anchor,
        toggleSeq: observation.toggleSeq, requestedEnabled: observation.requestedEnabled,
        confirmation: receipt.confirmation, readback, observedEnabled: observed?.enabled,
      };
      ReaderUIVerificationProbe.emit('source.toggle', 'business', settled);
    } catch (_) {
      // An incomplete probe is independent of the original write and read-back.
    }
  }

  private publishRead(session: number, phase: 'loading' | 'failed' | 'succeeded', message?: string,
    explicitLoading?: boolean): void {
    if (!this.isCurrentSession(session)) return;
    this.latestProjection = { action: this.latestProjection.action, sourceId: this.latestProjection.sourceId,
      receipt: this.latestProjection.receipt, confirmedParts: this.latestProjection.confirmedParts,
      importIdentity: this.latestProjection.importIdentity,
      original: this.gateway.originalMutationSnapshot(),
      explicitLoading: phase === 'loading' ? explicitLoading === true : false,
      readFacts: projectOperationFacts({ phase,
      value: this.hasRead ? this.sources : undefined, canRetry: phase === 'failed',
      generation: ++sourceProjectionGeneration, message }) };
    try { this.emitProjection(this.latestProjection); } catch (_) { /* Detached projection subscriber is ignored. */ }
  }

  private publishReceipt(session: number, action: string, sourceId: string,
    confirmation: CommitConfirmationKind, readback: 'reading' | 'failed' | 'succeeded',
    refreshError?: string, confirmedParts?: number, importIdentity?: number): PersistedReceiptProjection<BookSource[]> {
    if (importIdentity === undefined && (action === 'import' || action === 'toggle')) this.pendingImportReadback = undefined;
    const original = this.gateway.originalMutationSnapshot();
    if (original?.blocked && importIdentity === undefined) confirmation = original.confirmation;
    const receipt = projectPersistedReceipt<BookSource[]>({ confirmation, readback, value: this.hasRead ? this.sources : undefined,
      refreshError, canRetry: confirmation !== 'undispatched' && readback !== 'reading' && (readback === 'failed' || confirmation === 'unknown'),
      generation: ++sourceProjectionGeneration });
    const previous = this.latestProjection;
    const retainedParts = previous.importIdentity === importIdentity ? previous.confirmedParts : undefined;
    this.latestProjection = { action, sourceId, receipt, readFacts: previous.readFacts,
      confirmedParts: confirmedParts ?? retainedParts, importIdentity, original,
      explicitLoading: previous.explicitLoading };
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

  private sourceCheckSignature(source: BookSource): string {
    return JSON.stringify([source.sourceId, source.sourceVersion ?? null, source.name, source.baseUrl,
      source.enabled, source.enabledExplore, source.category, source.loginUrl ?? null,
      source.group ?? null]);
  }

  private captureSourceCheck(id: string, active?: () => boolean): SourceCheckCapture | undefined {
    const source = this.sources.find((candidate: BookSource): boolean => candidate.sourceId === id);
    if (!this.isCurrentSession(this.session) || source === undefined) return undefined;
    const previous = this.checkingSourceIds.get(id);
    if (previous !== undefined && this.isCurrentSourceCheck(previous)) return undefined;
    const capture: SourceCheckCapture = { sourceId: id, sourceVersion: source.sourceVersion,
      signature: this.sourceCheckSignature(source), session: this.session, active };
    this.checkingSourceIds.set(id, capture);
    return capture;
  }

  private isCurrentSourceCheck(capture: SourceCheckCapture): boolean {
    const source = this.sources.find((candidate: BookSource): boolean => candidate.sourceId === capture.sourceId);
    return this.isCurrentSession(capture.session) && this.checkingSourceIds.get(capture.sourceId) === capture &&
      capture.active?.() !== false && source !== undefined && this.sourceCheckSignature(source) === capture.signature;
  }

  private async validateSourceCheck(capture: SourceCheckCapture,
    expected?: SourceDefinitionSnapshot): Promise<SourceDefinitionSnapshot | undefined> {
    if (!this.isCurrentSourceCheck(capture)) return undefined;
    const definition = await this.gateway.readSourceDefinition(capture.sourceId,
      (): boolean => this.isCurrentSourceCheck(capture));
    if (!this.isCurrentSourceCheck(capture)) return undefined;
    const baseline = expected ?? capture.definition;
    if (definition !== undefined &&
      (capture.sourceVersion === undefined || definition.sourceVersion === capture.sourceVersion) &&
      (baseline === undefined || definition.identity === baseline.identity)) {
      capture.definition = definition;
      return definition;
    }
    // Re-read authoritative row metadata only for a changed/deleted definition.
    // A stale diagnostic must not stamp the replacement with its old outcome.
    const rows = await this.gateway.loadSources(capture.sourceId, false,
      (): boolean => this.isCurrentSourceCheck(capture));
    if (!this.isCurrentSourceCheck(capture)) return undefined;
    const replacement = rows.find((source: BookSource): boolean => source.sourceId === capture.sourceId);
    const current: BookSource[] = [];
    for (const source of this.sources) {
      if (source.sourceId !== capture.sourceId) current.push(source);
      else if (replacement !== undefined) current.push(replacement);
    }
    this.checkResults.delete(capture.sourceId);
    this.checkingSourceIds.delete(capture.sourceId);
    this.presentSources(current);
    return undefined;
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
    if (!this.isCurrentSourceCheck(capture) || outcome.sourceId !== capture.sourceId) return false;
    if (outcome.report?.ruleDigest !== undefined && capture.definition?.sourceVersion !== undefined &&
      outcome.report.ruleDigest !== capture.definition.sourceVersion) {
      this.setCheckProjection(capture.sourceId, 'unchecked', [], '检测结果与当前书源版本不一致');
      return false;
    }
    const entry: SourceCheckHistoryEntry | undefined = outcome.report === undefined ? undefined :
      { checkedAtMs, stale: false, report: outcome.report };
    this.importedReports.delete(capture.sourceId);
    this.deniedLoginReports.delete(capture.sourceId);
    const source = this.sources.find((candidate: BookSource): boolean => candidate.sourceId === capture.sourceId);
    if (source?.enabled === true && (source.loginUrl?.trim().length ?? 0) > 0) {
      if (sourceV9AuthenticationDenied(outcome)) {
        this.verifiedLoginSources.delete(capture.sourceId);
        if (entry !== undefined) this.deniedLoginReports.set(capture.sourceId, entry.report.traceId);
      } else if (completedLogin && outcome.available && outcome.levelsPassed.includes('L1') && outcome.levelsPassed.includes('L2')) {
        this.verifiedLoginSources.set(capture.sourceId, capture.signature);
      }
    }
    this.setCheckProjection(outcome.sourceId, outcome.available ? 'passed' : 'failed', outcome.levelsPassed,
      outcome.available ? `${outcome.mode === 'explore' ? '发现' : '搜索'}检测通过 · ${outcome.durationMs}ms` :
        outcome.failureReason ?? '检测失败', entry);
    this.observeOfflineDetectResult(capture, outcome);
    return true;
  }

  private setCheckProjection(
    id: string,
    state: 'unchecked' | 'checking' | 'passed' | 'failed',
    levels: string[],
    message: string,
    entry?: SourceCheckHistoryEntry,
  ): void {
    const source = this.checkResults.get(id) ?? this.sourceIndex.get(id);
    if (source === undefined) return;
    const history = entry === undefined ? source.checkReports :
      [entry].concat((source.checkReports ?? []).filter((existing: SourceCheckHistoryEntry): boolean =>
        existing.report.traceId !== entry.report.traceId));
    this.checkResults.set(id, retainSourceV9Check(source, state, levels, message, history));
    const session = this.session;
    this.sourcePublication.defer((): void => {
      if (this.isCurrentSession(session)) this.presentSources(this.sources);
    });
  }

  private async updateSourceWithRetry(id: string, enabled: boolean, current: () => boolean): Promise<void> {
    try {
      await this.withInternalMutation(() => this.gateway.updateSource(id, { enabled }, current));
      return;
    } catch (error) {
      const err = error as Error;
      if (!isPendingTransactionError(err)) {
        throw err;
      }
      // A pending external Host operation blocked the toggle. Wait until Core
      // reports idle, then retry once; a genuine mismatch echo is rethrown
      // above and never retried.
      await this.waitForCoreIdle(5000, current);
      if (!current()) throw new Error('书源启停意图已退役');
      await this.withInternalMutation(() => this.gateway.updateSource(id, { enabled }, current));
    }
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

  /**
   * Polls `runtime.status` until Core reports no pending Host operations
   * (bounded). `runtime.status` is exempt from the persistence-transaction
   * gate, so it stays responsive while other commands are rejected.
   */
  private async waitForCoreIdle(maxMillis: number,
    current: () => boolean = (): boolean => ReaderRuntimeOwner.isCurrent(this.owner)): Promise<void> {
    const deadline = Date.now() + maxMillis;
    while (Date.now() < deadline) {
      if (!current()) throw new Error('书源原操作已退役');
      try {
        const result = await this.owner.request('runtime.status', {}, {
          canDispatch: current,
        });
        const pending = result.data['pendingHostOperationCount'] as number | undefined;
        if (pending === 0) {
          return;
        }
      } catch (error) {
        // The probe itself failed transiently; keep polling until the deadline.
        hilog.warn(DOMAIN, 'Reader',
          'runtime.status probe failed during idle wait: %{private}s', (error as Error).message);
      }
      await delay(250);
    }
  }

  private isCurrentSession(session: number): boolean {
    try { return this.presentationIdentity !== undefined && ReaderRuntimeOwner.isCurrent(this.owner) &&
      this.isCurrent() && session === this.session; } catch (_) { return false; }
  }

  private presentSources(sources: BookSource[]): void {
    this.sourcePublication.cancelDeferred();
    const byId = sources === this.sources ? this.sourceIndex : new SourceListIndex(sources);
    this.verifiedLoginSources.forEach((signature: string, id: string): void => {
      const source = byId.get(id);
      if (source === undefined || this.sourceCheckSignature(source) !== signature) this.verifiedLoginSources.delete(id);
    });
    this.checkingSourceIds.forEach((capture: SourceCheckCapture, id: string): void => {
      const source = byId.get(id);
      if (capture.session !== this.session || source === undefined ||
        this.sourceCheckSignature(source) !== capture.signature) this.checkingSourceIds.delete(id);
    });
    this.checkResults.forEach((checked: BookSource, id: string): void => {
      const source = byId.get(id);
      if (source === undefined || this.sourceCheckSignature(source) !== this.sourceCheckSignature(checked)) this.checkResults.delete(id);
    });
    const rows = sources.map((source: BookSource): BookSource => {
      const previous = this.checkResults.get(source.sourceId);
      const clearedAt = this.reportClearTimes.get(source.sourceId) ?? 0;
      const history = (source.checkReports ?? []).filter((entry: SourceCheckHistoryEntry): boolean =>
        entry.checkedAtMs > clearedAt);
      const local = previous?.checkReports?.[0];
      if (local !== undefined && local.checkedAtMs > clearedAt && local.checkedAtMs > (history[0]?.checkedAtMs ?? 0) &&
        local.report.traceId !== history[0]?.report.traceId) history.unshift(local);
      const imported = this.importedReports.get(source.sourceId);
      if (imported !== undefined) {
        const observed = imported.observedAtMs ?? 0;
        const report = imported.report.report;
        if (source.sourceVersion !== imported.sourceVersion || observed <= clearedAt ||
          observed <= (history[0]?.checkedAtMs ?? 0)) this.importedReports.delete(source.sourceId);
        else if (report !== undefined) history.unshift({ report, stale: false, checkedAtMs: observed });
      }
      const deniedTrace = this.deniedLoginReports.get(source.sourceId);
      const deniedCurrent = deniedTrace !== undefined && deniedTrace === history[0]?.report.traceId;
      if (deniedTrace !== undefined && !deniedCurrent) this.deniedLoginReports.delete(source.sourceId);
      const projected = projectSourceV9Check(source, history, previous, clearedAt, deniedCurrent,
        this.verifiedLoginSources.has(source.sourceId));
      if (projected.loginState === 'expired') this.verifiedLoginSources.delete(source.sourceId);
      return projected;
    });
    const next = this.sourcePublication.accept(rows);
    if (next === this.sources) return;
    this.sources = next;
    this.sourceIndex = new SourceListIndex(next);
    if (this.isCurrentSession(this.session)) { try { this.emit(this.sources); } catch (_) { /* Detached source list subscriber is ignored. */ } }
  }

  private publishStatus(kind: SourceManagementStatusKind, message: string): void {
    if (this.isCurrentSession(this.session)) {
      const original=this.gateway.originalMutationSnapshot();
      try { this.emitStatus(original?.blocked ? 'warning' : kind,original?.blocked ? original.message : message); } catch (_) { /* Detached status subscriber is ignored. */ }
    }
  }
}
