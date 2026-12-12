import { publishReaderMainViewport } from '../../../app/navigation/MainNavigationSpec';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { readerLineHeightFp, TYPE_APP_SECTION_LABEL, TYPE_PAGE_TITLE } from '../../../ui/foundation/ReaderTypography';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeBottom, readerInteractiveSafeLeft, readerInteractiveSafeRight, readerWideSettingsFoldSplitLayout,
  type ReaderWideSettingsSplitLayout } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderDelayedRowPress, readerAnimatePress, readerPressOpacity, readerPressScale } from '../../../ui/foundation/ReaderPressMotion';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_ROTATION_ENVELOPE } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { settingsNavigationGroups, type SettingsNavigationGroup, type SettingsNavigationItem, type SettingsPane } from '../presentation/SettingsNavigationItems';

@Component
export struct ReaderWideSettingsShell {
  @StorageProp('readerSystemFontScale') private systemFontScale: number = 1;
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private revision: number = 0;
  @Prop pane: SettingsPane = 'general';
  @Prop collapsed: boolean = false;
  @Prop @Watch('clearPress') interactive: boolean = false;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @State private pressed: string = '';
  private readonly rowPress = new ReaderDelayedRowPress((key: string): void => {
    readerAnimatePress(this.getUIContext(), this.reduceMotion, (): void => { this.pressed = key; });
  });
  @Prop sharedBottomNavigationHeight: number = -1;
  @Provide('readerWideSettingsPaneWidth') paneWidth: number = 0;
  onToggle: () => void = (): void => {};
  onPane: (pane: SettingsPane) => void = (_pane: SettingsPane): void => {};
  onPaneWidthChange: (width: number) => void = (_width: number): void => {};
  @BuilderParam content: (width: number) => void;

  aboutToDisappear(): void { this.clearPress(); }
  private clearPress(): void { this.rowPress.cancel(); }

  aboutToAppear(): void {
    const metrics = readerWindowMetrics();
    const split = this.split(this.revision);
    const estimated = Math.max(0, metrics.windowRect.width - this.left(this.revision) - this.right(this.revision) -
      split.railWidth - split.gap);
    if (estimated > 0) this.paneWidth = estimated;
  }

