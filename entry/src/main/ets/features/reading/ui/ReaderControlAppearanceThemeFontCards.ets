import {
  isReaderNativeChromeStyle,
  isReaderRealtimeBlurEnabled,
  type ReaderNavigationPreferences,
} from '../../../common/HarmonyCapabilityPolicy';
import { ReaderActionAccessibility } from '../../../ui/controls/ReaderActionAccessibility';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { readerFrostedInnerSurfaceColor } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  TYPE_READER_APPEARANCE_RETAINED_FONT_CELL_PREVIEW,
  TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL,
  TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_SECONDARY,
  TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY,
  TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE,
  TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL,
  TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY,
  TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META,
  TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY,
  TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerAppColor } from '../../../ui/foundation/ReaderThemeRegistry';
import { TOK_BORDER_W } from '../../../ui/foundation/ReaderTokens';
import { PathShape } from '@ohos.arkui.shape';
import {
  isReaderAppearanceFont,
  type ReaderAppearanceFont,
  type ReaderAppearanceFontSlot,
  type ReaderAppearanceTheme,
} from '../application/ReaderAppearanceState';
import {
  readerControlAppearanceThemeLabel,
  readerControlAppearanceThemeSwatch,
} from './ReaderControlAppearanceStyle';
import {
  ReaderAppearanceTextMaximum,
  type ReaderControlAppearancePoint,
} from './ReaderControlAppearanceHelpers';

@Component
export struct ReaderControlAppearanceThemeHeaders {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';

  @Prop quickWidth: number = 0;
  @Prop quickHeight: number = 0;
  @Prop quickX: number = 0;
  @Prop quickY: number = 0;
  @Prop quickOpacity: number = 0;
  @Prop fullWidth: number = 0;
  @Prop fullHeight: number = 0;
  @Prop fullX: number = 0;
  @Prop fullY: number = 0;
  @Prop fullOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop hasMinimumProfile: boolean = false;
  @Prop motionProgress: number = 0;
  @Prop fullInputReady: boolean = false;
  @Prop themeSummary: string = '';

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Text('主题库')
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL.fontFamily)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL.lineHeightFp,
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL.fontSizeFp,
          ))
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL.fontWeight)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .attributeModifier(new ReaderAppearanceTextMaximum(
            !this.hasMinimumProfile ? undefined : Math.max(1, this.quickWidth - 96),
          ))
          .wordBreak(WordBreak.BREAK_WORD)
          .position({ x: 0, y: 0 });
        Text(this.themeSummary)
          .width(88)
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META.fontFamily)
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META.fontWeight)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META.fontSizeFp)
          .lineHeight(readerLineHeightFp(
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META.lineHeightFp,
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META.fontSizeFp,
          ))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.End)
          .position({ x: Math.max(0, this.quickWidth - 88), y: 3.95 });
      }
      .width(this.quickWidth)
      .height(this.quickHeight)
      .position({ x: this.quickX, y: this.quickY })
      .opacity(this.quickOpacity * this.contentOpacity)
      .blur(this.contentBlur)
      .accessibilityLevel(this.motionProgress === 0 ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.None);

      Stack({ alignContent: Alignment.TopStart }) {
        Text('主题库')
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY.fontFamily)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY.fontSizeFp)
          .lineHeight(readerLineHeightFp(
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY.lineHeightFp,
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY.fontSizeFp,
          ))
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_LABEL_SECONDARY.fontWeight)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .attributeModifier(new ReaderAppearanceTextMaximum(
            !this.hasMinimumProfile ? undefined : Math.max(1, this.fullWidth - 148),
          ))
          .wordBreak(WordBreak.BREAK_WORD)
          .position({ x: 0, y: 1 });
        Text(this.themeSummary)
          .width(140)
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY.fontFamily)
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY.fontWeight)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY.fontSizeFp)
          .lineHeight(readerLineHeightFp(
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY.lineHeightFp,
            TYPE_READER_APPEARANCE_RETAINED_THEME_HEADERS_META_SECONDARY.fontSizeFp,
          ))
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.End)
          .position({ x: Math.max(0, this.fullWidth - 140), y: 3 });
      }
      .width(this.fullWidth)
      .height(this.fullHeight)
      .position({ x: this.fullX, y: this.fullY })
      .opacity(this.fullOpacity * this.contentOpacity)
      .blur(this.contentBlur)
      .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.None);
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.None);
  }
}

