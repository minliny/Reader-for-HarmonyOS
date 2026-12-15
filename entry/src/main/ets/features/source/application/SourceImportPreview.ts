import type { SourceCheckOutcome, SourceImportCandidate } from '../../../common/SourceContracts';
import { errorMessageOf } from '../../../common/ErrorMessage';

type CheckCandidate = (candidate: SourceImportCandidate, current: () => boolean,
  stage: (value: string) => void) => Promise<SourceCheckOutcome | undefined>;

/** Ephemeral checks belong to this import preview, independent of stored-source checks. */
export class SourceImportPreview {
  generation: number = 0;
  candidates: SourceImportCandidate[] = [];
  includedRows: number[] = [];
  reports: SourceCheckOutcome[] = [];
  checking: boolean = false;
  stage: string = '';
  error: string = '';

  replace(candidates: SourceImportCandidate[]): void {
    ++this.generation;
    this.clearDiagnostics();
    this.candidates = candidates;
    this.includedRows = candidates.filter((row: SourceImportCandidate): boolean => row.supported)
      .map((row: SourceImportCandidate): number => row.index);
  }

  toggle(generation: number, index: number): void {
    if (this.checking || generation !== this.generation ||
      !this.candidates.some((row: SourceImportCandidate): boolean => row.index === index && row.supported)) return;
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
