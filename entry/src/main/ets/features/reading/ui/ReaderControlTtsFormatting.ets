import type { UIContext } from '@ohos.arkui.UIContext';
import {
  TYPE_READER_TTS_RETAINED_TTS_SELECT_VALUE_FIELD_VALUE_SECONDARY,
} from '../../../ui/foundation/ReaderTypography';
import {
  READER_TTS_TIMER_DEFAULT_MINUTES, READER_TTS_TIMER_MAX_MINUTES, READER_TTS_TIMER_MAX_SECONDS,
  READER_TTS_TIMER_MIN, type ReaderTtsState, type ReaderTtsTimerMode, READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP_SCALE,
} from '../application/ReaderTtsState';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import { readerTtsLanguageLabel, type ReaderTtsConfigField } from '../presentation/ReaderTtsConfigOptions';
import {
  readerControlTtsSessionLabel, type ReaderControlPlaybackProfileData,
  type ReaderControlPlaybackProfileReader, measureReaderTtsMinimum, type ReaderTtsMinimumFacts,
  type ReaderTtsMinimumProfile, type ReaderControlAutoPageMinimumProfile,
  type ReaderControlAutoPageTextMinimum,
} from './ReaderControlTtsMinimum';
import {
  type ReaderControlActorFrame, readerControlActor, readerControlPaidResponses, readerControlLerp,
} from './ReaderControlActorGeometry';
import {
  type ReaderControlTransportKind, type ReaderControlTtsFrame, readerControlPlaybackMeasuredSource,
  readerControlTtsTimerVisibleRects, sampleReaderControlTts, type ReaderControlPlaybackMeasuredRect,
  sampleReaderControlAutoPage, type ReaderControlAutoPageFrame,
} from './ReaderControlPlaybackGeometry';
import { FrameCallback } from '@kit.ArkUI';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import type { ReaderControlForm } from './ReaderControlSessionState';
import {
  advanceReaderControlMorphScroll, observeReaderControlMorphScroll, readerControlMorphScrollTranslation,
  sampleReaderControlMorphScrollPath, type ReaderControlMorphScrollPath,
  type ReaderControlMorphScrollState,
} from './ReaderControlMorphScroll';
import {
  readerControlExtentFits, type ReaderControlCandidateWidths, type ReaderControlModuleMeasurer,
  type ReaderControlModuleMinimum,
} from './ReaderLayoutGeometry';
import {
  readerControlMotionClipPath, readerControlMotionClipRects, readerControlMotionOutlineOpacity,
  type ReaderControlMotionClipRect,
} from './ReaderControlMotionGeometry';
import { READER_ISLAND_C1_STRIP_HEIGHT } from './ReaderIslandRefinedControls';
import type { ReaderPageTurnStyle } from '../../../common/reading/ReaderSettingsState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import {
  READER_AUTO_PAGE_FULL_MAX_MINUTES, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_MINUTES, READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SECONDS, READER_AUTO_PAGE_FULL_MAX_SECONDS,
} from './ReaderAutoPageFullState';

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

/** Keep the Quick-to-Full highlight tied to the shared panel progress. */
function readerTtsPlayGradientStart(progress: number, appScheme: string): string {
  const p = Math.max(0, Math.min(1, progress));
  const start = readerAppColor('TOK_TTS_PLAY_START', appScheme);
  const end = readerAppColor('TOK_TTS_TEAL', appScheme);
  return '#' + [3, 5, 7].map((offset: number): string => {
    const a = Number.parseInt(start.slice(offset, offset + 2), 16);
    const b = Number.parseInt(end.slice(offset, offset + 2), 16);
    return Math.round(a + (b - a) * p).toString(16).padStart(2, '0');
  }).join('');
}

export type ReaderControlTtsSection = 'playback' | 'timer' | 'speed';
export type ReaderControlTtsField = 'voice' | 'engine' | 'language' | 'session' | 'failure';
export type ReaderControlTtsToggle = 'followHighlight' | 'pauseOnInterruption' | 'allowMixing' |
  'backgroundPlayback' | 'keepScreenOn';

export interface ReaderTtsSectionHeader {
  title: string;
  meta: string;
}

