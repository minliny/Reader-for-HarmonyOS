import type { ReaderCustomSurfacePaint, ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerMotionAnimateParam, readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { READER_THEME_DEFINITIONS, type ReaderThemeDefinition } from '../../../ui/foundation/ReaderThemeRegistry';
import {
  TOK_BORDER_W,
  TOK_RADIUS_LG,
  TOK_RADIUS_XL,
  TOK_SCREEN_INSET,
  TOK_SPACE_SM,
  TOK_SPACE_XS,
} from '../../../ui/foundation/ReaderTokens';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { readerStableVisualSafeBottom, readerStableVisualSafeTop } from '../../../ui/foundation/ReaderWindowMetrics';
import { ReaderPanelFrame } from '../../../ui/surfaces/ReaderPanelFrame';
import {
  defaultNavigationPreferences,
  readerCustomSurfaceBackground,
  readerCustomSurfaceEffect,
  readerCustomSurfacePaint,
  ReaderModalScrimModifier,
} from '../../../ui/surfaces/ReaderSurfaceMaterial';
import {
  readerFloatingHudShadow,
  readerFrostedPanelMaterial,
  readerFrostedSurfaceElevation,
} from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  DEFAULT_CONTROL_FONT_OPTIONS,
  projectReadingControlPresentation,
  resolveReadingControlTtsToggleIntent,
  type ReadingControlOverlayPresentation,
} from '../application/ReadingControlIntentReducer';
import type {
  ReadingControlFontOption,
  ReadingControlIntent,
  ReadingControlModuleId,
  ReadingControlOverlayState,
  ReadingTurnMode,
} from '../application/ReadingSessionContractsV2';

const TURN_MODE_OPTIONS: ReadonlyArray<ReadingTurnMode> = ['bookTurn', 'flat', 'continuous', 'none'];
const TTS_RATE_PRESETS: ReadonlyArray<number> = [0.75, 1.0, 1.25, 1.5, 2.0];
const MODULE_TABS: ReadonlyArray<ReadingControlModuleId> = ['autoPage', 'tts', 'appearance', 'settings'];

function defaultControlSnapshot(): ReadingControlOverlayState {
  return {
    visible: false,
    bookTitle: '',
    chapterTitle: '',
    chapterIndex: 0,
    totalChapters: 0,
    pageIndex: 0,
    totalPages: 0,
    displayProgress: 0,
    fontSize: 18,
    lineHeight: 1.76,
    activeFontId: 'serif',
    fonts: DEFAULT_CONTROL_FONT_OPTIONS,
    brightness: 0.5,
    brightnessAuto: false,
    turnMode: 'flat',
    autoPageRunning: false,
    autoPageSpeedSeconds: 8,
    ttsStatus: 'idle',
    ttsRate: 1.0,
    ttsPrivacyAdmitted: true,
    ttsHideLockScreenTitle: false,
    themeId: 'paper',
    bookmarked: false,
    viewportWidth: 390,
    activeModule: 'home',
  };
}

function turnModeLabel(mode: ReadingTurnMode): string {
  switch (mode) {
    case 'bookTurn':
      return '仿真';
    case 'flat':
      return '平移';
    case 'continuous':
      return '滚动';
    case 'none':
      return '无';
  }
}

function settingsPageTurnId(mode: ReadingTurnMode): string {
  switch (mode) {
    case 'bookTurn':
      return 'cover';
    case 'flat':
      return 'slide';
    case 'continuous':
      return 'scroll';
    case 'none':
      return 'none';
  }
}

function moduleTabLabel(module: ReadingControlModuleId): string {
  switch (module) {
    case 'autoPage':
      return '翻页';
    case 'tts':
      return '朗读';
    case 'appearance':
      return '界面';
    case 'settings':
      return '设置';
    case 'home':
      return '总览';
  }
}

function moduleEntryId(module: ReadingControlModuleId): string {
  switch (module) {
    case 'autoPage':
      return 'reader-control-entry-autoPage';
    case 'tts':
      return 'reader-control-entry-tts';
    case 'appearance':
      return 'reader-control-entry-appearance';
    case 'settings':
      return 'reader-control-entry-settings';
    case 'home':
      return 'reader-control-entry-home';
  }
}

function ttsStatusText(status: 'idle' | 'playing' | 'paused' | 'stopped'): string {
  switch (status) {
    case 'playing':
      return '朗读中';
    case 'paused':
      return '已暂停';
    case 'stopped':
      return '已停止';
    case 'idle':
      return '未开始';
  }
}

@Component
export struct ReadingControlOverlay {
  @StorageProp('readerAppScheme') private appScheme: string = 'day';
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @StorageProp('readerNavigationAppearancePreferences') private navigationPreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') private windowMetricsRevision: number = 0;
  @Prop @Watch('onSnapshotChanged') snapshot: ReadingControlOverlayState = defaultControlSnapshot();
  onIntent: (intent: ReadingControlIntent) => void = (): void => {};

  @State private activeModule: ReadingControlModuleId = 'home';
  @State private measuredViewportWidth: number = 0;
  @State private chapterPreviewIndex: number = -1;
  @State private brightnessPreviewPercent: number = -1;
  @State private fontSizePreview: number = -1;
  @State private lineHeightPreview: number = -1;
  @State private autoSpeedPreview: number = -1;
  @State private ttsRatePreview: number = -1;
  private previousVisible: boolean = false;

