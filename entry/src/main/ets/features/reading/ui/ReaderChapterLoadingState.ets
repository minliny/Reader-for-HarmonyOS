import { readerPressOpacity, readerPressScale, readerPressAnimation, readerPressTarget, ReaderPressTarget }
  from '../../../ui/foundation/ReaderPressMotion';
import { ReaderIconButton } from '../../../ui/controls/ReaderIconButton';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor, readerThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerTransitionsEnabled } from '../../../ui/foundation/ReaderTransitionSignals';
import { readerLineHeightFp, TYPE_READER_READING_FAILURE_DETAIL, TYPE_READER_READING_FAILURE_TITLE } from '../../../ui/foundation/ReaderTypography';
import type { ReaderAppearanceTheme } from '../application/ReaderAppearanceState';
import { readerAppearanceChromeTone, readerAppearanceThemeStyle } from './ReaderAppearanceRenderStyle';
import { ReaderPaperBackground } from './ReaderPaperBackground';

/** A pending chapter is visible navigation, not an admitted reading position. */
@Component
export struct ReaderChapterLoadingState {
  @State private pressTarget: ReaderPressTarget | undefined = undefined;
  aboutToDisappear(): void { this.pressTarget = undefined; }

  @Prop theme: ReaderAppearanceTheme = 'day';
  @Prop expanded: boolean = false;
  @Prop chapterTitle: string = '';
  @Prop active: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop topInset: number = 0;
  @Prop leftInset: number = 0;
  onBack: () => void = (): void => {};
  onToggleControl: (() => void) | undefined = undefined;
  onSwitchSource: (() => void) | undefined = undefined;
  @Prop switchSourceFocusId: string = '';

  private scheme(): string {
    return readerThemeDefinition(this.theme).scheme;
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderPaperBackground({ theme: this.theme, expanded: this.expanded });
      Column({ space: 16 }) {
        LoadingProgress().width(32).height(32)
          .color(readerAppearanceThemeStyle(this.theme).ink)
          .enableLoading(this.active && !this.reduceMotion);
        if (this.chapterTitle.length > 0) {
          Text(this.chapterTitle)
            .fontFamily(TYPE_READER_READING_FAILURE_TITLE.fontFamily)
            .fontSize(TYPE_READER_READING_FAILURE_TITLE.fontSizeFp)
            .fontWeight(TYPE_READER_READING_FAILURE_TITLE.fontWeight)
            .fontColor(readerAppearanceThemeStyle(this.theme).ink)
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis }).textAlign(TextAlign.Center);
        }
        Text('正在加载章节…')
          .fontFamily(TYPE_READER_READING_FAILURE_DETAIL.fontFamily)
          .fontSize(TYPE_READER_READING_FAILURE_DETAIL.fontSizeFp)
          .fontColor(readerAppearanceThemeStyle(this.theme).ink);
        if (this.onToggleControl !== undefined) {
          Text('轻触空白处可唤起控制栏')
            .fontFamily(TYPE_READER_READING_FAILURE_DETAIL.fontFamily)
            .fontSize(12)
            .lineHeight(readerLineHeightFp(16, 12))
            .fontColor(readerAppearanceThemeStyle(this.theme).ink)
            .opacity(0.62);
        }
        if (this.onSwitchSource !== undefined) {
          Button({ type: ButtonType.Normal, stateEffect: false }) {
            Text('切换书源')
              .fontFamily(TYPE_READER_READING_FAILURE_DETAIL.fontFamily)
              .fontSize(14)
              .lineHeight(readerLineHeightFp(18, 14))
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.scheme()));
          }
          .height(38)
          .padding({ left: 18, right: 18 })
          .border({ width: 1, color: readerAppColor('TOK_PRIMARY_BORDER', this.scheme()) })
          .attributeModifier(new ReaderPressFeedback(readerAppColor('TOK_PRIMARY_SOFT', this.scheme()),
            this.scheme(), 19, 19, this.active, this.pressTarget?.key === 'switch', false))
          .scale(readerPressScale(this.pressTarget?.key === 'switch', this.reduceMotion))
          .opacity(readerPressOpacity(this.pressTarget?.key === 'switch', this.reduceMotion))
          .animation(readerPressAnimation(this.reduceMotion))
          .onTouch((event: TouchEvent): void => { this.pressTarget = readerPressTarget(event, this.pressTarget, 'switch', this.active); })
          .responseRegion({ x: 0, y: -3, width: '100%', height: 44 })
          .id(this.switchSourceFocusId.length > 0 ? this.switchSourceFocusId : undefined)
          .accessibilityText('切换书源')
          .onClick((): void => { this.onSwitchSource?.(); });
        }
      }.width('100%').height('100%').padding(24)
        .justifyContent(FlexAlign.Center).alignItems(HorizontalAlign.Center)
        .onClick((): void => { this.onToggleControl?.(); });
      ReaderIconButton({
        specId: 'navigation-back',
        scheme: readerAppearanceChromeTone(this.theme) === 'light' ? 'night' : 'day',
        symbol: readerUiSymbol('back'),
        focusId: 'reader-chapter-loading-back',
        accessibilityLabel: '取消加载并返回',
        onTap: (): void => this.onBack(),
      }).position({ x: this.leftInset + 12, y: this.topInset + 8 });
    }.width('100%').height('100%')
      .id(readerTransitionsEnabled() ? 'reader-chapter-loading-state' : undefined)
      .backgroundColor(readerAppearanceThemeStyle(this.theme).paperStart)
      .hitTestBehavior(HitTestMode.Default);
  }
}
