import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAnimatePress, readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL,
  TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL_ACTIVE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';

export type ReaderControlNavigationModule = 'autoPage' | 'tts' | 'appearance' | 'settings';

const NAV_TRACK_PADDING = 4;
const NAV_TRACK_RADIUS = 16;
const NAV_PILL_RADIUS = 12;

/** Renders the control-island bottom navigation bar with a soft sliding pine pill. */
@Component
export struct ReaderControlModuleNavigation {
  @Prop appScheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop @Watch('onActiveModuleChanged') activeModule: string = '';
  @Prop navHeight: number = 64;
  @Prop labelHeight: number = 15;
  @Prop hasMeasuredProfile: boolean = false;
  @Prop ttsUnavailable: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop actionEnabled: boolean = false;
  @Prop actionScope: string = '';
  @State private pressedModule: string = '';
  @State private trackWidth: number = 0;
  @State private pillIndex: number = 0;
  @State private pillVisible: boolean = false;
  private pressedPointer: number = -1;
  private mounted: boolean = false;
  // Rebind the panel's guard when its presented action scope changes.
  moduleClickHandler: (module: ReaderControlNavigationModule, scope: string) => () => void =
    (_module: ReaderControlNavigationModule, _scope: string): (() => void) => (): void => {};

  aboutToAppear(): void {
    this.mounted = true;
    const initial = this.moduleIndex(this.activeModule);
    this.pillVisible = initial >= 0;
    if (initial >= 0) this.pillIndex = initial;
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.pressedModule = '';
    this.pressedPointer = -1;
  }

  private onActiveModuleChanged(): void {
    const nextIndex = this.moduleIndex(this.activeModule);
    const nextVisible = nextIndex >= 0;
    if (!this.mounted || this.reduceMotion) {
      if (nextVisible) this.pillIndex = nextIndex;
      this.pillVisible = nextVisible;
      return;
    }
    const wasVisible = this.pillVisible;
    if (!wasVisible && nextVisible) {
      // Entering from Home: snap horizontal anchor first, then fade pill in place.
      this.pillIndex = nextIndex;
      try {
        this.getUIContext().animateTo(readerMotionAnimateParam('app.navigation.pill', false), (): void => {
          this.pillVisible = true;
        });
      } catch (_) {
        this.pillVisible = true;
      }
      return;
    }
    if (wasVisible && !nextVisible) {
      try {
        this.getUIContext().animateTo(readerMotionReducedFadeParam(), (): void => {
          this.pillVisible = false;
        });
      } catch (_) {
        this.pillVisible = false;
      }
      return;
    }
    if (nextVisible && nextIndex !== this.pillIndex) {
      try {
        this.getUIContext().animateTo(readerMotionAnimateParam('app.navigation.pill', false), (): void => {
          this.pillIndex = nextIndex;
        });
      } catch (_) {
        this.pillIndex = nextIndex;
      }
    }
  }

