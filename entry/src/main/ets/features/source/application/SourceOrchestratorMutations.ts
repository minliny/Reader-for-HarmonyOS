import { isReaderCoreTransactionPendingError } from '@reader/core-harmony';
import { errorMessageOf } from '../../../app/ErrorMessage';
import type { BookSourceJsonSelection } from '../../../app/ReaderHostRegistry';
import type { CommitConfirmationKind } from '../../../app/ReaderOperationFacts';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { SourceToggleAdmission, type SourceToggleTicket } from '../presentation/SourceListPublication';
import { sourceV9Supports } from '../presentation/SourceManagementV9';
import type { SourceToggleObservationIdentity } from '../ui/SourceManagementVerification';
import { SourceInitialMembershipUnconfirmed } from './SourceInitialMembershipUnconfirmed';
import type {
  BookSource,
  SourceDeleteOutcome,
  SourceGroupCatalogData,
  SourceGroupMutateData,
  SourceGroupMutateParams,
  SourceImportSummary,
  SourcePatch,
  SourceReportClearOutcome,
} from './SourceGatewayTypes';
import type {
  ConfirmedSourceToggle,
  PendingImportReadback,
  SourceImportCompletion,
  SourceManagementProjection,
  SourceManagementStatusKind,
} from './SourceOrchestratorTypes';

export interface SourceOrchestratorLogger {
  warn(message: string): void;
  info(message: string): void;
  error(message: string): void;
}

export interface SourceImportFlowContext {
  isCurrentSession(session: number): boolean;
  selectBookSourceJson(): Promise<BookSourceJsonSelection | undefined>;
  loadOnlineJsonDocument(onlineUrl: string): Promise<BookSourceJsonSelection | undefined>;
  observeWrites(evidence: ReaderWriteEvidence | undefined): void;
  importBookSourceDocument(text: string, shouldContinue: () => boolean): Promise<SourceImportSummary>;
  loadSources(current: () => boolean): Promise<BookSource[]>;
  catalogRevision(): number;
  presentSources(sources: BookSource[]): void;
  markRead(revision: number): void;
  publishStatus(kind: SourceManagementStatusKind, message: string): void;
  publishReceipt(
    session: number,
    action: string,
    sourceId: string,
    confirmation: CommitConfirmationKind,
    readback: 'reading' | 'failed' | 'succeeded',
    refreshError?: string,
    confirmedParts?: number,
  ): void;
  shouldScheduleExternalRefresh(): boolean;
  scheduleExternalSilentRefresh(): void;
  logger: SourceOrchestratorLogger;
}

export interface SourceToggleFlowContext {
  isCurrentSession(session: number): boolean;
  isRuntimeCurrent(): boolean;
  hasLoginUrl(id: string): boolean;
  observeWrites(evidence: ReaderWriteEvidence | undefined): void;
  updateSource(id: string, patch: SourcePatch, current: () => boolean): Promise<void>;
  waitForCoreIdle(maxMillis: number, current: () => boolean): Promise<void>;
  publishReceipt(
    session: number,
    action: string,
    sourceId: string,
    confirmation: CommitConfirmationKind,
    readback: 'reading' | 'failed' | 'succeeded',
    refreshError?: string,
  ): void;
  publishToggleReceipt(
    session: number,
    id: string,
    confirmation: CommitConfirmationKind,
    readback: 'failed' | 'succeeded',
    observation: SourceToggleObservationIdentity | undefined,
    refreshError?: string,
  ): void;
  resetLoginProjection(id: string): void;
  deleteDeniedLoginReport(id: string): void;
  presentToggledSources(changed: Set<string>, enabled: boolean): void;
  handlesSourceCleanup(): boolean;
  clearSourceCookieSession(id: string): Promise<void>;
  clearSourceCheckReports(sourceIds: string[], current: () => boolean): Promise<SourceReportClearOutcome>;
  logger: SourceOrchestratorLogger;
}

/** Resolves after `millis`, used for bounded backoff in transient-Core retries. */
export function delay(millis: number): Promise<void> {
  return new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, millis);
  });
}

/**
 * Core exposes persistence/Host-operation contention through a stable typed
 * `TRANSACTION_PENDING` error. Human-readable message text is not an ABI.
 */
export function isPendingTransactionError(error: Error): boolean {
  return isReaderCoreTransactionPendingError(error);
}

/**
 * Polls `runtime.status` until Core reports no pending Host operations
 * (bounded). `runtime.status` is exempt from the persistence-transaction
 * gate, so it stays responsive while other commands are rejected.
 */