  build() {
    Column() {
      Row({ space: this.split(this.revision).gap }) {
        Scroll() {
          Column() {
            Row() {
              if (!this.collapsed) {
                Text('设置')
                  .fontFamily(TYPE_PAGE_TITLE.fontFamily).fontWeight(TYPE_PAGE_TITLE.fontWeight)
                  .fontSize(TYPE_PAGE_TITLE.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_PAGE_TITLE.lineHeightFp, TYPE_PAGE_TITLE.fontSizeFp))
                  .fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1)
                  .maxLines(this.systemFontScale >= 1.6 ? undefined : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
              }
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                ReaderSymbolIcon({
                  symbol: readerUiSymbol('chevronRight'),
                  iconSize: 14,
                  iconColor: readerAppColor('TOK_PRIMARY_DARK', this.scheme),
                }).rotate({ angle: this.collapsed ? 0 : 180 })
                  .animation(this.reduceMotion ? null : readerMotionAnimateParam('app.navigation.tab', false));
              }.width(32).height(32).padding(0)
                .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_PRIMARY_BORDER', this.scheme) })
                .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme), this.scheme,
                  9, 9, this.interactive, this.pressed === 'fold', false))
                .scale(readerPressScale(this.pressed === 'fold', this.reduceMotion))
                .opacity(readerPressOpacity(this.pressed === 'fold', this.reduceMotion))
                .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, 'fold', this.interactive); })
                .customProperty(READER_LAYOUT_ROTATION_ENVELOPE,
                  typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? true : undefined)
                .responseRegion(readerUnionTouchRegion(32, 32))
                .accessibilityText(this.collapsed ? '展开设置栏' : '收起设置栏')
                .onClick((): void => { if (this.interactive) this.onToggle(); });
            }.padding({ left: 12, right: 10, top: 10, bottom: 8 }).width('100%')
              .justifyContent(this.collapsed ? FlexAlign.Center : FlexAlign.SpaceBetween);
            ForEach(settingsNavigationGroups(), (group: SettingsNavigationGroup, groupIdx: number): void => {
              if (this.collapsed && groupIdx > 0) {
                Row().width(28).height(TOK_BORDER_W).backgroundColor(readerAppColor('TOK_LINE', this.scheme))
                  .margin({ top: 6, bottom: 6 });
              } else if (!this.collapsed) {
                Text(group.label)
                  .fontFamily(TYPE_APP_SECTION_LABEL.fontFamily).fontWeight(TYPE_APP_SECTION_LABEL.fontWeight)
                  .fontSize(TYPE_APP_SECTION_LABEL.fontSizeFp)
                  .lineHeight(readerLineHeightFp(TYPE_APP_SECTION_LABEL.lineHeightFp, TYPE_APP_SECTION_LABEL.fontSizeFp))
                  .fontColor(readerAppColor('TOK_MUTED', this.scheme))
                  .width('100%').padding({ left: 12, top: 10, bottom: 4 });
              }
              ForEach(group.items, (item: SettingsNavigationItem, itemIdx: number): void => {
                this.railRow(item, itemIdx > 0);
              }, (item: SettingsNavigationItem): string => item.id);
            }, (group: SettingsNavigationGroup): string => group.id);
          }.width('100%');
        }.width(this.split(this.revision).railWidth)
          .animation(this.reduceMotion ? null : readerMotionAnimateParam('app.navigation.tab', false))
          .onScrollStart((): void => this.clearPress())
          .constraintSize({ maxHeight: '100%' }).borderRadius(14)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.scheme) })
          .shadow(readerSurfaceElevation('card', this.scheme)).clip(true);
        Stack({ alignContent: Alignment.TopStart }) {
          if (this.paneWidth > 0) {
            this.content(this.paneWidth);
          }
        }
          .layoutWeight(1).height('100%').borderRadius(20).clip(true)
          .backgroundColor(readerAppColor('TOK_PAPER', this.scheme))
          .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
          .shadow(readerSurfaceElevation('card', this.scheme))
          .onAreaChange((_old: Area, next: Area): void => {
            const width = readerPageAreaLength(next.width);
            if (Number.isFinite(width) && width > 0 && Math.abs(width - this.paneWidth) > 0.1) {
              this.paneWidth = width;
              this.onPaneWidthChange(width);
            }
          });
      }.width('100%').layoutWeight(1).alignItems(VerticalAlign.Top)
        .padding({ left: this.left(this.revision), right: this.right(this.revision), top: 12, bottom: this.bottom(this.revision) });
      if (this.sharedBottomNavigationHeight >= 0) {
        Row().height(this.sharedBottomNavigationHeight).accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
      }
    }.width('100%').height('100%').backgroundColor(readerAppColor('TOK_PAPER', this.scheme))
      .onAreaChange((_old: Area, next: Area): void => publishReaderMainViewport(readerPageAreaLength(next.width), readerPageAreaLength(next.height)));
  }
  @Builder private railRow(item: SettingsNavigationItem, divider: boolean) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 0 }) {
        Row().width(3).height(this.pane === item.id || this.reduceMotion ? 26 : 0)
          .opacity(this.pane === item.id || !this.reduceMotion ? 1 : 0)
          .animation(readerMotionAnimateParam('app.navigation.pill', this.reduceMotion))
          .borderRadius(1.5)
          .backgroundColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme))
          .accessibilityLevel('no');
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            ReaderSymbolIcon({
              symbol: readerUiSymbol(item.symbol),
              iconSize: 15,
              iconColor: readerAppColor(this.pane === item.id ? 'TOK_ON_PRIMARY' : 'TOK_PRIMARY_DARK', this.scheme),
            });
          }
            .width(28).height(28).borderRadius(14).flexShrink(0)
            .backgroundColor(readerAppColor(this.pane === item.id ? 'TOK_PRIMARY_DARK' : 'TOK_PRIMARY_SOFT', this.scheme))
            .accessibilityLevel('no');
          if (!this.collapsed) {
            Text(item.label).layoutWeight(1).fontSize(14).lineHeight('19fp')
              .fontWeight(this.pane === item.id ? FontWeight.Medium : FontWeight.Normal)
              .fontColor(readerAppColor(this.pane === item.id ? 'TOK_GREEN' : 'TOK_INK', this.scheme))
              .maxLines(this.systemFontScale >= 1.6 ? undefined : 1).textOverflow({ overflow: TextOverflow.Ellipsis });
          }
        }.layoutWeight(1).justifyContent(this.collapsed ? FlexAlign.Center : FlexAlign.Start)
          .padding({ left: this.collapsed ? 8 : 9, right: 12 });
      }.width('100%').alignItems(VerticalAlign.Center);
    }.width('100%').constraintSize({ minHeight: 52 }).padding({ top: 6, bottom: 6 })
      .id(item.actionId ?? '').accessibilityText(item.label).accessibilitySelected(this.pane === item.id)
      .border(divider ? { width: { top: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.scheme) } : undefined)
      .attributeModifier(new ReaderPressFeedback(readerAppColor(this.pane === item.id ? 'TOK_PRIMARY_SOFT' : 'app.surface.transparent', this.scheme),
        this.scheme, 0, 0, this.interactive, this.pressed === item.id, false))
      .scale(readerPressScale(this.pressed === item.id, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressed === item.id, this.reduceMotion))
      .onTouch((event: TouchEvent): void => { this.rowPress.observe(event, item.id, this.interactive); })
      .onClick((): void => { if (this.interactive) this.onPane(item.id); });
  }
  private left(_revision: number): number { return Math.max(14, readerInteractiveSafeLeft(readerWindowMetrics())); }
  private right(_revision: number): number { return Math.max(14, readerInteractiveSafeRight(readerWindowMetrics())); }
  private bottom(_revision: number): number {
    return this.sharedBottomNavigationHeight >= 0 ? 12 : Math.max(12, readerInteractiveSafeBottom(readerWindowMetrics()));
  }
  private split(revision: number): ReaderWideSettingsSplitLayout {
    return readerWideSettingsFoldSplitLayout(readerWindowMetrics(), this.collapsed, this.left(revision), 10);
  }
}
