import type {
  ReaderPageTurnStyle,
  ReaderScreenDirection,
  ReaderScreenTimeout,
} from '../../../common/reading/ReaderSettingsState';
import type { ReaderTtsState, ReaderTtsTimerMode } from '../application/ReaderTtsState';
import {
  READER_AUTO_PAGE_FULL_MAX_MINUTES,
  READER_AUTO_PAGE_FULL_MAX_SECONDS,
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_MINUTES,
  READER_AUTO_PAGE_FULL_MIN_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
  type ReaderAutoPageStatus,
} from './ReaderAutoPageState';

/** Format TTS playback status for the quick island strip. */
export function readerControlTtsStatusLabel(state: ReaderTtsState): string {
  const status = state.status;
  return status === 'playing' ? '朗读中' : status === 'paused' ? '已暂停' : status === 'interrupted' ? '已中断' :
    status === 'probing' ? '正在检查朗读可用性' : status === 'preparing' || status === 'resuming' ? '准备中' :
    status === 'completed' ? '已完成' : status === 'stopping' ? '停止中' : status === 'error' || status === 'failed' ? '播放失败' :
    status === 'unavailable' ? '当前引擎不可用' : '未开始';
}

function twoDigits(value: number): string {
  const normalized = Math.max(0, Math.trunc(value));
  return normalized < 10 ? `0${normalized}` : `${normalized}`;
}

/** Format TTS timer caption for the timer section header. */
export function readerControlTtsTimerCaption(mode: ReaderTtsTimerMode, minutes: number, seconds: number): string {
  if (mode === 'chapterEnd') return '本章结束';
  if (mode === 'off' || (minutes === 0 && seconds === 0)) return '不开启';
  return seconds === 0 ? `${minutes} 分钟` : `${twoDigits(minutes)}:${twoDigits(seconds)}`;
}

import {
  normalizeTtsRatePreview,
  parseReaderReplaceDraftInt,
  shouldClearTtsRatePreview,
  type ReaderReplaceDraftIntParseResult,
} from './ReaderControlState';

export {
  normalizeTtsRatePreview,
  parseReaderReplaceDraftInt,
  shouldClearTtsRatePreview,
  type ReaderReplaceDraftIntParseResult,
};

export function readerControlAutoPageStripProgress(speedSeconds: number): number {
  const span = Math.max(1, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS - READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS);
  return Math.min(100, Math.max(0, Math.round(((speedSeconds - READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) / span) * 100)));
}

export function readerControlAutoPageStripStatus(status: ReaderAutoPageStatus, speedSeconds: number): string {
  if (status === 'running') return `自动翻页中 · ${speedSeconds}s`;
  if (status === 'paused') return `已暂停 · ${speedSeconds}s`;
  return `${speedSeconds}秒/页 · 待机`;
}

export function readerControlAutoPageTimerShortLabel(minutes: number, seconds: number, summaryText: string): string {
  if (minutes === 0 && seconds === 0) return '定时：不限';
  if (seconds === 0) return `定时：${minutes}分`;
  return `定时：${summaryText}`;
}

export function readerControlAutoPagePageTurnStyleName(style: ReaderPageTurnStyle): string {
  if (style === 'slide') return '平移翻页';
  if (style === 'simulation') return '拟真翻页';
  if (style === 'scroll') return '上下滚动';
  if (style === 'none') return '无动画';
  return '覆盖翻页';
}

export function readerControlAutoPageTimerValue(raw: number, minutes: boolean): number {
  const minimum = minutes ? READER_AUTO_PAGE_FULL_MIN_MINUTES : READER_AUTO_PAGE_FULL_MIN_SECONDS;
  const maximum = minutes ? READER_AUTO_PAGE_FULL_MAX_MINUTES : READER_AUTO_PAGE_FULL_MAX_SECONDS;
  if (!Number.isFinite(raw)) {
    return minimum;
  }
  return Math.max(minimum, Math.min(maximum, Math.trunc(raw)));
}

export function readerControlAutoPageAdjacentTimerValue(raw: number, minutes: boolean, delta: number): number {
  return readerControlAutoPageTimerValue(raw, minutes) + delta;
}

export function readerControlAutoPageHasAdjacentTimerValue(raw: number, minutes: boolean, delta: number): boolean {
  const next = readerControlAutoPageAdjacentTimerValue(raw, minutes, delta);
  const minimum = minutes ? READER_AUTO_PAGE_FULL_MIN_MINUTES : READER_AUTO_PAGE_FULL_MIN_SECONDS;
  const maximum = minutes ? READER_AUTO_PAGE_FULL_MAX_MINUTES : READER_AUTO_PAGE_FULL_MAX_SECONDS;
  return next >= minimum && next <= maximum;
}

export function readerControlSettingsOptionLabel(
  group: 'direction' | 'pageTurn' | 'timeout',
  value: ReaderScreenDirection | ReaderPageTurnStyle | ReaderScreenTimeout | string,
): string {
  if (group === 'direction') {
    if (value === 'portrait') return '竖屏';
    if (value === 'landscape') return '横屏';
    return '跟随系统';
  }
  if (group === 'pageTurn') {
    if (value === 'slide') return '平移';
    if (value === 'simulation') return '仿真';
    if (value === 'scroll') return '滚动';
    if (value === 'none') return '无动画';
    return '覆盖';
  }
  if (value === 'oneMinute') return '1 分钟';
  if (value === 'fiveMinutes') return '5 分钟';
  if (value === 'tenMinutes') return '10 分钟';
  if (value === 'alwaysOn') return '常亮';
  return '跟随系统';
}