export async function waitForCoreIdle(
  owner: ReaderRuntimeOwner,
  maxMillis: number,
  current: () => boolean,
  onProbeError: (message: string) => void,
): Promise<void> {
  const deadline = Date.now() + maxMillis;
  while (Date.now() < deadline) {
    if (!current()) throw new Error('书源原操作已退役');
    try {
      const result = await owner.request('runtime.status', {}, {
        canDispatch: current,
      });
      const pending = result.data['pendingHostOperationCount'] as number | undefined;
      if (pending === 0) {
        return;
      }
    } catch (error) {
      // The probe itself failed transiently; keep polling until the deadline.
      onProbeError((error as Error).message);
    }
    await delay(250);
  }
}

export function buildToggledSourceRows(
  sources: BookSource[],
  changed: Set<string>,
  enabled: boolean,
): BookSource[] {
  return sources.map((source: BookSource): BookSource => {
    if (!changed.has(source.sourceId)) return source;
    return {
      sourceId: source.sourceId,
      name: source.name,
      baseUrl: source.baseUrl,
      enabled,
      enabledExplore: source.enabledExplore,
      group: source.group,
      sourceVersion: source.sourceVersion,
      category: source.category,
      loginUrl: source.loginUrl,
      loginState: source.loginState,
      checkState: source.checkState,
      checkLevels: source.checkLevels,
      checkMessage: source.checkMessage,
      checkReports: source.checkReports,
      lastCheckSummary: source.lastCheckSummary,
      offlineDetectReportVersion: source.offlineDetectReportVersion,
    };
  });
}

export function selectedSupportedSourceIds(sources: BookSource[], ids: string[]): string[] {
  const supported = new Set(sources.filter(sourceV9Supports).map((source: BookSource): string => source.sourceId));
  return Array.from(new Set(ids)).filter((id: string): boolean => supported.has(id));
}

async function reloadAfterImportFailure(
  ctx: SourceImportFlowContext,
  session: number,
  fileName: string,
): Promise<void> {
  if (!ctx.isCurrentSession(session)) return;
  try {
    const sources = await ctx.loadSources((): boolean => ctx.isCurrentSession(session));
    if (ctx.isCurrentSession(session)) {
      ctx.presentSources(sources);
    }
  } catch (reloadError) {
    if (!ctx.isCurrentSession(session)) return;
    ctx.logger.warn(
      `Book-source import failure reload also failed: file=${fileName} err=${(reloadError as Error).message}`,
    );
  }
}

