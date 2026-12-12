import { readerScaledBarHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM } from '../../../ui/foundation/ReaderFontFamilies';
import { readerMoreSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerMorePresentation } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  createDefaultReaderSettingsSnapshot, isReaderPageTurnStyleAvailable, isReaderScreenDirectionAvailable,
  isReaderScreenTimeoutAvailable, isReaderSettingsToggleAvailable, readerPageTurnStyle,
  type ReaderPageTurnStyle, type ReaderScreenDirection, type ReaderScreenTimeout, type ReaderSettingsSnapshot,
  type ReaderSettingsToggleKey, type ReaderWidePageLayout,
} from '../../../common/reading/ReaderSettingsState';

const DIRECTIONS: ReaderScreenDirection[] = ['system', 'portrait', 'landscape'];
const TRANSITIONS: ReaderPageTurnStyle[] = ['cover', 'slide', 'simulation', 'scroll', 'none'];
const TIMEOUTS: ReaderScreenTimeout[] = ['system', 'oneMinute', 'fiveMinutes', 'tenMinutes', 'alwaysOn'];

export function readerControlPageTurnOptionLabel(style: ReaderPageTurnStyle): string {
  if (style === 'slide') return '平移';
  if (style === 'simulation') return '仿真';
  if (style === 'scroll') return '滚动';
  if (style === 'none') return '无动画';
  return '覆盖';
}

function directionLabel(direction: ReaderScreenDirection): string {
  if (direction === 'portrait') return '竖屏';
  if (direction === 'landscape') return '横屏';
  return '跟随系统';
}

function timeoutLabel(timeout: ReaderScreenTimeout): string {
  if (timeout === 'oneMinute') return '1 分钟';
  if (timeout === 'fiveMinutes') return '5 分钟';
  if (timeout === 'tenMinutes') return '10 分钟';
  if (timeout === 'alwaysOn') return '常亮';
  return '跟随系统';
}

interface SettingsSwitch {
  key: ReaderSettingsToggleKey;
  label: string;
}

const SWITCHES: SettingsSwitch[] = [
  { key: 'hideStatusBar', label: '隐藏状态栏' },
  { key: 'hideNavigationBar', label: '隐藏底部导航栏' },
  { key: 'extendIntoCutout', label: '拓展到刘海（灵动岛）' },
  { key: 'justifyText', label: '文字两端对齐' },
  { key: 'alignPageBottom', label: '底部对齐' },
  { key: 'volumeKeysTurnPage', label: '音量键翻页' },
  { key: 'stopTtsOnScreenOff', label: '息屏终止朗读' },
  { key: 'longPressSelectText', label: '长按选择文本' },
];

@Component
struct ReaderSettingsChoiceButton {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop selected: boolean = false;
  @Prop available: boolean = true;
  @Prop actionEnabled: boolean = true;
  @Prop buttonId: string = '';
  onChoose: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(this.label)
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontSize(12.5).lineHeight('17fp')
        .fontColor(readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.scheme))
        .fontWeight(this.selected ? FontWeight.Bold : FontWeight.Medium)
        .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
    }
      .id(this.buttonId)
      .padding({ left: 10, right: 10 }).height(readerScaledBarHeight(44, 17, this.systemFontScale, 5))
      .constraintSize({ minWidth: 44 }).margin({ right: 6, bottom: 6 })
      .borderRadius(10)
      .border({ width: TOK_BORDER_W, color: readerAppColor(this.selected ? 'TOK_READ_PRIMARY' : 'TOK_LINE', this.scheme) })
      .backgroundColor(readerAppColor(this.selected ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_READ_ELEVATED', this.scheme))
      .focusable(true).accessibilitySelected(this.selected).enabled(this.actionEnabled && this.available)
      .opacity(this.available ? 1 : .45)
      .onClick((): void => { if (this.actionEnabled && this.available) this.onChoose(); })
  }
}

