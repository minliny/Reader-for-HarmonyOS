import type { UIContext } from '@ohos.arkui.UIContext';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { triggerReaderHaptic } from '../../../ui/controls/ReaderTouchHaptic';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderControlDocumentSnapshot, ReaderControlIntentHandler } from './ReaderControlPanelNativeContract';
import type { ReaderControlLocation, ReaderControlTemporaryInputKind } from './ReaderControlSessionState';
import {
  READER_CONTROL_BRIGHTNESS_MAX, READER_CONTROL_BRIGHTNESS_MIN, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, READER_CONTROL_HOME_QUICK_ACTION_HEIGHT,
  READER_CONTROL_HOME_SECTION_GAP, READER_CONTROL_HOME_SHORT_ACTION_HEIGHT, READER_CONTROL_PROGRESS_MAX,
  READER_CONTROL_PROGRESS_MIN, type ReaderControlMotionFrame,
} from './ReaderControlMotionGeometry';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderControlHomeFormProfile, ReaderControlMeasuredProfile } from './ReaderControlMinimumMeasurement';
import {
  createReaderControlProgressSliderState, effectiveReaderControlProgressPercent, reduceReaderControlProgressSlider,
  type ReaderControlProgressSliderState, type ReaderControlSliderMode,
} from '../presentation/ReaderControlSelectionRouting';

type ReaderQuickAction = 'directory' | 'search' | 'replace';

interface ReaderQuickHomeBrightness {
  readonly percent: number;
  readonly automatic: boolean;
}

interface ReaderQuickHomeGeometry {
  readonly layout: () => ReaderControlLayoutSnapshot;
  readonly frame: () => ReaderControlMotionFrame;
  readonly profile: () => ReaderControlMeasuredProfile | undefined;
  readonly scheme: () => string;
  readonly reducedMotion: () => boolean;
  readonly fontScale: () => number;
  readonly frosted: () => boolean;
}

interface ReaderQuickHomeReading {
  readonly document: () => ReaderControlDocumentSnapshot;
  readonly directoryEntries: () => LocalReadingTocEntry[];
  readonly brightness: () => ReaderQuickHomeBrightness;
}

interface ReaderQuickHomeInput {
  readonly openRevision: () => number;
  readonly lifecycle: () => number;
  readonly runtimeTicket: () => number;
  readonly temporaryLayer: () => ReaderControlTemporaryInputKind;
  readonly minimumIdentity: () => string;
  readonly minimumInputReady: () => boolean;
  readonly mounted: () => boolean;
  readonly canUseContent: () => boolean;
  readonly menuVisible: () => boolean;
  readonly pressed: () => string;
  readonly location: () => ReaderControlLocation;
}

interface ReaderQuickHomeEffects {
  readonly uiContext: () => UIContext;
  readonly observePress: (event: TouchEvent, action: string, enabled: boolean) => void;
  readonly captureAction: () => (() => boolean);
  readonly placementChanged: () => void;
  readonly navigateDirectory: () => void;
  readonly navigateSearch: () => void;
  readonly intent: ReaderControlIntentHandler;
}

export interface ReaderControlQuickHomeEnvironment {
  readonly paint: () => ReaderControlQuickHomePaint;
  readonly geometry: ReaderQuickHomeGeometry;
  readonly reading: ReaderQuickHomeReading;
  readonly input: ReaderQuickHomeInput;
  readonly effects: ReaderQuickHomeEffects;
}

@Observed
export class ReaderControlQuickHomePaint {
  @Track progressPreviewPercent: number = -1;
  @Track progressInputRevision: number = 0;
  @Track brightnessPreviewPercent: number = -1;
}

export class ReaderControlQuickHomeOwner {
  readonly host: ReaderControlQuickHomeEnvironment;
  private progress: ReaderControlProgressSliderState = createReaderControlProgressSliderState();
  private progressScope: string = '';
  private brightnessGesture: (() => boolean) | undefined = undefined;
  private brightnessSent: number = -1;

  constructor(host: ReaderControlQuickHomeEnvironment) { this.host = host; }

  holdingPlacement(): boolean {
    return this.host.paint().progressPreviewPercent >= 0 || this.brightnessGesture !== undefined;
  }

  brightnessDragInvalid(): boolean { return this.brightnessGesture?.() === false; }

