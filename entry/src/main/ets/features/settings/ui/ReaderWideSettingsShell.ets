import { publishReaderMainViewport } from '../../../app/navigation/MainNavigationSpec';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerInteractiveSafeBottom, readerInteractiveSafeLeft, readerInteractiveSafeRight, readerWideSettingsFoldSplitLayout,
  type ReaderWideSettingsSplitLayout } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { READER_LAYOUT_DEBUG_BUILD, READER_LAYOUT_ROTATION_ENVELOPE } from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import { settingsNavigationGroups, type SettingsNavigationGroup, type SettingsNavigationItem, type SettingsPane } from '../presentation/SettingsNavigationItems';

@Component
export struct ReaderWideSettingsShell {
  @StorageProp('readerAppScheme') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') private revision: number = 0;
  @Prop pane: SettingsPane = 'general';
  @Prop collapsed: boolean = false;
  @Prop interactive: boolean = false;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Provide('readerWideSettingsPaneWidth') paneWidth: number = 0;
  onToggle: () => void = (): void => {};
  onPane: (pane: SettingsPane) => void = (_pane: SettingsPane): void => {};
  onPaneWidthChange: (width: number) => void = (_width: number): void => {};
  @BuilderParam content: (width: number) => void;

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
                Text('设置').fontSize(20).fontWeight(FontWeight.Medium).fontColor(readerAppColor('TOK_INK', this.scheme)).layoutWeight(1);
              }
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Image(this.scheme === 'night' ? $r('app.media.reader_chevron_right_theme_night') : $r('app.media.reader_chevron_right'))
                  .width(14).height(14).rotate({ angle: this.collapsed ? 0 : 180 }).accessibilityLevel('no')
                  .customProperty(READER_LAYOUT_ROTATION_ENVELOPE,
                    typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD ? true : undefined);
              }.width(44).height(44).padding(0).backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme))
                .accessibilityText(this.collapsed ? '展开设置栏' : '收起设置栏')
                .onClick((): void => { if (this.interactive) this.onToggle(); });
            }.padding({ left: 8, right: 8 }).width('100%');
            ForEach(settingsNavigationGroups(), (group: SettingsNavigationGroup): void => {
              if (!this.collapsed) {
                Text(group.label).fontSize(12).fontColor(readerAppColor('TOK_MUTED', this.scheme))
                  .width('100%').padding({ left: 12, top: 12, bottom: 4 });
              }
              ForEach(group.items, (item: SettingsNavigationItem): void => { this.railRow(item); }, (item: SettingsNavigationItem): string => item.id);
            }, (group: SettingsNavigationGroup): string => group.id);
          }.width('100%');
        }.width(this.split(this.revision).railWidth).constraintSize({ maxHeight: '100%' }).borderRadius(14)
          .backgroundColor(readerAppColor('TOK_CARD_BG', this.scheme)).clip(true);
        Stack({ alignContent: Alignment.TopStart }) {
          if (this.paneWidth > 0) {
            this.content(this.paneWidth);
          }
        }
          .layoutWeight(1).height('100%').borderRadius(20).clip(true)
          .backgroundColor(readerAppColor('TOK_PAPER', this.scheme))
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
  @Builder private railRow(item: SettingsNavigationItem) {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Row({ space: 8 }) {
        Image($r(`app.media.${item.icon}${this.scheme === 'night' ? '_theme_night' : ''}`)).width(16).height(16).accessibilityLevel('no');
        if (!this.collapsed) {
          Text(item.label).fontSize(14).fontColor(readerAppColor(this.pane === item.id ? 'TOK_GREEN' : 'TOK_INK', this.scheme))
            .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        }
      }.width('100%').justifyContent(this.collapsed ? FlexAlign.Center : FlexAlign.Start).padding({ left: 12, right: 12 });
    }.width('100%').height(52).padding(0).id(item.actionId ?? '').accessibilityText(item.label).accessibilitySelected(this.pane === item.id)
      .attributeModifier(new ReaderPressFeedback(readerAppColor(this.pane === item.id ? 'TOK_PRIMARY_SOFT' : 'app.surface.transparent', this.scheme),
        this.scheme, 0, 0, this.interactive))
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
