import { FrameCallback } from '@kit.ArkUI';
import type { ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import {
  READER_AUTO_PAGE_FULL_MAX_MINUTES,
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_MINUTES,
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SECONDS,
  READER_AUTO_PAGE_FULL_MAX_SECONDS,
} from './ReaderAutoPageFullState';
import {
  readerControlActor,
  readerControlLerp,
  readerControlPaidResponses,
  type ReaderControlActorFrame,
} from './ReaderControlActorGeometry';
import type {
  ReaderControlAutoPageMinimumProfile,
  ReaderControlAutoPageTextMinimum,
} from './ReaderControlAutoPageMinimum';
import type { ReaderControlMotionClipRect } from './ReaderControlMotionPresentation';
import { sampleReaderControlAutoPage, type ReaderControlAutoPageFrame } from './ReaderControlPlaybackGeometry';

export class ReaderAutoPageProfileFrame extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(): void { this.action(); }
  onIdle(): void {}
}

export type ReaderAutoPageIslandTransport = 'previous' | 'next' | 'stop' | 'toggle';

export function readerControlAutoPageTextProfileMetric(profile: ReaderControlAutoPageTextMinimum, name: string): number {
  if (name === 'chapterLabelWidth') return profile.chapterLabelWidth;
  if (name === 'chapterLabelHeight') return profile.chapterLabelHeight;
  if (name === 'runningLabelWidth') return profile.runningLabelWidth;
  if (name === 'runningLabelHeight') return profile.runningLabelHeight;
  if (name === 'timerTitleHeight') return profile.timerTitleHeight;
  if (name === 'timerMetaWidth') return profile.timerMetaWidth;
  if (name === 'timerMetaHeight') return profile.timerMetaHeight;
  if (name === 'timerLabelWidth') return profile.timerLabelWidth;
  if (name === 'timerLabelHeight') return profile.timerLabelHeight;
  if (name === 'timerColonHeight') return profile.timerColonHeight;
  if (name === 'timerPickerX') return profile.timerPickerX;
  if (name === 'timerPickerY') return profile.timerPickerY;
  if (name === 'timerLabelY') return profile.timerLabelY;
  if (name === 'wheelWidth') return profile.wheelWidth;
  if (name === 'wheelRowHeight') return profile.wheelRowHeight;
  if (name === 'wheelUnitHeight') return profile.wheelUnitHeight;
  if (name === 'followLabelHeight') return profile.followLabelHeight;
  if (name === 'stepLabelWidth') return profile.stepLabelWidth;
  if (name === 'stepLabelHeight') return profile.stepLabelHeight;
  if (name === 'controlContentTop') return profile.controlContentTop;
  return profile.controlContentHeight;
}

export function readerControlAutoPageTextMetric(
  profile: ReaderControlAutoPageMinimumProfile | undefined,
  name: string,
  p: number,
  fallback: number,
): number {
  if (profile === undefined) return fallback;
  const quick = readerControlAutoPageTextProfileMetric(profile.quickText, name);
  return readerControlLerp(quick, readerControlAutoPageTextProfileMetric(profile.fullText, name), p);
}

export function readerControlAutoPageSharedPaintRect(
  profile: ReaderControlAutoPageMinimumProfile | undefined,
  availableWidth: number,
  kind: 'control' | 'speed',
  p: number,
): ReaderControlMotionClipRect {
  const f = sampleReaderControlAutoPage(p, availableWidth, profile);
  const controlTop = profile === undefined ? 32.3906 :
    readerControlLerp(profile.quickText.controlContentTop, profile.fullText.controlContentTop, p);
  const controlHeight = profile === undefined ? 62 :
    readerControlLerp(profile.quickText.controlContentHeight, profile.fullText.controlContentHeight, p);
  // Preserve control icons beginning 5vp above their group. The speed paint
  // envelope covers both the 32vp Quick and 64vp Full endpoint contents.
  return kind === 'control' ? { x: f.content.x + 4, y: f.content.y + controlTop - 5,
    width: f.content.width - 8, height: controlHeight + 5 } :
    { x: f.content.x + f.details.x + f.speed.x, y: f.content.y + f.details.y + f.speed.y,
      width: f.speed.width, height: Math.max(64, f.speed.height) };
}

export function readerControlAutoPageTransportResponse(
  frame: ReaderControlAutoPageFrame,
  sectionInnerWidth: number,
  controlContentHeight: number,
  kind: ReaderAutoPageIslandTransport,
): Rectangle {
  const paints: ReaderControlActorFrame[] = [frame.previous, frame.toggle, frame.stop, frame.next];
  const index = kind === 'previous' ? 0 : kind === 'toggle' ? 1 : kind === 'stop' ? 2 : 3;
  const paint = paints[index];
  const response = readerControlPaidResponses(paints,
    readerControlActor(0, 0, sectionInnerWidth, controlContentHeight))[index].response;
  return { x: response.x - paint.x, y: response.y - paint.y, width: response.width, height: response.height };
}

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

export function readerControlAutoPageStepAvailable(
  metric: 'speed' | 'minutes' | 'seconds',
  delta: number,
  effectiveSpeedSeconds: number,
  timerMinutes: number,
  timerSeconds: number,
): boolean {
  if (metric === 'speed') {
    return delta < 0 ? effectiveSpeedSeconds > READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS :
      effectiveSpeedSeconds < READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS;
  }
  const minutes = metric === 'minutes';
  return readerControlAutoPageHasAdjacentTimerValue(minutes ? timerMinutes : timerSeconds, minutes, delta);
}

export function readerControlAutoPageTimerWheelWidth(
  profile: ReaderControlAutoPageMinimumProfile | undefined,
  sectionInnerWidth: number,
  p: number,
): number {
  // Figma's 306vp card: label ends at99, picker starts115, right inset15;
  // the two wheels share the remaining space around the 24vp colon gap.
  // Preserve 76vp at the design width and update the actual child paint on
  // narrower hosts; keeping a fixed176vp group overflows the rounded card.
  if (profile !== undefined) return readerControlAutoPageTextMetric(profile, 'wheelWidth', p, 44);
  return Math.max(44, (sectionInnerWidth - (readerControlAutoPageTextMetric(profile, 'timerLabelWidth', p, 84) + 31) - 15 - 24) / 2);
}
