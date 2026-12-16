import type { SourceCommitImportOptions, SourceCommitImportOutcome, SourceCommitImportRequest, SourceRecoveredImport } from './SourceOrchestrator';
import type { BookSource, SourceGroupCatalogData, SourceGroupedImportOutcome, SourceCheckOutcome, SourceImportCandidate } from '../../../common/SourceContracts';
import { errorMessageOf } from '../../../common/ErrorMessage';

type CheckCandidate = (candidate: SourceImportCandidate, current: () => boolean,
  stage: (value: string) => void) => Promise<SourceCheckOutcome | undefined>;

interface PreviewOperation {
  operationId?: string;
  request?: SourceCommitImportRequest;
}

interface ImportSnapshot {
  readonly revision: number;
  readonly sources: BookSource[];
  readonly catalog?: SourceGroupCatalogData;
  readonly listReadFailed?: boolean;
  readonly pendingBaselineSourceIds?: readonly string[];
}

export interface SourceImportResultView {
  readonly title: string;
  readonly failed: boolean;
  readonly retryable: boolean;
  readonly hasDetails: boolean;
  readonly expandDetails: boolean;
  readonly offerSearch: boolean;
}

/** Ephemeral checks belong to this import preview, independent of stored-source checks. */
export class SourceImportPreview {
  generation: number = 0;
  candidates: SourceImportCandidate[] = [];
  includedRows: number[] = [];
  reports: SourceCheckOutcome[] = [];
  checking: boolean = false;
  stage: string = '';
  error: string = '';

  private operation?: PreviewOperation;
  private listRevision?: number;
  private catalogRevision?: number;
  private versions: Record<string, string> = {};

  replace(candidates: SourceImportCandidate[], snapshot?: ImportSnapshot): void {
    this.operation = undefined;
    this.listRevision = snapshot?.listReadFailed ? undefined : snapshot?.revision;
    this.catalogRevision = snapshot?.catalog?.revision;
    this.versions = {};
    if (snapshot?.catalog !== undefined) {
      const members = new Set(snapshot.catalog.memberships.map((row): string => row.sourceId));
      const targets = new Set(candidates.map((row: SourceImportCandidate): string => row.sourceId));
      const pending = new Set(snapshot.pendingBaselineSourceIds);
      // Only an ID absent from both reads can be treated as a new source.
      // An existing ID without a verified version is kept as a blocked target.
      for (const source of snapshot.sources) {
        const id = source.sourceId;
        if (!targets.has(id)) continue;
        this.versions[id] = members.delete(id) && !pending.has(id) ? source.sourceVersion ?? '' : '';
      }
      for (const id of members) {
        if (targets.has(id)) this.versions[id] = '';
      }
    }
    ++this.generation;
    this.clearDiagnostics();
    this.candidates = candidates;
    this.includedRows = candidates.filter((row: SourceImportCandidate): boolean => row.supported)
      .map((row: SourceImportCandidate): number => row.index);
  }

  ownsGeneration(generation: number): boolean {
    return generation === this.generation;
  }

