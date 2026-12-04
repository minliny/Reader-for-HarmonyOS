import { SourceListIndex } from '../presentation/SourceListPublication';
import {
  projectSourceV9Check,
  retainSourceV9Check,
  sourceV9AuthenticationDenied,
} from '../presentation/SourceManagementV9';
import type { SourceV9ImportedReport } from './SourceV9TransferState';
import type {
  BookSource,
  SourceCheckHistoryEntry,
  SourceCheckOutcome,
  SourceDefinitionSnapshot,
} from '../../../common/SourceContracts';
import type { SourceCheckCapture, SourceDefinitionReader } from './SourceOrchestratorTypes';
import { observeOfflineDetectResult } from './SourceOrchestratorVerification';

export function sourceCheckSignature(source: BookSource): string {
  return JSON.stringify([
    source.sourceId,
    source.sourceVersion ?? null,
    source.name,
    source.baseUrl,
    source.enabled,
    source.enabledExplore,
    source.category,
    source.loginUrl ?? null,
    source.group ?? null,
  ]);
}

/**
 * Owns session-local check/login projection state and presentation merging for
 * SourceOrchestrator. Core remains authoritative across reloads.
 */
export class SourceCheckProjectionStore {
  private readonly checkResults: Map<string, BookSource> = new Map<string, BookSource>();
  private readonly importedReports: Map<string, SourceV9ImportedReport> = new Map<string, SourceV9ImportedReport>();
  private readonly deniedLoginReports: Map<string, string> = new Map<string, string>();
  private readonly verifiedLoginSources: Map<string, string> = new Map<string, string>();
  private readonly reportClearTimes: Map<string, number> = new Map<string, number>();
  private readonly checkingSourceIds: Map<string, SourceCheckCapture> = new Map<string, SourceCheckCapture>();

  clearCheckResults(): void {
    this.checkResults.clear();
  }

  deleteCheckIfMatches(id: string, capture: SourceCheckCapture): void {
    if (this.checkingSourceIds.get(id) === capture) {
      this.checkingSourceIds.delete(id);
    }
  }

  resetLoginProjection(id: string): void {
    this.reportClearTimes.set(id, Date.now());
    this.verifiedLoginSources.delete(id);
    this.deniedLoginReports.delete(id);
    this.importedReports.delete(id);
    this.checkResults.delete(id);
  }

  deleteDeniedLoginReport(id: string): void {
    this.deniedLoginReports.delete(id);
  }

  acceptImportedReports(reports: SourceV9ImportedReport[]): void {
    for (const item of reports) {
      if (item.sourceVersion !== undefined && item.report.sourceId === item.sourceId &&
        item.report.report?.ruleDigest === item.sourceVersion) {
        this.importedReports.set(item.sourceId, item);
      }
    }
  }

  capture(
    id: string,
    session: number,
    sources: BookSource[],
    isCurrentSession: (s: number) => boolean,
    active?: () => boolean,
  ): SourceCheckCapture | undefined {
    const source = sources.find((candidate: BookSource): boolean => candidate.sourceId === id);
    if (!isCurrentSession(session) || source === undefined) return undefined;
    const previous = this.checkingSourceIds.get(id);
    if (previous !== undefined && this.isCurrent(previous, sources, isCurrentSession)) return undefined;
    const capture: SourceCheckCapture = {
      sourceId: id,
      sourceVersion: source.sourceVersion,
      signature: sourceCheckSignature(source),
      session,
      active,
    };
    this.checkingSourceIds.set(id, capture);
    return capture;
  }

  isCurrent(
    capture: SourceCheckCapture,
    sources: BookSource[],
    isCurrentSession: (s: number) => boolean,
  ): boolean {
    const source = sources.find((candidate: BookSource): boolean => candidate.sourceId === capture.sourceId);
    return isCurrentSession(capture.session) && this.checkingSourceIds.get(capture.sourceId) === capture &&
      capture.active?.() !== false && source !== undefined && sourceCheckSignature(source) === capture.signature;
  }

  async validate(
    reader: SourceDefinitionReader,
    capture: SourceCheckCapture,
    getSources: () => BookSource[],
    isCurrentSession: (s: number) => boolean,
    onPresent: (rows: BookSource[]) => void,
    expected?: SourceDefinitionSnapshot,
  ): Promise<SourceDefinitionSnapshot | undefined> {
    if (!this.isCurrent(capture, getSources(), isCurrentSession)) return undefined;
    const definition = await reader.readSourceDefinition(
      capture.sourceId,
      (): boolean => this.isCurrent(capture, getSources(), isCurrentSession),
    );
    if (!this.isCurrent(capture, getSources(), isCurrentSession)) return undefined;
    const baseline = expected ?? capture.definition;
    if (definition !== undefined &&
      (capture.sourceVersion === undefined || definition.sourceVersion === capture.sourceVersion) &&
      (baseline === undefined || definition.identity === baseline.identity)) {
      capture.definition = definition;
      return definition;
    }
    // Re-read authoritative row metadata only for a changed/deleted definition.
    // A stale diagnostic must not stamp the replacement with its old outcome.
    const rows = await reader.loadSources(
      capture.sourceId,
      false,
      (): boolean => this.isCurrent(capture, getSources(), isCurrentSession),
    );
    if (!this.isCurrent(capture, getSources(), isCurrentSession)) return undefined;
    const replacement = rows.find((source: BookSource): boolean => source.sourceId === capture.sourceId);
    const current: BookSource[] = [];
    for (const source of getSources()) {
      if (source.sourceId !== capture.sourceId) current.push(source);
      else if (replacement !== undefined) current.push(replacement);
    }
    this.checkResults.delete(capture.sourceId);
    this.checkingSourceIds.delete(capture.sourceId);
    onPresent(current);
    return undefined;
  }