@Component
export struct ReaderControlAppearanceThemeShell {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop theme: ReaderAppearanceTheme = 'paper';
  @Prop active: boolean = false;
  @Prop shellWidth: number = 0;
  @Prop shellHeight: number = 0;
  @Prop shellOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop themeLabelHeight: number = 13;

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Text(readerControlAppearanceThemeLabel(this.theme))
        .width(Math.max(0, this.shellWidth - 10))
        .height(this.themeLabelHeight)
        .fontFamily(TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE.fontFamily)
        .fontWeight(TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE.fontWeight)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE.fontSizeFp)
        .lineHeight(readerLineHeightFp(
          TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE.lineHeightFp,
          TYPE_READER_APPEARANCE_RETAINED_THEME_SHELL_VALUE.fontSizeFp,
        ))
        .fontColor(readerAppColor('TOK_READ_MUTED', this.appThemeScheme))
        .textAlign(TextAlign.Center)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .position({ x: 5, y: 39 });
    }
    .width(this.shellWidth)
    .height(this.shellHeight)
    .borderRadius(8)
    .backgroundColor(this.isFrostedInner() ?
      readerFrostedInnerSurfaceColor(this.active ? 'emphasis' : 'soft', this.appThemeScheme) :
      (this.active ? readerAppColor('TOK_READ_ACTIVE_SOFT', this.appThemeScheme) :
        readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appThemeScheme)))
    .border({
      width: this.active ? TOK_BORDER_W : 0,
      color: readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme),
    })
    .opacity(this.shellOpacity * this.contentOpacity)
    .blur(this.contentBlur)
    .accessibilityLevel('no-hide-descendants')
    .hitTestBehavior(HitTestMode.None);
  }
}

@Component
export struct ReaderControlAppearanceThemeSwatch {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';

  @Prop theme: ReaderAppearanceTheme = 'paper';
  @Prop active: boolean = false;
  @Prop swatchHeight: number = 0;
  @Prop shellWidth: number = 0;
  @Prop shellHeight: number = 0;
  @Prop quickThemeHitWidth: number = 62.5;
  @Prop fullInputReady: boolean = false;
  @Prop sharedInputReady: boolean = false;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;

  swatchClipShape?: PathShape;
  onSelectTheme: (theme: ReaderAppearanceTheme) => void = (_theme: ReaderAppearanceTheme): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Stack({ alignContent: Alignment.TopStart }) {
        Row()
          .width(46)
          .height(18)
          .backgroundColor(readerControlAppearanceThemeSwatch(this.theme))
          .borderRadius(6)
          .border({
            width: this.active ? 2 : TOK_BORDER_W,
            color: this.active ? readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme) :
              readerAppColor('TOK_LINE', this.appThemeScheme),
          })
          .position({ x: 8.25, y: 2 })
          .opacity(this.contentOpacity)
          .blur(this.contentBlur);
      }.width(62.5).height(this.swatchHeight);
    }
    .id(`reader-control-theme-${this.theme}`)
    .width(62.5)
    .height(this.swatchHeight)
    .padding(0)
    .backgroundColor(Color.Transparent)
    .borderRadius(8)
    .clipShape(this.swatchClipShape)
    .responseRegion({
      x: this.fullInputReady ? -(this.shellWidth - 62.5) / 2 : (62.5 - this.quickThemeHitWidth) / 2,
      y: this.fullInputReady ? -10 : 0,
      width: this.fullInputReady ? this.shellWidth : this.quickThemeHitWidth,
      height: this.fullInputReady ? this.shellHeight : this.swatchHeight,
    })
    .accessibilityLevel(this.sharedInputReady ? 'auto' : 'no-hide-descendants')
    .accessibilityText(`切换到${readerControlAppearanceThemeLabel(this.theme)}主题`)
    .onClick((): void => {
      if (this.sharedInputReady) this.onSelectTheme(this.theme);
    });
  }
}

@Component
export struct ReaderControlAppearanceThemeActionButton {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';

  @Prop label: string = '';
  @Prop actionHeight: number = 28;
  @Prop motionProgress: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop fullInputReady: boolean = false;

