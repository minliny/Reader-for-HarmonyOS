import type {
  SourceCheckOutcome,
  SourceGroupedImportOutcome,
  SourceImportCandidate,
  SourceImportGroupStrategy,
} from '../../../common/SourceContracts';
import { SourceImportPreview } from '../application/SourceImportPreview';
import {
  projectSourceImportCandidateRows,
  projectSourceImportDetailRows,
  projectSourceImportResult,
  type SourceGroupedImportDetailRow,
  type SourceImportCandidateRow,
  type SourceImportResultPresentation,
} from '../application/SourceImportPresentation';
import type {
  SourceCommitImportOutcome,
  SourceOrchestrator,
  SourceRecoveredImport,
  SourceV9CheckOptions,
} from '../application/SourceOrchestrator';
import type { SourceImportRecoveryTarget } from './SourceRecoveryPresentation';

export interface SourceImportFlowPorts {
  readonly identity: () => string;
  readonly creating: boolean;
  readonly host: () => SourceOrchestrator | undefined;
  readonly isCurrent: () => boolean;
  readonly captureImportSearchAction?: () => (() => void) | undefined;
  readonly offerSearchAction: (action: (() => void) | undefined) => void;
  readonly onPendingImport: (target: SourceImportRecoveryTarget) => void;
  readonly onError: (message: string) => void;
  readonly onChanged: () => void;
}

/** Owns import preview publication, commit dispatch and recovery-receipt fencing. */
@Observed
export class SourceImportFlow {
  preview: SourceImportPreview = new SourceImportPreview();
  importResult: SourceGroupedImportOutcome | undefined = undefined;
  resultDetailExpanded: boolean = false;
  revision: number = 0;
  url: string = '';
  draft: string = '';
  subscribeImport: boolean = false;
  name: string = '';
  importStrategy: number = 0;
  importGroup: string = '';
  groupDraft: string = '';
  private resultGeneration: number = 0;
  private importedUrl: string = '';
  private active: boolean = false;

  private touch(): void {
    this.revision += 1;
  }

  isActive(): boolean {
    return this.active;
  }

  attach(): void {
    this.active = true;
  }

  detach(): void {
    this.active = false;
    this.preview.replace([]);
    this.touch();
  }

  defaultSourceDraftTemplate(): string {
    return '{\n  "bookSourceName": "",\n  "bookSourceUrl": "",\n  "bookSourceType": 0,\n  "searchUrl": ""\n}';
  }

  setUrl(value: string): void { this.url = value; }
  setDraft(value: string): void { this.draft = value; }
  setSubscribeImport(value: boolean): void { this.subscribeImport = value; }
  setName(value: string): void { this.name = value; }
  setImportStrategy(index: number): void { this.importStrategy = index; }
  setImportGroup(groupId: string): void { this.importGroup = groupId; }
  setGroupDraft(value: string): void { this.groupDraft = value; }

  candidateRows(): SourceImportCandidateRow[] {
    this.revision;
    return projectSourceImportCandidateRows(this.preview);
  }

  resultPresentation(creating: boolean): SourceImportResultPresentation | undefined {
    this.revision;
    return projectSourceImportResult(this.preview, this.importResult, creating, this.resultDetailExpanded);
  }

  detailRows(creating: boolean): SourceGroupedImportDetailRow[] {
    const presentation = this.resultPresentation(creating);
    return presentation?.showDetails === true
      ? projectSourceImportDetailRows(this.preview, this.importResult, creating, this.resultDetailExpanded,
        ++this.resultGeneration)
      : [];
  }

  importStep(): number {
    this.revision;
    return this.preview.importStep(this.importResult);
  }

  canParseInput(importMode: number): boolean {
    this.revision;
    if (importMode === 0) return true;
    return importMode === 1 ? this.url.trim().length > 0 : this.draft.trim().length > 0;
  }

  canImport(): boolean {
    this.revision;
    return this.preview.canImport();
  }

  includedCount(): number {
    this.revision;
    return this.preview.includedRows.length;
  }

  candidateCount(): number {
    this.revision;
    return this.preview.candidates.length;
  }

  previewError(): string {
    this.revision;
    return this.preview.error;
  }

  previewReports(): SourceCheckOutcome[] {
    this.revision;
    return this.preview.reports;
  }

  previewChecking(): boolean {
    this.revision;
    return this.preview.checking;
  }

  previewStage(): string {
    this.revision;
    return this.preview.stage;
  }

  canSelect(generation: number, supported: boolean): boolean {
    this.revision;
    return this.preview.canSelect(generation, supported);
  }

  toggleCandidate(generation: number, index: number, accepted: boolean, busy: boolean): boolean {
    if (!this.active || busy || !accepted || !this.preview.canToggle(generation, index)) return false;
    this.preview.toggle(generation, index);
    this.touch();
    return true;
  }

  toggleDetails(): void {
    this.resultDetailExpanded = !this.resultDetailExpanded;
    this.touch();
  }