  aboutToAppear(): void {
    this.previousVisible = this.snapshot.visible;
    this.activeModule = this.snapshot.activeModule;
  }

  private onSnapshotChanged(): void {
    const nowVisible = this.snapshot.visible;
    if (nowVisible && !this.previousVisible) {
      this.activeModule = this.snapshot.activeModule;
    } else if (!nowVisible && this.previousVisible) {
      this.clearPreviews();
      this.activeModule = 'home';
    }
    this.previousVisible = nowVisible;
    this.chapterPreviewIndex = -1;
    this.brightnessPreviewPercent = -1;
    this.fontSizePreview = -1;
    this.lineHeightPreview = -1;
    this.autoSpeedPreview = -1;
    this.ttsRatePreview = -1;
  }

  private clearPreviews(): void {
    this.chapterPreviewIndex = -1;
    this.brightnessPreviewPercent = -1;
    this.fontSizePreview = -1;
    this.lineHeightPreview = -1;
    this.autoSpeedPreview = -1;
    this.ttsRatePreview = -1;
  }

  private emitIntent(intent: ReadingControlIntent): void {
    this.onIntent(intent);
  }

  private effectiveViewportWidth(): number {
    if (this.measuredViewportWidth > 0) {
      return this.measuredViewportWidth;
    }
    if (this.snapshot.viewportWidth > 0) {
      return this.snapshot.viewportWidth;
    }
    const _revision = this.windowMetricsRevision;
    return readerWindowMetrics().windowRect.width;
  }

  private presentation(): ReadingControlOverlayPresentation {
    return projectReadingControlPresentation(this.snapshot, this.effectiveViewportWidth());
  }

  private resolvedFonts(): ReadonlyArray<ReadingControlFontOption> {
    return this.snapshot.fonts.length > 0 ? this.snapshot.fonts : DEFAULT_CONTROL_FONT_OPTIONS;
  }

  private safeTopPadding(): number {
    const _revision = this.windowMetricsRevision;
    return Math.max(12, readerStableVisualSafeTop(readerWindowMetrics()));
  }

  private safeBottomPadding(): number {
    const _revision = this.windowMetricsRevision;
    return Math.max(12, readerStableVisualSafeBottom(readerWindowMetrics()));
  }

  private dockPaint(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('floatingDock', this.navigationPreferences);
  }

  private chromePaint(): ReaderCustomSurfacePaint {
    return readerCustomSurfacePaint('chromeBar', this.navigationPreferences);
  }

