import type { UIContext } from '@ohos.arkui.UIContext';
import { TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE_SECONDARY } from '../../../ui/foundation/ReaderTypography';
import {
  READER_TTS_TIMER_DEFAULT_MINUTES,
  READER_TTS_TIMER_MAX_MINUTES,
  READER_TTS_TIMER_MAX_SECONDS,
  READER_TTS_TIMER_MIN,
  type ReaderTtsState,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import { readerTtsLanguageLabel, type ReaderTtsConfigField } from '../presentation/ReaderTtsConfigOptions';
import { readerControlTtsSessionLabel } from './ReaderControlTtsMinimum';
import type { ReaderControlTtsField, ReaderControlTtsToggle } from './ReaderControlTtsModifiers';
import type { ReaderControlActorFrame } from './ReaderControlActorGeometry';
import { readerControlActor, readerControlPaidResponses } from './ReaderControlActorGeometry';
import type { ReaderControlTransportKind, ReaderControlTtsFrame } from './ReaderControlPlaybackGeometry';

export interface TtsTimerUpdate {
  minutes: number;
  seconds: number;
  mode: ReaderTtsTimerMode;
}

export function ttsFieldLabel(kind: ReaderControlTtsField): string {
  if (kind === 'voice') return '音色选项';
  if (kind === 'engine') return '语音引擎';
  if (kind === 'language') return '朗读语言';
  return kind === 'session' ? '音频会话' : '不可用处理';
}

export function ttsFieldValueText(
  kind: ReaderControlTtsField,
  displayedEngine: string | undefined,
  displayedLanguage: string | undefined,
  displayedFailure: string | undefined,
  voiceLabel: string,
  systemEngineDisplay: string,
  httpSelected: boolean,
  language: string,
  allowMixing: boolean,
  failurePolicy: 'skip' | 'stop',
): string {
  if (kind === 'voice') return voiceLabel;
  if (kind === 'engine') return displayedEngine ?? systemEngineDisplay;
  if (kind === 'language') return displayedLanguage ?? (httpSelected ? '由在线服务提供' : readerTtsLanguageLabel(language));
  if (kind === 'session') return readerControlTtsSessionLabel(allowMixing);
  return displayedFailure ?? (failurePolicy === 'skip' ? '跳过不可用内容' : '停止并提示');
}

export function measureTtsFieldWidth(
  context: UIContext,
  kind: ReaderControlTtsField,
  valueText: string,
  configWidth: number,
): number {
  const style = TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE_SECONDARY;
  const width = context.px2vp(context.getMeasureUtils().measureText({
    textContent: valueText,
    fontSize: style.fontSizeFp,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
  }));
  const chrome = kind === 'voice' ? 61 : 18;
  const cap = Math.max(70, Math.min(170, configWidth * 0.56));
  return Math.min(cap, Math.ceil(Number.isFinite(width) ? width : 0) + chrome);
}

export function measureTtsFieldHeight(
  context: UIContext,
  kind: ReaderControlTtsField,
  valueText: string,
): number {
  const style = TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE_SECONDARY;
  const measured = context.getMeasureUtils().measureTextSize({
    textContent: valueText || '字',
    fontSize: style.fontSizeFp,
    fontFamily: style.fontFamily,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeightFp === undefined ? undefined : `${style.lineHeightFp}fp`,
  });
  const height = context.px2vp(Number(measured.height));
  return Math.max(kind === 'voice' ? 30 : 48, Math.ceil(Number.isFinite(height) ? height : 12) + 8);
}

export function ttsToggleLabel(kind: ReaderControlTtsToggle): string {
  if (kind === 'followHighlight') return '跟随高亮';
  if (kind === 'pauseOnInterruption') return '来电自动暂停';
  if (kind === 'allowMixing') return '允许与其他应用同时播放';
  return kind === 'backgroundPlayback' ? '后台继续朗读' : '朗读时屏幕常亮';
}

export function nextQuickTimerPreset(
  timerMode: ReaderTtsTimerMode,
  timerMinutes: number,
  timerSeconds: number,
): TtsTimerUpdate {
  const presets: Array<number | 'chapterEnd'> = [0, 15, 30, 60, 'chapterEnd'];
  const current = timerMode === 'chapterEnd' ? presets.length - 1 :
    (timerMode === 'off' || (timerSeconds === 0 && timerMinutes === 0) ? 0 :
      (timerSeconds === 0 ? presets.indexOf(timerMinutes) : -1));
  const next = presets[(current + 1) % presets.length];
  if (next === 'chapterEnd') return { minutes: 0, seconds: 0, mode: 'chapterEnd' };
  if (next === 0) return { minutes: 0, seconds: 0, mode: 'off' };
  return { minutes: next, seconds: 0, mode: 'duration' };
}

export function nextSteppedTimer(
  minutes: boolean,
  delta: number,
  timerMode: ReaderTtsTimerMode,
  timerMinutes: number,
  timerSeconds: number,
): TtsTimerUpdate {
  if (minutes) {
    const base = timerMode === 'duration' ? timerMinutes : 0;
    const nextMinutes = timerMode !== 'duration' ?
      (delta > 0 ? READER_TTS_TIMER_DEFAULT_MINUTES : READER_TTS_TIMER_MIN) :
      Math.max(delta < 0 ? READER_TTS_TIMER_MIN : 1, Math.min(READER_TTS_TIMER_MAX_MINUTES, base + delta));
    return { minutes: nextMinutes, seconds: timerMode === 'duration' ? timerSeconds : 0, mode: 'duration' };
  }
  const nextSeconds = Math.max(READER_TTS_TIMER_MIN, Math.min(READER_TTS_TIMER_MAX_SECONDS, timerSeconds + delta));
  return {
    minutes: timerMode === 'duration' ? timerMinutes : READER_TTS_TIMER_DEFAULT_MINUTES,
    seconds: nextSeconds,
    mode: 'duration',
  };
}

export function ttsTimerPresetLabel(minutes: number | 'chapterEnd'): string {
  return minutes === 'chapterEnd' ? '本章结束' : (minutes === 0 ? '不开启' : `${minutes} 分钟`);
}

export function ttsOnlineServiceDescription(
  displayedDescription: string | undefined,
  engineId: string,
  httpEngines: ReaderHttpTtsConfig[],
): string {
  if (displayedDescription !== undefined) return displayedDescription;
  return httpEngines.find((option: ReaderHttpTtsConfig): boolean => `http-tts:${option.id}` === engineId)?.name ?? '第三方语音服务';
}

export function ttsOnlineAccessibilityText(httpEngines: ReaderHttpTtsConfig[]): string {
  if (httpEngines.length === 0) return '在线 TTS，尚未配置第三方或自定义服务';
  return `在线 TTS，${httpEngines.length} 个已配置服务`;
}

export function ttsControlText(
  kind: 'previous' | 'toggle' | 'stop' | 'next',
  displayState: ReaderTtsState,
  activelySpeaking: boolean,
): string {
  if (kind === 'previous') return '上一句';
  if (kind === 'next') return '下一句';
  if (kind === 'stop') return '停止朗读';
  if (kind === 'toggle' && (displayState.status === 'error' || displayState.status === 'failed' || displayState.status === 'unavailable')) {
    return '重试朗读';
  }
  return activelySpeaking ? '暂停朗读' : '开始或继续朗读';
}

export function ttsHasActiveQueue(state: ReaderTtsState): boolean {
  return state.status === 'preparing' || state.status === 'playing' ||
    state.status === 'paused' || state.status === 'resuming' || state.status === 'interrupted';
}

export function ttsIsActivelySpeaking(displayState: ReaderTtsState): boolean {
  return displayState.status === 'preparing' || displayState.status === 'playing' || displayState.status === 'resuming';
}

export function ttsStripProgress(displayState: ReaderTtsState): number {
  const total = displayState.totalSlices;
  const index = displayState.sliceIndex ?? 0;
  if (total <= 1) return 0;
  return Math.min(100, Math.max(0, Math.round((index / (total - 1)) * 100)));
}

export function nextTtsIslandTimerPreset(
  timerMode: ReaderTtsTimerMode,
  timerMinutes: number,
  timerSeconds: number,
): number | 'chapterEnd' {
  const current: number | 'chapterEnd' | -1 = timerMode === 'chapterEnd' ? 'chapterEnd' :
    timerSeconds === 0 && (timerMinutes === 0 || timerMinutes === 15 || timerMinutes === 30) ? timerMinutes : -1;
  const presets: Array<number | 'chapterEnd'> = [0, 15, 30, 'chapterEnd'];
  const idx = current === -1 ? -1 : presets.indexOf(current);
  return idx >= 0 ? presets[(idx + 1) % presets.length] : 15;
}

export function ttsTimerPresetIsSelected(
  minutes: number | 'chapterEnd',
  mode: ReaderTtsTimerMode,
  timerMinutes: number,
  timerSeconds: number,
): boolean {
  if (minutes === 'chapterEnd') return mode === 'chapterEnd';
  if (mode === 'off') return minutes === 0;
  return mode === 'duration' && timerMinutes === minutes && timerSeconds === 0;
}

export function ttsTimerStepAvailable(
  minutes: boolean,
  delta: number,
  mode: ReaderTtsTimerMode,
  timerMinutes: number,
  timerSeconds: number,
): boolean {
  if (mode !== 'duration') return true;
  const value = minutes ? timerMinutes : timerSeconds;
  const maximum = minutes ? READER_TTS_TIMER_MAX_MINUTES : READER_TTS_TIMER_MAX_SECONDS;
  return delta < 0 ? value > READER_TTS_TIMER_MIN : value < maximum;
}

export function ttsTransportAsset(kind: ReaderControlTransportKind, activelySpeaking: boolean): string {
  if (kind === 'previous') return 'reader_tts_make_previous';
  if (kind === 'next') return 'reader_tts_make_next';
  if (kind === 'stop') return 'reader_tts_make_stop';
  return activelySpeaking ? 'reader_tts_make_pause' : 'reader_tts_make_play';
}

export function ttsTransportAvailable(
  kind: ReaderControlTransportKind,
  state: ReaderTtsState,
  serviceBusy: boolean,
  onlinePage: boolean,
  httpSelected: boolean,
  hasActiveQueue: boolean,
): boolean {
  if (serviceBusy || (onlinePage && !httpSelected)) return false;
  if (kind === 'toggle') return state.status !== 'stopping';
  if (!hasActiveQueue) return false;
  if (kind === 'stop') return true;
  const index = state.sliceIndex;
  if (index === undefined) return false;
  return kind === 'next' || index > 0;
}

export function ttsTransportActor(frame: ReaderControlTtsFrame, kind: ReaderControlTransportKind): ReaderControlActorFrame {
  if (kind === 'previous') return frame.previous;
  if (kind === 'toggle') return frame.toggle;
  if (kind === 'stop') return frame.stop;
  return frame.next;
}

export function ttsTransportPaint(
  kind: ReaderControlTransportKind,
  progress: number,
  target: ReaderControlActorFrame,
  stopLabelHeight: number | undefined,
  stopLabelWidth: number | undefined,
): ReaderControlActorFrame {
  const width = Math.min(target.width, kind === 'toggle' ? 36 + 22 * progress : kind === 'stop' ?
    Math.max(28 + 29 * progress, 10 + (18 + (stopLabelWidth ?? 24)) * progress) : 28 + 14 * progress);
  const height = Math.min(target.height, kind === 'toggle' ? 36 + 22 * progress : kind === 'stop' ?
    Math.max(28 - 7 * progress, ((stopLabelHeight ?? 14) + 7) * progress) : 28 + 14 * progress);
  return { x: (target.width - width) / 2, y: (target.height - height) / 2, width: width, height: height, opacity: 1 };
}

export function ttsTransportResponse(
  kind: ReaderControlTransportKind,
  progress: number,
  frame: ReaderControlTtsFrame,
  stopLabelHeight: number | undefined,
  stopLabelWidth: number | undefined,
): Rectangle {
  const paints = [frame.previous, frame.toggle, frame.stop, frame.next];
  const allocation = readerControlPaidResponses(paints, readerControlActor(0, 0, frame.playback.width, frame.playback.height));
  const index = kind === 'previous' ? 0 : kind === 'toggle' ? 1 : kind === 'stop' ? 2 : 3;
  const target = paints[index];
  const paint = ttsTransportPaint(kind, progress, target, stopLabelHeight, stopLabelWidth);
  const response = allocation[index].response;
  return { x: response.x - target.x - paint.x, y: response.y - target.y - paint.y,
    width: response.width, height: response.height };
}

export function ttsTransportGlyphSize(
  kind: ReaderControlTransportKind,
  progress: number,
  activelySpeaking: boolean,
): number {
  if (kind === 'toggle') return activelySpeaking ? 13 + 7 * progress : 14 + 8 * progress;
  return kind === 'stop' ? 10 : 17 + 9 * progress;
}

export function ttsConfigurationSelectedId(
  configField: ReaderTtsConfigField | 'manage' | '',
  engine: string,
  language: string,
  person: number,
  allowMixing: boolean,
  failurePolicy: 'skip' | 'stop',
): string {
  if (configField === 'engine' || configField === 'manage') return engine;
  if (configField === 'language') return language;
  if (configField === 'voice') return `voice:${language}:${person}`;
  if (configField === 'session') return allowMixing ? 'mix' : 'exclusive';
  return failurePolicy;
}

export function ttsConfigurationMessage(
  configField: ReaderTtsConfigField | 'manage' | '',
  onlinePage: boolean,
  voiceCount: number,
): string {
  if (configField !== 'voice' && configField !== 'language') return '';
  if (onlinePage) return '音色和语言由在线服务的配置决定，可在“管理在线 TTS”中编辑。';
  return voiceCount === 0 ? '当前没有可用的系统音色，请先在系统中安装或启用语音服务，也可以配置在线 TTS。' : '';
}