  guardedAction(action: () => void): () => void {
    const current = this.host.effects.captureAction();
    return (): void => { if (current()) action(); };
  }

  activateQuickAction(action: ReaderQuickAction): void {
    if (!this.progressInputEnabled()) return;
    if (action === 'directory') this.host.effects.navigateDirectory();
    else if (action === 'search') this.host.effects.navigateSearch();
    else {
      this.host.effects.intent({ kind: 'inputActivity' });
      this.host.effects.intent({ kind: 'openReplace' });
    }
  }

  homeContentMinimumHeight(): number {
    return this.homeChapterCardHeight() + this.homeMetric('actionHeight', READER_CONTROL_HOME_QUICK_ACTION_HEIGHT) +
      READER_CONTROL_HOME_SECTION_GAP +
      (this.host.geometry.layout().topBarVisible ? 0 : READER_CONTROL_HOME_SHORT_ACTION_HEIGHT + READER_CONTROL_HOME_SECTION_GAP);
  }

  homeChapterCardHeight(): number {
    return Math.max(READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, this.chapterTitleLaneHeight() +
      this.bookmarkLaneHeight() + this.progressLaneHeight() + TOK_BORDER_W * 2);
  }

  chapterTitleLaneHeight(): number { return Math.max(36, this.homeMetric('chapterTitleHeight', 34)); }

  bookmarkLaneHeight(): number {
    return Math.max(34, this.bookmarkPillHeight() + 6, this.homeMetric('actionLabelHeight', 13) + 12);
  }

  bookmarkPillWidth(): number {
    // Four full-width glyphs at 11fp, plus the icon, gap, and side space.
    return 42 + Math.ceil(44 * Math.max(1, this.host.geometry.fontScale()));
  }

  bookmarkPillHeight(): number {
    return Math.max(24, Math.ceil(15 * Math.max(1, this.host.geometry.fontScale())) + 6);
  }

  progressLaneHeight(): number { return Math.max(36, this.homeMetric('progressHeight', 50) - 14); }

  effectiveProgressPercent(): number {
    return effectiveReaderControlProgressPercent(this.host.paint().progressPreviewPercent, -1,
      this.host.reading.document().progressPercent, READER_CONTROL_PROGRESS_MIN, READER_CONTROL_PROGRESS_MAX);
  }

  progressInputEnabled(forAppearance: boolean = false): boolean {
    return this.host.input.mounted() && this.host.input.location().level === 'home' && this.host.input.canUseContent() &&
      (this.host.input.temporaryLayer() === '' || (forAppearance && this.host.input.temporaryLayer() === 'moreMenu')) &&
      (forAppearance || !this.host.input.menuVisible());
  }

  invalidateProgressInput(): void {
    const held = this.host.paint().progressPreviewPercent >= 0;
    this.host.paint().progressInputRevision++;
    this.host.paint().progressPreviewPercent = -1;
    this.progress = createReaderControlProgressSliderState();
    if (held) this.host.effects.placementChanged();
  }

  syncProgressInput(): void {
    const input = this.host.input;
    const scope = JSON.stringify([input.lifecycle(), input.openRevision(), input.runtimeTicket(), this.progressInputEnabled()]);
    if (scope === this.progressScope) return;
    this.progressScope = scope;
    this.invalidateProgressInput();
    if (!this.brightnessInputEnabled()) this.cancelBrightnessDrag();
  }

  private sliderMode(mode: SliderChangeMode): ReaderControlSliderMode {
    if (mode === SliderChangeMode.Begin) return 'begin';
    if (mode === SliderChangeMode.Moving) return 'moving';
    if (mode === SliderChangeMode.End) return 'end';
    if (mode === SliderChangeMode.Click) return 'click';
    return 'other';
  }

  progressChangeHandler(presentedRevision: number): (value: number, mode: SliderChangeMode) => void {
    return (value: number, mode: SliderChangeMode): void => {
      if (presentedRevision !== this.host.paint().progressInputRevision || !this.progressInputEnabled()) return;
      const step = reduceReaderControlProgressSlider(this.progress, value, this.sliderMode(mode),
        READER_CONTROL_PROGRESS_MIN, READER_CONTROL_PROGRESS_MAX);
      this.progress = step.state;
      this.host.paint().progressPreviewPercent = step.state.previewPercent;
      if (step.inputActivity) this.host.effects.intent({ kind: 'inputActivity' });
      if (step.commitPercent !== undefined) this.host.effects.intent({ kind: 'progressChange', percent: step.commitPercent });
      this.host.effects.placementChanged();
    };
  }

