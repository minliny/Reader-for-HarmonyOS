import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerAnimatePress, ReaderDelayedRowPress, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import inputMethod from '@ohos.inputMethod';
import hilog from '@ohos.hilog';
import { LengthMetrics } from '@kit.ArkUI';
import { readerOnlineTtsProfile, type ReaderTtsAudioFormat } from '@reader/foundation-contracts';
import type { ReaderHttpTtsConfig } from '../../../common/tts/ReaderHttpTtsTypes';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import { readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerScaledBarHeight, readerReadableFontScale } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderSymbolStepButton } from '../../../ui/controls/ReaderSymbolStepButton';
import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderRecoveryNotice } from '../../../ui/feedback/ReaderRecoveryNotice';
import { ReaderTransientToast } from '../../../ui/feedback/ReaderTransientToast';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { consumeReaderControlKeyboardBack } from '../../../ui/foundation/ReaderKeyboardBack';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderTtsConfigurationDraft } from '../application/ReaderTtsConfigurationHost';
import {
  READER_TTS_RATE_MAX,
  READER_TTS_RATE_MIN,
  READER_TTS_RATE_STEP,
  READER_TTS_TIMER_DEFAULT_MINUTES,
  READER_TTS_TIMER_MAX_MINUTES,
  READER_TTS_TIMER_MAX_SECONDS,
  createReaderTtsState,
  type ReaderTtsSessionStatus,
  type ReaderTtsState,
  type ReaderTtsTimerMode,
} from '../application/ReaderTtsState';
import {
  readerControlPlaybackSourceKind,
  resolveReaderPanelControlMetrics,
  type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlLayout';
import {
  admitTtsDeleteConfirm,
  cancelTtsDeleteConfirmation,
  normalizeTtsRatePreview,
  readerTtsControlAccessibilityDescription,
  readerTtsControlEnabledOpacity,
  readerTtsTimerControlAccessibilityText,
  readerTtsVoiceAuditionAccessibilityText,
  requestTtsDeleteConfirmation,
  shouldClearTtsRatePreview,
  syncTtsDeleteCandidate,
  validateTtsHttpEngineDraft,
  type ReaderControlForm,
  type ReaderControlIntent,
  type ReaderControlIntentHandler,
  type ReaderControlSpeechSnapshot,
} from '../presentation/ReaderControlState';
import {
  READER_ISLAND_C1_STRIP_HEIGHT,
  READER_ISLAND_REFINED_ROW_HEIGHT,
  ReaderIslandC1PlaybackStrip,
  ReaderIslandTealSliderRow,
  ReaderIslandTimerMoreRow,
} from './ReaderIslandRefinedControls';
import {
  READER_ISLAND_ROW_DIVIDER_HEIGHT,
  ReaderControlQuickModuleFrame,
  readerIslandRowSpacing,
} from './ReaderControlQuickModuleFrame';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import {
  resolveReaderTtsConfigCardLayout,
  type ReaderTtsConfigCardLayout,
  type ReaderTtsConfigCardPhase,
} from '../presentation/ReaderTtsCardLayout';

type ReaderTtsPanelField = '' | 'voice' | 'engine' | 'language' | 'session' | 'failure' | 'manage';

interface ReaderTtsDialogSize {
  width: number;
  height: number;
}

interface ReaderTtsDialogWidth {
  width: number;
}

interface ReaderTtsCardHeader {
  readonly title: string;
  readonly height: number;
}

interface ReaderTtsCardStatusSlots {
  readonly recoveryHeight: number;
  readonly messageHeight: number;
}

interface ReaderTtsPresetChipProps {
  readonly label: string;
  readonly selected: boolean;
  readonly pressKey: string;
  readonly accessibilityLabel: string;
  readonly minHeight: number;
  readonly basis?: number;
  readonly onSelect: () => void;
}

/** Format TTS playback status for the quick island strip. */
function readerControlTtsStatusLabel(state: ReaderTtsState): string {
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

/** Remaining whole seconds until a wall-clock sleep timer expires. */
export function readerControlTtsRemainingSeconds(
  timerDeadlineMs: number | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (timerDeadlineMs === undefined || !Number.isFinite(timerDeadlineMs)) return undefined;
  return Math.max(0, Math.ceil((timerDeadlineMs - nowMs) / 1000));
}

/** Format TTS timer caption using paused remainder or live countdown when armed. */
export function readerControlTtsTimerDisplay(
  mode: ReaderTtsTimerMode,
  minutes: number,
  seconds: number,
  timerDeadlineMs: number | undefined,
  status: ReaderTtsSessionStatus,
  nowMs: number = Date.now(),
  timerPaused?: boolean,
  timerRemainingMs?: number,
): string {
  if (mode === 'chapterEnd') return '本章结束';
  if (mode === 'off' || (minutes === 0 && seconds === 0)) return '不开启';
  if (timerPaused === true && timerRemainingMs !== undefined && Number.isFinite(timerRemainingMs)) {
    const remaining = Math.max(0, Math.ceil(timerRemainingMs / 1000));
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    return `剩余 ${twoDigits(mins)}:${twoDigits(secs)} · 已暂停`;
  }
  const remaining = readerControlTtsRemainingSeconds(timerDeadlineMs, nowMs);
  if (remaining !== undefined) {
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    const countdown = `${twoDigits(mins)}:${twoDigits(secs)}`;
    return status === 'paused' || status === 'interrupted' ? `剩余 ${countdown} · 已暂停` : `剩余 ${countdown}`;
  }
  return seconds === 0 ? `${minutes} 分钟` : `${twoDigits(minutes)}:${twoDigits(seconds)}`;
}

/** Semantic note matching ReaderTtsSessionCoordinator's pause/resume sleep timer behavior. */
export function readerControlTtsTimerSemanticNote(
  mode: ReaderTtsTimerMode,
  timerDeadlineMs: number | undefined,
  status: ReaderTtsSessionStatus,
  timerPaused?: boolean,
  timerRemainingMs?: number,
): string {
  if (mode !== 'duration') return '';
  if ((timerPaused === true && timerRemainingMs !== undefined && Number.isFinite(timerRemainingMs)) ||
    (timerDeadlineMs !== undefined && (status === 'paused' || status === 'interrupted'))) {
    return '当前已暂停或中断，睡眠定时已同步暂停，恢复朗读后继续倒计时';
  }
  if (timerDeadlineMs === undefined) return '';
  return '暂停或来电时睡眠定时同步暂停，恢复朗读后继续倒计时';
}

function readerTtsVoiceId(voice: ReaderTtsVoiceOption): string {
  return `voice:${voice.language}:${voice.person}`;
}

function readerTtsLanguageLabel(language: string): string {
  const normalized = language.replace(/_/g, '-').toLowerCase();
  if (normalized === 'zh-cn') return '普通话';
  if (normalized === 'zh-hk') return '粤语';
  if (normalized === 'zh-tw') return '中文（台湾）';
  if (normalized === 'en-us') return '英语（美国）';
  if (normalized === 'en-gb') return '英语（英国）';
  return language;
}

const EMPTY_PANEL: ReaderControlSpeechSnapshot = {
  state: createReaderTtsState(),
  timerMode: 'duration',
  timerMinutes: READER_TTS_TIMER_DEFAULT_MINUTES,
  timerSeconds: 0,
  followHighlight: true,
  pauseOnInterruption: true,
  allowMixing: false,
  backgroundPlayback: true,
  keepScreenOn: false,
  failurePolicy: 'stop',
  engine: 'system',
  httpEngines: [],
  voiceOptions: [],
  language: 'zh-CN',
  person: 0,
  configurationRecovery: { message: '', visible: false, canRetry: false, generation: 0 },
  configurationLoading: false,
  configurationLoadFailed: false,
  configurationNotice: '',
};

let nextTtsPanelId = 0;
type TimerPreset = number | 'chapterEnd';
type PlaybackAction = 'previous' | 'toggle' | 'stop' | 'next';
type ToggleIntent =
  | 'ttsFollowHighlightChange'
  | 'ttsPauseOnInterruptionChange'
  | 'ttsBackgroundPlaybackChange'
  | 'ttsKeepScreenOnChange';

const READER_TTS_RATE_PRESETS: number[] = [0.8, 1.0, 1.25, 1.5, 2.0];

@Component
struct ReaderTtsToggleRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop value: boolean = false;
  @Prop inputIdentity: string = '';
  onToggle: (enabled: boolean) => void = (_enabled: boolean): void => {};

  build() {
    Row({ space: 8 }) {
      Text(this.label).fontSize(13.5).lineHeight('18fp')
        .fontColor(readerAppColor('TOK_READ_INK', this.scheme)).layoutWeight(1);
      ReaderToggle({
        value: this.value,
        accessibilityLabel: this.label,
        inputIdentity: this.inputIdentity,
        onToggle: this.onToggle,
      });
    }.width('100%').padding({ top: 4, bottom: 4 })
      .constraintSize({ minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).switchRowMinHeight });
  }
}

interface ReaderTtsConfigurationCardSize {
  readonly width: number;
  readonly height: number;
}

@Extend(Button)
function ttsRowMotion(enabled: boolean, pressed: boolean, reduceMotion: boolean) {
  .scale(readerPressScale(enabled && pressed, reduceMotion))
  .opacity(readerPressOpacity(enabled && pressed, reduceMotion, readerTtsControlEnabledOpacity(enabled)))
}

@Component
struct ReaderTtsFieldButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  aboutToDisappear(): void { this.rowPress.cancel(); }
  @Prop scheme: string = 'day';
  @Prop buttonId: string = '';
  @Prop label: string = '';
  @Prop summary: string = '';
  @Prop actionEnabled: boolean = true;
  onSelect: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
        Text(this.label).fontSize(13.5).lineHeight('18fp')
          .fontColor(readerAppColor('TOK_READ_INK', this.scheme)).flexGrow(1)
          .width(this.systemFontScale >= 1.6 ? '100%' : 76);
        Text(this.summary).fontSize(12).lineHeight('16fp').constraintSize({ maxWidth: '88%' })
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
          .padding({ left: 8, right: 8, top: 3, bottom: 3 })
          .borderRadius(8)
          .backgroundColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.scheme))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
        ReaderSymbolIcon({
          symbol: readerUiSymbol('chevronRight'), iconSize: 12,
          iconColor: readerAppColor('TOK_READ_MUTED', this.scheme),
        });
      }.width('100%').padding({ left: 12, right: 12, top: 6, bottom: 6 });
    }
      .id(this.buttonId).padding(0)
      .constraintSize({ minHeight: 44 })
      .width('100%')
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
      .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_ELEVATED', this.scheme),
        this.scheme, 12, 12, this.actionEnabled, this.pressedKey === 'field', false))
      .ttsRowMotion(this.actionEnabled, this.pressedKey === 'field', this.reduceMotion)
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'field', this.actionEnabled); })
      .accessibilityText(this.summary.length > 0 ? `${this.label}，当前 ${this.summary}` : this.label)
      .accessibilityDescription(readerTtsControlAccessibilityDescription(this.actionEnabled))
      .enabled(this.actionEnabled)
      .onClick(this.onSelect);
  }
}