export interface ReaderTtsConfigurationReturnFocus {
  identity: string;
  generation: number;
  origin: ReaderTtsConfigField | 'manage';
}

export interface ReaderTtsInlineConfigurationGeometry {
  host: ReaderRectVp | undefined;
  anchor: ReaderRectVp | undefined;
}

export class ReaderTtsConfigurationFocusFrame extends FrameCallback {
  private readonly applyFocus: () => void;
  constructor(applyFocus: () => void) { super(); this.applyFocus = applyFocus; }
  onFrame(): void { this.applyFocus(); }
  onIdle(): void {}
}

export function readerTtsPresetLabelColor(selected: boolean, scheme: string): ResourceColor {
  return readerAppColor(selected ? 'TOK_TTS_PAPER' : 'TOK_TTS_MUTED', scheme);
}

export function readerTtsShadow(radiusVp: number, offsetYVp: number, color: ResourceColor): ShadowOptions {
  const observedDensity = ReaderWindowCoordinator.metrics().densityPixels;
  const density = Number.isFinite(observedDensity) && observedDensity > 0 ? observedDensity : 1;
  return { radius: radiusVp * density, offsetY: offsetYVp * density, color };
}

/** The native preset frame and its decorative label keep separate recipes. */
export class ReaderTtsPresetModifier implements AttributeModifier<CommonAttribute> {
  private readonly selected: boolean;
  private readonly scheme: string;
  private readonly feedback: ReaderPressFeedback;

  constructor(selected: boolean, scheme: string, enabled: boolean) {
    this.selected = selected;
    this.scheme = scheme;
    this.feedback = new ReaderPressFeedback(readerAppColor(selected ? 'TOK_TTS_TEAL' : 'TOK_TTS_FIELD', scheme),
      scheme, 10, 10, enabled);
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    this.feedback.applyNormalAttribute(instance);
    instance.border({ width: this.selected ? 0 : 0.5, color: readerAppColor('TOK_TTS_LINE', this.scheme) })
      .shadow(readerTtsShadow(7, 2, this.selected ? readerAppColor('app.tts.actionShadow', this.scheme) : Color.Transparent));
  }

  applyPressedAttribute(instance: CommonAttribute): void { this.feedback.applyPressedAttribute(instance); }
  applyDisabledAttribute(instance: CommonAttribute): void { this.applyNormalAttribute(instance); }
}

export class ReaderTtsTransportModifier implements AttributeModifier<CommonAttribute> {
  private readonly kind: ReaderControlTransportKind;
  private readonly progress: number;
  private readonly scheme: string;
  private readonly radius: number;

  constructor(kind: ReaderControlTransportKind, progress: number, scheme: string, radius: number) {
    this.kind = kind;
    this.progress = progress;
    this.scheme = scheme;
    this.radius = radius;
  }

  applyNormalAttribute(instance: CommonAttribute): void { this.paint(instance, false); }
  applyPressedAttribute(instance: CommonAttribute): void { this.paint(instance, true); }
  applyDisabledAttribute(instance: CommonAttribute): void { this.paint(instance, false); }

  private paint(instance: CommonAttribute, pressed: boolean): void {
    if (this.kind === 'toggle') {
      const start = readerTtsPlayGradientStart(this.progress, this.scheme);
      const end = readerAppColor('TOK_TTS_PLAY_END', this.scheme);
      instance.borderRadius(this.radius).linearGradient({ angle: 155, colors: [
        [pressed ? new ReaderPressFeedback(start, this.scheme).pressedSurface() : start, 0],
        [pressed ? new ReaderPressFeedback(end, this.scheme).pressedSurface() : end, 1],
      ] }).border({ width: { top: 0.5 }, color: readerAppColor('app.tts.transportHighlight', this.scheme) })
        .shadow(readerTtsShadow(6 + 2 * this.progress, 4, readerAppColor('app.tts.transportShadow', this.scheme)));
      return;
    }
    const stop = this.kind === 'stop';
    new ReaderPressFeedback(stop ? readerAppColor('TOK_TTS_CLAY_SOFT', this.scheme) : Color.Transparent,
      this.scheme, this.radius, this.radius, true, pressed).applyNormalAttribute(instance);
    instance.border({ width: stop ? 0.5 : 0, color: readerAppColor('TOK_TTS_CLAY_LINE', this.scheme) });
  }
}

