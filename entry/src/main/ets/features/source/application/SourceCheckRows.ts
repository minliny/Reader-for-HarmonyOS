import type { BookSource, SourceCheckOutcome } from '../../../common/SourceContracts';
import {
  classifySourceCheckOutcome,
  sourceCheckFailureCategoryLabel,
  sourceCheckStepDetail,
} from './SourceCheckSheetProjection';

export interface SourceCheckRow {
  id: string;
  kind: 'source' | 'report' | 'step' | 'log';
  text: string;
  status: string;
  detail: string;
}

// One flat list lets the viewport discard individual log lines even when a
// single report is very large. Repeated timestamps and traces stay distinct.
export function sourceCheckRows(sources: BookSource[], checkIds: string[], reports: SourceCheckOutcome[]): SourceCheckRow[] {
  const rows: SourceCheckRow[] = [];
  const selected = new Set(checkIds);
  for (const source of sources) {
    if (selected.has(source.sourceId)) {
      rows.push({ id: 'source:' + source.sourceId, kind: 'source', text: source.name, status: '', detail: '' });
    }
  }
  const occurrences = new Map<string, number>();
  for (const report of reports) {
    const trace = JSON.stringify([report.sourceId, report.traceId]);
    const occurrence = occurrences.get(trace) ?? 0;
    occurrences.set(trace, occurrence + 1);
    const root = `${trace}:${occurrence}`;
    const category = classifySourceCheckOutcome(report);
    const rowStatus = category === 'passed'
      ? 'pass'
      : category === 'notSupported'
        ? 'not_supported'
        : category === 'incomplete'
          ? 'cancelled'
          : 'fail';
    const rowDetail = category === 'passed'
      ? '通过'
      : category === 'notSupported' || category === 'incomplete'
        ? (report.failureReason ?? sourceCheckFailureCategoryLabel(category))
        : (report.failureReason ?? '失败');
    rows.push({ id: root, kind: 'report', text: report.sourceId, status: rowStatus, detail: rowDetail });
    let index = 0;
    for (const step of report.report?.steps ?? []) {
      rows.push({ id: `${root}:step:${index++}`, kind: 'step', text: step.level, status: step.status,
        detail: sourceCheckStepDetail(step) });
    }
    index = 0;
    for (const log of report.logs) {
      rows.push({ id: `${root}:log:${index++}`, kind: 'log', text: log.message, status: '', detail: '' });
    }
  }
  return rows;
}

export function sourceCheckChanged(a: SourceCheckRow, b: SourceCheckRow): boolean {
  return a.text !== b.text || a.status !== b.status || a.detail !== b.detail;
}
