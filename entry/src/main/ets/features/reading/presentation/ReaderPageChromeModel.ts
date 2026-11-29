/**
 * Immutable page-owned metadata rendered together with one physical page.
 *
 * Text/content acquisition remains outside this module. The model only
 * formats already-known canonical reading facts for the visible page.
 */
export class ReaderPageChromeSnapshot {
  topStartText: string;
  topEndText: string;
  bottomStartText: string;
  bottomEndText: string;
  sessionVisible: boolean;
  sessionWidth: number;
  sessionHeight: number;
  batteryPercent: number;

  constructor(
    topStartText: string = '',
    topEndText: string = '',
    bottomStartText: string = '',
    bottomEndText: string = '',
    sessionVisible: boolean = false,
    sessionWidth: number = 0,
    sessionHeight: number = 0,
    batteryPercent: number = -1,
  ) {
    this.topStartText = topStartText;
    this.topEndText = topEndText;
    this.bottomStartText = bottomStartText;
    this.bottomEndText = bottomEndText;
    this.sessionVisible = sessionVisible && sessionWidth > 0 && sessionHeight > 0;
    this.sessionWidth = this.sessionVisible ? sessionWidth : 0;
    this.sessionHeight = this.sessionVisible ? sessionHeight : 0;
    this.batteryPercent = Number.isFinite(batteryPercent) && batteryPercent >= 0 ?
      Math.max(0, Math.min(100, Math.round(batteryPercent))) : -1;
  }
}

export class ReaderPageOrdinal {
  pageIndex: number;
  pageCount: number | undefined;

  constructor(pageIndex: number, pageCount?: number) {
    this.pageIndex = pageIndex;
    this.pageCount = pageCount;
  }
}

export function formatReaderPageProgress(percent: number): string {
  return `${Math.round(clampPercent(percent))}%`;
}

export function formatReaderPageBottomProgress(
  ordinal: ReaderPageOrdinal | undefined,
  progressText: string,
): string {
  if (ordinal === undefined || !Number.isSafeInteger(ordinal.pageIndex) || ordinal.pageIndex < 0) {
    return progressText;
  }
  const current = ordinal.pageIndex + 1;
  const pagePart = ordinal.pageCount !== undefined && Number.isSafeInteger(ordinal.pageCount) &&
    ordinal.pageCount >= current ? `${current}/${ordinal.pageCount}` : `${current}`;
  if (progressText.length > 0 && progressText !== '—') {
    return `${pagePart} · ${progressText}`;
  }
  return pagePart;
}

export function formatReaderPageOrdinal(ordinal: ReaderPageOrdinal | undefined): string {
  if (ordinal === undefined || !Number.isSafeInteger(ordinal.pageIndex) || ordinal.pageIndex < 0) {
    return '';
  }
  const current = ordinal.pageIndex + 1;
  if (ordinal.pageCount !== undefined && Number.isSafeInteger(ordinal.pageCount) &&
    ordinal.pageCount >= current) {
    return `第 ${current} / ${ordinal.pageCount} 页`;
  }
  return `第 ${current} 页`;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}