@Component
struct ReaderTtsChoiceButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  aboutToDisappear(): void { this.rowPress.cancel(); }

  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop actionEnabled: boolean = true;
  onChoose: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(this.label)
        .fontSize(13.5).lineHeight('18fp')
        .fontWeight(this.selected ? FontWeight.Medium : FontWeight.Normal)
        .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
        .maxLines(this.systemFontScale >= 1.6 ? 3 : 1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .textAlign(this.systemFontScale >= 1.6 ? TextAlign.Center : TextAlign.Start);
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10, top: 6, bottom: 6 })
      .border({ width: this.selected ? 1.5 : TOK_BORDER_W,
        color: readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.scheme) })
      .borderRadius(12)
      .accessibilitySelected(this.selected).enabled(this.actionEnabled)
      .accessibilityDescription(readerTtsControlAccessibilityDescription(this.actionEnabled))
      .attributeModifier(new ReaderPressFeedback(readerAppColor(this.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_STRIP', this.scheme),
        this.scheme, 12, 12, this.actionEnabled, this.pressedKey === 'choice', false))
      .ttsRowMotion(this.actionEnabled, this.pressedKey === 'choice', this.reduceMotion)
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'choice', this.actionEnabled); })
      .onClick(this.onChoose);
  }
}

@Component
struct ReaderTtsVoiceRow {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  aboutToDisappear(): void { this.rowPress.cancel(); }
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop languageLabel: string = '';
  @Prop selected: boolean = false;
  @Prop previewing: boolean = false;
  @Prop actionEnabled: boolean = true;
  onChoose: () => void = (): void => {};
  onAudition: () => void = (): void => {};

  build() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(6) } }) {
      Button({ type: ButtonType.Normal, stateEffect: false }) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(4) } }) {
          Text(this.label).fontSize(13.5).lineHeight('18fp').flexGrow(1)
            .width(this.systemFontScale >= 1.6 ? '100%' : 72)
            .fontWeight(this.selected ? FontWeight.Medium : FontWeight.Normal)
            .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (this.languageLabel.length > 0) {
            Text(this.languageLabel).fontSize(11).lineHeight('14fp')
              .fontColor(readerAppColor('TOK_READ_MUTED', this.scheme))
              .padding({ left: 6, right: 6, top: 2, bottom: 2 }).borderRadius(6)
              .backgroundColor(readerAppColor('TOK_READ_PILL', this.scheme))
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
          if (this.selected) {
            Text('当前').fontSize(11).lineHeight('14fp').fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_PRIMARY', this.scheme))
              .padding({ left: 6, right: 6, top: 2, bottom: 2 }).borderRadius(6)
              .backgroundColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.scheme));
          }
        }.width('100%').padding({ left: 10, right: 10, top: 6, bottom: 6 });
      }
        .constraintSize({ minHeight: 44 }).flexGrow(1).width(this.systemFontScale >= 1.6 ? '100%' : 154)
        .padding(0)
        .border({ width: this.selected ? 1.5 : TOK_BORDER_W,
          color: readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.scheme) })
        .borderRadius(12)
        .attributeModifier(new ReaderPressFeedback(readerAppColor(this.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_STRIP', this.scheme),
          this.scheme, 12, 12, this.actionEnabled, this.pressedKey === 'voice', false))
        .ttsRowMotion(this.actionEnabled, this.pressedKey === 'voice', this.reduceMotion)
        .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'voice', this.actionEnabled); })
        .accessibilityText(this.languageLabel.length > 0 ? `${this.label}，${this.languageLabel}` : this.label)
        .accessibilityDescription(readerTtsControlAccessibilityDescription(this.actionEnabled))
        .accessibilitySelected(this.selected).enabled(this.actionEnabled)
        .onClick(this.onChoose);
      Button(this.previewing ? '停止试听' : '试听', { type: ButtonType.Normal, stateEffect: false })
        .constraintSize({ minHeight: 44 }).padding({ left: 12, right: 12, top: 6, bottom: 6 })
        .fontSize(12.5).fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor(this.previewing ? 'TOK_ON_PRIMARY' : 'TOK_READ_INK', this.scheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
        .borderRadius(12)
        .attributeModifier(new ReaderPressFeedback(readerAppColor(this.previewing ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP', this.scheme),
          this.scheme, 12, 12, this.actionEnabled, this.pressedKey === 'audition', false))
        .ttsRowMotion(this.actionEnabled, this.pressedKey === 'audition', this.reduceMotion)
        .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'audition', this.actionEnabled); })
        .accessibilityText(readerTtsVoiceAuditionAccessibilityText(this.label, this.previewing))
        .accessibilityDescription(readerTtsControlAccessibilityDescription(this.actionEnabled))
        .enabled(this.actionEnabled)
        .onClick(this.onAudition);
    }.width('100%');
  }
}

