import { PathShape } from '@ohos.arkui.shape';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { READER_SESSION_CAPSULE_TOGGLE_ID, ReaderSessionCapsuleFrame, ReaderSessionCapsuleLeading,
  ReaderSessionCapsulePause, readerSessionCapsuleAccessibility, ReaderSessionCapsuleMetricsCache, type ReaderSessionCapsuleMetrics }
  from './ReaderSessionCapsule';
import type { ReaderSessionCapsuleState } from './ReaderSessionCapsuleModel';
import type { ReaderSessionLaunchSample } from './ReaderSessionLaunchPresentation';
import type { ReaderTtsVoiceOption } from '../../../common/tts/ReaderTtsPreferencesState';
import type { ReaderTtsState, ReaderTtsTimerMode } from '../application/ReaderTtsState';
import type { ReaderAutoPageStatus } from './ReaderAutoPageState';
import { ReaderControlAutoPageContent } from './ReaderControlAutoPageContent';
import type { ReaderControlLaunchSource } from '../presentation/ReaderControlState';
import { ReaderControlTtsContent } from './ReaderControlTtsContent';
import { READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT } from './ReaderPageChromeLayout';
import type { ReaderCustomSurfacePaint } from '../../../common/HarmonyCapabilityPolicy';
import { READER_NO_SHADOW } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { READER_LAUNCH_LEADING, READER_LAUNCH_LEADING_ICON, READER_LAUNCH_LEADING_LABEL, READER_LAUNCH_PAUSE,
  READER_LAUNCH_PROXY, READER_LAUNCH_SHARP, READER_LAUNCH_SHARP_SCALE, READER_LAUNCH_SOURCE,
  READER_LAUNCH_SOURCE_CLIP, type ReaderLaunchSourceClip } from '../../../ui/layout/TransitionInvariantEvaluator';

interface ReaderSessionLaunchAutomaticSource {
  readonly status: ReaderAutoPageStatus;
  readonly speedSeconds: number;
  readonly remainingSeconds?: number;
  readonly awaitingPageCommit?: boolean;
  readonly timerSummary: string;
  readonly timerMinutes: number;
  readonly timerSeconds: number;
  readonly followHighlight: boolean;
}

interface ReaderSessionLaunchSpeechSource {
  readonly state: ReaderTtsState;
  readonly timerMode: ReaderTtsTimerMode;
  readonly timerMinutes: number;
  readonly timerSeconds: number;
  readonly engine: string;
  readonly language: string;
  readonly person: number;
  readonly voiceOptions: ReaderTtsVoiceOption[];
  readonly followHighlight: boolean;
}

interface ReaderSessionLaunchSharpSourceInput {
  readonly generation: number;
  readonly source: ReaderControlLaunchSource | undefined;
  readonly chapterTitle: string;
  readonly reduceMotion: boolean;
  readonly automatic: ReaderSessionLaunchAutomaticSource;
  readonly speech: ReaderSessionLaunchSpeechSource;
}

/** Renders the frozen sharp source only while its measured control pose is current. */
@Builder
function ReaderSessionLaunchSharpSource($$: ReaderSessionLaunchSharpSourceInput) {
  if ($$.source !== undefined && $$.source.generation === $$.generation) {
    if ($$.source.kind === 'quickAutoPage' || $$.source.kind === 'fullAutoPagePlayback') {
      ReaderControlAutoPageContent({
        fixedIsland: true,
        sourceOnly: $$.source.kind === 'quickAutoPage' ? 'quick' : 'full',
        form: $$.source.kind === 'quickAutoPage' ? 'quick' : 'full',
        chapterTitle: $$.chapterTitle,
        motionProgress: $$.source.motionProgress, availableWidth: $$.source.width,
        availableHeight: $$.source.height, fullViewportHeight: $$.source.fullHeight,
        interactionEnabled: false, status: $$.automatic.status, speedSeconds: $$.automatic.speedSeconds,
        remainingSeconds: $$.automatic.remainingSeconds ?? -1,
        awaitingPageCommit: $$.automatic.awaitingPageCommit ?? false,
        timerSummaryText: $$.automatic.timerSummary, timerMinutes: $$.automatic.timerMinutes,
        timerSeconds: $$.automatic.timerSeconds, followHighlight: $$.automatic.followHighlight,
        canPreviousChapter: $$.source.canPrevious, canNextChapter: $$.source.canNext,
      });
    } else {
      ReaderControlTtsContent({
        fixedIsland: true,
        sourceOnly: $$.source.kind === 'quickTts' ? 'quick' : 'full',
        reduceMotion: $$.reduceMotion,
        form: $$.source.kind === 'quickTts' ? 'quick' : 'full',
        chapterTitle: $$.chapterTitle,
        interactionEnabled: false, frozenState: $$.speech.state,
      });
    }
  }
}