  clearPreview(): void {
    this.preview.replace([]);
    this.touch();
  }

  resetFlow(creating: boolean): void {
    this.url = '';
    this.draft = creating ? this.defaultSourceDraftTemplate() : '';
    this.subscribeImport = false;
    this.name = '';
    this.importStrategy = 0;
    this.importGroup = '';
    this.groupDraft = '';
    this.importedUrl = '';
    this.preview.replace([]);
    this.importResult = undefined;
    this.resultDetailExpanded = false;
    this.touch();
  }

  async previewImport(orchestrator: SourceOrchestrator, ports: SourceImportFlowPorts,
    importMode: number): Promise<boolean> {
    const provider = importMode === 1 ? this.url.trim() : '';
    const text = importMode === 2 ? this.draft : await orchestrator.fetchDocument(ports.identity(), provider);
    if (text === undefined || !this.active || orchestrator !== ports.host()) return false;
    return this.bindImportPreview(orchestrator, ports, text, provider);
  }

  async rebind(orchestrator: SourceOrchestrator, ports: SourceImportFlowPorts): Promise<boolean> {
    return this.bindImportPreview(orchestrator, ports);
  }

  private async bindImportPreview(orchestrator: SourceOrchestrator, ports: SourceImportFlowPorts,
    text?: string, provider?: string): Promise<boolean> {
    const generation = this.preview.generation;
    const snapshot = await orchestrator.readImportTargets(ports.identity());
    if (!this.active || ports.host() !== orchestrator || !this.preview.ownsGeneration(generation) || !snapshot) {
      return false;
    }
    const rows = text === undefined ? this.preview.candidates : orchestrator.sourceDocument(text, ports.creating);
    this.preview.replace(rows, snapshot);
    if (provider !== undefined) this.importedUrl = provider;
    this.importResult = undefined;
    this.resultDetailExpanded = false;
    this.touch();
    ports.onChanged();
    return true;
  }

  async finishImport(orchestrator: SourceOrchestrator, ports: SourceImportFlowPorts): Promise<boolean> {
    if (!this.active || !this.preview.canImport()) return false;
    const strategy: SourceImportGroupStrategy = this.importStrategy === 0 ? 'preserve' :
      this.importStrategy === 1 ? 'fill' : 'all';
    const search = ports.captureImportSearchAction?.();
    const request = this.preview.commitRequest({
      strategy,
      groupId: this.importGroup,
      groupName: this.groupDraft,
      creating: ports.creating,
      subscribe: this.subscribeImport,
      subscriptionName: this.name,
      subscriptionUrl: this.importedUrl,
    });
    const identity = ports.identity();
    const result = await orchestrator.commitImport(identity, request);
    const current = (): boolean => this.active && ports.identity() === identity &&
      ports.isCurrent() && orchestrator === ports.host();
    if (!current()) return false;
    if (result === undefined) {
      if (this.preview.ownsRecovery(orchestrator.pendingImportRecovery())) {
        ports.onPendingImport({
          current: (operationId: string): boolean => current() && this.preview.ownsRecovery(operationId),
          present: (receipt: SourceRecoveredImport): void => {
            if (current() && this.preview.acceptRecovery(receipt)) this.showImportResult(receipt, ports, search);
          },
        });
      }
      return false;
    }
    if (!this.preview.acceptResult(request, result)) return false;
    this.showImportResult(result, ports, search);
    return true;
  }

  private showImportResult(result: SourceCommitImportOutcome, ports: SourceImportFlowPorts,
    search?: () => void): void {
    const presentation = projectSourceImportResult(this.preview, result.outcome, ports.creating,
      this.resultDetailExpanded);
    if (result.subscriptionSaved) this.subscribeImport = false;
    this.importResult = result.outcome;
    this.resultDetailExpanded = presentation?.expandDetails === true;
    ports.offerSearchAction(presentation?.offerSearch === true ? search : undefined);
    if (result.warningMessage !== undefined) ports.onError(result.warningMessage);
    this.touch();
    ports.onChanged();
  }

  async runPreImportChecks(ports: SourceImportFlowPorts, busy: boolean, accepted: boolean): Promise<void> {
    const orchestrator = ports.host();
    if (!this.active || orchestrator === undefined || busy || !accepted) return;
    const identity = ports.identity();
    const options: SourceV9CheckOptions = { mode: 'search', levels: ['L1', 'L2'], keyword: '' };
    this.touch();
    try {
      await this.preview.check(
        (): boolean => this.active && ports.identity() === identity && ports.isCurrent() && ports.host() === orchestrator,
        async (row: SourceImportCandidate, active: () => boolean,
          stage: (value: string) => void): Promise<SourceCheckOutcome | undefined> => {
          this.touch();
          const outcome = await orchestrator.check(identity, row.sourceId, options, active, (value: string): void => {
            stage(value);
            this.touch();
          }, row.bookSource);
          this.touch();
          return outcome;
        });
    } finally {
      this.touch();
    }
  }
}
