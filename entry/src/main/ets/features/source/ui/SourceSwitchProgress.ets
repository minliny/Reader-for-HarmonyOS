import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { registerReaderFonts, prepareSourceSwitchNovelFonts, sourceSwitchNovelFontsReady } from '../../../ui/foundation/ReaderFonts';
import { ReaderWindowCoordinator } from '../../../app/ReaderWindowCoordinator';
import { TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE, TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE,
  TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS, TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';

import { SOURCE_SWITCH_VISUAL } from '../../../ui/patterns/SourceSwitchVisual';

/** One preparation surface spans the transaction and actual first-page
 * admission. Its owner supplies real state; a short viewport can scroll. */
@Component
export struct SourceSwitchProgress {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop sourceName: string = '';
  @Prop chapterTitle: string = '';
  @Prop statusText: string = '正在准备新书源…';
  @Prop reduceMotion: boolean = false;
  @Prop active: boolean = true;
  @Prop @Watch('cancelRoleChanged') allowCancel: boolean = false;
  onCancel: () => void = (): void => {};
  @Prop rollbackBusy: boolean = false;
  onToggleControl: (() => void) | undefined = undefined;
  onSwitchSource: (() => void) | undefined = undefined;
  onRollback: (() => void) | undefined = undefined;
  onBack: (() => void) | undefined = undefined;
  @Prop focusId: string = '';
  onFocusReady: () => void = (): void => {};
  @Prop topInset: number = 0;
  @Prop bottomInset: number = 0;
  @State private viewportHeight: number = 0;
  @State private novelFontsReady: boolean = sourceSwitchNovelFontsReady();
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    registerReaderFonts(this.getUIContext().getFont());
    if (!this.novelFontsReady) {
      void prepareSourceSwitchNovelFonts().then((ready: boolean): void => {
        if (this.mounted) this.novelFontsReady = ready;
      });
    }
  }
  aboutToDisappear(): void { this.mounted = false; }

  private cancelRoleChanged(): void {
    // The same switching actor can lose its Cancel button at commit admission.
    // Its non-editable status then owns the existing focus ID after layout.
    if (this.mounted && !this.allowCancel) this.onFocusReady();
  }

  private availableHeight(): number {
    return this.viewportHeight > 0 ? this.viewportHeight :
      Math.max(0, ReaderWindowCoordinator.metrics().windowRect.height - this.topInset - this.bottomInset);
  }

  build() {
    Stack({ alignContent: Alignment.TopEnd }) {
    Scroll() {
      Column() {
        if (this.novelFontsReady) {
        Column() {
          Row() {
            LoadingProgress().width(SOURCE_SWITCH_VISUAL.switchSpinnerSize).height(SOURCE_SWITCH_VISUAL.switchSpinnerSize)
              .color(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme)).enableLoading(this.active && !this.reduceMotion)
              .accessibilityLevel('no');
          }.width(SOURCE_SWITCH_VISUAL.switchSpinnerSlotSize).height(SOURCE_SWITCH_VISUAL.switchSpinnerSlotSize)
            .justifyContent(FlexAlign.Center).margin({ bottom: SOURCE_SWITCH_VISUAL.switchSpinnerBottomGap });
          Text('正在切换书源').fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE.fontFamily)
            .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE.fontWeight).fontSize(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_SWITCH_TITLE.fontSizeFp)).halfLeading(true).textAlign(TextAlign.Center)
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme)).margin({ bottom: SOURCE_SWITCH_VISUAL.switchTitleBottomGap });
          Text(this.sourceName).fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE.fontFamily)
            .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE.fontWeight).fontSize(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_SWITCH_SOURCE.fontSizeFp)).halfLeading(true).textAlign(TextAlign.Center)
            .fontColor(readerAppColor('TOK_GREEN', this.appThemeScheme)).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
          Text(this.statusText).fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontFamily)
            .fontWeight(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontWeight).fontSize(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontSizeFp)).halfLeading(true).textAlign(TextAlign.Center)
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).constraintSize({ minHeight: SOURCE_SWITCH_VISUAL.switchStepMinHeight })
            .margin({ top: SOURCE_SWITCH_VISUAL.switchStepTopGap, bottom: SOURCE_SWITCH_VISUAL.switchStepBottomGap });
          Text(this.chapterTitle.length > 0 ? `定位对应章节 · ${this.chapterTitle}` : '正在定位对应章节')
            .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION.fontFamily).fontWeight(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION.fontWeight)
            .fontSize(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION.lineHeightFp, TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION.fontSizeFp)).halfLeading(true)
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).textAlign(TextAlign.Center)
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis });
          if (this.onToggleControl !== undefined) {
            Text('轻触空白处可唤起控制栏')
              .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_CAPTION.fontFamily)
              .fontSize(12)
              .lineHeight(readerLineHeightFp(16, 12))
              .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme))
              .opacity(0.76)
              .textAlign(TextAlign.Center)
              .margin({ top: 12 });
          }
        }.width('100%').constraintSize({ maxWidth: SOURCE_SWITCH_VISUAL.switchContentMaxWidth })
          .padding({ left: 14, right: 14, top: 18, bottom: 18 }).borderRadius(20)
          .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
          .backgroundColor(readerAppColor('TOK_SURFACE_ELEVATED', this.appThemeScheme))
          .shadow(readerSurfaceElevation('card', this.appThemeScheme));
        }
        if (this.onSwitchSource !== undefined || this.onRollback !== undefined || this.onBack !== undefined) {
          Row({ space: 10 }) {
            if (this.onSwitchSource !== undefined) {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Text('切换书源')
                  .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontFamily)
                  .fontSize(13)
                  .lineHeight(readerLineHeightFp(18, 13))
                  .fontWeight(FontWeight.Medium)
                  .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme));
              }
              .height(36)
              .padding({ left: 16, right: 16 })
              .responseRegion({ x: 0, y: -4, width: '100%', height: 44 })
              .border({ width: 1, color: readerAppColor('TOK_PRIMARY_BORDER', this.appThemeScheme) })
              .attributeModifier(new ReaderPressFeedback(
                readerAppColor('TOK_PRIMARY_SOFT', this.appThemeScheme),
                this.appThemeScheme,
                18,
                18,
                this.active && !this.rollbackBusy,
              ))
              .enabled(!this.rollbackBusy)
              .accessibilityText('切换书源')
              .onClick((): void => { if (this.mounted && this.active && !this.rollbackBusy) this.onSwitchSource?.(); });
            }
            if (this.onRollback !== undefined) {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Text(this.rollbackBusy ? '换回中…' : '换回原书源')
                  .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontFamily)
                  .fontSize(13)
                  .lineHeight(readerLineHeightFp(18, 13))
                  .fontWeight(FontWeight.Medium)
                  .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
              }
              .height(36)
              .padding({ left: 16, right: 16 })
              .responseRegion({ x: 0, y: -4, width: '100%', height: 44 })
              .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
              .attributeModifier(new ReaderPressFeedback(
                readerAppColor('TOK_SURFACE_ELEVATED', this.appThemeScheme),
                this.appThemeScheme,
                18,
                18,
                this.active && !this.rollbackBusy,
              ))
              .enabled(!this.rollbackBusy)
              .accessibilityText('换回原书源')
              .onClick((): void => { if (this.mounted && this.active && !this.rollbackBusy) this.onRollback?.(); });
            }
            if (this.onBack !== undefined) {
              Button({ type: ButtonType.Normal, stateEffect: false }) {
                Text('返回')
                  .fontFamily(TYPE_SOURCE_SWITCH_NOVEL_SWITCH_STATUS.fontFamily)
                  .fontSize(13)
                  .lineHeight(readerLineHeightFp(18, 13))
                  .fontWeight(FontWeight.Medium)
                  .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
              }
              .height(36)
              .padding({ left: 14, right: 14 })
              .responseRegion({ x: 0, y: -4, width: '100%', height: 44 })
              .border({ width: 1, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
              .attributeModifier(new ReaderPressFeedback(
                readerAppColor('TOK_SURFACE_ELEVATED', this.appThemeScheme),
                this.appThemeScheme,
                18,
                18,
                this.active,
              ))
              .accessibilityText('返回')
              .onClick((): void => { if (this.mounted && this.active) this.onBack?.(); });
            }
          }.margin({ top: 18 }).justifyContent(FlexAlign.Center);
        }
      }.width('100%').constraintSize({ minHeight: this.availableHeight() }).justifyContent(FlexAlign.Center)
        .onClick((): void => { if (this.mounted && this.active) this.onToggleControl?.(); });
    }.width('100%').height('100%').scrollBar(BarState.Off)
      .padding({ left: SOURCE_SWITCH_VISUAL.switchPadding, right: SOURCE_SWITCH_VISUAL.switchPadding, top: this.topInset, bottom: this.bottomInset })
      .backgroundColor(readerAppColor('TOK_SS_PROGRESS_BG', this.appThemeScheme))
      .onAreaChange((_old: Area, area: Area): void => {
        const height = Number(area.height) - this.topInset - this.bottomInset;
        if (Number.isFinite(height) && height > 0 && Math.abs(height - this.viewportHeight) > 0.1) this.viewportHeight = height;
      });
      if (this.allowCancel) {
        Button({ type: ButtonType.Normal, stateEffect: false }) {
          ReaderSymbolIcon({
            symbol: readerUiSymbol('close'), iconSize: SOURCE_SWITCH_VISUAL.closeIconSize,
            iconColor: readerAppColor('TOK_INK', this.appThemeScheme),
          });
        }.width(44).height(44).padding(0)
          .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme,
            SOURCE_SWITCH_VISUAL.closeRadius, SOURCE_SWITCH_VISUAL.closeRadius, this.active))
          .margin({ top: this.topInset + SOURCE_SWITCH_VISUAL.switchPadding, right: SOURCE_SWITCH_VISUAL.switchPadding })
          .id(this.focusId).accessibilityText('关闭换源进度')
          .onClick((): void => { if (this.mounted && this.active && this.allowCancel) this.onCancel(); })
          .onAppear((): void => this.onFocusReady());
      }
    }.width('100%').height('100%')
      .id(this.allowCancel ? `${this.focusId}:status` : this.focusId).focusable(!this.allowCancel)
      .accessibilityText('正在切换书源')
      .onAppear((): void => { if (!this.allowCancel) this.onFocusReady(); });
  }
}