export async function runBookSourceImport(
  ctx: SourceImportFlowContext,
  session: number,
  onlineUrl?: string,
): Promise<SourceImportCompletion | undefined> {
  if (!ctx.isCurrentSession(session)) return undefined;
  let selection: BookSourceJsonSelection | undefined;
  try {
    selection = onlineUrl === undefined
      ? await ctx.selectBookSourceJson()
      : await ctx.loadOnlineJsonDocument(onlineUrl);
  } catch (error) {
    if (!ctx.isCurrentSession(session)) return undefined;
    throw error instanceof Error ? error : new Error(errorMessageOf(error));
  }
  if (!ctx.isCurrentSession(session)) return undefined;
  if (selection === undefined) {
    // The native picker was cancelled before any Core operation was issued.
    ctx.publishStatus('idle', '');
    return undefined;
  }
  const selected = selection;
  let importedCount = 0;
  const evidence = new ReaderWriteEvidence();
  ctx.observeWrites(evidence);
  let failureSummary: string | undefined = undefined;
  try {
    const summary = await ctx.importBookSourceDocument(
      selected.text,
      (): boolean => ctx.isCurrentSession(session),
    );
    importedCount = summary.importedCount;
    // Item failures never abort the document (non-abort admission); they are
    // logged individually and summarized so the user sees exact counts.
    for (const failure of summary.failures) {
      ctx.logger.warn(
        `Book-source import item ${failure.index + 1} (${failure.sourceId}) failed: ${failure.message}`,
      );
    }
    if (summary.failedCount > 0) {
      failureSummary = `失败 ${summary.failedCount} 个书源`;
    }
  } catch (error) {
    ctx.publishReceipt(session, 'import', '', evidence.confirmation(), 'failed', errorMessageOf(error), evidence.confirmedCount);
    const importError = error instanceof Error ? error : new Error(errorMessageOf(error));
    if (!ctx.isCurrentSession(session)) return undefined;
    // Earlier items in a multi-source document may already be durable. A
    // best-effort authoritative reload reflects that truth without hiding
    // the original item-level Core failure.
    await reloadAfterImportFailure(ctx, session, selected.fileName);
    if (!ctx.isCurrentSession(session)) return undefined;
    throw importError;
  } finally {
    ctx.observeWrites(undefined);
  }

  ctx.publishReceipt(
    session,
    'import',
    '',
    evidence.confirmation(),
    ctx.isCurrentSession(session) ? 'reading' : 'failed',
    ctx.isCurrentSession(session) ? undefined : '列表尚未刷新',
    evidence.confirmedCount,
  );
  if (!ctx.isCurrentSession(session)) return undefined;
  const readRevision = ctx.catalogRevision();
  let sources: BookSource[];
  try {
    sources = await ctx.loadSources((): boolean => ctx.isCurrentSession(session));
  } catch (error) {
    if (!ctx.isCurrentSession(session)) return undefined;
    ctx.logger.warn(
      `Book-source import persisted but source.list refresh failed: file=${selected.fileName} count=${importedCount} err=${(error as Error).message}`,
    );
    const refreshWarning = `已导入 ${importedCount} 个书源，列表刷新失败：${(error as Error).message}`;
    ctx.publishReceipt(session, 'import', '', evidence.confirmation(), 'failed', (error as Error).message, evidence.confirmedCount);
    ctx.publishStatus('warning', refreshWarning);
    return { importedCount, refreshWarning, failureSummary };
  }
  if (!ctx.isCurrentSession(session)) return undefined;
  ctx.presentSources(sources);
  ctx.markRead(readRevision);
  ctx.publishReceipt(session, 'import', '', evidence.confirmation(), 'succeeded', undefined, evidence.confirmedCount);
  ctx.logger.info(`Book-source import completed: file=${selected.fileName} count=${importedCount}`);
  if (failureSummary !== undefined) {
    ctx.publishStatus('warning', `已导入 ${importedCount} 个书源，${failureSummary}`);
  } else {
    ctx.publishStatus('success', `已导入 ${importedCount} 个书源`);
  }
  if (ctx.shouldScheduleExternalRefresh()) {
    ctx.scheduleExternalSilentRefresh();
  }
  return { importedCount, failureSummary };
}

async function updateSourceWithRetry(
  ctx: SourceToggleFlowContext,
  id: string,
  enabled: boolean,
  current: () => boolean,
): Promise<void> {
  try {
    await ctx.updateSource(id, { enabled }, current);
    return;
  } catch (error) {
    const err = error as Error;
    if (!isPendingTransactionError(err)) {
      throw err;
    }
    // A pending external Host operation blocked the toggle. Wait until Core
    // reports idle, then retry once; a genuine mismatch echo is rethrown
    // above and never retried.
    await ctx.waitForCoreIdle(5000, current);
    if (!current()) throw new Error('书源启停意图已退役');
    await ctx.updateSource(id, { enabled }, current);
  }
}

export async function runSourceToggle(
  ctx: SourceToggleFlowContext,
  id: string,
  enabled: boolean,
  session: number,
  changed: Set<string>,
  publishImmediately: boolean,
  observation: SourceToggleObservationIdentity | undefined,
  current: () => boolean,
): Promise<ConfirmedSourceToggle | undefined> {
  const clearLoginReport = !enabled && ctx.hasLoginUrl(id);
  const evidence = new ReaderWriteEvidence();
  ctx.observeWrites(evidence);
  try {
    await updateSourceWithRetry(ctx, id, enabled, current);
  } catch (error) {
    if (current() || evidence.confirmation() !== 'undispatched') {
      ctx.publishToggleReceipt(session, id, evidence.confirmation(), 'failed', observation, (error as Error).message);
    }
    return undefined;
  } finally {
    ctx.observeWrites(undefined);
  }
  ctx.publishReceipt(session, 'toggle', id, evidence.confirmation(), 'reading');
  if (clearLoginReport) ctx.resetLoginProjection(id);
  if (!enabled) ctx.deleteDeniedLoginReport(id);
  changed.add(id);
  if (publishImmediately && ctx.isCurrentSession(session)) ctx.presentToggledSources(changed, enabled);
  if (!enabled && !ctx.handlesSourceCleanup()) {
    try {
      // Security policy: disabling a source removes both session and
      // persistent cookies. Re-enabling starts a fresh login/session.
      await ctx.clearSourceCookieSession(id);
    } catch (error) {
      ctx.logger.error(
        `Source disabled but cookie-session cleanup failed: sourceId=${id} err=${(error as Error).message}`,
      );
    }
  }
  let reportCleanupWarning = '';
  if (clearLoginReport && ctx.isRuntimeCurrent()) {
    try {
      const cleared = await ctx.clearSourceCheckReports([id], (): boolean => ctx.isRuntimeCurrent());
      if (!cleared.supported) reportCleanupWarning = '书源已停用，旧检测报告暂无法清除';
    } catch (error) {
      reportCleanupWarning = '书源已停用，未能确认旧检测报告已清除';
      ctx.logger.warn(`Disabled source report cleanup failed: ${errorMessageOf(error)}`);
    }
  }
  return { id, confirmation: evidence.confirmation(), cleanupWarning: reportCleanupWarning };
}

