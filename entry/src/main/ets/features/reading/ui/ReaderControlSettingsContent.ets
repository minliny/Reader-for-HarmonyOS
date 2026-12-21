import { LengthMetrics } from '@kit.ArkUI';
import { ReaderPanelChoiceButton, ReaderPanelMoreButton, readerControlPageTurnOptionLabel } from './ReaderControlAppearanceContent';
import {
  readerControlSettingsPageTurnStacked,
  readerControlSettingsTimeoutStacked,
  resolveReaderPanelControlMetrics,
} from './ReaderControlLayout';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD } from '../../../ui/foundation/ReaderFontFamilies';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import {
  createDefaultReaderSettingsSnapshot, isReaderPageTurnStyleAvailable, isReaderScreenDirectionAvailable,
  isReaderScreenTimeoutAvailable, isReaderSettingsToggleAvailable, readerPageTurnStyle,
  type ReaderPageTurnStyle, type ReaderScreenDirection, type ReaderScreenTimeout, type ReaderSettingsSnapshot,
  type ReaderSettingsToggleKey, type ReaderWidePageLayout,
} from '../../../common/reading/ReaderSettingsState';

const DIRECTIONS: ReaderScreenDirection[] = ['system', 'portrait', 'landscape'];
const TRANSITIONS: ReaderPageTurnStyle[] = ['cover', 'slide', 'simulation', 'scroll', 'none'];
const TRANSITIONS_ROW_1: ReaderPageTurnStyle[] = ['cover', 'slide', 'simulation'];
const TRANSITIONS_ROW_2: ReaderPageTurnStyle[] = ['scroll', 'none'];
const TIMEOUTS: ReaderScreenTimeout[] = ['system', 'oneMinute', 'fiveMinutes', 'tenMinutes', 'alwaysOn'];
const TIMEOUTS_ROW_1: ReaderScreenTimeout[] = ['system', 'oneMinute', 'fiveMinutes'];
const TIMEOUTS_ROW_2: ReaderScreenTimeout[] = ['tenMinutes', 'alwaysOn'];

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

function settingsSummaryText(snapshot: ReaderSettingsSnapshot, justifyText: boolean): string {
  return `${directionLabel(snapshot.screenDirection)} · ${timeoutLabel(snapshot.screenTimeout)} · ${justifyText ? '两端对齐' : '左对齐'}`;
}

interface SettingsSwitch {
  key: ReaderSettingsToggleKey;
  label: string;
}

const QUICK_SWITCHES: SettingsSwitch[] = [
  { key: 'hideNavigationBar', label: '隐藏底部导航栏' },
  { key: 'volumeKeysTurnPage', label: '音量键翻页' },
];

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
export struct ReaderControlSettingsContent {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop moreSheetMode: boolean = false;
  @Prop availableWidth: number = 360;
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

