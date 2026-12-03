import { ReaderActionAccessibility, readerActionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { READER_FONT_NOTO_SANS_SC_UI_BOLD, READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { MangaDirectoryPressFeedback } from '../../../ui/foundation/MangaDirectoryPressFeedback';
import { readerMotionAnimateParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressOpacity, readerPressScale, readerPressSurface } from '../../../ui/foundation/ReaderPressMotion';

export interface ReaderMangaRowVisualProps {
  readonly inkColor: string;
  readonly mutedColor: string;
  readonly accentColor: string;
  readonly lineColor: string;
  readonly activeColor: string;
  readonly softColor: string;
  readonly pressScheme: string;
  readonly nightTheme: boolean;
  readonly fontScale: number;
  readonly bodyFontWeight: number;
  readonly currentFontWeight: number;
  readonly groupFontWeight: number;
  readonly namedFontSize: number;
  readonly namedLineHeight: number;
  readonly metaFontSize: number;
  readonly metaLineHeight: number;
  readonly groupFontSize: number;
  readonly groupLineHeight: number;
  readonly stateFontSize: number;
  readonly stateLineHeight: number;
  readonly namedPaddingX: number;
  readonly namedPaddingY: number;
  readonly groupPaddingX: number;
  readonly groupPaddingY: number;
  readonly groupMinHeight: number;
  readonly namedMinHeight: number;
  readonly groupGap: number;
  readonly namedGap: number;
  readonly contentGap: number;
  readonly groupCountGap: number;
  readonly groupIconSize: number;
  readonly gridBorder: number;
  readonly gridRadius: number;
  readonly gridGap: number;
  readonly gridPaddingX: number;
  readonly gridMarkSize: number;
  readonly gridMarkInset: number;
  readonly contextPaddingTop: number;
  readonly contextPaddingBottom: number;
  readonly downloadGridWidth: number;
  readonly disabledOpacity: number;
}

@Component
export struct ReaderDirectoryMangaNumberCell {
  @Prop numberText: string = '…';
  @Prop partText: string = '';
  @Prop isParts: boolean = false;
  @Prop showQuickContext: boolean = false;
  @Prop quickContextText: string = '';
  @Prop statusText: string = '';
  @Prop statusAccessibility: string = '';
  @Prop isCurrent: boolean = false;
  @Prop cellWidth: number = 100;
  @Prop cellHeight: number = 46;
  @Prop leftPadding: number = 0;
  @Prop topMargin: number = 0;
  @Prop bottomMargin: number = 0;
  @Prop firstGridRun: boolean = false;
  @Prop admitted: boolean = true;
  @Prop pressed: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop interactionEnabled: boolean = true;
  @Prop showDownload: boolean = false;
  @Prop downloadCompleted: boolean = false;
  @Prop downloadEnabled: boolean = false;
  @Prop downloadLabel: string = '';
  @Prop visual: ReaderMangaRowVisualProps = {
    inkColor: '#000000', mutedColor: '#666666', accentColor: '#000000', lineColor: '#e0e0e0',
    activeColor: '#eeeeee', softColor: '#f5f5f5', pressScheme: 'day', nightTheme: false,
    fontScale: 1, bodyFontWeight: 400, currentFontWeight: 500, groupFontWeight: 600,
    namedFontSize: 14, namedLineHeight: 20, metaFontSize: 12, metaLineHeight: 16,
    groupFontSize: 14, groupLineHeight: 20, stateFontSize: 12, stateLineHeight: 16,
    namedPaddingX: 14, namedPaddingY: 10, groupPaddingX: 14, groupPaddingY: 10,
    groupMinHeight: 44, namedMinHeight: 44, groupGap: 8, namedGap: 8, contentGap: 4,
    groupCountGap: 6, groupIconSize: 16, gridBorder: 1, gridRadius: 6, gridGap: 8, gridPaddingX: 5,
    gridMarkSize: 12, gridMarkInset: 4, contextPaddingTop: 8, contextPaddingBottom: 8,
    downloadGridWidth: 28, disabledOpacity: 0.45,
  };
  onDownload: () => void = (): void => {};
  onTouchRow: (event: TouchEvent) => void = (_e: TouchEvent): void => {};
  onSelect: () => void = (): void => {};

  build() {
    Row() {
      Stack({ alignContent: Alignment.TopEnd }) {
        Row({ space: 0 }) {
          Row({ space: 0 }) {
            Text(this.numberText)
              .fontFamily(this.isCurrent ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
              .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
              .fontSize(this.visual.namedFontSize).lineHeight(`${this.visual.namedLineHeight}fp`)
              .fontWeight(this.isCurrent ? this.visual.currentFontWeight : this.visual.bodyFontWeight)
              .fontColor(this.isCurrent ? this.visual.accentColor : this.visual.inkColor)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
            if (this.showQuickContext) {
              Text(this.quickContextText).width('100%')
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                .fontSize(this.visual.metaFontSize).lineHeight(`${this.visual.metaLineHeight}fp`).fontWeight(this.visual.bodyFontWeight)
                .fontColor(this.visual.mutedColor).padding({ left: this.visual.namedPaddingX, right: this.visual.namedPaddingX,
                  top: this.visual.contextPaddingTop, bottom: this.visual.contextPaddingBottom })
                .border({ width: { bottom: 1 }, color: this.visual.lineColor })
                .hitTestBehavior(HitTestMode.None).accessibilityText(this.quickContextText);
            } else if (this.isParts) {
              Text(` · ${this.partText}`)
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                .fontSize(this.visual.namedFontSize).lineHeight(`${this.visual.namedLineHeight}fp`).fontWeight(this.visual.bodyFontWeight)
                .fontColor(this.isCurrent ? this.visual.accentColor : this.visual.mutedColor);
            }
            if (this.statusText.length > 0) {
              Text(this.statusText).flexShrink(0).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(this.visual.bodyFontWeight)
                .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                .fontSize(this.visual.metaFontSize).lineHeight(`${this.visual.metaLineHeight}fp`)
                .fontColor(this.visual.mutedColor).margin({ left: this.visual.contentGap });
            }
          }.layoutWeight(1).constraintSize({ minWidth: 0 }).height(this.cellHeight - this.visual.gridBorder * 2)
            .justifyContent(FlexAlign.Center).padding({ left: this.visual.gridPaddingX, right: this.visual.gridPaddingX });
          if (this.showDownload) {
            Stack() {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Image(this.downloadCompleted ?
                  (this.visual.nightTheme ? $r('app.media.reader_directory_marker_check_theme_night') : $r('app.media.reader_directory_marker_check')) :
                  (this.visual.nightTheme ? $r('app.media.reader_directory_marker_download_theme_night') : $r('app.media.reader_directory_marker_download')))
                  .width(12).height(12).accessibilityLevel('no');
              }.width(this.visual.downloadGridWidth).height(this.cellHeight - this.visual.gridBorder * 2)
                .padding(0).borderRadius(0).backgroundColor(Color.Transparent).enabled(this.downloadEnabled)
                .accessibilityText(this.downloadLabel)
                .responseRegion(readerActionTouchRegion(this.visual.downloadGridWidth, this.cellHeight - this.visual.gridBorder * 2))
                .attributeModifier(new ReaderActionAccessibility(this.downloadLabel, this.downloadEnabled, false))
                .onClick((): void => { this.onDownload(); });
            }.width(this.visual.downloadGridWidth).height(this.cellHeight - this.visual.gridBorder * 2)
              .focusable(false).accessibilityLevel('no').onClick((): void => {});
          }
        }.width('100%').constraintSize({ minWidth: 0 }).justifyContent(FlexAlign.Center);
        if (this.isCurrent) {
          Image(this.visual.nightTheme ? $r('app.media.manga_sheet_locate_theme_night') : $r('app.media.manga_sheet_locate'))
            .width(this.visual.gridMarkSize).height(this.visual.gridMarkSize)
            .margin({ top: this.visual.gridMarkInset, right: this.visual.gridMarkInset })
            .hitTestBehavior(HitTestMode.None).accessibilityLevel('no');
        }
      }.width(this.cellWidth).height(this.cellHeight)
        .border({ width: this.visual.gridBorder, color: this.visual.lineColor }).borderRadius(this.visual.gridRadius)
        .backgroundColor(readerPressSurface(this.isCurrent ? this.visual.activeColor : this.visual.softColor,
          this.visual.pressScheme, this.pressed, this.reduceMotion))
        .scale(readerPressScale(this.pressed, this.reduceMotion))
        .opacity(readerPressOpacity(this.pressed, this.reduceMotion, 1))
        .attributeModifier(new ReaderActionAccessibility(this.statusAccessibility, true, false, true,
          new MangaDirectoryPressFeedback(this.interactionEnabled, true, this.visual.pressScheme, 'custom', true)))
        .accessibilityText(this.statusAccessibility)
        .responseRegion(readerActionTouchRegion(this.cellWidth, this.cellHeight))
        .onTouch((event: TouchEvent): void => this.onTouchRow(event))
        .onClick((): void => this.onSelect());
    }.width('100%').justifyContent(FlexAlign.Start)
      .visibility(this.admitted ? Visibility.Visible : Visibility.Hidden)
      .padding({ left: this.leftPadding, top: this.topMargin, bottom: this.bottomMargin })
      .border({ width: { top: this.firstGridRun ? this.visual.gridBorder : 0 }, color: this.visual.lineColor });
  }
}

@Component
export struct ReaderDirectoryMangaRowView {
  @Prop isPlaceholder: boolean = false;
  @Prop nodeKind: string = 'target';
  @Prop nodeTitle: string = '';
  @Prop hasChildren: boolean = false;
  @Prop expanded: boolean = false;
  @Prop readableDescendantCount: number = -1;
  @Prop statusText: string = '';
  @Prop searchActive: boolean = false;
  @Prop contextTitle: string = '';
  @Prop showTargetChildrenFold: boolean = false;
  @Prop showGroupChevron: boolean = false;
  @Prop showDownload: boolean = false;
  @Prop downloadCompleted: boolean = false;
  @Prop downloadLabel: string = '';
  @Prop downloadVisualEnabled: boolean = false;
  @Prop downloadTouchEnabled: boolean = false;
  @Prop downloadPressed: boolean = false;
  @Prop foldPressed: boolean = false;
  @Prop rowPressed: boolean = false;
  @Prop isCurrent: boolean = false;
  @Prop admitted: boolean = true;
  @Prop firstDisplayRow: boolean = false;
  @Prop rowPaddingLeft: number = 14;
  @Prop groupSpacing: number = 0;
  @Prop accessibilitySummary: string = '';
  @Prop rowEnabled: boolean = true;
  @Prop rowPressEnabled: boolean = true;
  @Prop interactionEnabled: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop visual: ReaderMangaRowVisualProps = {
    inkColor: '#000000', mutedColor: '#666666', accentColor: '#000000', lineColor: '#e0e0e0',
    activeColor: '#eeeeee', softColor: '#f5f5f5', pressScheme: 'day', nightTheme: false,
    fontScale: 1, bodyFontWeight: 400, currentFontWeight: 500, groupFontWeight: 600,
    namedFontSize: 14, namedLineHeight: 20, metaFontSize: 12, metaLineHeight: 16,
    groupFontSize: 14, groupLineHeight: 20, stateFontSize: 12, stateLineHeight: 16,
    namedPaddingX: 14, namedPaddingY: 10, groupPaddingX: 14, groupPaddingY: 10,
    groupMinHeight: 44, namedMinHeight: 44, groupGap: 8, namedGap: 8, contentGap: 4,
    groupCountGap: 6, groupIconSize: 16, gridBorder: 1, gridRadius: 6, gridGap: 8, gridPaddingX: 5,
    gridMarkSize: 12, gridMarkInset: 4, contextPaddingTop: 8, contextPaddingBottom: 8,
    downloadGridWidth: 28, disabledOpacity: 0.45,
  };
  onTouchDownload: (event: TouchEvent) => void = (_e: TouchEvent): void => {};
  onDownload: () => void = (): void => {};
  onTouchFold: (event: TouchEvent) => void = (_e: TouchEvent): void => {};
  onToggleFold: () => void = (): void => {};
  onTouchRow: (event: TouchEvent) => void = (_e: TouchEvent): void => {};
  onSelect: () => void = (): void => {};

  private scheme(): string {
    return this.visual.nightTheme ? 'night' : 'day';
  }

  @Builder
  private rowBody() {
    Stack({ alignContent: Alignment.Start }) {
      Row({ space: this.nodeKind === 'group' ? this.visual.groupGap : this.visual.namedGap }) {
        if (this.isPlaceholder) {
          Text('…').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(this.visual.bodyFontWeight)
            .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
            .fontSize(13).fontColor(this.visual.mutedColor);
        } else {
          if (this.nodeKind === 'group') {
            Flex({ direction: FlexDirection.Row, wrap: FlexWrap.Wrap, alignItems: ItemAlign.Baseline }) {
              Text(this.nodeTitle).flexShrink(1).constraintSize({ minWidth: 0 })
                .fontFamily(READER_FONT_NOTO_SANS_SC_UI_BOLD)
                .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                .fontSize(this.visual.groupFontSize).lineHeight(`${this.visual.groupLineHeight}fp`)
                .fontWeight(this.visual.groupFontWeight).fontColor(this.visual.inkColor);
              if (this.readableDescendantCount >= 0) {
                Text(`共 ${this.readableDescendantCount} 话`).fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                  .fontWeight(this.visual.bodyFontWeight)
                  .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                  .fontSize(this.visual.metaFontSize).lineHeight(`${this.visual.metaLineHeight}fp`)
                  .fontColor(this.visual.mutedColor).wordBreak(WordBreak.BREAK_WORD).constraintSize({ maxWidth: '100%' }).flexShrink(1)
                  .margin({ left: this.visual.groupCountGap });
              }
            }.layoutWeight(1).constraintSize({ minWidth: 0 });
          } else {
            Column({ space: this.visual.contentGap }) {
              Row({ space: 6 }) {
                Text(this.nodeTitle).flexShrink(1).constraintSize({ minWidth: 0 })
                  .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
                  .fontFamily(this.isCurrent ? READER_FONT_NOTO_SANS_SC_UI_MEDIUM : READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                  .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                  .fontSize(this.visual.namedFontSize).lineHeight(`${this.visual.namedLineHeight}fp`)
                  .fontWeight(this.isCurrent ? FontWeight.Medium : this.visual.bodyFontWeight)
                  .fontColor(this.isCurrent ? this.visual.accentColor : this.visual.inkColor);
                if (this.nodeKind === 'target' && this.isCurrent) {
                  Text('在读')
                    .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
                    .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                    .fontSize(11).lineHeight('14fp').fontWeight(FontWeight.Medium)
                    .fontColor(readerAppColor('TOK_ON_PRIMARY', this.scheme()))
                    .backgroundColor(this.visual.accentColor)
                    .borderRadius(6)
                    .padding({ left: 6, right: 6, top: 2, bottom: 2 })
                    .flexShrink(0)
                    .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                }
              }.width('100%').alignItems(VerticalAlign.Center);
              if (this.statusText.length > 0) {
                Text(this.statusText).width('100%').wordBreak(WordBreak.BREAK_WORD)
                  .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(this.visual.bodyFontWeight)
                  .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                  .fontSize(this.visual.metaFontSize).lineHeight(`${this.visual.metaLineHeight}fp`)
                  .fontColor(this.visual.mutedColor);
              }
              if (this.searchActive && this.contextTitle.length > 0) {
                Text(this.contextTitle).width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                  .fontWeight(this.visual.bodyFontWeight)
                  .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                  .fontSize(this.visual.metaFontSize).lineHeight(`${this.visual.metaLineHeight}fp`)
                  .fontColor(this.visual.mutedColor);
              }
              if (this.nodeKind === 'target' && this.hasChildren) {
                Text('可直接阅读').width('100%').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
                  .fontWeight(this.visual.bodyFontWeight)
                  .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                  .fontSize(this.visual.metaFontSize).lineHeight(`${this.visual.metaLineHeight}fp`).fontColor(this.visual.mutedColor);
              }
            }.layoutWeight(1).constraintSize({ minWidth: 0 }).alignItems(HorizontalAlign.Start)
              .padding({ top: 8, bottom: 8 });
          }
          if (this.showDownload) {
            Stack() {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                if (this.downloadCompleted) {
                  Row({ space: 3 }) {
                    Image(this.visual.nightTheme ? $r('app.media.reader_directory_marker_check_theme_night') :
                      $r('app.media.reader_directory_marker_check'))
                      .width(13).height(13).accessibilityLevel('no');
                    Text('已缓存').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(this.visual.bodyFontWeight)
                      .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
                      .fontSize(11).lineHeight('14fp').fontColor(readerAppColor('TOK_GREEN', this.scheme()))
                      .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
                  }.padding({ left: 6, right: 2 });
                } else {
                  Image(this.visual.nightTheme ? $r('app.media.reader_directory_marker_download_theme_night') :
                    $r('app.media.reader_directory_marker_download'))
                    .width(15).height(15).accessibilityLevel('no');
                }
              }.constraintSize({ minWidth: 44 }).height(Math.max(44, this.visual.namedLineHeight * this.visual.fontScale))
                .padding(0).borderRadius(0).backgroundColor(Color.Transparent)
                .accessibilityText(this.downloadLabel).enabled(this.downloadVisualEnabled)
                .responseRegion(readerActionTouchRegion(44, Math.max(44, this.visual.namedLineHeight * this.visual.fontScale)))
                .attributeModifier(new ReaderActionAccessibility(this.downloadLabel, this.downloadVisualEnabled, false, true,
                  new ReaderPressFeedback(Color.Transparent, this.visual.pressScheme, 0, 0,
                    this.downloadTouchEnabled, this.downloadPressed, false), 'nativeButton'))
                .onTouch((event: TouchEvent): void => this.onTouchDownload(event))
                .onClick((): void => this.onDownload());
            }.constraintSize({ minWidth: 44 }).height(Math.max(44, this.visual.namedLineHeight * this.visual.fontScale))
              .focusable(false).accessibilityLevel('no').onClick((): void => {});
          }
          if (this.showGroupChevron) {
            Button({ type: ButtonType.Normal, stateEffect: false }) {
              Image(this.visual.nightTheme ? $r('app.media.manga_sheet_chevron_down_theme_night') : $r('app.media.manga_sheet_chevron_down'))
                .width(16).height(16).rotate({ angle: this.reduceMotion || this.expanded ? 0 : -90 })
                .animation(readerMotionAnimateParam('manga.directory.fold', this.reduceMotion)).accessibilityLevel('no');
            }.width(44).height(44).padding(0).borderRadius(0).backgroundColor(Color.Transparent)
              .accessibilityText(`${this.expanded ? '折叠' : '展开'}${this.nodeTitle}子目录`)
              .responseRegion(readerActionTouchRegion(44, 44))
              .attributeModifier(new ReaderActionAccessibility(`${this.expanded ? '折叠' : '展开'}${this.nodeTitle}子目录`, !this.searchActive, false, true,
                new ReaderPressFeedback(Color.Transparent, this.visual.pressScheme, 0, 0,
                  this.interactionEnabled && !this.searchActive, this.foldPressed, false), 'nativeButton'))
              .onTouch((event: TouchEvent): void => this.onTouchFold(event))
              .onClick((): void => this.onToggleFold());
          } else if (this.nodeKind === 'disabled') {
            Text('暂不可读').fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR).fontWeight(this.visual.bodyFontWeight)
              .minFontScale(Math.min(1, this.visual.fontScale)).maxFontScale(Math.max(1, this.visual.fontScale)).halfLeading(true)
              .fontSize(this.visual.stateFontSize).lineHeight(`${this.visual.stateLineHeight}fp`).fontColor(this.visual.mutedColor);
          }
        }
      }.width('100%').alignItems(VerticalAlign.Center)
        .padding({ left: this.nodeKind === 'group' ? this.rowPaddingLeft :
            (this.rowPaddingLeft === this.visual.namedPaddingX ? 16 : this.rowPaddingLeft),
          right: this.nodeKind === 'group' ? this.visual.groupPaddingX : 16,
          top: this.nodeKind === 'group' ? this.visual.groupPaddingY : 0,
          bottom: this.nodeKind === 'group' ? this.visual.groupPaddingY : 0 });
      if (this.nodeKind === 'target' && this.isCurrent) {
        Row()
          .width(3)
          .height(32)
          .borderRadius({ topRight: 2, bottomRight: 2 })
          .backgroundColor(this.visual.accentColor)
          .hitTestBehavior(HitTestMode.None)
          .accessibilityLevel('no');
      }
    }.width('100%').layoutWeight(1)
      .constraintSize({ minHeight: this.nodeKind === 'group' ? this.visual.groupMinHeight :
        Math.max(48, Math.ceil(this.visual.namedLineHeight * this.visual.fontScale) + 16) })
      .margin({ top: this.groupSpacing })
      .border({ width: { top: 0,
        bottom: this.nodeKind === 'group' || this.showTargetChildrenFold ? 0 : this.visual.gridBorder },
        color: { top: this.visual.lineColor, bottom: this.visual.lineColor } })
      .backgroundColor(readerPressSurface(this.nodeKind === 'target' && this.isCurrent ?
        this.visual.activeColor : this.nodeKind === 'group' ? this.visual.softColor : Color.Transparent,
        this.visual.pressScheme, this.rowPressed, this.reduceMotion))
      .visibility(this.admitted ? Visibility.Visible : Visibility.Hidden)
      .scale(readerPressScale(this.rowPressed, this.reduceMotion))
      .opacity(readerPressOpacity(this.rowPressed, this.reduceMotion,
        this.nodeKind === 'disabled' ? this.visual.disabledOpacity : 1))
      .enabled(this.rowEnabled)
      .attributeModifier(new ReaderActionAccessibility(this.accessibilitySummary, this.rowEnabled, false, true,
        new MangaDirectoryPressFeedback(this.rowPressEnabled, this.rowEnabled, this.visual.pressScheme, 'custom', true)))
      .accessibilityText(this.accessibilitySummary)
      .responseRegion(readerActionTouchRegion('100%', '100%'))
      .onTouch((event: TouchEvent): void => this.onTouchRow(event))
      .onClick((): void => this.onSelect());
  }

  build() {
    if (this.showTargetChildrenFold) {
      Row({ space: 0 }) {
        this.rowBody();
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          Image(this.visual.nightTheme ? $r('app.media.manga_sheet_chevron_down_theme_night') : $r('app.media.manga_sheet_chevron_down'))
            .width(this.visual.groupIconSize).height(this.visual.groupIconSize)
            .rotate({ angle: this.reduceMotion || this.expanded ? 0 : -90 })
            .animation(readerMotionAnimateParam('manga.directory.fold', this.reduceMotion)).accessibilityLevel('no');
        }.width(44).height(44).padding(0).borderRadius(0).backgroundColor(Color.Transparent).margin({ left: 8, right: 8 })
          .enabled(!this.searchActive)
          .attributeModifier(new MangaDirectoryPressFeedback(this.interactionEnabled && !this.searchActive, true, this.visual.pressScheme, 'nativeButton'))
          .accessibilityText(`${this.nodeTitle}，展开或收起子目录`)
          .responseRegion(readerActionTouchRegion(44, 44))
          .onClick((): void => this.onToggleFold());
      }.width('100%').visibility(this.admitted ? Visibility.Visible : Visibility.Hidden)
        .border({ width: { top: this.firstDisplayRow ? this.visual.gridBorder : 0, bottom: this.visual.gridBorder }, color: this.visual.lineColor });
    } else {
      this.rowBody();
    }
  }
}