  build() {
    Stack({ alignContent: Alignment.Start }) {
      if (this.slotWidth() > 0) {
        Row()
          .width(this.slotWidth())
          .height('100%')
          .borderRadius(NAV_PILL_RADIUS)
          .backgroundColor(readerFrostedInnerSurfaceColor('navPill', this.appScheme))
          .border({ width: TOK_BORDER_W, color: readerFrostedInnerSurfaceColor('navPillBorder', this.appScheme) })
          .translate({ x: this.pillIndex * this.slotWidth(), y: 0 })
          .scale({ x: this.pillVisible ? 1 : 0.95, y: this.pillVisible ? 1 : 0.95 })
          .opacity(this.pillVisible ? 1 : 0)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }

      Row({ space: 0 }) {
        this.moduleButton('rc_autopage', '翻页', 'autoPage');
        this.moduleButton('rc_headphones', '朗读', 'tts');
        this.moduleButton('rc_palette', '界面', 'appearance');
        this.moduleButton('rc_settings', '设置', 'settings');
      }
      .width('100%')
      .height('100%');
    }
    .width('100%')
    .height(this.navHeight)
    .padding(NAV_TRACK_PADDING)
    .backgroundColor(this.frosted ?
      readerFrostedInnerSurfaceColor('navBar', this.appScheme) :
      readerAppColor('TOK_READ_ELEVATED', this.appScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appScheme) })
    .borderRadius(NAV_TRACK_RADIUS)
    .onAreaChange((_old: Area, area: Area): void => {
      const width = readerPageAreaLength(area.width);
      if (Number.isFinite(width) && width > 0 && Math.abs(width - this.trackWidth) > 0.1) {
        this.trackWidth = width;
      }
    });
  }

  @Builder
  private moduleButton(icon: string, label: string, module: ReaderControlNavigationModule) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: 3 }) {
        Image($r(`app.media.${this.moduleIcon(icon, module)}`))
          .width(22)
          .height(22)
          .attributeModifier(readerSvgTint(this.isActiveModule(module) ?
            readerAppColor('TOK_READ_PRIMARY', this.appScheme) :
            readerAppColor('TOK_READ_MUTED', this.appScheme)))
          .accessibilityLevel('no');

        Text(label)
          .width('100%')
          .height(this.labelHeight)
          .fontFamily(this.isActiveModule(module) ?
            TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL_ACTIVE.fontFamily :
            TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL.fontFamily)
          .fontWeight(this.isActiveModule(module) ?
            TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL_ACTIVE.fontWeight :
            TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL.fontWeight)
          .fontSize(TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL.lineHeightFp,
            TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL.fontSizeFp))
          .halfLeading(true)
          .fontColor(this.isActiveModule(module) ?
            readerAppColor('TOK_READ_PRIMARY', this.appScheme) :
            readerAppColor('TOK_READ_MUTED', this.appScheme))
          .textAlign(TextAlign.Center)
          .maxLines(!this.hasMeasuredProfile ? 1 : undefined)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .accessibilityLevel('no');
      }
      .width('100%')
      .height('100%')
      .alignItems(HorizontalAlign.Center)
      .justifyContent(FlexAlign.Center)
      .scale(readerPressScale(this.pressedModule === module, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressedModule === module, this.reduceMotion));
    }
    .layoutWeight(1)
    .id('reader-control-entry-' + module)
    .height('100%')
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(NAV_PILL_RADIUS)
    .opacity(module === 'tts' && this.ttsUnavailable ? 0.72 : 1)
    .attributeModifier(new ReaderActionAccessibility(label, this.actionEnabled, this.isActiveModule(module), true, undefined, 'nativeButton'))
    .onTouch((event: TouchEvent): void => this.observePress(event, module))
    .onClick(this.moduleClickHandler(module, this.actionScope));
  }

  private observePress(event: TouchEvent, module: ReaderControlNavigationModule): void {
    if (this.pressedModule.length > 0 && this.pressedModule !== module) return;
    const next = readerPressPointer(event, this.pressedPointer, this.actionEnabled);
    if (next === this.pressedPointer) return;
    this.pressedPointer = next;
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => {
      this.pressedModule = next < 0 ? '' : module;
    });
  }

  private slotWidth(): number {
    return this.trackWidth > NAV_TRACK_PADDING * 2 ? (this.trackWidth - NAV_TRACK_PADDING * 2) / 4 : 0;
  }

  private moduleIndex(module: string): number {
    if (module === 'autoPage') return 0;
    if (module === 'tts') return 1;
    if (module === 'appearance') return 2;
    if (module === 'settings') return 3;
    return -1;
  }

  private isActiveModule(module: string): boolean {
    return this.activeModule === module;
  }

  private moduleIcon(icon: string, module: string): string {
    const night = this.appScheme === 'night';
    if (module === 'autoPage') return this.isActiveModule(module) ?
      (night ? 'reader_autopage_nav_active_theme_night' : 'reader_autopage_nav_active') :
      (night ? 'rc_autopage_theme_night' : icon);
    if (module === 'tts') return this.isActiveModule(module) ?
      (night ? 'reader_tts_nav_active_theme_night' : 'reader_tts_nav_active') :
      (night ? 'rc_headphones_theme_night' : icon);
    if (module === 'appearance') return this.isActiveModule(module) ?
      (night ? 'reader_appearance_nav_active_theme_night' : 'reader_appearance_nav_active') :
      (night ? 'rc_palette_theme_night' : icon);
    if (module === 'settings') return this.isActiveModule(module) ?
      (night ? 'reader_settings_nav_active_theme_night' : 'reader_settings_nav_active') :
      (night ? 'rc_settings_theme_night' : icon);
    return icon;
  }
}
