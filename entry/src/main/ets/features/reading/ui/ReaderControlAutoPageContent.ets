import { PathShape } from '@ohos.arkui.shape';
import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../app/HarmonyCapabilityPolicy';
import { motionAnimateParam } from '../../../ui/foundation/MotionSpec';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { prepareReaderFontFamily } from '../../../ui/foundation/ReaderFonts';
import { ReaderPaperMaterial } from '../../../ui/foundation/ReaderPaperMaterial';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META,
  TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE,
  TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL,
  TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { ReaderPageTurnStyle } from '../application/ReaderSettingsState';
import {
  READER_AUTO_PAGE_FULL_MAX_SPEED_SECONDS,
  READER_AUTO_PAGE_FULL_MIN_SPEED_SECONDS,
  normalizeReaderAutoPageSpeedSeconds,
} from './ReaderAutoPageFullState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import { readerControlUnit, type ReaderControlActorFrame } from './ReaderControlActorGeometry';
import {
  ReaderAutoPageProfileFrame,
  readerControlAutoPageAdjacentTimerValue,
  readerControlAutoPageHasAdjacentTimerValue,
  readerControlAutoPagePageTurnStyleName,
  readerControlAutoPageSharedPaintRect,
  readerControlAutoPageStepAvailable,
  readerControlAutoPageTextMetric,
  readerControlAutoPageTimerValue,
  readerControlAutoPageTimerWheelWidth,
} from './ReaderControlAutoPageHelpers';
import { ReaderControlAutoPageIslandSection } from './ReaderControlAutoPageIslandSection';
import {
  readerControlAutoPageMinimumFacts,
  readerControlAutoPageMinimumFonts,
  readerControlAutoPageStatusLabel,
  measureReaderControlAutoPageMinimum,
  type ReaderControlAutoPageMinimumProfile,
} from './ReaderControlAutoPageMinimum';
import {
  ReaderControlAutoPageControlSection,
  ReaderControlAutoPageFollowRow,
  ReaderControlAutoPageSpeedRow,
  ReaderControlAutoPageTimerSection,
} from './ReaderControlAutoPageSections';
import {
  readerControlModuleFactsMatch,
  readerControlModuleProfileMatches,
  type ReaderControlModuleFacts,
  type ReaderControlPreparedModuleProfile,
} from './ReaderControlMinimumMeasurement';
import {
  advanceReaderControlMorphScroll,
  createReaderControlMorphScroll,
  observeReaderControlMorphScroll,
  readerControlMorphScrollAllowsNative,
  readerControlMorphScrollExtent,
  readerControlMorphScrollPath,
  readerControlMorphScrollTranslation,
  sampleReaderControlMorphScrollPath,
  type ReaderControlMorphScrollPath,
  type ReaderControlMorphScrollState,
} from './ReaderControlMorphScroll';
import {
  ReaderControlMotionPathCache,
  readerControlMotionClipPath,
  readerControlMotionClipRects,
  sampleReaderControlMotionPresentation,
  type ReaderControlMotionClipRect,
  type ReaderControlMotionPresentation,
} from './ReaderControlMotionPresentation';
import {
  readerControlPlaybackMeasuredSource,
  readerControlPlaybackSourceKind,
  sampleReaderControlAutoPage,
  type ReaderControlAutoPageFrame,
  type ReaderControlPlaybackMeasuredRect,
} from './ReaderControlPlaybackGeometry';
import {
  readerControlPlaybackProfileMatches,
  type ReaderControlPlaybackProfileData,
  type ReaderControlPlaybackProfileReader,
  type ReaderControlPlaybackProfileReceipt,
} from './ReaderControlPlaybackProfile';
import type { ReaderControlForm } from './ReaderControlSessionState';
import { ReaderIslandSwitchRow } from './ReaderIslandControlStyle';
import { ReaderIslandCapsuleStepper } from './ReaderIslandRefinedControls';
import {
  readerControlExtentFits,
  type ReaderControlCandidateWidths,
  type ReaderControlModuleMeasurer,
  type ReaderControlModuleMinimum,
} from './ReaderLayoutGeometry';
import { readerSessionMorphActorId, type ReaderSessionMorphSourceKind } from './ReaderSessionMorphState';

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
    const height = full ? this.frame().control.height : this.fixedIsland ? 60 : this.availableHeight;
    if (measured === undefined || metrics !== this.readerWindowMetricsRevision || scope !== this.morphMeasurementScope()) return false;
    const sizeError = Math.max(Math.abs(measured.width - width), Math.abs(measured.height - height));
    return this.fixedIsland && !full ? sizeError <= 0.5 : sizeError < 0.1;
  }

  private textMetric(name: string, fallback: number): number {
    return readerControlAutoPageTextMetric(this.minimumProfile(), name, this.p(), fallback);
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
    return readerControlAutoPageSharedPaintRect(this.minimumProfile(), this.availableWidth, kind, p);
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
        this.islandSection(false);
      } else if (this.fixedIsland && this.sourceOnly === 'quick') {
        if (this.sourceMinimumCurrent() || this.sourceMinimumIdentity.length === 0) this.islandSection(true);
      } else if (this.sourceOnly !== 'none') {
        if (this.sourceMinimumCurrent() || (this.sourceMinimum === undefined && this.sourceMinimumIdentity.length === 0 &&
          this.sourceMinimumKey.length === 0 && this.sourceMinimumMetricsRevision === -1)) this.launchSourceContent();
      } else {
        this.normalContent();
      }
    }
  }

  @Builder
  private islandSection(playbackOnly: boolean) {
    ReaderControlAutoPageIslandSection({
      playbackOnly: playbackOnly,
      sourceOnly: this.sourceOnly,
      sourceDetached: this.sourceDetached,
      sourceHandoffPending: this.sourceHandoffPending,
      sourceTransferGeneration: this.sourceTransferGeneration,
      availableWidth: this.availableWidth,
      availableHeight: this.availableHeight,
      fontScale: this.fontScale,
      form: this.form,
      chapterTitle: this.chapterTitle,
      status: this.status,
      effectiveSpeed: this.effectiveSpeedSeconds(),
      timerMinutes: this.timerMinutes,
      timerSeconds: this.timerSeconds,
      timerSummaryText: this.timerSummaryText,
      canPreviousChapter: this.canPreviousChapter,
      canNextChapter: this.canNextChapter,
      runningPulseHigh: this.runningPulseHigh,
      inputReady: this.currentInputEnabled(),
      sharedInputReady: this.sharedInput(),
      timerEditReady: this.timerEditable(),
      actorIdValue: this.actorId(false),
      speedSliderId: this.speedActorId('slider'),
      scroller: this.scroller,
      onMorphActorVisible: (kind: ReaderSessionMorphSourceKind): void => this.onMorphActorVisible(kind),
      onMorphActorRetired: (generation: number, actorId: string): void => this.onMorphActorRetired(generation, actorId),
      onMeasureActor: (area: Area): void => this.measureActor(false, area),
      onReportActorVisible: (visible: boolean, ratio: number): void => this.reportActorVisible(false, visible, ratio),
      onReportMorphActor: (): void => this.reportMorphActor(),
      onPulseVisibleChange: (visible: boolean): void => {
        this.runningPulseVisible = visible;
        this.syncRunningPulse();
      },
      onPreviousChapter: (): void => this.onPreviousChapter(),
      onToggleRunning: (): void => this.onToggleRunning(),
      onStop: (): void => this.onStop(),
      onNextChapter: (): void => this.onNextChapter(),
      onSpeedSliderChange: (value: number, mode: SliderChangeMode): void => this.changeSpeedSlider(value, mode),
      onTimerChange: (minutes: number, seconds: number): void => this.onTimerChange(minutes, seconds),
      onOpenMore: (): void => this.onOpenMore(),
    });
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
            minusAvailable: readerControlAutoPageStepAvailable('speed', -1, this.effectiveSpeedSeconds(), this.timerMinutes, this.timerSeconds),
            plusAvailable: readerControlAutoPageStepAvailable('speed', 1, this.effectiveSpeedSeconds(), this.timerMinutes, this.timerSeconds),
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
          Text(`${readerControlAutoPagePageTurnStyleName(this.pageTurnStyle)} · 随阅读设置`)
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
            this.detailsHeader(); this.speedRow(); this.followHighlightRow();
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
              this.detailsHeader();
              this.speedRow();
              this.followHighlightRow();
            }.width(this.frame().details.width).height(this.frame().details.height)
              .position({ x: this.frame().details.x, y: this.frame().details.y });
          }.width(this.frame().content.width).height(this.frame().content.height)
            .position({ x: this.frame().content.x, y: this.frame().content.y });
        }.width(this.availableWidth)
          .height(Math.max(this.frame().contentHeight, this.availableHeight + readerControlMorphScrollExtent(this.scrollMotion)));
      }.id('reader-control-module-autoPage').width(this.availableWidth).height(this.availableHeight).scrollBar(BarState.Off)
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
      Text('自动翻页').layoutWeight(1).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL.fontFamily)
        .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL.fontWeight)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_LABEL.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      Text(this.headerMeta('control')).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META.fontFamily as string)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_QUICK_HEADER_META.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme)).maxLines(1);
    }.width(this.frame().quickHeader.width).height(this.frame().quickHeader.height)
      .alignItems(VerticalAlign.Center)
      .position({ x: this.frame().quickHeader.x, y: this.frame().quickHeader.y })
      .translate({ y: readerControlMorphScrollTranslation(this.scrollMotion, this.motionProgress, 'quickOnly') })
      .opacity(this.frame().quickHeader.opacity * this.presentation().contentOpacity)
      .blur(this.presentation().contentBlur).hitTestBehavior(HitTestMode.None)
      .accessibilityLevel(this.p() === 0 ? 'auto' : 'no-hide-descendants');
  }

  private headerMeta(kind: 'control' | 'details'): string {
    if (kind === 'details') return '';
    if (this.sourceOnly !== 'none' && this.sourceMinimumCurrent()) return this.sourceMinimum?.data.autoPageFacts?.status ?? readerControlAutoPageStatusLabel(this.status);
    return this.presentationPrepared()?.facts.autoPage?.status ?? readerControlAutoPageStatusLabel(this.status);
  }

  @Builder
  private detailsHeader() {
    Row() {
      Text('详细配置').layoutWeight(1).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontFamily)
        .fontWeight(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontWeight)
        .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_VALUE.fontSizeFp)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
      if (this.headerMeta('details').length > 0) {
        Text(this.headerMeta('details')).fontFamily(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META.fontFamily as string)
          .fontSize(TYPE_READER_AUTO_PAGE_RETAINED_MODULE_HEADER_META.fontSizeFp).fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme));
      }
    }.width(this.frame().detailsHeader.width).height(this.frame().detailsHeader.height).alignItems(VerticalAlign.Center)
      .position({ x: this.frame().detailsHeader.x, y: this.frame().detailsHeader.y })
      .translate({ y: this.fullOnlyScrollTranslation() })
      .opacity(this.frame().detailsHeader.opacity * this.presentation().contentOpacity).blur(this.presentation().contentBlur)
      .hitTestBehavior(HitTestMode.None);
  }

  @Builder
  private controlSection() {
    ReaderControlAutoPageControlSection({
      sourceOnly: this.sourceOnly,
      sourceDetached: this.sourceDetached,
      form: this.form,
      status: this.status,
      headerMetaText: this.headerMeta('control'),
      canPreviousChapter: this.canPreviousChapter,
      canNextChapter: this.canNextChapter,
      runningPulseHigh: this.runningPulseHigh,
      pValue: this.p(),
      sharedInputReady: this.sharedInput(),
      sectionInnerWidth: this.sectionInnerWidth(),
      controlContentTop: this.textMetric('controlContentTop', 32.3906),
      controlContentHeight: this.textMetric('controlContentHeight', 62),
      chapterLabelWidth: this.textMetric('chapterLabelWidth', 27),
      chapterLabelHeight: this.textMetric('chapterLabelHeight', 9),
      runningLabelWidth: this.textMetric('runningLabelWidth', 36),
      runningLabelHeight: this.textMetric('runningLabelHeight', 9),
      contentOpacity: this.presentation().contentOpacity,
      contentBlur: this.presentation().contentBlur,
      fullOnlyScrollY: this.fullOnlyScrollTranslation(),
      sharedScrollY: this.sharedScrollTranslation(),
      actorIdValue: this.actorId(true),
      frameData: this.frame(),
      controlClipShape: this.sharedClip('control'),
      onPulseVisibleChange: (visible: boolean): void => {
        this.runningPulseVisible = visible;
        this.syncRunningPulse();
      },
      onPreviousChapter: (): void => this.onPreviousChapter(),
      onToggleRunning: (): void => this.onToggleRunning(),
      onStop: (): void => this.onStop(),
      onNextChapter: (): void => this.onNextChapter(),
      onMeasureActor: (area: Area): void => this.measureActor(true, area),
      onReportActorVisible: (visible: boolean, ratio: number): void => this.reportActorVisible(true, visible, ratio),
    });
  }

  @Builder
  private timerSection() {
    ReaderControlAutoPageTimerSection({
      sourceOnly: this.sourceOnly,
      timerSummaryText: this.timerSummaryText,
      timerMinutes: this.timerMinutes,
      timerSeconds: this.timerSeconds,
      pValue: this.p(),
      fullInputReady: this.fullInput(),
      hasMinimumProfile: this.minimumProfile() !== undefined,
      contentWidthValue: this.contentWidth(),
      sectionInnerWidth: this.sectionInnerWidth(),
      timerHeight: this.frame().timer.height,
      timerX: this.frame().timer.x,
      timerY: this.frame().timer.y,
      timerOpacity: this.frame().timer.opacity,
      contentOpacity: this.presentation().contentOpacity,
      contentBlur: this.presentation().contentBlur,
      fullOnlyScrollY: this.fullOnlyScrollTranslation(),
      timerTitleHeight: this.textMetric('timerTitleHeight', 14.4),
      timerMetaWidth: this.textMetric('timerMetaWidth', 27.8),
      timerMetaHeight: this.textMetric('timerMetaHeight', 12),
      timerLabelWidth: this.textMetric('timerLabelWidth', 84),
      timerLabelHeight: this.textMetric('timerLabelHeight', 30),
      timerLabelY: this.textMetric('timerLabelY', 54),
      timerColonHeight: this.textMetric('timerColonHeight', 22),
      timerPickerX: this.textMetric('timerPickerX', this.textMetric('timerLabelWidth', 84) + 31),
      timerPickerY: this.textMetric('timerPickerY', 12),
      wheelWidth: readerControlAutoPageTimerWheelWidth(this.minimumProfile(), this.sectionInnerWidth(), this.p()),
      wheelRowHeight: this.textMetric('wheelRowHeight', 44),
      wheelUnitHeight: this.textMetric('wheelUnitHeight', 8),
      onTimerStep: (minutes: boolean, delta: number): void => this.commitTimerStep(minutes, delta),
    });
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
  private speedRow() {
    ReaderControlAutoPageSpeedRow({
      sourceOnly: this.sourceOnly,
      effectiveSpeed: this.effectiveSpeedSeconds(),
      pValue: this.p(),
      sharedInputReady: this.sharedInput(),
      fullInputReady: this.fullInput(),
      hasMinimumProfile: this.minimumProfile() !== undefined,
      stepLabelWidth: this.textMetric('stepLabelWidth', 18),
      stepLabelHeight: this.textMetric('stepLabelHeight', 18),
      contentOpacity: this.presentation().contentOpacity,
      contentBlur: this.presentation().contentBlur,
      sharedScrollY: this.sharedScrollTranslation(),
      frameData: this.frame(),
      speedClipShape: this.sharedClip('speed'),
      onSpeedStep: (increase: boolean): void => this.changeSpeedStep(increase),
      onSpeedSliderChange: (value: number, mode: SliderChangeMode): void => this.changeSpeedSlider(value, mode),
    });
  }

  @Builder
  private followHighlightRow() {
    ReaderControlAutoPageFollowRow({
      followHighlight: this.followHighlight,
      status: this.status,
      pValue: this.p(),
      fullInputReady: this.fullInput(),
      hasMinimumProfile: this.minimumProfile() !== undefined,
      sectionInnerWidth: this.sectionInnerWidth(),
      followLabelHeight: this.textMetric('followLabelHeight', 13),
      followHeight: this.frame().follow.height,
      followX: this.frame().follow.x,
      followY: this.frame().follow.y,
      followOpacity: this.frame().follow.opacity,
      contentOpacity: this.presentation().contentOpacity,
      contentBlur: this.presentation().contentBlur,
      fullOnlyScrollY: this.fullOnlyScrollTranslation(),
      onFollowHighlightChange: (enabled: boolean): void => this.onFollowHighlightChange(enabled),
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
    return readerControlAutoPageTimerValue(minutes ? this.timerMinutes : this.timerSeconds, minutes);
  }

  private adjacentTimerValue(minutes: boolean, delta: number): number {
    return readerControlAutoPageAdjacentTimerValue(minutes ? this.timerMinutes : this.timerSeconds, minutes, delta);
  }

  private hasAdjacentTimerValue(minutes: boolean, delta: number): boolean {
    return readerControlAutoPageHasAdjacentTimerValue(minutes ? this.timerMinutes : this.timerSeconds, minutes, delta);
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
