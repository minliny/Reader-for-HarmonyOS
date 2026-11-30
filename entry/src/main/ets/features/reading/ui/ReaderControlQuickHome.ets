import curves from '@ohos.curves';
import type { UIContext } from '@ohos.arkui.UIContext';
import type { LocalReadingTocEntry } from '../application/LocalReadingFlowTypes';
import {
  readerPressOpacity, readerPressPointer, readerPressScale, readerPressSurface,
} from '../../../ui/foundation/ReaderPressMotion';
import { triggerReaderHaptic, triggerReaderTouchHaptic } from '../../../ui/controls/ReaderTouchHaptic';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { READER_NO_SHADOW } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFloatingPlateShadow, readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerMotionNowMs } from '../../../ui/foundation/ReaderMotionClock';
import { ReaderPostLayoutFrame } from '../../../ui/layout/ReaderPostLayoutFrame';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL, TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import type { ReaderControlDocumentSnapshot, ReaderControlIntentHandler } from './ReaderControlPanelNativeContract';
import type { ReaderControlLocation, ReaderControlTemporaryInputKind } from './ReaderControlSessionState';
import type { ReaderControlMotionFrame } from './ReaderControlMotionGeometry';
import type { ReaderControlLayoutSnapshot } from './ReaderLayoutGeometry';
import type { ReaderControlHomeFormProfile, ReaderControlMeasuredProfile } from './ReaderControlMinimumMeasurement';
import {
  READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH,
  READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE, READER_CONTROL_BRIGHTNESS_CONTROL_GAP,
  READER_CONTROL_BRIGHTNESS_ICON_SIZE, READER_CONTROL_BRIGHTNESS_ICON_TOP,
  READER_CONTROL_BRIGHTNESS_MAX, READER_CONTROL_BRIGHTNESS_MIN, READER_CONTROL_BRIGHTNESS_RAIL_WIDTH,
  READER_CONTROL_BRIGHTNESS_STEP, READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH,
  READER_CONTROL_HOME_CHAPTER_PROGRESS_HEIGHT, READER_CONTROL_HOME_QUICK_ACTION_HEIGHT,
  READER_CONTROL_HOME_SECTION_GAP, READER_CONTROL_HOME_SHORT_ACTION_HEIGHT,
  READER_CONTROL_PROGRESS_MAX, READER_CONTROL_PROGRESS_MIN, readerControlBrightnessAutoMarginTop,
  readerControlBrightnessMinRailHeight, readerControlBrightnessTrackHeight,
} from './ReaderControlGeometry';
import {
  detectBrightnessAutoTransition, detectBrightnessBoundaryEdge, lerpReaderArgbColor,
  READER_BRIGHTNESS_AUTO_RING_START_OPACITY, READER_BRIGHTNESS_SUN_RAY_ANGLES,
  type ReaderBrightnessAutoTransition, type ReaderBrightnessBoundaryEdge, type ReaderBrightnessSunVisual,
  readerBrightnessAutoImpulsePeak, readerBrightnessAutoRingTargetDiameter, readerBrightnessAutoScale,
  readerBrightnessTrackWidth, sampleBrightnessOverscroll, sampleBrightnessSunVisual,
} from './ReaderBrightnessRailMotion';
import { readableReaderDirectoryEntries } from '../presentation/ReaderDirectoryProjection';
import {
  commitReaderControlPendingProgress, createReaderControlPendingProgressState,
  createReaderControlProgressHapticState, createReaderControlProgressSliderState,
  effectiveReaderControlProgressPercent, reconcileReaderControlPendingProgress,
  reduceReaderControlProgressHaptic, reduceReaderControlProgressSlider,
  resolveReaderControlProgressChapterPreview,
  type ReaderControlPendingProgressState, type ReaderControlProgressChapterLookup,
  type ReaderControlProgressChapterPreview, type ReaderControlProgressHapticState,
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
  readonly buildBrightnessActions: () => void;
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
  @Track progressCommittedPercent: number = -1;
  @Track progressPreviewChapterTitle: string = '';
  @Track progressPreviewReadablePosition: number = -1;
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

/** The rail and slider share the Home ticket. Holds keep dock placement
 * frozen until the native acknowledgement or their own abort boundary. */
export class ReaderControlQuickHomeOwner {
  readonly host: ReaderControlQuickHomeEnvironment;
  private hasProgressInputScope: boolean = false;
  private lastScopeLifecycle: number = -1;
  private lastScopeOpenRevision: number = -1;
  private lastScopeTicket: number = -1;
  private lastScopeEnabled: boolean = false;
  private brightnessDragStartPercent: number = READER_CONTROL_BRIGHTNESS_MAX;
  private brightnessDragging: boolean = false;
  private brightnessDragCurrent: (() => boolean) | undefined = undefined;
  private brightnessLastEmittedPercent: number = -1;
  private brightnessLastBoundaryEdge: ReaderBrightnessBoundaryEdge = 'none';
  private brightnessAutoPointer: number = -1;
  private brightnessAutoLastAutomatic: boolean | undefined = undefined;
  private brightnessAutoExpectTransition: boolean = false;
  private brightnessAutoUnlockHapticSent: boolean = false;
  private brightnessAutoImpulseGeneration: number = 0;
  private brightnessAutoRingGeneration: number = 0;
  private cachedSunPercent: number = Number.NaN;
  private cachedSunReducedMotion: boolean = false;
  private cachedSunVisual: ReaderBrightnessSunVisual | undefined = undefined;
  private cachedSunColorPercent: number = Number.NaN;
  private cachedSunColorScheme: string = '';
  private cachedSunColor: string = '';
  private progressSliderState: ReaderControlProgressSliderState = createReaderControlProgressSliderState();
  private progressHapticState: ReaderControlProgressHapticState = createReaderControlProgressHapticState();
  private pendingProgressState: ReaderControlPendingProgressState = createReaderControlPendingProgressState();
  private progressCommittedFallbackTimer: number = -1;

  constructor(host: ReaderControlQuickHomeEnvironment) { this.host = host; }

  holdingPlacement(): boolean {
    return this.host.paint().progressPreviewPercent >= 0 || this.brightnessDragging;
  }

  brightnessDragInvalid(): boolean {
    return this.brightnessDragging && this.brightnessDragCurrent?.() === false;
  }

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
    if (action === 'directory') {
      this.host.effects.navigateDirectory();
    } else if (action === 'search') {
      this.host.effects.navigateSearch();
    } else if (action === 'replace') {
      this.host.effects.intent({ kind: 'inputActivity' });
      this.host.effects.intent({ kind: 'openReplace' });
    }
  }

  private resetBrightnessMotion(): void {
    const paint = this.host.paint();
    paint.brightnessActive = false;
    paint.brightnessDragging = false;
    paint.brightnessOverscrollScaleX = 1;
    paint.brightnessOverscrollScaleY = 1;
    paint.brightnessOverscrollShiftY = 0;
    this.brightnessLastBoundaryEdge = 'none';
  }

  private resetBrightnessAutoMotion(): void {
    const paint = this.host.paint();
    this.brightnessAutoPointer = -1;
    this.brightnessAutoExpectTransition = false;
    this.brightnessAutoUnlockHapticSent = false;
    this.brightnessAutoImpulseGeneration += 1;
    this.brightnessAutoRingGeneration += 1;
    paint.brightnessAutoPressed = false;
    paint.brightnessAutoImpulseScale = 1;
    paint.brightnessAutoRingOpacity = 0;
    paint.brightnessAutoRingSize = this.brightnessAutoVisualSize();
    this.brightnessAutoLastAutomatic = this.host.reading.brightness().automatic;
  }

  observeBrightnessTrackTouch(event: TouchEvent): void {
    if (event.type === TouchType.Down) {
      if (this.brightnessInputEnabled()) this.host.paint().brightnessActive = true;
      else if (!this.brightnessDragging) this.host.paint().brightnessActive = false;
      return;
    }
    if (event.type === TouchType.Up || event.type === TouchType.Cancel || !this.brightnessInputEnabled()) {
      if (!this.brightnessDragging) this.host.paint().brightnessActive = false;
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
    } catch (_) {
      paint.brightnessAutoPressed = nextPressed;
    }
  }

  toggleAutomaticBrightness(): void {
    if (!this.brightnessInputEnabled()) return;
    this.brightnessAutoLastAutomatic = this.host.reading.brightness().automatic;
    this.brightnessAutoExpectTransition = true;
    triggerReaderTouchHaptic(this.host.geometry.reducedMotion());
    this.brightnessDragging = false;
    this.brightnessDragCurrent = undefined;
    this.resetBrightnessMotion();
    this.host.paint().brightnessPreviewPercent = -1;
    this.host.effects.intent({ kind: 'brightnessAuto' });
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

  private clampPercent(value: number): number {
    return Math.max(READER_CONTROL_PROGRESS_MIN, Math.min(READER_CONTROL_PROGRESS_MAX, value));
  }

  effectiveProgressPercent(): number {
    return effectiveReaderControlProgressPercent(
      this.host.paint().progressPreviewPercent,
      this.host.paint().progressCommittedPercent,
      this.host.reading.document().progressPercent,
      READER_CONTROL_PROGRESS_MIN,
      READER_CONTROL_PROGRESS_MAX,
    );
  }

  effectiveChapterTitle(fallbackTitle: string): string {
    const paint = this.host.paint();
    return paint.progressPreviewReadablePosition >= 0 && paint.progressPreviewChapterTitle.length > 0
      ? paint.progressPreviewChapterTitle
      : fallbackTitle;
  }

  effectiveReadableChapterPosition(fallbackPosition: number): number {
    const pos = this.host.paint().progressPreviewReadablePosition;
    return pos >= 0 ? pos : fallbackPosition;
  }

  private clearPreviewChapter(): void {
    const paint = this.host.paint();
    paint.progressPreviewChapterTitle = '';
    paint.progressPreviewReadablePosition = -1;
  }

  private resolveChapterPreview(percent: number): ReaderControlProgressChapterPreview | undefined {
    const doc = this.host.reading.document();
    if (!doc.catalog.complete) return undefined;
    const pub = doc.catalog.publication;
    const rev = doc.catalog.revision;
    const readableToc = pub !== undefined
      ? pub.readableEntriesAt(rev)
      : readableReaderDirectoryEntries(doc.catalog.defaultEntries);
    const lookup = pub === undefined ? undefined :
      (chapterIndex: number): ReaderControlProgressChapterLookup | undefined => {
        const entry = pub.entryAt(rev, chapterIndex);
        const readablePosition = pub.readableRankAt(rev, chapterIndex);
        return entry !== undefined && readablePosition !== undefined ? { entry, readablePosition } : undefined;
      };
    return resolveReaderControlProgressChapterPreview(
      percent,
      doc.catalog.complete,
      readableToc,
      doc.catalog.contentMetrics,
      lookup,
    );
  }

  private applyChapterPreview(percent: number): void {
    const preview = this.resolveChapterPreview(percent);
    if (preview === undefined) {
      this.clearPreviewChapter();
      return;
    }
    const paint = this.host.paint();
    paint.progressPreviewChapterTitle = preview.chapterTitle;
    paint.progressPreviewReadablePosition = preview.readableChapterPosition;
  }

  clearCommittedProgress(): void {
    if (this.progressCommittedFallbackTimer >= 0) {
      clearTimeout(this.progressCommittedFallbackTimer);
      this.progressCommittedFallbackTimer = -1;
    }
    this.pendingProgressState = createReaderControlPendingProgressState();
    this.host.paint().progressCommittedPercent = -1;
    if (this.host.paint().progressPreviewPercent < 0) {
      this.clearPreviewChapter();
    }
  }

  onProgressDocumentChanged(): void {
    if (this.pendingProgressState.committedPercent < 0) return;
    const next = reconcileReaderControlPendingProgress(
      this.pendingProgressState,
      this.host.reading.document().chapterSelectionPending,
    );
    this.pendingProgressState = next;
    if ((next.observedPending || next.committedPercent < 0) && this.progressCommittedFallbackTimer >= 0) {
      clearTimeout(this.progressCommittedFallbackTimer);
      this.progressCommittedFallbackTimer = -1;
    }
    if (this.host.paint().progressCommittedPercent !== next.committedPercent) {
      this.host.paint().progressCommittedPercent = next.committedPercent;
    }
    if (next.committedPercent < 0 && this.host.paint().progressPreviewPercent < 0) {
      this.clearPreviewChapter();
    }
  }

  progressInputEnabled(forAppearance: boolean = false): boolean {
    return this.host.input.mounted() && this.host.input.location().level === 'home' && this.host.input.canUseContent() &&
      (this.host.input.temporaryLayer() === '' || (forAppearance && this.host.input.temporaryLayer() === 'moreMenu')) &&
      (forAppearance || !this.host.input.menuVisible());
  }

  invalidateProgressInput(): void {
    const wasPreviewing = this.host.paint().progressPreviewPercent >= 0;
    this.host.paint().progressInputRevision += 1;
    this.progressSliderState = createReaderControlProgressSliderState();
    this.progressHapticState = createReaderControlProgressHapticState();
    this.host.paint().progressPreviewPercent = -1;
    this.clearCommittedProgress();
    this.clearPreviewChapter();
    if (wasPreviewing) {
      this.host.effects.placementChanged();
    }
  }

  syncProgressInput(): void {
    const lifecycle = this.host.input.lifecycle();
    const openRevision = this.host.input.openRevision();
    const ticket = this.host.input.runtimeTicket();
    const enabled = this.progressInputEnabled();
    if (this.hasProgressInputScope && this.lastScopeLifecycle === lifecycle &&
      this.lastScopeOpenRevision === openRevision && this.lastScopeTicket === ticket &&
      this.lastScopeEnabled === enabled) {
      return;
    }
    this.hasProgressInputScope = true;
    this.lastScopeLifecycle = lifecycle;
    this.lastScopeOpenRevision = openRevision;
    this.lastScopeTicket = ticket;
    this.lastScopeEnabled = enabled;
    this.invalidateProgressInput();
    if (this.brightnessAutoLastAutomatic === undefined) {
      this.brightnessAutoLastAutomatic = this.host.reading.brightness().automatic;
    }
    if (!this.brightnessDragging && !this.brightnessInputEnabled()) {
      this.resetBrightnessMotion();
      this.resetBrightnessAutoMotion();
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
      if (presentedRevision !== this.host.paint().progressInputRevision || !this.progressInputEnabled()) return;
      const sliderMode = this.sliderMode(mode);
      const step = reduceReaderControlProgressSlider(this.progressSliderState, value, sliderMode,
        READER_CONTROL_PROGRESS_MIN, READER_CONTROL_PROGRESS_MAX);
      const hapticStep = reduceReaderControlProgressHaptic(this.progressHapticState, value, sliderMode,
        READER_CONTROL_PROGRESS_MIN, READER_CONTROL_PROGRESS_MAX, readerMotionNowMs());
      this.progressHapticState = hapticStep.state;
      if (hapticStep.effect !== 'none') triggerReaderHaptic(hapticStep.effect, this.host.geometry.reducedMotion());
      this.progressSliderState = step.state;
      this.host.paint().progressPreviewPercent = step.state.previewPercent;
      if (step.state.previewPercent >= 0 && this.pendingProgressState.committedPercent >= 0) {
        this.clearCommittedProgress();
      }
      if (step.state.previewPercent >= 0 && hapticStep.effect !== 'none') {
        this.applyChapterPreview(step.state.previewPercent);
      }
      if (step.inputActivity) this.host.effects.intent({ kind: 'inputActivity' });
      if (step.commitPercent !== undefined) {
        this.pendingProgressState = commitReaderControlPendingProgress(step.commitPercent);
        this.host.paint().progressCommittedPercent = step.commitPercent;
        this.applyChapterPreview(step.commitPercent);
        this.host.effects.intent({ kind: 'progressChange', percent: step.commitPercent });
        if (this.progressCommittedFallbackTimer >= 0) clearTimeout(this.progressCommittedFallbackTimer);
        this.progressCommittedFallbackTimer = setTimeout((): void => {
          this.progressCommittedFallbackTimer = -1;
          if (this.pendingProgressState.committedPercent >= 0 && !this.pendingProgressState.observedPending &&
            !this.host.reading.document().chapterSelectionPending && this.host.reading.document().catalog.complete) {
            this.clearCommittedProgress();
          }
        }, 300);
      }
      this.host.effects.placementChanged();
    };
  }

  brightnessAutoVisualWidth(): number {
    return Math.max(
      READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
      this.host.geometry.layout().contentBudget?.brightnessAutoWidthVp ?? READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
    );
  }

  brightnessAutoVisualHeight(): number {
    return Math.max(
      READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
      this.host.geometry.layout().contentBudget?.brightnessAutoHeightVp ?? READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE,
    );
  }

  brightnessAutoVisualSize(): number {
    return Math.min(this.brightnessAutoVisualWidth(), this.brightnessAutoVisualHeight());
  }

  brightnessAutoHitHeight(): number {
    return Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_HEIGHT, this.brightnessAutoVisualHeight());
  }

  brightnessAutoMarginTop(): number {
    return readerControlBrightnessAutoMarginTop(this.brightnessAutoVisualHeight(), this.brightnessAutoHitHeight());
  }

  brightnessContentHeight(): number {
    return Math.max(this.host.geometry.frame().brightness.height,
      readerControlBrightnessMinRailHeight(this.brightnessAutoVisualHeight()));
  }

  brightnessRequiresChildClip(): boolean {
    const budget = this.host.geometry.layout().contentBudget;
    if (this.host.input.minimumIdentity().length === 0 || !this.host.input.minimumInputReady() ||
      budget?.brightnessAutoWidthVp === undefined || budget.brightnessAutoHeightVp === undefined) return true;
    const width = budget.brightnessAutoWidthVp;
    const height = budget.brightnessAutoHeightVp;
    const frame = this.host.geometry.frame().brightness;
    const contentHeight = this.brightnessContentHeight();
    const trackHeight = this.brightnessTrackHeight();
    const innerWidth = READER_CONTROL_BRIGHTNESS_RAIL_WIDTH - TOK_BORDER_W * 2;
    // The measured A box, including its glyph, fits the bottom cap. The sun
    // shares the top cap center and the fill track stays in the straight span.
    return !Number.isFinite(width) || !Number.isFinite(height) ||
      width < READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE || height < READER_CONTROL_BRIGHTNESS_AUTO_PILL_SIZE ||
      width > innerWidth || height > innerWidth ||
      width * width + height * height > READER_CONTROL_BRIGHTNESS_RAIL_WIDTH * READER_CONTROL_BRIGHTNESS_RAIL_WIDTH ||
      !Number.isFinite(frame.width) || frame.width < READER_CONTROL_BRIGHTNESS_RAIL_WIDTH ||
      !Number.isFinite(frame.height) || frame.height < 44 ||
      !Number.isFinite(contentHeight) || contentHeight < READER_CONTROL_BRIGHTNESS_RAIL_WIDTH ||
      !Number.isFinite(trackHeight) || trackHeight < 44;
  }

  brightnessTrackHeight(): number {
    return readerControlBrightnessTrackHeight(this.brightnessContentHeight(), this.brightnessAutoVisualHeight());
  }

  private clampBrightness(value: number): number {
    return Math.max(READER_CONTROL_BRIGHTNESS_MIN, Math.min(READER_CONTROL_BRIGHTNESS_MAX, value));
  }

  effectiveBrightnessPercent(): number {
    return this.host.paint().brightnessPreviewPercent >= 0 ? this.host.paint().brightnessPreviewPercent :
      this.clampBrightness(this.host.reading.brightness().percent);
  }

  stepBrightness(direction: number): void {
    if (!this.brightnessInputEnabled()) return;
    const current = this.effectiveBrightnessPercent();
    const value = this.roundBrightness(current + direction);
    if (value !== current) this.host.effects.intent({ kind: 'brightnessChange', percent: value });
  }

  brightnessInputEnabled(): boolean {
    return this.host.input.mounted() && this.host.input.canUseContent() && this.host.input.temporaryLayer() === '' &&
      !this.host.input.menuVisible() && this.host.geometry.frame().brightness.opacity > 0;
  }

  beginBrightnessDrag(): void {
    if (!this.brightnessInputEnabled()) return;
    this.host.effects.intent({ kind: 'inputActivity' });
    this.brightnessDragCurrent = this.host.effects.captureAction();
    this.brightnessDragStartPercent = this.effectiveBrightnessPercent();
    const paint = this.host.paint();
    paint.brightnessPreviewPercent = this.brightnessDragStartPercent;
    paint.brightnessActive = true;
    paint.brightnessDragging = true;
    paint.brightnessOverscrollScaleX = 1;
    paint.brightnessOverscrollScaleY = 1;
    paint.brightnessOverscrollShiftY = 0;
    this.brightnessDragging = true;
    this.brightnessAutoUnlockHapticSent = false;
    this.brightnessLastEmittedPercent = this.brightnessDragStartPercent;
    this.brightnessLastBoundaryEdge = detectBrightnessBoundaryEdge(this.brightnessDragStartPercent);
    this.host.effects.placementChanged();
  }

  updateBrightnessDrag(offsetY: number): void {
    if (!this.brightnessDragging) return;
    if (this.brightnessDragCurrent?.() === false) { this.cancelBrightnessDrag(); return; }
    if (!this.brightnessInputEnabled()) {
      this.cancelBrightnessDrag();
      return;
    }
    const trackHeight = this.brightnessTrackHeight();
    if (!Number.isFinite(offsetY) || trackHeight <= 0) {
      return;
    }
    const range = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
    const rawPercent = this.brightnessDragStartPercent - offsetY / trackHeight * range;
    const clamped = this.roundBrightness(rawPercent);
    const paint = this.host.paint();
    paint.brightnessPreviewPercent = clamped;
    const overscroll = sampleBrightnessOverscroll(rawPercent, trackHeight, this.host.geometry.reducedMotion());
    paint.brightnessOverscrollScaleX = overscroll.scaleX;
    paint.brightnessOverscrollScaleY = overscroll.scaleY;
    paint.brightnessOverscrollShiftY = overscroll.translateY;
    const edge = detectBrightnessBoundaryEdge(clamped);
    const firedBoundaryHaptic = edge !== 'none' && edge !== this.brightnessLastBoundaryEdge;
    if (firedBoundaryHaptic) {
      triggerReaderTouchHaptic(this.host.geometry.reducedMotion());
    }
    this.brightnessLastBoundaryEdge = edge;
    // The window writer owns coalescing. Emit every changed sample, including
    // the final MOVE before a held pause; no UP-dependent trailing throttle.
    if (paint.brightnessPreviewPercent !== this.brightnessLastEmittedPercent) {
      if (this.host.reading.brightness().automatic) {
        this.brightnessAutoLastAutomatic = true;
        this.brightnessAutoExpectTransition = true;
        if (!this.brightnessAutoUnlockHapticSent) {
          this.brightnessAutoUnlockHapticSent = true;
          if (!firedBoundaryHaptic) triggerReaderTouchHaptic(this.host.geometry.reducedMotion());
        }
      }
      this.brightnessLastEmittedPercent = paint.brightnessPreviewPercent;
      this.host.effects.intent({ kind: 'brightnessChange', percent: paint.brightnessPreviewPercent });
    }
  }

  finishBrightnessDrag(offsetY: number): void {
    if (!this.brightnessDragging) return;
    if (this.brightnessDragCurrent?.() === false) { this.cancelBrightnessDrag(); return; }
    if (!this.brightnessInputEnabled()) {
      this.cancelBrightnessDrag();
      return;
    }
    this.updateBrightnessDrag(offsetY);
    this.brightnessDragging = false;
    this.brightnessDragCurrent = undefined;
    this.resetBrightnessMotion();
    // Keep the optimistic rail until the latest native write is acknowledged.
    this.host.effects.intent({ kind: 'brightnessChange', percent: this.effectiveBrightnessPercent() });
    this.brightnessLastEmittedPercent = -1;
    this.host.effects.placementChanged();
  }

  onBrightnessConfirmed(): void {
    if (!this.brightnessDragging) this.host.paint().brightnessPreviewPercent = -1;
    const currentAutomatic = this.host.reading.brightness().automatic;
    const transition = detectBrightnessAutoTransition(this.brightnessAutoLastAutomatic, currentAutomatic);
    this.brightnessAutoLastAutomatic = currentAutomatic;
    if (transition !== 'none') {
      const expected = this.brightnessAutoExpectTransition;
      this.brightnessAutoExpectTransition = false;
      if (expected) this.playBrightnessAutoTransitionFeedback(transition);
    }
  }

  private playBrightnessAutoTransitionFeedback(transition: ReaderBrightnessAutoTransition): void {
    if (this.host.geometry.reducedMotion() || !this.host.input.mounted()) return;
    const paint = this.host.paint();
    const peak = readerBrightnessAutoImpulsePeak(transition, false);
    const generation = ++this.brightnessAutoImpulseGeneration;
    let context: UIContext;
    try {
      context = this.host.effects.uiContext();
      context.animateTo({
        duration: 120,
        curve: Curve.EaseOut,
        onFinish: (): void => {
          if (!this.host.input.mounted() || generation !== this.brightnessAutoImpulseGeneration) return;
          try {
            context.animateTo({ curve: curves.springMotion(0.32, 0.78) }, (): void => {
              paint.brightnessAutoImpulseScale = 1;
            });
          } catch (_) {
            paint.brightnessAutoImpulseScale = 1;
          }
        },
      }, (): void => {
        paint.brightnessAutoImpulseScale = peak;
      });
    } catch (_) {
      paint.brightnessAutoImpulseScale = 1;
      return;
    }

    if (transition !== 'enabled') return;
    const visualSize = this.brightnessAutoVisualSize();
    const targetDiameter = readerBrightnessAutoRingTargetDiameter(visualSize);
    if (targetDiameter <= visualSize) return;
    const ringGeneration = ++this.brightnessAutoRingGeneration;
    paint.brightnessAutoRingSize = visualSize;
    paint.brightnessAutoRingOpacity = READER_BRIGHTNESS_AUTO_RING_START_OPACITY;
    try {
      context.postFrameCallback(new ReaderPostLayoutFrame(context, (): void => {
        if (!this.host.input.mounted() || ringGeneration !== this.brightnessAutoRingGeneration) return;
        try {
          context.animateTo({
            duration: 400,
            curve: Curve.FastOutSlowIn,
            onFinish: (): void => {
              if (ringGeneration === this.brightnessAutoRingGeneration) {
                paint.brightnessAutoRingOpacity = 0;
              }
            },
          }, (): void => {
            paint.brightnessAutoRingSize = targetDiameter;
            paint.brightnessAutoRingOpacity = 0;
          });
        } catch (_) {
          paint.brightnessAutoRingOpacity = 0;
        }
      }));
    } catch (_) {
      paint.brightnessAutoRingOpacity = 0;
    }
  }

  cancelBrightnessDrag(): void {
    if (!this.brightnessDragging) return;
    const current = this.brightnessDragCurrent?.() ?? true;
    this.brightnessDragging = false;
    this.brightnessDragCurrent = undefined;
    this.brightnessAutoUnlockHapticSent = false;
    this.resetBrightnessMotion();
    if (current) this.host.effects.intent({ kind: 'brightnessCancel' });
    else {
      this.brightnessAutoExpectTransition = false;
      this.host.paint().brightnessPreviewPercent = -1;
    }
    // Keep the current preview until the writer settles any already-issued
    // native call. onBrightnessConfirmed then projects that successful ACK.
    this.brightnessLastEmittedPercent = -1;
    this.host.effects.placementChanged();
  }

  commitBrightnessTap(event: GestureEvent): void {
    if (!this.brightnessInputEnabled() || event.fingerList.length === 0) {
      return;
    }
    this.resetBrightnessMotion();
    const localY = event.fingerList[0].localY;
    const trackHeight = this.brightnessTrackHeight();
    if (!Number.isFinite(localY) || trackHeight <= 0) {
      return;
    }
    const clampedY = Math.max(0, Math.min(trackHeight, localY));
    const range = READER_CONTROL_BRIGHTNESS_MAX - READER_CONTROL_BRIGHTNESS_MIN;
    const value = READER_CONTROL_BRIGHTNESS_MIN +
      (1 - clampedY / trackHeight) * range;
    const next = this.roundBrightness(value);
    const exitingAuto = this.host.reading.brightness().automatic;
    const hitBoundary = detectBrightnessBoundaryEdge(next) !== 'none' && next !== this.effectiveBrightnessPercent();
    if (exitingAuto) {
      this.brightnessAutoLastAutomatic = true;
      this.brightnessAutoExpectTransition = true;
    }
    if (hitBoundary || exitingAuto) {
      triggerReaderTouchHaptic(this.host.geometry.reducedMotion());
    }
    this.host.effects.intent({ kind: 'brightnessChange', percent: next });
  }

  brightnessAutoScale(): number {
    return readerBrightnessAutoScale(
      this.host.paint().brightnessAutoPressed && this.brightnessInputEnabled(),
      this.host.paint().brightnessAutoImpulseScale,
      this.host.geometry.reducedMotion(),
    );
  }

  brightnessAutoColorAnimation(): AnimateParam {
    return this.host.geometry.reducedMotion() ? { duration: 0 } : { duration: 180, curve: Curve.EaseOut };
  }

  brightnessAutoInkColor(): string {
    return readerAppColor(
      this.host.reading.brightness().automatic ? 'TOK_ON_PRIMARY' : 'TOK_READ_INK',
      this.host.geometry.scheme(),
    );
  }

  brightnessAutoSurfaceColor(): ResourceColor {
    const scheme = this.host.geometry.scheme();
    const base = this.host.reading.brightness().automatic
      ? readerAppColor('TOK_READ_PRIMARY', scheme)
      : this.host.geometry.frosted()
        ? readerFrostedInnerSurfaceColor('elevated', scheme)
        : readerAppColor('TOK_READ_ELEVATED', scheme);
    return readerPressSurface(
      base,
      scheme,
      this.host.paint().brightnessAutoPressed && this.brightnessInputEnabled(),
      this.host.geometry.reducedMotion(),
    );
  }

  brightnessAutoBorder(): BorderOptions {
    const scheme = this.host.geometry.scheme();
    if (this.host.reading.brightness().automatic) {
      return { width: TOK_BORDER_W, color: readerAppColor('TOK_READ_PRIMARY', scheme) };
    }
    if (this.host.geometry.frosted()) {
      return { width: 0, color: Color.Transparent };
    }
    return { width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', scheme) };
  }

  brightnessTrackWidth(): number {
    return readerBrightnessTrackWidth(
      this.host.paint().brightnessActive && this.brightnessInputEnabled(),
      this.host.geometry.reducedMotion(),
    );
  }

  brightnessTrackWidthAnimation(): AnimateParam {
    return this.host.geometry.reducedMotion() ? { duration: 0 } : { curve: curves.responsiveSpringMotion() };
  }

  brightnessFillAnimation(): AnimateParam {
    return (this.host.geometry.reducedMotion() || this.host.paint().brightnessDragging) ?
      { duration: 0 } : { curve: curves.springMotion(0.32, 0.86) };
  }

  brightnessOverscrollAnimation(): AnimateParam {
    return (this.host.geometry.reducedMotion() || this.host.paint().brightnessDragging) ?
      { duration: 0 } : { curve: curves.springMotion(0.32, 0.78) };
  }

  brightnessSunVisual(): ReaderBrightnessSunVisual {
    const percent = this.effectiveBrightnessPercent();
    const reduced = this.host.geometry.reducedMotion();
    if (this.cachedSunVisual !== undefined &&
      this.cachedSunPercent === percent &&
      this.cachedSunReducedMotion === reduced) {
      return this.cachedSunVisual;
    }
    const visual = sampleBrightnessSunVisual(percent, reduced);
    this.cachedSunPercent = percent;
    this.cachedSunReducedMotion = reduced;
    this.cachedSunVisual = visual;
    return visual;
  }

  brightnessSunColor(): string {
    const percent = this.effectiveBrightnessPercent();
    const scheme = this.host.geometry.scheme();
    if (this.cachedSunColor.length > 0 &&
      this.cachedSunColorPercent === percent &&
      this.cachedSunColorScheme === scheme) {
      return this.cachedSunColor;
    }
    const color = lerpReaderArgbColor(
      readerAppColor('TOK_READ_UNREAD', scheme),
      readerAppColor('TOK_ACCENT', scheme),
      this.brightnessSunVisual().warmMix,
    );
    this.cachedSunColorPercent = percent;
    this.cachedSunColorScheme = scheme;
    this.cachedSunColor = color;
    return color;
  }

  roundBrightness(value: number): number {
    const stepped = Math.round(value / READER_CONTROL_BRIGHTNESS_STEP) * READER_CONTROL_BRIGHTNESS_STEP;
    return this.clampBrightness(stepped);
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

interface ReaderQuickHomeBuilderInput {
  readonly quick: ReaderControlQuickHomeOwner;
}

interface ReaderQuickActionBuilderInput extends ReaderQuickHomeBuilderInput {
  readonly icon: string;
  readonly label: string;
  readonly action: ReaderQuickAction;
}

@Builder
export function ReaderControlQuickHomeActions($$: ReaderQuickHomeBuilderInput) {
  Row({ space: 8 }) {
    ReaderControlQuickHomeAction({ quick: $$.quick, icon: 'rc_list', label: '目录', action: 'directory' });
    ReaderControlQuickHomeAction({ quick: $$.quick, icon: 'rc_search', label: '搜索', action: 'search' });
    ReaderControlQuickHomeAction({ quick: $$.quick, icon: 'rc_replace', label: '替换', action: 'replace' });
  }
  .width('100%')
  .height($$.quick.homeMetric('actionHeight', READER_CONTROL_HOME_QUICK_ACTION_HEIGHT))
  .padding({ left: 9, right: 9 })
  .attributeModifier(new ReaderPanelFrame('reader-card', $$.quick.host.geometry.scheme(), false, undefined, undefined,
    $$.quick.host.geometry.frosted()));
}

@Builder
function ReaderControlQuickHomeAction($$: ReaderQuickActionBuilderInput) {
  Button({ type: ButtonType.Normal, stateEffect: false }) {
    Column() {
      Image($r(`app.media.${$$.quick.quickActionIcon($$.icon)}`))
        .width(24)
        .height(24)
        .margin({ top: 4.72 });
      Text($$.label)
        .width('100%')
        .height($$.quick.homeMetric('actionLabelHeight', 13))
        .fontFamily(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontFamily)
        .fontWeight(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontWeight)
        .fontSize(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.lineHeightFp, TYPE_READER_CONTROLS_RETAINED_QUICK_ACTION_LABEL.fontSizeFp))
        .fontColor(readerAppColor('TOK_READ_INK', $$.quick.host.geometry.scheme()))
        .textAlign(TextAlign.Center)
        .maxLines($$.quick.host.geometry.profile() === undefined ? 1 : undefined).textOverflow({ overflow: TextOverflow.Ellipsis })
        .margin({ top: 5.78 });
    }.width('100%').height('100%').alignItems(HorizontalAlign.Center).accessibilityLevel('no-hide-descendants')
      .backgroundColor(readerPressSurface($$.quick.host.geometry.frosted() ?
        readerFrostedInnerSurfaceColor('elevated', $$.quick.host.geometry.scheme()) :
        readerAppColor('TOK_READ_ELEVATED', $$.quick.host.geometry.scheme()), $$.quick.host.geometry.scheme(),
        $$.quick.host.input.pressed() === $$.action, $$.quick.host.geometry.reducedMotion()))
      .border($$.quick.host.geometry.frosted() ?
        { width: 0, color: Color.Transparent } :
        { width: 0, color: Color.Transparent })
      .borderRadius($$.quick.host.geometry.frosted() ? 10 : 8)
      .shadow($$.quick.host.geometry.frosted() ?
        readerFloatingPlateShadow($$.quick.host.geometry.scheme()) : READER_NO_SHADOW)
      .scale(readerPressScale($$.quick.host.input.pressed() === $$.action, $$.quick.host.geometry.reducedMotion()))
      .opacity(readerPressOpacity($$.quick.host.input.pressed() === $$.action, $$.quick.host.geometry.reducedMotion()));
  }
  .layoutWeight(1)
  .id('reader-control-entry-' + $$.action)
  .height(55.438 + $$.quick.homeMetric('actionLabelHeight', 13) - 13)
  .padding(0)
  .backgroundColor(Color.Transparent)
  .borderRadius($$.quick.host.geometry.frosted() ? 10 : 8)
  .accessibilityLevel($$.quick.host.input.menuVisible() || $$.quick.host.input.temporaryLayer() === 'moreMenu' ? 'no-hide-descendants' : 'auto')
  .accessibilityText($$.label)
  .onTouch((event: TouchEvent): void => $$.quick.host.effects.observePress(event, $$.action, $$.quick.progressInputEnabled(true)))
  .onClick($$.quick.guardedAction((): void => $$.quick.activateQuickAction($$.action)));
}

@Builder
export function ReaderControlBrightnessRail($$: ReaderQuickHomeBuilderInput) {
  Scroll() { ReaderControlBrightnessRailContent({ quick: $$.quick }); }
    .width(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH).height($$.quick.host.geometry.frame().brightness.height)
    .scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
    .enableScrollInteraction($$.quick.brightnessContentHeight() > $$.quick.host.geometry.frame().brightness.height)
    .clip(true)
    // Barrier so panel open/expand height frames never acquire the overscroll spring.
    .animation(null)
    .scale({
      x: $$.quick.host.paint().brightnessOverscrollScaleX,
      y: $$.quick.host.paint().brightnessOverscrollScaleY,
    })
    .translate({ y: $$.quick.host.paint().brightnessOverscrollShiftY })
    .animation($$.quick.brightnessOverscrollAnimation());
}

@Builder
function ReaderControlBrightnessSunGlyph($$: ReaderQuickHomeBuilderInput) {
  Stack({ alignContent: Alignment.Center }) {
    Row()
      .width($$.quick.brightnessSunVisual().coreDiameterVp)
      .height($$.quick.brightnessSunVisual().coreDiameterVp)
      .borderRadius($$.quick.brightnessSunVisual().coreDiameterVp / 2)
      .border({ width: $$.quick.brightnessSunVisual().coreBorderWidthVp, color: $$.quick.brightnessSunColor() })
      .animation($$.quick.brightnessFillAnimation());

    Stack({ alignContent: Alignment.Center }) {
      ForEach(READER_BRIGHTNESS_SUN_RAY_ANGLES, (angle: number): void => {
        Stack({ alignContent: Alignment.Center }) {
          Row()
            .width($$.quick.brightnessSunVisual().rayThicknessVp)
            .height($$.quick.brightnessSunVisual().rayLengthVp)
            .borderRadius($$.quick.brightnessSunVisual().rayThicknessVp / 2)
            .backgroundColor($$.quick.brightnessSunColor())
            .translate({ y: -$$.quick.brightnessSunVisual().rayCenterRadiusVp })
            .animation($$.quick.brightnessFillAnimation());
        }
        .width('100%')
        .height('100%')
        .rotate({ angle: angle });
      }, (angle: number): string => `${angle}`);
    }
    .width('100%')
    .height('100%')
    .rotate({ angle: $$.quick.brightnessSunVisual().rayRotationDeg })
    .opacity($$.quick.brightnessSunVisual().rayOpacity)
    .animation($$.quick.brightnessFillAnimation());
  }
  .width(READER_CONTROL_BRIGHTNESS_ICON_SIZE)
  .height(READER_CONTROL_BRIGHTNESS_ICON_SIZE)
  // Column content starts inside its 1vp border; endpoint geometry is
  // measured from the outside of the rounded rail.
  .margin({ top: READER_CONTROL_BRIGHTNESS_ICON_TOP - TOK_BORDER_W })
  .hitTestBehavior(HitTestMode.None)
  .accessibilityLevel('no-hide-descendants');
}

@Builder
function ReaderControlBrightnessRailContent($$: ReaderQuickHomeBuilderInput) {
  Column() {
    // Icon/Sun 20×20 (rail 内水平居中, 中心对齐 19)。
    ReaderControlBrightnessSunGlyph({ quick: $$.quick });

    // The 8vp track fills the gap between the cap-centred endpoint icons;
    // its 44vp pointer target uses that same height. Gesture coordinates
    // are mapped to the whole authored track; an invisible OutSet slider
    // would retain an implicit thumb inset and shorten the usable range.
    Stack({ alignContent: Alignment.Center }) {
      Stack({ alignContent: Alignment.Bottom }) {
        Row()
          .width('100%')
          .linearGradient({
            direction: GradientDirection.Top,
            colors: [
              [readerAppColor('app.action.applyGradientEnd', $$.quick.host.geometry.scheme()), 0],
              [readerAppColor('TOK_READ_PRIMARY', $$.quick.host.geometry.scheme()), 0.55],
              [readerAppColor('TOK_PRIMARY_GRADIENT_START', $$.quick.host.geometry.scheme()), 1],
            ],
          })
          .animation(null)
          .height(`${$$.quick.effectiveBrightnessPercent()}%`)
          .animation($$.quick.brightnessFillAnimation());
      }
      .height('100%')
      .backgroundColor(readerAppColor('TOK_BORDER', $$.quick.host.geometry.scheme()))
      .clip(true)
      .hitTestBehavior(HitTestMode.None)
      .animation(null)
      .width($$.quick.brightnessTrackWidth())
      .borderRadius($$.quick.brightnessTrackWidth() / 2)
      .animation($$.quick.brightnessTrackWidthAnimation());
    }
    .width(READER_CONTROL_BRIGHTNESS_TRACK_HIT_WIDTH)
    .height($$.quick.brightnessTrackHeight())
    .margin({ top: READER_CONTROL_BRIGHTNESS_CONTROL_GAP })
    .hitTestBehavior(HitTestMode.Block)
    .onTouch((event: TouchEvent): void => $$.quick.observeBrightnessTrackTouch(event))
    .accessibilityText('阅读亮度').accessibilityLevel('no')
    .accessibilityVirtualNode((): void => {
      $$.quick.host.effects.buildBrightnessActions();
    })
    .gesture(
      GestureGroup(
        GestureMode.Exclusive,
        PanGesture({ fingers: 1, direction: PanDirection.Vertical, distance: 1 })
          .onActionStart($$.quick.guardedAction((): void => $$.quick.beginBrightnessDrag()))
          .onActionUpdate($$.quick.guardedGesture((event: GestureEvent): void => {
            $$.quick.updateBrightnessDrag(event.offsetY);
          }))
          .onActionEnd($$.quick.guardedGesture((event: GestureEvent): void => $$.quick.finishBrightnessDrag(event.offsetY)))
          .onActionCancel($$.quick.guardedAction((): void => $$.quick.cancelBrightnessDrag())),
        TapGesture({ fingers: 1, count: 1 })
          .onAction($$.quick.guardedGesture((event: GestureEvent): void => $$.quick.commitBrightnessTap(event))),
      ),
    );

    // Keep the measured circular A marker centred in its paid 44vp carrier.
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.Center }) {
        Stack()
          .width($$.quick.host.paint().brightnessAutoRingSize)
          .height($$.quick.host.paint().brightnessAutoRingSize)
          .borderRadius($$.quick.host.paint().brightnessAutoRingSize / 2)
          .border({ width: 1.5, color: readerAppColor('TOK_READ_PRIMARY', $$.quick.host.geometry.scheme()) })
          .opacity($$.quick.host.paint().brightnessAutoRingOpacity)
          .animation(null)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');

        Stack({ alignContent: Alignment.Center }) {
          Text('A')
            .fontFamily(TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL.fontFamily)
            .fontWeight(TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL.fontWeight)
            .fontSize(TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL.lineHeightFp, TYPE_READER_CONTROLS_RETAINED_BRIGHTNESS_RAIL_LABEL.fontSizeFp))
            .fontColor($$.quick.brightnessAutoInkColor())
            .animation($$.quick.brightnessAutoColorAnimation())
            .textAlign(TextAlign.Center);
        }
        .width($$.quick.brightnessAutoVisualWidth())
        .height($$.quick.brightnessAutoVisualHeight())
        .backgroundColor($$.quick.brightnessAutoSurfaceColor())
        .border($$.quick.brightnessAutoBorder())
        .borderRadius($$.quick.brightnessAutoVisualSize() / 2)
        .animation($$.quick.brightnessAutoColorAnimation())
        .scale({ x: $$.quick.brightnessAutoScale(), y: $$.quick.brightnessAutoScale() })
        .opacity(readerPressOpacity(
          $$.quick.host.paint().brightnessAutoPressed && $$.quick.brightnessInputEnabled(),
          $$.quick.host.geometry.reducedMotion(),
        ))
        .animation(null)
        .accessibilityLevel('no-hide-descendants')
        .hitTestBehavior(HitTestMode.None);
      }
      .width('100%')
      .height('100%')
      .hitTestBehavior(HitTestMode.None)
      .accessibilityLevel('no-hide-descendants');
    }
    .width(Math.max(READER_CONTROL_BRIGHTNESS_AUTO_HIT_WIDTH, $$.quick.brightnessAutoVisualWidth()))
    .height($$.quick.brightnessAutoHitHeight())
    .padding(0)
    .backgroundColor(Color.Transparent)
    .margin({ top: $$.quick.brightnessAutoMarginTop() })
    .accessibilityText($$.quick.host.reading.brightness().automatic ? '跟随系统亮度，已开启，点击改为手动' : '手动亮度，点击跟随系统')
    .onTouch((event: TouchEvent): void => $$.quick.observeBrightnessAutoTouch(event))
    .onClick($$.quick.guardedAction((): void => {
      $$.quick.toggleAutomaticBrightness();
    }));
  }
  .width(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH)
  .height($$.quick.brightnessContentHeight())
  .alignItems(HorizontalAlign.Center)
  .backgroundColor($$.quick.host.geometry.frosted() ?
    readerFrostedInnerSurfaceColor('card', $$.quick.host.geometry.scheme()) :
    readerAppColor('TOK_SURFACE_PANEL', $$.quick.host.geometry.scheme()))
  .border($$.quick.host.geometry.frosted() ?
    { width: 0, color: Color.Transparent } :
    { width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', $$.quick.host.geometry.scheme()) })
  .borderRadius(Math.min(READER_CONTROL_BRIGHTNESS_RAIL_WIDTH, $$.quick.brightnessContentHeight()) / 2)
  .clip($$.quick.brightnessRequiresChildClip());
}

@Builder
export function ReaderControlAccessibleBrightnessActions($$: ReaderQuickHomeBuilderInput) {
  Text(`降低阅读亮度，当前${Math.round($$.quick.effectiveBrightnessPercent())}%，${$$.quick.host.reading.brightness().automatic ? '跟随系统' : '手动模式'}`).width(1).height(1)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .enabled($$.quick.brightnessInputEnabled() && $$.quick.effectiveBrightnessPercent() > READER_CONTROL_BRIGHTNESS_MIN)
    .onClick($$.quick.guardedAction((): void => $$.quick.stepBrightness(-1)));
  Text(`提高阅读亮度，当前${Math.round($$.quick.effectiveBrightnessPercent())}%，${$$.quick.host.reading.brightness().automatic ? '跟随系统' : '手动模式'}`).width(1).height(1)
    .accessibilityRole(AccessibilityRoleType.BUTTON)
    .enabled($$.quick.brightnessInputEnabled() && $$.quick.effectiveBrightnessPercent() < READER_CONTROL_BRIGHTNESS_MAX)
    .onClick($$.quick.guardedAction((): void => $$.quick.stepBrightness(1)));
}