/** No modifier is applied before an actual selected natural-text receipt. */
export class ReaderTtsNaturalRangeFrame implements AttributeModifier<TextAttribute> {
  private readonly heightVp: number | undefined;
  private readonly widthVp: number | undefined;
  constructor(heightVp: number | undefined, widthVp: number | undefined) {
    this.heightVp = heightVp; this.widthVp = widthVp;
  }
  applyNormalAttribute(instance: TextAttribute): void {
    if (this.heightVp !== undefined) instance.height(this.heightVp);
    if (this.widthVp !== undefined) instance.width(this.widthVp);
  }
}

export interface ReaderTtsMorphScrollStep {
  scrollMotion: ReaderControlMorphScrollState;
  minimumQuickScrollOffset: number;
  minimumScrollPath: ReaderControlMorphScrollPath | undefined;
  targetOffset: number | undefined;
  shouldCallDidScroll: boolean;
}

export function stepTtsMorphScroll(
  offset: number | undefined,
  p: number,
  motionProgress: number,
  currentInputEnabled: boolean,
  quickMinimumScrollPresentation: boolean,
  scrollMotion: ReaderControlMorphScrollState,
  minimumQuickScrollOffset: number,
  minimumScrollPath: ReaderControlMorphScrollPath | undefined,
): ReaderTtsMorphScrollStep | undefined {
  if (offset === undefined || !Number.isFinite(offset)) return undefined;
  if (minimumScrollPath !== undefined) {
    const target = sampleReaderControlMorphScrollPath(minimumScrollPath, p);
    const nextMotion = observeReaderControlMorphScroll(scrollMotion, offset, false);
    const completed = currentInputEnabled && (p === 0 || p === 1);
    return {
      scrollMotion: nextMotion,
      minimumQuickScrollOffset: completed ? (p === 0 ? minimumScrollPath.quickOffset : 0) : minimumQuickScrollOffset,
      minimumScrollPath: completed ? undefined : minimumScrollPath,
      targetOffset: Math.abs(offset - target) > .1 ? target : undefined,
      shouldCallDidScroll: false,
    };
  }
  if (quickMinimumScrollPresentation) {
    return {
      scrollMotion: observeReaderControlMorphScroll(scrollMotion, offset, false),
      minimumQuickScrollOffset: offset,
      minimumScrollPath: undefined,
      targetOffset: undefined,
      shouldCallDidScroll: false,
    };
  }
  const update = advanceReaderControlMorphScroll(scrollMotion, motionProgress, currentInputEnabled, offset);
  return {
    scrollMotion: update.state,
    minimumQuickScrollOffset: minimumQuickScrollOffset,
    minimumScrollPath: undefined,
    targetOffset: update.targetOffset,
    shouldCallDidScroll: update.targetOffset !== undefined,
  };
}

export function computeTtsOutlineOpacity(
  kind: ReaderControlTtsSection,
  motionProgress: number,
  availableWidth: number,
  seekHeight: number,
  onlinePage: boolean,
  minimum: ReaderTtsMinimumProfile | undefined,
  fullViewportHeight: number,
  fullScrollOffset: number,
): number {
  const full = sampleReaderControlTts(1, availableWidth, 0, seekHeight, onlinePage, minimum);
  const actor = kind === 'playback' ? full.playback : kind === 'timer' ? full.timer : full.speed;
  return readerControlMotionOutlineOpacity(motionProgress, actor.y, actor.height, fullViewportHeight, fullScrollOffset);
}