  private scopedId(baseId: string): string {
    return this.moreSheetMode ? `${baseId}-more` : baseId;
  }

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
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
        .opacity(option.key === 'justifyText' || isReaderSettingsToggleAvailable(option.key) ? 1 : 0.45)
        .layoutWeight(1)
      ReaderToggle({
        value: option.key === 'justifyText' ? this.justifyText : this.snapshot[option.key],
        accessibilityLabel: option.label,
        inputIdentity: this.scopedId(`reader-control-settings:${option.key}`),
        actionEnabled: this.actionable() && (option.key === 'justifyText' || isReaderSettingsToggleAvailable(option.key)),
        onToggle: (value: boolean): void => {
          if (!this.actionable()) return;
          if (option.key === 'justifyText') this.onJustifyTextChange(value);
          else if (isReaderSettingsToggleAvailable(option.key)) this.onToggleChange(option.key, value);
        },
      }).accessibilityDescription(
        option.key === 'justifyText' || isReaderSettingsToggleAvailable(option.key) ? '' : '当前不可用',
      )
    }.width('100%')
      .padding({ top: 4, bottom: 4 })
      .constraintSize({ minHeight: resolveReaderPanelControlMetrics(this.systemFontScale).switchRowMinHeight })
  }

  @Builder
  private PageTurnOption(style: ReaderPageTurnStyle) {
    ReaderPanelChoiceButton({
      scheme: this.appThemeScheme,
      label: readerControlPageTurnOptionLabel(style),
      selected: readerPageTurnStyle(this.snapshot) === style,
      available: isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
      disabledReason: '当前不可用',
      actionEnabled: this.actionable(),
      equalWidth: true,
      buttonId: this.scopedId('reader-control-settings-pageTurn-' + style),
      inputCurrent: (): boolean => this.actionable(),
      onChoose: (): void => this.onPageTurnStyleChange(style),
    })
  }

  @Builder
  private PageTurnFlex() {
    if (readerControlSettingsPageTurnStacked(this.availableWidth, this.systemFontScale)) {
      Column({ space: 6 }) {
        Row({ space: 6 }) {
          ForEach(TRANSITIONS_ROW_1, (style: ReaderPageTurnStyle): void => {
            this.PageTurnOption(style);
          }, (style: ReaderPageTurnStyle): string => style)
        }.width('100%')
        Row({ space: 6 }) {
          ForEach(TRANSITIONS_ROW_2, (style: ReaderPageTurnStyle): void => {
            this.PageTurnOption(style);
          }, (style: ReaderPageTurnStyle): string => style)
          Blank().layoutWeight(1)
        }.width('100%')
      }.width('100%')
    } else {
      Row({ space: 6 }) {
        ForEach(TRANSITIONS, (style: ReaderPageTurnStyle): void => {
          this.PageTurnOption(style);
        }, (style: ReaderPageTurnStyle): string => style)
      }.width('100%')
    }
  }

  @Builder
  private TimeoutOption(timeout: ReaderScreenTimeout) {
    ReaderPanelChoiceButton({
      scheme: this.appThemeScheme,
      label: timeoutLabel(timeout),
      buttonId: 'reader-control-settings-timeout-' + timeout,
      selected: this.snapshot.screenTimeout === timeout,
      available: isReaderScreenTimeoutAvailable(timeout),
      disabledReason: '当前不可用',
      actionEnabled: this.actionable(),
      equalWidth: true,
      inputCurrent: (): boolean => this.actionable(),
      onChoose: (): void => this.onScreenTimeoutChange(timeout),
    })
  }

  @Builder
  private QuickContent() {
    Column() {
      Column({ space: 2 }) {
        this.Label('翻页方式')
        this.PageTurnFlex()

        Column() {
          ForEach(QUICK_SWITCHES, (option: SettingsSwitch, index: number): void => {
            if (index > 0) {
              Divider().color(readerAppColor('TOK_LINE', this.appThemeScheme)).strokeWidth(TOK_BORDER_W)
            }
            this.Switch(option)
          }, (option: SettingsSwitch): string => option.key)
        }.width('100%')

        Flex({
          wrap: FlexWrap.Wrap,
          justifyContent: FlexAlign.SpaceBetween,
          alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) },
        }) {
          Text(settingsSummaryText(this.snapshot, this.justifyText))
            .fontSize(12).lineHeight('16fp')
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
            .maxLines(this.systemFontScale >= 1.3 ? 2 : 1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .flexShrink(1)
          ReaderPanelMoreButton({
            buttonId: 'reader-control-settings-more', text: '更多设置', label: '更多阅读设置',
            actionEnabled: this.actionable(), onOpen: (): void => { if (this.actionable()) this.onOpenMore(); },
          })
        }.width('100%')
      }
        .width('100%').padding({ left: 12, right: 12, top: 4, bottom: 4 })
    }.width('100%').padding(0)
  }

  @Builder
  private MoreContent() {
    Column({ space: 8 }) {
      Column({ space: 8 }) {
        this.Label('翻页方式')
        this.PageTurnFlex()
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))

      Column({ space: 8 }) {
        this.Label('屏幕方向')
        Row({ space: 6 }) {
          ForEach(DIRECTIONS, (direction: ReaderScreenDirection): void => {
            ReaderPanelChoiceButton({
              scheme: this.appThemeScheme,
              label: directionLabel(direction),
              buttonId: 'reader-control-settings-direction-' + direction,
              selected: this.snapshot.screenDirection === direction,
              available: isReaderScreenDirectionAvailable(direction),
              disabledReason: '当前不可用',
              actionEnabled: this.actionable(),
              equalWidth: true,
              inputCurrent: (): boolean => this.actionable(),
              onChoose: (): void => this.onScreenDirectionChange(direction),
            })
          }, (direction: ReaderScreenDirection): string => direction)
        }.width('100%')
        this.Label('息屏时间')
        if (readerControlSettingsTimeoutStacked(this.availableWidth, this.systemFontScale)) {
          Column({ space: 6 }) {
            Row({ space: 6 }) {
              ForEach(TIMEOUTS_ROW_1, (timeout: ReaderScreenTimeout): void => {
                this.TimeoutOption(timeout);
              }, (timeout: ReaderScreenTimeout): string => timeout)
            }.width('100%')
            Row({ space: 6 }) {
              ForEach(TIMEOUTS_ROW_2, (timeout: ReaderScreenTimeout): void => {
                this.TimeoutOption(timeout);
              }, (timeout: ReaderScreenTimeout): string => timeout)
              Blank().layoutWeight(1)
            }.width('100%')
          }.width('100%')
        } else {
          Row({ space: 6 }) {
            ForEach(TIMEOUTS, (timeout: ReaderScreenTimeout): void => {
              this.TimeoutOption(timeout);
            }, (timeout: ReaderScreenTimeout): string => timeout)
          }.width('100%')
        }
        if (this.widePageLayoutAvailable) {
          this.Label('宽屏布局')
          Row({ space: 6 }) {
            ReaderPanelChoiceButton({
              scheme: this.appThemeScheme, label: '双页', selected: this.widePageLayout === 'spread',
              buttonId: 'reader-control-settings-wide-spread',
              available: true, actionEnabled: this.actionable(),
              equalWidth: true,
              inputCurrent: (): boolean => this.actionable(),
              onChoose: (): void => this.onWidePageLayoutChange('spread'),
            })
            ReaderPanelChoiceButton({
              scheme: this.appThemeScheme, label: '单页', selected: this.widePageLayout === 'single',
              buttonId: 'reader-control-settings-wide-single',
              available: true, actionEnabled: this.actionable(),
              equalWidth: true,
              inputCurrent: (): boolean => this.actionable(),
              onChoose: (): void => this.onWidePageLayoutChange('single'),
            })
          }.width('100%')
        }
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))

      Column({ space: 2 }) {
        ForEach(SWITCHES, (option: SettingsSwitch, index: number): void => {
          if (index > 0) {
            Divider().color(readerAppColor('TOK_LINE', this.appThemeScheme)).strokeWidth(TOK_BORDER_W)
          }
          this.Switch(option)
        }, (option: SettingsSwitch): string => option.key)
      }
        .width('100%').padding(12)
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
        .borderRadius(14)
        .backgroundColor(readerAppColor('TOK_READ_STRIP', this.appThemeScheme))
    }.width('100%').padding({ top: 0, bottom: 12 })
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Scroll() {
        if (this.moreSheetMode) {
          this.MoreContent()
        } else {
          this.QuickContent()
        }
      }.id(this.moreSheetMode ? 'reader-control-module-settings-details' : 'reader-control-module-settings')
        .width('100%')
        .height('100%')
        .align(Alignment.TopStart)
        .scrollBar(BarState.Auto)
        .edgeEffect(this.moreSheetMode ? EdgeEffect.Spring : EdgeEffect.None)
        .borderRadius(this.moreSheetMode ? 0 : Math.max(0, 14 - TOK_BORDER_W))
        .clip(!this.moreSheetMode)
    }.width('100%')
      .height(this.moreSheetMode ? '100%' : this.availableHeight)
      .padding(this.moreSheetMode ? 0 : TOK_BORDER_W)
      .backgroundColor(this.moreSheetMode ? Color.Transparent : readerAppColor('TOK_READ_STRIP', this.appThemeScheme))
      .border({ width: this.moreSheetMode ? 0 : TOK_BORDER_W, color: readerAppColor('TOK_READ_STRIP_LINE', this.appThemeScheme) })
      .borderRadius(this.moreSheetMode ? 0 : 14)
      .clip(!this.moreSheetMode)
  }
}
