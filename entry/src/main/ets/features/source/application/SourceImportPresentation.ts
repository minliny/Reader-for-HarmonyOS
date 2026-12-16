import type {
  SourceGroupedImportOutcome,
  SourceGroupedImportRow,
  SourceImportCandidate,
} from '../../../common/SourceContracts';
import type { SourceImportPreview } from './SourceImportPreview';

export interface SourceGroupedImportDetailRow {
  readonly generation: number;
  readonly index: number;
  readonly sourceId: string;
  readonly title: string;
  readonly statusLabel: string;
  readonly failed: boolean;
}

/** Projects grouped import results from the single Core results array without double-counting failures. */
export function projectGroupedImportDetailRows(
  outcome: SourceGroupedImportOutcome | undefined,
  generation: number = 0,
): SourceGroupedImportDetailRow[] {
  if (outcome === undefined) return [];
  return outcome.results.map((row: SourceGroupedImportRow): SourceGroupedImportDetailRow => {
    const failed = row.status !== 'imported';
    const title = row.name && row.name.length > 0 ? row.name : (row.sourceId || `第 ${row.index + 1} 项`);
    const statusLabel = failed ? (row.error && row.error.length > 0 ? row.error : '失败') : '已导入';
    return {
      generation,
      index: row.index,
      sourceId: row.sourceId,
      title,
      statusLabel,
      failed,
    };
  });
}

export interface SourceImportCandidateRow {
  readonly generation: number;
  readonly index: number;
  readonly sourceId: string;
  readonly label: string;
  readonly accessibilityText: string;
  readonly supported: boolean;
  readonly included: boolean;
  readonly overwrite: boolean;
  readonly skipReason: string;
}

/** Single presentation projection for import candidate rows; keeps overwrite, selection and skip rules out of the pane. */
export function projectSourceImportCandidateRows(preview: SourceImportPreview): SourceImportCandidateRow[] {
  const included = new Set<number>(preview.includedRows);
  return preview.candidates.map((row: SourceImportCandidate): SourceImportCandidateRow => {
    const overwrite = row.supported && preview.willOverwrite(row.sourceId);
    const skipReason = row.supported ? '' : '不支持';
    const overwriteLabel = overwrite ? `${row.name} · 将覆盖已有书源` : row.name;
    return {
      generation: preview.generation,
      index: row.index,
      sourceId: row.sourceId,
      label: skipReason.length > 0 ? `${row.name} · ${skipReason}` : overwriteLabel,
      accessibilityText: overwriteLabel,
      supported: row.supported,
      included: included.has(row.index),
      overwrite,
      skipReason,
    };
  });
}

export function sourceImportCandidateRowKey(row: SourceImportCandidateRow): string {
  return `candidate:${row.index}:${row.sourceId}`;
}

export function sourceImportCandidateRowChanged(old: SourceImportCandidateRow, next: SourceImportCandidateRow): boolean {
  return old.generation !== next.generation || old.label !== next.label ||
    old.accessibilityText !== next.accessibilityText || old.included !== next.included ||
    old.supported !== next.supported || old.overwrite !== next.overwrite ||
    old.skipReason !== next.skipReason;
}

export interface SourceImportResultPresentation {
  readonly title: string;
  readonly failed: boolean;
  readonly retryable: boolean;
  readonly hasDetails: boolean;
  readonly expandDetails: boolean;
  readonly offerSearch: boolean;
  readonly icon: 'info' | 'check';
  readonly detailCount: number;
  readonly showDetails: boolean;
  readonly secondaryLabel: string;
  readonly secondaryIcon: 'refresh' | 'plus';
  readonly secondaryAction: 'reset' | 'retry';
}

/** Single presentation projection for the import result card, details toggle and retry/reset action. */
export function projectSourceImportResult(
  preview: SourceImportPreview,
  outcome: SourceGroupedImportOutcome | undefined,
  creating: boolean,
  expanded: boolean,
): SourceImportResultPresentation | undefined {
  const view = preview.resultView(outcome, creating);
  if (view === undefined || outcome === undefined) return undefined;
  return {
    title: view.title,
    failed: view.failed,
    retryable: view.retryable,
    hasDetails: view.hasDetails,
    expandDetails: view.expandDetails,
    offerSearch: view.offerSearch,
    icon: view.failed ? 'info' : 'check',
    detailCount: outcome.results.length,
    showDetails: view.hasDetails && expanded,
    secondaryLabel: view.retryable ? '重新预览失败项' : '继续导入',
    secondaryIcon: view.retryable ? 'refresh' : 'plus',
    secondaryAction: view.retryable ? 'retry' : 'reset',
  };
}

export function projectSourceImportDetailRows(
  preview: SourceImportPreview,
  outcome: SourceGroupedImportOutcome | undefined,
  creating: boolean,
  expanded: boolean,
  generation: number,
): SourceGroupedImportDetailRow[] {
  const presentation = projectSourceImportResult(preview, outcome, creating, expanded);
  if (presentation === undefined || !presentation.showDetails || outcome === undefined) return [];
  return projectGroupedImportDetailRows(outcome, generation);
}

export function sourceImportResultRowKey(row: SourceGroupedImportDetailRow): string {
  return `result:${row.index}:${row.sourceId}`;
}

export function sourceImportResultRowChanged(old: SourceGroupedImportDetailRow, next: SourceGroupedImportDetailRow): boolean {
  return old.generation !== next.generation || old.title !== next.title ||
    old.statusLabel !== next.statusLabel || old.failed !== next.failed;
}
