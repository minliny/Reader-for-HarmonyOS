import curves from '@ohos.curves';
import type { UIContext } from '@ohos.arkui.UIContext';
import {
  readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale,
} from '../../../ui/foundation/ReaderPressMotion';
import { ReaderAccessibilityActions } from '../../../ui/controls/ReaderAccessibilityActions';
import { triggerReaderHaptic } from '../../../ui/controls/ReaderTouchHaptic';
import { readerFrostedInnerSurfaceColor, readerSurfaceLayerSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { TYPE_READER_CONTROL_CHAPTER_TITLE, TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL }
  from '../../../ui/foundation/ReaderTypography';
import {
  readerControlCanSeekProgress,
  readerControlCanStepChapter,
  type ReaderControlIntentHandler,
  type ReaderControlLocation,
  type ReaderControlTemporaryInputKind,
} from '../presentation/ReaderControlState';
import {
  READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT,
  READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH,
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
  READER_CONTROL_BRIGHTNESS_CONTROL_GAP,
  READER_CONTROL_BRIGHTNESS_ICON_SIZE,
  READER_CONTROL_BRIGHTNESS_ICON_TOP,
  READER_CONTROL_BRIGHTNESS_MAX,
  READER_CONTROL_BRIGHTNESS_MIN,
  READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH,
  READER_CONTROL_BRIGHTNESS_TRACK_WIDTH,
  READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT,
  READER_CONTROL_HOME_QUICK_ACTION_HEIGHT,
  READER_CONTROL_HOME_SECTION_GAP,
  READER_CONTROL_HOME_SHORT_ACTION_HEIGHT,
  READER_CONTROL_PROGRESS_MAX,
  READER_CONTROL_PROGRESS_MIN,
  readerControlBrightnessAutoHitRegion,
  readerControlBrightnessAutoMarginTop,
  readerControlBrightnessTrackHeight,
} from './ReaderControlLayout';
import {
  createReaderControlProgressSliderState, effectiveReaderControlProgressPercent, reduceReaderControlProgressSlider,
  type ReaderControlProgressSliderState, type ReaderControlSliderMode,
} from '../presentation/ReaderControlSelectionRouting';

type ReaderQuickAction = 'directory' | 'search' | 'replace';

interface ReaderQuickHomeBrightness {
  readonly percent: number;
  readonly automatic: boolean;
}

interface ReaderQuickHomeBrightnessFrame {
  readonly height: number;
  readonly opacity: number;
}

interface ReaderQuickHomeDocument {
  readonly progressPercent: number;
  readonly chapterIndex: number;
  readonly readableChapterPosition: number;
  readonly totalChapters: number;
}

interface ReaderQuickHomeDirectoryEntry {
  readonly index: number;
  readonly navigable?: boolean;
}

interface ReaderQuickHomeGeometry {
  readonly topBarVisible: () => boolean;
  readonly brightnessFrame: () => ReaderQuickHomeBrightnessFrame;
  readonly scheme: () => string;
  readonly reducedMotion: () => boolean;
  readonly fontScale: () => number;
  readonly frosted: () => boolean;
}

interface ReaderQuickHomeReading {
  readonly document: () => ReaderQuickHomeDocument;
  readonly directoryEntries: () => readonly ReaderQuickHomeDirectoryEntry[];
  readonly brightness: () => ReaderQuickHomeBrightness;
}

interface ReaderQuickHomeInput {
  readonly openRevision: () => number;
  readonly lifecycle: () => number;
  readonly runtimeTicket: () => number;
  readonly temporaryLayer: () => ReaderControlTemporaryInputKind;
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

const READER_BRIGHTNESS_SUN_RAY_ANGLES: number[] = [0, 45, 90, 135, 180, 225, 270, 315];

interface ReaderBrightnessSunVisual {
  readonly coreDiameterVp: number;
  readonly coreBorderWidthVp: number;
  readonly rayLengthVp: number;
  readonly rayThicknessVp: number;
  readonly rayCenterRadiusVp: number;
  readonly rayOpacity: number;
  readonly rayRotationDeg: number;
  readonly warmMix: number;
}

function sampleBrightnessSunVisual(percent: number, reducedMotion: boolean): ReaderBrightnessSunVisual {
  const span = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
  const t = span <= 0 ? 0 : Math.max(0, Math.min(1, (percent - READER_CONTROL_BRIGHTNESS_MIN) / span));
  return {
    coreDiameterVp: 5.6 + t * 2.6,
    coreBorderWidthVp: 1.4 + t * 0.35,
    rayLengthVp: 1.2 + t * 2.6,
    rayThicknessVp: 1.4 + t * 0.5,
    rayCenterRadiusVp: 4.9 + t * 2.7,
    rayOpacity: 0.35 + t * 0.65,
    rayRotationDeg: reducedMotion ? 0 : t * 90,
    warmMix: t,
  };
}

function lerpBrightnessHexColor(fromHex: string, toHex: string, t: number): string {
  const parse = (hex: string): number[] | undefined => {
    if (!hex.startsWith('#')) return undefined;
    const body = hex.slice(1);
    if (body.length === 8 && /^[0-9a-fA-F]{8}$/.test(body)) {
      return [parseInt(body.slice(0, 2), 16), parseInt(body.slice(2, 4), 16), parseInt(body.slice(4, 6), 16), parseInt(body.slice(6, 8), 16)];
    }
    if (body.length === 6 && /^[0-9a-fA-F]{6}$/.test(body)) {
      return [255, parseInt(body.slice(0, 2), 16), parseInt(body.slice(2, 4), 16), parseInt(body.slice(4, 6), 16)];
    }
    return undefined;
  };
  const from = parse(fromHex);
  const to = parse(toHex);
  if (from === undefined || to === undefined) return toHex;
  const mix = Math.max(0, Math.min(1, t));
  const hexByte = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
  return `#${hexByte(from[0] + (to[0] - from[0]) * mix)}${hexByte(from[1] + (to[1] - from[1]) * mix)}${hexByte(from[2] + (to[2] - from[2]) * mix)}${hexByte(from[3] + (to[3] - from[3]) * mix)}`;
}

@Observed
export class ReaderControlQuickHomePaint {
  @Track progressPreviewPercent: number = -1;
  @Track progressInputRevision: number = 0;
  @Track brightnessPreviewPercent: number = -1;
  @Track brightnessActive: boolean = false;
  @Track brightnessDragging: boolean = false;
  @Track brightnessOverscrollScaleX: number = 1;
  @Track brightnessOverscrollScaleY: number = 1;
  @Track brightnessOverscrollShiftY: number = 0;
  @Track brightnessAutoPressed: boolean = false;
  @Track brightnessAutoImpulseScale: number = 1;
  @Track brightnessAutoRingSize: number = READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE;
  @Track brightnessAutoRingOpacity: number = 0;
}

export class ReaderControlQuickHomeOwner {
  readonly host: ReaderControlQuickHomeEnvironment;
  private progress: ReaderControlProgressSliderState = createReaderControlProgressSliderState();
  private progressScope: string = '';
  private brightnessGesture: (() => boolean) | undefined = undefined;
  private brightnessSent: number = -1;
  private brightnessDragStartPercent: number = READER_CONTROL_BRIGHTNESS_MAX;
  private brightnessLastBoundaryEdge: 'none' | 'min' | 'max' = 'none';
  private brightnessAutoPointer: number = -1;
  private brightnessAutoImpulseGeneration: number = 0;
  private brightnessAutoRingGeneration: number = 0;

  constructor(host: ReaderControlQuickHomeEnvironment) { this.host = host; }

  holdingPlacement(): boolean {
    return this.host.paint().progressPreviewPercent >= 0 || this.brightnessGesture !== undefined;
  }

  brightnessDragInvalid(): boolean { return this.brightnessGesture?.() === false; }

  guardedAction(action: () => void): () => void {
    const current = this.host.effects.captureAction();
    return (): void => { if (current()) action(); };
  }

  guardedGesture(action: (event: GestureEvent) => void): (event: GestureEvent) => void {
    const current = this.host.effects.captureAction();
    return (event: GestureEvent): void => { if (current()) action(event); };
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
      (this.host.geometry.topBarVisible() ? 0 : READER_CONTROL_HOME_SHORT_ACTION_HEIGHT + READER_CONTROL_HOME_SECTION_GAP);
  }

  homeChapterCardHeight(): number {
    return Math.max(READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, this.chapterTitleLaneHeight() +
      this.bookmarkLaneHeight() + this.progressLaneHeight() + TOK_BORDER_W * 2);
  }

  chapterTitleHeight(): number {
    return Math.ceil((TYPE_READER_CONTROL_CHAPTER_TITLE.lineHeightFp ?? TYPE_READER_CONTROL_CHAPTER_TITLE.fontSizeFp) *
      Math.max(1, this.host.geometry.fontScale()));
  }

  chapterTitleLaneHeight(): number {
    const scale = Math.max(1, this.host.geometry.fontScale());
    return Math.max(scale > 1 ? 44 : 36,
      Math.ceil((TYPE_READER_CONTROL_CHAPTER_TITLE.lineHeightFp ?? TYPE_READER_CONTROL_CHAPTER_TITLE.fontSizeFp) * scale) + 10);
  }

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

  progressLaneHeight(): number {
    const scale = Math.max(1, this.host.geometry.fontScale());
    return Math.max(scale > 1 ? 44 : 36, Math.ceil(15 * scale) + 14);
  }

  menuOccludesActions(): boolean {
    return this.host.input.menuVisible() || this.host.input.temporaryLayer() !== '';
  }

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
    if (!this.brightnessInputEnabled()) {
      this.brightnessAutoPointer = -1;
      this.host.paint().brightnessAutoPressed = false;
      this.cancelBrightnessDrag();
    }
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
      if (presentedRevision !== this.host.paint().progressInputRevision || !this.progressInputEnabled() ||
        !this.canSeekProgress()) return;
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
      !this.host.input.menuVisible() && this.host.geometry.brightnessFrame().opacity > 0;
  }

  effectiveBrightnessPercent(): number {
    const preview = this.host.paint().brightnessPreviewPercent;
    const value = preview >= 0 ? preview : this.host.reading.brightness().percent;
    return Math.min(READER_CONTROL_BRIGHTNESS_MAX, Math.max(READER_CONTROL_BRIGHTNESS_MIN, value));
  }

  toggleAutomaticBrightness(): void {
    if (!this.brightnessInputEnabled()) return;
    const prevAuto = this.host.reading.brightness().automatic;
    this.cancelBrightnessDrag();
    triggerReaderHaptic('tap', this.host.geometry.reducedMotion());
    this.host.effects.intent({ kind: 'brightnessAuto' });
    this.playBrightnessAutoFeedback(!prevAuto);
  }

  private playBrightnessAutoFeedback(nextAutomatic: boolean): void {
    if (this.host.geometry.reducedMotion() || !this.host.input.mounted()) return;
    const paint = this.host.paint();
    const peak = nextAutomatic ? 1.14 : 0.86;
    const gen = ++this.brightnessAutoImpulseGeneration;
    let context: UIContext;
    try {
      context = this.host.effects.uiContext();
      context.animateTo({
        duration: 120,
        curve: Curve.EaseOut,
        onFinish: (): void => {
          if (!this.host.input.mounted() || gen !== this.brightnessAutoImpulseGeneration) return;
          try {
            context.animateTo({ curve: curves.springMotion(0.32, 0.78) }, (): void => { paint.brightnessAutoImpulseScale = 1; });
          } catch (_err) {
            // Spring return falls back to snap.
            paint.brightnessAutoImpulseScale = 1;
          }
        },
      }, (): void => { paint.brightnessAutoImpulseScale = peak; });
    } catch (_err) {
      // UIContext may already be detached.
      paint.brightnessAutoImpulseScale = 1;
      return;
    }
    if (!nextAutomatic) return;
    const visualSize = this.brightnessAutoVisualSize();
    const targetDiameter = Math.min(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - 4, Math.max(visualSize, 34));
    if (targetDiameter <= visualSize) return;
    const ringGen = ++this.brightnessAutoRingGeneration;
    paint.brightnessAutoRingSize = visualSize;
    paint.brightnessAutoRingOpacity = 0.5;
    try {
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.host.input.mounted() || ringGen !== this.brightnessAutoRingGeneration) return;
        try {
          context.animateTo({
            duration: 400,
            curve: Curve.FastOutSlowIn,
            onFinish: (): void => { if (ringGen === this.brightnessAutoRingGeneration) paint.brightnessAutoRingOpacity = 0; },
          }, (): void => { paint.brightnessAutoRingSize = targetDiameter; paint.brightnessAutoRingOpacity = 0; });
        } catch (_err) {
          // Ring fade falls back immediately.
          paint.brightnessAutoRingOpacity = 0;
        }
      }));
    } catch (_err) {
      // PostFrame unavailable.
      paint.brightnessAutoRingOpacity = 0;
    }
  }

  onBrightnessConfirmed(): void {
    if (this.brightnessGesture === undefined) this.host.paint().brightnessPreviewPercent = -1;
  }

  private resetBrightnessMotion(animate: boolean = false): void {
    const paint = this.host.paint();
    paint.brightnessActive = false;
    paint.brightnessDragging = false;
    this.brightnessLastBoundaryEdge = 'none';
    const hasOverscroll = paint.brightnessOverscrollScaleX !== 1 ||
      paint.brightnessOverscrollScaleY !== 1 || paint.brightnessOverscrollShiftY !== 0;
    if (animate && hasOverscroll && !this.host.geometry.reducedMotion() && this.host.input.mounted()) {
      try {
        this.host.effects.uiContext().animateTo({ curve: curves.springMotion(0.32, 0.78) }, (): void => {
          paint.brightnessOverscrollScaleX = 1;
          paint.brightnessOverscrollScaleY = 1;
          paint.brightnessOverscrollShiftY = 0;
        });
        return;
      } catch (_err) {
        // Fall through to immediate reset when UIContext is detached.
      }
    }
    paint.brightnessOverscrollScaleX = 1;
    paint.brightnessOverscrollScaleY = 1;
    paint.brightnessOverscrollShiftY = 0;
  }

  cancelBrightnessDrag(): void {
    const gesture = this.brightnessGesture;
    this.resetBrightnessMotion(true);
    if (gesture === undefined) return;
    this.brightnessGesture = undefined;
    this.brightnessSent = -1;
    if (gesture()) this.host.effects.intent({ kind: 'brightnessCancel' });
    else this.host.paint().brightnessPreviewPercent = -1;
    this.host.effects.placementChanged();
  }

  observeBrightnessTrackTouch(event: TouchEvent): void {
    if (event.type === TouchType.Down) {
      if (this.brightnessInputEnabled()) this.host.paint().brightnessActive = true;
      else if (this.brightnessGesture === undefined) this.host.paint().brightnessActive = false;
      return;
    }
    if (event.type === TouchType.Up || event.type === TouchType.Cancel || !this.brightnessInputEnabled()) {
      if (this.brightnessGesture === undefined) this.host.paint().brightnessActive = false;
    }
  }

  observeBrightnessAutoTouch(event: TouchEvent): void {
    this.brightnessAutoPointer = readerPressPointer(event, this.brightnessAutoPointer, this.brightnessInputEnabled());
    const nextPressed = this.brightnessAutoPointer >= 0;
    const paint = this.host.paint();
    if (nextPressed === paint.brightnessAutoPressed) return;
    if (this.host.geometry.reducedMotion() || !this.host.input.mounted()) {
      paint.brightnessAutoPressed = nextPressed;
      return;
    }
    try {
      this.host.effects.uiContext().animateTo({ curve: curves.responsiveSpringMotion() }, (): void => {
        paint.brightnessAutoPressed = nextPressed;
      });
    } catch (_err) {
      // Touch release settles directly when context detaches.
      paint.brightnessAutoPressed = nextPressed;
    }
  }

  brightnessAutoVisualSize(): number {
    return Math.max(READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
      Math.ceil(16 * Math.max(1, this.host.geometry.fontScale())) + 4);
  }

  brightnessAutoHitHeight(): number {
    return Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, this.brightnessAutoVisualSize());
  }

  brightnessAutoMarginTop(): number {
    return readerControlBrightnessAutoMarginTop(this.brightnessAutoVisualSize(), this.brightnessAutoHitHeight());
  }

  brightnessContentHeight(): number {
    return Math.max(0, this.host.geometry.brightnessFrame().height);
  }

  brightnessTrackHeight(): number {
    return Math.max(0, readerControlBrightnessTrackHeight(this.brightnessContentHeight(), this.brightnessAutoVisualSize()));
  }

  brightnessTrackVisualWidth(): number {
    return (this.host.paint().brightnessActive || this.host.paint().brightnessDragging) && !this.host.geometry.reducedMotion()
      ? 14 : READER_CONTROL_BRIGHTNESS_TRACK_WIDTH;
  }

  brightnessFillHeight(): number {
    const span = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
    const norm = span <= 0 ? 0 : Math.max(0, Math.min(1, (this.effectiveBrightnessPercent() - READER_CONTROL_BRIGHTNESS_MIN) / span));
    return this.brightnessTrackHeight() * norm;
  }

  brightnessSunVisual(): ReaderBrightnessSunVisual {
    return sampleBrightnessSunVisual(this.effectiveBrightnessPercent(), this.host.geometry.reducedMotion());
  }

  brightnessSunColor(): string {
    const scheme = this.host.geometry.scheme();
    const muted = readerAppColor('TOK_READ_MUTED', scheme);
    const primary = readerAppColor('TOK_READ_PRIMARY', scheme);
    const t = this.brightnessSunVisual().warmMix;
    return lerpBrightnessHexColor(muted, primary, t);
  }

  brightnessAutoScale(): number {
    if (this.host.geometry.reducedMotion()) return 1;
    if (this.host.paint().brightnessAutoPressed) return 0.88;
    const s = this.host.paint().brightnessAutoImpulseScale;
    return Number.isFinite(s) && s > 0 ? s : 1;
  }

  brightnessAutoInkColor(): string {
    return readerAppColor(this.host.reading.brightness().automatic ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.host.geometry.scheme());
  }

  brightnessAutoSurfaceColor(): string {
    const scheme = this.host.geometry.scheme();
    if (this.host.reading.brightness().automatic) {
      return readerAppColor('TOK_READ_CIRCLE', scheme);
    }
    return this.host.geometry.frosted()
      ? readerFrostedInnerSurfaceColor('elevated', scheme)
      : readerAppColor('TOK_READ_ELEVATED', scheme);
  }

  brightnessAutoBorderColor(): string {
    return readerAppColor(
      this.host.reading.brightness().automatic ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE',
      this.host.geometry.scheme(),
    );
  }

  beginBrightnessDrag(): void {
    if (!this.brightnessInputEnabled()) return;
    if (this.brightnessGesture === undefined) {
      this.brightnessGesture = this.host.effects.captureAction();
      this.host.effects.intent({ kind: 'inputActivity' });
    }
    this.brightnessDragStartPercent = this.effectiveBrightnessPercent();
    this.host.paint().brightnessActive = true;
    this.host.paint().brightnessDragging = true;
    this.host.effects.placementChanged();
  }

  updateBrightnessDrag(offsetY: number): void {
    if (!this.brightnessInputEnabled() || !Number.isFinite(offsetY) || this.brightnessDragInvalid()) {
      this.cancelBrightnessDrag();
      return;
    }
    const trackH = this.brightnessTrackHeight();
    if (trackH <= 0) return;
    const range = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
    const raw = this.brightnessDragStartPercent - (offsetY / trackH) * range;
    if (!this.host.geometry.reducedMotion()) {
      if (raw > READER_CONTROL_BRIGHTNESS_MAX) {
        const norm = Math.tanh((((raw - READER_CONTROL_BRIGHTNESS_MAX) / range) * trackH) / 56);
        this.host.paint().brightnessOverscrollScaleX = 1 - norm * 0.03;
        this.host.paint().brightnessOverscrollScaleY = 1 + norm * 0.04;
        this.host.paint().brightnessOverscrollShiftY = -norm * 4.5;
        if (this.brightnessLastBoundaryEdge !== 'max') {
          this.brightnessLastBoundaryEdge = 'max';
          triggerReaderHaptic('boundary', false);
        }
      } else if (raw < READER_CONTROL_BRIGHTNESS_MIN) {
        const norm = Math.tanh((((READER_CONTROL_BRIGHTNESS_MIN - raw) / range) * trackH) / 56);
        this.host.paint().brightnessOverscrollScaleX = 1 - norm * 0.03;
        this.host.paint().brightnessOverscrollScaleY = 1 + norm * 0.04;
        this.host.paint().brightnessOverscrollShiftY = norm * 4.5;
        if (this.brightnessLastBoundaryEdge !== 'min') {
          this.brightnessLastBoundaryEdge = 'min';
          triggerReaderHaptic('boundary', false);
        }
      } else {
        this.brightnessLastBoundaryEdge = 'none';
        this.host.paint().brightnessOverscrollScaleX = 1;
        this.host.paint().brightnessOverscrollScaleY = 1;
        this.host.paint().brightnessOverscrollShiftY = 0;
      }
    }
    const percent = Math.round(Math.min(READER_CONTROL_BRIGHTNESS_MAX, Math.max(READER_CONTROL_BRIGHTNESS_MIN, raw)));
    if (percent !== this.brightnessSent) {
      this.brightnessSent = percent;
      this.host.paint().brightnessPreviewPercent = percent;
      this.host.effects.intent({ kind: 'brightnessChange', percent });
    }
    this.host.effects.placementChanged();
  }

  finishBrightnessDrag(offsetY: number): void {
    if (this.brightnessGesture !== undefined && this.brightnessInputEnabled() && Number.isFinite(offsetY)) {
      this.updateBrightnessDrag(offsetY);
    }
    this.brightnessGesture = undefined;
    this.brightnessSent = -1;
    this.resetBrightnessMotion(true);
    this.host.effects.placementChanged();
  }

  commitBrightnessTap(event: GestureEvent): void {
    if (!this.brightnessInputEnabled() || event.fingerList.length === 0) return;
    this.resetBrightnessMotion();
    const localY = event.fingerList[0].localY;
    const trackH = this.brightnessTrackHeight();
    if (!Number.isFinite(localY) || trackH <= 0) return;
    const clampedY = Math.max(0, Math.min(trackH, localY));
    const range = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
    const value = READER_CONTROL_BRIGHTNESS_MIN + (1 - clampedY / trackH) * range;
    const next = Math.round(Math.min(READER_CONTROL_BRIGHTNESS_MAX, Math.max(READER_CONTROL_BRIGHTNESS_MIN, value)));
    if (next === READER_CONTROL_BRIGHTNESS_MIN || next === READER_CONTROL_BRIGHTNESS_MAX) {
      triggerReaderHaptic('boundary', this.host.geometry.reducedMotion());
    } else if (this.host.reading.brightness().automatic) {
      triggerReaderHaptic('tap', this.host.geometry.reducedMotion());
    }
    this.host.effects.intent({ kind: 'brightnessChange', percent: next });
  }

  stepBrightness(delta: number): void {
    if (!this.brightnessInputEnabled()) return;
    const next = Math.round(Math.min(READER_CONTROL_BRIGHTNESS_MAX,
      Math.max(READER_CONTROL_BRIGHTNESS_MIN, this.effectiveBrightnessPercent() + delta * 10)));
    this.host.effects.intent({ kind: 'inputActivity' });
    if (next === READER_CONTROL_BRIGHTNESS_MIN || next === READER_CONTROL_BRIGHTNESS_MAX) {
      triggerReaderHaptic('boundary', this.host.geometry.reducedMotion());
    } else {
      triggerReaderHaptic('tap', this.host.geometry.reducedMotion());
    }
    this.host.effects.intent({ kind: 'brightnessChange', percent: next });
  }

  canSeekProgress(): boolean {
    return readerControlCanSeekProgress(
      this.host.reading.document(),
      this.host.reading.directoryEntries(),
    );
  }

  canStepChapter(delta: number): boolean {
    return readerControlCanStepChapter(
      this.host.reading.document(),
      this.host.reading.directoryEntries(),
      delta,
    );
  }

  homeMetric(name: 'chapterTitleHeight' | 'chapterRowHeight' | 'progressHeight' | 'percentWidth' |
    'actionLabelHeight' | 'actionHeight' | 'minimumHeight', fallback: number): number {
    const scale = Math.max(1, this.host.geometry.fontScale());
    if (name === 'chapterTitleHeight' || name === 'actionLabelHeight' || name === 'percentWidth') {
      return Math.ceil(fallback * scale);
    }
    return fallback;
  }
}

