import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAnimatePress, readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL,
  TYPE_READER_CONTROLS_RETAINED_MODULE_BUTTON_LABEL_ACTIVE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { READER_CONTROL_MOTION_NAVIGATION_HEIGHT } from './ReaderLayoutGeometry';

export type ReaderControlNavigationModule = 'autoPage' | 'tts' | 'appearance' | 'settings';

const MODULE_CIRCLE_SIZE = 42;
const MODULE_CIRCLE_RADIUS = MODULE_CIRCLE_SIZE / 2;
const MODULE_BUTTON_HEIGHT = 64;
// Native labels have a 15vp line box around 11vp glyphs. Count half-leading in the design's 4vp gap.
const MODULE_LABEL_HALF_LEADING = 2;
const MODULE_LABEL_GAP = 4 - MODULE_LABEL_HALF_LEADING;

/** Renders the control-island bottom navigation bar with 42vp circular module buttons. */
@Component
export struct ReaderControlModuleNavigation {
  @Prop appScheme: string = 'day';
  @Prop frosted: boolean = false;
  @Prop activeModule: string = '';
  @Prop navHeight: number = READER_CONTROL_MOTION_NAVIGATION_HEIGHT;
  @Prop labelHeight: number = 15;
  @Prop hasMeasuredProfile: boolean = false;
  @Prop ttsUnavailable: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop @Watch('onActionEnabledChanged') actionEnabled: boolean = false;
  @Prop actionScope: string = '';
  @State private pressedModule: string = '';
  private pressedPointer: number = -1;
  // Rebind the panel's guard when its presented action scope changes.
  moduleClickHandler: (module: ReaderControlNavigationModule, scope: string) => () => void =
    (_module: ReaderControlNavigationModule, _scope: string): (() => void) => (): void => {};

  private onActionEnabledChanged(): void {
    if (!this.actionEnabled) {
      this.pressedModule = '';
      this.pressedPointer = -1;
    }
  }

  aboutToDisappear(): void {
    this.pressedModule = '';
    this.pressedPointer = -1;
  }

  build() {
    Row({ space: 0 }) {
      this.moduleButton('翻页', 'autoPage');
      this.moduleButton('朗读', 'tts');
      this.moduleButton('界面', 'appearance');
      this.moduleButton('设置', 'settings');
    }
    .width('100%')
    .height(this.navHeight)
    .padding({ left: 6, right: 6 })
    .alignItems(VerticalAlign.Center)
    .attributeModifier(new ReaderPanelFrame('reader-card', this.appScheme, false, undefined, undefined, this.frosted));
  }

  @Builder
  private moduleButton(label: string, module: ReaderControlNavigationModule) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Column({ space: MODULE_LABEL_GAP }) {
        Stack({ alignContent: Alignment.Center }) {
          ReaderSymbolIcon({
            symbol: module === 'autoPage' ? readerUiSymbol('autoPage') : module === 'tts' ?
              readerUiSymbol('headphones') : module === 'appearance' ? readerUiSymbol('palette') :
              readerUiSymbol('settings'),
            iconSize: 20,
            iconColor: this.isActiveModule(module) ?
              readerAppColor('TOK_ON_PRIMARY', this.appScheme) :
              readerAppColor('TOK_READ_PRIMARY', this.appScheme),
          });
        }
        .width(MODULE_CIRCLE_SIZE)
        .height(MODULE_CIRCLE_SIZE)
        .backgroundColor(this.isActiveModule(module) ?
          readerAppColor('TOK_READ_PRIMARY', this.appScheme) :
          (this.frosted ?
            readerFrostedInnerSurfaceColor('navPill', this.appScheme) :
            readerAppColor('TOK_READ_CIRCLE', this.appScheme)))
        .border(this.isActiveModule(module) ?
          { width: 0 } :
          {
            width: TOK_BORDER_W,
            color: this.frosted ?
              readerFrostedInnerSurfaceColor('navPillBorder', this.appScheme) :
              readerAppColor('TOK_READ_STRIP_LINE', this.appScheme),
          })
        .borderRadius(MODULE_CIRCLE_RADIUS)
        .animation(readerPressAnimation(this.reduceMotion));

        Text(label)
          .width('100%')
          .height(Math.min(this.labelHeight, Math.max(0, this.navHeight - MODULE_CIRCLE_SIZE - MODULE_LABEL_GAP - MODULE_LABEL_HALF_LEADING)))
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
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .accessibilityLevel('no')
          .animation(readerPressAnimation(this.reduceMotion));
      }
      .width('100%')
      .height('100%')
      .padding({ top: MODULE_LABEL_HALF_LEADING })
      .alignItems(HorizontalAlign.Center)
      .justifyContent(FlexAlign.Center)
      .scale(readerPressScale(this.pressedModule === module, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressedModule === module, this.reduceMotion));
    }
    .layoutWeight(1)
    .id('reader-control-entry-' + module)
    .height(Math.min(this.navHeight, Math.max(MODULE_BUTTON_HEIGHT,
      MODULE_CIRCLE_SIZE + MODULE_LABEL_GAP + this.labelHeight + MODULE_LABEL_HALF_LEADING * 2)))
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(MODULE_CIRCLE_RADIUS)
    .opacity(module === 'tts' && this.ttsUnavailable ? 0.72 : 1)
    .accessibilityDescription(module === 'tts' && this.ttsUnavailable ? '当前不支持朗读，点击查看原因' : '')
    .attributeModifier(new ReaderActionAccessibility(label, true, this.isActiveModule(module), true, undefined, 'nativeButton'))
    .hitTestBehavior(this.actionEnabled ? HitTestMode.Default : HitTestMode.None)
    .accessibilityLevel(this.actionEnabled ? 'auto' : 'no-hide-descendants')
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

}
