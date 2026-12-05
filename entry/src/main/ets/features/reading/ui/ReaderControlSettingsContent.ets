import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  createDefaultReaderSettingsSnapshot, isReaderPageTurnStyleAvailable, isReaderScreenDirectionAvailable,
  isReaderScreenTimeoutAvailable, isReaderSettingsToggleAvailable, readerPageTurnStyle,
  type ReaderPageTurnStyle, type ReaderScreenDirection, type ReaderScreenTimeout, type ReaderSettingsSnapshot,
  type ReaderSettingsToggleKey, type ReaderWidePageLayout,
} from '../../../common/reading/ReaderSettingsState';
import { readerControlSettingsMinimumFacts, readerControlSettingsOptionLabel,
  type ReaderControlModuleFacts } from './ReaderControlMinimumMeasurement';

const DIRECTIONS: ReaderScreenDirection[] = ['system', 'portrait', 'landscape'];
const TRANSITIONS: ReaderPageTurnStyle[] = ['cover', 'slide', 'simulation', 'scroll', 'none'];
const TIMEOUTS: ReaderScreenTimeout[] = ['system', 'oneMinute', 'fiveMinutes', 'tenMinutes', 'alwaysOn'];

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
export struct ReaderControlSettingsContent {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop availableHeight: number = 190;
  @Prop interactionEnabled: boolean = true;
  @Prop @Watch('bindMinimum') minimumIdentity: string = '';
  @Prop snapshot: ReaderSettingsSnapshot = createDefaultReaderSettingsSnapshot();
  @Prop widePageLayoutAvailable: boolean = false;
  @Prop widePageLayout: ReaderWidePageLayout = 'spread';
  @Prop pageTurnSimulationAvailable: boolean = true;
  @Prop justifyText: boolean = true;
  inputCurrent?: () => boolean;
  onMinimumFactsChanged: (identity: string, facts: ReaderControlModuleFacts) => void =
    (_identity: string, _facts: ReaderControlModuleFacts): void => {};
  onScreenDirectionChange: (direction: ReaderScreenDirection) => void = (_direction: ReaderScreenDirection): void => {};
  onPageTurnStyleChange: (style: ReaderPageTurnStyle) => void = (_style: ReaderPageTurnStyle): void => {};
  onScreenTimeoutChange: (timeout: ReaderScreenTimeout) => void = (_timeout: ReaderScreenTimeout): void => {};
  onToggleChange: (key: ReaderSettingsToggleKey, value: boolean) => void =
    (_key: ReaderSettingsToggleKey, _value: boolean): void => {};
  onWidePageLayoutChange: (value: ReaderWidePageLayout) => void = (_value: ReaderWidePageLayout): void => {};
  onJustifyTextChange: (value: boolean) => void = (_value: boolean): void => {};
  aboutToAppear(): void { this.bindMinimum(); }

  private bindMinimum(): void {
    if (this.minimumIdentity.length > 0) {
      this.onMinimumFactsChanged(this.minimumIdentity, { module: 'settings', settings: readerControlSettingsMinimumFacts() });
    }
  }

  private actionable(): boolean { return this.interactionEnabled && (this.inputCurrent?.() ?? true); }

  @Builder
  private Choice(label: string, selected: boolean, available: boolean, action: () => void, id: string = '') {
    Button(label)
      .id(id)
      .fontSize(13).fontColor(readerAppColor(selected ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appThemeScheme))
      .fontWeight(selected ? FontWeight.Bold : FontWeight.Medium)
      .textAlign(TextAlign.Center).padding({ left: 8, right: 8 }).constraintSize({ minHeight: 36 })
      .borderRadius(8).backgroundColor(selected ? readerAppColor('TOK_READ_ELEVATED', this.appThemeScheme) : Color.Transparent)
      .focusable(true).accessibilitySelected(selected).enabled(this.actionable() && available)
      .opacity(available ? 1 : .45)
      .onClick((): void => { if (this.actionable() && available) action(); })
  }

  @Builder
  private Label(label: string) {
    Text(label).fontSize(14).fontWeight(FontWeight.Medium)
      .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme)).width('100%')
  }

  @Builder
  private Switch(option: SettingsSwitch) {
    Row({ space: 8 }) {
      Text(option.label).fontSize(14).layoutWeight(1)
      ReaderToggle({
        value: option.key === 'justifyText' ? this.justifyText : this.snapshot[option.key],
        accessibilityLabel: option.label,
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
        this.Label('屏幕方向')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(DIRECTIONS, (direction: ReaderScreenDirection): void => {
            this.Choice(readerControlSettingsOptionLabel('direction', direction), this.snapshot.screenDirection === direction,
              isReaderScreenDirectionAvailable(direction), (): void => this.onScreenDirectionChange(direction))
          }, (direction: ReaderScreenDirection): string => direction)
        }
        this.Label('翻页方式')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(TRANSITIONS, (style: ReaderPageTurnStyle): void => {
            this.Choice(readerControlSettingsOptionLabel('pageTurn', style), readerPageTurnStyle(this.snapshot) === style,
              isReaderPageTurnStyleAvailable(style) && (style !== 'simulation' || this.pageTurnSimulationAvailable),
              (): void => this.onPageTurnStyleChange(style), 'reader-control-settings-pageTurn-' + style)
          }, (style: ReaderPageTurnStyle): string => style)
        }
        this.Label('息屏时间')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(TIMEOUTS, (timeout: ReaderScreenTimeout): void => {
            this.Choice(readerControlSettingsOptionLabel('timeout', timeout), this.snapshot.screenTimeout === timeout,
              isReaderScreenTimeoutAvailable(timeout), (): void => this.onScreenTimeoutChange(timeout))
          }, (timeout: ReaderScreenTimeout): string => timeout)
        }
        if (this.widePageLayoutAvailable) {
          this.Label('宽屏布局')
          Row({ space: 8 }) {
            this.Choice('双页', this.widePageLayout === 'spread', true, (): void => this.onWidePageLayoutChange('spread'))
            this.Choice('单页', this.widePageLayout === 'single', true, (): void => this.onWidePageLayoutChange('single'))
          }.width('100%')
        }
        ForEach(SWITCHES, (option: SettingsSwitch): void => {
          this.Switch(option)
        }, (option: SettingsSwitch): string => option.key)
      }.width('100%').padding({ left: 12, right: 12, top: 4, bottom: 12 })
    }.id('reader-control-module-settings').width('100%').height(this.availableHeight).scrollBar(BarState.Auto)
  }
}
