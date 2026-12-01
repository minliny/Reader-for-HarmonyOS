import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { readerControlActor, readerControlPaidResponses, readerControlUnit, readerControlLerp, type ReaderControlActorFrame } from './ReaderControlActorGeometry';
import { readerControlAutoPageMinimumFacts, readerControlAutoPageStatusLabel, measureReaderControlAutoPageMinimum, readerControlAutoPageMinimumFonts, type ReaderControlAutoPageMinimumProfile, type ReaderControlAutoPageTextMinimum } from './ReaderControlAutoPageMinimum';
import { readerControlModuleProfileMatches, readerControlModuleFactsMatch, type ReaderControlPreparedModuleProfile, type ReaderControlModuleFacts } from './ReaderControlMinimumMeasurement';
import { TYPE_READER_PANEL_LABEL, TYPE_READER_PANEL_NUMBER, TYPE_APP_ROW_DETAIL, TYPE_READER_PANEL_META, TYPE_READER_AUTO_SPEED_LABEL_FULL, TYPE_READER_AUTO_SPEED_LABEL_QUICK, TYPE_READER_AUTO_SPEED_VALUE_FULL, TYPE_READER_AUTO_SPEED_VALUE_QUICK, TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE, TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL, TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META, TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE, TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL, TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META, TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE, TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';

import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { ReaderIslandAction, ReaderIslandControlFrame, ReaderIslandSwitchRow, readerIslandTransportLayout }
  from './ReaderIslandControlStyle';
import { READER_ISLAND_C1_STRIP_HEIGHT, ReaderIslandC1PlaybackStrip, ReaderIslandCapsuleStepper, ReaderIslandTealSliderRow,
  ReaderIslandTimerMoreRow } from './ReaderIslandRefinedControls';
import type { ReaderPageTurnStyle } from '../application/ReaderSettingsState';
import { READER_ISLAND_PLAYBACK_INSET_X, READER_ISLAND_PLAYBACK_INSET_Y, READER_ISLAND_PLAYBACK_ACTION_GAP,
  READER_ISLAND_PLAYBACK_STATUS_GAP, type ReaderIslandPlaybackLayout } from './ReaderIslandPlaybackLayout';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../app/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { ReaderActionAccessibility, readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerReadableFontScale, readerScaledWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderControlQuickBack } from './ReaderControlQuickBack';
import { PathShape } from '@ohos.arkui.shape';
import { sampleReaderControlMotionPresentation, ReaderControlMotionPathCache, readerControlMotionClipRects, readerControlMotionClipPath,
  type ReaderControlMotionPresentation, type ReaderControlMotionClipRect } from './ReaderControlMotionPresentation';
import { createReaderControlMorphScroll, advanceReaderControlMorphScroll, observeReaderControlMorphScroll,
  readerControlMorphScrollTranslation, readerControlMorphScrollExtent, readerControlMorphScrollAllowsNative,
  readerControlMorphScrollPath, sampleReaderControlMorphScrollPath,
  type ReaderControlMorphScrollPath, type ReaderControlMorphScrollState } from './ReaderControlMorphScroll';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import {
  READER_AUTO_PAGE_FULL_MAX_MINUTES, READER_AUTO_PAGE_FULL_MAX_SECONDS,
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS, READER_AUTO_PAGE_FULL_MIN_MINUTES,
  READER_AUTO_PAGE_FULL_MIN_SECONDS, READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS, normalizeReaderAutoPageSpeedSeconds,
} from './ReaderAutoPageFullState';
import type { ReaderControlForm } from './ReaderControlSessionState';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

import {
  sampleReaderControlAutoPage, readerControlPlaybackSourceKind, readerControlPlaybackMeasuredSource,
  type ReaderControlAutoPageFrame, type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlPlaybackGeometry';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { ReaderControlTimerWheel } from './ReaderControlTimerWheel';
import { FrameCallback } from '@kit.ArkUI';
import { prepareReaderFontFamily } from '../../../ui/foundation/ReaderFonts';

import { readerControlExtentFits, type ReaderControlCandidateWidths, type ReaderControlModuleMeasurer, type ReaderControlModuleMinimum } from './ReaderLayoutGeometry';
import { readerControlPlaybackProfileMatches, type ReaderControlPlaybackProfileReceipt,
  type ReaderControlPlaybackProfileReader, type ReaderControlPlaybackProfileData } from './ReaderControlPlaybackProfile';

class ReaderAutoPageProfileFrame extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(): void { this.action(); }
  onIdle(): void {}
}

type ReaderAutoPageIslandTransport = 'previous' | 'next' | 'stop' | 'toggle';

/** Restored 1938:6245 content-only actor tree. No Full-sheet adapter, local
 * animation clock, background, grabber or Full header. Existing playback,
 * wheel and native range-input business commands are supplied by the owner. */
@Component
export struct ReaderControlAutoPageContent {
  @StorageProp('readerAppScheme') @Watch('reportMorphActor') private appScheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private readerWindowMetricsRevision: number = 0;
  @StorageProp('readerAppForeground') @Watch('syncRunningPulse') private foreground: boolean = true;
  @StorageProp('readerReduceMotion') @Watch('syncRunningPulse') private reducedMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) && isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  // Pure retained source projections have no Scroll, IDs, callbacks or modal hosts.
  @Prop fixedIsland: boolean = false;
  @Prop sourceOnly: 'none' | 'quick' | 'full' = 'none';
  @Prop @Watch('onPreparedMinimumChanged') preparedMinimum: ReaderControlPreparedModuleProfile | undefined = undefined;
  @Prop preparedMinimumRequired: boolean = false;
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  @Prop @Watch('onSourceMinimumChanged') sourceMinimum: ReaderControlPlaybackProfileReceipt | undefined = undefined;
  @Prop @Watch('onSourceMinimumChanged') sourceMinimumIdentity: string = '';
  @Prop @Watch('onSourceMinimumChanged') sourceMinimumKey: string = '';
  @Prop @Watch('onSourceMinimumChanged') sourceMinimumMetricsRevision: number = -1;
  @Prop @Watch('publishMinimumMeasurer') minimumIdentity: string = '';
  @Prop @Watch('onPreparedMinimumChanged') minimumKey: string = '';
  onMinimumMeasurerReady: (identity: string, measurer: ReaderControlModuleMeasurer | undefined,
    profileReader?: ReaderControlPlaybackProfileReader) => void =
    (_identity: string, _measurer: ReaderControlModuleMeasurer | undefined,
      _profileReader?: ReaderControlPlaybackProfileReader): void => {};
  private adoptedPrepared: ReaderControlPreparedModuleProfile | undefined = undefined;
  private presentationPrepared(): ReaderControlPreparedModuleProfile | undefined {
    const current = this.preparedMinimum;
    if (current !== undefined && current.identity === this.minimumIdentity && current.key === this.minimumKey &&
      readerControlModuleProfileMatches(current.moduleData, 'autoPage') && readerControlModuleFactsMatch(current.facts, 'autoPage')) return current;
    const adopted = this.adoptedPrepared;
    return this.preparedMinimumRequired && adopted !== undefined &&
      readerControlModuleProfileMatches(adopted.moduleData, 'autoPage') && readerControlModuleFactsMatch(adopted.facts, 'autoPage') ? adopted : undefined;
  }
  private preparedProfile(): ReaderControlAutoPageMinimumProfile | undefined {
    return this.presentationPrepared()?.moduleData.autoPage;
  }
  private adoptedPreparedKey: string = '';
  private onPreparedMinimumChanged(): void {
    if (!this.preparedMinimumRequired) { this.onMinimumKeyChanged(); return; }
    const prepared = this.preparedMinimum;
    if (prepared === undefined || prepared.identity !== this.minimumIdentity || prepared.key !== this.minimumKey ||
      !readerControlModuleProfileMatches(prepared.moduleData, 'autoPage') || !readerControlModuleFactsMatch(prepared.facts, 'autoPage')) return;
    this.adoptedPrepared = prepared;
    const adopted = `${prepared.identity}|${prepared.key}`;
    if (adopted === this.adoptedPreparedKey) return;
    this.adoptedPreparedKey = adopted;
    this.onMinimumKeyChanged();
  }
  private minimumMounted: boolean = false;
  private minimumFontsReady: boolean = false;
  private minimumOpening: number = 0;
  private publishedMinimumIdentity: string = '';
  private readonly minimumProfiles: Map<string, ReaderControlAutoPageMinimumProfile> = new Map();
  private minimumProfileTicket: string = '';
  private minimumMeasurer: ReaderControlModuleMeasurer | undefined = undefined;
  private minimumQuickScrollOffset: number = 0;
  private minimumScrollPath: ReaderControlMorphScrollPath | undefined = undefined;
  private minimumLastProgress: number = 0;
  @Prop @Watch('onSourceDetachedChanged') sourceDetached: boolean = false;
  @Prop sourceHandoffPending: boolean = false;
  @Prop sourceTransferGeneration: number = 0;
  onMorphActorRetired: (generation: number, actorId: string) => void = (_generation: number, _actorId: string): void => {};
  onMorphActorVisible: (kind: ReaderSessionMorphSourceKind) => void =
    (_kind: ReaderSessionMorphSourceKind): void => {};

  private currentInputEnabled(): boolean {
    return (!this.preparedMinimumRequired || this.presentationPrepared()?.ownerCurrent?.() === true) &&
      this.interactionEnabled && (this.inputCurrent?.() ?? true);
  }

  private timerEditable(): boolean {
    return this.currentInputEnabled() && this.status === 'stopped';
  }

  private onSourceDetachedChanged(): void {
    this.syncRunningPulse();
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    const measured = this.form === 'full' ? this.fullMeasurement : this.quickMeasurement;
    if (measured === undefined || measured.width <= 0 || measured.height <= 0) return;
    this.reportMorphActor();
    this.onMorphActorVisible(readerControlPlaybackSourceKind('autoPage', this.form));
  }

  private reportActorVisible(full: boolean, visible: boolean, ratio: number): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached || !visible || ratio <= 0 ||
      (this.form === 'full') !== full) return;
    this.reportMorphActor();
    this.onMorphActorVisible(readerControlPlaybackSourceKind('autoPage', this.form));
  }
  @Prop moreSheetMode: boolean = false;
  @Prop fontScale: number = 1;
  @Prop chapterTitle: string = '';
  @Prop pageTurnStyle: ReaderPageTurnStyle = 'cover';
  onOpenMore: () => void = (): void => {};
  @Prop @Watch('onMotionChanged') motionProgress: number = 0;
  @Prop availableWidth: number = 286;
  @Prop availableHeight: number = 190;
  @Prop expandedLayout: boolean = false;
  @Prop @Watch('onMotionChanged') interactionEnabled: boolean = true;
  inputCurrent?: () => boolean;
  @Prop @Watch('reportMorphActor') form: ReaderControlForm = 'quick';
  @Prop @Watch('onStatusChanged') status: ReaderAutoPageStatus = 'stopped';
  @Prop @Watch('publishMinimumMeasurer') timerSummaryText: string = '15:00';
  @Prop timerMinutes: number = 15;
  @Prop timerSeconds: number = 0;
  @Prop @Watch('onSpeedSecondsChanged') speedSeconds: number = 8;
  @Prop followHighlight: boolean = false;
  @Prop canPreviousChapter: boolean = false;
  @Prop canNextChapter: boolean = false;
  onPreviousChapter: () => void = (): void => {};
  onToggleRunning: () => void = (): void => {};
  onStop: () => void = (): void => {};
  onNextChapter: () => void = (): void => {};
  onTimerChange: (minutes: number, seconds: number) => void =
    (_minutes: number, _seconds: number): void => {};
  onSpeedChange: (seconds: number, onDeclined?: () => void) => void =
    (_seconds: number, onDeclined?: () => void): void => { onDeclined?.(); };
  onFollowHighlightChange: (enabled: boolean) => void = (_enabled: boolean): void => {};

  onBack: () => void = (): void => {};
  onMorphActorMeasured: (kind: ReaderSessionMorphSourceKind, left: number, top: number,
    width: number, height: number) => void =
    (_kind: ReaderSessionMorphSourceKind, _left: number, _top: number, _width: number, _height: number): void => {};
  @State private speedPreviewSeconds: number = -1;
  @State private pendingSpeedSeconds: number = -1;
  private observedSpeedSeconds: number | undefined;
  private speedChangeGeneration: number = 0;
  @State private scrollMotion: ReaderControlMorphScrollState = createReaderControlMorphScroll();
  @Prop fullViewportHeight: number = 666;
  private readonly scroller: Scroller = new Scroller();
  private quickMeasurement: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  private fullMeasurement: ReaderControlPlaybackMeasuredRect | undefined = undefined;
  private quickMeasurementMetrics: number = -1;
  private fullMeasurementMetrics: number = -1;
  private quickMeasurementScope: string = '';
  private fullMeasurementScope: string = '';
  private fullMeasurementScrollOffset: number = 0;
  private islandMeasurementScrollOffset: number = 0;
  private cachedProgress: number = -1;
  private cachedWidth: number = -1;
  private cachedMinimumKey: string = '';
  private cachedFrame: ReaderControlAutoPageFrame = sampleReaderControlAutoPage(0, 286);
  @State private runningPulseHigh: boolean = false;
  private runningPulseVisible: boolean = false;

  private p(): number { return readerControlUnit(this.motionProgress); }
  private frame(): ReaderControlAutoPageFrame {
    const minimum = this.minimumProfile();
    const key = this.sourceOnly !== 'none' ? (this.sourceMinimumCurrent() ? this.sourceMinimumKey : '') :
      this.preparedMinimumRequired ? this.presentationPrepared()?.key ?? '' : this.minimumKey;
    if (this.cachedProgress !== this.motionProgress || this.cachedWidth !== this.availableWidth ||
      this.cachedMinimumKey !== key) {
      this.cachedProgress = this.motionProgress; this.cachedWidth = this.availableWidth;
      this.cachedMinimumKey = key;
      this.cachedFrame = sampleReaderControlAutoPage(this.motionProgress, this.availableWidth, minimum);
    }
    return this.cachedFrame;
  }

  aboutToAppear(): void {
    if (this.sourceOnly !== 'none') return;
    this.minimumMounted = true;
    const opening = ++this.minimumOpening;
    void Promise.all(readerControlAutoPageMinimumFonts().map((family: string): Promise<void> =>
      prepareReaderFontFamily(family))).then((): void => {
      if (!this.minimumMounted || opening !== this.minimumOpening) return;
      this.minimumFontsReady = true;
      this.publishMinimumMeasurer();
    }).catch((): void => {});

    if (this.preparedMinimumRequired) this.onPreparedMinimumChanged();
  }

  aboutToDisappear(): void {
    this.clearPendingSpeed();
    this.speedPreviewSeconds = -1;
    this.adoptedPrepared = undefined;
    this.adoptedPreparedKey = '';

    this.minimumMounted = false;
    this.syncRunningPulse();
    this.minimumMeasurer = undefined;
    this.minimumOpening += 1;
    if (this.publishedMinimumIdentity.length > 0) this.onMinimumMeasurerReady(this.publishedMinimumIdentity, undefined);
    this.minimumProfiles.clear();
  }

  private onStatusChanged(): void {
    this.publishMinimumMeasurer();
    this.syncRunningPulse();
  }

  private syncRunningPulse(): void {
    const running = this.minimumMounted && this.runningPulseVisible && this.foreground && !this.reducedMotion &&
      this.sourceOnly === 'none' && !this.sourceDetached && this.status === 'running' && this.currentInputEnabled();
    if (running === this.runningPulseHigh) return;
    const timing = motionAnimateParam('reader.autoPage.pulse.half');
    this.getUIContext().animateTo(running ? { duration: timing.duration, curve: timing.curve, iterations: -1,
      playMode: PlayMode.Alternate } : { duration: 0 }, (): void => { this.runningPulseHigh = running; });
  }

  private publishMinimumMeasurer(): void {
    if (!this.minimumMounted || !this.minimumFontsReady || this.minimumIdentity.length === 0) return;
    if (this.publishedMinimumIdentity.length > 0 && this.publishedMinimumIdentity !== this.minimumIdentity)
      this.onMinimumMeasurerReady(this.publishedMinimumIdentity, undefined);
    const identity = this.minimumIdentity;
    this.publishedMinimumIdentity = identity;
    const facts = readerControlAutoPageMinimumFacts({ status: this.status, timerSummary: this.timerSummaryText });
    const status = facts.status, timerSummary = facts.timerSummary;
    if (this.preparedMinimumRequired) {
      this.onMinimumFactsChanged(identity, { module: 'autoPage', autoPage: facts });
      return;
    }
    const cache = new Map<string, ReaderControlAutoPageMinimumProfile>();
    let measurer: ReaderControlModuleMeasurer;
    measurer = (widths: ReaderControlCandidateWidths, key: string): ReaderControlModuleMinimum | undefined => {
        if (!this.minimumMounted || identity !== this.minimumIdentity || this.minimumMeasurer !== measurer) return undefined;
        let profile = cache.get(key);
        if (profile === undefined) {
          profile = measureReaderControlAutoPageMinimum(this.getUIContext(), widths, status, timerSummary);
          if (profile === undefined) return undefined;
          cache.set(key, profile);
        }
        const ticket = key.slice(0, key.lastIndexOf('|'));
        if (ticket !== this.minimumProfileTicket) {
          const selected = this.minimumProfiles.get(this.minimumKey);
          this.minimumProfiles.clear();
          if (selected !== undefined) this.minimumProfiles.set(this.minimumKey, selected);
          this.minimumProfileTicket = ticket;
        }
        this.minimumProfiles.set(key, profile);
        return profile.minimum;
      };
    this.minimumMeasurer = measurer;
    const profileReader: ReaderControlPlaybackProfileReader = (key: string): ReaderControlPlaybackProfileData | undefined => {
      if (!this.minimumMounted || identity !== this.minimumIdentity || this.minimumMeasurer !== measurer) return undefined;
      const profile = cache.get(key);
      return profile === undefined ? undefined : { autoPage: profile, autoPageFacts: facts };
    };
    this.onMinimumMeasurerReady(identity, measurer, profileReader);
  }

  private minimumProfile(): ReaderControlAutoPageMinimumProfile | undefined {
    if (this.sourceOnly !== 'none') return this.sourceMinimumCurrent() ? this.sourceMinimum?.data.autoPage : undefined;
    return this.preparedMinimumRequired ? this.preparedProfile() : this.preparedProfile() ?? this.minimumProfiles.get(this.minimumKey);
  }

  private sourceMinimumCurrent(): boolean {
    return this.sourceMinimumMetricsRevision === this.readerWindowMetricsRevision &&
      readerControlPlaybackProfileMatches(this.sourceMinimum, 'autoPage', this.sourceMinimumIdentity,
        this.sourceMinimumKey, this.sourceMinimumMetricsRevision);
  }

  private onSourceMinimumChanged(): void { this.cachedProgress = -1; }

  private onMinimumKeyChanged(): void {
    this.cachedProgress = -1;
    if (!this.minimumMounted || this.sourceOnly !== 'none') return;
    const identity = this.minimumIdentity, key = this.minimumKey;
    this.getUIContext().postFrameCallback(new ReaderAutoPageProfileFrame((): void => {
      if (!this.minimumMounted || this.sourceOnly !== 'none' || identity !== this.minimumIdentity || key !== this.minimumKey) return;
      this.rebindMinimumMorphSource();
    }));
  }

  private morphMeasurementScope(): string {
    const frame = this.fixedIsland ? undefined : this.frame();
    return JSON.stringify([this.minimumIdentity, this.availableWidth, this.availableHeight, this.fullViewportHeight,
      this.form, this.fixedIsland ? 0 : this.p(), this.readerWindowMetricsRevision, this.fixedIsland, frame?.content.x, frame?.content.y,
      frame?.control.x, frame?.control.y]);
  }

  private rebindMinimumMorphSource(): void {
    if (this.naturalMorphMeasurementCurrent()) this.reportMorphActor();
  }

  private naturalMorphMeasurementCurrent(): boolean {
    if (this.minimumIdentity.length === 0) return true;
    if (this.minimumProfile() === undefined || (!this.fixedIsland && (this.form === 'quick' ? this.p() !== 0 : this.p() !== 1))) return false;
    const full = this.form === 'full';
    const measured = full ? this.fullMeasurement : this.quickMeasurement;
    const metrics = full ? this.fullMeasurementMetrics : this.quickMeasurementMetrics;
    const scope = full ? this.fullMeasurementScope : this.quickMeasurementScope;
    const width = full ? this.frame().control.width : this.availableWidth;
    const height = full ? this.frame().control.height : this.fixedIsland ? this.islandPlaybackHeight() : this.availableHeight;
    if (measured === undefined || metrics !== this.readerWindowMetricsRevision || scope !== this.morphMeasurementScope()) return false;
    const sizeError = Math.max(Math.abs(measured.width - width), Math.abs(measured.height - height));
    return this.fixedIsland && !full ? sizeError <= 0.5 : sizeError < 0.1;
  }

  private textMetric(name: string, fallback: number): number {
    const profile = this.minimumProfile();
    if (profile === undefined) return fallback;
    const quick = this.textProfileMetric(profile.quickText, name);
    return readerControlLerp(quick, this.textProfileMetric(profile.fullText, name), this.p());
  }

  private textProfileMetric(profile: ReaderControlAutoPageTextMinimum, name: string): number {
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
  private onMotionChanged(): void {
    this.syncRunningPulse();
    if (this.sourceOnly !== 'none') return;
    const p = this.p();
    if (this.minimumLastProgress === 0 && p > 0 && this.minimumQuickScrollOffset > 0)
      this.minimumScrollPath = readerControlMorphScrollPath(0, this.minimumQuickScrollOffset);
    this.minimumLastProgress = p;
    this.syncMorphScroll();
    if (!this.sharedInput()) this.speedPreviewSeconds = -1;
  }
  private syncMorphScroll(): void {
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    const path = this.minimumScrollPath;
    if (path !== undefined) {
      const target = sampleReaderControlMorphScrollPath(path, this.p());
      this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion, offset, false);
      if (Math.abs(offset - target) > .1) this.scroller.scrollTo({ xOffset: 0, yOffset: target, animation: false });
      if (this.currentInputEnabled() && (this.p() === 0 || this.p() === 1)) {
        this.minimumQuickScrollOffset = this.p() === 0 ? path.quickOffset : 0;
        this.minimumScrollPath = undefined;
      }
      return;
    }
    if (this.quickMinimumScrollPresentation()) {
      this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion, offset, false);
      this.minimumQuickScrollOffset = offset;
      return;
    }
    const update = advanceReaderControlMorphScroll(this.scrollMotion, this.motionProgress,
      this.currentInputEnabled(), offset);
    this.scrollMotion = update.state;
    if (update.targetOffset !== undefined) {
      this.scroller.scrollTo({ xOffset: 0, yOffset: update.targetOffset, animation: false });
      this.onFullDidScroll();
    }
  }
  private onFullDidScroll(): void {
    if (this.sourceOnly !== 'none') return;
    const offset = this.scroller.currentOffset()?.yOffset;
    if (offset === undefined || !Number.isFinite(offset)) return;
    this.scrollMotion = observeReaderControlMorphScroll(this.scrollMotion,
      offset, this.fullInput());
    if (this.quickMinimumScrollPresentation()) this.minimumQuickScrollOffset = offset;
    this.reportMorphActor();
  }
  private nativeScrollDelta(y: number, source: ScrollSource): OffsetResult {
    if (this.quickMinimumScrollInput() || (this.minimumScrollPath !== undefined && source === ScrollSource.SCROLLER))
      return { xOffset: 0, yOffset: y };
    return { xOffset: 0, yOffset: readerControlMorphScrollAllowsNative(this.scrollMotion,
      this.fullInput(), source === ScrollSource.SCROLLER) ? y : 0 };
  }
  private sharedScrollTranslation(): number {
    if (this.minimumScrollPath !== undefined) return this.scrollMotion.nativeScrollOffset -
      sampleReaderControlMorphScrollPath(this.minimumScrollPath, this.p());
    if (this.quickMinimumScrollPresentation()) return 0;
    return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress);
  }

  private quickMinimumScrollInput(): boolean {
    return this.currentInputEnabled() && this.quickMinimumScrollPresentation();
  }

  private quickMinimumScrollPresentation(): boolean {
    const profile = this.minimumProfile();
    return this.p() === 0 && profile !== undefined &&
      !readerControlExtentFits(profile.minimum.quick.heightVp, this.availableHeight);
  }
  private fullOnlyScrollTranslation(): number {
    return readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'fullOnly');
  }

  private fullInput(): boolean { return this.currentInputEnabled() && (this.fixedIsland || this.p() === 1); }
  private cachedPaint: ReaderControlMotionPresentation | undefined = undefined;
  private paintProgress: number = -1;
  private presentation(): ReaderControlMotionPresentation {
    if (this.cachedPaint === undefined || this.paintProgress !== this.motionProgress) {
      this.paintProgress = this.motionProgress;
      this.cachedPaint = sampleReaderControlMotionPresentation(this.motionProgress, this.reducedMotion);
    }
    return this.cachedPaint;
  }
  private sharedPaintRect(kind: 'control' | 'speed', p: number): ReaderControlMotionClipRect {
    const profile = this.minimumProfile();
    const f = sampleReaderControlAutoPage(p, this.availableWidth, profile);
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
  private pathCache: ReaderControlMotionPathCache<PathShape> = new ReaderControlMotionPathCache<PathShape>(
    (path: string): PathShape => new PathShape().commands(path));
  private clipMinimumKey: string = '';
  private sharedClip(kind: 'control' | 'speed'): PathShape {
    const key = this.sourceOnly !== 'none' ? (this.sourceMinimumCurrent() ? this.sourceMinimumKey : '') :
      this.preparedMinimumRequired ? this.presentationPrepared()?.key ?? '' : this.minimumKey;
    if (this.clipMinimumKey !== key) {
      this.clipMinimumKey = key;
      this.pathCache = new ReaderControlMotionPathCache<PathShape>((path: string): PathShape => new PathShape().commands(path));
    }
    const density = this.getUIContext().vp2px(1);
    return this.pathCache.sample(kind, [this.motionProgress, this.availableWidth, this.fullViewportHeight,
      this.minimumProfile()?.quick.contentHeight ?? 0, this.minimumProfile()?.full.contentHeight ?? 0,
      this.scrollMotion.fullScrollOffset, density], (): string => {
      const rects = readerControlMotionClipRects(this.p(), this.sharedPaintRect(kind, 1),
        this.sharedPaintRect(kind, this.p()), this.sharedPaintRect(kind, 0),
        this.fullViewportHeight, this.scrollMotion.fullScrollOffset);
      if (kind === 'control') for (const rect of rects) rect.y -= 5;
      return readerControlMotionClipPath(rects, density);
    });
  }
  private sharedInput(): boolean {
    return this.currentInputEnabled() && (this.fixedIsland || this.p() === 0 || this.p() === 1);
  }
  private contentWidth(): number { return this.frame().content.width; }
  private sectionInnerWidth(): number { return Math.max(0, this.frame().content.width - 8); }
  private actorId(full: boolean): string {
    if (this.sourceOnly !== 'none') return '';
    if ((this.form === 'full') === full) return readerSessionMorphActorId(readerControlPlaybackSourceKind('autoPage', this.form));
    return full ? 'reader-control-auto-page-playback' : 'reader-control-auto-page-viewport';
  }
  private measureActor(full: boolean, area: Area): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached) return;
    const rect: ReaderControlPlaybackMeasuredRect = { left: Number(area.globalPosition.x),
      top: Number(area.globalPosition.y), width: Number(area.width), height: Number(area.height) };
    if (full) {
      const offset = this.scroller.currentOffset()?.yOffset;
      if (offset === undefined || !Number.isFinite(offset)) return;
      this.fullMeasurement = rect;
      this.fullMeasurementMetrics = this.readerWindowMetricsRevision;
      this.fullMeasurementScope = this.morphMeasurementScope();
      this.fullMeasurementScrollOffset = offset;
    } else {
      this.quickMeasurement = rect;
      if (this.fixedIsland) this.islandMeasurementScrollOffset = this.scroller.currentOffset()?.yOffset ?? 0;
      this.quickMeasurementMetrics = this.readerWindowMetricsRevision;
      this.quickMeasurementScope = this.morphMeasurementScope();
    }
    this.reportMorphActor();
  }
  private reportMorphActor(): void {
    if (this.sourceOnly !== 'none' || this.sourceDetached || !this.naturalMorphMeasurementCurrent()) return;
    const full = this.fullMeasurement;
    let scrolled: ReaderControlPlaybackMeasuredRect | undefined = undefined;
    if (this.form === 'full' && full !== undefined) {
      const offset = this.scroller.currentOffset()?.yOffset;
      if (offset === undefined || !Number.isFinite(offset)) return;
      scrolled = { left: full.left, top: full.top - (offset - this.fullMeasurementScrollOffset),
        width: full.width, height: full.height };
    }
    const quick = this.quickMeasurement;
    const islandOffset = this.fixedIsland ? (this.scroller.currentOffset()?.yOffset ?? 0) - this.islandMeasurementScrollOffset : 0;
    const scrolledQuick: ReaderControlPlaybackMeasuredRect | undefined = quick === undefined || islandOffset === 0 ? quick :
      { left: quick.left, top: quick.top - islandOffset, width: quick.width, height: quick.height };
    const rect = readerControlPlaybackMeasuredSource(this.form, scrolledQuick, scrolled);
    if (rect !== undefined) this.onMorphActorMeasured(readerControlPlaybackSourceKind('autoPage', this.form),
      rect.left, rect.top, rect.width, rect.height);
  }

  build() {
    if (this.moreSheetMode) {
      this.moreSheetContent();
    } else if (!this.preparedMinimumRequired || this.presentationPrepared() !== undefined) {
    if (this.fixedIsland && this.sourceOnly === 'none') {
      this.islandContent();
    } else if (this.fixedIsland && this.sourceOnly === 'quick') {
      if (this.sourceMinimumCurrent() || this.sourceMinimumIdentity.length === 0) this.islandPlaybackContents();
    } else if (this.sourceOnly !== 'none') {
      if (this.sourceMinimumCurrent() || (this.sourceMinimum === undefined && this.sourceMinimumIdentity.length === 0 &&
        this.sourceMinimumKey.length === 0 && this.sourceMinimumMetricsRevision === -1)) this.launchSourceContent();
    } else {
      this.normalContent();
    }

    }
  }

  private islandPlaybackLayout(): ReaderIslandPlaybackLayout {
    this.readerWindowMetricsRevision;
    return readerIslandTransportLayout(this.availableWidth, ReaderWindowCoordinator.metrics().systemFontScale, 3);
  }

  private islandPlaybackHeight(): number { return READER_ISLAND_C1_STRIP_HEIGHT; }

  private shouldScrollIsland(): boolean {
    return this.availableHeight < 188 || this.fontScale >= 1.3;
  }

  private autoPageStripProgress(): number {
    const span = Math.max(1, READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS - READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS);
    return Math.min(100, Math.max(0, Math.round(((this.effectiveSpeedSeconds() - READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) / span) * 100)));
  }

  private autoPageStripStatus(): string {
    if (this.status === 'running') return `自动翻页中 · ${this.effectiveSpeedSeconds()}s`;
    if (this.status === 'paused') return `已暂停 · ${this.effectiveSpeedSeconds()}s`;
    return `${this.effectiveSpeedSeconds()}秒/页 · 待机`;
  }

  private autoPageTimerShortLabel(): string {
    const minutes = this.currentTimerValue(true);
    const seconds = this.currentTimerValue(false);
    if (minutes === 0 && seconds === 0) return '定时：不限';
    if (seconds === 0) return `定时：${minutes}分`;
    return `定时：${this.timerSummaryText}`;
  }

  private cycleIslandTimerPreset(): void {
    if (!this.timerEditable()) return;
    const presets = [0, 15, 30, 45, 60];
    const currentMin = this.currentTimerValue(true);
    const currentSec = this.currentTimerValue(false);
    const currentIdx = currentSec === 0 ? presets.indexOf(currentMin) : -1;
    const nextMin = currentIdx >= 0 ? presets[(currentIdx + 1) % presets.length] : 15;
    this.onTimerChange(nextMin, 0);
  }

  private pageTurnStyleName(style: ReaderPageTurnStyle): string {
    if (style === 'slide') return '平移翻页';
    if (style === 'simulation') return '拟真翻页';
    if (style === 'scroll') return '上下滚动';
    if (style === 'none') return '无动画';
    return '覆盖翻页';
  }

  @Builder
  private islandRows() {
    Column({ space: 6 }) {
      if (!this.sourceDetached) {
        this.islandPlayback();
      } else if (this.sourceHandoffPending) {
        Blank().width(this.availableWidth).height(this.islandPlaybackHeight())
          .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => {
            if (visible && ratio > 0) this.onMorphActorVisible(readerControlPlaybackSourceKind('autoPage', this.form));
          });
      } else {
        Blank().height(this.islandPlaybackHeight());
      }
      ReaderIslandTealSliderRow({
        scheme: this.appScheme,
        frosted: this.isFrostedInner(),
        label: '翻页间隔',
        readout: `${this.effectiveSpeedSeconds()}秒`,
        readoutWidth: 44,
        value: this.effectiveSpeedSeconds(),
        min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
        max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
        step: 1,
        enabledInput: this.sharedInput(),
        sliderId: this.speedActorId('slider'),
        accessibleLabel: '自动翻页间隔',
        onSliderChange: (value: number, mode: SliderChangeMode): void => this.changeSpeedSlider(value, mode),
      });
      ReaderIslandTimerMoreRow({
        scheme: this.appScheme,
        frosted: this.isFrostedInner(),
        timerText: this.autoPageTimerShortLabel(),
        moreText: '更多',
        enabledInput: this.currentInputEnabled(),
        timerEnabledInput: this.timerEditable(),
        reduceMotion: this.reducedMotion,
        timerButtonId: 'reader-control-auto-page-timer-cycle',
        moreButtonId: 'reader-control-auto-page-more',
        onCycleTimer: (): void => this.cycleIslandTimerPreset(),
        onOpenMore: (): void => { if (this.currentInputEnabled()) this.onOpenMore(); },
      });
    }.width('100%');
  }

  @Builder
  private islandContent() {
    Column() {
      if (this.shouldScrollIsland()) {
        Scroll(this.scroller) {
          this.islandRows();
        }.width('100%').height('100%').scrollBar(BarState.Off).edgeEffect(EdgeEffect.None)
          .onDidScroll((): void => this.reportMorphActor());
      } else {
        Column() {
          this.islandRows();
        }.width('100%').height('100%').justifyContent(FlexAlign.Start);
      }
    }.id(this.moduleRootId()).width(this.availableWidth).height(this.availableHeight)
      .hitTestBehavior(this.currentInputEnabled() ? HitTestMode.Default : HitTestMode.None).clip(true);
  }

  @Builder
  private moreSheetContent() {
    Column({ space: 12 }) {
      Column({ space: 10 }) {
        Row() {
          Text('每页停留时间')
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .lineHeight('20fp')
            .layoutWeight(1);
          Text(`${this.effectiveSpeedSeconds()} 秒/页`)
            .id(this.speedActorId('current'))
            .fontSize(14)
            .fontWeight(FontWeight.Bold)
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .fontFeature('"tnum" 1')
            .lineHeight('20fp');
        }.width('100%');
        Row({ space: 8 }) {
          Slider({
            value: this.effectiveSpeedSeconds(),
            min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
            max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
            step: 1,
          })
            .layoutWeight(1)
            .height(34)
            .attributeModifier(new ReaderPaperMaterial())
            .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .trackColor(readerAppColor('TOK_READ_SLIDER_TRACK', this.appScheme))
            .enabled(true)
            .accessibilityText('自动翻页间隔')
            .onChange((value: number, mode: SliderChangeMode): void => this.changeSpeedSlider(value, mode));
          ReaderIslandCapsuleStepper({
            scheme: this.appScheme,
            valueLabel: `${this.effectiveSpeedSeconds()}s`,
            minusLabel: '−',
            plusLabel: '+',
            minusAvailable: this.islandStepAvailable('speed', -1),
            plusAvailable: this.islandStepAvailable('speed', 1),
            enabledInput: this.currentInputEnabled(),
            reduceMotion: this.reducedMotion,
            minusId: 'reader-auto-page-more-speed-minus',
            valueId: 'reader-auto-page-more-speed-value',
            plusId: 'reader-auto-page-more-speed-plus',
            minusAccessibleLabel: '减少翻页间隔',
            plusAccessibleLabel: '增加翻页间隔',
            onMinus: (): void => { if (this.currentInputEnabled()) this.stepIslandSpeed(-1); },
            onPlus: (): void => { if (this.currentInputEnabled()) this.stepIslandSpeed(1); },
          });
        }.width('100%').alignItems(VerticalAlign.Center);
        Row({ space: 6 }) {
          ForEach([3, 5, 8, 12, 20], (preset: number): void => {
            Button(`${preset}秒`, { stateEffect: true })
              .layoutWeight(1)
              .height(32)
              .borderRadius(10)
              .backgroundColor(readerAppColor(this.effectiveSpeedSeconds() === preset ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL', this.appScheme))
              .border({
                width: TOK_BORDER_W,
                color: readerAppColor(this.effectiveSpeedSeconds() === preset ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE', this.appScheme),
              })
              .fontSize(12)
              .fontWeight(this.effectiveSpeedSeconds() === preset ? FontWeight.Medium : FontWeight.Regular)
              .fontColor(readerAppColor(this.effectiveSpeedSeconds() === preset ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
              .enabled(true)
              .onClick((): void => { if (this.currentInputEnabled()) this.commitSpeedSeconds(preset); });
          }, (preset: number): string => preset.toString());
        }.width('100%');
      }
      .width('100%')
      .padding(14)
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

      Column({ space: 10 }) {
        Row() {
          Text('定时停止')
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .lineHeight('20fp')
            .layoutWeight(1);
          Text(this.timerSummaryText)
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .fontFeature('"tnum" 1')
            .lineHeight('18fp');
        }.width('100%');
        if (this.status !== 'stopped') {
          Text('停止后可调整')
            .fontSize(12)
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
            .lineHeight('18fp')
            .width('100%');
        }
        Row({ space: 6 }) {
          ForEach([0, 15, 30, 45, 60], (minutes: number): void => {
            Button(minutes === 0 ? '关闭' : `${minutes}分`, { stateEffect: true })
              .layoutWeight(1)
              .height(32)
              .borderRadius(10)
              .backgroundColor(readerAppColor(
                this.currentTimerValue(true) === minutes && this.currentTimerValue(false) === 0 ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_PILL',
                this.appScheme,
              ))
              .border({
                width: TOK_BORDER_W,
                color: readerAppColor(
                  this.currentTimerValue(true) === minutes && this.currentTimerValue(false) === 0 ? 'TOK_READ_PRIMARY' : 'TOK_READ_STRIP_LINE',
                  this.appScheme,
                ),
              })
              .fontSize(12)
              .fontWeight(this.currentTimerValue(true) === minutes && this.currentTimerValue(false) === 0 ? FontWeight.Medium : FontWeight.Regular)
              .fontColor(readerAppColor(
                this.currentTimerValue(true) === minutes && this.currentTimerValue(false) === 0 ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK',
                this.appScheme,
              ))
              .enabled(this.status === 'stopped')
              .onClick((): void => { if (this.timerEditable()) this.onTimerChange(minutes, 0); });
          }, (minutes: number): string => minutes.toString());
        }.width('100%');
        Row() {
          Text('定时分钟')
            .fontSize(13)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .lineHeight('18fp')
            .layoutWeight(1);
          ReaderIslandCapsuleStepper({
            scheme: this.appScheme,
            valueLabel: `${this.currentTimerValue(true)}分`,
            minusLabel: '−',
            plusLabel: '+',
            minusAvailable: this.hasAdjacentTimerValue(true, -1),
            plusAvailable: this.hasAdjacentTimerValue(true, 1),
            enabledInput: this.timerEditable(),
            reduceMotion: this.reducedMotion,
            minusId: 'reader-auto-page-more-min-minus',
            valueId: 'reader-auto-page-more-min-value',
            plusId: 'reader-auto-page-more-min-plus',
            minusAccessibleLabel: '减少定时分钟',
            plusAccessibleLabel: '增加定时分钟',
            onMinus: (): void => { if (this.timerEditable() && this.hasAdjacentTimerValue(true, -1)) this.onTimerChange(this.adjacentTimerValue(true, -1), this.currentTimerValue(false)); },
            onPlus: (): void => { if (this.timerEditable() && this.hasAdjacentTimerValue(true, 1)) this.onTimerChange(this.adjacentTimerValue(true, 1), this.currentTimerValue(false)); },
          });
        }.width('100%').alignItems(VerticalAlign.Center);
        Row() {
          Text('定时秒数')
            .fontSize(13)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .lineHeight('18fp')
            .layoutWeight(1);
          ReaderIslandCapsuleStepper({
            scheme: this.appScheme,
            valueLabel: `${this.currentTimerValue(false)}秒`,
            minusLabel: '−',
            plusLabel: '+',
            minusAvailable: this.hasAdjacentTimerValue(false, -1),
            plusAvailable: this.hasAdjacentTimerValue(false, 1),
            enabledInput: this.timerEditable(),
            reduceMotion: this.reducedMotion,
            minusId: 'reader-auto-page-more-sec-minus',
            valueId: 'reader-auto-page-more-sec-value',
            plusId: 'reader-auto-page-more-sec-plus',
            minusAccessibleLabel: '减少定时秒钟',
            plusAccessibleLabel: '增加定时秒钟',
            onMinus: (): void => { if (this.timerEditable() && this.hasAdjacentTimerValue(false, -1)) this.onTimerChange(this.currentTimerValue(true), this.adjacentTimerValue(false, -1)); },
            onPlus: (): void => { if (this.timerEditable() && this.hasAdjacentTimerValue(false, 1)) this.onTimerChange(this.currentTimerValue(true), this.adjacentTimerValue(false, 1)); },
          });
        }.width('100%').alignItems(VerticalAlign.Center);
      }
      .width('100%')
      .padding(14)
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });

      Column({ space: 10 }) {
        ReaderIslandSwitchRow({
          scheme: this.appScheme,
          label: this.status === 'stopped' ? '跟随当前高亮位置翻页' : '跟随高亮（暂停或停止后可切换）',
          value: this.followHighlight,
          actionReady: this.currentInputEnabled() && this.status === 'stopped',
          onChange: (value: boolean): void => {
            if (this.currentInputEnabled() && this.status === 'stopped') this.onFollowHighlightChange(value);
          },
        });
        Divider().color(readerAppColor('TOK_LINE', this.appScheme)).strokeWidth(TOK_BORDER_W);
        Row() {
          Text('当前翻页方式')
            .fontSize(13)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .lineHeight('18fp')
            .layoutWeight(1);
          Text(`${this.pageTurnStyleName(this.pageTurnStyle)} · 随阅读设置`)
            .fontSize(12)
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
            .lineHeight('18fp');
        }.width('100%').alignItems(VerticalAlign.Center);
      }
      .width('100%')
      .padding(14)
      .borderRadius(14)
      .backgroundColor(readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appScheme) });
    }.width('100%');
  }

  private moduleRootId(): string {
    return 'reader-control-module-autoPage';
  }

  @Builder
  private islandPlayback() {
    Stack() { this.islandPlaybackContents(); }
      .id(this.actorId(false)).width(this.availableWidth).height(this.islandPlaybackHeight())
      .onDisAppear((): void => {
        if (this.sourceDetached && this.sourceTransferGeneration > 0)
          this.onMorphActorRetired(this.sourceTransferGeneration, this.actorId(false));
      })
      .onAreaChange((_old: Area, area: Area): void => this.measureActor(false, area))
      .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio));
  }

  @Builder
  private islandPlaybackContents() {
    ReaderIslandC1PlaybackStrip({
      scheme: this.appScheme,
      frosted: this.isFrostedInner(),
      mode: 'autoPage',
      chapterTitle: this.chapterTitle.length > 0 ? this.chapterTitle : '自动翻页',
      statusLabel: this.autoPageStripStatus(),
      playing: this.status === 'running',
      idle: this.status === 'stopped',
      progressPercent: this.autoPageStripProgress(),
      reduceMotion: this.reducedMotion,
      actionEnabled: this.sourceOnly === 'none' && this.currentInputEnabled(),
      previousAvailable: this.canPreviousChapter,
      toggleAvailable: true,
      stopAvailable: this.status !== 'stopped',
      nextAvailable: this.canNextChapter,
      previousId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-previous' : '',
      toggleId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-toggle' : '',
      stopId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-stop' : '',
      nextId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-next' : '',
      previousAccessibleLabel: '上一章',
      toggleAccessibleLabel: this.status === 'running' ? '暂停' : this.status === 'paused' ? '继续' : '开始',
      stopAccessibleLabel: '停止',
      nextAccessibleLabel: '下一章',
      pulseHigh: this.runningPulseHigh,
      onPulseVisibleChange: (visible: boolean): void => {
        if (this.sourceOnly === 'none') {
          this.runningPulseVisible = visible;
          this.syncRunningPulse();
        }
      },
      onPrevious: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.canPreviousChapter) this.onPreviousChapter();
      },
      onToggle: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled()) {
          this.reportMorphActor();
          this.onToggleRunning();
        }
      },
      onStop: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.status !== 'stopped') this.onStop();
      },
      onNext: (): void => {
        if (this.sourceOnly === 'none' && this.currentInputEnabled() && this.canNextChapter) this.onNextChapter();
      },
    });
  }

  @Builder
  private islandTransportRow(actions: ReaderAutoPageIslandTransport[]) {
    Row({ space: READER_ISLAND_PLAYBACK_ACTION_GAP }) {
      ForEach(actions, (action: ReaderAutoPageIslandTransport): void => {
        this.islandTransport(action, actions.length === 4);
      }, (action: ReaderAutoPageIslandTransport): string => action);
    }.width('100%').height(this.islandPlaybackLayout().rowHeight);
  }

  private islandTransportLabel(action: ReaderAutoPageIslandTransport): string {
    if (action === 'previous') return '上一章';
    if (action === 'next') return '下一章';
    if (action === 'stop') return '停止';
    return this.status === 'running' ? '暂停' : this.status === 'paused' ? '继续' : '开始';
  }

  private islandTransportAsset(action: ReaderAutoPageIslandTransport): string {
    if (action === 'previous') return 'reader_tts_make_previous';
    if (action === 'next') return 'reader_tts_make_next';
    if (action === 'stop') return 'reader_auto_full_stop';
    return this.status === 'running' ? 'reader_session_pause' : 'reader_auto_full_play';
  }

  private islandTransportAvailable(action: ReaderAutoPageIslandTransport): boolean {
    if (action === 'previous') return this.canPreviousChapter;
    if (action === 'next') return this.canNextChapter;
    if (action === 'stop') return this.status !== 'stopped';
    return true;
  }

  @Builder
  private islandTransport(action: ReaderAutoPageIslandTransport, emphasizeToggle: boolean) {
    ReaderIslandAction({
      scheme: this.appScheme, kind: 'transport', label: this.islandTransportLabel(action),
      tone: action === 'toggle' ? 'selected' : action === 'stop' ? 'stop' : 'normal',
      nativeId: this.sourceOnly === 'none' ? 'reader-control-auto-page-transport-' + action : '',
      icon: $r(`app.media.${this.islandTransportAsset(action)}`),
      actionReady: this.sourceOnly === 'none' && this.currentInputEnabled() && this.islandTransportAvailable(action),
      visualAvailable: this.islandTransportAvailable(action),
      onAction: (): void => {
        if (this.sourceOnly !== 'none' || !this.currentInputEnabled() || !this.islandTransportAvailable(action)) return;
        if (action === 'previous') this.onPreviousChapter();
        else if (action === 'next') this.onNextChapter();
        else if (action === 'stop') this.onStop();
        else { this.reportMorphActor(); this.onToggleRunning(); }
      },
    }).layoutWeight(emphasizeToggle && action === 'toggle' ? 1.25 : 1)
      .height(this.islandPlaybackLayout().rowHeight);
  }

  @Builder
  private islandTimerRow(minutes: boolean) {
    Row({ space: 4 }) {
      Text(minutes ? '分钟' : '秒钟').layoutWeight(1).fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight).fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme));
      this.islandStep(minutes ? 'minutes' : 'seconds', -1);
      Text(this.currentTimerValue(minutes).toString()).width(52).textAlign(TextAlign.Center)
        .fontFamily(TYPE_READER_PANEL_NUMBER.fontFamily).fontWeight(TYPE_READER_PANEL_NUMBER.fontWeight).fontSize(TYPE_READER_PANEL_NUMBER.fontSizeFp).fontFeature('"tnum" 1').fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme));
      this.islandStep(minutes ? 'minutes' : 'seconds', 1);
    }.width('100%');
  }

  private islandStepAvailable(metric: 'speed' | 'minutes' | 'seconds', delta: number): boolean {
    if (metric === 'speed') {
      return delta < 0 ? this.effectiveSpeedSeconds() > READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS :
        this.effectiveSpeedSeconds() < READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS;
    }
    return this.hasAdjacentTimerValue(metric === 'minutes', delta);
  }

  @Builder
  private islandStep(metric: 'speed' | 'minutes' | 'seconds', delta: number) {
    ReaderIslandAction({
      scheme: this.appScheme, label: delta < 0 ? '−' : '+',
      actionReady: this.currentInputEnabled() && this.islandStepAvailable(metric, delta),
      visualAvailable: this.islandStepAvailable(metric, delta),
      accessibleLabel: `${delta < 0 ? '减少' : '增加'}${metric === 'speed' ? '每页停留' : metric === 'minutes' ? '分钟' : '秒钟'}`,
      onAction: (): void => {
        if (!this.currentInputEnabled() || !this.islandStepAvailable(metric, delta)) return;
        if (metric === 'speed') this.stepIslandSpeed(delta);
        else this.commitTimerStep(metric === 'minutes', delta);
      },
    });
  }

  private stepIslandSpeed(delta: number): void {
    const next = this.effectiveSpeedSeconds() + delta;
    if (next >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS && next <= READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS) {
      this.commitSpeedSeconds(next);
    }
  }

  @Builder
  private launchSourceContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      if (this.sourceOnly === 'full') {
        this.controlSection();
      } else {
        this.quickHeader();
        Stack({ alignContent: Alignment.TopStart }) {
          this.controlSection();
          this.timerSection();
          Stack({ alignContent: Alignment.TopStart }) {
            this.moduleHeader('details'); this.speedRow(); this.followHighlightRow();
          }.width(this.frame().details.width).height(this.frame().details.height)
            .position({ x: this.frame().details.x, y: this.frame().details.y });
        }.width(this.frame().content.width).height(this.frame().content.height)
          .position({ x: this.frame().content.x, y: this.frame().content.y });
      }
    }.width(this.sourceOnly === 'full' ? this.frame().control.width : this.availableWidth)
      .height(this.sourceOnly === 'full' ? this.frame().control.height : this.availableHeight)
      .clip(true).enabled(false).hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
  }

  @Builder
  private normalContent() {
    Stack({ alignContent: Alignment.TopStart }) {
      Row().width(this.availableWidth).height(this.availableHeight)
        .attributeModifier(new ReaderPanelFrame('reader-full-card', this.appScheme, false, undefined, undefined, this.isFrostedInner())).hitTestBehavior(HitTestMode.None);
      Scroll(this.scroller) {
        Stack({ alignContent: Alignment.TopStart }) {
          this.quickHeader();
          Stack({ alignContent: Alignment.TopStart }) {
            this.controlSection();
            this.timerSection();
            Stack({ alignContent: Alignment.TopStart }) {
              this.moduleHeader('details');
              this.speedRow();
              this.followHighlightRow();
            }.width(this.frame().details.width).height(this.frame().details.height)
              .position({ x: this.frame().details.x, y: this.frame().details.y });
          }.width(this.frame().content.width).height(this.frame().content.height)
            .position({ x: this.frame().content.x, y: this.frame().content.y });
        }.width(this.availableWidth)
          .height(Math.max(this.frame().contentHeight, this.availableHeight + readerControlMorphScrollExtent(this.scrollMotion)));
      }.id(this.moduleRootId()).width(this.availableWidth).height(this.availableHeight).scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.None).enableScrollInteraction(this.fullInput() || this.quickMinimumScrollInput())
        .onAppear((): void => this.syncMorphScroll())
        .onWillScroll((_x: number, y: number, _state: ScrollState, source: ScrollSource): OffsetResult =>
          this.nativeScrollDelta(y, source))
        .onDidScroll((): void => this.onFullDidScroll());
    }.width(this.availableWidth).height(this.availableHeight).clip(true)
      .opacity(this.sourceDetached && this.form === 'quick' ? 0 : 1)
      .id(this.actorId(false)).onAreaChange((_old: Area, area: Area): void => this.measureActor(false, area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio));
  }

  @Builder
  private quickHeader() {
    Row() {
      Text('自动翻页').layoutWeight(1).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL.fontFamily).fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL.fontWeight)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL.fontSizeFp).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      Text(this.headerMeta('control')).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META.fontFamily as string).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).maxLines(1);
    }.width(this.frame().quickHeader.width).height(this.frame().quickHeader.height)
      .alignItems(VerticalAlign.Center)
      .position({ x: this.frame().quickHeader.x, y: this.frame().quickHeader.y })
      .translate({ y: readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'quickOnly') })
      .opacity(this.frame().quickHeader.opacity * this.presentation().contentOpacity)
      .blur(this.presentation().contentBlur).hitTestBehavior(HitTestMode.None)
      .accessibilityLevel(this.p() === 0 ? 'auto' : 'no-hide-descendants');
  }

  @Builder
  private quickBack() {
    ReaderControlQuickBack({ variant: 'auto-page', scheme: this.appScheme,
      actionWidth: this.frame().back.width, actionHeight: this.frame().back.height,
      actionVisible: this.p() === 0, actionEnabled: true,
      onAction: (): void => { if (this.currentInputEnabled()) this.onBack(); },
    }).position({ x: this.frame().back.x, y: this.frame().back.y })
      .translate({ y: readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'quickOnly') })
      .opacity(this.frame().back.opacity * this.presentation().contentOpacity).blur(this.presentation().contentBlur);
  }

  private headerActor(kind: 'control' | 'details'): ReaderControlActorFrame {
    return kind === 'control' ? this.frame().controlHeader : this.frame().detailsHeader;
  }

  private headerMeta(kind: 'control' | 'details'): string {
    if (kind === 'details') return '';
    if (this.sourceOnly !== 'none' && this.sourceMinimumCurrent()) return this.sourceMinimum?.data.autoPageFacts?.status ?? readerControlAutoPageStatusLabel(this.status);
    return this.presentationPrepared()?.facts.autoPage?.status ?? readerControlAutoPageStatusLabel(this.status);
  }

  // Builder arguments are stable identity only. ArkUI's update closures must
  // read the current owner, not capture the first Quick actor/meta by value.
  @Builder
  private moduleHeader(kind: 'control' | 'details') {
    Row() {
      Text(kind === 'control' ? '自动翻页控制' : '详细配置').layoutWeight(1).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontFamily).fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontWeight)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontSizeFp).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      if (kind === 'control') {
        Row().width(6).height(6).borderRadius(3).margin({ right: 5 })
          .backgroundColor(readerAppColor(this.status === 'running' ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appScheme))
          .scale({ x: this.runningPulseHigh ? 1.05 : .9, y: this.runningPulseHigh ? 1.05 : .9 })
          .opacity(this.status === 'stopped' ? 0 : this.runningPulseHigh || this.reducedMotion ? 1 : .6)
          .accessibilityLevel('no').hitTestBehavior(HitTestMode.None)
          .onVisibleAreaChange([0, .01, 1], (visible: boolean, ratio: number): void => {
            this.runningPulseVisible = visible && ratio > 0;
            this.syncRunningPulse();
          });
      }
      if (this.headerMeta(kind).length > 0) {
        Text(this.headerMeta(kind)).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META.fontFamily as string).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META.fontSizeFp).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme));
      }
    }.width(this.headerActor(kind).width).height(this.headerActor(kind).height).alignItems(VerticalAlign.Center)
      .position({ x: this.headerActor(kind).x, y: this.headerActor(kind).y })
      .translate({ y: this.fullOnlyScrollTranslation() })
      .opacity(this.headerActor(kind).opacity * this.presentation().contentOpacity).blur(this.presentation().contentBlur)
      .hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private controlSection() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.moduleHeader('control');
      Stack({ alignContent: Alignment.TopStart }) {
        this.chapterButton(true); this.runningButton(); this.stopButton(); this.chapterButton(false);
      }.width(this.sectionInnerWidth()).height(this.textMetric('controlContentHeight', 62))
        .position({ x: 4, y: this.textMetric('controlContentTop', 32.3906) })
        .translate({ y: this.sharedScrollTranslation() })
        .opacity(this.presentation().contentOpacity).blur(this.presentation().contentBlur)
        .clipShape(this.sharedClip('control'));
    }.width(this.frame().control.width).height(this.frame().control.height)
      .backgroundColor(this.sourceOnly === 'full' ? Color.Transparent :
        this.isFrostedInner() ? readerFrostedInnerSurfaceColor('soft', this.appScheme) : readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
      .border({ width: this.sourceOnly === 'full' ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
      .borderRadius(8)
      .opacity(this.sourceDetached && this.form === 'full' ? 0 : 1)
      .id(this.actorId(true)).onAreaChange((_old: Area, area: Area): void => this.measureActor(true, area))
      .onVisibleAreaChange([0, 0.01, 1], (visible: boolean, ratio: number): void => this.reportActorVisible(true, visible, ratio));
  }

  private transportResponse(kind: 'previous' | 'toggle' | 'stop' | 'next'): Rectangle {
    const frame = this.frame();
    const paints = [frame.previous, frame.toggle, frame.stop, frame.next];
    const index = kind === 'previous' ? 0 : kind === 'toggle' ? 1 : kind === 'stop' ? 2 : 3;
    const paint = paints[index];
    const response = readerControlPaidResponses(paints, readerControlActor(0, 0, this.sectionInnerWidth(),
      this.textMetric('controlContentHeight', 62)))[index].response;
    return { x: response.x - paint.x, y: response.y - paint.y, width: response.width, height: response.height };
  }
  private chapterActor(previous: boolean): ReaderControlActorFrame {
    return previous ? this.frame().previous : this.frame().next;
  }
  @Builder
  private chapterButton(previous: boolean) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Image($r(previous ? (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_left_theme_night' : 'app.media.reader_auto_full_chevron_left') : (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_right_theme_night' : 'app.media.reader_auto_full_chevron_right')))
          .width(16).height(16).position({ x: 3, y: 5.5 });
        Image($r(previous ? (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_left_theme_night' : 'app.media.reader_auto_full_chevron_left') : (this.appScheme === 'night' ? 'app.media.reader_auto_full_chevron_right_theme_night' : 'app.media.reader_auto_full_chevron_right')))
          .width(16).height(16).position({ x: 8, y: 5.5 });
      }.width(27).height(27).backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('elevated', this.appScheme) : readerAppColor('TOK_READ_ELEVATED', this.appScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) }).borderRadius(8).position({ x: (this.chapterActor(previous).width - 27) / 2, y: 5 });
      Text(previous ? '上一章' : '下一章').width(this.textMetric('chapterLabelWidth', 27))
        .height(this.textMetric('chapterLabelHeight', 9)).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontFamily)
        .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontWeight).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_CHAPTER_BUTTON_VALUE.fontSizeFp)).fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .textAlign(TextAlign.Center).position({ x: this.textMetric('chapterLabelWidth', 27) > 27 ?
          Math.max(0, (this.chapterActor(previous).width - this.textMetric('chapterLabelWidth', 27)) / 2) : 22.5, y: 39 });
    }.width('100%').height('100%').accessibilityLevel('no-hide-descendants');
    }.width(this.chapterActor(previous).width).height(this.chapterActor(previous).height)
      .padding(0).backgroundColor(Color.Transparent).borderRadius(0).clip(false)
      .position({ x: this.chapterActor(previous).x, y: this.chapterActor(previous).y })
      .responseRegion(this.transportResponse(previous ? 'previous' : 'next'))
      .opacity((previous ? this.canPreviousChapter : this.canNextChapter) ? 1 : 0.4)
      .attributeModifier(new ReaderActionAccessibility(previous ? '上一章' : '下一章',
        (previous ? this.canPreviousChapter : this.canNextChapter), false, true, undefined, 'nativeButton'))
      .onClick((): void => {
        if (!this.sharedInput()) return;
        if (previous && this.canPreviousChapter) this.onPreviousChapter();
        else if (!previous && this.canNextChapter) this.onNextChapter();
      });
  }

  @Builder
  private runningButton() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.Center }) {
        Image($r(this.status === 'running' ? (this.appScheme === 'night' ? 'app.media.reader_session_pause_theme_night' : 'app.media.reader_session_pause') : (this.appScheme === 'night' ? 'app.media.reader_auto_full_play_theme_night' : 'app.media.reader_auto_full_play')))
          .width(20).height(20);
      }.width(this.frame().playIcon.width).height(this.frame().playIcon.height)
        .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme)).borderRadius(16)
        .position({ x: this.frame().playIcon.x, y: this.frame().playIcon.y });
      // 1939:803 is static inside its parent. The -31.492/-2.5 track belongs
      // to 1939:801 above, not this label (the previous Full adapter mixed them).
      Text('自动翻页').width(this.textMetric('runningLabelWidth', 36)).height(this.textMetric('runningLabelHeight', 9))
        .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontFamily).fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontWeight).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_RUNNING_BUTTON_LABEL.fontSizeFp)).fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).textAlign(TextAlign.Center).opacity(this.p())
        .position({ x: this.textMetric('runningLabelWidth', 36) > 36 ?
          Math.max(0, (this.frame().toggle.width - this.textMetric('runningLabelWidth', 36)) / 2) : 29.4921875, y: 39 });
    }.width('100%').height('100%').accessibilityLevel('no-hide-descendants');
    }.id(this.sourceOnly === 'none' ? 'reader-control-autopage-transport-toggle' : '')
      .width(this.frame().toggle.width).height(this.frame().toggle.height)
      .padding(0).backgroundColor(Color.Transparent).borderRadius(0)
      .position({ x: this.frame().toggle.x, y: this.frame().toggle.y }).clip(true)
      .responseRegion(this.transportResponse('toggle'))
      .accessibilityText(this.status === 'running' ? '暂停自动翻页' :
        (this.status === 'paused' ? '继续自动翻页' : '开始自动翻页'))
      .onClick((): void => { if (this.sharedInput()) this.onToggleRunning(); });
  }

  @Builder
  private stopButton() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Image($r(this.appScheme === 'night' ? 'app.media.reader_auto_full_stop_theme_night' : 'app.media.reader_auto_full_stop'))
        .width(17).height(17).accessibilityLevel('no');
    }.width(this.frame().stop.width).height(this.frame().stop.height).padding(0)
      .backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('elevated', this.appScheme) : readerAppColor('TOK_READ_ELEVATED', this.appScheme)).border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) }).borderRadius(12)
      .position({ x: this.frame().stop.x, y: this.frame().stop.y })
      .responseRegion(this.transportResponse('stop'))
      .enabled(this.status !== 'stopped').opacity(this.status === 'stopped' ? 0.4 : 1)
      .accessibilityText('停止自动翻页').onClick((): void => { if (this.sharedInput() && this.status !== 'stopped') this.onStop(); });
    Text('停止').width(this.frame().stopLabel.width).height(this.frame().stopLabel.height)
      .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontFamily).fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontWeight).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_STOP_BUTTON_LABEL.fontSizeFp))
      .fontColor(readerAppColor('app.control.paint.8C3D36', this.appScheme)).textAlign(TextAlign.Center)
      .position({ x: this.frame().stopLabel.x, y: this.frame().stopLabel.y }).hitTestBehavior(HitTestMode.None);
  }

  private timerWheelWidth(): number {
    // Figma's 306vp card: label ends at99, picker starts115, right inset15;
    // the two wheels share the remaining space around the 24vp colon gap.
    // Preserve 76vp at the design width and update the actual child paint on
    // narrower hosts; keeping a fixed176vp group overflows the rounded card.
    if (this.minimumProfile() !== undefined) return this.textMetric('wheelWidth', 44);
    return Math.max(44, (this.sectionInnerWidth() - (this.textMetric('timerLabelWidth', 84) + 31) - 15 - 24) / 2);
  }

  @Builder
  private timerWheel(minutes: boolean) {
    ReaderControlTimerWheel({
      value: this.currentTimerValue(minutes),
      minimum: minutes ? READER_AUTO_PAGE_FULL_MIN_MINUTES : READER_AUTO_PAGE_FULL_MIN_SECONDS,
      maximum: minutes ? READER_AUTO_PAGE_FULL_MAX_MINUTES : READER_AUTO_PAGE_FULL_MAX_SECONDS,
      wheelWidth: this.timerWheelWidth(), rowHeight: this.textMetric('wheelRowHeight', 44),
      unitHeight: this.textMetric('wheelUnitHeight', 8), neighbours: 1,
      unit: minutes ? '分' : '秒', interactionEnabled: this.fullInput(),
      onStep: (delta: number): void => this.commitTimerStep(minutes, delta),
    }).position({ x: minutes ? 0 : this.timerWheelWidth() + 24, y: 0 });
  }
  @Builder
  private timerSection() {
    Stack({ alignContent: Alignment.TopStart }) {
      Row() {
        Text('定时')
          .layoutWeight(1)
          .constraintSize({ maxWidth: 270.2 })
          .height(this.textMetric('timerTitleHeight', 14.4))
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        Text(this.timerSummaryText)
          .width(this.textMetric('timerMetaWidth', 27.8))
          .height(this.textMetric('timerMetaHeight', 12))
          .margin({ left: 8 })
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontFamily)
          .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontWeight)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_META.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
          .textAlign(TextAlign.End)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      }
      .width(this.sectionInnerWidth())
      .height(this.textMetric('timerTitleHeight', 14.4))
      .position({ x: 4, y: 11 });

      Stack({ alignContent: Alignment.TopStart }) {
        Row({ space: 8 }) {
          Stack({ alignContent: Alignment.Center }) {
            Image($r(this.appScheme === 'night' ? 'app.media.reader_auto_full_clock_theme_night' : 'app.media.reader_auto_full_clock'))
              .width(14)
              .height(14);
          }
          .width(30)
          .height(30)
          .borderRadius(15);
          Text('自动停止')
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontFamily)
            .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontWeight)
            .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_SECONDARY.fontSizeFp))
            .halfLeading(true).fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
        .width(this.textMetric('timerLabelWidth', 84))
        .height(this.textMetric('timerLabelHeight', 30))
        .alignItems(VerticalAlign.Center)
        .position({ x: 15, y: this.textMetric('timerLabelY', 54) });

        Stack({ alignContent: Alignment.TopStart }) {
          this.timerWheel(true);
          Text(':')
            .width(8)
            .height(this.textMetric('timerColonHeight', 22))
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontFamily)
            .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontWeight)
            .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_TIMER_SECTION_LABEL_TERTIARY.fontSizeFp))
            .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .textAlign(TextAlign.Center)
            .position({ x: this.timerWheelWidth() + 8,
              y: this.textMetric('wheelRowHeight', 44) * 1.5 - this.textMetric('timerColonHeight', 22) / 2 + .5 });
          this.timerWheel(false);
        }
        .width(this.timerWheelWidth() * 2 + 24)
        .height(this.textMetric('wheelRowHeight', 44) * 3 + 4 + this.textMetric('wheelUnitHeight', 8))
        .position({ x: this.textMetric('timerPickerX', this.textMetric('timerLabelWidth', 84) + 31),
          y: this.textMetric('timerPickerY', 12) });
      }
      .width(this.sectionInnerWidth())
      .height(this.minimumProfile() === undefined ? 138 :
        this.frame().timer.height - (33.39 + this.textMetric('timerTitleHeight', 14.4) - 14.4) - 10)
      .backgroundColor(this.sourceOnly === 'full' ? Color.Transparent :
        this.isFrostedInner() ? readerFrostedInnerSurfaceColor('soft', this.appScheme) : readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
      .border({ width: this.sourceOnly === 'full' ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
      .borderRadius(10)
      .position({ x: 4, y: 33.39 + this.textMetric('timerTitleHeight', 14.4) - 14.4 });
    }
    .width(this.contentWidth())
    .height(this.frame().timer.height)
    .border({ width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.appScheme) })
    .position({ x: this.frame().timer.x, y: this.frame().timer.y })
    .translate({ y: this.fullOnlyScrollTranslation() })
    .opacity(this.frame().timer.opacity * this.presentation().contentOpacity).blur(this.presentation().contentBlur)
    .enabled(this.p() > 0)
    .hitTestBehavior(this.fullInput() ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
  }

  private speedActor(kind: 'title' | 'current' | 'minus' | 'plus' | 'minimum' | 'slider' | 'maximum'): ReaderControlActorFrame {
    return this.frame().speedContent[kind];
  }

  private speedActorId(kind: string): string {
    return this.sourceOnly === 'none' ? `reader-auto-speed-${kind}` : '';
  }

  private changeSpeedStep(increase: boolean): void {
    if (!this.sharedInput() || this.p() !== 0) return;
    this.commitSpeedSeconds(Math.max(READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
      Math.min(READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS, this.effectiveSpeedSeconds() + (increase ? 1 : -1))));
  }

  @Builder
  private speedStepButton(increase: boolean) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(increase ? '+' : '−').width(this.textMetric('stepLabelWidth', 18)).height(this.textMetric('stepLabelHeight', 18))
        .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.fontFamily as string).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_STEP_BUTTON_VALUE.fontSizeFp))
        .fontColor(readerAppColor('TOK_READ_ICON', this.appScheme)).textAlign(TextAlign.Center).accessibilityLevel('no');
    }.width(this.speedActor(increase ? 'plus' : 'minus').width).height(this.speedActor(increase ? 'plus' : 'minus').height).padding(0)
      .backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('elevated', this.appScheme) : readerAppColor('TOK_READ_ELEVATED', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.appScheme) })
      .borderRadius(12)
      .position({ x: this.speedActor(increase ? 'plus' : 'minus').x, y: this.speedActor(increase ? 'plus' : 'minus').y })
      .opacity(this.speedActor(increase ? 'plus' : 'minus').opacity)
      .enabled(this.p() === 0)
      .accessibilityLevel(this.p() === 0 ? 'auto' : 'no-hide-descendants')
      .accessibilityText(increase ? '增加翻页间隔' : '减少翻页间隔')
      .onClick((): void => this.changeSpeedStep(increase));
  }

  @Builder
  private speedRow() {
    // Quick 736:48 contains only title, minus, current value and plus. Full
    // 1939:848 contains title/current and the 2–20 range. The previous adapter
    // painted both endpoint layouts together and repeated current as minimum.
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Text('翻页速度').id(this.speedActorId('title'))
          .width(this.speedActor('title').width).height(this.speedActor('title').height)
          .fontFamily(TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontFamily).fontWeight(TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontWeight)
          .fontSize(readerControlLerp(TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontSizeFp, TYPE_READER_AUTO_SPEED_LABEL_FULL.fontSizeFp, this.p())).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_SPEED_LABEL_QUICK.lineHeightFp, TYPE_READER_AUTO_SPEED_LABEL_QUICK.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).maxLines(this.minimumProfile() === undefined ? 1 : undefined).textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('title').x, y: this.speedActor('title').y });
        Text(`${this.effectiveSpeedSeconds()} 秒`).id(this.speedActorId('current'))
          .width(this.speedActor('current').width).height(this.speedActor('current').height)
          .fontFamily(TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontFamily).fontWeight(TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontWeight)
          .fontSize(readerControlLerp(TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontSizeFp, TYPE_READER_AUTO_SPEED_VALUE_FULL.fontSizeFp, this.p())).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_SPEED_VALUE_QUICK.lineHeightFp, TYPE_READER_AUTO_SPEED_VALUE_QUICK.fontSizeFp))
          .fontColor(readerAppColor(this.p() === 0 ? 'TOK_READ_PRIMARY' : 'TOK_READ_MUTED', this.appScheme))
          .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('current').x, y: this.speedActor('current').y });
        this.speedStepButton(false);
        this.speedStepButton(true);
        Text('2 秒').id(this.speedActorId('minimum'))
          .width(this.speedActor('minimum').width).height(this.speedActor('minimum').height)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontFamily as string).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('minimum').x, y: this.speedActor('minimum').y })
          .opacity(this.speedActor('minimum').opacity)
          .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
        Slider({ value: this.effectiveSpeedSeconds(), min: READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
          max: READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS, step: 1, style: SliderStyle.OutSet,
          direction: Axis.Horizontal, reverse: false })
          .id(this.speedActorId('slider'))
          .attributeModifier(new ReaderPaperMaterial())
          .width(this.speedActor('slider').width).height(this.speedActor('slider').height)
          .trackThickness(4).blockSize({ width: 14, height: 14 })
          .trackColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme))
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .blockColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .opacity(this.speedActor('slider').opacity).enabled(this.p() > 0)
          .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants')
          .accessibilityText('调整自动翻页速度')
          .onChange((value: number, mode: SliderChangeMode): void => this.changeSpeedSlider(value, mode))
          .position({ x: this.speedActor('slider').x, y: this.speedActor('slider').y });
        Text('20 秒').id(this.speedActorId('maximum'))
          .width(this.speedActor('maximum').width).height(this.speedActor('maximum').height)
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontFamily as string).fontSize(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_SPEED_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).textAlign(TextAlign.End).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .position({ x: this.speedActor('maximum').x, y: this.speedActor('maximum').y })
          .opacity(this.speedActor('maximum').opacity)
          .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants');
      }.width(this.frame().speed.width).height(this.frame().speed.height).position({ x: 0, y: 0 })
        .opacity(this.presentation().contentOpacity).blur(this.presentation().contentBlur);
    }.width(this.frame().speed.width).height(this.frame().speed.height)
      .backgroundColor(this.isFrostedInner() ?
        readerFrostedInnerSurfaceColor('card', this.appScheme) : readerAppColor('TOK_READ_SURFACE', this.appScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) }).borderRadius(6)
      .position({ x: this.frame().speed.x, y: this.frame().speed.y })
      .translate({ y: this.sharedScrollTranslation() }).clipShape(this.sharedClip('speed'))
      .hitTestBehavior(this.sharedInput() ? HitTestMode.Default : HitTestMode.None);
  }

  @Builder
  private followHighlightRow() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
    Row() {
      Text('跟随高亮')
        .layoutWeight(1)
        .constraintSize({ maxWidth: 236 })
        .height(this.textMetric('followLabelHeight', 13))
          .fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontFamily)
        .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontWeight)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.lineHeightFp, TYPE_READER_AUTO_PAGE_RETAINED_FOLLOW_HIGHLIGHT_ROW_LABEL.fontSizeFp))
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .maxLines(this.minimumProfile() === undefined ? 1 : undefined).textOverflow({ overflow: TextOverflow.Ellipsis });
      // The soft Night surface shares the thumb's RGB. Use the shared off-track
      // palette at Night while retaining this control's authored Day surface.
      ReaderToggle({
        value: this.followHighlight,
        passiveDisplay: true,
        actionEnabled: this.status === 'stopped',
        inputIdentity: 'auto-page:follow-highlight',
        uncheckedColor: this.appScheme === 'night' ? '' : readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme),
      }).margin({ left: 8 }).accessibilityText(`跟随高亮，${this.followHighlight ? '已开启' : '已关闭'}`);
    }.width('100%').height('100%').alignItems(VerticalAlign.Center).accessibilityLevel('no-hide-descendants');
    }
    .width(this.sectionInnerWidth())
    .height(this.frame().follow.height)
    .padding({ left: 9, right: 9, top: 6, bottom: 6 })
    .backgroundColor(this.isFrostedInner() ?
      readerFrostedInnerSurfaceColor('card', this.appScheme) : readerAppColor('TOK_READ_SURFACE', this.appScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
    .borderRadius(6)
    .position({ x: this.frame().follow.x, y: this.frame().follow.y })
    .translate({ y: this.fullOnlyScrollTranslation() })
    .enabled(this.p() > 0 && this.status === 'stopped')
    .opacity(this.frame().follow.opacity * this.presentation().contentOpacity *
      (this.appScheme === 'night' && this.status !== 'stopped' ? 0.45 : 1))
    .blur(this.presentation().contentBlur)
    .accessibilityLevel(this.fullInput() ? 'auto' : 'no-hide-descendants')
    .accessibilityText(`跟随高亮，${this.followHighlight ? '已开启' : '已关闭'}`)
    .onClick((): void => {
      if (this.fullInput() && this.status === 'stopped') this.onFollowHighlightChange(!this.followHighlight);
    });
  }

  private changeSpeedSlider(value: number, mode: SliderChangeMode): void {
    if (!(this.fixedIsland ? this.sharedInput() : this.fullInput())) { this.speedPreviewSeconds = -1; return; }
    if (mode === SliderChangeMode.Begin) this.clearPendingSpeed();
    if (!Number.isFinite(value)) { this.speedPreviewSeconds = -1; return; }
    const seconds = normalizeReaderAutoPageSpeedSeconds(value);
    if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) this.commitSpeedSeconds(seconds);
    else this.speedPreviewSeconds = seconds;
  }

  private onSpeedSecondsChanged(): void {
    if (this.observedSpeedSeconds === this.speedSeconds) return;
    this.observedSpeedSeconds = this.speedSeconds;
    this.clearPendingSpeed();
  }

  private clearPendingSpeed(): void {
    this.speedChangeGeneration += 1;
    this.pendingSpeedSeconds = -1;
  }

  private commitSpeedSeconds(seconds: number): void {
    const previous = this.pendingSpeedSeconds >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS ?
      this.pendingSpeedSeconds : this.speedSeconds;
    this.speedPreviewSeconds = -1;
    if (seconds === previous) return;
    const generation = ++this.speedChangeGeneration;
    this.observedSpeedSeconds = this.speedSeconds;
    this.pendingSpeedSeconds = seconds === this.speedSeconds ? -1 : seconds;
    this.onSpeedChange(seconds, (): void => {
      if (generation === this.speedChangeGeneration) this.clearPendingSpeed();
    });
  }

  private effectiveSpeedSeconds(): number {
    if (this.speedPreviewSeconds >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) {
      return this.speedPreviewSeconds;
    }
    if (this.pendingSpeedSeconds >= READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS) return this.pendingSpeedSeconds;
    return normalizeReaderAutoPageSpeedSeconds(this.speedSeconds);
  }

  private currentTimerValue(minutes: boolean): number {
    const raw = minutes ? this.timerMinutes : this.timerSeconds;
    const minimum = minutes ? READER_AUTO_PAGE_FULL_MIN_MINUTES : READER_AUTO_PAGE_FULL_MIN_SECONDS;
    const maximum = minutes ? READER_AUTO_PAGE_FULL_MAX_MINUTES : READER_AUTO_PAGE_FULL_MAX_SECONDS;
    if (!Number.isFinite(raw)) {
      return minimum;
    }
    return Math.max(minimum, Math.min(maximum, Math.trunc(raw)));
  }

  private adjacentTimerValue(minutes: boolean, delta: number): number {
    return this.currentTimerValue(minutes) + delta;
  }

  private hasAdjacentTimerValue(minutes: boolean, delta: number): boolean {
    const next = this.adjacentTimerValue(minutes, delta);
    const minimum = minutes ? READER_AUTO_PAGE_FULL_MIN_MINUTES : READER_AUTO_PAGE_FULL_MIN_SECONDS;
    const maximum = minutes ? READER_AUTO_PAGE_FULL_MAX_MINUTES : READER_AUTO_PAGE_FULL_MAX_SECONDS;
    return next >= minimum && next <= maximum;
  }

  private commitTimerStep(minutes: boolean, delta: number): void {
    if (!this.fullInput() || !this.hasAdjacentTimerValue(minutes, delta)) return;
    if (minutes) {
      this.onTimerChange(this.adjacentTimerValue(true, delta), this.currentTimerValue(false));
    } else {
      this.onTimerChange(this.currentTimerValue(true), this.adjacentTimerValue(false, delta));
    }
  }
}