@Component
export struct ReaderControlSettingsContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigation: ReaderNavigationPreferences = defaultNavigationPreferences();
  @Prop moreSheetMode: boolean = false;
  @Prop availableHeight: number = 190;
  @Prop interactionEnabled: boolean = true;
  @Prop snapshot: ReaderSettingsSnapshot = createDefaultReaderSettingsSnapshot();
  @Prop widePageLayoutAvailable: boolean = false;
  @Prop widePageLayout: ReaderWidePageLayout = 'spread';
  @Prop pageTurnSimulationAvailable: boolean = true;
  @Prop justifyText: boolean = true;
  inputCurrent?: () => boolean;
  onOpenMore: () => void = (): void => {};
  onScreenDirectionChange: (direction: ReaderScreenDirection) => void = (_direction: ReaderScreenDirection): void => {};
  onPageTurnStyleChange: (style: ReaderPageTurnStyle) => void = (_style: ReaderPageTurnStyle): void => {};
  onScreenTimeoutChange: (timeout: ReaderScreenTimeout) => void = (_timeout: ReaderScreenTimeout): void => {};
  onToggleChange: (key: ReaderSettingsToggleKey, value: boolean) => void =
    (_key: ReaderSettingsToggleKey, _value: boolean): void => {};
  onWidePageLayoutChange: (value: ReaderWidePageLayout) => void = (_value: ReaderWidePageLayout): void => {};
  onJustifyTextChange: (value: boolean) => void = (_value: boolean): void => {};

  private actionable(): boolean { return this.interactionEnabled && (this.inputCurrent?.() ?? true); }

  @Builder
  private Label(label: string) {
    Text(label)
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
      .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
      .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme)).width('100%')
  }

  @Builder
  private Switch(option: SettingsSwitch) {
    Row({ space: 8 }) {
      Text(option.label).fontSize(13.5).lineHeight('18fp')
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme)).layoutWeight(1)
      ReaderToggle({
        value: option.key === 'justifyText' ? this.justifyText : this.snapshot[option.key],
        accessibilityLabel: option.label,
        inputIdentity: `reader-control-settings:${option.key}`,
        actionEnabled: this.actionable() && (option.key === 'justifyText' || isReaderSettingsToggleAvailable(option.key)),
        onToggle: (value: boolean): void => {
          if (!this.actionable()) return;
          if (option.key === 'justifyText') this.onJustifyTextChange(value);
          else if (isReaderSettingsToggleAvailable(option.key)) this.onToggleChange(option.key, value);
        },
      })
    }.width('100%').constraintSize({ minHeight: 44 })
  }

  build() {
    Scroll() {
      Column({ space: 8 }) {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Text('翻页方式').fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
              .fontSize(13).lineHeight('18fp').fontWeight(FontWeight.Bold)
              .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme)).layoutWeight(1)
            if (!this.moreSheetMode) {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Row({ space: 2 }) {
                  Text('更多设置').fontSize(12).lineHeight('16fp').fontWeight(FontWeight.Medium)
                    .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme));
                  ReaderSymbolIcon({
                    symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.navigation)), iconSize: 12,
                    iconColor: readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme),
                    presentation: readerMorePresentation(isReaderNativeChromeStyle(this.navigation)),
                  });
                }.alignItems(VerticalAlign.Center);
              }
                .id('reader-control-settings-more')
                .height(readerScaledBarHeight(44, 16, this.systemFontScale, 5)).padding({ left: 10, right: 8 }).borderRadius(14)
                .backgroundColor(readerAppColor('TOK_READ_ACTIVE_SOFT', this.appThemeScheme))
                .enabled(this.actionable())
                .accessibilityText('更多阅读设置')
                .onClick((): void => { if (this.actionable()) this.onOpenMore(); });
            }
          }.width('100%').alignItems(VerticalAlign.Center);
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(TRANSITIONS, (style: ReaderPageTurnStyle): void => {
              ReaderSettingsChoiceButton({
                scheme: this.appThemeScheme,
                label: readerControlPageTurnOptionLabel(style),
                selected: readerPageTurnStyle(this.snapshot) === style,
                available: isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
                actionEnabled: this.actionable(),
                buttonId: 'reader-control-settings-pageTurn-' + style,
                onChoose: (): void => this.onPageTurnStyleChange(style),
              })
            }, (style: ReaderPageTurnStyle): string => style)
          }
        }
          .width('100%').padding(12).borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })

        Column({ space: 8 }) {
          this.Label('屏幕方向')
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(DIRECTIONS, (direction: ReaderScreenDirection): void => {
              ReaderSettingsChoiceButton({
                scheme: this.appThemeScheme,
                label: directionLabel(direction),
                selected: this.snapshot.screenDirection === direction,
                available: isReaderScreenDirectionAvailable(direction),
                actionEnabled: this.actionable(),
                onChoose: (): void => this.onScreenDirectionChange(direction),
              })
            }, (direction: ReaderScreenDirection): string => direction)
          }
          this.Label('息屏时间')
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(TIMEOUTS, (timeout: ReaderScreenTimeout): void => {
              ReaderSettingsChoiceButton({
                scheme: this.appThemeScheme,
                label: timeoutLabel(timeout),
                selected: this.snapshot.screenTimeout === timeout,
                available: isReaderScreenTimeoutAvailable(timeout),
                actionEnabled: this.actionable(),
                onChoose: (): void => this.onScreenTimeoutChange(timeout),
              })
            }, (timeout: ReaderScreenTimeout): string => timeout)
          }
          if (this.widePageLayoutAvailable) {
            this.Label('宽屏布局')
            Row({ space: 8 }) {
              ReaderSettingsChoiceButton({
                scheme: this.appThemeScheme, label: '双页', selected: this.widePageLayout === 'spread',
                available: true, actionEnabled: this.actionable(),
                onChoose: (): void => this.onWidePageLayoutChange('spread'),
              })
              ReaderSettingsChoiceButton({
                scheme: this.appThemeScheme, label: '单页', selected: this.widePageLayout === 'single',
                available: true, actionEnabled: this.actionable(),
                onChoose: (): void => this.onWidePageLayoutChange('single'),
              })
            }.width('100%')
          }
        }
          .width('100%').padding(12).borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })

        Column({ space: 2 }) {
          ForEach(SWITCHES, (option: SettingsSwitch): void => {
            this.Switch(option)
          }, (option: SettingsSwitch): string => option.key)
        }
          .width('100%').padding(12).borderRadius(14)
          .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
      }.width('100%').padding({ left: 8, right: 8, top: 4, bottom: 12 })
    }.id(this.moreSheetMode ? 'reader-control-module-settings-details' : 'reader-control-module-settings')
      .width('100%')
      .height(this.moreSheetMode ? undefined : this.availableHeight)
      .constraintSize(this.moreSheetMode ? { maxHeight: Math.max(240, this.availableHeight) } : undefined)
      .scrollBar(BarState.Auto)
  }
}