  applyOutcome(
    outcome: SourceCheckOutcome,
    capture: SourceCheckCapture,
    checkedAtMs: number,
    completedLogin: boolean,
    sources: BookSource[],
    sourceIndex: SourceListIndex,
    isCurrentSession: (s: number) => boolean,
    onDeferPresent: () => void,
  ): boolean {
    if (!this.isCurrent(capture, sources, isCurrentSession) || outcome.sourceId !== capture.sourceId) return false;
    if (outcome.report?.ruleDigest !== undefined && capture.definition?.sourceVersion !== undefined &&
      outcome.report.ruleDigest !== capture.definition.sourceVersion) {
      this.setProjection(capture.sourceId, 'unchecked', [], '检测结果与当前书源版本不一致', sourceIndex, onDeferPresent);
      return false;
    }
    const entry: SourceCheckHistoryEntry | undefined = outcome.report === undefined ? undefined :
      { checkedAtMs, stale: false, report: outcome.report };
    this.importedReports.delete(capture.sourceId);
    this.deniedLoginReports.delete(capture.sourceId);
    const source = sources.find((candidate: BookSource): boolean => candidate.sourceId === capture.sourceId);
    if (source?.enabled === true && (source.loginUrl?.trim().length ?? 0) > 0) {
      if (sourceV9AuthenticationDenied(outcome)) {
        this.verifiedLoginSources.delete(capture.sourceId);
        if (entry !== undefined) this.deniedLoginReports.set(capture.sourceId, entry.report.traceId);
      } else if (completedLogin && outcome.available && outcome.levelsPassed.includes('L1') && outcome.levelsPassed.includes('L2')) {
        this.verifiedLoginSources.set(capture.sourceId, capture.signature);
      }
    }
    this.setProjection(
      outcome.sourceId,
      outcome.available ? 'passed' : 'failed',
      outcome.levelsPassed,
      outcome.available ? `${outcome.mode === 'explore' ? '发现' : '搜索'}检测通过 · ${outcome.durationMs}ms` :
        outcome.failureReason ?? '检测失败',
      sourceIndex,
      onDeferPresent,
      entry,
    );
    observeOfflineDetectResult(capture, outcome, this.isCurrent(capture, sources, isCurrentSession));
    return true;
  }

  setProjection(
    id: string,
    state: 'unchecked' | 'checking' | 'passed' | 'failed',
    levels: string[],
    message: string,
    sourceIndex: SourceListIndex,
    onDeferPresent: () => void,
    entry?: SourceCheckHistoryEntry,
  ): void {
    const source = this.checkResults.get(id) ?? sourceIndex.get(id);
    if (source === undefined) return;
    const history = entry === undefined ? source.checkReports :
      [entry].concat((source.checkReports ?? []).filter((existing: SourceCheckHistoryEntry): boolean =>
        existing.report.traceId !== entry.report.traceId));
    this.checkResults.set(id, retainSourceV9Check(source, state, levels, message, history));
    onDeferPresent();
  }

  projectPresentedSources(
    sources: BookSource[],
    currentSources: BookSource[],
    currentIndex: SourceListIndex,
    session: number,
  ): BookSource[] {
    const byId = sources === currentSources ? currentIndex : new SourceListIndex(sources);
    this.verifiedLoginSources.forEach((signature: string, id: string): void => {
      const source = byId.get(id);
      if (source === undefined || sourceCheckSignature(source) !== signature) this.verifiedLoginSources.delete(id);
    });
    this.checkingSourceIds.forEach((capture: SourceCheckCapture, id: string): void => {
      const source = byId.get(id);
      if (capture.session !== session || source === undefined ||
        sourceCheckSignature(source) !== capture.signature) this.checkingSourceIds.delete(id);
    });
    this.checkResults.forEach((checked: BookSource, id: string): void => {
      const source = byId.get(id);
      if (source === undefined || sourceCheckSignature(source) !== sourceCheckSignature(checked)) this.checkResults.delete(id);
    });
    return sources.map((source: BookSource): BookSource => {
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
  }
}