@Component
export struct ReaderControlTtsContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerWindowMetricsRevision') @Watch('updateActor') private metricsRevision: number = 0;
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @Prop fixedIsland: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('sourceChanged') sourceDetached: boolean = false;
  @Prop @Watch('sourceChanged') sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void = (_kind: ReaderSessionMorphSourceKind): void => {};
  @Prop contentHeight: number | undefined = undefined;
  @Prop moreSheetMode: boolean = false;
  @Prop chapterTitle: string = '';
  onOpenMore: () => void = (): void => {};
  @Prop @Watch('updateActor') motionProgress: number = 0;
  @Prop @Watch('onInteractionChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  editorInputCurrent?: () => boolean;
  @Prop @Watch('updateActor') form: ReaderControlForm = 'quick';
  @Prop @Watch('stateChanged') speech: ReaderControlSpeechSnapshot = EMPTY_PANEL;
  @Prop frozenState: ReaderTtsState | undefined = undefined;
  @Prop @Watch('onDismissTemporaryRevision') dismissTemporaryRevision: number = 0;
  onTemporaryLayerChange: (active: boolean) => void = (_active: boolean): void => {};
  dispatch: ReaderControlIntentHandler = (_intent: ReaderControlIntent): void => {};
  onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number, width: number, height: number) => void =
    (_kind: ReaderSessionMorphSourceKind, _left: number, _top: number, _width: number, _height: number): void => {};
  @State private pressTarget: ReaderPressTarget | undefined = undefined;
  @State private pressedKey: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressedKey = key; });
  });
  @State private field: ReaderTtsPanelField = '';
  private readonly engineRows = new ReaderArrayDataSource<ReaderHttpTtsConfig>();
  private readonly languageRows = new ReaderArrayDataSource<string>();
  private readonly voiceRows = new ReaderArrayDataSource<ReaderTtsVoiceOption>();
  @State private busy: boolean = false;
  @State private ratePreview: number = -1;
  @State private seekPreview: number = -1;
  @State private scrollStartRevision: number = 0;
  private readonly focusPrefix: string = 'reader-tts-config:' + String(++nextTtsPanelId);
  private mounted = false;
  private actor: ReaderControlPlaybackMeasuredRect | undefined;
  private actorScrollY: number = 0;
  private actorMetricsRevision: number = -1;
  private actorVisible = false;
  private mountedActorId: string = '';
  private retiredActorGeneration: number = 0;
  private rateIntent = 0;
  private pendingRate: number = -1;
  private draggingSeek: boolean = false;
  private readonly fullScroller: Scroller = new Scroller();
  private readonly quickScroller: Scroller = new Scroller();
  @State private message: string = '';
  @State private preview: string = '';
  @State private timerNowMs: number = Date.now();
  private timerTickHandle: number = -1;
  @StorageProp('readerWindowAvoidanceRevision') @Watch('onEditingWindowChanged') private avoidanceRevision: number = 0;
  @State private draftId: number = -1;
  @State private draftRevision: number = 0;
  @State private editingEngineName: string = '';
  @State private name: string = '';
  @State private url: string = '';
  @State private apiKey: string = '';
  @State private voice: string = '';
  @State private format: ReaderTtsAudioFormat = 'mp3';
  @State private clearKey: boolean = false;
  @State private deleteCandidate: ReaderHttpTtsConfig | undefined = undefined;
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly managerScroll: ReaderEditingScrollBinding =
    new ReaderEditingScrollBinding('reader-tts-manager-content');
  private readonly managerScroller: Scroller = new Scroller();
  private operation = 0;
  private previewIntent = 0;
  private awaitingServerNotice = false;
  private editorOrigin: ReaderTtsPanelField = '';
  private closeButtonMounts: number = 0;
  private closeButtonMountGen: number = 0;
  private pendingRestoreOrigin: ReaderTtsPanelField = '';

  aboutToAppear(): void {
    if (this.sourceOnly !== 'none') return;
    this.mounted = true;
    this.updateActor();
    this.syncTimerTicker();
  }

  aboutToDisappear(): void {
    this.clearTimerTicker();
    this.rowPress.cancel();
    this.pressedKey = '';
    this.pressTarget = undefined;
    this.ratePreview = -1;
    this.pendingRate = -1;
    this.seekPreview = -1;
    this.draggingSeek = false;
    this.managerScroll.unmount();
    this.editingHost.unmount();
    if (!this.mounted) return;
    this.closeEditor();
    this.pendingRestoreOrigin = '';
    this.closeButtonMounts = 0;
    this.closeButtonMountGen++;
    this.mounted = false;
    this.retireMountedActorIfDetached();
    this.actor = undefined;
    this.actorVisible = false;
    this.mountedActorId = '';
    ++this.rateIntent;
  }

  private retireMountedActorIfDetached(): void {
    if (this.moreSheetMode || !this.sourceDetached || this.sourceTransferGeneration <= 0 ||
      this.mountedActorId.length === 0 || this.retiredActorGeneration === this.sourceTransferGeneration) return;
    const actorId = this.mountedActorId;
    this.retiredActorGeneration = this.sourceTransferGeneration;
    this.onMorphActorRetired(this.sourceTransferGeneration, actorId);
  }

  private onInteractionChanged(): void {
    this.updateActor();
    if (!this.interactionEnabled) {
      this.rowPress.cancel();
      this.pressedKey = '';
      this.pressTarget = undefined;
      ++this.rateIntent;
      this.ratePreview = -1;
      this.pendingRate = -1;
      this.seekPreview = -1;
      this.draggingSeek = false;
      if (this.field !== '') this.closeEditor();
    }
  }

  private onDismissTemporaryRevision(): void {
    if (this.busy) return;
    if (this.field === 'manage' && this.deleteCandidate !== undefined) {
      this.cancelDeleteConfirmation();
      return;
    }
    this.closeEditor();
  }

  private onEditingWindowChanged(): void {
    void this.avoidanceRevision;
    if (this.field === 'manage') this.editingHost.refresh();
  }

  private showFull(): boolean {
    return this.moreSheetMode || (this.sourceOnly === 'none' && !this.fixedIsland && this.form === 'full');
  }

  private canControl(): boolean {
    return this.mounted && !this.sourceDetached && this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private canEdit(): boolean {
    return this.mounted && this.field !== '' && !this.sourceDetached && (this.editorInputCurrent?.() ?? this.canControl());
  }

  private setEditor(field: ReaderTtsPanelField): void {
    if ((this.field === '' && !this.canControl()) || (this.field !== '' && !this.canEdit())) return;
    const alreadyMounted = this.closeButtonMounts > 0;
    if (this.field === '') {
      this.editorOrigin = field;
      this.onTemporaryLayerChange(true);
    }
    this.retireEditor();
    this.field = field;
    this.syncChoices();
    if (alreadyMounted) this.focusClose(this.closeButtonMountGen);
  }

  private closeEditor(): void {
    if (this.field === '') return;
    const origin = this.editorOrigin;
    this.managerScroll.unmount();
    this.editingHost.unmount();
    this.field = '';
    this.editorOrigin = '';
    this.retireEditor();
    this.onTemporaryLayerChange(false);
    this.pendingRestoreOrigin = origin;
  }

  private dismissEditor(): void {
    if (this.busy) return;
    this.closeEditor();
  }

  private restoreEditorFocus(): void {
    const origin = this.pendingRestoreOrigin;
    this.pendingRestoreOrigin = '';
    if (!this.mounted || this.field !== '' || origin === '') return;
    const context = this.getUIContext();
    const target = this.focusPrefix + ':' + origin;
    context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
      if (!this.mounted || this.field !== '' || !this.canControl()) return;
      try {
        const rect = context.getComponentUtils().getRectangleById(target);
        if (Number.isFinite(rect.size.width) && Number.isFinite(rect.size.height) &&
          rect.size.width > 0 && rect.size.height > 0) {
          context.getFocusController().requestFocus(target);
        }
      } catch (_) {
        /* Origin trigger may have torn down during sheet dismiss; focus transfer is best-effort. */
      }
    }));
  }

  private readBodyScrollY(): number {
    try {
      const scroller = this.showFull() ? this.fullScroller : this.quickScroller;
      return scroller.currentOffset()?.yOffset ?? 0;
    } catch (_error) {
      // Scroller may not yet be attached to a mounted Scroll container.
      return 0;
    }
  }

  private rememberActor(area: Area): void {
    const current: ReaderControlPlaybackMeasuredRect = {
      left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y),
      width: Number(area.width),
      height: Number(area.height),
    };
    if (current.width <= 0 || current.height <= 0) return;
    this.actor = current;
    this.actorScrollY = this.readBodyScrollY();
    this.actorMetricsRevision = this.metricsRevision;
    this.updateActor();
  }

  private sourceChanged(): void {
    if (this.sourceDetached) {
      this.actor = undefined;
      this.actorVisible = false;
    }
    this.updateActor();
  }

  private updateActor(): void {
    if (!this.mounted || this.moreSheetMode || this.sourceDetached || this.actor === undefined ||
      this.actorMetricsRevision !== this.metricsRevision) return;
    const rect = this.actor;
    const scroll = this.readBodyScrollY() - this.actorScrollY;
    const kind = readerControlPlaybackSourceKind('tts', this.form);
    this.mountedActorId = readerSessionMorphActorId(kind);
    this.onMorphActorMeasured(kind, rect.left, rect.top - scroll, rect.width, rect.height);
    if (this.actorVisible && this.sourceHandoffPending) this.onMorphActorVisible(kind);
  }

  private active(state: ReaderTtsState = this.speech.state): boolean {
    return state.status === 'playing' || state.status === 'preparing' || state.status === 'resuming' ||
      state.status === 'paused' || state.status === 'interrupted';
  }

  private transportAvailable(action: PlaybackAction): boolean {
    const state = this.visualState();
    if (action === 'toggle') return state.status !== 'probing' && state.status !== 'stopping';
    if (action === 'stop') return this.active(state);
    return this.active(state) && state.sliceIndex !== undefined &&
      (action === 'previous' ? state.sliceIndex >= 0 : state.totalSlices > 0);
  }

  private transport(action: PlaybackAction): void {
    if (!this.canControl() || !this.transportAvailable(action)) return;
    if (action === 'toggle') this.updateActor();
    this.dispatch({
      kind: action === 'toggle' ? 'ttsToggle' : action === 'stop' ? 'ttsStop' : action === 'previous' ? 'ttsPrevious' : 'ttsNext',
    });
  }

  private sliderCommit(mode: SliderChangeMode): boolean {
    return mode === SliderChangeMode.End || mode === SliderChangeMode.Click;
  }

  private rateSelected(preset: number): boolean {
    const rate = this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview;
    return Math.abs(rate - preset) < 0.025;
  }

  private changeRate(rate: number, mode: SliderChangeMode): void {
    if (!this.canControl()) return;
    const normalized = normalizeTtsRatePreview(rate);
    if (normalized < 0) return;
    if (!this.sliderCommit(mode)) {
      this.ratePreview = normalized;
      return;
    }
    const activeTarget = this.pendingRate >= 0 ? this.pendingRate : this.speech.state.rate;
    if (shouldClearTtsRatePreview(normalized, activeTarget)) {
      if (this.pendingRate < 0) this.ratePreview = -1;
      return;
    }
    this.ratePreview = normalized;
    this.pendingRate = normalized;
    const intent = ++this.rateIntent;
    this.dispatch({
      kind: 'ttsRateChange',
      rate: normalized,
      onDeclined: (): void => {
        if (intent === this.rateIntent) {
          this.ratePreview = -1;
          this.pendingRate = -1;
        }
      },
    });
  }

  private clearTimerTicker(): void {
    if (this.timerTickHandle >= 0) {
      clearInterval(this.timerTickHandle);
      this.timerTickHandle = -1;
    }
  }

  private syncTimerTicker(): void {
    const deadline = this.speech.state.timerDeadlineMs;
    const now = Date.now();
    this.timerNowMs = now;
    const activeTimer = this.mounted && this.sourceOnly === 'none' &&
      this.speech.timerMode === 'duration' && this.speech.state.timerPaused !== true &&
      deadline !== undefined && deadline > now;
    if (!activeTimer) {
      this.clearTimerTicker();
      return;
    }
    if (this.timerTickHandle >= 0) return;
    this.timerTickHandle = setInterval((): void => {
      const currentNow = Date.now();
      const currentDeadline = this.speech.state.timerDeadlineMs;
      if (!this.mounted || this.speech.timerMode !== 'duration' || currentDeadline === undefined) {
        this.clearTimerTicker();
        return;
      }
      this.timerNowMs = currentNow;
      if (currentDeadline <= currentNow) {
        this.clearTimerTicker();
      }
    }, 1000);
  }

  private stateChanged(): void {
    this.syncChoices();
    this.syncTimerTicker();
    if (shouldClearTtsRatePreview(this.pendingRate, this.speech.state.rate)) this.pendingRate = -1;
    if (shouldClearTtsRatePreview(this.ratePreview, this.speech.state.rate)) this.ratePreview = -1;
    if (!this.draggingSeek && (!this.active() || this.speech.state.totalSlices <= 1 || this.seekPreview >= 0)) {
      this.seekPreview = -1;
    }
    const notice = (this.speech.configurationNotice ?? '').trim();
    if (this.awaitingServerNotice && this.field === 'manage' && !this.busy && notice.length > 0) {
      this.message = notice;
      this.awaitingServerNotice = false;
    }
  }

  private timerPreset(preset: TimerPreset): void {
    if (!this.canControl()) return;
    this.dispatch({
      kind: 'ttsTimerChange',
      minutes: preset === 'chapterEnd' ? 0 : preset,
      seconds: 0,
      mode: preset === 'chapterEnd' ? 'chapterEnd' : preset === 0 ? 'off' : 'duration',
    });
  }

  private cycleQuickTimer(): void {
    const presets: TimerPreset[] = [0, 15, 30, 45, 60, 'chapterEnd'];
    let currentIndex = -1;
    if (this.speech.timerMode === 'off') currentIndex = 0;
    else if (this.speech.timerMode === 'chapterEnd') currentIndex = 5;
    else if (this.speech.timerMode === 'duration' && this.speech.timerSeconds === 0) {
      currentIndex = presets.indexOf(this.speech.timerMinutes);
    }
    this.timerPreset(currentIndex >= 0 ? presets[(currentIndex + 1) % presets.length] : 15);
  }

  private rowSpacing(): number {
    const hasError = this.speech.state.errorMessage !== undefined && this.speech.state.errorMessage.length > 0;
    return readerIslandRowSpacing(this.contentHeight ?? 0, READER_ISLAND_C1_STRIP_HEIGHT,
      READER_ISLAND_REFINED_ROW_HEIGHT, hasError);
  }

  private stepTimer(minutes: boolean, direction: number): void {
    if (!this.canControl()) return;
    const nextMinutes = Math.max(0, Math.min(READER_TTS_TIMER_MAX_MINUTES, this.speech.timerMinutes + (minutes ? direction * 5 : 0)));
    const nextSeconds = Math.max(0, Math.min(READER_TTS_TIMER_MAX_SECONDS, this.speech.timerSeconds + (minutes ? 0 : direction)));
    this.dispatch({
      kind: 'ttsTimerChange',
      minutes: nextMinutes,
      seconds: nextSeconds,
      mode: nextMinutes + nextSeconds === 0 ? 'off' : 'duration',
    });
  }

  private visualState(): ReaderTtsState {
    return this.sourceOnly === 'none' ? this.speech.state : this.frozenState ?? this.speech.state;
  }

  private engineSummary(): string {
    if (this.speech.engine === 'system' || !this.speech.engine.startsWith('http-tts:')) return '系统 TTS';
    const id = Number(this.speech.engine.slice('http-tts:'.length));
    const found = this.speech.httpEngines.find((item: ReaderHttpTtsConfig): boolean => item.id === id);
    return found !== undefined ? found.name : '在线 TTS';
  }

  private voiceSummary(): string {
    const found = this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean =>
      voice.language === this.speech.language && voice.person === this.speech.person);
    return found !== undefined ? found.label : this.speech.voiceOptions.length === 0 ? '无可用音色' : '默认音色';
  }

  @Builder
  private playback() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme,
      mode: 'tts',
      launchReplica: this.sourceOnly !== 'none',
      scrollable: true,
      scrollStartRevision: this.scrollStartRevision,
      chapterTitle: this.chapterTitle,
      statusLabel: readerControlTtsStatusLabel(this.visualState()),
      playing: this.visualState().status === 'playing',
      idle: !this.active(this.visualState()),
      progressPercent: 100 * ((this.visualState().sliceIndex ?? 0) / Math.max(1, this.visualState().totalSlices - 1)),
      reduceMotion: this.reduceMotion,
      actionEnabled: this.sourceOnly === 'none' && this.interactionEnabled,
      previousAvailable: this.transportAvailable('previous'),
      toggleAvailable: this.transportAvailable('toggle'),
      stopAvailable: this.transportAvailable('stop'),
      nextAvailable: this.transportAvailable('next'),
      previousId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-tts-transport-next' : '',
      previousAccessibleLabel: '上一段',
      stopAccessibleLabel: '停止',
      nextAccessibleLabel: '下一段',
      toggleAccessibleLabel: this.visualState().status === 'playing' ? '暂停' :
        this.visualState().status === 'preparing' ? '暂停朗读' : this.active(this.visualState()) ? '继续' : '播放',
      onPrevious: (): void => this.transport('previous'),
      onToggle: (): void => this.transport('toggle'),
      onStop: (): void => this.transport('stop'),
      onNext: (): void => this.transport('next'),
    });
  }

  private presetHeight(base: number): number {
    return readerScaledBarHeight(base, 18, this.systemFontScale, 4);
  }

  private effectiveSeekSlice(): number {
    const maxSlice = Math.max(0, this.speech.state.totalSlices - 1);
    const raw = this.seekPreview >= 0 ? this.seekPreview : (this.speech.state.sliceIndex ?? 0);
    return Math.max(0, Math.min(maxSlice, Math.round(raw)));
  }

  @Builder
  private presetChip($$: ReaderTtsPresetChipProps) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text($$.label)
        .fontSize(12.5).lineHeight('17fp')
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontWeight($$.selected ? FontWeight.Bold : FontWeight.Medium)
        .fontColor(readerAppColor($$.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
        .textAlign(TextAlign.Center)
        .maxLines(this.systemFontScale >= 1.3 ? 2 : 1)
        .textOverflow({ overflow: TextOverflow.Ellipsis });
    }
      .flexBasis($$.basis ?? 'auto')
      .flexGrow($$.basis !== undefined ? 1 : 0)
      .constraintSize({ minWidth: 44, minHeight: $$.minHeight })
      .padding({ left: 10, right: 10, top: 5, bottom: 5 })
      .border({ width: TOK_BORDER_W, color: readerAppColor($$.selected ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.appScheme) })
      .borderRadius(10)
      .attributeModifier(new ReaderPressFeedback(
        readerAppColor($$.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_ELEVATED', this.appScheme),
        this.appScheme, 10, 10, true, this.pressedKey === $$.pressKey, false))
      .ttsRowMotion(true, this.pressedKey === $$.pressKey, this.reduceMotion)
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, $$.pressKey, this.canControl()); })
      .responseRegion(readerActionTouchRegion('100%', $$.minHeight))
      .accessibilityText($$.accessibilityLabel)
      .accessibilitySelected($$.selected)
      .enabled(true)
      .hitTestBehavior(this.canControl() ? HitTestMode.Default : HitTestMode.None)
      .onClick((): void => { if (this.canControl()) $$.onSelect(); });
  }

  @Builder
  private seekAndRate() {
    Column({ space: 8 }) {
      if (this.showFull() && this.active() && this.speech.state.totalSlices > 1) {
        Text('朗读进度位置 · ' + String(this.effectiveSeekSlice() + 1) + ' / ' + String(this.speech.state.totalSlices))
          .fontSize(13).lineHeight('18fp').fontFeature('"tnum" 1')
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Slider({ value: this.effectiveSeekSlice(), min: 0, max: this.speech.state.totalSlices - 1, step: 1 })
          .id('reader-control-tts-seek-slider').accessibilityText('跳转朗读段落')
          .accessibilityDescription(this.active() ? '' : '当前不可跳转进度')
          .height(34)
          .responseRegion(readerActionTouchRegion('100%', 34))
          .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .enabled(this.active())
          .hitTestBehavior(this.canControl() && this.active() ? HitTestMode.Default : HitTestMode.None)
          .onChange((value: number, mode: SliderChangeMode): void => {
            if (!this.canControl() || !this.active() || this.speech.state.totalSlices <= 1 || !Number.isFinite(value)) {
              this.draggingSeek = false;
              this.seekPreview = -1;
              return;
            }
            const clamped = Math.max(0, Math.min(this.speech.state.totalSlices - 1, Math.round(value)));
            if (!this.sliderCommit(mode)) {
              this.draggingSeek = true;
              this.seekPreview = clamped;
              return;
            }
            this.draggingSeek = false;
            if (clamped === (this.speech.state.sliceIndex ?? 0)) {
              this.seekPreview = -1;
              return;
            }
            this.seekPreview = clamped;
            this.dispatch({ kind: 'ttsSeek', sliceIndex: clamped });
          });
      }
      Row() {
        Text('朗读语速').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
          .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).layoutWeight(1);
        Text((this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview).toFixed(2) + '×')
          .fontSize(13).lineHeight('18fp').fontFeature('"tnum" 1').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
      }.width('100%');
      Slider({
        value: this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview,
        min: READER_TTS_RATE_MIN,
        max: READER_TTS_RATE_MAX,
        step: READER_TTS_RATE_STEP,
      })
        .id(this.moreSheetMode ? 'reader-control-tts-more-rate-slider' : 'reader-control-tts-rate-slider')
        .accessibilityText('朗读语速')
        .height(34)
        .responseRegion(readerActionTouchRegion('100%', 34))
        .enabled(true)
        .hitTestBehavior(this.canControl() ? HitTestMode.Default : HitTestMode.None)
        .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
        .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
        .onChange((rate: number, mode: SliderChangeMode): void => this.changeRate(rate, mode));
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(12) } }) {
        ForEach(READER_TTS_RATE_PRESETS, (preset: number): void => {
          this.presetChip({
            label: `${preset}×`,
            selected: this.rateSelected(preset),
            pressKey: 'rate:' + preset,
            accessibilityLabel: `${preset} 倍速`,
            minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).choiceVisualMinHeight,
            basis: Math.ceil(42 * readerReadableFontScale(this.systemFontScale)),
            onSelect: (): void => this.changeRate(preset, SliderChangeMode.Click),
          });
        }, (preset: number): string => String(preset));
      }.width('100%');
    }
      .width('100%').padding(12)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme));
  }

  @Builder
  private timerUnit(minutes: boolean) {
    Row({ space: 6 }) {
      ReaderSymbolStepButton({
        symbol: readerUiSymbol('minus'), scheme: this.appScheme, accessibilityLabel: minutes ? '减少五分钟' : '减少一秒',
        disabledReason: minutes ? '已达最短分钟数' : '已为 0 秒',
        actionEnabled: (minutes ? this.speech.timerMinutes : this.speech.timerSeconds) > 0,
        onAction: (): void => this.stepTimer(minutes, -1),
      });
      Text(minutes ? String(this.speech.timerMinutes) + ' 分' : String(this.speech.timerSeconds) + ' 秒')
        .constraintSize({ minWidth: resolveReaderPanelControlMetrics(this.systemFontScale).metricValueMinWidth })
        .textAlign(TextAlign.Center)
        .fontSize(13).lineHeight('18fp').fontFeature('"tnum" 1')
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
      ReaderSymbolStepButton({
        symbol: readerUiSymbol('plus'), scheme: this.appScheme, accessibilityLabel: minutes ? '增加五分钟' : '增加一秒',
        disabledReason: '已达最长定时',
        actionEnabled: minutes ? this.speech.timerMinutes < READER_TTS_TIMER_MAX_MINUTES :
          this.speech.timerSeconds < READER_TTS_TIMER_MAX_SECONDS,
        onAction: (): void => this.stepTimer(minutes, 1),
      });
    }.constraintSize({ minHeight: 44 }).flexGrow(1).justifyContent(FlexAlign.Center);
  }

  @Builder
  private timer() {
    Column({ space: 8 }) {
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween, alignItems: ItemAlign.Center }) {
        Text('定时停止').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
          .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
        Text(readerControlTtsTimerDisplay(
          this.speech.timerMode,
          this.speech.timerMinutes,
          this.speech.timerSeconds,
          this.speech.state.timerDeadlineMs,
          this.speech.state.status,
          this.timerNowMs,
          this.speech.state.timerPaused,
          this.speech.state.timerRemainingMs,
        ))
          .fontSize(12.5).lineHeight('17fp').fontFeature('"tnum" 1').fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
      }.width('100%');
      if (readerControlTtsTimerSemanticNote(
        this.speech.timerMode,
        this.speech.state.timerDeadlineMs,
        this.speech.state.status,
        this.speech.state.timerPaused,
        this.speech.state.timerRemainingMs,
      ).length > 0) {
        Text(readerControlTtsTimerSemanticNote(
          this.speech.timerMode,
          this.speech.state.timerDeadlineMs,
          this.speech.state.status,
          this.speech.state.timerPaused,
          this.speech.state.timerRemainingMs,
        ))
          .fontSize(11.5).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
          .width('100%');
      }
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(10) } }) {
        ForEach([0, 15, 30, 45, 60, 90] as number[], (minutes: number): void => {
          this.presetChip({
            label: minutes === 0 ? '关闭' : String(minutes) + ' 分钟',
            selected: minutes === 0
              ? this.speech.timerMode === 'off'
              : this.speech.timerMode === 'duration' && this.speech.timerMinutes === minutes && this.speech.timerSeconds === 0,
            pressKey: 'timer:' + minutes,
            accessibilityLabel: minutes === 0 ? '关闭定时停止' : String(minutes) + ' 分钟后停止',
            minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).choiceVisualMinHeight,
            onSelect: (): void => this.timerPreset(minutes),
          });
        }, (minutes: number): string => String(minutes));
        this.presetChip({
          label: '本章结束',
          selected: this.speech.timerMode === 'chapterEnd',
          pressKey: 'chapter',
          accessibilityLabel: '本章结束后停止',
          minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).choiceVisualMinHeight,
          onSelect: (): void => this.timerPreset('chapterEnd'),
        });
      }.width('100%');
      if (this.showFull()) {
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
          this.timerUnit(true);
          this.timerUnit(false);
        }.width('100%');
      }
    }
      .width('100%').padding(12)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme));
  }

  private emitToggle(kind: ToggleIntent, enabled: boolean): void {
    if (this.canControl()) this.dispatch({ kind, enabled });
  }

  @Builder
  private settings() {
    Column({ space: 8 }) {
      if (!this.speech.engine.startsWith('http-tts:')) {
        ReaderTtsFieldButton({
          scheme: this.appScheme, buttonId: this.focusPrefix + ':voice',
          label: '音色选项', summary: this.voiceSummary(), actionEnabled: true,
          onSelect: (): void => this.setEditor('voice'),
        });
        ReaderTtsFieldButton({
          scheme: this.appScheme, buttonId: this.focusPrefix + ':language',
          label: '朗读语言', summary: readerTtsLanguageLabel(this.speech.language), actionEnabled: true,
          onSelect: (): void => this.setEditor('language'),
        });
      }
      ReaderTtsFieldButton({
        scheme: this.appScheme, buttonId: this.focusPrefix + ':engine',
        label: '语音引擎', summary: this.engineSummary(), actionEnabled: true,
        onSelect: (): void => this.setEditor('engine'),
      });
      ReaderTtsFieldButton({
        scheme: this.appScheme, buttonId: this.focusPrefix + ':session',
        label: '音频会话', summary: this.speech.allowMixing ? '混音播放' : '语音播放', actionEnabled: true,
        onSelect: (): void => this.setEditor('session'),
      });
      ReaderTtsFieldButton({
        scheme: this.appScheme, buttonId: this.focusPrefix + ':failure',
        label: '不可用处理', summary: this.speech.failurePolicy === 'skip' ? '跳过不可用内容' : '停止并提示',
        actionEnabled: true, onSelect: (): void => this.setEditor('failure'),
      });
      ReaderTtsToggleRow({
        scheme: this.appScheme, label: '跟随高亮', value: this.speech.followHighlight,
        inputIdentity: this.focusPrefix + ':ttsFollowHighlightChange',
        onToggle: (enabled: boolean): void => this.emitToggle('ttsFollowHighlightChange', enabled),
      });
      ReaderTtsToggleRow({
        scheme: this.appScheme, label: '来电自动暂停', value: this.speech.pauseOnInterruption,
        inputIdentity: this.focusPrefix + ':ttsPauseOnInterruptionChange',
        onToggle: (enabled: boolean): void => this.emitToggle('ttsPauseOnInterruptionChange', enabled),
      });
      ReaderTtsToggleRow({
        scheme: this.appScheme, label: '后台继续朗读', value: this.speech.backgroundPlayback,
        inputIdentity: this.focusPrefix + ':ttsBackgroundPlaybackChange',
        onToggle: (enabled: boolean): void => this.emitToggle('ttsBackgroundPlaybackChange', enabled),
      });
      ReaderTtsToggleRow({
        scheme: this.appScheme, label: '朗读时屏幕常亮', value: this.speech.keepScreenOn,
        inputIdentity: this.focusPrefix + ':ttsKeepScreenOnChange',
        onToggle: (enabled: boolean): void => this.emitToggle('ttsKeepScreenOnChange', enabled),
      });
    }
      .width('100%').padding(12)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) })
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appScheme));
  }

  private retireEditor(): void {
    ++this.operation;
    ++this.previewIntent;
    this.awaitingServerNotice = false;
    this.dispatch({ kind: 'ttsAuditionStop' });
    this.preview = '';
    this.busy = false;
    this.deleteCandidate = undefined;
    this.clearDraft();
  }

  private focusClose(gen: number): void {
    if (!this.mounted || this.closeButtonMounts <= 0 || this.field === '') return;
    const field = this.field;
    const context = this.getUIContext();
    const target = this.focusPrefix + ':close';
    context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
      if (!this.mounted || this.closeButtonMounts <= 0 || gen !== this.closeButtonMountGen ||
        this.field !== field || this.busy) return;
      try {
        const rect = context.getComponentUtils().getRectangleById(target);
        if (Number.isFinite(rect.size.width) && Number.isFinite(rect.size.height) &&
          rect.size.width > 0 && rect.size.height > 0) {
          context.getFocusController().requestFocus(target);
        }
      } catch (_) {
        /* Close button may tear down during dismissal race; focus transfer is best-effort. */
      }
    }));
  }

  private accepts(): boolean { return this.canEdit() && !this.busy; }

  private title(): string {
    switch (this.field) {
      case 'engine': return '语音引擎';
      case 'language': return '朗读语言';
      case 'voice': return '音色选项';
      case 'session': return '音频会话';
      case 'failure': return '不可用处理';
      default: return '管理在线 TTS';
    }
  }

  private surfaceId(): string {
    return this.field === 'manage' ? 'reader-control-tts-manager-overlay' : 'reader-control-tts-overlay';
  }

  private syncChoices(): void {
    const nextDelete = syncTtsDeleteCandidate(
      { candidate: this.deleteCandidate, busy: this.busy, message: this.message },
      this.speech.httpEngines,
    );
    if (nextDelete.candidate !== this.deleteCandidate) {
      this.deleteCandidate = nextDelete.candidate;
      this.message = nextDelete.message;
    }
    if (this.field === 'engine' || this.field === 'manage') {
      this.engineRows.syncRows(this.speech.httpEngines, (engine: ReaderHttpTtsConfig): string => String(engine.id),
        (prev: ReaderHttpTtsConfig, next: ReaderHttpTtsConfig): boolean =>
          prev.name !== next.name || prev.url !== next.url || prev.readerProfile !== next.readerProfile);
    } else if (this.field === 'language') {
      const languages = new Set<string>(this.speech.voiceOptions.map((voice: ReaderTtsVoiceOption): string => voice.language));
      this.languageRows.syncRows(Array.from(languages), (language: string): string => language,
        (prev: string, next: string): boolean => prev !== next);
    } else if (this.field === 'voice') {
      this.voiceRows.syncRows(this.speech.voiceOptions, readerTtsVoiceId,
        (prev: ReaderTtsVoiceOption, next: ReaderTtsVoiceOption): boolean => prev.label !== next.label);
    }
  }

  private chooseLanguage(language: string): void {
    const preferred =
      this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean =>
        voice.language === language && voice.person === this.speech.person) ??
      this.speech.voiceOptions.find((voice: ReaderTtsVoiceOption): boolean => voice.language === language);
    if (preferred !== undefined) this.applyVoice(preferred);
  }

  private applyVoice(voice: ReaderTtsVoiceOption): void {
    this.dispatch({ kind: 'ttsAuditionStop' });
    this.dispatch({ kind: 'ttsVoiceChange', language: voice.language, person: voice.person });
    this.closeEditor();
  }

  private audition(voice: ReaderTtsVoiceOption): void {
    if (!this.accepts()) return;
    const generation = ++this.previewIntent;
    const key = readerTtsVoiceId(voice);
    this.dispatch({ kind: 'ttsAuditionStop' });
    if (this.preview === key) { this.preview = ''; return; }
    this.preview = key;
    this.message = '';
    void this.runIntent({ kind: 'ttsVoiceAudition', language: voice.language, person: voice.person })
      .catch((error: Error): void => {
        if (this.mounted && generation === this.previewIntent) this.message = error.message;
      })
      .finally((): void => {
        if (this.mounted && generation === this.previewIntent) this.preview = '';
      });
  }

  private async runIntent(intent: ReaderControlIntent): Promise<void> {
    await (this.dispatch(intent) as Promise<void> | undefined);
  }

  private run(intent: ReaderControlIntent, completed?: () => void): void {
    if (!this.accepts()) return;
    const operation = ++this.operation;
    this.message = '';
    this.busy = true;
    void this.runIntent(intent)
      .then((): void => {
        if (this.mounted && operation === this.operation && this.canEdit()) completed?.();
      })
      .catch((error: Error): void => {
        if (this.mounted && operation === this.operation) this.message = error.message;
      })
      .finally((): void => {
        if (this.mounted && operation === this.operation) this.busy = false;
      });
  }

  private clearDraft(): void {
    this.draftId = -1;
    this.editingEngineName = '';
    this.name = '';
    this.url = '';
    this.apiKey = '';
    this.voice = '';
    this.format = 'mp3';
    this.clearKey = false;
    this.message = '';
    this.awaitingServerNotice = false;
    this.draftRevision += 1;
  }

  private scrollManagerFormIntoView(): void {
    if (this.field !== 'manage') return;
    try {
      const context = this.getUIContext();
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.mounted || this.field !== 'manage') return;
        try { this.managerScroller.scrollEdge(Edge.Bottom); } catch (_) { /* Scroller may detach before layout settles. */ }
      }));
    } catch (_) { /* Detached test hosts have no UIContext frame callback. */ }
  }

  private edit(engine: ReaderHttpTtsConfig): void {
    this.clearDraft();
    this.draftId = engine.id;
    this.editingEngineName = engine.name;
    this.name = engine.name;
    this.url = engine.url;
    try {
      const profile = readerOnlineTtsProfile(engine.readerProfile);
      this.voice = profile.voice;
      this.format = profile.format;
    } catch (error) {
      // Surface validation error without mutating saved credential fields.
      this.message = error instanceof Error ? error.message : '在线 TTS 配置格式无效';
    }
    this.draftRevision += 1;
    this.scrollManagerFormIntoView();
  }

  private save(): void {
    if (!this.accepts()) return;
    const validationError = validateTtsHttpEngineDraft(this.name, this.url);
    if (validationError.length > 0) {
      this.awaitingServerNotice = false;
      this.message = validationError;
      this.scrollManagerFormIntoView();
      return;
    }
    const now = Date.now();
    const wasEdit = this.draftId >= 0;
    const targetId = this.draftId < 0 ? now : this.draftId;
    const savedName = this.name.trim();
    const draft: ReaderTtsConfigurationDraft = {
      id: targetId,
      name: savedName,
      url: this.url.trim(),
      apiKey: this.apiKey,
      voice: this.voice.trim(),
      format: this.format,
      clearApiKey: this.clearKey,
      lastUpdateTime: now,
    };
    this.awaitingServerNotice = true;
    this.run({ kind: 'ttsHttpEnginePut', config: draft }, (): void => {
      const notice = (this.speech.configurationNotice ?? '').trim();
      this.clearDraft();
      this.awaitingServerNotice = notice.length === 0;
      this.message = notice.length > 0 ? notice :
        (wasEdit ? `已保存并启用「${savedName}」` : `已添加并启用「${savedName}」`);
    });
  }

  private chooseEngine(engine: string): void {
    this.run({ kind: 'ttsEngineChange', engine }, (): void => this.closeEditor());
  }

  @Builder
  private choices() {
    if (this.field === 'engine') {
      ListItem() {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '系统 TTS', selected: this.speech.engine === 'system',
          actionEnabled: !this.busy, onChoose: (): void => { if (this.accepts()) this.chooseEngine('system'); },
        });
      }
      LazyForEach(this.engineRows, (engine: ReaderHttpTtsConfig): void => {
        ListItem() {
          ReaderTtsChoiceButton({
            scheme: this.appScheme, label: engine.name,
            selected: this.speech.engine === 'http-tts:' + String(engine.id),
            actionEnabled: !this.busy,
            onChoose: (): void => { if (this.accepts()) this.chooseEngine('http-tts:' + String(engine.id)); },
          });
        }
      }, (engine: ReaderHttpTtsConfig): string => this.engineRows.renderKey(engine));
      ListItem() {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '管理在线 TTS', selected: false, actionEnabled: !this.busy,
          onChoose: (): void => { if (this.accepts()) this.setEditor('manage'); },
        });
      }
    } else if (this.field === 'language') {
      LazyForEach(this.languageRows, (language: string): void => {
        ListItem() {
          ReaderTtsChoiceButton({
            scheme: this.appScheme, label: readerTtsLanguageLabel(language),
            selected: this.speech.language === language, actionEnabled: !this.busy,
            onChoose: (): void => { if (this.accepts()) this.chooseLanguage(language); },
          });
        }
      }, (language: string): string => this.languageRows.renderKey(language));
    } else if (this.field === 'voice') {
      LazyForEach(this.voiceRows, (voice: ReaderTtsVoiceOption): void => {
        ListItem() {
          ReaderTtsVoiceRow({
            scheme: this.appScheme,
            label: voice.label,
            languageLabel: readerTtsLanguageLabel(voice.language),
            selected: this.speech.language === voice.language && this.speech.person === voice.person,
            previewing: this.preview === readerTtsVoiceId(voice),
            actionEnabled: !this.busy,
            onChoose: (): void => { if (this.accepts()) this.applyVoice(voice); },
            onAudition: (): void => this.audition(voice),
          });
        }
      }, (voice: ReaderTtsVoiceOption): string => this.voiceRows.renderKey(voice));
    } else if (this.field === 'session') {
      ListItem() {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '语音播放', selected: !this.speech.allowMixing, actionEnabled: !this.busy,
          onChoose: (): void => {
            if (!this.accepts()) return;
            this.dispatch({ kind: 'ttsAllowMixingChange', enabled: false });
            this.closeEditor();
          },
        });
      }
      ListItem() {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '混音播放', selected: this.speech.allowMixing, actionEnabled: !this.busy,
          onChoose: (): void => {
            if (!this.accepts()) return;
            this.dispatch({ kind: 'ttsAllowMixingChange', enabled: true });
            this.closeEditor();
          },
        });
      }
    } else if (this.field === 'failure') {
      ListItem() {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '停止并提示', selected: this.speech.failurePolicy === 'stop', actionEnabled: !this.busy,
          onChoose: (): void => {
            if (!this.accepts()) return;
            this.dispatch({ kind: 'ttsFailurePolicyChange', policy: 'stop' });
            this.closeEditor();
          },
        });
      }
      ListItem() {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '跳过不可用内容', selected: this.speech.failurePolicy === 'skip', actionEnabled: !this.busy,
          onChoose: (): void => {
            if (!this.accepts()) return;
            this.dispatch({ kind: 'ttsFailurePolicyChange', policy: 'skip' });
            this.closeEditor();
          },
        });
      }
    }
    if ((this.field === 'voice' || this.field === 'language') && this.speech.voiceOptions.length === 0) {
      ListItem() { ReaderPageState({ variant: 'inline', message: '当前没有可用的系统音色', padded: false }); }
    }
  }

  @Builder
  private manager() {
    LazyForEach(this.engineRows, (engine: ReaderHttpTtsConfig): void => {
      ListItem() {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(4), cross: LengthMetrics.vp(4) } }) {
          Text(engine.name).width(this.systemFontScale >= 1.6 ? '100%' : 80).flexGrow(1).fontColor(readerAppColor('TOK_INK', this.appScheme))
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
          Button('编辑', { type: ButtonType.Normal, stateEffect: false }).enabled(!this.busy).height(this.presetHeight(44)).fontSize(13)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .accessibilityText(`${engine.name} 编辑`)
            .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在处理配置'))
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme),
              this.appScheme, 22, 22, !this.busy, this.pressedKey === 'edit:' + engine.id, false))
            .ttsRowMotion(!this.busy, this.pressedKey === 'edit:' + engine.id, this.reduceMotion)
            .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'edit:' + engine.id, !this.busy); })
            .onClick((): void => { if (this.accepts()) this.edit(engine); });
          Button('删除', { type: ButtonType.Normal, stateEffect: false }).enabled(!this.busy).height(this.presetHeight(44)).fontSize(13)
            .fontColor(readerAppColor('TOK_DANGER', this.appScheme))
            .accessibilityText(`${engine.name} 删除`)
            .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在处理配置'))
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme),
              this.appScheme, 22, 22, !this.busy, this.pressedKey === 'delete:' + engine.id, false))
            .ttsRowMotion(!this.busy, this.pressedKey === 'delete:' + engine.id, this.reduceMotion)
            .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'delete:' + engine.id, !this.busy); })
            .onClick((): void => {
              const next = requestTtsDeleteConfirmation(this.busy, this.accepts(), engine);
              if (next !== undefined) {
                this.message = next.message;
                this.deleteCandidate = next.candidate;
              }
            });
        }.width('100%');
      }
    }, (engine: ReaderHttpTtsConfig): string => this.engineRows.renderKey(engine));
    ListItem() { this.managerForm(); }
  }

  @Builder
  private managerForm() {
    Column({ space: 8 }) {
      Text(this.draftId >= 0 ? `正在编辑：${this.editingEngineName || this.name || '在线 TTS'}` : '新增在线 TTS 服务')
        .fontSize(12.5).lineHeight('17fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor(this.draftId >= 0 ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
        .width('100%');
      Text('服务名称').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.appScheme)).width('100%');
      ReaderFormField({
        scheme: this.appScheme,
        specId: 'tts-manager-name',
        text: this.name,
        placeholder: '服务名称',
        isEditable: !this.busy,
        inputIdentity: `tts-manager-name:${this.draftRevision}`,
        fieldAccessibilityLabel: '服务名称',
        editingHost: this.editingHost,
        onTextChange: (value: string): void => {
          if (this.accepts()) {
            this.name = value;
            this.message = '';
            this.awaitingServerNotice = false;
          }
        },
      });
      Text('HTTPS 请求地址').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.appScheme)).width('100%');
      ReaderFormField({
        scheme: this.appScheme,
        specId: 'tts-manager-value',
        text: this.url,
        placeholder: 'HTTPS 请求地址',
        isEditable: !this.busy,
        inputIdentity: `tts-manager-url:${this.draftRevision}`,
        fieldAccessibilityLabel: 'HTTPS 请求地址',
        editingHost: this.editingHost,
        onTextChange: (value: string): void => {
          if (this.accepts()) {
            this.url = value;
            this.message = '';
            this.awaitingServerNotice = false;
          }
        },
      });
      Text('服务音色').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.appScheme)).width('100%');
      ReaderFormField({
        scheme: this.appScheme,
        specId: 'tts-manager-value',
        text: this.voice,
        placeholder: '服务音色',
        isEditable: !this.busy,
        inputIdentity: `tts-manager-voice:${this.draftRevision}`,
        fieldAccessibilityLabel: '服务音色',
        editingHost: this.editingHost,
        onTextChange: (value: string): void => {
          if (this.accepts()) {
            this.voice = value;
            this.message = '';
            this.awaitingServerNotice = false;
          }
        },
      });
      Text('API 密钥（可选）').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.appScheme)).width('100%');
      ReaderFormField({
        scheme: this.appScheme,
        specId: 'tts-manager-value',
        text: this.apiKey,
        placeholder: 'API 密钥（可选）',
        isEditable: !this.busy,
        password: true,
        inputIdentity: `tts-manager-key:${this.draftRevision}`,
        fieldAccessibilityLabel: 'API 密钥',
        editingHost: this.editingHost,
        onTextChange: (value: string): void => {
          if (this.accepts()) {
            this.apiKey = value;
            this.clearKey = false;
            this.message = '';
            this.awaitingServerNotice = false;
          }
        },
      });
      Text('音频格式').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_MUTED', this.appScheme)).width('100%');
      Row({ space: 6 }) {
        Button('MP3', { type: ButtonType.Normal, stateEffect: false }).layoutWeight(1).height(this.presetHeight(36))
          .fontSize(13).enabled(!this.busy).accessibilitySelected(this.format === 'mp3')
          .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在处理配置'))
          .fontColor(readerAppColor(this.format === 'mp3' ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.format === 'mp3' ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.appScheme) })
          .borderRadius(10)
          .attributeModifier(new ReaderPressFeedback(readerAppColor(this.format === 'mp3' ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_STRIP', this.appScheme),
            this.appScheme, 10, 10, !this.busy, this.pressedKey === 'mp3', false))
          .ttsRowMotion(!this.busy, this.pressedKey === 'mp3', this.reduceMotion)
          .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'mp3', !this.busy); })
          .responseRegion(readerActionTouchRegion('100%', this.presetHeight(36)))
          .onClick((): void => { if (this.accepts()) this.format = 'mp3'; });
        Button('WAV', { type: ButtonType.Normal, stateEffect: false }).layoutWeight(1).height(this.presetHeight(36))
          .fontSize(13).enabled(!this.busy).accessibilitySelected(this.format === 'wav')
          .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在处理配置'))
          .fontColor(readerAppColor(this.format === 'wav' ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor(this.format === 'wav' ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.appScheme) })
          .borderRadius(10)
          .attributeModifier(new ReaderPressFeedback(readerAppColor(this.format === 'wav' ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_STRIP', this.appScheme),
            this.appScheme, 10, 10, !this.busy, this.pressedKey === 'wav', false))
          .ttsRowMotion(!this.busy, this.pressedKey === 'wav', this.reduceMotion)
          .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'wav', !this.busy); })
          .responseRegion(readerActionTouchRegion('100%', this.presetHeight(36)))
          .onClick((): void => { if (this.accepts()) this.format = 'wav'; });
      }.width('100%');
      if (this.draftId >= 0 && this.apiKey.length === 0) {
        ReaderTtsChoiceButton({
          scheme: this.appScheme, label: '清除已保存的 API 密钥', selected: this.clearKey,
          actionEnabled: !this.busy, onChoose: (): void => { if (this.accepts()) this.clearKey = !this.clearKey; },
        });
      }
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.End, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
        if (this.draftId >= 0) {
          Button('新增', { type: ButtonType.Normal, stateEffect: false })
            .height(this.presetHeight(44)).fontSize(13).padding({ left: 16, right: 16 })
            .enabled(!this.busy).responseRegion(readerActionTouchRegion('100%', this.presetHeight(44)))
            .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在处理配置'))
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
            .borderRadius(this.presetHeight(44) / 2)
            .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_STRIP', this.appScheme),
              this.appScheme, this.presetHeight(44) / 2, this.presetHeight(44) / 2, !this.busy, this.pressedKey === 'new', false))
            .ttsRowMotion(!this.busy, this.pressedKey === 'new', this.reduceMotion)
            .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'new', !this.busy); })
            .onClick((): void => { if (this.accepts()) this.clearDraft(); });
        }
        Button('保存', { type: ButtonType.Normal, stateEffect: false }).enabled(!this.busy)
          .height(this.presetHeight(44)).fontSize(13).borderRadius(this.presetHeight(44) / 2).padding({ left: 20, right: 20 })
          .responseRegion(readerActionTouchRegion('100%', this.presetHeight(44)))
          .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在保存配置'))
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appScheme))
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_READ_PRIMARY', this.appScheme),
            this.appScheme, this.presetHeight(44) / 2, this.presetHeight(44) / 2, !this.busy, this.pressedKey === 'save', false))
          .ttsRowMotion(!this.busy, this.pressedKey === 'save', this.reduceMotion)
          .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'save', !this.busy); })
          .onClick((): void => this.save());
      }.width('100%').constraintSize({ minHeight: 44 });
    }.id('reader-tts-manager-form').width('100%');
  }

  private configLayout(width: number, height: number): ReaderTtsConfigCardLayout {
    const phase: ReaderTtsConfigCardPhase = this.field === 'manage' ? 'manage' : 'choices';
    const recoveryVisible = this.speech.configurationRecovery.visible;
    const messageVisible = this.message.length > 0 || this.speech.configurationLoading ||
      (!recoveryVisible && this.speech.configurationLoadFailed);
    return resolveReaderTtsConfigCardLayout({
      viewportWidth: width,
      viewportHeight: height,
      fontScale: this.systemFontScale,
      phase,
      recoveryVisible,
      messageVisible,
    });
  }

  @Builder
  private configurationHeader($$: ReaderTtsCardHeader) {
    Row({ space: 8 }) {
      Text($$.title).fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
        .fontSize(17).lineHeight('22fp').fontWeight(FontWeight.Bold).layoutWeight(1)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor('TOK_INK', this.appScheme));
      Button({ type: ButtonType.Circle, stateEffect: false }) {
        ReaderSymbolIcon({
          symbol: readerUiSymbol('close'), iconSize: 14,
          iconColor: readerAppColor('TOK_INK', this.appScheme),
        });
      }
        .id(this.focusPrefix + ':close')
        .width(32).height(32).padding(0)
        .responseRegion({ x: -6, y: -6, width: 44, height: 44 })
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
        .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_SURFACE_FIELD', this.appScheme),
          this.appScheme, 16, 16, !this.busy, this.pressTarget?.key === 'close', false))
        .scale(readerPressScale(this.pressTarget?.key === 'close', this.reduceMotion))
        .opacity(readerPressOpacity(this.pressTarget?.key === 'close', this.reduceMotion,
          readerTtsControlEnabledOpacity(!this.busy)))
        .animation(readerPressAnimation(this.reduceMotion))
        .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'close', !this.busy); })
        .enabled(!this.busy)
        .accessibilityText('关闭')
        .accessibilityDescription(readerTtsControlAccessibilityDescription(!this.busy, '正在处理配置'))
        .onAppear((): void => {
          this.closeButtonMounts += 1;
          const gen = ++this.closeButtonMountGen;
          this.focusClose(gen);
        })
        .onDisAppear((): void => {
          this.pressTarget = undefined;
          this.closeButtonMounts = Math.max(0, this.closeButtonMounts - 1);
        })
        .onClick((): void => {
          if (!this.accepts()) return;
          this.closeEditor();
        });
    }.width('100%').constraintSize({ minHeight: $$.height, maxHeight: $$.height })
      .padding({ bottom: 4 }).border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.appScheme) });
  }

  @Builder
  private configurationStatusRows($$: ReaderTtsCardStatusSlots) {
    if ($$.recoveryHeight > 0) {
      ListItem() {
        Column() {
          ReaderRecoveryNotice({ view: this.speech.configurationRecovery, tag: '朗读配置', actionLabel: '' });
        }.width('100%').justifyContent(FlexAlign.Center).constraintSize({ minHeight: $$.recoveryHeight });
      }
    }
    if ($$.messageHeight > 0) {
      ListItem() {
        Column() {
          ReaderPageState({
            variant: 'inline',
            padded: false,
            loading: this.speech.configurationLoading,
            message: this.message || (!this.speech.configurationRecovery.visible && this.speech.configurationLoadFailed
              ? '无法读取在线 TTS 配置' : ''),
          });
        }.width('100%').justifyContent(FlexAlign.Center).constraintSize({ minHeight: $$.messageHeight });
      }
    }
  }

  @Builder
  private configurationCard($$: ReaderTtsConfigurationCardSize) {
    Column({ space: this.configLayout($$.width, $$.height).gap }) {
      this.configurationHeader({ title: this.title(), height: this.configLayout($$.width, $$.height).headerHeight });
      if (this.field === 'manage') {
        List({ space: 8, scroller: this.managerScroller }) {
          this.configurationStatusRows({ recoveryHeight: this.configLayout($$.width, $$.height).recoverySlotHeight,
            messageHeight: this.configLayout($$.width, $$.height).messageSlotHeight });
          this.manager();
        }.width('100%')
          .constraintSize({ maxHeight: this.configLayout($$.width, $$.height).listMaxHeight })
          .scrollBar(BarState.Auto)
          .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
          .onScrollStart((): void => this.rowPress.cancel())
          .onAppear((): void => {
            this.managerScroll.mount(this.getUIContext(), this.editingHost, this.managerScroller);
          })
          .onDisAppear((): void => {
            this.managerScroll.unmount();
          })
          .id('reader-tts-manager-content');
      } else {
        List({ space: 8 }) {
          this.configurationStatusRows({ recoveryHeight: this.configLayout($$.width, $$.height).recoverySlotHeight,
            messageHeight: this.configLayout($$.width, $$.height).messageSlotHeight });
          this.choices();
        }.width('100%')
          .constraintSize({ maxHeight: this.configLayout($$.width, $$.height).listMaxHeight })
          .scrollBar(BarState.Auto)
          .nestedScroll({ scrollForward: NestedScrollMode.SELF_FIRST, scrollBackward: NestedScrollMode.SELF_FIRST })
          .onScrollStart((): void => this.rowPress.cancel())
          .id('reader-tts-choice-content');
      }
    }.id(this.surfaceId()).width(this.configLayout($$.width, $$.height).width)
      .padding(this.configLayout($$.width, $$.height).padding)
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
      .borderRadius(18)
      .backgroundColor(readerAppColor('TOK_PAPER', this.appScheme))
      .hitTestBehavior(HitTestMode.Default)
      .constraintSize({ maxHeight: this.configLayout($$.width, $$.height).height });
  }

  private cancelDeleteConfirmation(): void {
    const next = cancelTtsDeleteConfirmation({
      candidate: this.deleteCandidate,
      busy: this.busy,
      message: this.message,
    });
    this.deleteCandidate = next.candidate;
    this.message = next.message;
  }

  private confirmDeleteEngine(): void {
    const candidate = admitTtsDeleteConfirm(
      { candidate: this.deleteCandidate, busy: this.busy, message: this.message },
      this.accepts(),
    );
    if (candidate === undefined) return;
    const deletedName = candidate.name;
    this.awaitingServerNotice = true;
    this.run({ kind: 'ttsHttpEngineDelete', id: candidate.id }, (): void => {
      const notice = (this.speech.configurationNotice ?? '').trim();
      if (this.draftId === candidate.id) this.clearDraft();
      this.deleteCandidate = undefined;
      this.awaitingServerNotice = notice.length === 0;
      this.message = notice.length > 0 ? notice : `已删除「${deletedName}」`;
    });
  }

  @Builder
  private deleteConfirmationBody() {
    Column({ space: 10 }) {
      Text(`确定删除在线 TTS“${this.deleteCandidate?.name ?? ''}”吗？删除后将不再显示在引擎列表中。`)
        .fontSize(14).lineHeight('20fp')
        .fontColor(readerAppColor('TOK_MESSAGE_MUTED', this.appScheme));
      if (this.message.length > 0 || this.busy) {
        ReaderPageState({
          variant: 'inline',
          padded: false,
          loading: this.busy,
          message: this.message,
        });
      }
    }.width('100%').alignItems(HorizontalAlign.Start);
  }

  @Builder
  private deleteConfirmationDialog($$: ReaderTtsDialogWidth) {
    ReaderDialogSurface({
      specId: 'book-removal',
      containerWidthVp: $$.width,
      // Keep the title centered across the full card width like the other
      // book-removal dialogs; a header close button would reserve 44vp on the
      // right and shift the centered title 22vp left.
      title: '确认删除在线 TTS',
      nativeId: 'reader-tts-delete-confirmation',
      actions: [
        new DialogActionView('cancel', '取消', 'default', !this.busy, true, 'reader-tts-delete-cancel'),
        new DialogActionView('confirm', '确认删除', 'danger', !this.busy, false, 'reader-tts-delete-confirm'),
      ],
      onAction: (action: string): void => {
        if (action === 'confirm') this.confirmDeleteEngine();
        else this.cancelDeleteConfirmation();
      },
      onClose: (): void => this.cancelDeleteConfirmation(),
      body: (): void => { this.deleteConfirmationBody(); },
    });
  }

  @Builder
  private dialogContent($$: ReaderTtsDialogSize) {
    if (this.field === 'manage' && this.deleteCandidate !== undefined) {
      this.deleteConfirmationDialog({ width: $$.width });
    } else {
      this.configurationCard({ width: $$.width, height: $$.height });
    }
  }

  @Builder
  private config() {
    ReaderDialogHost({
      scheme: this.appScheme,
      dismissible: !this.busy,
      overlayChromeToken: this.focusPrefix,
      overlayChromeOwner: 'tts-config',
      transitionSubject: this.surfaceId(),
      onDismiss: (): void => {
        if (!this.accepts()) return;
        if (this.field === 'manage' && this.deleteCandidate !== undefined) this.cancelDeleteConfirmation();
        else this.dismissEditor();
      },
      onViewportChange: (_widthVp: number, _heightVp: number): void => {
        if (this.field === 'manage') this.editingHost.refresh();
      },
      content: (width: number, height: number): void => { this.dialogContent({ width, height }); },
      extraOverlay: (): void => { this.configToastOverlay(); },
    });
  }

  @Builder
  private configToastOverlay() {
    Stack({ alignContent: Alignment.Bottom }) {
      ReaderTransientToast({ priority: 20, bounded: true });
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private morphActorPlayback() {
    if (!this.sourceDetached) {
      Column() { this.playback(); }
        .id(readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form)))
        .onAppear((): void => {
          this.mountedActorId = readerSessionMorphActorId(readerControlPlaybackSourceKind('tts', this.form));
        })
        .onAreaChange((_old: Area, area: Area): void => this.rememberActor(area))
        .onVisibleAreaChange([0, 0.01], (visible: boolean, ratio: number): void => {
          this.actorVisible = visible && ratio > 0;
          this.updateActor();
        })
        .onDisAppear((): void => {
          this.actor = undefined;
          this.actorVisible = false;
          this.retireMountedActorIfDetached();
          this.mountedActorId = '';
        });
    } else {
      Blank().height(READER_ISLAND_C1_STRIP_HEIGHT);
    }
  }

  private ttsTimerDisplay(): string {
    return readerControlTtsTimerDisplay(
      this.speech.timerMode,
      this.speech.timerMinutes,
      this.speech.timerSeconds,
      this.speech.state.timerDeadlineMs,
      this.speech.state.status,
      this.timerNowMs,
      this.speech.state.timerPaused,
      this.speech.state.timerRemainingMs,
    );
  }

  @Builder
  private quickIslandRows() {
    Column({ space: this.rowSpacing() }) {
      this.morphActorPlayback();
      if (this.speech.state.errorMessage !== undefined && this.speech.state.errorMessage.length > 0) {
        Text(this.speech.state.errorMessage).fontSize(12).lineHeight('16fp')
          .fontColor(readerAppColor('TOK_DANGER', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%').padding({ left: 12, right: 12, top: 8, bottom: 8 });
      }
      Divider().strokeWidth(READER_ISLAND_ROW_DIVIDER_HEIGHT).color(readerAppColor('TOK_LINE', this.appScheme)).margin({ left: 12, right: 12 });
      Stack({ alignContent: Alignment.Center }) {
        ReaderIslandTealSliderRow({
          scheme: this.appScheme,
          label: '语速',
          readout: (this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview).toFixed(2) + '×',
          readoutWidth: 46,
          value: this.ratePreview < 0 ? this.speech.state.rate : this.ratePreview,
          min: READER_TTS_RATE_MIN,
          max: READER_TTS_RATE_MAX,
          step: READER_TTS_RATE_STEP,
          enabledInput: this.canControl(),
          sliderId: 'reader-control-tts-rate-slider',
          accessibleLabel: '朗读语速',
          onSliderChange: (rate: number, mode: SliderChangeMode): void => this.changeRate(rate, mode),
        });
      }.width('100%').constraintSize({ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT });
      Divider().strokeWidth(READER_ISLAND_ROW_DIVIDER_HEIGHT).color(readerAppColor('TOK_LINE', this.appScheme)).margin({ left: 12, right: 12 });
      Stack({ alignContent: Alignment.Center }) {
        ReaderIslandTimerMoreRow({
          scrollable: true,
          scrollStartRevision: this.scrollStartRevision,
          scheme: this.appScheme,
          timerText: this.ttsTimerDisplay(),
          moreText: '音色与更多',
          enabledInput: this.canControl(),
          timerEnabledInput: this.canControl(),
          timerDomainEnabled: true,
          timerAccessibilityLabel: readerTtsTimerControlAccessibilityText(this.ttsTimerDisplay(), true),
          reduceMotion: this.reduceMotion,
          timerButtonId: 'reader-control-tts-timer-cycle',
          moreButtonId: 'reader-control-tts-more-button',
          onCycleTimer: (): void => this.cycleQuickTimer(),
          onOpenMore: (): void => { if (this.canControl()) this.onOpenMore(); },
        });
      }.width('100%').constraintSize({ minHeight: READER_ISLAND_REFINED_ROW_HEIGHT });
    }.width('100%')
      .accessibilityLevel(this.field !== '' || this.sourceDetached ? 'no-hide-descendants' : 'auto');
  }

  build() {
    if (this.sourceOnly !== 'none') {
      this.playback();
    } else {
      Stack() {
        if (this.showFull()) {
          Scroll(this.fullScroller) {
            Column({ space: 8 }) {
              if (!this.moreSheetMode) this.morphActorPlayback();
              if (this.speech.state.errorMessage !== undefined && this.speech.state.errorMessage.length > 0) {
                Text(this.speech.state.errorMessage).fontSize(12).lineHeight('16fp')
                  .fontColor(readerAppColor('TOK_DANGER', this.appScheme)).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
              }
              this.seekAndRate();
              this.timer();
              this.settings();
            }.width('100%').padding({ top: 0, bottom: 12 }).alignItems(HorizontalAlign.Start);
          }.id(this.moreSheetMode ? 'reader-control-module-tts-details' : 'reader-control-module-tts')
            .width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto)
            .edgeEffect(this.moreSheetMode ? EdgeEffect.Spring : EdgeEffect.None)
            .onScrollStart((): void => {
              this.rowPress.cancel();
              this.scrollStartRevision++;
            })
            .onDidScroll((): void => this.updateActor())
            .hitTestBehavior(this.interactionEnabled && !this.sourceDetached ? HitTestMode.Default : HitTestMode.None)
            .accessibilityLevel(this.field !== '' || this.sourceDetached ? 'no-hide-descendants' : 'auto');
        } else {
          ReaderControlQuickModuleFrame({
            moduleId: 'reader-control-module-tts',
            groupId: 'reader-control-tts-content-group',
            availableHeight: this.contentHeight ?? 0,
            scheme: this.appScheme,
            contentHitTest: this.interactionEnabled && !this.sourceDetached ? HitTestMode.Default : HitTestMode.None,
            contentAccessibilityLevel: this.field !== '' || this.sourceDetached ? 'no-hide-descendants' : 'auto',
            scroller: this.quickScroller,
            onScrollStartEvent: (): void => {
              this.rowPress.cancel();
              this.scrollStartRevision++;
            },
            onDidScrollEvent: (): void => this.updateActor(),
            content: (): void => { this.quickIslandRows(); },
          });
        }
      }.width('100%').height(this.moreSheetMode ? '100%' : (this.contentHeight ?? '100%'))
        .bindContentCover(this.field !== '', this.config, {
          modalTransition: ModalTransition.NONE,
          backgroundColor: Color.Transparent,
          enableSafeArea: false,
          onDisappear: (): void => { this.restoreEditorFocus(); },
          onWillDismiss: (action: DismissContentCoverAction): void => {
            if (this.field === 'manage' && action.reason === DismissReason.PRESS_BACK) {
              if (consumeReaderControlKeyboardBack(readerWindowMetrics(), {
                hideTextInput: (): Promise<void> => inputMethod.getController().hideTextInput(),
                onFailure: (): void => { hilog.warn(0x5244, 'Reader', 'TTS manager keyboard dismissal failed'); },
              })) return;
              if (this.deleteCandidate !== undefined) {
                this.cancelDeleteConfirmation();
                return;
              }
            }
            if (!this.busy) { this.closeEditor(); action.dismiss(); }
          },
        });
    }
  }
}