  willOverwrite(id: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.versions, id);
  }

  commitRequest(options: SourceCommitImportOptions): SourceCommitImportRequest {
    if (!this.canImport() || !this.listRevision || this.catalogRevision === undefined) {
      throw new Error('请重新读取书源和分组后再预览');
    }
    const selected = new Set(this.includedRows);
    for (const row of this.candidates) {
      if (selected.has(row.index) && this.willOverwrite(row.sourceId) &&
        (options.creating || !/^[a-f0-9]{64}$/.test(this.versions[row.sourceId]))) {
        throw new Error('书源版本待核对，请重新读取后再预览');
      }
    }
    // This object belongs only to this submission. A late dispatch result cannot
    // attach itself to another preview, even when the source IDs are identical.
    const operation: PreviewOperation = {};
    const request: SourceCommitImportRequest = {
      onPending: (id: string): void => { operation.operationId = id; },
      ...options, candidates: this.candidates, includedIndexes: this.includedRows,
      expectedListRevision: this.listRevision, expectedCatalogRevision: this.catalogRevision,
      expectedSourceVersions: this.versions,
    };
    operation.request = request;
    this.operation = operation;
    return request;
  }

  importStep(outcome: SourceGroupedImportOutcome | undefined): number {
    if (outcome !== undefined) return 3;
    return this.candidates.length > 0 ? 2 : 1;
  }

  resultView(outcome: SourceGroupedImportOutcome | undefined, creating: boolean): SourceImportResultView | undefined {
    if (outcome === undefined) return undefined;
    const failed = outcome.failedCount > 0;
    const imported = outcome.sourceIds.length > 0;
    return {
      title: this.resultTitle(outcome, creating),
      failed,
      retryable: failed,
      hasDetails: outcome.results.length > 0,
      expandDetails: failed,
      offerSearch: imported,
    };
  }

  resultTitle(outcome: SourceGroupedImportOutcome, creating: boolean): string {
    if (creating) return outcome.addedCount === 1 ? '创建完成' : '未创建书源';
    if (outcome.sourceIds.length === 0) return '未导入书源';
    return outcome.failedCount > 0 ? '部分书源导入失败' : '导入完成';
  }

  ownsRecovery(operationId: string | undefined): boolean {
    return operationId !== undefined && operationId.length > 0 &&
      operationId === this.operation?.operationId;
  }

  acceptResult(request: SourceCommitImportRequest, result: SourceCommitImportOutcome): boolean {
    if (this.operation === undefined || this.operation.request !== request) return false;
    this.retainFailures(result.outcome);
    return true;
  }

  acceptRecovery(receipt: SourceRecoveredImport): boolean {
    if (!this.ownsRecovery(receipt.operationId)) return false;
    this.retainFailures(receipt.outcome);
    return true;
  }

  retainFailures(outcome: SourceGroupedImportOutcome): void {
    // The gateway maps the Core batch position back to the original document index.
    const failed = new Set(outcome.failures.map((row): number => row.index));
    this.replace(this.candidates.filter((row: SourceImportCandidate): boolean => failed.has(row.index)));
  }

  canSelect(generation: number, supported: boolean): boolean {
    return supported && !this.checking && generation === this.generation;
  }

  canToggle(generation: number, index: number): boolean {
    return this.candidates.some((row: SourceImportCandidate): boolean =>
      row.index === index && this.canSelect(generation, row.supported));
  }

  toggle(generation: number, index: number): void {
    if (!this.canToggle(generation, index)) return;
    this.operation = undefined;
    this.clearDiagnostics();
    this.includedRows = this.includedRows.includes(index)
      ? this.includedRows.filter((i: number): boolean => i !== index) : this.includedRows.concat([index]);
  }

  private clearDiagnostics(): void {
    this.reports = [];
    this.error = '';
    this.stage = '';
    this.checking = false;
  }

  canImport(): boolean { return !this.checking && this.includedRows.length > 0; }

  async check(current: () => boolean, request: CheckCandidate): Promise<void> {
    if (!current() || !this.canImport()) return;
    this.clearDiagnostics();
    this.checking = true;
    const generation = this.generation;
    const active = (): boolean => generation === this.generation && current();
    const included = new Set(this.includedRows);
    const selected = this.candidates.filter((row: SourceImportCandidate): boolean => row.supported && included.has(row.index));
    try {
      for (let index = 0; index < selected.length; index++) {
        const candidate = selected[index];
        if (!active()) break;
        let settled = false;
        const admitted = (): boolean => !settled && active();
        try {
          const result = await request(candidate, admitted, (stage: string): void => {
            if (admitted()) this.stage = `${index + 1}/${selected.length} · ${stage}`;
          });
          if (result !== undefined && active()) this.reports = this.reports.concat([result]);
        } catch (error) {
          if (active()) this.error = `${candidate.sourceId} · ${errorMessageOf(error)}`;
        } finally {
          settled = true;
        }
      }
    } finally {
      if (generation === this.generation) {
        if (!current()) this.clearDiagnostics();
        else {
          this.checking = false;
          this.stage = '';
        }
      }
    }
  }
}
