import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { TYPE_READER_SESSION_COUNTDOWN, TYPE_READER_SESSION_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerSessionCapsuleColor, readerSessionCapsuleMinimumWidth, READER_SESSION_CAPSULE_HEIGHT,
  type ReaderSessionCapsuleState, type ReaderSessionCapsuleType } from './ReaderSessionCapsuleModel';
import type { UIContext } from '@ohos.arkui.UIContext';
import { measureReaderControlText } from './ReaderControlLayout';
import { READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT } from './ReaderPageChromeLayout';
import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences, ReaderFrostedSurfaceModifier, readerClearSurfaceEffect,
  readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerSurfaceLayerEffect, readerSurfaceShadowOptions } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerSessionCapsuleSurfacePaint, type ReaderSessionCapsuleSurfacePaint } from '../../../ui/surfaces/ReaderReadingPanelPaint';
import { readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { READER_LAUNCH_LEADING_ICON, READER_LAUNCH_LEADING_LABEL } from '../../../ui/layout/TransitionInvariantEvaluator';

export const READER_SESSION_CAPSULE_TOGGLE_ID = 'reader-session-launch-toggle';
export const READER_SESSION_CAPSULE_RADIUS = 12;

export interface ReaderSessionCapsuleMetrics {
  width: number;
  paintHeight: number;
  targetHeight: number;
  labelWidth: number;
  labelHeight: number;
  countdownSize: number;
}

interface ReaderSessionCapsuleMeasurement {
  metrics: ReaderSessionCapsuleMetrics;
  measured: boolean;
}

/** The authored 24vp shell grows only when its production text needs more room. */
export function measureReaderSessionCapsule(context: UIContext, type: ReaderSessionCapsuleType,
  fontScale: number = 1): ReaderSessionCapsuleMetrics {
  return readReaderSessionCapsuleMeasurement(context, type, fontScale).metrics;
}

function clampCapsuleDimension(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function readReaderSessionCapsuleMeasurement(context: UIContext, type: ReaderSessionCapsuleType,
  fontScale: number): ReaderSessionCapsuleMeasurement {
  const scale = Number.isFinite(fontScale) ? Math.max(1, fontScale) : 1;
  const label = measureReaderControlText(context, type === 'autoPage' ? '自动翻页' : '朗读',
    TYPE_READER_SESSION_LABEL, 0);
  const countdown = type === 'autoPage' ? measureReaderControlText(context, '60', TYPE_READER_SESSION_COUNTDOWN, 0) : undefined;
  const labelWidth = clampCapsuleDimension(label?.singleLineWidthVp ?? 42 * scale, 42, 160 * scale);
  const labelHeight = clampCapsuleDimension(label?.heightVp ?? 12.5 * scale, 16, 40 * scale);
  const measuredCountdown = countdown === undefined ? 16 :
    Math.max((countdown.singleLineWidthVp ?? 10 * scale) + 2, (countdown.heightVp ?? 8 * scale) + 2);
  const countdownSize = type === 'autoPage' ? clampCapsuleDimension(measuredCountdown, 16, 36 * scale) : 16;
  const paintHeight = Math.max(READER_SESSION_CAPSULE_HEIGHT, labelHeight + 8, countdownSize + 8);
  const metrics: ReaderSessionCapsuleMetrics = {
    width: readerSessionCapsuleMinimumWidth(type) + labelWidth - 42 + countdownSize - 16,
    paintHeight, targetHeight: Math.max(READER_SESSION_CAPSULE_MIN_TARGET_HEIGHT, paintHeight), labelWidth, labelHeight, countdownSize,
  };
  return { metrics, measured: label !== undefined && (type !== 'autoPage' || countdown !== undefined) };
}

export class ReaderSessionCapsuleMetricsCache {
  private type: ReaderSessionCapsuleType | undefined = undefined;
  private scale: number = 1;
  private revision: number = -1;
  private value: ReaderSessionCapsuleMetrics | undefined = undefined;

  resolve(context: UIContext, type: ReaderSessionCapsuleType, scale: number, revision: number): ReaderSessionCapsuleMetrics {
    const fontScale = Number.isFinite(scale) ? Math.max(1, scale) : 1;
    const cached = this.value;
    if (cached !== undefined && type === this.type && fontScale === this.scale && revision === this.revision) return cached;
    const next = readReaderSessionCapsuleMeasurement(context, type, fontScale);
    if (next.measured) {
      this.type = type;
      this.scale = fontScale;
      this.revision = revision;
      this.value = next.metrics;
    }
    return next.metrics;
  }
}

/** The static capsule and its launch actor share paint while retaining their own nodes. */
export class ReaderSessionCapsuleFrame implements AttributeModifier<CommonAttribute> {
  private readonly scheme: string;
  private readonly surface: string;
  private readonly border: string;
  private readonly shadow: string;
  private readonly density: number;
  private readonly pressed: boolean;
  private readonly material: ReaderCustomSurfacePaint | undefined;
  private readonly radius: number;

  constructor(scheme: string, surface: string, border: string, shadow: string, density: number = 1, pressed: boolean = false,
    material?: ReaderCustomSurfacePaint, radius: number = READER_SESSION_CAPSULE_RADIUS) {
    this.scheme = scheme;
    this.surface = surface;
    this.border = border;
    this.shadow = shadow;
    this.density = density;
    this.pressed = pressed;
    this.material = material;
    this.radius = radius;
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    const frosted = this.material?.frosted === true;
    const paint = readerSessionCapsuleSurfacePaint(this.scheme, frosted, this.density, this.shadow, this.border);
    const border: BorderOptions = { width: paint.border.width, color: paint.border.color };
    if (frosted) {
      const press = new ReaderPressFeedback(Color.Transparent, this.scheme, this.radius,
        this.radius, true, this.pressed, false);
      new ReaderFrostedSurfaceModifier(this.pressed ? press.pressedSurface() : Color.Transparent,
        readerSurfaceLayerEffect('innerCard', this.scheme),
        border, this.radius, paint.innerClip, readerSurfaceShadowOptions(paint.innerShadow)).applyNormalAttribute(instance);
      return;
    }
    const fill = readerSessionCapsuleColor('surface', this.scheme, this.surface);
    readerClearSurfaceEffect(instance);
    instance.border(border);
    new ReaderPressFeedback(fill, this.scheme, this.radius,
      this.radius, true, this.pressed, false).applyNormalAttribute(instance);
    instance
      .shadow(readerSurfaceShadowOptions(paint.innerShadow))
      .clip(paint.innerClip);
  }
}

/** Shared fixed leading actor. Pause is deliberately not a child of this row. */
@Component
export struct ReaderSessionCapsuleLeading {
  @Prop type: ReaderSessionCapsuleType = 'autoPage';
  @Prop countdown: number = 8;
  @Prop textColor: string = '';
  @Prop primaryColor: string = '';
  @Prop onPrimaryColor: string = '';
  @Prop themeScheme: string = 'day';
  @Prop capsuleWidth: number = 96;
  @Prop capsuleHeight: number = 24;
  @Prop labelWidth: number = 42;
  @Prop labelHeight: number = 16;
  @Prop countdownSize: number = 16;
  @Prop nativeIconId: string = '';
  @Prop nativeLabelId: string = '';

  build() {
    Row({ space: 4 }) {
      if (this.type === 'autoPage') {
        Stack({ alignContent: Alignment.Center }) {
          Text(`${Math.max(0, Math.trunc(this.countdown))}`)
            .width(this.countdownSize).height(this.countdownSize)
            .fontFamily(TYPE_READER_SESSION_COUNTDOWN.fontFamily)
            .fontWeight(TYPE_READER_SESSION_COUNTDOWN.fontWeight)
            .fontSize(TYPE_READER_SESSION_COUNTDOWN.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_READER_SESSION_COUNTDOWN.lineHeightFp, TYPE_READER_SESSION_COUNTDOWN.fontSizeFp))
            // PH89: Noto Sans SC digits sit above the centred line box. Match
            // their ink centre to the circle; fp keeps the correction font-scaled.
            .baselineOffset('-0.65fp')
            .fontColor(readerSessionCapsuleColor('onPrimary', this.themeScheme, this.onPrimaryColor))
            .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }.id(this.nativeIconId.length > 0 ? this.nativeIconId : undefined).width(this.countdownSize).height(this.countdownSize)
          .backgroundColor(readerSessionCapsuleColor('primary', this.themeScheme, this.primaryColor)).borderRadius(this.countdownSize / 2);
      } else {
        Stack({ alignContent: Alignment.Center }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('headphones'), iconSize: 11,
            iconColor: this.textColor.length > 0 ? this.textColor : readerSessionCapsuleColor('ink', this.themeScheme),
            nativeId: this.nativeIconId,
          });
        }.width(16).height(16);
      }
      Text(this.type === 'autoPage' ? '自动翻页' : '朗读')
        .id(this.nativeLabelId.length > 0 ? this.nativeLabelId : undefined)
        .width(this.labelWidth)
        .height(this.labelHeight)
        .fontFamily(TYPE_READER_SESSION_LABEL.fontFamily)
        .fontWeight(TYPE_READER_SESSION_LABEL.fontWeight)
        .fontSize(TYPE_READER_SESSION_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_READER_SESSION_LABEL.lineHeightFp, TYPE_READER_SESSION_LABEL.fontSizeFp)).halfLeading(true)
        .fontColor(readerSessionCapsuleColor('ink', this.themeScheme, this.textColor))
        .textAlign(TextAlign.Center).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
    .width(this.capsuleWidth).height(this.capsuleHeight).padding({ left: 6, right: 6 })
    .justifyContent(FlexAlign.Start).alignItems(VerticalAlign.Center)
    .hitTestBehavior(HitTestMode.None);
  }
}

