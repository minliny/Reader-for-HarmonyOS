import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAnimatePress, readerPressOpacity, readerPressPointer, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerSvgTint } from '../../../ui/foundation/ReaderSvgTint';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL,
  TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL_ACTIVE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';

export type ReaderControlNavigationModule = 'autoPage' | 'tts' | 'appearance' | 'settings';

const MODULE_CIRCLE_SIZE = 42;
const MODULE_CIRCLE_RADIUS = 21;

/** Renders the control-island bottom navigation bar with 42vp circular module buttons. */
@Component
export struct ReaderControlModuleNavigation {
  @Prop appScheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop activeModule: string = '';
  @Prop navHeight: number = 64;
  @Prop labelHeight: number = 15;
  @Prop hasMeasuredProfile: boolean = false;
  @Prop ttsUnavailable: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop actionEnabled: boolean = false;
  @Prop actionScope: string = '';
  @State private pressedModule: string = '';
  private pressedPointer: number = -1;
  // Rebind the panel's guard when its presented action scope changes.
  moduleClickHandler: (module: ReaderControlNavigationModule, scope: string) => () => void =
    (_module: ReaderControlNavigationModule, _scope: string): (() => void) => (): void => {};

  aboutToDisappear(): void {
    this.pressedModule = '';
    this.pressedPointer = -1;
  }

  build() {
    Row({ space: 0 }) {
      this.moduleButton('rc_autopage', '翻页', 'autoPage');
      this.moduleButton('rc_headphones', '朗读', 'tts');
      this.moduleButton('rc_palette', '界面', 'appearance');
      this.moduleButton('rc_settings', '设置', 'settings');
    }
    .width('100%')
    .height(this.navHeight)
    .alignItems(VerticalAlign.Center);
  }

  @Builder
  private moduleButton(icon: string, label: string, module: ReaderControlNavigationModule) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: 3 }) {
        Stack({ alignContent: Alignment.Center }) {
          Image($r(`app.media.${this.moduleIcon(icon, module)}`))
            .width(20)
            .height(20)
            .attributeModifier(readerSvgTint(this.isActiveModule(module) ?
              readerAppColor('TOK_ON_PRIMARY', this.appScheme) :
              readerAppColor('TOK_READ_PRIMARY', this.appScheme)))
            .accessibilityLevel('no');
        }
        .width(MODULE_CIRCLE_SIZE)
        .height(MODULE_CIRCLE_SIZE)
        .borderRadius(MODULE_CIRCLE_RADIUS)
        .backgroundColor(this.isActiveModule(module) ?
          readerAppColor('TOK_READ_PRIMARY', this.appScheme) :
          (this.frosted ?
            readerFrostedInnerSurfaceColor('soft', this.appScheme) :
            readerAppColor('TOK_READ_ACTIVE_SOFT', this.appScheme)))
        .border(this.isActiveModule(module) ?
          { width: 0 } :
          {
            width: TOK_BORDER_W,
            color: this.frosted ?
              readerFrostedInnerSurfaceColor('navPillBorder', this.appScheme) :
              readerAppColor('TOK_LINE', this.appScheme),
          });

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
            readerAppColor('TOK_READ_INK', this.appScheme))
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
    .borderRadius(MODULE_CIRCLE_RADIUS)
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