interface ReaderQuickHomeProps { readonly quick: ReaderControlQuickHomeOwner; }

interface ReaderQuickActionProps extends ReaderQuickHomeProps {
  readonly action: ReaderQuickAction;
  readonly title: string;
}

function readerQuickActionSymbol(action: ReaderQuickAction): Resource {
  if (action === 'search') return readerUiSymbol('search');
  if (action === 'replace') return readerUiSymbol('replace');
  return readerUiSymbol('directory');
}

@Builder
function ReaderQuickActionButton($$: ReaderQuickActionProps) {
  Button({ type: ButtonType.Normal, stateEffect: false }) {
    Column({ space: 4 }) {
      ReaderSymbolIcon({
        symbol: readerQuickActionSymbol($$.action), iconSize: 22,
        iconColor: readerAppColor('TOK_READ_INK', $$.quick.host.geometry.scheme()),
      });
      Text($$.title)
        .fontFamily(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontFamily)
        .fontWeight(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontWeight)
        .fontSize(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontSizeFp)
        .lineHeight(`${TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.lineHeightFp}fp`)
        .fontColor(readerAppColor('TOK_READ_INK', $$.quick.host.geometry.scheme()))
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }.justifyContent(FlexAlign.Center)
      .scale(readerPressScale($$.quick.host.input.pressed() === $$.action, $$.quick.host.geometry.reducedMotion()))
      .opacity(readerPressOpacity($$.quick.host.input.pressed() === $$.action, $$.quick.host.geometry.reducedMotion()))
      .accessibilityLevel('no-hide-descendants');
  }.layoutWeight(1).height('100%').padding(0).backgroundColor(Color.Transparent).borderRadius(10)
    .id('reader-control-entry-' + $$.action)
    .accessibilityGroup(true)
    .accessibilityText($$.title)
    .accessibilityLevel($$.quick.menuOccludesActions() ? 'no-hide-descendants' : 'auto')
    .hitTestBehavior(!$$.quick.menuOccludesActions() && $$.quick.progressInputEnabled() ? HitTestMode.Default : HitTestMode.None)
    .onTouch((event: TouchEvent): void => $$.quick.host.effects.observePress(event, $$.action, $$.quick.progressInputEnabled()))
    .onClick($$.quick.guardedAction((): void => $$.quick.activateQuickAction($$.action)));
}