  brightnessInputEnabled(): boolean {
    return this.host.input.mounted() && this.host.input.canUseContent() && this.host.input.temporaryLayer() === '' &&
      !this.host.input.menuVisible() && this.host.geometry.frame().brightness.opacity > 0;
  }

  effectiveBrightnessPercent(): number {
    const preview = this.host.paint().brightnessPreviewPercent;
    const value = preview >= 0 ? preview : this.host.reading.brightness().percent;
    return Math.min(READER_CONTROL_BRIGHTNESS_MAX, Math.max(READER_CONTROL_BRIGHTNESS_MIN, value));
  }

  toggleAutomaticBrightness(): void {
    if (!this.brightnessInputEnabled()) return;
    this.cancelBrightnessDrag();
    triggerReaderHaptic('tap', this.host.geometry.reducedMotion());
    this.host.effects.intent({ kind: 'brightnessAuto' });
  }

  onBrightnessConfirmed(): void {
    if (this.brightnessGesture === undefined) this.host.paint().brightnessPreviewPercent = -1;
  }

  cancelBrightnessDrag(): void {
    const gesture = this.brightnessGesture;
    if (gesture === undefined) return;
    this.brightnessGesture = undefined;
    this.brightnessSent = -1;
    if (gesture()) this.host.effects.intent({ kind: 'brightnessCancel' });
    else this.host.paint().brightnessPreviewPercent = -1;
    this.host.effects.placementChanged();
  }

  changeBrightness(value: number, mode: SliderChangeMode): void {
    if (!this.brightnessInputEnabled() || !Number.isFinite(value) || this.brightnessDragInvalid()) {
      this.cancelBrightnessDrag();
      return;
    }
    if (mode === SliderChangeMode.Begin && this.brightnessGesture === undefined) {
      this.brightnessGesture = this.host.effects.captureAction();
      this.host.effects.intent({ kind: 'inputActivity' });
    }
    const percent = Math.round(Math.min(READER_CONTROL_BRIGHTNESS_MAX, Math.max(READER_CONTROL_BRIGHTNESS_MIN, value)));
    if (percent !== this.brightnessSent) {
      if (percent === READER_CONTROL_BRIGHTNESS_MIN || percent === READER_CONTROL_BRIGHTNESS_MAX)
        triggerReaderHaptic('boundary', this.host.geometry.reducedMotion());
      this.brightnessSent = percent;
      this.host.paint().brightnessPreviewPercent = percent;
      this.host.effects.intent({ kind: 'brightnessChange', percent });
    }
    if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) {
      this.brightnessGesture = undefined;
      this.brightnessSent = -1;
    }
    this.host.effects.placementChanged();
  }

  canStepChapter(delta: number): boolean {
    if (this.host.reading.document().readableChapterPosition >= 0) {
      const target = this.host.reading.document().readableChapterPosition + delta;
      return target >= 0 && target < this.host.reading.document().totalChapters;
    }
    for (let position = 0; position < this.host.reading.directoryEntries().length; position += 1) {
      if (this.host.reading.directoryEntries()[position].index !== this.host.reading.document().chapterIndex) continue;
      for (let target = position + delta; target >= 0 && target < this.host.reading.directoryEntries().length; target += delta) {
        if (this.host.reading.directoryEntries()[target].navigable !== false) return true;
      }
      return false;
    }
    return false;
  }

  quickActionIcon(icon: string): string {
    if (this.host.geometry.scheme() === 'night') {
      if (icon === 'rc_search') return 'rc_search_theme_night';
      if (icon === 'rc_list') return 'rc_list_theme_night';
      if (icon === 'rc_replace') return 'rc_replace_theme_night';
    }
    return icon;
  }

  homeMetric(name: 'chapterTitleHeight' | 'chapterRowHeight' | 'progressHeight' | 'percentWidth' |
    'actionLabelHeight' | 'actionHeight' | 'minimumHeight', fallback: number): number {
    const profile = this.host.geometry.profile();
    if (profile?.quick === undefined || profile.full === undefined) return fallback;
    const p = this.host.geometry.frame().progress;
    const quick = this.homeProfileMetric(profile.quick, name);
    return quick + (this.homeProfileMetric(profile.full, name) - quick) * p;
  }

  private homeProfileMetric(profile: ReaderControlHomeFormProfile, name: string): number {
    if (name === 'chapterTitleHeight') return profile.chapterTitleHeight;
    if (name === 'chapterRowHeight') return profile.chapterRowHeight;
    if (name === 'progressHeight') return profile.progressHeight;
    if (name === 'percentWidth') return profile.percentWidth;
    if (name === 'actionLabelHeight') return profile.actionLabelHeight;
    if (name === 'actionHeight') return profile.actionHeight;
    return profile.minimumHeight;
  }
}