  onRequestAction: () => void = (): void => {};

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      Text(this.label)
        .width(Math.max(0, 74 - TOK_BORDER_W * 2))
        .height(Math.max(0, this.actionHeight - TOK_BORDER_W * 2))
        .fontFamily(TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE.fontFamily)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE.fontSizeFp)
        .lineHeight(readerLineHeightFp(
          TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE.lineHeightFp,
          TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE.fontSizeFp,
        ))
        .fontWeight(TYPE_READER_APPEARANCE_RETAINED_THEME_ACTION_VALUE.fontWeight)
        .wordBreak(WordBreak.BREAK_WORD)
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
        .textAlign(TextAlign.Center);
    }
    .width(74)
    .height(this.actionHeight)
    .padding(0)
    .backgroundColor(Color.Transparent)
    .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
    .borderRadius(6)
    .opacity(this.motionProgress * this.contentOpacity)
    .blur(this.contentBlur)
    .enabled(this.motionProgress > 0)
    .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior(this.motionProgress > 0 ? HitTestMode.Default : HitTestMode.None)
    .onClick((): void => { this.onRequestAction(); });
  }
}

@Component
export struct ReaderControlAppearanceFontHeaders {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';

  @Prop quickWidth: number = 0;
  @Prop quickHeight: number = 0;
  @Prop quickX: number = 0;
  @Prop quickY: number = 0;
  @Prop quickOpacity: number = 0;
  @Prop fullWidth: number = 0;
  @Prop fullHeight: number = 0;
  @Prop fullX: number = 0;
  @Prop fullY: number = 0;
  @Prop fullOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop hasMinimumProfile: boolean = false;
  @Prop motionProgress: number = 0;
  @Prop fullInputReady: boolean = false;

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Text('字体库')
        .width(this.quickWidth)
        .height(this.quickHeight)
        .fontFamily(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL.fontFamily)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL.fontSizeFp)
        .lineHeight(readerLineHeightFp(
          TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL.lineHeightFp,
          TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL.fontSizeFp,
        ))
        .fontWeight(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL.fontWeight)
        .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
        .position({ x: this.quickX, y: this.quickY })
        .accessibilityLevel(this.motionProgress === 0 ? 'auto' : 'no-hide-descendants')
        .opacity(this.quickOpacity * this.contentOpacity)
        .blur(this.contentBlur)
        .hitTestBehavior(HitTestMode.None);

      Row() {
        Text('字体库')
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_SECONDARY.fontFamily)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_SECONDARY.fontSizeFp)
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_SECONDARY.fontWeight)
          .fontColor(readerAppColor('TOK_READ_INK', this.appThemeScheme))
          .attributeModifier(new ReaderAppearanceTextMaximum(
            !this.hasMinimumProfile ? undefined : this.fullWidth / 2,
          ))
          .wordBreak(WordBreak.BREAK_WORD);
        Blank();
        Text('可拖动调整位置')
          .fontFamily(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY.fontFamily)
          .fontWeight(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY.fontWeight)
          .fontSize(TYPE_READER_APPEARANCE_RETAINED_FONT_HEADERS_LABEL_TERTIARY.fontSizeFp)
          .fontColor(readerAppColor('app.appearance.layoutCaption', this.appThemeScheme))
          .attributeModifier(new ReaderAppearanceTextMaximum(
            !this.hasMinimumProfile ? undefined : this.fullWidth / 2,
          ))
          .wordBreak(WordBreak.BREAK_WORD);
      }
      .width(this.fullWidth)
      .height(this.fullHeight)
      .position({ x: this.fullX, y: this.fullY })
      .opacity(this.fullOpacity * this.contentOpacity)
      .blur(this.contentBlur)
      .accessibilityLevel(this.fullInputReady ? 'auto' : 'no-hide-descendants')
      .hitTestBehavior(HitTestMode.None);
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.None);
  }
}

@Component
export struct ReaderControlAppearanceFontCell {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences')
  private navigationPreferences: ReaderNavigationPreferences = defaultNavigationPreferences();

  @Prop font: ReaderAppearanceFontSlot = 'system';
  @Prop label: string = '';
  @Prop active: boolean = false;
  @Prop previewFamily: string = 'HarmonyOS Sans';
  @Prop previewReady: boolean = false;
  @Prop actorWidth: number = 0;
  @Prop actorHeight: number = 0;
  @Prop actorOpacity: number = 0;
  @Prop contentOpacity: number = 1;
  @Prop contentBlur: number = 0;
  @Prop fixedIsland: boolean = false;
  @Prop motionProgress: number = 0;
  @Prop fontInputReady: boolean = false;
  @Prop isDragging: boolean = false;
  @Prop hasAnyDrag: boolean = false;

