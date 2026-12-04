import type {
  BookSource, SourceCheckOutcome, SourceCheckReport, SourceCheckReportStep,
} from '../../../common/SourceContracts';
import type { SourceV9Depth, SourceV9Mode } from '../application/SourceV9TransferState';

export interface SourceV9CheckChoice {
  readonly value: string;
  readonly title: string;
}

export type SourceV9CheckFilter = 'all' | 'fail' | 'pass';

export interface SourceV9CheckRowEntry {
  readonly row: SourceV9CheckRow;
  readonly active: boolean;
  readonly done: boolean;
  readonly expanded: boolean;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly key: string;
}

export const SOURCE_V9_CHECK_STAGES: SourceV9CheckChoice[] = [
  { value: 'L1', title: '规则校验' },
  { value: 'L2', title: '搜索 / 发现' },
  { value: 'L3', title: '书籍详情' },
  { value: 'L4', title: '目录' },
  { value: 'L5', title: '正文' },
];

export const SOURCE_V9_CHECK_KEYWORD_OPTIONS: string[] = ['默认', '我的', '斗破', '海贼'];

export const SOURCE_V9_CHECK_DISPLAY_LEVELS: Record<SourceV9Depth, string[]> = {
  'L2': ['L2'],
  'L4': ['L2', 'L3', 'L4'],
  'L5': ['L2', 'L3', 'L4', 'L5'],
};

export function formatSourceCheckDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function sourceCheckStepTitle(level: string, mode: SourceV9Mode): string {
  if (level === 'L1') return '规则校验';
  if (level === 'L2') return mode === 'explore' ? '发现' : '搜书';
  if (level === 'L3') return '详情';
  if (level === 'L4') return '目录';
  return '正文';
}

export function sourceCheckRowTotalDurationMs(row: SourceV9CheckRow): number {
  const steps = row.outcome?.report?.steps;
  if (steps === undefined || steps.length === 0) return row.outcome?.durationMs ?? 0;
  let total = 0;
  for (const step of steps) {
    if (step.executed) total += step.durationMs;
  }
  return total > 0 ? total : (row.outcome?.durationMs ?? 0);
}

export function sourceCheckRowDisplaySteps(
  row: SourceV9CheckRow,
  depth: SourceV9Depth,
): SourceCheckReportStep[] {
  const steps = row.outcome?.report?.steps ?? [];
  const targetLevels = new Set(SOURCE_V9_CHECK_DISPLAY_LEVELS[depth]);
  if (steps.some((step: SourceCheckReportStep): boolean => step.level === 'L1' && step.status === 'fail')) {
    targetLevels.add('L1');
  }
  return steps.filter((step: SourceCheckReportStep): boolean => step.executed && targetLevels.has(step.level));
}

export function sourceCheckDisplaySteps(
  depth: SourceV9Depth,
  mode: SourceV9Mode,
  report: SourceCheckReport | undefined,
): SourceV9CheckChoice[] {
  const levels = SOURCE_V9_CHECK_DISPLAY_LEVELS[depth].slice();
  if (report?.steps.some((step: SourceCheckReportStep): boolean => step.level === 'L1' && step.status === 'fail')) {
    levels.unshift('L1');
  }
  return levels.map((level: string): SourceV9CheckChoice => ({
    value: level,
    title: sourceCheckStepTitle(level, mode),
  }));
}

export function isSourceCheckRowDone(row: SourceV9CheckRow): boolean {
  return row.outcome !== undefined || (row.error !== undefined && row.error.length > 0);
}

export function isSourceCheckRowPassed(row: SourceV9CheckRow): boolean {
  return row.outcome?.available === true;
}

export function buildSourceCheckEntries(
  rows: SourceV9CheckRow[],
  filter: SourceV9CheckFilter,
  expandedId: string,
  recheckingId: string,
  activeIds: string[],
  busy: boolean,
  depth: SourceV9Depth = 'L4',
  mode: SourceV9Mode = 'search',
): SourceV9CheckRowEntry[] {
  const visible: SourceV9CheckRow[] = [];
  for (const row of rows) {
    const id = row.source.sourceId;
    const active = recheckingId === id || activeIds.includes(id);
    const done = !active && isSourceCheckRowDone(row);
    const passed = isSourceCheckRowPassed(row);
    if (filter === 'all' || active || (done && (filter === 'pass') === passed)) visible.push(row);
  }
  return visible.map((row: SourceV9CheckRow, index: number): SourceV9CheckRowEntry => {
    const id = row.source.sourceId;
    const active = recheckingId === id || activeIds.includes(id);
    const done = !active && isSourceCheckRowDone(row);
    const expanded = done && expandedId === id;
    const isFirst = index === 0;
    const isLast = index === visible.length - 1;
    const key = JSON.stringify([
      id, row.source.enabled, row.source.name, row.source.baseUrl, active, done,
      row.outcome?.available ?? null, row.outcome?.traceId ?? '',
      row.outcome?.report?.traceId ?? '', row.error ?? '', expanded, busy, depth, mode, isFirst, isLast,
    ]);
    return { row, active, done, expanded, isFirst, isLast, key };
  });
}

export function mergeUpdatedCheckRows(
  rows: SourceV9CheckRow[],
  sources: BookSource[],
): SourceV9CheckRow[] {
  const byId = new Map<string, BookSource>();
  for (const source of sources) byId.set(source.sourceId, source);
  const updated: SourceV9CheckRow[] = [];
  for (const row of rows) {
    const latest = byId.get(row.source.sourceId);
    if (latest !== undefined) {
      updated.push({ source: latest, outcome: row.outcome, error: row.error });
      byId.delete(row.source.sourceId);
    }
  }
  byId.forEach((source: BookSource): void => { updated.push({ source }); });
  return updated;
}

export function sourceCheckOutcomeRow(
  source: BookSource,
  outcome: SourceCheckOutcome | undefined,
): SourceV9CheckRow {
  return outcome === undefined ? { source, error: '书源已变化或检测暂不可用' } : { source, outcome };
}

export interface SourceV9CheckRow {
  source: BookSource;
  outcome?: SourceCheckOutcome;
  error?: string;
}

export function recordSourceV9Check(rows: SourceV9CheckRow[], result: SourceV9CheckRow): SourceV9CheckRow[] {
  const existing = rows.findIndex((row: SourceV9CheckRow): boolean => row.source.sourceId === result.source.sourceId);
  if (existing < 0) return rows.concat([result]);
  // A cancelled or inadmissible retest must not replace completed evidence.
  if (rows[existing].outcome !== undefined && result.outcome === undefined) return rows;
  const next = rows.slice();
  next[existing] = result;
  return next;
}

/** Batch checks are network bound; a small worker pool keeps dead hosts from serialising the batch. */
export const SOURCE_V9_BATCH_CHECK_CONCURRENCY = 8;

export async function runSourceV9Checks(sources: BookSource[], current: () => boolean,
  check: (source: BookSource) => Promise<SourceV9CheckRow>,
  publish: (result: SourceV9CheckRow) => void, concurrency: number = 1): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < sources.length) {
      if (!current()) return;
      const source = sources[next];
      next += 1;
      const result = await check(source);
      if (!current()) return;
      publish(result);
    }
  };
  const limit = Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : 1;
  const width = Math.min(limit, sources.length);
  const workers: Promise<void>[] = [];
  for (let index = 0; index < width; index += 1) workers.push(worker());
  await Promise.all(workers);
}