  private overlayTransition(edge: TransitionEdge): TransitionEffect {
    if (this.reduceMotion) {
      return TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam());
    }
    return TransitionEffect.asymmetric(
      TransitionEffect.OPACITY.combine(TransitionEffect.move(edge)).animation(readerMotionAnimateParam('app.sheet.open', false)),
      TransitionEffect.OPACITY.combine(TransitionEffect.move(edge)).animation(readerMotionAnimateParam('app.sheet.close', false)),
    );
  }

  private switchModule(module: ReadingControlModuleId): void {
    const next: ReadingControlModuleId = this.activeModule === module ? 'home' : module;
    this.activeModule = next;
    this.emitIntent({ kind: 'SelectModule', module: next });
  }

  private displayedChapterIndex(): number {
    return this.chapterPreviewIndex >= 0 ? this.chapterPreviewIndex : this.snapshot.chapterIndex;
  }

  private displayedBrightnessPercent(pres: ReadingControlOverlayPresentation): number {
    return this.brightnessPreviewPercent >= 0 ? this.brightnessPreviewPercent : pres.brightnessPercent;
  }

  private displayedFontSize(): number {
    return this.fontSizePreview >= 0 ? this.fontSizePreview : this.snapshot.fontSize;
  }

  private displayedLineHeight(): number {
    return this.lineHeightPreview >= 0 ? this.lineHeightPreview : this.snapshot.lineHeight;
  }

  private displayedAutoSpeed(): number {
    return this.autoSpeedPreview >= 0 ? this.autoSpeedPreview : this.snapshot.autoPageSpeedSeconds;
  }

  private displayedTtsRate(): number {
    return this.ttsRatePreview >= 0 ? this.ttsRatePreview : this.snapshot.ttsRate;
  }

  private isSliderCommit(mode: SliderChangeMode): boolean {
    return mode === SliderChangeMode.End || mode === SliderChangeMode.Click;
  }

  private topBarRadius(pres: ReadingControlOverlayPresentation): BorderRadiuses {
    const bottom = pres.isWideLayout ? TOK_RADIUS_XL : 0;
    return { topLeft: 0, topRight: 0, bottomLeft: bottom, bottomRight: bottom };
  }

  @Builder
  private topBar(pres: ReadingControlOverlayPresentation) {
    Row({ space: TOK_SPACE_XS }) {
      Button('返回')
        .id('reader-control-back')
        .constraintSize({ minHeight: 44, minWidth: 56 })
        .fontSize(14)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .borderRadius(TOK_RADIUS_LG)
        .accessibilityText('关闭阅读控制面板')
        .onClick((): void => {
          this.emitIntent({ kind: 'Dismiss' });
        })

      Column({ space: 2 }) {
        Text(this.snapshot.bookTitle)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.snapshot.chapterTitle)
          .fontSize(12)
          .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
      }
      .layoutWeight(1)
      .alignItems(HorizontalAlign.Start)

      Button('搜索')
        .id('reader-control-top-search')
        .constraintSize({ minHeight: 44, minWidth: 52 })
        .fontSize(13)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .borderRadius(TOK_RADIUS_LG)
        .accessibilityText('正文搜索')
        .onClick((): void => {
          this.emitIntent({ kind: 'OpenSearch' });
        })

      Button(this.snapshot.bookmarked ? '已书签' : '书签')
        .id('novel-bookmark-pill')
        .constraintSize({ minHeight: 44, minWidth: 64 })
        .fontSize(13)
        .fontWeight(this.snapshot.bookmarked ? FontWeight.Bold : FontWeight.Medium)
        .fontColor(readerAppColor(this.snapshot.bookmarked ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
        .backgroundColor(readerAppColor(this.snapshot.bookmarked ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .borderRadius(TOK_RADIUS_LG)
        .accessibilitySelected(this.snapshot.bookmarked)
        .accessibilityText(this.snapshot.bookmarked ? '已加书签，点击移除' : '加书签')
        .onClick((): void => {
          this.emitIntent({ kind: 'ToggleBookmark' });
        })
    }
    .id('reader-control-motion-topbar')
    .width('100%')
    .constraintSize({ maxWidth: pres.isWideLayout ? 720 : pres.panelMaxWidthVp })
    .padding({
      left: TOK_SPACE_SM,
      right: TOK_SPACE_SM,
      top: this.safeTopPadding(),
      bottom: TOK_SPACE_SM,
    })
    .backgroundColor(readerCustomSurfaceBackground(this.chromePaint(), readerAppColor('TOK_READ_SURFACE', this.appScheme)))
    .backgroundEffect(readerCustomSurfaceEffect(this.chromePaint(), readerFrostedPanelMaterial(this.appScheme)))
    .border({ width: { bottom: TOK_BORDER_W }, color: readerAppColor('TOK_LINE', this.appScheme) })
    .borderRadius(this.topBarRadius(pres))
    .shadow(readerFloatingHudShadow(this.appScheme, 'top', this.chromePaint().frosted))
    .transition(this.overlayTransition(TransitionEdge.TOP))
  }

  @Builder
  private chapterProgressCard(pres: ReadingControlOverlayPresentation) {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Button('上一章')
          .id('reader-control-prev-chapter')
          .constraintSize({ minHeight: 44, minWidth: 68 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(pres.canPrevChapter)
          .opacity(pres.canPrevChapter ? 1 : 0.45)
          .onClick((): void => {
            if (pres.canPrevChapter) {
              this.emitIntent({ kind: 'SeekChapter', chapterIndex: Math.max(0, this.snapshot.chapterIndex - 1) });
            }
          })

        Column({ space: 2 }) {
          Text(this.snapshot.chapterTitle.length > 0 ? this.snapshot.chapterTitle : `第 ${this.displayedChapterIndex() + 1} 章`)
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(`第 ${this.displayedChapterIndex() + 1}/${Math.max(1, this.snapshot.totalChapters)} 章 · 第 ${this.snapshot.pageIndex + 1}/${Math.max(1, this.snapshot.totalPages)} 页 · ${pres.progressPercent}%`)
            .fontSize(11)
            .fontColor(readerAppColor('TOK_READ_MUTED', this.appScheme))
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .layoutWeight(1)
        .alignItems(HorizontalAlign.Center)

        Button('下一章')
          .id('reader-control-next-chapter')
          .constraintSize({ minHeight: 44, minWidth: 68 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(pres.canNextChapter)
          .opacity(pres.canNextChapter ? 1 : 0.45)
          .onClick((): void => {
            if (pres.canNextChapter) {
              this.emitIntent({ kind: 'SeekChapter', chapterIndex: this.snapshot.chapterIndex + 1 });
            }
          })
      }
      .width('100%')
      .alignItems(VerticalAlign.Center)

      Slider({
        value: this.displayedChapterIndex(),
        min: 0,
        max: Math.max(1, this.snapshot.totalChapters - 1),
        step: 1,
        style: SliderStyle.OutSet,
      })
        .id('reader-control-chapter-slider')
        .width('100%')
        .constraintSize({ minHeight: 44 })
        .selectedColor(readerAppColor('TOK_ACCENT', this.appScheme))
        .trackColor(readerAppColor('TOK_BORDER', this.appScheme))
        .accessibilityText('章节进度滑块')
        .enabled(this.snapshot.totalChapters > 1)
        .onChange((value: number, mode: SliderChangeMode): void => {
          const target = Math.max(0, Math.min(Math.max(0, this.snapshot.totalChapters - 1), Math.round(value)));
          if (this.isSliderCommit(mode)) {
            this.chapterPreviewIndex = -1;
            this.emitIntent({ kind: 'SeekChapter', chapterIndex: target });
          } else {
            this.chapterPreviewIndex = target;
          }
        })
    }
    .id('reader-control-chapter-progress-card')
    .width('100%')
    .padding(TOK_SPACE_SM)
    .attributeModifier(new ReaderPanelFrame('reader-card', this.appScheme, false, undefined, undefined, this.dockPaint().frosted))
  }

  @Builder
  private brightnessRow(pres: ReadingControlOverlayPresentation) {
    Row({ space: TOK_SPACE_XS }) {
      Text(`亮度 ${this.displayedBrightnessPercent(pres)}%`)
        .fontSize(13)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .constraintSize({ minWidth: 68 })

      Slider({
        value: this.displayedBrightnessPercent(pres),
        min: 5,
        max: 100,
        step: 1,
        style: SliderStyle.OutSet,
      })
        .id('reader-control-brightness-slider')
        .layoutWeight(1)
        .constraintSize({ minHeight: 44 })
        .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
        .trackColor(readerAppColor('TOK_LINE', this.appScheme))
        .accessibilityText('阅读亮度')
        .onChange((value: number, mode: SliderChangeMode): void => {
          const percent = Math.max(5, Math.min(100, Math.round(value)));
          if (this.isSliderCommit(mode)) {
            this.brightnessPreviewPercent = -1;
            this.emitIntent({ kind: 'SetBrightness', brightness: percent / 100 });
          } else {
            this.brightnessPreviewPercent = percent;
          }
        })

      Button(this.snapshot.brightnessAuto ? '系统亮度: 开' : '跟随系统')
        .id('reader-control-brightness-auto')
        .constraintSize({ minHeight: 44 })
        .fontSize(12)
        .fontWeight(this.snapshot.brightnessAuto ? FontWeight.Bold : FontWeight.Medium)
        .fontColor(readerAppColor(this.snapshot.brightnessAuto ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
        .backgroundColor(readerAppColor(this.snapshot.brightnessAuto ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
        .borderRadius(TOK_RADIUS_LG)
        .accessibilitySelected(this.snapshot.brightnessAuto)
        .onClick((): void => {
          this.emitIntent({ kind: 'SetBrightnessAuto', automatic: !this.snapshot.brightnessAuto });
        })
    }
    .width('100%')
    .padding({ left: TOK_SPACE_SM, right: TOK_SPACE_SM, top: 4, bottom: 4 })
    .attributeModifier(new ReaderPanelFrame('reader-card', this.appScheme, false, undefined, undefined, this.dockPaint().frosted))
  }

  @Builder
  private homeModule(pres: ReadingControlOverlayPresentation) {
    Column({ space: TOK_SPACE_XS }) {
      this.chapterProgressCard(pres);
      this.brightnessRow(pres);

      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
        Button('目录')
          .id('reader-control-entry-directory')
          .constraintSize({ minHeight: 44, minWidth: pres.isWideLayout ? 120 : 96 })
          .layoutWeight(1)
          .margin({ right: 6 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent({ kind: 'OpenDirectory' });
          })

        Button('替换规则')
          .id('reader-control-entry-replace')
          .constraintSize({ minHeight: 44, minWidth: pres.isWideLayout ? 120 : 96 })
          .layoutWeight(1)
          .margin({ right: 6 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent({ kind: 'OpenReplaceRules' });
          })

        Button('正文搜索')
          .id('reader-control-entry-search')
          .constraintSize({ minHeight: 44, minWidth: pres.isWideLayout ? 120 : 96 })
          .layoutWeight(1)
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent({ kind: 'OpenSearch' });
          })
      }
      .width('100%')
    }
    .id('reader-control-module-home')
    .width('100%')
  }

  @Builder
  private appearanceModule(pres: ReadingControlOverlayPresentation) {
    Scroll() {
      Column({ space: TOK_SPACE_SM }) {
        Text('阅读主题')
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .width('100%')

        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(READER_THEME_DEFINITIONS, (theme: ReaderThemeDefinition): void => {
            Button(theme.displayName)
              .id(`reader-control-theme-${theme.id}`)
              .constraintSize({ minHeight: 44, minWidth: pres.isWideLayout ? 82 : 70 })
              .margin({ right: 6, bottom: 6 })
              .fontSize(13)
              .fontWeight(this.snapshot.themeId === theme.id ? FontWeight.Bold : FontWeight.Medium)
              .fontColor(theme.ink)
              .backgroundColor(theme.swatch)
              .borderRadius(TOK_RADIUS_LG)
              .border({
                width: this.snapshot.themeId === theme.id ? 2 : TOK_BORDER_W,
                color: this.snapshot.themeId === theme.id
                  ? readerAppColor('TOK_READ_PRIMARY', this.appScheme)
                  : readerAppColor('TOK_LINE_STRONG', this.appScheme),
              })
              .accessibilitySelected(this.snapshot.themeId === theme.id)
              .accessibilityText(theme.displayName)
              .onClick((): void => {
                this.emitIntent({ kind: 'SetTheme', themeId: theme.id });
              })
          }, (theme: ReaderThemeDefinition): string => theme.id)
        }
        .width('100%')

        Column({ space: 6 }) {
          Row({ space: TOK_SPACE_XS }) {
            Text('字号')
              .fontSize(13)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .layoutWeight(1)
            Button('A-')
              .id('reader-control-appearance-metric-step-fontSize-minus')
              .constraintSize({ minHeight: 44, minWidth: 52 })
              .fontSize(13)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
              .borderRadius(TOK_RADIUS_LG)
              .enabled(pres.canDecreaseFontSize)
              .opacity(pres.canDecreaseFontSize ? 1 : 0.45)
              .onClick((): void => {
                this.emitIntent({ kind: 'SetFontSize', fontSize: Math.max(12, this.snapshot.fontSize - 1) });
              })
            Text(`${this.displayedFontSize()}`)
              .id('reader-control-appearance-metric-value-fontSize')
              .fontSize(14)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .width(40)
              .textAlign(TextAlign.Center)
            Button('A+')
              .id('reader-control-appearance-metric-step-fontSize-plus')
              .constraintSize({ minHeight: 44, minWidth: 52 })
              .fontSize(13)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
              .borderRadius(TOK_RADIUS_LG)
              .enabled(pres.canIncreaseFontSize)
              .opacity(pres.canIncreaseFontSize ? 1 : 0.45)
              .onClick((): void => {
                this.emitIntent({ kind: 'SetFontSize', fontSize: Math.min(40, this.snapshot.fontSize + 1) });
              })
          }
          .width('100%')

          Slider({
            value: this.displayedFontSize(),
            min: 12,
            max: 40,
            step: 1,
            style: SliderStyle.OutSet,
          })
            .id('reader-control-font-size-slider')
            .width('100%')
            .constraintSize({ minHeight: 44 })
            .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .trackColor(readerAppColor('TOK_LINE', this.appScheme))
            .accessibilityText('阅读字号')
            .onChange((value: number, mode: SliderChangeMode): void => {
              const size = Math.max(12, Math.min(40, Math.round(value)));
              if (this.isSliderCommit(mode)) {
                this.fontSizePreview = -1;
                this.emitIntent({ kind: 'SetFontSize', fontSize: size });
              } else {
                this.fontSizePreview = size;
              }
            })

          Row({ space: TOK_SPACE_XS }) {
            Text('行距')
              .fontSize(13)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .layoutWeight(1)
            Button('−')
              .id('reader-control-appearance-metric-step-lineHeightMultiplier-minus')
              .constraintSize({ minHeight: 44, minWidth: 52 })
              .fontSize(14)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
              .borderRadius(TOK_RADIUS_LG)
              .enabled(pres.canDecreaseLineHeight)
              .opacity(pres.canDecreaseLineHeight ? 1 : 0.45)
              .onClick((): void => {
                const next = Math.round(Math.max(1.2, this.snapshot.lineHeight - 0.1) * 100) / 100;
                this.emitIntent({ kind: 'SetLineHeight', lineHeight: next });
              })
            Text(this.displayedLineHeight().toFixed(2))
              .id('reader-control-appearance-metric-value-lineHeightMultiplier')
              .fontSize(13)
              .fontWeight(FontWeight.Medium)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .width(44)
              .textAlign(TextAlign.Center)
            Button('+')
              .id('reader-control-appearance-metric-step-lineHeightMultiplier-plus')
              .constraintSize({ minHeight: 44, minWidth: 52 })
              .fontSize(14)
              .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
              .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
              .borderRadius(TOK_RADIUS_LG)
              .enabled(pres.canIncreaseLineHeight)
              .opacity(pres.canIncreaseLineHeight ? 1 : 0.45)
              .onClick((): void => {
                const next = Math.round(Math.min(2.8, this.snapshot.lineHeight + 0.1) * 100) / 100;
                this.emitIntent({ kind: 'SetLineHeight', lineHeight: next });
              })
          }
          .width('100%')

          Slider({
            value: Math.round(this.displayedLineHeight() * 10),
            min: 12,
            max: 28,
            step: 1,
            style: SliderStyle.OutSet,
          })
            .id('reader-control-line-height-slider')
            .width('100%')
            .constraintSize({ minHeight: 44 })
            .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .trackColor(readerAppColor('TOK_LINE', this.appScheme))
            .accessibilityText('阅读行距')
            .onChange((value: number, mode: SliderChangeMode): void => {
              const next = Math.round(Math.max(1.2, Math.min(2.8, Math.round(value) / 10)) * 100) / 100;
              if (this.isSliderCommit(mode)) {
                this.lineHeightPreview = -1;
                this.emitIntent({ kind: 'SetLineHeight', lineHeight: next });
              } else {
                this.lineHeightPreview = next;
              }
            })
        }
        .width('100%')

        Text('字体选择')
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .width('100%')

        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.resolvedFonts(), (font: ReadingControlFontOption): void => {
            Button(font.displayName)
              .id(`reader-control-font-${font.id}`)
              .constraintSize({ minHeight: 44, minWidth: pres.isWideLayout ? 96 : 84 })
              .margin({ right: 6, bottom: 6 })
              .fontSize(13)
              .fontFamily(font.familyName ?? 'HarmonyOS Sans')
              .fontWeight(this.snapshot.activeFontId === font.id ? FontWeight.Bold : FontWeight.Medium)
              .fontColor(readerAppColor(this.snapshot.activeFontId === font.id ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
              .backgroundColor(readerAppColor(this.snapshot.activeFontId === font.id ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
              .borderRadius(TOK_RADIUS_LG)
              .accessibilitySelected(this.snapshot.activeFontId === font.id)
              .onClick((): void => {
                this.emitIntent({ kind: 'SetFont', fontId: font.id });
              })
          }, (font: ReadingControlFontOption): string => font.id)
        }
        .id('reader-control-font-grid')
        .width('100%')

        Text('翻页方式')
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .width('100%')

        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(TURN_MODE_OPTIONS, (mode: ReadingTurnMode): void => {
            Button(turnModeLabel(mode))
              .id(`reader-control-turn-mode-${mode}`)
              .constraintSize({ minHeight: 44, minWidth: 72 })
              .margin({ right: 6, bottom: 6 })
              .fontSize(13)
              .fontWeight(this.snapshot.turnMode === mode ? FontWeight.Bold : FontWeight.Medium)
              .fontColor(readerAppColor(this.snapshot.turnMode === mode ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
              .backgroundColor(readerAppColor(this.snapshot.turnMode === mode ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
              .borderRadius(TOK_RADIUS_LG)
              .accessibilitySelected(this.snapshot.turnMode === mode)
              .onClick((): void => {
                this.emitIntent({ kind: 'SetTurnMode', turnMode: mode });
              })
          }, (mode: ReadingTurnMode): string => mode)
        }
        .width('100%')
      }
      .width('100%')
      .padding({ left: 2, right: 2, bottom: 4 })
    }
    .id('reader-control-module-appearance')
    .width('100%')
    .constraintSize({ maxHeight: pres.sheetMaxHeightVp })
    .scrollBar(BarState.Auto)
    .transition(this.overlayTransition(TransitionEdge.BOTTOM))
  }

  @Builder
  private ttsModule(pres: ReadingControlOverlayPresentation) {
    Column({ space: TOK_SPACE_SM }) {
      Row({ space: TOK_SPACE_XS }) {
        Text(`语音朗读 · ${ttsStatusText(this.snapshot.ttsStatus)}`)
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .layoutWeight(1)
        Text(`${this.displayedTtsRate().toFixed(2)}×`)
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
      }
      .width('100%')

      if (pres.ttsRequiresPrivacyAdmission) {
        Column({ space: TOK_SPACE_XS }) {
          Text('使用语音朗读前需确认隐私授权：朗读正文仅在授权后发送至所选语音引擎。')
            .fontSize(12)
            .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
            .width('100%')
          Button('授权并开启朗读')
            .id('reader-control-tts-privacy-admit')
            .width('100%')
            .constraintSize({ minHeight: 44 })
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appScheme))
            .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
            .borderRadius(TOK_RADIUS_LG)
            .onClick((): void => {
              this.emitIntent({ kind: 'AdmitTtsPrivacy' });
            })
        }
        .id('reader-control-tts-privacy-gate')
        .width('100%')
        .padding(TOK_SPACE_SM)
        .attributeModifier(new ReaderPanelFrame('reader-card', this.appScheme, false, undefined, undefined, this.dockPaint().frosted))
      }

      Row({ space: TOK_SPACE_XS }) {
        Button('上一段')
          .id('reader-control-tts-transport-previous')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(pres.ttsActive)
          .opacity(pres.ttsActive ? 1 : 0.45)
          .onClick((): void => {
            this.emitIntent({ kind: 'StepTts', direction: 'prev' });
          })

        Button(this.snapshot.ttsStatus === 'playing' ? '暂停' : this.snapshot.ttsStatus === 'paused' ? '继续' : '朗读')
          .id('reader-control-tts-transport-toggle')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appScheme))
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent(resolveReadingControlTtsToggleIntent(this.snapshot));
          })

        Button('停止')
          .id('reader-control-tts-transport-stop')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(pres.ttsActive)
          .opacity(pres.ttsActive ? 1 : 0.45)
          .onClick((): void => {
            this.emitIntent({ kind: 'StopTts' });
          })

        Button('下一段')
          .id('reader-control-tts-transport-next')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(pres.ttsActive)
          .opacity(pres.ttsActive ? 1 : 0.45)
          .onClick((): void => {
            this.emitIntent({ kind: 'StepTts', direction: 'next' });
          })
      }
      .width('100%')

      Slider({
        value: Math.round(this.displayedTtsRate() * 100),
        min: 50,
        max: 200,
        step: 5,
        style: SliderStyle.OutSet,
      })
        .id('reader-control-tts-rate-slider')
        .width('100%')
        .constraintSize({ minHeight: 44 })
        .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
        .trackColor(readerAppColor('TOK_LINE', this.appScheme))
        .accessibilityText('朗读语速')
        .onChange((value: number, mode: SliderChangeMode): void => {
          const rate = Math.round(Math.max(0.5, Math.min(2.0, value / 100)) * 20) / 20;
          if (this.isSliderCommit(mode)) {
            this.ttsRatePreview = -1;
            this.emitIntent({ kind: 'SetTtsRate', rate });
          } else {
            this.ttsRatePreview = rate;
          }
        })

      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(TTS_RATE_PRESETS, (preset: number): void => {
          Button(`${preset.toFixed(2)}×`)
            .constraintSize({ minHeight: 44, minWidth: 56 })
            .margin({ right: 6, bottom: 4 })
            .fontSize(12)
            .fontColor(readerAppColor(Math.abs(this.snapshot.ttsRate - preset) < 0.03 ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
            .backgroundColor(readerAppColor(Math.abs(this.snapshot.ttsRate - preset) < 0.03 ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
            .borderRadius(TOK_RADIUS_LG)
            .onClick((): void => {
              this.emitIntent({ kind: 'SetTtsRate', rate: preset });
            })
        }, (preset: number): string => String(preset))
      }
      .width('100%')

      Row({ space: TOK_SPACE_XS }) {
        Text('锁屏隐藏书名与章节名（隐私保护）')
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .layoutWeight(1)
        Button(this.snapshot.ttsHideLockScreenTitle ? '已隐藏' : '显示')
          .id('reader-control-tts-lock-privacy-toggle')
          .constraintSize({ minHeight: 44, minWidth: 72 })
          .fontSize(12)
          .fontWeight(this.snapshot.ttsHideLockScreenTitle ? FontWeight.Bold : FontWeight.Medium)
          .fontColor(readerAppColor(this.snapshot.ttsHideLockScreenTitle ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor(this.snapshot.ttsHideLockScreenTitle ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .accessibilitySelected(this.snapshot.ttsHideLockScreenTitle)
          .onClick((): void => {
            this.emitIntent({ kind: 'SetTtsHideLockScreenTitle', hidden: !this.snapshot.ttsHideLockScreenTitle });
          })
      }
      .width('100%')
    }
    .id('reader-control-module-tts')
    .width('100%')
    .transition(this.overlayTransition(TransitionEdge.BOTTOM))
  }

  @Builder
  private autoPageModule() {
    Column({ space: TOK_SPACE_SM }) {
      Row({ space: TOK_SPACE_XS }) {
        Text(this.snapshot.autoPageRunning ? '自动翻页 · 运行中' : '自动翻页 · 已停止')
          .fontSize(14)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .layoutWeight(1)
        Text(`${this.displayedAutoSpeed()} 秒/页`)
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
      }
      .width('100%')

      Row({ space: TOK_SPACE_XS }) {
        Button(this.snapshot.autoPageRunning ? '暂停自动翻页' : '开始自动翻页')
          .id('reader-control-auto-page-transport-toggle')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor(readerAppColor('TOK_ON_PRIMARY', this.appScheme))
          .backgroundColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent({ kind: 'ToggleAutoPage' });
          })

        Button('停止')
          .id('reader-control-auto-page-transport-stop')
          .constraintSize({ minHeight: 44, minWidth: 80 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(this.snapshot.autoPageRunning)
          .opacity(this.snapshot.autoPageRunning ? 1 : 0.45)
          .onClick((): void => {
            this.emitIntent({ kind: 'StopAutoPage' });
          })
      }
      .width('100%')

      Row({ space: TOK_SPACE_XS }) {
        Button('−1s')
          .constraintSize({ minHeight: 44, minWidth: 52 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(this.snapshot.autoPageSpeedSeconds > 1)
          .onClick((): void => {
            this.emitIntent({ kind: 'SetAutoPageSpeed', speedSeconds: Math.max(1, this.snapshot.autoPageSpeedSeconds - 1) });
          })

        Slider({
          value: this.displayedAutoSpeed(),
          min: 1,
          max: 60,
          step: 1,
          style: SliderStyle.OutSet,
        })
          .id('reader-control-auto-speed-slider')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .selectedColor(readerAppColor('TOK_READ_PRIMARY', this.appScheme))
          .trackColor(readerAppColor('TOK_LINE', this.appScheme))
          .accessibilityText('自动翻页速度')
          .onChange((value: number, mode: SliderChangeMode): void => {
            const speed = Math.max(1, Math.min(60, Math.round(value)));
            if (this.isSliderCommit(mode)) {
              this.autoSpeedPreview = -1;
              this.emitIntent({ kind: 'SetAutoPageSpeed', speedSeconds: speed });
            } else {
              this.autoSpeedPreview = speed;
            }
          })

        Button('+1s')
          .constraintSize({ minHeight: 44, minWidth: 52 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .enabled(this.snapshot.autoPageSpeedSeconds < 60)
          .onClick((): void => {
            this.emitIntent({ kind: 'SetAutoPageSpeed', speedSeconds: Math.min(60, this.snapshot.autoPageSpeedSeconds + 1) });
          })
      }
      .width('100%')
    }
    .id('reader-control-module-autoPage')
    .width('100%')
    .transition(this.overlayTransition(TransitionEdge.BOTTOM))
  }

  @Builder
  private settingsModule() {
    Column({ space: TOK_SPACE_SM }) {
      Text('翻页模式')
        .fontSize(13)
        .fontWeight(FontWeight.Medium)
        .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
        .width('100%')

      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(TURN_MODE_OPTIONS, (mode: ReadingTurnMode): void => {
          Button(turnModeLabel(mode))
            .id(`reader-control-settings-pageTurn-${settingsPageTurnId(mode)}`)
            .constraintSize({ minHeight: 44, minWidth: 72 })
            .margin({ right: 6, bottom: 6 })
            .fontSize(13)
            .fontWeight(this.snapshot.turnMode === mode ? FontWeight.Bold : FontWeight.Medium)
            .fontColor(readerAppColor(this.snapshot.turnMode === mode ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
            .backgroundColor(readerAppColor(this.snapshot.turnMode === mode ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
            .borderRadius(TOK_RADIUS_LG)
            .accessibilitySelected(this.snapshot.turnMode === mode)
            .onClick((): void => {
              this.emitIntent({ kind: 'SetTurnMode', turnMode: mode });
            })
        }, (mode: ReadingTurnMode): string => mode)
      }
      .width('100%')

      Row({ space: TOK_SPACE_XS }) {
        Text('亮度跟随系统')
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .layoutWeight(1)
        Button(this.snapshot.brightnessAuto ? '开启' : '关闭')
          .id('reader-control-settings-brightness-auto')
          .constraintSize({ minHeight: 44, minWidth: 72 })
          .fontSize(13)
          .fontColor(readerAppColor(this.snapshot.brightnessAuto ? 'TOK_READ_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor(this.snapshot.brightnessAuto ? 'TOK_READ_ACTIVE_SOFT' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .accessibilitySelected(this.snapshot.brightnessAuto)
          .onClick((): void => {
            this.emitIntent({ kind: 'SetBrightnessAuto', automatic: !this.snapshot.brightnessAuto });
          })
      }
      .width('100%')

      Row({ space: TOK_SPACE_XS }) {
        Button('目录与书签')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent({ kind: 'OpenDirectory' });
          })
        Button('管理替换规则')
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontColor(readerAppColor('TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor('TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .onClick((): void => {
            this.emitIntent({ kind: 'OpenReplaceRules' });
          })
      }
      .width('100%')
    }
    .id('reader-control-module-settings')
    .width('100%')
    .transition(this.overlayTransition(TransitionEdge.BOTTOM))
  }

  @Builder
  private moduleTabBar() {
    Row({ space: TOK_SPACE_XS }) {
      ForEach(MODULE_TABS, (module: ReadingControlModuleId): void => {
        Button(moduleTabLabel(module))
          .id(moduleEntryId(module))
          .layoutWeight(1)
          .constraintSize({ minHeight: 44 })
          .fontSize(13)
          .fontWeight(this.activeModule === module ? FontWeight.Bold : FontWeight.Medium)
          .fontColor(readerAppColor(this.activeModule === module ? 'TOK_ON_PRIMARY' : 'TOK_READ_INK', this.appScheme))
          .backgroundColor(readerAppColor(this.activeModule === module ? 'TOK_READ_PRIMARY' : 'TOK_SURFACE_PANEL_SOFT', this.appScheme))
          .borderRadius(TOK_RADIUS_LG)
          .accessibilitySelected(this.activeModule === module)
          .onClick((): void => {
            this.switchModule(module);
          })
      }, (module: ReadingControlModuleId): string => module)
    }
    .width('100%')
    .padding({ top: 4 })
  }

  @Builder
  private dockIsland(pres: ReadingControlOverlayPresentation) {
    Column() {
      Column({ space: TOK_SPACE_SM }) {
        if (this.activeModule === 'appearance') {
          this.appearanceModule(pres);
        } else if (this.activeModule === 'tts') {
          this.ttsModule(pres);
        } else if (this.activeModule === 'autoPage') {
          this.autoPageModule();
        } else if (this.activeModule === 'settings') {
          this.settingsModule();
        } else {
          this.homeModule(pres);
        }

        this.moduleTabBar();
      }
      .id('reader-control-motion-dock')
      .width('100%')
      .padding({
        left: TOK_SPACE_SM,
        right: TOK_SPACE_SM,
        top: TOK_SPACE_SM,
        bottom: TOK_SPACE_SM,
      })
      .backgroundColor(readerCustomSurfaceBackground(this.dockPaint(), readerAppColor('TOK_READ_SURFACE', this.appScheme)))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE_STRONG', this.appScheme) })
      .borderRadius(TOK_RADIUS_XL)
      .clip(true)
      .attributeModifier(new ReaderPanelFrame('reader', this.appScheme, false, undefined, this.dockPaint(), this.dockPaint().frosted))
    }
    .width('100%')
    .constraintSize({ maxWidth: pres.panelMaxWidthVp })
    .borderRadius(TOK_RADIUS_XL)
    .shadow(this.dockPaint().frosted
      ? readerFrostedSurfaceElevation('raised', this.appScheme)
      : readerFloatingHudShadow(this.appScheme, 'bottom', false))
    .transition(this.overlayTransition(TransitionEdge.BOTTOM))
  }

  build() {
    if (!this.snapshot.visible) {
      Column()
        .width(0)
        .height(0)
        .visibility(Visibility.None)
    } else {
      Stack({ alignContent: Alignment.Top }) {
        Column()
          .width('100%')
          .height('100%')
          .attributeModifier(new ReaderModalScrimModifier(this.navigationPreferences, this.appScheme, '#33000000', false, true, false))
          .onClick((): void => {
            this.emitIntent({ kind: 'Dismiss' });
          })

        Column() {
          this.topBar(this.presentation());

          Blank()
            .layoutWeight(1)
            .hitTestBehavior(HitTestMode.Transparent)
            .onClick((): void => {
              this.emitIntent({ kind: 'Dismiss' });
            })

          Column() {
            this.dockIsland(this.presentation());
          }
          .width('100%')
          .alignItems(HorizontalAlign.Center)
          .padding({
            left: TOK_SCREEN_INSET,
            right: TOK_SCREEN_INSET,
            bottom: this.safeBottomPadding(),
          })
        }
        .width('100%')
        .height('100%')
      }
      .id('reader-control-panel-root')
      .width('100%')
      .height('100%')
      .onAreaChange((_oldArea: Area, newArea: Area): void => {
        const width = Number(newArea.width);
        if (Number.isFinite(width) && width > 0 && Math.abs(width - this.measuredViewportWidth) > 0.5) {
          this.measuredViewportWidth = width;
        }
      })
    }
  }
}