export interface SourceBatchToggleFlowContext extends SourceToggleFlowContext {
  toggleAdmission: SourceToggleAdmission;
  isBlocked(): boolean;
  isCurrentToggleSeq(seq: number): boolean;
  loadSources(current: () => boolean): Promise<BookSource[]>;
  catalogRevision(): number;
  presentSources(sources: BookSource[]): void;
  markRead(revision: number): void;
  publishStatus(kind: SourceManagementStatusKind, message: string): void;
  publishToggleSettled(
    session: number,
    id: string,
    confirmation: CommitConfirmationKind,
    readback: 'failed' | 'succeeded',
    observation: SourceToggleObservationIdentity | undefined,
    refreshError: string | undefined,
    freshSources: BookSource[],
  ): void;
  shouldScheduleExternalRefresh(): boolean;
  scheduleExternalSilentRefresh(): void;
}

export async function runSourceBatchToggles(
  ctx: SourceBatchToggleFlowContext,
  tickets: SourceToggleTicket[],
  enabled: boolean,
  seq: number,
  session: number,
  observation: SourceToggleObservationIdentity | undefined,
  onApplied?: () => void,
): Promise<void> {
  const changed = new Set<string>();
  let last: ConfirmedSourceToggle | undefined;
  let cleanupWarning = '';
  let incomplete = false;
  for (const ticket of tickets) {
    if (!ctx.isCurrentSession(session) || ctx.isBlocked()) break;
    const current = (): boolean => ctx.isCurrentSession(session) && ctx.toggleAdmission.current(ticket, session);
    if (!current()) continue;
    const result = await runSourceToggle(ctx, ticket.id, enabled, session, changed, tickets.length === 1, observation, current);
    if (result === undefined) {
      if (current()) incomplete = true;
      continue;
    }
    last = result;
    if (result.cleanupWarning.length > 0) cleanupWarning = result.cleanupWarning;
  }
  if (last === undefined) return;
  const confirmed = last;
  const blocked = ctx.isBlocked();
  if (!ctx.isCurrentSession(session)) {
    if (!blocked && ctx.isCurrentToggleSeq(seq)) {
      ctx.publishReceipt(session, 'toggle', confirmed.id, confirmed.confirmation, 'failed', '列表尚未刷新');
    }
    return;
  }
  if (tickets.length > 1) ctx.presentToggledSources(changed, enabled);
  // Do not overwrite an unconfirmed original write with a later read.
  if (!ctx.isCurrentToggleSeq(seq) || blocked) return;
  const readRevision = ctx.catalogRevision();
  let sources: BookSource[];
  try {
    sources = await ctx.loadSources((): boolean => ctx.isCurrentSession(session));
  } catch (error) {
    if (ctx.isCurrentToggleSeq(seq)) {
      ctx.publishToggleReceipt(session, confirmed.id, confirmed.confirmation, 'failed', observation, (error as Error).message);
    }
    ctx.logger.warn(
      `Source toggle persisted but list reload failed: sourceId=${confirmed.id} enabled=${enabled} err=${(error as Error).message}`,
    );
    return;
  }
  if (ctx.isCurrentSession(session) && ctx.isCurrentToggleSeq(seq)) {
    ctx.presentSources(sources);
    ctx.markRead(readRevision);
    ctx.publishToggleSettled(session, confirmed.id, confirmed.confirmation, 'succeeded', observation, undefined, sources);
    if (cleanupWarning.length > 0) ctx.publishStatus('warning', cleanupWarning);
    else if (incomplete) ctx.publishStatus('warning', '部分书源未完成启停');
    else if (tickets.length > 1) ctx.publishStatus('success', `已${enabled ? '启用' : '停用'} ${changed.size} 个书源`);
    if (changed.size > 0 && !incomplete) onApplied?.();
    if (ctx.shouldScheduleExternalRefresh()) {
      ctx.scheduleExternalSilentRefresh();
    }
  }
}

