import { ReaderDirectoryRecoverySurface } from '../../reading/ui/ReaderDirectoryRecoverySurface';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderActionMenuSurface, ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { readerMoreSymbol, readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { isReaderNativeChromeStyle, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { readerMorePresentation, type ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';
import { EMPTY_READING_DIRECTORY_RECOVERY, projectReaderOfflineRecovery, type ReadingDirectoryRecovery } from '../../reading/presentation/ReadingDirectoryRecovery';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  READER_LAYOUT_SURFACE_HINT, ReaderLayoutOverlayRoot,
} from '../../../ui/foundation/ReaderLayoutInvariantSignals';
import type { LayoutInvariantSurfaceHint } from '../../../ui/layout/LayoutInvariantTypes';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import { ReaderInsetsVp, ReaderRectVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerOverlayPanel, readerOverlayViewport } from '../../../ui/layout/ReaderOverlayGeometry';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { readerMotionReducedFadeParam } from '../../../ui/foundation/ReaderMotionPolicy';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerPressAnimation, readerPressOpacity, readerPressPointer, readerPressScale }
  from '../../../ui/foundation/ReaderPressMotion';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { readerFrostedSurfaceElevation, readerSurfaceElevation, readerSurfaceLayerSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import { defaultNavigationPreferences, readerCustomSurfacePaint } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';

/** Layout for the manga catalog download popup.
 * ArkUI owns anchoring, dismissal and native popup lifecycle. */
export class ReaderMangaDownloadPopupRecipe {
  readonly anchorSize: number = 44;
  readonly iconSize: number = 20;
  readonly maxWidth: number = 240;
  readonly maxHeight: number = 340;
  readonly padding: number = 8;
  readonly radius: number = 16;
  readonly borderWidth: number = 1;
}
export const READER_MANGA_DOWNLOAD_POPUP = new ReaderMangaDownloadPopupRecipe();

/** Finite catalog popup adapter. The parent owns session/generation admission
 * and all download mutations; the existing panel owns loading/error/actions. */
@Component
export struct ReaderMangaDownloadPopup {
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private navigationAppearance: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @State private anchor: ReaderRectVp | undefined = undefined;
  @Prop specId: 'manga-download' = 'manga-download';
  @Prop visible: boolean = false;
  @State private pressPointer: number = -1;
  private resetPress(): void { this.pressPointer = -1; }
  @Prop @Watch('resetPress') anchorOnly: boolean = false;
  @Prop reduceMotion: boolean = false;
  @Prop generation: number = 0;
  @Prop focusId: string = '';
  @Prop availableWidth: number = 240;
  @Prop actions: MangaDownloadAction[] = [];
  @Prop loading: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  @Prop recoveryActive: boolean = true;
  @Prop inFullDirectory: boolean = false;
  onReconcileOffline: (generation: number, presentationId: string, popupGeneration: number) => void = (): void => {};
  onContinueOffline: (generation: number, presentationId: string, popupGeneration: number) => void = (): void => {};
  @Prop failureMessage: string = '';
  onOpen: () => void = (): void => {};
  onClosed: (generation: number) => void = (_generation: number): void => {};
  onAction: (action: MangaDownloadActionId, generation: number) => void = (_action: MangaDownloadActionId, _generation: number): void => {};
  onRetry: (generation: number) => void = (_generation: number): void => {};
  private mounted: boolean = false;
  private readonly layoutOverlay = ReaderLayoutOverlayRoot.diagnostic('manga-download');

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; this.resetPress(); }

  private isCurrent(generation: number): boolean {
    return this.mounted && generation === this.generation;
  }

  build() {
    Button({ type: ButtonType.Normal, stateEffect: false }) {
      ReaderSymbolIcon({
        symbol: readerMoreSymbol(isReaderNativeChromeStyle(this.navigationAppearance)),
        iconSize: this.spec().iconSize,
        iconColor: readerAppColor('TOK_INK', this.appThemeScheme),
        presentation: readerMorePresentation(isReaderNativeChromeStyle(this.navigationAppearance)),
      });
    }.scale(readerPressScale(this.pressPointer >= 0, this.reduceMotion))
      .opacity(readerPressOpacity(this.pressPointer >= 0, this.reduceMotion, this.anchorOnly ? 0 : 1))
      .animation(readerPressAnimation(this.reduceMotion))
      .id(this.anchorOnly ? '' : this.focusId).width(this.spec().anchorSize).height(this.spec().anchorSize).padding(0)
      .responseRegion(readerUnionTouchRegion(this.spec().anchorSize, this.spec().anchorSize))
      .hitTestBehavior(this.anchorOnly ? HitTestMode.None : HitTestMode.Default)
      .focusable(!this.anchorOnly).accessibilityLevel(this.anchorOnly ? 'no-hide-descendants' : 'auto')
      .attributeModifier(new ReaderPressFeedback(Color.Transparent, this.appThemeScheme,
        this.spec().anchorSize / 2, this.spec().anchorSize / 2, !this.anchorOnly, this.pressPointer >= 0, false))
      .onTouch((event: TouchEvent): void => {
        this.pressPointer = readerPressPointer(event, this.pressPointer, this.mounted && !this.anchorOnly);
      })
      .accessibilityText('漫画下载管理')
      .onClick((): void => { if (this.mounted && !this.anchorOnly) this.onOpen(); })
      .onAreaChange((_old: Area, current: Area): void => this.recordAnchor(current))
      .bindPopup(this.mounted && this.visible && this.anchor !== undefined, this.popupOptions(this.generation));
  }

  private recordAnchor(area: Area): void {
    const x = readerPageAreaLength(area.globalPosition.x);
    const y = readerPageAreaLength(area.globalPosition.y);
    const width = readerPageAreaLength(area.width);
    const height = readerPageAreaLength(area.height);
    if (Number.isFinite(x) && Number.isFinite(y) && width > 0 && height > 0) {
      const prev = this.anchor;
      if (prev === undefined || Math.abs(x - prev.left) > 0.1 || Math.abs(y - prev.top) > 0.1 ||
        Math.abs(width - prev.width) > 0.1 || Math.abs(height - prev.height) > 0.1) {
        this.anchor = new ReaderRectVp(x, y, width, height);
      }
    }
  }

  private popupRect(): ReaderRectVp {
    this.metricsRevision;
    const viewport = readerOverlayViewport(readerWindowMetrics(), undefined, new ReaderInsetsVp(8, 8, 8, 8), this.anchor);
    return readerOverlayPanel(viewport, Math.min(this.spec().maxWidth, this.availableWidth),
      this.spec().maxHeight, 'anchor-start', this.anchor, 8);
  }

  private popupOptions(generation: number): CustomPopupOptions {
    const spec = this.spec();
    const frosted = readerCustomSurfacePaint('controlPanel', this.navigationAppearance).frosted;
    const layer = readerSurfaceLayerSpec('controlPanel', this.appThemeScheme, frosted ? 'frosted' : 'solid');
    const border = layer.outline;
    const rect = this.popupRect();
    const anchor = this.anchor;
    return { builder: (): void => { this.popupContent(generation); },
      placement: anchor !== undefined && rect.top < anchor.top ? Placement.TopLeft : Placement.BottomLeft,
      width: rect.width, targetSpace: 8, enableArrow: false,
      offset: anchor === undefined ? undefined : { x: rect.left - anchor.left, y: 0 },
      popupColor: frosted ? Color.Transparent : layer.fill,
      backgroundBlurStyle: frosted ? BlurStyle.COMPONENT_THICK : BlurStyle.NONE,
      radius: spec.radius, borderWidth: layer.outlineWidth,
      borderLinearGradient: { colors: [[border, 0], [border, 1]] },
      shadow: frosted ? readerFrostedSurfaceElevation('popover', this.appThemeScheme) :
        readerSurfaceElevation('popover', this.appThemeScheme),
      mask: true, autoCancel: true, focusable: true, followTransformOfTarget: true,
      transition: this.reduceMotion ? TransitionEffect.OPACITY.animation(readerMotionReducedFadeParam()) : undefined,
      onStateChange: (event: PopupStateChangeParam): void => {
        if (!event.isVisible && this.isCurrent(generation)) this.onClosed(generation);
      } };
  }

  private popupLayoutHint(): LayoutInvariantSurfaceHint | undefined {
    const anchor = this.anchor;
    if (this.layoutOverlay === undefined) return undefined;
    return { placement: 'anchor', dialog: true, nativeDismiss: true,
      anchor: anchor === undefined ? undefined : { x: anchor.left, y: anchor.top, width: anchor.width, height: anchor.height } };
  }
  private offlineRecovery(): ReadingDirectoryRecovery {
    return projectReaderOfflineRecovery(this.directoryRecovery, this.inFullDirectory);
  }
  @Builder
  private popupContent(generation: number) {
    Scroll() {
      Column({ space: 8 }) {
        if (this.offlineRecovery().offline.visible) {
          ReaderDirectoryRecoverySurface({ recovery: this.offlineRecovery(), presentationActive: this.isCurrent(generation) && this.visible && this.recoveryActive,
            isPresentationCurrent: (): boolean => this.isCurrent(generation) && this.visible && this.recoveryActive,
            onReconcileOffline: (expected: number, presentation: string): void => {
              if (this.isCurrent(generation) && this.visible) this.onReconcileOffline(expected, presentation, generation);
            },
            onContinueOffline: (expected: number, presentation: string): void => {
              if (this.isCurrent(generation) && this.visible) this.onContinueOffline(expected, presentation, generation);
            } });
        }
        if (this.loading || this.failureMessage.length > 0) {
          ReaderPageState({ padded: false, loading: this.loading, loadingActive: !this.reduceMotion,
            message: this.loading ? '正在读取下载状态…' : this.failureMessage,
            actionLabel: this.loading ? '' : '重试', actionEnabled: !this.loading,
            onAction: (): void => { if (this.isCurrent(generation) && this.visible) this.onRetry(generation); } });
        } else if (this.actions.length === 0) {
          ReaderPageState({ padded: false, loading: false, loadingActive: false,
            message: '暂无可用的下载操作' });
        } else {
          ReaderActionMenuSurface({ variant: 'grouped', actions: this.menuActions(), scheme: this.appThemeScheme === 'night' ? 'night' : 'day',
            reduceMotion: this.reduceMotion, onAction: (id: string): void => {
              const item = this.actions.find((action: MangaDownloadAction): boolean => action.id === id);
              if (item !== undefined && this.isCurrent(generation) && this.visible) this.onAction(item.id, generation);
            } });
        }
      }.width('100%');
    }.id(this.layoutOverlay?.id()).width('100%').constraintSize({ maxHeight: this.popupRect().height })
      .customProperty(READER_LAYOUT_SURFACE_HINT, this.popupLayoutHint()).padding(this.spec().padding).scrollBar(BarState.Auto)
      .onAppear((): void => this.layoutOverlay?.mount(this.getUIContext()))
      .onDisAppear((): void => this.layoutOverlay?.unmount());
  }
  private menuActions(): ReaderMenuActionView[] {
    return this.actions.map(item => {
      const danger = item.id === 'deleteDownloads' || item.id === 'clearCache';
      const symbol: ReaderUiSymbolKind = item.id === 'pause' ? 'pause' : item.id === 'resume' ? 'play' :
        item.id === 'deleteDownloads' ? 'trash' :
        item.id === 'clearCache' || item.id === 'cancel' ? 'close' : item.id === 'updateChapter' ? 'refresh' : 'download';
      return new ReaderMenuActionView(item.id, item.label, true, readerUiSymbol(symbol),
        item.label, danger || item.id === 'releaseRetention' ? '存储清理' : '下载任务', '', '', danger ? 'danger' : 'default');
    });
  }
  private spec(): ReaderMangaDownloadPopupRecipe { return READER_MANGA_DOWNLOAD_POPUP; }
}