@Builder
export function ReaderControlQuickHomeActions($$: ReaderQuickHomeProps) {
  Row({ space: 8 }) {
    ReaderQuickActionButton({ quick: $$.quick, title: '目录', action: 'directory' });
    ReaderQuickActionButton({ quick: $$.quick, title: '搜索', action: 'search' });
    ReaderQuickActionButton({ quick: $$.quick, title: '替换', action: 'replace' });
  }.width('100%').height($$.quick.homeMetric('actionHeight', READER_CONTROL_HOME_QUICK_ACTION_HEIGHT))
    .padding({ left: 8, right: 8 })
    .accessibilityLevel($$.quick.menuOccludesActions() ? 'no-hide-descendants' : 'auto')
    .attributeModifier(new ReaderPanelFrame('reader-card',
      $$.quick.host.geometry.scheme(), false, undefined, undefined, $$.quick.host.geometry.frosted()));
}

@Builder
export function ReaderControlBrightnessRail($$: ReaderQuickHomeProps) {
  Stack({ alignContent: Alignment.Top }) {
  Column() {
    Stack({ alignContent: Alignment.Center }) {
      Stack()
        .width($$.quick.brightnessSunVisual().coreDiameterVp)
        .height($$.quick.brightnessSunVisual().coreDiameterVp)
        .border({ width: $$.quick.brightnessSunVisual().coreBorderWidthVp, color: $$.quick.brightnessSunColor() })
        .borderRadius($$.quick.brightnessSunVisual().coreDiameterVp / 2);
      ForEach(READER_BRIGHTNESS_SUN_RAY_ANGLES, (angle: number): void => {
        Row()
          .width($$.quick.brightnessSunVisual().rayThicknessVp)
          .height($$.quick.brightnessSunVisual().rayLengthVp)
          .borderRadius($$.quick.brightnessSunVisual().rayThicknessVp / 2)
          .backgroundColor($$.quick.brightnessSunColor())
          .opacity($$.quick.brightnessSunVisual().rayOpacity)
          .translate({
            x: Math.sin((angle * Math.PI) / 180) * $$.quick.brightnessSunVisual().rayCenterRadiusVp,
            y: -Math.cos((angle * Math.PI) / 180) * $$.quick.brightnessSunVisual().rayCenterRadiusVp,
          })
          .rotate({ angle });
      }, (angle: number): string => String(angle));
    }
      .width(READER_CONTROL_BRIGHTNESS_ICON_SIZE)
      .height(READER_CONTROL_BRIGHTNESS_ICON_SIZE)
      .margin({ top: READER_CONTROL_BRIGHTNESS_ICON_TOP })
      .rotate({ angle: $$.quick.brightnessSunVisual().rayRotationDeg })
      .accessibilityLevel('no');

    Stack({ alignContent: Alignment.Center }) {
      Stack({ alignContent: Alignment.Bottom }) {
        Column()
          .width('100%').height($$.quick.brightnessFillHeight())
          .borderRadius($$.quick.brightnessTrackVisualWidth() / 2)
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', $$.quick.host.geometry.scheme()));
      }
        .width($$.quick.brightnessTrackVisualWidth())
        .borderRadius($$.quick.brightnessTrackVisualWidth() / 2)
        .opacity(readerPressOpacity($$.quick.host.paint().brightnessActive || $$.quick.host.paint().brightnessDragging,
          $$.quick.host.geometry.reducedMotion()))
        .animation(readerPressAnimation($$.quick.host.geometry.reducedMotion()))
        .height($$.quick.brightnessTrackHeight())
        .backgroundColor(readerAppColor('TOK_READ_SLIDER_TRACK', $$.quick.host.geometry.scheme()))
        .clip(true)
        .scale({ x: $$.quick.host.paint().brightnessOverscrollScaleX, y: $$.quick.host.paint().brightnessOverscrollScaleY })
        .translate({ y: $$.quick.host.paint().brightnessOverscrollShiftY });
    }
      .width(READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH)
      .height($$.quick.brightnessTrackHeight())
      .margin({ top: READER_CONTROL_BRIGHTNESS_CONTROL_GAP })
      .accessibilityText('阅读亮度')
      .accessibilityDescription(`当前${Math.round($$.quick.effectiveBrightnessPercent())}%`)
      .attributeModifier(new ReaderAccessibilityActions(
        [
          { label: '提高阅读亮度', run: (): void => $$.quick.stepBrightness(1) },
          { label: '降低阅读亮度', run: (): void => $$.quick.stepBrightness(-1) },
        ],
        '',
        (): boolean => $$.quick.brightnessInputEnabled(),
      ))
      .hitTestBehavior($$.quick.brightnessInputEnabled() ? HitTestMode.Default : HitTestMode.None)
      .onTouch((event: TouchEvent): void => $$.quick.observeBrightnessTrackTouch(event))
      .gesture(GestureGroup(GestureMode.Exclusive,
        PanGesture({ fingers: 1, direction: PanDirection.Vertical, distance: 5 })
          .onActionStart($$.quick.guardedAction((): void => $$.quick.beginBrightnessDrag()))
          .onActionUpdate($$.quick.guardedGesture((event: GestureEvent): void => $$.quick.updateBrightnessDrag(event.offsetY)))
          .onActionEnd($$.quick.guardedGesture((event: GestureEvent): void => $$.quick.finishBrightnessDrag(event.offsetY)))
          .onActionCancel($$.quick.guardedAction((): void => $$.quick.cancelBrightnessDrag())),
        TapGesture({ fingers: 1, count: 1 })
          .onAction($$.quick.guardedGesture((event: GestureEvent): void => $$.quick.commitBrightnessTap(event))),
      ));

    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.Center }) {
        Stack()
          .width($$.quick.host.paint().brightnessAutoRingSize)
          .height($$.quick.host.paint().brightnessAutoRingSize)
          .border({ width: 1.5, color: readerAppColor('TOK_READ_PRIMARY', $$.quick.host.geometry.scheme()) })
          .borderRadius($$.quick.host.paint().brightnessAutoRingSize / 2)
          .opacity($$.quick.host.paint().brightnessAutoRingOpacity)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
        Stack({ alignContent: Alignment.Center }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('brightness'),
            iconSize: 15,
            iconColor: $$.quick.brightnessAutoInkColor(),
          });
        }
          .width($$.quick.brightnessAutoVisualSize())
          .height($$.quick.brightnessAutoVisualSize())
          .backgroundColor($$.quick.brightnessAutoSurfaceColor())
          .border({
            width: $$.quick.host.reading.brightness().automatic ? 1.5 : TOK_BORDER_W,
            color: $$.quick.brightnessAutoBorderColor(),
          })
          .borderRadius($$.quick.brightnessAutoVisualSize() / 2)
          .scale({ x: $$.quick.brightnessAutoScale(), y: $$.quick.brightnessAutoScale() })
          .opacity(readerPressOpacity($$.quick.host.paint().brightnessAutoPressed && $$.quick.brightnessInputEnabled(),
            $$.quick.host.geometry.reducedMotion()))
          .accessibilityLevel('no-hide-descendants')
          .hitTestBehavior(HitTestMode.None);
      }.width('100%').height('100%').hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
    }
      .width(Math.min(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
        Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH, $$.quick.brightnessAutoVisualSize())))
      .height($$.quick.brightnessAutoHitHeight())
      .padding(0).backgroundColor(Color.Transparent)
      .responseRegion(readerControlBrightnessAutoHitRegion(
        Math.min(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
          Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH, $$.quick.brightnessAutoVisualSize())),
        $$.quick.brightnessAutoHitHeight(),
      ))
      .margin({ top: $$.quick.brightnessAutoMarginTop() })
      .id('reader-control-brightness-auto')
      .accessibilityText($$.quick.host.reading.brightness().automatic ? '跟随系统亮度，已开启，点击改为手动' : '手动亮度，点击跟随系统')
      .accessibilitySelected($$.quick.host.reading.brightness().automatic)
      .hitTestBehavior($$.quick.brightnessInputEnabled() ? HitTestMode.Default : HitTestMode.None)
      .onTouch((event: TouchEvent): void => $$.quick.observeBrightnessAutoTouch(event))
      .onClick($$.quick.guardedAction((): void => $$.quick.toggleAutomaticBrightness()));
  }
    .width('100%')
    .height('100%')
    .alignItems(HorizontalAlign.Center);
  Stack()
    .width('100%')
    .height('100%')
    .border({ width: TOK_BORDER_W, color: readerSurfaceLayerSpec('innerCard', $$.quick.host.geometry.scheme(),
      $$.quick.host.geometry.frosted() ? 'frosted' : 'solid').outline })
    .borderRadius(Math.min(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, $$.quick.brightnessContentHeight()) / 2)
    .hitTestBehavior(HitTestMode.None)
    .accessibilityLevel('no');
  }
    .width(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH)
    .height($$.quick.brightnessContentHeight())
    .backgroundColor($$.quick.host.geometry.frosted() ?
      readerFrostedInnerSurfaceColor('card', $$.quick.host.geometry.scheme()) :
      readerSurfaceLayerSpec('innerCard', $$.quick.host.geometry.scheme(), 'solid').fill)
    .borderRadius(Math.min(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, $$.quick.brightnessContentHeight()) / 2)
    .clip(true)
    .accessibilityLevel(!$$.quick.menuOccludesActions() && $$.quick.host.geometry.brightnessFrame().opacity > 0
      ? 'auto' : 'no-hide-descendants');
}