/** Independent persistent circle: the dot owns it before the leading reveal. */
@Component
export struct ReaderSessionCapsulePause {
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop themeScheme: string = 'day';
  @Prop sessionState: ReaderSessionCapsuleState = 'playing';
  @Prop desiredPlaying: boolean = true;
  @Prop primaryColor: string = '';
  @Prop onPrimaryColor: string = '';
  @Prop nativeId: string = '';

  private playing(): boolean {
    return this.sessionState === 'playing' || (this.sessionState === 'preparing' && this.desiredPlaying);
  }

  @Builder
  private stateIcon(playing: boolean) {
    ReaderSymbolIcon({
      symbol: readerUiSymbol(playing ? 'pause' : 'play'),
      iconSize: 8,
      iconColor: readerSessionCapsuleColor('onPrimary', this.themeScheme, this.onPrimaryColor),
      nativeId: `reader-session-capsule-state-${this.sessionState}`,
    })
      .transition(TransitionEffect.OPACITY.animation(readerMotionAnimateParam('app.motion.reduced.fade', this.reduceMotion)));
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      if (this.playing()) {
        this.stateIcon(true);
      } else {
        this.stateIcon(false);
      }
    }
    .id(this.nativeId.length > 0 ? this.nativeId : undefined)
    .width(16).height(16).backgroundColor(readerSessionCapsuleColor('primary', this.themeScheme, this.primaryColor)).borderRadius(8)
    .hitTestBehavior(HitTestMode.None);
  }
}