export function computeTtsSharedClipPath(
  kind: ReaderControlTtsSection,
  p: number,
  availableWidth: number,
  seekHeight: number,
  onlinePage: boolean,
  minimum: ReaderTtsMinimumProfile | undefined,
  currentFrame: ReaderControlTtsFrame,
  fullViewportHeight: number,
  fullScrollOffset: number,
  density: number,
): string {
  const full = sampleReaderControlTts(1, availableWidth, 0, seekHeight, onlinePage, minimum);
  const quick = sampleReaderControlTts(0, availableWidth, 0, seekHeight, onlinePage, minimum);
  const a = kind === 'playback' ? full.playback : kind === 'timer' ? full.timer : full.speed;
  const b = kind === 'playback' ? currentFrame.playback : kind === 'timer' ? currentFrame.timer : currentFrame.speed;
  const c = kind === 'playback' ? quick.playback : kind === 'timer' ? quick.timer : quick.speed;
  const clips = readerControlMotionClipRects(p, a, b, c, fullViewportHeight, fullScrollOffset);
  if (kind !== 'timer') return readerControlMotionClipPath(clips, density);
  const speedClips = readerControlMotionClipRects(
    p, full.speed, currentFrame.speed, quick.speed, fullViewportHeight, fullScrollOffset,
  );
  return readerControlMotionClipPath(readerControlTtsTimerVisibleRects(clips, currentFrame, speedClips), density);
}

export function buildTtsActorMeasurementScope(
  minimumIdentity: string,
  readerWindowMetricsRevision: number,
  availableWidth: number,
  availableHeight: number,
  fullViewportHeight: number,
  form: ReaderControlForm,
  p: number,
  fixedIsland: boolean,
  playbackX: number | undefined,
  playbackY: number | undefined,
): string {
  return JSON.stringify([
    minimumIdentity, readerWindowMetricsRevision, availableWidth, availableHeight,
    fullViewportHeight, form, fixedIsland ? 0 : p, fixedIsland, playbackX, playbackY,
  ]);
}

export function isTtsMeasuredActorCurrent(
  minimum: ReaderTtsMinimumProfile | undefined,
  fixedIsland: boolean,
  form: ReaderControlForm,
  p: number,
  playbackWidth: number,
  playbackHeight: number,
  availableWidth: number,
  availableHeight: number,
  fullMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  quickMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  fullMeasurementScope: string,
  quickMeasurementScope: string,
  currentScope: string,
): boolean {
  if (minimum === undefined || (!fixedIsland && (form === 'quick' ? p !== 0 : p !== 1))) return false;
  const full = form === 'full';
  const rect = full ? fullMeasurement : quickMeasurement;
  const scope = full ? fullMeasurementScope : quickMeasurementScope;
  const width = full ? playbackWidth : availableWidth;
  const height = full ? playbackHeight : fixedIsland ? READER_ISLAND_C1_STRIP_HEIGHT : availableHeight;
  if (rect === undefined || scope !== currentScope || rect.width <= 0 || rect.height <= 0) return false;
  const sizeError = Math.max(Math.abs(rect.width - width), Math.abs(rect.height - height));
  return fixedIsland && !full ? sizeError <= 0.5 : sizeError < 0.1;
}

export function computeTtsMeasuredMorphRect(
  form: ReaderControlForm,
  fixedIsland: boolean,
  fullMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  quickMeasurement: ReaderControlPlaybackMeasuredRect | undefined,
  fullMeasurementScrollOffset: number,
  islandMeasurementScrollOffset: number,
  scrollerOffset: number | undefined,
): ReaderControlPlaybackMeasuredRect | undefined {
  let scrolled: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  if (form === 'full' && fullMeasurement !== undefined) {
    if (scrollerOffset === undefined || !Number.isFinite(scrollerOffset)) return undefined;
    scrolled = {
      left: fullMeasurement.left,
      top: fullMeasurement.top - (scrollerOffset - fullMeasurementScrollOffset),
      width: fullMeasurement.width,
      height: fullMeasurement.height,
    };
  }
  const islandOffset = fixedIsland ? (scrollerOffset ?? 0) - islandMeasurementScrollOffset : 0;
  const scrolledQuick: ReaderControlPlaybackMeasuredRect | undefined =
    quickMeasurement === undefined || islandOffset === 0 ? quickMeasurement : {
      left: quickMeasurement.left,
      top: quickMeasurement.top - islandOffset,
      width: quickMeasurement.width,
      height: quickMeasurement.height,
    };
  return readerControlPlaybackMeasuredSource(form, scrolledQuick, scrolled);
}