interface ReaderQuickHomeProps { readonly quick: ReaderControlQuickHomeOwner; }

interface ReaderQuickActionProps extends ReaderQuickHomeProps {
  readonly action: ReaderQuickAction;
  readonly icon: string;
  readonly title: string;
}

@Builder
function ReaderQuickActionButton($$: ReaderQuickActionProps) {
  Button({ type: ButtonType.Normal, stateEffect: true }) {
    Column({ space: 4 }) {
      Image($r(`app.media.${$$.quick.quickActionIcon($$.icon)}`)).width(24).height(24)
      Text($$.title).fontSize(13).fontColor(readerAppColor('TOK_READ_INK', $$.quick.host.geometry.scheme()))
    }.justifyContent(FlexAlign.Center)
  }.layoutWeight(1).height('100%').padding(0).backgroundColor(Color.Transparent).borderRadius(8)
    .id('reader-control-entry-' + $$.action).accessibilityText($$.title)
    .enabled($$.quick.progressInputEnabled(true))
    .onClick($$.quick.guardedAction((): void => $$.quick.activateQuickAction($$.action)));
}

@Builder
export function ReaderControlQuickHomeActions($$: ReaderQuickHomeProps) {
  Row({ space: 8 }) {
    ReaderQuickActionButton({ quick: $$.quick, icon: 'rc_list', title: '目录', action: 'directory' });
    ReaderQuickActionButton({ quick: $$.quick, icon: 'rc_search', title: '搜索', action: 'search' });
    ReaderQuickActionButton({ quick: $$.quick, icon: 'rc_replace', title: '替换', action: 'replace' });
  }.width('100%').height($$.quick.homeMetric('actionHeight', READER_CONTROL_HOME_QUICK_ACTION_HEIGHT))
    .padding({ left: 8, right: 8 }).attributeModifier(new ReaderPanelFrame('reader-card', $$.quick.host.geometry.scheme()));
}

@Builder
export function ReaderControlBrightnessRail($$: ReaderQuickHomeProps) {
  Column({ space: 4 }) {
    Text('☀').fontSize(16).fontColor(readerAppColor('TOK_READ_INK', $$.quick.host.geometry.scheme()));
    Slider({ value: $$.quick.effectiveBrightnessPercent(), min: READER_CONTROL_BRIGHTNESS_MIN,
      max: READER_CONTROL_BRIGHTNESS_MAX, step: 1, direction: Axis.Vertical, reverse: true })
      .layoutWeight(1).width(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH)
      .accessibilityText('阅读亮度').enabled($$.quick.brightnessInputEnabled())
      .onChange((value: number, mode: SliderChangeMode): void => $$.quick.changeBrightness(value, mode))
      .onTouch((event: TouchEvent): void => { if (event.type === TouchType.Cancel) $$.quick.cancelBrightnessDrag(); });
    Button('A').width(36).height(34).backgroundColor(Color.Transparent)
      .fontColor(readerAppColor($$.quick.host.reading.brightness().automatic ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK',
        $$.quick.host.geometry.scheme()))
      .accessibilityText('A').accessibilityDescription('跟随系统亮度')
      .accessibilitySelected($$.quick.host.reading.brightness().automatic).opacity($$.quick.host.reading.brightness().automatic ? 1 : .72)
      .enabled($$.quick.brightnessInputEnabled()).onClick($$.quick.guardedAction((): void => $$.quick.toggleAutomaticBrightness()));
  }.width(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH).height($$.quick.host.geometry.frame().brightness.height)
    .padding({ top: 7, bottom: 4 }).clip(true)
    .backgroundColor(readerFrostedInnerSurfaceColor('card', $$.quick.host.geometry.scheme())).borderRadius(18);
}