export function readerSessionCapsuleAccessibility(
  type: ReaderSessionCapsuleType, state: ReaderSessionCapsuleState, desiredPlaying: boolean,
): string {
  const label = type === 'autoPage' ? '自动翻页' : '朗读';
  if (state === 'preparing') return `${label}正在准备，${desiredPlaying ? '点击准备后暂停' : '准备完成后暂停，点击继续'}`;
  return `${label}${state === 'playing' ? '播放中，点击暂停' : '已暂停，点击继续'}`;
}

/** Figma `Reader/SessionCapsule` (`1164:10275`), one stable static actor tree. */
@Component
export struct ReaderSessionCapsule {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @Prop type: ReaderSessionCapsuleType = 'autoPage';
  @Prop sessionState: ReaderSessionCapsuleState = 'playing';
  @Prop desiredPlaying: boolean = true;
  @Prop countdown: number = 8;
  @Prop surfaceColor: string = '';
  @Prop textColor: string = '';
  @Prop surfaceBorderColor: string = '';
  @Prop primaryColor: string = '';
  @Prop onPrimaryColor: string = '';
  @Prop themeScheme: string = 'day';
  @Prop shadowColor: string = '';
  @Prop @Watch('onInteractionChanged') interactionEnabled: boolean = true;
  @Prop capsuleWidth: number = 0;
  @Prop fontScale: number = 1;
  @Prop measurementIdentity: string = '';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressPointer: number = -1;
  private readonly metricsCache: ReaderSessionCapsuleMetricsCache = new ReaderSessionCapsuleMetricsCache();
  onToggle: () => void = (): void => {};
  onMeasured: (width: number, height: number, identity: string, type: ReaderSessionCapsuleType) => void =
    (_width: number, _height: number, _identity: string, _type: ReaderSessionCapsuleType): void => {};

  private onInteractionChanged(): void {
    if (!this.interactionEnabled) this.pressPointer = -1;
  }

  aboutToDisappear(): void { this.pressPointer = -1; }

  private capsuleMaterial(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('sessionCapsule', this.navigationPreferences);
  }