export function isTtsQuickMinimumScrollPresentation(
  p: number,
  profile: ReaderTtsMinimumProfile | undefined,
  availableHeight: number,
): boolean {
  return p === 0 && profile !== undefined && !readerControlExtentFits(profile.minimum.quick.heightVp, availableHeight);
}

export function sharedTtsScrollTranslation(
  minimumScrollPath: ReaderControlMorphScrollPath | undefined,
  nativeScrollOffset: number,
  p: number,
  quickMinimumScrollPresentation: boolean,
  scrollMotion: ReaderControlMorphScrollState,
  motionProgress: number,
): number {
  if (minimumScrollPath !== undefined) return nativeScrollOffset - sampleReaderControlMorphScrollPath(minimumScrollPath, p);
  if (quickMinimumScrollPresentation) return 0;
  return readerControlMorphScrollTranslation(scrollMotion, motionProgress);
}

export interface ReaderTtsMinimumMeasurerBundle {
  measurer: ReaderControlModuleMeasurer;
  profileReader: ReaderControlPlaybackProfileReader;
}

export interface ReaderTtsMeasurerTicketState {
  ticket: string;
}

export function createTtsMinimumMeasurerBundle(
  context: UIContext,
  facts: ReaderTtsMinimumFacts,
  minimumProfiles: Map<string, ReaderTtsMinimumProfile>,
  ticketState: ReaderTtsMeasurerTicketState,
  getMinimumKey: () => string,
  getMeasuredPlaybackErrorHeight: () => number,
  isCurrent: (measurer: ReaderControlModuleMeasurer) => boolean,
): ReaderTtsMinimumMeasurerBundle {
  const cache = new Map<string, ReaderTtsMinimumProfile>();
  const measurer: ReaderControlModuleMeasurer = (
    widths: ReaderControlCandidateWidths,
    key: string,
  ): ReaderControlModuleMinimum | undefined => {
    if (!isCurrent(measurer)) return undefined;
    let profile = cache.get(key);
    if (profile === undefined) {
      profile = measureReaderTtsMinimum(context, widths, facts);
      if (profile === undefined) return undefined;
      cache.set(key, profile);
    }
    const ticket = key.slice(0, key.lastIndexOf('|'));
    if (ticket !== ticketState.ticket) {
      const selected = minimumProfiles.get(getMinimumKey());
      minimumProfiles.clear();
      if (selected !== undefined) minimumProfiles.set(getMinimumKey(), selected);
      ticketState.ticket = ticket;
    }
    minimumProfiles.set(key, profile);
    return profile.minimum;
  };
  const profileReader: ReaderControlPlaybackProfileReader = (key: string): ReaderControlPlaybackProfileData | undefined => {
    if (!isCurrent(measurer)) return undefined;
    return { tts: cache.get(key), ttsFacts: facts, ttsPlaybackErrorHeight: getMeasuredPlaybackErrorHeight() };
  };
  return { measurer: measurer, profileReader: profileReader };
}

export interface ReaderTtsTimerUpdate {
  minutes: number;
  seconds: number;
  mode: ReaderTtsTimerMode;
}

export function computeTtsTimerPresetUpdate(minutes: number | 'chapterEnd'): ReaderTtsTimerUpdate {
  if (minutes === 'chapterEnd') return { minutes: 0, seconds: 0, mode: 'chapterEnd' };
  if (minutes === 0) return { minutes: 0, seconds: 0, mode: 'off' };
  return { minutes: minutes, seconds: 0, mode: 'duration' };
}

export function computeTtsPendingSettled(
  pendingRate: number,
  stateRate: number,
  displayedViewRate: number | undefined,
): boolean {
  return pendingRate >= READER_TTS_RATE_MIN &&
    Math.abs(stateRate - pendingRate) <= 0.001 &&
    Math.abs((displayedViewRate ?? stateRate) - pendingRate) <= 0.001;
}

export function roundTtsRate(value: number): number {
  return Math.round(value * READER_TTS_RATE_STEP_SCALE) / READER_TTS_RATE_STEP_SCALE;
}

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