  fontClipShape?: PathShape;
  isSuppressFontClick: () => boolean = (): boolean => false;
  onRequestPreview: (font: ReaderAppearanceFontSlot) => void = (_font: ReaderAppearanceFontSlot): void => {};
  onCustomFontImport: () => void = (): void => {};
  onSelectFont: (font: ReaderAppearanceFont) => void = (_font: ReaderAppearanceFont): void => {};
  onFontTouch: (font: ReaderAppearanceFontSlot, event: TouchEvent) => void =
    (_font: ReaderAppearanceFontSlot, _event: TouchEvent): void => {};
  onBeginDrag: (font: ReaderAppearanceFontSlot) => void = (_font: ReaderAppearanceFontSlot): void => {};
  onCancelDrag: () => void = (): void => {};

  private isFrostedInner(): boolean {
    return isReaderNativeChromeStyle(this.navigationPreferences) &&
      isReaderRealtimeBlurEnabled(this.navigationPreferences);
  }

  private fontCellEnabled(): boolean {
    return this.font !== 'import' || this.fixedIsland || this.motionProgress > 0;
  }

  build() {
    Stack({ alignContent: Alignment.Center }) {
      Row()
        .width(this.actorWidth)
        .height(this.actorHeight)
        .backgroundColor(this.active ? readerAppColor('TOK_READ_PRIMARY', this.appThemeScheme) :
          this.isFrostedInner() ? readerFrostedInnerSurfaceColor('elevated', this.appThemeScheme) :
          readerAppColor('app.surface.menuSolid', this.appThemeScheme))
        .border({
          width: this.active ? 0 : TOK_BORDER_W,
          color: readerAppColor('TOK_LINE', this.appThemeScheme),
          style: this.font === 'import' ? BorderStyle.Dashed : BorderStyle.Solid,
        })
        .borderRadius(12)
        .clip(false)
        .hitTestBehavior(HitTestMode.None);
      Text(this.label)
        .width(this.actorWidth)
        .height(this.actorHeight)
        .fontFamily(this.previewFamily)
        .fontSize(TYPE_READER_APPEARANCE_RETAINED_FONT_CELL_PREVIEW.fontSizeFp)
        .fontWeight(
          TYPE_READER_APPEARANCE_RETAINED_FONT_CELL_PREVIEW.fontWeight as number,
          { enableVariableFontWeight: true },
        )
        .fontColor(this.active ? readerAppColor('app.control.onPrimary', this.appThemeScheme) :
          readerAppColor('TOK_READ_INK', this.appThemeScheme))
        .textAlign(TextAlign.Center)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .opacity(this.contentOpacity * (this.previewReady ? 1 : 0.65))
        .blur(this.contentBlur);
    }
    .id('reader-control-font-' + this.font)
    .width(this.actorWidth)
    .height(this.actorHeight)
    .clipShape(this.fontClipShape)
    .opacity(this.actorOpacity)
    .enabled(this.fontCellEnabled())
    .accessibilityLevel(this.fontInputReady ? 'auto' : 'no-hide-descendants')
    .hitTestBehavior(this.fontCellEnabled() ? HitTestMode.Default : HitTestMode.None)
    .attributeModifier(new ReaderActionAccessibility(
      this.font === 'import' ? '导入自定义字体' :
        `切换到${this.label}${this.previewReady ? '' : '，预览准备中'}`,
      this.fontCellEnabled(),
      this.active,
    ))
    .onVisibleAreaChange([0, 0.25], (visible: boolean, ratio: number): void => {
      if (visible && ratio >= 0.25) this.onRequestPreview(this.font);
    })
    .onClick((): void => {
      if (!this.fontInputReady || this.hasAnyDrag || this.isSuppressFontClick()) return;
      if (this.font === 'import') this.onCustomFontImport();
      else if (isReaderAppearanceFont(this.font)) this.onSelectFont(this.font);
    })
    .onTouch((event: TouchEvent): void => this.onFontTouch(this.font, event))
    .gesture(LongPressGesture({ fingers: 1, repeat: false, duration: 160 })
      .onAction((): void => this.onBeginDrag(this.font))
      .onActionCancel((): void => { if (this.hasAnyDrag) this.onCancelDrag(); }));
  }
}