  private capsuleTransition(): TransitionEffect {
    if (this.reduceMotion) {
      return TransitionEffect.asymmetric(
        TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()),
        TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()));
    }
    return TransitionEffect.asymmetric(
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: 6 }))
        .animation(readerMotionAnimateParam('reader.control.show', false)),
      TransitionEffect.OPACITY.combine(TransitionEffect.translate({ y: 6 }))
        .animation(readerMotionAnimateParam('reader.session.capsule.exit', false)));
  }

  private capsuleLayers(): ReaderSessionCapsuleSurfacePaint {
    return readerSessionCapsuleSurfacePaint(this.themeScheme, this.capsuleMaterial().frosted,
      this.metricsRevision < 0 ? 1 : readerWindowMetrics().densityPixels);
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack() {
        Stack({ alignContent: Alignment.TopStart }) {
          ReaderSessionCapsuleLeading({
            type: this.type, countdown: this.countdown, textColor: this.textColor,
            primaryColor: this.primaryColor, onPrimaryColor: this.onPrimaryColor,
            themeScheme: this.themeScheme, capsuleWidth: this.finalWidth(), capsuleHeight: this.metrics().paintHeight,
            labelWidth: this.metrics().labelWidth, labelHeight: this.metrics().labelHeight, countdownSize: this.metrics().countdownSize,
            nativeIconId: readerTransitionsEnabled() ? READER_LAUNCH_LEADING_ICON : '',
            nativeLabelId: readerTransitionsEnabled() ? READER_LAUNCH_LEADING_LABEL : '',
          });
          ReaderSessionCapsulePause({ sessionState: this.sessionState, themeScheme: this.themeScheme, desiredPlaying: this.desiredPlaying,
            primaryColor: this.primaryColor, onPrimaryColor: this.onPrimaryColor })
            .position({ x: this.finalWidth() - 20, y: (this.metrics().paintHeight - 16) / 2 });
        }
        .width('100%').height('100%')
        .attributeModifier(new ReaderSessionCapsuleFrame(this.themeScheme, this.surfaceColor, this.surfaceBorderColor, this.shadowColor,
          this.metricsRevision < 0 ? 1 : readerWindowMetrics().densityPixels, this.interactionEnabled && this.pressPointer >= 0,
          this.capsuleMaterial(), this.metrics().paintHeight / 2));
      }
      .scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion))
      .animation(readerPressAnimation(this.reduceMotion))
      .width(this.finalWidth()).height(this.metrics().paintHeight)
      .borderRadius(this.metrics().paintHeight / 2)
      .shadow(readerSurfaceShadowOptions(this.capsuleLayers().outerShadow))
      .clip(this.capsuleLayers().outerClip)
      .hitTestBehavior(HitTestMode.None).accessibilityLevel('no-hide-descendants');
    }
    .id(READER_SESSION_CAPSULE_TOGGLE_ID)
    .padding(0)
    .width(this.finalWidth()).height(this.metrics().targetHeight).backgroundColor(Color.Transparent)
    .hitTestBehavior(this.interactionEnabled ? HitTestMode.Block : HitTestMode.None)
    .accessibilityLevel(this.interactionEnabled ? 'auto' : 'no-hide-descendants')
    .accessibilityText(readerSessionCapsuleAccessibility(this.type, this.sessionState, this.desiredPlaying))
    .accessibilitySelected(this.sessionState === 'playing')
    // Keep capsule pointers out of the raw page handler, including UP/CANCEL
    // after playback state changes. Click recognition remains independent.
    .onTouch((event: TouchEvent): void => {
      event.stopPropagation();
      const pointer = readerPressPointer(event, this.pressPointer, this.interactionEnabled);
      if (pointer !== this.pressPointer) this.pressPointer = pointer;
    })
    .onClick((): void => { if (this.interactionEnabled) this.onToggle(); })
    .onAreaChange(this.measurementHandler())
    .transition(this.capsuleTransition());
  }

  private measurementHandler(): (_oldValue: Area, newValue: Area) => void {
    const identity = this.measurementIdentity, type = this.type, measured = this.onMeasured;
    return (_oldValue: Area, newValue: Area): void => {
      if (identity === this.measurementIdentity && type === this.type)
        measured(this.numericLength(newValue.width), this.numericLength(newValue.height), identity, type);
    };
  }

  private finalWidth(): number {
    return Math.max(this.metrics().width, this.capsuleWidth);
  }

  private metrics(): ReaderSessionCapsuleMetrics {
    return this.metricsCache.resolve(this.getUIContext(), this.type, this.fontScale, this.metricsRevision);
  }

  private numericLength(value: Length): number {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : 0;
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
}