/**
 * Persistent launch and playback actors. Parent owns positioning, lifecycle and clock.
 * Builders contain visual source CONTENT only: no source surface, interaction,
 * onAppear work, measurements, Core reads or capture requests. They can render
 * a ready, revision-validated PixelMap; they must never wait for one to exist.
 */
@Component
export struct ReaderSessionLaunchStage {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop @Watch('onInteractionChanged') sample: ReaderSessionLaunchSample;
  @Prop sessionState: ReaderSessionCapsuleState = 'preparing';
  @Prop desiredPlaying: boolean = true;
  @Prop countdown: number = 8;
  @Prop @Watch('onInteractionChanged') interactionEnabled: boolean = true;
  @Prop ownsSourceRegion: boolean = true;
  @Prop fontScale: number = 1;
  @Prop material: ReaderCustomSurfacePaint | undefined = undefined;
  @Prop surfaceColor: string = '';
  @Prop surfaceBorderColor: string = '';
  @Prop sourceSurfaceColor: string = '';
  @Prop sourceSurfaceTopInset: number = 0;
  @Prop sourceHighlightColor: string = '#00000000';
  @Prop sourceGradientStart: string = '';
  @Prop sourceGradientEnd: string = '';
  @Prop sourceBorderColor: string = '';
  @Prop sourceBorderWidth: number = 1;
  @Prop sourceShadowColor: string = '';
  @Prop sourceShadowRadius: number = 0;
  @Prop sourceShadowOffsetY: number = 5;
  @Prop textColor: string = '';
  @Prop primaryColor: string = '';
  @Prop onPrimaryColor: string = '';
  @Prop themeScheme: string = 'day';
  @Prop shadowColor: string = '';
  @Prop sharpSource: ReaderSessionLaunchSharpSourceInput;
  @Prop @Watch('onGenerationChanged') generation: number = 0;
  onToggle: () => void = (): void => {};
  onProxyLayoutReady: (generation: number, width: number, height: number) => void = (): void => {};
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  private lastProxyWidth: number = 0;
  private lastProxyHeight: number = 0;
  private reportedProxyReadyGeneration: number = 0;
  private sharpLayoutGeneration: number = 0;
  private sharpLayoutHandler: ((_old: Area, next: Area) => void) | undefined = undefined;
  private readonly metricsCache: ReaderSessionCapsuleMetricsCache = new ReaderSessionCapsuleMetricsCache();
  private cachedCapsuleFrameKey: string = '';
  private cachedCapsuleFrameModifier: ReaderSessionCapsuleFrame | undefined = undefined;

  private cachedSourceClipKey: string = '';
  private cachedSourceClipShape: PathShape = new PathShape().commands('M 0 0 H 0 V 0 H 0 Z');

  private capsuleRadius(): number {
    const height = this.sample.capsuleHeight > 0 ? this.sample.capsuleHeight : this.metrics().paintHeight;
    return Math.max(0, height / 2);
  }

  private capsuleFrameModifier(): ReaderSessionCapsuleFrame {
    const pressed = this.interactionEnabled && this.sample.pauseOpacity > 0 && this.pressPointer >= 0;
    const material = this.sample.canonicalSurfaceOpacity > 0 ? this.material : undefined;
    const density = this.paintDensity();
    const radius = this.capsuleRadius();
    const key = `${this.themeScheme}:${this.surfaceColor}:${this.surfaceBorderColor}:${this.shadowColor}:${density}:${radius}:${pressed ? 1 : 0}:${material === undefined ? 'none' : `${material.frosted ? 1 : 0}:${material.performanceMode ? 1 : 0}`}`;
    if (this.cachedCapsuleFrameModifier !== undefined && this.cachedCapsuleFrameKey === key) {
      return this.cachedCapsuleFrameModifier;
    }
    const modifier = new ReaderSessionCapsuleFrame(
      this.themeScheme, this.surfaceColor, this.surfaceBorderColor, this.shadowColor,
      density, pressed, material, radius);
    this.cachedCapsuleFrameKey = key;
    this.cachedCapsuleFrameModifier = modifier;
    return modifier;
  }

  private onInteractionChanged(): void {
    if (!this.interactionEnabled || this.sample.pauseOpacity <= 0) this.pressPointer = -1;
  }