export interface SourceDeleteFlowContext {
  isCurrentSession(session: number): boolean;
  isOriginalBlocked(): boolean;
  deleteSources(sourceIds: string[]): Promise<SourceDeleteOutcome>;
  publishOriginal(session: number): void;
  getPendingImportReadback(): PendingImportReadback | undefined;
  setPendingImportReadback(pending: PendingImportReadback | undefined): void;
  getLatestProjection(): SourceManagementProjection;
  setLatestProjection(projection: SourceManagementProjection): void;
  loadList(session: number): Promise<void>;
  publishStatus(kind: SourceManagementStatusKind, message: string): void;
}

export async function runSourceDelete(
  ctx: SourceDeleteFlowContext,
  selected: string[],
  session: number,
  onApplied?: () => void,
): Promise<void> {
  if (!ctx.isCurrentSession(session) || ctx.isOriginalBlocked()) return;
  const result = await ctx.deleteSources(selected).finally((): void => ctx.publishOriginal(session));
  const pending = ctx.getPendingImportReadback();
  if (pending !== undefined) {
    // A confirmed, idempotent delete leaves all selected IDs absent.
    const remaining = pending.sourceIds.filter((id: string): boolean => !selected.includes(id));
    if (remaining.length === 0) {
      ctx.setPendingImportReadback(undefined);
      const previous = ctx.getLatestProjection();
      if (previous.importIdentity === pending.identity) {
        ctx.setLatestProjection({
          action: 'load',
          sourceId: '',
          readFacts: previous.readFacts,
          original: previous.original,
        });
      }
    } else {
      ctx.setPendingImportReadback({ identity: pending.identity, sourceIds: remaining, confirmedParts: pending.confirmedParts });
    }
  }
  const readGeneration = ctx.getLatestProjection().readFacts?.generation;
  await ctx.loadList(session);
  if (!ctx.isCurrentSession(session)) return;
  if (result.deletedCount > 0) onApplied?.();
  if (ctx.getPendingImportReadback() !== undefined &&
    ctx.getLatestProjection().receipt?.receipt.fact === 'confirmedRefreshFailed') return;
  const message = `已删除 ${result.deletedCount} 个书源`;
  const read = ctx.getLatestProjection().readFacts;
  if (read === undefined || read.generation === readGeneration || (read.fact !== 'current' && read.fact !== 'empty')) {
    ctx.publishStatus('warning', `${message}，书源列表刷新未确认`);
    return;
  }
  ctx.publishStatus(
    result.cookieCleanupFailures === 0 ? 'success' : 'warning',
    result.cookieCleanupFailures === 0 ? message : `${message}，${result.cookieCleanupFailures} 个登录会话清理失败`,
  );
}

export interface SourceGroupMutationFlowContext {
  current(): boolean;
  isOriginalBlocked(): boolean;
  mutateSourceGroup(input: SourceGroupMutateParams, current: () => boolean): Promise<SourceGroupMutateData>;
  clearCachedGroups(): void;
  reloadList(): Promise<void>;
  loadGroupCatalog(current: () => boolean): Promise<SourceGroupCatalogData>;
  cacheGroups(catalog: SourceGroupCatalogData): void;
}

export async function runSourceGroupMutation(
  ctx: SourceGroupMutationFlowContext,
  params: SourceGroupMutateParams,
  selected: string[],
): Promise<SourceGroupCatalogData> {
  if (!ctx.current() || ctx.isOriginalBlocked()) throw new Error('书源操作暂不可用');
  const input: SourceGroupMutateParams = {
    action: params.action,
    expectedRevision: params.expectedRevision,
    groupId: params.groupId,
    name: params.name,
    targetGroupId: params.targetGroupId,
  };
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
    const result = await ctx.mutateSourceGroup(input, (): boolean => ctx.current());
    if (params.action === 'create' && selected.length > 0) {
      try {
        await ctx.mutateSourceGroup({
          expectedRevision: result.revision,
          action: 'assign',
          targetGroupId: result.groupId,
          sourceIds: selected,
        }, (): boolean => ctx.current());
      } catch (_) {
        throw new SourceInitialMembershipUnconfirmed(result.groupId);
      }
    }
  } finally {
    ctx.clearCachedGroups();
    if (ctx.current()) await ctx.reloadList();
  }
  const fresh = await ctx.loadGroupCatalog((): boolean => ctx.current());
  ctx.cacheGroups(fresh);
  return fresh;
}