  private onGenerationChanged(): void {
    if (this.reduceMotion && !this.sample.sourceNeeded && this.lastProxyWidth > 0 && this.lastProxyHeight > 0) {
      this.reportProxyLayoutReady(this.lastProxyWidth, this.lastProxyHeight);
    }
  }

  private reportProxyLayoutReady(width: number, height: number): void {
    if (this.generation > 0 && Number.isFinite(width) && Number.isFinite(height) &&
      width > 0 && height > 0 && this.reportedProxyReadyGeneration !== this.generation) {
      this.reportedProxyReadyGeneration = this.generation;
      this.onProxyLayoutReady(this.generation, width, height);
    }
  }

  aboutToDisappear(): void {
    this.pressPointer = -1;
    this.lastProxyWidth = 0;
    this.lastProxyHeight = 0;
    this.reportedProxyReadyGeneration = 0;
  }

  private sourceClip(): PathShape {
    const s = this.sample;
    const density = this.getUIContext().vp2px(1);
    const left = Math.round(s.sourceClipLeft * density * 100) / 100;
    const top = Math.round(s.sourceClipTop * density * 100) / 100;
    const width = Math.max(0, Math.round(Math.max(0, s.proxyWidth - s.sourceClipLeft - s.sourceClipRightInset) * density * 100) / 100);
    const height = Math.max(0, Math.round(Math.max(0, s.proxyHeight - s.sourceClipTop - s.sourceClipBottomInset) * density * 100) / 100);
    const targetRadius = this.capsuleRadius();
    const radiusVp = s.sourceRadius + (targetRadius - s.sourceRadius) * s.flight;
    const r = Math.max(0, Math.round(Math.min(radiusVp * density, width / 2, height / 2) * 100) / 100);
    const tl = r > 0.5 && s.sourceClipLeft <= 0.5 && s.sourceClipTop <= 0.5 ? r : 0;
    const tr = r > 0.5 && s.sourceClipRightInset <= 0.5 && s.sourceClipTop <= 0.5 ? r : 0;
    const br = r > 0.5 && s.sourceClipRightInset <= 0.5 && s.sourceClipBottomInset <= 0.5 ? r : 0;
    const bl = r > 0.5 && s.sourceClipLeft <= 0.5 && s.sourceClipBottomInset <= 0.5 ? r : 0;
    const key = `${left}:${top}:${width}:${height}:${tl}:${tr}:${br}:${bl}`;
    if (key !== this.cachedSourceClipKey) {
      this.cachedSourceClipKey = key;
      const right = Math.round((left + width) * 100) / 100;
      const bottom = Math.round((top + height) * 100) / 100;
      if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
        this.cachedSourceClipShape = new PathShape().commands(`M ${left} ${top} h ${width} v ${height} h ${-width} Z`);
      } else {
        const path =
          `M ${left} ${top + tl}` +
          (tl > 0 ? ` A ${tl} ${tl} 0 0 1 ${left + tl} ${top}` : '') +
          ` H ${right - tr}` +
          (tr > 0 ? ` A ${tr} ${tr} 0 0 1 ${right} ${top + tr}` : '') +
          ` V ${bottom - br}` +
          (br > 0 ? ` A ${br} ${br} 0 0 1 ${right - br} ${bottom}` : '') +
          ` H ${left + bl}` +
          (bl > 0 ? ` A ${bl} ${bl} 0 0 1 ${left} ${bottom - bl}` : '') +
          ' Z';
        this.cachedSourceClipShape = new PathShape().commands(path);
      }
    }
    return this.cachedSourceClipShape;
  }

  private sourceClipInsets(): ReaderLaunchSourceClip | undefined {
    if (!readerTransitionsEnabled()) return undefined;
    return { left: this.sample.sourceClipLeft, top: this.sample.sourceClipTop,
      right: this.sample.sourceClipRightInset, bottom: this.sample.sourceClipBottomInset };
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      this.launchToggle();
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }

  @Builder
  private launchToggle() {
    // TriggerMorphProxy: every child below has a stable identity across phases.
    Button({ type: ButtonType.Normal, stateEffect: false }) {
    Stack({ alignContent: Alignment.TopStart }) {
      // MorphSurface · canonical capsule shell.
      Stack() {
        Row() {}
          .id('reader-session-launch-surface')
          .width('100%').height('100%')
          .attributeModifier(this.capsuleFrameModifier());
      }
      .width('100%').height('100%')
      .borderRadius(this.capsuleRadius())
      .shadow(this.material?.frosted === true ?
        readerFrostedSurfaceElevation('popover', this.themeScheme) : READER_NO_SHADOW)
      .clip(false)
      .opacity(this.sample.canonicalSurfaceOpacity).hitTestBehavior(HitTestMode.None);

      // The live card and this source region use the same ownership decision.
      // The shell and its content have independent tracks during the flight.
      if (this.ownsSourceRegion && this.sample.sourceNeeded) {
        this.sourceRegion();
      }

      // CapsuleContent reveal clip and CapsuleTransitionContent leading row.
      Stack({ alignContent: Alignment.Start }) {
        ReaderSessionCapsuleLeading({ type: this.sample.type, countdown: this.countdown,
          textColor: this.textColor, primaryColor: this.primaryColor,
          onPrimaryColor: this.onPrimaryColor, themeScheme: this.themeScheme, capsuleWidth: this.sample.capsuleWidth,
          capsuleHeight: this.sample.capsuleHeight, labelWidth: this.metrics().labelWidth,
          labelHeight: this.metrics().labelHeight, countdownSize: this.metrics().countdownSize,
          nativeIconId: readerTransitionsEnabled() ? READER_LAUNCH_LEADING_ICON : '',
          nativeLabelId: readerTransitionsEnabled() ? READER_LAUNCH_LEADING_LABEL : '' })
          .translate({ x: this.sample.leadingOffsetX }).opacity(this.sample.leadingOpacity);
      }.id(READER_LAUNCH_LEADING).width('100%').height('100%').borderRadius(this.capsuleRadius()).clip(true).hitTestBehavior(HitTestMode.None);

      // The pause control keeps its own position throughout the reveal.
      ReaderSessionCapsulePause({ sessionState: this.sessionState, themeScheme: this.themeScheme, desiredPlaying: this.desiredPlaying,
        primaryColor: this.primaryColor, onPrimaryColor: this.onPrimaryColor,
        nativeId: readerTransitionsEnabled() ? READER_LAUNCH_PAUSE : '' })
        .position({ x: this.sample.pauseX, y: (this.sample.proxyHeight - 16) / 2 }).opacity(this.sample.pauseOpacity);
    }
    .id(READER_LAUNCH_PROXY)
    .onAreaChange((_oldArea: Area, newArea: Area): void => {
      const width = typeof newArea.width === 'number' ? newArea.width : Number(newArea.width);
      const height = typeof newArea.height === 'number' ? newArea.height : Number(newArea.height);
      if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        this.lastProxyWidth = width;
        this.lastProxyHeight = height;
        // Reduced motion has no sharp source. Its fully materialized capsule is
        // enough to admit the existing native retirement handshake.
        if (!this.sample.sourceNeeded) this.reportProxyLayoutReady(width, height);
      }
    })
    .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
    .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
    .animation(readerPressAnimation(this.reduceMotion))
    .width(this.sample.proxyWidth).height(this.sample.proxyHeight)
    .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
    }
    .id(READER_SESSION_CAPSULE_TOGGLE_ID)
    .padding(0).borderRadius(0).backgroundColor(Color.Transparent)
    .width(Math.max(44, this.sample.proxyWidth))
    .height(Math.max(READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT, this.sample.proxyHeight))
    .position({ x: this.sample.proxyLeft - Math.max(0, 44 - this.sample.proxyWidth) / 2,
      y: this.sample.proxyTop - Math.max(0, READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT - this.sample.proxyHeight) / 2 })
    .hitTestBehavior(this.interactionEnabled && this.sample.pauseOpacity > 0 ? HitTestMode.Block : HitTestMode.None)
    .enabled(this.interactionEnabled && this.sample.pauseOpacity > 0)
    .accessibilityText(readerSessionCapsuleAccessibility(this.sample.type, this.sessionState, this.desiredPlaying))
    .accessibilitySelected(this.sessionState === 'playing')
    // Transparent overlay ancestors also admit the page's raw touch owner.
    // Consume the whole pointer stream here; the click recognizer still runs.
    .onTouch((event: TouchEvent): void => {
      event.stopPropagation();
      const pointer = readerPressPointer(event, this.pressPointer, this.interactionEnabled && this.sample.pauseOpacity > 0);
      if (pointer !== this.pressPointer) this.pressPointer = pointer;
    })
    .onClick((): void => {
      if (this.interactionEnabled && this.sample.pauseOpacity > 0) this.onToggle();
    });
  }

  @Builder
  private sourceRegion() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Row().width('100%').height(Math.max(0, this.sample.proxyHeight - this.sourceSurfaceTopInset * (1 - this.sample.flight)))
          .position({ x: 0, y: this.sourceSurfaceTopInset * (1 - this.sample.flight) })
          .linearGradient({ angle: 155, colors: [[this.sourceGradientStart.length > 0 ? this.sourceGradientStart : this.effectiveSourceSurfaceColor(), 0],
            [this.sourceGradientEnd.length > 0 ? this.sourceGradientEnd : this.effectiveSourceSurfaceColor(), 1]] })
          .border({ width: this.sourceBorderWidth, color: this.effectiveSourceBorderColor() }).borderRadius(this.sample.sourceRadius)
          .shadow(this.sourceShadowRadius > 0 ? { radius: this.sourceShadowRadius * this.paintDensity(), offsetX: 0,
            offsetY: this.sourceShadowOffsetY * this.paintDensity(), color: this.sourceShadowColor.length > 0 ?
              this.sourceShadowColor : readerAppColor('app.shadow.menu', this.themeScheme) } : READER_NO_SHADOW)
          .hitTestBehavior(HitTestMode.None);
        Row().width('100%').height(1).backgroundColor(this.sourceHighlightColor)
          .position({ x: 0, y: this.sourceSurfaceTopInset * (1 - this.sample.flight) }).hitTestBehavior(HitTestMode.None);
      }.id(READER_LAUNCH_SOURCE).width('100%').height('100%')
        .opacity(this.sample.sourceSurfaceOpacity).hitTestBehavior(HitTestMode.None);
      if (this.sample.sharpOpacity > 0 && this.sharpSource.source?.generation === this.generation) {
        Stack({ alignContent: Alignment.TopStart }) {
          ReaderSessionLaunchSharpSource({
            generation: this.sharpSource.generation,
            source: this.sharpSource.source,
            chapterTitle: this.sharpSource.chapterTitle,
            reduceMotion: this.sharpSource.reduceMotion,
            automatic: this.sharpSource.automatic,
            speech: this.sharpSource.speech,
          });
        }
          .id(READER_LAUNCH_SHARP)
          .onAreaChange(this.sharpSourceLayout())
          .customProperty(READER_LAUNCH_SHARP_SCALE, readerTransitionsEnabled() ? this.sample.sourceContentScale : undefined)
          .customProperty(READER_LAUNCH_SOURCE_CLIP, this.sourceClipInsets())
          .width(this.sample.sourceWidth).height(this.sample.sourceHeight)
          .position({ x: this.sample.sourceContentBaseOffset, y: this.sample.sourceContentBaseOffset })
          .scale({ x: this.sample.sourceContentScale, y: this.sample.sourceContentScale, centerX: '50%', centerY: '50%' })
          .translate({ x: this.sample.sourceContentTranslateX, y: this.sample.sourceContentTranslateY })
          .opacity(this.sample.sharpOpacity).hitTestBehavior(HitTestMode.None);
      }
    }.width('100%').height('100%').clipShape(this.sourceClip()).hitTestBehavior(HitTestMode.None);
  }

  private sharpSourceLayout(): (_old: Area, next: Area) => void {
    const generation = this.generation;
    if (this.sharpLayoutHandler !== undefined && this.sharpLayoutGeneration === generation) {
      return this.sharpLayoutHandler;
    }
    this.sharpLayoutGeneration = generation;
    this.sharpLayoutHandler = (_old: Area, next: Area): void => {
      // A delayed layout from a previous source cannot transfer the new source.
      if (generation !== this.generation || this.sharpSource.source?.generation !== generation) return;
      this.reportProxyLayoutReady(Number(next.width), Number(next.height));
    };
    return this.sharpLayoutHandler;
  }

  private metrics(): ReaderSessionCapsuleMetrics {
    return this.metricsCache.resolve(this.getUIContext(), this.sample.type, this.fontScale, this.metricsRevision);
  }

  private paintDensity(): number {
    return this.metricsRevision < 0 ? 1 : readerWindowMetrics().densityPixels;
  }

  private effectiveSourceSurfaceColor(): string {
    return this.sourceSurfaceColor.length > 0 ? this.sourceSurfaceColor : readerAppColor('TOK_SURFACE_PANEL', this.themeScheme);
  }

  private effectiveSourceBorderColor(): string {
    return this.sourceBorderColor.length > 0 ? this.sourceBorderColor : readerAppColor('TOK_LINE_STRONG', this.themeScheme);
  }

}
